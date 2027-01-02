"use strict";

// 編輯器只保留可讀的名稱。確認儲存整件作品時才把引用轉為序號。
((scope) => {
  const editors = new WeakMap();
  const fields = new WeakMap();
  const abilities = ["力量", "敏捷", "體質", "智力", "感知", "魅力"];
  const owner = input => editors.get(input?.closest("[data-formula-editor]"));
  const isFormulaDice = input => UserFormulas.isFormulaDice(input.value, Boolean(input.closest("[data-formula-spend=true]")));
  function context(input) {
    const editor = owner(input);
    if (!editor) return {};
    const selectable = Boolean(input.closest(".user-formula-inputs, [data-formula-spend=true]")) && !input.id.endsWith("-max-cost");
    const ctx = editor.context(undefined, selectable);
    const usage = input.dataset.formulaUsage;
    if (usage === "count" || usage === "passive") {
      ctx.values.熟練 = ctx.values.等級 ? scope.calculateProficiencyBonus(ctx.values.等級) : null;
      for (const name of Object.keys(ctx.names)) {
        if (["職業等級", "等級", "熟練"].includes(name) || ctx.names[name].group ||
            (usage === "passive" && abilities.includes(name))) continue;
        delete ctx.names[name];
        delete ctx.values[name];
      }
    }
    return ctx;
  }
  const createElement = (tag, className = "", text = "") => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  function button(text, click, className = "user-content-add") {
    const node = createElement("button", className, text);
    node.type = "button";
    node.addEventListener("click", click);
    return node;
  }
  function field(label, input) {
    const wrapper = createElement("div", "user-content-field");
    const head = createElement("label", "user-content-field__head", label);
    head.htmlFor = input.id;
    wrapper.append(head, input);
    return wrapper;
  }
  let serial = 0;
  function control(type, value) {
    const input = createElement(type === "select" ? "select" : "input");
    if (type !== "select") input.type = type;
    input.id = "user-formula-" + ++serial;
    input.dataset.stateTransient = "true";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = value ?? "";
    return input;
  }
  function reveal(input) {
    for (let node = input.parentElement; node; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "center" });
  }
  function cursor(input) {
    return [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length];
  }
  // 公式欄以存檔的編號計算字數，長名稱不佔額外字數。其他欄位照畫面上的字數。
  function overflows(input, value, work) {
    if (input.maxLength < 0 || value.length <= input.maxLength) return false;
    if (!["number", "either"].includes(input.dataset.formulaField) || input.maxLength !== UserFormulas.limits.expr) return true;
    const ctx = context(input);
    return !UserFormulas.fits(value, work ? { ...ctx, work } : ctx);
  }
  // 字數提示用：實際存檔的字數。公式引用存成編號，和畫面上的名稱長度不同。
  function storedLength(input) {
    const { work, parent, canSpend } = context(input);
    return work ? UserFormulas.encode(input.value, work, parent, canSpend).length : input.value.length;
  }
  function insert(input, token, [start, end] = cursor(input), offset = token.length) {
    if (overflows(input, input.value.slice(0, start) + token + input.value.slice(end))) {
      scope.AppDialog.notify("欄位最多 " + input.maxLength + " 字，請先縮短文字再插入。", { tone: "warning" });
      return false;
    }
    input.setRangeText(token, start, end, "end");
    input.setSelectionRange(start + offset, start + offset);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    return true;
  }

  function evaluate(input, kind, checkOnly = false) {
    const ctx = context(input);
    // 作品可供多個角色共用。檢查儲存內容時只帶入名稱與型別，不讓單次試算決定是否可存。
    if (checkOnly) delete ctx.values;
    return UserFormulas.evaluate(input.value.trim(), { ...ctx, kind, checkOnly });
  }
  function check(input, kind = "number") {
    const result = evaluate(input, kind, true);
    return result.ok || result.missing ? "" : result.error;
  }
  function diceCheck(input) {
    if (!isFormulaDice(input)) return null;
    const error = check(input, "dice");
    return { ok: !error, error };
  }
  function dicePreview(input, target, note) {
    if (!isFormulaDice(input)) return false;
    const result = evaluate(input, "dice");
    target.textContent = result.ok ? "試算會擲：" + result.value : result.error;
    target.classList.toggle("user-content-dice-preview--error", !result.ok && !result.missing);
    if (note) note.hidden = true;
    return true;
  }

  function mark(input, kind, label) {
    input.dataset.formulaField = kind;
    if (label) input.dataset.formulaLabel = label;
  }
  // 公式讀到的等級表欄位會存成欄號。在作者改名後同步更新尚未存檔的可讀草稿。
  function trackColumn(input, n) {
    let previous = input.value.trim();
    input.addEventListener("change", () => {
      const editor = owner(input);
      const next = input.value.trim();
      if (!editor || !next || previous === next || !editor.context().work.table.some(col => col.n === n && col.label === next)) return;
      if (previous) editor.renameColumn(previous, next);
      previous = next;
    });
  }
  function group(panel, title, entries, input) {
    if (!entries.length) return;
    const wrap = createElement("div", "user-name-tips__group");
    const chips = createElement("div", "user-name-tips__chips");
    entries.forEach(([text, value, offset]) => {
      const chip = button(text, () => insert(input, text, cursor(input), offset), "user-name-chip");
      chip.setAttribute("aria-label", "插入 " + text + (value == null ? "" : "（試算 " + value + "）"));
      if (value != null) chip.append(createElement("small", "", String(value)));
      chips.append(chip);
    });
    wrap.append(createElement("p", "user-name-tips__group-title", title), chips);
    panel.append(wrap);
  }
  // 說明欄沿用原本的 ⓘ 提示。算式欄另提供函式、運算符和可用的角色值。
  function choices(panel, input, { numeric = false, add = true, exclude = 0, close } = {}) {
    const editor = owner(input);
    if (!editor) return;
    const ctx = context(input);
    const { work, parent, names, values } = ctx;
    const kind = input.dataset.formulaField;
    const definitions = (list, prefix) => list.flatMap(entry => {
      if (!entry.name || (!prefix && entry.n === exclude)) return [];
      const token = "〔" + prefix + entry.name + "〕";
      if (UserFormulas.dependencies(token, ctx).some(name => !Object.hasOwn(names, name) &&
        !parent?.table?.some(column => column.label === name))) return [];
      const result = UserFormulas.evaluate(token, ctx);
      if (kind === "number" && (result.kind === "dice" || (!result.ok && UserFormulas.evaluate(token, { ...ctx, checkOnly: true }).kind === "dice"))) return [];
      return [[token, result.ok ? result.value : "—"]];
    });
    group(panel, "本作品的共用公式", definitions(work.formulas, ""), input);
    const shared = (parent?.formulas || []).filter(row => row.shared);
    if (shared.length) group(panel, "主職「" + parent.name + "」開放的公式", definitions(shared, "主職・"), input);
    if (add) {
      const make = button("＋ 新增公式並插入", () => {
        const range = cursor(input);
        close?.();
        editor.createAt(input, range);
      });
      make.disabled = work.formulas.length >= UserFormulas.limits.count || work.formulaSeq >= UserFormulas.limits.seq;
      panel.append(make);
    }
    if (numeric || kind === "dice") {
      group(panel, "運算符號與函式", [
        ["+"], ["-"], ["*"], ["/"], ["("], [")"], [","], ["min(,)", null, 4], ["max(,)", null, 4],
        ["floor()", null, 6], ["ceil()", null, 5], ...(kind === "number" ? [] : [["d6"], ["d8"], ["d10"], ["d12"]])
      ], input);
    }
    if (numeric) {
      const source = Object.keys(names).flatMap(name => {
        if (kind === "number" && names[name]?.kind === "dice") return [];
        const n = values[name];
        return [["{" + name + "}", n?.sides ? n.count + "d" + n.sides : n ?? "—"]];
      });
      group(panel, "可用數值", source, input);
    } else if (values.本次消耗 !== undefined && input.closest("[data-formula-spend=true]")) {
      group(panel, "使用能力時", [["{本次消耗}", values.本次消耗 ?? "—"]], input);
    }
  }

  function closeTips(root = document) {
    const toggle = root.querySelector('.user-formula-tools > [aria-expanded="true"]');
    if (!toggle) return false;
    const focus = toggle.parentElement.contains(document.activeElement);
    toggle.click();
    if (focus) toggle.focus();
    return true;
  }
  function attach(input, { kind = "number", label = "", usage, anchor = input, preview = true, compact = false, add = true, exclude = 0 } = {}) {
    if (fields.has(input)) return fields.get(input);
    mark(input, kind, label);
    if (usage) input.dataset.formulaUsage = usage;
    const wrap = createElement("div", "user-formula-tools");
    const toggle = button(compact ? "" : "插入公式或數值", () => {
      if (!panel.hidden) return close();
      scope.UserContent.closeNameTips();
      panel.replaceChildren();
      choices(panel, input, { numeric: kind !== "text", add, exclude, close });
      panel.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
    }, compact ? "user-name-tip-button" : "user-content-add");
    toggle.setAttribute("aria-label", (label || input.getAttribute("aria-label") || "") + "插入公式或數值");
    toggle.setAttribute("aria-expanded", "false");
    const panel = createElement("div", "user-name-tips");
    panel.id = "user-formula-picker-" + ++serial;
    panel.hidden = true;
    toggle.setAttribute("aria-controls", panel.id);
    const output = createElement("p", "user-content-note user-formula-preview");
    output.setAttribute("aria-live", "polite");
    const close = () => {
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    };
    function refresh() {
      if (!preview || !owner(input)) return;
      output.hidden = !input.value.trim();
      if (output.hidden) return;
      const result = evaluate(input, kind);
      output.textContent = result.ok ? "試算：" + result.value : (result.missing ? "目前無法試算：" : "") + result.error;
      output.classList.toggle("user-content-dice-preview--error", !result.ok && !result.missing);
    }
    const mount = () => {
      if (!anchor.parentElement || wrap.parentElement) return;
      anchor.after(wrap);
      refresh();
    };
    wrap.append(toggle, panel);
    if (preview) wrap.append(output);
    if (compact) {
      wrap.classList.add("user-formula-tools--compact");
      toggle.replaceChildren(createElement("span", "info-icon", "i"));
    }
    input.addEventListener("input", refresh);
    const api = { refresh, validate: () => check(input, kind), wrap };
    fields.set(input, api);
    mount();
    if (!wrap.parentElement) Promise.resolve().then(mount);
    return api;
  }

  function uses(id, value) {
    const input = control("text", value?.formula);
    input.id = id;
    input.placeholder = "例如 2+{熟練}";
    const box = field("使用上限公式", input);
    const api = attach(input, { label: "使用上限" });
    return {
      box, sync(kind) { box.hidden = kind !== "formula"; input.disabled = box.hidden; },
      read(flag) {
        const error = api.validate();
        if (error) flag(error, input);
        return { kind: "formula", formula: input.value.trim() };
      }
    };
  }

  function create(content, { draft, kind, table = () => [], source = () => ({}), getContext = () => null }) {
    const engine = UserFormulas;
    const library = scope.UserContent;
    const mainClass = kind === "class";
    const casting = kind === "spell" || kind === "creature";
    const spend = ["class", "subclass"].includes(kind);
    const rows = [];
    let sequence = draft.formulaSeq || 0;
    const box = createElement("details", "user-editor-fold user-formulas");
    const heading = createElement("summary", "", "共用公式（選填）");
    const count = createElement("span", "user-editor-fold__value");
    const list = createElement("div", "user-formula-list");
    const add = button("＋ 新增公式", () => addRow({ n: ++sequence, name: "", expr: "" }, true));
    const notice = createElement("p", "user-content-field-message");
    notice.setAttribute("role", "alert");
    notice.dataset.kind = "error";
    notice.hidden = true;
    const shared = createElement("div", "user-formula-shared");
    const mode = control("select");
    mode.append(new Option("目前角色", "current"), new Option("自行試算", "manual"));
    const manual = createElement("div", "user-formula-test");
    manual.hidden = true;
    const testFields = {};
    const initial = library.getUserTextValues(getContext());
    function trial(label, value, min, max) {
      const input = control("number", value);
      input.min = String(min);
      input.max = String(max);
      input.inputMode = "numeric";
      testFields[label] = input;
      manual.append(field(label, input));
    }
    trial("角色等級", initial.等級 || 1, 1, 20);
    trial("職業等級", initial.職業等級 || 1, 1, 20);
    abilities.forEach(label => trial(label + "值", initial[label + "值"] || 10, 1, 30));
    trial("法術命中", initial.法術命中 ?? 5, -10, 30);
    trial("法術DC", initial.法術DC ?? 13, 1, 40);
    if (casting) trial("法術環階", Number(draft.level) || 1, 0, 9);
    if (spend) trial("本次消耗", 1, 1, 99);
    const trialDescription = createElement("p", "user-content-note");
    const test = createElement("div", "user-formula-scenario");
    test.append(field("試算來源", mode), manual, trialDescription);
    testFields.職業等級.addEventListener("input", () => {
      if (testFields.職業等級.valueAsNumber > testFields.角色等級.valueAsNumber) testFields.角色等級.value = testFields.職業等級.value;
    });
    testFields.角色等級.addEventListener("input", () => {
      if (testFields.角色等級.valueAsNumber < testFields.職業等級.valueAsNumber) testFields.職業等級.value = testFields.角色等級.value;
    });
    test.querySelectorAll("input, select").forEach(node => { node.dataset.formulaTrial = "true"; });
    const instructions = createElement("p", "user-content-note", "點名稱插入〔公式〕。每條數值公式完成後向下取整，ceil 可向上取整。試算不擲骰，也不修改角色。");
    heading.append(count);
    box.append(heading, instructions, test, shared, list, add, notice);
    content.dataset.formulaEditor = kind;

    function definitions() {
      return rows.map(row => {
        const entry = { ...row.original, n: row.n, name: row.name.value.trim(), expr: row.expr.value.trim() };
        if (row.share?.checked) entry.shared = true;
        else delete entry.shared;
        return entry;
      });
    }
    function data() {
      return { formulaSeq: sequence, formulas: definitions() };
    }
    function trialValue(input) {
      const n = input.valueAsNumber;
      return input.validity.valid && Number.isSafeInteger(n) ? n : null;
    }
    function getValues(atLevel, selectable) {
      const manualTest = mode.value === "manual";
      const current = getContext();
      const hasClass = Boolean(current?.names?.職業等級);
      const total = manualTest ? trialValue(testFields.角色等級) : initial.等級;
      const level = manualTest ? trialValue(testFields.職業等級) : current?.values?.職業等級;
      // 列出 1～20 級時，保留試算中其他職業的級數，角色總等級最多 20。
      const other = hasClass && level ? Math.max(0, total - level) : 0;
      const testTotal = atLevel ? Math.min(20, atLevel + other) : total;
      const extra = !manualTest && !atLevel ? current : getContext(atLevel ?? (hasClass ? level : total));
      const values = library.getUserTextValues(extra);
      if (manualTest || atLevel) {
        values.等級 = testTotal;
        values.熟練 = testTotal ? scope.calculateProficiencyBonus(testTotal) : null;
        for (const name of abilities) {
          if (manualTest) {
            const score = trialValue(testFields[name + "值"]);
            values[name + "值"] = score;
            values[name] = score === null ? null : Math.floor((score - 10) / 2);
          }
          values[name + "DC"] = values.熟練 === null || values[name] === null ? null : 8 + values.熟練 + values[name];
        }
      }
      if (manualTest) {
        values.法術命中 = trialValue(testFields.法術命中);
        values.法術DC = trialValue(testFields.法術DC);
      }
      if (casting) values.法術環階 = manualTest ? trialValue(testFields.法術環階) : null;
      const names = Object.fromEntries(Object.keys(values).map(key => [key, { kind: "number" }]));
      Object.assign(names, extra?.names);
      if (spend && selectable) {
        names.本次消耗 = { kind: "number" };
        values.本次消耗 = manualTest ? trialValue(testFields.本次消耗) : null;
      } else if (spend) delete names.本次消耗;
      return { names, values, formulaTable: extra?.formulaTable, missingSubclass: extra?.missingSubclass };
    }
    function editContext(atLevel, selectable = true) {
      const { formulaTable, ...values } = getValues(atLevel, selectable);
      const work = { ...draft, ...source(), table: formulaTable || table(), ...data() };
      const parent = library.formulaParent(work);
      return { work, parent, ...values, canSpend: spend,
        allowParent: kind === "subclass" || ["class", "subclass"].includes(work.attach?.kind) };
    }
    function references(token, skip) {
      return [...content.querySelectorAll("[data-formula-field]")].filter(node => node !== skip && node.value.includes(token));
    }
    function renameColumn(oldName, newName) {
      const token = "{" + oldName + "}";
      for (const input of references(token)) {
        const type = input.dataset.formulaField;
        if (type === "text" || (type === "dice" && !isFormulaDice(input))) continue;
        if (spend && oldName === "本次消耗") continue;
        input.value = input.value.split(token).join("{" + newName + "}");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    function canChangeParent() {
      if (!references("〔主職・").length) return true;
      scope.AppDialog.notify("這件作品還有主職公式引用。請先移除引用，再更換所屬職業。", { tone: "warning" });
      return false;
    }
    function external(row) {
      return mainClass && draft.id ? library.getFormulaReferences(draft, row.n) : [];
    }
    function fieldTitle(node) {
      const summary = node.closest(".user-subclass-feature")?.querySelector("summary .user-subclass-feature__title")?.textContent;
      const name = rows.find(row => row.expr === node)?.name.value;
      const title = node.dataset.formulaLabel || node.getAttribute("aria-label") || node.labels?.[0]?.textContent || "引用欄位";
      return [summary, name, title].filter(Boolean).join("／");
    }
    function showError(input, text) {
      notice.textContent = text;
      notice.hidden = !text;
      if (text && input) {
        if (box.contains(input)) (input.closest(".user-content-field, label") || input).after(notice);
        input.setAttribute("aria-invalid", "true");
        reveal(input);
      }
      return false;
    }
    function rename(row) {
      const next = row.name.value.trim();
      if (!next || next === row.previous) return true;
      if (rows.some(other => other !== row && other.name.value.trim() === next)) return showError(row.name, "已經有叫「" + next + "」的公式。");
      if (!/^[\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9]*$/u.test(next) || next.length > engine.limits.name) {
        return showError(row.name, "名稱限 " + engine.limits.name + " 字以內的中文、英文和數字，不能用數字開頭。");
      }
      if (row.previous) {
        const token = "〔" + row.previous + "〕";
        const changes = references(token).map(input => [input, input.value.split(token).join("〔" + next + "〕")]);
        const tooLong = changes.find(([input, value]) => overflows(input, value));
        if (tooLong) return showError(row.name, "改名會讓「" + fieldTitle(tooLong[0]) + "」超過字數上限，請縮短名稱或說明。");
        changes.forEach(([input, value]) => {
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
      row.previous = next;
      return true;
    }
    function refresh() {
      const ctx = editContext();
      count.textContent = rows.length ? rows.length + " 條" : "";
      manual.hidden = mode.value !== "manual";
      testFields.職業等級.parentElement.hidden = !ctx.names.職業等級;
      const level = ctx.values.職業等級;
      const classText = ctx.names.職業等級 ? (level ? "職業 " + level + " 級，" : "目前缺少職業等級，可改用自行試算。") : "";
      trialDescription.textContent = classText + "角色 " + (ctx.values.等級 ?? "—") + " 級，熟練加值 " + (ctx.values.熟練 ?? "—") + "。";
      add.disabled = rows.length >= engine.limits.count || sequence >= engine.limits.seq;
      shared.replaceChildren();
      const visible = (ctx.parent?.formulas || []).filter(row => row.shared);
      if (visible.length) {
        shared.append(createElement("strong", "", "主職「" + ctx.parent.name + "」開放的公式"));
        visible.forEach(entry => {
          const token = "〔主職・" + entry.name + "〕";
          const result = engine.evaluate(token, ctx);
          shared.append(createElement("p", "user-content-note", token + "　" + (result.ok ? result.value : result.error)));
        });
      }
      rows.forEach((row, index) => {
        const name = row.name.value.trim();
        const result = row.expr.value.trim() ? engine.evaluate(row.expr.value, ctx) : null;
        const shown = result?.ok ? String(result.value) : "—";
        row.heading.textContent = (name || "未命名公式") + "　" + shown;
        row.up.disabled = index === 0;
        row.down.disabled = index === rows.length - 1;
        row.links.replaceChildren();
        if (name) {
          const links = references("〔" + name + "〕", row.expr);
          const works = external(row);
          if (links.length || works.length) {
            row.links.append(createElement("span", "user-content-note", "使用於"));
            links.forEach(node => row.links.append(button(fieldTitle(node), () => reveal(node), "user-content-error-summary__link")));
            works.forEach(text => row.links.append(createElement("span", "user-content-note", text)));
          }
        }
        if (row.levels.open) drawLevels(row);
      });
      for (const input of content.querySelectorAll("[data-formula-field]")) {
        fields.get(input)?.refresh();
        if (input.dataset.formulaField === "dice" && input.value) input.dispatchEvent(new Event("formula-preview"));
      }
    }
    function drawLevels(row) {
      row.grid.replaceChildren();
      for (let level = 1; level <= 20; level++) {
        const result = engine.evaluate(row.expr.value, editContext(level));
        const item = createElement("div", "user-formula-level");
        item.append(createElement("small", "", level + " 級"), createElement("span", "", result.ok ? String(result.value) : "—"));
        if (!result.ok) item.title = result.error;
        row.grid.append(item);
      }
    }
    function pair(definition) {
      const name = control("text", definition.name);
      name.maxLength = engine.limits.name;
      name.placeholder = "例如 星力上限";
      const expr = control("text", definition.expr);
      expr.placeholder = "例如 2+{熟練}";
      const nameField = field("公式名稱", name);
      const exprField = field("算式或骰式", expr);
      attach(expr, { label: "公式內容", kind: "either", add: false, exclude: definition.n });
      const share = mainClass ? control("checkbox") : null;
      const root = createElement("div", "user-formula-inputs");
      root.append(nameField, exprField);
      if (share) {
        share.checked = Boolean(definition.shared);
        const label = createElement("label", "user-content-choice-row");
        label.append(share, "開放給這個主職的子職與選項庫");
        root.append(label);
      }
      return { name, expr, share, root };
    }
    function addRow(definition, focus = false) {
      sequence = Math.max(sequence, definition.n);
      const { name, expr, share, root } = pair(definition);
      const section = createElement("details", "user-formula-row");
      const heading = createElement("summary", "", definition.name);
      const links = createElement("div", "user-formula-links");
      const tools = createElement("div", "user-content-tools");
      const levels = createElement("details");
      const grid = createElement("div", "user-formula-levels");
      levels.append(createElement("summary", "", "查看 1～20 級"), grid);
      const move = delta => {
        const index = rows.indexOf(row);
        const next = index + delta;
        if (next < 0 || next >= rows.length) return;
        const other = rows[next];
        rows.splice(index, 1);
        rows.splice(next, 0, row);
        if (delta < 0) other.section.before(section);
        else other.section.after(section);
        refresh();
        heading.focus();
      };
      const up = button("上移", () => move(-1));
      const down = button("下移", () => move(1));
      const remove = button("刪除公式", async () => {
        const title = row.previous || name.value.trim();
        if (references("〔" + title + "〕", expr).length || external(row).length) {
          return showError(name, "「" + title + "」仍有引用，請先修改下列使用位置。");
        }
        if ((title || expr.value) && !(await scope.AppDialog.requestDecision({
          title: "刪除公式", message: "要從草稿移除「" + (title || "未命名公式") + "」嗎？", trigger: remove, allowNested: true,
          actions: [{ label: "取消", value: false }, { label: "刪除", value: true, intent: "danger" }]
        }))) return;
        section.remove();
        rows.splice(rows.indexOf(row), 1);
        notice.hidden = true;
        refresh();
        add.focus();
      }, "user-content-item__remove");
      const row = { n: definition.n, original: definition, previous: definition.name, name, expr, share, section, heading, links, up, down, levels, grid };
      name.addEventListener("change", () => { if (rename(row)) refresh(); });
      share?.addEventListener("change", () => {
        if (share.checked || !external(row).length) return;
        share.checked = true;
        showError(share, "「" + external(row).join("、") + "」仍引用這條公式，請先移除引用。");
      });
      levels.addEventListener("toggle", () => { if (levels.open) drawLevels(row); });
      tools.append(up, down, remove);
      section.append(heading, root, levels, links, tools);
      list.append(section);
      rows.push(row);
      if (focus) {
        section.open = true;
        refresh();
        reveal(name);
      }
      return row;
    }
    async function createAt(input, range) {
      const { name, expr, share, root } = pair({ n: sequence + 1 });
      if (input.dataset.formulaUsage) expr.dataset.formulaUsage = input.dataset.formulaUsage;
      const error = createElement("p", "user-content-field-message");
      error.dataset.kind = "error";
      error.setAttribute("role", "alert");
      root.classList.add("user-content-form");
      root.dataset.formulaEditor = kind;
      editors.set(root, api);
      root.append(error);
      const definition = await scope.AppDialog.showContent({
        title: "新增共用公式", trigger: input, allowNested: true, dismissOnBackdrop: false,
        onEscape: () => !closeTips(root),
        cancelLabel: "取消", confirmLabel: "加入並插入",
        renderContent(body) { body.append(root); },
        resolveConfirm() {
          const result = { n: sequence + 1, name: name.value.trim(), expr: expr.value.trim(), ...(share?.checked ? { shared: true } : {}) };
          const ctx = editContext();
          const work = { ...ctx.work, formulaSeq: result.n, formulas: [...ctx.work.formulas, result] };
          const message = engine.validate(work, { ...ctx, values: undefined });
          if (message) {
            error.textContent = message;
            (result.name && !rows.some(row => row.name.value.trim() === result.name) ? expr : name).focus();
            return false;
          }
          const available = engine.evaluate(result.expr, { ...context(input), work, values: undefined, checkOnly: true,
            kind: input.dataset.formulaField === "number" ? "number" : "either" });
          if (!available.ok) {
            error.textContent = available.error;
            expr.focus();
            return false;
          }
          if (overflows(input, input.value.slice(0, range[0]) + "〔" + result.name + "〕" + input.value.slice(range[1]), work)) {
            error.textContent = "插入後超過欄位長度，請縮短名稱。";
            name.focus();
            return false;
          }
          return result;
        }
      });
      if (definition?.n) {
        addRow(definition);
        insert(input, "〔" + definition.name + "〕", range);
        refresh();
      } else {
        input.focus();
        input.setSelectionRange(...range);
      }
    }
    function validate() {
      for (const row of rows) {
        if (!rename(row)) return false;
        if (!row.name.value.trim()) return showError(row.name, "請填寫公式名稱。");
        if (!row.expr.value.trim()) return showError(row.expr, "請填寫算式或骰式。");
      }
      const ctx = editContext();
      const message = engine.validate(ctx.work, { ...ctx, values: undefined });
      if (message) {
        const row = rows.find(row => message.includes(row.name.value.trim())) ||
          rows.find(row => check(row.expr, "either")) || rows[0];
        return showError(row?.expr || add, message);
      }
      return true;
    }
    function save(record) {
      const work = { ...record };
      delete work.formulas;
      delete work.formulaSeq;
      if (sequence) {
        work.formulaSeq = sequence;
        work.formulas = definitions();
      }
      return library.encodeFormulaWork(work);
    }
    const api = { box, context: editContext, save, validate, refresh, data, createAt, renameColumn, canChangeParent };
    editors.set(content, api);
    (draft.formulas || []).forEach(row => addRow(row));
    box.addEventListener("toggle", () => { if (box.open) refresh(); });
    let pending = false;
    function schedule(event) {
      if (event?.target?.nodeName === "BUTTON") return;
      if (event?.target && event.type === "input") {
        event.target.removeAttribute("aria-invalid");
        notice.hidden = true;
      }
      if (pending) return;
      pending = true;
      Promise.resolve().then(() => {
        pending = false;
        refresh();
      });
    }
    box.addEventListener("input", schedule);
    box.addEventListener("change", schedule);
    content.addEventListener("change", event => {
      if (!box.contains(event.target) && (rows.length || ["library", "subclass"].includes(kind))) schedule();
    });
    content.addEventListener("pointerdown", event => {
      if (event.target.closest(".user-formula-tools, [data-formula-field]")) return;
      closeTips(content);
    });
    schedule();
    return api;
  }
  scope.UserFormulaEditor = Object.freeze({ create, attach, mark, choices, context, check, isFormulaDice, storedLength, diceCheck, dicePreview, uses, closeTips, trackColumn });
})(typeof window === "undefined" ? globalThis : window);
