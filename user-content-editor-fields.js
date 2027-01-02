"use strict";

// 共用表單控制項、輸入讀取與作者提示。
const createUserEditorFields = ({
  globalScope,
  session,
  store: { statusMessage },
  kinds: { LIMITS, ADD_LIMITS, MAX_LEVEL, isCombinedUses, ABILITIES },
  common: { TEXT_CONTROL_CHARS_GLOBAL },
  templates: {
    DICE_TEMPLATE_NAMES, DICE_ABILITY_NAMES, isDiceValue, diceValueText, DICE_MESSAGES, toHalfWidth,
    parseDiceTemplate, signedNumber, plainNumber, resolveDiceTemplate, describeSkippedDice, textNameInfo
  },
  effects: { getUserTextValues, nameWord, element }
}) => {
  // 收合只改可見性。保留原欄位、驗證與草稿，摘要由各編輯器的資料更新。
  function foldEditor(box, describe, guide = "") {
    const details = element("details", "user-editor-fold");
    const summary = element("summary", "", box.firstElementChild.textContent);
    const value = element("span", "user-editor-fold__value");
    summary.appendChild(value);
    const refresh = () => { value.textContent = describe() || ""; };
    details.append(summary);
    if (guide) details.append(element("p", "user-content-note", guide));
    details.append(box);
    details.addEventListener("toggle", refresh);
    for (const event of ["input", "change", "click"]) box.addEventListener(event, refresh);
    // 等待同一輪建立的既有資料列全部就緒。
    Promise.resolve().then(refresh);
    return details;
  }

  function revealField(input) {
    for (let parent = input?.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === "DETAILS") parent.open = true;
    }
  }

  function readResolutionField(editor, flag) {
    try {
      const resolution = editor.read();
      return resolution === undefined ? {} : { resolution };
    } catch (error) {
      editor.element.open = true;
      flag(error.message, editor.element.querySelector("select, input"), false, "結算步驟");
      return {};
    }
  }

  // 編輯視窗打的字 → 存的值（全形先換半形、D 換成 d、骰數的 0 開頭拿掉）；空白是 ""，看不懂回傳 null。
  function tableCellFromInput(text) {
    const source = toHalfWidth(String(text ?? "")).replace(/\s+/gu, "").toLowerCase();
    if (!source) return "";
    if (/^[0-9]{1,3}$/u.test(source)) return Number(source);
    const match = /^([0-9]{0,3})d([0-9]{1,3})$/u.exec(source);
    if (!match) return null;
    return match[1] ? `${Number(match[1])}d${Number(match[2])}` : `d${Number(match[2])}`;
  }

  // ── 編輯視窗 ──

  // 寫入失敗時編輯視窗顯示的原因（視窗保持開著）。
  function writeFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創專長已達上限（${ADD_LIMITS.feats} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    if (result.reason === "bytes") return "自創房規資料庫已達容量上限。請先匯出備份，再刪除不需要的作品。";
    if (result.reason === "stale") return "自創房規資料庫已在其他分頁更新。已保留你的修改，請確認後再試。";
    if (result.reason === "storage") return "無法儲存：瀏覽器的儲存空間可能已滿，原設定已保留。請先匯出 JSON 備份，再刪除不需要的資料後重試。";
    return "無法儲存，原設定已保留，請重試。";
  }

  // 字數提示：「已輸入／上限」（超過上限時變紅，骰式欄位不截斷、照打）。
  // 輸入框 → 字數提示（必填欄位空白時變警示色，並由 aria-describedby 指過來）。
  const counters = new WeakMap();
  const refreshCounters = new WeakMap();

  function counter(input, limit) {
    const output = element("span", "user-content-counter");
    output.setAttribute("aria-hidden", "true");
    if (input.id) output.id = `${input.id}-counter`;
    counters.set(input, output);
    const update = () => {
      const formula = input.dataset.formulaField === "dice" && globalScope.UserFormulaEditor.isFormulaDice(input);
      const max = formula ? UserFormulas.limits.expr : limit();
      const length = formula ? globalScope.UserFormulaEditor.storedLength(input) : input.value.length;
      output.textContent = `${length}／${max}`;
      output.classList.toggle("user-content-counter--full", length >= max);
    };
    input.addEventListener("input", update);
    refreshCounters.set(input, update);
    update();
    return { output, update };
  }

  // 欄位下方的一行訊息（錯誤或「已截到 12 字」），以 aria-describedby 連到輸入框。
  const fieldMessages = new WeakMap();

  function attachFieldMessage(input) {
    const message = element("p", "user-content-field-message");
    message.id = `${input.id}-message`;
    message.hidden = true;
    input.setAttribute("aria-describedby", message.id);
    fieldMessages.set(input, message);
    return message;
  }

  function setFieldMessage(input, text, kind = "error") {
    const message = fieldMessages.get(input);
    if (!message) return;
    message.textContent = text;
    message.dataset.kind = kind;
    message.hidden = !text;
  }

  // 提示列可以在儲存失敗後直接移除。只更新仍存在的錯誤和連結，不重新驗證或移動焦點。
  function createFieldErrorSummary(content, summary, { individual = false } = {}) {
    let errors = [];
    function show(fields) {
      errors = fields;
      errors.forEach(({ input }) => revealField(input));
      summary.replaceChildren();
      if (!errors.length) return;
      if (individual) summary.append(`有 ${errors.length} 個欄位需要修正：`);
      errors.slice(0, individual ? 5 : 1).forEach(({ input, short, message }) => {
        const link = element("button", "user-content-error-summary__link",
          individual ? short || message : `有 ${errors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          revealField(input);
          input.scrollIntoView?.({ block: "center" });
          input.focus();
        });
        summary.appendChild(link);
      });
    }
    function refresh() {
      if (!errors.length || !summary.querySelector(".user-content-error-summary__link")) return;
      const remaining = errors.filter(({ input }) => content.contains(input) && input.getAttribute("aria-invalid") === "true");
      if (remaining.length !== errors.length) show(remaining);
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      if (!event.target.closest(".user-content-hint")) return;
      const details = event.target.closest("details[data-invalid]");
      if (details && !details.querySelector('[aria-invalid="true"]')) details.removeAttribute("data-invalid");
      refresh();
    }));
    return { show, refresh };
  }

  // 貼上的字超過上限被截掉時，欄位下方說一聲（maxlength 會悄悄截斷）。
  function watchTruncation(input) {
    let truncated = false;
    input.addEventListener("paste", event => {
      const pasted = event.clipboardData?.getData("text") ?? "";
      const selected = (input.selectionEnd ?? 0) - (input.selectionStart ?? 0);
      truncated = input.maxLength >= 0 && input.value.length - selected + pasted.length > input.maxLength;
    });
    input.addEventListener("input", () => {
      const message = fieldMessages.get(input);
      if (truncated) setFieldMessage(input, `貼上的文字超過上限，已截斷為 ${input.maxLength} 字。`, "note");
      else if (message?.dataset.kind === "note") setFieldMessage(input, "");
      truncated = false;
    });
  }

  function textInput(id, value, limit, { multiline = false, truncate = true } = {}) {
    const input = document.createElement(multiline ? "textarea" : "input");
    input.id = id;
    input.dataset.stateTransient = "true";
    if (multiline) input.rows = 3;
    else {
      input.type = "text";
      input.autocomplete = "off";
    }
    if (truncate) input.maxLength = limit;
    input.value = value || "";
    attachFieldMessage(input);
    if (truncate) watchTruncation(input);
    return input;
  }

  function englishNameField(fields, draft) {
    fields.nameEn = textInput(fields.name.id + "-en", draft.nameEn, LIMITS.nameEn);
    return labeled("英文名稱（選填）", fields.nameEn, counter(fields.nameEn, () => LIMITS.nameEn).output);
  }

  function numberInput(id, value, min, max) {
    const input = document.createElement("input");
    input.type = "number";
    input.id = id;
    input.dataset.stateTransient = "true";
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.inputMode = "numeric";
    input.value = String(value);
    attachFieldMessage(input);
    return input;
  }

  function labeled(labelText, input, counterOutput = null) {
    const wrap = element("div", "user-content-field");
    const head = element("div", "user-content-field__head");
    const label = element("label", "", labelText);
    label.htmlFor = input.id;
    head.appendChild(label);
    if (counterOutput) head.appendChild(counterOutput);
    wrap.append(head, input);
    const message = fieldMessages.get(input);
    if (message) wrap.appendChild(message);
    return wrap;
  }

  // ── (i) 名稱提示（規劃 21.16、21.17；說明與骰式的名稱跑團時填上數字，這個功能叫「數值填空」）：能寫名稱的欄位標籤旁一個圓框 i，點開在標籤下方展開一塊，只列這個欄位能用的名稱；
  // 點名稱插在游標位置。再點一次、點外面或按 Esc 收起（Esc 只收提示，不關視窗：編輯視窗的 onEscape 先問 closeNameTips()）。
  // 面板只放一句說明、一個用目前數值算的例子、分組標題與名稱按鈕。按鈕上的灰字是目前的值。
  // kind：text（說明：屬性調整值、屬性值、熟練／等級／法術、屬性 DC、給予選的值）、dice（骰式）、label（按鈕名稱：只有給予選的值）。
  // grantKeys()：這個作品（或這項能力）目前加了哪些給予；給予選的值只列這幾項。自訂專長、子職、自創法術、跑團自訂按鈕共用，之後種族、物品沿用。
  let openNameTip = null;
  function closeNameTips() {
    if (!openNameTip) return globalScope.UserFormulaEditor?.closeTips?.() || false;
    openNameTip.close();
    return true;
  }
  const NAME_TIP_GRANT_NAMES = Object.freeze({ saves: "豁免", languages: "語言", resistances: "抗性", advantage: "優勢", disadvantage: "劣勢" });
  // 灰字：說明照跑團顯示的樣子（textNameInfo 的 signed），骰式照骰式說明（DICE_TEMPLATE_NAMES 的 signed）。
  // context（自訂子職，4b）：多兩組，「〔職業名〕」（{職業等級}＋這個職業的特性表欄位）與「等級表」（編輯中的欄名）；按鈕名稱沒有。
  function nameTipGroups(kind, grantKeys, values, context = null, selectable = false) {
    const shown = name => {
      const value = values[name];
      if (isDiceValue(value)) return diceValueText(value);
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
      const signed = kind === "dice" ? DICE_TEMPLATE_NAMES[name]?.signed : textNameInfo(name)?.signed;
      return signed ? signedNumber(Math.trunc(Number(value))) : plainNumber(Math.trunc(Number(value)));
    };
    const chips = names => names.map(name => ({ name, value: shown(name) }));
    const grants = Object.entries(NAME_TIP_GRANT_NAMES).filter(([key]) => grantKeys().includes(key)).map(([, name]) => ({ name }));
    const grantGroup = grants.length ? [{ title: "已設定的效果", chips: grants }] : [];
    if (kind === "label") return grantGroup;
    const extraNames = group => Object.entries(context?.names || {})
      .filter(([name, info]) => info.group === group && !(selectable && name === "本次消耗")).map(([name]) => name);
    const subclassGroups = [
      ...(extraNames("class").length ? [{ title: context.classTitle || "職業", chips: chips(extraNames("class")) }] : []),
      ...(extraNames("table").length ? [{ title: "等級成長表", chips: chips(extraNames("table")) }] : [])
    ];
    const abilityMods = { title: "屬性調整值", chips: chips(DICE_ABILITY_NAMES) };
    if (kind === "dice") return [abilityMods, { title: "熟練／等級／法術", chips: chips(["熟練", "等級", "法術命中"]) }, ...subclassGroups];
    return [
      abilityMods,
      { title: "屬性值", chips: chips(DICE_ABILITY_NAMES.map(name => `${name}值`)) },
      { title: "熟練／等級／法術", chips: [...chips(["熟練", "等級", "法術命中", "法術DC"]),
        ...(["creature", "spell"].includes(kind) ? [{ name: "法術環階" }] : [])] },
      { title: "屬性 DC", chips: chips(DICE_ABILITY_NAMES.map(name => `${name}DC`)) },
      ...subclassGroups,
      ...grantGroup
    ];
  }
  // 開頭的例子：「例：{感知}d8 → 3d8」；感知調整值 0 以下時改用熟練加值，不寫出擲不了的 0d8。
  function nameTipExample(values) {
    const wisdom = Math.trunc(Number(values.感知));
    if (Number.isFinite(wisdom) && wisdom > 0) return `例：{感知}d8 → ${wisdom}d8`;
    return `例：{熟練}d6 → ${Math.trunc(Number(values.熟練)) || 2}d6`;
  }
  // context()：自訂子職的名稱（subclassNameContext；編輯中的等級表與職業），其他作品沒有。
  // 「生物名稱」一組（5c，21.28 第 9 項）：說明欄位（text）與自訂生物自己的文字（creature）最後一組；
  // 「從怪物資料挑…」打開怪物資料查詢視窗的挑選模式（插入），把 {名稱} 放進游標位置。
  function creatureNameGroup(insert) {
    const box = element("div", "user-name-tips__group user-name-tips__group--creature");
    box.dataset.creatureLinks = "off";
    const pick = element("button", "user-content-add user-name-tips__pick", "從怪物資料挑…");
    pick.type = "button";
    pick.addEventListener("click", async () => {
      const id = await globalScope.BestiaryViewer?.openPicker?.({ title: "插入生物名稱", trigger: pick, eligible: () => true, chooseLabel: "插入", cardChooseLabel: "插入這隻" });
      const row = typeof id === "string" && id ? globalScope.BestiaryCatalog?.list?.().find(item => item.id === id) : null;
      if (row) insert(row.name);
    });
    box.append(element("p", "user-name-tips__group-title", "生物名稱"),
      element("p", "user-name-tips__lead", "寫怪物資料或自創生物的名稱，例如 {狼}，會變成可點開資料卡的名稱。"), pick);
    return box;
  }

  // 在同一塊提示裡挑選，跑團自訂按鈕的編輯視窗也能保留草稿與游標。
  function showRuleReferencePicker(panel, insert, goBack) {
    const catalog = globalScope.RuleReferences;
    const controls = element("div", "user-reference-picker__controls");
    const kind = selectInput(`${panel.id}-kind`, Object.entries(catalog.labels), "spell");
    kind.setAttribute("aria-label", "資料類別");
    const search = element("input");
    search.type = "search";
    search.autocomplete = "off";
    search.placeholder = "搜尋中英文名稱";
    search.setAttribute("aria-label", "搜尋名稱");
    search.dataset.stateTransient = "true";
    const back = element("button", "user-content-add", "返回");
    back.type = "button";
    back.addEventListener("click", goBack);
    controls.append(kind, search, back);

    const summary = element("p", "user-name-tips__lead");
    summary.setAttribute("role", "status");
    const results = element("div", "user-reference-picker__results");
    let records = catalog.list(kind.value);
    const filter = () => {
      const query = search.value.trim().toLowerCase();
      const matches = records.filter(row => row.name.toLowerCase().includes(query) || row.nameEn?.toLowerCase().includes(query));
      const buttons = matches.map(row => {
        const button = element("button", "user-reference-picker__result", row.name);
        button.type = "button";
        button.setAttribute("aria-label", `插入${catalog.labels[kind.value]}「${row.name}」`);
        if (row.nameEn) button.appendChild(element("small", "", row.nameEn));
        button.addEventListener("click", () => insert(catalog.formatToken(kind.value, row.name)));
        return button;
      });
      results.replaceChildren(...buttons);
      summary.textContent = matches.length ? `${matches.length} 筆，點名稱插入。` : "找不到符合的名稱。";
    };
    kind.addEventListener("change", () => {
      records = catalog.list(kind.value);
      filter();
    });
    search.addEventListener("input", filter);
    search.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing) event.preventDefault();
    });
    // 查詢文字與類別只屬於挑選介面，不觸發外層編輯器的草稿更新。
    for (const eventName of ["input", "change"]) controls.addEventListener(eventName, event => event.stopPropagation());
    panel.replaceChildren(controls, summary, results);
    panel.scrollTop = 0;
    filter();
    search.focus();
  }

  function attachNameTips(field, input, { kind = "text", grantKeys = () => [], label = "", context = () => null } = {}) {
    let head = field.querySelector(".user-content-field__head");
    const labelElement = head?.matches("label") ? head : head?.querySelector("label");
    if (!head || !labelElement) return null;
    if (kind !== "label") globalScope.UserFormulaEditor.mark(input, kind === "dice" ? "dice" : "text", label || labelElement.textContent);
    if (kind === "dice") refreshCounters.get(input)?.();
    if (head === labelElement) {
      head = element("div", "user-content-field__head");
      labelElement.replaceWith(head);
      labelElement.classList.remove("user-content-field__head");
      head.appendChild(labelElement);
    }
    const button = element("button", "user-name-tip-button");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", `${label || labelElement.textContent}可以用的名稱`);
    const icon = element("span", "info-icon", "i");
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    const labelWrap = element("span", "user-content-field__label");
    labelElement.replaceWith(labelWrap);
    labelWrap.append(labelElement, button);
    const panel = element("div", "user-name-tips");
    panel.id = `${input.id}-name-tips`;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", button.getAttribute("aria-label"));
    panel.hidden = true;
    button.setAttribute("aria-controls", panel.id);
    head.after(panel);
    const insert = (name, start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start) => {
      const token = `{${name}}`;
      if (input.maxLength >= 0 && input.value.length - (end - start) + token.length > input.maxLength) {
        globalScope.AppDialog.notify(`欄位上限為 ${input.maxLength} 字，請先縮短文字再插入。`, { tone: "warning" });
        return false;
      }
      input.setRangeText(token, start, end, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      return true;
    };
    const chipButton = ({ name, value }) => {
      const chip = element("button", "user-name-chip", `{${name}}`);
      chip.type = "button";
      chip.setAttribute("aria-label", `插入 {${name}}${value !== undefined ? `（目前 ${value}）` : ""}`);
      if (value !== undefined) chip.appendChild(element("small", "", value));
      chip.addEventListener("click", () => insert(name));
      return chip;
    };
    const render = () => {
      const extra = (() => { try { return context(); } catch { return null; } })();
      const values = (() => { try { return globalScope.UserFormulaEditor.context(input).values || getUserTextValues(extra); } catch { return {}; } })();
      panel.replaceChildren(element("p", "user-name-tips__lead", kind === "label" ? "點一下插入，會換成這裡選的值。" : "點一下插入，跑團時會變成灰色的數字。"));
      if (kind === "spell" || kind === "creature") {
        panel.replaceChildren(element("p", "user-name-tips__lead", "點一下插入。施法時會填入本次環階和施法者的數值。"), creatureNameGroup(insert));
      }
      if (kind === "text" || kind === "spell") {
        const pick = element("button", "user-content-add user-reference-picker__open", "插入資料連結…");
        pick.type = "button";
        pick.addEventListener("click", () => {
          const start = input.selectionStart ?? input.value.length;
          const end = input.selectionEnd ?? start;
          showRuleReferencePicker(panel, name => {
            if (insert(name, start, end)) handle.close();
          }, () => {
            render();
            panel.querySelector(".user-reference-picker__open").focus();
          });
        });
        panel.prepend(pick);
      }
      if (kind !== "label") panel.appendChild(element("p", "user-name-tips__example", nameTipExample(values)));
      if (kind !== "label") globalScope.UserFormulaEditor.choices(panel, input, { close: () => handle.close() });
      const groups = nameTipGroups(kind, grantKeys, values, extra, Boolean(input.closest("[data-formula-spend=true]")));
      if (kind === "label" && !groups.length) panel.appendChild(element("p", "user-name-tips__lead", "請先設定自動套用的效果，再插入對應的名稱。"));
      groups.forEach(group => {
        const box = element("div", "user-name-tips__group");
        const list = element("div", "user-name-tips__chips");
        list.append(...group.chips.map(chipButton));
        box.append(element("p", "user-name-tips__group-title", group.title), list);
        panel.appendChild(box);
      });
      if (kind === "text") panel.appendChild(creatureNameGroup(insert));
    };
    const onOutside = event => {
      if (!panel.contains(event.target) && !button.contains(event.target)) handle.close();
    };
    const handle = {
      open() {
        if (openNameTip && openNameTip !== handle) openNameTip.close();
        render();
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
        openNameTip = handle;
        document.addEventListener("pointerdown", onOutside, true);
      },
      close() {
        if (panel.contains(document.activeElement)) button.focus({ preventScroll: true });
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
        if (openNameTip === handle) openNameTip = null;
        document.removeEventListener("pointerdown", onOutside, true);
      }
    };
    button.addEventListener("click", () => (panel.hidden ? handle.open() : handle.close()));
    return handle;
  }

  // ── (i) 規則說明（特殊武器、特殊護甲）：和名稱提示同一種按鈕與展開塊、同一套開關（同時只開一個；再點一次、點外面或按 Esc 收起，Esc 只收提示不關視窗）。
  // anchor 後面插入按鈕（不要放進勾選框的 <label>，點它才不會切換勾選；inside: true 時接在 anchor 裡面最後，例如那一行的欄名），說明塊插在 line（那一行）的下面、推開下面的內容。
  // 內容：粗體標題（title）、一段說明（lead）、清單（points：[開頭的粗體幾個字, 其餘文字]）；一律純文字、由 DOM 組成。
  const SPECIAL_GEAR_TIPS = Object.freeze({
    weapon: Object.freeze({ label: "特殊武器是什麼", title: "自創 SRD 沒有的武器",
      lead: "「特殊」分類用來做規則裡沒有的武器，例如網站內建的鏈條（武器）。",
      points: Object.freeze([
        ["需要熟練", "：職業的簡易、軍用武器熟練不包含特殊武器。"],
        ["取得熟練", "：在自創專長、子職、種族或魔能祈喚的「自動套用的效果 → 武器」勾「特殊武器」，或指定這把。"],
        ["下拉選單", "：沒有熟練時，主手、副手選不到這把武器。"]
      ]) }),
    armor: Object.freeze({ label: "特殊護甲是什麼", title: "自創 SRD 沒有的護甲",
      lead: "「特殊」分類用來做輕甲、中甲、重甲以外的護甲，可以自己設定敏捷怎麼加進 AC。",
      points: Object.freeze([
        ["需要訓練", "：輕甲、中甲、重甲訓練不包含特殊護甲。"],
        ["取得訓練", "：在自創專長、子職、種族或魔能祈喚的「自動套用的效果 → 護甲」勾「特殊護甲」，或指定這件。"],
        ["下拉選單", "：沒有訓練時，護甲欄選不到這件護甲。"]
      ]) })
  });
  function attachInfoTip(anchor, line, id, { label, title, lead, points }, { inside = false } = {}) {
    const button = element("button", "user-name-tip-button user-info-tip-button");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", label);
    const icon = element("span", "info-icon", "i");
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    if (inside) anchor.appendChild(button);
    else anchor.after(button);
    const panel = element("div", "user-name-tips user-info-tips");
    panel.id = id;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", label);
    panel.hidden = true;
    const list = element("ul", "user-info-tips__list");
    points.forEach(([strong, rest]) => {
      const item = element("li");
      item.append(element("strong", "", strong), document.createTextNode(rest));
      list.appendChild(item);
    });
    panel.append(element("p", "user-name-tips__group-title", title), element("p", "user-info-tips__text", lead), list);
    button.setAttribute("aria-controls", panel.id);
    line.after(panel);
    const onOutside = event => {
      if (!panel.contains(event.target) && !button.contains(event.target)) handle.close();
    };
    const handle = {
      open() {
        if (openNameTip && openNameTip !== handle) openNameTip.close();
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
        openNameTip = handle;
        document.addEventListener("pointerdown", onOutside, true);
      },
      close() {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
        if (openNameTip === handle) openNameTip = null;
        document.removeEventListener("pointerdown", onOutside, true);
      }
    };
    button.addEventListener("click", () => (panel.hidden ? handle.open() : handle.close()));
    return handle;
  }

  function selectInput(id, options, value) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    options.forEach(([optionValue, text]) => select.appendChild(new Option(text, optionValue)));
    select.value = value;
    return select;
  }

  function createCombinedUsesEditor(prefix, uses = {}, getTable, useInlineTable = () => !getTable) {
    const box = element("div", "user-content-resource-fields");
    const ability = selectInput(prefix + "-ability", ABILITIES, uses.ability || "wis");
    const minimum = numberInput(prefix + "-minimum", uses.minimum ?? "", 0, 99);
    const bonus = numberInput(prefix + "-bonus", uses.bonus ?? 0, 0, 99);
    const bonusField = labeled("固定增加幾次", bonus);
    const tableField = element("div", "user-content-resource-fields");
    const levelHint = element("span", "user-content-note");
    tableField.appendChild(levelHint);
    const minimumField = labeled("最少可使用次數（選填）", minimum);
    minimumField.appendChild(element("span", "user-content-note", "例如填 2，算出來只有 1 次時，上限仍是 2 次。"));
    box.append(labeled("屬性", ability), bonusField, tableField, minimumField);
    const column = getTable ? selectInput(prefix + "-column", [], "") : null;
    let serial = 0;
    const rows = [];
    const columnField = column && labeled("增加次數的等級成長表欄位", column);
    const inlineField = element("div", "user-content-resource-fields");
    if (columnField) tableField.appendChild(columnField);
    tableField.appendChild(inlineField);
    function buildStages() {
      const list = element("div", "user-content-resource-fields");
      const add = element("button", "user-content-add", "＋新增級距");
      add.type = "button";
      inlineField.append(list, add);
      const addStage = (level, value) => {
        const id = prefix + "-stage-" + ++serial;
        const row = element("div", "user-content-choice-row");
        const from = numberInput(id + "-level", level, 1, MAX_LEVEL);
        const amount = numberInput(id + "-value", value, 0, 99);
        const remove = element("button", "user-content-remove", "移除");
        remove.type = "button";
        const stage = { from, amount };
        rows.push(stage);
        remove.addEventListener("click", () => {
          rows.splice(rows.indexOf(stage), 1);
          row.remove();
          add.disabled = false;
        });
        row.append(labeled("從幾級開始", from), labeled("增加幾次", amount), remove);
        list.appendChild(row);
        add.disabled = rows.length >= MAX_LEVEL;
      };
      for (const stage of uses.stages || [{ level: 1, value: 0 }]) addStage(stage.level, stage.value);
      add.addEventListener("click", () => {
        const taken = new Set(rows.map(row => Number(row.from.value)));
        let level = 1;
        while (taken.has(level)) level++;
        addStage(level, 0);
      });
    }
    const syncColumns = () => {
      if (!column) return;
      const selected = column.value || String(uses.column || "");
      const numeric = getTable().filter(item => item.kind === "number");
      column.replaceChildren(...numeric.map(item => new Option(item.label, String(item.n))));
      if (selected && !numeric.some(item => String(item.n) === selected)) column.appendChild(new Option("原欄位已移除或改為骰式", selected));
      if (selected) column.value = selected;
    };
    return {
      box, syncColumns, columnReference: () => Number(column?.value) || null,
      sync(kind, useClassLevel = Boolean(getTable)) {
        box.hidden = !isCombinedUses(kind);
        tableField.hidden = kind !== "abilityTable";
        const level = useClassLevel ? "該職業等級" : "角色總等級";
        levelHint.textContent = `依${level}計算。例如 1 級起加 1 次、5 級起加 2 次，4 級時仍加 1 次。`;
        const inline = useInlineTable();
        if (inline && kind === "abilityTable" && !inlineField.childElementCount) buildStages();
        inlineField.hidden = !inline;
        if (columnField) columnField.hidden = inline;
        bonusField.hidden = kind !== "abilityFixed";
      },
      read(kind, flag) {
        const result = { kind, ability: ability.value };
        const integer = (input, min, max) => {
          const n = Number(input.value);
          if (!input.value || !Number.isInteger(n) || n < min || n > max) flag(`請填 ${min}～${max} 的整數。`, input);
          return n;
        };
        if (minimum.value || minimum.validity.badInput) result.minimum = integer(minimum, 0, 99);
        if (kind === "abilityFixed") result.bonus = integer(bonus, 0, 99);
        else if (column && !useInlineTable()) {
          result.column = Number(column.value);
          if (!getTable().some(item => item.kind === "number" && item.n === result.column)) flag("請選擇有效的等級成長表的數字欄。", column);
        } else {
          const levels = new Set();
          result.stages = rows.map(({ from, amount }) => {
            const level = integer(from, 1, MAX_LEVEL);
            if (levels.has(level)) flag("級距的起始等級重複。", from);
            levels.add(level);
            return { level, value: integer(amount, 0, 99) };
          });
          if (!rows.length) flag("至少需要一個級距。", tableField.querySelector("button"));
        }
        return result;
      }
    };
  }

  // 單選鈕或勾選框＋文字；extra 是同一行的附屬控制項（下拉、數字框）與後面的文字。
  function choice(type, { name = "", id, value = "", checked = false, text, extra = [] }) {
    const row = element("div", "user-content-choice-row");
    const label = element("label", "user-content-choice");
    const input = document.createElement("input");
    input.type = type;
    if (name) input.name = name;
    input.id = id;
    input.value = value;
    input.dataset.stateTransient = "true";
    input.checked = checked;
    label.append(input, document.createTextNode(text));
    row.append(label, ...extra.map(item => typeof item === "string" ? element("span", "user-content-choice-text", item) : item));
    // 同一行的數字框有自己的錯誤訊息時，接在這一行下面。
    extra.forEach(item => { if (typeof item !== "string" && fieldMessages.has(item)) row.appendChild(fieldMessages.get(item)); });
    return { row, input };
  }

  // ── 給予與選擇：「＋新增給予」「＋新增選擇」逐項加，畫面只出現加過的項目；小型控制項（.user-content-compact），子職能力、種族特質沿用同一套 ──
  const compactCheck = (id, value, checked, text) => {
    const label = element("label", "user-content-tick");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = id;
    input.value = value;
    input.checked = checked;
    input.dataset.stateTransient = "true";
    label.append(input, document.createTextNode(text));
    return { label, input };
  };
  // 「標籤｜控制項」一行；控制項放不下時換行。
  const compactLine = (labelText, ...items) => {
    const line = element("div", "user-content-line");
    const head = element("span", "user-content-line__label", labelText);
    const body = element("div", "user-content-line__body");
    body.append(...items);
    line.append(head, body);
    return { line, body, head };
  };
  function stripText(text) {
    return String(text).replace(TEXT_CONTROL_CHARS_GLOBAL, "");
  }
  // 「＋新增…」下拉：第一項是提示，已經加過的項目停用（變灰）；選了就加一行，下拉回到提示。
  const addSelect = (id, placeholder, entries, onPick) => {
    const select = selectInput(id, [["", placeholder], ...entries], "");
    select.classList.add("user-content-add-select");
    select.addEventListener("change", () => {
      const value = select.value;
      select.value = "";
      if (value) onPick(value);
    });
    return select;
  };

  // 骰式欄位下方的預覽（自訂職業選項；照自訂子職按鈕的寫法）。
  function dicePreviewText(template, context) {
    if (!template) return "不擲骰。";
    const parsed = parseDiceTemplate(template, context);
    if (!parsed.ok) return parsed.error;
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(context));
    const skipped = describeSkippedDice(resolved.skipped);
    return resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
      : resolved.reason === "missing" ? `目前會擲：角色卡沒有${nameWord(resolved.name, context)}，按下時不擲骰。`
        : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
  }

  return Object.freeze({
    foldEditor, revealField, readResolutionField, tableCellFromInput, writeFailureMessage, counters, counter, fieldMessages, createFieldErrorSummary,
    attachFieldMessage, setFieldMessage, textInput, englishNameField, numberInput, labeled, closeNameTips,
    attachNameTips, SPECIAL_GEAR_TIPS, attachInfoTip, selectInput, createCombinedUsesEditor, choice, compactCheck,
    compactLine, stripText, addSelect, dicePreviewText
  });
};
