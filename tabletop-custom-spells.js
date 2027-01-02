/**
 * 自創法術（全域 TabletopCustomSpells）：法術詳情、跑團施法、編輯視窗、刪除確認與「這個角色用在哪裡」。
 *
 * - 作品存在裝置上的自訂內容庫（user-content.js 的 UserContent，spells），不跟著角色資料；經 SpellCatalog.setUserSpells()
 *   掛進法術目錄後和內建法術走同一條選擇路（準備、已知、法術書、手動管理、能力自選、搜尋、法術卷軸）。
 *   角色只記選了哪個（__spellManagement、法術書、卷軸的 spellId、能力自選的欄位）。
 * - 唯一入口是選單「房規」總覽（openEditor 由總覽呼叫）；分享模式不能新增、編輯、刪除，詳情照常可看。
 * - 施法先處理法術位、儀式和專注，再執行作者設定的結算步驟。說明中的骰式仍可點擊擲骰。
 * - 數值填空（user-content.js 的名稱，規劃 4a-1）：跑團的詳情先把 {感知} 等名稱填上目前的數字再找骰式（{感知}d8 → 3d8 可點），
 *   角色卡與查閱換成文字（「感知調整值d8」）；{法術DC}／{法術命中} 用角色卡施法摘要的值（同自訂專長，21.17）。
 * - 使用者的文字只用 DOM API 顯示（textContent），不放進 innerHTML。
 */
(function attachTabletopCustomSpells(globalScope) {
  "use strict";

  const content = () => globalScope.UserContent;
  const options = () => content().SPELL_OPTIONS;
  // 自創法術可選的環階到角色可用法術的最高環階為止（SpellCatalog.getMaxLevel()；spell-list.js 先載入）。
  const LEVELS = ["戲法", "一環", "二環", "三環", "四環", "五環", "六環", "七環", "八環", "九環"]
    .slice(0, Math.max(1, globalScope.SpellCatalog?.getMaxLevel?.() || 4) + 1);
  const SPELL_SCROLL_ID = "法術卷軸";
  const activeCasts = new Set();
  const getRecord = spellId => content()?.getSpellRecord?.(spellId) || null;
  const element = (tag, className = "", text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  function getTimingLabels(spell) {
    const time = spell.castingTime === "custom" ? spell.castingTimeText : options().castingTimes[spell.castingTime];
    return [time, ...(spell.ritual ? ["儀式"] : [])];
  }

  // ── 這個角色用在哪裡（總覽的狀態文字、刪除確認） ──

  // 物品欄裡記載這個法術的卷軸張數（含容器裡的）。
  function countScrolls(spellId) {
    let count = 0;
    const visit = items => (Array.isArray(items) ? items : []).forEach(item => {
      if (item?.itemId === SPELL_SCROLL_ID && item.spellId === spellId) count += Math.max(0, Number(item.quantity) || 0);
      if (Array.isArray(item?.contents)) visit(item.contents);
    });
    visit(globalScope.Inventory?.getState?.().items);
    return count;
  }

  /**
   * 目前角色使用這個自創法術的位置：[{ key, label, detail }]。key：prepared（準備、已知、手動管理）、spellbook、legacy、
   * source（能力自選，例如魔法學徒）、scroll。總覽的狀態文字與刪除確認共用。
   */
  function getUsage(spellId) {
    const management = globalScope.SpellManagement;
    const usage = [];
    const book = globalScope.Spellbook?.getState?.();
    const classBooks = globalScope.Spellbook?.getClassBookState() || {};
    if (book && [...(book.wizardSpellIds || []), ...(book.manualSpellIds || []), ...Object.values(classBooks).flat()].includes(spellId)) {
      usage.push({ key: "spellbook", label: "法術書", detail: "法術書" });
    }
    if ((management?.getPlayerEntries?.() || []).some(entry => entry.spellId === spellId)) {
      usage.push({ key: "prepared", label: "已準備", detail: "準備法術的清單" });
    }
    if ((management?.getLegacySpellIds?.() || []).includes(spellId)) {
      usage.push({ key: "legacy", label: "額外法術（舊資料）", detail: "額外法術（舊資料）" });
    }
    const sources = [...new Set((management?.getSourceEntries?.() || []).filter(entry => entry.spellId === spellId)
      .map(entry => String(entry.sourceLabel || "能力自選").replace(/^來源[：:]\s*/u, "")))];
    sources.forEach(label => usage.push({ key: "source", label, detail: `${label}（能力自選）` }));
    const scrolls = countScrolls(spellId);
    if (scrolls) usage.push({ key: "scroll", label: `卷軸 ${scrolls} 張`, detail: `物品欄的法術卷軸 ×${scrolls}` });
    return usage;
  }
  const getUsageLabels = spellId => getUsage(spellId).map(item => item.label);

  // ── 詳情與施法 ──

  // 只為需要施法資訊的敘述加上預覽與結果。讀取同一套 {生物名稱} 連結，不從敘述猜召喚規則。
  function usesCastValues(spell) {
    const description = spell.description || "";
    const needsCast = spell.formulaSeq && UserFormulas.dependencies(description, { work: spell })
      .some(key => ["法術環階", "法術命中", "法術攻擊", "法術DC"].includes(key));
    return needsCast || description.includes("{法術環階}") || Boolean(globalScope.BestiaryCatalog?.linkedCastNames?.(description).length);
  }

  // 本次施法的預覽、結果與結算共用相同來源。儲法缺少的屬性不從目前角色補上。
  function formulaValues(numbers, level, stored = false) {
    const values = stored ? { 等級: numbers?.characterLevel, 熟練: numbers?.proficiencyBonus } : content().getUserTextValues();
    if (numbers) Object.assign(values, { 法術DC: numbers.saveDc, 法術命中: numbers.attackBonus });
    values.法術環階 = level;
    return values;
  }

  function descriptionList(spell, numbers, level, { committed = false, locked = false, stored = false, reading = false } = {}) {
    const list = element("ul", "tabletop-custom-spell-description");
    const user = content();
    const values = reading && !stored ? { 法術環階: level } : formulaValues(numbers, level, stored);
    const cast = { values, minimum: spell.level, locked, committed, reading };
    spell.description.split(/\r?\n/).filter(line => line.trim()).forEach(line => {
      const item = element("li");
      const text = reading ? user.describeFormulaText(line, spell)
        : user.substituteUserText(user.renderFormulaText(line, spell, values, { snapshot: true }), values, user.castingContext);
      globalScope.TabletopMode.appendCustomDiceText(item, text, spell.nameZh, cast);
      list.appendChild(item);
    });
    return list;
  }

  function castDescription(spell, entry, result, committed = false) {
    if (!usesCastValues(spell) && !(entry?.sourceKey === "builtin:cleric-divine-intervention"
      && /\{(法術DC|法術命中|法術攻擊)\}/u.test(spell.description))) return null;
    const numbers = globalScope.TabletopSpells.getResolutionCastNumbers(entry, result);
    return descriptionList(spell, numbers, result.effectiveLevel, { committed, locked: true, stored: result.storedSpell });
  }

  function createDetailBody(spell, numbers = null, stored = null) {
    const opts = options();
    const body = element("div", "tabletop-spell-detail");
    const range = spell.rangeType === "custom" ? spell.rangeText
      : spell.rangeType === "emanation" ? `自身（半徑 ${spell.rangeFeet} 呎發散）` : opts.ranges[spell.rangeType];
    const duration = spell.duration === "custom" ? spell.durationText : opts.durations[spell.duration];
    const components = [["verbal", "V"], ["somatic", "S"], ["material", "M"]]
      .filter(([key]) => spell[key]).map(([, label]) => label).join("、") || "無";
    const meta = element("dl", "tabletop-custom-spell-meta");
    const rows = [["環階", content().SPELL_LEVEL_LABELS[spell.level]], ["學派", spell.school], ["施法時間", getTimingLabels(spell).join("／")],
      ["射程", range], ["成分", components], ...(spell.material ? [["材料", spell.materials || "未填寫"]] : []),
      ["持續時間", `${spell.concentration ? "專注，" : ""}${duration}`], ["職業清單", content().spellClassText(spell.classes)]];
    rows.forEach(([label, value]) => meta.append(element("dt", "", label), element("dd", "", value)));
    // 跑團填上目前的數字，角色卡（法術頁、法術書的閱讀）換成文字；骰式照舊可點。
    const tabletop = globalScope.TabletopMode?.getMode?.() === "tabletop";
    // 給予法術的來源施法屬性和角色卡不同時（castNumbers，tabletop-spells.js 的 getEntryCastNumbers）：{法術DC}／{法術命中} 換成那一組。
    const castNumbers = tabletop ? numbers : null;
    const list = descriptionList(spell, stored?.stats || castNumbers, stored?.level ?? spell.level, { reading: !tabletop, stored: Boolean(stored) });
    if (spell.nameEn) {
      const english = element("p", "tabletop-spell-detail__english", spell.nameEn);
      english.lang = "en";
      body.appendChild(english);
    }
    body.append(meta);
    if (tabletop && usesCastValues(spell)) {
      const level = stored?.level ?? spell.level;
      body.append(element("p", "tabletop-spell-detail__source", `預覽${level ? level + " 環" : "戲法"}。施法時會依選擇更新數值。`));
    }
    body.append(list, ...(castNumbers?.text ? [element("p", "tabletop-spell-detail__source tabletop-spell-detail__ability", `施法屬性：${castNumbers.text}`)] : []),
      element("p", "tabletop-spell-detail__source", spell.resolution?.length ? "施法時會結算已設定的步驟，說明中的骰式也可點擊。"
        : "點擊骰式可擲骰。施法會扣除所選的資源並處理專注，法術效果請手動處理。"));
    return body;
  }

  async function showDetail(record, trigger, dialogOptions = {}) {
    const spell = getRecord(record?.spellId);
    if (!spell) {
      await globalScope.AppDialog.showMessage({ title: globalScope.SpellCatalog?.getMissingSpellLabel?.(record?.spellId) || "找不到這個法術",
        message: "這台裝置的資料庫裡找不到這個自創法術。角色卡會保留這個選擇，但在找回之前不會生效；不需要時可以在「準備法術」移除。如需找回，請在「自創房規資料庫」用「從檔案加入房規」，加入當初匯出的備份檔。",
        confirmLabel: "關閉", trigger, allowNested: dialogOptions.allowNested === true });
      return;
    }
    const body = createDetailBody(spell, dialogOptions.castNumbers);
    // Casting is offered only from tabletop mode; sheet readers stay read-only.
    const mode = globalScope.TabletopMode;
    const actions = [{ label: "關閉", value: "close" }];
    if ((dialogOptions.castable || dialogOptions.manageConcentration) && mode.getConcentrationSpellId?.() === spell.spellId) {
      actions.push({ label: "停止專注", value: "stop-concentration", intent: "secondary" });
    }
    if (dialogOptions.castable === true && !dialogOptions.castNumbers?.missingAbility) {
      const blocker = mode.getCastingBlocker?.(dialogOptions.entry);
      if (blocker?.blocked) body.appendChild(element("p", "druid-resource-note", blocker.note));
      else {
        if (spell.level === 0) {
          const rows = globalScope.TabletopSpells.getCastEffectRows({ spellId: spell.spellId }, "cantrip");
          if (rows.length) {
            const effects = element("dl", "tabletop-cast-summary");
            effects.append(...rows);
            body.prepend(effects);
          }
        }
        actions.push({ label: "施法", value: "cast", intent: "primary" });
      }
    }
    const result = await globalScope.AppDialog.showContent({ title: spell.nameZh, content: body, actions, trigger,
      allowNested: dialogOptions.allowNested === true, stackOnTrigger: dialogOptions.stackOnTrigger });
    if (result === "stop-concentration") {
      mode.stopConcentration(`已停止專注於${spell.nameZh}。`);
      globalScope.AppDialog.notify(`已停止專注：${spell.nameZh}。`, { tone: "info" });
    } else if (result === "cast") {
      await cast(spell, trigger, dialogOptions.entry);
    }
    // Preference changes can replace the list while this dialog is open.
    if (!trigger?.isConnected) {
      const sourceKey = dialogOptions.entry?.sourceKey || trigger?.dataset?.spellSourceKey;
      Array.from(document.querySelectorAll("#tabletop-selected-spells button[data-spell-id]"))
        .find(node => node.dataset.spellId === spell.spellId && (!sourceKey || node.dataset.spellSourceKey === sourceKey))
        ?.focus({ preventScroll: true });
    }
  }

  // 結算跟著這次施法的選擇。更換法術位時保留已選的治療對象。
  function requestCast(spell, trigger, source, healingTarget) {
    const mode = globalScope.TabletopMode;
    const entry = { ...source, spellId: spell.spellId, customSpell: spell };
    const spells = globalScope.TabletopSpells;
    const patron = spells.patronControl(entry);
    patron?.element.addEventListener("change", () => { errorMessage = ""; render(); });
    const cantrip = spell.level === 0 && !entry.resourceKey && !entry.castWithFeature;
    let castOptions = cantrip ? null : mode.getSpellCastOptions(entry);
    let methodId = cantrip ? "cantrip" : castOptions.defaultMethod;
    let slotLevel = castOptions?.defaultSlotLevel || spell.level;
    let errorMessage = "";
    const metamagic = globalScope.TabletopMetamagic?.createControl(() => { errorMessage = ""; render(); });
    const wizard = globalScope.TabletopWizard;
    const beacon = globalScope.TabletopCleric?.createBeaconControl(!spell.concentration && !spells.hasSupremeHealing()
      && Boolean(spell.resolution?.some(({ effect }) => effect?.kind === "healing" && effect.formula)));
    const overchannel = cantrip || globalScope.TabletopSurge?.effect("maxDamage") ? null : wizard?.createControl(() => {
      errorMessage = "";
      render();
      overchannel.element.querySelector("input").focus({ preventScroll: true });
    });
    const castSummary = spells.createCastSummary();
    const concentrationWarning = spells.createConcentrationWarning();
    let dialogControls = null;
    let previousConcentration = null;
    const unavailable = () => !cantrip && !castOptions.methods.length;
    const usesAdvantage = hasSpellAttack(spell);
    let attackAdvantage = true;
    const body = element("div", "tabletop-cast-form");
    const summaryRow = (term, detail) => {
      const row = element("div", "tabletop-cast-summary__row");
      row.append(element("dt", "", term), element("dd", "", detail));
      return row;
    };
    const render = () => {
      body.replaceChildren(concentrationWarning.element);
      dialogControls?.setConfirmDisabled(unavailable());
      if (unavailable()) {
        body.appendChild(element("p", "tabletop-cast-form__error", spells.NO_CAST_METHOD));
      } else if (!cantrip && castOptions.methods.length > 1) {
        const methods = element("fieldset", "tabletop-cast-form__methods");
        methods.appendChild(element("legend", "", "施法方式"));
        castOptions.methods.forEach(method => {
          const label = element("label", "tabletop-cast-form__choice");
          const input = document.createElement("input");
          input.type = "radio";
          input.name = "tabletop-custom-cast-method";
          input.value = method.id;
          input.checked = method.id === methodId;
          input.addEventListener("change", () => { methodId = input.value; errorMessage = ""; render(); });
          label.append(input, document.createTextNode(method.label));
          if (method.id === "ritual") label.appendChild(element("small", "", "（額外 10 分鐘）"));
          methods.appendChild(label);
        });
        body.appendChild(methods);
      }
      const slot = castOptions?.slots.find(item => item.level === Number(slotLevel));
      if (methodId === "slot" && castOptions.slots.length) {
        const field = element("label", "tabletop-cast-form__field");
        field.appendChild(element("span", "", "使用環位"));
        if (castOptions.slots.length > 1) {
          const select = document.createElement("select");
          select.setAttribute("aria-label", "使用環位");
          castOptions.slots.forEach(item => {
            const option = element("option", "", `${item.level} 環（剩餘 ${item.available}）`);
            option.value = String(item.level);
            option.selected = item.level === Number(slotLevel);
            select.appendChild(option);
          });
          select.addEventListener("change", () => { slotLevel = Number(select.value); errorMessage = ""; render(); select.focus(); });
          field.appendChild(select);
        } else {
          field.appendChild(element("strong", "", `${slot?.level || slotLevel} 環（唯一可用環位）`));
        }
        body.appendChild(field);
      }
      const currentId = mode.getConcentrationSpellId?.() || "";
      const method = castOptions?.methods.find(item => item.id === methodId);
      const baseLevel = methodId === "slot" ? slot?.level || spell.level : method?.effectiveLevel ?? spell.level;
      metamagic?.update(spells.getMetamagicContext(entry, { methodId, ...patron?.update(method), effectiveLevel: baseLevel, concentration: spell.concentration }));
      const enhancement = metamagic?.read() || null;
      const effectiveLevel = baseLevel + (enhancement?.levelBonus || 0);
      overchannel?.update({ entry, methodId, slotLevel: baseLevel });
      const castNote = wizard?.castNote?.(spell.spellId);
      const sculptNote = wizard?.getSculptNote(spell.spellId, effectiveLevel);
      if (usesAdvantage && spells.hasInnateAdvantage(spells.getFeatureCastEntry(entry, method))) {
        const ranged = spell.resolution.some(step => step.check?.attack === "spell" && step.check.mode === "ranged");
        body.append(spells.createInnateAttackField(attackAdvantage, value => { attackAdvantage = value; }, ranged));
      }
      if (patron) body.append(patron.element);
      if (metamagic) body.append(metamagic.element);
      if (overchannel) body.append(overchannel.element);
      const levelRow = summaryRow("施放環階", spell.level === 0 ? "戲法" : `${effectiveLevel} 環`);
      const levelChanged = methodId !== "slot" ? effectiveLevel > spell.level : Boolean(enhancement?.levelBonus);
      const replaced = spell.concentration && !unavailable() && currentId && currentId !== spell.spellId ? spells.getConcentrationName(currentId) : "";
      concentrationWarning.update(replaced);
      castSummary.update([
        ...(unavailable() ? [] : [summaryRow("消耗", cantrip ? "不消耗資源" : methodId === "slot" ? spells.slotCostText(slot)
          : methodId === "ritual" ? "不消耗法術位（儀式施法，額外 10 分鐘）"
            : methodId === "free" ? mode.formatFreeSpellCastCost(source) : method?.costText || method?.resourceLabel)]),
        ...(levelChanged ? [levelRow] : []),
        ...spells.getCastEffectRows(entry, methodId),
        ...(enhancement?.cost ? [summaryRow("術法點", `${enhancement.cost} 點`)] : []),
        ...(enhancement ? enhancement.notes.map(({ name, note }) => summaryRow(name, note)) : []),
        ...(castNote ? [summaryRow("特性效果", castNote)] : []),
        ...(sculptNote ? [summaryRow("法術塑形", sculptNote)] : []),
        ...(["slot", "pact-slot"].includes(methodId) ? mode.getCastSlotHintEntries(effectiveLevel, spell.spellId)
          .map(hint => summaryRow(hint.label, hint.detail)) : []),
        ...(spell.concentration && !replaced && !unavailable() ? [summaryRow("專注", spells.concentrationText(spell.spellId, currentId))] : [])
      ], [
        ...(levelChanged || unavailable() || ["slot", "pact-slot"].includes(methodId) ? [] : [levelRow]),
        ...(spell.concentration ? [] : [summaryRow("專注", "不需專注")])
      ]);
      const error = element("p", "tabletop-cast-form__error", errorMessage);
      error.setAttribute("role", "status");
      error.setAttribute("aria-live", "polite");
      body.append(castSummary.element);
      const preview = castDescription(spell, globalScope.TabletopSpells.getFeatureCastEntry(entry, method), { effectiveLevel });
      if (preview) body.append(preview);
      if (healingTarget) body.append(healingTarget.element);
      if (beacon) body.append(beacon.element);
      body.append(error);
    };
    render();
    return globalScope.AppDialog.showContent({
      title: `施放${spell.nameZh}`, cancelLabel: "取消", confirmLabel: "施法", dismissOnBackdrop: false, trigger,
      renderContent(container, controls) { dialogControls = controls; container.append(body); }, confirmDisabled: unavailable(),
      initialFocus: unavailable() ? "cancel" : patron || healingTarget || (cantrip && !metamagic?.element.hidden) || (!cantrip && (castOptions.methods.length > 1 || castOptions.slots.length > 1)) ? "content" : "primary",
      resolveConfirm() {
        previousConcentration = spells.readConcentration();
        const target = healingTarget?.read();
        if (healingTarget && !target) {
          errorMessage = "請選擇這次治療誰。";
          render();
          return false;
        }
        if ((patron && !patron.valid()) || JSON.stringify(getRecord(spell.spellId)) !== JSON.stringify(spell)) {
          errorMessage = "法術已變更，請取消後重新開啟。";
          render();
          return false;
        }
        const blocker = mode.getCastingBlocker?.(entry);
        if (blocker?.blocked) {
          errorMessage = blocker.reason + "施法資源維持原狀。";
          render();
          return false;
        }
        const slot = castOptions?.slots.find(item => item.level === Number(slotLevel));
        const method = castOptions?.methods.find(item => item.id === methodId);
        const enhancement = metamagic?.read() || null;
        const baseLevel = methodId === "slot" ? slot?.level || spell.level : method?.effectiveLevel ?? spell.level;
        const effectiveLevel = baseLevel + (enhancement?.levelBonus || 0);
        const ammoBlocker = globalScope.TabletopSpells.getCustomCastAmmoBlocker(spell, { effectiveLevel }, spells.getFeatureCastEntry(entry, method));
        if (ammoBlocker) {
          errorMessage = ammoBlocker;
          render();
          return false;
        }
        const surge = overchannel?.read() || null;
        const spendError = globalScope.TabletopMetamagic?.getSpendError(enhancement,
          spells.getGrantPointCost(entry, methodId)) || wizard?.getSpendError(surge);
        if (spendError) {
          errorMessage = spendError;
          render();
          return false;
        }
        const finish = result => {
          const canHaveAdvantage = usesAdvantage && spells.hasInnateAdvantage(spells.getFeatureCastEntry(entry, method));
          const cast = { ...result, ...patron?.read(result), previousConcentration, healingTarget: target, ...(beacon?.read() ? { beaconOfHope: true } : {}), ...(canHaveAdvantage ? { attackAdvantage } : {}) };
          const enhanced = globalScope.TabletopMetamagic?.applyToCast(cast, enhancement) || cast;
          return wizard?.applyToCast(enhanced, surge) || enhanced;
        };
        if (cantrip) return finish({ ok: true, method: "cantrip", effectiveLevel: 0, resourceLabel: "不消耗資源" });
        const committed = method ? mode.commitSpellCastResource(entry, {
          method: methodId,
          slotLevel: methodId === "slot" ? Number(slotLevel) : 0,
          resourceId: methodId === "slot" ? slot?.resourceId || "" : method.resourceId || ""
        }) : null;
        if (!committed?.ok) {
          castOptions = mode.getSpellCastOptions(entry);
          methodId = castOptions.defaultMethod;
          slotLevel = castOptions.defaultSlotLevel || spell.level;
          errorMessage = method ? "施法資源已變更，未消耗其他格。請重新確認目前選項後再按施法。" : spells.NO_CAST_METHOD;
          render();
          return false;
        }
        return finish(committed);
      }
    });
  }

  const hasSpellAttack = spell => Boolean(spell.resolution?.some(step => step.check?.kind === "attack" && step.check.attack === "spell"));

  async function cast(spell, trigger, source) {
    if (activeCasts.has(spell.spellId)) return;
    activeCasts.add(spell.spellId);
    try {
      await castSelected(spell, trigger, source);
    } finally {
      activeCasts.delete(spell.spellId);
    }
  }

  async function castSelected(spell, trigger, source) {
    const mode = globalScope.TabletopMode;
    const blocker = mode.getCastingBlocker?.(source);
    if (blocker?.blocked) {
      globalScope.AppDialog.notify(blocker.reason, { tone: "warning" });
      return;
    }
    const currentId = mode.getConcentrationSpellId?.() || "";
    const healingTarget = globalScope.TabletopResolution?.createHealingTargetControl?.(spell.resolution);
    const spells = globalScope.TabletopSpells;
    const entry = { ...source, spellId: spell.spellId, customSpell: spell };
    const enhanced = spell.level === 0 && globalScope.TabletopMetamagic
      && ((hasSpellAttack(spell) && spells.hasInnateAdvantage(entry))
        || globalScope.TabletopMetamagic.hasUsableOption(spells.getMetamagicContext(entry, { methodId: "cantrip", effectiveLevel: 0, concentration: spell.concentration })));
    const canCastImmediately = spell.level === 0 && !spells.patronControl?.(entry) && !enhanced && !source?.resourceKey && !source?.castWithFeature && !healingTarget && !(spell.concentration && currentId && currentId !== spell.spellId);
    if (canCastImmediately) {
      const ammoBlocker = globalScope.TabletopSpells.getCustomCastAmmoBlocker(spell, { effectiveLevel: 0 }, entry);
      if (ammoBlocker) {
        globalScope.AppDialog.notify(ammoBlocker, { tone: "warning" });
        return;
      }
    }
    const result = canCastImmediately
      ? { ok: true, method: "cantrip", effectiveLevel: 0, resourceLabel: "不消耗資源" }
      : await requestCast(spell, trigger, source, healingTarget);
    if (!result?.ok) return;
    if (await settleCast(spell, trigger, source, result) === false) return;
    await globalScope.TabletopMetamagic?.resolveUserRolls(result, trigger);
  }

  async function settleCast(spell, trigger, source, result) {
    const spells = globalScope.TabletopSpells;
    const entry = spells.getFeatureCastEntry({ ...source, spellId: spell.spellId, spell }, result);
    result = spells.applyCastEffects(entry, result);
    const visibilityNote = spells.onSpellCast(entry, result);
    spells.beginConcentration(entry, result);
    const ended = spells.endedConcentrationNote(result.previousConcentration);
    if (!await spells.afterClassCast(entry, result, trigger)) return false;
    const evoker = await spells.describeEvokerCast(entry, result, trigger);
    const summary = `${spells.describeCast(entry, result)}${visibilityNote}${ended}${globalScope.TabletopMetamagic?.describe(result.metamagic) || ""}${evoker}`;
    if (await globalScope.TabletopSpells?.resolveCustomCast?.(spell, source, result, trigger, summary)) return;
    globalScope.AppDialog.notify(`${summary}骰式請在法術說明中點擊擲骰。`, { tone: "success" });
  }

  // 從法術卷軸施放自創法術：確認後由物品欄扣掉卷軸（commit 回傳焦點目標，失敗回傳假值），再處理專注。
  async function castFromScroll(spellId, options) {
    if (activeCasts.has(spellId)) return false;
    activeCasts.add(spellId);
    try {
      return await castSelectedScroll(spellId, options);
    } finally {
      activeCasts.delete(spellId);
    }
  }

  async function castSelectedScroll(spellId, { scroll, trigger = null, commit, showDialog = globalScope.AppDialog.showContent, abilityText } = {}) {
    const spell = getRecord(spellId);
    const mode = globalScope.TabletopMode;
    if (!spell || !scroll || typeof commit !== "function") return false;
    const blocker = mode.getCastingBlocker?.();
    if (blocker?.blocked) {
      globalScope.AppDialog.notify(blocker.reason, { tone: "warning" });
      return false;
    }
    const currentId = mode.getConcentrationSpellId?.() || "";
    const numbers = `豁免 DC ${scroll.saveDc}・攻擊 +${scroll.attackBonus}`;
    const body = element("div", "tabletop-cast-form");
    const healingTarget = globalScope.TabletopResolution?.createHealingTargetControl?.(spell.resolution);
    const error = element("p", "tabletop-cast-form__error");
    error.setAttribute("role", "status");
    const spells = globalScope.TabletopSpells;
    const enhancements = globalScope.TabletopMetamagic;
    const concentrationWarning = spells.createConcentrationWarning();
    const metamagic = enhancements?.createControl(() => { error.textContent = ""; render(); }, { source: "scroll" });
    const render = () => {
      metamagic?.update(spells.getMetamagicContext({ spellId, customSpell: spell }, { methodId: "scroll", effectiveLevel: spell.level,
        concentration: spell.concentration, noMaterial: true }));
      const enhancement = metamagic?.read() || null;
      const effectiveLevel = spell.level + (enhancement?.levelBonus || 0);
      const summary = element("dl", "tabletop-cast-summary");
      const replaced = spell.concentration && currentId && currentId !== spell.spellId ? spells.getConcentrationName(currentId) : "";
      concentrationWarning.update(replaced);
      [["消耗", "1 張卷軸（施法後消失）"], ["豁免 DC／攻擊", numbers], ["施放環階", spell.level ? `${effectiveLevel} 環` : "戲法"],
        ...(enhancement?.cost ? [["術法點", `${enhancement.cost} 點`]] : []),
        ...(enhancement ? enhancement.notes.map(({ name, note }) => [name, note]) : []),
        ...(abilityText ? [[scroll.feature, abilityText]] : []),
        ...(replaced ? [] : [["專注", spell.concentration ? spells.concentrationText(spell.spellId, currentId) : "不需專注"]])].forEach(([term, detail]) => {
        const row = element("div", "tabletop-cast-summary__row");
        row.append(element("dt", "", term), element("dd", "", detail));
        summary.appendChild(row);
      });
      summary.append(...spells.getCastEffectRows({ spellId }, "scroll"));
      const preview = castDescription(spell, { spellId }, { effectiveLevel, scroll });
      body.replaceChildren(...[concentrationWarning.element, metamagic?.element, summary, preview, healingTarget?.element, error].filter(Boolean));
    };
    render();
    const confirmed = await showDialog({ title: `施放${spell.nameZh}`, content: body, cancelLabel: "取消", confirmLabel: "施法",
      dismissOnBackdrop: false, trigger, initialFocus: healingTarget ? "content" : "primary", allowNested: true,
      resolveConfirm() {
        if (healingTarget && !healingTarget.read()) {
          error.textContent = "請選擇這次治療誰。";
          return false;
        }
        if (JSON.stringify(getRecord(spellId)) !== JSON.stringify(spell)) {
          error.textContent = "法術已變更，請取消後重新開啟。";
          return false;
        }
        const spendError = enhancements?.getSpendError(metamagic.read());
        if (spendError) {
          error.textContent = spendError;
          return false;
        }
        return true;
      }
    });
    if (confirmed !== true) return false;
    const enhancement = metamagic?.read() || null;
    const latestBlocker = mode.getCastingBlocker?.();
    if (latestBlocker?.blocked) {
      globalScope.AppDialog.notify(latestBlocker.reason, { tone: "warning" });
      return false;
    }
    const effectiveLevel = spell.level + (enhancement?.levelBonus || 0);
    const ammoBlocker = globalScope.TabletopSpells.getCustomCastAmmoBlocker(spell, { effectiveLevel, scroll }, { spellId });
    if (ammoBlocker) {
      globalScope.AppDialog.notify(ammoBlocker, { tone: "warning" });
      return false;
    }
    const spendError = enhancements?.getSpendError(enhancement);
    if (spendError) {
      globalScope.AppDialog.notify(spendError + "卷軸沒有消耗。", { tone: "warning" });
      return false;
    }
    const stableTrigger = commit();
    if (!stableTrigger) return false;
    const cast = { method: "scroll", effectiveLevel: spell.level, resourceLabel: "用掉 1 張卷軸", scroll, healingTarget: healingTarget?.read() };
    const result = spells.applyCastEffects({ spellId }, enhancements?.applyToCast(cast, enhancement) || cast);
    const previousConcentration = spells.readConcentration();
    const visibilityNote = spells.onSpellCast({ spellId }, result);
    spells.beginConcentration({ spellId, spell }, result);
    const focus = stableTrigger instanceof HTMLElement ? stableTrigger : trigger;
    const evoker = await spells.describeEvokerCast({ spellId, spell }, result, focus);
    const success = `${spells.describeCast({ spell }, result)}${visibilityNote}${spells.endedConcentrationNote(previousConcentration)}${enhancements?.describe(enhancement) || ""}${evoker}`;
    if (!await spells.resolveCustomCast?.(spell, { spellId }, result, focus, success)) {
      globalScope.AppDialog.notify(`${success}骰式請在法術說明中點擊擲骰。`, { tone: "success" });
    }
    await enhancements?.resolveUserRolls(result, focus);
    return true;
  }

  // ── 刪除 ──

  // 確認視窗：列出目前角色用在哪裡；準備、法術書、額外法術一起移除，卷軸與能力自選留著（標「找不到的自創法術」）。
  function confirmDelete(spell, trigger) {
    const usage = getUsage(spell.spellId);
    const removed = usage.filter(item => ["prepared", "spellbook", "legacy"].includes(item.key));
    const kept = usage.filter(item => ["scroll", "source"].includes(item.key));
    const body = element("div");
    if (usage.length) {
      const group = element("div", "user-library-group");
      const list = element("ul", "user-library-list");
      usage.forEach(item => list.appendChild(element("li", "", item.detail)));
      group.append(element("p", "user-library-group__title", "這個角色用在："), list);
      body.appendChild(group);
      const parts = [];
      if (removed.length) parts.push(`${removed.map(item => item.label).join("、")}裡的會移除`);
      if (kept.length) parts.push(`${kept.map(item => item.key === "scroll" ? "卷軸" : item.label).join("、")}會保留，改顯示為「找不到的自創法術」，可以自行移除`);
      // 「無法再選用」接在同一句，不重複寫「刪除後」。
      body.appendChild(element("p", "user-library-lead", `刪除後，${parts.join("；")}，角色卡也無法再選用這個作品。`));
    } else body.appendChild(element("p", "user-library-lead", "刪除後，角色卡就無法再選用這個作品。"));
    body.append(
      element("p", "user-library-group__note", globalScope.UserContent?.DELETE_RESTORE_TEXT || "這個作品只會從這台裝置刪除。先前匯出的 JSON 檔不受影響，之後可以用「從檔案加入房規」加回來。"));
    return globalScope.AppDialog.showContent({ title: `刪除自創法術「${spell.nameZh}」？`, content: body, trigger, allowNested: true,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }] });
  }

  // 刪除：先改內容庫（失敗時角色不動），再清掉目前角色的準備、法術書與額外法術，立刻存角色。
  async function removeSpell(spell) {
    const result = await content().removeSpell(spell.spellId, { expected: spell });
    if (!result.ok) return result;
    const management = globalScope.SpellManagement;
    (management?.getPlayerEntries?.() || []).filter(entry => entry.spellId === spell.spellId)
      .forEach(entry => management.removePlayerSpell(entry));
    management?.setLegacySpellIds?.((management.getLegacySpellIds?.() || []).filter(id => id !== spell.spellId));
    globalScope.Spellbook?.removeSpell?.(spell.spellId);
    globalScope.saveAllFields?.();
    return result;
  }

  // ── 編輯視窗 ──

  function failureMessage(result) {
    switch (result?.reason) {
      case "builtin": return "已有同名的內建法術，請換一個名稱。";
      case "duplicate": return "資料庫裡已有同名的自創法術，請換一個名稱。";
      case "limit": return `無法儲存：自創法術已達上限（${content().ADD_LIMITS.spells} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
      case "bytes": case "stale": return content().writeFailureMessage(result);
      case "storage": return "無法寫入本機儲存，編輯內容已保留，請重試。";
      case "newer": case "invalid": return content().getStatus?.().readable === false ? `無法儲存：${content().getStatus().message}` : "無法儲存，請檢查欄位或重新開啟編輯。";
      case "not-found": return "這個法術已在其他分頁刪除。";
      default: return "無法儲存，請檢查欄位或重新開啟編輯。";
    }
  }

  /** 新增（spellId 省略）或編輯自創法術；只從「自訂內容」總覽開。回傳 "saved"、"deleted" 或 false。 */
  async function openEditor(spellId = null, trigger) {
    if (globalScope.SHARE_MODE || !content() || content().getStatus?.().readable === false) return false;
    const record = spellId ? getRecord(spellId) : null;
    if (spellId && !record) return false;
    const opts = options();
    const fields = {};
    const classInputs = new Map();
    let noClassList;
    const values = record ? content().decodeFormulaWork(record) : { nameZh: "", level: 0, school: "防護", castingTime: "action", castingTimeText: "", ritual: false,
      rangeType: "self", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "",
      duration: "instant", durationText: "", concentration: false, description: "", classes: [] };
    let error;
    let classFieldset;
    const workState = content().createWorkStateEditor(record?.workState);
    let resolutionEditor;
    let formulas;
    let deleteRequested = null;
    let dialogControls = null;
    // 開視窗時的這一筆（儲存時重讀內容庫比對：其他分頁改了或刪了時先問）。
    const base = record ? JSON.stringify(record) : "";
    const field = (parent, key, label, choices = null, limit = 120) => {
      // 敘述：標籤和輸入框分開，標籤旁放 (i) 名稱提示（提示不在 <label> 裡）。
      const described = key === "description";
      const wrap = element(described ? "div" : "label", described ? "tabletop-action-editor__field user-content-field" : "tabletop-action-editor__field");
      const input = document.createElement(choices ? "select" : key === "description" ? "textarea" : "input");
      input.id = `tabletop-custom-spell-${key}`;
      input.dataset.stateTransient = "true";
      input.setAttribute("aria-describedby", "tabletop-custom-spell-error");
      if (!described) wrap.htmlFor = input.id;
      if (choices) {
        Object.entries(choices).forEach(([value, text]) => {
          const option = element("option", "", text);
          option.value = value;
          input.appendChild(option);
        });
      } else {
        input.maxLength = limit;
        if (key === "description") input.rows = 6;
        else { input.type = "text"; input.autocomplete = "off"; }
      }
      input.value = String(values[key] ?? "");
      fields[key] = input;
      if (described) {
        const head = element("div", "user-content-field__head");
        const labelElement = element("label", "", label);
        labelElement.htmlFor = input.id;
        head.appendChild(labelElement);
        wrap.append(head, input);
        parent.appendChild(wrap);
        content().attachNameTips(wrap, input, { kind: "spell", label: "法術說明" });
        return wrap;
      }
      wrap.append(element("span", "", label), input);
      parent.appendChild(wrap);
      return wrap;
    };
    const check = (parent, key, label) => {
      const wrap = element("label", "tabletop-custom-spell-check");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = values[key] === true;
      input.id = `tabletop-custom-spell-${key}`;
      input.dataset.stateTransient = "true";
      fields[key] = input;
      wrap.append(input, document.createTextNode(label));
      parent.appendChild(wrap);
      return wrap;
    };
    const limits = content().SPELL_LIMITS;
    // 讀檔與編輯共用上限，計數器仍完整顯示任何已輸入的文字。
    const editLimit = content().SPELL_EDIT_DESCRIPTION || limits.description;
    const formatCount = number => number.toLocaleString("en-US");
    const outcome = await globalScope.AppDialog.showContent({
      title: record ? "編輯自創法術" : "新增自創法術",
      message: "每行法術說明顯示為一個項目。點說明旁的 i 插入數值或生物名稱。施法時可點名稱查看資料卡，也可點骰式擲骰，例如 1d8+{法術環階}。",
      variant: "action-editor", cancelLabel: "取消", confirmLabel: record ? "儲存變更" : "新增法術",
      initialFocus: "content", dismissOnBackdrop: false, trigger, allowNested: true,
      // Esc 先收起 (i) 名稱提示，不關視窗。
      onEscape: () => !content().closeNameTips(),
      renderContent(body, dialog) {
        dialogControls = dialog;
        const form = element("div", "tabletop-action-editor tabletop-custom-spell-editor");
        formulas = globalScope.UserFormulaEditor.create(form, { draft: values, kind: "spell" });
        formulas.box.classList.add("tabletop-custom-spell-wide");
        const name = field(form, "nameZh", "法術名稱", null, limits.name);
        name.classList.add("tabletop-custom-spell-wide");
        field(form, "nameEn", "英文名稱（選填）", null, limits.nameEn).classList.add("tabletop-custom-spell-wide");
        field(form, "level", "環階", Object.fromEntries(LEVELS.map((label, index) => [index, label])));
        field(form, "school", "學派", Object.fromEntries(opts.schools.map(label => [label, label])));
        const timing = element("div", "tabletop-custom-spell-group");
        field(timing, "castingTime", "施法時間", opts.castingTimes);
        const timingText = field(timing, "castingTimeText", "自訂施法時間", null, limits.castingTimeText);
        check(timing, "ritual", "儀式");
        const range = element("div", "tabletop-custom-spell-group");
        field(range, "rangeType", "射程", opts.ranges);
        const feet = field(range, "rangeFeet", "發散半徑（呎）");
        fields.rangeFeet.type = "number";
        fields.rangeFeet.min = "1";
        fields.rangeFeet.max = "9999";
        fields.rangeFeet.step = "1";
        const rangeText = field(range, "rangeText", "自訂射程", null, limits.rangeText);
        form.append(timing, range);
        const duration = element("div", "tabletop-custom-spell-group");
        field(duration, "duration", "持續時間", opts.durations);
        const durationText = field(duration, "durationText", "自訂持續時間", null, limits.durationText);
        check(duration, "concentration", "需要專注");
        const components = element("fieldset", "tabletop-custom-spell-components");
        components.appendChild(element("legend", "", "成分"));
        const componentOptions = element("div", "tabletop-custom-spell-component-options");
        check(componentOptions, "verbal", "V 言語");
        check(componentOptions, "somatic", "S 姿勢");
        check(componentOptions, "material", "M 材料");
        components.appendChild(componentOptions);
        const materials = field(components, "materials", "材料說明（選填）", null, limits.materials);
        form.append(duration, components);
        const description = field(form, "description", "法術說明", null, Math.max(editLimit, String(values.description || "").length));
        description.classList.add("tabletop-custom-spell-wide");
        const descriptionCounter = element("span", "user-content-counter");
        descriptionCounter.setAttribute("aria-hidden", "true");
        description.querySelector(".user-content-field__head")?.appendChild(descriptionCounter);
        const descriptionOver = element("p", "user-content-field-message tabletop-custom-spell-over");
        descriptionOver.id = "tabletop-custom-spell-description-over";
        descriptionOver.dataset.kind = "error";
        description.appendChild(descriptionOver);
        fields.description.setAttribute("aria-describedby", "tabletop-custom-spell-error tabletop-custom-spell-description-over");
        const syncDescriptionCount = () => {
          const length = fields.description.value.length;
          descriptionCounter.textContent = `${formatCount(length)}／${formatCount(editLimit)}`;
          descriptionCounter.classList.toggle("user-content-counter--invalid", length > editLimit);
          descriptionOver.textContent = length > editLimit ? `已超過 ${formatCount(length - editLimit)} 字，請刪減後再儲存。` : "";
          descriptionOver.hidden = length <= editLimit;
        };
        fields.description.addEventListener("input", syncDescriptionCount);
        syncDescriptionCount();
        const storedLength = String(values.description || "").length;
        if (storedLength > editLimit) {
          const over = element("div", "user-library-banner option-library-over tabletop-custom-spell-wide");
          over.setAttribute("role", "status");
          over.append(element("strong", "", "法術說明超過字數上限"),
            element("span", "", `法術說明有 ${formatCount(storedLength)} 字，目前上限為 ${formatCount(editLimit)} 字。法術可以照常使用；若要儲存修改，請先刪減 ${formatCount(storedLength - editLimit)} 字。`));
          form.prepend(over);
        }
        // 職業清單：法術本身的屬性（哪些職業的法表有它），不是角色的選擇；新增時不預先勾（角色卡選擇不代填）。
        classFieldset = element("fieldset", "tabletop-custom-spell-classes tabletop-custom-spell-wide");
        classFieldset.setAttribute("aria-describedby", "tabletop-custom-spell-error");
        classFieldset.appendChild(element("legend", "", "職業法術清單"));
        const classMode = (id, text, checked) => {
          const label = element("label", "tabletop-custom-spell-check");
          const radio = document.createElement("input");
          radio.type = "radio";
          radio.name = "tabletop-custom-spell-class-mode";
          radio.id = id;
          radio.dataset.stateTransient = "true";
          radio.checked = checked;
          label.append(radio, document.createTextNode(text));
          classFieldset.appendChild(label);
          return radio;
        };
        const unlisted = Boolean(record && !record.classes.length);
        classMode("tabletop-custom-spell-on-list", "加入指定職業的法術清單", !unlisted);
        noClassList = classMode("tabletop-custom-spell-no-class", "不加入任何職業的法術清單", unlisted);
        const hint = element("p", "tabletop-custom-spell-classes__hint", "仍可查詢這個法術，也能透過能力或物品取得。");
        const grid = element("div", "tabletop-custom-spell-classes__grid");
        const classOptions = content().getSpellClassOptions();
        const availableClassIds = new Set(classOptions.map(option => option.id));
        // 作品被刪除時保留法術上的職業選擇；作者仍能明確取消勾選。
        const missingClasses = values.classes.filter(id => !availableClassIds.has(id)).map(id => ({ id, name: "找不到的自創職業" }));
        [...classOptions, ...missingClasses].forEach(({ id: classId, name: label }) => {
          const wrap = element("label", "tabletop-custom-spell-check");
          const input = document.createElement("input");
          input.type = "checkbox";
          input.id = `tabletop-custom-spell-class-${classId}`;
          input.dataset.stateTransient = "true";
          input.checked = values.classes.includes(classId);
          classInputs.set(classId, input);
          wrap.append(input, document.createTextNode(label));
          grid.appendChild(wrap);
        });
        const tools = element("div", "tabletop-custom-spell-classes__tools");
        const syncClassList = () => {
          grid.hidden = tools.hidden = noClassList.checked;
          hint.hidden = !noClassList.checked;
        };
        classFieldset.addEventListener("change", syncClassList);
        const setAll = checked => {
          classInputs.forEach((input, classId) => {
            if (!checked || availableClassIds.has(classId)) input.checked = checked;
          });
          classFieldset.removeAttribute("aria-invalid");
          error.textContent = "";
        };
        [["全選", true], ["清除勾選", false]].forEach(([label, checked]) => {
          const button = element("button", "tabletop-compact-button", label);
          button.type = "button";
          button.addEventListener("click", () => setAll(checked));
          tools.appendChild(button);
        });
        syncClassList();
        classFieldset.append(grid, tools, hint);
        form.appendChild(classFieldset);
        resolutionEditor = globalScope.TabletopResolutionEditor.create(values.resolution, { spellLevel: Number(fields.level.value) });
        fields.level.addEventListener("change", () => resolutionEditor.setSpellLevel(Number(fields.level.value)));
        resolutionEditor.element.classList.add("tabletop-custom-spell-wide");
        workState.box.classList.add("tabletop-custom-spell-wide");
        form.append(formulas.box, workState.box, resolutionEditor.element);
        if (record) {
          const remove = element("button", "user-content-delete tabletop-custom-spell-wide", "刪除這個法術");
          remove.type = "button";
          remove.addEventListener("click", async () => {
            const latest = getRecord(record.spellId);
            if (latest && await confirmDelete(latest, remove) === true) {
              deleteRequested = latest;
              dialogControls?.close("delete");
            }
          });
          form.appendChild(remove);
        }
        error = element("p", "tabletop-action-editor__error tabletop-custom-spell-wide");
        error.id = "tabletop-custom-spell-error";
        error.setAttribute("aria-live", "polite");
        form.appendChild(error);
        const update = () => {
          [[timingText, fields.castingTime.value === "custom"], [feet, fields.rangeType.value === "emanation"],
            [rangeText, fields.rangeType.value === "custom"], [durationText, fields.duration.value === "custom"],
            [materials, fields.material.checked]].forEach(([wrap, visible]) => {
            wrap.hidden = !visible;
            wrap.querySelector("input, select, textarea").disabled = !visible;
          });
        };
        form.addEventListener("input", event => { event.target.removeAttribute("aria-invalid"); error.textContent = ""; });
        form.addEventListener("change", event => {
          if (event.target.closest?.(".tabletop-custom-spell-classes")) { classFieldset.removeAttribute("aria-invalid"); error.textContent = ""; }
          update();
        });
        update();
        body.appendChild(form);
      },
      async resolveConfirm() {
        if (!formulas.validate()) return false;
        const next = {};
        for (const [key, input] of Object.entries(fields)) {
          input.removeAttribute("aria-invalid");
          next[key] = input.type === "checkbox" ? input.checked : input.value.trim();
        }
        classFieldset.removeAttribute("aria-invalid");
        const fail = (key, message) => {
          error.textContent = message;
          fields[key].setAttribute("aria-invalid", "true");
          fields[key].focus();
          return false;
        };
        for (const [key, label] of [["nameZh", "法術名稱"], ["description", "法術說明"],
          ...(next.castingTime === "custom" ? [["castingTimeText", "自訂施法時間"]] : []),
          ...(next.rangeType === "custom" ? [["rangeText", "自訂射程"]] : []),
          ...(next.duration === "custom" ? [["durationText", "自訂持續時間"]] : [])]) {
          if (!next[key]) return fail(key, `請輸入${label}。`);
        }
        if (/[\u0000-\u001f\u007f]/u.test(next.nameZh)) return fail("nameZh", "法術名稱不能包含換行、Tab 這類控制字元。");
        if (next.description.length > editLimit) return fail("description", `法術說明已超過 ${formatCount(next.description.length - editLimit)} 字，請刪減後再儲存。`);
        next.level = Number(next.level);
        next.rangeFeet = Number(next.rangeFeet);
        if (!Number.isInteger(next.rangeFeet) || next.rangeFeet < 1 || next.rangeFeet > 9999) {
          if (next.rangeType === "emanation") return fail("rangeFeet", "發散半徑請輸入 1～9999 的整數。");
          next.rangeFeet = record?.rangeFeet || 10;
        }
        // 沒顯示的欄位照留原值（例如射程不是自訂時的自訂射程文字）。
        if (next.castingTime !== "custom") next.castingTimeText = record?.castingTimeText || "";
        if (next.rangeType !== "custom") next.rangeText = record?.rangeText || "";
        if (next.duration !== "custom") next.durationText = record?.durationText || "";
        if (!next.material) next.materials = record?.materials || "";
        next.classes = noClassList.checked ? [] : [...classInputs].filter(([, input]) => input.checked).map(([classId]) => classId);
        if (!noClassList.checked && !next.classes.length) {
          classFieldset.setAttribute("aria-invalid", "true");
          error.textContent = "請至少選一個職業，或改選「不加入任何職業的法術清單」。";
          classInputs.values().next().value?.focus();
          return false;
        }
        if (content().isBuiltInSpellName(next.nameZh)) return fail("nameZh", "已有同名的內建法術，請換一個名稱。");
        if (content().getSpells().some(spell => spell.spellId !== record?.spellId && spell.nameZh === next.nameZh)) {
          return fail("nameZh", "資料庫裡已有同名的自創法術，請換一個名稱。");
        }
        try {
          next.resolution = resolutionEditor.read();
        } catch (failure) {
          resolutionEditor.element.open = true;
          error.textContent = failure.message;
          resolutionEditor.element.querySelector("input, select")?.focus();
          return false;
        }
        // 多分頁：儲存時重讀那一格；這一筆被其他分頁存過或刪了時，問要放棄這裡的修改，還是覆蓋（刪了的話存回去）。
        let restore = false;
        let expected;
        if (record) {
          await content().refreshWorkspace?.();
          content().load?.();
          const latest = expected = getRecord(record.spellId) || null;
          const conflict = !latest ? "deleted" : JSON.stringify(latest) !== base ? "changed" : "";
          if (conflict) {
            const deleted = conflict === "deleted";
            const decision = await globalScope.AppDialog.requestDecision({
              title: deleted ? "這個法術已在其他分頁刪除，要怎麼處理？" : "這個法術已在其他分頁修改過，要怎麼處理？",
              message: deleted ? "另一個分頁剛刪了這個自創法術。要放棄這裡的修改，還是用這裡的內容重新儲存？"
                : "另一個分頁剛儲存過這個自創法術。要放棄這裡的修改，還是用這裡的內容覆蓋？",
              allowNested: true,
              actions: [{ label: "放棄這次修改", value: "discard" }, deleted ? { label: "重新儲存", intent: "primary", value: "keep" } : { label: "覆蓋其他分頁的修改", intent: "danger", value: "keep" }]
            });
            if (decision === "discard") return "discarded";
            if (decision !== "keep") return false;
            restore = deleted;
          }
        }
        if (!workState.apply(next)) return false;
        // 清除時也明確傳入空值，避免 saveSpell 沿用舊檔中的效果。
        const saved = await content().saveSpell({ workState: undefined, ...formulas.save(next) }, record?.spellId || "", { restore, expected });
        if (!saved.ok) {
          if (saved.reason === "builtin" || saved.reason === "duplicate") return fail("nameZh", failureMessage(saved));
          error.textContent = failureMessage(saved);
          return false;
        }
        globalScope.AppDialog.notify(record ? `已更新「${saved.spell.nameZh}」。`
          : `已新增「${saved.spell.nameZh}」。` + (saved.spell.classes.length
            ? "符合條件的角色可以在「準備法術」或法術書中選擇。" : "可透過能力或物品取得，也能在法術資料中查詢。"), { tone: "success" });
        return saved.spell;
      }
    });
    content().closeNameTips();
    if (outcome === "delete" && deleteRequested && record) {
      const latest = deleteRequested;
      const removed = await removeSpell(latest);
      if (removed.ok) {
        globalScope.AppDialog.notify(`已刪除自創法術「${latest.nameZh}」。`, { tone: "success" });
        return "deleted";
      }
      if (removed.reason !== "cancel") globalScope.AppDialog.notify(failureMessage(removed), { tone: "warning" });
      return false;
    }
    return outcome && typeof outcome === "object" ? "saved" : false;
  }

  globalScope.TabletopCustomSpells = Object.freeze({ getRecord, getTimingLabels, getUsage, getUsageLabels, createDetailBody, castDescription, formulaValues, showDetail, cast, castFromScroll, openEditor });
})(window);
