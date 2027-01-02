const SEARCH_EXPERT_SKILLS = new Set(["洞悉", "調查", "察覺"]);

// 在綁定檢定事件和還原角色前建立一次。HTML 只安排欄位位置，技能名稱仍沿用舊存檔的 ID。
function buildSkillGrid() {
  const template = document.getElementById("skill-cell-template");
  const skills = Object.entries(CoreRules.skills);
  for (const stack of document.querySelectorAll(".skill-grid [data-skill-abilities]")) {
    for (const ability of stack.dataset.skillAbilities.split(" ")) {
      const rows = skills.filter(([, id]) => id === ability);
      if (!rows.length) continue;
      const label = CoreRules.abilities[ability];
      const group = document.createElement("div");
      group.className = "skill-group";
      group.innerHTML = '<h4 class="skill-group-heading"><span></span><span class="skill-group-mod"></span></h4>';
      group.querySelector("span").textContent = label;
      group.querySelector(".skill-group-mod").dataset.ability = ability;
      for (const [skill] of rows) {
        const cell = template.content.firstElementChild.cloneNode(true);
        const tip = cell.querySelector(".skill-tip");
        tip.dataset.skill = skill;
        tip.textContent = skill;
        cell.querySelector(".skill-ability").textContent = `(${label})`;
        for (const box of cell.querySelectorAll("[data-rank-kind]")) {
          const kind = box.dataset.rankKind;
          box.id = `${kind}-${skill}`;
          box.dataset.skillRank = skill;
          box.setAttribute("aria-label", `${skill} ${kind === "exp" ? "專精" : "熟練"}`);
        }
        cell.querySelector('[data-calculation="skill"]').id = "skill-" + skill;
        group.append(cell);
      }
      stack.append(group);
    }
  }
}
buildSkillGrid();

// 語言清單在 sheet-utils.js（BASE_LANGUAGE_OPTIONS、RARE_LANGUAGE_OPTIONS）；職業額外語言的選單在稀有語言前加一行標題。
const EXTRA_LANGUAGE_OPTIONS = [
  { value: "", label: "↓稀有語言↓", disabled: true },
  ...RARE_LANGUAGE_OPTIONS.map(({ value, label }) => ({ value, label }))
];

// 基本語言下拉：標準語言，加上種族可以開放的稀有語言（平時隱藏停用，見 updateBaseLanguageOptions()），最後是「自填…」。在讀檔套用之前產生。
// 自填（規劃 21.23、21.24）：下拉值 custom，名稱寫在下面的 language<n>-custom（≤8 字，一般欄位，三條存檔路都帶）；
// 換回清單語言時清掉文字；選了「自填…」沒打字＝還沒選。舊版網站讀到 custom 時下拉沒有這個值，變回「請選擇」。
// 格數（#base-language-count）預設 2、可調 0～10，第 3 格起由第 1 格複製。收起的格子留在頁面上照常存檔，
// 但不算角色的語言：提醒、重複、跑團、分享與 PDF 一律經 getActiveBaseLanguageIds() 或 getStateBaseLanguages()。
const CUSTOM_LANGUAGE_VALUE = "custom";
const BASE_LANGUAGE_DEFAULT_COUNT = 2;
const BASE_LANGUAGE_MAX_COUNT = 10;
const getBaseLanguageFields = () => [...document.querySelectorAll(".language-base-grid > .language-field")];
const getBaseLanguageIds = () => getBaseLanguageFields().map(field => field.querySelector("select").id);
// 舊檔沒有格數，當成 2 格。
function normalizeBaseLanguageCount(value) {
  const text = String(value ?? "").trim();
  return /^\d+$/u.test(text) && Number(text) <= BASE_LANGUAGE_MAX_COUNT ? Number(text) : BASE_LANGUAGE_DEFAULT_COUNT;
}
const getBaseLanguageCount = () => normalizeBaseLanguageCount(document.getElementById("base-language-count")?.value);
const getActiveBaseLanguageIds = () => getBaseLanguageIds().slice(0, getBaseLanguageCount());
window.getActiveBaseLanguageIds = getActiveBaseLanguageIds;

getBaseLanguageIds().forEach((id) => {
  const select = document.getElementById(id);
  select.add(new Option("-- 請選擇 --", ""));
  BASE_LANGUAGE_OPTIONS.forEach(({ value, label }) => select.add(new Option(label, value)));
  RARE_LANGUAGE_OPTIONS.filter(option => option.raceOption).forEach(({ value, label }) => {
    const option = new Option(label, value);
    option.dataset.raceLanguage = "";
    option.hidden = true;
    option.disabled = true;
    select.add(option);
  });
  select.add(new Option("自填…", CUSTOM_LANGUAGE_VALUE));
});

// 自訂內容的語言給予不含盜賊黑話、德魯伊語（規劃 21.10）。職業的語言選擇另依內容檔。
const GRANT_LANGUAGE_EXCLUDED = new Set(["thieves-cant", "druidic"]);
window.getGrantLanguageOptions = () => [...BASE_LANGUAGE_OPTIONS, ...EXTRA_LANGUAGE_OPTIONS]
  .filter(option => option.value && !GRANT_LANGUAGE_EXCLUDED.has(option.value)).map(({ value, label }) => ({ value, label }));
// 自己寫的語言名稱（語言 1、2 的自填、給予的 languageNames）比對用的值：和清單語言的中文名稱相同時是那種語言的代號，
// 否則是「name:名稱」（只在記憶體比對，不進存檔）；空字串是沒有。
const CUSTOM_LANGUAGE_KEY_PREFIX = "name:";
function getLanguageKeyForName(name) {
  const text = String(name ?? "").trim();
  if (!text) return "";
  return [...BASE_LANGUAGE_OPTIONS, ...RARE_LANGUAGE_OPTIONS].find(option => option.label === text)?.value || `${CUSTOM_LANGUAGE_KEY_PREFIX}${text}`;
}
window.getLanguageKeyForName = getLanguageKeyForName;
const getLanguageLabel = id => String(id).startsWith(CUSTOM_LANGUAGE_KEY_PREFIX) ? String(id).slice(CUSTOM_LANGUAGE_KEY_PREFIX.length)
  : [...BASE_LANGUAGE_OPTIONS, ...EXTRA_LANGUAGE_OPTIONS].find(option => option.value === id)?.label || id;

// 基本語言欄位目前的值（比對用）：清單語言是代號，「自填…」是 getLanguageKeyForName(打的字)；沒選或自填沒打字是空字串。
function getBaseLanguageValue(id) {
  const value = document.getElementById(id)?.value || "";
  return value === CUSTOM_LANGUAGE_VALUE ? getLanguageKeyForName(document.getElementById(`${id}-custom`)?.value) : value;
}

// 從存檔資料讀目前生效的基本語言（匯出用，不看畫面）：[{ id, value, label }]，沒選、沒打字與收起的格子不列。
// value 同 getBaseLanguageValue()，依它去重；label 是語言清單的名稱或玩家打的字。
function getStateBaseLanguages(state) {
  return Array.from({ length: normalizeBaseLanguageCount(state?.["base-language-count"]) }, (_, index) => `language${index + 1}`).flatMap(id => {
    const raw = String(state?.[id] ?? "").trim();
    const value = raw === CUSTOM_LANGUAGE_VALUE ? getLanguageKeyForName(state[`${id}-custom`]) : raw;
    return value ? [{ id, value, label: getLanguageLabel(value) }] : [];
  });
}
window.getStateBaseLanguages = getStateBaseLanguages;

// 自填的文字框：選了「自填…」才顯示（計數「N／8」），換回清單語言時清掉文字；名稱和其他語言欄位重複時下面一行提醒（只提醒，不擋）。
function syncCustomLanguageFields({ clearHidden = false } = {}) {
  const entries = getSheetLanguageEntries();
  const active = getActiveBaseLanguageIds();
  getBaseLanguageIds().forEach((id, index) => {
    const select = document.getElementById(id);
    const input = document.getElementById(`${id}-custom`);
    const wrap = input?.closest(".language-custom");
    if (!select || !input || !wrap) return;
    const custom = select.value === CUSTOM_LANGUAGE_VALUE;
    if (!custom && clearHidden && input.value) input.value = "";
    wrap.hidden = !custom;
    const count = wrap.querySelector(".language-custom__count");
    if (count) count.textContent = `${Array.from(input.value).length}／${input.maxLength}`;
    const warning = select.closest(".language-field")?.querySelector(".language-custom__warning");
    if (!warning) return;
    const key = custom && active.includes(id) ? getBaseLanguageValue(id) : "";
    const place = `語言 ${index + 1}`;
    const other = key ? entries.find(entry => entry.value === key && entry.place !== place) : null;
    warning.textContent = other ? `⚠ ${getLanguageLabel(key)}和「${other.place}」重複，請改選其中一個。` : "";
    warning.hidden = !other;
  });
}
function bindBaseLanguageField(field) {
  field.querySelector("select").addEventListener("change", () => syncCustomLanguageFields({ clearHidden: true }));
  field.querySelector("input").addEventListener("input", () => {
    syncCustomLanguageFields();
    scheduleRollModeMarks();
  });
}

function createBaseLanguageField(number) {
  const grid = document.querySelector(".language-base-grid");
  const field = grid.firstElementChild.cloneNode(true);
  const [label, select, input] = ["label", "select", "input"].map(tag => field.querySelector(tag));
  const id = `language${number}`;
  label.htmlFor = id;
  label.textContent = `語言 ${number}`;
  select.id = id;
  input.id = `${id}-custom`;
  input.setAttribute("aria-label", `語言 ${number} 自填的語言名稱`);
  for (const control of [select, input]) {
    delete control.dataset.autosaveBound;
    control.value = "";
  }
  bindBaseLanguageField(field);
  grid.appendChild(field);
  if (typeof setupAutoSave === "function") setupAutoSave(field);
}

// 頁面上要有幾格（至少 2 格）。收起的格子也算在內，值才存得到。
function setBaseLanguageFieldCount(count) {
  const fields = getBaseLanguageFields();
  for (let number = fields.length + 1; number <= count; number += 1) createBaseLanguageField(number);
  fields.slice(Math.max(count, BASE_LANGUAGE_DEFAULT_COUNT)).forEach(field => field.remove());
}

function syncBaseLanguageSlots() {
  const input = document.getElementById("base-language-count");
  if (!input) return;
  const count = getBaseLanguageCount();
  input.value = String(count);
  if (getBaseLanguageFields().length < count) setBaseLanguageFieldCount(count);
  const fields = getBaseLanguageFields();
  fields.forEach((field, index) => { field.hidden = index >= count; });
  document.getElementById("base-language-less").disabled = count === 0;
  document.getElementById("base-language-more").disabled = count === BASE_LANGUAGE_MAX_COUNT;
  document.getElementById("base-language-kept").hidden = !fields.slice(count).some(field => getBaseLanguageValue(field.querySelector("select").id));
  syncCustomLanguageFields();
}

// 還原角色前呼叫：準備這張角色用到的格數，檔案沒寫的欄位清空，不留上一張角色的語言。
function prepareBaseLanguageSlots(data) {
  const used = Object.entries(data).map(([key, value]) => value ? Number(/^language(\d+)(?:-custom)?$/u.exec(key)?.[1] || 0) : 0);
  document.getElementById("base-language-count").value = String(normalizeBaseLanguageCount(data["base-language-count"]));
  setBaseLanguageFieldCount(Math.max(getBaseLanguageCount(), ...used.filter(number => number <= BASE_LANGUAGE_MAX_COUNT)));
  for (const control of document.querySelectorAll(".language-base-grid :is(select, input)")) {
    if (!Object.hasOwn(data, control.id)) control.value = "";
  }
  syncBaseLanguageSlots();
}

getBaseLanguageFields().forEach(bindBaseLanguageField);
document.getElementById("base-language-count")?.addEventListener("change", () => {
  syncBaseLanguageSlots();
  scheduleRollModeMarks();
});
for (const [id, step] of [["base-language-less", -1], ["base-language-more", 1]]) {
  document.getElementById(id)?.addEventListener("click", () => {
    const input = document.getElementById("base-language-count");
    input.value = String(Math.min(BASE_LANGUAGE_MAX_COUNT, Math.max(0, getBaseLanguageCount() + step)));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    document.getElementById("base-language-status").textContent = `基本語言 ${input.value} 格`;
    // 到底的按鈕會停用，焦點留在格數上，連按 Enter 不會誤加或誤減。
    if (document.getElementById(id).disabled) input.focus();
  });
}

// 角色卡上選的語言：生效的基本語言與職業的額外語言（固定的也算）。[{ value, place }]，place 是欄位標題（「語言 2」「額外語言 1」）。
// 給予的語言和這些重複時提醒（技能頁語言區、專長方框、缺項提醒）。
function getSheetLanguageEntries() {
  const entries = [];
  getActiveBaseLanguageIds().forEach((id, index) => {
    const value = getBaseLanguageValue(id);
    if (value) entries.push({ value, place: `語言 ${index + 1}` });
  });
  document.querySelectorAll("#extra-language-container select").forEach((select) => {
    if (select.value) entries.push({ value: select.value, place: document.querySelector(`label[for="${select.id}"]`)?.textContent.trim() || "額外語言" });
  });
  return entries;
}
window.getSheetLanguageEntries = getSheetLanguageEntries;

// 效果來源（getActiveEffectSources()）給的語言：[{ label（「名稱（種類）」）, languages: [{ value, conflict }] }]，依來源順序；
// conflict 是重複的地方（角色卡的語言欄位，或排在前面的另一個來源），沒有重複是空字串。
function getGrantedLanguageGroups() {
  const sheet = getSheetLanguageEntries();
  const seen = [];
  return (window.getActiveEffectSources?.() || []).flatMap((entry) => {
    // 自己寫的語言名稱（languageNames）比對時和清單同名的當成那種語言，其他是「name:名稱」（getLanguageLabel 顯示原文）。
    const languages = [...new Set([...(Array.isArray(entry.effects?.languages) ? entry.effects.languages : []),
      ...(Array.isArray(entry.effects?.languageNames) ? entry.effects.languageNames.map(getLanguageKeyForName).filter(Boolean) : [])])];
    if (!languages.length) return [];
    const label = window.formatEffectSourceLabel(entry.source);
    const group = { label, languages: languages.map(value => ({ value,
      conflict: sheet.find(item => item.value === value)?.place || seen.find(item => item.value === value && item.label !== label)?.label || "" })) };
    languages.forEach(value => seen.push({ value, label }));
    return [group];
  });
}

// PDF 語言欄：效果來源給的語言（中文名稱，依來源順序，同一種只列一次）。
window.getGrantedLanguageLabels = () => [...new Set(getGrantedLanguageGroups().flatMap(group => group.languages.map(item => getLanguageLabel(item.value))))];

// 技能頁語言區的給予語言：每個來源一行「通曉語言（專長）：精靈語、深淵語」，和其他語言重複時下面一行提醒（只提醒，不擋、不改）。
function updateGrantedLanguages() {
  const list = document.getElementById("granted-language-list");
  if (!list) return;
  const groups = getGrantedLanguageGroups();
  list.replaceChildren(...groups.map((group) => {
    const line = document.createElement("div");
    line.className = "language-granted__line";
    const name = document.createElement("strong");
    name.textContent = `${group.label}：`;
    line.append(name, group.languages.map(item => getLanguageLabel(item.value)).join("、"));
    group.languages.filter(item => item.conflict).forEach((item) => {
      const note = document.createElement("div");
      note.className = "language-granted__conflict";
      note.textContent = `⚠ ${getLanguageLabel(item.value)}和「${item.conflict}」重複，請改選其中一個。`;
      line.appendChild(note);
    });
    return line;
  }));
  list.hidden = !groups.length;
  syncCustomLanguageFields();
  if (typeof syncUserFeatLanguageWarnings === "function") syncUserFeatLanguageWarnings();
}

function createLanguageOptionsHtml(options) {
  return options.map(opt => {
    const disabledAttr = opt.disabled ? " disabled" : "";
    return `<option value="${opt.value}"${disabledAttr}>${opt.label}</option>`;
  }).join("");
}

function updateBaseLanguageOptions() {
  // 只有種族內容檔 languageOptions 列出的語言（例如提夫林的煉獄語）才可選。
  const raceLanguages = getRaceRules(document.getElementById("race")?.value || "")?.languageOptions || [];
  getBaseLanguageIds().forEach(id => {
    const select = document.getElementById(id);
    select.querySelectorAll("[data-race-language]").forEach(option => {
      const allowed = raceLanguages.includes(option.value);
      option.hidden = !allowed;
      option.disabled = !allowed;
      if (!allowed && select.value === option.value) {
        select.value = "";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  });
}

function getClassLanguageSelects(classId) {
  return [...document.querySelectorAll("#extra-language-container select[data-language-choice]")]
    .filter(select => select.dataset.languageClass === classId);
}

// 舊檔的自選語言存在頂層。同時具有盜賊黑話與熟練探險家時，兩個自選欄位都叫 language-extra-2，
// 後者會覆寫前者。新檔只把撞名的後一格放到該兼職的 options.values，留空也明記，才能辨別舊檔。
function collectExtraLanguageChoices(data) {
  for (const entry of data.__multiclass?.classes || []) {
    const selects = getClassLanguageSelects(entry.classId);
    if (!selects.length) continue;
    for (const select of selects) {
      const key = select.dataset.languageChoice;
      if (key === select.id || (!select.value && !data[key])) {
        if (entry.options?.values) delete entry.options.values[key];
        continue;
      }
      entry.options ||= { values: {}, lists: {} };
      entry.options.values ||= {};
      entry.options.values[key] = select.value;
    }
    if (entry.options && !Object.keys(entry.options.values || {}).length && !Object.keys(entry.options.lists || {}).length) delete entry.options;
  }
}

// 兼職降級可能讓選單暫時消失。保留選擇在原職業的 options，輸出時沒有同名欄位就沿用舊檔位置。
function rememberMulticlassLanguage(select) {
  const classId = select.dataset.languageClass;
  const key = select.dataset.languageChoice;
  const record = getCharacterMulticlassOptions(classId) || {};
  const values = { ...record.values };
  if (select.value) values[key] = select.value;
  else delete values[key];
  const lists = record.lists || {};
  setCharacterMulticlassOptions(classId, Object.keys(values).length || Object.keys(lists).length ? { values, lists } : null);
}

function updateExtraLanguageFields(saved) {
  const container = document.getElementById("extra-language-container");
  if (!container) return;

  // 職業增減可能改變欄位 ID。重畫時依所屬職業與原欄位保留，不沿用別人的選擇。
  const previousValues = new Map([...container.querySelectorAll("select[data-language-choice]")]
    .map(select => [select.dataset.languageClass + ":" + select.dataset.languageChoice, select.value]));

  // 欄位來自職業內容檔：能力的 grants.languages 是固定語言，picks 的 language 是自選語言（from: any 為一般與稀有語言，排除 exclude）。
  const allLanguageOptions = [...BASE_LANGUAGE_OPTIONS, ...EXTRA_LANGUAGE_OPTIONS];
  // 每個職業看自己的職業等級（等級未填時視為 1 級）。
  const fields = getCharacterClassEntries().flatMap(entry => (window.getClassFeatureRules?.(entry.classId) || [])
    .filter(feature => entry.level >= feature.level).flatMap(feature => [
      ...(feature.grants?.languages || []).map(language => ({
        id: language.field,
        fixedValue: language.id,
        fixedLabel: allLanguageOptions.find(option => option.value === language.id)?.label || language.id
      })),
      ...(feature.picks || []).filter(pick => pick.kind === "language").flatMap(pick => {
        const excluded = new Set(pick.exclude || []);
        const options = allLanguageOptions.filter(option => !excluded.has(option.value));
        return pick.fields.map(id => ({ id, key: id, classId: entry.classId, options }));
      })
    ]));
  // 先保留自選欄位的 ID。固定語言依職業衍生，遇到同名欄位不必另存。
  const usedFieldIds = new Set();
  const choices = fields.filter(field => !field.fixedValue);
  const startingClass = getCharacterStartingClassEntry()?.classId;
  for (const field of choices) {
    if (usedFieldIds.has(field.key)) {
      field.id = `multiclass-${field.classId}-${field.key}`;
      field.transient = true;
    }
    usedFieldIds.add(field.key);
    const value = field.classId === startingClass ? undefined : getCharacterClassOptionValue(field.classId, field.key);
    field.value = saved ? value ?? saved[field.key] : previousValues.get(field.classId + ":" + field.key) ?? value;
    if (saved && field.transient && value === undefined) choices.find(first => first.id === field.key).value = "";
  }
  fields.forEach((field, index) => {
    if (!field.fixedValue) return;
    if (usedFieldIds.has(field.id)) {
      field.id = `${field.id}-dup-${index + 1}`;
      field.transient = true;
    }
    usedFieldIds.add(field.id);
  });

  if (!fields.length) {
    container.innerHTML = "";
    return;
  }

  const extraFieldsHtml = fields.map((field, idx) => {
    const label = `<label for="${field.id}" class="language-extra-label">額外語言 ${idx + 1}</label>`;
    const disabledAttr = field.fixedValue ? "disabled" : "";
    const optionsHtml = field.fixedValue
      ? `<option value="${field.fixedValue}">${field.fixedLabel}</option>`
      : `<option value="">-- 請選擇 --</option>${createLanguageOptionsHtml(field.options)}`;
    const owner = field.key ? ` data-language-class="${field.classId}" data-language-choice="${field.key}"` : "";
    return `<div class="language-extra-row">${label}<select id="${field.id}" ${disabledAttr}${owner}${field.transient ? ' data-state-transient="true"' : ""} data-character-field>${optionsHtml}</select></div>`;
  }).join("");

  container.innerHTML = `<div>${extraFieldsHtml}</div>`;
  if (!window.demoTour) setupAutoSave(container);
  for (const field of choices) {
    const select = document.getElementById(field.id);
    if (field.options.some(option => option.value === field.value && !option.disabled)) select.value = field.value;
    if (field.classId === startingClass || window.demoTour || window.SHARE_MODE) continue;
    if (saved) rememberMulticlassLanguage(select);
    select.addEventListener("change", () => {
      if (autosaveSuspended) return;
      rememberMulticlassLanguage(select);
      if (field.transient) scheduleSaveAllFields();
    });
  }
}

function getToolProficiencyCatalog() {
  return globalThis.ToolProficiencyCatalog || {
    groups: [],
    gamingSets: [],
    instruments: [],
    allTools: [],
    isTool: () => false
  };
}

// 每個工具欄位取得一項固定熟練或供玩家選擇的清單。單一固定工具沿用原本的欄位 ID。
function getClassToolSlots(classValue, { multiclass = false } = {}) {
  const tools = multiclass ? window.getClassMulticlassProficiencies?.(classValue)?.proficiencies?.tools
    : window.getClassProficiencies?.(classValue)?.tools;
  if (!tools) return [];
  if (typeof tools.fixed === "string") return [{ fixedTool: tools.fixed, field: tools.field }];
  if (Array.isArray(tools.fixed)) return tools.fixed.map((fixedTool, i) => ({ fixedTool, field: `${tools.field}${i + 1}` }));
  const groups = getToolProficiencyCatalog().groups;
  const options = tools.chooseFrom.flatMap(id => groups.find(group => group.id === id)?.options || []);
  return Array.from({ length: tools.count }, (_, i) => ({ options, field: `${tools.field}${i + 1}` }));
}

function createToolOptionsHtml(allowedValues = null) {
  const catalog = getToolProficiencyCatalog();
  const allowed = allowedValues ? new Set(allowedValues) : null;
  const groupHtml = catalog.groups.map(group => {
    const options = group.options.filter(value => !allowed || allowed.has(value));
    if (!options.length) return "";
    return `<option value="" disabled data-tool-group-header="true">-- ${group.label} --</option>${options.map(value => `<option value="${value}">${value}</option>`).join("")}`;
  }).join("");
  return `<option value="">-- 請選擇 --</option>${groupHtml}`;
}

function getToolProficiencyRows() {
  const list = document.getElementById("tool-proficiency-list");
  return list ? [...list.querySelectorAll(":scope > .tool-proficiency-row")] : [];
}

// 玩家自填的工具（＋ 新增工具的「自填…」）：下拉值 custom，名稱寫在 tool-proficiency-<n>-custom。只有玩家新增的列能自填。
// 作者在背景自填的名稱直接是下拉的值。兩者都只是熟練名稱，沒有工具詳情、裝備與檢定按鈕，和內建工具同名時就當成那項工具。
const CUSTOM_TOOL_VALUE = "custom";
const TOOL_NAME_MAX_LENGTH = 12;
const getCustomToolInput = row => row.querySelector(".tool-custom input");
const isCustomToolRow = row => Boolean(getCustomToolInput(row)) && row.querySelector("select").value === CUSTOM_TOOL_VALUE;

// 這一列的工具名稱，還沒選或沒打字時是空字串。讀工具一律經這裡，不直接讀下拉的值。
function getToolRowName(row) {
  return isCustomToolRow(row) ? getCustomToolInput(row).value.trim() : row.querySelector("select")?.value || "";
}

// 角色目前生效的全部工具名稱（背景、職業、兼職、特性與玩家新增的），同名只列一次。
const getEffectiveToolNames = () => [...new Set(getToolProficiencyRows().map(getToolRowName).filter(Boolean))];

// 從存檔資料讀背景提供與玩家新增的工具名稱（匯出用，不看畫面）。職業、兼職與特性的工具另由匯出端依規則計算。
// 背景提供的以目前規則為準：不提供工具或作品暫缺時，存著的選擇不算已取得。
function getStateToolNames(state) {
  const background = String(state?.background || "");
  const fields = Object.keys(BACKGROUND_TOOL_FIELDS);
  const provided = background && !getBackgroundRules(background) ? []
    : background ? getBackgroundTools(background).map((tool, index) => tool.fixed || tool.name || state[fields[index]])
    : [state?.[fields[0]]];
  const manual = Object.keys(state || {}).map(key => /^tool-proficiency-([1-9]\d*)$/u.exec(key)).filter(Boolean)
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map(([key]) => state[key] === CUSTOM_TOOL_VALUE ? state[`${key}-custom`] : state[key]);
  return [...new Set([...provided, ...manual].map(name => String(name ?? "").trim()).filter(Boolean))];
}
window.getToolRowName = getToolRowName;
window.getEffectiveToolNames = getEffectiveToolNames;
window.getStateToolNames = getStateToolNames;

// 背景的工具欄位，值是切換背景時的記憶（ClassOptionMemory 的 rememberBackgroundChoices）用的鍵。
// 第 2 項另開欄位，不占玩家新增的 tool-proficiency-1 起，舊檔的列才不會錯位。
const BACKGROUND_TOOL_FIELDS = Object.freeze({ "tool-proficiency-0": "tool", "background-tool-2": "tool2" });
const isBackgroundToolRow = row => Object.hasOwn(BACKGROUND_TOOL_FIELDS, row.querySelector("select")?.id || "");

function isDerivedToolProficiencyRow(row) {
  return Boolean(row?.dataset?.toolSource);
}

// 起始職業的職業工具列（data-tool-source="class"）；兼職的職業是 "multiclass"。
function isClassToolProficiencyRow(row) {
  return row?.dataset?.toolSource === "class";
}

function getManualToolProficiencyRows() {
  return getToolProficiencyRows().filter(row => !isDerivedToolProficiencyRow(row));
}

function refreshToolProficiencyRows() {
  let manualIndex = 0;
  let classIndex = 0;
  const secondBackgroundTool = Boolean(document.getElementById("background-tool-2"));
  getToolProficiencyRows().forEach((row) => {
    const select = row.querySelector("select");
    const label = row.querySelector("label");
    if (!select || !label) return;
    if (row.dataset.toolSource === "multiclass") {
      // 「兼職提供」＋下一行小灰字的職業名（手機的標籤欄放不下「兼職：吟遊詩人」）；讀屏念「兼職提供（吟遊詩人）」。
      const name = window.getClassRules?.(row.dataset.toolClass)?.name || "";
      const sub = document.createElement("span");
      sub.className = "tool-proficiency-class";
      sub.textContent = name;
      label.replaceChildren("兼職提供", sub);
      select.setAttribute("aria-label", `兼職提供（${name}）`);
    } else if (row.dataset.toolSource === "background") {
      label.textContent = "背景提供 #2";
    } else if (row.dataset.toolSource === "feature") {
      label.textContent = "特性提供";
    } else if (isDerivedToolProficiencyRow(row)) {
      classIndex += 1;
      // 兼職時也照舊寫「職業提供」（「吟遊詩人提供 #1」在 375 寬會折成兩行，C5 文案審查 S2 的但書）。
      label.textContent = `職業提供 #${classIndex}`;
    } else {
      select.id = `tool-proficiency-${manualIndex}`;
      label.textContent = manualIndex > 0 ? `工具 ${manualIndex + 1}` : secondBackgroundTool ? "背景提供 #1" : "背景提供";
      const custom = getCustomToolInput(row);
      if (custom) {
        custom.id = `${select.id}-custom`;
        custom.setAttribute("aria-label", `${label.textContent} 自填的工具名稱`);
      }
      manualIndex += 1;
    }
    label.htmlFor = select.id;
  });
}

// 各種來源的工具列共用「查看」按鈕，讀取當前選項並沿用裝備搜尋詳情。自填的名稱沒有詳情，不放按鈕。
function syncToolProficiencyViewButtons() {
  getToolProficiencyRows().forEach(row => {
    const select = row.querySelector("select");
    if (!select) return;
    let button = row.querySelector(".tool-proficiency-view");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "tool-proficiency-view";
      button.textContent = "查看";
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", () => {
        if (!window.openEquipmentDetailByName?.(getToolRowName(row), button)) {
          window.AppDialog.showMessage({ title: "工具詳情", message: "暫時無法讀取此工具的說明，請重新載入頁面後再試。", trigger: button });
        }
      });
      select.after(button);
    }
    const name = getToolRowName(row);
    button.hidden = (Boolean(name) || isCustomToolRow(row)) && !getToolProficiencyCatalog().isTool(name);
    button.disabled = !name;
    button.setAttribute("aria-label", name ? `查看${name}的工具詳情` : "查看工具詳情（請先選擇工具）");
  });
}

// 自填的文字框：選了「自填…」才顯示，換回清單工具時清掉文字。內建名稱請玩家改從選單選，和背景同名時提醒。
function syncCustomToolRows() {
  const background = getToolProficiencyRows().filter(isBackgroundToolRow);
  getToolProficiencyRows().forEach(row => {
    const input = getCustomToolInput(row);
    if (!input) return;
    const custom = isCustomToolRow(row);
    if (!custom) input.value = "";
    const name = getToolRowName(row);
    row.querySelector(".tool-custom").hidden = !custom;
    row.querySelector(".language-custom__count").textContent = `${Array.from(input.value).length}／${input.maxLength}`;
    const same = name && background.find(other => getToolRowName(other) === name);
    const removed = !row.querySelector("select").value && row.dataset.duplicateTool;
    const text = same ? `⚠ 和「${same.querySelector("label").textContent}」重複，請改選其他工具。`
      : custom && getToolProficiencyCatalog().isTool(name) ? `⚠ 清單裡已經有「${name}」，請直接從選單選。`
      : removed ? `⚠ 已經有「${removed}」，請改選其他工具。` : "";
    const warning = row.querySelector(".tool-custom__warning");
    warning.textContent = text;
    warning.hidden = !text;
  });
}

function syncToolProficiencyOptions() {
  const rows = getToolProficiencyRows().filter(row => row.querySelector("select"));
  const selectedNames = new Set(rows.map(getToolRowName).filter(Boolean));
  rows.forEach(row => {
    const ownName = getToolRowName(row);
    row.querySelectorAll("option").forEach(option => {
      if (option.dataset.toolGroupHeader === "true") {
        option.disabled = true;
        return;
      }
      option.disabled = option.value !== ownName && selectedNames.has(option.value);
    });
  });
  syncCustomToolRows();
  syncToolProficiencyViewButtons();
}

// 同名的工具只留前面那一列，自填的比名稱。背景固定給的不清。
// 玩家自填的名稱，以及和自創背景相同的玩家工具都留著並提醒，換掉背景後仍是玩家的熟練。內建背景照舊清掉後面那一列。
function removeDuplicateToolProficiencies() {
  const userBackground = getBackgroundRules(document.getElementById("background")?.value || "")?.source === "user";
  const seen = new Map();
  getToolProficiencyRows().forEach((row) => {
    const select = row.querySelector("select");
    const name = select ? getToolRowName(row) : "";
    if (!name) return;
    const fromBackground = isBackgroundToolRow(row);
    if (!seen.has(name)) {
      seen.set(name, fromBackground);
      return;
    }
    if (select.id === "tool-proficiency-0" || (fromBackground && select.disabled)) return;
    const custom = isCustomToolRow(row);
    if (seen.get(name) && (custom || (userBackground && !isDerivedToolProficiencyRow(row)))) return;
    if (custom) {
      row.dataset.duplicateTool = name;
      getCustomToolInput(row).value = "";
    }
    select.value = "";
    if (row.dataset.toolSource === "multiclass") writeMulticlassToolValue(row);
  });
}

function createClassToolRow(classValue, spec, slot, source = "class") {
  const list = document.getElementById("tool-proficiency-list");
  if (!list) return null;
  const row = document.createElement("div");
  row.className = "tool-proficiency-row tool-proficiency-row--derived";
  row.dataset.toolSource = source;
  row.dataset.toolSlot = String(slot);
  row.dataset.toolClass = classValue;
  row.innerHTML = '<label></label><div class="tool-proficiency-control"><select class="tool-proficiency-select" data-character-field></select></div>';
  const select = row.querySelector("select");
  if (source === "multiclass") {
    // 兼職列是那一筆 options 的鏡像：不進存檔掃描（三條存檔路都靠 __multiclass 帶）。
    select.id = `multiclass-tool-${classValue}-${slot}`;
    select.dataset.stateTransient = "true";
  } else {
    select.id = spec.field;
    if (source === "feature") select.dataset.stateTransient = "true";
  }
  select.addEventListener("change", () => {
    if (source === "multiclass") writeMulticlassToolValue(row);
    removeDuplicateToolProficiencies();
    syncToolProficiencyOptions();
    scheduleSaveAllFields();
  });
  list.appendChild(row);
  refreshToolProficiencyRows();
  if (typeof setupAutoSave === "function") setupAutoSave(row);
  return row;
}

// 兼職工具列的值存在那一筆兼職的 options.values["multiclass-tool-<n>"]（C5）。
const MULTICLASS_TOOL_KEY_PREFIX = "multiclass-tool-";

function readMulticlassToolValue(classId, slot) {
  const value = window.getCharacterMulticlassOptions?.(classId)?.values?.[`${MULTICLASS_TOOL_KEY_PREFIX}${slot}`];
  return typeof value === "string" ? value : "";
}

// 玩家改了兼職工具列（或重複被清掉）時寫回 options：先讀那一筆原本的紀錄、只改這一個鍵。分享頁不寫（API 會擋）。
function writeMulticlassToolValue(row) {
  const classId = row?.dataset?.toolClass;
  const select = row?.querySelector("select");
  if (!classId || !select || row.dataset.fixedClassTool) return;
  const record = window.getCharacterMulticlassOptions?.(classId) || {};
  const values = { ...(record.values || {}) };
  const lists = record.lists || {};
  const key = `${MULTICLASS_TOOL_KEY_PREFIX}${row.dataset.toolSlot}`;
  if (values[key] === (select.value || undefined)) return;
  if (select.value) values[key] = select.value;
  else delete values[key];
  const empty = !Object.keys(values).length && !Object.keys(lists).length;
  if (window.setCharacterMulticlassOptions?.(classId, empty ? null : { values, lists })) scheduleSaveAllFields();
}

// 既有職業可能剛被編輯，更新來源列時一併更新選項，並保留仍在清單中的選擇。
function updateClassToolRow(row, spec) {
  const select = row.querySelector("select");
  const signature = JSON.stringify(spec.fixedTool || spec.options);
  if (row.dataset.toolChoices !== signature) {
    const previous = select.value;
    if (spec.fixedTool) {
      row.dataset.fixedClassTool = row.dataset.toolClass;
      select.replaceChildren(new Option(spec.fixedTool, spec.fixedTool));
    } else {
      delete row.dataset.fixedClassTool;
      select.innerHTML = createToolOptionsHtml(spec.options);
      select.value = spec.options.includes(previous) ? previous : "";
    }
    select.disabled = Boolean(spec.fixedTool);
    row.dataset.toolChoices = signature;
  }
  if (spec.fixedTool) select.value = spec.fixedTool;
  if (row.dataset.toolSource === "class") select.id = spec.field;
  return select;
}

// 特性指定的固定工具由目前子職與職等推算，不占手填或兼職選擇的欄位。
function getClassToolKitFeatures({ classId, subclassId, level }) {
  return (window.getClassFeatureRules?.(classId, subclassId) || []).filter(feature =>
    !feature.userFeature && feature.toolKits && level >= feature.level);
}

function syncClassToolRows({ restored = false } = {}) {
  const list = document.getElementById("tool-proficiency-list");
  if (!list) return;
  const manual = getManualToolProficiencyRows();
  const existing = getToolProficiencyRows().filter(row => isDerivedToolProficiencyRow(row) && !isBackgroundToolRow(row));
  const alreadyProvided = new Set(getToolProficiencyRows().filter(row => !existing.includes(row)).map(getToolRowName).filter(Boolean));
  const used = new Set();
  const entries = window.getCharacterClassEntries?.() || [];
  entries.forEach(({ classId }, index) => {
    const multiclass = index > 0;
    const source = multiclass ? "multiclass" : "class";
    getClassToolSlots(classId, { multiclass }).forEach((spec, slotIndex) => {
      if (spec.fixedTool && alreadyProvided.has(spec.fixedTool)) return;
      const slot = slotIndex + 1;
      const row = existing.find(candidate => candidate.dataset.toolSource === source && candidate.dataset.toolClass === classId
        && Number(candidate.dataset.toolSlot) === slot) || createClassToolRow(classId, spec, slot, source);
      used.add(row);
      const select = updateClassToolRow(row, spec);
      if (multiclass && !spec.fixedTool) {
        const saved = readMulticlassToolValue(classId, slot);
        // 已移出可選類別的舊值留在兼職紀錄；畫面顯示未選。
        select.value = spec.options.includes(saved) ? saved : "";
      }
      if (select.value) alreadyProvided.add(select.value);
      list.insertBefore(row, manual[1] || null);
    });
  });
  // 先保留玩家選好的工具，包括同一張卡上其他職業的選擇。
  for (const entry of entries) {
    for (const feature of getClassToolKitFeatures(entry)) {
      if ((restored || !characterStateLoadDepth) && window.Inventory?.receiveToolKits
          && !window.Inventory.receiveToolKits(feature, document.getElementById("gear-notes"))) {
        window.AppDialog?.notify("無法加入" + feature.name + "。請整理物品欄，再重新選用子職。", { tone: "warning" });
      }
      feature.toolKits.forEach((fixedTool, index) => {
        if (alreadyProvided.has(fixedTool)) return;
        alreadyProvided.add(fixedTool);
        const field = feature.id + "-tool-" + (index + 1);
        const spec = { fixedTool, field };
        const row = existing.find(candidate => candidate.dataset.toolSource === "feature" && candidate.querySelector("select").id === field)
          || createClassToolRow(entry.classId, spec, index + 1, "feature");
        updateClassToolRow(row, spec);
        used.add(row);
        list.insertBefore(row, manual[1] || null);
      });
    }
  }
  existing.forEach(row => { if (!used.has(row)) row.remove(); });
  refreshToolProficiencyRows();
  removeDuplicateToolProficiencies();
  syncToolProficiencyOptions();
}

function createToolProficiencyRow(value = "") {
  const list = document.getElementById("tool-proficiency-list");
  if (!list) return null;
  const row = document.createElement("div");
  row.className = "tool-proficiency-row";
  row.innerHTML = `<label></label><div class="tool-proficiency-control"><select class="tool-proficiency-select" data-character-field>${createToolOptionsHtml()}<option value="${CUSTOM_TOOL_VALUE}">自填…</option></select><button type="button" class="tool-proficiency-remove" aria-label="刪除此工具" title="刪除此工具">×</button></div>
    <div class="language-custom tool-custom" hidden>
      <input type="text" class="language-custom__input" maxlength="${TOOL_NAME_MAX_LENGTH}" autocomplete="off" placeholder="工具名稱" data-character-field>
      <span class="language-custom__count" aria-hidden="true"></span>
    </div>
    <p class="language-custom__warning tool-custom__warning" role="status" hidden></p>`;
  const select = row.querySelector("select");
  if (getToolProficiencyCatalog().isTool(value)) select.value = value;
  const refresh = () => {
    syncClassToolRows();
    removeDuplicateToolProficiencies();
    syncToolProficiencyOptions();
  };
  select.addEventListener("change", () => {
    delete row.dataset.duplicateTool;
    refresh();
  });
  // 打字途中只更新字數與提醒，打完才和其他列比對，免得打到一半被當成重複清掉。
  getCustomToolInput(row).addEventListener("input", syncToolProficiencyOptions);
  getCustomToolInput(row).addEventListener("change", refresh);
  row.querySelector(".tool-proficiency-remove").addEventListener("click", () => {
    row.remove();
    syncClassToolRows();
    syncToolProficiencyOptions();
    if (typeof updateClassFeatureChoiceReminder === "function") updateClassFeatureChoiceReminder();
    if (typeof scheduleStructuralSaveAllFields === "function") scheduleStructuralSaveAllFields();
  });
  list.appendChild(row);
  refreshToolProficiencyRows();
  if (typeof setupAutoSave === "function") setupAutoSave(row);
  return row;
}

// 還原角色前清空背景與玩家新增的列。檔案沒寫的選擇與自填名稱不沿用上一張角色的，
// 也不讓上一張的背景工具在還原途中被當成重複，清掉這張角色的兼職選擇。
function clearSavedToolRows() {
  document.getElementById("tool-proficiency-0").value = "";
  document.getElementById("background-tool-2")?.closest(".tool-proficiency-row").remove();
  getManualToolProficiencyRows().slice(1).forEach(row => {
    row.querySelector("select").value = "";
    getCustomToolInput(row).value = "";
    delete row.dataset.duplicateTool;
  });
}

function setToolProficiencyRowCount(requestedCount) {
  assertCharacterDataCount(requestedCount, CHARACTER_DATA_LIMITS.rows);
  const targetCount = Math.max(1, Number.parseInt(requestedCount, 10) || 1);
  let rows = getManualToolProficiencyRows();
  while (rows.length > targetCount && rows.length > 1) {
    rows[rows.length - 1].remove();
    rows = getManualToolProficiencyRows();
  }
  while (rows.length < targetCount) {
    createToolProficiencyRow();
    rows = getManualToolProficiencyRows();
  }
  refreshToolProficiencyRows();
  syncToolProficiencyOptions();
}

// 背景作品暫缺時保留玩家的選擇。存檔照寫（character-state.js 讀選項上的 savedChoices），作品補回後套回原位。
let missingBackgroundChoices = null;
let displayedBackgroundId = "";
function keepMissingBackgroundChoices(choices) {
  const option = document.getElementById("background")?.selectedOptions[0];
  if (!option?.dataset.missingBackground) return;
  option.savedChoices = choices;
  missingBackgroundChoices = { background: option.value, choices };
}

// 目前背景的工具與魔法學徒選擇（有值的）。背景作品被移除時，重畫前先記下。
function readBackgroundChoiceFields() {
  const tools = Object.keys(BACKGROUND_TOOL_FIELDS).map(id => [id, document.getElementById(id)?.value || ""]);
  return Object.fromEntries([...tools, ...Object.entries(collectDerivedFeatMagicValues(["background"]))].filter(([, value]) => value));
}

// 背景的第 2 項工具列，緊接在第 1 項後面。不是玩家新增的列，也不隨職業重建。
function getSecondBackgroundToolSelect() {
  const existing = document.getElementById("background-tool-2");
  if (existing) return existing;
  const row = document.createElement("div");
  row.className = "tool-proficiency-row tool-proficiency-row--background";
  row.dataset.toolSource = "background";
  row.innerHTML = '<label></label><div class="tool-proficiency-control"><select id="background-tool-2" class="tool-proficiency-select" data-character-field></select></div>';
  document.getElementById("tool-proficiency-0").closest(".tool-proficiency-row").after(row);
  const select = row.querySelector("select");
  select.addEventListener("change", syncToolProficiencyOptions);
  if (typeof setupAutoSave === "function") setupAutoSave(row);
  return select;
}

// 名稱可能來自房規，一律用 new Option 當文字放。
function fillBackgroundToolSelect(select, tool, wanted, { taken = "", emptyText }) {
  if (tool?.chooseFrom) {
    const choices = getToolProficiencyCatalog().groups.find(group => group.id === tool.chooseFrom)?.options || [];
    select.innerHTML = createToolOptionsHtml(choices);
    select.value = choices.includes(wanted) && wanted !== taken ? wanted : "";
  } else {
    const name = tool?.fixed || tool?.name || "";
    select.replaceChildren(new Option(name || emptyText, name));
    select.value = name;
  }
  select.disabled = !tool?.chooseFrom;
}

function updateBackgroundToolRow(preferredValue = "", preferredSecond = "") {
  const first = document.getElementById("tool-proficiency-0");
  if (!first) return;
  const background = document.getElementById("background")?.value || "";
  const current = () => Object.fromEntries(Object.keys(BACKGROUND_TOOL_FIELDS).flatMap(id => {
    const select = document.getElementById(id);
    return select ? [[id, select.value]] : [];
  }));
  const available = Boolean(getBackgroundRules(background));
  // 頁面開著時作品被移除：列還留著剛才的選擇，先記下再收起。
  if (!available && background && background === displayedBackgroundId && missingBackgroundChoices?.background !== background) {
    keepMissingBackgroundChoices(current());
  }
  const restored = available && missingBackgroundChoices?.background === background ? missingBackgroundChoices.choices : null;
  if (available || !background) missingBackgroundChoices = null;
  displayedBackgroundId = available ? background : "";

  const tools = getBackgroundTools(background);
  const fixedName = tool => tool?.fixed || tool?.name || "";
  const wanted = [restored?.["tool-proficiency-0"] || preferredValue || first.value,
    restored?.["background-tool-2"] || preferredSecond || document.getElementById("background-tool-2")?.value || ""];
  // 選擇依位置保存。作者對調或插入工具時，原位不合類別而另一格合用，就跟著類別走。
  const fits = (tool, value) => Boolean(tool?.chooseFrom && value)
    && Boolean(getToolProficiencyCatalog().groups.find(group => group.id === tool.chooseFrom)?.options.includes(value));
  const picks = wanted.map((value, index) => {
    const other = wanted[1 - index];
    return fits(tools[index], value) || !fits(tools[index], other) || fits(tools[1 - index], other) ? value : other;
  });
  fillBackgroundToolSelect(first, tools[0], picks[0],
    { taken: fixedName(tools[1]), emptyText: background ? "-- 無背景工具 --" : "-- 請先選擇背景 --" });
  if (tools[1]) fillBackgroundToolSelect(getSecondBackgroundToolSelect(), tools[1], picks[1], { taken: first.value });
  else document.getElementById("background-tool-2")?.closest(".tool-proficiency-row").remove();

  syncClassToolRows();
  // 背景的專長列已經重建，魔法學徒等選擇跟著補回。
  if (restored) restoreDerivedFeatMagicValues(restored);
}

function replaceToolProficiencies(values, options = {}) {
  const catalog = getToolProficiencyCatalog();
  const uniqueValues = [...new Set((Array.isArray(values) ? values : []).filter(value => catalog.isTool(value)))];
  updateBackgroundToolRow(options.backgroundTool || "");
  syncClassToolRows();
  const backgroundValue = document.getElementById("tool-proficiency-0")?.value || "";
  const slots = getClassToolSlots(getCharacterStartingClassEntry()?.classId);
  const provided = new Set([backgroundValue, ...slots.map(spec => spec.fixedTool).filter(Boolean)]);
  getToolProficiencyRows().filter(isClassToolProficiencyRow).forEach(row => {
    const spec = slots[Number(row.dataset.toolSlot) - 1];
    if (spec.fixedTool) return;
    const chosen = uniqueValues.find(value => !provided.has(value) && spec.options.includes(value)) || "";
    row.querySelector("select").value = chosen;
    provided.add(chosen);
  });
  const additionalValues = uniqueValues.filter(value => !provided.has(value));
  setToolProficiencyRowCount(1 + additionalValues.length);
  getManualToolProficiencyRows().slice(1).forEach((row, index) => {
    row.querySelector("select").value = additionalValues[index] || "";
  });
  syncClassToolRows();
  if (typeof setupAutoSave === "function") setupAutoSave(document.querySelector(".tool-card"));
}

function initializeToolProficiencyCard() {
  const backgroundSelect = document.getElementById("tool-proficiency-0");
  const addButton = document.getElementById("add-tool-proficiency");
  if (!backgroundSelect || !addButton) return;
  backgroundSelect.addEventListener("change", syncToolProficiencyOptions);
  addButton.addEventListener("click", () => {
    const row = createToolProficiencyRow();
    row?.querySelector("select")?.focus();
    syncToolProficiencyOptions();
    if (typeof scheduleStructuralSaveAllFields === "function") scheduleStructuralSaveAllFields();
  });
  updateBackgroundToolRow();
}

window.replaceToolProficiencies = replaceToolProficiencies;

// 職業有專精選擇（內容檔 picks 的 expertise，不看等級）或尚未選職業時，技能列顯示專精勾選框。
function classHasExpertisePick(classValue) {
  if (!classValue) return true;
  return (window.getClassFeatureRules?.(classValue) || []).some(feature => (feature.picks || []).some(pick => pick.kind === "expertise"));
}

// 專精失效（換職業、移除專長）時退回熟練，不會變成未熟練。載入途中不改勾選，還原完成後才判斷一次。
function updateExpertiseVisibility({ refresh = true } = {}) {
  // 任何一個職業有專精選擇就顯示（沒選職業時也顯示，同 classHasExpertisePick("")）。
  const classEntries = getCharacterClassEntries();
  const classGrantsExpertise = !classEntries.length || classEntries.some(entry => classHasExpertisePick(entry.classId));
  const hasSearchExpertFeat = hasSelectedFeat("尋物好手");
  // 效果來源（getActiveEffectSources()）給的技能專精（grants.expertise，以及技能熟練的「已熟練改專精」）：那幾個技能能勾專精。
  const customExpertiseSkills = new Set(window.getActiveEffectSummary?.()?.expertiseSkills || []);
  let clearedUnavailableExpertise = false;

  document.querySelectorAll(".circle-checkbox").forEach(checkbox => {
    const canUseExpertise = classGrantsExpertise || customExpertiseSkills.has(checkbox.dataset.skillRank)
      || (hasSearchExpertFeat && SEARCH_EXPERT_SKILLS.has(checkbox.dataset.skillRank));
    if (!canUseExpertise && checkbox.checked && !characterStateLoadDepth) {
      checkbox.checked = false;
      const proficiency = document.getElementById(`prof-${checkbox.dataset.skillRank}`);
      if (proficiency) proficiency.checked = true;
      clearedUnavailableExpertise = true;
    }
    checkbox.disabled = !canUseExpertise;
    checkbox.style.display = canUseExpertise ? "" : "none";
    const rankTarget = checkbox.closest(".skill-rank-target");
    if (rankTarget) rankTarget.hidden = !canUseExpertise;
  });

  if (clearedUnavailableExpertise && refresh) refreshDerivedChecks();
}
