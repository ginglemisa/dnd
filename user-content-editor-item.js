"use strict";

// 自創物品、裝備與充能編輯，處理刪除時的引用確認。
const createUserEditorItem = ({
  globalScope,
  session,
  store: {
    stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage, dismissStatusToast, setStatus, load,
    getFreshEditorLibrary
  },
  kinds: { LIMITS, ADD_LIMITS, DELETE_RESTORE_TEXT, ITEM_LIMITS, ITEM_KINDS },
  common: {
    cleanName, nameBase, cleanItemName, TEXT_CONTROL_CHARS_GLOBAL, damageTypes, damageLabel, copyState, extrasOf,
    isIntIn
  },
  classValidation: { classCraftingTemplates },
  itemValidation: {
    ITEM_KIND_BUTTONS, ITEM_KIND_NOTES, NEW_WEAPON_CATEGORIES, NEW_WEAPON_KINDS, NEW_WEAPON_DICE,
    NEW_WEAPON_DAMAGE_TYPES, NEW_WEAPON_PROPERTIES, NEW_WEAPON_PROPERTY_MAX, NEW_WEAPON_THROWN,
    NEW_WEAPON_AMMO_RANGES, NEW_WEAPON_AMMO, NEW_WEAPON_VERSATILE, NEW_WEAPON_MASTERIES, NEW_WEAPON_WEIGHTS,
    NEW_ARMOR_CATEGORIES, NEW_ARMOR_AC, NEW_ARMOR_DEX, NEW_ARMOR_STRENGTH, NEW_ARMOR_WEIGHTS, poundsOf,
    newWeaponMasteries, ITEM_EFFECT_KEYS, itemEffectGroup, itemAllowsEffect, itemEffectsFromGrants,
    grantsFromItemEffects, ITEM_BONUS_GRANT_KEYS, ITEM_USES, ITEM_RARITIES, ITEM_GRANT_KEYS, ITEM_KEYS,
    ITEM_POOL_ID, ITEM_POOL_LIMITS, ITEM_POOL_RECOVERS, ITEM_POOL_DICE_PATTERN, ITEM_POOL_KEYS,
    ITEM_SPELL_ROW_KEYS, ITEM_USE_ROW_KEYS, ITEM_USE_TYPES, ITEM_SPELL_DC, ITEM_SPELL_ATTACK,
    USER_ITEM_NAME_SUFFIX, itemNoteDescMax, itemRarityLabel, itemBaseGroups, itemBaseKind, itemCastSpell,
    itemPools, normalizeItem, isBuiltinItemName
  },
  ids: { createItemId },
  writes: { commitItem },
  fields: {
    writeFailureMessage, counters, counter, fieldMessages, attachFieldMessage, setFieldMessage, textInput,
    englishNameField, numberInput, labeled, closeNameTips, attachNameTips, SPECIAL_GEAR_TIPS, attachInfoTip,
    selectInput, choice, compactCheck, compactLine
  },
  grantEditor: { grantExpanders, createGrantEditor },
  spellEditor: { spellChooserField },
  actionEditor: { createHintEditor },
  getCharacterClasses,
  getCatalogs,
  getEffects
}) => {
  function itemWriteFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創物品已達上限（${ADD_LIMITS.items} 件），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  const itemRetainsDeletedTemplate = entry => Boolean(entry.crafted || entry.storedSpell || getCharacterClasses().isArmorModeBoundUid(entry.uid));

  async function confirmItemDelete(item, trigger) {
    const usage = getCatalogs().itemUsage(item.id);
    const ordinary = usage.entries.filter(entry => !itemRetainsDeletedTemplate(entry));
    const craftedCount = usage.entries.filter(entry => entry.crafted).length;
    const hasStoredSpell = usage.entries.some(entry => entry.storedSpell);
    const hasBoundArmorMode = usage.entries.some(entry => getCharacterClasses().isArmorModeBoundUid(entry.uid));
    const extra = session.state.classes.some(record => classCraftingTemplates(record).some(template => template.id === item.id))
      ? "使用這件模板的方案會保留選擇。重新加入同一件作品後，可繼續製作。" : "";
    const effects = [];
    if (ordinary.length) {
      const slots = ordinary.filter(entry => entry.slot).map(entry => getCatalogs().ITEM_SLOT_LABELS[entry.slot] || entry.slot);
      const slotText = slots.length ? `${slots.join("、")}會改為未裝備。` : "";
      const max = itemNoteDescMax();
      const truncated = (item.text || "").length > max ? `說明只保留前 ${max} 字。` : "";
      const ordinaryCount = ordinary.reduce((count, entry) => count + entry.quantity, 0);
      const ordinaryEffect = ordinary.length === usage.entries.length
        ? `刪除後，物品欄中的「${item.name}」會變成一般物品：保留名稱、重量和說明，但不再有效果。`
        : `其中 ${ordinaryCount} 件會轉成一般物品，保留名稱、重量和說明，移除魔法效果。`;
      effects.push(`${ordinaryEffect}${truncated}${slotText}`);
    }
    if (craftedCount) effects.push(`${craftedCount} 件成品會留在物品欄，保留裝備位置與期限。重新加入同一件作品後會恢復物品資料。`);
    if (hasStoredSpell) effects.push("有儲存法術的物品會留在物品欄，保留裝備位置、儲存的法術與剩餘次數。重新加入同一件作品後，才能繼續使用儲存的法術。");
    if (hasBoundArmorMode) effects.push("有護甲模式綁定的物品會保留在物品欄，模式效果會暫停。重新加入同一件作品後，符合能力條件並穿上該件護甲即可恢復。");
    if (!effects.length && !extra) effects.push("刪除後，角色卡就無法再選用這個作品。");
    if (extra) effects.push(extra);
    const detail = [usage.slots.length ? `裝備於${usage.slots.join("、")}` : "", usage.worn ? "穿戴中" : ""].filter(Boolean).join("、");
    const holding = usage.count ? `目前角色正在使用：\n• 物品欄 ${usage.count} 件${detail ? `（${detail}）` : ""}\n\n` : "";
    const message = `${holding}${effects.join("\n")}${holding ? "\n\n" : ""}${DELETE_RESTORE_TEXT}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創物品「${item.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 成品、已儲法的物品與綁定模式的護甲保留 UID、裝備與模板參照。其他物品沿原流程轉為一般物品。
  function convertDeletedItem(item, previousEntries) {
    const inventory = globalScope.Inventory;
    if (!inventory || inventory.isTextOnly?.()) return;
    const weight = item.kind === "wondrous" ? item.weight : item.kind === "weapon" ? poundsOf(item.weapon.weight) ?? undefined
      : item.kind === "armor" ? (item.armor.category === "shield" ? inventory.getCatalogItem?.("盾牌")?.weight : poundsOf(item.armor.weight) ?? undefined)
        : inventory.getCatalogItem?.(item.base)?.weight;
    const ordinary = previousEntries.filter(entry => !itemRetainsDeletedTemplate(entry));
    if (globalScope.clearInventoryEquipmentByUid) globalScope.clearInventoryEquipmentByUid(ordinary);
    ordinary.forEach(({ uid }) => {
      inventory.replaceEntry?.(uid, { name: item.name, ...(Number.isFinite(weight) ? { weight } : {}), ...(item.text ? { desc: item.text } : {}) });
    });
  }

  /**
   * 編輯（itemId 省略為新增）；回傳 { saved: 作品 ID }、"deleted" 或 false（取消）。
   * options.prefill：{ name, text }（物品欄自訂物品視窗的捷徑帶入的名稱與描述，規劃 21.15）。
   * 欄位：種類（新增時，奇物／魔法武器・護甲）、名稱、稀有度、使用方式或基本款、說明、效果（不改數字的九種，只有固定值）、跑團提示。
   */
  // ── 自訂物品的次數與施法（第 6c 步，規劃 21.34）：編輯視窗「效果」下面三塊「次數」「施放法術」「其他用法」。
  // 讀出來的形狀見 ITEM_KEYS 旁的註解；「充能」這個字跟著次數名稱換（每次 N 次珠子、隨意施放，不消耗珠子）。
  const ITEM_RECOVER_NOTES = Object.freeze({ dawn: "到物品詳情按「黎明恢復」補回", longRest: "跑團休息完成時自動補回", shortRest: "跑團休息完成時自動補回" });
  const numberOptions = (from, to, text = value => String(value)) => Array.from({ length: to - from + 1 }, (_, index) => [String(from + index), text(from + index)]);
  function createItemChargeEditor({ draft, nextIndex }) {
    const pools = [];
    let poolSeq = draft.poolSeq || 0;
    const poolBox = getEffects().element("fieldset", "user-content-box user-content-compact user-item-pool");
    poolBox.appendChild(getEffects().element("legend", "", "使用次數（選填）"));
    const poolList = getEffects().element("div", "user-item-pools");
    const addPool = getEffects().element("button", "user-content-add", "＋新增一組次數");
    addPool.type = "button";
    poolBox.append(poolList, addPool, getEffects().element("p", "user-content-note", "多個法術或用法可以共用同一組次數。"));
    let actionSeq = Number.isInteger(draft.actionSeq) ? draft.actionSeq : 0;
    const renders = new Set();
    const choiceText = text => getEffects().element("span", "user-content-choice-text", text);
    // 擲骰、固定 DC 與攻擊的下拉選單在窄螢幕時整組移到下一行。
    const group = (...items) => {
      const wrap = getEffects().element("span", "user-item-charge__group");
      wrap.append(...items);
      return wrap;
    };
    function refreshPools() {
      addPool.disabled = pools.length >= ITEM_POOL_LIMITS.pools || poolSeq >= ITEM_POOL_LIMITS.seq;
      pools.forEach((pool, index) => { pool.up.disabled = index === 0; });
      renders.forEach(render => render());
    }
    function addPoolRow(id, pool0) {
      const prefix = id === ITEM_POOL_ID ? "user-item-pool" : `user-item-pool-${id}`;
      const wrap = getEffects().element("div", "user-item-pool-row");
      wrap.dataset.poolId = id;
      const poolOn = choice("checkbox", { id: prefix + "-on", checked: true, text: "啟用這組次數" });
      const title = getEffects().element("strong", "user-item-pool__title");
      const poolBody = getEffects().element("div", "user-item-pool__body");
      const poolLabelInput = textInput(prefix + "-label", pool0?.label || (id === ITEM_POOL_ID ? "充能" : "充能" + (poolSeq + 1)), ITEM_POOL_LIMITS.label);
      poolLabelInput.classList.add("user-item-pool__label");
      poolLabelInput.setAttribute("aria-label", "次數名稱");
      const poolLabel = () => cleanName(poolLabelInput.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "")) || "次數";
      const poolMax = numberInput(prefix + "-max", pool0?.max ?? 3, 1, ITEM_POOL_LIMITS.max);
      poolMax.classList.add("user-item-pool__max");
      poolMax.setAttribute("aria-label", "最多幾次");
      const recover0 = pool0 ? pool0.recover || "none" : "dawn";
      const recoverName = prefix + "-recover";
      const recoverChoices = [...Object.entries(ITEM_POOL_RECOVERS), ["none", "不恢復"]].map(([value, text]) =>
        choice("radio", { name: recoverName, id: `${recoverName}-${value}`, value, checked: recover0 === value, text }));
      const recoverTicks = getEffects().element("div", "user-content-ticks");
      recoverTicks.append(...recoverChoices.map(item => item.row));
      const recoverNote = getEffects().element("p", "user-content-note user-item-pool__recover-note");
      const amount0 = pool0?.amount;
      const dice0 = typeof amount0 === "string" ? amount0.match(ITEM_POOL_DICE_PATTERN) : null;
      const amountKind0 = Number.isInteger(amount0) ? "fixed" : dice0 ? "dice" : "all";
      const amountName = prefix + "-amount";
      const amountFixed = numberInput(prefix + "-amount-fixed", Number.isInteger(amount0) ? amount0 : 1, 1, ITEM_POOL_LIMITS.max);
      amountFixed.setAttribute("aria-label", "固定恢復幾次");
      const diceCount = selectInput(prefix + "-dice-count", numberOptions(1, 4), dice0?.[1] || "1");
      diceCount.setAttribute("aria-label", "骰子數");
      const diceSides = selectInput(prefix + "-dice-sides", ["3", "4", "6", "8", "10", "12"].map(value => [value, value]), dice0?.[2] || "6");
      diceSides.setAttribute("aria-label", "骰子面數");
      const dicePlus = selectInput(prefix + "-dice-plus", numberOptions(0, 6), dice0?.[3] || "0");
      dicePlus.setAttribute("aria-label", "加值");
      const diceGroup = group(diceCount, choiceText("d"), diceSides, choiceText("＋"), dicePlus);
      const allChoice = choice("radio", { name: amountName, id: `${amountName}-all`, value: "all", checked: amountKind0 === "all", text: "全部" });
      const fixedChoice = choice("radio", { name: amountName, id: `${amountName}-fixed`, value: "fixed", checked: amountKind0 === "fixed", text: "固定", extra: [amountFixed, "次"] });
      const diceChoice = choice("radio", { name: amountName, id: `${amountName}-dice`, value: "dice", checked: amountKind0 === "dice", text: "擲骰", extra: [diceGroup] });
      const diceNote = getEffects().element("span", "user-content-choice-text user-item-pool__dice-note", "只有黎明恢復能擲骰");
      diceChoice.row.appendChild(diceNote);
      const amountTicks = getEffects().element("div", "user-content-ticks user-content-ticks--stack");
      amountTicks.append(allChoice.row, fixedChoice.row, diceChoice.row);
      const amountLine = compactLine("恢復量", amountTicks);
      poolBody.append(compactLine("次數名稱", poolLabelInput, choiceText("例如充能、珠子"), fieldMessages.get(poolLabelInput)).line,
        compactLine("最多", poolMax, choiceText("次"), fieldMessages.get(poolMax)).line,
        compactLine("恢復", recoverTicks, recoverNote).line, amountLine.line,
        getEffects().element("p", "user-content-note", "用完最後一次的後果（例如擲 d20 毀壞）請寫在說明。"));
      wrap.append(title, poolOn.row, poolBody);
      const recoverValue = () => recoverChoices.find(item => item.input.checked)?.input.value || "dawn";
      function syncPool() {
        poolBody.hidden = !poolOn.input.checked;
        const recover = recoverValue();
        recoverNote.textContent = ITEM_RECOVER_NOTES[recover] || "";
        recoverNote.hidden = !ITEM_RECOVER_NOTES[recover];
        amountLine.line.hidden = recover === "none";
        // 擲骰只有黎明（休息自動恢復只認固定數字）：其他時機停用、藏起下拉、旁邊一句說明。
        const dawn = recover === "dawn";
        if (!dawn && diceChoice.input.checked) allChoice.input.checked = true;
        diceChoice.input.disabled = !dawn;
        diceChoice.row.classList.toggle("is-disabled", !dawn);
        diceGroup.hidden = !dawn;
        diceNote.hidden = dawn;
      }
      const up = getEffects().element("button", "user-content-add", "上移");
      up.type = "button";
      const remove = getEffects().element("button", "user-content-item__remove", "刪除這組次數");
      remove.type = "button";
      wrap.append(up, remove);
      const row = { id, up, poolLabel, enabled: () => poolOn.input.checked, read(flag, stripControls) {
        if (!poolOn.input.checked) return null;
        const label = stripControls(poolLabelInput.value).trim();
        if (!label) flag("請填次數名稱。", poolLabelInput);
        else if (!cleanName(label) || label.length > ITEM_POOL_LIMITS.label) flag(`次數名稱請填 1～${ITEM_POOL_LIMITS.label} 字。`, poolLabelInput);
        const max = Number(poolMax.value);
        if (!isIntIn(max, 1, ITEM_POOL_LIMITS.max)) flag(`最多請填 1～${ITEM_POOL_LIMITS.max} 次。`, poolMax);
        const pool = { ...extrasOf(pool0, [...ITEM_POOL_KEYS, "id"]), id, label, max };
        const recover = recoverValue();
        if (recover !== "none") {
          pool.recover = recover;
          if (fixedChoice.input.checked) {
            const amount = Number(amountFixed.value);
            if (!isIntIn(amount, 1, isIntIn(max, 1, ITEM_POOL_LIMITS.max) ? max : ITEM_POOL_LIMITS.max)) flag(`固定恢復請填 1～${max} 次。`, amountFixed);
            pool.amount = amount;
          } else if (diceChoice.input.checked && recover === "dawn") {
            pool.amount = `${diceCount.value}d${diceSides.value}${dicePlus.value !== "0" ? ` + ${dicePlus.value}` : ""}`;
          }
        }
        return pool;
      } };
      up.addEventListener("click", () => {
        const index = pools.indexOf(row);
        if (index < 1) return;
        poolList.insertBefore(wrap, wrap.previousElementSibling);
        pools.splice(index, 1);
        pools.splice(index - 1, 0, row);
        refreshPools();
      });
      remove.addEventListener("click", () => {
        pools.splice(pools.indexOf(row), 1);
        wrap.remove();
        refreshPools();
      });
      wrap.addEventListener("change", () => { syncPool(); refreshPools(); });
      title.textContent = poolLabel();
      poolLabelInput.addEventListener("input", () => { title.textContent = poolLabel(); refreshPools(); });
      poolList.appendChild(wrap);
      pools.push(row);
      syncPool();
      refreshPools();
    }
    // 新作品首次新增沿用舊版 charges，刪除後不重用，避免已有花費改扣另一組。
    let firstPool = draft.poolSeq === undefined && !draft.id;
    addPool.addEventListener("click", () => {
      if (addPool.disabled) return;
      addPoolRow(firstPool ? ITEM_POOL_ID : "p" + ++poolSeq, null);
      firstPool = false;
    });
    const savedPools = itemPools(draft);
    savedPools.forEach(pool => addPoolRow(pool.id, pool));
    refreshPools();

    // 法術與其他用法共用花費。只有尚未選過組別且需扣次數時才預選第一個可用組別。
    const noPools = "請先新增或啟用一組使用次數。";
    const missingPool = "原本選的這組次數已停用或刪除，請重新選擇。";
    function costControls(id, row, spell) {
      const modeName = `${id}-cost-mode`;
      const paid = row ? row.cost !== 0 : pools.some(pool => pool.enabled());
      const free = choice("radio", { name: modeName, id: `${modeName}-free`, value: "free", checked: !paid, text: "不消耗次數" });
      const each = choice("radio", { name: modeName, id: `${modeName}-each`, value: "each", checked: paid, text: "消耗次數" });
      const ticks = getEffects().element("div", "user-content-ticks");
      ticks.append(free.row, each.row);
      const modeLine = compactLine(spell ? "施放花費" : "使用花費", ticks).line;
      const poolSelect = selectInput(id + "-pool", [], "");
      poolSelect.setAttribute("aria-label", "使用哪一組");
      const poolLine = compactLine("使用哪一組", poolSelect, attachFieldMessage(poolSelect)).line;
      const costSelect = selectInput(`${id}-cost`, numberOptions(1, ITEM_POOL_LIMITS.cost), String(row?.cost || 1));
      costSelect.setAttribute("aria-label", "每次扣除幾次");
      const unit = choiceText("");
      const costLine = compactLine("每次扣除", costSelect, unit, attachFieldMessage(costSelect)).line;
      const upcast = choice("checkbox", { id: `${id}-upcast`, checked: Boolean(row?.maxCost), text: spell ? "允許多花次數升環" : "允許多花次數" });
      const maxSelect = selectInput(`${id}-max-cost`, numberOptions(2, ITEM_POOL_LIMITS.cost), String(row?.maxCost || Math.min(ITEM_POOL_LIMITS.cost, (row?.cost || 1) + 2)));
      maxSelect.setAttribute("aria-label", "一次最多花幾次");
      const maxRow = compactLine("一次最多花", maxSelect, choiceText("次"), attachFieldMessage(maxSelect)).line;
      maxRow.classList.add("user-item-charge__max");
      if (spell) maxRow.appendChild(getEffects().element("p", "user-content-note", "每多花 1 次，法術提高 1 環。"));
      const upcastWrap = getEffects().element("div", "user-item-charge__upcast");
      upcastWrap.append(upcast.row, maxRow);
      let selected = row?.pool || (row?.cost ? ITEM_POOL_ID : "");
      let selectedLabel = "";
      function sync(cantrip = false) {
        const active = pools.filter(pool => pool.enabled());
        if (each.input.checked && !selected && active.length) selected = active[0].id;
        const current = active.find(pool => pool.id === selected);
        poolSelect.replaceChildren(...active.map(pool => new Option(pool.poolLabel(), pool.id)));
        if (current) selectedLabel = current.poolLabel();
        else {
          const previous = new Option(selectedLabel || "請選擇", selected);
          previous.disabled = true;
          poolSelect.prepend(previous);
        }
        poolSelect.value = selected;
        poolLine.hidden = !each.input.checked;
        const error = !poolLine.hidden && !current ? active.length ? missingPool : noPools : "";
        setFieldMessage(poolSelect, error);
        if (!error) poolSelect.removeAttribute("aria-invalid");
        costLine.hidden = poolLine.hidden || !current;
        unit.textContent = "次" + selectedLabel;
        upcastWrap.hidden = costLine.hidden || cantrip;
        maxRow.hidden = !upcast.input.checked;
      }
      poolSelect.addEventListener("change", () => { selected = poolSelect.value; });
      return { lines: [modeLine, poolLine, costLine, upcastWrap], sync, each, poolSelect, costSelect, upcast, maxSelect };
    }
    function readCost(cost, entry, flag, settings, { allowMax = true } = {}) {
      if (!cost.each.input.checked) {
        entry.cost = 0;
        return;
      }
      const value = Number(cost.costSelect.value);
      entry.cost = value;
      const pool = settings.find(candidate => candidate.id === cost.poolSelect.value);
      if (pool && pool.id !== ITEM_POOL_ID) entry.pool = pool.id;
      if (!pool) flag(settings.length ? missingPool : noPools, cost.poolSelect);
      else if (value > pool.max) flag("花費不能超過最多次數。", cost.costSelect);
      if (allowMax && cost.upcast.input.checked) {
        const most = Number(cost.maxSelect.value);
        if (most <= value) flag("一次最多花的次數要比每次多。", cost.maxSelect);
        else if (pool && most > pool.max) flag("花費不能超過最多次數。", cost.maxSelect);
        entry.maxCost = most;
      }
    }

    // 施放法術
    const castBox = getEffects().element("fieldset", "user-content-box user-content-compact user-content-spell-grants user-item-casts");
    castBox.appendChild(getEffects().element("legend", "", "施放法術（選填）"));
    const castList = getEffects().element("div", "user-content-spell-grants__rows");
    const castAdd = getEffects().element("button", "user-content-add user-content-spell-grants__add");
    castAdd.type = "button";
    castBox.append(castList, castAdd,
      getEffects().element("p", "user-content-note", "從物品施法不用法術位，也不必在職業法表裡。物品生效時（同調、並依使用方式手持或穿戴）才能施放。"),
      getEffects().element("p", "user-content-note", "可選內建法術或房規庫中的自創法術。"));
    const castRows = [];
    const itemSpells = () => globalScope.SpellCatalog?.getAllSpells?.({ includeUser: true }) || [];
    function addCastRow(row, focus = false) {
      const n = row?.n ?? ++actionSeq;
      const id = `user-item-cast-${nextIndex()}`;
      const wrap = getEffects().element("div", "user-content-spell-row user-item-cast");
      wrap.dataset.itemAction = `s${n}`;
      const chooser = spellChooserField(`${id}-spell`, row?.spell || "", { label: "法術", spells: itemSpells });
      const spellLine = compactLine("法術", chooser.root);
      if (chooser.message) spellLine.body.appendChild(chooser.message);
      const level = selectInput(`${id}-level`, [], "");
      level.setAttribute("aria-label", "環階");
      const levelLine = compactLine("環階", level);
      const cost = costControls(id, row, true);
      const dcName = `${id}-dc-mode`;
      const fixed0 = row?.saveDc !== undefined;
      const dcSelect = selectInput(`${id}-dc`, numberOptions(...ITEM_SPELL_DC), String(row?.saveDc ?? 15));
      dcSelect.setAttribute("aria-label", "法術豁免 DC");
      const attackSelect = selectInput(`${id}-attack`, numberOptions(...ITEM_SPELL_ATTACK, value => `+${value}`), String(row?.attackBonus ?? 7));
      attackSelect.setAttribute("aria-label", "法術攻擊加值");
      const sheet = choice("radio", { name: dcName, id: `${dcName}-sheet`, value: "sheet", checked: !fixed0, text: "用角色卡的數字" });
      const fixed = choice("radio", { name: dcName, id: `${dcName}-fixed`, value: "fixed", checked: fixed0, text: "固定",
        extra: [group(choiceText("DC"), dcSelect, choiceText("攻擊"), attackSelect)] });
      const dcTicks = getEffects().element("div", "user-content-ticks user-content-ticks--stack");
      dcTicks.append(sheet.row, fixed.row);
      const remove = getEffects().element("button", "user-content-item__remove user-content-spell-row__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個法術");
      let shownSpell = null;
      const sync = () => {
        const spell = itemCastSpell(chooser.input.value);
        const cantrip = spell?.level === 0;
        levelLine.line.hidden = !spell || spell.level === null || cantrip;
        if (spell && spell.level !== null && !cantrip && shownSpell !== spell.spellId) {
          const keep = level.value || (row?.spell === spell.spellId && row?.level ? String(row.level) : "");
          level.replaceChildren(...[["", `原環階（${spell.level} 環）`], ...numberOptions(Math.max(2, spell.level + 1), 9, value => `${value} 環`)]
            .map(([value, text]) => new Option(text, value)));
          level.value = keep;
          if (level.value !== keep) level.value = "";
        }
        shownSpell = spell?.spellId || null;
        cost.sync(cantrip);
      };
      renders.add(sync);
      wrap.addEventListener("change", sync);
      const entry = { n, wrap, chooser, level, original: row, cost, fixed: fixed.input, dcSelect, attackSelect, extras: extrasOf(row, ITEM_SPELL_ROW_KEYS) };
      remove.addEventListener("click", () => {
        renders.delete(sync);
        castRows.splice(castRows.indexOf(entry), 1);
        wrap.remove();
        syncCastRows();
        (castRows[0]?.chooser.button || castAdd).focus();
      });
      wrap.append(spellLine.line, levelLine.line, ...cost.lines, compactLine("法術 DC 與攻擊", dcTicks).line, remove);
      castList.appendChild(wrap);
      castRows.push(entry);
      sync();
      syncCastRows();
      if (focus) chooser.button.focus();
    }
    function syncCastRows() {
      castAdd.textContent = `＋新增法術（${castRows.length}／${ITEM_POOL_LIMITS.spells}）`;
      castAdd.disabled = castRows.length >= ITEM_POOL_LIMITS.spells;
    }
    castAdd.addEventListener("click", () => { if (castRows.length < ITEM_POOL_LIMITS.spells) addCastRow(null, true); });

    // 其他用法（不是法術的按鈕）
    const useBox = getEffects().element("fieldset", "user-content-box user-content-compact user-content-spell-grants user-item-uses");
    useBox.appendChild(getEffects().element("legend", "", "其他用法（選填）"));
    const useList = getEffects().element("div", "user-content-spell-grants__rows");
    const useAdd = getEffects().element("button", "user-content-add user-content-spell-grants__add");
    useAdd.type = "button";
    useBox.append(useList, useAdd, getEffects().element("p", "user-content-note", "按鈕會依動作類型放在跑團的動作、附贈動作或反應頁。若有設定花費，使用時會扣除指定次數。"));
    const useRows = [];
    function addUseRow(row, focus = false) {
      const n = row?.n ?? ++actionSeq;
      const id = `user-item-use-${nextIndex()}`;
      const wrap = getEffects().element("div", "user-content-spell-row user-item-use-row");
      wrap.dataset.itemAction = `u${n}`;
      const name = textInput(`${id}-name`, row?.name || "", ITEM_POOL_LIMITS.useName);
      name.setAttribute("aria-label", "用法名稱");
      name.classList.add("user-item-use-row__name");
      const type = selectInput(`${id}-type`, Object.entries(ITEM_USE_TYPES), row?.type || "action");
      type.setAttribute("aria-label", "動作類型");
      const cost = costControls(id, row, false);
      const text = textInput(`${id}-text`, row?.text || "", ITEM_POOL_LIMITS.useText, { multiline: true });
      text.rows = 2;
      text.setAttribute("aria-label", "用法說明");
      const textCount = counter(text, () => ITEM_POOL_LIMITS.useText);
      const remove = getEffects().element("button", "user-content-item__remove user-content-spell-row__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個用法");
      const sync = () => cost.sync();
      renders.add(sync);
      wrap.addEventListener("change", sync);
      const entry = { n, wrap, name, type, cost, text, extras: extrasOf(row, ITEM_USE_ROW_KEYS) };
      remove.addEventListener("click", () => {
        renders.delete(sync);
        useRows.splice(useRows.indexOf(entry), 1);
        wrap.remove();
        syncUseRows();
        (useRows[0]?.name || useAdd).focus();
      });
      wrap.append(compactLine("名稱", name, fieldMessages.get(name)).line, compactLine("類型", type).line, ...cost.lines,
        compactLine("說明", text, textCount.output, fieldMessages.get(text)).line, remove);
      useList.appendChild(wrap);
      useRows.push(entry);
      sync();
      syncUseRows();
      if (focus) name.focus();
    }
    function syncUseRows() {
      useAdd.textContent = `＋新增用法（${useRows.length}／${ITEM_POOL_LIMITS.uses}）`;
      useAdd.disabled = useRows.length >= ITEM_POOL_LIMITS.uses;
    }
    useAdd.addEventListener("click", () => { if (useRows.length < ITEM_POOL_LIMITS.uses) addUseRow(null, true); });

    (Array.isArray(draft.spells) ? draft.spells : []).forEach(row => addCastRow(row));
    (Array.isArray(draft.uses) ? draft.uses : []).forEach(row => addUseRow(row));
    syncCastRows();
    syncUseRows();

    function read(flag, stripControls) {
      const result = {};
      const settings = pools.map(row => row.read(flag, stripControls)).filter(Boolean);
      if (settings.length === 1 && settings[0].id === ITEM_POOL_ID) {
        const { id, ...pool } = settings[0];
        result.pool = pool;
      } else if (settings.length) result.pools = settings;
      const retiredLegacyPool = savedPools.some(pool => pool.id === ITEM_POOL_ID) && !settings.some(pool => pool.id === ITEM_POOL_ID);
      if (poolSeq || draft.poolSeq !== undefined || retiredLegacyPool) result.poolSeq = poolSeq;
      const spells = castRows.map((row) => {
        const spellId = row.chooser.input.value;
        const spell = itemCastSpell(spellId);
        if (!spellId) flag("請選一個法術。", row.chooser.button);
        else if (!spell) flag("這個法術不能從物品施放，請改選。", row.chooser.button);
        const entry = { ...row.extras, n: row.n, spell: spellId };
        readCost(row.cost, entry, flag, settings, { allowMax: spell?.level !== 0 });
        if (spell?.level === null && row.original?.spell === spellId && row.original.level) entry.level = row.original.level;
        else if (spell && spell.level !== 0 && row.level.value) entry.level = Number(row.level.value);
        if (row.fixed.checked) Object.assign(entry, { saveDc: Number(row.dcSelect.value), attackBonus: Number(row.attackSelect.value) });
        return entry;
      });
      const uses = useRows.map((row) => {
        const name = stripControls(row.name.value).trim();
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!name) flag("請填用法名稱。", row.name);
        if (!text) flag("請填用法說明。", row.text);
        const entry = { ...row.extras, n: row.n, name, type: row.type.value };
        readCost(row.cost, entry, flag, settings);
        entry.text = text;
        return entry;
      });
      if (spells.length) result.spells = spells;
      if (uses.length) result.uses = uses;
      if (actionSeq) result.actionSeq = actionSeq;
      return result;
    }

    return { boxes: [poolBox, castBox, useBox], read };
  }

  async function openItemEditor(itemId = null, trigger = null, { prefill = null } = {}) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok") return false;
    const existing = itemId ? getCatalogs().itemById(itemId) : null;
    if (itemId && !existing) return false;
    if (!existing && (session.state.items || []).length >= ADD_LIMITS.items) {
      globalScope.AppDialog?.notify?.(`自創物品已達上限（${ADD_LIMITS.items} 件）。如需新增，請先刪除不需要的作品。`, { tone: "warning" });
      return false;
    }
    const draft = existing ? copyState(existing) : { kind: "wondrous", name: String(prefill?.name || "").trim().slice(0, LIMITS.name),
      rarity: "common", use: "worn", ...(prefill?.text ? { text: String(prefill.text).slice(0, ITEM_LIMITS.text) } : {}) };
    const base = existing ? copyState(existing) : null;
    let kind = draft.kind;
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    const fields = {};

    const content = getEffects().element("div", "user-content-form user-item-form");
    const notice = getEffects().element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.appendChild(notice);

    const kindField = getEffects().element("div", "user-content-field user-item-kind");
    const kindHead = getEffects().element("div", "user-content-field__head");
    const kindLabelId = "user-item-kind-label";
    const kindLabel = getEffects().element("span", "user-content-field__label", "種類");
    kindLabel.id = kindLabelId;
    kindHead.appendChild(kindLabel);
    const kindGroup = getEffects().element("div", "magic-item-segmented user-item-kind__choices");
    kindGroup.setAttribute("role", "group");
    kindGroup.setAttribute("aria-labelledby", kindLabelId);
    const kindButtons = ITEM_KIND_BUTTONS.map(([value, text]) => {
      const button = getEffects().element("button", "magic-item-segmented__button", text);
      button.type = "button";
      button.dataset.itemKind = value;
      button.disabled = Boolean(existing);
      button.addEventListener("click", () => setKind(value));
      kindGroup.appendChild(button);
      return button;
    });
    const kindNote = getEffects().element("p", "user-content-note");
    if (existing) {
      kindField.appendChild(getEffects().element("p", "user-content-note", `種類：${ITEM_KINDS[kind]}（已固定）`));
    } else {
      kindField.append(kindHead, kindGroup, kindNote, getEffects().element("p", "user-content-note", "儲存後無法變更種類。"));
    }
    content.appendChild(kindField);

    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-item-name", draft.name, LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => LIMITS.name + nameAllowance);
    fields.name.required = true;
    const nameField = labeled("名稱（必填）", fields.name, nameCounter.output);
    nameField.appendChild(getEffects().element("p", "user-content-note", "不能和內建或其他自創物品同名。"));
    content.append(nameField, englishNameField(fields, draft));

    fields.rarity = selectInput("user-item-rarity", ITEM_RARITIES.map(rarity => [rarity, itemRarityLabel(rarity)]), draft.rarity);
    const rarityField = labeled("稀有度", fields.rarity);
    rarityField.classList.add("user-item-rarity");

    // 奇物：使用方式、同調、重量。
    const useBox = getEffects().element("fieldset", "user-content-box user-content-compact user-item-use");
    useBox.appendChild(getEffects().element("legend", "", "使用方式"));
    const useName = "user-item-use";
    const useChoices = Object.entries(ITEM_USES).map(([value, text]) => choice("radio", { name: useName, id: `${useName}-${value}`, value, checked: (draft.use || "worn") === value, text }));
    fields.use = useChoices.map(item => item.input);
    const useWrap = getEffects().element("div", "user-content-ticks");
    useWrap.append(...useChoices.map(item => item.row));
    const attuneWondrous = choice("checkbox", { id: "user-item-attune-wondrous", checked: draft.attunement === true, text: "需要同調" });
    fields.weight = getEffects().element("input");
    fields.weight.type = "number";
    fields.weight.id = "user-item-weight";
    fields.weight.min = "0";
    fields.weight.max = String(ITEM_LIMITS.weight);
    fields.weight.step = "0.1";
    fields.weight.inputMode = "decimal";
    fields.weight.placeholder = "—";
    fields.weight.value = Number.isFinite(draft.weight) ? String(draft.weight) : "";
    fields.weight.dataset.stateTransient = "true";
    fields.weight.setAttribute("aria-label", "重量（磅，選填）");
    fields.weight.classList.add("user-item-weight");
    attachFieldMessage(fields.weight);
    useBox.append(compactLine("方式", useWrap).line, compactLine("同調", attuneWondrous.row).line,
      compactLine("重量", fields.weight, getEffects().element("span", "user-content-choice-text", "磅（選填）"), fieldMessages.get(fields.weight)).line,
      getEffects().element("p", "user-content-note", "手持的物品放在主手或副手。穿戴的物品在物品欄點「穿戴」。"));
    content.appendChild(useBox);

    // 魔法武器・護甲：基本款、傷害類型、同調。
    const baseBox = getEffects().element("fieldset", "user-content-box user-content-compact user-item-base");
    baseBox.appendChild(getEffects().element("legend", "", "基本款"));
    fields.base = document.createElement("select");
    fields.base.id = "user-item-base";
    fields.base.dataset.stateTransient = "true";
    fields.base.setAttribute("aria-label", "基本款");
    (itemBaseGroups() || []).forEach((group) => {
      const optgroup = document.createElement("optgroup");
      optgroup.label = group.label;
      group.names.forEach(name => optgroup.appendChild(new Option(name, name)));
      fields.base.appendChild(optgroup);
    });
    if (draft.base && !Array.from(fields.base.options).some(option => option.value === draft.base)) fields.base.appendChild(new Option(draft.base, draft.base));
    fields.base.value = draft.base || "長劍";
    if (!fields.base.value && fields.base.options.length) fields.base.selectedIndex = 0;
    function masteryFields(prefix, values) {
      const checks = NEW_WEAPON_MASTERIES.map((value, index) => compactCheck(prefix + "-" + index, value, values.includes(value), value));
      const group = getEffects().element("div", "user-content-ticks");
      group.append(...checks.map(check => check.label));
      return { group, read: () => checks.filter(check => check.input.checked).map(check => check.input.value) };
    }
    const baseMasteries = masteryFields("user-item-base-mastery", draft.masteries || []);
    const baseMasteryLine = compactLine("額外精通", baseMasteries.group);
    const baseSummary = getEffects().element("p", "user-content-note user-item-base__summary");
    fields.damageType = selectInput("user-item-damage-type", [["", "照基本款"], ...damageTypes().map(id => [id, damageLabel(id)])], draft.damageType || "");
    fields.damageType.setAttribute("aria-label", "傷害類型");
    const damageLine = compactLine("傷害類型", fields.damageType);
    const attuneBase = choice("checkbox", { id: "user-item-attune-base", checked: draft.attunement === true, text: "需要同調" });
    baseBox.append(compactLine("基本款", fields.base).line, baseSummary, damageLine.line, baseMasteryLine.line,
      getEffects().element("p", "user-content-note", "傷害骰與屬性照基本款。基本款不能選彈藥。"), compactLine("同調", attuneBase.row).line);
    content.appendChild(baseBox);
    const syncBase = () => {
      const name = fields.base.value;
      const baseKind = itemBaseKind(name);
      damageLine.line.hidden = baseKind !== "weapon";
      baseMasteryLine.line.hidden = baseKind !== "weapon";
      baseSummary.textContent = globalScope.describeEquipmentBase?.(name) || "";
      const own = globalScope.getWeaponByName?.(name)?.傷害?.split(/\s+/u)[1] || "";
      fields.damageType.options[0].textContent = own ? `照基本款（${own}）` : "照基本款";
    };
    fields.base.addEventListener("change", syncBase);
    // 換了基本款（武器、護甲、盾牌）：數值加值的選單跟著換。
    fields.base.addEventListener("change", () => grantEditor?.syncAllowed());
    syncBase();

    // ── 新武器・護甲（6b）：類型、武器或護甲的欄位（全部從固定清單選，規劃 21.32 第 4、5 項） ──
    const segmented = (id, entries, value, label, onPick) => {
      const group = getEffects().element("div", "magic-item-segmented user-item-segmented");
      group.id = id;
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", label);
      const buttons = entries.map(([optionValue, text]) => {
        const button = getEffects().element("button", "magic-item-segmented__button", text);
        button.type = "button";
        button.dataset.value = optionValue;
        button.addEventListener("click", () => { set(optionValue); onPick?.(optionValue); });
        group.appendChild(button);
        return button;
      });
      let current = value;
      const set = (next) => {
        current = next;
        buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.value === current)));
      };
      set(value);
      return { group, buttons, get value() { return current; }, set };
    };
    const weapon0 = draft.weapon || { category: "martial", kind: "melee", damage: { dice: "1d8", type: "slashing" }, properties: [] };
    const propertyOf = id => weapon0.properties.find(property => (typeof property === "string" ? property : Object.keys(property)[0]) === id);
    const weaponBox = getEffects().element("fieldset", "user-content-box user-content-compact user-item-weapon");
    weaponBox.appendChild(getEffects().element("legend", "", "武器"));
    const weaponCategory = segmented("user-item-weapon-category", Object.entries(NEW_WEAPON_CATEGORIES), weapon0.category, "分類", () => syncNew());
    // 分類按鈕是等寬格子（.user-item-category，窄螢幕換行時不撐滿整排）。
    weaponCategory.group.classList.add("user-item-category");
    const specialWeaponNote = getEffects().element("p", "user-content-note user-item-special-note", "⚠ 目前角色沒有特殊武器熟練，裝備不了這把武器。");
    const attackName = "user-item-weapon-kind";
    const attackChoices = Object.entries(NEW_WEAPON_KINDS).map(([value, text]) => choice("radio", { name: attackName, id: `${attackName}-${value}`, value, checked: weapon0.kind === value, text }));
    const attackWrap = getEffects().element("div", "user-content-ticks");
    attackWrap.append(...attackChoices.map(item => item.row));
    fields.weaponDice = selectInput("user-item-weapon-dice", NEW_WEAPON_DICE.map(dice => [dice, dice]), weapon0.damage.dice);
    fields.weaponDice.setAttribute("aria-label", "傷害骰");
    fields.weaponDamageType = selectInput("user-item-weapon-damage-type", Object.entries(NEW_WEAPON_DAMAGE_TYPES), weapon0.damage.type);
    fields.weaponDamageType.setAttribute("aria-label", "傷害類型");
    const propertyChecks = Object.entries(NEW_WEAPON_PROPERTIES).map(([id, text]) => compactCheck(`user-item-weapon-property-${id}`, id, Boolean(propertyOf(id)), text));
    const propertyWrap = getEffects().element("div", "user-content-ticks user-item-properties");
    propertyWrap.append(...propertyChecks.map(check => check.label));
    const rangedNote = getEffects().element("p", "user-content-note", "遠程武器需勾選「投擲」或「彈藥」。攻擊時使用物品欄中已裝備的彈藥。");
    const weaponMasteries = masteryFields("user-item-weapon-mastery", newWeaponMasteries(weapon0));
    fields.weaponWeight = selectInput("user-item-weapon-weight", [["", "（未列）"], ...NEW_WEAPON_WEIGHTS.map(weight => [weight, weight])], weapon0.weight || "");
    fields.weaponWeight.setAttribute("aria-label", "重量");
    const attuneWeapon = choice("checkbox", { id: "user-item-attune-weapon", checked: draft.attunement === true && draft.kind === "weapon", text: "需要同調" });
    const propertyLine = compactLine("屬性", propertyWrap);
    // 屬性的錯誤（遠程沒有投擲或彈藥、超過 4 種）寫在屬性那一行下面（訊息掛在第一個勾選框上）。
    propertyLine.body.appendChild(attachFieldMessage(propertyChecks[0].input));
    const weaponCategoryLine = compactLine("分類", weaponCategory.group);
    weaponBox.append(weaponCategoryLine.line, specialWeaponNote, compactLine("攻擊方式", attackWrap).line,
      compactLine("傷害", fields.weaponDice, fields.weaponDamageType).line, propertyLine.line, rangedNote,
      compactLine("精通", weaponMasteries.group).line, compactLine("重量", fields.weaponWeight).line, compactLine("同調", attuneWeapon.row).line);
    // 分類按鈕組後面的 (i)：「特殊」分類的用途與熟練規則（給予元件的「特殊武器」同一段文字）。
    // (i) 在欄名「分類」旁邊（欄名是 span，不是會切換控制項的 label）。
    attachInfoTip(weaponCategoryLine.head, weaponCategoryLine.line, "user-item-weapon-special-tip", SPECIAL_GEAR_TIPS.weapon, { inside: true });
    const thrown0 = propertyOf("thrown")?.thrown || NEW_WEAPON_THROWN[0];
    const ammo0 = propertyOf("ammunition")?.ammunition || { range: [80, 320], ammo: "箭矢" };
    const rangeValue = range => `${range[0]}/${range[1]}`;
    fields.thrownRange = selectInput("user-item-weapon-thrown", NEW_WEAPON_THROWN.map(range => [rangeValue(range), `${rangeValue(range)} 呎`]), rangeValue(thrown0));
    fields.thrownRange.setAttribute("aria-label", "投擲射程");
    fields.ammoRange = selectInput("user-item-weapon-ammo-range", NEW_WEAPON_AMMO_RANGES.map(range => [rangeValue(range), `${rangeValue(range)} 呎`]), rangeValue(ammo0.range));
    fields.ammoRange.setAttribute("aria-label", "射程");
    fields.ammoType = selectInput("user-item-weapon-ammo", NEW_WEAPON_AMMO.map(ammo => [ammo, ammo]), ammo0.ammo);
    fields.ammoType.setAttribute("aria-label", "彈藥");
    fields.versatileDice = selectInput("user-item-weapon-versatile", NEW_WEAPON_VERSATILE.map(dice => [dice, dice]), propertyOf("versatile")?.versatile || "1d10");
    fields.versatileDice.setAttribute("aria-label", "雙手傷害");
    const propertySetBox = getEffects().element("fieldset", "user-content-box user-content-compact user-item-weapon-settings");
    propertySetBox.appendChild(getEffects().element("legend", "", "屬性設定"));
    const thrownLine = compactLine("投擲射程", fields.thrownRange);
    const ammoLine = compactLine("射程與彈藥", fields.ammoRange, fields.ammoType);
    const versatileLine = compactLine("雙手傷害", fields.versatileDice);
    propertySetBox.append(thrownLine.line, ammoLine.line, versatileLine.line);
    content.append(weaponBox, propertySetBox);

    const armor0 = draft.armor || { category: "light", ac: 11 };
    const armorBox = getEffects().element("fieldset", "user-content-box user-content-compact user-item-armor");
    armorBox.appendChild(getEffects().element("legend", "", "護甲"));
    const armorCategory = segmented("user-item-armor-category", Object.entries(NEW_ARMOR_CATEGORIES), armor0.category, "分類", () => {
      syncNew();
      grantEditor?.syncAllowed();
    });
    armorCategory.group.classList.add("user-item-category");
    const specialArmorNote = getEffects().element("p", "user-content-note user-item-special-note", "⚠ 目前角色沒有特殊護甲訓練，穿不上這件護甲。");
    fields.armorAc = selectInput("user-item-armor-ac", NEW_ARMOR_AC.map(ac => [String(ac), String(ac)]), String(armor0.ac || 11));
    fields.armorAc.setAttribute("aria-label", "AC");
    const acDexText = getEffects().element("span", "user-content-choice-text");
    fields.armorDex = selectInput("user-item-armor-dex", Object.entries(NEW_ARMOR_DEX), armor0.dex || "full");
    fields.armorDex.setAttribute("aria-label", "敏捷");
    fields.armorStrength = selectInput("user-item-armor-strength", [["", "（沒有）"], ...NEW_ARMOR_STRENGTH.map(value => [String(value), `力量 ${value}`])], armor0.strength ? String(armor0.strength) : "");
    fields.armorStrength.setAttribute("aria-label", "力量需求");
    const stealthCheck = choice("checkbox", { id: "user-item-armor-stealth", checked: armor0.stealthDisadvantage === true, text: "隱匿檢定有劣勢" });
    fields.armorWeight = selectInput("user-item-armor-weight", [["", "（未列）"], ...NEW_ARMOR_WEIGHTS.map(weight => [weight, weight])], armor0.weight || "");
    fields.armorWeight.setAttribute("aria-label", "重量");
    const attuneArmor = choice("checkbox", { id: "user-item-attune-armor", checked: draft.attunement === true && draft.kind === "armor", text: "需要同調" });
    const acLine = compactLine("AC", fields.armorAc, acDexText);
    const dexLine = compactLine("敏捷", fields.armorDex);
    const armorNote = getEffects().element("p", "user-content-note", "AC 加上的敏捷調整值依分類：輕甲全加，中甲最多 +2，重甲不加。盾牌固定 +2。");
    const shieldNote = getEffects().element("p", "user-content-note", "盾牌固定 AC +2，熟練與重量照網站的盾牌。");
    const strengthLine = compactLine("力量需求", fields.armorStrength);
    const stealthLine = compactLine("隱匿", stealthCheck.row);
    const armorWeightLine = compactLine("重量", fields.armorWeight);
    const armorCategoryLine = compactLine("分類", armorCategory.group);
    armorBox.append(armorCategoryLine.line, specialArmorNote, acLine.line, dexLine.line, armorNote, shieldNote, strengthLine.line, stealthLine.line,
      armorWeightLine.line, compactLine("同調", attuneArmor.row).line);
    attachInfoTip(armorCategoryLine.head, armorCategoryLine.line, "user-item-armor-special-tip", SPECIAL_GEAR_TIPS.armor, { inside: true });
    content.appendChild(armorBox);

    // 目前角色有沒有特殊武器熟練、特殊護甲訓練（分類「特殊」或指定這一件；只是提示，照樣可以儲存，規劃 22.3）。
    const hasSpecialWeaponProficiency = () => {
      const summary = globalScope.getActiveEffectSummary?.();
      return Boolean(summary?.weaponCategories?.includes("special") || (existing && summary?.weaponItems?.includes(existing.id)));
    };
    const hasSpecialArmorTraining = () => {
      const summary = globalScope.getActiveEffectSummary?.();
      return Boolean(summary?.armor?.includes("special") || (existing && summary?.armorItems?.includes(existing.id)));
    };
    function syncNew() {
      weaponBox.hidden = kind !== "weapon";
      armorBox.hidden = kind !== "armor";
      const checked = new Set(propertyChecks.filter(check => check.input.checked).map(check => check.input.value));
      propertySetBox.hidden = kind !== "weapon" || !["thrown", "ammunition", "versatile"].some(id => checked.has(id));
      thrownLine.line.hidden = !checked.has("thrown");
      ammoLine.line.hidden = !checked.has("ammunition");
      versatileLine.line.hidden = !checked.has("versatile");
      rangedNote.hidden = attackChoices.find(item => item.input.checked)?.input.value !== "ranged";
      specialWeaponNote.hidden = weaponCategory.value !== "special" || hasSpecialWeaponProficiency();
      const armorKind = armorCategory.value;
      const shield = armorKind === "shield";
      [acLine.line, strengthLine.line, stealthLine.line, armorWeightLine.line, armorNote].forEach((node) => { node.hidden = shield; });
      shieldNote.hidden = !shield;
      dexLine.line.hidden = armorKind !== "special";
      acDexText.textContent = armorKind === "special" ? "＋ 敏捷調整值（照下面的「敏捷」）"
        : ({ light: "＋ 敏捷調整值", medium: "＋ 敏捷調整值（最多 +2）", heavy: "（不加敏捷）" })[armorKind] || "";
      specialArmorNote.hidden = armorKind !== "special" || hasSpecialArmorTraining();
    }
    [weaponBox, armorBox].forEach(box => box.addEventListener("change", syncNew));

    fields.text = textInput("user-item-text", draft.text || "", ITEM_LIMITS.text, { multiline: true });
    const textCounter = counter(fields.text, () => ITEM_LIMITS.text);
    const textField = labeled("說明（選填）", fields.text, textCounter.output);
    let grantEditor = null;
    attachNameTips(textField, fields.text, { kind: "text", grantKeys: () => grantEditor?.keys() || [] });
    content.append(rarityField, textField);

    // 數值加值（7c）存在作品的 effects，編輯時和不改數字的效果放在同一個「效果」區塊；選單只列這種物品用得到的（itemEffectGroup）。
    const effectGroup = () => itemEffectGroup(kind, fields.base?.value || "", armorCategory.value);
    grantEditor = createGrantEditor({ prefix: "user-item", nextIndex, grants0: { ...(draft.grants || {}), ...grantsFromItemEffects(draft.effects) },
      hideGrantLine: draft.hideGrantLine === true,
      fixedOnly: true, keepGrantLine: true, grantLineText: "在說明中列出效果", legend: "效果（選填）", addLabel: "＋ 新增效果",
      baseNote: "依物品的穿戴、手持或攜帶方式生效，需要同調的物品須先同調。武器可同時加固定傷害與額外傷害骰。",
      itemEffects: true, itemKind: effectGroup,
      allowGrant: key => ITEM_GRANT_KEYS.includes(key) || (ITEM_BONUS_GRANT_KEYS.includes(key)
        && itemAllowsEffect(key === "attackBonus" ? "attack" : key, effectGroup())) });
    const chargeEditor = createItemChargeEditor({ draft, nextIndex });
    const hintEditor = createHintEditor({ prefix: "user-item-hint", nextIndex, value: draft, tipsGrantKeys: () => grantEditor?.keys() || [], titleName: "物品名稱" });
    const transformation = globalScope.Transformation.itemEditor(draft.transformationCr);
    const advanced = getEffects().element("details", "user-library-kind");
    advanced.open = Boolean(draft.grants || draft.effects || draft.pool || draft.uses?.length || draft.spells?.length || draft.summary || draft.hint || draft.hideGrantLine || draft.transformationCr);
    const advancedBody = getEffects().element("div", "user-library-kind__body");
    advancedBody.append(grantEditor.box, transformation.box, ...chargeEditor.boxes, hintEditor.box);
    advanced.append(getEffects().element("summary", "", "效果、次數與跑團設定（選填）"), advancedBody);
    content.appendChild(advanced);

    function setKind(value) {
      if (existing || !Object.hasOwn(ITEM_KINDS, value)) return;
      kind = value;
      syncKind();
    }
    function syncKind() {
      kindButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.itemKind === kind)));
      kindNote.textContent = ITEM_KIND_NOTES[kind];
      useBox.hidden = kind !== "wondrous";
      baseBox.hidden = kind !== "base";
      syncNew();
      // 換了種類：「＋ 新增效果」只列這種物品用得到的數值加值。
      grantEditor?.syncAllowed();
    }
    syncKind();

    if (existing) {
      const removeButton = getEffects().element("button", "user-content-delete", "刪除這個物品");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmItemDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = getEffects().element("p", "user-content-error-summary");
    summaryLine.id = "user-item-error";
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify([kind, Array.from(content.querySelectorAll("input, select, textarea"),
      control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
    }
    ["input", "change"].forEach(type => content.addEventListener(type, (event) => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    function showErrors(errors) {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        if (advanced.contains(input)) advanced.open = true;
        input.setAttribute("aria-invalid", "true");
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        const counterOutput = counters.get(input);
        if (silent && counterOutput) counterOutput.classList.add("user-content-counter--invalid");
        else setFieldMessage(input, message, "error");
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = getEffects().element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("請填寫物品名稱。", fields.name);
      else if (!cleanItemName(name)) flag(`名稱請填 1～${LIMITS.name} 字。`, fields.name);
      else if (name.includes(USER_ITEM_NAME_SUFFIX)) flag("名稱不能有「(自訂)」。", fields.name);
      else if (isBuiltinItemName(name)) flag("已有同名的內建物品，請換一個名稱。", fields.name);
      else if ((session.state.items || []).some(other => other.id !== existing?.id && other.name === name)) flag("資料庫裡已有同名的自創物品，請換一個名稱。", fields.name);
      const text = stripControls(fields.text.value.replace(/\r\n?/gu, "\n")).trim();
      const item = { ...extrasOf(existing, ITEM_KEYS), id: existing?.id || createItemId(), kind, name, nameEn: fields.nameEn.value, rarity: fields.rarity.value };
      if (text) item.text = text;
      if (kind === "wondrous") {
        item.use = fields.use.find(input => input.checked)?.value || "worn";
        if (attuneWondrous.input.checked) item.attunement = true;
        const weightText = fields.weight.value.trim();
        if (weightText) {
          const weight = Number(weightText);
          if (!Number.isFinite(weight) || weight < 0 || weight > ITEM_LIMITS.weight) flag(`重量請填 0～${ITEM_LIMITS.weight} 磅。`, fields.weight);
          else item.weight = Math.round(weight * 1000) / 1000;
        } else if (fields.weight.validity?.badInput) flag(`重量請填 0～${ITEM_LIMITS.weight} 磅。`, fields.weight);
      } else if (kind === "weapon") {
        const checked = propertyChecks.filter(check => check.input.checked).map(check => check.input.value);
        const range = text => text.split("/").map(Number);
        const properties = checked.map(id => id === "thrown" ? { thrown: range(fields.thrownRange.value) }
          : id === "versatile" ? { versatile: fields.versatileDice.value }
            : id === "ammunition" ? { ammunition: { range: range(fields.ammoRange.value), ammo: fields.ammoType.value } } : id);
        const attack = attackChoices.find(entry => entry.input.checked)?.input.value || "melee";
        const firstCheck = propertyChecks[0].input;
        if (checked.length > NEW_WEAPON_PROPERTY_MAX) flag(`屬性最多勾選 ${NEW_WEAPON_PROPERTY_MAX} 種。`, firstCheck);
        else if (attack === "ranged" && !checked.includes("thrown") && !checked.includes("ammunition")) flag("遠程武器需勾選「投擲」或「彈藥」。", firstCheck);
        else if (attack === "melee" && checked.includes("ammunition")) flag("近戰武器不能勾選「彈藥」。", firstCheck);
        else if (checked.includes("versatile") && checked.includes("twoHanded")) flag("「兩用」和「雙手」只能勾選一種。", firstCheck);
        const masteries = weaponMasteries.read();
        item.weapon = { ...extrasOf(existing?.weapon, ["category", "kind", "damage", "properties", "mastery", "masteries", "weight"]), category: weaponCategory.value, kind: attack,
          damage: { dice: fields.weaponDice.value, type: fields.weaponDamageType.value }, properties,
          ...(masteries.length > 1 ? { masteries } : masteries.length ? { mastery: masteries[0] } : {}), ...(fields.weaponWeight.value ? { weight: fields.weaponWeight.value } : {}) };
        if (attuneWeapon.input.checked) item.attunement = true;
      } else if (kind === "armor") {
        const category = armorCategory.value;
        item.armor = category === "shield" ? { category } : { ...extrasOf(existing?.armor, ["category", "ac", "dex", "strength", "stealthDisadvantage", "weight"]), category,
          ac: Number(fields.armorAc.value), ...(category === "special" ? { dex: fields.armorDex.value } : {}),
          ...(fields.armorStrength.value ? { strength: Number(fields.armorStrength.value) } : {}), ...(stealthCheck.input.checked ? { stealthDisadvantage: true } : {}),
          ...(fields.armorWeight.value ? { weight: fields.armorWeight.value } : {}) };
        if (attuneArmor.input.checked) item.attunement = true;
      } else {
        item.base = fields.base.value;
        if (itemBaseKind(item.base) === "weapon" && baseMasteries.read().length) item.masteries = baseMasteries.read();
        if (itemBaseKind(item.base) === "weapon" && fields.damageType.value) item.damageType = fields.damageType.value;
        if (attuneBase.input.checked) item.attunement = true;
      }
      // 讀出來的效果分兩份：不改數字的放 grants，數值加值轉成 effects（魔法物品的形狀；作品原本不認得的鍵照留）。
      const read = grantEditor.read(flag, base?.grants);
      const grants = Object.fromEntries(Object.entries(read).filter(([key]) => !ITEM_BONUS_GRANT_KEYS.includes(key)));
      if (Object.keys(grants).length) item.grants = grants;
      const effects = { ...extrasOf(existing?.effects, ITEM_EFFECT_KEYS), ...itemEffectsFromGrants(read) };
      if (Object.keys(effects).length) item.effects = effects;
      if (!grantEditor.showGrantLine.checked) item.hideGrantLine = true;
      const transformationCr = transformation.read();
      if (transformationCr) item.transformationCr = transformationCr;
      Object.assign(item, chargeEditor.read(flag, stripControls));
      Object.assign(item, hintEditor.read(flag, stripControls));
      if (errors.length) return showErrors(errors);
      return normalizeItem(item) || fail("物品資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (items = session.state.items || []) => {
      if (!base) return null;
      const stored = items.find(entry => entry.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = session.libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(getEffects().element("strong", "", `⚠ ${STATUS_TEXT[session.libraryStatus].title}`), getEffects().element("span", "", unreadableEditorMessage(session.libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(getEffects().element("strong", "", `ⓘ ${deleted ? "這個物品剛在其他分頁刪除了" : "這個物品剛在其他分頁儲存過"}`),
          getEffects().element("span", "", `你可以繼續編輯；按「儲存物品」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(conflict) {
      const deleted = conflict === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個物品已在其他分頁刪除，要怎麼處理？" : "這個物品已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下它。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    session.activeEditor = editorHandle;
    let savedId = null;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創物品" : "新增自創物品",
        variant: "user-item-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存物品",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(itemWriteFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const item = readDraft();
          if (!item) return false;
          let current = getCatalogs().itemById(item.id);
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            current = stored.library.items.find(work => work.id === item.id);
            const conflict = compareWithBase(stored.library.items);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                load();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          // 改名：目前角色的裝備欄位跟著換（同一批更新，再對應物品欄，規劃 22.6 第 3 點）。
          const renames = current && current.name !== item.name ? [[getCatalogs().itemCatalogName(current), getCatalogs().itemCatalogName(item)]] : [];
          const written = await commitItem(item, { renames, expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(itemWriteFailureMessage(written));
          savedId = item.id;
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome === true && savedId) return { saved: savedId };
    if (outcome === "delete" && existing) {
      const previousEntries = getCatalogs().itemUsage(existing.id).entries;
      const removed = await commitItem(existing, { remove: true });
      if (removed.ok) {
        convertDeletedItem(existing, previousEntries);
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除自創物品「${existing.name}」。`, { tone: "success" });
        return "deleted";
      }
      if (removed.reason !== "cancel") globalScope.AppDialog.notify(itemWriteFailureMessage(removed), { tone: "warning" });
    }
    return false;
  }

  return Object.freeze({ openItemEditor });
};
