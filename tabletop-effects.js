// 管理狀態、專注、持續法術與效果來源。狀態列及操作視窗由畫面模組負責。
const createTabletopEffects = (globalScope, session, {
  toBoundedInteger, stableKeyHash, dispatchCanonicalCastUpdate, normalizeDroppedHands, readAbilityScore,
  getMagicEffects, isWildShapeCastingBlocked, getDruidForm, getDruidContext, getShapeCastingBlocker,
  getShapeEquipment, getShapeForm, markStateChanged, getClassEntries, getClassEntry, isWearingHeavyArmor,
  isCharacterIncapacitated, readCurrentHp, getBuiltInResourceSpent, setBuiltInResourceSpent, endAid,
  calculateConcentrationSaveDc, appendConcentrationSaveReminder, ignoresConcentrationDamage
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
    if (["str", "dex", "con", "int", "wis", "cha"].includes(value.targetAbility)) cast.targetAbility = value.targetAbility;
    if (["enlarge", "reduce"].includes(value.sizeChange)) cast.sizeChange = value.sizeChange;
    if (typeof value.damageOverride === "string" && /^[a-z]{1,20}$/.test(value.damageOverride)) cast.damageOverride = value.damageOverride;
    for (const key of ["storedSpell", "extended", "saveDisadvantage", "maxDamage", "illusion", "halfSummonHp", "onSelf", "onCompanion"]) {
      if (value[key] === true) cast[key] = true;
    }
    if ([value.transmute?.from, value.transmute?.to].every(type => typeof type === "string" && /^[a-z]{1,20}$/.test(type))) {
      cast.transmute = Object.freeze({ from: value.transmute.from, to: value.transmute.to });
    }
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

  const objectState = () => globalScope.TabletopWizard?.objectState;
  const ACTIVE_STATE_LIMIT = 20;
  const STATE_CHOICE_LIMIT = 20;
  const STATE_USAGE_LIMIT = 30;
  const POLYMORPH_STATE_ID = "spell-polymorph";
  const SACRED_WEAPON_ID = "paladin-sacred-weapon";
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
      if (entry.id === SACRED_WEAPON_ID && isValidStateWeapon(entry.weapon)) record.weapon = { ...entry.weapon };
      if (Array.isArray(entry.targets)) record.targets = entry.targets.filter(item =>
        typeof item === "string" && item.trim() && item.length <= 60).slice(0, 100);
      if (typeof entry.targetName === "string" && entry.targetName.trim() && entry.targetName.length <= 60) record.targetName = entry.targetName.trim();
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

  function sacredWeaponChoices() {
    return ["main", "off"].flatMap(hand => {
      const weapon = globalScope.getSpellWeaponTarget(hand, { sacred: true });
      if (!isValidStateWeapon(weapon)) return [];
      const name = hand === "main" ? "主手" : globalScope.isOffHandAlternateMain() ? "主手 2" : "副手";
      return [{ id: hand, name, detail: weapon.weaponName, weapon }];
    });
  }

  function sacredWeaponHand(weapon) {
    return weapon && ["main", "off"].find(id => globalScope.matchesSpellWeapon(weapon, id, { sacred: true }));
  }

  function sacredWeaponLabel(record) {
    if (!record.weapon) return "待指定武器";
    const hand = sacredWeaponHand(record.weapon);
    const label = !hand ? "未持用" : hand === "main" ? "主手" : globalScope.isOffHandAlternateMain() ? "主手 2" : "副手";
    return label + "・" + record.weapon.weaponName;
  }

  function sacredWeaponDropped(weapon) {
    // 收入背包仍算攜帶。確實掉落或從物品欄移除時才結束，不能連到另一件同名武器。
    const entry = weapon.weaponUid && globalScope.Inventory.getEntry(weapon.weaponUid);
    if (weapon.weaponUid && !entry) return true;
    const hand = entry ? ({ mainHand: "main", offHand: "off" })[entry.slot] : weapon.weaponHand;
    return hand && getShapeForm() && getShapeEquipment()[hand] === "drop";
  }

  // 需穿戴的效果綁定物品 UID。消耗品用掉後可能已不在物品欄，持續時間仍屬於這次使用。
  function invisibleItemState(id, choices) {
    const [, itemId, uid] = id.split(":");
    const rule = globalScope.MagicItemCatalog?.get(itemId);
    if (!rule?.invisibility || !uid) return null;
    const ring = rule.invisibility === "ring";
    const cloak = rule.invisibility === "cloak";
    const dust = rule.invisibility === "dust";
    const minutes = /^minutes-([2-8])$/u.exec(choices?.duration)?.[1];
    const duration = ring ? "取下戒指或用附贈動作現身時結束"
      : cloak ? "最長 1 小時，放下兜帽或脫下斗篷時結束"
        : "最長 " + (dust ? (minutes || "2d4") + " 分鐘" : "1 小時");
    return { id, label: rule.name, activeLabel: rule.name, hideWhenInactive: true, itemId, uid, duration,
      endLabel: ring ? "結束戒指效果" : cloak ? "放下兜帽" : "結束" + rule.name,
      summary: ring || cloak ? duration + "。" : duration + "。攻擊或施法後結束。其他傷害請點「隱形」確認。",
      requiresWear: ring || cloak, keepOnLongRest: ring, endsOn: ring ? [] : ["shortRest"], endsOnOffense: !ring && !cloak };
  }

  function canWearInvisibleItem(uid, itemId) {
    const entry = globalScope.Inventory?.getEntry(uid);
    return entry?.magic?.id === itemId && globalScope.isMagicItemEntryActive(entry, { wildShape: globalScope.TabletopMode.getWildShapeEquipmentWear() });
  }

  async function useInvisibleItem(uid, itemId, spend) {
    const rule = globalScope.MagicItemCatalog.get(itemId);
    const result = await globalScope.runCraftedInventoryTransaction(() => {
      const entry = globalScope.Inventory.getEntry(uid);
      if (!rule?.invisibility || entry?.magic?.id !== itemId || !entry.quantity || isCharacterIncapacitated()
        || (!rule.consumable && !canWearInvisibleItem(uid, itemId))) return { ok: false, message: "現在無法使用這件物品。" };
      const states = session.combatState.activeStates;
      let id = "item:" + itemId + ":" + uid;
      if (rule.consumable) {
        let index = 1;
        while (states.some(item => item.id === id + ":" + index)) index++;
        id += ":" + index;
      }
      const previous = states.find(record => record.id === id);
      if (!previous && states.length >= ACTIVE_STATE_LIMIT) return { ok: false, message: "狀態已滿，請先結束一個狀態。" };
      const paid = spend();
      if (paid == null) return { ok: false };
      const dust = rule.invisibility === "dust";
      const roll = dust && globalScope.DiceRoller?.isEnabled() && globalScope.DiceRoller.rollExpression("2d4", { label: "無蹤粉持續分鐘", notify: false });
      const choices = roll && { duration: "minutes-" + roll.total };
      if (!previous) session.combatState.activeStates.push({ id, ...(choices && { choices }) });
      session.undoSnapshot = null;
      const message = rule.name + "生效，你已隱形。" + (dust ? roll ? "持續 " + roll.total + " 分鐘。" : "請擲 2d4 決定分鐘數。" : "");
      markStateChanged(message);
      return { ok: true, paid, message };
    }, { allowShare: true });
    if (!result.ok) globalScope.AppDialog.notify(result.message || "未能儲存，未使用物品。", { tone: "warning" });
    return result;
  }

  // 屏障的規模與保護對象在建立時決定。無法辨識對象的紀錄不能代玩家扣血或扣骰。
  function getWardStatus(ward, record) {
    const target = record?.choices?.["ward-target"];
    const total = Number(/^dice-([1-9]\d*)$/.exec(record?.choices?.["ward-dice"])?.[1]);
    if (!["self", "other"].includes(target) || !Number.isInteger(total) || total > ward.maximum) return null;
    const spent = record.used?.ward || 0;
    if (!spent && Object.keys(record.used || {}).length >= STATE_USAGE_LIMIT) return null;
    return { target, total, spent, remaining: Math.max(0, total - spent), sides: ward.sides,
      name: target === "self" ? "自己" : record.targetName || "他人" };
  }

  function getStateDefinitions() {
    const definitions = [];
    // 基本動作與靈巧動作沿用同一筆躲藏和舊存檔的察覺 DC。
    const hide = globalScope.TabletopRogue?.getHideDefinition();
    if (hide) definitions.push(hide);
    const druid = getClassEntry("druid", { blank: 0 });
    if (druid?.level >= 2) definitions.push({
      id: "druid-wild-shape", label: "荒野形態", activeLabel: "荒野形態中",
      owner: { kind: "class", classId: "druid", featureId: "druid-wild-shape" }, derived: true,
      blocksCasting: isWildShapeCastingBlocked()
    });
    for (const { classId, subclassId, level } of getClassEntries({ blank: 0 })) {
      const features = globalScope.getClassFeatureRules?.(classId, subclassId) || [];
      for (const feature of features) {
        if (!feature.id || feature.level > level || feature.userFeature || feature.id.startsWith("user-sc-")) continue;
        const owner = { kind: feature.subclass ? "subclass" : "class", classId, featureId: feature.id };
        if (feature.surgeTable) {
          for (const [tableKey, item] of Object.entries(feature.surgeTable.states)) {
            if (!session.combatState.activeStates.some(record => record.id === item.id)) continue;
            const sizes = ["微型", "小型", "中型", "大型", "巨型", "超巨型"];
            const size = item.sizeStep && sizes.indexOf(globalScope.getCharacterSize?.());
            definitions.push({ ...item, owner, tableKey, hideWhenInactive: true, activeLabel: item.label,
              summary: item.sizeStep && size >= 0 ? "目前為" + sizes[Math.min(size + item.sizeStep, sizes.length - 1)] + "。" : item.summary });
          }
        }
        for (const part of feature.parts || []) {
          if (part.state) definitions.push({ ...part.state, id: part.id, activeLabel: part.name + "中", owner });
        }
        // 選擇取得施法資格之後，仍須實際施放。無須專注的限時效果另計時，不隨取得來源一起解除。
        for (const choice of feature.stateChoice?.choices || []) {
          if (!choice.castSpell) continue;
          const spell = globalScope.SpellCatalog.getSpell(choice.castSpell);
          if (!spell || globalScope.SpellCatalog.isConcentration(spell)) continue;
          const duration = globalScope.SpellCatalog.getCastTraits(spell).duration;
          const minutes = duration?.minutes || duration?.hours * 60;
          if (!minutes) continue;
          const id = choice.castSpellKey;
          const time = minutes * (getActiveStateRecord(id)?.choices?.duration === "extended" ? 2 : 1);
          const text = time % 60 ? time + " 分鐘" : time / 60 + " 小時";
          definitions.push({ id, owner, label: spell.nameZh, activeLabel: spell.nameZh + "中", hideWhenInactive: true,
            grantedSpell: spell.spellId, endsOn: time <= 60 ? ["shortRest"] : [], duration: "持續 " + text,
            summary: feature.name + "，持續 " + text + "。" });
        }
        for (const spell of feature.spells || []) {
          const free = (spell.level ?? feature.level) <= level && (spell.concentrationFree?.fromLevel ?? 1) <= level && spell.concentrationFree;
          if (free) {
            const label = globalScope.SpellCatalog.getSpell(spell.id)?.nameZh || spell.id;
            definitions.push({
              id: free.stateId, label, activeLabel: label + "中", owner, hideWhenInactive: true, grantedSpell: spell.id, endsOn: ["shortRest"],
              // 延效法術的結果記在這次施法的選擇裡。
              get duration() {
                const extended = getActiveStateRecord(free.stateId)?.choices?.duration === "extended";
                return `持續 ${free.durationMinutes * (extended ? 2 : 1)} 分鐘`;
              },
              summary: `${free.label || feature.name}，無須專注。`
            });
          }
          if (!spell.stateId || spell.level > level) continue;
          const label = globalScope.SpellCatalog.getSpell(spell.id)?.nameZh || spell.id;
          definitions.push({
            id: spell.stateId, label, activeLabel: label + "中", owner, hideWhenInactive: true,
            grantedSpell: spell.id, endsOn: spell.endsOn, duration: `持續 ${spell.durationMinutes} 分鐘`,
            get summary() {
              const onSelf = getActiveStateRecord(spell.stateId)?.choices?.[EFFECT_TARGET] === "self";
              // 免專注的時限另由狀態卡列出。
              return [`${feature.name}，無須專注。`, spell.castNote, onSelf && getSelfSpellNote(spell.id).replace(/最長[^。]*。$/u, "")].filter(Boolean).join("\n");
            }
          });
        }
        if (!feature.state || feature.id === "rogue-cunning-action") continue;
        const state = globalScope.TabletopTrickster?.handState(feature) || globalScope.RogueActions?.state(feature, getActiveStateRecord) || feature.state;
        const wardStatus = state.ward && getWardStatus(state.ward, getActiveStateRecord(feature.id));
        // 同時施放的多道幻術各有自己的物體。成真後的一分鐘獨立於原法術。
        if (feature.id === objectState()) {
          for (const record of session.combatState.activeStates) {
            if (!globalScope.TabletopWizard?.isObjectState?.(record.id)) continue;
            const pending = record.choices?.phase === "pending";
            definitions.push({ ...state, id: record.id, owner, activeLabel: record.form + (pending ? "・待成真" : "・已成真"),
              ...(pending && record.choices.lasting ? { endsOn: [], keepOnLongRest: record.choices.lasting === "long" } : {}),
              duration: pending ? "原法術結束時失效" : state.duration,
              summary: pending ? "原法術仍在持續時，可在自己回合用附贈動作化為實體。" : state.summary });
          }
        }
        const sacred = feature.id === SACRED_WEAPON_ID && session.combatState.activeStates.find(entry => entry.id === feature.id);
        const benefits = features.filter(item => item.level <= level && item.stateBenefit?.state === feature.id)
          .map(item => ({ ...item.stateBenefit, id: item.id, name: item.name,
            healingOnEnd: item.stateBenefit.healingOnEnd === "level" ? level : 0,
            temporaryHp: item.stateBenefit.temporaryHp === "level" ? level : 0 }));
        const levelOverride = field => state[field]?.reduce((current, entry) =>
          entry.level <= level && (!current || entry.level > current.level) ? entry : current, null);
        definitions.push({
          ...state, id: feature.id, benefits, ...(wardStatus && { wardStatus }),
          get activeLabel() { return sacred ? sacredWeaponLabel(sacred)
            : wardStatus ? `${wardStatus.target === "self" ? "自己" : "他人"}・剩 ${wardStatus.remaining}d${wardStatus.sides}`
            : state.activeLabel || state.label + "中"; },
          ...(sacred && !sacred.weapon && { restartLabel: "指定武器" }),
          hideWhenInactive: Boolean(state.hideWhenInactive || state.start?.withState),
          owner,
          endsOn: levelOverride("endsOnByLevel")?.endsOn || state.endsOn || [],
          duration: levelOverride("durationByLevel")?.duration || state.duration,
          // 只有顯示狀態卡才讀有效屬性，避免在判斷狀態是否生效時又查詢效果來源。
          get summary() {
            if (feature.id === "rogue-steady-aim" && getActiveStateRecord(feature.id)?.used?.attack) {
              return state.usedSummary || "已進行攻擊檢定。速度仍為 0，回合結束時請解除。";
            }
            let context;
            const record = state.targetLabel && getActiveStateRecord(feature.id);
            // 早期的連結將對象記在 form。只在讀取時相容，不改寫缺包角色的原始紀錄。
            const target = record && (record.targetName || record.form);
            return (target ? state.targetLabel + "　" + target + "\n" : "") + (state.summary || "").replace(/\{([a-z][a-z0-9]*)\}/gi, (match, key) => {
              if (key === "resistances") return globalScope.getClassResistances(classId, level)
                .map(type => globalScope.getDamageTypeLabel(type) + "傷害").join("、") || "所選地貌的傷害";
              context ??= globalScope.ActionPanel?.getClassValueContext?.(classId) ?? { level };
              return globalScope.getClassValueText?.(classId, key, context) ?? match;
            });
          }
        });
      }
    }
    for (const definition of globalScope.UserContent?.getStateDefinitions?.() || []) {
      if (!definition.ward) { definitions.push(definition); continue; }
      // 已建立的護盾保留當次骰面與數量，後來的屬性變化只影響下一次啟用。
      const record = getActiveStateRecord(definition.id);
      const sides = Number(/^d-(4|6|8|10|12|20)$/.exec(record?.choices?.["ward-die"])?.[1]);
      const wardStatus = getWardStatus({ maximum: 20, sides: sides || definition.ward.sides }, record);
      definitions.push(wardStatus ? { ...definition, wardStatus,
        activeLabel: definition.label + "・" + wardStatus.name + "・剩 " + wardStatus.remaining + "d" + wardStatus.sides } : definition);
    }
    for (const { id, choices } of session.combatState.activeStates) {
      if (id.startsWith("item:")) {
        const item = invisibleItemState(id, choices);
        if (item) definitions.push(item);
      }
      if (id.startsWith("ws:") && !definitions.some(definition => definition.id === id)) {
        definitions.push({ id, label: "找不到自訂效果", activeLabel: "找不到自訂效果", tone: "warning", keepOnLongRest: true, hideWhenInactive: true,
          summary: "找不到提供這個效果的房規。效果已暫停，可手動結束或從備份加回房規。", start: {} });
      }
    }
    if (globalScope.TabletopPolymorph?.definition) definitions.push(globalScope.TabletopPolymorph.definition);
    if (globalScope.TabletopPaladin) definitions.push(...globalScope.TabletopPaladin.spellStates);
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
      return definition.benefits.filter(item => item[kind] && (!item[kind].reaction || !isCharacterIncapacitated())).map(item => {
        const spec = item[kind];
        const progression = spec.progression && globalScope.getClassProgressionValue(classId, spec.progression, level);
        const scalesDie = kind === "turnDamage" && spec.progression;
        const rule = scalesDie ? { ...spec, die: progression } : spec;
        const used = !rule.reaction && Boolean(record.used?.[item.id]);
        const bonus = scalesDie || rule.reaction ? 0 : progression ?? Math.floor(level / rule.levelDivisor);
        return { id: item.id, name: rule.label || item.name, classId, rule, bonus, used, state: record.id,
          summary: globalScope.ActionPanel?.getClassOverviewDescription?.(classId, item.id),
          available: rule.reaction || (!used && Object.keys(record.used || {}).length < STATE_USAGE_LIMIT),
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
          label: feature.stateChoice.label || feature.name,
          choices: feature.stateChoice.choices.map(choice => choice.grantsFromLevel > level ? { ...choice, grants: undefined } : choice),
          tabletopOnly: feature.stateChoice.tabletopOnly,
          pointsPerChoice: feature.stateChoice.pointsPerChoice,
          changeOn: level >= (feature.stateChoice.changeFromLevel || feature.level) ? feature.stateChoice.changeOn : undefined })));
  }

  function getActiveStateChoices(states) {
    return session.combatState.activeStates.flatMap(record => {
      // 計算荒野形態的施法限制時只讀該狀態，避免從其他選擇重新進入狀態定義。
      if (!record.choices || (states && !states.includes(record.id)) || !isStateActive(record.id)) return [];
      return getStateChoiceGroups(record.id).flatMap(group => {
        return group.choices.filter(item => item.id === record.choices[group.pointsPerChoice ? group.id + "-" + item.id : group.id])
          .map(choice => ({
            state: record.id, choice, changeOn: group.changeOn, tabletopOnly: group.tabletopOnly,
            source: { kind: group.kind, classId: group.classId, id: group.id,
              label: group.pointsPerChoice ? choice.name : group.label + "・" + choice.name, builtin: true },
            enabled: !choice.unarmored || canApplyMageArmor()
          }));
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

  function isPaladinAuraSource({ source }) {
    return source.builtin && (source.id === "paladin-aura-of-devotion" || source.id === "paladin-aura-of-courage");
  }

  function getEffectSources(states) {
    const active = states || getActiveStateIds();
    let sources = globalScope.getActiveEffectSources?.({ states: active }) || [];
    if (active.includes("rogue-cunning-action") && !sources.some(entry => entry.state === "rogue-cunning-action")) {
      const hide = globalScope.TabletopRogue.getHideDefinition();
      sources.push({ source: { kind: "action", id: hide.id, label: hide.label }, state: hide.id, effects: hide.grants, picks: {}, masteries: [] });
    }
    for (const id of active) {
      if (!id.startsWith("item:")) continue;
      const item = invisibleItemState(id);
      if (item) sources.push({ source: { kind: "item", id: item.itemId, label: item.label }, state: id, effects: { conditions: ["invisible"] },
        endsOnOffense: item.endsOnOffense, picks: {}, masteries: [] });
    }
    const rangerEffect = globalScope.TabletopRanger?.getStrikeEffect?.(active);
    if (rangerEffect) sources.push(rangerEffect);
    // 指定狀態的呼叫只問那幾個狀態給了什麼，不含法術增益。
    if (!states) sources = [...sources, ...getSelfSpellSources()];
    // 守護靈氣失能時不生效。只移除靈氣提供的免疫，保留手動狀態及其他來源。
    if (isCharacterIncapacitated()) sources = sources.filter(entry => !isPaladinAuraSource(entry));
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
    if (entry?.castWithChoice && isCharacterIncapacitated()) {
      const reason = "失能或死亡時不能施法。";
      return { blocked: true, id: entry.castWithChoice, reason, note: reason };
    }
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
    const shape = getShapeCastingBlocker(entry);
    if (shape) return shape;
    // 荒野夥伴的行動和法術卡共用施法限制，其他來源的「尋獲魔寵」不共用這筆消耗。
    if (entry?.sourceKey === "class-druid-wild-companion-find-familiar") {
      const { level, incapacitated, remaining, hasSpellSlot } = getDruidContext();
      const reason = level < 2 ? "德魯伊 2 級起可使用荒野夥伴。"
        : incapacitated ? "失能或死亡時不能使用此能力。"
          : !remaining && !hasSpellSlot ? "荒野形態和法術位都已用完。" : "";
      if (reason) return { blocked: true, id: "druid-wild-companion", reason, note: reason };
    }
    const grant = entry?.resourceKey && globalScope.getClassResourceSpellGrant?.(entry)?.resourceGrant;
    if (grant?.stateId) {
      const reason = grant.endsOn.includes("incapacitated") && isCharacterIncapacitated()
        ? "失能或死亡時不能使用此能力。"
        : active.size >= ACTIVE_STATE_LIMIT && !recastSpellStates(grant.id).length
          ? "同時生效的狀態已達上限。請先結束一個狀態。" : "";
      if (reason) return { blocked: true, id: grant.stateId, reason, note: reason };
    }
    return { blocked: false, reason: "", note: "" };
  }

  // 與專注法術共用同一格。前綴區分消耗專注的能力與它同時施放的法術。
  function getConcentrationState(id = session.combatState.concentrationSpellId) {
    if (!id?.startsWith("state:")) return null;
    return getStateDefinitions().find(item => item.concentration && item.id === id.slice(6)) || null;
  }

  function getStateStartDetails(id, options = {}) {
    const definitions = getStateDefinitions();
    const definition = definitions.find(item => item.id === id);
    const fail = message => ({ ok: false, message, definition });
    if (!definition || definition.derived || definition.grantedSpell) return fail("這項能力目前無法啟動。");
    if (definition.start?.unavailable) return fail(definition.start.unavailable);
    if (definition.start?.withState) return fail("這項能力只能在啟動指定狀態時一併使用。");
    if (definition.while && !isStateActive(definition.while)) {
      return fail("請先啟動" + activeStateLabels.get(definition.while) + "。");
    }
    if (definition.owner?.kind === "user-race" && getDruidForm()) return fail("荒野形態期間不能啟動種族特質。");
    if (id === objectState() && !options.object) return fail("請在施法時指定物體。");
    const previous = session.combatState.activeStates.find(entry => entry.id === id);
    if (previous && !definition.reapply && !definition.restart) return fail(definition.activeLabel + "。");
    if (!previous && session.combatState.activeStates.length >= ACTIVE_STATE_LIMIT) return fail("同時生效的狀態已達上限。請先結束一個狀態。");
    const bindLegacyWeapon = id === SACRED_WEAPON_ID && previous && !previous.weapon;
    const startLabel = bindLegacyWeapon ? definition.restartLabel : definition.startLabel || "啟動" + definition.label;
    const forcedForm = id === POLYMORPH_STATE_ID && (options.by === "other" || options.concentrationFree);
    if (definition.owner?.kind !== "user-work" && !forcedForm && isCharacterIncapacitated()
        && !globalScope.TabletopRanger?.isPassiveState?.(id))
      return fail("失能時不能" + startLabel + "。");
    if (definition.start?.requires?.includes("notHeavyArmor") && isWearingHeavyArmor())
      return fail("穿著重甲時不能" + startLabel + "。請先卸下重甲。");
    if (definition.castSpell) {
      const blocker = getCastingBlocker();
      if (blocker.blocked) return fail(blocker.reason);
      if (!globalScope.SpellCatalog?.getSpell(definition.castSpell.id)) return fail("找不到啟動所需的法術。");
    }

    let resourceOption = definition.start?.resource && !bindLegacyWeapon
      ? { resourceKey: definition.start.resource, resourceCost: definition.start.cost, label: definition.start.resourceLabel || definition.label,
        ...(["user-class", "user-subclass"].includes(definition.owner?.kind) ? { userFeature: definition.owner.featureId } : {}) }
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
    if (definition.ward && !resource?.points) return fail("找不到建立屏障所需的點數。");
    if (resource && resource.remaining < resource.cost) {
      const unit = resource.points ? "點" : "次";
      const recovery = [];
      if (resource.recovery?.shortRest === "all") recovery.push("短休後全部恢復");
      else if (resource.recovery?.shortRest > 0) recovery.push("短休後恢復 " + resource.recovery.shortRest + " " + unit);
      if (resource.recovery?.longRest === "all") recovery.push("長休後全部恢復");
      else if (resource.recovery?.longRest > 0) recovery.push("長休後恢復 " + resource.recovery.longRest + " " + unit);
      return { ...fail(resource.label + (resource.remaining ? "不足。" : (resource.points ? "用完了。" : "次數用完了。"))
        + (recovery.length ? recovery.join("，") + "。" : "")), resource, resourceOption };
    }

    let data = null;
    if (id === POLYMORPH_STATE_ID) {
      data = globalScope.TabletopPolymorph?.validateStart(options);
      if (!data?.ok) return fail(data?.message || "目前不能變形。");
    }
    const concentration = definition.endsConcentration || definition.concentration ? session.combatState.concentrationSpellId : "";
    const spellName = concentration
      ? getConcentrationState(concentration)?.label || globalScope.SpellCatalog?.getDisplayName?.(concentration) || concentration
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
    const endsOwnPolymorph = concentration === "polymorph" && globalScope.TabletopPolymorph?.needsConcentration(polymorph);
    const currentHp = session.combatState.temporaryHp;
    const hpChoice = currentHp && !endsOwnPolymorph && (benefits.some(item => item.temporaryHp) || data?.record.choices?.concentration === "free")
      ? { current: currentHp, fromPolymorph: Boolean(polymorph && polymorph.choices?.["temporary-hp"] !== "replaced") }
      : null;
    const hasGrantPreview = ["user-class", "user-subclass", "user-feat", "user-race", "user-work"].includes(definition.owner?.kind);
    const stateGrants = hasGrantPreview ? getEffectSources([id]).filter(entry => entry.state === id) : [];
    const preview = hasGrantPreview ? {
      blocksCasting: definition.blocksCasting === true,
      effects: globalScope.UserContent?.formatStateGrantSummary?.(stateGrants) || []
    } : null;
    const groups = getStateChoiceGroups(id);
    if (id === SACRED_WEAPON_ID) {
      const weapons = sacredWeaponChoices();
      if (!weapons.length) return { ...fail("請先持用一把近戰武器。"), resource, resourceOption };
      groups.push({ id: "weapon", label: "要祝聖的近戰武器", choices: weapons });
    }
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
    const targetSave = definition.targetLabel && globalScope.TabletopWarlock?.patron?.targetSave(id);
    const token = JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id, id, previous, companions, groups, benefits, targetSave, definition.ward, startLabel, resource?.key, resource?.label, resource?.points, resource?.remaining, resource?.cost, concentration,
      conditions, temporaryHp, currentHp, endsOwnPolymorph, hpChoice, data?.record, preview, stateGrants.map(({ source, effects }) => [source.id, effects])]);
    return { ok: true, groups, companions, definition, targetSave, reapplying: Boolean(previous), resourceOption, resource, startLabel, spellName, conditions, temporaryHp, endsOwnPolymorph, hpChoice, data, preview, token };
  }

  // 改用其他來源的臨時 HP 時，先確認能在變形術上保留識別，扣費或建立復原快照後才寫入。
  function prepareTemporaryHpReplacement() {
    const record = session.combatState.activeStates.find(entry => entry.id === POLYMORPH_STATE_ID);
    if (!record || record.choices?.["temporary-hp"] === "replaced") return () => {};
    if (Object.keys(record.choices || {}).length >= STATE_CHOICE_LIMIT) return null;
    return () => { record.choices = { ...record.choices, "temporary-hp": "replaced" }; };
  }

  function startState(id, options = {}) {
    const details = getStateStartDetails(id, options);
    if (!details.ok) return { ok: false, message: details.message };
    if (options.token !== undefined && options.token !== details.token)
      return { ok: false, message: "角色狀態已變更，請重新開啟確認視窗。" };
    const { resourceOption, startLabel, spellName, conditions, temporaryHp, hpChoice, data } = details;
    const takeNewHp = hpChoice ? !(options.keepTemporaryHp ?? (hpChoice.current >= temporaryHp))
      : temporaryHp > 0 && (details.endsOwnPolymorph || temporaryHp > session.combatState.temporaryHp);
    const replaceHp = takeNewHp && hpChoice?.fromPolymorph ? prepareTemporaryHpReplacement() : undefined;
    if (replaceHp === null) {
      return { ok: false, message: "無法改用新的臨時 HP。這次未啟動能力，也沒有消耗次數。" };
    }
    const choices = {};
    const ward = details.definition.ward;
    if (ward) {
      const { wardTarget, wardDice } = options;
      if (!["self", "other"].includes(wardTarget) || !details.resource?.points || !Number.isInteger(wardDice)
        || wardDice < 1 || wardDice > Math.min(ward.maximum, details.resource.remaining)) {
        return { ok: false, message: "請重新確認保護對象和消耗點數。" };
      }
      resourceOption.resourceCost = wardDice;
      choices["ward-target"] = wardTarget;
      choices["ward-dice"] = "dice-" + wardDice;
      if (resourceOption.userFeature) choices["ward-die"] = "d-" + ward.sides;
    }
    const targetName = (!ward || options.wardTarget === "other") && details.definition.targetLabel && typeof options.targetName === "string" && options.targetName.trim();
    if (details.definition.requireTarget && !targetName) return { ok: false, message: "請填寫連結對象。" };
    if (targetName && targetName.length > 60) return { ok: false, message: "對象名稱請限 60 字以內。" };
    if (options.targetSave) {
      if (!details.targetSave || !["failed", "saved"].includes(options.targetSave)) return { ok: false, message: "請重新確認目標豁免。" };
      choices.save = options.targetSave;
    }
    let weapon;
    for (const group of details.groups) {
      if (group.pointsPerChoice) {
        const selected = options.choices?.[group.id];
        if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length
          || !selected.every(key => group.choices.some(choice => choice.id === key)) || !details.resource?.points
          || selected.length > details.resource.remaining) return { ok: false, message: "請依剩餘點數重新選擇。" };
        resourceOption.resourceCost = selected.length;
        for (const key of selected) choices[group.id + "-" + key] = key;
        continue;
      }
      const value = options.choices?.[group.id] ?? (group.choices.length === 1 && group.choices[0].weapon ? group.choices[0].id : null);
      const selected = group.choices.find(choice => choice.id === value);
      if (!selected) return { ok: false, message: "請選擇「" + group.label + "」。" };
      if (selected.resourceCost) {
        if (details.resource?.kind !== "stored" || details.resource.remaining < selected.resourceCost) {
          return { ok: false, message: "剩餘次數不足，請重新選擇。" };
        }
        resourceOption.stateChoiceCost = selected.resourceCost;
      }
      if (selected.weapon) weapon = selected.weapon;
      else choices[group.id] = value;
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
      || session.combatState.activeStates.length + (details.reapplying ? 0 : 1) + selected.length > ACTIVE_STATE_LIMIT) {
      return { ok: false, message: "無法一併啟動所選狀態。請重新確認可用次數與狀態上限。" };
    }
    const previousUsage = session.combatState.builtInResourceUsage;
    const remaining = resourceOption && globalScope.TabletopActions?.consumeActionResource(resourceOption, { deferUpdate: true });
    const saveCost = choices.save && details.targetSave?.resourceKey;
    if ((resourceOption && !remaining)
      || (saveCost && !globalScope.TabletopActions?.consumeActionResource({ resourceKey: saveCost }, { deferUpdate: true }))
      || selected.some(({ pool }) =>
      !setBuiltInResourceSpent(pool.key, getBuiltInResourceSpent(pool.key) + 1, pool.maximum, { silent: true }))) {
      session.combatState.builtInResourceUsage = previousUsage;
      if (remaining?.changedControl) remaining.changedControl.checked = false;
      return { ok: false, message: "剩餘資源已變更，請重新開啟確認視窗。" };
    }
    if (details.definition.concentration) setConcentrationSpellId("state:" + id, "", { silent: true });
    else if (spellName) setConcentrationSpellId("", "", { silent: true });
    // 先清掉變形術剩餘的臨時 HP，避免稍後同步狀態時連新取得的也一起清掉。
    if (details.endsOwnPolymorph) removeStateRecord(POLYMORPH_STATE_ID);
    // 變形術仍在，但玩家改用新來源。記在變形術上，讓新狀態先結束或存讀後也能分辨。
    replaceHp?.();
    if (data && globalScope.TabletopPolymorph.needsConcentration(data.record)) setConcentrationSpellId("polymorph", "", { silent: true });
    if (data && hpChoice && !takeNewHp) data.record.choices["temporary-hp"] = "replaced";
    if (details.reapplying) removeStateRecord(id);
    if (weapon?.weaponUid) globalScope.Inventory.retainHeldWeaponIdentity(weapon.weaponUid);
    if (id === objectState()) {
      // 狀態的流水號僅供同名物體各自結束，不使用物體名稱當識別碼。
      let index = 1;
      while (session.combatState.activeStates.some(item => item.id === objectState() + ":" + index)) index++;
      session.combatState.activeStates.push({ id: objectState() + ":" + index, form: options.object, choices: options.objectChoices });
    } else session.combatState.activeStates.push(data?.record || { id, ...(targetName ? { targetName } : {}), ...(weapon ? { weapon } : {}), ...(Object.keys(choices).length ? { choices } : {}),
      ...(Object.keys(used).length ? { used } : {}) });
    for (const item of selected) session.combatState.activeStates.push({ id: item.id });
    if (conditions.length) {
      const immune = new Set(conditions.map(item => item.id));
      updateActiveConditions(session.combatState.activeConditions.filter(key => !immune.has(key)));
    }
    if (takeNewHp) session.combatState.temporaryHp = temporaryHp;
    session.undoSnapshot = null;
    if (remaining?.changedControl) dispatchCanonicalCastUpdate(remaining.changedControl);
    const picks = details.groups.filter(group => group.pointsPerChoice)
      .flatMap(group => group.choices.filter(choice => choices[group.id + "-" + choice.id]).map(choice => choice.name));
    const message = (picks.length ? "已套用" + picks.join("、") : "已" + startLabel) + (remaining ? "，" + remaining.label + "剩餘 " + remaining.remaining + "／" + remaining.maximum : "") + "。"
      + (details.definition.benefits?.some(item => item.temporaryHp) ? `目前有 ${session.combatState.temporaryHp} 點臨時 HP。` : "")
      + (details.definition.benefits || []).filter(item => used[item.id]).map(item => "已使用" + item.once.label + "。").join("")
      + selected.map(item => "已啟動" + item.label + "。").join("")
      + (spellName ? spellName + "的專注結束。" : "")
      + (details.endsOwnPolymorph ? "已解除變形。" : "")
      + (conditions.length ? conditions.map(item => item.label).join("、") + "已解除。" : "")
      + (id === "barbarian-rage" ? globalScope.TabletopBarbarian?.getRageStartNote() || "" : "");
    markStateChanged(message);
    if (data?.record.by !== "self" && !options.casting && !options.silent) globalScope.AppDialog?.notify(message);
    return { ok: true, message };
  }

  function recastSpellStates(spellId) {
    const active = session.combatState.activeStates;
    return active.length ? getStateDefinitions().filter(item => item.grantedSpell === spellId
      && item.endsOn.includes("recast") && active.some(record => record.id === item.id)) : [];
  }

  // 同名法術的重施只結束明訂會結束的狀態。新狀態與資源一起更新，不占用專注。
  function endRecastSpellStates(spellId, { silent = false } = {}) {
    const ending = recastSpellStates(spellId);
    if (!ending.length) return;
    for (const state of ending) removeStateRecord(state.id);
    session.undoSnapshot = null;
    if (!silent) markStateChanged();
  }

  function commitGrantedSpellState(spell, spend) {
    if (!getStateDefinitions().some(item => item.id === spell.stateId && item.grantedSpell === spell.id)) return false;
    if (!spend({ silent: true })) return false;
    endRecastSpellStates(spell.id, { silent: true });
    session.combatState.activeStates.push({ id: spell.stateId });
    session.undoSnapshot = null;
    markStateChanged();
    return true;
  }

  // 確認施法前重查資格與容量，保留原本同一筆免專注狀態的名額。
  function canRecordGrantedSpellState(id, spellId) {
    return getStateDefinitions().some(item => item.id === id && item.grantedSpell === spellId)
      && (session.combatState.activeStates.length < ACTIVE_STATE_LIMIT || Boolean(getActiveStateRecord(id)));
  }

  // 施法資源已扣妥，只記下免專注的這次施法。同一筆再次施放時以新的選擇取代。
  function recordGrantedSpellState(id, spellId, choices) {
    if (!canRecordGrantedSpellState(id, spellId)) return { ok: false, replaced: false };
    const replaced = removeStateRecord(id);
    session.combatState.activeStates.push({ id, choices: { ...choices } });
    session.undoSnapshot = null;
    markStateChanged();
    return { ok: true, replaced };
  }

  // 表內可能一次給予多個狀態。先驗證整組與容量，再一併取代同一來源的舊效果。
  function applyTableStates(featureId, keys) {
    const rule = getClassEntries({ blank: 0 }).flatMap(({ classId, subclassId, level }) =>
      (globalScope.getClassFeatureRules?.(classId, subclassId) || []).filter(item => item.id === featureId && level >= item.level))[0];
    const states = rule?.surgeTable?.states;
    if (!states || !keys.length || keys.some(key => !Object.prototype.hasOwnProperty.call(states, key))) return false;
    const ids = new Set(keys.map(key => states[key].id));
    const active = session.combatState.activeStates.filter(record => !ids.has(record.id));
    if (active.length + ids.size > ACTIVE_STATE_LIMIT) return false;
    session.undoSnapshot = null;
    session.combatState.activeStates = active.concat([...ids].map(id => ({ id })));
    synchronizeActiveStates();
    markStateChanged();
    return true;
  }

  function removeStateRecord(id) {
    const record = session.combatState.activeStates.find(entry => entry.id === id);
    if (!record) return false;
    // while 的效果跟隨主狀態結束。withState 僅一起啟動，之後仍各自計時。
    const children = getStateDefinitions().filter(item => item.while === id).map(item => item.id);
    session.combatState.activeStates = session.combatState.activeStates.filter(entry => entry.id !== id && !children.includes(entry.id));
    if (session.combatState.concentrationSpellId === "state:" + id) setConcentrationSpellId("", "", { silent: true });
    if (id === POLYMORPH_STATE_ID) {
      if (record.choices?.["temporary-hp"] !== "replaced") session.combatState.temporaryHp = 0;
      if (globalScope.TabletopPolymorph?.needsConcentration(record) && session.combatState.concentrationSpellId === "polymorph") setConcentrationSpellId("", "", { silent: true });
    }
    return true;
  }

  // silent：結果視窗已經寫出結束原因，不再跳提示。
  function endState(id, reason = "", { silent = false } = {}) {
    const mode = globalScope.TabletopMode;
    const grantsInvisibility = !silent && mode.isInvisible()
      && getEffectSources([id]).some(entry => entry.state === id && entry.effects.conditions?.includes("invisible"));
    if (!removeStateRecord(id)) return { ok: false, message: "這個狀態已經結束。" };
    session.undoSnapshot = null;
    const label = activeStateLabels.get(id) || "狀態";
    const ended = reason || (id.startsWith("ws:") ? `已關閉「${label}」。` : label + "結束。");
    const message = grantsInvisibility && mode.isInvisible() ? ended + mode.remainingInvisibility() : ended;
    markStateChanged(message);
    if (!silent) globalScope.AppDialog?.notify(message, reason ? { tone: "warning" } : {});
    return { ok: true, message };
  }

  // 休息時結束的法術。短休 1 小時已超過虔誠護盾與祝福術的時限，長休會結束所有專注。
  // HP 由休息流程最後一起更新，這裡只清除紀錄。
  function getSelfSpellsEndingAtRest(kind) {
    const { concentrationSpellId: spellId, concentrationCast, activeStates } = session.combatState;
    // 隱形結束後，誤導假象的分身仍有時限。延效後可超過一小時的法術由玩家決定何時結束。
    const invisibleSpell = getSelfSpellRule(spellId)?.invisibility;
    const endsAfterHour = (invisibleSpell || concentrationCast?.onSelf)
      && !(concentrationCast?.extended && globalScope.SpellCatalog.getCastTraits(spellId)?.duration?.hours);
    // 能力與自己的變形跟著狀態列出，其他專注法術在這裡點名。
    const ends = kind === "longRest" ? spellId && !spellId.startsWith("state:")
      && !(spellId === "polymorph" && activeStates.some(record => record.id === POLYMORPH_STATE_ID && globalScope.TabletopPolymorph?.needsConcentration(record)))
      : kind === "shortRest" && endsAfterHour;
    const concentration = ends ? [{ id: "spell:" + spellId, concentration: true,
      label: globalScope.SpellCatalog?.getSpell(spellId)?.nameZh || globalScope.SpellCatalog?.getMissingSpellLabel?.(spellId) || spellId,
      endAtRest: () => setConcentrationSpellId("", "", { silent: true }) }] : [];
    if (kind !== "longRest") return concentration;
    return [...concentration, ...[...getPersistentSpellEffects(), ...getSelfSpellEffects()].filter(effect => effect.active).map(({ spellId, name, stateKey }) => ({
      id: "spell:" + spellId, label: name, endAtRest: () => { session.combatState[stateKey] = stateKey === "aidBonus" ? 0 : false; }
    }))];
  }

  // 缺少子職資料時，無法得知狀態的期限。同步及休息都先保留原紀錄，不讓它生效。
  function isMissingSubclassState(id) {
    return globalScope.getMissingSubclassSources?.().some(({ classId }) => {
      if (!id.startsWith(classId + "-")) return false;
      const rule = globalScope.getClassRules(classId);
      return rule && ![rule, ...rule.subclasses].some(owner =>
        owner.features.some(feature => (feature.state && feature.id === id)
          || feature.parts?.some(part => part.state && part.id === id)));
    });
  }

  function getStatesEndingAtRest(kind) {
    const definitions = new Map(getStateDefinitions().map(definition => [definition.id, definition]));
    const ending = definition => kind === "longRest" ? !definition?.keepOnLongRest : definition?.endsOn?.includes("shortRest");
    return session.combatState.activeStates.flatMap(({ id, choices }) => {
      const definition = definitions.get(id);
      if (!definition && isMissingSubclassState(id)) return [];
      const ends = ending(definition) || (definition?.while && ending(definitions.get(definition.while)))
        || (kind === "shortRest" && id === POLYMORPH_STATE_ID && choices?.concentration === "free");
      return ends ? [definition || { id, label: activeStateLabels.get(id) || "未識別狀態" }] : [];
    }).concat(getSelfSpellsEndingAtRest(kind));
  }

  function synchronizeActiveStates() {
    if (session.restoringState) return false;
    const { activeStates, concentrationSpellId } = session.combatState;
    const stateId = concentrationSpellId.startsWith("state:") ? concentrationSpellId.slice(6) : "";
    if (!activeStates.length && !stateId) return false;
    const definitions = new Map(getStateDefinitions().map(definition => [definition.id, definition]));
    const messages = [];
    // 僅清除確知已缺少對應狀態的能力專注，保留目前無法辨識的來源。
    const source = definitions.get(stateId);
    if (source?.concentration && !activeStates.some(record => record.id === stateId)) {
      setConcentrationSpellId("", "", { silent: true });
      messages.push("找不到" + source.label + "的啟用紀錄，專注結束。");
    }
    for (const record of session.combatState.activeStates) {
      if (!session.combatState.activeStates.includes(record)) continue;
      const definition = definitions.get(record.id);
      // 來源包暫缺時保留狀態，只有已知能力因改選或降級不再可用時才解除。
      if (!definition && record.id.startsWith("grant:") && !globalScope.getCharacterClassCatalog?.().some(rule =>
        [rule, ...rule.subclasses].some(owner => owner.features.some(feature =>
          feature.spells?.some(spell => spell.stateId === record.id || spell.concentrationFree?.stateId === record.id)
          || feature.stateChoice?.choices.some(choice => choice.castSpellKey === record.id))))) continue;
      if (!definition && isMissingSubclassState(record.id)) continue;
      const label = definition?.label || activeStateLabels.get(record.id) || record.id;
      let message = "";
      if (!definition || definition.derived) message = "角色沒有" + label + "這項能力了，" + label + "結束。";
      else if (definition.while && !isStateActive(definition.while)) message = label + "結束。";
      else if (definition.concentration && session.combatState.concentrationSpellId !== "state:" + record.id) message = "專注結束，" + label + "結束。";
      else if (globalScope.TabletopWizard?.isObjectState?.(record.id) && record.choices?.focus && !concentrationSpellId) message = "專注結束，無法再讓物體成真。";
      else if (record.id === POLYMORPH_STATE_ID) message = globalScope.TabletopPolymorph?.endReason(record, session.combatState);
      else if (definition.requiresWear && !canWearInvisibleItem(definition.uid, definition.itemId)) {
        message = label + "已卸下或失去同調，效果結束。";
      } else if (record.id === SACRED_WEAPON_ID && record.weapon && sacredWeaponDropped(record.weapon)) {
        message = "不再攜帶" + record.weapon.weaponName + "，" + label + "結束。";
      } else {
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
        if (reason) {
          message = stateEndMessages[reason] + "，" + label + "結束。";
          const healing = definition.benefits?.find(benefit => benefit.healingOnEnd);
          if (healing) message += globalScope.ActionPanel.getClassOverviewDescription(definition.owner.classId, healing.id);
        }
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
        const spell = getConcentrationState(spellId)?.label || globalScope.SpellCatalog?.getDisplayName?.(spellId) || spellId;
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

  // 專注中受傷後還沒擲的體質豁免，每次受傷各記一個難度。只留在這次開啟期間，不寫進存檔。
  // 記下當時的戰鬥狀態，載入其他角色或還原存檔後自動失效。
  let pendingSaves = { state: null, dcs: [] };

  function getConcentrationSaves() {
    return session.combatState.concentrationSpellId && pendingSaves.state === session.combatState ? pendingSaves.dcs : [];
  }

  function restoreConcentrationSaves(dcs) {
    pendingSaves = { state: session.combatState, dcs: [...dcs] };
  }

  function trackConcentrationDamage(message, amount) {
    if (!session.combatState.concentrationSpellId) return message;
    if (ignoresConcentrationDamage()) return appendConcentrationSaveReminder(message, amount);
    restoreConcentrationSaves([...getConcentrationSaves(), calculateConcentrationSaveDc(amount)]);
    return message;
  }

  // 擲過的豁免按「復原」也不再出現。沒有給總值時，表示玩家已自行擲完全部。
  function settleConcentrationSave(total = null) {
    const [dc, ...rest] = getConcentrationSaves();
    if (dc === undefined) return false;
    const saved = session.undoSnapshot?.concentrationSaves;
    restoreConcentrationSaves(total === null ? [] : rest);
    if (saved) session.undoSnapshot.concentrationSaves = total === null ? [] : saved.slice(1);
    markStateChanged(total === null ? "已自行擲完體質豁免。" : `體質豁免 ${total}，${describeConcentrationSave(total, dc)}。`,
      { attention: total !== null && total < dc });
    return true;
  }

  const describeConcentrationSave = (total, dc) => total >= dc ? `達到 ${dc}，繼續專注` : `低於 ${dc}，請按「停止專注」`;

  function getEndedConcentrations() {
    return session.combatState.endedConcentrations.map(entry => Object.freeze({ ...entry }));
  }

  function setConcentrationSpellId(spellId, message = "", { silent = false, cast, recast = false } = {}) {
    const normalizedId = normalizeConcentrationSpellId(spellId);
    const previousId = session.combatState.concentrationSpellId;
    const previousCast = session.combatState.concentrationCast;
    // 從其他來源或改對他人重施同名法術時，移除前次施法專屬的效果。
    if (!recast && previousId === normalizedId && !cast && !previousCast?.sourceKey && !previousCast?.onSelf) return false;
    // 之後另行開始或停止的專注，不再由先前的受傷復原帶回。
    if (session.undoSnapshot) {
      delete session.undoSnapshot.concentration;
      delete session.undoSnapshot.concentrationSaves;
    }
    restoreConcentrationSaves([]);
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
    if (previousId && (previousId !== normalizedId || recast)) {
      if (previousCast?.onCompanion) {
        globalScope.TabletopRanger?.endCompanionFocus?.(session.combatState);
        if (session.undoSnapshot) globalScope.TabletopRanger?.endCompanionFocus?.(session.undoSnapshot);
      }
      // 復原先前的 HP 變動也不能帶回已失去專注的待定物體。
      const keep = record => !globalScope.TabletopWizard?.isObjectState?.(record.id) || !record.choices?.focus;
      session.combatState.activeStates = session.combatState.activeStates.filter(keep);
      if (session.undoSnapshot) session.undoSnapshot.activeStates = session.undoSnapshot.activeStates.filter(keep);
    }
    session.combatState.concentrationSpellId = normalizedId;
    session.combatState.concentrationCast = normalizeConcentrationCast(cast, normalizedId);
    // 手動停止或換掉專注，和從狀態卡結束同樣不能被先前的 HP 復原撤銷。
    // 受傷失能則由 interruptIncapacitatedConcentration 處理，保留該次傷害的快照。
    if (previousId !== normalizedId && getConcentrationState(previousId) && removeStateRecord(previousId.slice(6))) {
      session.undoSnapshot = null;
    }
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
    mageArmorRule && { ...mageArmorRule, stateKey: "mageArmorActive", note: "AC", brief: `AC ${mageArmorRule.unarmoredBaseAc}＋敏捷`,
      summary: `AC＝${mageArmorRule.unarmoredBaseAc}＋敏捷調整值；持續 ${mageArmorRule.duration}，長休後自動結束；穿上護甲也會結束。` },
    barkskinRule && { ...barkskinRule, stateKey: "barkskinActive", note: `AC 至少 ${barkskinRule.acMinimum}`, brief: `AC 至少 ${barkskinRule.acMinimum}`,
      summary: `AC 不足 ${barkskinRule.acMinimum} 時視為 ${barkskinRule.acMinimum}；持續 ${barkskinRule.duration}，到期請手動解除，長休後自動結束。` },
    longstriderRule && { ...longstriderRule, stateKey: "longstriderActive", note: `速度 +${longstriderRule.speedBonus} 呎`, brief: `速度 +${longstriderRule.speedBonus} 呎`,
      summary: `速度增加 ${longstriderRule.speedBonus} 呎；持續 ${longstriderRule.duration}，到期請手動解除，長休後自動結束。` },
    shillelaghRule && { ...shillelaghRule, stateKey: "shillelaghActive", brief: "用施法屬性攻擊", selfOnly: true,
      weaponDamageTypeChoice: "shillelagh", summary: shillelaghSummary(shillelaghRule) }
  ].filter(Boolean).map(Object.freeze));

  // 對自己施放才生效的增益。虔誠護盾與祝福術跟著這次專注或免專注的狀態結束，不另存欄位。
  // 援助術與防死結界各有存檔欄位，長休時結束。對他人施放時由對方自行記錄。
  const EFFECT_TARGET = "effect-target";
  const getSelfSpellRule = spellId => globalScope.SpellCatalog?.getPersistentEffect?.(spellId);

  function isSpellOnSelf(spellId) {
    const { concentrationSpellId, concentrationCast, activeStates } = session.combatState;
    return (concentrationSpellId === spellId && concentrationCast?.onSelf === true)
      || activeStates.some(({ id, choices }) => choices?.[EFFECT_TARGET] === "self" && id.endsWith(":" + spellId));
  }

  // 隊友身上的虔誠護盾、祝福術由隊友自行記錄，停止專注時提醒通知。
  function getStopNote(spellId) {
    const rule = getSelfSpellRule(spellId);
    return rule?.invisibility === "untilOffense" || rule?.acBonus || rule?.attackSaveDie || rule?.turnTemporaryHp ? "隊友也有效果的話，請通知他們。" : "";
  }

  // 對自己施放的英雄氣概，每個自己的回合開始時可得的臨時 HP。用施法當時的調整值，回合由玩家判斷。
  function getTurnTemporaryHp(cast = session.combatState.concentrationCast) {
    const amount = cast?.onSelf && getSelfSpellRule(cast.spellId)?.turnTemporaryHp ? cast.numbers.modifier : 0;
    return amount > 0 ? { amount } : null;
  }

  // 專注卡與狀態卡列出的自身效果。
  function getSelfSpellNote(spellId) {
    const rule = getSelfSpellRule(spellId);
    if (rule?.invisibility) return rule.invisibility === "forDuration" ? "你已隱形，攻擊或施法後仍有效。"
      : "攻擊或施法後結束。其他傷害請點「隱形」確認。";
    if (rule?.acBonus) return `對自己生效：AC +${rule.acBonus}，已自動計入。最長 ${rule.duration}。`;
    if (rule?.attackSaveDie) return `對自己生效：攻擊檢定和豁免${blessingText(rule)}最長 ${rule.duration}。`;
    if (rule?.turnTemporaryHp) return `對自己生效：免疫恐慌，你的每個回合開始時獲得臨時 HP。最長 ${rule.duration}。`;
    return "";
  }

  // 擲骰停用時改提醒玩家自己加擲。
  const blessingText = rule => globalScope.DiceRoller?.isEnabled?.() ? `會自動加 ${rule.attackSaveDie}。` : `請多擲 ${rule.attackSaveDie} 加上去。`;

  function getSelfSpellSources() {
    const id = "shield-of-faith";
    const rule = getSelfSpellRule(id);
    const sources = rule && isSpellOnSelf(id) ? [{ source: { kind: "spell", id, label: rule.name, builtin: true }, state: "spell:" + id,
      effects: { acBonus: { value: rule.acBonus } }, picks: {}, masteries: [] }] : [];
    const { concentrationCast: cast, activeStates } = session.combatState;
    const add = (spellId, state, concentration) => {
      const effect = getSelfSpellRule(spellId);
      if (!effect?.invisibility) return;
      const source = { kind: "spell", id: spellId, label: effect.name, builtin: true };
      const duration = cast?.extended ? effect.duration.replace(/\d+/u, n => String(Number(n) * 2)) : effect.duration;
      const provider = concentration && { id: state, label: effect.name, cast, duration: "專注，最長 " + duration,
        endsOnOffense: effect.invisibility !== "forDuration", endLabel: effect.invisibility === "keepDouble" ? "結束隱形" : "停止專注" };
      sources.push({ state, source, provider, effects: { conditions: ["invisible"] }, picks: {}, masteries: [],
        endsOnOffense: effect.invisibility !== "forDuration" });
    };
    if (cast?.onSelf) add(cast.spellId, "spell:" + cast.spellId, true);
    for (const record of activeStates) {
      if (record.choices?.[EFFECT_TARGET] !== "self" || !record.id.startsWith("grant:")) continue;
      const definition = getStateDefinitions().find(item => item.id === record.id);
      if (definition?.grantedSpell) add(definition.grantedSpell, record.id, false);
    }
    return sources;
  }

  // 攻擊檢定與豁免要另外加擲的骰子。
  function getBlessing() {
    const rule = getSelfSpellRule("bless");
    if (!rule || session.onboardingSkillPreview || !isSpellOnSelf("bless")) return null;
    return Object.freeze({ sides: Number(rule.attackSaveDie.split("d")[1]), label: rule.name, formula: "+" + rule.attackSaveDie,
      note: `${rule.name}加 ${rule.attackSaveDie}`, reminder: blessingText(rule) });
  }

  const AID_BONUS_LIMIT = 40;
  function getSelfSpellEffects() {
    const { aidBonus, deathWardActive } = session.combatState;
    const aid = getSelfSpellRule("aid");
    const deathWard = getSelfSpellRule("death-ward");
    return [
      aid && { spellId: aid.spellId, name: aid.name, stateKey: "aidBonus", active: aidBonus > 0, end: endAid, brief: `HP +${aidBonus}`,
        summary: `目前 HP 和最大 HP 各 +${aidBonus}。持續 ${aid.duration}，長休後自動結束。` },
      deathWard && { spellId: deathWard.spellId, name: deathWard.name, stateKey: "deathWardActive", active: deathWardActive, end: () => setDeathWardActive(false),
        brief: `HP 降到 0 時改為 ${deathWard.zeroHpReplacement}`,
        summary: `HP 降到 0 時自動改為 ${deathWard.zeroHpReplacement}，只有 1 次。若擋下的是直接致死效果，請按「解除」。最長 ${deathWard.duration}。` }
    ].filter(Boolean);
  }

  function setDeathWardActive(active) {
    if (session.combatState.deathWardActive === active) return "";
    session.combatState.deathWardActive = active;
    const message = `已${active ? "啟用" : "解除"}${getSelfSpellRule("death-ward").name}。`;
    markStateChanged(message);
    return message;
  }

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
    const state = getConcentrationState();
    const { concentrationSpellId: spellId, concentrationCast: cast } = session.combatState;
    // 復原這次受傷時，原本的專注一起回來。狀態與自己的變形另由快照的狀態紀錄還原。
    if (!state && session.undoSnapshot) session.undoSnapshot.concentration = { spellId, cast };
    if (cast?.onCompanion) globalScope.TabletopRanger?.endCompanionFocus?.(session.combatState);
    session.combatState.concentrationSpellId = "";
    session.combatState.concentrationCast = null;
    if (state) removeStateRecord(state.id);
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
      // 卸下前核對實例。系列操作和分享頁都可能沒有掉落 UID，不能等到撿回時才比對同名武器。
      const hand = sacredWeaponHand(getActiveStateRecord(SACRED_WEAPON_ID)?.weapon);
      const dropped = session.restoringState ? null : globalScope.dropHeldEquipment?.() || null;
      if (dropped) session.combatState.droppedHands = normalizeDroppedHands(dropped.saved);
      if (hand && dropped?.saved?.[hand + "Hand"] && removeStateRecord(SACRED_WEAPON_ID)) {
        globalScope.AppDialog?.notify("受祝聖的武器掉落，祝聖武器結束。", { tone: "warning" });
      }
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
    getHazardData, getTrackableStatusData, normalizeActiveConditions, POLYMORPH_STATE_ID, prepareTemporaryHpReplacement,
    normalizeActiveStates, useInvisibleItem, getStateDefinitions, getActiveStateChoices, getTurnStartChoices, captureStateCheck,
    getActiveStateRecord, updateActiveStateRecord, getStateBenefits, setBenefitUsed,
    getActiveStateIds, isStateActive, getEffectSources, isPaladinAuraSource, getMindlessRageImmunities, getCastingBlocker, getStateStartDetails, startState,
    applyTableStates, removeStateRecord, endState, endRecastSpellStates, commitGrantedSpellState, canRecordGrantedSpellState, recordGrantedSpellState, getStatesEndingAtRest, synchronizeActiveStates, getConcentrationSpellId,
    getConcentrationState, getEndedConcentrations, getConcentrationSaves, restoreConcentrationSaves, trackConcentrationDamage,
    settleConcentrationSave, describeConcentrationSave, setConcentrationSpellId, stopConcentration, dismissEndedConcentration,
    canApplyMageArmor, mageArmorRule, barkskinRule, longstriderRule, shillelaghRule, getMageArmorEffect,
    PERSISTENT_SPELL_EFFECTS, getActiveShillelaghHand, getShillelaghCastBlocker, getPersistentSpellEffects,
    setPersistentSpellEffect, setMageArmorActive, interruptIncapacitatedConcentration,
    EFFECT_TARGET, AID_BONUS_LIMIT, isSpellOnSelf, getStopNote, getSelfSpellNote, getTurnTemporaryHp, getSelfSpellEffects, setDeathWardActive, getBlessing,
    updateActiveConditions, addActiveCondition, removeActiveCondition, enterDeathSaveCondition
  };
};
