(function (globalScope) {
  "use strict";

  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  const button = (label, act, className = "user-content-add") => {
    const control = node("button", className, label);
    control.type = "button";
    control.addEventListener("click", act);
    return control;
  };
  function field(label, control) {
    const wrapper = node("div", "user-content-field");
    const heading = node("label", "user-content-field__head", label);
    heading.htmlFor = control.id;
    const error = node("p", "user-content-field-message");
    error.id = control.id + "-error";
    error.dataset.kind = "error";
    error.hidden = true;
    control.setAttribute("aria-describedby", error.id);
    wrapper.append(heading, control, error);
    return { wrapper, heading, control, error };
  }
  function input(id, value, { type = "text", maxLength, min, max, multiline = false } = {}) {
    const control = node(multiline ? "textarea" : "input");
    control.id = id;
    control.dataset.stateTransient = "true";
    if (multiline) control.rows = 3;
    else control.type = type;
    if (maxLength) control.maxLength = maxLength;
    if (min !== undefined) control.min = min;
    if (max !== undefined) control.max = max;
    control.value = value ?? "";
    return control;
  }
  function select(id, value, options) {
    const control = node("select");
    control.id = id;
    control.dataset.stateTransient = "true";
    control.append(...options.map(([key, label]) => new Option(label, key)));
    control.value = value;
    return control;
  }
  function box(label) {
    const area = node("fieldset", "user-content-box");
    area.append(node("legend", "", label));
    return area;
  }
  const fold = (area, describe) => globalScope.UserContent.foldEditor(area, describe);
  function foldSelect(entry) {
    const area = box(entry.heading.textContent);
    entry.heading.className = "sr-only";
    area.append(entry.wrapper);
    return fold(area, () => entry.control.value ? entry.control.selectedOptions[0].text : "");
  }
  function setError(entry, message) {
    entry.error.textContent = message;
    entry.error.hidden = !message;
    if (message) entry.control.setAttribute("aria-invalid", "true");
    else entry.control.removeAttribute("aria-invalid");
    return !message;
  }
  function focusFieldError(control, message) {
    for (const target of [control, message]) {
      for (let parent = target?.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === "DETAILS") parent.open = true;
      }
    }
    control.focus({ preventScroll: true });
    const body = control.closest(".app-dialog__body");
    if (!body) return;
    const field = control.getBoundingClientRect();
    const error = message && !message.hidden ? message.getBoundingClientRect() : field;
    const top = Math.min(field.top, error.top);
    const bottom = Math.max(field.bottom, error.bottom);
    const bodyTop = body.getBoundingClientRect().top + body.clientTop;
    if (top >= bodyTop && bottom <= bodyTop + body.clientHeight) return;
    const margin = Math.max(0, (body.clientHeight - (bottom - top)) / 2);
    body.scrollTop += top - bodyTop - margin;
  }
  function checks(id, label, options, checked = [], layout = "user-class-checks") {
    const area = box(label);
    const line = node("div", "user-content-ticks " + layout);
    const controls = Object.entries(options).map(([key, text], index) => {
      const control = input(id + "-" + index, key, { type: "checkbox" });
      control.checked = checked.includes(key);
      const option = node("label", "user-content-choice");
      option.append(control, document.createTextNode(text));
      line.append(option);
      return control;
    });
    const error = node("p", "user-content-field-message");
    error.id = id + "-error";
    error.dataset.kind = "error";
    error.hidden = true;
    area.setAttribute("aria-describedby", error.id);
    area.append(line, error);
    return { wrapper: area, control: controls[0], error, values: () => controls.filter(control => control.checked).map(control => control.value) };
  }
  function observeCheckWidths(content) {
    const groups = content.querySelectorAll(".user-class-checks");
    const update = () => {
      for (const group of groups) {
        const widest = Math.max(...Array.from(group.children, option => option.getBoundingClientRect().width));
        if (widest > 0) group.style.setProperty("--user-class-check-width", `${widest}px`);
      }
    };
    update();
    if (!globalScope.ResizeObserver) return null;
    // 標籤保持原有寬度，換欄不改變尺寸；字型或標籤有變化才重算。
    const observer = new globalScope.ResizeObserver(update);
    groups.forEach(group => Array.from(group.children).forEach(option => observer.observe(option)));
    return observer;
  }
  const identityLabels = values => Object.fromEntries(values.map(value => [value, value]));
  const within = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const row = (...fields) => {
    const line = node("div", "user-content-name-row");
    line.append(...fields.map(entry => entry.wrapper));
    return line;
  };

  function classToolFields(value, groups) {
    const area = box("工具熟練（選填）");
    const fixedTools = value?.fixed ? [].concat(value.fixed) : [];
    const mode = field("取得方式", select("user-cl-tool-mode", fixedTools.length ? "fixed" : value?.chooseFrom ? "choose" : "", [
      ["", "無"], ["fixed", "指定工具"], ["choose", "由角色選擇工具"]
    ]));
    const count = field("工具數量", select("user-cl-tool-count", fixedTools.length || value?.count || 1,
      [1, 2, 3].map(n => [n, String(n)])));
    // 保留舊作品可讀的 4～6 項設定，新作品只提供 1～3 項。
    if (value?.count > 3) {
      count.control.add(new Option(String(value.count) + "（原設定）", value.count));
      count.control.value = String(value.count);
    }
    const fixed = Array.from({ length: 3 }, (_, index) => {
      const control = select("user-cl-tool-" + (index + 1), "", [["", "請選擇工具"]]);
      groups.forEach(group => {
        const section = node("optgroup");
        section.label = group.label;
        section.append(...group.options.map(tool => new Option(tool, tool)));
        control.append(section);
      });
      control.value = fixedTools[index] || "";
      return field("指定工具 " + (index + 1), control);
    });
    const allowed = checks("user-cl-tool-groups", "可選工具類別",
      Object.fromEntries(groups.map(group => [group.id, group.label])), value?.chooseFrom || groups.map(group => group.id));
    function sync() {
      const legacy = count.control.options[3];
      if (legacy) {
        legacy.disabled = mode.control.value !== "choose";
        if (legacy.disabled && legacy.selected) count.control.value = "3";
      }
      count.wrapper.hidden = !mode.control.value;
      fixed.forEach((entry, index) => { entry.wrapper.hidden = mode.control.value !== "fixed" || index >= Number(count.control.value); });
      allowed.wrapper.hidden = mode.control.value !== "choose";
    }
    mode.control.addEventListener("change", sync);
    count.control.addEventListener("change", sync);
    area.append(mode.wrapper, count.wrapper, ...fixed.map(entry => entry.wrapper), allowed.wrapper);
    sync();
    const describe = () => {
      if (mode.control.value === "choose") return `由角色選 ${count.control.value} 項`;
      if (!mode.control.value) return "";
      return fixed.slice(0, Number(count.control.value)).map(entry => entry.control.value || "待選擇").join("、");
    };
    return { area: fold(area, describe), read(flag) {
      const n = Number(count.control.value);
      if (mode.control.value === "choose") {
        const chooseFrom = allowed.values();
        const message = chooseFrom.length ? "" : "請至少選擇一個工具類別。";
        if (flag && !setError(allowed, message)) flag(allowed.control, allowed.error);
        return { chooseFrom, count: n };
      }
      if (!mode.control.value) return null;
      const names = fixed.slice(0, n).map(entry => entry.control.value);
      fixed.slice(0, n).forEach((entry, index) => {
        const message = !names[index] ? "請選擇工具。" : names.indexOf(names[index]) < index ? "請選擇不同的工具。" : "";
        if (flag && !setError(entry, message)) flag(entry.control, entry.error);
      });
      return { fixed: n === 1 ? names[0] : names };
    } };
  }

  // 指名熟練的內建武器：已選的是可移除的小方塊，後面接下拉加一項（沿用給予熟練的外觀）。
  function weaponItemsField(id, values) {
    const area = box("指定武器（選填）");
    area.classList.add("user-content-compact");
    const line = node("div", "user-content-tools");
    const list = node("span", "user-content-pick-list");
    const add = select(id + "-add", "", [["", "＋ 加入武器"]]);
    add.className = "user-content-add-select";
    add.setAttribute("aria-label", "加入指定武器");
    const definitions = globalScope.EQUIPMENT_WEAPON_DEFINITIONS || [];
    for (const [category, kind, title] of [["simple", "melee", "簡易近戰"], ["simple", "ranged", "簡易遠程"], ["martial", "melee", "軍用近戰"],
      ["martial", "ranged", "軍用遠程"], ["special", "melee", "特殊"], ["special", "ranged", "特殊（遠程）"]]) {
      const group = node("optgroup");
      group.label = title;
      group.append(...definitions.filter(weapon => weapon.category === category && weapon.kind === kind)
        .map(weapon => new Option(weapon.name, weapon.name)));
      if (group.children.length) add.append(group);
    }
    let current = [...values];
    function render() {
      list.replaceChildren(...current.map(name => {
        const chip = node("span", "user-content-pick-chip", name);
        const remove = button("✕", () => {
          current = current.filter(other => other !== name);
          render();
          add.focus();
          area.dispatchEvent(new Event("change", { bubbles: true }));
        }, "");
        remove.setAttribute("aria-label", `移除${name}`);
        chip.append(remove);
        return chip;
      }));
      Array.from(add.options).forEach(option => { if (option.value) option.disabled = current.includes(option.value); });
    }
    add.addEventListener("change", () => {
      if (add.value && !current.includes(add.value)) current.push(add.value);
      add.value = "";
      render();
    });
    render();
    line.append(list, add);
    area.append(line, node("p", "user-content-note", "只熟練某幾種武器時在這裡指定，已勾選整類的不用再加。"));
    return { area, values: () => [...current] };
  }

  function proficiencyFields(parent, id, label, value, options, mode) {
    const area = box(label);
    const armor = checks(id + "-armor", "護甲訓練", options.armor, value.armor);
    const weapons = checks(id + "-weapons", "武器熟練", options.weapons, value.weapons?.categories);
    const named = weaponItemsField(id + "-weapon-items", value.weapons?.items || []);
    area.append(armor.wrapper, weapons.wrapper, named.area);
    if (mode) area.append(mode.wrapper);
    parent.append(fold(area, () => [
      ...armor.values().map(key => options.armor[key]), ...weapons.values().map(key => options.weapons[key]), ...named.values(),
      ...(mode?.control.value === "any" ? ["屬性擇一達標"] : [])
    ].join("、")));
    return () => {
      const categories = weapons.values();
      // 原稿省略的熟練只在勾選後寫入。已明列的空清單仍保留。
      const result = { ...value };
      const training = armor.values();
      if (training.length || value.armor) result.armor = training;
      const items = named.values();
      if (categories.length || value.weapons?.martialWithProperty || items.length) {
        result.weapons = { ...value.weapons };
        if (categories.length) result.weapons.categories = categories;
        else delete result.weapons.categories;
        if (items.length) result.weapons.items = items;
        else delete result.weapons.items;
      } else if (value.weapons?.categories || value.weapons?.items) delete result.weapons;
      return result;
    };
  }

  function catalogItemFields(choices, prefix) {
    const search = field("搜尋物品", input(`${prefix}-search`, "", { type: "search" }));
    const results = field("物品", select(`${prefix}-choice`, "", []));
    function showResults() {
      const query = search.control.value.trim().toLocaleLowerCase();
      const matches = choices.map((item, index) => ({ item, index }))
        .filter(({ item }) => query && item.label.toLocaleLowerCase().includes(query));
      setError(results, "");
      results.control.replaceChildren(new Option(matches.length ? "請選擇物品" : query ? "找不到符合的物品" : "請先搜尋物品", ""),
        ...matches.map(({ item, index }) => new Option(item.label, String(index))));
      results.control.disabled = !matches.length;
    }
    search.control.addEventListener("input", showResults);
    results.control.addEventListener("change", () => { if (results.control.value) setError(results, ""); });
    showResults();
    function chosenItem() {
      if (results.control.value) return choices[Number(results.control.value)];
      setError(results, "請選擇要加入的物品。");
      (results.control.disabled ? search.control : results.control).focus();
      return false;
    }
    return { search, results, chosenItem };
  }

  function chooseCatalogItem(dialogs, { choices, trigger, title, confirmLabel, prefix }) {
    const { search, results, chosenItem } = catalogItemFields(choices, prefix);
    return dialogs.showContent({
      title, trigger, initialFocus: "content",
      renderContent: content => content.append(search.wrapper, results.wrapper),
      cancelLabel: "取消", confirmLabel, resolveConfirm: chosenItem
    });
  }

  function craftingTemplateEditor(library, dialogs, { index, value, onChange }) {
    let template = value;
    const wrapper = node("details", "user-class-option-crafting");
    wrapper.open = Boolean(value);
    const status = node("p", "user-content-note");
    const heading = node("summary", "", "讓玩家製作物品（選填）");
    const selected = node("span", "user-editor-fold__value");
    heading.append(selected);
    const key = `user-cl-option-template-${index}`;
    heading.id = key + "-label";
    status.id = key + "-status";
    const choose = button("從目錄選擇", async () => {
      const chosen = await chooseCatalogItem(dialogs, { choices: library.getClassCraftingChoices(), trigger: choose,
        title: "選擇製作物品的範本", confirmLabel: "選用", prefix: key });
      if (chosen) {
        template = { kind: chosen.kind, id: chosen.id };
        update();
        onChange();
      }
    });
    choose.id = key;
    choose.setAttribute("aria-describedby", heading.id + " " + status.id);
    const remove = button("清除模板", () => {
      template = undefined;
      update();
      onChange();
      choose.focus();
    }, "user-content-delete");
    const tools = node("div", "user-content-tools");
    tools.append(choose, remove);
    wrapper.append(heading, node("p", "user-content-note", "在這裡指定可製作的物品。玩家在跑團模式完成製作後，物品才會加入物品欄。"), status, tools);
    function update() {
      const exists = template && library.getClassCraftingChoices().some(item => item.kind === template.kind && item.id === template.id);
      status.textContent = template ? exists ? library.getClassEquipmentItemLabel(template)
        : `找不到的製作物品的範本（${template.id}）` : "尚未指定物品";
      selected.textContent = template ? status.textContent : "";
      remove.hidden = !template;
    }
    update();
    return { box: wrapper, read: () => template };
  }

  function equipmentFields(value, library, dialogs) {
    const area = box("起始裝備（選填）");
    const enabled = input("user-cl-equipment-on", "", { type: "checkbox" });
    enabled.checked = Boolean(value);
    const toggle = node("label", "user-content-choice");
    toggle.append(enabled, "設定起始裝備");
    const empty = node("p", "user-content-note", "尚未設定起始裝備。");
    const body = node("div", "user-content-form");
    body.id = "user-cl-equipment-body";
    enabled.setAttribute("aria-controls", body.id);
    const kit = box("（A）裝備與金幣");
    const money = box("（B）金幣");
    let items = value?.A.items || [];
    const summary = node("p", "user-content-note");
    const edit = button("編輯裝備清單", editItems);
    edit.setAttribute("aria-haspopup", "dialog");
    const listMessage = node("p", "user-content-field-message");
    listMessage.id = "user-cl-equipment-items-error";
    listMessage.dataset.kind = "error";
    listMessage.hidden = true;
    edit.setAttribute("aria-describedby", listMessage.id);
    const maxGold = Math.floor(Number.MAX_SAFE_INTEGER / 100);
    const clearNumberError = (entry, min, max) => {
      entry.control.addEventListener("input", () => {
        if (within(Number(entry.control.value), min, max)) setError(entry, "");
      });
    };
    const gold = (key, value) => {
      const min = key === "A" ? 0 : 1;
      const entry = field("金幣", input(`user-cl-equipment-${key}-gold`, value, { type: "number", min, max: maxGold }));
      clearNumberError(entry, min, maxGold);
      return entry;
    };
    const gearGold = gold("A", value?.A.gold ?? "");
    const goldOnly = gold("B", value?.B.gold ?? "");
    const maximum = globalScope.Inventory.LIMITS;
    kit.append(summary, edit, listMessage, gearGold.wrapper);
    money.append(goldOnly.wrapper);
    body.append(node("p", "user-content-note", "角色可在起始職業頁選擇一組並確認領取。"), kit, money);
    area.append(toggle, empty, body);
    function sync() {
      empty.hidden = enabled.checked;
      body.hidden = !enabled.checked;
      summary.textContent = items.length ? `已加入 ${items.length} 筆物品。` : "還沒有加入物品。";
      if (items.length) listMessage.hidden = true;
    }
    async function editItems() {
      const { search, results, chosenItem } = catalogItemFields(library.getClassEquipmentChoices(), "user-cl-equipment");
      const entries = new Map();
      let sequence = 0;
      const list = node("div", "user-content-form user-class-equipment-list");
      const count = node("p", "user-content-note");
      count.setAttribute("role", "status");
      const add = button("加入物品", () => {
        const chosen = chosenItem();
        if (chosen) appendItem({ kind: chosen.kind, id: chosen.id, quantity: 1 }).focus();
      });
      function updateCount() {
        count.textContent = `已加入 ${entries.size}／${maximum.items} 筆物品`;
        add.disabled = entries.size >= maximum.items;
      }
      function appendItem(item) {
        const name = library.getClassEquipmentItemLabel(item);
        const quantity = field(`${name}的數量`, input(`user-cl-equipment-quantity-${++sequence}`, item.quantity,
          { type: "number", min: 1, max: maximum.quantity }));
        clearNumberError(quantity, 1, maximum.quantity);
        const container = node("div", "user-content-name-row");
        const remove = button(`移除${name}`, () => {
          entries.delete(quantity);
          container.remove();
          updateCount();
          add.focus();
        }, "user-content-delete");
        container.append(quantity.wrapper, remove);
        entries.set(quantity, item);
        list.append(container);
        updateCount();
        return quantity.control;
      }
      items.forEach(appendItem);
      updateCount();
      const result = await dialogs.showContent({
        title: "編輯起始裝備清單", trigger: edit, initialFocus: "content", variant: "user-subclass-editor",
        renderContent(content) {
          const form = node("div", "user-content-form");
          form.append(search.wrapper, results.wrapper, add, count, list);
          content.append(form);
        },
        cancelLabel: "取消", confirmLabel: "套用",
        resolveConfirm() {
          const selected = [];
          for (const [entry, item] of entries) {
            const quantity = Number(entry.control.value);
            if (!within(quantity, 1, maximum.quantity)) {
              setError(entry, `請填寫 1～${maximum.quantity} 的物品數量。`);
              entry.control.focus({ preventScroll: true });
              entry.wrapper.scrollIntoView({ block: "nearest" });
              return false;
            }
            selected.push({ ...item, quantity });
          }
          return selected;
        }
      });
      if (result) {
        items = result;
        sync();
        area.dispatchEvent(new Event("change"));
      }
    }
    enabled.addEventListener("change", sync);
    sync();
    function read(flag) {
      if (!enabled.checked) return undefined;
      const readNumber = (entry, min, max, message) => {
        const number = Number(entry.control.value);
        if (flag && !setError(entry, within(number, min, max) ? "" : message)) flag(entry.control, entry.error);
        return number;
      };
      if (flag) {
        listMessage.hidden = Boolean(items.length);
        listMessage.textContent = items.length ? "" : "請加入至少一件物品。";
        if (!items.length) flag(edit, listMessage);
      }
      return { A: { items, gold: readNumber(gearGold, 0, maxGold, "請填寫有效的金幣數量。") },
        B: { gold: readNumber(goldOnly, 1, maxGold, "請填寫至少 1 金幣。") } };
    }
    function describe() {
      if (!enabled.checked) return "";
      const money = goldOnly.control.value ? `${goldOnly.control.value} 金幣` : "金幣待填";
      return `A 組 ${items.length} 筆物品、${gearGold.control.value || 0} 金幣／B 組 ${money}`;
    }
    return { area: fold(area, describe), read };
  }

  function castingFields(value, settings) {
    const area = box("施法能力");
    const progression = field("施法進度", select("user-cl-casting", value.progression, Object.entries(settings.progressions)));
    const ability = field("施法屬性", select("user-cl-casting-ability", value.ability || "",
      [["", "請選擇"], ...Object.entries(settings.abilities)]));
    const source = field("使用其他職業的法術清單（選填）", select("user-cl-casting-list", value.list || "",
      [["", "自訂法術清單"], ...Object.entries(settings.lists)]));
    const body = node("div", "user-content-form user-subclass-casting__body");
    let spells = value.spells || [];
    const spellCount = node("p", "user-content-note");
    const editSpells = button("編輯可選法術", async () => {
      const selected = await globalScope.Spellbook.openSpellListEditor({ value: spells, limit: settings.limits.spellList, trigger: editSpells });
      if (selected) {
        spells = selected;
        updateCount();
        area.dispatchEvent(new Event("change"));
      }
    });
    editSpells.setAttribute("aria-haspopup", "dialog");
    function updateCount() {
      spellCount.textContent = `已選 ${spells.length} 個可選法術。`;
    }
    updateCount();

    // 準備法術數有兩種寫法：逐級數字，或一條公式加開始施法的等級。切換時兩邊填過的內容都留在視窗裡。
    const formulaRow = value.prepared?.length === 1 && typeof value.prepared[0].value?.formula === "string" ? value.prepared[0] : null;
    const preparedMode = field("準備法術數的寫法", select("user-cl-casting-prepared-mode", formulaRow ? "formula" : "levels",
      [["levels", "逐級數字"], ["formula", "公式"]]));
    const start = field("開始施法的職業等級", select("user-cl-casting-start", formulaRow?.level ?? 1,
      Array.from({ length: 20 }, (_, i) => [i + 1, `${i + 1} 級`])));
    const formula = field("準備法術數公式", input("user-cl-casting-formula", formulaRow?.value.formula));
    formula.control.placeholder = "例如 max(1, floor({職業等級}/2)+{魅力})";
    globalScope.UserFormulaEditor.attach(formula.control, { label: "準備法術數公式", usage: "passive" });
    const formulaBox = node("div", "user-content-form");
    formulaBox.append(start.wrapper, formula.wrapper,
      node("p", "user-content-note", "可以用職業等級、成長表、熟練加值與屬性調整值。開始施法以前沒有法術位、戲法與準備法術。"));
    const levelsNote = node("p", "user-content-note");
    const startNote = node("p", "user-content-note");
    startNote.setAttribute("aria-live", "polite");
    const keptNote = node("p", "user-content-note");
    keptNote.setAttribute("aria-live", "polite");
    const usesFormula = () => preparedMode.control.value === "formula";
    let startTouched = Boolean(formulaRow);
    start.control.addEventListener("change", () => { startTouched = true; });

    const limits = settings.limits;
    const tableWrap = node("div", "option-library-table-wrap user-subclass-casting__table-wrap");
    const table = node("table", "option-library-table user-subclass-casting__table");
    const header = table.createTHead().insertRow();
    const labels = { cantrips: "戲法數", prepared: "準備法術數" };
    const headings = ["職業等級", ...Object.values(labels)].map(label => header.appendChild(node("th", "", label)));
    tableWrap.append(table);
    const castRows = table.createTBody();
    const rows = Array.from({ length: 20 }, (_, i) => {
      const level = i + 1;
      const row = castRows.insertRow();
      const levelLabel = node("th", "", String(level));
      levelLabel.scope = "row";
      row.append(levelLabel);
      return Object.fromEntries(Object.entries(labels).map(([key, label]) => {
        const old = value[key]?.find(row => row.level === level && Number.isInteger(row.value));
        const control = input(`user-cl-casting-${key}-${level}`, old?.value, { type: "number", min: key === "cantrips" ? 0 : 1, max: limits[key] });
        control.setAttribute("aria-label", `${level} 級${label}`);
        const cell = row.insertCell();
        const entry = field("", control);
        entry.wrapper.firstElementChild.remove();
        cell.append(entry.wrapper);
        return [key, { ...entry, level, old }];
      }));
    });
    const serializedRows = key => rows.map(row => row[key]).filter(entry => entry.control.value !== "" || entry.control.validity.badInput)
      .map(({ old, level, control }) => ({ ...old, level, value: control.value === "" ? NaN : Number(control.value) }));
    // 目前寫法的開始施法等級；逐級數字還沒填時是 undefined。
    const startLevel = () => usesFormula() ? Number(start.control.value) : serializedRows("prepared")[0]?.level;
    function read() {
      if (progression.control.value === "none") return { progression: "none" };
      const casting = { ...value, progression: progression.control.value, ability: ability.control.value,
        cantrips: serializedRows("cantrips"), prepared: usesFormula()
          ? [{ ...formulaRow, level: Number(start.control.value), value: { formula: formula.control.value.trim() } }]
          : serializedRows("prepared") };
      if (source.control.value) casting.list = source.control.value;
      else delete casting.list;
      if (spells.length) casting.spells = [...spells];
      else delete casting.spells;
      return casting;
    }
    function validate(casting) {
      if (casting.progression === "none") return null;
      const errors = [[ability, casting.ability ? "" : "請選擇施法屬性。"]];
      const from = startLevel();
      for (const key of Object.keys(labels)) {
        if (key === "prepared" && usesFormula()) {
          rows.forEach(row => setError(row.prepared, ""));
          errors.push([formula, formula.control.value.trim() ? globalScope.UserFormulaEditor.check(formula.control) : "請填寫準備法術數公式。"]);
          continue;
        }
        const min = key === "cantrips" ? 0 : 1;
        let last = min;
        rows.forEach((row, i) => {
          const entry = row[key];
          const item = casting[key].find(item => item.level === i + 1);
          const message = !item ? (key === "prepared" && i === 0 && !casting.prepared.length
              ? "請至少填一個等級的準備法術數。第一個有填的等級就是開始施法的等級。" : "")
            : !within(item.value, min, limits[key]) ? `請填寫 ${min}～${limits[key]} 的整數。`
              : item.value < last ? "數量不能少於上一個已填的等級。"
                : key === "cantrips" && item.value > 0 && i + 1 < from ? `${from} 級才開始施法，這裡不能有戲法。` : "";
          if (item && !message) last = item.value;
          errors.push([entry, message]);
        });
      }
      return errors.filter(([entry, message]) => !setError(entry, message))[0]?.[0] || null;
    }
    const sync = () => {
      body.hidden = progression.control.value === "none";
      const byFormula = usesFormula();
      formulaBox.hidden = !byFormula;
      levelsNote.textContent = byFormula ? "下表的戲法數只填改變的等級，之後各級會沿用；沒有戲法就整欄留空。"
        : "只填數量改變的等級，之後各級會沿用。第一個填準備法術數的等級就是開始施法的等級，在那之前沒有法術位、戲法與準備法術。戲法可填 0 個。";
      headings[2].hidden = byFormula;
      rows.forEach(row => { row.prepared.wrapper.parentElement.hidden = byFormula; });
      const from = startLevel();
      startNote.textContent = !byFormula && from ? `從職業 ${from} 級開始施法。` : "";
      startNote.hidden = !startNote.textContent;
      keptNote.textContent = byFormula
        ? serializedRows("prepared").length ? "逐級數字還留在這個視窗，儲存時只存公式。" : ""
        : formula.control.value.trim() ? "公式還留在這個視窗，儲存時只存逐級數字。" : "";
      keptNote.hidden = !keptNote.textContent;
    };
    progression.control.addEventListener("change", sync);
    preparedMode.control.addEventListener("change", () => {
      // 剛改用公式、還沒選過開始等級時，沿用逐級數字的第一個等級。
      if (usesFormula() && !startTouched) start.control.value = String(serializedRows("prepared")[0]?.level ?? 1);
      sync();
    });
    body.addEventListener("input", sync);
    body.append(ability.wrapper, source.wrapper, node("p", "user-content-note", "可以借用職業法術清單，也可以另外加入可選法術。"),
      spellCount, editSpells, preparedMode.wrapper, formulaBox, levelsNote, startNote, keptNote, tableWrap);
    area.append(progression.wrapper, body);
    sync();
    return { area: fold(area, () => progression.control.value === "none" ? "" : [
      settings.progressions[progression.control.value], settings.abilities[ability.control.value],
      settings.lists[source.control.value], spells.length ? `另選 ${spells.length} 個法術` : "",
      startLevel() > 1 ? `${startLevel()} 級開始施法` : "", usesFormula() ? "準備法術用公式" : ""
    ].filter(Boolean).join("、")), read, validate };
  }

  function optionalAbilityFields({ prefix, value, title, note, checks, fields = checks.map(([entry]) => entry.wrapper), describe, readValue }) {
    const area = box(title);
    area.classList.add("user-content-compact");
    const enabled = input(prefix + "-enabled", "", { type: "checkbox" });
    enabled.checked = Boolean(value);
    const label = node("label", "user-content-choice");
    label.append(enabled, "啟用", node("span", "sr-only", title));
    const details = node("div", "user-content-list");
    details.append(...fields, typeof note === "string" ? node("p", "user-content-note", note) : note);
    area.append(label, details);
    const sync = () => {
      details.hidden = !enabled.checked;
      if (details.hidden) checks.forEach(([entry]) => setError(entry, ""));
    };
    enabled.addEventListener("change", sync);
    checks.forEach(([entry, message]) => {
      entry.control.addEventListener(entry.control.type === "number" ? "input" : "change", () => {
        if (entry.control.hasAttribute("aria-invalid")) setError(entry, message());
      });
    });
    sync();
    return {
      area: fold(area, () => {
        if (!enabled.checked) return "";
        return checks.some(([, message]) => message()) ? "待補齊" : describe(readValue());
      }),
      read(flag) {
        if (!enabled.checked) return null;
        if (flag) checks.forEach(([entry, message]) => { if (!setError(entry, message())) flag(entry.control, entry.error); });
        return readValue();
      }
    };
  }

  function numberFieldWithUnit(label, id, value, maximum, unit) {
    const entry = field(label, input(id, value, { type: "number", min: 1, max: maximum }));
    const quantityRow = node("div", "user-content-choice-row");
    entry.control.replaceWith(quantityRow);
    quantityRow.append(entry.control, node("span", "user-content-choice-text", unit));
    return entry;
  }

  function spellLevelField(label, id, value, maximum) {
    const levels = Array.from({ length: maximum }, (_, index) => [String(index + 1), `${index + 1} 環`]);
    return field(label, select(id, value ?? "", [["", "請選擇"], ...levels]));
  }

  function chargeConversionFields(prefix, value, { banks, maxLevel, maxAmount }) {
    const bank = field("可用的法術位", select(prefix + "-bank", value?.bank ?? "", [["", "請選擇"], ...Object.entries(banks)]));
    const minLevel = spellLevelField("最低法術環階", prefix + "-min-level", value?.minLevel, maxLevel);
    const amount = numberFieldWithUnit("補充充能", prefix + "-amount", value?.amount, maxAmount, "點");
    return optionalAbilityFields({
      prefix, value, title: "法術位轉充能", note: "每次消耗 1 格法術位，替這個職業製作的成品補充指定點數的充能。",
      describe: rule => `${rule.minLevel} 環以上，補充 ${rule.amount} 點`,
      checks: [
        [bank, () => Object.hasOwn(banks, bank.control.value) ? "" : "請選擇可用的法術位。"],
        [minLevel, () => within(Number(minLevel.control.value), 1, maxLevel) ? "" : `請選擇 1～${maxLevel} 環。`],
        [amount, () => within(Number(amount.control.value), 1, maxAmount) ? "" : `請填寫 1～${maxAmount} 的整數。`]
      ],
      readValue: () => ({ bank: bank.control.value, minLevel: Number(minLevel.control.value), amount: Number(amount.control.value) })
    });
  }

  function spellStorageFields(prefix, value, { targets, castingTimes, maxLevel, maxUses }) {
    const target = field("可儲法的物品", select(prefix + "-target", value?.target ?? "", [["", "請選擇"], ...Object.entries(targets)]));
    const level = spellLevelField("最高法術環階", prefix + "-max-level", value?.maxLevel, maxLevel);
    const time = field("施法時間", select(prefix + "-casting-time", value?.castingTime ?? "", [["", "請選擇"], ...Object.entries(castingTimes)]));
    const uses = numberFieldWithUnit("可施放次數", prefix + "-uses", value?.uses, maxUses, "次");
    return optionalAbilityFields({
      prefix, value, title: "將法術存入物品", note: "角色可將符合條件的法術存入一件物品，存入時不消耗法術位。",
      describe: rule => `最高 ${rule.maxLevel} 環，可施放 ${rule.uses} 次`,
      checks: [
        [target, () => Object.hasOwn(targets, target.control.value) ? "" : "請選擇可儲法的物品。"],
        [level, () => within(Number(level.control.value), 1, maxLevel) ? "" : `請選擇 1～${maxLevel} 環。`],
        [time, () => Object.hasOwn(castingTimes, time.control.value) ? "" : "請選擇施法時間。"],
        [uses, () => within(Number(uses.control.value), 1, maxUses) ? "" : `請填寫 1～${maxUses} 的整數。`]
      ],
      readValue: () => ({ target: target.control.value, maxLevel: Number(level.control.value), castingTime: time.control.value, uses: Number(uses.control.value) })
    });
  }

  function spellbookFields(prefix, value, lists, maxNameLength) {
    const name = field("書名", input(prefix + "-name", value?.name, { maxLength: maxNameLength }));
    const list = field("可收錄的法術清單", select(prefix + "-list", value?.list ?? "self",
      [["self", "本職業的法術清單"], ...Object.entries(lists)]));
    return optionalAbilityFields({
      prefix, value, title: "收錄與準備法術",
      describe: rule => rule.name,
      note: "可收錄一環以上的法術。從書中準備時，使用本職業的環階、名額及施法屬性。",
      checks: [[name, () => {
        const title = name.control.value.trim();
        return title && title !== "法術書" ? "" : "請為這本書取一個自訂名稱。";
      }]],
      fields: [name.wrapper, list.wrapper],
      readValue: () => ({ name: name.control.value.trim(), list: list.control.value })
    });
  }

  function dyingRescueFields(prefix, value, { maxItems, maxHp }) {
    const items = numberFieldWithUnit("消耗成品件數", prefix + "-items", value?.items, maxItems, "件");
    const hp = field("恢復至 HP", input(prefix + "-hp", value?.hp, { type: "number", min: 1, max: maxHp }));
    return optionalAbilityFields({
      prefix, value, title: "瀕死救援",
      describe: rule => `消耗 ${rule.items} 件，恢復至 ${rule.hp} HP`,
      note: "角色目前 HP 為 0 且未死亡時，可移除指定數量已同調的本職業成品，將 HP 設為指定數值。",
      checks: [
        [items, () => within(Number(items.control.value), 1, maxItems) ? "" : `請填寫 1～${maxItems} 的整數。`],
        [hp, () => within(Number(hp.control.value), 1, maxHp) ? "" : `請填寫 1～${maxHp} 的整數。`]
      ],
      readValue: () => ({ items: Number(items.control.value), hp: Number(hp.control.value) })
    });
  }

  function deployableFields(prefix, value, { kinds, expiry, commandModes, growthModes, maxHpPerLevel, maxCommandUses, maxLimit, maxCost, creatures }, resource) {
    const options = (suffix, initial, entries) => select(prefix + "-" + suffix, initial ?? "", [["", "請選擇"], ...entries]);
    const kind = field("類型", select(prefix + "-kind", value?.kind || "turret", Object.entries(kinds)));
    const isCompanion = () => kind.control.value === "companion";
    const templates = creatures.filter(item => !item.summon);
    const candidates = new Set(templates.map(item => item.id));
    const templateSelect = options("creature", "", templates.filter(item => !item.user && !item.mm).map(item => [item.id, item.name]));
    for (const [source, label] of [["mm", "MM"], ["user", "自創"]]) {
      const entries = templates.filter(item => item[source]);
      if (!entries.length) continue;
      const group = node("optgroup");
      group.label = label;
      group.append(...entries.map(item => new Option(item.name, item.id)));
      templateSelect.append(group);
    }
    if (value?.creatureId && !candidates.has(value.creatureId)) {
      candidates.add(value.creatureId);
      templateSelect.append(new Option(`找不到的生物（${value.creatureId}）`, value.creatureId));
    }
    templateSelect.value = value?.creatureId || "";
    const creature = field("生物範本", templateSelect);
    const limit = field("同時存在的數量上限", options("limit", value?.limit, Array.from({ length: maxLimit }, (_, index) => [index + 1, `${index + 1} 座`])));
    const lifetime = field("期限", options("expiry", value?.expiry, Object.entries(expiry)));
    const command = field("指揮時機", options("command-mode", value?.commandMode, Object.entries(commandModes)));
    function costFields(suffix, label, initial) {
      const choice = field(label(), options(suffix + "-cost", initial === undefined ? "" : initial === 0 ? "0" : "self",
        [["0", "不消耗"], ["self", "這項能力的次數"]]));
      const points = numberFieldWithUnit(label() + "點數", prefix + "-" + suffix + "-points", initial || 1, maxCost, "點");
      const showPoints = () => choice.control.value === "self" && resource.isEnabled() && resource.isPool();
      const costError = () => choice.control.value === "0" || (choice.control.value === "self" && resource.isEnabled()) ? "" : `請選擇${label()}。`;
      const pointsError = () => !showPoints() || within(Number(points.control.value), 1, maxCost) ? "" : "請填寫有效的消耗點數。";
      function sync() {
        choice.heading.textContent = label();
        points.heading.textContent = label() + "點數";
        const self = choice.control.options[2];
        self.text = resource.isEnabled() && resource.isPool() ? "這項能力的點數" : "這項能力的次數";
        self.disabled = !resource.isEnabled();
        points.wrapper.hidden = !showPoints();
        if (!showPoints()) setError(points, "");
        if (choice.control.hasAttribute("aria-invalid")) setError(choice, costError());
      }
      choice.control.addEventListener("change", sync);
      return { checks: [[choice, costError], [points, pointsError]], defaults: [[choice.control, ""], [points.control, "1"]], sync,
        read: () => choice.control.value === "0" ? 0 : showPoints() ? Number(points.control.value) : 1 };
    }
    const deploy = costFields("deploy", () => isCompanion() ? "召喚消耗" : "部署消耗", value?.deployCost);
    const order = costFields("command", () => "指揮消耗", value?.commandCost);
    const hp = numberFieldWithUnit("每個職業等級增加的最大 HP", prefix + "-hp-per-level", value?.growth?.hpPerLevel ?? 0, maxHpPerLevel, "點");
    hp.control.min = 0;
    hp.wrapper.append(node("p", "user-content-note", "依這個職業的等級計算。"));
    const armor = field("護甲等級", options("armor", value?.growth?.armor ?? "template", Object.entries(growthModes)));
    const attack = field("命中加值", options("attack", value?.growth?.attack ?? "template", Object.entries(growthModes)));
    const uses = field("每隻夥伴的指揮次數", input(prefix + "-command-uses", value?.growth?.commandUses, { type: "number", min: 1, max: maxCommandUses }));
    uses.control.placeholder = "不限";
    uses.wrapper.append(node("p", "user-content-note", "留空表示不限次數。有設定時，每次被指揮消耗 1 次，長休後恢復。"));
    const growth = box("成長與指揮次數（選填）");
    const growthChecks = [
      [hp, () => hp.control.value !== "" && within(Number(hp.control.value), 0, maxHpPerLevel) ? "" : `請填寫 0～${maxHpPerLevel} 的整數。`],
      [armor, () => Object.hasOwn(growthModes, armor.control.value) ? "" : "請選擇護甲等級的計算方式。"],
      [attack, () => Object.hasOwn(growthModes, attack.control.value) ? "" : "請選擇命中加值的計算方式。"],
      [uses, () => !uses.control.validity.badInput && (uses.control.value === "" || within(Number(uses.control.value), 1, maxCommandUses))
        ? "" : `請留空或填寫 1～${maxCommandUses} 的整數。`]
    ].map(([entry, validate]) => [entry, () => isCompanion() ? validate() : ""]);
    growth.append(...growthChecks.map(([entry]) => entry.wrapper));
    const note = node("p", "user-content-note");
    const baseChecks = [
      [kind, () => Object.hasOwn(kinds, kind.control.value) ? "" : "請選擇類型。"],
      [creature, () => candidates.has(creature.control.value) ? "" : "請選擇生物範本。"],
      [limit, () => within(Number(limit.control.value), 1, maxLimit) ? "" : "請選擇同時存在的數量上限。"],
      [lifetime, () => Object.hasOwn(expiry, lifetime.control.value) ? "" : "請選擇期限。"],
      ...deploy.checks,
      [command, () => Object.hasOwn(commandModes, command.control.value) ? "" : "請選擇指揮時機。"],
      ...order.checks
    ];
    const checks = [...baseChecks, ...growthChecks];
    const editor = optionalAbilityFields({
      prefix, value, title: "砲台或夥伴", note, checks, fields: [...baseChecks.map(([entry]) => entry.wrapper), growth],
      describe: rule => `${kinds[rule.kind]}・${templateSelect.selectedOptions[0].text}`,
      readValue: () => ({ kind: kind.control.value, creatureId: creature.control.value, limit: Number(limit.control.value), expiry: lifetime.control.value,
        deployCost: deploy.read(), commandMode: command.control.value, commandCost: order.read(),
        ...(isCompanion() ? { growth: { hpPerLevel: Number(hp.control.value), armor: armor.control.value, attack: attack.control.value,
          ...(uses.control.value ? { commandUses: Number(uses.control.value) } : {}) } } : {}) })
    });
    const defaults = [[creature.control, ""], [limit.control, ""], [lifetime.control, ""], ...deploy.defaults, [command.control, ""], ...order.defaults,
      [hp.control, "0"], [armor.control, "template"], [attack.control, "template"], [uses.control, ""]];
    const drafts = new Map();
    let currentKind = kind.control.value;
    function sync() {
      growth.hidden = !isCompanion();
      [...limit.control.options].slice(1).forEach(option => { option.text = option.value + (isCompanion() ? " 隻" : " 座"); });
      note.textContent = isCompanion() ? "召喚時建立 1 隻夥伴；指揮時可選擇一隻或多隻，共消耗一次設定的資源。"
        : "部署時建立 1 座砲台；指揮時可選擇一座或多座，共消耗一次設定的資源。";
      deploy.sync();
      order.sync();
    }
    kind.control.addEventListener("change", () => {
      if (kind.control.value !== currentKind) {
        drafts.set(currentKind, defaults.map(([control]) => [control, control.value]));
        currentKind = kind.control.value;
        (drafts.get(currentKind) || defaults).forEach(([control, draftValue]) => { control.value = draftValue; });
        checks.forEach(([entry]) => setError(entry, ""));
      }
      sync();
    });
    sync();
    return { ...editor, sync };
  }

  async function open({ classId, trigger, onClose, onSaved } = {}) {
    const library = globalScope.UserContent;
    const dialogs = globalScope.AppDialog;
    if (!library || !dialogs || globalScope.SHARE_MODE === true) return false;
    const saved = classId ? library.getClassRecord(classId) : null;
    if (classId && !saved) return false;
    const options = library.getClassEditorOptions();
    const { abilities, skills, limits } = options;
    const id = saved?.id || library.createClassId();
    const draft = saved ? library.decodeFormulaWork(saved) : {
      id, name: "", hitDie: 8, primaryAbility: { all: [] }, saves: [], skills: { choose: 2, from: [] },
      proficiencies: { armor: [] }, multiclass: { proficiencies: { armor: [] } },
      subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 0, features: []
    };
    let featureSeq = draft.featureSeq;
    const content = node("div", "user-content-form user-subclass-form user-class-form");
    const formError = node("p", "user-content-field-message");
    formError.dataset.kind = "error";
    formError.setAttribute("role", "alert");
    formError.tabIndex = -1;
    formError.hidden = true;
    const nameAllowance = draft.name.match(/\(\d{1,3}\)$/u)?.[0].length || 0;
    const name = field("職業名稱（必填）", input("user-cl-name", draft.name, { maxLength: limits.name + nameAllowance }));
    const nameEn = field("英文名稱（選填）", input("user-cl-name-en", draft.nameEn, { maxLength: limits.nameEn }));
    const intro = field("職業介紹（選填）", input("user-cl-intro", draft.intro, { maxLength: limits.intro, multiline: true }));
    intro.control.placeholder = "介紹這個職業的特色，顯示在核心創角資訊上方。";
    const die = field("生命骰", select("user-cl-die", draft.hitDie, [6, 8, 10, 12].map(die => [die, "d" + die])));
    const shorts = box("簡稱（選填）");
    const shortFields = [["narrow", "頁籤簡稱（1 字）"], ["medium", "頁籤簡稱（2 字）"], ["pdf", "PDF"]].map(([key, label]) => (
      [key, field(label, input("user-cl-short-" + key, draft.shortName?.[key], { maxLength: limits.shortName }))]
    ));
    const tabShorts = node("div", "user-class-tab-shorts");
    tabShorts.append(shortFields[0][1].wrapper, shortFields[1][1].wrapper);
    shorts.append(tabShorts, shortFields[2][1].wrapper);
    const primary = checks("user-cl-primary", "關鍵屬性", identityLabels(abilities), draft.primaryAbility.all || draft.primaryAbility.any);
    const mode = field("兼職屬性條件", select("user-cl-primary-mode", draft.primaryAbility.any ? "any" : "all", [
      ["all", "所選屬性都需達標"], ["any", "所選屬性擇一達標"]
    ]));
    const saves = checks("user-cl-saves", "豁免熟練", identityLabels(abilities), draft.saves);
    const skillBox = box("技能熟練");
    const skillCount = field("可選技能數", input("user-cl-skill-count", draft.skills.choose, { type: "number", min: 1, max: 4 }));
    const availableSkills = checks("user-cl-skills", "可選技能", identityLabels(skills), draft.skills.from === "any" ? skills : draft.skills.from);
    skillBox.append(skillCount.wrapper, availableSkills.wrapper);
    const toolFields = classToolFields(draft.proficiencies.tools, options.toolGroups);
    name.control.required = true;
    primary.wrapper.querySelector("legend").append(node("small", "user-content-note", "（至少選一項）"));
    saves.wrapper.querySelector("legend").append(node("small", "user-content-note", "（選兩項）"));
    content.append(row(name, die), nameEn.wrapper, intro.wrapper, primary.wrapper, saves.wrapper, skillBox, toolFields.area);
    const starting = proficiencyFields(content, "user-cl-starting", "起始職業熟練", draft.proficiencies, options);
    const multiclass = proficiencyFields(content, "user-cl-mc", "兼職熟練與屬性條件", draft.multiclass.proficiencies || {}, options, mode);
    const milestones = checks("user-cl-subclass-levels", "子職能力等級", Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [index + 1, (index + 1) + " 級"])), draft.subclassLevels.map(String));
    milestones.error.tabIndex = -1;
    milestones.wrapper.querySelector("legend").after(milestones.error);
    milestones.wrapper.append(node("p", "user-content-note", "第一個等級是選擇子職的等級。留空表示這個職業沒有子職。"));
    const casting = castingFields(draft.spellcasting, options.spellcasting);
    const equipment = equipmentFields(draft.equipment, library, dialogs);
    const tableEditor = library.createClassFeatureTableEditor({ draft, onChange: () => {
      tableEditor.refreshValidation();
      featureRows.forEach(entry => {
        entry.resourceEditor.onTableChange();
        entry.resourceEditor.refreshValidation();
        entry.optionEditor.onTableChange();
        entry.optionEditor.refreshValidation();
      });
      syncTableReferences();
      syncFeatureEditors();
    } });
    const formulas = globalScope.UserFormulaEditor.create(content, { draft, kind: "class", table: tableEditor.current,
      getContext: level => library.subclassNameContext(id, tableEditor.current(), level, name.control.value.trim()) });
    content.append(equipment.area, fold(milestones.wrapper, () => milestones.values().map(level => level + " 級").join("、")),
      casting.area, tableEditor.box, formulas.box, fold(shorts, () => shortFields.map(([, entry]) => entry.control.value.trim()).filter(Boolean).join("／")));

    const features = box("能力");
    const list = node("div", "user-content-form");
    const empty = node("p", "user-content-note", "還沒有能力。");
    const add = button("＋新增能力", () => addFeature(null, true));
    const preview = field("預覽等級", select("user-cl-preview", 1, Array.from({ length: 20 }, (_, i) => [i + 1, (i + 1) + " 級"])));
    const previewText = node("p", "user-content-note");
    previewText.setAttribute("aria-live", "polite");
    features.append(add, empty, list, preview.wrapper, previewText);
    toolFields.area.after(features);
    let featureRows = [];
    let optionIndex = 0;
    const nextOptionIndex = () => ++optionIndex;
    const optionTextUsed = () => featureRows.reduce((sum, entry) => sum + entry.optionEditor.textLength(), 0);
    const syncOptionCounts = () => featureRows.forEach(entry => entry.optionEditor.syncCounts());
    const getModeSources = () => featureRows.filter(entry => !entry.condition.selected()).map(entry => ({
      n: entry.number, level: Number(entry.level.control.value), name: entry.name.control.value.trim(), items: entry.optionEditor.modeItems()
    }));
    function syncModes() {
      const referenced = new Set(featureRows.flatMap(entry => [
        entry.condition.selected(), ...entry.spellEditor.modeReferences(), ...entry.actionsEditor.modeReferences(), ...entry.hintEditor.modeReferences()
      ]));
      featureRows.forEach(entry => {
        entry.condition.sync();
        entry.optionEditor.syncSheet(referenced.has(entry.number));
        entry.spellEditor.syncModes();
        entry.actionsEditor.syncModes();
        entry.hintEditor.syncModes();
      });
    }
    let dialogControls;

    // 欄位被刪除或暫時不是數字時，保留能力選的欄號並指出受影響的設定。
    function syncTableReferences() {
      const numeric = new Set(tableEditor.current().filter(column => column.kind === "number").map(column => column.n));
      const references = featureRows.flatMap(entry => {
        const name = entry.name.control.value.trim() || "等級 " + entry.level.control.value + " 的能力";
        return [[entry.resourceEditor.columnReference(), "次數"], [entry.optionEditor.columnReference(), "選項數"]]
          .filter(([column]) => column && !numeric.has(column))
          .map(([column, label]) => ({ column, description: "「" + name + "」的" + label + "仍引用「" + tableEditor.columnLabel(column) + "」" }));
      });
      const deleted = references.filter(({ column }) => !tableEditor.hasColumn(column)).map(({ description }) => description);
      const invalid = references.filter(({ column }) => tableEditor.hasColumn(column)).map(({ description }) => description);
      const messages = [];
      if (deleted.length) messages.push(deleted.join("、") + "，但欄位已刪除。請到能力改用固定數量或其他數字欄。");
      if (invalid.length) messages.push(invalid.join("、") + "，但欄位目前不是有效的整數欄。請修正欄名或欄值，或到能力改用固定數量或其他數字欄。");
      tableEditor.setReferenceMessage(messages.join(" "));
      return messages.length > 0;
    }

    const activeStateRows = () => featureRows.filter(entry => entry.stateEditors.stateEditor.enabled.checked);
    const stateId = entry => id + "-f" + entry.number;
    const stateChoices = () => [["這個作品的狀態", activeStateRows().map(entry =>
      [stateId(entry), entry.stateEditors.getLabel() + "中"])]];
    function syncFeatureEditors() {
      const count = activeStateRows().length;
      featureRows.forEach(entry => {
        entry.stateEditors.sync(count);
        entry.hintEditor.syncStates();
        entry.actionsEditor.syncStates();
        entry.actionsEditor.syncUse();
        entry.resourceEditor.syncRestore();
        entry.deployable.sync();
      });
    }
    function stateResourceTargets(entry) {
      return featureRows.filter(other => other.resourceEditor.isEnabled())
        .map(other => {
          const level = Number(other.level.control.value);
          const name = other.resourceEditor.label() || other.name.control.value.trim() || `等級 ${level} 的能力`;
          const self = other === entry;
          const points = other.resourceEditor.isPool();
          const unit = points ? "點數" : "次數";
          return { value: self ? "self" : "f:" + other.number, label: name, text: self ? `這項能力的${unit}（${name}）` : `「${name}」的${unit}`,
            points, level };
        });
    }

    function redraw() {
      empty.hidden = Boolean(featureRows.length);
      add.disabled = featureRows.length >= limits.features || featureSeq >= limits.featureSeq;
      add.title = add.disabled ? `這個職業已達能力上限（${limits.features} 項）。` : "";
      const level = Number(preview.control.value);
      const available = featureRows.filter(entry => Number(entry.level.control.value) <= level)
        .map(entry => entry.name.control.value.trim()).filter(Boolean);
      const featurePreview = available.length ? available.join("、") : "這個等級還沒有能力。";
      const magic = casting.read();
      const spellCount = rows => rows.filter(row => row.level <= level).at(-1)?.value;
      const prepared = magic.prepared ? spellCount(magic.prepared) : undefined;
      const preparedPreview = Number.isInteger(prepared) ? `準備法術 ${prepared} 個`
        : prepared?.formula ? "準備法術數照公式計算" : "準備法術數待設定";
      const spellPreview = level < magic.prepared?.[0]?.level ? "尚未開始施法"
        : `戲法 ${spellCount(magic.cantrips ?? []) || 0} 個，${preparedPreview}`;
      previewText.textContent = magic.progression === "none" ? featurePreview
        : `職業等級 ${level}。${spellPreview}。 ${featurePreview}`;
    }
    function addFeature(existing, focus = false) {
      const number = existing?.n ?? ++featureSeq;
      const key = "user-cl-feature-" + number;
      const section = node("details", "user-subclass-feature");
      section.open = !existing;
      const summary = node("summary");
      const caption = node("span", "user-subclass-feature__title");
      const body = node("div", "user-subclass-feature__body");
      summary.append(caption);
      section.append(summary, body);
      const level = field("取得等級", input(key + "-level", existing?.level ?? 1, { type: "number", min: 1, max: 20 }));
      const title = field("能力名稱（必填）", input(key + "-name", existing?.name, { maxLength: limits.name }));
      const syncTitle = () => {
        caption.textContent = `${level.control.value || "未填"} 級　${title.control.value.trim() || "未命名能力"}`;
      };
      level.control.addEventListener("input", syncTitle);
      title.control.addEventListener("input", syncTitle);
      syncTitle();
      const text = field("能力說明（必填）", input(key + "-text", existing?.text, { maxLength: limits.featureText, multiline: true }));
      const attack = field("執行攻擊動作的次數", select(key + "-attacks", existing?.extraAttack?.attacks ?? "", [
        ["", "依角色原有規則"], ["2", "2 次"], ["3", "3 次"], ["4", "4 次"]
      ]));
      const attunement = field("同調上限（選填）", select(key + "-attunement-limit", existing?.attunementLimit ?? "", [
        ["", "不提高上限"], ...options.attunementLimits.map(limit => [String(limit), `${limit} 件`])
      ]));
      attunement.wrapper.append(node("p", "user-content-note", "達到這項能力的職業等級後生效。若有多個上限，採最高值。"));
      const chargeConversion = chargeConversionFields(key + "-charge-conversion", existing?.chargeConversion, options.chargeConversion);
      const spellStorage = spellStorageFields(key + "-spell-storage", existing?.spellStorage, options.spellStorage);
      const spellbook = spellbookFields(key + "-spellbook", existing?.spellbook, options.spellcasting.lists, limits.name);
      const dyingRescue = dyingRescueFields(key + "-dying-rescue", existing?.dyingRescue, options.dyingRescue);
      const feat = checks(key + "-feat", "專長格（選填）", options.featTypes, [].concat(existing?.feat || []), "user-class-feat-types");
      feat.wrapper.append(node("p", "user-content-note", "可複選類別，全部留空就不給予專長格。角色達到這項能力的職業等級時，可在數值頁從勾選的類別中選 1 個符合資格的專長。"));
      const grantEditor = library.createClassFeatureGrantEditor({ prefix: key, value: existing || {} });
      const condition = library.createModeConditionEditor({ id: key + "-condition", value: existing?.modeCondition, mainClass: true,
        getModeSources: () => getModeSources().filter(entry => entry.n !== number),
        getLevel: () => Number(level.control.value), onModeChange: syncModes });
      const modeOptions = { createModeConditionEditor: library.createModeConditionEditor, getModeSources,
        getFeatureMode: condition.selected, parentCondition: condition, onModeChange: syncModes };
      const spellEditor = library.createClassSpellGrantEditor({
        prefix: key, value: existing || {}, minLevel: () => Number(level.control.value) || 1, modeOptions,
        getLocalResources: () => stateResourceTargets(entry)
      });
      const optionEditor = library.createClassFeatureOptionEditor({
        index: number, nextIndex: nextOptionIndex, value: existing || {}, level: level.control, classId: id, editorTable: tableEditor.current,
        optionTextUsed, syncOptionCounts, onModeChange: syncModes, createTemplateEditor: settings => craftingTemplateEditor(library, dialogs, settings)
      });
      optionEditor.box.addEventListener("click", syncTableReferences);
      level.control.addEventListener("input", () => {
        syncModes();
        spellEditor.refreshValidation();
        optionEditor.refreshValidation();
      });
      const remove = button("移除這項能力", () => {
        featureRows = featureRows.filter(entry => entry.section !== section);
        section.remove();
        syncOptionCounts();
        syncTableReferences();
        syncFeatureEditors();
        syncModes();
        redraw();
        add.focus();
      }, "user-content-delete");
      const entry = { number, section, existing, level, name: title, text, attack, attunement, chargeConversion, spellStorage, spellbook, dyingRescue, feat, grantEditor, spellEditor, optionEditor, condition };
      const authorEditors = library.createClassFeatureAuthorEditors({ prefix: key, value: existing || {}, classId: id,
        getClassName: () => name.control.value.trim() || "這個職業",
        level: level.control, name: title.control, textField: text, getTargets: () => stateResourceTargets(entry), editorTable: tableEditor.current,
        stateChoices, grantKeys: grantEditor.keys, onUseChange: syncFeatureEditors, modeOptions });
      Object.assign(entry, authorEditors);
      entry.deployable = deployableFields(key + "-deployable", existing?.deployable, options.deployable, entry.resourceEditor);
      entry.transformation = globalScope.Transformation.editor(existing?.transformation);
      entry.stateEditors = library.createClassFeatureStateEditors({ prefix: key, value: existing || {}, getTargets: () => stateResourceTargets(entry),
        getLevel: () => Number(level.control.value), stateChoices, onStateChange: syncFeatureEditors });
      const { resourceEditor, hintEditor, actionsEditor } = authorEditors;
      level.control.addEventListener("input", resourceEditor.onLevelChange);
      title.control.addEventListener("input", syncFeatureEditors);
      title.control.addEventListener("input", syncModes);
      title.control.required = true;
      text.control.required = true;
      body.append(row(level, title), condition.box, text.wrapper, actionsEditor.box, resourceEditor.box, hintEditor.box, grantEditor.box, entry.stateEditors.stateEditor.box,
        entry.stateEditors.stateGrants.box, optionEditor.box, foldSelect(attack), foldSelect(attunement), dyingRescue.area, chargeConversion.area,
        spellStorage.area, spellbook.area, entry.deployable.area, fold(entry.transformation.box, entry.transformation.describe),
        fold(feat.wrapper, () => feat.values().map(type => options.featTypes[type]).join("、")), spellEditor.box, remove);
      featureRows.push(entry);
      list.append(section);
      syncOptionCounts();
      syncFeatureEditors();
      redraw();
      if (focus) {
        syncModes();
        title.control.focus();
      }
    }
    draft.features.forEach(feature => addFeature(feature));
    syncModes();
    name.control.addEventListener("input", syncFeatureEditors);
    content.addEventListener("input", redraw);
    content.addEventListener("change", redraw);
    content.addEventListener("input", syncTableReferences);
    content.addEventListener("change", syncTableReferences);
    syncTableReferences();
    redraw();

    function featureValue(entry, flagDetailError) {
      const level = Number(entry.level.control.value);
      const value = { ...entry.existing, n: entry.number, level, name: entry.name.control.value.trim(), text: entry.text.control.value.trim() };
      delete value.modeCondition;
      Object.assign(value, entry.condition.read(flagDetailError));
      const resource = entry.resourceEditor.read(flagDetailError);
      if (resource) value.resource = resource;
      else delete value.resource;
      const transformation = entry.transformation.read((message, control) => {
        const error = entry.transformation.error;
        error.textContent = message;
        error.hidden = false;
        flagDetailError(control, error);
      }, resource, entry.name.control);
      if (transformation) value.transformation = transformation;
      else delete value.transformation;
      const actions = entry.actionsEditor.read(flagDetailError);
      if (actions.length) value.actions = actions;
      else delete value.actions;
      const actionSeq = entry.actionsEditor.nextSeq();
      if (actionSeq) value.actionSeq = actionSeq;
      delete value.hint;
      delete value.hints;
      delete value.summary;
      Object.assign(value, entry.hintEditor.read(flagDetailError));
      if (entry.attack.control.value) value.extraAttack = { attacks: Number(entry.attack.control.value) };
      else delete value.extraAttack;
      if (entry.attunement.control.value) value.attunementLimit = Number(entry.attunement.control.value);
      else delete value.attunementLimit;
      const chargeConversion = entry.chargeConversion.read(flagDetailError);
      if (chargeConversion) value.chargeConversion = chargeConversion;
      else delete value.chargeConversion;
      const spellStorage = entry.spellStorage.read(flagDetailError);
      if (spellStorage) value.spellStorage = spellStorage;
      else delete value.spellStorage;
      const spellbook = entry.spellbook.read(flagDetailError);
      if (spellbook) value.spellbook = spellbook;
      else delete value.spellbook;
      const dyingRescue = entry.dyingRescue.read(flagDetailError);
      if (dyingRescue) value.dyingRescue = dyingRescue;
      else delete value.dyingRescue;
      const deployable = entry.deployable.read(flagDetailError);
      if (deployable) value.deployable = deployable;
      else delete value.deployable;
      const featTypes = entry.feat.values();
      if (featTypes.length) value.feat = featTypes.length === 1 ? featTypes[0] : featTypes;
      else delete value.feat;
      const grants = entry.grantEditor.read(flagDetailError);
      if (Object.keys(grants).length) value.grants = grants;
      else delete value.grants;
      if (entry.grantEditor.showGrantLine.checked) delete value.hideGrantLine;
      else value.hideGrantLine = true;
      const state = entry.stateEditors.stateEditor.read(flagDetailError);
      if (state) value.state = state;
      else delete value.state;
      const stateGrants = entry.stateEditors.stateGrants.read(flagDetailError);
      if (stateGrants.length) value.stateGrants = stateGrants;
      else delete value.stateGrants;
      // 使用共用編輯器的結果。刪掉一列時保留已發出的序號，避免舊選擇或已用次數指到新法術。
      delete value.spells;
      delete value.spellSeq;
      delete value.spellAbility;
      delete value.hideSpellLine;
      delete value.optionSet;
      delete value.optionSetSeq;
      delete value.crafting;
      delete value.alchemy;
      delete value.armorMode;
      const { optionSet, crafting, alchemy, armorMode } = entry.optionEditor.read(flagDetailError);
      if (crafting) value.crafting = crafting;
      if (alchemy) value.alchemy = alchemy;
      if (armorMode) value.armorMode = armorMode;
      if (optionSet) value.optionSet = optionSet;
      else if (entry.optionEditor.issuedSequence()) value.optionSetSeq = entry.optionEditor.issuedSequence();
      return { ...value, ...entry.spellEditor.read(flagDetailError) };
    }
    function read(flagDetailError) {
      const className = name.control.value.trim();
      const first = Array.from(className)[0] || "";
      const prefix = Array.from(className).slice(0, 2).join("");
      const shortName = Object.fromEntries(shortFields.map(([key, entry]) => [
        key, entry.control.value.trim() || (key === "medium" ? prefix : first)
      ]));
      const selectedSkills = availableSkills.values();
      const { equipment: previousEquipment, table: previousTable, intro: previousIntro, ...base } = draft;
      const description = intro.control.value.trim();
      const table = tableEditor.read(flagDetailError);
      const gear = equipment.read(flagDetailError);
      const proficiencies = starting();
      const secondary = multiclass();
      const multiclassRules = { ...draft.multiclass };
      if (draft.multiclass.proficiencies || Object.keys(secondary).length) multiclassRules.proficiencies = secondary;
      const tools = toolFields.read(flagDetailError);
      if (tools) proficiencies.tools = tools;
      else delete proficiencies.tools;
      return { ...base, name: className, nameEn: nameEn.control.value.trim(), ...(description ? { intro: description } : {}), shortName, hitDie: Number(die.control.value),
        primaryAbility: { [mode.control.value]: primary.values() }, saves: saves.values(),
        skills: { choose: Number(skillCount.control.value), from: selectedSkills.length === skills.length ? "any" : selectedSkills },
        proficiencies, multiclass: multiclassRules,
        ...(gear ? { equipment: gear } : {}), ...(table.length ? { table } : {}), ...tableEditor.sequence(),
        subclassLevels: milestones.values().map(Number), spellcasting: casting.read(), featureSeq,
        features: featureRows.map(entry => featureValue(entry, flagDetailError)) };
    }
    function validate(record) {
      const errors = [
        [name, record.name ? "" : "請填寫職業名稱。"],
        [primary, primary.values().length ? "" : "請至少選擇一個關鍵屬性。"],
        [saves, record.saves.length === 2 ? "" : "請選擇兩項豁免熟練。"],
        [skillCount, within(record.skills.choose, 1, 4) ? "" : "請填寫 1～4。"],
        [availableSkills, record.skills.choose > availableSkills.values().length ? `請至少勾選 ${record.skills.choose} 項技能供角色選擇。` : ""]
      ];
      record.features.forEach((feature, index) => {
        const entry = featureRows[index];
        errors.push([entry.level, within(feature.level, 1, 20) ? "" : "請填寫 1～20 的整數。"],
          [entry.name, feature.name ? "" : "請填寫這項能力的名稱。"],
          [entry.text, feature.text ? "" : "請填寫這項能力的說明。"]);
      });
      const invalid = errors.filter(([entry, message]) => !setError(entry, message));
      const castingError = casting.validate(record.spellcasting);
      const first = invalid[0]?.[0] || castingError;
      if (first) focusFieldError(first.control, first.error);
      return !first;
    }
    function showError(message) {
      formError.textContent = message;
      formError.hidden = !message;
      if (message) formError.focus();
      return false;
    }
    function writeError(result) {
      if (result.reason === "bytes" || result.reason === "stale") return library.writeFailureMessage(result);
      if (result.reason === "limit") return `自創職業已達上限（${limits.classes} 個）。如需新增，請先刪除不需要的作品。`;
      if (result.reason === "changed") return "其他分頁已變更這個職業。請重新開啟編輯視窗，確認最新版本。";
      if (result.reason === "storage") return "無法儲存職業。請確認瀏覽器儲存空間後再試。已輸入的內容仍在這個視窗中。";
      if (result.reason === "newer") return "自創房規資料庫是較新版本的網站存的。請重新整理頁面。";
      if (result.reason === "name") return "已有同名職業。請換一個名稱。";
      if (result.reason === "spellcastingInUse") {
        const names = result.conflicts.map(item => item.name).join("、");
        return `這個變更會和 ${names} 的施法設定衝突。請保留目前的施法進度，或先編輯這些作品。`;
      }
      if (result.reason === "resourceInUse") {
        const pools = [...new Set(result.conflicts.map(item => item.resource).filter(Boolean))].map(name => `「${name}」`);
        const references = result.conflicts.map(item => {
          const kind = item.kind === "subclasses" ? "子職" : "選項庫";
          return `${kind}「${item.name}」${item.detail ? `的${item.detail}` : ""}${item.resource ? `（${item.resource}）` : ""}`;
        });
        return `以下作品仍在使用${pools.length ? pools.join("、") : "這項職業能力"}的使用次數：${references.join("、")}。請先到這些作品調整資源設定，再回來儲存。`;
      }
      return "無法儲存職業。請檢查職業名稱、能力與子職設定。";
    }
    const workState = library.createWorkStateEditor(saved?.workState);
    content.append(workState.box);
    const snapshot = () => JSON.stringify([read(), workState.snapshot(), formulas.data()]);
    const initial = snapshot();
    const discard = () => snapshot() === initial || dialogs.requestDecision({
      title: "放棄這次的修改？",
      message: "還沒儲存的修改會消失。",
      actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", value: true, intent: "danger" }]
    });
    const task = dialogs.showContent({
      title: saved ? "編輯自創職業" : "新增自創職業", variant: "user-subclass-editor",
      trigger, allowNested: true, initialFocus: "content", dismissOnBackdrop: false,
      renderContent(body, controls) {
        dialogControls = controls;
        body.append(content);
      },
      cancelLabel: "取消", confirmLabel: "儲存職業", confirmClose: discard, onEscape: () => !library.closeNameTips(),
      async resolveConfirm() {
        if (!formulas.validate()) return false;
        const detailErrors = [];
        const record = read((field, message) => detailErrors.push({ field, message }));
        showError("");
        setError(milestones, "");
        if (!validate(record)) return false;
        const firstDetail = detailErrors[0];
        const tableError = firstDetail && tableEditor.box.contains(firstDetail.field);
        if (syncTableReferences() && !tableError) {
          tableEditor.showReferences();
          return false;
        }
        if (firstDetail) {
          const { field, message } = firstDetail;
          if (tableError) tableEditor.box.open = true;
          focusFieldError(field, message);
          return false;
        }
        if (record.features.reduce((size, feature) => size + feature.text.length, 0) > limits.text) {
          return showError(`能力說明合計最多 ${limits.text} 字。`);
        }
        const optionTextLength = record.features.reduce((size, feature) =>
          size + (feature.optionSet?.items || []).reduce((total, item) => total + item.text.length, 0), 0);
        if (optionTextLength > limits.optionTextTotal) return showError(`選項說明合計最多 ${limits.optionTextTotal} 字。`);
        if (!workState.apply(record)) return false;
        const result = await library.saveClass(formulas.save(record), { previous: saved });
        if (result.reason === "subclassLevels" && result.conflicts?.length) {
          const affected = result.conflicts.map(item => `${item.name}的${item.features
            .map(feature => `${feature.name || "補充說明"}（${feature.level} 級）`).join("、")}`).join("。");
          setError(milestones, `${affected}。請保留這些等級，或取消這次修改，先到「子職」調整能力等級。`);
          focusFieldError(milestones.error);
          return false;
        }
        if (result.reason === "name") {
          setError(name, writeError(result));
          focusFieldError(name.control, name.error);
          return false;
        }
        if (!result.ok) return showError(writeError(result));
        if (onSaved) onSaved(record.id);
        else dialogs.notify(`已儲存${record.name}。要使用這個職業，請在數值頁的職業選單選擇。`);
        return true;
      }
    });
    if (saved) {
      const remove = button("刪除這個職業", async () => {
        const children = library.getClassDependentSubclasses?.(id) || [];
        const decision = await dialogs.requestDecision({ title: `刪除自創職業「${saved.name}」？`,
          message: "刪除後，這個職業的規則暫時不會生效。角色的職業選擇與等級會保留。"
            + (children.length ? `這些子職也會保留：${children.map(item => item.name).join("、")}。` : "")
            + "可用「從檔案加入房規」加回備份中的同一個職業。",
          trigger: remove, actions: [{ label: "取消", value: false }, { label: "刪除職業", value: true, intent: "danger" }] });
        if (decision !== true) return;
        remove.disabled = true;
        const result = await library.removeClass(id, { previous: saved });
        if (!result.ok) {
          remove.disabled = false;
          if (result.reason !== "cancel") showError(writeError(result));
          return;
        }
        dialogControls.close(true);
      }, "user-content-delete");
      content.append(remove);
    }
    content.append(formError);
    const checkWidths = observeCheckWidths(content);
    const result = await task.finally(() => checkWidths?.disconnect());
    library.closeNameTips();
    onClose?.(result === true);
    return result === true;
  }

  globalScope.UserClassEditor = Object.freeze({ open });
})(typeof window === "undefined" ? globalThis : window);
