"use strict";

// 編輯魔能祈喚與超魔法作品。
const createUserEditorClassOptions = ({
  globalScope,
  session,
  store: {
    stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage, setStatus, load,
    getFreshEditorLibrary
  },
  kinds: {
    LIMITS, ADD_LIMITS, DELETE_RESTORE_TEXT, MAX_LEVEL, ACTION_MODES, CLASS_OPTION_LIMITS, CLASS_OPTION_ADD_LIMITS,
    CLASS_OPTION_KINDS, CLASS_OPTION_LISTS, CLASS_OPTION_KEYS, grantUsesSlotsByDefault, isUserClassOptionId
  },
  common: { nameBase, cleanItemName, TEXT_CONTROL_CHARS_GLOBAL, classLabel, copyState, extrasOf },
  templates: { DICE_TEMPLATE_MAX_LENGTH, parseDiceTemplate, classOptionNameContext },
  validation: { normalizeClassOption },
  ids: { createClassOptionId },
  effects: { element },
  options: { classOptionById, classOptionsOfKind, builtinClassOptionParts, builtinClassOptionNames, afterClassOptionChange },
  writes: { commitClassOption },
  fields: {
    foldEditor,
    readResolutionField, writeFailureMessage, counters, counter, createFieldErrorSummary, fieldMessages, setFieldMessage, textInput,
    englishNameField, labeled, closeNameTips, attachNameTips, numberInput, selectInput, choice, compactCheck, compactLine,
    dicePreviewText
  },
  grantEditor: { grantExpanders, createGrantEditor, createWorkStateEditor },
  spellEditor: { spellChooserField, spellPaymentFields },
  actionEditor: { defaultStateChoices, createStateGrantEditor, createHintEditor, createActionUpgradesEditor }
}) => {
  // ── 自訂職業選項的編輯視窗（「自創房規資料庫」總覽的職業選項組進來；入口只在總覽，21.6） ──

  const classOptionInUse = optionId => Object.values(session.classOptionPicks).some(list => list.includes(optionId));

  async function confirmClassOptionDelete(option, trigger) {
    const label = CLASS_OPTION_KINDS[option.kind].label;
    const restore = DELETE_RESTORE_TEXT;
    const dependents = classOptionsOfKind("invocation").filter(other => other.id !== option.id && other.prereq?.invocation === option.id).map(other => other.name);
    const dependentText = dependents.length ? `有 ${dependents.length} 個自創魔能祈喚把它當先決條件：${dependents.join("、")}。刪除後，這些作品的這項先決條件將無法符合。` : "";
    const message = classOptionInUse(option.id)
      ? `目前角色已勾選「${option.name}」。刪除後會取消勾選，角色卡也無法再選用這個作品。${dependentText}${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${dependentText}${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創${label}「${option.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function classOptionWriteFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") {
      const label = CLASS_OPTION_KINDS[result.optionKind]?.label || "選項";
      return `無法儲存：自創${label}已達上限（${CLASS_OPTION_ADD_LIMITS[result.optionKind] || ADD_LIMITS.classOptions} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    }
    return writeFailureMessage(result);
  }

  /**
   * 編輯（optionId 省略為新增，kind 是新增時的種類 invocation／metamagic）；回傳 "saved"、"deleted" 或 false（取消）。
   * 魔能祈喚：名稱、先決條件、說明、給予法術、跑團提示、給予（固定值）、跑團按鈕；超魔法：名稱、消耗、說明、骰式。
   */
  async function openClassOptionEditor(optionId = null, kind = "invocation", trigger = null) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok") return false;
    const existing = optionId ? classOptionById(optionId) : null;
    if (optionId && !existing) return false;
    const optionKind = existing?.kind || (Object.hasOwn(CLASS_OPTION_KINDS, kind) ? kind : "invocation");
    // 新增的上限照種類（魔能祈喚 10、超魔法 5；21.37）。
    if (!existing && classOptionsOfKind(optionKind).length >= CLASS_OPTION_ADD_LIMITS[optionKind]) return false;
    const definition = CLASS_OPTION_KINDS[optionKind];
    const invocation = optionKind === "invocation";
    const draft = existing ? globalScope.UserContent.decodeFormulaWork(existing) : { kind: optionKind, name: "", text: "", ...(invocation ? {} : { cost: 1 }) };
    const base = existing ? copyState(existing) : null;
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};
    const editorContext = () => classOptionNameContext(optionKind);

    const content = element("div", "user-content-form user-class-option-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    // 若草稿的說明超過目前上限，完整顯示以便編輯。
    const overText = Math.max(0, (draft.text || "").length - CLASS_OPTION_LIMITS.editText);
    if (overText) {
      const over = element("div", "user-library-banner user-library-banner--warning option-library-over");
      over.setAttribute("role", "status");
      over.append(element("strong", "", "說明超過字數上限"),
        element("span", "", `這個${definition.label}的說明有 ${draft.text.length} 字，目前上限為 ${CLASS_OPTION_LIMITS.editText} 字。現有內容可以照常使用；若要儲存修改，請先刪減 ${overText} 字。`));
      content.appendChild(over);
    }
    content.append(notice, element("p", "user-content-intro", invocation
      ? "說明文字僅供閱讀，網站不會自動計算。需要角色卡自動套用的效果，請在「自動套用的效果」或「獲得的法術」中設定。"
      : "說明文字僅供閱讀，網站不會自動計算。「消耗」的術法點會在跑團使用時扣除。"));
    content.appendChild(element("p", "user-content-note", `這個${definition.label}會加在官方清單的最後，供${classLabel(definition.classId)}選用。`));

    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-co-name", draft.name, LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => LIMITS.name + nameAllowance);
    const nameField = labeled("名稱", fields.name, nameCounter.output);
    nameField.appendChild(element("p", "user-content-note", `不能和官方或其他自創的${definition.label}同名。`));
    const formulas = globalScope.UserFormulaEditor.create(content, { draft, kind: "classOption",
      getContext: level => classOptionNameContext(optionKind, level) });
    content.append(nameField, englishNameField(fields, draft), formulas.box);

    if (invocation) {
      // 先決條件：契術師等級、需要的祈喚（內建或其他自訂）。
      const box = element("fieldset", "user-content-box user-content-compact user-class-option-prereq");
      box.appendChild(element("legend", "", "先決條件（選填）"));
      fields.prereqLevel = selectInput("user-co-prereq-level", [["", "不限"], ...Array.from({ length: MAX_LEVEL }, (_, index) => [String(index + 1), `${index + 1} 級以上`])],
        draft.prereq?.level ? String(draft.prereq.level) : "");
      fields.prereqLevel.setAttribute("aria-label", "契術師等級");
      const reference = draft.prereq?.invocation || "";
      // 其他自創祈喚收進最後一組「自創魔能祈喚」（規劃 21.24）；找不到的接在內建後面。
      const references = [["", "（不需要）"], ...builtinClassOptionParts("invocation")
        .map(({ name, formerName }) => [reference && reference === formerName ? reference : name, name])];
      const userReferences = classOptionsOfKind("invocation").filter(other => other.id !== existing?.id).map(other => ({ value: other.id, label: other.name, user: true }));
      if (reference && !references.some(([value]) => value === reference) && !userReferences.some(option => option.value === reference)) {
        references.push([reference, isUserClassOptionId(reference) ? "找不到的自創魔能祈喚" : `找不到的祈喚「${reference}」`]);
      }
      fields.prereqInvocation = selectInput("user-co-prereq-invocation", references, reference);
      globalScope.appendUserGroupedOptions(fields.prereqInvocation, userReferences, "invocation");
      fields.prereqInvocation.value = reference;
      fields.prereqInvocation.setAttribute("aria-label", "需要的祈喚");
      box.append(compactLine("契術師等級", fields.prereqLevel).line, compactLine("需要的祈喚", fields.prereqInvocation).line,
        element("p", "user-content-note", "不符合條件時無法勾選；已勾選的會保留，但標示為「不生效」。其他條件（例如「一個傷害戲法」）請寫在說明中。"));
      content.appendChild(box);
    } else {
      fields.cost = numberInput("user-co-cost", draft.cost ?? 1, 1, CLASS_OPTION_LIMITS.cost);
      fields.cost.setAttribute("aria-label", "消耗幾點術法點");
      const costRow = element("div", "user-content-compact user-class-option-cost");
      costRow.appendChild(compactLine("消耗", fields.cost, element("span", "user-content-choice-text", `點術法點（1～${CLASS_OPTION_LIMITS.cost}）`),
        fieldMessages.get(fields.cost)).line);
      content.appendChild(costRow);
    }

    // 儲存時檢查說明上限，讓使用者可以先看完原有文字。
    fields.text = textInput("user-co-text", draft.text, Math.max(CLASS_OPTION_LIMITS.editText, (draft.text || "").length), { multiline: true });
    const textCounter = counter(fields.text, () => CLASS_OPTION_LIMITS.editText);
    const syncTextOver = () => textCounter.output.classList.toggle("user-content-counter--invalid", fields.text.value.length > CLASS_OPTION_LIMITS.editText);
    fields.text.addEventListener("input", syncTextOver);
    syncTextOver();
    const textField = labeled("能力說明", fields.text, textCounter.output);
    let grantEditor = null;
    let stateGrantEditor = null;
    attachNameTips(textField, fields.text, { kind: "text", grantKeys: () => grantEditor?.keys() || [], context: editorContext });
    content.appendChild(textField);

    let hintEditor = null;
    const workState = createWorkStateEditor(existing?.workState);
    const actionRows = [];
    let useResolutionEditor = null;
    let actionSeq = Math.max(draft.actionSeq || 0, ...(draft.actions || []).map(action => action.n));
    let addAction = null;
    let actionLimitNote = null;
    if (invocation) {
      const spellBox = element("fieldset", "user-content-box user-content-compact user-class-option-spell");
      spellBox.appendChild(element("legend", "", "獲得的法術（選填）"));
      // 選法術：「選擇法術」視窗（搜尋、環階篩選；21.27 第 23 項），值存在隱藏的 input。
      const spellField = spellChooserField("user-co-spell", draft.spell?.id || "", { allowEmpty: true, label: "獲得的法術" });
      fields.spell = spellField.input;
      fields.spellButton = spellField.button;
      const useName = "user-co-spell-use";
      const useAtWill = choice("radio", { name: useName, id: `${useName}-at-will`, value: "at-will", checked: !draft.spell || draft.spell.use === "at-will", text: "隨意施放" });
      const useOnce = choice("radio", { name: useName, id: `${useName}-once`, value: "once", checked: draft.spell?.use === "once", text: "每次長休後可免費施放 1 次" });
      const useResource = choice("radio", { name: useName, id: `${useName}-resource`, value: "resource", checked: draft.spell?.use === "resource", text: "消耗指定資源" });
      fields.spellUse = [useAtWill.input, useOnce.input, useResource.input];
      const slots = compactCheck("user-co-spell-slots", "slots", draft.spell?.allowSlots ?? draft.spell?.use === "once", "也可以改用法術位施放");
      fields.payment = spellPaymentFields("user-co-spell", draft.spell, slots);
      fields.spellSlots = slots.input;
      const useWrap = element("div", "user-content-ticks");
      useWrap.append(useAtWill.row, useOnce.row, useResource.row, slots.label);
      const useLine = compactLine("施放方式", useWrap);
      // 職業頁要不要顯示「法術：」那一段（預設顯示；不顯示時作品寫 hideSpellLine: true，同「給予」那一格）。
      const showSpellLine = choice("checkbox", { id: "user-co-show-spell-line", checked: draft.hideSpellLine !== true, text: "在職業頁顯示「法術」那一行" });
      fields.showSpellLine = showSpellLine.input;
      const syncSpell = () => {
        useLine.line.hidden = !fields.spell.value;
        fields.payment.show(Boolean(fields.spell.value) && useResource.input.checked, useWrap);
        slots.label.hidden = globalScope.SpellCatalog?.getSpell?.(fields.spell.value)?.level === 0;
        showSpellLine.row.hidden = !fields.spell.value;
      };
      fields.spellUse.forEach(input => input.addEventListener("change", () => {
        slots.input.checked = useOnce.input.checked;
        syncSpell();
      }));
      fields.spell.addEventListener("change", syncSpell);
      syncSpell();
      spellBox.append(compactLine("法術", spellField.root, spellField.message).line, useLine.line, fields.payment.line,
        element("p", "user-content-note", "一個祈喚最多一個法術，可以選內建或自創法術。出現在法術頁，來源寫「魔能祈喚（名稱）」，不占準備名額。"), showSpellLine.row);
      content.appendChild(foldEditor(spellBox, () => fields.spell.value ? "1 個" : ""));

      hintEditor = createHintEditor({ prefix: "user-co-hint", nextIndex, value: draft, tipsGrantKeys: () => grantEditor?.keys() || [], tipsContext: editorContext, stateChoices: defaultStateChoices });
      content.appendChild(hintEditor.box);
      grantEditor = createGrantEditor({ prefix: "user-co", nextIndex, grants0: draft.grants || {}, hideGrantLine: draft.hideGrantLine === true,
        fixedOnly: true, keepGrantLine: true, grantLineText: "在職業頁顯示效果摘要",
        baseNote: "角色選擇這個祈喚且符合先決條件時才會生效。只能設定固定值。" });
      stateGrantEditor = createStateGrantEditor({ prefix: "user-co", nextIndex, value: draft.stateGrants });
      content.append(grantEditor.box, workState.box, stateGrantEditor.box);

      // 跑團按鈕：分頁、名稱、骰式（不扣資源、沒有等級）。
      const section = element("section", "user-content-section user-class-option-actions");
      section.append(element("h3", "user-content-section__title", "跑團快捷按鈕（選填）"),
        element("p", "user-content-note", `最多可新增 ${CLASS_OPTION_LIMITS.actions} 個按鈕。玩家可在跑團模式的「行動」頁查看祈喚說明。填寫骰式後還能擲骰，不會消耗資源。`));
      const list = element("div", "user-content-list");
      addAction = element("button", "user-content-add", "＋ 新增快捷按鈕");
      addAction.type = "button";
      actionLimitNote = element("span", "user-content-note", `最多 ${CLASS_OPTION_LIMITS.actions} 個按鈕`);
      const tools = element("div", "user-content-tools");
      tools.append(addAction, actionLimitNote);
      section.append(list, tools);
      const syncActionLimits = () => {
        actionRows.forEach((row, index) => { row.legend.textContent = `跑團快捷按鈕 ${index + 1}`; });
        addAction.disabled = actionRows.length >= CLASS_OPTION_LIMITS.actions;
        actionLimitNote.hidden = !addAction.disabled;
      };
      const addActionRow = (action = null, focus = false) => {
        const index = nextIndex();
        const current = action || { n: ++actionSeq, mode: "action", label: fields.name.value.trim().slice(0, LIMITS.name) };
        const fieldset = element("fieldset", "user-content-item user-content-item--action");
        const legend = element("legend", "user-content-item__legend");
        const mode = selectInput(`user-co-action-mode-${index}`, Object.entries(ACTION_MODES), current.mode);
        const label = textInput(`user-co-action-label-${index}`, current.label, LIMITS.name);
        const labelCounter = counter(label, () => LIMITS.name);
        const grid = element("div", "user-content-action-grid");
        grid.append(labeled("動作類型", mode), labeled("按鈕名稱", label, labelCounter.output));
        const dice = textInput(`user-co-action-dice-${index}`, current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
        dice.spellcheck = false;
        dice.placeholder = "例如 1d8+{魅力}";
        const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
        const preview = element("p", "user-content-note user-content-dice-preview");
        preview.setAttribute("aria-live", "polite");
        const updatePreview = () => { if (!globalScope.UserFormulaEditor.dicePreview(dice, preview)) preview.textContent = dicePreviewText(dice.value.trim(), editorContext()); };
        dice.addEventListener("input", updatePreview);
        dice.addEventListener("formula-preview", updatePreview);
        updatePreview();
        const diceField = labeled("骰式（選填）", dice, diceCounter.output);
        attachNameTips(diceField, dice, { kind: "dice", context: editorContext });
        diceField.appendChild(preview);
        const remove = element("button", "user-content-item__remove", "移除這個按鈕");
        remove.type = "button";
        const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
        const upgrades = createActionUpgradesEditor({ prefix: `user-co-action-${index}-upgrade`, action: current, start: fields.prereqLevel,
          levelLabel: () => "契術師幾級起生效", editorContext });
        const row = { n: current.n, legend, mode, label, dice, resolutionEditor, upgrades,
          extras: extrasOf(action, ["n", "mode", "label", "dice", "resolution", "upgrades"]) };
        remove.addEventListener("click", () => {
          upgrades.detach();
          actionRows.splice(actionRows.indexOf(row), 1);
          fieldset.remove();
          syncActionLimits();
          addAction.focus();
        });
        fieldset.append(legend, grid, diceField, resolutionEditor.element, upgrades.box, remove);
        list.appendChild(fieldset);
        actionRows.push(row);
        syncActionLimits();
        if (focus) mode.focus();
      };
      addAction.addEventListener("click", () => addActionRow(null, true));
      (draft.actions || []).forEach(action => addActionRow(action));
      syncActionLimits();
      content.appendChild(foldEditor(section, () => actionRows.length ? actionRows.length + " 個" : ""));
    } else {
      fields.dice = textInput("user-co-dice", draft.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      fields.dice.spellcheck = false;
      fields.dice.placeholder = "例如 1d6+{魅力}";
      const diceCounter = counter(fields.dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const preview = element("p", "user-content-note user-content-dice-preview");
      preview.setAttribute("aria-live", "polite");
      const updatePreview = () => {
        if (globalScope.UserFormulaEditor.dicePreview(fields.dice, preview)) return;
        const template = fields.dice.value.trim();
        preview.textContent = template ? dicePreviewText(template, editorContext()) : "沒填時只扣點、不擲骰。";
      };
      fields.dice.addEventListener("input", updatePreview);
      fields.dice.addEventListener("formula-preview", updatePreview);
      updatePreview();
      const diceField = labeled("骰式（選填）", fields.dice, diceCounter.output);
      attachNameTips(diceField, fields.dice, { kind: "dice", context: editorContext });
      diceField.appendChild(preview);
      useResolutionEditor = globalScope.TabletopResolutionEditor.create(draft.resolution);
      content.append(workState.box, diceField, useResolutionEditor.element,
        element("p", "user-content-note", "跑團「超魔法」區的這張卡片會多一個「使用」按鈕，按下後先扣術法點。職業頁會和內建超魔法一樣顯示「－消耗：N 術法點」。"));
    }

    if (existing) {
      const removeButton = element("button", "user-content-delete", `刪除這個${definition.label}`);
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmClassOptionDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.id = "user-co-error";
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify([actionRows.map(row => row.n),
      Array.from(content.querySelectorAll(":is(input, select, textarea):not([data-formula-trial])"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照子職編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
    const describedBy = new WeakMap();
    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
      if (describedBy.has(input)) {
        const original = describedBy.get(input);
        if (original) input.setAttribute("aria-describedby", original);
        else input.removeAttribute("aria-describedby");
        describedBy.delete(input);
      }
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    const errorSummary = createFieldErrorSummary(content, summaryLine);
    function showErrors(errors) {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else errorSummary.show(fieldErrors);
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      if (!formulas.validate()) return false;
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("名稱不能只有空白。", fields.name, !fields.name.value.length);
      else if (!cleanItemName(name)) flag(`名稱請填 1～${LIMITS.name} 字。`, fields.name);
      else if (builtinClassOptionNames(optionKind).includes(name)) flag(`已有同名的內建${definition.label}，請換一個名稱。`, fields.name);
      else if (classOptionsOfKind(optionKind).some(other => other.id !== existing?.id && other.name === name)) flag(`資料庫裡已有同名的自創${definition.label}，請換一個名稱。`, fields.name);
      const text = stripControls(fields.text.value.replace(/\r\n?/gu, "\n")).trim();
      if (!text) flag("說明不能只有空白。", fields.text, !fields.text.value.length);
      else if (text.length > CLASS_OPTION_LIMITS.editText) flag(`已超過 ${text.length - CLASS_OPTION_LIMITS.editText} 字，請刪減後再儲存。`, fields.text);
      const context = editorContext();
      const option = { ...extrasOf(existing, CLASS_OPTION_KEYS), id: existing?.id || createClassOptionId(), kind: optionKind, name, nameEn: fields.nameEn.value, text };
      if (invocation) {
        const prereq = { ...extrasOf(existing?.prereq, ["level", "invocation"]) };
        if (fields.prereqLevel.value) prereq.level = Number(fields.prereqLevel.value);
        if (fields.prereqInvocation.value) prereq.invocation = fields.prereqInvocation.value;
        if (prereq.level || prereq.invocation) option.prereq = prereq;
        if (fields.spell.value) {
          const use = fields.spellUse.find(input => input.checked)?.value || "at-will";
          option.spell = { ...extrasOf(existing?.spell, ["id", "use", "resourceKey", "resourceCost", "allowSlots"]), id: fields.spell.value, use };
          if (use === "resource") Object.assign(option.spell, fields.payment.read(flag));
          const sameSpell = existing?.spell?.id === fields.spell.value && existing.spell.use === use;
          if ((sameSpell || globalScope.SpellCatalog?.getSpell?.(fields.spell.value)?.level > 0) && fields.spellSlots.checked !== grantUsesSlotsByDefault(use)) {
            option.spell.allowSlots = fields.spellSlots.checked;
          }
          if (!fields.showSpellLine.checked) option.hideSpellLine = true;
          if (!globalScope.SpellCatalog?.getSpell?.(fields.spell.value)) flag("這個法術已不在法術目錄，請改選。", fields.spellButton);
        }
        Object.assign(option, hintEditor.read(flag, stripControls));
        const grants = grantEditor.read(flag, base?.grants);
        if (Object.keys(grants).length) option.grants = grants;
        const stateGrants = stateGrantEditor.read(flag);
        if (stateGrants.length) option.stateGrants = stateGrants;
        if (!grantEditor.showGrantLine.checked) option.hideGrantLine = true;
        const actions = actionRows.map(row => {
          const label = stripControls(row.label.value).trim();
          if (!label) flag("按鈕名稱不能只有空白。", row.label, !row.label.value.length);
          const diceText = stripControls(row.dice.value).trim();
          if (diceText) {
            const parsed = globalScope.UserFormulaEditor.diceCheck(row.dice) || parseDiceTemplate(diceText, context);
            if (!parsed.ok) flag(parsed.error, row.dice);
          }
          return { n: row.n, mode: row.mode.value, label, ...(diceText ? { dice: diceText } : {}),
            ...readResolutionField(row.resolutionEditor, flag), ...row.upgrades.read(flag, context), ...row.extras };
        });
        if (actions.length) option.actions = actions;
        if (actionSeq > 0) option.actionSeq = actionSeq;
      } else {
        option.cost = Number(fields.cost.value);
        if (!Number.isInteger(option.cost) || option.cost < 1 || option.cost > CLASS_OPTION_LIMITS.cost) {
          flag(`請填寫 1～${CLASS_OPTION_LIMITS.cost} 的整數。`, fields.cost);
        }
        Object.assign(option, readResolutionField(useResolutionEditor, flag));
        const diceText = stripControls(fields.dice.value).trim();
        if (diceText) {
          const parsed = globalScope.UserFormulaEditor.diceCheck(fields.dice) || parseDiceTemplate(diceText, context);
          if (!parsed.ok) flag(parsed.error, fields.dice);
          else option.dice = diceText;
        }
      }
      if (errors.length) return showErrors(errors);
      return normalizeClassOption(formulas.save(option)) || fail(`${definition.label}資料不正確，請檢查各欄位。`);
    }

    const compareWithBase = (options = session.state.classOptions || []) => {
      if (!base) return null;
      const stored = options.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = session.libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[session.libraryStatus].title}`), element("span", "", unreadableEditorMessage(session.libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? `這個${definition.label}剛在其他分頁刪除了` : `這個${definition.label}剛在其他分頁儲存過`}`),
          element("span", "", `你可以繼續編輯；按「儲存${definition.label}」時會再詢問你要放棄這裡的修改，還是${deleted ? "重新儲存" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(conflict) {
      const deleted = conflict === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? `這個${definition.label}已在其他分頁刪除，要怎麼處理？` : `這個${definition.label}已在其他分頁修改過，要怎麼處理？`,
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄這次修改：關掉這個視窗，不留下它。\n重新儲存：用這裡的內容重新儲存。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄這次修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋其他分頁的修改：保留這裡的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄這次修改", value: "discard" }, deleted ? { label: "重新儲存", intent: "primary", value: "keep" } : { label: "覆蓋其他分頁的修改", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    session.activeEditor = editorHandle;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? `編輯${definition.label}` : `新增${definition.label}`,
        variant: "user-class-option-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: `儲存${definition.label}`,
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(classOptionWriteFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const option = readDraft();
          if (!option || !workState.apply(option)) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.classOptions);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") afterClassOptionChange();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitClassOption(option, { expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(classOptionWriteFailureMessage(written));
          if (!existing) globalScope.AppDialog.notify(`已儲存「${option.name}」。可在「${definition.label}」清單中選用。`, { tone: "success" });
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時照自訂專長、子職：清掉目前角色的勾選（其他角色的存檔不受影響，找不到時照 15.5 保留）。
      const removed = await commitClassOption(existing, { remove: true });
      if (removed.ok) {
        Object.keys(CLASS_OPTION_LISTS).forEach(key => { session.classOptionPicks[key] = session.classOptionPicks[key].filter(id => id !== existing.id); });
        afterClassOptionChange();
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除自創${definition.label}「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(classOptionWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  return Object.freeze({ classOptionInUse, openClassOptionEditor });
};
