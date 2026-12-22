// 管理狀態、專注、持續法術與效果來源。狀態列及操作視窗由畫面模組負責。
const createTabletopEffects = (globalScope, session, {
  toBoundedInteger, stableKeyHash, dispatchCanonicalCastUpdate, normalizeDroppedHands, readAbilityScore,
  getMagicEffects, isWildShapeCastingBlocked, getDruidForm, getActiveTransformationProfile,
  getShapeEquipment, getShapeForm, markStateChanged, getClassEntries, getClassEntry, isWearingHeavyArmor,
  isCharacterIncapacitated, readCurrentHp, getBuiltInResourceSpent, setBuiltInResourceSpent
}) => {
  const ENDED_CONCENTRATION_LIMIT = 12;

  function normalizeEndedConcentrations(value) {
    if (!Array.isArray(value)) return [];
    const usedIds = new Set();

    return value.slice(-ENDED_CONCENTRATION_LIMIT).flatMap((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const spellId = normalizeConcentrationSpellId(entry.spellId);
      const replacementSpellId = normalizeConcentrationSpellId(entry.replacementSpellId);
      if (!spellId || !replacementSpellId) return [];

      const rawId = typeof entry.id === "string" ? entry.id.trim().slice(0, 100) : "";
      const validId = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(rawId);
      const fingerprint = `${spellId}|${replacementSpellId}|${index}`;
      const baseId = validId ? rawId : `concentration-${stableKeyHash(fingerprint)}`;
      let id = baseId;
      let duplicateIndex = 2;
      while (usedIds.has(id)) {
        id = `${baseId.slice(0, 94)}-${duplicateIndex}`;
        duplicateIndex += 1;
      }
      usedIds.add(id);

      return [{ id, spellId, replacementSpellId }];
    });
  }

  function createConcentrationNoticeId(spellId, replacementSpellId) {
    const randomId = globalScope.crypto?.randomUUID?.();
    if (randomId) return `concentration-${randomId}`;
    return `concentration-${Date.now().toString(36)}-${stableKeyHash(`${spellId}|${replacementSpellId}|${Math.random()}`)}`;
  }

  function normalizeConcentrationSpellId(value) {
    return typeof value === "string" ? value.trim().slice(0, 160) : "";
  }

  // 專注的施法資料隨角色保存。即使裝置暫時缺少該法術，仍保留本次選擇。
  function normalizeConcentrationCast(value, spellId) {
    if (!spellId || !value || value.spellId !== spellId || !Number.isInteger(value.effectiveLevel)
      || value.effectiveLevel < 0 || value.effectiveLevel > 9) return null;
    const cast = { spellId, effectiveLevel: value.effectiveLevel };
    for (const key of ["damageType", "summonForm", "spellClass", "sourceKey", "weaponHand", "weaponName", "weaponUid"]) {
      if (typeof value[key] === "string" && value[key]) cast[key] = value[key].slice(0, 160);
    }
    if (value.storedSpell === true) cast.storedSpell = true;
    if (Array.isArray(value.usedOnceModifiers)) {
      cast.usedOnceModifiers = Object.freeze(value.usedOnceModifiers.filter(id =>
        typeof id === "string" && id.length <= 160).slice(0, 32));
    }
    const numbers = {};
    for (const key of ["modifier", "saveDc", "attackBonus", "proficiencyBonus", "characterLevel"]) {
      if (Number.isSafeInteger(value.numbers?.[key])) numbers[key] = value.numbers[key];
    }
    return Object.freeze({ ...cast, numbers: Object.freeze(numbers) });
  }

  function getExhaustionEffects(level) {
    const safeLevel = toBoundedInteger(level, 0, 6, 0);

    return Object.freeze({
      level: safeLevel,
      d20Penalty: safeLevel * 2,
      speedPenaltyFeet: safeLevel * 5,
      heroicSacrifice: safeLevel >= 6
    });
  }

  function getConditionData() {
    return Array.isArray(globalScope.DND_CONDITIONS)
      ? globalScope.DND_CONDITIONS
      : [];
  }

  function getHazardData() {
    return Array.isArray(globalScope.DND_HAZARDS)
      ? globalScope.DND_HAZARDS
      : [];
  }

  function getTrackableStatusData() {
    return [
      ...getConditionData(),
      ...getHazardData()
    ];
  }

  function getTrackableStatusKeys() {
    return new Set(
      getTrackableStatusData().map((item) => item.key)
    );
  }

  function normalizeActiveConditions(keys) {
    const data = getTrackableStatusData();
    const allowedKeys = getTrackableStatusKeys();
    const active = new Set((Array.isArray(keys) ? keys : []).map(String)
      .filter(key => key !== "exhaustion" && allowedKeys.has(key)));
    for (const condition of data) {
      if (!active.has(condition.key)) continue;
      for (const key of condition.impliedConditions || []) active.add(key);
      for (const key of condition.removedConditions || []) active.delete(key);
    }
    return [...active];
  }

  const ACTIVE_STATE_LIMIT = 20;
  const STATE_CHOICE_LIMIT = 20;
  const STATE_USAGE_LIMIT = 30;
  const POLYMORPH_STATE_ID = "spell-polymorph";
  const activeStateLabels = new Map();
  const stateEndMessages = Object.freeze({
    incapacitated: "你陷入失能",
    unconscious: "你陷入昏迷",
    zeroHp: "你的 HP 降至 0",
    heavyArmor: "你穿上了重甲",
    armor: "你穿上了護甲"
  });

  function normalizeActiveStates(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const result = [];
    for (const entry of value) {
      if (result.length >= ACTIVE_STATE_LIMIT) break;
      if (typeof entry?.id !== "string" || !isTabletopStateId(entry.id) || seen.has(entry.id)) continue;
      seen.add(entry.id);
      const record = { id: entry.id };
      if (typeof entry.form === "string" && entry.form.length > 0 && entry.form.length <= 100) record.form = entry.form;
      if (entry.by === "self" || entry.by === "other") record.by = entry.by;
      const choices = Object.entries(entry.choices || {}).filter(pair => pair.every(id =>
        typeof id === "string" && id.length <= 100 && /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id))).slice(0, STATE_CHOICE_LIMIT);
      if (choices.length) record.choices = Object.fromEntries(choices);
      const used = Object.entries(entry.used || {}).filter(([key, count]) =>
        /^[a-z0-9][a-z0-9_-]{0,59}$/i.test(key) && Number.isInteger(count) && count > 0 && count <= 20).slice(0, STATE_USAGE_LIMIT);
      if (used.length) record.used = Object.fromEntries(used);
      result.push(record);
    }
    return result;
  }

  function getStateDefinitions() {
    const definitions = [];
    const druid = getClassEntry("druid", { blank: 0 });
    if (druid?.level >= 2) definitions.push({
      id: "druid-wild-shape", label: "荒野形態", activeLabel: "荒野形態中",
      owner: { kind: "class", classId: "druid", featureId: "druid-wild-shape" }, derived: true,
      blocksCasting: isWildShapeCastingBlocked()
    });
    for (const { classId, subclassId, level } of getClassEntries({ blank: 0 })) {
      const features = globalScope.getClassFeatureRules?.(classId, subclassId) || [];
      for (const feature of features) {
        if (!feature.state || !feature.id || feature.level > level || feature.userFeature || feature.id.startsWith("user-sc-")) continue;
        const state = feature.state;
        const benefits = features.filter(item => item.level <= level && item.stateBenefit?.state === feature.id)
          .map(item => ({ ...item.stateBenefit, id: item.id, name: item.name,
            temporaryHp: item.stateBenefit.temporaryHp === "level" ? level : 0 }));
        const levelOverride = field => state[field]?.reduce((current, entry) =>
          entry.level <= level && (!current || entry.level > current.level) ? entry : current, null);
        definitions.push({
          ...state, id: feature.id, activeLabel: state.activeLabel || state.label + "中", benefits,
          hideWhenInactive: Boolean(state.start?.withState),
          owner: { kind: feature.subclass ? "subclass" : "class", classId, featureId: feature.id },
          endsOn: levelOverride("endsOnByLevel")?.endsOn || state.endsOn || [],
          duration: levelOverride("durationByLevel")?.duration || state.duration,
          // 只有顯示狀態卡才讀有效屬性，避免在判斷狀態是否生效時又查詢效果來源。
          get summary() {
            let context;
            return String(state.summary || "").replace(/\{([a-z][a-z0-9]*)\}/gi, (match, key) => {
              context ??= globalScope.ActionPanel?.getClassValueContext?.(classId) ?? { level };
              return globalScope.getClassValueText?.(classId, key, context) ?? match;
            });
          }
        });
      }
    }
    definitions.push(...(globalScope.UserContent?.getStateDefinitions?.() || []));
    for (const { id } of session.combatState.activeStates) {
      if (id.startsWith("ws:") && !definitions.some(definition => definition.id === id)) {
        definitions.push({ id, label: "找不到自訂效果", activeLabel: "找不到自訂效果", keepOnLongRest: true, hideWhenInactive: true,
          summary: "找不到提供這個效果的房規。效果已暫停，可手動結束或從備份加回房規。", start: {} });
      }
    }
    if (globalScope.TabletopPolymorph?.definition) definitions.push(globalScope.TabletopPolymorph.definition);
    for (const definition of definitions) activeStateLabels.set(definition.id, definition.label);
    return definitions;
  }

  function getActiveStateRecord(id) {
    return normalizeActiveStates(session.combatState.activeStates.filter(entry => entry.id === id))[0] || null;
  }

  // 確認視窗開著時可能已結束再啟動同名狀態。只有原來那筆仍生效才能繼續。
  function captureStateCheck(id) {
    const record = session.combatState.activeStates.find(entry => entry.id === id);
    return () => Boolean(record && session.combatState.activeStates.includes(record) && isStateActive(id));
  }

  function updateActiveStateRecord(id, changes) {
    const before = getActiveStateRecord(id);
    if (!before) return false;
    if (changes.used && Object.keys(changes.used).length > STATE_USAGE_LIMIT) return false;
    if (changes.choices && Object.keys(changes.choices).length > STATE_CHOICE_LIMIT) return false;
    const updated = normalizeActiveStates([{ ...before, ...changes, id }])[0];
    session.combatState.activeStates = session.combatState.activeStates.map(entry => entry.id === id ? updated : entry);
    // 生命值復原只回復該筆受傷造成的狀態變化，保留之後另行改選的效果與用量。
    const saved = session.undoSnapshot?.activeStates.find(entry => entry.id === id);
    if (saved) {
      if (changes.choices) saved.choices = { ...updated.choices };
      if (changes.used) {
        // 傷害結算本身也可能用掉能力。只同步之後改動的鍵，保留該筆傷害之前的其餘用量。
        const next = updated.used || {};
        const used = { ...saved.used };
        for (const key of new Set([...Object.keys(before.used || {}), ...Object.keys(next)])) {
          if (before.used?.[key] === next[key]) continue;
          if (next[key]) used[key] = next[key];
          else delete used[key];
        }
        if (Object.keys(used).length) saved.used = used;
        else delete saved.used;
      }
    }
    markStateChanged();
    return true;
  }

  // 用量屬於這一次狀態，職業進程則隨目前等級更新。操作完成前再驗證同一次啟動。
  function getStateBenefits(kind) {
    if (!session.combatState.activeStates.length) return [];
    return getStateDefinitions().flatMap(definition => {
      const record = session.combatState.activeStates.find(entry => entry.id === definition.id);
      if (!record || !definition.benefits?.some(item => item[kind])) return [];
      const classId = definition.owner.classId;
      const level = getClassEntry(classId, { blank: 0 })?.level;
      return definition.benefits.filter(item => item[kind]).map(item => {
        const spec = item[kind];
        const progression = spec.progression && globalScope.getClassProgressionValue(classId, spec.progression, level);
        const scalesDie = kind === "turnDamage" && spec.progression;
        const rule = scalesDie ? { ...spec, die: progression } : spec;
        const used = Boolean(record.used?.[item.id]);
        const bonus = scalesDie ? 0 : progression ?? Math.floor(level / rule.levelDivisor);
        return { id: item.id, name: rule.label || item.name, classId, rule, bonus, used, state: record.id,
          summary: globalScope.ActionPanel?.getClassOverviewDescription?.(classId, item.id),
          available: !used && Object.keys(record.used || {}).length < STATE_USAGE_LIMIT,
          isCurrent: () => session.combatState.activeStates.includes(record)
            && getStateBenefits(kind).some(next => next.id === item.id && next.used === used
              && next.bonus === bonus && next.rule.die === rule.die) };
      });
    });
  }

  function setBenefitUsed(benefit, value) {
    if (!benefit.isCurrent() || (value && !benefit.available)) return false;
    const used = { ...getActiveStateRecord(benefit.state)?.used };
    if (value) used[benefit.id] = 1;
    else delete used[benefit.id];
    return updateActiveStateRecord(benefit.state, { used });
  }

  function getActiveStateIds() {
    if (!session.combatState.activeStates.length) return getDruidForm() ? ["druid-wild-shape"] : [];
    const definitions = getStateDefinitions();
    const active = definitions.filter(definition => definition.derived
      ? definition.id === "druid-wild-shape" && Boolean(getDruidForm())
      : session.combatState.activeStates.some(entry => entry.id === definition.id));
    return active.filter(item => !item.while || active.some(parent => parent.id === item.while)).map(item => item.id);
  }

  function isStateActive(id) {
    if (id === "druid-wild-shape") return Boolean(getDruidForm());
    return session.combatState.activeStates.some(entry => entry.id === id) && getActiveStateIds().includes(id);
  }

  // 只解讀目前職業與等級仍可用的選項。暫缺內容不動存檔中的選擇。
  function getStateChoiceGroups(id) {
    return getClassEntries({ blank: 0 }).flatMap(({ classId, subclassId, level }) =>
      (globalScope.getClassFeatureRules?.(classId, subclassId) || [])
        .filter(feature => feature.level <= level && feature.stateChoice?.state === id)
        .map(feature => ({ id: feature.id, classId, kind: feature.subclass ? "subclass" : "class",
          label: feature.stateChoice.label || feature.name, choices: feature.stateChoice.choices,
          changeOn: feature.stateChoice.changeOn })));
  }

  function getActiveStateChoices() {
    return session.combatState.activeStates.flatMap(record => {
      if (!record.choices || !isStateActive(record.id)) return [];
      return getStateChoiceGroups(record.id).flatMap(group => {
        const choice = group.choices.find(item => item.id === record.choices[group.id]);
        if (!choice) return [];
        const source = { kind: group.kind, classId: group.classId, id: group.id,
          label: group.label + "・" + choice.name, builtin: true };
        return [{ state: record.id, source, choice, changeOn: group.changeOn, enabled: !choice.unarmored || canApplyMageArmor() }];
      });
    });
  }

  // 時機由玩家判斷。即使狀態啟動後才升級取得選項，也可以在下一回合開始時選擇。
  function getTurnStartChoices(id) {
    const record = getActiveStateRecord(id);
    if (!record || isCharacterIncapacitated() || !isStateActive(id)) return [];
    const isCurrent = captureStateCheck(id);
    return getStateChoiceGroups(id).filter(group => group.changeOn === "turnStart").map(group => ({
      ...group, selected: record.choices?.[group.id],
      choose(value) {
        if (!isCurrent() || isCharacterIncapacitated() || !getStateChoiceGroups(id).some(item =>
          item.id === group.id && item.changeOn === "turnStart" && item.choices.some(choice => choice.id === value))) return false;
        return updateActiveStateRecord(id, { choices: { ...record.choices, [group.id]: value } });
      }
    }));
  }

  function getEffectSources(states = getActiveStateIds()) {
    const sources = globalScope.getActiveEffectSources?.({ states }) || [];
    if (!getDruidForm()) return sources;
    // 變身前啟動的種族狀態照常維持，其他狀態觸發的種族被動給予則暫停。
    return sources.filter(({ source, state }) => {
      if (source.kind === "race") return state === source.id;
      return source.kind !== "option" || !globalScope.UserContent?.isRaceLibrarySource?.(source.id);
    });
  }

  function getMindlessRageImmunities(sources) {
    const grant = sources.find(entry => entry.state === "barbarian-rage" && entry.source.builtin
      && entry.source.id === "barbarian-mindless-rage");
    return grant?.effects.conditionImmunities || [];
  }

  function getCastingBlocker(entry) {
    const active = new Set(session.combatState.activeStates.map(entry => entry.id));
    const blocker = active.size && getStateDefinitions().find(definition => definition.blocksCasting && !definition.derived && active.has(definition.id));
    if (blocker) return {
      blocked: true, id: blocker.id, reason: (blocker.castingReason || blocker.label + "中不能施法。"),
      note: blocker.endsConcentration ? blocker.label + "中不能施法，也不能維持專注。" : blocker.castingReason || blocker.label + "中不能施法。"
    };
    if (entry && globalScope.SpellManagement?.isRaceSpell?.(entry) && getDruidForm()) {
      const reason = "荒野形態期間不能使用種族特質施法。";
      return { blocked: true, id: "druid-wild-shape", reason, note: reason };
    }
    if (isWildShapeCastingBlocked()) {
      const shape = getActiveTransformationProfile();
      const name = shape?.name || "荒野形態";
      return { blocked: true, id: shape?.featureId || "druid-wild-shape",
        reason: name + "期間不能施法。", note: name + "中不能施法；正在維持的專注照常維持。" };
    }
    return { blocked: false, reason: "", note: "" };
  }

  function getStateStartDetails(id, options = {}) {
    const definitions = getStateDefinitions();
    const definition = definitions.find(item => item.id === id);
    const fail = message => ({ ok: false, message, definition });
    if (!definition || definition.derived) return fail("這項能力目前無法啟動。");
    if (definition.start?.withState) return fail("這項能力只能在啟動指定狀態時一併使用。");
    if (definition.while && !isStateActive(definition.while)) {
      return fail("請先啟動" + activeStateLabels.get(definition.while) + "。");
    }
    if (definition.owner?.kind === "user-race" && getDruidForm()) return fail("荒野形態期間不能啟動種族特質。");
    if (session.combatState.activeStates.some(entry => entry.id === id)) return fail(definition.activeLabel + "。");
    if (session.combatState.activeStates.length >= ACTIVE_STATE_LIMIT) return fail("同時生效的狀態已達上限。請先結束一個狀態。");
    const startLabel = definition.startLabel || "啟動" + definition.label;
    if (definition.owner?.kind !== "user-work" && !(id === POLYMORPH_STATE_ID && options.by === "other") && isCharacterIncapacitated())
      return fail("失能時不能" + startLabel + "。");
    if (definition.start?.requires?.includes("notHeavyArmor") && isWearingHeavyArmor())
      return fail("穿著重甲時不能" + startLabel + "。請先卸下重甲。");

    let resourceOption = definition.start?.resource
      ? { resourceKey: definition.start.resource, resourceCost: definition.start.cost, label: definition.start.resourceLabel || definition.label }
      : null;
    let resource = resourceOption && globalScope.TabletopActions?.getActionResourceState(resourceOption);
    // 術法化身只在天生術法用完後接手。確認與扣點都重新讀取同一個可用來源。
    if (id === "sorcerer-innate-sorcery" && resource?.remaining === 0) {
      const level = getClassEntry("sorcerer", { blank: 0 })?.level;
      const feature = globalScope.getClassFeatureRules("sorcerer").find(item => item.id === "sorcerer-sorcery-incarnate" && item.level <= level);
      const alternate = feature?.actions?.find(action => action.resource);
      if (alternate) {
        resourceOption = { resourceKey: alternate.resource, resourceCost: alternate.cost, label: feature.name };
        resource = globalScope.TabletopActions.getActionResourceState(resourceOption);
      }
    }
    if (resourceOption && !resource) return { ...fail("目前沒有可用的" + resourceOption.label + "。"), resourceOption };
    if (resource && resource.remaining < resource.cost) {
      const unit = resource.points ? "點" : "次";
      const recovery = [];
      if (resource.recovery?.shortRest === "all") recovery.push("短休後全部恢復");
      else if (resource.recovery?.shortRest > 0) recovery.push("短休後恢復 " + resource.recovery.shortRest + " " + unit);
      if (resource.recovery?.longRest === "all") recovery.push("長休後全部恢復");
      return { ...fail(resource.label + (resource.remaining ? "不足。" : (resource.points ? "用完了。" : "次數用完了。"))
        + (recovery.length ? recovery.join("，") + "。" : "")), resource, resourceOption };
    }

    let data = null;
    if (id === POLYMORPH_STATE_ID) {
      data = globalScope.TabletopPolymorph?.validateStart(options);
      if (!data?.ok) return fail(data?.message || "目前不能變形。");
    }
    const concentration = definition.endsConcentration ? session.combatState.concentrationSpellId : "";
    const spellName = concentration
      ? globalScope.SpellCatalog?.getDisplayName?.(concentration) || concentration
      : "";
    const active = session.combatState.activeConditions;
    const currentStates = active.length ? getActiveStateIds() : [];
    const immunities = sources => globalScope.getActiveEffectValues?.("conditionImmunities", sources) || [];
    const before = new Set(active.length ? immunities(getEffectSources(currentStates)).map(item => item.value) : []);
    const after = active.length ? getEffectSources([...currentStates, id]) : [];
    // 一般只解除新取得免疫的狀態。無我狂暴明訂開始狂暴時就解除，即使已有相同的免疫。
    if (id === "barbarian-rage") {
      for (const key of getMindlessRageImmunities(after)) before.delete(key);
    }
    const prevented = active.length
      ? immunities(after).filter(item => !before.has(item.value) && active.includes(item.value))
      : [];
    const conditions = prevented.map(item => ({
      id: item.value,
      label: getConditionData().find(condition => condition.key === item.value)?.zh || item.value,
      sources: item.sources
    }));
    const benefits = definition.benefits || [];
    const temporaryHp = data?.temporaryHp ?? Math.max(definition.start?.temporaryHp || 0, ...benefits.map(item => item.temporaryHp));
    const polymorph = getActiveStateRecord(POLYMORPH_STATE_ID);
    const endsOwnPolymorph = concentration === "polymorph" && polymorph?.by === "self";
    const currentHp = session.combatState.temporaryHp;
    const hpChoice = currentHp && !endsOwnPolymorph && benefits.some(item => item.temporaryHp)
      ? { current: currentHp, fromPolymorph: Boolean(polymorph && polymorph.choices?.["temporary-hp"] !== "replaced") }
      : null;
    const hasGrantPreview = ["user-class", "user-subclass", "user-feat", "user-race", "user-work"].includes(definition.owner?.kind);
    const stateGrants = hasGrantPreview ? getEffectSources([id]).filter(entry => entry.state === id) : [];
    const preview = hasGrantPreview ? {
      blocksCasting: definition.blocksCasting === true,
      effects: globalScope.UserContent?.formatStateGrantSummary?.(stateGrants) || []
    } : null;
    const groups = getStateChoiceGroups(id);
    const companions = definitions.filter(item => item.start?.withState === id
      && !session.combatState.activeStates.some(entry => entry.id === item.id)).flatMap(item => {
      const pool = globalScope.TabletopActions?.getActionResourceState({ resourceKey: item.start.resource });
      if (pool?.kind !== "stored" || pool.unavailable || pool.remaining < 1 || pool.key === resource?.key) return [];
      const reaction = item.zeroHpReaction;
      const warning = resource && reaction?.resource === resource.key && resource.remaining === resource.cost
        ? `這次會用完${resource.label}次數。仍可啟動${item.label}，但暫時無法使用${reaction.label}。`
        : "";
      return [{ id: item.id, label: item.label, startLabel: item.startLabel, hint: item.startHint, warning, pool }];
    });
    const token = JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id, id, companions, groups, benefits, startLabel, resource?.key, resource?.label, resource?.points, resource?.remaining, resource?.cost, concentration,
      conditions, temporaryHp, currentHp, endsOwnPolymorph, hpChoice, data?.record, preview, stateGrants.map(({ source, effects }) => [source.id, effects])]);
    return { ok: true, groups, companions, definition, resourceOption, resource, startLabel, spellName, conditions, temporaryHp, endsOwnPolymorph, hpChoice, data, preview, token };
  }

  function startState(id, options = {}) {
    const details = getStateStartDetails(id, options);
    if (!details.ok) return { ok: false, message: details.message };
    if (options.token !== undefined && options.token !== details.token)
      return { ok: false, message: "角色狀態已變更，請重新開啟確認視窗。" };
    const { resourceOption, startLabel, spellName, conditions, temporaryHp, hpChoice, data } = details;
    const takeNewHp = hpChoice ? !(options.keepTemporaryHp ?? (hpChoice.current >= temporaryHp))
      : temporaryHp > 0 && (details.endsOwnPolymorph || temporaryHp > session.combatState.temporaryHp);
    const replaced = takeNewHp && hpChoice?.fromPolymorph
      ? session.combatState.activeStates.find(entry => entry.id === POLYMORPH_STATE_ID) : null;
    if (replaced && Object.keys(replaced.choices || {}).length >= STATE_CHOICE_LIMIT) {
      return { ok: false, message: "無法改用新的臨時 HP。這次未啟動能力，也沒有消耗次數。" };
    }
    const choices = {};
    for (const group of details.groups) {
      const value = options.choices?.[group.id];
      if (!group.choices.some(choice => choice.id === value)) return { ok: false, message: "請選擇「" + group.label + "」。" };
      choices[group.id] = value;
    }
    const used = Object.create(null);
    for (const key of options.useBenefits || []) {
      if (!details.definition.benefits?.some(item => item.id === key && item.once)) return { ok: false, message: "這項能力已無法使用，請重新開啟確認視窗。" };
      used[key] = 1;
    }
    if (Object.keys(used).length > STATE_USAGE_LIMIT) return { ok: false, message: "無法記下所有能力，請少勾幾項再試。" };
    const selected = details.companions.filter(item => options.companions?.includes(item.id));
    if (selected.length !== (options.companions?.length || 0)
      || new Set(selected.map(item => item.pool.key)).size !== selected.length
      || session.combatState.activeStates.length + 1 + selected.length > ACTIVE_STATE_LIMIT) {
      return { ok: false, message: "無法一併啟動所選狀態。請重新確認可用次數與狀態上限。" };
    }
    const previousUsage = session.combatState.builtInResourceUsage;
    const remaining = resourceOption && globalScope.TabletopActions?.consumeActionResource(resourceOption, { deferUpdate: true });
    if ((resourceOption && !remaining) || selected.some(({ pool }) =>
      !setBuiltInResourceSpent(pool.key, getBuiltInResourceSpent(pool.key) + 1, pool.maximum, { silent: true }))) {
      session.combatState.builtInResourceUsage = previousUsage;
      if (remaining?.changedControl) remaining.changedControl.checked = false;
      return { ok: false, message: "剩餘資源已變更，請重新開啟確認視窗。" };
    }
    if (spellName) setConcentrationSpellId("", "", { silent: true });
    // 先清掉變形術剩餘的臨時 HP，避免稍後同步狀態時連新取得的也一起清掉。
    if (details.endsOwnPolymorph) removeStateRecord(POLYMORPH_STATE_ID);
    // 變形術仍在，但玩家改用新來源。記在變形術上，讓新狀態先結束或存讀後也能分辨。
    if (replaced) replaced.choices = { ...replaced.choices, "temporary-hp": "replaced" };
    if (data?.record.by === "self") setConcentrationSpellId("polymorph", "", { silent: true });
    session.combatState.activeStates.push(data?.record || { id, ...(details.groups.length ? { choices } : {}),
      ...(Object.keys(used).length ? { used } : {}) });
    for (const item of selected) session.combatState.activeStates.push({ id: item.id });
    if (conditions.length) {
      const immune = new Set(conditions.map(item => item.id));
      updateActiveConditions(session.combatState.activeConditions.filter(key => !immune.has(key)));
    }
    if (takeNewHp) session.combatState.temporaryHp = temporaryHp;
    session.undoSnapshot = null;
    if (remaining?.changedControl) dispatchCanonicalCastUpdate(remaining.changedControl);
    const message = "已" + startLabel + (remaining ? "，" + remaining.label + "剩餘 " + remaining.remaining + "／" + remaining.maximum : "") + "。"
      + (details.definition.benefits?.some(item => item.temporaryHp) ? `目前有 ${session.combatState.temporaryHp} 點臨時 HP。` : "")
      + (details.definition.benefits || []).filter(item => used[item.id]).map(item => "已使用" + item.once.label + "。").join("")
      + selected.map(item => "已啟動" + item.label + "。").join("")
      + (spellName ? spellName + "的專注結束。" : "")
      + (details.endsOwnPolymorph ? "已解除變形。" : "")
      + (conditions.length ? conditions.map(item => item.label).join("、") + "已解除。" : "");
    markStateChanged(message);
    if (data?.record.by !== "self") globalScope.AppDialog?.notify(message);
    return { ok: true, message };
  }

  function removeStateRecord(id) {
    const record = session.combatState.activeStates.find(entry => entry.id === id);
    if (!record) return false;
    // while 的效果跟隨主狀態結束。withState 僅一起啟動，之後仍各自計時。
    const children = getStateDefinitions().filter(item => item.while === id).map(item => item.id);
    session.combatState.activeStates = session.combatState.activeStates.filter(entry => entry.id !== id && !children.includes(entry.id));
    if (id === POLYMORPH_STATE_ID) {
      if (record.choices?.["temporary-hp"] !== "replaced") session.combatState.temporaryHp = 0;
      if (record.by === "self" && session.combatState.concentrationSpellId === "polymorph") setConcentrationSpellId("", "", { silent: true });
    }
    return true;
  }

  function endState(id, reason = "") {
    if (!removeStateRecord(id)) return { ok: false, message: "這個狀態已經結束。" };
    session.undoSnapshot = null;
    const label = activeStateLabels.get(id) || "狀態";
    const message = reason || (id.startsWith("ws:") ? `已關閉「${label}」。` : label + "結束。");
    markStateChanged(message);
    globalScope.AppDialog?.notify(message, reason ? { tone: "warning" } : {});
    return { ok: true, message };
  }

  function getStatesEndingAtRest(kind) {
    const definitions = new Map(getStateDefinitions().map(definition => [definition.id, definition]));
    const ending = definition => kind === "longRest" ? !definition?.keepOnLongRest : definition?.endsOn?.includes("shortRest");
    return session.combatState.activeStates.flatMap(({ id }) => {
      const definition = definitions.get(id);
      const ends = ending(definition) || (definition?.while && ending(definitions.get(definition.while)));
      return ends ? [definition || { id, label: activeStateLabels.get(id) || "未識別狀態" }] : [];
    });
  }

  function synchronizeActiveStates() {
    if (!session.combatState.activeStates.length || session.restoringState) return false;
    const definitions = new Map(getStateDefinitions().map(definition => [definition.id, definition]));
    const messages = [];
    for (const record of session.combatState.activeStates) {
      if (!session.combatState.activeStates.includes(record)) continue;
      const definition = definitions.get(record.id);
      const label = definition?.label || activeStateLabels.get(record.id) || record.id;
      let message = "";
      if (!definition || definition.derived) message = "角色沒有" + label + "這項能力了，" + label + "結束。";
      else if (definition.while && !isStateActive(definition.while)) message = label + "結束。";
      else if (record.id === POLYMORPH_STATE_ID) message = globalScope.TabletopPolymorph?.endReason(record, session.combatState);
      else {
        const ends = definition.endsOn || [];
        const reason = ends.find(trigger => {
          switch (trigger) {
            case "incapacitated": return isCharacterIncapacitated();
            case "unconscious": return session.combatState.activeConditions.includes("unconscious");
            case "zeroHp": return readCurrentHp() === 0;
            case "heavyArmor": return isWearingHeavyArmor();
            case "armor": return !canApplyMageArmor();
            default: return false;
          }
        });
        if (reason) message = stateEndMessages[reason] + "，" + label + "結束。";
      }
      if (!message) continue;
      removeStateRecord(record.id);
      messages.push(message);
    }
    if (session.combatState.concentrationSpellId) {
      const blocker = session.combatState.activeStates.map(record => definitions.get(record.id))
        .find(definition => definition?.blocksCasting && definition.endsConcentration);
      if (blocker) {
        const spellId = session.combatState.concentrationSpellId;
        const spell = globalScope.SpellCatalog?.getDisplayName?.(spellId) || spellId;
        setConcentrationSpellId("", "", { silent: true });
        messages.push(blocker.activeLabel + "不能維持專注，" + spell + "的專注結束。");
      }
    }
    for (const message of messages) globalScope.AppDialog?.notify(message, { tone: "warning" });
    return messages.length > 0;
  }

  function getConcentrationSpellId() {
    return session.combatState.concentrationSpellId;
  }

  function getEndedConcentrations() {
    return session.combatState.endedConcentrations.map(entry => Object.freeze({ ...entry }));
  }

  function setConcentrationSpellId(spellId, message = "", { silent = false, cast } = {}) {
    const normalizedId = normalizeConcentrationSpellId(spellId);
    const previousId = session.combatState.concentrationSpellId;
    // 從其他來源重施同名法術時，移除前次施法專屬的效果。
    if (previousId === normalizedId && !cast && !session.combatState.concentrationCast?.sourceKey) return false;
    if (previousId && normalizedId && previousId !== normalizedId) {
      session.combatState.endedConcentrations = [
        ...session.combatState.endedConcentrations,
        {
          id: createConcentrationNoticeId(previousId, normalizedId),
          spellId: previousId,
          replacementSpellId: normalizedId
        }
      ].slice(-ENDED_CONCENTRATION_LIMIT);
    }
    session.combatState.concentrationSpellId = normalizedId;
    session.combatState.concentrationCast = normalizeConcentrationCast(cast, normalizedId);
    if (!silent) markStateChanged(message);
    return true;
  }

  function stopConcentration(message = "已停止專注。") {
    return setConcentrationSpellId("", message);
  }

  function dismissEndedConcentration(noticeId, message = "已關閉專注提醒。") {
    const normalizedId = typeof noticeId === "string" ? noticeId.trim() : "";
    const next = session.combatState.endedConcentrations.filter(entry => entry.id !== normalizedId);
    if (!normalizedId || next.length === session.combatState.endedConcentrations.length) return false;
    session.combatState.endedConcentrations = next;
    markStateChanged(message);
    return true;
  }

  function canApplyMageArmor() {
    if (getShapeForm() && getShapeEquipment().armor !== "wear") return true;
    const armorName = document.getElementById("armor")?.value || "";
    return !armorName || Boolean(globalScope.isShieldItem?.(armorName));
  }

  // 持續效果的數值與名稱來自法術目錄。這裡保留各自的存檔鍵、顯示順序與解除流程。
  // 部分純邏輯測試會單獨載入本檔，不初始化網站的法術目錄。
  const mageArmorRule = globalScope.SpellCatalog?.getPersistentEffect?.("mage-armor");
  const barkskinRule = globalScope.SpellCatalog?.getPersistentEffect?.("barkskin");
  const longstriderRule = globalScope.SpellCatalog?.getPersistentEffect?.("longstrider");
  const shillelaghRule = globalScope.SpellCatalog?.getPersistentEffect?.("shillelagh");

  function getMageArmorEffect() {
    const dexterity = getShapeForm()?.abilities.dex ?? readAbilityScore("dex") ?? 10;
    const modifier = globalScope.calculateAbilityModifier(dexterity);
    // 法師護甲取代護甲的計算，戒指、斗篷等魔法物品的加值仍要算（荒野形態依變身時「其他」格的選擇）。
    const magicBonus = getMagicEffects()?.ac.other || 0;
    return { active: session.combatState.mageArmorActive, ac: mageArmorRule.unarmoredBaseAc + modifier + magicBonus, dexterityModifier: modifier };
  }

  function shillelaghSummary({ weaponDamage, duration }) {
    const shortDie = formula => formula.replace(/^1d/u, "d");
    const upgrades = weaponDamage.upgrades.map(({ level, die }) => `${level} 級起 ${shortDie(die)}`).join("、");
    return `${weaponDamage.weapons.join("或")}改用施法屬性與 ${shortDie(weaponDamage.formula)} 傷害骰（${upgrades}）；持續 ${duration}，請手動解除；放開武器或再次施放會結束。`;
  }

  const PERSISTENT_SPELL_EFFECTS = Object.freeze([
    mageArmorRule && { ...mageArmorRule, stateKey: "mageArmorActive", stat: "AC", note: "AC",
      summary: `AC＝${mageArmorRule.unarmoredBaseAc}＋敏捷調整值；持續 ${mageArmorRule.duration}，請手動解除；穿上護甲會結束。` },
    barkskinRule && { ...barkskinRule, stateKey: "barkskinActive", stat: "AC", note: `AC 至少 ${barkskinRule.acMinimum}`,
      summary: `AC 不足 ${barkskinRule.acMinimum} 時視為 ${barkskinRule.acMinimum}；持續 ${barkskinRule.duration}，請手動解除。` },
    longstriderRule && { ...longstriderRule, stateKey: "longstriderActive", stat: "速度", note: `速度 +${longstriderRule.speedBonus} 呎`,
      summary: `速度增加 ${longstriderRule.speedBonus} 呎；持續 ${longstriderRule.duration}，請手動解除。` },
    shillelaghRule && { ...shillelaghRule, stateKey: "shillelaghActive", stat: "武器", selfOnly: true,
      weaponDamageTypeChoice: "shillelagh", summary: shillelaghSummary(shillelaghRule) }
  ].filter(Boolean).map(Object.freeze));

  // 橡棍術生效的一手（sheet-weapon-rules.js 的 getActiveShillelaghHand）；未生效或手上沒有短棒、長棍時為 null。
  function getActiveShillelaghHand() {
    return session.combatState.shillelaghActive ? globalScope.getActiveShillelaghHand?.() || null : null;
  }

  // 施放橡棍術的條件：手上有短棒或長棍，且沒有昏迷（昏迷時手上的東西會掉落）。回傳不能施放的原因，可以時為空字串。
  function getShillelaghCastBlocker() {
    if (session.combatState.activeConditions.includes("unconscious")) return `昏迷時手上的東西會掉落，不能套用${shillelaghRule.name}。`;
    const weapons = shillelaghRule.weaponDamage.weapons.join("或");
    return globalScope.getActiveShillelaghHand?.() ? "" : `手上沒有${weapons}，不能套用${shillelaghRule.name}。請先在裝備頁持用${weapons}。`;
  }

  function getPersistentSpellEffects() {
    return PERSISTENT_SPELL_EFFECTS.map(effect => ({ ...effect, active: session.combatState[effect.stateKey] }));
  }

  function setPersistentSpellEffect(spellId, active) {
    const effect = PERSISTENT_SPELL_EFFECTS.find(item => item.spellId === spellId);
    if (!effect) return false;
    if (spellId === "mage-armor") return setMageArmorActive(active);
    const next = active === true;
    if (session.combatState[effect.stateKey] === next) return false;
    session.combatState[effect.stateKey] = next;
    markStateChanged(`已${next ? "啟用" : "解除"}${effect.name}。`);
    return true;
  }

  function setMageArmorActive(active) {
    const next = active === true;
    if (next && !canApplyMageArmor()) return false;
    if (session.combatState.mageArmorActive === next) return false;
    session.combatState.mageArmorActive = next;
    markStateChanged(`已${next ? "啟用" : "解除"}${mageArmorRule.name}。`);
    return true;
  }

  function interruptIncapacitatedConcentration() {
    if (!isCharacterIncapacitated() || !session.combatState.concentrationSpellId) return false;
    session.combatState.concentrationSpellId = "";
    session.combatState.concentrationCast = null;
    globalScope.AppDialog?.notify("你因失能失去專注。", { tone: "warning" });
    return true;
  }

  function updateActiveConditions(keys, previous = session.combatState.activeConditions) {
    const next = normalizeActiveConditions(keys);
    const changed = JSON.stringify(previous) !== JSON.stringify(next);
    session.combatState.activeConditions = next;
    interruptIncapacitatedConcentration();
    // 昏迷時手上的東西掉落，橡棍術隨之結束（放開武器即結束）。
    const droppedShillelagh = next.includes("unconscious") && session.combatState.shillelaghActive;
    if (droppedShillelagh) session.combatState.shillelaghActive = false;
    if (next.includes("unconscious") && !previous.includes("unconscious")) {
      // 主手、副手（主手 2）與主手 2 的盾牌清空、回到物品欄，記下原本的選擇讓醒來後撿回；還原存檔時不動角色卡。
      const dropped = session.restoringState ? null : globalScope.dropHeldEquipment?.() || null;
      if (dropped) session.combatState.droppedHands = normalizeDroppedHands(dropped.saved);
      const items = dropped?.labels?.length ? `：${dropped.labels.join("、")}` : "";
      globalScope.AppDialog?.notify(`你手上的東西因昏迷掉落${items}${droppedShillelagh ? `，${shillelaghRule.name}結束` : ""}。`, { tone: "warning" });
    }
    return changed || droppedShillelagh;
  }

  function addActiveCondition(conditionKey) {
    return updateActiveConditions([...session.combatState.activeConditions, conditionKey]);
  }

  function removeActiveCondition(conditionKey) {
    if (!session.combatState.activeConditions.includes(conditionKey)) {
      return false;
    }

    updateActiveConditions(session.combatState.activeConditions.filter(key => key !== conditionKey));
    return !session.combatState.activeConditions.includes(conditionKey);
  }

  function enterDeathSaveCondition() {
    const unconsciousAdded = addActiveCondition("unconscious");
    const proneAdded = addActiveCondition("prone");
    const incapacitatedAdded = addActiveCondition("incapacitated");

    return unconsciousAdded || proneAdded || incapacitatedAdded;
  }

  return {
    normalizeEndedConcentrations, normalizeConcentrationSpellId, normalizeConcentrationCast, getExhaustionEffects, getConditionData,
    getHazardData, getTrackableStatusData, normalizeActiveConditions, POLYMORPH_STATE_ID,
    normalizeActiveStates, getStateDefinitions, getActiveStateChoices, getTurnStartChoices, captureStateCheck,
    getActiveStateRecord, updateActiveStateRecord, getStateBenefits, setBenefitUsed,
    getActiveStateIds, isStateActive, getEffectSources, getMindlessRageImmunities, getCastingBlocker, getStateStartDetails, startState,
    removeStateRecord, endState, getStatesEndingAtRest, synchronizeActiveStates, getConcentrationSpellId,
    getEndedConcentrations, setConcentrationSpellId, stopConcentration, dismissEndedConcentration,
    canApplyMageArmor, mageArmorRule, barkskinRule, longstriderRule, shillelaghRule, getMageArmorEffect,
    PERSISTENT_SPELL_EFFECTS, getActiveShillelaghHand, getShillelaghCastBlocker, getPersistentSpellEffects,
    setPersistentSpellEffect, setMageArmorActive, interruptIncapacitatedConcentration,
    updateActiveConditions, addActiveCondition, removeActiveCondition, enterDeathSaveCondition
  };
};
