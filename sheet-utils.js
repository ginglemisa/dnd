/**
 * 角色卡共用小工具（傳統 script，不使用 defer）。
 *
 * - 自 index.html 原封搬出，於第一段內嵌角色卡 script 之前同步載入，
 *   維持全域函式名稱供 index.html 與其他模組呼叫。
 * - 只放函式、狀態與共用資料宣告，不在頂層執行任何初始化（建置也會在沒有 document 的沙箱執行本檔讀語言清單）。
 */

// 語言清單（全站唯一一份）：標準語言 BASE_LANGUAGE_OPTIONS、稀有語言 RARE_LANGUAGE_OPTIONS，value 是存檔用的語言代號。
// 技能頁「語言 1、2」下拉（index.html 在讀檔前產生）、職業額外語言、給予的語言、快速創角與 PDF 都讀這裡。
// raceOption：種族內容檔 languageOptions 可以開放的稀有語言（例如提夫林的煉獄語），在語言 1、2 下拉裡平時隱藏停用；
// 建置檢查種族的 languageOptions 都在標準語言或有這個標記的稀有語言裡。
const BASE_LANGUAGE_OPTIONS = [
  { value: "common-sign", label: "通用手語" },
  { value: "draconic", label: "龍語" },
  { value: "dwarvish", label: "矮人語" },
  { value: "elvish", label: "精靈語" },
  { value: "giant", label: "巨人語" },
  { value: "gnomish", label: "侏儒語" },
  { value: "goblin", label: "哥布林語" },
  { value: "halfling", label: "半身人語" },
  { value: "orc", label: "獸人語" }
];
const RARE_LANGUAGE_OPTIONS = [
  { value: "abyssal", label: "深淵語" },
  { value: "celestial", label: "天界語" },
  { value: "deep-speech", label: "深潛語" },
  { value: "druidic", label: "德魯伊語" },
  { value: "infernal", label: "煉獄語", raceOption: true },
  { value: "primordial", label: "原初語" },
  { value: "sylvan", label: "木族語" },
  { value: "thieves-cant", label: "盜賊黑話" },
  { value: "undercommon", label: "地底通用語" }
];
function bindEventById(id, eventName, handler) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener(eventName, handler);
}

function findNthIndex(text, needle, nth = 1) {
  if (!text || !needle || nth < 1) return -1;
  let fromIndex = 0;
  let found = -1;
  for (let i = 0; i < nth; i++) {
    found = text.indexOf(needle, fromIndex);
    if (found === -1) return -1;
    fromIndex = found + needle.length;
  }
  return found;
}

function escapeRegExp(text) {
  return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Compare both requested markup and current DOM: restored unknown options and
// other callers' changes must invalidate this local write cache.
const characterHtmlWrites = new WeakMap();
function setCharacterHtml(element, html) {
  const previous = characterHtmlWrites.get(element);
  const current = element.innerHTML;
  if (previous?.html === html && previous.rendered === current) return;
  if (current !== html) element.innerHTML = html;
  characterHtmlWrites.set(element, { html, rendered: element.innerHTML });
}

// 找不到的自創法術（custom-spell-…，內容庫裡沒有這個作品：刪掉了、其他分頁刪了、清除紀錄只刪了內容庫）：
// 能力自選、戲法選擇等法術選單重畫時保留原值，多一個停用的「找不到的自創法術」選項並選著它；不觸發 change，
// 玩家改選別的才換掉（規劃 15.5、16.2a）。回傳有沒有這樣處理（value 不是找不到的自創法術時回傳 false、不動選單）。
const MISSING_CUSTOM_SPELL_PATTERN = /^custom-spell-[A-Za-z0-9_.:-]{1,80}$/;
function isMissingCustomSpellValue(value) {
  return typeof value === "string" && MISSING_CUSTOM_SPELL_PATTERN.test(value) && !window.SpellCatalog?.getSpell?.(value);
}
function keepMissingCustomSpellOption(select, value) {
  if (!select || select.tagName !== "SELECT" || !isMissingCustomSpellValue(value)) return false;
  let option = Array.from(select.options).find(item => item.value === value);
  if (!option) {
    option = new Option(window.SpellCatalog?.getMissingSpellLabel?.(value) || "找不到的自創法術", value);
    select.add(option);
  } else {
    option.textContent = window.SpellCatalog?.getMissingSpellLabel?.(value) || "找不到的自創法術";
  }
  option.disabled = true;
  option.dataset.missingCustomSpell = "true";
  option.dataset.restoredUnknown = "true";
  select.value = value;
  return true;
}

// 下拉選單裡的自創作品（規劃 21.24）：options 是 [{ value, label, user?, disabled? }]，user 為 true 的照原順序收進最後一組
// 原生 <optgroup>（組名 getUserContentGroupLabel(kind)，例如「自創專長」），其他照原順序在前面；選好後欄位只顯示選項文字。
// HTML 版給用字串重畫的選單，appendUserGroupedOptions 給用元素加的選單；clearSelectOptions 連空的 optgroup 一起拿掉。
function userGroupedOptionsHtml(options, kind) {
  const optionHtml = option => `<option value="${escapeHtml(option.value)}"${option.disabled ? " disabled" : ""}>${escapeHtml(option.label)}</option>`;
  const builtIn = options.filter(option => !option.user).map(optionHtml).join("");
  const user = options.filter(option => option.user);
  if (!user.length) return builtIn;
  const label = window.getUserContentGroupLabel?.(kind) || "自創";
  return `${builtIn}<optgroup label="${escapeHtml(label)}" data-user-content-group="${escapeHtml(kind)}">${user.map(optionHtml).join("")}</optgroup>`;
}
function appendUserGroupedOptions(select, options, kind) {
  const create = option => {
    const element = new Option(option.label, option.value);
    if (option.disabled) element.disabled = true;
    return element;
  };
  options.filter(option => !option.user).forEach(option => select.appendChild(create(option)));
  const user = options.filter(option => option.user);
  if (!user.length) return;
  const group = document.createElement("optgroup");
  group.label = window.getUserContentGroupLabel?.(kind) || "自創";
  group.dataset.userContentGroup = kind;
  user.forEach(option => group.appendChild(create(option)));
  select.appendChild(group);
}
// 法術選單的選項（SpellCatalog 的法術物件）：名稱用 getDisplayName，自創法術收進最後一組「自創法術」；isDisabled(spell) 為 true 的停用。
function spellOptionsHtml(spells, isDisabled = () => false) {
  return userGroupedOptionsHtml(spells.map(spell => ({
    value: spell.spellId, label: window.SpellCatalog?.getDisplayName?.(spell.spellId) || spell.nameZh || spell.spellId,
    ...(spell.source === "user" ? { user: true } : {}), ...(isDisabled(spell) ? { disabled: true } : {})
  })), "spell");
}
// 原生選單保留完整文字、焦點與點擊區域。一般角色卡才另外顯示簡稱。
function setSheetSelectCaption(select, caption) {
  const label = select.nextElementSibling;
  if (!label || !select.parentElement.classList.contains("sheet-select-caption")) return;
  const show = !window.SHARE_MODE && caption && caption !== select.selectedOptions[0]?.label;
  select.classList.toggle("has-short-caption", Boolean(show));
  label.hidden = !show;
  label.textContent = show ? caption : "";
}

function clearSelectOptions(select, keep = 0) {
  Array.from(select.options).slice(keep).forEach(option => option.remove());
  select.querySelectorAll("optgroup").forEach(group => { if (!group.children.length) group.remove(); });
}

// ✅ 簡單防 XSS：把純文字安全地放進 innerHTML
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
