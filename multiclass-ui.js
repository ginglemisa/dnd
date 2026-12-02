/**
 * 兼職（C2）的畫面：特性視窗「特性」頁籤標題列的「兼職」開關、開關的三個確認視窗，與數值頁職業卡片的兼職區塊
 * （每個兼職一組「兼職 ›｜等級 ›」＋子職列、「＋新增兼職」與總等級）。defer 載入，API 只在事件或呼叫時使用。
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

  // 職業下拉的選項：照起始職業 #class 的固定選項（不含「待選」）。
  function getClassChoices() {
    return Array.from(byId("class")?.options || []).filter(option => option.value).map(option => ({ value: option.value, label: option.text }));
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
      call("refreshDerivedChecks");
    };
    if (typeof globalScope.withCharacterUpdateBatch === "function") globalScope.withCharacterUpdateBatch(run);
    else run();
    call("updateClassFeatureChoiceReminder");
    call("scheduleRollModeMarks");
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

  // ── 開關（特性視窗「特性」頁籤標題列，決定 3） ──

  function getSwitchTitle() {
    return document.querySelector('#class-abilities-panel > [data-feature-title="class"]');
  }

  /** 補上或拿掉開關並同步狀態；標題列重畫（syncClassContentVersion）後呼叫。分享頁與沒選職業時沒有開關。 */
  function syncSwitch() {
    const title = getSwitchTitle();
    if (!title) return;
    let actions = title.querySelector(":scope > .character-feature-title__actions");
    let button = actions?.querySelector(".multiclass-switch") || null;
    if (inShareMode() || title.hidden || !getStartingClass()) {
      button?.remove();
      return;
    }
    if (!actions) {
      actions = document.createElement("span");
      actions.className = "character-feature-title__actions";
      title.appendChild(actions);
    }
    // 「網站版｜SRD 版」也收進同一個容器，兩個一起靠右、放不下時一起換行。
    const versionSwitch = title.querySelector(":scope > .class-version-switch");
    if (versionSwitch) actions.appendChild(versionSwitch);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "multiclass-switch";
      button.setAttribute("role", "switch");
      button.textContent = "兼職";
      button.dataset.pageSwipe = "off";
      button.addEventListener("click", () => { void toggleMulticlass(button); });
    }
    if (actions.firstElementChild !== button) actions.prepend(button);
    const on = isEnabled();
    button.setAttribute("aria-checked", String(on));
    button.classList.toggle("is-on", on);
  }

  async function toggleMulticlass(trigger) {
    if (inShareMode()) return;
    const dialog = globalScope.AppDialog;
    if (!isEnabled()) {
      const confirmed = await dialog?.requestDecision({
        title: "啟用兼職？",
        message: "啟用後，數值頁的職業區塊會多出「＋新增兼職」，可以加入其他職業。還沒加入其他職業前，隨時可以關閉。",
        cancelLabel: "取消",
        confirmLabel: "啟用",
        trigger
      });
      if (confirmed) {
        // 生命骰（C4 C2）：原本 #lifedicen 用掉的顆數轉成起始職業用掉的顆數，剩餘數字不跳。
        const before = globalScope.getCharacterHitDice?.()[0] || null;
        commit({ enabled: true, classes: [] }, () => {
          if (before?.used) globalScope.setCharacterHitDiceUsed?.(before.classId, before.used);
        });
      }
      syncSwitch();
      return;
    }
    const entries = getEntries();
    if (!entries.length) {
      const confirmed = await dialog?.requestDecision({
        title: "關閉兼職？",
        message: "關閉後，數值頁的職業區塊會回到只有一個職業的樣子，角色的資料不會改變。",
        cancelLabel: "取消",
        confirmLabel: "關閉",
        trigger
      });
      if (confirmed) {
        // 生命骰（C4 C2）：起始職業剩下的顆數寫回 #lifedicen（用量照 C1 清掉）。
        const before = globalScope.getCharacterHitDice?.()[0] || null;
        commit(null, () => {
          const select = byId("lifedicen");
          if (before && select) select.value = String(before.remaining);
        });
      }
      syncSwitch();
      return;
    }
    await dialog?.showMessage({ title: "無法關閉兼職", message: getCannotCloseMessage(entries), confirmLabel: "確定", trigger });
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
      option.disabled = Boolean(blocked);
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
    choices.forEach(choice => {
      const option = new Option(choice.label, choice.value);
      const suffix = choice.value === starting ? "（起始職業）" : usedElsewhere.has(choice.value) ? "（已選為兼職）" : "";
      if (suffix && choice.value !== entry.classId) {
        option.disabled = true;
        setOptionLabel(option, `${choice.label}${suffix}`);
      }
      select.appendChild(option);
    });
    if (entry.classId && !choices.some(choice => choice.value === entry.classId)) {
      const missing = new Option(MISSING_CLASS_LABEL, entry.classId);
      missing.disabled = true;
      select.appendChild(missing);
    }
    select.value = entry.classId || "";
    select.addEventListener("change", () => { void changeEntryClass(index, select); });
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
    const missing = saved && globalScope.UserContent?.isUserSubclassId?.(saved) && !ids.includes(saved) ? saved : "";
    const wanted = [...subclasses.map(item => item.source === "user"
      ? { value: item.id, label: globalScope.formatUserContentName?.(item.name) || item.name, user: true }
      : { value: item.id, label: item.name }), ...(missing ? [{ value: missing, label: MISSING_SUBCLASS_LABEL, disabled: true }] : [])];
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
    Array.from(byId("druid-land")?.options || []).forEach(option => select.appendChild(new Option(option.text, option.value)));
    const saved = entry.options?.values?.[DRUID_LAND_KEY];
    select.value = typeof saved === "string" ? saved : "";
    select.addEventListener("change", () => changeEntryDruidLand(index, select.value));
    return select;
  }

  function optionWrap(control) {
    const wrap = document.createElement("div");
    wrap.className = "class-feature-option";
    wrap.appendChild(control);
    return wrap;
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
    const label = document.createElement("span");
    label.className = "mini-stat-label multiclass-entry__label";
    label.innerHTML = '兼職<span class="field-details-arrow" aria-hidden="true">›</span>';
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
    const levelLabel = document.createElement("span");
    levelLabel.className = "mini-stat-label multiclass-entry__label";
    levelLabel.innerHTML = '等級<span class="field-details-arrow" aria-hidden="true">›</span>';
    levelField.append(levelLabel, buildLevelSelect(entry, index, entries));
    root.append(classField, levelField);

    const rules = info.kind === "known" ? getRules(entry.classId) : null;
    const level = clampLevel(entry.level);
    const options = document.createElement("div");
    options.className = "class-feature-options multiclass-entry__options";
    if (rules && rules.subclasses?.length && level >= rules.subclassLevel) options.appendChild(optionWrap(buildSubclassSelect(entry, index, rules)));
    if (rules && globalScope.hasClassFeature?.(entry.classId, DRUID_LAND_FEATURE, level, entry.subclassId || rules.defaultSubclass)) {
      options.appendChild(optionWrap(buildDruidLandSelect(entry, index)));
    }
    if (options.childElementCount) root.appendChild(options);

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
    if (!enabled || isStartingChangeValid()) rememberStartingFields();
    if (focusedId) byId(focusedId)?.focus({ preventScroll: true });
    syncSwitch();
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
  function describeLoss(entry, { resolvedSubclass }) {
    const rules = getRules(entry.classId);
    const items = [];
    if (rules) {
      const level = clampLevel(entry.level);
      const subclassId = resolvedSubclass ? (entry.subclassId || rules.defaultSubclass) : entry.subclassId;
      const subclass = level >= rules.subclassLevel && subclassId ? rules.subclasses.find(item => item.id === subclassId) : null;
      if (subclass) items.push(`子職${subclass.name}`);
    }
    const options = entry.options;
    if (options && (Object.keys(options.values || {}).length || Object.keys(options.lists || {}).length)) items.push("特性視窗中的選擇");
    if (entry.classId && (globalScope.getCharacterHitDiceUsed?.(entry.classId) || 0) > 0) items.push("生命骰的使用紀錄");
    return items;
  }

  async function removeEntry(index, trigger) {
    if (inShareMode()) return;
    const entries = getEntries();
    const entry = entries[index];
    if (!entry) return;
    const info = describeEntry(entry);
    const level = clampLevel(entry.level);
    if (info.kind !== "pending") {
      const total = getDisplayTotal(entries);
      const after = total === null ? "" : `移除後總等級變成 ${total - level} 級。`;
      let message;
      if (info.kind === "known") {
        const loss = describeLoss(entry, { resolvedSubclass: true });
        message = loss.length
          ? `${info.name} ${level} 級會從角色移除，它的${joinWith(loss, "與")}也會一起清除。${after}`
          : `${info.name} ${level} 級會從角色移除。${after}`;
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
    if (entry.classId) globalScope.setCharacterHitDiceUsed?.(entry.classId, 0);
    const next = withEntries(classes => classes.splice(index, 1));
    if (!next || !commit(next)) return;
    focusAndReveal(byId("multiclass-add-btn")?.disabled ? byId(`multiclass-class-${Math.max(0, index - 1)}`) || byId("class") : byId("multiclass-add-btn"));
    announce(info.kind === "known" ? `已移除兼職${info.name}。` : "已移除兼職。");
  }

  async function changeEntryClass(index, select) {
    const entry = getEntries()[index];
    if (!entry || inShareMode()) return;
    const value = select.value;
    if (value === entry.classId) return;
    const before = describeEntry(entry);
    const level = clampLevel(entry.level);
    // 只在會丟東西時確認（B6）：選過子職、有職業選項、用掉生命骰。
    const loss = describeLoss(entry, { resolvedSubclass: false });
    if (before.kind !== "pending" && loss.length) {
      const toName = className(value);
      const fromLabel = before.kind === "known" ? `兼職${before.name}` : "這個兼職";
      const message = before.kind === "known" && loss.length
        ? `${before.name}的${joinWith(loss, "與")}會一起清除，等級維持 ${level} 級。`
        : `這個兼職原本的資料會一起清除，等級維持 ${level} 級。`;
      const confirmed = await globalScope.AppDialog?.requestDecision({
        title: value ? `把${fromLabel}改成${toName}？` : `把${fromLabel}改回待選？`,
        message,
        cancelLabel: "取消",
        confirmLabel: value ? `改成${toName}` : "改回待選",
        intent: "danger",
        trigger: select
      });
      if (!confirmed) {
        select.value = entry.classId;
        return;
      }
    }
    if (entry.classId) globalScope.setCharacterHitDiceUsed?.(entry.classId, 0);
    const next = withEntries(classes => { classes[index] = { classId: value, level }; });
    if (next && commit(next)) byId(`multiclass-class-${index}`)?.focus({ preventScroll: true });
  }

  function changeEntryLevel(index, value) {
    const next = withEntries(classes => { if (classes[index]) classes[index].level = clampLevel(value); });
    if (next) commit(next);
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

  /** index.html 的 getCalculationTip() 用：總等級的浮層內容；沒開兼職或沒選起始職業時 null。 */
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
    // 起始職業、等級、子職改變後重算停用選項與標籤（在 index.html 的處理之後）；不合法的值退回上一個合法的值。
    ["class", "level"].forEach(id => byId(id)?.addEventListener("change", handleStartingChange));
    byId("subclass")?.addEventListener("change", () => { if (isEnabled()) render(); });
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
    content.appendChild(createNode("p", "hit-dice-dialog__intro", "每個職業的生命骰分開計算。這裡只調整剩下幾顆，不會擲骰；要擲生命骰恢復 HP，請到跑團模式短休。"));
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
      initialFocus: anyEnabled ? "content" : "primary"
    });
  }

  globalScope.MulticlassUI = Object.freeze({ render, syncSwitch, getPrerequisiteIssues, getTotalLevelTip, getDisplayTotal, openHitDiceDialog });

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
    else init();
  }
})(typeof window !== "undefined" ? window : globalThis);
