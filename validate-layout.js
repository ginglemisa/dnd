// 版面檢查（只量數字、不截圖）：抓「功能對但長得不對」的畫面——頁面或視窗出現橫向捲動、元素超出畫面或被所在的框裁掉、
// 文字被截斷、該單行的標題／按鈕／標籤被擠成多行、white-space 把原始碼的換行畫成大段空白、查看版與角色版不一致、
// 暗色下文字和背景幾乎同色。
//
// 用兩個角色量：極端角色（8 個職業的兼職、長角色名、能開的子職都開、自創長名稱作品、大量法術與物品）與單職業的一般角色（對照）。
// 寬度 375（手機）與 1280（桌機），排版用預設外觀量；四種外觀（warm／classic × 亮／暗）只在 375 量少數畫面的對比。
// 畫面：數值頁（展開／三列收合：兼職區塊、生命骰、專長列、工具卡片、提醒清單都在這頁）、技能、裝備（物品欄、記錄收支）、動作、法術（施法能力表、
// 法術清單、契約卡）、準備法術視窗、角色能力視窗（職業／特性／背景／種族，角色版與查看版）、兼職視窗、生命骰視窗、跑團（總覽、技能、
// 行動、法術、資源）、選單、自創房規資料庫總覽、自訂子職編輯視窗、分享頁（數值、法術）；另外逐一比對 8 個背景與 9 個種族的查看版與角色版。
// 減少動態（reducedMotion）開著、等字型、動畫與 transition 跑完、版面連續兩幀不變才量。
// 失敗訊息寫：畫面、寬度、元素（選擇器＋文字開頭）、超出多少 px。全部問題收集完才一次列出。
//
// 用法：npm run build 之後 node validate-layout.js（npm test 也會跑）。
//   --report  只列出問題、不判定失敗（調整白名單時用）。
//
// 白名單（刻意的設計，不算問題）：
// - SCROLLERS：本來就設計成可以左右滑的容器（頁籤列、表格捲動框等），它們自己可以捲、裡面的元素超出它的框也不算。
// - 文字用 text-overflow: ellipsis 刻意省略的不算截斷。
// - 讀屏專用（clip 成 0 的 sr-only）、只有 1px 見方、看不見（checkVisibility 不通過）的元素不量。
// - KNOWN_ISSUES：已經回報、還沒修的真問題（每一項寫上回報日期）；修好後拿掉，檢查就會重新把關。
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet, clickTabletopUndo, openMenu, closeMenu, clickMenuEntry, openSettings, openReference } = require("./tools/regression-workspace");

const REPORT_ONLY = process.argv.includes("--report");
const WIDTHS = [375, 1280];
const HEIGHT = { 375: 812, 1280: 900 };

// 刻意可以左右滑的容器。這些容器可以出現橫向捲動，裡面的元素超出它的框也不算問題；
// widths 寫了的只在那些寬度算刻意（例如職業特性表：手機本來就左右滑，桌機應該放得下）。
const SCROLLERS = [
  { selector: ".class-feature-table-wrap", widths: [375], why: "職業特性表欄位多，手機上左右滑看完整張表" },
  { selector: ".spell-prepared-class-tabs", why: "準備法術視窗的職業頁籤列，職業多時左右滑" }
];

// 該單行的文字（每一個文字節點各自不換行；同一個標籤刻意分兩行的寫成兩個元素，各自量）。
const SINGLE_LINE = [
  ".tab-button",
  "[data-tabletop-tab]",
  ".app-dialog__title",
  ".app-dialog__actions button",
  ".character-features-tabs button",
  "#feats-area .feat-row-head label",
  ".tool-proficiency-row > label",
  ".class-view-row button",
  ".spell-prepared-class-tab"
];

// 已回報、還沒修的真問題：照樣列出、不判定失敗。{ screen（畫面名稱的一段）, widths?, kind, selector（選擇器的一段）, reported }。修好後拿掉。
const KNOWN_ISSUES = [
];

const EXTREME_NAME = "Bartholomew-Maximilian·Featherstonehaugh 艾爾德里克·凡·霍恩斯坦·銀月守望者第三代繼承人";
const LIBRARY = {
  version: 1,
  feats: [{ id: "user-feat-layout01", name: "星火鍛鐵守誓者之大誓約", type: "origin", effects: [{ name: "長名效果", text: "說明。" }] }],
  subclasses: [{ id: "user-sc-layout01", class: "warlock", name: "無盡長夜深淵觀星者宗主", shortName: "長夜觀星", featureSeq: 1,
    features: [{ n: 1, level: 3, name: "長名能力名稱測試用十二字", text: "說明。" }] }],
  races: [{ id: "user-race-layout01", name: "星輝遺民", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
    traits: [{ n: 1, level: 1, name: "很長很長的種族特質名稱", text: "說明。" }] }],
  backgrounds: [{ id: "user-bg-layout01", name: "觀星學者", abilities: ["int", "wis", "cha"], feat: { id: "user-feat-layout01" }, skills: ["奧祕", "歷史"],
    tool: { fixed: "里拉琴" }, equipmentA: "長棍" }],
  items: [{ id: "user-item-layout01", kind: "wondrous", name: "星輝長夜守望者護符", rarity: "uncommon", use: "worn", attunement: true, weight: 0.5 }],
  spells: [{ spellId: "custom-spell-layout01", nameZh: "長夜星輝之下無盡深淵的低語與迴響", level: 1, school: "預言", castingTime: "action", castingTimeText: "", ritual: false,
    rangeType: "self", rangeFeet: 10, rangeText: "", verbal: true, somatic: false, material: false, materials: "", duration: "instant", durationText: "",
    concentration: false, description: "說明。", classes: ["wizard", "warlock"] }]
};
const ABILITIES = { str: "14", dex: "14", con: "14", int: "14", wis: "14", cha: "14" };
const casting = ability => ({ values: { "mc-spellcasting-ability": ability }, lists: {} });
// 8 個職業、總等級 19（留 1 級才打得開「加入兼職」視窗）：滿 3 級的四個職業有子職（法師、勇士、生命、自創長名稱子職；2024 版子職都在 3 級），
// 法師 4 級有「４級專長（法師）」那一列（曾經在手機被擠成兩行）。
const EXTREME = {
  ...ABILITIES, class: "wizard", level: "4", subclass: "evoker", race: "user-race-layout01", background: "user-bg-layout01", alignment: "CG", hp: "120",
  "spellcasting-ability": "int",
  __multiclass: { enabled: true, classes: [
    { classId: "fighter", level: 3, subclassId: "champion" },
    { classId: "cleric", level: 3, subclassId: "life", options: casting("wis") },
    { classId: "warlock", level: 3, subclassId: "user-sc-layout01", options: casting("cha") },
    { classId: "druid", level: 2, options: casting("wis") },
    { classId: "sorcerer", level: 2, options: casting("cha") },
    { classId: "paladin", level: 1, options: casting("cha") },
    { classId: "bard", level: 1, options: casting("cha") }] }
};
// 大量法術：每個會施法的職業各 3 個戲法、6 個一環法術（超過名額也照收，提醒清單一起量）。
const EXTREME_SPELLS = ["wizard", "cleric", "warlock", "druid", "sorcerer", "paladin", "bard"].map(classId => [classId, 3, 6]);
// 對照：單職業牧師 5 級（一般長度的名稱、正常數量的法術）。
const CONTROL = { ...ABILITIES, class: "cleric", level: "5", subclass: "life", race: "human", background: "soldier", alignment: "LG", hp: "38", "spellcasting-ability": "wis" };
const CONTROL_SPELLS = [["cleric", 3, 4]];
const ITEM_NAMES = ["長劍", "短劍", "長弓", "鎖子甲", "盾牌", "匕首", "標槍", "輕弩", "鐵鍋", "繩索"];

function startServer() {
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
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// ===== 頁面內的量測（page.evaluate 傳進去執行） =====
function auditInPage({ rootSelector, scrollers, singleLine, contrast }) {
  const viewport = document.documentElement.clientWidth;
  const problems = [];
  const roots = rootSelector === "@last-dialog" ? [...document.querySelectorAll(".app-dialog__surface")].slice(-1)
    : [...document.querySelectorAll(rootSelector)].filter(root => root.checkVisibility());
  if (!roots.length) return [{ kind: "missing", message: `找不到要量的畫面（${rootSelector}）` }];
  const shortText = element => (element.innerText || element.value || element.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 24);
  const describe = element => {
    const parts = [];
    for (let e = element; e && e !== document.body && parts.length < 3; e = e.parentElement) {
      let part = e.tagName.toLowerCase();
      if (e.id) { parts.unshift(`${part}#${e.id}`); break; }
      const classes = typeof e.className === "string" ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
      if (classes.length) part += `.${classes.join(".")}`;
      parts.unshift(part);
    }
    const text = shortText(element);
    return `${parts.join(" > ")}${text ? `「${text}」` : ""}`;
  };
  const inScroller = element => scrollers.length > 0 && Boolean(element.parentElement?.closest(scrollers.join(",")));
  const isScroller = element => scrollers.length > 0 && element.matches(scrollers.join(","));
  const reported = new Map();
  // 同一個根因只報一次：祖先已經報過同一種、或祖先出現橫向捲動時，裡面超出的元素不再各報一次。
  const COVERED_BY = { viewport: ["viewport", "scroll"], container: ["container", "scroll", "viewport"], clip: ["clip"], scroll: ["scroll"], whitespace: ["whitespace"], wrap: ["wrap"], contrast: ["contrast"] };
  const report = (kind, element, message) => {
    const covering = COVERED_BY[kind] || [kind];
    for (let e = element.parentElement; e; e = e.parentElement) if (covering.some(item => reported.get(e)?.has(item))) return;
    if (!reported.has(element)) reported.set(element, new Set());
    reported.get(element).add(kind);
    problems.push({ kind, selector: describe(element), message });
  };
  const hasOwnText = element => [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.nodeValue.trim());
  const isLeaf = element => hasOwnText(element) || /^(BUTTON|INPUT|SELECT|TEXTAREA|IMG|SVG)$/i.test(element.tagName);
  const BLOCKS = new Set(["block", "flex", "grid", "list-item", "table", "flow-root"]);

  if (document.documentElement.scrollWidth > viewport + 1) {
    problems.push({ kind: "page-scroll", selector: "html", message: `頁面出現橫向捲動：內容寬 ${document.documentElement.scrollWidth}px，畫面 ${viewport}px（多 ${document.documentElement.scrollWidth - viewport}px）` });
  }
  for (const root of roots) {
    for (const element of [root, ...root.querySelectorAll("*")]) {
      if (/^(SCRIPT|STYLE|TEMPLATE|OPTION|BR)$/.test(element.tagName) || !element.checkVisibility({ checkVisibilityCSS: true })) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1) continue;
      const style = getComputedStyle(element);
      // 讀屏專用（clip 成 0 的 sr-only 等）看不到，不量。
      if (style.clip !== "auto" || style.clipPath !== "none") continue;
      if (element.matches(".app-dialog__header > h2:first-child, #money-transaction-title")) {
        const close = element.parentElement.querySelector(":scope > .app-dialog__close, :scope > .money-modal-close");
        if (close) {
          const button = close.getBoundingClientRect();
          const offset = Math.abs((rect.top + rect.bottom - button.top - button.bottom) / 2);
          if (offset > 1) report("alignment", element, `標題與關閉鈕的垂直中心相差 ${offset.toFixed(1)}px`);
        }
      }
      const overflowX = style.overflowX;
      // 橫向捲動：可以捲的容器真的有東西超出（白名單的容器除外）。
      if ((overflowX === "auto" || overflowX === "scroll") && element.scrollWidth > element.clientWidth + 1 && !isScroller(element) && !inScroller(element)) {
        report("scroll", element, `出現橫向捲動：內容寬 ${element.scrollWidth}px，框寬 ${element.clientWidth}px（多 ${element.scrollWidth - element.clientWidth}px）`);
      }
      // 文字被截斷：裁切的框裡文字比框寬，又不是刻意的省略號。
      if ((overflowX === "hidden" || overflowX === "clip") && element.scrollWidth > element.clientWidth + 1 && style.textOverflow !== "ellipsis"
        && element.innerText?.trim() && !inScroller(element) && !/^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName)) {
        report("clip", element, `文字被截掉：內容寬 ${element.scrollWidth}px，框寬 ${element.clientWidth}px（裁掉 ${element.scrollWidth - element.clientWidth}px）`);
      }
      // 超出畫面：有文字或控制項的元素，右緣超出畫面或左緣在畫面左邊外。
      if (isLeaf(element) && !inScroller(element) && style.position !== "fixed") {
        if (rect.right > viewport + 1) report("viewport", element, `超出畫面右邊 ${Math.round(rect.right - viewport)}px（右緣 ${Math.round(rect.right)}，畫面 ${viewport}）`);
        else if (rect.left < -1) report("viewport", element, `超出畫面左邊 ${Math.round(-rect.left)}px`);
      }
      // 被所在的框裁掉：最近一個裁切（overflow 不是 visible）的祖先，元素右緣超出它。
      if (isLeaf(element) && !inScroller(element)) {
        for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
          const parentStyle = getComputedStyle(parent);
          if (parentStyle.overflowX === "visible") continue;
          if (parentStyle.overflowX === "hidden" || parentStyle.overflowX === "clip") {
            const box = parent.getBoundingClientRect();
            const right = box.left + parent.clientLeft + parent.clientWidth;
            if (rect.right > right + 1 && rect.left < right) report("container", element, `超出所在的框（${describe(parent)}）右緣 ${Math.round(rect.right - right)}px`);
          }
          break;
        }
      }
      // white-space 保留換行的框裡直接放了區塊元素：區塊之間原始碼的換行與縮排會畫成空行（背景查看版曾經每行之間空一大段）。
      // 量實際畫出來的空白：只有換行與空格的文字節點，畫出來有高度的才算。
      if (/^(pre|pre-wrap|pre-line|break-spaces)$/.test(style.whiteSpace) && !/^(TEXTAREA|SELECT)$/.test(element.tagName)
        && [...element.children].some(child => BLOCKS.has(getComputedStyle(child).display))) {
        let blank = 0;
        let lines = 0;
        for (const node of element.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || node.nodeValue.trim() || !/\n/.test(node.nodeValue)) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const boxes = [...range.getClientRects()].filter(box => box.height > 0);
          lines += boxes.length;
          blank += boxes.reduce((sum, box) => sum + box.height, 0);
        }
        if (blank > 0) report("whitespace", element, `white-space: ${style.whiteSpace} 把原始碼的換行畫成 ${lines} 行空白（共 ${Math.round(blank)}px）`);
      }
    }
    // 該單行的文字：每個文字節點的行數（Range 的每一行一個矩形，以上緣分行）。
    for (const element of root.querySelectorAll(singleLine.join(","))) {
      if (!element.checkVisibility({ checkVisibilityCSS: true })) continue;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (!node.nodeValue.trim() || !node.parentElement.checkVisibility()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const tops = new Set([...range.getClientRects()].filter(box => box.width > 0).map(box => Math.round(box.top / 4)));
        if (tops.size > 1) {
          report("wrap", element, `該單行的文字被擠成 ${tops.size} 行（「${node.nodeValue.trim().slice(0, 16)}」，框寬 ${Math.round(element.getBoundingClientRect().width)}px）`);
          break;
        }
      }
    }
    // 暗色下文字和背景幾乎同色（沿用 tools/contrast-audit.js 的合成算法；只抓明顯看不見的，WCAG 對比 < 1.6）。
    if (contrast) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const parse = color => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = "rgba(0,0,0,0)";
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const data = context.getImageData(0, 0, 1, 1).data;
        return [data[0], data[1], data[2], data[3] / 255];
      };
      const over = (front, back) => [0, 1, 2].map(i => front[i] * front[3] + back[i] * (1 - front[3]));
      const background = element => {
        const layers = [];
        for (let e = element; e; e = e.parentElement) {
          const style = getComputedStyle(e);
          if (style.backgroundImage !== "none" && e !== document.documentElement) return null; // 漸層或圖片：不判斷
          const color = parse(style.backgroundColor);
          if (e === document.documentElement && color[3] === 0) { const base = style.getPropertyValue("--bg").trim(); if (base) layers.push(parse(base)); break; }
          if (color[3] > 0) { layers.push(color); if (color[3] === 1) break; }
        }
        return layers.reverse().reduce((back, layer) => over(layer, back), [255, 255, 255]);
      };
      const channel = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        const element = node.parentElement;
        if (!node.nodeValue.trim() || !element || /^(OPTION|SCRIPT|STYLE)$/.test(element.tagName) || !element.checkVisibility({ checkVisibilityCSS: true, opacityProperty: true })) continue;
        const style = getComputedStyle(element);
        let opacity = 1;
        for (let e = element; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
        const back = background(element);
        if (!back) continue;
        const color = parse(style.color);
        const text = over([color[0], color[1], color[2], color[3] * opacity], back);
        const value = ratio(text, back);
        if (value < 1.6) report("contrast", element, `文字和背景幾乎同色：對比 ${value.toFixed(2)}（文字 rgb(${text.map(Math.round)})，背景 rgb(${back.map(Math.round)})）`);
      }
    }
  }
  return problems;
}

// ===== 畫面 =====
async function newPage(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: HEIGHT[width] }, reducedMotion: "reduce" });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
      document.addEventListener("workspace:character-ready", () => markFieldDetailsIntroSeen());
    } catch {}
  });
  page.setDefaultTimeout(15000);
  return page;
}

async function loadCharacter(page, url, state, { name, extreme, spells }) {
  await gotoWorkspaceSheet(page, url);
  if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
  await page.waitForFunction(() => window.TabletopMode && window.SpellCatalog && window.MulticlassUI && window.UserContent && window.Spellbook && window.Inventory);
  return page.evaluate(async ({ state, name, extreme, library, spells, itemNames }) => {
    if (extreme) await window.UserContent.replaceLibrary(library);
    const data = { ...state };
    const entries = [];
    for (const [classId, cantrips, firstLevel] of spells) {
      for (const [level, count] of [[0, cantrips], [1, firstLevel]]) {
        window.SpellCatalog.getSpellIds(classId, level, { includeUser: false }).slice(0, count)
          .forEach(spellId => entries.push({ spellId, spellClass: classId, level }));
      }
    }
    if (extreme) entries.push({ spellId: "custom-spell-layout01", spellClass: "wizard", level: 1 });
    data.__spellManagement = { version: 2, manual: false, entries };
    if (extreme) {
      const items = itemNames.map(itemId => ({ itemId, quantity: 1 }));
      items.push({ quantity: 1, magic: { id: "user-item-layout01" } }, { itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } }, { quantity: 1, magic: { id: "bag-of-holding" } });
      data.__inventory = { version: 1, items };
      data.mainHand = "長劍";
    }
    window.applyStateObject(data);
    window.TabletopMode.setCharacterName(name);
    window.TabletopMode.setMode("sheet");
    return {
      classes: window.getCharacterClassEntries().map(entry => `${entry.classId}${entry.level}${entry.subclassId ? `/${entry.subclassId}` : ""}`),
      library: window.UserContent.getState ? Object.fromEntries(Object.entries(window.UserContent.getState() || {}).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, value.length])) : null
    };
  }, { state, name, extreme, library: LIBRARY, spells, itemNames: ITEM_NAMES });
}

// 等版面不再移動：連續兩幀所有可見元素的總位置相同（reducedMotion 下沒有動畫，主要是等延遲畫出的內容）。
async function settle(page) {
  await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await document.fonts?.ready;
    // 換外觀時顏色有 transition，畫面內容也可能在下一幀才重畫、又開始新的 transition：
    // 反覆等到沒有在跑的有限長度動畫、而且連續兩幀版面不變。
    const running = () => document.getAnimations().filter(animation => animation.playState === "running"
      && Number.isFinite(animation.effect?.getComputedTiming?.().endTime));
    const read = () => `${document.documentElement.scrollHeight}|${document.documentElement.scrollWidth}|${[...document.querySelectorAll(".app-dialog__surface")].map(el => el.scrollHeight).join(",")}`;
    for (let round = 0; round < 20; round += 1) {
      await Promise.all(running().map(animation => animation.finished.catch(() => {})));
      const previous = read();
      await frame();
      await frame();
      if (!running().length && read() === previous) return;
    }
  });
}

async function closeDialogs(page) {
  for (let index = 0; index < 6; index += 1) {
    const count = await page.locator(".app-dialog").count();
    if (!count) return;
    await page.keyboard.press("Escape");
    await page.waitForFunction(count => document.querySelectorAll(".app-dialog").length < count, count, { timeout: 5000 }).catch(() => {});
  }
}

const lastDialog = "@last-dialog";

// 每個畫面：名稱、怎麼打開、量哪裡。打開時先把視窗都關掉、回到角色卡模式。
function sheetScreens({ extreme }) {
  const tab = name => async page => { await page.evaluate(name => { window.TabletopMode.setMode("sheet"); window.showTab(name); window.scrollTo(0, 0); }, name); };
  const panel = name => async page => { await page.evaluate(name => { window.TabletopMode.setMode("tabletop"); window.TabletopMode.setPanel(name); window.scrollTo(0, 0); }, name); };
  const resources = name => async page => {
    await panel("resources")(page);
    await page.locator(`#tabletop-resource-tab-${name}`).click();
    await page.locator(`#tabletop-resource-panel-${name}`).waitFor();
  };
  const features = (tabName, view) => async page => {
    await page.evaluate(({ tabName, view }) => {
      window.TabletopMode.setMode("sheet");
      window.openCharacterFeatures(tabName);
      if (view?.class) window.setClassView(view.class);
      if (view?.background) window.setOriginView("background", view.background);
      if (view?.race) window.setOriginView("race", view.race);
    }, { tabName, view });
    await page.locator("#character-features-modal").waitFor();
  };
  const screens = [
    { name: "數值頁（展開）", open: async page => { await tab("basic")(page); await page.evaluate(() => { if (document.getElementById("basic-overview-toggle")?.getAttribute("aria-expanded") === "false") document.getElementById("basic-overview-toggle").click(); }); }, root: "#tab-basic", contrast: true },
    { name: "數值頁（三列收合）", open: async page => { await tab("basic")(page); await page.evaluate(() => { if (document.getElementById("basic-overview-toggle")?.getAttribute("aria-expanded") !== "false") document.getElementById("basic-overview-toggle")?.click(); }); }, root: "#tab-basic", after: async page => page.evaluate(() => { if (document.getElementById("basic-overview-toggle")?.getAttribute("aria-expanded") === "false") document.getElementById("basic-overview-toggle").click(); }) },
    { name: "技能頁", open: tab("skills"), root: "#tab-skills" },
    { name: "裝備頁", open: tab("equipment"), root: "#tab-equipment" },
    { name: "記錄收支", open: async page => {
      await tab("equipment")(page);
      await page.locator(extreme ? "#money-type-expense" : "#money-type-income").click();
    }, root: "#money-transaction-modal", after: page => page.locator("#money-transaction-modal .money-modal-close").click() },
    { name: "動作頁", open: tab("actions"), root: "#tab-actions" },
    { name: "法術頁", open: tab("spells"), root: "#tab-spells", contrast: true },
    { name: "準備法術視窗", open: async page => { await tab("spells")(page); await page.evaluate(() => { void window.Spellbook.openPreparedManager(); }); await page.locator(".app-dialog").last().waitFor(); }, root: lastDialog },
    { name: "角色能力：職業", open: features("creation"), root: "#character-features-modal", contrast: true },
    { name: "角色能力：特性", open: features("class"), root: "#character-features-modal" },
    { name: "角色能力：背景", open: features("background"), root: "#character-features-modal" },
    { name: "角色能力：種族", open: features("race"), root: "#character-features-modal" },
    { name: "角色能力：職業（查看版：武僧）", open: features("creation", { class: "monk" }), root: "#character-features-modal" },
    { name: "角色能力：特性（查看版：武僧）", open: features("class", { class: "monk" }), root: "#character-features-modal" },
    { name: "角色能力：背景（查看版：賢者）", open: features("background", { background: "sage" }), root: "#character-features-modal" },
    { name: "角色能力：種族（查看版：矮人）", open: features("race", { race: "dwarf" }), root: "#character-features-modal" },
    { name: "跑團：總覽", open: panel("overview"), root: "body", contrast: true },
    { name: "跑團：技能", open: panel("skills"), root: "#tabletop-panel-skills" },
    { name: "跑團：行動", open: panel("actions"), root: "#tabletop-panel-actions" },
    { name: "跑團：法術", open: panel("spells"), root: "#tabletop-panel-spells" },
    { name: "跑團：角色資源", open: resources("character"), root: "#tabletop-panel-resources" },
    { name: "跑團：休息", open: resources("rest"), root: "#tabletop-panel-resources" },
    { name: "跑團：攜帶物品", open: resources("inventory"), root: "#tabletop-panel-resources" },
    { name: "選單", open: async page => { await tab("basic")(page); await openMenu(page); }, root: "#utility-menu", after: closeMenu, contrast: true },
    { name: "選單：設定", open: openSettings, root: lastDialog, contrast: true },
    { name: "選單：匯出與分享", open: async page => { await clickMenuEntry(page, "#menu-export-btn"); await page.locator('.app-dialog[data-variant="menu-export"]').waitFor(); }, root: lastDialog, contrast: true },
    { name: "資料查閱視窗", open: page => openReference(page), root: lastDialog },
    { name: "自創房規資料庫總覽", open: async page => { await page.evaluate(() => { void window.UserContent.openLibraryOverview(); }); await page.locator(".app-dialog").last().waitFor(); }, root: lastDialog },
    { name: "自訂子職編輯視窗", open: async page => { await page.evaluate(() => { void window.UserContent.openSubclassEditor(window.UserContent.getState()?.subclasses?.[0]?.id || null); }); await page.locator(".app-dialog").last().waitFor(); }, root: lastDialog }
  ];
  if (extreme) {
    screens.push(
      { name: "兼職視窗", open: async page => { await page.evaluate(() => { void window.MulticlassUI.openAddDialog("monk"); }); await page.locator(".app-dialog").last().waitFor(); }, root: lastDialog },
      { name: "生命骰視窗", open: async page => { await page.evaluate(() => { void window.MulticlassUI.openHitDiceDialog(); }); await page.locator(".app-dialog").last().waitFor(); }, root: lastDialog }
    );
  } else {
    const openPolymorphCard = async page => {
      await panel("overview")(page);
      await page.evaluate(() => {
        if (TabletopMode.isStateActive("spell-polymorph")) return;
        const result = TabletopMode.startState("spell-polymorph", { form: "brown_bear", by: "other" });
        if (!result.ok) throw new Error(result.message);
      });
      await page.locator(".polymorph-card").waitFor();
    };
    screens.push(
      { name: "跑團：變形術精簡卡", open: openPolymorphCard, root: ".polymorph-card" },
      { name: "生物視窗：棕熊", open: async page => {
        await openPolymorphCard(page);
        await page.locator("[data-polymorph-view]").click();
        await page.locator('.app-dialog[data-variant="creature-sheet"]').waitFor();
        assert.equal(await page.locator(".creature-sheet__details").evaluate(details => details.open), true);
      }, root: lastDialog },
      { name: "生物視窗：成年金龍", open: async page => {
        await page.evaluate(() => {
          TabletopMode.endState("spell-polymorph");
          void CreatureDialog.open({ creatureId: "adult_gold_dragon" });
        });
        await page.locator('.app-dialog[data-variant="creature-sheet"]').waitFor();
        assert.equal(await page.locator(".creature-sheet__details").evaluate(details => details.open), false);
      }, root: lastDialog }
    );
  }
  return screens;
}

async function auditScreen(page, screen, label, { contrast = false } = {}) {
  await closeDialogs(page);
  await screen.open(page);
  await settle(page);
  const width = page.viewportSize().width;
  const scrollers = SCROLLERS.filter(entry => !entry.widths || entry.widths.includes(width)).map(entry => entry.selector);
  const problems = await page.evaluate(auditInPage, { rootSelector: screen.root, scrollers, singleLine: SINGLE_LINE, contrast });
  if (screen.after) await screen.after(page);
  await closeDialogs(page);
  return problems.map(problem => ({ ...problem, screen: `${label}${screen.name}` }));
}

const oneLine = text => text.replace(/\n/g, "⏎");

// 查看版與角色版：同一個背景／種族，角色選著時的那一份（有控制項）和看別的時的文字版，文字與高度要相同。
async function compareOriginViews(page, width) {
  const problems = [];
  for (const field of ["background", "race"]) {
    const config = field === "background" ? { output: "#backgroundFeatures", view: "#backgroundViewFeatures" } : { output: "#raceFeatures", view: "#raceViewFeatures" };
    const values = await page.evaluate(field => [...document.getElementById(field).options].filter(option => option.value && !option.disabled && !window.UserContent?.isUserRaceId?.(option.value)
      && !option.value.startsWith("user-")).map(option => option.value), field);
    for (const value of values) {
      // 角色版多一行「＊點按 (A) 或 (B)…」（查看版刻意拿掉）：量的時候先藏起來，量完還原。
      const read = selector => page.evaluate(selector => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const hints = [...element.querySelectorAll(".starting-equipment-hint")];
        hints.forEach(hint => { hint.style.display = "none"; });
        const result = { text: element.innerText.trim(), height: Math.round(element.getBoundingClientRect().height) };
        hints.forEach(hint => { hint.style.display = ""; });
        return result;
      }, selector);
      // 角色版：角色選這一個。
      await page.evaluate(({ field, value }) => {
        const select = document.getElementById(field);
        select.value = value;
        const change = new Event("change", { bubbles: true });
        change.dndCharacterSelectionCommitted = true;
        select.dispatchEvent(change);
      }, { field, value });
      await page.evaluate(field => window.openCharacterFeatures(field), field);
      await page.locator("#character-features-modal").waitFor();
      await settle(page);
      const own = await read(config.output);
      await closeDialogs(page);
      // 查看版：角色選另一個時看這一個。
      const other = values.find(candidate => candidate !== value);
      await page.evaluate(({ field, other, value }) => {
        const select = document.getElementById(field);
        select.value = other;
        const change = new Event("change", { bubbles: true });
        change.dndCharacterSelectionCommitted = true;
        select.dispatchEvent(change);
        window.openCharacterFeatures(field);
        window.setOriginView(field, value);
      }, { field, other, value });
      await page.locator("#character-features-modal").waitFor();
      await settle(page);
      const view = await read(config.view);
      await closeDialogs(page);
      const where = `查看版與角色版（${field === "background" ? "背景" : "種族"}：${value}）`;
      if (!own || !view) { problems.push({ screen: where, kind: "view", selector: config.view, message: "找不到要比對的內容" }); continue; }
      if (own.text !== view.text) {
        const index = [...own.text].findIndex((char, i) => char !== view.text[i]);
        problems.push({ screen: where, kind: "view", selector: config.view,
          message: `文字和角色版不同（第 ${index} 字起：角色版「${oneLine(own.text.slice(index, index + 16))}」、查看版「${oneLine(view.text.slice(index, index + 16))}」）` });
      }
      if (Math.abs(own.height - view.height) > 2) problems.push({ screen: where, kind: "view", selector: config.view, message: `高度和角色版不同：角色版 ${own.height}px，查看版 ${view.height}px` });
    }
  }
  return problems.map(problem => ({ ...problem, width }));
}

async function openSharePage(browser, url, width, sourcePage) {
  const hash = await sourcePage.evaluate(async () => window.encodeStateToHash(window.collectShareState ? window.collectShareState() : window.collectStateObject()));
  const page = await newPage(browser, width);
  await gotoWorkspaceSheet(page, url + hash);
  if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
  await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
  return page;
}

// 已知問題比對：畫面名稱包含 screen（不寫角色時兩個角色都算）、寬度在 widths 裡（沒寫是都算）、同一種問題、選擇器包含 selector。
const matchesKnown = (known, problem) => problem.screen.includes(known.screen) && (!known.widths || known.widths.includes(problem.width))
  && known.kind === problem.kind && problem.selector.includes(known.selector);

// 同一個畫面、寬度、種類超過 3 個時只列前 3 個與數量，避免一個根因洗版。
function printProblems(problems, mark) {
  const groups = new Map();
  for (const problem of problems) {
    const key = `${problem.screen}|${problem.width}|${problem.kind}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(problem);
  }
  for (const group of groups.values()) {
    group.slice(0, 3).forEach(problem => console.log(`${mark} ${problem.screen}｜${problem.width}px｜${problem.selector}｜${problem.message}`));
    if (group.length > 3) console.log(`  …同一個畫面另有 ${group.length - 3} 個同類問題`);
  }
}

// 窄螢幕與寬螢幕共用同一個單欄版面與生命值表單，換頁、展開與旋轉時保留輸入。
async function verifyTabletopVitals(page) {
  const amount = page.locator("#tabletop-life-amount");
  const glance = page.locator("#tabletop-glance");
  const dice = page.locator("#dice-roller-fab");
  const primary = page.locator(".tabletop-primary-tabs");
  const hp = () => page.evaluate(() => TabletopMode.getLifeStatus().currentHp);
  const size = async (width, height) => {
    await page.setViewportSize({ width, height });
    await settle(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `跑團 ${width}px 不橫向溢出`);
    const row = await page.locator("#sheet-tabs-row").boundingBox();
    const tabs = await primary.boundingBox();
    const menu = await page.locator("#utility-menu-toggle").boundingBox();
    const gap = menu.x - tabs.x - tabs.width;
    assert.ok(Math.abs(tabs.x - row.x) < 1 && gap >= 0 && gap < 12
      && Math.abs(menu.x + menu.width - row.x - row.width) < 1, `${width}px 跑團分頁用滿選單左側空間`);
    assert.equal(await page.locator("#sheet-tabs-row #dice-roller-fab").count(), 0);
    assert.equal(await dice.evaluate(el => getComputedStyle(el).position), "fixed");
    if (width > 720) {
      for (const selector of ["body", ".tabs-shell"]) {
        const box = await page.locator(selector).boundingBox();
        assert.equal(box.width, 720, `${width}px 的 ${selector} 維持 720px`);
        assert.equal(box.x, (width - 720) / 2, `${selector} 水平置中`);
      }
    }
  };
  await page.evaluate(() => {
    DiceRoller.setEnabled(true, { announce: false });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
  });
  await size(320, 568);
  await page.locator("#tabletop-tab-overview").press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "utility-menu-toggle");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "tabletop-tab-overview");
  const initial = await hp();
  assert.ok(initial > 3);
  const damage = page.locator("#tabletop-life-form button[value=damage]");
  const first = await damage.boundingBox();
  assert.ok(first.y >= 0 && first.y + first.height <= 568, "手機不用捲動就能記錄傷害");
  const portrait = page.locator("#tabletop-avatar-visibility-toggle");
  await portrait.click();
  await settle(page);
  assert.ok((await damage.boundingBox()).width >= 44, "小手機展開角色圖片仍保留操作寬度");
  await portrait.click();
  await openMenu(page);
  await page.keyboard.press("Escape");
  await page.locator("#tabletop-tab-skills").click();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(page);
  const tabs = await primary.boundingBox();
  const bar = await glance.boundingBox();
  assert.ok(tabs.y >= 0 && tabs.y + tabs.height <= bar.y && bar.y + bar.height < 180, "向下捲動仍可直接操作分頁與戰況");
  await glance.click();
  await amount.fill("3");
  await amount.press("Escape");
  assert.equal(await glance.getAttribute("aria-expanded"), "false");
  assert.equal(await glance.evaluate(el => el === document.activeElement), true);
  await glance.click();
  await amount.focus();
  await size(1080, 720);
  assert.equal(await glance.getAttribute("aria-expanded"), "true");
  assert.equal(await amount.evaluate(el => el === document.activeElement), true, "放寬視窗保留生命值輸入焦點");
  assert.equal(await amount.inputValue(), "3");
  await damage.click();
  assert.equal(await hp(), initial - 3);
  await page.locator("#tabletop-tab-actions").click();
  assert.equal(await glance.getAttribute("aria-expanded"), "false");
  assert.match(await glance.innerText(), /AC \d+/);
  await size(667, 320);
  assert.ok((await glance.innerText()).includes(`HP ${initial - 3}／`));
  await glance.click();
  const popover = await page.locator("#tabletop-vitals").boundingBox();
  assert.ok(popover.y + popover.height <= 320, "橫放時浮窗底部仍在畫面內");
  await clickTabletopUndo(page);
  assert.equal(await hp(), initial);
  await page.locator("#tabletop-tab-overview").click();
  await size(1280, 900);
  const summary = await page.locator(".tabletop-summary").boundingBox();
  const sheet = await page.locator(".tabletop-sheet").boundingBox();
  assert.ok(summary.x === sheet.x && summary.width === sheet.width && summary.y + summary.height <= sheet.y,
    "寬螢幕的角色摘要和跑團內容上下排列");
  assert.equal(await glance.isVisible(), false);
  assert.equal(await page.locator("#tabletop-panel-overview #tabletop-life-amount").isVisible(), true);
  await page.evaluate(() => TabletopMode.setConcentrationSpellId("bless"));
  await page.locator("#tabletop-tab-spells").click();
  await settle(page);
  assert.match(await glance.innerText(), /專注中/);
  assert.equal(await page.locator("#tabletop-concentration-spells").isVisible(), true, "寬螢幕保留法術頁專注提示");
  await page.locator("#tabletop-tab-resources").click();
  assert.equal(await page.locator("#tabletop-resource-panel-character").isVisible(), true);
  for (const width of [320, 1280]) {
    await size(width, 320);
    await page.evaluate(() => window.scrollTo(0, 160));
    await settle(page);
    const nav = await primary.boundingBox();
    const status = await glance.boundingBox();
    const subTabs = await page.locator(".tabletop-resource-tabs").boundingBox();
    assert.ok(status.y >= nav.y + nav.height && status.y < 100, `${width}px 戰況列固定在主分頁下方`);
    assert.ok(Math.abs(status.y + status.height - subTabs.y) < 1, `${width}px 資源分頁固定在戰況列正下方`);
    const padding = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop));
    assert.ok(padding >= subTabs.y + subTabs.height, "鍵盤焦點預留固定列高度");
  }
  await glance.click();
  assert.equal(await page.locator("#tabletop-concentration-overview").isVisible(), true);
  await page.evaluate(() => TabletopMode.stopConcentration());
  await settle(page);
  assert.equal(await page.locator("#tabletop-concentration-overview").isVisible(), false, "資源頁展開中的戰況也會更新專注提示");
  await page.evaluate(() => TabletopMode.setMode("sheet"));
  assert.equal(await primary.isVisible(), false);
  assert.equal(await page.locator("#sheet-tabs-row #dice-roller-fab").count(), 0);
  assert.equal(await dice.evaluate(el => getComputedStyle(el).position), "fixed");
}

async function main() {
  const started = Date.now();
  const server = await startServer();
  const url = `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`;
  const problems = [];
  const errors = [];
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    for (const width of WIDTHS) {
      for (const [label, state, extreme, name, spells] of [["極端角色／", EXTREME, true, EXTREME_NAME, EXTREME_SPELLS], ["一般角色／", CONTROL, false, "艾莉絲", CONTROL_SPELLS]]) {
        const page = await newPage(browser, width);
        page.on("pageerror", error => errors.push(`${width}px ${label}${error.message}`));
        try {
          const loaded = await loadCharacter(page, url, state, { name, extreme, spells });
          if (extreme) assert.equal(loaded.classes.length, 8, `極端角色要有 8 個職業：${JSON.stringify(loaded)}`);
          for (const screen of sheetScreens({ extreme })) {
            const found = await auditScreen(page, screen, label);
            problems.push(...found.map(problem => ({ ...problem, width })));
          }
          if (width === 375 && extreme) {
            const share = await openSharePage(browser, url, width, page);
            try {
              const exit = await share.locator("#exit-share-mode").boundingBox();
              const dice = await share.locator("#dice-roller-fab").boundingBox();
              assert.ok(exit && dice && exit.x >= 0 && exit.x + exit.width <= dice.x, "手機上的離開分享模式連結不被骰子擋住");
              for (const screen of [{ name: "分享頁：數值頁", root: "#tab-basic", open: async p => p.evaluate(() => window.showTab("basic")) },
                { name: "分享頁：法術頁", root: "#tab-spells", open: async p => p.evaluate(() => window.showTab("spells")) }]) {
                problems.push(...(await auditScreen(share, screen, label)).map(problem => ({ ...problem, width })));
              }
            } finally { await share.close(); }
            // 四種外觀的對比：少數畫面。
            for (const theme of ["classic", "warm"]) {
              for (const mode of ["light", "dark"]) {
                await page.evaluate(({ theme, mode }) => { document.documentElement.dataset.uiTheme = theme; document.documentElement.dataset.theme = mode; }, { theme, mode });
                for (const screen of sheetScreens({ extreme }).filter(screen => screen.contrast)) {
                  const found = await auditScreen(page, screen, `${label}${theme}／${mode === "dark" ? "暗" : "亮"}／`, { contrast: true });
                  problems.push(...found.filter(problem => problem.kind === "contrast").map(problem => ({ ...problem, width })));
                }
              }
            }
          }
          if (!extreme) problems.push(...await compareOriginViews(page, width));
          if (!extreme && width === 375) {
            await loadCharacter(page, url, state, { name, extreme, spells });
            await verifyTabletopVitals(page);
          }
        } finally { await page.close(); }
      }
    }
  } finally {
    await browser?.close();
    server.close();
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  const fresh = problems.filter(problem => !KNOWN_ISSUES.some(known => matchesKnown(known, problem)));
  const known = problems.filter(problem => !fresh.includes(problem));
  printProblems(fresh, "✘");
  if (known.length) {
    console.log("已回報、還沒修的已知問題（不判定失敗）：");
    printProblems(known, "  ·");
  }
  KNOWN_ISSUES.filter(entry => !problems.some(problem => matchesKnown(entry, problem)))
    .forEach(entry => console.log(`已知問題這次沒出現，修好了就從 KNOWN_ISSUES 拿掉：${entry.screen}｜${entry.selector}｜${entry.kind}`));
  if (errors.length) console.log(`頁面錯誤：\n${errors.join("\n")}`);
  console.log(`版面檢查：${fresh.length} 個問題${known.length ? `（另有 ${known.length} 個已知問題）` : ""}，${seconds} 秒。`);
  if (!REPORT_ONLY) {
    assert.deepEqual(errors, [], "版面檢查的頁面不能有錯誤");
    assert.equal(fresh.length, 0, `版面檢查找到 ${fresh.length} 個問題（見上方列表）`);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
