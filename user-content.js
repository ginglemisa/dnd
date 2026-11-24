/**
 * 角色卡上的自訂內容（全域 UserContent）：玩家在這張角色上自己寫的專長，之後的自訂子職也接在同一份資料。
 *
 * - 存在角色資料頂層 __userContent（{ version: 1, feats: [...], subclasses: [...] }），autosave、JSON 匯出都帶全部；
 *   分享只帶有被選到的自訂專長（getShareState）。沒有這個欄位的角色就是沒有自訂內容。
 * - apply() 把自訂內容轉成和內容檔建置產物相同的形狀，掛進 featRules／featText（先拿下上一次掛的，再掛新的），
 *   選單、資格、跑團按鈕、PDF 等既有讀取路徑都不用另寫一套。自訂專長的 ID 是 user-feat- 加 8 碼，
 *   內建內容不得使用 user- 開頭的 ID（建置檢查，見 tools/build.js）。
 * - 使用者的文字只用 DOM API 組成 HTML（textContent、createElement），不放進 innerHTML。
 * - 頂層只宣告，不碰 DOM；編輯視窗在玩家按按鈕時才建立。index.html 以 defer 載入，排在產生檔與 character-rules.js 之後。
 */
(function attachUserContent(globalScope) {
  "use strict";

  const VERSION = 1;
  // 上限（2026-11-24 使用者定案）：名稱同時是效果名稱與跑團按鈕名稱的上限；文字上限只算說明文字（不含名稱）。
  const LIMITS = Object.freeze({
    feats: 12,
    effects: 8,
    actions: 4,
    name: 12,
    effectText: 1000,
    featText: 1000,
    totalText: 10000
  });
  const MAX_LEVEL = 20;
  const FEAT_ID_PATTERN = /^user-feat-[a-z0-9]{8}$/u;
  const FEAT_KEYS = new Set(["id", "name", "type", "prerequisite", "repeatable", "effects", "actions"]);
  const ABILITIES = Object.freeze([["str", "力量"], ["dex", "敏捷"], ["con", "體質"], ["int", "智力"], ["wis", "感知"], ["cha", "魅力"]]);
  const ABILITY_LABELS = Object.freeze(Object.fromEntries(ABILITIES));
  const ACTION_MODES = Object.freeze({ action: "動作", bonus: "附贈動作", reaction: "反應", movement: "移動" });
  const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;
  const EMPTY_STATE = Object.freeze({ version: VERSION, feats: Object.freeze([]) });

  let state = EMPTY_STATE;
  // 目前掛在 featRules／featText 上的自訂專長 ID（拿下時用）。
  let appliedFeatIds = [];
  let managing = false;

  const isPlainObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
  const featTypes = () => globalScope.getFeatTypes?.() || ["origin", "general", "style", "epic"];

  // ── 驗證 ──

  function cleanName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    return name && name.length <= LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 說明文字可以有換行與 Tab，不能有其他控制字元。
  const TEXT_CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
  const TEXT_CONTROL_CHARS_GLOBAL = /[\u0000-\u0008\u000b-\u001f\u007f]/gu;

  function cleanText(value, limit) {
    if (typeof value !== "string") return null;
    const text = value.replace(/\r\n?/gu, "\n").trim();
    return text && text.length <= limit && !TEXT_CONTROL_CHARS.test(text) ? text : null;
  }

  // 先決條件只有通用專長與傳奇恩惠能寫（同內容檔），三種擇一：屬性 13+（可多選）、具重甲訓練、具施法能力。
  function normalizePrerequisite(value, type) {
    if (!["general", "epic"].includes(type) || !isPlainObject(value)) return null;
    const keys = Object.keys(value);
    if (keys.length !== 1) return null;
    if (keys[0] === "abilities") {
      const list = value.abilities;
      if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length
        || list.some(id => !Object.hasOwn(ABILITY_LABELS, id))) return null;
      return { abilities: ABILITIES.map(([id]) => id).filter(id => list.includes(id)) };
    }
    if (keys[0] === "heavyArmor" && value.heavyArmor === true) return { heavyArmor: true };
    if (keys[0] === "spellcasting" && value.spellcasting === true) return { spellcasting: true };
    return null;
  }

  // 一個自訂專長；任何欄位不合格（含不認得的欄位）就回傳 null，由 normalize 整份拒絕。
  function normalizeFeat(value) {
    if (!isPlainObject(value) || Object.keys(value).some(key => !FEAT_KEYS.has(key))) return null;
    if (typeof value.id !== "string" || !FEAT_ID_PATTERN.test(value.id)) return null;
    const name = cleanName(value.name);
    if (!name || !featTypes().includes(value.type)) return null;
    const feat = { id: value.id, name, type: value.type };
    if (value.prerequisite !== undefined) {
      const prerequisite = normalizePrerequisite(value.prerequisite, value.type);
      if (!prerequisite) return null;
      feat.prerequisite = prerequisite;
    }
    if (value.repeatable !== undefined && typeof value.repeatable !== "boolean") return null;
    if (value.repeatable) feat.repeatable = true;
    if (!Array.isArray(value.effects) || !value.effects.length || value.effects.length > LIMITS.effects) return null;
    feat.effects = [];
    let textLength = 0;
    for (const effect of value.effects) {
      if (!isPlainObject(effect) || Object.keys(effect).some(key => !["name", "text"].includes(key))) return null;
      const effectName = cleanName(effect.name);
      const text = cleanText(effect.text, LIMITS.effectText);
      if (!effectName || !text) return null;
      textLength += text.length;
      feat.effects.push({ name: effectName, text });
    }
    if (textLength > LIMITS.featText) return null;
    if (value.actions !== undefined) {
      if (!Array.isArray(value.actions) || value.actions.length > LIMITS.actions) return null;
      const actions = [];
      for (const action of value.actions) {
        if (!isPlainObject(action) || Object.keys(action).some(key => !["mode", "label", "level"].includes(key))) return null;
        const label = cleanName(action.label);
        if (!label || !Object.hasOwn(ACTION_MODES, action.mode)
          || !Number.isInteger(action.level) || action.level < 1 || action.level > MAX_LEVEL) return null;
        actions.push({ mode: action.mode, label, level: action.level });
      }
      if (actions.length) feat.actions = actions;
    }
    return feat;
  }

  const featTextLength = feat => feat.effects.reduce((total, effect) => total + effect.text.length, 0);

  /**
   * 驗證整份自訂內容並回傳整理過的複本（{ version, feats }）；有任何不合格的地方就回傳 null（匯入時整份拒絕、不覆寫原存檔）。
   * subclasses：自訂子職下一階段才做，這一版只接受空陣列。
   */
  function normalize(value) {
    if (!isPlainObject(value) || value.version !== VERSION) return null;
    if (Object.keys(value).some(key => !["version", "feats", "subclasses"].includes(key))) return null;
    const feats = value.feats === undefined ? [] : value.feats;
    const subclasses = value.subclasses === undefined ? [] : value.subclasses;
    if (!Array.isArray(feats) || feats.length > LIMITS.feats) return null;
    if (!Array.isArray(subclasses) || subclasses.length) return null;
    const ids = new Set();
    const result = [];
    let totalText = 0;
    for (const item of feats) {
      const feat = normalizeFeat(item);
      if (!feat || ids.has(feat.id)) return null;
      ids.add(feat.id);
      totalText += featTextLength(feat);
      result.push(feat);
    }
    if (totalText > LIMITS.totalText) return null;
    return { version: VERSION, feats: result };
  }

  const copyState = value => JSON.parse(JSON.stringify(value));

  // ── 轉成內建形狀（featRules／featText）──

  // 說明文字：空一行分段；行首「- 」是清單（顯示「·」）；**粗體**。回傳 [{ kind: "line"|"item"|"spacer", text }]。
  function textBlocks(text) {
    const blocks = [];
    text.split(/\n[ \t]*\n+/u).forEach((paragraph, index) => {
      if (index) blocks.push({ kind: "spacer", text: "" });
      paragraph.split("\n").map(line => line.trim()).filter(Boolean).forEach(line => {
        const item = /^-\s+(.*)$/u.exec(line);
        blocks.push(item ? { kind: "item", text: item[1] } : { kind: "line", text: line });
      });
    });
    return blocks;
  }

  // **粗體**：成對的 ** 之間是粗體，沒配對的 ** 照原文顯示。
  function appendInline(parent, text) {
    const parts = text.split("**");
    if (parts.length % 2 === 0) parts.splice(parts.length - 2, 2, `${parts[parts.length - 2]}**${parts[parts.length - 1]}`);
    parts.forEach((part, index) => {
      if (!part) return;
      if (index % 2) {
        const strong = document.createElement("strong");
        strong.textContent = part;
        parent.appendChild(strong);
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    });
  }

  const plainInline = text => {
    const parts = text.split("**");
    return parts.length % 2 ? parts.join("") : text;
  };
  const effectPlain = effect => textBlocks(effect.text)
    .map(block => block.kind === "spacer" ? "" : `${block.kind === "item" ? "·" : ""}${plainInline(block.text)}`).join("\n");

  function prerequisiteText(feat) {
    if (feat.type === "style") return "需具備職業特性「戰鬥風格」";
    const minLevel = globalScope.getFeatTypeMinLevel?.(feat.type) || 1;
    const prerequisite = feat.prerequisite || {};
    const condition = prerequisite.abilities ? `${prerequisite.abilities.map(id => ABILITY_LABELS[id]).join("或")} 13+`
      : prerequisite.heavyArmor ? "具重甲訓練"
        : prerequisite.spellcasting ? "具施法或契約魔法能力" : "";
    return [minLevel > 1 ? `${minLevel} 級以上` : "", condition].filter(Boolean).join("；");
  }

  const SOURCE_NOTICE = "「自訂」是玩家在這張角色卡上自己寫的專長，網站不會自動套用效果或計算數值。";

  function featSubtitle(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const sourceLabel = globalScope.getContentSourceLabel?.("user") || "自訂";
    const prerequisite = prerequisiteText(feat);
    return `${type?.full || ""}・${sourceLabel}${prerequisite ? `（${prerequisite}）` : ""}`;
  }

  // 說明 HTML 與內容檔建置的結構相同（標題、副標，每個效果前空一段），由 DOM 序列化產生。
  function renderFeatHtml(feat) {
    const root = document.createElement("div");
    const div = (className, text) => {
      const element = document.createElement("div");
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const body = div("feat-desc-body");
    feat.effects.forEach(effect => {
      body.appendChild(div("feat-desc-spacer"));
      // 第一行是「**效果名稱**：」接說明的第一行；說明以清單開頭時，名稱自成一行。
      const head = document.createElement("strong");
      head.textContent = effect.name;
      const headLine = div();
      headLine.append(head, document.createTextNode("："));
      body.appendChild(headLine);
      let headFilled = false;
      textBlocks(effect.text).forEach(block => {
        if (block.kind === "spacer") {
          body.appendChild(div("feat-desc-spacer"));
          return;
        }
        if (!headFilled && block.kind === "line") {
          appendInline(headLine, block.text);
          headFilled = true;
          return;
        }
        headFilled = true;
        const line = div();
        appendInline(line, `${block.kind === "item" ? "·" : ""}${block.text}`);
        body.appendChild(line);
      });
    });
    body.append(div("feat-desc-spacer"), div("feat-expansion-notice", SOURCE_NOTICE));
    root.append(div("feat-desc-title", feat.name), div("feat-desc-subtitle", featSubtitle(feat)), body);
    return root.innerHTML;
  }

  const actionKey = (feat, index) => `${feat.id}-a${index + 1}`;

  function toFeatRules(feat) {
    return {
      type: feat.type,
      source: "user",
      ...(feat.repeatable ? { repeatable: true } : {}),
      ...(feat.prerequisite?.abilities ? { abilities: [...feat.prerequisite.abilities] } : {}),
      ...(feat.prerequisite?.heavyArmor ? { heavyArmor: true } : {}),
      ...(feat.prerequisite?.spellcasting ? { spellcasting: true } : {}),
      actions: (feat.actions || []).map((action, index) => ({ key: actionKey(feat, index), mode: action.mode, label: action.label, level: action.level }))
    };
  }

  function toFeatText(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const format = globalScope.formatContentSourceName || ((name, source, tags) => `${name}(${tags.join("・")})`);
    const effectsPlain = feat.effects.map(effect => `${effect.name}：${effectPlain(effect)}`).join("\n\n");
    return {
      name: feat.name,
      label: format(feat.name, "user", [type?.short].filter(Boolean)),
      html: renderFeatHtml(feat),
      plain: [feat.name, featSubtitle(feat), "", effectsPlain, "", SOURCE_NOTICE].join("\n"),
      pdf: [format(feat.name, "", [type?.short].filter(Boolean))],
      // 跑團按鈕的說明：同名效果的內容；沒有同名效果時是全部效果。
      actions: Object.fromEntries((feat.actions || []).map((action, index) => {
        const effect = feat.effects.find(item => item.name === action.label);
        return [actionKey(feat, index), effect ? effectPlain(effect) : effectsPlain];
      }))
    };
  }

  // ── 掛上與拿下 ──

  function featStores() {
    return {
      rules: typeof featRules === "undefined" ? null : featRules,
      text: typeof featText === "undefined" ? null : featText
    };
  }

  function detach() {
    const { rules, text } = featStores();
    appliedFeatIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedFeatIds = [];
  }

  function attach() {
    const { rules, text } = featStores();
    if (!rules || !text) return;
    // 接在內建專長之後：選單依類別篩選，自訂專長排在同類別最後。
    state.feats.forEach(feat => {
      rules[feat.id] = toFeatRules(feat);
      text[feat.id] = toFeatText(feat);
      appliedFeatIds.push(feat.id);
    });
  }

  /**
   * 換上一份自訂內容（載入角色時在設任何欄位之前呼叫；沒有 __userContent 的角色傳 undefined，清掉上一張角色的內容）。
   * 不合格的資料當成沒有自訂內容（正常流程在 validateCharacterState 已先拒絕）。回傳是否為合格資料。
   */
  function apply(value) {
    const next = value === undefined || value === null ? EMPTY_STATE : normalize(value);
    detach();
    state = next || EMPTY_STATE;
    attach();
    return Boolean(next);
  }

  /** 存檔用：目前的自訂內容；沒有任何自訂內容時回傳 null（不寫進存檔）。 */
  function getState() {
    return state.feats.length ? copyState(state) : null;
  }

  // 資料裡用到的自訂專長 ID：任何一個字串值剛好是自訂專長 ID（專長選單、自行管理列、自訂背景的起源專長）。
  function collectUsedIds(data, ids) {
    const used = new Set();
    const pending = [data];
    let nodes = 0;
    while (pending.length && nodes < 50000) {
      const value = pending.pop();
      nodes += 1;
      if (typeof value === "string") {
        if (ids.has(value)) used.add(value);
      } else if (value && typeof value === "object") {
        Object.entries(value).forEach(([key, child]) => { if (key !== "__userContent") pending.push(child); });
      }
    }
    return used;
  }

  /** 分享用：只帶分享資料（data，已去掉不分享的欄位）裡有被選到的自訂專長；都沒用到時回傳 null。 */
  function getShareState(data) {
    if (!state.feats.length) return null;
    const used = collectUsedIds(data, new Set(state.feats.map(feat => feat.id)));
    const feats = state.feats.filter(feat => used.has(feat.id));
    return feats.length ? copyState({ version: VERSION, feats }) : null;
  }

  // ── 編輯視窗 ──

  const element = (tag, className = "", text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function createFeatId() {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const taken = new Set(state.feats.map(feat => feat.id));
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-feat-${token}`;
      if (!taken.has(id) && !globalScope.getFeatRules?.(id)) return id;
    }
    throw new Error("無法產生自訂專長 ID");
  }

  const featTypeShort = type => globalScope.getFeatTypeLabel?.(type)?.short || type;
  const usedByCustomBackground = featId => globalScope.CustomBackground?.getState()?.專長 === featId;
  const selectionLocations = featId => globalScope.getFeatSelectionLocations?.(featId) || [];
  const totalTextExcept = featId => state.feats.filter(feat => feat.id !== featId).reduce((total, feat) => total + featTextLength(feat), 0);

  // 自訂專長改動之後：重列專長選單、自訂背景說明，立刻存檔；存不了就換回原本的內容。
  function refreshSheet() {
    globalScope.refreshFeatMenusForContentChange?.();
    if (document.getElementById("background")?.value === "custom") globalScope.updateBackgroundFeature?.();
  }

  function commit(nextState) {
    const previous = copyState(state);
    if (!normalize(nextState)) return false;
    apply(nextState);
    refreshSheet();
    if (globalScope.saveAllFields?.() === false) {
      apply(previous);
      refreshSheet();
      return false;
    }
    return true;
  }

  // 字數提示：「已輸入／上限」。
  function counter(input, limit) {
    const output = element("span", "user-content-counter");
    output.setAttribute("aria-hidden", "true");
    const update = () => {
      const max = Number.isFinite(limit()) ? limit() : input.maxLength;
      output.textContent = `${input.value.length}／${max}`;
      output.classList.toggle("user-content-counter--full", input.value.length >= max);
    };
    input.addEventListener("input", update);
    update();
    return { output, update };
  }

  function textInput(id, value, limit, { multiline = false } = {}) {
    const input = document.createElement(multiline ? "textarea" : "input");
    input.id = id;
    input.dataset.stateTransient = "true";
    if (multiline) input.rows = 4;
    else {
      input.type = "text";
      input.autocomplete = "off";
    }
    input.maxLength = limit;
    input.value = value || "";
    input.setAttribute("aria-describedby", "user-feat-error");
    return input;
  }

  function labeled(labelText, input, counterOutput = null, className = "user-content-field") {
    const wrap = element("div", className);
    const head = element("div", "user-content-field__head");
    const label = element("label", "", labelText);
    label.htmlFor = input.id;
    head.appendChild(label);
    if (counterOutput) head.appendChild(counterOutput);
    wrap.append(head, input);
    return wrap;
  }

  function selectInput(id, options, value) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    options.forEach(([optionValue, text]) => select.appendChild(new Option(text, optionValue)));
    select.value = value;
    return select;
  }

  async function confirmDelete(feat, trigger) {
    if (usedByCustomBackground(feat.id)) {
      await globalScope.AppDialog.showMessage({
        title: "無法刪除自訂專長", trigger, confirmLabel: "知道了",
        message: `自訂背景的起源專長選了「${feat.name}」。請先在自訂背景改選其他起源專長，再刪除這個專長。`
      });
      return false;
    }
    const locations = selectionLocations(feat.id);
    const message = locations.length
      ? `「${feat.name}」目前用在：${locations.join("、")}。刪除後這些位置會改回未選擇。刪除後無法復原。`
      : `刪除「${feat.name}」？刪除後無法復原。`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: "刪除自訂專長", message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除專長", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 編輯（featId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openFeatEditor(featId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true) return false;
    const existing = featId ? state.feats.find(feat => feat.id === featId) || null : null;
    if (featId && !existing) return false;
    if (!existing && state.feats.length >= LIMITS.feats) return false;
    const inUse = existing ? selectionLocations(existing.id).length > 0 || usedByCustomBackground(existing.id) : false;
    const draft = existing ? copyState(existing) : {
      name: "", type: "general", effects: [{ name: "", text: "" }], actions: []
    };
    const otherText = totalTextExcept(existing?.id);
    const fields = {};
    let fieldSequence = 0;
    let effectRows = [];
    let actionRows = [];
    let error = null;
    let content = null;
    let result = false;

    const featTextUsed = () => effectRows.reduce((total, row) => total + row.text.value.length, 0);
    const featBudget = () => Math.min(LIMITS.featText, LIMITS.totalText - otherText);
    let totals = null;

    function syncLimits() {
      const used = featTextUsed();
      effectRows.forEach(row => {
        // 直接限制：每項 1000 字，且整個專長與整張角色的合計不超過上限（已打的字不截掉）。
        const room = featBudget() - (used - row.text.value.length);
        row.text.maxLength = Math.max(row.text.value.length, Math.min(LIMITS.effectText, room));
        row.textCounter.update();
      });
      if (totals) {
        totals.textContent = `效果說明合計 ${used}／${LIMITS.featText} 字；這張角色的自訂文字合計 ${otherText + used}／${LIMITS.totalText} 字。`;
      }
      effectRows.forEach((row, index) => {
        row.remove.disabled = effectRows.length <= 1;
        row.legend.textContent = `效果 ${index + 1}`;
      });
      addEffect.disabled = effectRows.length >= LIMITS.effects;
      effectLimitNote.hidden = !addEffect.disabled;
      actionRows.forEach((row, index) => { row.legend.textContent = `跑團按鈕 ${index + 1}`; });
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
      const row = { fieldset, legend, name, text, remove: null, textCounter: null };
      row.textCounter = counter(text, () => text.maxLength);
      text.addEventListener("input", syncLimits);
      const remove = element("button", "user-content-item__remove", "刪除這項效果");
      remove.type = "button";
      remove.addEventListener("click", () => {
        effectRows = effectRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        (effectRows[0]?.name || addEffect).focus();
      });
      row.remove = remove;
      fieldset.append(legend, labeled("名稱", name, nameCounter.output), labeled("說明", text, row.textCounter.output), remove);
      effectList.appendChild(fieldset);
      effectRows.push(row);
      syncLimits();
      if (focus) name.focus();
    }

    function addActionRow(action = null, focus = false) {
      const index = ++fieldSequence;
      const minLevel = globalScope.getFeatTypeMinLevel?.(fields.type.value) || 1;
      const value = action || { mode: "action", label: effectRows[0]?.name.value.trim() || "", level: minLevel };
      const fieldset = element("fieldset", "user-content-item user-content-item--action");
      const legend = element("legend", "user-content-item__legend");
      const mode = selectInput(`user-feat-action-mode-${index}`, Object.entries(ACTION_MODES), value.mode);
      const label = textInput(`user-feat-action-label-${index}`, value.label, LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      const level = document.createElement("input");
      level.type = "number";
      level.id = `user-feat-action-level-${index}`;
      level.dataset.stateTransient = "true";
      level.min = "1";
      level.max = String(MAX_LEVEL);
      level.step = "1";
      level.inputMode = "numeric";
      level.value = String(value.level);
      const row = { fieldset, legend, mode, label, level };
      const remove = element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      remove.addEventListener("click", () => {
        actionRows = actionRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        addAction.focus();
      });
      const grid = element("div", "user-content-action-grid");
      grid.append(labeled("分頁", mode), labeled("按鈕名稱", label, labelCounter.output), labeled("幾級起出現", level));
      fieldset.append(legend, grid, remove);
      actionList.appendChild(fieldset);
      actionRows.push(row);
      syncLimits();
      if (focus) mode.focus();
    }

    function syncPrerequisite() {
      const allowed = ["general", "epic"].includes(fields.type.value);
      prerequisiteBox.hidden = !allowed;
      prerequisiteNote.hidden = allowed;
      const kind = prerequisiteBox.querySelector("input[type=radio]:checked")?.value || "none";
      abilityChecks.forEach(check => { check.disabled = kind !== "abilities"; });
    }

    content = element("div", "user-content-form");
    const intro = element("p", "user-content-intro",
      "自訂專長只存在這張角色裡，跟著存檔、JSON 與分享連結走。網站不會替自訂專長自動計算數值，也不會自動加屬性；「屬性提升」之類的效果請自己改角色卡。");
    content.appendChild(intro);

    fields.name = textInput("user-feat-name", draft.name, LIMITS.name);
    const nameCounter = counter(fields.name, () => LIMITS.name);
    content.appendChild(labeled("專長名稱", fields.name, nameCounter.output));

    fields.type = selectInput("user-feat-type", featTypes().map(type => [type, featTypeShort(type)]), draft.type);
    fields.type.setAttribute("aria-describedby", "user-feat-type-note");
    const typeField = labeled("類別", fields.type);
    const typeNote = element("p", "user-content-note",
      "類別決定它出現在哪些專長選單：起源專長出現在背景、種族與自訂背景；通用專長 4 級起、傳奇恩惠 19 級起才列出。");
    typeNote.id = "user-feat-type-note";
    if (inUse) {
      // 換類別會讓已選的位置對不上（選單只列同類別），使用中的專長先鎖住。
      fields.type.disabled = true;
      typeNote.textContent = "這個專長正在使用中，不能改類別；要改類別，請先在專長選單換成其他專長。";
    }
    typeField.appendChild(typeNote);
    content.appendChild(typeField);

    const prerequisiteBox = element("fieldset", "user-content-prerequisite");
    prerequisiteBox.appendChild(element("legend", "", "先決條件"));
    const currentKind = draft.prerequisite?.abilities ? "abilities" : draft.prerequisite?.heavyArmor ? "heavyArmor"
      : draft.prerequisite?.spellcasting ? "spellcasting" : "none";
    const radio = (kind, text) => {
      const label = element("label", "user-content-choice");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "user-feat-prerequisite";
      input.id = `user-feat-prerequisite-${kind}`;
      input.value = kind;
      input.dataset.stateTransient = "true";
      input.checked = kind === currentKind;
      input.addEventListener("change", syncPrerequisite);
      label.append(input, document.createTextNode(text));
      return label;
    };
    prerequisiteBox.append(radio("none", "無"), radio("abilities", "屬性 13 以上（任一項符合即可）："));
    const abilityGroup = element("div", "user-content-abilities");
    const abilityChecks = ABILITIES.map(([id, labelText]) => {
      const label = element("label", "user-content-choice");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = `user-feat-ability-${id}`;
      input.value = id;
      input.dataset.stateTransient = "true";
      input.checked = Boolean(draft.prerequisite?.abilities?.includes(id));
      label.append(input, document.createTextNode(labelText));
      abilityGroup.appendChild(label);
      return input;
    });
    prerequisiteBox.append(abilityGroup, radio("heavyArmor", "具重甲訓練"), radio("spellcasting", "具施法能力"));
    const prerequisiteNote = element("p", "user-content-note", "只有通用專長與傳奇恩惠能設定先決條件。");
    content.append(prerequisiteBox, prerequisiteNote);

    const repeatableLabel = element("label", "user-content-choice");
    fields.repeatable = document.createElement("input");
    fields.repeatable.type = "checkbox";
    fields.repeatable.id = "user-feat-repeatable";
    fields.repeatable.dataset.stateTransient = "true";
    fields.repeatable.checked = draft.repeatable === true;
    repeatableLabel.append(fields.repeatable, document.createTextNode("可以重複取得"));
    content.appendChild(repeatableLabel);

    const effectSection = element("section", "user-content-section");
    effectSection.appendChild(element("h3", "user-content-section__title", "效果"));
    effectSection.appendChild(element("p", "user-content-note", "說明：空一行分段；行首打「- 」是清單；**文字** 是粗體。"));
    const effectList = element("div", "user-content-list");
    const addEffect = element("button", "user-content-add", "＋新增效果");
    addEffect.type = "button";
    addEffect.addEventListener("click", () => addEffectRow(undefined, true));
    const effectLimitNote = element("span", "user-content-note", `最多 ${LIMITS.effects} 項效果`);
    const effectTools = element("div", "user-content-tools");
    effectTools.append(addEffect, effectLimitNote);
    totals = element("p", "user-content-totals");
    effectSection.append(effectList, effectTools, totals);
    content.appendChild(effectSection);

    const actionSection = element("section", "user-content-section");
    actionSection.appendChild(element("h3", "user-content-section__title", "跑團按鈕（選填）"));
    actionSection.appendChild(element("p", "user-content-note", "按鈕出現在跑團模式對應的分頁。說明用同名效果的內容；沒有同名效果時顯示全部效果。"));
    const actionList = element("div", "user-content-list");
    const addAction = element("button", "user-content-add", "＋新增跑團按鈕");
    addAction.type = "button";
    addAction.addEventListener("click", () => addActionRow(null, true));
    const actionLimitNote = element("span", "user-content-note", `最多 ${LIMITS.actions} 個按鈕`);
    const actionTools = element("div", "user-content-tools");
    actionTools.append(addAction, actionLimitNote);
    actionSection.append(actionList, actionTools);
    content.appendChild(actionSection);

    error = element("p", "app-dialog__number-error user-content-error");
    error.id = "user-feat-error";
    error.setAttribute("role", "alert");
    content.appendChild(error);

    let dialogControls = null;
    if (existing) {
      const remove = element("button", "user-content-delete", "刪除這個專長");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (await confirmDelete(existing, remove)) dialogControls?.close("delete");
      });
      content.appendChild(remove);
    }

    draft.effects.forEach(effect => addEffectRow(effect));
    (draft.actions || []).forEach(action => addActionRow(action));
    fields.type.addEventListener("change", syncPrerequisite);
    syncPrerequisite();
    syncLimits();

    function fail(message, input) {
      content.querySelectorAll("[aria-invalid]").forEach(node => node.removeAttribute("aria-invalid"));
      error.textContent = message;
      if (input) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
      }
      return false;
    }

    function readDraft() {
      content.querySelectorAll("[aria-invalid]").forEach(node => node.removeAttribute("aria-invalid"));
      error.textContent = "";
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name || name.length > LIMITS.name || CONTROL_CHARS.test(name)) return fail(`請填寫 1～${LIMITS.name} 字的專長名稱。`, fields.name);
      if (state.feats.some(feat => feat.id !== existing?.id && feat.name === name)) return fail("名稱不能和其他自訂專長重複。", fields.name);
      if (globalScope.getFeatRules?.(name)) return fail("名稱不能和網站內建的專長相同。", fields.name);
      const type = fields.type.value;
      const feat = { id: existing?.id || createFeatId(), name, type };
      if (["general", "epic"].includes(type)) {
        const kind = prerequisiteBox.querySelector("input[type=radio]:checked")?.value || "none";
        if (kind === "abilities") {
          const abilities = abilityChecks.filter(check => check.checked).map(check => check.value);
          if (!abilities.length) return fail("請至少勾選一項屬性，或改選其他先決條件。", abilityChecks[0]);
          feat.prerequisite = { abilities };
        } else if (kind === "heavyArmor") feat.prerequisite = { heavyArmor: true };
        else if (kind === "spellcasting") feat.prerequisite = { spellcasting: true };
      }
      if (fields.repeatable.checked) feat.repeatable = true;
      const effectNames = new Set();
      feat.effects = [];
      for (const [index, row] of effectRows.entries()) {
        const effectName = stripControls(row.name.value).trim();
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!effectName) return fail(`第 ${index + 1} 項效果的名稱不能空白。`, row.name);
        if (effectName.length > LIMITS.name) return fail(`第 ${index + 1} 項效果的名稱最多 ${LIMITS.name} 字。`, row.name);
        if (effectNames.has(effectName)) return fail(`第 ${index + 1} 項效果的名稱和前面的效果重複。`, row.name);
        if (!text) return fail(`第 ${index + 1} 項效果的說明不能空白。`, row.text);
        if (text.length > LIMITS.effectText) return fail(`第 ${index + 1} 項效果的說明最多 ${LIMITS.effectText} 字。`, row.text);
        effectNames.add(effectName);
        feat.effects.push({ name: effectName, text });
      }
      const used = featTextLength(feat);
      if (used > LIMITS.featText) return fail(`效果說明合計最多 ${LIMITS.featText} 字（目前 ${used} 字）。`, effectRows[0]?.text);
      if (otherText + used > LIMITS.totalText) {
        return fail(`這張角色的自訂文字合計最多 ${LIMITS.totalText} 字（目前 ${otherText + used} 字）。`, effectRows[0]?.text);
      }
      const actions = [];
      for (const [index, row] of actionRows.entries()) {
        const label = stripControls(row.label.value).trim();
        const level = Number(row.level.value);
        if (!label) return fail(`第 ${index + 1} 個跑團按鈕的名稱不能空白。`, row.label);
        if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return fail(`第 ${index + 1} 個跑團按鈕的出現等級要是 1～${MAX_LEVEL}。`, row.level);
        actions.push({ mode: row.mode.value, label, level });
      }
      if (actions.length) feat.actions = actions;
      return normalizeFeat(feat) ? feat : fail("專長資料不正確，請檢查各欄位。", fields.name);
    }

    const outcome = await globalScope.AppDialog.showContent({
      title: existing ? "編輯自訂專長" : "新增自訂專長",
      variant: "user-feat-editor", trigger, allowNested: true,
      renderContent(body, dialog) {
        dialogControls = dialog;
        body.appendChild(content);
      },
      initialFocus: "content", dismissOnBackdrop: false,
      cancelLabel: "取消", confirmLabel: "儲存專長",
      resolveConfirm() {
        const feat = readDraft();
        if (!feat) return false;
        const feats = existing ? state.feats.map(item => item.id === existing.id ? feat : item) : [...state.feats, feat];
        if (!commit({ version: VERSION, feats })) return fail("無法儲存，原設定已保留，請重試。");
        return true;
      }
    });
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      globalScope.clearFeatSelection?.(existing.id);
      if (commit({ version: VERSION, feats: state.feats.filter(feat => feat.id !== existing.id) })) {
        globalScope.AppDialog.notify(`已刪除自訂專長「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        globalScope.AppDialog.notify("無法儲存，原設定已保留，請重試。", { tone: "warning" });
      }
    }
    return result;
  }

  // 自訂專長清單：名稱、類別、使用中的位置與「編輯」；回傳 { edit: 專長 ID }、"new" 或 false（關閉）。
  function showManager(trigger) {
    return globalScope.AppDialog.showContent({
      title: "自訂專長", variant: "user-feats", trigger, initialFocus: "content",
      message: "自己寫的專長會出現在對應類別的專長選單最後，標「自訂」。自訂專長只存在這張角色裡。",
      showActions: false,
      renderContent(body, dialog) {
        const list = element("ul", "user-content-manager");
        if (!state.feats.length) list.appendChild(element("li", "user-content-manager__empty", "還沒有自訂專長。"));
        state.feats.forEach(feat => {
          const item = element("li", "user-content-manager__item");
          const info = element("div", "user-content-manager__info");
          const locations = selectionLocations(feat.id);
          if (usedByCustomBackground(feat.id)) locations.unshift("自訂背景");
          info.append(
            element("strong", "user-content-manager__name", feat.name),
            element("span", "user-content-manager__type", featTypeShort(feat.type)),
            element("span", "user-content-manager__usage", locations.length ? `使用中：${locations.join("、")}` : "未使用")
          );
          const edit = element("button", "user-content-manager__edit", "編輯");
          edit.type = "button";
          edit.setAttribute("aria-label", `編輯${feat.name}`);
          edit.addEventListener("click", () => dialog.close({ edit: feat.id }));
          item.append(info, edit);
          list.appendChild(item);
        });
        const tools = element("div", "user-content-manager__tools");
        const add = element("button", "user-content-add", "＋新增自訂專長");
        add.type = "button";
        add.disabled = state.feats.length >= LIMITS.feats;
        add.addEventListener("click", () => dialog.close("new"));
        tools.appendChild(add);
        if (add.disabled) tools.appendChild(element("span", "user-content-note", `最多 ${LIMITS.feats} 個自訂專長`));
        const close = element("button", "app-dialog__button app-dialog__button--secondary user-content-manager__close", "關閉");
        close.type = "button";
        close.addEventListener("click", () => dialog.close(false));
        tools.appendChild(close);
        body.append(list, tools);
      }
    });
  }

  /** 數值頁「管理自訂專長」：清單 → 編輯 → 回到清單，直到玩家關閉清單。分享模式沒有這個入口。 */
  async function openFeatManager(trigger = document.getElementById("user-feat-manage")) {
    if (managing || globalScope.SHARE_MODE === true) return;
    managing = true;
    try {
      for (;;) {
        const choice = await showManager(trigger);
        if (choice === "new") await openFeatEditor(null, trigger);
        else if (choice?.edit) await openFeatEditor(choice.edit, trigger);
        else break;
      }
    } finally {
      managing = false;
    }
  }

  globalScope.UserContent = Object.freeze({
    VERSION,
    LIMITS,
    normalize,
    apply,
    getState,
    getShareState,
    getFeats: () => copyState(state.feats),
    openFeatManager,
    openFeatEditor
  });
})(window);
