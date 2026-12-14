"use strict";

// 編輯資源、跑團按鈕與提示。
const createUserEditorActions = ({
  globalScope,
  kinds: {
    LIMITS, MAX_LEVEL, RESOURCE_MAX_USES, RESOURCE_SHORT_RECOVERY, combinedUsesKinds, isCombinedUses, ABILITIES,
    ACTION_MODES, SUBCLASS_LIMITS
  },
  common: { TEXT_CONTROL_CHARS_GLOBAL, cleanToggleStateLabel, HINT_PANELS, extrasOf },
  grants: {
    BUILTIN_TOGGLE_STATES, STATE_GRANT_KEYS, WILD_SHAPE_STATE_GRANT_KEYS, STATE_GRANT_MAX, CUSTOM_WORK_STATE_MAX,
    CUSTOM_STATE_ENDS_ON
  },
  templates: {
    DICE_TEMPLATE_MAX_LENGTH, DICE_ABILITY_NAMES, DICE_MESSAGES, parseDiceTemplate, resolveDiceTemplate,
    describeSkippedDice, tableValueAt
  },
  fields: {
    readResolutionField, counter, attachFieldMessage, textInput, numberInput, labeled, attachNameTips, selectInput,
    createCombinedUsesEditor, choice, compactCheck, compactLine
  },
  grantEditor: { createGrantEditor },
  getEffects
}) => {

  const builtinStateChoices = (classId = "", restrict = false) => Object.entries(BUILTIN_TOGGLE_STATES)
    .filter(([, definition]) => !restrict || definition.classId === classId)
    .sort(([, first], [, second]) => Number(second.classId === classId) - Number(first.classId === classId))
    .map(([id, definition]) => [id, definition.label]);

  function createToggleStatePicker(id, value, getChoices, emptyLabel = "不限") {
    const select = selectInput(id, [], "");
    attachFieldMessage(select);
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
    return { select, sync, isValid };
  }

  const defaultStateChoices = () => [["內建狀態", builtinStateChoices()]];

  // 開啟狀態與使用按鈕共用同一組資源選項與等級檢查。
  function createFeatureUseEditor(getTargets, fieldId, existingUse, label,
    { onChange, missingMessage = "這項資源已不在，請改選。", allowSpellSlot = false } = {}) {
    const targetsForUse = () => [...getTargets(), ...(allowSpellSlot ? [{ value: "spellSlot", text: "法術位" }] : [])];
    const initialUse = existingUse ? existingUse.from === "self" ? "self"
      : existingUse.from === "feature" ? "f:" + existingUse.n
        : existingUse.from === "spellSlot" ? "spellSlot" : "c:" + existingUse.key : "";
    const select = selectInput(fieldId("use"), [["", "不消耗"]], "");
    select.setAttribute("aria-label", label);
    const message = attachFieldMessage(select);
    const cost = selectInput(fieldId("cost"), Array.from({ length: SUBCLASS_LIMITS.poolCost }, (_, offset) => [String(offset + 1), String(offset + 1)]),
      String(existingUse?.cost || 1));
    cost.setAttribute("aria-label", "消耗點數");
    const unit = getEffects().element("span", "user-content-choice-text");
    const box = getEffects().element("div", "user-content-choice-row user-subclass-action-use");
    const minLevel = allowSpellSlot ? selectInput(fieldId("slot-min-level"), Array.from({ length: 9 }, (_, index) => {
      const level = String(index + 1);
      return [level, level + " 環"];
    }), String(existingUse?.minLevel || 1)) : null;
    const minLevelField = minLevel && labeled("最低環位", minLevel);
    box.append(getEffects().element("span", "user-content-choice-text", label), select, cost, unit);
    if (minLevelField) box.appendChild(minLevelField);
    if (message) box.appendChild(message);
    let selected = initialUse;
    select.addEventListener("change", () => { selected = select.value; sync(); onChange?.(); });
    function sync() {
      const targets = targetsForUse();
      select.replaceChildren(new Option("不消耗", ""), ...targets.map(target => new Option(target.text, target.value)));
      if (selected && !targets.some(target => target.value === selected)) select.appendChild(new Option("（這項資源已不在，請改選）", selected));
      select.value = selected;
      const target = targets.find(item => item.value === selected);
      cost.hidden = !target?.points;
      if (minLevelField) minLevelField.hidden = selected !== "spellSlot";
      unit.textContent = !selected ? "" : selected === "spellSlot" ? "1 個" : target?.points ? "點" : "1 次";
    }
    return {
      box, sync,
      read(flag, level, levelMessage, levelField = select) {
        if (!selected) return null;
        if (selected === "spellSlot") return { from: "spellSlot", minLevel: Number(minLevel.value) };
        const target = targetsForUse().find(item => item.value === selected);
        if (!target) flag(missingMessage, select);
        else if (target.level > level) flag(levelMessage(target.level), levelField);
        const use = selected === "self" ? { from: "self" } : selected.startsWith("f:")
          ? { from: "feature", n: Number(selected.slice(2)) } : { from: "class", key: selected.slice(2) };
        const points = Number(cost.value);
        if (target?.points && (points !== 1 || !existingUse || selected !== initialUse || existingUse.cost !== undefined)) use.cost = points;
        return { ...use, ...extrasOf(existingUse, ["from", "n", "key", "cost", ...(existingUse?.from === "spellSlot" ? ["minLevel"] : [])]) };
      }
    };
  }

  function createFeatureStateEditor({ prefix, definition, getTargets, getLevel, onStateChange, ownerLabel }) {
    const box = getEffects().element("fieldset", "user-content-box user-content-compact user-subclass-state");
    box.appendChild(getEffects().element("legend", "", `${ownerLabel === "種族" ? "種族特質" : ownerLabel}狀態（選填）`));
    const enabled = choice("checkbox", { id: prefix + "-enabled", checked: Boolean(definition), text: "在跑團模式中手動啟用或結束" });
    const limitNote = ["專長", "種族"].includes(ownerLabel) ? null : getEffects().element("p", "user-content-note", `每個${ownerLabel}最多 ${CUSTOM_WORK_STATE_MAX} 個狀態。`);
    const fieldsBox = getEffects().element("div", "user-content-list");
    const label = textInput(prefix + "-label", definition?.label || "", 6, { truncate: false });
    const preview = getEffects().element("p", "user-content-note");
    const resource = createFeatureUseEditor(getTargets, name => prefix + "-" + name, definition?.start?.use, "啟用時消耗",
      { missingMessage: ownerLabel === "職業" ? "請重新選擇要消耗的資源，或改為不消耗。" : undefined });
    const endsOn = Object.entries(CUSTOM_STATE_ENDS_ON).map(([key, text]) =>
      compactCheck(prefix + "-" + key, key, definition?.endsOn?.includes(key) === true, text));
    const endings = getEffects().element("div", "user-content-ticks");
    endings.append(...endsOn.map(check => check.label));
    const endConditions = ownerLabel === "子職" ? compactLine("自動結束條件", endings).line : getEffects().element("div", "user-content-field");
    if (ownerLabel !== "子職") {
      const title = getEffects().element("span", "user-content-field__head", "自動結束條件");
      title.id = prefix + "-end-conditions";
      endConditions.setAttribute("role", "group");
      endConditions.setAttribute("aria-labelledby", title.id);
      endConditions.append(title, endings);
    }
    const keep = choice("checkbox", { id: prefix + "-keep", checked: definition?.keepOnLongRest === true, text: "長休後保留狀態" });
    const casting = choice("checkbox", { id: prefix + "-casting", checked: definition?.blocksCasting === true, text: "啟用時結束專注，生效期間無法施法" });
    const hp = definition?.temporaryHp;
    const hpOptions = [["", "不獲得"], ...(["專長", "種族"].includes(ownerLabel) ? [] : [["classLevel", "職業等級 × N"]]),
      ["level", "角色等級 × N"], ["fixed", "固定 N"]];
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
    };
    enabled.input.addEventListener("change", () => { refresh(); onStateChange(); });
    label.addEventListener("input", () => { refresh(); onStateChange(); });
    hpChoice.addEventListener("change", refresh);
    fieldsBox.append(labeled("狀態名稱", label), preview, resource.box, endConditions,
      keep.row, getEffects().element("p", "user-content-note", "請在能力說明填寫時限，跑團時自行計時。"),
      casting.row, labeled("啟用時獲得臨時 HP", hpChoice), multiplierField, fixedField);
    box.append(enabled.row, ...(limitNote ? [limitNote] : []), fieldsBox);
    refresh();
    return {
      box, enabled: enabled.input, label, syncUse: resource.sync,
      setLimit(full) {
        enabled.input.disabled = full && !enabled.input.checked;
        if (limitNote) limitNote.hidden = !enabled.input.disabled;
      },
      read(flag = () => {}) {
        if (!enabled.input.checked) return null;
        const name = cleanToggleStateLabel(label.value);
        if (!name) flag(ownerLabel === "子職" ? "請填寫 1～6 字的狀態名稱。"
          : label.value.trim() ? "狀態名稱請填 1～6 字。" : "請填寫狀態名稱。", label);
        const result = { ...extrasOf(definition, ["label", "start", "endsOn", "blocksCasting", "temporaryHp", "keepOnLongRest"]), label: name };
        if (keep.input.checked) result.keepOnLongRest = true;
        const use = resource.read(flag, getLevel(), level => "這項資源要到 " + level + " 級才有，請改選。");
        if (use) result.start = { use };
        const selected = endsOn.filter(check => check.input.checked).map(check => check.input.value);
        if (selected.length) result.endsOn = selected;
        if (casting.input.checked) result.blocksCasting = true;
        if (hpChoice.value) {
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
  const shortValue = text => text === "all" ? "all" : Number(text);
  const shortText = (value, unit) => value === 1 ? "短休恢復 1 " + unit : RESOURCE_SHORT_RECOVERY[String(value)];
  // 恢復方式的摘要：「3～5 級短休不恢復；6 級起短休恢復 1 次。長休全部恢復。」（沒有分段時「短休不恢復，長休全部恢復。」）
  function recoverySummary(featureLevel, short, stages, unit) {
    if (!stages.length) return `${shortText(short, unit)}，長休全部恢復。`;
    const parts = [];
    let from = featureLevel;
    let current = short;
    stages.forEach(stage => {
      parts.push(`${from === stage.level - 1 ? `${from} 級` : `${from}～${stage.level - 1} 級`}${shortText(current, unit)}`);
      from = stage.level;
      current = stage.short;
    });
    parts.push(`${from} 級起${shortText(current, unit)}`);
    return `${parts.join("；")}。長休全部恢復。`;
  }

  function createFeatureResourceEditor({ resource, fieldId, nextIndex, getLevel, getClassLevel, editorTable, onUseChange, mainClass = false }) {
    const box = getEffects().element("fieldset", "user-content-box user-content-resource user-subclass-resource");
    box.appendChild(getEffects().element("legend", "", "次數資源（選填）"));
    const enabled = mainClass ? null : choice("checkbox", { id: fieldId("enabled"), checked: Boolean(resource), text: "這項能力有使用次數" });
    const fieldsBox = getEffects().element("div", "user-content-resource-fields");
    const usesKind = resource?.uses.kind || "fixed";
    const count = numberInput(fieldId("count"), resource?.uses.count ?? (mainClass ? "" : 1), 1, RESOURCE_MAX_USES);
    count.setAttribute("aria-label", "固定次數");
    const ability = selectInput(fieldId("ability"), ABILITIES, resource?.uses.ability || "wis");
    ability.setAttribute("aria-label", "等於哪一項屬性的調整值");
    const tableColumn = selectInput(fieldId("column"), [], "");
    tableColumn.setAttribute("aria-label", mainClass ? "等級表數字欄" : "等於等級表的哪一欄");
    attachFieldMessage(tableColumn);
    const usesRadio = (kind, text, extra) => choice("radio", { name: fieldId("uses"), id: fieldId("uses-" + kind),
      value: kind, checked: kind === usesKind, text, extra });
    const tableNote = getEffects().element("span", "user-content-choice-text");
    const usesRows = mainClass ? [] : [
      usesRadio("fixed", "固定", [count, "次"]),
      usesRadio("proficiency", "等於熟練加值"),
      usesRadio("ability", "等於", [ability, "調整值（至少 1）"]),
      usesRadio("table", "等於等級表", [tableColumn, tableNote]),
      ...combinedUsesKinds.map(([kind, label]) => usesRadio(kind, label))
    ];
    const tableRadio = usesRows[3]?.input;
    const source = mainClass ? selectInput(fieldId("source"), [["fixed", "固定次數"], ["proficiency", "等於熟練加值"],
      ["ability", "等於屬性調整值（至少 1）"], ["table", "等於等級表"], ...combinedUsesKinds], usesKind) : null;
    const combined = createCombinedUsesEditor(fieldId("combined"), resource?.uses, editorTable);
    const kindValue = () => source?.value || usesRows.find(({ input }) => input.checked)?.input.value || "fixed";
    const isEnabled = () => enabled ? enabled.input.checked : kindValue() !== "fixed" || Boolean(count.value);
    const customCount = mainClass ? labeled("最多可用次數（選填）", count) : null;
    const customAbility = mainClass ? labeled("屬性調整值（至少 1）", ability) : null;
    const customColumn = mainClass ? labeled("等級表數字欄", tableColumn) : null;
    const short = selectInput(fieldId("short"), SHORT_RECOVERY_OPTIONS, String(resource?.recover.short ?? 0));
    short.setAttribute("aria-label", mainClass ? "短休恢復" : "短休");
    const recoveryRow = getEffects().element("div", "user-content-choice-row");
    recoveryRow.append(short, getEffects().element("span", "user-content-choice-text", "長休全部恢復"));
    const stageList = getEffects().element("div", "user-subclass-stage-list");
    const addStage = getEffects().element("button", "user-content-add", "＋之後的等級改恢復方式");
    addStage.type = "button";
    if (mainClass) addStage.id = fieldId("add-stage");
    const stageLimit = getEffects().element("span", "user-content-note", `最多 ${SUBCLASS_LIMITS.recoverStages} 段`);
    const stageTools = getEffects().element("div", "user-content-tools");
    stageTools.append(addStage, stageLimit);
    const summaryLine = getEffects().element("p", "user-content-note user-subclass-recovery-summary");
    summaryLine.setAttribute("aria-live", "polite");
    const pool = choice("checkbox", { id: fieldId("pool"), checked: resource?.pool === true, text: "改成點數池：跑團時顯示剩餘點數，每次使用可以扣 1～5 點。" });
    const shownUnit = () => mainClass && pool.input.checked ? "點" : "次";
    const share = mainClass ? choice("checkbox", { id: fieldId("share"), checked: resource?.shareWithSubclass === true,
      text: "允許子職和選項庫使用這個資源" }) : null;
    const label = textInput(fieldId("label"), resource?.label || "", LIMITS.name);
    const labelCounter = counter(label, () => LIMITS.name);
    const details = getEffects().element("div", "user-content-resource-fields");
    details.append(recoveryRow, stageList, stageTools, summaryLine, pool.row,
      labeled("資源名稱（選填，預設是能力名稱）", label, labelCounter.output));
    let countUnit;
    if (mainClass) {
      const amount = getEffects().element("div", "user-content-choice-row");
      countUnit = getEffects().element("span", "user-content-choice-text");
      count.replaceWith(amount);
      amount.append(count, countUnit);
      fieldsBox.append(labeled("次數來源", source), customCount, customAbility, customColumn, tableNote, combined.box, details);
      details.append(share.row, getEffects().element("p", "user-content-note", "子職或選項庫仍須在各自的「使用」設定中選擇這個資源。"));
      box.appendChild(fieldsBox);
    } else {
      fieldsBox.append(...usesRows.map(item => item.row), combined.box, ...details.children);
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
      summaryLine.textContent = recoverySummary(featureLevel, shortValue(short.value), list, unit);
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
      const line = getEffects().element("div", "user-content-choice-row user-subclass-stage");
      const levelSelect = selectInput(fieldId("stage-level", stageIndex), options.map(option => [option, option]), initialLevel);
      if (stage && !options.includes(initialLevel)) {
        levelSelect.appendChild(new Option(initialLevel, initialLevel));
        levelSelect.value = initialLevel;
      }
      levelSelect.setAttribute("aria-label", "從幾級起");
      const shortSelect = selectInput(fieldId("stage-short", stageIndex), SHORT_RECOVERY_OPTIONS,
        String(stage ? stage.short : (shortValue(short.value) === 0 ? 1 : "all")));
      shortSelect.setAttribute("aria-label", "那一級起的短休");
      const shortMessage = attachFieldMessage(shortSelect);
      const removeStage = getEffects().element("button", "user-content-item__remove", "移除");
      removeStage.type = "button";
      const entry = { level: levelSelect, short: shortSelect, line, original: stage };
      line.append(getEffects().element("span", "user-content-choice-text", "從"), levelSelect, getEffects().element("span", "user-content-choice-text", "級起"), shortSelect, removeStage);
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
        : [new Option("等級表沒有數字欄", "")]));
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
      box,
      enabled: enabled?.input, isEnabled,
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
          flag("請在等級表加一個數字欄，或改用其他次數。", tableColumn);
        }
        const featureLevel = getLevel() || 1;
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
          uses: isCombinedUses(kind) ? combined.read(kind, flag) : kind === "fixed" ? { kind, count: fixed } : kind === "ability" ? { kind, ability: ability.value }
            : kind === "table" ? { kind, column: Number(tableColumn.value) } : { kind: "proficiency" },
          recover: { short: shortValue(short.value), ...(byLevel.length ? { byLevel } : {}) },
          ...(resourceName ? { label: resourceName } : {}),
          ...(pool.input.checked ? { pool: true } : {}),
          ...(share?.input.checked ? { shareWithSubclass: true } : {}),
          ...extrasOf(resource, ["uses", "recover", "label", "pool", ...(share ? ["shareWithSubclass"] : [])])
        };
      }
    };
  }

  function createFeatureActionsEditor({ row, value, fieldId, nextIndex, getTargets, stateChoices, editorContext,
    mainClass = false, onActionsChange = () => {} }) {
    let actionSeq = Math.max(value.actionSeq || 0, ...(value.actions || []).map(action => action.n));
    row.actionRows = [];
    const section = getEffects().element("section", "user-content-section user-subclass-actions");
    section.append(getEffects().element("h3", "user-content-section__title", "跑團按鈕（選填）"),
      getEffects().element("p", "user-content-note", `每項能力最多 ${SUBCLASS_LIMITS.actionsPerFeature} 個按鈕，會出現在跑團「行動」頁對應的分頁。`
        + (mainClass ? "有設定消耗時，確認後會扣除；有填骰式時才會擲骰。"
          : "填寫骰式後，跑團說明會多一個擲骰按鈕；設定扣資源時，按鈕會改成「使用能力」，按下後先扣資源再擲骰。")));
    const list = getEffects().element("div", "user-content-list");
    const addAction = getEffects().element("button", "user-content-add", "＋新增跑團按鈕");
    addAction.type = "button";
    if (mainClass) addAction.id = fieldId("add");
    const actionLimitNote = getEffects().element("span", "user-content-note");
    const actionTools = getEffects().element("div", "user-content-tools");
    actionTools.append(addAction, actionLimitNote);
    section.append(list, actionTools);

    function syncLimits(workFull = false) {
      row.actionRows.forEach((action, position) => { action.legend.textContent = "跑團按鈕 " + (position + 1); });
      const full = row.actionRows.length >= SUBCLASS_LIMITS.actionsPerFeature;
      const sequenceFull = actionSeq >= SUBCLASS_LIMITS.actionSeq;
      addAction.disabled = full || sequenceFull || workFull;
      actionLimitNote.hidden = !addAction.disabled;
      actionLimitNote.textContent = full ? "最多 " + SUBCLASS_LIMITS.actionsPerFeature + " 個按鈕"
        : sequenceFull ? "這項能力的按鈕已達序號上限。" : "一個子職最多 " + SUBCLASS_LIMITS.actionsPerSubclass + " 個跑團按鈕";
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
      const fieldset = getEffects().element("fieldset", "user-content-item user-content-item--action");
      const legend = getEffects().element("legend", "user-content-item__legend");
      const mode = selectInput(fieldId("mode", index), Object.entries(ACTION_MODES), current.mode);
      const label = textInput(fieldId("label", index), current.label, LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      const level = numberInput(fieldId("level", index), current.level, 1, MAX_LEVEL);
      const grid = getEffects().element("div", "user-content-action-grid");
      const levelField = labeled("幾級起出現", level);
      const levelNote = mainClass ? getEffects().element("p", "user-content-note", "出現等級不能早於這項能力的取得等級。") : null;
      if (levelNote) levelField.append(levelNote);
      label.required = true;
      grid.append(labeled("動作類型", mode), labeled("按鈕名稱（必填）", label, labelCounter.output), levelField);
      const resource = createFeatureUseEditor(getTargets, name => fieldId(name, index), current.use, "使用時消耗", {
        allowSpellSlot: true, onChange: updateDicePreview,
        missingMessage: mainClass ? "請重新選擇要消耗的資源，或改為不消耗。" : undefined
      });
      const statePicker = createToggleStatePicker(fieldId("while", index), current.while, stateChoices);
      const syncUse = () => { resource.sync(); updateDicePreview(); };
      // 骰式：照自訂專長（不截斷、即時預覽、(i)），另外認得這個子職的名稱（編輯中的等級表與職業）。
      const dice = textInput(fieldId("dice", index), current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      dice.spellcheck = false;
      dice.placeholder = "例如 1d8+{感知}";
      const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const dicePreview = getEffects().element("p", "user-content-note user-content-dice-preview");
      dicePreview.id = fieldId("dice-preview", index);
      dicePreview.setAttribute("aria-live", "polite");
      const fieldDescription = dice.getAttribute("aria-describedby");
      const previewDescription = `${dicePreview.id} ${fieldDescription}`;
      dice.setAttribute("aria-describedby", previewDescription);
      const diceReminder = getEffects().element("p", "user-content-note", "屬性調整值可能是 0 或負數，那時這組骰子不會擲。");
      const syncDiceNotice = invalid => {
        if (!mainClass) return;
        dicePreview.hidden = invalid && dice.hasAttribute("aria-invalid");
        dice.setAttribute("aria-describedby", dicePreview.hidden ? fieldDescription : previewDescription);
      };
      function updateDicePreview() {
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
        const resolved = resolveDiceTemplate(parsed.terms, getEffects().getUserTextValues(context));
        const skipped = describeSkippedDice(resolved.skipped);
        dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
          : resolved.reason === "missing" ? `目前會擲：角色卡沒有${getEffects().nameWord(resolved.name, context)}，按下時不擲骰。`
            : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
      }
      dice.addEventListener("input", updateDicePreview);
      const diceField = labeled("骰式（選填）", dice, diceCounter.output);
      attachNameTips(diceField, dice, { kind: "dice", context: editorContext });
      diceField.append(dicePreview, diceReminder);
      const remove = getEffects().element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
      const entry = { n: current.n, fieldset, legend, mode, label, level, levelNote, resource, statePicker, dice, syncUse, updateDicePreview, syncDiceNotice,
        resolutionEditor, extras: extrasOf(action, ["n", "mode", "label", "level", "dice", "use", "while", "resolution"]) };
      remove.addEventListener("click", () => {
        row.actionRows = row.actionRows.filter(item => item !== entry);
        fieldset.remove();
        actionListChanged();
        addAction.focus();
      });
      fieldset.append(legend, grid, resource.box, labeled("只在指定狀態下顯示", statePicker.select), diceField, resolutionEditor.element, remove);
      list.appendChild(fieldset);
      row.actionRows.push(entry);
      syncUse();
      actionListChanged();
      if (focus) mode.focus();
    }
    addAction.addEventListener("click", () => addActionRow(null, true));
    (value.actions || []).forEach(action => addActionRow(action));
    syncLimits();
    return {
      box: section, syncLimits,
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
          const parsed = diceText ? parseDiceTemplate(diceText, context) : null;
          if (parsed && !parsed.ok) flag(parsed.error, entry.dice);
          entry.syncDiceNotice(Boolean(parsed && !parsed.ok));
          const use = entry.resource.read(flag, level, min => "這項資源要到 " + min + " 級才有，按鈕要從 " + min + " 級起出現。", entry.level);
          const whileState = entry.statePicker.select.value;
          if (whileState && !entry.statePicker.isValid()) flag("請重新選擇狀態，或改為不限。", entry.statePicker.select);
          return { n: entry.n, mode: entry.mode.value, label, level, ...(diceText ? { dice: diceText } : {}),
            ...(use ? { use } : {}), ...(whileState ? { while: whileState } : {}), ...readResolutionField(entry.resolutionEditor, flag), ...entry.extras };
        });
      }
    };
  }

  function createStateGrantEditor({ prefix, nextIndex, value = [], stateChoices = defaultStateChoices }) {
    const box = getEffects().element("fieldset", "user-content-box user-content-compact user-content-state-grants");
    const list = getEffects().element("div", "user-content-grant-list");
    const add = getEffects().element("button", "user-content-add", "＋ 新增一組效果");
    add.type = "button";
    const limit = getEffects().element("p", "user-content-note", "已達 2 組上限。刪除一組後即可新增。");
    const note = getEffects().element("p", "user-content-note", "指定的狀態在跑團模式生效時，才會套用效果。");
    let rows = [];
    function updateLimit() {
      add.disabled = rows.length >= STATE_GRANT_MAX;
      limit.hidden = rows.length < STATE_GRANT_MAX;
    }
    function addRow(entry = {}, focus = false) {
      const rowPrefix = prefix + "-state-grant-" + nextIndex();
      const group = getEffects().element("div", "user-content-item");
      const picker = createToggleStatePicker(rowPrefix + "-state", entry.state, stateChoices, "請選擇");
      const remove = getEffects().element("button", "user-content-item__remove", "刪除這組效果");
      remove.type = "button";
      const editor = createGrantEditor({ prefix: rowPrefix, nextIndex, grants0: entry.grants || {}, fixedOnly: true, strictFixedChoices: true, stateGrants: true,
        legend: "狀態生效時自動給予", allowGrant: key => STATE_GRANT_KEYS.has(key) || (picker.select.value === "druid-wild-shape" && WILD_SHAPE_STATE_GRANT_KEYS.has(key)) });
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
    box.append(getEffects().element("legend", "", "依狀態套用的效果（選填）"), note, list, add, limit);
    return {
      box,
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

  // 「跑團提示」區塊（自訂專長的每項效果、子職的每項能力共用）：一句話摘要、顯示在哪幾頁、分組（只有總覽或技能才有分組）。
  function createHintEditor({ prefix, nextIndex, value = {}, tipsGrantKeys = () => [], tipsContext = () => null, titleName = "此項目的名稱", stateChoices = null }) {
    const index = nextIndex();
    const box = getEffects().element("fieldset", "user-content-box user-content-compact user-content-hint");
    box.appendChild(getEffects().element("legend", "", "跑團提示（選填）"));
    const summary = textInput(`${prefix}-summary-${index}`, value.summary || "", SUBCLASS_LIMITS.summary);
    const summaryCounter = counter(summary, () => SUBCLASS_LIMITS.summary);
    const summaryField = labeled("摘要", summary, summaryCounter.output);
    attachNameTips(summaryField, summary, { kind: "text", grantKeys: tipsGrantKeys, context: tipsContext });
    summaryField.appendChild(getEffects().element("p", "user-content-note", "留空時顯示完整說明。"));
    const panels = Object.entries(HINT_PANELS).map(([panel, text]) => compactCheck(`${prefix}-panel-${index}-${panel}`, panel, Boolean(value.hint?.panels.includes(panel)), text));
    const panelWrap = getEffects().element("div", "user-content-ticks");
    panelWrap.append(...panels.map(check => check.label));
    const panelLine = compactLine("顯示在", panelWrap);
    // 「顯示在」與四個勾選框同一個小間距，放不下才換行（規劃 21.18）。
    panelLine.line.classList.add("user-content-line--inline");
    const group = selectInput(`${prefix}-group-${index}`, [["ability", "能力提醒"], ["defense", "防禦"]], value.hint?.group === "defense" ? "defense" : "ability");
    group.classList.add("user-content-hint-group");
    group.setAttribute("aria-label", "跑團提示的分組");
    const groupLine = compactLine("分組", group, getEffects().element("span", "user-content-note", "只影響總覽與技能頁"));
    const picker = stateChoices ? createToggleStatePicker(prefix + "-while-" + index, value.hint?.while, stateChoices) : null;
    const stateField = picker && labeled("只在指定狀態下顯示", picker.select);
    const syncGroup = () => {
      if (stateField) stateField.hidden = !panels.some(check => check.input.checked);
      groupLine.line.hidden = !panels.some(check => ["overview", "skills"].includes(check.input.value) && check.input.checked);
    };
    panels.forEach(check => check.input.addEventListener("change", syncGroup));
    syncGroup();
    box.append(summaryField, panelLine.line, groupLine.line);
    if (stateField) box.appendChild(stateField);
    box.append(getEffects().element("p", "user-content-note", `至少勾選一頁才會在跑團顯示，標題使用${titleName}。`));
    return {
      box,
      syncStates: () => picker?.sync(),
      read(flag, stripControls) {
        const result = {};
        const text = stripControls(summary.value).trim();
        if (text) result.summary = text;
        else if (summary.value.length) flag("摘要不能只有空白；不填就用整段說明。", summary);
        const checked = panels.filter(check => check.input.checked).map(check => check.input.value);
        if (checked.length) {
          const whileState = picker?.select.value;
          if (whileState && !picker.isValid()) flag("請重新選擇狀態，或改為不限。", picker.select);
          result.hint = { ...extrasOf(value.hint, ["panels", "group", ...(picker ? ["while"] : [])]), panels: checked,
            ...(group.value === "defense" ? { group: "defense" } : {}), ...(whileState ? { while: whileState } : {}) };
        }
        return result;
      },
      setDisabled(disabled) {
        box.hidden = disabled;
      }
    };
  }

  return Object.freeze({
    builtinStateChoices, defaultStateChoices, createFeatureStateEditor, createFeatureResourceEditor,
    createFeatureActionsEditor, createStateGrantEditor, createHintEditor
  });
};
