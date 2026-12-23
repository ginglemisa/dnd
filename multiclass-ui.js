/**
 * 兼職（C2、C3）的畫面：漢堡選單「設定」區的「開放兼職」開關（#multiclass-toggle）、角色能力視窗「兼職：〇〇」打開的兼職視窗，
 * 與數值頁職業卡片的兼職區塊（每個兼職一組「兼職 ›｜等級 ›」＋子職列、「兼職」標題下的「新增職業」與總等級、收合）。
 * defer 載入，API 只在事件或呼叫時使用。
 *
 * - 資料一律經 character-rules.js 的寫入 API（setCharacterMulticlassState() 等）；這裡的下拉只是 __multiclass 的鏡像，
 *   全部標 data-state-transient，不會被全頁掃描收成頂層欄位。起始職業照舊是 #class／#level／#subclass。
 * - C1 會整份拒絕的三種情況（同一個職業兩次、所有職業等級加起來超過 20）在畫面先擋：下拉裡停用那個選項（決定 A4）。
 * - 畫面上的總等級、20 級上限與「已達 20 級」都用同一套加總（起始職業空白算 1、待選與找不到的職業也算，同存檔預檢；
 *   M1）。規則計算（熟練加值等）照舊經 getCharacterTotalLevel()，只算認得的職業。
 * - 屬性 13 的先決條件只提醒（決定 6）：getPrerequisiteIssues() 交給 class-features-ui.js 的提醒清單，不進匯出前檢查。
 */
(function (globalScope) {
  "use strict";

  const MAX_TOTAL_LEVEL = 20;
  const ABILITY_LABELS = Object.freeze({ str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" });
  const MISSING_CLASS_LABEL = "找不到的職業";
  const MISSING_SUBCLASS_LABEL = "找不到的自創子職";
  const MISSING_CLASS_NOTE = "這個裝置找不到這個職業的資料。選擇會保留，但在有資料之前，角色卡不會計算這個職業。";
  const DRUID_LAND_FEATURE = "druid-circle-of-the-land-spells";
  const DRUID_LAND_KEY = "druid-land";

  const byId = id => document.getElementById(id);
  const inShareMode = () => globalScope.SHARE_MODE === true;
  const getRules = classId => (classId && globalScope.getClassRules?.(classId)) || null;
  const className = classId => getRules(classId)?.name || "";
  const clampLevel = raw => Math.min(MAX_TOTAL_LEVEL, Math.max(1, Number.parseInt(raw, 10) || 1));
  const joinWith = (items, last) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join("、")}${last}${items[items.length - 1]}`;

  function getState() {
    return globalScope.getCharacterMulticlassState?.() || null;
  }

  function isEnabled() {
    return globalScope.isCharacterMulticlassEnabled?.() === true;
  }

  function getEntries() {
    return getState()?.classes || [];
  }

  // 起始職業的值與等級（等級欄空白當 1 級，同存檔預檢）。
  function getStartingClass() {
    return byId("class")?.value || "";
  }

  function getStartingLevel() {
    return clampLevel(byId("level")?.value);
  }

  // 兩個下拉共用職業及顯示順序；缺少的作品只留在目前選著的欄位。
  function getClassChoices() {
    return Array.from(byId("class")?.options || []).filter(option => option.value && getRules(option.value)).map(option => ({
      value: option.value, label: option.text, user: option.parentElement?.dataset.userContentGroup === "class"
    }));
  }

  /** 畫面用的總等級（M1）：起始職業空白算 1、待選與找不到的職業也算；沒選起始職業時 null。 */
  function getDisplayTotal(entries = getEntries()) {
    if (!getStartingClass()) return null;
    return getStartingLevel() + entries.reduce((sum, entry) => sum + clampLevel(entry.level), 0);
  }

  // 某一組（index；-1 是起始職業）能用的最高等級：20 －其他職業等級加總（同 inspectCharacterMulticlass 的算法）。
  function getLevelRoom(index, entries = getEntries()) {
    const others = entries.reduce((sum, entry, i) => i === index ? sum : sum + clampLevel(entry.level), 0)
      + (index === -1 ? 0 : getStartingLevel());
    return Math.max(1, MAX_TOTAL_LEVEL - others);
  }

  function describeEntry(entry) {
    const name = className(entry.classId);
    if (!entry.classId) return { kind: "pending", name: "" };
    return name ? { kind: "known", name } : { kind: "missing", name: "" };
  }

  // ── 寫入：每個操作都先算出新的 __multiclass，經 setCharacterMulticlassState() 寫入後重算 ──

  // 和改 #level 同一串重算（不觸發 #class／#level 的 change，不跑職業選項記憶的轉換）。
  function applyMulticlassChange() {
    const call = (name, ...args) => { if (typeof globalScope[name] === "function") globalScope[name](...args); };
    const run = () => {
      // preserveCurrent：關閉兼職時剛寫回 #lifedicen 的剩餘要留著；開著時 #lifedicen 由用量重算（C4）。
      call("syncHitDiceCountToLevel", { preserveCurrent: true });
      call("syncProficiencyUseChecks");
      call("updateAutomaticInitiative");
      call("refreshWeaponSelections");
      call("updateHPDisplay");
      call("updateClassFeature");
      call("updateClassFeatureOptionVisibility");
      call("syncDerivedFeatRows");
      call("updateACDisplay");
      call("updateSpeedDisplay");
      call("updateEldritchInvocationSectionVisibility");
      call("populateHandAttacks");
      call("syncOriginAndSubclassDerivedSpellRows");
      call("updateSpellsByClassLevel");
      call("updateExtraLanguageFields");
      call("syncClassToolRows");
      call("refreshDerivedChecks");
    };
    if (typeof globalScope.withCharacterUpdateBatch === "function") globalScope.withCharacterUpdateBatch(run);
    else run();
    call("updateClassFeatureChoiceReminder");
    call("scheduleRollModeMarks");
    // 兼職控制項是鏡像，不會觸發跑團的角色欄位監聽；存檔前結束已失去資格的狀態。
    globalScope.TabletopMode?.refresh?.();
    call("scheduleSaveAllFields");
  }

  // beforeApply：寫入成功後、重算之前（開關兼職時轉換生命骰的用量）。
  function commit(next, beforeApply) {
    if (!globalScope.setCharacterMulticlassState?.(next)) {
      render();
      return false;
    }
    beforeApply?.();
    applyMulticlassChange();
    render();
    return true;
  }

  function withEntries(mutate) {
    const state = getState();
    if (!state) return null;
    const classes = state.classes.map(entry => JSON.parse(JSON.stringify(entry)));
    mutate(classes);
    return { enabled: true, classes };
  }

  // ── 讀屏通知 ──
  function announce(text) {
    const status = byId("multiclass-status");
    if (!status) return;
    // 同一句連續出現時也要念：先清空，稍後再寫。
    status.textContent = "";
    globalScope.setTimeout(() => { status.textContent = text; }, 50);
  }

  // ── 開關（漢堡選單「設定」區的「開放兼職」，C3 定案：取代 C2 特性頁標題列的「兼職」文字按鈕） ──
  // 跟著角色（__multiclass.enabled，A10）；打開、關閉都不確認，只跳一句提示；還有兼職時不能關（開關彈回，跳「無法關閉兼職」，A9）。
  // 沒選起始職業照樣可以開（B2）；分享頁停用、顯示角色的狀態。

  function syncMenuSwitch() {
    const toggle = byId("multiclass-toggle");
    if (!toggle) return;
    toggle.checked = isEnabled();
    toggle.disabled = inShareMode();
  }

  async function handleMenuSwitch(event) {
    const toggle = event.target;
    if (inShareMode()) {
      syncMenuSwitch();
      return;
    }
    const dialog = globalScope.AppDialog;
    if (toggle.checked) {
      // 生命骰（C4）：原本 #lifedicen 用掉的顆數轉成起始職業用掉的顆數，剩餘數字不跳。
      const before = isEnabled() ? null : globalScope.getCharacterHitDice?.()[0] || null;
      if (!isEnabled() && commit({ enabled: true, classes: [] }, () => {
        if (before?.used) globalScope.setCharacterHitDiceUsed?.(before.classId, before.used);
      })) dialog?.notify("已開放兼職。可以在數值頁的職業區塊新增職業。");
      syncMenuSwitch();
      return;
    }
    const entries = getEntries();
    if (entries.length) {
      toggle.checked = true;
      await dialog?.showMessage({ title: "無法關閉兼職", message: getCannotCloseMessage(entries), confirmLabel: "確定", trigger: toggle });
      return;
    }
    // 生命骰（C4）：起始職業剩下的顆數寫回 #lifedicen（用量照 C1 清掉）。
    const before = isEnabled() ? globalScope.getCharacterHitDice?.()[0] || null : null;
    if (isEnabled() && commit(null, () => {
      const select = byId("lifedicen");
      if (before && select) select.value = String(before.remaining);
    })) dialog?.notify("已關閉兼職。");
    syncMenuSwitch();
  }

  function getCannotCloseMessage(entries) {
    const pending = entries.filter(entry => !entry.classId).length;
    const named = entries.filter(entry => entry.classId).map(entry => {
      const name = className(entry.classId);
      return `${name || MISSING_CLASS_LABEL} ${clampLevel(entry.level)} 級`;
    });
    if (!named.length) {
      return pending === 1
        ? "這個角色還有一個職業待選的兼職。請先在數值頁的職業區塊移除它，再關閉兼職。"
        : `這個角色還有 ${pending} 個職業待選的兼職。請先在數值頁的職業區塊移除它們，再關閉兼職。`;
    }
    const list = [...named, ...(pending ? [`${pending} 個職業待選的兼職`] : [])];
    return `這個角色還有其他職業：${list.join("、")}。請先在數值頁的職業區塊移除這些兼職，再關閉兼職。`;
  }

  // ── 數值頁的職業區塊 ──

  function setOptionLabel(option, label) {
    // 只改 label 屬性：選單顯示後綴，option.text（其他程式讀的職業名稱）不變。
    if (label) option.label = label;
    else option.removeAttribute("label");
  }

  // 起始職業下拉：已是兼職的職業停用並加「（已選為兼職）」；等級下拉超過上限的數字停用。
  function syncStartingControls(entries) {
    const enabled = isEnabled();
    const used = new Set(entries.map(entry => entry.classId).filter(Boolean));
    const classSelect = byId("class");
    Array.from(classSelect?.options || []).forEach(option => {
      const blocked = enabled && option.value && used.has(option.value) && option.value !== classSelect.value;
      option.disabled = Boolean(blocked || (option.value && !getRules(option.value) && globalScope.UserContent?.isUserClassId?.(option.value)));
      setOptionLabel(option, blocked ? `${option.text}（已選為兼職）` : "");
    });
    const levelSelect = byId("level");
    const room = enabled ? getLevelRoom(-1, entries) : MAX_TOTAL_LEVEL;
    Array.from(levelSelect?.options || []).forEach(option => {
      const value = Number.parseInt(option.value, 10);
      option.disabled = Number.isInteger(value) && value > room && option.value !== levelSelect.value;
    });
    // 標籤：開了兼職是「起始職業 ›」，沒開照舊「職業 ›」（A2②）。
    const label = document.querySelector(".basic-pair-field--class [data-class-field-label]");
    if (label) label.textContent = enabled ? "起始職業" : "職業";
    const startName = className(getStartingClass());
    const subclass = byId("subclass");
    if (enabled) {
      classSelect?.setAttribute("aria-label", "起始職業");
      levelSelect?.setAttribute("aria-label", startName ? `${startName}的等級` : "起始職業的等級");
      subclass?.setAttribute("aria-label", startName ? `${startName}的子職` : "子職");
    } else {
      classSelect?.removeAttribute("aria-label");
      levelSelect?.removeAttribute("aria-label");
      subclass?.setAttribute("aria-label", "子職");
    }
  }

  function createSelect(id, ariaLabel) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    select.dataset.shareIdentity = "true";
    select.setAttribute("aria-label", ariaLabel);
    return select;
  }

  function buildClassSelect(entry, index, entries) {
    const select = createSelect(`multiclass-class-${index}`, `第 ${index + 1} 個兼職的職業`);
    const starting = getStartingClass();
    const usedElsewhere = new Set(entries.filter((_, i) => i !== index).map(item => item.classId).filter(Boolean));
    select.appendChild(new Option("待選", ""));
    const choices = getClassChoices();
    const options = choices.map(choice => {
      const suffix = choice.value === starting ? "（起始職業）" : usedElsewhere.has(choice.value) ? "（已選為兼職）" : "";
      return { ...choice, disabled: Boolean(suffix && choice.value !== entry.classId), blockedLabel: `${choice.label}${suffix}` };
    });
    if (entry.classId && !choices.some(choice => choice.value === entry.classId)) {
      const user = globalScope.UserContent?.isUserClassId?.(entry.classId) === true;
      options.push({ value: entry.classId, label: user ? "找不到的自創職業" : MISSING_CLASS_LABEL, disabled: true, user });
    }
    globalScope.appendUserGroupedOptions(select, options, "class");
    const blockedLabels = new Map(options.filter(option => option.blockedLabel && option.disabled).map(option => [option.value, option.blockedLabel]));
    Array.from(select.options).forEach(option => setOptionLabel(option, blockedLabels.get(option.value)));
    select.value = entry.classId || "";
    select.addEventListener("change", () => changeEntryClass(index, select));
    return select;
  }

  function buildLevelSelect(entry, index, entries) {
    const info = describeEntry(entry);
    const select = createSelect(`multiclass-level-${index}`, info.kind === "known" ? `兼職${info.name}的等級` : `第 ${index + 1} 個兼職的等級`);
    const room = getLevelRoom(index, entries);
    const current = clampLevel(entry.level);
    for (let level = 1; level <= MAX_TOTAL_LEVEL; level += 1) {
      const option = new Option(String(level), String(level));
      option.disabled = level > room && level !== current;
      select.appendChild(option);
    }
    select.value = String(current);
    select.addEventListener("change", () => changeEntryLevel(index, select.value));
    return select;
  }

  // 子職列：照現在，到那個職業的子職等級才出現（A3②）；選項同起始職業的子職選單（預設在前，自創子職收進最後一組）。
  function buildSubclassSelect(entry, index, rules) {
    const name = rules.name;
    const select = createSelect(`multiclass-subclass-${index}`, `兼職${name}的子職`);
    const subclasses = rules.subclasses || [];
    const ids = subclasses.map(item => item.id);
    const saved = entry.subclassId || "";
    const missingSource = globalScope.isMissingSubclassSource?.(entry.classId, saved);
    const missing = saved && (missingSource || globalScope.UserContent?.isUserSubclassId?.(saved)) && !ids.includes(saved) ? saved : "";
    const missingLabel = missingSource ? "缺少內容包的子職" : MISSING_SUBCLASS_LABEL;
    const placeholder = rules.source === "user" && subclasses.length ? [{ value: "", label: "選擇子職" }] : [];
    const wanted = [...placeholder, ...subclasses.map(item => item.source === "user"
      ? { value: item.id, label: globalScope.formatUserContentName?.(item.name) || item.name, user: true }
      : { value: item.id, label: item.name }), ...(missing ? [{ value: missing, label: missingLabel, disabled: true }] : [])];
    if (typeof globalScope.appendUserGroupedOptions === "function") globalScope.appendUserGroupedOptions(select, wanted, "subclass");
    else wanted.forEach(item => select.appendChild(Object.assign(new Option(item.label, item.value), { disabled: Boolean(item.disabled) })));
    select.value = missing || (ids.includes(saved) ? saved : rules.defaultSubclass || "");
    select.disabled = wanted.length <= 1;
    select.addEventListener("change", () => changeEntrySubclass(index, select.value));
    return select;
  }

  // 兼職德魯伊的大地結社地貌（C 組 C1）：存在那一筆的 options.values["druid-land"]；選項照起始職業的 #druid-land。
  function buildDruidLandSelect(entry, index) {
    const select = createSelect(`multiclass-druid-land-${index}`, "兼職德魯伊的大地結社地貌");
    const source = byId(DRUID_LAND_KEY);
    // 長休時仍經本下拉的 change 寫回該筆兼職。分享頁的兼職設定維持唯讀。
    if (!inShareMode() && source?.dataset.restChange) {
      select.dataset.restChange = source.dataset.restChange;
      select.dataset.restControl = source.id;
    }
    Array.from(source?.options || []).forEach(option => select.appendChild(new Option(option.text, option.value)));
    const saved = entry.options?.values?.[DRUID_LAND_KEY];
    select.value = typeof saved === "string" ? saved : "";
    select.addEventListener("change", () => changeEntryDruidLand(index, select.value));
    return select;
  }

  // 子職列的一格：子職本身標 class-feature-option--subclass（收合時收起來）；子職附帶的選項（地貌這類）收合時照樣顯示，
  // 上面的小標題寫在 data-collapsed-label（C11）。
  function optionWrap(control, { subclass = false, collapsedLabel = "" } = {}) {
    const wrap = document.createElement("div");
    wrap.className = `class-feature-option${subclass ? " class-feature-option--subclass" : ""}`;
    if (collapsedLabel) wrap.dataset.collapsedLabel = collapsedLabel;
    wrap.appendChild(control);
    return wrap;
  }

  // 自創能力的捷徑只鏡像角色選擇。休息由 UserContent 提供選項，這些下拉不再標 data-rest-change。
  const MODE_TIMING = Object.freeze({
    rest: "短休或長休後可換", longRest: "長休後可換", levelUp: "升級時可換", anytime: "隨時可換", never: "選定後固定"
  });

  function createSheetMode({ kind, id, classId, label }) {
    const race = kind === "race";
    const row = createNode("div", race ? "sheet-mode sheet-mode--race" : "sheet-mode class-feature-option");
    row.dataset.sheetMode = id;
    const head = createNode("div", "sheet-mode__head");
    const title = createNode("button", "mini-stat-label mini-stat-label--features");
    title.type = "button";
    title.id = `sheet-mode-title-${id}`;
    title.setAttribute("aria-haspopup", "dialog");
    title.setAttribute("aria-controls", "character-features-modal");
    title.addEventListener("click", () => {
      globalScope.markFieldDetailsIntroSeen?.();
      globalScope.openCharacterFeatures?.(race ? "race" : "class", title, { classId, userFeatureId: id });
    });
    const timing = createNode("span", "sheet-mode__timing");
    timing.id = `sheet-mode-timing-${id}`;
    head.append(title, timing, createNode("span", "sheet-mode__summary"));
    const select = createSelect(`sheet-mode-${id}`, label);
    select.setAttribute("aria-describedby", timing.id);
    select.addEventListener("change", () => {
      if (inShareMode() || !globalScope.UserContent?.setSheetModeChoice?.(id, select.value)) renderSheetModes();
    });
    if (inShareMode()) {
      select.disabled = true;
      select.dataset.shareLocked = "true";
    }
    row.append(head, select);
    return row;
  }

  function updateSheetMode(row, mode, label) {
    row.classList.toggle("sheet-mode--fold", mode.changeOn === "never" || mode.changeOn === "levelUp");
    const title = row.querySelector("button");
    title.textContent = label;
    title.setAttribute("aria-label", `查看${label}`);
    const arrow = createNode("span", "field-details-arrow", "›");
    arrow.setAttribute("aria-hidden", "true");
    title.appendChild(arrow);
    row.querySelector(".sheet-mode__timing").textContent = MODE_TIMING[mode.changeOn];
    const select = row.querySelector("select");
    select.setAttribute("aria-label", label);
    const placeholder = new Option(mode.missing ? "原選項已移除，請重新選擇" : "請選擇", "");
    placeholder.disabled = mode.missing;
    select.replaceChildren(placeholder, ...mode.items.map(item => new Option(item.name, item.id)));
    select.value = mode.missing ? "" : mode.value;
    row.querySelector(".sheet-mode__summary").textContent = select.value ? select.selectedOptions[0].text
      : mode.missing ? placeholder.text : "尚未選擇";
  }

  // 保留同一個標題按鈕和下拉，從角色能力視窗改選後關閉時，焦點仍能回到原位置。
  function renderSheetModes() {
    const box = byId("basic-identity-box");
    if (!box) return;
    const modes = (globalScope.UserContent?.getSheetModeChoices?.() || []).filter(mode => mode.kind !== "feat");
    const old = new Map(Array.from(box.querySelectorAll("[data-sheet-mode]"), row => [row.dataset.sheetMode, row]));
    if (!modes.length && !old.size) return;
    const classes = new Map([[getStartingClass(), byId("subclass-control")?.parentElement]]);
    getEntries().forEach((entry, index) => {
      classes.set(entry.classId, box.querySelector(`[data-multiclass-index="${index}"] .class-feature-options`));
    });
    const groups = new Map();
    for (const mode of modes) {
      const parent = mode.kind === "race" ? byId("race-options-control")?.parentElement : classes.get(mode.classId);
      if (!parent) continue;
      const label = modes.some(other => other !== mode && other.label === mode.label)
        ? `${mode.ownerName}・${mode.label}` : mode.label;
      const row = old.get(mode.id) || createSheetMode(mode);
      old.delete(mode.id);
      updateSheetMode(row, mode, label);
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(row);
    }
    old.forEach(row => row.remove());
    groups.forEach((rows, parent) => {
      const current = parent.querySelectorAll(":scope > [data-sheet-mode]");
      if (rows.some((row, index) => current[index] !== row)) parent.append(...rows);
    });
  }

  // 兼職那一組的「兼職 ›」「等級 ›」：認得的職業是按鈕，打開角色能力視窗的「職業」「特性」頁看那個職業（C3，定案 A3）；
  // 職業待選、找不到的職業照 C2 是灰字、不能點。
  function buildEntryLabel(text, tab, entry, info) {
    const known = info.kind === "known";
    const label = document.createElement(known ? "button" : "span");
    label.className = `mini-stat-label multiclass-entry__label${known ? " mini-stat-label--features" : ""}`;
    label.innerHTML = `${text}<span class="field-details-arrow" aria-hidden="true">›</span>`;
    if (known) {
      label.type = "button";
      label.setAttribute("aria-haspopup", "dialog");
      label.setAttribute("aria-label", tab === "creation" ? `查看兼職${info.name}` : `查看兼職${info.name}的特性`);
      label.addEventListener("click", () => globalScope.openCharacterFeatures?.(tab, label, { classId: entry.classId }));
    }
    return label;
  }

  function buildEntry(entry, index, entries) {
    const info = describeEntry(entry);
    const root = document.createElement("div");
    root.className = "multiclass-entry";
    root.dataset.multiclassIndex = String(index);

    const classField = document.createElement("div");
    classField.className = "basic-pair-field multiclass-entry__class";
    const labelRow = document.createElement("div");
    labelRow.className = "multiclass-entry__label-row";
    const label = buildEntryLabel("兼職", "creation", entry, info);
    labelRow.appendChild(label);
    if (!inShareMode()) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "multiclass-remove";
      remove.textContent = "移除";
      remove.setAttribute("aria-label", info.kind === "known" ? `移除兼職${info.name}` : "移除這個兼職");
      remove.addEventListener("click", () => { void removeEntry(index, remove); });
      labelRow.appendChild(remove);
    }
    classField.append(labelRow, buildClassSelect(entry, index, entries));

    const levelField = document.createElement("div");
    levelField.className = "basic-pair-field basic-pair-field--level multiclass-entry__level";
    const levelLabel = buildEntryLabel("等級", "class", entry, info);
    levelField.append(levelLabel, buildLevelSelect(entry, index, entries));
    root.append(classField, levelField);

    const rules = info.kind === "known" ? getRules(entry.classId) : null;
    const level = clampLevel(entry.level);
    const options = document.createElement("div");
    options.className = "class-feature-options multiclass-entry__options";
    if (rules && (rules.subclasses?.length || (rules.source === "user" && entry.subclassId)) && level >= rules.subclassLevel) {
      const select = buildSubclassSelect(entry, index, rules);
      options.appendChild(optionWrap(select, { subclass: true }));
      globalScope.SubclassControl?.sync(select, rules.subclassLevel && rules.subclasses.length === 1);
    }
    if (rules && globalScope.hasClassFeature?.(entry.classId, DRUID_LAND_FEATURE, level, entry.subclassId || rules.defaultSubclass)) {
      options.appendChild(optionWrap(buildDruidLandSelect(entry, index), { collapsedLabel: "兼職德魯伊的大地結社地貌" }));
    }
    // 自創主職即使還沒取得子職也可能有模式。空列由樣式隱藏。
    if (options.childElementCount || rules?.source === "user") root.appendChild(options);

    if (info.kind === "missing") {
      const note = document.createElement("p");
      note.className = "multiclass-entry__note";
      note.textContent = MISSING_CLASS_NOTE;
      root.appendChild(note);
    }
    if (inShareMode()) {
      root.querySelectorAll("select").forEach(select => {
        select.disabled = true;
        select.dataset.shareLocked = "true";
      });
    }
    return root;
  }

  function syncFooter(entries) {
    const total = getDisplayTotal(entries);
    const output = byId("character-total-level");
    if (output) {
      output.value = total === null ? "—" : String(total);
      output.setAttribute("aria-label", total === null ? "總等級，請先選擇起始職業" : `總等級 ${total} 級`);
    }
    const add = byId("multiclass-add-btn");
    const note = byId("multiclass-add-note");
    const used = new Set([getStartingClass(), ...entries.map(entry => entry.classId)].filter(Boolean));
    const allUsed = getClassChoices().every(choice => used.has(choice.value));
    const text = total === null ? "請先選擇起始職業。"
      : total >= MAX_TOTAL_LEVEL ? "總等級已達 20 級，無法再新增兼職。"
        : allUsed ? "所有職業都已加入，無法再新增兼職。" : "";
    if (add) {
      add.disabled = Boolean(text);
      add.hidden = inShareMode();
    }
    if (note) {
      note.textContent = inShareMode() ? "" : text;
      note.hidden = inShareMode() || !text;
    }
  }

  /** 依目前的兼職資料重畫整個區塊（讀檔、開關、任何兼職操作、起始職業或等級改變後）。 */
  function render() {
    const card = document.querySelector(".basic-pair-card--class-level");
    const list = byId("multiclass-entries");
    const footer = byId("multiclass-footer");
    if (!card || !list || !footer) return;
    const enabled = isEnabled();
    const entries = enabled ? getEntries() : [];
    if (enabled) card.dataset.multiclass = "on";
    else delete card.dataset.multiclass;
    const focusedId = list.contains(document.activeElement) ? document.activeElement.id : "";
    list.replaceChildren(...entries.map((entry, index) => buildEntry(entry, index, entries)));
    list.hidden = !enabled || !entries.length;
    footer.hidden = !enabled;
    syncStartingControls(entries);
    syncFooter(entries);
    renderSheetModes();
    if (!enabled || isStartingChangeValid()) rememberStartingFields();
    if (focusedId) byId(focusedId)?.focus({ preventScroll: true });
    syncMenuSwitch();
    renderSummary();
    if (typeof globalScope.syncCharacterFeaturePicker === "function") globalScope.syncCharacterFeaturePicker();
  }

  function focusAndReveal(element) {
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView?.({ block: "nearest" });
  }

  function addEntry() {
    if (inShareMode() || byId("multiclass-add-btn")?.disabled) return;
    const next = withEntries(classes => classes.push({ classId: "", level: 1 }));
    if (!next || !commit(next)) return;
    focusAndReveal(byId(`multiclass-class-${next.classes.length - 1}`));
    announce("已新增兼職，請選擇職業。");
  }

  // 會一起清掉的東西（只列真的有的）：子職名稱、特性視窗中的選擇、生命骰的使用紀錄。
  // 移除時會清掉的東西（子職、生命骰的使用紀錄）。職業選項另外說（C3-a 定案 A6：記在這台裝置上）；
  // 這台裝置記不住時（沒有職業選項記憶）才當成會清掉的「特性視窗中的選擇」。
  function describeLoss(entry, { resolvedSubclass, canRemember = true }) {
    const rules = getRules(entry.classId);
    const items = [];
    if (rules) {
      const level = clampLevel(entry.level);
      const subclassId = resolvedSubclass ? (entry.subclassId || rules.defaultSubclass) : entry.subclassId;
      const subclass = level >= rules.subclassLevel && subclassId ? rules.subclasses.find(item => item.id === subclassId) : null;
      if (subclass) items.push(`子職${subclass.name}`);
    }
    // 兼職工具的選擇（C5，options.values["multiclass-tool-<n>"]）跟著職業選項記在這台裝置，同一句說明。
    if (!canRemember && hasClassOptions(entry)) items.push("特性視窗中的選擇");
    if (entry.classId && (globalScope.getCharacterHitDiceUsed?.(entry.classId) || 0) > 0) items.push("生命骰的使用紀錄");
    // 這個職業給的專長格選了的專長（C5，M1）：一個寫「「４級專長（法師）」選的警覺」，兩個以上寫「法師的 2 個專長選擇」。
    const feats = entry.classId && typeof globalScope.getClassFeatChoiceSelections === "function" ? globalScope.getClassFeatChoiceSelections(entry.classId) : [];
    if (feats.length === 1) items.push(`「${feats[0].label}」選的${feats[0].name}`);
    else if (feats.length > 1) items.push(`${className(entry.classId)}的 ${feats.length} 個專長選擇`);
    return items;
  }

  function hasClassOptions(entry) {
    if (typeof globalScope.hasMulticlassClassOptions === "function") return globalScope.hasMulticlassClassOptions(entry.classId);
    const options = entry.options;
    return Boolean(options && (Object.keys(options.values || {}).length || Object.keys(options.lists || {}).length));
  }

  const canRememberClassOptions = () => Boolean(globalScope.ClassOptionMemory) && typeof globalScope.rememberMulticlassClassOptions === "function";

  async function removeEntry(index, trigger) {
    if (inShareMode()) return;
    const entries = getEntries();
    const entry = entries[index];
    if (!entry) return;
    const info = describeEntry(entry);
    const level = clampLevel(entry.level);
    if (info.kind !== "pending") {
      const total = getDisplayTotal(entries);
      const after = total === null ? "" : `移除後，總等級會變成 ${total - level} 級。`;
      let message;
      if (info.kind === "known") {
        // 三句：清掉什麼、留下什麼（職業選項記在這台裝置，A6）、移除後的總等級（UI 審查 M1、S1）。
        const canRemember = canRememberClassOptions();
        const loss = describeLoss(entry, { resolvedSubclass: true, canRemember });
        const kept = canRemember && hasClassOptions(entry) ? `${info.name}的職業選項會先記在這台裝置上，之後再加入${info.name}時會自動還原。` : "";
        message = `${info.name} ${level} 級會從角色移除${loss.length ? `，它的${joinWith(loss, "和")}也會一起清除` : ""}。${kept}${after}`;
      } else {
        message = `這個兼職（${level} 級）會從角色移除。${after}`;
      }
      const confirmed = await globalScope.AppDialog?.requestDecision({
        title: info.kind === "known" ? `移除兼職${info.name}？` : "移除這個兼職？",
        message,
        cancelLabel: "取消",
        confirmLabel: "移除",
        intent: "danger",
        trigger
      });
      if (!confirmed) return;
    }
    if (entry.classId) {
      globalScope.setCharacterHitDiceUsed?.(entry.classId, 0);
      // 職業選項記進這台裝置，頂層裡屬於它的選擇（自訂祈喚、選項庫、職業特性戲法…）一起清掉（C3-a 定案 A6）。
      globalScope.rememberMulticlassClassOptions?.(entry.classId);
    }
    const next = withEntries(classes => classes.splice(index, 1));
    if (!next || !commit(next)) return;
    focusAndReveal(byId("multiclass-add-btn")?.disabled ? byId(`multiclass-class-${Math.max(0, index - 1)}`) || byId("class") : byId("multiclass-add-btn"));
    announce(info.kind === "known" ? `已移除兼職${info.name}。` : "已移除兼職。");
  }

  function changeEntryClass(index, select) {
    const entry = getEntries()[index];
    if (!entry || inShareMode()) return;
    const value = select.value;
    if (value === entry.classId) return;
    const level = clampLevel(entry.level);
    // 換職業不跳視窗（C3：數值頁的下拉一律不確認）：清掉那一組的子職與生命骰用量，等級不變；
    // 原本職業的選項記在這台裝置，新的職業有記住的選擇時自動還原（C3-a 定案 A6）。
    if (entry.classId) {
      globalScope.setCharacterHitDiceUsed?.(entry.classId, 0);
      globalScope.rememberMulticlassClassOptions?.(entry.classId);
    }
    const memory = value ? globalScope.getMulticlassClassOptionMemory?.(value) || null : null;
    const next = withEntries(classes => { classes[index] = { classId: value, level, ...(memory || {}) }; });
    if (!next || !commit(next)) return;
    if (memory) globalScope.restoreMulticlassStructuredOptions?.(value);
    const rendered = byId(`multiclass-class-${index}`);
    rendered?.focus({ preventScroll: true });
    // 選了職業：有沒選的職業選項時跳「補齊職業選項」，只列這個職業（C3-a 定案 A5）。
    if (value) globalScope.scheduleMulticlassFeatureChoicePrompt?.(value, rendered);
  }

  function changeEntryLevel(index, value) {
    const before = getEntries()[index];
    const next = withEntries(classes => { if (classes[index]) classes[index].level = clampLevel(value); });
    if (!next || !commit(next)) return;
    // 升等級：同上（降等級不跳）。
    if (before?.classId && clampLevel(value) > clampLevel(before.level)) globalScope.scheduleMulticlassFeatureChoicePrompt?.(before.classId, byId(`multiclass-level-${index}`));
  }

  function changeEntrySubclass(index, value) {
    const next = withEntries(classes => { if (classes[index]) classes[index].subclassId = value; });
    if (next) commit(next);
  }

  function changeEntryDruidLand(index, value) {
    const next = withEntries(classes => {
      const entry = classes[index];
      if (!entry) return;
      const values = { ...(entry.options?.values || {}) };
      if (value) values[DRUID_LAND_KEY] = value;
      else delete values[DRUID_LAND_KEY];
      const lists = entry.options?.lists || {};
      if (Object.keys(values).length || Object.keys(lists).length) entry.options = { values, lists };
      else delete entry.options;
    });
    if (next) commit(next);
  }

  // ── 屬性 13 的先決條件（決定 6：只提醒、不擋；A1①：進現有提醒清單，可以收起，不進匯出前檢查） ──

  function describeRequirement(primary) {
    if (!primary) return null;
    const any = Array.isArray(primary.any) && primary.any.length ? primary.any : null;
    const all = any ? null : (Array.isArray(primary.all) ? primary.all : []);
    const abilities = (any || all).filter(code => Object.hasOwn(ABILITY_LABELS, code));
    if (!abilities.length) return null;
    const names = abilities.map(code => ABILITY_LABELS[code]);
    const phrase = any ? `${joinWith(names, "或")}達` : abilities.length > 1 ? `${joinWith(names, "與")}都達` : `${names[0]}達`;
    return { abilities, any: Boolean(any), phrase };
  }

  // 不符合時回傳 { text, focus }；屬性還沒填時不提醒（B13）。
  function checkClassPrerequisite(classId, minimum) {
    const requirement = describeRequirement(globalScope.getClassPrimaryAbilities?.(classId));
    if (!requirement) return null;
    const scores = requirement.abilities.map(code => ({ code, score: globalScope.getEffectiveAbilityScore?.(code)?.score ?? null }));
    if (scores.some(item => item.score === null)) return null;
    const failing = scores.filter(item => item.score < minimum);
    const fails = requirement.any ? failing.length === scores.length : failing.length > 0;
    if (!fails) return null;
    const shown = requirement.any ? scores : failing;
    // 「（目前 11）」；兩項以上時寫屬性名稱「（目前力量 12、敏捷 10）」。
    const current = requirement.abilities.length === 1 ? ` ${shown[0].score}` : shown.map(item => `${ABILITY_LABELS[item.code]} ${item.score}`).join("、");
    return { text: `${requirement.phrase} ${minimum} 以上（目前${current}）`, focus: shown[0].code };
  }

  /** 提醒清單用的屬性 13 提醒：[{ message, tab, selector, focusSelector }]；沒開兼職、分享頁時是空陣列。 */
  function getPrerequisiteIssues() {
    if (inShareMode() || !isEnabled()) return [];
    const minimum = globalScope.getMulticlassRules?.()?.minimumScore;
    if (!Number.isInteger(minimum)) return [];
    const issue = (message, focus) => ({ message, tab: "basic", selector: ".ability-grid", focusSelector: `#${focus}` });
    const known = getEntries().filter(entry => getRules(entry.classId) && entry.classId !== getStartingClass());
    const issues = known.flatMap(entry => {
      const result = checkClassPrerequisite(entry.classId, minimum);
      return result ? [issue(`兼職${className(entry.classId)}需要${result.text}。`, result.focus)] : [];
    });
    const starting = getStartingClass();
    if (known.length && getRules(starting)) {
      const result = checkClassPrerequisite(starting, minimum);
      if (result) issues.unshift(issue(`兼職時，起始職業${className(starting)}也需要${result.text}。`, result.focus));
    }
    return issues;
  }

  // ── 總等級的計算浮層（B7；M1：逐項列出，待選與找不到的照樣算） ──

  /** sheet-checks.js 的 getCalculationTip() 用：總等級的浮層內容；沒開兼職或沒選起始職業時 null。 */
  function getTotalLevelTip() {
    if (!isEnabled()) return null;
    const entries = getEntries();
    const total = getDisplayTotal(entries);
    if (total === null) return null;
    const rows = [{ label: className(getStartingClass()) || "起始職業", value: `${getStartingLevel()} 級` }];
    entries.forEach(entry => {
      const info = describeEntry(entry);
      const label = info.kind === "known" ? info.name
        : info.kind === "pending" ? "待選的兼職（算進 20 級上限）" : `${MISSING_CLASS_LABEL}（算進 20 級上限）`;
      rows.push({ label, value: `${clampLevel(entry.level)} 級` });
    });
    return { kind: "popup", title: "總等級計算", rows, total: { label: "總等級", value: `${total} 級` } };
  }

  // ── 兼職視窗（C3 定案 A1、A14、A15、C10）：角色能力視窗標題下的「兼職：〇〇」打開，沒有動畫 ──
  // 內容全部從規則 API 讀：關鍵屬性、生命骰、兼職取得的熟練（getClassMulticlassProficiencies）、1 級的職業特性與第 1 級有數字的欄。

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // 兼職的核心創角資訊：照職業頁「核心創角資訊」表的寫法（.class-core-profile-table，兩欄、第一欄是標題）。
  function buildTable(rows, label) {
    const table = el("table", "class-core-profile-table");
    table.setAttribute("aria-label", label);
    const body = document.createElement("tbody");
    rows.forEach(([name, value]) => {
      const row = document.createElement("tr");
      row.append(el("td", "", name), el("td", "", value));
      body.appendChild(row);
    });
    table.appendChild(body);
    return table;
  }

  // 兼職取得的熟練（內容檔 multiclass 的文字欄位）：[[標籤, 文字]…]。
  function getMulticlassGainRows(classId) {
    const gains = globalScope.getClassMulticlassProficiencies?.(classId) || {};
    const rows = [];
    if (gains.weapons) rows.push(["武器", gains.weapons]);
    if (gains.armor) rows.push(["護甲", gains.armor]);
    if (Number.isInteger(gains.skills) && gains.skills > 0) rows.push(["技能", `從${className(classId)}的技能清單任選 ${gains.skills} 項`]);
    if (gains.tools) rows.push(["工具", gains.tools]);
    return rows;
  }

  // 1 級的職業特性表：照職業頁「特性表格」的寫法（.class-feature-table，外面一層 .class-feature-table-wrap）；
  // 職業特性（1 級能力名稱）＋ progression 第 1 級有數字、不是 hidden 的欄（不放熟練加值：看總等級）。
  function buildLevelOneTable(rules) {
    const columns = Object.values(rules.progression || {})
      .filter(column => column && !column.hidden && column.byLevel && column.byLevel[1] !== null && column.byLevel[1] !== undefined)
      .map(column => ({ label: column.label, value: String(column.format ? column.format.replace("{}", column.byLevel[1]) : column.byLevel[1]) }));
    const features = (rules.features || []).filter(feature => feature.level === 1 && !feature.hidden).map(feature => feature.name).join("、") || "—";
    const wrap = el("div", "class-feature-table-wrap");
    const table = el("table", "class-feature-table multiclass-add__level-table");
    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    ["職業特性", ...columns.map(column => column.label)].forEach(label => {
      const cell = el("th", "", label);
      cell.scope = "col";
      headRow.appendChild(cell);
    });
    head.appendChild(headRow);
    const body = document.createElement("tbody");
    const row = document.createElement("tr");
    [features, ...columns.map(column => column.value)].forEach(value => row.appendChild(el("td", "", value)));
    body.appendChild(row);
    table.append(head, body);
    wrap.appendChild(table);
    return wrap;
  }

  /**
   * 兼職的核心創角資訊＋職業特性表（C3：兼職視窗，與角色已兼職的職業在「職業」頁網站版預設顯示的同一份）。
   * options.total：給了就是兼職視窗（加入 1 級），開頭寫總等級的變化、屬性不到 13 時一行提醒；職業頁不給。
   * options.level：特性表列到第幾級（職業頁是那個職業目前的職業等級；兼職視窗是 1）。options.subclassId：判斷三分之一施法用。
   * 特性表照職業頁那一張（class-features-ui.js 的 buildClassLevelTableSection），拿掉熟練加值欄（看總等級）。
   */
  function buildMulticlassInfo(classId, options = {}) {
    const rules = getRules(classId);
    if (!rules) return null;
    const name = rules.name;
    const minimum = globalScope.getMulticlassRules?.()?.minimumScore;
    const content = el("div", "multiclass-add");
    if (Number.isInteger(options.total)) {
      content.appendChild(el("p", "multiclass-add__lead", `將${name} 1 級加入兼職，角色總等級 ${options.total} → ${options.total + 1}。`));
      const prerequisite = Number.isInteger(minimum) ? checkClassPrerequisite(classId, minimum) : null;
      if (prerequisite) content.appendChild(el("p", "multiclass-add__warning", `兼職${name}需要${prerequisite.text}。仍然可以加入，數值頁的提醒清單會列出這一項。`));
    }
    const requirement = describeRequirement(globalScope.getClassPrimaryAbilities?.(classId));
    const abilityNames = requirement ? joinWith(requirement.abilities.map(code => ABILITY_LABELS[code]), requirement.any ? "或" : "與") : "—";
    const gains = getMulticlassGainRows(classId);
    const core = el("section", "class-core-creation-info multiclass-add__core");
    core.append(el("h3", "", "兼職的核心創角資訊"), buildTable([
      ["關鍵屬性", Number.isInteger(minimum) ? `${abilityNames}（兼職需要 ${minimum} 以上）` : abilityNames],
      ["生命骰", `D${rules.hitDie}，加入後多一顆`],
      ...(gains.length ? gains : [["熟練", `不會獲得（兼職${name}只取得生命骰）`]]),
      ["不會獲得", `豁免熟練、初始裝備${gains.length ? "，以及兼職沒有列出的熟練" : ""}`]
    ], `兼職${name}的核心創角資訊`));
    const dialog = Number.isInteger(options.total);
    const maxLevel = dialog ? 1 : options.level;
    // 契約魔法（契術師）的法術位另外算，不和其他施法職業合併，不寫這一句。
    const subclass = (rules.subclasses || []).find(item => item.id === options.subclassId);
    const progression = !dialog && subclass?.spellcasting === "third" ? "third" : rules.spellcasting;
    const note = ["full", "half", "third"].includes(progression) ? "法術位與其他施法職業合併計算" : "";
    let level = typeof globalScope.buildClassLevelTableSection === "function"
      ? globalScope.buildClassLevelTableSection(classId, maxLevel, { dropProficiency: true, keepJumps: !dialog, note })
      : null;
    if (!level) {
      level = el("section", "class-feature-table-details multiclass-add__level");
      level.append(el("h3", "", "1 級的職業特性"), buildLevelOneTable(rules));
      if (note) level.appendChild(el("p", "multiclass-add__note", note));
    }
    level.classList.add("multiclass-add__level");
    content.append(core, level);
    return content;
  }

  function canAddClass(classId) {
    if (inShareMode() || !isEnabled() || !getRules(classId)) return false;
    const entries = getEntries();
    const total = getDisplayTotal(entries);
    if (total === null || total >= MAX_TOTAL_LEVEL) return false;
    return classId !== getStartingClass() && !entries.some(entry => entry.classId === classId);
  }

  /** 角色能力視窗「兼職：〇〇」：打開兼職視窗，按「加入〇〇」才加入 1 級；回傳是否加入。 */
  async function openAddDialog(classId, trigger) {
    if (!canAddClass(classId) || !globalScope.AppDialog) return false;
    const rules = getRules(classId);
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: `加入兼職：${rules.name}`,
      variant: "multiclass-add",
      content: buildMulticlassInfo(classId, { total: getDisplayTotal() }),
      cancelLabel: "取消",
      confirmLabel: `加入${rules.name}`,
      trigger
    });
    // 視窗開著時資料可能變了（其他分頁、讀檔）：按下去時再檢查一次。
    if (!confirmed || !canAddClass(classId)) return false;
    // 這台裝置記住過這個職業的選擇時自動還原（C3-a 定案 A6）。
    const memory = globalScope.getMulticlassClassOptionMemory?.(classId) || null;
    const next = withEntries(classes => classes.push({ classId, level: 1, ...(memory || {}) }));
    if (!next || !commit(next)) return false;
    if (memory) globalScope.restoreMulticlassStructuredOptions?.(classId);
    globalScope.AppDialog.notify(`已加入兼職：${rules.name} 1 級。可以在數值頁調整等級。`);
    globalScope.scheduleMulticlassFeatureChoicePrompt?.(classId, trigger);
    return true;
  }

  // ── 數值頁最上面一框的收合（C3：修改 1、3，定案 A7、A8、A11、B7～B9、B16～B18；使用者 12-02 擴充成三列） ──
  // 角色名稱／陣營、職業／等級（含兼職）、背景／種族三列在同一個外框（#basic-identity-box），右上角的小箭頭（和「陣營」同一行、同高）
  // 一次收合三列：每列只剩標題與一行文字（「職業 ／ 等級」「背景 ／ 種族」的詞照舊打開角色能力視窗；「角色名稱 ／ 陣營」本來就不能點）；
  // 子職附帶的選項下拉（大地結社地貌這類，.class-feature-option 而且不是子職本身）照樣顯示、可以選（C11）。
  // 收合狀態是裝置偏好（本機 UI 偏好，不進存檔、不分享；清除紀錄會清掉），預設展開；分享頁可以收合但不寫進看的人的本機。
  const COLLAPSE_KEY = "dnd.basicOverviewCollapsed.v1";
  // collapsedPreference：玩家選的收合狀態（記在裝置）；新手導覽（數值頁）進行中先展開（tourExpanded），
  // 導覽要指著職業、背景、種族的下拉；導覽時的展開不寫進裝置（onboarding-tour.js 的 start／stop）。
  let collapsedPreference = false;
  let tourExpanded = false;
  // 程式要指到框裡的控制項（提醒的「前往」、法術頁的「前往選擇」、入口教學的四個標題）時先展開：只在畫面，不改裝置記住的狀態，
  // 玩家再按箭頭照常收合；重新載入照記住的狀態（revealOverviewFor()）。
  let revealed = false;

  function readCollapsed() {
    if (inShareMode()) return false;
    try {
      return globalScope.dndStorage?.getItem(COLLAPSE_KEY) === "true";
    } catch (error) {
      return false;
    }
  }

  function writeCollapsed(value) {
    if (inShareMode()) return;
    try {
      if (value) globalScope.dndStorage?.setItem(COLLAPSE_KEY, "true");
      else globalScope.dndStorage?.removeItem(COLLAPSE_KEY);
    } catch (error) {
      // 存不進去時照樣收合，只是下次開頁不記得。
    }
  }

  // 子職：到那個職業的子職等級才算（同數值頁子職列出現的時機）；找不到的自創子職不寫。
  function getEntrySubclass(rules, saved, level) {
    if (!rules || level < rules.subclassLevel) return null;
    const ids = (rules.subclasses || []).map(item => item.id);
    if (globalScope.isMissingSubclassSource?.(rules.id, saved) || (globalScope.UserContent?.isUserSubclassId?.(saved) && !ids.includes(saved))) return null;
    const id = ids.includes(saved) ? saved : rules.defaultSubclass;
    return (rules.subclasses || []).find(item => item.id === id) || null;
  }

  /** 收合後的文字：只有起始職業「戰士／等級 5／勇士」（子職全名），有兼職「戰士5(勇士)／法師3(塑能)／盜賊1」（子職簡稱）。回傳每一段。 */
  function getSummarySegments() {
    const starting = getStartingClass();
    if (!starting) return ["尚未選擇職業"];
    const rules = getRules(starting);
    const name = className(starting) || byId("class")?.selectedOptions[0]?.text || MISSING_CLASS_LABEL;
    const rawLevel = Number.parseInt(byId("level")?.value, 10);
    const hasLevel = Number.isInteger(rawLevel);
    // 起始職業的子職照數值頁子職列有沒有出現（等級空白時看子職列）。
    const subclassShown = !byId("subclass-control")?.classList.contains("is-hidden");
    const startSubclass = rules && subclassShown ? (rules.subclasses || []).find(item => item.id === globalScope.getSelectedSubclassId?.(starting)) || null : null;
    const entries = isEnabled() ? getEntries() : [];
    if (!entries.length) return [name, ...(hasLevel ? [`等級 ${rawLevel}`] : []), ...(startSubclass ? [startSubclass.name] : [])];
    const shortOf = subclass => subclass ? `(${subclass.shortName || subclass.name})` : "";
    return [
      `${name}${hasLevel ? rawLevel : ""}${shortOf(startSubclass)}`,
      ...entries.map(entry => {
        const info = describeEntry(entry);
        const level = clampLevel(entry.level);
        if (info.kind === "pending") return `職業待選${level}`;
        if (info.kind === "missing") return `${MISSING_CLASS_LABEL}${level}`;
        return `${info.name}${level}${shortOf(getEntrySubclass(getRules(entry.classId), entry.subclassId || "", level))}`;
      })
    ];
  }

  // 選單目前選的文字（待選時空字串）。
  const selectedText = id => {
    const select = byId(id);
    return select?.value ? (select.selectedOptions[0]?.text || "").trim() : "";
  };

  /** 角色名稱／陣營的一行：「艾莉絲／守序善良」；沒填時「未命名」「陣營待選」。 */
  function getIdentitySegments() {
    const display = byId("character-name-display");
    const name = display && !display.classList.contains("is-placeholder") ? (display.title || display.textContent || "").trim() : "";
    return [name || "未命名", selectedText("alignment") || "陣營待選"];
  }

  /** 一般模式顯示背景名稱，分享模式沿用完整的選項文字。 */
  function getOriginSegments() {
    const name = !inShareMode() && globalScope.getBackgroundRules?.(byId("background")?.value)?.name;
    return [name || selectedText("background") || "背景待選", selectedText("race") || "種族待選"];
  }

  // 每一段（含後面的「／」）不拆開，太長時在「／」後面換行。
  function fillSummary(element, segments) {
    if (!element) return;
    element.replaceChildren(...segments.map((segment, index) => Object.assign(document.createElement("span"), {
      className: "basic-summary__segment",
      textContent: index < segments.length - 1 ? `${segment}／` : segment
    })));
  }

  function isCollapsedShown() {
    return collapsedPreference && !tourExpanded && !revealed;
  }

  /** 收合時先展開最上面一框（只在畫面）；回傳是否真的展開了。 */
  function revealOverview() {
    if (!isCollapsedShown()) return false;
    revealed = true;
    renderSummary();
    return true;
  }

  /** elements 裡有在最上面一框（#basic-identity-box）裡、被收起來的就先展開（收合時照樣顯示的地貌這類不用）；
   *  回傳是否真的展開了（呼叫端可以等版面穩定再量）。 */
  function revealOverviewFor(elements) {
    return Array.from(elements || []).some(element => element?.closest?.("#basic-identity-box") && !element.getClientRects().length) ? revealOverview() : false;
  }

  function setTourExpanded(value) {
    tourExpanded = Boolean(value);
    renderSummary();
  }

  function renderSummary() {
    const box = byId("basic-identity-box");
    const toggle = byId("basic-overview-toggle");
    if (!box || !toggle) return;
    const collapsed = isCollapsedShown();
    box.toggleAttribute("data-collapsed", collapsed);
    ["identity-summary", "class-card-summary", "origin-summary"].forEach(id => { const summary = byId(id); if (summary) summary.hidden = !collapsed; });
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", collapsed ? "展開角色基本資料" : "收合角色基本資料");
    if (!collapsed) return;
    fillSummary(byId("identity-summary-text"), getIdentitySegments());
    fillSummary(byId("class-card-summary-text"), getSummarySegments());
    fillSummary(byId("origin-summary-text"), getOriginSegments());
  }

  function toggleCollapsed() {
    collapsedPreference = !isCollapsedShown();
    tourExpanded = false;
    revealed = false;
    writeCollapsed(collapsedPreference);
    renderSummary();
  }

  // ── 綁定 ──

  // 起始職業與等級最後一次合法的值：停用的選項玩家選不到，但程式直接設值再送 change 時（例如主控台）照樣退回，
  // 畫面不會出現重複的職業或超過 20 級（存檔預檢本來就會拒絕）。
  const lastValid = { class: "", level: "" };

  function rememberStartingFields() {
    lastValid.class = byId("class")?.value || "";
    lastValid.level = byId("level")?.value || "";
  }

  function isStartingChangeValid() {
    const state = getState();
    if (!state) return true;
    return !globalScope.inspectCharacterMulticlass?.({ class: byId("class")?.value || "", level: byId("level")?.value || "", __multiclass: state });
  }

  function handleStartingChange(event) {
    if (!isEnabled()) {
      rememberStartingFields();
      renderSheetModes();
      return;
    }
    const select = event.target;
    if (!isStartingChangeValid() && select.value !== lastValid[select.id]) {
      select.value = lastValid[select.id];
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    rememberStartingFields();
    render();
  }

  function init() {
    byId("multiclass-add-btn")?.addEventListener("click", addEntry);
    byId("multiclass-toggle")?.addEventListener("change", event => { void handleMenuSwitch(event); });
    collapsedPreference = readCollapsed();
    byId("basic-overview-toggle")?.addEventListener("click", toggleCollapsed);
    // 收合後的「職業」「等級」「背景」「種族」：同展開時的「職業 ›」等標題（另用 data-overview-tab，免得和那幾個標題重複）。
    document.querySelectorAll("#basic-identity-box [data-overview-tab]").forEach(button => button.addEventListener("click", () => {
      globalScope.markFieldDetailsIntroSeen?.();
      globalScope.openCharacterFeatures?.(button.dataset.overviewTab, button);
    }));
    // 收合後的文字跟著職業、等級、子職、陣營、背景、種族變（在 index.html 的處理之後，子職列是否出現已經算好）；
    // 角色名稱沒有 change 事件，看名字框的文字（tabletop-display.js 的 renderSheetCharacterName）。
    ["class", "level", "subclass", "alignment", "background", "race"].forEach(id => byId(id)?.addEventListener("change", renderSummary));
    document.addEventListener("user-mode-change", renderSheetModes);
    byId("race")?.addEventListener("change", renderSheetModes);
    const nameDisplay = byId("character-name-display");
    if (nameDisplay && typeof MutationObserver === "function") {
      new MutationObserver(() => { if (isCollapsedShown()) renderSummary(); }).observe(nameDisplay, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["class", "title"] });
    }
    // 起始職業、等級、子職改變後重算停用選項與標籤（在 index.html 的處理之後）；不合法的值退回上一個合法的值。
    ["class", "level"].forEach(id => byId(id)?.addEventListener("change", handleStartingChange));
    byId("subclass")?.addEventListener("change", () => isEnabled() ? render() : renderSheetModes());
    // 屬性改變時重算屬性 13 的提醒。
    Object.keys(ABILITY_LABELS).forEach(id => byId(id)?.addEventListener("change", () => {
      if (isEnabled() && typeof globalScope.updateClassFeatureChoiceReminder === "function") globalScope.updateClassFeatureChoiceReminder();
    }));
    render();
  }

  // ── 生命骰視窗（C4，決定 13）：數值頁的生命骰按鈕打開；每個職業一張卡，只調整剩餘顆數、不擲骰 ──

  function createNode(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // 待選、找不到的兼職各一句（只列真的有的；它們沒有卡片，合計也不算，B4）。
  function getHitDiceNotes() {
    return getEntries().flatMap(entry => {
      const info = describeEntry(entry);
      const level = clampLevel(entry.level);
      if (info.kind === "pending") return [`有一個兼職還沒選職業（${level} 級），合計不包含它。選好職業後，這裡會出現它的生命骰。`];
      if (info.kind === "missing") return [`有一個兼職的職業在這個裝置上找不到資料（${level} 級），所以不計算它的生命骰，合計也不包含它。`];
      return [];
    });
  }

  async function openHitDiceDialog(trigger) {
    const dialog = globalScope.AppDialog;
    const dice = globalScope.getCharacterHitDice?.() || [];
    if (!dialog || !isEnabled() || !dice.length) return;
    const content = createNode("div", "hit-dice-dialog");
    content.appendChild(createNode("p", "hit-dice-dialog__intro", "各職業的生命骰分開計算。要擲骰恢復 HP，請到跑團模式短休。"));
    const cards = createNode("div", "hit-dice-dialog__cards");
    const live = createNode("p", "sr-only");
    live.setAttribute("aria-live", "polite");
    const total = createNode("p", "hit-dice-dialog__total");
    const views = dice.map(item => {
      const card = createNode("section", "hit-dice-card");
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", `${item.name} ${item.level} 級，生命骰 D${item.die}`);
      const head = createNode("div", "hit-dice-card__head");
      const chip = createNode("span", "hit-die-chip", `D${item.die}`);
      chip.setAttribute("aria-hidden", "true");
      head.append(createNode("span", "hit-dice-card__name", item.name), createNode("span", "hit-dice-card__level", `${item.level} 級`), chip);
      const value = createNode("output", "hit-dice-card__value");
      const pips = createNode("div", "hit-dice-card__pips");
      pips.setAttribute("aria-hidden", "true");
      const pipNodes = Array.from({ length: item.level }, () => pips.appendChild(createNode("span", "hit-dice-card__pip")));
      const decrease = createNode("button", "hit-dice-card__adjust", "－");
      decrease.type = "button";
      decrease.setAttribute("aria-label", `用掉 1 顆${item.name}的生命骰`);
      const increase = createNode("button", "hit-dice-card__adjust", "＋");
      increase.type = "button";
      increase.setAttribute("aria-label", `恢復 1 顆${item.name}的生命骰`);
      const buttons = createNode("div", "hit-dice-card__buttons");
      buttons.append(decrease, increase);
      card.append(head, value, pips, buttons);
      cards.appendChild(card);
      const view = { classId: item.classId, name: item.name, value, pipNodes, decrease, increase };
      decrease.addEventListener("click", () => adjust(view, -1));
      increase.addEventListener("click", () => adjust(view, 1));
      return view;
    });
    const sync = () => {
      const current = globalScope.getCharacterHitDice?.() || [];
      views.forEach(view => {
        const item = current.find(entry => entry.classId === view.classId);
        const remaining = item?.remaining || 0, maximum = item?.level || 0;
        view.value.textContent = `${remaining}／${maximum}`;
        view.value.setAttribute("aria-label", `${view.name}的生命骰剩 ${remaining} 顆，共 ${maximum} 顆`);
        view.pipNodes.forEach((pip, index) => pip.classList.toggle("is-filled", index < remaining));
        view.decrease.disabled = !item || remaining <= 0;
        view.increase.disabled = !item || remaining >= maximum;
      });
      const left = current.reduce((sum, item) => sum + item.remaining, 0);
      const maximum = current.reduce((sum, item) => sum + item.level, 0);
      total.textContent = `合計剩 ${left} 顆，共 ${maximum} 顆`;
    };
    const adjust = (view, delta) => {
      const item = (globalScope.getCharacterHitDice?.() || []).find(entry => entry.classId === view.classId);
      if (!item) return;
      const control = globalScope.setCharacterHitDiceRemaining?.(view.classId, item.remaining + delta);
      if (!control) return;
      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
      sync();
      // 按到上下限時按鈕停用，焦點移到同一張卡的另一個按鈕。
      const pressed = delta < 0 ? view.decrease : view.increase;
      const other = delta < 0 ? view.increase : view.decrease;
      if (pressed.disabled && !other.disabled) other.focus();
      const after = (globalScope.getCharacterHitDice?.() || []).find(entry => entry.classId === view.classId);
      live.textContent = "";
      globalScope.setTimeout(() => { live.textContent = `${view.name}的生命骰剩 ${after?.remaining ?? 0} 顆，共 ${after?.level ?? 0} 顆。`; }, 50);
    };
    content.appendChild(cards);
    getHitDiceNotes().forEach(text => content.appendChild(createNode("p", "hit-dice-dialog__note", text)));
    content.append(total, live);
    sync();
    const anyEnabled = views.some(view => !view.decrease.disabled || !view.increase.disabled);
    await dialog.showContent({
      title: "生命骰", variant: "hit-dice", content, trigger, confirmLabel: "完成",
      headerNote: createNode("p", "dialog-header-note", "這裡只調整顆數，不會擲骰。"),
      initialFocus: anyEnabled ? "content" : "primary"
    });
  }

  globalScope.MulticlassUI = Object.freeze({ render, renderSheetModes, syncMenuSwitch, openAddDialog, buildMulticlassInfo, setTourExpanded, revealOverview, revealOverviewFor, getPrerequisiteIssues, getTotalLevelTip, getDisplayTotal, openHitDiceDialog });

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
    else init();
  }
})(typeof window !== "undefined" ? window : globalThis);
