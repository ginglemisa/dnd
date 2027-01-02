"use strict";

// 編輯自創選項庫、掛載條件與個別選項。
const createUserEditorOptionLibrary = ({
  globalScope,
  session,
  store: {
    stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage, setStatus, load,
    getFreshEditorLibrary
  },
  kinds: {
    ADD_LIMITS, DELETE_RESTORE_TEXT, MAX_LEVEL, RESOURCE_MAX_USES, combinedUsesKinds, isCombinedUses, ABILITIES,
    ACTION_MODES, SUBCLASS_LIMITS, isUserClassId, OPTION_LIBRARY_LIMITS, OPTION_LIBRARY_ATTACH_LABELS,
    OPTION_LIBRARY_KEYS, LIBRARY_OPTION_KEYS, OFFICIAL_LIBRARY_NAMES, isUserSubclassId
  },
  common: { nameBase, cleanItemName, TEXT_CONTROL_CHARS_GLOBAL, classLabel, copyState, extrasOf },
  templates: {
    DICE_TEMPLATE_MAX_LENGTH, parseDiceTemplate, parseTableCell, tableColumnKind, tableLabelProblem
  },
  classValidation: { classSubclassResources },
  validation: { normalizeOptionLibrary },
  ids: { createWorkId },
  effects: { element },
  characterClasses: { subclassById },
  options: {
    optionLibraryById, parseLibraryPickId, libraryClassIds, libraryAttachInfo, libraryNameContext,
    afterLibraryChange, libraryRecoverKey, libraryTag
  },
  writes: { commitOptionLibrary },
  fields: {
    foldEditor,
    readResolutionField, tableCellFromInput, writeFailureMessage, counters, counter, createFieldErrorSummary, fieldMessages,
    attachFieldMessage, setFieldMessage, textInput, englishNameField, numberInput, labeled, closeNameTips,
    attachNameTips, selectInput, createCombinedUsesEditor, choice, compactLine, dicePreviewText
  },
  grantEditor: { grantExpanders, createGrantEditor, createWorkStateEditor },
  spellEditor: { createSpellGrantEditor },
  actionEditor: { builtinStateChoices, createStateGrantEditor, createHintEditor, createActionUpgradesEditor }
}) => {
  // ── 選項庫：編輯視窗（「自創房規資料庫」總覽的選項庫組進來；入口只在總覽，21.6） ──

  // 角色能力視窗現有的頁籤與等級列名稱（簡稱不能重複）。
  const RESERVED_LIBRARY_TAB_NAMES = Object.freeze(["職業", "特性", "魔祈", "超魔", "背景", "種族", "子職"]);
  // 職業選項的頁籤名稱來自內容檔。舊作品已用的簡稱照樣可以存。
  const classOptionTabNames = () => libraryClassIds().flatMap(id => {
    const rules = globalScope.getClassRules?.(id);
    return [rules, ...(rules?.subclasses || [])].flatMap(owner => owner?.features || []).map(feature => feature.optionTab?.label).filter(Boolean);
  });
  const libraryPickCount = library => (session.libraryPicks[library.id] || []).length;

  function optionLibraryWriteFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創選項庫已達上限（${ADD_LIMITS.optionLibraries} 組），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }
  async function confirmOptionLibraryDelete(library, trigger) {
    const count = libraryPickCount(library);
    const message = [count ? `目前角色已勾選 ${count} 個「${library.name}」的選項，刪除後會一併取消勾選。` : "",
      DELETE_RESTORE_TEXT].filter(Boolean).join("\n\n");
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除選項庫「${library.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 掛在哪裡的對象：[{ value, label, user? }]（自創的收在最後一組）。
  function libraryAttachTargets(kind) {
    if (kind === "class") return libraryClassIds().map(id => ({ value: id, label: classLabel(id), user: isUserClassId(id) }));
    if (kind === "subclass") {
      return libraryClassIds().flatMap(classId => (globalScope.getClassRules?.(classId)?.subclasses || [])
        .map(item => ({ value: item.id, label: `${item.name}（${classLabel(classId)}）`, user: isUserSubclassId(item.id) })));
    }
    if (kind === "feat") {
      const builtin = Object.entries(globalScope.getAllFeatRules?.() || {}).filter(([, rules]) => rules?.source !== "user").map(([id]) => ({ value: id, label: globalScope.getFeatName?.(id) || id }));
      return [...builtin, ...session.state.feats.map(feat => ({ value: feat.id, label: feat.name, user: true }))];
    }
    const races = Object.entries(globalScope.getAllRaceRules?.() || {}).filter(([, rules]) => rules?.source !== "user").map(([id, rules]) => ({ value: id, label: rules.name }));
    return [...races, ...(session.state.races || []).map(race => ({ value: race.id, label: race.name, user: true }))];
  }
  const LIBRARY_ATTACH_GROUPS = Object.freeze({ class: "class", subclass: "subclass", feat: "feat", race: "race" });
  // 「掛在哪裡」下面的說明（換種類時換字）。
  function libraryAttachNote(kind, targetLabel, shortName) {
    const tab = shortName || "簡稱";
    if (kind === "class") return `角色是${targetLabel || "這個職業"}時，「角色能力」視窗會多一個「${tab}」頁籤。可選數量依${targetLabel || "該職業"}等級而定。`;
    if (kind === "subclass") return `角色選擇這個子職時，「角色能力」視窗會多一個「${tab}」頁籤。可選數量依所屬職業的等級而定。`;
    if (kind === "feat") return "角色擁有這個專長時，數值頁的專長欄位中會新增這個選項庫的區塊。可選數量是固定的。";
    return "角色是這個種族時，「種族」頁的特質下面會新增這個選項庫的區塊。可選數量依角色等級而定。";
  }

  /**
   * 選項庫的編輯視窗（libraryId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
   * 由上到下：基本（名稱、簡稱、介紹）、掛在哪裡、能選幾個（等級表）、次數資源、使用與跑團、選項清單。
   */
  async function openOptionLibraryEditor(libraryId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok") return false;
    const existing = libraryId ? optionLibraryById(libraryId) : null;
    if (libraryId && !existing) return false;
    if (!existing && (session.state.optionLibraries || []).length >= ADD_LIMITS.optionLibraries) return false;
    const draft = existing ? globalScope.UserContent.decodeFormulaWork(existing) : { name: "", shortName: "", attach: { kind: "class", id: "warlock" }, picks: [{ level: 1, value: 1 }], optionSeq: 0, options: [] };
    const base = existing ? copyState(existing) : null;
    const libraryKey = existing?.id || createWorkId("user-ol-", new Set((session.state.optionLibraries || []).map(item => item.id)));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};

    const content = element("div", "user-content-form option-library-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "說明文字僅供閱讀，網站不會自動計算。需要角色卡自動套用的效果，請在各選項的「自動套用的效果」或「獲得的法術」中設定。"));

    // ── 基本 ──
    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-ol-name", draft.name, OPTION_LIBRARY_LIMITS.name + nameAllowance);
    const nameField = labeled("名稱", fields.name, counter(fields.name, () => OPTION_LIBRARY_LIMITS.name + nameAllowance).output);
    nameField.appendChild(element("p", "user-content-note", "名稱不能與其他選項庫或「魔能祈喚」「超魔法」相同。"));
    fields.shortName = textInput("user-ol-short", draft.shortName, OPTION_LIBRARY_LIMITS.shortName);
    fields.shortName.classList.add("option-library-form__short");
    const shortField = labeled("簡稱", fields.shortName, counter(fields.shortName, () => OPTION_LIBRARY_LIMITS.shortName).output);
    const tabPreview = element("span", "option-library-tab-preview");
    const shortNote = element("p", "user-content-note option-library-form__tab-note");
    shortNote.append(document.createTextNode("頁籤 "), tabPreview);
    shortField.appendChild(shortNote);
    fields.intro = textInput("user-ol-intro", draft.intro || "", OPTION_LIBRARY_LIMITS.intro, { multiline: true });
    const introField = labeled("介紹（選填）", fields.intro, counter(fields.intro, () => OPTION_LIBRARY_LIMITS.intro).output);
    introField.appendChild(element("p", "user-content-note", "可以換行。網站無法自動檢查的規則（例如「每回合限用一次」），請寫在這裡。"));
    // 名稱與簡稱同一列（名稱撐滿、簡稱窄欄）。
    const nameRow = element("div", "option-library-form__name-row");
    nameRow.append(nameField, shortField);
    content.append(nameRow, englishNameField(fields, draft), introField);

    // ── 掛在哪裡 ──
    const attachBox = element("fieldset", "user-content-box user-content-compact option-library-form__attach");
    attachBox.appendChild(element("legend", "", "適用對象"));
    const knownAttach = ["class", "subclass", "feat", "race"].includes(draft.attach.kind);
    let attachKind = knownAttach ? draft.attach.kind : "class";
    const segment = element("div", "option-library-segment");
    segment.setAttribute("role", "group");
    segment.setAttribute("aria-label", "對象類型");
    const attachButtons = Object.entries(OPTION_LIBRARY_ATTACH_LABELS).map(([kind, text]) => {
      const button = element("button", "option-library-segment__button", text);
      button.type = "button";
      button.dataset.attachKind = kind;
      segment.appendChild(button);
      return button;
    });
    const targetLabel = element("label", "user-content-line__label");
    fields.target = document.createElement("select");
    fields.target.id = "user-ol-target";
    fields.target.dataset.stateTransient = "true";
    targetLabel.htmlFor = fields.target.id;
    attachFieldMessage(fields.target);
    const targetLine = element("div", "user-content-line");
    const targetBody = element("div", "user-content-line__body");
    targetBody.appendChild(fields.target);
    if (fieldMessages.get(fields.target)) targetBody.appendChild(fieldMessages.get(fields.target));
    targetLine.append(targetLabel, targetBody);
    const attachNote = element("p", "user-content-note");
    attachBox.appendChild(segment);
    if (existing && knownAttach) {
      attachButtons.forEach(button => { button.disabled = button.dataset.attachKind !== attachKind; });
      attachBox.appendChild(element("p", "user-content-note option-library-form__locked", "🔒 建立後只能更換同類型的適用對象，例如從戰士改為法師。"));
    }
    attachBox.append(targetLine, attachNote, element("p", "user-content-note", "背景不能作為適用對象。"));
    content.appendChild(attachBox);
    function fillTargets(kind, value) {
      fields.target.replaceChildren();
      const entries = libraryAttachTargets(kind);
      entries.filter(entry => !entry.user).forEach(entry => fields.target.appendChild(new Option(entry.label, entry.value)));
      const users = entries.filter(entry => entry.user);
      if (users.length) globalScope.appendUserGroupedOptions?.(fields.target, users, LIBRARY_ATTACH_GROUPS[kind]);
      if (value && !entries.some(entry => entry.value === value)) {
        const missing = new Option(`找不到的${OPTION_LIBRARY_ATTACH_LABELS[kind]}`, value);
        missing.dataset.missingTarget = "true";
        fields.target.appendChild(missing);
      }
      fields.target.value = value && Array.from(fields.target.options).some(option => option.value === value) ? value : fields.target.options[0]?.value || "";
    }
    const currentAttach = () => ({ kind: attachKind, id: fields.target.value });
    const libraryStateChoices = () => [["內建狀態", builtinStateChoices(libraryAttachInfo({ attach: currentAttach() }).classId)]];
    // 等級的說法：掛職業、子職是「契術師等級」，掛專長、種族是「角色等級」。
    const levelWord = () => {
      if (attachKind !== "class" && attachKind !== "subclass") return "角色等級";
      const classId = libraryAttachInfo({ attach: currentAttach() }).classId;
      return classId ? `${classLabel(classId)}等級` : "職業等級";
    };
    function syncAttach() {
      attachButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.attachKind === attachKind)));
      targetLabel.textContent = OPTION_LIBRARY_ATTACH_LABELS[attachKind];
      attachNote.textContent = libraryAttachNote(attachKind, fields.target.selectedOptions[0]?.text || "", fields.shortName.value.trim());
      tabPreview.textContent = fields.shortName.value.trim() || "—";
      syncPicksMode();
      syncResource();
      syncSpend();
      optionRows.forEach(row => {
        row.onContextChange();
        row.hintEditor.syncStates();
        row.stateGrantEditor.sync();
      });
    }
    attachButtons.forEach(button => button.addEventListener("click", () => {
      if (button.disabled || button.dataset.attachKind === attachKind) return;
      if (!formulas.canChangeParent()) return;
      attachKind = button.dataset.attachKind;
      fillTargets(attachKind, "");
      previousTarget = fields.target.value;
      syncAttach();
      formulas.refresh();
    }));
    let previousTarget = "";
    fields.target.addEventListener("change", () => {
      const previous = libraryAttachInfo({ attach: { kind: attachKind, id: previousTarget } });
      const next = libraryAttachInfo({ attach: currentAttach() });
      if ((previous.classId !== next.classId || !previous.classId) && !formulas.canChangeParent()) fields.target.value = previousTarget;
      previousTarget = fields.target.value;
      // 換回原本暫缺的對象時，恢復原設定。中途在其他對象選過的資源不能跟過來。
      if (["class", "feature"].includes(spendValue()) && fields.target.value === draft.attach.id
          && libraryAttachInfo({ attach: currentAttach() }).status === "missing") {
        spendChoices[spend0?.from || "none"].input.checked = true;
        classResourceSelect.replaceChildren();
        featureResourceSelect.replaceChildren();
      }
      syncAttach();
    });
    fields.shortName.addEventListener("input", syncAttach);

    // ── 能選幾個（等級表）──
    const picksBox = element("fieldset", "user-content-box user-content-compact option-library-form__picks");
    picksBox.appendChild(element("legend", "", "可選數量"));
    const fixedPicks = numberInput("user-ol-picks-fixed", Number.isInteger(draft.picks) ? draft.picks : 1, 1, OPTION_LIBRARY_LIMITS.picksMax);
    const fixedLine = element("p", "option-library-form__fixed");
    fixedLine.append(document.createTextNode("角色能選 "), fixedPicks, document.createTextNode(` 個（1～${OPTION_LIBRARY_LIMITS.picksMax}）`));
    const tableHelp = element("p", "user-content-note", "只需填寫數量有變化的等級，其他等級會沿用上一列。角色等級低於第一列時無法選擇。");
    const tableWrap = element("div", "option-library-table-wrap");
    const tableGrid = element("table", "option-library-table");
    tableWrap.appendChild(tableGrid);
    const tableTools = element("div", "option-library-form__table-tools");
    const addRowButton = element("button", "option-library-add", "＋新增一列");
    addRowButton.type = "button";
    const addColumnButton = element("button", "option-library-add", "＋新增一欄");
    addColumnButton.type = "button";
    const columnCount = element("small", "", "");
    addColumnButton.appendChild(columnCount);
    tableTools.append(addRowButton, addColumnButton);
    const columnList = element("div", "option-library-columns");
    const carryNote = element("p", "user-content-note", "空白格會沿用上一列的值（以灰字顯示）。");
    picksBox.append(fixedLine, tableHelp, tableWrap, carryNote, tableTools, columnList);
    content.appendChild(picksBox);
    let tableSeq = Math.max(draft.tableSeq || 0, ...(draft.table || []).map(column => column.n));
    let tableColumns = [];
    let tableRows = [];
    const levelOptions = Array.from({ length: MAX_LEVEL }, (_, index) => [String(index + 1), `${index + 1} 級`]);
    // 一欄的格子在第幾列：列物件上的 cells（Map 欄號 → input）。
    function makeCell(row, column, value = "") {
      const input = textInput(`user-ol-cell-${nextIndex()}`, value, 6, { truncate: false });
      input.spellcheck = false;
      input.classList.add("option-library-table__cell");
      input.addEventListener("input", () => { syncTableCarry(); syncColumnHints(); });
      row.cells.set(column.n, input);
      return input;
    }
    function addTableRow(level = "", picks = "", values = {}, focus = false) {
      const row = { level: selectInput(`user-ol-row-level-${nextIndex()}`, levelOptions, String(level || "")), picks: numberInput(`user-ol-row-picks-${nextIndex()}`, picks, 0, OPTION_LIBRARY_LIMITS.picksMax), cells: new Map() };
      if (!level) row.level.value = String(Math.min(MAX_LEVEL, (Math.max(0, ...tableRows.map(item => Number(item.level.value))) || 0) + 1));
      row.picks.value = picks === "" ? "" : String(picks);
      row.picks.classList.add("option-library-table__picks");
      row.level.setAttribute("aria-label", "等級");
      row.picks.setAttribute("aria-label", "可選數量");
      tableColumns.forEach(column => makeCell(row, column, values[column.n] ?? ""));
      row.remove = element("button", "user-content-icon-button option-library-table__remove", "✕");
      row.remove.type = "button";
      row.remove.setAttribute("aria-label", "刪除這一列");
      row.remove.addEventListener("click", () => {
        tableRows = tableRows.filter(item => item !== row);
        renderTable();
        addRowButton.focus();
      });
      [row.level, row.picks].forEach(input => input.addEventListener("input", syncTableCarry));
      row.level.addEventListener("change", () => { sortRows(); renderTable(); });
      tableRows.push(row);
      sortRows();
      renderTable();
      if (focus) row.picks.focus();
      return row;
    }
    const sortRows = () => { tableRows.sort((a, b) => Number(a.level.value) - Number(b.level.value)); };
    function addTableColumn(column = null, focus = false) {
      const value = column || { n: ++tableSeq, label: "", values: [] };
      const entry = { n: value.n, extras: extrasOf(column, ["n", "label", "kind", "values"]) };
      entry.label = textInput(`user-ol-column-${nextIndex()}`, value.label, SUBCLASS_LIMITS.tableLabel);
      entry.label.placeholder = "欄名，例如 星芒骰";
      globalScope.UserFormulaEditor.trackColumn(entry.label, value.n);
      entry.labelCounter = counter(entry.label, () => SUBCLASS_LIMITS.tableLabel);
      entry.kindText = element("span", "user-content-note option-library-columns__kind");
      entry.remove = element("button", "user-content-delete option-library-columns__remove", "刪除這欄");
      entry.remove.type = "button";
      entry.wrap = element("div", "option-library-columns__item");
      const field = labeled("欄位名稱", entry.label, entry.labelCounter.output);
      entry.hint = element("p", "user-content-note", "");
      entry.wrap.append(field, entry.kindText, entry.hint, entry.remove);
      entry.label.addEventListener("input", () => { renderTableHead(); syncColumnHints(); optionRows.forEach(row => row.onContextChange()); syncSpend(); });
      entry.remove.addEventListener("click", () => {
        tableColumns = tableColumns.filter(item => item !== entry);
        tableRows.forEach(row => row.cells.delete(entry.n));
        entry.wrap.remove();
        renderTable();
        addColumnButton.focus();
      });
      tableColumns.push(entry);
      tableRows.forEach(row => makeCell(row, entry, (value.values || []).find(item => item.level === Number(row.level.value))?.value ?? ""));
      columnList.appendChild(entry.wrap);
      renderTable();
      if (focus) entry.label.focus();
    }
    function renderTableHead() {
      const head = document.createElement("thead");
      const row = document.createElement("tr");
      row.append(element("th", "option-library-table__sticky", levelWord()),
        element("th", "", "可選數量"));
      tableColumns.forEach((column, index) => row.appendChild(element("th", "", column.label.value.trim() || `欄 ${index + 1}`)));
      row.appendChild(element("th", "", ""));
      head.appendChild(row);
      tableGrid.querySelector("thead")?.remove();
      tableGrid.prepend(head);
    }
    function renderTable() {
      tableGrid.replaceChildren();
      renderTableHead();
      const body = document.createElement("tbody");
      tableRows.forEach(row => {
        const tr = document.createElement("tr");
        const levelCell = element("td", "option-library-table__sticky");
        levelCell.appendChild(row.level);
        const picksCell = document.createElement("td");
        picksCell.appendChild(row.picks);
        tr.append(levelCell, picksCell);
        tableColumns.forEach(column => {
          const td = document.createElement("td");
          td.appendChild(row.cells.get(column.n) || makeCell(row, column));
          tr.appendChild(td);
        });
        const removeCell = document.createElement("td");
        removeCell.appendChild(row.remove);
        row.remove.disabled = tableRows.length <= 1;
        tr.appendChild(removeCell);
        body.appendChild(tr);
      });
      tableGrid.appendChild(body);
      columnCount.textContent = ` ${tableColumns.length}／${SUBCLASS_LIMITS.tableColumns}`;
      addColumnButton.disabled = tableColumns.length >= SUBCLASS_LIMITS.tableColumns;
      addRowButton.disabled = tableRows.length >= OPTION_LIBRARY_LIMITS.picksRows;
      syncTableCarry();
      syncColumnHints();
      syncSpend();
      optionRows.forEach(row => row.onContextChange());
    }
    // 空格的灰字：沿用的值（前面都沒填是「—」）。
    function syncTableCarry() {
      let carried = "";
      tableRows.forEach(row => {
        if (row.picks.value.trim()) carried = row.picks.value.trim();
        row.picks.placeholder = row.picks.value.trim() ? "" : carried || "—";
      });
      tableColumns.forEach(column => {
        let previous = "";
        tableRows.forEach(row => {
          const input = row.cells.get(column.n);
          if (!input) return;
          const raw = tableCellFromInput(input.value);
          if (raw !== "" && raw !== null) previous = String(raw);
          input.placeholder = input.value.trim() ? "" : previous || "—";
          input.setAttribute("aria-label", `${column.label.value.trim() || "欄"} ${row.level.value} 級`);
        });
      });
    }
    // 欄的種類（照填的值判斷）與用法提示。
    function syncColumnHints() {
      syncResource();
      tableColumns.forEach(column => {
        const cells = tableRows.map(row => tableCellFromInput(row.cells.get(column.n)?.value || "")).filter(raw => raw !== "");
        const parsed = cells.map(raw => raw === null ? null : parseTableCell(raw));
        const kind = parsed.length && parsed.every(Boolean) ? tableColumnKind(parsed) : null;
        const mixed = parsed.length > 1 && parsed.every(Boolean) && !kind;
        column.kindText.textContent = mixed ? "這一欄同時有數字和骰子，請統一格式。"
          : `種類：${kind === "number" ? "數字" : kind === "die" ? "骰子" : kind === "dice" ? "多顆骰" : "數字、骰子或多顆骰"}（依填寫的值自動判斷）`;
        column.kindText.classList.toggle("option-library-columns__kind--error", mixed);
        const label = column.label.value.trim();
        column.hint.textContent = label ? `在說明或骰式中輸入 {${label}}，會自動換成這一欄的值。` : "在說明或骰式中輸入 {欄名}，會自動換成這一欄的值。";
      });
    }
    // 寬鬆讀等級欄（名稱提示、骰式預覽、資源的下拉用）：欄名與種類都對的欄。
    function editorTable() {
      const labels = new Set();
      return tableColumns.map(column => {
        const label = column.label.value.trim();
        const values = tableRows.map(row => ({ level: Number(row.level.value), raw: tableCellFromInput(row.cells.get(column.n)?.value || "") })).filter(cell => cell.raw !== "");
        if (tableLabelProblem(label) || !values.length || values.some(cell => cell.raw === null) || labels.has(label)) return null;
        const parsed = values.map(cell => parseTableCell(cell.raw));
        const kind = parsed.every(Boolean) ? tableColumnKind(parsed) : null;
        labels.add(label);
        return kind ? { n: column.n, label, kind, values: values.map(cell => ({ level: cell.level, value: cell.raw })) } : null;
      }).filter(Boolean);
    }
    function syncPicksMode() {
      const feat = attachKind === "feat";
      fixedLine.hidden = !feat;
      [tableHelp, tableWrap, carryNote, tableTools, columnList].forEach(node => { node.hidden = feat; });
      if (!feat) renderTableHead();
    }
    addRowButton.addEventListener("click", () => addTableRow("", "", {}, true));
    addColumnButton.addEventListener("click", () => addTableColumn(null, true));

    // ── 次數資源 ──
    const resourceBox = element("fieldset", "user-content-box user-content-compact option-library-form__resource");
    resourceBox.appendChild(element("legend", "", "使用次數（選填）"));
    const resource0 = draft.resource || null;
    const hasResource = choice("checkbox", { id: "user-ol-resource-on", checked: Boolean(resource0), text: "這個庫有使用次數" });
    fields.resourceLabel = textInput("user-ol-resource-label", resource0?.label || "", OPTION_LIBRARY_LIMITS.resourceLabel);
    const resourceLabelField = labeled("名稱", fields.resourceLabel, counter(fields.resourceLabel, () => OPTION_LIBRARY_LIMITS.resourceLabel).output);
    const usesName = "user-ol-resource-uses";
    const uses0 = resource0?.uses || { kind: "fixed", count: 2 };
    const fixedCount = numberInput("user-ol-resource-count", uses0.kind === "fixed" ? uses0.count : 2, 1, RESOURCE_MAX_USES);
    fixedCount.setAttribute("aria-label", "固定次數");
    const abilitySelect = selectInput("user-ol-resource-ability", ABILITIES, uses0.kind === "ability" ? uses0.ability : "cha");
    abilitySelect.setAttribute("aria-label", "屬性");
    const columnSelect = selectInput("user-ol-resource-column", [], "");
    columnSelect.setAttribute("aria-label", "等級成長表的數字欄");
    const usesChoices = [
      choice("radio", { name: usesName, id: `${usesName}-fixed`, value: "fixed", checked: uses0.kind === "fixed", text: "固定", extra: [fixedCount, "次"] }),
      choice("radio", { name: usesName, id: `${usesName}-proficiency`, value: "proficiency", checked: uses0.kind === "proficiency", text: "熟練加值" }),
      choice("radio", { name: usesName, id: `${usesName}-ability`, value: "ability", checked: uses0.kind === "ability", text: "屬性調整值", extra: [abilitySelect, "（至少 1）"] }),
      choice("radio", { name: usesName, id: `${usesName}-table`, value: "table", checked: uses0.kind === "table", text: "照等級成長表", extra: [columnSelect] }),
      ...combinedUsesKinds.map(([kind, label]) => choice("radio", { name: usesName, id: `${usesName}-${kind}`, value: kind, checked: uses0.kind === kind, text: label })),
      choice("radio", { name: usesName, id: usesName + "-formula", value: "formula", checked: uses0.kind === "formula", text: "依公式決定" })
    ];
    const usesWrap = element("div", "user-content-ticks user-content-ticks--stack");
    usesChoices.forEach(item => usesWrap.appendChild(item.row));
    attachFieldMessage(usesChoices[3].input);
    const usesLine = compactLine("次數", usesWrap, fieldMessages.get(usesChoices[3].input));
    const recoverKey0 = resource0 ? libraryRecoverKey(resource0) : "all";
    fields.shortRest = selectInput("user-ol-resource-short", [["all", "全部恢復"], ["1", "恢復 1 次"], ["0", "不恢復"]],
      resource0 ? String(resource0.recover.short) : "all");
    fields.longRest = selectInput("user-ol-resource-long", [["all", "全部恢復"], ["none", "不恢復"]], recoverKey0 === "none" ? "none" : "all");
    fields.shortRest.setAttribute("aria-label", "短休");
    fields.longRest.setAttribute("aria-label", "長休");
    const recoverLine = compactLine("短休", fields.shortRest, element("span", "user-content-line__label option-library-form__long-label", "長休"), fields.longRest);
    const pool = choice("checkbox", { id: "user-ol-resource-pool", checked: resource0?.pool === true,
      text: `改用點數計算。跑團時顯示剩餘點數，每次使用可以扣 1～${OPTION_LIBRARY_LIMITS.cost} 點。` });
    const resourceFields = element("div", "user-content-resource-fields");
    const combined = createCombinedUsesEditor("user-ol-resource-combined", uses0, editorTable, () => attachKind === "feat");
    const usesFormula = globalScope.UserFormulaEditor.uses("user-ol-uses-formula", uses0);
    resourceFields.append(resourceLabelField, usesLine.line, combined.box, usesFormula.box, recoverLine.line, pool.row);
    resourceBox.append(hasResource.row, resourceFields);
    content.appendChild(foldEditor(resourceBox, () => hasResource.input.checked
      ? fields.resourceLabel.value.trim() || "已啟用" : ""));
    function syncResource() {
      resourceFields.hidden = !hasResource.input.checked;
      combined.sync(usesChoices.find(choice => choice.input.checked)?.input.value, attachKind === "class" || attachKind === "subclass");
      usesFormula.sync(usesChoices.find(choice => choice.input.checked)?.input.value);
      combined.syncColumns();
      const numberColumns = editorTable().filter(column => column.kind === "number");
      const selected = columnSelect.value || (uses0.kind === "table" ? String(uses0.column) : "");
      columnSelect.replaceChildren(...(numberColumns.length ? numberColumns.map(column => new Option(column.label, String(column.n))) : [new Option("（沒有數字欄）", "")]));
      columnSelect.value = numberColumns.some(column => String(column.n) === selected) ? selected : columnSelect.options[0]?.value || "";
      usesChoices[3].input.disabled = !numberColumns.length;
      if (fields.longRest.value === "none") {
        fields.shortRest.value = "0";
        fields.shortRest.disabled = true;
      } else fields.shortRest.disabled = false;
    }
    [hasResource.input, fields.longRest, ...usesChoices.map(choice => choice.input)].forEach(input => input.addEventListener("change", () => { syncResource(); syncSpend(); }));
    fields.resourceLabel.addEventListener("input", syncSpend);

    // ── 使用與跑團 ──
    const useBox = element("fieldset", "user-content-box user-content-compact option-library-form__use");
    useBox.appendChild(element("legend", "", "跑團使用設定"));
    const HELD_SPEND_TEXT = "找不到適用對象，扣點設定會原樣保留。加入原本的職業或子職後即可修改。";
    const spendName = "user-ol-spend";
    const spend0 = draft.spend || null;
    const classResourceSelect = selectInput("user-ol-spend-class-key", [], spend0?.from === "class" ? spend0.key : "");
    classResourceSelect.setAttribute("aria-label", "職業資源");
    const featureResourceSelect = selectInput("user-ol-spend-feature-key", [], spend0?.from === "feature" ? String(spend0.n) : "");
    featureResourceSelect.setAttribute("aria-label", "子職能力");
    const spendChoices = {
      none: choice("radio", { name: spendName, id: `${spendName}-none`, value: "none", checked: !spend0, text: "不消耗" }),
      library: choice("radio", { name: spendName, id: `${spendName}-library`, value: "library", checked: spend0?.from === "library", text: "這個庫的使用次數" }),
      class: choice("radio", { name: spendName, id: `${spendName}-class`, value: "class", checked: spend0?.from === "class", text: "職業資源", extra: [classResourceSelect] }),
      feature: choice("radio", { name: spendName, id: `${spendName}-feature`, value: "feature", checked: spend0?.from === "feature", text: "子職能力的資源", extra: [featureResourceSelect] })
    };
    const spendReasons = {};
    const spendWrap = element("div", "user-content-ticks user-content-ticks--stack");
    Object.entries(spendChoices).forEach(([key, item]) => {
      spendReasons[key] = element("span", "user-content-note option-library-form__why");
      item.row.appendChild(spendReasons[key]);
      spendWrap.appendChild(item.row);
    });
    attachFieldMessage(spendChoices.library.input);
    [[classResourceSelect, spendChoices.class], [featureResourceSelect, spendChoices.feature]].forEach(([select, item]) =>
      item.row.appendChild(attachFieldMessage(select)));
    const spendTitle = element("p", "option-library-form__subtitle", "使用時消耗的資源");
    const spendMessage = fieldMessages.get(spendChoices.library.input);
    const spendNote = element("p", "user-content-note", "在各選項的「使用」或快捷按鈕設定每次消耗量，填 0 表示不消耗。");
    const panelsTitle = element("p", "option-library-form__subtitle", "跑團");
    const panelsNote = element("p", "user-content-note");
    const alsoSpells = choice("checkbox", { id: "user-ol-panels-spells", checked: Boolean(draft.panels?.includes("spells")), text: "同時顯示在跑團模式的法術頁" });
    useBox.append(spendTitle, spendWrap, ...(spendMessage ? [spendMessage] : []), spendNote, panelsTitle, panelsNote, alsoSpells.row);
    const spendValue = () => Object.entries(spendChoices).find(([, item]) => item.input.checked)?.[0] || "none";
    content.appendChild(foldEditor(useBox, () => [spendGap === "held" ? "保留原本的扣點設定" : spendGap ? "消耗的資源已不在" : spendLabel(), alsoSpells.input.checked ? "顯示在法術頁" : ""].filter(Boolean).join("、")));
    // 原本的資源不在時：held 是連適用對象都暫缺，扣點設定原樣保留；lost 是對象還在，要由作者改選。
    let spendGap = "";
    function fillSpendResources(select, entries, original, chosen, attachMissing) {
      const keep = select.value || original;
      select.replaceChildren(...entries.map(([value, text]) => new Option(text, value)));
      const gap = chosen && keep && !entries.some(([value]) => value === keep) ? attachMissing ? "held" : "lost" : "";
      if (gap) select.appendChild(new Option(gap === "held" ? "找不到原本的資源，保留設定" : "（這項資源已不在，請改選）", keep));
      if (!select.options.length) select.appendChild(new Option("（沒有）", ""));
      select.value = gap || entries.some(([value]) => value === keep) ? keep : select.options[0].value;
      return gap;
    }
    function syncSpend() {
      const attachInfo = libraryAttachInfo({ attach: currentAttach() });
      const attachMissing = !knownAttach || attachInfo.status === "missing";
      const classId = attachInfo.classId || "";
      const classResources = classId ? classSubclassResources(classId) : [];
      const spendKind = spendValue();
      const classGap = fillSpendResources(classResourceSelect, classResources.map(item => [item.key, item.label]),
        spend0?.from === "class" ? spend0.key : "", spendKind === "class", attachMissing);
      const subclass = attachKind === "subclass" ? subclassById(fields.target.value) : null;
      const features = (subclass?.features || []).filter(feature => feature.name && feature.resource);
      const featureGap = fillSpendResources(featureResourceSelect, features.map(feature => [String(feature.n), feature.resource.label || feature.name]),
        spend0?.from === "feature" ? String(spend0.n) : "", spendKind === "feature", attachMissing);
      spendGap = classGap || featureGap;
      const held = spendGap === "held";
      const label = fields.resourceLabel.value.trim();
      const reasons = {
        none: "",
        library: hasResource.input.checked ? "" : "這個庫還沒有使用次數。",
        class: classResources.length ? "" : classId ? `${classLabel(classId)}沒有可扣除的職業資源。` : "適用對象為職業或子職時才能選擇。",
        feature: features.length ? "" : attachKind === "subclass" && isUserSubclassId(fields.target.value) ? "這個子職的能力沒有使用次數。" : "適用對象為自創子職時才能選擇。"
      };
      spendChoices.library.row.querySelector("label").lastChild.textContent = label ? `這個庫的使用次數（${label}）` : "這個庫的使用次數";
      if (spendGap) reasons[spendKind] = held ? HELD_SPEND_TEXT : "";
      Object.entries(reasons).forEach(([key, reason]) => {
        spendChoices[key].input.disabled = held || Boolean(reason);
        spendReasons[key].textContent = held && key !== spendKind ? "" : reason;
        spendReasons[key].hidden = !spendReasons[key].textContent;
      });
      if (!held && spendChoices[spendValue()].input.disabled) spendChoices.none.input.checked = true;
      classResourceSelect.disabled = held || !spendChoices.class.input.checked;
      featureResourceSelect.disabled = held || !spendChoices.feature.input.checked;
      panelsNote.textContent = `跑團模式的行動頁會新增「${fields.name.value.trim() || "這個選項庫"}」區塊。`;
      optionRows.forEach(row => row.onSpendChange());
    }
    Object.values(spendChoices).forEach(item => item.input.addEventListener("change", syncSpend));
    [classResourceSelect, featureResourceSelect, pool.input].forEach(input => input.addEventListener("change", syncSpend));
    fields.name.addEventListener("input", syncSpend);
    // 點數池可指定每次扣幾點，次數類一次只扣 1 次。
    function spendIsPoints() {
      const value = spendValue();
      if (value === "library") return pool.input.checked;
      if (value === "class") {
        const classId = libraryAttachInfo({ attach: currentAttach() }).classId || "";
        return classSubclassResources(classId).find(item => item.key === classResourceSelect.value)?.points === true;
      }
      if (value === "feature") {
        const feature = (subclassById(fields.target.value)?.features || []).find(item => String(item.n) === featureResourceSelect.value);
        return feature?.resource?.pool === true;
      }
      return false;
    }
    function syncCost(input, label, points) {
      input.disabled = !label;
      input.max = points ? String(OPTION_LIBRARY_LIMITS.cost) : "1";
    }
    function readCost(input, flag) {
      if (spendGap === "held") return Number(input.value);
      if (input.disabled) return 0;
      const amount = Number(input.value);
      if (input.validity.badInput || !Number.isInteger(amount) || amount < 0 || amount > Number(input.max)) {
        flag(`請填寫 0～${input.max} 的整數，0 表示不消耗。`, input, false, "消耗資源");
      }
      return amount;
    }
    // 「使用」扣的資源名稱（選項的「扣 [N] 點○○」）；不扣時空字串。
    function spendLabel() {
      if (spendGap) return "";
      const value = spendValue();
      if (value === "library") return fields.resourceLabel.value.trim() || "使用次數";
      if (value === "class") return classResourceSelect.selectedOptions[0]?.text || "";
      if (value === "feature") return featureResourceSelect.selectedOptions[0]?.text || "";
      return "";
    }

    // ── 選項清單 ──
    const optionSection = element("section", "user-content-section option-library-form__options");
    const optionHead = element("div", "user-content-section__head");
    const optionTotals = element("span", "user-content-counter user-content-totals");
    optionHead.append(element("h3", "user-content-section__title", "選項"), optionTotals);
    const optionList = element("div", "user-content-list option-library-form__option-list");
    const addOption = element("button", "option-library-add", "＋新增選項");
    addOption.type = "button";
    const addOptionCount = element("small", "", "");
    addOption.appendChild(addOptionCount);
    const poolTotals = element("p", "user-content-note option-library-form__pool-totals");
    optionSection.append(optionHead, poolTotals, optionList, addOption);
    content.appendChild(optionSection);
    let optionSeq = Math.max(draft.optionSeq || 0, ...(draft.options || []).map(option => option.n));
    const optionRows = [];
    const editorContext = () => libraryNameContext({ ...draft, attach: currentAttach() }, undefined, editorTable(), currentAttach());
    const formulas = globalScope.UserFormulaEditor.create(content, { draft, kind: "library", table: editorTable,
      source: () => ({ attach: currentAttach() }), getContext: level => libraryNameContext(draft, level, editorTable(), currentAttach()) });
    picksBox.after(formulas.box);
    const textUsed = () => optionRows.reduce((total, row) => total + row.text.value.length, 0);
    // 整個庫的跑團按鈕與給予法術列數（方案 E）：到上限時新增停用；開視窗時已經超過的（舊資料）可以照存，但不能再多。
    const actionsUsed = () => optionRows.reduce((total, row) => total + (row.actionRows?.length || 0), 0);
    const spellRowsUsed = () => optionRows.reduce((total, row) => total + (row.spellEditor?.count() || 0), 0);
    const initialActions = (draft.options || []).reduce((total, option) => total + (option.actions?.length || 0), 0);
    const initialSpellRows = (draft.options || []).reduce((total, option) => total + (option.spells?.length || 0), 0);
    const actionLimit = () => Math.max(OPTION_LIBRARY_LIMITS.libraryActions, initialActions);
    const spellRowLimit = () => Math.max(OPTION_LIBRARY_LIMITS.librarySpellRows, initialSpellRows);
    const actionsFullText = () => actionsUsed() >= OPTION_LIBRARY_LIMITS.libraryActions
      ? `這個選項庫的跑團快捷按鈕已達上限（${OPTION_LIBRARY_LIMITS.libraryActions} 個）。如需新增，請先刪除其他選項的按鈕。` : "";
    const spellsFullText = () => spellRowsUsed() >= OPTION_LIBRARY_LIMITS.librarySpellRows
      ? `這個選項庫的法術已達上限（${OPTION_LIBRARY_LIMITS.librarySpellRows} 列）。如需新增，請先刪除其他選項的法術。` : "";
    let syncingPools = false;
    function syncPools() {
      if (syncingPools) return;
      syncingPools = true;
      try {
        optionRows.forEach(row => { row.syncActionPool?.(); row.spellEditor?.refresh?.(); });
        optionTotals.title = `跑團快捷按鈕已用 ${actionsUsed()}／${OPTION_LIBRARY_LIMITS.libraryActions}・已設定法術 ${spellRowsUsed()}／${OPTION_LIBRARY_LIMITS.librarySpellRows}`;
        poolTotals.textContent = `跑團快捷按鈕已用 ${actionsUsed()}／${OPTION_LIBRARY_LIMITS.libraryActions}・已設定法術 ${spellRowsUsed()}／${OPTION_LIBRARY_LIMITS.librarySpellRows} 列`;
      } finally {
        syncingPools = false;
      }
    }
    function syncOptions() {
      const used = textUsed();
      const remaining = OPTION_LIBRARY_LIMITS.textTotal - used;
      optionRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(OPTION_LIBRARY_LIMITS.text, remaining + row.text.value.length));
        row.textCounter.update();
        row.up.disabled = index === 0;
        row.down.disabled = index === optionRows.length - 1;
        row.syncTitle();
        row.syncPrereqOptions();
      });
      optionTotals.textContent = `${optionRows.length}／${OPTION_LIBRARY_LIMITS.options} 個・說明合計 ${used}／${OPTION_LIBRARY_LIMITS.textTotal} 字`;
      optionTotals.classList.toggle("user-content-counter--invalid", used > OPTION_LIBRARY_LIMITS.textTotal);
      addOption.disabled = optionRows.length >= OPTION_LIBRARY_LIMITS.options || remaining <= 0;
      addOptionCount.textContent = ` ${optionRows.length}／${OPTION_LIBRARY_LIMITS.options}`;
      syncPools();
    }
    function moveOption(row, delta) {
      const index = optionRows.indexOf(row);
      const target = index + delta;
      if (target < 0 || target >= optionRows.length) return;
      optionRows.splice(index, 1);
      optionRows.splice(target, 0, row);
      optionRows.forEach(item => optionList.appendChild(item.box));
      syncOptions();
    }
    function addOptionRow(option = null, focus = false) {
      const index = nextIndex();
      const value = option || { n: ++optionSeq, name: "", text: "" };
      const row = { n: value.n, extras: extrasOf(option, LIBRARY_OPTION_KEYS), original: option ? copyState(option) : null };
      const box = element("details", "user-subclass-feature option-library-option");
      box.open = !option;
      const summary = element("summary", "option-library-option__summary");
      const title = element("span", "option-library-option__title");
      const titleName = element("strong", "", "");
      const titleTags = element("span", "option-library-option__tags");
      const titleMeta = element("span", "option-library-option__meta");
      title.append(titleName, titleTags, titleMeta);
      row.up = element("button", "user-content-icon-button", "↑");
      row.up.type = "button";
      row.up.setAttribute("aria-label", "往上移");
      row.down = element("button", "user-content-icon-button", "↓");
      row.down.type = "button";
      row.down.setAttribute("aria-label", "往下移");
      const tools = element("span", "option-library-option__tools");
      tools.append(row.up, row.down);
      summary.append(title, tools);
      [[row.up, -1], [row.down, 1]].forEach(([button, delta]) => button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        moveOption(row, delta);
        button.focus();
      }));
      const body = element("div", "user-subclass-feature__body option-library-option__body");
      row.name = textInput(`user-ol-o${index}-name`, value.name, OPTION_LIBRARY_LIMITS.name);
      const nameFieldRow = labeled("名稱", row.name, counter(row.name, () => OPTION_LIBRARY_LIMITS.name).output);
      nameFieldRow.appendChild(element("p", "user-content-note", "同一個選項庫內不能有相同名稱。"));
      row.text = textInput(`user-ol-o${index}-text`, value.text, OPTION_LIBRARY_LIMITS.text, { multiline: true });
      row.textCounter = counter(row.text, () => OPTION_LIBRARY_LIMITS.text);
      const textField = labeled("能力說明", row.text, row.textCounter.output);
      attachNameTips(textField, row.text, { kind: "text", grantKeys: () => row.grantEditor?.keys() || [], context: editorContext });
      row.text.addEventListener("input", syncOptions);
      row.name.addEventListener("input", () => { row.syncTitle(); optionRows.forEach(item => item.syncPrereqOptions()); });
      // 先決條件。
      const prereqBox = element("fieldset", "user-content-box user-content-compact");
      prereqBox.appendChild(element("legend", "", "先決條件（選填）"));
      row.prereqLevel = selectInput(`user-ol-o${index}-prereq-level`, [["", "不限"], ...Array.from({ length: MAX_LEVEL }, (_, levelIndex) => [String(levelIndex + 1), `${levelIndex + 1} 級以上`])],
        value.prereq?.level ? String(value.prereq.level) : "");
      row.prereqOption = selectInput(`user-ol-o${index}-prereq-option`, [["", "（不需要）"]], "");
      attachFieldMessage(row.prereqOption);
      const prereqLevelLabel = element("span", "user-content-line__label");
      const prereqLevelLine = element("div", "user-content-line");
      const prereqLevelBody = element("div", "user-content-line__body");
      prereqLevelBody.appendChild(row.prereqLevel);
      prereqLevelLine.append(prereqLevelLabel, prereqLevelBody);
      row.prereqLevel.setAttribute("aria-label", "等級");
      row.prereqOption.setAttribute("aria-label", "需要的選項");
      prereqBox.append(prereqLevelLine, compactLine("需要的選項", row.prereqOption, fieldMessages.get(row.prereqOption)).line,
        element("p", "user-content-note", "不符合條件時無法勾選；已勾選的會保留，但標示為「不生效」。其他條件請寫在說明中。"));
      let prereqTarget = value.prereq?.option;
      row.syncPrereqOptions = () => {
        const current = row.prereqOption.value ? Number(row.prereqOption.value) : prereqTarget;
        row.prereqOption.replaceChildren(new Option("（不需要）", ""), ...optionRows.filter(other => other !== row)
          .map(other => new Option(other.name.value.trim() || "（還沒取名）", String(other.n))));
        if (current && !optionRows.some(other => other !== row && other.n === current)) {
          row.prereqOption.appendChild(new Option(current === row.n ? row.name.value.trim() || "（這個選項）" : "找不到的選項", String(current)));
        }
        row.prereqOption.value = current ? String(current) : "";
        prereqTarget = current || undefined;
        prereqLevelLabel.textContent = levelWord();
      };
      row.prereqOption.addEventListener("change", () => { prereqTarget = row.prereqOption.value ? Number(row.prereqOption.value) : undefined; row.syncTitle(); });
      row.prereqLevel.addEventListener("change", row.syncTitle);
      // 可以重複選。
      const repeatBox = element("div", "option-library-option__repeat");
      row.repeatable = choice("checkbox", { id: `user-ol-o${index}-repeat`, checked: value.repeatable === true, text: "可以重複選", extra: ["（每選一次算一個名額）"] });
      row.noteLabel = textInput(`user-ol-o${index}-note-label`, value.repeatNote?.label || "", OPTION_LIBRARY_LIMITS.noteLabel);
      const noteField = labeled("每次選擇的備註欄名稱（選填）", row.noteLabel, counter(row.noteLabel, () => OPTION_LIBRARY_LIMITS.noteLabel).output);
      const repeatDetails = element("div", "option-library-option__repeat-details");
      repeatDetails.append(noteField, element("p", "user-content-note", `玩家每選一次，就會多一欄記錄這次的選擇（${OPTION_LIBRARY_LIMITS.note} 字以內）。`),
        element("p", "user-content-note", "「獲得的法術」中由玩家選擇的法術，每次可以各自選擇；固定效果與法術不會重複計算。"));
      repeatBox.append(row.repeatable.row, repeatDetails);
      const syncRepeat = () => { repeatDetails.hidden = !row.repeatable.input.checked; row.syncTitle(); };
      row.repeatable.input.addEventListener("change", syncRepeat);
      // 使用（扣幾點、骰式）。
      const useFieldBox = element("fieldset", "user-content-box user-content-compact");
      useFieldBox.appendChild(element("legend", "", "使用（選填）"));
      row.cost = numberInput(`user-ol-o${index}-cost`, value.use?.cost ?? 0, 0, OPTION_LIBRARY_LIMITS.cost);
      row.cost.setAttribute("aria-label", "每次消耗量");
      const costUnit = element("span", "user-content-choice-text", "");
      row.dice = textInput(`user-ol-o${index}-dice`, value.use?.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      row.dice.spellcheck = false;
      row.dice.placeholder = "例如 {星芒骰}";
      const dicePreview = element("p", "user-content-note user-content-dice-preview");
      dicePreview.setAttribute("aria-live", "polite");
      const updateDice = () => {
        if (globalScope.UserFormulaEditor.dicePreview(row.dice, dicePreview)) return;
        const template = row.dice.value.trim();
        dicePreview.textContent = template ? dicePreviewText(template, editorContext()) : "不擲骰。";
      };
      row.dice.addEventListener("input", updateDice);
      row.dice.addEventListener("formula-preview", updateDice);
      const diceField = labeled("骰式", row.dice, counter(row.dice, () => DICE_TEMPLATE_MAX_LENGTH).output);
      attachNameTips(diceField, row.dice, { kind: "dice", context: editorContext });
      diceField.appendChild(dicePreview);
      const costNote = element("p", "user-content-note", "");
      row.useResolutionEditor = globalScope.TabletopResolutionEditor.create(value.use?.resolution);
      useFieldBox.append(compactLine("扣", row.cost, costUnit, fieldMessages.get(row.cost)).line, costNote, diceField, row.useResolutionEditor.element);
      row.onSpendChange = () => {
        const label = spendLabel();
        const points = spendIsPoints();
        const unit = points ? "點" : "次";
        syncCost(row.cost, label, points);
        row.actionRows.forEach(item => {
          syncCost(item.cost, label, points);
          item.costLabel.textContent = label ? `消耗資源（0～${item.cost.max} ${unit}）` : "消耗資源";
          item.upgrades.sync();
          item.lockUpgradeCosts();
        });
        costUnit.textContent = label ? `${unit}${label}` : "";
        costNote.textContent = label ? `每次可扣 0～${row.cost.max} ${unit}，填 0 表示不消耗。` : spendGap === "held" ? HELD_SPEND_TEXT
          : spendGap ? "原本消耗的資源已不在，請先在「跑團使用設定」改選。" : "要消耗資源，請先在「跑團使用設定」選擇資源。";
        row.syncTitle();
      };
      row.cost.addEventListener("input", () => row.syncTitle());
      // 跑團提示、給予、給予法術（共用元件）。
      row.hintEditor = createHintEditor({ prefix: `user-ol-o${index}-hint`, nextIndex, value, tipsGrantKeys: () => row.grantEditor?.keys() || [], tipsContext: editorContext, titleName: "這個選項的名稱", stateChoices: libraryStateChoices });
      row.grantEditor = createGrantEditor({ prefix: `user-ol-o${index}`, nextIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
        fixedOnly: true, keepGrantLine: true, grantLineText: "在角色卡顯示效果摘要", baseNote: "勾選且符合先決條件時才會生效，只能設定固定值。" });
      row.stateGrantEditor = createStateGrantEditor({ prefix: "user-ol-o" + index, nextIndex, value: value.stateGrants, stateChoices: libraryStateChoices });
      row.spellEditor = createSpellGrantEditor({ prefix: `user-ol-o${index}`, kind: "option", value, nextIndex, poolBlocked: spellsFullText, onRowsChange: syncPools,
        getLocalResources: () => hasResource.input.checked ? [{ value: "self", text: fields.resourceLabel.value.trim() || "這個選項庫的資源", points: pool.input.checked }] : [],
        spellLineText: "在角色卡顯示「法術」那一行" });
      // 跑團按鈕。
      const actionSection = element("fieldset", "user-content-box user-content-compact option-library-option__actions");
      actionSection.appendChild(element("legend", "", `跑團快捷按鈕（選填，最多 ${OPTION_LIBRARY_LIMITS.actions} 個）`));
      const actionList = element("div", "user-content-list");
      const addActionButton = element("button", "option-library-add option-library-add--small", "＋ 新增快捷按鈕");
      addActionButton.type = "button";
      const actionCount = element("small", "", "");
      addActionButton.appendChild(actionCount);
      actionSection.append(element("p", "user-content-note", `按鈕會出現在跑團模式的「行動」頁，並顯示這個選項的說明。填寫骰式後即可擲骰。若設定消耗點數，會先扣點再擲骰。`), actionList, addActionButton);
      let actionSeq = Math.max(value.actionSeq || 0, ...(value.actions || []).map(action => action.n));
      row.actionRows = [];
      const actionPoolNote = element("p", "user-content-note option-library-option__pool");
      actionPoolNote.hidden = true;
      addActionButton.after(actionPoolNote);
      row.syncActionPool = () => {
        const reason = row.actionRows.length < OPTION_LIBRARY_LIMITS.actions ? actionsFullText() : "";
        addActionButton.disabled = row.actionRows.length >= OPTION_LIBRARY_LIMITS.actions || Boolean(reason);
        actionPoolNote.textContent = reason;
        actionPoolNote.hidden = !reason;
      };
      const syncActions = () => {
        row.syncActionPool();
        syncPools();
        actionCount.textContent = ` ${row.actionRows.length}／${OPTION_LIBRARY_LIMITS.actions}`;
        row.actionRows.forEach(item => {
          item.legend.textContent = `按鈕 ${row.actionRows.indexOf(item) + 1}`;
        });
      };
      const addAction = (action = null, focus = false) => {
        const actionIndex = nextIndex();
        const current = action || { n: ++actionSeq, mode: "action", label: row.name.value.trim().slice(0, OPTION_LIBRARY_LIMITS.name) };
        const fieldset = element("fieldset", "user-content-item user-content-item--action");
        const legend = element("legend", "user-content-item__legend");
        const mode = selectInput(`user-ol-o${index}-a${actionIndex}-mode`, Object.entries(ACTION_MODES), current.mode);
        const label = textInput(`user-ol-o${index}-a${actionIndex}-label`, current.label, OPTION_LIBRARY_LIMITS.name);
        const dice = textInput(`user-ol-o${index}-a${actionIndex}-dice`, current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
        dice.spellcheck = false;
        const cost = numberInput(`user-ol-o${index}-a${actionIndex}-cost`, current.cost ?? 0, 0, OPTION_LIBRARY_LIMITS.cost);
        const costField = labeled("消耗資源", cost);
        const grid = element("div", "user-content-action-grid option-library-option__action-grid");
        const actionDiceField = labeled("骰式（選填）", dice);
        attachNameTips(actionDiceField, dice, { kind: "dice", context: editorContext });
        const actionPreview = element("p", "user-content-note user-content-dice-preview");
        actionPreview.setAttribute("aria-live", "polite");
        actionDiceField.append(actionPreview);
        const updateActionPreview = () => {
          if (!globalScope.UserFormulaEditor.dicePreview(dice, actionPreview)) actionPreview.textContent = dicePreviewText(dice.value.trim(), editorContext());
        };
        dice.addEventListener("input", updateActionPreview);
        dice.addEventListener("formula-preview", updateActionPreview);
        updateActionPreview();
        grid.append(labeled("動作類型", mode), labeled("名稱", label, counter(label, () => OPTION_LIBRARY_LIMITS.name).output), actionDiceField, costField);
        const remove = element("button", "user-content-item__remove", "移除這個按鈕");
        remove.type = "button";
        const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
        const upgrades = createActionUpgradesEditor({ prefix: `user-ol-o${index}-a${actionIndex}-upgrade`, action: current,
          start: row.prereqLevel, levelLabel: () => ["class", "subclass"].includes(attachKind) ? "職業幾級起生效" : "角色幾級起生效", editorContext,
          usesPoints: () => Boolean((spendGap || (spendLabel() && spendIsPoints())) && Number(cost.value)), spendField: "消耗資源" });
        cost.addEventListener("input", upgrades.sync);
        const lockUpgradeCosts = () => upgrades.box.querySelectorAll('input[id$="-cost"]').forEach(input => { input.disabled = spendGap === "held"; });
        upgrades.box.addEventListener("click", lockUpgradeCosts);
        const item = { n: current.n, legend, mode, label, dice, cost, costLabel: costField.querySelector("label"), resolutionEditor, upgrades, lockUpgradeCosts,
          extras: extrasOf(action, ["n", "mode", "label", "dice", "cost", "resolution", "upgrades"]) };
        remove.addEventListener("click", () => {
          upgrades.detach();
          row.actionRows.splice(row.actionRows.indexOf(item), 1);
          fieldset.remove();
          syncActions();
          addActionButton.focus();
        });
        fieldset.append(legend, grid, resolutionEditor.element, upgrades.box, remove);
        actionList.appendChild(fieldset);
        row.actionRows.push(item);
        if (focus) row.onSpendChange();
        syncActions();
        if (focus) mode.focus();
      };
      addActionButton.addEventListener("click", () => { if (!actionsFullText()) addAction(null, true); });
      (value.actions || []).forEach(action => addAction(action));
      row.actionSeq = () => actionSeq;
      const removeOption = element("button", "user-content-delete option-library-option__delete", "刪除這個選項");
      removeOption.type = "button";
      removeOption.addEventListener("click", async () => {
        const name = row.name.value.trim() || "這個選項";
        const picked = existing && (session.libraryPicks[existing.id] || []).some(pickId => parseLibraryPickId(pickId)?.n === row.n);
        if (picked) {
          const decision = await globalScope.AppDialog.requestDecision({
            title: `刪除「${name}」？`, message: `目前角色已勾選「${name}」。刪除後，角色卡上會顯示為「找不到的選項」，取消勾選即可移除。`,
            actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
          });
          if (decision !== true) return;
        }
        optionRows.splice(optionRows.indexOf(row), 1);
        box.remove();
        syncOptions();
        addOption.focus();
      });
      body.append(nameFieldRow, textField, prereqBox, repeatBox, useFieldBox, row.hintEditor.box, row.grantEditor.box, row.spellEditor.box, row.stateGrantEditor.box,
        foldEditor(actionSection, () => row.actionRows.length ? row.actionRows.length + " 個" : ""), removeOption);
      box.append(summary, body);
      row.box = box;
      row.syncTitle = () => {
        titleName.textContent = row.name.value.trim() || "（還沒取名）";
        titleTags.replaceChildren(...(row.repeatable.input.checked ? [libraryTag("可重複", "plain")] : []));
        const parts = [];
        const prereqName = row.prereqOption.value ? optionRows.find(other => String(other.n) === row.prereqOption.value)?.name.value.trim() : "";
        const prereq = [row.prereqLevel.value ? `${row.prereqLevel.value} 級` : "", prereqName].filter(Boolean).join("、");
        if (prereq) parts.push(`先決：${prereq}`);
        if (Number(row.cost.value) && (spendGap === "held" || !row.cost.disabled)) parts.push(`使用：扣 ${row.cost.value}`);
        titleMeta.textContent = parts.join("・");
      };
      row.onContextChange = () => {
        updateDice();
        row.actionRows.forEach(({ upgrades }) => { upgrades.sync(); upgrades.refreshPreviews(); });
      };
      optionList.appendChild(box);
      optionRows.push(row);
      syncRepeat();
      updateDice();
      row.onSpendChange();
      syncOptions();
      if (focus) {
        box.open = true;
        row.name.focus();
      }
    }
    addOption.addEventListener("click", () => addOptionRow(null, true));

    // 初始值。
    fillTargets(attachKind, knownAttach ? draft.attach.id : "");
    previousTarget = fields.target.value;
    if (Array.isArray(draft.picks)) {
      const levels = [...new Set([...draft.picks.map(row => row.level), ...(draft.table || []).flatMap(column => column.values.map(entry => entry.level))])].sort((a, b) => a - b);
      levels.forEach(level => addTableRow(level, draft.picks.find(row => row.level === level)?.value ?? "", {}));
    } else {
      addTableRow(1, 1, {});
    }
    (draft.table || []).forEach(column => addTableColumn(column));
    (draft.options || []).forEach(option => addOptionRow(option));
    syncAttach();
    syncOptions();

    if (existing) {
      deleteButton = element("button", "user-content-delete", "刪除選項庫");
      deleteButton.type = "button";
      deleteButton.addEventListener("click", async () => {
        if (await confirmOptionLibraryDelete(existing, deleteButton)) dialogControls?.close("delete");
      });
      content.appendChild(deleteButton);
    }
    const workState = createWorkStateEditor(existing?.workState);
    content.insertBefore(workState.box, deleteButton || null);
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify([attachKind, tableRows.length, tableColumns.map(column => column.n), optionRows.map(row => [row.n, row.actionRows.map(item => item.n)]),
      Array.from(content.querySelectorAll(":is(input, select, textarea):not([data-formula-trial])"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照其他編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；出錯的選項框展開；摘要「有 N 個欄位需要修正」，可以點過去）。
    const describedBy = new WeakMap();
    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
      const option = input.closest(".option-library-option");
      if (option && !option.querySelector('[aria-invalid="true"]')) option.removeAttribute("data-invalid");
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
    const errorSummary = createFieldErrorSummary(content, summaryLine, { individual: true });
    function showErrors(errors) {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const optionBox = input.closest(".option-library-option");
        if (optionBox) {
          optionBox.open = true;
          optionBox.dataset.invalid = "true";
        }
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
      const flag = (message, input, silent = false, short = "") => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent, short });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("請填寫名稱。", fields.name, !fields.name.value.length, "名稱");
      else if (!cleanItemName(name)) flag(`名稱請填 1～${OPTION_LIBRARY_LIMITS.name} 字。`, fields.name, false, "名稱");
      else if (OFFICIAL_LIBRARY_NAMES.includes(name) || (session.state.optionLibraries || []).some(other => other.id !== libraryKey && other.name === name)) {
        flag(`已經有叫「${name}」的選項庫，請換一個名稱。`, fields.name, false, "名稱重複");
      }
      const shortName = stripControls(fields.shortName.value).trim();
      if (!shortName) flag("請填寫簡稱（1～2 字）。", fields.shortName, !fields.shortName.value.length, "簡稱");
      else if (RESERVED_LIBRARY_TAB_NAMES.includes(shortName) || (shortName !== existing?.shortName && classOptionTabNames().includes(shortName))
        || (session.state.optionLibraries || []).some(other => other.id !== libraryKey && other.shortName === shortName)) {
        flag(`簡稱「${shortName}」與現有頁籤重複，請換一個。`, fields.shortName, false, "簡稱和現有頁籤重複");
      }
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      const library = { ...extrasOf(existing, OPTION_LIBRARY_KEYS), id: libraryKey, name, nameEn: fields.nameEn.value, shortName };
      if (intro) library.intro = intro;
      const attach = { ...extrasOf(existing?.attach, ["kind", "id"]), kind: attachKind, id: fields.target.value };
      if (!attach.id) flag(`請選擇適用的${OPTION_LIBRARY_ATTACH_LABELS[attachKind]}。`, fields.target, false, "適用對象");
      // 編輯舊庫、這一版不認得的掛法：原樣保留（編輯視窗只能改其他欄位）。
      library.attach = existing && !knownAttach ? copyState(existing.attach) : attach;
      const context = editorContext();
      if (attachKind === "feat") {
        const count = Number(fixedPicks.value);
        if (!Number.isInteger(count) || count < 1 || count > OPTION_LIBRARY_LIMITS.picksMax) flag(`可選數量請填 1～${OPTION_LIBRARY_LIMITS.picksMax}。`, fixedPicks, false, "可選數量");
        library.picks = count;
      } else {
        const seen = new Set();
        const picks = [];
        tableRows.forEach(row => {
          const level = Number(row.level.value);
          if (seen.has(level)) flag("同一個等級寫了兩列，請合併成一列。", row.level, false, "等級重複");
          seen.add(level);
          const text = row.picks.value.trim();
          if (!text) return;
          const value = Number(text);
          if (!Number.isInteger(value) || value < 0 || value > OPTION_LIBRARY_LIMITS.picksMax) flag(`可選數量請填 0～${OPTION_LIBRARY_LIMITS.picksMax}。`, row.picks, false, "可選數量");
          else picks.push({ level, value });
        });
        if (!picks.length) flag("至少要有一列：從幾級開始可選數量。", tableRows[0]?.picks || addRowButton, false, "可選數量");
        library.picks = picks;
        const labels = new Set();
        const reservedNames = new Set([...Object.keys(context?.names || {}).filter(key => !tableColumns.some(column => column.label.value.trim() === key))]);
        const table = tableColumns.map(column => {
          const label = column.label.value.trim();
          const problem = tableLabelProblem(label) || (labels.has(label) || reservedNames.has(label) ? "欄名重複，請換一個。" : "");
          if (problem) flag(problem, column.label, !label, "欄位名稱");
          labels.add(label);
          const values = [];
          tableRows.forEach(row => {
            const input = row.cells.get(column.n);
            const raw = tableCellFromInput(input?.value || "");
            if (raw === "") return;
            if (raw === null || !parseTableCell(raw)) flag("請填 0～99 的數字、一顆骰（d8）或幾顆骰（2d6）。", input, false, "等級成長表的格子");
            else values.push({ level: Number(row.level.value), value: raw });
          });
          if (!values.length) flag("這一欄至少要填一格，或刪除這一欄。", column.label, false, "等級成長表的欄");
          const kind = values.length ? tableColumnKind(values.map(entry => parseTableCell(entry.value))) : null;
          if (values.length && !kind) flag("這一欄同時有數字和骰子，請統一格式。", column.label, false, "等級成長表的欄");
          return { ...column.extras, n: column.n, label, kind: kind || "number", values };
        });
        if (table.length) library.table = table;
        if (tableSeq > 0) library.tableSeq = tableSeq;
      }
      if (hasResource.input.checked) {
        const label = stripControls(fields.resourceLabel.value).trim();
        if (!label) flag("請填寫使用次數的名稱。", fields.resourceLabel, !fields.resourceLabel.value.length, "使用次數的名稱");
        const usesKind = usesChoices.find(item => item.input.checked)?.input.value || "fixed";
        let uses = { kind: "fixed", count: Number(fixedCount.value) };
        if (usesKind === "fixed" && (!Number.isInteger(uses.count) || uses.count < 1 || uses.count > RESOURCE_MAX_USES)) flag(`次數請填 1～${RESOURCE_MAX_USES}。`, fixedCount, false, "次數");
        if (isCombinedUses(usesKind)) uses = combined.read(usesKind, flag);
        if (usesKind === "formula") uses = usesFormula.read(flag);
        if (usesKind === "proficiency") uses = { kind: "proficiency" };
        if (usesKind === "ability") uses = { kind: "ability", ability: abilitySelect.value };
        if (usesKind === "table") {
          if (!columnSelect.value) flag("等級成長表沒有數字欄，請改用其他算法。", usesChoices[3].input, false, "次數");
          uses = { kind: "table", column: Number(columnSelect.value) };
        }
        const longNone = fields.longRest.value === "none";
        library.resource = { ...extrasOf(existing?.resource, ["uses", "recover", "label", "pool"]), uses,
          recover: { short: longNone ? 0 : fields.shortRest.value === "all" ? "all" : Number(fields.shortRest.value), ...(longNone ? { long: 0 } : {}) }, label,
          ...(pool.input.checked ? { pool: true } : {}) };
      }
      const spendKind = spendValue();
      const spendExtras = spendKind === spend0?.from ? extrasOf(existing.spend, ["from", "key", "n"]) : {};
      if (spendKind === "library") library.spend = { ...spendExtras, from: "library" };
      if (spendKind === "class" && classResourceSelect.value) library.spend = { ...spendExtras, from: "class", key: classResourceSelect.value };
      if (spendKind === "feature" && featureResourceSelect.value) library.spend = { ...spendExtras, from: "feature", n: Number(featureResourceSelect.value) };
      if (spendGap === "lost") flag("這項資源已不在，請改選。", spendKind === "class" ? classResourceSelect : featureResourceSelect, false, "使用時消耗的資源");
      if (alsoSpells.input.checked) library.panels = ["spells"];
      const total = textUsed();
      if (total > OPTION_LIBRARY_LIMITS.textTotal) {
        flag(`所有選項的說明合計超過 ${OPTION_LIBRARY_LIMITS.textTotal} 字，請刪減 ${total - OPTION_LIBRARY_LIMITS.textTotal} 字。`, optionRows[optionRows.length - 1]?.text || addOption, false, `說明合計超過 ${OPTION_LIBRARY_LIMITS.textTotal} 字`);
      }
      if (actionsUsed() > actionLimit()) flag(`這個選項庫的跑團快捷按鈕合計超過 ${OPTION_LIBRARY_LIMITS.libraryActions} 個，請刪除 ${actionsUsed() - actionLimit()} 個。`, addOption, false, "跑團快捷按鈕太多");
      if (spellRowsUsed() > spellRowLimit()) flag(`這個選項庫的法術合計超過 ${OPTION_LIBRARY_LIMITS.librarySpellRows} 列，請刪除 ${spellRowsUsed() - spellRowLimit()} 列。`, addOption, false, "獲得的法術太多");
      const optionNames = new Set();
      library.options = optionRows.map(row => {
        const optionName = stripControls(row.name.value).trim();
        if (!optionName) flag("請填寫選項名稱。", row.name, !row.name.value.length, "選項名稱");
        else if (optionNames.has(optionName)) flag("同一個選項庫內不能有相同名稱。", row.name, false, "選項名稱重複");
        optionNames.add(optionName);
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!text) flag("請填寫說明。", row.text, !row.text.value.length, "說明");
        else if (text.length > OPTION_LIBRARY_LIMITS.text) flag(`說明最多 ${OPTION_LIBRARY_LIMITS.text} 字。`, row.text, false, "說明太長");
        const option = { ...row.extras, n: row.n, name: optionName, text };
        const prereq = { ...extrasOf(row.original?.prereq, ["level", "option"]) };
        if (row.prereqLevel.value) prereq.level = Number(row.prereqLevel.value);
        if (row.prereqOption.value) {
          const target = Number(row.prereqOption.value);
          if (target === row.n) flag("不能把這個選項本身設為先決條件。", row.prereqOption, false, `選項「${optionName || "（還沒取名）"}」需要的選項是自己`);
          else if (!optionRows.some(other => other.n === target)) flag("需要的選項已被刪除，請重新選擇。", row.prereqOption, false, "需要的選項");
          prereq.option = target;
        }
        if (prereq.level || prereq.option) option.prereq = prereq;
        if (row.repeatable.input.checked) {
          option.repeatable = true;
          const noteLabel = stripControls(row.noteLabel.value).trim();
          if (noteLabel) option.repeatNote = { ...extrasOf(row.original?.repeatNote, ["label"]), label: noteLabel };
        }
        const cost = readCost(row.cost, flag);
        const diceText = stripControls(row.dice.value).trim();
        if (diceText) {
          const parsed = globalScope.UserFormulaEditor.diceCheck(row.dice) || parseDiceTemplate(diceText, context);
          if (!parsed.ok) flag(parsed.error, row.dice, false, "骰式");
        }
        const resolution = readResolutionField(row.useResolutionEditor, flag);
        if (cost || diceText || resolution.resolution?.length) {
          option.use = { ...extrasOf(row.original?.use, ["cost", "dice", "resolution"]), ...(cost ? { cost } : {}),
            ...(diceText ? { dice: diceText } : {}), ...resolution };
        }
        Object.assign(option, row.hintEditor.read(flag, stripControls));
        const grants = row.grantEditor.read(flag, row.original?.grants);
        if (Object.keys(grants).length) option.grants = grants;
        const stateGrants = row.stateGrantEditor.read(flag);
        if (stateGrants.length) option.stateGrants = stateGrants;
        if (!row.grantEditor.showGrantLine.checked) option.hideGrantLine = true;
        Object.assign(option, row.spellEditor.read(flag));
        const actions = row.actionRows.map(item => {
          const label = stripControls(item.label.value).trim();
          if (!label) flag("請填寫按鈕名稱。", item.label, !item.label.value.length, "按鈕名稱");
          const actionDice = stripControls(item.dice.value).trim();
          if (actionDice) {
            const parsed = globalScope.UserFormulaEditor.diceCheck(item.dice) || parseDiceTemplate(actionDice, context);
            if (!parsed.ok) flag(parsed.error, item.dice, false, "按鈕骰式");
          }
          const actionCost = readCost(item.cost, flag);
          return { ...item.extras, n: item.n, mode: item.mode.value, label, ...(actionDice ? { dice: actionDice } : {}),
            ...(actionCost ? { cost: actionCost } : {}), ...readResolutionField(item.resolutionEditor, flag), ...item.upgrades.read(flag, context) };
        });
        if (actions.length) option.actions = actions;
        if (row.actionSeq() > 0) option.actionSeq = row.actionSeq();
        return option;
      });
      library.optionSeq = Math.max(1, optionSeq);
      if (errors.length) return showErrors(errors);
      return normalizeOptionLibrary(formulas.save(library)) || fail("選項庫的資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (libraries = session.state.optionLibraries || []) => {
      if (!base) return null;
      const stored = libraries.find(item => item.id === base.id);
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
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個選項庫剛在其他分頁刪除了" : "這個選項庫剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存選項庫」時會再詢問你要放棄這裡的修改，還是${deleted ? "重新儲存" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(conflict) {
      const deleted = conflict === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個選項庫已在其他分頁刪除，要怎麼處理？" : "這個選項庫已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄這次修改：關掉這個視窗，不留下它。\n重新儲存：用這裡的內容重新儲存。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄這次修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋其他分頁的修改：保留這裡的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄這次修改", value: "discard" }, deleted ? { label: "重新儲存", intent: "primary", value: "keep" } : { label: "覆蓋其他分頁的修改", intent: "danger", value: "keep" }]
      });
    }
    // 關掉「可以重複選」而角色已經選了好幾次：先問。
    async function confirmRepeatOff(library) {
      if (!existing) return true;
      for (const option of library.options) {
        const before = existing.options.find(item => item.n === option.n);
        const times = (session.libraryPicks[existing.id] || []).filter(pickId => parseLibraryPickId(pickId)?.n === option.n).length;
        if (before?.repeatable && !option.repeatable && times > 1) {
          const decision = await globalScope.AppDialog.requestDecision({
            title: "改為不可重複選擇？",
            message: `目前角色已選擇「${option.name}」${times} 次。改為不可重複後，第 2 次起的選擇會標示為「不生效」，可以在角色卡上取消。`,
            actions: [{ label: "取消", value: false }, { label: "儲存", intent: "primary", value: true }]
          });
          if (decision !== true) return false;
        }
      }
      return true;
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
        title: existing ? "編輯選項庫" : "新增選項庫",
        headerNote: existing ? null : element("p", "dialog-header-note", "建立一組讓玩家勾選的選項。"),
        variant: "user-option-library-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存選項庫",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "尚未儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(optionLibraryWriteFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const library = readDraft();
          if (!library || !workState.apply(library)) return false;
          if (!(await confirmRepeatOff(library))) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.optionLibraries || []);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") afterLibraryChange();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitOptionLibrary(library, { expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(optionLibraryWriteFailureMessage(written));
          if (!existing) globalScope.AppDialog.notify(`已儲存「${library.name}」。符合適用條件的角色就能挑選其中的選項。`, { tone: "success" });
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      const removed = await commitOptionLibrary(existing, { remove: true });
      if (removed.ok) {
        // 刪除時照自訂子職、祈喚：清掉目前角色在這個庫的勾選（每一次的玩家選一起清）。
        (session.libraryPicks[existing.id] || []).forEach(pickId => { delete session.subclassPicks[pickId]; });
        delete session.libraryPicks[existing.id];
        afterLibraryChange();
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除選項庫「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(optionLibraryWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  return Object.freeze({ libraryPickCount, openOptionLibraryEditor });
};
