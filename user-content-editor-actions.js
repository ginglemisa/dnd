"use strict";

// 編輯資源、跑團按鈕與提示。
const createUserEditorActions = ({
  globalScope,
  kinds: {
    LIMITS, MAX_LEVEL, RESOURCE_MAX_USES, RESOURCE_SHORT_RECOVERY, combinedUsesKinds, isCombinedUses, ABILITIES,
    ACTION_MODES, SUBCLASS_LIMITS
  },
  common: { TEXT_CONTROL_CHARS_GLOBAL, cleanToggleStateLabel, HINT_PANELS, HINT_KEYS, tabletopHints, hintFields, extrasOf },
  grants: {
    BUILTIN_TOGGLE_STATES, STATE_GRANT_KEYS, WILD_SHAPE_STATE_GRANT_KEYS, STATE_GRANT_MAX, CUSTOM_WORK_STATE_MAX,
    CUSTOM_STATE_ENDS_ON
  },
  templates: {
    DICE_TEMPLATE_MAX_LENGTH, DICE_ABILITY_NAMES, DICE_MESSAGES, parseDiceTemplate, resolveDiceTemplate,
    describeSkippedDice, tableValueAt
  },
  effects: { getUserTextValues, nameWord, element },
  fields: {
    foldEditor,
    readResolutionField, counter, fieldMessages, attachFieldMessage, setFieldMessage, textInput, numberInput, labeled, attachNameTips, selectInput,
    createCombinedUsesEditor, choice, compactCheck, compactLine, stripText, dicePreviewText
  },
  grantEditor: { createGrantEditor }
}) => {

  const builtinStateChoices = (classId = "", restrict = false) => Object.entries(BUILTIN_TOGGLE_STATES)
    .filter(([, definition]) => !restrict || definition.classId === classId)
    .sort(([, first], [, second]) => Number(second.classId === classId) - Number(first.classId === classId))
    .map(([id, definition]) => [id, definition.label]);

  function createToggleStatePicker(id, value, getChoices, emptyLabel = "不限") {
    const select = selectInput(id, [], "");
    const message = attachFieldMessage(select);
    let selected = value || "";
    select.addEventListener("change", () => { selected = select.value; });
    function sync() {
      const groups = getChoices();
      select.replaceChildren(new Option(emptyLabel, ""));
      groups.forEach(([label, choices]) => {
        if (!choices.length) return;
        const group = document.createElement("optgroup");
        group.label = label;
        choices.forEach(([id, name]) => group.appendChild(new Option(name, id)));
        select.appendChild(group);
      });
      if (selected && !isValid()) select.appendChild(new Option("（找不到原狀態，請改選）", selected));
      select.value = selected;
    }
    function isValid() {
      return getChoices().some(([, choices]) => choices.some(([id]) => id === selected));
    }
    sync();
    return { select, sync, isValid, message };
  }

  const defaultStateChoices = () => [["內建狀態", builtinStateChoices()]];

  function resourceFormula(id, label, source, hint, limit = 999) {
    const input = textInput(id, source?.formula || "", 120, { truncate: false });
    input.spellcheck = false;
    input.placeholder = hint;
    const field = labeled(label, input);
    const editor = globalScope.UserFormulaEditor?.attach(input, { kind: "number", label, preview: true });
    return {
      field, input,
      read(flag) {
        const formula = input.value.trim();
        const error = formula ? editor?.validate() : "請填寫公式。";
        if (error) flag(error, input);
        else if (/^\d+$/u.test(formula) && Number(formula) > limit) flag("數值上限為 " + limit + "。", input);
        return { formula };
      }
    };
  }

  // 啟動、使用和恢復都指向同一組能力序號或主職資源 key。
  function useValue(use) {
    if (!use) return "";
    if (use.from === "feature") return "f:" + use.n;
    if (use.from === "class") return "c:" + use.key;
    return use.from;
  }

  function resourceUse(value) {
    if (value === "self") return { from: "self" };
    if (value.startsWith("f:")) return { from: "feature", n: Number(value.slice(2)) };
    return { from: "class", key: value.slice(2) };
  }

  function readPointCost(input, flag) {
    const amount = Number(input.value);
    if (!Number.isInteger(amount) || amount < 1 || amount > SUBCLASS_LIMITS.poolCost) {
      flag(`請填寫 1～${SUBCLASS_LIMITS.poolCost} 的整數。`, input);
    }
    return amount;
  }

  // 開啟狀態與使用按鈕共用同一組資源選項與等級檢查。
  function createFeatureUseEditor(getTargets, fieldId, existingUse, label,
    { onChange, missingMessage = "這項資源已不在，請改選。", allowSpellSlot = false, ward = false } = {}) {
    const targetsForUse = () => [...getTargets(), ...(allowSpellSlot ? [{ value: "spellSlot", text: "法術位" }] : [])];
    const initialUse = useValue(existingUse);
    const select = selectInput(fieldId("use"), [["", "不消耗"]], "");
    select.setAttribute("aria-label", label);
    const message = attachFieldMessage(select);
    const cost = numberInput(fieldId("cost"), existingUse?.cost ?? 1, 1, SUBCLASS_LIMITS.poolCost);
    cost.setAttribute("aria-label", "消耗點數");
    const unit = element("span", "user-content-choice-text");
    const box = element("div", "user-content-choice-row user-subclass-action-use");
    const minLevel = allowSpellSlot ? selectInput(fieldId("slot-min-level"), Array.from({ length: 9 }, (_, index) => {
      const level = String(index + 1);
      return [level, level + " 環"];
    }), String(existingUse?.minLevel || 1)) : null;
    const minLevelField = minLevel && labeled("最低法術位環階", minLevel);
    box.append(element("span", "user-content-choice-text", label), select, cost, unit);
    const variable = allowSpellSlot || ward ? choice("checkbox", {
      id: fieldId("choose-cost"), checked: Boolean(existingUse?.maxCost),
      text: ward ? "自選消耗點數，每點建立一顆護盾骰" : "使用時自選點數，骰式可填 {本次消耗}"
    }) : null;
    const max = ward ? 20 : 99;
    const cap = variable && resourceFormula(fieldId("max-cost"), "單次最多消耗（1～" + max + " 點）",
      existingUse?.maxCost, "例如 max(1,{魅力})", max);
    if (variable) {
      if (Number.isInteger(existingUse?.maxCost)) cap.input.value = String(existingUse.maxCost);
      box.append(variable.row, cap.field);
      variable.input.addEventListener("change", () => { sync(); onChange?.(); });
    }
    if (minLevelField) box.appendChild(minLevelField);
    box.append(message, fieldMessages.get(cost));
    let selected = initialUse;
    let points = false;
    select.addEventListener("change", () => { selected = select.value; sync(); onChange?.(); });
    function sync() {
      const targets = targetsForUse();
      select.replaceChildren(new Option("不消耗", ""), ...targets.map(target => new Option(target.text, target.value)));
      if (selected && !targets.some(target => target.value === selected)) select.appendChild(new Option("（這項資源已不在，請改選）", selected));
      select.value = selected;
      const target = targets.find(item => item.value === selected);
      points = Boolean(target?.points);
      cost.hidden = !points || variable?.input.checked === true;
      if (variable) {
        variable.row.hidden = !points;
        cap.field.hidden = !points || !variable.input.checked;
      }
      if (minLevelField) minLevelField.hidden = selected !== "spellSlot";
      unit.textContent = !selected ? "" : selected === "spellSlot" ? "1 個" : target?.points ? (cost.hidden ? "" : "點") : "1 次";
    }
    return {
      box, sync, usesPoints: () => points && !variable?.input.checked, variable: () => points && variable?.input.checked,
      read(flag, level, levelMessage, levelField = select) {
        if (!selected) return null;
        if (selected === "spellSlot") return { from: "spellSlot", minLevel: Number(minLevel.value) };
        const target = targetsForUse().find(item => item.value === selected);
        if (!target) flag(missingMessage, select);
        else if (target.level > level) flag(levelMessage(target.level), levelField);
        const use = resourceUse(selected);
        if (target?.points && variable?.input.checked) {
          const amount = cap.read(flag);
          if (/^\d+$/u.test(amount.formula)) {
            use.maxCost = Number(amount.formula);
            if (!use.maxCost) flag("請至少消耗 1 點。", cap.input);
          } else use.maxCost = amount;
        } else if (target?.points) {
          const amount = readPointCost(cost, flag);
          if (amount !== 1 || selected !== initialUse || existingUse?.cost !== undefined) use.cost = amount;
        }
        return { ...use, ...extrasOf(existingUse, ["from", "n", "key", "cost", ...(variable ? ["maxCost"] : []), ...(existingUse?.from === "spellSlot" ? ["minLevel"] : [])]) };
      }
    };
  }

  function createFeatureStateEditor({ prefix, definition, getTargets, getLevel, onStateChange, ownerLabel }) {
    const box = element("fieldset", "user-content-box user-content-compact user-subclass-state");
    box.appendChild(element("legend", "", `${ownerLabel === "種族" ? "種族特質" : ownerLabel}狀態（選填）`));
    const enabled = choice("checkbox", { id: prefix + "-enabled", checked: Boolean(definition), text: "在跑團模式中手動啟用或結束" });
    const limitNote = ["專長", "種族"].includes(ownerLabel) ? null : element("p", "user-content-note", `每個${ownerLabel}最多 ${CUSTOM_WORK_STATE_MAX} 個狀態。`);
    const fieldsBox = element("div", "user-content-list");
    const label = textInput(prefix + "-label", definition?.label || "", 6, { truncate: false });
    const preview = element("p", "user-content-note");
    const classState = ownerLabel === "職業" || ownerLabel === "子職";
    const resource = createFeatureUseEditor(getTargets, name => prefix + "-" + name, definition?.start?.use, "啟用時消耗",
      { ward: classState, onChange: () => refresh(), missingMessage: ownerLabel === "職業" ? "請重新選擇要消耗的資源，或改為不消耗。" : undefined });
    const die = classState && selectInput(prefix + "-shield", [4, 6, 8, 10, 12, 20].map(sides => [String(sides), "d" + sides]), String(definition?.shieldDie || 6));
    const dieField = die && labeled("護盾骰（長休結束）", die);
    const endsOn = Object.entries(CUSTOM_STATE_ENDS_ON).map(([key, text]) =>
      compactCheck(prefix + "-" + key, key, definition?.endsOn?.includes(key) === true, text));
    const endings = element("div", "user-content-ticks");
    endings.append(...endsOn.map(check => check.label));
    const endConditions = ownerLabel === "子職" ? compactLine("自動結束條件", endings).line : element("div", "user-content-field");
    if (ownerLabel !== "子職") {
      const title = element("span", "user-content-field__head", "自動結束條件");
      title.id = prefix + "-end-conditions";
      endConditions.setAttribute("role", "group");
      endConditions.setAttribute("aria-labelledby", title.id);
      endConditions.append(title, endings);
    }
    const keep = choice("checkbox", { id: prefix + "-keep", checked: definition?.keepOnLongRest === true, text: "長休後保留狀態" });
    const casting = choice("checkbox", { id: prefix + "-casting", checked: definition?.blocksCasting === true, text: "啟用時結束專注，生效期間無法施法" });
    const hp = definition?.temporaryHp;
    const hpOptions = [["", "不獲得"], ...(["專長", "種族"].includes(ownerLabel) ? [] : [["classLevel", "職業等級 × N"]]),
      ["level", "角色等級 × N"], ["fixed", "固定 N"], ...(classState ? [["formula", "公式"]] : [])];
    const hpFormula = classState && resourceFormula(prefix + "-hp-formula", "臨時 HP 公式", hp, "例如 〔護盾值〕");
    const hpChoice = selectInput(prefix + "-hp-kind", hpOptions, hp?.kind || "");
    const multiplier = numberInput(prefix + "-hp-multiplier", hp?.multiplier || 1, 1, 5);
    const fixed = numberInput(prefix + "-hp-value", hp?.value || 1, 1, 50);
    const multiplierField = labeled("乘以幾倍（1～5）", multiplier);
    const fixedField = labeled("臨時 HP（1～50）", fixed);
    const refresh = () => {
      fieldsBox.hidden = !enabled.input.checked;
      const value = cleanToggleStateLabel(label.value);
      preview.textContent = value ? "跑團顯示「" + value + "中」。" : "最多 6 字。";
      multiplierField.hidden = !["classLevel", "level"].includes(hpChoice.value);
      fixedField.hidden = hpChoice.value !== "fixed";
      if (classState) {
        hpFormula.field.hidden = hpChoice.value !== "formula";
        dieField.hidden = !resource.variable();
        keep.row.hidden = resource.variable();
      }
    };
    enabled.input.addEventListener("change", () => { refresh(); onStateChange(); });
    label.addEventListener("input", () => { refresh(); onStateChange(); });
    hpChoice.addEventListener("change", refresh);
    fieldsBox.append(labeled("狀態名稱", label), preview, resource.box, ...(classState ? [dieField] : []), endConditions,
      keep.row, element("p", "user-content-note", "請在能力說明填寫時限，跑團時自行計時。"),
      casting.row, labeled("啟用時獲得臨時 HP", hpChoice), multiplierField, fixedField, ...(classState ? [hpFormula.field] : []));
    box.append(enabled.row, ...(limitNote ? [limitNote] : []), fieldsBox);
    refresh();
    return {
      box: foldEditor(box, () => enabled.input.checked ? label.value.trim() || "已啟用" : "",
        "擁有這項能力的角色可以在跑團時啟動或結束狀態，也能設定消耗次數和自動結束條件。"),
      enabled: enabled.input, label, syncUse: () => { resource.sync(); refresh(); },
      setLimit(full) {
        enabled.input.disabled = full && !enabled.input.checked;
        if (limitNote) limitNote.hidden = !enabled.input.disabled;
      },
      read(flag = () => {}) {
        if (!enabled.input.checked) return null;
        const name = cleanToggleStateLabel(label.value);
        if (!name) flag(ownerLabel === "子職" ? "請填寫 1～6 字的狀態名稱。"
          : label.value.trim() ? "狀態名稱請填 1～6 字。" : "請填寫狀態名稱。", label);
        const result = { ...extrasOf(definition, ["label", "start", "endsOn", "blocksCasting", "temporaryHp", "keepOnLongRest", ...(classState ? ["shieldDie"] : [])]), label: name };
        if (resource.variable()) result.shieldDie = Number(die.value);
        else if (keep.input.checked) result.keepOnLongRest = true;
        const use = resource.read(flag, getLevel(), level => "這項資源要到 " + level + " 級才有，請改選。");
        if (use) result.start = { use };
        const selected = endsOn.filter(check => check.input.checked).map(check => check.input.value);
        if (selected.length) result.endsOn = selected;
        if (casting.input.checked) result.blocksCasting = true;
        if (hpChoice.value === "formula") result.temporaryHp = { kind: "formula", ...hpFormula.read(flag) };
        else if (hpChoice.value) {
          const isFixed = hpChoice.value === "fixed";
          const input = isFixed ? fixed : multiplier;
          const limit = isFixed ? 50 : 5;
          const amount = Number(input.value);
          if (!Number.isInteger(amount) || amount < 1 || amount > limit) flag("請填 1～" + limit + "。", input);
          result.temporaryHp = { kind: hpChoice.value, [isFixed ? "value" : "multiplier"]: amount };
        }
        return result;
      }
    };
  }

  // ── 能力的次數資源與跑團按鈕（4b，規劃 21.18）──
  const SHORT_RECOVERY_OPTIONS = Object.entries(RESOURCE_SHORT_RECOVERY);
  const shortValue = text => ["all", "formula"].includes(text) ? text : Number(text);
  const shortText = (value, unit) => value === "formula" ? "短休依公式恢復" : value === 1 ? "短休恢復 1 " + unit : RESOURCE_SHORT_RECOVERY[String(value)];
  // 恢復方式的摘要：「3～5 級短休不恢復；6 級起短休恢復 1 次。長休全部恢復。」（沒有分段時「短休不恢復，長休全部恢復。」）
  function recoverySummary(featureLevel, short, stages, unit, long) {
    const ending = long === "formula" ? "長休依公式恢復。" : "長休全部恢復。";
    if (!stages.length) return `${shortText(short, unit)}，${ending}`;
    const parts = [];
    let from = featureLevel;
    let current = short;
    stages.forEach(stage => {
      parts.push(`${from === stage.level - 1 ? `${from} 級` : `${from}～${stage.level - 1} 級`}${shortText(current, unit)}`);
      from = stage.level;
      current = stage.short;
    });
    parts.push(`${from} 級起${shortText(current, unit)}`);
    return `${parts.join("；")}。${ending}`;
  }

  function createFeatureResourceEditor({ resource, fieldId, nextIndex, getLevel, getClassLevel, editorTable, getTargets, onUseChange, mainClass = false }) {
    const box = element("fieldset", "user-content-box user-content-resource user-subclass-resource");
    box.appendChild(element("legend", "", "使用次數（選填）"));
    const enabled = mainClass ? null : choice("checkbox", { id: fieldId("enabled"), checked: Boolean(resource), text: "這項能力有使用次數" });
    const fieldsBox = element("div", "user-content-resource-fields");
    const usesKind = resource?.uses.kind || "fixed";
    const count = numberInput(fieldId("count"), resource?.uses.count ?? (mainClass ? "" : 1), 1, RESOURCE_MAX_USES);
    count.setAttribute("aria-label", "固定次數");
    const ability = selectInput(fieldId("ability"), ABILITIES, resource?.uses.ability || "wis");
    ability.setAttribute("aria-label", "等於哪一項屬性的調整值");
    const tableColumn = selectInput(fieldId("column"), [], "");
    tableColumn.setAttribute("aria-label", mainClass ? "等級成長表的數字欄" : "使用哪一欄的數值");
    attachFieldMessage(tableColumn);
    const usesRadio = (kind, text, extra) => choice("radio", { name: fieldId("uses"), id: fieldId("uses-" + kind),
      value: kind, checked: kind === usesKind, text, extra });
    const tableNote = element("span", "user-content-choice-text");
    const usesRows = mainClass ? [] : [
      usesRadio("fixed", "固定", [count, "次"]),
      usesRadio("proficiency", "依熟練加值決定"),
      usesRadio("ability", "等於", [ability, "調整值（至少 1）"]),
      usesRadio("table", "依等級成長表決定", [tableColumn, tableNote]),
      ...combinedUsesKinds.map(([kind, label]) => usesRadio(kind, label)), usesRadio("formula", "公式")
    ];
    const tableRadio = usesRows[3]?.input;
    const source = mainClass ? selectInput(fieldId("source"), [["fixed", "固定次數"], ["proficiency", "依熟練加值決定"],
      ["ability", "等於屬性調整值（至少 1）"], ["table", "依等級成長表決定"], ...combinedUsesKinds, ["formula", "公式"]], usesKind) : null;
    const maximum = resourceFormula(fieldId("max-formula"), "使用上限公式", resource?.uses, "例如 〔星力上限〕");
    const combined = createCombinedUsesEditor(fieldId("combined"), resource?.uses, editorTable);
    const kindValue = () => source?.value || usesRows.find(({ input }) => input.checked)?.input.value || "fixed";
    const isEnabled = () => enabled ? enabled.input.checked : kindValue() !== "fixed" || Boolean(count.value);
    const customCount = mainClass ? labeled("最多可用次數（選填）", count) : null;
    const customAbility = mainClass ? labeled("屬性調整值（至少 1）", ability) : null;
    const customColumn = mainClass ? labeled("等級成長表的數字欄", tableColumn) : null;
    const short = selectInput(fieldId("short"), [...SHORT_RECOVERY_OPTIONS, ["formula", "短休依公式恢復"]],
      resource?.recover.short?.formula ? "formula" : String(resource?.recover.short ?? 0));
    const long = selectInput(fieldId("long"), [["all", "長休全部恢復"], ["formula", "長休依公式恢復"]], resource?.recover.long ? "formula" : "all");
    long.setAttribute("aria-label", "長休恢復");
    const shortFormula = resourceFormula(fieldId("short-formula"), "短休恢復量公式", resource?.recover.short, "例如 {熟練}");
    const longFormula = resourceFormula(fieldId("long-formula"), "長休恢復量公式", resource?.recover.long, "例如 〔星力上限〕/2");
    short.setAttribute("aria-label", mainClass ? "短休恢復" : "短休");
    const recoveryRow = element("div", "user-content-choice-row");
    recoveryRow.append(short, long);
    const stageList = element("div", "user-subclass-stage-list");
    const addStage = element("button", "user-content-add", "＋ 設定升級後的恢復方式");
    addStage.type = "button";
    if (mainClass) addStage.id = fieldId("add-stage");
    const stageLimit = element("span", "user-content-note", `最多 ${SUBCLASS_LIMITS.recoverStages} 段`);
    const stageTools = element("div", "user-content-tools");
    stageTools.append(addStage, stageLimit);
    const summaryLine = element("p", "user-content-note user-subclass-recovery-summary");
    summaryLine.setAttribute("aria-live", "polite");
    const pool = choice("checkbox", { id: fieldId("pool"), checked: resource?.pool === true, text: "改用點數計算。跑團時顯示剩餘點數，可指定或自選消耗量。" });
    const restore = element("div", "user-content-list");
    const restoreFrom = selectInput(fieldId("restore-from"), [], "");
    attachFieldMessage(restoreFrom);
    const restoreCost = numberInput(fieldId("restore-cost"), resource?.restoreUse?.cost ?? 1, 1, SUBCLASS_LIMITS.poolCost);
    const costField = labeled("恢復 1 次消耗的點數", restoreCost);
    const singleUse = element("p", "user-content-note");
    restore.append(labeled("用其他資源恢復 1 次", restoreFrom), costField, singleUse);
    let restoreId = useValue(resource?.restoreUse);
    const restoreOptions = () => getTargets().filter(option => (option.value.startsWith("f:") || option.value.startsWith("c:"))
      && option.level <= (getLevel() || 1));
    function syncRestore() {
      const targets = restoreOptions();
      const target = targets.find(option => option.value === restoreId);
      restore.hidden = pool.input.checked || (!targets.length && !restoreId);
      restoreFrom.replaceChildren(new Option("不提供兌換", ""), ...targets.map(option => new Option(option.text, option.value)));
      if (restoreId && !target) restoreFrom.append(new Option("原本的資源無法使用，請改選", restoreId));
      restoreFrom.value = restoreId;
      costField.hidden = !target?.points;
      singleUse.hidden = !target || target.points;
      singleUse.textContent = singleUse.hidden ? "" : `消耗 1 次「${target.label}」，恢復這項能力 1 次。`;
    }
    restoreFrom.addEventListener("change", () => { restoreId = restoreFrom.value; syncRestore(); });
    const shownUnit = () => pool.input.checked ? "點" : "次";
    const share = mainClass ? choice("checkbox", { id: fieldId("share"), checked: resource?.shareWithSubclass === true,
      text: "允許子職和選項庫使用這個資源" }) : null;
    const label = textInput(fieldId("label"), resource?.label || "", LIMITS.name);
    const labelCounter = counter(label, () => LIMITS.name);
    const details = element("div", "user-content-resource-fields");
    details.append(recoveryRow, shortFormula.field, longFormula.field, stageList, stageTools, summaryLine, pool.row, restore,
      labeled("資源名稱（選填，預設是能力名稱）", label, labelCounter.output));
    let countUnit;
    if (mainClass) {
      const amount = element("div", "user-content-choice-row");
      countUnit = element("span", "user-content-choice-text");
      count.replaceWith(amount);
      amount.append(count, countUnit);
      fieldsBox.append(labeled("使用次數的計算方式", source), customCount, customAbility, customColumn, tableNote, combined.box, maximum.field, details);
      details.append(share.row, element("p", "user-content-note", "子職或選項庫仍須在各自的「使用」設定中選擇這個資源。"));
      box.appendChild(fieldsBox);
    } else {
      fieldsBox.append(...usesRows.map(item => item.row), combined.box, maximum.field, ...details.children);
      box.append(enabled.row, fieldsBox);
    }
    let stages = [];
    const stageLevelOptions = () => {
      const from = getLevel() || 1;
      return Array.from({ length: MAX_LEVEL - from }, (_, offset) => String(from + offset + 1));
    };
    function syncSummary() {
      const featureLevel = getLevel() || 1;
      const list = stages.map(stage => ({ level: Number(stage.level.value), short: shortValue(stage.short.value) }))
        .filter(stage => Number.isInteger(stage.level)).sort((a, b) => a.level - b.level);
      const unit = shownUnit();
      shortFormula.field.hidden = short.value !== "formula";
      longFormula.field.hidden = long.value !== "formula";
      summaryLine.textContent = recoverySummary(featureLevel, shortValue(short.value), list, unit, long.value);
      if (mainClass) {
        countUnit.textContent = unit;
        customCount.querySelector("label").textContent = "最多可用" + unit + "數（選填）";
        count.setAttribute("aria-label", "固定" + unit + "數");
        source.options[0].text = "固定" + unit + "數";
        [short, ...stages.map(stage => stage.short)].forEach(select => {
          select.options[1].text = shortText(1, unit);
        });
      }
    }
    function addStageRow(stage = null, focus = false) {
      const stageIndex = nextIndex();
      const options = stageLevelOptions();
      if (!options.length) return;
      const used = new Set(stages.map(item => item.level.value));
      const initialLevel = stage ? String(stage.level) : options.find(option => !used.has(option)) || options[0];
      const line = element("div", "user-content-choice-row user-subclass-stage");
      const levelSelect = selectInput(fieldId("stage-level", stageIndex), options.map(option => [option, option]), initialLevel);
      if (stage && !options.includes(initialLevel)) {
        levelSelect.appendChild(new Option(initialLevel, initialLevel));
        levelSelect.value = initialLevel;
      }
      levelSelect.setAttribute("aria-label", "從幾級起");
      const shortSelect = selectInput(fieldId("stage-short", stageIndex), SHORT_RECOVERY_OPTIONS,
        String(stage ? stage.short : (shortValue(short.value) === 0 ? 1 : "all")));
      shortSelect.setAttribute("aria-label", "短休恢復量");
      const shortMessage = attachFieldMessage(shortSelect);
      const removeStage = element("button", "user-content-item__remove", "移除");
      removeStage.type = "button";
      const entry = { level: levelSelect, short: shortSelect, line, original: stage };
      line.append(element("span", "user-content-choice-text", "從"), levelSelect, element("span", "user-content-choice-text", "級起"), shortSelect, removeStage);
      const message = attachFieldMessage(levelSelect);
      line.append(message, shortMessage);
      [levelSelect, shortSelect].forEach(select => select.addEventListener("change", syncSummary));
      removeStage.addEventListener("click", () => {
        stages = stages.filter(item => item !== entry);
        line.remove();
        syncControls();
        addStage.focus();
      });
      stageList.appendChild(line);
      stages.push(entry);
      syncControls();
      if (focus) levelSelect.focus();
    }
    addStage.addEventListener("click", () => addStageRow(null, true));
    (resource?.recover.byLevel || []).forEach(stage => addStageRow(stage));
    // 「等於等級表」的下拉：等級表的數字欄（欄名照編輯中的；存的是欄的 n）。
    function syncTableOptions() {
      combined.syncColumns();
      const previous = tableColumn.value || (resource?.uses.kind === "table" ? String(resource.uses.column) : "");
      const numberColumns = editorTable().filter(column => column.kind === "number");
      tableColumn.replaceChildren(...(numberColumns.length ? numberColumns.map(column => new Option(column.label, String(column.n)))
        : [new Option("等級成長表沒有數字欄", "")]));
      if (previous && !numberColumns.some(column => String(column.n) === previous)) {
        const stale = new Option("（這一欄已不在或不是數字）", previous);
        tableColumn.appendChild(stale);
      }
      tableColumn.value = previous && Array.from(tableColumn.options).some(option => option.value === previous) ? previous : tableColumn.options[0]?.value || "";
      const column = numberColumns.find(item => String(item.n) === tableColumn.value);
      const level = getClassLevel();
      const current = column && level ? tableValueAt(column, level) : null;
      tableNote.textContent = column ? (Number.isInteger(current) ? `（目前 ${current} ${shownUnit()}）` : "（那一級還沒有值時不出現）") : "";
      if (tableRadio) tableRadio.disabled = !numberColumns.length && !(resource?.uses.kind === "table");
    }
    function syncControls() {
      const on = isEnabled();
      const kind = kindValue();
      combined.sync(kind);
      maximum.field.hidden = kind !== "formula";
      fieldsBox.hidden = !mainClass && !on;
      if (mainClass) {
        details.hidden = !on;
        customCount.hidden = kind !== "fixed";
        customAbility.hidden = kind !== "ability";
        customColumn.hidden = kind !== "table";
        tableNote.hidden = kind !== "table";
      }
      count.disabled = kind !== "fixed";
      ability.disabled = kind !== "ability";
      tableColumn.disabled = kind !== "table";
      addStage.disabled = stages.length >= SUBCLASS_LIMITS.recoverStages || !stageLevelOptions().length;
      stageLimit.hidden = stages.length < SUBCLASS_LIMITS.recoverStages;
      syncSummary();
      onUseChange();
    }
    enabled?.input.addEventListener("change", syncControls);
    source?.addEventListener("change", syncControls);
    if (mainClass) count.addEventListener("input", syncControls);
    usesRows.forEach(({ input }) => input.addEventListener("change", syncControls));
    short.addEventListener("change", syncSummary);
    long.addEventListener("change", syncSummary);
    pool.input.addEventListener("change", () => {
      if (mainClass) {
        syncSummary();
        syncTableOptions();
      }
      onUseChange();
    });
    label.addEventListener("input", onUseChange);
    syncTableOptions();
    syncControls();
    return {
      box: foldEditor(box, () => !isEnabled() ? "" : kindValue() === "fixed"
        ? count.value + (pool.input.checked ? " 點" : " 次") : label.value.trim() || "依規則計算"),
      enabled: enabled?.input, isEnabled, syncRestore,
      columnReference: () => kindValue() === "abilityTable" ? combined.columnReference() : kindValue() === "table" ? Number(tableColumn.value) || null : null,
      isPool: () => isEnabled() && pool.input.checked,
      label: () => label.value.trim(),
      // 能力等級改了：分段的等級只能比能力等級高。
      onLevelChange() {
        const options = stageLevelOptions();
        stages.forEach(stage => {
          const previous = stage.level.value;
          stage.level.replaceChildren(...options.map(option => new Option(option, option)));
          if (options.includes(previous)) stage.level.value = previous;
          else {
            stage.level.appendChild(new Option(previous, previous));
            stage.level.value = previous;
          }
        });
        syncControls();
      },
      onTableChange: syncTableOptions,
      sync: syncControls,
      read(flag = () => {}) {
        if (!isEnabled()) return null;
        const kind = kindValue();
        const fixed = Number(count.value);
        if (kind === "fixed" && (!Number.isInteger(fixed) || fixed < 1 || fixed > RESOURCE_MAX_USES)) flag(`固定次數請填 1～${RESOURCE_MAX_USES}。`, count);
        if (kind === "table" && !editorTable().some(column => column.kind === "number" && String(column.n) === tableColumn.value)) {
          flag("請在等級成長表加一個數字欄，或改用其他次數。", tableColumn);
        }
        const featureLevel = getLevel() || 1;
        let restoreUse;
        if (!pool.input.checked && restoreId) {
          const target = restoreOptions().find(option => option.value === restoreId);
          if (!target) flag("請改選同級或更早取得的資源，或選擇「不提供兌換」。", restoreFrom);
          restoreUse = { ...extrasOf(resource?.restoreUse, ["from", "n", "key", "cost"]), ...resourceUse(restoreId) };
          if (target?.points) restoreUse.cost = readPointCost(restoreCost, flag);
        }
        const byLevel = [];
        let previous = shortValue(short.value);
        stages.map(stage => ({ stage, level: Number(stage.level.value), short: shortValue(stage.short.value) })).sort((a, b) => a.level - b.level)
          .forEach(({ stage, level, short: stageShort }) => {
            if (!Number.isInteger(level) || level <= featureLevel) flag(`要比這項能力的等級（${featureLevel}）高。`, stage.level);
            else if (byLevel.some(item => item.level === level)) flag(`${level} 級寫了兩次。`, stage.level);
            else if (stageShort === previous) flag("和前一段的恢復方式一樣，不用另外寫。", stage.short);
            byLevel.push({ ...extrasOf(stage.original, ["level", "short"]), level, short: stageShort });
            previous = stageShort;
          });
        const resourceName = label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
        if (!resourceName && label.value.length) flag("資源名稱不能只有空白；不填就用能力名稱。", label);
        return {
          uses: kind === "formula" ? { kind, ...maximum.read(flag) } : isCombinedUses(kind) ? combined.read(kind, flag) : kind === "fixed" ? { kind, count: fixed } : kind === "ability" ? { kind, ability: ability.value }
            : kind === "table" ? { kind, column: Number(tableColumn.value) } : { kind: "proficiency" },
          recover: { short: short.value === "formula" ? shortFormula.read(flag) : shortValue(short.value),
            ...(long.value === "formula" ? { long: longFormula.read(flag) } : {}), ...(byLevel.length ? { byLevel } : {}) },
          ...(restoreUse ? { restoreUse } : {}),
          ...(resourceName ? { label: resourceName } : {}),
          ...(pool.input.checked ? { pool: true } : {}),
          ...(share?.input.checked ? { shareWithSubclass: true } : {}),
          ...extrasOf(resource, ["uses", "recover", "label", "pool", "restoreUse", ...(share ? ["shareWithSubclass"] : [])])
        };
      }
    };
  }

  // 各類作品沿用原按鈕的序號。段落的畫面序號只用於欄位 ID，存檔時依生效等級排列。
  function createActionUpgradesEditor({ prefix, action, start, levelLabel = () => "職業幾級起生效", editorContext = () => null,
    grantKeys, usesPoints, spendField = "使用時消耗" }) {
    const box = element("div", "user-content-list");
    const note = element("p", "user-content-note", "達到指定等級後，原按鈕會自動更新。只填要改的欄位，留空就沿用上一段的設定。已設定結算步驟時，會優先依步驟結算。");
    const tools = element("div", "user-content-tools");
    const add = element("button", "tabletop-compact-button", "＋ 設定升級後的變化");
    add.type = "button";
    add.id = prefix + "-add";
    const limit = element("span", "user-content-note");
    tools.append(add, limit);
    box.append(note, tools);
    const rows = [];
    let sequence = 0;
    const firstLevel = () => Math.max(1, Math.trunc(Number(start.value))) + 1;

    function sync() {
      note.hidden = !rows.length;
      add.disabled = rows.length >= MAX_LEVEL - firstLevel() + 1;
      limit.hidden = !add.disabled;
      limit.textContent = firstLevel() > MAX_LEVEL ? "已達最高等級。" : "可強化的等級都已設定。";
      rows.forEach((row, index) => {
        row.legend.textContent = "等級強化 " + (index + 1);
        row.level.min = String(firstLevel());
        row.levelLabel.textContent = levelLabel();
        // 改掉原本的點數池時保留已填的值，讓作者可以改回點數池或明確清空。
        if (row.cost) row.costField.hidden = !usesPoints() && !row.cost.value;
      });
    }
    function addRow(value = {}, focus = false) {
      const id = prefix + "-" + ++sequence + "-";
      const group = element("fieldset", "user-content-box");
      const legend = element("legend");
      const grid = element("div", "user-content-action-grid");
      const used = rows.map(row => Number(row.level.value));
      let next = Math.max(firstLevel(), ...used.map(level => level + 1));
      if (next > MAX_LEVEL) {
        next = firstLevel();
        while (used.includes(next)) next += 1;
      }
      const level = numberInput(id + "level", value.level ?? next, firstLevel(), MAX_LEVEL);
      const levelField = labeled(levelLabel(), level);
      const label = textInput(id + "label", value.label, LIMITS.name);
      const labelField = labeled("按鈕名稱", label, counter(label, () => LIMITS.name).output);
      if (grantKeys) attachNameTips(labelField, label, { kind: "label", grantKeys });
      grid.append(levelField, labelField);
      const cost = usesPoints && numberInput(id + "cost", value.cost ?? "", 1, SUBCLASS_LIMITS.poolCost);
      if (cost) {
        cost.addEventListener("change", sync);
        grid.appendChild(labeled("每次消耗點數（留空沿用）", cost));
      }
      const text = textInput(id + "text", value.text, LIMITS.effectText, { multiline: true });
      const textField = labeled("使用說明", text, counter(text, () => LIMITS.effectText).output);
      attachNameTips(textField, text, { context: editorContext, grantKeys });
      const append = choice("checkbox", { id: id + "append", text: "保留原說明並追加文字（取消勾選會取代原說明）", checked: value.append === true });
      const dice = textInput(id + "dice", value.dice, DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      dice.spellcheck = false;
      dice.placeholder = "例如 2d6";
      const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const diceField = labeled("骰式", dice, diceCounter.output);
      attachNameTips(diceField, dice, { kind: "dice", context: editorContext });
      const preview = element("p", "user-content-note user-content-dice-preview");
      preview.setAttribute("aria-live", "polite");
      const refreshPreview = () => {
        diceCounter.update();
        if (!globalScope.UserFormulaEditor.dicePreview(dice, preview)) preview.textContent = dice.value.trim() ? dicePreviewText(dice.value.trim(), editorContext()) : "";
      };
      dice.addEventListener("input", refreshPreview);
      dice.addEventListener("formula-preview", refreshPreview);
      refreshPreview();
      diceField.appendChild(preview);
      const remove = element("button", "user-content-item__remove", "移除這段強化");
      remove.type = "button";
      remove.id = id + "remove";
      const row = { level, levelLabel: levelField.querySelector("label"), legend, label, text, append: append.input, dice, cost,
        costField: cost?.parentElement, refreshPreview, extras: extrasOf(value, ["level", "label", "text", "append", "dice", "cost"]) };
      rows.push(row);
      remove.addEventListener("click", () => {
        rows.splice(rows.indexOf(row), 1);
        group.remove();
        sync();
        add.focus();
      });
      group.append(legend, grid, textField, append.row, diceField, remove);
      tools.before(group);
      sync();
      if (focus) level.focus();
    }
    add.addEventListener("click", () => addRow({}, true));
    start.addEventListener("input", sync);
    (action.upgrades || []).forEach(value => addRow(value));
    sync();
    return {
      box, sync, refreshPreviews: () => rows.forEach(row => row.refreshPreview()),
      detach: () => start.removeEventListener("input", sync),
      read(flag, context = editorContext()) {
        if (!rows.length) return {};
        const seen = new Set();
        const upgrades = rows.map(row => {
          const level = Number(row.level.value);
          if (!Number.isInteger(level) || level < firstLevel() || level > MAX_LEVEL) {
            flag(firstLevel() > MAX_LEVEL ? "按鈕已達最高等級，請移除強化。" : `強化等級請填 ${firstLevel()}～${MAX_LEVEL} 的整數。`, row.level);
          } else if (seen.has(level)) flag("同一等級只能設定一段強化。", row.level);
          seen.add(level);
          const label = stripText(row.label.value).trim();
          const text = stripText(row.text.value).trim();
          const dice = stripText(row.dice.value).trim();
          const cost = row.cost && (row.cost.value || row.cost.validity.badInput) ? readPointCost(row.cost, flag) : undefined;
          if (row.append.checked && !text) flag("請填寫要追加的說明，或取消勾選。", row.text);
          else if (!label && !text && !dice && cost === undefined) flag("請至少填一項要改的內容，或移除這段強化。", row.label);
          if (cost !== undefined && !usesPoints()) flag(`請在「${spendField}」選擇扣點，或清空「每次消耗點數」。`, row.cost);
          if (dice) {
            const parsed = globalScope.UserFormulaEditor.diceCheck(row.dice) || parseDiceTemplate(dice, context);
            if (!parsed.ok) flag(parsed.error, row.dice);
          }
          return { level, ...(label ? { label } : {}), ...(text ? { text } : {}), ...(row.append.checked ? { append: true } : {}),
            ...(dice ? { dice } : {}), ...(cost ? { cost } : {}), ...row.extras };
        });
        return { upgrades: upgrades.sort((a, b) => a.level - b.level) };
      }
    };
  }

  function createFeatureActionsEditor({ row, value, fieldId, nextIndex, getTargets, stateChoices, editorContext,
    mainClass = false, onActionsChange = () => {}, modeOptions }) {
    let actionSeq = Math.max(value.actionSeq || 0, ...(value.actions || []).map(action => action.n));
    row.actionRows = [];
    const section = element("section", "user-content-section user-subclass-actions");
    section.append(element("h3", "user-content-section__title", "跑團快捷按鈕（選填）"),
      element("p", "user-content-note", `每項能力最多 ${SUBCLASS_LIMITS.actionsPerFeature} 個按鈕，會出現在跑團「行動」頁對應的分頁。`
        + (mainClass ? "有設定消耗時，確認後會扣除；有填骰式時才會擲骰。"
          : "填寫骰式後，跑團說明會多一個擲骰按鈕；設定扣資源時，按鈕會改成「使用能力」，按下後先扣資源再擲骰。")));
    const list = element("div", "user-content-list");
    const addAction = element("button", "user-content-add", "＋ 新增快捷按鈕");
    addAction.type = "button";
    if (mainClass) addAction.id = fieldId("add");
    const actionLimitNote = element("span", "user-content-note");
    const actionTools = element("div", "user-content-tools");
    actionTools.append(addAction, actionLimitNote);
    section.append(list, actionTools);

    function syncLimits(workFull = false) {
      row.actionRows.forEach((action, position) => { action.legend.textContent = "跑團快捷按鈕 " + (position + 1); });
      const full = row.actionRows.length >= SUBCLASS_LIMITS.actionsPerFeature;
      const sequenceFull = actionSeq >= SUBCLASS_LIMITS.actionSeq;
      addAction.disabled = full || sequenceFull || workFull;
      actionLimitNote.hidden = !addAction.disabled;
      actionLimitNote.textContent = full ? "最多 " + SUBCLASS_LIMITS.actionsPerFeature + " 個按鈕"
        : sequenceFull ? "這項能力的按鈕已達序號上限。" : "一個子職最多 " + SUBCLASS_LIMITS.actionsPerSubclass + " 個跑團快捷按鈕";
    }
    function actionListChanged() {
      syncLimits();
      onActionsChange();
    }

    function addActionRow(action = null, focus = false) {
      if (!action && addAction.disabled) return;
      const featureLevel = Number(row.level.value) || 1;
      const current = action || { n: ++actionSeq, mode: "action", label: row.name.value.trim().slice(0, LIMITS.name), level: featureLevel };
      const index = mainClass ? current.n : nextIndex();
      const fieldset = element("fieldset", "user-content-item user-content-item--action");
      const legend = element("legend", "user-content-item__legend");
      const mode = selectInput(fieldId("mode", index), Object.entries(ACTION_MODES), current.mode);
      const label = textInput(fieldId("label", index), current.label, LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      const level = numberInput(fieldId("level", index), current.level, 1, MAX_LEVEL);
      const condition = modeOptions?.createModeConditionEditor({ ...modeOptions, id: fieldId("condition", index),
        value: current.modeCondition, getLevel: () => Number(level.value) });
      if (condition) level.addEventListener("input", condition.sync);
      const grid = element("div", "user-content-action-grid");
      const levelField = labeled("顯示所需職業等級", level);
      const levelNote = mainClass ? element("p", "user-content-note", "出現等級不能早於這項能力的取得等級。") : null;
      if (levelNote) levelField.append(levelNote);
      label.required = true;
      grid.append(labeled("動作類型", mode), labeled("按鈕名稱（必填）", label, labelCounter.output), levelField);
      const resource = createFeatureUseEditor(getTargets, name => fieldId(name, index), current.use, "使用時消耗", {
        allowSpellSlot: true, onChange: () => syncUse(),
        missingMessage: mainClass ? "請重新選擇要消耗的資源，或改為不消耗。" : undefined
      });
      const statePicker = createToggleStatePicker(fieldId("while", index), current.while, stateChoices);
      const upgrades = createActionUpgradesEditor({ prefix: fieldId("upgrade", index), action: current, start: level, editorContext,
        usesPoints: resource.usesPoints });
      const syncUse = () => {
        resource.sync();
        for (const target of [diceField, upgrades.box, resolutionEditor.element]) {
          target.dataset.formulaSpend = String(Boolean(resource.variable()));
        }
        diceCounter.update();
        upgrades.sync();
        updateDicePreview();
      };
      // 骰式：照自訂專長（不截斷、即時預覽、(i)），另外認得這個子職的名稱（編輯中的等級表與職業）。
      const dice = textInput(fieldId("dice", index), current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      dice.spellcheck = false;
      dice.placeholder = "例如 1d8+{感知}";
      const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const dicePreview = element("p", "user-content-note user-content-dice-preview");
      dicePreview.id = fieldId("dice-preview", index);
      dicePreview.setAttribute("aria-live", "polite");
      const fieldDescription = dice.getAttribute("aria-describedby");
      const previewDescription = `${dicePreview.id} ${fieldDescription}`;
      dice.setAttribute("aria-describedby", previewDescription);
      const diceReminder = element("p", "user-content-note", "屬性調整值可能是 0 或負數，那時這組骰子不會擲。");
      const syncDiceNotice = invalid => {
        if (!mainClass) return;
        dicePreview.hidden = invalid && dice.hasAttribute("aria-invalid");
        dice.setAttribute("aria-describedby", dicePreview.hidden ? fieldDescription : previewDescription);
      };
      function updateDicePreview() {
        upgrades.refreshPreviews();
        if (globalScope.UserFormulaEditor.dicePreview(dice, dicePreview, diceReminder)) {
          syncDiceNotice(Boolean(globalScope.UserFormulaEditor.diceCheck(dice)?.error));
          return;
        }
        const template = dice.value.trim();
        const context = editorContext();
        const parsed = template ? parseDiceTemplate(template, context) : null;
        syncDiceNotice(Boolean(parsed && !parsed.ok));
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
        const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(context));
        const skipped = describeSkippedDice(resolved.skipped);
        dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
          : resolved.reason === "missing" ? `目前會擲：角色卡沒有${nameWord(resolved.name, context)}，按下時不擲骰。`
            : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
      }
      dice.addEventListener("input", updateDicePreview);
      dice.addEventListener("formula-preview", updateDicePreview);
      const diceField = labeled("骰式（選填）", dice, diceCounter.output);
      attachNameTips(diceField, dice, { kind: "dice", context: editorContext });
      diceField.append(dicePreview, diceReminder);
      const remove = element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
      const entry = { n: current.n, fieldset, legend, mode, label, level, levelNote, resource, statePicker, dice, syncUse, updateDicePreview, syncDiceNotice,
        resolutionEditor, condition, upgrades, extras: extrasOf(action, ["n", "mode", "label", "level", "dice", "use", "while", "resolution", "modeCondition", "upgrades"]) };
      remove.addEventListener("click", () => {
        row.actionRows = row.actionRows.filter(item => item !== entry);
        fieldset.remove();
        actionListChanged();
        modeOptions?.onModeChange();
        addAction.focus();
      });
      fieldset.append(legend, grid, resource.box, labeled("只在指定狀態下顯示", statePicker.select), diceField, resolutionEditor.element, upgrades.box, remove);
      if (condition) grid.after(condition.box);
      list.appendChild(fieldset);
      row.actionRows.push(entry);
      syncUse();
      actionListChanged();
      if (focus) {
        condition?.sync();
        mode.focus();
      }
    }
    addAction.addEventListener("click", () => addActionRow(null, true));
    (value.actions || []).forEach(action => addActionRow(action));
    syncLimits();
    return {
      box: foldEditor(section, () => row.actionRows.length ? row.actionRows.length + " 個" : ""), syncLimits,
      syncModes: () => row.actionRows.forEach(entry => entry.condition?.sync()),
      modeReferences: () => row.actionRows.map(entry => entry.condition?.selected()).filter(Boolean),
      syncUse: () => row.actionRows.forEach(entry => entry.syncUse()),
      syncStates: () => row.actionRows.forEach(entry => entry.statePicker.sync()),
      nextSeq: () => actionSeq,
      read(flag = () => {}, context = editorContext()) {
        const featureLevel = Number(row.level.value) || 1;
        return row.actionRows.map(entry => {
          const label = entry.label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!label) flag("按鈕名稱不能只有空白。", entry.label, !entry.label.value.length);
          const level = Number(entry.level.value);
          const invalidLevel = !Number.isInteger(level) || level < featureLevel || level > MAX_LEVEL;
          if (invalidLevel) {
            flag(mainClass ? "出現等級不能早於這項能力的取得等級，且須為 1～20 的整數。"
              : "請填 " + featureLevel + "～" + MAX_LEVEL + " 級（不能比這項能力早出現）。", entry.level);
          }
          if (entry.levelNote) entry.levelNote.hidden = invalidLevel && entry.level.hasAttribute("aria-invalid");
          const diceText = entry.dice.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          const parsed = diceText ? globalScope.UserFormulaEditor.diceCheck(entry.dice) || parseDiceTemplate(diceText, context) : null;
          if (parsed && !parsed.ok) flag(parsed.error, entry.dice);
          entry.syncDiceNotice(Boolean(parsed && !parsed.ok));
          const use = entry.resource.read(flag, level, min => "這項資源要到 " + min + " 級才有，按鈕要從 " + min + " 級起出現。", entry.level);
          const whileState = entry.statePicker.select.value;
          if (whileState && !entry.statePicker.isValid()) flag("請重新選擇狀態，或改為不限。", entry.statePicker.select);
          return { n: entry.n, mode: entry.mode.value, label, level, ...(diceText ? { dice: diceText } : {}),
            ...entry.condition?.read(flag), ...(use ? { use } : {}), ...(whileState ? { while: whileState } : {}),
            ...readResolutionField(entry.resolutionEditor, flag), ...entry.upgrades.read(flag, context), ...entry.extras };
        });
      }
    };
  }

  function createStateGrantEditor({ prefix, nextIndex, value = [], stateChoices = defaultStateChoices }) {
    const box = element("fieldset", "user-content-box user-content-compact user-content-state-grants");
    const list = element("div", "user-content-grant-list");
    const add = element("button", "user-content-add", "＋ 新增一組效果");
    add.type = "button";
    const limit = element("p", "user-content-note", "已達 2 組上限。刪除一組後即可新增。");
    const note = element("p", "user-content-note", "只有在指定狀態生效時才套用效果。例如，狂暴期間獲得額外的傷害抗性。");
    let rows = [];
    function updateLimit() {
      add.disabled = rows.length >= STATE_GRANT_MAX;
      limit.hidden = rows.length < STATE_GRANT_MAX;
    }
    function addRow(entry = {}, focus = false) {
      const rowPrefix = prefix + "-state-grant-" + nextIndex();
      const group = element("div", "user-content-item");
      const picker = createToggleStatePicker(rowPrefix + "-state", entry.state, stateChoices, "請選擇");
      const remove = element("button", "user-content-item__remove", "刪除這組效果");
      remove.type = "button";
      const editor = createGrantEditor({ prefix: rowPrefix, nextIndex, grants0: entry.grants || {}, fixedOnly: true, strictFixedChoices: true, stateGrants: true,
        legend: "狀態生效時套用的效果", allowGrant: key => STATE_GRANT_KEYS.has(key) || (picker.select.value === "druid-wild-shape" && WILD_SHAPE_STATE_GRANT_KEYS.has(key)) });
      const row = { picker, editor, group };
      picker.select.addEventListener("change", editor.syncAllowed);
      remove.addEventListener("click", () => {
        rows = rows.filter(item => item !== row);
        group.remove();
        updateLimit();
        add.focus();
      });
      group.append(labeled("狀態", picker.select), editor.box, remove);
      list.appendChild(group);
      rows.push(row);
      updateLimit();
      if (focus) picker.select.focus();
    }
    add.addEventListener("click", () => addRow({}, true));
    value.forEach(entry => addRow(entry));
    updateLimit();
    box.append(element("legend", "", "特定狀態下的效果（選填）"), note, list, add, limit);
    return {
      box: foldEditor(box, () => rows.length ? rows.length + " 組" : ""),
      sync() {
        rows.forEach(({ picker, editor }) => { picker.sync(); editor.syncAllowed(); });
      },
      read(flag = () => {}) {
        if (rows.length > STATE_GRANT_MAX) flag(limit.textContent, rows[STATE_GRANT_MAX].picker.select);
        return rows.map(({ picker, editor }) => {
          const state = picker.select.value;
          if (!picker.isValid()) flag("請選擇狀態。", picker.select);
          if (!editor.keys().length) flag("請至少設定一項效果，或刪除這組效果。", picker.select);
          return { state, grants: editor.read(flag) };
        });
      }
    };
  }

  // 摘要也供狀態與按鈕使用。提示可各自覆寫文字，不改動共用摘要。
  function createHintEditor({ prefix, nextIndex, value = {}, tipsGrantKeys = () => [], tipsContext = () => null, titleName = "此項目的名稱",
    stateChoices = defaultStateChoices, modeOptions, getLevel }) {
    const index = nextIndex();
    const box = element("fieldset", "user-content-box user-content-compact user-content-hint");
    box.appendChild(element("legend", "", "跑團提醒（選填）"));
    const summary = textInput(`${prefix}-summary-${index}`, value.summary || "", SUBCLASS_LIMITS.summary);
    const summaryCounter = counter(summary, () => SUBCLASS_LIMITS.summary);
    const summaryField = labeled("預設提示文字", summary, summaryCounter.output);
    attachNameTips(summaryField, summary, { kind: "text", grantKeys: tipsGrantKeys, context: tipsContext });
    summaryField.appendChild(element("p", "user-content-note", "留空時顯示完整說明。"));
    const list = element("div", "user-content-list");
    const add = element("button", "user-content-add", "＋ 新增提醒");
    add.type = "button";
    const note = element("p", "user-content-note");
    box.append(summaryField, list, note);
    const rows = [];
    let sequence = 0;

    function refresh() {
      const multiple = rows.length > 1;
      rows.forEach((row, i) => {
        row.title.textContent = "提示 " + (i + 1);
        row.wrap.setAttribute("aria-label", row.title.textContent);
        row.remove.setAttribute("aria-label", "移除提示 " + (i + 1));
        const first = row.panels[0].input;
        if (first.hasAttribute("aria-invalid") && (row.panels.some(check => check.input.checked) || (!multiple && !row.enabled()))) {
          first.removeAttribute("aria-invalid");
          setFieldMessage(first, "");
        }
        if (multiple || row.enabled()) {
          if (!row.head.parentNode) {
            row.wrap.prepend(row.head);
            row.wrap.appendChild(row.fields);
          }
        } else {
          row.head.remove();
          row.fields.remove();
        }
        row.groupLine.hidden = !row.panels.some(({ input }) => input.checked && ["overview", "skills"].includes(input.value));
      });
      const empty = !multiple && !rows[0].enabled();
      note.textContent = (empty ? "先勾選頁面，再設定文字和條件。" : "") + `標題使用${titleName}。`;
      if (empty) add.remove();
      else if (!add.parentNode) list.after(add);
      add.disabled = rows.length >= SUBCLASS_LIMITS.hints;
      add.textContent = add.disabled ? `最多 ${SUBCLASS_LIMITS.hints} 筆提示` : "＋ 新增提醒";
    }

    function addRow(hint = {}) {
      sequence += 1;
      const key = sequence === 1 ? index : index + "-" + sequence;
      const wrap = element("div", "user-content-hint-row");
      const head = element("div", "user-content-field__head");
      const title = element("span");
      wrap.setAttribute("role", "group");
      const remove = element("button", "user-content-item__remove", "移除");
      remove.type = "button";
      head.append(title, remove);
      const panels = Object.entries(HINT_PANELS).map(([panel, name]) =>
        compactCheck(`${prefix}-panel-${key}-${panel}`, panel, Boolean(hint.panels?.includes(panel)), name));
      const panelWrap = element("div", "user-content-ticks");
      panelWrap.append(...panels.map(check => check.label));
      const panelLine = compactLine("顯示頁面", panelWrap);
      panelLine.line.classList.add("user-content-line--inline");
      panelLine.line.appendChild(attachFieldMessage(panels[0].input));
      const fields = element("div", "user-content-hint-fields");
      const text = textInput(prefix + "-text-" + key, hint.text, SUBCLASS_LIMITS.summary, { multiline: true });
      text.rows = 2;
      text.placeholder = "留空時使用預設提示文字，未設定時顯示完整說明";
      const textField = labeled("提示文字", text, counter(text, () => SUBCLASS_LIMITS.summary).output);
      attachNameTips(textField, text, { grantKeys: tipsGrantKeys, context: tipsContext });
      const group = selectInput(prefix + "-group-" + key, [["ability", "能力提醒"], ["defense", "防禦"]], hint.group || "ability");
      group.classList.add("user-content-hint-group");
      group.setAttribute("aria-label", "跑團提醒的分組");
      const groupLine = compactLine("顯示位置", group, element("span", "user-content-note", "只影響總覽與技能頁")).line;
      const picker = createToggleStatePicker(prefix + "-while-" + key, hint.while || hint.unless, stateChoices);
      picker.select.setAttribute("aria-label", "跑團狀態");
      const when = selectInput(prefix + "-when-" + key, [["while", "狀態生效時顯示"], ["unless", "狀態未生效時顯示"]], hint.unless ? "unless" : "while");
      when.setAttribute("aria-label", "顯示條件");
      const stateLine = compactLine("跑團狀態", picker.select, when);
      stateLine.line.appendChild(picker.message);
      const syncState = () => {
        stateLine.line.hidden = picker.select.options.length <= 1;
        when.hidden = !picker.select.value;
      };
      const condition = modeOptions?.createModeConditionEditor({ ...modeOptions, getLevel,
        id: prefix + "-condition-" + key, value: hint.modeCondition, hintState: () => picker.select.value });
      picker.select.addEventListener("change", () => { syncState(); condition?.sync(); });
      syncState();
      fields.append(textField, groupLine);
      if (condition) fields.appendChild(condition.box);
      fields.appendChild(stateLine.line);
      wrap.appendChild(panelLine.line);
      list.appendChild(wrap);
      const row = { wrap, head, title, remove, panels, groupLine, fields, condition,
        enabled: () => Boolean(text.value || picker.select.value || condition?.selected() || panels.some(check => check.input.checked)),
        syncState() { picker.sync(); syncState(); },
        read(flag, stripControls) {
          const checked = panels.filter(check => check.input.checked).map(check => check.input.value);
          if (!checked.length) {
            if (rows.length > 1 || row.enabled()) {
              flag("請勾選至少一頁，或移除這筆提示。", panels[0].input);
            }
            return [];
          }
          const content = stripControls(text.value).trim();
          if (text.value && !content) flag("提示不能只有空白，留空可使用預設提示文字。", text);
          const state = picker.select.value;
          if (state && !picker.isValid()) flag("請重新選擇狀態，或改為不限。", picker.select);
          return [{ ...extrasOf(hint, HINT_KEYS), panels: checked, ...(content ? { text: content } : {}),
            ...(group.value === "defense" ? { group: "defense" } : {}), ...condition?.read(flag),
            ...(state ? { [when.value]: state } : {}) }];
        }
      };
      rows.push(row);
      panels.forEach(check => check.input.addEventListener("change", refresh));
      remove.addEventListener("click", () => {
        const i = rows.indexOf(row);
        rows.splice(i, 1);
        wrap.remove();
        if (!rows.length) addRow();
        refresh();
        modeOptions?.onModeChange();
        box.dispatchEvent(new Event("change", { bubbles: true }));
        (rows[i] || rows[i - 1]).panels[0].input.focus();
      });
      return row;
    }

    const saved = tabletopHints(value);
    if (saved.length) saved.forEach(addRow);
    else addRow();
    refresh();
    const syncModes = () => rows.forEach(row => row.condition?.sync());
    modeOptions?.parentCondition?.box.addEventListener("change", syncModes);
    add.addEventListener("click", () => {
      const row = addRow();
      refresh();
      row.condition?.sync();
      row.panels[0].input.focus();
    });
    const describe = () => {
      const count = rows.filter(row => row.panels.some(panel => panel.input.checked)).length;
      return count ? count + " 則" : summary.value.trim() ? "已填摘要" : "";
    };
    const fold = foldEditor(box, describe, "提醒只顯示文字，不會消耗次數或改變角色數值。");
    return {
      box: fold, describe,
      syncStates: () => rows.forEach(row => row.syncState()),
      syncModes,
      modeReferences: () => rows.map(row => row.condition?.selected()).filter(Boolean),
      read(flag, stripControls) {
        const text = stripControls(summary.value).trim();
        if (!text && summary.value.length) flag("預設提示文字不能只有空白，留空可用完整說明。", summary);
        return { ...(text ? { summary: text } : {}), ...hintFields(rows.flatMap(row => row.read(flag, stripControls))) };
      },
      setDisabled(disabled) {
        fold.hidden = disabled;
      }
    };
  }

  return Object.freeze({
    builtinStateChoices, defaultStateChoices, createFeatureStateEditor, createFeatureResourceEditor,
    createFeatureActionsEditor, createActionUpgradesEditor, createStateGrantEditor, createHintEditor
  });
};
