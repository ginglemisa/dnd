/**
 * 專長列 UI：選單、自動／自行管理、子選項、資格警示、收合記憶與衍生專長列
 * （傳統 script，不使用 defer）。專長資料讀 feat-content.generated.js（character-rules.js 的 getFeatRules／getFeatText）。
 *
 * - 於 sheet-character.js 之前同步載入，
 *   維持全域函式名稱供角色卡、quick-build.js、tabletop-mode.js 等呼叫。
 * - 魔法學徒子選項與衍生法術在 spell-sources.js。
 * - 只放函式與狀態宣告，不在頂層執行任何初始化。
 */
// 專長選單的選項（專長 ID 與選單文字），依專長選單順序；filter 以專長規則篩選。自創專長帶 user，畫選單時收進最後一組「自創專長」。
function getFeatMenuOptions(filter = () => true) {
  return Object.entries(window.getAllFeatRules?.() || {}).filter(([id, rule]) => filter(rule, id))
    .map(([id, rule]) => ({ value: id, label: window.getFeatText(id).label, ...(rule.source === "user" ? { user: true } : {}) }));
}

// 自動管理的選單在角色未滿 19 級時隱藏傳奇恩惠；已選的值保留並顯示資格警示。
// 兼職預備（A3）：專長看總等級（沒選職業時照等級欄，等級未填時 0）。
function getFeatCharacterLevel() {
  return window.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 }) || 0;
}

// keepValue：目前已選的專長，即使未達等級也照常列出。
function isFeatHiddenFromMenu(featId, keepValue = "") {
  const type = window.getFeatRules?.(featId)?.type;
  return featId !== keepValue && type === "epic" && getFeatCharacterLevel() < window.getFeatTypeMinLevel(type);
}

function getFeatOptionsHtml(keepValue = "") {
  return `<option value="">-- 請選擇 --</option>` +
    userGroupedOptionsHtml(getFeatMenuOptions().filter(opt => !isFeatHiddenFromMenu(opt.value, keepValue)), "feat");
}

function isManualFeatManagementEnabled() {
  return document.getElementById("manual-feat-management")?.checked === true;
}

function createManualFeatGuidance() {
  const guidance = document.createElement("div");
  guidance.className = "manual-feat-guidance";
  const message = document.createElement("p");
  message.textContent = "請至首頁最下方自行管理專長。";
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "前往自行管理";
  button.addEventListener("click", () => {
    button.closest(".app-dialog")?.querySelector(".app-dialog__close")?.click();
    Promise.resolve(window.onboardingTour?.jumpToTarget({
      tab: "basic", selector: "#feat-management-section",
      focusSelector: "#feats-area select:not(:disabled), #feats-area .feat-disclosure-toggle, #feat-add-empty"
    })).catch(error => console.warn("無法前往自行管理專長：", error));
  });
  guidance.append(message, button);
  return guidance;
}

// 自行管理時來源選單照常顯示（停用、保留自動那套的值），旁邊加上前往自行管理的提示。
function syncManualFeatGuidance() {
  const manual = isManualFeatManagementEnabled();
  document.querySelectorAll("[data-feat-choice]").forEach(wrap => {
    const styleClass = ["ranger", "paladin"].find(cls => wrap.dataset.featChoice === `fighting-style-${cls}`);
    wrap.hidden = Boolean(styleClass) && !document.getElementById(`${styleClass}-fighting-style`)?.checked;
    let guidance = wrap.querySelector(":scope > .manual-feat-guidance");
    if (!guidance && manual) {
      guidance = createManualFeatGuidance();
      wrap.appendChild(guidance);
    }
    if (guidance) guidance.hidden = !manual;
  });
  ["background", "race"].forEach(tab => {
    const panel = document.querySelector(`[data-feature-panel="${tab}"]`);
    if (!panel) return;
    let guidance = panel.querySelector(":scope > .manual-feat-guidance");
    if (!guidance) {
      guidance = createManualFeatGuidance();
      panel.appendChild(guidance);
    }
    guidance.hidden = !manual;
  });
}

// 自動與自行管理是兩套各自保存的專長：#feats-area 只放目前模式那一套，另一套留在這裡。
let manualFeatSetDisplayed = false;
// 自行管理那套（不在畫面上時）：collectManagedFeatRows 的格式。
let manualFeatRowEntries = [];
// 自動那套來源列的魔法學徒子選項（不在畫面上時）：控制項 ID → 值。來源列的專長本身以 feat-choice-* 為準。
let automaticFeatMagicValues = {};
// 也包含自訂專長方框裡玩家選的給予與武器精通下拉（-user-pick-<項目>-N、-user-mastery-N），存法相同。
// 給予法術（5b）的玩家選也是同一種下拉：組是 spell<n>（第 n 列選的法術）與 spellAbility（施法屬性），各 1 格。
const DERIVED_FEAT_MAGIC_ID_PATTERN = /^derived-feat-(.+)-(?:magic-initiate-(?:class|cantrip-1|cantrip-2|level-1)|user-pick-(?:saves|languages|resistances|advantage|mode|spell[1-9][0-9]{0,2}|spellAbility)-[1-9][0-9]?|user-mastery-[1-9])$/u;
// 自創職業的來源列暫時消失時，仍保留這個能力所選專長的次選擇；存檔沿用 derived-feat-* 欄位。
const userClassFeatSubchoices = new Map();
const MAGIC_INITIATE_FIELDS = ["class", "cantrip1", "cantrip2", "level1"];
// 自行管理列的分類：專長類別（character-rules.js 的 getFeatTypes），另有只放存檔裡不認得的舊專長名稱的「其他」。
const OTHER_FEAT_CATEGORY = "other";
// 自行管理列換分類或換專長前的選擇（{ categories：分類 → 專長, magic：專長 → 魔法學徒子選項, otherValue：舊專長名稱 }），
// 只在頁面開著時記住，不寫入 autosave、JSON 或分享；載入角色時清空，切換自動／自行管理時跟著列保留。
const manualFeatRowMemory = new WeakMap();
let manualFeatRowMemories = [];

function readMagicInitiateValues(row) {
  return Object.fromEntries(MAGIC_INITIATE_FIELDS.map(field => [field, getMagicInitiateSelect(row, field)?.value || ""]));
}

function getManualFeatCategorySelect(row) {
  return row?.querySelector?.("select[data-feat-category]") || null;
}

function getManualFeatRowMemory(row) {
  if (!manualFeatRowMemory.has(row)) manualFeatRowMemory.set(row, { categories: {}, magic: {}, otherValue: "" });
  return manualFeatRowMemory.get(row);
}

// 存檔列的分類：已選的專長以專長本身的類別為準（不認得的舊名稱為「其他」），未選專長時沿用存檔的分類。
function getManualFeatCategory(value, savedType) {
  if (value) return window.getFeatRules?.(value)?.type || OTHER_FEAT_CATEGORY;
  return window.getFeatTypes?.().includes(savedType) ? savedType : "";
}

function getManualFeatCategoryOptionsHtml(includeOther) {
  const types = (window.getFeatTypes?.() || []).concat(includeOther ? [OTHER_FEAT_CATEGORY] : []);
  return '<option value="">-- 請選擇分類 --</option>'
    + types.map(type => type === OTHER_FEAT_CATEGORY
      ? `<option value="${OTHER_FEAT_CATEGORY}">其他</option>`
      : `<option value="${escapeHtml(type)}">${escapeHtml(window.getFeatTypeLabel(type).short)}</option>`).join("");
}

// 自行管理的專長選單只列該分類的專長，選項不加類別字樣；「其他」只有列上的舊專長名稱（由 restoreFeatSelectValue 加入）。
function getManualFeatOptionsHtml(category) {
  if (!category) return '<option value="">請先選擇分類</option>';
  return '<option value="">-- 請選擇 --</option>' + userGroupedOptionsHtml(Object.entries(window.getAllFeatRules?.() || {})
    .filter(([, rule]) => rule.type === category)
    // 擴充專長在名稱後面標「(擴充)」；自創專長收進最後一組「自創專長」，只寫名稱（分享頁才加「(自創)」）。
    .map(([id, rule]) => ({ value: id, label: window.formatContentSourceName(window.getFeatName(id), rule.source), ...(rule.source === "user" ? { user: true } : {}) })), "feat");
}

function collectFeatRowEntries(rows) {
  return rows.map(row => ({
    source: row.dataset.featSource || "",
    key: row.dataset.sourceKey || "",
    label: row.querySelector(".feat-row-head label")?.dataset.featSourceLabel || row.querySelector(".feat-row-head label")?.textContent || "",
    type: getManualFeatCategorySelect(row)?.value || "",
    value: getFeatSelectFromRow(row)?.value || "",
    magic: readMagicInitiateValues(row),
    ...readUserFeatRowValues(row)
  }));
}

// 自行管理那套的列，不論目前是哪個模式。
function collectManagedFeatRows() {
  if (!manualFeatSetDisplayed) return manualFeatRowEntries.map(entry => ({ ...entry, magic: { ...entry.magic } }));
  return collectFeatRowEntries(Array.from(document.querySelectorAll("#feats-area > .form-row")));
}

// 存檔的列一律成為「專長N」，依原本順序保留選擇與魔法學徒子選項（舊存檔的來源列也一樣）。
function normalizeManagedFeatEntries(entries) {
  return entries.filter(entry => entry && typeof entry === "object").map(entry => {
    const value = entry.value == null ? "" : String(entry.value);
    return {
      source: "", key: "", label: "",
      type: getManualFeatCategory(value, entry.type),
      value,
      magic: Object.fromEntries(MAGIC_INITIATE_FIELDS.map(field => [field, entry.magic?.[field] == null ? "" : String(entry.magic[field])])),
      // 自訂專長方框裡選的值（有選才有）。
      ...(normalizeUserFeatPickValues(entry.userPicks) ? { userPicks: normalizeUserFeatPickValues(entry.userPicks) } : {}),
      ...(Array.isArray(entry.userMasteries) && entry.userMasteries.length
        ? { userMasteries: entry.userMasteries.slice(0, 9).map(name => typeof name === "string" ? name : "") } : {})
    };
  });
}

// 沒有 __managedFeatRows 的舊存檔：feat-N 欄位組成的列。
function getFlatFeatRowEntries(data) {
  const indices = new Set(Object.keys(data).flatMap(key => /^feat-(\d+)(?:-|$)/u.exec(key)?.slice(1).map(Number) || []));
  const count = Number.parseInt(data["feats-area-count"], 10) || 0;
  for (let index = 0; index < count; index += 1) indices.add(index);
  return Array.from(indices).sort((a, b) => a - b).map(index => ({
    value: data[`feat-${index}`],
    magic: { class: data[`feat-${index}-magic-initiate-class`], cantrip1: data[`feat-${index}-magic-initiate-cantrip-1`],
      cantrip2: data[`feat-${index}-magic-initiate-cantrip-2`], level1: data[`feat-${index}-magic-initiate-level-1`] }
  }));
}

function getUserClassFeatSubchoiceKey(id) {
  const key = DERIVED_FEAT_MAGIC_ID_PATTERN.exec(id)?.[1];
  return key?.startsWith("user-cl-") && USER_FEAT_CONTROL_ID_PATTERN.test(id) ? key : "";
}

function resetUserClassFeatSubchoices() {
  userClassFeatSubchoices.clear();
  document.querySelectorAll("#feats-area > [data-user-class-feat]").forEach(row => row.remove());
}

function isUserClassFeatSubchoiceShared(id) {
  if (!getUserClassFeatSubchoiceKey(id)) return null;
  const control = document.getElementById(id);
  const row = control?.closest("#feats-area > [data-user-class-feat]");
  return Boolean(row && isUserFeatSelectShown(control) && !isUserFeatValueStale(control)
    && getFeatUsageEntries().some(entry => entry.row === row && entry.usable));
}

function getUserClassFeatSubchoices(key) {
  const featId = window.UserContent?.getClassFeatSelection?.(key) || "";
  const saved = userClassFeatSubchoices.get(key);
  if (saved && saved.featId !== featId) userClassFeatSubchoices.delete(key);
  return userClassFeatSubchoices.get(key);
}

function rememberUserClassFeatSubchoices(row) {
  const key = row.dataset.sourceKey;
  const saved = getUserClassFeatSubchoices(key);
  const featId = getUserFeatControls(row)?.dataset.featId;
  if (!featId || featId !== window.UserContent?.getClassFeatSelection?.(key)) return saved;
  const values = saved?.values || {};
  row.querySelectorAll("select[data-user-feat-field]").forEach(select => {
    if (select.value) values[select.id] = select.value;
    else delete values[select.id];
  });
  const choice = { featId, values };
  userClassFeatSubchoices.set(key, choice);
  return choice;
}

// 自動那套來源列的魔法學徒子選項；sources 省略時為全部來源。
function collectDerivedFeatMagicValues(sources = null) {
  if (manualFeatSetDisplayed) {
    const raceKeys = new Set(getRaceFeatChoiceTraits().map(trait => trait.feat.key));
    const sourceOf = key => key === "background" ? "background" : raceKeys.has(key) ? "race" : /^lessons-\d+$/u.test(key) ? "invocation" : "class";
    return Object.fromEntries(Object.entries(automaticFeatMagicValues)
      .filter(([id]) => !sources || sources.includes(sourceOf(DERIVED_FEAT_MAGIC_ID_PATTERN.exec(id)[1]))));
  }
  return Object.fromEntries(Array.from(document.querySelectorAll("#feats-area > [data-feat-source] :is([data-magic-initiate-field], [data-user-feat-field])"))
    .filter(select => select.id && !getUserClassFeatSubchoiceKey(select.id) && (!sources || (sources.includes(select.closest("[data-feat-source]").dataset.featSource)
      && select.closest("[data-feat-source]").dataset.featMulticlass !== "true")))
    .map(select => [select.id, select.value]));
}

// 還原自動那套來源列的魔法學徒子選項（先職業再法術）；自行管理時存回自動那套，切回自動時再套用。
// 找不到的自創法術（作品不在內容庫）保留原值、顯示舊資料選項（keepMissingCustomSpellOption，sheet-utils.js）。
function restoreDerivedFeatMagicValues(values, setValue = (control, value) => { if (!keepMissingCustomSpellOption(control, value)) control.value = value; return true; }) {
  const entries = Object.entries(values || {}).filter(([id, value]) => {
    if (!DERIVED_FEAT_MAGIC_ID_PATTERN.test(id) || typeof value !== "string") return false;
    const key = getUserClassFeatSubchoiceKey(id);
    if (!key) return true;
    const featId = values.__userContentPicks?.[key]?.feat?.[0];
    return featId && featId === window.UserContent?.getClassFeatSelection?.(key);
  })
    .sort(([a], [b]) => Number(!a.endsWith("-class")) - Number(!b.endsWith("-class")));
  const loadedSubchoices = new Map();
  entries.forEach(([id, value]) => {
    const key = value && getUserClassFeatSubchoiceKey(id);
    if (!key) return;
    const saved = loadedSubchoices.get(key) || { featId: values.__userContentPicks[key].feat[0], values: {} };
    saved.values[id] = value;
    loadedSubchoices.set(key, saved);
  });
  if (manualFeatSetDisplayed) {
    entries.forEach(([id, value]) => { if (!getUserClassFeatSubchoiceKey(id)) automaticFeatMagicValues[id] = value; });
  } else {
    applyDerivedFeatMagicEntries(entries, setValue);
  }
  loadedSubchoices.forEach((saved, key) => userClassFeatSubchoices.set(key, saved));
}

function applyDerivedFeatMagicEntries(entries, setValue) {
  // 自訂專長方框裡的下拉：存檔裡的格數比目前「選 N 項」多（改少之前存的、還有值的）時先補上那幾格，值才套得進去、不會被下一次存檔丟掉。
  const slots = new Map();
  entries.forEach(([id, value]) => {
    const match = USER_FEAT_CONTROL_ID_PATTERN.exec(id);
    if (!match || !value || document.getElementById(id)) return;
    const row = document.getElementById(match[1])?.closest("#feats-area > .form-row");
    if (!row) return;
    const need = slots.get(row) || {};
    const key = match[2] || match[3];
    need[key] = Math.max(need[key] || 0, Number(match[4]));
    slots.set(row, need);
  });
  slots.forEach((need, row) => syncUserFeatControls(row, need));
  entries.forEach(([id, value]) => {
    const control = document.getElementById(id);
    if (!control) return;
    // 自訂專長列旁的下拉：值不在清單上時保留並標示。
    if (control.dataset.userFeatField) {
      restoreUserFeatControlValue(control, value);
      control.dispatchEvent(new Event("change"));
    } else if (setValue(control, value)) control.dispatchEvent(new Event("change"));
  });
}

// 存檔用：自行管理時只留仍有來源的自動次選擇；自創職業格即使暫時不能使用，仍保存該能力原先選的專長及其次選擇。
function getStoredAutomaticFeatMagicValues() {
  document.querySelectorAll("#feats-area > [data-user-class-feat]").forEach(rememberUserClassFeatSubchoices);
  const values = {};
  if (manualFeatSetDisplayed) {
    const keys = new Set(getDerivedFeatSpecs().map(spec => spec.key));
    Object.entries(automaticFeatMagicValues).forEach(([id, value]) => {
      if (keys.has(DERIVED_FEAT_MAGIC_ID_PATTERN.exec(id)[1])) values[id] = value;
    });
  }
  for (const key of userClassFeatSubchoices.keys()) Object.assign(values, getUserClassFeatSubchoices(key)?.values);
  return values;
}

function restoreFeatSelectValue(select, value) {
  if (!select) return;
  const savedValue = value == null ? "" : String(value);
  // 找不到的自創法術：停用的「找不到的自創法術」選項（sheet-utils.js）。
  if (keepMissingCustomSpellOption(select, savedValue)) return;
  if (savedValue && !Array.from(select.options).some(option => option.value === savedValue)) {
    const option = new Option(`${savedValue}（舊資料）`, savedValue);
    option.dataset.restoredUnknown = "true";
    select.add(option);
  }
  select.value = savedValue;
}

function normalizeLegacyFeatState(data) {
  if (Number(data.__spellManagement?.version) >= 2) return data;
  const hasValue = value => value !== undefined && value !== null && value !== "";
  const result = { ...data };
  if (Array.isArray(data.__managedFeatRows)) {
    result.__managedFeatRows = data.__managedFeatRows.filter(entry => !entry || typeof entry !== "object"
      || hasValue(entry.source) || hasValue(entry.key) || hasValue(entry.value)
      || Object.values(entry.magic || {}).some(hasValue)
      || Object.entries(entry).some(([key, value]) => !["source", "key", "value", "label", "magic"].includes(key) && hasValue(value)));
    result["feats-area-count"] = result.__managedFeatRows.filter(entry => !entry?.source).length;
    return result;
  }
  if (!Object.hasOwn(data, "feats-area-count")) return data;
  const indices = new Set(Object.keys(data).flatMap(key => /^feat-(\d+)(?:-|$)/u.exec(key)?.slice(1).map(Number) || []));
  const count = Number.parseInt(data["feats-area-count"], 10) || 0;
  for (let index = 0; index < count; index += 1) indices.add(index);
  const rows = Array.from(indices).sort((a, b) => a - b).map(index => {
    const pattern = new RegExp(`^feat-${index}(?:-|$)`, "u");
    return Object.entries(data).filter(([key]) => pattern.test(key));
  }).filter(fields => fields.some(([, value]) => hasValue(value)));
  Object.keys(result).filter(key => /^feat-\d+(?:-|$)/u.test(key)).forEach(key => { delete result[key]; });
  rows.forEach((fields, index) => fields.forEach(([key, value]) => { result[key.replace(/^feat-\d+/u, `feat-${index}`)] = value; }));
  result["feats-area-count"] = rows.length;
  return result;
}

// memories：各列的暫時記憶（切換自動／自行管理時保留），依列順序；載入存檔時為空。
function restoreManagedFeatRows(entries, memories = []) {
  document.getElementById("feats-area").replaceChildren();
  normalizeManagedFeatEntries(entries).forEach((entry, index) => {
    const row = createSingleFeatRow();
    const memory = memories[index] || getManualFeatRowMemory(row);
    if (entry.type === OTHER_FEAT_CATEGORY && !memory.otherValue) memory.otherValue = entry.value;
    manualFeatRowMemory.set(row, memory);
    const category = getManualFeatCategorySelect(row);
    category.innerHTML = getManualFeatCategoryOptionsHtml(Boolean(memory.otherValue));
    category.value = entry.type;
    category.dataset.previousCategory = category.value;
    const select = getFeatSelectFromRow(row);
    setCharacterHtml(select, getManualFeatOptionsHtml(category.value));
    restoreFeatSelectValue(select, entry.value);
    select.dataset.previousValue = select.value;
    updateMagicInitiateControlsForRow(row, { sync: false });
    MAGIC_INITIATE_FIELDS.forEach(field => {
      const control = getMagicInitiateSelect(row, field);
      restoreFeatSelectValue(control, entry.magic[field]);
      if (field === "class") updateMagicInitiateSpellOptions(row);
    });
    applyUserFeatRowValues(row, entry);
  });
  window.UserContent?.invalidateGrants?.();
  refreshFeatRows();
}

// 自行管理列換了專長（含換分類帶出的專長）：先記住原專長的魔法學徒子選項，再帶回新專長先前的子選項。
function applyManualFeatSelection(row, previousValue) {
  const select = getFeatSelectFromRow(row);
  const memory = getManualFeatRowMemory(row);
  if (previousValue) {
    memory.magic[previousValue] = readMagicInitiateValues(row);
    memory.user ||= {};
    memory.user[previousValue] = readUserFeatRowValues(row);
  }
  const magic = (select.value && memory.magic[select.value]) || {};
  applyUserFeatRowValues(row, (select.value && memory.user?.[select.value]) || {});
  window.UserContent?.invalidateGrants?.();
  updateFeatDesc(select.id, row.querySelector(":scope > .output").id);
  updateMagicInitiateControlsForRow(row, { sync: false });
  MAGIC_INITIATE_FIELDS.forEach(field => {
    const control = getMagicInitiateSelect(row, field);
    if (control) control.value = Array.from(control.options).some(option => option.value === magic[field]) ? magic[field] : "";
    if (field === "class") updateMagicInitiateSpellOptions(row);
  });
  updateMagicInitiateControlsForRow(row);
  if (typeof updateACDisplay === "function") updateACDisplay();
  if (typeof populateHandAttacks === "function") populateHandAttacks();
  syncInitiativeAfterFeatSelectionChange(select, previousValue);
  refreshFeatDerivedEffects();
  scheduleSaveAllFields();
}

// 自行管理列換分類：記住原分類選的專長，帶回新分類先前選的專長（「其他」為舊專長名稱）。
function applyManualFeatCategory(row) {
  const category = getManualFeatCategorySelect(row);
  const select = getFeatSelectFromRow(row);
  const memory = getManualFeatRowMemory(row);
  const previousValue = select.dataset.previousValue || "";
  if (category.dataset.previousCategory) memory.categories[category.dataset.previousCategory] = select.value;
  category.dataset.previousCategory = category.value;
  const next = category.value === OTHER_FEAT_CATEGORY ? memory.otherValue : memory.categories[category.value] || "";
  setCharacterHtml(select, getManualFeatOptionsHtml(category.value));
  if (category.value === OTHER_FEAT_CATEGORY) restoreFeatSelectValue(select, next);
  else select.value = Array.from(select.options).some(option => option.value === next) ? next : "";
  select.disabled = !category.value;
  applyManualFeatSelection(row, previousValue);
}

// 切換模式只換掉畫面上那一套，不轉換、不合併；離開的那套留在記憶中，也照常存檔。
function updateFeatManagementMode() {
  const manual = isManualFeatManagementEnabled();
  if (manual !== manualFeatSetDisplayed) {
    const area = document.getElementById("feats-area");
    if (manual) {
      area.querySelectorAll(":scope > [data-user-class-feat]").forEach(rememberUserClassFeatSubchoices);
      automaticFeatMagicValues = collectDerivedFeatMagicValues();
      manualFeatSetDisplayed = true;
      restoreManagedFeatRows(manualFeatRowEntries, manualFeatRowMemories);
    } else {
      manualFeatRowMemories = getManualFeatRows().map(row => manualFeatRowMemory.get(row) || null);
      manualFeatRowEntries = collectManagedFeatRows();
      manualFeatSetDisplayed = false;
      area.replaceChildren();
      syncDerivedFeatRows();
      restoreDerivedFeatMagicValues(automaticFeatMagicValues);
    }
  }
  syncDerivedFeatRows();
  scheduleStructuralSaveAllFields();
}

// 載入完整存檔前回到自動那套並清空兩套的記憶；自動那套還原後再由 restoreFeatManagementState 決定模式。
function resetFeatManagementState() {
  document.getElementById("manual-feat-management").checked = false;
  manualFeatSetDisplayed = false;
  manualFeatRowEntries = [];
  manualFeatRowMemories = [];
  automaticFeatMagicValues = {};
  document.getElementById("feats-area").replaceChildren();
}

// 自動那套已依 feat-choice-*／derived-feat-* 還原在畫面上時呼叫。
// 沒有 __managedFeatRows 的舊存檔：手動模式，或自動模式卻有選了值的「專長N」殘留列時，
// 自行管理那套為原本畫面上的來源列加上這些列（依原本順序），並切成自行管理，讓數值維持不變。
function restoreFeatManagementState(data, requestedManual) {
  let entries = Array.isArray(data.__managedFeatRows) ? data.__managedFeatRows : [];
  let manual = requestedManual;
  if (!Array.isArray(data.__managedFeatRows)) {
    const flatRows = getFlatFeatRowEntries(data).filter(entry => requestedManual || (entry.value != null && entry.value !== ""));
    if (requestedManual || flatRows.length) {
      entries = [...collectFeatRowEntries(Array.from(document.querySelectorAll("#feats-area > [data-feat-source]"))), ...flatRows];
      manual = true;
    }
  }
  manualFeatRowEntries = normalizeManagedFeatEntries(entries);
  document.getElementById("manual-feat-management").checked = manual;
  updateFeatManagementMode();
}

function getClassFeatGrantLevels(cls) {
  return (window.getClassFeatureRules?.(cls) || []).filter(feature => feature.feat === "level").map(feature => feature.level);
}

// 兼職加入的職業的專長格下拉收在這裡（index.html 的 #multiclass-feat-choices，hidden）：特性頁的兼職職業只有文字（C3），
// 玩家在數值頁專長列的那一列選；下拉照常是頂層 ID（feat-choice-<職業>-…，不和起始職業撞），三條存檔路靠掃描。
const MULTICLASS_FEAT_CHOICE_HOLDER_ID = "multiclass-feat-choices";

// 專長選單接在給予專長的能力段落內：屬性值提升（feat: level）、戰鬥風格（feat: style，或勾選後給予專長的選項）。
// 只在給這一格的職業（spec.classId）的能力與它的「特性」容器裡找（兼職 C3-a：兩個職業同一級都有屬性值提升時各接各的）。
// 兼職加入的職業的屬性值提升／傳奇恩惠（feat-choice-<職業>-level-N）一律放收納處（C5，頂層 ID 存檔）；
// 戰鬥風格（feat-choice-fighting-style-<職業>）放在 C3-a 的兼職容器（#classFeatures-<職業>，值存那一筆 options）。
// 自創主職的專長格也放收納處，控制項只鏡像 __userContentPicks 依永久能力 ID 保存的選擇。
function isMulticlassHolderFeatChoice(spec) {
  return spec.userClassFeat || (spec.multiclass === true && spec.type === "level");
}

function getClassFeatChoiceSection(spec) {
  if (isMulticlassHolderFeatChoice(spec)) return document.getElementById(MULTICLASS_FEAT_CHOICE_HOLDER_ID);
  const feature = (window.getClassFeatureRules?.(spec.classId) || [])
    .find(item => item.level === spec.level && (spec.type === "level"
      ? item.feat === "level"
      : item.feat === "style" || (item.options || []).some(option => option.featChoice)));
  const container = typeof getClassFeatureContainer === "function" ? getClassFeatureContainer(spec.classId) : document.getElementById("classFeatures");
  return feature && container ? container.querySelector(`section[data-feature-id="${CSS.escape(feature.id)}"]`) : null;
}

function getFeatChoiceSpecs() {
  const specs = [];
  // 種族特質給予的起源專長（種族內容檔的 feat，例如人類的靈活人才）。
  getRaceFeatChoiceTraits(document.getElementById("race")?.value || "").forEach(trait => {
    specs.push({ key: trait.feat.key, source: "race", label: trait.feat.label, traitName: trait.name, type: "origin", active: true });
  });
  // 職業給的專長格：每個職業看自己的職業等級（等級未填時 0 級）；起始職業在前，兼職照加入順序（C5）。
  const entries = window.getCharacterClassEntries?.(null, { blank: 0 }) || [];
  entries.forEach(({ classId: cls, level }, index) => appendClassFeatChoiceSpecs(specs, cls, level, { multiclass: index > 0, named: entries.length > 1 }));
  return specs;
}

// classId：給這一格的職業（專長選單接在那個職業的「特性」頁，提醒的職業名前綴也看它；兼職 C3-a）。
// options.multiclass：兼職加入的職業（屬性值提升的下拉放收納處，C5）；options.named：兩個以上職業，專長列標題加職業名（S1：「４級專長（法師）」）。
function appendClassFeatChoiceSpecs(specs, cls, level, { multiclass = false, named = false } = {}) {
  const rules = window.getClassRules?.(cls);
  const className = named ? rules?.name || "" : "";
  const base = { source: "class", classId: cls, ...(multiclass ? { multiclass: true } : {}), ...(className ? { className } : {}) };
  if (rules?.source === "user") {
    window.UserContent.getClassFeatSlots(cls, level).forEach(slot => {
      specs.push({ ...base, ...slot, active: true, userClassFeat: true });
    });
    return;
  }
  if (cls === "fighter" && level >= 1) {
    specs.push({ ...base, key: "fighting-style-fighter", label: "戰鬥風格", type: "style", level: 1, active: true });
    if (window.hasClassFeature?.("fighter", "fighter-additional-fighting-style", level)) specs.push({ ...base, key: "fighting-style-fighter-2", label: "戰鬥風格2", headingLabel: "額外戰鬥風格", type: "style", level: 7, active: true });
  }
  if (["paladin", "ranger"].includes(cls) && level >= 2) {
    // 起始職業讀頁面上的勾選框，兼職的職業讀那一筆 options（isCharacterClassOptionChecked，C3-a）。
    specs.push({ ...base, key: `fighting-style-${cls}`, label: "戰鬥風格", type: "style", level: 2, active: window.isCharacterClassOptionChecked?.(`${cls}-fighting-style`) === true });
  }
  // 屬性值提升等給予專長的等級：職業內容檔中標記 feat: level 的能力。
  getClassFeatGrantLevels(cls).filter(grantLevel => level >= grantLevel).forEach(grantLevel => {
    specs.push({ ...base, key: `${cls}-level-${grantLevel}`, label: `等級 ${grantLevel} 專長`, type: "level", level: grantLevel, active: true });
  });
  if (cls === "warlock" && level >= 2) {
    // 只算生效的勾選（先決條件不符的保留但不給專長格；class-features-ui.js 的 isEffectiveInvocationInput）。
    Array.from(document.querySelectorAll('#eldritch-invocations-output input[data-invocation-id="warlock-lessons-of-the-first-ones"]:checked'))
      .filter(input => typeof isEffectiveInvocationInput === "function" ? isEffectiveInvocationInput(input) : !input.disabled).forEach(input => {
        specs.push({ key: `lessons-${input.dataset.invocationSlot}`, source: "invocation", label: `遠古者的教誨 ${input.dataset.invocationSlot}：起源專長`, type: "origin", active: true, checkboxId: input.id });
      });
  }
}

function getFeatChoiceId(key) { return `feat-choice-${key}`; }

// 角色有「戰鬥風格」：目前生效的職業能力裡有戰鬥風格的專長選擇——能力本身是 feat: style（含自創主職），
// 或勾選中、帶 featChoice 的選項（聖騎士、遊俠的戰鬥風格）。照內容檔判斷，不依職業 ID；等級未填當 1 級（同職業熟練）。
function hasFightingStyleFeature() {
  // 選項勾選：起始職業讀頁面、兼職的職業讀那一筆 options（isCharacterClassOptionChecked，C3-a）。
  const isChecked = id => typeof window.isCharacterClassOptionChecked === "function"
    ? window.isCharacterClassOptionChecked(id) : document.getElementById(id)?.checked === true;
  return (window.getCharacterClassEntries?.() || []).some(({ classId, level }) =>
    window.UserContent?.isUserClassId(classId) ? window.UserContent.getClassFeatSlots(classId, level).some(slot => featChoiceAllowsType(slot, "style"))
    : (window.getClassFeatureRules?.(classId) || []).some(feature => level >= feature.level && (feature.feat === "style"
      || (feature.options || []).some(option => option.featChoice && isChecked(option.id)))));
}

// 屬性值提升與傳奇恩惠可改選符合條件的內建戰鬥風格。自創戰鬥風格仍使用指定類別的專長格。
function featChoiceAllowsType(spec, type, source) {
  if (spec.type === "level") return type !== "style" || source !== "user";
  return Array.isArray(spec.type) ? spec.type.includes(type) : spec.type === type;
}

function getFeatChoiceOptions(spec, keepValue = "") {
  const includeStyles = spec.type !== "level" || hasFightingStyleFeature();
  return getFeatMenuOptions((rule, id) => featChoiceAllowsType(spec, rule.type, rule.source)
    && (includeStyles || rule.type !== "style" || id === keepValue));
}

// 重列來源專長選單（第一個空白選項之外）；keepValue（目前或即將還原的選擇）即使未達等級或失去戰鬥風格特性也列出。選項沒變時不動 DOM。
// 還原存檔或記憶的選擇前先呼叫，讓等級調降前選的傳奇恩惠能選回來；spec 省略時依選單 ID 找。
function syncFeatChoiceSelectOptions(select, keepValue = select?.value || "", spec = null) {
  spec ||= getFeatChoiceSpecs().find(candidate => getFeatChoiceId(candidate.key) === select?.id);
  if (!select || !spec) return;
  const value = select.value;
  const desired = getFeatChoiceOptions(spec, keepValue).filter(option => !isFeatHiddenFromMenu(option.value, keepValue));
  // 公開版暫缺私人專長時也要保留來源欄位，讓角色回到有該內容的版本後能還原。
  const missing = keepValue && !window.getFeatRules?.(keepValue);
  if (keepValue && (missing || spec.userClassFeat) && !desired.some(option => option.value === keepValue)) {
    const rule = window.getFeatRules?.(keepValue);
    const label = rule ? `${window.getFeatName(keepValue)}（類別不符）` : "找不到原先選擇的專長";
    const user = rule?.source === "user";
    const firstUser = desired.findIndex(option => option.user);
    desired.splice(!user && firstUser >= 0 ? firstUser : desired.length, 0, { value: keepValue, label, user, disabled: true });
  }
  const current = Array.from(select.options).slice(1);
  if (current.length === desired.length && current.every((option, index) =>
    option.value === desired[index].value && option.disabled === Boolean(desired[index].disabled)
    && (!spec.userClassFeat || option.textContent === desired[index].label))) return;
  clearSelectOptions(select, 1);
  appendUserGroupedOptions(select, desired, "feat");
  select.value = value;
}

function appendFeatChoice(container, spec, previousValue = "") {
  if (!container) return;
  const wrap = document.createElement("div");
  wrap.className = "form-row";
  wrap.dataset.featChoice = spec.key;
  const label = document.createElement("label");
  label.htmlFor = getFeatChoiceId(spec.key);
  label.textContent = spec.label;
  const select = document.createElement("select");
  select.id = label.htmlFor;
  select.setAttribute("data-character-field", "");
  if (spec.userClassFeat) select.dataset.stateTransient = "true";
  select.innerHTML = '<option value="">-- 請選擇專長 --</option>';
  syncFeatChoiceSelectOptions(select, previousValue, spec);
  select.value = previousValue;
  select.addEventListener("change", () => {
    const hadAlertFeat = hasSelectedFeat(ALERT_FEAT_NAME);
    if (spec.userClassFeat && window.UserContent?.setClassFeatSelection?.(spec.key, select.value) !== true) {
      syncDerivedFeatRows();
      return;
    }
    syncDerivedFeatRows();
    if (!autosaveSuspended) syncInitiativeForAlertFeatPresenceChange(hadAlertFeat, hasSelectedFeat(ALERT_FEAT_NAME));
    scheduleSaveAllFields();
  });
  const field = document.createElement("div");
  field.className = "feat-choice-control";
  const view = document.createElement("button");
  view.type = "button";
  view.className = "feat-choice-view";
  view.textContent = "查看";
  view.addEventListener("click", () => showFeatChoiceDetail(select, view));
  field.append(select, view);
  if (spec.type === "level" || spec.source === "race") {
    select.setAttribute("aria-label", spec.label);
    if (spec.source === "race") select.options[0].textContent = "起源專長";
    wrap.append(field);
  } else {
    wrap.append(label, field);
  }
  const afterChoice = container.querySelector(":scope > [data-after-feat-choice]");
  if (afterChoice) afterChoice.before(wrap);
  else container.append(wrap);
}

// 某個職業的屬性值提升／傳奇恩惠專長格（feat: level）目前選了什麼（兼職的移除、換職業確認列出會清掉的專長，multiclass-ui.js）：
// [{ label（專長列的標題）, name（專長名稱） }]。戰鬥風格不列：兼職的戰鬥風格在職業選項裡，由 C3-a 的「職業選項」句說明。
function getClassFeatChoiceSelections(classId) {
  return getDerivedFeatSpecs().filter(spec => spec.source === "class" && spec.type === "level" && spec.classId === classId && spec.value)
    .map(spec => ({ label: spec.label, name: window.getFeatName?.(spec.value) || spec.value }));
}

// 收納處不會跟著特性頁重畫：拿掉已經沒有的格子、留著的保留原值、只補缺的。
function syncMulticlassFeatChoiceHolder(specs) {
  const holder = document.getElementById(MULTICLASS_FEAT_CHOICE_HOLDER_ID);
  if (!holder) return;
  const wanted = specs.filter(isMulticlassHolderFeatChoice);
  const keys = new Set(wanted.map(spec => spec.key));
  holder.querySelectorAll(":scope > [data-feat-choice]").forEach(wrap => { if (!keys.has(wrap.dataset.featChoice)) wrap.remove(); });
  wanted.forEach(spec => { if (!document.getElementById(getFeatChoiceId(spec.key))) appendFeatChoice(holder, spec); });
}

// classId：只補這個職業的專長選單（它的容器剛重畫；省略時補全部）；include：再篩一次（兼職的容器不放屬性值提升的格子，C5）。
// 收納處（兼職職業的屬性值提升）每次都整理一次，不受 classId／include 影響。
function renderClassFeatChoices(classId, include = () => true) {
  const specs = getFeatChoiceSpecs().filter(spec => spec.source === "class");
  syncMulticlassFeatChoiceHolder(specs);
  specs.filter(spec => !isMulticlassHolderFeatChoice(spec) && (!classId || spec.classId === classId) && include(spec))
    .forEach(spec => appendFeatChoice(getClassFeatChoiceSection(spec), spec));
}

// 給予起源專長的種族特質；省略 race 時為全部種族。
function getRaceFeatChoiceTraits(race = null) {
  const rules = race === null ? Object.values(window.getAllRaceRules?.() || {}) : [window.getRaceRules?.(race)].filter(Boolean);
  return rules.flatMap(rule => [...rule.traits.filter(trait => trait.feat),
    ...(rule.originFeat ? [{ name: "種族起源專長", feat: rule.originFeat, customRace: true }] : [])]);
}

// 種族專長選單放在種族選項列的「<專長 key>-row」（例如 human-origin-row）；previousValue 為重繪前的選擇。
function renderRaceFeatChoice(previousValues = new Map()) {
  document.getElementById("user-race-origin-row")?.replaceChildren();
  getRaceFeatChoiceTraits().filter(trait => !trait.customRace).forEach(trait => document.getElementById(`${trait.feat.key}-row`)?.replaceChildren());
  getFeatChoiceSpecs().filter(spec => spec.source === "race").forEach(spec => {
    const container = document.getElementById(`${spec.key}-row`) || document.getElementById("user-race-origin-row");
    if (container) appendFeatChoice(container, spec, previousValues.get(spec.key) || "");
  });
}

function renderInvocationFeatChoices(previousValues = new Map()) {
  getFeatChoiceSpecs().filter(spec => spec.source === "invocation").forEach(spec => {
    const card = document.getElementById(spec.checkboxId)?.closest(".feature-choice-card");
    appendFeatChoice(card, spec, previousValues.get(getFeatChoiceId(spec.key)) || "");
  });
}

// 具施法能力的先決條件（內建專長的 spellcasting 與自訂專長的施法條件共用；規劃稿決定 23）：職業或子職會施法（classEntries），
// 魔法學徒不論是背景的起源專長、專長選擇格（種族、職業給的）還是手動專長列都算。這裡不能用 hasSelectedFeat()（它要先判斷每一格的先決條件，會繞回來）。
function meetsSpellcastingPrerequisite() {
  return hasSpellcastingCapabilityForSelections({
    classEntries: getCharacterClassEntries(),
    background: document.getElementById("background")?.value || "",
    race: document.getElementById("race")?.value || "",
    hasMagicInitiate: getDerivedBackgroundFeatSpec()?.value === MAGIC_INITIATE_FEAT_NAME
      || getFeatChoiceSpecs().some(peer => peer.active && document.getElementById(getFeatChoiceId(peer.key))?.value === MAGIC_INITIATE_FEAT_NAME)
      || getManualFeatRows().some(row => isMagicInitiateFeatSelectedInRow(row)),
    hasGrantedSpells: window.UserContent?.hasActiveGrantedSpellSource?.() === true
  });
}

// 專長門檻看屬性欄的原值（不含魔法物品的有效值）。
const meetsAbilityPrerequisite = abilities => abilities.some(id => Number(document.getElementById(id)?.value || 0) >= 13);

// 自訂專長的一個先決條件（user-content.js 的 prerequisite.conditions）；不認得的條件（之後的版本新增的）當成不符合。
// 已有某專長：context.feats() 是排在這一格前面、已可用的專長（可重複的有一次就算）；
// 軍用武器熟練：context.weaponCategories() 含 martial（全部軍用武器；盜賊、武僧那種只熟練部分的不算）。
function meetsUserFeatCondition(condition, context) {
  if (condition.kind === "ability") return meetsAbilityPrerequisite(condition.abilities || []);
  if (condition.kind === "armor") return context.armorTraining().has(ARMOR_TRAINING_LABELS[condition.armor]);
  if (condition.kind === "fightingStyle") return hasFightingStyleFeature();
  if (condition.kind === "spellcasting") return meetsSpellcastingPrerequisite();
  if (condition.kind === "feat") return context.feats().has(condition.feat);
  if (condition.kind === "martialWeapons") return context.weaponCategories().has("martial");
  return false;
}

// 省略的部分讀角色卡目前的護甲訓練與武器熟練，「已有某專長」當成沒有。
function normalizeFeatEligibilityContext(context) {
  return {
    armorTraining: () => context?.armorTraining?.() || getArmorTrainingProficiencies(),
    feats: () => context?.feats?.() || new Set(),
    weaponCategories: () => context?.weaponCategories?.() || getWeaponCategoryProficiencies()
  };
}

function isFeatChoiceTypeAndLevelEligible(rule, spec) {
  return featChoiceAllowsType(spec, rule.type, rule.source) && getFeatCharacterLevel() >= window.getFeatTypeMinLevel(rule.type);
}

// 自訂專長沒達到的先決條件（類別與等級都符合、只差條件時）；其他情況回傳空陣列。
function getUnmetUserFeatConditions(value, spec, context) {
  const rule = window.getFeatRules?.(value);
  if (rule?.source !== "user" || !rule.prerequisite?.conditions?.length || !isFeatChoiceTypeAndLevelEligible(rule, spec)) return [];
  const conditionContext = normalizeFeatEligibilityContext(context);
  return rule.prerequisite.conditions.filter(condition => !meetsUserFeatCondition(condition, conditionContext));
}

// context（getFeatUsageEntries 傳入）：判斷到這一格時的護甲訓練與武器類別熟練（包含排在前面、已可用的專長給的），
// 以及排在前面、已可用的專長（feats）；不經 getActiveEffectSources()（專長來源本身要讀 getFeatUsageEntries，會繞回來）。
function isFeatChoiceEligible(value, spec, context = null) {
  const rule = window.getFeatRules?.(value);
  if (!rule) return false;
  if (!isFeatChoiceTypeAndLevelEligible(rule, spec)) return false;
  const conditionContext = normalizeFeatEligibilityContext(context);
  const armorTraining = conditionContext.armorTraining;
  // 自訂專長：條件清單，全部符合（all）或任一符合（any）。
  if (rule.source === "user") {
    const prerequisite = rule.prerequisite;
    if (!prerequisite?.conditions?.length) return true;
    const met = condition => meetsUserFeatCondition(condition, conditionContext);
    return prerequisite.mode === "any" ? prerequisite.conditions.some(met) : prerequisite.conditions.every(met);
  }
  if (rule.abilities && !meetsAbilityPrerequisite(rule.abilities)) return false;
  // 護甲訓練：職業的 proficiencies.armor、生效中選項的 grants.armor 與自訂內容的 grants.armor（index.html 的 getArmorTrainingProficiencies，內容檔為準）。
  for (const [key, id] of Object.entries({ lightArmor: "light", mediumArmor: "medium", heavyArmor: "heavy", shield: "shield" })) {
    if (rule[key] && !armorTraining().has(ARMOR_TRAINING_LABELS[id])) return false;
  }
  if ((rule.fightingStyle || (spec.type === "level" && rule.type === "style")) && !hasFightingStyleFeature()) return false;
  if (rule.spellcasting && !meetsSpellcastingPrerequisite()) return false;
  // 明指特性時，只看各職業與子職的施法進程。種族法術與單獨給予的法術不算特性。
  if (rule.spellcastingFeature && !getCharacterClassEntries().some(entry => {
    const progression = getClassEntrySpellcasting(entry);
    return progression !== "none" && (progression !== "pact" || rule.spellcastingFeature === "either");
  })) return false;
  return true;
}

function syncFeatChoiceOptions() {
  const specs = getFeatChoiceSpecs();
  const manual = isManualFeatManagementEnabled();
  syncMulticlassFeatChoiceHolder(specs);
  syncManualFeatGuidance();
  specs.forEach(spec => {
    const select = document.getElementById(getFeatChoiceId(spec.key));
    if (!select) return;
    select.disabled = manual || !spec.active;
    if (spec.userClassFeat) {
      const value = window.UserContent?.getClassFeatSelection?.(spec.key) || "";
      syncFeatChoiceSelectOptions(select, value, spec);
      select.value = value;
      return;
    }
    if (manual) return;
    if (!autosaveSuspended && !spec.active) select.value = "";
    // 保留選擇；資格由共用判斷控制警示及計算。
    syncFeatChoiceSelectOptions(select, select.value, spec);
  });
  syncFeatChoiceViewButtons();
}

function syncFeatChoiceViewButtons() {
  document.querySelectorAll("[data-feat-choice]").forEach(wrap => {
    const select = wrap.querySelector("select");
    const view = wrap.querySelector(".feat-choice-view");
    if (!view || !select) return;
    view.disabled = !select.value;
    view.setAttribute("aria-label", select.value ? `查看${window.getFeatName(select.value)}` : "查看專長（請先選擇專長）");
  });
}

function showFeatChoiceDetail(select, trigger) {
  if (!select.value) return;
  const content = document.createElement("div");
  content.className = "output feat-choice-detail";
  renderFeatDescription(content, select.value);
  const popup = document.getElementById("skillPopup");
  const popupParent = popup.parentElement;
  window.AppDialog.showContent({
    title: "專長詳情", variant: "feat-detail", content, trigger,
    confirmLabel: "關閉", initialFocus: "primary",
    onClose() {
      hideSkillPopup();
      popupParent.appendChild(popup);
    }
  });
  content.closest(".app-dialog").appendChild(popup);
  popup.inert = false;
}

function syncFeatChoiceWarnings() {
  const entries = getFeatUsageEntries();
  document.querySelectorAll("[data-feat-choice]").forEach(wrap => {
    const select = wrap.querySelector("select");
    if (!select) return;
    const unmet = entries.find(entry => entry.row.dataset.sourceKey === wrap.dataset.featChoice && entry.value && !entry.usable);
    const warningId = `${select.id}-warning`;
    const warning = document.getElementById(warningId);
    if (unmet) {
      if (!warning) wrap.insertAdjacentHTML("beforeend", getFeatEligibilityWarningHtml(warningId, unmet));
      else warning.textContent = getFeatUnusableMessage(unmet);
      select.setAttribute("aria-describedby", warningId);
    } else {
      warning?.remove();
      select.removeAttribute("aria-describedby");
    }
  });
}

function isDerivedFeatRow(row) {
  return Boolean(row?.dataset?.featSource);
}

function getManualFeatRows() {
  return Array.from(document.querySelectorAll("#feats-area .form-row")).filter(row => !isDerivedFeatRow(row));
}

function getDerivedBackgroundFeatSpec() {
  const featRules = getBackgroundRules(document.getElementById("background")?.value || "")?.feat;
  const backgroundFeat = featRules?.id && window.getFeatRules?.(featRules.id) ? featRules.id : "";
  return backgroundFeat ? {
    key: "background",
    source: "background",
    label: "背景專長",
    value: backgroundFeat,
    fixed: true,
    // 魔法學徒的法術列表（職業 ID）；自訂背景與其他專長為空字串。
    spellList: featRules.spellList || ""
  } : null;
}

function getDerivedFeatSpecs() {
  const background = getDerivedBackgroundFeatSpec();
  const specs = background ? [background] : [];
  getFeatChoiceSpecs().filter(spec => spec.active).forEach(spec => {
    const select = document.getElementById(getFeatChoiceId(spec.key));
    const label = spec.type === "level" ? `${String(spec.level).replace(/\d/gu, digit => String.fromCharCode(digit.charCodeAt(0) + 0xFEE0))}級專長`
      : (spec.className && spec.headingLabel || spec.label).replace(/[：:]/gu, "");
    // 兩個以上職業時職業來源列加職業名（C5、S1）：「４級專長（法師）」「額外戰鬥風格（戰士）」。
    // baseLabel：專長列上第一行的標題（職業名另外是第二行的小灰字，setDerivedFeatRowValues）。
    specs.push({ ...spec, label: spec.className ? `${label}（${spec.className}）` : label, baseLabel: label, value: select?.value || "", fixed: false });
  });
  return specs;
}

function wrapSheetFeatSelect(select) {
  if (window.SHARE_MODE) return select;
  const field = document.createElement("div");
  field.className = "sheet-select-caption";
  const label = document.createElement("span");
  label.hidden = true;
  label.setAttribute("aria-hidden", "true");
  field.append(select, label);
  return field;
}

function createDerivedFeatRow(spec) {
  const area = document.getElementById("feats-area");
  if (!area) return null;
  const row = document.createElement("div");
  row.className = "form-row feat-entry--derived";
  row.dataset.featSource = spec.source;
  row.dataset.sourceKey = spec.key;
  if (spec.userClassFeat) row.dataset.userClassFeat = "true";
  const rowHead = document.createElement("div");
  rowHead.className = "feat-row-head";
  const label = document.createElement("label");
  rowHead.appendChild(label);
  const select = document.createElement("select");
  if (spec.userClassFeat) select.dataset.stateTransient = "true";
  rowHead.append(wrapSheetFeatSelect(select), createFeatRowControls(row));
  const desc = document.createElement("div");
  desc.className = "output";
  const magicControls = createMagicInitiateControls(row);
  select.addEventListener("change", () => {
    const previousValue = select.dataset.previousValue || "";
    const choice = document.getElementById(getFeatChoiceId(row.dataset.sourceKey));
    if (choice && !isManualFeatManagementEnabled()) {
      const scrollPosition = autosaveSuspended ? null : { left: window.scrollX, top: window.scrollY, behavior: "instant" };
      // 兩處共用來源選項；選後由共用資格判斷控制警示及計算。
      const option = Array.from(choice.options).find(option => option.value === select.value);
      if (spec.userClassFeat) {
        if (choice.disabled || !option || option.disabled || window.UserContent?.setClassFeatSelection?.(spec.key, select.value) !== true) {
          syncDerivedFeatRows();
          return;
        }
      } else {
        if (!choice.disabled && option && !option.disabled) choice.value = select.value;
        // 下拉在 C3-a 的兼職容器裡時派 change，讓容器收進 options。
        if (choice.dataset.stateTransient === "true") choice.dispatchEvent(new Event("change", { bubbles: true }));
      }
      syncDerivedFeatRows();
      syncInitiativeAfterFeatSelectionChange(select, previousValue);
      // 同步說明時的暫時高度變化可能觸發瀏覽器捲動錨定，完成後還原位置。
      if (scrollPosition) {
        window.scrollTo(scrollPosition);
        requestAnimationFrame(() => window.scrollTo(scrollPosition));
      }
      scheduleSaveAllFields();
      return;
    }
    updateFeatDesc(select.id, desc.id);
    updateMagicInitiateControlsForRow(row);
    syncInitiativeAfterFeatSelectionChange(select, previousValue);
    refreshFeatDerivedEffects();
    scheduleSaveAllFields();
  });
  row.append(rowHead, createUserFeatControls(), desc, magicControls);
  area.insertBefore(row, getManualFeatRows()[0] || null);
  return row;
}

// 數值頁來源專長列的標題（「４級專長」「戰鬥風格」「靈活人才」「原初教習1」）；spec 是 getDerivedFeatSpecs 的一項。
// 刪除自訂專長時列出的使用位置也用這裡，字樣和專長列一致。
function getDerivedFeatRowLabel(spec) {
  if (spec.source === "race") return spec.traitName;
  if (/^lessons-\d+$/u.test(spec.key)) {
    const lessons = getFeatChoiceSpecs().filter(choice => choice.active && /^lessons-\d+$/u.test(choice.key));
    const index = lessons.findIndex(choice => choice.key === spec.key);
    return `原初教習${lessons.length > 1 && index >= 0 ? index + 1 : ""}`;
  }
  return spec.label.replace(/[：:]/gu, "");
}

function setDerivedFeatRowValues(row, spec) {
  const select = getFeatSelectFromRow(row);
  const label = row.querySelector(".feat-row-head label");
  const desc = row.querySelector(".output");
  if (!select || !label || !desc) return;
  const choice = !spec.fixed ? document.getElementById(getFeatChoiceId(spec.key)) : null;
  select.id = `derived-feat-${spec.key}`;
  select.setAttribute("data-character-field", "");
  label.htmlFor = select.id;
  label.dataset.featSourceLabel = spec.label.replace(/[：:]/gu, "");
  // 兼職加入的職業的格子：職業選項記憶（起始職業的）不收它的魔法學徒子選項（collectDerivedFeatMagicValues）。
  if (spec.multiclass) row.dataset.featMulticlass = "true";
  else delete row.dataset.featMulticlass;
  // 完整標題（「４級專長（武僧）」）：提醒與刪除確認寫的位置讀這裡（featRowTitle）。
  const title = getDerivedFeatRowLabel(spec);
  label.dataset.featRowTitle = title;
  if (spec.source === "class" && spec.className) {
    // 兩個以上職業：職業名是標題下一行的小灰字（不加括號；手機的標題欄放不下「４級專長（武僧）」）。讀屏念完整標題。
    const sub = document.createElement("span");
    sub.className = "feat-row-class";
    sub.textContent = spec.className;
    label.replaceChildren(spec.baseLabel || title, sub);
    select.setAttribute("aria-label", title);
  } else {
    label.textContent = title;
    select.removeAttribute("aria-label");
  }
  desc.id = `${select.id}-desc`;
  setCharacterHtml(select, choice ? choice.innerHTML : getFeatOptionsHtml(spec.value));
  select.value = spec.value;
  select.disabled = !choice || choice.disabled;
  select.dataset.previousValue = select.value;
  syncUserFeatControls(row);
  updateFeatDesc(select.id, desc.id);
  updateMagicInitiateControlIds(row, select.id);
  // 先指定背景法表，待 refreshFeatRows 統一更新每列的魔法學徒選單。
  if (spec.fixed && spec.key === "background" && !isManualFeatManagementEnabled()) applyMagicInitiateBackgroundDefault(select, spec.spellList);
}

function syncDerivedFeatRows() {
  const area = document.getElementById("feats-area");
  if (!area) return;
  window.UserContent?.invalidateGrants?.();
  syncFeatChoiceOptions();
  const specs = getDerivedFeatSpecs();
  const desiredKeys = new Set(specs.map(spec => spec.key));
  document.querySelectorAll("#eldritch-invocations-output [data-feat-choice]").forEach(control => {
    if (!desiredKeys.has(control.dataset.featChoice)) control.remove();
  });
  if (manualFeatSetDisplayed) {
    refreshFeatRows({ syncSpells: !characterStateLoadDepth });
    refreshFeatDerivedEffects();
    return;
  }
  Array.from(area.querySelectorAll(":scope > [data-feat-source]")).forEach(row => {
    if (desiredKeys.has(row.dataset.sourceKey)) return;
    if (row.dataset.userClassFeat) rememberUserClassFeatSubchoices(row);
    row.remove();
  });
  specs.forEach(spec => {
    let row = Array.from(area.querySelectorAll(":scope > [data-feat-source]")).find(candidate => candidate.dataset.sourceKey === spec.key);
    if (!row) row = createDerivedFeatRow(spec);
    if (row) setDerivedFeatRowValues(row, spec);
  });
  let nextRow = getManualFeatRows()[0] || null;
  specs.slice().reverse().forEach(spec => {
    const row = Array.from(area.querySelectorAll(":scope > [data-feat-source]")).find(candidate => candidate.dataset.sourceKey === spec.key);
    if (!row) return;
    // 順序未變時保留 DOM，避免移動已聚焦的下拉選單造成捲動跳位。
    if (row.nextElementSibling !== nextRow) area.insertBefore(row, nextRow);
    nextRow = row;
  });
  refreshFeatRows({ syncSpells: !characterStateLoadDepth });
  refreshFeatDerivedEffects();
}

const ALERT_FEAT_NAME = "警覺";

function getFeatSelects() {
  return Array.from(document.querySelectorAll("#feats-area .form-row")).map(getFeatSelectFromRow).filter(Boolean);
}

function getFeatUsageEntries(changedSelect = null, overrideValue = "") {
  const specs = getFeatChoiceSpecs();
  const entries = getFeatSelects().map(select => {
    const row = select.closest(".form-row");
    const spec = specs.find(spec => spec.key === row.dataset.sourceKey)
      || { type: window.getFeatRules?.(select.value)?.type, active: !isDerivedFeatRow(row) || row.dataset.featSource === "background" };
    return { select, row, spec, value: select === changedSelect ? overrideValue : select.value };
  });
  if (isManualFeatManagementEnabled()) return entries.map(entry => ({ ...entry, usable: Boolean(entry.value) }));

  // 固定背景與既有自訂列保留優先權，其餘依來源順序判斷重複取得。
  const priority = entry => entry.row.dataset.featSource === "background" ? -2
    : !isDerivedFeatRow(entry.row) ? -1 : specs.indexOf(entry.spec);
  const claimed = new Set();
  const lessons = new Set();
  let magicFeatCount = 0;
  // 護甲訓練、武器類別熟練的先決條件：職業給的，加上排在前面、已可用的專長給的（自己給的不算自己的條件）；
  // 「已有某專長」看排在前面、已可用的專長（claimed）。
  let armorBase = null;
  let weaponBase = null;
  const grantedArmor = new Set();
  const grantedWeapons = new Set();
  const context = {
    armorTraining: () => new Set([...(armorBase ||= getArmorTrainingProficiencies({ includeUserContent: false })), ...grantedArmor]),
    weaponCategories: () => new Set([...(weaponBase ||= getWeaponCategoryProficiencies({ includeUserContent: false })), ...grantedWeapons]),
    feats: () => claimed
  };
  entries.sort((a, b) => priority(a) - priority(b)).forEach(entry => {
    const { value, spec } = entry;
    const duplicate = (!window.getFeatRules?.(value)?.repeatable && claimed.has(value))
      || (spec.source === "invocation" && lessons.has(value))
      || (value === MAGIC_INITIATE_FEAT_NAME && magicFeatCount >= MAGIC_INITIATE_CLASS_OPTIONS.length);
    const eligible = Boolean(spec.active && isFeatChoiceEligible(value, spec, context));
    entry.usable = Boolean(value && eligible && !duplicate);
    if (!entry.usable) {
      // 自訂專長只差先決條件時記下沒達到的條件（警示寫出是哪幾項）；laterFeats 是整輪結束後全部可用的專長（判斷「要在這一格之前取得」）。
      const conditions = value && spec.active && !eligible ? getUnmetUserFeatConditions(value, spec, context) : [];
      if (value) entry.unusableReasons = { ineligible: !eligible, duplicate,
        ...(conditions.length ? { conditions, conditionMode: window.getFeatRules(value).prerequisite.mode, laterFeats: claimed } : {}) };
      return;
    }
    const rule = window.getFeatRules?.(value);
    const modeId = rule?.modePick && value === entry.select.value ? getUserFeatRowChoice(entry.row).picks.mode?.[0] : null;
    const mode = modeId && rule.modePick.options.find(item => item.value === modeId);
    for (const grants of [rule?.grants, mode?.grants]) {
      (grants?.armor || []).forEach(id => grantedArmor.add(ARMOR_TRAINING_LABELS[id]));
      (grants?.weapons?.categories || []).forEach(id => grantedWeapons.add(id));
    }
    claimed.add(value);
    if (spec.source === "invocation") lessons.add(value);
    if (value === MAGIC_INITIATE_FEAT_NAME) magicFeatCount += 1;
  });
  return entries;
}

function hasSelectedFeat(featName) {
  return getFeatUsageEntries().some(entry => entry.value === featName && entry.usable);
}

function refreshFeatDerivedEffects() {
  // 專長選擇可能改了自訂內容給的熟練：先清掉快取，豁免熟練照職業豁免的做法同步，武器精通下拉重列可選的武器。
  window.UserContent?.invalidateGrants?.();
  if (typeof syncUserGrantedSaves === "function") syncUserGrantedSaves();
  // 給予法術（5b）：專長列或職業頁的玩家選改了法術、施法屬性，法術清單跟著換；有沒有施法來源也可能變了。
  if (typeof syncCurrentSpellSources === "function") syncCurrentSpellSources();
  if (typeof updateSpellCastingStatsVisibility === "function") updateSpellCastingStatsVisibility();
  document.querySelectorAll("#feats-area > .form-row").forEach(row => { if (getUserFeatFields(row, "mastery").length) syncUserFeatControls(row); });
  if (typeof updateHPDisplay === "function") updateHPDisplay();
  if (typeof updateACDisplay === "function") updateACDisplay();
  if (typeof updateSpeedDisplay === "function") updateSpeedDisplay();
  if (typeof updateAutomaticInitiative === "function") updateAutomaticInitiative();
  // 效果來源的豁免、檢定加值與法術加值（第 7 步）：豁免與技能的數字、法術命中與 DC 跟著重算（法術那一支也重算攻擊列）。
  if (typeof refreshDerivedChecks === "function") refreshDerivedChecks();
  if (typeof updateSpellCastingStats === "function") updateSpellCastingStats();
  if (typeof updateExpertiseVisibility === "function") updateExpertiseVisibility();
  if (typeof populateHandAttacks === "function") populateHandAttacks();
  if (typeof updateEquipmentLoadoutSummary === "function") updateEquipmentLoadoutSummary();
}

function hasAlertFeatSelectedWithOverride(changedSelect = null, overrideValue = "") {
  return getFeatUsageEntries(changedSelect, overrideValue).some(entry => entry.value === ALERT_FEAT_NAME && entry.usable);
}

function syncInitiativeForAlertFeatPresenceChange(hadAlertFeat, hasAlertFeat) {
  if (hadAlertFeat !== hasAlertFeat) updateAutomaticInitiative();
}

function syncInitiativeAfterFeatSelectionChange(changedSelect, previousValue = "") {
  if (!changedSelect) return;
  const currentValue = changedSelect.value || "";

  if (autosaveSuspended) {
    changedSelect.dataset.previousValue = currentValue;
    return;
  }

  const hadAlertFeat = hasAlertFeatSelectedWithOverride(changedSelect, previousValue);
  const hasAlertFeat = hasAlertFeatSelectedWithOverride(changedSelect, currentValue);
  syncInitiativeForAlertFeatPresenceChange(hadAlertFeat, hasAlertFeat);
  changedSelect.dataset.previousValue = currentValue;
}

// 依不可用原因組合警示；未標明原因時沿用資格警示。自訂專長只差先決條件時寫出沒達到哪幾項（options.brief 只要一句，PDF 匯出前的提醒用）。
function getFeatUnusableMessage(entry, options = {}) {
  const reasons = entry?.unusableReasons || {};
  const messages = [];
  if (reasons.ineligible || !reasons.duplicate) messages.push("角色未達專長使用條件");
  if (reasons.duplicate) messages.push("專長不可重複選擇");
  const detail = !options.brief && reasons.conditions?.length ? getUnmetConditionText(reasons) : "";
  return detail ? `${messages.join("；")}：${detail}` : messages.join("；");
}

// 「還沒有專長「擒抱者」；沒有軍用武器熟練。」；任一符合時前面加「以下任一項都沒有達到——」。
function getUnmetConditionText(reasons) {
  const featName = id => window.getFeatName?.(id) || id;
  const parts = reasons.conditions.map(condition => {
    if (condition.kind === "ability") return `${(condition.abilities || []).map(id => window.CharacterAbilityLabels?.[id] || id).join("或")}未達 13`;
    if (condition.kind === "armor") return `沒有${ARMOR_TRAINING_LABELS[condition.armor] || ""}訓練`;
    if (condition.kind === "fightingStyle") return "沒有職業特性「戰鬥風格」";
    if (condition.kind === "spellcasting") return "沒有施法能力";
    if (condition.kind === "martialWeapons") return "沒有軍用武器熟練";
    if (condition.kind === "feat") {
      if (!window.getFeatRules?.(condition.feat)) return "先決條件的自創專長已經刪除";
      return reasons.laterFeats?.has(condition.feat) ? `專長「${featName(condition.feat)}」要在這一格之前取得` : `還沒有專長「${featName(condition.feat)}」`;
    }
    return "有此版本無法辨識的條件";
  });
  const text = `${parts.join("；")}。`;
  return reasons.conditionMode === "any" && parts.length > 1 ? `以下任一項都沒有達到——${text}` : text;
}

function getFeatEligibilityWarningHtml(warningId, entry) {
  // 訊息可能含自訂專長名稱（先決條件「已有某專長」），一律跳脫：使用者的字不會變成 HTML。
  return `<div id="${escapeHtml(warningId)}" class="feat-eligibility-warning" role="status">${escapeHtml(getFeatUnusableMessage(entry))}</div>`;
}

const FEAT_DISCLOSURE_STATE_KEY = "dnd.featDisclosure.v1";
let featDisclosurePreferences = null;

function getFeatDisclosurePreferences() {
  if (featDisclosurePreferences) return featDisclosurePreferences;
  let saved = null;
  try { saved = JSON.parse(window.dndStorage.getItem(FEAT_DISCLOSURE_STATE_KEY) || "null"); }
  catch (_error) { /* Invalid or unavailable preference storage defaults to expanded. */ }
  const derived = saved?.derived && typeof saved.derived === "object" && !Array.isArray(saved.derived)
    ? Object.fromEntries(Object.entries(saved.derived).filter(([key, expanded]) =>
      /^[a-z0-9-]+$/u.test(key) && typeof expanded === "boolean").slice(0, 100))
    : {};
  const manual = Array.isArray(saved?.manual) ? saved.manual.slice(0, 100).map(value => value === false ? false : true) : [];
  featDisclosurePreferences = { derived, manual };
  return featDisclosurePreferences;
}

function saveFeatDisclosurePreferences() {
  if (SHARE_MODE || autosaveSuspended || autosaveClearing) return;
  const preferences = getFeatDisclosurePreferences();
  document.querySelectorAll("#feats-area > .form-row[data-source-key]").forEach(row => {
    if (row.dataset.featDisclosureInitialized === "true") {
      preferences.derived[row.dataset.sourceKey] = row.dataset.featExpanded !== "false";
    }
  });
  if (manualFeatSetDisplayed) preferences.manual = getManualFeatRows().map(row => row.dataset.featExpanded !== "false");
  window.dndStorage.setItem(FEAT_DISCLOSURE_STATE_KEY, JSON.stringify(preferences));
}

function syncFeatRowDisclosure(row) {
  if (!row || !row.matches("#feats-area > .form-row")) return;
  if (row.dataset.featDisclosureInitialized !== "true") {
    const preferences = getFeatDisclosurePreferences();
    const sourceKey = row.dataset.sourceKey;
    const manualIndex = sourceKey ? -1 : getManualFeatRows().indexOf(row);
    const stored = sourceKey ? preferences.derived[sourceKey] : preferences.manual[manualIndex];
    row.dataset.featExpanded = String(typeof stored === "boolean" ? stored : true);
    row.dataset.featDisclosureInitialized = "true";
  }
  const head = row.querySelector(".feat-row-head");
  const select = getFeatSelectFromRow(row);
  const label = head?.querySelector("label");
  if (!head || !select || !label) return;

  let toggle = head.querySelector(":scope > .feat-disclosure-toggle");
  if (!toggle) {
    toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "feat-disclosure-toggle";
    toggle.addEventListener("click", () => {
      row.dataset.featExpanded = String(row.dataset.featExpanded !== "true");
      syncFeatRowDisclosure(row);
      saveFeatDisclosurePreferences();
    });
    head.prepend(toggle);
  }
  let name = head.querySelector(":scope > .feat-selected-name");
  if (!name) {
    name = document.createElement("span");
    name.className = "feat-selected-name";
    label.after(name);
  }
  let warning = head.querySelector(":scope > .feat-disclosure-warning");
  if (!warning) {
    warning = document.createElement("span");
    warning.className = "feat-disclosure-warning";
    name.after(warning);
  }

  const expanded = row.dataset.featExpanded === "true";
  row.dataset.featExpanded = String(expanded);
  row.classList.toggle("feat-entry--collapsed", !expanded);
  const featName = window.getFeatName(select.value);
  const rule = window.getFeatRules(select.value);
  const tags = rule && !getManualFeatCategorySelect(row) ? [window.getFeatTypeLabel(rule.type)?.short] : [];
  // 保留類別不符、舊專長等特殊選項本身的提示。
  const standardLabel = rule && window.formatContentSourceName(featName, rule.source, tags);
  setSheetSelectCaption(select, standardLabel === select.selectedOptions[0]?.label
    ? window.formatContentSourceName(featName, "", tags) : "");
  name.textContent = select.value ? featName : "尚未選擇";
  name.hidden = expanded;
  const descWarning = row.querySelector(":scope > .output .feat-eligibility-warning");
  warning.textContent = descWarning?.textContent || "";
  warning.hidden = expanded || !descWarning;
  toggle.textContent = expanded ? "▾" : "▸";
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.setAttribute("aria-label", `${expanded ? "收合" : "展開"}${(label.dataset.featRowTitle || label.textContent).trim()}：${name.textContent}`);
}

function updateFeatDesc(selectId, descId) {
  const select = document.getElementById(selectId);
  const el = document.getElementById(descId);

  const unmet = getFeatUsageEntries().find(entry => entry.select === select && entry.value && !entry.usable);
  const warningId = `${descId}-warning`;
  if (unmet) select.setAttribute("aria-describedby", warningId);
  else select.removeAttribute("aria-describedby");
  const row = select.closest("#feats-area > .form-row");
  const warning = unmet ? getFeatEligibilityWarningHtml(warningId, unmet) : "";
  // 自訂專長玩家選的下拉放在方框內部、說明下方：說明另放一層，只換那一層，下拉不重建（焦點與選的值不受影響）。
  const controls = row ? getUserFeatControls(row) : null;
  if (controls) {
    let content = el.querySelector(":scope > .feat-desc-content");
    if (!content) {
      content = document.createElement("div");
      content.className = "feat-desc-content";
      el.replaceChildren(content);
    }
    renderFeatDescription(content, select.value, row, warning);
    if (controls.parentNode !== el) el.appendChild(controls);
    window.BestiaryViewer?.linkCreatureNames?.(content);
  } else {
    renderFeatDescription(el, select.value, row, warning);
    // 自訂專長說明的 {生物名稱}（5c）。
    window.BestiaryViewer?.linkCreatureNames?.(el);
  }
  syncFeatRowDisclosure(row || select.closest("#feats-area .form-row"));
  // 異獸之友的夥伴區塊（方框重畫時可能被拿掉）。
  syncBeastCompanionBlocks();
  // 掛在專長上的選項庫（方框重畫時會被拿掉）。
  syncFeatOptionLibraries();
}

// 選項庫（21.37，user-content.js）：掛在專長上的庫接在那個專長的說明方框裡（選項收合成名稱一行）；
// 同一個專長取得好幾次時只在第一個可用的方框顯示（庫只有一份勾選）。其他方框拿掉上一次畫的。
function syncFeatOptionLibraries() {
  const shown = new Set();
  getFeatUsageEntries().forEach(entry => {
    const output = entry.row?.querySelector(":scope > .output");
    if (!output) return;
    const featId = entry.usable && entry.value && !shown.has(entry.value) ? entry.value : "";
    if (featId) shown.add(featId);
    window.UserContent?.appendAttachedLibraries?.(output, "feat", featId, { compact: true });
  });
}
window.syncFeatOptionLibraries = syncFeatOptionLibraries;

// 專長說明：featText.html 是建置組好的標題、副標與效果；提示框（span）換成鍵盤可操作的說明按鈕，小標不連結。
// 沒有選擇或不認得的專長（例如舊資料）只顯示「—」。
// row：專長列；自訂專長的說明代入這一格選的值（{豁免}、{抗性}、{優勢} 與「給予」），還沒選時寫「［豁免］」。
function getFeatDescriptionHtml(featId, row = null) {
  const userHtml = row && window.getFeatRules?.(featId)?.source === "user"
    ? window.UserContent?.renderFeatDescription?.(featId, [getUserFeatRowChoice(row).picks]) : null;
  const html = userHtml || window.getFeatText?.(featId)?.html;
  if (!html) return `<div class="feat-desc-title">—</div><div class="feat-desc-body"></div>`;
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("span.skill-tip").forEach(tip => tip.replaceWith(createFeatureRuleTip(tip.dataset.skill)));
  return decorateDndConditionTips(template.innerHTML);
}

// 標題與資格警告在分頁外。角色重算時保留正在閱讀的版本。
const featReferenceViews = new WeakMap();
function renderFeatDescription(container, id, row = null, warning = "") {
  const references = window.getFeatText?.(id);
  const html = warning + getFeatDescriptionHtml(id, row);
  const previous = featReferenceViews.get(container);
  if (previous && previous.html === html && previous.references === references && previous.view.parentNode === container) return;
  featReferenceViews.delete(container);
  setCharacterHtml(container, html);
  if (!references?.reference) return;
  const body = container.querySelector(".feat-desc-body");
  const view = createContentVersionView({ references, renderSite: site => site.appendChild(body) });
  container.appendChild(view);
  featReferenceViews.set(container, { html, references, view });
}

function updateFeatControlStates() {
  const rows = Array.from(document.querySelectorAll("#feats-area .form-row"));
  const enabled = isManualFeatManagementEnabled();
  const addEmpty = document.getElementById("feat-add-empty");
  if (addEmpty) addEmpty.hidden = !enabled || rows.length > 0;
  const lastRow = rows[rows.length - 1] || null;

  rows.forEach((row) => {
    const select = getFeatSelectFromRow(row);
    if (select) {
      const choice = isDerivedFeatRow(row) ? document.getElementById(getFeatChoiceId(row.dataset.sourceKey)) : null;
      select.disabled = !enabled && (!choice || choice.disabled);
      const category = getManualFeatCategorySelect(row)?.value || "";
      if (enabled) {
        const value = select.value;
        setCharacterHtml(select, getManualFeatOptionsHtml(category));
        restoreFeatSelectValue(select, value);
        select.disabled = !category;
      }
    }
    row.classList.toggle("feat-entry--derived", !enabled);
    const magicClass = getMagicInitiateSelect(row, "class");
    // 內建背景的魔法學徒法術列表固定；自創背景的「預設法術列表」玩家可以改（規劃 21.35）。
    if (magicClass) magicClass.disabled = !enabled && row.dataset.featSource === "background"
      && Boolean(getDerivedBackgroundFeatSpec()?.spellList) && getBackgroundSource(document.getElementById("background")?.value || "") !== "user";
    const controls = row.querySelector(".feat-row-controls");
    if (controls) controls.hidden = !enabled;
    const delBtn = row.querySelector(".feat-icon-btn[data-feat-action='delete']");
    const addBtn = row.querySelector(".feat-icon-btn[data-feat-action='add']");
    if (delBtn) delBtn.disabled = !enabled;
    if (addBtn) {
      const isLast = enabled && row === lastRow;
      addBtn.disabled = !enabled;
      addBtn.style.display = isLast ? "inline-flex" : "none";
      addBtn.tabIndex = isLast ? 0 : -1;
      addBtn.setAttribute("aria-hidden", isLast ? "false" : "true");
    }
  });
}

function refreshFeatRows({ syncSpells = true } = {}) {
  const rows = document.querySelectorAll("#feats-area .form-row");
  let manualIndex = 0;
  rows.forEach((row) => {
    const label = row.querySelector("label");
    const select = getFeatSelectFromRow(row);
    const desc = row.querySelector(".output");
    if (!label || !select || !desc) return;
    const baseId = isDerivedFeatRow(row) ? `derived-feat-${row.dataset.sourceKey}` : `feat-${manualIndex}`;
    label.htmlFor = baseId;
    if (!isDerivedFeatRow(row)) label.textContent = `專長${manualIndex + 1}`;
    select.id = baseId;
    const category = getManualFeatCategorySelect(row);
    if (category) {
      category.id = `${baseId}-category`;
      category.setAttribute("aria-label", `專長${manualIndex + 1}分類`);
    }
    desc.id = `${baseId}-desc`;
    updateFeatDesc(select.id, desc.id);
    updateMagicInitiateControlIds(row, isDerivedFeatRow(row) ? baseId : manualIndex);
    updateMagicInitiateControlsForRow(row, { sync: false });
    syncUserFeatControls(row);
    if (!isDerivedFeatRow(row)) manualIndex += 1;
  });
  window.UserContent?.invalidateGrants?.();
  syncFeatChoiceWarnings();
  updateFeatControlStates();
  syncMagicInitiateClassOptions();
  // 讀檔批次的專長列接著會由 refreshFeatDerivedEffects 一次同步所有法術來源及施法欄位。
  if (syncSpells) {
    syncMagicInitiateDerivedSpellRows();
    updateSpellCastingStatsVisibility();
  }
  updateSpellsByClassLevel();
}

function createFeatRowControls(rowDiv) {
  const controls = document.createElement("div");
  controls.className = "feat-row-controls";

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "feat-icon-btn feat-icon-btn--add";
  addBtn.textContent = "＋";
  addBtn.setAttribute("aria-label", "在下方新增一列專長");
  addBtn.title = "新增";
  addBtn.dataset.featAction = "add";
  addBtn.addEventListener("click", () => {
    if (!isManualFeatManagementEnabled()) return;
    createSingleFeatRow(rowDiv, { freshDisclosure: true });
    scheduleStructuralSaveAllFields();
  });

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "feat-icon-btn feat-icon-btn--delete";
  delBtn.textContent = "－";
  delBtn.setAttribute("aria-label", "刪除此列專長");
  delBtn.title = "刪除";
  delBtn.dataset.featAction = "delete";
  delBtn.addEventListener("click", () => {
    if (!isManualFeatManagementEnabled()) return;
    const hadAlertFeat = hasAlertFeatSelectedWithOverride();
    if (rowDiv.dataset.sourceKey) delete getFeatDisclosurePreferences().derived[rowDiv.dataset.sourceKey];
    rowDiv.remove();
    refreshFeatRows();
    saveFeatDisclosurePreferences();
    syncInitiativeForAlertFeatPresenceChange(hadAlertFeat, hasAlertFeatSelectedWithOverride());
    refreshFeatDerivedEffects();
    scheduleStructuralSaveAllFields();
  });

  controls.appendChild(delBtn);
  controls.appendChild(addBtn);
  return controls;
}

function createSingleFeatRow(afterRow = null, { freshDisclosure = false } = {}) {
  const area = document.getElementById("feats-area");
  if (!area) return;
  const idx = getManualFeatRows().length;
  const rowDiv = document.createElement("div");
  rowDiv.className = "form-row";
  if (freshDisclosure) {
    rowDiv.dataset.featDisclosureInitialized = "true";
    rowDiv.dataset.featExpanded = "true";
  }
  const rowHead = document.createElement("div");
  rowHead.className = "feat-row-head";
  const label = document.createElement("label");
  label.htmlFor = `feat-${idx}`;
  label.textContent = `專長${idx + 1}`;
  rowHead.append(label, createFeatRowControls(rowDiv));

  // 標題列下方是分類與專長選單；分類只存在 __managedFeatRows 的 type，不另存欄位。
  const selects = document.createElement("div");
  selects.className = "feat-row-selects";
  const categorySel = document.createElement("select");
  categorySel.id = `feat-${idx}-category`;
  categorySel.dataset.featCategory = "true";
  categorySel.dataset.stateTransient = "true";
  categorySel.setAttribute("aria-label", `專長${idx + 1}分類`);
  categorySel.innerHTML = getManualFeatCategoryOptionsHtml(false);
  categorySel.dataset.previousCategory = "";
  const featSel = document.createElement("select");
  featSel.id = `feat-${idx}`;
  featSel.setAttribute("data-character-field", "");
  featSel.innerHTML = getManualFeatOptionsHtml("");
  featSel.disabled = true;
  featSel.dataset.previousValue = featSel.value || "";
  selects.append(categorySel, wrapSheetFeatSelect(featSel));

  const descDiv = document.createElement("div");
  descDiv.className = "output";
  descDiv.id = `feat-${idx}-desc`;
  descDiv.textContent = "—";

  const magicInitiateControls = createMagicInitiateControls(rowDiv);

  categorySel.addEventListener("change", () => applyManualFeatCategory(rowDiv));
  featSel.addEventListener("change", () => applyManualFeatSelection(rowDiv, featSel.dataset.previousValue || ""));

  rowDiv.appendChild(rowHead);
  rowDiv.appendChild(selects);
  rowDiv.appendChild(createUserFeatControls());
  rowDiv.appendChild(descDiv);
  rowDiv.appendChild(magicInitiateControls);

  if (afterRow && afterRow.parentNode === area) {
    area.insertBefore(rowDiv, afterRow.nextSibling);
  } else {
    area.appendChild(rowDiv);
  }

  refreshFeatRows();
  if (freshDisclosure) saveFeatDisclosurePreferences();
  return rowDiv;
}

// ── 角色卡上的自訂專長（user-content.js）用 ──
// 選了某個專長的位置（刪除自訂專長前列給玩家看）：自動那套的來源選單，以及自行管理那套的「專長N」（不論目前是哪個模式）。
function getFeatSelectionLocations(featId) {
  if (!featId) return [];
  const locations = [];
  // 字樣和數值頁的專長列相同（來源列的標題、自行管理的「專長N」）。
  getDerivedFeatSpecs().filter(spec => !spec.fixed).forEach(spec => {
    if (document.getElementById(getFeatChoiceId(spec.key))?.value === featId) locations.push(getDerivedFeatRowLabel(spec));
  });
  collectManagedFeatRows().forEach((entry, index) => {
    if (entry.value === featId) locations.push(`專長${index + 1}`);
  });
  return locations;
}

// 清掉所有選了這個專長的位置（自動那套的來源選單、自行管理那套的列）；和玩家把選單改回「請選擇」相同。
function clearFeatSelection(featId) {
  if (!featId) return;
  getFeatChoiceSpecs().forEach(spec => {
    const select = document.getElementById(getFeatChoiceId(spec.key));
    if (select?.value !== featId) return;
    select.value = "";
    select.dispatchEvent(new Event("change"));
  });
  if (manualFeatSetDisplayed) {
    getManualFeatRows().forEach(row => {
      const select = getFeatSelectFromRow(row);
      if (select?.value !== featId) return;
      select.value = "";
      select.dispatchEvent(new Event("change"));
    });
  } else {
    manualFeatRowEntries.forEach(entry => { if (entry.value === featId) entry.value = ""; });
  }
}

// 自訂專長新增、改名或刪除後：重列所有專長選單（選單文字可能改了），保留目前的選擇，再更新說明、警示與衍生效果。
function refreshFeatMenusForContentChange() {
  const specs = getFeatChoiceSpecs();
  document.querySelectorAll("[data-feat-choice] select").forEach(select => {
    const spec = specs.find(candidate => getFeatChoiceId(candidate.key) === select.id);
    if (!spec) return;
    const value = select.value;
    while (select.options.length > 1) select.remove(1);
    syncFeatChoiceSelectOptions(select, value, spec);
    select.value = value;
  });
  if (manualFeatSetDisplayed) {
    getManualFeatRows().forEach(row => {
      const category = getManualFeatCategorySelect(row);
      const select = getFeatSelectFromRow(row);
      if (!category || !select) return;
      const value = select.value;
      setCharacterHtml(select, getManualFeatOptionsHtml(category.value));
      if (category.value === OTHER_FEAT_CATEGORY) restoreFeatSelectValue(select, value);
      else select.value = Array.from(select.options).some(option => option.value === value) ? value : "";
      select.dataset.previousValue = select.value;
    });
  }
  syncDerivedFeatRows();
}

// ── 自訂專長方框裡玩家選的給予（user-content.js 的 grants：豁免、抗性、優勢是 { choose } 時）與武器精通（grants.weaponMastery） ──
// 放在專長方框內部、說明文字下方：每項一行「豁免：［下拉］［下拉］…」（選幾項就幾個下拉），武器精通一行；每一格各自選。
// 下拉 ID：「<專長選單 ID>-user-pick-<項目>-<N>」「<專長選單 ID>-user-mastery-N」。
// 自動那套的來源列（derived-feat-*）照魔法學徒子選項的方式存：控制項 ID 進存檔，自行管理時記在 automaticFeatMagicValues；
// 自行管理的「專長N」列存在 __managedFeatRows 的 userPicks（{ 項目: [值…] }）、userMasteries（有選才寫），控制項本身不進存檔。
// 選的值不在清單上（改了可選範圍、熟練的武器變了）時保留並標示，不清掉；這時不算選好（不給、提醒重選）。
// 項數變少時多出來的下拉隱藏但保留選擇，提醒那一格不再生效。
// 同一項不能選重複的值：同一格的幾個下拉之間、同一個可重複專長的各格之間都擋（已被選的選項停用）。
const USER_FEAT_STALE_SUFFIX = Object.freeze({ pick: "（已不在清單）", mastery: "（舊資料）" });
const USER_FEAT_PICK_KEYS = Object.freeze(["saves", "languages", "resistances", "advantage", "mode"]);
const isUserFeatPickKey = key => USER_FEAT_PICK_KEYS.includes(key) || /^spell[1-9][0-9]{0,2}$/u.test(key) || key === "spellAbility";
// 這一格專長的玩家選下拉：自訂專長的給予（豁免、抗性…）接著給予法術的施法屬性與法術（自訂專長、內容檔專長都有，user-content.js）。
// row：那一格專長列（給的法術都用不到數字時，施法屬性那一組標 hidden，見 user-content.js 的 spellPickGroups）。
function getUserFeatPickGroups(featId, row = null) {
  const rule = window.getFeatRules?.(featId);
  let picks = rule?.picks || [];
  if (featId === MAGIC_INITIATE_FEAT_NAME && rule?.spellAbility?.kind === "choose") {
    picks = [...picks, { key: "spellAbility", label: "施法屬性", count: 1, optional: true,
      placeholder: "沿用角色卡", options: rule.spellAbility.from.map(value => ({ value, label: CoreRules.abilities[value] })) }];
  }
  if (rule?.grants?.saves?.untrainedOnly) {
    // 其他來源的熟練可能隨時變動，改由 syncUserFeatChoiceExclusion 停用，不移除本格的值。
    const classSaves = getClassSaveProficiencies(getCharacterStartingClassEntry()?.classId || "");
    picks = picks.map(group => group.key !== "saves" ? group : {
      ...group, options: group.options.filter(option => !classSaves.includes(option.value))
    });
  }
  return [...(rule?.modePick ? [rule.modePick] : []), ...picks,
    ...(window.UserContent?.getFeatSpellPickGroups?.(featId, row ? getUserFeatRowChoice(row).picks : {}) || [])];
}
// 下拉 ID → [, 專長選單 ID, saves|languages|resistances|advantage|mastery, 第幾格]。
const USER_FEAT_CONTROL_ID_PATTERN = /^(.+)-user-(?:pick-(saves|languages|resistances|advantage|mode|spell[1-9][0-9]{0,2}|spellAbility)|(mastery))-(\d+)$/u;

function getUserFeatControls(row) {
  return row?.querySelector?.("[data-user-feat-controls]") || null;
}

function createUserFeatControls() {
  const wrap = document.createElement("div");
  wrap.className = "user-feat-controls";
  wrap.dataset.userFeatControls = "true";
  wrap.hidden = true;
  return wrap;
}

// field：pick（玩家選的給予；group 是項目 saves／resistances／advantage）或 mastery（武器精通）。
function getUserFeatFields(row, field, group = null) {
  return Array.from(getUserFeatControls(row)?.querySelectorAll(`select[data-user-feat-field="${field}"]${group ? `[data-user-feat-group="${group}"]` : ""}`) || []);
}

// 生效中的下拉：顯示中、不是項數變少後多出來的那幾格。
const isUserFeatSelectShown = select => !select.hidden && select.dataset.userFeatExtra !== "true" && !select.closest("[data-user-feat-line]")?.hidden;
const isUserFeatSelectExtra = select => select.dataset.userFeatExtra === "true" && Boolean(select.value);

// 選單的值不在選項裡時補一個標示的選項（和 restoreFeatSelectValue 同一做法）。
function restoreUserFeatControlValue(select, value) {
  if (!select) return;
  const saved = value == null ? "" : String(value);
  // 舊的標示選項一律拿掉再重建（讀檔時別處先補的「舊資料」選項也換成這裡的字樣）。
  Array.from(select.options).filter(option => option.dataset.restoredUnknown === "true").forEach(option => option.remove());
  if (saved && !Array.from(select.options).some(option => option.value === saved)) {
    const label = (typeof CharacterAbilityLabels !== "undefined" && CharacterAbilityLabels[saved]) || window.getDamageTypeLabel?.(saved)
      || window.getGrantLanguageOptions?.().find(option => option.value === saved)?.label
      || window.getClassRules?.(saved)?.name || window.SpellCatalog?.getSpell?.(saved)?.nameZh || saved;
    const option = new Option(select.dataset.userFeatGroup === "mode" ? "原選項已移除，請重新選擇"
      : `${label}${USER_FEAT_STALE_SUFFIX[select.dataset.userFeatField] || "（舊資料）"}`, saved);
    option.dataset.restoredUnknown = "true";
    option.dataset.keepLabel = "true";
    select.add(option);
  }
  select.value = saved;
  const spellLine = select.closest("[data-user-feat-line]");
  if (spellLine?.querySelector(".feat-choice-view")) syncUserFeatSpellView(spellLine);
  // 「選 N 項」改少後多出來的那格：有值才顯示（不算數、提醒改回），沒值就收起。
  if (select.dataset.userFeatExtra === "true") {
    select.hidden = !saved;
    refreshUserFeatControlsVisibility(select.closest("#feats-area > .form-row"));
  }
}

const isUserFeatValueStale = select => select?.selectedOptions?.[0]?.dataset.restoredUnknown === "true";

// 可以選精通的武器：和職業的武器精通選單相同（熟練、有精通屬性）。
function getUserFeatMasteryWeapons() {
  if (typeof getAllWeapons !== "function" || typeof isWeaponProficient !== "function") return [];
  return getAllWeapons().filter(weapon => !isFixedHandChoice(weapon.名稱) && hasMeaningfulEquipmentValue(weapon.精通) && isWeaponProficient(weapon));
}

function setUserFeatSelectOptions(select, options, placeholder) {
  const value = select.value;
  select.replaceChildren(new Option(placeholder, ""), ...options.map(option => new Option(option.label, option.value)));
  restoreUserFeatControlValue(select, value);
}

// 一行「標籤：［下拉］…」；key 是組 ID 或 mastery。
function getUserFeatLine(controls, key, labelText) {
  let line = Array.from(controls.querySelectorAll(":scope > [data-user-feat-line]")).find(item => item.dataset.userFeatLine === key);
  if (!line) {
    line = document.createElement("div");
    line.className = "user-feat-line";
    line.dataset.userFeatLine = key;
    const label = document.createElement("span");
    label.className = "user-feat-line__label";
    // 下拉放在標籤右邊的一格裡，換行時對齊第一個下拉。
    const body = document.createElement("span");
    body.className = "user-feat-line__body";
    line.append(label, body);
    controls.appendChild(line);
  }
  line.querySelector(".user-feat-line__label").textContent = `${labelText}：`;
  return line;
}

function createUserFeatSelect(line, field, group = "") {
  const select = document.createElement("select");
  select.dataset.userFeatField = field;
  if (group) select.dataset.userFeatGroup = group;
  select.addEventListener("change", () => {
    // 改選之後，標示「已不在清單／舊資料」的值就拿掉，不能再選回去；多出來的那格改回「請選擇」後就收起。
    Array.from(select.options).filter(option => option.dataset.restoredUnknown === "true" && option.value !== select.value).forEach(option => option.remove());
    if (select.dataset.userFeatExtra === "true" && !select.value) select.hidden = true;
    refreshUserFeatControlsVisibility(line.closest("#feats-area > .form-row"));
    handleUserFeatControlChange(line.closest("#feats-area > .form-row"));
  });
  line.querySelector(".user-feat-line__body").appendChild(select);
  return select;
}

// 一行的下拉補到 count 個；名額變少時多出來的下拉保留選擇、不算數（同職業的武器精通選單）：
// 沒有值的收起，有值的照樣顯示並標示「不再生效」，提醒玩家改回「請選擇」。
// slots：至少要有幾格（存檔裡多出來的值要有地方放）。
function syncUserFeatLineSelects(line, field, count, { group = "", idPrefix, options, placeholder, label, transient, slots = 0 }) {
  let selects = Array.from(line.querySelectorAll(".user-feat-line__body > select"));
  while (selects.length < Math.max(count, slots)) selects = [...selects, createUserFeatSelect(line, field, group)];
  selects.forEach((select, index) => {
    select.id = `${idPrefix}-${index + 1}`;
    select.setAttribute("data-character-field", "");
    if (transient) select.dataset.stateTransient = "true";
    else delete select.dataset.stateTransient;
    setUserFeatSelectOptions(select, options, placeholder);
    const extra = index >= count;
    select.dataset.userFeatExtra = extra ? "true" : "";
    select.classList.toggle("user-feat-select--extra", extra);
    select.hidden = extra && !select.value;
    select.setAttribute("aria-label", extra ? `${label} 第 ${index + 1} 格（不再生效）` : count > 1 ? `${label} ${index + 1}` : label);
  });
}

/**
 * 依這一列選的自訂專長建立或更新選擇與武器精通下拉；換了專長時清空重建（同一個專長只更新選項、保留選的值）。
 * 組被拿掉時那一行一起拿掉；組的項數、精通名額變少時，多出來的下拉保留選擇（有值的照樣顯示、標示不再生效）。
 * slots：{ saves|resistances|advantage|mastery: 至少幾格 }（讀存檔時，存檔裡的格數比目前名額多）。
 */
function syncUserFeatControls(row, slots = {}) {
  const controls = getUserFeatControls(row);
  const select = getFeatSelectFromRow(row);
  if (!controls || !select) return;
  const featId = select.value || "";
  const stored = row.dataset.userClassFeat && rememberUserClassFeatSubchoices(row)?.values;
  if (stored) {
    slots = { ...slots };
    Object.keys(stored).forEach(id => {
      const match = USER_FEAT_CONTROL_ID_PATTERN.exec(id);
      const key = match[2] || match[3];
      slots[key] = Math.max(slots[key] || 0, Number(match[4]));
    });
  }
  const rule = window.getFeatRules?.(featId);
  if (controls.dataset.featId !== featId) {
    controls.replaceChildren();
    controls.dataset.featId = featId;
  }
  // 自行管理列由 __managedFeatRows 存，自創職業列由同一能力與專長的次選擇記憶寫回原本欄位。
  const transient = !isDerivedFeatRow(row) || row.dataset.userClassFeat === "true";
  const groups = getUserFeatPickGroups(featId, row);
  // 作品暫時缺少整組選項時保留原值，等清單恢復再啟用。
  const retained = new Set([...Object.keys(slots), ...getUserFeatFields(row, "pick").map(field => field.dataset.userFeatGroup)]);
  for (const key of retained) {
    if (isUserFeatPickKey(key) && (!rule || key === "mode") && !groups.some(group => group.key === key)) {
      groups.push({ key, count: 0, label: "選項", options: [], hidden: true });
    }
  }
  const keep = new Set([...groups.map(group => group.key), "mastery"]);
  controls.querySelectorAll(":scope > [data-user-feat-line]").forEach(line => { if (!keep.has(line.dataset.userFeatLine)) line.remove(); });
  groups.forEach(group => {
    const line = getUserFeatLine(controls, group.key, group.label);
    syncUserFeatLineSelects(line, "pick", group.count, { group: group.key, idPrefix: `${select.id}-user-pick-${group.key}`, options: group.options,
      placeholder: group.placeholder || "請選擇", label: group.label, transient, slots: slots[group.key] || 0 });
    if (/^spell\d+$/u.test(group.key)) syncUserFeatSpellView(line);
    // 用不到數字的施法屬性：下拉留著（值照存），整行不顯示、不算選的值、不提醒。
    if (group.hidden) line.dataset.userFeatHidden = "true";
    else delete line.dataset.userFeatHidden;
  });
  const count = rule?.grants?.weaponMastery || 0;
  const existingMastery = getUserFeatFields(row, "mastery").length;
  if (count || existingMastery || slots.mastery) {
    const line = getUserFeatLine(controls, "mastery", "武器精通");
    const weapons = getUserFeatMasteryWeapons().map(weapon => ({ value: weapon.名稱, label: `${window.formatEquipmentName?.(weapon.名稱) ?? weapon.名稱}（${weapon.精通}）` }));
    syncUserFeatLineSelects(line, "mastery", count, { idPrefix: `${select.id}-user-mastery`, options: weapons, placeholder: "請選擇武器", label: "武器精通", transient,
      slots: slots.mastery || 0 });
    // 精通行排在玩家選的給予後面。
    controls.appendChild(line);
  }
  if (stored) controls.querySelectorAll("select[data-user-feat-field]").forEach(control => {
    const value = stored[control.id];
    if (value && control.value !== value) restoreUserFeatControlValue(control, value);
  });
  refreshUserFeatControlsVisibility(row);
  syncUserFeatChoiceExclusion();
  syncUserFeatMasteryExclusion();
}

// 給予法術（5b）玩家選的法術：下拉右邊一個「查看」（同魔法學徒），還沒選時停用。
function syncUserFeatSpellView(line) {
  const select = line.querySelector(".user-feat-line__body > select");
  if (!select) return;
  let button = line.querySelector(".user-feat-line__body > .feat-choice-view");
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "feat-choice-view";
    button.textContent = "查看";
    button.addEventListener("click", () => {
      const spell = SpellCatalog.getSpell(select.value);
      if (spell) window.quickBuild?.openSpellDetail?.(spell, button);
    });
    select.addEventListener("change", () => syncUserFeatSpellView(line));
    line.querySelector(".user-feat-line__body").appendChild(button);
  }
  const spell = SpellCatalog.getSpell(select.value);
  button.disabled = !spell;
  button.setAttribute("aria-label", spell ? `查看${SpellCatalog.getDisplayName(select.value)}的法術詳情` : "請先選擇法術");
}

// 每一行有沒有東西可看（生效中的下拉，或多出來但還有值的那格）；整塊都沒有時收起。
function refreshUserFeatControlsVisibility(row) {
  const controls = getUserFeatControls(row);
  if (!controls) return;
  controls.querySelectorAll(":scope > [data-user-feat-line]").forEach(line => {
    line.hidden = line.dataset.userFeatHidden === "true"
      || !Array.from(line.querySelectorAll(".user-feat-line__body > select")).some(select => select.dataset.userFeatExtra !== "true" || select.value);
  });
  controls.hidden = !controls.querySelector(":scope > [data-user-feat-line]:not([hidden])");
}

// 內容檔專長的每個法術名額有自己的存檔鍵，比對重複時合成一組。
function featChoiceBucket(id, group) {
  const shared = /^spell\d+$/u.test(group) && window.getFeatRules(id)?.source !== "user";
  return `${id}|${shared ? "spells" : group}`;
}

// 同一項不能選重複的值：同一個專長每一格、同一項的下拉，已被其他下拉選走的選項停用（自己選的那個照常可選）。
function syncUserFeatChoiceExclusion() {
  const buckets = new Map();
  document.querySelectorAll("#feats-area > .form-row [data-user-feat-controls] select[data-user-feat-field=\"pick\"]").forEach(select => {
    // 施法屬性和單選模式每一格各選各的，可以一樣。
    const id = select.closest("[data-user-feat-controls]").dataset.featId;
    const group = select.dataset.userFeatGroup;
    if (!isUserFeatSelectShown(select) || group === "spellAbility" || (group === "mode" && !window.getFeatRules(id)?.modePick?.unique)) return;
    const key = featChoiceBucket(id, group);
    buckets.set(key, [...(buckets.get(key) || []), select]);
  });
  buckets.forEach(selects => selects.forEach(select => {
    const taken = new Set(selects.filter(other => other !== select).map(other => other.value).filter(Boolean));
    if (select.dataset.userFeatGroup === "saves" && window.getFeatRules(select.closest("[data-user-feat-controls]").dataset.featId)?.grants?.saves?.untrainedOnly) {
      const granted = window.getClassFeatureSaves?.();
      for (const option of select.options) {
        if (granted?.has(option.value) || document.getElementById("prof-" + option.value)?.checked) taken.add(option.value);
      }
    }
    Array.from(select.options).forEach(option => { option.disabled = Boolean(option.value) && taken.has(option.value) && option.value !== select.value; });
  }));
}

// 同一把武器只能選一次精通：其他精通下拉（職業的與其他自訂專長列）已選的武器停用。
function syncUserFeatMasteryExclusion() {
  const classPicks = typeof getWeaponMasteryPickControls === "function"
    ? getWeaponMasteryPickControls().filter(select => !isClassPickSlotHidden(select)) : [];
  const userPicks = Array.from(document.querySelectorAll("#feats-area > .form-row [data-user-feat-controls] select[data-user-feat-field=\"mastery\"]"))
    .filter(isUserFeatSelectShown);
  userPicks.forEach(select => {
    const taken = new Set([...classPicks, ...userPicks].filter(other => other !== select).map(other => other.value).filter(Boolean));
    Array.from(select.options).forEach(option => { option.disabled = Boolean(option.value) && taken.has(option.value) && option.value !== select.value; });
  });
}

// 玩家選的語言和已經會的語言重複：角色卡的語言欄位（語言 1、2、職業的額外語言，sheet-proficiencies.js 的 getSheetLanguageEntries），
// 或其他效果來源給的語言（同一個專長的其他格由「和…重複」的提醒處理，這裡不算）。回傳重複的地方（「語言 2」「通曉語言（專長）」），沒有是空字串。
function getUserFeatLanguageConflict(row, value) {
  if (!value) return "";
  const sheet = (window.getSheetLanguageEntries?.() || []).find(entry => entry.value === value);
  if (sheet) return sheet.place;
  const featId = getFeatSelectFromRow(row)?.value || "";
  const other = (window.getActiveEffectSources?.() || []).find(entry => entry.row !== row && entry.source?.id !== featId
    && Array.isArray(entry.effects?.languages) && entry.effects.languages.includes(value));
  return other ? window.formatEffectSourceLabel(other.source) : "";
}

// 專長方框裡、整排下拉下面的提醒（只提醒，不擋、不改）：玩家選的語言已經會了。
function syncUserFeatLanguageWarnings() {
  document.querySelectorAll("#feats-area > .form-row").forEach((row) => {
    const controls = getUserFeatControls(row);
    if (!controls) return;
    const messages = getUserFeatFields(row, "pick", "languages").filter(select => isUserFeatSelectShown(select) && select.value && !isUserFeatValueStale(select))
      .map(select => [select, getUserFeatLanguageConflict(row, select.value)]).filter(([, place]) => place)
      .map(([select, place]) => `⚠ ${select.selectedOptions[0].textContent}已經會了（${place}），請改選。`);
    let warning = controls.querySelector(":scope > .user-feat-controls__warn");
    if (!messages.length) {
      warning?.remove();
      return;
    }
    if (!warning) {
      warning = document.createElement("p");
      warning.className = "user-feat-controls__warn";
      warning.setAttribute("role", "status");
    }
    warning.textContent = messages.join("\n");
    controls.appendChild(warning);
  });
}

/**
 * 這一列專長方框裡選的值（user-content.js 的 getActiveFeatEffectSources 讀，經 getActiveEffectSources() 給讀取端）：
 * picks（{ saves|resistances|advantage: [值…] }，只算顯示中、不是「已不在清單」的值）與顯示中的精通武器。
 */
function getUserFeatRowChoice(row) {
  const picks = {};
  getUserFeatFields(row, "pick").filter(select => isUserFeatSelectShown(select) && select.value && !isUserFeatValueStale(select)).forEach(select => {
    (picks[select.dataset.userFeatGroup] ||= []).push(select.value);
  });
  return {
    picks,
    masteries: getUserFeatFields(row, "mastery").filter(select => isUserFeatSelectShown(select) && !isUserFeatValueStale(select))
      .map(select => select.value).filter(Boolean)
  };
}

// 存檔用（自行管理的列）：有選才寫；每組依下拉順序（中間沒選的寫空字串，結尾的空字串去掉）。
function readUserFeatRowValues(row) {
  const trimEnd = list => {
    const copy = [...list];
    while (copy.length && !copy[copy.length - 1]) copy.pop();
    return copy;
  };
  const picks = {};
  getUserFeatFields(row, "pick").forEach(select => { (picks[select.dataset.userFeatGroup] ||= []).push(select.value); });
  Object.keys(picks).forEach(group => {
    picks[group] = trimEnd(picks[group]);
    if (!picks[group].length) delete picks[group];
  });
  const masteries = trimEnd(getUserFeatFields(row, "mastery").map(select => select.value));
  return { ...(Object.keys(picks).length ? { userPicks: picks } : {}), ...(masteries.length ? { userMasteries: masteries } : {}) };
}

// 存檔的 userPicks：{ saves|languages|resistances|advantage: [字串…] }（每項最多 30 個），其他形狀丟掉。
function normalizeUserFeatPickValues(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value).filter(([key, list]) => isUserFeatPickKey(key) && Array.isArray(list) && list.length)
    .map(([key, list]) => [key, list.slice(0, 30).map(item => typeof item === "string" ? item : "")]);
  return entries.length ? Object.fromEntries(entries) : null;
}

function applyUserFeatRowValues(row, values = {}) {
  const picks = normalizeUserFeatPickValues(values.userPicks) || {};
  // 存檔裡的格數比目前名額多（改少之前存的）時，那幾格也建出來，有值的照樣顯示、標示不再生效。
  const masteries = Array.isArray(values.userMasteries) ? values.userMasteries : [];
  syncUserFeatControls(row, { ...Object.fromEntries(Object.entries(picks).map(([key, list]) => [key, list.length])), mastery: masteries.length });
  const groups = new Set(getUserFeatFields(row, "pick").map(select => select.dataset.userFeatGroup));
  groups.forEach(group => getUserFeatFields(row, "pick", group).forEach((select, index) => restoreUserFeatControlValue(select, picks[group]?.[index])));
  getUserFeatFields(row, "mastery").forEach((select, index) => restoreUserFeatControlValue(select, values.userMasteries?.[index]));
  // 給予法術：選的法術讀進來後，施法屬性那一行要不要出現再算一次。
  if (window.UserContent?.getFeatSpellPickGroups?.(getFeatSelectFromRow(row)?.value || "").length) syncUserFeatControls(row);
  syncUserFeatChoiceExclusion();
  syncUserFeatMasteryExclusion();
  updateUserFeatRowDescription(row);
}

// 專長說明的 {豁免}、{抗性}、{優勢} 與「給予」代入這一格選的值。
function updateUserFeatRowDescription(row) {
  const select = getFeatSelectFromRow(row);
  const desc = row?.querySelector?.(":scope > .output");
  if (select?.id && desc?.id && window.getFeatRules?.(select.value)?.source === "user") updateFeatDesc(select.id, desc.id);
}

function handleUserFeatControlChange(row) {
  window.UserContent?.invalidateGrants?.();
  // 選的法術改了：施法屬性那一行要不要出現跟著重算（給予法術，5b）。
  if (window.UserContent?.getFeatSpellPickGroups?.(getFeatSelectFromRow(row)?.value || "").length) syncUserFeatControls(row);
  syncUserFeatChoiceExclusion();
  syncUserFeatMasteryExclusion();
  updateUserFeatRowDescription(row);
  // 職業的武器精通選單也避開專長列已選的武器（class-features-ui.js）。
  if (typeof syncClassPickChoices === "function") syncClassPickChoices();
  refreshFeatDerivedEffects();
  window.updateWeaponMasteryBadges?.();
  if (typeof updateClassFeatureChoiceReminder === "function") updateClassFeatureChoiceReminder();
  scheduleSaveAllFields();
}

/**
 * 缺項提醒：可用的自訂專長列，玩家選的給予還沒選完（或選的值已不在清單、和其他格重複、項數變少後多出來的那格還有值）、
 * 武器精通沒選完或和其他精通重複。
 * 開頭寫專長列的位置（「４級專長的多才多藝：…」，字樣是專長列的標題，由 getDerivedFeatRowLabel／「專長N」產生），
 * 同一個可重複專長在兩格時分得出是哪一格。
 */
// 專長列的位置文字（「４級專長（武僧）」）：兼職時職業名是第二行的 span，讀完整標題 featRowTitle。
function featRowPlace(row) {
  const label = row.querySelector(".feat-row-head label");
  return (label?.dataset.featRowTitle || label?.textContent || "").trim();
}

// 專長可以重複取得。休息時仍使用各格原有的下拉和存檔鍵。
function getFeatRestModeGroups() {
  if (window.SHARE_MODE === true || !document.querySelector('#feats-area select[data-user-feat-group="mode"]')) return [];
  return getFeatUsageEntries().flatMap(({ usable, row, value }) => {
    const group = usable && window.getFeatRules?.(value)?.modePick;
    if (!group || !["rest", "longRest"].includes(group.changeOn)) return [];
    const select = getUserFeatFields(row, "pick", "mode")[0];
    if (!select || select.disabled || isUserFeatValueStale(select)) return [];
    return [{ key: select.id, label: [featRowPlace(row), window.getFeatName(value)].filter(Boolean).join("・"),
      type: "select", when: group.changeOn === "rest" ? "either" : "longRest", value: select.value,
      choices: Array.from(select.options).filter(option => !option.disabled && !option.hidden)
        .map(option => ({ value: option.value, label: option.textContent })) }];
  });
}

function getUserFeatChoiceIssues() {
  const issues = [];
  const classMasteries = typeof getWeaponMasteryPickControls === "function"
    ? getWeaponMasteryPickControls().filter(select => !isClassPickSlotHidden(select)).map(select => select.value).filter(Boolean) : [];
  // 自訂專長，加上有給予法術玩家選的內容檔專長（異獸之友的施法屬性）。
  const entries = getFeatUsageEntries().filter(entry => entry.usable && (window.getFeatRules?.(entry.value)?.source === "user" || window.getFeatRules?.(entry.value)?.grants?.weaponMastery || getUserFeatPickGroups(entry.value, entry.row).length));
  const characterLevel = Math.max(Number(window.getCharacterTotalLevel?.()) || 0, 1);
  const userMasteries = entries.flatMap(entry => getUserFeatRowChoice(entry.row).masteries);
  // 同一個專長、同一項在各格選的值（找重複用）：[{ value, select, place }]，place 是專長列的標題（「８級專長」）。
  const placeOf = row => featRowPlace(row);
  const groupValues = new Map();
  entries.forEach(entry => getUserFeatFields(entry.row, "pick").filter(isUserFeatSelectShown).forEach(select => {
    if (!select.value) return;
    const key = featChoiceBucket(entry.value, select.dataset.userFeatGroup);
    groupValues.set(key, [...(groupValues.get(key) || []), { value: select.value, select, place: placeOf(entry.row), row: entry.row }]);
  }));
  entries.forEach(entry => {
    const rule = window.getFeatRules(entry.value);
    const place = featRowPlace(entry.row);
    const lead = `${place ? `${place}的` : ""}${window.getFeatName(entry.value)}：`;
    const base = { tab: "basic", selector: "#feats-area", expandFeatSelector: `#${entry.select.id}` };
    const target = select => ({ highlightSelector: `#${select.id}`, focusSelector: `#${select.id}` });
    // 項數變少後多出來、還有值的那格：不算數，提醒改回「請選擇」。
    const extraIssues = (fields, label, count) => fields.filter(isUserFeatSelectExtra).forEach(select => issues.push({ ...base, ...target(select),
      message: `${lead}${label}只選 ${count} 項，第 ${fields.indexOf(select) + 1} 格的「${select.selectedOptions[0].textContent}」不再生效，請改回「請選擇」。` }));
    // 給予法術的列取得等級還沒到時不提醒（下拉照樣在，可以先選）。
    getUserFeatPickGroups(entry.value, entry.row).filter(group => !group.hidden && (group.minLevel || 0) <= characterLevel).forEach(group => {
      const all = getUserFeatFields(entry.row, "pick", group.key);
      const selects = all.filter(isUserFeatSelectShown);
      const stale = selects.find(isUserFeatValueStale);
      const missing = selects.filter(select => !select.value);
      if (stale) issues.push({ ...base, message: group.key === "mode" ? `${lead}原選項已移除，請重新選擇。`
        : `${lead}選的${group.label}「${stale.selectedOptions[0].textContent.replace(USER_FEAT_STALE_SUFFIX.pick, "")}」已不在清單，請重選。`, ...target(stale) });
      else if (missing.length && !group.optional) {
        const done = selects.length - missing.length;
        issues.push({ ...base, message: selects.length > 1 ? `${lead}${group.label}尚未選完（${done}/${selects.length}）。` : `${lead}${group.label}尚未選擇。`,
          highlightSelector: missing.map(select => `#${select.id}`).join(", "), focusSelector: `#${missing[0].id}` });
      }
      // 既有資料選了重複的值：保留，提醒改選。
      // 寫出是和哪一格重複（同一格的兩個下拉選了一樣的值時寫「同一格」）。
      const others = select => (groupValues.get(featChoiceBucket(entry.value, group.key)) || []).filter(item => item.value === select.value && item.select !== select);
      const duplicate = group.key === "spellAbility" || (group.key === "mode" && !group.unique) ? null : selects.find(select => select.value && others(select).length);
      if (duplicate) {
        const other = others(duplicate)[0];
        const where = other.row === entry.row ? "同一格的另一個下拉" : other.place || "其他格";
        issues.push({ ...base, message: `${lead}${group.label}「${duplicate.selectedOptions[0].textContent}」和${where}重複，請改選。`, ...target(duplicate) });
      }
      // 選的語言已經會了（角色卡的語言欄位或其他來源）：保留，提醒改選。
      if (group.key === "languages") {
        const known = selects.find(select => select.value && !isUserFeatValueStale(select) && getUserFeatLanguageConflict(entry.row, select.value));
        if (known) {
          issues.push({ ...base, ...target(known),
            message: `${lead}選的語言「${known.selectedOptions[0].textContent}」已經會了（${getUserFeatLanguageConflict(entry.row, known.value)}），請改選。` });
        }
      }
      extraIssues(all, group.label, group.count);
    });
    // 整項改成固定或拿掉了：方框裡已經沒有那一行，不提醒（值留在存檔裡，之後改回玩家選時帶回）。
    const count = rule.grants?.weaponMastery || 0;
    const masteries = getUserFeatFields(entry.row, "mastery").slice(0, count);
    const missing = masteries.find(select => !select.value || isUserFeatValueStale(select));
    if (count && missing) issues.push({ ...base,
      message: `${lead}武器精通尚未選完（${masteries.filter(select => select.value && !isUserFeatValueStale(select)).length}/${count}）。`,
      highlightSelector: masteries.map(select => `#${select.id}`).join(", "), focusSelector: `#${missing.id}` });
    // 既有資料兩邊選了同一把武器：保留兩邊的值，提醒改選。
    const duplicate = masteries.find(select => select.value && (classMasteries.includes(select.value)
      || userMasteries.filter(name => name === select.value).length > 1));
    if (duplicate) issues.push({ ...base, message: `${lead}武器精通「${duplicate.value}」和其他精通重複，請改選。`,
      highlightSelector: `#${duplicate.id}`, focusSelector: `#${duplicate.id}` });
    extraIssues(getUserFeatFields(entry.row, "mastery"), "武器精通", count);
  });
  // 異獸之友的夥伴：資料找不到、不符合條件、超過 CR 上限（5b）。
  issues.push(...getBeastCompanionIssues());
  return issues;
}

// ── 異獸之友（5b，規劃 21.27 第 14～22 項）：專長列的「異獸夥伴」區塊與挑選視窗 ──
// #beastCompanion 只存生物 ID。資料暫缺、降級或不再符合條件時保留原值並標示。
const BEAST_FRIEND_FEAT_ID = "異獸之友";
const BEAST_COMPANION_FIELD = "beastCompanion";
const getBeastCompanionRow = id => {
  const row = id && window.BestiaryCatalog?.getRowForTabletop(id);
  // 和原挑選清單一致，內建的法術召喚物不在清單內。自創生物改成召喚物時仍要提示不符合條件。
  return row && (!row.summon || row.user) ? row : null;
};

// 拿掉專長或夥伴不再符合條件時保留 ID，不自動清除。
function getBeastCompanionState() {
  const id = String(document.getElementById(BEAST_COMPANION_FIELD)?.value || "").trim();
  const active = getFeatUsageEntries().some(entry => entry.usable && entry.value === BEAST_FRIEND_FEAT_ID);
  const rule = window.getFeatRules?.(BEAST_FRIEND_FEAT_ID)?.companion;
  const criteria = rule && window.getBeastCompanionCriteria(rule, Number(window.getCharacterTotalLevel?.()) || 0);
  const row = getBeastCompanionRow(id);
  return { id, active, row, criteria, missing: Boolean(id) && !row, ...(row && criteria ? criteria.assess(row) : {}) };
}

function setBeastCompanion(id) {
  const input = document.getElementById(BEAST_COMPANION_FIELD);
  if (!input || window.SHARE_MODE === true || input.value === id) return;
  input.value = id;
  syncBeastCompanionBlocks();
  if (typeof updateClassFeatureChoiceReminder === "function") updateClassFeatureChoiceReminder();
  scheduleSaveAllFields();
}

const beastCompanionMeta = row => {
  const labels = window.BestiaryCatalog?.labels || {};
  const describe = (values, names) => [].concat(values).map(key => names?.[key] || key).join("或");
  return `CR ${row.cr}・${describe(row.size, labels.SIZE)}${describe(row.type, labels.TYPE)}${row.mm ? "・MM" : ""}`;
};

function createBeastCompanionElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 私人包已附完整資料卡，不必等 SRD 資料載入。
async function fillBeastCompanionCard(target, row) {
  target.replaceChildren(createBeastCompanionElement("p", "beast-companion__loading", "載入資料卡…"));
  try {
    const catalog = window.BestiaryCatalog;
    if (!row.mm) await catalog.load();
    const html = catalog.renderCard(catalog.getForTabletop(row.id));
    const body = createBeastCompanionElement("div", "spell-version__srd-body");
    // 資料卡由怪物資料庫的結構產生（bestiary.js，文字已跳脫），不是使用者輸入。
    if (html) {
      body.innerHTML = html;
      // 法術、狀態、生物、裝備連結（bestiary-viewer.js）。
      window.BestiaryViewer?.decorateCard(body, false, row.mm, true);
    } else body.textContent = "找不到這隻生物的資料。";
    target.replaceChildren(body);
  } catch (_error) {
    target.replaceChildren(createBeastCompanionElement("p", "beast-companion__loading", "資料卡載入失敗，請檢查網路後再試一次。"));
  }
}

// 名字按鈕：在原地展開／收起資料卡。
function createBeastCompanionNameButton(row, card) {
  const button = createBeastCompanionElement("button", "beast-companion__name", row.name);
  button.type = "button";
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-label", `${row.name}的資料卡`);
  button.addEventListener("click", () => {
    const open = card.hidden;
    card.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open && !card.childElementCount) void fillBeastCompanionCard(card, row);
  });
  return button;
}

function beastCompanionKindText({ maxIntelligence, excludeEvil, excludeSwarms }) {
  return [`智力 ${maxIntelligence} 以下`, excludeEvil && "不是邪惡", excludeSwarms && "不是集群"].filter(Boolean).join("、");
}

function beastCompanionConditionText(criteria) {
  const next = criteria.next.map(step => `${step.level} 級起 CR ${step.cr}`).join("、");
  return [`${beastCompanionKindText(criteria)}、CR ${criteria.cap} 以下`, `（角色 ${criteria.level} 級${next ? `；${next}` : ""}）`];
}

// 專長列的「異獸夥伴」區塊（放在專長方框裡、玩家選的下拉下面）。只放在第一個選了而且可用的異獸之友那一格。
function renderBeastCompanionBlock(row) {
  const desc = row.querySelector(":scope > .output");
  if (!desc) return;
  const state = getBeastCompanionState();
  const copy = window.getFeatText(BEAST_FRIEND_FEAT_ID)?.companion;
  if (!state.criteria || !copy) return;
  const section = createBeastCompanionElement("section", "beast-companion");
  section.dataset.beastCompanion = "true";
  section.appendChild(createBeastCompanionElement("h4", "beast-companion__title", "異獸夥伴"));
  const [condition, levels] = beastCompanionConditionText(state.criteria);
  const lead = createBeastCompanionElement("p", "beast-companion__condition", "從");
  lead.append(createBeastCompanionElement("strong", "", condition), document.createTextNode(`的生物挑一隻${levels}。${copy.guidance}`));
  section.appendChild(lead);
  const current = createBeastCompanionElement("div", "beast-companion__current");
  current.appendChild(createBeastCompanionElement("span", "beast-companion__label", "目前夥伴："));
  const card = createBeastCompanionElement("div", "beast-companion__card");
  card.hidden = true;
  if (state.row) current.append(createBeastCompanionNameButton(state.row, card), createBeastCompanionElement("span", "beast-companion__meta", beastCompanionMeta(state.row)));
  else current.appendChild(createBeastCompanionElement("span", "beast-companion__meta", state.missing ? "找不到的生物" : "還沒有"));
  const share = window.SHARE_MODE === true;
  if (!share) {
    const pick = createBeastCompanionElement("button", "beast-companion__button", state.id ? "換一隻" : "挑選夥伴");
    pick.type = "button";
    pick.dataset.beastCompanionPick = "true";
    pick.addEventListener("click", () => openBeastCompanionPicker(pick));
    current.appendChild(pick);
    if (state.id) {
      const clear = createBeastCompanionElement("button", "beast-companion__button", "解除");
      clear.type = "button";
      clear.dataset.beastCompanionClear = "true";
      clear.addEventListener("click", () => setBeastCompanion(""));
      current.appendChild(clear);
    }
  }
  section.appendChild(current);
  const warning = getBeastCompanionWarning(state);
  if (warning) section.appendChild(createBeastCompanionElement("p", "beast-companion__warn", `⚠ ${warning}`));
  section.appendChild(card);
  const rules = createBeastCompanionElement("ul", "beast-companion__rules");
  copy.notes.forEach(({ name: title, text }) => {
    const item = createBeastCompanionElement("li");
    item.append(createBeastCompanionElement("strong", "", `${title}：`), document.createTextNode(text));
    rules.appendChild(item);
  });
  section.appendChild(rules);
  desc.appendChild(section);
}

// 提示文字（區塊的黃色提示與缺項提醒共用）；沒有問題時空字串。
function getBeastCompanionWarning(state) {
  if (state.missing && window.BestiaryCatalog?.isMMId(state.id)) return "這台裝置找不到夥伴的 MM 資料，已保留選擇。補回內容包後就能查看。";
  if (state.missing) return "找不到這隻夥伴的資料（可能是這台裝置沒有的自創生物，或已經刪除），已保留選擇；要改的話按「換一隻」或「解除」。";
  if (state.unfit) return `${state.row.name}不符合夥伴的條件（${beastCompanionKindText(state.criteria)}）。照專長規則羈絆已結束：請改選，或和 DM 確認。`;
  if (state.over) {
    const level = state.requiredLevel;
    return `${state.row.name}是 CR ${state.row.cr}，超過目前上限 CR ${state.criteria.cap}${level ? `（${level} 級起才能選）` : ""}。照專長規則羈絆已結束：請改選，或和 DM 確認。`;
  }
  return "";
}

/** 專長列的異獸夥伴區塊：拿掉舊的，放在第一個選了而且可用的異獸之友那一格（updateFeatDesc 之後、讀檔之後、等級改變時重畫）。 */
function syncBeastCompanionBlocks() {
  document.querySelectorAll("#feats-area [data-beast-companion]").forEach(block => block.remove());
  const entry = getFeatUsageEntries().find(item => item.usable && item.value === BEAST_FRIEND_FEAT_ID);
  if (entry?.row) renderBeastCompanionBlock(entry.row);
}
window.syncBeastCompanionBlocks = syncBeastCompanionBlocks;

/** 缺項提醒：夥伴的資料找不到、不符合條件或超過目前的 CR 上限（保留選擇，提醒改選）。沒有夥伴不提醒（要不要找夥伴由玩家與 DM 決定）。 */
function getBeastCompanionIssues() {
  const state = getBeastCompanionState();
  const warning = state.active ? getBeastCompanionWarning(state) : "";
  if (!warning) return [];
  const entry = getFeatUsageEntries().find(item => item.usable && item.value === BEAST_FRIEND_FEAT_ID);
  const message = state.missing ? "異獸之友：找不到夥伴的資料，已保留選擇；請換一隻或解除。"
    : state.unfit ? `異獸之友：夥伴${state.row.name}不符合條件，請改選或和 DM 確認。`
      : `異獸之友：夥伴${state.row.name}是 CR ${state.row.cr}，超過目前上限 CR ${state.criteria.cap}，請改選或和 DM 確認。`;
  return [{ tab: "basic", selector: "#feats-area", expandFeatSelector: entry ? `#${entry.select.id}` : "", highlightSelector: "#feats-area [data-beast-companion]",
    focusSelector: "#feats-area [data-beast-companion-pick]", message }];
}

// 挑選視窗：怪物資料查詢視窗的挑選模式（bestiary-viewer.js；規劃 21.27 第 17 項、21.28）：只列符合條件的，每列「選擇」，
// 上方說明條件；超過上限或不符合條件的目前夥伴列在最後一組、不能選。
async function openBeastCompanionPicker(trigger = null) {
  if (window.SHARE_MODE === true || !window.BestiaryCatalog || !window.BestiaryViewer) return;
  const state = getBeastCompanionState();
  if (!state.criteria) return;
  const [condition, levels] = beastCompanionConditionText(state.criteria);
  const banner = document.createDocumentFragment();
  const guidance = window.getFeatText(BEAST_FRIEND_FEAT_ID).companion.guidance;
  banner.append("清單只列出", createBeastCompanionElement("strong", "", condition), `的生物${levels}。${guidance}`);
  const extra = [];
  if (state.row && (state.over || state.unfit)) {
    const level = state.over ? state.requiredLevel : null;
    extra.push({ row: state.row, title: state.over ? "目前的夥伴（超過上限）" : "目前的夥伴（不符合條件）",
      note: level ? `${level} 級起` : state.unfit ? "不符合條件" : "" });
  }
  const chosen = await window.BestiaryViewer.openPicker({
    title: "挑選異獸夥伴",
    tabletop: true,
    banner,
    trigger,
    eligible: row => state.criteria.assess(row).eligible,
    crCap: state.criteria.cap,
    currentId: state.id,
    currentLabel: "目前夥伴",
    extra
  });
  if (typeof chosen === "string" && chosen) setBeastCompanion(chosen);
}

/** 跑團「指揮夥伴」按鈕的說明下方：夥伴名稱與資料卡（tabletop-actions.js 讀）；沒有夥伴時一句提示。回傳元素。 */
function createBeastCompanionTabletopCard() {
  const state = getBeastCompanionState();
  const wrap = createBeastCompanionElement("div", "beast-companion beast-companion--tabletop");
  wrap.dataset.beastCompanionTabletop = "true";
  if (!state.row) {
    wrap.appendChild(createBeastCompanionElement("p", "beast-companion__meta", state.missing ? "找不到夥伴的資料（已保留選擇）。" : "還沒有夥伴，到角色卡的專長選。"));
    return wrap;
  }
  const head = createBeastCompanionElement("p", "beast-companion__current");
  head.append(createBeastCompanionElement("strong", "", `夥伴：${state.row.name}`), createBeastCompanionElement("span", "beast-companion__meta", beastCompanionMeta(state.row)));
  const warning = getBeastCompanionWarning(state);
  const card = createBeastCompanionElement("div", "beast-companion__card");
  wrap.append(head, ...(warning ? [createBeastCompanionElement("p", "beast-companion__warn", `⚠ ${warning}`)] : []), card);
  void fillBeastCompanionCard(card, state.row);
  return wrap;
}
window.createBeastCompanionTabletopCard = createBeastCompanionTabletopCard;
