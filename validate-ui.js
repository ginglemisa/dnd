"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { missingPrivateAssets, privateAssetsSkipped, MISSING_HELP } = require("./tools/copy-private-assets");

// Code moved out of index.html loads in place as local scripts without defer/async.
function getExtractedPageScriptFiles(html) {
  return [...html.matchAll(/<script\b(?![^>]*\b(?:defer|async)\b)[^>]*\bsrc="(?!https?:|\/\/|data:)([^"?#]+)[^"]*"[^>]*>\s*<\/script>/gi)].map(match => match[1]);
}

// iOS 15 的 Safari 不認得這些寫法：JS 遇到 lookbehind 整個檔案載入失敗，CSS 的範圍語法斷點整段被忽略。
function verifyOldSafariSyntax(html) {
  const siteScripts = fs.readdirSync(__dirname).filter(name => name.endsWith(".js") && !name.startsWith("validate-"));
  for (const [file, source] of [["index.html", html], ...siteScripts.map(name => [name, fs.readFileSync(path.join(__dirname, name), "utf8")])]) {
    assert(!/\(\?<[=!]/.test(source), `${file}: a regular-expression lookbehind stops the whole file from loading on iOS 15`);
  }
  const cssDir = path.join(__dirname, "css");
  for (const file of fs.readdirSync(cssDir).filter(name => name.endsWith(".css"))) {
    const css = fs.readFileSync(path.join(cssDir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    assert(!/@media[^{]*[<>]/.test(css), `${file}: iOS 15 ignores @media range syntax; write min-width/max-width instead`);
  }
}

// Shared presentation, dialogs and PDF output. Domain rules stay in their suites.
const browserErrors = [];
function verifyAnalyticsIsolation(html) {
  const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
  const bootstrap = inlineScripts.find(source => source.includes('const analyticsRoleKey ='));
  assert(bootstrap, "analytics bootstrap exists");
  assert(!/<script\b[^>]*\bsrc=["']https:\/\/www\.googletagmanager\.com/i.test(html), "Google script must not load unconditionally");
  const analytics = fs.readFileSync(path.join(__dirname, "analytics.js"), "utf8");
  // These are virtual locations: scripts and events are captured in memory, never sent to Google.
  const run = (href, { owner = false, blockedStorage = false, blockedHistory = false, storage = new Map(), referrer = "", standalone = false } = {}) => {
    if (owner) storage.set("twd20.analyticsRole.v1", "owner");
    const scripts = [];
    const context = vm.createContext({
      URL, URLSearchParams, location: new URL(href), performance: { now: () => 0 },
      localStorage: {
        getItem(key) { return blockedStorage ? null : storage.get(key) ?? null; },
        setItem(key, value) { if (blockedStorage) throw new Error("storage blocked"); storage.set(key, value); },
        removeItem(key) { if (blockedStorage) throw new Error("storage blocked"); storage.delete(key); }
      },
      history: { replaceState(_state, _title, url) { if (blockedHistory) throw new Error("history blocked"); context.location = new URL(url, context.location); } },
      document: {
        visibilityState: "visible", referrer, documentElement: { dataset: {} },
        createElement: () => ({}), head: { appendChild: script => scripts.push(script) }, addEventListener() {}
      },
      setTimeout: () => 1, clearTimeout() {}, addEventListener() {},
      matchMedia: query => ({ matches: standalone && query === "(display-mode: standalone)" })
    });
    context.window = context;
    vm.runInContext(inlineScripts[0], context);
    vm.runInContext(bootstrap, context);
    vm.runInContext(analytics, context);
    const tracked = context.twAnalytics.track("isolation_probe");
    context.gtag("event", "direct_probe");
    return { context, scripts, tracked, storage };
  };
  for (const host of ["twd20.com", "www.twd20.com"]) {
    const allowed = run(`https://${host}/`);
    assert.equal(allowed.tracked, true, host);
    assert.equal(allowed.scripts.length, 1);
    assert.equal(allowed.context.dataLayer.length, 4, "config and both event paths allowed");
    const config = allowed.context.dataLayer.find(args => args[0] === "config")[2];
    assert.equal(config.page_location, `https://${host}/`);
    assert.equal(config.page_referrer, "");
    assert.equal(config.display_mode, "browser", "a browser tab reports display_mode=browser");
    assert.equal(allowed.scripts[0].referrerPolicy, "no-referrer");
  }
  const homeScreen = run("https://twd20.com/", { standalone: true });
  assert.equal(homeScreen.tracked, true, "the Home Screen app is measured like the website");
  assert.equal(homeScreen.context.dataLayer.find(args => args[0] === "config")[2].display_mode, "standalone", "the Home Screen app reports display_mode=standalone");
  const disabledCases = [
    ["http://localhost:8000/?analytics=user"], ["http://127.0.0.1:8000/"],
    ["file:///C:/Git/dnd/index.html?analytics=owner"], ["file://twd20.com/index.html"],
    ["https://twd20.com.example.org/"], ["https://www.twd20.com.example.org/"],
    ["https://preview.twd20.com/"], ["https://twd20.com@example.org/"],
    ["https://example.org/?site=twd20.com"],
    ["https://twd20.com/?analytics=owner"], ["https://www.twd20.com/", { owner: true }],
    ["https://twd20.com/?analytics=owner", { blockedStorage: true }],
    ["file:///C:/Git/dnd/index.html?analytics=owner", { blockedHistory: true }],
    ["https://twd20.com/?api_key=synthetic"],
    ["https://twd20.com/?analytics=user&token=synthetic"],
    ["https://twd20.com/?q=synthetic"],
    ["https://twd20.com/?analytics=synthetic"],
    ["https://twd20.com/#s=synthetic"], ["https://twd20.com/#s2=synthetic"],
    ["https://twd20.com/?analytics=user#access_token=synthetic"]
  ];
  for (const [href, options] of disabledCases) {
    const result = run(href, options);
    assert.equal(result.context.twAnalyticsDisabled, true, href);
    assert.equal(result.tracked, false, href);
    assert.equal(result.scripts.length, 0, href);
    assert.equal(result.context.dataLayer.length, 0, href);
  }
  const saved = run("https://twd20.com/?embed=1&analytics=owner#s2=fixture");
  assert.equal(saved.context.location.href, "https://twd20.com/?embed=1#s2=fixture", "query and share hash preserved");
  assert.equal(run(saved.context.location.href, { storage: saved.storage }).tracked, false, "owner survives reload");
  assert.equal(run("https://twd20.com/?analytics=user", { owner: true }).tracked, true, "explicit opt-in clears owner");
  assert.equal(run("http://localhost:8000/?analytics=user", { owner: true }).tracked, false, "opt-in cannot bypass host gate");
  const blocked = run("https://twd20.com/?analytics=owner#s2=fixture", { blockedStorage: true });
  assert.equal(blocked.context.location.search, "?analytics=owner", "failed persistence retains owner for reload");
  const uninitialized = run("https://twd20.com/?analytics=owner");
  delete uninitialized.context.twAnalyticsDisabled;
  assert.equal(uninitialized.context.twAnalytics.track("uninitialized_probe"), false, "custom events fail closed before initialization");
  const referral = run("https://twd20.com/", { referrer: "https://example.org/private/synthetic?token=synthetic#secret" });
  assert.equal(referral.context.dataLayer.find(args => args[0] === "config")[2].page_referrer, "https://example.org/");
  assert(!JSON.stringify(referral.context.dataLayer).includes("synthetic"), "referrer credentials must not enter the event queue");
  console.log("Analytics isolation: hosts, owner persistence, query/share URL exclusion, sanitized location/referrer, display mode and both event paths passed (no network).");
}

async function prepareUiPage(page, fieldDetailsIntro) {
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  // 第一次選定職業等會自動打開角色能力視窗（入口教學），會打斷其他測試的玩家選擇；只有入口教學自己的測試保留。
  if (!fieldDetailsIntro) await page.addInitScript(() => { try { localStorage.setItem("dnd.fieldDetailsIntroSeen.v1", "1"); } catch {} });
  // 測試用：自訂內容存在裝置上的內容庫，套用角色不會讀資料裡的 __userContent。準備資料時先把它寫進內容庫（像 JSON 匯入），再套用角色；
  // 沒有 __userContent 時內容庫不動。
  await page.addInitScript(() => {
    window.applyCharacterWithLibrary = data => {
      if (data && Object.hasOwn(data, "__userContent")) window.UserContent.replaceLibrary(data.__userContent);
      return window.applyStateObject(data);
    };
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => browserErrors.push(String(error)));
  return page;
}

async function newUiPage(browser, { fieldDetailsIntro = false, ...options } = {}) {
  return prepareUiPage(await browser.newPage(options), fieldDetailsIntro);
}

// 要在同一個瀏覽器環境開第二個分頁時（storage 事件）：回傳 { context, page }，第二個分頁用 newTab()；用完關掉 context。
async function newUiContext(browser, { fieldDetailsIntro = false, ...options } = {}) {
  const context = await browser.newContext(options);
  const page = await prepareUiPage(await context.newPage(), fieldDetailsIntro);
  return { context, page, newTab: async () => prepareUiPage(await context.newPage(), fieldDetailsIntro) };
}

async function verifyUtilityMenuLayout(page) {
  await page.locator("#utility-menu-toggle").click();
  for (const [width, height] of [[390, 844], [360, 740], [320, 568], [479, 800], [480, 800], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(50);
    const layout = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      const menu = document.getElementById("utility-menu");
      const row = document.querySelector(".utility-menu__settings-row");
      const line = getComputedStyle(row, "::before");
      const backdrop = getComputedStyle(document.querySelector(".site-header"), "::before");
      const menuRect = menu.getBoundingClientRect();
      return {
        viewport: innerWidth,
        menu: menuRect.toJSON(),
        row: rect(".utility-menu__settings-row"),
        themeRow: rect(".utility-menu__theme-row"),
        segments: [...document.querySelectorAll(".utility-menu__segment")].map(el => el.getBoundingClientRect().toJSON()),
        divider: document.querySelector("#utility-menu > .utility-menu__divider").getBoundingClientRect().toJSON(),
        settingsTitle: (() => { const el = document.querySelector(".utility-menu__settings > legend"); return { text: el.textContent.trim(), ...el.getBoundingClientRect().toJSON() }; })(),
        line: { top: parseFloat(line.top), bottom: parseFloat(line.bottom), width: line.width, content: line.content },
        backdrop: backdrop.content,
        // 選單外的點：遮罩開著時點到的是頁首的遮罩，不是底下的頁面。
        outside: document.elementFromPoint(Math.max(2, menuRect.left - 4), Math.min(innerHeight - 2, menuRect.bottom + 4))?.closest(".site-header") !== null,
        menuOverflow: menu.scrollWidth - menu.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - innerWidth,
        settingOverflow: [...document.querySelectorAll(".utility-menu__setting")].map(el => el.scrollWidth - el.clientWidth),
        settings: [...document.querySelectorAll(".utility-menu__setting")].map(el => el.getBoundingClientRect().toJSON()),
        switches: [...document.querySelectorAll(".utility-menu__switch")].map(el => el.getBoundingClientRect().toJSON()),
        grids: [...menu.querySelectorAll(".utility-menu__grid")].map(grid => {
          const buttons = [...grid.children].filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect());
          return { columns: new Set(buttons.map(button => Math.round(button.left))).size, ids: [...grid.children].map(el => el.id || el.className),
            rows: buttons.reduce((rows, button, index) => (index % 2 ? rows : [...rows, Math.abs(button.top - (buttons[index + 1] || button).top) < 1]), []),
            overflow: [...grid.children].some(el => el.scrollWidth > el.clientWidth + 1) };
        }),
        clear: rect("#clear-storage-btn"),
        library: rect("#user-library-btn"),
        systemTitle: rect("#utility-menu-system-title")
      };
    });
    assert.equal(layout.settings.length, 4);
    assert.equal(layout.switches.length, 4);
    assert.deepEqual(layout.settingOverflow, [0, 0, 0, 0], `settings fit their column at ${width}`);
    assert(layout.menuOverflow <= 0 && layout.pageOverflow <= 0, `no horizontal scroll at ${width}`);
    layout.settings.forEach((setting, index) => assert.equal(layout.switches[index].right, setting.right));
    // 自動計算、擲骰功能、捲動按鈕、暗色模式。
    if (width < 360) {
      // 太窄放不下兩欄：照原本順序單欄排列，沒有直線。
      for (let index = 1; index < layout.settings.length; index++) assert(layout.settings[index - 1].bottom <= layout.settings[index].top);
      layout.settings.forEach(setting => { assert.equal(setting.left, layout.row.left); assert.equal(setting.right, layout.row.right); });
      assert.equal(layout.line.content, "none");
    } else {
      // 開關分左右兩欄：自動計算｜擲骰功能、捲動按鈕｜暗色模式；直線從「設定」標題下方開始、下接主題列的上框線。
      const [auto, dice, scroll, dark] = layout.settings;
      assert.equal(auto.top, dice.top, `first settings row at ${width}`);
      assert.equal(scroll.top, dark.top, `second settings row at ${width}`);
      assert(auto.bottom <= scroll.top, `settings rows stack at ${width}`);
      assert.equal(auto.left, layout.row.left);
      assert.equal(scroll.left, layout.row.left);
      assert.equal(dice.left, dark.left);
      assert.equal(auto.right, scroll.right, `left switches align at ${width}`);
      assert.equal(dice.right, layout.row.right);
      assert.equal(dark.right, layout.row.right);
      assert(auto.right < dice.left, `settings columns do not overlap at ${width}`);
      assert.equal(layout.line.content, '""');
      assert.equal(layout.line.width, "1px");
      assert.equal(layout.line.top, 0, `divider line starts below the settings title at ${width}`);
      assert(Math.abs((layout.row.bottom - layout.line.bottom) - layout.themeRow.top) < 1, `divider line reaches the theme row at ${width}`);
    }
    // 四個開關上方有「設定」標題，位在分隔線與開關之間。
    assert.equal(layout.settingsTitle.text, "設定");
    assert(layout.settingsTitle.top >= layout.divider.bottom && layout.settingsTitle.bottom <= layout.row.top, `settings title sits above the switches at ${width}`);
    // 主題：通欄一列，經典｜暖紙並排。
    assert.equal(layout.themeRow.left, layout.row.left);
    assert.equal(layout.themeRow.right, layout.row.right);
    assert.equal(layout.segments[0].top, layout.segments[1].top, `theme segments share a row at ${width}`);
    assert(layout.segments[0].right <= layout.segments[1].left);
    // 本機未啟用安裝入口：系統區是「自訂內容」與「清除紀錄」各橫跨一排（清除紀錄在下面）；其他區按鈕兩兩一列。
    assert.deepEqual(layout.grids.map(grid => grid.columns), [2, 2, 2, 1], `visible button columns at ${width}`);
    layout.grids.slice(0, 3).forEach(grid => assert(grid.rows.every(Boolean) && !grid.overflow, `button rows at ${width}: ${grid.ids}`));
    assert.deepEqual(layout.grids[2].ids, ["al-rules-btn", "reference-deities-btn", "open-sheet-download-btn", "open-qr-btn", "restart-onboarding-btn", "first-table-tour-btn"]);
    assert.deepEqual(layout.grids[3].ids, ["pwa-menu-btn", "user-library-btn", "clear-storage-btn"]);
    assert(!layout.grids[3].overflow, `system buttons fit at ${width}`);
    assert(layout.library.top >= layout.systemTitle.bottom && layout.clear.top >= layout.library.bottom, `clear records sits below 自訂內容 at ${width}`);
    for (const button of [layout.library, layout.clear]) {
      assert(Math.abs(button.left - layout.row.left) < 1 && Math.abs(button.right - layout.row.right) < 1, `system buttons take a full row at ${width}`);
    }
    if (width < 480) {
      // 手機：左右各留 0.5rem 的全寬面板，開啟時有遮罩。
      assert(Math.abs(layout.menu.left - 8) < 1 && Math.abs(layout.viewport - layout.menu.right - 8) < 1, `menu spans the viewport at ${width}: ${JSON.stringify(layout.menu)}`);
      assert.equal(layout.backdrop, '""');
      assert.equal(layout.outside, true, `backdrop covers the page at ${width}`);
    } else {
      assert.equal(layout.backdrop, "none");
      assert(layout.menu.width <= 22 * 16 + 2, `menu keeps its desktop width at ${width}`);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.DND_UI_SCREENSHOT_DIR) {
    fs.mkdirSync(process.env.DND_UI_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(process.env.DND_UI_SCREENSHOT_DIR, "menu.png") });
  }
  // 點遮罩關閉選單，點擊不穿透到底下的骰子按鈕。畫面拉高一點，讓骰子按鈕露在選單下方，點它的位置。
  await page.setViewportSize({ width: 390, height: 980 });
  await page.waitForFunction(() => innerWidth === 390 && innerHeight === 980 && getComputedStyle(document.querySelector(".site-header"), "::before").content !== "none");
  const fabTap = await page.evaluate(() => {
    const fab = document.getElementById("dice-roller-fab").getBoundingClientRect();
    const menu = document.getElementById("utility-menu").getBoundingClientRect();
    return { x: fab.left + fab.width / 2, y: fab.top + fab.height / 2, outside: fab.top > menu.bottom };
  });
  assert(fabTap.outside, "the dice button sits below the open menu");
  await page.mouse.click(fabTap.x, fabTap.y);
  assert.equal(await page.locator("#dice-roller-modal").evaluate(el => el.classList.contains("is-open")), false, "the backdrop tap does not reach the page");
  assert.equal(await page.locator("#utility-menu-toggle").getAttribute("aria-expanded"), "false", "tapping the backdrop closes the menu");
  assert.equal(await page.locator("#utility-menu").getAttribute("aria-hidden"), "true");
  assert.equal(await page.evaluate(() => document.getElementById("utility-menu").inert), true);
  // 跑團模式的選單按鈕在右上角，手機上的選單同樣是左右各留 0.5rem 的全寬面板。
  await page.evaluate(() => TabletopMode.setMode("tabletop"));
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator("#utility-menu-toggle").click();
    const box = await page.locator("#utility-menu").boundingBox();
    assert(Math.abs(box.x - 8) < 1 && Math.abs(width - box.x - box.width - 8) < 1, `tabletop menu spans the viewport at ${width}: ${JSON.stringify(box)}`);
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "utility-menu-toggle", "Escape returns focus to the toggle");
  }
  await page.evaluate(() => TabletopMode.setMode("sheet"));
  await page.setViewportSize({ width: 390, height: 844 });
}

async function verifyAppearanceAndLayout(browser, page, url) {
  const screenshot = async name => {
    if (!process.env.DND_UI_SCREENSHOT_DIR) return;
    fs.mkdirSync(process.env.DND_UI_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(process.env.DND_UI_SCREENSHOT_DIR, `${name}.png`) });
  };
  await page.goto(url);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.uiTheme), "warm");
  await page.locator("#legal-close-btn").click();
  await verifyUtilityMenuLayout(page);
  await page.locator("#class").selectOption("rogue");
  await page.locator("#level").selectOption("3");
  await page.locator("#race").selectOption("human");
  await page.locator("#utility-menu-toggle").click();
  for (const family of ["classic", "warm"]) for (const mode of ["light", "dark"]) {
    const stateBefore = await page.evaluate(() => JSON.stringify(collectStateObject()));
    if (await page.locator("#theme-toggle").isChecked() !== (family === "warm")) await page.locator(".utility-menu__segment", { hasText: family === "warm" ? "暖紙" : "經典" }).click();
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== mode) await page.locator(".utility-menu__setting--dark").click();
    assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.uiTheme, document.documentElement.dataset.theme]), [family, mode]);
    assert.equal(await page.evaluate(() => JSON.stringify(collectStateObject())), stateBefore, "appearance controls must not change character JSON");
    await page.reload();
    assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.uiTheme, document.documentElement.dataset.theme]), [family, mode], "both settings survive reload");
    const expectedLogo = `.legal-modal-logo-${family} .legal-modal-logo-${mode}`;
    const legalModal = page.locator("#legal-modal");
    assert.equal(await legalModal.locator(expectedLogo).isVisible(), true);
    assert.equal(await legalModal.locator(".legal-modal-logo-classic img:visible, .legal-modal-logo-warm img:visible").count(), 1);
    // 技能頁不放 logo，分組清單不被裝飾隔開。
    assert.equal(await page.locator("#tab-skills img").count(), 0);
    assert.equal(await legalModal.locator(expectedLogo).evaluate(el => el.complete && el.naturalWidth > 0), true);
    await screenshot(`${family}-${mode}-logo`);
    assert.equal(await page.locator('script[src*="legal-about.js"]').count(), 0, "About must load on demand");
    await legalModal.locator(".legal-about-trigger:visible").first().click();
    const about = page.locator("#legal-about-modal");
    await about.getByRole("heading", { name: "SRD Attribution", exact: true }).waitFor();
    assert.equal(await page.locator("iframe").count(), 0);
    assert.equal(await about.getByText("twD20｜Legal & About", { exact: true }).count(), 0);
    const aboutColors = await about.evaluate(root => {
      const surface = getComputedStyle(root.querySelector(".app-dialog__surface"));
      const body = getComputedStyle(root.querySelector(".legal-about-content p"));
      return { background: surface.backgroundColor, text: body.color };
    });
    assert.deepEqual(aboutColors, {
      background: { "classic-light": "rgba(255, 255, 255, 0.96)", "classic-dark": "rgb(32, 40, 51)", "warm-light": "rgb(255, 249, 239)", "warm-dark": "rgb(38, 33, 29)" }[`${family}-${mode}`],
      text: { "classic-light": "rgb(51, 65, 93)", "classic-dark": "rgb(223, 226, 231)", "warm-light": "rgb(61, 48, 39)", "warm-dark": "rgb(226, 214, 194)" }[`${family}-${mode}`]
    });
    assert.equal(await about.locator(".app-dialog__body").evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await about.getByRole("button", { name: "回到角卡" }).evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Escape");
    assert.equal(await about.count(), 0);
    assert.equal(await page.locator("#utility-menu-toggle").evaluate(el => el === document.activeElement), true);

    // Share mode locks identity selects; every appearance must show them gray yet readable.
    const lockedSelect = await page.evaluate(() => {
      const select = document.getElementById("class");
      const channels = color => color.match(/[\d.]+/g).slice(0, 3).map(Number);
      const luminance = color => {
        const [r, g, b] = channels(color).map(value => { value /= 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      select.style.transition = "none";
      const enabledBackground = getComputedStyle(select).backgroundColor;
      select.disabled = true;
      const style = getComputedStyle(select);
      const [light, dark] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
      const result = { gray: style.backgroundColor !== enabledBackground, opacity: style.opacity, contrast: (light + 0.05) / (dark + 0.05) };
      select.disabled = false;
      select.style.removeProperty("transition");
      return result;
    });
    assert.equal(lockedSelect.gray, true, `${family}-${mode} disabled select uses a gray background`);
    assert.equal(lockedSelect.opacity, "1", `${family}-${mode} disabled select is not faded`);
    assert(lockedSelect.contrast >= 4.5, `${family}-${mode} disabled select contrast ${lockedSelect.contrast.toFixed(2)}`);

    // Buttons with their own fill must keep a readable label at rest and on hover; the generic button hover must not replace that fill.
    await page.evaluate(() => {
      const host = document.createElement("div");
      host.id = "contrast-fill-fixture";
      host.style.cssText = "position:fixed;top:0;left:0;z-index:2147483647;display:grid;gap:4px;width:200px;background:var(--surface-soft)";
      host.innerHTML = '<button class="app-dialog__button app-dialog__button--danger">a</button><button class="app-dialog__button app-dialog__button--primary">b</button><button class="spell-picker-selected-toggle" aria-pressed="true">c</button><div class="adventure-journal" style="position:static;display:block;width:auto;height:auto;min-height:0;padding:0;background:none"><button class="journal-primary">d</button></div><button class="dice-roller-roll">e</button><button class="money-submit-btn">f</button><button class="tabletop-condition-modal__apply">g</button><button class="tabletop-primary-button">h</button><button id="tour-next-btn">i</button><button class="weapon-mastery-badge" style="position:static;transform:none">j</button>';
      document.body.append(host);
      host.querySelectorAll("button").forEach(button => { button.style.transition = "none"; });
    });
    const fillButtons = page.locator("#contrast-fill-fixture button");
    for (let index = 0; index < await fillButtons.count(); index += 1) {
      for (const hovered of [false, true]) {
        await (hovered ? fillButtons.nth(index).hover() : page.mouse.move(380, 800));
        const fill = await fillButtons.nth(index).evaluate(button => {
          const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = "rgba(0,0,0,0)"; context.fillStyle = color; context.fillRect(0, 0, 1, 1); const data = context.getImageData(0, 0, 1, 1).data; return [data[0], data[1], data[2], data[3] / 255]; };
          const over = (front, back) => [0, 1, 2].map(i => front[i] * front[3] + back[i] * (1 - front[3]));
          const luminance = rgb => { const [r, g, b] = rgb.map(value => { value /= 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const ratio = (a, b) => { const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (light + 0.05) / (dark + 0.05); };
          const style = getComputedStyle(button);
          const surface = over(rgba(getComputedStyle(document.getElementById("contrast-fill-fixture")).backgroundColor), [255, 255, 255]);
          const stops = style.backgroundImage === "none" ? [] : style.backgroundImage.match(/rgba?\([^)]*\)|color\([^)]*\)/g) || [];
          const fills = (stops.length ? stops : [style.backgroundColor]).map(color => over(rgba(color), surface));
          const text = rgba(style.color);
          return { label: button.className || button.id, contrast: Math.min(...fills.map(back => ratio(over(text, back), back))) };
        });
        assert(fill.contrast >= 4.5, `${family}-${mode} ${fill.label} ${hovered ? "hover" : "rest"} contrast ${fill.contrast.toFixed(2)}`);
      }
    }
    await page.evaluate(() => document.getElementById("contrast-fill-fixture").remove());
    await page.mouse.move(0, 0);

    const bg = await page.locator("html").evaluate(el => getComputedStyle(el).backgroundImage);
    assert.equal(bg.includes("url("), false, "page backgrounds must not load image assets");
    if (family === "warm" && mode === "light") assert.equal(bg, "none", "warm light uses a solid page background");
    if (family === "classic" && mode === "dark") {
      assert.equal(bg, "none", "classic dark uses a solid navy canvas without blue light effects");
      const colors = await page.evaluate(() => {
        const paint = selector => {
          const style = getComputedStyle(document.querySelector(selector));
          return [style.backgroundColor, style.color];
        };
        return { canvas: getComputedStyle(document.documentElement).backgroundColor,
          primary: paint("#legal-onboarding-btn"), navigation: paint(".tab-button.active"),
          identity: getComputedStyle(document.querySelector('.basic-pair-field--class .mini-stat-label--features')).color };
      });
      assert.deepEqual(colors, { canvas: "rgb(12, 23, 41)", primary: ["rgb(197, 164, 108)", "rgb(12, 23, 41)"],
        navigation: ["rgb(197, 164, 108)", "rgb(12, 23, 41)"], identity: "rgb(234, 211, 164)" },
      "classic dark uses brass actions with dark ink and pale gold identity labels");
    }
    // 數字字色：自動算的是 --auto-value，手填的是一般字色；開關控制的數字跟著自動計算開關，調整值一直是自動的。
    const readNumberColors = () => {
      // A fresh probe per token: recolouring one probe would read the old colour mid-transition.
      const resolve = token => {
        const probe = document.createElement("span");
        probe.style.cssText = `transition: none; color: var(${token})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      };
      const auto = resolve("--auto-value"), text = resolve("--text");
      return ["#hp-display", "#initiative-input", "#save-str", "#spell-save-dc", "#str-mod", ".skill-group-mod", "#hp", "#str", "#atk-main-hit", "#atk-main-name"].map(selector => {
        const color = getComputedStyle(document.querySelector(selector)).color;
        return color === auto ? "auto" : color === text ? "text" : color;
      });
    };
    // The derived inputs fade their colour, so poll until it settles.
    const expectNumberColors = async (expected, message) => {
      let actual;
      for (let attempt = 0; attempt < 20; attempt++) {
        actual = await page.evaluate(readNumberColors);
        if (JSON.stringify(actual) === JSON.stringify(expected)) break;
        await page.waitForTimeout(50);
      }
      assert.deepEqual(actual, expected, `${family}-${mode}: ${message}`);
    };
    const setAutoCalculation = checked => page.evaluate(checked => {
      const toggle = document.getElementById("auto-calculate-key-stats-toggle");
      toggle.checked = checked;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
    }, checked);
    assert.equal(await page.locator("#auto-calculate-key-stats-toggle").isChecked(), true);
    // 武器命中看武器攻擊自己的 AUTO 開關，不跟著自動計算開關；武器名稱不是數字，一直是一般字色。
    await expectNumberColors(["auto", "auto", "auto", "auto", "auto", "auto", "text", "text", "auto", "text"], "calculated numbers use the auto colour");
    await setAutoCalculation(false);
    await expectNumberColors(["text", "text", "text", "text", "auto", "auto", "text", "text", "auto", "text"], "manual numbers use the text colour");
    await setAutoCalculation(true);
    await expectNumberColors(["auto", "auto", "auto", "auto", "auto", "auto", "text", "text", "auto", "text"], "turning calculation back on restores the auto colour");
    const setWeaponAutomation = checked => page.evaluate(checked => {
      const toggle = document.getElementById("weapon-attack-automation");
      toggle.checked = checked;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
    }, checked);
    await setWeaponAutomation(false);
    await expectNumberColors(["auto", "auto", "auto", "auto", "auto", "auto", "text", "text", "text", "text"], "manual weapon attack numbers use the text colour");
    await setWeaponAutomation(true);
    assert.equal(await page.locator("#atk-main-hit").evaluate(el => {
      el.classList.add("is-calculation-enabled");
      const line = getComputedStyle(el).textDecorationLine;
      el.classList.remove("is-calculation-enabled");
      return line;
    }), "none", `${family}-${mode}: weapon attack numbers that open the calculation popup have no underline`);
    await page.locator("#utility-menu-toggle").click();
    await screenshot(`${family}-${mode}-menu`);
    await page.locator(".utility-menu__setting--dark").waitFor({ state: "visible" });
    // 暗色模式是 role="switch" 的勾選框，狀態跟著目前明暗；主題是單選鈕，只有目前主題被選取。
    assert.deepEqual(await page.evaluate(() => ({
      dark: document.getElementById("color-mode-toggle").checked,
      role: document.getElementById("color-mode-toggle").getAttribute("role"),
      warm: document.getElementById("theme-toggle").checked,
      classic: document.getElementById("theme-classic-option").checked,
      group: document.querySelector(".utility-menu__segmented").getAttribute("role"),
      label: document.querySelector(".utility-menu__segmented").getAttribute("aria-labelledby"),
      stale: document.getElementById("theme-current-label")
    })), { dark: mode === "dark", role: "switch", warm: family === "warm", classic: family === "classic", group: "radiogroup", label: "utility-menu-theme-title", stale: null });
    await page.locator("#color-mode-toggle").focus();
    assert.equal(await page.locator("#color-mode-toggle").evaluate(el => document.activeElement === el), true, "dark mode switch receives keyboard focus");
    await page.keyboard.press("Space");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), mode === "dark" ? "light" : "dark");
    await page.keyboard.press("Space");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), mode, "Space restores brightness");
    await page.locator(`#${family === "warm" ? "theme-toggle" : "theme-classic-option"}`).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.uiTheme), family === "warm" ? "classic" : "warm", "arrow keys switch the theme");
    await page.keyboard.press("ArrowLeft");
    assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.uiTheme, document.documentElement.dataset.theme]), [family, mode], "keyboard switches are independent");
    assert.equal(await page.locator("#utility-menu").getAttribute("aria-hidden"), "false", "appearance controls keep the menu open");
    await page.locator("#utility-menu-toggle").click();

    for (const width of [320, 360, 390, 430, 720, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      for (const cls of ["fighter", "rogue"]) {
        await page.evaluate(() => showTab("basic"));
        await page.locator("#class").selectOption(cls);
        await page.evaluate(() => showTab("skills"));
        const layout = await page.evaluate(() => {
          const rect = el => el.getBoundingClientRect();
          const cells = [...document.querySelectorAll(".skill-cell")];
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            columns: getComputedStyle(document.querySelector(".skill-grid")).gridTemplateColumns.split(" ").length,
            bad: cells.some(cell => [...cell.querySelectorAll("input,label")].filter(el => rect(el).width > 0).some(el => rect(el).right > rect(cell).right + 1 || rect(el).left < rect(cell).left - 1)),
            checkboxes: [...document.querySelectorAll('.skill-rank-controls input')].filter(el => rect(el).width > 0).every(el => rect(el).width === 20 && rect(el).height === 20),
            targets: [...document.querySelectorAll('.skill-rank-target')].filter(el => rect(el).width > 0).every(el => rect(el).width >= 28 && rect(el).height >= 44),
            separated: cells.every(cell => rect(cell.querySelector(".skill-rank-controls")).right <= rect(cell.querySelector(".skill-tip")).left && rect(cell.querySelector(".skill-tip")).right <= rect(cell.querySelector('input[type="text"]')).left),
            legend: getComputedStyle(document.querySelector(".skill-legend")).display,
            expertiseLegend: getComputedStyle(document.querySelector("[data-expertise-legend]")).display,
            expertise: !document.querySelector('#exp-運動').closest('label').hidden,
            saveColumns: getComputedStyle(document.querySelector(".save-grid")).gridTemplateColumns.split(" ").length,
            saveOrder: [...document.querySelectorAll(".save-pair input[type=text]")].map(el => el.id.replace("save-", "")),
            saveNames: [...document.querySelectorAll(".save-name")].map(el => el.textContent),
            saveTargets: [...document.querySelectorAll(".save-name")].every(el => rect(el).height >= 44 && el.scrollWidth <= el.clientWidth && rect(el.querySelector("input")).width === rect(el).width && rect(el.querySelector("input")).height === rect(el).height),
            saveRows: new Set([...document.querySelectorAll(".save-pair")].map(el => Math.round(rect(el).top))).size,
            groupColumns: [...document.querySelectorAll(".skill-group-heading")].map(el => Math.round(rect(el).left)),
            // 只看技能名稱（span）；名稱旁的圓框 A／D 與 ✦ 也是 .skill-tip 按鈕。
            skillOrder: [...document.querySelectorAll(".skill-grid .skill-name > span.skill-tip")].map(el => el.dataset.skill).join(""),
            sectionOrder: [...document.querySelectorAll("#tab-skills .skill-section-heading h3")].map(el => el.textContent),
            notes: rect(document.getElementById("skill-extra")).height > 40,
            detail: (() => {
              const language = rect(document.querySelector(".language-card")), tool = rect(document.querySelector(".tool-card")), add = rect(document.getElementById("add-tool-proficiency")), list = rect(document.getElementById("tool-proficiency-list"));
              return { sideBySide: Math.abs(language.top - tool.top) < 1 && tool.left >= language.right, sameHeight: Math.abs(language.height - tool.height) < 1, sameWidth: Math.abs(language.width - tool.width) < 1, stacked: tool.top >= language.bottom, addBelow: add.top >= list.bottom };
            })()
          };
        });
        assert.equal(layout.overflow || layout.bad, false, JSON.stringify({ family, mode, width, cls, layout }));
        assert.equal(layout.checkboxes, true);
        assert.notEqual(layout.legend, "none");
        assert.equal(layout.expertise, cls === "rogue");
        assert.equal(layout.targets, true, "rank targets keep their touch area");
        assert.equal(layout.separated, true, "rank target, name and value do not overlap");
        assert.equal(layout.expertiseLegend !== "none", cls === "rogue", "expertise legend follows availability");
        const wide = width >= 720;
        assert.equal(layout.columns, wide ? 4 : 2);
        assert.equal(new Set(layout.groupColumns).size, wide ? 4 : 2, "ability groups stay in their columns");
        assert.deepEqual([layout.saveColumns, layout.saveRows], wide ? [6, 1] : [3, 2]);
        assert.deepEqual(layout.saveOrder, ["str", "dex", "con", "int", "wis", "cha"]);
        assert.deepEqual(layout.saveNames, ["力量", "敏捷", "體質", "智力", "感知", "魅力"], "saves show Chinese names only");
        assert.equal(layout.saveTargets, true, "the whole save name area is the toggle and nothing overflows");
        assert.equal(layout.skillOrder, "運動體操巧手隱匿奧祕歷史調查自然宗教馴獸洞悉醫藥察覺求生欺瞞威嚇表演遊說", "source order feeds the tabletop list");
        assert.deepEqual(layout.sectionOrder, ["屬性豁免", "技能", "語言", "工具", "技能/工具筆記區"]);
        assert.equal(layout.notes, true, "notes stay open");
        assert.equal(layout.detail.addBelow, true, "add tool button stays below the list");
        if (wide) assert.deepEqual([layout.detail.sideBySide, layout.detail.sameHeight, layout.detail.sameWidth], [true, true, true], "language and tools share a row");
        else assert.equal(layout.detail.stacked, true, "language stacks above tools");
      }
      if (width === 720) await screenshot(`${family}-${mode}-skills-wide`);
      await page.evaluate(() => { TabletopMode.setMode("tabletop"); });
      await page.locator("#tabletop-tab-skills").click();
      assert.equal(await page.locator(".tabletop-skill-legend").isVisible(), true);
      assert.equal(await page.locator(".tabletop-skill-value").count(), 18);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.equal(await page.locator(".tabletop-skill-value > .tabletop-inline-roll").evaluateAll(els => els.every(el => el.getBoundingClientRect().height >= 44 && el.firstElementChild.classList.contains("tabletop-skill-value__rank"))), true);
      const tabletopSkillColumns = await page.locator(".tabletop-skill-values").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      assert.equal(tabletopSkillColumns, width < 340 ? 1 : width < 405 ? 2 : 3, JSON.stringify({ family, mode, width, tabletopSkillColumns }));
      if (width === 390) await screenshot(`${family}-${mode}-tabletop`);
      await page.evaluate(() => TabletopMode.setMode("sheet"));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await screenshot(`${family}-${mode}-skills`);
    // 上一輪結尾鎖住技能熟練：本機偏好在重新整理後仍鎖著，解鎖後才進行下面的點擊檢查。
    const skillRankLock = page.locator('.skill-rank-lock[data-rank-lock="skills"]');
    const saveRankLock = page.locator('.skill-rank-lock[data-rank-lock="saves"]');
    const firstAppearance = family === "classic" && mode === "light";
    assert.deepEqual([await skillRankLock.getAttribute("aria-pressed"), await saveRankLock.getAttribute("aria-pressed")],
      [firstAppearance ? "false" : "true", "false"], "the skill lock starts unlocked and survives reload");
    if (!firstAppearance) await skillRankLock.click();
    // 單一切換區走真實勾選框：可專精 ○→●→◆→○，不能專精 ○→●→○；圖示跟著勾選狀態。
    const rankControl = page.locator(".skill-rank-controls").filter({ has: page.locator("#prof-運動") });
    const rankState = () => page.evaluate(() => {
      const prof = document.getElementById("prof-運動"), exp = document.getElementById("exp-運動");
      return [prof.checked, exp.checked, getComputedStyle(prof.closest(".skill-rank-controls").querySelector(".skill-rank-mark"), "::before").content.replaceAll('"', "")];
    });
    await page.evaluate(() => { document.getElementById("prof-運動").checked = false; document.getElementById("exp-運動").checked = false; });
    assert.equal(await page.locator("#exp-運動").isDisabled(), false);
    assert.deepEqual(await rankState(), [false, false, "○"]);
    await rankControl.click();
    assert.deepEqual(await rankState(), [true, false, "●"]);
    await rankControl.click();
    assert.deepEqual(await rankState(), [false, true, "◆"]);
    await rankControl.click();
    assert.deepEqual(await rankState(), [false, false, "○"]);
    await page.locator("#prof-運動").focus();
    await page.keyboard.press("Space");
    assert.deepEqual(await rankState(), [true, false, "●"], "keyboard reaches the real checkbox");
    assert.deepEqual(await page.evaluate(() => {
      const box = document.getElementById("prof-運動");
      return [getComputedStyle(box.closest(".skill-rank-controls")).outlineStyle, getComputedStyle(box).outlineStyle];
    }), ["solid", "none"], "the focus ring is drawn once, on the toggle area");
    await page.keyboard.press("Space");
    await page.evaluate(() => showTab("basic"));
    await page.locator("#class").selectOption("fighter");
    await page.evaluate(() => showTab("skills"));
    await rankControl.click();
    assert.deepEqual(await rankState(), [true, false, "●"]);
    await rankControl.click();
    assert.deepEqual(await rankState(), [false, false, "○"]);
    // 豁免用同一組符號，點名稱區在 ○ 與 ● 之間切換；勾選框仍是唯一狀態，鍵盤和缺項提示都要聚焦得到。
    const saveState = () => page.evaluate(() => {
      const box = document.getElementById("prof-wis");
      return [box.checked, getComputedStyle(box.parentElement.querySelector(".skill-rank-mark"), "::before").content.replaceAll('"', "")];
    });
    assert.deepEqual(await saveState(), [false, "○"]);
    await page.locator('.save-name[for="prof-wis"]').click();
    assert.deepEqual(await saveState(), [true, "●"]);
    await page.locator('.save-name[for="prof-wis"]').click();
    assert.deepEqual(await saveState(), [false, "○"]);
    await page.locator("#prof-wis").focus();
    await page.keyboard.press("Space");
    assert.deepEqual(await saveState(), [true, "●"], "keyboard reaches the real save checkbox");
    await page.keyboard.press("Space");
    assert.notEqual(await page.locator("#prof-wis").evaluate(el => getComputedStyle(el).opacity), "0", "reminder jumps skip controls with zero opacity");
    // 熟練鎖：標題列最右側、和標題同一列；解鎖淡色開口鎖，鎖住一般字色實心鎖身。
    const rankLockLook = () => page.evaluate(() => [...document.querySelectorAll(".skill-rank-lock")].map(button => {
      const heading = button.closest(".skill-section-heading");
      const probe = token => { const span = document.createElement("span"); span.style.color = `var(${token})`; document.body.append(span); const color = getComputedStyle(span).color; span.remove(); return color; };
      const box = button.getBoundingClientRect(), headingBox = heading.getBoundingClientRect(), titleBox = heading.querySelector("h3").getBoundingClientRect();
      const centerY = box.top + box.height / 2;
      return {
        tone: getComputedStyle(button).color === probe("--text") ? "text" : getComputedStyle(button).color === probe("--text-muted") ? "muted" : getComputedStyle(button).color,
        shackle: getComputedStyle(button.querySelector(".skill-rank-lock__shackle-closed")).display !== "none" ? "closed" : "open",
        filled: getComputedStyle(button.querySelector(".skill-rank-lock__body")).fill !== "none",
        atRight: box.right >= headingBox.right - 1 && box.right <= headingBox.right + 6,
        titleRow: centerY >= titleBox.top && centerY <= titleBox.bottom,
        size: box.width >= 32 && box.height >= 32
      };
    }));
    for (const width of [390, 1200]) {
      await page.setViewportSize({ width, height: 844 });
      // 改完視窗寬馬上量、不等畫格：圖例的 order 若有轉場（減少動態效果時全站是 0.01ms），這一格鎖頭會被擠離右緣。
      assert.deepEqual(await rankLockLook(), Array(2).fill({ tone: "muted", shackle: "open", filled: false, atRight: true, titleRow: true, size: true }), `unlocked look at ${width}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await skillRankLock.click();
    assert.deepEqual((await rankLockLook()).map(look => [look.tone, look.shackle, look.filled]), [["muted", "open", false], ["text", "closed", true]], "only the skill lock closes");
    assert.deepEqual(await page.evaluate(() => [dndStorage.getItem("dnd.skillRanksLocked.v1"), dndStorage.getItem("dnd.saveRanksLocked.v1") === "true"]), ["true", false]);
    // 鎖住時滑鼠、空白鍵、直接 click() 都改不動，鎖頭晃一下；技能說明照常開；程式改勾選照常；豁免各自獨立。
    const lockedBefore = await rankState();
    await rankControl.click();
    await page.locator("#prof-運動").focus();
    await page.keyboard.press("Space");
    assert.deepEqual(await rankState(), lockedBefore, "locked skill ranks ignore clicks and Space");
    assert.deepEqual(await page.evaluate(() => {
      // 這時是戰士，專精格停用、click() 不會送出事件，所以點熟練格；先拿掉前面點擊留下的晃動標記，確認是這一次加上的。
      const lockButton = document.querySelector('.skill-rank-lock[data-rank-lock="skills"]');
      const box = document.getElementById("prof-運動");
      lockButton.classList.remove("is-nudged");
      box.click();
      return [box.checked, lockButton.classList.contains("is-nudged")];
    }), [false, true], "a blocked click nudges the lock");
    await page.locator('#skill-bonus-section span.skill-tip[data-skill="運動"]').click();
    assert.equal(await page.locator("#skillPopup").isVisible(), true, "skill names still open their tip");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => { const box = document.getElementById("prof-運動"); box.checked = !box.checked; const result = box.checked; box.checked = !box.checked; return result !== box.checked; }), true);
    await page.locator('.save-name[for="prof-wis"]').click();
    assert.deepEqual(await saveState(), [true, "●"], "saves keep their own lock");
    await saveRankLock.click();
    await page.locator('.save-name[for="prof-wis"]').click();
    assert.deepEqual(await saveState(), [true, "●"], "locked saves ignore clicks");
    // 自動計算關閉時，同一個鎖也鎖住該區的數字與「填入計算值」：數字唯讀、外觀不變、鎖頭晃一下；程式寫入照常，解鎖後可以改。
    {
      const setAutomatic = on => page.evaluate(value => { const toggle = document.getElementById("auto-calculate-key-stats-toggle"); toggle.checked = value; toggle.dispatchEvent(new Event("change", { bubbles: true })); }, on);
      const valueLook = () => page.evaluate(() => ["save-wis", "skill-運動"].map(id => {
        const input = document.getElementById(id), style = getComputedStyle(input);
        return [input.readOnly, style.borderTopWidth, style.backgroundColor, style.color, style.cursor].join("|");
      }));
      const original = await page.evaluate(() => ["save-wis", "skill-運動"].map(id => document.getElementById(id).value));
      await setAutomatic(false);
      await page.waitForTimeout(400); // 輸入框外觀有轉場，等它結束再量。
      await page.mouse.move(2, 2);
      const lockedLook = await valueLook();
      assert.deepEqual(lockedLook.map(look => look.split("|")[0]), ["true", "true"], "locked sections keep their numbers read-only in manual mode");
      await page.evaluate(() => { document.getElementById("save-wis").value = "+9"; document.getElementById("skill-運動").value = "+9"; });
      for (const [id, button, lock] of [["save-wis", "calculate-saves-button", "saves"], ["skill-運動", "calculate-skills-button", "skills"]]) {
        const nudged = () => page.evaluate(name => { const el = document.querySelector(`.skill-rank-lock[data-rank-lock="${name}"]`); const result = el.classList.contains("is-nudged"); el.classList.remove("is-nudged"); return result; }, lock);
        await nudged();
        await page.locator(`#${id}`).click();
        await page.keyboard.type("1");
        assert.equal(await nudged(), true, `${id}: clicking a locked number nudges the lock`);
        await page.locator(`#${button}`).click();
        assert.equal(await nudged(), true, `${id}: the blocked fill nudges the lock`);
        assert.equal(await page.locator(`#${id}`).inputValue(), "+9", `${id}: locked number ignores typing and the fill button`);
      }
      await saveRankLock.click();
      await page.mouse.move(2, 2);
      const unlockedLook = await valueLook();
      assert.deepEqual([unlockedLook[0].split("|")[0], unlockedLook[1].split("|")[0]], ["false", "true"], "unlocking saves frees only the save numbers");
      assert.deepEqual(unlockedLook.map(look => look.split("|").slice(1).join("|")), lockedLook.map(look => look.split("|").slice(1).join("|")), "locked numbers look the same as editable ones");
      await page.locator("#save-wis").fill("+4");
      assert.equal(await page.locator("#save-wis").inputValue(), "+4", "unlocked numbers are editable");
      await saveRankLock.click();
      await page.evaluate(values => ["save-wis", "skill-運動"].forEach((id, index) => { document.getElementById(id).value = values[index]; }), original);
      await setAutomatic(true);
      await page.waitForFunction(() => document.getElementById("save-wis").readOnly && !document.querySelector(".app-dialog[open], dialog.app-dialog[open]"));
      // 自動計算開著時點數字是看計算說明，鎖不攔。
      assert.equal(await page.evaluate(() => { const el = document.querySelector('.skill-rank-lock[data-rank-lock="skills"]'); el.classList.remove("is-nudged"); document.getElementById("skill-運動").click(); return el.classList.contains("is-nudged"); }), false, "automatic numbers do not nudge the lock");
      await page.keyboard.press("Escape");
    }
    if (firstAppearance) {
      // 六大屬性：360px 以下三欄兩列，以上一列六格（360–719px 等比例縮小）；輸入框字級不低於 16px。
      // 標記不影響縮寫置中：窄的六格版放在方框上方（✦ 左、圓框右，單一個置中），其餘寬度掛在縮寫兩側（✦ 左、圓框右）。
      await page.evaluate(() => showTab("basic"));
      const setAbilityMarks = marks => page.evaluate(list => document.querySelectorAll("#tab-basic .ability-title").forEach((title, index) => {
        title.querySelectorAll(".validate-mark").forEach(el => el.remove());
        for (const mark of list[index] || "") {
          const button = document.createElement("button");
          button.type = "button";
          button.className = mark === "s" ? "skill-tip ability-effect-tip validate-mark" : "skill-tip roll-mode-badge validate-mark";
          if (mark === "s") button.textContent = "✦"; else button.innerHTML = `<span class="info-icon">${mark}</span>`;
          title.appendChild(button);
        }
      }), marks);
      const abilityLayout = () => page.evaluate(() => {
        const rect = el => el.getBoundingClientRect();
        const grid = document.querySelector("#tab-basic .ability-grid");
        const cells = [...grid.querySelectorAll(".ability")];
        return {
          columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
          gridTop: Math.round(rect(grid).top - rect(grid.parentElement).top),
          height: Math.round(rect(grid).height),
          scoreFont: parseFloat(getComputedStyle(cells[0].querySelector(".ability-score")).fontSize) >= 16,
          fits: document.documentElement.scrollWidth <= innerWidth && cells.every(cell => [".modifier-main", ".ability-score"].every(selector => { const el = cell.querySelector(selector); return !el || (rect(el).left >= rect(cell).left && rect(el).right <= rect(cell).right); })),
          cells: cells.map(cell => {
            const title = cell.querySelector(".ability-title"), box = rect(cell);
            const range = document.createRange(); range.selectNodeContents(title.firstChild);
            const text = range.getBoundingClientRect(), center = box.left + box.width / 2;
            return {
              centered: Math.abs(text.left + text.width / 2 - center) <= 1.5,
              marks: [...title.querySelectorAll("button")].map(button => {
                const mark = rect(button), middle = mark.left + mark.width / 2;
                return [button.textContent, mark.bottom <= box.top + 1 ? "above" : mark.top >= box.top && mark.bottom <= box.bottom ? "inside" : "off",
                  Math.abs(middle - center) <= 1.5 ? "center" : middle < center ? "left" : "right", mark.right <= text.left + 1 || mark.left >= text.right - 1 || mark.bottom <= text.top + 1].join(" ");
              })
            };
          })
        };
      });
      await page.evaluate(() => ["str", "dex", "con", "int", "wis", "cha"].forEach((id, index) => { const input = document.getElementById(id); input.value = [16, 14, 15, 8, 12, 30][index]; input.dispatchEvent(new Event("input", { bubbles: true })); }));
      for (const [width, columns, maxHeight, placement] of [[340, 3, 300, "inside"], [360, 6, 120, "above"], [390, 6, 130, "above"], [719, 6, 180, "above"], [720, 6, 180, "inside"], [1200, 6, 180, "inside"]]) {
        await page.setViewportSize({ width, height: 844 });
        await setAbilityMarks([]);
        await page.waitForTimeout(350); // 卡片的內距與字級有轉場，等它結束再量。
        const plain = await abilityLayout();
        assert.deepEqual([plain.columns, plain.height <= maxHeight, plain.scoreFont, plain.fits, plain.cells.every(cell => cell.centered)], [columns, true, true, true, true], `ability grid at ${width}: ${JSON.stringify(plain)}`);
        await setAbilityMarks(["s", "", "A", "D", "sA", ""]);
        await page.waitForTimeout(350);
        const marked = await abilityLayout();
        const sides = placement === "above" ? ["center", "center", "left", "right"] : ["left", "right", "left", "right"];
        assert.deepEqual(marked.cells.map(cell => cell.marks), [[`✦ ${placement} ${sides[0]} true`], [], [`A ${placement} ${sides[1]} true`], [`D ${placement} ${sides[1]} true`], [`✦ ${placement} ${sides[2]} true`, `A ${placement} ${sides[3]} true`], []], `ability marks at ${width}`);
        assert.deepEqual([marked.cells.every(cell => cell.centered), marked.height, marked.gridTop > plain.gridTop], [true, plain.height, placement === "above"], `marks keep the abbreviations centred and only the narrow row makes room above at ${width}`);
      }
      await setAbilityMarks([]);
      await page.evaluate(() => ["str", "dex", "con", "int", "wis", "cha"].forEach(id => { const input = document.getElementById(id); input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); }));
      await page.setViewportSize({ width: 390, height: 844 });
      // 危害的每日需求表：動作頁在 720px 以上改用橫式三列（Size／體型／每日需求），以下是直式。
      await page.evaluate(() => showTab("actions"));
      await page.locator("#hazard-reference-tab").click();
      await page.locator("#hazard-button-grid button", { hasText: "失調" }).click();
      const hazardTables = () => page.evaluate(() => [...document.querySelectorAll("#hazard-display-grid table")].filter(table => getComputedStyle(table).display !== "none").map(table => ({
        rows: [...table.rows].map(row => [...row.cells].map(cell => cell.firstChild.textContent).join(",")),
        fits: table.getBoundingClientRect().right <= table.closest(".condition-display-card").getBoundingClientRect().right + 1
      })));
      await page.setViewportSize({ width: 719, height: 844 });
      const tall = await hazardTables();
      assert.deepEqual([tall.length, tall[0].rows.length, tall[0].rows[1]], [1, 7, "微型,1/4 磅"], "narrow hazard table lists one size per row");
      await page.setViewportSize({ width: 720, height: 844 });
      assert.deepEqual(await hazardTables(), [{ rows: ["Size,Tiny,Small,Medium,Large,Huge,Gargantuan", "體型,微型,小型,中型,大型,巨型,超巨型", "每日需求,1/4 磅,1 磅,1 磅,4 磅,16 磅,64 磅"], fits: true }], "wide hazard table has three rows");
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator("#condition-reference-tab").click();
      await page.evaluate(() => showTab("skills"));
    }
    await saveRankLock.click();
    await page.locator('.save-name[for="prof-wis"]').click();
    assert.deepEqual(await saveState(), [false, "○"]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await screenshot(`${family}-${mode}-skills-locked`);
    // 留著技能鎖給下一輪檢查重新整理後的狀態；最後一輪解開。
    if (family === "warm" && mode === "dark") await skillRankLock.click();
    // 分組標題的調整值隨屬性更新，屬性空白時不顯示。
    await page.evaluate(() => showTab("basic"));
    await page.locator("#dex").fill("16");
    assert.equal(await page.locator('.skill-group-mod[data-ability="dex"]').textContent(), "+3");
    await page.locator("#dex").fill("");
    assert.equal(await page.locator('.skill-group-mod[data-ability="dex"]').textContent(), "");
    await page.evaluate(() => showTab("skills"));
    await page.evaluate(() => quickBuild.open());
    await screenshot(`${family}-${mode}-quick-build`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.keyboard.press("Escape");
    // 角色紙下載海報四種外觀各一張，開啟時只載入目前外觀那一張。
    await page.evaluate(() => document.getElementById("open-sheet-download-btn").click());
    const sheetDialog = page.locator('.app-dialog[data-variant="sheet-download"]');
    const sheetPoster = sheetDialog.locator(".sheet-download__image");
    assert.equal(await sheetPoster.count(), 1);
    assert.equal(await sheetPoster.getAttribute("src"), `images/sheet_dl_qr${family === "warm" ? "_warm" : ""}${mode === "dark" ? "_dark" : ""}.webp`);
    await sheetPoster.evaluate(img => img.decode());
    assert.equal(await sheetPoster.evaluate(img => img.naturalWidth), 960);
    assert.equal(await sheetDialog.locator(".app-dialog__header .sheet-download__hint").textContent(), "點按 QR CODE 或網址連結即可下載");
    assert.equal(await sheetDialog.locator(".app-dialog__body .sheet-download__hint").count(), 0, "the hint sits in the header, above its divider");
    // 連結熱區要蓋住海報上的整行文字（「非官方中翻｜原版直式」在圖寬的 15.1%–42.3%）。
    const officialSpan = await sheetDialog.locator(".sheet-download__link--official").evaluate(link => {
      const image = link.parentElement.querySelector(".sheet-download__image").getBoundingClientRect();
      const box = link.getBoundingClientRect();
      return [(box.left - image.left) / image.width, (box.right - image.left) / image.width];
    });
    assert(officialSpan[0] <= 0.151 && officialSpan[1] >= 0.423, JSON.stringify({ family, mode, officialSpan }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await screenshot(`${family}-${mode}-sheet-download`);
    await sheetDialog.locator(".app-dialog__button--primary").click();
    await sheetDialog.waitFor({ state: "hidden" });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      const toggle = document.getElementById("dice-system-toggle");
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.locator("#dice-roller-fab").click();
    await page.locator('[data-die="20"]').click();
    await page.locator("#dice-roller-roll").click();
    const art = page.locator(".dice-roller-animation");
    await art.waitFor();
    assert((await art.getAttribute("src")).startsWith(family === "warm" ? "images/dice-warm-animated.webp?" : "images/dice.webp?"));
    await page.locator("#dice-roller-close").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Start each family/mode check with the same character data.
    await page.evaluate(() => showTab("basic"));
    await page.locator("#class").selectOption("rogue");
    await page.locator("#utility-menu-toggle").click();
  }

  // Existing users retain their brightness, including when no family is saved.
  await page.evaluate(() => { dndStorage.removeItem("dnd.uiTheme.v1"); dndStorage.setItem("dnd.theme.v1", "dark"); });
  await page.reload();
  assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.uiTheme, document.documentElement.dataset.theme]), ["warm", "dark"]);
  const blocked = await newUiPage(browser);
  await blocked.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new Error("Unavailable storage"); } }));
  await blocked.goto(url);
  await blocked.locator("#legal-close-btn").click();
  await blocked.locator("#utility-menu-toggle").click();
  await blocked.locator(".utility-menu__setting--dark").click();
  await blocked.locator(".utility-menu__segment", { hasText: "經典" }).click();
  assert.deepEqual(await blocked.evaluate(() => [document.documentElement.dataset.uiTheme, document.documentElement.dataset.theme]), ["classic", "dark"]);
  await blocked.close();
  console.log("Appearance: four themes, persistence, keyboard, blocked storage, menu, skill layouts, tabletop and Quick Build passed.");
}

// 工具選單「捲動按鈕」：有視窗開著時改捲最上層視窗的內容區，按鈕貼在內容區右下角、不蓋住底部操作列；
// 最上層視窗沒有可捲的內容時不顯示，關掉視窗後回到捲整頁。
async function verifyScrollButtonsInModals(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 390, height: 700 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    const state = scrollSelector => page.evaluate(selector => {
      const [top, bottom] = ["scrollToTopBtn", "scrollToBottomBtn"].map(id => document.getElementById(id));
      const rect = element => { const r = element.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
      const hit = element => { const r = element.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === element; };
      const visible = [top, bottom].every(button => getComputedStyle(button).display !== "none");
      const target = selector ? document.querySelector(selector) : null;
      return {
        visible,
        inModal: document.getElementById("scroll-buttons").classList.contains("is-in-modal"),
        inert: Boolean(top.closest("[inert]")),
        inline: [top, bottom].map(button => [button.style.right, button.style.bottom, button.style.zIndex].join("|")),
        hit: visible ? [hit(top), hit(bottom)] : null,
        buttons: visible ? [rect(top), rect(bottom)] : null,
        target: target ? rect(target) : null,
        scrollTop: target ? target.scrollTop : window.scrollY,
        maxScroll: target ? target.scrollHeight - target.clientHeight : document.documentElement.scrollHeight - window.innerHeight
      };
    }, scrollSelector);
    const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const assertInside = (current, label) => {
      assert.equal(current.visible, true, `${label}: buttons show`);
      assert.equal(current.inModal, true, `${label}: buttons follow the modal`);
      assert.equal(current.inert, false, `${label}: buttons stay usable`);
      assert.deepEqual(current.hit, [true, true], `${label}: buttons sit above the modal`);
      current.buttons.forEach(button => {
        assert(button.left >= current.target.left - 1 && button.right <= current.target.right + 1
          && button.top >= current.target.top - 1 && button.bottom <= current.target.bottom + 1, `${label}: buttons stay inside the scroll area ${JSON.stringify([button, current.target])}`);
      });
    };
    const scrollBothWays = async (selector, label) => {
      await settled();
      const before = await state(selector);
      assertInside(before, label);
      assert(before.maxScroll > 8, `${label}: content scrolls`);
      await page.locator("#scrollToBottomBtn").click();
      await page.waitForFunction(target => { const el = document.querySelector(target); return el.scrollHeight - el.clientHeight - el.scrollTop < 2; }, selector);
      assert.equal(await page.evaluate(() => window.scrollY), 0, `${label}: the page behind stays put`);
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest("#scroll-buttons"))), false, `${label}: buttons do not take focus`);
      await page.locator("#scrollToTopBtn").click();
      await page.waitForFunction(target => document.querySelector(target).scrollTop === 0, selector);
    };
    const openMenuButton = async id => {
      if (!await page.locator(`#${id}`).isVisible()) await page.locator("#utility-menu-toggle").click();
      await page.locator(`#${id}`).click();
    };

    assert.equal((await state()).visible, false, "scroll buttons start hidden");
    await page.evaluate(() => document.getElementById("scroll-buttons-toggle").click());
    const onPage = await state();
    assert.deepEqual([onPage.visible, onPage.inModal, onPage.inline], [true, false, ["||", "||"]], "on the page the buttons keep the stylesheet position");

    // 角色能力視窗（職業／特性／背景／種族共用），沒有底部操作列。
    await page.locator("#class").selectOption("druid");
    await page.locator("#level").selectOption("8");
    await page.locator("#background").selectOption("seeker");
    await page.locator("#race").selectOption("dwarf");
    for (const tab of ["creation", "class", "background", "race"]) {
      await page.locator(`.mini-stat-label[data-character-features-tab="${tab}"]`).click();
      await page.locator("#character-features-modal").waitFor();
      const selector = "#character-features-modal .app-dialog__body";
      await settled();
      const current = await state(selector);
      if (tab === "class") await scrollBothWays(selector, "class features");
      else if (current.maxScroll > 8) assertInside(current, `features ${tab}`);
      else assert.equal(current.visible, false, `features ${tab}: nothing to scroll hides the buttons`);
      if (tab === "class") {
        // 上面再開一個不用捲的對話框：按鈕不顯示；關掉後回到下面的視窗。
        await page.evaluate(() => { void AppDialog.showMessage({ title: "短訊息", message: "一句話" }); });
        await settled();
        assert.equal((await state()).visible, false, "a short dialog on top hides the buttons");
        await page.keyboard.press("Escape");
        await settled();
        assertInside(await state(selector), "class features after the short dialog");
      }
      await page.keyboard.press("Escape");
      await page.locator("#character-features-modal").waitFor({ state: "detached" });
    }
    await settled();
    const afterDialog = await state();
    assert.deepEqual([afterDialog.visible, afterDialog.inModal, afterDialog.inline], [true, false, ["||", "||"]], "closing the modal returns the buttons to the page");

    // 有底部操作列的 AppDialog：按鈕在內容區裡，不蓋住操作列。
    await page.evaluate(() => { void AppDialog.showMessage({ title: "長內容", message: "一行\n".repeat(200) }); });
    await scrollBothWays(".app-dialog__body", "dialog with footer");
    const footerTop = await page.locator(".app-dialog__actions").evaluate(el => el.getBoundingClientRect().top);
    assert((await state(".app-dialog__body")).buttons[1].bottom <= footerTop + 1, "buttons stay above the dialog actions");
    await page.keyboard.press("Escape");

    // 認識神祇。
    await openMenuButton("reference-deities-btn");
    await scrollBothWays(".deity-info-content", "deities");
    await page.keyboard.press("Escape");
    await settled();
    assert.equal((await state()).inModal, false, "closing deities returns the buttons to the page");

    // 冒險日誌：內容區在標頭與頁尾之間。先放一頁舊格式的日誌（開啟時搬進 IndexedDB），矮視窗確保要捲。
    await page.evaluate(() => dndStorage.setItem("dnd.adventureJournal.v1", JSON.stringify({ kind: "twd20-adventure-journal", version: 1, entries: [{ id: "scroll", characterName: "角色甲", classLevel: "遊俠 3 級", race: "精靈", adventureDate: "2026-10-01", adventureName: "森林調查", dmName: "DM", notes: "一行\n".repeat(40), gold: 1, downtime: 1, magicItems: "" }] })));
    await openMenuButton("adventure-journal-btn");
    await page.waitForFunction(() => document.querySelector("#adventure-journal")?.getAttribute("aria-busy") === "false");
    await page.setViewportSize({ width: 390, height: 420 });
    await scrollBothWays("#adventure-journal .journal-body", "journal");
    const journalFooterTop = await page.locator("#adventure-journal .journal-footer").evaluate(el => el.getBoundingClientRect().top);
    assert((await state("#adventure-journal .journal-body")).buttons[1].bottom <= journalFooterTop + 1, "buttons stay above the journal footer");
    await page.locator('#adventure-journal [data-journal-action="close"]').click();
    await page.setViewportSize({ width: 390, height: 700 });

    // 快速創角：整頁被固定住，只捲精靈的內容區；按鈕不蓋住「下一步」。
    await openMenuButton("help-quick-build-btn");
    await page.locator("#quick-build-wizard.open").waitFor();
    await scrollBothWays("#quick-build-wizard .quick-build-body", "quick build");
    const wizardFooterTop = await page.locator("#quick-build-wizard .quick-build-footer:not([hidden])").evaluate(el => el.getBoundingClientRect().top);
    assert((await state("#quick-build-wizard .quick-build-body")).buttons[1].bottom <= wizardFooterTop + 1, "buttons stay above the quick build footer");

    // 關掉開關後，視窗裡也不顯示。
    await page.evaluate(() => document.getElementById("scroll-buttons-toggle").click());
    assert.equal((await state()).visible, false, "the toggle hides the buttons inside modals too");
    console.log("Scroll buttons: page, character features tabs, nested short dialog, dialog footer, deities, journal, quick build and toggle passed.");
  } finally { await page.close(); }
}

async function verifyAboutRoutes(browser, url) {
  const aboutPage = await newUiPage(browser, { viewport: { width: 320, height: 640 } });
  await aboutPage.route("**/legal-about.js?*", route => route.abort());
  await aboutPage.goto(`${url}#legal-about-modal`);
  await aboutPage.getByRole("button", { name: "重新載入" }).waitFor();
  await aboutPage.unroute("**/legal-about.js?*");
  await aboutPage.getByRole("button", { name: "重新載入" }).click();
  await aboutPage.getByRole("heading", { name: "SRD Attribution", exact: true }).waitFor();
  await aboutPage.keyboard.press("Escape");
  assert.equal(new URL(aboutPage.url()).hash, "");
  await aboutPage.goto(`${url}#character-sheet-download`);
  await aboutPage.locator("#character-sheet-download").waitFor();
  assert.equal(await aboutPage.locator(".app-dialog__body").evaluate(el => el.scrollTop > 0), true);
  await aboutPage.getByRole("button", { name: "回到角卡" }).click();
  await aboutPage.evaluate(() => { location.hash = "legal-about-modal"; });
  await aboutPage.getByRole("heading", { name: "SRD Attribution", exact: true }).waitFor();
  await aboutPage.evaluate(() => { location.hash = ""; });
  await aboutPage.locator("#legal-about-modal").waitFor({ state: "detached" });
  await aboutPage.close();
  console.log("About: lazy loading retry, routes, close and hash lifecycle passed.");
}

// 工具選單「冒險者聯盟規則」：正式站文件連結、版權聲明、視窗寬度與焦點還原。
async function verifyAdventurersLeagueRules(browser, url, viewport) {
  const page = await newUiPage(browser, { viewport });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await page.evaluate(() => window.onboardingTour?.finish?.());
    await page.locator("#utility-menu-toggle").click();
    await page.locator("#al-rules-btn").click();
    const dialog = page.locator('.app-dialog[data-variant="al-rules"]');
    await dialog.waitFor();
    assert.equal(await page.locator("#utility-menu").getAttribute("aria-hidden"), "true", "the menu closes behind the dialog");
    assert.equal(await dialog.locator(".app-dialog__header h2").innerText(), "冒險者聯盟規則");
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("app-dialog__close")), true, "focus starts on the close button");
    assert.equal(await dialog.locator(".app-dialog__actions").count(), 0);
    assert.deepEqual(await dialog.locator(".al-rules-link").evaluateAll(links => links.map(link => [link.textContent, link.href, link.target, link.rel])), [
      ["玩家手冊", "https://twd20.com/al/DnDALPG.html", "_blank", "noopener noreferrer"],
      ["城主指南", "https://twd20.com/al/DnDALDMG.html", "_blank", "noopener noreferrer"],
      ["冒險者聯盟服務時數獎勵", "https://twd20.com/al/DnDALSR.html", "_blank", "noopener noreferrer"],
      ["玩家手冊 v2027.1 草案（社群審閱中）", "https://twd20.com/al/DnDALPG-2027.1-draft.html", "_blank", "noopener noreferrer"]
    ]);
    assert.equal(await dialog.locator(".al-rules-link").evaluateAll(links => {
      const [player, dm, rewards, draft] = links.map(link => link.getBoundingClientRect());
      return rewards.top >= Math.max(player.bottom, dm.bottom) && draft.top >= rewards.bottom &&
        [rewards, draft].every(rect => Math.abs(rect.left - player.left) < 1 && Math.abs(rect.right - dm.right) < 1);
    }), true, "the rewards and draft links occupy separate full-width rows below the guides");
    const notice = await dialog.locator(".al-rules-notice").innerText();
    assert(notice.startsWith("本站是玩家製作的非官方網站") && notice.includes("著作權屬於 Wizards of the Coast LLC"), notice);
    assert.equal(await dialog.locator(".app-dialog__surface").evaluate(surface => {
      const body = surface.querySelector(".app-dialog__body");
      return surface.getBoundingClientRect().right <= window.innerWidth && body.scrollWidth <= body.clientWidth;
    }), true, `the dialog fits a ${viewport.width}px screen`);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "utility-menu-toggle", "focus returns to the menu toggle");
    // 正式站的規則連結一律在同一個視窗開（新分頁在主畫面 App 會變成另一個視窗、在瀏覽器會越開越多）。
    // 從角卡點進去的規則頁才有「回到角卡」（al-return.js 由 site.yml 部署時注入，這裡用假頁面代替私人頁面）；
    // 跳過目錄錨點也一次退回角卡，紀錄不變長；直接開網址不顯示。
    const site = await browser.newContext({ viewport, serviceWorkers: "block" });
    try {
      const local = new URL(url).origin;
      await site.route("**/*", async route => {
        const request = new URL(route.request().url());
        if (request.origin !== "https://twd20.com") return route.abort();
        await route.fulfill({ response: await site.request.get(local + request.pathname + request.search) });
      });
      await site.route("https://twd20.com/al/**", route => route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<!doctype html><html><head><meta charset="utf-8"><style>:root{--accent:#8a1c1c}</style></head><body><a id="toc" href="#part-2">第二段</a><section id="part-2" style="margin-top:2000px">第二段</section><script src="/al-return.js" defer></script></body></html>'
      }));
      const tab = await site.newPage();
      await tab.goto(url.replace(local, "https://twd20.com"));
      await tab.locator("#legal-close-btn").click();
      await tab.evaluate(() => window.onboardingTour?.finish?.());
      await tab.locator("#utility-menu-toggle").click();
      await tab.locator("#al-rules-btn").click();
      assert.deepEqual(await tab.locator(".al-rules-link").evaluateAll(links => links.map(link => [link.target, link.getAttribute("aria-label")])), [
        ["", "玩家手冊"], ["", "城主指南"], ["", "冒險者聯盟服務時數獎勵"], ["", "玩家手冊 v2027.1 草案（社群審閱中）"]
      ], "the production site opens the rules pages in the same window");
      await tab.locator(".al-rules-link").first().click();
      await tab.waitForURL("https://twd20.com/al/DnDALPG.html");
      const returnButton = tab.getByRole("button", { name: "回到角卡" });
      await returnButton.waitFor();
      await tab.locator("#toc").click();
      await tab.waitForFunction(() => location.hash === "#part-2");
      const rulesLength = await tab.evaluate(() => history.length);
      assert.equal(await returnButton.isVisible(), true, "the button stays after jumping within the rules page");
      await returnButton.click();
      // 退回時可能直接用瀏覽器的頁面快取（bfcache），不會再觸發 load，所以只等網址。
      await tab.waitForURL(address => ["/", "/index.html"].includes(new URL(address).pathname), { waitUntil: "commit" });
      await tab.waitForFunction(() => typeof getClassRules === "function");
      assert.equal(await tab.evaluate(() => history.length), rulesLength, "returning steps back to the sheet instead of adding history entries");
      assert.equal(await tab.evaluate(() => sessionStorage.getItem("twd20.alReturn.v1")), null, "the source mark is used up");
      await tab.goto("https://twd20.com/al/DnDALDMG.html");
      await tab.waitForLoadState("load");
      await tab.waitForTimeout(300);
      assert.equal(await tab.getByRole("button", { name: "回到角卡" }).count(), 0, "a rules page opened directly has no return button");
    } finally { await site.close(); }
    console.log(`Adventurers League rules: menu button, production links, notice, layout, focus return, same-window links and the injected return button passed at ${viewport.width}px.`);
  } finally { await page.close(); }
}

// The readable-sheet serif font is a Big5 subset (tools/pdf-font). Text the site itself
// supplies must stay inside it; emoji, variation selectors and UI-only symbols are exempt.
function verifyPdfSerifFontCoverage() {
  const fontkit = require("./fontkit.custom.min.js");
  const font = fontkit.create(fs.readFileSync(path.join(__dirname, "fonts", "twD20SerifTC-Bold.otf")));
  const listYaml = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => (
    entry.isDirectory() ? listYaml(path.join(dir, entry.name)) : entry.name.endsWith(".yaml") ? [path.join(dir, entry.name)] : []
  ));
  const scripts = fs.readdirSync(__dirname).filter(name => name.endsWith(".js") && !/^validate-|\.min\.js$|\.generated\.js$/.test(name));
  const exempt = (codePoint, fromScript) => codePoint >= 0x1F000 || (codePoint >= 0xFE00 && codePoint <= 0xFE0F) || (codePoint >= 0x20D0 && codePoint <= 0x20FF)
    || (fromScript && codePoint >= 0x2100 && codePoint <= 0x2BFF);
  const missing = new Map();
  for (const [file, fromScript] of [...listYaml(path.join(__dirname, "content", "srd")).map(file => [file, false]), ...scripts.map(name => [path.join(__dirname, name), true])]) {
    for (const char of fs.readFileSync(file, "utf8")) {
      const codePoint = char.codePointAt(0);
      if (codePoint < 0x20 || exempt(codePoint, fromScript) || font.hasGlyphForCodePoint(codePoint)) continue;
      if (!missing.has(char)) missing.set(char, path.relative(__dirname, file));
    }
  }
  assert.deepEqual([...missing].map(([char, file]) => `${char} (U+${char.codePointAt(0).toString(16).toUpperCase()}) ${file}`), [],
    "fonts/twD20SerifTC-Bold.otf lacks characters the site uses; regenerate it (tools/pdf-font/README.md)");
}

async function verifyPdf(page, fieldsOnly) {
  verifyPdfSerifFontCoverage();
  await page.addScriptTag({ url: "/pdf-field-map.js" });
  // 屬性格寫匯出選項帶來的有效值（魔法物品），力量需求降速也用它；沒有帶時寫存檔的原值。
  assert.deepEqual(await page.evaluate(() => {
    const state = { class: "fighter", level: "1", race: "human", str: "10", con: "12", armor: "鎖子甲", "speed-input": "30" };
    const pick = payload => [payload.strMod1, payload.str1, payload.conMod1, payload.con1, payload.speed1];
    return [pick(buildPdfFieldPayload(state)), pick(buildPdfFieldPayload(state, { abilityScores: { str: "19", con: "19" } }))];
  }), [["10", "0", "12", "+1", "20"], ["19", "+4", "19", "+4", "30"]], "PDF ability boxes use the effective scores passed by the page");
  assert.equal(await page.evaluate(() => buildPdfFieldPayload({ class: "fighter", level: "1", "speed-input": "30" }).speed1), "",
    "PDF speed stays blank without a race, like the sheet");
  // 魔法物品的熟練加值（艾恩石精進）與速度選項（跑跳之靴：速度至少 30、不因力量需求降速）由匯出選項帶入，和角色卡一致。
  assert.deepEqual(await page.evaluate(() => {
    const state = { class: "fighter", level: "5", race: "human", str: "10", armor: "鎖子甲", "speed-input": "25" };
    const pick = payload => [payload.proficiencyBonus1, payload.speed1];
    return [
      pick(buildPdfFieldPayload(state)),
      pick(buildPdfFieldPayload(state, { magicProficiencyBonus: 1, magicSpeedOptions: { minimumSpeed: 30, ignoreArmorStrength: true } })),
      pick(buildPdfFieldPayload(state))
    ];
  }), [["+3", "15"], ["+4", "30"], ["+3", "15"]], "PDF proficiency bonus and speed use the magic item options and reset afterwards");
  // 自訂專長（user-content.js）：專長欄只印一行名稱（規劃 21.24 起不加「自訂」），職業特性的戰鬥風格印名稱，不印 user-feat- ID。
  assert.deepEqual(await page.evaluate(() => {
    UserContent.replaceLibrary({ version: 1, feats: [
      { id: "user-feat-pdfgen01", name: "雙持防禦", type: "general", effects: [{ name: "格擋", text: "雙持武器時 AC +1，另有很長的說明。" }] },
      { id: "user-feat-pdfsty01", name: "旋風架式", type: "style", effects: [{ name: "旋風", text: "說明。" }] }] });
    try {
      const payload = buildPdfFieldPayload({ class: "fighter", level: "4", "derived-feat-fighter-level-4": "user-feat-pdfgen01", "derived-feat-fighting-style-fighter": "user-feat-pdfsty01" });
      return [payload.feats1.replace(/\n/gu, ""), `${payload.classFeatures1}\n${payload.classFeatures2}`.split("\n").find(line => line.startsWith("等級 1：戰鬥風格"))];
    } finally {
      UserContent.replaceLibrary(undefined);
    }
  }), ["雙持防禦旋風架式", "等級 1：戰鬥風格／旋風架式"], "PDF prints only each custom feat's name and names the custom fighting style");
  // 原創擴充的戰鬥風格專長（活俠忘形）：專長欄兩行，職業特性的戰鬥風格寫專長名稱。
  assert.deepEqual(await page.evaluate(() => {
    const payload = buildPdfFieldPayload({ class: "fighter", level: "1", "derived-feat-fighting-style-fighter": "活俠忘形" });
    // 專長欄照欄寬折行（名稱長的戰鬥風格專長都會折），比對前先拿掉換行。
    return [payload.feats1.replace(/\n/gu, "").includes("活俠忘形(戰鬥風格)近戰武器可投擲"),
      [payload.classFeatures1, payload.classFeatures2].join("|").split(/\n|\|/u).find(line => line.startsWith("等級 1：戰鬥風格"))];
  }), [true, "等級 1：戰鬥風格／活俠忘形"], "PDF prints the fighting style feat's two lines");
  await page.evaluate(() => {
    for (const key of ["derived-feat-human-origin", "derived-feat-lessons-1", "derived-feat-lessons-2", "derived-feat-fighter-level-4", "derived-feat-warlock-level-8", "feat-0"]) {
      if (!buildPdfFieldPayload({ [key]: "強韌體魄" }).feats1.includes("HP上限+等級×2")) throw new Error(`PDF feat source: ${key}`);
    }
    if (!buildPdfFieldPayload({ "derived-feat-fighting-style-fighter-2": "防禦" }).feats1.includes("穿甲AC+1")) throw new Error("PDF second fighting style");
    const mirrored = buildPdfFieldPayload({
      "derived-feat-human-origin": "魔法學徒", "feat-choice-human-origin": "魔法學徒",
      "derived-feat-human-origin-magic-initiate-class": "wizard",
      "derived-feat-human-origin-magic-initiate-cantrip-1": "light",
      "derived-feat-human-origin-magic-initiate-cantrip-2": "mage-hand",
      "derived-feat-human-origin-magic-initiate-level-1": "shield"
    }).feats1;
    if (mirrored !== "魔法學徒(起源)\n法師表2戲1環") throw new Error("PDF derived Magic Initiate class line and mirror exclusion");
    for (const [classValue, line] of [["cleric", "牧師表2戲1環"], ["druid", "德魯伊表2戲1環"], ["wizard", "法師表2戲1環"]]) {
      if (buildPdfFieldPayload({ "feat-0": "魔法學徒", "feat-0-magic-initiate-class": classValue }).feats1 !== `魔法學徒(起源)\n${line}`) throw new Error(`PDF Magic Initiate class line before spells are chosen: ${classValue}`);
    }
    if (buildPdfFieldPayload({ "feat-0": "魔法學徒" }).feats1 !== "魔法學徒(起源)\n選1法表2戲1環") throw new Error("PDF Magic Initiate prompt before a class is chosen");
    for (const manualFeats of [true, false]) {
      const text = buildPdfFieldPayload({
        "manual-feat-management": manualFeats,
        __spellManagement: { version: 2, manual: true, entries: [] },
        "derived-feat-background": "魔法學徒",
        "derived-feat-background-magic-initiate-class": "wizard",
        "derived-feat-background-magic-initiate-cantrip-1": "light",
        "derived-feat-background-magic-initiate-cantrip-2": "mage-hand",
        "derived-feat-background-magic-initiate-level-1": "shield"
      }).feats1;
      if (text !== "魔法學徒(起源)" || /光亮術|魔法伎倆|護盾術|◇|法師表|選1法表|2戲1環/.test(text)) {
        throw new Error("manual spell PDFs retain the feat name without hidden automatic choices or free-use marks");
      }
    }
    const crowdedFeats = {
      "feat-0": "魔法學徒",
      "feat-0-magic-initiate-class": "wizard",
      "feat-0-magic-initiate-cantrip-1": "light",
      "feat-0-magic-initiate-cantrip-2": "mage-hand",
      "feat-0-magic-initiate-level-1": "shield",
      "feat-1": "醫療兵",
      "feat-2": "封鎖者",
      "feat-3": "擒抱者"
    };
    const tenLineFeats = { ...crowdedFeats, "feat-3": "警覺" };
    for (const outputMode of ["editable", "compact"]) {
      const shortened = buildPdfFieldPayload(crowdedFeats, { outputMode });
      const featTitles = ["魔法學徒(起源)", "醫療兵(起源)", "封鎖者(通用)", "擒抱者(通用)"];
      if (shortened.feats1 !== featTitles.join("\n") || /光亮術|護盾術|法師表|醫療包耗生命骰|撤離傷人可藉機|拳打抱|另有專長未列出/u.test(shortened.feats1)) {
        throw new Error(`PDF title-only feat fallback: ${outputMode}`);
      }
      if (buildPdfFieldPayload(tenLineFeats, { outputMode }).feats1.split("\n").length !== 10) {
        throw new Error(`PDF feats at exactly ten lines keep their details: ${outputMode}`);
      }
      if (shortened.classFeatures2.includes("其餘專長:")) throw new Error("PDF titles all fit without overflow");

      const manyFeats = { class: "sorcerer", level: "5", "class-extra": "原有職業內容", "skill-extra": "原有技能內容" };
      for (let i = 0; i < 13; i++) manyFeats[`feat-${i}`] = "強韌體魄";
      const overflow = buildPdfFieldPayload(manyFeats, { outputMode });
      const displayedTitles = (overflow.feats1.match(/強韌體魄\(起源\)/gu) || []).length;
      const trailingTitles = `其餘專長:${Array(4).fill("強韌體魄(起源)").join(", ")}`;
      const unwrappedExtra = overflow.classFeatures2.replace(/\n/g, "");
      if (displayedTitles !== 9 || !overflow.feats1.endsWith("另有專長未列出")) {
        throw new Error(`PDF feat overflow notice and nine intact titles: ${outputMode}`);
      }
      if (!unwrappedExtra.endsWith(trailingTitles) ||
          !unwrappedExtra.includes("原有職業內容") ||
          !unwrappedExtra.includes("原有技能內容") ||
          unwrappedExtra.indexOf("原有技能內容") > unwrappedExtra.indexOf("其餘專長:")) {
        throw new Error(`PDF feat spill preserves existing class features and appends all remaining titles: ${outputMode}`);
      }
    }
    const officialFeatNames = [["封鎖者", "哨兵"], ["尋物好手", "觀察力"], ["最佳旅伴", "領袖之證"], ["臨陣施法", "戰地施法者"], ["衝鋒猛擊", "衝鋒手"], ["迅捷步法", "快速移動"], ["重甲減傷", "重甲大師"], ["雙持追擊", "雙持客"]];
    for (const [feat, officialName] of officialFeatNames) {
      const official = buildPdfFieldPayload({ "feat-0": feat }, { sheetTemplate: "official" })["feat-trat"];
      const thirdParty = buildPdfFieldPayload({ "feat-0": feat }).feats1;
      if (!official.startsWith(`${officialName}(通用)`) || official.includes(feat)) throw new Error(`Official sheet feat name: ${feat}`);
      if (!thirdParty.startsWith(`${feat}(通用)`) || thirdParty.includes(officialName)) throw new Error(`Other sheets keep the feat name: ${feat}`);
    }
    const officialTitles = buildPdfFieldPayload({ "feat-0": "醫療兵", "feat-1": "封鎖者", "feat-2": "擒抱者", "feat-3": "最佳旅伴", "feat-4": "迅捷步法", "feat-5": "衝鋒猛擊" }, { sheetTemplate: "official" })["feat-trat"];
    if (officialTitles !== "醫療兵(起源)\n哨兵(通用)\n擒抱者(通用)\n領袖之證(通用)\n快速移動(通用)\n衝鋒手(通用)") throw new Error("Official sheet title-only feat names");
    for (const [background, siteName, officialName] of [["fieldhand", "耕者", "農夫"], ["seeker", "孤芳", "隱士"]]) {
      if (buildPdfFieldPayload({ background }, { sheetTemplate: "official" }).bg !== officialName) throw new Error(`Official sheet background name: ${background}`);
      if (buildPdfFieldPayload({ background }).Background2 !== siteName) throw new Error(`Other sheets keep the background name: ${background}`);
    }
    // 原創擴充（本站自己寫的，不在對照表）：兩種角色紙都用網站名稱；專長欄用內容檔的 pdf 行。
    for (const [background, siteName] of [["salvager", "拾荒客"], ["storyteller", "說書人"]]) {
      if (buildPdfFieldPayload({ background }, { sheetTemplate: "official" }).bg !== siteName) throw new Error(`Official sheet original background name: ${background}`);
      if (buildPdfFieldPayload({ background }).Background2 !== siteName) throw new Error(`Other sheets original background name: ${background}`);
    }
    for (const [feat, title] of [["廢物新生", "廢物新生(起源)"], ["道聽塗說", "道聽塗說(起源)"], ["苦中作樂", "苦中作樂(起源)"],
      ["蛛絲馬跡", "蛛絲馬跡(通用)"], ["跑酷高手", "跑酷高手(通用)"], ["生死之交", "生死之交(通用)"]]) {
      for (const sheetTemplate of ["official", undefined]) {
        const payload = buildPdfFieldPayload({ "feat-0": feat }, sheetTemplate ? { sheetTemplate } : {});
        const lines = payload[sheetTemplate ? "feat-trat" : "feats1"];
        // 每一行都完整（沒有被折成兩行）。
        if (!lines.startsWith(`${title}\n`) || !getFeatText(feat).pdf.every(line => lines.split("\n").includes(line))) {
          throw new Error(`PDF original feat lines (${sheetTemplate || "default"}): ${feat}: ${lines}`);
        }
      }
    }
    const combined = buildPdfFieldPayload({ "derived-feat-background": "強韌體魄", "derived-feat-human-origin": "熟習", "derived-feat-fighting-style-fighter": "防禦", "feat-choice-human-origin": "熟習" }).feats1;
    if (!combined.includes("強韌體魄") || !combined.includes("熟習") || !combined.includes("防禦") || (combined.match(/熟習\(/gu) || []).length !== 1) throw new Error("PDF combined automatic feat sources");
    for (const [cls, id, name] of [
      ["druid", "druid-fixed-tool-proficiency", "草藥工具"],
      ["monk", "monk-tool-proficiency-1", "長笛"],
      ["rogue", "rogue-fixed-tool-proficiency", "盜賊工具"],
      ["bard", "bard-instrument-1", "里拉琴"]
    ]) {
      const state = { class: cls, level: "1", "tool-proficiency-0": "書法工具", [id]: name };
      if (buildPdfFieldPayload(state).toolsProficiency1 !== `書法工具、${name}`) throw new Error(`Class tool PDF: ${cls}`);
      state["tool-proficiency-0"] = name;
      if (buildPdfFieldPayload(state).toolsProficiency1 !== name) throw new Error(`Class tool PDF deduplication: ${cls}`);
    }
    // 守護者／哨衛的選項 grants 要進 PDF 的護甲勾選與武器熟練；等級未填時同網站視為 1 級。
    for (const [cls, option, other, armor] of [
      ["cleric", "cleric-guardian", "cleric-trickster", { light: true, medium: true, heavy: true }],
      ["druid", "druid-sentinel", "druid-shaman", { light: true, medium: true, heavy: false }]
    ]) {
      const training = payload => JSON.stringify({ light: payload.chk_light1, medium: payload.chk_medium1, heavy: payload.chk_heavy1 });
      for (const level of ["1", ""]) {
        const granted = buildPdfFieldPayload({ class: cls, level, [option]: true, [other]: false });
        const plain = buildPdfFieldPayload({ class: cls, level, [option]: false, [other]: true });
        if (training(granted) !== JSON.stringify(armor) || granted.weaponsProficiency1 !== "簡易武器和軍用武器") throw new Error(`PDF class option training: ${option} level ${level || "blank"}`);
        if (training(plain) !== JSON.stringify({ ...armor, [cls === "cleric" ? "heavy" : "medium"]: false }) || plain.weaponsProficiency1 !== "簡易武器") throw new Error(`PDF class option training: ${other} level ${level || "blank"}`);
      }
    }
    // 自訂專長與專長給的熟練（getActiveEffectSummary() 的結果，匯出時以 options.userGrants 傳入）：護甲勾選、盾牌與武器熟練文字，最後接臨時武器。
    {
      const userGrants = { armor: ["heavy", "shield"], weaponCategories: ["martial"], improvisedWeapons: true };
      const granted = buildPdfFieldPayload({ class: "wizard", level: "4" }, { userGrants });
      const plain = buildPdfFieldPayload({ class: "wizard", level: "4" });
      const training = payload => [payload.chk_light1, payload.chk_medium1, payload.chk_heavy1, payload.chk_shld1];
      if (JSON.stringify(training(granted)) !== JSON.stringify([false, false, true, true]) || granted.weaponsProficiency1 !== `${plain.weaponsProficiency1}和軍用武器和臨時武器`) {
        throw new Error(`PDF user grants: ${JSON.stringify([training(granted), granted.weaponsProficiency1])}`);
      }
      if (JSON.stringify(training(plain)) !== JSON.stringify([false, false, false, false])) throw new Error("PDF user grants leak into the next export");
      const fighter = buildPdfFieldPayload({ class: "fighter", level: "1" }, { userGrants: { armor: ["light"], weaponCategories: ["martial"], improvisedWeapons: false } });
      if (fighter.weaponsProficiency1 !== "簡易武器和軍用武器") throw new Error(`PDF user grants repeat class weapons: ${fighter.weaponsProficiency1}`);
      // 武器熟練的另外兩種寫法與特殊分類（規劃 20.2）：指定武器寫品名，有屬性的寫「軍用武器中有靈巧的」。
      const named = buildPdfFieldPayload({ class: "wizard", level: "4" }, { userGrants: { armor: [], weaponCategories: ["special"], weaponItems: ["鏈條（武器）"],
        weaponWithProperty: [{ categories: ["martial"], properties: ["finesse"] }], improvisedWeapons: false } });
      if (named.weaponsProficiency1 !== `${plain.weaponsProficiency1}和特殊武器和鏈條（武器）和軍用武器中有靈巧的`) throw new Error(`PDF named weapons: ${named.weaponsProficiency1}`);
      // 傷害抗性與檢定優勢不印在 PDF（使用者決定）。
      const defenses = buildPdfFieldPayload({ class: "wizard", level: "4" }, { userGrants: { armor: [], weaponCategories: [], improvisedWeapons: false,
        resistances: ["fire"], advantage: ["隱匿", "先攻", "敏捷豁免"] } });
      if (JSON.stringify(defenses) !== JSON.stringify(plain)) throw new Error("PDF prints custom resistances or advantages");
    }
    for (const cls of Object.keys(classRules)) {
      const payload = buildPdfFieldPayload({ class: cls, level: "20" });
      const features = `${payload.classFeatures1}\n${payload.classFeatures2}`.replace(/\n(?!等級|選擇|語言)/gu, "");
      if (/^等級 \d+：[^（(\n]*子職$/mu.test(features) || !/^等級 3：.+[（(].*[）)]$/mu.test(features)) throw new Error(`PDF omits bare subclass heading only: ${cls}`);
    }
    const classFeatureLines = state => {
      const payload = buildPdfFieldPayload({ level: "8", ...state });
      return `${payload.classFeatures1}\n${payload.classFeatures2}`.split("\n");
    };
    for (const [state, expected, absent = []] of [
      [{ class: "barbarian" }, ["等級 1：狂暴、無甲防禦", "等級 1：武器精通", "等級 5：額外攻擊、快速移動", "等級 7：野性直覺、本能飛撲"]],
      [{ class: "cleric", "cleric-trickster": true }, ["等級 1：神聖使命／魔術使", "等級 7：神佑打擊"], ["選擇：魔術使"]],
      [{ class: "druid", "druid-elemental-fury-primal-strike": true }, ["等級 1：德魯伊語、施法", "等級 1：原初使命", "等級 7：元素狂怒／原初打擊"]],
      [{ class: "fighter", "derived-feat-fighting-style-fighter": "雙武器戰鬥", "derived-feat-fighting-style-fighter-2": "防禦" },
        ["等級 1：戰鬥風格／雙武器戰鬥", "等級 1：回氣、武器精通", "等級 7：額外戰鬥風格（勇士）", "選擇：防禦"]],
      [{ class: "paladin", "paladin-fighting-style": true, "derived-feat-fighting-style-paladin": "防禦" }, ["等級 1：聖療、施法、武器精通", "等級 2：戰鬥風格／防禦", "等級 5：額外攻擊、忠誠坐騎"]],
      [{ class: "paladin", "paladin-blessed-warrior": true, __spellManagement: { version: 2, manual: false, entries: [],
        classFeatureCantrips: { "class-paladin-blessed-warrior-cantrip-1": "guidance", "class-paladin-blessed-warrior-cantrip-2": "sacred-flame" } } },
        ["等級 2：受祝福的勇者", `選擇：${SpellCatalog.getSpell("guidance").nameZh}、${SpellCatalog.getSpell("sacred-flame").nameZh}`], ["等級 2：戰鬥風格"]],
      [{ class: "ranger", "derived-feat-fighting-style-ranger": "防禦" }, ["等級 1：施法、宿敵、武器精通", "等級 2：戰鬥風格"]],
      [{ class: "ranger", "ranger-druidic-warrior": true }, ["等級 2：德魯伊教戰士"], ["等級 2：戰鬥風格"]],
      [{ class: "rogue", "language-extra-2": "common-sign" }, ["等級 1：專精、偷襲、武器精通", "盜賊黑話、通用手語", "等級 7：反射閃避、可靠才能"]],
      [{ class: "rogue" }, ["盜賊黑話"]],
      [{ class: "sorcerer", "sorcerer-elemental-affinity-damage-type": "acid" }, ["等級 2：魔力泉湧、超魔法", "等級 6：元素親和（龍族）／強酸"]],
      [{ class: "warlock", "eldritch-invocation-10-1": true, "eldritch-invocation-10-2": true, "eldritch-invocation-10-3": true, "eldritch-invocation-0-1": true },
        ["等級 1：魔能祈喚、契約魔法", "魔能祈喚：刃之魔契,遠古者的教誨×3"]],
      // 祈喚名稱讀內容檔附錄：寫死清單以外的祈喚（含 12、15 級的饕餮魔刃、洞幽燭微）也要印出（饕餮魔刃的先決祈喚饑渴魔刃、刃之魔契也勾著）。
      [{ class: "warlock", level: "20", "eldritch-invocation-0-1": true, "eldritch-invocation-20-1": true, "eldritch-invocation-22-1": true,
        "eldritch-invocation-26-1": true, "eldritch-invocation-27-1": true },
        ["魔能祈喚：刃之魔契,饑渴魔刃,墳墓低語,饕餮魔刃,洞幽燭微"]],
      // 先決條件不符的祈喚（4 級的共視感官、沒有刃之魔契的魔能斬擊）保留在存檔但不印（規劃 21.21）。
      [{ class: "warlock", level: "4", "eldritch-invocation-4-1": true, "eldritch-invocation-18-1": true, "eldritch-invocation-19-1": true },
        ["魔能祈喚：魔能意志"], ["共視感官", "魔能斬擊"]],
      [{ class: "wizard" }, ["等級 1：施法、儀式精通"]]
    ]) {
      const lines = classFeatureLines(state);
      const joined = lines.join("");
      for (const line of expected) {
        if (!lines.includes(line) && !joined.includes(line)) throw new Error(`PDF class feature line: ${state.class}/${line}`);
      }
      for (const line of absent) if (lines.includes(line)) throw new Error(`PDF class feature extra line: ${state.class}/${line}`);
    }
    // 龍裔吐息的傷害骰數在 5／11／17 級提升，和角色卡的動作說明一致。
    for (const [level, dice] of [["4", "1d10"], ["5", "2d10"], ["11", "3d10"], ["17", "4d10"]]) {
      const breath = buildPdfFieldPayload({ class: "fighter", race: "dragonborn", level }).specie_features1 || "";
      if (!breath.includes(`傷害：${dice}`)) throw new Error(`PDF dragonborn breath damage at level ${level}: ${breath}`);
    }
    const pdfSpellState = (spellIds, legacy = false) => legacy
      ? Object.fromEntries(spellIds.flatMap((spellId, idx) => {
        const area = SpellCatalog.getSpell(spellId).level === 0 ? "cantrips-area" : `level${SpellCatalog.getSpell(spellId).level}spells-area`;
        return [[`${area}-class-${idx}`, "wizard"], [`${area}-spell-${idx}`, spellId]];
      }))
      : { __spellManagement: { version: 2, manual: true, entries: spellIds.map(spellId => ({ spellId })) } };
    // 會放進第一頁武器列的傷害戲法：單獨準備時第二頁法術欄是空的。
    const attackRowCantripIds = SpellCatalog.getAllSpells()
      .filter(spell => spell.level === 0 && !buildPdfFieldPayload(pdfSpellState([spell.spellId]))["sp-name-1"])
      .map(spell => spell.spellId);
    if (attackRowCantripIds.length < 8) throw new Error(`PDF attack-row cantrips: ${attackRowCantripIds}`);
    const materialFlag = (spell, legacy = false) => {
      // 傷害戲法先用七個其他傷害戲法佔滿武器列，讓它留在第二頁第一列。
      const fillers = attackRowCantripIds.includes(spell.spellId) ? attackRowCantripIds.filter(id => id !== spell.spellId).slice(0, 7) : [];
      const payload = buildPdfFieldPayload(pdfSpellState([...fillers, spell.spellId], legacy));
      if (payload["sp-name-1"] !== SpellCatalog.getSpell(spell.spellId).nameZh) throw new Error(`PDF spell row 1: ${spell.spellId}/legacy=${legacy}`);
      return payload["sp-m-1"];
    };
    for (const spell of SpellCatalog.getAllSpells()) {
      const componentLine = spell.desc.split("\n").find(line => line.startsWith("成分:"));
      if (!componentLine || /^材料: (?:null|無)\s*$/mu.test(spell.desc)) throw new Error(`Spell components/empty materials: ${spell.spellId}`);
      const needsMaterial = componentLine.slice(3).trim().split(/[、,\s]+/u).includes("M");
      // 舊格式法術區（levelNspells-area）只有戲法到四環，五環以上只測目前的格式。
      for (const legacy of spell.level <= 4 ? [false, true] : [false]) {
        if (materialFlag(spell, legacy) !== needsMaterial) throw new Error(`PDF material component: ${spell.spellId}/legacy=${legacy}`);
      }
    }
    // PDF 的 M 欄讀結構化成分，說明文字怎麼寫都不影響。
    const originalCatalog = window.SpellCatalog;
    const guidance = originalCatalog.getSpell("guidance");
    try {
      for (const desc of ["成分: V、S、M\n材料: 一點磷", "成分：S, M", "效果: 材料成分: M"]) {
        window.SpellCatalog = { ...originalCatalog, getSpell: id => id === guidance.spellId ? { ...guidance, desc } : originalCatalog.getSpell(id) };
        for (const legacy of [false, true]) {
          if (materialFlag(guidance, legacy) !== false) throw new Error(`PDF material flag must ignore description text: ${desc}/legacy=${legacy}`);
        }
      }
    } finally { window.SpellCatalog = originalCatalog; }
    // 自創法術（內容庫的使用者法術）：和內建法術一樣從角色選的法術讀，標頭讀法術目錄的 header。
    const customHeader = { school: "塑能", castingTime: "反應動作，當你被攻擊時／儀式", range: "30 呎", components: "V、M", material: "羽毛", duration: "專注，1 分鐘", concentration: true, ritual: true, hasMaterial: true };
    const longSpellName = "超長自創法術名稱測試用的完整名字";
    SpellCatalog.setUserSpells([{ spellId: "custom-spell-pdf", nameZh: "自創測試", level: 1, school: "evocation", classes: ["wizard"], header: customHeader, desc: "" },
      { spellId: "custom-spell-long", nameZh: longSpellName, level: 1, school: "evocation", classes: ["wizard"], header: { ...customHeader, castingTime: "動作", castingTimes: ["action"] }, desc: "" }]);
    const customState = id => ({ class: "wizard", level: "1", __spellManagement: { version: 2, manual: false, entries: [{ spellId: id, level: 1, spellClass: "wizard" }] } });
    const customPayload = buildPdfFieldPayload(customState("custom-spell-pdf"));
    const customRow = Object.keys(customPayload).find(key => /^sp-name-\d+$/.test(key) && customPayload[key] === "自創測試")?.slice("sp-name-".length);
    if (!customRow || customPayload[`sp-cast-time-${customRow}`] !== "反應" || customPayload[`sp-range-${customRow}`] !== "30 呎"
      || !customPayload[`sp-c-${customRow}`] || !customPayload[`sp-r-${customRow}`] || !customPayload[`sp-m-${customRow}`]
      || customPayload[`note${customRow}`] !== "學派:塑能 | 持續:1分鐘") throw new Error("PDF custom spell reads its structured header");
    const expected = new Set(["barbarian", "cleric", "druid", "fighter", "paladin", "ranger"]);
    for (const cls of Object.keys(classRules)) {
      if (buildPdfFieldPayload({ class: cls, level: "1" }).chk_shld1 !== expected.has(cls)) throw new Error(`Shield proficiency: ${cls}`);
    }
    for (const race of ["elf", "tiefling"]) for (const level of [1, 2, 3, 5]) {
      const payload = buildPdfFieldPayload({ race, level: String(level) }, { elfLineage: "high_elf", tieflingLegacy: "infernal" });
      if (payload.specie_features1.includes("長休後環法恢復") !== (level >= 3)) throw new Error(`Lineage recovery: ${race}/${level}`);
    }
    for (const outputMode of ["editable", "compact"]) {
      const notes = buildPdfFieldPayload({ "gear-notes": " 購買物品：箭矢(20)、 、法杖（長棍）\n\n\t長劍 ", "spell-notes": "第一段\n\n\n第二段" }, { outputMode });
      if (notes.equipment1 !== "購買物品：箭矢(20)、法杖（長棍）\n長劍" || !notes.extra1.endsWith("第一段\n\n第二段")) {
        throw new Error(`PDF equipment and notes keep only source line breaks: ${outputMode}`);
      }
    }
    // The official sheet reuses the shared payload under its own field names,
    // with 30 spell rows, 6 attack rows, every tool and notes after equipment.
    const officialState = window.__officialPdfState = {
      class: "wizard", level: "5", race: "elf", str: "8", int: "18", "save-int": "+7", "prof-int": true,
      "prof-奧祕": true, "skill-奧祕": "+7", "character-size": "中型", "hp-display": "32",
      "atk-main-name": "長棍", "atk-main-hit": "+2", "atk-main-dmg": "1d6-1 鈍擊",
      "tool-proficiency-0": "書法工具", "tool-proficiency-1": "煉金工具", "tool-proficiency-2": "製圖工具",
      "gear-notes": "長劍", "spell-notes": "筆記", "money-balance-gp": "15",
      __spellManagement: { version: 2, manual: true, entries: SpellCatalog.getAllSpells().filter(spell => spell.level <= 1).slice(0, 40).map(({ spellId }) => ({ spellId })) }
    };
    for (const outputMode of ["editable", "compact"]) {
      const shared = buildPdfFieldPayload(officialState, { outputMode });
      const official = buildPdfFieldPayload(officialState, { outputMode, sheetTemplate: "official", characterName: "艾尼克斯", englishName: "Enix" });
      const rowSuffixes = Array.from("123456789abcdefghijklmnopqrstu");
      if (["Name1", "Name2", "equipment1", "extra1", "strMod1", "sp-name-1"].some(name => name in official)) throw new Error(`Official PDF keeps only official field names: ${outputMode}`);
      if (official.name !== "艾尼克斯" || official.class !== "法師" || official.str !== "8" || official["str-m"] !== "-1" || official["int-st"] !== "+7" || official["int-st-c"] !== true) throw new Error(`Official PDF identity and abilities: ${outputMode}`);
      if (official["int-arc"] !== "+7" || official["int-arc-c"] !== true || official.size !== "中型" || official.max !== "32" || official["max-hd"] !== "5d6") throw new Error(`Official PDF skills and stats: ${outputMode}`);
      if (rowSuffixes.some(suffix => !official[`spn-${suffix}`]) || official["spn-1"] !== shared["sp-name-1"].replace(/\n/g, "")) throw new Error(`Official PDF fills 30 spell rows: ${outputMode}`);
      if (!official.spr1 || !official["spr-u"] || typeof official["chk-cu"] !== "boolean") throw new Error(`Official PDF irregular spell field names: ${outputMode}`);
      if (official.tool_pro !== "書法工具、煉金工具、製圖工具" || /其他工具熟練/u.test(official.Equip)) throw new Error(`Official PDF lists every tool: ${outputMode}`);
      if (!official.Equip.startsWith("長劍\n") || !official.Equip.includes("其他準備法術") || !official.Equip.endsWith("筆記")) throw new Error(`Official PDF appends notes to equipment: ${outputMode}`);
      if (Object.keys(official).some(name => /^(?:attack-wp-name|tohit|dmg-type|note)7$/.test(name))) throw new Error(`Official PDF has six attack rows: ${outputMode}`);
      if (official["attack-wp-name1"] !== shared["attack-weap-name-1"] || official.GP !== "15") throw new Error(`Official PDF attacks and coins: ${outputMode}`);
    }
    // 免費或隨意施放的法術：法術列備註欄最後寫次數與恢復時機（讀角色法術清單的 castMode／freeUses），
    // 放不下而移到備註的法術名稱後加「*」。
    {
      const freeEntries = [
        { spellId: "magic-missile", castMode: "at-will-or-slot" },
        { spellId: "fireball", castMode: "free-or-slot", freeUses: 1, freeUsesRecover: "short" },
        { spellId: "hunters-mark", castMode: "free-or-slot", freeUses: 4 },
        { spellId: "mage-armor", castMode: "at-will" },
        { spellId: "misty-step", castMode: "free-or-slot", freeUses: "proficiency" },
        { spellId: "shield" }
      ];
      const freeState = { class: "wizard", level: "18", __spellManagement: { version: 2, manual: true, entries: freeEntries } };
      const freePayload = buildPdfFieldPayload(freeState);
      const noteFor = spellId => {
        const row = Object.keys(freePayload).find(key => /^sp-name-\d+$/.test(key) && freePayload[key] === SpellCatalog.getSpell(spellId).nameZh);
        return row ? String(freePayload[`note${row.slice("sp-name-".length)}`] || "").split(" | ").at(-1) : null;
      };
      const freeLabels = ["magic-missile", "fireball", "hunters-mark", "mage-armor", "misty-step"].map(noteFor).join(",");
      if (freeLabels !== "隨意(升環耗位),免費1/短休,免費4/長休,隨意,免費6/長休") throw new Error(`PDF spell notes end with the free-cast label: ${freeLabels}`);
      // 學派、持續時間等自動備註照舊排在前面，免費標示接在最後。
      const fireballRow = Object.keys(freePayload).find(key => /^sp-name-\d+$/.test(key) && freePayload[key] === SpellCatalog.getSpell("fireball").nameZh);
      const fireballNote = String(freePayload[`note${fireballRow.slice("sp-name-".length)}`] || "").split(" | ");
      if (fireballNote.length < 2 || /^(?:隨意|免費)/u.test(fireballNote[0])) throw new Error(`PDF free-cast label follows the usual notes: ${fireballNote.join(" | ")}`);
      if (/^(?:隨意|免費)/u.test(noteFor("shield") || "")) throw new Error("PDF spells without free casts keep the usual note");
      const overflowEntries = [...SpellCatalog.getAllSpells().filter(spell => spell.level === 1).slice(0, 19).map(({ spellId }) => ({ spellId })), ...freeEntries.slice(1, 2)];
      const overflowPayload = buildPdfFieldPayload({ ...freeState, __spellManagement: { version: 2, manual: true, entries: overflowEntries } });
      if (!overflowPayload.extra1.includes(`${SpellCatalog.getSpell("fireball").nameZh}(3)*`)) throw new Error(`PDF stars an overflowed free-cast spell: ${overflowPayload.extra1}`);
    }
    // Official languages start with Common and take the rogue and ranger
    // class languages out of class features; third-party output is unchanged.
    for (const [state, languages, classLine] of [
      [{ class: "rogue", level: "1", language1: "elvish", "language-extra-2": "common-sign" }, "通用語、精靈語、盜賊黑話、通用手語", "盜賊黑話、通用手語"],
      [{ class: "ranger", level: "2", "language-extra-1": "elvish", "language-extra-2": "giant" }, "通用語、精靈語、巨人語", "精靈語、巨人語"],
      [{ class: "ranger", level: "1", "language-extra-1": "elvish" }, "通用語", null]
    ]) {
      const official = buildPdfFieldPayload(state, { sheetTemplate: "official" });
      const shared = buildPdfFieldPayload(state);
      const officialFeatures = `${official["class-a-1"]}\n${official["class-a-2"]}`.split("\n");
      if (official.Lang !== languages || (classLine && officialFeatures.includes(classLine))) throw new Error(`Official PDF languages: ${state.class}/${state.level}`);
      if (classLine && !`${shared.classFeatures1}\n${shared.classFeatures2}`.split("\n").includes(classLine)) throw new Error(`Third-party class languages unchanged: ${state.class}`);
    }
    // Languages granted by custom feats (export option grantedLanguages, labels
    // worked out by the page) follow the others; duplicates are listed once.
    {
      const state = { class: "rogue", level: "1", language1: "elvish" };
      const official = buildPdfFieldPayload(state, { sheetTemplate: "official", grantedLanguages: ["深淵語", "精靈語"] });
      const shared = buildPdfFieldPayload(state, { grantedLanguages: ["深淵語", "精靈語"] });
      if (official.Lang !== "通用語、精靈語、盜賊黑話、深淵語") throw new Error(`Official PDF granted languages: ${official.Lang}`);
      if (shared.language1 !== "精靈語, 深淵語") throw new Error(`PDF granted languages: ${shared.language1}`);
      if (buildPdfFieldPayload(state).language1 !== "精靈語") throw new Error("PDF languages without grants are unchanged");
      // 自填語言（語言 1、2 選「自填…」）照打的字印；沒打字不印。
      const custom = { class: "rogue", level: "1", language1: "custom", "language1-custom": " 鴉語 ", language2: "custom", "language2-custom": "" };
      if (buildPdfFieldPayload(custom, { grantedLanguages: ["風語"] }).language1 !== "鴉語, 風語") throw new Error(`PDF custom languages: ${buildPdfFieldPayload(custom).language1}`);
      if (buildPdfFieldPayload(custom, { sheetTemplate: "official" }).Lang !== "通用語、鴉語、盜賊黑話") throw new Error("Official PDF custom languages");
    }
    // A bare shield attack row is dropped on the official sheet only, and
    // attack cantrips (or a following weapon) move up into it.
    const shieldState = {
      class: "cleric", level: "1", "spell-save-dc": "13",
      "atk-main-name": "硬頭錘", "atk-main-hit": "+4", "atk-main-dmg": "1d6+2 鈍擊", "atk-off-name": "盾牌", "atk-off-note": "盾面繪有聖徽",
      __spellManagement: { version: 2, manual: true, entries: [{ spellId: "sacred-flame" }] }
    };
    for (const note of ["盾面繪有聖徽", ""]) {
      const official = buildPdfFieldPayload({ ...shieldState, "atk-off-note": note }, { sheetTemplate: "official" });
      if (official["attack-wp-name1"] !== "硬頭錘" || official["attack-wp-name2"] !== "聖火術" || official.note2 === "盾面繪有聖徽") throw new Error(`Official PDF drops the shield row: ${note || "bare"}`);
    }
    if (buildPdfFieldPayload(shieldState)["attack-weap-name-2"] !== "盾牌") throw new Error("Third-party PDF keeps the shield row");
    if (buildPdfFieldPayload({ ...shieldState, "atk-off-note": "盾擊" }, { sheetTemplate: "official" })["attack-wp-name2"] !== "盾牌") throw new Error("Official PDF keeps a shield row with other notes");
    const shieldFirst = buildPdfFieldPayload({ "atk-main-name": "盾牌", "atk-off-name": "短劍", "atk-off-hit": "+4" }, { sheetTemplate: "official" });
    if (shieldFirst["attack-wp-name1"] !== "短劍" || shieldFirst.tohit1 !== "+4" || shieldFirst["attack-wp-name2"]) throw new Error("Official PDF moves the weapon after a dropped shield row up");
    // Damage keeps half-width dice and one space between dice and type.
    const damageState = { "atk-main-name": "長劍", "atk-main-dmg": " 1d12  冷凍 " };
    if (buildPdfFieldPayload(damageState).dmg_type_1 !== "1d12 冷凍" || buildPdfFieldPayload(damageState, { sheetTemplate: "official" })["dmg-type1"] !== "1d12 冷凍") throw new Error("PDF damage keeps half-width text");
    // Agonizing Blast adds Charisma to the chosen warlock cantrip's damage row only.
    const agonizingState = {
      class: "warlock", level: "5", cha: "16", "spell-attack-bonus": "+6",
      "eldritch-invocation-3-1": true, "eldritch-invocation-3-1-cantrip": "eldritch-blast",
      "eldritch-invocation-3-2": false, "eldritch-invocation-3-2-cantrip": "poison-spray",
      __spellManagement: { version: 2, manual: true, entries: [{ spellId: "eldritch-blast", spellClass: "warlock" }, { spellId: "poison-spray", spellClass: "warlock" }] }
    };
    const agonizingRow = (state, options) => { const payload = buildPdfFieldPayload(state, options); return [payload.dmg_type_1 ?? payload["dmg-type1"], payload.dmg_type_2 ?? payload["dmg-type2"]]; };
    if (agonizingRow(agonizingState).join() !== "1d10+3 力場,2d12 毒素") throw new Error(`PDF adds Charisma to the Agonizing Blast cantrip: ${agonizingRow(agonizingState)}`);
    if (agonizingRow(agonizingState, { sheetTemplate: "official" }).join() !== "1d10+3 力場,2d12 毒素") throw new Error("Official PDF adds Charisma to the Agonizing Blast cantrip");
    if (agonizingRow({ ...agonizingState, "eldritch-invocation-3-1": false })[0] !== "1d10 力場") throw new Error("Unchecked Agonizing Blast adds nothing");
    if (agonizingRow({ ...agonizingState, cha: "8" })[0] !== "1d10-1 力場") throw new Error("Agonizing Blast writes a negative Charisma modifier");
    if (agonizingRow({ ...agonizingState, cha: "10" })[0] !== "1d10 力場") throw new Error("Agonizing Blast omits a zero modifier");
    if (agonizingRow({ ...agonizingState, __spellManagement: { version: 2, manual: true, entries: [{ spellId: "eldritch-blast", spellClass: "wizard" }] } })[0] !== "1d10 力場") throw new Error("Agonizing Blast only applies to warlock cantrip rows");
    // A cantrip already on a page-1 attack row is left out of the page-2 spell
    // list on both sheets; cantrips that did not fit there stay on page 2.
    for (const legacy of [false, true]) for (const sheetTemplate of ["", "official"]) {
      const ids = [...attackRowCantripIds.slice(0, 8), "light", "magic-missile"];
      const payload = buildPdfFieldPayload({ ...pdfSpellState(ids, legacy), "atk-main-name": "長棍", "atk-main-hit": "+2" }, { sheetTemplate });
      const values = pattern => Object.keys(payload).filter(key => pattern.test(key) && payload[key]).map(key => payload[key]);
      const attackNames = values(sheetTemplate ? /^attack-wp-name\d+$/ : /^attack-weap-name-\d+$/);
      const spellNames = values(sheetTemplate ? /^spn-[1-9a-u]$/ : /^sp-name-\d+$/);
      const label = `${sheetTemplate || "third-party"}/legacy=${legacy}`;
      if (attackNames[0] !== "長棍" || attackNames.length !== (sheetTemplate ? 6 : 7)) throw new Error(`PDF attack rows fill with cantrips: ${label}/${attackNames}`);
      for (const spellId of ids) {
        const name = SpellCatalog.getSpell(spellId).nameZh;
        if (attackNames.includes(name) === spellNames.includes(name)) throw new Error(`PDF lists a cantrip on exactly one page: ${label}/${spellId}`);
      }
      if (spellNames.length !== ids.length - (attackNames.length - 1)) throw new Error(`PDF keeps overflow cantrips on page 2: ${label}/${spellNames}`);
    }
    // A long custom spell name stays one unbroken line in the single-line field.
    const longSpellPayload = buildPdfFieldPayload(customState("custom-spell-long"));
    if (!Object.entries(longSpellPayload).some(([key, value]) => /^sp-name-\d+$/.test(key) && value === longSpellName)) throw new Error("PDF keeps a long spell name on one line");
    // 舊資料的額外法術（legacyCustomSpellIds）也列；內容庫找不到的不列。
    const legacyPayload = buildPdfFieldPayload({ class: "wizard", level: "1", __spellManagement: { version: 2, manual: false, entries: [],
      legacyCustomSpellIds: ["custom-spell-pdf", "custom-spell-missing"] } });
    if (!Object.values(legacyPayload).includes("自創測試") || JSON.stringify(legacyPayload).includes("custom-spell-missing")) throw new Error("PDF lists legacy custom spells");
    UserContent.load();
  });
  console.log("PDF fields: 255 spell material flags (current; legacy through 4th level), component field isolation, class tools/shields, lineage levels and official sheet field names passed.");
  if (fieldsOnly) return;
  await page.addScriptTag({ url: "/pdf-lib.custom.min.js" });
  await page.addScriptTag({ url: "/fontkit.custom.min.js" });
  await page.addScriptTag({ url: "/pdf-export.js" });
  // Without the private repo (npm test -- --no-private-assets) only the checks that load the
  // official sheet's template or font are skipped; see tools/copy-private-assets.js.
  const skipOfficial = privateAssetsSkipped();
  if (!skipOfficial) assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
  await page.evaluate(async (skipOfficial) => {
    const expected = new Set(["barbarian", "cleric", "druid", "fighter", "paladin", "ranger"]);
    const template = await PDFLib.PDFDocument.load(await (await fetch('/5e_char_sheet.pdf')).arrayBuffer());
    const originalName2 = template.getForm().getTextField('Name2').acroField.getWidgets()[0].getRectangle();
    const checkNames = (form, mode) => {
      const name1 = form.getTextField('Name1');
      const name2 = form.getTextField('Name2');
      const first = name1.acroField.getWidgets()[0].getRectangle();
      const second = name2.acroField.getWidgets()[0].getRectangle();
      if (name1.getAlignment() !== PDFLib.TextAlignment.Center || name2.getAlignment() !== PDFLib.TextAlignment.Center) throw new Error(`Name alignment: ${mode}`);
      if (Math.abs(first.x - second.x) > 0.001 || Math.abs(first.width - second.width) > 0.001) throw new Error(`Name horizontal bounds: ${mode}`);
      if (second.y !== originalName2.y || second.height !== originalName2.height) throw new Error(`Name2 vertical bounds: ${mode}`);
    };
    // Exercise the actual exporter and reopen its serialized editable PDF.
    const create = URL.createObjectURL.bind(URL);
    let blob;
    URL.createObjectURL = value => { blob = value; return create(value); };
    try {
      for (const [cls, level, feats] of [
        ["fighter", "7", { "derived-feat-human-origin": "熟習", "derived-feat-fighting-style-fighter-2": "防禦" }],
        ["wizard", "4", { "derived-feat-wizard-level-4": "強韌體魄" }],
        ["warlock", "2", { "derived-feat-lessons-1": "強韌體魄", "derived-feat-lessons-2": "熟習" }]
      ]) {
        const state = { class: cls, level, ...feats };
        await exportCharacterPdfFromState(state, { outputMode: "editable", characterName: "UI regression", englishName: "Enix Zakarum" });
        const document = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
        if (document.getForm().getTextField('feats1').getText() !== buildPdfFieldPayload(state).feats1) throw new Error(`Serialized automatic feats: ${cls}`);
        if (document.getForm().getCheckBox("chk_shld1").isChecked() !== expected.has(cls)) throw new Error(`Serialized shield checkbox: ${cls}`);
        checkNames(document.getForm(), 'editable');
        if (document.getForm().getTextField('Name1').getText() !== 'UI regression') throw new Error('Serialized character name');
        if (document.getForm().getTextField('Name2').getText() !== 'Enix Zakarum') throw new Error('Serialized editable English name');
      }
      // Compact removes the form, so inspect the generated appearances just
      // before flattening, then verify the saved document has no AcroForm.
      const flatten = PDFLib.PDFForm.prototype.flatten;
      let checkedCompact = false;
      PDFLib.PDFForm.prototype.flatten = function (options) {
        checkNames(this, 'compact');
        if (this.getTextField('Name2').getText() !== 'Enix Zakarum') throw new Error('Compact English name');
        for (const field of ['Name1', 'Name2']) {
          if (!this.getTextField(field).acroField.getWidgets()[0].getAppearances()?.normal) throw new Error(`Name appearance: ${field}`);
        }
        checkedCompact = true;
        return flatten.call(this, options);
      };
      try {
        await exportCharacterPdfFromState({ class: 'fighter', level: '1' }, { outputMode: 'compact', characterName: '艾尼克斯', englishName: 'Enix Zakarum' });
        const compact = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
        if (!checkedCompact || compact.catalog.has(PDFLib.PDFName.of('AcroForm'))) throw new Error('Compact flattening');
        const measurement = await validateCompactEnglishName('Enix Zakarum');
        if (Math.abs(measurement.maxWidth - (140.47 - 3)) > 0.001) throw new Error('English name validation width');
        const editableMeasurement = await validatePdfEnglishName('Enix Zakarum', 'editable');
        if (!editableMeasurement.fits || Math.abs(editableMeasurement.maxWidth - (245.080856 - 112.61348 - 4)) > 0.001) throw new Error('Editable English name validation width');
      } finally { PDFLib.PDFForm.prototype.flatten = flatten; }

      // A field's DA font must never resolve to an embedded font in DR: a
      // reader redrawing or editing with pdf-lib's Identity-H font shows
      // nothing, both for the filled value and for typed input. Third-party
      // leaves the alias unresolved so the reader picks its own font.
      const checkEditingFont = (form, label, expectedAlias) => {
        const { PDFDict, PDFName, PDFTextField } = PDFLib;
        const fonts = form.acroForm.dict.lookupMaybe(PDFName.of("DR"), PDFDict)?.lookupMaybe(PDFName.of("Font"), PDFDict);
        const aliases = new Set(form.getFields().filter(field => field instanceof PDFTextField)
          .map(field => /\/([^\s/]+)\s+[\d.]+\s+Tf/.exec(field.acroField.getDefaultAppearance() || "")?.[1]));
        if (aliases.size !== 1 || (expectedAlias && !aliases.has(expectedAlias))) throw new Error(`Editable field font alias: ${label} ${[...aliases].join(",")}`);
        const font = fonts?.lookupMaybe(PDFName.of([...aliases][0]), PDFDict);
        const descriptor = font?.lookup(PDFName.of("DescendantFonts"))?.lookup(0, PDFDict)?.lookup(PDFName.of("FontDescriptor"), PDFDict);
        if (descriptor && ["FontFile", "FontFile2", "FontFile3"].some(key => descriptor.has(PDFName.of(key)))) throw new Error(`Editable field font is not embedded: ${label}`);
      };

      // equipment1/extra1 appearances use measured lines that pdf-lib keeps
      // as drawn; the editable value keeps only the player's line breaks.
      const gear = "書法工具、書籍（禱文）、聖徽、羊皮紙 ×10、祭祀長袍、8 金幣、探索套組、繩索、火把 ×10、口糧 ×5\n長劍";
      const spellNotes = `${"法術書：火球術(3環)、魔法飛彈(1環)、".repeat(4)}Thieves' Cant`;
      const provider = PDFLib.defaultTextFieldAppearanceProvider;
      try {
        for (const outputMode of ["editable", "compact"]) {
          const drawn = {};
          PDFLib.defaultTextFieldAppearanceProvider = (field, widget, font) => {
            const name = field.getName();
            if (name === "equipment1" || name === "extra1") {
              const lines = field.getText().split("\n");
              const fontSize = Number(/([\d.]+)\s+Tf/.exec(field.acroField.getDefaultAppearance())[1]);
              const rectangle = widget.getRectangle();
              const width = rectangle.width - 2 * ((widget.getBorderStyle()?.getWidth() ?? 0) + 1);
              const layout = PDFLib.layoutMultilineText(lines.join("\n"), { alignment: PDFLib.TextAlignment.Left, fontSize, font, bounds: { x: 0, y: 0, width, height: rectangle.height } });
              if (lines.some(line => font.widthOfTextAtSize(line, fontSize) >= width) || layout.lines.length !== lines.length) throw new Error(`Measured wrap fits without pdf-lib re-split: ${outputMode}/${name}`);
              drawn[name] = { lines, fontSize, value: Object.getPrototypeOf(field).getText() };
            }
            return provider(field, widget, font);
          };
          const state = { class: "wizard", level: "1", "gear-notes": gear, "spell-notes": spellNotes };
          await exportCharacterPdfFromState(state, { outputMode, characterName: "UI regression" });
          const { equipment1, extra1 } = drawn;
          if (!equipment1 || !extra1) throw new Error(`Measured wrap appearances drawn: ${outputMode}`);
          const compactText = text => text.replace(/\s/g, "");
          if (compactText(equipment1.lines.join("")) !== compactText(gear) || equipment1.lines.at(-1) !== "長劍") throw new Error(`Measured wrap keeps equipment content and source breaks: ${outputMode}`);
          if (equipment1.lines.some(line => /羊皮紙$|、8$|（[^）]*$|^[×、）]|^金幣/u.test(line))) throw new Error(`Measured wrap keeps quantities and brackets intact: ${outputMode}`);
          if (!compactText(extra1.lines.join("")).endsWith(compactText(spellNotes))) throw new Error(`Measured wrap keeps notes content: ${outputMode}`);
          const sizes = outputMode === "editable" ? [9, 9, 9, 10] : [9, 11, 9, 11];
          if (equipment1.fontSize < sizes[0] || equipment1.fontSize > sizes[1] || extra1.fontSize < sizes[2] || extra1.fontSize > sizes[3]) throw new Error(`Measured wrap font sizes: ${outputMode}`);
          if (outputMode === "editable") {
            // pdf-lib's old re-split broke this line at the space before "×10".
            if (!equipment1.lines[0].includes("羊皮紙 ×10")) throw new Error("Measured wrap fills the editable line");
            const form = (await PDFLib.PDFDocument.load(await blob.arrayBuffer())).getForm();
            checkEditingFont(form, "third-party");
            const payload = buildPdfFieldPayload(state, { outputMode });
            for (const name of ["equipment1", "extra1"]) {
              const field = form.getTextField(name);
              if (field.getText() !== payload[name] || drawn[name].value !== payload[name]) throw new Error(`Editable value keeps source breaks only: ${name}`);
              if (Number(/([\d.]+)\s+Tf/.exec(field.acroField.getDefaultAppearance())[1]) !== drawn[name].fontSize) throw new Error(`Editable editing font size matches its appearance: ${name}`);
            }
            // A reader redraws an edited field from DA, so every text field's
            // DA size must equal the size its appearance was drawn at.
            for (const field of form.getFields()) {
              if (!(field instanceof PDFLib.PDFTextField)) continue;
              const normal = field.acroField.getWidgets()[0].getAppearances()?.normal;
              if (!normal?.getContents) continue;
              const drawnSize = /\/\S+\s+([\d.]+)\s+Tf/.exec(new TextDecoder("latin1").decode(PDFLib.decodePDFRawStream(normal).decode()))?.[1];
              const editingSize = /([\d.]+)\s+Tf/.exec(field.acroField.getDefaultAppearance() || "")?.[1];
              if (drawnSize !== undefined && Number(drawnSize) !== Number(editingSize)) throw new Error(`Editable DA size matches appearance: ${field.getName()} ${editingSize} vs ${drawnSize}`);
            }
          }
        }
      } finally { PDFLib.defaultTextFieldAppearanceProvider = provider; }

      // A container's contents wrap between items like the rest of the list:
      // the line before it stays full and no item or quantity is split.
      const packGear = "書法工具、書籍（禱文）、聖物匣、羊皮紙 ×10、祭袍、鎖子甲、巨劍、連枷、標槍 ×8、背包（鐵蒺藜、撬棍、油 ×2、口糧 ×10、繩索、火絨盒、火把 ×10、水袋）";
      try {
        for (const [sheetTemplate, fieldName] of [["third-party", "equipment1"], ...(skipOfficial ? [] : [["official", "Equip"]])]) {
          for (const outputMode of ["editable", "compact"]) {
            let lines = null;
            PDFLib.defaultTextFieldAppearanceProvider = (field, widget, font) => {
              if (field.getName() === fieldName) lines = field.getText().split("\n");
              return provider(field, widget, font);
            };
            await exportCharacterPdfFromState({ class: "fighter", level: "1", "gear-notes": packGear }, { outputMode, sheetTemplate, characterName: "UI regression" });
            const label = `${sheetTemplate}/${outputMode}`;
            if (!lines || lines.length < 2 || lines.join("") !== packGear) throw new Error(`Container wrap keeps content: ${label} ${JSON.stringify(lines)}`);
            if (lines.slice(0, -1).some(line => !line.endsWith("、")) || lines.some(line => /^[、）×\d]/u.test(line))) throw new Error(`Container wrap breaks only between items: ${label} ${JSON.stringify(lines)}`);
          }
        }
      } finally { PDFLib.defaultTextFieldAppearanceProvider = provider; }

      // Long free text stops at the readable minimum instead of shrinking
      // further; the blank experience field is centered for the player.
      const longNote = "多用途 (1d10)、精通：削弱，命中後目標下次攻擊檢定劣勢直到你的下回合開始";
      await exportCharacterPdfFromState({ class: "fighter", level: "3", "atk-main-name": "長劍", "atk-main-note": longNote }, { outputMode: "editable", characterName: "UI regression" });
      const floorForm = (await PDFLib.PDFDocument.load(await blob.arrayBuffer())).getForm();
      const noteField = floorForm.getTextField("wp-note-1");
      if (noteField.getText() !== longNote || !/\s7\s+Tf/.test(noteField.acroField.getDefaultAppearance())) throw new Error("Editable long note keeps full text at the 7 pt minimum");
      const experienceField = floorForm.getTextField("Exp1");
      if (experienceField.getAlignment() !== PDFLib.TextAlignment.Center || !/\s9\s+Tf/.test(experienceField.acroField.getDefaultAppearance())) throw new Error("Editable experience field centered at 9 pt");

      // Compact widens a long damage field to fit it exactly at 10 pt; the
      // fitted size must not round below 10 pt and truncate the text.
      const longDamage = "1d4+3 穿刺 1d6 冷凍";
      let compactDamage;
      PDFLib.PDFForm.prototype.flatten = function (options) {
        compactDamage = this.getTextField("dmg_type_2").getText();
        return flatten.call(this, options);
      };
      try {
        await exportCharacterPdfFromState({ class: "fighter", level: "1", "atk-main-name": "巨斧", "atk-off-name": "冰霜匕首", "atk-off-dmg": longDamage }, { outputMode: "compact", characterName: "UI regression" });
      } finally { PDFLib.PDFForm.prototype.flatten = flatten; }
      if (compactDamage !== longDamage) throw new Error(`Compact long damage keeps full text: ${compactDamage}`);

      // Official sheet: every payload value matches a template field of the
      // same kind, template checkbox drawings survive, and compact flattens.
      const officialState = { ...window.__officialPdfState, "heroic-inspiration": true };
      let officialForm = null;
      if (!skipOfficial) {
        const officialTemplate = (await PDFLib.PDFDocument.load(await (await fetch('/5e_char_sheet_of.pdf')).arrayBuffer())).getForm();
        for (const outputMode of ["editable", "compact"]) {
          for (const [name, value] of Object.entries(buildPdfFieldPayload(officialState, { outputMode, sheetTemplate: "official", characterName: "x" }))) {
            if ((typeof value === "boolean") !== (officialTemplate.getField(name) instanceof PDFLib.PDFCheckBox)) throw new Error(`Official field kind: ${name}`);
          }
        }
        const checkedAppearance = (form, name) => {
          const normal = form.getCheckBox(name).acroField.getWidgets()[0].getAppearances().normal;
          return Array.from(form.doc.context.lookup(normal.get(PDFLib.PDFName.of("0"))).getContents()).join(",");
        };
        await exportCharacterPdfFromState(officialState, { outputMode: "editable", sheetTemplate: "official", characterName: "艾尼克斯・薩卡蘭姆", englishName: "Enix" });
        officialForm = (await PDFLib.PDFDocument.load(await blob.arrayBuffer())).getForm();
        checkEditingFont(officialForm, "official", "AdobeFanHeitiStd-Bold");
        if (officialForm.getTextField("name").getText() !== "艾尼克斯‧薩卡蘭姆") throw new Error("Official name uses a glyph the font has");
        if (!officialForm.getCheckBox("hero insp").isChecked() || officialForm.getCheckBox("light").isChecked()) throw new Error("Official checkbox values");
        for (const name of ["hero insp", "light", "ds1s", "chk-c1"]) {
          if (checkedAppearance(officialForm, name) !== checkedAppearance(officialTemplate, name)) throw new Error(`Official checkbox keeps template drawing: ${name}`);
        }
      }
      // A reader redraws an edited field from DA, so a shrunken field must
      // record the reduced size it was drawn at, not its preferred size.
      const numberedLines = count => Array.from({ length: count }, (_, index) => `第${index + 1}行`).join("\n");
      for (const [sheetTemplate, name, notes, expected] of [
        ["official", "Equip", { "gear-notes": "長劍" }, 9],
        ["official", "Equip", { "gear-notes": numberedLines(18) }, 8.4],
        ["official", "Equip", { "gear-notes": numberedLines(30) }, 7],
        ["official", "class-a-2", { "class-extra": numberedLines(22) }, 8.3],
        ["official", "class-a-2", { "class-extra": numberedLines(30) }, 7],
        ["third-party", "extra1", { "gear-extra": "長".repeat(160) }, 9.9],
        ["third-party", "extra1", { "gear-extra": numberedLines(9) }, 9]
      ].filter(([sheetTemplate]) => !skipOfficial || sheetTemplate !== "official")) {
        await exportCharacterPdfFromState({ class: "fighter", level: "1", ...notes }, { outputMode: "editable", sheetTemplate, characterName: "UI regression" });
        const field = (await PDFLib.PDFDocument.load(await blob.arrayBuffer())).getForm().getTextField(name);
        const appearance = new TextDecoder("latin1").decode(PDFLib.decodePDFRawStream(field.acroField.getWidgets()[0].getAppearances().normal).decode());
        const drawnSize = Number(/\/\S+\s+([\d.]+)\s+Tf/.exec(appearance)?.[1]);
        const editingSize = Number(/([\d.]+)\s+Tf/.exec(field.acroField.getDefaultAppearance() || "")?.[1]);
        if (drawnSize !== expected || editingSize !== expected) throw new Error(`Shrunken field keeps its editing size: ${sheetTemplate}/${name} expected ${expected}, drawn ${drawnSize}, editing ${editingSize}`);
      }
      const avatarImageDrawn = form => {
        const normal = form.getFields().find(field => field.getName().endsWith("_af_image")).acroField.getWidgets()[0].getAppearances()?.normal;
        return Boolean(normal?.dict?.lookup(PDFLib.PDFName.of("Resources"))?.lookup(PDFLib.PDFName.of("XObject")));
      };
      // A WebP avatar (the format the cropper saves) fills the appearance box.
      const avatarCanvas = document.createElement("canvas");
      avatarCanvas.width = avatarCanvas.height = 64;
      avatarCanvas.getContext("2d").fillRect(0, 0, 32, 32);
      const avatarDataUrl = avatarCanvas.toDataURL("image/webp", 0.82);
      const thirdPartyAvatar = await exportCharacterPdfFromState({ class: "fighter", level: "1" }, { outputMode: "compact", characterName: "x", avatarDataUrl });
      if (thirdPartyAvatar.avatarPlaced) throw new Error("Third-party sheet has no avatar box");
      if (!skipOfficial) {
        if (avatarImageDrawn(officialForm)) throw new Error("Official avatar box stays empty without an avatar");
        const avatarResult = await exportCharacterPdfFromState(officialState, { outputMode: "editable", sheetTemplate: "official", characterName: "艾尼克斯", avatarDataUrl });
        const avatarForm = (await PDFLib.PDFDocument.load(await blob.arrayBuffer())).getForm();
        if (!avatarResult.avatarPlaced || !avatarImageDrawn(avatarForm)) throw new Error("Official editable avatar");
        const compactAvatar = await exportCharacterPdfFromState(officialState, { outputMode: "compact", sheetTemplate: "official", characterName: "艾尼克斯", avatarDataUrl });
        const officialCompact = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
        if (!compactAvatar.avatarPlaced || officialCompact.catalog.has(PDFLib.PDFName.of("AcroForm")) || officialCompact.getPageCount() !== 2) throw new Error("Official compact flattening with avatar");
        if (!(await validatePdfEnglishName("Enix".repeat(40), "editable", "official")).fits) throw new Error("Official sheet ignores the English name");
        const officialName = await validatePdfCharacterName("艾尼克斯", "compact", "official");
        if (!officialName.fits || Math.abs(officialName.maxWidth - (253.7608 - 26.9363 - 4)) > 0.001) throw new Error("Official name validation width");
      }
    } finally { URL.createObjectURL = create; }
  }, skipOfficial);
  console.log(skipOfficial
    ? "PDF export: third-party sheet PDFs checked. SKIPPED (no private assets): official sheet exports, its template fields, font and avatar box."
    : "PDF export: 8 actual PDFs checked, including automatic feat sources, shared name centering, measured equipment/notes wrapping in both modes and both official sheet versions.");
}

async function prepareToastFixture(page) {
  await page.setContent("<!doctype html><html><body></body></html>");
  // Same stylesheets, in the same order, as index.html.
  const indexHtml = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  for (const [, href] of indexHtml.matchAll(/<link rel="stylesheet" href="([^"?]+)/g)) {
    await page.addStyleTag({ path: path.join(__dirname, href) });
  }
  await page.addScriptTag({ path: path.join(__dirname, "app-dialog.js") });
}

async function toastMessages(page) {
  return page.locator("#app-toast .app-toast__message").allTextContents();
}

async function assertStackOrder(page) {
  const tops = await page.locator("#app-toast .app-toast").evaluateAll(toasts =>
    toasts.map(toast => toast.getBoundingClientRect().top)
  );
  assert(tops.every((top, index) => index === 0 || top < tops[index - 1]), `Newest toast must be above older toasts: ${tops}`);
}

async function swipeToast(page, index, direction, distance) {
  const box = await page.locator("#app-toast .app-toast__message").nth(index).boundingBox();
  assert(box, "Toast must be visible before swiping");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + direction * distance, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function dragToast(page, index, distance) {
  const box = await page.locator(".app-toast__message").nth(index).boundingBox();
  assert(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 8 });
  await page.mouse.up();
}

// Real touch input over CDP, so touch-action, browser panning and pointercancel behave as on a phone.
async function openTouch(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  return {
    send,
    // stepMs 0 is a flick; a hold before release drops the velocity to zero.
    async drag([x0, y0], [x1, y1], { steps = 8, stepMs = 16, hold = 0, release = true } = {}) {
      await send("touchStart", [[x0, y0]]);
      for (let step = 1; step <= steps; step++) {
        if (stepMs) await page.waitForTimeout(stepMs);
        await send("touchMove", [[x0 + (x1 - x0) * step / steps, y0 + (y1 - y0) * step / steps]]);
      }
      if (hold) await page.waitForTimeout(hold);
      if (release) await send("touchEnd", []);
    },
    end: () => send("touchEnd", []),
    close: () => cdp.detach()
  };
}

// Swiping the content changes the top-level tab in both modes; tab taps share the slide.
async function verifyPageSwipe(browser, url) {
  const mobile = { viewport: { width: 390, height: 844 }, hasTouch: true };
  const open = async (options, target = url) => {
    const page = await newUiPage(browser, { ...mobile, ...options });
    await page.goto(target);
    await page.locator(target === url ? "#legal-close-btn" : "#legal-ack-btn").click();
    await page.evaluate(() => {
      // Every page that was ever drawn beside the current one, as "side>current".
      window.pageSwipeLog = [];
      new MutationObserver(() => {
        const current = document.querySelector(".page-swipe-current")?.id;
        document.querySelectorAll(".page-swipe-side").forEach(side => {
          const entry = `${side.id}>${current}`;
          if (!window.pageSwipeLog.includes(entry)) window.pageSwipeLog.push(entry);
        });
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
    });
    return page;
  };
  const read = page => page.evaluate(() => {
    const box = el => { const rect = el.getBoundingClientRect(); return { id: el.id, left: rect.left, top: rect.top, hidden: el.hidden, clip: el.style.clipPath }; };
    const current = document.querySelector(".page-swipe-current");
    return {
      tab: document.querySelector(".tab-content.active").id.replace("tab-", ""),
      panel: TabletopMode.getPanel(),
      scrollY: Math.round(window.scrollY),
      current: current ? box(current) : null,
      sides: [...document.querySelectorAll(".page-swipe-side")].map(box),
      bodyScrollTop: document.body.scrollTop
    };
  });
  const settle = async page => {
    await page.waitForFunction(() => !document.querySelector(".page-swipe-host, .page-swipe-current, .page-swipe-side"));
    // 超魔、魔祈區塊本來就有行內 display（非 important），滑動畫鄰頁時加的是 important，收起後要還原。
    assert.equal(await page.evaluate(() => [...document.querySelectorAll(".tab-content, .tabletop-panel, .character-feature-panel")]
      .filter(panel => panel.style.getPropertyPriority("display") === "important"
        || ["position", "left", "top", "width", "height", "transform", "clipPath", "overflow"].some(key => panel.style[key])).length), 0,
    "a finished swipe leaves no inline layout styles on any page");
  };
  const log = page => page.evaluate(() => window.pageSwipeLog.splice(0));

  let page = await open();
  try {
    const exported = await page.evaluate(() => collectJsonExportText().text);
    // 觸控點分頁：新頁從按鈕順序的方向滑入；滑鼠點擊維持原本的切換。先測，之後的甩動會讓模擬器吞掉下一次點擊。
    await page.locator('.tab-button[aria-controls="tab-equipment"]').tap();
    assert.equal((await read(page)).tab, "equipment", "a tab tap switches at once");
    await settle(page);
    assert.deepEqual(await log(page), ["tab-basic>tab-equipment"], "a tab tap slides the old page out");
    await page.locator('.tab-button[aria-controls="tab-basic"]').tap();
    await settle(page);
    await page.locator('.tab-button[aria-controls="tab-skills"]').click();
    assert.equal((await read(page)).tab, "skills");
    await page.locator("#basic-tab-button").click();
    assert.deepEqual(await log(page), ["tab-equipment>tab-basic"], "mouse clicks keep the plain switch");

    const touch = await openTouch(page);
    const y = 500;
    // 跟手：鄰頁貼在旁邊，資料與作用中的分頁在放手前都不變；拖回去放手就反悔。
    await touch.drag([300, y], [150, y], { release: false });
    await page.waitForFunction(() => document.querySelector(".page-swipe-current")?.getBoundingClientRect().left < -100, null, { timeout: 2000 })
      .catch(() => assert.fail("the current page follows the finger"));
    let state = await read(page);
    assert.equal(state.tab, "basic", "dragging does not switch yet");
    assert.equal(state.current.id, "tab-basic");
    assert.deepEqual(state.sides.map(side => [side.id, side.hidden]), [["tab-skills", true]], "the next page by button order peeks in, still hidden to the app");
    assert(Math.abs(state.sides[0].left - state.current.left - 390) < 1, "pages sit one screen apart");
    await touch.send("touchMove", [[290, y]]);
    await page.waitForTimeout(150);
    await touch.end();
    await settle(page);
    assert.equal((await read(page)).tab, "basic", "dragging back cancels the switch");

    // 慢慢拖過半頁放手會換頁；換頁順序照按鈕（技能之後是裝備，面板 DOM 順序則是動作）。
    await touch.drag([320, y], [80, y], { stepMs: 30, hold: 150 });
    await settle(page);
    assert.equal((await read(page)).tab, "skills");
    await touch.drag([320, y], [80, y], { stepMs: 30, hold: 150 });
    await settle(page);
    assert.equal((await read(page)).tab, "equipment", "swipes follow the tab button order");
    assert.equal(await page.evaluate(() => window.dndStorage.getItem("activeTab")), "equipment", "the switch goes through showTab");
    // 甩動：距離短但夠快就換頁；同樣距離慢慢拖則留在原頁。
    await touch.drag([120, y], [240, y], { steps: 4, stepMs: 0 });
    await settle(page);
    assert.equal((await read(page)).tab, "skills", "a short flick switches");
    await touch.drag([120, y], [200, y], { stepMs: 40, hold: 150 });
    await settle(page);
    assert.equal((await read(page)).tab, "skills", "a short slow drag stays");

    // 垂直捲動照常；各頁的捲動位置照舊還原，滑進來的頁面一開始就畫在還原後的位置。
    await touch.drag([200, 650], [200, 350], { hold: 150 });
    await page.waitForTimeout(300);
    const skillsScroll = (await read(page)).scrollY;
    assert(skillsScroll > 100, `vertical drags still scroll the page: ${skillsScroll}`);
    assert.equal((await read(page)).tab, "skills");
    await touch.drag([80, y], [330, y], { stepMs: 30, hold: 150 });
    await settle(page);
    assert.deepEqual([(await read(page)).tab, (await read(page)).scrollY], ["basic", 0]);
    await touch.drag([330, y], [80, y], { stepMs: 30, hold: 150, release: false });
    const peekTop = (await read(page)).sides[0].top;
    await touch.end();
    await settle(page);
    state = await read(page);
    assert.deepEqual([state.tab, state.scrollY], ["skills", skillsScroll], "each tab keeps its own scroll position");
    assert(Math.abs(await page.evaluate(() => document.getElementById("tab-skills").getBoundingClientRect().top) - peekTop) < 1.5,
      "the incoming page is drawn where it lands");
    assert.equal(state.bodyScrollTop, 0);

    // 第一頁往右沒有上一頁：帶阻力、放手彈回。
    await page.evaluate(() => showTab("basic"));
    await touch.drag([80, y], [340, y], { release: false });
    await page.waitForFunction(() => document.querySelector(".page-swipe-current"));
    await page.waitForTimeout(60);
    state = await read(page);
    assert(state.current.left > 20 && state.current.left < 140 && state.sides.length === 0, `edge drag resists: ${state.current.left}`);
    await touch.end();
    await settle(page);
    assert.equal((await read(page)).tab, "basic");

    // 還在滑的頁面可以接住再拖回去。
    await touch.drag([330, y], [80, y], { stepMs: 30, hold: 150 });
    await touch.send("touchStart", [[120, y]]);
    await page.waitForTimeout(50);
    state = await read(page);
    assert.deepEqual([state.tab, state.current?.id], ["skills", "tab-skills"], "the switch happens on release and the page is still gliding");
    await page.waitForTimeout(120);
    const held = await read(page);
    assert(held.current && Math.abs(held.current.left - state.current.left) < 0.5 && held.current.left > 20,
      `a touch stops the gliding page: ${state.current.left} -> ${held.current?.left}`);
    for (const x of [180, 240, 300, 360]) { await page.waitForTimeout(30); await touch.send("touchMove", [[x, y]]); }
    await page.waitForTimeout(150);
    await touch.end();
    await settle(page);
    assert.equal((await read(page)).tab, "basic", "a caught page can be dragged back");

    // 不搶其他手勢：系統邊緣、對話框、橫向捲動區、內層分頁列、自己處理觸控的元件、第二根手指。
    const stays = async (label, gesture, { started = false } = {}) => {
      await log(page);
      await gesture();
      await page.waitForTimeout(250);
      await settle(page);
      assert.equal((await read(page)).tab, "basic", `${label} must not change the tab`);
      assert.equal((await log(page)).length > 0, started, `${label} ${started ? "starts" : "never starts"} a page drag`);
    };
    await stays("an edge swipe", () => touch.drag([10, y], [300, y], { steps: 4, stepMs: 0 }));
    await page.evaluate(() => { AppDialog.showMessage({ title: "滑動測試", message: "對話框開啟時不換頁" }); });
    await stays("a swipe under a dialog", () => touch.drag([320, 760], [80, 760], { steps: 4, stepMs: 0 }));
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      const host = document.createElement("div");
      host.id = "swipe-fixtures";
      host.innerHTML = '<div id="swipe-scroller" style="overflow-x:auto;height:70px"><div style="width:1200px;height:50px"></div></div>'
        + '<div id="swipe-tabs" role="tablist" style="height:70px"></div><div id="swipe-own" style="touch-action:none;height:70px"></div>';
      document.getElementById("tab-basic").prepend(host);
      window.scrollTo(0, 0);
    });
    const middle = async id => { const box = await page.locator(`#${id}`).boundingBox(); return box.y + box.height / 2; };
    const scrollerY = await middle("swipe-scroller");
    await stays("a horizontal scroller", () => touch.drag([320, scrollerY], [80, scrollerY], { hold: 150 }));
    assert(await page.evaluate(() => document.getElementById("swipe-scroller").scrollLeft) > 100, "the scroller itself scrolls");
    for (const id of ["swipe-tabs", "swipe-own"]) {
      const fixtureY = await middle(id);
      await stays(`#${id}`, () => touch.drag([320, fixtureY], [80, fixtureY], { steps: 4, stepMs: 0 }));
    }
    await page.evaluate(() => document.getElementById("swipe-fixtures").remove());
    await stays("a second finger", async () => {
      await touch.drag([320, y], [200, y], { release: false });
      await touch.send("touchStart", [[200, y], [300, 300]]);
      await touch.send("touchMove", [[40, y], [140, 300]]);
      await touch.end();
    }, { started: true });

    // 隱藏或停用的分頁會跳過。
    await page.evaluate(() => { document.querySelector('.tab-button[aria-controls="tab-skills"]').hidden = true; });
    await touch.drag([320, y], [80, y], { stepMs: 30, hold: 150 });
    await settle(page);
    assert.equal((await read(page)).tab, "equipment", "hidden tabs are skipped");
    await page.evaluate(() => { document.querySelector('.tab-button[aria-controls="tab-skills"]').hidden = false; });

    // 雙指放大檢視時停用，水平平移還給瀏覽器。
    const touchActions = () => page.evaluate(() => [document.body, document.getElementById("gear-notes")].map(el => getComputedStyle(el).touchAction));
    assert.deepEqual(await touchActions(), ["pan-y pinch-zoom", "pan-y pinch-zoom"]);
    const zoom = await page.context().newCDPSession(page);
    await zoom.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await page.waitForFunction(() => document.documentElement.classList.contains("page-swipe-zoomed"));
    assert.deepEqual(await touchActions(), ["auto", "auto"], "a zoomed page pans freely");
    await touch.drag([160, 300], [40, 300], { steps: 4, stepMs: 0 });
    await page.waitForTimeout(200);
    assert.equal((await read(page)).tab, "equipment", "a zoomed page does not swipe");
    await zoom.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await page.waitForFunction(() => !document.documentElement.classList.contains("page-swipe-zoomed"));
    await zoom.detach();

    // 跑團模式：照看得到的分頁順序換頁，切換走 TabletopMode.setPanel；各頁捲動位置不同時，滑進來的頁面不蓋住分頁列。
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    await page.waitForTimeout(100);
    await page.evaluate(() => window.scrollTo(0, 150));
    await page.waitForTimeout(100);
    await touch.drag([80, y], [330, y], { stepMs: 30, hold: 150 });
    await settle(page);
    assert.deepEqual([(await read(page)).panel, (await read(page)).scrollY], ["overview", 0]);
    await touch.drag([330, y], [150, y], { release: false });
    await page.waitForFunction(() => document.querySelector(".page-swipe-side"));
    await page.waitForTimeout(60);
    state = await read(page);
    assert.deepEqual([state.panel, state.current.id, state.sides.map(side => side.id)], ["overview", "tabletop-panel-overview", ["tabletop-panel-skills"]]);
    assert(Math.abs(parseFloat(state.sides[0].clip.replace("inset(", "")) - 150) < 2, `the incoming panel is cut off below the tab bar: ${state.sides[0].clip}`);
    await touch.send("touchMove", [[60, y]]);
    await page.waitForTimeout(150);
    await touch.end();
    await settle(page);
    assert.deepEqual([(await read(page)).panel, (await read(page)).scrollY], ["skills", 150]);
    await page.evaluate(() => { TabletopMode.setPanel("overview"); window.scrollTo(0, 0); });
    const visiblePanels = await page.evaluate(() => [...document.querySelectorAll(".tabletop-primary-tabs [data-tabletop-tab]")].filter(tab => !tab.hidden).map(tab => tab.dataset.tabletopTab));
    const visited = ["overview"];
    for (let index = 1; index < visiblePanels.length; index++) {
      await touch.drag([330, 760], [80, 760], { stepMs: 30, hold: 150 });
      await settle(page);
      visited.push((await read(page)).panel);
    }
    assert.deepEqual(visited, visiblePanels, "tabletop swipes walk the visible tabs in order, from the blank area below a short panel too");
    await touch.drag([330, 760], [80, 760], { stepMs: 30, hold: 150 });
    await settle(page);
    assert.equal((await read(page)).panel, visiblePanels.at(-1), "the last panel has no next page");

    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    assert.equal(await page.evaluate(() => collectJsonExportText().text), exported, "swiping never changes character data");
    await touch.close();
  } finally { await page.close(); }

  // 角色能力視窗：內容區滑動換分頁（照按鈕順序、跳過隱藏的分頁），換頁回到頂端；點分頁按鈕也滑動。
  page = await open();
  try {
    await page.selectOption("#class", "sorcerer");
    // 視窗開著時匯出內容本來就與關著時不同（與滑動無關），所以在開視窗前取基準、關掉後比對。
    const exported = await page.evaluate(() => collectJsonExportText().text);
    await page.evaluate(() => openCharacterFeatures("class"));
    // 等視窗的開啟動畫跑完，量到的位置才是定位後的位置。
    await page.waitForFunction(() => document.getElementById("character-features-modal")?.dataset.entering === undefined);
    const feature = () => page.evaluate(() => {
      const body = document.querySelector("#character-features-modal .app-dialog__body");
      return {
        tab: document.querySelector('.character-features-tabs [aria-selected="true"]').dataset.featureTab,
        scrollTop: Math.round(body.scrollTop),
        bodyTop: body.getBoundingClientRect().top + parseFloat(getComputedStyle(body).paddingTop),
        activeTop: document.querySelector("#character-features [data-feature-panel]:not([hidden])").getBoundingClientRect().top,
        current: document.querySelector("#character-features .page-swipe-current")?.id || null,
        sides: [...document.querySelectorAll("#character-features .page-swipe-side")].map(side => ({ id: side.id, top: side.getBoundingClientRect().top })),
        clipped: body.classList.contains("page-swipe-clip"),
        overflowX: getComputedStyle(body).overflowX,
        scrollLeft: body.scrollLeft,
        touchAction: getComputedStyle(body).touchAction
      };
    });
    const body = await page.locator("#character-features-modal .app-dialog__body").boundingBox();
    const [right, left] = [body.x + body.width - 40, body.x + 40];
    // 起手點：兩端都落在一般文字上（不在橫向捲動的表格或按鈕上）的高度。
    const startY = () => page.evaluate(([x0, x1]) => {
      const surface = document.querySelector("#character-features-modal .app-dialog__body");
      const rect = surface.getBoundingClientRect();
      const plain = (x, y) => {
        for (let el = document.elementFromPoint(x, y); el && el !== surface; el = el.parentElement) {
          if (!el.closest("#character-features")) return false;
          if (el.matches("button, input, select, textarea, [data-page-swipe], [role=\"tablist\"], [role=\"toolbar\"], [role=\"group\"]")) return false;
          const style = getComputedStyle(el);
          if (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) return false;
        }
        return true;
      };
      // 內容短的頁籤（例如還沒選背景）視窗也會變矮，所以只留一點邊距。
      for (let y = rect.top + 12; y < rect.bottom - 12; y += 6) if (plain(x0, y) && plain(x1, y)) return y;
      return null;
    }, [right, left]);
    assert.equal((await feature()).touchAction, "pan-y pinch-zoom", "the dialog body leaves horizontal drags to the swipe");

    // 觸控點分頁按鈕：同一套滑動轉場（先測，之後的甩動會讓模擬器吞掉下一次點擊）。
    await log(page);
    await page.locator('.character-features-tabs [data-feature-tab="creation"]').tap();
    await settle(page);
    assert.equal((await feature()).tab, "creation");
    assert.deepEqual(await log(page), ["class-abilities-panel>class-creation-panel"], "a feature tab tap slides the old page out");

    // 捲到下面再滑：鄰頁畫在內容區頂端、不撐出橫向捲軸；放手過半頁才換，換頁後回到頂端。
    const touch = await openTouch(page);
    await touch.drag([body.x + body.width / 2, body.y + body.height - 80], [body.x + body.width / 2, body.y + 80], { hold: 150 });
    await page.waitForTimeout(300);
    assert((await feature()).scrollTop > 100, "vertical drags still scroll the dialog");
    let y = await startY();
    assert(y, "the creation page has plain text to start a swipe on");
    await touch.drag([right, y], [left, y], { release: false });
    await page.waitForFunction(() => document.querySelector("#character-features .page-swipe-side"), null, { timeout: 2000 })
      .catch(() => assert.fail("the next feature page peeks in"));
    let state = await feature();
    assert.deepEqual([state.tab, state.current, state.sides.map(side => side.id)], ["creation", "class-creation-panel", ["class-abilities-panel"]],
      "dragging draws the next page beside the current one without switching");
    assert(Math.abs(state.sides[0].top - state.bodyTop) < 1.5, `the incoming page starts at the top of the dialog: ${state.sides[0].top} vs ${state.bodyTop}`);
    assert.deepEqual([state.clipped, state.overflowX, state.scrollLeft], [true, "hidden", 0], "the dialog body never scrolls sideways while a page is drawn beside it");
    await page.waitForTimeout(150);
    await touch.end();
    await settle(page);
    state = await feature();
    assert.deepEqual([state.tab, state.scrollTop, state.clipped], ["class", 0, false], "the switch lands at the top");
    assert(Math.abs(state.activeTop - state.bodyTop) < 1.5, "the new page sits at the top of the dialog");

    // 超魔之後是背景：沒顯示的魔祈跳過；最後一頁往左沒有下一頁。
    const swipeTo = async (expected, label) => {
      y = await startY();
      assert(y, `${expected}: plain text to start on`);
      await touch.drag([right, y], [left, y], { stepMs: 30, hold: 150 });
      await settle(page);
      assert.equal((await feature()).tab, expected, label);
    };
    await swipeTo("metamagic", "swipes follow the feature tab order");
    await swipeTo("background", "hidden feature tabs are skipped");
    assert.equal(await page.evaluate(() => document.getElementById("metamagic-options-section").style.display), "block",
      "a page drawn beside the current one gets its own inline display back");
    await swipeTo("race", "the race tab follows background");
    await swipeTo("race", "the last feature tab has no next page");

    // 不換頁：標題列（分頁與快速選擇列在內容區外）、版本切換鈕、有選取文字時、上面疊了其他視窗時。
    const stays = async (label, gesture) => {
      const before = (await feature()).tab;
      await log(page);
      await gesture();
      await page.waitForTimeout(250);
      await settle(page);
      assert.equal((await feature()).tab, before, `${label} must not change the feature tab`);
      assert.deepEqual(await log(page), [], `${label} never starts a page drag`);
    };
    const tabsBox = await page.locator(".character-features-tabs").boundingBox();
    await stays("a swipe on the dialog header", () => touch.drag([right, tabsBox.y + tabsBox.height / 2], [left, tabsBox.y + tabsBox.height / 2], { steps: 4, stepMs: 0 }));
    await page.locator('.character-features-tabs [data-feature-tab="creation"]').click();
    const versionSwitch = await page.locator("#class-creation-panel .class-version-switch").boundingBox();
    assert(versionSwitch, "the class page shows the site/SRD switch");
    const switchY = versionSwitch.y + versionSwitch.height / 2;
    await stays("a swipe from the site/SRD switch", () => touch.drag([versionSwitch.x + versionSwitch.width / 2, switchY], [left, switchY], { steps: 4, stepMs: 0 }));
    await page.evaluate(() => window.getSelection().selectAllChildren(document.querySelector("#classCreationInfo p")));
    y = await startY();
    await stays("a swipe while text is selected", () => touch.drag([right, y], [left, y], { stepMs: 30, hold: 150 }));
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await page.evaluate(() => { AppDialog.showMessage({ title: "滑動測試", message: "上面疊了視窗時不換頁" }); });
    await stays("a swipe under a nested dialog", () => touch.drag([right, y], [left, y], { steps: 4, stepMs: 0 }));
    await page.keyboard.press("Escape");
    await swipeTo("class", "the dialog swipes again once the nested dialog closes");

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("character-features-modal"));
    await settle(page);
    assert.equal(await page.evaluate(() => document.querySelectorAll("[class*='page-swipe']").length), 0, "closing the dialog leaves no swipe state");
    assert.equal(await page.evaluate(() => collectJsonExportText().text), exported, "swiping feature tabs never changes character data");
    await touch.close();
  } finally { await page.close(); }

  // 減少動態效果：一樣能滑動換頁，但不跟手、不滑動。
  page = await open({ reducedMotion: "reduce" });
  try {
    const touch = await openTouch(page);
    await touch.drag([320, 500], [150, 500]);
    await page.waitForFunction(() => document.querySelector(".tab-content.active").id === "tab-skills");
    await touch.drag([320, 500], [280, 500], { stepMs: 30, hold: 150 });
    await page.waitForTimeout(100);
    assert.equal((await read(page)).tab, "skills", "a short drag stays under reduced motion too");
    assert.deepEqual(await log(page), [], "reduced motion never draws a sliding page");
    assert.equal(await page.evaluate(() => document.querySelectorAll("[class*='page-swipe']").length), 0);
    await touch.close();
  } finally { await page.close(); }

  // 分享模式也能換頁（鎖定的欄位上也能起手）。
  page = await newUiPage(browser, mobile);
  let shareHash;
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.TabletopMode && window.Spellbook);
    shareHash = await page.evaluate(() => encodeStateToHash({ class: "fighter", level: "3", race: "human", str: "15", __shareStateVersion: 1 }));
  } finally { await page.close(); }
  page = await open({}, url + shareHash);
  try {
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    const touch = await openTouch(page);
    await page.evaluate(() => document.getElementById("str").scrollIntoView({ block: "center" }));
    await page.waitForTimeout(200);
    const box = await page.locator("#str").boundingBox();
    assert.equal(await page.evaluate(() => document.getElementById("str").closest("[inert]") !== null || document.getElementById("str").readOnly), true, "the swipe starts on a locked field");
    await touch.drag([box.x + box.width / 2, box.y + box.height / 2], [box.x + box.width / 2 - 66, box.y + box.height / 2], { steps: 3, stepMs: 0 });
    await settle(page);
    assert.equal((await read(page)).tab, "skills", "share mode pages can be swiped");
    await touch.close();
  } finally { await page.close(); }

  // 桌機滑鼠拖曳不換頁。
  page = await newUiPage(browser, { viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await page.mouse.move(700, 500);
    await page.mouse.down();
    await page.mouse.move(300, 500, { steps: 6 });
    const dragging = await page.evaluate(() => document.querySelectorAll("[class*='page-swipe']").length);
    await page.mouse.up();
    assert.deepEqual([dragging, await page.evaluate(() => document.querySelector(".tab-content.active").id)], [0, "tab-basic"], "mouse drags never swipe pages");
  } finally { await page.close(); }

  console.log("Page swipe: finger tracking, cancel, flick, tab order, scroll memory, edge resistance, catch, exclusions, zoom, tabletop, character features dialog, reduced motion, share mode, mouse and tab taps passed.");
}

// Share methods are whole choice cards; short URLs fail visibly and never retry.
async function verifyShareDialog(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.locator("#legal-ack-btn").click();
    await page.evaluate(() => { window.copiedShareUrls = []; navigator.clipboard.writeText = async value => { copiedShareUrls.push(value); }; });
    const dialog = page.getByRole("dialog", { name: "分享角色卡", exact: true });
    const cards = dialog.locator("button.share-dialog__option");
    const open = async () => { await page.evaluate(() => { copyShareUrl(); }); await dialog.waitFor(); };
    await open();
    assert.equal(await dialog.getByText("無法分享跑團模式").count(), 0, "tabletop data is shared now, so the old warning is gone");
    assert.deepEqual(await dialog.locator(".app-dialog__actions button").allInnerTexts(), ["取消"]);
    assert.equal(await cards.count(), 2);
    assert.equal(await cards.first().isDisabled(), true, "local origin disables short URL");
    assert.match(await cards.first().innerText(), /短網址僅能在正式網站使用/);
    assert.equal(await cards.last().evaluate(node => document.activeElement === node), true);
    assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, "share cards fit 390px");
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await page.evaluate(() => {
      window.getShortShareUnavailableReason = () => "";
      window.shortShareCalls = 0;
      window.createShortShareUrl = async () => { shortShareCalls += 1; throw new Error("offline"); };
    });
    await open();
    await cards.first().focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await cards.last().evaluate(node => document.activeElement === node), true);
    await cards.first().click();
    await dialog.getByText("短網址建立失敗，請稍後再試，或改用完整資料網址。", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => shortShareCalls), 1, "failed short URL is not retried");
    assert.equal(await cards.last().isDisabled(), false);
    assert.equal(await page.evaluate(() => copiedShareUrls.length), 0, "failure never copies the long URL");
    assert.match(await cards.last().innerText(), /網址可能長達數千字元/);

    // The second step copies only on request, so choosing a link leaves the clipboard alone.
    const link = page.getByRole("dialog", { name: "分享連結", exact: true });
    const linkInput = link.getByRole("textbox", { name: "分享連結", exact: true });
    const copyLink = link.getByRole("button", { name: "複製連結", exact: true });
    const toasts = page.locator(".app-toast");
    await cards.last().click();
    await dialog.waitFor({ state: "detached" });
    await link.waitFor();
    const fullUrl = await linkInput.inputValue();
    assert.match(fullUrl, /#s2?=/);
    assert.equal(await page.evaluate(() => copiedShareUrls.length), 0, "opening the link dialog copies nothing");
    assert.equal(await link.locator(".share-link__qr").count(), 0, "full data URLs have no QR code");
    assert.equal(await link.getByText("網址可能長達數千字元", { exact: true }).count(), 1);
    assert.equal(await link.locator(".app-dialog__actions").count(), 0, "copy sits under the input, with no footer");
    assert.ok((await link.locator(".app-dialog__header h2").boundingBox()).width <= 1, "the title only names the dialog");
    assert.equal(await copyLink.evaluate(node => document.activeElement === node), true);
    assert.ok((await linkInput.boundingBox()).height <= 60, "the input stays one line tall");
    assert.equal(await link.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, "link dialog fits 390px");
    assert.equal(Math.round((await link.boundingBox()).width), 390, "phones get the full-width bottom sheet");
    await copyLink.click();
    assert.deepEqual(await page.evaluate(() => copiedShareUrls), [fullUrl]);
    await toasts.getByText("連結已複製。", { exact: true }).first().waitFor();
    assert.equal(await copyLink.innerText(), "複製連結", "the button text does not change after copying");
    assert.equal(await link.isVisible(), true, "copying keeps the dialog open");

    await page.evaluate(() => {
      window.grantedClipboardWrite = navigator.clipboard.writeText;
      navigator.clipboard.writeText = async () => { throw new Error("denied"); };
    });
    await copyLink.click();
    await toasts.getByText("瀏覽器未允許自動複製，已選取連結，請手動複製。", { exact: true }).first().waitFor();
    assert.deepEqual(await linkInput.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 0, fullUrl.length], "a denied copy selects the link");
    await page.evaluate(() => { navigator.clipboard.writeText = window.grantedClipboardWrite; });
    await link.getByRole("button", { name: "關閉訊息", exact: true }).click();
    await link.waitFor({ state: "detached" });

    await page.evaluate(() => { showShareLinkDialog(`https://twd20.com/#s2=${"A".repeat(4100)}`); });
    await link.getByText("網址長度為 4122，部分瀏覽器可能無法完整讀取。建議改用「匯入 JSON／匯出 JSON」保存與還原。", { exact: true }).waitFor();
    assert.equal(await link.getByText("網址可能長達數千字元", { exact: true }).count(), 0, "the measured warning replaces the general note");
    assert.equal(await linkInput.evaluate(node => node.scrollWidth > node.clientWidth), true, "the rest of a long URL stays out of view");
    assert.equal(await link.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, "a long URL never widens the dialog");
    await page.keyboard.press("Escape");
    await link.waitFor({ state: "detached" });

    await page.evaluate(() => {
      window.createShortShareUrl = (hash, signal) => new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => { window.shortShareAborted = true; reject(new Error("aborted")); });
      });
    });
    await open();
    await cards.first().click();
    assert.equal(await cards.first().getAttribute("aria-busy"), "true");
    assert.equal(await cards.last().isDisabled(), true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => window.shortShareAborted), true, "closing cancels the pending request");
    const shortUrl = "https://twd20.com/s/Abc1234";
    await page.evaluate(value => { window.createShortShareUrl = async () => value; }, shortUrl);
    const qrArea = link.locator(".share-link__qr");

    // A QR library that fails to load only costs the QR code.
    await page.route("**/qrcode-generator.js*", route => route.abort());
    await open();
    await cards.first().click();
    await link.waitFor();
    await qrArea.getByText("QR Code 無法產生，請複製連結傳送。", { exact: true }).waitFor();
    await copyLink.click();
    assert.equal(await page.evaluate(() => copiedShareUrls.at(-1)), shortUrl, "copy works without the QR code");
    await page.keyboard.press("Escape");
    await link.waitFor({ state: "detached" });
    await page.unroute("**/qrcode-generator.js*");

    const copiesBefore = await page.evaluate(() => copiedShareUrls.length);
    await open();
    await cards.first().click();
    await link.waitFor();
    await qrArea.locator("svg").waitFor();
    assert.equal(await qrArea.locator("svg").getAttribute("viewBox"), "0 0 37 37", "a short URL is 29 modules plus the quiet zone");
    assert.deepEqual(await qrArea.evaluate(node => [getComputedStyle(node).backgroundColor, getComputedStyle(node.querySelector("path")).fill]), ["rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
    assert.equal(Math.round((await qrArea.boundingBox()).width), 222);
    assert.equal(await link.getByText("有效期限 90 天", { exact: true }).count(), 1);
    assert.equal(await linkInput.inputValue(), shortUrl);
    assert.equal(await page.evaluate(() => copiedShareUrls.length), copiesBefore, "opening the link dialog copies nothing");
    assert.equal(await link.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, "short link dialog fits 390px");
    await copyLink.click();
    assert.equal(await page.evaluate(() => copiedShareUrls.at(-1)), shortUrl);
    await page.keyboard.press("Escape");
    await link.waitFor({ state: "detached" });
    console.log("Share dialog: choice cards, unavailable reason, failure without retry, cancel, link step, QR code and copy passed.");
  } finally { await page.close(); }
}

async function verifyToasts(browser) {
  const desktop = await newUiPage(browser, { viewport: { width: 1280, height: 800 } });
  const errors = [];
  desktop.on("pageerror", error => errors.push(String(error)));
  await prepareToastFixture(desktop);
  await verifyToastPointerIsolation(desktop, false);
  await verifyDialogBackgroundOwnership(desktop);
  await verifyDialogOpenMotion(desktop);
  await desktop.evaluate(() => {
    AppDialog.notify("第一則", { duration: 10000 });
    AppDialog.notify("第二則", { duration: 10000, variant: "dice-roll" });
    AppDialog.notify("第三則", { duration: 10000 });
  });
  await desktop.waitForTimeout(250);
  assert.deepEqual(await toastMessages(desktop), ["第一則", "第二則", "第三則"]);
  await assertStackOrder(desktop);
  assert.equal(await desktop.locator("#app-toast").evaluate(stack => {
    const rect = stack.getBoundingClientRect();
    return rect.top > window.innerHeight / 2 && rect.bottom > window.innerHeight - 20;
  }), true, "Toast stack should open at the bottom of the viewport");
  assert.equal(await desktop.locator(".app-toast button").count(), 0, "Toasts have no close button");
  assert.equal(await desktop.locator('.app-toast[data-variant="dice-roll"]').count(), 1);
  assert.equal(await desktop.locator(".app-toast").evaluateAll(toasts =>
    toasts[1].getBoundingClientRect().left < toasts[2].getBoundingClientRect().left
  ), true, "Dice roll toast should keep its left alignment");
  await desktop.evaluate(() => AppDialog.notify("第四則", { duration: 10000 }));
  await desktop.waitForTimeout(250);
  assert.deepEqual(await toastMessages(desktop), ["第二則", "第三則", "第四則"]);
  await assertStackOrder(desktop);
  await dragToast(desktop, 1, -160);
  await desktop.waitForFunction(() => document.querySelectorAll("#app-toast .app-toast").length === 2);
  assert.equal(await desktop.locator(".app-toast").last().evaluate(toast =>
    toast.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => frame.translate))
  ), true, "Remaining toast should animate into the empty space");
  await desktop.waitForTimeout(250);
  assert.deepEqual(await toastMessages(desktop), ["第二則", "第四則"]);
  await assertStackOrder(desktop);
  await dragToast(desktop, 0, 56);
  await desktop.waitForTimeout(250);
  assert.deepEqual(await toastMessages(desktop), ["第二則", "第四則"], "A quick short mouse drag still keeps the toast");
  assert.deepEqual(errors, []);
  await desktop.close();

  const mobile = await newUiPage(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
  mobile.on("pageerror", error => errors.push(String(error)));
  await prepareToastFixture(mobile);
  await verifyToastPointerIsolation(mobile, true);
  await verifyToastHold(mobile);
  await mobile.evaluate(() => {
    AppDialog.notify("甲", { duration: 10000 });
    AppDialog.notify("乙", { duration: 10000 });
    AppDialog.notify("丙", { duration: 10000 });
  });
  await mobile.waitForTimeout(250);
  await swipeToast(mobile, 1, 1, 160);
  await mobile.waitForFunction(() => document.querySelectorAll("#app-toast .app-toast").length === 2);
  assert.equal(await mobile.locator(".app-toast").last().evaluate(toast =>
    toast.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => frame.translate))
  ), true, "Toast above a swiped item should slide down");
  await mobile.waitForTimeout(250);
  assert.deepEqual(await toastMessages(mobile), ["甲", "丙"]);
  await assertStackOrder(mobile);
  await swipeToast(mobile, 0, -1, 160);
  await mobile.waitForFunction(() => document.querySelectorAll("#app-toast .app-toast").length === 1);
  assert.deepEqual(await toastMessages(mobile), ["丙"]);
  await swipeToast(mobile, 0, 1, 30);
  assert.deepEqual(await toastMessages(mobile), ["丙"], "Short swipe must keep the toast");
  // 甩動：距離短但夠快就滑除；同樣距離慢慢拖、或拖遠後甩回來則保留。
  await mobile.evaluate(() => AppDialog.notify("甩動", { duration: 10000 }));
  await mobile.waitForTimeout(250);
  const touch = await openTouch(mobile);
  const flickBox = await mobile.locator("#app-toast .app-toast").nth(1).boundingBox();
  const [flickX, flickY] = [flickBox.x + 40, flickBox.y + flickBox.height / 2];
  await touch.drag([flickX, flickY], [flickX + 56, flickY], { steps: 7, stepMs: 50 });
  await mobile.waitForTimeout(250);
  assert.deepEqual(await toastMessages(mobile), ["丙", "甩動"], "A slow short drag keeps the toast");
  await touch.drag([flickX, flickY], [flickX + 220, flickY], { steps: 4, stepMs: 30, release: false });
  for (const back of [190, 160, 130, 100]) { await mobile.waitForTimeout(25); await touch.send("touchMove", [[flickX + back, flickY]]); }
  await touch.end();
  await mobile.waitForTimeout(250);
  assert.deepEqual(await toastMessages(mobile), ["丙", "甩動"], "Flicking back keeps the toast");
  await touch.drag([flickX, flickY], [flickX + 56, flickY], { steps: 2, stepMs: 0 });
  await mobile.waitForFunction(() => document.querySelectorAll("#app-toast .app-toast").length === 1);
  assert.deepEqual(await toastMessages(mobile), ["丙"], "A quick short flick dismisses the toast");
  await touch.close();
  await mobile.evaluate(() => AppDialog.notify("短暫", { duration: 80 }));
  await mobile.getByText("短暫").waitFor({ state: "visible" });
  await mobile.waitForFunction(() => !Array.from(document.querySelectorAll(".app-toast__message")).some(el => el.textContent === "短暫"));
  assert.deepEqual(await toastMessages(mobile), ["丙"], "Each toast keeps its own timeout");
  assert.deepEqual(errors, []);
  await mobile.close();

  const reduced = await newUiPage(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  await prepareToastFixture(reduced);
  await reduced.evaluate(() => {
    AppDialog.notify("低動態一", { duration: 10000 });
    AppDialog.notify("低動態二", { duration: 10000 });
  });
  await swipeToast(reduced, 0, 1, 160);
  assert.deepEqual(await toastMessages(reduced), ["低動態二"]);
  assert.equal(await reduced.evaluate(() => {
    void AppDialog.showContent({ title: "低動態視窗" });
    const entering = document.querySelector(".app-dialog").dataset.entering;
    document.querySelector(".app-dialog__close").click();
    return entering;
  }), undefined, "reduced motion opens dialogs without the open motion");
  await reduced.close();

  console.log("AppDialog toast stack, timeout, mouse drag, hold timeout, and touch swipes passed.");
}

async function verifyToastPointerIsolation(page, touch) {
  // Exercise the important order: existing toast, then background-inert dialog.
  await page.evaluate(() => {
    AppDialog.notify("隔離測試", { duration: 10000 });
    window.toastPageEvents = 0;
    window.toastUnderlyingClicks = 0;
    window.toastPageListener = () => { window.toastPageEvents++; };
    for (const type of ["pointerdown", "pointerup", "click"]) {
      document.addEventListener(type, window.toastPageListener);
    }
    AppDialog.showContent({ title: "Toast 隔離測試", allowNested: true });
    const button = document.createElement("button");
    button.id = "toast-underlying-button";
    button.textContent = "下方操作";
    button.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:12800";
    button.addEventListener("click", () => { window.toastUnderlyingClicks++; });
    document.body.append(button);
  });
  const message = page.locator(".app-toast__message").last();
  assert.equal(await message.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return !el.closest("[inert]") && el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }), true, "Toast must remain above the overlay and accept pointer input");
  if (touch) await message.tap();
  else await message.click();
  assert.deepEqual(await page.evaluate(() => [window.toastPageEvents, window.toastUnderlyingClicks]), [0, 0]);
  await page.evaluate(() => { void AppDialog.showContent({ title: "巢狀測試" }); });
  assert.equal(await page.locator("#app-toast").evaluate(el => el.inert), false, "Nested dialogs must not disable existing toasts");
  await page.evaluate(() => AppDialog.notify("視窗內提示", { duration: 10000 }));
  if (touch) await swipeToast(page, 1, 1, 160);
  else await dragToast(page, 1, 160);
  await page.waitForFunction(() => document.querySelectorAll(".app-toast").length === 1);
  assert.equal((await toastMessages(page)).includes("視窗內提示"), false);
  assert.deepEqual(await page.evaluate(() => [window.toastPageEvents, window.toastUnderlyingClicks]), [0, 0], "Closing a toast must not activate page actions");
  await page.evaluate(() => {
    for (const type of ["pointerdown", "pointerup", "click"]) {
      document.removeEventListener(type, window.toastPageListener);
    }
    document.getElementById("toast-underlying-button").remove();
  });
  await page.locator(".app-dialog__close").last().click();
  await page.locator(".app-dialog__close").last().click();
  assert.equal(await page.locator("#app-toast").evaluate(el => el.inert), false);
  if (touch) await swipeToast(page, 0, -1, 160);
  else await dragToast(page, 0, -160);
  await page.waitForFunction(() => !document.querySelector(".app-toast"));
}

// Only a dialog opened onto a page with no dialog animates: zoom on desktop, slide up on phones.
async function verifyDialogOpenMotion(page) {
  const entering = () => page.evaluate(() => Array.from(document.querySelectorAll(".app-dialog"), el => el.dataset.entering === "true"));
  const surfaceAnimation = () => page.locator(".app-dialog__surface").first().evaluate(el => getComputedStyle(el).animationName);
  const settled = () => page.waitForFunction(() => !document.querySelector(".app-dialog[data-entering]"), null, { timeout: 2000 });

  await page.evaluate(() => { void AppDialog.showContent({ title: "第一層", allowNested: true }); });
  assert.deepEqual(await entering(), [true], "the first dialog plays the open motion");
  assert.equal(await surfaceAnimation(), "app-dialog-zoom-in", "desktop dialogs grow into place");
  await page.evaluate(() => { void AppDialog.showContent({ title: "巢狀" }); });
  assert.deepEqual(await entering(), [true, false], "a nested dialog appears at once");
  await settled();
  await page.locator(".app-dialog__close").last().click();
  await page.locator(".app-dialog__close").click();

  // A text field gets focus only after the motion, so the phone keyboard does not rise with it.
  assert.equal(await page.evaluate(() => {
    void AppDialog.showContent({
      title: "輸入", initialFocus: "content",
      renderContent(body) { const input = document.createElement("input"); input.id = "dialog-motion-input"; body.append(input); }
    });
    return document.activeElement?.id;
  }) === "dialog-motion-input", false, "the text field waits for the open motion");
  await settled();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "dialog-motion-input", "the text field is focused after the motion");
  await page.locator(".app-dialog__close").click();

  // A dialog that replaces an open one appears at once, so the backdrop does not flash.
  await page.evaluate(() => { void AppDialog.showContent({ title: "前一步" }); });
  await settled();
  await page.evaluate(() => { void AppDialog.showContent({ title: "下一步" }); });
  assert.deepEqual(await entering(), [false], "a replacing dialog appears at once");
  await page.locator(".app-dialog__close").click();

  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { void AppDialog.showContent({ title: "手機" }); });
  assert.equal(await surfaceAnimation(), "app-dialog-slide-up", "phone dialogs slide up from the bottom");
  await settled();
  await page.locator(".app-dialog__close").click();
  await page.setViewportSize(viewport);
}

async function verifyDialogBackgroundOwnership(page) {
  const inertState = () => page.evaluate(() => ["page", "locked"].map(id => document.getElementById(id).inert));
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", '<main id="page"></main><section id="locked"></section>');
    document.getElementById("locked").inert = true;
  });
  // Another lock released while the dialog is open must stay released.
  await page.evaluate(() => {
    void AppDialog.showContent({ title: "外部鎖定" });
    document.getElementById("locked").inert = false;
  });
  assert.deepEqual(await inertState(), [true, false]);
  await page.locator(".app-dialog__close").click();
  assert.deepEqual(await inertState(), [false, false], "closing a dialog must not restore a lock released by its owner");

  // A dialog opened under another lock, then replaced, must not lock the page again.
  await page.evaluate(() => {
    document.getElementById("page").inert = true;
    void AppDialog.showContent({ title: "被取代" });
    document.getElementById("page").inert = false;
    void AppDialog.showContent({ title: "取代者" });
  });
  assert.deepEqual(await inertState(), [true, true]);
  await page.locator(".app-dialog__close").click();
  assert.deepEqual(await inertState(), [false, false], "a replaced dialog must not restore an outdated lock");

  // Nested dialogs release the page only when the parent closes.
  await page.evaluate(() => {
    void AppDialog.showContent({ title: "父視窗", allowNested: true });
    void AppDialog.showContent({ title: "子視窗" });
  });
  assert.equal(await page.locator(".app-dialog").first().evaluate(el => el.inert), true);
  await page.locator(".app-dialog__close").last().click();
  assert.deepEqual([await page.locator(".app-dialog").evaluate(el => el.inert), ...await inertState()], [false, true, true]);
  await page.locator(".app-dialog__close").click();
  assert.deepEqual(await inertState(), [false, false]);
  await page.evaluate(() => document.querySelectorAll("#page, #locked").forEach(el => el.remove()));
}

async function verifyToastHold(page) {
  const selector = ".app-toast__message";
  await page.evaluate(() => AppDialog.notify("按住保留", { duration: 800 }));
  const box = await page.locator(selector).boundingBox();
  assert(box);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    await page.waitForTimeout(1000);
    assert.deepEqual(await toastMessages(page), ["按住保留"], "Holding any part of the toast must pause its timeout");
    // Cancellation must resume the remaining timer.
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await page.waitForTimeout(100);
    assert.deepEqual(await toastMessages(page), ["按住保留"], "Release must resume the remaining time, not expire immediately");
    await page.waitForFunction(() => !document.querySelector(".app-toast"));
  } finally { await cdp.detach(); }
}

async function verifyFeatureChoiceDisclosures(browser, url) {
  for (const width of [1280, 390]) {
    const page = await newUiPage(browser, { viewport: { width, height: 900 }, reducedMotion: "reduce" });
    try {
      await page.goto(url);
      await page.locator("#legal-close-btn").click();
      for (const [cls, level, tab, disclosureId, outputId, summaryId, inputSelector] of [
        ["sorcerer", "2", "超魔", "metamagic-options-disclosure", "metamagicOptions", "metamagic-summary", "input[data-metamagic-name]"],
        ["warlock", "1", "魔祈", "invocation-options-disclosure", "eldritch-invocations-output", "warlock-invocation-summary", 'input[data-invocation-name="魔能意志"]']
      ]) {
        await page.locator("#class").selectOption(cls);
        await page.locator("#level").selectOption(level);
        await page.locator('[data-character-features-tab="class"]').click();
        await page.getByRole("tab", { name: tab, exact: true }).click();
        const source = await page.evaluate(() => JSON.stringify(classFeatures));
        const details = page.locator("#" + disclosureId);
        const summary = details.locator(":scope > summary");
        const input = page.locator("#" + outputId).locator(inputSelector).first();
        assert.equal(await details.evaluate(el => el.open), true, "options start expanded");
        await input.check();
        const inputId = await input.getAttribute("id");
        const selectedText = await page.locator("#" + summaryId).innerText();
        const state = await page.evaluate(() => collectStateObject());
        const share = await page.evaluate(() => collectShareState());
        await summary.focus();
        await page.keyboard.press("Space");
        await page.waitForFunction(id => !document.getElementById(id).open, disclosureId);
        assert.equal(await input.isVisible(), false, "closed disclosure hides checkbox list");
        assert.equal(await page.locator("#" + summaryId).isVisible(), true, "chosen content remains visible");
        assert.equal(await page.locator("#" + summaryId).innerText(), selectedText);
        assert.deepEqual(await page.evaluate(() => collectStateObject()), state, "collapse preserves character state");
        assert.deepEqual(await page.evaluate(() => collectShareState()), share, "collapse stays outside share data");
        assert.equal(await page.evaluate(() => JSON.stringify(classFeatures)), source, "disclosures never mutate rule text");
        await page.keyboard.press("Escape");
        await page.locator("#level").selectOption("3");
        assert.equal(await details.evaluate(el => el.open), false, "option rerender preserves collapse");
        await page.waitForFunction(id => JSON.parse(dndStorage.getItem("dndchar_autosave_v1") || "{}")[id] === true, inputId, { timeout: 15000 });
        await page.reload();
        await page.locator("#legal-close-btn").click();
        assert.equal(await details.evaluate(el => el.open), false, "collapse survives reload");
        assert.equal(await page.locator("#" + inputId).isChecked(), true, "selected options survive reload");
        await page.locator('[data-character-features-tab="class"]').click();
        await page.getByRole("tab", { name: tab, exact: true }).click();
        await summary.click();
        assert.equal(await details.evaluate(el => el.open), true);
        await page.locator("#" + inputId).uncheck();
        assert.equal((await page.locator("#" + summaryId).innerText()).includes("尚未勾選"), true);
        await summary.click();
        await page.keyboard.press("Escape");
      }
      await Promise.all([page.waitForNavigation(), page.evaluate(() => clearAppStateAndReload())]);
      for (const id of ["metamagic-options-disclosure", "invocation-options-disclosure"]) {
        assert.equal(await page.locator("#" + id).evaluate(el => el.open), true, "clear restores expanded defaults");
      }
    } finally { await page.close(); }
  }
  console.log("Feature choice disclosures: keyboard, chosen summaries, rerender, reload, clear and desktop/mobile passed.");
}

async function verifyCustomBackground(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await page.locator("#class").selectOption("fighter");
    await page.locator("#level").selectOption("1");
    await page.locator("#con").fill("10");
    await page.locator("#background").selectOption("soldier");
    await page.locator('[data-character-features-tab="background"]').click();
    assert.equal(await page.locator("#background-features-section").isVisible(), true, "background heading has a working delegated event binding");
    await page.keyboard.press("Escape");
    const original = await page.evaluate(() => collectStateObject());
    const dialog = page.locator('.app-dialog[data-variant="custom-background"]');
    const editButton = page.locator("#custom-background-edit");
    assert.equal(await editButton.isVisible(), false);
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "自訂");
    await page.locator("#background").selectOption("custom");
    await dialog.waitFor();
    assert.equal(await page.inputValue("#background"), "soldier", "background switch is atomic");
    assert.deepEqual(await page.evaluate(() => collectStateObject()), original, "draft fields stay outside character state");
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(() => collectStateObject()), original, "cancelled creation preserves the original choices");
    await page.locator("#background").selectOption("custom");
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    assert.match(await dialog.locator("#custom-background-error").textContent(), /請填寫/);
    assert.equal(await page.evaluate(() => document.activeElement.id), "custom-background-name");
    await page.locator("#custom-background-name").fill("自訂冒險");
    assert.equal(await page.locator("#custom-background-name").getAttribute("maxlength"), "4");
    assert.equal(await page.locator("#custom-background-equipment-a").getAttribute("maxlength"), "100");
    assert.equal(await page.locator("#custom-background-description").getAttribute("maxlength"), "500");
    assert.match(await dialog.textContent(), /填妥名稱、選項、裝備\(A\)的內容之後才能存檔/);
    const equipmentA = '<img src=x onerror="window.customEquipmentInjected=true">\n長棍、旅行者服裝、剩餘金幣';
    await page.locator("#custom-background-equipment-a").fill(equipmentA);
    for (const [id, value] of Object.entries({
      "ability-0": "力量", "ability-1": "力量", "ability-2": "體質",
      feat: "強韌體魄", "skill-0": "運動", "skill-1": "隱匿", tool: "里拉琴"
    })) await page.locator(`#custom-background-${id}`).selectOption(value);
    assert.equal(await page.locator("#custom-background-tool option").count(), await page.evaluate(() => ToolProficiencyCatalog.allTools.length + 1));
    assert.equal(await page.locator("#custom-background-feat option").count(), await page.evaluate(() => Object.values(getAllFeatRules()).filter(rule => rule.type === "origin").length + 1));
    assert.equal(await page.locator(".custom-background-field-group").evaluateAll(groups => groups.every(group => {
      const boxes = Array.from(group.querySelectorAll("select"), el => el.getBoundingClientRect());
      return boxes.every(box => Math.abs(box.top - boxes[0].top) < 1);
    })), true, "desktop abilities and skills each share a row");
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), "custom-background-ability-1", "duplicate ability focuses the correction");
    await page.locator("#custom-background-ability-1").selectOption("敏捷");
    await page.locator("#custom-background-skill-1").selectOption("運動");
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), "custom-background-skill-1");
    await page.locator("#custom-background-skill-1").selectOption("隱匿");
    await page.locator("#custom-background-equipment-a").fill("   ");
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), "custom-background-equipment-a", "equipment A is required");
    for (const [id, length] of [["equipment-a", 101], ["description", 501], ["name", 5]]) {
      await page.locator("#custom-background-equipment-a").fill(equipmentA);
      await page.locator(`#custom-background-${id}`).evaluate((input, length) => { input.value = "字".repeat(length); }, length);
      await dialog.getByRole("button", { name: "儲存背景" }).click();
      assert.equal(await page.evaluate(() => document.activeElement.id), `custom-background-${id}`, "overlong fields are rejected even if maxlength is bypassed");
      assert.equal(await page.locator(`#custom-background-${id}`).getAttribute("aria-invalid"), "true");
      assert.deepEqual(await page.evaluate(() => collectStateObject()), original, "invalid drafts do not change the character");
      await page.locator(`#custom-background-${id}`).fill(id === "name" ? "自訂冒險" : "");
    }
    await page.locator("#custom-background-equipment-a").fill(equipmentA);
    const description = '<img src=x onerror="window.customBackgroundInjected=true">\n我的背景描述';
    await page.locator("#custom-background-description").fill(description);
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    await dialog.waitFor({ state: "detached" });
    const state = await page.evaluate(() => collectStateObject());
    assert.deepEqual(state.__customBackground, {
      名稱: "自訂冒險", 擴充: true, 屬性: "力量,敏捷,體質", 專長: "強韌體魄",
      技能熟練: "運動,隱匿", 工具熟練: "里拉琴", 裝備: "A、B 二擇一", 裝備A: equipmentA, 裝備B: "50 金幣", 描述: description
    });
    assert.equal(state.background, "custom");
    assert.equal(await page.locator('#background option[value="custom"]').count(), 1);
    assert.equal(await page.locator('#point-buy-background option[value="custom"]').count(), 0);
    assert.equal(await editButton.isVisible(), true);
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "自訂冒險");
    assert.match(await page.locator("#backgroundFeatures").textContent(), /背景：自訂冒險(?!\()/u, "the custom background shows only its name (規劃 21.24)");
    assert.equal(await page.locator('#background option[value="custom"]').evaluate(option => option.parentElement.label), "自創背景", "the custom background sits in the last 自創背景 group");
    assert.deepEqual(await page.evaluate(() => [formatContentSourceName("自訂冒險", "custom"), formatContentSourceName("耕者", "extended"), getContentSourceNotice("custom"), getContentSourceLabel("custom")]),
      ["自訂冒險", "耕者(擴充)", "", "自創"], "only built-in extended content keeps the 擴充 tag and notice; player-written content is labelled 自創 only in menus' groups, share pages and the overview");
    assert.match(await page.locator("#backgroundFeatures").textContent(), /屬性：力量、敏捷、體質.*技能熟練：運動、隱匿/, "custom background lists use 、 while the saved format keeps commas");
    assert.equal(await page.locator('[data-feature-title="background"]').textContent(), "自訂冒險自訂背景", "custom background title uses its name and a fixed subtitle");
    assert.equal(await page.locator(".custom-background-equipment").textContent(), `裝備：A、B 二擇一(A) ${equipmentA}(B) 50 金幣`);
    assert.equal(await page.locator("#background").evaluate(select => {
      const edit = document.getElementById("custom-background-edit").getBoundingClientRect();
      const bg = select.getBoundingClientRect(), race = document.getElementById("race").getBoundingClientRect();
      return bg.right <= edit.left && edit.right <= race.left;
    }), true, "desktop edit button sits between background and race");
    assert.equal(await page.inputValue("#derived-feat-background"), "強韌體魄", "custom feat follows the existing fixed background source");
    assert.equal(await page.locator("#derived-feat-background").isDisabled(), true);
    assert.equal(await page.evaluate(() => hasSelectedFeat("強韌體魄")), true, "custom feat is active in the existing calculations");
    assert.equal(await page.inputValue("#hp-display"), "12", "background Tough adds the existing level-based HP bonus");
    assert.equal(await page.inputValue("#tool-proficiency-0"), "里拉琴", "custom tool follows the existing fixed background row");
    assert.equal(await page.locator("#tool-proficiency-0").isDisabled(), true);
    assert.equal(await page.locator("#backgroundFeatures img").count(), 0, "description is escaped text");
    assert.equal(await page.evaluate(() => window.customBackgroundInjected), undefined);
    assert.equal(await page.evaluate(() => window.customEquipmentInjected), undefined);
    assert.equal(await page.locator(".custom-background-description").textContent(), description);
    const reopen = async () => { await editButton.click(); await dialog.waitFor(); };
    await reopen();
    assert.equal(await page.inputValue("#custom-background-feat"), "強韌體魄");
    assert.equal(await page.inputValue("#custom-background-equipment-a"), equipmentA);
    await page.locator("#custom-background-name").fill("取消修改");
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(() => CustomBackground.getState()), state.__customBackground);
    assert.equal(await page.evaluate(() => document.activeElement.id), "custom-background-edit");
    assert.equal(await page.inputValue("#background"), "custom");
    await page.locator("#background").selectOption("sage");
    assert.equal(await editButton.isVisible(), false);
    assert.equal(await page.inputValue("#tool-proficiency-0"), "書法工具");
    await page.locator("#background").selectOption("custom");
    assert.equal(await dialog.count(), 0, "selecting a saved custom background does not open the editor");
    await reopen();
    assert.equal(await page.inputValue("#custom-background-name"), "自訂冒險", "one saved definition survives switching backgrounds");
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await page.inputValue("#background"), "custom");
    assert.equal(await page.inputValue("#tool-proficiency-0"), "里拉琴", "cancel preserves existing background rules");
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    const pdf = await page.evaluate(() => {
      const current = collectStateObject();
      return { actual: buildPdfFieldPayload(current), withoutCustom: buildPdfFieldPayload({ ...current, __customBackground: undefined }) };
    });
    assert.equal(pdf.actual.Background2, "自訂冒險");
    delete pdf.actual.Background2;
    delete pdf.withoutCustom.Background2;
    assert.deepEqual(pdf.actual, pdf.withoutCustom, "PDF adds only the custom name");
    await page.evaluate(() => saveAllFields());
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    assert.equal(await dialog.count(), 0, "restoration never opens the editor");
    assert.equal(await page.inputValue("#background"), "custom");
    assert.equal(await editButton.isVisible(), true);
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "自訂冒險");
    assert.deepEqual(await page.evaluate(() => CustomBackground.getState()), state.__customBackground, "autosave restoration");
    assert.equal(await page.inputValue("#derived-feat-background"), "強韌體魄");
    assert.equal(await page.inputValue("#tool-proficiency-0"), "里拉琴");
    await page.evaluate(() => applyStateObject(JSON.parse(JSON.stringify(collectStateObject()))));
    assert.deepEqual(await page.evaluate(() => CustomBackground.getState()), state.__customBackground, "JSON restoration");
    await page.evaluate(() => applyStateObject(Object.fromEntries(Object.entries(collectStateObject()).reverse())));
    assert.deepEqual(await page.evaluate(() => CustomBackground.getState()), state.__customBackground, "JSON field order is irrelevant");
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, hp: "10" }));
    assert.deepEqual(await page.evaluate(() => CustomBackground.getState()), state.__customBackground, "unrelated partial state preserves the definition");
    const hash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const shared = await newUiPage(browser);
    try {
      await shared.goto(url);
      await shared.evaluate(state => {
        applyStateObject({ ...state, __customBackground: { ...state.__customBackground, 名稱: "本機背景", 裝備A: "本機裝備" } });
        saveAllFields();
      }, state);
      const localSave = await shared.evaluate(() => dndStorage.getItem("dndchar_autosave_v1"));
      await shared.goto(url + hash);
      await shared.locator("#legal-close-btn").click();
      assert.equal(await shared.inputValue("#background"), "custom");
      assert.deepEqual(await shared.evaluate(() => CustomBackground.getState()), state.__customBackground, "share restoration");
      assert.equal(await shared.inputValue("#derived-feat-background"), "強韌體魄");
      assert.equal(await shared.inputValue("#tool-proficiency-0"), "里拉琴");
      assert.equal(await shared.locator('[data-variant="custom-background"]').count(), 0);
      assert.equal(await shared.locator('#background option[value="custom"]').textContent(), "自訂冒險(自創)", "share pages write 自創 after the name (規劃 21.24)");
      assert.equal(await shared.locator(".custom-background-equipment").textContent(), `裝備：A、B 二擇一(A) ${equipmentA}(B) 50 金幣`);
      // Share mode opens the definition read-only: inspect, but never change it.
      assert.equal(await shared.locator("#custom-background-edit").textContent(), "查看背景");
      await shared.locator("#custom-background-edit").click();
      const sharedDialog = shared.locator('.app-dialog[data-variant="custom-background"]');
      await sharedDialog.waitFor();
      assert.equal(await shared.inputValue("#custom-background-name"), "自訂冒險", "read-only view shows the shared definition");
      assert.equal(await shared.inputValue("#custom-background-equipment-a"), equipmentA);
      assert.deepEqual(await sharedDialog.locator("input, textarea").evaluateAll(fields => fields.map(field => field.readOnly)), [true, true, true]);
      assert.equal(await sharedDialog.locator("select").evaluateAll(selects => selects.every(select => select.disabled)), true, "share view selects are locked");
      assert.match(await sharedDialog.textContent(), /分享模式：自訂背景僅供查看/);
      assert.equal(await sharedDialog.getByRole("button", { name: "儲存背景", exact: true }).count(), 0, "share view has no save action");
      await shared.locator("#custom-background-name").focus();
      await shared.keyboard.type("改");
      await shared.locator("#custom-background-description").focus();
      await shared.keyboard.press("Backspace");
      assert.equal(await shared.inputValue("#custom-background-name"), "自訂冒險", "typing cannot change the shared name");
      assert.equal(await shared.inputValue("#custom-background-description"), description);
      await sharedDialog.getByRole("button", { name: "關閉", exact: true }).click();
      await sharedDialog.waitFor({ state: "detached" });
      assert.equal(await shared.evaluate(() => document.activeElement.id), "custom-background-edit");
      assert.deepEqual(await shared.evaluate(() => CustomBackground.getState()), state.__customBackground, "closing the view keeps the definition");
      assert.equal(await shared.inputValue("#background"), "custom");
      await shared.evaluate(() => saveAllFields());
      assert.equal(await shared.evaluate(() => localStorage.getItem("dndchar_autosave_v1")), localSave, "share viewing never overwrites the local custom background");
    } finally { await shared.close(); }
    await page.setViewportSize({ width: 320, height: 568 });
    await reopen();
    const geometry = await dialog.evaluate(root => {
      const surface = root.querySelector(".app-dialog__surface").getBoundingClientRect();
      const body = root.querySelector(".app-dialog__body");
      const actions = root.querySelector(".app-dialog__actions").getBoundingClientRect();
      return { fits: surface.left >= 0 && surface.right <= innerWidth && actions.bottom <= innerHeight, scrolls: body.scrollHeight > body.clientHeight, overflows: body.scrollWidth > body.clientWidth };
    });
    assert.deepEqual(geometry, { fits: true, scrolls: true, overflows: false });
    await page.locator("#custom-background-name").focus();
    await page.keyboard.press("Shift+Tab");
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.app-dialog[data-variant="custom-background"]'))), true);
    await page.keyboard.press("Escape");
    await reopen();
    await page.locator("#custom-background-name").fill("新背景");
    await page.locator("#custom-background-feat").selectOption("魔法學徒");
    await page.locator("#custom-background-tool").selectOption("盜賊工具");
    await page.locator("#custom-background-description").fill("");
    await page.locator("#custom-background-equipment-a").fill("裝".repeat(100));
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    assert.equal(await page.evaluate(() => CustomBackground.getState().名稱), "新背景", "editing replaces the single definition");
    assert.equal(await page.evaluate(() => CustomBackground.getState().描述), "", "description remains optional");
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "新背景");
    await reopen();
    await page.locator("#custom-background-description").fill("述".repeat(500));
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    assert.equal(await page.evaluate(() => CustomBackground.getState().描述.length), 500, "both text limits accept their boundary");
    assert.equal(await page.locator('#background option[value="custom"]').count(), 1);
    assert.equal(await page.inputValue("#derived-feat-background"), "魔法學徒", "editing updates the existing background feat row");
    assert.equal(await page.inputValue("#tool-proficiency-0"), "盜賊工具");
    assert.equal(await page.evaluate(() => hasSelectedFeat("強韌體魄")), false, "previous custom feat effects are removed");
    const magicClass = page.locator("#derived-feat-background-magic-initiate-class");
    assert.equal(await magicClass.isDisabled(), false, "custom Magic Initiate can choose its spell class");
    await magicClass.selectOption("druid");
    await page.evaluate(() => applyStateObject(Object.fromEntries(Object.entries(collectStateObject()).reverse())));
    assert.equal(await magicClass.inputValue(), "druid", "custom Magic Initiate class survives JSON restoration");
    await page.evaluate(() => {
      const current = collectStateObject();
      delete current.__customBackground.裝備A;
      delete current.__customBackground.裝備;
      current.__customBackground.描述 = "舊".repeat(501);
      applyStateObject(current);
    });
    assert.equal(await page.evaluate(() => CustomBackground.getState().裝備A), "", "legacy custom backgrounds remain readable without equipment A");
    assert.equal(await page.evaluate(() => CustomBackground.getState().描述.length), 501, "legacy descriptions are preserved until explicitly edited");
    await reopen();
    assert.equal(await page.inputValue("#custom-background-equipment-a"), "");
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), "custom-background-equipment-a");
    await page.keyboard.press("Escape");
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, background: "soldier" }));
    assert.equal(await page.evaluate(() => CustomBackground.getState()), null, "legacy JSON needs no custom field");
    assert.equal(await page.inputValue("#background"), "soldier");
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "自訂");
    assert.equal(await editButton.isVisible(), false);
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, background: "custom", __customBackground: { 名稱: "無效" } }));
    assert.equal(await page.inputValue("#background"), "", "invalid imported custom data is ignored");
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, state);
    await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
    await Promise.all([page.waitForNavigation(), page.evaluate(() => clearAppStateAndReload())]);
    assert.equal(await page.evaluate(() => CustomBackground.getState()), null, "clear records removes the saved definition");
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "自訂");
    assert.equal(await editButton.isVisible(), false);
    assert.equal(await page.evaluate(() => collectStateObject().__customBackground), undefined);
    console.log("Custom background: named selection/edit button, required equipment, text limits, responsive groups, cancellation, feat/tool sync, PDF, autosave/JSON/share, legacy restoration and clear passed.");
  } finally { await page.close(); }
}

async function verifyCharacterFeatures(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    assert.equal(await page.locator("#character-choice-warning-toggle").isVisible(), false, "no missing choices keeps the warning toggle hidden");
    await page.locator("#class").selectOption("druid");
    await page.locator("#level").selectOption("8");
    await page.locator("#background").selectOption("seeker");
    await page.locator("#race").selectOption("dwarf");
    const warningToggle = page.locator("#character-choice-warning-toggle");
    const reminders = page.locator("#class-feature-choice-reminder");
    assert.equal(await warningToggle.isVisible(), true, "missing choices reveal the warning toggle");
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const fieldRects = () => page.locator(".basic-row--origin .basic-pair-field").evaluateAll(fields =>
        fields.map(field => {
          const rect = field.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }));
      await warningToggle.evaluate(el => { el.hidden = true; });
      const originalRects = await fieldRects();
      await warningToggle.evaluate(el => { el.hidden = false; });
      assert.deepEqual(await fieldRects(), originalRects, `toggle preserves origin field geometry at ${width}px`);
      const columnEdges = await page.evaluate(() => ["#alignment", "#level", "#race"].map(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return [Math.round(rect.left), Math.round(rect.right)];
      }));
      assert.deepEqual(columnEdges.slice(1), [columnEdges[0], columnEdges[0]], `alignment, level and race columns line up at ${width}px`);
      assert.equal(await page.locator("#race-options-control").isVisible(), false, `a race without options leaves no empty divider at ${width}px`);
      assert.equal(await warningToggle.evaluate(el => {
        const toggle = el.getBoundingClientRect();
        const label = el.previousElementSibling.getBoundingClientRect();
        const field = el.parentElement.getBoundingClientRect();
        return toggle.left >= label.right && Math.abs(toggle.right - field.right) < 1
          && toggle.top >= label.top && toggle.bottom <= label.bottom + 1;
      }), true, `toggle sits to the far right of the race label at ${width}px`);
      assert.equal(await reminders.isVisible(), true);
      const state = await page.evaluate(() => collectStateObject());
      await warningToggle.focus();
      await page.keyboard.press("Enter");
      assert.equal(await warningToggle.isVisible(), false, "dismissal also hides its control");
      assert.equal(await warningToggle.getAttribute("aria-expanded"), "false");
      assert.equal(await reminders.isVisible(), false);
      assert.deepEqual(await fieldRects(), originalRects, "hiding reminders preserves field heights");
      assert.deepEqual(await page.evaluate(() => collectStateObject()), state, "hiding warnings preserves character data");
      await page.locator("#level").selectOption("7");
      assert.equal(await reminders.isVisible(), false, "choice updates keep warnings hidden");
      assert.equal(await warningToggle.isVisible(), false, "choice updates keep the dismiss control hidden");
      await page.evaluate(() => saveAllFields());
      await page.goto(url);
      if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
      assert.equal(await warningToggle.textContent(), "隱藏警告");
      assert.equal(await warningToggle.isVisible(), true, "reload restores the dismiss control");
      assert.equal(await warningToggle.getAttribute("aria-expanded"), "true");
      assert.equal(await reminders.isVisible(), true);
      assert.equal((await reminders.textContent()).includes("等級 8"), false, "restored warnings reflect current choices");
      await page.locator("#level").selectOption("8");
    }
    // 種族延伸選單：右緣與種族欄對齊；高等精靈戲法在左、傳承在右（同背景｜種族欄線），選單只顯示中文並可「查看」；生命骰三欄等寬。
    for (const width of [1280, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      // 減少動態效果時每個屬性都有 0.01ms 的過渡（css/dialogs.css），剛換選項時 gap 等可能還是舊值；等過渡結束再量。
      const edges = selector => page.locator(selector).evaluate(async el => {
        await Promise.all(document.getAnimations().filter(animation => animation instanceof CSSTransition).map(animation => animation.finished.catch(() => {})));
        const rect = el.getBoundingClientRect();
        return [Math.round(rect.left), Math.round(rect.right)];
      });
      for (const [race, control] of [["goliath", "#goliath-ancestry"], ["dragonborn", "#dragonborn-ancestry"], ["gnome", "#gnome-lineage"]]) {
        await page.locator("#race").selectOption(race);
        assert.equal((await edges(control))[1], (await edges("#race"))[1], `${race} option select reaches the race column edge at ${width}px`);
      }
      await page.locator("#race").selectOption("elf");
      await page.locator("#elf-lineage").selectOption("high_elf");
      const cantripEdges = await edges("#high-elf-cantrip-control");
      if (width >= 360) {
        assert.deepEqual(await edges("#elf-lineage"), await edges("#race"), `high elf lineage sits under the race column at ${width}px`);
        assert.deepEqual(cantripEdges, await edges("#background"), `high elf cantrip and view fill the background column at ${width}px`);
      } else {
        assert.deepEqual([cantripEdges, await edges("#elf-lineage")], [await edges("#race"), await edges("#race")], `high elf choices stack at ${width}px`);
      }
      assert.equal(await page.locator("#high-elf-cantrip option:checked").textContent(), "魔法伎倆", "high elf cantrip options show the Chinese name only");
      assert.equal(await page.locator("#high-elf-cantrip-view").isEnabled(), true);
      const vitalWidths = await page.locator(".basic-row--vitals .basic-metric-values > *").evaluateAll(cells => cells.map(cell => Math.round(cell.getBoundingClientRect().width)));
      if (width >= 360) assert.equal(new Set(vitalWidths).size, 1, `max HP, current HP and hit dice share equal widths at ${width}px`);
      await page.locator("#race").selectOption("dwarf");
    }
    await page.locator("#race").selectOption("elf");
    await page.locator("#high-elf-cantrip-view").click();
    await page.locator("#quick-build-spell-detail-content").filter({ hasText: "魔法伎倆" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#quick-build-spell-detail").waitFor({ state: "hidden" });
    await page.locator("#elf-lineage").selectOption("wood_elf");
    assert.equal(await page.locator("#high-elf-cantrip-control").isVisible(), false, "other lineages hide the cantrip choice and its view button");
    await page.locator("#race").selectOption("dwarf");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator("#class").selectOption("rogue");
    await page.locator("#level").selectOption("1");
    await page.locator("#background").selectOption("soldier");
    await page.locator("#race").selectOption("elf");
    const source = await page.evaluate(() => JSON.stringify(classFeatures));
    await page.evaluate(() => {
      dndStorage.setItem(CLASS_FEATURE_TABLE_STATE_KEY, JSON.stringify({ rogue: false }));
      dndStorage.setItem(CLASS_CORE_CREATION_INFO_STATE_KEY, JSON.stringify({ rogue: false }));
    });
    for (const cls of Object.keys(JSON.parse(source))) {
      await page.locator("#class").selectOption(cls);
      assert.equal(await page.evaluate(className => {
        const template = document.createElement("template");
        template.innerHTML = classFeatures[className];
        const creation = document.getElementById("classCreationInfo");
        const abilities = document.getElementById("classFeatures");
        const introduction = creation.querySelector(".class-creation-content");
        const normalize = node => node.textContent.replace(/\s+/g, " ").trim();
        const expectedOrder = ["class-feature-tagline", "class-flavor-quote", "class-core-creation-info", "class-feature-table-details"];
        const correctIntroduction = introduction && expectedOrder.every((name, index) => {
          const original = template.content.querySelector(`.${name}`);
          const displayed = introduction.children[index];
          return original && displayed?.classList.contains(name) && normalize(original) === normalize(displayed)
            && !abilities.querySelector(`.${name}`);
        });
        const sections = Array.from(abilities.querySelectorAll(".class-feature-section"));
        const correctAbilities = sections.length > 0 && sections[0].querySelector("h3").textContent.startsWith("等級 1：")
          && getComputedStyle(sections[0]).borderTopWidth === "0px"
          && sections.every(section => !section.dataset.featureLevel || Number(section.dataset.featureLevel) <= 1)
          && (sections.length < 2 || parseFloat(getComputedStyle(sections[1]).borderTopWidth) > 0);
        return ["class-core-creation-info", "class-feature-table-details"].every(className => {
          const original = template.content.querySelector(`.${className}`);
          const displayed = creation.querySelector(`section.${className}`);
          return original && displayed && normalize(original) === normalize(displayed)
            && !abilities.querySelector(`.${className}`) && !displayed.querySelector("summary");
        }) && correctIntroduction && correctAbilities && !creation.querySelector("details");
      }, cls), true, `${cls} introduction/core/table order, source content and level 1 abilities without an opening divider`);
    }
    assert.equal(await page.evaluate(() => /使用樂器：魅力檢定|如何扮演吟遊詩人/.test(classFeatures.bard)), false, "removed bard guidance stays out of the source");
    assert.equal(await page.evaluate(() => JSON.stringify(classFeatures)), source, "panel rendering must leave classFeatures data intact");
    const raceOptionCases = [
      { race: "dragonborn", control: "#dragonborn-ancestry", value: "red_fire", all: ".dragon-ancestry-table td", chosen: "紅龍", rejected: "黑龍" },
      { race: "elf", control: "#elf-lineage", value: "high_elf", all: ".race-lineage-table thead th:not(:first-child)", chosen: "高等精靈血統", rejected: "卓爾血統" },
      { race: "gnome", control: "#gnome-lineage", value: "rock_gnome", all: ".class-feature-section h3", chosen: "岩石侏儒", rejected: "森林侏儒" },
      { race: "goliath", control: "#goliath-ancestry", value: "stone", all: ".class-feature-section h3", chosen: "堅若磐石（石巨人）", rejected: "雲遊四方（雲巨人）" },
      { race: "tiefling", control: "#tiefling-legacy", value: "chthonic", all: ".race-lineage-table thead th:not(:first-child)", chosen: "冥界血統", rejected: "深淵血統" }
    ];
    for (const testCase of raceOptionCases) {
      await page.locator("#race").selectOption(testCase.race);
      const output = page.locator("#raceFeatures");
      assert((await output.locator(testCase.all).allTextContents()).some(text => text.includes(testCase.rejected)), `${testCase.race} shows every option before a choice`);
      await page.locator(testCase.control).selectOption(testCase.value);
      await page.locator('[data-character-features-tab="race"]').click();
      assert((await output.locator(testCase.all).filter({ visible: true }).allTextContents()).some(text => text.includes(testCase.chosen)), `${testCase.race} keeps the selected option visible`);
      assert.equal((await output.locator(testCase.all).filter({ visible: true }).allTextContents()).some(text => text.includes(testCase.rejected)), false, `${testCase.race} hides unselected option details`);
      await page.keyboard.press("Escape");
      await page.locator(testCase.control).selectOption("");
      await page.locator('[data-character-features-tab="race"]').click();
      assert((await output.locator(testCase.all).filter({ visible: true }).allTextContents()).some(text => text.includes(testCase.rejected)), `${testCase.race} restores every option when cleared`);
      await page.keyboard.press("Escape");
    }
    await page.locator("#race").selectOption("elf");
    await page.locator("#class").selectOption("");
    assert.equal(await page.locator("#classCreationInfo").textContent(), "請先選擇職業", "clearing class removes stale creation data");
    await page.locator("#class").selectOption("rogue");
    assert.equal(await page.locator("[data-feature-panel] > details:not(.feature-choice-disclosure)").count(), 0, "tabs replace outer headings while retaining ability option disclosures");
    assert.equal(await page.locator("#tab-basic #classFeatures, #tab-basic #backgroundFeatures, #tab-basic #raceFeatures, #tab-basic #metamagicOptions, #tab-basic #eldritch-invocations-output").count(), 0);
    assert.equal(await page.evaluate(() => Boolean(document.getElementById("feats-area").closest(".section").nextElementSibling?.querySelector("#class-extra"))), true);
    for (const tab of ["class", "race", "background"]) {
      const entry = page.locator(`[data-character-features-tab="${tab}"]`);
      assert.equal(await entry.isVisible(), true, `${tab} details retain a visible entry`);
      assert.equal(await entry.getAttribute("aria-haspopup"), "dialog");
      assert.equal(await entry.getAttribute("aria-controls"), "character-features-modal");
      assert(await entry.getAttribute("aria-label"), `${tab} details entry has an accessible label`);
    }
    const state = await page.evaluate(() => {
      window.featureControlNodes = ["classFeatures", "backgroundFeatures", "raceFeatures"].map(id => document.getElementById(id));
      return collectStateObject();
    });
    const opener = page.locator('[data-character-features-tab="class"]');
    await opener.focus();
    const scroll = await page.evaluate(() => scrollY);
    await page.keyboard.press("Enter");
    const modal = page.locator("#character-features-modal");
    const tabs = modal.locator('[role="tab"]:visible');
    assert.deepEqual(await tabs.allTextContents(), ["職業", "特性", "背景", "種族"]);
    assert.equal(await page.evaluate(() => scrollY), scroll, "opening details must not jump down the sheet");
    assert.equal(await modal.evaluate(el => {
      const body = el.querySelector(".app-dialog__body");
      body.scrollTop = 200;
      const header = el.querySelector(".app-dialog__header");
      const rect = header.querySelector('[role="tablist"]').getBoundingClientRect();
      const close = header.querySelector(".app-dialog__close").getBoundingClientRect();
      const viewport = header.getBoundingClientRect();
      body.scrollTop = 0;
      return rect.top >= viewport.top && rect.bottom <= viewport.bottom && rect.right <= close.left
        && header.querySelector("h2").classList.contains("sr-only");
    }), true, "tabs replace the visible title and stay beside the close button above scrolling content");
    assert.equal((await modal.locator("#classFeatures").textContent()).includes("等級 2：靈巧動作"), false);
    await page.keyboard.press("Home");
    assert.equal(await modal.locator("#classCreationInfo").isVisible(), true);
    assert.equal(await modal.locator("#classFeatures").isVisible(), false);
    assert.equal(await modal.locator("#classCreationInfo .class-feature-table").isVisible(), true, "saved collapsed state no longer hides tables");
    await page.keyboard.press("ArrowRight");
    assert.equal(await modal.locator("#classFeatures").isVisible(), true);
    await page.keyboard.press("ArrowRight");
    assert.equal(await modal.locator('[role="tab"][aria-selected="true"]').textContent(), "背景");
    assert.equal(await modal.locator("#backgroundFeatures").isVisible(), true);
    await page.keyboard.press("End");
    assert.equal(await modal.locator("#raceFeatures").isVisible(), true);
    const lastControl = modal.locator('button:visible:not([tabindex="-1"]), a[href]:visible, input:visible:not([disabled]), select:visible:not([disabled]), textarea:visible:not([disabled]), [tabindex="0"]:visible').last();
    await lastControl.focus();
    await page.keyboard.press("Tab");
    assert.equal(await modal.locator('[role="tab"][aria-selected="true"]').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await lastControl.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Escape");
    assert.equal(await opener.evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator("#classFeatures").isVisible(), false);
    assert.deepEqual(await page.evaluate(() => collectStateObject()), state, "opening and switching tabs must preserve character data");
    assert.equal(await page.evaluate(() => featureControlNodes.every(node => document.getElementById(node.id) === node)), true);
    await opener.click();
    const picker = modal.locator("#character-features-picker");
    const pickerOptions = field => picker.locator(`[data-feature-picker="${field}"] [data-picker-value]`);
    assert.equal(await picker.evaluate(el => {
      const header = el.closest(".app-dialog__header");
      const tablist = header?.querySelector('[role="tablist"]').getBoundingClientRect();
      const rect = el.getBoundingClientRect(), close = header.querySelector(".app-dialog__close").getBoundingClientRect();
      return Boolean(header) && rect.top >= Math.max(tablist.bottom, close.bottom) && Math.abs(rect.left - tablist.left) < 1 && Math.abs(rect.right - close.right) < 1;
    }), true, "picker sits below the tabs and stretches under the close button");
    assert.deepEqual(await pickerOptions("class").allTextContents(), ["蠻", "詩", "牧", "德", "戰", "武", "聖", "遊", "盜", "術", "契", "法"]);
    assert.equal(await pickerOptions("class").locator("svg").count(), 12, "class picker shows icons");
    assert.equal(await picker.locator('[data-feature-picker="class"] [aria-pressed="true"]').getAttribute("aria-label"), "盜賊");
    await page.keyboard.press("Home");
    assert.equal(await pickerOptions("class").first().isVisible(), true, "table tab shares the class picker");
    await picker.locator('[data-feature-picker="class"] [aria-pressed="true"]').focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await picker.locator(":focus").getAttribute("aria-label"), "術士", "arrow keys move focus without choosing");
    assert.equal(await page.locator("#class").inputValue(), "rogue");
    await pickerOptions("class").filter({ hasText: "法" }).click();
    assert.equal(await page.locator("#class").inputValue(), "wizard", "picker changes the class selector");
    // 法師有 SRD 版後，標題列尾端多了「網站版｜SRD 版」開關：只比對職業名稱的兩個部分。
    assert.deepEqual(await modal.locator('#class-creation-panel [data-feature-title="class"] :is(.character-feature-title__name, .character-feature-title__en)').allTextContents(), ["法師", "Wizard"], "table panel title follows the picked class");
    assert.equal(await picker.locator('[data-feature-picker="class"] [aria-pressed="true"]').getAttribute("aria-label"), "法師");
    assert.equal((await modal.locator("#classCreationInfo").textContent()).includes("法師"), true, "open table follows the picked class");
    await pickerOptions("class").filter({ hasText: "盜" }).click();
    assert.equal(await page.locator("#class").inputValue(), "rogue");
    await modal.getByRole("tab", { name: "背景", exact: true }).click();
    assert.deepEqual(await pickerOptions("background").allTextContents(), ["侍僧", "罪犯", "賢者", "士兵", "耕者", "孤芳", "拾荒客", "說書人", "自訂"]);
    const previousBackground = await page.locator("#background").inputValue();
    await picker.locator('[data-feature-picker="background"] [data-picker-value="seeker"]').click();
    assert.equal(await modal.locator('[data-feature-title="background"]').textContent(), "孤芳Seeker", "background panel title follows the picked background");
    assert.equal(await modal.locator("#backgroundFeatures strong", { hasText: "背景：" }).isHidden(), true, "title replaces the background name row");
    assert.match(await modal.locator("#backgroundFeatures").textContent(), /屬性：體質、感知、魅力[\s\S]*技能熟練：醫藥、宗教/, "background detail lists use 、");
    if (previousBackground) await picker.locator(`[data-feature-picker="background"] [data-picker-value="${previousBackground}"]`).click();
    else await page.locator("#background").selectOption("");
    assert.equal(await pickerOptions("class").first().isVisible(), false);
    await modal.getByRole("tab", { name: "種族", exact: true }).click();
    assert.deepEqual(await pickerOptions("race").allTextContents(), ["龍", "矮", "精", "儒", "巨", "半", "人", "獸", "魔"]);
    const previousRace = await page.locator("#race").inputValue();
    const nextRace = previousRace === "elf" ? "dwarf" : "elf";
    await pickerOptions("race").and(picker.locator(`[data-picker-value="${nextRace}"]`)).click();
    assert.equal(await page.locator("#race").inputValue(), nextRace, "picker changes the race selector");
    assert.equal((await modal.locator('[data-feature-title="race"]').textContent()).startsWith(nextRace === "elf" ? "精靈" : "矮人"), true, "race panel title follows the picked race");
    assert.equal(await picker.locator('[data-feature-picker="race"] [aria-pressed="true"]').getAttribute("data-picker-value"), nextRace);
    if (previousRace) await picker.locator(`[data-feature-picker="race"] [data-picker-value="${previousRace}"]`).click();
    else await page.locator("#race").selectOption("");
    await modal.locator(".app-dialog__close").click();
    assert.deepEqual(await page.evaluate(() => collectStateObject()), state, "picking and restoring keeps character data");
    await page.locator("#level").selectOption("2");
    await opener.click();
    assert.equal((await modal.locator("#classFeatures").textContent()).includes("等級 2：靈巧動作"), true);
    await modal.locator(".app-dialog__close").click();
    for (const tab of ["background", "race"]) {
      await page.locator(`[data-character-features-tab="${tab}"]`).click();
      assert.equal(await modal.locator('[role="tab"][aria-selected="true"]').getAttribute("data-feature-tab"), tab);
      await modal.locator(".app-dialog__close").click();
    }
    await page.locator("#class").selectOption("sorcerer");
    await page.locator("#level").selectOption("1");
    await opener.click();
    assert.deepEqual(await tabs.allTextContents(), ["職業", "特性", "超魔", "背景", "種族"], "sorcerer metamagic tab is readable before level 2");
    await modal.getByRole("tab", { name: "超魔", exact: true }).click();
    assert.equal(await modal.locator("#character-features-picker").isVisible(), false, "picker only accompanies class, table, background and race tabs");
    const earlyMetamagic = modal.locator("#metamagicOptions input[data-metamagic-name]");
    assert(await earlyMetamagic.count() > 0, "metamagic options render at level 1");
    assert.equal(await earlyMetamagic.evaluateAll(inputs => inputs.every(input => input.disabled && !input.checked)), true, "metamagic stays disabled before level 2");
    await page.keyboard.press("Escape");
    await page.locator("#level").selectOption("");
    await opener.click();
    assert.deepEqual(await tabs.allTextContents(), ["職業", "特性", "超魔", "背景", "種族"], "sorcerer metamagic tab is readable without a level");
    assert.equal(await earlyMetamagic.evaluateAll(inputs => inputs.length > 0 && inputs.every(input => input.disabled)), true);
    await page.keyboard.press("Escape");
    await page.locator("#class").selectOption("warlock");
    await opener.click();
    assert.deepEqual(await tabs.allTextContents(), ["職業", "特性", "魔祈", "背景", "種族"], "warlock invocation tab is readable without a level");
    const earlyInvocations = modal.locator("#eldritch-invocations-output input[data-invocation-name]");
    assert.equal(await earlyInvocations.evaluateAll(inputs => inputs.length > 0 && inputs.every(input => input.disabled && !input.checked)), true, "invocations stay disabled before level 1");
    await page.keyboard.press("Escape");
    await page.locator("#class").selectOption("sorcerer");
    await page.locator("#level").selectOption("2");
    await opener.click();
    assert.deepEqual(await tabs.allTextContents(), ["職業", "特性", "超魔", "背景", "種族"]);
    await modal.getByRole("tab", { name: "超魔", exact: true }).click();
    const metamagic = modal.locator("#metamagicOptions input[data-metamagic-name]").first();
    await metamagic.check();
    const choiceId = await metamagic.getAttribute("id");
    const chosen = await page.evaluate(() => collectStateObject());
    assert.equal(chosen[choiceId], true);
    assert.equal(await page.evaluate(id => collectShareState()[id], choiceId), true);
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(() => collectStateObject()), chosen);
    await page.waitForFunction(id => JSON.parse(dndStorage.getItem("dndchar_autosave_v1") || "{}")[id] === true, choiceId, { timeout: 15000 });
    await page.reload();
    await page.locator("#legal-close-btn").click();
    await opener.click();
    await modal.getByRole("tab", { name: "超魔", exact: true }).click();
    assert.equal(await page.locator(`#${choiceId}`).isChecked(), true, "metamagic survives autosave and reload while its panel is closed");
    await page.keyboard.press("Escape");
    await page.locator("#class").selectOption("warlock");
    await page.locator("#level").selectOption("1");
    await opener.click();
    await modal.getByRole("tab", { name: "魔祈", exact: true }).click();
    const invocation = name => modal.locator(`input[data-invocation-name="${name}"]`).first();
    assert.equal(await invocation("魔能意志").isEnabled(), true, "level 1 invocation remains selectable");
    for (const name of ["邪魔活力", "千面之臉", "幻象迷蹤", "超凡跳躍", "魔鬼視界", "遠古者的教誨", "苦痛魔爆", "魔能長槍", "斥力魔爆"]) {
      assert.equal(await invocation(name).isDisabled(), true, `${name} is unavailable before level 2`);
    }
    for (const name of ["星移步法", "萬形之主", "融身入影", "深海饋贈", "共視感官", "魔能斬擊", "饑渴魔刃", "鏈主賦能"]) {
      assert.equal(await invocation(name).isDisabled(), true, `${name} is unavailable before level 5`);
    }
    assert.equal(await invocation("墳墓低語").isDisabled(), true, "level 7 invocation is unavailable at level 1");
    assert.equal(await invocation("星移步法").locator("xpath=ancestor::article[1]").getAttribute("aria-disabled"), "true");
    await page.keyboard.press("Escape");
    await page.locator("#level").selectOption("2");
    await page.evaluate(() => showTab("spells"));
    assert.equal(await page.evaluate(() => SpellManagement.addPlayerSpell("eldritch-blast", { spellClass: "warlock" })), true);
    assert.equal(await page.evaluate(() => SpellManagement.getEntries({ availableOnly: true })
      .find(entry => entry.spellId === "eldritch-blast")?.spellClass), "warlock", "automatic preparation uses the character class");
    await page.evaluate(() => showTab("basic"));
    await opener.click();
    assert.deepEqual(await tabs.allTextContents(), ["職業", "特性", "魔祈", "背景", "種族"]);
    await modal.getByRole("tab", { name: "魔祈", exact: true }).click();
    assert.equal(await invocation("邪魔活力").isEnabled(), true, "level 2 invocation unlocks at level 2");
    assert.equal(await invocation("星移步法").isDisabled(), true, "level 5 invocation remains unavailable at level 2");
    for (const name of ["幽影護甲", "魔能意志", "邪魔活力"]) await invocation(name).check();
    await invocation("千面之臉").click();
    assert.equal(await modal.locator("#eldritch-invocations-output input[data-invocation-name]:checked").count(), 3, "level 2 invocation limit is enforced");
    assert.equal(await invocation("千面之臉").isChecked(), false, "the invocation exceeding the level limit is reverted");
    for (const name of ["幽影護甲", "魔能意志", "邪魔活力"]) await invocation(name).uncheck();
    await modal.locator('input[data-invocation-name="苦痛魔爆"]').first().check();
    const settings = modal.locator("[data-agonizing-blast-settings]");
    await settings.click();
    const nested = page.locator('.app-dialog:not(#character-features-modal)');
    await nested.locator("select").waitFor();
    assert.equal(await modal.evaluate(el => el.inert), true);
    const spellId = await nested.locator("select").evaluate(el => Array.from(el.options).find(option => option.value)?.value);
    assert(spellId, "damage cantrip options remain available in the nested dialog");
    await nested.locator("select").selectOption(spellId);
    await nested.getByRole("button", { name: "套用設定" }).click();
    assert.equal(await modal.evaluate(el => el.inert), false);
    assert.equal(await settings.evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator("[data-agonizing-blast-slot]").first().inputValue(), spellId);
    await settings.click();
    await page.keyboard.press("Escape");
    assert.equal(await modal.isVisible(), true, "Escape closes only the nested dialog");
    await modal.locator('input[data-invocation-name="書之魔契"]').first().check();
    await nested.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await modal.locator('input[data-invocation-name="書之魔契"]').first().isChecked(), false);
    assert.equal(await modal.isVisible(), true, "canceling Tome selection keeps ability details open");
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const tab of ["職業", "特性", "魔祈", "背景", "種族"]) {
        await modal.getByRole("tab", { name: tab, exact: true }).click();
        assert.equal(await modal.evaluate(el => {
          const surface = el.querySelector(".app-dialog__surface").getBoundingClientRect();
          const body = el.querySelector(".app-dialog__body");
          const tabs = el.querySelector('[role="tablist"]').getBoundingClientRect();
          const close = el.querySelector(".app-dialog__close").getBoundingClientRect();
          const selected = el.querySelector('[role="tab"][aria-selected="true"]').getBoundingClientRect();
          return surface.left >= 0 && surface.right <= innerWidth && body.scrollWidth <= body.clientWidth
            && tabs.right <= close.left && selected.left >= tabs.left - 1 && selected.right <= tabs.right + 1;
        }), true, `${tab} details fit ${width}px viewport`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await modal.click({ position: { x: 3, y: 3 } });
    assert.equal(await modal.count(), 0, "backdrop closes details");
    assert.equal(await page.locator("#main-content").evaluate(el => el.closest("[inert]") === null), true);
    await page.evaluate(async () => {
      await onboardingTour.jumpToTarget({ selector: '#eldritch-invocations-output input[data-invocation-name="苦痛魔爆"]' });
    });
    assert.equal(await modal.locator('[role="tab"][aria-selected="true"]').textContent(), "魔祈");
    assert.equal(await modal.locator('input[data-invocation-name="苦痛魔爆"]').first().evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".onboarding-jump-target"));
    // Lists light up their heading; a single choice lights up every option. Focus stays on the first open option.
    const choiceAlertCases = [
      ["sorcerer", "5", "超魔法", "metamagic", 1280, "Enter", ["summary@metamagic-options-disclosure"]],
      ["warlock", "5", "魔能祈喚", "invocations", 320, " ", ["summary@invocation-options-disclosure"]],
      ["cleric", "8", "神聖使命", "class", 1280, undefined, ["cleric-guardian", "cleric-trickster"]],
      ["druid", "7", "原初使命", "class", 320, undefined, ["druid-shaman", "druid-sentinel"]],
      ["paladin", "5", "戰鬥風格", "class", 1280, undefined, ["paladin-fighting-style", "paladin-blessed-warrior"]],
      ["ranger", "7", "防守戰術", "class", 320, undefined, ["ranger-defensive-tactics-escape-the-horde", "ranger-defensive-tactics-multiattack-defense"]]
    ];
    const jumpHighlights = () => page.evaluate(() => Array.from(document.querySelectorAll(".onboarding-jump-target"),
      el => el.id || `${el.localName}@${el.parentElement.id}`));
    for (const [cls, level, label, panel, width, key, highlighted] of choiceAlertCases) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: cls === "sorcerer" ? "no-preference" : "reduce" });
      await page.locator("#class").selectOption(cls);
      await page.locator("#level").selectOption(level);
      const beforeJump = await page.evaluate(() => collectStateObject());
      const sheetReminder = page.locator("#class-feature-choice-reminder button").filter({ hasText: label }).first();
      await sheetReminder.focus();
      await page.keyboard.press(key || "Enter");
      await page.waitForFunction(panel => document.activeElement?.closest("[data-feature-panel]")?.dataset.featurePanel === panel
        && document.querySelector(`[data-feature-panel="${panel}"] .onboarding-jump-target`), panel);
      assert.equal(await modal.locator('[role="tab"][aria-selected="true"]').getAttribute("data-feature-tab"), panel);
      assert.deepEqual(await jumpHighlights(), highlighted, `${label} reminder highlights the whole choice`);
      assert.equal(await page.evaluate(() => document.activeElement.matches('input[type="checkbox"]:not(:checked)')), true,
        `${label} reminder focuses an open option`);
      assert.deepEqual(await page.evaluate(() => collectStateObject()), beforeJump, "sheet reminder navigation preserves character choices");
      await page.keyboard.press("Escape");
      await page.evaluate(() => {
        document.querySelectorAll(".feature-choice-disclosure").forEach(details => { details.open = false; });
        TabletopMode.setMode("tabletop");
        TabletopMode.setPanel("overview");
      });
      await page.evaluate(dark => {
        document.documentElement.dataset.uiTheme = dark ? "classic" : "warm";
        document.documentElement.dataset.theme = dark ? "dark" : "light";
      }, cls === "warlock");
      const alert = page.locator("button.tabletop-class-choice-alert").filter({ hasText: label }).first();
      await alert.waitFor({ state: "visible" });
      assert.match(await alert.getAttribute("aria-label"), /前往補填/);
      assert.equal(await alert.evaluate(el => el.scrollWidth <= el.clientWidth), true, `${label} prompt wraps at ${width}px`);
      if (key) {
        await alert.focus();
        await page.keyboard.press(key);
      } else await alert.click();
      await page.waitForFunction(panel => document.documentElement.dataset.viewMode === "sheet"
        && document.activeElement?.closest("[data-feature-panel]")?.dataset.featurePanel === panel
        && document.querySelector(`[data-feature-panel="${panel}"] .onboarding-jump-target`), panel);
      assert.equal(await modal.locator('[role="tab"][aria-selected="true"]').getAttribute("data-feature-tab"), panel);
      assert.deepEqual(await jumpHighlights(), highlighted, `${label} alert highlights the whole choice`);
      assert.equal(await modal.locator(`[data-feature-panel="${panel}"] .onboarding-jump-target`).evaluateAll(elements => elements.every(el => {
        const body = el.closest(".app-dialog__body").getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return rect.top >= body.top && rect.bottom <= body.bottom;
      })), true, `${label} targets are scrolled into view`);
      assert.deepEqual(await page.evaluate(() => collectStateObject()), beforeJump, "navigation preserves character choices");
      await page.waitForFunction(() => !document.querySelector(".onboarding-jump-target"));
      await page.keyboard.press("Escape");
      assert.equal(await modal.count(), 0);
      await page.evaluate(() => TabletopMode.setMode("tabletop"));
      await alert.waitFor({ state: "visible" });
      await page.evaluate(() => TabletopMode.setMode("sheet"));
    }
    console.log("Character abilities: creation/table relocation for all classes, tab conditions, controls, nested settings, saved state, focus, reminders and responsive layout passed.");
  } finally { await page.close(); }
}

// Reminders whose fields are rebuilt in the abilities dialog, span several selects, or are a single select.
// 職業頁「網站版｜SRD 版」：只有寫了 SRD 譯文的職業（野蠻人）在標題列右側顯示切換；SRD 版延遲載入，等級篩選與網站版相同。
async function verifyClassSrdVersion(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const modal = page.locator("#character-features-modal");
  const panels = { creation: "#class-creation-panel", class: "#class-abilities-panel", metamagic: "#metamagic-options-section", invocations: "#eldritch-invocations-section" };
  const set = (id, value) => page.evaluate(([id, value]) => {
    const select = document.getElementById(id);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, [id, value]);
  const srdHeadings = () => modal.locator("#classFeaturesSrd .class-feature-section > h3").allTextContents();
  const levels = selector => page.evaluate(selector => [...new Set(Array.from(document.querySelectorAll(`${selector} section[data-feature-level]`),
    section => Number(section.dataset.featureLevel)))].sort((a, b) => a - b), selector);
  const switches = () => modal.locator('.character-feature-panel > [data-feature-title="class"] .class-version-switch');
  const pressed = panel => modal.locator(`${panels[panel]} .class-version-switch [aria-pressed="true"]`).getAttribute("data-spell-version");
  const showTab = tab => modal.locator(`[data-feature-tab="${tab}"]`).click();
  // 職業圖示列只在「職業」頁籤（「特性」頁籤是等級跳轉列）：切過去點職業，再回到原本的頁籤。
  const pickClass = async value => {
    const tab = await modal.locator('.character-features-tabs [aria-selected="true"]').getAttribute("data-feature-tab");
    if (tab !== "creation") await showTab("creation");
    await modal.locator(`#character-features-picker [data-feature-picker="class"] [data-picker-value="${value}"]`).click();
    if (tab !== "creation") await showTab(tab);
  };
  const chooseSrd = async panel => {
    await modal.locator(`${panels[panel]} .class-version-switch [data-spell-version="srd"]`).click();
    await modal.locator(`${panel === "class" ? "#classFeaturesSrd" : "#classCreationSrd"} .spell-version__attribution`).waitFor();
  };
  try {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
    await page.goto(url);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });
    const srdClassList = await page.evaluate(() => [...classSrdClasses]);
    assert.deepEqual(srdClassList, ["barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"], "all twelve classes carry SRD text");
    // 十二個職業都有 SRD 版，「沒有 SRD 譯文的職業」用測試頁面上的清單模擬：暫時把法師從 classSrdClasses 拿掉
    // （只改這一頁的記憶體，不改網站程式），測完放回去。
    const setSrdClasses = list => page.evaluate(list => { classSrdClasses.splice(0, classSrdClasses.length, ...list); }, list);

    // 沒有 SRD 譯文的職業：沒有開關，標題與版面不變。
    await setSrdClasses(srdClassList.filter(id => id !== "wizard"));
    await set("class", "wizard");
    await page.evaluate(() => openCharacterFeatures("class"));
    assert.equal(await switches().count(), 0, "wizard has no version switch");
    assert.equal(await modal.locator('#class-abilities-panel [data-feature-title="class"]').textContent(), "法師Wizard");
    assert.equal(await modal.locator("#classFeaturesSrd").isVisible(), false);
    await modal.locator(".app-dialog__close").click();
    await setSrdClasses(srdClassList);

    // 野蠻人：網站版內容維持原樣，SRD 譯文尚未載入。
    await set("class", "barbarian");
    await set("level", "");
    const siteFeatures = await page.locator("#classFeatures").innerHTML();
    const siteCreation = await page.locator("#classCreationInfo").innerHTML();
    const state = await page.evaluate(() => collectStateObject());
    assert.equal(await page.evaluate(() => typeof globalThis.classSrdText), "undefined", "SRD text loads lazily");
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => openCharacterFeatures("class"));
      for (const tab of ["creation", "class"]) {
        await showTab(tab);
        assert.equal(await pressed(tab), "site", `${tab} tab opens on 網站版`);
        // 開關在標題列最右側、標題下方分隔線之上，不壓到職業名稱。
        const geometry = await modal.locator(`${panels[tab]} > [data-feature-title="class"]`).evaluate(title => {
          const rect = title.getBoundingClientRect();
          const tabs = title.querySelector(".class-version-switch").getBoundingClientRect();
          const name = title.querySelector(".character-feature-title__name").getBoundingClientRect();
          const style = getComputedStyle(title);
          const rule = rect.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom);
          return { right: Math.abs(tabs.right - rect.right) < 1.5, above: tabs.bottom <= rule + 0.5, inside: tabs.top >= rect.top - 0.5, clear: tabs.left >= name.right || tabs.top >= name.bottom };
        });
        assert.deepEqual(geometry, { right: true, above: true, inside: true, clear: true }, `${tab} switch sits right-aligned above the title rule at ${width}px`);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no page overflow at ${width}px`);
      await modal.locator(".app-dialog__close").click();
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => openCharacterFeatures("class"));

    // SRD 版：未選等級時列出 1–20 級全部能力與子職全部內容；網站版隱藏但原樣保留。
    await chooseSrd("class");
    assert.equal(await modal.locator("#classFeatures").isVisible(), false, "SRD 版 replaces 網站版");
    const allHeadings = await srdHeadings();
    for (const heading of ["1 級：狂暴 Rage", "9 級：殘暴打擊 Brutal Strike", "20 級：原初勇者 Primal Champion", "野蠻人子職：狂戰士道途 Path of the Berserker", "3 級：狂怒 Frenzy", "14 級：懾人氣勢 Intimidating Presence"]) {
      assert(allHeadings.includes(heading), `SRD 版 without a level shows ${heading}`);
    }
    const allLevels = await levels("#classFeaturesSrd");
    assert.equal(Math.max(...allLevels), 20);
    assert.equal(allHeadings.indexOf("20 級：原初勇者 Primal Champion") < allHeadings.indexOf("野蠻人子職：狂戰士道途 Path of the Berserker"), true, "subclass follows the class features");
    assert.equal(await modal.locator("#classFeaturesSrd [data-feature-id], #classFeaturesSrd [id], #classCreationSrd [id]").count(), 0, "SRD text carries no feature ids or controls");
    await showTab("creation");
    assert.equal(await pressed("creation"), "srd", "both tabs share the version");
    assert.equal(await modal.locator("#classCreationInfo").isVisible(), false);
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table tbody tr").count(), 20, "SRD table lists 20 levels");
    assert.match(await modal.locator("#classCreationSrd").innerText(), /野蠻人核心特質[\s\S]*每個野蠻人等級一顆 D12[\s\S]*作為兼職角色[\s\S]*譯自 SRD 5\.2\.1/);

    // 有選等級：和網站版同一套篩選（只列到該等級；子職段落視為子職等級）。
    for (const level of ["2", "5", "8"]) {
      await set("level", level);
      await modal.locator("#classFeaturesSrd .spell-version__attribution").waitFor({ state: "attached" });
      // 同一個篩選：SRD 版與網站版都只留下該等級以內的段落（8 級屬性值提升在 SRD 寫在 4 級，所以只比對篩選結果）。
      assert.deepEqual(await levels("#classFeaturesSrd"), allLevels.filter(value => value <= Number(level)), `SRD 版 keeps levels up to ${level}`);
      assert.equal(Math.max(...await levels("#classFeatures")), Number(level), `網站版 keeps levels up to ${level}`);
      assert.equal((await srdHeadings()).includes("野蠻人子職：狂戰士道途 Path of the Berserker"), Number(level) >= 3, `subclass heading follows the subclass level at ${level}`);
      assert.equal(await modal.locator("#classCreationSrd .class-feature-table tbody tr").count(), 20, "the table is not filtered, like 網站版");
      assert.equal(await pressed("creation"), "srd", "changing level keeps the chosen version");
    }

    // 切回網站版：內容與存檔都沒變。
    await set("level", "");
    await modal.locator('#class-creation-panel .class-version-switch [data-spell-version="site"]').click();
    assert.equal(await modal.locator("#classCreationInfo").isVisible(), true);
    assert.equal(await modal.locator("#classCreationSrd").isVisible(), false);
    await showTab("class");
    assert.equal(await pressed("class"), "site");
    assert.equal(await modal.locator("#classFeatures").isVisible(), true);
    assert.equal(await page.locator("#classFeatures").innerHTML(), siteFeatures, "網站版 features are unchanged");
    assert.equal(await page.locator("#classCreationInfo").innerHTML(), siteCreation, "網站版 creation info is unchanged");
    assert.deepEqual(await page.evaluate(() => collectStateObject()), state, "switching versions keeps character data");

    // 施法職業（吟遊詩人）：特性表的「各環階法術位」是兩列表頭（跨欄＋跨列），法術列表以文字表格接在「職業」頁籤尾端。
    await pickClass("bard");
    await showTab("creation");
    await chooseSrd("creation");
    const bardTable = modal.locator("#classCreationSrd .class-feature-table").first();
    assert.equal(await bardTable.locator("thead tr").count(), 2, "spell slot header uses two rows");
    assert.equal(await bardTable.locator('thead th[colspan="9"]').textContent(), "——各環階法術位——");
    assert.equal(await bardTable.locator('thead th[rowspan="2"]').count(), 6, "the first six headers span both rows");
    assert.deepEqual(await bardTable.locator("thead tr:nth-child(2) th").allTextContents(), ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    assert.equal(await bardTable.locator("thead tr:nth-child(2) th:nth-child(3)").evaluate(th => getComputedStyle(th).textAlign), "center", "slot numbers stay centred");
    assert.equal(await bardTable.locator("tbody tr").count(), 20);
    assert.equal(await bardTable.locator("tbody tr").first().locator("td").count(), 15, "the empty trailing source column is dropped");
    const creationHeadings = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(creationHeadings.includes("吟遊詩人法術列表") && creationHeadings.includes("9 環吟遊詩人法術"), "spell list follows the overview");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 11, "features table plus ten spell tables");
    await showTab("class");
    const bardHeadings = await srdHeadings();
    for (const heading of ["1 級：施法 Spellcasting", "10 級：魔法奧祕 Magical Secrets", "20 級：創世之言 Words of Creation", "吟遊詩人子職：逸聞學院 College of Lore", "14 級：無雙絕技 Peerless Skill"]) {
      assert(bardHeadings.includes(heading), `bard SRD 版 shows ${heading}`);
    }

    // 牧師：換職業回到網站版；SRD 版有 20 級能力、生命領域與法術列表。
    await pickClass("cleric");
    assert.equal(await pressed("class"), "site", "changing to cleric returns to 網站版");
    await chooseSrd("class");
    const clericHeadings = await srdHeadings();
    for (const heading of ["1 級：神聖使命 Divine Order", "10 級：神聖干預 Divine Intervention", "20 級：高等神聖干預 Greater Divine Intervention", "牧師子職：生命領域 Life Domain", "17 級：至高治療 Supreme Healing"]) {
      assert(clericHeadings.includes(heading), `cleric SRD 版 shows ${heading}`);
    }
    await showTab("creation");
    const clericCreation = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(clericCreation.includes("牧師法術列表") && clericCreation.includes("9 環牧師法術"), "cleric spell list follows the overview");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 11, "cleric features table plus ten spell tables");
    await showTab("class");

    // 德魯伊：能力內文的表格（野獸形態、四種地貌法術、自然守護）照常顯示。
    await pickClass("druid");
    assert.equal(await pressed("class"), "site", "changing to druid returns to 網站版");
    await chooseSrd("class");
    const druidHeadings = await srdHeadings();
    for (const heading of ["2 級：荒野形態 Wild Shape", "18 級：獸形施法 Beast Spells", "20 級：大德魯伊 Archdruid", "德魯伊子職：大地結社 Circle of the Land", "14 級：自然聖域 Nature's Sanctuary"]) {
      assert(druidHeadings.includes(heading), `druid SRD 版 shows ${heading}`);
    }
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table").count(), 6, "beast shapes, four land tables and Nature's Ward");
    await showTab("creation");
    const druidCreation = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(druidCreation.includes("德魯伊法術列表") && druidCreation.includes("9 環德魯伊法術"), "druid spell list follows the overview");
    await showTab("class");

    // 戰士：沒有法術列表；9 級以後與勇士 10–18 級只在 SRD 版。
    await pickClass("fighter");
    assert.equal(await pressed("class"), "site", "changing to fighter returns to 網站版");
    await chooseSrd("class");
    const fighterHeadings = await srdHeadings();
    for (const heading of ["2 級：動作如潮 Action Surge", "9 級：不屈 Indomitable", "20 級：三次額外攻擊 Three Extra Attacks", "戰士子職：勇士 Champion", "18 級：屹立不倒 Survivor"]) {
      assert(fighterHeadings.includes(heading), `fighter SRD 版 shows ${heading}`);
    }
    await showTab("creation");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 1, "fighter has the features table only");
    await showTab("class");

    // 武僧：沒有法術列表；9 級以後與散打鬥士 11–17 級只在 SRD 版。
    await pickClass("monk");
    assert.equal(await pressed("class"), "site", "changing to monk returns to 網站版");
    await chooseSrd("class");
    const monkHeadings = await srdHeadings();
    for (const heading of ["2 級：聚氣凝神 Monk's Focus", "10 級：凝神入微 Heightened Focus", "20 級：身心合一 Body and Mind", "武僧子職：散打鬥士 Warrior of the Open Hand", "17 級：震顫掌 Quivering Palm"]) {
      assert(monkHeadings.includes(heading), `monk SRD 版 shows ${heading}`);
    }
    await showTab("creation");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 1, "monk has the features table only");
    await showTab("class");

    // 聖騎士：半施法職業，法術位只到 5 環、法術列表五個環階；原文的側欄（違背誓言）是有外框的區塊，放在引導神力內文最後。
    await pickClass("paladin");
    assert.equal(await pressed("class"), "site", "changing to paladin returns to 網站版");
    await chooseSrd("class");
    const paladinHeadings = await srdHeadings();
    for (const heading of ["1 級：聖療 Lay On Hands", "9 級：聖威懾敵 Abjure Foes", "19 級：傳奇恩惠 Epic Boon", "聖騎士子職：奉獻之誓 Oath of Devotion", "20 級：聖潔光輪 Holy Nimbus"]) {
      assert(paladinHeadings.includes(heading), `paladin SRD 版 shows ${heading}`);
    }
    // 19 級傳奇恩惠的建議選擇是規則說明提示框（內容檔的 [[名稱]]）：十二個職業各一個，SRD 版沒有其他提示框，名稱都在詞表；
    // 畫面上是鍵盤可操作的按鈕，按了顯示該恩惠的 SRD 譯文。
    const boonTips = await page.evaluate(() => Object.fromEntries(Object.entries(classSrdText).map(([id, html]) => {
      const template = document.createElement("template");
      template.innerHTML = html;
      const boon = [...template.content.querySelectorAll('.class-srd-feature[data-feature-level="19"]')]
        .find(section => section.querySelector("h3").textContent === "19 級：傳奇恩惠 Epic Boon");
      const tips = Array.from(boon.querySelectorAll("span.skill-tip"), tip => tip.dataset.skill);
      const consistent = template.content.querySelectorAll(".skill-tip, .condition-tip, .beast-tip").length === tips.length
        && Array.from(boon.querySelectorAll("span.skill-tip")).every(tip => tip.textContent === tip.dataset.skill && skills_example_uses[tip.dataset.skill]?.startsWith("Boon of "));
      return [id, consistent ? tips.join() : "unexpected tips"];
    })));
    assert.deepEqual(boonTips, {
      barbarian: "勢不可擋恩惠", bard: "法術回憶恩惠", cleric: "命運恩惠", druid: "次元旅行恩惠", fighter: "戰鬥造詣恩惠", monk: "勢不可擋恩惠",
      paladin: "真實視覺恩惠", ranger: "次元旅行恩惠", rogue: "暗夜精魂恩惠", sorcerer: "次元旅行恩惠", warlock: "命運恩惠", wizard: "法術回憶恩惠"
    }, "each class recommends its Epic Boon through a rule tip");
    const boonTip = modal.locator("#classFeaturesSrd .class-srd-feature", { hasText: "19 級：傳奇恩惠 Epic Boon" }).locator("button.skill-tip.feature-rule-tip");
    assert.deepEqual(await boonTip.evaluateAll(tips => tips.map(tip => [tip.dataset.skill, tip.textContent])), [["真實視覺恩惠", "真實視覺恩惠"]]);
    await boonTip.focus();
    await page.keyboard.press("Enter");
    const boonPopup = page.locator("#skillPopup");
    await boonPopup.waitFor();
    assert.equal(await boonPopup.locator(".title").textContent(), "真實視覺恩惠");
    assert.match(await boonPopup.locator(".content").innerText(), /Boon of Truesight[\s\S]*傳奇恩惠專長（先決條件：19 級以上）[\s\S]*你獲得下列好處。[\s\S]*屬性提升 Ability Score Increase。 把你自選的一項屬性值提高 1，最高為 30。[\s\S]*真實視覺 Truesight。 你擁有範圍 60 呎的真實視覺。/);
    assert.deepEqual(await boonPopup.locator(".skill-popup-paragraph strong").allTextContents(), ["屬性提升 Ability Score Increase。", "真實視覺 Truesight。"]);
    assert.equal(await boonPopup.evaluate(popup => {
      const rect = popup.getBoundingClientRect();
      return rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
    }), true, "the boon tip stays inside the viewport");
    await boonPopup.locator(".close").click();
    assert.equal(await boonPopup.isVisible(), false);
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table").count(), 1, "Oath of Devotion spells table");
    const paladinSidebar = modal.locator("#classFeaturesSrd .class-srd-feature", { hasText: "3 級：引導神力 Channel Divinity" }).locator(".class-srd-sidebar");
    assert.equal(await modal.locator("#classFeaturesSrd .class-srd-sidebar").count(), 1, "only Channel Divinity carries a sidebar");
    assert.equal(await paladinSidebar.locator(".class-srd-sidebar__title").textContent(), "違背誓言 Breaking Your Oath");
    assert.equal(await paladinSidebar.locator("p").count(), 3, "sidebar keeps its three paragraphs");
    assert.equal(await paladinSidebar.evaluate(aside => aside === aside.parentElement.lastElementChild && getComputedStyle(aside).borderTopStyle === "solid"), true, "the sidebar is a bordered box at the end of the Channel Divinity text");
    await showTab("creation");
    const paladinCreation = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(paladinCreation.includes("聖騎士法術列表") && paladinCreation.includes("5 環聖騎士法術"), "paladin spell list follows the overview");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 6, "paladin features table plus five spell tables");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").first().locator('thead th[colspan="5"]').textContent(), "——各環階法術位——");
    await showTab("class");

    // 遊俠：半施法職業；能力內文沒有表格，法術列表五個環階。
    await pickClass("ranger");
    assert.equal(await pressed("class"), "site", "changing to ranger returns to 網站版");
    await chooseSrd("class");
    const rangerHeadings = await srdHeadings();
    for (const heading of ["1 級：宿敵 Favored Enemy", "9 級：專精 Expertise", "20 級：宿敵剋星 Foe Slayer", "遊俠子職：獵人 Hunter", "15 級：卓越狩獵防禦 Superior Hunter's Defense"]) {
      assert(rangerHeadings.includes(heading), `ranger SRD 版 shows ${heading}`);
    }
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table").count(), 0, "ranger features carry no tables");
    await showTab("creation");
    const rangerCreation = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(rangerCreation.includes("遊俠法術列表") && rangerCreation.includes("5 環遊俠法術"), "ranger spell list follows the overview");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 6, "ranger features table plus five spell tables");
    await showTab("class");

    // 盜賊：沒有法術列表；11 級以後與妙手 3 級高來高去、9–17 級只在 SRD 版，能力內文沒有表格。
    await pickClass("rogue");
    assert.equal(await pressed("class"), "site", "changing to rogue returns to 網站版");
    await chooseSrd("class");
    const rogueHeadings = await srdHeadings();
    for (const heading of ["1 級：偷襲 Sneak Attack", "5 級：靈巧打擊 Cunning Strike", "11 級：強化靈巧打擊 Improved Cunning Strike", "20 級：逢凶化吉 Stroke of Luck", "盜賊子職：妙手 Thief", "3 級：高來高去 Second-Story Work", "17 級：眼明手快 Thief's Reflexes"]) {
      assert(rogueHeadings.includes(heading), `rogue SRD 版 shows ${heading}`);
    }
    assert.equal(rogueHeadings.filter(heading => heading.endsWith("：專精 Expertise")).length, 1, "rogue Expertise stays one level 1 feature, as in the source");
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table").count(), 0, "rogue features carry no tables");
    await showTab("creation");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 1, "rogue has the features table only");
    assert.match(await modal.locator("#classCreationSrd").innerText(), /盜賊核心特質[\s\S]*每個盜賊等級一顆 D8[\s\S]*偷襲[\s\S]*10d6/);
    await showTab("class");

    // 術士：全施法職業；能力內文有「生成法術位」「龍族法術」兩張表與緊接段落的清單；
    // 原文寫在能力之後的「超魔法選項」是「超魔」頁籤的 SRD 版（內容檔的 srd.appendix）。
    await pickClass("sorcerer");
    assert.equal(await pressed("class"), "site", "changing to sorcerer returns to 網站版");
    await chooseSrd("class");
    const sorcererHeadings = await srdHeadings();
    for (const heading of ["1 級：天生術法 Innate Sorcery", "2 級：魔力泉湧 Font of Magic", "7 級：術法化身 Sorcery Incarnate", "20 級：奧術昇華 Arcane Apotheosis", "術士子職：龍族術法 Draconic Sorcery", "3 級：龍族法術 Draconic Spells", "18 級：與龍同行 Dragon Companion"]) {
      assert(sorcererHeadings.includes(heading), `sorcerer SRD 版 shows ${heading}`);
    }
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table").count(), 2, "Creating Spell Slots and Draconic Spells tables");
    assert.equal(await modal.locator("#classFeaturesSrd .class-srd-feature", { hasText: "1 級：天生術法 Innate Sorcery" }).locator(".class-rule-list li").count(), 2, "Innate Sorcery keeps its two-item list");
    assert.equal(await modal.locator("#classFeaturesSrd .class-srd-heading, #classFeaturesSrd .class-srd-subheading").count(), 0, "feature text carries no subheadings");
    await showTab("creation");
    const sorcererCreation = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(sorcererCreation.includes("術士法術列表") && sorcererCreation.includes("9 環術士法術"), "sorcerer spell list follows the overview");
    assert.equal(sorcererCreation.includes("超魔法選項"), false, "Metamagic Options live in the 超魔 tab, not the overview");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 11, "sorcerer features table plus ten spell tables");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").first().locator('thead th[colspan="9"]').textContent(), "——各環階法術位——");
    // 「超魔」頁籤（附錄）：同一個開關與版本；SRD 版只顯示譯文，勾選卡片留在網站版，切回去勾選與存檔都不變。
    await modal.locator('#class-creation-panel .class-version-switch [data-spell-version="site"]').click();
    await showTab("metamagic");
    assert.equal(await pressed("metamagic"), "site", "the 超魔 tab shares the version state");
    assert.equal(await modal.locator("#metamagic-options-disclosure").isVisible(), true);
    assert.equal(await modal.locator("#metamagicSrd").isVisible(), false);
    const metamagicState = await page.evaluate(() => collectStateObject());
    await modal.locator('#metamagic-options-section .class-version-switch [data-spell-version="srd"]').click();
    await modal.locator("#metamagicSrd .spell-version__attribution").waitFor();
    assert.equal(await modal.locator("#metamagic-summary").isVisible(), false, "SRD 版 hides the selection summary");
    assert.equal(await modal.locator("#metamagic-options-disclosure").isVisible(), false, "SRD 版 hides the choice cards");
    assert.deepEqual(await modal.locator("#metamagicSrd .class-srd-heading, #metamagicSrd .class-srd-subheading").allTextContents(),
      ["超魔法選項", "謹慎法術 Careful Spell", "遠程法術 Distant Spell", "強效法術 Empowered Spell", "延效法術 Extended Spell", "升階法術 Heightened Spell", "瞬發法術 Quickened Spell", "追蹤法術 Seeking Spell", "精妙法術 Subtle Spell", "轉化法術 Transmuted Spell", "孿生法術 Twinned Spell"]);
    assert.match(await modal.locator("#metamagicSrd").innerText(), /消耗：1 點術法點[\s\S]*豁免自動成功，而且如果它原本[\s\S]*譯自 SRD 5\.2\.1/, "the sentence split across two source lines is one line again");
    assert.equal(await modal.locator("#metamagicSrd [id], #metamagicSrd input, #metamagicSrd [data-feature-id]").count(), 0, "appendix SRD text carries no ids or controls");
    assert.equal(await pressed("class"), "srd", "all class tabs share the version");
    await modal.locator('#metamagic-options-section .class-version-switch [data-spell-version="site"]').click();
    assert.equal(await modal.locator("#metamagic-options-disclosure").isVisible(), true);
    assert.deepEqual(await page.evaluate(() => collectStateObject()), metamagicState, "switching the appendix version keeps character data");
    await showTab("class");

    // 契術師：等級表只有一列表頭（魔能祈喚、法術位、法術位環階）；能力內文只有「邪魔法術」一張表；
    // 原文寫在能力之後的「魔能祈喚選項」是「魔祈」頁籤的 SRD 版（內容檔的 srd.appendix），含網站版沒有的 9 級以上祈喚。
    await pickClass("warlock");
    assert.equal(await pressed("class"), "site", "changing to warlock returns to 網站版");
    await chooseSrd("class");
    const warlockHeadings = await srdHeadings();
    for (const heading of ["1 級：魔能祈喚 Eldritch Invocations", "1 級：契約魔法 Pact Magic", "2 級：祕法回流 Magical Cunning", "9 級：直謁宗主 Contact Patron", "11 級：幽玄祕傳 Mystic Arcanum", "20 級：魔能大成 Eldritch Master", "契術師子職：邪魔宗主 Fiend Patron", "3 級：邪魔法術 Fiend Spells", "10 級：邪魔淬體 Fiendish Resilience", "14 級：打入地獄 Hurl Through Hell"]) {
      assert(warlockHeadings.includes(heading), `warlock SRD 版 shows ${heading}`);
    }
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table").count(), 1, "Fiend Spells table");
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table tbody tr").count(), 4, "Fiend Spells go up to level 9 in the source");
    assert.equal(await modal.locator("#classFeaturesSrd .class-srd-heading, #classFeaturesSrd .class-srd-subheading").count(), 0, "feature text carries no subheadings");
    await showTab("creation");
    const warlockCreation = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(warlockCreation.includes("契術師法術列表") && warlockCreation.includes("9 環契術師法術"), "warlock spell list follows the overview");
    assert.equal(warlockCreation.includes("魔能祈喚選項"), false, "Eldritch Invocation Options live in the 魔祈 tab, not the overview");
    assert.equal(await modal.locator("#classCreationSrd .class-feature-table").count(), 11, "warlock features table plus ten spell tables");
    const warlockTable = modal.locator("#classCreationSrd .class-feature-table").first();
    assert.equal(await warlockTable.locator("thead tr").count(), 1, "Pact Magic uses a single header row");
    assert.deepEqual(await warlockTable.locator("thead th").allTextContents(), ["等級", "熟練加值", "職業特性", "魔能祈喚", "戲法", "準備法術", "法術位", "法術位環階"]);
    assert.equal(await warlockTable.locator("tbody tr").count(), 20);
    assert.match(await warlockTable.locator("tbody tr").nth(10).innerText(), /幽玄祕傳（6 環法術）/);
    // 「魔祈」頁籤（附錄）：同一個開關與版本；SRD 版只顯示譯文，勾選卡片留在網站版，切回去勾選與存檔都不變。
    await modal.locator('#class-creation-panel .class-version-switch [data-spell-version="site"]').click();
    await showTab("invocations");
    assert.equal(await pressed("invocations"), "site", "the 魔祈 tab shares the version state");
    assert.equal(await modal.locator("#invocation-options-disclosure").isVisible(), true);
    assert.equal(await modal.locator("#invocationsSrd").isVisible(), false);
    const invocationState = await page.evaluate(() => collectStateObject());
    await modal.locator('#eldritch-invocations-section .class-version-switch [data-spell-version="srd"]').click();
    await modal.locator("#invocationsSrd .spell-version__attribution").waitFor();
    assert.equal(await modal.locator("#warlock-invocation-summary").isVisible(), false, "SRD 版 hides the selection summary");
    assert.equal(await modal.locator("#invocation-options-disclosure").isVisible(), false, "SRD 版 hides the choice cards");
    assert.deepEqual(await modal.locator("#invocationsSrd .class-srd-heading, #invocationsSrd .class-srd-subheading").allTextContents(),
      ["魔能祈喚選項", "苦痛魔爆 Agonizing Blast", "幽影護甲 Armor of Shadows", "星移步法 Ascendant Step", "魔鬼視界 Devil's Sight", "饕餮魔刃 Devouring Blade", "魔能意志 Eldritch Mind", "魔能斬擊 Eldritch Smite", "魔能長槍 Eldritch Spear", "邪魔活力 Fiendish Vigor", "共視感官 Gaze of Two Minds", "深海饋贈 Gift of the Depths", "庇佑饋贈 Gift of the Protectors", "鏈主賦能 Investment of the Chain Master", "遠古者的教誨 Lessons of the First Ones",
        "啜飲生機 Lifedrinker", "千面之臉 Mask of Many Faces", "萬形之主 Master of Myriad Forms", "幻象迷蹤 Misty Visions", "融身入影 One with Shadows", "超凡跳躍 Otherworldly Leap", "刃之魔契 Pact of the Blade", "鏈之魔契 Pact of the Chain", "書之魔契 Pact of the Tome", "斥力魔爆 Repelling Blast", "饑渴魔刃 Thirsting Blade", "神遊遠域 Visions of Distant Realms", "墳墓低語 Whispers of the Grave", "洞幽燭微 Witch Sight"]);
    assert.match(await modal.locator("#invocationsSrd").innerText(), /先決條件：5 級以上契術師、「刃之魔契」祈喚[\s\S]*對目標額外造成 1d8 力場傷害，這個法術位每一環階再加 1d8[\s\S]*譯自 SRD 5\.2\.1/, "the sentence split across two source lines is one line again");
    assert.equal(await modal.locator("#invocationsSrd [id], #invocationsSrd input, #invocationsSrd [data-feature-id]").count(), 0, "appendix SRD text carries no ids or controls");
    assert.equal(await pressed("class"), "srd", "all class tabs share the version");
    await modal.locator('#eldritch-invocations-section .class-version-switch [data-spell-version="site"]').click();
    assert.equal(await modal.locator("#invocation-options-disclosure").isVisible(), true);
    assert.deepEqual(await page.evaluate(() => collectStateObject()), invocationState, "switching the appendix version keeps character data");
    await showTab("class");

    // 法師：全施法職業；能力內文沒有表格，原文的側欄（擴充與替換法術書，粗體標題）放在 3 級法師子職內文最後；
    // 法術列表 2 環補上原文漏列的魅影之力，真擊術的特殊欄是 M。
    await pickClass("wizard");
    assert.equal(await pressed("class"), "site", "changing to wizard returns to 網站版");
    await chooseSrd("class");
    const wizardHeadings = await srdHeadings();
    for (const heading of ["1 級：施法 Spellcasting", "1 級：儀式精通 Ritual Adept", "1 級：奧術回想 Arcane Recovery", "5 級：記憶法術 Memorize Spell", "18 級：爐火純青 Spell Mastery", "19 級：傳奇恩惠 Epic Boon", "20 級：成名法術 Signature Spells", "法師子職：塑能師 Evoker", "3 級：強力戲法 Potent Cantrip", "10 級：強效塑能 Empowered Evocation", "14 級：雷霆萬鈞 Overchannel"]) {
      assert(wizardHeadings.includes(heading), `wizard SRD 版 shows ${heading}`);
    }
    assert.equal(await modal.locator("#classFeaturesSrd .class-feature-table").count(), 0, "wizard features carry no tables");
    const wizardSidebar = modal.locator("#classFeaturesSrd .class-srd-feature", { hasText: "3 級：法師子職 Wizard Subclass" }).locator(".class-srd-sidebar");
    assert.equal(await modal.locator("#classFeaturesSrd .class-srd-sidebar").count(), 1, "only the Wizard Subclass feature carries a sidebar");
    assert.equal(await wizardSidebar.locator(".class-srd-sidebar__title").textContent(), "擴充與替換法術書 Expanding and Replacing a Spellbook");
    assert.equal(await wizardSidebar.locator("p").count(), 4, "sidebar keeps its four paragraphs");
    assert.match(await wizardSidebar.innerText(), /抄錄入冊 Copying a Spell into the Book。[\s\S]*2 小時與 50 GP[\s\S]*抄錄副本 Copying the Book。[\s\S]*1 小時與 10 GP[\s\S]*備用的法術書/);
    assert.equal(await wizardSidebar.evaluate(aside => aside === aside.parentElement.lastElementChild && getComputedStyle(aside).borderTopStyle === "solid"), true, "the sidebar is a bordered box at the end of the Wizard Subclass text");
    await showTab("creation");
    const wizardCreation = await modal.locator("#classCreationSrd .class-srd-heading, #classCreationSrd .class-srd-subheading").allTextContents();
    assert(wizardCreation.includes("法師法術列表") && wizardCreation.includes("9 環法師法術"), "wizard spell list follows the overview");
    const wizardTables = modal.locator("#classCreationSrd .class-feature-table");
    assert.equal(await wizardTables.count(), 11, "wizard features table plus ten spell tables");
    assert.equal(await wizardTables.first().locator('thead th[colspan="9"]').textContent(), "——各環階法術位——");
    assert.equal(await wizardTables.first().locator("tbody tr").count(), 20);
    assert.match(await wizardTables.first().locator("tbody tr").nth(17).innerText(), /爐火純青/);
    assert.equal(await modal.locator("#classCreationSrd .class-rule-list li").count(), 4, "Becoming a Wizard keeps its two bulleted lists");
    assert.deepEqual(await wizardTables.nth(1).locator("tbody tr", { hasText: "真擊術" }).locator("td").allTextContents(), ["真擊術", "預言", "M"], "True Strike is marked M");
    assert.equal(await wizardTables.nth(3).locator("tbody tr").count(), 36, "level 2 list includes the spell missing from the source list");
    assert.deepEqual(await wizardTables.nth(3).locator("tbody tr", { hasText: "魅影之力" }).locator("td").allTextContents(), ["魅影之力", "幻術", "C"]);
    await showTab("class");

    // 換職業回到網站版、沒有 SRD 的職業移除開關；重新開啟視窗也回到網站版。
    // 先換到契術師並切到 SRD 版，再把法師從頁面上的清單拿掉、換成法師。
    await pickClass("warlock");
    await chooseSrd("class");
    await setSrdClasses(srdClassList.filter(id => id !== "wizard"));
    await pickClass("wizard");
    assert.equal(await switches().count(), 0, "wizard has no switch after a class with SRD text");
    assert.equal(await modal.locator("#classFeatures").isVisible(), true);
    assert.equal(await modal.locator("#classFeaturesSrd").isVisible(), false);
    await setSrdClasses(srdClassList);
    await pickClass("barbarian");
    assert.equal(await pressed("class"), "site", "changing class returns to 網站版");
    await chooseSrd("class");
    await modal.locator(".app-dialog__close").click();
    await page.evaluate(() => openCharacterFeatures("class"));
    assert.equal(await pressed("class"), "site", "reopening returns to 網站版");
    assert.equal(await modal.locator("#classFeatures").isVisible(), true);
    await modal.locator(".app-dialog__close").click();

    // 分享模式：開關可用，依分享的等級篩選，切換不改分享資料。
    const hash = await page.evaluate(() => encodeStateToHash({ ...collectStateObject(), class: "barbarian", level: "4", __shareStateVersion: 1 }));
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.locator("#legal-ack-btn").click();
    const shared = await page.evaluate(() => collectStateObject());
    await page.evaluate(() => openCharacterFeatures("class"));
    await chooseSrd("class");
    assert.deepEqual(await levels("#classFeaturesSrd"), [1, 2, 3, 4], "share mode filters SRD 版 by the shared level");
    // 等級跳轉列與子職篩選只改畫面，分享模式也能用。
    const shareNav = modal.locator("#character-features-picker [data-feature-level-nav]");
    assert.deepEqual(await shareNav.locator("[data-level-nav]:not(:disabled)").evaluateAll(items => items.map(item => item.dataset.levelNav)), ["1-4", "subclass"], "share mode keeps the level jump bar usable");
    await shareNav.locator('[data-level-nav="subclass"]').click();
    assert.equal(await shareNav.locator('[data-level-nav="subclass"]').getAttribute("aria-pressed"), "true", "share mode can filter to the subclass");
    assert.deepEqual(await page.evaluate(() => collectStateObject()), shared, "share mode switching keeps the shared data");
    console.log("Class SRD version: switch only for classes with SRD text, title placement on desktop/narrow, lazy load, unchanged 網站版, level/subclass filtering, reset on reopen/class change and share mode passed.");
  } finally {
    await page.close();
  }
}

// 「職業」頁籤特性表（網站版）的能力名稱：點了跳到「特性」頁籤的該能力，子職特性跳到目前子職；
// 特性頁沒列出（等級未到）時以 toast 說明；外觀維持一般文字；SRD 版的表格沒有跳轉。
async function verifyClassFeatureTableJumps(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const modal = page.locator("#character-features-modal");
  const set = (id, value) => page.evaluate(([id, value]) => {
    const select = document.getElementById(id);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, [id, value]);
  const link = text => modal.locator("#classCreationInfo .class-feature-jump", { hasText: text }).first();
  const landed = () => page.evaluate(() => {
    const body = document.querySelector("#character-features-modal .app-dialog__body");
    const top = body.getBoundingClientRect().top + parseFloat(getComputedStyle(body).paddingTop);
    const section = Array.from(document.querySelectorAll("#classFeatures section[data-feature-level]"))
      .find(element => Math.abs(element.getBoundingClientRect().top - top) < 1.5);
    return {
      tab: document.querySelector('.character-features-tabs [aria-selected="true"]').dataset.featureTab,
      id: section?.dataset.featureId || null,
      level: section ? Number(section.dataset.featureLevel) : null,
      subclass: section?.dataset.subclass || null,
      focused: document.activeElement === section?.querySelector(":scope > h3")
    };
  });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });

    // 十二個職業：未選等級時，表格裡每個能力名稱（含子職特性）都找得到「特性」頁籤的段落。
    for (const className of await page.evaluate(() => Array.from(document.getElementById("class").options, option => option.value).filter(Boolean))) {
      await set("class", className);
      await set("level", "");
      const unresolved = await page.evaluate(() => Array.from(document.querySelectorAll("#classCreationInfo .class-feature-jump"))
        .filter(element => !findClassFeatureJumpTarget(element)).map(element => element.textContent));
      assert.deepEqual(unresolved, [], `${className}: every table feature name has a section to jump to`);
      assert(await page.locator("#classCreationInfo .class-feature-jump").count() > 0, `${className}: the table has jump links`);
    }

    // 牧師 8 級：點能力名稱跳到該能力、子職特性跳到目前子職在該等級的能力。
    await set("class", "cleric");
    await set("level", "8");
    const state = await page.evaluate(() => collectStateObject());
    await page.evaluate(() => openCharacterFeatures("creation"));
    const looks = await link("引導神力").evaluate(element => {
      const own = getComputedStyle(element);
      const cell = getComputedStyle(element.closest("td"));
      return [own.color === cell.color, own.fontWeight === cell.fontWeight, own.textDecorationLine, own.cursor];
    });
    assert.deepEqual(looks, [true, true, "none", "pointer"], "table feature names keep the plain cell text look");
    await link("引導神力").click();
    assert.deepEqual(await landed(), { tab: "class", id: "cleric-channel-divinity", level: 2, subclass: null, focused: true }, "a feature name jumps to its section");
    await modal.locator('[data-feature-tab="creation"]').click();
    const subclassLink = modal.locator('#classCreationInfo tr:nth-child(6) .class-feature-jump', { hasText: "子職特性" });
    await subclassLink.click();
    const state6 = await landed();
    assert.deepEqual([state6.tab, state6.level, Boolean(state6.subclass)], ["class", 6, true], "子職特性 jumps to the current subclass feature at that level");
    // 鍵盤：Enter 也能跳。
    await modal.locator('[data-feature-tab="creation"]').click();
    await link("神聖使命").focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await landed(), { tab: "class", id: "cleric-divine-order", level: 1, subclass: null, focused: true }, "Enter on a feature name jumps too");

    // 等級未到：留在「職業」頁籤，以 toast 說明。
    await set("level", "4");
    await modal.locator('[data-feature-tab="creation"]').click();
    await link("焚燒不死生物").click();
    assert.equal((await landed()).tab, "creation", "a feature above the character level does not switch tabs");
    await page.locator("#app-toast .app-toast__message", { hasText: "角色等級 5 才會在「特性」頁列出這項能力。" }).waitFor()
      .catch(() => assert.fail("the toast explains the level gate"));

    // SRD 版的特性表沒有跳轉。
    await modal.locator('#class-creation-panel .class-version-switch [data-spell-version="srd"]').click();
    await modal.locator("#classCreationSrd .spell-version__attribution").waitFor();
    assert.equal(await modal.locator("#classCreationSrd .class-feature-jump").count(), 0, "SRD 版 tables have no jump links");
    await modal.locator('#class-creation-panel .class-version-switch [data-spell-version="site"]').click();
    await set("level", "8");
    assert.deepEqual(await page.evaluate(() => collectStateObject()), state, "jumping never changes character data");
    console.log("Class feature table jumps: all twelve classes resolve, plain look, click/Enter jumps, subclass features, level-gated toast and no links in SRD 版 passed.");
  } finally {
    await page.close();
  }
}

// 大地結社地貌表：每格一行一個法術、欄位與地貌不換行；手機寬度在外框內橫向滑動，地貌在格內水平垂直置中。
async function verifyDruidTerrainTable(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });
    await page.evaluate(() => { applyStateObject({ class: "druid", level: "10", "druid-land": "arid" }); openCharacterFeatures("class"); });
    const table = page.locator("#character-features-modal table.druid-terrain-spells");
    await table.scrollIntoViewIfNeeded();
    const layout = await table.evaluate(element => {
      const shell = element.closest(".rule-table-shell");
      const lineHeight = element.querySelector(".rule-table-cell-line").getBoundingClientRect().height;
      const rowHeader = element.querySelector("tbody th");
      const style = getComputedStyle(rowHeader);
      return {
        headers: Array.from(element.querySelectorAll("thead th"), th => th.textContent),
        firstRow: Array.from(element.querySelector("tbody tr").querySelectorAll("td"), td => Array.from(td.querySelectorAll(".rule-table-cell-line"), line => line.textContent)),
        oneLineSpells: Array.from(element.querySelectorAll(".rule-table-cell-line")).every(line => line.getBoundingClientRect().height <= lineHeight + 1),
        oneLineHeaders: Array.from(element.querySelectorAll("th")).every(th => th.getClientRects().length === 1 && getComputedStyle(th).whiteSpace === "nowrap"),
        rowHeader: [style.textAlign, style.verticalAlign],
        scrolls: shell.scrollWidth > shell.clientWidth && getComputedStyle(shell).overflowX === "auto",
        pageOverflow: document.documentElement.scrollWidth > innerWidth
      };
    });
    assert.deepEqual(layout.headers, ["地貌", "等級 3", "等級 5", "等級 7", "等級 9"]);
    assert.deepEqual(layout.firstRow, [["朦朧術", "燃燒之手", "火焰箭"], ["火球術"], ["枯萎術"], ["石牆術"]], "each spell sits on its own line");
    assert.equal(layout.oneLineSpells, true, "no spell name wraps");
    assert.equal(layout.oneLineHeaders, true, "column and terrain headers stay on one line");
    assert.deepEqual(layout.rowHeader, ["center", "middle"], "terrain names are centered in their cells");
    assert.deepEqual([layout.scrolls, layout.pageOverflow], [true, false], "the table scrolls sideways inside its frame on phones");
    console.log("Druid terrain table: one spell per line, unwrapped headers, centered terrain and sideways scrolling on phones passed.");
  } finally {
    await page.close();
  }
}

// 「特性」頁籤的等級跳轉列：五格依頁面上的段落啟用；等級格點了捲到該區段第一個段落，捲動時亮目前區段；「子職」是只列子職能力的篩選開關；網站版與 SRD 版共用。
async function verifyCharacterFeatureLevelNav(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const modal = page.locator("#character-features-modal");
  const nav = modal.locator("#character-features-picker [data-feature-level-nav]");
  const button = key => nav.locator(`[data-level-nav="${key}"]`);
  const set = (id, value) => page.evaluate(([id, value]) => {
    const select = document.getElementById(id);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, [id, value]);
  const navState = () => nav.evaluate(group => ({
    enabled: Array.from(group.querySelectorAll("[data-level-nav]:not(:disabled)"), item => item.dataset.levelNav),
    current: group.querySelector('[aria-current="location"]')?.dataset.levelNav || null,
    filter: group.querySelector('[data-level-nav="subclass"]').getAttribute("aria-pressed") === "true"
  }));
  // 目前版本內容裡看得到的段落：全部都看得到回傳 "all"，只看得到全部子職段落回傳 "subclass"。
  const shown = containerId => page.evaluate(containerId => {
    const sections = Array.from(document.querySelectorAll(`#${containerId} section[data-feature-level]`));
    const visible = sections.filter(section => section.getClientRects().length > 0);
    const subclass = sections.filter(section => section.hasAttribute("data-subclass"));
    if (visible.length === sections.length) return "all";
    return subclass.length > 0 && visible.length === subclass.length && visible.every(section => section.hasAttribute("data-subclass")) ? "subclass" : "mixed";
  }, containerId);
  const scrollTop = () => page.evaluate(() => document.querySelector("#character-features-modal .app-dialog__body").scrollTop);
  const firstShown = containerId => page.evaluate(containerId => {
    const section = Array.from(document.querySelectorAll(`#${containerId} section[data-feature-level]`)).find(element => element.getClientRects().length > 0);
    return section ? { level: Number(section.dataset.featureLevel), subclass: section.dataset.subclass || null, srdTitle: section.classList.contains("class-srd-subclass") } : null;
  }, containerId);
  const landed = containerId => page.evaluate(containerId => {
    const body = document.querySelector("#character-features-modal .app-dialog__body");
    const top = body.getBoundingClientRect().top + parseFloat(getComputedStyle(body).paddingTop);
    const section = Array.from(document.querySelectorAll(`#${containerId} section[data-feature-level]`))
      .find(element => Math.abs(element.getBoundingClientRect().top - top) < 1.5);
    return section ? { level: Number(section.dataset.featureLevel), subclass: section.dataset.subclass || null, srdTitle: section.classList.contains("class-srd-subclass") } : null;
  }, containerId);
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });
    await set("class", "fighter");
    await set("level", "8");
    const state = await page.evaluate(() => collectStateObject());
    await page.evaluate(() => openCharacterFeatures("class"));
    assert.deepEqual(await nav.locator("[data-level-nav]").allTextContents(), ["1–4", "5–10", "11–16", "17–20", "子職"]);
    assert.equal(await nav.isVisible(), true, "特性 tab shows the level jump bar");
    assert.equal(await modal.locator('#character-features-picker [data-feature-picker="class"]').isVisible(), false, "特性 tab no longer shows the class icons");
    assert.equal(await nav.evaluate(group => group.closest(".app-dialog__body") === null), true, "the bar sits in the header, outside the swipe surface");
    // 高度不超過「職業」頁籤的職業圖示列，手機寬度每格夠大好按。
    const navBox = await nav.boundingBox();
    const buttonBox = await button("5-10").boundingBox();
    assert(buttonBox.width >= 44 && buttonBox.height >= 44, "each jump button is a comfortable touch target on phones");
    await modal.locator('[data-feature-tab="creation"]').click();
    assert.equal(await nav.isVisible(), false, "職業 tab keeps the class picker");
    const classBox = await modal.locator('#character-features-picker [data-feature-picker="class"]').boundingBox();
    assert(navBox.height <= classBox.height + 0.5, "the jump bar is no taller than the class picker");
    await page.setViewportSize({ width: 1280, height: 800 });
    const wideClassHeight = (await modal.locator('#character-features-picker [data-feature-picker="class"]').boundingBox()).height;
    await modal.locator('[data-feature-tab="class"]').click();
    assert((await nav.boundingBox()).height <= wideClassHeight + 0.5, "the jump bar is no taller than the class picker on desktop");
    await page.setViewportSize({ width: 390, height: 844 });

    // 8 級戰士（網站版）：11–16、17–20 沒有內容；點一格捲到該區段第一個能力。
    assert.deepEqual(await navState(), { enabled: ["1-4", "5-10", "subclass"], current: "1-4", filter: false });
    await button("5-10").click();
    assert.deepEqual(await landed("classFeatures"), { level: 5, subclass: null, srdTitle: false }, "5–10 jumps to the first level-5 feature");
    assert.equal((await navState()).current, "5-10");
    // 「子職」是篩選開關：只列子職能力、從頂端開始，等級格不亮；再按一次回到完整列表。
    await button("subclass").click();
    assert.deepEqual(await navState(), { enabled: ["1-4", "5-10", "subclass"], current: null, filter: true }, "子職 turns on the subclass filter");
    assert.equal(await shown("classFeatures"), "subclass", "the filter shows only the current subclass's features");
    assert.equal(await scrollTop(), 0, "the filtered list starts at the top");
    const filteredLanding = await firstShown("classFeatures");
    assert.deepEqual([filteredLanding.level, Boolean(filteredLanding.subclass)], [3, true], "the filtered list starts with the subclass's first feature");
    await button("subclass").click();
    assert.equal((await navState()).filter, false, "pressing 子職 again turns the filter off");
    assert.equal(await shown("classFeatures"), "all");
    // 篩選開著時按等級格：先關掉篩選，再捲到那一段。
    await button("subclass").click();
    await button("5-10").click();
    assert.deepEqual(await navState(), { enabled: ["1-4", "5-10", "subclass"], current: "5-10", filter: false }, "a range button turns the filter off");
    assert.equal(await shown("classFeatures"), "all");
    assert.deepEqual(await landed("classFeatures"), { level: 5, subclass: null, srdTitle: false }, "then jumps to that range");
    // 子職能力照等級算在等級格：捲到 7 級的子職能力時亮 5–10。
    await page.evaluate(() => {
      const body = document.querySelector("#character-features-modal .app-dialog__body");
      const target = document.querySelector("#classFeatures section[data-feature-level='7'][data-subclass]");
      body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - parseFloat(getComputedStyle(body).paddingTop) + 4;
    });
    await page.waitForFunction(() => document.querySelector('[data-feature-level-nav] [aria-current="location"]')?.dataset.levelNav === "5-10");
    // 捲動時亮目前所在區段。
    await page.evaluate(() => {
      const body = document.querySelector("#character-features-modal .app-dialog__body");
      const target = Array.from(document.querySelectorAll("#classFeatures section[data-feature-level='6']"))[0];
      body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - parseFloat(getComputedStyle(body).paddingTop) + 4;
    });
    await page.waitForFunction(() => document.querySelector('[data-feature-level-nav] [aria-current="location"]')?.dataset.levelNav === "5-10");
    await page.evaluate(() => { document.querySelector("#character-features-modal .app-dialog__body").scrollTop = 0; });
    await page.waitForFunction(() => document.querySelector('[data-feature-level-nav] [aria-current="location"]')?.dataset.levelNav === "1-4");
    // 鍵盤：左右鍵、Home、End 只移動焦點並跳過停用的格子。
    await button("1-4").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await nav.locator(":focus").getAttribute("data-level-nav"), "5-10");
    await page.keyboard.press("End");
    assert.equal(await nav.locator(":focus").getAttribute("data-level-nav"), "subclass", "End skips disabled ranges");
    await page.keyboard.press("ArrowRight");
    assert.equal(await nav.locator(":focus").getAttribute("data-level-nav"), "1-4");
    await page.keyboard.press("Enter");
    assert.equal((await navState()).current, "1-4");
    // 等級未到子職：「子職」停用，開著的篩選自動關掉。
    await button("subclass").click();
    await set("level", "2");
    assert.deepEqual(await navState(), { enabled: ["1-4"], current: "1-4", filter: false }, "level 2 has no subclass features yet and drops the filter");
    assert.equal(await page.evaluate(() => document.getElementById("class-abilities-panel").hasAttribute("data-subclass-filter")), false);
    await set("level", "8");
    assert.equal((await navState()).filter, false, "the filter stays off when the level comes back");

    // SRD 版、未選等級：列出 1–20 級，五格都啟用；子職捲到接在職業能力之後的子職標題。
    await set("level", "");
    // 網站版只啟用有內容的區段：戰士開放到 20 級，各區段都有網站版能力。
    assert.deepEqual((await navState()).enabled, ["1-4", "5-10", "11-16", "17-20", "subclass"], "網站版 enables every range the fighter's content reaches; 子職 stays usable with a blank level");
    await modal.locator('#class-abilities-panel .class-version-switch [data-spell-version="srd"]').click();
    await modal.locator("#classFeaturesSrd .spell-version__attribution").waitFor();
    assert.deepEqual((await navState()).enabled, ["1-4", "5-10", "11-16", "17-20", "subclass"], "SRD 版 without a level enables every range");
    await button("11-16").click();
    assert.deepEqual(await landed("classFeaturesSrd"), { level: 11, subclass: null, srdTitle: false }, "11–16 jumps to the first level-11 SRD feature");
    await button("17-20").click();
    assert.equal((await navState()).current, "17-20", "the clicked range stays lit even when the last section cannot reach the top");
    // SRD 版的篩選：從子職標題開始，只列子職段落；換回網站版、再換回 SRD 版時都維持篩選。
    await button("subclass").click();
    assert.equal(await shown("classFeaturesSrd"), "subclass", "SRD 版 filter shows only the subclass sections");
    assert.deepEqual(await firstShown("classFeaturesSrd"), { level: 3, subclass: "champion", srdTitle: true }, "SRD 版 filter starts with the subclass title");
    assert.equal(await scrollTop(), 0);
    await modal.locator('#class-abilities-panel .class-version-switch [data-spell-version="site"]').click();
    assert.equal((await navState()).filter, true, "switching version keeps the filter");
    assert.equal(await shown("classFeatures"), "subclass");
    await modal.locator('#class-abilities-panel .class-version-switch [data-spell-version="srd"]').click();
    await modal.locator("#classFeaturesSrd .spell-version__attribution").waitFor();
    assert.equal((await navState()).filter, true, "the filter survives the SRD 版 reload");
    assert.equal(await shown("classFeaturesSrd"), "subclass");
    await button("subclass").click();
    await set("level", "8");
    await modal.locator("#classFeaturesSrd .spell-version__attribution").waitFor();
    assert.deepEqual((await navState()).enabled, ["1-4", "5-10", "subclass"], "SRD 版 follows the chosen level");
    await modal.locator('#class-abilities-panel .class-version-switch [data-spell-version="site"]').click();
    assert.deepEqual((await navState()).enabled, ["1-4", "5-10", "subclass"]);
    // 沒選職業：五格都停用。
    await set("class", "");
    assert.deepEqual((await navState()).enabled, [], "no class means nothing to jump to");
    await set("class", "fighter");
    await set("level", "8");
    // 換職業與關閉視窗都會關掉篩選。
    await button("subclass").click();
    await set("class", "wizard");
    assert.equal((await navState()).filter, false, "changing class turns the filter off");
    await set("class", "fighter");
    await set("level", "8");
    await button("subclass").click();
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(() => collectStateObject()), state, "jumping and filtering never change character data");
    await page.evaluate(() => openCharacterFeatures("class"));
    assert.equal((await navState()).filter, false, "reopening the dialog shows the full list");
    assert.equal(await shown("classFeatures"), "all");
    await page.keyboard.press("Escape");
    console.log("Character feature level nav: five ranges, header placement and height, enabled ranges per level/subclass/version, click jumps, subclass filter, scroll highlight, keyboard and SRD 版 passed.");
  } finally {
    await page.close();
  }
}

async function verifyChoiceReminderHighlights(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await page.locator("#background").selectOption("acolyte");
    await page.locator("#race").selectOption("dwarf");
    const check = selector => page.evaluate(selector => {
      const input = document.querySelector(selector);
      input.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, selector);
    const jump = async label => {
      await page.locator("#class-feature-choice-reminder button").filter({ hasText: label }).click();
      await page.waitForFunction(() => document.querySelector(".onboarding-jump-target"));
      const result = await page.evaluate(() => ({
        highlighted: Array.from(document.querySelectorAll(".onboarding-jump-target"), el => el.id),
        focused: document.activeElement.id,
        inView: Array.from(document.querySelectorAll(".onboarding-jump-target")).every(el => {
          const rect = el.getBoundingClientRect();
          const body = el.closest(".app-dialog__body")?.getBoundingClientRect() || { top: 0, bottom: innerHeight };
          return rect.top >= body.top && rect.bottom <= body.bottom;
        })
      }));
      assert.equal(result.inView, true, `${label} highlights are in view`);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".app-dialog"));
      await page.evaluate(() => document.querySelectorAll(".onboarding-jump-target").forEach(el => el.classList.remove("onboarding-jump-target")));
      return result;
    };

    await page.locator("#class").selectOption("paladin");
    await page.locator("#level").selectOption("2");
    assert.deepEqual(await jump("魔法學徒"), {
      highlighted: ["derived-feat-background-magic-initiate-cantrip-1", "derived-feat-background-magic-initiate-cantrip-2", "derived-feat-background-magic-initiate-level-1"],
      focused: "derived-feat-background-magic-initiate-cantrip-1", inView: true
    }, "Magic Initiate highlights its open spell selects, not the background's fixed list");
    await check("#paladin-blessed-warrior");
    assert.deepEqual(await jump("受祝福的勇者"), {
      highlighted: ["class-feature-linked-class-paladin-blessed-warrior-0", "class-feature-linked-class-paladin-blessed-warrior-1"],
      focused: "class-feature-linked-class-paladin-blessed-warrior-0", inView: true
    }, "Blessed Warrior highlights both cantrip selects");

    await page.locator("#class").selectOption("warlock");
    await check('#eldritch-invocations-output input[data-invocation-name="苦痛魔爆"]');
    const agonizing = await jump("苦痛魔爆");
    assert.match(agonizing.highlighted.join(), /^class-feature-linked-eldritch-invocation-\d+-1-cantrip-0$/, "Agonizing Blast highlights the visible cantrip select");
    assert.equal(agonizing.focused, agonizing.highlighted[0]);

    await page.locator("#class").selectOption("druid");
    await page.locator("#level").selectOption("3");
    await check("#druid-sentinel");
    assert.deepEqual(await jump("大地結社地貌"), { highlighted: ["druid-land"], focused: "druid-land", inView: true },
      "a single select stays the only highlight");
    console.log("Choice reminders: multi-select, rebuilt dialog selects and single-select highlights passed.");
  } finally { await page.close(); }
}

async function verifyClassFeatureChoicePrompt(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const modal = page.locator("#class-feature-choices-modal");
  const chooseAsPlayer = async (id, value) => {
    const key = await page.evaluate(({ id, value }) => {
      const select = document.getElementById(id);
      const index = Array.from(select.options).findIndex(option => option.value === value);
      if (index < 0) throw new Error(`Missing option ${id}: ${value}`);
      select.selectedIndex = index === 0 ? 1 : index - 1;
      return index === 0 ? "ArrowUp" : "ArrowDown";
    }, { id, value });
    await page.locator(`#${id}`).focus();
    await page.keyboard.press(key);
    assert.equal(await page.locator(`#${id}`).inputValue(), value, "native keyboard commits the player choice");
  };
  const closePrompt = async () => {
    await modal.getByRole("button", { name: "關閉", exact: true }).click();
    await modal.waitFor({ state: "detached" });
  };
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    const classes = await page.locator('#class option[value]:not([value=""])').evaluateAll(options => options.map(option => option.value));
    assert.equal(classes.length, 12, "completion covers every supported class");
    // Class reminders and the prompt wait until class, level, background and race are all chosen.
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "3", background: "", race: "" }));
    await chooseAsPlayer("level", "4");
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "incomplete core selections do not prompt");
    assert.equal(await page.locator("#class-feature-choice-reminder").isHidden(), true, "incomplete core selections hide class reminders");
    const levelChoices = modal.locator('[data-feat-choice] select[id*="-level-"]:visible');
    const missingLevelChoices = () => page.evaluate(() => Array.from(getMissingClassFeatureChoiceSections())
      .flatMap(section => Array.from(section.querySelectorAll('[data-feat-choice] select[id*="-level-"]'), select => select.id)));
    for (const cls of classes) {
      // The level 4 class cantrip is pre-filled so only feature and feat groups are prompted.
      await page.evaluate(cls => applyStateObject({ __spellManagement: { version: 2, manual: false,
        entries: getClassCantripLimit(cls, 4) > getClassCantripLimit(cls, 3)
          ? [{ spellId: getClassSpells(cls, "cantrips")[0].spellId, spellClass: cls, classFeatureCantrip: "class-level-4" }] : [] },
        background: "soldier", race: "human", class: cls, level: "3",
        [`feat-choice-${cls}-level-4`]: "",
        [`feat-choice-${cls}-level-6`]: "",
        [`feat-choice-${cls}-level-8`]: ""
      }), cls);
      assert.deepEqual(await missingLevelChoices(), [], `${cls}: no improvement before level 4`);
      for (const level of cls === "fighter" ? [4, 6, 8] : [4, 8]) {
        await chooseAsPlayer("level", String(level));
        await modal.waitFor();
        const id = `feat-choice-${cls}-level-${level}`;
        assert.deepEqual(await levelChoices.evaluateAll(selects => selects.map(select => select.id)), [id], `${cls} ${level}: only the new improvement is missing`);
        assert.equal(await modal.locator(`#${id}`).evaluate(select => select.closest("section").querySelector("h3").textContent), `等級 ${level}：屬性值提升`);
        await modal.locator(`#${id}`).selectOption("屬性值提升");
        assert.deepEqual(await missingLevelChoices(), [], `${cls} ${level}: live selection completes the improvement`);
        assert.equal(await modal.locator(`#${id}`).isVisible(), true, "completed improvement stays visible until dismissal");
        assert.equal(await page.evaluate(id => collectStateObject()[id], id), "屬性值提升", "completion uses the existing character field");
        await closePrompt();
      }
      assert.deepEqual(await missingLevelChoices(), [], `${cls}: completed earlier improvements stay complete at level 8`);
      await page.evaluate(cls => { document.getElementById(`feat-choice-${cls}-level-4`).value = ""; syncDerivedFeatRows(); }, cls);
      await chooseAsPlayer("level", "7");
      await modal.waitFor();
      assert.deepEqual(await levelChoices.evaluateAll(selects => selects.map(select => select.id)), [`feat-choice-${cls}-level-4`], `${cls}: earlier missing improvement is included without completed levels`);
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "detached" });
      assert.equal(await page.inputValue(`#feat-choice-${cls}-level-4`), "", "Escape leaves the earlier improvement available for later completion");
      if (cls === "fighter") assert.equal(await page.inputValue("#feat-choice-fighter-level-6"), "屬性值提升", "Escape preserves the completed fighter improvement");
    }
    // A fresh character: earlier player level changes left cleric choices in the class option memory.
    // A fresh character: earlier player level changes left cleric choices in the class option memory.
    await page.evaluate(() => { ClassOptionMemory.clearMemories(); applyStateObject({ __spellManagement: { version: 2, manual: false,
      entries: [{ spellId: getClassSpells("cleric", "cantrips").at(-1).spellId, spellClass: "cleric", classFeatureCantrip: "class-level-4" }] },
    background: "soldier", race: "human", class: "cleric", level: "7" }); });
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "JSON/restoration changes do not auto-open the prompt");
    await chooseAsPlayer("level", "8");
    await modal.waitFor();
    assert.deepEqual(await modal.locator("section[data-feature-level]:visible h3").allTextContents(), ["等級 1：神聖使命", "等級 4：屬性值提升", "等級 7：神佑打擊", "等級 8：屬性值提升"], "all earlier missing groups and improvements appear together");
    assert.equal(await modal.locator(".app-dialog__close").count(), 0, "the completion dialog has only its footer close button");
    await modal.locator("#cleric-guardian").check();
    await modal.locator("#cleric-trickster").check();
    await modal.locator("#cleric-trickster-cantrip").selectOption("guidance");
    assert.equal(await page.locator("#cleric-guardian").isChecked(), false, "mission exclusivity still uses the live controls");
    await modal.locator("#cleric-blessed-strikes-divine-strike").check();
    await modal.locator("#feat-choice-cleric-level-4").selectOption("屬性值提升");
    await modal.locator("#feat-choice-cleric-level-8").selectOption("警覺");
    assert.equal(await page.evaluate(() => collectStateObject()["cleric-trickster"]), true, "selection applies immediately while open");
    assert.equal(await modal.locator("section[data-feature-level]:visible").count(), 4, "completed sections stay in place until closed");
    await closePrompt();
    assert.equal(await page.locator("#level").evaluate(el => el === document.activeElement), true, "close returns focus to the level selector");
    assert.equal(await page.locator("#class-abilities-panel #classFeatures").count(), 1, "original controls return to their original parent");
    await chooseAsPlayer("level", "7");
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "complete choices do not prompt at later levels");

    await chooseAsPlayer("class", "druid");
    await modal.waitFor();
    assert.deepEqual(await modal.locator("section[data-feature-level]:visible h3").allTextContents(), ["等級 1：原初使命", "等級 3：大地結社法術（大地子職）", "等級 4：屬性值提升", "等級 7：元素狂怒"], "land terrain is chosen in its level 3 section between levels 1 and 4");
    assert.equal(await modal.locator('section[data-feature-id="druid-circle-of-the-land-spells"] [data-class-feature-additional="druid-land"]').getByLabel("大地結社地貌", { exact: true }).isVisible(), true);
    assert.notEqual(await modal.locator(".rule-table-shell--druid-terrain-spells").evaluate(el => getComputedStyle(el).borderTopStyle), "none", "rule tables keep their frame in the completion dialog");
    await modal.locator("#druid-sentinel").check();
    await modal.locator("#druid-elemental-fury-primal-strike").check();
    await modal.locator("#feat-choice-druid-level-4").selectOption("屬性值提升");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => collectShareState()["druid-elemental-fury-primal-strike"]), true, "Escape preserves choices in share state");

    await chooseAsPlayer("class", "ranger");
    await modal.waitFor();
    assert.deepEqual(await modal.locator("section[data-feature-level]:visible h3").allTextContents(), ["等級 1：武器精通", "等級 2：戰鬥風格", "等級 3：狩獵目標（獵人子職）", "等級 4：屬性值提升", "等級 7：防守戰術（獵人子職）"]);
    await modal.locator("#ranger-weapon-mastery-pick-1").selectOption("長弓");
    await modal.locator("#ranger-weapon-mastery-pick-2").selectOption("短劍");
    await modal.locator("#feat-choice-ranger-level-4").selectOption("屬性值提升");
    const styleRow = modal.locator('[data-feat-choice="fighting-style-ranger"]');
    assert.equal(await styleRow.isVisible(), false, "unchecked ranger style hides its label, selector and view button");
    await modal.locator("#ranger-fighting-style").check();
    assert.equal(await styleRow.isVisible(), true, "checking ranger style reveals the complete field");
    await modal.locator("#ranger-fighting-style").uncheck();
    assert.equal(await styleRow.isVisible(), false, "unchecking ranger style hides the complete field again");
    await modal.locator("#ranger-fighting-style").check();
    const style = modal.locator("#feat-choice-fighting-style-ranger");
    const view = style.locator("..").locator(".feat-choice-view");
    assert.equal(await view.isDisabled(), true, "empty choice cannot open details");
    await closePrompt();
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "closing an incomplete prompt does not re-open it");
    await chooseAsPlayer("level", "8");
    await modal.waitFor();
    assert.equal(await style.isEnabled(), true, "checked style with no feat still prompts");
    await style.selectOption("防禦");
    await view.click();
    const detail = page.locator('.app-dialog[data-variant="feat-detail"]');
    assert.equal(await detail.locator(".feat-desc-title").textContent(), "防禦");
    assert.equal(await modal.evaluate(el => el.inert), true, "feat details lock the parent prompt");
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "detached" });
    assert.equal(await view.evaluate(el => el === document.activeElement), true, "feat detail returns to its view button");
    await modal.locator("#ranger-druidic-warrior").check();
    assert.equal(await styleRow.isVisible(), false, "the caster alternative hides the fighting style field");
    await modal.getByLabel("戲法 #1", { exact: true }).selectOption("guidance");
    await modal.getByLabel("戲法 #2", { exact: true }).selectOption("starry-wisp");
    await closePrompt();
    await chooseAsPlayer("level", "2");
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "caster alternative completes the choice after selecting both cantrips");

    await chooseAsPlayer("class", "paladin");
    await modal.waitFor();
    const paladinStyleRow = modal.locator('[data-feat-choice="fighting-style-paladin"]');
    assert.equal(await paladinStyleRow.isVisible(), false, "unchecked paladin style hides its label, selector and view button");
    await modal.locator("#paladin-fighting-style").check();
    assert.equal(await paladinStyleRow.isVisible(), true, "checking paladin style reveals the complete field");
    await modal.locator("#feat-choice-fighting-style-paladin").selectOption("防禦");
    await modal.locator("#paladin-weapon-mastery-pick-1").selectOption("長劍");
    await modal.locator("#paladin-weapon-mastery-pick-2").selectOption("標槍");
    await modal.locator("#class-feature-prompt-disabled").check();
    const selected = await page.evaluate(() => ({ state: collectStateObject(), share: collectShareState() }));
    assert.equal(Object.hasOwn(selected.state, "class-feature-prompt-disabled"), false, "preference stays out of character JSON");
    assert.equal(Object.hasOwn(selected.share, "class-feature-prompt-disabled"), false, "preference stays out of shares");
    await closePrompt();
    await page.waitForFunction(() => JSON.parse(dndStorage.getItem(AUTO_SAVE_KEY) || "{}")["paladin-fighting-style"] === true);
    assert.equal(await page.evaluate(() => Object.hasOwn(JSON.parse(dndStorage.getItem(AUTO_SAVE_KEY)), "class-feature-prompt-disabled")), false, "preference stays out of autosave");
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    assert.equal(await modal.count(), 0, "loading incomplete autosave does not prompt");
    await chooseAsPlayer("class", "cleric");
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "disabled preference survives page reload");
    await page.evaluate(() => {
      dndStorage.removeItem(CLASS_FEATURE_PROMPT_DISABLED_KEY);
      classFeaturePromptDisabled = false;
      document.getElementById("manual-feat-management").checked = true;
      updateFeatManagementMode();
    });
    await chooseAsPlayer("class", "paladin");
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "manual feat management retains its existing behavior");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("feat-choice-fighting-style-paladin").value, document.getElementById("feat-choice-fighting-style-paladin").disabled]),
      ["防禦", true], "manual mode still restores the remembered automatic fighting style, disabled");
    await chooseAsPlayer("level", "8");
    await page.waitForTimeout(200);
    assert.equal(await modal.count(), 0, "manual feat management also skips missing improvements");
    const details = page.locator("#character-features-modal");
    for (const [tab, width] of [["class", 1280], ["background", 390], ["race", 390]]) {
      await page.setViewportSize({ width, height: 900 });
      const before = await page.evaluate(() => collectStateObject());
      await page.locator(`[data-character-features-tab="${tab}"]`).click();
      const panel = details.locator(`[data-feature-panel="${tab}"]`);
      assert.equal(await panel.locator("[data-feat-choice] select:visible:enabled").count(), 0, "manual mode disables source feat/style/improvement selectors");
      if (tab === "class") assert(await panel.locator("[data-feat-choice] select:visible:disabled").count() > 0, "manual mode keeps the disabled source selectors visible");
      const guidance = panel.locator(".manual-feat-guidance:visible").first();
      assert.match(await guidance.innerText(), /請至首頁最下方自行管理專長。/);
      if (tab !== "class") assert.equal(await panel.evaluate(el => el.lastElementChild.classList.contains("manual-feat-guidance")), true);
      for (const theme of ["classic", "warm"]) {
        for (const mode of ["light", "dark"]) {
          await page.evaluate(({ theme, mode }) => { document.documentElement.dataset.uiTheme = theme; document.documentElement.dataset.theme = mode; }, { theme, mode });
          assert.equal(await guidance.evaluate(el => getComputedStyle(el).color !== getComputedStyle(document.body).color), true, "guidance uses theme accent text");
          assert.equal(await guidance.locator("p").evaluate(el => getComputedStyle(el).color === getComputedStyle(el.parentElement).color), true, "dialog paragraph styles preserve the guidance accent");
          assert.equal(await details.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth), true);
        }
      }
      const forward = guidance.getByRole("button", { name: "前往自行管理", exact: true });
      await forward.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !document.getElementById("character-features-modal")
        && document.getElementById("feat-management-section").classList.contains("onboarding-jump-target")
        && (document.activeElement?.closest("#feats-area") || document.activeElement?.id === "feat-add-empty"));
      assert.deepEqual(await page.evaluate(() => collectStateObject()), before, "manual guidance navigation preserves all selections");
    }
    await page.evaluate(() => { document.getElementById("manual-feat-management").checked = false; updateFeatManagementMode(); });
    await page.locator('[data-character-features-tab="class"]').click();
    assert.equal(await details.locator("[data-feature-panel='class'] .manual-feat-guidance:visible").count(), 0, "automatic mode removes manual guidance");
    assert(await details.locator("[data-feature-panel='class'] [data-feat-choice] select:visible:enabled").count() > 0, "automatic mode re-enables source selectors");
    await page.keyboard.press("Escape");
    // 清掉記憶還原的戰鬥風格，讓後續等級變更照常提示。
    await page.evaluate(() => { document.getElementById("feat-choice-fighting-style-paladin").value = ""; syncDerivedFeatRows(); });
    await page.locator("#level").selectOption("2");
    await page.setViewportSize({ width: 390, height: 844 });
    await chooseAsPlayer("level", "3");
    await modal.waitFor();
    await modal.locator("#paladin-blessed-warrior").check();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "narrow prompt has no page overflow");
    await closePrompt();
    await chooseAsPlayer("level", "4");
    await modal.waitFor();
    assert.deepEqual(await levelChoices.evaluateAll(selects => selects.map(select => select.id)), ["feat-choice-paladin-level-4"]);
    await closePrompt();
    await page.locator('[data-character-features-tab="class"]').click();
    const original = page.locator("#character-features-modal");
    await original.locator("#paladin-fighting-style").check();
    await original.locator("#feat-choice-fighting-style-paladin").selectOption("防禦");
    await original.locator('[data-feat-choice="fighting-style-paladin"] .feat-choice-view').click();
    await detail.waitFor();
    await detail.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await original.isVisible(), true, "original class dialog also supports nested feat lookup");
    await original.locator("#feat-choice-paladin-level-4").selectOption("警覺");
    await original.locator('[data-feat-choice="paladin-level-4"] .feat-choice-view').click();
    assert.equal(await detail.locator(".feat-desc-title").textContent(), "警覺", "ordinary class feats also have lookup");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.goto(`${url}${hash}`);
    assert.equal(await modal.count(), 0, "opening a share does not prompt or receive the preference");
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await page.evaluate(() => dndStorage.setItem(CLASS_FEATURE_PROMPT_DISABLED_KEY, "true"));
    await page.locator("#utility-menu-toggle").click();
    await page.locator("#clear-storage-btn").click();
    await page.getByRole("button", { name: "清除紀錄", exact: true }).click();
    // 清除紀錄會重新載入頁面：載入中的頁面還沒有這個常數時繼續等待。
    await page.waitForFunction(() => typeof CLASS_FEATURE_PROMPT_DISABLED_KEY !== "undefined" && dndStorage.getItem(CLASS_FEATURE_PROMPT_DISABLED_KEY) === null);
    await page.locator("#legal-close-btn").click();
    await chooseAsPlayer("background", "soldier");
    await chooseAsPlayer("race", "human");
    await chooseAsPlayer("level", "1");
    await chooseAsPlayer("class", "cleric");
    await modal.waitFor();
    await closePrompt();
  } finally { await page.close(); }
  console.log("Class option completion: all 12 classes' improvements (including fighter level 6), earlier missing levels, live choices, nested feat lookup, dismissal, manual management, local preference, clear, share and narrow layout passed.");
}

async function verifyClassFeatureSupplementalChoices(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const modal = page.locator("#class-feature-choices-modal");
  const open = async state => {
    await page.evaluate(state => {
      applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, __spellManagement: { version: 2, manual: state["manual-spell-management"] === true, entries: [] }, ...state });
      openClassFeatureChoicePrompt(getMissingClassFeatureChoiceSections(), document.getElementById("level"));
    }, state);
    await modal.waitFor();
  };
  const close = async () => {
    await modal.getByRole("button", { name: "關閉", exact: true }).click();
    await modal.waitFor({ state: "detached" });
  };
  const roundTrip = async check => {
    const data = await page.evaluate(() => { saveAllFields(); return collectStateObject(); });
    assert.equal(Object.keys(data).some(key => key.startsWith("class-feature-linked-")), false, "linked fields never enter character JSON");
    await page.evaluate(data => applyStateObject(Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(data))).reverse())), data);
    await check();
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.goto(`${url}${hash}`);
    await check();
    assert.equal(await modal.count(), 0, "share restoration never auto-opens completion");
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await check();
  };
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await open({ class: "fighter", level: "4", "feat-choice-fighter-level-4": "" });
    await modal.locator("#feat-choice-fighter-level-4").selectOption("魔法學徒");
    const magic = modal.locator('[data-class-feature-additional="fighter-level-4"]');
    await magic.getByLabel("魔法學徒法表", { exact: true }).selectOption("wizard");
    await magic.getByLabel("戲法 #1", { exact: true }).selectOption("light");
    await magic.getByLabel("戲法 #2", { exact: true }).selectOption("mage-hand");
    await magic.getByLabel("一環法術", { exact: true }).selectOption("shield");
    for (const label of ["戲法 #1", "戲法 #2", "一環法術"]) {
      const select = magic.getByLabel(label, { exact: true });
      const selected = await select.inputValue();
      assert.equal(await select.locator(`option[value="${selected}"]`).textContent(), await page.evaluate(id => SpellCatalog.getSpell(id).nameZh, selected), `${label}: the current choice shows only Chinese without its own prepared marker`);
    }
    assert.equal(await magic.getByLabel("戲法 #2", { exact: true }).locator('option[value="light"]').textContent(), "光亮術（已準備）", "other prepared choices retain the marker without English");
    assert.equal(await page.inputValue("#derived-feat-fighter-level-4-magic-initiate-level-1"), "shield", "linked selection updates the canonical feat immediately");
    await magic.getByRole("button", { name: "查看一環法術詳情" }).click();
    const detail = page.locator("#quick-build-spell-detail");
    await detail.waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await magic.getByRole("button", { name: "查看一環法術詳情" }).evaluate(el => el === document.activeElement), true);
    assert.equal(await modal.evaluate(el => el.scrollWidth <= el.clientWidth), true, "supplemental fields fit the narrow dialog");
    assert.equal(await modal.locator(".app-dialog__body").evaluate(el => el.scrollWidth <= el.clientWidth), true, "supplemental fields do not add horizontal body scrolling");
    await close();
    await roundTrip(async () => assert.equal(await page.inputValue("#derived-feat-fighter-level-4-magic-initiate-level-1"), "shield"));

    // An already chosen feat with an unfinished form is still a missing section.
    await open({ class: "fighter", level: "4", "feat-choice-fighter-level-4": "魔法學徒", "derived-feat-fighter-level-4-magic-initiate-level-1": "" });
    assert.equal(await magic.isVisible(), true);
    await modal.locator("#feat-choice-fighter-level-4").selectOption("警覺");
    assert.equal(await magic.count(), 0, "changing feat removes the supplemental form");
    await close();

    for (const [cls, id, spellId, other] of [
      ["cleric", "cleric-trickster", "guidance", "cleric-guardian"],
      ["druid", "druid-shaman", "starry-wisp", "druid-sentinel"]
    ]) {
      await open({ class: cls, level: "1", [id]: false, [other]: false, [`${id}-cantrip`]: "",
        __spellManagement: { version: 2, manual: false, entries: [{ spellId: "mending", spellClass: cls, level: 0 }] } });
      assert.match(await modal.locator(`#${id}-cantrip option[value="mending"]`).textContent(), /（已準備）$/u, "existing prepared spells are marked before choosing an extra cantrip");
      assert.equal(await modal.locator(`#${id}-cantrip`).isVisible(), false);
      await modal.locator(`#${id}`).check();
      await modal.locator(`#${id}-cantrip`).selectOption(spellId);
      assert.equal(await modal.locator(`#${id}-cantrip option[value="${spellId}"]`).textContent(), await page.evaluate(id => SpellCatalog.getSpell(id).nameZh, spellId));
      const sourceSpell = () => page.evaluate(key => SpellManagement.getEntries()
        .find(entry => entry.sourceKey === key)?.spellId || "", `class-${id}-cantrip`);
      assert.equal(await sourceSpell(), spellId);
      await modal.locator(`#${other}`).check();
      assert.doesNotMatch(await modal.locator(`#${id}-cantrip option[value="${spellId}"]`).textContent(), /（已準備）$/u, "removing the mission source updates the marker");
      assert.equal(await modal.locator(`#${id}-cantrip`).isVisible(), false);
      assert.equal(await sourceSpell(), "", "switching mission removes its automatic spell");
      await modal.locator(`#${id}`).check();
      assert.equal(await modal.locator(`#${id}-cantrip`).inputValue(), spellId, "switching back preserves the ability choice");
      await close();
      await page.evaluate(() => { showTab("basic"); });
      await page.locator('[data-character-features-tab="class"]').click();
      const classModal = page.locator("#character-features-modal");
      await classModal.waitFor();
      assert.equal(await classModal.locator(`#${id}-cantrip option[value="${spellId}"]`).textContent(), await page.evaluate(id => SpellCatalog.getSpell(id).nameZh, spellId), "the class dialog also hides English and the current choice marker");
      assert.equal(await classModal.locator(`#${id}-cantrip option[value="mending"]`).textContent(), "修復術（已準備）");
      await page.keyboard.press("Escape");
      await roundTrip(async () => {
        assert.equal(await page.inputValue(`#${id}-cantrip`), spellId);
        assert.equal(await sourceSpell(), spellId);
      });
    }

    for (const [cls, id, prefix, spells] of [
      ["paladin", "paladin-blessed-warrior", "class-paladin-blessed-warrior", ["guidance", "sacred-flame"]],
      ["ranger", "ranger-druidic-warrior", "class-ranger-druidic-warrior", ["guidance", "starry-wisp"]]
    ]) {
      await open({ class: cls, level: "2", [id]: false, [`${cls}-fighting-style`]: false });
      await modal.locator(`#${id}`).check();
      await modal.getByLabel("戲法 #1", { exact: true }).selectOption(spells[0]);
      assert.match(await modal.getByLabel("戲法 #2", { exact: true }).locator(`option[value="${spells[0]}"]`).textContent(), /（已準備）$/u, "other fields also mark the prepared spell");
      assert.equal(await modal.getByLabel("戲法 #2", { exact: true }).locator(`option[value="${spells[0]}"]`).isDisabled(), true, "sibling cantrips remain distinct");
      await modal.getByLabel("戲法 #2", { exact: true }).selectOption(spells[1]);
      await close();
      await roundTrip(async () => {
        for (const [index, spellId] of spells.entries()) assert.equal(await page.evaluate(key => SpellManagement.getEntries()
          .find(entry => entry.sourceKey === key)?.spellId, `${prefix}-cantrip-${index + 1}`), spellId);
      });
      await open({ class: cls, level: "2", [id]: true, __classFeatureCantrips: { [`${prefix}-cantrip-1`]: "" } });
      assert.equal(await modal.getByLabel("戲法 #1", { exact: true }).isVisible(), true, "unfinished alternative reappears without an unchecked ability");
      await close();
    }

    await open({ class: "bard", level: "6", "feat-choice-bard-level-4": "屬性值提升", __bardMagicalDiscoverySelection: [] });
    for (const [slot, cls, ring, spellId] of [[1, "wizard", "1", "shield"], [2, "cleric", "cantrips", "guidance"]]) {
      await modal.locator(`#bard-magical-discovery-${slot}-class`).selectOption(cls);
      await modal.locator(`#bard-magical-discovery-${slot}-ring`).selectOption(ring);
      await modal.locator(`#bard-magical-discovery-${slot}-spell`).selectOption(spellId);
      assert.equal(await modal.locator(`#bard-magical-discovery-${slot}-spell option[value="${spellId}"]`).textContent(), await page.evaluate(id => SpellCatalog.getSpell(id).nameZh, spellId));
    }
    await close();
    await roundTrip(async () => assert.equal(await page.inputValue("#bard-magical-discovery-1-spell"), "shield"));
    // 9 級起有 5 環法術位：魔法發現可選 5 環（原本寫死 1～4 環，選了也會被清掉）；降到 8 級保留選擇但不給予。
    await open({ class: "bard", level: "9", "feat-choice-bard-level-4": "屬性值提升", "feat-choice-bard-level-8": "屬性值提升", __bardMagicalDiscoverySelection: [] });
    assert.deepEqual(await modal.locator("#bard-magical-discovery-1-ring option").evaluateAll(options => options.map(option => option.value)), ["", "cantrips", "1", "2", "3", "4", "5"]);
    await modal.locator("#bard-magical-discovery-1-class").selectOption("wizard");
    await modal.locator("#bard-magical-discovery-1-ring").selectOption("5");
    await modal.locator("#bard-magical-discovery-1-spell").selectOption("cone-of-cold");
    await close();
    const discovered = () => page.evaluate(() => SpellManagement.getEntries().some(entry => entry.sourceKey === "class-bard-magical-discovery-1" && entry.spellId === "cone-of-cold"));
    await roundTrip(async () => {
      assert.equal(await page.evaluate(() => getBardMagicalDiscoverySelection()[0].spellId), "cone-of-cold", "a level 5 discovery survives save, JSON and share");
      assert.equal(await discovered(), true, "the level 5 discovery is always prepared");
    });
    await page.evaluate(() => applyStateObject({ ...collectStateObject(), level: "8" }));
    assert.equal(await page.evaluate(() => getBardMagicalDiscoverySelection()[0].spellId), "cone-of-cold", "lower level keeps the choice");
    assert.equal(await discovered(), false, "without a level 5 slot the discovery is not granted");
    // 20 級創世之言：始終準備律令醫療與律令死亡。
    await page.evaluate(() => applyStateObject({ ...collectStateObject(), level: "20" }));
    assert.deepEqual(await page.evaluate(() => SpellManagement.getEntries().filter(entry => entry.sourceKey.startsWith("class-bard-words-of-creation-")).map(entry => entry.spellId).sort()),
      ["power-word-heal", "power-word-kill"], "Words of Creation prepares both power words");
    await page.evaluate(() => applyStateObject({ ...collectStateObject(), level: "19" }));
    assert.equal(await page.evaluate(() => SpellManagement.getEntries().some(entry => entry.sourceKey.startsWith("class-bard-words-of-creation-"))), false);
    await open({ class: "druid", level: "3", "druid-land": "" });
    await modal.getByLabel("大地結社地貌", { exact: true }).selectOption("polar");
    assert.equal(await page.inputValue("#druid-land-control #druid-land"), "polar", "the linked terrain field edits the basic tab control immediately");
    await close();
    await page.evaluate(() => openCharacterFeatures("class"));
    const classModal = page.locator("#character-features-modal");
    const classLand = classModal.locator('section[data-feature-id="druid-circle-of-the-land-spells"] [data-class-feature-additional="druid-land"]').getByLabel("大地結社地貌", { exact: true });
    assert.equal(await classLand.inputValue(), "polar", "the class dialog shows the current terrain");
    await classLand.selectOption("arid");
    assert.equal(await page.inputValue("#druid-land"), "arid");
    // 職業圖示列在「職業」頁籤（「特性」頁籤是等級跳轉列）。
    const pickClassIn = async value => {
      await classModal.locator('[data-feature-tab="creation"]').click();
      await classModal.locator(`#character-features-picker [data-picker-value="${value}"]`).click();
      await classModal.locator('[data-feature-tab="class"]').click();
    };
    await pickClassIn("cleric");
    assert.equal(await classModal.locator('[data-class-feature-additional="druid-land"]').count(), 0, "other classes have no terrain field");
    await pickClassIn("druid");
    assert.equal(await classLand.inputValue(), "arid", "the terrain field remounts after the class dialog rerenders");
    await page.keyboard.press("Escape");
    await classModal.waitFor({ state: "detached" });
    assert.equal(await page.locator("#druid-land-control #druid-land").inputValue(), "arid", "the canonical control stays on the basic tab");
    await open({ class: "sorcerer", level: "6", "sorcerer-elemental-affinity-damage-type": "" });
    await modal.locator("#sorcerer-elemental-affinity-damage-type").selectOption("fire");
    assert.equal(await modal.locator("#metamagic-options-section").isVisible(), true);
    await modal.locator('input[data-metamagic-name]:enabled').nth(0).check();
    await modal.locator('input[data-metamagic-name]:enabled').nth(1).check();
    assert.equal(await page.evaluate(() => getClassFeatureChoiceIssues().some(issue => issue.reminderType === "metamagic")), false);
    await close();
    assert.equal(await page.locator("#character-features #metamagic-options-section").count(), 1);
    await open({ class: "warlock", level: "2" });
    assert.equal(await modal.locator("#eldritch-invocations-section").isVisible(), true);
    await modal.locator('input[data-invocation-name="遠古者的教誨"]').first().check();
    await modal.locator('#feat-choice-lessons-1').selectOption("魔法學徒");
    await modal.locator('[data-class-feature-additional="lessons-1"]').getByLabel("魔法學徒法表", { exact: true }).selectOption("wizard");
    assert.equal(await modal.locator('[data-class-feature-additional="lessons-1"]').getByLabel("一環法術", { exact: true }).isEnabled(), true, "invocation origin feats use the same live supplemental form");
    await close();
    assert.equal(await page.locator("#character-features #eldritch-invocations-section").count(), 1);

    await open({ class: "warlock", level: "2", __spellManagement: { version: 2, manual: false,
      entries: [{ spellId: "eldritch-blast", spellClass: "warlock", level: 0 }] } });
    await modal.locator('input[data-invocation-name="苦痛魔爆"]').first().check();
    await modal.getByLabel("苦痛魔爆：戲法 #1", { exact: true }).selectOption("eldritch-blast");
    assert.equal(await page.evaluate(() => getAgonizingBlastSelects()[0].value), "eldritch-blast", "invocation target can be completed inline");
    await close();
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    assert.equal(await page.evaluate(() => {
      document.getElementById("cha").value = "16";
      return buildPdfFieldPayload(collectStateObject({ includeDerivedSpellRows: true })).dmg_type_1;
    }), "1d10+3 力場", "the sheet's Agonizing Blast choice reaches the PDF damage row");

    const retainedChoices = { "class-paladin-blessed-warrior-cantrip-1": "guidance", "class-paladin-blessed-warrior-cantrip-2": "sacred-flame" };
    await page.evaluate(choices => {
      applyStateObject({ class: "paladin", level: "2", __spellManagement: { version: 2, manual: true, entries: [] },
        "paladin-blessed-warrior": true, "paladin-weapon-mastery-pick-1": "長劍", "paladin-weapon-mastery-pick-2": "標槍", __classFeatureCantrips: choices });
      openClassFeatureChoicePrompt(getMissingClassFeatureChoiceSections(), document.getElementById("level"));
    }, retainedChoices);
    assert.equal(await modal.count(), 0, "manual spell management does not prompt for hidden cantrip choices");
    await page.evaluate(() => openCharacterFeatures("class"));
    assert.equal(await page.locator("#character-features-modal .class-feature-additional-choices:visible").count(), 0);
    assert.equal(await page.locator("#character-features-modal .manual-spell-source-hint").count(), 0);
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(() => SpellManagement.collectClassFeatureCantrips()), retainedChoices, "manual mode retains hidden automatic choices");
    assert.equal(await page.evaluate(() => SpellManagement.getEntries().filter(entry => entry.sourceKey.includes("blessed-warrior")).length), 0);
    await roundTrip(async () => assert.equal(await page.evaluate(() => SpellManagement.collectClassFeatureCantrips()["class-paladin-blessed-warrior-cantrip-2"]), "sacred-flame"));
  } finally { await page.close(); }
  console.log("Class supplemental choices: live feat forms, all four class cantrip grants, discoveries, other class options, JSON/share/autosave, nested lookup and narrow layout passed.");
}

async function verifyFeatureReferences(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", hasTouch: true });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    const ruleCoverage = await page.evaluate(() => {
      const skills = ["體操", "馴獸", "奧祕", "運動", "欺瞞", "歷史", "洞悉", "威嚇", "調查",
        "醫藥", "自然", "察覺", "表演", "遊說", "宗教", "巧手", "隱匿", "生存", "求生", "醫學", "說服", "優勢", "劣勢", "抗性", "藉機攻擊"];
      const failures = [];
      const sources = [...Object.entries(classFeatures), ...Object.entries(raceText).map(([race, text]) => [race, text.html]),
        ["all skill references", `<p>${skills.map(skillTip).join("、")}</p>`],
        ["plain prose", `<p>${skills.filter(term => !["優勢", "劣勢"].includes(term)).join("、")}</p>`]];
      for (const [name, html] of sources) {
        const before = document.createElement("template");
        const after = document.createElement("template");
        before.innerHTML = html;
        after.innerHTML = highlightFeatureRuleTerms(html);
        if (before.content.textContent !== after.content.textContent) failures.push(`${name}: text changed`);
        const controls = root => Array.from(root.querySelectorAll("input, select, textarea"), el => el.outerHTML);
        if (JSON.stringify(controls(before.content)) !== JSON.stringify(controls(after.content))) failures.push(`${name}: controls changed`);
        if (after.content.querySelector("button button, select .skill-tip, .skill-tip .skill-tip")) failures.push(`${name}: nested control`);
        const skillLabels = root => Array.from(root.querySelectorAll(".skill-tip"), tip => tip.dataset.skill)
          .filter(term => !["優勢", "劣勢"].includes(term));
        if (JSON.stringify(skillLabels(before.content)) !== JSON.stringify(skillLabels(after.content))) failures.push(`${name}: skill references changed`);
        const walker = document.createTreeWalker(after.content, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const boldLabel = node.parentElement?.closest("strong, b");
          if (boldLabel && /[：:]\s*$/.test(boldLabel.textContent)) continue;
          if (!node.parentElement?.closest('h1, h2, h3, h4, h5, h6, a, button, select, textarea, .skill-tip, .beast-tip, [role="button"]')
            && /優勢|劣勢/.test(node.textContent)) failures.push(`${name}: unlinked advantage/disadvantage`);
        }
        for (const heading of after.content.querySelectorAll("h1, h2, h3, h4, h5, h6, strong, b")) {
          if ((/^H[1-6]$/.test(heading.tagName) || /[：:]\s*$/.test(heading.textContent))
            && heading.querySelector(".skill-tip")) failures.push(`${name}: linked heading ${heading.textContent}`);
        }
        for (const tip of after.content.querySelectorAll(".feature-rule-tip")) {
          if (!renderSkillPopupHtml(tip.dataset.skill, tip.dataset.condition)) failures.push(`${name}: missing explanation`);
        }
      }
      // 10 級擴充：自然守護（中毒）、返本歸元（魅惑、恐慌、中毒、力竭）、聖威懾敵與無畏靈氣（恐慌）、不知疲倦（力竭）、神出鬼沒（隱形）。
      // 11–20 級：持久狂暴（昏迷、失能）、懾人氣勢（恐慌）、卓越護體（失能）、詭詐打擊（昏迷、失明）、飄忽不定（失能）、自然聖域（失能）。
      const conditionCounts = {
        barbarian: 7, bard: 2, cleric: 3, druid: 3, fighter: 0, monk: 9,
        paladin: 13, ranger: 2, rogue: 8, sorcerer: 0, warlock: 2, wizard: 0,
        dragonborn: 1, dwarf: 1, elf: 1, gnome: 0, goliath: 2, halfling: 1, human: 0, orc: 0, tiefling: 0
      };
      for (const [name, expected] of Object.entries(conditionCounts)) {
        const html = highlightSpellNamesInClassFeature(classFeatures[name] || raceText[name]?.html);
        const template = document.createElement("template");
        template.innerHTML = html;
        const tips = template.content.querySelectorAll("button.condition-tip");
        if (tips.length !== expected) failures.push(`${name}: condition coverage ${tips.length}/${expected}`);
        if (template.content.querySelector("h3 .condition-tip, h4 .condition-tip, button button")) failures.push(`${name}: condition in heading/nested control`);
        if (highlightFeatureRuleTerms(html) !== html) failures.push(`${name}: repeated condition decoration`);
        for (const tip of tips) {
          const condition = getDndCondition(tip.dataset.condition);
          if (!condition || tip.textContent !== condition.zh) failures.push(`${name}: wrong condition key`);
        }
      }
      for (const name of Object.keys(getAllFeatRules())) {
        const raw = getFeatText(name).plain;
        const template = document.createElement("template");
        template.innerHTML = getFeatDescriptionHtml(name);
        const expected = name === "警覺" ? 1 : name === "擒抱者" ? 3 : name === "暗夜精魂恩惠" ? 1 : name === "跑酷高手" ? 1 : name === "生死之交" ? 1 : name === "鐵索使" ? 2 : 0;
        if (template.content.querySelectorAll("button.condition-tip").length !== expected) failures.push(`${name}: feat condition coverage`);
        if (template.content.querySelector("strong .feature-rule-tip, .feat-desc-title .feature-rule-tip, .feat-desc-subtitle .feature-rule-tip")) failures.push(`${name}: linked feat heading`);
        if (/<[^>]+>/.test(raw)) failures.push(`${name}: feat source must remain plain text`);
        if (template.content.textContent.replace(/\s/g, "") !== raw.replace(/\s/g, "")) failures.push(`${name}: feat text changed`);
        for (const tip of template.content.querySelectorAll(".feature-rule-tip")) {
          if (!renderSkillPopupHtml(tip.dataset.skill, tip.dataset.condition)) failures.push(`${name}: missing explanation for ${tip.textContent}`);
        }
        const walker = document.createTreeWalker(template.content.querySelector(".feat-desc-body"), NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (!node.parentElement.closest("strong, button") && /優勢|劣勢|藉機攻擊/.test(node.textContent)) failures.push(`${name}: unlinked rule term`);
        }
      }
      const finder = document.createElement("template");
      finder.innerHTML = getFeatDescriptionHtml("尋物好手");
      const finderSkills = Array.from(finder.content.querySelectorAll("button.skill-tip"), tip => tip.dataset.skill);
      if (JSON.stringify(finderSkills) !== JSON.stringify(["洞悉", "調查", "察覺"])) failures.push(`尋物好手: skill links ${finderSkills}`);
      for (const [name, count] of [["fighter", 2], ["monk", 2], ["ranger", 1], ["rogue", 1]]) {
        const template = document.createElement("template");
        template.innerHTML = highlightSpellNamesInClassFeature(classFeatures[name]);
        if (template.content.querySelectorAll('button[data-skill="藉機攻擊"]').length !== count) failures.push(`${name}: opportunity attack links`);
      }
      for (const condition of DND_CONDITIONS) {
        const tip = createDndConditionTip(condition.key);
        const template = document.createElement("template");
        template.innerHTML = renderSkillPopupHtml(null, condition.key);
        const effects = Array.from(template.content.querySelectorAll(".skill-popup-paragraph"), p => p.textContent);
        if (!tip || JSON.stringify(effects) !== JSON.stringify(condition.effects)) failures.push(`${condition.key}: canonical rules unavailable`);
      }
      if (createDndConditionTip("unknown") !== null || renderSkillPopupHtml(null, "unknown") !== "") failures.push("unknown condition key");
      if (createDndConditionTip("frightened", "恐懼").textContent !== "恐懼") failures.push("condition alias label");
      for (const [name, html, count] of [
        ["barbarian", classFeatures.barbarian, 1], ["ranger", classFeatures.ranger, 2],
        ["sorcerer", classFeatures.sorcerer, 1], ["warlock", classFeatures.warlock, 2],
        ["dragonborn", raceText.dragonborn.html, 1], ["tiefling", raceText.tiefling.html, 3]
      ]) {
        const template = document.createElement("template");
        template.innerHTML = highlightSpellNamesInClassFeature(html);
        if (template.content.querySelectorAll('button[data-skill="抗性"]').length !== count) failures.push(`${name}: resistance body links`);
      }
      if (!classFeatures.barbarian.includes("<strong>好處：</strong>")) failures.push("reckless attack label");
      const bard = document.createElement("template");
      bard.innerHTML = classFeatures.bard;
      if (!bard.content.querySelector('[data-feature-id="bard-countercharm"]').textContent.includes("使用：反應")) failures.push("countercharm label");
      const cleric = document.createElement("template");
      cleric.innerHTML = highlightSpellNamesInClassFeature(classFeatures.cleric);
      const mission = cleric.content.querySelector("#cleric-trickster").closest(".druid-mission-option");
      for (const skill of ["奧祕", "宗教"]) {
        if (!mission.querySelector(`button[data-skill="${skill}"]`)) failures.push(`cleric: missing ${skill} reference`);
      }
      const proseExamples = {
        bard: ["話語、音樂或表演"],
        druid: ["德魯伊操使自然魔法", "將心交給自然", "察覺與解讀", "檢定察覺訊息", "自然精魂", "自然恢復"],
        fighter: ["運動健將"],
        ranger: ["自然魔法", "察覺危險"],
        warlock: ["超自然契約", "超自然能力"],
        elf: ["自然與生命", "超自然的能力"],
        orc: ["其歷史"],
        tiefling: ["歷史印象"]
      };
      for (const [name, examples] of Object.entries(proseExamples)) {
        const template = document.createElement("template");
        template.innerHTML = highlightSpellNamesInClassFeature(classFeatures[name] || raceText[name]?.html);
        for (const phrase of examples) {
          const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
          let found = false;
          while (walker.nextNode()) {
            if (walker.currentNode.textContent.includes(phrase)
              && !walker.currentNode.parentElement?.closest(".skill-tip")) found = true;
          }
          if (!found) failures.push(`${name}: prose must remain unlinked: ${phrase}`);
        }
      }
      const once = highlightFeatureRuleTerms('<p>優勢與隱匿</p><button>劣勢</button><select><option>自然</option></select>');
      if (highlightFeatureRuleTerms(once) !== once) failures.push("duplicate decoration");
      return failures;
    });
    assert.deepEqual(ruleCoverage, [], "all class/race descriptions link explicit skills and preserve non-skill prose, text and controls");
    await page.locator("#class").selectOption("druid");
    await page.locator("#level").selectOption("3");
    const opener = page.locator('[data-character-features-tab="class"]');
    const modal = page.locator("#character-features-modal");
    const assertOnTop = async locator => {
      await locator.waitFor({ state: "visible" });
      assert.equal(await locator.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const x = Math.min(innerWidth - 1, rect.left + rect.width / 2);
        const y = Math.min(innerHeight - 1, rect.top + rect.height / 2);
        return !el.closest("[inert]") && el.contains(document.elementFromPoint(x, y));
      }), true, "reference must receive input above the ability dialog");
    };
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await opener.click();
      await modal.getByRole("tab", { name: "職業", exact: true }).click();
      await modal.locator("#classCreationInfo .skill-tip").first().click();
      await assertOnTop(page.locator("#skillPopup"));
      await page.locator("#skillPopup .close").click();
      await modal.getByRole("tab", { name: "特性", exact: true }).click();
      for (const [trigger, popup] of [[".skill-tip", "#skillPopup"], ['.beast-tip[data-beast="wolf"]', "#beastPopup"]]) {
        await modal.locator(`#classFeatures ${trigger}`).first().click();
        const reference = page.locator(popup);
        await assertOnTop(reference);
        assert.notEqual(await reference.locator(".content").textContent(), "");
        await reference.locator(".close").click();
        assert.equal(await reference.isVisible(), false);
        assert.equal(await modal.isVisible(), true);
        await modal.locator(`#classFeatures ${trigger}`).first().click();
        await assertOnTop(reference);
        await page.keyboard.press("Escape");
        assert.equal(await reference.isVisible(), false);
        assert.equal(await modal.isVisible(), true, "Escape dismisses a reference without closing abilities");
      }
      const spellTrigger = modal.locator("#classFeatures .spell-highlight-action").first();
      await spellTrigger.click();
      const spell = page.locator("#quick-build-spell-detail");
      await assertOnTop(spell.locator(".quick-build-spell-detail-shell"));
      assert.equal(await spell.locator(".quick-build-spell-detail-close").evaluate(el => el === document.activeElement), true);
      await spell.locator(".quick-build-spell-prepare-cancel").click();
      assert.equal(await modal.isVisible(), true);
      assert.equal(await spellTrigger.evaluate(el => el === document.activeElement), true);
      await spellTrigger.click();
      await page.keyboard.press("Escape");
      assert.equal(await spell.isVisible(), false);
      assert.equal(await modal.isVisible(), true, "Escape closes only the spell reference");
      await modal.locator('#classFeatures .beast-tip[data-beast="wolf"]').first().click();
      await modal.locator(".app-dialog__close").click();
      assert.equal(await page.locator("#beastPopup").isVisible(), false);
      assert.equal(await page.locator("#skillPopup, #beastPopup").evaluateAll(popups => popups.every(el => el.parentElement === document.body && !el.inert)), true);
      await page.evaluate(() => showTab("skills"));
      await page.locator('#tab-skills .skill-tip[data-skill="運動"]').click();
      await assertOnTop(page.locator("#skillPopup"));
      await page.locator("#skillPopup .close").click();
      await page.evaluate(() => showTab("basic"));
    }
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => applyStateObject({ class: "rogue", level: "3", race: "elf" }));
      await opener.click();
      await modal.getByRole("tab", { name: "特性", exact: true }).click();
      for (const [term, expected] of [["優勢", "取較高的結果"], ["劣勢", "取較低的結果"], ["巧手", "扒竊"]]) {
        const trigger = modal.locator(`#classFeatures button[data-skill="${term}"]`).first();
        await trigger.focus();
        assert.equal(await trigger.evaluate(el => getComputedStyle(el).textDecorationLine), "underline");
        await trigger.press("Enter");
        await assertOnTop(page.locator("#skillPopup"));
        assert.match(await page.locator("#skillPopup .content").textContent(), new RegExp(expected));
        const bounds = await page.locator("#skillPopup").boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width, "rule popup fits viewport");
        await page.keyboard.press("Escape");
        assert.equal(await page.locator("#skillPopup").isVisible(), false);
        assert.equal(await modal.isVisible(), true);
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      }
      await modal.getByRole("tab", { name: "種族", exact: true }).click();
      await modal.locator('#raceFeatures button[data-skill="優勢"]').first().click();
      await assertOnTop(page.locator("#skillPopup"));
      await page.locator("#skillPopup .close").click();
      await modal.locator('#raceFeatures button[data-skill="求生"]').click();
      assert.match(await page.locator("#skillPopup .content").textContent(), /追蹤足跡/);
      await modal.locator(".app-dialog__close").click();
      assert.equal(await page.locator("#skillPopup").isVisible(), false);
      await page.evaluate(() => applyStateObject({ class: "barbarian", level: "2", race: "dragonborn" }));
      await opener.click();
      for (const [tab, container] of [["特性", "#classFeatures"], ["種族", "#raceFeatures"]]) {
        await modal.getByRole("tab", { name: tab, exact: true }).click();
        const trigger = modal.locator(`${container} button[data-skill="抗性"]`).first();
        await trigger.focus();
        await trigger.press("Enter");
        await assertOnTop(page.locator("#skillPopup"));
        assert.match(await page.locator("#skillPopup .content").textContent(), /傷害減半/);
        await page.keyboard.press("Escape");
        assert.equal(await page.locator("#skillPopup").isVisible(), false);
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      }
      await modal.locator(".app-dialog__close").click();
    }
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 600 });
      await page.evaluate(() => applyStateObject({ class: "barbarian", level: "6", race: "halfling" }));
      await opener.click();
      for (const [tab, key] of [["特性", "incapacitated"], ["特性", "charmed"], ["特性", "frightened"], ["種族", "frightened"]]) {
        await modal.getByRole("tab", { name: tab, exact: true }).click();
        const trigger = modal.locator(`button.condition-tip[data-condition="${key}"]:visible`).first();
        await trigger.focus();
        await trigger.press("Enter");
        const popup = page.locator("#skillPopup");
        await assertOnTop(popup);
        assert.deepEqual(await popup.locator(".skill-popup-paragraph").allTextContents(),
          await page.evaluate(key => getDndCondition(key).effects, key));
        const bounds = await popup.boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 600);
        await page.keyboard.press("Escape");
        assert.equal(await popup.isVisible(), false);
        assert.equal(await modal.isVisible(), true);
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
        await trigger.press("Space");
        await popup.getByRole("button", { name: "關閉說明" }).click();
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      }
      await modal.getByRole("tab", { name: "特性", exact: true }).click();
      await modal.locator("#feat-choice-barbarian-level-4").selectOption("擒抱者");
      const featView = modal.locator('[data-feat-choice="barbarian-level-4"] .feat-choice-view');
      await featView.click();
      const feat = page.locator('.app-dialog[data-variant="feat-detail"]');
      const trigger = feat.locator("button.condition-tip").first();
      if (width === 320) await trigger.tap();
      else await trigger.click();
      await assertOnTop(page.locator("#skillPopup"));
      await page.keyboard.press("Escape");
      assert.equal(await feat.isVisible(), true);
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      await trigger.click();
      await feat.locator(".app-dialog__close").click();
      assert.equal(await page.locator("#skillPopup").isVisible(), false);
      assert.equal(await featView.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.locator("#skillPopup").evaluate(el => el.parentElement.id === "character-features-modal" && !el.closest("[inert]")), true);
      await modal.locator(".app-dialog__close").click();
      assert.equal(await page.locator("#skillPopup").evaluate(el => el.parentElement === document.body && !el.inert), true);
      const mainTrigger = page.locator('#feats-area button.condition-tip[data-condition="grappled"]').first();
      await mainTrigger.click();
      await assertOnTop(page.locator("#skillPopup"));
      await page.locator("#skillPopup .close").click();
      assert.equal(await mainTrigger.evaluate(el => el === document.activeElement), true);
    }
    await page.evaluate(() => {
      const draft = quickBuild.createDraft();
      draft.choices.background = "soldier";
      draft.choices.race = "human";
      draft.choices.raceOptions = { feat: "警覺" };
      draft.ui.currentStepId = "race";
      dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft));
      quickBuild.open();
    });
    await page.locator("[data-race-feat-view]").click();
    const quickDetail = page.locator("#quick-build-spell-detail");
    const quickTip = quickDetail.locator("button.condition-tip");
    await quickTip.tap();
    await assertOnTop(page.locator("#skillPopup"));
    await page.keyboard.press("Escape");
    assert.equal(await quickDetail.isVisible(), true);
    assert.equal(await quickTip.evaluate(el => el === document.activeElement), true);
    await quickDetail.locator(".quick-build-spell-detail-close").click();
    await page.locator("#quick-build-wizard .quick-build-close").click();
    // 快速創角的種族完整能力與 1 級能力「查看」直接顯示內容檔 HTML：狀態標記須換成按鈕，關閉說明後焦點回到觸發的狀態連結。
    for (const [stepId, viewSelector, key] of [
      ["race", "[data-race-detail-view]", "poisoned"],
      ["level-one", '[data-level-one-feature-view="barbarian-rage"]', "incapacitated"]
    ]) {
      await page.evaluate(stepId => {
        const draft = quickBuild.createDraft();
        Object.assign(draft.choices, { background: "soldier", race: "dwarf", class: "barbarian" });
        draft.ui.currentStepId = stepId;
        dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft));
        quickBuild.open();
      }, stepId);
      await page.locator(viewSelector).click();
      assert.equal(await quickDetail.locator("span.condition-tip").count(), 0, `${stepId}: undecorated condition`);
      const tip = quickDetail.locator(`button.condition-tip[data-condition="${key}"]`).first();
      await tip.focus();
      await tip.press("Enter");
      await assertOnTop(page.locator("#skillPopup"));
      await page.keyboard.press("Escape");
      assert.equal(await quickDetail.isVisible(), true, `${stepId}: Escape keeps detail open`);
      assert.equal(await tip.evaluate(el => el === document.activeElement), true, `${stepId}: Escape restores focus`);
      await tip.click();
      await page.locator("#skillPopup .close").click();
      assert.equal(await tip.evaluate(el => el === document.activeElement), true, `${stepId}: close restores focus`);
      await quickDetail.locator(".quick-build-spell-detail-close").click();
      await page.locator("#quick-build-wizard .quick-build-close").click();
    }
    console.log("Ability references: canonical condition coverage, spells, skills and druid beasts; close, Escape, keyboard, focus and reused popups passed on desktop/mobile.");
  } finally { await page.close(); }
}

async function verifyAdventureJournal(browser, url) {
  const legacyKey = "dnd.adventureJournal.v1";
  const fixture = { kind: "twd20-adventure-journal", version: 1, entries: [
    { id: "internal-only-id", characterName: "角色甲", classLevel: "遊俠 3 級", race: "精靈", adventureDate: "2026-10-01", adventureName: "森林調查", dmName: "DM Alpha", notes: "遇見銀龍與商人", gold: 123, downtime: 2, magicItems: "月光之劍" },
    { id: "second", characterName: "角色乙", classLevel: "法師 5 級", race: "人類", adventureDate: "", adventureName: "", dmName: "DM Beta", notes: "沒有龍", gold: null, downtime: null, magicItems: "", alFormat: true, totalGold: 567, totalDowntime: 8, totalMagicItems: 1, storyRewards: [{ title: "銀龍盟友", content: "獲得港口通行權" }] }
  ] };
  const open = async page => {
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    if (!await page.locator("#adventure-journal-btn").isVisible()) await page.locator("#utility-menu-toggle").click();
    await page.locator("#adventure-journal-btn").click();
    await page.waitForFunction(() => document.querySelector("#adventure-journal")?.getAttribute("aria-busy") === "false");
  };
  const action = (page, name) => page.locator(`#adventure-journal [data-journal-action="${name}"]`);
  const readBook = page => page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("twd20-adventure-journal", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("books", "readonly");
      const read = tx.objectStore("books").get("main");
      tx.oncomplete = () => { db.close(); resolve(read.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
  const seed = async page => {
    await page.goto(url);
    await page.evaluate(({ key, data }) => dndStorage.setItem(key, JSON.stringify(data)), { key: legacyKey, data: fixture });
  };
  const search = async (page, value, enter = false) => {
    await page.locator("#journal-search").fill(value);
    if (enter) await page.locator("#journal-search").press("Enter");
    else await page.locator(".journal-search-controls button[type=submit]").click();
  };
  const download = async page => {
    const pending = page.waitForEvent("download");
    await action(page, "export").click();
    const file = await pending;
    const text = fs.readFileSync(await file.path(), "utf8");
    await file.delete();
    return text;
  };
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await seed(page);
    const character = await page.evaluate(() => ({ state: collectStateObject(), share: collectShareState() }));
    await open(page);
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), legacyKey), null, "migration removes legacy only after commit");
    const migrated = await readBook(page);
    assert.equal(migrated.book.version, 1);
    assert.equal(migrated.book.entries[0].notes, fixture.entries[0].notes);
    assert.deepEqual(migrated.book.entries[0].storyRewards, [], "old JSON without AL fields remains compatible");
    await action(page, "toggle-search").click();
    assert.equal(await page.locator("#journal-search").evaluate(el => el === document.activeElement), true);
    await search(page, "銀龍", true);
    assert.equal(await page.locator(".journal-search-summary").textContent(), "找到 2 頁");
    assert.deepEqual(await page.locator(".journal-search-result").allTextContents(), ["1 | 2026-10-01 | 森林調查", "2 | 未填日期 | 未命名冒險"]);
    await page.locator(".journal-search-result").nth(1).click();
    assert.match(await page.locator(".journal-page-count").textContent(), /第 2 頁/);
    assert.equal(await page.locator("#journal-search-panel").isVisible(), false);
    await action(page, "toggle-search").click();
    assert.equal(await page.locator("#journal-search").inputValue(), "銀龍");
    assert.equal(await page.locator(".journal-search-result").count(), 2);
    for (const [query, count] of [[" ALPHA ", 1], ["港口", 1], ["123", 1], ["567", 1], ["遊俠", 1], ["月光", 1], ["2026-10", 1], ["internal-only-id", 0], ["adventureName", 0]]) {
      await search(page, query);
      assert.equal(await page.locator(".journal-search-result").count(), count, `full-text search: ${query}`);
    }
    await search(page, "銀龍");
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      for (const theme of ["light", "dark"]) {
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
        assert.equal(await page.locator(".journal-shell").evaluate(el => el.scrollWidth <= el.clientWidth), true, `journal fits ${width} ${theme}`);
        assert.equal(await page.locator(".journal-body").evaluate(el => el.scrollWidth <= el.clientWidth), true);
        assert.equal(await page.locator(".journal-header").evaluate(el => {
          const header = el.getBoundingClientRect();
          const toolbar = el.querySelector(".journal-toolbar").getBoundingClientRect();
          const close = el.querySelector('[data-journal-action="close"]').getBoundingClientRect();
          const size = parseFloat(getComputedStyle(el).getPropertyValue("--journal-tool-size"));
          return toolbar.left >= header.left && toolbar.right <= close.left
            && close.right <= header.right && size >= 40 && close.width >= size && close.height >= size;
        }), true, "scrollable toolbar fits beside the fixed close button");
        for (const tool of ["add", "delete", "toggle-search", "import", "export"]) {
          await action(page, tool).focus();
          await action(page, tool).evaluate(button => button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" }));
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          assert.equal(await action(page, tool).evaluate(button => {
            const rect = button.getBoundingClientRect();
            const toolbar = button.closest(".journal-toolbar").getBoundingClientRect();
            const size = parseFloat(getComputedStyle(button.closest(".journal-header")).getPropertyValue("--journal-tool-size"));
            return document.activeElement === button && size >= 40 && rect.width >= size && rect.height >= size
              && rect.left >= toolbar.left && rect.right <= toolbar.right;
          }), true, `${tool} retains focus and fits after scrolling the toolbar`);
        }
        assert.equal(await page.locator("#journal-search").evaluate(el => el.getBoundingClientRect().width >= 160), true, "search button must leave usable input width");
        if (process.env.DND_UI_SCREENSHOT_DIR && theme === "light") {
          fs.mkdirSync(process.env.DND_UI_SCREENSHOT_DIR, { recursive: true });
          await page.locator(".journal-shell").screenshot({ path: path.join(process.env.DND_UI_SCREENSHOT_DIR, `journal-${width}.png`) });
        }
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".journal-search-result").first().click();
    await action(page, "edit").click();
    await page.locator("#journal-notes").fill("編輯中新增的關鍵字");
    await action(page, "toggle-search").click();
    await page.locator(".journal-search-clear").click();
    assert.equal(await page.locator("#journal-search").inputValue(), "");
    assert.equal(await page.locator("#journal-search").evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator(".journal-form").count(), 1, "clear preserves editing");
    await search(page, "   ", true);
    assert.equal(await page.locator(".journal-form").count(), 1, "empty search does not save");
    await page.locator("#journal-search").fill("關鍵字");
    await page.locator("#journal-search").dispatchEvent("compositionstart");
    await page.locator("#journal-search").press("Enter");
    assert.equal(await page.locator(".journal-form").count(), 1, "IME Enter does not save");
    await page.locator("#journal-search").dispatchEvent("compositionend");
    await page.waitForTimeout(70);
    await page.locator("#journal-search").press("Enter");
    await page.locator(".journal-form").waitFor({ state: "detached" });
    assert.equal((await readBook(page)).book.entries[0].notes, "編輯中新增的關鍵字");
    assert.equal(await page.locator(".journal-search-result").count(), 1);
    await action(page, "add").click();
    await page.locator("#journal-adventureName").fill("新頁關鍵字");
    await search(page, "關鍵字", true);
    await page.locator(".journal-form").waitFor({ state: "detached" });
    assert.equal((await readBook(page)).book.entries.length, 3, "search commits a new page");
    assert.equal(await page.locator(".journal-search-result").count(), 2);
    const saved = (await readBook(page)).book;
    assert.deepEqual(JSON.parse(await download(page)), saved, "export has only compatible v1 JSON, no storage metadata");
    assert.deepEqual(await page.evaluate(() => ({ state: collectStateObject(), share: collectShareState() })), character, "journal/search excluded from character JSON and sharing");
    assert.equal(await page.evaluate(() => Object.keys(JSON.parse(dndStorage.getItem("dndchar_autosave_v1") || "{}")).some(key => key.startsWith("journal-"))), false, "journal inputs excluded from autosave");
    await action(page, "close").click();
    await open(page);
    await action(page, "toggle-search").click();
    assert.equal(await page.locator("#journal-search").inputValue(), "", "close clears search state");
    await page.reload();
    await open(page);
    assert.equal((await readBook(page)).book.entries.length, 3, "IndexedDB survives reload");
    await page.locator("#journal-import-file").setInputFiles({ name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(fixture)) });
    await page.getByRole("button", { name: "取代整本日誌", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".journal-page-count").textContent.includes("共 2 頁"));
    await action(page, "toggle-search").click();
    await search(page, "銀龍");
    await action(page, "delete").click();
    await page.getByRole("button", { name: "刪除此頁", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".journal-page-count").textContent.includes("共 1 頁"));
    assert.equal(await page.locator(".journal-search-result").textContent(), "1 | 未填日期 | 未命名冒險", "deletion refreshes result page numbers");
    await action(page, "edit").click();
    await page.locator("#journal-notes").fill("失敗時必須保留");
    await page.evaluate(() => {
      window.journalOriginalPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const request = window.journalOriginalPut.apply(this, args);
        if (this.name === "books") this.transaction.abort();
        return request;
      };
    });
    await search(page, "失敗", true);
    await page.waitForFunction(() => document.querySelector("#adventure-journal").getAttribute("aria-busy") === "false");
    assert.equal(await page.locator("#journal-notes").inputValue(), "失敗時必須保留");
    assert.equal((await readBook(page)).book.entries[0].notes, "沒有龍", "aborted write does not change persisted book");
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.journalOriginalPut; });
    await search(page, "失敗", true);
    await page.locator(".journal-form").waitFor({ state: "detached" });
    assert.equal((await readBook(page)).book.entries[0].notes, "失敗時必須保留", "save can retry after failure");
    await action(page, "edit").click();
    await page.locator("#journal-adventureDate").fill("10000-01-01");
    await search(page, "失敗", true);
    assert.equal(await page.locator(".journal-form").count(), 1, "invalid date prevents search/save");
    assert.equal((await readBook(page)).book.entries[0].adventureDate, "");
    await page.locator("#journal-adventureDate").fill("2026-10-06");
    await search(page, "失敗", true);
    await page.locator(".journal-form").waitFor({ state: "detached" });
    console.log("Journal: migration, JSON roundtrip, full-text/IME search, save-before-search, navigation, deletion, isolation, responsive layout and write failure/retry passed.");
  } finally { await page.close(); }

  for (const failure of ["unavailable", "migration", "invalid"]) {
    const page = await newUiPage(browser);
    try {
      await seed(page);
      if (failure === "unavailable") await page.evaluate(() => {
        window.journalOriginalOpen = IDBFactory.prototype.open;
        IDBFactory.prototype.open = () => { throw new DOMException("denied", "SecurityError"); };
      });
      if (failure === "migration") await page.evaluate(() => {
        window.journalOriginalPut = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          const request = window.journalOriginalPut.apply(this, args);
          if (this.name === "books") this.transaction.abort();
          return request;
        };
      });
      if (failure === "invalid") await page.evaluate(key => dndStorage.setItem(key, "{broken JSON"), legacyKey);
      await open(page);
      assert.equal(await page.evaluate(key => dndStorage.getItem(key), legacyKey), failure === "invalid" ? "{broken JSON" : JSON.stringify(fixture), `${failure}: original preserved`);
      assert.equal(await action(page, "add").isDisabled(), true);
      const backup = await download(page);
      if (failure === "invalid") assert.equal(backup, "{broken JSON", "invalid data can be exported verbatim");
      else assert.equal(JSON.parse(backup).entries[0].notes, fixture.entries[0].notes);
      if (failure === "invalid") {
        await page.locator("#journal-import-file").setInputFiles({ name: "recovery.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(fixture)) });
        await page.getByRole("button", { name: "取代整本日誌", exact: true }).click();
      } else {
        await page.evaluate(() => {
          if (window.journalOriginalOpen) IDBFactory.prototype.open = window.journalOriginalOpen;
          if (window.journalOriginalPut) IDBObjectStore.prototype.put = window.journalOriginalPut;
        });
        await action(page, "retry-load").click();
      }
      await page.waitForFunction(() => !document.querySelector('[data-journal-action="add"]').disabled);
      assert.equal((await readBook(page)).book.entries.length, 2);
      assert.equal(await page.evaluate(key => dndStorage.getItem(key), legacyKey), null);
    } finally { await page.close(); }
  }
  console.log("Journal: unavailable IndexedDB, aborted migration and malformed legacy backup/recovery passed.");

  const concurrentContext = await browser.newContext();
  const concurrent = await concurrentContext.newPage();
  concurrent.setDefaultTimeout(10000);
  concurrent.on("pageerror", error => browserErrors.push(String(error)));
  try {
    await seed(concurrent);
    const other = await concurrent.context().newPage();
    other.setDefaultTimeout(10000);
    other.on("pageerror", error => browserErrors.push(String(error)));
    try {
      await other.goto(url);
      await Promise.all([open(concurrent), open(other)]);
      assert.equal((await readBook(concurrent)).revision, 1, "concurrent migration writes once");
      await action(concurrent, "edit").click();
      await concurrent.locator("#journal-notes").fill("先完成儲存");
      await action(concurrent, "save").click();
      await concurrent.locator(".journal-form").waitFor({ state: "detached" });
      await action(other, "edit").click();
      await other.locator("#journal-notes").fill("另一分頁尚未儲存");
      await action(other, "save").click();
      await other.waitForFunction(() => document.querySelector("#adventure-journal").getAttribute("aria-busy") === "false");
      assert.equal(await other.locator("#journal-notes").inputValue(), "另一分頁尚未儲存");
      assert.equal((await readBook(other)).book.entries[0].notes, "先完成儲存", "stale tab cannot overwrite a newer book");
    } finally { await other.close(); }
  } finally { await concurrentContext.close(); }

  const large = await newUiPage(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await large.goto(url);
    const bulk = { ...fixture, entries: Array.from({ length: 1000 }, (_, index) => ({ ...fixture.entries[0], id: `bulk-${index}`, adventureName: `第${index + 1}場冒險：${"長名稱".repeat(12)}`, notes: `${"旅途紀錄".repeat(250)}共同關鍵字` })) };
    await large.evaluate(({ key, data }) => dndStorage.setItem(key, JSON.stringify(data)), { key: legacyKey, data: bulk });
    await open(large);
    await action(large, "toggle-search").tap();
    assert.equal(await large.locator("#journal-search").getAttribute("enterkeyhint"), "search");
    await large.locator("#journal-search").fill("共同關鍵字");
    const duration = await large.evaluate(() => {
      const start = performance.now();
      document.querySelector(".journal-search-controls").requestSubmit();
      return performance.now() - start;
    });
    assert.equal(await large.locator(".journal-search-summary").textContent(), "找到 1000 頁");
    assert.equal(await large.locator(".journal-search-result").count(), 50, "large results render in batches");
    assert.equal(await large.locator(".journal-body").evaluate(el => el.scrollWidth <= el.clientWidth), true, "long result names wrap on mobile");
    await action(large, "search-more").tap();
    assert.equal(await large.locator(".journal-search-result").count(), 100);
    await large.locator(".journal-search-result").nth(70).tap();
    assert.match(await large.locator(".journal-page-count").textContent(), /第 71 頁/);
    console.log(`Journal: concurrent migration/conflict protection and mobile 1,000-page search passed (${duration.toFixed(1)} ms for initial scan/render in this desktop browser).`);
  } finally { await large.close(); }
}

// Other classes' choices live only in dnd.classOptionMemories.v1; the sheet, autosave, JSON and share keep the current class.
async function verifyAutoCalculatedChecks(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  const MARK = "__autoCalculatedChecks";
  const MEMORY = "dnd.classOptionMemories.v1";
  const TOGGLE = "auto-calculate-key-stats-toggle";
  const value = id => page.evaluate(id => {
    const control = document.getElementById(id);
    return control.type === "checkbox" ? control.checked : control.value;
  }, id);
  const values = ids => Promise.all(ids.map(value));
  const set = (id, next, type = "change") => page.evaluate(({ id, next, type }) => {
    const control = document.getElementById(id);
    control.value = next;
    control.dispatchEvent(new Event(type, { bubbles: true }));
  }, { id, next, type });
  const tick = id => page.evaluate(id => document.getElementById(id).click(), id);
  // Native keyboard selection is a trusted player change, which is what class memory listens to.
  const chooseAsPlayer = async (id, next) => {
    await page.evaluate(() => showTab("basic"));
    const key = await page.evaluate(({ id, next }) => {
      const select = document.getElementById(id);
      const index = Array.from(select.options).findIndex(option => option.value === next);
      if (index < 0) throw new Error(`Missing option ${id}: ${next}`);
      select.selectedIndex = index === 0 ? 1 : index - 1;
      return index === 0 ? "ArrowUp" : "ArrowDown";
    }, { id, next });
    await page.locator(`#${id}`).focus();
    await page.keyboard.press(key);
    assert.equal(await page.locator(`#${id}`).inputValue(), next);
  };
  const ready = () => page.waitForFunction(() => window.TabletopMode && window.ClassOptionMemory && derivedChecksReady);
  const reminders = () => page.evaluate(() => buildPdfPrecheckMessages().map(entry => entry.message));
  try {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
    await page.goto(url);
    await ready();
    await page.locator("#legal-close-btn").click();
    await page.evaluate(() => window.onboardingTour?.finish?.());

    // A new blank character starts automatic, read-only and without calculate buttons or hints.
    assert.deepEqual(await page.evaluate(toggle => ({
      auto: document.getElementById(toggle).checked,
      readOnly: [document.getElementById("skill-隱匿").readOnly, document.getElementById("save-dex").readOnly],
      aria: document.getElementById("skill-隱匿").getAttribute("aria-readonly"),
      tabIndex: document.getElementById("save-dex").tabIndex,
      buttons: Array.from(document.querySelectorAll("#tab-skills .skill-calc-button"), button => button.hidden),
      hints: document.querySelectorAll("#tab-skills .skill-action-hint").length,
      label: document.getElementById(toggle).closest("label").textContent.trim()
    }), TOGGLE), { auto: true, readOnly: [true, true], aria: "true", tabIndex: -1, buttons: [true, true], hints: 0, label: "自動計算" });

    // Blank abilities stay blank instead of showing +0.
    assert.deepEqual(await values(["skill-運動", "save-str", "passive-perception"]), ["", "", ""], "blank abilities leave blank values");
    await set("str", "14", "input");
    assert.deepEqual(await values(["skill-運動", "save-str", "skill-隱匿", "save-dex"]), ["+2", "+2", "", ""], "only the filled ability is calculated");
    assert.ok((await reminders()).includes("技能加值有空白"), "the blank value reminder stays");

    // Every keystroke of an ability updates the numbers.
    await page.evaluate(() => showTab("basic"));
    await page.locator("#dex").focus();
    await page.keyboard.press("1");
    assert.deepEqual(await values(["skill-隱匿", "save-dex"]), ["-5", "-5"], "first keystroke updates");
    await page.keyboard.press("6");
    assert.deepEqual(await values(["skill-隱匿", "save-dex"]), ["+3", "+3"], "second keystroke updates");
    for (const [id, score] of [["con", "14"], ["int", "12"], ["wis", "13"], ["cha", "8"]]) await set(id, score, "input");
    assert.equal(await value("passive-perception"), "11", "passive perception follows the skill");

    // Class picks its saves; level moves the proficiency bonus.
    await set("class", "rogue");
    await set("level", "4");
    assert.deepEqual(await values(["prof-dex", "prof-int", "save-dex", "save-int", "save-str"]), [true, true, "+5", "+3", "+2"], "class sets saves");
    await set("level", "5");
    assert.deepEqual(await values(["save-dex", "save-int"]), ["+6", "+4"], "level updates saves immediately");
    await set("level", "4");

    // Skill ranks and save ticks apply as soon as they change.
    await tick("prof-隱匿");
    assert.equal(await value("skill-隱匿"), "+5", "proficiency applies immediately");
    await tick("exp-隱匿");
    assert.deepEqual(await values(["prof-隱匿", "exp-隱匿", "skill-隱匿"]), [false, true, "+7"], "expertise applies immediately");
    await tick("prof-察覺");
    assert.deepEqual(await values(["skill-察覺", "passive-perception"]), ["+3", "13"], "perception rank updates the passive value");
    await tick("prof-wis");
    assert.deepEqual(await values(["prof-wis", "save-wis"]), [true, "+3"], "manual save ticks count");
    await page.evaluate(() => fillSaves());
    assert.deepEqual(await values(["prof-wis", "prof-dex", "save-wis"]), [true, true, "+3"], "calculating no longer clears save ticks");

    // Changing class swaps only the class saves; picking no class changes nothing.
    await set("class", "fighter");
    assert.deepEqual(await values(["prof-str", "prof-con", "prof-dex", "prof-int", "prof-wis"]), [true, true, false, false, true], "class swap keeps the manual tick");
    assert.deepEqual(await values(["save-str", "save-dex", "save-wis"]), ["+4", "+3", "+3"]);
    await set("class", "");
    assert.deepEqual(await values(["prof-str", "prof-con", "prof-wis"]), [true, true, true], "no class leaves save ticks alone");
    await set("class", "cleric");
    assert.deepEqual(await values(["prof-str", "prof-con", "prof-wis", "prof-cha"]), [false, false, true, true], "the previous class is still removed after a blank pick");

    // Class options with a check bonus apply immediately, and saved data holds the new numbers.
    assert.equal(await value("skill-宗教"), "+1");
    await page.evaluate(() => document.getElementById("cleric-trickster").click());
    assert.equal(await value("skill-宗教"), "+2", "grants.checkBonus applies immediately");
    assert.equal((await page.evaluate(() => collectStateObject()))["skill-宗教"], "+2", "collected state holds the new number");
    await page.waitForFunction(() => JSON.parse(dndStorage.getItem(AUTO_SAVE_KEY) || "{}")["skill-宗教"] === "+2");
    const savedState = await page.evaluate(() => JSON.parse(dndStorage.getItem(AUTO_SAVE_KEY)));
    assert.equal(savedState[MARK], true, "autosave carries the marker");
    assert.equal((await page.evaluate(() => collectShareState()))[MARK], true, "share data carries the marker");

    // Tabletop mode shows new numbers on the next frame.
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    await set("dex", "20", "input");
    await page.waitForFunction(() => Array.from(document.querySelectorAll("#tabletop-skill-values .tabletop-skill-value"))
      .some(item => item.textContent.includes("體操") && item.querySelector(".tabletop-skill-value__value").textContent === "+5"));
    await page.evaluate(() => TabletopMode.setMode("sheet"));

    // Parsing accepts full-width digits and signs without reading text as zero.
    assert.deepEqual(await page.evaluate(() => [
      parseSignedValue("＋３"), parseSignedValue("－３"), parseSignedValue("−３"), parseSignedValue("１２"), parseSignedValue("abc"),
      parseExactSignedValue("＋３"), parseExactSignedValue("abc"), parseExactSignedValue(""), normalizeSignedValueText("＋１２"), normalizeSignedValueText("－　３"), normalizeSignedValueText("abc")
    ]), [3, -3, -3, 12, 0, 3, null, null, "+12", "-3", "abc"]);

    // Every load path judges old data the same way, and only after everything is restored.
    const base = { class: "rogue", level: "4", race: "human", background: "soldier", str: "10", dex: "16", con: "14", int: "12", wis: "13", cha: "8",
      [TOGGLE]: true, "prof-dex": true, "prof-int": true, "prof-隱匿": true, "prof-察覺": true };
    const stats = () => page.evaluate(toggle => ({
      auto: document.getElementById(toggle).checked,
      readOnly: document.getElementById("skill-隱匿").readOnly,
      buttons: Array.from(document.querySelectorAll("#tab-skills .skill-calc-button"), button => button.hidden),
      keyStats: ["hp-display", "ac-display", "initiative-input", "speed-display"].map(id => document.getElementById(id).value)
    }), TOGGLE);
    const cases = [
      ["blank", base, { auto: true, values: { "skill-隱匿": "+5", "save-dex": "+5", "skill-運動": "0", "passive-perception": "13" } }],
      ["never calculated", { ...base, "prof-dex": false, "prof-int": false }, { auto: true, values: { "prof-dex": true, "prof-int": true, "save-dex": "+5" } }],
      // 法術數值在自動計算時唯讀：開關仍開著就換成計算結果（感知 13、熟練 +2）。
      ["matches the new calculation", { ...base, "skill-隱匿": "+5", "save-dex": "+5", "skill-運動": "0", "spellcasting-ability": "wis", "spell-save-dc": "99", "spell-attack-bonus": "+9" }, { auto: true, values: { "skill-隱匿": "+5", "save-dex": "+5", "skill-歷史": "+1", "spell-adjustment": "+1", "spell-save-dc": "11", "spell-attack-bonus": "+3" } }],
      ["matches the old calculation", { ...base, cha: "", "skill-欺瞞": "0", "save-cha": "0", "prof-wis": true, "save-wis": "+1" }, { auto: true, values: { "skill-欺瞞": "", "save-cha": "", "save-wis": "+3" } }],
      ["differs", { ...base, "skill-隱匿": "+9", "save-dex": "+5", "skill-歷史": "+1" }, { auto: false, values: { "skill-隱匿": "+9", "save-dex": "+5", "skill-歷史": "+1", "skill-運動": "", "save-int": "" } }],
      ["text is not zero", { ...base, "skill-運動": "abc" }, { auto: false, values: { "skill-運動": "abc" } }],
      ["full-width matches", { ...base, "skill-隱匿": "＋５", "save-str": "０", "skill-察覺": "＋３" }, { auto: true, values: { "skill-隱匿": "+5", "save-str": "0", "passive-perception": "13" } }],
      ["marked data recalculates", { ...base, [MARK]: true, "skill-隱匿": "+9", "spellcasting-ability": "wis", "spell-save-dc": "99" }, { auto: true, values: { "skill-隱匿": "+5", "spell-save-dc": "11" } }],
      ["manual stays manual", { ...base, [TOGGLE]: false, "skill-隱匿": "+9", "skill-運動": "＋７", "spellcasting-ability": "wis", "spell-save-dc": "99", "spell-attack-bonus": "+9" }, { auto: false, values: { "skill-隱匿": "+9", "skill-運動": "+7", "spell-save-dc": "99", "spell-attack-bonus": "+9" } }]
    ];
    const loaders = {
      autosave: async state => {
        await page.evaluate(state => { cancelPendingAutosaveForClear(); dndStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(state)); }, state);
        await page.goto(url);
        await ready();
      },
      json: async state => {
        await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
        await Promise.all([page.waitForEvent("load"), page.locator("#import-json-file").setInputFiles({ name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(state)) })]);
        await page.waitForFunction(() => window.derivedChecksReady !== false && typeof autosaveRestoreBlocked !== "undefined" && !autosaveRestoreBlocked && !sessionStorage.getItem("dnd.pendingJsonImport.v1") && document.readyState === "complete");
        await page.goto(url);
        await ready();
      },
      share: async state => {
        const hash = await page.evaluate(state => encodeStateToHash(state), { ...state, __shareStateVersion: 1 });
        await page.goto("about:blank");
        await page.goto(url + hash);
        await ready();
      }
    };
    for (const [path, load] of Object.entries(loaders)) {
      await page.goto(url);
      await ready();
      for (const [name, state, expected] of cases) {
        await load(state);
        const stat = await stats();
        const label = `${path}: ${name}`;
        assert.equal(stat.auto, expected.auto, `${label} switch`);
        // 分享模式不論自動計算開關，技能與豁免的數字都鎖定。
        assert.equal(stat.readOnly, path === "share" ? true : expected.auto, `${label} read-only`);
        assert.deepEqual(stat.buttons, [expected.auto, expected.auto], `${label} fill buttons`);
        assert.equal(stat.keyStats.every(Boolean), true, `${label} key stats are not left blank`);
        for (const [id, text] of Object.entries(expected.values)) assert.equal(await value(id), text, `${label} ${id}`);
        assert.equal((await page.evaluate(() => collectStateObject()))[MARK], true, `${label} marks the next save`);
        if (path === "share") await page.goto(url);
      }
    }

    // Turned-off data stays exactly as it was across another save and load.
    await loaders.autosave({ ...base, "skill-隱匿": "+9" });
    assert.equal(await page.evaluate(() => saveAllFields()), true);
    await page.goto(url);
    await ready();
    assert.deepEqual([await value(TOGGLE), await value("skill-隱匿"), await value("skill-歷史")], [false, "+9", ""], "manual data survives saving and reloading");

    // Manual numbers are never overwritten, and full-width input becomes half-width.
    await set("dex", "20", "input");
    assert.equal(await value("skill-隱匿"), "+9", "manual numbers ignore source changes");
    await page.evaluate(() => showTab("skills"));
    await page.locator("#skill-歷史").fill("＋１２");
    await page.locator("#skill-歷史").press("Tab");
    assert.equal(await value("skill-歷史"), "+12", "manual input normalizes to half-width");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    await page.waitForFunction(() => Array.from(document.querySelectorAll("#tabletop-skill-values .tabletop-skill-value"))
      .some(item => item.textContent.includes("歷史") && item.querySelector(".tabletop-skill-value__value").textContent === "+12"));
    await page.evaluate(() => TabletopMode.setMode("sheet"));

    // Turning automatic back on asks only when a number would change; cancelling stays manual.
    await page.evaluate(toggle => document.getElementById(toggle).click(), TOGGLE);
    await page.getByRole("button", { name: "繼續手動" }).click();
    assert.deepEqual([await value(TOGGLE), await value("skill-隱匿"), await page.locator("#calculate-skills-button").isVisible()], [false, "+9", true], "cancel keeps manual mode");
    await page.evaluate(() => document.getElementById("calculate-saves-button").click());
    assert.equal(await value("save-dex"), "+7", "the manual fill button calculates saves");
    assert.equal(await value("skill-隱匿"), "+9", "filling saves leaves skills alone");
    await page.evaluate(toggle => document.getElementById(toggle).click(), TOGGLE);
    await page.getByRole("button", { name: "開啟並更新" }).click();
    await page.waitForFunction(toggle => document.getElementById(toggle).checked, TOGGLE);
    await page.waitForFunction(() => document.getElementById("skill-隱匿").readOnly && document.getElementById("skill-隱匿").value === "+7");
    assert.equal(await page.locator("#calculate-skills-button").isVisible(), false);
    await page.evaluate(toggle => document.getElementById(toggle).click(), TOGGLE);
    assert.deepEqual([await value(TOGGLE), await value("skill-隱匿")], [false, "+7"], "turning off keeps the numbers");
    await page.evaluate(toggle => document.getElementById(toggle).click(), TOGGLE);
    assert.equal(await page.locator(".app-dialog__actions").isVisible().catch(() => false), false, "identical numbers do not ask");
    assert.equal(await value(TOGGLE), true);

    // Without proficiency-check.js the minimum skill count reminder is the fallback; it only runs once background, class and level are chosen.
    const COUNT = "技能熟練未滿 4 項。";
    await loaders.autosave({ str: "10", dex: "10", con: "10", int: "10", wis: "10", cha: "10", [TOGGLE]: true, class: "fighter", level: "1" });
    await page.evaluate(() => { window.ProficiencyCheck = undefined; });
    assert.equal((await reminders()).includes(COUNT), false, "no background: no count reminder");
    await set("background", "soldier");
    assert.equal((await reminders()).includes(COUNT), true, "chosen background with no skills reminds");
    assert.equal(await page.evaluate(() => buildPdfPrecheckMessages().find(entry => entry.message === "技能熟練未滿 4 項。").selector), "#skill-bonus-section");
    await set("level", "");
    assert.equal((await reminders()).includes(COUNT), false, "no level: no count reminder");
    await set("level", "1");
    for (const skill of ["運動", "察覺", "威嚇"]) await tick(`prof-${skill}`);
    assert.equal((await reminders()).includes(COUNT), true, "three skills remind");
    await tick("prof-求生");
    assert.equal((await reminders()).includes(COUNT), false, "four skills pass");
    await tick("prof-求生");
    await set("class", "rogue");
    await tick("exp-隱匿");
    assert.equal((await reminders()).includes(COUNT), false, "expertise counts as a skill");
    await set("class", "bard");
    assert.ok((await reminders()).includes("吟遊詩人樂器尚未選擇。"), "without the proficiency check the bard instrument reminder is the fallback");
    await set("level", "2");
    assert.ok((await page.evaluate(() => getClassFeatureChoiceIssues().map(issue => issue.message))).includes("吟遊詩人專精尚未選完（1/2）。"),"without the proficiency check expertise falls back to the total count");

    // proficiency-check.js matches ticked skills to each source's slots and reports only what is missing.
    const ABILITIES = { str: "10", dex: "10", con: "10", int: "10", wis: "10", cha: "10", [TOGGLE]: true };
    const proficiency = () => page.evaluate(() => window.ProficiencyCheck.getIssues()?.map(issue => issue.message) ?? null);
    const sheetReminders = () => page.evaluate(() => Array.from(document.querySelectorAll("#class-feature-choice-reminder button > span:first-child"), span => span.textContent));
    const pickTool = (id, index = 0) => page.evaluate(({ id, index }) => {
      const select = document.getElementById(id);
      select.value = Array.from(select.options).filter(option => option.value && !option.disabled)[index].value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }, { id, index });
    const addTool = () => page.evaluate(() => {
      document.getElementById("add-tool-proficiency").click();
      const select = Array.from(document.querySelectorAll("#tool-proficiency-list > .tool-proficiency-row:not([data-tool-source]) select")).pop();
      select.value = Array.from(select.options).find(option => option.value && !option.disabled).value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await loaders.autosave({ ...ABILITIES, class: "fighter", level: "1" });
    assert.equal(await proficiency(), null, "no background: the proficiency check does not apply");
    await loaders.autosave({ ...ABILITIES, class: "fighter", level: "1", background: "soldier" });
    assert.deepEqual(await proficiency(), ["背景技能尚未勾選：運動、威嚇。", "戰士技能尚未選完（0/2）。", "背景工具尚未選擇。"], "every source with an open choice is named");
    let pdfReminders = await reminders();
    assert.ok(pdfReminders.includes("戰士技能尚未選完（0/2）。") && !pdfReminders.includes(COUNT), "the PDF precheck lists the matched reminders instead of the minimum count");
    assert.deepEqual(await page.evaluate(() => {
      const issue = getClassFeatureChoiceIssues().find(entry => entry.message.startsWith("背景技能"));
      return [issue.tab, issue.selector, document.querySelector(issue.focusSelector)?.id];
    }), ["skills", "#skill-bonus-section", "prof-運動"], "the background reminder points at the missing skill");
    for (const skill of ["運動", "威嚇", "察覺"]) await tick(`prof-${skill}`);
    assert.deepEqual(await proficiency(), ["戰士技能尚未選完（1/2）。", "背景工具尚未選擇。"], "ticked skills fill the background first");
    await tick("prof-求生");
    await tick("prof-奧祕");
    assert.deepEqual(await proficiency(), ["背景工具尚未選擇。"], "extra skills are not reported as gaps");
    // 多勾另外一條（只在角色卡的提醒，不進匯出前檢查）：奧祕不屬於任何來源，指得出名稱。
    const extras = () => page.evaluate(() => window.ProficiencyCheck.getExtraIssues().map(issue => issue.message));
    assert.deepEqual(await extras(), ["技能熟練多勾 1 項：奧祕。"], "a skill no source accepts is named");
    assert.equal((await reminders()).some(message => message.includes("多勾")), false, "the PDF precheck does not list extra skills");
    await pickTool("tool-proficiency-0");
    assert.deepEqual(await proficiency(), [], "a chosen background tool clears the last reminder");

    // An ambiguous gap is charged to the widest source; the sheet reminder follows every tick.
    await loaders.autosave({ ...ABILITIES, class: "fighter", level: "1", background: "acolyte", race: "elf", "prof-洞悉": true, "prof-宗教": true, "prof-察覺": true, "prof-求生": true });
    assert.deepEqual(await proficiency(), ["戰士技能尚未選完（1/2）。"], "the elf's short list is filled before the fighter's long one");
    assert.ok((await sheetReminders()).includes("戰士技能尚未選完（1/2）。"), "the sheet lists the reminder");
    await tick("prof-運動");
    assert.equal((await sheetReminders()).some(message => message.includes("技能")), false, "ticking a skill refreshes the sheet reminder");
    // Race traits, class feature skills, expertise and class tools each get their own line.
    await loaders.autosave({ ...ABILITIES, class: "wizard", level: "1", background: "acolyte", race: "elf", "prof-洞悉": true, "prof-宗教": true, "prof-奧祕": true, "prof-歷史": true });
    assert.deepEqual(await proficiency(), ["精靈敏銳感官的技能尚未選擇（可選：察覺、求生）。"], "a short list names what is still open");
    // 「前往」標出還能選的技能；清單太長的來源不列文字，但一樣標出來。
    const jumpHighlights = async label => {
      await page.evaluate(label => Array.from(document.querySelectorAll("#class-feature-choice-reminder button")).find(button => button.textContent.includes(label)).click(), label);
      await page.waitForFunction(() => document.querySelector(".onboarding-jump-target-held"));
      return page.evaluate(() => ({
        skillsTab: !document.getElementById("tab-skills").hidden,
        skills: Array.from(document.querySelectorAll(".onboarding-jump-target-held"), element => element.dataset.skill)
      }));
    };
    const heldCount = () => page.locator(".onboarding-jump-target-held").count();
    assert.deepEqual(await jumpHighlights("敏銳感官"), { skillsTab: true, skills: ["察覺", "求生"] }, "the jump highlights the open skills");
    // 技能缺項的標示不是 1.8 秒的閃動：一直留到換分頁、改了技能勾選或再按一次「前往」。
    await page.waitForTimeout(2100);
    assert.deepEqual([await heldCount(), await page.locator(".onboarding-jump-target").count()], [2, 0], "the skill highlight stays after the 1.8 s flash would have ended");
    await page.evaluate(() => showTab("basic"));
    assert.equal(await heldCount(), 0, "changing tabs clears the held highlight");
    await jumpHighlights("敏銳感官");
    await page.evaluate(() => onboardingTour.jumpToTarget({ tab: "skills", selector: "#save-section" }));
    assert.deepEqual([await heldCount(), await page.locator("#save-section.onboarding-jump-target").count()], [0, 1], "another jump clears the held highlight and flashes as before");
    await page.evaluate(() => showTab("basic"));
    // 提示列：來源與還差幾項；按 ✕ 清掉外框與提示列。
    const heldHint = () => page.evaluate(() => Array.from(document.querySelectorAll("#skill-bonus-section > .skill-section-heading + .jump-held-hint .jump-held-hint__text"), element => element.textContent));
    await jumpHighlights("敏銳感官");
    assert.deepEqual(await heldHint(), ["精靈敏銳感官的技能：再選 1 項"], "the hint row names the source and how many are left");
    await page.evaluate(() => document.querySelector(".jump-held-hint__close").click());
    assert.deepEqual([await heldCount(), await heldHint()], [0, []], "the close button clears the highlight and the hint row");
    // 勾選後重新檢查：和這個來源無關的勾選不影響標示，補滿才清掉。
    await jumpHighlights("敏銳感官");
    await tick("prof-醫藥");
    assert.deepEqual([await heldCount(), await heldHint()], [2, ["精靈敏銳感官的技能：再選 1 項"]], "an unrelated skill keeps the highlight");
    await tick("prof-醫藥");
    await tick("prof-察覺");
    assert.deepEqual([await heldCount(), await heldHint()], [0, []], "filling the source clears the highlight and the hint row");
    await tick("prof-察覺");
    await page.evaluate(() => showTab("basic"));
    // 多選的來源：勾一個只拿掉那一格，數字跟著減；取消勾選會加回來。
    await loaders.autosave({ ...ABILITIES, class: "fighter", level: "1", background: "acolyte", race: "dwarf", "prof-洞悉": true, "prof-宗教": true });
    const heldSkills = () => page.evaluate(() => Array.from(document.querySelectorAll(".onboarding-jump-target-held"), element => element.dataset.skill).sort());
    assert.equal((await jumpHighlights("戰士技能")).skills.length, 8);
    assert.deepEqual(await heldHint(), ["戰士技能：再選 2 項"]);
    await tick("prof-運動");
    assert.deepEqual([await heldSkills(), await heldHint()], [["體操", "馴獸", "歷史", "威嚇", "遊說", "察覺", "求生"].sort(), ["戰士技能：再選 1 項"]], "ticking one option keeps the rest highlighted and counts down");
    await tick("prof-運動");
    assert.deepEqual([(await heldSkills()).length, await heldHint()], [8, ["戰士技能：再選 2 項"]], "unticking it restores the highlight and the count");
    await tick("prof-運動");
    await tick("prof-威嚇");
    assert.deepEqual([await heldCount(), await heldHint()], [0, []], "the last pick clears everything");
    await page.evaluate(() => showTab("basic"));
    // 多勾但分不出是哪一項（三個都在戰士清單內、名額兩個）：只寫數量，「前往」標出這三項，取消一項就清掉。
    assert.deepEqual(await extras(), [], "a full sheet has no extras");
    await tick("prof-察覺");
    assert.deepEqual(await extras(), ["技能熟練多勾 1 項。"], "an ambiguous extra only gives the count");
    await tick("prof-巧手");
    assert.deepEqual(await extras(), ["技能熟練多勾 2 項（包含巧手）。"], "a certain extra is named next to an ambiguous one");
    await tick("prof-巧手");
    assert.deepEqual([(await jumpHighlights("技能熟練多勾")).skills.sort(), await heldHint()], [["運動", "威嚇", "察覺"].sort(), ["技能熟練：多勾 1 項"]], "the jump marks the skills that could be the extra one");
    await tick("prof-宗教");
    assert.deepEqual(await heldHint(), ["技能熟練：多勾 1 項"], "unticking a background skill leaves the extra (and opens a gap)");
    await tick("prof-宗教");
    await tick("prof-察覺");
    assert.deepEqual([await heldCount(), await heldHint(), await extras()], [0, [], []], "unticking the extra clears the highlight, the hint row and the reminder");
    await page.evaluate(() => showTab("basic"));
    // 多勾提醒列在角色卡的提醒清單，和其他提醒一樣只有「前往」（要關掉用「隱藏警告」）。
    await tick("prof-察覺");
    assert.ok((await sheetReminders()).includes("技能熟練多勾 1 項。"), "the sheet lists the extra reminder");
    await tick("prof-察覺");
    assert.equal((await sheetReminders()).some(message => message.includes("多勾")), false, "and drops it once nothing is extra");
    // 專精多勾：盜賊 1 級只有兩項專精。
    await loaders.autosave({ ...ABILITIES, class: "rogue", level: "1", background: "acolyte", race: "dwarf", "prof-洞悉": true, "prof-宗教": true, "prof-隱匿": true, "prof-巧手": true, "prof-體操": true, "prof-察覺": true, "exp-隱匿": true, "exp-巧手": true, "exp-體操": true });
    assert.deepEqual(await extras(), ["專精多勾 1 項。"], "extra expertise is reported on its own");
    await tick("exp-體操");
    assert.deepEqual(await extras(), []);
    await loaders.autosave({ ...ABILITIES, class: "fighter", level: "1", background: "acolyte", race: "dwarf", "prof-洞悉": true, "prof-宗教": true, "prof-運動": true });
    assert.deepEqual(await proficiency(), ["戰士技能尚未選完（1/2）。"], "a long list is not spelled out");
    assert.deepEqual((await jumpHighlights("戰士技能")).skills.sort(), ["體操", "馴獸", "歷史", "威嚇", "遊說", "察覺", "求生"].sort(), "but the jump still highlights it");
    // 手機的技能分左右兩欄，DOM 順序不是由上到下：要捲到最上面那個，上面不能還有看不到的標示。
    const jumpViewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 700 });
    await page.evaluate(() => { showTab("basic"); window.scrollTo(0, 0); });
    await jumpHighlights("戰士技能");
    await page.waitForTimeout(700);
    const heldTops = await page.evaluate(() => Array.from(document.querySelectorAll(".jump-held-hint, .onboarding-jump-target-held"), element => Math.round(element.getBoundingClientRect().top)));
    assert.ok(heldTops[0] >= 100 && heldTops[0] <= 140 && Math.min(...heldTops) === heldTops[0], `the jump scrolls to the hint row with every highlighted skill below it, not to the first skill in DOM order (${heldTops.join(", ")})`);
    await page.setViewportSize(jumpViewport);
    await page.evaluate(() => showTab("basic"));
    await loaders.autosave({ ...ABILITIES, class: "cleric", level: "1", background: "acolyte", "prof-洞悉": true, "prof-宗教": true });
    assert.deepEqual(await proficiency(), ["牧師技能尚未選完（0/2，可選：歷史、醫藥、遊說）。"]);
    await loaders.autosave({ ...ABILITIES, class: "wizard", level: "2", background: "acolyte", "prof-洞悉": true, "prof-宗教": true, "prof-奧祕": true, "prof-歷史": true });
    assert.deepEqual(await proficiency(), ["法師專精尚未選完（0/1，可選：奧祕、歷史、宗教）。"], "a listed expertise only offers proficient skills");
    await loaders.autosave({ ...ABILITIES, class: "bard", level: "3", background: "acolyte", "prof-洞悉": true, "prof-宗教": true, "prof-奧祕": true, "prof-歷史": true, "prof-表演": true, "prof-遊說": true });
    assert.deepEqual(await proficiency(), ["吟遊詩人額外熟練項的技能尚未選完（1/3）。", "吟遊詩人專精尚未選完（0/2）。", "吟遊詩人樂器尚未選完（0/3）。"], "class feature skills, expertise and class tools");
    pdfReminders = await reminders();
    assert.ok(pdfReminders.includes("吟遊詩人樂器尚未選完（0/3）。") && !pdfReminders.includes("吟遊詩人樂器尚未選擇。"), "the PDF precheck does not repeat the instrument reminder");
    await pickTool("bard-instrument-1");
    await pickTool("bard-instrument-2", 1);
    await tick("exp-表演");
    assert.deepEqual(await proficiency(), ["吟遊詩人額外熟練項的技能尚未選完（1/3）。", "吟遊詩人專精尚未選完（1/2）。", "吟遊詩人樂器尚未選完（2/3）。"]);
    await loaders.autosave({ ...ABILITIES, class: "barbarian", level: "3", background: "soldier", "tool-proficiency-0": "骰子", "prof-運動": true, "prof-威嚇": true, "prof-察覺": true, "prof-求生": true });
    assert.deepEqual(await proficiency(), ["野蠻人先祖學識的技能尚未選擇（可選：馴獸、自然）。"]);
    await loaders.autosave({ ...ABILITIES, class: "monk", level: "1", background: "acolyte", "prof-洞悉": true, "prof-宗教": true, "prof-體操": true, "prof-隱匿": true });
    assert.deepEqual(await proficiency(), ["武僧工具尚未選擇。"]);

    // 熟習 takes skills or tools; 尋物好手 is either a proficiency or an expertise.
    const withFeat = (feat, state) => ({ ...ABILITIES, ...state, "manual-feat-management": true, __managedFeatRows: [{ value: feat }] });
    await loaders.autosave(withFeat("熟習", { class: "fighter", level: "1", background: "acolyte", "prof-洞悉": true, "prof-宗教": true, "prof-運動": true, "prof-察覺": true }));
    assert.deepEqual(await proficiency(), ["熟習尚未選完（0/3，技能或工具都可以）。"]);
    assert.deepEqual(await page.evaluate(() => {
      const issue = window.ProficiencyCheck.getIssues().find(entry => entry.message.startsWith("熟習"));
      return [issue.keepHighlight === true, "held" in issue];
    }), [false, false], "a skill-or-tool feat marks no skills and has no hint row");
    await tick("prof-奧祕");
    await addTool();
    assert.deepEqual(await proficiency(), ["熟習尚未選完（2/3，技能或工具都可以）。"], "a skill and an added tool both count");
    assert.equal((await sheetReminders()).length, 0, "no race: the sheet reminder stays hidden");
    await page.evaluate(() => document.querySelector("#tool-proficiency-list .tool-proficiency-remove").click());
    assert.deepEqual(await proficiency(), ["熟習尚未選完（1/3，技能或工具都可以）。"], "removing the tool reopens the slot");
    await tick("prof-歷史");
    await tick("prof-自然");
    assert.deepEqual(await proficiency(), []);
    const rogue = { class: "rogue", level: "4", background: "criminal", "exp-巧手": true, "exp-隱匿": true, "prof-體操": true, "prof-運動": true, "prof-欺瞞": true };
    await loaders.autosave(withFeat("尋物好手", { ...rogue, "prof-威嚇": true }));
    assert.deepEqual(await proficiency(), ["尋物好手的技能尚未選擇（可選：洞悉、調查、察覺）。"]);
    await tick("prof-調查");
    assert.deepEqual(await proficiency(), [], "a new proficiency from the list satisfies the feat");
    await loaders.autosave(withFeat("尋物好手", { ...rogue, "exp-察覺": true }));
    assert.deepEqual(await proficiency(), [], "expertise in an already proficient listed skill satisfies the feat");
    assert.deepEqual(Object.keys(await page.evaluate(() => collectStateObject())).filter(key => /proficiency-?check/i.test(key)), [], "the check adds nothing to the saved state");

    // Lost expertise falls back to proficiency; returning to the class restores it.
    await loaders.autosave({ ...base, [MARK]: true, class: "wizard", "prof-隱匿": false, "prof-察覺": false, "prof-dex": false, "prof-int": false });
    await chooseAsPlayer("class", "rogue");
    await tick("exp-隱匿");
    assert.equal(await value("skill-隱匿"), "+7");
    await chooseAsPlayer("class", "fighter");
    assert.deepEqual(await values(["exp-隱匿", "prof-隱匿", "skill-隱匿"]), [false, true, "+5"], "lost expertise keeps proficiency");
    await chooseAsPlayer("class", "bard");
    await tick("exp-歷史");
    await chooseAsPlayer("class", "fighter");
    assert.deepEqual(await values(["exp-歷史", "prof-歷史"]), [false, true]);
    await chooseAsPlayer("class", "rogue");
    assert.deepEqual(await values(["exp-隱匿", "prof-隱匿", "exp-歷史", "prof-歷史", "skill-隱匿"]), [true, false, false, true, "+7"], "each class restores its own expertise");
    await chooseAsPlayer("class", "fighter");
    await chooseAsPlayer("class", "bard");
    assert.deepEqual(await values(["exp-歷史", "prof-歷史"]), [true, false], "the other class keeps its own expertise");
    assert.equal(await page.evaluate(key => (localStorage.getItem(key) || "").includes("expertise"), MEMORY), false, "expertise stays out of LocalStorage");

    // Short-term memory disappears on reload and when another character loads.
    await chooseAsPlayer("class", "rogue");
    await tick("exp-巧手");
    await chooseAsPlayer("class", "fighter");
    assert.equal(await page.evaluate(() => saveAllFields()), true);
    await page.goto(url);
    await ready();
    await chooseAsPlayer("class", "rogue");
    assert.deepEqual(await values(["exp-巧手", "prof-巧手"]), [false, true], "reloading forgets expertise");
    await tick("exp-巧手");
    await chooseAsPlayer("class", "fighter");
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "1", "prof-巧手": false, "exp-巧手": false }));
    await chooseAsPlayer("class", "rogue");
    assert.deepEqual(await values(["exp-巧手", "prof-巧手"]), [false, false], "loading another character forgets expertise");
    await tick("exp-巧手");
    await chooseAsPlayer("class", "fighter");
    await page.evaluate(() => ClassOptionMemory.clearMemories());
    await chooseAsPlayer("class", "rogue");
    assert.equal(await value("exp-巧手"), false, "clearing memories forgets expertise");

    // Old persisted expertise lists are ignored.
    await page.evaluate(key => { cancelPendingAutosaveForClear(); localStorage.setItem(key, JSON.stringify({ version: 1, classes: { rogue: { level: 4, values: {}, lists: { expertise: ["運動"] } } } })); }, MEMORY);
    await page.goto(url);
    await ready();
    await chooseAsPlayer("class", "fighter");
    await chooseAsPlayer("class", "rogue");
    assert.equal(await value("exp-運動"), false, "persisted expertise is ignored");

    // A feat's expertise also falls back when the feat goes away.
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "4", "manual-feat-management": true, __managedFeatRows: [{ value: "尋物好手" }], "prof-察覺": false, "exp-察覺": true }));
    assert.deepEqual(await values(["exp-察覺", "prof-察覺"]), [true, false], "loading keeps feat expertise");
    await page.evaluate(() => {
      const select = Array.from(document.querySelectorAll("#feats-area select")).find(control => control.value === "尋物好手");
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.deepEqual(await values(["exp-察覺", "prof-察覺"]), [false, true], "removing the feat falls back to proficiency");

    // Max HP, AC and speed stay blank while what they need is missing (HP: class, level, CON; AC: the abilities
    // its formula reads, heavy armor reads none; speed: race). A fresh sheet shows no placeholder numbers.
    await page.evaluate(() => { cancelPendingAutosaveForClear(); localStorage.removeItem(AUTO_SAVE_KEY); });
    await page.goto(url);
    await ready();
    const keyStats = () => values(["hp-display", "ac-display", "speed-display"]);
    assert.deepEqual(await keyStats(), ["", "", ""], "a fresh sheet leaves max HP, AC and speed blank");
    const keyStatsFor = state => page.evaluate(state => {
      const full = { dex: "", con: "", wis: "", cha: "", armor: "", class: "fighter", level: "1", race: "human", ...state };
      Object.entries(full).forEach(([id, next]) => {
        const control = document.getElementById(id);
        // The armor list only offers inventory items; add the option so the formula can be checked directly.
        if (next && control.tagName === "SELECT" && !Array.from(control.options).some(option => option.value === next)) control.add(new Option(next, next));
        control.value = next;
      });
      updateHPDisplay(); updateACDisplay(); updateSpeedDisplay();
      return ["hp-display", "ac-display", "speed-display"].map(id => document.getElementById(id).value);
    }, state);
    assert.deepEqual(await keyStatsFor({}), ["", "", "30"], "fighter without DEX/CON: blank HP and AC");
    assert.deepEqual(await keyStatsFor({ dex: "14", con: "14" }), ["12", "12", "30"]);
    assert.deepEqual(await keyStatsFor({ dex: "14", con: "14", class: "" }), ["", "12", "30"], "no class: blank HP");
    assert.deepEqual(await keyStatsFor({ dex: "14", con: "14", level: "" }), ["", "12", "30"], "no level: blank HP");
    assert.deepEqual(await keyStatsFor({ dex: "14", con: "14", race: "" }), ["12", "12", ""], "no race: blank speed");
    assert.deepEqual((await keyStatsFor({ armor: "鎖子甲" }))[1], "16", "heavy armor ignores DEX");
    assert.deepEqual((await keyStatsFor({ armor: "鱗甲" }))[1], "", "medium armor needs DEX");
    assert.deepEqual((await keyStatsFor({ armor: "鱗甲", dex: "14" }))[1], "16");
    assert.deepEqual((await keyStatsFor({ class: "barbarian", dex: "14" }))[1], "", "barbarian unarmored needs CON");
    assert.deepEqual((await keyStatsFor({ class: "barbarian", dex: "14", con: "16" }))[1], "15");
    assert.deepEqual((await keyStatsFor({ class: "barbarian", dex: "14", armor: "鱗甲" }))[1], "16", "armored barbarian only needs DEX");
    assert.deepEqual((await keyStatsFor({ class: "monk", dex: "14", con: "14" }))[1], "", "monk unarmored needs WIS");
    assert.deepEqual((await keyStatsFor({ class: "monk", dex: "14", wis: "14" }))[1], "14");
    await set("dex", "14", "input");
    await set("con", "14", "input");
    await set("class", "fighter");
    await set("level", "1");
    await set("race", "");
    assert.deepEqual(await keyStats(), ["12", "12", ""], "the sheet's own listeners keep the blanks in sync");

    console.log("Auto-calculated checks: triggers, blank abilities, save ticks, marker, legacy autosave/JSON/share, manual switch, full-width input, minimum skill reminder, expertise fallback and memory, blank max HP/AC/speed passed.");
  } finally { await page.close(); }
}

async function verifyClassOptionMemory(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  const MEMORY = "dnd.classOptionMemories.v1";
  const blank = { __spellManagement: { version: 2, manual: false, entries: [] }, background: "soldier", race: "human", dex: "14" };
  const apply = state => page.evaluate(state => applyStateObject(state), { ...blank, ...state });
  const memory = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || "null"), MEMORY);
  const saved = () => page.evaluate(() => collectStateObject());
  const set = (id, value) => page.evaluate(({ id, value }) => {
    const control = document.getElementById(id);
    if (control.type === "checkbox") control.checked = value;
    else control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }, { id, value });
  const value = id => page.evaluate(id => {
    const control = document.getElementById(id);
    return control ? (control.type === "checkbox" ? control.checked : control.value) : null;
  }, id);
  // Native keyboard selection is a trusted player change, unlike selectOption.
  const chooseAsPlayer = async (id, next) => {
    await page.evaluate(() => showTab("basic"));
    const key = await page.evaluate(({ id, next }) => {
      const select = document.getElementById(id);
      const index = Array.from(select.options).findIndex(option => option.value === next);
      if (index < 0) throw new Error(`Missing option ${id}: ${next}`);
      select.selectedIndex = index === 0 ? 1 : index - 1;
      return index === 0 ? "ArrowUp" : "ArrowDown";
    }, { id, next });
    await page.locator(`#${id}`).focus();
    await page.keyboard.press(key);
    assert.equal(await page.locator(`#${id}`).inputValue(), next, "native keyboard commits the player choice");
  };
  try {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await page.evaluate(() => window.onboardingTour?.finish?.());

    // Feature checkboxes, mission cantrips, level feats and their Magic Initiate sub-options.
    // Distinct cantrips: a source granting the same spell would make the level 4 choice unavailable.
    const levelCantrip = "sacred-flame";
    await apply({ class: "cleric", level: "4", "cleric-trickster": true, "cleric-trickster-cantrip": "thaumaturgy", "feat-choice-cleric-level-4": "魔法學徒",
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: levelCantrip, spellClass: "cleric", classFeatureCantrip: "class-level-4" }] } });
    const magic = await page.evaluate(() => {
      const prefix = "derived-feat-cleric-level-4-magic-initiate-";
      const pick = (field, skip = []) => {
        const select = document.getElementById(`${prefix}${field}`);
        const option = Array.from(select.options).find(option => option.value && !option.disabled && !skip.includes(option.value));
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return option.value;
      };
      const result = { class: pick("class") };
      result.cantrip1 = pick("cantrip-1", ["sacred-flame", "thaumaturgy"]);
      result.cantrip2 = pick("cantrip-2", ["sacred-flame", "thaumaturgy", result.cantrip1]);
      result.level1 = pick("level-1");
      return result;
    });
    await chooseAsPlayer("class", "wizard");
    const wizardState = await saved();
    assert.deepEqual(Object.keys(wizardState).filter(id => /^(?:cleric-|feat-choice-cleric|derived-feat-cleric)/u.test(id)), [], "other classes stay out of autosave/JSON");
    assert.equal(JSON.stringify(await page.evaluate(() => collectShareState())).includes("cleric-trickster"), false, "share data keeps only the current class");
    const clericMemory = (await memory()).classes.cleric;
    assert.equal(clericMemory.level, 4);
    assert.deepEqual([clericMemory.values["cleric-trickster"], clericMemory.values["cleric-trickster-cantrip"], clericMemory.values["feat-choice-cleric-level-4"]],
      [true, "thaumaturgy", "魔法學徒"]);
    await chooseAsPlayer("class", "cleric");
    assert.deepEqual(await Promise.all(["cleric-trickster", "cleric-trickster-cantrip", "feat-choice-cleric-level-4", "derived-feat-cleric-level-4"].map(value)),
      [true, "thaumaturgy", "魔法學徒", "魔法學徒"], "returning restores feature choices and derived feat rows");
    assert.deepEqual(await Promise.all(["class", "cantrip-1", "cantrip-2", "level-1"].map(field => value(`derived-feat-cleric-level-4-magic-initiate-${field}`))),
      [magic.class, magic.cantrip1, magic.cantrip2, magic.level1], "Magic Initiate sub-options restore after their feat");
    assert.deepEqual(await page.evaluate(() => Array.from(getMissingClassFeatureChoiceSections())
      .filter(section => section.querySelector("#cleric-trickster, #feat-choice-cleric-level-4")).map(section => section.querySelector("h3")?.textContent)),
    [], "restored choices are not listed as missing");

    // Lower levels keep higher-level choices in memory and raising the level restores them.
    await chooseAsPlayer("level", "3");
    assert.equal(await value("feat-choice-cleric-level-4"), null);
    await chooseAsPlayer("level", "4");
    assert.equal(await value("feat-choice-cleric-level-4"), "魔法學徒", "raising the level restores the retained feat");

    // Leaving a class clears its residue outside the class detail; returning restores it.
    await apply({ class: "druid", level: "3", "druid-land": "arid" });
    await chooseAsPlayer("class", "wizard");
    assert.equal((await saved())["druid-land"], "");
    await chooseAsPlayer("class", "druid");
    assert.equal(await value("druid-land"), "arid");

    const tomeIndex = await page.evaluate(() => eldritchInvocations.findIndex(option => option.name === "書之魔契"));
    const tome = { cantrips: ["light", "mage-hand", "guidance"], rituals: ["detect-magic", "identify"] };
    await apply({ class: "warlock", level: "3", [`eldritch-invocation-${tomeIndex}-1`]: true, __pactTomeInvocationSelected: true, __pactTomeSpellSelection: tome });
    await chooseAsPlayer("class", "wizard");
    const afterWarlock = await saved();
    assert.equal(Object.entries(afterWarlock).some(([id, checked]) => id.startsWith("eldritch-invocation-") && checked === true), false);
    assert.deepEqual([afterWarlock.__pactTomeSpellSelection, afterWarlock.__pactTomeInvocationSelected], [{ cantrips: [], rituals: [] }, false]);
    await chooseAsPlayer("class", "warlock");
    assert.equal(await value(`eldritch-invocation-${tomeIndex}-1`), true);
    assert.deepEqual(await page.evaluate(() => getPactTomeSpellSelection()), tome);

    await apply({ class: "sorcerer", level: "3" });
    const metamagic = await page.evaluate(() => Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]")).slice(1, 3).map(input => {
      input.checked = true; input.dispatchEvent(new Event("change", { bubbles: true })); return input.dataset.metamagicName;
    }));
    await chooseAsPlayer("class", "wizard");
    await chooseAsPlayer("class", "sorcerer");
    assert.deepEqual(await page.evaluate(() => getCheckedMetamagicNames()), metamagic, "metamagic restores by name");

    await apply({ class: "paladin", level: "2", "paladin-blessed-warrior": true,
      __classFeatureCantrips: { "class-paladin-blessed-warrior-cantrip-1": "guidance", "class-paladin-blessed-warrior-cantrip-2": "sacred-flame" } });
    await chooseAsPlayer("class", "wizard");
    assert.deepEqual(Object.values((await saved()).__classFeatureCantrips).filter(Boolean), []);
    await chooseAsPlayer("class", "paladin");
    assert.deepEqual(await page.evaluate(() => SpellManagement.collectClassFeatureCantrips()),
      { "class-paladin-blessed-warrior-cantrip-1": "guidance", "class-paladin-blessed-warrior-cantrip-2": "sacred-flame" });

    await apply({ class: "bard", level: "6", __bardMagicalDiscoverySelection: [{ classValue: "wizard", ring: "cantrips", spellId: "mage-hand" }, { classValue: "cleric", ring: "cantrips", spellId: "guidance" }] });
    const instruments = await page.evaluate(() => [1, 2, 3].map(slot => {
      const select = document.getElementById(`bard-instrument-${slot}`);
      select.value = Array.from(select.options).filter(option => option.value && !option.disabled)[slot - 1].value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return select.value;
    }));
    await set("prof-隱匿", false);
    await set("exp-隱匿", true);
    await chooseAsPlayer("class", "fighter");
    const afterBard = await saved();
    assert.equal(afterBard.__bardMagicalDiscoverySelection.some(item => item.spellId), false, "magical discovery leaves non-bard data");
    assert.equal(afterBard["exp-隱匿"], false);
    // A tool chosen elsewhere meanwhile is never overwritten or duplicated.
    const manualTool = await page.evaluate(tool => createToolProficiencyRow(tool).querySelector("select").id, instruments[0]);
    await chooseAsPlayer("class", "bard");
    assert.deepEqual(await Promise.all(["bard-instrument-1", "bard-instrument-2", "bard-instrument-3", manualTool].map(value)),
      ["", instruments[1], instruments[2], instruments[0]], "class tools restore without duplicating other rows");
    assert.deepEqual([await value("exp-隱匿"), await value("prof-隱匿")], [true, false], "expertise is added back");
    assert.deepEqual(await page.evaluate(() => getBardMagicalDiscoverySelection().map(item => item.spellId)), ["mage-hand", "guidance"]);

    // Extra languages are scoped per class instead of following a shared control ID.
    await apply({ class: "rogue", level: "2" });
    await set("language-extra-2", "elvish");
    await chooseAsPlayer("class", "ranger");
    assert.equal(await value("language-extra-2"), "", "ranger does not inherit the rogue language");
    await chooseAsPlayer("class", "rogue");
    assert.equal(await value("language-extra-2"), "elvish");

    // Manual feat management keeps remembering the automatic set: feat choices and source Magic Initiate sub-options.
    await page.evaluate(() => ClassOptionMemory.clearMemories());
    const magicState = Object.fromEntries([["class", magic.class], ["cantrip-1", magic.cantrip1], ["cantrip-2", magic.cantrip2], ["level-1", magic.level1]]
      .map(([field, choice]) => [`derived-feat-cleric-level-4-magic-initiate-${field}`, choice]));
    await apply({ class: "cleric", level: "4", "manual-feat-management": true, __managedFeatRows: [{ value: "醫療兵" }],
      "feat-choice-cleric-level-4": "魔法學徒", ...magicState });
    await chooseAsPlayer("class", "wizard");
    const manualClericMemory = (await memory()).classes.cleric.values;
    assert.deepEqual([manualClericMemory["feat-choice-cleric-level-4"], ...Object.keys(magicState).map(id => manualClericMemory[id])],
      ["魔法學徒", ...Object.values(magicState)], "manual mode remembers the automatic feat choice and its Magic Initiate sub-options");
    await chooseAsPlayer("class", "cleric");
    await chooseAsPlayer("level", "3");
    await chooseAsPlayer("level", "4");
    assert.equal(await value("feat-choice-cleric-level-4"), "魔法學徒", "manual mode restores the automatic feat choice");
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)), ["醫療兵"], "class memory leaves the manual set alone");
    await set("manual-feat-management", false);
    assert.deepEqual(await Promise.all(Object.keys(magicState).map(value)), Object.values(magicState), "automatic Magic Initiate sub-options survive class and level changes");

    // Loading never applies memory; legacy residue from another class moves into memory instead.
    await page.evaluate(key => localStorage.removeItem(key), MEMORY);
    await page.evaluate(() => { ClassOptionMemory.clearMemories(); });
    await apply({ class: "wizard", level: "3", "druid-land": "polar" });
    assert.equal(await value("druid-land"), "");
    assert.equal((await memory()).classes.druid.values["druid-land"], "polar", "legacy residue is kept for its class");
    await apply({ class: "druid", level: "3" });
    assert.equal(await value("druid-land"), "", "loading data takes precedence over memory");

    // Share mode neither reads nor writes memory.
    const beforeShare = await memory();
    await page.evaluate(() => { SHARE_MODE = true; window.SHARE_MODE = true; });
    await chooseAsPlayer("class", "wizard");
    await chooseAsPlayer("class", "druid");
    assert.equal(await value("druid-land"), "");
    await page.evaluate(() => { SHARE_MODE = false; window.SHARE_MODE = false; });
    assert.deepEqual(await memory(), beforeShare, "share mode leaves memory untouched");

    // Corrupt or hostile memory is ignored or sanitized without breaking class changes.
    await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ version: 1, classes: {
      evil: { values: { x: true } }, druid: { level: 3, values: { "druid-land": "arid", "<img>": true, long: "x".repeat(201) }, lists: { expertise: [1, "隱匿"] } } } })), MEMORY);
    await page.goto(url);
    await page.waitForFunction(() => window.ClassOptionMemory);
    assert.deepEqual(await page.evaluate(() => ClassOptionMemory.get("druid")), { level: 3, values: { "druid-land": "arid" }, lists: { expertise: ["隱匿"] } });
    assert.equal(await page.evaluate(() => ClassOptionMemory.get("evil")), null);
    await page.evaluate(key => localStorage.setItem(key, "{broken"), MEMORY);
    await page.goto(url);
    await page.waitForFunction(() => window.ClassOptionMemory);
    assert.equal(await page.evaluate(() => ClassOptionMemory.get("druid")), null);
    await chooseAsPlayer("class", "wizard");

    // Clearing records removes the memory with the other character storage.
    assert.equal(await page.evaluate(() => APP_STORAGE_KEYS.includes("dnd.classOptionMemories.v1")), true);
    await page.evaluate(() => clearAppStateAndReload());
    await page.waitForFunction(() => window.ClassOptionMemory);
    assert.equal(await memory(), null);
    console.log("Class option memory: class/level round trips, feats and Magic Initiate, residue cleanup, invocations/tome, metamagic, class cantrips, discovery, tools, expertise, languages, manual feats, legacy residue, share mode, sanitizing and clear passed.");
  } finally { await page.close(); }
}

// Native keyboard selection is a trusted player change, which is what the background and class memories listen to.
async function chooseSelectAsPlayer(page, id, next) {
  await page.evaluate(() => showTab("basic"));
  const key = await page.evaluate(({ id, next }) => {
    const select = document.getElementById(id);
    const index = Array.from(select.options).findIndex(option => option.value === next);
    if (index < 0) throw new Error(`Missing option ${id}: ${next}`);
    select.selectedIndex = index === 0 ? 1 : index - 1;
    return index === 0 ? "ArrowUp" : "ArrowDown";
  }, { id, next });
  await page.locator(`#${id}`).focus();
  await page.keyboard.press(key);
  return key;
}

// Each background remembers its own tool, Magic Initiate spells and free-use checks, in page memory only.
async function verifyBackgroundChoiceMemory(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  const MAGIC = "derived-feat-background-magic-initiate-";
  const FREE = "free-spell-use-derived-feat-background-level-1-1";
  const blank = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "3", race: "human", dex: "14", con: "14" };
  const apply = state => page.evaluate(state => applyStateObject(state), { ...blank, ...state });
  const value = id => page.evaluate(id => document.getElementById(id)?.value ?? null, id);
  const record = id => page.evaluate(id => ClassOptionMemory.getBackgroundChoices(id), id);
  const chooseAsPlayer = next => chooseSelectAsPlayer(page, "background", next);
  const synthetic = next => page.evaluate(next => {
    const select = document.getElementById("background");
    select.value = next;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, next);
  const pick = spells => page.evaluate(({ spells, MAGIC }) => Object.entries(spells).forEach(([field, spell]) => {
    const select = document.getElementById(`${MAGIC}${field}`);
    select.value = spell;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }), { spells, MAGIC });
  const magic = () => page.evaluate(MAGIC => Object.fromEntries(["class", "cantrip-1", "cantrip-2", "level-1"]
    .map(field => [field, document.getElementById(`${MAGIC}${field}`)?.value ?? null])), MAGIC);
  const sourced = () => page.evaluate(() => SpellManagement.getEntries().filter(entry => entry.sourceKey?.startsWith("derived-feat-background-")).map(entry => entry.spellId));
  const free = () => page.evaluate(FREE => document.getElementById(FREE)?.checked ?? null, FREE);
  const setFree = checked => page.evaluate(({ FREE, checked }) => {
    const box = document.getElementById(FREE);
    box.checked = checked;
    box.dispatchEvent(new Event("change"));
  }, { FREE, checked });
  // Everything derived from the sheet stays put across a round trip: proficiency marks, save and skill numbers, initiative, HP.
  const numbers = () => page.evaluate(() => ({
    checks: Array.from(document.querySelectorAll("#tab-skills input"), input => input.type === "checkbox" ? input.checked : input.value),
    initiative: document.getElementById("initiative-input").value, hp: document.getElementById("hp-display").value
  }));
  const storedKeys = () => page.evaluate(() => { showTab("basic"); saveAllFields(); return Object.keys(localStorage).sort(); });
  const acolyteSpells = { "cantrip-1": "light", "cantrip-2": "guidance", "level-1": "bless" };
  const sageSpells = { "cantrip-1": "acid-splash", "cantrip-2": "chill-touch", "level-1": "alarm" };
  try {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    await page.evaluate(() => window.onboardingTour?.finish?.());

    // Soldier's own tool comes back after visiting other backgrounds, and nothing else moves.
    await apply({ background: "soldier", "prof-運動": true });
    await page.evaluate(() => { const select = document.getElementById("tool-proficiency-0"); select.value = "紙牌"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const soldierNumbers = await numbers();
    const soldierState = await page.evaluate(() => collectStateObject());
    const soldierShare = await page.evaluate(() => collectShareState());
    const keysBefore = await storedKeys();
    await chooseAsPlayer("criminal");
    assert.equal(await value("tool-proficiency-0"), "盜賊工具");
    await chooseAsPlayer("soldier");
    assert.equal(await value("tool-proficiency-0"), "紙牌", "soldier's tool is restored");
    assert.deepEqual(await numbers(), soldierNumbers, "proficiency, saves, skills, initiative and HP stay the same");

    // Nothing is persisted: autosave/JSON state and share payload are unchanged, and no new storage key appears.
    assert.deepEqual(await page.evaluate(() => collectStateObject()), soldierState, "autosave and JSON content are unchanged after a round trip");
    assert.deepEqual(await page.evaluate(() => collectShareState()), soldierShare, "share content is unchanged after a round trip");
    assert.deepEqual(await storedKeys(), keysBefore, "background memory stays out of LocalStorage");
    assert.ok(!JSON.stringify(soldierState).includes("backgroundChoice"));

    // A tool already taken by another row is not restored and that row keeps it.
    await chooseAsPlayer("criminal");
    await page.evaluate(() => {
      document.getElementById("add-tool-proficiency").click();
      const select = getManualToolProficiencyRows().at(-1).querySelector("select");
      select.value = "紙牌";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await chooseAsPlayer("soldier");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("tool-proficiency-0").value, getManualToolProficiencyRows().at(-1).querySelector("select").value]),
      ["", "紙牌"], "a conflicting tool keeps the player's current row");

    // Acolyte and sage share control IDs but keep separate spells and free-use checks.
    await apply({ background: "acolyte" });
    await pick(acolyteSpells);
    await setFree(true);
    assert.deepEqual(await sourced(), ["light", "guidance", "bless"]);
    const acolyteNumbers = await numbers();
    await chooseAsPlayer("sage");
    assert.deepEqual(await magic(), { class: "wizard", "cantrip-1": "", "cantrip-2": "", "level-1": "" }, "a first visit does not inherit acolyte's shared spells");
    assert.deepEqual(await sourced(), []);
    await pick(sageSpells);
    assert.equal(await free(), false, "sage's free use starts unused");
    await chooseAsPlayer("acolyte");
    assert.deepEqual(await magic(), { class: "cleric", ...acolyteSpells }, "acolyte's spells are restored");
    assert.deepEqual(await sourced(), ["light", "guidance", "bless"], "spell management has acolyte's three spells");
    assert.equal(await free(), true, "acolyte's free use is restored");
    assert.deepEqual(await numbers(), acolyteNumbers);
    await chooseAsPlayer("sage");
    assert.deepEqual(await magic(), { class: "wizard", ...sageSpells }, "sage's spells are restored");
    assert.deepEqual(await sourced(), ["acid-splash", "chill-touch", "alarm"]);
    assert.equal(await free(), false, "acolyte's free use does not leak into sage");
    await setFree(true);
    await chooseAsPlayer("soldier");
    assert.deepEqual(await sourced(), [], "a background without Magic Initiate grants no spells");
    assert.ok(!Object.keys(await page.evaluate(() => collectStateObject())).some(key => key.startsWith("free-spell-use-")), "no free-use field remains");
    await chooseAsPlayer("");
    assert.deepEqual(await record("soldier"), { magic: {}, tool: "", freeUses: {} }, "a record is written on leaving, without another background's hidden spells");
    assert.equal(await value(`${MAGIC}class`), null, "no background has no feat row");
    await chooseAsPlayer("sage");
    assert.deepEqual(await magic(), { class: "wizard", ...sageSpells }, "the row rebuilt after no background is restored too");
    assert.equal(await free(), true);

    // Synthetic changes neither write nor read the memory.
    await setFree(false);
    await synthetic("criminal");
    assert.equal((await record("sage")).freeUses["derived-feat-background-level-1"][0], true, "a synthetic change does not write");
    await synthetic("acolyte");
    assert.deepEqual(await magic(), { class: "cleric", "cantrip-1": "", "cantrip-2": "", "level-1": "" }, "a synthetic change does not read");

    // Import, quick-build batches and share mode neither read nor write.
    await apply({ background: "acolyte" });
    await pick(acolyteSpells);
    await chooseAsPlayer("sage");
    const beforeGates = await record("acolyte");
    for (const [gate, open, close] of [
      ["share mode", () => { SHARE_MODE = true; window.SHARE_MODE = true; }, () => { SHARE_MODE = false; window.SHARE_MODE = false; }],
      ["JSON import", () => { jsonImportInProgress = true; }, () => { jsonImportInProgress = false; }],
      ["autosave pause", () => { autosaveSuspended = true; }, () => { autosaveSuspended = false; }],
      ["clearing", () => { autosaveClearing = true; }, () => { autosaveClearing = false; }],
      ["quick-build batch", () => SpellManagement.beginRestoreBatch(), () => SpellManagement.endRestoreBatch()]
    ]) {
      await pick(sageSpells);
      await page.evaluate(open);
      if (gate === "quick-build batch") await synthetic("acolyte");
      else await chooseAsPlayer("acolyte");
      assert.deepEqual((await magic())["cantrip-2"], "", `${gate} does not read the memory`);
      await page.evaluate(close);
      assert.deepEqual(await record("acolyte"), beforeGates, `${gate} does not write the memory`);
      await apply({ background: "acolyte" });
      await pick(acolyteSpells);
      await chooseAsPlayer("sage");
    }

    // Loading another character or reloading empties the memory; memory never overrides loaded data.
    assert.ok(await record("acolyte"));
    await apply({ background: "soldier", "tool-proficiency-0": "骰子" });
    assert.equal(await record("acolyte"), null, "loading a character clears the memory");
    assert.equal(await record("sage"), null);
    await chooseAsPlayer("acolyte");
    assert.deepEqual(await magic(), { class: "cleric", "cantrip-1": "", "cantrip-2": "", "level-1": "" }, "the previous character's spells do not come back");
    await chooseAsPlayer("soldier");
    assert.equal(await value("tool-proficiency-0"), "骰子", "the loaded character's own tool is remembered");
    assert.ok(await record("acolyte"));
    await page.evaluate(() => ClassOptionMemory.clearMemories());
    assert.equal(await record("acolyte"), null, "clearing records clears the memory");
    await chooseAsPlayer("acolyte");
    assert.ok(await record("soldier"));
    await page.reload();
    await page.waitForFunction(() => window.ClassOptionMemory);
    assert.equal(await record("soldier"), null, "reloading clears the memory");
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });

    // Manual spell management: the controls round trip and the player's spell list is untouched.
    await apply({ background: "acolyte", __spellManagement: { version: 2, manual: true, entries: [{ spellId: "fire-bolt", spellClass: "wizard" }] } });
    await pick(acolyteSpells);
    await chooseAsPlayer("sage");
    await chooseAsPlayer("acolyte");
    assert.deepEqual(await magic(), { class: "cleric", ...acolyteSpells }, "manual spell mode restores the controls");
    assert.deepEqual(await page.evaluate(() => SpellManagement.getEntries().map(entry => entry.spellId)), ["fire-bolt"], "manual spell mode keeps the player's list");
    assert.equal(await free(), null);
    assert.equal(Object.hasOwn(await record("acolyte"), "freeUses"), false, "manual spell mode has no free-use record");

    // Manual feat management: the automatic set is kept off screen, per background, and comes back on leaving the mode.
    await apply({ background: "acolyte", "manual-feat-management": true, __managedFeatRows: [{ value: "醫療兵" }],
      ...Object.fromEntries(Object.entries({ class: "cleric", ...acolyteSpells }).map(([field, spell]) => [`${MAGIC}${field}`, spell])) });
    const automatic = () => page.evaluate(() => collectDerivedFeatMagicValues(["background"]));
    assert.equal((await automatic())[`${MAGIC}level-1`], "bless");
    await chooseAsPlayer("sage");
    assert.equal((await automatic())[`${MAGIC}level-1`], "", "the off-screen set does not carry acolyte's spells into sage");
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)), ["醫療兵"], "the manual set is left alone");
    await chooseAsPlayer("acolyte");
    assert.equal((await automatic())[`${MAGIC}level-1`], "bless", "the off-screen set is restored");
    await page.evaluate(() => { const box = document.getElementById("manual-feat-management"); box.checked = false; box.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.deepEqual(await magic(), { class: "cleric", ...acolyteSpells }, "leaving manual feats shows the restored spells");
    assert.deepEqual(await sourced(), ["light", "guidance", "bless"]);

    // Custom background: cancelling changes nothing; saving is a player change; editing keeps the choices.
    await apply({ background: "soldier", "tool-proficiency-0": "紙牌" });
    const dialog = page.locator('.app-dialog[data-variant="custom-background"]');
    const fillCustomForm = async () => {
      await page.locator("#custom-background-name").fill("學徒");
      await page.locator("#custom-background-equipment-a").fill("長棍");
      for (const [id, option] of Object.entries({ "ability-0": "力量", "ability-1": "敏捷", "ability-2": "體質", feat: "魔法學徒", "skill-0": "運動", "skill-1": "隱匿", tool: "里拉琴" })) {
        await page.locator(`#custom-background-${id}`).selectOption(option);
      }
    };
    await chooseAsPlayer("custom");
    await dialog.waitFor();
    assert.equal(await value("background"), "soldier", "the select waits for the dialog");
    assert.equal(await record("soldier"), null, "opening the dialog does not count as leaving");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await value("background"), "soldier", "cancelling returns to soldier");
    assert.equal(await value("tool-proficiency-0"), "紙牌", "cancelling keeps the tool");
    assert.equal(await record("soldier"), null, "cancelling does not write the memory");
    await chooseAsPlayer("custom");
    await dialog.waitFor();
    await fillCustomForm();
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await value("background"), "custom");
    assert.equal((await record("soldier")).tool, "紙牌", "saving the dialog leaves soldier as a player change");
    assert.equal(await value("tool-proficiency-0"), "里拉琴");
    await pick({ class: "wizard" });
    await pick(sageSpells);
    await setFree(true);
    await page.locator("#custom-background-edit").click();
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await magic(), { class: "wizard", ...sageSpells }, "editing in place keeps the custom background's spells");
    assert.equal(await free(), true);
    await chooseAsPlayer("soldier");
    assert.equal(await value("tool-proficiency-0"), "紙牌", "soldier's tool comes back after the custom background");
    assert.deepEqual((await record("custom")).magic[`${MAGIC}class`], "wizard");
    await chooseAsPlayer("custom");
    assert.equal(await page.locator('.app-dialog[data-variant="custom-background"]').count(), 0, "a saved custom background opens no dialog");
    assert.deepEqual(await magic(), { class: "wizard", ...sageSpells }, "the custom background's class and spells are restored");
    assert.equal(await free(), true);
    await page.locator("#custom-background-edit").click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await value("background"), "custom", "cancelling an edit stays on the custom background");
    assert.deepEqual(await magic(), { class: "wizard", ...sageSpells }, "cancelling an edit keeps the spells");
    console.log("Background choice memory: tools and conflicts, Magic Initiate spells, free uses, unchanged numbers and saved data, gates, clearing, manual spell and feat modes and custom background flows passed.");
  } finally { await page.close(); }
}

// A player's background change ticks that background's skills, and only ever takes back what it ticked itself.
async function verifyBackgroundSkillAutoTick(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  const TOGGLE = "auto-calculate-key-stats-toggle";
  const base = { __spellManagement: { version: 2, manual: false, entries: [] }, __autoCalculatedChecks: true, [TOGGLE]: true,
    class: "fighter", level: "3", race: "human", background: "", str: "16", dex: "14", con: "14", int: "10", wis: "12", cha: "10" };
  const load = async (state = {}) => page.evaluate(({ base, state }) => {
    const cleared = Object.fromEntries(Object.keys(CharacterSkillAbilities).flatMap(skill => [[`prof-${skill}`, false], [`exp-${skill}`, false]]));
    applyStateObject({ ...base, ...cleared, ...state });
  }, { base, state });
  const choose = next => chooseSelectAsPlayer(page, "background", next);
  const synthetic = next => page.evaluate(next => {
    const select = document.getElementById("background");
    select.value = next;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, next);
  // Only the marked skills: { 運動: "●", 隱匿: "◆" }; a skill with both boxes ticked would show as "both".
  const ranks = () => page.evaluate(() => Object.fromEntries(Object.keys(CharacterSkillAbilities).map(skill => {
    const proficient = document.getElementById(`prof-${skill}`).checked, expert = document.getElementById(`exp-${skill}`).checked;
    return [skill, proficient && expert ? "both" : expert ? "◆" : proficient ? "●" : ""];
  }).filter(([, rank]) => rank)));
  // Every tick and number on the skills tab, plus what is derived from them elsewhere.
  const sheet = () => page.evaluate(() => ({
    fields: Array.from(document.querySelectorAll("#tab-skills input"), input => input.type === "checkbox" ? input.checked : input.value),
    passive: document.getElementById("passive-perception").value, initiative: document.getElementById("initiative-input").value
  }));
  const number = skill => page.evaluate(skill => document.getElementById(`skill-${skill}`).value, skill);
  // The toggle area cycles ○ → ● → ◆ → ○ with real clicks, as a player would.
  const cycle = async skill => {
    await page.evaluate(() => showTab("skills"));
    await page.locator(`.skill-rank-controls:has(#prof-${skill})`).click();
  };
  const record = id => page.evaluate(id => ClassOptionMemory.getBackgroundChoices(id), id);
  const dialog = page.locator('.app-dialog[data-variant="custom-background"]');
  const setCustomSkills = async skills => {
    for (const [index, skill] of skills.entries()) await page.locator(`#custom-background-skill-${index}`).selectOption(skill);
  };
  const saveCustomDialog = async () => {
    await dialog.getByRole("button", { name: "儲存背景" }).click();
    await dialog.waitFor({ state: "detached" });
  };
  const createCustom = async skills => {
    await choose("custom");
    await dialog.waitFor();
    await page.locator("#custom-background-name").fill("學徒");
    await page.locator("#custom-background-equipment-a").fill("長棍");
    for (const [id, option] of Object.entries({ "ability-0": "力量", "ability-1": "敏捷", "ability-2": "體質", feat: "警覺", tool: "里拉琴" })) {
      await page.locator(`#custom-background-${id}`).selectOption(option);
    }
    await setCustomSkills(skills);
    await saveCustomDialog();
  };
  const editCustom = async skills => {
    await page.evaluate(() => showTab("basic"));
    await page.locator("#custom-background-edit").click();
    await dialog.waitFor();
    await setCustomSkills(skills);
    await saveCustomDialog();
  };
  const dismissStartup = () => page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });
  try {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
    await page.goto(url);
    await page.waitForFunction(() => window.ClassOptionMemory && window.TabletopMode);
    await dismissStartup();

    // No background to soldier: ticks, numbers, bold names, autosave and tabletop all follow.
    await load();
    assert.deepEqual(await ranks(), {});
    assert.equal(await number("運動"), "+3");
    await choose("soldier");
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●" }, "soldier's skills are ticked");
    assert.equal(await number("運動"), "+5", "the skill number includes the proficiency bonus");
    assert.equal(await number("威嚇"), "+2");
    assert.notEqual(...await page.evaluate(() => ["運動", "察覺"].map(skill => getComputedStyle(document.querySelector(`.skill-cell:has(#prof-${skill}) .skill-name`)).fontWeight)), "a ticked skill's name turns bold");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("dndchar_autosave_v1") || "{}")["prof-威嚇"] === true);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    await page.waitForFunction(() => document.querySelectorAll('#tabletop-skill-values [data-skill-rank="proficient"]').length === 2);
    assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll('#tabletop-skill-values [data-skill-rank="proficient"] .tabletop-skill-value__label'), label => label.textContent.trim()).sort()), ["威嚇", "運動"].sort(), "tabletop mode shows the new ranks");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    await choose("");
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●" }, "choosing no background does not touch anything");

    // Soldier to criminal and back ends exactly where it started.
    await load();
    await choose("soldier");
    const soldierSheet = await sheet();
    await choose("criminal");
    assert.deepEqual(await ranks(), { 巧手: "●", 隱匿: "●" }, "leaving takes soldier's ticks back and criminal's are added");
    assert.equal(await number("運動"), "+3");
    await choose("soldier");
    assert.deepEqual(await sheet(), soldierSheet, "a round trip restores every tick and number");

    // Shared skills: acolyte and seeker both grant religion.
    await load();
    await choose("acolyte");
    assert.deepEqual(await ranks(), { 洞悉: "●", 宗教: "●" });
    const acolyteSheet = await sheet();
    await choose("seeker");
    assert.deepEqual(await ranks(), { 宗教: "●", 醫藥: "●" }, "the shared skill stays ticked by the new background");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 巧手: "●", 隱匿: "●" }, "and is taken back when seeker is left too");
    await choose("acolyte");
    assert.deepEqual(await sheet(), acolyteSheet);
    await load({ "prof-宗教": true });
    await choose("acolyte");
    await choose("seeker");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 巧手: "●", 隱匿: "●", 宗教: "●" }, "a shared skill the player ticked first is never taken back");

    // A skill ticked beforehand (say, for the class) belongs to the player.
    await load({ "prof-運動": true });
    await choose("soldier");
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●" });
    await choose("criminal");
    assert.deepEqual(await ranks(), { 運動: "●", 巧手: "●", 隱匿: "●" }, "athletics stays, intimidation goes");

    // Unticking a background skill sticks across round trips.
    await load();
    await choose("soldier");
    await cycle("威嚇");
    assert.deepEqual(await ranks(), { 運動: "●" }, "a fighter's skill only toggles ○ and ●");
    const untickedSheet = await sheet();
    await choose("criminal");
    assert.deepEqual(await record("soldier").then(item => item.skillsDeclined), ["威嚇"], "leaving records what the player does not want");
    await choose("soldier");
    assert.deepEqual(await sheet(), untickedSheet, "the unticked skill is not ticked again");
    // Ticking it again makes it the player's own, and the refusal is forgotten on leaving.
    await cycle("威嚇");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 威嚇: "●", 巧手: "●", 隱匿: "●" }, "a skill the player ticks by hand is not taken back");
    assert.deepEqual(await record("soldier").then(item => item.skillsDeclined), []);
    await load();
    await choose("soldier");
    await cycle("運動");
    await cycle("運動");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 運動: "●", 巧手: "●", 隱匿: "●" }, "unticking and re-ticking a granted skill hands it over to the player");

    // Old saves: loading changes nothing and leaving removes nothing.
    await load({ background: "soldier" });
    assert.deepEqual(await ranks(), {}, "loading an old save does not tick");
    const legacySheet = await sheet();
    await choose("criminal");
    assert.deepEqual(await ranks(), { 巧手: "●", 隱匿: "●" });
    await choose("soldier");
    assert.deepEqual(await sheet(), legacySheet, "an old save without the ticks is unchanged after a round trip");
    await load({ background: "soldier", "prof-運動": true, "prof-威嚇": true, "prof-察覺": true });
    await choose("criminal");
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●", 察覺: "●", 巧手: "●", 隱匿: "●" }, "leaving a loaded background removes nothing");

    // Expertise is never touched and never sits next to proficiency.
    await load({ class: "rogue", "exp-隱匿": true });
    await choose("criminal");
    assert.deepEqual(await ranks(), { 隱匿: "◆", 巧手: "●" }, "an expert skill is skipped");
    await cycle("巧手");
    assert.deepEqual(await ranks(), { 隱匿: "◆", 巧手: "◆" }, "a granted skill can be raised to expertise");
    const expertSheet = await sheet();
    await choose("soldier");
    assert.deepEqual(await ranks(), { 隱匿: "◆", 巧手: "◆", 運動: "●", 威嚇: "●" }, "leaving does not touch expertise");
    await choose("criminal");
    assert.deepEqual(await sheet(), expertSheet, "and returning does not add a second mark");

    // Accepted limitation, measured: four steps can leave an expertise with no proficiency source.
    await load({ class: "rogue" });
    await choose("criminal");
    await cycle("巧手");
    await chooseSelectAsPlayer(page, "class", "fighter");
    assert.equal((await ranks()).巧手, "●", "losing the class's expertise falls back to proficiency");
    await choose("soldier");
    assert.equal((await ranks()).巧手, undefined, "the fallen-back skill is still the background's, so it is taken back");
    await chooseSelectAsPlayer(page, "class", "rogue");
    assert.equal((await ranks()).巧手, "◆", "known limitation: the class's expertise memory brings it back");

    // No background in between: not a departure until a real background is chosen.
    await load();
    await choose("soldier");
    const beforeBlank = await sheet();
    await choose("");
    assert.deepEqual(await sheet(), beforeBlank);
    await choose("soldier");
    assert.deepEqual(await sheet(), beforeBlank, "soldier, none, soldier changes nothing");
    await choose("");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 巧手: "●", 隱匿: "●" }, "soldier, none, criminal takes soldier's ticks back");

    // Reloading forgets the list, so leaving removes nothing; the ticks came from the save.
    await load();
    await choose("soldier");
    await page.evaluate(() => saveAllFields());
    await page.reload();
    await page.waitForFunction(() => window.ClassOptionMemory && window.TabletopMode);
    await dismissStartup();
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●" }, "autosave restores the ticks");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●", 巧手: "●", 隱匿: "●" }, "after a reload the old background's skills stay");

    // Loading another character clears the list and the refusals.
    await load();
    await choose("soldier");
    await cycle("威嚇");
    await choose("criminal");
    assert.deepEqual(await record("soldier").then(item => item.skillsDeclined), ["威嚇"]);
    await load({ background: "criminal", "prof-巧手": true });
    assert.equal(await record("soldier"), null, "loading a character clears the memory");
    await choose("soldier");
    assert.deepEqual(await ranks(), { 巧手: "●", 運動: "●", 威嚇: "●" }, "the previous character's refusal and list are gone");

    // Custom background: creating, editing in place, cancelling and a round trip.
    await load({ background: "soldier", "prof-歷史": true });
    await choose("custom");
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await ranks(), { 歷史: "●" }, "cancelling the dialog changes nothing");
    assert.equal(await record("soldier"), null);
    await createCustom(["運動", "歷史"]);
    assert.deepEqual(await ranks(), { 運動: "●", 歷史: "●" }, "saving the dialog is a player change");
    await editCustom(["運動", "察覺"]);
    assert.deepEqual(await ranks(), { 運動: "●", 歷史: "●", 察覺: "●" }, "an in-place edit keeps the player's skill and adds the new one");
    assert.equal(await page.evaluate(() => document.getElementById("passive-perception").value), "13", "passive perception follows");
    await editCustom(["隱匿", "察覺"]);
    assert.deepEqual(await ranks(), { 歷史: "●", 察覺: "●", 隱匿: "●" }, "an in-place edit takes back the skill it no longer grants");
    assert.equal(await number("運動"), "+3");
    await page.evaluate(() => showTab("basic"));
    const customSheet = await sheet();
    await page.locator("#custom-background-edit").click();
    await dialog.waitFor();
    await setCustomSkills(["運動", "威嚇"]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await sheet(), customSheet, "cancelling an edit changes nothing");
    await editCustom(["隱匿", "察覺"]);
    assert.deepEqual(await sheet(), customSheet, "saving an edit with the same skills changes nothing");
    await choose("soldier");
    assert.deepEqual(await ranks(), { 歷史: "●" }, "the save never had soldier's skills, so returning to it does not add them");
    await choose("custom");
    assert.deepEqual(await sheet(), customSheet, "a round trip through soldier restores the custom background's ticks");
    await cycle("察覺");
    await editCustom(["察覺", "威嚇"]);
    assert.deepEqual(await ranks(), { 歷史: "●", 威嚇: "●" }, "a skill unticked by the player stays unticked through an edit");

    // Automatic calculation off: the ticks move, the typed numbers do not.
    await load();
    await page.evaluate(TOGGLE => document.getElementById(TOGGLE).click(), TOGGLE);
    assert.equal(await page.evaluate(TOGGLE => document.getElementById(TOGGLE).checked, TOGGLE), false);
    await page.evaluate(() => { const input = document.getElementById("skill-運動"); input.value = "+9"; input.dispatchEvent(new Event("change", { bubbles: true })); });
    await choose("soldier");
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●" }, "ticks update with automatic calculation off");
    assert.equal(await number("運動"), "+9", "typed numbers stay");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 巧手: "●", 隱匿: "●" });
    assert.equal(await number("運動"), "+9");
    await page.evaluate(TOGGLE => document.getElementById(TOGGLE).click(), TOGGLE);
    await page.locator(".app-dialog").getByRole("button", { name: "開啟並更新" }).click();

    // Nothing but a player's change moves a tick.
    await load();
    await synthetic("soldier");
    assert.deepEqual(await ranks(), {}, "a synthetic change does not tick");
    await load();
    await choose("acolyte");
    await synthetic("soldier");
    assert.deepEqual(await ranks(), { 洞悉: "●", 宗教: "●" }, "a synthetic change does not take back");
    await choose("criminal");
    assert.deepEqual(await ranks(), { 洞悉: "●", 宗教: "●", 巧手: "●", 隱匿: "●" }, "a synthetic change counts like a load: nothing is taken back afterwards");
    await page.evaluate(() => { window.playerBackgroundChanges = 0; document.getElementById("background").addEventListener("change", event => { if (isCommittedCharacterSelectionChange(event)) window.playerBackgroundChanges += 1; }); });
    for (const [gate, open, close] of [
      ["share mode", () => { SHARE_MODE = true; window.SHARE_MODE = true; }, () => { SHARE_MODE = false; window.SHARE_MODE = false; }],
      ["JSON import", () => { jsonImportInProgress = true; }, () => { jsonImportInProgress = false; }],
      ["tour preview", () => { autosaveSuspended = true; }, () => { autosaveSuspended = false; }],
      ["clearing", () => { autosaveClearing = true; }, () => { autosaveClearing = false; }]
    ]) {
      // The browser only fires a keyboard change when the choice differs from its last keyboard choice.
      await choose("fieldhand");
      await load({ "prof-歷史": true });
      const changes = await page.evaluate(() => window.playerBackgroundChanges);
      await page.evaluate(open);
      await choose("soldier");
      await page.evaluate(close);
      assert.equal(await page.evaluate(() => window.playerBackgroundChanges), changes + 1, `${gate}: the player's change did fire`);
      assert.deepEqual(await ranks(), { 歷史: "●" }, `${gate} does not tick`);
    }

    // The character features dialog's picker is a player change too.
    await load();
    await page.evaluate(() => openCharacterFeatures("background"));
    await page.locator('#character-features-picker [data-feature-picker="background"] [data-picker-value="soldier"]').click();
    assert.deepEqual(await ranks(), { 運動: "●", 威嚇: "●" }, "the picker ticks");
    assert.equal(await number("運動"), "+5");
    await page.locator('#character-features-picker [data-feature-picker="background"] [data-picker-value="criminal"]').click();
    assert.deepEqual(await ranks(), { 巧手: "●", 隱匿: "●" }, "and takes back");
    await page.keyboard.press("Escape");

    // No new saved fields: only prof-* values change, and the lists stay in page memory.
    await load({ background: "soldier", "prof-歷史": true });
    const stateKeys = await page.evaluate(() => Object.keys(collectStateObject()).sort());
    const shareKeys = await page.evaluate(() => Object.keys(collectShareState()).filter(key => !key.startsWith("prof-")).sort());
    const storageKeys = await page.evaluate(() => { showTab("basic"); saveAllFields(); return Object.keys(localStorage).sort(); });
    await choose("criminal");
    await cycle("巧手");
    await choose("soldier");
    await cycle("威嚇");
    assert.deepEqual(await ranks(), { 歷史: "●", 威嚇: "●" });
    assert.deepEqual(await page.evaluate(() => Object.keys(collectStateObject()).sort()), stateKeys, "autosave and JSON have no new fields");
    assert.deepEqual(await page.evaluate(() => Object.keys(collectShareState()).filter(key => !key.startsWith("prof-")).sort()), shareKeys, "share has no new fields");
    assert.deepEqual(await page.evaluate(() => { showTab("basic"); saveAllFields(); return Object.keys(localStorage).sort(); }), storageKeys, "no new storage key");
    const saved = await page.evaluate(() => ({ state: JSON.stringify(collectStateObject()), share: JSON.stringify(collectShareState()), storage: JSON.stringify(localStorage) }));
    assert.ok(!Object.values(saved).some(text => text.includes("skillsDeclined") || text.includes("granted")), "the lists are not saved anywhere");
    for (const [name, restored] of Object.entries({ JSON: JSON.parse(saved.state), share: JSON.parse(saved.share), autosave: JSON.parse(JSON.parse(saved.storage).dndchar_autosave_v1) })) {
      const before = await ranks();
      await load();
      await page.evaluate(state => applyStateObject(state), restored);
      assert.deepEqual(await ranks(), before, `${name} restores the ranks`);
    }
    // A real share link restores the ranks, locks the select and adds nothing.
    await load({ background: "soldier", "prof-歷史": true });
    const shareHash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const shared = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
    try {
      await shared.goto(url + shareHash);
      await shared.locator("#legal-close-btn").click();
      assert.equal(await shared.locator("#background").isDisabled(), true, "share mode locks the background");
      assert.equal(await shared.evaluate(() => document.getElementById("prof-歷史").checked && !document.getElementById("prof-運動").checked && !document.getElementById("prof-威嚇").checked), true, "share mode keeps the shared ranks");
    } finally { await shared.close(); }
    console.log("Background skill auto-tick: player changes, round trips, shared skills, player ticks, refusals, old saves, expertise and its known limit, no background, reload, loading, custom background, automatic calculation off, gates, picker and saved fields passed.");
  } finally { await page.close(); }
}

// Public content has one subclass per class; this fixture serves the private data file with a second cleric subclass.
function createSubclassFixture() {
  const { loadContent } = require("./tools/class-content/load");
  const { renderPrivateData } = require("./tools/class-content/site-data");
  const { classes } = loadContent({ packs: ["srd"] });
  classes.get("cleric").subclasses.push({ id: "test", class: "cleric", name: "測試領域", shortName: "測試", pack: "test", file: "test", features: [
    { id: "cleric-test-domain-spells", level: 3, name: "測試領域法術", spells: [{ id: "shield" }, { id: "misty-step", level: 5 }], text: "測試領域：始終準備護盾術。\n" },
    { id: "cleric-test-choice", level: 3, name: "測試選擇", choose: 1, text: "選擇 1 項。\n",
      options: [{ id: "cleric-test-choice-a", name: "甲", text: "甲。" }, { id: "cleric-test-choice-b", name: "乙", text: "乙。" }] }
  ] });
  return renderPrivateData(classes);
}

// 職業按鈕的 append 只接目前子職有的能力：盜賊偷襲接妙手「神出鬼沒」、武僧聚氣凝神接散打「散打技巧」，換成別的子職時不接。
async function verifySubclassAppend(browser, url) {
  const { loadContent } = require("./tools/class-content/load");
  const { renderPrivateData } = require("./tools/class-content/site-data");
  const { classes } = loadContent({ packs: ["srd"] });
  for (const [className, id] of [["rogue", "rogue-test-feature"], ["monk", "monk-test-feature"]]) {
    classes.get(className).subclasses.push({ id: "test", class: className, name: "測試子職", shortName: "測試", pack: "test", file: "test",
      features: [{ id, level: 3, name: "測試能力", text: "測試。\n" }] });
  }
  const fixture = renderPrivateData(classes);
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.route("**/class-content.private.generated.js*", route => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: fixture }));
  const description = (mode, key) => page.evaluate(([mode, key]) => ActionPanel.getTabletopOptions(mode).find(option => option.key === key)?.description || "", [mode, key]);
  const choose = (id, value) => page.evaluate(([id, value]) => {
    const select = document.getElementById(id);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, [id, value]);
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode && window.ActionPanel);
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });
    await page.evaluate(() => applyStateObject({ class: "rogue", level: "9", background: "soldier", race: "human" }));
    const sneak = ["action", "dynamic-action-rogue-curated-sneak-attack"];
    assert.match(await description(...sneak), /伏擊/u, "the Thief's Supreme Sneak joins Sneak Attack");
    await choose("subclass", "test");
    assert.doesNotMatch(await description(...sneak), /伏擊/u, "another rogue subclass never gets Supreme Sneak");
    assert.match(await description(...sneak), /靈巧打擊/u, "class features still join Sneak Attack");
    await choose("subclass", "thief");
    assert.match(await description(...sneak), /伏擊/u, "switching back restores Supreme Sneak");
    await page.evaluate(() => applyStateObject({ class: "monk", level: "10", background: "soldier", race: "human" }));
    const focus = ["bonus", "dynamic-bonus-monk-curated-focused-aim"];
    assert.match(await description(...focus), /散打技巧/u, "Open Hand Technique joins Monk's Focus");
    await choose("subclass", "test");
    const testFocus = await description(...focus);
    assert.doesNotMatch(testFocus, /散打技巧/u, "another monk subclass never gets Open Hand Technique");
    assert.match(testFocus, /凝神入微/u, "the class feature Heightened Focus still joins");
    console.log("Subclass append: subclass features join class buttons only for their own subclass, class features always, and switching subclasses rebuilds the buttons passed.");
  } finally {
    await page.close();
  }
}

async function verifySubclassSelection(browser, url) {
  const fixture = createSubclassFixture();
  const withFixture = async page => page.route("**/class-content.private.generated.js*", route => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: fixture }));
  const blank = { __spellManagement: { version: 2, manual: false, entries: [] }, background: "soldier", race: "human" };
  const open = async (page, target = url) => {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
    await page.goto(target);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });
  };
  const state = page => page.evaluate(() => ({
    value: document.getElementById("subclass").value,
    options: Array.from(document.getElementById("subclass").options, option => option.value),
    visible: !document.getElementById("subclass-control").classList.contains("is-hidden"),
    sections: Array.from(document.querySelectorAll("#classFeatures section[data-subclass]"), section => section.dataset.featureId),
    spells: SpellManagement.getEntries().filter(entry => entry.spellSource === "subclass").map(entry => entry.sourceKey)
  }));
  const single = await newUiPage(browser);
  try {
    // One subclass: the select shows from the subclass level but stays locked, and saves the class's default subclass.
    await open(single);
    await single.evaluate(blank => applyStateObject({ ...blank, class: "cleric", level: "3" }), blank);
    const current = await state(single);
    assert.deepEqual([current.value, current.options, current.visible], ["life", ["life"], true], "a single subclass is selected and shown");
    assert.equal(await single.evaluate(() => document.getElementById("subclass").disabled), true, "a single subclass cannot be changed");
    await single.evaluate(blank => applyStateObject({ ...blank, class: "cleric", level: "2" }), blank);
    assert.equal((await state(single)).visible, false, "a single subclass still waits for the subclass level");
    await single.evaluate(blank => applyStateObject({ ...blank, class: "cleric", level: "3" }), blank);
    assert.equal((await single.evaluate(() => collectStateObject())).subclass, "life");
    assert.ok(current.spells.includes("subclass-cleric-生命領域-1-bless-0"), "subclass spells keep their saved source keys");
  } finally { await single.close(); }

  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  try {
    await withFixture(page);
    await open(page);
    await page.evaluate(blank => applyStateObject({ ...blank, class: "cleric", level: "2" }), blank);
    assert.equal((await state(page)).visible, false, "the select waits for the subclass level");
    await page.evaluate(blank => applyStateObject({ ...blank, class: "cleric", level: "6" }), blank);
    let current = await state(page);
    assert.deepEqual([current.value, current.options, current.visible], ["life", ["life", "test"], true], "two subclasses show the select with the default first");
    assert.ok(current.sections.includes("cleric-blessed-healer") && !current.sections.includes("cleric-test-choice"));
    await page.locator("#subclass").selectOption("test");
    current = await state(page);
    assert.deepEqual(current.sections, ["cleric-test-domain-spells", "cleric-test-choice"], "the class page shows only the selected subclass");
    assert.deepEqual(current.spells, ["subclass-cleric-測試領域-1-shield-0", "subclass-cleric-測試領域-2-misty-step-1"], "subclass spells follow the selected subclass");
    assert.equal(await page.locator("#classCreationInfo .class-feature-table tbody tr:nth-child(6) td:nth-child(3)").textContent(), "-", "the table drops subclass features the subclass lacks");
    assert.ok(await page.evaluate(() => getClassFeatureChoiceIssues().some(issue => issue.message === "牧師測試選擇尚未選擇。")), "the selected subclass's options are reminded");
    assert.deepEqual(await page.evaluate(() => getClassFeatureRules("cleric").filter(feature => feature.subclass).map(feature => feature.id)),
      ["cleric-test-domain-spells", "cleric-test-choice"], "tabletop and PDF features follow the selected subclass");
    assert.equal(await page.evaluate(() => getSelectedSubclass("cleric").name), "測試領域");

    // Autosave restores the subclass; old data without the field uses the default; an unknown subclass falls back with a warning.
    await page.evaluate(() => saveAllFields());
    await page.reload();
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    assert.equal((await state(page)).value, "test", "autosave restores the subclass");
    await page.evaluate(() => { const data = collectStateObject(); delete data.subclass; applyStateObject(data); });
    assert.equal((await state(page)).value, "life", "data without a subclass uses the default subclass");
    await page.evaluate(() => applyStateObject({ ...collectStateObject(), subclass: "missing" }));
    assert.equal((await state(page)).value, "life");
    await page.getByText("無法辨識存檔中的子職，已改為「生命領域」。").waitFor();
    await page.evaluate(() => applyStateObject({ ...collectStateObject(), subclass: "test" }));
    assert.equal((await state(page)).value, "test", "JSON data restores the subclass");

    // Share data carries the subclass and locks it like the class.
    const hash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const shared = await newUiPage(browser);
    try {
      await withFixture(shared);
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
      await open(shared, sharedUrl.href);
      assert.deepEqual(await shared.evaluate(() => [window.SHARE_MODE, document.getElementById("subclass").value, document.getElementById("subclass").disabled]), [true, "test", true], "share restores and locks the subclass");
    } finally { await shared.close(); }
    console.log("Subclass selection: single-subclass default, select visibility, class page/spells/reminders/features, autosave, missing and unknown fields and share lock passed.");
  } finally { await page.close(); }
}

// 第一次開啟（沒有角色存檔）：擲骰開、負重收起，之後記住玩家的選擇；已有存檔的裝置維持原本的狀態。
async function verifyFirstLoadDefaults(browser, url) {
  const state = page => page.evaluate(() => [document.getElementById("dice-system-toggle").checked, document.getElementById("inventory-weight-toggle").getAttribute("aria-pressed")]);
  const context = await browser.newContext();
  const returning = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(url);
    assert.deepEqual(await state(page), [true, "false"], "a new device starts with dice on and the weight bar hidden");
    await page.evaluate(() => {
      document.getElementById("dice-system-toggle").click();
      document.getElementById("inventory-weight-toggle").click();
    });
    await page.reload();
    assert.deepEqual(await state(page), [false, "true"], "the player's own choices survive a reload without an autosave");
    await Promise.all([page.waitForNavigation(), page.evaluate(() => { setTimeout(clearAppStateAndReload, 0); })]);
    assert.deepEqual(await state(page), [false, "true"], "clearing character records keeps both device switches");
    await returning.addInitScript(() => localStorage.setItem("dndchar_autosave_v1", JSON.stringify({ class: "fighter", level: "2" })));
    const existing = await returning.newPage();
    await existing.goto(url);
    assert.deepEqual(await state(existing), [false, "true"], "a device that already has a character keeps its previous defaults");
    assert.deepEqual(await existing.evaluate(() => [localStorage.getItem("dnd.diceSystemEnabled.v1"), localStorage.getItem("dnd.inventoryWeightHidden.v1")]), [null, null], "first-load defaults are not written for existing players");

    // 歡迎視窗的備份提醒給 Safari 與 iPhone、iPad 上的所有瀏覽器（同一套引擎）；其他瀏覽器、加到主畫面的 App 與分享模式都不顯示。
    const shareHash = await existing.evaluate(() => encodeStateToHash(collectShareState()));
    const safariAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const noteShown = async ({ userAgent, vendor, standalone = false, target = url, production = false, recommend = false, ipad = false, width = 390 }) => {
      const visitor = await browser.newContext({ userAgent, viewport: { width, height: 844 }, serviceWorkers: "block" });
      try {
        if (vendor) await visitor.addInitScript(({ vendor, standalone, ipad }) => {
          Object.defineProperty(Navigator.prototype, "vendor", { get: () => vendor });
          Object.defineProperty(Navigator.prototype, "standalone", { get: () => standalone });
          if (ipad) {
            Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" });
            Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 });
          }
        }, { vendor, standalone, ipad });
        if (production) {
          const local = new URL(target).origin;
          await visitor.route("**/*", async route => {
            const request = new URL(route.request().url());
            if (request.origin !== "https://twd20.com") return route.abort();
            const response = await visitor.request.get(local + request.pathname + request.search);
            await route.fulfill({ response });
          });
          target = target.replace(local, "https://twd20.com");
        }
        const visit = await visitor.newPage();
        await visit.goto(target);
        await visit.locator("#legal-ack-btn").waitFor();
        const note = visit.locator("#legal-pwa-note");
        assert.equal(await note.isVisible(), recommend, `install advice: ${userAgent}, ${target.split("#")[0]}`);
        if (recommend) {
          assert(await note.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
          const installBox = await note.boundingBox();
          const dismissBox = await visit.locator(".legal-modal-dismiss").boundingBox();
          assert(installBox.y + installBox.height <= dismissBox.y, "install advice appears above the dismissal preference");
          const backupBox = await visit.locator("#legal-safari-note").boundingBox();
          if (backupBox) assert(backupBox.y + backupBox.height <= installBox.y, "Safari backup advice appears first");
          if (process.env.DND_UI_SCREENSHOT_DIR && userAgent === safariAgent) {
            fs.mkdirSync(process.env.DND_UI_SCREENSHOT_DIR, { recursive: true });
            await visit.locator(".legal-modal-card").screenshot({ path: path.join(process.env.DND_UI_SCREENSHOT_DIR, "apple-welcome.png") });
          }
        }
        return await visit.locator("#legal-safari-note").isVisible();
      } finally { await visitor.close(); }
    };
    const apple = "Apple Computer, Inc.";
    assert.equal(await page.locator("#legal-safari-note").isHidden(), true, "desktop Chromium never sees the backup note");
    const macSafari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
    assert.equal(await noteShown({ userAgent: safariAgent, vendor: apple }), true, "local Safari sees only the backup note");
    assert.equal(await noteShown({ userAgent: safariAgent, vendor: apple, production: true, recommend: true }), true, "iPhone Safari");
    assert.equal(await noteShown({ userAgent: macSafari, vendor: apple, production: true, recommend: true, width: 1280 }), true, "Mac Safari");
    assert.equal(await noteShown({ userAgent: macSafari.replace("Version/17.5", "CriOS/126.0"), ipad: true, vendor: apple, production: true, recommend: true }), true, "iPad Chrome using a desktop user agent sees the backup note");
    assert.equal(await noteShown({ userAgent: safariAgent.replace("Version/17.5", "Version/17.0 EdgiOS/126.0.2592.56"), vendor: apple, production: true, recommend: true }), true, "Edge on iOS sees the backup note");
    assert.equal(await noteShown({ userAgent: safariAgent.replace("Version/17.5", "CriOS/126.0.6478.153"), vendor: apple }), true, "Chrome on iOS sees the backup note");
    assert.equal(await noteShown({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36" }), false, "Android Chrome does not show it");
    assert.equal(await noteShown({ userAgent: safariAgent, vendor: apple, standalone: true, production: true }), false, "a Home Screen web app does not show it");
    assert.equal(await noteShown({ userAgent: safariAgent, vendor: apple, target: `${url}${shareHash}`, production: true }), false, "share mode saves nothing, so it has no backup note");
    console.log("First-load defaults: new device, remembered choices, existing players and the Apple backup note passed.");
  } finally {
    await context.close();
    await returning.close();
  }
}

// 物品欄（__inventory）經 autosave、JSON 與分享都能完整還原；舊資料把已裝備的物品補進物品欄，不清掉選擇。
async function verifyInventoryPersistence(browser, url) {
  const page = await newUiPage(browser);
  const unsafeName = "<img src=x onerror=__inv=1>";
  const state = { class: "fighter", level: "3", str: "15", mainHand: "長劍", offHand: "盾牌", armor: "鎖子甲", "gear-notes": "自由文字",
    __inventory: { version: 1, items: [
      { uid: "sword", itemId: "長劍", quantity: 1 }, { uid: "shield", itemId: "盾牌", quantity: 1 }, { uid: "mail", itemId: "鎖子甲", quantity: 1 },
      { uid: "pack", itemId: "背包", quantity: 1 }, { uid: "pouch", itemId: "小包", quantity: 1, in: "pack" },
      { uid: "gem", name: unsafeName, quantity: 3, weight: 0.5, desc: "<b>藍寶石</b>\n很亮", in: "pouch" }, { uid: "rope", itemId: "繩索", quantity: 2, in: "pack" },
      { uid: "kit", itemId: "醫療包", quantity: 1, source: "initial" },
      { uid: "scroll", itemId: "法術卷軸", name: "命令術法術卷軸", quantity: 2, spellId: "command" }
    ] } };
  const snapshot = target => target.evaluate(() => ({
    inventory: Inventory.formatText(), entries: Inventory.getState().items.length, weight: Inventory.getWeight().weight,
    desc: Inventory.entries().find(entry => entry.uid === "gem")?.desc,
    scrollSpell: Inventory.entries().find(entry => entry.uid === "scroll")?.spellId,
    slots: ["mainHand", "offHand", "armor"].map(id => document.getElementById(id).value), notes: document.getElementById("gear-notes").value,
    unsafe: Boolean(window.__inv) || Boolean(document.querySelector("#inventory-panel img"))
  }));
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.Inventory && window.InventoryUI);
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, state);
    const expected = await snapshot(page);
    assert.equal(expected.inventory, `長劍、盾牌、鎖子甲、背包（小包（${unsafeName} ×3）、繩索 ×2）、醫療包、命令術法術卷軸 ×2`);
    assert.deepEqual(expected.slots, ["長劍", "盾牌", "鎖子甲"]);
    assert.equal(expected.desc, "<b>藍寶石</b>\n很亮", "custom item descriptions are kept as text");
    assert.equal(expected.scrollSpell, "command", "scrolls keep their spell id");
    assert.equal(expected.unsafe, false, "custom item names render as text");
    await page.goto(url);
    assert.deepEqual(await snapshot(page), expected, "autosave restores the inventory and its equipped items");

    const exported = await page.evaluate(() => collectStateObject());
    assert.equal(exported.__inventory.items.length, 9, "JSON export carries the inventory");
    const hash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const shared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
      await shared.goto(sharedUrl.href);
      await shared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await snapshot(shared), expected, "share restores the inventory");
    } finally { await shared.close(); }

    // An empty inventory is still shared, so it is not mistaken for legacy data.
    const emptyShare = await page.evaluate(() => { applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); return collectShareState().__inventory; });
    assert.deepEqual(emptyShare, { version: 1, items: [] });

    // 主手／副手的固定選項（徒手、臨時武器）、臨時武器的「投擲」勾選與傷害類型：autosave、JSON 與分享都還原，不補進物品欄。舊存檔武僧的「武藝」照舊。
    const fixedSnapshot = target => target.evaluate(() => [Inventory.entries().length, document.getElementById("mainHand").value,
      document.getElementById("offHand").value, document.getElementById("mainHandImprovisedThrown").checked, document.getElementById("improvisedDamageType").value,
      document.getElementById("atk-main-name").value, document.getElementById("atk-main-dmg").value]);
    await page.evaluate(() => { applyStateObject({ class: "fighter", level: "1", str: "12", dex: "16", mainHand: "臨時武器", mainHandImprovisedThrown: true, offHand: "徒手",
      improvisedDamageType: "piercing", __inventory: { version: 1, items: [] } }); saveAllFields(); });
    const fixedExpected = [0, "臨時武器", "徒手", true, "piercing", "臨時武器（投擲）", "1d4+3穿刺"];
    assert.deepEqual(await fixedSnapshot(page), fixedExpected);
    const fixedExport = await page.evaluate(() => collectStateObject());
    assert.deepEqual([fixedExport.mainHand, fixedExport.offHand, fixedExport.mainHandImprovisedThrown, fixedExport.improvisedDamageType], ["臨時武器", "徒手", true, "piercing"],
      "JSON export carries the fixed hand choices");
    // 分享只帶拿著臨時武器那一手的勾選；沒有這個欄位的舊資料等於沒勾。
    assert.deepEqual(await page.evaluate(() => { const shared = collectShareState(); return [shared.mainHandImprovisedThrown, Object.hasOwn(shared, "offHandImprovisedThrown")]; }),
      [true, false], "share carries only the throw tick of the hand holding an improvised weapon");
    assert.deepEqual(await page.evaluate(() => { applyStateObject({ class: "fighter", level: "1", str: "12", dex: "16", mainHand: "臨時武器", __inventory: { version: 1, items: [] } });
      return [document.getElementById("mainHandImprovisedThrown").checked, document.getElementById("atk-main-name").value]; }), [false, "臨時武器"], "no field means not thrown");
    await page.evaluate(() => { applyStateObject({ class: "fighter", level: "1", str: "12", dex: "16", mainHand: "臨時武器", mainHandImprovisedThrown: true, offHand: "徒手",
      improvisedDamageType: "piercing", __inventory: { version: 1, items: [] } }); saveAllFields(); });
    await page.goto(url);
    assert.deepEqual(await fixedSnapshot(page), fixedExpected, "autosave restores the fixed hand choices");
    const fixedHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const fixedShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = fixedHash;
      await fixedShared.goto(sharedUrl.href);
      await fixedShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await fixedSnapshot(fixedShared), fixedExpected, "share restores the fixed hand choices");
    } finally { await fixedShared.close(); }
    // 徒手打擊的來源（#unarmedStrikeSource，規劃 20.6）：autosave、JSON、分享都還原（來源不在時照樣保留）；分享只在主手或副手是徒手時帶。
    const sourceState = { class: "fighter", level: "4", str: "16", dex: "14", mainHand: "徒手", offHand: "", unarmedStrikeSource: "item:demon-armor", __inventory: { version: 1, items: [] } };
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, sourceState);
    assert.equal(await page.evaluate(() => collectStateObject().unarmedStrikeSource), "item:demon-armor", "JSON export carries the unarmed source");
    assert.equal(await page.evaluate(() => collectShareState().unarmedStrikeSource), "item:demon-armor", "share carries the unarmed source while a hand is unarmed");
    assert.equal(await page.evaluate(() => { applyStateObject({ class: "fighter", level: "4", mainHand: "長劍", unarmedStrikeSource: "item:demon-armor",
      __inventory: { version: 1, items: [{ uid: "sword", itemId: "長劍", quantity: 1 }] } }); return Object.hasOwn(collectShareState(), "unarmedStrikeSource"); }), false,
    "share leaves the unarmed source out when no hand is unarmed");
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, sourceState);
    await page.goto(url);
    assert.equal(await page.inputValue("#unarmedStrikeSource"), "item:demon-armor", "autosave restores the unarmed source");
    const sourceHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const sourceShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = sourceHash;
      await sourceShared.goto(sharedUrl.href);
      await sourceShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.equal(await sourceShared.inputValue("#unarmedStrikeSource"), "item:demon-armor", "share restores the unarmed source");
      assert.deepEqual(await sourceShared.evaluate(() => { const select = document.getElementById("unarmed-source-select"); return [select.inert, select.dataset.shareLocked || ""]; }), [false, ""],
        "the unarmed source menu stays switchable in share mode");
    } finally { await sourceShared.close(); }
    // 先寫完排著的自動存檔，換頁時才不會蓋掉這份舊存檔。
    await page.evaluate(() => { flushPendingAutosave(); dndStorage.setItem("dndchar_autosave_v1", JSON.stringify({ class: "monk", level: "1", dex: "16", mainHand: "武藝", offHand: "武藝" })); });
    await page.goto(url);
    assert.deepEqual(await page.evaluate(() => [Inventory.entries().length, document.getElementById("mainHand").value, document.getElementById("offHand").value,
      document.getElementById("atk-main-dmg").value]), [0, "武藝", "武藝", "1d6+3鈍擊"], "a legacy monk save keeps 武藝 in both hands");
    await page.evaluate(() => flushPendingAutosave());

    // Legacy saves (no __inventory) put the equipped weapons, armor and shield into the inventory and keep the text.
    await page.evaluate(() => dndStorage.setItem("dndchar_autosave_v1", JSON.stringify({ class: "fighter", level: "1", mainHand: "短劍", offHand: "短劍", armor: "皮甲", "gear-notes": "購買物品：繩索" })));
    await page.goto(url);
    assert.deepEqual(await snapshot(page).then(({ inventory, slots, notes }) => ({ inventory, slots, notes })),
      { inventory: "短劍、短劍、皮甲", slots: ["短劍", "短劍", "皮甲"], notes: "購買物品：繩索" }, "legacy autosave seeds the equipped items");
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "1", offHandAsMain: true, main2Shield: true, mainHand: "長劍", offHand: "短劍", "shield-proficiency": true }));
    assert.equal(await page.evaluate(() => Inventory.formatText()), "長劍、短劍、盾牌", "legacy alternate-main shield seeds when equipped");

    // Saves that have an inventory but lack an equipped item get only the missing count; the player's own stack keeps its source.
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "1", mainHand: "短劍", offHand: "短劍", armor: "皮甲", __inventory: { version: 1, items: [{ uid: "own", itemId: "短劍", quantity: 1 }] } }));
    assert.deepEqual(await page.evaluate(() => [Inventory.entries().map(entry => [entry.itemId, entry.quantity, entry.source || ""]),
      ["mainHand", "offHand", "armor"].map(id => document.getElementById(id).selectedOptions[0].textContent)]),
    [[["短劍", 1, ""], ["短劍", 1, ""], ["皮甲", 1, "equipped"]], ["短劍", "短劍", "皮甲"]], "missing equipped items are added on load");

    // Text mode is saved with the character: autosave, JSON and share keep it, and nothing is added to the inventory.
    const textState = { class: "fighter", level: "1", mainHand: "巨劍", "gear-notes": "物品欄：巨劍", __inventory: { version: 1, textOnly: true, items: [] } };
    await page.evaluate(textState => { applyStateObject(textState); saveAllFields(); }, textState);
    await page.goto(url);
    const textSnapshot = target => target.evaluate(() => [Inventory.isTextOnly(), Inventory.entries().length, document.getElementById("mainHand").value,
      document.getElementById("inventory-text-only").getAttribute("aria-pressed"), document.getElementById("inventory-tags").hidden]);
    assert.deepEqual(await textSnapshot(page), [true, 0, "巨劍", "true", true], "autosave keeps text mode without adding the equipped weapon");
    assert.deepEqual(await page.evaluate(() => [collectStateObject().__inventory, collectShareState().__inventory]),
      [{ version: 1, textOnly: true, items: [] }, { version: 1, textOnly: true, items: [] }], "JSON export and share carry text mode");
    const textHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const textShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = textHash;
      await textShared.goto(sharedUrl.href);
      await textShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await textSnapshot(textShared), [true, 0, "巨劍", "true", true], "share restores text mode");
    } finally { await textShared.close(); }
    // Magic items keep their id and options through autosave, JSON and share; old saves without magic are unaffected.
    const magicState = { class: "fighter", level: "1", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: [
      { uid: "plus", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } },
      { uid: "bag", quantity: 1, magic: { id: "bag-of-holding" } },
      { uid: "lost", quantity: 2, magic: { id: "no-such-item", foo: "bar" } },
      { uid: "potion", itemId: "治療藥水", quantity: 1 },
      { uid: "scroll", itemId: "法術卷軸", name: "命令術法術卷軸", quantity: 1 }
    ] } };
    const magicSnapshot = target => target.evaluate(() => ({ state: Inventory.getState().items, text: Inventory.formatText() }));
    const magicExpected = { state: magicState.__inventory.items, text: "長劍+2、次元袋、未知魔法物品 ×2、治療藥水、命令術法術卷軸" };
    await page.evaluate(magicState => { applyStateObject(magicState); saveAllFields(); }, magicState);
    assert.deepEqual(await magicSnapshot(page), magicExpected, "magic items load with the agreed shape");
    await page.goto(url);
    assert.deepEqual(await magicSnapshot(page), magicExpected, "autosave restores magic items");
    assert.deepEqual(await page.evaluate(() => collectStateObject().__inventory.items), magicState.__inventory.items, "JSON export carries magic items");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); applyStateObject(data); });
    assert.deepEqual(await magicSnapshot(page), magicExpected, "JSON import restores magic items");
    const magicHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const magicShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = magicHash;
      await magicShared.goto(sharedUrl.href);
      await magicShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await magicSnapshot(magicShared), magicExpected, "share restores magic items");
      assert.equal(await magicShared.evaluate(() => { EquipmentShop.open(); return Boolean(document.querySelector(".equipment-shop__magic-toggle")); }), false, "share mode cannot switch to the magic shop");
    } finally { await magicShared.close(); }
    // 魔法物品取得開關：角色欄位，跟著 autosave、JSON、分享走；舊資料沒有這個欄位就是關閉；匯入預檢只收布林值；分享模式只顯示狀態。
    const acquireSnapshot = target => target.evaluate(() => [document.getElementById("magic-item-acquire").checked,
      document.getElementById("inventory-magic-toggle").getAttribute("aria-pressed")]);
    await page.evaluate(() => dndStorage.setItem("dndchar_autosave_v1", JSON.stringify({ class: "fighter", level: "1" })));
    await page.goto(url);
    assert.deepEqual(await acquireSnapshot(page), [false, "false"], "old saves without the field keep the magic item switch off");
    await page.evaluate(() => { applyStateObject({ class: "fighter", level: "1", "magic-item-acquire": true }); saveAllFields(); });
    await page.goto(url);
    assert.deepEqual(await acquireSnapshot(page), [true, "true"], "autosave keeps the magic item switch");
    assert.equal(await page.evaluate(() => collectStateObject()["magic-item-acquire"]), true, "JSON export carries the magic item switch");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", "magic-item-acquire": false }); applyStateObject(data); });
    assert.deepEqual(await acquireSnapshot(page), [true, "true"], "JSON import restores the magic item switch");
    assert.deepEqual(await page.evaluate(() => ["yes", 1, null, {}].map((value) => {
      try { validateCharacterState({ class: "fighter", "magic-item-acquire": value }); return "accepted"; } catch (error) { return error.message; }
    })), Array(4).fill("魔法物品開關格式不正確"), "the import precheck only accepts a boolean switch");
    const acquireHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const offHash = await page.evaluate(async () => {
      const data = collectShareState();
      const off = { ...data };
      delete off["magic-item-acquire"];
      return [Object.hasOwn(data, "magic-item-acquire"), await encodeStateToHash(off)];
    });
    assert.equal(offHash[0], true, "share carries the switch when it is on");
    const acquireShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = acquireHash;
      await acquireShared.goto(sharedUrl.href);
      await acquireShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await acquireSnapshot(acquireShared), [true, "true"], "share restores the magic item switch");
      await acquireShared.evaluate(() => { showTab("equipment"); document.getElementById("inventory-more").click(); document.getElementById("inventory-magic-toggle").click(); });
      assert.deepEqual([...await acquireSnapshot(acquireShared), await acquireShared.evaluate(() => [document.getElementById("inventory-magic-toggle").getAttribute("aria-disabled"),
        document.getElementById("magic-item-acquire").dataset.shareLocked, Array.from(document.querySelectorAll('[role="alertdialog"]')).some(dialog => dialog.textContent.includes("開啟魔法物品"))])],
      [true, "true", ["true", "true", false]], "share mode shows the switch read-only");
      sharedUrl.hash = offHash[1];
      await acquireShared.goto(sharedUrl.href);
      await acquireShared.reload();
      await acquireShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await acquireSnapshot(acquireShared), [false, "false"], "a share link with the switch off stays off");
    } finally { await acquireShared.close(); }
    // 昏迷掉落紀錄（跑團狀態 droppedHands）：autosave、JSON、分享都帶；舊資料沒有就是空的；匯入預檢只收四個欄位的物件。
    const dropped = { mainHand: "長劍", offHand: "盾牌", main2Shield: false, main2ShieldItem: "" };
    const droppedState = { class: "fighter", level: "1", hp: "10", mainHand: "", offHand: "", droppedHands: dropped,
      __inventory: { version: 1, items: [{ uid: "sword", itemId: "長劍", quantity: 1 }, { uid: "shield", itemId: "盾牌", quantity: 1 }] } };
    const droppedSnapshot = target => target.evaluate(() => (TabletopMode.setMode("tabletop"), TabletopMode.setPanel("overview"), [TabletopMode.collectState().droppedHands || null,
      document.getElementById("tabletop-dropped-hands").hidden, document.getElementById("tabletop-dropped-hands").textContent]));
    const droppedExpected = [dropped, false, "昏迷時掉落：長劍、盾牌撿回不用了"];
    await page.evaluate(() => dndStorage.setItem("dndchar_autosave_v1", JSON.stringify({ class: "fighter", level: "1" })));
    await page.goto(url);
    assert.equal(await page.evaluate(() => Object.hasOwn(TabletopMode.collectState(), "droppedHands")), false, "old saves have no drop record");
    await page.evaluate((state) => { applyStateObject(state); saveAllFields(); }, droppedState);
    await page.goto(url);
    assert.deepEqual(await droppedSnapshot(page), droppedExpected, "autosave keeps the drop record");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", droppedHands: null }); applyStateObject(data); });
    assert.deepEqual(await droppedSnapshot(page), droppedExpected, "JSON import restores the drop record");
    assert.deepEqual(await page.evaluate(() => ["x", [], { mainHand: 1 }, { mainHand: "長".repeat(101) }, { main2Shield: "yes" }, { extra: "" }].map((value) => {
      try { validateCharacterState({ class: "fighter", droppedHands: value }); return "accepted"; } catch (error) { return error.message; }
    })), Array(6).fill("昏迷掉落紀錄格式不正確"), "the import precheck rejects malformed drop records");
    assert.equal(await page.evaluate(() => { validateCharacterState({ class: "fighter", droppedHands: null }); return true; }), true);
    const droppedHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const droppedShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = droppedHash;
      await droppedShared.goto(sharedUrl.href);
      await droppedShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await droppedSnapshot(droppedShared), droppedExpected, "share restores the drop record");
    } finally { await droppedShared.close(); }
    // 裝備欄位寫魔法款的名稱，經 autosave、JSON、分享都還原，普通與魔法同名時不互換；同調（attuned）與穿戴（worn）一起還原，普通物品的存檔不多欄位。
    // 手持的魔杖放在副手，同樣以名稱還原。
    const equippedState = { class: "fighter", level: "5", str: "16", dex: "14", mainHand: "長劍+2", offHand: "戰法魔杖+1", armor: "", __inventory: { version: 1, items: [
      { uid: "plain", itemId: "長劍", quantity: 1 },
      { uid: "plus", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } },
      { uid: "ring", quantity: 1, magic: { id: "ring-of-protection" }, attuned: true, worn: true },
      { uid: "spare", quantity: 1, magic: { id: "ring-of-protection" } },
      { uid: "wand", quantity: 1, magic: { id: "wand-of-the-war-mage-plus", bonus: 1 } }
    ] } };
    const equippedSnapshot = target => target.evaluate(() => {
      const select = document.getElementById("mainHand");
      return {
        option: select.selectedOptions[0].textContent, off: document.getElementById("offHand").value, state: Inventory.getState().items,
        slots: Inventory.entries().filter(entry => entry.slot).map(entry => entry.uid), hit: document.getElementById("atk-main-hit").value,
        ac: document.getElementById("ac-display").value, equipped: [...document.querySelectorAll('[data-inventory-group="equipped"] .inventory-tag')].map(tag => tag.dataset.inventoryUid)
      };
    });
    const equippedExpected = { option: "長劍+2", off: "戰法魔杖+1", state: equippedState.__inventory.items, slots: ["plus", "wand"], hit: "+8", ac: "13", equipped: ["plus", "wand", "ring"] };
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, equippedState);
    assert.deepEqual(await equippedSnapshot(page), equippedExpected, "a magic item equipped next to its plain twin loads as itself");
    await page.goto(url);
    assert.deepEqual(await equippedSnapshot(page), equippedExpected, "autosave restores the equipped magic item and attunement");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); applyStateObject(data); });
    assert.deepEqual(await equippedSnapshot(page), equippedExpected, "JSON restores the equipped magic item and attunement");
    const equippedHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const equippedShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = equippedHash;
      await equippedShared.goto(sharedUrl.href);
      await equippedShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await equippedSnapshot(equippedShared), equippedExpected, "share restores the equipped magic item and attunement");
      await equippedShared.evaluate(() => InventoryUI.openItemDialog("ring"));
      const sharedRing = equippedShared.locator('.app-dialog[data-variant="inventory-item"]');
      await sharedRing.waitFor();
      assert.equal(await sharedRing.getByRole("button", { name: /同調/u }).count(), 0, "share mode cannot toggle attunement");
      assert.equal(await sharedRing.getByRole("button", { name: /穿上|卸下/u }).count(), 0, "share mode cannot wear or take off rings");
      assert.match(await sharedRing.locator(".inventory-item-actions").innerText(), /穿戴中、同調中/u, "share mode shows the worn state");
    } finally { await equippedShared.close(); }
    // 第 8 步：裝備中的彈藥（ammo）存在那一筆上，留在箭袋裡也一樣；autosave、JSON、分享都還原，加值跟著長弓。分享模式只顯示狀態、不能換。
    // 用完的彈藥保留 ×0（唯一可以數量 0 的物品），也一起還原。
    const ammoState = { class: "fighter", level: "5", str: "16", dex: "14", mainHand: "長弓", offHand: "", armor: "", __inventory: { version: 1, items: [
      { uid: "bow", itemId: "長弓", quantity: 1 },
      { uid: "quiver", itemId: "箭袋", quantity: 1 },
      { uid: "plus", itemId: "箭矢", quantity: 12, in: "quiver", magic: { id: "ammunition-plus", bonus: 1 }, ammo: true },
      { uid: "plain", itemId: "箭矢", quantity: 20, in: "quiver" },
      { uid: "empty", itemId: "箭矢", quantity: 0, magic: { id: "ammunition-plus", bonus: 1 } }
    ] } };
    const ammoSnapshot = target => target.evaluate(() => ({ state: Inventory.getState().items, attack: [document.getElementById("atk-main-hit").value, document.getElementById("atk-main-dmg").value] }));
    const ammoExpected = { state: ammoState.__inventory.items, attack: ["+6", "1d8+3穿刺"] };
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, ammoState);
    assert.deepEqual(await ammoSnapshot(page), ammoExpected, "the equipped ammunition applies its bonus");
    await page.goto(url);
    assert.deepEqual(await ammoSnapshot(page), ammoExpected, "autosave restores the equipped ammunition");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); applyStateObject(data); });
    assert.deepEqual(await ammoSnapshot(page), ammoExpected, "JSON restores the equipped ammunition");
    assert.deepEqual(await page.evaluate(() => [true, "yes", 1].map(ammo => {
      try { validateCharacterState({ class: "fighter", __inventory: { version: 1, items: [{ uid: "a", itemId: "箭矢", quantity: 1, ammo }] } }); return "accepted"; } catch (error) { return "rejected"; }
    })), ["accepted", "rejected", "rejected"], "the import precheck only accepts a boolean ammo field");
    assert.deepEqual(await page.evaluate(() => [{ itemId: "箭矢" }, { itemId: "彈丸，投石索", ammo: true }, { itemId: "長劍" }, { name: "雜物" }].map(item => {
      try { validateCharacterState({ class: "fighter", __inventory: { version: 1, items: [{ uid: "z", quantity: 0, ...item }] } }); return "accepted"; } catch (error) { return "rejected"; }
    })), ["accepted", "accepted", "rejected", "rejected"], "the import precheck accepts a quantity of 0 only for ammunition");
    const ammoHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const ammoShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = ammoHash;
      await ammoShared.goto(sharedUrl.href);
      await ammoShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await ammoSnapshot(ammoShared), ammoExpected, "share restores the equipped ammunition");
      await ammoShared.evaluate(() => InventoryUI.openItemDialog("plus"));
      const sharedAmmo = ammoShared.locator('.app-dialog[data-variant="inventory-item"]');
      await sharedAmmo.waitFor();
      assert.equal(await sharedAmmo.getByRole("button", { name: /裝備箭矢|卸下箭矢/u }).count(), 0, "share mode cannot change the equipped ammunition");
      assert.match(await sharedAmmo.locator(".inventory-item-actions").innerText(), /裝備中。跑團模式擲短弓、長弓的命中時扣 1 枚。/u, "share mode shows the ammunition state");
    } finally { await ammoShared.close(); }
    // 第 9 步：魔法容器（次元袋、吞噬袋等）裡的物品存在原本的 in 欄位，autosave、JSON、分享都還原，異次元容器裡的物品不算重量。
    // 舊存檔的這些袋子以前不是容器：一筆兩件的次元袋載入拆成兩筆。分享模式不計吞噬袋的時間。
    const bagState = { class: "fighter", level: "5", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: [
      { uid: "holding", quantity: 1, magic: { id: "bag-of-holding" } },
      { uid: "rope", itemId: "繩索", quantity: 1, in: "holding" },
      { uid: "devour", quantity: 1, magic: { id: "bag-of-devouring" } },
      { uid: "torch", itemId: "火把", quantity: 2, in: "devour" }
    ] } };
    const bagSnapshot = target => target.evaluate(() => ({ state: Inventory.getState().items, weight: Inventory.getWeight().weight }));
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, bagState);
    const bagExpected = { state: bagState.__inventory.items, weight: await page.evaluate(() => Inventory.getUnitWeight(Inventory.getEntry("holding")) + 2 * Inventory.getUnitWeight(Inventory.getEntry("torch"))) };
    assert.deepEqual(await bagSnapshot(page), bagExpected, "items sit in the magic bags; the rope in the bag of holding weighs nothing");
    await page.goto(url);
    assert.deepEqual(await bagSnapshot(page), bagExpected, "autosave restores items in the magic bags");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); applyStateObject(data); });
    assert.deepEqual(await bagSnapshot(page), bagExpected, "JSON restores items in the magic bags");
    assert.deepEqual(await page.evaluate(() => {
      applyStateObject({ class: "fighter", level: "5", __inventory: { version: 1, items: [{ uid: "old", quantity: 2, magic: { id: "bag-of-holding" } }, { uid: "r", itemId: "繩索", quantity: 1 }] } });
      return Inventory.getState().items.map(item => [item.magic?.id || item.itemId, item.quantity, item.uid === "old"]);
    }), [["bag-of-holding", 1, true], ["bag-of-holding", 1, false], ["繩索", 1, false]], "an old save's stack of two bags of holding loads as two containers");
    await page.evaluate(state => applyStateObject(state), bagState);
    const bagHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const bagShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = bagHash;
      await bagShared.goto(sharedUrl.href);
      await bagShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await bagSnapshot(bagShared), bagExpected, "share restores items in the magic bags");
      // 分享模式不計時：時鐘往後調一小時、回到頁面，吞噬袋的東西還在、沒有視窗。
      assert.deepEqual(await bagShared.evaluate(() => {
        const realNow = Date.now;
        Date.now = () => realNow() + 3600 * 1000;
        try { document.dispatchEvent(new Event("visibilitychange")); } finally { Date.now = realNow; }
        return [Inventory.descendantsOf("devour").length, document.documentElement.classList.contains("app-dialog-open")];
      }), [1, false], "share mode never times the devouring bag");
    } finally { await bagShared.close(); }
    // 次數池的剩餘次數（charges）存在那一筆物品上，autosave、JSON、分享都還原；舊資料沒有這個欄位就是滿的。
    // 分享模式可以調整次數（和法術位一樣只在頁面記憶體），看的人的本機存檔不變。
    const chargesState = { class: "fighter", level: "5", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: [
      { uid: "wand", quantity: 1, magic: { id: "wand-of-fireballs" }, charges: { charges: 2 } },
      { uid: "rod", itemId: "硬頭錘", quantity: 1, attuned: true, magic: { id: "rod-of-lordly-might" }, charges: { "drain-life": 0, terrify: 0 } },
      { uid: "old", quantity: 1, magic: { id: "wand-of-web" } }
    ] } };
    const chargesSnapshot = target => target.evaluate(() => ["wand", "rod", "old"].map(uid => Inventory.getCharges(Inventory.getEntry(uid)).map(pool => `${pool.id}:${pool.left}/${pool.max}`).join()));
    const chargesExpected = ["charges:2/7", "drain-life:0/1,paralyze:1/1,terrify:0/1", "charges:7/7"];
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, chargesState);
    assert.deepEqual(await chargesSnapshot(page), chargesExpected, "charges load on their entries; an entry without charges is full");
    await page.goto(url);
    assert.deepEqual(await chargesSnapshot(page), chargesExpected, "autosave restores remaining charges");
    assert.deepEqual(await page.evaluate(() => collectStateObject().__inventory.items.map(item => item.charges)), chargesState.__inventory.items.map(item => item.charges), "JSON export carries remaining charges");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); applyStateObject(data); });
    assert.deepEqual(await chargesSnapshot(page), chargesExpected, "JSON import restores remaining charges");
    await page.evaluate(() => saveAllFields());
    assert.equal(await page.evaluate(() => { try { validateCharacterState({ class: "fighter", __inventory: { version: 1, items: [{ quantity: 1, magic: { id: "wand-of-web" }, charges: { charges: -1 } }] } }); return "accepted"; } catch (error) { return "rejected"; } }), "rejected", "the import precheck rejects invalid charges");
    const chargesHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const chargesShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = chargesHash;
      await chargesShared.goto(sharedUrl.href);
      await chargesShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await chargesSnapshot(chargesShared), chargesExpected, "share restores remaining charges");
      await chargesShared.evaluate(() => InventoryUI.openItemDialog("wand"));
      const sharedWand = chargesShared.locator('.app-dialog[data-variant="inventory-item"]');
      await sharedWand.waitFor();
      await sharedWand.getByRole("button", { name: "減少火球魔杖的充能剩餘次數" }).click();
      assert.equal(await chargesShared.evaluate(() => Inventory.getEntry("wand").charges.charges), 1, "share mode can spend charges in page memory");
    } finally { await chargesShared.close(); }
    await page.goto(url);
    assert.deepEqual(await chargesSnapshot(page), chargesExpected, "spending charges on a shared page does not touch the viewer's save");
    // 妙手 13 級「物盡其用」同調 4 件：autosave、JSON、分享都還原 4 件；讀檔只以任何角色可能的最大值 4 為界（第 5 件清掉）。
    // 12 級（或換職業）的存檔帶 4 件同調時保留、標示超過上限，由玩家自己結束；分享模式照樣只顯示。
    const attuneItems = [
      { uid: "ring", quantity: 1, attuned: true, worn: true, magic: { id: "ring-of-protection" } },
      { uid: "cloak", quantity: 1, attuned: true, worn: true, magic: { id: "cloak-of-protection" } },
      { uid: "bracers", quantity: 1, attuned: true, worn: true, magic: { id: "bracers-of-defense" } },
      { uid: "stone", quantity: 1, attuned: true, magic: { id: "stone-of-good-luck" } }
    ];
    const thiefState = { class: "rogue", subclass: "thief", level: "13", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: attuneItems } };
    const attuneSnapshot = target => target.evaluate(() => {
      const button = document.getElementById("attunement-open");
      return [Inventory.getState().items.filter(item => item.attuned).map(item => item.uid), Inventory.getAttunement(), button.textContent, button.classList.contains("is-over-limit")];
    });
    const attuneExpected = [["ring", "cloak", "bracers", "stone"], { count: 4, max: 4, needed: true, over: false }, "同調 4/4", false];
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, thiefState);
    assert.deepEqual(await attuneSnapshot(page), attuneExpected, "a level 13 thief keeps four attuned items");
    await page.goto(url);
    assert.deepEqual(await attuneSnapshot(page), attuneExpected, "autosave restores four attuned items");
    assert.deepEqual(await page.evaluate(() => collectStateObject().__inventory.items), attuneItems, "JSON export carries four attuned items");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); applyStateObject(data); });
    assert.deepEqual(await attuneSnapshot(page), attuneExpected, "JSON import restores four attuned items");
    const attuneHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const overHash = await page.evaluate(async state => encodeStateToHash({ ...collectShareState(), level: state.level }), { level: "12" });
    for (const [label, hash, expected] of [["share", attuneHash, attuneExpected], ["over-limit share", overHash, [attuneExpected[0], { count: 4, max: 3, needed: true, over: true }, "同調 4/3", true]]]) {
      const attuneShared = await newUiPage(browser);
      try {
        const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
        await attuneShared.goto(sharedUrl.href);
        await attuneShared.waitForFunction(() => window.SHARE_MODE === true);
        assert.deepEqual(await attuneSnapshot(attuneShared), expected, `${label} restores four attuned items`);
        if (expected[3]) {
          // 看分享頁的人不能操作，提示只描述現況，不叫人結束同調。
          const overTexts = await attuneShared.evaluate(() => [document.getElementById("inventory-attunement")?.textContent || "", document.getElementById("attunement-open")?.title || ""]);
          assert.deepEqual(overTexts, ["同調 4/3・超過上限", "目前同調 4 件，超過這個角色的上限 3 件（例如降級或換職業後）。"], "the over-limit share view only describes the excess");
        }
      } finally { await attuneShared.close(); }
    }
    // 降到 12 級：同調保留、按鈕標示超過上限；第 5 件同調在讀檔時清掉。
    await page.evaluate(() => { const level = document.getElementById("level"); level.value = "12"; level.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.deepEqual(await attuneSnapshot(page), [attuneExpected[0], { count: 4, max: 3, needed: true, over: true }, "同調 4/3", true], "dropping to level 12 keeps the attunements and flags the excess");
    await page.evaluate(items => applyStateObject({ class: "fighter", level: "13", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: [...items, { uid: "periapt", quantity: 1, attuned: true, magic: { id: "periapt-of-wound-closure" } }] } }), attuneItems);
    assert.deepEqual(await attuneSnapshot(page), [attuneExpected[0], { count: 4, max: 3, needed: true, over: true }, "同調 4/3", true], "loading keeps at most four attunements, even for another class");
    // 屬性有效值不存檔：屬性欄存原值，autosave、JSON、分享還原後由物品重新算出。
    const abilityState = { class: "fighter", level: "5", str: "16", dex: "14", con: "12", mainHand: "雷神之錘（戰錘）", offHand: "", armor: "", __inventory: { version: 1, items: [
      { uid: "hammer", itemId: "戰錘", quantity: 1, attuned: true, magic: { id: "hammer-of-thunderbolts" } },
      { uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-giant-strength", giant: "hill" } },
      { uid: "amulet", quantity: 1, attuned: true, worn: true, magic: { id: "amulet-of-health" } }
    ] } };
    const abilitySnapshot = target => target.evaluate(() => ({
      raw: [document.getElementById("str").value, document.getElementById("con").value, collectStateObject().str, collectStateObject().con],
      shown: [document.querySelector("#str-mod .modifier-main").textContent, document.querySelector('.ability-effect-tip[data-ability="str"]').getAttribute("aria-label"), document.querySelector("#con-mod .modifier-main").textContent],
      numbers: [document.getElementById("atk-main-hit").value, getCarryCapacityPounds()]
    }));
    const abilityExpected = {
      raw: ["16", "12", "16", "12"],
      shown: ["+7", "力量有效 25・巨人之力腰帶（山丘）、雷神之錘（戰錘）", "+4"],
      numbers: ["+11", 375]
    };
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, abilityState);
    assert.deepEqual(await abilitySnapshot(page), abilityExpected, "magic items raise the effective scores while the fields keep the raw values");
    await page.goto(url);
    assert.deepEqual(await abilitySnapshot(page), abilityExpected, "autosave keeps raw scores and recomputes the effective ones");
    await page.evaluate(() => { const data = collectStateObject(); validateCharacterState(data); applyStateObject({ class: "monk", level: "1", __inventory: { version: 1, items: [] } }); applyStateObject(data); });
    assert.deepEqual(await abilitySnapshot(page), abilityExpected, "JSON keeps raw scores and recomputes the effective ones");
    const abilityHash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const abilityShared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = abilityHash;
      await abilityShared.goto(sharedUrl.href);
      await abilityShared.waitForFunction(() => window.SHARE_MODE === true);
      assert.deepEqual(await abilitySnapshot(abilityShared), abilityExpected, "share keeps raw scores and recomputes the effective ones");
      // 分享模式的同調視窗只列出目前同調的物品，不能更改。
      await abilityShared.evaluate(() => { showTab("equipment"); document.getElementById("attunement-open").click(); });
      const sharedAttune = abilityShared.locator('.app-dialog[data-variant="attunement"]');
      await sharedAttune.waitFor();
      assert.deepEqual([await sharedAttune.locator("select").count(), await sharedAttune.locator(".attunement-slot").allInnerTexts().then(rows => rows.map(row => row.replace(/\s+/gu, " ")))],
        [0, ["第 1 格 雷神之錘（戰錘）", "第 2 格 巨人之力腰帶（山丘）", "第 3 格 健康護符"]], "share mode lists attuned items read-only");
    } finally { await abilityShared.close(); }
    // 舊資料的裝備欄位是普通品名：普通物品照舊，魔法款不被當成已裝備。
    assert.deepEqual(await page.evaluate(() => {
      applyStateObject({ class: "fighter", level: "1", mainHand: "長劍", __inventory: { version: 1, items: [{ uid: "own", itemId: "長劍", quantity: 1 }, { uid: "plus", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } }] } });
      return { option: document.getElementById("mainHand").selectedOptions[0].textContent, state: Inventory.getState().items };
    }), { option: "長劍", state: [{ uid: "own", itemId: "長劍", quantity: 1 }, { uid: "plus", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } }] }, "saves naming the plain item always wield the plain item");
    assert.deepEqual(await page.evaluate(() => [
      { uid: "a", quantity: 1, magic: { id: "x" }, attuned: true },
      { uid: "a", quantity: 1, magic: { id: "x" }, equippedAs: "mainHand" },
      { uid: "a", quantity: 1, magic: { id: "x" }, attuned: "yes" },
      { uid: "a", quantity: 1, magic: { id: "x" }, worn: true },
      { uid: "a", quantity: 1, magic: { id: "x" }, worn: 1 }
    ].map(entry => isValidInventoryState({ version: 1, items: [entry] }))), [true, false, false, true, false], "the import preflight checks the new fields");
    assert.deepEqual(await page.evaluate(() => {
      Inventory.restore({ version: 1, items: [
        { uid: "a", itemId: "長劍", quantity: 1, equippedAs: "mainHand", attuned: true },
        { uid: "b", quantity: 2, attuned: true, magic: { id: "ring-of-protection" } },
        { uid: "c", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "weapon-plus", bonus: 1 } },
        { uid: "d", itemId: "長劍", quantity: 1, worn: true },
        { uid: "e", quantity: 2, worn: true, magic: { id: "ring-of-protection" } },
        { uid: "f", quantity: 1, worn: true, magic: { id: "stone-of-good-luck" } },
        { uid: "g", quantity: 1, worn: true, magic: { id: "unknown-item" } }
      ] });
      return Inventory.getState().items;
    }), [{ uid: "a", itemId: "長劍", quantity: 1 }, { uid: "b", quantity: 2, magic: { id: "ring-of-protection" } }, { uid: "c", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 1 } },
      { uid: "d", itemId: "長劍", quantity: 1 }, { uid: "e", quantity: 2, magic: { id: "ring-of-protection" } }, { uid: "f", quantity: 1, magic: { id: "stone-of-good-luck" } }, { uid: "g", quantity: 1, worn: true, magic: { id: "unknown-item" } }],
    "plain items, stacks and items that cannot be attuned or worn drop the new fields; unknown magic items keep them");
    console.log("Inventory persistence: autosave, JSON export, share (including empty inventories and text mode), legacy seeding, missing equipped items, descriptions, safe custom names and magic items passed.");
  } finally { await page.close(); }
}

// 職業選擇（內容檔 picks）：武器精通選單的數量、選項與不重複，精通標籤只顯示已選的武器，
// 專精、職業額外語言與武器精通的缺項提醒，以及 autosave、JSON（欄位順序不同）、分享與職業選項記憶的還原。
async function verifyClassPicks(browser, url) {
  // 主手下拉只列物品欄有的武器，精通標籤用到的武器先放進物品欄。
  const blank = { __spellManagement: { version: 2, manual: false, entries: [] }, background: "soldier", race: "human", alignment: "TN",
    __inventory: { version: 1, items: [{ uid: "longsword", itemId: "長劍", quantity: 1 }, { uid: "shortsword", itemId: "短劍", quantity: 1 }] } };
  const open = async (page, target = url) => {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true"); } catch {} });
    await page.goto(target);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-close-btn")?.click(); window.onboardingTour?.finish?.(); });
  };
  const slots = page => page.evaluate(() => Array.from(document.querySelectorAll("#classFeatures select[data-class-pick]"), select => ({
    id: select.id, value: select.value, hidden: Boolean(select.closest("[data-class-pick-slot]")?.hidden),
    options: Array.from(select.options, option => option.value).filter(Boolean),
    disabled: Array.from(select.options, option => option.disabled ? option.value : "").filter(Boolean)
  })));
  const issues = page => page.evaluate(() => getClassFeatureChoiceIssues().map(issue => issue.message));
  // 職業頁在角色能力視窗內（未開啟時隱藏），以 change 事件選取，同玩家操作選單。
  const choose = (page, id, value) => page.evaluate(([id, value]) => {
    const select = document.getElementById(id);
    if (!Array.from(select.options).some(option => option.value === value && !option.disabled)) throw new Error(`${id} cannot select ${value}`);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, [id, value]);
  const badge = (page, weapon) => page.evaluate(weapon => {
    const select = document.getElementById("mainHand");
    select.value = weapon;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    updateWeaponMasteryBadges();
    const element = document.getElementById("atk-main-mastery");
    return element.hidden ? "" : element.textContent;
  }, weapon);
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  try {
    await open(page);
    // 野蠻人的武器精通（picks 的 weapons: melee）只列近戰武器。
    await page.evaluate(blank => applyStateObject({ ...blank, class: "barbarian", level: "1" }), blank);
    const barbarianOptions = (await slots(page))[0].options;
    assert.ok(["巨斧", "手斧", "短棒"].every(name => barbarianOptions.includes(name)), "barbarian can choose simple and martial melee weapons");
    assert.ok(!["短弓", "輕弩", "長弓", "重弩"].some(name => barbarianOptions.includes(name)), "barbarian cannot choose ranged weapons for mastery");
    await page.evaluate(blank => applyStateObject({ ...blank, class: "fighter", level: "1" }), blank);
    let current = await slots(page);
    assert.deepEqual(current.map(slot => [slot.id, slot.hidden]), [
      ["fighter-weapon-mastery-pick-1", false], ["fighter-weapon-mastery-pick-2", false], ["fighter-weapon-mastery-pick-3", false], ["fighter-weapon-mastery-pick-4", true],
      ["fighter-weapon-mastery-pick-5", true], ["fighter-weapon-mastery-pick-6", true]
    ], "fighter shows three mastery selects at level 1 (six fields up to level 16)");
    assert.ok(["長劍", "巨劍", "短弓", "鞭"].every(name => current[0].options.includes(name)) && !current[0].options.includes("武藝"), "fighter can choose proficient weapons with masteries");
    assert.ok((await issues(page)).includes("戰士武器精通尚未選完（0/3）。"), "missing masteries are reminded");
    assert.equal(await badge(page, "長劍"), "削弱", "without any chosen mastery every proficient weapon keeps its badge");
    await choose(page, "fighter-weapon-mastery-pick-1", "長劍");
    await choose(page, "fighter-weapon-mastery-pick-2", "巨劍");
    current = await slots(page);
    assert.ok(current[1].disabled.includes("長劍") && current[0].disabled.includes("巨劍"), "a weapon chosen in one select is disabled in the others");
    assert.ok((await issues(page)).includes("戰士武器精通尚未選完（2/3）。"));
    assert.equal(await badge(page, "長劍"), "削弱", "a chosen weapon shows its mastery badge");
    assert.equal(await badge(page, "短劍"), "", "an unchosen weapon hides the badge once masteries are chosen");
    await choose(page, "fighter-weapon-mastery-pick-3", "長弓");
    assert.ok(!(await issues(page)).some(message => message.includes("武器精通")), "the reminder clears when every mastery is chosen");

    // 關閉武器攻擊自動化時，精通標籤仍看裝備下拉，條件相同；下拉空白才退回手打的攻擊名稱。
    const manualBadge = (weapon, typed) => page.evaluate(([weapon, typed]) => {
      const select = document.getElementById("mainHand");
      select.value = weapon;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("atk-main-name").value = typed;
      updateWeaponMasteryBadges();
      const element = document.getElementById("atk-main-mastery");
      return element.hidden ? "" : element.textContent;
    }, [weapon, typed]);
    await page.evaluate(() => { const toggle = document.getElementById("weapon-attack-automation"); toggle.checked = false; toggle.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.deepEqual([await manualBadge("長劍", "短劍"), await manualBadge("短劍", "長劍"), await manualBadge("", "長劍"), await manualBadge("", "短劍")], ["削弱", "", "削弱", ""],
      "with automation off the mastery badge follows the equipped weapon and falls back to the typed name only when nothing is equipped");
    await page.evaluate(() => { const toggle = document.getElementById("weapon-attack-automation"); toggle.checked = true; toggle.dispatchEvent(new Event("change", { bubbles: true })); });

    // Level 4 opens the fourth select; going back hides it but keeps its value.
    await page.locator("#level").selectOption("4");
    await choose(page, "fighter-weapon-mastery-pick-4", "戰錘");
    await page.locator("#level").selectOption("1");
    current = await slots(page);
    assert.deepEqual(current.map(slot => [slot.value, slot.hidden]), [["長劍", false], ["巨劍", false], ["長弓", false], ["戰錘", true], ["", true], ["", true]], "a higher-level mastery stays saved while hidden");

    // Autosave, JSON with the class after the selects, and share restore the choices.
    await page.evaluate(() => saveAllFields());
    await page.reload();
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    assert.deepEqual((await slots(page)).map(slot => slot.value), ["長劍", "巨劍", "長弓", "戰錘", "", ""], "autosave restores masteries");
    await page.evaluate(blank => {
      const data = collectStateObject();
      const picks = Object.fromEntries(Object.entries(data).filter(([id]) => id.startsWith("fighter-weapon-mastery-pick-")));
      applyStateObject({ ...blank, class: "wizard", level: "1" });
      applyStateObject({ ...picks, ...blank, level: "4", class: "fighter" });
    }, blank);
    assert.deepEqual((await slots(page)).map(slot => [slot.value, slot.hidden]), [["長劍", false], ["巨劍", false], ["長弓", false], ["戰錘", false], ["", true], ["", true]], "JSON restores masteries regardless of field order");
    const hash = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    const shared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
      await open(shared, sharedUrl.href);
      assert.deepEqual(await shared.evaluate(() => [window.SHARE_MODE, ...Array.from(document.querySelectorAll("#classFeatures select[data-class-pick]"), select => select.value)]),
        [true, "長劍", "巨劍", "長弓", "戰錘", "", ""], "share restores masteries");
    } finally { await shared.close(); }

    // 戰術大師（9 級，內容檔 masteryOptions）：跑團武器備註在武器本身的精通後面列出可以換成的精通，和武器重複的不列；
    // 沒選精通的武器與 8 級以下不列。
    assert.deepEqual(await page.evaluate(() => [getClassMasteryOptions("fighter", 8), getClassMasteryOptions("fighter", 9), getClassMasteryOptions("rogue", 20)]),
      [[], ["推離", "削弱", "緩速"], []], "only the fighter's Tactical Master grants replacement masteries");
    const tabletopMasteryTags = async (level, weapon, expected) => {
      await page.evaluate(([blank, level, weapon]) => {
        const data = collectStateObject();
        const picks = Object.fromEntries(Object.entries(data).filter(([id]) => id.startsWith("fighter-weapon-mastery-pick-")));
        applyStateObject({ ...picks, ...blank, level, class: "fighter",
          __inventory: { version: 1, items: ["長劍", "短劍", "巨劍"].map(name => ({ uid: name, itemId: name, quantity: 1 })) } });
        const select = document.getElementById("mainHand");
        select.value = weapon;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        updateWeaponMasteryBadges();
        TabletopMode.setMode("tabletop");
        TabletopMode.setPanel("actions");
      }, [blank, level, weapon]);
      const tags = () => page.evaluate(() => Array.from(document.querySelectorAll("#tabletop-weapon-summary .tabletop-weapon-attack-card:first-child .tabletop-weapon-mastery"), tag => tag.textContent));
      await page.waitForFunction(expected => JSON.stringify(Array.from(document.querySelectorAll("#tabletop-weapon-summary .tabletop-weapon-attack-card:first-child .tabletop-weapon-mastery"),
        tag => tag.textContent)) === expected, JSON.stringify(expected), { timeout: 3000 }).catch(() => {});
      assert.deepEqual(await tags(), expected, `level ${level} ${weapon} mastery tags`);
    };
    await tabletopMasteryTags("9", "巨劍", ["精通：劃傷", "推離", "削弱", "緩速"]);
    await tabletopMasteryTags("9", "長劍", ["精通：削弱", "推離", "緩速"]);
    // 這一頁重新整理過、法律聲明又開著：用滑鼠點擊時由 tools/regression-legal-notice.js 自動關掉。
    assert.equal(await page.locator("#legal-modal").isVisible(), true, "the legal notice is open again after the reload");
    await page.locator("#tabletop-weapon-summary .tabletop-weapon-mastery-options .tabletop-weapon-mastery", { hasText: "緩速" }).click();
    assert.equal(await page.locator("#legal-modal").isVisible(), false, "a mouse click outside the legal notice closes it first");
    assert.equal(await page.locator("#weaponRulePopup .title").textContent(), "緩速", "a replacement mastery opens its rule");
    await page.evaluate(() => document.querySelector("#weaponRulePopup .close").click());
    await tabletopMasteryTags("9", "短劍", []);
    await tabletopMasteryTags("8", "長劍", ["精通：削弱"]);
    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });

    // Rogue: finesse or light martial weapons, expertise and extra language reminders.
    await page.evaluate(blank => applyStateObject({ ...blank, class: "rogue", level: "1" }), blank);
    current = await slots(page);
    assert.deepEqual(current.map(slot => slot.id), ["rogue-weapon-mastery-pick-1", "rogue-weapon-mastery-pick-2"]);
    assert.ok(["匕首", "刺劍", "鞭", "手弩"].every(name => current[0].options.includes(name)) && !current[0].options.includes("長劍"), "rogue chooses among its proficient weapons");
    let messages = await issues(page);
    assert.ok(messages.includes("盜賊專精尚未選完（0/2）。") && messages.includes("盜賊額外語言尚未選擇。"), "rogue expertise and language are reminded");
    // 基本語言（語言 1、2）不看職業，也列在角色卡的提醒；匯出前檢查的語言提醒各只出現一次。
    const sheetMessages = () => page.evaluate(() => Array.from(document.querySelectorAll("#class-feature-choice-reminder button > span:first-child"), span => span.textContent));
    const pdfLanguageMessages = () => page.evaluate(() => buildPdfPrecheckMessages().map(entry => entry.message).filter(message => message.includes("語言")));
    assert.ok(messages.includes("基本語言尚未選完。") && (await sheetMessages()).includes("基本語言尚未選完。"), "unchosen base languages are reminded on the sheet");
    assert.deepEqual(await pdfLanguageMessages(), ["基本語言尚未選完。", "盜賊額外語言尚未選擇。"], "the PDF precheck lists each language reminder once");
    // 「前往」切到技能頁並高亮整個框：專精是技能加值區，基本語言與額外語言是語言區。
    for (const [label, box, focus] of [["盜賊專精", "#skill-bonus-section", ".circle-checkbox:not(:checked)"], ["基本語言", "#tab-skills .language-card", "#language1"], ["盜賊額外語言", "#tab-skills .language-card", "#language-extra-2"]]) {
      await page.evaluate(label => Array.from(document.querySelectorAll("#class-feature-choice-reminder button"))
        .find(button => button.textContent.includes(label)).click(), label);
      await page.waitForFunction(() => document.querySelector(".onboarding-jump-target"));
      const jumped = await page.evaluate(([box, focus]) => {
        const target = document.querySelector(".onboarding-jump-target");
        const rect = target.getBoundingClientRect();
        return { skillsTab: !document.getElementById("tab-skills").hidden, box: target === document.querySelector(box), inView: rect.top < innerHeight && rect.bottom > 0, focused: document.activeElement.matches(focus) };
      }, [box, focus]);
      assert.deepEqual(jumped, { skillsTab: true, box: true, inView: true, focused: true }, `${label} jumps to its box on the skills tab and focuses the open choice`);
      await page.evaluate(() => {
        document.querySelectorAll(".onboarding-jump-target").forEach(element => element.classList.remove("onboarding-jump-target"));
        showTab("basic");
      });
    }
    await page.evaluate(() => ["隱匿", "巧手"].forEach(skill => {
      const checkbox = document.getElementById(`exp-${skill}`);
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    }));
    await choose(page, "language-extra-2", "elvish");
    messages = await issues(page);
    assert.ok(!messages.some(message => message.startsWith("盜賊專精") || message.startsWith("盜賊額外語言")), "the reminders clear once chosen");
    await choose(page, "language1", "dwarvish");
    assert.equal(await page.evaluate(() => getClassFeatureChoiceIssues().find(issue => issue.message === "基本語言尚未選完。")?.focusSelector), "#language2", "one base language still reminds and points at the open one");
    await choose(page, "language2", "giant");
    assert.ok(!(await issues(page)).includes("基本語言尚未選完。") && !(await sheetMessages()).includes("基本語言尚未選完。"), "choosing both base languages refreshes the sheet reminder");
    assert.deepEqual(await pdfLanguageMessages(), [], "no language reminder is left in the PDF precheck");
    await page.evaluate(blank => applyStateObject({ ...blank, "exp-隱匿": false, "exp-巧手": false, class: "ranger", level: "1" }), blank);
    assert.ok(!(await issues(page)).some(message => message.startsWith("遊俠專精") || message.startsWith("遊俠額外語言")), "ranger expertise and languages wait for level 2");
    await page.evaluate(blank => applyStateObject({ ...blank, "exp-隱匿": false, "exp-巧手": false, class: "ranger", level: "2" }), blank);
    messages = await issues(page);
    assert.ok(messages.includes("遊俠專精尚未選完（0/1）。") && messages.includes("遊俠額外語言尚未選擇。"), "ranger reminders start at level 2");
    assert.deepEqual((await pdfLanguageMessages()).filter(message => message.includes("額外語言")), ["遊俠額外語言尚未選擇。"], "the PDF precheck does not repeat the ranger language reminder");
    console.log("Class picks: weapon mastery selects/options/badges, level visibility, autosave/JSON/share, expertise, base and extra language reminders passed.");
  } finally { await page.close(); }
}

// 角色能力視窗的入口：四個標題用強調色加「›」；第一次選定職業、等級、背景或種族（任一個）自動打開對應分頁，
// 第一次關掉時用導覽遮罩亮起四個標題提示可以再打開。一台裝置一次，清除紀錄後恢復；分享頁不出現。
async function verifyFieldDetailsIntro(browser, url) {
  const KEY = "dnd.fieldDetailsIntroSeen.v1";
  const page = await newUiPage(browser, { fieldDetailsIntro: true, viewport: { width: 1280, height: 900 } });
  try {
    await page.goto(url);
    await page.locator("#legal-close-btn").click();
    const details = page.locator("#character-features-modal");
    const overlay = page.locator("#tour-overlay");
    const labels = page.locator("#tab-basic .mini-stat-label--features");
    const seen = () => page.evaluate(key => localStorage.getItem(key), KEY);
    const selectedTab = () => details.locator('.character-features-tabs [aria-selected="true"]').getAttribute("data-feature-tab");
    const closeDetails = () => details.locator(".app-dialog__close").click();
    const tipShown = async () => {
      await overlay.waitFor({ state: "visible" });
      await page.waitForFunction(() => window.onboardingTour.active && !window.onboardingTour.isTransitioning);
    };

    assert.equal(await page.locator("#field-info-hint").count(), 0, "the old ⓘ hint line is gone");
    assert.equal(await labels.count(), 4);
    assert.deepEqual(await labels.evaluateAll(items => items.map(item => [item.textContent, item.querySelector(".info-icon") !== null])),
      [["職業›", false], ["等級›", false], ["背景›", false], ["種族›", false]], "the four labels use text plus › instead of ⓘ");
    assert.equal(await page.evaluate(() => {
      const label = getComputedStyle(document.querySelector(".basic-pair-field--class .mini-stat-label--features")).color;
      const plain = getComputedStyle(document.getElementById("character-name-label")).color;
      return label !== plain;
    }), true, "clickable labels stand apart from the plain ones");
    assert.equal(await page.evaluate(key => APP_STORAGE_KEYS.includes(key), KEY), true, "clear records resets the intro");

    // 程式改值（快速創角、匯入、讀檔）不算玩家選擇。
    await page.locator("#class").selectOption("wizard");
    await page.waitForTimeout(100);
    assert.equal(await details.count(), 0, "scripted selections do not open the details");
    assert.equal(await seen(), null);

    // 第一次玩家選擇：打開對應分頁；之後其他三個都不再自動打開。
    await chooseSelectAsPlayer(page, "race", "dwarf");
    await details.waitFor();
    assert.equal(await selectedTab(), "race", "the race selection opens the race tab");
    assert.equal(await seen(), "1");
    assert.equal(JSON.stringify(await page.evaluate(() => collectStateObject())).includes("fieldDetailsIntro"), false, "the intro stays out of character data");

    // 第一次關掉：遮罩亮起四個標題，提示卡只有一句話和「知道了」，不蓋住標題。
    await closeDetails();
    await tipShown();
    assert.equal(await page.locator("#tour-step-text").innerText(), "點標題可以再次打開說明");
    assert.equal(await page.locator("#tour-next-btn").innerText(), "知道了");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("tour-prev-btn").hidden, document.getElementById("tour-skip-btn").hidden,
      document.getElementById("tour-step-progress").hidden]), [true, true, true], "the tip has no progress or tour navigation");
    const tipLayout = () => page.evaluate(() => {
      const tooltip = document.getElementById("tour-tooltip").getBoundingClientRect();
      const rects = [...document.querySelectorAll("#tab-basic .mini-stat-label--features")].map(label => label.getBoundingClientRect());
      const overlaps = rects.some(rect => rect.left < tooltip.right && rect.right > tooltip.left && rect.top < tooltip.bottom && rect.bottom > tooltip.top);
      const rings = ["tour-focus-ring", "tour-focus-ring-secondary", "tour-focus-ring-3", "tour-focus-ring-4"]
        .filter(id => getComputedStyle(document.getElementById(id)).display !== "none").length;
      return { holes: window.onboardingTour.activeHoles.length, rings, overlaps,
        inside: tooltip.left >= 0 && tooltip.right <= innerWidth && tooltip.top >= 0 && tooltip.bottom <= innerHeight };
    });
    assert.deepEqual(await tipLayout(), { holes: 4, rings: 4, overlaps: false, inside: true }, "desktop tip lights all four labels");
    await page.keyboard.press("Escape");
    await overlay.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "race", "closing the tip returns focus to the selection");
    await chooseSelectAsPlayer(page, "level", "3");
    await page.waitForTimeout(150);
    assert.equal(await details.count(), 0, "later selections no longer open the details");

    // 清除紀錄後恢復；在窄螢幕點亮著的標題：提示收起，直接打開那個分頁，之後關掉不再提示。
    await Promise.all([page.waitForEvent("load"), page.evaluate(() => clearAppStateAndReload())]);
    await page.locator("#legal-close-btn").click();
    assert.equal(await seen(), null, "clear records resets the intro");
    await page.setViewportSize({ width: 390, height: 844 });
    await chooseSelectAsPlayer(page, "class", "fighter");
    await details.waitFor();
    assert.equal(await selectedTab(), "creation", "the class selection opens the class tab");
    await closeDetails();
    await tipShown();
    assert.deepEqual(await tipLayout(), { holes: 4, rings: 4, overlaps: false, inside: true }, "narrow tip lights all four labels");
    await page.locator('[data-character-features-tab="background"]').click();
    await details.waitFor();
    assert.equal(await overlay.isHidden(), true, "clicking a lit label closes the tip");
    assert.equal(await selectedTab(), "background", "and opens that label's tab");
    await closeDetails();
    await page.waitForTimeout(150);
    assert.equal(await overlay.isHidden(), true, "the tip appears only once");
    await page.setViewportSize({ width: 1280, height: 900 });

    // 玩家先自己點標題打開過，就當作知道入口；選「自訂」背景（會開自訂背景表單）不算第一次。
    await page.evaluate(key => localStorage.removeItem(key), KEY);
    await chooseSelectAsPlayer(page, "background", "custom");
    await page.locator(".app-dialog").waitFor();
    assert.equal(await details.count(), 0, "the custom background form is not the intro");
    assert.equal(await seen(), null);
    await page.keyboard.press("Escape");
    await page.locator(".app-dialog").waitFor({ state: "detached" });
    await labels.first().click();
    await details.waitFor();
    assert.equal(await seen(), "1", "opening the details from a label counts as knowing the entry");
    await closeDetails();
    await page.waitForTimeout(150);
    assert.equal(await overlay.isHidden(), true, "a label-opened dialog shows no tip");

    const hash = await page.evaluate(() => encodeStateToHash({ class: "wizard", level: "1", race: "human", background: "soldier" }));
    const shared = await newUiPage(browser, { fieldDetailsIntro: true });
    try {
      const sharedUrl = new URL(url); sharedUrl.hash = hash;
      await shared.goto(sharedUrl.href);
      await shared.locator("#share-mode-tip").waitFor();
      await shared.waitForLoadState("networkidle");
      assert.equal(await shared.locator("#tab-basic .field-details-arrow").count(), 4, "share viewers see the same labels");
      assert.equal(await shared.evaluate(key => localStorage.getItem(key), KEY), null, "share viewers never record the intro");
    } finally { await shared.close(); }
    console.log("Field details intro: › labels, first player selection, one-time reopen tip, label click, custom background, clear and share passed.");
  } finally { await page.close(); }
}

// 存檔格式：暫時輸入不進任何一條路；要存但不分享的當下狀態只有分享不帶。
// 10 級：8 級舊存檔原樣載入；10 級存檔經 autosave、JSON、分享還原；玩家 10 → 8 → 10 時玩家清單與職業選項保留。
async function verifyLevelTenPersistence(browser, url) {
  const page = await newUiPage(browser);
  const ready = () => page.waitForFunction(() => window.TabletopMode && window.ClassOptionMemory && window.Spellbook && typeof autosaveRestoreBlocked !== "undefined" && !autosaveRestoreBlocked);
  const snapshot = () => page.evaluate(() => ({
    level: document.getElementById("level").value,
    players: SpellManagement.getPlayerEntries().map(entry => entry.spellId),
    available: SpellManagement.getEntries({ availableOnly: true }).map(entry => entry.spellId),
    book: Spellbook.getState().wizardSpellIds,
    slots: getSpellSlotCounts(document.getElementById("class").value, Number(document.getElementById("level").value)),
    used: Array.from({ length: 9 }, (_, index) => document.querySelectorAll(`#spellslot${index + 1}-row input:checked`).length),
    metamagic: Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]:checked"), input => input.dataset.metamagicName)
  }));
  const base = { race: "human", background: "sage", int: "18", cha: "16", con: "14", "spellcasting-ability": "int" };
  try {
    await page.goto(url);
    await ready();
    // 8 級舊存檔（沒有版本號）：載入後等級、法術、法術書與法術位都不變。
    const legacy8 = { ...base, class: "wizard", level: "8", __wizardSpellbook: { version: 2, wizardSpellIds: ["magic-missile", "fireball", "ice-storm"], manualSpellIds: [] },
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "fireball", spellClass: "wizard" }, { spellId: "ice-storm", spellClass: "wizard" }] }, __spellSlotsUsed: { 4: 1 } };
    await page.evaluate(state => { cancelPendingAutosaveForClear(); dndStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(state)); }, legacy8);
    await page.goto(url);
    await ready();
    assert.deepEqual(await snapshot(), { level: "8", players: ["fireball", "ice-storm"], available: ["fireball", "ice-storm"],
      book: ["magic-missile", "fireball", "ice-storm"], slots: [4, 3, 3, 2, 0, 0, 0, 0, 0], used: [0, 0, 0, 1, 0, 0, 0, 0, 0], metamagic: [] }, "a level-8 save loads unchanged");

    // 10 級法師：五環法術、五環法術位已用 1 格。三條路都還原。
    const wizard10 = { ...base, class: "wizard", level: "10", __saveVersion: await page.evaluate(() => CHARACTER_STATE_VERSION),
      __wizardSpellbook: { version: 2, wizardSpellIds: ["magic-missile", "fireball", "cone-of-cold", "wall-of-force"], manualSpellIds: [] },
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "fireball", spellClass: "wizard" }, { spellId: "cone-of-cold", spellClass: "wizard" }] }, __spellSlotsUsed: { 5: 1 } };
    const expected10 = { players: ["fireball", "cone-of-cold"], available: ["fireball", "cone-of-cold"], book: ["magic-missile", "fireball", "cone-of-cold", "wall-of-force"], slots: [4, 3, 3, 3, 2, 0, 0, 0, 0] };
    await page.evaluate(state => { cancelPendingAutosaveForClear(); dndStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(state)); }, wizard10);
    await page.goto(url);
    await ready();
    const fromAutosave = await snapshot();
    assert.deepEqual({ level: fromAutosave.level, players: fromAutosave.players, available: fromAutosave.available, book: fromAutosave.book, slots: fromAutosave.slots, used: fromAutosave.used[4] },
      { level: "10", ...expected10, used: 1 }, "autosave restores a level-10 character with 5th-level spells and slots");
    const exported = await page.evaluate(() => JSON.parse(collectJsonExportText().text));
    assert.deepEqual([exported.level, exported.__spellSlotsUsed, exported.__spellManagement.entries.map(entry => entry.spellId)], ["10", { 5: 1 }, ["fireball", "cone-of-cold"]], "JSON export keeps level 10 and the 5th-level slot");
    await page.evaluate(() => { cancelPendingAutosaveForClear(); dndStorage.removeItem(AUTO_SAVE_KEY); });
    await page.goto(url);
    await ready();
    await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
    await Promise.all([page.waitForEvent("load"), page.locator("#import-json-file").setInputFiles({ name: "level10.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported)) })]);
    await ready();
    const fromJson = await snapshot();
    assert.deepEqual({ level: fromJson.level, players: fromJson.players, book: fromJson.book, used: fromJson.used[4] }, { level: "10", players: expected10.players, book: expected10.book, used: 1 }, "JSON import restores level 10");
    const hash = await page.evaluate(() => encodeStateToHash({ ...collectShareState() }));
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    const fromShare = await snapshot();
    assert.deepEqual({ level: fromShare.level, players: fromShare.players, available: fromShare.available, book: fromShare.book, slots: fromShare.slots },
      { level: "10", ...expected10 }, "share restores level 10");

    // 玩家 10 → 8 → 10：五環法術保留但不可用，升回去恢復；術士 10 級的第 3、4 個超魔法由職業選項記憶還原。
    await page.goto(url);
    await ready();
    await page.evaluate(state => applyStateObject(state), wizard10);
    const choose = value => page.evaluate(value => {
      const select = document.getElementById("level");
      select.value = value;
      const change = new Event("change", { bubbles: true });
      change.dndCharacterSelectionCommitted = true;
      select.dispatchEvent(change);
    }, value);
    await choose("8");
    const down = await snapshot();
    assert.deepEqual([down.players, down.available, down.book], [expected10.players, ["fireball"], expected10.book], "level 8 keeps the 5th-level choice but marks it unavailable");
    await choose("10");
    const up = await snapshot();
    assert.deepEqual([up.players, up.available, up.book], [expected10.players, expected10.available, expected10.book], "returning to level 10 restores the 5th-level choice");
    const metamagicNames = await page.evaluate(() => {
      applyStateObject({ class: "sorcerer", level: "10", race: "human", background: "sage", cha: "16" });
      const names = Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]")).slice(0, 4);
      names.forEach(input => { input.checked = true; input.dispatchEvent(new Event("change", { bubbles: true })); });
      return names.map(input => input.dataset.metamagicName);
    });
    assert.deepEqual((await snapshot()).metamagic, metamagicNames, "level-10 sorcerers keep four metamagic options");
    await choose("8");
    assert.deepEqual((await snapshot()).metamagic, metamagicNames.slice(0, 2), "level 8 keeps two metamagic options");
    await choose("10");
    assert.deepEqual((await snapshot()).metamagic, metamagicNames, "class option memory restores the 3rd and 4th metamagic at level 10");
    console.log("Level 10 persistence: level-8 save unchanged, level-10 autosave/JSON/share, 10 → 8 → 10 spells and metamagic passed.");
  } finally {
    await page.close();
  }
}

async function verifySaveFormat(browser, url) {
  const page = await newUiPage(browser);
  const transientIds = ["spell-search", "equipment-search", "dice-system-toggle", "money-note", "money-amount", "money-currency",
    "money-pp", "money-gp", "money-sp", "money-cp", "money-adjust-pp", "money-adjust-gp", "money-adjust-sp", "money-adjust-cp", "money-adjust-note"];
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    const collected = await page.evaluate(async () => {
      applyStateObject({ class: "fighter", level: "3", race: "human", background: "soldier", lifedicen: "2", "heroic-inspiration": true });
      const set = (id, value) => { document.getElementById(id).value = value; };
      set("spell-search", "火球"); set("equipment-search", "長劍"); set("money-note", "旅店"); set("money-amount", "7");
      set("money-currency", "sp"); set("money-pp", "1"); set("money-adjust-gp", "9"); set("money-adjust-note", "同步");
      saveAllFields();
      const share = collectShareState();
      return { direct: Object.keys(collectStateObject()), autosave: JSON.parse(dndStorage.getItem("dndchar_autosave_v1")),
        exported: JSON.parse(collectJsonExportText().text), share };
    });
    for (const id of transientIds) {
      assert.equal(collected.direct.includes(id), false, `${id} is not collected`);
      for (const route of ["autosave", "exported", "share"]) assert.equal(Object.hasOwn(collected[route], id), false, `${id} stays out of ${route}`);
    }
    for (const route of ["autosave", "exported"]) {
      assert.deepEqual([collected[route].lifedicen, collected[route]["heroic-inspiration"], collected[route].class], ["2", true, "fighter"], `${route} keeps live state`);
    }
    assert.deepEqual([Object.hasOwn(collected.share, "lifedicen"), Object.hasOwn(collected.share, "heroic-inspiration"), collected.share.class],
      [false, false, "fighter"], "share omits live state but keeps the character");

    // 舊存檔留下的暫時輸入欄位：讀檔時略過，不填回畫面，其他欄位照常還原。
    const legacy = { class: "wizard", level: "2", race: "elf", "spell-search": "舊搜尋", "equipment-search": "舊裝備", "dice-system-toggle": false,
      "money-note": "舊帳", "money-amount": "5", "money-currency": "pp", "money-pp": "3", "money-adjust-cp": "4", "money-adjust-note": "舊調整",
      "money-balance-gp": "12" };
    await page.evaluate(raw => dndStorage.setItem("dndchar_autosave_v1", raw), JSON.stringify(legacy));
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "wizard");
    assert.deepEqual(await page.evaluate(() => ["spell-search", "equipment-search", "money-note", "money-amount", "money-currency", "money-pp", "money-adjust-cp", "money-adjust-note", "money-balance-gp", "level"]
      .map(id => document.getElementById(id).value)), ["", "", "", "0", "gp", "0", "0", "", "12", "2"], "legacy transient fields are ignored on load");
    assert.equal(await page.evaluate(() => { saveAllFields(); return Object.keys(JSON.parse(dndStorage.getItem("dndchar_autosave_v1"))).some(key => /^(?:spell-search|equipment-search|money-(?:note|amount|currency|pp|adjust-))/.test(key)); }), false,
      "the next autosave drops the legacy transient fields");

    // 版本號：三條路都寫目前版本；沒有版本號的舊資料是第 0 版，照常還原後以目前版本存回。
    const version = await page.evaluate(() => CHARACTER_STATE_VERSION);
    const versions = await page.evaluate(async () => {
      const legacy = Object.freeze({ class: "fighter", level: "3", race: "human" });
      const migrated = migrateCharacterState(legacy);
      const rejects = value => { try { validateCharacterState({ class: "fighter", __saveVersion: value }); return false; } catch (error) { return error.newerCharacterState === true ? "newer" : true; } };
      return { autosave: JSON.parse(dndStorage.getItem("dndchar_autosave_v1")).__saveVersion, exported: JSON.parse(collectJsonExportText().text).__saveVersion,
        share: collectShareState().__saveVersion, legacyVersion: getCharacterStateVersion(legacy), migrated: migrated.__saveVersion,
        untouched: !Object.hasOwn(legacy, "__saveVersion"), current: migrateCharacterState(migrated) === migrated,
        rejected: [CHARACTER_STATE_VERSION + 1, "1", -1, 1.5, null].map(rejects), accepted: [0, CHARACTER_STATE_VERSION].map(rejects),
        legacyHash: await encodeStateToHash({ ...legacy, __shareStateVersion: 1 }), // encodeStateToHash 會先預檢，較新版本的連結只能直接組。
        newerHash: `#s2=${bytesToBase64Url(await compressJson(JSON.stringify({ ...legacy, __shareStateVersion: 1, __saveVersion: CHARACTER_STATE_VERSION + 1 })))}` };
    });
    assert.deepEqual([versions.autosave, versions.exported, versions.share, versions.legacyVersion, versions.migrated, versions.untouched, versions.current],
      [version, version, version, 0, version, true, true], "every route writes the current version; unversioned data is version 0 and migrates without mutation");
    assert.deepEqual(versions.rejected, ["newer", true, true, true, true], "newer or malformed versions are rejected");
    assert.deepEqual(versions.accepted, [false, false]);

    // 計數類：存檔只記每組勾了幾格；逐格布林的舊資料（第 0、1 版）載入時數出已用數，從左邊填回。
    const counts = await page.evaluate(() => {
      const [raceId, raceRules] = Object.entries(getAllRaceRules()).find(([, rules]) => rules.traits.some(trait => trait.resource?.kind === "checkboxes"));
      const resource = raceRules.traits.find(trait => trait.resource?.kind === "checkboxes").resource;
      const old = Object.freeze({ class: "wizard", level: "5", race: raceId, "spellslot1-1": true, "spellslot1-2": false, "spellslot1-4": true, "spellslot2-1": false, "spellslot3-2": true,
        [`${resource.checkbox}1`]: false, [`${resource.checkbox}2`]: true, "free-spell-use-x-2": true,
        __spellManagement: Object.freeze({ version: 2, manual: false, entries: [], freeUses: Object.freeze({ x: [false, true], y: [false, false] }) }) });
      const pick = data => ({ version: data.__saveVersion, slots: data.__spellSlotsUsed, race: data.__raceResourcesUsed, free: data.__spellManagement?.freeUses,
        oldKeys: Object.keys(data).filter(key => /^(?:spellslot\d|free-spell-use-)/.test(key) || key.startsWith(resource.checkbox)) });
      const rejects = data => { try { validateCharacterState(data); return false; } catch (_error) { return true; } };
      applyStateObject(old);
      const boxes = () => ["spellslot1-1", "spellslot1-2", "spellslot1-3", "spellslot1-4", "spellslot3-1", "spellslot3-2", `${resource.checkbox}1`, `${resource.checkbox}2`]
        .map(id => document.getElementById(id).checked);
      const restored = boxes(), collected = collectStateObject();
      applyStateObject({ class: "wizard", level: "5", race: raceId, __spellSlotsUsed: {}, __raceResourcesUsed: {} });
      const cleared = boxes();
      applyStateObject(collected);
      return { key: resource.key, fromV0: pick(migrateCharacterState(old)), fromV1: pick(migrateCharacterState({ ...old, __saveVersion: 1 })),
        untouched: old["spellslot1-1"] === true && Array.isArray(old.__spellManagement.freeUses.x),
        legacySpells: pick(migrateCharacterState({ class: "wizard", "free-spell-use-x-1": true })), partial: pick(migrateCharacterState({ class: "wizard" })),
        restored, cleared, roundTrip: boxes(), collected: pick(collected), share: pick(collectShareState()),
        rejected: [{ __spellSlotsUsed: [] }, { __spellSlotsUsed: { 1: -1 } }, { __spellSlotsUsed: { 1: 1.5 } }, { __raceResourcesUsed: { a: 100 } }, { __raceResourcesUsed: "1" },
          { __spellManagement: { freeUses: { x: 65 } } }, { __spellManagement: { freeUses: { x: "1" } } }].map(rejects) };
    });
    const migratedCounts = { version, slots: { 1: 2, 3: 1 }, race: { [counts.key]: 1 }, free: { x: 1 }, oldKeys: [] };
    assert.deepEqual(counts.fromV0, migratedCounts, "version 0 per-box booleans become used counts");
    assert.deepEqual(counts.fromV1, migratedCounts, "version 1 per-box booleans become used counts");
    assert.equal(counts.untouched, true, "migration does not mutate the loaded data");
    assert.deepEqual(counts.legacySpells, { version, slots: undefined, race: undefined, free: undefined, oldKeys: ["free-spell-use-x-1"] }, "pre-spell-management free uses stay for the legacy restore");
    assert.deepEqual(counts.partial, { version, slots: undefined, race: undefined, free: undefined, oldKeys: [] }, "data without those fields gets no count block");
    assert.deepEqual(counts.restored, [true, true, false, false, true, false, true, false], "legacy ticks are refilled from the first box");
    assert.deepEqual(counts.collected, { version, slots: { 1: 2, 3: 1 }, race: { [counts.key]: 1 }, free: {}, oldKeys: [] }, "the state stores counts and no per-box fields");
    assert.deepEqual(counts.cleared, Array(8).fill(false), "an empty count block clears the boxes");
    assert.deepEqual(counts.roundTrip, counts.restored, "counts round-trip");
    assert.deepEqual([counts.share.slots, counts.share.race, counts.share.oldKeys], [undefined, undefined, []], "used counts stay out of share links");
    assert.deepEqual(counts.rejected, Array(7).fill(true), "malformed count blocks are rejected");

    // 第 3 版以前「祕」寫作「秘」：技能奧祕的欄位 id、自訂背景技能、祕銀護甲與探祕魔杖的裝備值換成新字，其他值與傳入的資料不動。
    const secret = await page.evaluate(() => {
      const old = Object.freeze({ class: "wizard", level: "3", __saveVersion: 3, "prof-奧秘": true, "exp-奧秘": true, "skill-奧秘": "+7", "prof-歷史": true,
        armor: "秘銀護甲（半身板甲）", mainHand: "探秘魔杖", offHand: "長劍", "gear-notes": "奧秘筆記",
        droppedHands: Object.freeze({ mainHand: "探秘魔杖", offHand: "", main2Shield: false }),
        __customBackground: Object.freeze({ 名稱: "學者", 技能熟練: "奧秘,歷史" }) });
      const migrated = migrateCharacterState(old);
      const oldKeys = Object.keys(migrated).filter(key => key.includes("奧秘"));
      applyStateObject({ class: "wizard", level: "3", __saveVersion: 3, "prof-奧秘": true, "exp-奧秘": false });
      return { values: [migrated.__saveVersion, migrated["prof-奧祕"], migrated["exp-奧祕"], migrated["skill-奧祕"], migrated["prof-歷史"], migrated.armor, migrated.mainHand,
        migrated.offHand, migrated["gear-notes"], migrated.droppedHands, migrated.__customBackground], oldKeys,
        untouched: [old["prof-奧秘"], old.armor, old.mainHand, old.droppedHands.mainHand, old.__customBackground.技能熟練],
        kept: migrateCharacterState({ class: "fighter", __saveVersion: 3, "prof-奧秘": false, "prof-奧祕": true })["prof-奧祕"],
        restored: [document.getElementById("prof-奧祕").checked, document.getElementById("exp-奧祕").checked] };
    });
    assert.deepEqual(secret.values, [version, true, true, "+7", true, "祕銀護甲（半身板甲）", "探祕魔杖", "長劍", "奧秘筆記",
      { mainHand: "探祕魔杖", offHand: "", main2Shield: false }, { 名稱: "學者", 技能熟練: "奧祕,歷史" }], "old 秘 names and skill ids become 祕");
    assert.deepEqual(secret.oldKeys, [], "no old arcana keys remain");
    assert.deepEqual(secret.untouched, [true, "秘銀護甲（半身板甲）", "探秘魔杖", "探秘魔杖", "奧秘,歷史"], "the 祕 migration does not mutate the loaded data");
    assert.equal(secret.kept, true, "an existing new-name field wins over the old one");
    assert.deepEqual(secret.restored, [true, false], "old arcana proficiency restores onto the renamed checkbox");

    const legacyFile = { class: "druid", level: "4", race: "dwarf", background: "sage", "spellslot1-1": false, "spellslot1-2": true };
    await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
    await Promise.all([page.waitForEvent("load"), page.locator("#import-json-file").setInputFiles({ name: "v0.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(legacyFile)) })]);
    await page.waitForFunction(() => document.getElementById("class").value === "druid" && !autosaveRestoreBlocked);
    assert.deepEqual(await page.evaluate(() => { const saved = JSON.parse(dndStorage.getItem("dndchar_autosave_v1"));
      return [saved.__saveVersion, saved.level, saved.race, saved.__spellSlotsUsed, Object.hasOwn(saved, "spellslot1-2"), document.getElementById("spellslot1-1").checked, document.getElementById("spellslot1-2").checked]; }),
      [version, "4", "dwarf", { 1: 1 }, false, true, false], "version 0 JSON imports and is saved as the current version with used counts");

    // 較新版本的資料不載入：原本的存檔與畫面不動，並說明原因。
    const beforeNewer = await page.evaluate(() => dndStorage.getItem("dndchar_autosave_v1"));
    await page.locator("#import-json-file").setInputFiles({ name: "newer.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...legacyFile, class: "bard", __saveVersion: version + 1 })) });
    const newerDialog = page.getByRole("dialog", { name: "JSON 匯入失敗", exact: true });
    assert.match(await newerDialog.textContent(), /較新版本/u);
    await newerDialog.getByRole("button", { name: "關閉", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [document.getElementById("class").value, dndStorage.getItem("dndchar_autosave_v1")]), ["druid", beforeNewer]);

    for (const [hash, expected] of [[versions.legacyHash, "fighter"], [versions.newerHash, null]]) {
      const shared = await newUiPage(browser);
      try {
        const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
        await shared.goto(sharedUrl.href);
        if (expected) {
          await shared.waitForFunction(value => window.SHARE_MODE === true && document.getElementById("class").value === value, expected);
          assert.equal(await shared.locator("#level").inputValue(), "3", "version 0 share links restore");
        } else {
          const dialog = shared.getByRole("dialog", { name: "分享連結讀取失敗", exact: true });
          assert.match(await dialog.textContent(), /較新版本/u);
          assert.equal(await shared.locator("#class").inputValue(), "", "a newer share link is not applied");
        }
      } finally { await shared.close(); }
    }

    const newerRaw = JSON.stringify({ class: "bard", level: "2", __saveVersion: version + 1 });
    // 先存一次，離開頁面時才不會有待存的修改蓋掉下面放進去的資料。
    await page.evaluate(raw => { saveAllFields(); dndStorage.setItem("dndchar_autosave_v1", raw); }, newerRaw);
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector(".app-toast")?.textContent?.includes("較新版本"));
    assert.deepEqual(await page.evaluate(() => [saveAllFields(), document.getElementById("class").value, dndStorage.getItem("dndchar_autosave_v1")]), [false, "", newerRaw],
      "a newer autosave is neither applied nor overwritten");
    console.log("Save format: transient inputs stay out of autosave, JSON and share; version written on every route, version 0 restores, per-box ticks become used counts, newer versions are refused.");
  } finally { await page.close(); }
}

async function verifyCharacterDataSafety(browser, url) {
  const page = await newUiPage(browser);
  const sourceTag = '<img src="data:image/png,invalid" onerror="window.__unsafeCharacterScript=true">';
  const state = { class: "wizard", level: "1", race: "human", background: "soldier", characterName: "安全測試",
    __spellManagement: { version: 2, manual: true, entries: [{ spellId: "light", level: 0, sourceTag }] } };
  const assertSafeTag = async target => {
    await target.locator(".spell-picked-source-tag").waitFor({ state: "attached" });
    assert.equal(await target.locator(".spell-picked-source-tag").textContent(), `[${sourceTag}]`);
    assert.equal(await target.locator(".spell-picked-source-tag img").count(), 0);
    assert.equal(await target.evaluate(() => Boolean(window.__unsafeCharacterScript)), false);
  };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, state);
    await assertSafeTag(page);
    await page.goto(url);
    await assertSafeTag(page);

    const hashes = await page.evaluate(async state => [
      await encodeStateToHash(state),
      "#s=" + btoa(unescape(encodeURIComponent(JSON.stringify(state))))
    ], state);
    for (const hash of hashes) {
      const shared = await newUiPage(browser);
      try {
        const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
        await shared.goto(sharedUrl.href);
        await assertSafeTag(shared);
        assert.equal(await shared.evaluate(() => window.SHARE_MODE), true);
        // A decoded share locks the identity selects; values still flow through state collection.
        const identity = await shared.evaluate(() => ["class", "level", "race", "background"].map(id => {
          const select = document.getElementById(id);
          return [select.value, select.disabled];
        }));
        assert.deepEqual(identity, [["wizard", true], ["1", true], ["human", true], ["soldier", true]], "share locks identity selects");
        assert.deepEqual(await shared.evaluate(() => {
          openCharacterFeatures("class");
          const picks = ["class", "background", "race"].map(field => {
            const buttons = Array.from(document.querySelectorAll(`#character-features-picker [data-feature-picker="${field}"] [data-picker-value]`));
            return [buttons.length > 0 && buttons.every(button => button.disabled), buttons.find(button => button.getAttribute("aria-pressed") === "true")?.dataset.pickerValue];
          });
          document.querySelector("#character-features-modal .app-dialog__close").click();
          return picks;
        }), [[true, "wizard"], [true, "soldier"], [true, "human"]], "share locks the ability dialog picker too");
        const collected = await shared.evaluate(() => collectStateObject());
        assert.deepEqual([collected.class, collected.level, collected.race, collected.background], ["wizard", "1", "human", "soldier"], "disabled selects stay in state collection");
        assert.match(await shared.locator("#share-mode-tip").innerText(), /分享模式：這是別人分享給你的角色/);
        assert.equal(await shared.locator("#share-mode-tip").isVisible(), true);
        assert.equal(await shared.evaluate(() => saveAllFields()), false);
        assert.equal(await shared.evaluate(() => dndStorage.getItem("dndchar_autosave_v1")), null, "share restoration never autosaves");
      } finally { await shared.close(); }
    }

    const safety = await page.evaluate(async () => {
      const before = JSON.stringify(collectStateObject());
      const rejects = data => { try { applyStateObject(data); return false; } catch (_) { return JSON.stringify(collectStateObject()) === before; } };
      const bad = [
        { class: "fighter", "tool-proficiency-list-count": 1000000 },
        { class: "fighter", "feats-area-count": 1000000 },
        { "feats-area-count": "101" }, { "tool-proficiency-list-count": "100junk" },
        { __managedFeatRows: Array.from({ length: 101 }, () => ({})) },
        { __spellManagement: { version: 2, manual: true, entries: Array.from({ length: 513 }, () => ({ spellId: "light" })) } },
        { __spellManagement: { entries: [{ spellId: "light", freeUses: 1000000, sourceKey: "probe" }] } },
        { __spellManagement: { entries: Array.from({ length: 17 }, () => ({ spellId: "light", freeUses: 64 })) } },
        Object.fromEntries(Array.from({ length: 513 }, (_, i) => [`cantrips-area-spell-${i}`, "light"])),
        { "free-spell-use-probe-100000000": true }, { "free-spell-use-probe-1e8": true },
        Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`free-spell-use-probe${i}-64`, true])),
        { __spellManagement: { entries: [{ spellId: "light", sourceKey: "__proto__" }] } },
        { __spellManagement: { freeUses: { probe: Array(65).fill(false) } } },
        { __spellManagement: { entries: [{ spellId: "light", sourceTag: {} }] } },
        { __inventory: { version: 2, items: [] } }, { __inventory: { version: 1, items: {} } },
        { __inventory: { version: 1, items: Array.from({ length: 301 }, () => ({ itemId: "匕首", quantity: 1 })) } },
        { __inventory: { version: 1, items: [{ itemId: "匕首", quantity: 0 }] } },
        { __inventory: { version: 1, items: [{ itemId: "匕首", quantity: 1.5 }] } },
        { __inventory: { version: 1, items: [{ itemId: "匕首", quantity: 1, onclick: "x" }] } },
        { __inventory: { version: 1, items: [{ itemId: "法術卷軸", quantity: 1, spellId: 7 }] } },
        { __inventory: { version: 1, items: [{ quantity: 1 }] } },
        { __inventory: { version: 1, items: [{ name: "x".repeat(65), quantity: 1 }] } },
        { __inventory: { version: 1, textOnly: "yes", items: [] } }, { __inventory: { version: 1, extra: true, items: [] } },
        { __inventory: { version: 1, items: [{ name: "信", desc: "x".repeat(401), quantity: 1 }] } },
        { note: "x".repeat(256 * 1024 + 1) }, [],
        JSON.parse('{"__proto__":{"polluted":true}}')
      ];
      let nested = {}; for (let i = 0; i < 22; i++) nested = { child: nested }; bad.push(nested);
      const rejected = bad.map(rejects);
      validateCharacterState({ "feats-area-count": 100, "tool-proficiency-list-count": "100",
        __spellManagement: { entries: [{ spellId: "light", freeUses: 64 }, { spellId: "guidance", freeUses: "proficiency" }] } });
      let directCountRejected = 0;
      for (const setter of [setFeatRowCount, setToolProficiencyRowCount]) {
        try { setter(1000000); } catch (_) { directCountRejected++; }
      }
      let utf8Rejected = false;
      try { parseCharacterStateJson(JSON.stringify(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, "字".repeat(100000)])))); }
      catch (_) { utf8Rejected = true; }
      const bomb = await compressJson(JSON.stringify({ note: "x".repeat(2 * 1024 * 1024) }));
      let decompressionRejected = false;
      try { await decompressJson(bomb); } catch (_) { decompressionRejected = true; }
      const originalUrl = new URL(location.href);
      const bombUrl = new URL(originalUrl); bombUrl.searchParams.set("analytics", "owner"); bombUrl.hash = "#s2=" + bytesToBase64Url(bomb);
      history.replaceState(null, "", bombUrl);
      const bombResult = await decodeStateFromHash();
      history.replaceState(null, "", originalUrl);
      return { rejected, directCountRejected, utf8Rejected, decompressionRejected, compressedBytes: bomb.length,
        bombShareRejected: bombResult.data === null && Boolean(bombResult.error), bombHash: bombUrl.hash };
    });
    assert(safety.rejected.every(Boolean), "invalid data is rejected before changing any character fields");
    assert.equal(safety.directCountRejected, 2);
    assert.equal(safety.utf8Rejected, true);
    assert.equal(safety.decompressionRejected, true);
    assert.equal(safety.bombShareRejected, true);
    assert(safety.compressedBytes < 10000, "small compressed input exercises the decompressed size limit");

    const saved = await page.evaluate(() => { saveAllFields(); return dndStorage.getItem("dndchar_autosave_v1"); });
    for (const buffer of [Buffer.from(JSON.stringify({ class: "fighter", "tool-proficiency-list-count": 1000000 })), Buffer.alloc(2 * 1024 * 1024 + 1, 32)]) {
      await page.locator("#import-json-file").setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer });
      const dialog = page.getByRole("dialog", { name: "JSON 匯入失敗", exact: true });
      await dialog.getByRole("button", { name: "關閉", exact: true }).click();
      await page.waitForFunction(() => document.getElementById("import-json-file").value === "");
      assert.equal(await page.locator("#class").inputValue(), "wizard");
      assert.equal(await page.evaluate(() => autosaveDirty), false, "failed file selection must not schedule a replacement autosave");
      assert.equal(await page.evaluate(() => dndStorage.getItem("dndchar_autosave_v1")), saved);
    }
    await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
    await Promise.all([page.waitForEvent("load"), page.locator("#import-json-file").setInputFiles({ name: "safe-text.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(state)) })]);
    await assertSafeTag(page);
    await page.goto(url);
    await assertSafeTag(page);

    const invalidRaw = JSON.stringify({ class: "fighter", "feats-area-count": 1000000 });
    assert.equal(await page.locator("#class").inputValue(), "wizard", "actual file import restores the complete character after reload");
    assert.equal(await page.evaluate(() => saveAllFields()), true);
    await page.evaluate(raw => dndStorage.setItem("dndchar_autosave_v1", raw), invalidRaw);
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector(".app-toast")?.textContent?.includes("原始存檔仍保留"));
    assert.equal(await page.evaluate(() => saveAllFields()), false);
    assert.equal(await page.evaluate(() => dndStorage.getItem("dndchar_autosave_v1")), invalidRaw);
    await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
    await Promise.all([page.waitForEvent("load"), page.locator("#import-json-file").setInputFiles({ name: "recovery.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(state)) })]);
    await page.waitForFunction(() => document.getElementById("class").value === "wizard" && !autosaveRestoreBlocked);
    await assertSafeTag(page);
    assert.equal(await page.evaluate(() => saveAllFields()), true);

    const shareUrl = new URL(url); shareUrl.searchParams.set("analytics", "owner"); shareUrl.hash = safety.bombHash;
    const beforeBadShare = await page.evaluate(() => dndStorage.getItem("dndchar_autosave_v1"));
    await page.goto(shareUrl.href);
    await page.getByRole("dialog", { name: "分享連結讀取失敗", exact: true }).getByRole("button", { name: "知道了", exact: true }).click();
    assert.equal(await page.locator("#class, #level, #race, #background").evaluateAll(selects => selects.some(select => select.disabled)), false, "failed share leaves the blank card unlocked");
    assert.equal(await page.locator("#share-mode-tip").isVisible(), false);
    assert.equal(await page.evaluate(() => saveAllFields()), false);
    // 分享頁的 dndStorage 只有頁面記憶體，直接核對本機存檔沒被覆蓋。
    assert.equal(await page.evaluate(() => localStorage.getItem("dndchar_autosave_v1")), beforeBadShare);
    console.log("Character input safety: XSS text rendering, JSON/share/autosave, preflight limits, gzip bomb cancellation and rejected-data preservation passed.");
  } finally { await page.close(); }
}

// 分享模式是唯讀角色卡：鎖定與白名單、選單、自動計算與 AC 提示、跑團資料、裝置偏好、換法術與提醒框。
async function verifyShareReadonlyMode(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
  const abilities = { str: "14", dex: "14", con: "14", int: "14", wis: "14", cha: "14" };
  const items = names => ({ version: 1, items: names.map(itemId => ({ itemId, quantity: 1 })) });
  const character = (cls, level, extra = {}) => ({ class: cls, level: String(level), race: "human", background: "sage", alignment: "LG",
    ...abilities, "spellcasting-ability": "int", __inventory: items(["皮甲", "鎖子甲", "盾牌", "長劍", "短劍"]), __shareStateVersion: 1, ...extra });
  const hashOf = async state => {
    await page.goto(url);
    await page.waitForFunction(() => window.TabletopMode && window.Spellbook);
    return page.evaluate(state => encodeStateToHash(state), state);
  };
  const openHash = async hash => {
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.locator("#legal-ack-btn").click();
  };
  const openShare = async state => openHash(await hashOf(state));
  const localSnapshot = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
  const props = (id, read) => page.evaluate(([id, read]) => { const el = document.getElementById(id); return read.map(key => el[key]); }, [id, read]);
  const isLocked = id => page.evaluate(id => { const el = document.getElementById(id); return el.inert === true || el.readOnly === true || el.disabled === true; }, id);
  const manual = extra => ({ "auto-calculate-key-stats-toggle": false, [await_mark]: true, ...extra });
  const await_mark = await (async () => { await page.goto(url); return page.evaluate(() => DERIVED_CHECKS_STATE_KEY); })();
  try {
    // 鎖定與白名單。
    await openShare(character("ranger", 8, { race: "elf", "elf-lineage": "wood_elf", language1: "elvish", "ranger-weapon-mastery-pick-1": "輕錘" }));
    await page.evaluate(() => { const box = document.getElementById("spell-prepare"); box?.scrollIntoView(); });
    for (const id of ["str", "cha", "hp-display", "speed-input", "speed-display", "initiative-input", "passive-perception", "save-str", "skill-運動",
      "spell-save-dc", "spell-attack-bonus", "spellcasting-ability", "spell-adjustment", "prof-str", "prof-運動", "exp-運動", "language1", "elf-lineage", "character-size-select",
      "manual-feat-management", "ranger-fighting-style", "derived-feat-background", "class", "level", "race", "background"]) {
      assert.equal(await isLocked(id), true, `${id} is locked in share mode`);
    }
    for (const id of ["hp", "lifedicen", "alignment", "spellslot1-1", "mainHand", "armor", "offHandAsMain",
      "weapon-attack-automation", "atk-main-note", "class-extra", "skill-extra", "gear-notes", "gear-extra", "spell-notes",
      "ranger-hunters-prey-colossus-slayer", "ranger-defensive-tactics-escape-the-horde", "ranger-weapon-mastery-pick-1"]) {
      assert.equal(await isLocked(id), false, `${id} stays editable in share mode`);
    }
    // 鎖定不用 disabled（程式把它當未生效），值仍隨匯出保留；label 與直接點擊都改不動，也無法取得焦點。
    assert.deepEqual(await props("prof-int", ["inert", "disabled", "checked"]), [true, false, false]);
    assert.deepEqual(await page.evaluate(() => {
      document.querySelector(`label[for="prof-int"]`).click();
      document.getElementById("prof-int").click();
      document.querySelector('label.skill-rank-target input[id="prof-運動"]').closest("label").click();
      document.getElementById("character-size-select").focus();
      return [document.getElementById("prof-int").checked, document.getElementById("prof-運動").checked, document.activeElement?.id === "character-size-select"];
    }), [false, false, false], "locked controls ignore label clicks and focus");
    assert.deepEqual(await page.locator(".skill-rank-lock").evaluateAll(buttons => buttons.map(button => getComputedStyle(button).display)), ["none", "none"], "share mode hides the rank locks");
    assert.equal((await page.evaluate(() => JSON.parse(collectJsonExportText().text)))["spellcasting-ability"], "int", "locked values stay in the export");
    // 陣營開放：實際從畫面改得動，也會進匯出。
    await page.locator("#alignment").selectOption("CG");
    assert.equal((await page.evaluate(() => JSON.parse(collectJsonExportText().text))).alignment, "CG", "the viewer's alignment reaches the export");
    // 動態新增的列也會鎖；白名單勾選仍可操作。
    assert.equal(await page.evaluate(async () => {
      const row = createToolProficiencyRow();
      await Promise.resolve(); await Promise.resolve();
      const locked = row.querySelector("select").inert;
      row.remove();
      return locked;
    }), true, "rows added later are locked too");
    await page.evaluate(() => showTab("spells", document.getElementById("spells-tab-button")));
    assert.equal(await page.evaluate(() => { const box = document.getElementById("spellslot1-1"); box.click(); return box.checked; }), true, "spell slots can be ticked");
    await page.evaluate(() => showTab("skills", document.querySelector('[aria-controls="tab-skills"]')));
    for (const selector of ["#add-tool-proficiency", "#calculate-saves-button", "#calculate-skills-button"]) {
      assert.equal(await page.locator(selector).isVisible(), false, `${selector} is hidden`);
    }

    // 跑團模式內的休息改選不受鎖定影響。
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); });
    assert.equal(await page.locator("#share-mode-tip").isVisible(), true, "the tip stays visible in tabletop mode");
    assert.deepEqual(await page.evaluate(() => {
      const context = TabletopMode.getRestContext();
      const result = TabletopMode.commitRest("shortRest", { options: { "ranger-hunters-prey": ["ranger-hunters-prey-colossus-slayer"] } }, context.token);
      return [context.optionGroups.length, result.ok, document.getElementById("ranger-hunters-prey-colossus-slayer").checked];
    }), [2, true, true], "rest choices still work");
    await page.evaluate(() => { TabletopMode.setMode("sheet"); });

    // 選單：隱藏的項目、保留現狀的項目與沒有空洞的版面。
    for (const [width, height] of [[1100, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      await page.locator("#utility-menu-toggle").click();
      await page.locator("#tabletop-mode-toggle").waitFor();
      for (const selector of ["#help-quick-build-btn", "#set-default-abilities", "#restart-onboarding-btn", "#clear-storage-btn", ".utility-menu__system", ".utility-menu__setting--auto-calc", "#import-json-btn", ".share-url-btn"]) {
        assert.equal(await page.locator(selector).isVisible(), false, `${selector} is hidden at ${width}`);
      }
      for (const selector of ["#tabletop-mode-toggle", "#adventure-journal-btn", "#export-json-btn", "#export-pdf-btn", "#open-sheet-download-btn", "#open-qr-btn", "#first-table-tour-btn", "#al-rules-btn", "#reference-deities-btn"]) {
        assert.equal(await page.locator(selector).isVisible(), true, `${selector} stays at ${width}`);
      }
      // 沒有自動計算時，其餘開關依序補位：擲骰功能｜捲動按鈕，暗色模式在下一列左欄。
      assert.equal(await page.evaluate(() => {
        const [dice, scroll, dark] = [".utility-menu__setting--dice", ".utility-menu__setting--scroll", ".utility-menu__setting--dark"].map(selector => document.querySelector(selector).getBoundingClientRect());
        const row = document.querySelector(".utility-menu__settings-row").getBoundingClientRect();
        return Math.abs(dice.top - scroll.top) < 1 && Math.abs(dice.left - row.left) < 1 && Math.abs(dark.left - row.left) < 1 && dark.top > dice.top;
      }), true, `share-mode settings keep two columns at ${width}`);
      assert.equal(await page.locator("#first-table-tour-btn").isDisabled(), false, "the tabletop tour stays available");
      // 隱藏的按鈕不佔格：每區照 DOM 順序兩兩一列，只有最後一格可能空著；畫面順序就是鍵盤焦點順序。
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#utility-menu .utility-menu__grid")].map(grid => {
        const box = grid.getBoundingClientRect();
        const visible = [...grid.children].filter(button => button.getClientRects().length);
        return visible.every((button, index) => {
          const rect = button.getBoundingClientRect();
          const previous = visible[index - 1]?.getBoundingClientRect();
          const column = index % 2 === 0 ? Math.abs(rect.left - box.left) < 1 : Math.abs(rect.right - box.right) < 1;
          const row = !previous || (index % 2 ? Math.abs(rect.top - previous.top) < 1 : rect.top >= previous.bottom);
          return column && row;
        }) && visible.map(button => button.id);
      })), [["tabletop-mode-toggle", "adventure-journal-btn"], ["export-json-btn", "export-pdf-btn"],
        ["al-rules-btn", "reference-deities-btn", "open-sheet-download-btn", "open-qr-btn", "first-table-tour-btn"], []], `menu rows leave no holes at ${width}`);
      await page.locator("#utility-menu-toggle").click();
    }
    await page.setViewportSize({ width: 1100, height: 900 });

    // 提醒框：定稿文案、收合只留第一行、狀態只留當次畫面。
    const tip = page.locator("#share-mode-tip");
    const tipToggle = page.locator("#share-mode-tip-toggle");
    assert.equal((await tip.innerText()).replace(/\s+/g, ""), "分享模式：這是別人分享給你的角色▾✓你裝置上的角色卡完全不會被覆蓋✓可以操作HP、法術位、物品裝備、跑團模式⚠︎重新整理或離開頁面後，這裡的變更就會消失。要保留請「匯出JSON」");
    assert.equal(await tipToggle.getAttribute("aria-expanded"), "true");
    assert.equal(await tipToggle.getAttribute("aria-label"), "收合分享模式說明");
    await tipToggle.focus();
    await page.keyboard.press("Enter");
    assert.equal(await tipToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await tipToggle.getAttribute("aria-label"), "展開分享模式說明");
    assert.equal(await page.locator("#share-mode-tip-details").isVisible(), false);
    assert.equal(await tip.getByText("分享模式：這是別人分享給你的角色").isVisible(), true);
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    assert.equal(await tipToggle.getAttribute("aria-expanded"), "false", "collapse carries into tabletop mode");
    // 跑團模式的選單按鈕固定在右上角：用真的點擊確認箭頭沒有被蓋住。
    for (const [width, height] of [[1100, 900], [390, 844], [320, 700]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      await tipToggle.click({ timeout: 3000 });
      assert.equal(await tipToggle.getAttribute("aria-expanded"), "true", `tabletop tip expands by click at ${width}`);
      await tipToggle.click({ timeout: 3000 });
      assert.equal(await tipToggle.getAttribute("aria-expanded"), "false", `tabletop tip collapses by click at ${width}`);
    }
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    await page.reload();
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    assert.equal(await page.locator("#share-mode-tip-details").isVisible(), true, "each page load starts expanded");
    await page.locator("#legal-ack-btn").click();

    // 自動計算開著：跟著分享者，開關鎖死，AC 自動重算不能手改，也不需要提示。
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    await openShare(character("paladin", 5));
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    assert.deepEqual(await props("auto-calculate-key-stats-toggle", ["checked", "inert"]), [true, true]);
    assert.deepEqual(await props("ac-display", ["value", "readOnly"]), ["12", true]);
    await page.locator("#armor").selectOption("鎖子甲");
    assert.equal(await page.locator("#ac-display").inputValue(), "16", "automatic AC follows the armor");
    assert.equal(await page.locator("#share-ac-warning").isVisible(), false, "no AC warning while calculation is automatic");
    // 計算說明照常可以點開；數字本身仍鎖住。
    await page.evaluate(() => showTab("skills", document.querySelector('[aria-controls="tab-skills"]')));
    assert.equal(await isLocked("skill-運動"), true);
    await page.locator("#skill-運動").click();
    assert.match(await page.locator("#calculation-popup").innerText(), /運動計算[\s\S]*結果/u, "share mode opens the calculation popup on a locked number");
    await page.evaluate(() => showTab("basic", document.querySelector('[aria-controls="tab-basic"]')));
    await page.locator("#hp-display").click();
    await page.locator('.app-dialog[data-variant="calculation"]').waitFor();
    await page.keyboard.press("Escape");
    await page.locator('.app-dialog[data-variant="calculation"]').waitFor({ state: "detached" });
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));

    // 自動計算關著：保留分享者的數字，只開放 AC；換護甲、換下盾牌與有熟練時換上盾牌才提示。
    const stats = { "hp-display": "99", "ac-display": "21", "speed-display": "45", "initiative-input": "+7", "passive-perception": "19" };
    const warning = page.locator("#share-ac-warning");
    const manualPaladin = character("paladin", 5, manual({ ...stats, armor: "皮甲", mainHand: "短劍", offHand: "盾牌" }));
    await openShare(manualPaladin);
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    for (const [id, value] of Object.entries(stats)) assert.equal(await page.locator(`#${id}`).inputValue(), value, `${id} keeps the sharer's number`);
    assert.deepEqual(await props("auto-calculate-key-stats-toggle", ["checked", "inert"]), [false, true]);
    assert.deepEqual([await isLocked("ac-display"), await isLocked("hp-display"), await isLocked("speed-display"), await isLocked("initiative-input"), await isLocked("passive-perception"), await isLocked("skill-運動")],
      [false, true, true, true, true, true], "only AC stays editable");
    assert.equal(await warning.isVisible(), false, "loading never shows the AC warning");
    await page.locator("#armor").selectOption("鎖子甲");
    assert.equal(await page.locator("#ac-display").inputValue(), "21", "manual AC does not recalculate");
    await warning.waitFor();
    assert.equal((await warning.innerText()).replace(/\s+/g, " ").trim().startsWith("⚠︎ 更換護甲後 AC 不會自動重算，請自行修改數值"), true);
    await warning.getByRole("button", { name: "更換護甲後 AC 不會自動重算，請自行修改數值，前往修改" }).click();
    await page.waitForFunction(() => document.getElementById("tab-basic").classList.contains("active") && document.activeElement?.id === "ac-display");
    await page.locator("#ac-display").fill("18");
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    assert.equal(await page.locator("#equipment-current-ac-value").textContent(), "18", "the equipment tab shows the edited AC");
    await warning.getByRole("button", { name: "隱藏 AC 提醒" }).click();
    assert.equal(await warning.isVisible(), false);
    await page.locator("#armor").selectOption("皮甲");
    assert.equal(await warning.isVisible(), false, "hiding lasts for this page load");

    await openShare(manualPaladin);
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    await page.locator("#mainHand").selectOption("長劍");
    assert.equal(await warning.isVisible(), false, "changing only a weapon does not warn");
    await page.locator("#offHand").selectOption("短劍");
    await warning.waitFor();

    await openShare(character("paladin", 5, manual({ ...stats, mainHand: "短劍" })));
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    await page.locator("#offHand").selectOption("盾牌");
    await warning.waitFor();

    // 另一把主手的「裝備盾牌」勾選也算。
    await openShare(character("paladin", 5, manual({ ...stats, mainHand: "短劍", offHand: "長劍", offHandAsMain: true })));
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    assert.equal(await warning.isVisible(), false);
    await page.locator("#main2Shield").check();
    await warning.waitFor();

    // 沒有盾牌熟練：換上不提示，換下仍提示。
    await openShare(character("wizard", 5, manual({ ...stats, mainHand: "短劍" })));
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    assert.equal(await page.evaluate(() => isShieldProficient()), false);
    await page.locator("#offHand").selectOption("盾牌");
    assert.equal(await warning.isVisible(), false, "equipping a shield without proficiency does not warn");
    await page.locator("#offHand").selectOption("長劍");
    await warning.waitFor();

    // 裝置偏好：看的人的本機設定不讀不寫，切換只留當頁；跑團資料隨連結帶入。
    await page.goto(url);
    await page.waitForFunction(() => window.TabletopMode && window.Spellbook);
    const sharerSpell = { nameZh: "分享自創", level: 1, school: "塑能", castingTime: "action", castingTimeText: "", ritual: false, rangeType: "60", rangeFeet: 10, rangeText: "",
      verbal: true, somatic: true, material: false, materials: "", duration: "minute", durationText: "", concentration: false, description: "造成 2d6 傷害", classes: ["wizard"] };
    const shared = await page.evaluate(async ({ state, sharerSpell }) => {
      localStorage.clear();
      applyStateObject(state);
      const emptyState = collectShareState();
      const action = TabletopMode.addCustomTabletopAction({ label: "分享者動作", mode: "action", description: "分享者說明" });
      TabletopMode.setTabletopActionNotes("分享者筆記");
      // 自創法術在內容庫，準備之後才算這個角色用到（分享只帶用到的）。
      const spell = UserContent.saveSpell(sharerSpell).spell;
      const unused = UserContent.saveSpell({ ...sharerSpell, nameZh: "沒用到的自創" }).spell;
      SpellManagement.addPlayerSpell(spell.spellId);
      const shareState = collectShareState();
      return { hasEmpty: Object.hasOwn(emptyState, "__tabletopActionPreferences"), action: action.ok, spellId: spell.spellId,
        unusedShared: JSON.stringify(shareState).includes(unused.spellId), hash: await encodeStateToHash(shareState) };
    }, { state: character("wizard", 5), sharerSpell });
    assert.equal(shared.hasEmpty, false, "empty tabletop data is omitted from the link");
    assert.equal(shared.unusedShared, false, "share carries only the custom spells the character uses");
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("dnd.tabletopActionPreferences.v1", JSON.stringify({ version: 1, customActions: [{ id: "viewer", label: "看的人動作", mode: "action", description: "本機" }], hiddenKeys: [], notes: "看的人筆記" }));
      localStorage.setItem("dnd.diceSystemEnabled.v1", "false");
      localStorage.setItem("dnd.scrollButtonsVisible.v1", "true");
      localStorage.setItem("dnd.theme.v1", "dark");
      localStorage.setItem("dndchar_autosave_v1", JSON.stringify({ class: "fighter", level: "2", characterName: "看的人角色" }));
      localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
    });
    await openHash(shared.hash);
    const before = await localSnapshot();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "the viewer's theme still applies");
    assert.equal(await page.evaluate(() => document.getElementById("dice-system-toggle").checked), true, "dice start on");
    assert.equal(await page.evaluate(() => document.getElementById("scroll-buttons-toggle").checked), false, "scroll buttons start off");
    assert.equal(await page.locator("#inventory-weight-toggle").getAttribute("aria-pressed"), "false", "weight starts hidden");
    assert.deepEqual(await page.evaluate(() => { const prefs = TabletopMode.getTabletopActionPreferences();
      return [prefs.customActions.map(action => action.label), prefs.notes, Object.hasOwn(prefs, "customSpells"), UserContent.getSpells().map(spell => spell.nameZh)]; }),
      [["分享者動作"], "分享者筆記", false, ["分享自創"]], "the link's tabletop data and used custom spells replace local data on this page");
    assert.equal(await page.locator(`[data-spell-read="${shared.spellId}"]`).count() > 0, true, "shared custom spells show on the sheet");
    assert.equal(await page.evaluate(id => SpellCatalog.getDisplayName(id), shared.spellId), "分享自創(自創)", "share pages write 自創 after custom names");
    // 自創法術能用不能改；自訂動作與筆記可改，但只留當頁。
    assert.deepEqual(await page.evaluate(id => [UserContent.saveSpell({}).reason, UserContent.removeSpell(id).reason], shared.spellId), ["locked", "locked"]);
    assert.equal(await page.evaluate(() => TabletopCustomSpells.openEditor()), false);
    await page.evaluate(() => {
      TabletopMode.setTabletopActionNotes("看的人改的筆記");
      TabletopMode.addCustomTabletopAction({ label: "看的人新增", mode: "action", description: "當頁" });
      TabletopMode.setCharacterName("看的人改的名字");
      document.getElementById("dice-system-toggle").click();
      document.getElementById("scroll-buttons-toggle").click();
      document.getElementById("hp").value = "3";
      document.getElementById("hp").dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.locator("#inventory-more").evaluate(button => button.click());
    await page.locator("#inventory-weight-toggle").evaluate(button => button.click());
    assert.equal(await page.evaluate(() => saveAllFields()), false, "share mode never autosaves");
    assert.equal(await localSnapshot(), before, "nothing reaches the viewer's localStorage");
    assert.deepEqual(await page.evaluate(() => [dndStorage.getItem("dnd.diceSystemEnabled.v1"), dndStorage.getItem("dnd.scrollButtonsVisible.v1"), dndStorage.getItem("dnd.inventoryWeightHidden.v1")]), ["false", "true", "false"], "toggles stay on this page");
    // 匯出帶當頁的跑團資料，不帶頭像。
    const sharedExport = await page.evaluate(() => JSON.parse(collectJsonExportText().text));
    assert.deepEqual([sharedExport.__tabletopActionPreferences.notes, sharedExport.__tabletopActionPreferences.customActions.map(action => action.label), sharedExport.__userContent.spells.length, Object.hasOwn(sharedExport, "__tabletopAvatar")],
      ["看的人改的筆記", ["分享者動作", "看的人新增"], 1, false], "export keeps this page's tabletop data");
    await page.goto(url);
    await page.waitForFunction(() => window.TabletopMode && !autosaveRestoreBlocked);
    assert.deepEqual(await page.evaluate(() => { const prefs = TabletopMode.getTabletopActionPreferences();
      return [prefs.notes, prefs.customActions[0].label, document.getElementById("dice-system-toggle").checked, document.getElementById("scroll-buttons-toggle").checked]; }),
      ["看的人筆記", "看的人動作", false, true], "leaving the share restores the viewer's own settings");

    // 舊連結沒帶跑團資料：從空白開始，也不顯示本機的自訂動作。
    await openShare(character("fighter", 3));
    assert.deepEqual(await page.evaluate(() => { const prefs = TabletopMode.getTabletopActionPreferences(); return [prefs.customActions.length, prefs.notes, prefs.hiddenKeys.length]; }), [0, "", 0]);

    // 換法術：不能換的職業沒有按鈕，只留一行說明；寫入 API 也擋住。
    await openShare(character("bard", 3, { "spellcasting-ability": "cha", __spellManagement: { version: 2, manual: false, entries: [{ spellId: "cure-wounds", spellClass: "bard", level: 1 }] } }));
    await page.evaluate(() => showTab("spells", document.getElementById("spells-tab-button")));
    assert.equal(await page.locator("#spell-prepare").isVisible(), false);
    assert.equal(await page.locator("#spell-prepared-status").innerText(), "吟遊詩人只有升級時能換法術，分享模式不可更改。");
    assert.deepEqual(await page.evaluate(async () => {
      const opened = await Spellbook.openPreparedManager(document.body);
      const added = SpellManagement.addPlayerSpell("healing-word");
      const removed = SpellManagement.removePlayerSpell("cure-wounds");
      SpellManagement.setPlayerEntries([]);
      return [opened, added, removed, SpellManagement.getPlayerEntries().map(entry => entry.spellId)];
    }), [false, false, false, ["cure-wounds"]], "locked classes reject every spell write");
    await openShare(character("fighter", 3, { background: "soldier", "spellcasting-ability": "" }));
    await page.evaluate(() => showTab("spells", document.getElementById("spells-tab-button")));
    assert.deepEqual([await page.locator("#spell-prepare").isVisible(), await page.locator("#spell-prepared-status").isVisible()], [false, false], "non-casters get no note");

    // 可換的職業：有規則提示、沒有手動管理開關；只有法師能換戲法。
    await openShare(character("cleric", 3, { "spellcasting-ability": "wis", __spellManagement: { version: 2, manual: false, entries: [{ spellId: "guidance", spellClass: "cleric", level: 0 }, { spellId: "command", spellClass: "cleric", level: 1 }] } }));
    await page.evaluate(() => { showTab("spells", document.getElementById("spells-tab-button")); document.getElementById("spell-prepare").click(); });
    const dialog = page.getByRole("dialog", { name: "管理已準備法術", exact: true });
    await dialog.waitFor();
    assert.equal(await dialog.locator(".spell-prepared-share-rule").innerText(), "牧師規則：每次長休後，可全部更換已準備法術。");
    assert.equal(await dialog.locator("#manual-spell-management").count(), 0, "the manual toggle is not offered");
    assert.equal(await dialog.locator('input[value="guidance"]').isDisabled(), true, "the cleric's cantrip is locked");
    assert.equal(await dialog.locator('input[value="light"]').count(), 0, "other cantrips are not candidates");
    await dialog.locator(`input[value="command"]`).uncheck();
    await dialog.locator(`input[value="guiding-bolt"]`).check();
    await dialog.getByRole("button", { name: "儲存", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual((await page.evaluate(() => SpellManagement.getPlayerEntries().map(entry => entry.spellId))).sort(), ["guidance", "guiding-bolt"]);

    await openShare(character("wizard", 3, { __wizardSpellbook: { version: 2, spellIds: ["magic-missile", "shield"], wizardSpellIds: ["magic-missile", "shield"], manualSpellIds: [] },
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "light", spellClass: "wizard", level: 0 }, { spellId: "magic-missile", spellClass: "wizard", level: 1 }] } }));
    await page.evaluate(() => { showTab("spells", document.getElementById("spells-tab-button")); });
    assert.equal(await page.locator("#spellbook-manage").isVisible(), false, "the spellbook cannot be managed");
    assert.deepEqual(await page.evaluate(() => [Spellbook.canWriteSpell("shield"), Spellbook.addWizardSpell("burning-hands"), Spellbook.getState().spellIds]), [false, false, ["magic-missile", "shield"]]);
    await page.evaluate(() => document.getElementById("spell-prepare").click());
    await dialog.waitFor();
    assert.equal(await dialog.locator(".spell-prepared-share-rule").innerText(), "法師規則：每次長休後，可全部更換法術書內的已準備法術，並替換 1 個戲法。");
    assert.equal(await dialog.locator('input[value="burning-hands"]').count(), 0, "wizards only prepare from the book");
    assert.equal(await dialog.locator('input[value="shield"]').count(), 1);
    assert.equal(await dialog.locator('input[value="light"]').isDisabled(), false, "wizards can swap a cantrip");
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    // 搜尋結果與法術詳情的入口：書外法術只能閱讀。
    assert.deepEqual(await page.evaluate(() => [SpellManagement.addPlayerSpell("burning-hands"), ShareReadonly.canPrepareSpell("shield"), ShareReadonly.canPrepareSpell("burning-hands")]), [false, true, false]);
    await page.evaluate(() => { autoPrepareSpellFromFeature("burning-hands", document.body); });
    await page.getByText("分享模式不可將此法術加入準備清單。").waitFor();
    await page.getByRole("dialog", { name: "法術詳情", exact: true }).getByRole("button", { name: "關閉", exact: true }).first().click();

    // 圓框 A／D 是算出來的顯示：分享模式照樣出現，點了開說明，豁免熟練仍鎖著。
    await openShare(character("wizard", 3, { race: "gnome", armor: "鎖子甲" }));
    await page.evaluate(() => showTab("skills", document.querySelector('[aria-controls="tab-skills"]')));
    assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("#tab-skills .save-name .roll-mode-badge"), badge => `${badge.dataset.skill}|${badge.textContent}`)),
      ["力量豁免|D", "敏捷豁免|D", "智力豁免|A", "感知豁免|A", "魅力豁免|A"], "share mode shows the advantage and disadvantage marks");
    const shareIntSave = await page.isChecked("#prof-int");
    await page.locator('.save-name .roll-mode-badge[data-skill="智力豁免"]').click();
    assert.deepEqual([await page.locator("#skillPopup .title").textContent(), await page.isChecked("#prof-int")], ["智力豁免", shareIntSave], "share mode badges open the popup and leave the save locked");
    await page.keyboard.press("Escape");

    // 一般模式不受影響：沒有規則提示、手動管理開關與按鈕都在。
    await page.goto(url);
    await page.waitForFunction(() => window.TabletopMode && !autosaveRestoreBlocked);
    await page.evaluate(state => applyStateObject(state), character("cleric", 3, { "spellcasting-ability": "wis" }));
    await page.evaluate(() => { showTab("spells", document.getElementById("spells-tab-button")); document.getElementById("spell-prepare").click(); });
    await dialog.waitFor();
    assert.deepEqual([await dialog.locator(".spell-prepared-share-rule").count(), await dialog.locator("#manual-spell-management").count()], [0, 1]);
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await page.locator("#share-ac-warning").count(), 0, "the AC warning only exists in share mode");
    console.log("Share read-only mode: locks and whitelist, menu, tip, automatic and manual AC warning, device preferences, tabletop data, legacy links and spell changes passed.");
  } finally { await page.close(); }
}

// 角色卡上的自訂專長（user-content.js）共用的測試資料：一個起源專長（名稱與說明放 HTML 字串）、一個使用中的通用專長、一個沒用到的專長。
const USER_FEAT_XSS = '<img src=x onerror="window.__userFeatXss=1">';
function userFeatContent() {
  return { version: 1, feats: [
    { id: "user-feat-nightow1", name: "<i>夜行者</i>", type: "origin",
      effects: [{ name: "夜視", text: `黑暗中看得見。\n\n- ${USER_FEAT_XSS}\n- **粗體**清單` }] },
    { id: "user-feat-guard001", name: "雙持防禦", type: "general", prerequisite: { mode: "all", conditions: [{ kind: "ability", abilities: ["dex"] }] }, repeatable: true,
      effects: [{ name: "屬性提升", text: "敏捷 +1（最高 20）。" }, { name: "格擋", text: "雙持武器時 AC +1，DC {DC敏捷}。" }],
      resource: { uses: { kind: "proficiency" }, recover: { short: 1 }, label: "格擋次數" },
      actionSeq: 1, actions: [{ n: 1, mode: "reaction", label: "格擋", level: 4, useResource: true, dice: "1d4+{敏捷}" }] },
    { id: "user-feat-unused01", name: "沒用到", type: "general", prerequisite: { mode: "all", conditions: [{ kind: "armor", armor: "shield" }] }, grants: { skills: { choose: 2 }, tools: 1 },
      effects: [{ name: "效果", text: "不會分享。" }] }
  ] };
}

function userFeatCharacter(extra = {}) {
  return { class: "fighter", level: "4", race: "human", background: "soldier", dex: "14",
    "feat-choice-fighter-level-4": "user-feat-guard001", "feat-choice-human-origin": "user-feat-nightow1", __userContent: userFeatContent(), ...extra };
}

// 內容庫裡的整份資料（六個種類都在，沒有作品的是空陣列）。
function fullUserLibrary(content = {}) {
  return { version: 1, feats: [], subclasses: [], races: [], spells: [], items: [], backgrounds: [], classOptions: [], ...content };
}

// 作品存在裝置上的內容庫：autosave 不帶 __userContent，重新整理後還在；JSON 匯出帶整個內容庫、分享只帶用到的；
// 不合格的匯入整份拒絕、不覆寫原存檔與原內容庫；使用者文字只當文字顯示；套用另一份角色資料（含沒有 __userContent 的資料）不動內容庫。
async function verifyUserFeatPersistence(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  const autoKey = "dndchar_autosave_v1";
  const libraryKey = "dnd.userContentLibrary.v1";
  const content = userFeatContent();
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, userFeatCharacter());
    assert.deepEqual(await page.evaluate(([autoKey, libraryKey]) => [Object.hasOwn(JSON.parse(dndStorage.getItem(autoKey)), "__userContent"), JSON.parse(dndStorage.getItem(libraryKey))],
      [autoKey, libraryKey]), [false, fullUserLibrary(content)], "the custom feats live in the device library, not in the autosave");
    assert.deepEqual(await page.evaluate(() => JSON.parse(collectJsonExportText().text).__userContent), fullUserLibrary(content), "JSON export carries the whole library, used or not");
    assert.deepEqual(await page.evaluate(() => collectShareState().__userContent.feats.map(feat => feat.id)), ["user-feat-nightow1", "user-feat-guard001"],
      "share carries only the custom feats a menu selects");
    assert.equal(await page.evaluate(state => {
      applyStateObject(state);
      return Object.hasOwn(collectShareState(), "__userContent");
    }, userFeatCharacter({ "feat-choice-fighter-level-4": "", "feat-choice-human-origin": "" })), false, "share omits __userContent when nothing selects a custom feat");
    // 空的內容庫也寫進 JSON（新版檔案一律整塊取代）。
    assert.deepEqual(await page.evaluate(() => { const saved = UserContent.getLibrary(); UserContent.replaceLibrary(undefined);
      const exported = JSON.parse(collectJsonExportText().text).__userContent; UserContent.replaceLibrary(saved); return exported; }), fullUserLibrary(),
    "an empty library still exports __userContent");

    // 重新整理後內容庫與選擇都回來。
    await page.evaluate(state => { applyStateObject(state); saveAllFields(); }, userFeatCharacter());
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "fighter" && window.UserContent?.getState());
    assert.deepEqual(await page.evaluate(() => UserContent.getState()), fullUserLibrary(content), "the library survives a reload");
    // 專長資源用掉的次數照職業資源：autosave 保留，分享不帶。
    await page.evaluate(() => { TabletopMode.setBuiltInResourceSpent("user-feat-guard001-r", 1, 2); saveAllFields(); });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "fighter" && window.UserContent?.getState());
    assert.deepEqual(await page.evaluate(() => [TabletopMode.getBuiltInResourceSpent("user-feat-guard001-r"),
      Object.hasOwn(collectShareState(), "builtInResourceUsage"), JSON.stringify(collectShareState()).includes("user-feat-guard001-r")]),
      [1, false, false], "a used custom feat resource survives autosave and stays out of the share link");
    assert.deepEqual(await page.evaluate(() => ["feat-choice-fighter-level-4", "derived-feat-fighter-level-4", "derived-feat-human-origin"].map(id => document.getElementById(id).value)),
      ["user-feat-guard001", "user-feat-guard001", "user-feat-nightow1"], "the feat selections come back with their custom feats");
    // 使用者文字只當文字：說明裡的 HTML 字串原樣顯示，不會變成元素或執行。
    const rendered = await page.evaluate(() => {
      const desc = document.getElementById("derived-feat-human-origin-desc");
      return { title: desc.querySelector(".feat-desc-title").textContent, titleChildren: desc.querySelector(".feat-desc-title").children.length,
        text: desc.textContent, images: document.querySelectorAll("#feats-area img, #feats-area i").length, xss: window.__userFeatXss,
        bold: Array.from(desc.querySelectorAll(".feat-desc-body strong"), node => node.textContent), subtitle: desc.querySelector(".feat-desc-subtitle").textContent,
        option: document.querySelector('#derived-feat-human-origin option[value="user-feat-nightow1"]').textContent };
    });
    assert.deepEqual([rendered.title, rendered.titleChildren, rendered.images, rendered.xss], ["<i>夜行者</i>", 0, 0, undefined], "custom names and text never become markup");
    assert(rendered.text.includes(`·${USER_FEAT_XSS}`), "the HTML-looking line shows as a list item");
    assert.deepEqual(rendered.bold, ["夜視", "粗體"], "effect names and **bold** become <strong>");
    assert.equal(rendered.subtitle, "起源專長");
    assert.match(await page.locator("#derived-feat-fighter-level-4-desc").textContent(), /雙持武器時 AC \+1，DC 8＋熟練加值＋敏捷調整值。/u,
      "names in a custom feat's text read as words on the sheet");
    assert.equal(rendered.option, "<i>夜行者</i>(起源)");

    // 不合格的自訂內容：任何一處超過上限或格式不對就整份拒絕。
    const rejected = await page.evaluate(() => {
      const feat = (id, extra = {}) => ({ id: `user-feat-${id}`, name: `專長${id}`, type: "general", effects: [{ name: "效果", text: "說明" }], ...extra });
      const long = length => "字".repeat(length);
      const cases = {
        tooManyFeats: { version: 1, feats: Array.from({ length: 31 }, (_, index) => feat(`toomany${index.toString(36)}`)) },
        effectText: { version: 1, feats: [feat("longtext", { effects: [{ name: "效果", text: long(1001) }] })] },
        featTotal: { version: 1, feats: [feat("feattotl", { effects: [{ name: "甲", text: long(600) }, { name: "乙", text: long(401) }] })] },
        longName: { version: 1, feats: [feat("longname", { name: long(13) })] },
        // 名稱結尾的編號「(2)」不算字數，但編號前面的名稱仍然最多 12 字。
        longNameWithNumber: { version: 1, feats: [feat("longnum1", { name: `${long(13)}(2)` })] },
        // 還沒實作的種類原樣保存，但要擋怪資料與超量。
        rawNotObject: { version: 1, feats: [], backgrounds: ["user-bg-aaaaaaaa"] },
        rawDangerousKey: { version: 1, feats: [], backgrounds: [JSON.parse('{"id":"user-bg-aaaaaaaa","x":{"__proto__":{"polluted":true}}}')] },
        rawTooMany: { version: 1, feats: [], backgrounds: Array.from({ length: 13 }, (_, index) => ({ id: `user-bg-${String(index).padStart(8, "0")}` })) },
        rawTooLarge: { version: 1, feats: [], items: [{ id: "user-item-big", a: "x".repeat(20000), b: "x".repeat(20000), c: "x".repeat(20000), d: "x".repeat(5000) }] },
        rawNotArray: { version: 1, feats: [], items: {} },
        tooManyEffects: { version: 1, feats: [feat("effects9", { effects: Array.from({ length: 9 }, (_, index) => ({ name: `效果${index}`, text: "說明" })) })] },
        badPrefix: { version: 1, feats: [{ ...feat("aaaaaaaa"), id: "custom-feat-aaaaaaaa" }] },
        upperCaseId: { version: 1, feats: [{ ...feat("aaaaaaaa"), id: "user-feat-AAAAAAAA" }] },
        builtInId: { version: 1, feats: [{ ...feat("aaaaaaaa"), id: "警覺" }] },
        duplicateIds: { version: 1, feats: [feat("samesame"), feat("samesame")] },
        unknownType: { version: 1, feats: [feat("typetype", { type: "boon" })] },
        // 不認得的欄位原樣保存，但要擋危險鍵、超過上限、怪的值（見下方 accepted 的 unknownFields）。
        unknownDangerousKey: { version: 1, feats: [feat("dangerxx", { future: JSON.parse('{"a":{"constructor":{"x":1}}}') })] },
        unknownBadKeyName: { version: 1, feats: [feat("badkeyxx", { "bad-key": 1 })] },
        // 「不認得的欄位」額度是每一筆作品各自 8000 字（2026-11-25 從整份共用 4000 放寬）：同一筆裡合計超過就拒絕。
        unknownTooLarge: { version: 1, feats: [feat("largexxx", { future: "字".repeat(8001) })] },
        unknownItemTotalTooLarge: { version: 1, feats: [feat("largeaaa", { future: "字".repeat(4000), later: "字".repeat(4000) })] },
        unknownControlChars: { version: 1, feats: [feat("controly", { future: "ab" })] },
        // 深度上限 10 層（欄位本身算第 1 層）。
        unknownTooDeep: { version: 1, feats: [feat("deepdeep", { future: { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: 1 } } } } } } } } } } })] },
        unknownTopLevelProto: JSON.parse('{"version":1,"feats":[],"future":{"__proto__":{"polluted":true}}}'),
        unknownTopLevelTooLarge: { version: 1, feats: [], future: "字".repeat(8001) },
        // 頂層不認得的種類（之後的版本新增的、由一般物件組成的陣列）：各自的數量與大小上限、最多 12 種，不能用危險鍵或怪鍵名。
        unknownKindTooMany: { version: 1, feats: [], companions: Array.from({ length: 61 }, (_, index) => ({ id: `user-pet-${String(index).padStart(8, "0")}` })) },
        unknownKindTooLarge: { version: 1, feats: [], companions: [{ id: "user-pet-aaaaaaaa", a: "x".repeat(20000), b: "x".repeat(20000), c: "x".repeat(20000), d: "x".repeat(5000) }] },
        unknownKindTooManyKinds: { version: 1, feats: [], ...Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`future${index}`, [{ id: `x${index}` }]])) },
        unknownKindProto: JSON.parse('{"version":1,"feats":[],"__proto__":[{"id":"x"}]}'),
        unknownKindBadKey: { version: 1, feats: [], "bad-kind": [{ id: "x" }] },
        unknownKindDangerousValue: { version: 1, feats: [], companions: [JSON.parse('{"id":"user-pet-aaaaaaaa","x":{"constructor":{"y":1}}}')] },
        // 自訂職業選項（4d）：內容庫最多 40 個。
        classOptionsTooMany: { version: 1, feats: [], classOptions: Array.from({ length: 41 }, (_, index) => ({ id: `user-co-${String(index).padStart(8, "0")}`, kind: "metamagic", name: `超魔${index}`, text: "說明。", cost: 1 })) },
        versionZero: { version: 0, feats: [] },
        conditionsEmpty: { version: 1, feats: [feat("condempt", { prerequisite: { mode: "all", conditions: [] } })] },
        conditionsTooMany: { version: 1, feats: [feat("condmany", { prerequisite: { mode: "any", conditions: Array.from({ length: 7 }, () => ({ kind: "spellcasting" })) } })] },
        conditionMode: { version: 1, feats: [feat("condmode", { prerequisite: { mode: "xor", conditions: [{ kind: "spellcasting" }] } })] },
        conditionAbility: { version: 1, feats: [feat("condabil", { prerequisite: { mode: "all", conditions: [{ kind: "ability", abilities: [] }] } })] },
        conditionArmor: { version: 1, feats: [feat("condarmr", { prerequisite: { mode: "all", conditions: [{ kind: "armor", armor: "plate" }] } })] },
        conditionKindName: { version: 1, feats: [feat("condkind", { prerequisite: { mode: "all", conditions: [{ kind: "tool-proficiency" }] } })] },
        choiceFourGroups: { version: 1, feats: [feat("choice4g", { choices: ["gaaaa", "gbbbb", "gcccc", "gdddd"].map((id, index) => ({ id, label: `組${index}`, kind: "damage", count: 1 })) })] },
        choiceDuplicateItems: { version: 1, feats: [feat("choicedu", { choices: [{ id: "gaaaa", label: "元素", kind: "list", count: 1, items: ["火焰", "火焰"] }] })] },
        choiceListWithFrom: { version: 1, feats: [feat("choicebo", { choices: [{ id: "gaaaa", label: "元素", kind: "list", count: 1, items: ["火焰", "寒冷"], from: ["火焰"] }] })] },
        choiceNoLabel: { version: 1, feats: [feat("choicelb", { choices: [{ id: "gaaaa", label: "", kind: "list", count: 1, items: ["火焰", "寒冷"] }] })] },
        choiceTooManyItems: { version: 1, feats: [feat("choicemn", { choices: [{ id: "gaaaa", label: "元素", kind: "list", count: 1, items: Array.from({ length: 13 }, (_, index) => `元素${index}`) }] })] },
        choiceCountOverList: { version: 1, feats: [feat("choicect", { choices: [{ id: "gaaaa", label: "元素", kind: "damage", count: 3, from: ["fire", "cold"] }] })] },
        choiceAbilityKind: { version: 1, feats: [feat("choicesk", { choices: [{ id: "gaaaa", label: "屬性", kind: "ability", count: 1 }] })] },
        choiceTextName: { version: 1, feats: [feat("choicetn", { choices: [{ id: "gaaaa", label: "抗性", kind: "damage", count: 1 }] })] },
        choiceBadId: { version: 1, feats: [feat("choiceid", { choices: [{ id: "choice", label: "元素", kind: "damage", count: 1 }] })] },
        choiceOldShape: { version: 1, feats: [feat("choiceol", { choices: { label: "屬性", abilities: ["str", "dex"] } })] },
        grantArmor: { version: 1, feats: [feat("grantarm", { grants: { armor: ["plate"] } })] },
        grantExoticWeapons: { version: 1, feats: [feat("grantsim", { grants: { weapons: { categories: ["exotic"] } } })] },
        grantSaveChoiceOldFormat: { version: 1, feats: [feat("grantsav", { grants: { saves: "choice" } })] },
        grantChooseOverFrom: { version: 1, feats: [feat("grantcho", { grants: { saves: { choose: 2, from: ["str"] } } })] },
        grantSkillCountOldFormat: { version: 1, feats: [feat("grantskl", { grants: { skills: 2 } })] },
        grantAbilityIncreaseFixed: { version: 1, feats: [feat("grantabl", { grants: { abilityIncrease: ["str"] } })] },
        grantAdvantageUnknown: { version: 1, feats: [feat("grantadv", { grants: { advantage: ["攻擊"] } })] },
        grantResistanceUnknown: { version: 1, feats: [feat("grantres", { grants: { resistances: { choose: 1, from: ["holy"] } } })] },
        grantSkillsFixedAndChosen: { version: 1, feats: [feat("grantskf", { grants: { skills: { fixed: ["隱匿"], choose: 1 } } })] },
        grantSaveUnknown: { version: 1, feats: [feat("grantsau", { grants: { saves: ["luck"] } })] },
        grantMasteryTooMany: { version: 1, feats: [feat("grantmas", { grants: { weaponMastery: 7 } })] },
        grantEmptyObject: { version: 1, feats: [feat("grantobj", { grants: {} })] },
        originPrerequisite: { version: 1, feats: [feat("originpr", { type: "origin", prerequisite: { abilities: ["dex"] } })] },
        badAbility: { version: 1, feats: [feat("abilityx", { prerequisite: { abilities: ["luck"] } })] },
        badArmor: { version: 1, feats: [feat("armorbad", { prerequisite: { armor: "plate" } })] },
        armorNotString: { version: 1, feats: [feat("armornum", { prerequisite: { armor: 1 } })] },
        legacyHeavyArmorKey: { version: 1, feats: [feat("armorold", { prerequisite: { heavyArmor: true } })] },
        twoPrerequisites: { version: 1, feats: [feat("armortwo", { prerequisite: { armor: "light", spellcasting: true } })] },
        resourceTooMany: { version: 1, feats: [feat("resmaxxx", { resource: { uses: { kind: "fixed", count: 21 }, recover: { short: 0 } } })] },
        resourceKind: { version: 1, feats: [feat("reskindx", { resource: { uses: { kind: "dice" }, recover: { short: 0 } } })] },
        resourceAbility: { version: 1, feats: [feat("resabili", { resource: { uses: { kind: "ability", ability: "luck" }, recover: { short: 0 } } })] },
        resourceShort: { version: 1, feats: [feat("resshort", { resource: { uses: { kind: "proficiency" }, recover: { short: 2 } } })] },
        resourceLong: { version: 1, feats: [feat("reslongx", { resource: { uses: { kind: "proficiency" }, recover: { short: 0, long: 1 } } })] },
        resourceLabel: { version: 1, feats: [feat("reslabel", { resource: { uses: { kind: "proficiency" }, recover: { short: 0 }, label: long(13) } })] },
        useWithoutResource: { version: 1, feats: [feat("usenores", { actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "用", level: 1, useResource: true }] })] },
        actionWithoutNumber: { version: 1, feats: [feat("actnonum", { actionSeq: 1, actions: [{ mode: "bonus", label: "用", level: 1 }] })] },
        actionNumberOverSeq: { version: 1, feats: [feat("actovers", { actionSeq: 1, actions: [{ n: 2, mode: "bonus", label: "用", level: 1 }] })] },
        actionNumberRepeated: { version: 1, feats: [feat("actrepea", { actionSeq: 2, actions: [{ n: 1, mode: "bonus", label: "用", level: 1 }, { n: 1, mode: "action", label: "擲", level: 1 }] })] },
        grantTooMany: { version: 1, feats: [feat("grantmax", { proficiencies: { tools: 7 } })] },
        grantLanguage: { version: 1, feats: [feat("grantlan", { proficiencies: { languages: 1 } })] },
        grantEmpty: { version: 1, feats: [feat("grantemp", { proficiencies: {} })] },
        grantZero: { version: 1, feats: [feat("grantzer", { proficiencies: { tools: 0 } })] },
        fightingStyleNotTrue: { version: 1, feats: [feat("fstylexx", { prerequisite: { fightingStyle: "yes" } })] },
        originFightingStyle: { version: 1, feats: [feat("fstyleor", { type: "origin", prerequisite: { fightingStyle: true } })] },
        toolPrerequisite: { version: 1, feats: [feat("toolxxxx", { prerequisite: { tool: "盜賊工具" } })] },
        actionLevel: { version: 1, feats: [feat("action21", { actionSeq: 1, actions: [{ n: 1, mode: "reaction", label: "格擋", level: 21 }] })] },
        actionMode: { version: 1, feats: [feat("actionmd", { actionSeq: 1, actions: [{ n: 1, mode: "free", label: "格擋", level: 4 }] })] },
        tooManyActions: { version: 1, feats: [feat("actions5", { actionSeq: 5, actions: Array.from({ length: 5 }, (_, index) => ({ n: index + 1, mode: "action", label: "按鈕", level: 1 })) })] },
        controlChars: { version: 1, feats: [feat("controlx", { effects: [{ name: "效果", text: "說\u0000明" }] })] },
        diceSides: { version: 1, feats: [feat("dicesid1", { actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "擲", level: 1, dice: "1d7" }] })] },
        diceUnknownName: { version: 1, feats: [feat("dicename", { actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "擲", level: 1, dice: "{foo}" }] })] },
        diceFirstTerm: { version: 1, feats: [feat("dicefrst", { actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "擲", level: 1, dice: "{感知}+1d8" }] })] },
        diceOperator: { version: 1, feats: [feat("diceoper", { actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "擲", level: 1, dice: "1d8*2" }] })] },
        diceTooLong: { version: 1, feats: [feat("dicelong", { actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "擲", level: 1, dice: "1d8+1".padEnd(41, "1") }] })] },
        diceNotString: { version: 1, feats: [feat("dicenums", { actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "擲", level: 1, dice: 8 }] })] },
        emptyEffects: { version: 1, feats: [feat("emptyeff", { effects: [] })] },
        badVersion: { version: "1", feats: [] },
        notObject: [],
        prototypeKey: JSON.parse('{"version":1,"feats":[],"__proto__":{"polluted":true}}')
      };
      const result = {};
      for (const [name, value] of Object.entries(cases)) {
        try { validateCharacterState({ class: "fighter", __userContent: value }); result[name] = "accepted"; }
        catch (error) { result[name] = error.userContentInvalid === true || ["prototypeKey", "unknownTopLevelProto", "unknownDangerousKey", "rawDangerousKey", "unknownKindProto", "unknownKindDangerousValue"].includes(name) ? "rejected" : `other: ${error.message}`; }
      }
      // 危險鍵在角色資料的檢查就被擋下；內容庫自己（例如讀裝置上的那一格）也要擋。
      for (const name of ["unknownKindProto", "unknownKindDangerousValue", "unknownTopLevelProto", "rawDangerousKey"]) {
        result[`${name}Library`] = UserContent.inspectLibrary(cases[name]).status === "invalid" ? "rejected" : "accepted";
      }
      // 內容庫版本比這個頁面認得的新：照存檔版本較新的方式拒絕（提示重新整理）。
      try { validateCharacterState({ class: "fighter", __userContent: { version: 2, feats: [] } }); result.newerVersion = "accepted"; }
      catch (error) { result.newerVersion = error.newerCharacterState === true ? "newer" : `other: ${error.message}`; }
      const accepts = value => { try { validateCharacterState({ class: "fighter", __userContent: value }); return true; } catch (_error) { return false; } };
      result.exactLimits = accepts({ version: 1, feats: Array.from({ length: 10 }, (_, index) => feat(`limitxx${index}`, { name: `${long(11)}${index}`,
        effects: [{ name: long(12), text: long(500) }, { name: "乙", text: long(500) }], actionSeq: 999, actions: Array.from({ length: 4 }, (_, index) => ({ n: 996 + index, mode: "bonus", label: long(12), level: 20 })) })) });
      // 同名只在編輯視窗擋：和內建專長同名（含前後空白）、同角色兩個同名，存檔與匯入照常接受。
      result.sameNamesAccepted = accepts({ version: 1, feats: [feat("builtinn", { name: "警覺" }), feat("builtins", { name: " 熟習 " }),
        feat("samename", { name: "同名" }), feat("samenam2", { name: " 同名" })] });
      result.empty = accepts({ version: 1, feats: [] }) && accepts({ version: 1, feats: [], subclasses: [] });
      // 之後的版本新增的欄位與條件種類：整份接受（不使用）；上限剛好 8000 字、深度剛好 10 層也接受。
      result.unknownFields = accepts({ version: 1, future: { list: [1, "二", null, true] }, feats: [feat("htmlhtml", { html: "<b>x</b>",
        effects: [{ name: "效果", text: "說明", tone: "warm" }], grants: { tools: 1, unarmed: { die: 6 } },
        prerequisite: { mode: "all", note: "x", conditions: [{ kind: "spellcasting", why: 1 }, { kind: "toolProficiency", tool: "盜賊工具" }] } })] });
      result.unknownAtLimit = accepts({ version: 1, feats: [feat("limitext", { future: "字".repeat(8000 - '{"future":""}'.length) })] });
      result.unknownDepthTen = accepts({ version: 1, feats: [feat("deeptenx", { future: { a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } } })] });
      // 額度是每一筆各自一份：兩筆各 5000 字（以前整份共用 4000 會拒絕）照常接受。
      result.unknownPerItem = accepts({ version: 1, future: "字".repeat(5000), feats: [feat("peritema", { future: "字".repeat(5000) }), feat("peritemb", { future: "字".repeat(5000) })] });
      // 頂層不認得的種類：原樣保存，接在已知種類後面，不吃「不認得的欄位」額度；最多 12 種、每種 60 筆。
      result.unknownKindsKept = (() => {
        const value = { version: 1, feats: [], companions: [{ id: "user-pet-aaaaaaaa", name: "影狼", note: long(15000) }], futureEmpty: [],
          ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`future${index}`, [{ id: `x${index}` }]])), memo: { a: 1 } };
        const normalized = UserContent.normalizeLibrary(value);
        return accepts(value) && JSON.stringify(normalized) === JSON.stringify({ version: 1, feats: [], subclasses: [], races: [], spells: [], items: [], backgrounds: [], classOptions: [],
          companions: value.companions, futureEmpty: [], ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`future${index}`, [{ id: `x${index}` }]])), memo: { a: 1 } })
          && accepts({ version: 1, feats: [], companions: Array.from({ length: 60 }, (_, index) => ({ id: `user-pet-${String(index).padStart(8, "0")}` })) });
      })();
      // 內容庫上限：自訂專長 30 個；拿掉了「一個角色的說明合計 10000 字」。
      result.thirtyFeats = accepts({ version: 1, feats: Array.from({ length: 30 }, (_, index) => feat(`thirty${String(index).padStart(2, "0")}`, { effects: [{ name: "效果", text: long(950) }] })) });
      result.numberedName = accepts({ version: 1, feats: [feat("numbered", { name: `${long(12)}(2)` })] });
      // 還沒實作的種類原樣保存，不算進「不認得的欄位」額度（職業選項 classOptions 在 4d、種族 races 在 5a 改成正式檢查）。
      result.rawKindsKept = (() => {
        const value = { version: 1, feats: [], subclasses: [], races: [],
          spells: [], items: [{ id: "user-item-aaaaaaaa", note: long(9000) }], backgrounds: [{ id: "user-bg-aaaaaaaa" }], classOptions: [] };
        return accepts(value) && JSON.stringify(UserContent.normalizeLibrary(value)) === JSON.stringify({ ...value });
      })();
      // 先決條件「已有某專長」（專長 ID 字串，找不到的也照存）與「軍用武器熟練」；空字串、不是字串、太長、控制字元整份拒絕。
      result.featConditions = accepts({ version: 1, feats: [feat("featcond", { prerequisite: { mode: "any", conditions: [{ kind: "feat", feat: "擒抱者" },
        { kind: "feat", feat: "user-feat-gone0000" }, { kind: "martialWeapons" }] } })] });
      const badFeatRef = feat => accepts({ version: 1, feats: [{ id: "user-feat-badrefxx", name: "壞", type: "general", effects: [{ name: "效果", text: "說明" }],
        prerequisite: { mode: "all", conditions: [{ kind: "feat", feat }] } }] }) ? "accepted" : "rejected";
      result.featRefEmpty = badFeatRef("");
      result.featRefNumber = badFeatRef(7);
      result.featRefLong = badFeatRef("長".repeat(65));
      result.featRefControl = badFeatRef("擒\u0000抱者");
      result.martialWithValue = accepts({ version: 1, feats: [feat("martialv", { prerequisite: { mode: "all", conditions: [{ kind: "martialWeapons", weapons: "x" }] } })] })
        && JSON.stringify(UserContent.normalizeLibrary({ version: 1, feats: [feat("martialv", { prerequisite: { mode: "all", conditions: [{ kind: "martialWeapons", weapons: "x" }] } })] })
          .feats[0].prerequisite.conditions[0]) === JSON.stringify({ kind: "martialWeapons", weapons: "x" }) ? "accepted" : "rejected";
      return result;
    });
    for (const [name, outcome] of Object.entries(rejected)) {
      if (name === "martialWithValue") assert.equal(outcome, "accepted", "an unknown field on a martial weapons condition is kept");
      else if (["exactLimits", "empty", "sameNamesAccepted", "unknownFields", "unknownAtLimit", "unknownDepthTen", "unknownPerItem", "unknownKindsKept", "thirtyFeats", "numberedName", "rawKindsKept", "featConditions"].includes(name)) assert.equal(outcome, true, `${name} is accepted`);
      else if (name === "newerVersion") assert.equal(outcome, "newer", "a newer library version is rejected as newer data");
      else assert.equal(outcome, "rejected", `${name}: invalid custom content is rejected`);
    }
    // 「從 JSON 檔加入」：加入的作品換了 ID 時，同一份檔案裡指到它的先決條件跟著換；指到本機已有、一模一樣而略過的作品時不變。
    assert.deepEqual(await page.evaluate(() => {
      const before = UserContent.getState();
      const make = (id, name, extra = {}) => ({ id, name, type: "general", effects: [{ name: "效果", text: `${name}。` }], ...extra });
      const local = make("user-feat-mrgref01", "本機版");
      const same = make("user-feat-mrgref02", "相同");
      UserContent.replaceLibrary({ version: 1, feats: [local, same] });
      const needs = id => ({ prerequisite: { mode: "all", conditions: [{ kind: "feat", feat: id }] } });
      const report = UserContent.mergeLibrary({ version: 1, feats: [make("user-feat-mrgref01", "朋友版"), same,
        make("user-feat-mrgref03", "接續", needs("user-feat-mrgref01")), make("user-feat-mrgref04", "接相同", needs("user-feat-mrgref02"))] });
      const feats = UserContent.getState().feats;
      const friend = feats.find(item => item.name === "朋友版");
      const result = [report.ok, friend.id !== "user-feat-mrgref01", feats.find(item => item.name === "接續").prerequisite.conditions[0].feat === friend.id,
        feats.find(item => item.name === "接相同").prerequisite.conditions[0].feat];
      UserContent.replaceLibrary(before || undefined);
      return result;
    }), [true, true, true, "user-feat-mrgref02"], "merging remaps feat references to the new id of a renumbered work");
    // 專長方框裡玩家選的值：不是字串、格號超過那一種給予的最大數量（豁免 6、抗性 13）、自行管理列的 userPicks 形狀不對，都整份拒絕。
    assert.deepEqual(await page.evaluate(() => [
      { "derived-feat-fighter-level-4-user-pick-saves-1": { x: 1 } },
      { "derived-feat-fighter-level-4-user-pick-saves-7": "str" },
      { "derived-feat-fighter-level-4-user-pick-resistances-14": "fire" },
      { __managedFeatRows: [{ value: "x", userPicks: { saves: "str" } }] },
      { __managedFeatRows: [{ value: "x", userPicks: { flying: ["x"] } }] },
      { __managedFeatRows: [{ value: "x", userPicks: { saves: ["str", "str"] } }] },
      { __managedFeatRows: [{ value: "x", userPicks: { saves: [1] } }] },
      { __managedFeatRows: [{ value: "x", userPicks: { saves: ["str", "dex", "con", "int", "wis", "cha", "luck"] } }] },
      { "derived-feat-fighter-level-4-user-pick-saves-6": "str", "derived-feat-fighter-level-4-user-pick-resistances-13": "",
        __managedFeatRows: [{ value: "x", userPicks: { saves: ["str", "", "dex"] } }] }
    ].map(state => {
      try { validateCharacterState({ class: "fighter", ...state }); return "accepted"; } catch (error) { return error.userContentInvalid ? "rejected" : error.message; }
    })), [...Array(8).fill("rejected"), "accepted"], "malformed picks reject the whole import; extra slots within the limit are kept");

    // 從畫面匯入不合格的 JSON：顯示自訂內容不正確，原存檔、原內容庫與畫面上的自訂專長不變。
    const before = await page.evaluate(key => dndStorage.getItem(key), autoKey);
    const libraryBefore = await page.evaluate(key => dndStorage.getItem(key), libraryKey);
    const bad = { ...userFeatCharacter(), __userContent: { version: 1, feats: [{ ...content.feats[1], effects: [{ name: "格擋", text: "字".repeat(1001) }] }] } };
    await page.locator("#import-json-file").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(bad)) });
    const failure = page.locator(".app-dialog").filter({ hasText: "JSON 匯入失敗" });
    await failure.waitFor();
    assert.match(await failure.textContent(), /自訂子職或專長的資料不正確。.*原角色尚未清除/u, "the import failure names the custom content");
    await failure.locator(".app-dialog__button--primary").click();
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), autoKey), before, "a rejected import leaves the autosave untouched");
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), libraryKey), libraryBefore, "a rejected import leaves the library untouched");
    assert.deepEqual(await page.evaluate(() => UserContent.getState()), fullUserLibrary(content), "a rejected import leaves the custom feats untouched");

    // 和內建專長同名的自訂專長：匯入（解析＋寫進內容庫＋套用）照常成功，和內建的「警覺」並列，選單標「(通用)」、收在最後一組「自創專長」。
    assert.deepEqual(await page.evaluate(() => {
      const state = parseCharacterStateJson(JSON.stringify({ class: "fighter", level: "4", race: "human", background: "soldier",
        "feat-choice-fighter-level-4": "user-feat-alertdup",
        __userContent: { version: 1, feats: [{ id: "user-feat-alertdup", name: "警覺", type: "general", effects: [{ name: "效果", text: "說明" }] }] } }));
      applyCharacterWithLibrary(state);
      return [document.getElementById("feat-choice-fighter-level-4").value,
        document.querySelector('#derived-feat-fighter-level-4 option[value="user-feat-alertdup"]').textContent,
        document.querySelector('#derived-feat-fighter-level-4 option[value="警覺"]').textContent];
    }), ["user-feat-alertdup", "警覺(通用)", "警覺(起源)"], "a custom feat named like a built-in feat imports and sits beside it");

    // 兩套專長：自行管理那套選了自訂專長，存檔後兩套都帶得回。
    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, userFeatCharacter({ "manual-feat-management": true,
      __managedFeatRows: [{ type: "general", value: "user-feat-guard001" }, { type: "origin", value: "user-feat-nightow1" }] }));
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("manual-feat-management").checked && window.UserContent?.getState());
    assert.deepEqual(await page.evaluate(() => [collectManagedFeatRows().map(row => row.value), document.getElementById("feat-choice-fighter-level-4").value,
      document.querySelector('#feat-0 option:checked').textContent]),
      [["user-feat-guard001", "user-feat-nightow1"], "user-feat-guard001", "雙持防禦"], "both feat sets keep their custom feats");

    // 換到沒有 __userContent 的角色（例如快速創角的空白資料）：內容庫不動，自訂專長照樣在選單裡。
    const switched = await page.evaluate(() => {
      applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": true,
        __managedFeatRows: [{ type: "general", value: "user-feat-guard001" }] });
      return { feats: UserContent.getState()?.feats.map(feat => feat.id), option: document.querySelector("#feat-0 option:checked").textContent,
        hasContent: Object.hasOwn(collectStateObject(), "__userContent") };
    });
    assert.deepEqual(switched, { feats: content.feats.map(feat => feat.id), option: "雙持防禦", hasContent: false },
      "switching characters keeps the library");
    // 內容庫裡沒有的自訂專長（例如另一個分頁刪了）：舊值放「其他」並標（舊資料），不清掉。
    const missing = await page.evaluate(() => {
      UserContent.replaceLibrary(undefined);
      applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": true,
        __managedFeatRows: [{ type: "general", value: "user-feat-guard001" }] });
      return { state: UserContent.getState(), rules: Object.keys(getAllFeatRules()).filter(id => id.startsWith("user-")),
        category: document.getElementById("feat-0-category").value, option: document.querySelector("#feat-0 option:checked").textContent,
        saved: collectStateObject().__managedFeatRows[0].value };
    });
    assert.deepEqual(missing, { state: null, rules: [], category: "other", option: "user-feat-guard001（舊資料）", saved: "user-feat-guard001" },
      "a custom value missing from the library stays as a legacy entry");
  } finally {
    await page.close();
  }
}

// 分享連結：只看得到分享的自訂專長，沒有管理入口；看的人本機的角色與內容庫不讀不寫（其他分頁改內容庫也不影響），寫入 API 鎖住，離開後原樣回來。
// ── 自訂子職（規劃第 19 節 4a）：範例一律用自創名稱 ──
function userSubclassContent() {
  return { version: 1, feats: [], subclasses: [{
    id: "user-sc-rustblad", class: "fighter", name: "鏽紋劍士", shortName: "鏽紋", featureSeq: 3,
    features: [
      { n: 1, level: 3, name: "鏽紋刻印", text: `你可以在武器上刻下鏽紋。\n\n- 灼鏽：DC {力量DC}。\n- **寒鏽**：你對{抗性}傷害有抗性。\n- ${USER_FEAT_XSS}`,
        summary: "灼鏽 +1d6（{感知}），對{抗性}有抗性。", hint: { panels: ["overview"] },
        grants: { skills: { choose: 1, from: ["運動", "威嚇"] }, resistances: { choose: 1, from: ["fire", "cold", "lightning"] } } },
      { n: 2, level: 7, name: "鏽紋護壁", text: "盟友被攻擊時，你可以用反應讓攻擊重擲。", hint: { panels: ["overview", "skills"], group: "defense" }, grants: { advantage: ["力量豁免"] } },
      { n: 3, level: 10, name: "", text: "**鏽紋刻印補充：**你可以同時刻兩道鏽紋。" }
    ] }] };
}

function userSubclassCharacter(extra = {}) {
  return { class: "fighter", level: "7", race: "human", background: "soldier", wis: "16", subclass: "user-sc-rustblad",
    __userContentPicks: { "user-sc-rustblad-f1": { resistances: ["cold"] } }, __userContent: userSubclassContent(), ...extra };
}

// 資料：子職選單與職業頁、效果來源（跟著職業等級）、玩家選存在 __userContentPicks（autosave、JSON、分享都帶，等級調低後還在）、
// 找不到的自訂子職保留原值（換等級、存檔都留著，規則當成沒有子職；換職業才改回預設）、PDF 的能力標題、刪除時清掉選擇。
async function verifyUserSubclass(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  const autoKey = "dndchar_autosave_v1";
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    const sheet = () => page.evaluate(() => ({
      value: document.getElementById("subclass").value,
      options: Array.from(document.getElementById("subclass").options, option => [option.value, option.textContent, option.disabled]),
      selectDisabled: document.getElementById("subclass").disabled,
      sections: Array.from(document.querySelectorAll('#classFeatures section[data-subclass="user-sc-rustblad"]'), section => section.querySelector("h3")?.textContent || "(補充)"),
      picks: Array.from(document.querySelectorAll('#classFeatures select[id^="user-sc-rustblad-f1-pick-"]'), select => [select.id, select.value, select.dataset.stateTransient]),
      sources: getActiveEffectSources().filter(entry => entry.source.kind === "subclass").map(entry => [entry.source.id, entry.source.label, entry.effects]),
      saved: collectStateObject().__userContentPicks
    }));
    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, userSubclassCharacter());
    const first = await sheet();
    assert.deepEqual([first.value, first.options, first.selectDisabled], ["user-sc-rustblad", [["champion", "勇士", false], ["user-sc-rustblad", "鏽紋劍士", false]], false],
      "a custom subclass joins the select after the built-in one and unlocks it");
    assert.deepEqual(first.sections, ["等級 3：鏽紋刻印（鏽紋子職）自創", "等級 7：鏽紋護壁（鏽紋子職）自創"], "the class page shows the custom features up to the class level with the tag (hidden outside share pages)");
    assert.deepEqual(first.picks, [["user-sc-rustblad-f1-pick-resistances-1", "cold", "true"]], "the player pick is a transient mirror of __userContentPicks");
    assert.deepEqual(first.sources, [
      ["user-sc-rustblad-f1", "鏽紋刻印", { skills: { choose: 1, from: ["運動", "威嚇"] }, resistances: ["cold"] }],
      ["user-sc-rustblad-f2", "鏽紋護壁", { advantage: ["力量豁免"] }]], "subclass features are effect sources once the class level reaches them");
    assert.deepEqual(first.saved, { "user-sc-rustblad-f1": { resistances: ["cold"] } });
    const text = await page.evaluate(() => ({
      body: document.querySelector('#classFeatures section[data-feature-id="user-sc-rustblad-f1"]').textContent,
      xss: Boolean(document.querySelector('#classFeatures section[data-subclass="user-sc-rustblad"] img')),
      tabletop: ActionPanel.getClassOverviewDescription("fighter", "user-sc-rustblad-f1"),
      entries: getCharacterClassEntries(), saveAdvantage: getActiveEffectAdvantages()["力量豁免"],
      reminders: (window.ProficiencyCheck?.getIssues() || []).map(issue => issue.message).filter(message => message.includes("鏽紋刻印"))
    }));
    assert(text.body.includes("DC 8＋熟練加值＋力量調整值") && text.body.includes("你對冷凍傷害有抗性") && text.body.includes("給予：") && !text.xss,
      `the class page describes names, fills the pick and never turns user text into HTML: ${text.body}`);
    assert.equal(text.tabletop, "灼鏽 +1d6（3），對冷凍有抗性。", "the tabletop summary substitutes the current values and the pick (a lone modifier has no plus sign)");
    assert.deepEqual(text.entries, [{ classId: "fighter", level: 7, subclassId: "user-sc-rustblad" }]);
    assert.deepEqual(text.saveAdvantage, ["鏽紋護壁（子職）"], "the advantage lists the subclass feature as its source");
    assert.deepEqual(text.reminders, ["鏽紋刻印：技能頁還要勾熟練 1 項（可選：運動、威嚇）。"], "the skill reminder names the subclass feature");
    // 換玩家選的值：存回結構化欄位，說明跟著換。
    // 職業頁在角色能力視窗裡（關著時在隱藏的掛載點），直接改下拉的值。
    await page.evaluate(() => { const select = document.getElementById("user-sc-rustblad-f1-pick-resistances-1"); select.value = "fire"; select.dispatchEvent(new Event("change")); });
    assert.deepEqual(await page.evaluate(() => [collectStateObject().__userContentPicks, document.querySelector('#classFeatures section[data-feature-id="user-sc-rustblad-f1"]').textContent.includes("你對火焰傷害有抗性")]),
      [{ "user-sc-rustblad-f1": { resistances: ["fire"] } }, true], "changing the pick updates the saved field and the text");
    // 等級調低到 2（沒有子職能力）：下拉不在畫面上，選的值照樣存著；升回來就恢復。
    await page.evaluate(() => { document.getElementById("level").value = "2"; document.getElementById("level").dispatchEvent(new Event("change")); });
    assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('#classFeatures select[id^="user-sc-rustblad"]').length, collectStateObject().__userContentPicks,
      getActiveEffectSources().filter(entry => entry.source.kind === "subclass").length]), [0, { "user-sc-rustblad-f1": { resistances: ["fire"] } }, 0],
    "below the feature level the dropdown leaves the page but the pick stays saved and grants nothing");
    await page.evaluate(() => { document.getElementById("level").value = "7"; document.getElementById("level").dispatchEvent(new Event("change")); saveAllFields(); });
    // autosave：重新整理後子職、玩家選都在。
    await page.reload();
    await page.waitForFunction(() => document.getElementById("class").value === "fighter" && window.UserContent?.getState());
    assert.deepEqual((await sheet()).picks, [["user-sc-rustblad-f1-pick-resistances-1", "fire", "true"]], "the autosave restores the subclass and its pick");
    // JSON：匯出帶 __userContentPicks 與整個內容庫；分享只帶用到的子職。
    assert.deepEqual(await page.evaluate(() => { const json = JSON.parse(collectJsonExportText().text); const share = collectShareState();
      return [json.__userContentPicks, json.__userContent.subclasses.map(item => item.id), share.__userContentPicks, share.__userContent.subclasses.map(item => item.id), share.subclass]; }),
    [{ "user-sc-rustblad-f1": { resistances: ["fire"] } }, ["user-sc-rustblad"], { "user-sc-rustblad-f1": { resistances: ["fire"] } }, ["user-sc-rustblad"], "user-sc-rustblad"],
    "JSON and share both carry the subclass and its picks");
    // 匯入檢查：形狀不對整份拒絕。
    assert.deepEqual(await page.evaluate(() => [
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustblad-f1": { resistances: ["fire", "fire"] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustblad-f1": { resistances: [3] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "not-a-feature": { resistances: ["fire"] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustblad-f1": { spells: ["fire"] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustblad-f1": { saves: Array(7).fill("") } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustblad-f9": { mastery: ["長劍"] } } })]),
    [false, false, false, false, false, true], "malformed picks are rejected; picks for a feature that is gone are kept");
    // 自訂子職的驗證：等級不是那個職業的子職能力等級、補充段落有給予、全部文字超過 4000 字、同職業超過 6 個都整份拒絕。
    assert.deepEqual(await page.evaluate(content => {
      const base = content.subclasses[0];
      const accepts = subclasses => Boolean(UserContent.normalizeLibrary({ version: 1, subclasses }));
      const long = length => "長".repeat(length);
      return [accepts([base]), accepts([{ ...base, features: [{ ...base.features[0], level: 4 }] }]),
        accepts([{ ...base, features: [{ n: 1, level: 3, name: "", text: "補充", grants: { tools: 1 } }] }]),
        accepts([{ ...base, features: Array.from({ length: 5 }, (_, index) => ({ n: index + 1, level: 3, name: `能力${index}`, text: long(900) })), featureSeq: 5 }]),
        accepts(Array.from({ length: 7 }, (_, index) => ({ ...base, id: `user-sc-sixmax0${index}` }))),
        accepts([{ ...base, class: "no-such-class" }]), accepts([{ ...base, shortName: "五個字的名" }]),
        accepts([{ ...base, features: [{ ...base.features[0], hint: { panels: ["inventory"] } }] }])];
    }, userSubclassContent()), [true, false, false, false, false, false, false, false], "subclass validation follows the limits");
    // PDF：職業特性欄有自訂子職能力的標題。
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    assert.equal(await page.evaluate(() => { const payload = buildPdfFieldPayload({ class: "fighter", level: "7", subclass: "user-sc-rustblad" });
      return `${payload.classFeatures1}\n${payload.classFeatures2}`.includes("等級 3：鏽紋刻印"); }), true, "the PDF lists the custom subclass features");

    // 找不到的自訂子職：保留原值與停用選項，規則當成沒有子職；換等級、存檔都留著；換職業才改回預設。
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "7", subclass: "user-sc-gone0000" }));
    const missing = await page.evaluate(() => ({ value: document.getElementById("subclass").value, disabled: document.getElementById("subclass").disabled,
      option: Array.from(document.getElementById("subclass").options).filter(option => option.disabled).map(option => [option.value, option.textContent]),
      selected: getSelectedSubclassId("fighter"), entries: getCharacterClassEntries(), stateEntries: getCharacterClassEntries({ class: "fighter", level: "7", subclass: "user-sc-gone0000" }),
      saved: collectStateObject().subclass, champion: document.querySelectorAll('#classFeatures section[data-subclass="champion"]').length,
      note: document.querySelector("#classFeatures .user-subclass-missing")?.textContent || "", toast: Array.from(document.querySelectorAll(".app-toast"), toast => toast.textContent).join("|") }));
    assert.deepEqual([missing.value, missing.disabled, missing.option, missing.selected, missing.entries[0].subclassId, missing.stateEntries[0].subclassId, missing.saved, missing.champion],
      ["user-sc-gone0000", false, [["user-sc-gone0000", "找不到的自訂子職"]], "", "", "", "user-sc-gone0000", 0], "a missing custom subclass keeps its value and counts as no subclass");
    assert(missing.note.startsWith("這個角色選的自訂子職不在這台裝置的自訂內容庫") && missing.toast.includes("已保留選擇"), "the class page and a toast explain the missing subclass");
    await page.evaluate(() => { document.getElementById("level").value = "8"; document.getElementById("level").dispatchEvent(new Event("change")); saveAllFields(); });
    assert.deepEqual(await page.evaluate(key => [document.getElementById("subclass").value, JSON.parse(dndStorage.getItem(key)).subclass], autoKey),
      ["user-sc-gone0000", "user-sc-gone0000"], "changing the level keeps the missing subclass in the select and the autosave");
    await page.evaluate(() => { document.getElementById("class").value = "rogue"; document.getElementById("class").dispatchEvent(new Event("change")); });
    assert.equal(await page.evaluate(() => document.getElementById("subclass").value), "thief", "changing the class drops the missing subclass for the default");

    // 刪除作品：目前角色的子職改回預設。
    await page.evaluate(state => applyCharacterWithLibrary(state), userSubclassCharacter());
    await page.evaluate(() => { void UserContent.openLibraryOverview(); });
    const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
    await overview.waitFor();
    assert.deepEqual(await overview.locator('.user-library-kind[data-kind="subclasses"] .user-library-item').evaluateAll(rows => rows.map(row => row.innerText.replace(/\s+/gu, " ").trim())),
      ["鏽紋劍士 戰士 這個角色：使用中 編輯"], "the overview lists the subclass with its class and usage");
    await overview.locator('[data-subclass-id="user-sc-rustblad"] .user-library-item__edit').click();
    const editor = page.locator('.app-dialog[data-variant="user-subclass-editor"]');
    await editor.waitFor();
    await editor.locator(".user-content-delete").click();
    const confirm = page.locator(".app-dialog", { hasText: "刪除自訂子職" }).last();
    assert.match(await confirm.textContent(), /這個角色正在用「鏽紋劍士」。刪除後子職會改回預設/u);
    await confirm.getByRole("button", { name: "刪除子職" }).click();
    await page.waitForFunction(() => !(UserContent.getState()?.subclasses || []).length);
    assert.deepEqual(await page.evaluate(() => [document.getElementById("subclass").value, collectStateObject().__userContentPicks]),
      ["champion", { "user-sc-rustblad-f1": { resistances: ["cold"] } }], "deleting the subclass puts the character back on the default; the picks stay for a restore");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
  } finally {
    await page.close();
  }
}

// 分享：連結帶用到的自訂子職，看的人看「角色能力 → 特性」就有全文；子職選單與玩家選的下拉都鎖住。
async function verifyUserSubclassShare(browser, url) {
  const { context, page } = await newUiContext(browser, { viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.TabletopMode && window.Spellbook);
    const hash = await page.evaluate(state => { applyCharacterWithLibrary(state); return encodeStateToHash(collectShareState()); }, userSubclassCharacter());
    await page.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: [] }));
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.locator("#legal-ack-btn").click();
    assert.deepEqual(await page.evaluate(() => {
      const select = document.getElementById("subclass");
      const pick = document.getElementById("user-sc-rustblad-f1-pick-resistances-1");
      // 玩家選的下拉照 AGENTS 用 inert 鎖（不用 disabled，程式把 disabled 當成未生效）。
      return [select.value, select.disabled, Boolean(pick), pick?.value, pick?.disabled, Boolean(pick?.inert || pick?.closest("[inert]")), pick?.dataset.shareLocked,
        document.querySelectorAll('#classFeatures section[data-subclass="user-sc-rustblad"]').length, (UserContent.getSubclasses()).map(item => item.id)];
    }), ["user-sc-rustblad", true, true, "cold", false, true, "true", 2, ["user-sc-rustblad"]], "the share page shows the custom subclass with the select disabled and the picks inert");
  } finally {
    await context.close();
  }
}

// 編輯視窗：從總覽新增（職業預設目前角色的、存了不能改），名稱、簡稱、能力的等級只能選子職能力等級；
// 錯誤照專長的做法；(i) 只列這個欄位能用的名稱（給予選的值只列已加的）；跑團提示的「分組」只在勾總覽或技能時出現；手機是底部抽屜。
async function verifyUserSubclassEditor(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(() => { UserContent.replaceLibrary({ version: 1, feats: [] }); applyStateObject({ class: "fighter", level: "3", race: "human", background: "soldier" }); });
    await page.evaluate(() => { void UserContent.openLibraryOverview(); });
    const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
    await overview.waitFor();
    await overview.getByRole("button", { name: "＋新增自訂子職" }).click();
    const editor = page.locator('.app-dialog[data-variant="user-subclass-editor"]');
    await editor.waitFor();
    assert.deepEqual(await editor.evaluate(dialog => [dialog.querySelector("h2").textContent, dialog.querySelector(".user-content-intro").textContent,
      dialog.querySelector("#user-sc-class").value, dialog.querySelector("#user-sc-class").disabled,
      Array.from(dialog.querySelector('[id^="user-sc-feature-level-"]').options, option => option.value),
      Array.from(dialog.querySelectorAll("[id]"), control => control.matches("input, select, textarea") ? control.dataset.stateTransient : "true").every(value => value === "true")]),
    ["新增自訂子職", "只有「給予」會自動套用，說明文字裡的效果網站不會計算。", "fighter", false, ["3", "7", "10", "15", "18"], true],
    "a new subclass starts on the character's class with the fighter's subclass feature levels; every control is transient");
    // 空白儲存：名稱、簡稱、能力名稱、說明只標紅框；摘要寫幾個欄位要修正。
    await editor.locator(".app-dialog__button--primary").click();
    assert.equal(await editor.locator(".user-content-error-summary").textContent(), "有 4 個欄位要修正");
    await editor.locator("#user-sc-name").fill("鏽紋劍士");
    await editor.locator("#user-sc-short-name").fill("鏽紋");
    await editor.locator('input[id^="user-sc-feature-name-"]').fill("鏽紋刻印");
    await editor.locator('textarea[id^="user-sc-feature-text-"]').fill("刻下鏽紋。");
    // (i)：說明能用的名稱；還沒加給予時沒有「給予選的值」，加了抗性玩家選之後才列 {抗性}。
    const tipButton = editor.getByRole("button", { name: "說明可以用的名稱" });
    await tipButton.click();
    const groups = () => editor.locator(".user-name-tips:not([hidden]) .user-name-tips__group-title").allTextContents();
    // 子職多一組所屬職業（{職業等級}，4b）；還沒有等級表時沒有「等級表」那一組。
    assert.deepEqual(await groups(), ["屬性調整值", "屬性值", "熟練／等級／法術", "屬性 DC", "戰士"], "the description (i) lists its name groups");
    await editor.locator(".user-name-tips:not([hidden])").getByRole("button", { name: "插入 {力量DC}" }).click();
    assert.equal(await editor.locator('textarea[id^="user-sc-feature-text-"]').inputValue(), "刻下鏽紋。{力量DC}", "a name inserts at the cursor");
    await page.keyboard.press("Escape");
    assert.equal(await editor.isVisible(), true, "Esc closes the tips but not the editor");
    await editor.locator('select[id^="user-sc-f"][id$="-grant-add"]').selectOption("resistances");
    await editor.locator('input[id^="user-sc-f"][id*="-grant-count-"]').fill("1");
    await tipButton.click();
    assert.deepEqual((await groups()).at(-1), "給予選的值", "after adding a resistance pick the grant names appear");
    await page.keyboard.press("Escape");
    // 跑團提示：勾總覽才出現「分組」。
    const groupLine = editor.locator(".user-content-hint-group").locator("xpath=ancestor::div[contains(concat(' ', @class, ' '), ' user-content-line ')][1]");
    assert.equal(await groupLine.isVisible(), false, "the group select hides until overview or skills is ticked");
    await editor.locator('input[id^="user-sc-feature-hint-panel-"][id$="-overview"]').check();
    assert.equal(await groupLine.isVisible(), true);
    await editor.locator(".user-content-hint-group").selectOption("defense");
    await editor.locator(".app-dialog__button--primary").click();
    await editor.waitFor({ state: "detached" });
    const saved = await page.evaluate(() => UserContent.getSubclasses()[0]);
    assert.deepEqual([saved.class, saved.name, saved.shortName, saved.features[0].level, saved.features[0].hint, saved.features[0].grants.resistances.choose],
      ["fighter", "鏽紋劍士", "鏽紋", 3, { panels: ["overview"], group: "defense" }, 1], "saving writes the subclass to the library");
    // 編輯：職業鎖住；手機是底部抽屜、不橫向捲動。
    await page.setViewportSize({ width: 375, height: 812 });
    await overview.locator(".user-library-item__edit").first().click();
    await editor.waitFor();
    assert.deepEqual(await editor.evaluate(dialog => [dialog.querySelector("#user-sc-class").disabled, dialog.querySelector("h2").textContent,
      document.documentElement.scrollWidth <= window.innerWidth, dialog.querySelector(".app-dialog__surface").getBoundingClientRect().bottom >= window.innerHeight - 2]),
    [true, "編輯自訂子職（戰士）", true, true], "editing locks the class and the phone layout is a bottom sheet without sideways scroll");
    await editor.getByRole("button", { name: "取消" }).click();
    await editor.waitFor({ state: "detached" });
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
  } finally {
    await page.close();
  }
}

// ── 自訂子職的選項清單與子職介紹（規劃第 19 節 4c、21.19）：範例一律用自創名稱 ──
function userSubclassOptionContent() {
  return { version: 1, feats: [], subclasses: [{
    id: "user-sc-rustopt1", class: "fighter", name: "鏽紋劍士", shortName: "鏽紋", featureSeq: 4, tableSeq: 1,
    intro: `把鏽蝕刻進武器的劍士。\n{感知} ${USER_FEAT_XSS}`,
    table: [{ n: 1, label: "戰技數", kind: "number", values: [{ level: 3, value: 2 }, { level: 7, value: 3 }] }],
    features: [
      { n: 1, level: 3, name: "鏽紋刻印", text: "你在武器上刻下一道鏽紋。", summary: "刻在武器上的鏽紋。", hint: { panels: ["overview"] },
        optionSet: { mode: "single", changeOn: "rest", itemSeq: 3, items: [
          { n: 1, name: "灼鏽", text: `命中時 DC {力量DC}。${USER_FEAT_XSS}` },
          { n: 2, name: "寒鏽", text: "你對冷凍傷害有抗性。", grants: { resistances: ["cold"] } },
          { n: 3, name: "雷鏽", text: "你的攀爬速度等於步行速度。", grants: { movement: { climb: "speed" } } }] } },
      { n: 2, level: 3, name: "鏽紋戰技", text: "你學會 {戰技數} 種戰技。",
        optionSet: { mode: "learn", count: { column: 1 }, itemSeq: 4, items: [
          { n: 1, name: "擊退斬", text: "推開 10 呎。" }, { n: 2, name: "絆腿", text: "目標倒地。" },
          { n: 3, name: "裂甲", text: "AC 減 1。", spells: [{ id: "future-5b" }] }, { n: 4, name: "佯攻", text: "優勢。", grants: { advantage: ["運動"] } }] } },
      { n: 3, level: 7, name: "鏽紋誓約", text: "你立下一個誓約。",
        optionSet: { mode: "single", changeOn: "never", itemSeq: 2, items: [{ n: 1, name: "守護之誓", text: "豁免 +1。" }, { n: 2, name: "復仇之誓", text: "優勢。" }] } },
      { n: 4, level: 7, name: "鏽紋冥想", text: "你在冥想中感受鏽的流向。",
        optionSet: { mode: "single", changeOn: "longRest", itemSeq: 2, items: [{ n: 1, name: "靜鏽", text: "專注。" }, { n: 2, name: "流鏽", text: "運動。" }] } }
    ] }] };
}

function userSubclassOptionCharacter(extra = {}) {
  const sc = "user-sc-rustopt1";
  return { class: "fighter", level: "7", race: "human", background: "soldier", str: "16", wis: "14", subclass: sc,
    __userContentPicks: { [`${sc}-f1`]: { options: [`${sc}-f1-o2`] }, [`${sc}-f2`]: { options: [`${sc}-f2-o1`, `${sc}-f2-o4`] }, [`${sc}-f3`]: { options: [`${sc}-f3-o1`] } },
    __userContent: userSubclassOptionContent(), ...extra };
}

// 資料：作品格式（單選組、從清單選 N 項、子職介紹、選項的給予只收固定值、5b 的 spells 原樣保存）；選擇存在 __userContentPicks 的 options（autosave、JSON、分享都帶）；
// 職業頁的勾選框是鏡像、勾了才生效（給予經效果來源）；數量變少與選項被刪時保留並標示；子職介紹是純文字、不做數值填空；總覽卡片只露第一行；PDF 接「選了就固定」的選項。
async function verifyUserSubclassOptions(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  const sc = "user-sc-rustopt1";
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    assert.deepEqual(await page.evaluate(content => {
      const base = content.subclasses[0];
      const accepts = subclass => Boolean(UserContent.normalizeLibrary({ version: 1, subclasses: [subclass] }));
      const set = (index, patch) => ({ ...base, features: base.features.map((item, at) => at === index ? { ...item, optionSet: { ...item.optionSet, ...patch } } : item) });
      const items = count => Array.from({ length: count }, (_, index) => ({ n: index + 1, name: `選項${index + 1}`, text: "說明。" }));
      const normalized = UserContent.normalizeLibrary({ version: 1, subclasses: [base] }).subclasses[0];
      return [accepts(base), normalized.features[1].optionSet.items[2].spells, normalized.intro.split("\n")[0],
        accepts(set(0, { items: items(5), itemSeq: 5 })), accepts(set(0, { count: 1 })), accepts(set(0, { changeOn: "levelUp" })),
        accepts(set(1, { count: 5 })), accepts(set(1, { count: 2 })), accepts(set(1, { changeOn: "rest" })),
        accepts({ ...base, table: [{ ...base.table[0], values: [{ level: 7, value: 2 }] }] }),
        accepts({ ...base, table: [{ ...base.table[0], values: [{ level: 3, value: 2 }, { level: 7, value: 5 }] }] }),
        accepts(set(0, { items: [{ ...base.features[0].optionSet.items[0], grants: { resistances: { choose: 1 } } }, ...base.features[0].optionSet.items.slice(1)] })),
        accepts(set(0, { items: [{ ...base.features[0].optionSet.items[0], text: "長".repeat(501) }, ...base.features[0].optionSet.items.slice(1)] })),
        accepts(set(1, { items: Array.from({ length: 30 }, (_, index) => ({ n: index + 1, name: `選項${index + 1}`, text: "長".repeat(500) })), itemSeq: 30, count: 2 })),
        accepts({ ...base, features: [...base.features, { n: 5, level: 10, name: "", text: "補充。", optionSet: base.features[2].optionSet }], featureSeq: 5 }),
        accepts({ ...base, intro: "長".repeat(301) }), accepts({ ...base, intro: 3 }), accepts(set(0, { items: items(2).map(item => ({ ...item, n: 1 })), itemSeq: 2 }))];
    }, userSubclassOptionContent()),
    [true, [{ id: "future-5b" }], "把鏽蝕刻進武器的劍士。", false, false, false, false, true, false, false, false, false, false, false, false, false, false, false],
    "option lists follow the format: single 2-4 without count, learn with a count or a table column that has a value at the feature level and fits the list, fixed grants only, 500/6000 characters, no list on a supplement, a 300-character intro");
    assert.deepEqual(await page.evaluate(() => [
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustopt1-f1": { options: ["user-sc-rustopt1-f1-o2"] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustopt1-f1": { options: ["user-sc-rustopt1-f2-o2"] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustopt1-f1": { options: ["user-sc-rustopt1-f1-o2", "user-sc-rustopt1-f1-o2"] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustopt1-f1": { options: [""] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustopt1-f1": { options: ["user-sc-rustopt1-f1-o0"] } } }),
      UserContent.isValidPickState({ __userContentPicks: { "user-sc-rustopt1-f1": { options: ["user-sc-rustopt1-f1-o9"] } } })]),
    [true, false, false, false, false, true], "option picks must be option IDs of that feature; options that are gone are kept");

    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, userSubclassOptionCharacter());
    const sheet = () => page.evaluate(sc => ({
      intro: Array.from(document.querySelectorAll(`#classFeatures section[data-user-subclass-intro="${sc}"] p`), p => p.textContent),
      introStyle: (() => { const p = document.querySelector(`#classFeatures section[data-user-subclass-intro="${sc}"] p`); return p ? getComputedStyle(p).fontStyle : ""; })(),
      xss: Boolean(document.querySelector(`#classFeatures section[data-subclass="${sc}"] img`)) || Boolean(window.__userFeatXss),
      leads: Array.from(document.querySelectorAll(`#classFeatures section[data-subclass="${sc}"] .user-subclass-options__lead`), lead => lead.textContent),
      boxes: Array.from(document.querySelectorAll(`#classFeatures section[data-subclass="${sc}"] input[data-user-option]`), input => [input.id.replace(`${sc}-`, ""), input.checked, input.disabled, input.dataset.stateTransient]),
      tags: Array.from(document.querySelectorAll(`#classFeatures .user-subclass-option__tag, #classFeatures .user-subclass-options__warning`), node => node.textContent),
      missing: Array.from(document.querySelectorAll("#classFeatures .user-subclass-option--missing"), node => node.textContent.trim()),
      first: document.querySelector(`#classFeatures section[data-feature-id="${sc}-f1"]`).textContent,
      sources: getActiveEffectSources().filter(entry => entry.source.kind === "subclass").map(entry => [entry.source.id.replace(`${sc}-`, ""), formatEffectSourceLabel(entry.source), entry.effects]),
      issues: UserContent.getSubclassPickIssues().map(issue => issue.message),
      reminders: getClassFeatureChoiceIssues().map(issue => issue.message),
      saved: collectStateObject().__userContentPicks
    }), sc);
    const first = await sheet();
    assert.deepEqual([first.intro, first.introStyle, first.xss], [["把鏽蝕刻進武器的劍士。", `{感知} ${USER_FEAT_XSS}`], "italic", false],
      "the intro sits above the first feature as italic plain text: no number filling, no HTML");
    assert.deepEqual(first.leads, ["選 1 項・短休或長休後可以換", "選 3 項（已選 2／3）・升級時可以換", "選 1 項・選了就固定", "選 1 項・長休後可以換"], "each list says how many and when it changes");
    assert.deepEqual(first.boxes, [["f1-o1", false, false, "true"], ["f1-o2", true, false, "true"], ["f1-o3", false, false, "true"],
      ["f2-o1", true, false, "true"], ["f2-o2", false, false, "true"], ["f2-o3", false, false, "true"], ["f2-o4", true, false, "true"],
      ["f3-o1", true, false, "true"], ["f3-o2", false, false, "true"], ["f4-o1", false, false, "true"], ["f4-o2", false, false, "true"]], "the checkboxes mirror __userContentPicks");
    assert(first.first.includes("DC 8＋熟練加值＋力量調整值") && first.first.includes("給予：傷害抗性：冷凍"), `option text describes names and shows the grant line: ${first.first}`);
    assert.deepEqual(first.sources, [["f1-o2", "鏽紋刻印・寒鏽（子職）", { resistances: ["cold"] }], ["f2-o4", "鏽紋戰技・佯攻（子職）", { advantage: ["運動"] }]],
      "only chosen options grant their effects, labelled with the feature and option names");
    assert.deepEqual(first.issues, ["鏽紋戰技（鏽紋子職）：選項尚未選完（2/3）。", "鏽紋冥想（鏽紋子職）：選項尚未選擇。"], "missing picks are reminded");
    assert(first.issues.every(message => first.reminders.includes(message)), `subclass pick issues join the sheet reminder list: ${first.reminders.join(" / ")}`);
    // 勾選：單選組只留一個；從清單選 N 項勾滿時其他停用；存回結構化欄位。
    const click = id => page.evaluate(id => { const input = document.getElementById(id); input.checked = !input.checked; input.dispatchEvent(new Event("change")); }, `${sc}-${id}`);
    await click("f1-o3");
    await click("f2-o2");
    const second = await sheet();
    assert.deepEqual([second.saved[`${sc}-f1`], second.saved[`${sc}-f2`], second.boxes.find(box => box[0] === "f2-o3")[2], second.sources.map(source => source[0])],
      [{ options: [`${sc}-f1-o3`] }, { options: [`${sc}-f2-o1`, `${sc}-f2-o4`, `${sc}-f2-o2`] }, true, ["f1-o3", "f2-o4"]],
      "a single pick replaces the old one; a full list disables the rest; the saved field follows the check order");
    // 等級降到 3：戰技數 2，存檔的 3 個都留著，最後勾的標「超過數量・不生效」；7 級的能力不在畫面上但選擇還在。
    await page.evaluate(() => { document.getElementById("level").value = "3"; document.getElementById("level").dispatchEvent(new Event("change")); });
    const lower = await sheet();
    assert.deepEqual([lower.tags, lower.issues, lower.saved[`${sc}-f3`]], [["超過數量・不生效", "選了 3 項、現在只能 2 項：最後勾的「絆腿」不生效，請取消 1 項。"],
      ["鏽紋戰技（鏽紋子職）：選了 3 項、只能 2 項，請取消 1 項。"], { options: [`${sc}-f3-o1`] }], "fewer slots keep every pick and mark the extra one");
    await page.evaluate(() => { document.getElementById("level").value = "7"; document.getElementById("level").dispatchEvent(new Event("change")); saveAllFields(); });
    // autosave、JSON、分享都帶 options。
    await page.reload();
    await page.waitForFunction(() => document.getElementById("class").value === "fighter" && window.UserContent?.getState());
    assert.deepEqual((await sheet()).saved, { [`${sc}-f1`]: { options: [`${sc}-f1-o3`] }, [`${sc}-f2`]: { options: [`${sc}-f2-o1`, `${sc}-f2-o4`, `${sc}-f2-o2`] }, [`${sc}-f3`]: { options: [`${sc}-f3-o1`] } },
      "the autosave restores the option picks");
    assert.deepEqual(await page.evaluate(sc => { const json = JSON.parse(collectJsonExportText().text); const share = collectShareState();
      return [json.__userContentPicks[`${sc}-f1`], share.__userContentPicks[`${sc}-f2`], share.__userContent.subclasses[0].intro.startsWith("把鏽蝕"), share.__userContent.subclasses[0].features[0].optionSet.items.length]; }, sc),
    [{ options: [`${sc}-f1-o3`] }, { options: [`${sc}-f2-o1`, `${sc}-f2-o4`, `${sc}-f2-o2`] }, true, 3], "JSON and share carry the picks, the intro and the option lists");
    // PDF：只有「選了就固定」的單選組接在標題後。
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    assert.deepEqual(await page.evaluate(() => { const payload = buildPdfFieldPayload(collectStateObject()); const text = `${payload.classFeatures1}${payload.classFeatures2}`.replace(/\n/gu, "");
      return [text.includes("等級 7：鏽紋誓約（鏽紋）／守護之誓"), text.includes("鏽紋刻印（鏽紋）／")]; }), [true, false], "the PDF appends only the fixed single choice");
    // 作品改了：刪掉選的選項、整份清單拿掉——選擇照樣存著，職業頁標「找不到的選項」並提醒；改勾別的就換掉。
    await page.evaluate(content => {
      const base = content.subclasses[0];
      const features = base.features.map(item => item.n === 1 ? { ...item, optionSet: { ...item.optionSet, items: item.optionSet.items.filter(option => option.n !== 3) } }
        : item.n === 3 ? (({ optionSet, ...rest }) => rest)(item) : item);
      // 像從 JSON 檔換掉內容庫後重新套用角色（編輯視窗存檔時由 refreshSubclassSheet 重畫）。
      UserContent.replaceLibrary({ ...content, subclasses: [{ ...base, features }] });
      applyStateObject(collectStateObject());
    }, userSubclassOptionContent());
    const changed = await sheet();
    assert.deepEqual([changed.missing.length, changed.missing[0], changed.issues.filter(message => message.includes("已不在清單")), changed.saved[`${sc}-f1`], changed.saved[`${sc}-f3`]],
      [2, "找不到的選項（已刪除）：這個選項已從子職刪除，不生效；改選其他選項，或取消勾選。",
        ["鏽紋刻印（鏽紋子職）：選的選項已不在清單，請重選。", "鏽紋誓約（鏽紋子職）：選的選項已不在清單，請重選。"], { options: [`${sc}-f1-o3`] }, { options: [`${sc}-f3-o1`] }],
      "picks of deleted options stay saved and are marked");
    await click("f1-o1");
    assert.deepEqual((await sheet()).saved[`${sc}-f1`], { options: [`${sc}-f1-o1`] }, "picking another option replaces the missing one");
    // 總覽卡片：介紹只露第一行。
    await page.evaluate(() => { void UserContent.openLibraryOverview(); });
    const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
    await overview.waitFor();
    assert.deepEqual(await overview.locator(`[data-subclass-id="${sc}"] .user-library-item__intro`).evaluate(node => [node.textContent, getComputedStyle(node).textOverflow, getComputedStyle(node).whiteSpace]),
      ["把鏽蝕刻進武器的劍士。", "ellipsis", "nowrap"], "the overview card shows the first intro line with an ellipsis");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
  } finally {
    await page.close();
  }
}

// 分享：職業頁看得到子職介紹與選項，選項的勾選框由分享模式的共用鎖用 inert 鎖住（不用 disabled）。
async function verifyUserSubclassOptionsShare(browser, url) {
  const { context, page } = await newUiContext(browser, { viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.TabletopMode && window.Spellbook);
    const hash = await page.evaluate(state => { applyCharacterWithLibrary(state); return encodeStateToHash(collectShareState()); }, userSubclassOptionCharacter());
    await page.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: [] }));
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.locator("#legal-ack-btn").click();
    assert.deepEqual(await page.evaluate(() => {
      const box = document.getElementById("user-sc-rustopt1-f1-o2");
      return [document.querySelector('#classFeatures section[data-user-subclass-intro="user-sc-rustopt1"] p')?.textContent, box?.checked, box?.disabled,
        Boolean(box?.inert || box?.closest("[inert]")), collectStateObject().__userContentPicks["user-sc-rustopt1-f2"]];
    }), ["把鏽蝕刻進武器的劍士。", true, false, true, { options: ["user-sc-rustopt1-f2-o1", "user-sc-rustopt1-f2-o4"] }],
    "the share page shows the intro and the chosen options, locked with inert");
  } finally {
    await context.close();
  }
}

// ── 給予法術（規劃第 19 節 5b、21.27）：自訂專長、自訂子職能力、自訂種族特質共用；範例一律用自創名稱 ──
function userGrantedSpellContent() {
  return { version: 1,
    feats: [{ id: "user-feat-grants01", name: "林語者", type: "general", repeatable: true, effects: [{ name: "林中低語", text: "你學會迷蹤步與一個一環法術。" }],
      spellSeq: 3, spells: [{ n: 1, spell: "misty-step", use: "longRest" }, { n: 3, pick: { ring: 1, classes: ["druid", "wizard"], schools: ["enchantment", "divination"] }, use: "proficiency" }],
      spellAbility: { kind: "choose", from: ["int", "wis", "cha"] } }],
    subclasses: [{ id: "user-sc-grants01", class: "ranger", name: "林語獵人", shortName: "林語", featureSeq: 1,
      features: [{ n: 1, level: 3, name: "林語法術", text: "你總是準備這些法術。", spellSeq: 2,
        spells: [{ n: 1, spell: "speak-with-animals", use: "prepared" }, { n: 2, level: 5, spell: "custom-spell-whisper01", use: "atWill" }] }] }],
    races: [{ id: "user-race-grants01", name: "林語族", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
      traits: [{ n: 1, level: 1, name: "林語天賦", text: "你會一個德魯伊戲法。", spellSeq: 1, spells: [{ n: 1, pick: { ring: 0, classes: ["druid"] }, use: "prepared" }],
        spellAbility: { kind: "fixed", ability: "int" } }] }],
    spells: [{ spellId: "custom-spell-whisper01", nameZh: "林間私語", level: 1, school: "預言", castingTime: "action", castingTimeText: "", ritual: false,
      rangeType: "self", rangeFeet: 10, rangeText: "", verbal: true, somatic: false, material: false, materials: "", duration: "instant", durationText: "",
      concentration: false, description: "和樹說話。", classes: ["druid"] }] };
}

function userGrantedSpellCharacter(extra = {}) {
  return { class: "ranger", level: "5", subclass: "user-sc-grants01", race: "user-race-grants01", background: "sage", str: "10", dex: "16", con: "14", int: "16", wis: "12", cha: "16",
    "spellcasting-ability": "wis", "derived-feat-ranger-level-4": "user-feat-grants01", __userContent: userGrantedSpellContent(), ...extra };
}

// 資料：格式檢查；角色卡的法術清單（來源識別碼、施放方式、免費次數、施法屬性）、玩家選（專長列下拉、__userContentPicks）、缺項提醒、說明的一行、
// 「有施法來源」；autosave、JSON、分享都帶玩家選，分享帶上作品指定的自創法術。
async function verifyUserGrantedSpells(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    assert.deepEqual(await page.evaluate(content => {
      const accepts = patch => Boolean(UserContent.normalizeLibrary({ ...content, ...patch }));
      const feat = content.feats[0];
      const withFeat = change => ({ feats: [{ ...feat, ...change }] });
      const subclass = content.subclasses[0];
      const withFeature = change => ({ subclasses: [{ ...subclass, features: [{ ...subclass.features[0], ...change }] }] });
      return [accepts({}),
        accepts(withFeat({ spellSeq: 2 })),
        accepts(withFeat({ spells: [{ n: 1, spell: "misty-step", pick: { ring: 1 }, use: "prepared" }] })),
        accepts(withFeat({ spells: [{ n: 1, pick: { ring: 0, ritual: true }, use: "prepared" }] })),
        accepts(withFeat({ spells: [{ n: 1, spell: "misty-step", use: "shortRest" }] })),
        accepts(withFeat({ spellSeq: 5, spells: [1, 2, 3, 4, 5].map(n => ({ n, spell: "misty-step", use: "prepared" })) })),
        accepts(withFeat({ spellAbility: { kind: "choose", from: ["cha"] } })),
        accepts(withFeature({ spells: [{ n: 1, level: 2, spell: "misty-step", use: "prepared" }] })),
        accepts({ subclasses: [{ ...subclass, featureSeq: 2, features: [...subclass.features, { n: 2, level: 3, name: "", text: "補充。", spellSeq: 1, spells: [{ n: 1, spell: "misty-step", use: "prepared" }] }] }] }),
        accepts(withFeat({ spells: [{ n: 1, pick: { ring: 1, schools: ["necromancy", "necromancy"] }, use: "prepared" }] })),
        UserContent.isValidPickState({ __userContentPicks: { "user-race-grants01-t1": { spell1: ["druidcraft"], spellAbility: ["int"] } } }),
        UserContent.isValidPickState({ __userContentPicks: { "user-race-grants01-t1": { spell1: ["druidcraft", "guidance"] } } }),
        UserContent.isValidPickState({ __userContentPicks: { "user-race-grants01-t1": { spell0: ["druidcraft"] } } }),
        UserContent.isValidPickState({ "derived-feat-ranger-level-4-user-pick-spell3-1": "charm-person" }),
        UserContent.isValidPickState({ "derived-feat-ranger-level-4-user-pick-spell3-2": "charm-person" })];
    }, userGrantedSpellContent()),
    [true, false, false, false, false, false, false, false, false, false, true, false, false, true, false],
    "granted spells: n within spellSeq, a fixed spell or a pick, no ritual cantrips, four uses, at most 4 per feat, 2+ abilities to choose, row levels from the feature level, none on supplements; one pick slot each");

    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, userGrantedSpellCharacter());
    const sheet = () => page.evaluate(() => ({
      entries: SpellManagement.getEntries().filter(entry => entry.spellSource === "granted")
        .map(entry => [entry.spellId, entry.sourceKey, entry.sourceTag, entry.sourceLabel, entry.castMode, entry.freeUses, entry.castAbility || ""])
        .sort((a, b) => a[1].localeCompare(b[1])),
      controls: Array.from(document.querySelectorAll("#feats-area [data-user-feat-controls] select"), select => [select.id, select.options.length, select.value]),
      reminders: getClassFeatureChoiceIssues().map(issue => issue.message).filter(message => /林語/u.test(message)),
      featLine: Array.from(document.getElementById("derived-feat-ranger-level-4").closest(".form-row").querySelectorAll(".feat-desc-grants"), line => line.textContent),
      subclassLine: Array.from(document.querySelectorAll('#classFeatures section[data-feature-id="user-sc-grants01-f1"] .user-grant-line'), line => line.textContent),
      canCast: hasSpellcastingCapability(),
      saved: collectStateObject().__userContentPicks || {}
    }));
    const first = await sheet();
    assert.deepEqual(first.entries, [
      ["misty-step", "user-feat-grants01-s1", "專長", "來源：林語者（專長）", "free-or-slot", 1, ""],
      ["speak-with-animals", "user-sc-grants01-f1-s1", "子職", "來源：林語法術（林語獵人）", "slot", "", ""],
      ["custom-spell-whisper01", "user-sc-grants01-f1-s2", "子職", "來源：林語法術（林語獵人）", "at-will", "", ""]],
    "fixed spells join the spell list with their source key, tag and cast mode; picks wait for the player");
    assert.deepEqual(first.controls, [["derived-feat-ranger-level-4-user-pick-spellAbility-1", 4, ""], ["derived-feat-ranger-level-4-user-pick-spell3-1", 11, ""]],
      "the feat row has an ability pick and a spell pick filtered by ring, class list and school (the custom spell included)");
    assert.deepEqual(first.reminders, ["４級專長的林語者：施法屬性尚未選擇。", "４級專長的林語者：一環法術尚未選擇。", "林語天賦（林語族）：戲法尚未選擇。"],
      "unpicked abilities and spells are reminded");
    assert.deepEqual(first.featLine, ["給予法術：迷蹤步（每長休免費 1 次，也能用法術位）；一環法術 1 個（德魯伊、法師法表；預言、惑控；每長休免費熟練加值次，也能用法術位）。施法屬性：智力、感知、魅力選一"],
      "the feat box has a granted-spells line");
    assert.deepEqual(first.subclassLine, ["子職法術：動物交談（始終準備）；林間私語（5 級起；隨意施放）"], "the class page has a subclass-spells line");
    // 選了：專長列兩個下拉、種族特質的戲法（__userContentPicks）。
    await page.evaluate(state => applyCharacterWithLibrary(state), userGrantedSpellCharacter({
      "derived-feat-ranger-level-4-user-pick-spellAbility-1": "cha", "derived-feat-ranger-level-4-user-pick-spell3-1": "charm-person",
      __userContentPicks: { "user-race-grants01-t1": { spell1: ["druidcraft"] } } }));
    const second = await sheet();
    assert.deepEqual(second.entries.map(entry => [entry[0], entry[1], entry[4], entry[5], entry[6]]), [
      ["misty-step", "user-feat-grants01-s1", "free-or-slot", 1, "cha"],
      ["charm-person", "user-feat-grants01-s3", "free-or-slot", "proficiency", "cha"],
      ["druidcraft", "user-race-grants01-t1-s1", "cantrip", "", "int"],
      ["speak-with-animals", "user-sc-grants01-f1-s1", "slot", "", ""],
      ["custom-spell-whisper01", "user-sc-grants01-f1-s2", "at-will", "", ""]],
    "picked spells join with the picked or fixed casting ability; proficiency-bonus free uses");
    assert.deepEqual(second.reminders, [], "nothing left to pick");
    // 等級 4：5 級起的那一列不給；分享仍帶上那個指定的自創法術（作品裡的值）。
    await page.evaluate(() => { document.getElementById("level").value = "4"; document.getElementById("level").dispatchEvent(new Event("change")); saveAllFields(); });
    const lower = await sheet();
    assert.deepEqual(lower.entries.map(entry => entry[0]), ["misty-step", "charm-person", "druidcraft", "speak-with-animals"], "a row with a higher level waits for that level");
    assert.deepEqual(await page.evaluate(() => { const share = collectShareState(); const json = JSON.parse(collectJsonExportText().text);
      return [share.__userContent.spells.map(spell => spell.spellId), share.__userContentPicks, share["derived-feat-ranger-level-4-user-pick-spell3-1"],
        json.__userContentPicks, json["derived-feat-ranger-level-4-user-pick-spellAbility-1"]]; }),
    [["custom-spell-whisper01"], { "user-race-grants01-t1": { spell1: ["druidcraft"] } }, "charm-person", { "user-race-grants01-t1": { spell1: ["druidcraft"] } }, "cha"],
    "share carries the picks and the custom spell a used work names; JSON carries the picks");
    await page.reload();
    await page.waitForFunction(() => document.getElementById("class").value === "ranger" && window.UserContent?.getState());
    const restored = await sheet();
    assert.deepEqual([restored.entries.map(entry => [entry[0], entry[6]]), restored.saved], [[["misty-step", "cha"], ["charm-person", "cha"], ["druidcraft", "int"], ["speak-with-animals", ""]],
      { "user-race-grants01-t1": { spell1: ["druidcraft"] } }], "the autosave restores both kinds of picks");
    // 「有施法來源」：戰士只有這個專長也算（法術頁的施法屬性出現、須具施法能力的專長可選）。
    assert.deepEqual(await page.evaluate(content => {
      applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "soldier", "feat-choice-fighter-level-4": "", __userContent: content });
      const before = hasSpellcastingCapability();
      applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "soldier", "feat-choice-fighter-level-4": "user-feat-grants01", __userContent: content });
      return [before, hasSpellcastingCapability()];
    }, userGrantedSpellContent()), [false, true], "a feat with granted spells is a spellcasting source");
    // 作品刪掉玩家選的那一列：值留在存檔，沒有下拉、不給、不提醒；選的法術不在清單時標示並提醒。
    assert.deepEqual(await page.evaluate(content => {
      const feat = { ...content.feats[0], spells: [content.feats[0].spells[0], { n: 3, pick: { ring: 1, classes: ["cleric"] }, use: "prepared" }] };
      applyCharacterWithLibrary({ class: "ranger", level: "5", race: "human", background: "sage", "derived-feat-ranger-level-4": "user-feat-grants01",
        "derived-feat-ranger-level-4-user-pick-spellAbility-1": "cha", "derived-feat-ranger-level-4-user-pick-spell3-1": "charm-person", __userContent: { ...content, feats: [feat] } });
      const select = document.getElementById("derived-feat-ranger-level-4-user-pick-spell3-1");
      return [select.selectedOptions[0].textContent, SpellManagement.getEntries().filter(entry => entry.spellSource === "granted").map(entry => entry.spellId),
        getClassFeatureChoiceIssues().map(issue => issue.message).filter(message => /林語者/u.test(message)), collectStateObject()["derived-feat-ranger-level-4-user-pick-spell3-1"]];
    }, userGrantedSpellContent()), ["人型魅惑術（已不在清單）", ["misty-step"], ["４級專長的林語者：選的一環法術「人型魅惑術」已不在清單，請重選。"], "charm-person"],
    "a pick outside the list is kept, marked, not granted and reminded");
  } finally {
    await page.close();
  }
  console.log("Granted spells: format, spell list entries, feat-row and content picks, reminders, description lines, spellcasting source, autosave/JSON/share passed.");
}

// 編輯視窗：子職介紹（300 字、不顯示 (i)）；選項清單的單選組與從清單選 N 項（計數、數量照等級表的檢查、選項的給予沒有玩家選），存回內容庫。
async function verifyUserSubclassOptionEditor(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(content => { applyCharacterWithLibrary({ class: "fighter", level: "7", race: "human", background: "soldier", subclass: "user-sc-rustres1", __userContent: content }); },
      userSubclassResourceContent());
    await page.evaluate(() => { void UserContent.openSubclassEditor("user-sc-rustres1"); });
    const editor = page.locator('.app-dialog[data-variant="user-subclass-editor"]');
    await editor.waitFor();
    const introField = editor.locator("#user-sc-intro").locator("xpath=ancestor::div[contains(concat(' ', @class, ' '), ' user-content-field ')][1]");
    assert.deepEqual(await introField.evaluate(field => [field.querySelector("label").textContent, field.querySelector(".user-content-counter").textContent,
      field.querySelector(".user-content-note").textContent, Boolean(field.querySelector(".user-name-tip-button"))]),
    ["子職介紹（選填）", "0／300", "顯示在職業頁這個子職最前面，總覽只顯示第一行。可以換行，不算進 4000 字；{感知} 這類名稱不會換成數字。", false],
    "the intro field has its own counter and no name tips");
    await editor.locator("#user-sc-intro").fill("鏽與鐵的劍士。\n第二行。");
    const firstFeature = editor.locator(".user-subclass-feature").nth(0);
    await firstFeature.evaluate(details => { details.open = true; });
    await firstFeature.getByRole("button", { name: "＋ 加上選項清單（單選組或從清單選 N 項）" }).click();
    const set = firstFeature.locator(".user-subclass-optionset");
    const counts = () => set.locator(".user-content-section__head .user-content-counter").textContent();
    assert.deepEqual([await counts(), await set.locator('select[id^="user-sc-optionset-change-"]').inputValue(), await set.locator(".user-subclass-optionset__kind + .user-content-line").isVisible()],
      ["2／4 項・共 0／6000 字", "rest", true], "a new list starts as a single choice with two empty options");
    // 選項的給予只有固定：抗性沒有「玩家選」那一行，也沒有「顯示給予那一行」的開關。
    const items = set.locator(".user-subclass-option-item");
    await items.nth(0).locator('input[id^="user-sc-option-name-"]').fill("灼鏽");
    await items.nth(0).locator('textarea[id^="user-sc-option-text-"]').fill("命中時 +1d6 火焰（{力量}）。");
    await items.nth(1).locator('input[id^="user-sc-option-name-"]').fill("寒鏽");
    await items.nth(1).locator('textarea[id^="user-sc-option-text-"]').fill("冷凍抗性。");
    await items.nth(1).getByRole("button", { name: "＋ 給予（選填）" }).click();
    await items.nth(1).locator('select[id$="-grant-add"]').selectOption("resistances");
    assert.deepEqual(await items.nth(1).evaluate(item => [Array.from(item.querySelectorAll(".user-content-line"), line => line.hidden ? "" : line.querySelector(".user-content-line__label").textContent).filter(Boolean),
      item.querySelector('[id$="-show-grant-line"]').closest(".user-content-choice-row").hidden, item.querySelector('[data-grant-note="base"]').textContent]),
    [["固定"], true, "選了這個選項、而且達到能力等級才生效。只能給固定的值（不能再讓玩家選）。"], "option grants only offer fixed values");
    await items.nth(1).locator('input[id*="-grant-resistances-fixed-"][value="cold"]').check();
    assert.equal(await counts(), "2／4 項・共 23／6000 字", "the counter adds up the option text of the whole subclass");
    // 改成從清單選 N 項、數量照等級表：等級表的數字欄最大 3、選項只有 2 個時擋下。
    await set.locator('input[value="learn"]').check();
    await set.locator('select[id^="user-sc-optionset-count-kind-"]').selectOption("table");
    assert.deepEqual([await counts(), await set.locator(".user-subclass-optionset__levels").textContent(), await set.evaluate(box => box.querySelector(":scope > p.user-content-note").textContent)],
      ["2／30 項・共 23／6000 字", "3 級 2 項、10 級 3 項", "角色在職業頁勾選。數量變多時會提醒補選；升級時可以換掉一項。"], "learn mode counts against 30 and lists the table values");
    await editor.locator(".app-dialog__button--primary").click();
    assert.equal(await set.locator('select[id^="user-sc-optionset-column-"]').evaluate(select => document.getElementById(select.getAttribute("aria-describedby")).textContent),
      "「鏽紋次數」最多是 3，選項只有 2 個。", "a table column larger than the list is refused");
    await set.getByRole("button", { name: "＋ 新增選項" }).click();
    await items.nth(2).locator('input[id^="user-sc-option-name-"]').fill("雷鏽");
    await items.nth(2).locator('textarea[id^="user-sc-option-text-"]').fill("速度 +10 呎。");
    await editor.locator(".app-dialog__button--primary").click();
    await editor.waitFor({ state: "detached" });
    const saved = await page.evaluate(() => UserContent.getSubclass("user-sc-rustres1"));
    assert.deepEqual([saved.intro, saved.features[0].optionSet], ["鏽與鐵的劍士。\n第二行。", { mode: "learn", count: { column: 1 }, itemSeq: 3, items: [
      { n: 1, name: "灼鏽", text: "命中時 +1d6 火焰（{力量}）。" }, { n: 2, name: "寒鏽", text: "冷凍抗性。", grants: { resistances: ["cold"] } }, { n: 3, name: "雷鏽", text: "速度 +10 呎。" }] }],
    "the editor saves the intro and the option list");
  } finally {
    await page.close();
  }
}

// ── 自訂魔能祈喚、超魔法（規劃第 19 節 4d、21.20）：範例一律用自創名稱 ──
function userClassOptionContent() {
  return { version: 1, feats: [], classOptions: [
    { id: "user-co-rustgaze", kind: "invocation", name: "鏽紋凝視", text: `雙眼浮現鏽紋，傷害 +{魅力}。${USER_FEAT_XSS}`, prereq: { level: 5 },
      grants: { darkvision: 60, resistances: ["acid"] }, spell: { id: "detect-magic", use: "at-will" },
      actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "鏽痕標記", dice: "1d6+{魅力}" }] },
    { id: "user-co-rustlock", kind: "invocation", name: "鏽鎖之契", text: "契約武器纏上鏽鏈。", prereq: { level: 7, invocation: "刃之魔契" } },
    { id: "user-co-rustlink", kind: "invocation", name: "鏽痕連鎖", text: "鏽痕會傳到下一個目標。", prereq: { invocation: "user-co-rustgaze" } },
    { id: "user-co-rustcorr", kind: "metamagic", name: "鏽蝕法術", text: "目標 AC 減 1。", cost: 2, dice: "1d4" }
  ] };
}

// 資料：作品格式與上限（40 個、種類專屬欄位、只收固定給予、先決條件、給予法術、消耗 1～5）；勾選存在 __userClassOptions（autosave、JSON、分享都帶，
// 分享只帶用到的作品與先決條件指到的）；職業頁的卡片是鏡像（data-state-transient）、接在內建後面、和內建一起算上限；等級不夠不能勾、需要的祈喚沒勾可以先勾（不生效）；
// 找不到的作品保留並提醒；數量變少時最後勾的標「超過數量」；「從 JSON 檔加入」和內建同名時加編號；刪除作品清掉目前角色的勾選；PDF 印名稱。
// 內建魔能祈喚（4d-1，規劃 21.21）：先決條件和自訂祈喚一致（等級不夠不能勾、先決祈喚沒勾可以先勾（2026-11-28 修訂）；勾著但不符的保留並標示、不生效、不算數量，
// 連鎖照算，autosave 讀回照樣保留），內容檔的給予接進效果來源（魔鬼視界黑暗視覺、魔能意志專注優勢、深海饋贈游泳）與跑團提示。
async function verifyBuiltinInvocationPrereqs(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => typeof eldritchInvocations !== "undefined" && eldritchInvocations.length === 28 && window.TabletopMode);
    await page.selectOption("#class", "warlock");
    await page.selectOption("#level", "5");
    await page.selectOption("#race", "human");
    const modal = page.locator("#character-features-modal");
    const openInvocations = async () => {
      await page.locator('button[data-character-features-tab="class"]').click();
      await modal.getByRole("tab", { name: "魔祈", exact: true }).click();
    };
    const pick = id => modal.locator(`input[data-invocation-id="${id}"]`).first();
    const status = id => page.evaluate(invocationId => {
      const input = document.querySelector(`#eldritch-invocations-output input[data-invocation-id="${invocationId}"]`);
      const card = input.closest("article");
      return { checked: input.checked, disabled: input.disabled, tag: card.querySelector("[data-invocation-status]")?.textContent || "",
        unavailable: card.classList.contains("is-unavailable"), effective: hasWarlockInvocation(invocationId) };
    }, id);
    const count = () => page.locator("#invocation-choice-count").textContent();
    await openInvocations();
    assert.deepEqual(await status("warlock-eldritch-smite"), { checked: false, disabled: false, tag: "", unavailable: false, effective: false },
      "an invocation needing Pact of the Blade can be picked before it");
    assert.deepEqual(await status("warlock-devouring-blade"), { checked: false, disabled: true, tag: "", unavailable: true, effective: false },
      "an invocation above the warlock level still cannot be picked");
    await pick("warlock-eldritch-smite").check();
    assert.deepEqual(await status("warlock-eldritch-smite"), { checked: true, disabled: false, tag: "先決條件不符・不生效", unavailable: false, effective: false },
      "picked before Pact of the Blade it is marked and not in effect");
    assert.match(await count(), /已選 0／5/, "an invocation picked before its prerequisite does not count");
    await pick("warlock-pact-of-the-blade").check();
    assert.deepEqual(await status("warlock-eldritch-smite"), { checked: true, disabled: false, tag: "", unavailable: false, effective: true },
      "picking Pact of the Blade afterwards puts Eldritch Smite in effect");
    for (const id of ["warlock-devils-sight", "warlock-eldritch-mind", "warlock-gift-of-the-depths"]) await pick(id).check();
    assert.match(await count(), /已選 5／5/);
    await pick("warlock-pact-of-the-blade").uncheck();
    assert.deepEqual(await status("warlock-eldritch-smite"), { checked: true, disabled: false, tag: "先決條件不符・不生效", unavailable: false, effective: false },
      "a picked invocation whose prerequisite is lost stays checked, marked and ineffective");
    assert.deepEqual(await status("warlock-thirsting-blade"), { checked: false, disabled: false, tag: "", unavailable: false, effective: false });
    assert.match(await count(), /已選 3／5/, "an ineffective invocation does not count toward the limit");
    assert.equal(await modal.locator("#warlock-invocation-summary").textContent().then(text => text.includes("魔能斬擊")), false,
      "the picked summary lists only effective invocations");
    await pick("warlock-eldritch-smite").uncheck();
    assert.deepEqual(await status("warlock-eldritch-smite"), { checked: false, disabled: false, tag: "", unavailable: false, effective: false },
      "unchecking an ineffective invocation removes it");
    // 連鎖：取消饑渴魔刃 → 饕餮魔刃不生效。
    await page.keyboard.press("Escape");
    await page.selectOption("#level", "12");
    await openInvocations();
    for (const id of ["warlock-pact-of-the-blade", "warlock-thirsting-blade", "warlock-devouring-blade"]) await pick(id).check();
    await pick("warlock-pact-of-the-blade").uncheck();
    assert.deepEqual([await status("warlock-thirsting-blade"), await status("warlock-devouring-blade")].map(item => [item.checked, item.tag, item.effective]),
      [[true, "先決條件不符・不生效", false], [true, "先決條件不符・不生效", false]], "losing a prerequisite chains to invocations that depend on it");
    for (const id of ["warlock-thirsting-blade", "warlock-devouring-blade"]) await pick(id).uncheck();
    await pick("warlock-gaze-of-two-minds").check();
    await page.keyboard.press("Escape");
    // 降級：等級不夠的祈喚保留並標示（以前會自動取消），autosave 讀回照樣保留。
    await page.selectOption("#level", "4");
    assert.deepEqual(await status("warlock-gaze-of-two-minds"), { checked: true, disabled: false, tag: "先決條件不符・不生效", unavailable: false, effective: false },
      "lowering the level keeps a higher-level invocation checked but ineffective");
    assert.deepEqual(await page.evaluate(() => getActiveEffectSources().filter(entry => entry.source.kind === "invocation").map(entry => [entry.source.label, entry.source.builtin, entry.effects])),
      [["魔能意志", true, { advantage: ["專注"] }], ["魔鬼視界", true, { darkvision: 120 }]], "only effective built-in invocations give their grants");
    // PDF 不印不生效的祈喚：見 --pdf-only 的職業特性欄案例（PDF 程式延遲載入，這裡不載）。
    await page.evaluate(() => saveAllFields());
    await page.reload();
    await page.waitForFunction(() => typeof eldritchInvocations !== "undefined" && eldritchInvocations.length === 28 && window.TabletopMode);
    assert.deepEqual(await status("warlock-gaze-of-two-minds"), { checked: true, disabled: false, tag: "先決條件不符・不生效", unavailable: false, effective: false },
      "autosave keeps the ineffective pick");
    assert.equal(await page.evaluate(() => collectStateObject()["eldritch-invocation-17-1"]), true, "Gift of the Depths stays saved at level 4");
    // 跑團：魔鬼視界黑暗視覺（來源文字同以前）、魔能意志的專注優勢、深海饋贈的游泳與提示（5 級才生效）。
    await page.selectOption("#level", "5");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    const panelText = () => page.evaluate(() => document.getElementById("tabletop-mode-panel")?.innerText || document.body.innerText);
    await page.waitForFunction(() => document.body.innerText.includes("維持專注的體質豁免有優勢"));
    const skills = await panelText();
    assert(skills.includes("感官：黑暗視覺 120 呎（可在魔法黑暗、非魔法黑暗與微光中正常視物）。"), "Devil's Sight darkvision still shows with its note");
    assert(skills.includes("專注：維持專注的體質豁免有優勢。"), "Eldritch Mind gives advantage on concentration saves");
    assert.equal(await page.evaluate(() => getActiveEffectNumbers("darkvision").map(item => item.label).join("、")), "魔鬼視界（魔能祈喚）");
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await page.waitForFunction(() => document.body.innerText.includes("深海饋贈：你可在水中呼吸。"));
    assert.match(await panelText(), /游泳 30/, "Gift of the Depths gives a swim speed equal to walking speed");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    // 法術頁提示：斥力魔爆（勾了而且生效才出現）。
    await openInvocations();
    await pick("warlock-repelling-blast").check();
    await page.keyboard.press("Escape");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    await page.waitForFunction(() => document.body.innerText.includes("斥力魔爆："));
    await page.evaluate(() => TabletopMode.setMode("sheet"));
  } finally {
    await page.close();
  }
}

// 魔力泉湧的臨時法術位（4d-2，規劃 21.22）：跑團狀態 createdSpellSlots，autosave、JSON 帶，分享不帶；沒有時省略；
// 匯入預檢只收 1～5 環、整數、count 1～20、used 0～count，不合格整份拒絕。分享頁照樣可以轉換，只在頁面記憶體。
async function verifyFontOfMagicSaves(browser, url) {
  const page = await newUiPage(browser);
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.TabletopMode && typeof applyStateObject === "function");
    assert.equal(await page.evaluate(() => {
      applyStateObject({ class: "sorcerer", level: "7", race: "human", background: "soldier", cha: "16" });
      return Object.hasOwn(collectStateObject(), "createdSpellSlots");
    }), false, "without temporary slots the field is omitted");
    await page.evaluate(() => {
      TabletopMode.setBuiltInResourceSpent("sorcerer-sorcery-points", 0, 7);
      TabletopMode.createSpellSlotFromPoints(3);
      saveAllFields();
    });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "sorcerer" && window.TabletopMode);
    assert.deepEqual(await page.evaluate(() => collectStateObject().createdSpellSlots), { "3": { count: 1, used: 0 } }, "autosave keeps the temporary slots");
    assert.deepEqual(await page.evaluate(() => {
      const json = JSON.parse(collectJsonExportText().text);
      const data = migrateCharacterState(validateCharacterState(json));
      TabletopMode.applyState({});
      applyStateObject(data);
      return [json.createdSpellSlots, collectStateObject().createdSpellSlots, json.__saveVersion];
    }), [{ "3": { count: 1, used: 0 } }, { "3": { count: 1, used: 0 } }, 5], "JSON carries the temporary slots without a new save version");
    assert.deepEqual(await page.evaluate(() => [
      "x", [], { "6": { count: 1, used: 0 } }, { "0": { count: 1, used: 0 } }, { "3": { count: 0, used: 0 } }, { "3": { count: 21, used: 0 } },
      { "3": { count: 1, used: 2 } }, { "3": { count: 1.5, used: 0 } }, { "3": { count: 1, used: 0, extra: 1 } }, { "3": [1] }
    ].map(value => {
      try { validateCharacterState({ class: "sorcerer", createdSpellSlots: value }); return "accepted"; } catch (error) { return error.message; }
    })), Array(10).fill("魔力泉湧的臨時法術位格式不正確"), "the import precheck rejects malformed temporary slots");
    assert.equal(await page.evaluate(() => { validateCharacterState({ class: "sorcerer", createdSpellSlots: {} }); validateCharacterState({ class: "sorcerer", createdSpellSlots: { "5": { count: 20, used: 20 } } }); return true; }), true);
    const hash = await page.evaluate(async () => {
      if (Object.hasOwn(collectShareState(), "createdSpellSlots")) throw new Error("share state carries temporary slots");
      return encodeStateToHash(collectShareState());
    });
    const shared = await newUiPage(browser);
    try {
      const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
      await shared.goto(sharedUrl.href);
      await shared.waitForFunction(() => window.SHARE_MODE === true && document.getElementById("class").value === "sorcerer");
      assert.deepEqual(await shared.evaluate(() => {
        const before = Object.hasOwn(collectStateObject(), "createdSpellSlots");
        TabletopMode.setBuiltInResourceSpent("sorcerer-sorcery-points", 0, 7);
        const result = TabletopMode.createSpellSlotFromPoints(2);
        return [before, result.ok, collectStateObject().createdSpellSlots, JSON.parse(localStorage.getItem("dndchar_autosave_v1") || "{}").createdSpellSlots];
      }), [false, true, { "2": { count: 1, used: 0 } }, undefined], "the share page converts in page memory and never writes the viewer's save");
    } finally { await shared.close(); }
  } finally {
    await page.close();
  }
}

async function verifyUserClassOptions(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    assert.deepEqual(await page.evaluate(content => {
      const [gaze, , , corr] = content.classOptions;
      const accepts = option => Boolean(UserContent.normalizeLibrary({ version: 1, classOptions: [option] }));
      const many = count => Boolean(UserContent.normalizeLibrary({ version: 1, classOptions: Array.from({ length: count }, (_, index) => ({ ...corr, id: `user-co-${String(index).padStart(8, "0")}` })) }));
      return [accepts(gaze), accepts(corr), Boolean(UserContent.normalizeLibrary(content)), many(40), many(41),
        accepts({ ...corr, cost: 0 }), accepts({ ...corr, cost: 6 }), accepts({ ...corr, prereq: { level: 2 } }), accepts({ ...gaze, cost: 1 }),
        accepts({ ...gaze, grants: { resistances: { choose: 1 } } }), accepts({ ...gaze, prereq: { invocation: "user-co-rustgaze" } }), accepts({ ...gaze, prereq: {} }),
        accepts({ ...gaze, spell: { id: "detect-magic", use: "daily" } }), accepts({ ...gaze, spell: { id: "<b>", use: "once" } }),
        accepts({ ...gaze, actions: [{ n: 1, mode: "bonus", label: "壞", dice: "1d6+{不存在}" }] }), accepts({ ...gaze, kind: "style" }),
        accepts({ ...gaze, text: "長".repeat(1001) }), accepts({ ...gaze, name: "長".repeat(13) }), accepts({ ...gaze, id: "user-sc-aaaaaaaa" }),
        accepts({ ...gaze, future: { kept: true } }) && UserContent.normalizeLibrary({ version: 1, classOptions: [{ ...gaze, future: { kept: true } }] }).classOptions[0].future.kept];
    }, userClassOptionContent()),
    [true, true, true, true, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, true],
    "class options follow the format: 40 at most, kind-only fields, fixed grants, prerequisites, a spell, a cost of 1-5; unknown fields are kept");
    assert.deepEqual(await page.evaluate(() => [
      UserContent.isValidPickState({ __userClassOptions: { invocations: ["user-co-rustgaze"], metamagic: [] } }),
      UserContent.isValidPickState({ __userClassOptions: { invocations: ["user-co-rustgaze", "user-co-rustgaze"] } }),
      UserContent.isValidPickState({ __userClassOptions: { styles: ["user-co-rustgaze"] } }),
      UserContent.isValidPickState({ __userClassOptions: { invocations: ["刃之魔契"] } }),
      UserContent.isValidPickState({ __userClassOptions: ["user-co-rustgaze"] })]),
    [true, false, false, false, false], "the saved picks must be lists of class option IDs");

    await page.evaluate(content => {
      applyCharacterWithLibrary({ class: "warlock", level: "5", race: "human", background: "soldier", cha: "16", __userContent: content,
        "eldritch-invocation-0-1": true, "eldritch-invocation-3-1": true, __userClassOptions: { invocations: ["user-co-rustgaze", "user-co-gone0000"] } });
      saveAllFields();
    }, userClassOptionContent());
    const sheet = () => page.evaluate(() => ({
      cards: Array.from(document.querySelectorAll("#eldritch-invocations-output [data-user-class-option-card]"), card => {
        const input = card.querySelector("input");
        return input ? [card.querySelector("strong").textContent, input.checked, input.disabled, input.dataset.stateTransient] : [card.textContent];
      }),
      count: document.getElementById("invocation-choice-count").textContent,
      summary: Array.from(document.querySelectorAll("#warlock-invocation-summary .user-class-option-summary"), card => card.textContent.replace(/\s+/gu, "")),
      xss: Boolean(document.querySelector("#eldritch-invocations-output img, #warlock-invocation-summary img")) || Boolean(window.__userFeatXss),
      sources: getActiveEffectSources().filter(entry => entry.source.kind === "invocation").map(entry => formatEffectSourceLabel(entry.source)),
      issues: (UserContent.getClassOptionIssues() || []).map(issue => issue.message),
      saved: collectStateObject().__userClassOptions
    }));
    const first = await sheet();
    assert.deepEqual(first.cards, [["鏽紋凝視", true, false, "true"], ["鏽鎖之契", false, true, "true"], ["鏽痕連鎖", false, false, "true"], ["找不到的自訂魔能祈喚（已刪除）", true, false, "true"]],
      "custom cards follow the built-in list: chosen, prerequisite not met, available, missing");
    assert.deepEqual([first.count, first.xss, first.sources, first.issues], ["已選 3／5", false, ["鏽紋凝視（魔能祈喚）"], ["有 1 個自訂魔能祈喚已不在自訂內容，請取消勾選。"]],
      "built-in and custom picks share the limit; user text stays text; missing works are reminded and not counted");
    assert(first.summary[0].startsWith("鏽紋凝視自創先決條件：5級以上契術師雙眼浮現鏽紋，傷害+魅力調整值。") && first.summary[0].includes("法術：偵測魔法（隨意施放）"),
      `the chosen summary describes names and lists the spell: ${first.summary[0]}`);
    // 勾到上限：內建 2＋自訂 3＝5，再勾內建或自訂都會被擋。
    const toggle = id => page.evaluate(id => { const input = document.querySelector(`input[data-user-class-option="${id}"]`); input.checked = !input.checked; input.dispatchEvent(new Event("change")); }, id);
    await toggle("user-co-rustlink");
    await page.evaluate(() => ["eldritch-invocation-4-1", "eldritch-invocation-5-1"].forEach(id => document.getElementById(id).click()));
    const full = await sheet();
    assert.deepEqual([full.count, full.saved, await page.evaluate(() => [document.getElementById("eldritch-invocation-4-1").checked, document.getElementById("eldritch-invocation-5-1").checked])],
      ["已選 5／5", { invocations: ["user-co-rustgaze", "user-co-gone0000", "user-co-rustlink"] }, [true, false]], "the shared limit refuses the sixth pick");
    await toggle("user-co-gone0000");
    assert.deepEqual((await sheet()).saved, { invocations: ["user-co-rustgaze", "user-co-rustlink"] }, "unchecking a missing work drops it");
    // 降到 2 級：上限 3、內建 3 個優先；兩個自訂都保留，先決條件不到的標示、等級夠的標「超過數量」。
    await page.evaluate(() => { document.getElementById("level").value = "2"; document.getElementById("level").dispatchEvent(new Event("change")); });
    const lower = await page.evaluate(() => ({
      tags: Array.from(document.querySelectorAll("#eldritch-invocations-output [data-user-class-option-card] .user-subclass-option__tag"), tag => tag.textContent),
      warning: document.querySelector("#eldritch-invocations-output .user-class-option__warning")?.textContent || "",
      saved: collectStateObject().__userClassOptions
    }));
    assert.deepEqual(lower, { tags: ["先決條件不符・不生效", "先決條件不符・不生效"], warning: "", saved: { invocations: ["user-co-rustgaze", "user-co-rustlink"] } },
      "a lower level keeps the custom picks and marks them as not in effect");
    await page.evaluate(() => { document.getElementById("level").value = "5"; document.getElementById("level").dispatchEvent(new Event("change")); saveAllFields(); });
    // autosave、JSON、分享。
    await page.reload();
    await page.waitForFunction(() => document.getElementById("class").value === "warlock" && window.UserContent?.getState());
    assert.deepEqual((await sheet()).saved, { invocations: ["user-co-rustgaze", "user-co-rustlink"] }, "the autosave restores the picks");
    assert.deepEqual(await page.evaluate(() => { const json = JSON.parse(collectJsonExportText().text); const share = collectShareState();
      return [json.__userClassOptions, json.__userContent.classOptions.length, share.__userClassOptions, share.__userContent.classOptions.map(option => option.id)]; }),
    [{ invocations: ["user-co-rustgaze", "user-co-rustlink"] }, 4, { invocations: ["user-co-rustgaze", "user-co-rustlink"] }, ["user-co-rustgaze", "user-co-rustlink"]],
    "JSON carries the whole library; share only the works in use");
    // PDF：生效的照勾選先後接在內建後面，名稱照原文。
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    assert.deepEqual(await page.evaluate(() => { const payload = buildPdfFieldPayload(collectStateObject()); const text = `${payload.classFeatures1}${payload.classFeatures2}`.replace(/\n/gu, "");
      return text.match(/魔能祈喚：[^等]*/u)?.[0] || ""; }).then(text => text.split(/[,，]/u).map(name => name.replace(/^魔能祈喚：/u, "").trim()).filter(Boolean).slice(-2)),
    ["鏽紋凝視", "鏽痕連鎖"], "the PDF prints the custom names after the built-in ones");
    // 「從 JSON 檔加入」：和內建同名時加編號。
    const merged = await page.evaluate(() => UserContent.mergeLibrary({ version: 1, classOptions: [{ id: "user-co-copyname", kind: "metamagic", name: "瞬發法術", text: "同名。", cost: 1 }] }));
    assert.deepEqual([merged.ok, merged.renamed.map(item => [item.from, item.to])], [true, [["瞬發法術", "瞬發法術(2)"]]], "a merged work named like a built-in option gets a number");
    // 刪除作品：清掉目前角色的勾選（照自訂專長、子職）；需要它的自訂祈喚變成先決條件不符。
    await page.evaluate(() => { void UserContent.openClassOptionEditor("user-co-rustgaze"); });
    const editor = page.locator('.app-dialog[data-variant="user-class-option-editor"]');
    await editor.waitFor();
    await editor.getByRole("button", { name: "刪除這個魔能祈喚" }).click();
    const confirm = page.locator('.app-dialog[aria-hidden="false"]').last();
    assert.match(await confirm.textContent(), /這個角色勾了「鏽紋凝視」。刪除後會取消勾選[\s\S]*有 1 個自訂魔能祈喚把它當先決條件：鏽痕連鎖/u, "the delete confirmation names the pick and the dependents");
    await confirm.getByRole("button", { name: "刪除魔能祈喚" }).click();
    await editor.waitFor({ state: "detached" });
    const deleted = await sheet();
    assert.deepEqual([deleted.saved, deleted.cards.find(card => card[0] === "鏽痕連鎖")], [{ invocations: ["user-co-rustlink"] }, ["鏽痕連鎖", true, false, "true"]],
      "deleting a work clears the current pick and leaves dependents unmet");
    const customTags = () => page.evaluate(() => Array.from(document.querySelectorAll("#eldritch-invocations-output [data-user-class-option-card] .user-subclass-option__tag"), tag => tag.textContent));
    assert.deepEqual(await customTags(), ["先決條件不符・不生效"], "the dependent is marked as not in effect");
    // 需要的祈喚沒勾時也可以勾（2026-11-28 修訂）：勾了標示、不生效。
    await toggle("user-co-rustlink");
    await toggle("user-co-rustlink");
    assert.deepEqual([(await sheet()).saved, await customTags()], [{ invocations: ["user-co-rustlink"] }, ["先決條件不符・不生效"]],
      "a custom invocation whose required invocation is not picked can still be picked, marked as not in effect");
    // 超過數量：術士 5 級上限 2，內建已勾 2 個（內建排在前面），自訂的保留並標「超過數量・不生效」、提醒取消。
    await page.evaluate(() => { applyStateObject({ class: "sorcerer", level: "5", race: "human", background: "soldier", cha: "16",
      "metamagic-option-1": true, "metamagic-option-6": true, __userClassOptions: { metamagic: ["user-co-rustcorr"] } }); });
    assert.deepEqual(await page.evaluate(() => [
      Array.from(document.querySelectorAll("#metamagicOptions [data-user-class-option-card] .user-subclass-option__tag"), tag => tag.textContent),
      document.querySelector("#metamagicOptions .user-class-option__warning")?.textContent, document.getElementById("metamagic-choice-count").textContent,
      UserContent.getClassOptionIssues().map(issue => issue.message), UserContent.getActiveClassOptionNames("metamagic"), collectStateObject().__userClassOptions]),
    [["超過數量・不生效"], "選了 3 項、現在只能 2 項：最後勾的「鏽蝕法術」不生效，請取消 1 項。", "已選 3／2", ["超魔法選了 3 項、只能 2 項，請取消 1 項。"], [],
      { metamagic: ["user-co-rustcorr"] }], "built-in picks come first; the extra custom pick is kept and marked");
  } finally {
    await page.close();
  }
}

// 分享：角色能力的魔祈頁看得到自訂卡片與勾選，勾選框由分享模式的共用鎖用 inert 鎖住（不用 disabled）；分享頁的內容庫只有用到的作品。
async function verifyUserClassOptionsShare(browser, url) {
  const { context, page } = await newUiContext(browser, { viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.TabletopMode && window.Spellbook);
    const hash = await page.evaluate(content => {
      applyCharacterWithLibrary({ class: "warlock", level: "5", race: "human", background: "soldier", cha: "16", __userContent: content, __userClassOptions: { invocations: ["user-co-rustgaze"] } });
      return encodeStateToHash(collectShareState());
    }, userClassOptionContent());
    await page.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: [] }));
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.locator("#legal-ack-btn").click();
    assert.deepEqual(await page.evaluate(() => {
      const box = document.querySelector('input[data-user-class-option="user-co-rustgaze"]');
      return [box?.checked, box?.disabled, Boolean(box?.inert || box?.closest("[inert]")), UserContent.getClassOptions().map(option => option.id),
        collectStateObject().__userClassOptions, getActiveEffectSources().filter(entry => entry.source.kind === "invocation").length];
    }), [true, false, true, ["user-co-rustgaze"], { invocations: ["user-co-rustgaze"] }, 1], "the share page shows the chosen custom invocation, locked with inert");
  } finally {
    await context.close();
  }
}

// 版面：手機 375 的角色能力「超魔」頁，長名稱（12 個中文字、12 個英文字母）的自訂超魔法卡不超出卡片（標題列換行，消耗換到下一行）；
// 桌機 1280 時短名稱的自訂卡和內建卡一樣是一行標題。量之前先等位置穩定（動畫跑完、連續兩幀相同）。
async function verifyUserClassOptionCardLayout(browser, url) {
  const stableRects = (locator, selector) => locator.evaluate(async (root, selector) => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await Promise.all(root.getAnimations({ subtree: true }).filter(animation => Number.isFinite(animation.effect?.getComputedTiming?.().endTime))
      .map(animation => animation.finished.catch(() => {})));
    const read = () => JSON.stringify([root, ...root.querySelectorAll(selector)].map(element => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, height: box.height };
    }));
    let previous = read();
    for (let index = 0; index < 120; index += 1) {
      await frame();
      const current = read();
      if (current === previous) return JSON.parse(current);
      previous = current;
    }
    return JSON.parse(previous);
  }, selector);
  const content = { version: 1, feats: [], classOptions: [
    { id: "user-co-longzhzh", kind: "metamagic", name: "鏽蝕鏽蝕鏽蝕鏽蝕鏽蝕鏽", text: "目標 AC 減 1。", cost: 2 },
    { id: "user-co-longenen", kind: "metamagic", name: "ABCDEFGHIJKL", text: "Long name.", cost: 1 },
    { id: "user-co-shortmm1", kind: "metamagic", name: "鏽蝕法術", text: "短名稱。", cost: 1 }
  ] };
  for (const width of [375, 1280]) {
    const page = await newUiPage(browser, { viewport: { width, height: width < 500 ? 812 : 900 }, reducedMotion: "reduce" });
    try {
      await page.goto(url);
      await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
      await page.evaluate(content => {
        applyCharacterWithLibrary({ class: "sorcerer", level: "5", race: "human", background: "soldier", cha: "16", __userContent: content,
          __userClassOptions: { metamagic: ["user-co-longzhzh"] } });
        openCharacterFeatures("metamagic");
      }, content);
      const card = id => page.locator(`#metamagicOptions [data-user-class-option-card="${id}"]`);
      await card("user-co-longzhzh").scrollIntoViewIfNeeded();
      if (width < 500) {
        for (const id of ["user-co-longzhzh", "user-co-longenen"]) {
          const [box, ...parts] = await stableRects(card(id), ".feature-choice-card__heading, .feature-choice-card__heading > *, .feature-choice-card__body, .feature-choice-card__body p");
          // 「自創」小標只在分享頁顯示（規劃 21.24），一般頁面沒有大小，不算。
          assert(parts.filter(part => part.right > part.left).every(part => part.right <= box.right + 0.5 && part.left >= box.left - 0.5),
            `${width}px: a long-named custom metamagic card keeps its heading and body inside the card (${id}: card ${box.left}-${box.right}, parts up to ${Math.max(...parts.map(part => part.right))})`);
        }
      } else {
        const [, builtinHeading] = await stableRects(page.locator("#metamagicOptions .feature-choice-card--metamagic:not(.user-class-option-card)").first(), ".feature-choice-card__heading");
        const [, customHeading] = await stableRects(card("user-co-shortmm1"), ".feature-choice-card__heading");
        assert(Math.abs(customHeading.height - builtinHeading.height) < 1, `${width}px: a short custom card has a one-line heading like the built-in cards (${customHeading.height} vs ${builtinHeading.height})`);
      }
    } finally {
      await page.close();
    }
  }
}

// 編輯視窗：總覽的職業選項組（兩個「＋新增」）；魔能祈喚（先決條件、給予法術、只收固定給予、跑團按鈕）與超魔法（消耗、骰式）存回內容庫；
// 和內建同名時擋下；所有控制項標 data-state-transient。
async function verifyUserClassOptionEditor(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(() => { applyCharacterWithLibrary({ class: "warlock", level: "7", race: "human", background: "soldier", cha: "16", __userContent: { version: 1, feats: [] } }); });
    await page.evaluate(() => { void UserContent.openLibraryOverview(); });
    const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
    await overview.waitFor();
    const group = overview.locator('[data-kind="classOptions"]');
    assert.deepEqual([await group.locator(".user-library-kind__count").textContent(), await group.locator(".user-library-empty").textContent(),
      await group.locator(".user-library-kind__tools button").allTextContents()], ["0 個（上限 40）", "還沒有自訂魔能祈喚或超魔法。", ["＋新增魔能祈喚", "＋新增超魔法"]],
    "the overview lists the class option group with two add buttons");
    await group.getByRole("button", { name: "＋新增魔能祈喚" }).click();
    const editor = page.locator('.app-dialog[data-variant="user-class-option-editor"]');
    await editor.waitFor();
    assert.equal(await editor.locator("h2").textContent(), "新增自訂魔能祈喚");
    await editor.locator("#user-co-name").fill("刃之魔契");
    await editor.locator("#user-co-text").fill("雙眼 {魅力}。");
    await editor.locator(".app-dialog__button--primary").click();
    assert.equal(await editor.locator("#user-co-name").evaluate(input => document.getElementById(input.getAttribute("aria-describedby")?.split(" ").pop() || "")?.textContent || ""),
      "已有同名的內建魔能祈喚。", "a built-in name is refused");
    await editor.locator("#user-co-name").fill("鏽紋凝視");
    await editor.locator("#user-co-prereq-level").selectOption("5");
    await editor.locator("#user-co-prereq-invocation").selectOption("刃之魔契");
    // 給予法術：「選擇法術」視窗（搜尋、環階篩選、圈選一個），值存在隱藏的 #user-co-spell。
    await editor.locator("#user-co-spell-choose").click();
    const chooser = page.locator('.app-dialog[data-variant="spellbook"][aria-hidden="false"]').last();
    await chooser.waitFor();
    assert.equal(await chooser.locator("h2").textContent(), "選擇給予的法術");
    await chooser.locator('input[type="search"]').fill("偵測魔法");
    await chooser.locator('input[type="radio"][value="detect-magic"]').check();
    await chooser.getByRole("button", { name: "選定" }).click();
    await page.waitForFunction(() => document.getElementById("user-co-spell")?.value === "detect-magic");
    assert.equal(await editor.locator(".user-content-spell-picked__name").textContent(), "偵測魔法", "the picked spell shows by name");
    await editor.locator("#user-co-spell-use-once").check();
    await editor.locator('select[id="user-co-grant-add"]').selectOption("resistances");
    assert.deepEqual(await editor.locator(".user-content-grants").evaluate(box => [Array.from(box.querySelectorAll(".user-content-grant .user-content-line"), line => line.hidden ? "" : line.querySelector(".user-content-line__label").textContent).filter(Boolean),
      box.querySelector('[id$="-show-grant-line"]').closest(".user-content-choice-row").hidden]), [["固定"], false], "grants are fixed-only but keep the grant-line toggle");
    await editor.locator('input[id*="-grant-resistances-fixed-"][value="acid"]').check();
    await editor.getByRole("button", { name: "＋新增跑團按鈕" }).click();
    await editor.locator('select[id^="user-co-action-mode-"]').selectOption("bonus");
    await editor.locator('input[id^="user-co-action-label-"]').fill("鏽痕標記");
    await editor.locator('input[id^="user-co-action-dice-"]').fill("1d6+{魅力}");
    assert.equal(await editor.locator(".user-content-dice-preview").textContent(), "目前會擲：1d6+3（魅力 +3）");
    assert.equal(await editor.evaluate(dialog => Array.from(dialog.querySelectorAll(".app-dialog__body input, .app-dialog__body select, .app-dialog__body textarea")).every(control => control.dataset.stateTransient === "true")),
      true, "every editor control is transient");
    await editor.locator(".app-dialog__button--primary").click();
    await editor.waitFor({ state: "detached" });
    const saved = await page.evaluate(() => UserContent.getClassOptions()[0]);
    assert.deepEqual({ ...saved, id: saved.id.replace(/^user-co-[a-z0-9]{8}$/u, "ID") }, { id: "ID", kind: "invocation", name: "鏽紋凝視", text: "雙眼 {魅力}。",
      prereq: { level: 5, invocation: "刃之魔契" }, spell: { id: "detect-magic", use: "once" }, grants: { resistances: ["acid"] },
      actions: [{ n: 1, mode: "bonus", label: "鏽痕標記", dice: "1d6+{魅力}" }], actionSeq: 1 }, "the invocation editor saves every field");
    await overview.waitFor();
    await group.getByRole("button", { name: "＋新增超魔法" }).click();
    await editor.waitFor();
    await editor.locator("#user-co-name").fill("鏽蝕法術");
    await editor.locator("#user-co-text").fill("目標 AC 減 1。");
    await editor.locator("#user-co-cost").selectOption("3");
    await editor.locator("#user-co-dice").fill("1d4");
    await editor.locator(".app-dialog__button--primary").click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => UserContent.getClassOptions().map(option => [option.kind, option.name, option.cost || null, option.dice || null])),
      [["invocation", "鏽紋凝視", null, null], ["metamagic", "鏽蝕法術", 3, "1d4"]], "the metamagic editor saves the cost and the dice");
    assert.deepEqual(await group.locator(".user-library-item").evaluateAll(items => items.map(item => [item.querySelector(".user-library-item__name").textContent, item.querySelector(".user-library-item__type").textContent])),
      [["鏽紋凝視", "魔能祈喚"], ["鏽蝕法術", "超魔法"]], "the overview lists the works with their kind");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
  } finally {
    await page.close();
  }
}

// 編輯視窗的「給予法術」（5b）：一列一個法術（取得、指定或玩家選、篩選、施放）、「選擇法術」視窗（搜尋、環階篩選、圈選）、施法屬性、上限、錯誤，
// 存回內容庫；子職能力的同一塊叫「子職法術」（預設角色卡的施法屬性、始終準備，取得等級不能早於能力）；窄螢幕不出現橫向捲動、刪除鈕是小的。
async function verifyUserGrantedSpellEditor(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const editor = page.locator('.app-dialog[data-variant="user-feat-editor"]');
  const box = editor.locator(".user-content-spell-grants");
  const rows = box.locator(".user-content-spell-row");
  const messageOf = locator => locator.evaluate(element => {
    const id = (element.getAttribute("aria-describedby") || "").split(" ").find(item => item.endsWith("-message"));
    const message = id ? document.getElementById(id) : null;
    return message && !message.hidden ? message.textContent : "";
  });
  const chooseSpell = async (row, search, spellId) => {
    await row.locator(".user-content-spell-picked__change").first().click();
    const chooser = page.locator('.app-dialog[data-variant="spellbook"][aria-hidden="false"]').last();
    await chooser.waitFor();
    await chooser.locator('input[type="search"]').fill(search);
    await chooser.locator(`input[type="radio"][value="${spellId}"]`).check();
    await chooser.getByRole("button", { name: "選定" }).click();
    await page.waitForFunction(() => document.querySelectorAll('.app-dialog[data-variant="spellbook"][aria-hidden="false"]').length === 0);
  };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries && window.Spellbook?.openSpellChooser);
    await page.evaluate(() => applyStateObject({ class: "ranger", level: "5", race: "human", background: "sage" }));
    await page.evaluate(() => { void UserContent.openFeatEditor(); });
    await editor.waitFor();
    await page.fill("#user-feat-name", "林語者");
    await editor.locator(".user-content-item input").first().fill("林中低語");
    await editor.locator(".user-content-item textarea").first().fill("你學會迷蹤步與一個一環法術。");
    assert.deepEqual(await box.evaluate(node => [node.querySelector("legend").textContent, node.querySelector(":scope > .user-content-note").textContent,
      node.querySelector(".user-content-spell-grants__add").textContent, node.querySelector(".user-content-line").hidden,
      node.previousElementSibling.classList.contains("user-content-grants")]),
    ["給予法術（選填）", "法術會列在法術頁，標示「林語者（專長）」，不占準備名額。設成「玩家選」的法術和施法屬性，由角色在角色卡的專長欄位挑選，自創法術也能選。",
      "＋新增法術（0／4）", true, true], "the box sits under the grants, names the feat in its note, and hides the ability line until a spell is added");
    await box.locator(".user-content-spell-grants__add").click();
    // 沒選法術就存：錯誤寫在「選擇法術」按鈕下方。
    await editor.locator(".app-dialog__button--primary").click();
    assert.equal(await messageOf(rows.nth(0).locator(".user-content-spell-picked__change")), "請選一個法術，或改成「玩家選」。", "a fixed row needs a spell");
    await chooseSpell(rows.nth(0), "迷蹤", "misty-step");
    assert.deepEqual(await rows.nth(0).evaluate(row => [row.querySelector(".user-content-spell-picked__name").textContent, row.querySelector(".user-content-spell-picked__ring").textContent,
      row.querySelector(".user-content-spell-picked__change").textContent, row.querySelector('select[id$="-use"]').value]),
    ["迷蹤步", "二環", "更換", "longRest"], "the chooser fills the spell; a feat row defaults to once per long rest");
    // 玩家選：環階、法表（勾德魯伊就取消「任何」）、學派、施放。
    await box.locator(".user-content-spell-grants__add").click();
    const second = rows.nth(1);
    await second.locator('input[type="radio"][value="pick"]').check();
    await second.locator('select[id$="-ring"]').selectOption("1");
    await second.locator('input[id$="-classes-druid"]').check();
    await second.locator('input[id$="-classes-wizard"]').check();
    await second.locator('input[id$="-schools-enchantment"]').check();
    await second.locator('select[id$="-use"]').selectOption("proficiency");
    assert.equal(await second.locator('input[id$="-classes-any"]').isChecked(), false, "picking a class list clears 任何");
    // 戲法：沒有「施放」與「儀式」。
    await box.locator(".user-content-spell-grants__add").click();
    const third = rows.nth(2);
    await third.locator('input[type="radio"][value="pick"]').check();
    await third.locator('select[id$="-ring"]').selectOption("0");
    assert.deepEqual(await third.evaluate(row => Array.from(row.querySelectorAll(":scope > .user-content-line"), line => [line.querySelector(".user-content-line__label").textContent, line.hidden])),
      [["取得", false], ["法術", false], ["環階", false], ["法表", false], ["學派", false], ["儀式", true], ["施放", true]], "a cantrip pick hides the use and ritual lines");
    await third.locator(".user-content-spell-row__remove").click();
    assert.deepEqual(await box.evaluate(node => [node.querySelector(".user-content-spell-grants__add").textContent, node.querySelector(".user-content-line").hidden,
      Array.from(node.querySelectorAll(':scope > .user-content-line input[id$="-spell-ability-choose"], :scope > .user-content-line input[id*="-spell-ability-from-"]:checked'), input => input.value)]),
    ["＋新增法術（2／4）", false, ["choose", "int", "wis", "cha"]], "the ability line defaults to a choice of intelligence, wisdom and charisma");
    await editor.locator(".app-dialog__button--primary").click();
    await editor.waitFor({ state: "detached" });
    const saved = await page.evaluate(() => UserContent.getFeats()[0]);
    assert.deepEqual([saved.spells, saved.spellSeq, saved.spellAbility], [[{ n: 1, spell: "misty-step", use: "longRest" },
      { n: 2, pick: { ring: 1, classes: ["druid", "wizard"], schools: ["enchantment"] }, use: "proficiency" }], 3, { kind: "choose", from: ["int", "wis", "cha"] }],
    "the editor saves the rows (numbers never reused), the pick filters and the ability");
    // 窄螢幕：沒有橫向捲動、刪除鈕是小的。
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(id => { void UserContent.openFeatEditor(id); }, saved.id);
    await editor.waitFor();
    await rows.nth(0).scrollIntoViewIfNeeded();
    assert.deepEqual(await editor.evaluate(dialog => {
      const body = dialog.querySelector(".app-dialog__body");
      const remove = dialog.querySelector(".user-content-spell-row__remove").getBoundingClientRect();
      return [body.scrollWidth <= body.clientWidth + 1, remove.height <= 34, remove.width < 80];
    }), [true, true, true], "no sideways scrolling on a phone; the delete button is small");
    await editor.getByRole("button", { name: "取消" }).click();
    await page.setViewportSize({ width: 1280, height: 900 });
    // 子職：同一塊叫「子職法術」，預設角色卡的施法屬性；取得等級早於能力時擋下。
    await page.evaluate(content => UserContent.replaceLibrary(content), userGrantedSpellContent());
    await page.evaluate(() => { void UserContent.openSubclassEditor("user-sc-grants01"); });
    const subclassEditor = page.locator('.app-dialog[data-variant="user-subclass-editor"]');
    await subclassEditor.waitFor();
    const subclassBox = subclassEditor.locator(".user-content-spell-grants");
    assert.deepEqual(await subclassBox.evaluate(node => [node.querySelector("legend").textContent, node.querySelector('input[id$="-spell-ability-sheet"]').checked,
      node.querySelector('input[id$="-spell-ability-sheet"]').closest("label").textContent, node.querySelectorAll(".user-content-spell-row").length,
      node.querySelector(".user-content-spell-row:nth-child(2) select[id$=\"-level\"]").value]),
    ["子職法術（選填）", true, "角色卡的施法屬性（職業）", 2, "5"], "the subclass box uses the sheet ability and keeps the row levels");
    await subclassEditor.locator(".user-subclass-feature").first().evaluate(details => { details.open = true; });
    await subclassBox.locator(".user-content-spell-row").nth(1).locator('select[id$="-level"]').selectOption("2");
    await subclassEditor.locator(".app-dialog__button--primary").click();
    assert.equal(await messageOf(subclassBox.locator(".user-content-spell-row").nth(1).locator('select[id$="-level"]')), "取得等級不能早於這一項的等級（3 級）。",
      "a row cannot come before the feature");
    await subclassEditor.getByRole("button", { name: "取消" }).click();
  } finally {
    await page.close();
  }
  console.log("Granted spell editor: rows, the spell chooser, picks, ability, limits, errors, subclass defaults and phone layout passed.");
}

// ── 自訂子職的等級表、次數資源與跑團按鈕（規劃第 19 節 4b、21.18）：範例一律用自創名稱 ──
function userSubclassResourceContent() {
  return { version: 1, feats: [], subclasses: [{
    id: "user-sc-rustres1", class: "fighter", name: "鏽紋劍士", shortName: "鏽紋", featureSeq: 3, tableSeq: 1,
    table: [{ n: 1, label: "鏽紋次數", kind: "number", values: [{ level: 3, value: 2 }, { level: 10, value: 3 }] }],
    features: [
      { n: 1, level: 3, name: "鏽紋刻印", text: "每次休息恢復，共 {鏽紋次數} 次。",
        resource: { uses: { kind: "table", column: 1 }, recover: { short: 0, byLevel: [{ level: 7, short: 1 }] } },
        actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "刻印", level: 3, dice: "1d6+{職業等級}", use: { from: "self" } }] },
      { n: 2, level: 7, name: "鏽紋護壁", text: "盟友被攻擊時用反應。", actionSeq: 2,
        actions: [{ n: 1, mode: "reaction", label: "護壁", level: 7, use: { from: "feature", n: 1 } },
          { n: 2, mode: "bonus", label: "鏽息", level: 7, use: { from: "class", key: "fighter-second-wind" } }] },
      { n: 3, level: 10, name: "", text: "補充。" }
    ] }] };
}

// 資料：驗證規則（等級表、次數資源、按鈕扣的資源、上限）；用掉的次數隨 autosave 保留、分享不帶；
// 其他分頁刪了角色選的自訂子職時，這一頁的選單立刻換成停用的「找不到的自訂子職」（4a 留下），加回來時換回來。
async function verifyUserSubclassResources(browser, url) {
  const { context, page, newTab } = await newUiContext(browser, { reducedMotion: "reduce" });
  const autoKey = "dndchar_autosave_v1";
  const resourceKey = "user-sc-rustres1-f1-r";
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.TabletopMode && window.SpellManagement?.getEntries);
    assert.deepEqual(await page.evaluate(content => {
      const base = content.subclasses[0];
      const feature = (index, patch) => ({ ...base, features: base.features.map((item, at) => at === index ? { ...item, ...patch } : item) });
      const action = (index, patch) => feature(index, { actions: base.features[index].actions.map((item, at) => at === 0 ? { ...item, ...patch } : item) });
      const column = patch => ({ ...base, table: [{ ...base.table[0], ...patch }] });
      const accepts = subclass => Boolean(UserContent.normalizeLibrary({ version: 1, subclasses: [subclass] }));
      const resource = base.features[0].resource;
      return [
        accepts(base),
        accepts(column({ label: "熟練" })), accepts(column({ label: "激勵骰" })), accepts(column({ label: "鏽 紋" })), accepts(column({ label: "d8骰" })),
        accepts({ ...base, table: [base.table[0], { ...base.table[0], n: 2 }], tableSeq: 2 }),
        accepts(column({ values: [{ level: 3, value: 2 }, { level: 10, value: "d8" }] })), accepts(column({ kind: "dice" })), accepts(column({ values: [] })),
        accepts(column({ values: [{ level: 3, value: 100 }] })),
        accepts({ ...base, tableSeq: undefined }),
        accepts(feature(0, { resource: { ...resource, recover: { short: 0, byLevel: [{ level: 3, short: 1 }] } } })),
        accepts(feature(0, { resource: { ...resource, recover: { short: 1, byLevel: [{ level: 7, short: 1 }] } } })),
        accepts(feature(0, { resource: { ...resource, uses: { kind: "table", column: 2 } } })),
        accepts(action(1, { use: { from: "spellSlot" } })),
        accepts(action(1, { use: { from: "feature", n: 1, cost: 2 } })),
        accepts(action(1, { use: { from: "class", key: "fighter-indomitable" } })),
        accepts(action(0, { use: { from: "feature", n: 2 } })),
        accepts(action(0, { dice: "{不存在}d6" })),
        accepts(feature(0, { actionSeq: 4, actions: [1, 2, 3, 4].map(n => ({ ...base.features[0].actions[0], n })) })),
        accepts(feature(2, { resource })),
        accepts(feature(0, { resource: { ...resource, pool: true } })) && accepts(action(0, { use: { from: "self", cost: 3 } })) === false
      ];
    }, userSubclassResourceContent()), [true, false, false, false, false, false, false, false, false, false, false, false, false, false,
      false, false, false, false, false, false, false, true], "the table, resource and button rules reject what the editor would not save");
    // 用掉的次數：autosave 保留，分享不帶（同職業資源與自訂專長）。
    await page.evaluate(content => { applyCharacterWithLibrary({ class: "fighter", level: "7", race: "human", background: "soldier", subclass: "user-sc-rustres1", __userContent: content }); }, userSubclassResourceContent());
    assert.deepEqual(await page.evaluate(key => { const spec = getCharacterResourceSpecs({ className: "fighter", level: "7", race: "human" }).find(item => item.key === key);
      return [spec?.label, spec?.maximum, spec?.recoveryNote]; }, resourceKey), ["鏽紋刻印", 2, "短休回 1 次，長休全回。"], "the subclass resource is listed like a class resource");
    await page.evaluate(key => { TabletopMode.setBuiltInResourceSpent(key, 1, 2); saveAllFields(); }, resourceKey);
    await page.reload();
    // 跑團狀態在角色欄位之後才套回來：等用掉的次數出現（一直沒出現就逾時失敗）。
    await page.waitForFunction(key => document.getElementById("class").value === "fighter" && window.UserContent?.getState()
      && TabletopMode.getBuiltInResourceSpent(key) === 1, resourceKey);
    assert.deepEqual(await page.evaluate(key => [TabletopMode.getBuiltInResourceSpent(key), Object.hasOwn(collectShareState(), "builtInResourceUsage"),
      JSON.stringify(collectShareState()).includes(key), collectShareState().__userContent.subclasses[0].table[0].label], resourceKey),
    [1, false, false, "鏽紋次數"], "used subclass uses survive autosave and stay out of the share link; the share link carries the table");
    // 其他分頁刪掉子職：這一頁的選單立刻換成停用的「找不到的自訂子職」，規則當成沒有子職；加回來時換回來。
    const other = await newTab();
    await other.goto(url);
    await other.waitForFunction(() => window.UserContent?.getState());
    const library = await other.evaluate(() => UserContent.getLibrary());
    await other.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: [] }));
    await page.waitForFunction(() => Array.from(document.getElementById("subclass").options).some(option => option.disabled && option.textContent === "找不到的自訂子職"));
    assert.deepEqual(await page.evaluate(() => [document.getElementById("subclass").value, getSelectedSubclassId("fighter"),
      document.querySelectorAll('#classFeatures section[data-subclass="user-sc-rustres1"]').length]), ["user-sc-rustres1", "", 0],
    "the missing subclass shows at once in this tab and counts as no subclass");
    await other.evaluate(library => UserContent.replaceLibrary(library), library);
    await page.waitForFunction(() => getSelectedSubclassId("fighter") === "user-sc-rustres1");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("subclass").value, Array.from(document.getElementById("subclass").options).some(option => option.disabled)]),
      ["user-sc-rustres1", false], "restoring the subclass in the other tab brings it back");
    await other.close();
  } finally {
    await context.close();
  }
}

// 編輯視窗（4b）：等級表（灰字沿用、種類提示、欄名規則與混用的錯誤）、能力的次數資源（等於等級表、隨等級恢復的摘要）、
// 按鈕的「使用時扣」（這項能力、同子職另一項、職業資源；點數池才有扣幾點）、骰式的子職名稱、給予說明跟著項目出現、「顯示在」一行排下。
async function verifyUserSubclassResourceEditor(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(content => { applyCharacterWithLibrary({ class: "fighter", level: "7", race: "human", background: "soldier", subclass: "user-sc-rustres1", __userContent: content }); },
      userSubclassResourceContent());
    await page.evaluate(() => { void UserContent.openSubclassEditor("user-sc-rustres1"); });
    const editor = page.locator('.app-dialog[data-variant="user-subclass-editor"]');
    await editor.waitFor();
    await editor.evaluate(dialog => dialog.querySelectorAll(".user-subclass-feature").forEach(details => { details.open = true; }));
    const table = () => editor.evaluate(dialog => ({
      columns: Array.from(dialog.querySelectorAll(".user-subclass-table__column"), column => [column.querySelector("input").value, column.querySelector(".user-subclass-table__kind").textContent]),
      head: Array.from(dialog.querySelectorAll(".user-subclass-table__grid thead th"), cell => cell.textContent),
      placeholders: Array.from(dialog.querySelectorAll(".user-subclass-table__grid tbody tr"), row => Array.from(row.querySelectorAll("input"), input => input.value || `(${input.placeholder})`).join("/")).slice(0, 11)
    }));
    assert.deepEqual(await table(), { columns: [["鏽紋次數", "（數字）"]], head: ["等級", "鏽紋次數"],
      placeholders: ["(—)", "(—)", "2", "(2)", "(2)", "(2)", "(2)", "(2)", "(2)", "3", "(3)"] }, "the table shows carried values as placeholders and the column kind");
    assert.equal(await editor.locator(".user-subclass-table .user-content-note").first().textContent(), "像職業特性表：只在數值改變的那一級填，之後的等級會沿用（灰字）。");
    const firstFeature = editor.locator(".user-subclass-feature").nth(0);
    assert.deepEqual(await firstFeature.evaluate(details => [details.querySelector('input[id^="user-sc-resource-uses-table-"]').checked,
      details.querySelector('select[id^="user-sc-resource-column-"]').selectedOptions[0].textContent, details.querySelector(".user-subclass-recovery-summary").textContent]),
    [true, "鏽紋次數", "3～6 級短休不恢復；7 級起短休恢復 1 次。長休全部恢復。"], "the resource reads the table column and summarises the recovery by level");
    // 「使用時扣」：同子職另一項能力與開放的職業資源；次數類寫「1 次」、沒有扣幾點。
    const secondFeature = editor.locator(".user-subclass-feature").nth(1);
    assert.deepEqual(await secondFeature.evaluate(details => Array.from(details.querySelectorAll('select[id^="user-sc-action-use-"]'), select => [select.value,
      Array.from(select.options, option => option.textContent), select.parentElement.querySelector('select[id^="user-sc-action-cost-"]').hidden])), [
      ["f:1", ["不扣", "「鏽紋刻印」的次數", "職業資源：回氣", "職業資源：動作如潮"], true],
      ["c:fighter-second-wind", ["不扣", "「鏽紋刻印」的次數", "職業資源：回氣", "職業資源：動作如潮"], true]], "buttons can spend another feature's uses or an allowed class resource");
    // 給予說明：預設一句；加了玩家選的抗性、技能熟練才多一句。
    const notes = () => firstFeature.evaluate(details => Array.from(details.querySelectorAll(".user-content-grant-notes [data-grant-note]")).filter(line => !line.hidden).map(line => line.textContent));
    assert.deepEqual(await notes(), ["達到這項能力的等級才生效。"], "the grant note starts with one line");
    await firstFeature.locator('select[id$="-grant-add"]').selectOption("resistances");
    await firstFeature.locator('input[id*="-grant-count-"]').fill("1");
    await firstFeature.locator('select[id$="-grant-add"]').selectOption("skills");
    assert.deepEqual(await notes(), ["達到這項能力的等級才生效。", "角色在職業頁這項能力下方選。", "在技能頁勾，網站只提醒。"], "the grant notes follow the added items");
    await firstFeature.locator(".user-content-grant").filter({ hasText: "技能熟練" }).getByRole("button", { name: "刪除技能熟練" }).click();
    await firstFeature.locator(".user-content-grant").filter({ hasText: "傷害抗性" }).getByRole("button", { name: "刪除傷害抗性" }).click();
    // 骰式的 (i) 有職業與等級表兩組；預覽用子職的名稱。
    await firstFeature.getByRole("button", { name: "骰式（選填）可以用的名稱" }).click();
    assert.deepEqual(await editor.locator(".user-name-tips:not([hidden]) .user-name-tips__group-title").allTextContents(), ["屬性調整值", "熟練／等級／法術", "戰士", "等級表"]);
    assert.deepEqual(await editor.locator(".user-name-tips:not([hidden]) .user-name-chip").evaluateAll(chips => chips.slice(-2).map(chip => chip.textContent)), ["{職業等級}7", "{鏽紋次數}2"]);
    await page.keyboard.press("Escape");
    assert.equal(await firstFeature.locator(".user-content-dice-preview").textContent(), "目前會擲：1d6+7（職業等級 7）");
    // 等級表加一欄：內建名稱擋下；數字與骰子混用擋下；改好後存得進去，骰子欄的名稱可以當一項骰子。
    await editor.getByRole("button", { name: "＋新增一欄" }).click();
    const column = editor.locator(".user-subclass-table__column").nth(1);
    await column.locator("input").fill("熟練");
    await editor.locator('input[id$="-3"].user-subclass-table__cell').nth(1).fill("d8");
    await editor.locator('input[id$="-5"].user-subclass-table__cell').nth(1).fill("3");
    await editor.locator(".app-dialog__button--primary").click();
    assert.deepEqual(await editor.evaluate(dialog => Array.from(dialog.querySelectorAll(".user-content-field-message:not([hidden])"), message => message.textContent)),
      ["「熟練」是網站本來就有的名稱，請換一個欄名。", "「熟練」這一欄有數字也有骰子，請統一寫法。"], "a built-in name and a mixed column are refused");
    await column.locator("input").fill("鏽紋骰");
    await editor.locator('input[id$="-5"].user-subclass-table__cell').nth(1).fill("2d6");
    assert.equal(await column.locator(".user-subclass-table__kind").textContent(), "（骰子）");
    await firstFeature.locator('input[id^="user-sc-action-dice-"]').fill("{鏽紋骰}+{職業等級}");
    assert.equal(await firstFeature.locator(".user-content-dice-preview").textContent(), "目前會擲：2d6+7（鏽紋骰 2d6、職業等級 7）");
    await editor.locator(".app-dialog__button--primary").click();
    await editor.waitFor({ state: "detached" });
    const saved = await page.evaluate(() => UserContent.getSubclass("user-sc-rustres1"));
    assert.deepEqual([saved.tableSeq, saved.table.map(item => [item.n, item.label, item.kind, item.values]), saved.features[0].actions[0].dice, saved.features[0].resource, saved.features[0].grants],
      [2, [[1, "鏽紋次數", "number", [{ level: 3, value: 2 }, { level: 10, value: 3 }]], [2, "鏽紋骰", "dice", [{ level: 3, value: "d8" }, { level: 5, value: "2d6" }]]],
        "{鏽紋骰}+{職業等級}", { uses: { kind: "table", column: 1 }, recover: { short: 0, byLevel: [{ level: 7, short: 1 }] } }, undefined],
      "the editor saves the table, resource and buttons");
    // 手機：「顯示在」與四個勾選框排在同一行。
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(() => { void UserContent.openSubclassEditor("user-sc-rustres1"); });
    await editor.waitFor();
    await editor.evaluate(dialog => { dialog.querySelector(".user-subclass-feature").open = true; });
    assert.deepEqual(await editor.evaluate(dialog => {
      const line = dialog.querySelector(".user-content-line--inline");
      // 標籤比勾選框矮：比垂直中線，同一行的中線一樣。
      const tops = [line.querySelector(".user-content-line__label"), ...line.querySelectorAll(".user-content-tick")].map(node => {
        const rect = node.getBoundingClientRect();
        return Math.round((rect.top + rect.bottom) / 2);
      });
      // 長的勾選標籤（「這是補充段落…」「點數池：…」）在標籤裡折行，視窗內容不橫向捲動；勾選框對齊第一行。
      const body = dialog.querySelector(".app-dialog__body");
      const pool = dialog.querySelector('input[id^="user-sc-resource-pool-"]').closest(".user-content-choice");
      const poolBox = pool.querySelector("input").getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(pool);
      const firstLine = Array.from(range.getClientRects()).find(rect => rect.left >= poolBox.right - 1 && rect.width > 2);
      return [tops.length, new Set(tops).size, document.documentElement.scrollWidth <= window.innerWidth, body.scrollWidth <= body.clientWidth,
        Math.abs((poolBox.top + poolBox.bottom) / 2 - (firstLine.top + firstLine.bottom) / 2) <= 2];
    }), [5, 1, true, true, true], "on a phone the hint panels fit on one line and long labels wrap inside the dialog");
    await editor.getByRole("button", { name: "取消" }).click();
    await editor.waitFor({ state: "detached" });
  } finally {
    await page.close();
  }
}

async function verifyUserFeatShare(browser, url) {
  const { context, page, newTab } = await newUiContext(browser, { viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
  const local = { version: 1, feats: [{ id: "user-feat-local001", name: "本機專長", type: "origin", effects: [{ name: "效果", text: "看的人自己的。" }] }] };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.TabletopMode && window.Spellbook);
    const hash = await page.evaluate(state => { applyCharacterWithLibrary(state); return encodeStateToHash(collectShareState()); }, userFeatCharacter());
    await page.evaluate(local => { applyCharacterWithLibrary({ class: "wizard", level: "1", race: "human", background: "sage", "feat-choice-human-origin": "user-feat-local001", __userContent: local }); saveAllFields(); }, local);
    const snapshot = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
    const before = await snapshot();
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.locator("#legal-ack-btn").click();
    assert.deepEqual(await page.evaluate(() => UserContent.getState().feats.map(feat => feat.id)), ["user-feat-nightow1", "user-feat-guard001"], "the share link brings only the used custom feats");
    // 分享頁匯出 JSON 帶連結帶來的作品；內容庫的寫入 API 在分享模式鎖住。
    assert.deepEqual(await page.evaluate(() => [JSON.parse(collectJsonExportText().text).__userContent.feats.map(feat => feat.id),
      UserContent.replaceLibrary({ version: 1, feats: [] }).reason, UserContent.mergeLibrary({ version: 1, feats: [] }).reason, UserContent.clearLibrary(), UserContent.getState().feats.length]),
    [["user-feat-nightow1", "user-feat-guard001"], "locked", "locked", false, 2], "share mode exports the shared feats and blocks library writes");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("derived-feat-fighter-level-4").value,
      document.querySelector("#derived-feat-fighter-level-4-desc .feat-desc-title").textContent]), ["user-feat-guard001", "雙持防禦"], "the shared selection shows the custom feat");
    // 分享模式沒有「自訂內容」總覽的入口（選單「系統」區只剩「加入主畫面」，這裡沒有它，整區收起），API 也開不了。
    await page.locator("#utility-menu-toggle").click();
    assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.getElementById("user-library-btn")).display,
      getComputedStyle(document.querySelector(".utility-menu__system")).display]), ["none", "none"], "share mode has no custom content entry");
    // 正式站可以安裝時：「系統」區只剩「加入主畫面」，橫跨兩欄。
    assert.deepEqual(await page.evaluate(() => {
      const pwa = document.getElementById("pwa-menu-btn");
      pwa.hidden = false;
      const result = [getComputedStyle(document.getElementById("user-library-btn")).display, getComputedStyle(document.getElementById("clear-storage-btn")).display,
        Math.abs(pwa.getBoundingClientRect().width - pwa.parentElement.getBoundingClientRect().width) < 1];
      pwa.hidden = true;
      return result;
    }), ["none", "none", true], "in share mode the install button alone spans the system row");
    await page.locator("#utility-menu-toggle").click();
    await page.evaluate(() => { void UserContent.openLibraryOverview(); void UserContent.openFeatEditor(); });
    assert.equal(await page.locator('.app-dialog[data-variant="user-library-overview"], .app-dialog[data-variant="user-feat-editor"]').count(), 0, "the overview cannot open in share mode");
    // 「查看」開專長詳情（唯讀）。
    await page.locator('[data-feat-choice="human-origin"] .feat-choice-view').click();
    const detail = page.locator('.app-dialog[data-variant="feat-detail"]');
    assert.equal(await detail.locator(".feat-desc-title").textContent(), "<i>夜行者</i>", "share mode can still view a custom feat");
    await detail.locator(".app-dialog__button--primary").click();
    assert.equal(await snapshot(), before, "viewing a shared character never touches the viewer's storage");
    // 另一個分頁改了看的人本機的內容庫：分享頁不受影響（不監聽 storage 事件、只讀頁面記憶體）。
    const otherTab = await newTab();
    await otherTab.goto(url);
    await otherTab.waitForFunction(() => window.UserContent?.getStatus);
    await otherTab.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: [{ id: "user-feat-othertab", name: "別的分頁", type: "general", effects: [{ name: "效果", text: "說明" }] }] }));
    await page.waitForTimeout(200);
    assert.deepEqual(await page.evaluate(() => UserContent.getState().feats.map(feat => feat.id)), ["user-feat-nightow1", "user-feat-guard001"],
      "another tab changing the device library does not reach the share page");
    // 還原看的人本機的內容庫（離開分享模式後要讀回原本那一份）。
    await otherTab.evaluate(local => UserContent.replaceLibrary(local), local);
    await otherTab.close();
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "wizard" && window.UserContent?.getState());
    assert.deepEqual(await page.evaluate(() => UserContent.getState()), fullUserLibrary(local), "leaving share mode restores the viewer's own custom feats");
  } finally {
    await context.close();
  }
}

// 自訂內容庫的匯入與匯出：新版檔案整塊取代（確認視窗列出會被移除與會變回檔案版本的作品、取消不動、要先備份或勾選才按得下）；
// 沒有會被移除的作品時不跳視窗；舊版檔案（沒有 __userContent）只加入、這台裝置有作品時才說明；沒有確認標記的暫存改成只加入；
// 匯入中途失敗時內容庫寫回原樣（舊版暫存沒有內容庫那一格時也不動原內容庫）；確認視窗與匯入都用轉換後的資料；匯出超過 2 MiB 拒絕。
// 自創法術（第 2 步）的存檔路：第 4 版 JSON（自創法術在跑團偏好、沒有 __userContent）轉換後「只加入」內容庫，
// 確認視窗也用轉換後的資料（舊版檔案的提示）；舊分享連結轉換後放進頁面記憶體的內容庫、不寫看的人的內容庫；
// legacyCustomSpellIds 經 autosave、JSON、分享三條路都還原；格式不對整份拒絕；名稱與敘述只當文字顯示。
async function verifyCustomSpellSavePaths(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  const libraryKey = "dnd.userContentLibrary.v1", autoKey = "dndchar_autosave_v1";
  const legacySpell = (spellId, nameZh, extra = {}) => ({ version: 1, spellId, nameZh, level: 1, school: "塑能", castingTime: "action", castingTimeText: "",
    ritual: false, rangeType: "60", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "", duration: "instant",
    durationText: "", concentration: false, description: "造成 1d6 傷害", hidden: false, ...extra });
  const xss = "<img src=x onerror=alert(1)>";
  const v4 = { __saveVersion: 4, class: "wizard", level: "3", race: "human", background: "sage", "spellcasting-ability": "int", "gear-extra": "V4",
    __spellManagement: { version: 2, manual: false, entries: [] }, __wizardSpellbook: { version: 2, spellIds: [], wizardSpellIds: [], manualSpellIds: [] },
    __tabletopActionPreferences: { version: 1, customActions: [], hiddenKeys: [], notes: "舊筆記", customSpells: [
      legacySpell("custom-spell-old1", `舊的${xss}`, { showOnSheet: true, countsAsPrepared: true, description: `敘述${xss}` }),
      legacySpell("custom-spell-old2", "舊的額外", { showOnSheet: true })] } };
  const local = { spellId: "custom-spell-local", nameZh: "本機的", level: 0, school: "防護", castingTime: "action", castingTimeText: "", ritual: false,
    rangeType: "self", rangeFeet: 10, rangeText: "", verbal: true, somatic: false, material: false, materials: "", duration: "instant", durationText: "",
    concentration: false, description: "本機作品", classes: ["wizard"] };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    // 存檔版本轉換（純資料）：4 → 5。
    const migrated = await page.evaluate(data => migrateCharacterState(validateCharacterState(data)), v4);
    assert.equal(migrated.__saveVersion, 5);
    assert.equal(Object.hasOwn(migrated.__tabletopActionPreferences, "customSpells"), false, "custom spells leave the tabletop preferences");
    assert.equal(migrated.__tabletopActionPreferences.notes, "舊筆記");
    assert.deepEqual(migrated.__userContent.spells.map(spell => [spell.spellId, spell.classes.length, Object.hasOwn(spell, "hidden")]),
      [["custom-spell-old1", 8, false], ["custom-spell-old2", 8, false]]);
    assert.deepEqual(migrated.__spellManagement.entries, [{ spellId: "custom-spell-old1", level: 1, spellClass: "wizard" }]);
    assert.deepEqual(migrated.__spellManagement.legacyCustomSpellIds, ["custom-spell-old2"]);
    assert.deepEqual(migrated.__wizardSpellbook.wizardSpellIds, ["custom-spell-old1"]);
    assert.equal(Object.hasOwn(v4.__tabletopActionPreferences, "customSpells"), true, "the migration never edits its input");
    // 第 5 版帶 customSpells、legacyCustomSpellIds 格式不對：整份拒絕。
    const rejects = await page.evaluate(([data, migrated]) => [
      { ...migrated, __tabletopActionPreferences: { ...migrated.__tabletopActionPreferences, customSpells: data.__tabletopActionPreferences.customSpells } },
      { ...migrated, __spellManagement: { ...migrated.__spellManagement, legacyCustomSpellIds: ["fireball"] } },
      { ...migrated, __spellManagement: { ...migrated.__spellManagement, legacyCustomSpellIds: ["custom-spell-a", "custom-spell-a"] } }
    ].map(item => { try { validateCharacterState(item); return false; } catch (_error) { return true; } }), [v4, migrated]);
    assert.deepEqual(rejects, [true, true, true]);
    // 第 4 版 JSON 匯入：舊版檔案「只加入」，本機作品留著；有本機作品時先說明。
    await page.evaluate(spell => { UserContent.replaceLibrary({ version: 1, feats: [], spells: [spell] }); applyStateObject({ class: "fighter", level: "2" }); saveAllFields(); }, local);
    await page.locator("#import-json-file").setInputFiles({ name: "v4.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(v4)) });
    const legacyNotice = page.locator(".app-dialog", { hasText: "這是舊版網站的檔案" });
    await legacyNotice.waitFor();
    await Promise.all([page.waitForEvent("load"), legacyNotice.getByRole("button", { name: "確認匯入", exact: true }).click()]);
    await page.waitForFunction(() => document.getElementById("gear-extra")?.value === "V4" && !autosaveRestoreBlocked && !autosaveClearing);
    const imported = await page.evaluate(([libraryKey, autoKey]) => ({
      library: JSON.parse(dndStorage.getItem(libraryKey)).spells.map(spell => spell.spellId),
      prefs: Object.hasOwn(JSON.parse(dndStorage.getItem("dnd.tabletopActionPreferences.v1")), "customSpells"),
      players: SpellManagement.getPlayerEntries().map(entry => entry.spellId), legacy: SpellManagement.getLegacySpellIds(),
      autosave: JSON.parse(dndStorage.getItem(autoKey)).__spellManagement.legacyCustomSpellIds
    }), [libraryKey, autoKey]);
    assert.deepEqual(imported, { library: ["custom-spell-local", "custom-spell-old1", "custom-spell-old2"], prefs: false,
      players: ["custom-spell-old1"], legacy: ["custom-spell-old2"], autosave: ["custom-spell-old2"] }, "a version-4 JSON merges its converted custom spells");
    // 使用者的名稱與敘述只當文字：法術頁、準備視窗、總覽都沒有 HTML。
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); showTab("spells"); });
    assert.equal(await page.locator("#tab-spells img").count(), 0);
    await page.locator('[data-spell-read="custom-spell-old1"]').click();
    const detail = page.getByRole("dialog", { name: `舊的${xss}`, exact: true });
    await detail.waitFor();
    assert.equal(await detail.locator("img").count(), 0, "spell detail shows the name and description as text");
    assert.match(await detail.innerText(), /敘述<img src=x onerror=alert\(1\)>/);
    await detail.getByRole("button", { name: "關閉", exact: true }).click();
    await page.evaluate(() => { UserContent.openLibraryOverview(); });
    const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
    await overview.waitFor();
    assert.equal(await overview.locator("img").count(), 0);
    assert.match(await overview.locator('[data-spell-id="custom-spell-old2"]').innerText(), /額外法術（舊資料）/);
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    // 三條路：autosave 重新整理、JSON 匯出再匯入、分享連結都還原額外法術（舊資料）。
    await page.reload();
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries && !autosaveRestoreBlocked);
    assert.deepEqual(await page.evaluate(() => SpellManagement.getLegacySpellIds()), ["custom-spell-old2"], "autosave restores legacy extras");
    const exported = await page.evaluate(() => JSON.parse(collectJsonExportText().text));
    assert.deepEqual(exported.__spellManagement.legacyCustomSpellIds, ["custom-spell-old2"]);
    await page.evaluate(() => { SpellManagement.setLegacySpellIds([]); saveAllFields(); });
    await Promise.all([page.waitForEvent("load"), page.locator("#import-json-file").setInputFiles({ name: "v5.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported)) })]);
    await page.waitForFunction(() => window.SpellManagement?.getEntries && !autosaveRestoreBlocked && !autosaveClearing && !sessionStorage.getItem("dnd.pendingJsonImport.v1"));
    assert.deepEqual(await page.evaluate(() => SpellManagement.getLegacySpellIds()), ["custom-spell-old2"], "JSON restores legacy extras");
    const shareHash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const libraryBefore = await page.evaluate(key => dndStorage.getItem(key), libraryKey);
    await page.goto(`${url}${shareHash}`);
    await page.waitForFunction(() => window.SHARE_MODE === true && !autosaveSuspended);
    assert.deepEqual(await page.evaluate(() => [SpellManagement.getLegacySpellIds(), UserContent.getSpells().map(spell => spell.spellId).sort()]),
      [["custom-spell-old2"], ["custom-spell-old1", "custom-spell-old2"]], "share restores legacy extras with only the used spells");
    // 舊分享連結（第 4 版，自創法術在跑團偏好）：轉換後放進頁面記憶體的內容庫；看的人本機的內容庫不讀不寫。
    const oldHash = await page.evaluate(async data => `#s2=${bytesToBase64Url(await compressJson(JSON.stringify({ ...data, __shareStateVersion: 1 })))}`, v4);
    await page.goto(url);
    await page.goto(`${url}${oldHash}`);
    await page.waitForFunction(() => window.SHARE_MODE === true && !autosaveSuspended);
    assert.deepEqual(await page.evaluate(() => [UserContent.getSpells().map(spell => spell.spellId), SpellManagement.getPlayerEntries().map(entry => entry.spellId),
      SpellManagement.getLegacySpellIds(), Object.hasOwn(TabletopMode.getTabletopActionPreferences(), "customSpells")]),
      [["custom-spell-old1", "custom-spell-old2"], ["custom-spell-old1"], ["custom-spell-old2"], false], "an old share link converts its custom spells");
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && !autosaveRestoreBlocked);
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), libraryKey), libraryBefore, "share pages never write the viewer's library");
    console.log("Custom spell save paths: 4→5 migration, v5 rejections, version-4 JSON merge, text-only names, autosave/JSON/share legacy extras and old share links passed.");
  } finally {
    await page.context().close();
  }
}

async function verifyUserLibraryImport(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  const libraryKey = "dnd.userContentLibrary.v1", autoKey = "dndchar_autosave_v1", pendingKey = "dnd.pendingJsonImport.v1";
  const feat = (id, name, text = "說明") => ({ id: `user-feat-${id}`, name, type: "general", effects: [{ name: "效果", text }] });
  const keep = feat("keep0001", "留著"), gone = feat("gone0001", "會刪掉"), edited = feat("edit0001", "改過的", "本機改過"), fresh = feat("new00001", "檔案帶來");
  const migratedFeat = feat("migrate1", "轉換加的");
  const fileFeats = [keep, { ...edited, effects: [{ name: "效果", text: "備份時的" }] }, fresh];
  const file = (marker, extra = {}) => ({ class: "wizard", level: "3", race: "human", background: "sage", "gear-extra": marker, ...extra });
  // 匯入途中套用角色失敗（gear-extra 是 Boom）；第 3 版、gear-extra 是 Migrate 的檔案，轉換時在 __userContent 加一個專長。
  await page.addInitScript(migrated => {
    window.addEventListener("DOMContentLoaded", () => {
      const apply = window.applyStateObject;
      window.applyStateObject = data => { if (data?.["gear-extra"] === "Boom") throw new Error("import apply blocked"); return apply(data); };
      const migrate = window.migrateCharacterState;
      window.migrateCharacterState = data => {
        const result = migrate(data);
        return data?.__saveVersion === 3 && data["gear-extra"] === "Migrate" && result.__userContent
          ? { ...result, __userContent: { ...result.__userContent, feats: [...result.__userContent.feats, migrated] } } : result;
      };
    });
  }, migratedFeat);
  const seed = async (feats, marker = "Original") => {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(([feats, marker]) => {
      sessionStorage.removeItem("dnd.pendingJsonImport.v1");
      autosaveRestoreBlocked = false;
      UserContent.replaceLibrary(feats === null ? undefined : { version: 1, feats });
      applyStateObject({ class: "fighter", level: "4", "gear-extra": marker });
      saveAllFields();
    }, [feats, marker]);
  };
  const stored = key => page.evaluate(key => dndStorage.getItem(key), key);
  const storedLibrary = async () => JSON.parse(await stored(libraryKey) || "null");
  const upload = data => page.locator("#import-json-file").setInputFiles({ name: "import.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  const waitImported = marker => page.waitForFunction(marker => document.getElementById("gear-extra")?.value === marker && !autosaveRestoreBlocked && !autosaveClearing, marker);
  const importDirectly = async data => { await Promise.all([page.waitForEvent("load"), upload(data)]); await waitImported(data["gear-extra"]); };
  const confirmDialog = page.locator('.app-dialog[data-variant="user-library-import"]');
  const confirmButton = confirmDialog.locator(".app-dialog__button--danger");
  try {
    // 有作品會被移除：依類別列出，同編號但內容不同的另列「會換成檔案裡的版本」；「確認匯入」一開始停用。
    await seed([keep, gone, edited]);
    const before = { library: await stored(libraryKey), autosave: await stored(autoKey) };
    const incoming = file("Imported-A", { __userContent: { version: 1, feats: fileFeats } });
    await upload(incoming);
    await confirmDialog.waitFor();
    assert.deepEqual(await confirmDialog.evaluate(dialog => ({
      title: dialog.querySelector("h2").textContent,
      groups: Array.from(dialog.querySelectorAll(".user-library-group"), group => [group.querySelector(".user-library-group__title").textContent,
        Array.from(group.querySelectorAll("li"), item => item.textContent)]),
      confirmDisabled: dialog.querySelector(".app-dialog__button--danger").disabled,
      transient: dialog.querySelector("#user-library-skip-backup").dataset.stateTransient,
      focus: document.activeElement?.textContent })),
    { title: "匯入後會移除自訂內容", groups: [["專長（1）", ["會刪掉"]], ["會換成檔案裡的版本（1）", ["改過的（專長）"]]], confirmDisabled: true, transient: "true", focus: "取消" },
    "the confirmation lists removed and changed works and starts with the import button disabled");
    // 取消：什麼都沒動。
    await confirmDialog.getByRole("button", { name: "取消", exact: true }).click();
    await confirmDialog.waitFor({ state: "detached" });
    assert.deepEqual([await stored(libraryKey), await stored(autoKey), await page.evaluate(key => sessionStorage.getItem(key), pendingKey), await page.locator("#gear-extra").inputValue()],
      [before.library, before.autosave, null, "Original"], "cancelling the confirmation leaves the library, the character and the staging untouched");
    // 勾「我不需要備份」才按得下；取消勾選又停用。
    await upload(incoming);
    await confirmDialog.waitFor();
    await confirmDialog.locator("#user-library-skip-backup").check();
    assert.equal(await confirmButton.isDisabled(), false, "skipping the backup enables the import");
    await confirmDialog.locator("#user-library-skip-backup").uncheck();
    assert.equal(await confirmButton.isDisabled(), true, "unticking disables it again");
    // 先匯出目前的備份：下載完整備份（含整個內容庫）之後才按得下。
    const [download] = await Promise.all([page.waitForEvent("download"), confirmDialog.getByRole("button", { name: "先匯出目前的備份", exact: true }).click()]);
    const backup = JSON.parse(await fs.promises.readFile(await download.path(), "utf8"));
    assert.deepEqual(backup.__userContent.feats.map(item => item.id), [keep.id, gone.id, edited.id], "the backup button exports the whole current library");
    assert.deepEqual([await confirmButton.isDisabled(), await confirmDialog.locator(".user-library-done").isVisible(), await confirmDialog.locator("#user-library-skip-backup").isVisible()],
      [false, true, false], "after the backup the import is enabled");
    await Promise.all([page.waitForEvent("load"), confirmButton.click()]);
    await waitImported("Imported-A");
    assert.deepEqual(await storedLibrary(), fullUserLibrary({ feats: fileFeats }), "a new file replaces the whole library");
    assert.equal(Object.hasOwn(JSON.parse(await stored(autoKey)), "__userContent"), false, "the imported autosave still holds no library");

    // 沒有會被移除或改變的作品：不跳視窗，照現有流程匯入，內容庫換成檔案裡的。
    const more = [...fileFeats, feat("more0001", "再多一個")];
    await importDirectly(file("Imported-B", { __userContent: { version: 1, feats: more } }));
    assert.deepEqual((await storedLibrary()).feats.map(item => item.id), more.map(item => item.id), "a file that only adds works imports without the confirmation");

    // 舊版網站的檔案（沒有 __userContent）：這台裝置有作品時先說明，內容庫只加不減，角色照換。
    const legacyNotice = page.getByRole("alertdialog", { name: "這是舊版網站的檔案", exact: true });
    const libraryBeforeLegacy = await stored(libraryKey);
    await upload(file("Imported-C"));
    await legacyNotice.waitFor();
    assert.match(await legacyNotice.innerText(), /你的自訂內容會保留，只加入檔案裡的/u);
    await Promise.all([page.waitForEvent("load"), legacyNotice.getByRole("button", { name: "確認匯入", exact: true }).click()]);
    await waitImported("Imported-C");
    assert.equal(await stored(libraryKey), libraryBeforeLegacy, "a legacy file keeps the library as it was");
    // 第 3 版的舊檔、內容庫是空的：不說明，直接匯入。
    await page.evaluate(() => UserContent.replaceLibrary(undefined));
    await importDirectly(file("Imported-D", { __saveVersion: 3 }));
    assert.deepEqual(await storedLibrary(), fullUserLibrary(), "a legacy file into an empty library needs no notice");

    // 空的內容庫匯出的檔案：一樣整塊取代，本機的作品全部列出；匯入後內容庫是空的。
    await seed([keep]);
    await upload(file("Imported-E", { __userContent: { version: 1 } }));
    await confirmDialog.waitFor();
    assert.deepEqual(await confirmDialog.locator(".user-library-group li").allTextContents(), ["留著"]);
    await confirmDialog.locator("#user-library-skip-backup").check();
    await Promise.all([page.waitForEvent("load"), confirmButton.click()]);
    await waitImported("Imported-E");
    assert.deepEqual(await storedLibrary(), fullUserLibrary(), "importing a file with an empty library empties it");

    // 沒有 libraryConfirmed 標記的暫存（舊版頁面發起的）：內容庫改成只加入。
    await seed([keep]);
    await page.evaluate(([key, data]) => sessionStorage.setItem(key, JSON.stringify({ version: 1, id: "old-page-staging", data,
      previous: Object.fromEntries(APP_STORAGE_KEYS.map(name => [name, dndStorage.getItem(name)])) })), [pendingKey, file("Imported-F", { __userContent: { version: 1, feats: [fresh] } })]);
    await page.goto(url);
    await waitImported("Imported-F");
    assert.deepEqual((await storedLibrary()).feats.map(item => item.id), [keep.id, fresh.id], "staging without the confirmation marker merges instead of replacing");

    // 匯入中途失敗：內容庫寫回原樣（新版暫存帶著內容庫那一格）。
    await seed([keep, gone]);
    const libraryBeforeFailure = await stored(libraryKey);
    await upload(file("Boom", { __userContent: { version: 1, feats: [fresh] } }));
    await confirmDialog.waitFor();
    await confirmDialog.locator("#user-library-skip-backup").check();
    await Promise.all([page.waitForEvent("load"), confirmButton.click()]);
    await page.waitForFunction(() => autosaveRestoreBlocked === true);
    assert.deepEqual([await stored(libraryKey), JSON.parse(await page.evaluate(key => sessionStorage.getItem(key), pendingKey)).previous[libraryKey],
      await page.evaluate(() => UserContent.getState().feats.length)],
    [libraryBeforeFailure, libraryBeforeFailure, 2], "a failed import writes the library back and keeps its copy in the staging");
    // 舊版頁面的暫存沒有內容庫那一格：失敗時原內容庫照樣不變，也不算暫存格式錯誤。
    await page.evaluate(([key, data]) => sessionStorage.setItem(key, JSON.stringify({ version: 1, id: "old-page-failure", data,
      previous: Object.fromEntries(APP_STORAGE_KEYS.map(name => [name, dndStorage.getItem(name)])) })), [pendingKey, file("Boom", { __userContent: { version: 1, feats: [fresh] } })]);
    await page.goto(url);
    await page.waitForFunction(() => autosaveRestoreBlocked === true);
    assert.equal(await stored(libraryKey), libraryBeforeFailure, "an old staging copy without the library slot never damages the library");

    // 確認視窗與匯入都用轉換後的資料：轉換加進來的專長不算「會被移除」，匯入後也在內容庫裡。
    await seed([keep, migratedFeat]);
    await importDirectly(file("Migrate", { __saveVersion: 3, __userContent: { version: 1, feats: [keep] } }));
    assert.deepEqual((await storedLibrary()).feats.map(item => item.id), [keep.id, migratedFeat.id], "the confirmation and the import compare the migrated data");

    // 匯出超過 2 MiB：不下載，說明是哪一類太多。
    await seed([keep]);
    const exportTooLarge = await page.evaluate(() => {
      // 用還沒實作的物品（每筆較大）湊出超過 2 MiB；自創法術有正式上限，50 個全滿也不到。
      const items = Array.from({ length: 40 }, (_, index) => ({ id: `user-item-big${index}`, text: "字".repeat(18500) }));
      dndStorage.setItem("dnd.userContentLibrary.v1", JSON.stringify({ version: 1, feats: UserContent.getState().feats, items }));
      UserContent.load();
      const result = collectJsonExportText();
      return { text: result.text, sizes: result.tooLarge?.sizes.map(size => [size.kind, size.count]), downloaded: downloadStateAsJson() };
    });
    assert.deepEqual(exportTooLarge, { text: null, sizes: [["items", 40], ["feats", 1]], downloaded: false }, "an export over 2 MiB is refused");
    const tooLarge = page.getByRole("dialog", { name: "無法匯出 JSON", exact: true });
    assert.match(await tooLarge.innerText(), /物品 40 個：約 2\.\d MiB[\s\S]*請先刪掉一些用不到的作品/u, "the refusal names the kind that is too large");
    await tooLarge.getByRole("button", { name: "知道了", exact: true }).click();
    await page.evaluate(() => UserContent.replaceLibrary(undefined));
  } finally {
    await page.close();
  }
}

// 內容庫的版本與多分頁：較新版本或驗證不過的內容庫不寫入（編輯停用、匯入擋下、匯出不帶）；其他分頁改了內容庫時重掛，
// 編輯中的那一筆被存過或刪了時先提示、儲存時問放棄或覆蓋；清除紀錄預設留下內容庫；開發中的舊 autosave 只在內容庫是空的時併入一次。
async function verifyUserLibraryTabs(browser, url) {
  const { context, page, newTab } = await newUiContext(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const libraryKey = "dnd.userContentLibrary.v1", autoKey = "dndchar_autosave_v1";
  const feat = (id, name, text = "說明") => ({ id: `user-feat-${id}`, name, type: "general", effects: [{ name: "效果", text }] });
  const keep = feat("tabs0001", "雙持防禦");
  const stored = key => page.evaluate(key => dndStorage.getItem(key), key);
  const editor = page.locator('.app-dialog[data-variant="user-feat-editor"]');
  const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
  const openOverview = async () => {
    await page.click("#utility-menu-toggle");
    await page.click("#user-library-btn");
    await overview.waitFor();
  };
  const notice = editor.locator("#user-feat-library-notice");
  const ready = () => page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries && document.getElementById("class").value === "fighter");
  const openEditor = async id => {
    await page.evaluate(id => { void UserContent.openFeatEditor(id); }, id);
    await editor.waitFor();
  };
  const changed = page.getByRole("alertdialog", { name: "這筆內容已在其他分頁改變", exact: true });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(keep => { UserContent.replaceLibrary({ version: 1, feats: [keep] }); applyStateObject({ class: "fighter", level: "4", "manual-feat-management": true }); saveAllFields(); }, keep);
    await page.goto(url);
    await ready();
    const other = await newTab();
    await other.goto(url);
    await other.waitForFunction(() => window.UserContent?.getStatus);

    // 其他分頁新增專長：這一頁不必重新整理就掛上。
    await other.evaluate(([keep, added]) => UserContent.replaceLibrary({ version: 1, feats: [keep, added] }), [keep, feat("tabs0002", "別頁新增")]);
    await page.waitForFunction(() => Boolean(getFeatRules("user-feat-tabs0002")));
    // 編輯中的那一筆在其他分頁存過：上方灰框提示；儲存時問，選「覆蓋」寫入這裡的內容（只改這一筆，別頁新增的照留）。
    await openEditor(keep.id);
    await other.evaluate(keep => UserContent.replaceLibrary({ version: 1, feats: [{ ...keep, name: "別頁改名" }, ...UserContent.getState().feats.slice(1)] }), keep);
    await notice.waitFor();
    assert.match(await notice.textContent(), /這個專長剛在其他分頁儲存過/u, "an edit saved in another tab shows a notice");
    assert.equal(await notice.evaluate(node => node.classList.contains("user-library-banner--info")), true);
    await page.fill("#user-feat-name", "這頁的名字");
    await editor.locator(".app-dialog__button--primary").click();
    await changed.waitFor();
    await changed.getByRole("button", { name: "覆蓋", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(JSON.parse(await stored(libraryKey)).feats.map(item => item.name), ["這頁的名字", "別頁新增"], "overwrite keeps this tab's edit and only that feat");
    // 再一次，選「放棄我的修改」：視窗關掉，用另一個分頁存的內容。
    await openEditor(keep.id);
    await other.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: [{ ...UserContent.getState().feats[0], name: "別頁再改" }, UserContent.getState().feats[1]] }));
    await notice.waitFor();
    await page.fill("#user-feat-name", "不要了");
    await editor.locator(".app-dialog__button--primary").click();
    await changed.waitFor();
    await changed.getByRole("button", { name: "放棄我的修改", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual([JSON.parse(await stored(libraryKey)).feats[0].name, await page.evaluate(id => getFeatName(id), keep.id)], ["別頁再改", "別頁再改"],
      "discarding keeps the other tab's version");
    // 另一個分頁刪了它：提示「刪除了」，儲存時可以「存回去」。
    await openEditor(keep.id);
    await other.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: UserContent.getState().feats.slice(1) }));
    await notice.waitFor();
    assert.match(await notice.textContent(), /這個專長剛在其他分頁刪除了/u);
    await editor.locator(".app-dialog__button--primary").click();
    const deleted = page.getByRole("alertdialog", { name: "這筆內容已在其他分頁刪除", exact: true });
    await deleted.waitFor();
    await deleted.getByRole("button", { name: "存回去", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(JSON.parse(await stored(libraryKey)).feats.map(item => [item.id, item.name]), [["user-feat-tabs0002", "別頁新增"], [keep.id, "別頁再改"]], "keeping it saves it back");
    // 沒收到 storage 事件也不會蓋掉別人的版本：儲存時重讀那一格比對。
    await openEditor(keep.id);
    await page.evaluate(([key, keep]) => {
      const library = JSON.parse(dndStorage.getItem(key));
      library.feats = library.feats.map(item => item.id === keep.id ? { ...item, name: "悄悄改" } : item);
      dndStorage.setItem(key, JSON.stringify(library));
    }, [libraryKey, keep]);
    await editor.locator(".app-dialog__button--primary").click();
    await changed.waitFor();
    await changed.getByRole("button", { name: "放棄我的修改", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.equal(JSON.parse(await stored(libraryKey)).feats.find(item => item.id === keep.id).name, "悄悄改", "the save re-reads the library even without a storage event");

    // 另一個分頁（新版網站）寫了較新版本的內容庫：這一頁不寫入、不重掛；編輯視窗黃框、儲存與刪除停用。
    // 視窗開著時黃框已經說明，不另外跳 toast（會蓋住視窗底部的按鈕）。
    const statusToasts = () => page.evaluate(() => Array.from(document.querySelectorAll('#app-toast .app-toast[data-variant="user-library-status"]'), toast => toast.textContent));
    // 總覽開著時：其他分頁新增專長就重畫；其他分頁寫成較新版本時黃框出現，「編輯」「＋新增」「從 JSON 檔加入」立刻停用、清單照舊、不跳 toast；
    // 讀得懂了再恢復。
    await openOverview();
    const overviewNames = () => overview.locator(".user-library-item__name").allTextContents();
    const mergeButton = overview.getByRole("button", { name: "從 JSON 檔加入", exact: true });
    const beforeOverview = await stored(libraryKey);
    await other.evaluate(added => UserContent.replaceLibrary({ version: 1, feats: [...UserContent.getState().feats, added] }), feat("tabs0003", "總覽開著時新增"));
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.app-dialog[data-variant="user-library-overview"] .user-library-item__name'), node => node.textContent)
      .includes("總覽開著時新增"));
    const listed = await overviewNames();
    const readable = await stored(libraryKey);
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [libraryKey, JSON.stringify({ version: 2, feats: "新版的格式" })]);
    await page.waitForFunction(() => !document.querySelector('.app-dialog[data-variant="user-library-overview"] .user-library-banner').hidden);
    assert.deepEqual([await mergeButton.isDisabled(), await overview.locator(".user-library-item__edit").evaluateAll(buttons => buttons.length > 0 && buttons.every(button => button.disabled)),
      await overview.locator('[data-kind="feats"] .user-content-add').isDisabled(), (await statusToasts()).length, await overviewNames()],
    [true, true, true, 0, listed], "an unreadable library disables the open overview at once, keeps the loaded list and shows no toast over it");
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [libraryKey, readable]);
    await page.waitForFunction(() => document.querySelector('.app-dialog[data-variant="user-library-overview"] .user-library-banner').hidden);
    assert.deepEqual([await mergeButton.isDisabled(), await overview.locator('[data-kind="feats"] .user-content-add').isDisabled()], [false, false], "a readable library enables the overview again");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    await overview.waitFor({ state: "detached" });
    // 回到這一段之前的內容庫（後面的案例照原本的兩個專長算）。
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [libraryKey, beforeOverview]);
    await page.waitForFunction(() => UserContent.getState().feats.length === 2);
    await openEditor(keep.id);
    const newer = JSON.stringify({ version: 2, feats: "新版的格式" });
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [libraryKey, newer]);
    await page.waitForFunction(() => !document.getElementById("user-feat-library-notice")?.hidden
      && document.getElementById("user-feat-library-notice").textContent.includes("較新版本"));
    assert.deepEqual([await editor.locator(".app-dialog__button--primary").isDisabled(), await editor.locator(".user-content-delete").isDisabled(),
      await page.evaluate(() => UserContent.getState().feats.length), (await statusToasts()).length],
    [true, true, 2, 0], "a newer library disables saving, keeps the loaded content and shows no toast over the open editor");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => [UserContent.replaceLibrary({ version: 1, feats: [] }).reason, UserContent.mergeLibrary({ version: 1, feats: [] }).reason,
      collectJsonExportText().libraryOmitted, Object.hasOwn(JSON.parse(collectJsonExportText().text), "__userContent")]),
    ["newer", "newer", true, false], "writes are refused and the export leaves the library out");
    assert.equal(await stored(libraryKey), newer, "the newer library is never overwritten");
    // 沒有視窗開著時在背景偵測到（先讀得懂、再變成較新版本）：跳一次 toast。
    const valid = JSON.stringify({ version: 1, feats: [keep] });
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [libraryKey, valid]);
    await page.waitForFunction(() => UserContent.getStatus().readable);
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [libraryKey, newer]);
    await page.waitForFunction(() => UserContent.getStatus().reason === "newer");
    await page.waitForFunction(() => document.querySelector('#app-toast .app-toast[data-variant="user-library-status"]')?.textContent);
    assert.deepEqual(await statusToasts(), ["自訂內容是較新版本的網站存的，請重新整理頁面。"], "detected in the background with no dialog open, the toast shows once");
    // 重新開頁也一樣：開頁時跳一次 toast；打開總覽後黃框說明、toast 收掉，記憶體裡沒有作品時寫「讀不懂，先不列出」（不說「還沒有」），
    // 「＋新增」「從 JSON 檔加入」停用、編輯視窗開不了；匯入 JSON 擋下。
    await page.goto(url);
    await ready();
    await page.waitForFunction(() => document.querySelector('#app-toast .app-toast[data-variant="user-library-status"]')?.textContent);
    assert.deepEqual(await statusToasts(), ["自訂內容是較新版本的網站存的，請重新整理頁面。"], "opening the page with a newer library shows the toast once");
    await openOverview();
    assert.deepEqual(await statusToasts(), [], "opening the overview clears the toast so it does not cover the buttons");
    assert.deepEqual(await overview.evaluate(dialog => [dialog.querySelector(".user-library-banner").hidden, dialog.querySelector(".user-library-banner").textContent.includes("較新版本"),
      dialog.querySelector(".user-library-empty")?.textContent, dialog.querySelector(".user-content-add").disabled,
      Array.from(dialog.querySelectorAll(".app-dialog__actions button")).find(button => button.textContent === "從 JSON 檔加入").disabled]),
    [false, true, "讀不懂，先不列出。", true, true], "the overview shows the notice, never calls the library empty and disables adding");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await page.evaluate(() => UserContent.openFeatEditor()), false);
    await page.locator("#import-json-file").setInputFiles({ name: "import.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ class: "wizard", __userContent: { version: 1, feats: [] } })) });
    const failure = page.getByRole("dialog", { name: "JSON 匯入失敗", exact: true });
    await failure.waitFor();
    assert.match(await failure.innerText(), /較新版本的網站存的.*重新整理之前不能匯入 JSON。原角色尚未清除/su, "importing is blocked while the library is unreadable");
    await failure.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await stored(libraryKey), newer);
    // 驗證不過（壞掉）的內容庫：同一套處理；清除紀錄勾「同時刪除自訂內容」才刪。
    await page.evaluate(key => dndStorage.setItem(key, "{壞掉"), libraryKey);
    await page.goto(url);
    await ready();
    assert.deepEqual(await page.evaluate(() => [UserContent.getStatus().reason, UserContent.replaceLibrary(undefined).reason]), ["invalid", "invalid"]);
    assert.equal(await stored(libraryKey), "{壞掉", "an invalid library is never overwritten");
    const clearDialog = page.getByRole("alertdialog", { name: "清除本機角色紀錄", exact: true });
    await page.evaluate(() => document.getElementById("clear-storage-btn").click());
    await clearDialog.waitFor();
    assert.equal(await clearDialog.locator(".user-library-clear label").textContent(), "同時刪除自訂內容（目前讀不懂）");
    await clearDialog.locator("#clear-user-library").check();
    await Promise.all([page.waitForEvent("load"), clearDialog.getByRole("button", { name: "清除紀錄", exact: true }).click()]);
    await page.waitForFunction(() => window.UserContent?.getStatus);
    assert.deepEqual([await stored(libraryKey), await page.evaluate(() => UserContent.getStatus().reason)], [null, null], "clearing with the box ticked removes an unreadable library");

    // 清除紀錄：預設不勾，內容庫留下；勾了才刪；沒有作品時不顯示這個勾選框。
    await page.evaluate(keep => { UserContent.replaceLibrary({ version: 1, feats: [keep] }); applyStateObject({ class: "fighter", level: "4" }); saveAllFields(); }, keep);
    await page.evaluate(() => document.getElementById("clear-storage-btn").click());
    await clearDialog.waitFor();
    assert.deepEqual([await clearDialog.locator(".user-library-clear label").textContent(), await clearDialog.locator("#clear-user-library").isChecked(),
      await clearDialog.locator("#clear-user-library").getAttribute("data-state-transient"), (await clearDialog.innerText()).includes("自訂內容（自訂專長、子職、自創法術）預設保留")],
    ["同時刪除自訂內容（專長 1 個）", false, "true", true], "clear records offers deleting the library, unticked by default");
    await Promise.all([page.waitForEvent("load"), clearDialog.getByRole("button", { name: "清除紀錄", exact: true }).click()]);
    await page.waitForFunction(() => window.UserContent?.getStatus);
    assert.deepEqual([await stored(autoKey), JSON.parse(await stored(libraryKey)).feats.map(item => item.id)], [null, [keep.id]], "clear records keeps the library by default");
    await page.evaluate(() => document.getElementById("clear-storage-btn").click());
    await clearDialog.waitFor();
    await clearDialog.locator("#clear-user-library").check();
    await Promise.all([page.waitForEvent("load"), clearDialog.getByRole("button", { name: "清除紀錄", exact: true }).click()]);
    await page.waitForFunction(() => window.UserContent?.getStatus);
    assert.equal(await stored(libraryKey), null, "ticking the box removes the library too");
    await page.evaluate(() => document.getElementById("clear-storage-btn").click());
    await clearDialog.waitFor();
    assert.equal(await clearDialog.locator(".user-library-clear").count(), 0, "an empty library needs no checkbox");
    await clearDialog.getByRole("button", { name: "保留紀錄", exact: true }).click();

    // 開發中的本機 autosave 帶著舊 __userContent：內容庫是空的時併入一次，之後存檔就不再寫這個欄位；內容庫已有作品時不併入。
    const legacy = { version: 1, feats: [feat("legacy01", "舊存檔的")] };
    // 先停掉離開頁面時的自動儲存，手寫的舊存檔才不會被蓋掉。
    await page.evaluate(([key, legacy]) => { cancelPendingAutosaveForClear(); dndStorage.setItem(key, JSON.stringify({ class: "fighter", level: "4", __saveVersion: 4, __userContent: legacy })); }, [autoKey, legacy]);
    await page.goto(url);
    await ready();
    assert.deepEqual(await page.evaluate(() => { saveAllFields(); return [UserContent.getState().feats.map(item => item.id), Object.hasOwn(JSON.parse(dndStorage.getItem("dndchar_autosave_v1")), "__userContent")]; }),
      [["user-feat-legacy01"], false], "an old autosave's custom feats move into an empty library once");
    await page.evaluate(([key, keep, legacy]) => {
      cancelPendingAutosaveForClear();
      UserContent.replaceLibrary({ version: 1, feats: [keep] });
      dndStorage.setItem(key, JSON.stringify({ class: "fighter", level: "4", __saveVersion: 4, __userContent: { version: 1, feats: [{ ...legacy.feats[0], id: "user-feat-legacy02" }] } }));
    }, [autoKey, keep, legacy]);
    await page.goto(url);
    await ready();
    assert.deepEqual(await page.evaluate(() => UserContent.getState().feats.map(item => item.id)), [keep.id], "an old autosave never merges into a library that has works");
  } finally {
    await context.close();
  }
}

// 內容庫的版本轉換（user-content.js 的 LIBRARY_MIGRATIONS，純 Node）：把程式換成假的第 2 版（加一個第 1 版 → 第 2 版的轉換）載入，
// 第 1 版的資料（舊備份、舊分享連結）先轉換再驗證、轉換不改傳入的資料；比程式新的是 newer；少了轉換、版本不是正整數都讀不懂。
function verifyUserLibraryMigrations() {
  const source = fs.readFileSync(path.join(__dirname, "user-content.js"), "utf8");
  const load = (replacements) => {
    let code = source;
    for (const [from, to] of replacements) {
      assert(code.includes(from), `user-content.js still has: ${from}`);
      code = code.replace(from, to);
    }
    const context = { window: { getFeatTypes: () => ["origin", "general", "style", "epic"] }, console };
    vm.createContext(context);
    vm.runInContext(code, context, { filename: "user-content.js" });
    return context.window.UserContent;
  };
  const plain = value => JSON.parse(JSON.stringify(value));
  const feat = { id: "user-feat-migrate1", name: "舊版", type: "general", effects: [{ name: "效果", text: "說明" }] };
  // 目前的程式：第 1 版、沒有轉換。
  const current = load([]);
  assert.equal(current.VERSION, 1);
  assert.deepEqual(["ok", "newer", "invalid", "invalid"].map((_, index) => current.inspectLibrary([{ version: 1, feats: [feat] }, { version: 2, feats: [] },
    { version: 0, feats: [] }, { version: 1.5, feats: [] }][index]).status), ["ok", "newer", "invalid", "invalid"], "only whole versions from 1 up to the current one are readable");
  // 假的第 2 版：轉換在每個專長名稱後面加「二」。
  const migration = "Object.freeze({ 1: library => ({ ...library, feats: (library.feats || []).map(item => ({ ...item, name: `${item.name}二` })) }) })";
  const v2 = load([["const VERSION = 1;", "const VERSION = 2;"], ["const LIBRARY_MIGRATIONS = Object.freeze({});", `const LIBRARY_MIGRATIONS = ${migration};`]]);
  const old = { version: 1, feats: [feat], companions: [{ id: "user-pet-aaaaaaaa" }] };
  const before = JSON.stringify(old);
  const inspected = v2.inspectLibrary(old);
  assert.equal(inspected.status, "ok", "a version 1 library is migrated, then validated");
  assert.deepEqual(plain(inspected.library), { version: 2, feats: [{ ...feat, name: "舊版二" }], subclasses: [], races: [], spells: [], items: [], backgrounds: [], classOptions: [],
    companions: [{ id: "user-pet-aaaaaaaa" }] }, "the migration runs and unknown kinds are kept");
  assert.equal(JSON.stringify(old), before, "the migration returns a new object and leaves the input untouched");
  assert.equal(v2.inspectLibrary({ version: 2, feats: [feat] }).status, "ok");
  assert.equal(v2.inspectLibrary({ version: 3, feats: [] }).status, "newer");
  // 第 3 版的程式少了第 2 版 → 第 3 版的轉換：第 1、2 版都讀不懂（不會悄悄當成空的）。
  const v3 = load([["const VERSION = 1;", "const VERSION = 3;"], ["const LIBRARY_MIGRATIONS = Object.freeze({});", `const LIBRARY_MIGRATIONS = ${migration};`]]);
  assert.deepEqual([v3.inspectLibrary({ version: 1, feats: [] }).status, v3.inspectLibrary({ version: 2, feats: [] }).status], ["invalid", "invalid"],
    "a missing migration step makes the library unreadable");
  console.log("User library migrations: old versions migrate before validation, inputs stay untouched, missing steps are unreadable (no browser).");
}

// 「自訂內容」總覽的「從 JSON 檔加入」（都從選單按鈕進去、真的選檔）：同編號內容不同時兩筆都留、加入的那筆換編號、名稱加 (2)；同一份檔案加入兩次不多東西；
// 分享頁匯出的 JSON 加得進來；超過上限整份拒絕、原內容庫逐字不變；沒有 __userContent、不合格、較新版本的檔案各有說明；
// 角色資料與 autosave 都不變、不重新整理；內容庫讀不懂時那一格不被改；名稱只當文字顯示；不認得的種類照樣加入、列出，分享不帶。
async function verifyUserLibraryMerge(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const libraryKey = "dnd.userContentLibrary.v1", autoKey = "dndchar_autosave_v1";
  const feat = (id, name, text = "說明") => ({ id: `user-feat-${id}`, name, type: "general", effects: [{ name: "效果", text }] });
  const guard = feat("mergeaa1", "雙持防禦");
  const night = { ...feat("mergebb1", "夜行者"), type: "origin" };
  const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
  const result = page.locator('.app-dialog[data-variant="user-library-merge"]');
  const stored = key => page.evaluate(key => dndStorage.getItem(key), key);
  const ready = () => page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries && document.getElementById("class").value === "fighter");
  const openOverview = async () => {
    await page.click("#utility-menu-toggle");
    await page.click("#user-library-btn");
    await overview.waitFor();
  };
  const addFile = async (data, name = "friend.json") => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), overview.getByRole("button", { name: "從 JSON 檔加入", exact: true }).click()]);
    await chooser.setFiles({ name, mimeType: "application/json", buffer: Buffer.isBuffer(data) ? data : Buffer.from(typeof data === "string" ? data : JSON.stringify(data)) });
  };
  // 失敗的說明是一般訊息視窗：回傳文字並關掉。
  const message = async title => {
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    await dialog.waitFor();
    const text = await dialog.innerText();
    await dialog.getByRole("button", { name: "知道了", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    return text;
  };
  const characterState = () => page.evaluate(() => JSON.stringify(collectStateObject()));
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(([guard, night]) => {
      UserContent.replaceLibrary({ version: 1, feats: [guard, night] });
      applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier", "feat-choice-fighter-level-4": guard.id });
      saveAllFields();
    }, [guard, night]);
    await page.goto(url);
    await ready();
    await page.evaluate(() => { window.__mergePageMarker = true; });
    const autosave = await stored(autoKey);
    const character = await characterState();

    // 入口：選單「系統」區的「自訂內容」；這一頁不是正式站，沒有「加入主畫面」，「自訂內容」「清除紀錄」各橫跨兩欄、清除紀錄在下面。
    await page.click("#utility-menu-toggle");
    assert.deepEqual(await page.evaluate(() => {
      const grid = document.querySelector(".utility-menu__system .utility-menu__grid").getBoundingClientRect();
      const library = document.getElementById("user-library-btn").getBoundingClientRect();
      const clear = document.getElementById("clear-storage-btn").getBoundingClientRect();
      return [document.getElementById("pwa-menu-btn").hidden, Math.abs(library.width - grid.width) < 1, Math.abs(clear.width - grid.width) < 1, clear.top > library.bottom];
    }), [true, true, true, true], "without the install button both system buttons take a full row, clear records below");
    // 正式站可以安裝時：第一排「加入主畫面」＋「自訂內容」，第二排「清除紀錄」橫跨兩欄。
    assert.deepEqual(await page.evaluate(() => {
      const pwa = document.getElementById("pwa-menu-btn");
      pwa.hidden = false;
      const grid = document.querySelector(".utility-menu__system .utility-menu__grid").getBoundingClientRect();
      const [install, library, clear] = ["pwa-menu-btn", "user-library-btn", "clear-storage-btn"].map(id => document.getElementById(id).getBoundingClientRect());
      pwa.hidden = true;
      return [Math.abs(install.top - library.top) < 1, install.right <= library.left, Math.abs(clear.width - grid.width) < 1, clear.top > library.bottom];
    }), [true, true, true, true], "with the install button the first row pairs it with 自訂內容 and clear records spans the second row");
    await page.click("#utility-menu-toggle");

    // 同編號、內容不同：兩筆都留，加入的那筆換編號、名稱加 (2)；一模一樣的略過；新的照原編號加入。角色與 autosave 不動、不重新整理。
    const changedNight = { ...night, effects: [{ name: "夜視", text: "朋友改過的版本。" }] };
    const added = feat("mergecc1", "鐵壁");
    const friendFile = { class: "wizard", level: "3", __userContent: { version: 1, feats: [guard, changedNight, added] } };
    await openOverview();
    await addFile(friendFile);
    await result.waitFor();
    assert.equal(await result.locator("h2").textContent(), "已加入 2 個自訂內容");
    assert.deepEqual(await result.locator(".user-library-list li").allInnerTexts(), ["夜行者 → 另存成 夜行者(2)（專長）", "鐵壁（專長）"], "the result lists what was added and the renamed copy");
    assert.match(await result.innerText(), /另外 1 個和這台裝置上的一模一樣，略過。/u);
    assert.match(await result.innerText(), /角色沒有改變/u);
    await result.getByRole("button", { name: "知道了", exact: true }).click();
    const merged = JSON.parse(await stored(libraryKey)).feats;
    const copy = merged.find(item => item.name === "夜行者(2)");
    assert.deepEqual(merged.map(item => item.name), ["雙持防禦", "夜行者", "夜行者(2)", "鐵壁"], "both versions stay");
    assert.deepEqual([merged[1], copy.id !== night.id && /^user-feat-[a-z0-9]{8}$/u.test(copy.id), { ...copy, id: night.id, name: night.name }, merged[3]],
      [night, true, changedNight, added], "the added copy gets a new id and a numbered name; the local feat and the new feat keep theirs");
    assert.deepEqual(await overview.locator(".user-library-item__name").allTextContents(), ["雙持防禦", "夜行者", "夜行者(2)", "鐵壁"], "the overview redraws after adding");
    assert.deepEqual([await stored(autoKey), await characterState(), await page.evaluate(() => window.__mergePageMarker === true)], [autosave, character, true],
      "adding from a file never touches the character or the autosave and does not reload");
    assert.equal(await page.locator(`#derived-feat-fighter-level-4 option[value="${added.id}"]`).count(), 1, "the feat menus list the added feat at once");
    // 同一份檔案再加一次：不多東西（另存過的那筆也算已經有了）。
    const afterFirst = await stored(libraryKey);
    await addFile(friendFile);
    await result.waitFor();
    assert.deepEqual([await result.locator("h2").textContent(), (await result.innerText()).includes("檔案裡的 3 個作品和這台裝置上的一模一樣，沒有加入任何東西。")],
      ["沒有新的作品", true], "adding the same file twice adds nothing");
    await result.getByRole("button", { name: "知道了", exact: true }).click();
    assert.equal(await stored(libraryKey), afterFirst, "the library is unchanged by the second add");

    // 不同編號、同名：照原編號加入，名稱加編號；再加一次也不多東西。
    const sameName = { ...feat("mergedd1", "鐵壁", "另一個鐵壁") };
    await addFile({ __userContent: { version: 1, feats: [sameName] } });
    await result.waitFor();
    assert.deepEqual(await result.locator(".user-library-list li").allInnerTexts(), ["鐵壁 → 另存成 鐵壁(2)（專長）"]);
    await result.getByRole("button", { name: "知道了", exact: true }).click();
    assert.deepEqual(JSON.parse(await stored(libraryKey)).feats.at(-1), { ...sameName, name: "鐵壁(2)" }, "a different id keeps its id and only the name is numbered");
    const afterSameName = await stored(libraryKey);
    await addFile({ __userContent: { version: 1, feats: [sameName] } });
    await result.waitFor();
    await result.getByRole("button", { name: "知道了", exact: true }).click();
    assert.equal(await stored(libraryKey), afterSameName, "adding the renamed work again adds nothing");

    // 名稱只當文字顯示（結果視窗與總覽）。
    const xss = feat("mergexs1", USER_FEAT_XSS.slice(0, 12));
    await addFile({ __userContent: { version: 1, feats: [xss] } });
    await result.waitFor();
    assert.deepEqual(await page.evaluate(() => [document.querySelectorAll(".app-dialog img").length, window.__userFeatXss]), [0, undefined], "names never become markup");
    assert.equal(await result.locator(".user-library-list li").first().innerText(), `${USER_FEAT_XSS.slice(0, 12)}（專長）`);
    await result.getByRole("button", { name: "知道了", exact: true }).click();
    assert.equal(await overview.locator(".user-library-item__name").last().textContent(), USER_FEAT_XSS.slice(0, 12), "the overview shows the name as text");

    // 失敗：每一種都說明「這次沒有加入任何東西」，內容庫、角色、autosave 都不變。
    const unchanged = await stored(libraryKey);
    await addFile({ class: "wizard", level: "3" });
    assert.match(await message("這個檔案沒有自訂內容"), /舊版網站匯出的檔案.*這次沒有加入任何東西。.*「匯入JSON」/su, "a file without custom content explains how to switch characters instead");
    await addFile("這不是 JSON");
    assert.match(await message("無法從這個檔案加入"), /不是角色卡匯出的 JSON 檔.*這次沒有加入任何東西/su);
    await addFile({ kind: "twd20-adventure-journal", version: 1, entries: [] });
    assert.match(await message("無法從這個檔案加入"), /不是角色卡匯出的 JSON 檔/u, "a journal file is not a character file");
    await addFile({ class: "wizard", __userContent: { version: 1, feats: [{ ...added, effects: [{ name: "效果", text: "字".repeat(1001) }] }] } });
    assert.match(await message("無法從這個檔案加入"), /自訂內容格式不正確/u, "invalid custom content rejects the whole file");
    await addFile(Buffer.alloc(2 * 1024 * 1024 + 1, 32));
    assert.match(await message("無法從這個檔案加入"), /超過 2 MiB/u, "a file over 2 MiB is rejected before reading");
    await addFile({ class: "wizard", __saveVersion: 999, __userContent: { version: 1, feats: [] } });
    assert.match(await message("無法從這個檔案加入"), /較新版本的網站存的/u, "a newer save version explains itself");
    await addFile({ class: "wizard", __userContent: { version: 2, feats: [] } });
    assert.match(await message("無法從這個檔案加入"), /較新版本的網站存的/u, "a newer library version explains itself");
    assert.deepEqual([await stored(libraryKey), await stored(autoKey), await characterState()], [unchanged, autosave, character], "rejected files change nothing");

    // 超過上限：整份拒絕，寫出哪一類、要先刪幾個；原內容庫逐字不變。
    const local = JSON.parse(unchanged).feats.length;
    const many = Array.from({ length: 30 - local + 4 }, (_, index) => feat(`mergemn${index.toString(36)}`, `朋友${index + 1}`));
    await addFile({ __userContent: { version: 1, feats: many } });
    const limitText = await message("無法加入：自訂專長會超過上限");
    assert.match(limitText, new RegExp(`這台裝置已經有 ${local} 個自訂專長，檔案裡有 ${many.length} 個新的；全部加入會有 34 個，超過上限 30 個。`, "u"));
    assert.match(limitText, /請先刪掉 4 個用不到的自訂專長，再加入一次。這次沒有加入任何東西。/u);
    assert.equal(await stored(libraryKey), unchanged, "an over-limit file leaves the library byte for byte");

    // 不認得的種類（之後的版本新增的）：照樣加入，總覽列一組（只有名稱、原樣保留）；匯入確認與清除紀錄的數量都算進去；分享不帶。
    await addFile({ __userContent: { version: 1, feats: [], companions: [{ id: "user-pet-aaaaaaaa", name: "影狼" }], backgrounds: [{ id: "user-bg-aaaaaaaa", name: "鴉人" }] } });
    await result.waitFor();
    assert.deepEqual(await result.locator(".user-library-list li").allInnerTexts(), ["鴉人（背景）", "影狼（其他（companions））"]);
    await result.getByRole("button", { name: "知道了", exact: true }).click();
    assert.deepEqual(await overview.evaluate(dialog => Array.from(dialog.querySelectorAll(".user-library-kind"), group => [group.dataset.kind,
      group.querySelector(".user-library-kind__count").textContent, Array.from(group.querySelectorAll(".user-library-item__name"), node => node.textContent),
      group.querySelectorAll(".user-library-item__edit").length, group.querySelector(".user-library-kind__note")?.textContent || ""])),
    [["feats", `${local} 個（上限 30）`, JSON.parse(unchanged).feats.map(item => item.name), local, ""],
      ["subclasses", "0 個（上限 24）", [], 0, ""],
      ["races", "0 個（上限 12）", [], 0, ""],
      ["spells", "0 個（上限 50）", [], 0, ""],
      ["backgrounds", "1 個", ["鴉人"], 0, "這一版的網站還不能使用或編輯背景，會原樣保留；換上新版網站就能用。"],
      ["classOptions", "0 個（上限 40）", [], 0, ""],
      ["companions", "1 個", ["影狼"], 0, "這一版的網站還不能使用或編輯其他（companions），會原樣保留；換上新版網站就能用。"]],
    "the overview lists every kind with its count; kinds this version cannot edit show names only");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [UserContent.countLibrary(), UserContent.compareLibrary({ version: 1, feats: [] }).removed.filter(entry => entry.kind !== "feats"),
      Object.keys(collectShareState().__userContent).sort(), collectShareState().__userContent.feats.map(item => item.id)]),
    [{ feats: local, backgrounds: 1, companions: 1 }, [{ kind: "backgrounds", id: "user-bg-aaaaaaaa", name: "鴉人" }, { kind: "companions", id: "user-pet-aaaaaaaa", name: "影狼" }],
      ["feats", "version"], [guard.id]], "unknown kinds are counted and compared like kinds, and the share link leaves them out");
    // 頂層不認得的欄位也不進分享。
    await page.evaluate(key => { const library = JSON.parse(dndStorage.getItem(key)); library.memo = { note: "之後的版本" }; dndStorage.setItem(key, JSON.stringify(library)); UserContent.load(); }, libraryKey);
    assert.deepEqual(await page.evaluate(() => [UserContent.getLibrary().memo, Object.keys(collectShareState().__userContent).sort()]), [{ note: "之後的版本" }, ["feats", "version"]],
      "top-level unknown fields stay in the library but not in the share link");

    // 分享頁匯出的 JSON（只有連結帶來的作品）：在自己的頁面「從 JSON 檔加入」就留下來。
    // 分享連結在另一個瀏覽器環境（別人的裝置）做，不動這一頁的角色與內容庫。
    const sharedFeat = { ...feat("mergesh1", "分享來的"), type: "origin" };
    const sharer = await newUiPage(browser, { reducedMotion: "reduce" });
    let hash;
    try {
      await sharer.goto(url);
      await sharer.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
      hash = await sharer.evaluate(sharedFeat => {
        UserContent.replaceLibrary({ version: 1, feats: [sharedFeat] });
        applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier", "feat-choice-human-origin": sharedFeat.id });
        return encodeStateToHash(collectShareState());
      }, sharedFeat);
    } finally {
      await sharer.close();
    }
    const ownLibrary = await stored(libraryKey);
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.locator("#legal-ack-btn").click();
    const sharedExport = await page.evaluate(() => collectJsonExportText().text);
    assert.deepEqual(JSON.parse(sharedExport).__userContent.feats.map(item => item.id), [sharedFeat.id]);
    await page.goto("about:blank");
    await page.goto(url);
    await ready();
    assert.equal(await stored(libraryKey), ownLibrary, "visiting the share page leaves the viewer's library alone");
    await openOverview();
    await addFile(sharedExport, "shared.json");
    await result.waitFor();
    assert.deepEqual(await result.locator(".user-library-list li").allInnerTexts(), ["分享來的（專長）"], "a share page export adds its works");
    await result.getByRole("button", { name: "知道了", exact: true }).click();
    const afterShared = JSON.parse(await stored(libraryKey));
    assert.deepEqual([afterShared.feats.at(-1), afterShared.companions, afterShared.backgrounds, afterShared.memo],
      [sharedFeat, [{ id: "user-pet-aaaaaaaa", name: "影狼" }], [{ id: "user-bg-aaaaaaaa", name: "鴉人" }], { note: "之後的版本" }],
      "writing the library keeps unknown kinds, kinds this version cannot edit and top-level unknown fields as they were");
    assert.equal(await stored(autoKey), autosave, "adding the share export keeps this page's character");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();

    // 內容庫讀不懂（另一個分頁的新版網站寫的）：按鈕停用；就算直接呼叫，那一格也不被改，說明重新整理。
    const newer = JSON.stringify({ version: 2, feats: "新版的格式" });
    await page.evaluate(([key, value]) => { dndStorage.setItem(key, value); UserContent.load(); AppDialog.dismissToasts(); }, [libraryKey, newer]);
    await openOverview();
    assert.equal(await overview.getByRole("button", { name: "從 JSON 檔加入", exact: true }).isDisabled(), true, "an unreadable library disables adding from a file");
    await page.evaluate(feat => { void addUserLibraryFromJsonFile(new File([JSON.stringify({ __userContent: { version: 1, feats: [feat] } })], "x.json", { type: "application/json" })); }, added);
    assert.match(await message("無法加入"), /較新版本的網站存的.*這次沒有加入任何東西/su);
    assert.equal(await stored(libraryKey), newer, "an unreadable library is never written");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await stored(autoKey), autosave, "nothing on this path writes the autosave");
  } finally {
    await page.close();
  }
}

// 「自訂內容」總覽的版面：說明五句、桌機各列的欄對齊、手機每筆左邊兩行（沒用到不佔第二行）而「編輯」在右邊、不橫向捲動；
// 收合在重畫（其他寫入）之間保留；控制項不進存檔；Esc 關閉。
async function verifyUserLibraryOverviewLayout(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
  const feat = (id, name, type = "general") => ({ id: `user-feat-${id}`, name, type, effects: [{ name: "效果", text: "說明" }] });
  const feats = [feat("layout01", "雙持防禦"), feat("layout02", "夜行者", "origin"), feat("layout03", "星辰庇佑的不朽傳奇", "epic")];
  const openOverview = async () => {
    await page.click("#utility-menu-toggle");
    await page.click("#user-library-btn");
    await overview.waitFor();
  };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(feats => {
      UserContent.replaceLibrary({ version: 1, feats });
      applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier", "feat-choice-fighter-level-4": feats[0].id });
    }, feats);
    await openOverview();
    assert.equal(await overview.locator("h2").textContent(), "自訂內容（這台裝置）");
    assert.deepEqual(await overview.locator(".user-library-notes li").allTextContents(), [
      "存在這台裝置上。匯出 JSON 會一起帶走，匯入 JSON 會整個換成檔案裡的。",
      "分享只帶角色用到的；「從 JSON 檔加入」只加作品，不換角色。",
      "離線單檔版分開存。"], "the overview explains where the works live");
    assert.deepEqual(await overview.locator(".app-dialog__actions button").allTextContents(), ["從 JSON 檔加入", "關閉"]);
    assert.equal(await page.evaluate(() => document.getElementById("user-library-merge-file").dataset.stateTransient), "true", "the merge file input never enters the save");
    assert.equal(await page.evaluate(() => document.querySelector('.app-dialog[data-variant="user-library-overview"]').contains(document.activeElement)), true, "focus starts inside the overview");
    // 桌機：類別、狀態、「編輯」各在同一條直線上；狀態只在用到時有字。
    assert.deepEqual(await overview.evaluate(dialog => {
      const rows = Array.from(dialog.querySelectorAll('.user-library-kind[data-kind="feats"] .user-library-item'));
      const left = selector => new Set(rows.map(row => Math.round(row.querySelector(selector).getBoundingClientRect().left))).size;
      return [left(".user-library-item__type"), left(".user-library-item__usage"), left(".user-library-item__edit"), rows.map(row => row.querySelector(".user-library-item__usage").textContent)];
    }), [1, 1, 1, ["這個角色：使用中", "", ""]], "desktop rows align their columns");
    // 收合：其他寫入造成重畫時，收起來的那一組照樣收著。
    await overview.locator('.user-library-kind[data-kind="subclasses"] > summary').click();
    await page.evaluate(() => { const library = UserContent.getLibrary(); UserContent.replaceLibrary({ ...library, feats: [...library.feats, { id: "user-feat-layout04", name: "鐵壁", type: "general", effects: [{ name: "效果", text: "說明" }] }] }); });
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "dnd.userContentLibrary.v1" })));
    await page.waitForFunction(() => document.querySelectorAll('.app-dialog[data-variant="user-library-overview"] .user-library-kind[data-kind="feats"] .user-library-item').length === 4);
    assert.deepEqual(await overview.evaluate(dialog => Array.from(dialog.querySelectorAll(".user-library-kind"), group => [group.dataset.kind, group.open])),
      [["feats", true], ["subclasses", false], ["races", true], ["spells", true], ["classOptions", true]], "a collapsed group stays collapsed when the overview redraws");
    await page.keyboard.press("Escape");
    await overview.waitFor({ state: "detached" });

    // 手機：底部抽屜；每筆左邊「名稱＋類別」一行、狀態一行（沒用到不佔行），「編輯」在右邊；不橫向捲動。
    await page.setViewportSize({ width: 375, height: 812 });
    await openOverview();
    assert.deepEqual(await overview.evaluate(dialog => {
      const rows = Array.from(dialog.querySelectorAll('.user-library-kind[data-kind="feats"] .user-library-item'));
      const box = node => node.getBoundingClientRect();
      const used = rows[0], unused = rows[1];
      const [title, usage, edit] = [".user-library-item__title", ".user-library-item__usage", ".user-library-item__edit"].map(selector => box(used.querySelector(selector)));
      const body = dialog.querySelector(".app-dialog__body");
      return [usage.top >= title.bottom - 1, edit.left >= Math.max(title.right, usage.right) - 1, getComputedStyle(unused.querySelector(".user-library-item__usage")).display,
        box(unused).height < box(used).height, body.scrollWidth <= body.clientWidth, Math.round(box(dialog.querySelector(".app-dialog__surface")).bottom) >= window.innerHeight - 1];
    }), [true, true, "none", true, true, true], "phone rows put the status under the name and the edit button on the right");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
  } finally {
    await page.close();
  }
}

// 管理與編輯視窗：驗證錯誤與焦點、字數上限、改名更新選單、使用中鎖類別、取消不改、刪除確認並清掉選擇、自訂背景使用中不能刪、儲存失敗保留原設定。
// 編輯視窗的「給予」（＋新增給予、一項一行、✎ 展開／收起）與「選擇」（只存資料）：錯誤寫在欄位下方、存成 grants／choices；
// 編輯既有專長時這一版不認得的欄位與條件原樣留著；窄螢幕不出現橫向捲動。
// A 層新給予（3b）的編輯視窗：語言（固定＋玩家選）、傷害免疫、狀態免疫、檢定劣勢、黑暗視覺、移動、死亡豁免各是「＋新增給予」的一行，
// 儲存時檢查數值；角色卡專長方框裡玩家選的每一項是一塊，放得下就並排、放不下才換行，提醒放在整排下面。
async function verifyUserGrantA3bDialogs(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 } });
  const editor = page.locator('.app-dialog[data-variant="user-feat-editor"]');
  const grant = key => editor.locator(`.user-content-grant[data-grant="${key}"]`);
  const addGrant = key => page.selectOption("#user-feat-grant-add", key);
  const save = () => editor.locator(".app-dialog__button--primary").click();
  const messageOf = locator => locator.evaluate(element => {
    const id = (element.getAttribute("aria-describedby") || "").split(" ").find(item => item.endsWith("-message"));
    const message = id ? document.getElementById(id) : null;
    return message && !message.hidden ? message.textContent : "";
  });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier" }));
    await page.evaluate(() => { void UserContent.openFeatEditor(); });
    await editor.waitFor();
    await page.fill("#user-feat-name", "夜行者");
    await editor.locator(".user-content-item input").first().fill("夜行");
    await editor.locator(".user-content-item textarea").first().fill("你學會{語言}。");
    // 選單順序：語言接在工具後面，免疫接在抗性後面，劣勢接在優勢後面，黑暗視覺、移動、死亡豁免接在護甲前面。
    assert.deepEqual(await page.locator("#user-feat-grant-add option").evaluateAll(options => options.slice(1).map(option => option.textContent)),
      ["屬性+1", "豁免熟練", "技能熟練", "技能專精", "工具熟練", "語言", "傷害抗性", "傷害免疫", "狀態免疫", "檢定優勢", "檢定劣勢", "黑暗視覺", "移動", "死亡豁免",
        "護甲", "武器", "徒手傷害"], "the add menu lists the new grants in order");
    // 語言：清單是標準＋稀有語言 16 種（不含盜賊黑話、德魯伊語），固定＋玩家選。
    await addGrant("languages");
    const languageValues = await grant("languages").locator('[id^="user-feat-grant-languages-fixed-"]').evaluateAll(inputs => inputs.map(input => input.value));
    assert.equal(languageValues.length, 16, "16 languages can be granted");
    assert.equal(languageValues.some(value => ["thieves-cant", "druidic"].includes(value)), false, "thieves' cant and Druidic are not grantable");
    await grant("languages").locator('[id^="user-feat-grant-languages-fixed-"][value="elvish"]').check();
    await grant("languages").locator("input[type=number]").fill("1");
    // 只有固定的清單：傷害免疫、狀態免疫、檢定劣勢。
    await addGrant("immunities");
    await grant("immunities").locator('input[value="lightning"]').check();
    await addGrant("conditionImmunities");
    assert.equal(await grant("conditionImmunities").locator("input[type=checkbox]").count(), 15, "15 conditions, no hazards");
    await grant("conditionImmunities").locator('input[value="frightened"]').check();
    await grant("conditionImmunities").locator('input[value="charmed"]').check();
    await addGrant("disadvantage");
    await grant("disadvantage").locator('input[value="隱匿"]').check();
    // 檢定優勢多了死亡豁免、專注與屬性檢定。
    await addGrant("advantage");
    assert.deepEqual(await grant("advantage").locator('[id^="user-feat-grant-advantage-fixed-"]').evaluateAll(inputs => inputs.slice(-8).map(input => input.value)),
      ["死亡豁免", "專注", "力量檢定", "敏捷檢定", "體質檢定", "智力檢定", "感知檢定", "魅力檢定"], "advantage targets include death saves, concentration and ability checks");
    await grant("advantage").locator('[id^="user-feat-grant-advantage-fixed-"][value="死亡豁免"]').check();
    await grant("advantage").locator("input[type=number]").fill("0");
    // 黑暗視覺、移動、死亡豁免：數字檢查。
    await addGrant("darkvision");
    const darkvision = grant("darkvision").locator("input[type=number]");
    assert.equal(await darkvision.inputValue(), "60", "darkvision starts at 60 feet");
    await darkvision.fill("62");
    await addGrant("movement");
    await addGrant("deathSaveMinimum");
    const deathSave = grant("deathSaveMinimum").locator("input[type=number]");
    await deathSave.fill("1");
    await save();
    assert.deepEqual([await messageOf(darkvision), await messageOf(grant("movement").locator("select").first()), await messageOf(deathSave)],
      ["請填 5～300，5 的倍數。", "請至少設定一種移動方式。", "請填 2～19。"], "bad numbers and an empty movement are flagged");
    await darkvision.fill("60");
    await deathSave.fill("10");
    const movement = grant("movement");
    // 飛行沒選時不能勾懸停；選「指定呎數」才出呎數框。
    assert.equal(await movement.getByLabel("可以懸停").isDisabled(), true, "hover needs a fly speed");
    await movement.locator("select").nth(0).selectOption("speed");
    await movement.locator("select").nth(1).selectOption("feet");
    assert.equal(await movement.locator('input[aria-label="攀爬速度幾呎"]').isVisible(), true);
    await movement.locator('input[aria-label="攀爬速度幾呎"]').fill("20");
    await movement.locator("select").nth(2).selectOption("feet");
    await movement.getByLabel("可以懸停").check();
    await movement.locator('input[aria-label="步行速度至少幾呎"]').fill("35");
    await save();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => UserContent.getState().feats[0].grants), {
      languages: { fixed: ["elvish"], choose: 1 }, immunities: ["lightning"], conditionImmunities: ["charmed", "frightened"], advantage: ["死亡豁免"],
      disadvantage: ["隱匿"], darkvision: 60, movement: { swim: "speed", climb: 20, fly: 30, hover: true, minimum: 35 }, deathSaveMinimum: 10 },
    "the new grants are saved in the shared shape");
    await page.evaluate(() => { void UserContent.openFeatEditor(UserContent.getState().feats[0].id); });
    await editor.waitFor();
    assert.deepEqual(await editor.locator(".user-content-grant").evaluateAll(rows => rows.map(row => [row.querySelector(".user-content-grant__title").textContent,
      row.querySelector(".user-content-grant__summary").textContent])),
    [["語言", "精靈語，另外任選一種"], ["傷害免疫", "閃電"], ["狀態免疫", "魅惑、恐慌"], ["檢定優勢", "死亡豁免"], ["檢定劣勢", "隱匿"], ["黑暗視覺", "60 呎"],
      ["移動", "游泳＝步行速度、攀爬 20 呎、飛行 30 呎（懸停），步行至少 35 呎"], ["死亡豁免", "原骰 9 以下算 10"]], "reopening shows one summary line per new grant");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });

    // 專長方框的玩家選：每一項是一塊（標籤和下拉同一行），放得下就並排，放不下才換行；提醒在整排下面、橫跨整行。
    const featId = await page.evaluate(() => UserContent.getState().feats[0].id);
    await page.evaluate(id => {
      const feats = UserContent.getState().feats;
      UserContent.replaceLibrary({ version: 1, feats: [...feats, { id: "user-feat-manypick", name: "萬象通", type: "general",
        grants: { saves: { choose: 1 }, languages: { choose: 1 }, resistances: { choose: 2 }, advantage: { choose: 1 }, weaponMastery: 1 },
        effects: [{ name: "萬象", text: "說明。" }] }] });
      applyStateObject({ class: "fighter", level: "8", race: "human", background: "soldier", language1: "giant",
        "derived-feat-fighter-level-4": id, "derived-feat-fighter-level-8": "user-feat-manypick",
        "derived-feat-fighter-level-4-user-pick-languages-1": "giant", "derived-feat-fighter-level-8-user-pick-resistances-1": "fire" });
    }, featId);
    const layout = row => page.evaluate(row => {
      const controls = document.querySelector(`#derived-feat-fighter-level-${row}-desc .user-feat-controls`);
      const box = element => element.getBoundingClientRect();
      return { lines: Array.from(controls.querySelectorAll(".user-feat-line:not([hidden])"), line => ({ key: line.dataset.userFeatLine, top: Math.round(box(line).top),
        labelTop: Math.round(box(line.querySelector(".user-feat-line__label")).top), selectTop: Math.round(box(line.querySelector("select")).top) })),
        warn: controls.querySelector(".user-feat-controls__warn") ? [Math.round(box(controls.querySelector(".user-feat-controls__warn")).width), Math.round(box(controls).width)] : null };
    }, row);
    await page.waitForFunction(() => document.querySelector("#derived-feat-fighter-level-4-desc .user-feat-controls__warn"));
    const four = await layout(4);
    assert.equal(four.lines.length, 1);
    assert.deepEqual(four.warn && four.warn[0] === four.warn[1], true, "the warning spans the whole row");
    assert.equal(await page.locator("#derived-feat-fighter-level-4-desc .user-feat-controls__warn").innerText(), "⚠ 巨人語已經會了（語言 1），請改選。");
    const eight = await layout(8);
    assert.deepEqual(eight.lines.map(line => line.key), ["saves", "languages", "resistances", "advantage", "mastery"]);
    assert.equal(eight.lines.every(line => Math.abs(line.labelTop - line.selectTop) <= 6), true, "each label stays beside its selects");
    assert.equal(eight.lines[0].top, eight.lines[1].top, "two short items sit side by side");
    assert.equal(new Set(eight.lines.map(line => line.top)).size > 1, true, "items that do not fit wrap to the next line");
    await page.setViewportSize({ width: 375, height: 800 });
    const narrow = await layout(8);
    assert.equal(narrow.lines.every(line => Math.abs(line.labelTop - line.selectTop) <= 6), true, "labels stay beside their selects at 375px");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no sideways scroll at 375px");
  } finally {
    await page.close();
  }
}

// 21.11「在角色卡顯示『給予』那一行」：作品的 hideGrantLine 只收布林（false 不寫，其他型別整份拒絕）；不顯示時角色卡專長說明
// 沒有「給予：」那一行，玩家選的下拉與給予的效果照舊；存與不存兩種狀態都經 autosave、JSON、分享三條路還原，分享頁照作品設定。
async function verifyUserFeatGrantLine(browser, url) {
  const { context, page } = await newUiContext(browser, { viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
  const grantFeat = hide => ({ id: "user-feat-gline001", name: "堅忍", type: "general", grants: { saves: { choose: 1, from: ["dex", "wis"] } },
    ...(hide ? { hideGrantLine: true } : {}), effects: [{ name: "堅忍", text: "選了{豁免}。" }] });
  const character = (hide, marker) => ({ class: "fighter", level: "4", race: "human", background: "soldier", "gear-extra": marker,
    "feat-choice-fighter-level-4": "user-feat-gline001", __userContent: { version: 1, feats: [grantFeat(hide)] } });
  const ready = () => page.waitForFunction(() => window.UserContent?.getState && window.SpellManagement?.getEntries && typeof encodeStateToHash === "function");
  const pickWis = () => page.evaluate(() => {
    const select = document.querySelector('#feats-area select[data-user-feat-field="pick"]');
    select.value = "wis";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // 角色卡的樣子：說明有沒有「給予：」那一行、玩家選的下拉與選的值、給予的豁免是否生效、內容庫的作品有沒有 hideGrantLine。
  const sheet = () => page.evaluate(() => {
    const desc = document.getElementById("derived-feat-fighter-level-4-desc");
    const pick = document.querySelector('#feats-area select[data-user-feat-field="pick"]');
    return { grantLine: desc.querySelector(".feat-desc-grants")?.textContent ?? null, effect: desc.textContent.includes("選了感知。"),
      pick: pick && !pick.hidden ? pick.value : null, saves: getActiveEffectSummary().saves, hide: UserContent.getState().feats[0]?.hideGrantLine ?? false };
  });
  const shown = { grantLine: "給予：豁免熟練：感知", effect: true, pick: "wis", saves: ["wis"], hide: false };
  const hidden = { ...shown, grantLine: null, hide: true };
  try {
    await page.goto(url);
    await ready();
    // 只收布林：true 留著、false 不寫；字串、數字、null 整份拒絕（照 repeatable）。
    assert.deepEqual(await page.evaluate(feat => {
      const accepts = value => { try { validateCharacterState({ class: "fighter", __userContent: { version: 1, feats: [{ ...feat, hideGrantLine: value }] } }); return true; } catch (_error) { return false; } };
      const kept = value => UserContent.inspectLibrary({ version: 1, feats: [{ ...feat, hideGrantLine: value }] }).library?.feats[0].hideGrantLine;
      return { accepted: [true, false].map(accepts), rejected: ["true", 1, null, {}].map(accepts), kept: [kept(true), kept(false)],
        replace: UserContent.replaceLibrary({ version: 1, feats: [{ ...feat, hideGrantLine: "yes" }] }) };
    }, grantFeat(false)), { accepted: [true, true], rejected: [false, false, false, false], kept: [true, undefined], replace: { ok: false, reason: "invalid" } },
    "hideGrantLine only takes a boolean, keeps true and drops false");

    for (const hide of [false, true]) {
      const expected = hide ? hidden : shown;
      const label = hide ? "hidden" : "shown";
      await page.goto(url);
      await ready();
      await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, character(hide, `GrantLine-${label}`));
      await pickWis();
      await page.evaluate(() => saveAllFields());
      assert.deepEqual(await sheet(), expected, `the grant line is ${label} on the character sheet; picks and effects are unchanged`);
      // autosave：重新整理後照作品設定。
      await page.goto(url);
      await page.waitForFunction(() => document.getElementById("class").value === "fighter" && window.UserContent?.getState());
      await ready();
      assert.deepEqual(await sheet(), expected, `autosave restores the ${label} grant line`);
      // JSON：匯出後清掉內容庫與角色，再匯入（內容庫是空的，不跳確認視窗）。
      const exported = await page.evaluate(() => JSON.parse(collectJsonExportText().text));
      assert.equal(Object.hasOwn(exported.__userContent.feats[0], "hideGrantLine"), hide, "the JSON export writes hideGrantLine only when the line is hidden");
      await page.evaluate(() => { UserContent.replaceLibrary(undefined); applyStateObject({ class: "wizard", level: "1", "gear-extra": "Blank" }); saveAllFields(); });
      await Promise.all([page.waitForEvent("load"), page.locator("#import-json-file").setInputFiles({ name: "grant-line.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(exported)) })]);
      await page.waitForFunction(marker => document.getElementById("gear-extra")?.value === marker && !autosaveRestoreBlocked && !autosaveClearing, exported["gear-extra"]);
      await ready();
      assert.deepEqual(await sheet(), expected, `JSON import restores the ${label} grant line`);
      // 分享：分享頁照作品設定。
      const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
      assert.equal(await page.evaluate(() => collectShareState().__userContent.feats[0].hideGrantLine ?? false), hide, "the share link carries the setting");
      await page.goto("about:blank");
      await page.goto(url + hash);
      await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
      await page.locator("#legal-ack-btn").click();
      assert.deepEqual(await sheet(), expected, `the share page shows the grant line as the work says (${label})`);
      await page.goto("about:blank");
    }
  } finally {
    await context.close();
  }
}

// 編輯視窗「給予」區塊最下面的「在角色卡顯示『給予』那一行」：預設勾著；取消勾選存檔寫 hideGrantLine: true，角色卡說明拿掉那一行，
// 編輯視窗內的摘要照舊；再勾回去存檔，欄位拿掉。
async function verifyUserFeatGrantLineEditor(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const editor = page.locator('.app-dialog[data-variant="user-feat-editor"]');
  const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
  const feat = { id: "user-feat-gline002", name: "沉著", type: "general", grants: { saves: ["wis"] }, effects: [{ name: "沉著", text: "感知豁免熟練。" }] };
  const openEditor = async () => {
    await page.evaluate(() => { void UserContent.openLibraryOverview(); });
    await overview.waitFor();
    await overview.getByRole("button", { name: "編輯沉著", exact: true }).click();
    await editor.waitFor();
  };
  const saveEditor = async () => {
    await editor.locator(".app-dialog__button--primary").click();
    await overview.waitFor();
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    await overview.waitFor({ state: "detached" });
  };
  const grantLine = () => page.evaluate(() => document.querySelector("#derived-feat-fighter-level-4-desc .feat-desc-grants")?.textContent ?? null);
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(feat => applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "soldier",
      "feat-choice-fighter-level-4": feat.id, __userContent: { version: 1, feats: [feat] } }), feat);
    assert.equal(await grantLine(), "給予：豁免熟練：感知", "an old work without the field shows the grant line");
    await openEditor();
    // 勾選框在「給予」區塊最後一個，預設勾著，不進角色資料。
    assert.deepEqual(await editor.evaluate(dialog => {
      const box = dialog.querySelector(".user-content-grants");
      const input = dialog.querySelector("#user-feat-show-grant-line");
      return { last: box.lastElementChild.contains(input), checked: input.checked, transient: input.dataset.stateTransient,
        label: input.closest("label").textContent, summary: Array.from(box.querySelectorAll(".user-content-grant"), row => row.textContent).join("").includes("感知") };
    }), { last: true, checked: true, transient: "true", label: "在角色卡顯示「給予」那一行", summary: true }, "the show-grant-line box sits at the bottom of the grants and starts checked");
    await editor.locator("#user-feat-show-grant-line").uncheck();
    await saveEditor();
    assert.deepEqual(await page.evaluate(() => [UserContent.getState().feats[0].hideGrantLine, getActiveEffectSummary().saves]), [true, ["wis"]],
      "unchecking saves hideGrantLine and the grant still applies");
    assert.equal(await grantLine(), null, "the character sheet drops the grant line");
    await openEditor();
    assert.deepEqual(await editor.evaluate(dialog => [dialog.querySelector("#user-feat-show-grant-line").checked,
      Array.from(dialog.querySelectorAll(".user-content-grants .user-content-grant"), row => row.textContent).join("").includes("感知")]), [false, true],
    "the editor remembers the setting and still summarizes the grant");
    await editor.locator("#user-feat-show-grant-line").check();
    await saveEditor();
    assert.deepEqual(await page.evaluate(() => Object.hasOwn(UserContent.getState().feats[0], "hideGrantLine")), false, "checking it again removes the field");
    assert.equal(await grantLine(), "給予：豁免熟練：感知");
  } finally {
    await page.close();
  }
}

async function verifyUserFeatGrantDialogs(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  const editor = page.locator('.app-dialog[data-variant="user-feat-editor"]');
  const error = editor.locator("#user-feat-error");
  const fieldMessage = id => page.evaluate(id => {
    const message = document.getElementById(`${id}-message`);
    return message && !message.hidden ? message.textContent : "";
  }, id);
  const save = () => editor.locator(".app-dialog__button--primary").click();
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier" }));
    await page.evaluate(() => { void UserContent.openFeatEditor(); });
    await editor.waitFor();
    await page.fill("#user-feat-name", "韌性");
    await editor.locator(".user-content-item input").first().fill("韌性");
    await editor.locator(".user-content-item textarea").first().fill("所選屬性 +1，並獲得該屬性的豁免熟練。");
    // 給予：「＋新增給予」逐項加，每種一次（加過的在選單裡停用）；新加的一行是展開的，✎ 收起後只剩一行摘要，✕ 刪掉。
    const messageOf = locator => locator.evaluate(element => {
      const id = (element.getAttribute("aria-describedby") || "").split(" ").find(item => item.endsWith("-message"));
      const message = id ? document.getElementById(id) : null;
      return message && !message.hidden ? message.textContent : "";
    });
    const grant = key => editor.locator(`.user-content-grant[data-grant="${key}"]`);
    const addGrant = key => page.selectOption("#user-feat-grant-add", key);
    const menuDisabled = () => page.evaluate(() => Array.from(document.getElementById("user-feat-grant-add").options).filter(option => option.disabled).map(option => option.value));
    // 豁免、抗性、優勢有兩排勾選：固定（part = "fixed"）與玩家選的範圍（part = "from"）；其他項目只有一排。
    const checks = (key, part = "") => part ? grant(key).locator(`[id^="user-feat-grant-${key}-${part}-"]`) : grant(key).locator(".user-content-ticks input");
    const setChecks = async (key, values, part = "") => {
      const list = checks(key, part);
      for (let index = 0; index < await list.count(); index += 1) {
        const box = list.nth(index);
        if (values.includes(await box.getAttribute("value"))) await box.check();
        else await box.uncheck();
      }
    };
    assert.equal(await editor.locator(".user-content-grant").count(), 0, "nothing shows until a grant is added");
    await addGrant("saves");
    assert.deepEqual([await page.inputValue("#user-feat-grant-add"), await menuDisabled(), await grant("saves").locator(".user-content-grant__panel").isVisible()],
      ["", ["saves"], true], "an added grant opens and greys out in the menu");
    // 豁免熟練：同一行有「固定」與「玩家選 N 項」（0 是不選），新加的預設玩家選 1 項、全部可選；沒有方式下拉。
    const savesCount = grant("saves").locator("input[type=number]");
    assert.deepEqual([await grant("saves").locator("select").count(), await savesCount.inputValue(),
      await checks("saves", "from").evaluateAll(boxes => boxes.every(box => box.checked))], [0, "1", true], "saves take fixed and chosen parts in one row");
    await setChecks("saves", [], "from");
    await save();
    assert.deepEqual([await error.textContent(), await messageOf(checks("saves", "from").first())], ["有 1 個欄位要修正", "請至少勾一項給玩家選。"]);
    await savesCount.fill("0");
    await save();
    assert.equal(await messageOf(checks("saves", "fixed").first()), "固定或玩家選，至少要填一個。", "a row with neither part is rejected");
    // 固定體質＋玩家從智力、感知選一項；固定已勾的值不能再給玩家選。
    await setChecks("saves", ["con"], "fixed");
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[id^="user-feat-grant-saves-from-"]')].filter(box => box.disabled).map(box => box.value)), ["con"],
      "a fixed save is not offered to the player");

    await savesCount.fill("1");
    await setChecks("saves", ["int", "wis"], "from");
    // 取消固定：因為被固定佔用而從可選範圍拿掉的值放回去（不在範圍裡的不加進來）。
    await setChecks("saves", ["con", "int", "str"], "fixed");
    await setChecks("saves", ["con"], "fixed");
    assert.deepEqual(await checks("saves", "from").evaluateAll(boxes => boxes.filter(box => box.checked).map(box => box.value)), ["int", "wis"],
      "un-fixing a value gives it back to the player range");
    await savesCount.fill("3");
    await save();
    assert.equal(await messageOf(savesCount), "請填 0～2。");
    await savesCount.fill("1");
    // 收起：一行摘要（和角色卡「給予：」同一套文字，不重複項目名稱），兩段都寫。
    await grant("saves").getByRole("button", { name: "編輯豁免熟練" }).click();
    assert.deepEqual([await grant("saves").locator(".user-content-grant__panel").isVisible(), await grant("saves").locator(".user-content-grant__summary").textContent()],
      [false, "體質，另外智力或感知擇一"], "a collapsed grant is one line of text with both parts");
    // 技能熟練：固定／技能頁勾，技能頁勾可以「已熟練改專精」。
    await addGrant("skills");
    await grant("skills").locator("select").first().selectOption("sheet");
    await grant("skills").locator("input[type=number]").fill("2");
    await grant("skills").getByLabel("已熟練改專精").check();
    await addGrant("resistances");
    await setChecks("resistances", ["fire"], "fixed");
    await grant("resistances").locator("input[type=number]").fill("0");
    await addGrant("advantage");
    await setChecks("advantage", ["先攻", "隱匿"], "fixed");
    await grant("advantage").locator("input[type=number]").fill("0");
    await addGrant("abilityIncrease");
    assert.equal(await grant("abilityIncrease").locator("select").count(), 0, "屬性+1 has a single mode");
    await setChecks("abilityIncrease", ["int", "wis"]);
    // 屬性+1 的上限照類別：傳奇恩惠 30、其他 20，換類別時摘要跟著變。
    await grant("abilityIncrease").getByRole("button", { name: "編輯屬性+1" }).click();
    const abilitySummary = () => grant("abilityIncrease").locator(".user-content-grant__summary").textContent();
    assert.equal(await abilitySummary(), "智力或感知擇一（最高 20）");
    await page.selectOption("#user-feat-type", "epic");
    assert.equal(await abilitySummary(), "智力或感知擇一（最高 30）", "an epic boon raises the cap to 30");
    await page.selectOption("#user-feat-type", "general");
    // 可重複取得又有固定給予：提醒固定給予不會疊加。
    const repeatNote = editor.locator(".user-content-repeat-note");
    assert.equal(await repeatNote.isVisible(), false);
    await page.check("#user-feat-repeatable");
    assert.equal(await repeatNote.isVisible(), true, "a repeatable feat with fixed grants shows the no-stacking note");
    await page.uncheck("#user-feat-repeatable");
    // 武器：軍用、臨時武器與精通幾種在同一項。
    await addGrant("weapons");
    await grant("weapons").getByLabel("軍用武器").check();
    await grant("weapons").getByLabel("臨時武器").check();
    await grant("weapons").locator("input[type=number]").fill("7");
    await save();
    assert.equal(await fieldMessage(await grant("weapons").locator("input[type=number]").getAttribute("id")), "武器精通請填 0～6。");
    await grant("weapons").locator("input[type=number]").fill("1");
    // 武器的另外兩種寫法（規劃 20.2）：指定武器是可移除的小方塊（已選的在下拉停用）；「有屬性的」每組至少勾一種屬性，空的那組擋下。
    const weaponPicker = grant("weapons").locator('select[aria-label="加入指定武器"]');
    await weaponPicker.selectOption("鏈條（武器）");
    assert.deepEqual([await grant("weapons").locator(".user-content-pick-chip").allTextContents(), await weaponPicker.locator('option[value="鏈條（武器）"]').evaluate(option => option.disabled)],
      [["鏈條（武器）✕"], true], "a picked weapon becomes a chip and is greyed out in the menu");
    await grant("weapons").getByRole("button", { name: "＋ 再加一組" }).click();
    const propertyGroup = grant("weapons").locator(".user-content-prop-group");
    await save();
    assert.equal(await fieldMessage(await propertyGroup.locator("input[type=checkbox]").first().getAttribute("id")), "每一組至少勾一種屬性（不要的那組按 ✕ 刪掉）。",
      "an empty property group is rejected");
    await propertyGroup.getByLabel("靈巧").check();
    await grant("weapons").getByRole("button", { name: "編輯武器" }).click();
    assert.equal(await grant("weapons").locator(".user-content-grant__summary").textContent(), "軍用武器、臨時武器、鏈條（武器）、軍用武器中有靈巧的、精通 1 種",
      "the summary lists categories, named weapons and property groups");
    await grant("weapons").getByRole("button", { name: "編輯武器" }).click();
    await propertyGroup.getByRole("button", { name: "刪除這一組屬性" }).click();
    await grant("weapons").getByRole("button", { name: "移除鏈條（武器）" }).click();
    assert.equal(await grant("weapons").locator(".user-content-pick-chip").count(), 0, "removing the chip drops the named weapon");
    // 徒手傷害：一般與雙手都空；雙手都空的骰沒有比較大時只提醒、不擋。
    await addGrant("unarmedStrike");
    const unarmed = grant("unarmedStrike").locator("select");
    const unarmedNote = grant("unarmedStrike").getByText("雙手都空時的骰沒有比一般的大，網站會用比較大的那顆。");
    await unarmed.nth(0).selectOption("1d8");
    await unarmed.nth(1).selectOption("1d6");
    assert.equal(await unarmedNote.isVisible(), true, "a smaller both-hands die is only a reminder");
    await unarmed.nth(0).selectOption("1d4");
    assert.equal(await unarmedNote.isVisible(), false);
    // 類型、屬性（規劃 20.6、21.7）：預設鈍擊、力量，沒改就不存。
    assert.deepEqual(await unarmed.evaluateAll(selects => selects.map(select => select.value)), ["1d4", "1d6", "bludgeoning", "str"], "the unarmed row adds a damage type and an ability");
    // ✕ 刪掉：選單裡又可以選。
    await addGrant("armor");
    await grant("armor").getByRole("button", { name: "刪除護甲" }).click();
    assert.equal((await menuDisabled()).includes("armor"), false, "a removed grant can be added again");
    await addGrant("armor");
    await setChecks("armor", ["medium"]);
    // 護甲：多了「特殊護甲」；指定護甲只列特殊護甲，內建沒有時下拉停用並說明。
    assert.deepEqual([await grant("armor").locator(".user-content-ticks label").allTextContents(), await grant("armor").locator('select[aria-label="加入指定護甲"]').isDisabled(),
      await grant("armor").getByText("內建沒有特殊護甲").isVisible()], [["輕甲", "中甲", "重甲", "盾牌", "特殊護甲"], true, true], "armor offers special training; named armor waits for custom special armor");
    // 選擇：「＋新增選擇」選種類，只存資料；名稱不能和 {豁免} 這類名稱相同。
    await page.selectOption("#user-feat-choice-add", "list");
    const choiceRow = editor.locator(".user-content-group").first();
    await choiceRow.locator("input[type=text]").first().fill("抗性");
    await choiceRow.locator('input[aria-label="自訂清單"]').fill("迅捷");
    await save();
    assert.deepEqual([await messageOf(choiceRow.locator("input[type=text]").first()), await messageOf(choiceRow.locator('input[aria-label="自訂清單"]'))],
      ["名稱不能用大括號，也不能和 {熟練}、{豁免} 這類名稱相同。", "至少要 2 項，用頓號分隔。"]);
    await choiceRow.locator("input[type=text]").first().fill("風格");
    await choiceRow.locator('input[aria-label="自訂清單"]').fill("迅捷、沉穩");
    // 小型控制項：下拉和數字框不用基本規格的大尺寸（和文字差不多高）。
    assert.equal(await page.locator("#user-feat-grant-add").evaluate(select => select.getBoundingClientRect().height <= 36), true, "the add menu is compact");
    assert.equal(await page.evaluate(() => {
      const surface = document.querySelector('.app-dialog[data-variant="user-feat-editor"] .app-dialog__body') || document.querySelector('.app-dialog[data-variant="user-feat-editor"] .app-dialog__surface');
      return surface.scrollWidth <= surface.clientWidth;
    }), true, "the editor has no sideways scroll at 375px");
    await save();
    await editor.waitFor({ state: "detached" });
    const saved = await page.evaluate(() => UserContent.getState().feats[0]);
    assert.equal(/^g[a-z0-9]{4}$/u.test(saved.choices[0].id), true, "a choice gets its own id");
    assert.deepEqual([saved.choices.map(({ id, ...choice }) => choice), saved.grants], [[{ label: "風格", kind: "list", count: 1, items: ["迅捷", "沉穩"] }],
      { abilityIncrease: { choose: 1, from: ["int", "wis"] }, saves: { fixed: ["con"], choose: 1, from: ["int", "wis"] }, skills: { choose: 2, expertiseIfProficient: true },
        resistances: ["fire"], advantage: ["先攻", "隱匿"], armor: ["medium"], weapons: { categories: ["martial", "improvised"] }, weaponMastery: 1,
        unarmedStrike: { dice: "1d4", freeHandsDice: "1d6" } }],
    "grants and choices are saved in the shared shape");
    // 重新打開：每一項一行、收起，順序同選單。
    await page.evaluate(() => { void UserContent.openFeatEditor(UserContent.getState().feats[0].id); });
    await editor.waitFor();
    assert.deepEqual(await editor.locator(".user-content-grant").evaluateAll(rows => rows.map(row => [row.querySelector(".user-content-grant__title").textContent,
      row.querySelector(".user-content-grant__panel").hidden, row.querySelector(".user-content-grant__summary").textContent])),
    [["屬性+1", true, "智力或感知擇一（最高 20）"], ["豁免熟練", true, "體質，另外智力或感知擇一"], ["技能熟練", true, "任選二項（技能頁勾；已熟練改專精）"],
      ["傷害抗性", true, "火焰"], ["檢定優勢", true, "先攻、隱匿"], ["護甲", true, "中甲"], ["武器", true, "軍用武器、臨時武器、精通 1 種"], ["徒手傷害", true, "1d4，雙手都空 1d6"]],
    "reopening shows each grant as one collapsed line in menu order");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });

    // 不認得的欄位、條件與種類（之後的版本新增的）：編輯視窗看不懂的條件只能移除，其餘原樣留著；存檔（寫回內容庫）後還在。
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "4", __userContent: { version: 1, future: 1, companions: [{ id: "user-pet-aaaaaaaa", name: "影狼" }],
      feats: [{ id: "user-feat-future01", name: "未來", type: "general",
        prerequisite: { mode: "any", conditions: [{ kind: "toolProficiency", tool: "盜賊工具" }, { kind: "ability", abilities: ["str"], note: "n" }] },
        grants: { tools: 1, unarmed: { die: 6 } }, effects: [{ name: "效果", text: "說明", tone: "warm" }], hint: "之後才用" }] } }));
    await page.evaluate(() => { void UserContent.openFeatEditor("user-feat-future01"); });
    await editor.waitFor();
    assert.deepEqual(await editor.locator(".user-content-condition").evaluateAll(rows => rows.map(row => row.querySelector("select") ? "known" : row.textContent)),
      ["此版本無法辨識的條件（保留原樣）移除", "known"], "an unknown condition shows as kept-as-is");
    await page.fill("#user-feat-name", "未來二");
    await save();
    await editor.waitFor({ state: "detached" });
    const keptUnknown = fullUserLibrary({ future: 1, companions: [{ id: "user-pet-aaaaaaaa", name: "影狼" }], feats: [{ id: "user-feat-future01", name: "未來二", type: "general",
      prerequisite: { mode: "any", conditions: [{ kind: "toolProficiency", tool: "盜賊工具" }, { kind: "ability", abilities: ["str"], note: "n" }] },
      grants: { tools: 1, unarmed: { die: 6 } }, effects: [{ name: "效果", text: "說明", tone: "warm" }], hint: "之後才用" }] });
    assert.deepEqual(await page.evaluate(() => [UserContent.getState(), JSON.parse(dndStorage.getItem("dnd.userContentLibrary.v1"))]), [keptUnknown, keptUnknown],
      "editing keeps every unknown field and kind in memory and in the stored library");
    assert.equal(await page.evaluate(() => {
      applyStateObject({ class: "fighter", level: "4", str: "18", "feat-choice-fighter-level-4": "user-feat-future01", __userContent: UserContent.getState() });
      return getFeatUsageEntries().find(entry => entry.value === "user-feat-future01").usable;
    }), true, "an unknown condition counts as unmet, the other one can still satisfy an any-of prerequisite");
  } finally {
    await page.close();
  }
}

async function verifyUserFeatDialogs(browser, url) {
  const page = await newUiPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  // 「自訂內容」總覽（取代原本的自訂專長清單）。
  const manager = page.locator('.app-dialog[data-variant="user-library-overview"]');
  const editor = page.locator('.app-dialog[data-variant="user-feat-editor"]');
  const error = editor.locator("#user-feat-error");
  const fieldMessage = id => page.evaluate(id => {
    const message = document.getElementById(`${id}-message`);
    return message && !message.hidden ? message.textContent : "";
  }, id);
  const activeId = () => page.evaluate(() => document.activeElement?.id || "");
  const save = () => editor.locator(".app-dialog__button--primary").click();
  // 出錯的欄位（aria-invalid）與某個區塊下方顯示中的錯誤訊息。
  const invalidIds = () => page.evaluate(() => Array.from(document.querySelectorAll('.app-dialog[data-variant="user-feat-editor"] [aria-invalid="true"]'), node => node.id));
  const shownMessage = locator => locator.locator('.user-content-field-message[data-kind="error"]:not([hidden])')
    .evaluateAll(nodes => nodes[0]?.textContent ?? "");
  const discardPrompt = page.getByRole("alertdialog").filter({ hasText: "放棄這次的修改？" });
  // 自訂專長只從選單「系統」區的「自訂內容」總覽進去（2026-11-25 使用者決定：唯一入口），專長自動、自行管理兩種模式都一樣。
  const openManager = async () => {
    await page.click("#utility-menu-toggle");
    await page.click("#user-library-btn");
    await manager.waitFor();
  };
  const closeManager = async () => {
    await manager.getByRole("button", { name: "關閉", exact: true }).click();
    await manager.waitFor({ state: "detached" });
  };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(() => { applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier", dex: "10" }); showTab("basic"); });
    // 數值頁專長標題列不再有「管理自訂專長」（兩種模式都沒有）。
    assert.equal(await page.locator("#user-feat-manage").count(), 0, "the feat heading has no custom feat manager button");
    await openManager();
    assert.equal(await manager.locator('[data-kind="feats"] .user-library-empty').textContent(), "還沒有自訂專長。");
    await manager.locator('[data-kind="feats"] .user-content-add').click();
    await editor.waitFor();
    assert.equal(await activeId(), "user-feat-name", "the editor opens on the name field");
    assert.equal(await editor.locator(".user-content-intro").textContent(), "只有「給予」會自動套用，說明文字裡的效果網站不會計算。");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("user-feat-name").maxLength, document.querySelector(".user-content-item textarea").maxLength,
      document.querySelector(".user-content-field__head .user-content-counter").textContent]), [12, 1000, "0／12"], "inputs limit their length and show 已輸入／上限");
    assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll('.app-dialog[data-variant="user-feat-editor"] input, .app-dialog[data-variant="user-feat-editor"] select, .app-dialog[data-variant="user-feat-editor"] textarea'))
      .every(control => control.dataset.stateTransient === "true")), true, "editor controls never enter the character data");
    // 沒有修改時 Esc 直接關，不問。
    await page.keyboard.press("Escape");
    await manager.waitFor();
    assert.equal(await discardPrompt.count(), 0, "an untouched editor closes without asking");
    await manager.locator('[data-kind="feats"] .user-content-add').click();
    await editor.waitFor();

    // 錯誤：每個欄位各自標示，摘要只寫「有 N 個欄位要修正」（點了跳到第一個）；焦點到第一個錯的欄位。
    // 空白的必填欄位：計數看得出原因，只標紅框與警示色的計數（aria-describedby 指到計數），不另寫一行。
    await save();
    assert.equal(await error.textContent(), "有 3 個欄位要修正", "every invalid field is counted at once");
    assert.equal((await invalidIds()).length, 3);
    assert.equal(await fieldMessage("user-feat-name"), "", "an empty required name gets no extra line");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("user-feat-name-counter").classList.contains("user-content-counter--invalid"),
      document.getElementById("user-feat-name").getAttribute("aria-describedby").split(" ").includes("user-feat-name-counter")]), [true, true],
      "the counter turns to a warning and describes the field");
    assert.equal(await error.evaluate(summary => summary.nextElementSibling?.classList.contains("app-dialog__actions")), true, "the summary sits right above the buttons");
    assert.deepEqual([await activeId(), await page.getAttribute("#user-feat-name", "aria-invalid")], ["user-feat-name", "true"], "the first invalid field takes focus");
    await editor.locator(".app-dialog__button--secondary").focus();
    await error.getByRole("button", { name: "有 3 個欄位要修正" }).click();
    assert.equal(await activeId(), "user-feat-name", "the summary jumps to the first invalid field");
    await page.fill("#user-feat-name", "x");
    assert.deepEqual([await page.getAttribute("#user-feat-name", "aria-invalid"),
      await page.evaluate(() => document.getElementById("user-feat-name-counter").classList.contains("user-content-counter--invalid"))], [null, false],
      "typing in the field clears its mark");
    // 只有空白：計數看不出原因，欄位下方寫一行。
    await page.fill("#user-feat-name", "   ");
    await save();
    assert.equal(await fieldMessage("user-feat-name"), "名稱不能只有空白。");
    // 名稱不可和內建專長相同（前後空白不算）。
    await page.fill("#user-feat-name", " 警覺 ");
    await save();
    assert.equal(await fieldMessage("user-feat-name"), "已有同名的專長。", "a built-in feat name is refused in the editor");
    // 貼上超過 12 字：截掉並在欄位下方說明。
    await page.evaluate(() => {
      const input = document.getElementById("user-feat-name");
      input.value = "";
      const data = new DataTransfer();
      data.setData("text", "很長很長很長很長很長很長很長的名稱");
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      input.value = "很長很長很長很長很長很長";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(await fieldMessage("user-feat-name"), "已截到 12 字", "a truncated paste is explained under the field");
    await page.fill("#user-feat-name", "雙持防禦");
    assert.equal(await fieldMessage("user-feat-name"), "", "the truncation note clears on the next edit");
    await save();
    const firstEffect = editor.locator(".user-content-item").first();
    assert.deepEqual([await error.textContent(), (await invalidIds()).map(id => id.replace(/-\d+$/u, ""))], ["有 2 個欄位要修正", ["user-feat-effect-name", "user-feat-effect-text"]],
      "an empty effect name and text are marked");
    await firstEffect.locator('input[id^="user-feat-effect-name-"]').fill("格擋");
    await save();
    assert.deepEqual([await error.textContent(), (await invalidIds()).map(id => id.replace(/-\d+$/u, ""))], ["有 1 個欄位要修正", ["user-feat-effect-text"]]);
    // 合計：每項 1000 字且不超過整個專長剩下的字數；用完時不能再新增效果，儲存時講合計。
    const addEffect = editor.locator(".user-content-section").first().locator(".user-content-add");
    await addEffect.click();
    const secondEffect = editor.locator(".user-content-item").nth(1);
    await secondEffect.locator('input[id^="user-feat-effect-name-"]').fill("追擊");
    await firstEffect.locator("textarea").fill("字".repeat(1000));
    assert.deepEqual([await secondEffect.locator("textarea").evaluate(input => input.maxLength), await editor.locator(".user-content-totals").textContent(),
      await addEffect.isDisabled(), await editor.locator(".user-content-section .user-content-tools").first().textContent()],
      [0, "合計 1000／1000", true, "＋新增效果說明合計已達 1000 字"], "the feat total caps every effect and stops new effects");
    await save();
    assert.equal(await shownMessage(secondEffect), "說明合計已達 1000 字，請縮短其他效果的說明，或刪掉這一項。", "an empty effect after the total is used up is explained by the total");
    await firstEffect.locator("textarea").fill("雙持武器時 AC +1。");
    assert.equal(await secondEffect.locator("textarea").evaluate(input => input.maxLength), 1000 - "雙持武器時 AC +1。".length, "room comes back when the first effect shrinks");
    await secondEffect.locator('input[id^="user-feat-effect-name-"]').fill("格擋");
    await secondEffect.locator("textarea").fill("**反應**：再 +1。");
    await save();
    assert.equal(await shownMessage(secondEffect), "和前面的效果同名（第 2 項）。");
    await secondEffect.locator('input[id^="user-feat-effect-name-"]').fill("追擊");
    // 先決條件：「＋新增條件」加一列（預設屬性 13+），沒勾屬性就存，錯誤寫在那一列下面。
    const prerequisite = editor.locator(".user-content-prerequisite");
    assert.deepEqual([await prerequisite.locator(".user-content-condition").count(), await page.locator("#user-feat-prerequisite-mode").isVisible()], [0, false],
      "a new feat starts without conditions and without the all/any switch");
    await prerequisite.getByRole("button", { name: "＋新增條件" }).click();
    await save();
    assert.equal(await shownMessage(prerequisite.locator(".user-content-condition")), "請至少勾一項屬性。", "the error sits under the condition");
    await prerequisite.locator('.user-content-condition input[value="dex"]').check();
    assert.equal(await prerequisite.locator('.user-content-condition [aria-invalid="true"]').count(), 0, "ticking an ability clears the condition's mark");
    await editor.locator(".user-content-section").nth(1).locator(".user-content-add").click();
    const action = editor.locator(".user-content-item--action");
    await action.locator("select").selectOption("reaction");
    const actionLabel = action.locator('input[id^="user-feat-action-label-"]');
    const dice = action.locator('input[id^="user-feat-action-dice-"]');
    const dicePreview = action.locator(".user-content-dice-preview");
    await actionLabel.fill("");
    await save();
    assert.deepEqual([await error.textContent(), await actionLabel.getAttribute("aria-invalid"), await shownMessage(action)], ["有 1 個欄位要修正", "true", ""],
      "an empty button name is marked by its counter only");
    await actionLabel.fill("格擋");
    // 骰式：不截斷（超過 40 字照打、由檢查擋），錯誤訊息依狀況說明，只點名不認得的名稱；全形自動轉半形。
    assert.deepEqual([await dice.getAttribute("maxlength"), await dicePreview.textContent()], [null, "不擲骰。"]);
    for (const [template, message] of [
      ["1d7", "骰面只能是 d3、d4、d6、d8、d10、d12、d20、d100。"], ["d6", "骰子前面要寫骰數，例如 1d6。"], ["1d8+", "＋、－ 後面要接數字或骰子。"],
      ["1d8++2", "＋、－ 後面要接數字或骰子。"], ["1d8+{foo}", "不認得「{foo}」。"], ["1d8+".padEnd(41, "1"), "骰式最多 40 字。"]
    ]) {
      await dice.fill(template);
      assert.deepEqual([await dice.inputValue(), await dicePreview.textContent()], [template, message], `dice preview for ${template}`);
    }
    await dice.fill("1d7");
    await save();
    assert.equal(await shownMessage(action), "骰面只能是 d3、d4、d6、d8、d10、d12、d20、d100。");
    assert.equal(await page.evaluate(() => document.activeElement?.id.startsWith("user-feat-action-dice-")), true, "the invalid dice field takes focus");
    await dice.fill("１ｄ８＋２");
    assert.equal(await dicePreview.textContent(), "目前會擲：1d8+2", "full-width digits and signs are read as half-width");
    await dice.fill("{力量}d6");
    assert.equal(await action.locator(".user-content-note", { hasText: "屬性調整值可能是 0 或負數" }).isVisible(), true, "an ability used as a dice count shows a reminder");
    await dice.fill("1d8+");
    // 骰式能用的名稱收在標籤旁的 (i)：只列骰式能用的（屬性調整值、熟練、等級、法術命中），點了插在游標位置。
    await action.getByRole("button", { name: "骰式（選填）可以用的名稱" }).click();
    const diceTips = action.locator('[id^="user-feat-action-dice-"][id$="-name-tips"]');
    assert.deepEqual(await diceTips.locator(".user-name-tips__group-title").allTextContents(), ["屬性調整值", "熟練／等級／法術"],
      "the dice (i) lists only the names a dice template accepts");
    await diceTips.getByRole("button", { name: "插入 {感知}" }).click();
    assert.equal(await dice.inputValue(), "1d8+{感知}", "name buttons insert at the cursor");
    // Esc 只收起 (i)，編輯視窗還在。
    await page.keyboard.press("Escape");
    assert.deepEqual([await diceTips.isVisible(), await editor.isVisible()], [false, true], "Esc closes the name tips, not the editor");
    assert.equal(await dicePreview.textContent(), "目前會擲：1d8（感知 +0）", "the preview substitutes the current sheet values");
    // 連點儲存：第一下就停用，多的那一下不會把重新打開的清單關掉。
    await editor.locator(".app-dialog__button--primary").dblclick();
    await editor.waitFor({ state: "detached" });
    await page.waitForTimeout(300);
    assert.equal(await manager.isVisible(), true, "a double click on save leaves the reopened overview open");
    assert.equal(await page.evaluate(() => UserContent.getState().feats.length), 1, "a double click saves once");
    assert.deepEqual([await manager.locator(".user-library-item__name").textContent(), await manager.locator(".user-library-item__type").textContent(),
      await manager.locator('[data-kind="feats"] .user-library-item__usage').textContent(), await manager.locator('[data-kind="feats"] .user-library-kind__count').textContent()],
    ["雙持防禦", "通用", "", "1 個（上限 30）"], "the saved feat is listed with its category, no usage text while unused, and the count");
    const saved = await page.evaluate(() => UserContent.getState().feats[0]);
    assert.deepEqual({ ...saved, id: saved.id.replace(/[a-z0-9]{8}$/u, "x") }, { id: "user-feat-x", name: "雙持防禦", type: "general",
      prerequisite: { mode: "all", conditions: [{ kind: "ability", abilities: ["dex"] }] },
      effects: [{ name: "格擋", text: "雙持武器時 AC +1。" }, { name: "追擊", text: "**反應**：再 +1。" }],
      actions: [{ n: 1, mode: "reaction", label: "格擋", level: 4, dice: "1d8+{感知}" }], actionSeq: 1 });
    assert.deepEqual(await page.evaluate(() => [JSON.parse(dndStorage.getItem("dnd.userContentLibrary.v1")).feats[0].name, Object.hasOwn(JSON.parse(dndStorage.getItem("dndchar_autosave_v1")), "__userContent")]),
      ["雙持防禦", false], "saving the editor writes the device library, not the character");
    await closeManager();

    // 選單：自訂專長排在通用專長最後，「名稱(類別)」（最後一組「自創專長」）；選了之後總覽寫「這個角色：使用中」、類別鎖住（使用位置的字樣在刪除確認檢查）。
    const featId = saved.id;
    assert.equal(await page.locator(`#derived-feat-fighter-level-4 option[value="${featId}"]`).textContent(), "雙持防禦(通用)");
    await page.selectOption("#derived-feat-fighter-level-4", featId);
    assert.equal(await page.locator("#derived-feat-fighter-level-4-desc .feat-eligibility-warning").textContent(), "角色未達專長使用條件：敏捷未達 13。", "the dex prerequisite is checked and the warning names it");
    const rowLabel = await page.locator('#feats-area label[for="derived-feat-fighter-level-4"]').textContent();
    await openManager();
    assert.equal(await manager.locator('[data-kind="feats"] .user-library-item__usage').textContent(), "這個角色：使用中", "the overview says this character uses the feat");
    await manager.locator(".user-library-item__edit").click();
    assert.equal(await page.locator("#user-feat-type").isDisabled(), true, "a feat in use cannot change category");
    // 有修改時 Esc 先問：繼續編輯留在視窗，放棄修改才關、不存。
    await page.fill("#user-feat-name", "不要存");
    await page.keyboard.press("Escape");
    await discardPrompt.waitFor();
    await discardPrompt.getByRole("button", { name: "繼續編輯" }).click();
    assert.deepEqual([await editor.isVisible(), await page.inputValue("#user-feat-name")], [true, "不要存"], "continuing keeps the edit");
    await editor.locator(".app-dialog__close").click();
    await discardPrompt.getByRole("button", { name: "放棄修改" }).click();
    await manager.waitFor();
    assert.equal(await page.evaluate(() => UserContent.getState().feats[0].name), "雙持防禦", "discarding keeps the saved feat");
    // 改名：選單文字跟著改，選擇保留。
    await manager.locator(".user-library-item__edit").click();
    await page.fill("#user-feat-name", "雙持守護");
    await save();
    await manager.waitFor();
    await closeManager();
    assert.deepEqual(await page.evaluate(id => [document.getElementById("derived-feat-fighter-level-4").value,
      document.querySelector(`#derived-feat-fighter-level-4 option[value="${id}"]`).textContent,
      document.querySelector(`#feat-choice-fighter-level-4 option[value="${id}"]`).textContent], featId),
      [featId, "雙持守護(通用)", "雙持守護(通用)"], "renaming refreshes every menu and keeps the selection");

    // 條件改成護甲訓練（同一列換種類）：護甲下拉只在選了護甲訓練時顯示，屬性勾選框收起；說明副標跟著改。
    await openManager();
    await manager.locator(".user-library-item__edit").click();
    const condition = editor.locator(".user-content-condition").first();
    const conditionKind = condition.locator('select[id^="user-feat-condition-"]:not([id$="-armor"]):not([id$="-feat"])');
    const conditionArmor = condition.locator('select[id$="-armor"]');
    assert.equal(await conditionArmor.isVisible(), false, "the armor dropdown waits for its condition kind");
    await conditionKind.selectOption("armor");
    assert.deepEqual([await conditionArmor.isVisible(), await condition.locator('input[value="dex"]').isVisible()], [true, false]);
    await conditionArmor.selectOption("shield");
    await save();
    await manager.waitFor();
    await closeManager();
    const shieldCondition = { mode: "all", conditions: [{ kind: "armor", armor: "shield" }] };
    assert.deepEqual(await page.evaluate(id => [UserContent.getState().feats[0].prerequisite, getFeatRules(id).prerequisite,
      document.querySelector("#derived-feat-fighter-level-4-desc .feat-desc-subtitle").textContent], featId),
      [shieldCondition, shieldCondition, "通用專長（4 級以上；具盾牌訓練）"], "an armor training prerequisite saves, applies and shows in the subtitle");

    // 兩個以上條件：上方出現「全部符合／任一符合」；重複的條件擋下；移除到剩一個時切換收起（存成 all）。
    await openManager();
    await manager.locator(".user-library-item__edit").click();
    const conditions = editor.locator(".user-content-condition");
    await editor.getByRole("button", { name: "＋新增條件" }).click();
    assert.equal(await page.locator("#user-feat-prerequisite-mode").isVisible(), true, "two conditions show the all/any switch");
    await conditions.nth(1).locator('select[id^="user-feat-condition-"]:not([id$="-armor"]):not([id$="-feat"])').selectOption("armor");
    await conditions.nth(1).locator('select[id$="-armor"]').selectOption("shield");
    await save();
    assert.equal(await shownMessage(conditions.nth(1)), "和第 1 個條件重複，請改掉或移除。");
    await conditions.nth(1).locator('select[id^="user-feat-condition-"]:not([id$="-armor"]):not([id$="-feat"])').selectOption("ability");
    await conditions.nth(1).locator('input[value="str"]').check();
    await page.selectOption("#user-feat-prerequisite-mode", "any");
    await save();
    await manager.waitFor();
    await closeManager();
    assert.deepEqual(await page.evaluate(() => [UserContent.getState().feats[0].prerequisite,
      document.querySelector("#derived-feat-fighter-level-4-desc .feat-desc-subtitle").textContent]),
      [{ mode: "any", conditions: [{ kind: "armor", armor: "shield" }, { kind: "ability", abilities: ["str"] }] }, "通用專長（4 級以上；具盾牌訓練 或 力量 13+）"],
      "an any-of prerequisite saves and reads with 或");
    await openManager();
    await manager.locator(".user-library-item__edit").click();
    await conditions.nth(1).getByRole("button", { name: "移除" }).click();
    assert.deepEqual([await conditions.count(), await page.locator("#user-feat-prerequisite-mode").isVisible(),
      await page.evaluate(() => document.activeElement?.id?.startsWith("user-feat-condition-"))], [1, false, true],
      "removing a condition hides the switch and moves focus to the remaining condition");
    await save();
    await manager.waitFor();
    await closeManager();
    assert.deepEqual(await page.evaluate(() => UserContent.getState().feats[0].prerequisite), shieldCondition, "one condition is stored as all");

    // 已有某專長、軍用武器熟練（21.7）：專長下拉依類別分組、自訂排最後、不列自己；沒選專長擋下；條件列下方各有一句說明。
    const kindOf = row => row.locator('select[id^="user-feat-condition-"]:not([id$="-armor"]):not([id$="-feat"])');
    const shownNote = row => row.locator(".user-content-condition__note:not([hidden])").evaluateAll(nodes => nodes[0]?.textContent ?? "");
    await openManager();
    await manager.locator(".user-library-item__edit").click();
    await editor.getByRole("button", { name: "＋新增條件" }).click();
    await kindOf(conditions.nth(1)).selectOption("feat");
    const featRef = conditions.nth(1).locator('select[id$="-feat"]');
    assert.deepEqual(await featRef.evaluate((select, id) => [select.options[0].textContent, Array.from(select.querySelectorAll("optgroup"), group => group.label),
      Array.from(select.options).some(option => option.value === id), Array.from(select.options).some(option => option.textContent === "擒抱者(通用)")], featId),
    ["請選擇專長", ["起源專長", "通用專長", "戰鬥風格專長", "傳奇恩惠專長"], false, true], "the feat list groups built-in feats by category and leaves out the feat being edited");
    assert.equal(await shownNote(conditions.nth(1)), "排在這一格前面、而且可用的專長才算；可重複的專長有一次就算。");
    await save();
    assert.equal(await shownMessage(conditions.nth(1)), "請選一個專長。");
    await featRef.selectOption("擒抱者");
    await editor.getByRole("button", { name: "＋新增條件" }).click();
    await kindOf(conditions.nth(2)).selectOption("martialWeapons");
    assert.deepEqual([await conditions.nth(2).locator('select[id$="-feat"]').isVisible(), await shownNote(conditions.nth(2))],
      [false, "要熟練「全部軍用武器」；只熟練部分軍用武器（例如盜賊、武僧）不算。"]);
    await save();
    await manager.waitFor();
    await closeManager();
    assert.deepEqual(await page.evaluate(() => [UserContent.getState().feats[0].prerequisite,
      document.querySelector("#derived-feat-fighter-level-4-desc .feat-desc-subtitle").textContent]),
    [{ mode: "all", conditions: [{ kind: "armor", armor: "shield" }, { kind: "feat", feat: "擒抱者" }, { kind: "martialWeapons" }] },
      "通用專長（4 級以上；具盾牌訓練 且 具專長「擒抱者」 且 具軍用武器熟練）"], "both new conditions save and read in the subtitle");
    // 選的自訂專長被刪掉：條件照留，下拉第一項寫「找不到的自訂專長（已刪除）」、紅框與提示；不改也能儲存。
    const libraryBefore = await page.evaluate(() => UserContent.getState());
    await page.evaluate(() => {
      const library = UserContent.getState();
      library.feats[0].prerequisite = { mode: "all", conditions: [{ kind: "feat", feat: "user-feat-gone0000" }] };
      UserContent.replaceLibrary(library);
    });
    await openManager();
    await manager.locator(".user-library-item__edit").click();
    const goneRef = conditions.first().locator('select[id$="-feat"]');
    assert.deepEqual([await goneRef.evaluate(select => select.selectedOptions[0].textContent), await goneRef.getAttribute("aria-invalid"),
      await conditions.first().locator(".user-content-condition__missing").isVisible()], ["找不到的自訂專長（已刪除）", "true", true], "a deleted feat reference is kept and flagged");
    await save();
    await manager.waitFor();
    await closeManager();
    assert.deepEqual(await page.evaluate(() => [UserContent.getState().feats[0].prerequisite.conditions,
      document.querySelector("#derived-feat-fighter-level-4-desc .feat-desc-subtitle").textContent]),
    [[{ kind: "feat", feat: "user-feat-gone0000" }], "通用專長（4 級以上；具專長「找不到的自訂專長」）"], "saving keeps the missing reference");
    // 刪除被別的自訂專長當先決條件的專長：確認視窗多一句是誰在用它。
    await page.evaluate(id => {
      const library = UserContent.getState();
      library.feats[0].prerequisite = { mode: "all", conditions: [{ kind: "ability", abilities: ["str"] }] };
      library.feats.push({ id: "user-feat-needsref", name: "傳承", type: "general", effects: [{ name: "效果", text: "說明。" }],
        prerequisite: { mode: "all", conditions: [{ kind: "feat", feat: id }] } });
      UserContent.replaceLibrary(library);
    }, featId);
    await openManager();
    await manager.locator(".user-library-item__edit").first().click();
    await editor.locator(".user-content-delete").click();
    const refDecision = page.locator(".app-dialog").filter({ hasText: "刪除自訂專長" });
    assert.match(await refDecision.textContent(), /有 1 個自訂專長把它當先決條件：傳承。刪除後那個條件會變成找不到。/u, "the confirmation names the feats that depend on it");
    await refDecision.getByRole("button", { name: "取消" }).click();
    await editor.locator(".app-dialog__button--secondary").click();
    await manager.waitFor();
    await closeManager();
    await page.evaluate(library => UserContent.replaceLibrary(library), libraryBefore);
    await page.evaluate(id => {
      const library = UserContent.getState();
      library.feats[0].prerequisite = { mode: "all", conditions: [{ kind: "armor", armor: "shield" }] };
      UserContent.replaceLibrary(library);
      return id;
    }, featId);

    // 次數資源：勾了才填；固定次數 1～20；跑團按鈕可以「使用時扣 1 次」。
    await openManager();
    await manager.locator(".user-library-item__edit").click();
    assert.equal(await page.locator("#user-feat-resource-count").isVisible(), false, "resource fields wait for the checkbox");
    await page.check("#user-feat-resource-enabled");
    await page.fill("#user-feat-resource-count", "25");
    await save();
    assert.deepEqual([await error.textContent(), await fieldMessage("user-feat-resource-count")], ["有 1 個欄位要修正", "固定次數請填 1～20。"]);
    await page.fill("#user-feat-resource-count", "2");
    await page.selectOption("#user-feat-resource-short", "all");
    await page.check('input[id^="user-feat-action-use-"]');
    // 跑團按鈕的序號只增不減：刪掉第 1 個、新增一個，留下的是 2 號，新的是 3 號（不重用 1）。
    await editor.locator(".user-content-section").nth(1).locator(".user-content-add").click();
    await editor.locator(".user-content-item--action").nth(1).locator('input[id^="user-feat-action-label-"]').fill("追擊");
    await editor.locator(".user-content-item--action").first().locator(".user-content-item__remove").click();
    await editor.locator(".user-content-section").nth(1).locator(".user-content-add").click();
    await editor.locator(".user-content-item--action").nth(1).locator('input[id^="user-feat-action-label-"]').fill("格擋");
    await save();
    await manager.waitFor();
    await closeManager();
    assert.deepEqual(await page.evaluate(() => { const feat = UserContent.getState().feats[0]; return [feat.resource, feat.actions.map(action => [action.n, action.label]), feat.actionSeq]; }),
      [{ uses: { kind: "fixed", count: 2 }, recover: { short: "all" } }, [[2, "追擊"], [3, "格擋"]], 3], "the resource saves and button numbers are never reused");

    // 儲存失敗（內容庫寫不進 LocalStorage，例如容量滿）：視窗留著、顯示錯誤，原設定保留。
    await openManager();
    await manager.locator(".user-library-item__edit").click();
    await page.evaluate(() => {
      window.__realSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === "dnd.userContentLibrary.v1") throw new DOMException("full", "QuotaExceededError");
        return window.__realSetItem.call(this, key, value);
      };
    });
    await page.fill("#user-feat-name", "存不了");
    await save();
    assert.equal(await error.textContent(), "無法儲存：瀏覽器的儲存空間可能已滿，原設定已保留。請先匯出 JSON 備份，再刪掉用不到的資料後重試。");
    assert.equal(await editor.isVisible(), true, "a failed save keeps the editor open");
    assert.equal(await page.evaluate(id => [UserContent.getState().feats[0].name, getFeatName(id), JSON.parse(dndStorage.getItem("dnd.userContentLibrary.v1")).feats[0].name].join("/"), featId),
      "雙持守護/雙持守護/雙持守護", "a failed save keeps the previous feat");
    await page.evaluate(() => { Storage.prototype.setItem = window.__realSetItem; });

    // 刪除使用中的專長：列出使用位置（和專長列同一個字樣），取消不刪；確認後清掉選擇。
    await editor.locator(".user-content-delete").click();
    const decision = page.locator(".app-dialog").filter({ hasText: "刪除自訂專長" });
    assert.match(await decision.textContent(), new RegExp(`目前用在：${rowLabel}。刪除後這些位置會改回未選擇，之後也不能再選它。`
      + "這台裝置上刪了就沒有了；之前匯出的 JSON 檔還留著，可以用「從 JSON 檔加入」加回來。", "u"),
      "the confirmation lists where the feat is used, that it can no longer be picked and how to add it back");
    await decision.getByRole("button", { name: "取消" }).click();
    assert.equal(await editor.isVisible(), true, "cancelling the deletion returns to the editor");
    await editor.locator(".user-content-delete").click();
    await page.locator(".app-dialog").filter({ hasText: "刪除自訂專長" }).getByRole("button", { name: "刪除專長" }).click();
    await manager.waitFor();
    assert.equal(await manager.locator('[data-kind="feats"] .user-library-empty').textContent(), "還沒有自訂專長。");
    await closeManager();
    assert.deepEqual(await page.evaluate(id => [UserContent.getState(), document.getElementById("derived-feat-fighter-level-4").value,
      document.getElementById("feat-choice-fighter-level-4").value, getFeatRules(id), Object.hasOwn(JSON.parse(dndStorage.getItem("dndchar_autosave_v1")), "__userContent")], featId),
      [null, "", "", null, false], "deleting clears the selection, the rules and the saved custom content");

    // 自訂背景使用中的起源專長不能刪（自訂背景必須有起源專長）。
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "custom",
      __userContent: { version: 1, feats: [{ id: "user-feat-bgorigin", name: "夜行者", type: "origin", effects: [{ name: "夜視", text: "黑暗中看得見。" }] }] },
      __customBackground: { 名稱: "夜巡人", 擴充: true, 屬性: "力量,敏捷,體質", 專長: "user-feat-bgorigin", 技能熟練: "運動,隱匿", 工具熟練: "里拉琴",
        裝備: "A、B 二擇一", 裝備A: "長棍", 裝備B: "50 金幣", 描述: "" } }));
    await openManager();
    assert.equal(await manager.locator('[data-kind="feats"] .user-library-item__usage').textContent(), "這個角色：使用中", "a custom background's origin feat counts as in use");
    await manager.locator(".user-library-item__edit").click();
    await editor.locator(".user-content-delete").click();
    const blocked = page.locator(".app-dialog").filter({ hasText: "無法刪除自訂專長" });
    assert.match(await blocked.textContent(), /請先在自訂背景改選其他起源專長/u);
    await blocked.locator(".app-dialog__button--primary").click();
    assert.equal(await editor.isVisible(), true);
    await page.keyboard.press("Escape");
    await closeManager();
    assert.equal(await page.evaluate(() => [UserContent.getState().feats.length, CustomBackground.getState().專長].join("/")), "1/user-feat-bgorigin", "the custom background keeps its feat");

    // 上限：內容庫 30 個自訂專長時不能再新增；名稱太長用省略號，「編輯」不換行。
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "soldier",
      __userContent: { version: 1, feats: Array.from({ length: 30 }, (_, index) => ({ id: `user-feat-limit${String(index).padStart(3, "0")}`, name: `專長${index + 1}長長長長長長長`, type: "general",
        effects: [{ name: "效果", text: "說明" }] })) } }));
    await openManager();
    assert.deepEqual([await manager.locator('[data-kind="feats"] .user-content-add').isDisabled(), (await manager.locator('[data-kind="feats"] .user-library-kind__tools').textContent()).includes("最多 30 個自訂專長")],
      [true, true], "the add button stops at 30 custom feats");
    await closeManager();

    // 窄螢幕：視窗不橫向捲動，「編輯」一行。
    await page.setViewportSize({ width: 360, height: 740 });
    await openManager();
    assert.equal(await manager.locator(".user-library-item__edit").first().evaluate(button => getComputedStyle(button).whiteSpace), "nowrap");
    await manager.locator(".user-library-item__edit").first().click();
    await editor.locator(".user-content-section").nth(1).locator(".user-content-add").click();
    assert.equal(await editor.locator(".app-dialog__body").evaluate(body => body.scrollWidth <= body.clientWidth), true, "the editor fits a 360px screen");
    await page.keyboard.press("Escape");
    await discardPrompt.getByRole("button", { name: "放棄修改" }).click();
    assert.equal(await manager.locator(".app-dialog__body").evaluate(body => body.scrollWidth <= body.clientWidth), true, "the overview fits a 360px screen");
    await closeManager();
    assert.equal(await page.locator("#feat-management-section .feat-section-heading").evaluate(heading => heading.scrollWidth <= heading.clientWidth), true,
      "the feat heading wraps instead of overflowing");
  } finally {
    await page.close();
  }
}

// 自訂專長的「給予」：技能熟練、專精與工具只算進技能頁的缺項與多勾提醒（proficiency-check.js），不替玩家勾。
async function verifyUserFeatProficiencyGrants(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  // 技能熟練、專精：固定給的技能指名提醒；「技能頁勾 N 項」比照內建專長的 skillChoice；工具是名額。都不替玩家勾。
  const feat = grants => ({ version: 1, feats: [{ id: "user-feat-grants01", name: "鍛鍊", type: "general", grants, effects: [{ name: "鍛鍊", text: "學會新技能。" }] }] });
  const base = { class: "fighter", level: "4", race: "dwarf", background: "soldier", "tool-proficiency-0": "骰子",
    str: "10", dex: "10", con: "10", int: "10", wis: "10", cha: "10", "prof-運動": true, "prof-威嚇": true, "prof-體操": true, "prof-察覺": true };
  const check = state => page.evaluate(state => {
    // 每個案例從全部沒勾、只有背景工具列開始（applyStateObject 只改有寫的欄位）。
    const cleared = Object.fromEntries(Array.from(document.querySelectorAll('#tab-skills input[id^="prof-"], #tab-skills input[id^="exp-"]'), input => [input.id, false]));
    applyCharacterWithLibrary({ ...cleared, "tool-proficiency-list-count": 1, ...state });
    return { issues: ProficiencyCheck.getIssues()?.map(issue => issue.message) ?? null, extras: ProficiencyCheck.getExtraIssues().map(issue => issue.message),
      expertise: Array.from(document.querySelectorAll('#tab-skills input[id^="exp-"]:checked'), input => input.id) };
  }, { ...base, ...state }).then(({ expertise, ...result }) => (state.debugExpertise ? { ...result, expertise } : result));
  const extraSkills = { "prof-奧祕": true, "prof-宗教": true, "prof-醫藥": true };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.ProficiencyCheck && window.SpellManagement?.getEntries);
    assert.deepEqual(await check({}), { issues: [], extras: [] }, "the base character has every slot filled and nothing extra");
    assert.deepEqual((await check(extraSkills)).extras, ["技能熟練多勾 3 項：奧祕、宗教、醫藥。"], "three extra skills without a source are reported");
    const fixed = { ...extraSkills, "feat-choice-fighter-level-4": "user-feat-grants01", __userContent: feat({ skills: ["奧祕", "宗教", "醫藥"] }) };
    assert.deepEqual(await check(fixed), { issues: [], extras: [] }, "three fixed skills absorb the 3 extra skills");
    assert.deepEqual(await check({ ...fixed, "prof-宗教": false, "prof-醫藥": false }), { issues: ["鍛鍊：技能頁還要勾熟練 宗教、醫藥。"], extras: [] },
      "the reminder names the fixed skills that are not ticked yet");
    const sheet = { ...extraSkills, "feat-choice-fighter-level-4": "user-feat-grants01", __userContent: feat({ skills: { choose: 3 } }) };
    assert.deepEqual(await check(sheet), { issues: [], extras: [] }, "a 技能頁勾 3 項 grant absorbs the 3 extra skills");
    assert.deepEqual(await check({ ...sheet, "prof-宗教": false, "prof-醫藥": false }), { issues: ["鍛鍊：技能頁還要勾熟練 2 項。"], extras: [] },
      "an unfilled 技能頁勾 grant is reported under the feat's name");
    assert.deepEqual((await check({ ...fixed, "feat-choice-fighter-level-4": "" })).extras, ["技能熟練多勾 3 項：奧祕、宗教、醫藥。"],
      "unselecting the feat brings the extra-skill reminder back");
    // 工具與專精：各自一條提醒，補上就消失；勾選與工具列都是玩家自己的操作。固定的專精只開放那個技能的專精格。
    const toolsAndExpertise = { "feat-choice-fighter-level-4": "user-feat-grants01", __userContent: feat({ tools: 1, expertise: ["運動"] }) };
    assert.deepEqual((await check(toolsAndExpertise)).issues, ["鍛鍊：還要填工具 1 項。", "鍛鍊：技能頁還要勾專精 運動。"]);
    assert.deepEqual(await page.evaluate(() => [document.getElementById("exp-運動").disabled, document.getElementById("exp-察覺").disabled]), [false, true],
      "only the granted skill can take expertise");
    assert.deepEqual(await check({ ...toolsAndExpertise, "exp-運動": true, "tool-proficiency-list-count": 2, "tool-proficiency-1": "盜賊工具" }),
      { issues: [], extras: [] }, "an added tool row and a ticked expertise fill the feat's slots");
    // 「已熟練改專精」：可選範圍內的技能都能勾專精（同尋物好手）。
    await check({ "feat-choice-fighter-level-4": "user-feat-grants01", __userContent: feat({ skills: { choose: 1, from: ["察覺", "洞悉"], expertiseIfProficient: true } }) });
    assert.deepEqual(await page.evaluate(() => [document.getElementById("exp-察覺").disabled, document.getElementById("exp-運動").disabled]), [false, true],
      "the either-or grant opens expertise for its skills");
    // 沒有這個專長時戰士沒有專精來源：專精格不顯示，已勾的專精照既有規則退回熟練。
    // （作品留在內容庫，套用角色資料不會拿下；這裡明確取消選擇。）
    assert.deepEqual(await check({ "feat-choice-fighter-level-4": "", "exp-運動": true, debugExpertise: true }), { issues: [], extras: [], expertise: [] },
      "without the feat the expertise box goes away and the skill falls back to proficiency");
    assert.equal(await page.evaluate(() => [document.getElementById("exp-運動").disabled, document.getElementById("prof-運動").checked].join("/")), "true/true");
    assert.equal(await page.evaluate(() => Object.hasOwn(collectStateObject(), "__proficiencyGrants")), false, "grants add no saved state of their own");
  } finally {
    await page.close();
  }
}

// 自訂專長的給予（user-content.js 的 grants；玩家選的豁免、抗性在專長方框裡選，feat-ui.js）：
// 護甲／武器熟練真的影響攻擊加值與未熟練警示、豁免熟練照職業豁免的做法勾、武器精通名額接攻擊列的精通標籤、
// 可重複的專長每格各自選且走 autosave／JSON／分享三條路、自行管理的列、改了選項清單後保留並標示、缺項提醒、舊格式轉換、不認得的欄位保留。
function userGrantContent() {
  return { version: 1, feats: [
    { id: "user-feat-armored1", name: "披甲", type: "general", repeatable: true,
      grants: { armor: ["medium", "shield"], weapons: { categories: ["martial"] }, saves: { choose: 1, from: ["str", "dex", "con"] }, weaponMastery: 1 },
      effects: [{ name: "披甲", text: "學會穿中甲與盾牌。" }], future: { note: "之後的版本才用" } },
    { id: "user-feat-element1", name: "元素專精", type: "general", repeatable: true, grants: { resistances: { choose: 1, from: ["acid", "cold", "fire"] } },
      effects: [{ name: "元素", text: "選了{抗性}。" }] },
    { id: "user-feat-steady01", name: "沉著", type: "general", grants: { saves: ["wis", "cha"] }, effects: [{ name: "沉著", text: "感知與魅力豁免熟練。" }] }
  ] };
}

async function verifyUserFeatGrantEffects(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  const base = { class: "wizard", level: "8", race: "human", background: "sage", str: "14", dex: "10", con: "12", int: "16", wis: "10", cha: "10",
    mainHand: "長劍", offHand: "盾牌", offHandAsMain: false, armor: "鱗甲", "prof-str": false, "prof-dex": false, "prof-con": false, "prof-int": true, "prof-wis": true, "prof-cha": false,
    "feat-choice-wizard-level-4": "", "feat-choice-wizard-level-8": "", __userContent: userGrantContent() };
  const sheet = () => page.evaluate(() => ({
    hit: document.getElementById("atk-main-hit").value,
    warnings: Array.from(document.querySelectorAll("#equipment-loadout-summary-content .equipment-proficiency-warning"), tip => tip.dataset.skill),
    saves: ["str", "dex", "con", "wis", "cha"].filter(ability => document.getElementById(`prof-${ability}`).checked),
    con: document.getElementById("save-con").value,
    badge: document.getElementById("atk-main-mastery").hidden ? "" : document.getElementById("atk-main-mastery").textContent
  }));
  const select = (id, value) => page.evaluate(([id, value]) => {
    const control = document.getElementById(id);
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }, [id, value]);
  const issues = () => page.evaluate(() => getClassFeatureChoiceIssues().map(issue => issue.message).filter(message => /披甲|元素專精|沉著/u.test(message)));
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries && typeof syncUserGrantedSaves === "function");
    await page.evaluate(state => applyCharacterWithLibrary(state), base);
    // 沒選專長：法師不熟練長劍（命中只有力量 +2）、盾牌與中甲都警示。
    assert.deepEqual(await sheet(), { hit: "+2", warnings: ["武器未熟練", "盾牌未熟練", "護甲未熟練"], saves: ["wis"], con: "+1", badge: "" },
      "a wizard without the feat is untrained in a longsword, a shield and medium armor");
    // 選了「披甲」：軍用武器、中甲、盾牌熟練真的生效；專長列旁多了屬性與武器精通下拉，還沒選時提醒。
    await select("feat-choice-wizard-level-4", "user-feat-armored1");
    assert.deepEqual(await sheet(), { hit: "+5", warnings: [], saves: ["wis"], con: "+1", badge: "削弱" },
      "the granted martial weapon, medium armor and shield proficiencies count; mastery badges show until one is picked");
    assert.deepEqual(await page.evaluate(() => [getArmorTrainingProficiencies().has("中甲"), getActiveEffectSummary()]),
      [true, { armor: ["medium", "shield"], armorItems: [], weaponCategories: ["martial"], weaponItems: [], weaponWithProperty: [], saves: [], advantage: [], resistances: [], skills: [], expertise: [], expertiseSkills: [],
        weaponMastery: 1, tools: 0, improvisedWeapons: false, unarmedStrike: null }]);
    assert.deepEqual(await issues(), ["４級專長的披甲：豁免尚未選擇。", "４級專長的披甲：武器精通尚未選完（0/1）。"], "unpicked save and mastery are reminded with the row's place");
    // 玩家選的豁免：下拉在專長方框裡、說明下方；選體質就勾體質豁免（數值加熟練），改成敏捷時體質取消、敏捷勾上；職業本來就有的感知不動。
    assert.equal(await page.evaluate(() => document.getElementById("derived-feat-wizard-level-4-user-pick-saves-1").closest(".output")?.id), "derived-feat-wizard-level-4-desc",
      "the picks sit inside the feat box below the description");
    await select("derived-feat-wizard-level-4-user-pick-saves-1", "con");
    assert.deepEqual(await sheet().then(({ saves, con }) => [saves, con]), [["con", "wis"], "+4"], "picking 體質 grants the constitution save");
    await select("derived-feat-wizard-level-4-user-pick-saves-1", "dex");
    assert.deepEqual((await sheet()).saves, ["dex", "wis"], "switching the option moves the granted save");
    // 武器精通名額：選單只列熟練、有精通屬性的武器（法師靠專長熟練長劍），選了之後標籤只顯示在那把武器。
    assert.equal(await page.evaluate(() => Array.from(document.getElementById("derived-feat-wizard-level-4-user-mastery-1").options, option => option.value).includes("長劍")), true);
    await select("derived-feat-wizard-level-4-user-mastery-1", "長劍");
    assert.deepEqual([(await sheet()).badge, await issues()], ["削弱", []], "the picked mastery shows on the longsword and the reminders clear");
    await select("derived-feat-wizard-level-4-user-mastery-1", "匕首");
    assert.equal((await sheet()).badge, "", "a mastery picked for another weapon hides the longsword badge");
    // 固定給的豁免（沉著：感知、魅力）：職業也給的感知取消專長後保留，魅力跟著拿掉。
    await select("feat-choice-wizard-level-8", "user-feat-steady01");
    assert.deepEqual((await sheet()).saves, ["dex", "wis", "cha"], "fixed granted saves are ticked");
    await select("feat-choice-wizard-level-8", "");
    await select("feat-choice-wizard-level-4", "");
    assert.deepEqual(await sheet(), { hit: "+2", warnings: ["武器未熟練", "盾牌未熟練", "護甲未熟練"], saves: ["wis"], con: "+1", badge: "" },
      "removing the feats takes away every granted proficiency but keeps the class save");

    // 自動勾的豁免記在 __userGrantedSaves（autosave／JSON／分享都帶）：只取消它勾的那幾項。
    // 玩家先自己勾了力量，專長再給力量：移除專長後力量照樣勾著。
    // 玩家點勾選框（真的點擊，技能頁的標籤）。
    const clickSave = async ability => {
      await page.evaluate(() => showTab("skills", document.getElementById("skills-tab-button")));
      await page.locator(`label[for="prof-${ability}"]`).click();
    };
    await clickSave("str");
    await select("feat-choice-wizard-level-4", "user-feat-armored1");
    await select("derived-feat-wizard-level-4-user-pick-saves-1", "str");
    assert.deepEqual([(await sheet()).saves, await page.evaluate(() => Object.hasOwn(collectStateObject(), "__userGrantedSaves"))], [["str", "wis"], false],
      "a save the player ticked first is not recorded as ticked by the feat");
    await select("feat-choice-wizard-level-4", "");
    assert.deepEqual((await sheet()).saves, ["str", "wis"], "removing the feat keeps the player's own save");
    await clickSave("str");
    // 專長勾的：記下來，重新整理後移除專長照樣取消；分享與 JSON 都帶這份清單。
    await select("feat-choice-wizard-level-4", "user-feat-armored1");
    await select("derived-feat-wizard-level-4-user-pick-saves-1", "con");
    assert.deepEqual(await page.evaluate(() => [collectStateObject().__userGrantedSaves, collectShareState().__userGrantedSaves,
      JSON.parse(collectJsonExportText().text).__userGrantedSaves]), [["con"], ["con"], ["con"]], "the ticked saves travel with autosave, share and JSON");
    await page.evaluate(() => saveAllFields());
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "wizard" && window.UserContent?.getState() && typeof syncUserGrantedSaves === "function");
    assert.deepEqual((await sheet()).saves, ["con", "wis"], "reloading keeps the ticked save");
    await select("feat-choice-wizard-level-4", "");
    assert.deepEqual([(await sheet()).saves, await page.evaluate(() => Object.hasOwn(collectStateObject(), "__userGrantedSaves"))], [["wis"], false],
      "after a reload, removing the feat still unticks the save it ticked");
    assert.deepEqual(await page.evaluate(() => [["con", "con"], ["luck"], [], "con"].map(value => {
      try { validateCharacterState({ class: "wizard", __userGrantedSaves: value }); return "accepted"; } catch (error) { return error.userContentInvalid ? "rejected" : error.message; }
    })), ["rejected", "rejected", "rejected", "rejected"], "a malformed ticked-save list rejects the import");
    await page.evaluate(state => applyCharacterWithLibrary(state), base);

    // 武器精通雙向不重複：專長列選了巨劍，職業的精通選單不能選巨劍；職業選了長劍，專長列不能選長劍。
    // 既有資料兩邊都選了同一把：兩邊的值都保留，提醒改選。
    const fighter = { ...base, class: "fighter", level: "4", "feat-choice-fighter-level-4": "user-feat-armored1", "derived-feat-fighter-level-4-user-pick-saves-1": "str",
      "fighter-weapon-mastery-pick-1": "", "fighter-weapon-mastery-pick-2": "", "fighter-weapon-mastery-pick-3": "" };
    await page.evaluate(state => applyCharacterWithLibrary(state), fighter);
    await select("derived-feat-fighter-level-4-user-mastery-1", "巨劍");
    await select("fighter-weapon-mastery-pick-1", "長劍");
    assert.deepEqual(await page.evaluate(() => [document.querySelector('#fighter-weapon-mastery-pick-2 option[value="巨劍"]').disabled,
      document.querySelector('#derived-feat-fighter-level-4-user-mastery-1 option[value="長劍"]').disabled]), [true, true], "class and feat masteries exclude each other");
    await page.evaluate(state => applyCharacterWithLibrary(state), { ...fighter, "fighter-weapon-mastery-pick-1": "巨劍", "derived-feat-fighter-level-4-user-mastery-1": "巨劍" });
    assert.deepEqual([await page.evaluate(() => [document.getElementById("fighter-weapon-mastery-pick-1").value, document.getElementById("derived-feat-fighter-level-4-user-mastery-1").value]),
      await issues()], [["巨劍", "巨劍"], ["４級專長的披甲：武器精通「巨劍」和其他精通重複，請改選。"]], "a duplicate from old data is kept on both sides and reminded");
    await page.evaluate(state => applyCharacterWithLibrary(state), base);

    // 先決條件可以由前面的自訂專長滿足（「披甲」給中甲，8 級的專長要求力量 13 且中甲訓練）；自己給的不算自己的條件。
    const chain = await page.evaluate(state => {
      const content = state.__userContent;
      content.feats.push({ id: "user-feat-heavyyy1", name: "重裝", type: "general", grants: { armor: ["heavy"] },
        prerequisite: { mode: "all", conditions: [{ kind: "ability", abilities: ["str"] }, { kind: "armor", armor: "medium" }] }, effects: [{ name: "重裝", text: "要中甲。" }] });
      content.feats.push({ id: "user-feat-selfarmr", name: "自給", type: "general", grants: { armor: ["medium"] },
        prerequisite: { mode: "all", conditions: [{ kind: "armor", armor: "medium" }] }, effects: [{ name: "自給", text: "自己給自己。" }] });
      const usable = picks => {
        applyCharacterWithLibrary({ ...state, "feat-choice-wizard-level-4": picks[0], "feat-choice-wizard-level-8": picks[1] });
        return getFeatUsageEntries().filter(entry => entry.value.startsWith("user-")).map(entry => [entry.value, entry.usable]);
      };
      return { granted: usable(["user-feat-armored1", "user-feat-heavyyy1"]), alone: usable(["", "user-feat-heavyyy1"]), self: usable(["user-feat-selfarmr", ""]),
        heavy: (applyCharacterWithLibrary({ ...state, "feat-choice-wizard-level-4": "user-feat-armored1", "feat-choice-wizard-level-8": "user-feat-heavyyy1" }), getArmorTrainingProficiencies().has("重甲")) };
    }, base);
    assert.deepEqual(chain, { granted: [["user-feat-armored1", true], ["user-feat-heavyyy1", true]], alone: [["user-feat-heavyyy1", false]],
      self: [["user-feat-selfarmr", false]], heavy: true }, "a granted armor training meets a later feat's prerequisite but never its own");

    // 可重複的專長每格各自選：4 級選冷凍、8 級選火焰；三條存檔路都帶回各自的值。
    const repeated = { ...base, "feat-choice-wizard-level-4": "user-feat-element1", "feat-choice-wizard-level-8": "user-feat-element1",
      "derived-feat-wizard-level-4-user-pick-resistances-1": "cold", "derived-feat-wizard-level-8-user-pick-resistances-1": "fire" };
    const options = () => page.evaluate(() => ["derived-feat-wizard-level-4-user-pick-resistances-1", "derived-feat-wizard-level-8-user-pick-resistances-1"].map(id => document.getElementById(id)?.value));
    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, repeated);
    assert.deepEqual(await options(), ["cold", "fire"], "each slot keeps its own option");
    // 同一個可重複專長的各格，同一項不能選一樣的值：另一格已選的選項停用；說明的 {抗性} 代入這一格選的值。
    assert.deepEqual(await page.evaluate(() => [document.querySelector('#derived-feat-wizard-level-8-user-pick-resistances-1 option[value="cold"]').disabled,
      document.querySelector('#derived-feat-wizard-level-8-user-pick-resistances-1 option[value="acid"]').disabled,
      document.getElementById("derived-feat-wizard-level-4-desc").textContent.includes("選了冷凍。"),
      document.getElementById("derived-feat-wizard-level-8-desc").textContent.includes("選了火焰。")]), [true, false, true, true],
    "a value picked in one slot is blocked in the other slot, and each description uses its own pick");
    // 既有資料兩格選了同一個值：兩邊都保留，提醒寫出是和哪一格重複。
    await page.evaluate(state => applyCharacterWithLibrary({ ...state, "derived-feat-wizard-level-8-user-pick-resistances-1": "cold" }), repeated);
    assert.deepEqual(await issues(), ["４級專長的元素專精：抗性「冷凍」和８級專長重複，請改選。", "８級專長的元素專精：抗性「冷凍」和４級專長重複，請改選。"],
      "a duplicate pick names the other slot");
    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, repeated);
    const json = await page.evaluate(() => collectJsonExportText().text);
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    assert.equal(JSON.parse(json).__userContent.feats[0].future.note, "之後的版本才用", "JSON export keeps unknown fields");
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "wizard" && window.UserContent?.getState());
    assert.deepEqual([await options(), await page.evaluate(() => UserContent.getState().feats[0].future)], [["cold", "fire"], { note: "之後的版本才用" }],
      "autosave restores each slot's option and the unknown field");
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "1", "feat-choice-wizard-level-4": "", "feat-choice-wizard-level-8": "" }));
    await page.evaluate(text => applyCharacterWithLibrary(parseCharacterStateJson(text)), json);
    assert.deepEqual(await options(), ["cold", "fire"], "JSON import restores each slot's option");
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    assert.deepEqual([await options(), await page.evaluate(() => UserContent.getState().feats.map(feat => feat.id))],
      [["cold", "fire"], ["user-feat-element1"]], "the share link restores each slot's option and carries only the used feat");
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "wizard" && window.UserContent?.getState());

    // 改了可選範圍（冷凍拿掉）：已選的值保留並標示，不算選好，提醒重選；另一格的火焰不受影響。
    const stale = await page.evaluate(state => {
      state.__userContent.feats[1].grants.resistances.from = ["acid", "fire", "thunder"];
      applyCharacterWithLibrary(state);
      const select = document.getElementById("derived-feat-wizard-level-4-user-pick-resistances-1");
      return [select.value, select.selectedOptions[0].textContent, getUserFeatRowChoice(select.closest(".form-row")).picks.resistances?.length ?? 0,
        document.getElementById("derived-feat-wizard-level-8-user-pick-resistances-1").value, collectStateObject()["derived-feat-wizard-level-4-user-pick-resistances-1"]];
    }, repeated);
    assert.deepEqual(stale, ["cold", "冷凍（已不在清單）", 0, "fire", "cold"], "a value dropped from the list is kept and marked");
    assert.deepEqual(await issues(), ["４級專長的元素專精：選的抗性「冷凍」已不在清單，請重選。"]);
    // 改選其他值之後，標示的舊值從下拉拿掉。
    await select("derived-feat-wizard-level-4-user-pick-resistances-1", "thunder");
    assert.deepEqual(await page.evaluate(() => Array.from(document.getElementById("derived-feat-wizard-level-4-user-pick-resistances-1").options, option => option.value)),
      ["", "acid", "fire", "thunder"], "the marked old value goes away once another value is picked");
    // 兩格都還沒選：提醒寫出是哪一格。
    await page.evaluate(state => applyCharacterWithLibrary({ ...state, "derived-feat-wizard-level-4-user-pick-resistances-1": "", "derived-feat-wizard-level-8-user-pick-resistances-1": "" }), repeated);
    assert.deepEqual(await issues(), ["４級專長的元素專精：抗性尚未選擇。", "８級專長的元素專精：抗性尚未選擇。"], "two slots of the same feat are told apart");
    // 「選 N 項」改少（在編輯視窗改了專長）：多出來、還有值的那格照樣看得到但不算數，提醒改回「請選擇」；改回後收起。
    const shrunk = await page.evaluate(state => {
      const two = JSON.parse(JSON.stringify(state));
      two.__userContent.feats[1].grants.resistances.choose = 2;
      applyCharacterWithLibrary({ ...two, "derived-feat-wizard-level-4-user-pick-resistances-2": "fire", "derived-feat-wizard-level-8-user-pick-resistances-1": "" });
      UserContent.replaceLibrary(state.__userContent);
      refreshFeatMenusForContentChange();
      const extra = document.getElementById("derived-feat-wizard-level-4-user-pick-resistances-2");
      return [extra.hidden, extra.classList.contains("user-feat-select--extra"), getActiveEffectSummary().resistances];
    }, repeated);
    assert.deepEqual(shrunk, [false, true, ["cold"]], "the extra pick shows as no longer counting and grants nothing");
    assert.deepEqual((await issues()).filter(message => message.includes("不再生效")),
      ["４級專長的元素專精：抗性只選 1 項，第 2 格的「火焰」不再生效，請改回「請選擇」。"], "the extra pick is reminded");
    // 多出來的那格要跟著存檔：autosave 重新整理後、JSON 匯入後都還在，照樣標示、不算數、提醒。
    const extraState = () => page.evaluate(() => {
      const extra = document.getElementById("derived-feat-wizard-level-4-user-pick-resistances-2");
      return extra ? [extra.value, extra.hidden, extra.classList.contains("user-feat-select--extra"), getActiveEffectSummary().resistances] : null;
    });
    await page.evaluate(() => saveAllFields());
    const extraJson = await page.evaluate(() => collectJsonExportText().text);
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("class").value === "wizard" && window.UserContent?.getState());
    assert.deepEqual([await extraState(), (await issues()).filter(message => message.includes("不再生效")).length], [["fire", false, true, ["cold"]], 1],
      "reloading keeps the extra pick, marked and not counted");
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "1", "feat-choice-wizard-level-4": "", "feat-choice-wizard-level-8": "" }));
    await page.evaluate(text => applyCharacterWithLibrary(parseCharacterStateJson(text)), extraJson);
    assert.deepEqual(await extraState(), ["fire", false, true, ["cold"]], "JSON import keeps the extra pick");
    await select("derived-feat-wizard-level-4-user-pick-resistances-2", "");
    assert.deepEqual([await page.evaluate(() => document.getElementById("derived-feat-wizard-level-4-user-pick-resistances-2").hidden),
      (await issues()).some(message => message.includes("不再生效"))], [true, false], "clearing the extra pick hides it and clears the reminder");
    // 在編輯視窗改可選範圍並儲存：提醒立刻重算，不必重新整理。
    await page.evaluate(state => { applyCharacterWithLibrary(state); void UserContent.openFeatEditor("user-feat-element1"); }, repeated);
    const elementEditor = page.locator('.app-dialog[data-variant="user-feat-editor"]');
    await elementEditor.waitFor();
    await elementEditor.getByRole("button", { name: "編輯傷害抗性" }).click();
    await elementEditor.locator('.user-content-grant[data-grant="resistances"] [id^="user-feat-grant-resistances-from-"][value="cold"]').uncheck();
    await elementEditor.locator(".app-dialog__button--primary").click();
    await elementEditor.waitFor({ state: "detached" });
    assert.match(await page.locator("#class-feature-choice-reminder").textContent(), /４級專長的元素專精：選的抗性「冷凍」已不在清單，請重選。/u,
      "saving the feat refreshes the reminders right away");

    // 自行管理的「專長N」列：選的值存在 __managedFeatRows（有選才寫），控制項本身不進存檔；換專長再換回來時帶回。
    const managed = { ...base, "manual-feat-management": true, __managedFeatRows: [
      { type: "general", value: "user-feat-armored1", userPicks: { saves: ["str"] }, userMasteries: ["長劍"] }, { type: "general", value: "user-feat-element1", userPicks: { resistances: ["acid", "fire"] } },
      { type: "origin", value: "警覺" }] };
    await page.evaluate(state => { applyCharacterWithLibrary(state); saveAllFields(); }, managed);
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("manual-feat-management").checked && window.UserContent?.getState());
    const manual = await page.evaluate(() => {
      const state = collectStateObject();
      return { rows: state.__managedFeatRows.map(({ value, userPicks, userMasteries }) => [value, userPicks, userMasteries]),
        controls: Object.keys(state).filter(key => /^feat-\d+-user-/u.test(key)), saves: document.getElementById("prof-str").checked,
        option: document.getElementById("feat-0-user-pick-saves-1").value };
    });
    // 自行管理列：存檔裡比「選 1 項」多出來的抗性也讀進來，照樣標示、不算數。
    assert.deepEqual(await page.evaluate(() => {
      const extra = document.getElementById("feat-1-user-pick-resistances-2");
      return [extra?.value, extra?.hidden, extra?.classList.contains("user-feat-select--extra")];
    }), ["fire", false, true], "a manual row keeps its extra pick");
    assert.deepEqual(manual, { rows: [["user-feat-armored1", { saves: ["str"] }, ["長劍"]], ["user-feat-element1", { resistances: ["acid", "fire"] }, undefined], ["警覺", undefined, undefined]],
      controls: [], saves: false, option: "str" }, "manual rows keep their picks in __managedFeatRows and loading does not tick saves");
    assert.deepEqual(await page.evaluate(() => {
      const select = document.getElementById("feat-1");
      select.value = "user-feat-armored1";
      select.dispatchEvent(new Event("change"));
      const changed = document.getElementById("feat-1-user-pick-saves-1").value;
      select.value = "user-feat-element1";
      select.dispatchEvent(new Event("change"));
      return [changed, document.getElementById("feat-1-user-pick-resistances-1").value];
    }), ["", "acid"], "switching a manual row's feat and back brings its pick back");
    // 自行管理的列：JSON 與分享也帶回 userPicks、userMasteries。
    const managedRows = () => page.evaluate(() => collectManagedFeatRows().map(({ value, userPicks, userMasteries }) => [value, userPicks, userMasteries]));
    const expectedRows = [["user-feat-armored1", { saves: ["str"] }, ["長劍"]], ["user-feat-element1", { resistances: ["acid", "fire"] }, undefined], ["警覺", undefined, undefined]];
    await page.evaluate(state => applyCharacterWithLibrary(state), managed);
    const managedJson = await page.evaluate(() => collectJsonExportText().text);
    const managedHash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "1", "manual-feat-management": false, __managedFeatRows: [] }));
    await page.evaluate(text => applyCharacterWithLibrary(parseCharacterStateJson(text)), managedJson);
    assert.deepEqual(await managedRows(), expectedRows, "JSON import restores the manual rows' picks");
    await page.goto("about:blank");
    await page.goto(url + managedHash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    assert.deepEqual([await managedRows(), await page.evaluate(() => document.getElementById("feat-0-user-pick-saves-1").value)], [expectedRows, "str"],
      "the share link restores the manual rows' picks");
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);

    // 舊格式（一次一種的先決條件、proficiencies）讀進來時轉成新格式。
    assert.deepEqual(await page.evaluate(() => {
      applyCharacterWithLibrary({ class: "fighter", level: "4", __userContent: { version: 1, feats: [{ id: "user-feat-legacy01", name: "舊格式", type: "general",
        prerequisite: { abilities: ["dex", "str"] }, proficiencies: { skills: 2, expertise: 1 }, effects: [{ name: "效果", text: "說明" }] }] } });
      const feat = UserContent.getState().feats[0];
      return [feat.prerequisite, feat.grants, Object.hasOwn(feat, "proficiencies")];
    }), [{ mode: "all", conditions: [{ kind: "ability", abilities: ["str", "dex"] }] }, { skills: { choose: 2 }, expertise: { choose: 1 } }, false],
    "legacy prerequisites and proficiencies are upgraded (skill and expertise counts become 技能頁勾 N 項)");
  } finally {
    await page.close();
  }
}

// 自訂種族（5a）：作品掛成 raceRules／raceText，選單最後一組「自創種族」；種族與體型經 autosave、JSON、分享還原；
// 換內建種族再換回不殘留次數用量；找不到作品時保留原值、停用的「找不到的自訂種族」、規則當成沒有種族；
// 特質的給予經效果來源（種族）、玩家選存在 __userContentPicks；不合格匯入整份拒絕；分享頁名稱寫「(自創)」。
const USER_RACE = Object.freeze({ id: "user-race-5h2k8w1d", name: "鴉人", creatureType: "人型生物", sizes: ["中型", "小型"], speed: 35, darkvision: 60,
  intro: "黑羽的旅人。", traitSeq: 3, traits: [
    { n: 1, level: 1, name: "銳眼", text: "察覺檢定有優勢。", hint: { panels: ["skills"] }, grants: { advantage: ["察覺"], resistances: { fixed: ["poison"], choose: 1, from: ["fire", "cold"] } } },
    { n: 2, level: 3, name: "鴉羽之擊", text: "造成 1d8+{感知} 傷害。", resource: { uses: { kind: "proficiency" }, recover: { short: "all" } },
      actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "鴉羽之擊", dice: "1d8+{感知}", use: { from: "self" } }] },
    { n: 3, level: 5, name: "滑翔", text: "落下時可以滑翔。" }
  ] });
async function verifyUserRace(browser, url) {
  const page = await newUiPage(browser, { reducedMotion: "reduce" });
  const content = { version: 1, races: [USER_RACE] };
  const character = { class: "fighter", level: "5", race: USER_RACE.id, "character-size": "小型", wis: "14", __userContent: content,
    __userContentPicks: { [`${USER_RACE.id}-t1`]: { resistances: ["cold"] } } };
  const read = () => page.evaluate(id => ({
    race: document.getElementById("race").value,
    option: [document.getElementById("race").selectedOptions[0]?.textContent, document.getElementById("race").selectedOptions[0]?.parentElement?.label],
    size: [getCharacterSize(), !document.getElementById("character-size-select").classList.contains("is-hidden"), !document.getElementById("race-options-control").classList.contains("is-hidden")],
    speed: document.getElementById("speed-display").value,
    rules: [getRaceRules(id)?.darkvision, getRaceRules(id)?.traits.map(trait => trait.resource?.key || ""), getRaceRules(id)?.actions.map(action => [action.key, action.level, action.resource])],
    sources: getActiveEffectSources().filter(entry => entry.source.kind === "race").map(entry => [formatEffectSourceLabel(entry.source), entry.effects.resistances]),
    picks: collectStateObject().__userContentPicks
  }), USER_RACE.id);
  const expected = { race: USER_RACE.id, option: ["鴉人", "自創種族"], size: ["小型", true, true], speed: "35",
    rules: [60, ["", `${USER_RACE.id}-t2-r`, ""], [[`${USER_RACE.id}-t2-a1`, 3, `${USER_RACE.id}-t2-r`]]],
    sources: [["銳眼（種族）", ["cold", "poison"]]], picks: { [`${USER_RACE.id}-t1`]: { resistances: ["cold"] } } };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(state => applyCharacterWithLibrary(state), character);
    assert.deepEqual(await read(), expected, "the custom race applies its speed, size, darkvision, resources, buttons and trait grants");
    // 種族頁：三行、介紹、黑暗視覺、特質（3、5 級標示）、玩家選的下拉；標題旁沒有英文名；快選第二列。
    await page.evaluate(() => { void openCharacterFeatures("race"); });
    await page.waitForFunction(() => document.querySelector("#raceFeatures section[data-user-feature]"));
    assert.deepEqual(await page.evaluate(id => [
      Array.from(document.querySelectorAll("#raceFeatures .race-feature-line"), line => line.textContent),
      Array.from(document.querySelectorAll("#raceFeatures section h3"), heading => heading.textContent),
      document.getElementById(`${id}-t1-pick-resistances-1`)?.value,
      document.querySelector('[data-feature-title="race"] .character-feature-title__en') === null,
      Array.from(document.querySelectorAll('[data-feature-picker="race"] .character-features-picker__user-row [data-picker-value]'), button => [button.dataset.pickerValue, button.getAttribute("aria-label")])
    ], USER_RACE.id), [["生物類型：人型生物", "體型：中型或小型（自選）", "速度：35 呎"], ["黑暗視覺", "銳眼", "鴉羽之擊（3 級）", "滑翔（5 級）"], "cold", true,
      [[USER_RACE.id, "鴉人"]]], "the race page, its pick and the second picker row");
    await page.keyboard.press("Escape");
    // PDF 種族名稱與特質欄。
    await page.evaluate(() => new Promise(resolve => { const script = document.createElement("script"); script.src = "pdf-field-map.js"; script.onload = resolve; document.head.append(script); }));
    assert.deepEqual(await page.evaluate(() => { const payload = buildPdfFieldPayload(collectStateObject()); return [payload.Specie1, payload.specie_features1]; }),
      ["鴉人", "黑暗視覺60呎\n毒素抗性\n銳眼\n鴉羽之擊\n限用3次\n滑翔"], "PDF prints the name and the generated trait lines");
    // autosave → 重新整理、JSON、分享。
    await page.evaluate(() => saveAllFields());
    await page.reload();
    await page.waitForFunction(() => window.UserContent?.getRaces().length === 1 && document.getElementById("race").value);
    assert.deepEqual(await read(), expected, "autosave restores the custom race and size");
    const json = await page.evaluate(() => collectJsonExportText().text);
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "1" }));
    await page.evaluate(text => applyCharacterWithLibrary(parseCharacterStateJson(text)), json);
    assert.deepEqual(await read(), expected, "JSON import restores the custom race and size");
    // 換矮人再換回：次數用量清掉，玩家選照留。
    assert.deepEqual(await page.evaluate(id => {
      TabletopMode.setBuiltInResourceSpent(`${id}-t2-r`, 2, 3);
      const select = document.getElementById("race");
      select.value = "dwarf";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const dwarf = [getCharacterSize(), getActiveEffectSources().filter(entry => entry.source.kind === "race").length, TabletopMode.getBuiltInResourceSpent(`${id}-t2-r`)];
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return [dwarf, getCharacterSize(), collectStateObject().__userContentPicks?.[`${id}-t1`]];
    }, USER_RACE.id), [["中型", 0, 0], "中型", { resistances: ["cold"] }], "switching to a built-in race and back leaves no spent uses behind and keeps the picks");
    // 找不到作品：保留原值、停用選項選著、規則當成沒有種族、提示一次。
    await page.evaluate(() => UserContent.replaceLibrary({ version: 1 }));
    await page.evaluate(state => { const { __userContent, ...rest } = state; applyStateObject(rest); }, character);
    assert.deepEqual(await page.evaluate(() => [document.getElementById("race").value, document.getElementById("race").selectedOptions[0]?.textContent,
      document.getElementById("race").selectedOptions[0]?.disabled, getRaceRules(document.getElementById("race").value), document.getElementById("speed-display").value,
      collectStateObject().race]), [USER_RACE.id, "找不到的自訂種族", true, null, "", USER_RACE.id], "a missing custom race keeps its value and counts as no race");
    await page.waitForFunction(() => (document.getElementById("app-toast")?.textContent || "").includes("這個角色選的自訂種族不在這台裝置的自訂內容庫"));
    await page.evaluate(() => { const select = document.getElementById("race"); select.value = "elf"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.equal(await page.evaluate(() => document.querySelectorAll("#race option[data-missing-race]").length), 0, "choosing another race drops the missing option");
    // 匯入檢查：形狀不對整份拒絕。
    assert.deepEqual(await page.evaluate(race => [
      race, { ...race, name: "五個字名稱" }, { ...race, sizes: [] }, { ...race, speed: 45 }, { ...race, darkvision: 90 }, { ...race, id: "user-race-short" },
      { ...race, traits: [{ ...race.traits[0], level: 2 }] }, { ...race, traits: [...race.traits.slice(0, 1), { ...race.traits[1], actions: [{ ...race.traits[1].actions[0], use: { from: "trait", n: 3 } }] }] },
      { ...race, traits: [...race.traits.slice(0, 1), { ...race.traits[1], resource: { uses: { kind: "ability", ability: "wis" }, recover: { short: 0 } } }] }
    ].map(item => UserContent.inspectLibrary({ version: 1, races: [item] }).status), USER_RACE),
    ["ok", ...Array(8).fill("invalid")], "malformed custom races reject the whole library");
    // 分享頁：選項文字「鴉人(自創)」、標題寫名稱(自創)、沒有英文名。
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("race").value, document.getElementById("race").selectedOptions[0]?.textContent,
      document.getElementById("race").disabled, getCharacterSize(), UserContent.getRaces().map(race => race.id)]),
    [USER_RACE.id, "鴉人(自創)", true, "小型", [USER_RACE.id]], "the share link restores the custom race and writes 自創 after its name");
  } finally {
    await page.close();
  }
}

// 語言給予（3b）的玩家選：專長方框裡的下拉（自動那套的控制項、自行管理列的 userPicks.languages）經 autosave、JSON、分享三條路還原；
// 選到已經會的語言保留並提醒（專長方框、缺項提醒、技能頁語言區）；匯入時值不是字串、格號超過語言清單（16）或 userPicks 重複，整份拒絕。
// 5a 自填語言：語言 2 選「自填…」寫「風語」（A），給予多一個自己寫的「鴉語」（B，languageNames），三條路都還原。
async function verifyUserFeatLanguagePersistence(browser, url) {
  const page = await newUiPage(browser);
  const content = { version: 1, feats: [{ id: "user-feat-lingua01", name: "通曉語言", type: "general", repeatable: true,
    grants: { languages: { fixed: ["elvish"], choose: 1 }, languageNames: ["鴉語"] }, effects: [{ name: "耳濡目染", text: "你學會{語言}。" }] }] };
  const auto = { class: "fighter", level: "4", race: "human", background: "soldier", language1: "giant", language2: "custom", "language2-custom": "風語",
    "derived-feat-fighter-level-4": "user-feat-lingua01", "derived-feat-fighter-level-4-user-pick-languages-1": "abyssal", __userContent: content };
  const read = () => page.evaluate(() => ({
    pick: document.getElementById("derived-feat-fighter-level-4-user-pick-languages-1")?.value,
    granted: document.getElementById("granted-language-list").innerText.replace(/\s+/gu, " ").trim(),
    pdf: getGrantedLanguageLabels(),
    custom: [document.getElementById("language2").value, document.getElementById("language2-custom").value, document.querySelectorAll(".language-custom")[1].hidden,
      getSheetLanguageEntries().map(entry => entry.value).join(",")],
    text: document.querySelector("#derived-feat-fighter-level-4-desc")?.textContent.includes("你學會精靈語、深淵語、鴉語。")
  }));
  const expected = { pick: "abyssal", granted: "通曉語言（專長）：精靈語、深淵語、鴉語", pdf: ["精靈語", "深淵語", "鴉語"],
    custom: ["custom", "風語", false, "giant,name:風語"], text: true };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    await page.evaluate(state => applyCharacterWithLibrary(state), auto);
    await page.waitForFunction(() => !document.getElementById("granted-language-list").hidden);
    assert.deepEqual(await read(), expected, "the picked language shows on the skills page and in the PDF language list");
    // 選到已經會的語言：保留，專長方框、缺項提醒與語言區都提醒。
    await page.evaluate(() => {
      const select = document.getElementById("derived-feat-fighter-level-4-user-pick-languages-1");
      select.value = "giant";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector("#derived-feat-fighter-level-4-desc .user-feat-controls__warn"));
    assert.deepEqual(await page.evaluate(() => [document.querySelector("#derived-feat-fighter-level-4-desc .user-feat-controls__warn").textContent,
      document.querySelector("#granted-language-list .language-granted__conflict")?.textContent,
      getUserFeatChoiceIssues().map(issue => issue.message).filter(message => message.includes("通曉語言")),
      document.getElementById("derived-feat-fighter-level-4-user-pick-languages-1").value]),
    ["⚠ 巨人語已經會了（語言 1），請改選。", "⚠ 巨人語和「語言 1」重複，請改選其中一個。", ["４級專長的通曉語言：選的語言「巨人語」已經會了（語言 1），請改選。"], "giant"],
    "a language the character already knows is kept and reminded");
    await page.evaluate(state => applyCharacterWithLibrary(state), auto);
    // autosave → 重新整理。
    await page.evaluate(() => saveAllFields());
    await page.reload();
    await page.waitForFunction(() => window.UserContent?.getState() && document.getElementById("derived-feat-fighter-level-4-user-pick-languages-1"));
    await page.waitForFunction(() => !document.getElementById("granted-language-list").hidden);
    assert.deepEqual(await read(), expected, "autosave restores the language pick");
    // JSON 匯出 → 匯入。
    const json = await page.evaluate(() => collectJsonExportText().text);
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "1" }));
    await page.evaluate(text => applyCharacterWithLibrary(parseCharacterStateJson(text)), json);
    await page.waitForFunction(() => !document.getElementById("granted-language-list").hidden);
    assert.deepEqual(await read(), expected, "JSON import restores the language pick");
    // 分享連結。
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    await page.waitForFunction(() => !document.getElementById("granted-language-list").hidden);
    assert.deepEqual(await read(), expected, "the share link restores the language pick");
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    // 自行管理的列：userPicks.languages 經 JSON 與分享還原。
    const managed = { class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": true,
      __managedFeatRows: [{ type: "general", value: "user-feat-lingua01", userPicks: { languages: ["dwarvish"] } }], __userContent: content };
    await page.evaluate(state => applyCharacterWithLibrary(state), managed);
    const rows = () => page.evaluate(() => collectManagedFeatRows().map(({ value, userPicks }) => [value, userPicks]));
    assert.deepEqual(await rows(), [["user-feat-lingua01", { languages: ["dwarvish"] }]], "a manual row keeps its language pick");
    const managedJson = await page.evaluate(() => collectJsonExportText().text);
    const managedHash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "1", "manual-feat-management": false, __managedFeatRows: [] }));
    await page.evaluate(text => applyCharacterWithLibrary(parseCharacterStateJson(text)), managedJson);
    assert.deepEqual(await rows(), [["user-feat-lingua01", { languages: ["dwarvish"] }]], "JSON import restores a manual row's language pick");
    await page.goto("about:blank");
    await page.goto(url + managedHash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    assert.deepEqual([await rows(), await page.evaluate(() => document.getElementById("feat-0-user-pick-languages-1")?.value)],
      [[["user-feat-lingua01", { languages: ["dwarvish"] }]], "dwarvish"], "the share link restores a manual row's language pick");
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForFunction(() => window.UserContent && window.SpellManagement?.getEntries);
    // 匯入檢查：語言的格號上限是語言清單的數量（16）。
    assert.deepEqual(await page.evaluate(() => [
      { "derived-feat-fighter-level-4-user-pick-languages-1": 3 },
      { "derived-feat-fighter-level-4-user-pick-languages-17": "elvish" },
      { __managedFeatRows: [{ value: "x", userPicks: { languages: ["elvish", "elvish"] } }] },
      { __managedFeatRows: [{ value: "x", userPicks: { languages: [null] } }] },
      { "derived-feat-fighter-level-4-user-pick-languages-16": "elvish", __managedFeatRows: [{ value: "x", userPicks: { languages: ["elvish", "", "dwarvish"] } }] }
    ].map(state => {
      try { validateCharacterState({ class: "fighter", ...state }); return "accepted"; } catch (error) { return error.userContentInvalid ? "rejected" : error.message; }
    })), [...Array(4).fill("rejected"), "accepted"], "malformed language picks reject the whole import");
    // 自己寫的語言（languageNames）：1～2 個、每個 1～8 字、不重複；不合格整份拒絕。和清單同名只在編輯視窗擋，讀得進來。
    assert.deepEqual(await page.evaluate(() => [["鴉語"], ["鴉語", "風語"], ["精靈語"], [], ["一", "二", "三"], ["九個字的語言名稱啊"], ["鴉語", "鴉語"], [" "], [3]]
      .map(languageNames => UserContent.inspectLibrary({ version: 1, feats: [{ id: "user-feat-namechck", name: "測", type: "general",
        grants: { languageNames }, effects: [{ name: "測", text: "測" }] }] }).status)),
    ["ok", "ok", "ok", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid"], "custom language names are checked on import");
  } finally {
    await page.close();
  }
}

async function verifyJsonImportTransaction(browser, url) {
  const page = await newUiPage(browser);
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
    Storage.prototype.getItem = function(key) {
      if (this === sessionStorage && key === "dnd.pendingJsonImport.v1" && get.call(sessionStorage, "test-import-failure") === "read") throw new Error("session read blocked");
      return get.call(this, key);
    };
    Storage.prototype.setItem = function(key, value) {
      const fail = get.call(sessionStorage, "test-import-failure");
      if ((this === sessionStorage && key === "dnd.pendingJsonImport.v1" && fail === "stage")
        || (this === localStorage && key === "dndchar_autosave_v1" && fail === "save")) throw new Error("import storage blocked");
      return set.call(this, key, value);
    };
    Storage.prototype.removeItem = function(key) {
      if (this === sessionStorage && key === "dnd.pendingJsonImport.v1" && get.call(sessionStorage, "test-import-failure") === "cleanup") throw new Error("session cleanup blocked");
      return remove.call(this, key);
    };
    window.addEventListener("DOMContentLoaded", () => {
      if (get.call(sessionStorage, "test-import-failure") === "apply") {
        const apply = window.applyStateObject;
        window.applyStateObject = data => { if (data["gear-extra"] === "Imported") throw new Error("import apply blocked"); return apply(data); };
      }
    });
  });
  const pendingKey = "dnd.pendingJsonImport.v1", autoKey = "dndchar_autosave_v1", memoryKey = "dnd.spellManagementMemories.v1";
  const incoming = { class: "wizard", level: "5", race: "human", background: "custom", "gear-extra": "Imported",
    __customBackground: { 名稱: "匯入背景", 擴充: true, 屬性: "力量,敏捷,體質", 專長: "強韌體魄",
      技能熟練: "運動,隱匿", 工具熟練: "里拉琴", 裝備: "A、B 二擇一", 裝備A: "長棍、旅行者服裝、49金幣", 裝備B: "50 金幣", 描述: "匯入的背景描述" },
    __spellManagement: { version: 2, manual: false, entries: [{ spellId: "detect-magic", spellClass: "wizard" }] },
    __wizardSpellbook: { version: 2, wizardSpellIds: ["detect-magic"], manualSpellIds: [] } };
  const seed = async () => {
    await page.goto(url); await page.waitForFunction(() => window.SpellManagement?.getEntries);
    return page.evaluate(({ incoming, autoKey, memoryKey }) => {
      applyStateObject({ ...incoming, "gear-extra": "Original", __customBackground: { ...incoming.__customBackground, 名稱: "舊背景", 裝備A: "舊裝備", 描述: "舊描述" },
        __spellManagement: { version: 2, manual: false, entries: [{ spellId: "mage-armor", spellClass: "wizard" }] } });
      saveAllFields();
      const memories = JSON.parse(dndStorage.getItem(memoryKey));
      memories.classes.cleric = { initialized: true, entries: [{ spellId: "cure-wounds", spellClass: "cleric" }] };
      dndStorage.setItem(memoryKey, JSON.stringify(memories));
      for (const key of ["dnd.tabletopAvatar.v1", "dnd.quickBuildDraft.v1", "dnd.tabletopActionPreferences.v1"]) dndStorage.setItem(key, "old-import-fixture");
      dndStorage.setItem("dnd.tabletopActionPreferences.v1", JSON.stringify({ version: 1, notes: "OLD ACTION NOTES", hiddenKeys: [], customActions: [] }));
      return { autosave: dndStorage.getItem(autoKey), memories: dndStorage.getItem(memoryKey) };
    }, { incoming, autoKey, memoryKey });
  };
  const upload = async () => {
    await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
    await page.locator("#import-json-file").setInputFiles({ name: "import.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(incoming)) });
  };
  const assertImported = async () => {
    await page.waitForFunction(() => document.getElementById("gear-extra").value === "Imported" && !autosaveRestoreBlocked && !autosaveClearing);
    assert.deepEqual(await page.evaluate(() => SpellManagement.getPlayerEntries().map(e => e.spellId)), ["detect-magic"]);
    assert.equal(await page.evaluate(key => JSON.parse(dndStorage.getItem(key)).classes.cleric, memoryKey), undefined);
    assert.deepEqual(await page.evaluate(() => ["dnd.tabletopAvatar.v1", "dnd.quickBuildDraft.v1", "dnd.tabletopActionPreferences.v1"].map(key => dndStorage.getItem(key))), [null, null, null]);
    assert.equal(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().notes), "", "old in-memory action preferences are cleared too");
    assert.deepEqual(await page.evaluate(() => CustomBackground.getState()), incoming.__customBackground, "file import replaces the old custom definition after both reloads");
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "匯入背景");
    assert.equal(await page.locator("#custom-background-edit").getAttribute("hidden"), null);
    assert.equal(await page.locator(".custom-background-equipment").textContent(), `裝備：A、B 二擇一(A) ${incoming.__customBackground.裝備A}(B) 50 金幣`);
  };
  try {
    const before = await seed();
    await page.evaluate(() => {
      document.getElementById("legal-modal").style.display = "none";
      window.onboardingTour?.finish?.();
    });
    let chooserCount = 0;
    const recordChooser = () => { chooserCount += 1; };
    page.on("filechooser", recordChooser);
    const warning = page.getByRole("alertdialog", { name: "匯入 JSON 將取代目前角色", exact: true });
    const openWarning = async () => {
      if (await page.locator("#utility-menu-toggle").getAttribute("aria-expanded") !== "true") await page.locator("#utility-menu-toggle").click();
      await page.locator("#import-json-btn").click();
      assert.equal(await warning.isVisible(), true);
      assert.match(await warning.innerText(), /請先匯出 JSON 備份目前角色/);
      assert.equal(await warning.getByRole("button", { name: "取消", exact: true }).evaluate(el => el === document.activeElement), true);
    };
    for (const cancel of ["button", "escape"]) {
      await openWarning();
      if (cancel === "button") await warning.getByRole("button", { name: "取消", exact: true }).click();
      else await page.keyboard.press("Escape");
      assert.equal(await warning.count(), 0);
      assert.equal(chooserCount, 0, "cancel does not open the file chooser");
      assert.equal(await page.evaluate(key => dndStorage.getItem(key), autoKey), before.autosave);
      assert.equal(await page.locator("#utility-menu-toggle").evaluate(el => el === document.activeElement), true, "cancel returns focus to the visible menu trigger");
    }
    await openWarning();
    await Promise.all([page.waitForEvent("filechooser"), warning.getByRole("button", { name: "選擇 JSON 檔案", exact: true }).click()]);
    assert.equal(chooserCount, 1, "confirmation opens the file chooser once");
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), autoKey), before.autosave, "choosing a file has not replaced the character yet");
    page.off("filechooser", recordChooser);
    await page.evaluate(() => sessionStorage.setItem("test-import-failure", "stage")); await upload();
    await page.getByRole("dialog", { name: "JSON 匯入失敗", exact: true }).getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await page.locator("#gear-extra").inputValue(), "Original");
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), autoKey), before.autosave);
    await page.evaluate(() => sessionStorage.removeItem("test-import-failure"));
    await Promise.all([page.waitForEvent("load"), upload()]); await assertImported();
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), pendingKey), null);
    for (const failure of ["apply", "save"]) {
      const old = await seed();
      await page.evaluate(failure => sessionStorage.setItem("test-import-failure", failure), failure);
      await Promise.all([page.waitForEvent("load"), upload()]);
      await page.waitForFunction(() => autosaveRestoreBlocked === true);
      const kept = await page.evaluate(({ pendingKey, autoKey, memoryKey }) => ({ staged: JSON.parse(sessionStorage.getItem(pendingKey)), autosave: dndStorage.getItem(autoKey), memories: dndStorage.getItem(memoryKey) }), { pendingKey, autoKey, memoryKey });
      assert.equal(kept.staged.data["gear-extra"], "Imported");
      assert.equal(kept.staged.previous[autoKey], old.autosave);
      assert.equal(kept.memories, old.memories);
      if (failure === "apply") assert.equal(kept.autosave, old.autosave);
      await page.evaluate(() => sessionStorage.removeItem("test-import-failure"));
      await page.goto(url); await assertImported();
      assert.equal(await page.evaluate(key => sessionStorage.getItem(key), pendingKey), null);
    }
    await seed(); await page.evaluate(() => sessionStorage.setItem("test-import-failure", "cleanup"));
    await Promise.all([page.waitForEvent("load"), upload()]); await assertImported();
    assert(await page.evaluate(key => sessionStorage.getItem(key), pendingKey));
    await page.evaluate(() => { document.getElementById("gear-extra").value = "After import edit"; saveAllFields(); });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("gear-extra").value === "After import edit");
    await page.evaluate(() => { sessionStorage.removeItem("test-import-failure"); sessionStorage.removeItem("dnd.pendingJsonImport.v1"); sessionStorage.setItem("test-import-failure", "read"); });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("gear-extra").value === "After import edit");
    assert.equal(await page.evaluate(() => saveAllFields()), true, "session read failure does not block ordinary autosave");
    await page.evaluate(() => sessionStorage.removeItem("test-import-failure"));
    await seed(); await page.evaluate(() => sessionStorage.setItem("test-import-failure", "cleanup"));
    await Promise.all([page.waitForEvent("load"), upload()]); await assertImported();
    await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
    await Promise.all([page.waitForEvent("load"), page.evaluate(() => clearAppStateAndReload())]);
    await page.waitForFunction(() => !autosaveClearing && document.readyState === "complete");
    assert.equal(await page.locator("#gear-extra").inputValue(), "", "explicit clear cannot resurrect a completed import when session cleanup is blocked");
    assert.equal(await page.locator("#class").inputValue(), "");
    assert.equal(await page.evaluate(() => CustomBackground.getState()), null);
    assert.equal(await page.locator('#background option[value="custom"]').textContent(), "自訂");

    const avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const preferences = { version: 1, notes: "EXPORTED NOTES", hiddenKeys: ["custom:custom-action-export"],
      customActions: [{ id: "custom-action-export", label: "匯出按鈕", mode: "bonus", description: "隨 JSON 還原" }] };
    const uploadText = async (name, text) => {
      await page.evaluate(() => { const entry = new URL(location.href); entry.searchParams.set("analytics", "owner"); history.replaceState(null, "", entry); });
      await page.locator("#import-json-file").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });
    };
    await seed();
    await page.evaluate(({ avatar, preferences }) => {
      dndStorage.setItem("dnd.tabletopAvatar.v1", avatar);
      dndStorage.setItem("dnd.tabletopActionPreferences.v1", JSON.stringify(preferences));
    }, { avatar, preferences });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById("gear-extra").value === "Original");
    const exported = await page.evaluate(() => {
      document.getElementById("gear-extra").value = "Exported";
      TabletopMode.setCharacterName("匯出角色");
      saveAllFields();
      return { ...collectJsonExportText(), autosave: dndStorage.getItem("dndchar_autosave_v1"), share: collectShareState() };
    });
    const exportedData = JSON.parse(exported.text);
    assert.equal(exported.avatarOmitted, false);
    assert.equal(exportedData.__tabletopAvatar, avatar);
    assert.deepEqual(exportedData.__tabletopActionPreferences, preferences);
    assert.equal(exportedData.characterName, "匯出角色");
    for (const key of ["__tabletopAvatar", "__tabletopActionPreferences"]) {
      assert.equal(Object.hasOwn(JSON.parse(exported.autosave), key), false, `${key} stays out of autosave`);
    }
    assert.equal(Object.hasOwn(exported.share, "__tabletopAvatar"), false, "the avatar stays out of share data");
    assert.deepEqual(JSON.parse(JSON.stringify(exported.share.__tabletopActionPreferences)), preferences, "tabletop preferences travel with the share link");
    const shareHash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.goto(`${url}${shareHash}`);
    await page.waitForFunction(() => window.SHARE_MODE === true && TabletopMode.getCharacterName() === "匯出角色");
    assert.equal(await page.locator("#character-name-display").textContent(), "匯出角色", "the sheet's name box shows the shared character name");
    const sharedExport = await page.evaluate(() => { const result = collectJsonExportText(); downloadStateAsJson(); return JSON.parse(result.text); });
    assert.equal(Object.hasOwn(sharedExport, "__tabletopAvatar"), false, "share-mode JSON export omits the viewer's local avatar");
    assert.deepEqual(sharedExport.__tabletopActionPreferences, preferences, "share-mode JSON export keeps the shared tabletop preferences");
    assert.equal(sharedExport.characterName, "匯出角色", "share-mode JSON export keeps the shared character");
    await page.getByText("分享模式匯出的檔案不含角色圖片。").waitFor();
    await seed();
    await Promise.all([page.waitForEvent("load"), uploadText("tabletop-settings.json", exported.text)]);
    await page.waitForFunction(() => document.getElementById("gear-extra").value === "Exported" && !autosaveRestoreBlocked && !autosaveClearing);
    const restored = await page.evaluate(() => ({
      avatar: dndStorage.getItem("dnd.tabletopAvatar.v1"),
      preferences: JSON.parse(dndStorage.getItem("dnd.tabletopActionPreferences.v1")),
      label: TabletopMode.getTabletopActionPreferences().customActions[0]?.label,
      name: TabletopMode.getCharacterName(),
      sheetName: document.getElementById("character-name-display").textContent,
      image: document.getElementById("tabletop-avatar-image").getAttribute("src")
    }));
    assert.deepEqual(restored, { avatar, preferences, label: "匯出按鈕", name: "匯出角色", sheetName: "匯出角色", image: avatar },
      "exported JSON restores tabletop buttons, avatar and character name after the clean import");

    await uploadText("bad-avatar.json", JSON.stringify({ ...incoming, __tabletopAvatar: "data:text/html;base64,PHNjcmlwdD4=" }));
    await page.getByRole("dialog", { name: "JSON 匯入失敗", exact: true }).getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await page.locator("#gear-extra").inputValue(), "Exported");
    assert.equal(await page.evaluate(() => dndStorage.getItem("dnd.tabletopAvatar.v1")), avatar, "a non-image avatar is rejected before any cleanup");

    // The cropper saves WebP; a canvas that cannot encode WebP (Safari hands back a PNG instead) falls back to JPEG.
    const cropAvatar = async withoutWebp => {
      await page.evaluate(withoutWebp => {
        TabletopMode.setMode("tabletop");
        if (!withoutWebp) return;
        const encode = HTMLCanvasElement.prototype.toDataURL;
        HTMLCanvasElement.prototype.toDataURL = function toDataURL(type, quality) { return encode.call(this, type === "image/webp" ? "image/png" : type, quality); };
      }, withoutWebp);
      await page.locator("#tabletop-avatar-file").setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: Buffer.from(avatar.split(",")[1], "base64") });
      await page.waitForFunction(() => !document.getElementById("tabletop-avatar-modal").hidden && document.getElementById("tabletop-avatar-crop-image").naturalWidth > 0);
      await page.locator("#tabletop-avatar-confirm").click();
      return page.evaluate(() => {
        const saved = dndStorage.getItem("dnd.tabletopAvatar.v1");
        return { type: /^data:(image\/[a-z]+);base64,/.exec(saved)?.[1], valid: isValidTabletopAvatar(saved), exported: JSON.parse(collectJsonExportText().text).__tabletopAvatar === saved };
      });
    };
    assert.deepEqual(await cropAvatar(false), { type: "image/webp", valid: true, exported: true }, "the cropper saves a WebP avatar");
    assert.deepEqual(await cropAvatar(true), { type: "image/jpeg", valid: true, exported: true }, "without WebP encoding the cropper saves JPEG, not the PNG the browser falls back to");
    console.log("JSON clean import: incoming precedence, cleanup, stage/apply/save failures, retained backups, retry, completion marker, denied session access, tabletop button/avatar round trip and avatar encoding fallback passed.");
  } finally { await page.close(); }
}

// Service Worker（sw.js）：正式站才註冊，這裡在自己的測試伺服器上手動呼叫 registerOfflineCache()，
// 用伺服器的開關模擬斷線與網路卡住，檢查預先存檔、各種存法與離線開啟。
async function verifyOfflineCache(browser) {
  const requests = [];
  let mode = "online";
  const held = new Set();
  const { buildWorker, pdfAssetNames } = require("./tools/pwa-release");
  // PDF 範本與字型的路徑要和 pdf-export.js 一致；直式角色卡的檔案沒有私人資源時不在本機。
  const pdfExportSource = fs.readFileSync(path.join(__dirname, "pdf-export.js"), "utf8");
  for (const file of pdfAssetNames) assert(pdfExportSource.includes(`'${file}'`), file + " is a PDF export path in pdf-export.js");
  const pdfKeys = pdfAssetNames.filter(file => fs.existsSync(path.join(__dirname, file))).map(file => "/" + file);
  assert(pdfKeys.includes("/5e_char_sheet.pdf"));
  const indexFile = path.join(__dirname, "index.html");
  // Cloudflare 的電子郵件地址混淆每次都把首頁裡的 email 改寫成不同內容，sw.js 以雜湊核對首頁就永遠失敗。
  assert(!/[\w.%+-]+@[\w-]+\.[a-z]{2,}/i.test(fs.readFileSync(indexFile, "utf8")), "index.html must not contain an email address: Cloudflare rewrites it per request and breaks the homepage hash");
  const nextHtml = fs.readFileSync(indexFile, "utf8").replace("</head>", '<meta name="pwa-test-release" content="2"></head>');
  let release = 1;
  let broken = false;
  const workers = [null, buildWorker(__dirname), buildWorker(__dirname, file =>
    file === indexFile ? nextHtml : fs.readFileSync(file))];
  const server = http.createServer((req, res) => {
    if (mode === "down") return req.socket.destroy();
    if (mode === "hang") { held.add(req.socket); return; }
    const requestUrl = new URL(req.url, "http://localhost");
    const pathname = decodeURIComponent(requestUrl.pathname);
    requests.push(pathname + requestUrl.search);
    const file = path.resolve(__dirname, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
    if (pathname === "/sw.js") return res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }).end(workers[release]);
    if (release === 2 && file === indexFile) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(nextHtml);
    if (broken && pathname === "/pwa.js") return res.writeHead(200, { "Content-Type": "text/javascript" }).end("// truncated");
    fs.readFile(file, (error, data) => {
      if (error) return res.writeHead(404).end();
      res.setHeader("Content-Type", { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png" }[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const context = await browser.newContext();
  let page = await context.newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error)));
  const cachedKeys = () => page.evaluate(async () => {
    const result = {};
    for (const name of await caches.keys()) result[name] = (await (await caches.open(name)).keys()).map(request => request.url.replace(location.origin, ""));
    return result;
  });
  const appReady = () => page.waitForFunction(() => typeof getClassRules === "function" && typeof SpellCatalog === "object" && document.querySelector("#utility-menu-toggle"));
  try {
    await page.goto(`${origin}/index.html?analytics=owner`, { waitUntil: "load" });
    await appReady();
    await page.waitForTimeout(3500);
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0, "the service worker is not registered outside the production site");

    assert.equal(await page.locator("#pwa-menu-btn").isVisible(), false);
    assert.equal(await page.locator("#footer-bug-report").getAttribute("href"), "mailto:tsai.reggie428@gmail.com", "the footer bug link gets its mailto from legal-modal.js");
    const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
    assert.equal(manifest.id, "/");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.display, "standalone");
    for (const icon of manifest.icons) {
      const size = await page.evaluate(async src => {
        const img = new Image(); img.src = src; await img.decode(); return img.naturalWidth;
      }, icon.src);
      assert.equal(icon.sizes, size + "x" + size);
    }
    await page.evaluate(async () => {
      await registerOfflineCache();
      window.testOfflineRegistration = await navigator.serviceWorker.getRegistration();
    });
    await page.waitForFunction(() => window.testOfflineRegistration?.active?.state === "activated");
    const lazyFiles = await page.evaluate(() => [classSrdFile, monsterSrdFile, spellSrdFile, magicItemTextFile]);
    const core = await page.evaluate(() => [...document.querySelectorAll('script[src],link[rel="stylesheet"]')]
      .map(el => new URL(el.src || el.href)).filter(url => url.origin === location.origin).map(url => url.pathname));
    let keys = await cachedKeys();
    const shellName = Object.keys(keys).find(name => name.startsWith("twd20-shell-"));
    const pages = keys[shellName];
    assert(pages.length > 50);
    for (const file of [...core, ...lazyFiles.map(file => "/" + file.split("?")[0]), "/", "/images/dice.webp",
      "/pdf-lib.custom.min.js", "/fontkit.custom.min.js", "/pdf-field-map.js", "/pdf-export.js"]) {
      assert(pages.includes(file), file + " is ready on first install");
    }
    assert(!pages.some(key => key.includes("?") || key === "/sw.js" || key.endsWith(".pdf")));
    const versionedScript = await page.locator('script[src^="dice-roller.js"]').getAttribute("src");
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 780 });
      await page.locator("#utility-menu-toggle").click();
      const system = page.getByRole("region", { name: "系統" });
      await system.scrollIntoViewIfNeeded();
      const [install, clear] = await system.getByRole("button").evaluateAll(buttons =>
        buttons.map(button => button.getBoundingClientRect().toJSON()));
      assert(install && clear && install.y === clear.y && install.right < clear.left, JSON.stringify({ width, install, clear }));
      assert(Math.abs(install.width - clear.width) < 1 && install.height === clear.height);
      if (process.env.DND_UI_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.DND_UI_SCREENSHOT_DIR, { recursive: true });
        await system.screenshot({ path: path.join(process.env.DND_UI_SCREENSHOT_DIR, `system-${width}.png`) });
      }
      await page.locator("#pwa-menu-btn").click();
      const dialog = page.getByRole("dialog", { name: "加入主畫面" });
      await dialog.getByRole("status").filter({ hasText: "可以離線使用" }).waitFor();
      assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "install dialog fits at " + width);
      await page.keyboard.press("Escape");
      assert(await page.locator("#utility-menu-toggle").evaluate(el => el === document.activeElement));
    }

    // Chromium 提供安裝事件時，只有明確點擊安裝才叫出系統提示。
    // GA4 在本機不送；換成記錄用的替身，確認安裝相關事件與參數。
    await page.evaluate(() => {
      window.trackedEvents = [];
      window.twAnalytics = { track: (name, params) => { window.trackedEvents.push([name, params]); return true; } };
      const prompt = new Event("beforeinstallprompt", { cancelable: true });
      window.installRequests = 0;
      prompt.prompt = () => { window.installRequests++; };
      prompt.userChoice = Promise.resolve({ outcome: "dismissed" });
      window.dispatchEvent(prompt);
    });
    await page.locator("#utility-menu-toggle").click();
    await page.locator("#pwa-menu-btn").click();
    assert.equal(await page.evaluate(() => window.installRequests), 0);
    await page.getByRole("button", { name: "安裝", exact: true }).click();
    assert.equal(await page.evaluate(() => window.installRequests), 1);
    await page.waitForFunction(() => window.trackedEvents.some(([name]) => name === "pwa_install_prompt"));
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    assert.deepEqual(await page.evaluate(() => window.trackedEvents), [
      ["pwa_install_guide", { platform: "other" }],
      ["pwa_install_prompt", { platform: "other", outcome: "dismissed" }],
      ["pwa_installed", { platform: "other", install_source: "install_button" }]
    ], "install guide, prompt outcome and install are measured");

    // 第一次從主畫面開啟（iPhone 沒有安裝事件，靠這個計數）只送一次；分享網址不算。
    const homeScreen = await browser.newContext({ viewport: { width: 375, height: 667 }, serviceWorkers: "block",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1" });
    try {
      await homeScreen.addInitScript(() => {
        Object.defineProperty(navigator, "standalone", { get: () => true, configurable: true });
        const events = JSON.parse(sessionStorage.getItem("test-tracked") || "[]");
        const stub = { track(name, params) { events.push([name, params]); sessionStorage.setItem("test-tracked", JSON.stringify(events)); return true; } };
        Object.defineProperty(window, "twAnalytics", { get: () => stub, set() {}, configurable: true });
        // 持久儲存：還沒拿到才申請，拿到後不再問。
        navigator.storage.persisted = async () => sessionStorage.getItem("test-persisted") === "1";
        navigator.storage.persist = async () => {
          sessionStorage.setItem("test-persist-calls", String(Number(sessionStorage.getItem("test-persist-calls") || 0) + 1));
          sessionStorage.setItem("test-persisted", "1");
          return true;
        };
      });
      const launch = await homeScreen.newPage();
      await launch.goto(origin + "/?analytics=owner");
      await launch.waitForFunction(() => typeof registerOfflineCache === "function" && sessionStorage.getItem("test-persisted") === "1");
      await launch.reload();
      await launch.waitForFunction(() => typeof registerOfflineCache === "function");
      await launch.waitForTimeout(200);
      assert.deepEqual(await launch.evaluate(() => JSON.parse(sessionStorage.getItem("test-tracked"))), [["pwa_first_launch", { platform: "ios" }]], "the first Home Screen launch is counted once");
      assert.equal(await launch.evaluate(() => sessionStorage.getItem("test-persist-calls")), "1", "the Home Screen app asks for persistent storage once");
    } finally { await homeScreen.close(); }

    const share = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const iphone = await browser.newContext({ viewport: { width: 375, height: 667 },
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_4 like Mac OS X) AppleWebKit/605.1.15 Version/15.4 Mobile Safari/604.1" });
    try {
      await iphone.addInitScript(() => {
        Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
      });
      const mobile = await iphone.newPage();
      await mobile.goto(origin + "/?analytics=owner" + share);
      await mobile.evaluate(() => registerOfflineCache());
      assert.equal(await mobile.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
      await mobile.locator("#utility-menu-toggle").click();
      await mobile.locator("#pwa-menu-btn").click();
      const guide = mobile.getByRole("dialog", { name: "加入主畫面" });
      assert.match(await guide.innerText(), /加入主畫面/);
      assert.match(await guide.innerText(), /各有各的存檔/);
      assert.match(await guide.innerText(), /不是這份分享的角色/);
      broken = true;
      await guide.getByRole("button", { name: "下載離線資料" }).click();
      await guide.getByRole("status").filter({ hasText: "沒下載完" }).waitFor();
      broken = false;
      await guide.getByRole("button", { name: "下載離線資料" }).click();
      await guide.getByRole("status").filter({ hasText: "可以離線使用" }).waitFor();
      await mobile.keyboard.press("Escape");
      await mobile.evaluate(() => Object.defineProperty(navigator, "standalone", { value: true }));
      await mobile.evaluate(() => registerOfflineCache());
      await mobile.locator("#utility-menu-toggle").click();
      await mobile.locator("#pwa-menu-btn").click();
      await mobile.getByRole("dialog", { name: "離線狀態" }).waitFor();
    } finally { broken = false; await iphone.close(); }

    // 有版本號：之後不再問伺服器；換版本號時舊的刪掉。
    await page.reload({ waitUntil: "load" });
    await appReady();
    assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true, "the reloaded page is controlled");
    // 切回前景：距離上次檢查超過一小時才主動檢查新版，一小時內不重複。
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate(() => {
      let calls = 0;
      const original = ServiceWorkerRegistration.prototype.update;
      const realNow = Date.now;
      ServiceWorkerRegistration.prototype.update = function () { calls += 1; return Promise.resolve(this); };
      try {
        document.dispatchEvent(new Event("visibilitychange"));
        const soon = calls;
        Date.now = () => realNow() + 61 * 60 * 1000;
        document.dispatchEvent(new Event("visibilitychange"));
        const later = calls;
        document.dispatchEvent(new Event("visibilitychange"));
        return [soon, later, calls];
      } finally {
        ServiceWorkerRegistration.prototype.update = original;
        Date.now = realNow;
      }
    }), [0, 1, 1], "returning to the app checks for a new version at most once an hour");
    requests.length = 0;
    assert.equal(await page.evaluate(file => fetch(file).then(response => response.ok), versionedScript), true);
    assert.deepEqual(requests, [], "a stored versioned file is served without asking the server");
    await page.evaluate(() => fetch("og-image.jpg?v=cache-test-a").then(response => response.text()));
    await page.evaluate(() => fetch("og-image.jpg?v=cache-test-b").then(response => response.text()));
    keys = await cachedKeys();
    assert.deepEqual(keys["twd20-pages-v1"].filter(key => key.startsWith("/og-image.jpg")), ["/og-image.jpg?v=cache-test-b"], "a new version replaces the older ones of the same file");

    // 選用圖檔沒有版本號：每次先上網，? 參數不同也只存一份。
    const diceAsset = "/og-image.jpg";
    requests.length = 0;
    for (const roll of [1, 2, 3]) await page.evaluate(([asset, n]) => fetch(`${asset}?roll=${n}`).then(response => response.blob()), [diceAsset, roll]);
    assert.equal(requests.length, 3, "files without a version still go to the network first");
    await page.waitForTimeout(200);
    keys = await cachedKeys();
    assert.deepEqual(keys["twd20-pages-v1"].filter(key => key === diceAsset || key.includes("?roll=")), [diceAsset], "query variants of one file share a single entry");

    // 不處理的請求照常直通，也不存。
    await page.evaluate(() => fetch("deity-info.js?probe=1", { cache: "no-store" }).then(response => response.text()));
    await page.evaluate(() => fetch("legal-about.js", { method: "HEAD" }));
    keys = await cachedKeys();
    assert(!keys["twd20-pages-v1"].includes("/legal-about.js"), "requests other than GET are not stored");

    // PDF 範本與字型：瀏覽器分頁不下載；主畫面 App 在核心下載完後另外抓進固定快取，依雜湊換新，離線時舊的也能用。
    const assetKeys = async () => (await cachedKeys())["twd20-assets-v1"] || [];
    assert(!pdfKeys.some(key => keys["twd20-assets-v1"]?.includes(key)), "a browser tab does not download the PDF templates and fonts");
    await page.evaluate(() => {
      Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
      return registerOfflineCache();
    });
    await page.locator("#utility-menu-toggle").click();
    await page.locator("#pwa-menu-btn").click();
    const offlineDialog = page.getByRole("dialog", { name: "離線狀態" });
    await offlineDialog.getByText("PDF 匯出：可以離線使用").waitFor({ timeout: 60000 });
    await offlineDialog.getByRole("status").filter({ hasText: "可以離線使用" }).waitFor();
    assert.equal(await offlineDialog.getByRole("button", { name: "下載離線資料" }).isVisible(), false);
    await page.keyboard.press("Escape");
    for (const key of pdfKeys) assert((await assetKeys()).includes(key), key + " is stored by the Home Screen app");
    const stalePdf = pdfKeys[0];
    await page.evaluate(async key => {
      const cache = await caches.open("twd20-assets-v1");
      await cache.put(key, new Response("stale"));
      const record = await (await cache.match("/__twd20-pdf-assets")).json();
      record[key] = "sha256-old";
      await cache.put("/__twd20-pdf-assets", new Response(JSON.stringify(record)));
    }, stalePdf);
    const fetchSize = key => page.evaluate(target => fetch(target).then(response => response.arrayBuffer()).then(bytes => bytes.byteLength, () => -1), key);
    mode = "down";
    assert.equal(await fetchSize(stalePdf), 5, "offline, an outdated template is still better than none");
    mode = "online";
    assert.equal(await fetchSize(stalePdf), fs.statSync(path.join(__dirname, stalePdf)).size, "a template whose hash changed is fetched again");
    requests.length = 0;
    assert.equal(await fetchSize(stalePdf), fs.statSync(path.join(__dirname, stalePdf)).size);
    assert.deepEqual(requests, [], "the refreshed template is served from the cache");

    // 冒險者聯盟規則頁一律走網路，連它載入的 al-return.js 也不存。
    await page.evaluate(() => fetch("/al-return.js").then(response => response.text()));
    await page.waitForTimeout(200);
    assert(!Object.values(await cachedKeys()).flat().some(key => key.startsWith("/al/") || key === "/al-return.js"), "AL rule pages and their files are never stored");

    // 核心頁面直接開啟；附加檔案等網路 4 秒後回退。
    mode = "hang";
    const hangStarted = Date.now();
    await page.goto(`${origin}/index.html?analytics=owner`, { waitUntil: "commit" });
    await appReady();
    const waited = Date.now() - hangStarted;
    assert(waited < 12000, "a stalled network still opens the core sheet");
    const fallbackStart = Date.now();
    assert(await page.evaluate(asset => fetch(asset).then(res => res.ok), diceAsset));
    assert(Date.now() - fallbackStart >= 3500, "an optional unversioned asset waits for the network timeout");
    for (const socket of held) socket.destroy();
    held.clear();

    // 斷線：頁面、之後才載入的資料檔、沒有版本號的檔案都拿得到。
    mode = "down";
    await page.goto(`${origin}/?analytics=owner`, { waitUntil: "load" });
    await appReady();
    assert.equal(await page.evaluate(() => navigator.serviceWorker.controller !== null && Object.keys(getClassRules("fighter") || getClassRules("戰士") || {}).length > 0), true, "the stored page works without a network");
    for (const file of [...lazyFiles, "deity-info.js", `${diceAsset}?roll=9`, "pdf-lib.custom.min.js", "pdf-export.js?v=offline", ...pdfKeys]) {
      assert.equal(await page.evaluate(target => fetch(target).then(response => response.ok, () => false), file), true, `${file} is available offline`);
    }
    assert.equal(await page.evaluate(() => fetch("never-stored.js").then(() => "response", () => "error")), "error", "a file that was never stored still fails offline");
    assert.deepEqual(pageErrors, [], "no page errors with the service worker");

    // 真實 worker 更新：傳輸截斷時，HTTP 200 仍不能取代正在使用的完整套件。
    mode = "online";
    await page.evaluate(async () => { await caches.open("twd20-pages-v0"); await caches.open("other-cache"); });
    release = 2;
    broken = true;
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      reg.addEventListener("updatefound", () => {
        const worker = reg.installing;
        worker.addEventListener("statechange", () => { window.testUpdateState = worker.state; });
      }, { once: true });
      await reg.update();
    });
    await page.waitForFunction(() => window.testUpdateState === "redundant");
    mode = "down";
    await page.reload();
    await appReady();
    assert.equal(await page.locator('meta[name="pwa-test-release"]').count(), 0);
    await page.evaluate(() => {
      const input = document.getElementById("hp");
      input.value = "13"; input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      flushPendingAutosave();
    });
    await page.close();
    page = await context.newPage();
    page.on("pageerror", error => pageErrors.push(String(error)));
    await page.goto(origin + "/?analytics=owner");
    await appReady();
    assert.equal(await page.locator("#hp").inputValue(), "13", "an offline cold launch retains HP");
    const offline = await page.evaluate(() => {
      DiceRoller.setEnabled(true, { announce: false });
      return { roll: DiceRoller.rollExpression("1d20").total, spell: SpellCatalog.getSpell("magic-missile")?.nameZh };
    });
    assert(offline.roll >= 1 && offline.roll <= 20);
    assert(offline.spell, "spell lookup works on an offline cold launch");
    // 強制更新：開著視窗時先等；碰過的分享頁不打斷，等下次開啟；視窗關掉後先存檔再整頁換成新版。
    const sharePage = await context.newPage();
    sharePage.on("pageerror", error => pageErrors.push(String(error)));
    await sharePage.goto(origin + "/?analytics=owner" + share);
    await sharePage.waitForFunction(() => window.SHARE_MODE === true && navigator.serviceWorker.controller);
    await sharePage.keyboard.press("Shift");
    await page.locator("#utility-menu-toggle").click();
    await page.locator("#pwa-menu-btn").click();
    await page.getByRole("dialog", { name: "離線狀態" }).or(page.getByRole("dialog", { name: "加入主畫面" })).waitFor();
    mode = "online";
    broken = false;
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
    await page.locator(".app-toast", { hasText: "新版下載好了，關掉視窗後就會更新" }).waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('meta[name="pwa-test-release"]').count(), 0, "an open dialog defers the update");
    assert.equal(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting)), true);
    await page.keyboard.press("Escape");
    await page.waitForSelector('meta[name="pwa-test-release"]', { state: "attached", timeout: 15000 });
    await appReady();
    await page.locator(".app-toast", { hasText: "已更新到最新版" }).waitFor();
    assert.equal(await page.locator("#legal-modal").isVisible(), false, "the update reload skips the welcome dialog");
    assert.equal(await page.locator("#hp").inputValue(), "13");
    await sharePage.locator(".app-toast", { hasText: "新版下載好了，下次打開時更新" }).waitFor();
    assert.equal(await sharePage.locator('meta[name="pwa-test-release"]').count(), 0, "a touched share page is not reloaded");
    await sharePage.close();
    await page.close();
    page = await context.newPage();
    mode = "down";
    await page.goto(origin + "/?analytics=owner");
    await appReady();
    await page.waitForSelector('meta[name="pwa-test-release"]', { state: "attached" });
    assert.equal(await page.locator("#hp").inputValue(), "13");
    assert.equal(await page.locator("#legal-modal").isVisible(), true, "a normal launch still shows the welcome dialog");
    keys = await cachedKeys();
    assert(!keys[shellName] && !keys["twd20-pages-v0"] && keys["other-cache"]);
    assert.deepEqual(pageErrors, []);
    console.log("PWA: install icons, core coverage, mobile/desktop menu, cache strategies, interrupted update, offline cold launch, forced update (deferred by dialogs and touched share pages), hourly resume check, persistent storage request, Home Screen PDF templates/fonts (hash refresh, offline fallback) and AL pages left to the network passed.");
  } finally {
    for (const socket of held) socket.destroy();
    await context.close();
    await new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); });
  }
}

async function main() {
  const sections = new Set(process.argv.slice(2));
  for (const flag of sections) assert(["--appearance-only", "--dialogs-only", "--gestures-only", "--journal-only", "--pdf-only", "--pdf-fields-only", "--data-only", "--share-only", "--offline-cache-only"].includes(flag), `Unknown option: ${flag}`);
  assert(sections.size <= 1, "Choose at most one UI section");
  const all = sections.size === 0;
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  verifyAnalyticsIsolation(html);
  verifyOldSafariSyntax(html);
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
      res.setHeader("Content-Type", { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png" }[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const url = `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`;
    if (all || sections.has("--data-only")) { await verifyJsonImportTransaction(browser, url); await verifySaveFormat(browser, url); await verifyLevelTenPersistence(browser, url); await verifyCharacterDataSafety(browser, url); await verifyFieldDetailsIntro(browser, url); await verifyFirstLoadDefaults(browser, url); await verifySubclassSelection(browser, url); await verifySubclassAppend(browser, url); await verifyClassPicks(browser, url); await verifyClassOptionMemory(browser, url); await verifyBackgroundChoiceMemory(browser, url); await verifyAutoCalculatedChecks(browser, url); await verifyInventoryPersistence(browser, url); await verifyUserFeatPersistence(browser, url); verifyUserLibraryMigrations(); await verifyUserLibraryImport(browser, url); await verifyUserLibraryTabs(browser, url); await verifyUserLibraryMerge(browser, url); await verifyCustomSpellSavePaths(browser, url); await verifyUserFeatProficiencyGrants(browser, url); await verifyUserFeatGrantEffects(browser, url); await verifyUserFeatLanguagePersistence(browser, url); await verifyUserRace(browser, url); await verifyUserSubclass(browser, url); await verifyUserSubclassResources(browser, url); await verifyUserSubclassOptions(browser, url); await verifyUserGrantedSpells(browser, url); await verifyUserClassOptions(browser, url); await verifyBuiltinInvocationPrereqs(browser, url); await verifyFontOfMagicSaves(browser, url); }
    if (all || sections.has("--data-only") || sections.has("--share-only")) { await verifyShareReadonlyMode(browser, url); await verifyUserFeatShare(browser, url); await verifyUserFeatGrantLine(browser, url); await verifyUserSubclassShare(browser, url); await verifyUserSubclassOptionsShare(browser, url); await verifyUserClassOptionsShare(browser, url); }
    if (all || sections.has("--appearance-only")) {
      const page = await newUiPage(browser, { viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      try { await verifyAppearanceAndLayout(browser, page, url); }
      finally { await page.close(); }
    }
    if (sections.has("--gestures-only")) await verifyToasts(browser);
    if (all || sections.has("--gestures-only")) await verifyPageSwipe(browser, url);
    if (all || sections.has("--dialogs-only")) {
      await verifyToasts(browser);
      await verifyShareDialog(browser, url);
      await verifyScrollButtonsInModals(browser, url);
      await verifyAboutRoutes(browser, url);
      await verifyAdventurersLeagueRules(browser, url, { width: 320, height: 640 });
      await verifyAdventurersLeagueRules(browser, url, { width: 1280, height: 800 });
      await verifyFeatureChoiceDisclosures(browser, url);
      await verifyCustomBackground(browser, url);
      await verifyUserFeatDialogs(browser, url);
      await verifyUserLibraryOverviewLayout(browser, url);
      await verifyUserFeatGrantDialogs(browser, url);
      await verifyUserFeatGrantLineEditor(browser, url);
      await verifyUserGrantA3bDialogs(browser, url);
      await verifyUserSubclassEditor(browser, url);
      await verifyUserSubclassResourceEditor(browser, url);
      await verifyUserSubclassOptionEditor(browser, url);
      await verifyUserClassOptionEditor(browser, url);
      await verifyUserGrantedSpellEditor(browser, url);
      await verifyUserClassOptionCardLayout(browser, url);
      await verifyCharacterFeatures(browser, url);
      await verifyClassSrdVersion(browser, url);
      await verifyClassFeatureTableJumps(browser, url);
      await verifyDruidTerrainTable(browser, url);
      await verifyCharacterFeatureLevelNav(browser, url);
      await verifyChoiceReminderHighlights(browser, url);
      await verifyClassFeatureChoicePrompt(browser, url);
      await verifyClassFeatureSupplementalChoices(browser, url);
      await verifyFeatureReferences(browser, url);
    }
    if (all || sections.has("--journal-only")) await verifyAdventureJournal(browser, url);
    if (all || sections.has("--offline-cache-only")) await verifyOfflineCache(browser);
    if (all || sections.has("--pdf-only") || sections.has("--pdf-fields-only")) {
      const page = await newUiPage(browser);
      try {
        await page.goto(url);
        await verifyPdf(page, sections.has("--pdf-fields-only"));
      } finally { await page.close(); }
    }
    assert.deepEqual(browserErrors, [], "UI browser errors");
    console.log("Shared UI regression passed.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
