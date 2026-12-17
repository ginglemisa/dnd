"use strict";

// 編輯給予法術與施法費用。
const createUserEditorSpells = ({
  globalScope,
  kinds: {
    MAX_LEVEL, ABILITIES, SPELL_CLASS_LABELS, SPELL_CLASS_IDS, SPELL_LEVEL_LABELS, SPELL_SCHOOL_IDS,
    GRANTED_SPELL_USES, GRANTED_SPELL_MAX, GRANTED_SPELL_ROW_KEYS, grantUsesSlotsByDefault, SPELL_PICK_KEYS,
    SPELL_ABILITY_DEFAULT_CHOICES, isUserSpellId
  },
  common: { extrasOf },
  effects: { element, spellResourceChoices, missingSpellResource, grantedSpellName },
  fields: {
    foldEditor,
    fieldMessages, attachFieldMessage, numberInput, selectInput, choice, compactCheck, compactLine
  }
}) => {
  /**
   * 指定法術的欄位（21.27 第 23 項）：顯示選的法術「迷蹤步　二環　［更換］」，按鈕開「選擇法術」視窗（spellbook.js 的 openSpellChooser：搜尋、環階篩選）。
   * 值放在隱藏的 input（.value 與 change 事件照下拉的用法）；allowEmpty 時多一個「不給法術」。錯誤訊息掛在按鈕上（button 有 attachFieldMessage）。
   */
  function spellChooserField(id, value, { allowEmpty = false, label = "法術", spells = null } = {}) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.id = id;
    input.value = value || "";
    input.dataset.stateTransient = "true";
    const root = element("span", "user-content-spell-picked");
    const name = element("span", "user-content-spell-picked__name");
    const ring = element("small", "user-content-spell-picked__ring");
    const button = element("button", "user-content-spell-picked__change");
    button.type = "button";
    button.id = `${id}-choose`;
    attachFieldMessage(button);
    const clear = allowEmpty ? element("button", "user-content-spell-picked__change user-content-spell-picked__clear", "不提供法術") : null;
    if (clear) clear.type = "button";
    const render = () => {
      const spellId = input.value;
      const spell = spellId ? globalScope.SpellCatalog?.getSpell?.(spellId) : null;
      name.textContent = spellId ? grantedSpellName(spellId) : allowEmpty ? "不提供法術" : "還沒選法術";
      ring.textContent = spell ? SPELL_LEVEL_LABELS[spell.level] || "" : "";
      button.textContent = spellId ? "更換" : "選擇法術";
      button.setAttribute("aria-label", spellId ? `更換${label}（目前：${name.textContent}）` : `選擇${label}`);
      if (clear) clear.hidden = !spellId;
      root.classList.toggle("is-empty", !spellId);
    };
    const set = spellId => {
      if (spellId === input.value) return;
      input.value = spellId;
      render();
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    button.addEventListener("click", async () => {
      const picked = await globalScope.Spellbook?.openSpellChooser?.({ title: `選擇${label}`, value: input.value, trigger: button,
        ...(typeof spells === "function" ? { spells: spells() } : {}) });
      if (picked) set(picked);
    });
    clear?.addEventListener("click", () => { set(""); button.focus(); });
    root.append(input, name, ring, button, ...(clear ? [clear] : []));
    render();
    return { root, input, button, message: fieldMessages.get(button), render };
  }



  function spellPaymentFields(id, row, slots, getLocalResources = () => []) {
    const resource = selectInput(`${id}-resource`, row?.resourceKey ? [[row.resourceKey, "讀取資源中"]] : [], row?.resourceKey || "");
    resource.setAttribute("aria-label", "消耗哪種資源");
    attachFieldMessage(resource);
    const cost = numberInput(`${id}-resource-cost`, row?.resourceCost || 1, 1, 999);
    cost.setAttribute("aria-label", "每次消耗");
    attachFieldMessage(cost);
    const summary = element("p", "user-content-note user-spell-payment__summary");
    summary.setAttribute("aria-live", "polite");
    const { line } = compactLine("消耗哪種資源", resource, fieldMessages.get(resource),
      element("span", "user-content-choice-text", "每次消耗"), cost, fieldMessages.get(cost), summary);
    line.classList.add("user-spell-payment");
    let options;
    const describe = () => {
      const selected = options?.get(resource.value);
      const amount = Number(cost.value);
      summary.textContent = !resource.value ? "" : !selected ? missingSpellResource : !cost.value || !cost.validity.valid ? ""
        : `每次消耗 ${amount} ${selected.unit}${selected.label}${!slots.label.hidden && slots.input.checked ? "，或改用法術位。兩者擇一。" : "。"}`;
      summary.hidden = !summary.textContent;
    };
    const refresh = () => {
      const selected = resource.value;
      options = spellResourceChoices(getLocalResources());
      resource.replaceChildren(new Option("請選擇資源", ""), ...[...options].map(([key, choice]) => new Option(choice.text, key)));
      if (selected && !options.has(selected)) resource.appendChild(new Option("找不到原本指定的資源", selected));
      resource.value = selected;
      describe();
    };
    resource.addEventListener("focus", refresh);
    resource.addEventListener("change", describe);
    cost.addEventListener("input", describe);
    slots.input.addEventListener("change", describe);
    return { line, show(visible, useContainer) {
      line.hidden = !visible;
      if (visible) {
        summary.before(slots.label);
        Promise.resolve().then(refresh);
      } else useContainer.appendChild(slots.label);
    }, read(flag) {
      const amount = Number(cost.value);
      if (!resource.value) flag("請選擇要消耗的資源。", resource);
      if (!Number.isInteger(amount) || amount < 1 || amount > 999) flag("每次消耗量須為 1 至 999 的整數。", cost);
      return { resourceKey: resource.value, resourceCost: amount };
    } };
  }

  /**
   * 「給予法術（選填）」區塊（5b；自訂專長、子職能力、種族特質共用）：施法屬性一行、每列一個法術（取得、法術［指定／玩家選］、玩家選的篩選、施放）、＋新增法術。
   * kind：feat｜subclass｜race（決定標題、預設、上限與說明）；value 是那一處現在的 spells／spellSeq／spellAbility；
   * minLevel() 是列的取得等級下限（子職能力、種族特質目前的等級）。read(flag) 回傳 { spells?, spellSeq?, spellAbility? }。
   */
  // poolBlocked：外面另有合計上限時（選項庫整個庫的給予法術 20 列）回傳停用的原因（空字串＝可以新增）；onRowsChange：列數改了時通知。
  function createSpellGrantEditor({ prefix, kind, value = {}, nextIndex, minLevel = () => 1, noteText = "", poolBlocked = () => "", onRowsChange = null,
    getLocalResources = () => [], modeOptions,
    spellLineText = "在角色卡顯示「獲得的法術」那一行" }) {
    const subclass = kind === "subclass";
    const classFeature = kind === "class" || subclass;
    const limit = () => classFeature && (modeOptions?.getFeatureMode?.() || rows.some(row => row.condition?.selected()))
      ? GRANTED_SPELL_MAX.conditionalFeature : GRANTED_SPELL_MAX[kind];
    const box = element("fieldset", "user-content-box user-content-compact user-content-spell-grants");
    box.appendChild(element("legend", "", subclass ? "子職法術（選填）" : "獲得的法術（選填）"));
    let seq = Math.max(value.spellSeq || 0, ...(value.spells || []).map(row => row.n));
    const rows = [];
    const levelUnit = classFeature ? "職業" : kind === "option" ? "" : "角色";

    // 施法屬性：角色卡的／讓玩家選（勾 2～6 個）／固定。預設：專長、種族讓玩家選智感魅；子職用角色卡的。
    // 既有作品省略施法屬性時，角色端沿用角色卡。新作品才套用編輯器的預設選項。
    const implicitSheet = value.spells?.length && !value.spellAbility;
    const ability0 = value.spellAbility || (implicitSheet || classFeature ? { kind: "sheet" } : { kind: "choose", from: [...SPELL_ABILITY_DEFAULT_CHOICES] });
    const abilityName = `${prefix}-spell-ability`;
    const sheetChoice = choice("radio", { name: abilityName, id: `${abilityName}-sheet`, value: "sheet", checked: ability0.kind === "sheet",
      text: classFeature ? "使用職業的施法屬性" : "角色卡的施法屬性" });
    const chooseChecks = element("span", "user-content-abilities user-content-spell-grants__abilities");
    const chooseInputs = ABILITIES.map(([id, label]) => {
      const check = choice("checkbox", { id: `${abilityName}-from-${id}`, value: id, checked: ability0.kind === "choose" ? ability0.from.includes(id) : SPELL_ABILITY_DEFAULT_CHOICES.includes(id), text: label });
      chooseChecks.appendChild(check.row);
      return check.input;
    });
    const chooseChoice = choice("radio", { name: abilityName, id: `${abilityName}-choose`, value: "choose", checked: ability0.kind === "choose", text: "讓玩家選：", extra: [chooseChecks] });
    const fixedSelect = selectInput(`${abilityName}-fixed-ability`, ABILITIES, ability0.kind === "fixed" ? ability0.ability : "cha");
    fixedSelect.setAttribute("aria-label", "固定的施法屬性");
    const fixedChoice = choice("radio", { name: abilityName, id: `${abilityName}-fixed`, value: "fixed", checked: ability0.kind === "fixed", text: "固定：", extra: [fixedSelect] });
    attachFieldMessage(chooseChoice.input);
    const abilityTicks = element("div", "user-content-ticks user-content-ticks--stack");
    abilityTicks.append(sheetChoice.row, chooseChoice.row, fixedChoice.row);
    const abilityLine = compactLine("施法屬性", abilityTicks, fieldMessages.get(chooseChoice.input));
    const abilityKind = () => [sheetChoice, chooseChoice, fixedChoice].find(item => item.input.checked)?.input.value || "sheet";
    const syncAbility = () => {
      chooseInputs.forEach(input => { input.disabled = abilityKind() !== "choose"; });
      fixedSelect.disabled = abilityKind() !== "fixed";
    };
    [sheetChoice, chooseChoice, fixedChoice].forEach(item => item.input.addEventListener("change", syncAbility));
    box.appendChild(abilityLine.line);

    const list = element("div", "user-content-spell-grants__rows");
    box.appendChild(list);
    const add = element("button", "user-content-add user-content-spell-grants__add");
    add.type = "button";
    const note = element("p", "user-content-note", noteText);
    // 角色卡要不要顯示「給予法術：」那一行（預設顯示；不顯示時作品寫 hideSpellLine: true，同「給予」那一格）。
    const showSpellLine = choice("checkbox", { id: `${prefix}-show-spell-line`, checked: value.hideSpellLine !== true, text: spellLineText });
    box.append(add, note, showSpellLine.row);

    // 新列沿用取得時或 2～20 級，匯入的列可保留明列的 1 級。
    const levelOptions = original => [["", kind === "feat" ? "專長取得時" : classFeature ? "取得這項能力時" : kind === "option" ? "選這個選項時" : "取得這項特質時"],
      ...(original === 1 ? [["1", `${levelUnit} 1 級起`.trim()]] : []),
      ...Array.from({ length: MAX_LEVEL - 1 }, (_, index) => [String(index + 2), `${levelUnit} ${index + 2} 級起`.trim()])];
    const ringOptions = SPELL_LEVEL_LABELS.map((label, ring) => [String(ring), ring === 0 ? "戲法" : label]);
    const schoolEntries = Object.entries(SPELL_SCHOOL_IDS);

    // 「任何／不限」和個別項目互斥：勾了個別項目就取消「任何」，全部取消時回到「任何」。
    function chipGroup(idPrefix, anyLabel, entries, selected) {
      const wrap = element("span", "user-content-abilities user-content-spell-grants__chips");
      const any = choice("checkbox", { id: `${idPrefix}-any`, value: "", checked: !selected?.length, text: anyLabel });
      wrap.appendChild(any.row);
      const inputs = entries.map(([id, label]) => {
        const check = choice("checkbox", { id: `${idPrefix}-${id}`, value: id, checked: Boolean(selected?.includes(id)), text: label });
        wrap.appendChild(check.row);
        return check.input;
      });
      any.input.addEventListener("change", () => {
        if (any.input.checked) inputs.forEach(input => { input.checked = false; });
        else if (!inputs.some(input => input.checked)) any.input.checked = true;
      });
      inputs.forEach(input => input.addEventListener("change", () => { any.input.checked = !inputs.some(item => item.checked); }));
      return { wrap, any: any.input, inputs, read: () => inputs.filter(input => input.checked).map(input => input.value) };
    }

    function addRow(row = null, focus = false) {
      const index = nextIndex();
      const n = row?.n || ++seq;
      const id = `${prefix}-spell-${index}`;
      const wrap = element("div", "user-content-spell-row");
      const level = selectInput(`${id}-level`, levelOptions(row?.level), row?.level ? String(row.level) : "");
      const condition = modeOptions?.createModeConditionEditor({ ...modeOptions, id: id + "-condition",
        value: row?.modeCondition, getLevel: () => Number(level.value) || minLevel() });
      if (condition) level.addEventListener("change", condition.sync);
      level.setAttribute("aria-label", "取得等級");
      attachFieldMessage(level);
      const remove = element("button", "user-content-item__remove user-content-spell-row__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個法術");
      const headLine = compactLine("取得", level, remove, fieldMessages.get(level));
      headLine.line.classList.add("user-content-spell-row__head");
      const modeName = `${id}-mode`;
      const chooser = spellChooserField(`${id}-spell`, row?.spell || "");
      const fixedMode = choice("radio", { name: modeName, id: `${modeName}-fixed`, value: "fixed", checked: !row?.pick, text: "指定", extra: [chooser.root] });
      const pickMode = choice("radio", { name: modeName, id: `${modeName}-pick`, value: "pick", checked: Boolean(row?.pick), text: "玩家選" });
      const modeTicks = element("div", "user-content-ticks user-content-ticks--stack");
      modeTicks.append(fixedMode.row, pickMode.row);
      const spellLine = compactLine("法術", modeTicks, chooser.message);
      const ring = selectInput(`${id}-ring`, ringOptions, String(row?.pick?.ring ?? 1));
      ring.setAttribute("aria-label", "玩家選的環階");
      const ringLine = compactLine("環階", ring);
      const classes = chipGroup(`${id}-classes`, "任何", SPELL_CLASS_IDS.map(classId => [classId, SPELL_CLASS_LABELS[classId]]), row?.pick?.classes);
      const classLine = compactLine("法術清單", classes.wrap);
      const schools = chipGroup(`${id}-schools`, "不限", schoolEntries.map(([label, schoolId]) => [schoolId, label]), row?.pick?.schools);
      const schoolLine = compactLine("學派", schools.wrap);
      const ritual = choice("checkbox", { id: `${id}-ritual`, checked: row?.pick?.ritual === true, text: "只能選儀式法術" });
      const ritualLine = compactLine("儀式", ritual.row);
      const use = selectInput(`${id}-use`, Object.entries(GRANTED_SPELL_USES).map(([key, text]) => [key, text.replace("（也能用法術位）", "")]),
        row?.use || (classFeature ? "prepared" : "longRest"));
      use.setAttribute("aria-label", "施放方式");
      const slots = compactCheck(`${id}-allow-slots`, "slots", row?.allowSlots ?? grantUsesSlotsByDefault(use.value), "也可以改用法術位施放");
      const payment = spellPaymentFields(id, row, slots, getLocalResources);
      const useNote = kind === "class" ? element("p", "user-content-note user-class-spell-use-note") : null;
      const useLine = compactLine("施放", use, slots.label, ...(useNote ? [useNote] : []));
      const isCantrip = () => pickMode.input.checked ? ring.value === "0" : globalScope.SpellCatalog?.getSpell?.(chooser.input.value)?.level === 0;
      const syncUse = () => {
        slots.label.hidden = use.value === "prepared" || isCantrip();
        payment.show(use.value === "resource", useLine.body);
        if (useNote) useNote.textContent = use.selectedOptions[0]?.textContent || "";
      };
      use.addEventListener("change", () => {
        slots.input.checked = grantUsesSlotsByDefault(use.value);
        syncUse();
      });
      syncUse();
      const pickLines = [ringLine, classLine, schoolLine, ritualLine];
      const sync = () => {
        const picking = pickMode.input.checked;
        pickLines.forEach(item => { item.line.hidden = !picking; });
        chooser.button.disabled = picking;
        if (chooser.root.querySelector(".user-content-spell-picked__clear")) chooser.root.querySelector(".user-content-spell-picked__clear").disabled = picking;
        ritualLine.line.hidden = !picking || ring.value === "0";
        const cantrip = isCantrip();
        for (const option of use.options) {
          option.disabled = cantrip && !["prepared", "resource"].includes(option.value);
          if (option.value === "prepared") option.textContent = cantrip ? "一般戲法" : GRANTED_SPELL_USES.prepared;
        }
        if (use.selectedOptions[0]?.disabled) use.value = "prepared";
        syncUse();
      };
      [fixedMode.input, pickMode.input, ring].forEach(input => input.addEventListener("change", sync));
      chooser.input.addEventListener("change", sync);
      const entry = { n, wrap, level, chooser, original: row, fixedMode: fixedMode.input, pickMode: pickMode.input, ring, classes, schools, ritual: ritual.input, use, isCantrip,
        condition, payment, slots: slots.input, extras: extrasOf(row, GRANTED_SPELL_ROW_KEYS),
        pickExtras: extrasOf(row?.pick, SPELL_PICK_KEYS) };
      remove.addEventListener("click", () => {
        rows.splice(rows.indexOf(entry), 1);
        wrap.remove();
        syncRows();
        modeOptions?.onModeChange();
        (rows[0]?.level || add).focus();
      });
      wrap.append(headLine.line, spellLine.line, ...pickLines.map(item => item.line), useLine.line, payment.line);
      if (condition) headLine.line.after(condition.box);
      list.appendChild(wrap);
      rows.push(entry);
      sync();
      syncRows();
      if (focus) {
        condition?.sync();
        level.focus();
      }
      return entry;
    }

    const poolNote = element("p", "user-content-note user-content-spell-grants__pool");
    poolNote.hidden = true;
    note.after(poolNote);
    let syncing = false;
    function syncRows() {
      const max = limit();
      const reason = rows.length < max ? poolBlocked() : classFeature && max === 10
        ? "每項能力最多可給予 10 個法術。若為這項能力或其中的法術設定適用選項，上限為 " + GRANTED_SPELL_MAX.conditionalFeature + " 個。" : "";
      add.textContent = `＋新增法術（${rows.length}／${max}）`;
      add.disabled = rows.length >= max || Boolean(reason);
      poolNote.textContent = reason;
      poolNote.hidden = !reason;
      abilityLine.line.hidden = !rows.length;
      showSpellLine.row.hidden = !rows.length;
      if (onRowsChange && !syncing) {
        syncing = true;
        try { onRowsChange(); } finally { syncing = false; }
      }
    }
    add.addEventListener("click", () => { if (rows.length < limit() && !poolBlocked()) addRow(null, true); });
    (value.spells || []).forEach(row => addRow(row));
    syncRows();
    syncAbility();

    function read(flag = () => {}) {
      const result = {};
      const floor = minLevel();
      if (classFeature && rows.length > limit()) flag("請將法術減到 10 個以內，或設定適用選項。", rows[10].level);
      const spells = rows.map(row => {
        const entry = { ...row.extras, n: row.n, ...row.condition?.read(flag) };
        const levelValue = Number(row.level.value);
        if (row.level.value) {
          if (levelValue < floor) flag(`取得等級不能早於這一項的等級（${floor} 級）。`, row.level);
          else entry.level = levelValue;
        }
        if (row.pickMode.checked) {
          const pick = { ...row.pickExtras, ring: Number(row.ring.value) };
          const classes = row.classes.read();
          const schools = row.schools.read();
          if (classes.length) pick.classes = classes;
          if (schools.length) pick.schools = schools;
          if (row.ritual.checked && pick.ring > 0) pick.ritual = true;
          entry.pick = pick;
        } else {
          const spellId = row.chooser.input.value;
          if (!spellId) flag("請選一個法術，或改成「玩家選」。", row.chooser.button);
          else if (!globalScope.SpellCatalog?.getSpell?.(spellId) && !(kind === "class" && row.original?.spell === spellId && isUserSpellId(spellId))) {
            flag("這個法術已不在法術目錄，請改選。", row.chooser.button);
          }
          entry.spell = spellId;
        }
        // 表單將未扣資源的戲法合併顯示為「一般戲法」並隱藏法術位，重存時保留原設定。
        const cantrip = row.isCantrip();
        const sameCantrip = cantrip && row.original && (entry.pick ? row.original.pick?.ring === 0 : entry.spell === row.original.spell);
        entry.use = sameCantrip && row.use.value === "prepared" && row.original.use !== "resource" ? row.original.use : row.use.value;
        if (entry.use === "resource") Object.assign(entry, row.payment.read(flag));
        if (sameCantrip && row.original.use === entry.use && row.original.allowSlots !== undefined) entry.allowSlots = row.original.allowSlots;
        if (!cantrip && entry.use !== "prepared" && row.slots.checked !== grantUsesSlotsByDefault(entry.use)) entry.allowSlots = row.slots.checked;
        return entry;
      });
      if (spells.length) {
        result.spells = spells;
        const kindValue = abilityKind();
        const extras = extrasOf(value.spellAbility, ["kind", "ability", "from"]);
        if (kindValue === "choose") {
          const from = chooseInputs.filter(input => input.checked).map(input => input.value);
          if (from.length < 2) flag("讓玩家選時請至少勾 2 個屬性。", chooseChoice.input);
          result.spellAbility = { ...extras, kind: "choose", from };
        } else if (kindValue === "fixed") result.spellAbility = { ...extras, kind: "fixed", ability: fixedSelect.value };
        else if (!implicitSheet) result.spellAbility = { ...extras, kind: "sheet" };
        if (!showSpellLine.input.checked) result.hideSpellLine = true;
      }
      if (seq > 0) result.spellSeq = seq;
      return result;
    }
    const refresh = () => { syncing = true; try { syncRows(); } finally { syncing = false; } };
    return { box: foldEditor(box, () => rows.length ? rows.length + " 個" : ""), note, read, count: () => rows.length, showSpellLine: showSpellLine.input, refresh,
      syncModes() { rows.forEach(row => row.condition?.sync()); refresh(); },
      modeReferences: () => rows.map(row => row.condition?.selected()).filter(Boolean) };
  }

  return Object.freeze({ spellChooserField, spellPaymentFields, createSpellGrantEditor });
};
