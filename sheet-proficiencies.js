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

// 語言 1、2 下拉：標準語言，加上種族可以開放的稀有語言（平時隱藏停用，見 updateBaseLanguageOptions()），最後是「自填…」。在讀檔套用之前產生。
// 自填（規劃 21.23、21.24）：下拉值 custom，名稱寫在下面的 language1-custom／language2-custom（≤8 字，一般欄位，三條存檔路都帶）；
// 換回清單語言時清掉文字；選了「自填…」沒打字＝還沒選。舊版網站讀到 custom 時下拉沒有這個值，變回「請選擇」。
const CUSTOM_LANGUAGE_VALUE = "custom";
const BASE_LANGUAGE_FIELD_IDS = Object.freeze(["language1", "language2"]);
BASE_LANGUAGE_FIELD_IDS.forEach((id) => {
  const select = document.getElementById(id);
  if (!select) return;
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

// 語言 1、2 目前的值（比對用）：清單語言是代號，「自填…」是 getLanguageKeyForName(打的字)；沒選或自填沒打字是空字串。
function getBaseLanguageValue(id) {
  const value = document.getElementById(id)?.value || "";
  return value === CUSTOM_LANGUAGE_VALUE ? getLanguageKeyForName(document.getElementById(`${id}-custom`)?.value) : value;
}

// 自填的文字框：選了「自填…」才顯示（計數「N／8」），換回清單語言時清掉文字；名稱和其他語言欄位重複時下面一行提醒（只提醒，不擋）。
function syncCustomLanguageFields({ clearHidden = false } = {}) {
  const entries = getSheetLanguageEntries();
  BASE_LANGUAGE_FIELD_IDS.forEach((id, index) => {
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
    const key = custom ? getBaseLanguageValue(id) : "";
    const place = `語言 ${index + 1}`;
    const other = key ? entries.find(entry => entry.value === key && entry.place !== place) : null;
    warning.textContent = other ? `⚠ ${getLanguageLabel(key)}和「${other.place}」重複，請改選其中一個。` : "";
    warning.hidden = !other;
  });
}
BASE_LANGUAGE_FIELD_IDS.forEach((id) => {
  document.getElementById(id)?.addEventListener("change", () => syncCustomLanguageFields({ clearHidden: true }));
  document.getElementById(`${id}-custom`)?.addEventListener("input", () => {
    syncCustomLanguageFields();
    scheduleRollModeMarks();
  });
});

// 角色卡上選的語言：語言 1、2 與職業的額外語言（固定的也算）。[{ value, place }]，place 是欄位標題（「語言 2」「額外語言 1」）。
// 給予的語言和這些重複時提醒（技能頁語言區、專長方框、缺項提醒）。
function getSheetLanguageEntries() {
  const entries = [];
  BASE_LANGUAGE_FIELD_IDS.forEach((id, index) => {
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
  BASE_LANGUAGE_FIELD_IDS.forEach(id => {
    const select = document.getElementById(id);
    if (!select) return;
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
    } else if (row.dataset.toolSource === "feature") {
      label.textContent = "特性提供";
    } else if (isDerivedToolProficiencyRow(row)) {
      classIndex += 1;
      // 兼職時也照舊寫「職業提供」（「吟遊詩人提供 #1」在 375 寬會折成兩行，C5 文案審查 S2 的但書）。
      label.textContent = `職業提供 #${classIndex}`;
    } else {
      select.id = `tool-proficiency-${manualIndex}`;
      label.textContent = manualIndex === 0 ? "背景提供" : `工具 ${manualIndex + 1}`;
      manualIndex += 1;
    }
    label.htmlFor = select.id;
  });
}

// 四種來源的工具列共用「查看」按鈕，讀取當前選項並沿用裝備搜尋詳情。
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
        if (!window.openEquipmentDetailByName?.(select.value, button)) {
          window.AppDialog.showMessage({ title: "工具詳情", message: "暫時無法讀取此工具的說明，請重新載入頁面後再試。", trigger: button });
        }
      });
      select.after(button);
    }
    button.disabled = !select.value;
    button.setAttribute("aria-label", select.value ? `查看${select.value}的工具詳情` : "查看工具詳情（請先選擇工具）");
  });
}

function syncToolProficiencyOptions() {
  const selects = getToolProficiencyRows().map(row => row.querySelector("select")).filter(Boolean);
  const selectedValues = new Set(selects.map(select => select.value).filter(Boolean));
  selects.forEach(select => {
    select.querySelectorAll("option").forEach(option => {
      if (option.dataset.toolGroupHeader === "true") {
        option.disabled = true;
        return;
      }
      option.disabled = Boolean(option.value && option.value !== select.value && selectedValues.has(option.value));
    });
  });
  syncToolProficiencyViewButtons();
}

function removeDuplicateToolProficiencies() {
  const seen = new Set();
  getToolProficiencyRows().forEach((row) => {
    const select = row.querySelector("select");
    if (!select?.value) return;
    if (seen.has(select.value) && select.id !== "tool-proficiency-0") {
      select.value = "";
      if (row.dataset.toolSource === "multiclass") writeMulticlassToolValue(row);
      return;
    }
    seen.add(select.value);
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
  const alreadyProvided = new Set(manual.map(row => row.querySelector("select").value).filter(Boolean));
  const existing = getToolProficiencyRows().filter(isDerivedToolProficiencyRow);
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
  row.innerHTML = `<label></label><div class="tool-proficiency-control"><select class="tool-proficiency-select" data-character-field>${createToolOptionsHtml()}</select><button type="button" class="tool-proficiency-remove" aria-label="刪除此工具" title="刪除此工具">×</button></div>`;
  const select = row.querySelector("select");
  if (getToolProficiencyCatalog().isTool(value)) select.value = value;
  select.addEventListener("change", () => {
    syncClassToolRows();
    removeDuplicateToolProficiencies();
    syncToolProficiencyOptions();
  });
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

function updateBackgroundToolRow(preferredValue = "") {
  const select = document.getElementById("tool-proficiency-0");
  if (!select) return;
  const background = document.getElementById("background")?.value || "";
  const backgroundTool = getBackgroundRules(background)?.tool;
  const fixedTool = backgroundTool?.fixed || "";
  const currentValue = preferredValue || select.value;

  if (!background) {
    select.innerHTML = '<option value="">-- 請先選擇背景 --</option>';
    select.value = "";
    select.disabled = true;
  } else if (backgroundTool?.chooseFrom) {
    const choices = getToolProficiencyCatalog().groups.find(group => group.id === backgroundTool.chooseFrom)?.options || [];
    select.innerHTML = createToolOptionsHtml(choices);
    select.value = choices.includes(currentValue) ? currentValue : "";
    select.disabled = false;
  } else {
    select.innerHTML = fixedTool ? `<option value="${fixedTool}">${fixedTool}</option>` : '<option value="">-- 無背景工具 --</option>';
    select.value = fixedTool;
    select.disabled = true;
  }

  syncClassToolRows();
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
