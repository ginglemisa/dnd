/**
 * 魔法物品商店模式與取得視窗（傳統 defer script，無額外 runtime dependency）。
 *
 * - equipment-shop.js 的標題列切換按鈕開啟 mode：標題、說明、分類與清單換成這裡提供的內容，toolbar、分類動畫與列表外觀沿用商店。
 *   只有角色卡的商店有這個按鈕：快速創角的暫存錢包與分享模式沒有，物品欄「⋯ 更多」的「魔法物品」開關（預設關閉）關著時也沒有。
 *   模式只留在記憶體，關閉商店後恢復一般模式。
 * - 資料一律經 MagicItemCatalog；魔法物品不放進裝備內容檔（content/srd/equipment）與 equipment-notes.js、equipment-shop.js 的資料。
 * - 取得視窗：說明、基本款、選項（4 項以內分段按鈕，超過用下拉）、法術卷軸的環階與法術、魔法彈藥的數量。獲得不花費金幣、不記交易。
 * - 寫入物品欄的形狀見 inventory.js 檔頭。一般的治療藥水與法術卷軸沿用既有寫法；只以文字管理物品時比照結帳寫進攜帶物品文字。
 * - renderDetail() 是副標、說明與手動效果提示（有固定加值的物品改說明固定加值會自動計算）的共用畫面：商店視窗、物品欄視窗與裝備詳情都用它。
 */
(function (globalScope) {
  "use strict";

  const MANUAL_NOTE = "角色卡不會自動套用這項效果，請依說明處理";
  const PARTIAL_MANUAL_NOTE = "部分效果會自動計算，其餘請依說明處理";
  const SHOP_NOTE = "點物品查看效果後獲得，不花費金幣";
  // 魔法模式的法術卷軸開放到 9 環（角色開放到 20 級後使用者決定放寬；原本限 5 環）。卷軸記載的法術沒有網站版時只能「使用」、不能施放。
  const MAX_SCROLL_LEVEL = 9;
  const SITE_SCROLL_MAX_LEVEL = 1;
  const SEGMENTED_MAX = 4;
  const RARITY_ORDER = Object.freeze(["common", "uncommon", "rare", "very-rare", "legendary", "artifact"]);
  const DEFAULT_AMMO_QUANTITY = 20;
  const ICON = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20 13.5 10.5"/><path d="M7 4v4M5 6h4M19.5 14v4M17.5 16h4"/></g><path d="M17 2l1.35 3.15L21.5 6.5l-3.15 1.35L17 11l-1.35-3.15L12.5 6.5l3.15-1.35Z" fill="currentColor"/></svg>';

  const catalog = () => globalScope.MagicItemCatalog;

  function el(tagName, className = "", text = "") {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function button(className, text = "") {
    const element = el("button", className, text);
    element.type = "button";
    return element;
  }

  const byName = new Intl.Collator("zh-Hant");

  function getCategories() {
    return [["all", "全部"], ...catalog().getCategories().map(category => [category.id, category.label])];
  }

  function matchesKeyword(item, keyword) {
    return !keyword || [item.name, item.nameEn].some(value => value?.toLowerCase().replace(/’/g, "'").includes(keyword));
  }

  function hasBaseChoice(item) {
    return catalog().getBaseChoices(item.id).length > 1;
  }

  // 武器與護甲依基本款能不能選分組，奇物依小標，其他類別不分組。
  function getGroupTests(category) {
    if (category.id === "weapon" || category.id === "armor") return [["可選基本款", hasBaseChoice], ["固定基本款", item => !hasBaseChoice(item)]];
    if (category.groups.length) return category.groups.map(group => [group.label, item => item.group === group.id]);
    return [["", () => true]];
  }

  // 這件物品可能的稀有度，由低到高；隨選項變動時有多個，都沒寫時是空的。
  function getRarities(item) {
    if (item.rarity !== "varies") return [item.rarity];
    return RARITY_ORDER.filter(rarity => item.options.some(option => option.choices.some(choice => choice.rarity === rarity)));
  }

  // 依稀有度分段（隨選項變動的物品排在最低的那一段），同一段再依種類：「全部」用類別當小標，單一類別沿用類別內的小標。
  function getSections(categoryId, keyword) {
    const query = keyword?.replace(/’/g, "'");
    const items = catalog().getAll().filter(item => matchesKeyword(item, query)).sort((a, b) => byName.compare(a.name, b.name));
    const categories = catalog().getCategories().filter(category => categoryId === "all" || category.id === categoryId);
    const groupTests = categoryId === "all"
      ? categories.map(category => [category.label, item => item.category === category.id])
      : categories.flatMap(category => getGroupTests(category).map(([name, test]) => [name, item => item.category === category.id && test(item)]));
    return [...RARITY_ORDER, null].map((rarity) => {
      const members = items.filter(item => (getRarities(item)[0] ?? null) === rarity);
      const groups = groupTests.map(([name, test]) => ({ name, items: members.filter(test) })).filter(group => group.items.length);
      return { title: rarity ? catalog().getRarityLabel(rarity) : "稀有度不定", groups };
    }).filter(section => section.groups.length);
  }

  // 清單上的稀有度：隨選項變動時寫範圍，例如「非常見～極稀有」。
  function getRarityText(item) {
    if (item.rarity !== "varies") return catalog().getRarityLabel(item.rarity);
    const labels = getRarities(item).map(rarity => catalog().getRarityLabel(rarity));
    if (!labels.length) return "稀有度不定";
    return labels.length > 1 ? `${labels[0]}～${labels[labels.length - 1]}` : labels[0];
  }

  function createRow(item) {
    const row = el("li", "equipment-shop__item equipment-shop__item--magic");
    row.dataset.magicItemId = item.id;
    const trigger = button("magic-shop__row");
    trigger.setAttribute("aria-haspopup", "dialog");
    const meta = el("span", "magic-shop__meta", getRarityText(item));
    if (item.attunement) meta.appendChild(el("span", "magic-shop__attunement", "需同調"));
    const label = el("span", "magic-shop__label");
    label.appendChild(el("span", "magic-shop__name", item.name));
    if (item.nameEn) label.appendChild(el("span", "magic-shop__name-en", item.nameEn));
    trigger.append(label, meta);
    trigger.addEventListener("click", () => openGrantDialog(item, trigger));
    row.appendChild(trigger);
    return row;
  }

  // 有會自動計算的 effects（固定加值、額外傷害骰、武器屬性等）的物品；魔法彈藥網站不追蹤，不算。
  function hasAutomaticBonus(item) {
    return !item.base?.any?.every(group => group === "ammunition") && Object.keys(item.effects || {}).some(key => key !== "condition");
  }

  // 網站版的價格與說明，寫法同一般裝備的詳情。showPrice 為 false 時外層已經顯示價格。
  function renderSiteText(target, item, showPrice) {
    if (showPrice) {
      const tags = el("div", "equipment-detail-tags");
      tags.appendChild(el("span", "", item.sitePrice));
      target.appendChild(tags);
    }
    target.appendChild(el("div", "equipment-detail-description", item.siteText));
  }

  // 網站版｜SRD 版：SRD 版是譯文，副標放在譯文上方。
  function createVersionView(item, showPrice) {
    return globalScope.createContentVersionView({
      renderSite: target => renderSiteText(target, item, showPrice),
      loadSrd: async () => {
        const result = await catalog().getText(item.id);
        return result ? { header: el("p", "magic-item-detail__subtitle", catalog().getSubtitle(item.id)).outerHTML, html: result.html } : null;
      }
    });
  }

  // 選的是一般款（選項都是不寫進名稱的那一項）；法術卷軸的環階不算選項。
  function isOrdinarySelection(item, selection) {
    return item.options.filter(option => !isScrollOption(option)).every(option => option.choices.find(choice => choice.value === selection[option.id])?.omitInName);
  }

  // 卷軸的網站版只描述戲法與 1 環，2 環以上只有 SRD 版。
  function isSrdOnlyScroll(spellLevel) {
    return Number.isInteger(spellLevel) && spellLevel > SITE_SCROLL_MAX_LEVEL;
  }

  // 網站版是一般款的舊說明：還沒選選項時照常顯示，選到高等以上的藥水、2 環以上的卷軸時沒有網站版。
  function hasSiteVersion(item, selection) {
    if (!item.siteText) return false;
    if (!selection) return true;
    return item.options.some(isScrollOption) ? !isSrdOnlyScroll(selection.spellLevel) : isOrdinarySelection(item, selection);
  }

  /**
   * 把副標、說明（延遲載入，失敗可重試）與提示畫進 container；沒有這件物品時回傳 false。
   * 有網站版的物品（一般治療藥水、法術卷軸）改畫「網站版｜SRD 版」；外層已經顯示價格時傳 { hideSitePrice: true }。
   * selection 是這一件所選的選項（物品欄的 magic、取得視窗目前的選擇），用來判斷是不是一般款；不傳時視為一般款。
   * 由說明中的資料連結開啟時，readOnly 會隱藏自創物品的編輯入口。
   */
  function renderDetail(container, id, { hideSitePrice = false, selection = null, readOnly = false } = {}) {
    const item = catalog()?.get(id);
    if (!item) return false;
    const wrap = el("div", "magic-item-detail");
    if (hasSiteVersion(item, selection)) {
      wrap.appendChild(createVersionView(item, !hideSitePrice));
      if (item.manualEffect) wrap.appendChild(el("p", "magic-item-detail__manual", hasAutomaticBonus(item) ? PARTIAL_MANUAL_NOTE : MANUAL_NOTE));
      container.appendChild(wrap);
      return true;
    }
    wrap.appendChild(el("p", "magic-item-detail__subtitle", catalog().getSubtitle(id)));
    const text = el("div", "magic-item-detail__text spell-version__srd-body");
    wrap.appendChild(text);
    if (item.manualEffect) wrap.appendChild(el("p", "magic-item-detail__manual", hasAutomaticBonus(item) ? PARTIAL_MANUAL_NOTE : MANUAL_NOTE));
    container.appendChild(wrap);
    // 內容庫的自訂物品（6a）：說明是玩家的文字，由 user-content.js 用 DOM 組成（textContent），不經 innerHTML（規劃 22.6 第 4 點）。
    if (catalog().isUserItemId(id)) {
      globalScope.UserContent?.renderUserItemDetail?.(text, id, { readOnly });
      return true;
    }
    const load = () => {
      text.replaceChildren(el("p", "magic-item-detail__status", "載入說明中…"));
      catalog().getText(id).then((result) => {
        text.innerHTML = result?.html || "";
      }, () => {
        const retry = button("magic-item-detail__retry", "重試");
        retry.addEventListener("click", () => {
          load();
          text.closest(".app-dialog")?.querySelector(".app-dialog__button--primary")?.focus();
        });
        text.replaceChildren(el("p", "magic-item-detail__status", "說明載入失敗，請確認網路連線。"), retry);
      });
    };
    load();
    return true;
  }

  function createSelect(label, options) {
    const select = el("select");
    select.dataset.stateTransient = "true";
    select.setAttribute("aria-label", label);
    select.append(...options.map(([value, text]) => new Option(text, value)));
    return select;
  }

  // 一個欄位：標題、控制項與旁邊的提示。read() 回傳值，沒選好時顯示提示並回傳 undefined。
  function createField(label, control, read, missing, wrapTag = "label") {
    const wrap = el(wrapTag, "inventory-field magic-item-field");
    const hint = el("p", "starting-equipment-error");
    hint.setAttribute("aria-live", "polite");
    wrap.append(el("span", "inventory-field__label", label), control, hint);
    const clear = () => { hint.textContent = ""; };
    control.addEventListener("change", clear);
    return {
      element: wrap,
      read() {
        const value = read();
        hint.textContent = value === undefined ? missing : "";
        return value;
      },
      focus: () => (control.matches("select, input") ? control : control.querySelector("button, input"))?.focus()
    };
  }

  function createSelectField(label, placeholder, entries, missing) {
    const options = placeholder ? [["", placeholder], ...entries] : entries;
    const select = createSelect(label, options);
    return { ...createField(label, select, () => select.value || undefined, missing), select };
  }

  function createTreasureTable(rows) {
    const table = el("table", "treasure-tables__table");
    table.createCaption().textContent = "百分骰 1d100（00 代表 100）";
    const header = table.createTHead().insertRow();
    for (const title of ["點數", "魔法物品"]) {
      const column = el("th", "", title);
      column.scope = "col";
      header.appendChild(column);
    }
    const body = table.createTBody();
    const percentile = value => String(value % 100).padStart(2, "0");
    let min = 1;
    for (const { max, item, detail } of rows) {
      const row = body.insertRow();
      const range = el("th", "", min === max ? percentile(max) : `${percentile(min)}–${percentile(max)}`);
      range.scope = "row";
      row.appendChild(range);
      min = max + 1;

      const link = button("rule-reference-link treasure-tables__item", catalog().get(item).name);
      link.dataset.stateTransient = "true";
      link.setAttribute("aria-haspopup", "dialog");
      if (detail) link.appendChild(el("span", "treasure-tables__detail", `（${detail}）`));
      link.addEventListener("click", () => globalScope.RuleReferences.open("magicItem", item, link));
      row.insertCell().appendChild(link);
    }
    return table;
  }

  function openTreasureTables(trigger, theme) {
    const data = catalog().getTreasureTables();
    const themes = Object.keys(data || {});
    if (!themes.length) return false;
    return globalScope.AppDialog.showContent({
      title: "寶藏查詢",
      variant: "treasure-tables",
      allowNested: true,
      stackOnTrigger: true,
      trigger,
      showActions: false,
      initialFocus: "content",
      renderContent(body) {
        body.classList.add("treasure-tables");
        const filters = el("div", "treasure-tables__filters");
        const topic = createSelectField("寶藏主題", "", themes.map(name => [name, name]), "");
        const rarity = createSelectField("稀有度", "", [], "");
        if (themes.includes(theme)) topic.select.value = theme;
        filters.append(topic.element, rarity.element);
        const results = el("div", "treasure-tables__results");
        const description = el("p", "treasure-tables__description");
        const renderTable = () => {
          const rows = data[topic.select.value].tables[rarity.select.value];
          results.replaceChildren(description, createTreasureTable(rows));
          results.scrollTop = 0;
        };
        const renderTheme = () => {
          const { description: text, tables } = data[topic.select.value];
          description.textContent = text;
          const previous = rarity.select.value;
          const choices = RARITY_ORDER.filter(key => tables[key]);
          rarity.select.replaceChildren(...choices.map(key => new Option(catalog().getRarityLabel(key), key)));
          if (choices.includes(previous)) rarity.select.value = previous;
          renderTable();
        };
        topic.select.addEventListener("change", renderTheme);
        rarity.select.addEventListener("change", renderTable);
        body.append(filters, results);
        renderTheme();
      }
    });
  }

  // 4 項以內的選項：預設第一項；onChange(value) 在按下其他項時呼叫。
  function createSegmentedField(option, onChange) {
    const group = el("div", "magic-item-segmented");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", option.label);
    let selected = option.choices[0];
    const buttons = option.choices.map((choice) => {
      const control = button("magic-item-segmented__button", choice.label);
      control.setAttribute("aria-pressed", String(choice === selected));
      control.addEventListener("click", () => {
        selected = choice;
        buttons.forEach((item, index) => item.setAttribute("aria-pressed", String(option.choices[index] === selected)));
        onChange(selected.value);
      });
      return control;
    });
    group.append(...buttons);
    return createField(option.label, group, () => selected.value, "", "div");
  }

  // 會影響說明的選項是分段按鈕（治療藥水的等級）與卷軸環階，一般下拉不通知。
  function createOptionField(option, onChange) {
    if (option.choices.length <= SEGMENTED_MAX) return createSegmentedField(option, onChange);
    const field = createSelectField(option.label, `選擇${option.label}…`, option.choices.map((choice, index) => [String(index), choice.label]), `請先選擇${option.label}。`);
    return { ...field, read: () => { const index = field.read(); return index === undefined ? undefined : option.choices[Number(index)].value; } };
  }

  // 某環階可記載的法術：有網站版的沿用一般商店的清單；該環階沒有網站版法術時（目前沒有），取查閱用的清單。
  function getScrollSpells(spellLevel) {
    const playable = globalScope.EquipmentShop?.getSpellOptions?.(spellLevel) || [];
    if (playable.length) return playable;
    return (globalScope.SpellCatalog?.getAllReferenceSpells?.() || [])
      .filter(spell => spell.level === spellLevel && spell.classIds.length)
      .sort((a, b) => a.nameZh.localeCompare(b.nameZh, "zh-Hant"));
  }

  // 法術卷軸：環階（戲法到 9 環）與該環階的法術。
  function createScrollFields(option, onChange) {
    const choices = option.choices.filter(choice => choice.value <= MAX_SCROLL_LEVEL);
    const level = createSelectField("環階", "", choices.map((choice, index) => [String(index), choice.label]), "");
    const spells = () => getScrollSpells(choices[Number(level.select.value)].value);
    const spell = createSelectField("法術", "選擇法術…", [], "請先選擇法術。");
    const renderSpells = () => {
      // 自創法術收進最後一組「自創法術」（規劃 21.24）。
      spell.select.replaceChildren(new Option("選擇法術…", ""));
      globalScope.appendUserGroupedOptions(spell.select, spells().map(candidate => ({ value: candidate.spellId,
        label: candidate.source === "user" ? globalScope.formatUserContentName(candidate.nameZh) : candidate.nameZh, ...(candidate.source === "user" ? { user: true } : {}) })), "spell");
    };
    level.select.addEventListener("change", () => {
      renderSpells();
      onChange(choices[Number(level.select.value)].value);
    });
    renderSpells();
    return [
      { ...level, key: option.id, read: () => choices[Number(level.select.value)].value },
      { ...spell, key: "spell", read: () => {
        const spellId = spell.read();
        return spellId === undefined ? undefined : spells().find(candidate => candidate.spellId === spellId);
      } }
    ];
  }

  function createQuantityField() {
    const stepper = globalScope.InventoryUI.buildStepper(DEFAULT_AMMO_QUANTITY, "數量");
    return { ...createField("數量", stepper.wrap, () => stepper.read(), "", "div"), key: "quantity" };
  }

  function isScrollOption(option) {
    return option.id === "spellLevel";
  }

  function buildFields(item, onOptionChange) {
    const fields = [];
    const choices = catalog().getBaseChoices(item.id);
    if (choices.length > 1) fields.push({ ...createSelectField("基本款", "選擇基本款…", choices.map(name => [name, name]), "請先選擇基本款。"), key: "base" });
    item.options.forEach((option) => {
      if (isScrollOption(option)) fields.push(...createScrollFields(option, value => onOptionChange(option.id, value)));
      else fields.push({ ...createOptionField(option, value => onOptionChange(option.id, value)), key: option.id });
    });
    // 同一件魔法物品可以有武器款和彈藥款。切回武器時不沿用彈藥的取得數量。
    if (choices.some(catalog().isAmmunitionBase)) {
      const quantity = createQuantityField();
      const base = fields.find(field => field.key === "base");
      if (base && !choices.every(catalog().isAmmunitionBase)) {
        const sync = () => { quantity.element.hidden = !catalog().isAmmunitionBase(base.select.value); };
        base.select.addEventListener("change", sync);
        sync();
      }
      fields.push(quantity);
    }
    const element = fields.length ? el("div", "magic-item-fields") : null;
    fields.forEach(field => element.appendChild(field.element));
    return {
      element,
      // 全部讀過才回報，每個沒選好的欄位旁都有提示；焦點到第一個。
      read() {
        const values = { base: choices.length === 1 ? choices[0] : undefined };
        const missing = fields.filter((field) => {
          if (field.element.hidden) return false;
          values[field.key] = field.read();
          return values[field.key] === undefined;
        });
        missing[0]?.focus();
        return missing.length ? null : values;
      }
    };
  }

  // 寫進物品欄的一筆：一般的治療藥水與法術卷軸沿用既有寫法，其餘是 magic；顯示名稱由目錄算。
  function buildGrant(item, { base, spell, quantity = 1, ...values }) {
    const selection = Object.fromEntries(item.options.filter(option => !isScrollOption(option)).map(option => [option.id, values[option.id]]));
    if (spell) {
      const name = `${spell.nameZh}法術卷軸`;
      return { label: name, quantity, request: { itemId: item.equipmentName, name, quantity, spellId: spell.spellId } };
    }
    const label = catalog().getDisplayName(item.id, { ...selection, base });
    if (item.equipmentName && isOrdinarySelection(item, selection)) return { label, quantity, request: { itemId: item.equipmentName, quantity } };
    return { label, quantity, request: { ...(base ? { itemId: base } : {}), quantity, magic: { id: item.id, ...selection } } };
  }

  function grant(item, form) {
    if (globalScope.SHARE_MODE) return false;
    const values = form.read();
    if (!values) return false;
    const { label, quantity, request } = buildGrant(item, values);
    const text = quantity > 1 ? `${label} ×${quantity}` : label;
    if (globalScope.Inventory.isTextOnly()) {
      globalScope.MoneyTracker.addGearText([{ label, gearName: label, quantity }]);
      globalScope.AppDialog.notify(`已獲得${text}，已寫進攜帶物品。`, { tone: "success" });
      return "granted";
    }
    if (!globalScope.Inventory.add([request], { newStack: true })) {
      globalScope.AppDialog.notify(`物品欄最多 ${globalScope.Inventory.LIMITS.items} 筆，請先整理物品欄再獲得。`, { tone: "warning" });
      return false;
    }
    globalScope.AppDialog.notify(`已獲得${text}，已加入物品欄。`, { tone: "success" });
    return "granted";
  }

  function openGrantDialog(item, trigger) {
    let form = null;
    return globalScope.AppDialog.showContent({
      title: item.name,
      variant: "magic-item-grant",
      allowNested: true,
      trigger,
      // 手機上不要一開就跳出鍵盤或下拉，說明也才會從頭顯示。
      initialFocus: "primary",
      renderContent(body) {
        let selection = null;
        let detail = null;
        let showsSiteVersion = null;
        // 說明跟著選項：有沒有網站版改變時才重畫，版本切換鈕跟著出現或消失。
        const showDetail = () => {
          const current = hasSiteVersion(item, selection);
          if (current === showsSiteVersion) return;
          showsSiteVersion = current;
          const fragment = document.createDocumentFragment();
          renderDetail(fragment, item.id, { selection });
          const next = fragment.firstElementChild;
          if (detail) detail.replaceWith(next);
          else body.appendChild(next);
          detail = next;
        };
        showDetail();
        form = buildFields(item, (optionId, value) => {
          selection = { ...selection, [optionId]: value };
          showDetail();
        });
        if (form.element) body.appendChild(form.element);
      },
      actions: [
        { label: "取消", value: false },
        { label: "獲得", intent: "primary", resolve: () => grant(item, form) }
      ]
    });
  }

  globalScope.MagicItemShop = Object.freeze({
    mode: Object.freeze({ title: "魔法物品", note: SHOP_NOTE, icon: ICON, getCategories, getSections, createRow }),
    openTreasureTables,
    renderDetail,
    isSrdOnlyScroll
  });
})(window);
