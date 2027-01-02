"use strict";

// 給予、選擇與狀態給予的共用編輯器。
const createUserEditorGrants = ({
  globalScope,
  session,
  format: { isPlainObject },
  kinds: { ABILITIES, CONTROL_CHARS },
  common: {
    WEAPON_CATEGORIES, WEAPON_GRANT_KEYS, WITH_PROPERTY_MAX, EQUIPMENT_ITEM_MAX, weaponProperties, ARMOR_GRANTS,
    skillNames, damageTypes, damageLabel, LANGUAGE_NAME_LIMITS, listLanguageForName, specialArmorNames,
    equipmentItemLabel, extrasOf, cleanToggleStateLabel
  },
  grants: {
    PROFICIENCY_GRANT_MAX, UNARMED_STRIKE_DICE, UNARMED_DAMAGE_TYPES, UNARMED_DAMAGE_LABELS, UNARMED_ABILITIES,
    GRANT_ITEMS, PICK_KEYS, grantValueLabel, FEET_MIN, FEET_MAX, isFeet, DEATH_SAVE_MINIMUM, WILD_SHAPE_CRS,
    WILD_SHAPE_DIVISORS, isWildShapeCrValue, MOVEMENT_MODES, MOVEMENT_KEYS, BONUS_VALUE_MAX, BONUS_CONDITIONS,
    BONUS_CONDITION_LABELS, SPEED_BONUS, UNARMORED_AC_BASE, AC_MINIMUM_BASE, HIT_POINT_BONUS, MEDIUM_ARMOR_DEX_MAX,
    ABILITY_SCORE_EFFECT, HEALING_BONUS_DICE, ATTACK_DAMAGE_DICE, SPELL_BONUS_LABELS, SPELL_BONUS_PARTS,
    normalizeBonusGrant, BONUS_GRANT_KEYS, ATTACK_BONUS_WEAPON_LABELS, GRANT_KEYS, isPickGrant, fixedPart, STATE_GRANT_KEYS
  },
  itemValidation: { ITEM_AC_EQUIPMENT_NOTES, itemAllowsEffect },
  effects: { grantItemText, element },
  fields: {
    foldEditor, revealField, fieldMessages, setFieldMessage, attachFieldMessage, textInput, numberInput, labeled, SPECIAL_GEAR_TIPS, attachInfoTip,
    selectInput, choice, compactCheck, compactLine, addSelect
  }
}) => {
  // 錯誤時把那一行展開（勾選清單收起時看不到錯誤欄位）：給予的一行 → 展開函式。
  const grantExpanders = new WeakMap();

  /**
   * 「給予」編輯區塊（自訂專長；子職能力、之後的種族特質共用）。
   * prefix：控制項 ID 的開頭（專長是 user-feat）；nextIndex：同一個視窗共用的流水號；grants0：既有的給予；
   * isRepeatable／abilityMax：專長才有的「可重複」提醒與屬性+1 上限。
   * fixedOnly：子職選項清單的選項（4c）只能給固定的值：豁免、語言、抗性、優勢不出「玩家選」，武器不出精通，也沒有「顯示給予那一行」的開關（跟著能力）；
   * keepGrantLine：只給固定值、但保留開關（自訂魔能祈喚，4d）。
   * itemEffects：自訂物品的數值效果使用固定數字。攻擊加值只加這件武器，豁免加值套用所有豁免，速度加值無額外條件，最大 HP 按等級增加。
   * itemKind() 回傳 weapon／armor／shield／wondrous（換種類時呼叫 syncAllowed()）。
   */
  function createGrantEditor({ prefix, nextIndex, grants0 = {}, hideGrantLine = false, isRepeatable = () => false, abilityMax = () => 20,
    grantLineText = "在角色卡顯示效果摘要",
    baseNote = "", pickNote = "角色在專長列下方選。", fixedOnly = false, keepGrantLine = false,
    allowGrant = key => !GRANT_ITEMS[key].druidSubclassOnly, subclassGrants = false, legend = "自動套用的效果（選填）", addLabel = "＋ 新增效果",
    inline = false, itemEffects = false, itemKind = () => "", stateGrants = false, strictFixedChoices = false, allowUserEquipment = true, perLevelHpNote = "",
    noGrantLine = false }) {
    // ── 給予 ──（自訂物品叫「效果」：legend、addLabel）
    const grantBox = element("fieldset", "user-content-box user-content-compact user-content-grants");
    grantBox.appendChild(element("legend", "", legend));
    const grantList = element("div", "user-content-grant-list");
    let grantRows = [];
    // 只給德魯伊子職的項目只放進自訂子職的選單（subclassGrants），其他編輯視窗的選單沒有這一項。
    const grantMenu = addSelect(`${prefix}-grant-add`, addLabel, [], key => addGrantRow(key, null, true));
    // 兩組：原本的項目（熟練與特性）與第 7 步的數值加值（B 層）。
    const menuEntries = Object.entries(GRANT_ITEMS).filter(([, item]) => (subclassGrants || !item.druidSubclassOnly) &&
      (itemEffects || !item.itemOnly) && (stateGrants || !item.stateOnly));
    [["熟練與特性", false], [stateGrants ? "數值加值" : "數值加值（會改角色卡上的數字）", true]].forEach(([label, bonus]) => {
      const group = document.createElement("optgroup");
      group.label = label;
      menuEntries.filter(([, item]) => Boolean(item.bonus) === bonus).forEach(([key, item]) => {
        group.appendChild(new Option(itemEffects && key === "attackBonus" ? `${item.label}（這件武器）` : item.menuLabel || item.label, key));
      });
      grantMenu.appendChild(group);
    });
    const syncGrantMenu = () => {
      Array.from(grantMenu.options).forEach(option => {
        if (!option.value) return;
        // 只給德魯伊子職的項目（荒野形態 CR 上限）、這種物品用不到的效果：不出現在選單（已經加了的那一行照樣留著，儲存時擋）。
        // iOS Safari 不一定認 <option hidden>：藏起來的同時停用，至少選不到。加過的項目也停用（變灰）。
        const allowed = allowGrant(option.value);
        option.hidden = !allowed;
        option.disabled = !allowed || grantRows.some(row => row.key === option.value);
      });
      // 一組的項目都不能加時，連組名一起藏起來並停用。
      Array.from(grantMenu.querySelectorAll("optgroup")).forEach(group => {
        group.hidden = Array.from(group.children).every(option => option.hidden);
        group.disabled = group.hidden;
      });
      // 背景只能給語言，加過就沒有別的可選，不留空選單。
      grantMenu.hidden = Array.from(grantMenu.options).every(option => !option.value || option.disabled);
      grantRows.forEach(row => row.syncItemKind?.());
      if (typeof syncGrantNotes === "function") syncGrantNotes();
    };
    // 可以重複取得、又有固定給予的項目時提醒：固定的部分不會疊加（使用者決定）。
    const repeatNote = element("p", "user-content-note user-content-repeat-note", "重複取得時，固定效果不會重複套用（玩家選的、屬性+1 與名額每次都算）。");
    repeatNote.hidden = true;
    const hasFixedGrant = row => {
      if (["armor", "unarmedStrike", "darkvision", "movement", "deathSaveMinimum", "wildShapeMaxCr", "abilityScore", ...BONUS_GRANT_KEYS].includes(row.key)) return true;
      if (row.key === "weapons") return row.extra.categories.some(check => check.checked) || row.extra.items.values.length > 0
        || row.extra.propertyGroups.length > 0;
      if (["abilityIncrease", "tools"].includes(row.key)) return false;
      const mode = row.mode?.value || GRANT_ITEMS[row.key].modes[0];
      return (mode === "fixed" || mode === "mixed") && row.checks.some(check => check.checked);
    };
    function syncRepeatNote() {
      repeatNote.hidden = !(isRepeatable() && grantRows.some(hasFixedGrant));
    }
    grantBox.addEventListener("change", syncRepeatNote);
    // 角色卡專長說明要不要顯示「給予：」那一行（預設顯示；不顯示時作品寫 hideGrantLine: true）。編輯視窗內的摘要不受影響。
    const showGrantLine = choice("checkbox", { id: `${prefix}-show-grant-line`, checked: hideGrantLine !== true, text: grantLineText });
    // 說明（規劃 21.18）：預設只有一句（子職「達到這項能力的等級才生效。」；專長沒有），其他依加了的項目出現在下面：
    // 有玩家選（或武器精通）、有技能熟練或專精、有工具熟練。{豁免} 這類名稱只放在 (i)。
    const notes = element("div", "user-content-grant-notes");
    const noteLine = (text, kind) => {
      const line = element("p", "user-content-note", text);
      line.dataset.grantNote = kind;
      return line;
    };
    const noteLines = { pick: noteLine(pickNote, "pick"), skills: noteLine("玩家在技能頁自行勾選，網站只會提醒是否漏勾。", "skills"), tools: noteLine("玩家自行填寫工具名稱，網站只會提醒是否漏填。", "tools") };
    if (baseNote) notes.appendChild(noteLine(baseNote, "base"));
    notes.append(noteLines.pick, noteLines.skills, noteLines.tools);
    function syncGrantNotes() {
      const values = grantRows.map(row => [row.key, readGrantRow(row)]);
      noteLines.pick.hidden = !values.some(([key, value]) => (PICK_KEYS.includes(key) && isPickGrant(value[key])) || (key === "weapons" && value.weaponMastery > 0));
      noteLines.skills.hidden = !values.some(([key]) => key === "skills" || key === "expertise");
      noteLines.tools.hidden = !values.some(([key]) => key === "tools");
      notes.hidden = Array.from(notes.children).every(line => line.hidden);
    }
    ["change", "input"].forEach(type => grantBox.addEventListener(type, () => syncGrantNotes()));
    grantBox.append(grantList, ...(stateGrants ? [] : [repeatNote]), grantMenu, notes, showGrantLine.row);
    if (!stateGrants && !noGrantLine && (!fixedOnly || keepGrantLine)) {
      const note = element("p", "user-content-note", "取消勾選只會隱藏摘要，效果仍會生效。");
      note.hidden = showGrantLine.input.checked;
      showGrantLine.input.addEventListener("change", () => { note.hidden = showGrantLine.input.checked; });
      showGrantLine.row.before(note);
    }
    // 自訂魔能祈喚（4d）只給固定的值，但有自己的「顯示給予那一行」開關（keepGrantLine）。
    showGrantLine.row.hidden = stateGrants || noGrantLine || (fixedOnly && !keepGrantLine);
    const MODE_LABELS = Object.freeze({ fixed: "固定", choose: "玩家選", sheet: "技能頁勾" });
    // 每一項勾選清單的選項：[[值, 文字]]。
    const grantOptions = key => key === "armor" ? Object.entries(ARMOR_GRANTS)
      : GRANT_ITEMS[key].universe ? GRANT_ITEMS[key].universe().map(value => [value, key === "advantage" ? value : grantValueLabel(key, value)]) : [];

    // 「指定武器／護甲」：已選的是小方塊（✕ 移除），「＋ 加入…」下拉加一項（已選的停用）；值另存在一個隱藏欄位，有沒有改過的比對讀它。
    // groups：[[分組名稱, [[值, 文字]…]]…]；沒有可選的時下拉停用並寫 emptyText。
    function itemPicker(id, placeholder, groups, values, emptyText, ariaLabel) {
      const list = element("span", "user-content-pick-list");
      const store = document.createElement("input");
      store.type = "hidden";
      store.id = id;
      store.dataset.stateTransient = "true";
      const select = document.createElement("select");
      select.id = `${id}-add`;
      select.dataset.stateTransient = "true";
      select.className = "user-content-add-select";
      select.setAttribute("aria-label", ariaLabel);
      const entries = groups.flatMap(([, options]) => options);
      select.appendChild(new Option(entries.length ? placeholder : emptyText, ""));
      groups.forEach(([label, options]) => {
        const group = document.createElement("optgroup");
        group.label = label;
        options.forEach(([optionValue, text]) => group.appendChild(new Option(text, optionValue)));
        select.appendChild(group);
      });
      select.disabled = !entries.length;
      const labelOf = item => entries.find(([optionValue]) => optionValue === item)?.[1] || equipmentItemLabel(item);
      let current = [...values];
      const render = () => {
        store.value = JSON.stringify(current);
        list.replaceChildren(...current.map(item => {
          const chip = element("span", "user-content-pick-chip", labelOf(item));
          const remove = element("button", "", "✕");
          remove.type = "button";
          remove.setAttribute("aria-label", `移除${labelOf(item)}`);
          remove.addEventListener("click", () => {
            current = current.filter(other => other !== item);
            render();
            select.focus();
          });
          chip.appendChild(remove);
          return chip;
        }));
        Array.from(select.options).forEach(option => { if (option.value) option.disabled = current.includes(option.value); });
      };
      select.addEventListener("change", () => {
        if (select.value && !current.includes(select.value) && current.length < EQUIPMENT_ITEM_MAX) current.push(select.value);
        select.value = "";
        render();
      });
      render();
      return { nodes: [list, select, store], select, get values() { return [...current]; } };
    }

    // 指定武器的選項：內建武器依分類與近戰／遠程分組（含特殊武器）；自訂武器第 6 步接上。
    const WEAPON_PICK_GROUPS = Object.freeze([["simple", "melee", "簡易近戰"], ["simple", "ranged", "簡易遠程"], ["martial", "melee", "軍用近戰"],
      ["martial", "ranged", "軍用遠程"], ["special", "melee", "特殊"], ["special", "ranged", "特殊（遠程）"]]);
    const weaponPickGroups = () => {
      const definitions = Array.isArray(globalScope.EQUIPMENT_WEAPON_DEFINITIONS) ? globalScope.EQUIPMENT_WEAPON_DEFINITIONS : [];
      // 自訂物品的新武器（6b）接在最後一組「自創武器」，值是作品 ID（改名不受影響）。
      const userWeapons = allowUserEquipment ? (session.state.items || []).filter(item => item.kind === "weapon").map(item => [item.id, item.name]) : [];
      return [...WEAPON_PICK_GROUPS.map(([category, kind, label]) => [label, definitions
        .filter(weapon => weapon.category === category && weapon.kind === kind).map(weapon => [weapon.name, weapon.name])]), ["自創武器", userWeapons]]
        .filter(([, options]) => options.length);
    };
    // 指定護甲的選項：只列特殊護甲（規劃 21.1；內建沒有，第 6 步的自訂特殊護甲接上）。
    const armorPickGroups = () => {
      const names = specialArmorNames() || [];
      // 自訂物品的特殊護甲（6b）：值是作品 ID。
      const userArmors = allowUserEquipment ? (session.state.items || []).filter(item => item.kind === "armor" && item.armor.category === "special").map(item => [item.id, item.name]) : [];
      return [...(names.length ? [["特殊護甲", names.map(name => [name, name])]] : []), ...(userArmors.length ? [["自創特殊護甲", userArmors]] : [])];
    };

    // 加值的下拉（B 層，21.33）：+1～+10（固定數字）、熟練加值與六種屬性調整值（隨角色成長）一個下拉；選了屬性調整值才出「至少 +1」。
    // numbersOnly 排除隨角色成長的選項。diceOptions 列出該欄可選的骰式。
    // allowNone：第一項「不加」（命中、傷害二選一的寫法）。read() 回傳加值，選「不加」時是 undefined。
    function bonusFormulaControl(id, label, value, active) {
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 120;
      input.id = id + "-formula";
      input.dataset.stateTransient = "true";
      input.setAttribute("aria-label", label + "公式");
      input.value = value?.formula || "";
      const box = element("div", "user-content-field");
      box.append(input);
      globalScope.UserFormulaEditor.attach(input, { label, compact: true, usage: "passive" });
      function refresh() {
        box.hidden = !active();
        input.disabled = box.hidden;
      }
      refresh();
      return { box, refresh, read: () => ({ formula: input.value.trim() }) };
    }
    function bonusValueControl(id, value, ariaLabel, { numbersOnly = false, allowNone = false, diceOptions = [] } = {}) {
      const select = document.createElement("select");
      select.id = id;
      select.dataset.stateTransient = "true";
      select.setAttribute("aria-label", ariaLabel);
      if (allowNone) select.appendChild(new Option("不加", ""));
      const fixedGroup = document.createElement("optgroup");
      fixedGroup.label = "固定數字";
      for (let number = 1; number <= BONUS_VALUE_MAX; number += 1) fixedGroup.appendChild(new Option(`+${number}`, String(number)));
      select.appendChild(fixedGroup);
      if (diceOptions.length) {
        const diceGroup = document.createElement("optgroup");
        diceGroup.label = "骰式";
        diceOptions.forEach(dice => diceGroup.appendChild(new Option(`+${dice}`, dice)));
        select.appendChild(diceGroup);
      }
      if (!numbersOnly) {
        const growGroup = document.createElement("optgroup");
        growGroup.label = "隨角色成長";
        growGroup.appendChild(new Option("熟練加值", "proficiency"));
        ABILITIES.forEach(([ability, label]) => growGroup.appendChild(new Option(`${label}調整值`, `ability:${ability}`)));
        growGroup.appendChild(new Option("公式（1～10）", "formula"));
        select.appendChild(growGroup);
      }
      select.value = value?.formula ? "formula" : Number.isInteger(value) || diceOptions.includes(value) ? String(value) : value === "proficiency" ? "proficiency"
        : isPlainObject(value) ? `ability:${value.ability}` : allowNone ? "" : "1";
      if (select.selectedIndex < 0) select.value = allowNone ? "" : "1";
      const atLeast = compactCheck(`${id}-minimum`, "1", isPlainObject(value) && value.minimum === 1, "至少 +1");
      const formula = !numbersOnly && bonusFormulaControl(id, ariaLabel, value, () => select.value === "formula");
      const sync = () => { if (formula) formula.refresh(); atLeast.label.hidden = !select.value.startsWith("ability:"); };
      select.addEventListener("change", sync);
      sync();
      return {
        nodes: [select, atLeast.label, ...(formula ? [formula.box] : [])],
        select,
        read() {
          if (!select.value) return undefined;
          if (select.value === "formula") return formula.read();
          if (select.value === "proficiency" || diceOptions.includes(select.value)) return select.value;
          if (select.value.startsWith("ability:")) return { ability: select.value.slice(8), ...(atLeast.input.checked ? { minimum: 1 } : {}) };
          return Number(select.value);
        }
      };
    }
    // 單選鈕（豁免、檢定的「適用」）。
    const compactRadio = (id, name, value, checked, text) => {
      const label = element("label", "user-content-tick");
      const input = document.createElement("input");
      input.type = "radio";
      input.id = id;
      input.name = name;
      input.value = value;
      input.checked = checked;
      input.dataset.stateTransient = "true";
      label.append(input, document.createTextNode(text));
      return { label, input };
    };
    // 條件下拉：[[值, 文字]]，值 "" 是一律。
    const conditionSelect = (id, options, value) => {
      const select = selectInput(id, options, value || options[0][0]);
      select.setAttribute("aria-label", "條件");
      return select;
    };

    // value：既有的設定（grants 的那一項；武器是 { weapons, improvisedWeapons, weaponMastery }，護甲是 { armor, armorItems }）；null 為新加的。
    function addGrantRow(key, value = null, expanded = false) {
      const armorItems0 = key === "armor" && isPlainObject(value) ? value.armorItems || [] : [];
      if (key === "armor" && isPlainObject(value)) value = value.armor || [];
      const index = nextIndex();
      const item = GRANT_ITEMS[key];
      const element_ = element("div", "user-content-grant");
      element_.dataset.grant = key;
      const head = element("div", "user-content-grant__head");
      const title = element("span", "user-content-grant__title", item.label);
      const summary = element("span", "user-content-grant__summary");
      const edit = element("button", "user-content-icon-button", "✎");
      edit.type = "button";
      edit.setAttribute("aria-label", `編輯${item.label}`);
      const remove = element("button", "user-content-icon-button", "✕");
      remove.type = "button";
      remove.setAttribute("aria-label", `刪除${item.label}`);
      head.append(title, summary, edit, remove);
      const panel = element("div", "user-content-grant__panel");
      panel.id = `${prefix}-grant-panel-${index}`;
      edit.setAttribute("aria-controls", panel.id);
      const row = { key, element: element_, summary, panel, edit, mode: null, count: null, checks: [], extra: {},
        extras: isPlainObject(value) && !["weapons", "unarmedStrike", "movement", "abilityScore", ...BONUS_GRANT_KEYS].includes(key) ? extrasOf(value, ["choose", "from", "fixed", "expertiseIfProficient"]) : {} };
      const message = element("p", "user-content-field-message");
      message.id = `${prefix}-grant-${index}-message`;
      message.hidden = true;
      // 這一行在這裡不能用時（換了物品種類、職業）的錯誤寫在這一行下面，焦點放在 ✎。
      fieldMessages.set(edit, message);
      // 模式（只列這一項能用的）與「選［N］項」。
      const modes = strictFixedChoices && item.modes.includes("fixed") ? ["fixed"] : item.modes;
      const initialMode = Array.isArray(value) ? "fixed" : isPlainObject(value) && modes.includes("choose") ? "choose"
        : isPlainObject(value) && modes.includes("sheet") ? "sheet" : modes.includes("fixed") || !modes.length ? "fixed" : modes[0];
      if (modes.length > 1) {
        row.mode = selectInput(`${prefix}-grant-mode-${index}`, modes.map(mode => [mode, MODE_LABELS[mode]]), initialMode);
        row.mode.setAttribute("aria-label", `${item.label}的方式`);
      }
      // 豁免、抗性、優勢（mixed）：一行裡可以同時有「固定」與「玩家選 N 項」（0 是不選），玩家選的範圍不含固定已勾的。
      const mixed = modes.includes("mixed");
      const countValue = key === "tools" ? value || 1 : mixed ? (Array.isArray(value) ? 0 : value?.choose ?? 1) : isPlainObject(value) ? value.choose || 1 : 1;
      if (modes.some(mode => mode !== "fixed") || key === "tools") {
        row.count = numberInput(`${prefix}-grant-count-${index}`, countValue, mixed ? 0 : 1, 18);
        row.count.setAttribute("aria-label", key === "tools" ? "幾項工具" : mixed ? "玩家選幾項（0 是不選）" : "選幾項");
      }
      const countWrap = element("span", "user-content-group__count");
      if (row.count) {
        countWrap.append(element("span", "user-content-choice-text", key === "tools" ? "任選" : "擇"), row.count,
          element("span", "user-content-choice-text", mixed ? "項（0 是不選）" : "項"));
      }
      const modeLine = compactLine(mixed ? "玩家選" : "方式");
      if (row.mode) modeLine.body.append(row.mode);
      if (row.count) modeLine.body.append(countWrap);
      const options = grantOptions(key);
      if (mixed) {
        const fixed = fixedPart(value);
        const from = isPlainObject(value) && value.from ? value.from : null;
        const list = (part, isChecked) => {
          const wrap = element("div", "user-content-ticks");
          const inputs = options.map(([optionValue, text]) => {
            const check = compactCheck(`${prefix}-grant-${key}-${part}-${index}-${optionValue}`, optionValue, isChecked(optionValue), text);
            wrap.appendChild(check.label);
            return check.input;
          });
          return { wrap, inputs };
        };
        const fixedList = list("fixed", optionValue => fixed.includes(optionValue));
        const fromList = list("from", optionValue => !fixed.includes(optionValue) && (from ? from.includes(optionValue) : true));
        row.checks = fixedList.inputs;
        row.fromChecks = fromList.inputs;
        const fixedLine = compactLine("固定", fixedList.wrap);
        row.fromLine = compactLine("從", fromList.wrap);
        panel.append(fixedLine.line);
        // 語言：清單沒有的語言「自己寫」兩格（grants.languageNames，每個 ≤8 字），接在固定的語言後面；玩家選照舊只從清單選。
        if (key === "languages") {
          const initialNames = expanded ? [] : grants0.languageNames || [];
          row.extra.names = ["例：鴉語", "第 2 種"].map((placeholder, nameIndex) => {
            const input = textInput(`${prefix}-grant-language-name-${index}-${nameIndex + 1}`, initialNames[nameIndex] || "", LANGUAGE_NAME_LIMITS.length);
            input.placeholder = placeholder;
            input.className = "user-content-language-name";
            input.setAttribute("aria-label", `自己寫的語言 ${nameIndex + 1}`);
            return input;
          });
          const namesLine = compactLine("自己寫", ...row.extra.names);
          const namesNote = element("p", "user-content-note", "清單沒有的語言寫在這裡（最多 2 種、每種 8 字），和清單裡的語言同名時請直接勾清單。");
          const namesMessage = element("p", "user-content-field-message");
          namesMessage.id = `${prefix}-grant-${index}-names-message`;
          namesMessage.hidden = true;
          row.extra.names[0].setAttribute("aria-describedby", namesMessage.id);
          fieldMessages.set(row.extra.names[0], namesMessage);
          panel.append(namesLine.line, namesNote, namesMessage);
        }
        panel.append(modeLine.line, row.fromLine.line);
        if (fixedOnly) {
          row.count.value = "0";
          modeLine.line.hidden = true;
        }
        row.checks[0].setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.checks[0], message);
        const fromMessage = element("p", "user-content-field-message");
        fromMessage.id = `${prefix}-grant-${index}-from-message`;
        fromMessage.hidden = true;
        row.fromChecks[0].setAttribute("aria-describedby", fromMessage.id);
        fieldMessages.set(row.fromChecks[0], fromMessage);
        panel.append(fromMessage);
        // 固定已勾的值不能再給玩家選：那一格停用並取消勾選；取消固定時，因為被固定佔用才拿掉的放回可選範圍
        // （原本是「全部可選」的話就回到全部）。讀進來時固定的值，在可選範圍是「全部」時也算被佔用的。
        row.fromChecks.forEach((target, optionIndex) => {
          if (row.checks[optionIndex].checked && !from) target.dataset.heldByFixed = "true";
        });
        row.syncFixed = () => row.checks.forEach((check, optionIndex) => {
          const target = row.fromChecks[optionIndex];
          if (check.checked && !target.disabled) {
            if (target.checked) target.dataset.heldByFixed = "true";
            target.checked = false;
          } else if (!check.checked && target.disabled && target.dataset.heldByFixed === "true") {
            target.checked = true;
            delete target.dataset.heldByFixed;
          }
          target.disabled = check.checked;
        });
        row.checks.forEach(check => check.addEventListener("change", () => { row.syncFixed(); row.syncMode(); }));
        row.count.addEventListener("input", () => row.syncMode());
        row.syncFixed();
      } else if (row.mode || row.count) panel.append(modeLine.line);
      // 勾選清單：固定時是給的項目，玩家選／技能頁勾時是「從哪些」。
      if (options.length && !mixed) {
        const selected = Array.isArray(value) ? value : isPlainObject(value) ? value.from || options.map(([option]) => option) : null;
        const checksLine = compactLine("");
        row.checksHead = checksLine.head;
        const wrap = element("div", "user-content-ticks");
        row.checks = options.map(([optionValue, text]) => {
          const check = compactCheck(`${prefix}-grant-${key}-${index}-${optionValue}`, optionValue,
            selected ? selected.includes(optionValue) : initialMode !== "fixed", text);
          wrap.appendChild(check.label);
          return check.input;
        });
        checksLine.body.appendChild(wrap);
        panel.append(checksLine.line);
        row.checks[0].setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.checks[0], message);
        // 「特殊護甲」後面的 (i)：分類的用途與訓練規則。
        const special = key === "armor" ? row.checks.find(check => check.value === "special") : null;
        if (special) attachInfoTip(special.closest("label"), checksLine.line, `${prefix}-grant-armor-${index}-special-tip`, SPECIAL_GEAR_TIPS.armor);
      }
      if (key === "skills") {
        row.extra.either = compactCheck(`${prefix}-grant-either-${index}`, "either", value?.expertiseIfProficient === true, "已熟練改專精");
        panel.append(compactLine("", row.extra.either.label).line);
      }
      // 武器（規劃 20.2）：分類多選、指定武器、有某些屬性的某分類武器（可以加好幾組），三種寫法取聯集；精通 N 種。
      if (key === "weapons") {
        const weapons = value?.weapons || {};
        const categories = new Set([...(weapons.categories || []), ...(value?.improvisedWeapons ? ["improvised"] : [])]);
        const categoryLine = compactLine("分類");
        row.extra.categories = Object.entries(WEAPON_CATEGORIES).map(([id, text]) => {
          const check = compactCheck(id === "improvised" ? `${prefix}-grant-improvised-${index}` : `${prefix}-grant-weapon-${id}-${index}`, id, categories.has(id), text);
          categoryLine.body.appendChild(check.label);
          check.input.addEventListener("change", () => syncRepeatNote());
          return check.input;
        });
        row.extra.items = itemPicker(`${prefix}-grant-weapon-items-${index}`, "＋ 加入武器", weaponPickGroups(), weapons.items || [], "（沒有武器資料）", "加入指定武器");
        const itemLine = compactLine("指定武器", ...row.extra.items.nodes);
        // 有屬性的：每組「［簡易｜軍用｜簡易或軍用］武器中有［屬性…］（任一即可）✕」，「＋ 再加一組」最多 WITH_PROPERTY_MAX 組。
        const propertyLine = compactLine("有屬性的");
        const groupsWrap = element("div", "user-content-prop-groups");
        const addGroupButton = element("button", "user-content-add", "＋ 再加一組");
        addGroupButton.type = "button";
        row.extra.propertyGroups = [];
        const syncGroupButton = () => { addGroupButton.hidden = row.extra.propertyGroups.length >= WITH_PROPERTY_MAX; };
        const addPropertyGroup = (group = null) => {
          const n = nextIndex();
          const box = element("div", "user-content-prop-group");
          const categoryValue = group ? (group.categories.length > 1 ? "both" : group.categories[0]) : "martial";
          const category = selectInput(`${prefix}-grant-weapon-prop-category-${n}`, [["simple", "簡易"], ["martial", "軍用"], ["both", "簡易或軍用"]], categoryValue);
          category.setAttribute("aria-label", "武器分類");
          const checks = weaponProperties().map(([id, text]) => compactCheck(`${prefix}-grant-weapon-prop-${n}-${id}`, id, Boolean(group?.properties?.includes(id)), text));
          const removeGroup = element("button", "user-content-icon-button", "✕");
          removeGroup.type = "button";
          removeGroup.setAttribute("aria-label", "刪除這一組屬性");
          box.append(category, element("span", "user-content-choice-text", "武器中有"), ...checks.map(check => check.label),
            element("span", "user-content-choice-text", "（任一即可）"), removeGroup, attachFieldMessage(checks[0].input));
          const entry = { box, category, checks: checks.map(check => check.input), extras: extrasOf(group, ["categories", "properties"]) };
          removeGroup.addEventListener("click", () => {
            row.extra.propertyGroups = row.extra.propertyGroups.filter(other => other !== entry);
            box.remove();
            syncGroupButton();
            syncRepeatNote();
            row.refreshSummary();
            addGroupButton.focus();
          });
          groupsWrap.appendChild(box);
          row.extra.propertyGroups.push(entry);
          syncGroupButton();
          syncRepeatNote();
          return entry;
        };
        (weapons.withProperty || []).forEach(group => addPropertyGroup(group));
        addGroupButton.addEventListener("click", () => addPropertyGroup().category.focus());
        propertyLine.body.append(groupsWrap, addGroupButton);
        row.extra.mastery = numberInput(`${prefix}-grant-weaponMastery-${index}`, value?.weaponMastery || 0, 0, PROFICIENCY_GRANT_MAX);
        row.extra.mastery.setAttribute("aria-label", "精通幾種武器");
        const masteryLine = compactLine("精通");
        masteryLine.body.append(row.extra.mastery, element("span", "user-content-choice-text", "種（角色卡上選武器）"));
        if (fixedOnly) {
          row.extra.mastery.value = "0";
          masteryLine.line.hidden = true;
        }
        const note = element("p", "user-content-note", "以上三種方式可以同時使用，角色會得到全部的熟練。");
        panel.append(categoryLine.line, itemLine.line, propertyLine.line, masteryLine.line, fieldMessages.get(row.extra.mastery), note);
        // 「特殊武器」後面的 (i)：分類的用途與熟練規則。
        const special = row.extra.categories.find(check => check.value === "special");
        if (special) attachInfoTip(special.closest("label"), categoryLine.line, `${prefix}-grant-weapon-${index}-special-tip`, SPECIAL_GEAR_TIPS.weapon);
        row.extra.categories[0].setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.extra.categories[0], message);
      }
      // 護甲：勾選清單（含特殊護甲）之外，指定護甲只列特殊護甲（規劃 21.1）；內建沒有特殊護甲時下拉停用並說明。
      if (key === "armor") {
        const groups = armorPickGroups();
        row.extra.armorItems = itemPicker(`${prefix}-grant-armor-items-${index}`, "＋ 加入護甲", groups, armorItems0, "（還沒有特殊護甲）", "加入指定護甲");
        const line = compactLine("指定護甲", ...row.extra.armorItems.nodes);
        if (groups.length || allowUserEquipment) {
          if (!groups.length) line.body.append(element("span", "user-content-choice-text user-content-pick-note", "內建沒有特殊護甲。在「自創房規資料庫」建立特殊護甲後，就可以在這裡指定。"));
          panel.append(line.line);
        }
      }
      if (key === "unarmedStrike") {
        const options = [["", "無"], ...UNARMED_STRIKE_DICE.map(dice => [dice, dice])];
        const line = compactLine("傷害骰");
        row.extra.dice = selectInput(`${prefix}-grant-unarmed-dice-${index}`, options, value?.dice || (value ? "" : "1d4"));
        row.extra.dice.setAttribute("aria-label", "徒手打擊傷害骰");
        row.extra.freeHands = selectInput(`${prefix}-grant-unarmed-free-hands-${index}`, options, value?.freeHandsDice || "");
        row.extra.freeHands.setAttribute("aria-label", "雙手都空時的徒手打擊傷害骰");
        line.body.append(element("span", "user-content-choice-text", "一般"), row.extra.dice, element("span", "user-content-choice-text", "雙手都空"), row.extra.freeHands);
        row.extra.note = element("p", "user-content-note", "雙手都空時的骰沒有比一般的大，網站會用比較大的那顆。");
        // 傷害類型（沒改就是鈍擊）與攻擊用的屬性（規劃 20.6、21.7）。
        const typeLine = compactLine("類型");
        row.extra.type = selectInput(`${prefix}-grant-unarmed-type-${index}`, UNARMED_DAMAGE_TYPES.map(id => [id, UNARMED_DAMAGE_LABELS[id]]), value?.type || "bludgeoning");
        row.extra.type.setAttribute("aria-label", "徒手打擊傷害類型");
        typeLine.body.append(row.extra.type, element("span", "user-content-choice-text", "（沒改就是鈍擊）"));
        const abilityLine = compactLine("屬性");
        row.extra.ability = selectInput(`${prefix}-grant-unarmed-ability-${index}`, Object.entries(UNARMED_ABILITIES), value?.ability || "str");
        row.extra.ability.setAttribute("aria-label", "徒手打擊用的屬性");
        abilityLine.body.append(row.extra.ability);
        const howTo = element("p", "user-content-note", "角色卡用這個專長的名稱加骰子與類型顯示，例如「天生利爪（1d6 揮砍）」。骰子選「無」就是只改類型或屬性（傷害照舊 1＋屬性）。有兩種以上的徒手攻擊時，玩家在裝備頁選用哪一種。");
        panel.append(line.line, row.extra.note, typeLine.line, abilityLine.line, howTo);
        row.extra.dice.setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.extra.dice, message);
      }
      // 黑暗視覺：一個呎數（和其他來源取最大，不相加；「已有就再加 N 呎」第一版不支援，21.10）。
      if (key === "darkvision") {
        const line = compactLine("距離");
        row.extra.feet = numberInput(`${prefix}-grant-darkvision-${index}`, Number.isInteger(value) ? value : 60, FEET_MIN, FEET_MAX);
        row.extra.feet.step = "5";
        row.extra.feet.setAttribute("aria-label", "黑暗視覺幾呎");
        line.body.append(row.extra.feet, element("span", "user-content-choice-text", "呎（和種族、魔法物品等取最大，不相加）"));
        panel.append(line.line, fieldMessages.get(row.extra.feet));
      }
      // 死亡豁免：原骰低於 N 時算 N（同魔法物品的癒合護墜）。
      if (key === "deathSaveMinimum") {
        const line = compactLine("最低值");
        row.extra.minimum = numberInput(`${prefix}-grant-death-save-${index}`, Number.isInteger(value) ? value : 10, DEATH_SAVE_MINIMUM.min, DEATH_SAVE_MINIMUM.max);
        row.extra.minimum.setAttribute("aria-label", "死亡豁免原骰的最低值");
        line.body.append(element("span", "user-content-choice-text", "原骰低於"), row.extra.minimum, element("span", "user-content-choice-text", "時算這個數字"));
        panel.append(line.line, fieldMessages.get(row.extra.minimum));
      }
      if (key === "acFinal" || key === "hitDieHealingBonus") {
        const ac = key === "acFinal";
        row.extra.amount = numberInput(`${prefix}-grant-${key}-${index}`, value ?? (ac ? 10 : 1), ac ? 0 : 1, ac ? 99 : 999);
        panel.append(labeled(ac ? "固定 AC（0～99）" : "每顆額外恢復 HP（1～999）", row.extra.amount), fieldMessages.get(row.extra.amount));
        if (ac) {
          const note = element("p", "user-content-note", "生效時，護甲等級（AC）會直接改成這個數字，即使原本更高也一樣。多個效果同時固定 AC 時，取其中最高的數字。");
          note.id = row.extra.amount.id + "-note";
          row.extra.amount.setAttribute("aria-describedby", note.id);
          panel.appendChild(note);
          attachInfoTip(note, note, row.extra.amount.id + "-tip", {
            label: "固定 AC 的影響", title: "固定 AC 的影響", lead: "固定 AC 生效期間，裝備加值和手動輸入的 AC 暫時不採用。",
            points: [["自動計算", "時，效果結束後會恢復原本的計算方式。"], ["手動輸入", "時，效果結束後會恢復原本的手填值。"]]
          }, { inside: true });
        }
      }
      if (key === "hitDieMaximum") panel.append(element("p", "user-content-note", "短休恢復 HP 時，每顆生命骰以該骰的最大面數計算。"));
      if (key === "acMinimum") {
        row.extra.base = numberInput(`${prefix}-grant-ac-minimum-${index}`, value?.base ?? 13, AC_MINIMUM_BASE.min, AC_MINIMUM_BASE.max);
        row.extra.ability = selectInput(`${prefix}-grant-ac-minimum-ability-${index}`, [["", "不加"], ...ABILITIES], value ? value.ability || "" : "wis");
        row.extra.form = selectInput(`${prefix}-grant-ac-minimum-form-${index}`, [["", "不限"], ["wildShape", "荒野形態中"]], value?.wildShapeOnly ? "wildShape" : "");
        panel.append(labeled("基礎 AC 下限", row.extra.base), fieldMessages.get(row.extra.base),
          labeled("加上屬性調整值", row.extra.ability), labeled("生效形態", row.extra.form));
      }
      if (key === "wildShapeAc") {
        row.extra.base = numberInput(prefix + "-grant-wild-ac-" + index, value?.base ?? 13, 10, 20);
        row.extra.ability = selectInput(prefix + "-grant-wild-ac-ability-" + index, ABILITIES, value?.ability || "wis");
        panel.append(labeled("基礎 AC", row.extra.base), labeled("加上屬性調整值", row.extra.ability));
      }
      if (key === "wildShapeTempHp") {
        row.extra.multiplier = selectInput(prefix + "-grant-wild-hp-" + index,
          [2, 3, 4, 5].map(multiplier => [String(multiplier), "德魯伊等級 × " + multiplier]), String(value?.multiplier || 2));
        panel.append(labeled("獲得的臨時 HP", row.extra.multiplier));
      }
      if (key === "wildShapeCasting") panel.append(element("p", "user-content-note", "荒野形態中可以施法。"));
      // 荒野形態 CR 上限：德魯伊等級 ÷ 2／3／4（無條件捨去，至少幾）或固定 CR。
      if (key === "wildShapeMaxCr") {
        const current = isWildShapeCrValue(value) ? value : { divisor: 3, minimum: "1" };
        const kindLine = compactLine("算法");
        row.extra.kind = selectInput(`${prefix}-grant-wild-shape-kind-${index}`, [...WILD_SHAPE_DIVISORS.map(divisor => [String(divisor), `德魯伊等級 ÷ ${divisor}`]), ["fixed", "固定 CR"]],
          current.cr !== undefined ? "fixed" : String(current.divisor));
        row.extra.kind.setAttribute("aria-label", "荒野形態 CR 上限的算法");
        kindLine.body.append(row.extra.kind);
        const minimumLine = compactLine("至少");
        row.extra.minimum = selectInput(`${prefix}-grant-wild-shape-minimum-${index}`, [["", "不限"], ...WILD_SHAPE_CRS.map(cr => [cr, `CR ${cr}`])], current.minimum ?? "");
        row.extra.minimum.setAttribute("aria-label", "荒野形態 CR 上限至少多少");
        minimumLine.body.append(row.extra.minimum);
        const crLine = compactLine("CR");
        row.extra.cr = selectInput(`${prefix}-grant-wild-shape-cr-${index}`, WILD_SHAPE_CRS.map(cr => [cr, `CR ${cr}`]), current.cr ?? "2");
        row.extra.cr.setAttribute("aria-label", "荒野形態固定的 CR 上限");
        crLine.body.append(row.extra.cr);
        const syncKind = () => { minimumLine.line.hidden = row.extra.kind.value === "fixed"; crLine.line.hidden = row.extra.kind.value !== "fixed"; };
        row.extra.kind.addEventListener("change", syncKind);
        syncKind();
        panel.append(kindLine.line, minimumLine.line, crLine.line, element("p", "user-content-note", "計算結果無條件捨去，並和德魯伊本身的上限比較，取較高的一個。這裡只放寬 CR：集群仍不會列出，8 級前也一樣不能變成會飛的野獸。"));
      }
      // 移動：游泳、攀爬、飛行各選「無／等於步行速度／指定呎數」，飛行可勾懸停；步行至少幾呎（選填）。
      if (key === "movement") {
        const movement = isPlainObject(value) ? value : {};
        row.extra.modes = {};
        Object.entries(MOVEMENT_MODES).forEach(([mode, label]) => {
          const current = movement[mode];
          const kind = current === undefined ? "" : current === "speed" ? "speed" : "feet";
          const line = compactLine(label);
          const select = selectInput(`${prefix}-grant-movement-${mode}-${index}`, [["", "無"], ["speed", "等於步行速度"], ["feet", "指定呎數"]], kind);
          select.setAttribute("aria-label", `${label}速度`);
          const feet = numberInput(`${prefix}-grant-movement-${mode}-feet-${index}`, Number.isInteger(current) ? current : 30, FEET_MIN, FEET_MAX);
          feet.step = "5";
          feet.setAttribute("aria-label", `${label}速度幾呎`);
          const unit = element("span", "user-content-choice-text", "呎");
          line.body.append(select, feet, unit);
          const entry = { select, feet, unit };
          if (mode === "fly") {
            entry.hover = compactCheck(`${prefix}-grant-movement-hover-${index}`, "hover", movement.hover === true, "可以懸停");
            line.body.append(entry.hover.label);
          }
          panel.append(line.line, fieldMessages.get(feet));
          select.addEventListener("change", () => row.syncMode());
          row.extra.modes[mode] = entry;
        });
        const minimumLine = compactLine("步行至少");
        row.extra.walkMinimum = numberInput(`${prefix}-grant-movement-minimum-${index}`, Number.isInteger(movement.minimum) ? movement.minimum : "", FEET_MIN, FEET_MAX);
        row.extra.walkMinimum.step = "5";
        row.extra.walkMinimum.setAttribute("aria-label", "步行速度至少幾呎");
        minimumLine.body.append(row.extra.walkMinimum, element("span", "user-content-choice-text", "呎（選填；角色原本的步行速度較快時，以原本的為準）"));
        panel.append(minimumLine.line, fieldMessages.get(row.extra.walkMinimum));
        row.extra.modes.swim.select.setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.extra.modes.swim.select, message);
      }
      // B 層固定加值（第 7 步）：加值與條件；無甲 AC 是算法與條件；敏捷上限沒有要填的。
      if (key === "acBonus") {
        row.extra.value = bonusValueControl(`${prefix}-grant-ac-value-${index}`, value?.value, "AC 加值", { numbersOnly: itemEffects });
        row.extra.condition = conditionSelect(`${prefix}-grant-ac-condition-${index}`, [["", "一律"],
          ...(itemEffects ? ["unarmored"] : BONUS_CONDITIONS.acBonus).map(id => [id, BONUS_CONDITION_LABELS[id]])], value?.condition);
        const conditionLine = compactLine("條件", row.extra.condition);
        const equipmentNote = element("p", "user-content-note");
        panel.append(compactLine("加值", ...row.extra.value.nodes).line, conditionLine.line, equipmentNote);
        row.syncItemKind = () => {
          const kind = itemEffects ? itemKind() : "";
          const canBeUnarmored = !itemEffects || !kind || itemAllowsEffect("acCondition", kind);
          row.extra.condition.options[1].disabled = !canBeUnarmored;
          conditionLine.line.hidden = !canBeUnarmored && !row.extra.condition.value;
          equipmentNote.textContent = ITEM_AC_EQUIPMENT_NOTES[kind] || "";
          equipmentNote.hidden = !equipmentNote.textContent;
        };
        row.extra.condition.addEventListener("change", row.syncItemKind);
        row.syncItemKind();
      }
      if (key === "unarmoredAc") {
        const current = isPlainObject(value) ? value : itemEffects ? { base: 13, condition: "noArmor" } : { ability: "con", condition: "noArmor" };
        row.extra.kind = selectInput(`${prefix}-grant-unarmored-kind-${index}`, [["ability", "10＋敏捷＋另一項屬性"], ["base", "固定數字＋敏捷"]],
          current.base !== undefined ? "base" : "ability");
        row.extra.kind.setAttribute("aria-label", "無甲 AC 的算法");
        row.extra.ability = selectInput(`${prefix}-grant-unarmored-ability-${index}`, ABILITIES.filter(([id]) => id !== "dex"), current.ability || "con");
        row.extra.ability.setAttribute("aria-label", "另一項屬性");
        row.extra.base = numberInput(`${prefix}-grant-unarmored-base-${index}`, Number.isInteger(current.base) ? current.base : 13, UNARMORED_AC_BASE.min, UNARMORED_AC_BASE.max);
        row.extra.base.setAttribute("aria-label", "固定數字");
        row.extra.baseUnit = element("span", "user-content-choice-text", "＋敏捷");
        row.extra.condition = conditionSelect(`${prefix}-grant-unarmored-condition-${index}`, [["noArmor", "沒穿護甲時（可以拿盾牌）"],
          ["unarmored", BONUS_CONDITION_LABELS.unarmored]], current.condition);
        const conditionLine = compactLine("條件", row.extra.condition);
        panel.append(compactLine("算法", row.extra.kind, row.extra.ability, row.extra.base, row.extra.baseUnit).line, fieldMessages.get(row.extra.base),
          conditionLine.line, element("p", "user-content-note", itemEffects ? "沒穿護甲時的基礎 AC（加敏捷調整值），和職業的無甲防禦比較，用最高的那一個。"
            : "和職業的無甲防禦、魔法物品的基礎 AC 比較，用最高的那一個。"));
        // 自訂物品照內建魔法物品（大法師法袍）：只有「固定數字＋敏捷」，沒穿護甲時算。
        if (itemEffects) {
          row.extra.kind.value = "base";
          row.extra.kind.hidden = true;
          row.extra.condition.value = "noArmor";
          conditionLine.line.hidden = true;
        }
        const syncKind = () => {
          const base = row.extra.kind.value === "base";
          row.extra.ability.hidden = base;
          row.extra.base.hidden = !base;
          row.extra.baseUnit.hidden = !base;
        };
        row.extra.kind.addEventListener("change", syncKind);
        syncKind();
      }
      if (key === "mediumArmorDexMax") panel.append(element("p", "user-content-note", "中甲的敏捷調整值最多加到 +3（原本 +2）。"));
      // 7b：豁免加值（全部豁免／指定豁免）、檢定加值（所有屬性檢定／指定技能）、先攻加值；範圍那一欄叫「適用」。
      if (key === "saveBonus" || key === "checkBonus") {
        const save = key === "saveBonus";
        const range = isPlainObject(value) && Array.isArray(value[save ? "saves" : "skills"]) ? value[save ? "saves" : "skills"] : null;
        // 自訂物品的豁免加值只有全部豁免（照內建魔法物品，例如防護戒指）。
        const name = `${prefix}-grant-${save ? "save" : "check"}-range-${index}`;
        row.extra.all = compactRadio(`${name}-all`, name, "all", !range, save ? "全部豁免" : "所有屬性檢定");
        row.extra.some = compactRadio(`${name}-some`, name, "some", Boolean(range), save ? "指定豁免" : "指定技能");
        const pickLine = compactLine("");
        if (save) {
          row.extra.saves = ABILITIES.map(([ability, text]) => compactCheck(`${prefix}-grant-save-${index}-${ability}`, ability, Boolean(range?.includes(ability)), text));
          const wrap = element("div", "user-content-ticks");
          row.extra.saves.forEach(check => wrap.appendChild(check.label));
          pickLine.body.appendChild(wrap);
          row.extra.rangeMessage = attachFieldMessage(row.extra.saves[0].input);
          row.extra.rangeTarget = row.extra.saves[0].input;
        } else {
          row.extra.skills = itemPicker(`${prefix}-grant-check-skills-${index}`, "＋ 加入技能", [["技能", skillNames().map(skill => [skill, skill])]], range || [], "（沒有技能資料）", "加入技能");
          pickLine.body.append(...row.extra.skills.nodes);
          row.extra.rangeMessage = attachFieldMessage(row.extra.skills.select);
          row.extra.rangeTarget = row.extra.skills.select;
        }
        row.extra.value = bonusValueControl(`${prefix}-grant-${save ? "save" : "check"}-value-${index}`, value?.value, save ? "豁免加值" : "檢定加值", { numbersOnly: itemEffects });
        const rangeLine = compactLine("適用", row.extra.all.label, row.extra.some.label);
        panel.append(rangeLine.line, pickLine.line, row.extra.rangeMessage, compactLine("加值", ...row.extra.value.nodes).line);
        if (itemEffects && save) {
          row.extra.all.input.checked = true;
          row.extra.some.input.checked = false;
          rangeLine.line.hidden = true;
        }
        const syncRange = () => { pickLine.line.hidden = !row.extra.some.input.checked; };
        [row.extra.all.input, row.extra.some.input].forEach(input => input.addEventListener("change", syncRange));
        syncRange();
        if (!save) panel.append(element("p", "user-content-note", "所有屬性檢定也加在先攻。"));
      }
      if (key === "initiativeBonus") {
        row.extra.value = bonusValueControl(`${prefix}-grant-initiative-value-${index}`, value?.value, "先攻加值", { numbersOnly: itemEffects });
        panel.append(compactLine("加值", ...row.extra.value.nodes).line);
      }
      // 屬性值（7c，只有自訂物品的奇物）：設為 N（11～30），或 +N（1～10）最高 M（11～30），照內建魔法物品（巨人之力腰帶、禦傷頭冠）。
      if (key === "abilityScore") {
        const current = isPlainObject(value) ? value : { ability: "str", set: 19 };
        row.extra.ability = selectInput(`${prefix}-grant-ability-score-${index}`, ABILITIES, current.ability || "str");
        row.extra.ability.setAttribute("aria-label", "哪一項屬性");
        row.extra.mode = selectInput(`${prefix}-grant-ability-mode-${index}`, [["set", "設為"], ["bonus", "增加"]], current.bonus !== undefined ? "bonus" : "set");
        row.extra.mode.setAttribute("aria-label", "設為或增加");
        row.extra.set = numberInput(`${prefix}-grant-ability-set-${index}`, Number.isInteger(current.set) ? current.set : 19, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
        row.extra.set.setAttribute("aria-label", "設為多少");
        row.extra.bonus = numberInput(`${prefix}-grant-ability-bonus-${index}`, Number.isInteger(current.bonus) ? current.bonus : 2, 1, BONUS_VALUE_MAX);
        row.extra.bonus.setAttribute("aria-label", "增加多少");
        row.extra.max = numberInput(`${prefix}-grant-ability-max-${index}`, Number.isInteger(current.max) ? current.max : 22, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
        row.extra.max.setAttribute("aria-label", "最高多少");
        const plus = element("span", "user-content-choice-text", "+");
        const maxText = element("span", "user-content-choice-text", "最高");
        panel.append(compactLine("屬性", row.extra.ability, row.extra.mode).line,
          compactLine("數值", row.extra.set, plus, row.extra.bonus, maxText, row.extra.max).line,
          fieldMessages.get(row.extra.set), fieldMessages.get(row.extra.bonus), fieldMessages.get(row.extra.max),
          element("p", "user-content-note", "設為：屬性值比這個低時改成這個數字。增加：加上這個數字，但不超過最高。"));
        const syncMode = () => {
          const set = row.extra.mode.value === "set";
          row.extra.set.hidden = !set;
          [plus, row.extra.bonus, maxText, row.extra.max].forEach(node => { node.hidden = set; });
        };
        row.extra.mode.addEventListener("change", syncMode);
        syncMode();
      }
      // 攻擊加值：適用（所有武器／近戰武器／遠程武器）、命中與傷害（都可以選「不加」，至少一個）。
      if (key === "attackBonus") {
        const fresh = !isPlainObject(value);
        const weaponTypes = Object.entries(ATTACK_BONUS_WEAPON_LABELS);
        if (stateGrants) weaponTypes.push(["meleeWeapon", "近戰武器（不含徒手）"]);
        row.extra.weapons = selectInput(`${prefix}-grant-attack-weapons-${index}`, weaponTypes, value?.weapons || "");
        row.extra.weapons.setAttribute("aria-label", "適用的武器");
        row.extra.attack = bonusValueControl(`${prefix}-grant-attack-hit-${index}`, fresh ? 1 : value.attack, "命中加值", { allowNone: true, numbersOnly: itemEffects });
        row.extra.damage = bonusValueControl(`${prefix}-grant-attack-damage-${index}`, fresh ? 1 : value.damage, "傷害加值", { allowNone: true, numbersOnly: itemEffects, diceOptions: itemEffects ? [] : ATTACK_DAMAGE_DICE });
        row.extra.partsMessage = attachFieldMessage(row.extra.attack.select);
        const weaponsLine = compactLine("適用", row.extra.weapons);
        panel.append(weaponsLine.line, compactLine("命中", ...row.extra.attack.nodes).line,
          compactLine(itemEffects ? "固定傷害加值" : "傷害", ...row.extra.damage.nodes).line, row.extra.partsMessage);
        if (stateGrants) {
          row.extra.attackAbility = selectInput(prefix + "-grant-attack-ability-" + index, [["", "不限"], ["str", "力量"], ["dex", "敏捷"]], value?.ability || "");
          row.extra.attackAbility.setAttribute("aria-label", "使用的攻擊屬性");
          panel.append(compactLine("攻擊屬性", row.extra.attackAbility).line);
        }
        // 自訂物品的攻擊加值只加在拿著這件武器的攻擊（照內建魔法武器）。
        if (itemEffects) {
          row.extra.weapons.value = "";
          weaponsLine.line.hidden = true;
          row.extra.extraDice = selectInput(`${prefix}-grant-extra-dice-${index}`, [["", "不加"], ...ATTACK_DAMAGE_DICE.map(dice => [dice, dice])], value?.extraDamage?.dice || "");
          row.extra.extraType = selectInput(`${prefix}-grant-extra-type-${index}`, [["weapon", "同武器"], ...damageTypes().map(id => [id, damageLabel(id)])], value?.extraDamage?.type || "weapon");
          row.extra.extraDice.setAttribute("aria-label", "額外傷害骰");
          row.extra.extraType.setAttribute("aria-label", "額外傷害類型");
          panel.append(compactLine("額外傷害骰", row.extra.extraDice).line, compactLine("額外傷害類型", row.extra.extraType).line);
          panel.append(element("p", "user-content-note", "只加在拿著這件武器的攻擊。"));
        }
      }
      // 法術各欄可選固定數字或「不加」，治療量另可選骰式。
      if (key === "spellBonus") {
        const fresh = !isPlainObject(value);
        for (const name of SPELL_BONUS_PARTS) {
          const label = SPELL_BONUS_LABELS[name];
          const initial = fresh && (name === "attack" || name === "dc") ? 1 : value?.[name];
          const control = bonusValueControl(`${prefix}-grant-spell-${name}-${index}`, initial, label + "加值", { numbersOnly: true, allowNone: true, diceOptions: name === "healing" ? HEALING_BONUS_DICE : [] });
          row.extra[name] = control;
          panel.append(compactLine(label, ...control.nodes).line);
        }
        row.extra.partsMessage = attachFieldMessage(row.extra.attack.select);
        panel.append(row.extra.partsMessage);
      }
      if (key === "speedBonus") {
        row.extra.feet = numberInput(`${prefix}-grant-speed-value-${index}`, Number.isInteger(value?.value) ? value.value : 10, SPEED_BONUS.min, SPEED_BONUS.max);
        row.extra.feet.step = "5";
        row.extra.feet.setAttribute("aria-label", "速度加幾呎");
        row.extra.condition = conditionSelect(`${prefix}-grant-speed-condition-${index}`, [["", "一律"],
          ...BONUS_CONDITIONS.speedBonus.map(id => [id, BONUS_CONDITION_LABELS[id]])], value?.condition);
        const conditionLine = compactLine("條件", row.extra.condition);
        panel.append(compactLine("加值", element("span", "user-content-choice-text", "+"), row.extra.feet, element("span", "user-content-choice-text", "呎")).line,
          fieldMessages.get(row.extra.feet), conditionLine.line);
        if (!itemEffects) {
          const useFormula = compactCheck(row.extra.feet.id + "-use-formula", "1", Boolean(value?.value?.formula), "改用公式");
          const formula = bonusFormulaControl(row.extra.feet.id, "速度加值（5～60 呎，5 的倍數）", value?.value, () => useFormula.input.checked);
          row.extra.formula = formula;
          panel.insertBefore(useFormula.label, conditionLine.line);
          panel.insertBefore(formula.box, conditionLine.line);
          const sync = () => {
            formula.refresh();
            row.extra.feet.disabled = useFormula.input.checked;
            row.extra.feet.parentElement.hidden = useFormula.input.checked;
          };
          useFormula.input.addEventListener("change", sync);
          sync();
        }
        // 自訂物品的速度加值沒有條件（生效就算）。
        if (itemEffects) {
          row.extra.condition.value = "";
          conditionLine.line.hidden = true;
        }
      }
      if (key === "hitPoints") {
        const fixed = isPlainObject(value) && value.fixed !== undefined;
        row.extra.kind = selectInput(`${prefix}-grant-hp-kind-${index}`, [["perLevel", "每級"], ["fixed", "固定"]], fixed ? "fixed" : "perLevel");
        row.extra.kind.setAttribute("aria-label", "最大 HP 每級或固定");
        row.extra.amount = numberInput(`${prefix}-grant-hp-value-${index}`, fixed ? value.fixed : value?.perLevel || 1, 1, fixed ? HIT_POINT_BONUS.fixed : HIT_POINT_BONUS.perLevel);
        row.extra.amount.setAttribute("aria-label", "最大 HP 加多少");
        row.extra.kind.addEventListener("change", () => { row.extra.amount.max = String(HIT_POINT_BONUS[row.extra.kind.value]); });
        panel.append(compactLine("加值", row.extra.kind, element("span", "user-content-choice-text", "+"), row.extra.amount).line, fieldMessages.get(row.extra.amount),
          element("p", "user-content-note", perLevelHpNote || (itemEffects ? "每級依角色總等級計算，固定加值只加一次。" : "每級：專長、種族照角色等級，子職照職業等級。")));

      }
      if (row.count) panel.append(fieldMessages.get(row.count));
      panel.append(message);
      element_.append(head, panel);
      row.syncMode = () => {
        const mode = row.mode?.value || modes[0] || "";
        if (row.checksHead) row.checksHead.textContent = mode === "fixed" || !modes.length ? "項目" : "從";
        if (row.count && key !== "tools" && !mixed) countWrap.hidden = mode === "fixed";
        // 玩家選 0 項時，「從」那一行收起。
        if (row.fromLine) row.fromLine.line.hidden = Number(row.count.value || 0) === 0;
        syncRepeatNote();
        if (row.extra.either) row.extra.either.label.closest(".user-content-line").hidden = mode !== "sheet";
        // 移動：選「指定呎數」才出呎數框；飛行選了才能勾懸停。
        Object.entries(row.extra.modes || {}).forEach(([mode, entry]) => {
          entry.feet.hidden = entry.select.value !== "feet";
          entry.unit.hidden = entry.feet.hidden;
          if (entry.hover) {
            entry.hover.input.disabled = !entry.select.value;
            if (!entry.select.value) entry.hover.input.checked = false;
          }
        });
        if (row.extra.note) {
          const [dice, freeHands] = [row.extra.dice, row.extra.freeHands].map(select => UNARMED_STRIKE_DICE.indexOf(select.value));
          row.extra.note.hidden = !(dice >= 0 && freeHands >= 0 && freeHands <= dice);
        }
      };
      row.mode?.addEventListener("change", () => {
        // 換到玩家選／技能頁勾時，什麼都沒勾就先全部勾上（預設全部）；換回固定時全部勾著就清空。
        const checked = row.checks.filter(check => check.checked).length;
        if (row.mode.value !== "fixed" && !checked) row.checks.forEach(check => { check.checked = true; });
        else if (row.mode.value === "fixed" && checked === row.checks.length) row.checks.forEach(check => { check.checked = false; });
        row.syncMode();
      });
      [row.extra.dice, row.extra.freeHands].filter(Boolean).forEach(select => select.addEventListener("change", row.syncMode));
      // 摘要；還沒設定時寫「還沒設定」（不用全形括號，開頭才會和其他行的摘要對齊）。
      function refreshSummary() {
        const text = describeGrantRow(row);
        summary.hidden = !panel.hidden && !text;
        summary.textContent = text || "還沒設定";
        summary.classList.toggle("user-content-grant__summary--empty", !text);
      }
      panel.addEventListener("input", refreshSummary);
      panel.addEventListener("change", refreshSummary);
      const setExpanded = open => {
        panel.hidden = !open;
        edit.setAttribute("aria-expanded", String(open));
        element_.classList.toggle("is-open", open);
        refreshSummary();
      };
      edit.addEventListener("click", () => {
        setExpanded(panel.hidden);
        if (!panel.hidden) (row.mode || row.count || row.checks[0] || panel.querySelector("input, select"))?.focus();
      });
      grantExpanders.set(element_, () => setExpanded(true));
      row.refreshSummary = () => refreshSummary();
      remove.addEventListener("click", () => {
        grantRows = grantRows.filter(other => other !== row);
        element_.remove();
        syncGrantMenu();
        syncRepeatNote();
        grantMenu.focus();
      });
      // 依「新增給予」選單的順序排。
      const order = Object.keys(GRANT_ITEMS);
      const next = grantRows.find(other => order.indexOf(other.key) > order.indexOf(key));
      grantList.insertBefore(element_, next?.element || null);
      grantRows.push(row);
      row.syncMode();
      setExpanded(expanded);
      syncGrantMenu();
      if (expanded) (row.mode || row.count || row.checks[0] || panel.querySelector("input, select"))?.focus();
    }

    /**
     * 讀一行給予，回傳 grants 的那幾個鍵（{ saves: [...] }、{ weapons, improvisedWeapons, weaponMastery } 等）；
     * flag 有給時檢查並標出錯誤（儲存時），沒給時寬鬆讀（收起時的摘要）。
     */
    function readGrantRow(row, flag = null) {
      const key = row.key;
      const mode = row.mode?.value || GRANT_ITEMS[key].modes[0] || "fixed";
      const checked = row.checks.filter(check => check.checked).map(check => check.value);
      const count = row.count ? Number(row.count.value) : 0;
      if (key === "tools") {
        if (!Number.isInteger(count) || count < 1 || count > PROFICIENCY_GRANT_MAX) {
          flag?.(`請填 1～${PROFICIENCY_GRANT_MAX}。`, row.count);
          return {};
        }
        return { tools: count };
      }
      if (key === "weapons") {
        const mastery = Number(row.extra.mastery.value || 0);
        const result = {};
        const weapons = extrasOf(grants0.weapons, WEAPON_GRANT_KEYS);
        const categories = row.extra.categories.filter(check => check.checked).map(check => check.value);
        const items = row.extra.items.values;
        const groups = row.extra.propertyGroups.flatMap(entry => {
          const properties = entry.checks.filter(check => check.checked).map(check => check.value);
          if (!properties.length) {
            flag?.("每一組至少勾一種屬性（不要的那組按 ✕ 刪掉）。", entry.checks[0]);
            return [];
          }
          return [{ ...entry.extras, categories: entry.category.value === "both" ? ["simple", "martial"] : [entry.category.value], properties }];
        });
        if (categories.length) weapons.categories = categories;
        if (items.length) weapons.items = items;
        if (groups.length) weapons.withProperty = groups;
        if (WEAPON_GRANT_KEYS.some(name => weapons[name])) result.weapons = weapons;
        if (!Number.isInteger(mastery) || mastery < 0 || mastery > PROFICIENCY_GRANT_MAX) flag?.(`武器精通請填 0～${PROFICIENCY_GRANT_MAX}。`, row.extra.mastery);
        else if (mastery) result.weaponMastery = mastery;
        if (!Object.keys(result).length && !row.extra.propertyGroups.length) flag?.("請至少勾一項、指定武器或填精通幾種。", row.extra.categories[0]);
        return result;
      }
      if (key === "armor") {
        const items = row.extra.armorItems.values;
        if (!checked.length && !items.length) {
          flag?.(!allowUserEquipment && row.extra.armorItems.select.disabled ? "請至少勾一項。" : "請至少勾一項或指定一件護甲。", row.checks[0]);
          return {};
        }
        return { ...(checked.length ? { armor: checked } : {}), ...(items.length ? { armorItems: items } : {}) };
      }
      const feetValue = (input, required) => {
        const text = String(input.value).trim();
        if (!text && !required) return undefined;
        const feet = Number(text);
        if (!isFeet(feet)) {
          flag?.(`請填 ${FEET_MIN}～${FEET_MAX}，5 的倍數。`, input);
          return null;
        }
        return feet;
      };
      if (key === "darkvision") {
        const feet = feetValue(row.extra.feet, true);
        return Number.isInteger(feet) ? { darkvision: feet } : {};
      }
      if (key === "acFinal" || key === "hitDieHealingBonus") {
        const amount = Number(row.extra.amount.value);
        if (!row.extra.amount.value.trim() || normalizeBonusGrant(key, amount) === null) {
          flag?.(key === "acFinal" ? "請填 0～99。" : "請填 1～999。", row.extra.amount);
          return {};
        }
        return { [key]: amount };
      }
      if (key === "hitDieMaximum") return { hitDieMaximum: true };
      if (key === "acMinimum" || key === "wildShapeAc") {
        const base = Number(row.extra.base.value);
        const { min, max } = key === "acMinimum" ? AC_MINIMUM_BASE : { min: 10, max: 20 };
        if (!Number.isInteger(base) || base < min || base > max) {
          flag?.(`基礎 AC 請填 ${min}～${max}。`, row.extra.base);
          return {};
        }
        const ability = row.extra.ability.value;
        return { [key]: { ...extrasOf(grants0[key], ["base", "ability", "wildShapeOnly"]), base, ...(ability ? { ability } : {}),
          ...(row.extra.form?.value === "wildShape" ? { wildShapeOnly: true } : {}) } };
      }
      if (key === "wildShapeTempHp") return { wildShapeTempHp: { multiplier: Number(row.extra.multiplier.value) } };
      if (key === "wildShapeCasting") return { wildShapeCasting: true };
      if (key === "wildShapeMaxCr") {
        if (!allowGrant(key)) {
          flag?.("只有德魯伊的子職能用這一項，請刪掉這一行。", row.extra.kind);
          return {};
        }
        if (row.extra.kind.value === "fixed") return { wildShapeMaxCr: { cr: row.extra.cr.value } };
        return { wildShapeMaxCr: { divisor: Number(row.extra.kind.value), ...(row.extra.minimum.value ? { minimum: row.extra.minimum.value } : {}) } };
      }
      // B 層固定加值（第 7 步）。
      if (key === "acBonus") {
        const condition = row.extra.condition.value;
        if (condition && row.extra.condition.selectedOptions[0]?.disabled) {
          flag?.("這件物品裝備時會穿著護甲或拿著盾牌，請將條件改為「一律」。", row.extra.condition);
          return {};
        }
        return { acBonus: { ...extrasOf(grants0.acBonus, ["value", "condition"]), value: row.extra.value.read(), ...(condition ? { condition } : {}) } };
      }
      if (key === "unarmoredAc") {
        const extras = extrasOf(grants0.unarmoredAc, ["ability", "base", "condition"]);
        const condition = row.extra.condition.value;
        if (row.extra.kind.value === "ability") return { unarmoredAc: { ...extras, ability: row.extra.ability.value, condition } };
        const base = Number(row.extra.base.value);
        if (!Number.isInteger(base) || base < UNARMORED_AC_BASE.min || base > UNARMORED_AC_BASE.max) {
          flag?.(`請填 ${UNARMORED_AC_BASE.min}～${UNARMORED_AC_BASE.max}。`, row.extra.base);
          return {};
        }
        return { unarmoredAc: { ...extras, base, condition } };
      }
      if (key === "mediumArmorDexMax") return { mediumArmorDexMax: MEDIUM_ARMOR_DEX_MAX };
      if (key === "abilityScore") {
        const ability = row.extra.ability.value;
        const number = (input, min, max) => {
          const value = Number(input.value);
          if (Number.isInteger(value) && value >= min && value <= max) return value;
          flag?.(`請填 ${min}～${max}。`, input);
          return null;
        };
        if (row.extra.mode.value === "set") {
          const set = number(row.extra.set, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
          return set === null ? {} : { abilityScore: { ability, set } };
        }
        const bonus = number(row.extra.bonus, 1, BONUS_VALUE_MAX);
        const max = number(row.extra.max, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
        return bonus === null || max === null ? {} : { abilityScore: { ability, bonus, max } };
      }
      if (key === "saveBonus" || key === "checkBonus") {
        const save = key === "saveBonus";
        const rangeKey = save ? "saves" : "skills";
        const result = { ...extrasOf(grants0[key], ["value", rangeKey]), value: row.extra.value.read() };
        if (!row.extra.some.input.checked) return { [key]: result };
        const range = save ? row.extra.saves.filter(check => check.input.checked).map(check => check.input.value) : row.extra.skills.values;
        if (!range.length) {
          flag?.(save ? "請至少勾一項豁免。" : "請至少加入一項技能。", row.extra.rangeTarget);
          return {};
        }
        return { [key]: { ...result, [rangeKey]: save ? range : skillNames().filter(skill => range.includes(skill)) } };
      }
      if (key === "initiativeBonus") return { initiativeBonus: { ...extrasOf(grants0.initiativeBonus, ["value"]), value: row.extra.value.read() } };
      if (key === "attackBonus" || key === "spellBonus") {
        const attackBonus = key === "attackBonus";
        const names = attackBonus ? ["attack", "damage"] : SPELL_BONUS_PARTS;
        const parts = Object.fromEntries(names.map(name => [name, row.extra[name].read()]).filter(([, part]) => part !== undefined));
        if (row.extra.extraDice?.value) parts.extraDamage = { dice: row.extra.extraDice.value, type: row.extra.extraType.value };
        if (!Object.keys(parts).length) {
          flag?.(attackBonus ? "命中或傷害至少要加一項。" : "請至少選一項法術加值。", row.extra.attack.select);
          return {};
        }
        const weapons = attackBonus ? row.extra.weapons.value : "";
        const ability = row.extra.attackAbility?.value;
        const fields = attackBonus ? [...names, ...(itemEffects ? ["extraDamage"] : []), "weapons", ...(stateGrants ? ["ability"] : [])] : names;
        return { [key]: { ...extrasOf(grants0[key], fields), ...parts, ...(weapons ? { weapons } : {}), ...(ability ? { ability } : {}) } };
      }
      if (key === "speedBonus") {
        const formula = row.extra.formula;
        const feet = formula && !formula.box.hidden ? formula.read() : Number(row.extra.feet.value);
        if (!feet?.formula && (!Number.isInteger(feet) || feet < SPEED_BONUS.min || feet > SPEED_BONUS.max || feet % 5 !== 0)) {
          flag?.(`請填 ${SPEED_BONUS.min}～${SPEED_BONUS.max}，5 的倍數。`, row.extra.feet);
          return {};
        }
        const condition = row.extra.condition.value;
        return { speedBonus: { ...extrasOf(grants0.speedBonus, ["value", "condition"]), value: feet, ...(condition ? { condition } : {}) } };
      }
      if (key === "hitPoints") {
        const kind = row.extra.kind.value;
        const amount = Number(row.extra.amount.value);
        if (!Number.isInteger(amount) || amount < 1 || amount > HIT_POINT_BONUS[kind]) {
          flag?.(`請填 1～${HIT_POINT_BONUS[kind]}。`, row.extra.amount);
          return {};
        }
        return { hitPoints: { ...extrasOf(grants0.hitPoints, ["perLevel", "fixed"]), [kind]: amount } };
      }
      if (key === "deathSaveMinimum") {
        const minimum = Number(row.extra.minimum.value);
        if (!Number.isInteger(minimum) || minimum < DEATH_SAVE_MINIMUM.min || minimum > DEATH_SAVE_MINIMUM.max) {
          flag?.(`請填 ${DEATH_SAVE_MINIMUM.min}～${DEATH_SAVE_MINIMUM.max}。`, row.extra.minimum);
          return {};
        }
        return { deathSaveMinimum: minimum };
      }
      if (key === "movement") {
        const movement = extrasOf(grants0.movement, MOVEMENT_KEYS);
        Object.entries(row.extra.modes).forEach(([mode, entry]) => {
          if (entry.select.value === "speed") movement[mode] = "speed";
          else if (entry.select.value === "feet") {
            const feet = feetValue(entry.feet, true);
            if (Number.isInteger(feet)) movement[mode] = feet;
          }
          if (entry.hover?.input.checked && movement[mode] !== undefined) movement.hover = true;
        });
        const minimum = feetValue(row.extra.walkMinimum, false);
        if (Number.isInteger(minimum)) movement.minimum = minimum;
        const set = Object.keys(movement).filter(name => MOVEMENT_KEYS.includes(name) && name !== "hover");
        if (!set.length) {
          if (Object.values(row.extra.modes).every(entry => !entry.select.value) && !String(row.extra.walkMinimum.value).trim()) {
            flag?.("請至少設定一種移動方式。", row.extra.modes.swim.select);
          }
          return {};
        }
        return { movement };
      }
      if (key === "unarmedStrike") {
        const [dice, freeHandsDice] = [row.extra.dice.value, row.extra.freeHands.value];
        const original = grants0.unarmedStrike;
        const type = row.extra.type.value === "bludgeoning" && original?.type !== "bludgeoning" ? "" : row.extra.type.value;
        const ability = row.extra.ability.value === "str" && original?.ability !== "str" ? "" : row.extra.ability.value;
        if (!dice && !freeHandsDice && !type && !ability) {
          flag?.("請選骰子，或改類型、屬性。", row.extra.dice);
          return {};
        }
        return { unarmedStrike: { ...extrasOf(grants0.unarmedStrike, ["dice", "freeHandsDice", "type", "ability"]), ...(dice ? { dice } : {}),
          ...(freeHandsDice ? { freeHandsDice } : {}), ...(type ? { type } : {}), ...(ability ? { ability } : {}) } };
      }
      if (mode === "mixed") {
        // 語言的「自己寫」：和清單語言同名、兩格同名時擋下；寫了就算這一項有填。
        const nameInputs = key === "languages" ? row.extra.names || [] : [];
        const languageNames = [];
        nameInputs.forEach(input => {
          const name = input.value.trim();
          if (!name) return;
          const listed = listLanguageForName(name);
          if (listed) flag?.(`請直接勾清單裡的${listed.label}。`, input);
          else if (languageNames.includes(name)) flag?.("兩格寫了同一種語言。", input);
          else if (CONTROL_CHARS.test(name)) flag?.("語言名稱不能有換行或控制字元。", input);
          else languageNames.push(name);
        });
        const withNames = result => (languageNames.length ? { ...result, languageNames } : result);
        const fromChecked = row.fromChecks.filter(check => check.checked && !check.disabled).map(check => check.value);
        if (languageNames.length && !count && !checked.length) return { languageNames };
        if (!Number.isInteger(count) || count < 0 || count > 18) {
          flag?.("請填 0～18。", row.count);
          return withNames(checked.length ? { [key]: checked } : {});
        }
        if (!count) {
          if (!checked.length) flag?.(fixedOnly ? "請至少勾一項。" : `固定${key === "languages" ? "、自己寫" : ""}或玩家選，至少要填一個。`, row.checks[0]);
          return withNames(checked.length ? { [key]: checked } : {});
        }
        if (!fromChecked.length) {
          flag?.("請至少勾一項給玩家選。", row.fromChecks[0]);
          return withNames(checked.length ? { [key]: checked } : {});
        }
        if (count > fromChecked.length) {
          flag?.(fromChecked.length > 1 ? `請填 0～${fromChecked.length}。` : "請填 0 或 1。", row.count);
          if (!flag) return withNames(checked.length ? { [key]: checked } : {});
        }
        const range = row.fromChecks.filter(check => !check.disabled).length;
        return withNames({ [key]: { ...extrasOf(row.extras, ["fixed"]), ...(checked.length ? { fixed: checked } : {}), choose: count,
          ...(fromChecked.length < range ? { from: fromChecked } : {}) } });
      }
      if (!checked.length) {
        flag?.("請至少勾一項。", row.checks[0]);
        return {};
      }
      if (mode === "fixed") return { [key]: checked };
      const size = checked.length;
      if (!Number.isInteger(count) || count < 1 || count > size) {
        flag?.(size > 1 ? `請填 1～${size}。` : "請填 1。", row.count);
        if (!flag) return {};
      }
      return { [key]: { ...row.extras, choose: count, ...(size < row.checks.length ? { from: checked } : {}),
        ...(mode === "sheet" && row.extra.either?.input.checked ? { expertiseIfProficient: true } : {}) } };
    }
    // 收起時的一行摘要（和角色卡「給予：」同一套文字）。
    const describeGrantRow = row => {
      const value = readGrantRow(row);
      // 左邊已經寫了項目名稱，摘要拿掉開頭的「豁免熟練：」這類字頭。
      return Object.keys(value).length ? grantItemText(row.key, value, [], { abilityMax: abilityMax(), stateGrants, item: itemEffects }).replace(/^[^：（]+：/u, "") : "";
    };

    // 既有的給予各一行（收起）。
    Object.keys(GRANT_ITEMS).forEach(key => {
      if (GRANT_ITEMS[key].stateOnly && !stateGrants) return;
      if (key === "weapons") {
        if (["weapons", "improvisedWeapons", "weaponMastery"].some(name => grants0[name] !== undefined)) {
          addGrantRow(key, { weapons: grants0.weapons, improvisedWeapons: grants0.improvisedWeapons, weaponMastery: grants0.weaponMastery });
        }
      } else if (key === "armor") {
        if (grants0.armor !== undefined || grants0.armorItems !== undefined) addGrantRow(key, { armor: grants0.armor || [], armorItems: grants0.armorItems || [] });
      } else if (key === "languages" && grants0.languages === undefined && grants0.languageNames !== undefined) addGrantRow(key, []);
      else if (grants0[key] !== undefined) addGrantRow(key, grants0[key]);
    });
    // 沒有既有的給予時也要先整理一次選單：一打開就只列這個視窗能加的項目（自訂物品沒有數值加值與熟練類）。
    syncGrantMenu();
    syncGrantNotes();
    return {
      box: stateGrants || itemEffects || inline ? grantBox
        : foldEditor(grantBox, () => grantRows.length ? grantRows.length + " 項" : "",
          "符合條件時，角色卡會自動套用以下效果。例如，取得這項能力後，移動速度增加 10 呎。"),
      showGrantLine: showGrantLine.input,
      syncRepeatNote,
      // 換了允許的項目（自訂子職換職業）時重新整理「＋新增給予」選單。
      syncAllowed: () => syncGrantMenu(),
      refreshSummaries: () => grantRows.forEach(row => row.refreshSummary()),
      keys: () => grantRows.map(row => row.key),
      // 只讀畫面上有的那幾行；這一版不認得的鍵原樣留著（existing 是原本的 grants）。
      read(flag, existing) {
        const grants = extrasOf(existing, GRANT_KEYS);
        grantRows.forEach((row) => {
          // 這裡不能用的項目（換了物品種類、職業）：擋下並請玩家刪掉（荒野形態 CR 上限有自己的說法）。
          if (row.key !== "wildShapeMaxCr" && !allowGrant(row.key)) {
            flag?.(stateGrants ? "這項效果無法依狀態套用，請移除。"
              : itemEffects ? "這種物品不能有這個效果，請刪掉這一行。" : "這裡不能用這一項，請刪掉這一行。", row.edit);
            return;
          }
          Object.assign(grants, readGrantRow(row, flag));
        });
        return grants;
      }
    };
  }

  // 編輯器只更新草稿，由作品原有的寫入流程處理修訂與儲存。
  function createWorkStateEditor(original) {
    const fields = element("fieldset", "user-content-box user-content-compact");
    const label = textInput("user-work-state-name", original?.label || "", 6, { truncate: false });
    label.placeholder = "例如：守護祝福";
    const keep = choice("checkbox", { id: "user-work-state-keep", checked: Boolean(original?.keepOnLongRest), text: "長休後仍保留效果" });
    const remove = original && choice("checkbox", { id: "user-work-state-remove", text: "儲存時移除此效果" });
    let sequence = 0;
    const editor = createGrantEditor({ prefix: "user-work-state", nextIndex: () => ++sequence, grants0: original?.grants || {},
      fixedOnly: true, strictFixedChoices: true, stateGrants: true, legend: "開啟時套用的效果", allowGrant: key => STATE_GRANT_KEYS.has(key) });
    const error = element("p", "user-content-field-message");
    error.hidden = true;
    error.setAttribute("role", "alert");
    fields.append(element("legend", "", "可開關的自訂效果（選填）"),
      labeled("效果名稱（1～6 字）", label), keep.row, editor.box,
      element("p", "user-content-note", "儲存後，到跑團模式的「總覽」選「＋ 開啟自訂效果」，再選擇效果名稱。"),
      ...(remove ? [remove.row] : []), error);
    const box = foldEditor(fields, () => remove?.input.checked ? "待移除" : label.value.trim(),
      "所有角色都能在跑團時開關這個效果，不必先取得這項房規。例如，隊友施放「守護祝福」時，開啟效果讓護甲等級（AC）＋2，結束後恢復原狀。");
    const snapshot = () => JSON.stringify(Array.from(fields.querySelectorAll("input, select, textarea"), input =>
      [input.id, input.type === "checkbox" || input.type === "radio" ? input.checked : input.value]));
    const initial = snapshot();
    let invalidField;
    const clearError = () => {
      if (invalidField) {
        invalidField.removeAttribute("aria-invalid");
        setFieldMessage(invalidField, "");
        invalidField = null;
      }
      error.hidden = true;
      error.textContent = "";
    };
    fields.addEventListener("input", clearError);
    fields.addEventListener("change", clearError);
    function apply(work, onInvalid) {
      clearError();
      if (remove?.input.checked) {
        delete work.workState;
        return true;
      }
      if (initial === snapshot()) {
        if (original) work.workState = original;
        return true;
      }
      const name = cleanToggleStateLabel(label.value);
      if (!name && !label.value.trim() && !original && !keep.input.checked && !editor.keys().length) return true;
      let first;
      function flag(message, field) {
        if (first) return;
        first = field || label;
        invalidField = first;
        first.setAttribute("aria-invalid", "true");
        if (fieldMessages.has(first)) setFieldMessage(first, message);
        else {
          error.hidden = false;
          error.textContent = message;
        }
      }
      if (!name) flag("請填寫 1～6 字的效果名稱。", label);
      const grants = editor.read(flag, original?.grants);
      if (first) {
        onInvalid?.();
        grantExpanders.get(first.closest(".user-content-grant"))?.();
        revealField(first);
        first.focus();
        return false;
      }
      work.workState = { ...extrasOf(original, ["label", "keepOnLongRest", "grants"]), label: name,
        ...(keep.input.checked ? { keepOnLongRest: true } : {}), ...(Object.keys(grants).length ? { grants } : {}) };
      return true;
    }
    return { box, snapshot, apply };
  }

  return Object.freeze({ grantExpanders, createGrantEditor, createWorkStateEditor });
};
