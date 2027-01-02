"use strict";

// 組合能力的選項、特性表與共用編輯欄位。
const createUserEditorFeatures = ({
  globalScope,
  format: { isPlainObject },
  kinds: { LIMITS, MAX_LEVEL, SPELL_CLASS_LABELS, SPELL_CLASS_IDS, SUBCLASS_LIMITS },
  common: { TEXT_CONTROL_CHARS_GLOBAL, SPELL_LEVEL_MAX, cleanToggleStateLabel, extrasOf, isInt },
  grants: { CUSTOM_WORK_STATE_MAX, GRANT_KEYS },
  templates: {
    parseTableCell, tableColumnKind, tableValueAt, tableColumnMax, tableLabelProblem, characterClassLevel,
    subclassNameContext
  },
  classValidation: {
    OPTION_CHANGE_LABELS, spellListHasCantrips, CLASS_ALCHEMY_BANKS, CLASS_ARMOR_MODE_TARGETS,
    classFeatureAllowsGrant, classOptionAllowsGrant, CLASS_CRAFTING_MAX, CLASS_CRAFTING_EXPIRY
  },
  effects: { element },
  fields: {
    foldEditor,
    tableCellFromInput, counter, fieldMessages, attachFieldMessage, setFieldMessage, textInput, numberInput,
    labeled, attachNameTips, selectInput, choice, compactLine, compactCheck
  },
  grantEditor: { grantExpanders, createGrantEditor },
  spellEditor: { createSpellGrantEditor },
  actionEditor: {
    createFeatureStateEditor, createFeatureResourceEditor, createFeatureActionsEditor, createStateGrantEditor,
    createHintEditor
  }
}) => {
  function createClassFeatureGrantEditor({ prefix, value }) {
    let fieldIndex = 0;
    const editor = createGrantEditor({ prefix, nextIndex: () => ++fieldIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
      grantLineText: "在職業頁顯示效果摘要", baseNote: "達到這項能力的職業等級才生效。", pickNote: "角色在職業頁這項能力下方選。",
      allowGrant: classFeatureAllowsGrant, allowUserEquipment: false, perLevelHpNote: "每級加值依這個職業的等級計算。" });
    return withGrantFieldValidation({ ...editor, read: flag => editor.read(flag, value.grants) }, { revealGrant: true });
  }

  function createClassFeatureStateEditors({ prefix, value, getTargets, getLevel, stateChoices, onStateChange }) {
    const stateEditor = createFeatureStateEditor({ prefix: prefix + "-state", definition: value.state, ownerLabel: "職業",
      getTargets, getLevel, onStateChange });
    let index = 0;
    const stateGrants = createStateGrantEditor({ prefix, nextIndex: () => ++index, value: value.stateGrants, stateChoices });
    return {
      stateEditor: withGrantFieldValidation(stateEditor),
      stateGrants: withGrantFieldValidation(stateGrants, { revealGrant: true }),
      getLabel: () => cleanToggleStateLabel(stateEditor.label.value) || "未命名狀態",
      sync(stateCount) {
        stateEditor.setLimit(stateCount >= CUSTOM_WORK_STATE_MAX);
        stateEditor.syncUse();
        stateGrants.sync();
      }
    };
  }

  function createClassFeatureAuthorEditors({ prefix, value, classId, getClassName, level, name, textField, getTargets, editorTable, stateChoices, grantKeys, onUseChange, modeOptions }) {
    const editorContext = () => subclassNameContext(classId, editorTable(), undefined, getClassName());
    if (textField) attachNameTips(textField.wrapper, textField.control, { grantKeys, context: editorContext });
    let stageIndex = 0;
    const resourceFields = { count: "uses", source: "uses-source", column: "uses-column", short: "recover" };
    const resourceEditor = createFeatureResourceEditor({
      resource: value.resource, getTargets, mainClass: true, nextIndex: () => ++stageIndex,
      fieldId: (field, stage) => prefix + "-" + (resourceFields[field] || "resource-" + field) + (stage === undefined ? "" : "-" + stage),
      getLevel: () => Number(level.value), getClassLevel: () => characterClassLevel(classId), editorTable, onUseChange
    });
    const hintEditor = createHintEditor({ prefix: prefix + "-hint", nextIndex: () => 1, value, stateChoices, modeOptions, getLevel: () => Number(level.value),
      tipsGrantKeys: grantKeys, tipsContext: editorContext, titleName: "能力名稱" });
    const actionsEditor = createFeatureActionsEditor({ row: { level, name }, value, editorContext, getTargets, stateChoices, mainClass: true, modeOptions,
      fieldId: (field, n) => prefix + "-action-" + (n === undefined ? "" : n + "-") + field });
    return {
      resourceEditor: withGrantFieldValidation(resourceEditor),
      hintEditor: withGrantFieldValidation({ ...hintEditor, read: flag => hintEditor.read(flag || (() => {}), text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "")) }),
      actionsEditor: withGrantFieldValidation(actionsEditor)
    };
  }

  function createClassSpellGrantEditor({ prefix, value, minLevel, getLocalResources, modeOptions }) {
    let fieldIndex = 0;
    const editor = createSpellGrantEditor({ prefix, kind: "class", value, minLevel, getLocalResources, modeOptions, nextIndex: () => ++fieldIndex,
      noteText: "達到這項能力的職業等級才生效。", spellLineText: "在職業頁顯示「獲得的法術」那一行" });
    return withGrantFieldValidation(editor);
  }

  function withGrantFieldValidation(editor, { revealGrant = false } = {}) {
    const invalid = new Set();
    function clear(field) {
      field.removeAttribute("aria-invalid");
      setFieldMessage(field, "");
      invalid.delete(field);
    }
    function refreshValidation() {
      if (!invalid.size) return;
      const stillInvalid = new Set();
      editor.read((message, field) => {
        if (!invalid.has(field)) return;
        setFieldMessage(field, message);
        stillInvalid.add(field);
      });
      invalid.forEach(field => { if (!stillInvalid.has(field)) clear(field); });
    }
    editor.box.addEventListener("change", refreshValidation);
    return {
      ...editor, refreshValidation,
      read(flag) {
        if (!flag) return editor.read();
        invalid.forEach(clear);
        return editor.read((message, field) => {
          if (revealGrant) grantExpanders.get(field.closest(".user-content-grant"))?.();
          if (!fieldMessages.has(field)) field.after(attachFieldMessage(field));
          field.setAttribute("aria-invalid", "true");
          setFieldMessage(field, message);
          invalid.add(field);
          flag(field, fieldMessages.get(field));
        });
      }
    };
  }

  function createClassAlchemyEditor(prefix, index, value) {
    const box = element("div", "user-content-box user-content-compact");
    const toggle = choice("checkbox", { id: `${prefix}-alchemy-enabled-${index}`, checked: Boolean(value), text: "調製藥劑" });
    const templateError = "請至少為一個方案選擇製作物品的範本。";
    const message = attachFieldMessage(toggle.input);
    const missingHint = element("p", "user-content-note", "也可取消勾選「調製藥劑」。");
    const bank = selectInput(`${prefix}-alchemy-bank-${index}`, Object.entries(CLASS_ALCHEMY_BANKS), value?.bank || "none");
    const minLevel = selectInput(`${prefix}-alchemy-min-level-${index}`, [["", "請選擇"],
      ...Array.from({ length: SPELL_LEVEL_MAX }, (_, index) => [String(index + 1), `${index + 1} 環`])], String(value?.minLevel ?? ""));
    attachFieldMessage(bank);
    attachFieldMessage(minLevel);
    const selected = labeled("最低法術環階", minLevel);
    const settings = element("div", "user-content-list");
    settings.append(element("p", "user-content-note", "請至少為一個方案選擇物品範本。角色學會該方案後才能調製。"),
      labeled("可用的法術位", bank), selected);
    box.append(toggle.row, message, missingHint, settings);
    let hasOptionSet = false;
    let hasTemplate = false;
    function sync() {
      box.hidden = !hasOptionSet && !toggle.input.checked;
      settings.hidden = !toggle.input.checked;
      selected.hidden = bank.value === "none";
      const missing = toggle.input.checked && !hasTemplate;
      setFieldMessage(toggle.input, missing ? templateError : "");
      missingHint.hidden = !missing;
      if (missing) toggle.input.setAttribute("aria-invalid", "true");
      else toggle.input.removeAttribute("aria-invalid");
    }
    toggle.input.addEventListener("change", sync);
    bank.addEventListener("change", sync);
    return {
      box,
      syncCrafting(enabled, available) {
        hasOptionSet = enabled;
        hasTemplate = available;
        sync();
      },
      read(flag, crafting) {
        if (!toggle.input.checked) return null;
        if (!crafting) flag(templateError, toggle.input);
        if (!Object.hasOwn(CLASS_ALCHEMY_BANKS, bank.value)) flag("請選擇可用的法術位。", bank);
        if (bank.value === "none") return { bank: "none" };
        if (!isInt(Number(minLevel.value), 1, SPELL_LEVEL_MAX)) flag(`請選擇 1～${SPELL_LEVEL_MAX} 環。`, minLevel);
        return { bank: bank.value, minLevel: Number(minLevel.value) };
      }
    };
  }

  // 全部欄位建立後再同步。來源或選項被刪除時保留勾選，讓作者明確修正。
  function createModeConditionEditor({ id, value, getModeSources, getLevel = () => 1, onModeChange = () => {}, mainClass = false,
    hintState, parentCondition }) {
    const box = element("div", "user-content-compact user-mode-condition");
    const container = mainClass ? element("details", "user-editor-fold") : box;
    const summary = mainClass ? element("span", "user-editor-fold__value") : null;
    if (mainClass) {
      const heading = element("summary", "", "能力生效條件");
      heading.append(summary);
      container.append(heading, box);
    }
    const source = selectInput(id + "-source", [], "");
    const sourceLine = compactLine("依哪份清單？", source);
    sourceLine.head.id = id + "-label";
    source.setAttribute("aria-labelledby", sourceLine.head.id);
    sourceLine.line.appendChild(attachFieldMessage(source));
    const checks = element("div", "user-content-ticks");
    checks.setAttribute("role", "group");
    checks.setAttribute("aria-label", hintState ? "選到哪一項時顯示這筆提示？" : "玩家選到哪一項時生效？");
    const choiceLine = compactLine("適用選項", checks);
    const note = element("span", "user-content-note", "玩家選到其中一項才會生效。");
    if (hintState) note.setAttribute("aria-live", "polite");
    choiceLine.body.appendChild(note);
    container.hidden = true;
    let feature = value?.feature || 0;
    let options = [...(value?.options || [])];
    let lastItems = "";
    const optionName = (item, index) => item.name || "選項 " + (index + 1);
    const sources = () => getModeSources().filter(entry => entry.level <= getLevel() && entry.items.length);
    function sync() {
      const available = sources();
      container.hidden = !feature && !available.length;
      if (container.hidden) {
        if (box.firstChild) box.replaceChildren();
        return;
      }
      if (!box.firstChild) box.append(sourceLine.line, choiceLine.line);
      const current = available.find(entry => entry.n === feature);
      source.replaceChildren(new Option("不限制選項", ""), ...available.map(entry =>
        new Option((entry.hideLevel ? "" : entry.level + " 級　") + (entry.name || "未命名"), String(entry.n))));
      if (feature && !current) source.appendChild(new Option("原選擇已無法使用，請重選", String(feature)));
      source.value = feature ? String(feature) : "";
      source.title = source.selectedOptions[0]?.textContent || "";
      if (summary) {
        const chosen = current?.items.filter(item => options.includes(item.n)) || [];
        const valid = chosen.length && chosen.length === options.length;
        summary.textContent = !feature ? "" : valid ? `${source.title}（${chosen.length} 項）` : "待選擇適用選項";
      }
      choiceLine.line.hidden = !current;
      if (hintState && current) {
        const parent = parentCondition?.selection();
        const allowed = parent?.feature === feature ? current.items.filter(item => parent.options.includes(item.n)) : [];
        const conflict = allowed.length > 0 && options.length > 0 && !allowed.some(item => options.includes(item.n));
        const names = allowed.map(item => optionName(item, current.items.indexOf(item)));
        const message = conflict ? `這筆提示不會顯示。請勾選「${names.join("」或「")}」，或選「不限制選項」。`
          : hintState() ? "選到任一項，且符合跑團狀態時才顯示這筆提示。" : "選到任一項才顯示這筆提示。";
        note.classList.toggle("user-subclass-options__warning", conflict);
        if (note.textContent !== message) note.textContent = message;
      }
      const items = current ? [...current.items, ...options.filter(n => !current.items.some(item => item.n === n))
        .map(n => ({ n, name: "已刪除，請取消勾選" }))] : [];
      const signature = JSON.stringify([feature, items]);
      if (signature === lastItems) return;
      lastItems = signature;
      checks.replaceChildren(...items.map((item, index) => {
        const { n } = item;
        const { label, input } = compactCheck(id + "-item-" + n, String(n), options.includes(n), optionName(item, index));
        input.addEventListener("change", () => {
          options = input.checked ? [...options, n] : options.filter(value => value !== n);
          if (options.length && options.every(n => current.items.some(item => item.n === n))) {
            source.removeAttribute("aria-invalid");
            setFieldMessage(source, "");
          }
          sync();
        });
        return label;
      }));
    }
    source.addEventListener("change", () => {
      feature = Number(source.value);
      options = [];
      sync();
      onModeChange();
    });
    const editor = {
      box: container, sync, selected: () => feature, selection: () => ({ feature, options: [...options] }),
      read(flag = () => {}) {
        if (!feature) return {};
        const current = sources().find(entry => entry.n === feature);
        if (!current) flag(getModeSources().some(entry => entry.hideLevel)
          ? "請先加上選項清單，或選「不限制選項」。"
          : "請改選同級或更早取得的選項清單，或選「不限制選項」。", source);
        else if (!options.length) flag("請至少勾選一個適用選項。", source);
        else if (options.some(n => !current.items.some(item => item.n === n))) flag("請取消勾選已刪除的選項。", source);
        return { modeCondition: editor.selection() };
      }
    };
    return mainClass ? withGrantFieldValidation(editor) : editor;
  }

  function createFeatureOptionEditor({ prefix, index, nextIndex, value, level, editorTable = () => [], editorContext = () => null,
    optionTextUsed = () => 0, syncOptionCounts, onModeChange = () => {}, singleOnly = false, featMode = false, ownerLabel = "能力",
    strictFixedChoices = false, createTemplateEditor, armorModes = false, classChoices = false }) {
    const set0 = value.optionSet || null;
    let itemSeq = Math.max(set0?.itemSeq || value.optionSetSeq || 0, ...(set0?.items || []).map(item => item.n));
    let items = [];
    let enabled = Boolean(set0);
    const wrap = element("div", "user-subclass-optionset-wrap");
    const addSet = element("button", "user-content-add user-subclass-optionset__add", "＋ 新增玩家選項");
    addSet.type = "button";
    const box = element("fieldset", "user-content-box user-content-compact user-subclass-optionset");
    box.appendChild(element("legend", "", "玩家選項"));
    const radio = (mode, text) => {
      const label = element("label", "user-content-tick");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = `${prefix}-optionset-mode-${index}`;
      input.id = `${prefix}-optionset-mode-${index}-${mode}`;
      input.value = mode;
      input.checked = (set0?.mode || "single") === mode;
      input.dataset.stateTransient = "true";
      label.append(input, document.createTextNode(text));
      return { label, input };
    };
    const singleRadio = radio("single", "單選");
    const learnRadio = radio("learn", "指定可選數量");
    const ticks = element("div", "user-content-ticks");
    ticks.append(singleRadio.label, learnRadio.label);
    const kindLine = compactLine("可選數量", ticks);
    kindLine.line.setAttribute("role", "radiogroup");
    kindLine.line.setAttribute("aria-label", "可選數量");
    kindLine.line.classList.add("user-subclass-optionset__kind");
    kindLine.line.hidden = singleOnly;
    const armorToggle = armorModes ? choice("checkbox", { id: `${prefix}-armor-mode-${index}`, checked: Boolean(value.armorMode), text: "把選項設為護甲模式" }) : null;
    const armorTarget = armorModes && selectInput(`${prefix}-armor-mode-target-${index}`,
      [["", "請選擇"], ...Object.entries(CLASS_ARMOR_MODE_TARGETS)], value.armorMode?.target || "");
    if (armorTarget) attachFieldMessage(armorTarget);
    const armorTargetField = armorTarget && labeled("可用護甲", armorTarget);
    const changeOn = selectInput(`${prefix}-optionset-change-${index}`, Object.entries(OPTION_CHANGE_LABELS), set0?.changeOn || (singleOnly ? "never" : "rest"));
    changeOn.setAttribute("aria-label", "何時可以更換選項");
    const changeLine = compactLine("何時可以更換選項", changeOn);
    let sheet = set0?.sheet;
    const showOnSheet = choice("checkbox", { id: `${prefix}-optionset-sheet-${index}`, checked: sheet === true,
      text: "讓玩家在數值頁直接選擇" });
    const sheetLabel = textInput(`${prefix}-optionset-sheet-label-${index}`, set0?.sheetLabel || "", 16);
    const sheetField = labeled("數值頁欄位名稱（選填）", sheetLabel, counter(sheetLabel, () => 16).output);
    sheetField.appendChild(element("p", "user-content-note", "留空時使用" + ownerLabel + "名稱。"));
    const sheetSettings = element("div", "user-content-list");
    sheetSettings.append(showOnSheet.row, sheetField);
    function syncSheet(referenced) {
      showOnSheet.input.checked = sheet ?? Boolean(referenced);
      sheetField.hidden = !showOnSheet.input.checked;
    }
    showOnSheet.input.addEventListener("change", () => {
      sheet = showOnSheet.input.checked;
      syncSheet();
    });
    syncSheet();
    const blankChangeOn = armorModes && new Option("請選擇", "");
    const generalTimings = Array.from(changeOn.options).filter(option => ["levelUp", "anytime"].includes(option.value));
    if (armorModes) {
      attachFieldMessage(changeOn);
      changeLine.line.appendChild(fieldMessages.get(changeOn));
    }
    const countKind = selectInput(`${prefix}-optionset-count-kind-${index}`, [["fixed", "固定項數"], ["table", "依等級成長表調整"], ["formula", "依公式決定"]],
      set0?.count?.formula !== undefined ? "formula" : isPlainObject(set0?.count) ? "table" : "fixed");
    countKind.setAttribute("aria-label", "可選數量的計算方式");
    const countNumber = numberInput(`${prefix}-optionset-count-${index}`, Number.isInteger(set0?.count) ? set0.count : 1, 1, SUBCLASS_LIMITS.learnOptions[1]);
    countNumber.setAttribute("aria-label", "選幾項");
    const countColumn = selectInput(`${prefix}-optionset-column-${index}`, [], "");
    countColumn.setAttribute("aria-label", "決定可選項數的等級成長表欄位");
    attachFieldMessage(countColumn);
    const countFormula = textInput(prefix + "-optionset-formula-" + index, set0?.count?.formula || "", null, { truncate: false });
    const countField = labeled("可選項數公式", countFormula);
    const formulaEditor = globalScope.UserFormulaEditor.attach(countFormula, { label: "可選項數", usage: "count" });
    const countUnit = element("span", "user-content-choice-text", "項");
    const countNote = element("span", "user-content-note user-subclass-optionset__levels");
    const countLine = compactLine("可選數量的計算方式", countKind, countNumber, countUnit, countColumn, countNote);
    [countNumber, countColumn].forEach(input => countLine.line.appendChild(fieldMessages.get(input)));
    const modeNote = element("div", "user-subclass-optionset__guide");
    const craftingSettings = element("div", "user-content-name-row");
    const craftingLimit = createTemplateEditor && numberInput(`${prefix}-crafting-limit-${index}`, value.crafting?.limit ?? 1, 1, CLASS_CRAFTING_MAX);
    const craftingExpiry = createTemplateEditor && selectInput(`${prefix}-crafting-expiry-${index}`,
      Object.entries(CLASS_CRAFTING_EXPIRY), value.crafting?.expiry ?? "nextLongRest");
    const alchemy = createTemplateEditor ? createClassAlchemyEditor(prefix, index, value.alchemy) : null;
    if (createTemplateEditor) craftingSettings.append(labeled("最多同時保有", craftingLimit), labeled("期限", craftingExpiry));
    const listHead = element("div", "user-content-section__head");
    const listCount = element("span", "user-content-counter");
    const textTotal = element("div", "user-content-note");
    const listTitle = element("span", "user-subclass-optionset__title", "填寫選項");
    listHead.append(listTitle, listCount);
    const list = element("div", "user-content-list user-subclass-optionset__items");
    const addItem = element("button", "user-content-add", "＋ 新增選項");
    addItem.id = `${prefix}-optionset-add-${index}`;
    addItem.type = "button";
    const removeSet = element("button", "user-content-item__remove", "移除所有選項");
    removeSet.type = "button";
    const tools = element("div", "user-content-tools");
    tools.append(addItem, removeSet);
    box.append(kindLine.line, changeLine.line, countLine.line, countField, sheetSettings);
    if (armorModes) box.append(armorToggle.row, armorTargetField);
    box.appendChild(modeNote);
    if (createTemplateEditor) box.appendChild(craftingSettings);
    box.append(listHead, list, tools, textTotal);
    const optionsFold = foldEditor(box, () => {
      if (!enabled) return "";
      const count = learnRadio.input.checked ? countKind.value === "fixed" ? countNumber.value : "" : "1";
      return items.length + " 項" + (count ? "選 " + count : countKind.value === "formula" ? "，依公式決定數量" : "，依等級決定數量");
    }, "玩家在角色卡選擇後，會自動套用所選項目的效果。");
    wrap.append(addSet, optionsFold);
    if (alchemy) wrap.appendChild(alchemy.box);
    const mode = () => learnRadio.input.checked ? "learn" : "single";
    const usingArmorMode = () => mode() === "single" && armorToggle?.input.checked === true;
    const optionGrantNote = () => usingArmorMode() ? "穿著指定的護甲並啟用這個模式時，角色卡會自動套用這些效果。"
      : "玩家選這項後，角色卡會自動套用你指定的效果，例如獲得火焰抗性。";
    const limits = () => mode() === "learn" ? SUBCLASS_LIMITS.learnOptions : SUBCLASS_LIMITS.singleOptions;
    // 依等級表調整時，只列出數量有變化的等級。
    function syncColumnOptions() {
      const previous = countColumn.value || (set0?.count?.column ? String(set0.count.column) : "");
      const numberColumns = editorTable().filter(column => column.kind === "number");
      countColumn.replaceChildren(...(numberColumns.length ? numberColumns.map(column => new Option(column.label, String(column.n)))
        : [new Option("等級成長表沒有數字欄", "")]));
      if (previous && !numberColumns.some(column => String(column.n) === previous)) countColumn.appendChild(new Option("（這一欄已不在或不是數字）", previous));
      countColumn.value = previous && Array.from(countColumn.options).some(option => option.value === previous) ? previous : countColumn.options[0]?.value || "";
      const column = numberColumns.find(item => String(item.n) === countColumn.value);
      countNote.textContent = column && countKind.value === "table" ? column.values.map(entry => `${entry.level} 級 ${entry.value} 項`).join("、") : "";
    }
    function syncCrafting() {
      const canCraft = enabled && !usingArmorMode();
      const hasTemplate = canCraft && items.some(item => item.templateEditor?.read());
      craftingSettings.hidden = !hasTemplate;
      alchemy?.syncCrafting(canCraft, hasTemplate);
    }

    function syncGuide() {
      if (!enabled) return;
      const hasChoice = classChoices && items.some(item => item.playerChoice.value);
      const [min, max] = limits();
      if (items.length < min || items.length > max) {
        modeNote.textContent = `請列出 ${min}～${max} 個${usingArmorMode() ? "護甲模式" : "選項"}，讓玩家挑選。`;
      } else if (usingArmorMode()) {
        modeNote.textContent = "玩家選擇模式時，會把它綁定在當時穿的護甲上。換下那件護甲，效果就會暫停。";
      } else if (featMode) {
        modeNote.textContent = "玩家在專長下方選 1 項，角色卡會套用所選的效果。";
      } else if (countKind.value === "formula" && mode() === "learn") {
        modeNote.textContent = "公式決定可選項數，結果應在 1 到 " + items.length + " 之間。";
      } else if (countKind.value === "table" && mode() === "learn") {
        modeNote.textContent = "玩家能選幾項，取決於該職業等級在這一欄的數字。升級時可換掉 1 項，名額增加時會提醒補選。";
      } else if (mode() === "learn") {
        const count = Number(countNumber.value);
        if (isInt(count, 1, items.length)) {
          modeNote.replaceChildren(element("strong", "", `玩家從 ${items.length} 項中選 ${count} 項`),
            "升級時可以換掉 1 項。想提供更多選擇，請在清單底部新增選項。");
        } else modeNote.textContent = `目前有 ${items.length} 個選項。請填入 1～${items.length}，或先新增選項。`;
      } else if (hasChoice) {
        const heading = element("strong", "", `玩家從 ${items.length} 項中選 1 項`);
        modeNote.replaceChildren(heading, ...items.map(({ name, playerChoice }, position) => {
          const label = name.value.trim() || `選項 ${position + 1}`;
          return element("div", "", `${label} → ${playerChoice.selectedOptions[0].textContent}`);
        }));
      } else if (classChoices && items.length === 2 && items.some(item => !item.name.value.trim())) {
        modeNote.replaceChildren(element("strong", "", "二選一範例"),
          "填好名稱和說明就能二選一。若要再選專長或戲法，請用下拉選單。",
          element("div", "", "戰鬥訓練 → 選 1 個戰鬥風格專長"),
          element("div", "", "自然之聲 → 選 2 種德魯伊戲法"));
      } else {
        modeNote.textContent = `玩家從 ${items.length} 項中選 1 項，角色卡只會套用該項的效果。`;
      }
      if (hasChoice && (usingArmorMode() || mode() === "learn")) {
        modeNote.appendChild(element("strong", "", "儲存後會移除各選項的專長與戲法設定。要保留設定，請選「單選」並取消護甲模式。"));
      }
    }

    function syncCounts() {
      const [, max] = limits();
      if (createTemplateEditor) syncCrafting();
      syncGuide();
      listCount.textContent = `已列 ${items.length} 項，最多 ${max} 項`;
      const used = optionTextUsed();
      textTotal.hidden = singleOnly;
      textTotal.textContent = `所有能力的選項說明合計 ${used}／${SUBCLASS_LIMITS.optionTextTotal} 字`;
      textTotal.classList.toggle("user-content-counter--full", used >= SUBCLASS_LIMITS.optionTextTotal);
      addItem.disabled = items.length >= max || itemSeq >= SUBCLASS_LIMITS.itemSeq;
      const outOfIds = !items.length && itemSeq > SUBCLASS_LIMITS.itemSeq - 2;
      addSet.disabled = outOfIds;
      addSet.title = outOfIds ? "這項能力的選項已達序號上限。" : "";
      items.forEach((item, itemIndex) => {
        item.up.disabled = itemIndex === 0;
        item.down.disabled = itemIndex === items.length - 1;
        item.syncTitle(itemIndex);
      });
    }
    function syncAllCounts() {
      if (syncOptionCounts) syncOptionCounts();
      else syncCounts();
    }
    function syncMode() {
      const learnMode = mode() === "learn";
      const armorMode = usingArmorMode();
      if (armorModes) {
        armorToggle.row.hidden = learnMode;
        armorTargetField.hidden = !armorMode;
        if (armorMode && !blankChangeOn.parentNode) {
          changeOn.prepend(blankChangeOn);
          if (generalTimings.some(option => option.selected)) changeOn.value = "";
          generalTimings.forEach(option => option.remove());
        }
        if (!armorMode && blankChangeOn.parentNode) {
          if (!changeOn.value) changeOn.value = "rest";
          blankChangeOn.remove();
          changeOn.append(...generalTimings);
        }
        listTitle.textContent = armorMode ? "填寫護甲模式" : "填寫選項";
        addItem.textContent = armorMode ? "＋ 新增護甲模式" : "＋ 新增選項";
        items.forEach(item => {
          item.nameLabel.textContent = armorMode ? "模式名稱（必填）" : "選項名稱（必填）";
          if (item.choiceField) item.choiceField.hidden = armorMode || learnMode;
          if (item.templateEditor) item.templateEditor.box.hidden = armorMode;
          const note = item.grants()?.box.querySelector('[data-grant-note="base"]');
          if (note) note.textContent = optionGrantNote();
        });
      }
      changeLine.line.hidden = learnMode;
      sheetSettings.hidden = featMode || learnMode || armorMode;
      countLine.line.hidden = !learnMode;
      const table = countKind.value === "table";
      countNumber.hidden = countKind.value !== "fixed";
      countUnit.hidden = countNumber.hidden;
      countField.hidden = !learnMode || countKind.value !== "formula";
      countFormula.disabled = countField.hidden;
      countColumn.hidden = !table;
      syncColumnOptions();
      syncCounts();
    }
    function setEnabled(on, focus = false) {
      enabled = on;
      optionsFold.hidden = !on;
      optionsFold.open = on;
      addSet.hidden = on;
      if (on && !items.length) {
        addOptionItem(null);
        addOptionItem(null);
      }
      syncAllCounts();
      onModeChange();
      if (focus) (on ? (singleOnly ? changeOn : singleRadio.input) : addSet).focus();
    }
    function addOptionItem(item = null, focus = false) {
      const itemIndex = nextIndex();
      const current = item || { n: ++itemSeq, name: "", text: "" };
      const fieldset = element("fieldset", "user-content-item user-subclass-option-item");
      const legend = element("span", "user-content-item__legend");
      legend.id = `${prefix}-option-title-${itemIndex}`;
      fieldset.setAttribute("aria-labelledby", legend.id);
      const head = element("div", "user-subclass-option-item__tools");
      const iconButton = (text, label) => {
        const button = element("button", "user-content-icon-button", text);
        button.type = "button";
        button.setAttribute("aria-label", label);
        return button;
      };
      const up = iconButton("↑", "上移這個選項");
      const down = iconButton("↓", "下移這個選項");
      const remove = element("button", "user-content-item__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個選項");
      head.append(legend, up, down, remove);
      const name = textInput(`${prefix}-option-name-${itemIndex}`, current.name, LIMITS.name);
      const nameCounter = counter(name, () => LIMITS.name);
      const nameField = labeled(usingArmorMode() ? "模式名稱（必填）" : "選項名稱（必填）", name, nameCounter.output);
      const text = textInput(`${prefix}-option-text-${itemIndex}`, current.text, SUBCLASS_LIMITS.optionText, { multiline: true });
      text.rows = 2;
      const textCounter = counter(text, () => SUBCLASS_LIMITS.optionText);
      const textField = labeled("給玩家的說明（必填）", text, textCounter.output);
      text.placeholder = "說明選這項會獲得什麼，以及怎麼使用。";
      const playerChoice = classChoices && selectInput(`${prefix}-option-choice-${itemIndex}`, [
        ["", "不用再選"], ["style", "選 1 個戰鬥風格專長"],
        ...SPELL_CLASS_IDS.filter(spellListHasCantrips).map(id => [id, `選 2 種${SPELL_CLASS_LABELS[id]}戲法`])
      ], current.playerChoice?.list || current.playerChoice?.kind || "");
      const choiceField = playerChoice && labeled("選這項後，玩家還要選什麼？", playerChoice);
      if (choiceField) {
        choiceField.hidden = usingArmorMode() || mode() !== "single";
        playerChoice.addEventListener("change", syncGuide);
      }
      let grantEditor = null;
      const grantBox = element("div", "user-subclass-option-item__grants");
      const addGrant = element("button", "user-content-add", "＋ 設定角色卡自動套用的效果");
      addGrant.type = "button";
      const showGrants = () => {
        if (!grantEditor) {
          grantEditor = createGrantEditor({ prefix: `${prefix}-o${itemIndex}`, nextIndex, grants0: current.grants || {}, fixedOnly: true, strictFixedChoices,
            ...(strictFixedChoices ? { allowGrant: classOptionAllowsGrant } : {}),
            inline: true, legend: "角色卡自動套用的效果", addLabel: "＋ 選擇效果",
            baseNote: optionGrantNote() });
          grantBox.appendChild(grantEditor.box);
        }
        addGrant.hidden = true;
      };
      grantBox.appendChild(addGrant);
      addGrant.addEventListener("click", () => { showGrants(); grantEditor.box.querySelector("select")?.focus(); });
      attachNameTips(textField, text, { kind: "text", grantKeys: () => grantEditor?.keys() || [], context: editorContext });
      const templateEditor = createTemplateEditor?.({ index: itemIndex, value: item?.template, onChange: syncCrafting });
      if (templateEditor && usingArmorMode()) templateEditor.box.hidden = true;
      const entry = { n: current.n, fieldset, up, down, name, nameLabel: nameField.querySelector("label"), text, templateEditor,
        playerChoice, choiceField,
        extras: extrasOf(item, ["n", "name", "text", "grants", ...(createTemplateEditor ? ["template"] : []), ...(classChoices ? ["playerChoice"] : [])]),
        grants: () => grantEditor, original: item,
        syncTitle(position) {
          legend.textContent = `${usingArmorMode() ? "模式" : "選項"} ${position + 1}`;
        } };
      if (current.grants) showGrants();
      name.addEventListener("input", () => { syncCounts(); onModeChange(); });
      text.addEventListener("input", syncAllCounts);
      const move = offset => {
        const position = items.indexOf(entry);
        const target = position + offset;
        if (target < 0 || target >= items.length) return;
        items.splice(position, 1);
        items.splice(target, 0, entry);
        if (offset < 0) list.insertBefore(fieldset, items[target + 1].fieldset);
        else list.insertBefore(fieldset, items[target - 1].fieldset.nextSibling);
        syncCounts();
        onModeChange();
        (offset < 0 ? up : down).focus();
      };
      up.addEventListener("click", () => move(-1));
      down.addEventListener("click", () => move(1));
      remove.addEventListener("click", () => {
        items = items.filter(other => other !== entry);
        fieldset.remove();
        syncAllCounts();
        onModeChange();
        addItem.focus();
      });
      fieldset.append(head, nameField, textField);
      if (choiceField) fieldset.appendChild(choiceField);
      fieldset.appendChild(grantBox);
      if (templateEditor) fieldset.appendChild(templateEditor.box);
      list.appendChild(fieldset);
      items.push(entry);
      syncAllCounts();
      if (focus) {
        onModeChange();
        name.focus();
      }
    }
    addSet.addEventListener("click", () => setEnabled(true, true));
    removeSet.addEventListener("click", () => setEnabled(false, true));
    [singleRadio.input, learnRadio.input, armorToggle?.input].forEach(input => input?.addEventListener("change", () => {
      syncMode();
      onModeChange();
    }));
    countKind.addEventListener("change", syncMode);
    countNumber.addEventListener("input", syncGuide);
    countColumn.addEventListener("change", syncColumnOptions);
    addItem.addEventListener("click", () => addOptionItem(null, true));
    (set0?.items || []).forEach(item => addOptionItem(item));
    optionsFold.hidden = !enabled;
    addSet.hidden = enabled;
    syncMode();
    return {
      box: wrap,
      modeItems: () => enabled && mode() === "single" && !usingArmorMode() ? items.map(item => ({ n: item.n, name: item.name.value.trim() })) : [],
      // 移除整份清單只會收起欄位。勾選值也可能來自自動判定，關閉編輯器前要比對作者的實際設定。
      syncSheet, snapshot: () => [enabled, sheet],
      textLength: () => enabled ? items.reduce((total, item) => total + item.text.value.length, 0) : 0,
      syncCounts,
      issuedSequence: () => itemSeq,
      columnReference: () => enabled && mode() === "learn" && countKind.value === "table" ? Number(countColumn.value) || null : null,
      onTableChange: syncMode,
      readAlchemy: (flag, crafting) => alchemy?.read(flag, crafting) || null,
      readCrafting(flag, optionSet) {
        if (!createTemplateEditor || !optionSet?.items.some(item => item.template)) return null;
        const limit = Number(craftingLimit.value);
        if (!isInt(limit, 1, CLASS_CRAFTING_MAX)) flag(`請填寫 1～${CLASS_CRAFTING_MAX} 的整數。`, craftingLimit);
        return { limit, expiry: craftingExpiry.value };
      },
      readArmorMode(flag) {
        if (!enabled || !usingArmorMode()) return null;
        if (!Object.hasOwn(CLASS_ARMOR_MODE_TARGETS, armorTarget.value)) flag("請選擇可用護甲。", armorTarget);
        return { target: armorTarget.value };
      },
      read(flag, table) {
        if (!enabled) return null;
        const featureLevel = Number(level.value) || 1;
        const armorMode = usingArmorMode();
        const [min, max] = limits();
        if (armorMode && !Object.hasOwn(OPTION_CHANGE_LABELS, changeOn.value)) flag("請選擇何時可以更換選項。", changeOn);
        const armorCountError = "請設定 2～4 個護甲模式。";
        if (items.length < min) flag(armorMode ? armorCountError : `請新增選項，讓玩家至少有 ${min} 項可以挑選。`, addItem);
        else if (items.length > max) flag(armorMode ? armorCountError : `這份清單最多能有 ${max} 個選項，請刪除多出的選項。`, items[max].name);
        const result = { mode: mode() };
        if (mode() === "single") {
          result.changeOn = changeOn.value;
          if (!armorMode) {
            if (typeof sheet === "boolean") result.sheet = sheet;
            const label = sheetLabel.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
            if (label) result.sheetLabel = label;
          }
        } else if (countKind.value === "fixed") {
          const count = Number(countNumber.value);
          if (!Number.isInteger(count) || count < 1 || count > Math.max(1, items.length)) flag(`請填 1～${Math.max(1, items.length)}（不能比選項多）。`, countNumber);
          result.count = count;
        } else if (countKind.value === "formula") {
          const error = formulaEditor.validate();
          if (error) flag(error, countFormula);
          result.count = { formula: countFormula.value.trim() };
        } else {
          const column = table.find(item => item.kind === "number" && String(item.n) === countColumn.value);
          if (!column) flag("請在等級成長表新增數字欄，或將可選數量的計算方式改為「固定項數」。", countColumn);
          else if (!(tableValueAt(column, featureLevel) >= 1)) flag(`「${column.label}」在 ${featureLevel} 級還沒有值（至少要 1）。`, countColumn);
          else if (tableColumnMax(column) > items.length) flag(`「${column.label}」最多是 ${tableColumnMax(column)}，選項只有 ${items.length} 個。`, countColumn);
          result.count = { column: Number(countColumn.value) };
        }
        result.itemSeq = itemSeq;
        result.items = items.map(item => {
          const name = item.name.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!name) flag(armorMode ? "請填寫模式名稱。" : strictFixedChoices && !item.name.value.length ? "請填寫選項名稱。" : "名稱不能只有空白。", item.name, !item.name.value.length);
          const text = item.text.value.replace(/\r\n?/gu, "\n").replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!text) flag(strictFixedChoices && !item.text.value.length ? "請填寫說明。" : "說明不能只有空白。", item.text, !item.text.value.length);
          const grants = item.grants()?.read(flag, item.original?.grants) || extrasOf(item.original?.grants, GRANT_KEYS);
          const template = armorMode ? null : item.templateEditor?.read();
          const choice = !armorMode && mode() === "single" && item.playerChoice?.value;
          const playerChoice = choice === "style" ? { kind: "style" } : choice ? { kind: "cantrips", list: choice } : null;
          return { n: item.n, name, text, ...(playerChoice ? { playerChoice } : {}),
            ...(Object.keys(grants).length ? { grants } : {}), ...(template ? { template } : {}), ...item.extras };
        });
        return { ...result, ...extrasOf(set0, ["mode", "changeOn", "sheet", "sheetLabel", "count", "itemSeq", "items"]) };
      },
      setDisabled(on) { wrap.hidden = on; }
    };
  }

  // 主職與子職共用欄位格式、逐級沿用與欄號。
  function createFeatureTableEditor({ prefix, draft, nextIndex, onChange, collapsible = false }) {
    let tableSeq = Math.max(draft.tableSeq || 0, ...(draft.table || []).map(column => column.n));
    let tableColumns = [];
    const tableSection = element(collapsible ? "details" : "section", "user-content-section user-subclass-table");
    const allColumns = new Map();
    let ready = false;
    let columnCache = null;
    const notify = () => {
      columnCache = null;
      if (ready) onChange();
    };
    const tableHead = element("div", "user-content-section__head");
    const heading = element("summary", "", "等級成長表（選填）");
    const tableCount = element("span", "user-content-counter");
    tableHead.append(element("h3", "user-content-section__title", "等級成長表（選填）"), tableCount);
    const tableColumnList = element("div", "user-subclass-table__columns");
    const addColumn = element("button", "user-content-add", "＋新增一欄");
    addColumn.type = "button";
    const columnLimitNote = element("span", "user-content-note", `最多 ${SUBCLASS_LIMITS.tableColumns} 欄`);
    const tableTools = element("div", "user-content-tools");
    tableTools.append(addColumn, columnLimitNote);
    const tableGrid = element("table", "user-subclass-table__grid");
    tableGrid.hidden = true;
    const empty = element("p", "user-content-note", "還沒有等級成長表欄位。");
    const referenceMessage = element("p", "user-content-field-message");
    referenceMessage.tabIndex = -1;
    referenceMessage.dataset.kind = "error";
    referenceMessage.hidden = true;
    const gridWrap = element("div", "option-library-table-wrap");
    gridWrap.setAttribute("role", "region");
    gridWrap.setAttribute("aria-label", "各等級的數值");
    gridWrap.tabIndex = 0;
    gridWrap.append(tableGrid);
    if (collapsible) {
      tableSection.classList.add("user-editor-fold");
      tableCount.className = "user-editor-fold__value";
      heading.append(tableCount);
      tableSection.append(heading,
        element("p", "user-content-note", "只填數值改變的等級；之後各級會沿用。第一個值之前沒有數值。"),
        element("p", "user-content-note", "例如 3、d6、2d6。數字與骰子請分欄。整數欄可用於次數或能力選項數。"),
        referenceMessage, empty, tableColumnList, tableTools, gridWrap);
    } else {
      tableSection.append(tableHead, element("p", "user-content-note", "像職業特性表：每一欄是一個會隨等級變化的數值，只在數值改變的那一級填，之後的等級會自動沿用（灰字）。"),
        element("p", "user-content-note", "例如野蠻人的「狂暴次數」1 級填 2、3 級填 3；吟遊詩人的「激勵骰」1 級填 d6、5 級填 d8；盜賊的「偷襲」1 級填 1d6、3 級填 2d6。"),
        tableColumnList, tableTools, tableGrid);
    }

    // 一欄目前填的格：[{ level, input, raw（存的值）或 null（看不懂）}]（空格不列）。
    const columnCells = column => column.cells.map((input, index) => ({ level: index + 1, input, raw: tableCellFromInput(input.value) }))
      .filter(cell => cell.raw !== "");
    // 寬鬆讀一欄（編輯中的名稱、(i)、次數資源的下拉用）：欄名、種類都對才算；不合格回傳 null。
    function readRows(column, cells) {
      return cells.map(cell => ({ level: cell.level, value: cell.raw,
        ...extrasOf(column.storedRows.get(cell.level), ["level", "value"]) }));
    }
    function lenientColumn(column) {
      const label = column.label.value.trim();
      const cells = columnCells(column);
      if (tableLabelProblem(label) || !cells.length || cells.some(cell => cell.raw === null)) return null;
      const parsed = cells.map(cell => parseTableCell(cell.raw));
      const kind = parsed.every(Boolean) ? tableColumnKind(parsed) : null;
      return kind ? { n: column.n, label, kind, values: readRows(column, cells) } : null;
    }
    const editorTable = () => {
      if (!columnCache) {
        const labels = new Set();
        columnCache = tableColumns.map(lenientColumn).filter(column => column && !labels.has(column.label) && labels.add(column.label));
      }
      return columnCache;
    };

    function renderTableGrid() {
      tableGrid.hidden = !tableColumns.length;
      gridWrap.hidden = tableGrid.hidden;
      empty.hidden = Boolean(tableColumns.length);
      const head = document.createElement("thead");
      const headRow = document.createElement("tr");
      headRow.appendChild(element("th", "", "等級"));
      tableColumns.forEach(column => headRow.appendChild(element("th", "", column.label.value.trim() || `欄 ${tableColumns.indexOf(column) + 1}`)));
      head.appendChild(headRow);
      const body = document.createElement("tbody");
      for (let level = 1; level <= MAX_LEVEL; level += 1) {
        const row = document.createElement("tr");
        row.appendChild(element("th", "", String(level)));
        tableColumns.forEach(column => {
          const cell = document.createElement("td");
          cell.appendChild(column.cells[level - 1]);
          row.appendChild(cell);
        });
        body.appendChild(row);
      }
      tableGrid.replaceChildren(head, body);
    }
    // 空格的灰字：沿用的值（前面都沒填是「—」）；欄名旁的種類。
    function syncTableColumn(column) {
      let carried = "";
      column.cells.forEach(input => {
        const raw = tableCellFromInput(input.value);
        if (raw !== "" && raw !== null) carried = String(raw);
        input.placeholder = input.value.trim() ? "" : carried || "—";
      });
      const cells = columnCells(column).map(cell => cell.raw === null ? null : parseTableCell(cell.raw));
      const kind = cells.length && cells.every(Boolean) ? tableColumnKind(cells) : null;
      column.kindNote.textContent = kind === "number" ? "（數字）" : kind ? "（骰子）" : "";
      column.cells.forEach((input, index) => input.setAttribute("aria-label", `${column.label.value.trim() || `欄 ${tableColumns.indexOf(column) + 1}`} ${index + 1} 級`));
    }
    function syncTable() {
      tableColumns.forEach((column, index) => {
        column.legend.textContent = `欄 ${index + 1}`;
        syncTableColumn(column);
      });
      tableCount.textContent = collapsible && !tableColumns.length ? "" : `${tableColumns.length}／${SUBCLASS_LIMITS.tableColumns} 欄`;
      addColumn.disabled = tableColumns.length >= SUBCLASS_LIMITS.tableColumns || tableSeq >= SUBCLASS_LIMITS.tableSeq;
      columnLimitNote.hidden = !collapsible && !addColumn.disabled;
      columnLimitNote.textContent = tableSeq >= SUBCLASS_LIMITS.tableSeq ? "已達欄位序號上限" : "最多 " + SUBCLASS_LIMITS.tableColumns + " 欄";
      renderTableGrid();
      // 等級表改了：次數資源的「等於等級表」下拉、骰式預覽跟著換。
      notify();
    }
    function addTableColumn(column = null, focus = false) {
      const index = nextIndex();
      const value = column || { n: ++tableSeq, label: "", values: [] };
      const wrap = element("div", "user-subclass-table__column");
      const legend = element("span", "user-subclass-table__legend");
      const label = textInput(`${prefix}-table-label-${index}`, value.label, SUBCLASS_LIMITS.tableLabel);
      label.setAttribute("aria-label", "欄位名稱");
      label.placeholder = collapsible ? "欄名，例如 潮紋次數" : "欄名，例如 鏽紋骰";
      const kindNote = element("span", "user-subclass-table__kind");
      const remove = element("button", "user-content-item__remove", "刪除這欄");
      remove.type = "button";
      const storedRows = new Map((value.values || []).map(row => [row.level, row]));
      const cells = Array.from({ length: MAX_LEVEL }, (_, levelIndex) => {
        const stored = storedRows.get(levelIndex + 1);
        const input = textInput(`${prefix}-table-${index}-${levelIndex + 1}`, stored ? String(stored.value) : "", 6, { truncate: false });
        input.spellcheck = false;
        input.classList.add("user-subclass-table__cell");
        return input;
      });
      const entry = { n: value.n, label, legend, kindNote, cells, wrap, storedRows, extras: extrasOf(column, ["n", "label", "kind", "values"]) };
      wrap.append(legend, label, kindNote, remove);
      // 欄名與這一欄各格的錯誤訊息接在這一欄下面（格子在下面的表裡，訊息放這裡才看得到是哪一欄）。
      [label, ...cells].forEach(input => { const message = fieldMessages.get(input); if (message) wrap.appendChild(message); });
      label.addEventListener("input", syncTable);
      globalScope.UserFormulaEditor.trackColumn(label, value.n);
      cells.forEach(input => input.addEventListener("input", () => {
        syncTableColumn(entry);
        notify();
      }));
      remove.addEventListener("click", () => {
        tableColumns = tableColumns.filter(item => item !== entry);
        wrap.remove();
        syncTable();
        addColumn.focus();
      });
      tableColumnList.appendChild(wrap);
      tableColumns.push(entry);
      allColumns.set(entry.n, entry);
      syncTable();
      if (focus) label.focus();
    }
    addColumn.addEventListener("click", () => addTableColumn(null, true));
    (draft.table || []).forEach(column => addTableColumn(column));
    syncTable();

    ready = true;
    return {
      box: tableSection,
      current: editorTable,
      hasColumn: n => tableColumns.some(column => column.n === n),
      columnLabel: n => allColumns.get(n)?.label.value.trim() || ("欄 " + n),
      sequence: () => tableSeq ? { tableSeq } : {},
      setReferenceMessage(text) {
        referenceMessage.textContent = text;
        referenceMessage.hidden = !text;
      },
      showReferences() {
        tableSection.open = true;
        referenceMessage.focus();
        referenceMessage.scrollIntoView({ block: "center" });
      },
      read(flag = () => {}) {
        // 等級表：欄名規則、同一欄要同一種、至少填一格；看不懂的格點名。
        const table = [];
        const tableLabels = new Map();
        tableColumns.forEach((column, columnIndex) => {
          const label = column.label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          const problem = tableLabelProblem(label);
          if (problem) flag(problem, column.label, !column.label.value.length);
          else if (tableLabels.has(label)) flag(`和欄 ${tableLabels.get(label) + 1} 同名。`, column.label);
          tableLabels.set(label, columnIndex);
          const cells = columnCells(column);
          const unreadable = cells.find(cell => cell.raw === null);
          if (unreadable) flag("請寫數字（3）、一顆骰（d8）或幾顆骰（2d6）。", unreadable.input);
          const parsed = cells.map(cell => cell.raw === null ? null : parseTableCell(cell.raw));
          const badIndex = parsed.findIndex((cell, index) => !cell && cells[index].raw !== null);
          if (badIndex >= 0) flag(`數字請填 0～${SUBCLASS_LIMITS.tableNumber}；骰子最多 ${SUBCLASS_LIMITS.tableDiceCount} 顆、骰面 d3～d100。`, cells[badIndex].input);
          if (!cells.length) flag(`「${label || `欄 ${columnIndex + 1}`}」這一欄還沒填任何值；不要的話按「刪除這欄」。`, column.cells[0]);
          const kind = parsed.length && parsed.every(Boolean) ? tableColumnKind(parsed) : null;
          if (parsed.length && parsed.every(Boolean) && !kind) {
            const firstIsNumber = parsed[0].kind === "number";
            const firstMismatch = parsed.findIndex(cell => (cell.kind === "number") !== firstIsNumber);
            const field = cells[collapsible ? firstMismatch : 0].input;
            flag(`「${label || `欄 ${columnIndex + 1}`}」這一欄有數字也有骰子，請統一寫法。`, field);
          }
          if (kind) table.push({ n: column.n, label, kind, values: readRows(column, cells), ...column.extras });
        });
        return table;
      }
    };
  }

  function createClassFeatureTableEditor({ draft, onChange }) {
    let index = 0;
    const editor = createFeatureTableEditor({ prefix: "user-cl", draft, nextIndex: () => ++index, collapsible: true, onChange });
    return withGrantFieldValidation(editor);
  }

  function createClassFeatureOptionEditor({ index, nextIndex, value, level, classId, editorTable, optionTextUsed, syncOptionCounts, createTemplateEditor, onModeChange }) {
    const editor = createFeatureOptionEditor({ prefix: "user-cl", index, nextIndex, value, level, editorTable,
      editorContext: () => subclassNameContext(classId, editorTable()), optionTextUsed, syncOptionCounts, onModeChange, strictFixedChoices: true, createTemplateEditor, armorModes: true, classChoices: true });
    return withGrantFieldValidation({
      ...editor,
      read(flag = () => {}) {
        const armorMode = editor.readArmorMode(flag);
        const optionSet = editor.read(flag, editorTable());
        const crafting = editor.readCrafting(flag, optionSet);
        return { optionSet, crafting, alchemy: editor.readAlchemy(flag, crafting), armorMode };
      }
    });
  }

  return Object.freeze({
    createClassFeatureGrantEditor, createClassFeatureStateEditors, createClassFeatureAuthorEditors,
    createClassSpellGrantEditor, createFeatureOptionEditor, createFeatureTableEditor, createModeConditionEditor,
    createClassFeatureTableEditor, createClassFeatureOptionEditor
  });
};
