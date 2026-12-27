// 組合施法方式與費用。確認時重新核對原選擇，資源仍由同一張角色卡扣用。
const createTabletopCasting = (globalScope, {
  getCanonicalPactSlotGroup, dispatchCanonicalCastUpdate, spendCastControl, getCastSlotGroups,
  getCastingBlocker, getBuiltInResourceSpent, setBuiltInResourceSpent, getCustomResources, getRestContext,
  setCustomResourceCurrent, getClassEntries, getClassEntry, getStateDefinitions, getStateStartDetails, getActiveStateChoices,
  startState, isStateActive, isCharacterIncapacitated, commitGrantedSpellState, getDivineInterventionLockout
}) => {
  function freezeCastOption(value) {
    return Object.freeze({ ...value });
  }

  function buildSpellCastOptions(spec = {}) {
    const resourceCast = ["resource", "resource-or-slot"].includes(spec.castMode);
    const baseLevel = (resourceCast || spec.castMode === "feature") && spec.baseLevel === 0 ? 0 : Math.max(1, Number.parseInt(spec.baseLevel, 10) || 1);
    const castMode = String(spec.castMode || "slot");
    const fixedCastLevel = Math.max(baseLevel, Number.parseInt(spec.fixedCastLevel, 10) || baseLevel);
    const freeControls = Array.isArray(spec.freeControls) ? spec.freeControls : [];
    const slotGroups = Array.isArray(spec.slotGroups) ? spec.slotGroups : [];
    const methods = [];
    // at-will-or-slot（例如法師爐火純青）：以原環階隨意施放，升環時另可消耗更高環的法術位。
    const higherSlotsOnly = castMode === "at-will-or-slot";
    const atWillOrSlot = higherSlotsOnly || castMode === "at-will-with-slots";
    const atWill = castMode === "at-will";
    const ritualOnly = castMode === "ritual-only";
    const featureOnly = castMode === "feature";
    const allowsSlots = !atWill && !ritualOnly && !featureOnly && !["resource", "free-only"].includes(castMode) && baseLevel > 0;
    const freeControl = freeControls.find(control => (
      control?.id && !control.checked && !control.disabled
    ));
    const freeLeft = freeControls.filter(control => control?.id && control.id !== "druid-natural-recovery-used"
      && !control.checked && !control.disabled).length;

    const pool = resourceCast || spec.grantPool?.pointCasting ? spec.grantPool : null;
    let grantShortage;
    if (pool && pool.remaining >= pool.cost) {
      const { key, label, cost, remaining, pointCasting } = pool;
      methods.push(freezeCastOption({ id: pointCasting ? "spell-points" : "grant-resource", label: pointCasting || label, effectiveLevel: baseLevel,
        resourceId: `grant:${key}:${cost}`, resourceLabel: `${label} × ${cost}（剩餘 ${remaining}）`,
        costText: `${cost} ${pool.unit || "次"}${label}（${remaining} → ${remaining - cost}）` }));
    } else if (pool) {
      const { label, cost, remaining, unit = "次" } = pool;
      grantShortage = Object.freeze({ label, cost, remaining, unit });
    }
    if (!resourceCast && !atWill && !ritualOnly && !featureOnly && freeControl) methods.push(freezeCastOption({
      id: "free",
      label: "免費施法",
      effectiveLevel: fixedCastLevel,
      resourceId: String(freeControl.id),
      resourceLabel: String(freeControl.label || "免費施法次數"),
      // 自然恢復由所有結社法術共用，不算進這個法術自己的免費次數。
      costText: freeControl.id === "druid-natural-recovery-used" ? "1 次自然恢復免費施法（1 → 0），不消耗法術位。所有結社法術共用這 1 次，長休後恢復"
        : `1 次免費施法（${freeLeft} → ${freeLeft - 1}），不消耗法術位`
    }));

    // 能力的不耗法術位施法（freeCast，例如神聖干預）：扣該能力的跑團資源（resourceId 為「builtin:資源 key」），以法術原本的環階施放。
    if (!resourceCast && !atWill && !ritualOnly) (Array.isArray(spec.featureMethods) ? spec.featureMethods : []).forEach(feature => {
      if (!feature?.resource || !(feature.remaining > 0)) return;
      methods.push(freezeCastOption({
        id: `feature-${feature.resource}`,
        label: String(feature.label || "能力"),
        ...(feature.classId ? { classId: feature.classId } : {}),
        effectiveLevel: baseLevel,
        resourceId: `builtin:${feature.resource}`,
        costText: `1 次${feature.label}（${feature.remaining} → ${feature.remaining - 1}），不消耗法術位`
          + (feature.quickRitual ? "，一般施法時間" : "") + (feature.featureId === "cleric-divine-intervention" ? "。以魔法動作施放，免材料成分" : ""),
        resourceLabel: `1 次${feature.label}（剩餘 ${feature.remaining}）${feature.quickRitual ? "，一般施法時間，" : "；"}不消耗法術位`
          + (feature.featureId === "cleric-divine-intervention" ? "，以魔法動作施放，免材料成分" : "")
      }));
    });

    if (atWill || atWillOrSlot) methods.push(freezeCastOption({
      id: "at-will",
      label: "隨意施法",
      effectiveLevel: fixedCastLevel,
      resourceId: "",
      resourceLabel: "不消耗法術位"
    }));

    if (!resourceCast && !atWill && !featureOnly && castMode !== "free-only" && spec.ritual && spec.ritualAllowed) methods.push(freezeCastOption({
      id: "ritual",
      label: "儀式施法",
      effectiveLevel: baseLevel,
      resourceId: "",
      resourceLabel: String(spec.ritualExtraTime || "不消耗法術位")
    }));

    const slots = !allowsSlots ? [] : slotGroups.flatMap(group => {
      const level = Number.parseInt(group?.level, 10);
      if (!Number.isSafeInteger(level) || level < baseLevel || (higherSlotsOnly && level <= fixedCastLevel)) return [];
      const available = (Array.isArray(group.controls) ? group.controls : [])
        .filter(control => control?.id && !control.checked && !control.disabled);
      if (!available.length) return [];
      return [freezeCastOption({
        level,
        resourceId: String(available[0].id),
        available: available.length,
        hasUpcastEffect: level === baseLevel || Boolean(spec.hasUpcastEffect),
        noExtraEffect: level > baseLevel && !spec.hasUpcastEffect
      })];
    }).sort((left, right) => left.level - right.level);

    if (slots.length) methods.push(freezeCastOption({
      id: "slot",
      label: "法術位",
      effectiveLevel: slots[0].level,
      resourceId: slots[0].resourceId,
      resourceLabel: `${slots[0].level} 環法術位`
    }));

    // 兼職（C6）：契約魔法卡（契約法術位和其他職業的法術位都有時）另一種施法方式，一律以契約環階施放。
    const pactGroup = spec.pactGroup;
    const pactLevel = Number.parseInt(pactGroup?.level, 10);
    const pactAvailable = (Array.isArray(pactGroup?.controls) ? pactGroup.controls : []).filter(control => control?.id && !control.checked && !control.disabled);
    const pactMethod = allowsSlots && Number.isSafeInteger(pactLevel) && pactLevel >= baseLevel
      && !(higherSlotsOnly && pactLevel <= fixedCastLevel) && pactAvailable.length ? freezeCastOption({
        id: "pact-slot",
        label: "契約法術位",
        effectiveLevel: pactLevel,
        resourceId: String(pactAvailable[0].id),
        resourceLabel: `契約法術位（剩餘 ${pactAvailable.length}）`,
        costText: `1 個 ${pactLevel} 環契約法術位（${pactAvailable.length} → ${pactAvailable.length - 1}）`,
        available: pactAvailable.length,
        hasUpcastEffect: pactLevel === baseLevel || Boolean(spec.hasUpcastEffect)
      }) : null;
    if (pactMethod) methods.push(pactMethod);

    // 兩種法術位都能用時預設環階低的那種，同環時預設契約（短休就回來；C6 的 B2）。
    const slotDefault = pactMethod && (!slots.length || pactLevel <= slots[0].level) ? pactMethod : methods.find(method => method.id === "slot");
    const defaultMethod = methods.find(method => method.id === "grant-resource")
      || methods.find(method => method.id === "free")
      || methods.find(method => method.id === "at-will")
      || slotDefault
      || methods.find(method => method.id === "ritual")
      || methods.find(method => method.id === "spell-points")
      || methods.find(method => method.id.startsWith("feature-"))
      || null;
    return Object.freeze({
      baseLevel,
      ...(!methods.length && grantShortage ? { grantShortage } : {}),
      methods: Object.freeze(methods),
      slots: Object.freeze(slots),
      defaultMethod: defaultMethod?.id || "",
      defaultSlotLevel: slots[0]?.level || 0
    });
  }

  function getFiendishVigorCastLevel({ spellId, className, characterLevel, subclassId = "", selected } = {}) {
    if (spellId !== "false-life" || className !== "warlock" || characterLevel < 2 || !selected) return 0;
    const slots = globalScope.getSpellSlotCounts?.({ classId: "warlock", level: characterLevel, subclassId }) || [];
    return slots.reduce((level, count, index) => count > 0 ? index + 1 : level, 0);
  }

  function getCurrentFiendishVigorCastLevel(entry) {
    // 契術師的職業等級（等級未填時 0 級）。
    const warlock = typeof document !== "undefined" ? getClassEntry("warlock", { blank: 0 }) : null;
    return getFiendishVigorCastLevel({
      spellId: entry.spellId,
      className: warlock?.classId || "",
      characterLevel: warlock?.level ?? 0,
      subclassId: warlock?.subclassId || "",
      selected: globalScope.hasWarlockInvocation?.("warlock-fiendish-vigor")
    });
  }

  // 目前角色可用的能力施法方式（character-rules.js 的 getClassFreeCastFeatures）：法術環階、法表、施法時間都符合，且資源還有剩。
  function getBuiltInResourceRemaining(key) {
    const spec = getRestContext().specs.find(item => item.key === key && item.target?.type === "builtIn");
    return spec ? Math.max(0, spec.maximum - getBuiltInResourceSpent(key)) : 0;
  }

  function getFreeCastFeatures() {
    if (typeof document === "undefined" || isCharacterIncapacitated()) return [];
    return getClassEntries({ blank: 0 }).flatMap(entry =>
      (globalScope.getClassFreeCastFeatures?.(entry.classId, entry.level, entry.subclassId) || [])
        .map(feature => ({ ...feature, classId: entry.classId, remaining: getBuiltInResourceRemaining(feature.resource) })))
      .filter(feature => feature.remaining > 0 && !(feature.featureId === "cleric-divine-intervention" && getDivineInterventionLockout()));
  }

  function matchesFreeCast(feature, spell) {
    if (!spell || spell.level > feature.maxLevel) return false;
    const lists = globalScope.SpellCatalog?.getClassIds?.(spell.spellId) || [];
    const times = (globalScope.SpellCatalog?.getCastingTimes?.(spell.spellId) || []).map(time => typeof time === "string" ? time : time?.unit || "");
    return feature.lists.some(list => lists.includes(list))
      && (!feature.excludeCastingTimes.length || times.some(time => !feature.excludeCastingTimes.includes(time)));
  }

  // 暫時的施法來源，不放入準備或手動清單。選單、法術卡及確認扣用共用法表和施法時間檢查。
  function getFreeCastSpellEntries(featureId) {
    const feature = getFreeCastFeatures().find(item => item.featureId === featureId);
    if (!feature || getCastingBlocker().blocked) return [];
    const actor = globalScope.WorkspaceCharacters?.getActive?.()?.id;
    const castAbility = globalScope.getCharacterSpellcastingAbility?.(feature.classId) || "";
    return globalScope.SpellCatalog.getAllSpells().filter(spell => matchesFreeCast(feature, spell))
      .map(spell => ({
        spellId: spell.spellId, spell, spellClass: feature.classId, spellSource: "class",
        sourceKey: featureId, sourceLabel: feature.label, castWithFeature: featureId, actor, castAbility,
        ...(spell.source === "user" ? { customSpell: globalScope.TabletopCustomSpells.getRecord(spell.spellId) } : {})
      }));
  }

  function currentResourceSpellGrant(entry) {
    if (entry.spellSource === "class" || entry.spellSource === "subclass") {
      return globalScope.getClassResourceSpellGrant?.(entry);
    }
    const sources = entry.sourceKey?.startsWith("invocation-user-co-") ? globalScope.UserContent?.getActiveClassOptionSpells?.()
      : globalScope.UserContent?.getActiveGrantedSpells?.();
    return sources?.find(row => row.use === "resource" && row.key === entry.sourceKey && row.spellId === entry.spellId);
  }

  // 以原環階支付術法點是額外的施法方式。核對目前的授予來源，不能沿用另一本法表或改選子職前的同名法術。
  function getPointSpellPool(entry) {
    if (entry.spellClass !== "sorcerer" || entry.spellSource !== "subclass" || !entry.sourceKey) return null;
    const level = globalScope.getCharacterClassLevel?.(entry.spellClass, null, { blank: 0 });
    if (!level || isCharacterIncapacitated()) return null;
    const source = globalScope.getSubclassSpellGrantSpecsFor(entry.spellClass, level)
      .find(spec => spec.pointCasting && spec.key === entry.sourceKey && spec.spellId === entry.spellId);
    const pool = source && grantedSpellPool(globalScope.TabletopMetamagic?.pointsKey, source.ring);
    return pool && { ...pool, pointCasting: source.pointCasting };
  }

  function grantedSpellPool(key, cost) {
    if (!key || !Number.isInteger(cost) || cost < 1) return null;
    if (key.startsWith("personal:")) {
      const resource = getCustomResources().find(item => item.id === key.slice("personal:".length));
      return resource ? { key, cost, label: resource.label, remaining: resource.current,
        spend: () => setCustomResourceCurrent(resource.id, resource.current - cost) } : null;
    }
    const spec = getRestContext().specs.find(resource => resource.key === key);
    if (spec?.target?.type === "builtIn") {
      const spent = getBuiltInResourceSpent(key);
      return { key, cost, label: spec.label, unit: spec.kind === "points" ? "點" : "次", remaining: Math.max(0, spec.maximum - spent),
        spend: options => setBuiltInResourceSpent(key, spent + cost, spec.maximum, options) };
    }
    if (spec?.kind !== "canonical") return null;
    const controls = (spec.target.ids || []).map(id => document.getElementById(id)).filter(input => input && !input.disabled && !input.checked);
    return { key, cost, label: spec.label, remaining: controls.length, spend() {
      controls.slice(0, cost).forEach(input => { input.checked = true; });
      dispatchCanonicalCastUpdate(controls[0]);
      return true;
    } };
  }

  // 特性同時給予通常的準備法術。只有同一職業、同一筆授予來源能使用狀態的施法方式。
  function getStateSpellEntry(state) {
    const classId = state.owner.classId;
    const level = getClassEntry(classId, { blank: 0 })?.level;
    if (!level) return null;
    const grants = state.owner.kind === "subclass" ? globalScope.getSubclassSpellGrantSpecsFor(classId, level)
      : globalScope.getClassFeatureSpellSpecs(classId, level);
    const spellId = state.castSpell.id;
    const grant = grants.find(item => item.spellId === spellId && item.castStateId === state.id);
    const spell = grant && globalScope.SpellCatalog.getSpell(spellId);
    return spell && { spellId, spell, spellClass: classId, spellSource: grant.source,
      sourceKey: grant.key, sourceLabel: grant.sourceLabel, castAbility: grant.castAbility, castWithState: state.id };
  }

  function getStateSpellMethod(entry) {
    if (!["class", "subclass"].includes(entry.spellSource) || !entry.sourceKey || !entry.spellClass) return null;
    const state = getStateDefinitions().find(item => item.castSpell?.id === entry.spellId
      && item.owner.classId === entry.spellClass && item.owner.kind === entry.spellSource);
    if (!state || (entry.castWithState && entry.castWithState !== state.id) || isCharacterIncapacitated()) return null;
    const grant = getStateSpellEntry(state);
    if (grant?.sourceKey !== entry.sourceKey) return null;
    const active = isStateActive(state.id);
    const start = active ? null : getStateStartDetails(state.id);
    if (!active && !start?.ok) return null;
    const { label, points, cost, remaining } = start?.resource || {};
    return freezeCastOption({
      id: active ? "state-cast" : "state-start", label: (active ? state.label : start.startLabel) + "（附贈動作）",
      effectiveLevel: grant.spell.level, stateId: state.id, note: state.castSpell.note,
      concentration: state.concentration && (active ? "繼續專注於" + state.label : state.duration || "施放後開始專注"),
      replacesConcentration: Boolean(start?.spellName),
      resourceId: "state:" + state.id,
      ...(active ? { resourceLabel: state.label + "生效中，不消耗法術位" }
        : { costText: `${cost} ${points ? "點" : "次"}${label}（${remaining} → ${remaining - cost}），不消耗法術位` }),
      startToken: start?.token
    });
  }

  // 狀態選項只在生效期間提供免格施法，不寫入角色的準備清單，也不替換同名的其他來源。
  function getStateChoiceSpellEntries(states) {
    return getActiveStateChoices(states).flatMap(({ state, source, choice, enabled }) => {
      const spellId = choice.castSpell;
      const spell = enabled && spellId && globalScope.SpellCatalog?.getSpell(spellId);
      if (!spell) return [];
      const label = getStateDefinitions().find(item => item.id === state)?.label || source.label;
      return [{ spellId, spell, spellClass: source.classId, spellSource: source.kind, castWithChoice: state,
        actor: globalScope.WorkspaceCharacters?.getActive?.()?.id, sourceKey: choice.castSpellKey,
        source: label, sourceLabel: `來源：${label}，無須法術位`, castMode: "at-will", spellUse: "at-will", freeUseControls: [] }];
    });
  }

  function getSpellCastOptions(entry = {}) {
    if (entry.temporarySource && !entry.temporarySource()) return buildSpellCastOptions({ baseLevel: 1 });
    if (entry.spellSource === "wizard-spellbook") {
      const current = globalScope.Spellbook?.getRitualEntries().find(item => item.sourceKey === entry.sourceKey);
      if (!current) return buildSpellCastOptions({ baseLevel: 1 });
      entry = current;
    }
    if (getCastingBlocker(entry).blocked || (!globalScope.SpellManagement?.isManual()
      && entry.sourceKey === "class-druid-wild-companion-find-familiar")) return buildSpellCastOptions({ baseLevel: 1 });
    if (entry.castWithChoice) {
      const current = getStateChoiceSpellEntries([entry.castWithChoice]).find(item =>
        item.sourceKey === entry.sourceKey && item.actor === entry.actor && item.spell === entry.spell && item.spellId === entry.spellId);
      return current ? buildSpellCastOptions({ baseLevel: current.spell.level, castMode: "at-will" })
        : buildSpellCastOptions({ baseLevel: 1 });
    }
    if (entry.castWithFeature) {
      const spell = globalScope.SpellCatalog.getSpell(entry.spellId);
      const current = entry.actor === globalScope.WorkspaceCharacters?.getActive?.()?.id && spell && spell === entry.spell;
      const featureMethods = current ? getFreeCastFeatures().filter(feature => feature.featureId === entry.castWithFeature
        && feature.classId === entry.spellClass && matchesFreeCast(feature, spell)) : [];
      return buildSpellCastOptions({ castMode: "feature", baseLevel: spell?.level, featureMethods });
    }
    if (entry.resourceKey || ["resource", "resource-or-slot"].includes(entry.castMode)) {
      const grant = currentResourceSpellGrant(entry);
      if (!grant) return buildSpellCastOptions({ baseLevel: 1 });
      const spell = globalScope.SpellCatalog?.getSpell?.(entry.spellId);
      if (!spell) return buildSpellCastOptions({ baseLevel: 1 });
      const grantPool = grantedSpellPool(grant.resourceKey, grant.resourceCost);
      return buildSpellCastOptions({ baseLevel: spell.level, castMode: spell.level && grant.allowSlots ? "resource-or-slot" : "resource",
        grantPool, slotGroups: getCastSlotGroups(), pactGroup: getCanonicalPactSlotGroup(),
        hasUpcastEffect: Boolean(entry.customSpell || globalScope.SpellCatalog?.getCastMetadata?.(entry.spellId)?.hasUpcastEffect) });
    }
    const manualSpell = globalScope.SpellManagement?.isManual() && entry.spellSource !== "wizard-spellbook";
    // 重新查到空清單表示不再有免費次數，不能沿用先前開卡時的控制項。
    const latestFreeControls = manualSpell ? [] : globalScope.getSpellFreeUseControls?.(entry)
      ?? (Array.isArray(entry.freeUseControls) ? entry.freeUseControls : []);
    const resources = {
      castMode: manualSpell && !["at-will", "at-will-with-slots", "ritual-only", "free-only"].includes(entry.castMode) ? "slot" : entry.castMode,
      fixedCastLevel: entry.fixedCastLevel,
      freeControls: latestFreeControls.map(control => ({
        id: control.canonical?.id || "",
        checked: Boolean(control.canonical?.checked),
        disabled: Boolean(control.canonical?.disabled),
        label: control.label || control.title || "免費施法次數"
      })),
      slotGroups: getCastSlotGroups(),
      pactGroup: getCanonicalPactSlotGroup()
    };
    const custom = entry.customSpell;
    // 只供已準備的儀式法術。沿用能力施法的資源複查與扣用，法術書與物品不消耗專長。
    function featureMethods(spell, ritual) {
      const methods = manualSpell ? [] : getFreeCastFeatures().filter(feature => matchesFreeCast(feature, spell));
      if (!ritual || entry.itemSpell || entry.spellSource === "wizard-spellbook" || entry.castMode === "ritual-only") return methods;
      for (const feat of globalScope.getFeatUsageEntries?.() || []) {
        if (!feat.usable) continue;
        const rule = globalScope.getFeatRules(feat.value);
        if (!rule?.quickRitual || !rule.resource) continue;
        const { key, label } = rule.resource;
        methods.push({ resource: key, label, remaining: getBuiltInResourceRemaining(key), quickRitual: true });
      }
      return methods;
    }
    if (custom && typeof custom === "object") return buildSpellCastOptions({
      ...resources,
      featureMethods: featureMethods(custom, custom.ritual === true),
      baseLevel: custom.level,
      ritual: custom.ritual === true,
      ritualAllowed: manualSpell || entry.ritualAllowed === true,
      ritualExtraTime: "額外 10 分鐘",
      hasUpcastEffect: true
    });
    const spell = entry.spell || globalScope.SpellCatalog?.getSpell?.(entry.spellId);
    const metadata = globalScope.SpellCatalog?.getCastMetadata?.(spell?.spellId);
    if (!spell || spell.level < 1 || !metadata) return buildSpellCastOptions({ baseLevel: 1 });
    const fiendishVigorLevel = getCurrentFiendishVigorCastLevel(entry);
    const grantPool = getPointSpellPool(entry);
    const options = buildSpellCastOptions({
      ...resources,
      grantPool,
      featureMethods: featureMethods(spell, metadata.ritual),
      baseLevel: spell.level,
      castMode: fiendishVigorLevel ? "at-will" : resources.castMode,
      fixedCastLevel: fiendishVigorLevel || resources.fixedCastLevel,
      ritual: metadata.ritual,
      ritualAllowed: manualSpell ? true : entry.ritualAllowed,
      ritualExtraTime: metadata.ritualExtraTime,
      hasUpcastEffect: metadata.hasUpcastEffect
    });
    const state = getStateSpellMethod(entry);
    // 從能力按鈕進入時不得在失效後改扣法術位。法術卡則保留一般施放及升環。
    if (entry.castWithState) return Object.freeze({ ...options, methods: Object.freeze(state ? [state] : []),
      slots: Object.freeze([]), defaultSlotLevel: 0, defaultMethod: state?.id || "" });
    if (!state) return options;
    return Object.freeze({ ...options, methods: Object.freeze([state, ...options.methods]),
      defaultMethod: state.id === "state-cast" || !options.defaultMethod ? state.id : options.defaultMethod });
  }

  function formatFreeSpellCastCost(entry, { spent = false } = {}) {
    const label = entry?.sourceLabel?.replace(/^來源：/u, "");
    // 只寫「職業」對玩家沒有幫助，有具體名稱才列出來。
    const source = label === "職業" ? "" : label;
    return `${spent ? "已使用" : "使用"} 1 次免費施法${source ? `，來源為${source}` : ""}`;
  }

  function validateSpellCastSelection(options = {}, selection = {}) {
    const methodId = String(selection.method || "");
    const methods = Array.isArray(options.methods) ? options.methods : [];
    const slots = Array.isArray(options.slots) ? options.slots : [];
    const method = methods.find(candidate => candidate.id === methodId);
    if (!method) return Object.freeze({ ok: false, reason: "method-unavailable" });

    let effectiveLevel = method.effectiveLevel;
    let resourceId = method.resourceId || "";
    // 施法結果列出的消耗，寫法和施法視窗相同。
    let resourceLabel = method.costText ? "消耗 " + method.costText
      : methodId === "ritual" ? "儀式施法，不消耗法術位" : method.resourceLabel || "不消耗資源";
    let slot = null;
    if (methodId === "slot") {
      const slotLevel = Number.parseInt(selection.slotLevel, 10);
      slot = slots.find(candidate => candidate.level === slotLevel);
      if (!slot) return Object.freeze({ ok: false, reason: "slot-unavailable" });
      effectiveLevel = slot.level;
      resourceId = slot.resourceId;
      resourceLabel = `消耗 1 個 ${slot.level} 環法術位（${slot.available} → ${slot.available - 1}）`;
    }

    if (resourceId && resourceId !== String(selection.resourceId || "")) {
      return Object.freeze({ ok: false, reason: "resource-changed" });
    }

    return Object.freeze({
      ok: true,
      reason: "",
      method: methodId,
      ...(method.classId ? { classId: method.classId } : {}),
      effectiveLevel,
      resourceId,
      resourceLabel,
      hasUpcastEffect: methodId !== "slot" || !slot?.noExtraEffect
    });
  }

  function commitSpellCastResource(entry = {}, selection = {}) {
    const blocker = getCastingBlocker(entry);
    if (blocker.blocked) return Object.freeze({
      ok: false, reason: blocker.id === "druid-wild-shape" ? "wild-shape" : "casting-blocked", message: blocker.reason
    });
    const options = getSpellCastOptions(entry);
    const validated = validateSpellCastSelection(options, selection);
    if (!validated.ok) return validated;

    if (validated.method === "state-start" || validated.method === "state-cast") {
      const method = options.methods.find(item => item.id === validated.method);
      if (method.startToken && !startState(method.stateId, { token: selection.startToken, casting: true }).ok) {
        return Object.freeze({ ok: false, reason: "resource-changed" });
      }
    } else if (validated.method === "spell-points") {
      const pool = getPointSpellPool(entry);
      if (!pool || pool.remaining < pool.cost || !pool.spend()) return Object.freeze({ ok: false, reason: "resource-changed" });
    } else if (validated.method === "grant-resource") {
      const grant = currentResourceSpellGrant(entry);
      const pool = grant && grantedSpellPool(grant.resourceKey, grant.resourceCost);
      const spell = grant?.resourceGrant;
      if (!pool || pool.remaining < pool.cost || !(spell?.stateId ? commitGrantedSpellState(spell, pool.spend) : pool.spend())) {
        return Object.freeze({ ok: false, reason: "resource-changed" });
      }
      if (spell?.noConcentration) return Object.freeze({ ...validated, noConcentration: true, grantedStateId: spell.stateId });
    } else if (validated.resourceId.startsWith("builtin:")) {
      const key = validated.resourceId.slice("builtin:".length);
      const spec = getRestContext().specs.find(item => item.key === key && item.target?.type === "builtIn");
      const spent = getBuiltInResourceSpent(key);
      if (!spec || spent >= spec.maximum) return Object.freeze({ ok: false, reason: "resource-changed" });
      if (!setBuiltInResourceSpent(key, spent + 1, spec.maximum)) return Object.freeze({ ok: false, reason: "resource-changed" });
    } else if (validated.resourceId && !spendCastControl(validated.resourceId)) {
      return Object.freeze({ ok: false, reason: "resource-changed" });
    }

    return Object.freeze({ ...validated, fiendishVigor: Boolean(getCurrentFiendishVigorCastLevel(entry)) });
  }

  return {
    buildSpellCastOptions, getFiendishVigorCastLevel, getSpellCastOptions, getFreeCastSpellEntries, getStateSpellEntry, getStateChoiceSpellEntries, formatFreeSpellCastCost,
    validateSpellCastSelection, commitSpellCastResource
  };
};
