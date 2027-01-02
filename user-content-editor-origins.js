"use strict";

// 種族與背景編輯、預覽及舊作品額度處理。
const createUserEditorOrigins = ({
  globalScope,
  session,
  store: {
    stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage, setStatus, load,
    getFreshEditorLibrary
  },
  kinds: {
    LIMITS, ADD_LIMITS, DELETE_RESTORE_TEXT, FEAT_ID_PATTERN, RESOURCE_MAX_USES, combinedUsesKinds, isCombinedUses,
    ABILITIES, ACTION_MODES, RACE_LIMITS, RACE_KEYS, RACE_TRAIT_KEYS, RACE_TRAIT_LEVELS, RACE_SIZES, RACE_SPEEDS,
    RACE_DARKVISION, RACE_SHORT_RECOVERY, BACKGROUND_LIMITS, BACKGROUND_KEYS, BACKGROUND_TOOL_GROUPS,
    BACKGROUND_SPELL_LISTS, BACKGROUND_GOLD_B
  },
  common: { nameBase, TEXT_CONTROL_CHARS_GLOBAL, cleanToggleStateLabel, copyState, extrasOf },
  templates: {
    DICE_TEMPLATE_MAX_LENGTH, DICE_MESSAGES, parseDiceTemplate, resolveDiceTemplate, describeSkippedDice
  },
  validation: { cleanRaceName, normalizeRace, cleanBackgroundName, normalizeBackground },
  ids: { createRaceId, createBackgroundId },
  effects: { getUserTextValues, nameWord, element },
  catalogs: { raceById, builtinBackgroundNameList, MAGIC_INITIATE_ID, toolGroupOf, backgroundInUse },
  writes: { commitRace, refreshRaceSheet, commitBackground, refreshBackgroundSheet },
  fields: {
    foldEditor,
    readResolutionField, writeFailureMessage, counters, counter, createFieldErrorSummary, fieldMessages, attachFieldMessage,
    setFieldMessage, textInput, englishNameField, numberInput, labeled, closeNameTips, attachNameTips, selectInput,
    createCombinedUsesEditor, choice, compactCheck, compactLine
  },
  grantEditor: { grantExpanders, createGrantEditor, createWorkStateEditor },
  featureEditor: { createFeatureOptionEditor, createModeConditionEditor },
  spellEditor: { createSpellGrantEditor },
  actionEditor: { defaultStateChoices, createFeatureStateEditor, createStateGrantEditor, createHintEditor, createActionUpgradesEditor }
}) => {
  // ── 自訂種族的編輯視窗（「自創房規資料庫」總覽的種族組進來；入口只在總覽，21.6）：variant user-race-editor ──

  const builtinRaceNameList = () => Object.values(globalScope.getAllRaceRules?.() || {}).filter(rules => rules.source !== "user").map(rules => rules.name);
  const raceInUse = raceId => typeof document !== "undefined" && document.getElementById("race")?.value === raceId;

  async function confirmRaceDelete(race, trigger) {
    const restore = DELETE_RESTORE_TEXT;
    const message = raceInUse(race.id)
      ? `目前角色正在使用「${race.name}」。刪除後，角色的種族會改回「待選」、體型也會清空，角色卡也無法再選用這個作品。${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創種族「${race.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function raceWriteFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創種族已達上限（${ADD_LIMITS.races} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 編輯（raceId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openRaceEditor(raceId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok") return false;
    const existing = raceId ? raceById(raceId) : null;
    if (raceId && !existing) return false;
    if (!existing && (session.state.races || []).length >= ADD_LIMITS.races) return false;
    const draft = existing ? globalScope.UserContent.decodeFormulaWork(existing)
      : { name: "", creatureType: "人型生物", sizes: ["中型"], speed: 30, traits: [] };
    const base = existing ? copyState(existing) : null;
    const draftId = existing?.id || createRaceId();
    let traitSeq = Math.max(draft.traitSeq || 0, ...draft.traits.map(trait => trait.n));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let traitRows = [];
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};

    const content = element("div", "user-content-form user-subclass-form user-race-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "說明文字僅供閱讀，網站不會自動計算。角色卡只會套用速度、體型、黑暗視覺，以及各特質的「自動套用的效果」與「獲得的法術」。"));

    const nameAllowance = Array.from(draft.name).length - Array.from(nameBase(draft.name)).length;
    fields.name = textInput("ur-name", draft.name, RACE_LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => RACE_LIMITS.name + nameAllowance);
    fields.creatureType = textInput("ur-type", draft.creatureType, RACE_LIMITS.creatureType);
    const typeCounter = counter(fields.creatureType, () => RACE_LIMITS.creatureType);
    const nameRow = element("div", "user-content-name-row");
    nameRow.append(labeled("種族名稱", fields.name, nameCounter.output), labeled("生物類型", fields.creatureType, typeCounter.output));
    fields.intro = textInput("ur-intro", draft.intro || "", RACE_LIMITS.intro, { multiline: true });
    const introCounter = counter(fields.intro, () => RACE_LIMITS.intro);
    const introField = labeled("種族介紹（選填）", fields.intro, introCounter.output);
    introField.appendChild(element("p", "user-content-note", "顯示在種族頁的類型、體型、速度下面，總覽只顯示第一行。可以換行；{感知} 這類名稱不會換成數字。"));
    // 體型、速度、黑暗視覺：網站本來就會讀的種族欄位。
    const basics = element("fieldset", "user-content-box user-content-compact user-race-basics");
    basics.appendChild(element("legend", "", "基本數值"));
    fields.sizes = RACE_SIZES.map(size => compactCheck(`ur-size-${size === "中型" ? "medium" : "small"}`, size, draft.sizes.includes(size), size));
    const sizeTicks = element("div", "user-content-ticks");
    sizeTicks.append(...fields.sizes.map(check => check.label), element("span", "user-content-note", "兩種都勾選時，角色卡會多一個體型選單，讓玩家自行選擇。"));
    attachFieldMessage(fields.sizes[0].input);
    const sizeLine = compactLine("體型", sizeTicks);
    sizeLine.line.appendChild(fieldMessages.get(fields.sizes[0].input));
    fields.speed = selectInput("ur-speed", RACE_SPEEDS.map(speed => [String(speed), String(speed)]), String(draft.speed));
    fields.speed.setAttribute("aria-label", "速度（呎）");
    fields.darkvision = selectInput("ur-darkvision", RACE_DARKVISION.map(feet => [String(feet), feet ? String(feet) : "沒有"]), String(draft.darkvision || 0));
    fields.darkvision.setAttribute("aria-label", "黑暗視覺（呎）");
    fields.originFeatChoice = compactCheck("ur-origin-feat", "origin", draft.originFeatChoice === true, "讓玩家在角色卡上選 1 個起源專長");
    basics.append(sizeLine.line, compactLine("速度", fields.speed, element("span", "user-content-choice-text", "呎")).line,
      compactLine("黑暗視覺", fields.darkvision, element("span", "user-content-choice-text", "呎")).line,
      element("p", "user-content-note", "專長、子職給的黑暗視覺和種族取最大。"));
    basics.appendChild(fields.originFeatChoice.label);
    const formulas = globalScope.UserFormulaEditor.create(content, { draft, kind: "race" });
    content.append(nameRow, englishNameField(fields, draft), introField, basics, formulas.box);

    // 特質清單：每項一個 <details>（新加的展開），標題即時顯示「名稱（3 級）」；↑↓ 排序。
    const traitSection = element("section", "user-content-section");
    const sectionHead = element("div", "user-content-section__head");
    const totals = element("span", "user-content-counter user-content-totals");
    sectionHead.append(element("h3", "user-content-section__title", "特質"), totals);
    const traitList = element("div", "user-content-list");
    const addTrait = element("button", "user-content-add", "＋新增特質");
    addTrait.type = "button";
    const traitLimitNote = element("span", "user-content-note", `最多 ${RACE_LIMITS.traits} 項特質`);
    const traitTools = element("div", "user-content-tools");
    traitTools.append(addTrait, traitLimitNote);
    traitSection.append(sectionHead, element("p", "user-content-note", "空一行可以分段；行首加「- 」會變成清單；用兩個星號包住的字（**粗體**）會變粗體；{感知} 這類名稱在跑團時會換成數值，可用的名稱請點說明旁的 i 查看。特質的取得等級以角色等級計算。"),
      traitList, traitTools);
    content.appendChild(traitSection);

    const textUsed = () => traitRows.reduce((total, row) => total + row.text.value.length, 0);
    function syncLimits() {
      const used = textUsed();
      const remaining = RACE_LIMITS.raceText - used;
      traitRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(RACE_LIMITS.traitText, remaining + row.text.value.length));
        row.textCounter.update();
        row.up.disabled = index === 0;
        row.down.disabled = index === traitRows.length - 1;
        row.syncTitle();
      });
      totals.textContent = `合計 ${used}／${RACE_LIMITS.raceText}`;
      totals.classList.toggle("user-content-counter--full", remaining <= 0);
      addTrait.disabled = traitRows.length >= RACE_LIMITS.traits || remaining <= 0;
      traitLimitNote.textContent = remaining <= 0 ? `說明合計已達 ${RACE_LIMITS.raceText} 字` : `最多 ${RACE_LIMITS.traits} 項特質`;
      traitLimitNote.hidden = !addTrait.disabled;
    }

    // 種族特質的次數資源，長休全部恢復。
    function createRaceResourceEditor(row, value, index) {
      const resource = value.resource || null;
      const box = element("fieldset", "user-content-box user-content-resource user-subclass-resource");
      box.appendChild(element("legend", "", "使用次數（選填）"));
      const enabled = choice("checkbox", { id: `ur-resource-enabled-${index}`, checked: Boolean(resource), text: "這項特質有使用次數" });
      const fieldsBox = element("div", "user-content-resource-fields");
      const count = numberInput(`ur-resource-count-${index}`, resource?.uses.count || 1, 1, RESOURCE_MAX_USES);
      count.setAttribute("aria-label", "固定次數");
      const usesRadio = (kind, text, extra) => choice("radio", { name: `ur-resource-uses-${index}`, id: `ur-resource-uses-${kind}-${index}`,
        value: kind, checked: kind === (resource?.uses.kind || "fixed"), text, extra });
      const usesRows = [usesRadio("fixed", "固定", [count, "次"]), usesRadio("proficiency", "依熟練加值決定"),
        ...combinedUsesKinds.map(([kind, label]) => usesRadio(kind, label)), usesRadio("formula", "依公式決定")];
      const combined = createCombinedUsesEditor(`ur-resource-combined-${index}`, resource?.uses);
      const usesFormula = globalScope.UserFormulaEditor.uses("ur-uses-formula-" + index, resource?.uses);
      const short = selectInput(`ur-resource-short-${index}`, Object.entries(RACE_SHORT_RECOVERY), String(resource?.recover.short ?? 0));
      short.setAttribute("aria-label", "短休");
      const recoveryRow = element("div", "user-content-choice-row");
      recoveryRow.append(short, element("span", "user-content-choice-text", "長休全部恢復"));
      const label = textInput(`ur-resource-label-${index}`, resource?.label || "", LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      fieldsBox.append(...usesRows.map(item => item.row), combined.box, usesFormula.box, recoveryRow, labeled("資源名稱（選填，預設是特質名稱）", label, labelCounter.output));
      box.append(enabled.row, fieldsBox);
      const kindOf = () => fieldsBox.querySelector(`input[name="ur-resource-uses-${index}"]:checked`)?.value || "fixed";
      function sync() {
        fieldsBox.hidden = !enabled.input.checked;
        combined.sync(kindOf());
        usesFormula.sync(kindOf());
        count.disabled = kindOf() !== "fixed";
        syncUseOptions();
      }
      enabled.input.addEventListener("change", sync);
      usesRows.forEach(({ input }) => input.addEventListener("change", sync));
      label.addEventListener("input", syncUseOptions);
      return {
        box: foldEditor(box, () => !enabled.input.checked ? "" : kindOf() === "fixed" ? count.value + " 次" : "依規則計算"), sync,
        enabled: enabled.input,
        label: () => label.value.trim(),
        read(flag) {
          if (!enabled.input.checked) return null;
          const kind = kindOf();
          const fixed = Number(count.value);
          if (kind === "fixed" && (!Number.isInteger(fixed) || fixed < 1 || fixed > RESOURCE_MAX_USES)) flag(`固定次數請填 1～${RESOURCE_MAX_USES}。`, count);
          const resourceName = label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!resourceName && label.value.length) flag("資源名稱不能只有空白；不填就用特質名稱。", label);
          return { uses: kind === "formula" ? usesFormula.read(flag) : isCombinedUses(kind) ? combined.read(kind, flag) : kind === "fixed" ? { kind, count: fixed } : { kind: "proficiency" }, recover: { short: short.value === "all" ? "all" : 0 },
            ...(resourceName ? { label: resourceName } : {}), ...extrasOf(resource, ["uses", "recover", "label"]) };
        }
      };
    }

    // 「使用時扣」的選項：不扣／這項特質的次數／同種族另一項特質的次數（值 self、t:<特質 n>）。
    function useTargets(row) {
      const targets = [];
      if (row.resourceEditor?.enabled.checked) {
        const label = row.resourceEditor.label() || row.name.value.trim() || "這項特質";
        targets.push({ value: "self", label, text: `這項特質的次數（${label}）`, level: Number(row.level.value) });
      }
      traitRows.forEach(other => {
        if (other === row || !other.resourceEditor?.enabled.checked) return;
        const label = other.resourceEditor.label() || other.name.value.trim() || "另一項特質";
        targets.push({ value: `t:${other.n}`, label, text: `「${label}」的次數`, level: Number(other.level.value) });
      });
      return targets;
    }
    const syncUseOptions = () => traitRows.forEach(row => { (row.actionRows || []).forEach(action => action.syncUse()); row.stateEditor?.syncUse(); });

    function createRaceActionsEditor(row, value) {
      let actionSeq = Math.max(value.actionSeq || 0, ...(value.actions || []).map(action => action.n));
      row.actionRows = [];
      const section = element("section", "user-content-section user-subclass-actions");
      section.append(element("h3", "user-content-section__title", "跑團快捷按鈕（選填）"),
        element("p", "user-content-note", `每項特質最多 ${RACE_LIMITS.actionsPerTrait} 個按鈕，達到特質的取得等級後會出現在跑團「行動」頁對應的分頁。填寫骰式後，跑團說明會多一個擲骰按鈕；設定扣次數時，按鈕會改成「使用能力」，按下後先扣次數再擲骰。`));
      const list = element("div", "user-content-list");
      const addAction = element("button", "user-content-add", "＋ 新增快捷按鈕");
      addAction.type = "button";
      const limitNote = element("span", "user-content-note", `最多 ${RACE_LIMITS.actionsPerTrait} 個按鈕`);
      const tools = element("div", "user-content-tools");
      tools.append(addAction, limitNote);
      section.append(list, tools);
      const syncActionLimits = () => {
        row.actionRows.forEach((action, actionIndex) => { action.legend.textContent = `跑團快捷按鈕 ${actionIndex + 1}`; });
        addAction.disabled = row.actionRows.length >= RACE_LIMITS.actionsPerTrait;
        limitNote.hidden = !addAction.disabled;
      };
      function addActionRow(action = null, focus = false) {
        const index = nextIndex();
        const current = action || { n: ++actionSeq, mode: "action", label: row.name.value.trim().slice(0, LIMITS.name) };
        const fieldset = element("fieldset", "user-content-item user-content-item--action");
        const legend = element("legend", "user-content-item__legend");
        const mode = selectInput(`ur-action-mode-${index}`, Object.entries(ACTION_MODES), current.mode);
        const label = textInput(`ur-action-label-${index}`, current.label, LIMITS.name);
        const labelCounter = counter(label, () => LIMITS.name);
        const grid = element("div", "user-content-action-grid");
        grid.append(labeled("動作類型", mode), labeled("按鈕名稱", label, labelCounter.output));
        const use = selectInput(`ur-action-use-${index}`, [["", "不消耗"]], "");
        use.setAttribute("aria-label", "使用時消耗");
        attachFieldMessage(use);
        const unit = element("span", "user-content-choice-text");
        const useRow = element("div", "user-content-choice-row user-subclass-action-use");
        useRow.append(element("span", "user-content-choice-text", "使用時消耗"), use, unit, fieldMessages.get(use));
        let chosen = current.use ? (current.use.from === "self" ? "self" : `t:${current.use.n}`) : "";
        use.addEventListener("change", () => { chosen = use.value; syncUse(); });
        function syncUse() {
          const targets = useTargets(row);
          use.replaceChildren(new Option("不消耗", ""), ...targets.map(target => new Option(target.text, target.value)));
          if (chosen && !targets.some(target => target.value === chosen)) use.appendChild(new Option("（這項次數已不在，請改選）", chosen));
          use.value = chosen;
          unit.textContent = chosen ? "1 次" : "";
        }
        const dice = textInput(`ur-action-dice-${index}`, current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
        dice.spellcheck = false;
        dice.placeholder = "例如 1d8+{感知}";
        const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
        const dicePreview = element("p", "user-content-note user-content-dice-preview");
        dicePreview.id = `ur-action-dice-preview-${index}`;
        dicePreview.setAttribute("aria-live", "polite");
        dice.setAttribute("aria-describedby", `${dicePreview.id} ${dice.getAttribute("aria-describedby") || ""}`.trim());
        function updateDicePreview() {
          if (globalScope.UserFormulaEditor.dicePreview(dice, dicePreview)) return;
          const template = dice.value.trim();
          const parsed = template ? parseDiceTemplate(template, null) : null;
          dicePreview.classList.toggle("user-content-dice-preview--error", Boolean(parsed && !parsed.ok));
          if (!parsed) dicePreview.textContent = "不擲骰。";
          else if (!parsed.ok) dicePreview.textContent = parsed.error;
          else {
            const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(null));
            const skipped = describeSkippedDice(resolved.skipped);
            dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
              : resolved.reason === "missing" ? `目前會擲：角色卡沒有${nameWord(resolved.name, null)}，按下時不擲骰。`
                : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
          }
        }
        dice.addEventListener("input", updateDicePreview);
        dice.addEventListener("formula-preview", updateDicePreview);
        const diceField = labeled("骰式（選填）", dice, diceCounter.output);
        attachNameTips(diceField, dice, { kind: "dice" });
        diceField.appendChild(dicePreview);
        const remove = element("button", "user-content-item__remove", "移除這個按鈕");
        remove.type = "button";
        const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
        const condition = createModeConditionEditor({ id: `ur-action-${index}`, value: current.modeCondition, getModeSources,
          getLevel: () => Number(row.level.value), onModeChange: syncModes });
        const upgrades = createActionUpgradesEditor({ prefix: `ur-action-${index}-upgrade`, action: current, start: row.level,
          levelLabel: () => "角色幾級起生效" });
        const entry = { n: current.n, legend, mode, label, use, dice, syncUse, chosen: () => chosen, condition, upgrades,
          resolutionEditor, extras: extrasOf(action, ["n", "mode", "label", "dice", "use", "resolution", "modeCondition", "upgrades"]),
          useExtras: extrasOf(action?.use, ["from", "n"]) };
        remove.addEventListener("click", () => {
          upgrades.detach();
          row.actionRows = row.actionRows.filter(item => item !== entry);
          fieldset.remove();
          syncActionLimits();
          syncModes();
          addAction.focus();
        });
        fieldset.append(legend, grid, condition.box, useRow, diceField, resolutionEditor.element, upgrades.box, remove);
        condition.sync();
        list.appendChild(fieldset);
        row.actionRows.push(entry);
        syncUse();
        updateDicePreview();
        syncActionLimits();
        if (focus) mode.focus();
      }
      addAction.addEventListener("click", () => addActionRow(null, true));
      (value.actions || []).forEach(action => addActionRow(action));
      syncActionLimits();
      return {
        box: foldEditor(section, () => row.actionRows.length ? row.actionRows.length + " 個" : ""),
        nextSeq: () => actionSeq,
        read(flag) {
          const level = Number(row.level.value);
          return row.actionRows.map(entry => {
            const label = entry.label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
            if (!label) flag("按鈕名稱不能只有空白。", entry.label, !entry.label.value.length);
            const diceText = entry.dice.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
            if (diceText) {
              const parsed = globalScope.UserFormulaEditor.diceCheck(entry.dice) || parseDiceTemplate(diceText, null);
              if (!parsed.ok) flag(parsed.error, entry.dice);
            }
            const chosen = entry.chosen();
            const target = chosen ? useTargets(row).find(item => item.value === chosen) : null;
            if (chosen && !target) flag("這項次數已不在，請改選。", entry.use);
            else if (target && target.level > level) flag(`這項次數要到 ${target.level} 級才有，比這項特質（${level} 級）晚。`, entry.use);
            const use = !chosen ? null : chosen === "self" ? { from: "self" } : { from: "trait", n: Number(chosen.slice(2)) };
            return { n: entry.n, mode: entry.mode.value, label, ...(diceText ? { dice: diceText } : {}), ...(use ? { use: { ...use, ...entry.useExtras } } : {}),
              ...readResolutionField(entry.resolutionEditor, flag), ...entry.upgrades.read(flag), ...entry.condition.read(flag), ...entry.extras };
          });
        }
      };
    }

    const getModeSources = () => traitRows.filter(row => !row.condition.selected()).map(row => ({
      n: row.n, name: row.name.value.trim(), level: Number(row.level.value), items: row.optionEditor.modeItems()
    }));
    function syncModes() {
      const refs = new Set(traitRows.flatMap(row => [row.condition.selected(), ...row.spellEditor.modeReferences(), ...row.hintEditor.modeReferences(),
        ...row.actionRows.map(action => action.condition.selected())]));
      traitRows.forEach(row => {
        row.condition.sync();
        row.optionEditor.syncSheet(refs.has(row.n));
        row.spellEditor.syncModes();
        row.hintEditor.syncModes();
        row.actionRows.forEach(action => action.condition.sync());
      });
    }

    function addTraitRow(trait = null, open = false) {
      const index = nextIndex();
      const value = trait || { n: ++traitSeq, level: 1, name: "", text: "" };
      const details = element("details", "user-subclass-feature user-race-trait-row");
      details.open = open;
      const summary = element("summary");
      const title = element("span", "user-subclass-feature__title");
      const tools = element("span", "user-subclass-feature__tools");
      const iconButton = (text, label) => {
        const button = element("button", "user-content-icon-button", text);
        button.type = "button";
        button.setAttribute("aria-label", label);
        return button;
      };
      const up = iconButton("↑", "上移這項特質");
      const down = iconButton("↓", "下移這項特質");
      const remove = element("button", "user-content-item__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這項特質");
      tools.append(up, down, remove);
      summary.append(title, tools);
      const body = element("div", "user-subclass-feature__body");
      const level = selectInput(`ur-trait-level-${index}`, RACE_TRAIT_LEVELS.map(item => [String(item), `${item} 級`]), String(value.level));
      const name = textInput(`ur-trait-name-${index}`, value.name || "", LIMITS.name);
      const nameCounterOut = counter(name, () => LIMITS.name);
      const levelRow = element("div", "user-subclass-level-row");
      levelRow.append(labeled("取得等級", level), labeled("特質名稱", name, nameCounterOut.output));
      const text = textInput(`ur-trait-text-${index}`, value.text || "", RACE_LIMITS.traitText, { multiline: true });
      const textField = labeled("能力說明", text, null);
      const row = { n: value.n, details, title, up, down, remove, level, name, text, textCounter: null, extras: extrasOf(value, RACE_TRAIT_KEYS) };
      row.textCounter = counter(text, () => text.maxLength);
      textField.querySelector(".user-content-field__head").appendChild(row.textCounter.output);
      const grantKeysOf = () => row.grantEditor?.keys() || [];
      attachNameTips(textField, text, { kind: "text", grantKeys: grantKeysOf });
      const stateChoices = () => [["這項特質的狀態", row.stateEditor?.enabled.checked
        ? [[`${draftId}-t${row.n}`, (cleanToggleStateLabel(row.stateEditor.label.value) || "未命名狀態") + "中"]] : []], ...defaultStateChoices()];
      row.condition = createModeConditionEditor({ id: `ur-trait-${index}`, value: value.modeCondition, getLevel: () => Number(level.value),
        getModeSources: () => getModeSources().filter(source => source.n !== row.n), onModeChange: syncModes });
      row.hintEditor = createHintEditor({ prefix: "ur-trait-hint", nextIndex, value, tipsGrantKeys: grantKeysOf, stateChoices,
        modeOptions: { createModeConditionEditor, getModeSources, parentCondition: row.condition, onModeChange: syncModes }, getLevel: () => Number(level.value) });
      row.grantEditor = createGrantEditor({ prefix: `ur-t${index}`, nextIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
        grantLineText: "在種族頁顯示效果摘要",
        baseNote: "角色等級達到這項特質的取得等級才生效。", pickNote: "角色在角色能力的種族頁這項特質下方選。" });
      row.stateGrantEditor = createStateGrantEditor({ prefix: "ur-t" + index, nextIndex, value: value.stateGrants, stateChoices });
      row.optionEditor = createFeatureOptionEditor({ prefix: "ur", index, nextIndex, value, level,
        singleOnly: true, ownerLabel: "特質", onModeChange: syncModes });
      row.spellEditor = createSpellGrantEditor({ prefix: `ur-t${index}`, kind: "race", value, nextIndex, minLevel: () => Number(level.value) || 1,
        modeOptions: { createModeConditionEditor, getModeSources, onModeChange: syncModes },
        getLocalResources: () => useTargets(row),
        spellLineText: "在種族頁顯示「獲得的法術」那一行",
        noteText: "法術會列在法術頁，標示「特質名稱（種族名稱）」，不占準備名額。設成「玩家選」的法術和施法屬性，由角色在角色能力的種族頁這項特質下方挑選，自創法術也能選。" });
      row.resourceEditor = createRaceResourceEditor(row, value, index);
      row.stateEditor = createFeatureStateEditor({ prefix: `ur-state-${index}`, definition: value.state, ownerLabel: "種族",
        getLevel: () => Number(level.value), getTargets: () => row.resourceEditor.enabled.checked ? [{ value: "self", text: "這項特質的次數" }] : [],
        onStateChange() { row.stateGrantEditor.sync(); row.hintEditor.syncStates(); } });
      row.stateGrantEditor.sync();
      row.hintEditor.syncStates();
      row.actionsEditor = createRaceActionsEditor(row, value);
      row.syncTitle = () => {
        const nameText = name.value.trim();
        title.replaceChildren(nameText ? document.createTextNode(nameText) : element("small", "", "（還沒取名）"));
        if (Number(level.value) > 1) title.appendChild(element("small", "", `（${level.value} 級）`));
      };
      level.addEventListener("change", () => { row.syncTitle(); syncUseOptions(); syncModes(); });
      name.addEventListener("input", () => { row.syncTitle(); syncUseOptions(); syncModes(); });
      text.addEventListener("input", syncLimits);
      const move = offset => event => {
        event.preventDefault();
        const position = traitRows.indexOf(row);
        const target = position + offset;
        if (position < 0 || target < 0 || target >= traitRows.length) return;
        traitRows.splice(position, 1);
        traitRows.splice(target, 0, row);
        traitList.insertBefore(details, offset < 0 ? traitRows[target + 1].details : traitRows[target - 1].details.nextSibling);
        syncLimits();
        (offset < 0 ? up : down).focus();
      };
      up.addEventListener("click", move(-1));
      down.addEventListener("click", move(1));
      remove.addEventListener("click", event => {
        event.preventDefault();
        traitRows = traitRows.filter(item => item !== row);
        details.remove();
        syncLimits();
        syncUseOptions();
        syncModes();
        (traitRows[0]?.details.querySelector("summary") || addTrait).focus();
      });
      body.append(levelRow, textField, row.condition.box, row.optionEditor.box, row.hintEditor.box, row.grantEditor.box, row.spellEditor.box, row.resourceEditor.box, row.stateEditor.box, row.stateGrantEditor.box, row.actionsEditor.box);
      details.append(summary, body);
      traitList.appendChild(details);
      traitRows.push(row);
      syncModes();
      row.resourceEditor.sync();
      syncLimits();
      if (open) name.focus();
      return row;
    }
    addTrait.addEventListener("click", () => addTraitRow(null, true));

    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個種族");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmRaceDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const workState = createWorkStateEditor(existing?.workState);
    content.insertBefore(workState.box, deleteButton || null);
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);
    draft.traits.forEach(trait => addTraitRow(trait, false));
    if (!draft.traits.length) addTraitRow(null, false).details.open = true;
    syncUseOptions();

    const snapshot = () => JSON.stringify([traitRows.map(row => row.n), traitRows.map(row => row.optionEditor.snapshot()),
      Array.from(content.querySelectorAll(":is(input, select, textarea):not([data-formula-trial])"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照自訂子職的編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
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
      content.querySelectorAll(".user-subclass-feature[data-invalid]").forEach(item => item.removeAttribute("data-invalid"));
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    const errorSummary = createFieldErrorSummary(content, summaryLine);
    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const details = input.closest(".user-subclass-feature");
        if (details) {
          details.open = true;
          details.dataset.invalid = "true";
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
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const requireText = (input, value, blankMessage) => {
        if (value) return true;
        flag(blankMessage, input, !input.value.length);
        return false;
      };
      const name = stripControls(fields.name.value).trim();
      if (requireText(fields.name, name, "名稱不能只有空白。")) {
        if (!cleanRaceName(name)) flag(`名稱請填 1～${RACE_LIMITS.name} 字。`, fields.name);
        else if (builtinRaceNameList().includes(name)) flag("和內建種族同名，請換一個名稱。", fields.name);
        else if ((session.state.races || []).some(item => item.id !== existing?.id && item.name === name)) flag("資料庫裡已有同名的自創種族，請換一個名稱。", fields.name);
      }
      const creatureType = stripControls(fields.creatureType.value).trim();
      requireText(fields.creatureType, creatureType, "生物類型不能只有空白。");
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      if (intro.length > RACE_LIMITS.intro) flag(`介紹最多 ${RACE_LIMITS.intro} 字。`, fields.intro);
      const sizes = fields.sizes.filter(check => check.input.checked).map(check => check.input.value);
      if (!sizes.length) flag("請至少勾選一種體型。", fields.sizes[0].input);
      const used = textUsed();
      if (used > RACE_LIMITS.raceText && traitRows[0]) flag(`說明合計已達 ${RACE_LIMITS.raceText} 字（目前 ${used} 字），請縮短說明。`, traitRows[0].text);
      const traits = traitRows.map(row => {
        const traitName = stripControls(row.name.value).trim();
        requireText(row.name, traitName, "名稱不能只有空白。");
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        requireText(row.text, text, "說明不能只有空白。");
        const trait = { n: row.n, level: Number(row.level.value), name: traitName, text, ...row.extras, ...row.hintEditor.read(flag, stripControls) };
        const grants = row.grantEditor.read(flag, base?.traits.find(item => item.n === row.n)?.grants);
        if (Object.keys(grants).length) trait.grants = grants;
        const stateGrants = row.stateGrantEditor.read(flag);
        if (stateGrants.length) trait.stateGrants = stateGrants;
        if (!row.grantEditor.showGrantLine.checked) trait.hideGrantLine = true;
        const set = row.optionEditor.read(flag, []);
        if (set) trait.optionSet = set;
        else if (row.optionEditor.issuedSequence()) trait.optionSetSeq = row.optionEditor.issuedSequence();
        Object.assign(trait, row.condition.read(flag), row.spellEditor.read(flag));
        const resource = row.resourceEditor.read(flag);
        if (resource) trait.resource = resource;
        const definition = row.stateEditor.read(flag);
        if (definition) trait.state = definition;
        const actions = row.actionsEditor.read(flag);
        if (actions.length) trait.actions = actions;
        if (row.actionsEditor.nextSeq() > 0) trait.actionSeq = row.actionsEditor.nextSeq();
        return trait;
      });
      if (errors.length) return showErrors(errors);
      const race = normalizeRace(formulas.save({ ...extrasOf(existing, RACE_KEYS), id: draftId, name, nameEn: fields.nameEn.value, creatureType, sizes: RACE_SIZES.filter(size => sizes.includes(size)),
        speed: Number(fields.speed.value), ...(Number(fields.darkvision.value) ? { darkvision: Number(fields.darkvision.value) } : {}),
        ...(fields.originFeatChoice.input.checked ? { originFeatChoice: true } : {}),
        ...(intro ? { intro } : {}), ...(traitSeq > 0 ? { traitSeq } : {}), traits }));
      return race || fail("種族資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (races = session.state.races || []) => {
      if (!base) return null;
      const stored = races.find(item => item.id === base.id);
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
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個種族剛在其他分頁刪除了" : "這個種族剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存種族」時會再詢問你要放棄這裡的修改，還是${deleted ? "重新儲存" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個種族已在其他分頁刪除，要怎麼處理？" : "這個種族已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄這次修改：關掉這個視窗，不留下這個種族。\n重新儲存：用這裡的內容重新儲存。\n\n按 ✕ 回到編輯。`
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
        title: existing ? "編輯自創種族" : "新增自創種族",
        variant: "user-race-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存種族",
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
            return fail(raceWriteFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const race = readDraft();
          if (!race || !workState.apply(race)) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.races);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshRaceSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitRace(race, { expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(raceWriteFailureMessage(written));
          if (!existing) globalScope.AppDialog.notify(`已儲存「${race.name}」。可在角色卡的種族選單中選用。`, { tone: "success" });
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時目前角色的種族改回「待選」、體型清掉（21.24）；特質選的值留在存檔裡（作品加回來就恢復）。
      const removed = await commitRace(existing, { remove: true });
      if (removed.ok) {
        const select = document.getElementById("race");
        if (select?.value === existing.id) {
          select.value = "";
          globalScope.setCharacterSize?.("");
          select.dispatchEvent(new Event("change", { bubbles: true }));
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創種族「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(raceWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  async function confirmBackgroundDelete(background, trigger) {
    const restore = DELETE_RESTORE_TEXT;
    const message = backgroundInUse(background.id)
      ? `目前角色正在使用「${background.name}」。刪除後，角色的背景會改回「待選」，角色卡也無法再選用這個作品。${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創背景「${background.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function backgroundWriteFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創背景已達上限（${ADD_LIMITS.backgrounds} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 起源專長的選項：內建在前，自創專長收進最後一組「自創專長」（選單文字照全站的專長標籤）。
  function originFeatOptions() {
    return Object.entries(globalScope.getAllFeatRules?.() || {}).filter(([, rules]) => rules.type === "origin")
      .map(([id, rules]) => ({ value: id, label: globalScope.getFeatText?.(id)?.label || id, user: rules.source === "user" }));
  }

  // 編輯（backgroundId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。入口只在「自創房規資料庫」總覽（21.6）。
  async function openBackgroundEditor(backgroundId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok") return false;
    const existing = backgroundId ? (session.state.backgrounds || []).find(background => background.id === backgroundId) || null : null;
    if (backgroundId && !existing) return false;
    if (!existing && (session.state.backgrounds || []).length >= ADD_LIMITS.backgrounds) return false;
    // abilities、feat、tool 沒有寫代表作者不提供。新作品先照 2024 的樣子開著。
    const draft = existing ? copyState(existing) : { name: "", abilities: [], feat: { id: "" }, skills: ["", ""], tool: { fixed: "" }, equipmentA: "" };
    const base = existing ? copyState(existing) : null;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};

    const content = element("div", "user-content-form user-subclass-form user-background-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.appendChild(notice);

    // 名稱、介紹：舊資料的介紹與裝備 (A) 可能超過現在的上限，輸入框放寬到原本的長度（儲存時才要改短）。
    const nameAllowance = Array.from(draft.name).length - Array.from(nameBase(draft.name)).length;
    fields.name = textInput("ub-name", draft.name, BACKGROUND_LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => BACKGROUND_LIMITS.name + nameAllowance);
    const nameRow = element("div", "user-content-name-row");
    nameRow.appendChild(labeled("背景名稱", fields.name, nameCounter.output));
    const introLimit = Math.max(BACKGROUND_LIMITS.intro, (draft.intro || "").length);
    fields.intro = textInput("ub-intro", draft.intro || "", introLimit, { multiline: true });
    const introCounter = counter(fields.intro, () => BACKGROUND_LIMITS.intro);
    const introField = labeled("背景介紹（選填）", fields.intro, introCounter.output);
    introField.appendChild(element("p", "user-content-note", "顯示在背景頁最下方，可以換行。"));
    content.append(nameRow, englishNameField(fields, draft), introField);

    // 可以整段關掉的部分。收起時欄位與已填的內容都還在，打開就回來。
    const optionalPart = (box, id, checked, text, offText) => {
      const toggle = compactCheck(id, "on", checked, text);
      const body = element("div", "user-background-optional");
      const off = element("p", "user-content-note", offText);
      const sync = () => { body.hidden = !toggle.input.checked; off.hidden = toggle.input.checked; };
      toggle.input.addEventListener("change", sync);
      sync();
      box.append(toggle.label, body, off);
      return { toggle: toggle.input, body };
    };
    // 屬性：勾 3 項。
    const abilityBox = element("fieldset", "user-content-box user-content-compact user-background-abilities");
    abilityBox.appendChild(element("legend", "", "屬性（選 3 項）"));
    const abilityPart = optionalPart(abilityBox, "ub-has-abilities", Boolean(draft.abilities), "提供屬性加值", "角色的購點與擲骰畫面不會出現背景加值。");
    fields.abilities = ABILITIES.map(([id, label]) => compactCheck(`ub-ability-${id}`, id, Boolean(draft.abilities?.includes(id)), label));
    const abilityTicks = element("div", "user-content-ticks");
    abilityTicks.append(...fields.abilities.map(check => check.label));
    attachFieldMessage(fields.abilities[0].input);
    abilityPart.body.append(abilityTicks, fieldMessages.get(fields.abilities[0].input), element("p", "user-content-note", "角色可以把 +2／+1 或 +1／+1／+1 分配在這三項。"));
    content.appendChild(abilityBox);

    // 熟練：技能兩格；工具 0～2 項，每項一個下拉（不提供、自填名稱、「讓玩家選一種」，再照工具分類列出各種工具）。
    const proficiencyBox = element("fieldset", "user-content-box user-content-compact user-background-proficiencies");
    proficiencyBox.appendChild(element("legend", "", "熟練"));
    const skillOptions = [["", "請選擇"], ...Object.keys(globalScope.CharacterSkillAbilities || {}).map(skill => [skill, skill])];
    fields.skills = [0, 1].map(index => {
      const select = selectInput(`ub-skill-${index + 1}`, skillOptions, draft.skills[index] || "");
      select.setAttribute("aria-label", `技能熟練 ${index + 1}`);
      attachFieldMessage(select);
      return select;
    });
    const skillLine = compactLine("技能", ...fields.skills);
    fields.skills.forEach(select => skillLine.line.appendChild(fieldMessages.get(select)));
    const draftTools = draft.tool ? [].concat(draft.tool) : [];
    const toolNote = element("p", "user-content-note", "玩家在技能頁的工具列自行選擇。");
    const syncToolLines = () => {
      toolNote.hidden = !fields.tools.some(field => field.select.value.startsWith("choose:"));
      fields.tools.forEach(field => { field.nameLine.hidden = field.select.value !== "custom"; });
    };
    fields.tools = [0, 1].map(index => {
      const tool = draftTools[index];
      const label = index ? "第 2 項工具熟練" : "工具熟練";
      const select = selectInput(index ? "ub-tool-2" : "ub-tool", index ? [["", "不提供第 2 項"]] : [["", "請選擇"], ["none", "不提供工具"]], "");
      select.setAttribute("aria-label", label);
      select.appendChild(new Option("自填名稱", "custom"));
      const chooseGroup = document.createElement("optgroup");
      chooseGroup.label = "讓玩家選一種";
      BACKGROUND_TOOL_GROUPS.forEach(groupId => {
        const group = toolGroupOf(groupId);
        if (group) chooseGroup.appendChild(new Option(`任選一種${group.label}`, `choose:${groupId}`));
      });
      select.appendChild(chooseGroup);
      (globalScope.ToolProficiencyCatalog?.groups || []).forEach(group => {
        const optgroup = document.createElement("optgroup");
        optgroup.label = group.label;
        group.options.forEach(option => optgroup.appendChild(new Option(option, option)));
        select.appendChild(optgroup);
      });
      select.value = tool?.chooseFrom ? `choose:${tool.chooseFrom}` : tool?.name !== undefined ? "custom"
        : tool?.fixed || (!index && existing && !tool ? "none" : "");
      attachFieldMessage(select);
      const line = compactLine(index ? "工具 2" : "工具", select);
      line.line.appendChild(fieldMessages.get(select));
      const input = textInput(`ub-tool-name-${index + 1}`, tool?.name || "", BACKGROUND_LIMITS.toolName);
      input.placeholder = "例：陸上載具";
      input.setAttribute("aria-label", `${label}的自填名稱`);
      attachFieldMessage(input);
      const name = compactLine("名稱", input);
      name.line.appendChild(fieldMessages.get(input));
      select.addEventListener("change", syncToolLines);
      return { select, input, line: line.line, nameLine: name.line };
    });
    syncToolLines();
    proficiencyBox.append(skillLine.line, ...fields.tools.flatMap(field => [field.line, field.nameLine]), toolNote);
    content.appendChild(proficiencyBox);

    // 語言：和種族特質同一套給予介面，背景只給語言。
    let grantSequence = 0;
    const languageEditor = createGrantEditor({ prefix: "user-background", nextIndex: () => ++grantSequence, grants0: draft.grants || {},
      legend: "語言（選填）", addLabel: "＋ 給予語言", allowGrant: key => key === "languages", pickNote: "角色在角色能力的背景頁選。", inline: true, noGrantLine: true });
    const languageSnapshot = () => JSON.stringify(Array.from(languageEditor.box.querySelectorAll("input, select"),
      control => [control.id, control.type === "checkbox" ? control.checked : control.value]));
    const initialLanguages = languageSnapshot();
    content.appendChild(languageEditor.box);

    // 起源專長：只列起源專長；魔法學徒多一行預設法術列表。原本的專長找不到時列一個停用的「找不到」並選著（儲存時要改選）。
    const featBox = element("fieldset", "user-content-box user-content-compact user-background-feat");
    featBox.appendChild(element("legend", "", "起源專長"));
    fields.feat = selectInput("ub-feat", [["", "請選擇"]], "");
    fields.feat.setAttribute("aria-label", "起源專長");
    globalScope.appendUserGroupedOptions?.(fields.feat, originFeatOptions(), "feat");
    if (draft.feat?.id && !Array.from(fields.feat.options).some(option => option.value === draft.feat.id)) {
      const missing = new Option(FEAT_ID_PATTERN.test(draft.feat.id) ? "找不到的自創專長" : `找不到的專長「${draft.feat.id}」`, draft.feat.id);
      missing.disabled = true;
      fields.feat.appendChild(missing);
    }
    fields.feat.value = draft.feat?.id || "";
    attachFieldMessage(fields.feat);
    const featLine = compactLine("專長", fields.feat);
    featLine.line.appendChild(fieldMessages.get(fields.feat));
    fields.spellList = selectInput("ub-spell-list", [["", "不指定（玩家選）"], ...Object.entries(BACKGROUND_SPELL_LISTS)], draft.feat?.spellList || "");
    fields.spellList.setAttribute("aria-label", "預設法術清單");
    const spellLine = compactLine("預設法術清單", fields.spellList);
    spellLine.line.classList.add("user-content-line--inline");
    const spellNote = element("p", "user-content-note", "玩家可以在專長列改選，戲法與法術也在那裡選。");
    const featNote = element("p", "user-content-note", "專長裡要玩家選的項目（法術、技能…），角色在數值頁的專長列選。");
    const syncFeatLines = () => {
      const magic = fields.feat.value === MAGIC_INITIATE_ID();
      spellLine.line.hidden = !magic;
      spellNote.hidden = !magic;
      featNote.hidden = magic;
    };
    fields.feat.addEventListener("change", syncFeatLines);
    syncFeatLines();
    const featPart = optionalPart(featBox, "ub-has-feat", Boolean(draft.feat), "提供起源專長", "角色選這個背景時不會取得專長。");
    featPart.body.append(featLine.line, spellLine.line, spellNote, featNote);
    content.appendChild(featBox);

    // 起始裝備：(A) 文字；(B) 固定 50 金幣（和 (A) 同樣排法）。
    const equipmentBox = element("fieldset", "user-content-box user-background-equipment");
    equipmentBox.appendChild(element("legend", "", "起始裝備（A、B 二擇一）"));
    const equipmentLimit = Math.max(BACKGROUND_LIMITS.equipmentA, draft.equipmentA.length);
    fields.equipmentA = textInput("ub-equipment-a", draft.equipmentA, equipmentLimit, { multiline: true });
    const equipmentCounter = counter(fields.equipmentA, () => BACKGROUND_LIMITS.equipmentA);
    const goldField = element("div", "user-content-field user-background-gold");
    const goldHead = element("div", "user-content-field__head");
    goldHead.appendChild(element("span", "", `(B) ${BACKGROUND_GOLD_B} 金幣`));
    goldField.appendChild(goldHead);
    equipmentBox.append(labeled("(A) 裝備與金幣", fields.equipmentA, equipmentCounter.output), goldField,
      element("p", "user-content-note", "(A) 的物品總價不超過 50 金幣，剩下的寫成金幣；不能有軍用武器和護甲。"),
      element("p", "user-content-note", "角色選 (A) 時，物品要自己加進物品欄。"));
    content.appendChild(equipmentBox);

    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個背景");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmBackgroundDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const workState = createWorkStateEditor(existing?.workState);
    content.insertBefore(workState.box, deleteButton || null);
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify(Array.from(content.querySelectorAll("input, select, textarea"),
      control => [control.id, control.type === "checkbox" ? control.checked : control.value]));
    const initialSnapshot = snapshot();

    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
    }
    function clearErrors() {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      if (target?.closest?.(".user-background-abilities")) clearFieldError(fields.abilities[0].input);
      // 語言的錯誤標在那一行的某一格，改同一行的任何一格就清掉。
      target?.closest?.(".user-content-grant")?.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
    }));
    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input }) => {
        input.setAttribute("aria-invalid", "true");
        setFieldMessage(input, message, "error");
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      if (fieldErrors.length) grantExpanders.get(fieldErrors[0].input.closest(".user-content-grant"))?.();
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("請填背景名稱。", fields.name);
      else if (!cleanBackgroundName(name)) flag(`名稱請填 1～${BACKGROUND_LIMITS.name} 字。`, fields.name);
      else if (builtinBackgroundNameList().includes(name)) flag("和內建背景同名，請換一個名稱。", fields.name);
      else if ((session.state.backgrounds || []).some(item => item.id !== existing?.id && item.name === name)) flag("資料庫裡已有同名的自創背景，請換一個名稱。", fields.name);
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      if (intro.length > BACKGROUND_LIMITS.intro) flag(`介紹最多 ${BACKGROUND_LIMITS.intro} 字。`, fields.intro);
      let abilities;
      if (abilityPart.toggle.checked) {
        const ticked = fields.abilities.filter(check => check.input.checked).map(check => check.input.value);
        if (ticked.length !== 3) flag(`請剛好勾選 3 項屬性（目前勾選了 ${ticked.length} 項）。`, fields.abilities[0].input);
        // 勾的沒變時保留原本的順序。
        const unchanged = draft.abilities?.length === 3 && ticked.every(id => draft.abilities.includes(id));
        abilities = unchanged ? draft.abilities : ABILITIES.map(([id]) => id).filter(id => ticked.includes(id));
      }
      const skills = fields.skills.map(select => select.value);
      fields.skills.forEach((select, index) => {
        if (!select.value) flag("請選擇技能。", select);
        else if (index === 1 && skills[0] === skills[1]) flag("兩項技能不能相同。", select);
      });
      if (!fields.tools[0].select.value) flag("請選擇工具。", fields.tools[0].select);
      const tools = fields.tools.map(({ select, input }) => {
        const value = select.value;
        if (!value || value === "none") return null;
        if (value.startsWith("choose:")) return { tool: { chooseFrom: value.slice("choose:".length) }, field: select };
        if (value !== "custom") return { tool: { fixed: value }, field: select };
        const toolName = stripControls(input.value).trim();
        if (!toolName) flag("請填工具名稱。", input);
        else if (Array.from(toolName).length > BACKGROUND_LIMITS.toolName) flag(`名稱請填 1～${BACKGROUND_LIMITS.toolName} 字。`, input);
        else if (globalScope.ToolProficiencyCatalog?.isTool(toolName)) flag(`清單裡已經有「${toolName}」，請直接從選單選。`, input);
        return { tool: { name: toolName }, field: input };
      }).filter(Boolean);
      if (tools.length === 2 && JSON.stringify(tools[0].tool) === JSON.stringify(tools[1].tool)) flag("兩項工具不能相同。", tools[1].field);
      const featId = featPart.toggle.checked ? fields.feat.value : "";
      if (featPart.toggle.checked) {
        if (!featId) flag("請選擇起源專長。", fields.feat);
        else if (globalScope.getFeatRules?.(featId)?.type !== "origin") flag("原本的起源專長找不到了，請改選一個。", fields.feat);
      }
      // 沒動過語言時原樣保留。
      const grants = languageSnapshot() === initialLanguages ? draft.grants : languageEditor.read(flag, draft.grants);
      const equipmentA = stripControls(fields.equipmentA.value.replace(/\r\n?/gu, "\n")).trim();
      if (!equipmentA) flag("請填裝備 (A) 的內容。", fields.equipmentA);
      else if (equipmentA.length > BACKGROUND_LIMITS.equipmentA) flag(`裝備 (A) 最多 ${BACKGROUND_LIMITS.equipmentA} 字。`, fields.equipmentA);
      if (errors.length) return showErrors(errors);
      const spellList = featId === MAGIC_INITIATE_ID() ? fields.spellList.value : "";
      const feat = featId ? { ...extrasOf(existing?.feat, ["id", "spellList"]), id: featId, ...(spellList ? { spellList } : {}) } : null;
      // 一項工具存成物件，兩項存成陣列。
      const tool = tools.length > 1 ? tools.map(entry => entry.tool) : tools[0]?.tool;
      const background = normalizeBackground({ ...extrasOf(existing, BACKGROUND_KEYS), id: existing?.id || createBackgroundId(), name, nameEn: fields.nameEn.value, ...(intro ? { intro } : {}),
        ...(abilities ? { abilities } : {}), ...(feat ? { feat } : {}), skills, ...(tool ? { tool } : {}),
        ...(grants && Object.keys(grants).length ? { grants } : {}), equipmentA });
      return background || fail("背景資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (backgrounds = session.state.backgrounds || []) => {
      if (!base) return null;
      const stored = backgrounds.find(item => item.id === base.id);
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
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個背景剛在其他分頁刪除了" : "這個背景剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存背景」時會再詢問你要放棄這裡的修改，還是${deleted ? "重新儲存" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個背景已在其他分頁刪除，要怎麼處理？" : "這個背景已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄這次修改：關掉這個視窗，不留下這個背景。\n重新儲存：用這裡的內容重新儲存。\n\n按 ✕ 回到編輯。`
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
    let saved = null;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創背景" : "新增自創背景",
        variant: "user-background-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
          syncNotice();
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存背景",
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
            return fail(backgroundWriteFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const background = readDraft();
          if (!background || !workState.apply(background)) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.backgrounds);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshBackgroundSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitBackground(background, { expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(backgroundWriteFailureMessage(written));
          saved = background;
          if (!existing) globalScope.AppDialog.notify(`已儲存「${background.name}」。可在角色卡的背景選單中選用。`, { tone: "success" });
          return true;
        }
      });
    } finally {
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome === true) {
      result = "saved";
      // 目前角色用的背景原地改了：比照玩家重選一次（技能自動勾選照新的技能換，背景選擇記憶不動）。
      const select = typeof document === "undefined" ? null : document.getElementById("background");
      if (saved && select?.value === saved.id) {
        const change = new Event("change", { bubbles: true });
        change.dndCharacterSelectionCommitted = true;
        select.dispatchEvent(change);
      }
    } else if (outcome === "delete" && existing) {
      // 刪除時目前角色的背景改回「待選」（21.35 #17）；背景帶來的專長列跟著拿掉。
      const removed = await commitBackground(existing, { remove: true });
      if (removed.ok) {
        const select = document.getElementById("background");
        if (select?.value === existing.id) {
          select.value = "";
          select.dispatchEvent(new Event("change", { bubbles: true }));
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創背景「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(backgroundWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  return Object.freeze({ raceInUse, openRaceEditor, openBackgroundEditor });
};
