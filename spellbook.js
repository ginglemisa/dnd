(function attachSpellbook(globalScope) {
  "use strict";

  const books = { wizard: [], manual: [] };
  // 法術書不區分抄錄與升級來源。只有玩家親自標記的免費法術才占用學者名額。
  let freeSpells = {};
  let classBooks = {};
  let displayedBook = "";
  const catalog = () => globalScope.SpellCatalog;
  // 法術書、準備與手動管理的環階範圍到角色可用法術的最高環階為止（SpellCatalog.getMaxLevel()，法術有網站版才算），
  // 補上更高環階的網站版時這裡不用改。spell-list.js 先載入（index.html 的 defer 順序）。
  const maxRing = Math.max(1, catalog()?.getMaxLevel?.() || 0);
  const bookRings = Array.from({ length: maxRing }, (_, index) => index + 1);
  const levels = ["戲法", "一環", "二環", "三環", "四環", "五環", "六環", "七環", "八環", "九環"].slice(0, maxRing + 1);
  const isBookRing = level => Number.isInteger(level) && level >= 1 && level <= maxRing;
  const isManual = () => globalScope.SpellManagement?.isManual() === true;
  // 兼職預備（A3）：職業與等級經 character-rules.js（法術位、準備數看職業等級；等級未填時算 0 級）。
  // classEntry(職業 ID)：那個職業那一筆，沒有時 null；castingEntry()：準備法術的職業（現在是起始職業，兼職時每個法術屬於某個職業，C6）。
  const NO_CLASS = Object.freeze({ classId: "", level: 0, subclassId: "" });
  const classEntry = classId => (globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || []).find(entry => entry.classId === classId) || null;
  const castingEntry = () => globalScope.getCharacterStartingClassEntry?.(null, { blank: 0 }) || null;
  const sameEntry = (a, b) => (a?.classId || "") === (b?.classId || "") && (a?.level ?? 0) === (b?.level ?? 0);
  // 兼職（C6）：開了兼職時法術書的名額只算法師那一份（spellClass 是法師的）；沒開時照舊（起始職業就是法師）。
  const wizardScope = () => globalScope.isCharacterMulticlassEnabled?.() === true ? { classId: "wizard" } : {};
  // 準備法術視窗開啟時的角色職業簽名（兼職的職業與等級也算），儲存前比對。
  const classSignature = () => JSON.stringify((globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || []).map(entry => [entry.classId, entry.level, entry.subclassId]));
  // 屬於某個職業的來源（職業、子職、魔能祈喚、書之魔契）：兼職時放在那個職業的頁籤；其他來源（種族、專長、給予法術…）放在第一個頁籤。
  const CLASS_OWNED_SOURCES = new Set(["class", "subclass", "eldritch-invocation", "pact-tome"]);
  const classOwnsSource = entry => CLASS_OWNED_SOURCES.has(entry.spellSource) || globalScope.SpellManagement?.isUserClassGrant(entry);
  const isWizard = () => Boolean(classEntry("wizard"));
  const isTome = () => !isManual() && Boolean(classEntry("warlock"))
    && globalScope.hasWarlockInvocation?.("warlock-pact-of-the-tome");
  const wizardSpells = () => catalog().getAllSpells().filter(spell => isBookRing(spell.level)
    && catalog().getClassIds(spell.spellId).includes("wizard"));
  const management = () => globalScope.SpellManagement;
  const playerEntries = () => management()?.getPlayerEntries() || [];
  const activeBookIds = () => isManual() ? books.manual : books.wizard;
  const canManageBook = () => isWizard() || isManual();
  const inShareMode = () => globalScope.SHARE_MODE === true;
  const activeClassBooks = state => globalScope.UserContent?.getActiveClassSpellbooks?.(state) || [];
  const defaultBook = () => isTome() ? "tome" : isManual() ? "manual" : isWizard() ? "wizard" : "";
  const classBook = id => activeClassBooks().find(book => book.id === id);
  function displayedBookId() {
    const fallback = defaultBook();
    if (displayedBook && (displayedBook === fallback || classBook(displayedBook)
      || (displayedBook === "wizard" && isWizard() && !isManual()))) return displayedBook;
    return fallback || activeClassBooks()[0]?.id || "";
  }
  const classBookIds = id => classBooks[id] || [];
  const classBookKey = /^user-cl-[a-z0-9]{8}-f[1-9][0-9]{0,2}$/u;
  const bookSpellKey = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/u;
  const maxClassBooks = 6 * 40;
  const maxBookSpells = 512;
  const hasClassBookSpace = id => classBookIds(id).length > 0
    || Object.values(classBooks).filter(ids => ids.length).length < maxClassBooks;

  function isValidClassBookState(value) {
    return Boolean(value && typeof value === "object" && !Array.isArray(value)
      && Object.entries(value).length <= maxClassBooks
      && Object.entries(value).every(([id, entries]) => classBookKey.test(id) && Array.isArray(entries)
        && entries.length <= maxBookSpells && new Set(entries).size === entries.length
        && entries.every(spellId => typeof spellId === "string" && bookSpellKey.test(spellId))));
  }

  function setClassBookState(value) {
    if (inShareMode() && !(typeof characterStateLoadDepth === "number" && characterStateLoadDepth > 0)) return;
    classBooks = isValidClassBookState(value) ? Object.fromEntries(Object.entries(value).map(([id, entries]) => [id, [...entries]])) : {};
    displayedBook = "";
  }

  function getClassBookState({ share = false } = {}) {
    const visible = share ? new Set(activeClassBooks().map(book => book.id)) : null;
    return Object.fromEntries(Object.entries(classBooks).filter(([id, ids]) => ids.length && (!visible || visible.has(id)))
      .map(([id, ids]) => [id, [...ids]]));
  }

  function classBookAccepts(book, spell, state) {
    if (!book || !spell || !isBookRing(spell.level)) return false;
    const owner = (globalScope.getCharacterClassEntries?.(state, { blank: 0 }) || []).find(entry => entry.classId === book.classId);
    const lists = book.list === "self"
      ? globalScope.getClassSpellListIds?.(book.classId, book.level, owner?.subclassId) || [book.classId]
      : [book.list];
    return catalog().getClassIds(spell.spellId).some(id => lists.includes(id));
  }

  function getClassBookPreparationIds(classId, state) {
    const saved = state ? state.__userClassSpellbooks || {} : classBooks;
    const ids = activeClassBooks(state).filter(book => book.classId === classId).flatMap(book =>
      (saved[book.id] || []).filter(id => classBookAccepts(book, catalog().getSpell(id), state)));
    return [...new Set(ids)];
  }

  function classBookAllowsPreparation(classId, spell, state) {
    if (!spell || !isBookRing(spell.level)) return false;
    const saved = state ? state.__userClassSpellbooks || {} : classBooks;
    return activeClassBooks(state).some(book => book.classId === classId
      && saved[book.id]?.includes(spell.spellId) && classBookAccepts(book, spell, state));
  }

  function supportedSpells(minLevel = 0) {
    const classes = new Set();
    for (let level = minLevel; level <= maxRing; level += 1) {
      (globalScope.getAvailableSpellSourceClasses?.(level === 0 ? "cantrips" : level) || [])
        .forEach(option => classes.add(option.value));
    }
    return catalog().getAllSpells().filter(spell => spell.level >= minLevel && spell.level <= maxRing
      && catalog().getClassIds(spell.spellId).some(id => classes.has(id)));
  }

  // The shared preparation limit only covers rings the class can use now.
  // entry：一筆 { classId, level, subclassId }（法術位看職業＋子職）；null 時當成沒有職業。
  function preparedRingLabel(entry, shared = false) {
    if (typeof globalScope.classCanAccessSpellLevel !== "function") return `一至${levels[maxRing]}${shared ? "共用" : ""}`;
    const highest = bookRings.slice(1).reverse().find(ring => globalScope.classCanAccessSpellLevel(entry || NO_CLASS, ring)) || 1;
    return highest > 1 ? `一至${levels[highest]}${shared ? "共用" : ""}` : levels[1];
  }

  function node(tag, className = "", text = "") {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }

  function normalize(value) {
    return [...new Set((Array.isArray(value) ? value : []).filter(id => typeof id === "string" && id.trim()
      && (!catalog().getSpell(id) || isBookRing(catalog().getSpell(id).level))))];
  }

  function getState() {
    return { version: 2, spellIds: [...activeBookIds()],
      ...(Object.keys(freeSpells).length ? { freeSpells: bookSelections(freeSpells) } : {}),
      wizardSpellIds: [...books.wizard], manualSpellIds: [...books.manual] };
  }

  // 移出法術書才清除標記。降級、換子職或缺少內容包時保留原本的來源與法術。
  function bookSelections(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const recorded = new Set(books.wizard);
    return Object.fromEntries(Object.entries(value).flatMap(([key, ids]) => {
      if (!bookSpellKey.test(key) || !Array.isArray(ids)) return [];
      const selected = [...new Set(ids.filter(id => recorded.has(id)))];
      return selected.length ? [[key, selected]] : [];
    }));
  }

  function setState(value, options = {}) {
    if (value?.version >= 2) {
      books.wizard = normalize(value.wizardSpellIds);
      books.manual = normalize(value.manualSpellIds);
      freeSpells = bookSelections(value.freeSpells);
    } else {
      books[isManual() ? "manual" : "wizard"] = normalize(value?.spellIds);
      freeSpells = bookSelections(freeSpells);
    }
    if (options.sync !== false) changed();
  }

  // 法術書只收 1 環以上的法師法表法術；法師或手動管理法術時才有法術書。
  function canWriteSpell(spellId) {
    const spell = catalog()?.getSpell(spellId);
    return !inShareMode() && canManageBook() && Boolean(spell) && spell.level >= 1 && catalog().getClassIds(spellId).includes("wizard");
  }

  function addWizardSpell(spellId) {
    const ids = activeBookIds();
    if (!canWriteSpell(spellId) || ids.includes(spellId)) return false;
    ids.push(spellId);
    changed();
    return true;
  }

  function writingTargets(spellId) {
    if (inShareMode()) return [];
    const targets = canWriteSpell(spellId) ? [{ id: isManual() ? "manual" : "wizard", name: "法術書", recorded: activeBookIds().includes(spellId) }] : [];
    activeClassBooks().filter(book => classBookAccepts(book, catalog().getSpell(spellId))).forEach(book => {
      targets.push({ id: book.id, name: book.name, recorded: classBookIds(book.id).includes(spellId) });
    });
    return targets;
  }

  async function writeFromDetail(spellId, trigger) {
    const targets = writingTargets(spellId).filter(target => !target.recorded);
    if (!targets.length) return false;
    const id = targets.length === 1 ? targets[0].id : await globalScope.AppDialog.requestDecision({
      title: "寫入哪一本書？", cancelLabel: "取消", trigger,
      actions: targets.map(target => ({ label: target.name, value: target.id }))
    });
    const target = writingTargets(spellId).find(book => book.id === id && !book.recorded);
    if (!target) return false;
    if (id === "wizard" || id === "manual") {
      if (!addWizardSpell(spellId)) return false;
    } else {
      const ids = classBookIds(id);
      if (ids.length >= maxBookSpells || !hasClassBookSpace(id)) {
        globalScope.AppDialog.notify("已達法術書或收錄數量上限。");
        return false;
      }
      classBooks[id] = [...ids, spellId];
      changed();
    }
    globalScope.AppDialog.notify(`已將「${catalog().getSpell(spellId).nameZh}」寫入${target.name}。`);
    return true;
  }

  function preparedEntries(id) {
    return (management()?.getEntries({ availableOnly: true }) || [])
      .filter(entry => (isManual() || entry.spellClass === "wizard") && (!id || entry.spellId === id));
  }

  // The card mirrors the preparation dialog's 1st-4th count: sources and
  // legacy extra spells (舊資料的額外法術) do not use player slots.
  function preparedTotals() {
    const api = management();
    const fixed = new Set([...(api.getSourceEntries?.() || []), ...(api.getLegacyEntries?.() || [])]
      .map(entry => entry.spellId));
    return { count: api.getPreparationCounts(playerEntries().filter(entry => !fixed.has(entry.spellId)), wizardScope()).prepared,
      limit: api.getLimits(wizardScope()).prepared ?? 0 };
  }

  // Same scope as the dialog's automatic「清空準備」: available ringed player choices.
  const clearablePrepared = () => playerEntries().filter(entry => isBookRing(Number(entry.level))
    && !entry.spellSource && management().isEntryAvailable(entry)
    && (!wizardScope().classId || management().spellClassOf?.(entry) === "wizard"));
  const showsPreparedStatus = () => displayedBookId() === "wizard" && management()?.canManage() === true;

  function renderPreparedStatus() {
    const status = document.getElementById("spellbook-prepared-status");
    const warning = document.getElementById("spellbook-prepared-warning");
    if (!status || !warning) return;
    status.hidden = !showsPreparedStatus();
    warning.hidden = true;
    if (status.hidden) return;
    const wizard = classEntry("wizard");
    const { count, limit } = preparedTotals();
    const excess = Math.max(0, count - limit);
    const counts = document.getElementById("spellbook-prepared-count");
    counts.textContent = `${preparedRingLabel(wizard)} ${count}／${limit}`;
    counts.classList.toggle("is-over-limit", excess > 0);
    warning.hidden = !excess;
    warning.textContent = excess ? `${preparedRingLabel(wizard, true)}準備超過上限 ${excess} 個。請先取消準備其他法術，再準備新的法術。` : "";
    document.getElementById("spellbook-clear-prepared").disabled = !clearablePrepared().length;
  }

  function wizardBookPick() {
    const wizard = classEntry("wizard");
    if (!wizard?.subclassId || isManual()) return null;
    const [grant] = globalScope.getClassPicks("wizard", wizard.level, { kind: "spellbookSpell", subclassId: wizard.subclassId });
    if (!grant) return null;
    const { feature, pick, count } = grant;
    const limits = Array(count).fill(pick.maxLevel);
    globalScope.getSpellSlotCounts(wizard).forEach((slots, index) => {
      if (slots && index + 1 > pick.maxLevel) limits.push(index + 1);
    });
    return { id: feature.id, name: feature.name, school: pick.school, limits };
  }

  // 每次取得新環階各有一個名額。每道先占能容納它的最低環階，先選高環或低環都一樣。
  function allocateFreeSpells(rule, selected) {
    const remaining = [...rule.limits];
    const retained = new Set();
    for (const id of selected) {
      const spell = catalog().getSpell(id);
      const slot = spell && isBookRing(spell.level) && catalog().getSchool(id) === rule.school
        && catalog().getClassIds(id).includes("wizard") ? remaining.findIndex(limit => limit >= spell.level) : -1;
      if (slot < 0) retained.add(id);
      else remaining.splice(slot, 1);
    }
    const count = rule.limits.length - remaining.length;
    const summary = `已選 ${count}／${rule.limits.length} 道` + (retained.size ? `，另保留 ${retained.size} 道` : "");
    return { remaining, retained, summary };
  }

  function renderFreeSpells(card, rule) {
    let row = card.querySelector(".spellbook-free-spells");
    if (!rule) {
      row?.remove();
      return;
    }
    if (!row) {
      row = node("div", "spellbook-prepared-status spellbook-free-spells");
      row.append(node("p", "spellbook-prepared-count"));
      if (!inShareMode()) {
        const button = node("button", "spellbook-free-choose", "免費收錄");
        button.type = "button";
        button.setAttribute("aria-haspopup", "dialog");
        button.addEventListener("click", () => manageFreeSpells(button));
        row.append(button);
      }
      document.getElementById("spellbook-list").before(row);
    }
    row.firstChild.textContent = rule.name + "　" + allocateFreeSpells(rule, freeSpells[rule.id] || []).summary;
  }

  function manageFreeSpells(trigger) {
    const rule = wizardBookPick();
    if (inShareMode() || !rule || displayedBookId() !== "wizard") return;
    const snapshot = () => JSON.stringify([globalScope.WorkspaceCharacters?.getActive()?.id, wizardBookPick(), books.wizard, freeSpells]);
    const opened = snapshot();
    const selected = new Set(freeSpells[rule.id] || []);
    const maximum = Math.max(...rule.limits);
    const candidates = wizardSpells().filter(spell => spell.level <= maximum && catalog().getSchool(spell) === rule.school);
    const ids = new Set(candidates.map(spell => spell.spellId));
    for (const id of selected) {
      if (!ids.has(id)) candidates.push(catalog().getSpell(id) || { spellId: id, level: -1 });
    }
    const limit = node("p", "spell-note-muted");
    let allocation;
    const picker = createSpellPicker({
      mode: "prepared", getSpells: () => candidates,
      getRings: () => bookRings.filter(ring => candidates.some(spell => spell.level === ring)),
      beforeDraw() {
        allocation = allocateFreeSpells(rule, selected);
        const left = allocation.remaining;
        const slots = [...new Set(left)].map(level => `${level} 環以下 ${left.filter(item => item === level).length} 道`);
        limit.textContent = (slots.length ? "還可選 " + slots.join("、") + "。" : "名額已滿。")
          + "收錄後仍須準備。取消勾選會保留書中法術。";
      },
      getCountSuffix: () => "，" + allocation.summary,
      getState(spell) {
        const id = spell.spellId;
        const checked = selected.has(id);
        const disabled = !checked && (!ids.has(id) || !allocation.remaining.some(limit => limit >= spell.level));
        const note = allocation.retained.has(id) ? "暫不占名額，保留原紀錄" : books.wizard.includes(id) ? "已在書中" : "";
        return { checked, disabled, note };
      },
      onToggle: (spell, checked) => checked ? selected.add(spell.spellId) : selected.delete(spell.spellId)
    });
    picker.toolbar.after(limit);
    return globalScope.AppDialog.showContent({ title: rule.name + "・免費收錄", content: picker.body, variant: "spellbook",
      confirmLabel: "儲存", cancelLabel: "取消", trigger, allowNested: true,
      resolveConfirm() {
        const current = allocateFreeSpells(rule, selected);
        if (inShareMode() || opened !== snapshot() || [...current.retained].some(id => !freeSpells[rule.id]?.includes(id))) {
          globalScope.AppDialog.notify("法術書或名額已變更，請重新開啟視窗。");
          return false;
        }
        books.wizard = [...new Set([...books.wizard, ...selected])];
        freeSpells = bookSelections({ ...freeSpells, [rule.id]: [...selected] });
        changed();
        return true;
      }
    });
  }

  async function clearPrepared(trigger) {
    const count = clearablePrepared().length;
    if (!showsPreparedStatus() || !count) return;
    const current = castingEntry();
    const confirmed = await globalScope.AppDialog.requestDecision({ title: "清空準備？",
      message: `將取消 ${count} 個${preparedRingLabel(classEntry("wizard"))}已準備法術，法術書內容不變。`,
      cancelLabel: "取消", confirmLabel: "清空準備", intent: "danger", trigger });
    if (!confirmed || !showsPreparedStatus() || !sameEntry(current, castingEntry())) return;
    const cleared = new Set(clearablePrepared().map(entry => management().entryKey(entry)));
    management().setPlayerEntries(playerEntries().filter(entry => !cleared.has(management().entryKey(entry))));
    changed();
  }

  function restoreState(data) {
    // Missing legacy data can seed the book from existing wizard preparation;
    // an explicitly empty new book must stay empty.
    const saved = data.__wizardSpellbook;
    if (saved?.version >= 2) {
      setState(saved, { sync: false });
    } else {
      // The restored management mode owns the legacy book; do not duplicate it.
      const legacy = normalize(saved?.spellIds ?? (data.class === "wizard"
        ? preparedEntries().map(entry => entry.spellId) : []));
      books.wizard = isManual() ? [] : [...legacy];
      books.manual = isManual() ? [...legacy] : [];
      freeSpells = {};
    }
    render();
  }

  function changed() {
    // 能力自選法術（法師爐火純青、成名法術）只能選法術書裡的法術：書變了就重算衍生法術。
    globalScope.syncCurrentSpellSources?.();
    render();
    globalScope.TabletopSpells?.refresh?.();
    globalScope.scheduleSaveAllFields?.();
  }

  function render() {
    const card = document.getElementById("spellbook-card");
    if (!card) return;
    const booksToShow = [
      ...(isManual() ? [{ id: "manual", name: "法術書" }] : isWizard() ? [{ id: "wizard", name: "法術書" }] : []),
      ...(isTome() ? [{ id: "tome", name: "影之書（書之魔契）" }] : []),
      ...activeClassBooks()
    ];
    card.hidden = !booksToShow.length;
    if (card.hidden) return;
    const id = displayedBookId();
    const custom = classBook(id);
    const tome = id === "tome";
    let selector = card.querySelector(".spellbook-book-select");
    if (!selector) {
      selector = node("select", "spellbook-book-select");
      selector.setAttribute("aria-label", "選擇法術書");
      selector.dataset.stateTransient = "true";
      selector.addEventListener("change", () => { displayedBook = selector.value; render(); });
      card.querySelector("summary").after(selector);
    }
    selector.replaceChildren(...booksToShow.map(book => {
      const option = node("option", "", book.name);
      option.value = book.id;
      return option;
    }));
    selector.value = id;
    selector.hidden = booksToShow.length < 2;
    renderPreparedStatus();
    renderFreeSpells(card, id === "wizard" && wizardBookPick());
    document.getElementById("spellbook-title").textContent = booksToShow.find(book => book.id === id)?.name || "法術書";
    const manageButton = document.getElementById("spellbook-manage");
    if (manageButton) {
      // 分享模式鎖定法術書內容（含影之書）。
      manageButton.hidden = inShareMode();
      manageButton.disabled = !custom && !tome && !canManageBook();
      manageButton.title = manageButton.disabled ? "手動管理或法師職業可編輯保留的法術書。" : "";
    }
    const selection = globalScope.getPactTomeSpellSelection?.() || {};
    const ids = custom ? classBookIds(id) : tome ? [...(selection.cantrips || []), ...(selection.rituals || [])] : activeBookIds();
    const prepared = custom ? (!isManual() ? (management()?.getEntries({ availableOnly: true }) || [])
      .filter(entry => management().spellClassOf(entry) === custom.classId) : []) : preparedEntries();
    const preparedIds = new Set(tome || !ids.length ? [] : prepared.map(entry => entry.spellId));
    const grid = document.getElementById("spellbook-list");
    grid.replaceChildren();
    levels.forEach((label, level) => {
      const spells = ids.map(id => catalog().getSpell(id)).filter(spell => spell?.level === level);
      if (!spells.length) return;
      const group = node("section", "spellbook-ring output");
      group.appendChild(node("h4", "", label));
      const list = node("div", "spellbook-names");
      spells.forEach(spell => {
        const prepared = tome || preparedIds.has(spell.spellId);
        const button = node("button", `spellbook-spell${prepared ? " is-prepared" : ""}`,
          `${spell.nameZh}${catalog().isRitual(spell) ? "*" : ""}`);
        button.type = "button";
        button.dataset.spellId = spell.spellId;
        button.setAttribute("aria-label", `${spell.nameZh}${prepared ? "，已準備" : ""}${catalog().isRitual(spell) ? "，儀式法術" : ""}`);
        button.addEventListener("click", () => custom ? openClassBookDetail(custom, spell, button) : openDetail(spell, button));
        list.appendChild(button);
      });
      group.appendChild(list);
      grid.appendChild(group);
    });
    const unknown = ids.filter(id => !catalog().getSpell(id));
    if (unknown.length) {
      const group = node("section", "spellbook-ring output");
      group.appendChild(node("h4", "", "保留的法術紀錄"));
      unknown.forEach(id => {
        const button = node("button", "spellbook-spell", catalog().getMissingSpellLabel(id));
        button.type = "button";
        button.dataset.spellId = id;
        button.addEventListener("click", () => openReadOnly(id, button));
        group.appendChild(button);
      });
      grid.appendChild(group);
    }
    if (!ids.length) grid.appendChild(node("p", "spell-note-muted", inShareMode() ? "尚無書內法術。" : "尚無書內法術，請使用「管理法術書」加入。"));
  }

  async function openDetail(spell, trigger) {
    if (displayedBookId() === "tome") {
      openReadOnly(spell.spellId, trigger, { stateNote: "持有影之書時視為已準備。" });
      return;
    }
    const api = management();
    if (!api?.canManage() || (!isWizard() && !isManual())) {
      openReadOnly(spell.spellId, trigger, { stateNote: !api?.canManage()
        ? "請先選好職業、等級、背景與種族，才能使用『準備法術』。"
        : "法術書紀錄已保留；可切換手動管理來準備書內法術。" });
      return;
    }
    const manual = isManual();
    const currentClass = castingEntry()?.classId || "";
    const source = manual ? [] : api.getBlockingSpellSources(spell.spellId, { classId: "wizard" });
    if (source.length) {
      openReadOnly(spell.spellId, trigger, { stateNote: `已由${source.map(entry => entry.sourceLabel || entry.spellSource).join("、")}準備。` });
      return;
    }
    const prepared = playerEntries().filter(entry => entry.spellId === spell.spellId && api.isEntryAvailable(entry)
      && (manual || api.spellClassOf(entry) === "wizard"));
    const blocked = !manual && api.getBlockingSpellPreparations(spell.spellId, { classId: "wizard", otherOnly: true })[0];
    if (!prepared.length && blocked) {
      const name = globalScope.getSpellClassLabel(api.spellClassOf(blocked));
      openReadOnly(spell.spellId, trigger, { stateNote: `已由${name}準備。` });
      return;
    }
    const confirmed = await globalScope.quickBuild.openSpellPrepareDetail(spell.spellId, trigger, {
      question: prepared.length ? "取消準備這個法術？法術仍保留在法術書。" : "是否準備這個法術？",
      confirmLabel: prepared.length ? "取消準備" : "準備法術", cancelLabel: "關閉"
    });
    if (!confirmed || !api.canManage() || manual !== isManual()
      || currentClass !== (castingEntry()?.classId || "") || (!isWizard() && !manual)) return;
    if (prepared.length) {
      prepared.forEach(entry => api.removePlayerSpell(entry));
    } else {
      const wizard = classEntry("wizard");
      const classes = catalog().getClassIds(spell.spellId);
      if (!manual && !classes.includes("wizard")) {
        globalScope.AppDialog.notify("此法術不在法師法表中；書內紀錄已保留。");
        return;
      }
      if (!manual && !globalScope.classCanAccessSpellLevel(wizard || { ...NO_CLASS, classId: "wizard" }, spell.level)) {
        globalScope.AppDialog.notify("目前法師等級尚未開放此環階。書內法術已保留。");
        return;
      }
      const count = api.getPreparationCounts(undefined, wizardScope()).prepared;
      const limit = api.getLimits(wizardScope()).prepared;
      if (!manual && Number.isFinite(limit) && count >= limit) {
        globalScope.AppDialog.notify(`已達${preparedRingLabel(wizard, true)}準備上限；請先取消準備其他法術。`);
        return;
      }
      api.addPlayerSpell(spell.spellId, { spellClass: manual
        ? (classes.includes(currentClass) ? currentClass : classes[0] || currentClass) : "wizard" });
    }
    changed();
    Array.from(document.querySelectorAll("#spellbook-list button[data-spell-id]"))
      .find(button => button.dataset.spellId === spell.spellId)?.focus({ preventScroll: true });
  }

  function getRitualEntries() {
    if (!isWizard()) return [];
    const preparedIds = new Set((management()?.getEntries({ availableOnly: true }) || [])
      .filter(entry => !entry.spellSource || ((entry.ritualAllowed === true || entry.ritualAllowed === "true")
        && !["resource", "resource-or-slot", "free-only", "at-will"].includes(entry.castMode || entry.spellUse)))
      .map(entry => entry.spellId));
    return activeBookIds().flatMap(id => {
      const spell = catalog().getSpell(id);
      if (!catalog().getClassIds(id).includes("wizard")) return [];
      if (!catalog().isRitual(spell) || preparedIds.has(id)) return [];
      const customSpell = spell.source === "user" ? globalScope.UserContent?.getSpellRecord?.(id) : null;
      return [{ spellId: id, spell, ...(customSpell ? { customSpell } : {}), spellSource: "wizard-spellbook", spellClass: "wizard",
        source: "書內儀式", sourceLabel: "來源：法術書；未準備，僅可儀式施法，須能閱讀法術書。",
        sourceKey: `wizard-spellbook-${id}`, castMode: "ritual-only", spellUse: "ritual-only",
        ritualAllowed: true, fixedCastLevel: spell.level, freeUseControls: [] }];
    });
  }

  function legacyNoteIds() {
    const text = document.getElementById("spell-notes")?.value || "";
    const line = text.split(/\r?\n/).find(value => /^法術書[（(]一環[）)][:：]/.test(value));
    if (!line) return [];
    const names = line.replace(/^.*?[:：]/, "").split("、").map(value => value.replace(/（儀式）/g, "").trim());
    return wizardSpells().filter(spell => spell.level === 1 && (names.includes(spell.nameZh)
      || spell.aliasesZh?.some(alias => names.includes(alias)))).map(spell => spell.spellId);
  }

  // 自創法術（含內容庫找不到的 custom-spell-…）由 TabletopCustomSpells 顯示詳情（說明當文字顯示、骰式可點）。
  const isCustomSpellId = spellId => catalog()?.isUserSpell?.(spellId) || /^custom-spell-/.test(String(spellId || ""));

  // 刪除自創法術時，同步從角色各本書移除。
  function removeSpell(spellId) {
    if (inShareMode()) return false;
    const recorded = [...books.wizard, ...books.manual, ...Object.values(classBooks).flat()].includes(spellId);
    if (!recorded) return false;
    books.wizard = books.wizard.filter(id => id !== spellId);
    freeSpells = bookSelections(freeSpells);
    books.manual = books.manual.filter(id => id !== spellId);
    Object.keys(classBooks).forEach(id => { classBooks[id] = classBooks[id].filter(entry => entry !== spellId); });
    changed();
    return true;
  }

  async function openClassBookDetail(book, spell, trigger) {
    const api = management();
    if (inShareMode() || isManual() || !api.canManage()) return openReadOnly(spell.spellId, trigger);
    const { spellId, level } = spell;
    const { classId, id } = book;
    const entry = api.getPlayerEntries().find(item => item.spellId === spellId && api.spellClassOf(item) === classId);
    const reason = entry ? "" : !classBookAccepts(book, spell)
      ? "此法術目前不在這本書指定的法表中。" : api.getAvailabilityReason({ spellId, spellClass: classId, level });
    if (reason) return openReadOnly(spellId, trigger, { stateNote: reason });
    const confirmed = await globalScope.quickBuild.openSpellPrepareDetail(spellId, trigger, {
      question: entry ? "取消準備這個法術？" : "是否準備這個法術？",
      confirmLabel: entry ? "取消準備" : "準備法術", cancelLabel: "關閉"
    });
    if (!confirmed || inShareMode() || isManual() || !classBook(id) || !classBookIds(id).includes(spellId)) return;
    if (entry) api.removePlayerSpell(entry);
    else if (!classBookAccepts(classBook(id), catalog().getSpell(spellId))
      || !api.addPlayerSpell(spellId, { spellClass: classId })) {
      globalScope.AppDialog.notify(api.getAvailabilityReason({ spellId, spellClass: classId, level }) || "無法新增準備，請確認名額與既有準備。");
    }
    render();
  }

  function openReadOnly(spellId, trigger, options = {}) {
    if (globalScope.TabletopCustomSpells && isCustomSpellId(spellId) && !document.body.classList.contains("reference-open")) {
      return globalScope.TabletopCustomSpells.showDetail({ spellId }, trigger, { allowNested: true, stackOnTrigger: options.stackOnTrigger });
    }
    const spell = catalog()?.getSpell(spellId);
    const reference = catalog()?.getReferenceSpell?.(spellId);
    const body = node("div", "spell-readonly-detail");
    if (spell) {
      body.appendChild(node("h3", "spell-readonly-name", catalog().getDisplayName(spellId)));
      const description = node("div", "spell-readonly-description");
      const grant = options.entry?.sourceKey && globalScope.getClassResourceSpellGrant?.(options.entry)?.resourceGrant;
      if (grant?.costLabel) description.appendChild(node("p", "spell-note-muted", `消耗 ${grant.costLabel}。${grant.castNote || ""}`));
      else if (grant?.noComponents) description.appendChild(node("p", "spell-note-muted", "使用此來源的免費次數施放時，無須法術成分。"));
      const text = grant?.description || spell.desc || "—";
      if (typeof globalScope.appendSpellDescription === "function") globalScope.appendSpellDescription(description, spellId, text);
      else description.append(text);
      body.appendChild(typeof globalScope.createSpellVersionView === "function"
        ? globalScope.createSpellVersionView(spellId, site => site.appendChild(description))
        : description);
    } else if (reference && !reference.playable) {
      body.append(node("h3", "spell-readonly-name", `${reference.nameZh} ${reference.nameEn}`),
        globalScope.createSpellVersionView(spellId, null));
    } else {
      body.appendChild(node("p", "spell-note-muted", `找不到法術資料：${spellId || "未選擇法術"}。原法術編號仍會保留。`));
    }
    if (options.stateNote) body.appendChild(node("p", "spell-note-muted", options.stateNote));
    return globalScope.AppDialog.showContent({ title: "法術詳情", content: body, variant: "spell-readonly",
      confirmLabel: "關閉", trigger, allowNested: true, stackOnTrigger: options.stackOnTrigger });
  }

  // The book and preparation manager share the same compact picker. No full
  // spell text or per-row spell/class menus are created until a reader opens.
  // single：一次選一個（選擇法術視窗，openSpellChooser）：圈選、沒有「只看已選」。
  function createSpellPicker(options) {
    const prepared = options.mode === "prepared";
    const single = options.single === true;
    const body = node("div", "spellbook-manager");
    const toolbar = node("div", "spellbook-toolbar spell-picker-toolbar");
    const search = node("input");
    search.type = "search";
    search.placeholder = "搜尋法術名稱";
    search.setAttribute("aria-label", "搜尋法術名稱");
    search.dataset.stateTransient = "true";
    const clear = node("button", "spell-picker-clear", "×");
    clear.type = "button";
    clear.hidden = true;
    clear.setAttribute("aria-label", "清除法術搜尋");
    const schoolOf = spell => catalog().getSpellHeader(spell)?.school || "";
    const filter = node("select");
    filter.setAttribute("aria-label", prepared ? "篩選環階" : "篩選學派");
    filter.dataset.stateTransient = "true";
    function setFilterOptions(filters) {
      filter.replaceChildren(...filters.map(([value, label]) => {
        const option = node("option", "", label);
        option.value = value;
        return option;
      }));
    }
    setFilterOptions(prepared ? [["", "所有環階"], ...levels.map((label, i) => [String(i), label])]
      : [["", "所有學派"], ...[...new Set(options.getSpells().map(schoolOf).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, "zh-Hant")).map(school => [school, school])]);
    // The ring menu follows options.getRings(); a ring that disappears falls back to all rings.
    let ringSignature = null;
    function syncRingOptions() {
      if (!prepared || !options.getRings) return;
      const rings = options.getRings();
      if (rings.join() === ringSignature) return;
      ringSignature = rings.join();
      const value = filter.value;
      setFilterOptions([["", "所有環階"], ...rings.map(ring => [String(ring), levels[ring]])]);
      filter.value = value !== "" && rings.includes(Number(value)) ? value : "";
    }
    const selectedOnly = node("button", "spell-picker-selected-toggle", "只看已選");
    selectedOnly.type = "button";
    selectedOnly.hidden = single;
    selectedOnly.dataset.stateTransient = "true";
    selectedOnly.setAttribute("aria-pressed", "false");
    const searchField = node("div", "spell-picker-search-field");
    searchField.append(search, clear);
    toolbar.append(searchField, filter, ...(single ? [] : [selectedOnly]));
    if (options.initialRing !== undefined && Array.from(filter.options).some(option => option.value === String(options.initialRing))) filter.value = String(options.initialRing);
    body.appendChild(toolbar);
    const count = node("p", "spell-picker-count spell-note-muted");
    count.setAttribute("role", "status");
    const ringInputs = [];
    const summary = node("div", "spell-picker-results-summary");
    if (!prepared) {
      const rings = node("div", "spell-picker-levels");
      rings.setAttribute("role", "group");
      rings.setAttribute("aria-label", "篩選環階");
      levels.forEach((_, level) => {
        if (level < options.minLevel) return;
        const label = node("label", "spell-picker-level");
        const input = node("input");
        input.type = "checkbox";
        input.value = String(level);
        input.checked = true;
        input.dataset.stateTransient = "true";
        input.addEventListener("change", () => draw(true));
        label.append(input, node("span", "", `${level}環`));
        const separator = node("span", "", "|");
        separator.setAttribute("aria-hidden", "true");
        rings.append(label, separator);
        ringInputs.push(input);
      });
      summary.appendChild(rings);
    }
    summary.appendChild(count);
    const list = node("div", "spellbook-options");
    const more = node("button", "spell-picker-more", "顯示更多法術");
    more.type = "button";
    body.append(summary, list, more);
    const batchSize = 50;
    let visibleCount = batchSize;
    let composing = false;
    function draw(reset = false) {
      options.beforeDraw?.();
      syncRingOptions();
      if (reset) { visibleCount = batchSize; list.scrollTop = 0; }
      clear.hidden = !search.value;
      const selectedRings = ringInputs.filter(input => input.checked).map(input => Number(input.value));
      const spells = options.getSpells().filter(spell => (prepared
        ? (!filter.value || spell.level === Number(filter.value))
        : (!filter.value || schoolOf(spell) === filter.value)
          && (selectedRings.includes(spell.level) || (spell.level === -1 && selectedRings.length === ringInputs.length)))
        && (selectedOnly.getAttribute("aria-pressed") !== "true" || options.getState(spell).checked)
        && [`${spell.nameZh || spell.spellId} ${spell.nameEn || ""}`,
          ...(spell.aliasesZh || []).map(alias => `${alias} ${spell.nameEn}`),
          ...(spell.publicNameZh ? [`${spell.publicNameZh} ${spell.publicNameEn}`] : [])]
          .some(name => name.toLowerCase().includes(search.value.trim().toLowerCase())));
      // 自創法術排在同一環最後（照內容庫順序）。
      const isUser = spell => spell.source === "user";
      spells.sort((a, b) => a.level - b.level || Number(isUser(a)) - Number(isUser(b))
        || (isUser(a) && isUser(b) ? 0 : (a.nameEn || a.spellId).localeCompare(b.nameEn || b.spellId, "en")));
      count.textContent = `${spells.length} 個法術，已顯示 ${Math.min(visibleCount, spells.length)} 個${options.getCountSuffix?.() || ""}`;
      list.replaceChildren();
      spells.slice(0, visibleCount).forEach(spell => {
        const state = options.getState(spell);
        const row = node("div", "spellbook-option spell-picker-option");
        row.classList.toggle("is-unavailable", Boolean(state.unavailable));
        const label = node("label", "spell-picker-check");
        const input = node("input");
        input.type = single ? "radio" : "checkbox";
        if (single) input.name = "spell-chooser-choice";
        input.value = spell.spellId;
        input.checked = Boolean(state.checked);
        input.disabled = Boolean(state.disabled);
        input.dataset.stateTransient = "true";
        input.setAttribute("aria-label", `選擇${spell.nameZh || spell.spellId}`);
        if (state.note) input.title = state.note;
        input.addEventListener("change", () => {
          options.onToggle(spell, input.checked);
          options.onChange?.();
          draw();
          const checks = Array.from(list.querySelectorAll('input[type="checkbox"], input[type="radio"]'));
          (checks.find(element => element.value === spell.spellId) || checks.find(element => !element.disabled) || selectedOnly)
            .focus({ preventScroll: true });
        });
        label.appendChild(input);
        const name = node("button", "spell-picker-name");
        name.type = "button";
        name.dataset.spellId = spell.spellId;
        name.append(node("span", "", `${spell.source === "user" ? globalScope.formatUserContentName(spell.nameZh) : spell.nameZh || catalog().getMissingSpellLabel(spell.spellId)}${catalog().isRitual(spell) ? "*" : ""}`));
        if (spell.nameEn) name.appendChild(node("small", "", spell.nameEn));
        name.setAttribute("aria-label", `閱讀${spell.nameZh || spell.spellId}`);
        name.addEventListener("click", () => openReadOnly(spell.spellId, name));
        row.append(label, node("small", "spell-picker-ring", levels[spell.level] || "未知"), name);
        if (state.note) row.appendChild(node("small", "spell-picker-note", state.note));
        list.appendChild(row);
      });
      if (!spells.length) list.appendChild(node("p", "spell-note-muted",
        options.getEmptyMessage?.(filter.value) || "沒有符合條件的法術，請調整搜尋或篩選條件。"));
      more.hidden = spells.length <= visibleCount;
    }
    search.addEventListener("compositionstart", () => { composing = true; });
    search.addEventListener("compositionend", () => { composing = false; draw(true); });
    search.addEventListener("input", () => { if (!composing) draw(true); });
    clear.addEventListener("click", () => { search.value = ""; draw(true); search.focus(); });
    filter.addEventListener("change", () => draw(true));
    selectedOnly.addEventListener("click", () => {
      selectedOnly.setAttribute("aria-pressed", String(selectedOnly.getAttribute("aria-pressed") !== "true"));
      draw(true);
    });
    more.addEventListener("click", () => { visibleCount += batchSize; draw(); });
    draw();
    return { body, toolbar, redraw: draw };
  }

  /**
   * 選擇法術視窗（自訂內容編輯視窗的「指定法術」、自訂魔能祈喚的給予法術）：搜尋名稱、環階篩選、清單圈選一個，按「選定」。
   * spells 省略時是全部角色可用的法術（含自創法術，排在同一環最後）；回傳選的法術 ID，取消時 null。
   */
  async function openSpellChooser({ title = "選擇法術", value = "", spells = null, trigger = null } = {}) {
    let selected = value || "";
    const candidates = spells || catalog().getAllSpells();
    const rings = [...new Set(candidates.map(spell => spell.level))].filter(level => level >= 0 && level < levels.length).sort((a, b) => a - b);
    const current = catalog().getSpell(selected);
    const picker = createSpellPicker({ mode: "prepared", single: true, getSpells: () => candidates, getRings: () => rings,
      initialRing: current && rings.includes(current.level) ? current.level : undefined,
      getState: spell => ({ checked: spell.spellId === selected }),
      onToggle: (spell, checked) => { if (checked) selected = spell.spellId; } });
    picker.body.appendChild(node("p", "spell-note-muted", "點名稱看法術說明；圈選一個後按「選定」。自創法術排在同一環最後。"));
    const decision = await globalScope.AppDialog.showContent({ title, content: picker.body, variant: "spellbook",
      confirmLabel: "選定", cancelLabel: "取消", trigger, allowNested: true });
    return decision && selected ? selected : null;
  }

  async function openSpellListEditor({ value, limit, trigger }) {
    const selected = new Set(value);
    const candidates = catalog().getAllSpells();
    const known = new Set(candidates.map(spell => spell.spellId));
    for (const id of selected) {
      if (!known.has(id)) candidates.push({ spellId: id, nameZh: catalog().getMissingSpellLabel(id), level: -1 });
    }
    const picker = createSpellPicker({ mode: "prepared", getSpells: () => candidates,
      getCountSuffix: () => `，已選 ${selected.size}／${limit} 個`,
      getState: spell => ({ checked: selected.has(spell.spellId), disabled: !selected.has(spell.spellId) && selected.size >= limit }),
      onToggle: (spell, checked) => checked ? selected.add(spell.spellId) : selected.delete(spell.spellId) });
    const applied = await globalScope.AppDialog.showContent({ title: "編輯可選法術", content: picker.body,
      headerNote: node("p", "dialog-header-note", "設定這個職業能選的法術。"),
      variant: "spellbook", confirmLabel: "套用", cancelLabel: "取消", trigger, allowNested: true });
    return applied ? [...selected] : null;
  }

  // Shows only the current class table from the rendered class page, with the
  // character's level row highlighted for comparing preparation counts.
  function openClassTable(trigger) {
    const starting = castingEntry();
    const entry = globalScope.__preparedManagerClassEntry || starting;
    const source = entry?.classId && entry.classId !== starting?.classId
      ? globalScope.buildClassLevelTableSection?.(entry.classId, Infinity, { keepJumps: false })
      : document.querySelector("#classCreationInfo [data-class-feature-table]");
    if (!source) {
      globalScope.AppDialog.notify("請先選擇職業。");
      return;
    }
    const content = source.cloneNode(true);
    const title = content.querySelector("h3");
    const heading = title?.textContent || "職業特性表格";
    title?.remove();
    content.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
    // 目前職業的職業等級那一列（等級未填時不標）。
    const level = entry?.level ?? 0;
    const row = Number.isInteger(level) && level > 0 ? content.querySelectorAll(".class-feature-table tbody tr")[level - 1] : null;
    if (row) {
      row.classList.add("is-current-level");
      row.setAttribute("aria-current", "true");
    }
    return globalScope.AppDialog.showContent({ title: heading, content, variant: "class-table",
      confirmLabel: "關閉", trigger, allowNested: true });
  }

  function attachSpellBrowserHeader(body, includeClassTable = false) {
    const header = body.closest(".app-dialog").querySelector(".app-dialog__header");
    header.classList.add("spell-prepared-header");
    const title = header.querySelector("h2");
    const titleGroup = node("div", "spell-prepared-title-group");
    const browseHint = node("p", "spell-prepared-browse-hint spell-note-muted");
    const browse = node("button", "spell-prepared-browse", "全職業法術查詢");
    browse.type = "button";
    browse.setAttribute("aria-haspopup", "dialog");
    browse.title = "查閱法術";
    browse.addEventListener("click", () => globalScope.openSpellBrowser(browse));
    browseHint.appendChild(browse);
    if (includeClassTable) {
      const classTable = node("button", "spell-prepared-browse spell-prepared-class-table", "職業特性表");
      classTable.type = "button";
      classTable.setAttribute("aria-haspopup", "dialog");
      classTable.addEventListener("click", () => openClassTable(classTable));
      const space = node("span", "", "\u3000");
      space.setAttribute("aria-hidden", "true");
      browseHint.append(space, classTable);
    }
    title.before(titleGroup);
    titleGroup.append(title, browseHint);
  }

  async function manageClassBook(book, trigger) {
    if (inShareMode()) return;
    const opened = JSON.stringify(classBookIds(book.id));
    const selected = new Set(classBookIds(book.id));
    const candidates = catalog().getAllSpells().filter(spell => classBookAccepts(book, spell));
    const picker = createSpellPicker({ minLevel: 1, getSpells() {
      const byId = new Map(candidates.map(spell => [spell.spellId, spell]));
      selected.forEach(spellId => {
        if (byId.has(spellId)) return;
        const spell = catalog().getSpell(spellId);
        byId.set(spellId, isBookRing(spell?.level) ? spell : { ...spell, spellId, level: -1 });
      });
      return [...byId.values()];
    },
      getState: spell => ({ checked: selected.has(spell.spellId), disabled: !selected.has(spell.spellId)
        && (selected.size >= maxBookSpells || !hasClassBookSpace(book.id)),
        note: classBookAccepts(book, spell) ? "" : "已保留原有紀錄；目前不在指定法表中。" }),
      onToggle: (spell, checked) => checked ? selected.add(spell.spellId) : selected.delete(spell.spellId)
    });
    const decision = globalScope.AppDialog.showContent({ title: `管理${book.name}`, content: picker.body,
      variant: "spellbook", confirmLabel: "儲存", cancelLabel: "取消", trigger, allowNested: true,
      resolveConfirm() {
        const current = classBook(book.id);
        if (inShareMode() || !current || opened !== JSON.stringify(classBookIds(book.id))
          || (selected.size && !hasClassBookSpace(book.id)) || selected.size > maxBookSpells
          || [...selected].some(id => !classBookIds(book.id).includes(id)
            && !classBookAccepts(current, catalog().getSpell(id)))) {
          globalScope.AppDialog.notify("書籍或法表已變更，請重新開啟管理視窗。");
          return false;
        }
        classBooks[book.id] = [...selected];
        changed();
        return true;
      }
    });
    attachSpellBrowserHeader(picker.body);
    await decision;
  }

  async function manageWizard(trigger) {
    if (inShareMode() || !canManageBook()) return;
    const manual = isManual();
    const currentClass = castingEntry()?.classId || "";
    const selected = new Set(activeBookIds());
    const candidates = manual ? supportedSpells(1) : wizardSpells();
    const picker = createSpellPicker({ minLevel: 1, getSpells: () => [...new Map([...candidates, ...[...selected]
      .map(id => catalog().getSpell(id) || { spellId: id, level: -1, nameZh: "", nameEn: "" })]
      .map(spell => [spell.spellId, spell])).values()],
      getState: spell => ({ checked: selected.has(spell.spellId),
        note: manual || catalog().getClassIds(spell.spellId).includes("wizard") ? "" : "已保留原有紀錄；目前不在法師法表中。" }),
      onToggle: (spell, checked) => checked ? selected.add(spell.spellId) : selected.delete(spell.spellId) });
    const { body, toolbar } = picker;
    const legacy = legacyNoteIds().filter(id => !selected.has(id));
    if (legacy.length) {
      const importButton = node("button", "spell-picker-import", "勾選舊筆記法術");
      importButton.type = "button";
      importButton.addEventListener("click", () => { legacy.forEach(id => selected.add(id)); picker.redraw(); });
      toolbar.appendChild(importButton);
    }
    toolbar.after(node("p", "spell-note-muted", "勾選=新增法術；取消勾選=移出法術書，不影響準備法術清單。"));
    const decision = globalScope.AppDialog.showContent({ title: "管理法術書", content: body,
      variant: "spellbook", confirmLabel: "儲存", cancelLabel: "取消", trigger, allowNested: true });
    attachSpellBrowserHeader(body);
    const saved = await decision;
    if (saved && manual === isManual() && currentClass === (castingEntry()?.classId || "")
      && canManageBook()) setState({ spellIds: [...selected] });
  }

  async function openPreparedManager(trigger) {
    const api = management();
    const share = inShareMode();
    // 兼職（C6）：開了兼職而且兩個以上職業會施法（或有已移除的職業準備的法術）時，標題下多一列職業頁籤；換頁籤＝換職業
    // （候選、環階、名額、灰字說明都跟著換），草稿是全部職業一份，「儲存」一次存全部。手動管理不分職業（沒有頁籤）。
    const startingEntry = castingEntry();
    const casterEntries = globalScope.getSpellCastingClassEntries?.() || [];
    const characterClassIds = (globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || []).map(entry => entry.classId);
    const multiclassOn = globalScope.isCharacterMulticlassEnabled?.() === true;
    const removedClassIds = multiclassOn ? [...new Set(playerEntries().map(entry => entry.spellClass)
      .filter(classId => classId && !characterClassIds.includes(classId) && globalScope.getClassRules?.(classId)))] : [];
    const multi = multiclassOn && (casterEntries.length > 1 || removedClassIds.length > 0);
    const tabClassIds = multi ? [...casterEntries.map(entry => entry.classId), ...removedClassIds] : [];
    const shareRuleOf = classId => share ? globalScope.ShareReadonly?.getSpellChangeRule(classId) || null : null;
    const shareRule = share ? (multi ? tabClassIds.map(shareRuleOf).find(Boolean) || null : globalScope.ShareReadonly?.getSpellChangeRule()) : null;
    if (share && !shareRule) {
      globalScope.AppDialog.notify(globalScope.ShareReadonly?.getPreparedNote() || "分享模式不可更改這個職業的法術。");
      return false;
    }
    const requirement = globalScope.getPreparedSpellRequirement?.() || "";
    if (!api?.canManage() || requirement) {
      globalScope.AppDialog.notify(requirement || "請先選好職業、等級、背景與種族，才能使用『準備法術』。");
      return false;
    }
    // The management mode is part of the draft: the dialog previews the other
    // mode's list and only switches when saved.
    const savedManual = isManual();
    let manual = savedManual;
    const openedSignature = classSignature();
    const entryOfTab = classId => casterEntries.find(entry => entry.classId === classId)
      || { classId, level: 0, subclassId: "", removed: true };
    // 打開時停在第一個會施法的職業（C6 的 B9）。
    let currentEntry = multi ? entryOfTab(tabClassIds[0]) : casterEntries[0] || startingEntry;
    let currentClass = currentEntry?.classId || "";
    const classLabel = classId => globalScope.getClassRules?.(classId)?.name || classId;
    const ownsTab = entry => !multi || manual || (entry.spellSource
      ? (classOwnsSource(entry) && tabClassIds.includes(entry.spellClass) ? entry.spellClass === currentClass : currentClass === tabClassIds[0])
      : api.spellClassOf(entry) === currentClass);
    // 舊資料的額外法術（不占名額、只能移除）：草稿裡勾著的才留下，儲存時寫回。
    const legacyEntries = api.getLegacyEntries?.() || [];
    const legacyKeep = new Set(legacyEntries.map(entry => entry.spellId));
    const modes = {};
    // Class option cantrips (Blessed Warrior, Druidic Warrior) are edited in the
    // picker below as drafts of the option's cantrip fields, saved with the list.
    const grantSlots = globalScope.getClassFeatureCantripGrant?.()?.slots || [];
    const grantKeys = new Set(grantSlots.map(slot => slot.key));
    const grantDraft = new Map();
    function loadMode(mode) {
      if (!modes[mode]) {
        const preview = mode === savedManual ? { players: playerEntries(),
          sources: mode ? [] : (api.getSourceEntries?.() || api.getEntries().filter(entry => entry.spellSource)) } : api.previewMode(mode);
        const entries = preview.players.map(entry => ({ ...entry }));
        modes[mode] = { draft: entries, sources: preview.sources.filter(entry => !grantKeys.has(entry.sourceKey)),
          retained: mode ? entries.filter(entry => entry.spellSource) : [] };
      }
      return modes[mode];
    }
    let { draft, sources, retained } = loadMode(manual);
    // Availability follows the draft mode, not the saved one.
    const availability = () => manual === savedManual ? {}
      : { state: { __spellManagement: { manual, entries: sources }, class: startingEntry?.classId || "", level: startingEntry?.level ?? 0,
        subclass: startingEntry?.subclassId || "", __userClassSpellbooks: getClassBookState(),
        ...(multiclassOn ? { __multiclass: globalScope.getCharacterMulticlassState?.() } : {}) } };
    // 名額與數量只看目前頁籤的職業（兼職時）。
    const scope = () => !manual && currentClass ? { classId: currentClass } : {};
    let limits = api.getLimits(scope());
    globalScope.__preparedManagerClassEntry = currentEntry;
    const body = node("div", "spell-prepared-manager");
    const tabList = node("div", "spell-prepared-class-tabs");
    tabList.setAttribute("role", "tablist");
    tabList.setAttribute("aria-label", "準備法術的職業");
    const tabNote = node("p", "spell-note-muted spell-prepared-class-note");
    const removedNote = node("p", "spell-note-muted spell-prepared-class-removed");
    // 子職讓職業施法（成為施法者，B2）：標題下一行灰字寫子職用的法術清單與施法屬性（兼職時是目前頁籤的職業）。
    const casterNote = node("p", "spell-prepared-caster-note");
    let caster = null;
    function syncCasterNote() {
      caster = currentEntry?.removed ? null : globalScope.getSubclassCasterInfo?.(currentEntry);
      casterNote.hidden = !(caster?.active && caster.subclassName);
      casterNote.textContent = casterNote.hidden ? ""
        : `${caster.subclassName}從${caster.listLabel}的法術清單準備法術${caster.abilityLabel ? `，施法屬性為${caster.abilityLabel}` : ""}。`;
      if (!casterNote.hidden && !manual && caster.changeNote) casterNote.textContent += caster.changeNote;
    }
    syncCasterNote();
    if (multi) {
      // 2 個施法職業時寫職業名，3 個以上改成通用的一句（12-02 手機排版定案；以前用「和」把每個職業接起來）。
      const casterNames = tabClassIds.filter(classId => casterEntries.some(entry => entry.classId === classId)).map(classLabel);
      const hasUserCaster = casterEntries.length > 1 && casterEntries.some(entry => globalScope.UserContent?.isUserClassId?.(entry.classId));
      tabNote.textContent = hasUserCaster ? "各職業的準備名額分開計算。自創職業與其他職業可以各自準備同一個法術。" : casterNames.length === 2
        ? `${casterNames[0]}和${casterNames[1]}的準備名額分開計算；同一個法術只能由其中一個職業準備。`
        : "各職業的準備名額分開計算；同一個法術只能由其中一個職業準備。";
      tabClassIds.forEach(classId => {
        const tab = node("button", "spell-prepared-class-tab");
        tab.type = "button";
        tab.setAttribute("role", "tab");
        tab.dataset.classId = classId;
        tab.addEventListener("click", () => selectTab(classId));
        tab.addEventListener("keydown", event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const index = tabClassIds.indexOf(classId);
          const next = event.key === "Home" ? 0 : event.key === "End" ? tabClassIds.length - 1
            : (index + (event.key === "ArrowRight" ? 1 : -1) + tabClassIds.length) % tabClassIds.length;
          selectTab(tabClassIds[next]);
          tabList.querySelector(`[data-class-id="${tabClassIds[next]}"]`)?.focus();
        });
        tabList.appendChild(tab);
      });
      body.append(tabList, tabNote, removedNote);
    }
    // 單職業照舊：沒有子職施法的說明時不放這一行（手動管理勾選框是視窗第一列）；兼職時頁籤會換，一律放著。
    if (multi || !casterNote.hidden) body.appendChild(casterNote);
    function syncTabs() {
      const show = multi && !manual;
      tabList.hidden = !show;
      tabNote.hidden = !show;
      removedNote.hidden = !show || !currentEntry?.removed;
      removedNote.textContent = currentEntry?.removed
        ? `角色目前沒有${classLabel(currentClass)}這個職業。${classLabel(currentClass)}準備的法術會先保留，但不能施放；加回${classLabel(currentClass)}後就能再使用，不需要的話也可以在這裡取消。` : "";
      if (!show) return;
      tabList.querySelectorAll("[role='tab']").forEach(tab => {
        const classId = tab.dataset.classId;
        const entry = entryOfTab(classId);
        const tabLimits = api.getLimits({ classId });
        const totals = api.getPreparationCounts(countableEntries(), { ...availability(), classId });
        const over = !entry.removed && (totals.prepared > (tabLimits.prepared ?? 0) || totals.cantrips > (tabLimits.cantrips ?? 0));
        // 職業名照特性頁職業頁籤的縮寫（全名 → 兩字 → 一字，整列同一段，見 fitTabLabels）；後面接等級或「（已移除）」、超額時「！」。
        const labels = typeof globalScope.getClassTabLabels === "function" ? globalScope.getClassTabLabels(classId)
          : { full: classLabel(classId), medium: classLabel(classId), narrow: classLabel(classId) };
        const suffix = `${entry.removed ? "（已移除）" : ` ${entry.level}`}${over ? " ！" : ""}`;
        const key = JSON.stringify([labels, suffix]);
        if (tab.dataset.labelKey !== key) {
          tab.dataset.labelKey = key;
          tab.replaceChildren(...["full", "medium", "narrow"].map(fit => node("span", `spell-prepared-class-tab__name spell-prepared-class-tab__name--${fit}`, labels[fit])),
            node("span", "spell-prepared-class-tab__suffix", suffix));
          tab.querySelectorAll("span").forEach(span => span.setAttribute("aria-hidden", "true"));
        }
        tab.title = entry.removed ? `${classLabel(classId)}（已移除）` : `${classLabel(classId)} ${entry.level} 級`;
        tab.setAttribute("aria-label", entry.removed ? `${classLabel(classId)}（已移除）`
          : `${classLabel(classId)} ${entry.level} 級${over ? "，準備的法術超過上限" : ""}`);
        tab.setAttribute("aria-selected", String(classId === currentClass));
        tab.tabIndex = classId === currentClass ? 0 : -1;
      });
      fitTabLabels();
    }
    // 頁籤列限制在視窗寬內：每一格放不下時整列換下一段縮寫（全名 → 兩字 → 一字），一字還放不下才只有頁籤列左右滑
    // （同 class-features-ui.js 的 syncCharacterFeatureClassTabLabels）。視窗還沒打開（量不到寬度）時先不量，打開後與寬度改變時再量。
    function fitTabLabels() {
      if (tabList.hidden || !tabList.isConnected || !tabList.offsetParent) return;
      const tabs = Array.from(tabList.querySelectorAll("[role='tab']"));
      const overflows = () => tabs.some(tab => tab.scrollWidth > tab.clientWidth + 1);
      tabList.dataset.labelFit = "full";
      for (const fit of ["medium", "narrow"]) {
        if (!overflows()) break;
        tabList.dataset.labelFit = fit;
      }
      if (overflows()) tabList.dataset.labelFit = "scroll";
      const selected = tabList.querySelector("[aria-selected='true']");
      if (tabList.dataset.labelFit === "scroll" && selected) {
        const left = selected.offsetLeft - tabList.offsetLeft;
        if (left < tabList.scrollLeft) tabList.scrollLeft = left;
        else if (left + selected.offsetWidth > tabList.scrollLeft + tabList.clientWidth) tabList.scrollLeft = left + selected.offsetWidth - tabList.clientWidth;
      }
    }
    function selectTab(classId) {
      if (classId === currentClass) return;
      currentEntry = entryOfTab(classId);
      currentClass = classId;
      globalScope.__preparedManagerClassEntry = currentEntry;
      limits = api.getLimits(scope());
      syncCasterNote();
      updateClassTableLink();
      refresh(true, true);
    }
    let updateClassTableLink = () => {};
    let tabObserver = null;
    const manualToggle = node("label", "spell-prepared-manual-toggle");
    const manualInput = node("input");
    manualInput.type = "checkbox";
    manualInput.id = "manual-spell-management";
    manualInput.checked = manual;
    manualInput.dataset.stateTransient = "true";
    manualToggle.htmlFor = manualInput.id;
    manualToggle.append(manualInput, "手動管理所有「已準備」法術。");
    let confirming = false;
    manualInput.addEventListener("change", async () => {
      const next = manualInput.checked;
      if (next) {
        manualInput.checked = manual;
        if (confirming) return;
        confirming = true;
        try { if (!await api.confirmManual({ trigger: manualInput })) return; } finally { confirming = false; }
        manualInput.checked = true;
      }
      modes[manual].draft = draft;
      manual = next;
      syncCasterNote();
      limits = api.getLimits(scope());
      ({ draft, sources, retained } = loadMode(manual));
      refresh(true, true);
    });
    const sourceList = node("div", "spell-prepared-sources spell-overview-card");
    sourceList.dataset.expanded = "true";
    let showSources = false;
    const countSummary = node("div", "spell-prepared-count-summary");
    countSummary.setAttribute("role", "status");
    const counts = node("p", "spell-prepared-draft-counts");
    countSummary.appendChild(counts);
    const limitWarning = node("p", "spell-prepared-limit-warning spell-capability-warning");
    limitWarning.setAttribute("role", "status");
    limitWarning.hidden = true;
    const clear = node("button", "spell-prepared-clear app-dialog__button app-dialog__button--secondary", "清空準備");
    clear.type = "button";
    const noPreparation = node("p", "spell-note-muted spell-prepared-none", "目前職業等級沒有可準備的法術。");
    noPreparation.hidden = true;
    // 分享模式不開放切換手動管理，改放一行職業規則提示。
    const shareRuleNote = node("p", "spell-prepared-share-rule spell-note-muted", shareRule?.hint || "");
    body.append(share ? shareRuleNote : manualToggle, sourceList, noPreparation);
    let draftSnapshot;
    function refreshDraftSnapshot() {
      const editable = draft.filter(entry => !entry.spellSource);
      const sourceEntries = new Map();
      [...(manual ? retained.filter(entry => draft.includes(entry)) : sources), ...legacyEntries.filter(entry => legacyKeep.has(entry.spellId))].forEach(entry => {
        if (!sourceEntries.has(entry.spellId)) sourceEntries.set(entry.spellId, []);
        sourceEntries.get(entry.spellId).push(entry);
      });
      const owned = editable.filter(ownsTab);
      const ringCounts = levels.map(() => 0);
      owned.forEach(entry => {
        const level = Number(entry.level);
        if (level === 0 || isBookRing(level)) ringCounts[level] += 1;
      });
      draftSnapshot = { editable, selected: new Set(owned.map(entry => entry.spellId)), sourceEntries, ringCounts, cantrips: 0, prepared: 0 };
      refreshAvailableCounts();
    }
    const sourceBlocks = (spellId, classId = currentClass) => {
      const entries = draftSnapshot.sourceEntries.get(spellId);
      return Boolean(entries?.length && (manual || api.getBlockingSpellSources(spellId, { classId, entries }).length));
    };
    const countableEntries = () => draftSnapshot.editable.filter(entry => !sourceBlocks(entry.spellId, api.spellClassOf(entry)));
    const blockingOwner = spellId => {
      if (!multi || manual) return "";
      const otherGrant = grantSlots.find(slot => slot.classId !== currentClass
        && (grantDraft.get(slot.key) ?? slot.spellId) === spellId);
      if (otherGrant) return otherGrant.classId;
      const [entry] = api.getBlockingSpellPreparations(spellId, { classId: currentClass, entries: draftSnapshot.editable, otherOnly: true });
      return entry ? api.spellClassOf(entry) : "";
    };
    function refreshAvailableCounts() {
      // Nested character choices can change availability without editing this draft.
      const totals = api.getPreparationCounts(countableEntries(), { ...availability(), ...scope() });
      draftSnapshot.cantrips = totals.cantrips;
      draftSnapshot.prepared = totals.prepared;
      // 職業選項給的自選戲法（聖騎士、遊俠的戰鬥風格）只算在那個職業的頁籤。
      draftSnapshot.grant = manual ? null : globalScope.getClassFeatureCantripGrant?.(currentClass) || null;
      draftSnapshot.grantSlots = (draftSnapshot.grant?.slots || []).map(slot => grantDraft.has(slot.key) ? { ...slot, spellId: grantDraft.get(slot.key) } : slot);
    }
    const countAt = cantrip => draftSnapshot[cantrip ? "cantrips" : "prepared"];
    const grantSlotOf = id => draftSnapshot.grantSlots.find(slot => slot.spellId === id);
    const isGrantCantrip = spell => globalScope.isClassFeatureCantripGrantSpell?.(draftSnapshot.grant, spell.spellId) === true
      && !api.isEntryAvailable({ spellId: spell.spellId, spellClass: currentClass, level: 0 }, availability());
    const cantripTotals = () => ({ count: countAt(true) + draftSnapshot.grantSlots.filter(slot => slot.spellId).length,
      limit: (limits.cantrips ?? 0) + draftSnapshot.grantSlots.length });
    refreshDraftSnapshot();
    const canClear = entry => isBookRing(Number(entry.level)) && ownsTab(entry)
      && (manual ? !(share && entry.spellSource) : (!entry.spellSource && api.isEntryAvailable(entry, availability())));
    const limitAt = cantrip => Number.isFinite(cantrip ? limits.cantrips : limits.prepared)
      ? (cantrip ? limits.cantrips : limits.prepared) : Infinity;
    function drawSources() {
      sourceList.replaceChildren();
      const entries = [...(manual ? retained : sources), ...legacyEntries].filter(entry => entry.legacyCustomSpell ? !multi || manual || currentClass === tabClassIds[0] : ownsTab(entry));
      sourceList.hidden = !entries.length;
      if (!entries.length) return;
      const heading = node("div", "spell-overview-card-heading");
      const toggle = node("button", "spell-overview-toggle");
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", sourceList.dataset.expanded);
      toggle.setAttribute("aria-controls", "spell-prepared-source-options");
      const arrow = node("span", "spell-overview-arrow", "▶");
      arrow.setAttribute("aria-hidden", "true");
      const shownSources = entries.filter(entry => !entry.legacyCustomSpell);
      // 兼職：頁籤裡的永久準備都是那個職業的來源時，標題接職業名（「永久準備（德魯伊）」）。
      const ownedByTab = multi && !manual && shownSources.length && shownSources.every(entry => classOwnsSource(entry) && entry.spellClass === currentClass);
      const sourceTitle = manual ? (retained.length ? "保留的來源法術" : "") : (shownSources.length ? (ownedByTab ? `永久準備（${classLabel(currentClass)}）` : "永久準備") : "");
      toggle.append(arrow, node("span", "", [sourceTitle, legacyEntries.length ? "額外法術（舊資料）" : ""].filter(Boolean).join("／")));
      heading.appendChild(toggle);
      const sourceVisibility = node("label", "spell-picker-level spell-prepared-source-visibility");
      const sourceVisibilityInput = node("input");
      sourceVisibilityInput.type = "checkbox";
      sourceVisibilityInput.checked = showSources;
      sourceVisibilityInput.dataset.stateTransient = "true";
      sourceVisibilityInput.setAttribute("aria-controls", "spell-prepared-source-options");
      sourceVisibilityInput.addEventListener("change", () => {
        showSources = sourceVisibilityInput.checked;
        sourceList.querySelectorAll(".spell-picked-source-tag").forEach(tag => { tag.hidden = !showSources; });
        globalScope.schedulePickedSpellLayout?.();
      });
      sourceVisibility.append(sourceVisibilityInput, "顯示來源");
      heading.appendChild(sourceVisibility);
      sourceList.appendChild(heading);
      const list = node("div", "spell-picked-content spell-prepared-source-options");
      list.id = "spell-prepared-source-options";
      list.hidden = sourceList.dataset.expanded !== "true";
      toggle.addEventListener("click", () => {
        const expanded = sourceList.dataset.expanded !== "true";
        sourceList.dataset.expanded = String(expanded);
        toggle.setAttribute("aria-expanded", String(expanded));
        list.hidden = !expanded;
        globalScope.schedulePickedSpellLayout?.();
      });
      entries.forEach((entry, index) => {
        const spell = catalog().getSpell(entry.spellId);
        const legacy = entry.legacyCustomSpell === true;
        const row = node("div", "spell-picked-item spell-prepared-source");
        const check = node("label", "spell-picker-check");
        const input = node("input");
        input.type = "checkbox";
        // 額外法術（舊資料）：取消勾選再儲存就移除；分享模式照職業表鎖定。
        input.checked = legacy ? legacyKeep.has(entry.spellId) : !manual || draft.includes(entry);
        input.disabled = legacy ? share : !manual || share;
        input.dataset.stateTransient = "true";
        input.dataset.sourceKey = entry.sourceKey || entry.key || "";
        input.dataset.sourceIndex = String(index);
        input.setAttribute("aria-label", `${manual || legacy ? "保留" : "自動準備"}${spell?.nameZh || catalog().getMissingSpellLabel(entry.spellId)}，${entry.sourceLabel || entry.spellSource}`);
        input.addEventListener("change", () => {
          if (legacy) {
            if (input.checked) legacyKeep.add(entry.spellId);
            else legacyKeep.delete(entry.spellId);
          } else if (input.checked) { if (!draft.includes(entry)) draft.push(entry); }
          else draft = draft.filter(item => item !== entry);
          refresh(true, true);
          sourceList.querySelector(`[data-source-index="${index}"]`)?.focus({ preventScroll: true });
        });
        const name = node("button", "spell-picker-name", spell?.nameZh || catalog().getMissingSpellLabel(entry.spellId));
        name.type = "button";
        name.dataset.spellId = entry.spellId;
        name.addEventListener("click", () => openReadOnly(entry.spellId, name, { entry }));
        const text = node("span", "spell-prepared-source-name");
        text.appendChild(name);
        const sourceTag = node("span", "spell-picked-source-tag", `[${entry.sourceLabel || entry.source || entry.spellSource || "來源能力"}]`);
        sourceTag.hidden = !showSources;
        text.appendChild(sourceTag);
        check.appendChild(input);
        row.append(check, text);
        list.appendChild(row);
      });
      sourceList.appendChild(list);
      if (legacyEntries.length) {
        const note = node("p", "spell-note-muted spell-prepared-legacy-note",
          "額外法術（舊資料）：以前的自創法術轉過來的，照舊不占準備名額；取消勾選再按「儲存」就移除，移除後不能加回（要用請在下面照一般法術準備）。");
        note.hidden = list.hidden;
        toggle.addEventListener("click", () => { note.hidden = list.hidden; });
        sourceList.appendChild(note);
      }
      globalScope.schedulePickedSpellLayout?.();
    }
    let candidateContext = "", baseCandidates = new Map();
    function candidateSpells() {
      const context = `${manual}\u0000${JSON.stringify(currentEntry)}\u0000${classSignature()}`;
      if (context !== candidateContext) {
        candidateContext = context;
        baseCandidates = new Map();
        for (let level = 0; level <= maxRing; level += 1) {
          const ring = level === 0 ? "cantrips" : level;
          (currentEntry?.removed && !manual ? [] : globalScope.getAvailableSpellSourceClasses?.(ring, { manual, ...(multi && !manual ? { classId: currentClass } : {}) }) || []).forEach(option => {
            globalScope.getClassSpells(option.value, ring).forEach(spell => baseCandidates.set(spell.spellId, spell));
          });
        }
      }
      // 分享模式依職業表：法師只列法術書內法術、不能換戲法的職業不列戲法候選；職業選項開放的戲法維持鎖定。
      const candidates = new Map(share ? [...baseCandidates].filter(([spellId]) => globalScope.ShareReadonly?.canPrepareSpell(spellId, multi ? currentClass : undefined)) : baseCandidates);
      if (!manual && !share) getClassBookPreparationIds(currentClass).forEach(id => {
        const spell = catalog().getSpell(id);
        if (globalScope.classCanAccessSpellLevel(currentEntry || NO_CLASS, spell.level)) candidates.set(id, spell);
      });
      if (share) draftSnapshot.grantSlots.filter(slot => slot.spellId).forEach(slot => {
        const spell = catalog().getSpell(slot.spellId);
        if (spell) candidates.set(spell.spellId, spell);
      });
      else if (draftSnapshot.grant) globalScope.getClassSpells(draftSnapshot.grant.spellClass, "cantrips")
        .forEach(spell => candidates.set(spell.spellId, spell));
      // Preserve unknown imported IDs and selections that became unavailable（兼職時只留目前頁籤職業的）.
      draftSnapshot.editable.filter(ownsTab).forEach(entry => candidates.set(entry.spellId, catalog().getSpell(entry.spellId)
        || { spellId: entry.spellId, level: Number(entry.level), nameZh: "", nameEn: "" }));
      return [...candidates.values()];
    }
    const picker = createSpellPicker({ mode: "prepared", getSpells: candidateSpells,
      beforeDraw: refreshAvailableCounts,
      // Automatic management lists only rings the character can prepare now;
      // manual management lists every ring that has playable spells.
      getRings() {
        if (manual) return [0, ...bookRings];
        const rings = limits.cantrips > 0 || globalScope.hasCurrentSpellSourceCantrips?.() ? [0] : [];
        for (let ring = 1; ring <= limits.maxLevel; ring += 1) rings.push(ring);
        return rings;
      },
      // Automatic management counts only the rings the class can prepare now (cantrips
      // only with a cantrip allowance); manual management counts every ring that has playable spells.
      getCountSuffix() {
        const { limit } = cantripTotals();
        const shown = manual ? bookRings : [...(limit > 0 ? [0] : []), ...Array.from({ length: limits.maxLevel }, (_, index) => index + 1)];
        const cantrips = draftSnapshot.ringCounts[0] + draftSnapshot.grantSlots.filter(slot => slot.spellId).length;
        return shown.length ? ` | ${shown.map(ring => ring ? `${ring}環 ${draftSnapshot.ringCounts[ring]}` : `戲法 ${cantrips}`).join(" | ")} |` : "";
      },
      // Explain an empty ring filter that the class or level cannot use yet.
      getEmptyMessage(filterValue) {
        if (manual || filterValue === "" || typeof globalScope.classCanAccessSpellLevel !== "function") return "";
        const ring = Number(filterValue);
        if ((ring === 0 && draftSnapshot.grant) || globalScope.classCanAccessSpellLevel(currentEntry || NO_CLASS, ring)) return "";
        return ring === 0 ? "此職業沒有職業戲法。" : `目前職業等級尚未開放${levels[ring]}法術。`;
      },
      getState(spell) {
        const selected = draftSnapshot.selected.has(spell.spellId);
        if (grantSlotOf(spell.spellId)) return { checked: true, disabled: share };
        if (sourceBlocks(spell.spellId)) return { checked: true, disabled: true };
        const owner = blockingOwner(spell.spellId);
        if (!selected && owner) return { checked: true, disabled: true, note: `已由${classLabel(owner)}準備` };
        const tabShareRule = multi ? shareRuleOf(currentClass) : shareRule;
        if (share && !tabShareRule) return { checked: selected, disabled: true };
        if (share && spell.level === 0 && !tabShareRule.cantrips) return { checked: selected, disabled: true };
        if (isGrantCantrip(spell)) return { checked: false, disabled: !grantSlotOf("") };
        const unavailable = !manual && !api.isEntryAvailable({ spellId: spell.spellId, spellClass: currentClass, level: spell.level }, availability());
        const full = !manual && !selected && countAt(spell.level === 0) >= limitAt(spell.level === 0);
        const reason = unavailable && api.getAvailabilityReason?.({ spellId: spell.spellId, spellClass: currentClass, level: spell.level }, availability());
        return { checked: selected, disabled: !selected && (unavailable || full), unavailable,
          note: reason === "目前等級尚未開放此法術環階。" ? `目前不可用：${reason}` : "" };
      },
      onToggle(spell, checked) {
        refreshAvailableCounts();
        const grantSlot = grantSlotOf(checked ? "" : spell.spellId);
        if (grantSlot && (!checked || (isGrantCantrip(spell) && !sourceBlocks(spell.spellId)))) {
          grantDraft.set(grantSlot.key, checked ? spell.spellId : "");
          return;
        }
        if (!checked) draft = draft.filter(entry => entry.spellSource || entry.spellId !== spell.spellId || !ownsTab(entry));
        else if (!draftSnapshot.selected.has(spell.spellId) && !sourceBlocks(spell.spellId) && !blockingOwner(spell.spellId)
          && (manual || (api.isEntryAvailable({ spellId: spell.spellId, spellClass: currentClass, level: spell.level }, availability())
            && countAt(spell.level === 0) < limitAt(spell.level === 0)))) {
          const classes = catalog().getClassIds(spell.spellId);
          draft.push({ spellId: spell.spellId, spellClass: manual ? (classes.includes(currentClass) ? currentClass : classes[0] || "") : currentClass,
            level: spell.level });
        }
      }, onChange: () => refresh(false) });
    body.appendChild(picker.body);
    picker.toolbar.after(countSummary, limitWarning);
    function refresh(redraw = true, redrawSources = false) {
      refreshDraftSnapshot();
      const cantripExcess = manual ? 0 : Math.max(0, countAt(true) - limitAt(true));
      const preparedExcess = manual ? 0 : Math.max(0, countAt(false) - limitAt(false));
      countSummary.hidden = manual;
      counts.textContent = manual ? ""
        : `戲法 ${cantripTotals().count}／${cantripTotals().limit}｜${preparedRingLabel(currentEntry)} ${countAt(false)}／${limits.prepared ?? 0}`;
      counts.classList.toggle("is-over-limit", cantripExcess > 0 || preparedExcess > 0);
      limitWarning.hidden = !cantripExcess && !preparedExcess;
      limitWarning.textContent = [cantripExcess ? `戲法超過上限 ${cantripExcess} 個` : "",
        preparedExcess ? `${preparedRingLabel(currentEntry, true)}準備超過上限 ${preparedExcess} 個` : ""].filter(Boolean).join("；")
        + (limitWarning.hidden ? "" : "。仍可取消選取或儲存目前清單；新增前請先減少選取。");
      clear.disabled = !draft.some(canClear);
      // Non-casters only see their permanent list; leftover choices (such as after
      // lowering a level) keep the picker so they can still be removed.
      const pickable = manual || limits.cantrips > 0 || limits.prepared > 0 || draftSnapshot.grantSlots.length > 0
        || draftSnapshot.editable.length > 0;
      picker.body.hidden = !pickable;
      clear.hidden = !pickable;
      noPreparation.hidden = pickable;
      if (share) {
        const tabShareRule = multi ? shareRuleOf(currentClass) : shareRule;
        shareRuleNote.textContent = tabShareRule?.hint || globalScope.ShareReadonly?.getPreparedNote?.(currentClass) || "";
      }
      syncTabs();
      if (redrawSources) drawSources();
      if (redraw) picker.redraw();
    }
    clear.addEventListener("click", () => {
      draft = draft.filter(entry => !canClear(entry));
      refresh(true, manual);
    });
    refresh(false, true);
    const sourceObserver = globalScope.ResizeObserver
      ? new globalScope.ResizeObserver(() => globalScope.schedulePickedSpellLayout?.()) : null;
    sourceObserver?.observe(sourceList);
    try {
      const decision = globalScope.AppDialog.showContent({ title: "管理已準備法術", content: body,
        variant: "spellbook", confirmLabel: "儲存", cancelLabel: "取消", trigger, allowNested: true,
        async resolveConfirm() {
          if (!api.canManage() || savedManual !== isManual() || !sameEntry(startingEntry, castingEntry()) || openedSignature !== classSignature()) {
            globalScope.AppDialog.notify("角色選項已變更，請取消後重新開啟準備法術。");
            return false;
          }
          if (manual !== savedManual && !await api.setManual(manual, { confirm: false })) return false;
          api.setPlayerEntries(draft);
          api.setLegacySpellIds?.([...legacyKeep]);
          if (!manual) (globalScope.getClassFeatureCantripGrant?.()?.slots || []).forEach(slot => {
            if (grantDraft.has(slot.key)) globalScope.setClassFeatureCantripChoice(slot.key, grantDraft.get(slot.key));
          });
          return true;
        } });
      const dialog = body.closest(".app-dialog");
      dialog.querySelector(".app-dialog__actions").prepend(clear);
      // 子職讓職業施法（成為施法者）時，職業特性表是那個職業的（沒有戲法、準備數），不放這個連結。
      // 兼職：職業頁只畫起始職業，其他職業的頁籤不放這個連結。
      // 單職業照舊：子職施法時不放連結；兼職時放著，換頁籤再決定顯示。
      attachSpellBrowserHeader(body, multi || (!caster?.active && currentClass === startingEntry?.classId));
      const classTableLink = body.closest(".app-dialog")?.querySelector(".spell-prepared-class-table");
      updateClassTableLink = () => {
        if (classTableLink) classTableLink.hidden = Boolean(caster?.active) || currentClass !== startingEntry?.classId;
        if (classTableLink?.previousSibling) classTableLink.previousSibling.hidden = classTableLink.hidden;
      };
      updateClassTableLink();
      fitTabLabels();
      tabObserver = multi && globalScope.ResizeObserver ? new globalScope.ResizeObserver(() => fitTabLabels()) : null;
      tabObserver?.observe(tabList);
      return await decision;
    } finally { sourceObserver?.disconnect(); tabObserver?.disconnect(); globalScope.__preparedManagerClassEntry = null; }
  }

  async function openTomeSelection(options = {}) {
    const initial = options.initial || globalScope.getPactTomeSpellSelection();
    const known = new Set(options.knownSpellIds || globalScope.getNonPactTomeSelectedSpellIds());
    const body = node("div", "spellbook-tome-manager");
    const selects = [];
    [0, 0, 0, 1, 1].forEach((level, index) => {
      const label = node("label", "spellbook-tome-field", level ? `一環儀式 ${index - 2}` : `戲法 ${index + 1}`);
      const select = node("select");
      const empty = node("option", "", "請選擇法術");
      empty.value = "";
      select.appendChild(empty);
      select.insertAdjacentHTML("beforeend", globalScope.spellOptionsHtml(catalog().getAllSpells().filter(spell => spell.level === level
        && catalog().getClassIds(spell.spellId).length && (!level || catalog().isRitual(spell)))));
      select.value = (level ? initial.rituals?.[index - 3] : initial.cantrips?.[index]) || "";
      label.appendChild(select);
      body.appendChild(label);
      selects.push(select);
    });
    globalScope.markPreparedSpellOptions?.(body);
    const sync = () => {
      globalScope.markPreparedSpellOptions?.(body);
      selects.forEach(select => Array.from(select.options).forEach(option => {
        option.disabled = Boolean(option.value && option.value !== select.value
          && (known.has(option.value) || selects.some(peer => peer !== select && peer.value === option.value)));
      }));
      const confirm = body.closest(".app-dialog")?.querySelector(".app-dialog__button--primary");
      if (confirm) confirm.disabled = selects.some(select => !select.value) || new Set(selects.map(select => select.value)).size !== 5;
    };
    selects.forEach(select => select.addEventListener("change", sync));
    const decision = globalScope.AppDialog.showContent({ title: "管理法術書：影之書", content: body,
      headerNote: node("p", "dialog-header-note", "選 3 個戲法和 2 個一環儀式。"),
      variant: "spellbook", confirmLabel: "儲存", cancelLabel: "取消", trigger: options.trigger });
    sync();
    const saved = await decision;
    return saved ? { cantrips: selects.slice(0, 3).map(select => select.value), rituals: selects.slice(3).map(select => select.value) } : null;
  }

  function init() {
    document.getElementById("spellbook-manage")?.addEventListener("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      const id = displayedBookId();
      const custom = classBook(id);
      if (custom) await manageClassBook(custom, event.currentTarget);
      else if (id === "tome") {
        const selection = await openTomeSelection({ trigger: event.currentTarget });
        if (selection && isTome()) { globalScope.setPactTomeSpellSelection(selection); changed(); }
      } else if (canManageBook()) await manageWizard(event.currentTarget);
    });
    document.getElementById("spellbook-clear-prepared")?.addEventListener("click", event => clearPrepared(event.currentTarget));
    render();
  }

  globalScope.Spellbook = Object.freeze({ getState, setState, addWizardSpell, removeSpell, canWriteSpell, restoreState, render, getRitualEntries,
    getClassBookState, setClassBookState, isValidClassBookState, classBookAllowsPreparation, writingTargets, writeFromDetail,
    openTomeSelection, openReadOnly, openPreparedManager, openSpellChooser, openSpellListEditor, getPreparedRingLabel: preparedRingLabel });
  document.addEventListener("DOMContentLoaded", init);
})(window);
