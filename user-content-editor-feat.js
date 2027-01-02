"use strict";

// 自創專長編輯與預覽。
const createUserEditorFeat = ({
  globalScope,
  session,
  store: {
    stableJson, STATUS_TEXT, unreadableEditorMessage, setStatus, load, getFreshEditorLibrary
  },
  kinds: {
    LIMITS, ADD_LIMITS, DELETE_RESTORE_TEXT, MAX_LEVEL, FEAT_KEYS, RESOURCE_MAX_USES, RESOURCE_SHORT_RECOVERY,
    combinedUsesKinds, isCombinedUses, ABILITIES, ACTION_MODES
  },
  common: {
    featTypes, nameBase, cleanItemName, TEXT_CONTROL_CHARS_GLOBAL, ARMOR_TRAINING, PREREQUISITE_KINDS,
    PREREQUISITE_MODES, PREREQUISITE_MAX, SPELL_LEVEL_MAX, damageTypes, classIds, spellClassIds, damageLabel,
    classLabel, cleanToggleStateLabel, copyState, extrasOf
  },
  templates: {
    DICE_TEMPLATE_MAX_LENGTH, DICE_ABILITY_NAMES, DICE_MESSAGES, parseDiceTemplate, resolveDiceTemplate,
    describeSkippedDice, textNameInfo
  },
  validation: {
    CHOICE_KINDS, CHOICE_GROUPS_MAX, CHOICE_ITEMS_MIN, CHOICE_ITEMS_MAX, CHOICE_SPELL_COUNT_MAX,
    CHOICE_CLASS_COUNT_MAX, isChoiceLabelAllowed, normalizeFeat, isBuiltInFeatName, featTextLength
  },
  ids: { createFeatId },
  effects: { MISSING_FEAT_REFERENCE, abilityMaxForType, getUserTextValues, element },
  catalogs: { backgroundsUsingFeat },
  writes: { refreshSheet, commitFeat },
  fields: {
    foldEditor,
    readResolutionField, writeFailureMessage, counters, counter, createFieldErrorSummary, fieldMessages, attachFieldMessage,
    setFieldMessage, textInput, englishNameField, numberInput, labeled, closeNameTips, attachNameTips, selectInput,
    createCombinedUsesEditor, choice, compactCheck, stripText, addSelect
  },
  grantEditor: { grantExpanders, createGrantEditor, createWorkStateEditor },
  featureEditor: { createFeatureOptionEditor, createModeConditionEditor },
  spellEditor: { createSpellGrantEditor },
  actionEditor: { defaultStateChoices, createFeatureStateEditor, createStateGrantEditor, createHintEditor, createActionUpgradesEditor }
}) => {
  const featTypeShort = type => globalScope.getFeatTypeLabel?.(type)?.short || type;
  const selectionLocations = featId => globalScope.getFeatSelectionLocations?.(featId) || [];

  // 先決條件每一種的說明（編輯視窗條件列下方）；沒有說明的種類不顯示。
  const CONDITION_NOTES = Object.freeze({
    feat: "排在這一格前面、而且可用的專長才算；可重複的專長有一次就算。",
    martialWeapons: "要熟練「全部軍用武器」；只熟練部分軍用武器（例如盜賊、武僧）不算。"
  });
  const featReferenceExists = (id, exceptId) => session.state.feats.some(feat => feat.id === id && feat.id !== exceptId)
    || (globalScope.getFeatRules?.(id) && globalScope.getFeatRules(id).source !== "user");

  // 先決條件「已有某專長」的下拉：內建專長依類別分組（選單順序），自訂專長排最後；不列 exceptId（正在編輯的這個）。
  // value 找不到時（自訂專長已刪除）保留成第一項，存檔照留原本的 ID。
  function featReferenceSelect(id, exceptId, value) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    select.setAttribute("aria-label", "需要哪一個專長");
    select.appendChild(new Option("請選擇專長", ""));
    if (value && !featReferenceExists(value, exceptId)) {
      select.appendChild(new Option(value.startsWith("user-") ? MISSING_FEAT_REFERENCE : `找不到的專長「${value}」`, value));
    }
    const builtin = Object.entries(globalScope.getAllFeatRules?.() || {}).filter(([, rules]) => rules.source !== "user");
    const groups = featTypes().map(type => [globalScope.getFeatTypeLabel?.(type)?.full || type,
      builtin.filter(([, rules]) => rules.type === type).map(([featId]) => [featId, globalScope.getFeatText?.(featId)?.label || featId])]);
    groups.push([globalScope.getUserContentGroupLabel?.("feat") || "自創專長", session.state.feats.filter(feat => feat.id !== exceptId)
      .map(feat => [feat.id, globalScope.getFeatText?.(feat.id)?.label || globalScope.formatContentSourceName?.(feat.name, "user", [featTypeShort(feat.type)]) || feat.name])]);
    groups.filter(([, options]) => options.length).forEach(([label, options]) => {
      const group = document.createElement("optgroup");
      group.label = label;
      options.forEach(([optionValue, text]) => group.appendChild(new Option(text, optionValue)));
      select.appendChild(group);
    });
    select.value = value || "";
    return select;
  }

  async function confirmDelete(feat, trigger) {
    const backgrounds = backgroundsUsingFeat(feat.id).map(background => `「${background.name}」`).join("、");
    if (backgrounds) {
      await globalScope.AppDialog.showMessage({
        title: "無法刪除自創專長", trigger, confirmLabel: "知道了",
        message: `自創背景${backgrounds}用「${feat.name}」當起源專長。請先在${backgrounds}換一個起源專長，再刪除這個專長。`
      });
      return false;
    }
    const locations = selectionLocations(feat.id);
    // 作品從這台裝置的內容庫拿掉，之後就選不到；選擇只清目前角色的。之前匯出的 JSON 檔還有它，可以從那裡加回來。
    const restore = DELETE_RESTORE_TEXT;
    // 其他自訂專長的先決條件「已有某專長」選了它：條件照留，刪除後變成找不到（角色卡當成不符合）。
    const dependents = session.state.feats.filter(other => other.id !== feat.id
      && (other.prerequisite?.conditions || []).some(condition => condition.kind === "feat" && condition.feat === feat.id)).map(other => other.name);
    const dependentText = dependents.length ? `有 ${dependents.length} 個自創專長把它當先決條件：${dependents.join("、")}。刪除後，這些作品的這項先決條件將無法符合。` : "";
    const message = locations.length
      ? `目前角色在${locations.join("、")}選用了「${feat.name}」。刪除後，這些位置會改回「請選擇」，角色卡也無法再選用這個作品。${dependentText}${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${dependentText}${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創專長「${feat.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 編輯（featId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openFeatEditor(featId = null, trigger = null, onSaved = null) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok") return false;
    const existing = featId ? session.state.feats.find(feat => feat.id === featId) || null : null;
    if (featId && !existing) return false;
    if (!existing && session.state.feats.length >= ADD_LIMITS.feats) return false;
    // 使用中：角色選了它，或內容庫的自訂背景用它當起源專長（換類別會讓背景的起源專長對不上，21.35 #8）。
    const usingBackgrounds = existing ? backgroundsUsingFeat(existing.id).map(background => `「${background.name}」`).join("、") : "";
    const inUse = existing ? selectionLocations(existing.id).length > 0 || Boolean(usingBackgrounds) : false;
    const draft = existing ? globalScope.UserContent.decodeFormulaWork(existing) : { name: "", type: "general", effects: [{ name: "", text: "" }], actions: [] };
    const draftId = existing?.id || createFeatId();
    // 開視窗時的那一筆：儲存時和內容庫裡的比對，看其他分頁是否在編輯期間改了或刪了它。
    const base = existing ? copyState(existing) : null;
    // 跑團按鈕的序號只增不減（刪掉的號碼不重用）。
    let actionSeq = Math.max(draft.actionSeq || 0, ...(draft.actions || []).map(action => action.n));
    let fieldSequence = 0;
    let effectRows = [];
    let actionRows = [];
    let result = false;
    let dialogControls = null;
    let deleteButton = null;
    // 其他分頁在編輯期間對這一筆做了什麼：changed（存過）、deleted（刪了）或 null。
    let externalChange = null;
    const fields = {};

    // 單項效果文字和整個專長的效果總字數分別限制。
    const featBudget = () => LIMITS.featText;
    const featTextUsed = () => effectRows.reduce((total, row) => total + row.text.value.length, 0);
    const budgetMessage = () => `說明合計已達 ${LIMITS.featText} 字`;

    function syncLimits() {
      const used = featTextUsed();
      const remaining = featBudget() - used;
      effectRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(LIMITS.effectText, remaining + row.text.value.length));
        row.textCounter.update();
        row.remove.disabled = effectRows.length <= 1;
        row.legend.textContent = `第 ${index + 1} 段規則`;
      });
      totals.textContent = `合計 ${used}／${featBudget()}`;
      totals.classList.toggle("user-content-counter--full", remaining <= 0);
      addEffect.disabled = effectRows.length >= LIMITS.effects || remaining <= 0;
      effectLimitNote.textContent = remaining <= 0 ? budgetMessage() : `最多 ${LIMITS.effects} 段規則文字`;
      effectLimitNote.hidden = !addEffect.disabled;
      actionRows.forEach((row, index) => { row.legend.textContent = `跑團快捷按鈕 ${index + 1}`; });
      addAction.disabled = actionRows.length >= LIMITS.actions;
      actionLimitNote.hidden = !addAction.disabled;
    }

    function addEffectRow(effect = { name: "", text: "" }, focus = false) {
      const index = ++fieldSequence;
      const fieldset = element("fieldset", "user-content-item");
      const legend = element("legend", "user-content-item__legend");
      const name = textInput(`user-feat-effect-name-${index}`, effect.name, LIMITS.name);
      const nameCounter = counter(name, () => LIMITS.name);
      const text = textInput(`user-feat-effect-text-${index}`, effect.text, LIMITS.effectText, { multiline: true });
      const row = { fieldset, legend, name, text, remove: null, textCounter: null, extras: extrasOf(effect, ["name", "text", "summary", "hint", "hints"]) };
      row.textCounter = counter(text, () => text.maxLength);
      text.addEventListener("input", syncLimits);
      // 跑團提示（4a）：標題是這項效果的名稱；(i) 列出說明能用的名稱（給予選的值只列這個專長已加的給予）。
      const grantKeysOf = () => grantEditor.keys();
      row.hintEditor = createHintEditor({ prefix: "user-feat-effect-hint", nextIndex: () => ++fieldSequence, value: effect, tipsGrantKeys: grantKeysOf, stateChoices: featStateChoices,
        modeOptions: { createModeConditionEditor, getModeSources, onModeChange: syncModes } });
      row.hintEditor.syncModes();
      const remove = element("button", "user-content-item__remove", "刪除這段規則");
      remove.type = "button";
      remove.addEventListener("click", () => {
        effectRows = effectRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        (effectRows[0]?.name || addEffect).focus();
      });
      row.remove = remove;
      name.required = true;
      text.required = true;
      const textField = labeled("說明內容（必填）", text, row.textCounter.output);
      attachNameTips(textField, text, { kind: "text", grantKeys: grantKeysOf });
      fieldset.append(legend, labeled("小標題（必填）", name, nameCounter.output), textField, row.hintEditor.box, remove);
      effectList.appendChild(fieldset);
      effectRows.push(row);
      syncLimits();
      if (focus) name.focus();
    }

    function addActionRow(action = null, focus = false) {
      const index = ++fieldSequence;
      const minLevel = globalScope.getFeatTypeMinLevel?.(fields.type.value) || 1;
      const value = action || { n: ++actionSeq, mode: "action", label: effectRows[0]?.name.value.trim() || "", level: minLevel };
      const fieldset = element("fieldset", "user-content-item user-content-item--action");
      const legend = element("legend", "user-content-item__legend");
      const mode = selectInput(`user-feat-action-mode-${index}`, Object.entries(ACTION_MODES), value.mode);
      const label = textInput(`user-feat-action-label-${index}`, value.label, LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      const level = numberInput(`user-feat-action-level-${index}`, value.level, 1, MAX_LEVEL);
      // 骰式不用 maxlength 截斷（會改到結尾的數字）：照打，超過 40 字由檢查擋下。
      const dice = textInput(`user-feat-action-dice-${index}`, value.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      dice.spellcheck = false;
      dice.placeholder = "例如 1d8+{感知}";
      const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const dicePreview = element("p", "user-content-note user-content-dice-preview");
      dicePreview.id = `user-feat-action-dice-preview-${index}`;
      dicePreview.setAttribute("aria-live", "polite");
      dice.setAttribute("aria-describedby", `${dicePreview.id} ${dice.getAttribute("aria-describedby")}`);
      const diceReminder = element("p", "user-content-note", "屬性調整值可能是 0 或負數，那時這組骰子不會擲。");
      // 即時預覽：用角色卡目前的數值代入；有錯時改成錯誤訊息。名稱當骰數而且是屬性時，多一行提醒（不擋儲存）。
      const updateDicePreview = () => {
        if (globalScope.UserFormulaEditor.dicePreview(dice, dicePreview, diceReminder)) return;
        const template = dice.value.trim();
        const parsed = template ? parseDiceTemplate(template) : null;
        dicePreview.classList.toggle("user-content-dice-preview--error", Boolean(parsed && !parsed.ok));
        diceReminder.hidden = !parsed?.ok || !parsed.terms.some(term => DICE_ABILITY_NAMES.includes(term.countName));
        if (!parsed) {
          dicePreview.textContent = "不擲骰。";
          return;
        }
        if (!parsed.ok) {
          dicePreview.textContent = parsed.error;
          return;
        }
        const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues());
        const skipped = describeSkippedDice(resolved.skipped);
        dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
          : resolved.reason === "missing" ? `目前會擲：角色卡沒有${textNameInfo(resolved.name).word}，按下時不擲骰。`
            : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
      };
      dice.addEventListener("input", updateDicePreview);
      dice.addEventListener("formula-preview", updateDicePreview);
      updateDicePreview();
      const use = choice("checkbox", { id: `user-feat-action-use-${index}`, checked: value.useResource === true, text: "使用時消耗 1 次" });
      const resolutionEditor = globalScope.TabletopResolutionEditor.create(value.resolution);
      const condition = createModeConditionEditor({ id: `user-feat-action-${index}`, value: value.modeCondition,
        getModeSources, onModeChange: syncModes });
      condition.sync();
      const upgrades = createActionUpgradesEditor({ prefix: `user-feat-action-${index}-upgrade`, action: value, start: level,
        levelLabel: () => "角色幾級起生效", grantKeys: () => grantEditor.keys() });
      const row = { n: value.n, fieldset, legend, mode, label, level, dice, useResource: use.input, resolutionEditor, condition, upgrades,
        extras: extrasOf(action, ["n", "mode", "label", "level", "dice", "useResource", "resolution", "modeCondition", "upgrades"]) };
      const remove = element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      remove.addEventListener("click", () => {
        actionRows = actionRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        addAction.focus();
      });
      const grid = element("div", "user-content-action-grid");
      const labelField = labeled("按鈕名稱", label, labelCounter.output);
      // (i)：按鈕名稱只能用給予選的值；骰式列出骰式能用的名稱（點了插在游標位置，手機上不必打大括號）。
      attachNameTips(labelField, label, { kind: "label", grantKeys: () => grantEditor.keys() });
      grid.append(labeled("動作類型", mode), labelField, labeled("顯示所需角色等級", level));
      const diceField = labeled("骰式（選填）", dice, diceCounter.output);
      attachNameTips(diceField, dice, { kind: "dice" });
      diceField.append(dicePreview, diceReminder);
      fieldset.append(legend, grid, condition.box, use.row, diceField, resolutionEditor.element, upgrades.box, remove);
      actionList.appendChild(fieldset);
      actionRows.push(row);
      syncResourceControls();
      syncLimits();
      if (focus) mode.focus();
    }

    const content = element("div", "user-content-form");
    // 視窗最上面的提示：內容庫讀不懂（黃框，儲存停用）、或其他分頁在編輯期間存了／刪了這一筆（灰框，儲存時再問）。
    const notice = element("div", "user-library-banner");
    notice.id = "user-feat-library-notice";
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.appendChild(notice);

    // 名稱（寬）與類別（窄）同一列，比例同數值頁的「職業｜等級」；「可以重複取得」在下一行。
    // 從 JSON 檔加入時同名加的編號「(2)」不算字數：既有名稱帶編號時輸入框放寬那幾個字。
    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-feat-name", draft.name, LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => LIMITS.name + nameAllowance);
    fields.type = selectInput("user-feat-type", featTypes().map(type => [type, featTypeShort(type)]), draft.type);
    // 換類別會讓已選的位置對不上（選單只列同類別），使用中的專長先鎖住。
    fields.type.disabled = inUse;
    const nameRow = element("div", "user-content-name-row");
    fields.name.required = true;
    nameRow.append(labeled("專長名稱（必填）", fields.name, nameCounter.output), labeled("類別", fields.type));
    const formulas = globalScope.UserFormulaEditor.create(content, { draft, kind: "feat" });
    content.append(nameRow, englishNameField(fields, draft), formulas.box);
    if (inUse) {
      const typeNote = element("p", "user-content-note", usingBackgrounds && !selectionLocations(existing.id).length
        ? `自創背景${usingBackgrounds}用它當起源專長，不能改類別。` : "使用中，不能改類別。");
      typeNote.id = "user-feat-type-note";
      fields.type.setAttribute("aria-describedby", typeNote.id);
      content.appendChild(typeNote);
    }
    const repeatable = choice("checkbox", { id: "user-feat-repeatable", checked: draft.repeatable === true, text: "可以重複取得" });
    fields.repeatable = repeatable.input;
    content.appendChild(repeatable.row);

    // 先決條件：條件清單（每列一個條件＋移除鈕），兩個以上條件時上方有「全部符合／任一符合」。附屬的勾選框、下拉放在同一行。
    const prerequisiteBox = element("fieldset", "user-content-box user-content-prerequisite");
    prerequisiteBox.appendChild(element("legend", "", "先決條件（選填）"));
    const modeRow = element("div", "user-content-choice-row user-content-condition-mode");
    const modeSelect = selectInput("user-feat-prerequisite-mode", Object.entries(PREREQUISITE_MODES), draft.prerequisite?.mode || "all");
    const modeLabel = element("label", "user-content-choice-text", "條件要");
    modeLabel.htmlFor = modeSelect.id;
    modeRow.append(modeLabel, modeSelect);
    const conditionList = element("div", "user-content-conditions");
    const addCondition = element("button", "user-content-add", "＋新增條件");
    addCondition.type = "button";
    addCondition.addEventListener("click", () => addConditionRow(null, true));
    const conditionLimitNote = element("span", "user-content-note", `最多 ${PREREQUISITE_MAX} 個條件`);
    // 沒有條件時只有一行「沒有先決條件 ［＋新增條件］」。
    const conditionEmpty = element("span", "user-content-choice-text", "沒有先決條件");
    const conditionTools = element("div", "user-content-tools");
    conditionTools.append(conditionEmpty, addCondition, conditionLimitNote);
    prerequisiteBox.append(modeRow, conditionList, conditionTools);
    const prerequisiteNote = element("p", "user-content-note", "只有通用專長與傳奇恩惠能設定先決條件。");
    let conditionRows = [];
    const prerequisite = foldEditor(prerequisiteBox, () => conditionRows.length ? conditionRows.length + " 項" : "");
    content.append(prerequisite, prerequisiteNote);

    function syncConditions() {
      modeRow.hidden = conditionRows.length < 2;
      conditionEmpty.hidden = conditionRows.length > 0;
      addCondition.disabled = conditionRows.length >= PREREQUISITE_MAX;
      conditionLimitNote.hidden = !addCondition.disabled;
      conditionRows.forEach((row, index) => {
        row.remove.setAttribute("aria-label", `移除第 ${index + 1} 個條件`);
        if (!row.kind) return;
        row.kind.setAttribute("aria-label", `第 ${index + 1} 個條件`);
        const kind = row.kind.value;
        row.abilityGroup.hidden = kind !== "ability";
        row.armor.hidden = kind !== "armor";
        row.feat.hidden = kind !== "feat";
        row.note.textContent = CONDITION_NOTES[kind] || "";
        row.note.hidden = !CONDITION_NOTES[kind];
        // 選的專長找不到（自訂專長已刪除）：選單第一項是原本的 ID，下方說明；改選後就收起來。
        const missing = kind === "feat" && Boolean(row.missingFeat) && row.feat.value === row.missingFeat;
        row.missing.hidden = !missing;
        if (missing) row.feat.setAttribute("aria-invalid", "true");
        else row.feat.removeAttribute("aria-invalid");
      });
    }

    // condition：既有條件（含此版本不認得的，原樣保留、只能移除）；null 為新條件（預設屬性）。
    function addConditionRow(condition = null, focus = false) {
      const index = ++fieldSequence;
      const rowElement = element("div", "user-content-choice-row user-content-condition");
      const known = !condition || Object.hasOwn(PREREQUISITE_KINDS, condition.kind);
      const remove = element("button", "user-content-item__remove user-content-condition__remove", "移除");
      remove.type = "button";
      const row = { element: rowElement, kind: null, abilities: [], abilityGroup: null, armor: null, feat: null, note: null, missing: null, missingFeat: "", remove,
        raw: known ? null : condition, extras: condition && known ? extrasOf(condition, ["kind", "abilities", "armor", "feat"]) : {} };
      remove.addEventListener("click", () => {
        conditionRows = conditionRows.filter(item => item !== row);
        rowElement.remove();
        syncConditions();
        (conditionRows[0]?.kind || conditionRows[0]?.remove || addCondition).focus();
      });
      if (known) {
        row.kind = selectInput(`user-feat-condition-${index}`, Object.entries(PREREQUISITE_KINDS), condition?.kind || "ability");
        attachFieldMessage(row.kind);
        row.abilityGroup = element("div", "user-content-abilities user-content-abilities--grid user-content-condition__abilities");
        row.abilities = ABILITIES.map(([id, labelText]) => {
          const check = choice("checkbox", { id: `user-feat-condition-${index}-${id}`, value: id, checked: Boolean(condition?.abilities?.includes(id)), text: labelText });
          row.abilityGroup.appendChild(check.row);
          return check.input;
        });
        row.armor = selectInput(`user-feat-condition-${index}-armor`, Object.entries(ARMOR_TRAINING), condition?.armor || "medium");
        row.armor.setAttribute("aria-label", "需要哪一種護甲訓練");
        // 已有某專長：內建依類別分組、自訂排最後，不列正在編輯的這個專長；選的專長找不到時保留原本的 ID 當第一項。
        row.feat = featReferenceSelect(`user-feat-condition-${index}-feat`, featId, condition?.kind === "feat" ? condition.feat : "");
        row.missingFeat = condition?.kind === "feat" && !featReferenceExists(condition.feat, featId) ? condition.feat : "";
        attachFieldMessage(row.feat);
        row.note = element("p", "user-content-note user-content-condition__note");
        row.missing = element("p", "user-content-field-message user-content-condition__missing",
          "這個自創專長已經刪除。請改選或移除這個條件；不改也能儲存，角色卡會當成不符合。");
        row.kind.addEventListener("change", syncConditions);
        row.feat.addEventListener("change", syncConditions);
        // 種類、護甲或專長下拉與移除鈕在第一行，屬性勾選框、說明換到下一行（桌機也放不下一行）。
        rowElement.append(row.kind, row.armor, row.feat, remove, row.abilityGroup, row.note, row.missing,
          fieldMessages.get(row.kind), fieldMessages.get(row.feat));
      } else {
        // 之後的版本新增的條件：看不懂內容，原樣保留（判斷時當成不符合）。
        rowElement.append(element("span", "user-content-choice-text", "此版本無法辨識的條件（保留原樣）"), remove);
      }
      conditionList.appendChild(rowElement);
      conditionRows.push(row);
      syncConditions();
      if (focus) row.kind?.focus();
    }

    function syncPrerequisite() {
      const allowed = ["general", "epic"].includes(fields.type.value);
      prerequisite.hidden = !allowed;
      prerequisiteNote.hidden = allowed;
    }

    // ── 給予（共用元件 createGrantEditor）──
    const grantEditor = createGrantEditor({ prefix: "user-feat", nextIndex: () => ++fieldSequence, grants0: draft.grants || {}, hideGrantLine: draft.hideGrantLine === true,
      isRepeatable: () => fields.repeatable.checked, abilityMax: () => abilityMaxForType(fields.type.value) });
    const grantBox = grantEditor.box;
    fields.showGrantLine = grantEditor.showGrantLine;
    fields.repeatable.addEventListener("change", grantEditor.syncRepeatNote);
    // 換類別：屬性+1 的上限（傳奇恩惠 30）跟著變。
    fields.type.addEventListener("change", grantEditor.refreshSummaries);

    // ── 選擇（只存資料，角色卡先不顯示） ──
    const choiceBox = element("fieldset", "user-content-box user-content-compact user-content-choice-box");
    choiceBox.appendChild(element("legend", "", "選擇備註（僅供記錄）"));
    const groupList = element("div", "user-content-groups");
    let groupRows = [];
    const choiceMenu = addSelect("user-feat-choice-add", "＋ 新增選擇", Object.entries(CHOICE_KINDS), kind => addGroupRow(null, true, kind));
    const groupLimitNote = element("span", "user-content-note", `最多 ${CHOICE_GROUPS_MAX} 組`);
    const groupTools = element("div", "user-content-tools");
    groupTools.append(choiceMenu, groupLimitNote);
    choiceBox.append(groupList, groupTools, element("p", "user-content-note", "這裡只記錄選擇規則，角色卡不會顯示或套用。要讓玩家實際挑選，請使用「玩家選項」。"));
    // 給予法術（5b）：放在「給予」下面；說明的「{專長名稱}」跟著名稱欄。
    let modesReady = false;
    function syncModes() {
      if (!modesReady) return;
      spellEditor.syncModes();
      effectRows.forEach(row => row.hintEditor.syncModes());
      actionRows.forEach(row => row.condition.sync());
    }
    const optionEditor = createFeatureOptionEditor({ prefix: "user-feat", index: ++fieldSequence, nextIndex: () => ++fieldSequence,
      value: draft, level: { value: "1" }, singleOnly: true, featMode: true, ownerLabel: "專長", onModeChange: syncModes });
    // 專長本身就是唯一的選項來源，選擇由每一格專長各自保存。
    const getModeSources = () => [{ n: 1, name: fields.name.value.trim() || "這項專長", level: 1, hideLevel: true, items: optionEditor.modeItems() }];
    const spellEditor = createSpellGrantEditor({ prefix: "user-feat", kind: "feat", value: draft, nextIndex: () => ++fieldSequence,
      modeOptions: { createModeConditionEditor, getModeSources, onModeChange: syncModes },
      getLocalResources: () => resourceEnabled.input.checked ? [{ value: "self", text: resourceLabel.value.trim() || "這個專長的資源" }] : [] });
    const spellNote = spellEditor.note;
    const syncSpellNote = () => {
      const featName = stripText(fields.name.value).trim() || "專長名稱";
      spellNote.textContent = `法術會列在法術頁，標示「${featName}（專長）」，不占準備名額。設成「玩家選」的法術和施法屬性，由角色在角色卡的專長欄位挑選，自創法術也能選。`;
    };
    fields.name.addEventListener("input", syncSpellNote);
    syncSpellNote();
    content.append(optionEditor.box);
    modesReady = true;
    fields.name.addEventListener("input", syncModes);
    syncModes();
    const groupNumber = row => groupRows.indexOf(row) + 1;
    // 每種組的選項（編輯時的全集）：[[值, 文字]]。
    const kindOptions = kind => kind === "damage" ? damageTypes().map(id => [id, damageLabel(id)])
      : kind === "class" ? classIds().map(id => [id, classLabel(id)]) : [];
    const countLimit = row => {
      const kind = row.kind.value;
      if (kind === "list") return CHOICE_ITEMS_MAX;
      if (kind === "classSpell") return CHOICE_SPELL_COUNT_MAX;
      if (kind === "class") return CHOICE_CLASS_COUNT_MAX;
      return kindOptions(kind).length;
    };

    function createChoiceId() {
      const taken = new Set(groupRows.map(row => row.id));
      const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const bytes = new Uint8Array(4);
        if (globalScope.crypto?.getRandomValues) globalScope.crypto.getRandomValues(bytes);
        else bytes.forEach((unused, index) => { bytes[index] = Math.floor(Math.random() * 256); });
        const id = `g${Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("")}`;
        if (!taken.has(id)) return id;
      }
      throw new Error("無法產生選擇組 ID");
    }

    // group：既有的組（含不認得的欄位，原樣保留）；null 為新的一組（kind 是「＋新增選擇」選的種類、選 1 項、全部）。
    function addGroupRow(group = null, focus = false, newKind = "damage") {
      const index = ++fieldSequence;
      const value = group || { id: createChoiceId(), label: "", kind: newKind, count: 1 };
      const element_ = element("div", "user-content-group");
      const title = element("span", "user-content-group__title");
      const label = textInput(`user-feat-group-label-${index}`, value.label, LIMITS.name);
      label.placeholder = "名稱";
      label.setAttribute("aria-label", "選擇的名稱");
      const kind = selectInput(`user-feat-group-kind-${index}`, Object.entries(CHOICE_KINDS), value.kind);
      kind.setAttribute("aria-label", "種類");
      const count = numberInput(`user-feat-group-count-${index}`, value.count, 1, CHOICE_ITEMS_MAX);
      count.setAttribute("aria-label", "選幾項");
      const remove = element("button", "user-content-icon-button user-content-group__remove", "✕");
      remove.type = "button";
      const head = element("div", "user-content-group__head");
      // 「選［1］項」包在一起，換行時不拆開。
      const countWrap = element("span", "user-content-group__count");
      countWrap.append(element("span", "user-content-choice-text", "選"), count, element("span", "user-content-choice-text", "項"));
      head.append(title, label, kind, countWrap, remove);
      // 「從：」各種類各一組控制項，依種類顯示其中一組。
      const fromLine = element("div", "user-content-group__from");
      const fromLabel = element("span", "user-content-line__label", "從");
      const fromBody = element("div", "user-content-line__body");
      fromLine.append(fromLabel, fromBody);
      const fromChecks = {};
      const fromWraps = {};
      ["damage", "class"].forEach(kindId => {
        const wrap = element("div", "user-content-ticks");
        const selected = value.kind === kindId && value.from ? value.from : null;
        fromChecks[kindId] = kindOptions(kindId).map(([optionValue, text]) => {
          const check = compactCheck(`user-feat-group-${index}-${kindId}-${optionValue}`, optionValue, selected ? selected.includes(optionValue) : true, text);
          wrap.appendChild(check.label);
          return check.input;
        });
        // 私人職業等不在目前清單上的值：原樣保留（勾著，取消勾選就拿掉）。
        if (kindId === "class" && selected) selected.filter(id => !classIds().includes(id)).forEach(id => {
          const check = compactCheck(`user-feat-group-${index}-class-${id}`, id, true, `${id}（不在清單）`);
          wrap.appendChild(check.label);
          fromChecks.class.push(check.input);
        });
        fromWraps[kindId] = wrap;
        fromBody.appendChild(wrap);
      });
      const items = textInput(`user-feat-group-items-${index}`, (value.items || []).join("、"), CHOICE_ITEMS_MAX * (LIMITS.name + 1));
      items.placeholder = "用頓號分隔，例如 迅捷、沉穩";
      items.setAttribute("aria-label", "自訂清單");
      fromWraps.list = items;
      const spellClass = selectInput(`user-feat-group-spell-class-${index}`, spellClassIds().map(id => [id, classLabel(id)]), value.spellClass || "wizard");
      spellClass.setAttribute("aria-label", "哪個職業的法術清單");
      if (value.spellClass && !spellClassIds().includes(value.spellClass)) {
        spellClass.appendChild(new Option(`${value.spellClass}（不在清單）`, value.spellClass));
        spellClass.value = value.spellClass;
      }
      const spellLevel = selectInput(`user-feat-group-spell-level-${index}`,
        Array.from({ length: SPELL_LEVEL_MAX + 1 }, (unused, level) => [String(level), level ? `${level} 環` : "戲法"]), String(value.spellLevel ?? 1));
      spellLevel.setAttribute("aria-label", "環數");
      const spellWrap = element("span", "user-content-ticks");
      spellWrap.append(spellClass, spellLevel);
      fromWraps.classSpell = spellWrap;
      fromBody.append(items, spellWrap);
      const fromMessage = element("p", "user-content-field-message");
      fromMessage.id = `user-feat-group-from-${index}-message`;
      fromMessage.hidden = true;
      element_.append(head, fieldMessages.get(label), fieldMessages.get(count), fromLine, fieldMessages.get(items), fromMessage);
      const row = { id: value.id, element: element_, title, label, kind, count, remove, fromChecks, fromWraps, items, spellClass, spellLevel, fromMessage,
        extras: group ? extrasOf(group, ["id", "label", "kind", "count", "from", "items", "spellClass", "spellLevel"]) : {} };
      // 「從」的勾選框群組的錯誤標在這一組的第一個勾選框（各種類各自的第一個）。
      Object.values(fromChecks).forEach(list => {
        if (!list[0]) return;
        fieldMessages.set(list[0], fromMessage);
        list[0].setAttribute("aria-describedby", fromMessage.id);
      });
      remove.addEventListener("click", () => {
        groupRows = groupRows.filter(item => item !== row);
        element_.remove();
        syncGroups();
        (groupRows[0]?.label || choiceMenu).focus();
      });
      kind.addEventListener("change", syncGroups);
      groupList.appendChild(element_);
      groupRows.push(row);
      syncGroups();
      if (focus) label.focus();
    }

    // 組號、依種類顯示「從」的控制項；最多 3 組。
    function syncGroups() {
      choiceMenu.disabled = groupRows.length >= CHOICE_GROUPS_MAX;
      groupLimitNote.hidden = !choiceMenu.disabled;
      groupRows.forEach(row => {
        const number = groupNumber(row);
        row.title.textContent = `選擇${number}`;
        row.remove.setAttribute("aria-label", `移除選擇${number}`);
        const kind = row.kind.value;
        Object.entries(row.fromWraps).forEach(([kindId, wrap]) => { wrap.hidden = kindId !== kind; });
        row.count.max = String(countLimit(row));
      });
    }

    const effectSection = element("section", "user-content-section");
    const effectHead = element("div", "user-content-section__head");
    const totals = element("span", "user-content-counter user-content-totals");
    const rulesTitle = element("h3", "user-content-section__title", "專長說明");
    rulesTitle.id = "user-feat-rules-heading";
    effectSection.setAttribute("aria-labelledby", rulesTitle.id);
    effectHead.append(rulesTitle, totals);
    const formatHelp = element("details", "user-content-note");
    formatHelp.append(element("summary", "", "段落、清單與數值的寫法"),
      element("p", "", "空一行可分段，行首加「- 」可列出清單，用 ** 包住文字可顯示粗體。跑團時，{感知} 會顯示為角色的數值。可用名稱見內文旁的提示。"));
    effectSection.appendChild(effectHead);
    const effectList = element("div", "user-content-list");
    const addEffect = element("button", "user-content-add", "＋ 新增說明段落");
    addEffect.type = "button";
    addEffect.addEventListener("click", () => addEffectRow(undefined, true));
    const effectLimitNote = element("span", "user-content-note");
    const effectTools = element("div", "user-content-tools");
    effectTools.append(addEffect, effectLimitNote);
    effectSection.append(element("p", "user-content-note", "說明供玩家閱讀。需要角色卡自動計算時，請在「角色卡設定」新增效果。"), effectList, effectTools, formatHelp);
    const jumps = element("div", "user-content-tools");
    jumps.setAttribute("role", "group");
    jumps.setAttribute("aria-label", "前往專長編輯區塊");
    for (const [label, section] of [["編寫玩家閱讀的規則", effectSection], ["設定自動套用的效果", grantBox]]) {
      const jump = element("button", "user-content-add", label);
      jump.type = "button";
      section.tabIndex = -1;
      jump.addEventListener("click", () => {
        if (section === grantBox) grantBox.open = true;
        section.focus({ preventScroll: true });
        section.scrollIntoView({ block: "start" });
      });
      jumps.appendChild(jump);
    }
    prerequisiteNote.after(jumps, effectSection);
    effectSection.after(element("h3", "user-content-section__title", "角色卡設定"), grantBox, spellEditor.box);

    // 勾選次數資源後再設定上限及恢復。
    const resourceBox = element("fieldset", "user-content-box user-content-resource");
    resourceBox.appendChild(element("legend", "", "使用次數（選填）"));
    const resourceEnabled = choice("checkbox", { id: "user-feat-resource-enabled", checked: Boolean(draft.resource), text: "這個專長有使用次數" });
    const resourceFields = element("div", "user-content-resource-fields");
    const usesKind = draft.resource?.uses.kind || "fixed";
    const usesCount = numberInput("user-feat-resource-count", draft.resource?.uses.count || 1, 1, RESOURCE_MAX_USES);
    usesCount.setAttribute("aria-label", "固定次數");
    const usesAbility = selectInput("user-feat-resource-ability", ABILITIES, draft.resource?.uses.ability || "wis");
    usesAbility.setAttribute("aria-label", "等於哪一項屬性的調整值");
    const usesRadio = (kind, text, extra) => choice("radio", { name: "user-feat-resource-uses", id: `user-feat-resource-uses-${kind}`,
      value: kind, checked: kind === usesKind, text, extra });
    const usesRows = [
      usesRadio("fixed", "固定", [usesCount, "次"]),
      usesRadio("proficiency", "依熟練加值決定"),
      usesRadio("ability", "等於", [usesAbility, "調整值（至少 1）"]),
      ...combinedUsesKinds.map(([kind, label]) => usesRadio(kind, label)),
      usesRadio("formula", "依公式決定")
    ];
    const shortRecovery = selectInput("user-feat-resource-short", Object.entries(RESOURCE_SHORT_RECOVERY), String(draft.resource?.recover.short ?? 0));
    shortRecovery.setAttribute("aria-label", "短休");
    const recoveryRow = element("div", "user-content-choice-row");
    recoveryRow.append(shortRecovery, element("span", "user-content-choice-text", "長休全部恢復"));
    const resourceLabel = textInput("user-feat-resource-label", draft.resource?.label || "", LIMITS.name);
    const resourceLabelCounter = counter(resourceLabel, () => LIMITS.name);
    const combined = createCombinedUsesEditor("user-feat-resource-combined", draft.resource?.uses);
    const usesFormula = globalScope.UserFormulaEditor.uses("user-feat-uses-formula", draft.resource?.uses);
    resourceFields.append(...usesRows.map(item => item.row), combined.box, usesFormula.box, recoveryRow, labeled("資源名稱（選填，預設是專長名稱）", resourceLabel, resourceLabelCounter.output));
    resourceBox.append(resourceEnabled.row, resourceFields);
    const stateEditor = createFeatureStateEditor({ prefix: "user-feat-state", definition: draft.state, ownerLabel: "專長",
      getLevel: () => 1, getTargets: () => resourceEnabled.input.checked
        ? [{ value: "self", text: "這個專長的次數" }] : [],
      onStateChange() {
        stateGrantEditor.sync();
        effectRows.forEach(row => row.hintEditor.syncStates());
      }
    });
    const featStateChoices = () => [
      ["這個專長的狀態", stateEditor.enabled.checked ? [[draftId, (cleanToggleStateLabel(stateEditor.label.value) || "未命名狀態") + "中"]] : []],
      ...defaultStateChoices()
    ];
    const stateGrantEditor = createStateGrantEditor({ prefix: "user-feat", nextIndex: () => ++fieldSequence, value: draft.stateGrants, stateChoices: featStateChoices });
    const workState = createWorkStateEditor(existing?.workState);
    content.append(element("h3", "user-content-section__title", "跑團設定"),
      foldEditor(resourceBox, () => !resourceEnabled.input.checked ? ""
        : usesRows[0].input.checked ? usesCount.value + " 次" : resourceLabel.value.trim() || "依規則計算"),
      stateEditor.box, workState.box, stateGrantEditor.box);
    function syncResourceControls() {
      const enabled = resourceEnabled.input.checked;
      resourceFields.hidden = !enabled;
      const kind = resourceFields.querySelector("input[type=radio]:checked")?.value || "fixed";
      combined.sync(kind);
      usesFormula.sync(kind);
      usesCount.disabled = kind !== "fixed";
      usesAbility.disabled = kind !== "ability";
      stateEditor.syncUse();
      actionRows.forEach(row => {
        row.useResource.disabled = !enabled;
        if (!enabled) row.useResource.checked = false;
      });
    }
    resourceEnabled.input.addEventListener("change", syncResourceControls);
    usesRows.forEach(({ input }) => input.addEventListener("change", syncResourceControls));

    const actionSection = element("section", "user-content-section");
    actionSection.append(element("h3", "user-content-section__title", "跑團快捷按鈕（選填）"),
      element("p", "user-content-note", "在跑團模式的「行動」頁新增快捷按鈕。填寫骰式後可以擲骰，也能設定使用時消耗次數。"));
    const actionList = element("div", "user-content-list");
    const addAction = element("button", "user-content-add", "＋ 新增快捷按鈕");
    addAction.type = "button";
    addAction.addEventListener("click", () => addActionRow(null, true));
    const actionLimitNote = element("span", "user-content-note", `最多 ${LIMITS.actions} 個按鈕`);
    const actionTools = element("div", "user-content-tools");
    actionTools.append(addAction, actionLimitNote);
    actionSection.append(actionList, actionTools);
    content.append(foldEditor(actionSection, () => actionRows.length ? actionRows.length + " 個" : ""),
      foldEditor(choiceBox, () => groupRows.length ? groupRows.length + " 組" : ""));

    if (existing) {
      const remove = element("button", "user-content-delete", "刪除這個專長");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (await confirmDelete(existing, remove)) dialogControls?.close("delete");
      });
      content.appendChild(remove);
      deleteButton = remove;
    }

    // 錯誤摘要：儲存按鈕上方一行（視窗開好後移到按鈕列前面）；各欄位的錯誤另外寫在欄位正下方。
    const summary = element("p", "user-content-error-summary");
    summary.id = "user-feat-error";
    summary.setAttribute("role", "alert");
    content.appendChild(summary);

    draft.effects.forEach(effect => addEffectRow(effect));
    (draft.actions || []).forEach(action => addActionRow(action));
    (draft.prerequisite?.conditions || []).forEach(condition => addConditionRow(condition));
    fields.type.addEventListener("change", syncPrerequisite);
    syncPrerequisite();
    syncConditions();
    // 既有的選擇各一組（既有的給予由 createGrantEditor 加好）。
    (draft.choices || []).forEach(group => addGroupRow(group));
    syncResourceControls();
    syncLimits();

    // 有沒有改過：開視窗時記下所有欄位的值，關閉前比對。
    const snapshot = () => JSON.stringify([effectRows.length, actionRows.map(row => row.n), optionEditor.snapshot(),
      Array.from(content.querySelectorAll(":is(input, select, textarea):not([data-formula-trial])"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：每個欄位各自標示（紅框＋欄位下方一行；空白的必填欄位只看計數就懂，只標紅框與計數），
    // 儲存按鈕上方的摘要寫「有 N 個欄位要修正」，點了跳到第一個。沒有對應欄位的錯誤（存不了）摘要直接寫原因。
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

    function clearErrors() {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summary.replaceChildren();
    }

    // 改了出錯的欄位就拿掉它的標示（摘要等下次儲存再算）。
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      // 勾選框群組（屬性）的錯誤標在群組的第一個控制項（條件種類下拉、第一個屬性）。
      [target?.closest?.(".user-content-condition"), target?.closest?.(".user-content-abilities"), target?.closest?.(".user-content-group__from"), target?.closest?.(".user-content-grant__panel")]
        .forEach(group => group?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError));
    }));

    const errorSummary = createFieldErrorSummary(content, summary);
    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summary.nextElementSibling !== actions) actions.before(summary);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          // 計數變成警示色，報讀軟體經 aria-describedby 讀到「0／12」。
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summary.textContent = other.message;
      else errorSummary.show(fieldErrors);
      fieldErrors[0]?.input.focus();
      return false;
    }

    const fail = message => showErrors([{ message }]);

    function readDraft() {
      if (!formulas.validate()) return false;
      const errors = [];
      // 同一個欄位只記第一個錯誤；silent：空白的必填欄位（計數看得出原因）。
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      // 必填的文字欄位：完全沒填只標紅框與計數；只有空白另寫一行。
      const requireText = (input, value, blankMessage) => {
        if (value) return true;
        if (input.value.length) flag(blankMessage, input);
        else flag(blankMessage, input, true);
        return false;
      };
      const name = stripControls(fields.name.value).trim();
      if (requireText(fields.name, name, "名稱不能只有空白。")) {
        if (!cleanItemName(name)) flag(`名稱請填 1～${LIMITS.name} 字。`, fields.name);
        // 同名只在這裡擋（存檔與匯入照常接受）。
        else if (isBuiltInFeatName(name, existing?.name)) flag("已有同名的內建專長，請換一個名稱。", fields.name);
        else if (session.state.feats.some(feat => feat.id !== existing?.id && feat.name === name)) flag("資料庫裡已有同名的自創專長，請換一個名稱。", fields.name);
      }
      const type = fields.type.value;
      const feat = { id: draftId, name, nameEn: fields.nameEn.value, type };
      if (["general", "epic"].includes(type) && conditionRows.length) {
        const conditions = [];
        const seen = new Map();
        for (const [index, row] of conditionRows.entries()) {
          if (row.raw) {
            conditions.push(copyState(row.raw));
            continue;
          }
          const kind = row.kind.value;
          const condition = { kind, ...row.extras };
          if (kind === "ability") {
            condition.abilities = row.abilities.filter(check => check.checked).map(check => check.value);
            if (!condition.abilities.length) flag("請至少勾一項屬性。", row.kind);
          } else if (kind === "armor") condition.armor = row.armor.value;
          else if (kind === "feat") {
            condition.feat = row.feat.value;
            if (!condition.feat) flag("請選一個專長。", row.feat);
          }
          const key = JSON.stringify([kind, condition.abilities || [], condition.armor || "", condition.feat || ""]);
          if (seen.has(key)) flag(`和第 ${seen.get(key) + 1} 個條件重複，請改掉或移除。`, row.kind);
          else seen.set(key, index);
          conditions.push(condition);
        }
        feat.prerequisite = { ...extrasOf(existing?.prerequisite, ["mode", "conditions"]), mode: conditions.length > 1 ? modeSelect.value : "all", conditions };
      }
      if (fields.repeatable.checked) feat.repeatable = true;
      if (groupRows.length) {
        const labels = new Map();
        feat.choices = groupRows.map((row, index) => {
          const label = stripControls(row.label.value).trim();
          if (requireText(row.label, label, "請填名稱。")) {
            if (!isChoiceLabelAllowed(label)) flag("名稱不能用大括號，也不能和 {熟練}、{豁免} 這類名稱相同。", row.label);
            else if (labels.has(label)) flag(`和選擇${labels.get(label) + 1}同名。`, row.label);
            else labels.set(label, index);
          }
          const kind = row.kind.value;
          const choice = { ...row.extras, id: row.id, label, kind };
          let size = countLimit(row);
          if (kind === "damage" || kind === "class") {
            const checks = row.fromChecks[kind];
            const picked = checks.filter(check => check.checked).map(check => check.value);
            const universe = kindOptions(kind).map(([value]) => value);
            // 全部勾著就是「全部」（不寫 from，之後新增的職業也算）。
            if (picked.length < checks.length || picked.some(value => !universe.includes(value))) choice.from = picked;
            size = kind === "class" ? Math.min(picked.length, CHOICE_CLASS_COUNT_MAX) : picked.length;
            if (!picked.length) flag("請至少勾一項。", checks[0]);
          } else if (kind === "list") {
            const items = stripControls(row.items.value).split(/[、,，;；\n]+/u).map(item => item.trim()).filter(Boolean);
            const long = items.find(item => item.length > LIMITS.name);
            const duplicate = items.find((item, itemIndex) => items.indexOf(item) !== itemIndex);
            if (items.length < CHOICE_ITEMS_MIN) flag(`至少要 ${CHOICE_ITEMS_MIN} 項，用頓號分隔。`, row.items);
            else if (items.length > CHOICE_ITEMS_MAX) flag(`最多 ${CHOICE_ITEMS_MAX} 項。`, row.items);
            else if (long) flag(`每一項最多 ${LIMITS.name} 字：「${long.slice(0, LIMITS.name)}…」。`, row.items);
            else if (duplicate) flag(`「${duplicate}」重複了。`, row.items);
            choice.items = items;
            size = Math.max(items.length, 1);
          } else {
            choice.spellClass = row.spellClass.value;
            choice.spellLevel = Number(row.spellLevel.value);
          }
          const count = Number(row.count.value);
          if (!Number.isInteger(count) || count < 1 || count > size) flag(size > 1 ? `請填 1～${size}。` : "請填 1。", row.count);
          choice.count = count;
          return choice;
        });
      }
      // 給予：只讀畫面上有的那幾行；這一版不認得的鍵原樣留著。
      const grants = grantEditor.read(flag, existing?.grants);
      if (Object.keys(grants).length) feat.grants = grants;
      const definition = stateEditor.read(flag);
      if (definition) feat.state = definition;
      const stateGrants = stateGrantEditor.read(flag);
      if (stateGrants.length) feat.stateGrants = stateGrants;
      if (!fields.showGrantLine.checked) feat.hideGrantLine = true;
      const set = optionEditor.read(flag, []);
      if (set) feat.optionSet = set;
      else if (optionEditor.issuedSequence()) feat.optionSetSeq = optionEditor.issuedSequence();
      Object.assign(feat, spellEditor.read(flag));
      const effectNames = new Set();
      feat.effects = [];
      const budgetFull = featTextUsed() >= featBudget();
      for (const [index, row] of effectRows.entries()) {
        const effectName = stripControls(row.name.value).trim();
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (requireText(row.name, effectName, "名稱不能只有空白。") && effectNames.has(effectName)) flag(`第 ${index + 1} 段的小標題和前面重複了，請換個名稱。`, row.name);
        // 合計已經用完時，空白的說明是合計的問題，不是這一項沒寫。
        if (!text && budgetFull) flag(`${budgetMessage()}，請縮短其他段落，或刪掉這一段。`, row.text);
        else requireText(row.text, text, "說明不能只有空白。");
        effectNames.add(effectName);
        feat.effects.push({ name: effectName, text, ...row.hintEditor.read(flag, stripControls), ...row.extras });
      }
      const used = featTextLength(feat);
      if (used > featBudget() && effectRows[0]) flag(`${budgetMessage()}（目前 ${used} 字），請縮短說明。`, effectRows[0].text);
      if (resourceEnabled.input.checked) {
        const kind = resourceFields.querySelector("input[type=radio]:checked")?.value || "fixed";
        const count = Number(usesCount.value);
        if (kind === "fixed" && (!Number.isInteger(count) || count < 1 || count > RESOURCE_MAX_USES)) flag(`固定次數請填 1～${RESOURCE_MAX_USES}。`, usesCount);
        const resourceName = stripControls(resourceLabel.value).trim();
        if (!resourceName && resourceLabel.value.length) flag("資源名稱不能只有空白；不填就用專長名稱。", resourceLabel);
        feat.resource = {
          uses: kind === "formula" ? usesFormula.read(flag) : isCombinedUses(kind) ? combined.read(kind, flag)
            : kind === "fixed" ? { kind, count } : kind === "ability" ? { kind, ability: usesAbility.value } : { kind: "proficiency" },
          recover: { short: shortRecovery.value === "all" ? "all" : Number(shortRecovery.value) },
          ...(resourceName ? { label: resourceName } : {}),
          ...extrasOf(existing?.resource, ["uses", "recover", "label"])
        };
      }
      const actions = [];
      for (const row of actionRows) {
        const label = stripControls(row.label.value).trim();
        const level = Number(row.level.value);
        requireText(row.label, label, "按鈕名稱不能只有空白。");
        if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) flag(`請填 1～${MAX_LEVEL} 級。`, row.level);
        const diceText = stripControls(row.dice.value).trim();
        if (diceText) {
          const parsed = globalScope.UserFormulaEditor.diceCheck(row.dice) || parseDiceTemplate(diceText);
          if (!parsed.ok) flag(parsed.error, row.dice);
        }
        actions.push({ n: row.n, mode: row.mode.value, label, level, ...(feat.resource && row.useResource.checked ? { useResource: true } : {}),
          ...(diceText ? { dice: diceText } : {}), ...readResolutionField(row.resolutionEditor, flag), ...row.upgrades.read(flag),
          ...row.condition.read(flag), ...row.extras });
      }
      // 出錯的欄位在收起的給予裡：先展開那一行，錯誤才看得到、焦點才進得去。
      errors.forEach(error => { const row = error.input?.closest?.(".user-content-grant"); if (row) grantExpanders.get(row)?.(); });
      if (errors.length) return showErrors(errors);
      if (actions.length) feat.actions = actions;
      if (actionSeq > 0) feat.actionSeq = actionSeq;
      // 這一版不認得的欄位（之後的版本新增的）照原樣留著。
      const normalized = normalizeFeat(formulas.save({ ...extrasOf(existing, [...FEAT_KEYS]), ...feat }));
      return normalized || fail("專長資料不正確，請檢查各欄位。");
    }

    // 內容庫裡的這一筆和開視窗時比：null（沒變）、changed、deleted。stored 省略時用記憶體裡的（剛重讀過）。
    const compareWithBase = (feats = session.state.feats) => {
      if (!base) return null;
      const stored = feats.find(item => item.id === base.id);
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
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個專長剛在其他分頁刪除了" : "這個專長剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存專長」時會再詢問你要放棄這裡的修改，還是${deleted ? "重新儲存" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }

    // 儲存時發現其他分頁改了（或刪了）這一筆：放棄這裡的修改，或覆蓋（存回去）。✕ 回到編輯。
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個專長已在其他分頁刪除，要怎麼處理？" : "這個專長已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄這次修改：關掉這個視窗，不留下這個專長。\n重新儲存：用這裡的內容重新儲存。\n\n按 ✕ 回到編輯。`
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
        title: existing ? "編輯自創專長" : "新增自創專長",
        variant: "user-feat-editor", trigger, allowNested: true,
        onEscape: () => !closeNameTips(),
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存專長",
        // Esc、✕、取消：有修改時先問。
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          // 寫入失敗時視窗保持開著（打好的內容不丟）；AppDialog 會把儲存鈕改回可按，讀不懂時再停用一次。
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(writeFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const feat = readDraft();
          if (!feat || !workState.apply(feat)) return false;
          let expectedRevision;
          if (base) {
            // 先重讀那一格：其他分頁在編輯期間改了或刪了這一筆（就算沒收到 storage 事件）時先問。
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.feats);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          // 先重讀、只改這一筆、再寫回；其他作品與頂層不認得的欄位照留。
          const written = await commitFeat(feat, { expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(writeFailureMessage(written));
          onSaved?.(feat.id);
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      const removed = await commitFeat(existing, { remove: true });
      if (removed.ok) {
        globalScope.clearFeatSelection?.(existing.id);
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除自創專長「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(writeFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  return Object.freeze({ featTypeShort, selectionLocations, openFeatEditor });
};
