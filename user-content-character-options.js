"use strict";

// 角色的職業選項與選項庫。保存原選擇，分開計算目前可生效的項目。
const createUserCharacterOptions = ({
  globalScope,
  session,
  format: { isPlainObject },
  kinds: {
    ABILITY_LABELS, isUserClassId, isUserRaceId, CLASS_OPTION_LIMITS, CLASS_OPTION_KINDS, CLASS_OPTION_LISTS,
    CLASS_OPTION_SPELL_USES, OPTION_LIBRARY_LIMITS, LIBRARY_OPTION_ID_PATTERN, LIBRARY_PICK_ID_PATTERN,
    OPTION_LIBRARY_ATTACH_KINDS, isOptionLibraryId, isUserSubclassId, isUserClassOptionId, isUserSpellId
  },
  common: { TEXT_CONTROL_CHARS_GLOBAL, USER_PICK_STALE_SUFFIX, copyState },
  grants: { stateEffectSources, resolveGrants },
  templates: {
    parseDiceTemplate, resolveDiceTemplate, describeUserText, substituteUserText, classOptionNameContext, describeDiceText,
    tableValueAt, tableColumnMax, characterClassLevel, subclassNameContext, resolveActionUpgrades
  },
  classValidation: { classSubclassResource },
  effects: {
    textBlocks, plainInline, effectPlain, grantsText, invalidateGrants, abilityModifier, getUserTextValues,
    element, appendEnglishName, plainHintEntries, spellPaymentText, grantedSpellName, grantedSpellsText,
    spellPickGroups
  },
  characterClasses: { subclassById, classStores, appendClassText },
  catalogs: { characterLevelForRace }
}) => {
  // ── 自訂職業選項（classOptions，規劃第 19 節 4d、21.20）：魔能祈喚、超魔法，掛在內建清單最後 ──
  // 角色勾的存在 __userClassOptions（classOptionPicks）：{ invocations: [作品 ID…], metamagic: [作品 ID…] }（照勾選先後）；
  // 職業頁的勾選框只是鏡像（data-state-transient）。和內建一起算數量上限：內建排在前面，超過時先標示的是自訂的（保留值、不生效）。
  // 作品找不到時照 15.5：值保留，清單最後列「找不到的自訂…（已刪除）」，不生效、不算數量；作品回來就恢復。
  const classOptionById = id => (session.state.classOptions || []).find(option => option.id === id) || null;
  const classOptionsOfKind = kind => (session.state.classOptions || []).filter(option => option.kind === kind);

  // 內建的名稱（職業內容檔附錄 kind: invocations／metamagic 的小節名稱，讀 classRules，不讀畫面）。
  function builtinClassOptionParts(kind) {
    const definition = CLASS_OPTION_KINDS[kind];
    if (!definition) return [];
    const appendix = (globalScope.getClassRules?.(definition.classId)?.appendix || []).find(item => item.kind === definition.list);
    return appendix?.parts || [];
  }
  function builtinClassOptionNames(kind) {
    return builtinClassOptionParts(kind).map(part => part.name);
  }
  // 房規以名稱記錄內建先決祈喚。接受舊譯，顯示現名，判定一律用 ID。
  function builtinInvocationByName(name) {
    return builtinClassOptionParts("invocation").find(part => part.name === name || part.formerName === name);
  }

  /** 存檔用（autosave、JSON、分享）：只寫有勾的清單；都沒有時空物件（index.html 就不寫這個欄位）。 */
  function getClassOptionPicksState() {
    const result = copyState(Object.fromEntries(Object.keys(CLASS_OPTION_LISTS).filter(key => session.classOptionPicks[key]?.length).map(key => [key, session.classOptionPicks[key]])));
    // 選項庫的勾選（21.37）：{ 庫 ID: [選取 ID…] }，沒有時不寫。
    const libraries = getLibraryPicksState();
    if (Object.keys(libraries).length) result.libraries = libraries;
    return result;
  }

  /** 套用角色資料（applyStateObject）：沒有這個欄位時清空。格式已由 isValidPickState 檢查過。 */
  function setClassOptionPicksState(value) {
    session.classOptionPicks = { invocations: [], metamagic: [] };
    if (isPlainObject(value)) Object.keys(CLASS_OPTION_LISTS).forEach(key => {
      if (Array.isArray(value[key])) session.classOptionPicks[key] = value[key].filter(isUserClassOptionId);
    });
    setLibraryPicksState(isPlainObject(value) ? value.libraries : null);
    session.classOptionCache = null;
  }

  /** 匯入檢查：__userClassOptions 的形狀（清單名、作品 ID、不重複、數量）；不合格整份拒絕。 */
  function isValidClassOptionPicks(value) {
    if (value === undefined) return true;
    if (!isPlainObject(value)) return false;
    return Object.entries(value).every(([key, list]) => key === "libraries" ? isValidLibraryPicks(list) : Object.hasOwn(CLASS_OPTION_LISTS, key) && Array.isArray(list)
      && list.length <= CLASS_OPTION_LIMITS.options && list.every(isUserClassOptionId) && new Set(list).size === list.length);
  }

  // 內建勾了幾格（魔能祈喚含可重複的每一格；只算可以用的）：讀職業頁的內建勾選框（存檔契約，canonical）。
  function builtinClassOptionCount(listKey) {
    if (typeof document === "undefined") return 0;
    // 內建祈喚只算生效的（先決條件不符的保留、不算數量；class-features-ui.js）。
    if (listKey === "invocations" && typeof globalScope.getEffectiveWarlockInvocationInputs === "function") return globalScope.getEffectiveWarlockInvocationInputs().length;
    const selector = listKey === "invocations" ? "#eldritch-invocations-output input[data-invocation-name]:checked:not(:disabled)"
      : "#metamagicOptions input[data-metamagic-name]:checked:not(:disabled)";
    return document.querySelectorAll(selector).length;
  }
  // 這個職業等級的數量上限（character-rules.js 的內建算法）。
  function classOptionLimit(listKey, level) {
    if (!level) return 0;
    if (listKey === "invocations") return globalScope.calculateWarlockInvocationSelectionLimit?.("warlock", String(level)) || 0;
    return level >= CLASS_OPTION_KINDS.metamagic.minLevel ? globalScope.getMetamagicSelectionLimit?.(level) || 0 : 0;
  }

  // 先決條件的等級：不夠時不能勾（需要的祈喚沒勾可以先勾，勾了不生效；2026-11-28 修訂）。
  function classOptionLevelMet(option, level) {
    return !option.prereq?.level || (level || 0) >= option.prereq.level;
  }
  // 先決條件：契術師等級、需要另一個祈喚（內建看職業頁的勾選；自訂看是否勾著而且它自己的條件也成立，最多往下看 4 層）。
  function classOptionPrereqMet(option, level, picked, depth = 0) {
    const prereq = option.prereq;
    if (!prereq) return true;
    if (!classOptionLevelMet(option, level)) return false;
    if (!prereq.invocation) return true;
    if (isUserClassOptionId(prereq.invocation)) {
      const other = classOptionById(prereq.invocation);
      return Boolean(other) && other.kind === "invocation" && depth < 4 && picked.has(other.id)
        && classOptionPrereqMet(other, level, picked, depth + 1);
    }
    const builtinId = builtinInvocationByName(prereq.invocation)?.id;
    return Boolean(builtinId) && globalScope.hasWarlockInvocation?.(builtinId) === true;
  }
  // 先決條件的文字：「5 級以上契術師、「刃之魔契」祈喚」；沒有時空字串。
  function classOptionPrereqText(option) {
    const parts = [];
    if (option.prereq?.level) parts.push(`${option.prereq.level} 級以上契術師`);
    const reference = option.prereq?.invocation;
    if (reference) {
      const name = isUserClassOptionId(reference) ? classOptionById(reference)?.name || "找不到的自創魔能祈喚"
        : builtinInvocationByName(reference)?.name || reference;
      parts.push(`「${name}」祈喚`);
    }
    return parts.join("、");
  }

  /**
   * 一份清單的狀態（兼職預備：職業等級經 getCharacterClassEntries）：
   * { listKey, kind, level, limit, builtin, entries: [{ id, option, status }], effective: [option…], counted }；
   * status：ok 生效、over 超過數量、prereq 先決條件不符、level 職業或等級不到（術士 2 級前、不是那個職業）、missing 找不到。
   */
  function classOptionListState(listKey, picks = session.classOptionPicks[listKey] || []) {
    const kind = CLASS_OPTION_LISTS[listKey];
    const definition = CLASS_OPTION_KINDS[kind];
    const level = characterClassLevel(definition.classId) || 0;
    const limit = classOptionLimit(listKey, level);
    const builtin = builtinClassOptionCount(listKey);
    const room = Math.max(0, limit - builtin);
    const picked = new Set(picks);
    const entries = picks.map(id => {
      const option = classOptionById(id);
      if (!option || option.kind !== kind) return { id, option: null, status: "missing" };
      if (level < definition.minLevel) return { id, option, status: "level" };
      if (!classOptionPrereqMet(option, level, picked)) return { id, option, status: "prereq" };
      return { id, option, status: "" };
    });
    const active = new Set();
    const isReady = ({ option }) => {
      const prerequisite = option.prereq?.invocation;
      return !isUserClassOptionId(prerequisite) || active.has(prerequisite);
    };
    // 一次取勾選順序中最早且前置已生效的祈喚。超額的前置不會讓後置生效。
    while (active.size < room) {
      const next = entries.find(entry => !entry.status && isReady(entry));
      if (!next) break;
      next.status = "ok";
      active.add(next.id);
    }
    for (const entry of entries) {
      if (!entry.status) entry.status = isReady(entry) ? "over" : "prereq";
    }
    const effective = entries.filter(entry => entry.status === "ok").map(entry => entry.option);
    const counted = entries.filter(entry => entry.status === "ok" || entry.status === "over").length;
    return { listKey, kind, level, limit, builtin, entries, effective, counted };
  }
  // 生效的作品（快取到這一輪事件結束；內建的勾選改了也會在下一輪重算）。
  function activeClassOptions(listKey) {
    if (!session.classOptionCache) {
      session.classOptionCache = Object.fromEntries(Object.keys(CLASS_OPTION_LISTS).map(key => [key, classOptionListState(key).effective]));
      Promise.resolve().then(() => { session.classOptionCache = null; });
    }
    return session.classOptionCache[listKey] || [];
  }

  /** 職業頁的計數「已選 N／M」：N 是內建＋自訂（生效與超過數量的），M 是上限。 */
  function getClassOptionCount(listKey) {
    const listState = classOptionListState(listKey);
    return { selected: listState.builtin + listState.counted, limit: listState.limit, user: listState.counted, effective: listState.effective.length };
  }

  // 勾選或取消一個自訂選項（職業頁的勾選框）；勾的時候檢查職業等級、先決條件的等級與數量（內建＋自訂）。
  // 需要的祈喚沒勾時可以勾（不生效、不算數量，所以不檢查上限）。回傳是否接受。
  function setClassOptionChecked(listKey, id, checked, { notify = true } = {}) {
    const list = session.classOptionPicks[listKey] || [];
    if (!checked) {
      session.classOptionPicks[listKey] = list.filter(item => item !== id);
      afterClassOptionChange();
      return true;
    }
    if (list.includes(id)) return true;
    const option = classOptionById(id);
    const kind = CLASS_OPTION_LISTS[listKey];
    const next = [...list, id];
    const listState = classOptionListState(listKey, next);
    if (!option || option.kind !== kind || listState.level < CLASS_OPTION_KINDS[kind].minLevel || !classOptionLevelMet(option, listState.level)) return false;
    if (listState.entries[list.length].status === "over") {
      if (notify) globalScope.AppDialog?.notify(`目前等級的${listKey === "invocations" ? "魔能祈喚" : "超魔法"}已達可選數量（${listState.limit} 個）。如需更換，請先取消一個。`, { tone: "info" });
      return false;
    }
    session.classOptionPicks[listKey] = next;
    afterClassOptionChange();
    return true;
  }

  // 勾選改了：給予、法術、職業頁的卡片與計數、提醒、存檔、跑團。
  function afterClassOptionChange() {
    session.classOptionCache = null;
    invalidateGrants();
    globalScope.renderUserClassOptionViews?.();
    globalScope.refreshFeatDerivedEffects?.();
    globalScope.syncOriginAndSubclassDerivedSpellRows?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.scheduleSaveAllFields?.();
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
  }

  // 卡片的說明（名稱換成文字）、先決條件或消耗、給予與給予法術的一行。
  function appendClassOptionBody(body, option, { summary = false } = {}) {
    const meta = option.kind === "invocation" ? classOptionPrereqText(option) : "";
    if (meta) {
      const line = element("div", "feature-choice-card__meta");
      line.appendChild(element("span", "invocation-prereq", `先決條件：${meta}`));
      body.appendChild(line);
    } else if (summary && option.kind === "metamagic") {
      body.appendChild(element("div", "feature-choice-card__meta", `－消耗：${option.cost} 術法點`));
    }
    appendClassText(body, describeUserText(option.text, { ...classOptionNameContext(option.kind), work: option }));
    const extra = [];
    const grantLine = option.grants && !option.hideGrantLine ? grantsText(option.grants, [], { compact: true }) : "";
    if (grantLine) extra.push(`效果：${grantLine}`);
    if (option.spell && !option.hideSpellLine) {
      const spellName = globalScope.SpellCatalog?.getSpell?.(option.spell.id)?.nameZh || (isUserSpellId(option.spell.id) ? "找不到的自創法術" : option.spell.id);
      const usage = option.spell.use === "resource" ? spellPaymentText(option.spell) : CLASS_OPTION_SPELL_USES[option.spell.use];
      extra.push(`法術：${spellName}（${usage}${option.spell.allowSlots ? "，或改用法術位" : ""}）`);
    }
    if (extra.length) body.appendChild(element("p", "user-grant-line user-class-option__grants", extra.join("。")));
  }

  const CLASS_OPTION_STATUS_TAGS = Object.freeze({ over: "超過數量・不生效", prereq: "先決條件不符・不生效" });

  /**
   * 職業頁「魔能祈喚選項」「超魔法選項」清單最後的自訂卡片（class-features-ui.js 重畫內建清單後呼叫）：先拿掉上一次畫的，
   * 再畫勾著的（含找不到的）與其他可以勾的作品；使用者文字一律用文字節點。回傳這份清單的狀態。
   */
  function renderClassOptionCards(listKey, output) {
    if (!output || typeof document === "undefined") return null;
    const focusedId = document.activeElement?.dataset?.userClassOption || "";
    output.querySelectorAll("[data-user-class-option-card]").forEach(item => item.remove());
    if (output.textContent.trim() === "無資料" && !output.querySelector("article")) output.textContent = "";
    const listState = classOptionListState(listKey);
    const kind = listState.kind;
    const label = CLASS_OPTION_KINDS[kind].label;
    const stored = new Map(listState.entries.map(entry => [entry.id, entry]));
    const checkbox = (id, checked, text) => {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = checked;
      input.dataset.stateTransient = "true";
      input.dataset.userClassOption = id;
      input.dataset.userClassOptionList = listKey;
      input.setAttribute("aria-label", text);
      input.addEventListener("change", () => {
        if (!setClassOptionChecked(listKey, id, input.checked)) input.checked = !input.checked;
      });
      return input;
    };
    const card = (entry, option) => {
      const article = element("article", `feature-choice-card feature-choice-card--${kind === "invocation" ? "invocation" : "metamagic"} user-class-option-card`);
      article.dataset.userClassOptionCard = entry?.id || option.id;
      const checked = Boolean(entry);
      const available = option ? listState.level >= CLASS_OPTION_KINDS[kind].minLevel && classOptionLevelMet(option, listState.level) : true;
      const input = checkbox(entry?.id || option.id, checked, option ? `選擇 ${option.name}` : `找不到的自創${label}`);
      // 勾著的不停用（可以取消）；沒勾的在職業等級或先決條件的等級不夠時停用（需要的祈喚沒勾可以先勾；數量滿了照內建：勾的時候擋）。
      input.disabled = !checked && !available;
      if (!checked && !available) {
        article.classList.add("is-unavailable");
        article.setAttribute("aria-disabled", "true");
      }
      const heading = element(kind === "invocation" ? "div" : "label", "feature-choice-card__heading");
      const name = element("strong", "", option ? option.name : `找不到的自創${label}`);
      if (kind === "invocation") {
        const checks = element("span", "feature-choice-card__checks");
        const pick = element("span", "feature-choice-card__invocation-pick");
        const holder = element("label", "inline-check-label");
        holder.appendChild(input);
        pick.appendChild(holder);
        checks.appendChild(pick);
        heading.append(checks, name);
      } else {
        heading.append(input, name);
      }
      appendEnglishName(name, option?.nameEn);
      if (option) heading.appendChild(element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
      if (entry && CLASS_OPTION_STATUS_TAGS[entry.status]) heading.appendChild(element("span", "user-subclass-option__tag", CLASS_OPTION_STATUS_TAGS[entry.status]));
      if (option && kind === "metamagic") heading.appendChild(element("span", "feature-choice-card__meta", `－消耗：${option.cost} 術法點`));
      const body = element("div", "feature-choice-card__body");
      if (option) appendClassOptionBody(body, option);
      else body.appendChild(element("p", "", `這個${label}已從資料庫刪除，不會生效，也不計入數量。取消勾選即可移除；之後用「從檔案加入房規」加回來，就會自動恢復。`));
      article.append(heading, body);
      return article;
    };
    const fragment = document.createDocumentFragment();
    classOptionsOfKind(kind).forEach(option => fragment.appendChild(card(stored.get(option.id) || null, option)));
    listState.entries.filter(entry => entry.status === "missing").forEach(entry => fragment.appendChild(card(entry, null)));
    const over = listState.entries.filter(entry => entry.status === "over");
    if (over.length) {
      const warning = element("p", "user-subclass-options__warning user-class-option__warning",
        `⚠ 目前可選 ${listState.limit} 項，但已勾選 ${listState.builtin + listState.counted} 項。最後勾選的${over.map(entry => `「${entry.option.name}」`).join("")}不會生效，請取消其中 ${over.length} 項。`);
      warning.dataset.userClassOptionCard = "warning";
      fragment.appendChild(warning);
    }
    output.appendChild(fragment);
    output.querySelectorAll("[data-user-class-option-card]").forEach(item => globalScope.BestiaryViewer?.linkCreatureNames?.(item));
    if (focusedId) output.querySelector(`input[data-user-class-option="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
    return listState;
  }

  /** 角色能力視窗上方「已選」摘要：接在內建的後面（標「自訂」，下面一行灰字列給予與法術）。只列生效的。 */
  function appendClassOptionSummary(listKey, summaryEl) {
    if (!summaryEl || typeof document === "undefined") return;
    const options = classOptionListState(listKey).effective;
    if (!options.length) return;
    let list = summaryEl.querySelector(".selection-summary-list");
    if (!list) {
      summaryEl.replaceChildren();
      list = element("div", "selection-summary-list");
      summaryEl.appendChild(list);
    }
    options.forEach(option => {
      const article = element("article", "selection-summary-card user-class-option-summary");
      const head = element("div", "selection-summary-head");
      head.append(element("strong", "selection-summary-title", option.name), element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
      appendEnglishName(head.firstChild, option.nameEn);
      const body = element("div", "selection-summary-body");
      appendClassOptionBody(body, option, { summary: true });
      article.append(head, body);
      list.appendChild(article);
    });
  }

  /** 缺項與多勾的提醒（class-features-ui.js 的 updateClassFeatureChoiceReminder 讀）：找不到的作品、超過數量。 */
  function getClassOptionIssues() {
    // 角色有這個職業才提醒（兼職預備：經 character-rules.js 的 hasCharacterClass）。
    const hasClass = classId => typeof document !== "undefined" && Boolean(globalScope.hasCharacterClass?.(classId));
    return Object.keys(CLASS_OPTION_LISTS).flatMap(listKey => {
      const kind = CLASS_OPTION_LISTS[listKey];
      if (!hasClass(CLASS_OPTION_KINDS[kind].classId)) return [];
      const listState = classOptionListState(listKey);
      const label = CLASS_OPTION_KINDS[kind].label;
      const issues = [];
      const missing = listState.entries.filter(entry => entry.status === "missing").length;
      if (missing) issues.push({ listKey, message: `有 ${missing} 個已勾選的自創${label}已從資料庫刪除，請取消勾選。` });
      const over = listState.entries.filter(entry => entry.status === "over").length;
      if (over) issues.push({ listKey, message: `${label}：已勾選 ${listState.builtin + listState.counted} 項，超過目前可選的 ${listState.limit} 項，請取消 ${over} 項。` });
      return issues;
    });
  }

  /** 效果來源（character-rules.js 的 getActiveEffectSources() 讀）：生效的自訂魔能祈喚的給予，kind: invocation。 */
  function getActiveClassOptionEffectSources({ includeStates = false } = {}) {
    return activeClassOptions("invocations").flatMap(option => {
      const source = { kind: "invocation", id: option.id, label: option.name };
      const sources = includeStates ? stateEffectSources(option, source) : [];
      if (option.grants) sources.push({ source, effects: resolveGrants(option.grants, {}), picks: {}, masteries: [] });
      return sources;
    });
  }

  /** 給予法術（spell-sources.js 讀）：[{ id, name, spellId, use }]，只有生效的。 */
  function getActiveClassOptionSpells() {
    return activeClassOptions("invocations").filter(option => option.spell)
      .map(({ id, name, spell }) => ({ id, name, key: `invocation-${id}-${spell.id}`, spellId: spell.id, use: spell.use,
        ...(spell.resourceKey ? { resourceKey: spell.resourceKey, resourceCost: spell.resourceCost } : {}),
        ...(spell.allowSlots !== undefined ? { allowSlots: spell.allowSlots } : {}) }));
  }

  /** PDF 與其他顯示：生效的作品名稱（照勾選先後）。 */
  function getActiveClassOptionNames(listKey) {
    return activeClassOptions(listKey).map(option => option.name);
  }

  /** 角色卡詳頁沿用跑團的數值填空（骰式也是目前會擲的）。只給作品說明和消耗，不附上自動效果摘要。 */
  function getActiveClassOptionDetails(listKey) {
    return activeClassOptions(listKey).map(option => ({
      id: option.id, name: option.name, text: getClassOptionTabletopText(option.id), cost: option.cost,
      dice: option.dice && currentDiceText(option.dice, { ...classOptionNameContext(option.kind), work: option })
    }));
  }
  // 目前角色會擲的骰式；算不出來時是作者寫的骰式。
  function currentDiceText(template, context) {
    const parsed = parseDiceTemplate(template, context);
    const resolved = parsed.ok ? resolveDiceTemplate(parsed.terms, getUserTextValues(context)) : null;
    return resolved?.ok ? resolved.expression : describeDiceText(template, context);
  }

  /** 跑團「超魔法」區（tabletop-actions.js）：生效的自訂超魔法 { id, name, cost, dice, text }。 */
  function getActiveMetamagicOptions() {
    return activeClassOptions("metamagic").map(option => ({ id: option.id, name: option.name, cost: option.cost, dice: option.dice || "", text: option.text,
      ...(option.resolution ? { resolution: copyState(option.resolution) } : {}) }));
  }

  /** 自訂職業選項的說明，數值填空成目前的數字。找不到時是空字串。 */
  function getClassOptionTabletopText(optionId) {
    const option = classOptionById(optionId);
    if (!option) return "";
    const context = { ...classOptionNameContext(option.kind), work: option };
    return substituteUserText(option.text, getUserTextValues(context), context);
  }

  /** 自訂超魔法的說明（跑團）：同上，骰式可點。 */
  function renderClassOptionTabletopText(target, optionId) {
    const option = classOptionById(optionId);
    if (!option || !target) return;
    const text = getClassOptionTabletopText(optionId);
    if (globalScope.TabletopMode?.appendCustomDiceText) globalScope.TabletopMode.appendCustomDiceText(target, text, option.name);
    else target.textContent = text;
  }

  /**
   * 跑團按鈕（action-panel.js 的 getSelectedInvocationEntries 接在內建祈喚後面）：生效的自訂魔能祈喚的 actions，key 是 <作品 ID>-a<n>。
   * 說明是祈喚說明（跑團顯示時數值填空），有骰式時說明區多一個擲骰按鈕；不扣資源（同內建祈喚）。
   */
  function getClassOptionActionEntries(mode, sourceLabel = "魔能祈喚") {
    return activeClassOptions("invocations").flatMap(option => (option.actions || []).filter(action => action.mode === mode).map(action => {
      const current = resolveActionUpgrades(action, characterClassLevel("warlock"), option.text);
      return {
        key: `${option.id}-a${action.n}`, label: current.label, source: sourceLabel,
        description: effectPlain(current, { describe: true, work: option }), userContent: true, userText: current.text, dice: current.dice,
        ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
        userClassOption: option.id, dynamic: true
      };
    }));
  }

  /** 跑團提示（自訂魔能祈喚的 hint，接在自訂專長後面）：{ label, detail, group? }。 */
  function getClassOptionHintEntries(panel) {
    return activeClassOptions("invocations").flatMap(option =>
      plainHintEntries(option, panel, { context: { ...classOptionNameContext(option.kind), work: option } }));
  }

  // 換職業時的記憶（class-features-ui.js 的職業選項記憶）：這個職業的清單；還原時只收作品 ID。
  function getClassOptionPicksFor(classId) {
    const listKey = Object.keys(CLASS_OPTION_LISTS).find(key => CLASS_OPTION_KINDS[CLASS_OPTION_LISTS[key]].classId === classId);
    return listKey ? [...(session.classOptionPicks[listKey] || [])] : [];
  }
  function setClassOptionPicksFor(classId, ids) {
    const listKey = Object.keys(CLASS_OPTION_LISTS).find(key => CLASS_OPTION_KINDS[CLASS_OPTION_LISTS[key]].classId === classId);
    if (!listKey) return;
    session.classOptionPicks[listKey] = [...new Set((Array.isArray(ids) ? ids : []).filter(isUserClassOptionId))];
    session.classOptionCache = null;
    invalidateGrants();
  }

  // ── 選項庫（optionLibraries，21.37）：角色卡上的勾選、生效、說明與畫面 ──
  // 角色勾的存在 libraryPicks（__userClassOptions.libraries）：{ 庫 ID: [選取 ID…] }（照勾選先後；可以重複選的第 2 次起是 <選項 ID>@<k>）。
  // 每一次的玩家選（給予法術、備註 note）存在 subclassPicks[選取 ID]（和子職、種族同一個 __userContentPicks）。
  // 庫掛的位置不符合角色時不出現、不生效；掛的位置找不到、這台裝置沒有這個庫時勾選照留（15.5）。
  const optionLibraryById = id => (session.state.optionLibraries || []).find(library => library.id === id) || null;
  // 庫的資源、選項和給予法術共用庫 ID 前綴，不需改寫角色的選擇或來源鍵。
  function isRaceLibrarySource(key) {
    const id = String(key || "").split("-").slice(0, 3).join("-");
    return isOptionLibraryId(id) && optionLibraryById(id)?.attach.kind === "race";
  }
  const availableInTabletop = ({ library }) => library.attach.kind !== "race" || !globalScope.TabletopMode?.getDruidForm?.();
  const libraryOptionId = (library, option) => `${library.id}-o${option.n}`;
  function parseLibraryPickId(pickId) {
    const match = LIBRARY_PICK_ID_PATTERN.exec(String(pickId || ""));
    return match ? { libraryId: match[1], n: Number(match[2]), k: match[3] ? Number(match[3]) : 1, optionId: `${match[1]}-o${match[2]}` } : null;
  }
  const libraryPickIdOf = (optionId, k) => k > 1 ? `${optionId}@${k}` : optionId;
  // 十二個職業（照職業內容檔的順序；選單、找子職用）。
  const libraryClassIds = () => Object.keys(classStores().rules || {});

  // 掛的位置：{ status: ok|missing|unsupported, kind, classId?, name（對象名稱）, label（「契術師」「子職「鏽紋劍士」」）, user? }。
  function libraryAttachInfo(library) {
    const attach = library?.attach || {};
    if (!OPTION_LIBRARY_ATTACH_KINDS.includes(attach.kind) || attach.kind === "multiclass") return { status: "unsupported", kind: attach.kind };
    if (attach.kind === "class") {
      const rules = globalScope.getClassRules?.(attach.id);
      return rules ? { status: "ok", kind: "class", classId: attach.id, name: rules.name, label: rules.name, user: isUserClassId(attach.id) }
        : { status: "missing", kind: "class", name: attach.id };
    }
    if (attach.kind === "subclass") {
      for (const classId of libraryClassIds()) {
        const found = (globalScope.getClassRules?.(classId)?.subclasses || []).find(item => item.id === attach.id);
        if (found) return { status: "ok", kind: "subclass", classId, name: found.name, label: `子職「${found.name}」`, user: isUserSubclassId(attach.id) };
      }
      return { status: "missing", kind: "subclass", name: attach.id };
    }
    if (attach.kind === "feat") {
      const custom = session.state.feats.find(feat => feat.id === attach.id);
      if (!globalScope.getFeatRules?.(attach.id)) return { status: "missing", kind: "feat", name: attach.id };
      const name = custom?.name || globalScope.getFeatName?.(attach.id) || attach.id;
      return { status: "ok", kind: "feat", name, label: `專長「${name}」`, user: Boolean(custom) };
    }
    const race = globalScope.getRaceRules?.(attach.id);
    return race ? { status: "ok", kind: "race", name: race.name, label: `種族「${race.name}」`, user: isUserRaceId(attach.id) }
      : { status: "missing", kind: "race", name: attach.id };
  }
  // 找不到時的對象說明（總覽）：「（自訂種族）」。
  function libraryMissingTargetText(library) {
    const attach = library.attach || {};
    const kindText = { subclass: "子職", feat: "專長", race: "種族", class: "職業" }[attach.kind] || "";
    return `（${/^user-/u.test(attach.id || "") ? "自創" : ""}${kindText}）`;
  }

  // 角色符不符合掛的位置：{ level（數量照這個等級）, classId? }；不符合時 null。兼職預備：職業與等級一律經 getCharacterClassEntries。
  function libraryAppliesTo(library, classEntries) {
    const attach = library.attach || {};
    if (attach.kind === "class" || attach.kind === "subclass") {
      const entries = classEntries || globalScope.getCharacterClassEntries?.() || [];
      const entry = entries.find(item => {
        if (item.missing) return false;
        if (attach.kind === "class") return item.classId === attach.id;
        const rules = item.subclassId && item.subclassId === attach.id ? globalScope.getClassRules?.(item.classId) : null;
        return rules && item.level >= rules.subclassLevel;
      });
      return entry ? { level: entry.level, classId: entry.classId } : null;
    }
    if (typeof document === "undefined") return null;
    if (attach.kind === "feat") {
      const has = (globalScope.getFeatUsageEntries?.() || []).some(entry => entry.usable && entry.value === attach.id);
      return has ? { level: Math.max(Number(globalScope.getCharacterTotalLevel?.()) || 0, 1) } : null;
    }
    if (attach.kind === "race") {
      return attach.id && document.getElementById("race")?.value === attach.id && globalScope.getRaceRules?.(attach.id) ? { level: characterLevelForRace() } : null;
    }
    return null;
  }
  // 這一級能選幾個（掛專長是固定的）。
  function libraryPickLimit(library, level) {
    if (Number.isInteger(library.picks)) return library.picks;
    let value = 0;
    (library.picks || []).forEach(row => { if (row.level <= level) value = row.value; });
    return value;
  }
  // 第一個能選的等級（「3 級起可以選擇」）；沒有時 0。
  const libraryFirstLevel = library => Array.isArray(library.picks) ? (library.picks.find(row => row.value > 0)?.level || 0) : 1;

  // 數值填空的名稱：掛職業、子職照那個職業（{職業等級}、特性表欄位），加上掛的自訂子職的等級表與庫自己的等級欄；掛專長、種族只有庫的等級欄（照角色等級）。
  // level 省略時讀角色目前的等級（不符合掛的位置時各名稱沒有值）；draftTable 是編輯視窗正在改的等級欄。
  function libraryNameContext(library, level, draftTable = null, draftAttach = null) {
    const source = draftAttach ? { ...library, attach: draftAttach } : library;
    const ownTable = draftTable || source.table || [];
    const info = libraryAttachInfo(source);
    const attached = source.attach?.kind === "subclass" ? subclassById(source.attach.id) : null;
    const table = [...(attached?.table || []), ...ownTable];
    const atLevel = level === undefined ? (libraryAppliesTo(source)?.level ?? null) : level;
    const classId = info.classId || attached?.class;
    if (classId) return { ...subclassNameContext(classId, table, atLevel), work: library,
      formulaTable: UserFormulaLinks.optionFormulaTable(ownTable, attached?.table) };
    const names = {};
    const values = {};
    table.forEach(column => {
      if (!column?.label || !Array.isArray(column.values) || !column.values.length || !column.kind) return;
      names[column.label] = { word: column.label, kind: column.kind === "number" ? "number" : "dice", max: tableColumnMax(column), group: "table" };
      values[column.label] = atLevel ? tableValueAt(column, atLevel) : null;
    });
    const missingSubclass = source.attach?.kind === "subclass" && isUserSubclassId(source.attach.id);
    return { names, values, classTitle: "", work: library, missingSubclass };
  }

  // 先決條件：等級（照掛的位置的等級）與同庫的另一個選項（勾著而且它自己的條件也成立，最多往下看 4 層）。
  function libraryPrereqMet(library, option, level, picks, depth = 0) {
    if (!option.prereq) return true;
    if (option.prereq.level && level < option.prereq.level) return false;
    if (option.prereq.option === undefined) return true;
    const other = library.options.find(item => item.n === option.prereq.option);
    return Boolean(other) && depth < 4 && picks.some(pickId => parseLibraryPickId(pickId)?.n === other.n) && libraryPrereqMet(library, other, level, picks, depth + 1);
  }
  const libraryLevelMet = (option, level) => !option.prereq?.level || level >= option.prereq.level;

  /**
   * 一個庫在角色身上的狀態：{ library, applies, level, limit, entries: [{ pickId, n, k, option, status, ordinal }], counted, effective }；
   * status：ok 生效、over 超過數量、prereq 先決條件不符、norepeat 不能重複選（第 2 次起）、missing 選項找不到。ordinal 是這個選項的第幾次（照先後）。
   */
  function libraryState(library) {
    const applies = libraryAppliesTo(library);
    const level = applies?.level || 0;
    const limit = applies ? libraryPickLimit(library, level) : 0;
    const picks = session.libraryPicks[library.id] || [];
    const seen = new Map();
    let room = limit;
    const entries = picks.map(pickId => {
      const parsed = parseLibraryPickId(pickId);
      const option = parsed ? library.options.find(item => item.n === parsed.n) || null : null;
      const ordinal = (seen.get(parsed?.n) || 0) + 1;
      seen.set(parsed?.n, ordinal);
      const base = { pickId, n: parsed?.n || 0, k: parsed?.k || 1, option, ordinal };
      if (!option) return { ...base, status: "missing" };
      if (ordinal > 1 && !option.repeatable) return { ...base, status: "norepeat" };
      if (!applies || !libraryPrereqMet(library, option, level, picks)) return { ...base, status: "prereq" };
      if (room > 0) {
        room -= 1;
        return { ...base, status: "ok" };
      }
      return { ...base, status: "over" };
    });
    const effective = entries.filter(entry => entry.status === "ok");
    return { library, applies, level, limit, entries, effective, counted: entries.filter(entry => entry.status === "ok" || entry.status === "over").length };
  }
  // 角色身上有作用的庫（符合掛的位置）的狀態，快取到這一輪事件結束。
  function activeLibraryStates() {
    if (!session.libraryStateCache) {
      session.libraryStateCache = (session.state.optionLibraries || []).map(libraryState).filter(item => item.applies);
      Promise.resolve().then(() => { session.libraryStateCache = null; });
    }
    return session.libraryStateCache;
  }
  // 生效的選項（同一個選項重複選只算一次），給效果與跑團提示：[{ library, option, entries, level, classId }]。
  function effectiveLibraryOptions() {
    return activeLibraryStates().flatMap(item => {
      const byOption = new Map();
      item.effective.forEach(entry => {
        if (!byOption.has(entry.n)) byOption.set(entry.n, { library: item.library, option: entry.option, entries: [], level: item.level, classId: item.applies.classId });
        byOption.get(entry.n).entries.push(entry);
      });
      return [...byOption.values()];
    });
  }

  /** 存檔用：libraries（只寫有勾的庫）。 */
  const getLibraryPicksState = () => copyState(Object.fromEntries(Object.entries(session.libraryPicks).filter(([, list]) => list.length)));
  function setLibraryPicksState(value) {
    session.libraryPicks = {};
    if (isPlainObject(value)) Object.entries(value).forEach(([libraryId, list]) => {
      if (isOptionLibraryId(libraryId) && Array.isArray(list)) session.libraryPicks[libraryId] = list.filter(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId);
    });
    session.libraryStateCache = null;
  }
  const LIBRARY_PICKS_MAX_LIBRARIES = 20;
  // 匯入檢查：{ 庫 ID: [選取 ID…] }，選取 ID 屬於那個庫、不重複、每庫最多 30 個。
  function isValidLibraryPicks(value) {
    if (!isPlainObject(value) || Object.keys(value).length > LIBRARY_PICKS_MAX_LIBRARIES) return false;
    return Object.entries(value).every(([libraryId, list]) => isOptionLibraryId(libraryId) && Array.isArray(list) && list.length <= OPTION_LIBRARY_LIMITS.picksMax
      && list.every(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId) && new Set(list).size === list.length);
  }

  // 勾選改了：給予、法術、職業頁與種族頁、專長方框、提醒、存檔、跑團。
  function afterLibraryChange() {
    session.libraryStateCache = null;
    invalidateGrants();
    globalScope.renderOptionLibraryViews?.();
    globalScope.refreshFeatDerivedEffects?.();
    globalScope.syncOriginAndSubclassDerivedSpellRows?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.scheduleSaveAllFields?.();
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
  }

  // 新的一次的編號：第 1 次是選項 ID；已經有時用最小沒用過的 k（2～30）。
  function nextLibraryPickId(library, option) {
    const optionId = libraryOptionId(library, option);
    const used = new Set((session.libraryPicks[library.id] || []).map(parseLibraryPickId).filter(parsed => parsed?.n === option.n).map(parsed => parsed.k));
    for (let k = 1; k <= OPTION_LIBRARY_LIMITS.picksMax; k += 1) if (!used.has(k)) return libraryPickIdOf(optionId, k);
    return null;
  }
  /** 勾一個選項（或可以重複選的「再選一次」）；回傳是否接受。等級不夠不能勾；到上限時提示、不勾（先決選項沒勾時可以先勾：不生效、不算數量）。 */
  function addLibraryPick(libraryId, n, { notify = true } = {}) {
    const library = optionLibraryById(libraryId);
    const option = library?.options.find(item => item.n === n);
    if (!library || !option || globalScope.SHARE_MODE === true) return false;
    const current = libraryState(library);
    if (!current.applies || !libraryLevelMet(option, current.level)) return false;
    const list = session.libraryPicks[library.id] || [];
    const has = list.some(pickId => parseLibraryPickId(pickId)?.n === n);
    if (has && !option.repeatable) return true;
    if (libraryPrereqMet(library, option, current.level, list) && current.effective.length >= current.limit) {
      if (notify) {
        globalScope.AppDialog?.notify(current.limit ? `已達可選數量（${current.limit} 個）。如需更換，請先取消一個選項。` : `${libraryFirstLevel(library)} 級起才能選擇。`, { tone: "info" });
      }
      return false;
    }
    const pickId = nextLibraryPickId(library, option);
    if (!pickId) return false;
    session.libraryPicks[library.id] = [...list, pickId];
    afterLibraryChange();
    return true;
  }
  /** 取消一次（連同那一次的玩家選）。 */
  function removeLibraryPick(libraryId, pickId) {
    const list = session.libraryPicks[libraryId] || [];
    if (!list.includes(pickId) || globalScope.SHARE_MODE === true) return false;
    session.libraryPicks[libraryId] = list.filter(item => item !== pickId);
    if (!session.libraryPicks[libraryId].length) delete session.libraryPicks[libraryId];
    delete session.subclassPicks[pickId];
    afterLibraryChange();
    return true;
  }
  /** 取消這個選項的每一次。 */
  function removeLibraryOption(libraryId, n) {
    const list = session.libraryPicks[libraryId] || [];
    const removed = list.filter(pickId => parseLibraryPickId(pickId)?.n === n);
    if (!removed.length || globalScope.SHARE_MODE === true) return false;
    session.libraryPicks[libraryId] = list.filter(pickId => !removed.includes(pickId));
    if (!session.libraryPicks[libraryId].length) delete session.libraryPicks[libraryId];
    removed.forEach(pickId => { delete session.subclassPicks[pickId]; });
    afterLibraryChange();
    return true;
  }
  // 每一次的玩家選（備註、給予法術）：存進 subclassPicks[選取 ID]。
  function setLibraryPickValue(pickId, key, value) {
    if (globalScope.SHARE_MODE === true) return;
    const picks = { ...(session.subclassPicks[pickId] || {}) };
    if (value) picks[key] = [value];
    else delete picks[key];
    if (Object.keys(picks).length) session.subclassPicks[pickId] = picks;
    else delete session.subclassPicks[pickId];
    afterLibraryChange();
  }

  // 「使用」扣的資源：{ key, label, points } 或 null（找不到）。資源 key：庫 <庫 ID>-r、職業資源 key、子職能力 <子職 ID>-f<n>-r。
  function librarySpendTarget(library) {
    const spend = library.spend;
    if (!spend) return null;
    if (spend.from === "library") return library.resource ? { key: `${library.id}-r`, label: library.resource.label, points: library.resource.pool === true } : null;
    const info = libraryAttachInfo(library);
    if (spend.from === "class") return info.classId ? classSubclassResource(info.classId, spend.key) : null;
    if (spend.from === "feature" && library.attach?.kind === "subclass") {
      const subclass = subclassById(library.attach.id);
      const feature = subclass?.features.find(item => item.n === spend.n);
      return feature?.name && feature.resource ? { key: `${subclass.id}-f${feature.n}-r`, label: feature.resource.label || feature.name, points: feature.resource.pool === true } : null;
    }
    return null;
  }
  const RESOURCE_RECOVER_TEXT = Object.freeze({ all: "短休或長休後全部恢復", one: "短休恢復 1 次，長休後全部恢復", long: "長休後全部恢復", none: "不會自動恢復" });
  function libraryRecoverKey(resource) {
    if (resource.recover.long === 0) return "none";
    return resource.recover.short === "all" ? "all" : resource.recover.short === 1 ? "one" : "long";
  }
  // 資源的次數（character-rules.js 的 getCharacterResourceSpecs 也經 getOptionLibraryResourceSpecs 照這個算）。
  function libraryResourceMax(library, level, proficiency, abilityModifierOf, formulaValues) {
    const uses = library.resource?.uses;
    if (!uses) return 0;
    const column = (library.table || []).find(item => item.n === uses.column);
    const context = uses.kind === "formula"
      ? { owner: library, values: { ...formulaValues, ...libraryNameContext(library, level).values, 熟練: proficiency } } : undefined;
    return globalScope.getUserResourceMaximum(uses, level, proficiency, abilityModifierOf, column ? tableValueAt(column, level) : undefined, context);
  }
  /**
   * 次數資源（character-rules.js 的 getCharacterResourceSpecs 讀）：角色身上有作用的庫的資源
   * [{ key, label, maximum, points, shortRest, longRest, note }]；次數 0 的不列（等級表還沒有值）。
   */
  function getOptionLibraryResourceSpecs({ proficiency = 2, abilityModifierOf = () => 0, formulaValues } = {}) {
    return activeLibraryStates().filter(item => item.library.resource).flatMap(item => {
      const resource = item.library.resource;
      const maximum = libraryResourceMax(item.library, item.level, proficiency, abilityModifierOf, formulaValues);
      if (!(maximum >= 1)) return [];
      const recover = libraryRecoverKey(resource);
      return [{ key: `${item.library.id}-r`, label: resource.label, maximum, points: resource.pool === true,
        shortRest: resource.recover.short === 0 ? null : resource.recover.short, longRest: recover === "none" ? 0 : "all", note: `${RESOURCE_RECOVER_TEXT[recover]}。` }];
    });
  }

  // 說明下面的幾行：給予、法術、使用。
  function libraryOptionExtraLines(library, option, context) {
    const lines = [];
    const grantLine = option.grants && !option.hideGrantLine ? grantsText(option.grants, [], { compact: true }) : "";
    if (grantLine) lines.push(["效果", grantLine]);
    const spellLine = option.hideSpellLine ? "" : grantedSpellsText(option, library);
    if (spellLine) lines.push(["法術", spellLine]);
    const use = libraryUseText(library, option.use, context);
    if (use) lines.push(["使用", use]);
    return lines;
  }
  // 「扣 1 次印記之力・擲 1d6」；沒有時空字串。
  function libraryUseText(library, use, context = null) {
    if (!use) return "";
    const target = librarySpendTarget(library);
    const parts = [];
    if (use.cost) parts.push(target ? `扣 ${use.cost} ${target.points ? "點" : "次"}${target.label}` : "找不到要扣的資源");
    if (use.dice) parts.push(`擲 ${resolveLibraryDice(library, use.dice, context) || describeDiceText(use.dice, context || libraryNameContext(library))}`);
    return parts.join("・");
  }
  // 骰式在目前等級的寫法（1d6）；名稱沒有值時空字串。
  function resolveLibraryDice(library, template, context = null) {
    const ctx = context || libraryNameContext(library);
    const parsed = parseDiceTemplate(template, ctx);
    if (!parsed.ok) return "";
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(ctx));
    return resolved.ok ? resolved.expression : "";
  }
  // 先決條件的文字：「11 級・灼熱烙印」。
  function libraryPrereqText(library, option) {
    const parts = [];
    if (option.prereq?.level) parts.push(`${option.prereq.level} 級`);
    if (option.prereq?.option !== undefined) parts.push(library.options.find(item => item.n === option.prereq.option)?.name || "找不到的選項");
    return parts.join("・");
  }
  const libraryNoteOf = pickId => Array.isArray(session.subclassPicks[pickId]?.note) ? session.subclassPicks[pickId].note[0] || "" : "";
  // 已選的名稱（照勾選先後）：有備註「灼熱烙印（火焰箭）」；沒有備註的同一個選項合成「灼熱烙印 ×2」。
  function libraryPickNames(effective) {
    const names = [];
    const merged = new Map();
    effective.forEach(entry => {
      const note = libraryNoteOf(entry.pickId);
      if (note) {
        names.push(`${entry.option.name}（${note}）`);
        return;
      }
      if (merged.has(entry.n)) {
        const slot = merged.get(entry.n);
        slot.count += 1;
        names[slot.index] = `${entry.option.name} ×${slot.count}`;
        return;
      }
      merged.set(entry.n, { index: names.length, count: 1 });
      names.push(entry.option.name);
    });
    return names;
  }

  const LIBRARY_STATUS_TAGS = Object.freeze({ over: "超過數量・不生效", prereq: "先決條件不符・不生效", norepeat: "不能重複選・不生效" });
  const libraryTag = (text, tone = "warn") => element("span", `option-library-tag option-library-tag--${tone}`, text);
  const libraryCountText = current => current.limit ? `已選 ${current.counted}／${current.limit}`
    : current.applies ? `${libraryFirstLevel(current.library)} 級起可以選擇` : "";

  /**
   * 角色卡上的一個庫（職業與子職的頁籤、種族頁、專長方框共用）：介紹、已選摘要、資源、清單標題「庫名選項 已選 N／M」與每個選項的卡片。
   * compact（專長方框）：選項收合成名稱一行，點名稱展開；heading 是區塊標題的標籤（種族頁、專長方框），沒有時用可收合的清單（頁籤）。
   * 使用者文字一律用文字節點。
   */
  function renderOptionLibraryBlock(container, libraryId, { compact = false, heading = "", ownerTitle = false } = {}) {
    if (!container || typeof document === "undefined") return null;
    const library = optionLibraryById(libraryId);
    container.replaceChildren();
    if (!library) return null;
    const current = libraryState(library);
    const share = globalScope.SHARE_MODE === true;
    const context = libraryNameContext(library);
    const root = element("div", `option-library${compact ? " option-library--compact" : ""}`);
    root.dataset.optionLibrary = library.id;
    // 掛子職的庫：標題是庫名，右邊灰字所屬子職（不放職業大標題）。
    if (ownerTitle) {
      const title = element("h3", "option-library__title option-library__title--owner");
      title.append(element("span", "option-library__name", library.name), element("span", "option-library__owner", `（${libraryAttachInfo(library).name || ""}）`));
      appendEnglishName(title.firstChild, library.nameEn);
      root.appendChild(title);
    }
    const countClass = current.counted > current.limit ? "feature-choice-count option-library__count option-library__count--over" : "feature-choice-count option-library__count";
    if (heading) {
      const title = element(heading, "option-library__title");
      title.append(element("span", "option-library__name", library.name), element("span", countClass, libraryCountText(current)));
      appendEnglishName(title.firstChild, library.nameEn);
      root.appendChild(title);
    }
    if (library.intro) root.appendChild(element("p", "option-library__intro", library.intro));
    if (!compact && !heading) {
      const names = libraryPickNames(current.effective);
      const summary = element("div", "selection-summary option-library__summary");
      if (names.length) summary.append(element("strong", "", "已選："), document.createTextNode(names.join("、")));
      else summary.textContent = `尚未勾選${library.name}`;
      root.appendChild(summary);
    }
    if (library.resource && current.applies) {
      // 熟練加值看總等級（兼職預備；單職業時等於這個職業的等級）。
      const proficiency = library.resource.uses.kind === "formula" ? getUserTextValues().熟練
        : Number(globalScope.calculateProficiencyBonus?.(Math.max(Number(globalScope.getCharacterTotalLevel?.()) || 0, 1))) || 2;
      const maximum = libraryResourceMax(library, current.level, proficiency, ability => abilityModifier(ability) ?? 0);
      const line = element("p", "option-library__resource");
      line.append(element("strong", "", library.resource.label), document.createTextNode(maximum === null
        ? " 無法計算上限" : ` ${maximum} ${library.resource.pool ? "點" : "次"}（${RESOURCE_RECOVER_TEXT[libraryRecoverKey(library.resource)]}）`));
      root.appendChild(line);
    }
    let listParent = root;
    if (!heading) {
      const disclosure = element("details", "feature-choice-disclosure option-library__disclosure");
      disclosure.open = true;
      const summary = element("summary", "", `${library.name}選項`);
      if (!ownerTitle) appendEnglishName(summary, library.nameEn);
      summary.tabIndex = 0;
      summary.appendChild(element("span", countClass, libraryCountText(current)));
      disclosure.appendChild(summary);
      root.appendChild(disclosure);
      listParent = disclosure;
    }
    const list = element("div", "option-library__options");
    if (share) list.appendChild(element("p", "user-content-note option-library__share-note", "這裡只顯示這個角色已勾選的選項。"));
    const byOption = new Map();
    current.entries.forEach(entry => {
      if (!byOption.has(entry.n)) byOption.set(entry.n, []);
      byOption.get(entry.n).push(entry);
    });
    const limitReached = current.effective.length >= current.limit;
    library.options.forEach(option => {
      const entries = byOption.get(option.n) || [];
      if (share && !entries.length) return;
      list.appendChild(libraryOptionCard(library, option, entries, current, { compact, context, limitReached }));
    });
    // 找不到的選項：合成一張卡，每一次一列。
    const missing = current.entries.filter(entry => entry.status === "missing");
    if (missing.length) {
      const article = element("article", "feature-choice-card option-library-card option-library-card--missing is-checked");
      const head = element("div", "feature-choice-card__heading option-library-card__heading");
      head.appendChild(element("strong", "option-library-card__name", "找不到的選項"));
      article.append(head, element("p", "option-library-card__note", "這個選項已從選項庫刪除，不會生效，也不計入數量。取消勾選即可移除。"));
      missing.forEach((entry, index) => {
        const row = element("label", "option-library-instance option-library-instance__check");
        const input = libraryCheckbox(true, "找不到的選項");
        input.disabled = share;
        input.addEventListener("change", () => { if (!input.checked) removeLibraryPick(library.id, entry.pickId); });
        row.append(input, element("span", "", missing.length > 1 ? `第 ${index + 1} 筆` : "已勾選"));
        article.appendChild(row);
      });
      list.appendChild(article);
    }
    const over = current.entries.filter(entry => entry.status === "over");
    if (over.length) {
      list.appendChild(element("p", "option-library__warning",
        `⚠ 目前可選 ${current.limit} 項，但已勾選 ${current.counted} 項。最後勾選的${[...new Set(over.map(entry => `「${entry.option.name}」`))].join("")}不會生效，請取消其中 ${over.length} 項。`));
    }
    listParent.appendChild(list);
    container.appendChild(root);
    globalScope.BestiaryViewer?.linkCreatureNames?.(root);
    return current;
  }
  function libraryCheckbox(checked, label) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.stateTransient = "true";
    input.setAttribute("aria-label", label);
    return input;
  }
  // 一個選項的卡片：標題列（勾選框、名稱、小標、先決條件）、說明與給予、每一次的列（可以重複選，或有每一次的玩家選時）、「＋再選一次」。
  function libraryOptionCard(library, option, entries, current, { compact, context, limitReached }) {
    const share = globalScope.SHARE_MODE === true;
    const article = element("article", `feature-choice-card option-library-card${entries.length ? " is-checked" : ""}`);
    article.dataset.libraryOption = libraryOptionId(library, option);
    const levelOk = Boolean(current.applies) && libraryLevelMet(option, current.level);
    const head = element("div", "feature-choice-card__heading option-library-card__heading");
    const input = libraryCheckbox(entries.length > 0, `選擇 ${option.name}`);
    input.dataset.libraryOptionCheck = libraryOptionId(library, option);
    input.disabled = share || (!entries.length && !levelOk);
    if (!entries.length && !levelOk) {
      article.classList.add("is-unavailable");
      article.setAttribute("aria-disabled", "true");
    }
    input.addEventListener("change", async () => {
      if (input.checked) {
        if (!addLibraryPick(library.id, option.n)) input.checked = false;
        return;
      }
      if (entries.length > 1) {
        const decision = await globalScope.AppDialog.requestDecision({
          title: `取消全部 ${entries.length} 次「${option.name}」？`, message: "每一次選擇的內容也會一併刪除。",
          actions: [{ label: "取消", value: false }, { label: "全部取消", intent: "danger", value: true }]
        });
        if (decision !== true) {
          input.checked = true;
          return;
        }
      }
      removeLibraryOption(library.id, option.n);
    });
    const check = element("label", "inline-check-label option-library-card__check");
    check.appendChild(input);
    const name = element(compact ? "button" : "strong", compact ? "option-library-card__toggle" : "option-library-card__name", option.name);
    head.append(check, name);
    if (option.repeatable) head.appendChild(libraryTag("可重複", "plain"));
    if (share) head.appendChild(element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
    // 整張卡的狀態：先決條件（每一次一起）；只能選一次的選項，狀態也標在卡上。
    const cardStatus = entries.some(entry => entry.status === "prereq") ? "prereq"
      : !option.repeatable && entries[0] && LIBRARY_STATUS_TAGS[entries[0].status] ? entries[0].status : "";
    if (cardStatus) head.appendChild(libraryTag(LIBRARY_STATUS_TAGS[cardStatus]));
    if (option.repeatable && entries.length) head.appendChild(element("span", "option-library-card__times", compact ? `×${entries.length}` : `已選 ${entries.length} 次`));
    const prereqText = libraryPrereqText(library, option);
    if (prereqText) head.appendChild(element("span", "option-library-card__prereq", prereqText));
    article.appendChild(head);
    const body = element("div", "feature-choice-card__body option-library-card__body");
    // 角色卡也換成這一級的值（和跑團同一個替換：{星芒骰} → 1d6）；沒有值的名稱寫「—」。
    appendClassText(body, substituteUserText(option.text, getUserTextValues(context), context));
    libraryOptionExtraLines(library, option, context).forEach(([label, text]) => {
      const line = element("p", "user-grant-line option-library-card__line");
      line.append(element("strong", "", `${label}：`), document.createTextNode(text));
      body.appendChild(line);
    });
    article.appendChild(body);
    // 每一次的列：可以重複選的一律列；只能選一次的、有玩家選（給予法術）時也列（不寫「第 1 次」）。
    const hasPicks = spellPickGroups(option, {}).some(group => !group.hidden);
    let rows = null;
    if (entries.length && (option.repeatable || hasPicks)) {
      rows = element("div", "option-library-instances");
      entries.forEach(entry => rows.appendChild(libraryInstanceRow(library, option, entry)));
      article.appendChild(rows);
    }
    let tools = null;
    if (option.repeatable && entries.length && !share) {
      tools = element("div", "option-library-card__again");
      const again = element("button", "option-library-add option-library-add--small", "＋再選一次");
      again.type = "button";
      const reason = !levelOk ? `${option.prereq?.level || 0} 級起才能選擇` : limitReached ? `已達可選數量（${current.limit} 個）` : "";
      again.disabled = Boolean(reason);
      again.addEventListener("click", () => addLibraryPick(library.id, option.n));
      tools.appendChild(again);
      if (reason) tools.appendChild(element("span", "user-content-note", reason));
      article.appendChild(tools);
    }
    if (compact) {
      const parts = [body, rows, tools].filter(Boolean);
      parts.forEach(part => { part.hidden = true; });
      name.type = "button";
      name.setAttribute("aria-expanded", "false");
      const caret = element("span", "option-library-card__caret", "▸");
      caret.setAttribute("aria-hidden", "true");
      name.appendChild(caret);
      const toggle = () => {
        const open = body.hidden;
        parts.forEach(part => { part.hidden = !open; });
        name.setAttribute("aria-expanded", String(open));
        caret.textContent = open ? "▾" : "▸";
      };
      name.addEventListener("click", toggle);
      // 整列可以點（勾選框除外）。
      head.addEventListener("click", event => { if (!event.target.closest("input, button, label")) toggle(); });
    }
    return article;
  }
  // 一次的列：勾選框（取消就拿掉這一次）、「第 N 次」、狀態小標、備註格、給予法術的玩家選下拉。
  function libraryInstanceRow(library, option, entry) {
    const share = globalScope.SHARE_MODE === true;
    const row = element("div", "option-library-instance");
    row.dataset.libraryPick = entry.pickId;
    if (option.repeatable) {
      const holder = element("label", "inline-check-label option-library-instance__check");
      const input = libraryCheckbox(true, `第 ${entry.ordinal} 次「${option.name}」`);
      input.disabled = share;
      input.addEventListener("change", () => { if (!input.checked) removeLibraryPick(library.id, entry.pickId); });
      holder.append(input, element("span", "option-library-instance__ordinal", `第 ${entry.ordinal} 次`));
      row.appendChild(holder);
      if (LIBRARY_STATUS_TAGS[entry.status] && entry.status !== "prereq") row.appendChild(libraryTag(LIBRARY_STATUS_TAGS[entry.status]));
    }
    const picks = session.subclassPicks[entry.pickId] || {};
    if (option.repeatNote) {
      const id = `${entry.pickId}-note`;
      const field = element("label", "option-library-instance__note");
      field.htmlFor = id;
      const input = document.createElement("input");
      input.type = "text";
      input.id = id;
      input.maxLength = OPTION_LIBRARY_LIMITS.note;
      input.value = libraryNoteOf(entry.pickId);
      input.dataset.stateTransient = "true";
      input.autocomplete = "off";
      input.readOnly = share;
      const noteValue = () => input.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim().slice(0, OPTION_LIBRARY_LIMITS.note);
      // 打字時就存（照全站文字欄位）：只改值與排定自動存檔，不重畫（焦點不跳）；離開欄位時再重畫摘要、跑團與 PDF。
      input.addEventListener("input", () => {
        if (globalScope.SHARE_MODE === true) return;
        const picks = { ...(session.subclassPicks[entry.pickId] || {}) };
        if (noteValue()) picks.note = [noteValue()];
        else delete picks.note;
        if (Object.keys(picks).length) session.subclassPicks[entry.pickId] = picks;
        else delete session.subclassPicks[entry.pickId];
        globalScope.scheduleSaveAllFields?.();
      });
      input.addEventListener("change", () => setLibraryPickValue(entry.pickId, "note", noteValue()));
      field.append(element("span", "option-library-instance__label", option.repeatNote.label), input);
      row.appendChild(field);
    }
    spellPickGroups(option, picks).filter(group => !group.hidden).forEach(group => {
      const id = `${entry.pickId}-pick-${group.key}-1`;
      const field = element("label", "option-library-instance__pick");
      field.htmlFor = id;
      field.appendChild(element("span", "option-library-instance__label", `${group.label}：`));
      const select = document.createElement("select");
      select.id = id;
      select.dataset.stateTransient = "true";
      select.disabled = share;
      const value = Array.isArray(picks[group.key]) ? picks[group.key][0] || "" : "";
      select.appendChild(new Option("（請選擇）", ""));
      group.options.forEach(item => select.appendChild(new Option(item.label, item.value)));
      if (value && !group.options.some(item => item.value === value)) {
        select.appendChild(new Option(`${ABILITY_LABELS[value] || grantedSpellName(value) || value}${USER_PICK_STALE_SUFFIX.pick}`, value));
      }
      select.value = value;
      select.addEventListener("change", () => setLibraryPickValue(entry.pickId, group.key, select.value));
      field.appendChild(select);
      row.appendChild(field);
    });
    return row;
  }

  /** 角色能力視窗：角色身上掛職業、掛子職的庫（class-features-ui.js 建頁籤用）：[{ id, shortName, name, kind: class|subclass, classId }]，照建立先後。 */
  function getCharacterOptionLibraryTabs() {
    return activeLibraryStates().filter(item => ["class", "subclass"].includes(item.library.attach.kind))
      .map(item => ({ id: item.library.id, shortName: item.library.shortName, name: item.library.name, kind: item.library.attach.kind, classId: item.applies.classId }));
  }
  /** 種族頁、專長方框：掛在這個種族／專長上、角色符合的庫 ID。 */
  const getAttachedLibraryIds = (kind, id) => activeLibraryStates().filter(item => item.library.attach.kind === kind && item.library.attach.id === id).map(item => item.library.id);

  /** 種族頁（decorateRaceFeatures、index.html）與專長方框（feat-ui.js）接在後面的庫區塊；沒有時拿掉上一次畫的。 */
  function appendAttachedLibraries(container, kind, id, { compact = false } = {}) {
    if (!container || typeof document === "undefined") return;
    container.querySelectorAll(":scope > .option-library-attached").forEach(item => item.remove());
    getAttachedLibraryIds(kind, id).forEach(libraryId => {
      const block = element("div", "option-library-attached");
      renderOptionLibraryBlock(block, libraryId, { compact, heading: compact ? "h4" : "h3" });
      container.appendChild(block);
    });
  }

  /** 角色卡的提醒（class-features-ui.js 的 updateClassFeatureChoiceReminder 讀）：[{ libraryId, kind, message }]。 */
  function getOptionLibraryIssues() {
    const issues = [];
    activeLibraryStates().forEach(item => {
      const { library } = item;
      const base = { libraryId: library.id, kind: library.attach.kind };
      const missing = item.entries.filter(entry => entry.status === "missing").length;
      if (missing) issues.push({ ...base, message: `${library.name}：有 ${missing} 個已勾選的選項已從選項庫刪除，請取消勾選。` });
      if (item.entries.some(entry => entry.status === "over")) issues.push({ ...base, message: `${library.name}：已勾選 ${item.counted} 項，超過目前可選的 ${item.limit} 項，請取消 ${item.counted - item.limit} 項。` });
      [...new Set(item.entries.filter(entry => entry.status === "norepeat").map(entry => entry.option.name))]
        .forEach(name => issues.push({ ...base, message: `${library.name}：「${name}」已改為不可重複，第 2 次起的選擇不會生效，請取消。` }));
      const room = item.limit - item.counted;
      // 還有等級夠、沒勾過（或可以重複選）的選項才提醒「還可以再選」。
      const selectable = library.options.some(option => libraryLevelMet(option, item.level) && (option.repeatable || !item.entries.some(entry => entry.n === option.n)));
      if (room > 0 && selectable) issues.push({ ...base, message: `${library.name}：還可以再選 ${room} 項。` });
    });
    const unknown = Object.keys(session.libraryPicks).filter(libraryId => session.libraryPicks[libraryId].length && !optionLibraryById(libraryId)).length;
    if (unknown) issues.push({ libraryId: "", kind: "", message: `這個角色使用了 ${unknown} 組這台裝置上沒有的選項庫，相關選項在找回之前不會生效。如需找回，請在「自創房規資料庫」用「從檔案加入房規」，加入當初匯出的備份檔。` });
    return issues;
  }

  /** 效果來源（character-rules.js 的 getActiveEffectSources() 讀）：生效的選項的給予（同一個選項重複選只算一次），kind: option。 */
  function getActiveOptionLibraryEffectSources({ includeStates = false } = {}) {
    return effectiveLibraryOptions().flatMap(({ library, option, classId }) => {
      const source = { kind: "option", id: libraryOptionId(library, option), label: option.name, ...(classId ? { classId } : {}) };
      const sources = includeStates ? stateEffectSources(option, source) : [];
      if (option.grants) sources.push({ source, effects: resolveGrants(option.grants, {}), picks: {}, masteries: [] });
      return sources;
    });
  }

  /** PDF：生效的選項，每個庫一行 [{ name, picks: ["灼熱烙印（火焰箭）", "堅守 ×2"] }]。 */
  function getActiveOptionLibraryLines() {
    return activeLibraryStates().filter(item => item.effective.length).map(item => ({ name: item.library.name, picks: libraryPickNames(item.effective) }));
  }

  /** 跑團提示（接在自訂魔能祈喚後面）：{ label, detail, group? }。 */
  function getOptionLibraryHintEntries(panel) {
    return effectiveLibraryOptions().filter(availableInTabletop).flatMap(({ library, option }) =>
      plainHintEntries(option, panel, { context: libraryNameContext(library) }));
  }

  /**
   * 動作分頁的按鈕（action-panel.js 接在自訂魔能祈喚後面）：生效的選項的 actions（重複選只出現一次），key 是 <選項 ID>-a<n>；
   * 扣資源的帶 resourceKey／resourceCost（照「使用能力」的確認視窗）。
   */
  function getOptionLibraryActionEntries(mode) {
    return effectiveLibraryOptions().filter(availableInTabletop).flatMap(({ library, option, level }) => (option.actions || []).filter(action => action.mode === mode).map(action => {
      const target = action.cost ? librarySpendTarget(library) : null;
      const current = resolveActionUpgrades(action, level, option.text);
      return { key: `${libraryOptionId(library, option)}-a${action.n}`, label: current.label, source: library.name,
        description: libraryPlainText(library, current), userContent: true, userText: current.text, dice: current.dice,
        ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
        userLibraryOption: libraryOptionId(library, option), dynamic: true,
        ...(target ? { resourceKey: target.key, resourceCost: current.resourceCost ?? action.cost } : {}) };
    }));
  }
  // 說明的純文字（名稱換成文字）。
  const libraryPlainText = (library, option) => textBlocks(describeUserText(option.text, libraryNameContext(library)))
    .filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");

  // 選項 ID（<庫 ID>-o<n>）的數值填空名稱（跑團按鈕的說明與骰式）；找不到時 null。
  function libraryContextForOptionId(optionId) {
    const match = LIBRARY_OPTION_ID_PATTERN.exec(String(optionId || ""));
    const library = match ? optionLibraryById(match[1]) : null;
    return library ? libraryNameContext(library) : null;
  }
  /** 選項說明在跑團的數值填空（tabletop-actions.js 畫按鈕說明時用）：選項 ID → { text, context }。 */
  function getLibraryOptionTabletopText(optionId) {
    const match = LIBRARY_OPTION_ID_PATTERN.exec(String(optionId || ""));
    const library = match ? optionLibraryById(match[1]) : null;
    const option = library?.options.find(item => item.n === Number(match[2]));
    if (!option) return null;
    const context = libraryNameContext(library);
    return { name: option.name, text: substituteUserText(option.text, getUserTextValues(context), context), context };
  }

  /**
   * 跑團的庫區塊（tabletop-actions.js 讀；panel 是 actions 或 spells）：[{ id, name, resource: { key, label } | null,
   *   cards: [{ pickId, optionId, name, note, text（數值填好）, cost, dice（目前的骰式）, diceTemplate, missingTarget, resourceKey, resourceLabel, points }] }]。
   */
  function getOptionLibraryTabletopBlocks(panel = "actions") {
    return activeLibraryStates().filter(availableInTabletop).filter(item => panel === "actions" || item.library.panels?.includes("spells")).map(item => {
      const { library } = item;
      const context = libraryNameContext(library);
      const values = getUserTextValues(context);
      const target = librarySpendTarget(library);
      const own = library.resource ? { key: `${library.id}-r`, label: library.resource.label } : null;
      const shown = target || own;
      return { id: library.id, name: library.name, resource: shown ? { key: shown.key, label: shown.label } : null,
        cards: item.effective.map(entry => {
          const option = entry.option;
          const sameOption = item.effective.filter(other => other.n === entry.n);
          const note = libraryNoteOf(entry.pickId) || (sameOption.length > 1 ? `第 ${sameOption.indexOf(entry) + 1} 次` : "");
          return { pickId: entry.pickId, optionId: libraryOptionId(library, option), name: option.name, note,
            text: substituteUserText(option.summary || option.text, values, context),
            cost: option.use?.cost && target ? option.use.cost : 0, dice: option.use?.dice ? resolveLibraryDice(library, option.use.dice, context) : "",
            diceTemplate: option.use?.dice || "", missingTarget: Boolean(option.use?.cost && !target),
            ...(option.use?.resolution ? { resolution: copyState(option.use.resolution) } : {}),
            resourceKey: target?.key || "", resourceLabel: target?.label || "", points: target?.points === true };
        }) };
    });
  }

  // 換職業時的記憶（class-features-ui.js 的職業選項記憶）：掛這個職業或它的子職的庫的勾選 { 庫 ID: [選取 ID…] }。
  function getClassLibraryPicksFor(classId) {
    const libraries = {};
    (session.state.optionLibraries || []).filter(library => ["class", "subclass"].includes(library.attach.kind) && libraryAttachInfo(library).classId === classId)
      .forEach(library => { if (session.libraryPicks[library.id]?.length) libraries[library.id] = [...session.libraryPicks[library.id]]; });
    return libraries;
  }
  function setClassLibraryPicksFor(classId, value) {
    (session.state.optionLibraries || []).filter(library => ["class", "subclass"].includes(library.attach.kind) && libraryAttachInfo(library).classId === classId)
      .forEach(library => { delete session.libraryPicks[library.id]; });
    if (isPlainObject(value)) Object.entries(value).forEach(([libraryId, list]) => {
      const library = optionLibraryById(libraryId);
      if (!library || libraryAttachInfo(library).classId !== classId || !Array.isArray(list)) return;
      session.libraryPicks[libraryId] = [...new Set(list.filter(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId))].slice(0, OPTION_LIBRARY_LIMITS.picksMax);
    });
    session.libraryStateCache = null;
    invalidateGrants();
  }

  return Object.freeze({
    classOptionById, classOptionsOfKind, builtinClassOptionParts, builtinClassOptionNames,
    getClassOptionPicksState, setClassOptionPicksState, isValidClassOptionPicks, getClassOptionCount,
    setClassOptionChecked, afterClassOptionChange, renderClassOptionCards, appendClassOptionSummary,
    getClassOptionIssues, getActiveClassOptionEffectSources, getActiveClassOptionSpells, getActiveClassOptionNames, getActiveClassOptionDetails,
    getActiveMetamagicOptions, getClassOptionTabletopText, renderClassOptionTabletopText, getClassOptionActionEntries,
    getClassOptionHintEntries, getClassOptionPicksFor, setClassOptionPicksFor, optionLibraryById, libraryOptionId,
    parseLibraryPickId, libraryClassIds, libraryAttachInfo, libraryMissingTargetText, libraryAppliesTo,
    libraryNameContext, effectiveLibraryOptions, afterLibraryChange, addLibraryPick, removeLibraryPick,
    removeLibraryOption, setLibraryPickValue, libraryRecoverKey, getOptionLibraryResourceSpecs, libraryTag,
    renderOptionLibraryBlock, getCharacterOptionLibraryTabs, appendAttachedLibraries, getOptionLibraryIssues,
    getActiveOptionLibraryEffectSources, getActiveOptionLibraryLines, getOptionLibraryHintEntries, isRaceLibrarySource,
    getOptionLibraryActionEntries, libraryContextForOptionId, getLibraryOptionTabletopText,
    getOptionLibraryTabletopBlocks, getClassLibraryPicksFor, setClassLibraryPicksFor
  });
};
