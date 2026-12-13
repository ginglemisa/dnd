(function attachTabletopMode(globalScope) {
  const PANEL_PREFERENCE_KEY = "dnd.tabletopPanel.v1";
  const TABLETOP_PANELS = Object.freeze(["overview", "skills", "actions", "spells", "resources"]);
  const ABILITY_KEYS = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);
  const CUSTOM_RESOURCE_LIMIT = 50;
  const CUSTOM_RESOURCE_MAX = 999;
  const BUILT_IN_RESOURCE_MAX = 999;
  const ENDED_CONCENTRATION_LIMIT = 12;
  const TABLETOP_ACTION_PREFERENCES_KEY = "dnd.tabletopActionPreferences.v1";
  const TABLETOP_ACTION_PREFERENCES_VERSION = 1;
  const TABLETOP_ACTION_MODES = Object.freeze(["basic", "action", "bonus", "reaction", "movement"]);
  const CUSTOM_TABLETOP_ACTION_LIMIT = 50;
  const CUSTOM_TABLETOP_ACTION_LABEL_MAX = 40;
  const CUSTOM_TABLETOP_ACTION_DESCRIPTION_MAX = 600;
  const TABLETOP_ACTION_NOTES_MAX = 50000;
  const TABLETOP_ACTION_KEY_LIMIT = 500;
  const CLASS_ENTITY_LIMIT = 360;
  const CLASS_ENTITY_MAX_HP = 9999;
  const CLASS_ENTITY_UID = /^uce-[a-f0-9]{24}$/u;
  // 自創法術的欄位選項：和內容庫（user-content.js，先載入）同一份；舊的跑團偏好自創法術（存檔第 5 版以前）也照這份檢查。
  const CUSTOM_SPELL_OPTIONS = globalScope.UserContent?.SPELL_OPTIONS || Object.freeze({
    schools: Object.freeze(["防護", "咒法", "預言", "惑控", "塑能", "幻術", "死靈", "變化"]),
    castingTimes: Object.freeze({ action: "動作", bonus: "附贈動作", reaction: "反應", custom: "自訂" }),
    ranges: Object.freeze({ self: "自身", touch: "觸及", "30": "30 呎", "60": "60 呎", "120": "120 呎", emanation: "發散", custom: "自訂" }),
    durations: Object.freeze({ instant: "立即", round: "1 輪", minute: "1 分鐘", tenMinutes: "10 分鐘", hour: "1 小時", eightHours: "8 小時", custom: "自訂" })
  });
  const HEROIC_SACRIFICE_LABEL = "您已英勇犧牲";
  const DEFAULT_COMBAT_STATE = Object.freeze({
    characterName: "",
    temporaryHp: 0,
    deathSaveSuccesses: 0,
    deathSaveFailures: 0,
    deathSaveStable: false,
    heroicSacrifice: false,
    activeConditions: Object.freeze([]),
    exhaustionLevel: 0,
    concentrationSpellId: "",
    mageArmorActive: false,
    barkskinActive: false,
    longstriderActive: false,
    shillelaghActive: false,
    droppedHands: null,
    endedConcentrations: Object.freeze([]),
    activeStates: Object.freeze([]),
    builtInResourceUsage: Object.freeze({}),
    createdSpellSlots: Object.freeze({}),
    customResources: Object.freeze([]),
    userClassEntities: Object.freeze([])
  });

  function toBoundedInteger(value, minimum, maximum, fallback = minimum) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.min(maximum, Math.max(minimum, Math.trunc(numeric)));
  }

  function toNonNegativeInteger(value, fallback = 0) {
    const numeric = Number(value);
    if (!Number.isSafeInteger(numeric) || numeric < 0) return fallback;
    return numeric;
  }

  function stableKeyHash(value) {
    let hash = 2166136261;
    for (const character of String(value)) {
      hash ^= character.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function createDefaultTabletopActionPreferences() {
    return {
      version: TABLETOP_ACTION_PREFERENCES_VERSION,
      customActions: [],
      hiddenKeys: [],
      notes: ""
    };
  }

  function normalizeCustomTabletopActions(value) {
    if (!Array.isArray(value)) return [];
    const usedIds = new Set();

    return value.slice(0, CUSTOM_TABLETOP_ACTION_LIMIT).flatMap((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const label = String(entry.label ?? "").trim().slice(0, CUSTOM_TABLETOP_ACTION_LABEL_MAX);
      const mode = String(entry.mode || "");
      const description = String(entry.description ?? "").trim().slice(0, CUSTOM_TABLETOP_ACTION_DESCRIPTION_MAX);
      if (!label || !description || !TABLETOP_ACTION_MODES.includes(mode)) return [];
      const resolution = entry.resolution === undefined ? undefined : globalScope.TabletopResolution?.normalize(entry.resolution);
      if (entry.resolution !== undefined && !resolution) return [];

      const rawId = typeof entry.id === "string" ? entry.id.trim().slice(0, 100) : "";
      const validId = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(rawId);
      const fingerprint = `${rawId}|${label}|${mode}|${description}|${index}`;
      const baseId = validId ? rawId : `custom-action-${stableKeyHash(fingerprint)}`;
      let id = baseId;
      let duplicateIndex = 2;
      while (usedIds.has(id)) {
        id = `${baseId.slice(0, 94)}-${duplicateIndex}`;
        duplicateIndex += 1;
      }
      usedIds.add(id);
      return [{ id, label, mode, description, ...(resolution ? { resolution } : {}) }];
    });
  }

  function normalizeTabletopActionKeys(value, customActions = []) {
    if (!Array.isArray(value)) return [];
    const customIds = new Set(customActions.map(action => action?.id));
    const normalized = [];
    const usedKeys = new Set();

    for (const rawKey of value) {
      if (normalized.length >= TABLETOP_ACTION_KEY_LIMIT) break;
      if (typeof rawKey !== "string") continue;
      const key = rawKey.trim();
      if (!key || key.length > 280 || usedKeys.has(key)) continue;
      const officialMatch = key.match(/^official:(basic|action|bonus|reaction|movement):(.+)$/u);
      const customMatch = key.match(/^custom:([A-Za-z0-9][A-Za-z0-9_.:-]{0,99})$/u);
      if (!officialMatch && (!customMatch || !customIds.has(customMatch[1]))) continue;
      usedKeys.add(key);
      normalized.push(key);
    }
    return normalized;
  }

  // 基本動作的 key 不隨位置改變；列在 action 就放在收合區外。
  function isValidTabletopActionOrder(order, customActions) {
    if (!order || typeof order !== "object" || Array.isArray(order)) return false;
    const customModes = new Map((Array.isArray(customActions) ? customActions : [])
      .map(action => [`custom:${action?.id}`, action?.mode === "basic" ? "action" : action?.mode]));
    const seen = new Set();
    for (const [group, keys] of Object.entries(order)) {
      if (!TABLETOP_ACTION_MODES.includes(group) || !Array.isArray(keys) || keys.length > 1024) return false;
      for (const key of keys) {
        if (typeof key !== "string" || key.length > 280 || seen.has(key)) return false;
        const source = /^official:(basic|action|bonus|reaction|movement):.+$/u.exec(key)?.[1] || customModes.get(key);
        if (source !== group && !(source === "basic" && group === "action")) return false;
        seen.add(key);
      }
    }
    return true;
  }

  function normalizeTabletopActionPreferences(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return createDefaultTabletopActionPreferences();
    }
    if (value.version !== undefined && value.version !== TABLETOP_ACTION_PREFERENCES_VERSION) {
      return createDefaultTabletopActionPreferences();
    }
    const customActions = normalizeCustomTabletopActions(value.customActions);
    const favorites = normalizeTabletopActionKeys(value.favorites, customActions);
    const order = value.order && Object.fromEntries(Object.entries(value.order).flatMap(([group, keys]) => {
      if (!Array.isArray(keys)) return [];
      // 刪除或換頁的自訂按鈕交由新頁依預設順序附加；暫時不可用的內建能力仍保留。
      const kept = keys.filter(key => typeof key !== "string" || !key.startsWith("custom:") || customActions.some(
        action => `custom:${action.id}` === key && (action.mode === "basic" ? "action" : action.mode) === group
      ));
      return kept.length ? [[group, Object.freeze(kept)]] : [];
    }));
    // 自創法術不再放在跑團偏好（存檔第 5 版起在自訂內容庫）：舊資料的 customSpells 由存檔版本轉換與本機搬家處理，這裡不收。
    return {
      version: TABLETOP_ACTION_PREFERENCES_VERSION,
      customActions,
      ...(order && Object.keys(order).length && isValidTabletopActionOrder(order, customActions) ? { order: Object.freeze(order) } : {}),
      hiddenKeys: normalizeTabletopActionKeys(value.hiddenKeys, customActions),
      ...(favorites.length ? { favorites: Object.freeze(favorites) } : {}),
      notes: String(value.notes ?? "").slice(0, TABLETOP_ACTION_NOTES_MAX)
    };
  }

  // 存檔第 5 版以前放在跑團偏好的自創法術（validateCharacterState 檢查舊資料、存檔版本轉換與本機搬家讀）。
  // 第 5 版起作品在自訂內容庫（user-content.js 的 normalizeSpell），這裡只認舊格式。
  function normalizeCustomTabletopSpells(value) {
    if (!Array.isArray(value)) return [];
    const ids = new Set();
    return value.slice(0, 50).flatMap(raw => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.version !== 1) return [];
      if (typeof raw.spellId !== "string" || !/^custom-spell-[A-Za-z0-9_.:-]{1,80}$/.test(raw.spellId) || ids.has(raw.spellId)) return [];
      const textFields = { nameZh: 80, castingTimeText: 120, rangeText: 120, materials: 600, durationText: 120, description: 6000 };
      const text = {};
      for (const [key, limit] of Object.entries(textFields)) {
        if (typeof raw[key] !== "string" || raw[key].length > limit) return [];
        text[key] = raw[key].trim();
      }
      if (!text.nameZh || !text.description || !Number.isInteger(raw.level) || raw.level < 0 || raw.level > 9
        || !CUSTOM_SPELL_OPTIONS.schools.includes(raw.school)
        || !Object.hasOwn(CUSTOM_SPELL_OPTIONS.castingTimes, raw.castingTime)
        || !Object.hasOwn(CUSTOM_SPELL_OPTIONS.ranges, raw.rangeType)
        || !Object.hasOwn(CUSTOM_SPELL_OPTIONS.durations, raw.duration)) return [];
      for (const key of ["ritual", "verbal", "somatic", "material", "concentration", "hidden"]) {
        if (typeof raw[key] !== "boolean") return [];
      }
      for (const key of ["showOnSheet", "countsAsPrepared"]) {
        if (raw[key] !== undefined && typeof raw[key] !== "boolean") return [];
      }
      if ((raw.castingTime === "custom" && !text.castingTimeText)
        || (raw.rangeType === "custom" && !text.rangeText)
        || (raw.duration === "custom" && !text.durationText)
        || !Number.isInteger(raw.rangeFeet) || raw.rangeFeet < 1 || raw.rangeFeet > 9999) return [];
      ids.add(raw.spellId);
      return [{ version: 1, spellId: raw.spellId, ...text, level: raw.level, school: raw.school,
        castingTime: raw.castingTime, ritual: raw.ritual, rangeType: raw.rangeType, rangeFeet: raw.rangeFeet,
        verbal: raw.verbal, somatic: raw.somatic, material: raw.material, duration: raw.duration,
        concentration: raw.concentration, hidden: raw.hidden,
        showOnSheet: raw.showOnSheet === true,
        countsAsPrepared: raw.showOnSheet === true && raw.countsAsPrepared === true }];
    });
  }

  function appendCustomDiceText(target, value, label) {
    const text = String(value || "");
    if (globalScope.RuleReferences) globalScope.RuleReferences.appendText(target, text, (node, part) => appendDiceExpressions(node, part, label));
    else appendDiceExpressions(target, text, label);
    globalScope.BestiaryViewer?.linkCreatureNames?.(target);
  }

  function appendDiceExpressions(target, text, label) {
    let cursor = 0;
    for (const match of globalScope.DiceRoller?.findExpressions?.(text) || []) {
      target.appendChild(document.createTextNode(text.slice(cursor, match.index)));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tabletop-dice-expression";
      button.textContent = match.text;
      button.disabled = !globalScope.DiceRoller.isEnabled();
      button.setAttribute("aria-label", button.disabled ? `${match.text}；請先開啟擲骰系統` : `擲 ${label} ${match.text}`);
      button.addEventListener("click", () => globalScope.DiceRoller.rollExpression(match.expression, { label: `${label} ${match.expression}` }));
      target.appendChild(button);
      cursor = match.index + match.text.length;
    }
    target.appendChild(document.createTextNode(text.slice(cursor)));
  }

  function createCustomTabletopActionId() {
    const randomId = globalScope.crypto?.randomUUID?.();
    if (randomId) return `custom-action-${randomId}`;
    return `custom-action-${Date.now().toString(36)}-${stableKeyHash(Math.random())}`;
  }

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

  function normalizeCharacterName(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function normalizeCustomResources(value) {
    if (!Array.isArray(value)) return [];
    const usedIds = new Set();

    return value.slice(0, CUSTOM_RESOURCE_LIMIT).flatMap((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const label = String(entry.label ?? "").trim().slice(0, 40);
      if (!label) return [];

      const maximum = toBoundedInteger(entry.max, 1, CUSTOM_RESOURCE_MAX, 1);
      const current = toBoundedInteger(entry.current, 0, maximum, 0);
      const recoveryNote = String(entry.recoveryNote ?? "").trim().slice(0, 100);
      const rawId = typeof entry.id === "string" ? entry.id.trim().slice(0, 80) : "";
      const validId = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(rawId);
      const fingerprint = `${rawId}|${label}|${current}|${maximum}|${recoveryNote}|${index}`;
      const baseId = validId ? rawId : `custom-${stableKeyHash(fingerprint)}`;
      let id = baseId;
      let duplicateIndex = 2;
      while (usedIds.has(id)) {
        id = `${baseId.slice(0, 74)}-${duplicateIndex}`;
        duplicateIndex += 1;
      }
      usedIds.add(id);

      return [{ id, label, current, max: maximum, recoveryNote }];
    });
  }

  function normalizeBuiltInResourceUsage(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).slice(0, 50).flatMap(([key, rawSpent]) => {
      if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(key)) return [];
      const spent = toBoundedInteger(rawSpent, 0, BUILT_IN_RESOURCE_MAX, 0);
      return spent > 0 ? [[key, spent]] : [];
    }));
  }

  function freezeCastOption(value) {
    return Object.freeze({ ...value });
  }

  function buildSpellCastOptions(spec = {}) {
    const resourceCast = ["resource", "resource-or-slot"].includes(spec.castMode);
    const baseLevel = resourceCast && spec.baseLevel === 0 ? 0 : Math.max(1, Number.parseInt(spec.baseLevel, 10) || 1);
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
    const allowsSlots = !atWill && !ritualOnly && !["resource", "free-only"].includes(castMode) && baseLevel > 0;
    const freeControl = freeControls.find(control => (
      control?.id && !control.checked && !control.disabled
    ));

    if (resourceCast && spec.grantPool && spec.grantPool.remaining >= spec.grantPool.cost) {
      const { key, label, cost, remaining } = spec.grantPool;
      methods.push(freezeCastOption({ id: "grant-resource", label, effectiveLevel: baseLevel,
        resourceId: `grant:${key}:${cost}`, resourceLabel: `${label} × ${cost}（剩餘 ${remaining}）` }));
    }
    if (!resourceCast && !atWill && !ritualOnly && freeControl) methods.push(freezeCastOption({
      id: "free",
      label: "免費次數",
      effectiveLevel: fixedCastLevel,
      resourceId: String(freeControl.id),
      resourceLabel: String(freeControl.label || "免費施法次數")
    }));

    // 能力的不耗法術位施法（freeCast，例如神聖干預）：扣該能力的跑團資源（resourceId 為「builtin:資源 key」），以法術原本的環階施放。
    if (!resourceCast && !atWill && !ritualOnly) (Array.isArray(spec.featureMethods) ? spec.featureMethods : []).forEach(feature => {
      if (!feature?.resource || !(feature.remaining > 0)) return;
      methods.push(freezeCastOption({
        id: `feature-${feature.resource}`,
        label: String(feature.label || "能力"),
        effectiveLevel: baseLevel,
        resourceId: `builtin:${feature.resource}`,
        resourceLabel: `1 次${feature.label}（剩餘 ${feature.remaining}）；不消耗法術位`
      }));
    });

    if (atWill || atWillOrSlot) methods.push(freezeCastOption({
      id: "at-will",
      label: "隨意施法",
      effectiveLevel: fixedCastLevel,
      resourceId: "",
      resourceLabel: "不消耗資源"
    }));

    if (!resourceCast && !atWill && castMode !== "free-only" && spec.ritual && spec.ritualAllowed) methods.push(freezeCastOption({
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
      || null;
    return Object.freeze({
      baseLevel,
      methods: Object.freeze(methods),
      slots: Object.freeze(slots),
      defaultMethod: defaultMethod?.id || "",
      defaultSlotLevel: slots[0]?.level || 0
    });
  }

  function getCanonicalSpellSlotGroups() {
    if (typeof document === "undefined") return [];
    // 環階 1–9：角色卡法術頁沒有那一列（#spellslot{環}-row）或該環沒有法術位時自動略過。
    return [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(level => {
      const row = document.getElementById(`spellslot${level}-row`);
      if (!row || row.style.display === "none" || row.hidden) return [];
      const controls = Array.from(row.querySelectorAll('input[type="checkbox"][id]'))
        .filter(input => !input.hidden && input.style.display !== "none")
        .map(input => ({ id: input.id, checked: input.checked, disabled: input.disabled }));
      return controls.length ? [{ level, controls }] : [];
    });
  }

  // 兼職（C6）：法術頁的「契約魔法」卡（契約法術位和其他職業的法術位都有時）：{ level, pact: true, controls }；沒有這張卡時 null。
  // 只有契約法術位時照舊在那一環的卡片裡（getCanonicalSpellSlotGroups）。
  function getCanonicalPactSlotGroup() {
    if (typeof document === "undefined") return null;
    const row = document.getElementById("pactslot-row");
    const card = row?.closest(".spell-picked-box");
    if (!row || !card || card.hidden || row.classList.contains("is-hidden")) return null;
    const level = globalScope.getCharacterSpellSlots?.(null, { blank: 0 })?.pact?.level || 0;
    const controls = Array.from(row.querySelectorAll('input[type="checkbox"][id]'))
      .filter(input => !input.hidden && input.style.display !== "none")
      .map(input => ({ id: input.id, checked: input.checked, disabled: input.disabled }));
    return level && controls.length ? { level, pact: true, controls } : null;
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

  function getFreeCastFeatureMethods(spell) {
    if (typeof document === "undefined" || !spell) return [];
    // 每個職業看自己的職業等級（等級未填時 0 級）。
    const features = getClassEntries({ blank: 0 }).flatMap(entry =>
      globalScope.getClassFreeCastFeatures?.(entry.classId, entry.level, entry.subclassId) || []);
    const lists = globalScope.SpellCatalog?.getClassIds?.(spell.spellId) || [];
    const times = (globalScope.SpellCatalog?.getCastingTimes?.(spell.spellId) || []).map(time => typeof time === "string" ? time : time?.unit || "");
    return features.filter(feature => spell.level <= feature.maxLevel
      && feature.lists.some(list => lists.includes(list))
      && (!feature.excludeCastingTimes.length || times.some(time => !feature.excludeCastingTimes.includes(time))))
      .map(feature => ({ resource: feature.resource, label: feature.label, remaining: getBuiltInResourceRemaining(feature.resource) }));
  }

  function currentResourceSpellGrant(entry) {
    const sources = entry.sourceKey?.startsWith("invocation-user-co-") ? globalScope.UserContent?.getActiveClassOptionSpells?.()
      : globalScope.UserContent?.getActiveGrantedSpells?.();
    return sources?.find(row => row.use === "resource" && row.key === entry.sourceKey && row.spellId === entry.spellId);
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
        spend: () => setBuiltInResourceSpent(key, spent + cost, spec.maximum) };
    }
    if (spec?.kind !== "canonical") return null;
    const controls = (spec.target.ids || []).map(id => document.getElementById(id)).filter(input => input && !input.disabled && !input.checked);
    return { key, cost, label: spec.label, remaining: controls.length, spend() {
      controls.slice(0, cost).forEach(input => { input.checked = true; });
      dispatchCanonicalCastUpdate(controls[0]);
      return true;
    } };
  }

  function getSpellCastOptions(entry = {}) {
    if (entry.spellSource === "wizard-spellbook") {
      const current = globalScope.Spellbook?.getRitualEntries().find(item => item.sourceKey === entry.sourceKey);
      if (!current) return buildSpellCastOptions({ baseLevel: 1 });
      entry = current;
    }
    if (getCastingBlocker().blocked || (!globalScope.SpellManagement?.isManual()
      && entry.sourceKey === "class-druid-wild-companion-find-familiar")) return buildSpellCastOptions({ baseLevel: 1 });
    if (entry.resourceKey || ["resource", "resource-or-slot"].includes(entry.castMode)) {
      const grant = currentResourceSpellGrant(entry);
      if (!grant) return buildSpellCastOptions({ baseLevel: 1 });
      const spell = globalScope.SpellCatalog?.getSpell?.(entry.spellId);
      if (!spell) return buildSpellCastOptions({ baseLevel: 1 });
      const grantPool = grantedSpellPool(grant.resourceKey, grant.resourceCost);
      const options = buildSpellCastOptions({ baseLevel: spell.level, castMode: spell.level && grant.allowSlots ? "resource-or-slot" : "resource",
        grantPool, slotGroups: getCastSlotGroups(), pactGroup: getCanonicalPactSlotGroup(),
        hasUpcastEffect: Boolean(entry.customSpell || globalScope.SpellCatalog?.getCastMetadata?.(entry.spellId)?.hasUpcastEffect) });
      if (options.methods.length || !grantPool) return options;
      const { label, remaining, cost, unit = "次" } = grantPool;
      return Object.freeze({ ...options, grantShortage: Object.freeze({ label, remaining, cost, unit }) });
    }
    const discoveredFreeControls = globalScope.getSpellFreeUseControls?.(entry) || [];
    const manualSpell = globalScope.SpellManagement?.isManual() && entry.spellSource !== "wizard-spellbook";
    const latestFreeControls = manualSpell ? [] : discoveredFreeControls.length
      ? discoveredFreeControls
      : Array.isArray(entry.freeUseControls) ? entry.freeUseControls : [];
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
    if (custom && typeof custom === "object") return buildSpellCastOptions({
      ...resources,
      featureMethods: manualSpell ? [] : getFreeCastFeatureMethods(custom),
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
    return buildSpellCastOptions({
      ...resources,
      featureMethods: manualSpell ? [] : getFreeCastFeatureMethods(spell),
      baseLevel: spell.level,
      castMode: fiendishVigorLevel ? "at-will" : resources.castMode,
      fixedCastLevel: fiendishVigorLevel || resources.fixedCastLevel,
      ritual: metadata.ritual,
      ritualAllowed: manualSpell ? true : entry.ritualAllowed,
      ritualExtraTime: metadata.ritualExtraTime,
      hasUpcastEffect: metadata.hasUpcastEffect
    });
  }

  function dispatchCanonicalCastUpdate(control) {
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function formatFreeSpellCastCost(entry, { spent = false } = {}) {
    const source = entry?.sourceLabel?.replace(/^來源：/u, "");
    return `${spent ? "已使用" : "使用"} 1 次免費施法${source ? `，來源為${source}` : ""}`;
  }

  function spendCastControl(resourceId) {
    if (resourceId.startsWith(CREATED_SPELL_SLOT_PREFIX)) {
      if (!useCreatedSpellSlot(Number(resourceId.slice(CREATED_SPELL_SLOT_PREFIX.length)))) return false;
      markStateChanged();
    } else {
      const control = typeof document !== "undefined" ? document.getElementById(resourceId) : null;
      if (typeof HTMLInputElement === "undefined" || !(control instanceof HTMLInputElement)
        || control.type !== "checkbox" || control.disabled || control.checked) return false;
      control.checked = true;
      dispatchCanonicalCastUpdate(control);
    }
    return true;
  }

  function validateSpellCastSelection(options = {}, selection = {}) {
    const methodId = String(selection.method || "");
    const methods = Array.isArray(options.methods) ? options.methods : [];
    const slots = Array.isArray(options.slots) ? options.slots : [];
    const method = methods.find(candidate => candidate.id === methodId);
    if (!method) return Object.freeze({ ok: false, reason: "method-unavailable" });

    let effectiveLevel = method.effectiveLevel;
    let resourceId = method.resourceId || "";
    let resourceLabel = method.resourceLabel || "不消耗資源";
    let slot = null;
    if (methodId === "slot") {
      const slotLevel = Number.parseInt(selection.slotLevel, 10);
      slot = slots.find(candidate => candidate.level === slotLevel);
      if (!slot) return Object.freeze({ ok: false, reason: "slot-unavailable" });
      effectiveLevel = slot.level;
      resourceId = slot.resourceId;
      resourceLabel = `${slot.level} 環法術位`;
    }

    if (resourceId && resourceId !== String(selection.resourceId || "")) {
      return Object.freeze({ ok: false, reason: "resource-changed" });
    }

    return Object.freeze({
      ok: true,
      reason: "",
      method: methodId,
      effectiveLevel,
      resourceId,
      resourceLabel,
      hasUpcastEffect: methodId !== "slot" || !slot?.noExtraEffect
    });
  }

  function commitSpellCastResource(entry = {}, selection = {}) {
    const blocker = getCastingBlocker();
    if (blocker.blocked) return Object.freeze({
      ok: false, reason: blocker.id === "druid-wild-shape" ? "wild-shape" : "casting-blocked", message: blocker.reason
    });
    const validated = validateSpellCastSelection(getSpellCastOptions(entry), selection);
    if (!validated.ok) return validated;

    if (validated.method === "grant-resource") {
      const grant = currentResourceSpellGrant(entry);
      const pool = grant && grantedSpellPool(grant.resourceKey, grant.resourceCost);
      if (!pool || pool.remaining < pool.cost || !pool.spend()) return Object.freeze({ ok: false, reason: "resource-changed" });
    } else if (validated.resourceId.startsWith("builtin:")) {
      const key = validated.resourceId.slice("builtin:".length);
      const spec = getRestContext().specs.find(item => item.key === key && item.target?.type === "builtIn");
      const spent = getBuiltInResourceSpent(key);
      if (!spec || spent >= spec.maximum) return Object.freeze({ ok: false, reason: "resource-changed" });
      setBuiltInResourceSpent(key, spent + 1, spec.maximum);
    } else if (validated.resourceId && !spendCastControl(validated.resourceId)) {
      return Object.freeze({ ok: false, reason: "resource-changed" });
    }

    return Object.freeze({ ...validated, fiendishVigor: Boolean(getCurrentFiendishVigorCastLevel(entry)) });
  }

  // ── 魔力泉湧（術士）：法術位與術法點互換、生成的臨時法術位（規劃 21.22）──
  // 規則照職業內容檔：有 slotCreation（生成法術位表）與點數池資源的能力。生成的法術位：那一環有用掉的格子時補回一格
  // （取消勾選角色卡的法術位）；那一環全都沒用才多一格臨時的，記在 combatState.createdSpellSlots（{ 環: { count, used } }，
  // 只記數量、都是 0 時省略；autosave、JSON 帶，分享不帶），長休清掉。施法與轉成術法點都先用臨時的。
  // 那一環沒有法術位列（換職業、降級）時臨時的不顯示、不能用，留到長休清掉。
  const CREATED_SPELL_SLOT_MAX_LEVEL = 5;
  const CREATED_SPELL_SLOT_LIMIT = 20;
  const CREATED_SPELL_SLOT_PREFIX = "created-slot:";
  const SPELL_LEVEL_NAMES = Object.freeze(["", "一環", "二環", "三環", "四環", "五環", "六環", "七環", "八環", "九環"]);

  function normalizeCreatedSpellSlots(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
      if (!/^[1-9]$/.test(key) || Number(key) > CREATED_SPELL_SLOT_MAX_LEVEL || !entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const count = toBoundedInteger(entry.count, 0, CREATED_SPELL_SLOT_LIMIT, 0);
      const used = toBoundedInteger(entry.used, 0, count, 0);
      return count > 0 ? [[key, { count, used }]] : [];
    }).sort(([left], [right]) => Number(left) - Number(right)));
  }

  function getCreatedSpellSlots() {
    return Object.freeze(Object.entries(combatState.createdSpellSlots)
      .map(([level, entry]) => Object.freeze({ level: Number(level), count: entry.count, used: entry.used })));
  }

  function setCreatedSpellSlot(level, entry) {
    const next = { ...combatState.createdSpellSlots };
    if (entry && entry.count > 0) next[level] = { count: entry.count, used: Math.min(entry.used, entry.count) };
    else delete next[level];
    combatState.createdSpellSlots = normalizeCreatedSpellSlots(next);
  }

  // 施法用的法術位：角色卡那一環的法術位前面接臨時的（先扣臨時的；resourceId 是「created-slot:環」）。
  function getCastSlotGroups() {
    return getCanonicalSpellSlotGroups().map(group => {
      const created = combatState.createdSpellSlots[group.level];
      if (!created) return group;
      const extra = Array.from({ length: created.count }, (_, index) => ({
        id: `${CREATED_SPELL_SLOT_PREFIX}${group.level}`, checked: index < created.used, disabled: false, created: true }));
      return { ...group, controls: [...extra, ...group.controls] };
    });
  }

  // 用掉一格臨時法術位；那一環沒有法術位列或沒有剩的時回傳 false。
  function useCreatedSpellSlot(level) {
    const created = combatState.createdSpellSlots[level];
    if (!created || created.used >= created.count || !getCanonicalSpellSlotGroups().some(group => group.level === level)) return false;
    setCreatedSpellSlot(level, { count: created.count, used: created.used + 1 });
    return true;
  }

  /** 跑團法術頁的臨時法術位勾選（勾了幾格；那一環沒有法術位列時不能改）。 */
  function setCreatedSpellSlotUsed(level, used) {
    const created = combatState.createdSpellSlots[level];
    if (!created || !getCanonicalSpellSlotGroups().some(group => group.level === level)) return false;
    const next = toBoundedInteger(used, 0, created.count, created.used);
    if (next === created.used) return true;
    setCreatedSpellSlot(level, { count: created.count, used: next });
    markStateChanged();
    return true;
  }

  /**
   * 魔力泉湧視窗的資料（沒有這項能力時 { available: false }）：
   * { featureId, key, label, maximum, remaining, level（職業等級）, maxCreateLevel,
   *   toPoints: [{ level, remaining, total（含臨時的）, slotRemaining, slotTotal（角色卡的）, createdRemaining, after, wasted }]（角色有法術位的每一環）,
   *   toSlots: [{ level, cost, minLevel, levelMet, affordable, hasRow, fillsUsed, full }]（照生成表） }。
   */
  function getFontOfMagicContext() {
    // 兼職（C7）：有生成法術位能力（slotCreation 點數池）的那個職業那一筆，不一定是起始職業；等級門檻看那個職業的職業等級。
    let entry = null;
    let rules = null;
    let feature = null;
    for (const candidate of globalScope.getCharacterClassEntries?.() || []) {
      const candidateRules = globalScope.getClassRules?.(candidate.classId);
      const found = (candidateRules?.features || []).find(item => Array.isArray(item.slotCreation) && item.resource?.kind === "points"
        && item.resource.key && (Number(item.level) || 1) <= candidate.level);
      if (found) {
        entry = candidate;
        rules = candidateRules;
        feature = found;
        break;
      }
    }
    const spec = feature && getRestContext().specs.find(item => item.key === feature.resource.key && item.target?.type === "builtIn");
    if (!spec || !(spec.maximum > 0)) return Object.freeze({ available: false });
    const remaining = spec.maximum - Math.min(spec.maximum, getBuiltInResourceSpent(spec.key));
    const groups = getCastSlotGroups();
    const toPoints = groups.map(group => {
      const controls = group.controls.filter(control => !control.disabled);
      const canonical = controls.filter(control => !control.created);
      const after = Math.min(spec.maximum, remaining + group.level);
      return Object.freeze({ level: group.level, remaining: controls.filter(control => !control.checked).length,
        total: controls.length, slotRemaining: canonical.filter(control => !control.checked).length, slotTotal: canonical.length,
        createdRemaining: controls.filter(control => control.created && !control.checked).length,
        after, wasted: remaining + group.level - after });
    });
    // 兼職（C7，決定 38）：契約法術位也是法術位（規則資料寫「消耗 1 個法術位」；只限契約的才寫「契術師法術位」），
    // 另一張「契約魔法」卡有剩時多一列（pact: true，排在最後）。
    const pactGroup = getCanonicalPactSlotGroup();
    if (pactGroup) {
      const controls = pactGroup.controls.filter(control => !control.disabled);
      const left = controls.filter(control => !control.checked).length;
      const after = Math.min(spec.maximum, remaining + pactGroup.level);
      toPoints.push(Object.freeze({ level: pactGroup.level, pact: true, remaining: left, total: controls.length, slotRemaining: left, slotTotal: controls.length,
        createdRemaining: 0, after, wasted: remaining + pactGroup.level - after }));
    }
    const toSlots = feature.slotCreation.map(row => {
      const group = groups.find(item => item.level === row.slotLevel);
      const created = combatState.createdSpellSlots[row.slotLevel];
      return Object.freeze({ level: row.slotLevel, cost: row.cost, minLevel: row.minLevel, levelMet: entry.level >= row.minLevel,
        affordable: remaining >= row.cost, hasRow: Boolean(group),
        fillsUsed: Boolean(group?.controls.some(control => !control.created && !control.disabled && control.checked)),
        full: (created?.count || 0) >= CREATED_SPELL_SLOT_LIMIT });
    });
    return Object.freeze({ available: true, featureId: feature.id, className: rules.name || "", key: spec.key, label: spec.label || feature.resource.label || "術法點",
      maximum: spec.maximum, remaining, level: entry.level, maxCreateLevel: feature.slotCreation[feature.slotCreation.length - 1].slotLevel,
      toPoints: Object.freeze(toPoints), toSlots: Object.freeze(toSlots) });
  }

  function setPoolRemaining(context, remaining) {
    const spent = context.maximum - Math.max(0, Math.min(context.maximum, remaining));
    combatState.builtInResourceUsage = { ...combatState.builtInResourceUsage };
    if (spent > 0) combatState.builtInResourceUsage[context.key] = spent;
    else delete combatState.builtInResourceUsage[context.key];
  }

  /** 法術位轉為術法點（無需動作）：消耗 1 個 level 環法術位（先用臨時的），得到 level 點；超過上限的部分作廢。 */
  // options.pact：用契約法術位（「契約魔法」卡，兼職 C7）。
  function convertSpellSlotToPoints(level, options = {}) {
    const context = getFontOfMagicContext();
    const fail = reason => Object.freeze({ ok: false, reason });
    if (!context.available) return fail("目前沒有魔力泉湧。");
    const pact = options.pact === true;
    const row = context.toPoints.find(item => item.level === level && Boolean(item.pact) === pact);
    const slotName = `${SPELL_LEVEL_NAMES[level]}${pact ? "契約" : ""}法術位`;
    if (!row) return fail(`沒有這一環的${pact ? "契約" : ""}法術位。`);
    if (!row.remaining) return fail(`${slotName}都用完了。`);
    const control = (pact ? getCanonicalPactSlotGroup() : getCastSlotGroups().find(group => group.level === level))
      ?.controls.find(item => !item.checked && !item.disabled);
    if (!control) return fail("法術位已變更，請再試一次。");
    if (control.created) {
      if (!useCreatedSpellSlot(level)) return fail("法術位已變更，請再試一次。");
    } else {
      const canonical = document.getElementById(control.id);
      if (!(canonical instanceof HTMLInputElement) || canonical.type !== "checkbox" || canonical.checked || canonical.disabled) return fail("法術位已變更，請再試一次。");
      canonical.checked = true;
      dispatchCanonicalCastUpdate(canonical);
    }
    setPoolRemaining(context, row.after);
    markStateChanged();
    const message = `用 1 個${slotName}換 ${level} 點${context.label}（${context.remaining} → ${row.after}${row.wasted ? "，上限" : ""}）`
      + `${row.wasted ? `，浪費 ${row.wasted} 點` : ""}。無需動作。`;
    return Object.freeze({ ok: true, before: context.remaining, after: row.after, wasted: row.wasted, usedCreated: Boolean(control.created), message });
  }

  /** 生成法術位（附贈動作）：照生成表扣點；那一環有用掉的格子就補回一格，全滿才多一格臨時的（長休後消散）。 */
  function createSpellSlotFromPoints(level) {
    const context = getFontOfMagicContext();
    const fail = reason => Object.freeze({ ok: false, reason });
    if (!context.available) return fail("目前沒有魔力泉湧。");
    const row = context.toSlots.find(item => item.level === level);
    if (!row) return fail(`最高生成 ${context.maxCreateLevel} 環法術位。`);
    if (!row.levelMet) return fail(`${context.className} ${row.minLevel} 級起才能生成${SPELL_LEVEL_NAMES[level]}法術位。`);
    if (!row.affordable) return fail(`${context.label}不夠（要 ${row.cost} 點，剩 ${context.remaining} 點）。`);
    if (!row.hasRow) return fail(`角色沒有${SPELL_LEVEL_NAMES[level]}法術位。`);
    if (row.fillsUsed) {
      const used = getCanonicalSpellSlotGroups().find(group => group.level === level).controls.filter(item => item.checked && !item.disabled);
      const canonical = document.getElementById(used[used.length - 1].id);
      if (!(canonical instanceof HTMLInputElement) || canonical.type !== "checkbox" || !canonical.checked || canonical.disabled) return fail("法術位已變更，請再試一次。");
      canonical.checked = false;
      dispatchCanonicalCastUpdate(canonical);
    } else {
      if (row.full) return fail(`${SPELL_LEVEL_NAMES[level]}的臨時法術位已達 ${CREATED_SPELL_SLOT_LIMIT} 個。`);
      const created = combatState.createdSpellSlots[level] || { count: 0, used: 0 };
      setCreatedSpellSlot(level, { count: created.count + 1, used: created.used });
    }
    const after = context.remaining - row.cost;
    setPoolRemaining(context, after);
    markStateChanged();
    const message = `花 ${row.cost} 點${context.label}（${context.remaining} → ${after}），`
      + `${row.fillsUsed ? `補回 1 個已用的${SPELL_LEVEL_NAMES[level]}法術位` : `生成 1 個${SPELL_LEVEL_NAMES[level]}法術位（臨時，長休後消散）`}。這是附贈動作。`;
    return Object.freeze({ ok: true, before: context.remaining, after, filled: row.fillsUsed, message });
  }

  function createCustomResourceId() {
    const randomId = globalScope.crypto?.randomUUID?.();
    if (randomId) return `custom-${randomId}`;
    return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function applyDamageState(currentHp, temporaryHp, amount) {
    const safeCurrentHp = toNonNegativeInteger(currentHp);
    const safeTemporaryHp = toNonNegativeInteger(temporaryHp);
    const safeAmount = toNonNegativeInteger(amount);
    const temporaryHpLost = Math.min(safeTemporaryHp, safeAmount);
    const damageAfterTemporaryHp = safeAmount - temporaryHpLost;
    const currentHpLost = Math.min(safeCurrentHp, damageAfterTemporaryHp);
    const overflowDamage = Math.max(0, damageAfterTemporaryHp - currentHpLost);

    return Object.freeze({
      currentHp: safeCurrentHp - currentHpLost,
      temporaryHp: safeTemporaryHp - temporaryHpLost,
      temporaryHpLost,
      currentHpLost,
      damageAfterTemporaryHp,
      overflowDamage
    });
  }

  function calculateConcentrationSaveDc(amount) {
    const safeAmount = toNonNegativeInteger(amount);
    return Math.min(30, Math.max(10, Math.floor(safeAmount / 2)));
  }

  function appendConcentrationSaveReminder(message, amount) {
    if (!combatState.concentrationSpellId) return message;
    // 遊俠 13 級頑強追獵：受到傷害不會中斷獵人印記的專注。
    if (combatState.concentrationSpellId === "hunters-mark" && hasCurrentClassFeature("ranger-relentless-hunter")) {
      return `${message}頑強追獵：獵人印記的專注不會因受傷中斷。`;
    }
    const difficultyClass = calculateConcentrationSaveDc(amount);
    return `${message}專注中受傷，請進行體質豁免，難度 ${difficultyClass}。`;
  }

  function applyHealingState(currentHp, maximumHp, amount) {
    const safeCurrentHp = toNonNegativeInteger(currentHp);
    const safeMaximumHp = toNonNegativeInteger(maximumHp);
    const safeAmount = toNonNegativeInteger(amount);
    const restoredHp = Math.max(
      0,
      Math.min(safeAmount, safeMaximumHp - safeCurrentHp)
    );

    return Object.freeze({
      currentHp: safeCurrentHp + restoredHp,
      restoredHp
    });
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

  // 死亡豁免判定：roll 是 d20 原骰。options.bonus 是豁免加值（目前生效的魔法物品 saves），
  // options.minimum 是原骰下限（癒合護墜：原骰低於它時改成它）。原骰 20 恢復 1 HP；
  // 套用下限後原骰仍是 1 時計 2 次失敗；其餘總值（原骰或改後的值＋加值）10 以上成功。
  // 不傳 options 時與只看原骰的舊算法相同。
  function evaluateDeathSaveRoll(roll, options = {}) {
    const numeric = Number(roll);
    const bonus = Number.isSafeInteger(options?.bonus) ? options.bonus : 0;
    const minimum = Number.isSafeInteger(options?.minimum) ? Math.max(1, Math.min(20, options.minimum)) : 1;

    if (
      !Number.isSafeInteger(numeric)
      || numeric < 1
      || numeric > 20
    ) {
      return Object.freeze({
        valid: false,
        roll: null,
        outcome: "invalid",
        successes: 0,
        failures: 0,
        restoredHp: 0
      });
    }

    if (numeric === 20) {
      return Object.freeze({
        valid: true,
        roll: numeric,
        die: numeric,
        bonus,
        total: numeric + bonus,
        outcome: "revive",
        successes: 0,
        failures: 0,
        restoredHp: 1
      });
    }

    const die = Math.max(numeric, minimum);
    const total = die + bonus;
    const base = { valid: true, roll: numeric, die, bonus, total };

    if (die === 1) {
      return Object.freeze({
        ...base,
        outcome: "failure",
        successes: 0,
        failures: 2,
        restoredHp: 0
      });
    }

    if (total >= 10) {
      return Object.freeze({
        ...base,
        outcome: "success",
        successes: 1,
        failures: 0,
        restoredHp: 0
      });
    }

    return Object.freeze({
      ...base,
      outcome: "failure",
      successes: 0,
      failures: 1,
      restoredHp: 0
    });
  }

  let combatState = {
    characterName: DEFAULT_COMBAT_STATE.characterName,
    temporaryHp: DEFAULT_COMBAT_STATE.temporaryHp,
    deathSaveSuccesses: DEFAULT_COMBAT_STATE.deathSaveSuccesses,
    deathSaveFailures: DEFAULT_COMBAT_STATE.deathSaveFailures,
    deathSaveStable: DEFAULT_COMBAT_STATE.deathSaveStable,
    heroicSacrifice: DEFAULT_COMBAT_STATE.heroicSacrifice,
    activeConditions: [],
    exhaustionLevel: DEFAULT_COMBAT_STATE.exhaustionLevel,
    concentrationSpellId: DEFAULT_COMBAT_STATE.concentrationSpellId,
    mageArmorActive: DEFAULT_COMBAT_STATE.mageArmorActive,
    barkskinActive: DEFAULT_COMBAT_STATE.barkskinActive,
    longstriderActive: DEFAULT_COMBAT_STATE.longstriderActive,
    shillelaghActive: DEFAULT_COMBAT_STATE.shillelaghActive,
    droppedHands: DEFAULT_COMBAT_STATE.droppedHands,
    endedConcentrations: [],
    activeStates: [],
    builtInResourceUsage: {},
    createdSpellSlots: {},
    customResources: [],
    userClassEntities: [],
    druid: normalizeDruidState(),
    transformations: { known: {} }
  };
  let tabletopActionPreferences = null;
  globalScope.addEventListener?.("workspace:character-scope", () => {
    tabletopActionPreferences = null;
    emitTabletopActionPreferencesChange();
  });

  let undoSnapshot = null;
  // 還原存檔（applyState）時不卸下手持物：角色卡欄位由存檔決定。
  let restoringState = false;
  let initialized = false;
  let scheduledRender = 0;
  // Onboarding-only example values; never written to character data or storage.
  let onboardingKeyStatPreview = false;
  let onboardingSkillPreview = false;
  const ONBOARDING_SKILL_PREVIEW = {
    abilities: { 力量: 18, 敏捷: 16, 智力: 12, 感知: 14, 魅力: 8 },
    proficient: new Set(["運動", "奧祕", "自然", "威嚇"]),
    proficiencyBonus: 2
  };
  let isUpdatingHp = false;
  let currentMode = "sheet";
  let currentPanel = "overview";
  let conditionModalTrigger = null;
  let conditionModalBackgroundStates = null;

  const modeScrollPositions = {
    sheet: 0,
    tabletop: 0
  };

  const panelScrollPositions = Object.fromEntries(
    TABLETOP_PANELS.map(panel => [panel, 0])
  );

  const elements = {};

  // Canonical character controls can move into the character-features dialog.
  // Search fields, notes and operation drafts do not change tabletop rules.
  function isCharacterFieldEvent(event) {
    const field = event?.target;
    return Boolean(field?.matches?.("input[id], select[id]")
      && field.dataset.stateTransient !== "true"
      && field.type !== "file"
      && (field.id === "auto-calculate-key-stats-toggle"
        || field.id === "druid-natural-recovery-used"
        || field.closest(".tab-content, #character-features-mount, #character-features-modal, #classFeatures"))
      && !field.closest('form[role="search"], #spell-search-results, #equipment-search-results, .money-section, .money-modal'));
  }

  function getTabletopActionPreferencesState() {
    if (tabletopActionPreferences) return tabletopActionPreferences;
    let parsed = null;
    try {
      const stored = globalScope.dndStorage?.getItem(TABLETOP_ACTION_PREFERENCES_KEY);
      parsed = stored ? JSON.parse(stored) : null;
    } catch (_error) {
      parsed = null;
    }
    tabletopActionPreferences = normalizeTabletopActionPreferences(parsed);
    return tabletopActionPreferences;
  }

  function emitTabletopActionPreferencesChange() {
    if (typeof globalScope.CustomEvent !== "function") return;
    globalScope.dispatchEvent?.(new globalScope.CustomEvent("tabletopactionpreferenceschange", {
      detail: getTabletopActionPreferences()
    }));
  }

  // 本機那一格還留著舊的 customSpells（本機搬家還沒成功）時原樣帶著寫回，搬家之前改了別的偏好也不會弄丟；搬家成功後由搬家拿掉。
  function readStoredLegacyCustomSpells() {
    try {
      const stored = globalScope.dndStorage?.getItem(TABLETOP_ACTION_PREFERENCES_KEY);
      const parsed = stored ? JSON.parse(stored) : null;
      return Array.isArray(parsed?.customSpells) && parsed.customSpells.length ? parsed.customSpells : null;
    } catch (_error) {
      return null;
    }
  }

  function persistTabletopActionPreferences(value) {
    const normalized = normalizeTabletopActionPreferences(value);
    try {
      if (!globalScope.dndStorage?.setItem) return false;
      const legacyCustomSpells = readStoredLegacyCustomSpells();
      const stored = globalScope.dndStorage.setItem(
        TABLETOP_ACTION_PREFERENCES_KEY,
        JSON.stringify(legacyCustomSpells ? { ...normalized, customSpells: legacyCustomSpells } : normalized)
      );
      if (stored === false) return false;
    } catch (_error) {
      return false;
    }
    tabletopActionPreferences = normalized;
    emitTabletopActionPreferencesChange();
    return true;
  }

  // 分享連結帶來的跑團資料：dndStorage 在分享頁只寫頁面記憶體，不碰看的人的本機資料。
  function restoreSharedActionPreferences(value) {
    if (globalScope.SHARE_MODE !== true) return false;
    return persistTabletopActionPreferences(value);
  }

  function getTabletopActionPreferences() {
    const preferences = getTabletopActionPreferencesState();
    return Object.freeze({
      version: preferences.version,
      customActions: Object.freeze(
        preferences.customActions.map(action => Object.freeze({ ...action }))
      ),
      hiddenKeys: Object.freeze([...preferences.hiddenKeys]),
      ...(preferences.favorites ? { favorites: preferences.favorites } : {}),
      ...(preferences.order ? { order: preferences.order } : {}),
      notes: preferences.notes
    });
  }

  function setTabletopActionOrder(order) {
    const current = getTabletopActionPreferencesState();
    return isValidTabletopActionOrder(order, current.customActions)
      && persistTabletopActionPreferences({ ...current, order });
  }

  function isValidTabletopFavorites(keys, actions) {
    if (!Array.isArray(keys) || keys.length > TABLETOP_ACTION_KEY_LIMIT) return false;
    const normalized = normalizeTabletopActionKeys(keys, Array.isArray(actions) ? actions : []);
    return normalized.length === keys.length && normalized.every((key, i) => key === keys[i]);
  }

  function setTabletopFavorites(keys) {
    const current = getTabletopActionPreferencesState();
    return isValidTabletopFavorites(keys, current.customActions)
      && persistTabletopActionPreferences({ ...current, favorites: keys });
  }

  function setTabletopActionNotes(notes) {
    const current = getTabletopActionPreferencesState();
    const normalizedNotes = String(notes ?? "").slice(0, TABLETOP_ACTION_NOTES_MAX);
    if (normalizedNotes === current.notes) return true;
    return persistTabletopActionPreferences({ ...current, notes: normalizedNotes });
  }

  function addCustomTabletopAction(action = {}) {
    const current = getTabletopActionPreferencesState();
    if (current.customActions.length >= CUSTOM_TABLETOP_ACTION_LIMIT) {
      return Object.freeze({ ok: false, reason: "limit" });
    }
    const customActions = normalizeCustomTabletopActions([
      ...current.customActions,
      { ...action, id: createCustomTabletopActionId() }
    ]);
    if (customActions.length !== current.customActions.length + 1) {
      return Object.freeze({ ok: false, reason: "invalid" });
    }
    const created = customActions[customActions.length - 1];
    if (!persistTabletopActionPreferences({ ...current, customActions })) {
      return Object.freeze({ ok: false, reason: "storage" });
    }
    return Object.freeze({ ok: true, action: Object.freeze({ ...created }) });
  }

  function updateCustomTabletopAction(actionId, patch = {}) {
    const current = getTabletopActionPreferencesState();
    const index = current.customActions.findIndex(action => action.id === actionId);
    if (index === -1) return Object.freeze({ ok: false, reason: "not-found" });
    const nextActions = current.customActions.map(action => ({ ...action }));
    nextActions[index] = { ...nextActions[index], ...patch, id: actionId };
    const customActions = normalizeCustomTabletopActions(nextActions);
    const updated = customActions.find(action => action.id === actionId);
    if (!updated || customActions.length !== nextActions.length) {
      return Object.freeze({ ok: false, reason: "invalid" });
    }
    if (!persistTabletopActionPreferences({ ...current, customActions })) {
      return Object.freeze({ ok: false, reason: "storage" });
    }
    return Object.freeze({ ok: true, action: Object.freeze({ ...updated }) });
  }

  function removeCustomTabletopAction(actionId) {
    const current = getTabletopActionPreferencesState();
    const removed = current.customActions.find(action => action.id === actionId);
    if (!removed) return Object.freeze({ ok: false, reason: "not-found" });
    const customActions = current.customActions.filter(action => action.id !== actionId);
    const hiddenKey = `custom:${actionId}`;
    const hiddenKeys = current.hiddenKeys.filter(key => key !== hiddenKey);
    if (!persistTabletopActionPreferences({ ...current, customActions, hiddenKeys })) {
      return Object.freeze({ ok: false, reason: "storage" });
    }
    return Object.freeze({ ok: true, action: Object.freeze({ ...removed }) });
  }

  function setTabletopActionHidden(hiddenKey, hidden, legacyKeys = []) {
    const current = getTabletopActionPreferencesState();
    const candidate = hidden
      ? [...current.hiddenKeys, hiddenKey]
      : current.hiddenKeys.filter(key => key !== hiddenKey && !legacyKeys.includes(key));
    const hiddenKeys = normalizeTabletopActionKeys(candidate, current.customActions);
    if (hidden && !hiddenKeys.includes(hiddenKey)) {
      return Object.freeze({ ok: false, reason: "invalid" });
    }
    if (hiddenKeys.length === current.hiddenKeys.length
      && hiddenKeys.every((key, index) => key === current.hiddenKeys[index])) {
      return Object.freeze({ ok: true, changed: false });
    }
    if (!persistTabletopActionPreferences({ ...current, hiddenKeys })) {
      return Object.freeze({ ok: false, reason: "storage" });
    }
    return Object.freeze({ ok: true, changed: true });
  }

  function restoreTabletopActionCategory(mode) {
    if (!TABLETOP_ACTION_MODES.includes(mode)) {
      return Object.freeze({ ok: false, reason: "invalid" });
    }
    const current = getTabletopActionPreferencesState();
    const modes = mode === "action" ? ["basic", "action"] : [mode];
    const customIds = new Set(
      current.customActions.filter(action => modes.includes(action.mode)).map(action => action.id)
    );
    const hiddenKeys = current.hiddenKeys.filter(key => (
      !modes.some(sourceMode => key.startsWith(`official:${sourceMode}:`))
      && !(key.startsWith("custom:") && customIds.has(key.slice("custom:".length)))
    ));
    const restored = current.hiddenKeys.length - hiddenKeys.length;
    if (!restored) return Object.freeze({ ok: true, restored: 0 });
    if (!persistTabletopActionPreferences({ ...current, hiddenKeys })) {
      return Object.freeze({ ok: false, reason: "storage" });
    }
    return Object.freeze({ ok: true, restored });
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

  // 昏迷時掉落的手持物（index.html 的 dropHeldEquipment 回傳的 saved）：撿回前保留，autosave、JSON、分享都帶（index.html 的 isValidDroppedHands 是匯入預檢）。
  function normalizeDroppedHands(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const text = item => (typeof item === "string" && item.length <= 100 ? item : "");
    const dropped = {
      mainHand: text(value.mainHand),
      offHand: text(value.offHand),
      main2Shield: value.main2Shield === true,
      main2ShieldItem: text(value.main2ShieldItem)
    };
    const uids = Object.fromEntries(["mainHand", "offHand", "shield"].flatMap(slot => {
      const uid = value.uids?.[slot];
      return typeof uid === "string" && /^[A-Za-z0-9_-]{1,24}$/u.test(uid) ? [[slot, uid]] : [];
    }));
    if (Object.keys(uids).length) dropped.uids = uids;
    return dropped.mainHand || dropped.offHand || dropped.main2Shield ? dropped : null;
  }

  function forgetRemovedCraftedHands(removed) {
    const dropped = combatState.droppedHands;
    if (!dropped?.uids) return;
    const removedIds = new Set(removed.map(entry => entry.uid));
    const next = { ...dropped, uids: { ...dropped.uids } };
    for (const [slot, uid] of Object.entries(next.uids)) {
      if (!removedIds.has(uid)) continue;
      delete next.uids[slot];
      if (slot === "shield") {
        next.main2Shield = false;
        next.main2ShieldItem = "";
      } else next[slot] = "";
    }
    combatState.droppedHands = normalizeDroppedHands(next);
  }

  function getDroppedHandLabels(dropped = combatState.droppedHands) {
    if (!dropped) return [];
    return [dropped.mainHand, dropped.offHand, dropped.main2Shield ? dropped.main2ShieldItem || "盾牌" : ""].filter(Boolean)
      .map(name => globalScope.formatEquipmentName?.(name) ?? name);
  }

  const ACTIVE_STATE_LIMIT = 20;
  const POLYMORPH_STATE_ID = "spell-polymorph";
  const activeStateLabels = new Map();
  const stateEndMessages = Object.freeze({
    incapacitated: "你陷入失能",
    unconscious: "你陷入昏迷",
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
      const used = Object.entries(entry.used || {}).filter(([key, count]) =>
        /^[a-z0-9][a-z0-9_-]{0,59}$/i.test(key) && Number.isInteger(count) && count > 0 && count <= 20).slice(0, 30);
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
      for (const feature of globalScope.getClassFeatureRules?.(classId, subclassId) || []) {
        if (!feature.state || !feature.id || feature.level > level || feature.userFeature || feature.id.startsWith("user-sc-")) continue;
        const state = feature.state;
        const levelOverride = field => state[field]?.reduce((current, entry) =>
          entry.level <= level && (!current || entry.level > current.level) ? entry : current, null);
        definitions.push({
          ...state, id: feature.id, activeLabel: state.activeLabel || state.label + "中",
          owner: { kind: feature.subclass ? "subclass" : "class", classId, featureId: feature.id },
          endsOn: levelOverride("endsOnByLevel")?.endsOn || state.endsOn || [],
          duration: levelOverride("durationByLevel")?.duration || state.duration,
          summary: String(state.summary || "").replace(/\{([a-z][a-z0-9]*)\}/gi, (match, key) =>
            globalScope.getClassValueText?.(classId, key, { level }) ?? match)
        });
      }
    }
    definitions.push(...(globalScope.UserContent?.getStateDefinitions?.() || []));
    for (const { id } of combatState.activeStates) {
      if (id.startsWith("ws:") && !definitions.some(definition => definition.id === id)) {
        definitions.push({ id, label: "缺少房規狀態", activeLabel: "缺少房規狀態", keepOnLongRest: true, hideWhenInactive: true,
          summary: "找不到來源作品。目前沒有套用效果，可手動結束或匯入原作品。", start: {} });
      }
    }
    if (globalScope.TabletopPolymorph?.definition) definitions.push(globalScope.TabletopPolymorph.definition);
    for (const definition of definitions) activeStateLabels.set(definition.id, definition.label);
    return definitions;
  }

  function getActiveStateRecord(id) {
    return normalizeActiveStates(combatState.activeStates.filter(entry => entry.id === id))[0] || null;
  }

  function updateActiveStateRecord(id, changes) {
    if (!getActiveStateRecord(id)) return false;
    combatState.activeStates = normalizeActiveStates(combatState.activeStates.map(entry =>
      entry.id === id ? { ...entry, ...changes, id } : entry));
    markStateChanged();
    return true;
  }

  function getActiveStateIds() {
    if (!combatState.activeStates.length) return getDruidForm() ? ["druid-wild-shape"] : [];
    const definitions = getStateDefinitions();
    const active = definitions.filter(definition => definition.derived
      ? definition.id === "druid-wild-shape" && Boolean(getDruidForm())
      : combatState.activeStates.some(entry => entry.id === definition.id));
    return active.map(definition => definition.id);
  }

  function isStateActive(id) {
    if (id === "druid-wild-shape") return Boolean(getDruidForm());
    return combatState.activeStates.some(entry => entry.id === id) && getActiveStateIds().includes(id);
  }

  function getEffectSources(states = getActiveStateIds()) {
    return globalScope.getActiveEffectSources?.({ states }) || [];
  }

  function getCastingBlocker() {
    const active = new Set(combatState.activeStates.map(entry => entry.id));
    const blocker = active.size && getStateDefinitions().find(definition => definition.blocksCasting && !definition.derived && active.has(definition.id));
    if (blocker) return {
      blocked: true, id: blocker.id, reason: (blocker.castingReason || blocker.label + "中不能施法。"),
      note: blocker.endsConcentration ? blocker.label + "中不能施法，也不能維持專注。" : blocker.castingReason || blocker.label + "中不能施法。"
    };
    if (isWildShapeCastingBlocked()) {
      const shape = getActiveTransformationProfile();
      const name = shape?.name || "荒野形態";
      return { blocked: true, id: shape?.featureId || "druid-wild-shape",
        reason: name + "期間不能施法。", note: name + "中不能施法；正在維持的專注照常維持。" };
    }
    return { blocked: false, reason: "", note: "" };
  }

  function getStateStartDetails(id, options = {}) {
    const definition = getStateDefinitions().find(item => item.id === id);
    const fail = message => ({ ok: false, message, definition });
    if (!definition || definition.derived) return fail("這項能力目前無法啟動。");
    if (combatState.activeStates.some(entry => entry.id === id)) return fail(definition.activeLabel + "。");
    if (combatState.activeStates.length >= ACTIVE_STATE_LIMIT) return fail("同時生效的狀態已達上限。請先結束一個狀態。");
    const startLabel = definition.startLabel || "啟動" + definition.label;
    if (definition.owner?.kind !== "user-work" && !(id === POLYMORPH_STATE_ID && options.by === "other") && isCharacterIncapacitated())
      return fail("失能時不能" + startLabel + "。");
    if (definition.start?.requires?.includes("notHeavyArmor") && isWearingHeavyArmor())
      return fail("穿著重甲時不能" + startLabel + "。請先卸下重甲。");

    const resourceOption = definition.start?.resource
      ? { resourceKey: definition.start.resource, resourceCost: definition.start.cost, label: definition.start.resourceLabel || definition.label }
      : null;
    const resource = resourceOption && globalScope.TabletopActions?.getActionResourceState(resourceOption);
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
    const concentration = definition.endsConcentration ? combatState.concentrationSpellId : "";
    const spellName = concentration
      ? globalScope.SpellCatalog?.getDisplayName?.(concentration) || concentration
      : "";
    const currentStates = combatState.activeConditions.length ? getActiveStateIds() : [];
    const conditionImmunities = states => globalScope.getActiveEffectValues?.("conditionImmunities", getEffectSources(states)) || [];
    const before = new Set(combatState.activeConditions.length ? conditionImmunities(currentStates).map(item => item.value) : []);
    const prevented = combatState.activeConditions.length
      ? conditionImmunities([...currentStates, id]).filter(item =>
        !before.has(item.value) && combatState.activeConditions.includes(item.value))
      : [];
    const conditions = prevented.map(item => ({
      id: item.value,
      label: getConditionData().find(condition => condition.key === item.value)?.zh || item.value,
      sources: item.sources
    }));
    const temporaryHp = data?.temporaryHp ?? definition.start?.temporaryHp ?? 0;
    const hasGrantPreview = ["user-class", "user-subclass", "user-feat", "user-race", "user-work"].includes(definition.owner?.kind);
    const stateGrants = hasGrantPreview ? getEffectSources([id]).filter(entry => entry.state === id) : [];
    const preview = hasGrantPreview ? {
      blocksCasting: definition.blocksCasting === true,
      effects: globalScope.UserContent?.formatStateGrantSummary?.(stateGrants) || []
    } : null;
    const token = JSON.stringify([id, startLabel, resource?.key, resource?.label, resource?.points, resource?.remaining, resource?.cost, concentration,
      conditions, temporaryHp, combatState.temporaryHp, data?.record, preview, stateGrants.map(({ source, effects }) => [source.id, effects])]);
    return { ok: true, definition, resourceOption, resource, startLabel, spellName, conditions, temporaryHp, data, preview, token };
  }

  function startState(id, options = {}) {
    const details = getStateStartDetails(id, options);
    if (!details.ok) return { ok: false, message: details.message };
    if (options.token !== undefined && options.token !== details.token)
      return { ok: false, message: "角色狀態已變更，請重新開啟確認視窗。" };
    const { resourceOption, startLabel, spellName, conditions, temporaryHp, data } = details;
    const remaining = resourceOption && globalScope.TabletopActions?.consumeActionResource(resourceOption, { deferUpdate: true });
    if (resourceOption && !remaining) return { ok: false, message: "剩餘資源已變更，請重新開啟確認視窗。" };
    if (spellName) setConcentrationSpellId("", "", { silent: true });
    if (data?.record.by === "self") setConcentrationSpellId("polymorph", "", { silent: true });
    combatState.activeStates.push(data?.record || { id });
    if (conditions.length) {
      const immune = new Set(conditions.map(item => item.id));
      updateActiveConditions(combatState.activeConditions.filter(key => !immune.has(key)));
    }
    if (temporaryHp > combatState.temporaryHp) combatState.temporaryHp = temporaryHp;
    undoSnapshot = null;
    if (remaining?.changedControl) dispatchCanonicalCastUpdate(remaining.changedControl);
    const message = "已" + startLabel + (remaining ? "，" + remaining.label + "剩餘 " + remaining.remaining + "／" + remaining.maximum : "") + "。"
      + (spellName ? spellName + "的專注結束。" : "")
      + (conditions.length ? conditions.map(item => item.label).join("、") + "已解除。" : "");
    markStateChanged(message);
    if (data?.record.by !== "self") globalScope.AppDialog?.notify(message);
    return { ok: true, message };
  }

  function removeStateRecord(id) {
    const record = combatState.activeStates.find(entry => entry.id === id);
    if (!record) return false;
    combatState.activeStates = combatState.activeStates.filter(entry => entry.id !== id);
    if (id === POLYMORPH_STATE_ID) {
      combatState.temporaryHp = 0;
      if (record.by === "self" && combatState.concentrationSpellId === "polymorph") setConcentrationSpellId("", "", { silent: true });
    }
    return true;
  }

  function endState(id, reason = "") {
    if (!removeStateRecord(id)) return { ok: false, message: "這個狀態已經結束。" };
    undoSnapshot = null;
    const message = reason || (activeStateLabels.get(id) || "狀態") + "結束。";
    markStateChanged(message);
    globalScope.AppDialog?.notify(message, reason ? { tone: "warning" } : {});
    return { ok: true, message };
  }

  function getStatesEndingAtRest(kind) {
    const definitions = new Map(getStateDefinitions().map(definition => [definition.id, definition]));
    return combatState.activeStates.flatMap(({ id }) => {
      const definition = definitions.get(id);
      const ends = kind === "longRest" ? !definition?.keepOnLongRest : definition?.endsOn?.includes("shortRest");
      return ends ? [definition || { id, label: activeStateLabels.get(id) || "未識別狀態" }] : [];
    });
  }

  function synchronizeActiveStates() {
    if (!combatState.activeStates.length || restoringState) return false;
    const definitions = new Map(getStateDefinitions().map(definition => [definition.id, definition]));
    const messages = [];
    for (const record of combatState.activeStates) {
      const definition = definitions.get(record.id);
      const label = definition?.label || activeStateLabels.get(record.id) || record.id;
      let message = "";
      if (!definition || definition.derived) message = "角色沒有" + label + "這項能力了，" + label + "結束。";
      else if (record.id === POLYMORPH_STATE_ID) message = globalScope.TabletopPolymorph?.endReason(record, combatState);
      else {
        const ends = definition.endsOn || [];
        const reason = ends.find(trigger => {
          switch (trigger) {
            case "incapacitated": return isCharacterIncapacitated();
            case "unconscious": return combatState.activeConditions.includes("unconscious");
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
    if (combatState.concentrationSpellId) {
      const blocker = combatState.activeStates.map(record => definitions.get(record.id))
        .find(definition => definition?.blocksCasting && definition.endsConcentration);
      if (blocker) {
        const spellId = combatState.concentrationSpellId;
        const spell = globalScope.SpellCatalog?.getDisplayName?.(spellId) || spellId;
        setConcentrationSpellId("", "", { silent: true });
        messages.push(blocker.activeLabel + "不能維持專注，" + spell + "的專注結束。");
      }
    }
    for (const message of messages) globalScope.AppDialog?.notify(message, { tone: "warning" });
    return messages.length > 0;
  }

  function normalizeCombatState(data = {}) {
    const rawConditions = Array.isArray(data.activeConditions)
      ? data.activeConditions
      : [];

    const activeConditions = normalizeActiveConditions(rawConditions);

    let exhaustionLevel = toBoundedInteger(
      data.exhaustionLevel,
      0,
      6,
      0
    );

    if (
      exhaustionLevel === 0
      && rawConditions.includes("exhaustion")
    ) {
      exhaustionLevel = 1;
    }

    let deathSaveSuccesses = toBoundedInteger(
      data.deathSaveSuccesses,
      0,
      3,
      0
    );

    let deathSaveFailures = toBoundedInteger(
      data.deathSaveFailures,
      0,
      3,
      0
    );

    let deathSaveStable =
      data.deathSaveStable === true;

    const hasHeroicSacrificeFlag =
      Object.prototype.hasOwnProperty.call(
        data,
        "heroicSacrifice"
      );

    let heroicSacrifice =
      data.heroicSacrifice === true;

    if (
      !hasHeroicSacrificeFlag
      && exhaustionLevel >= 6
    ) {
      heroicSacrifice = true;
    }

    if (deathSaveFailures >= 3) {
      heroicSacrifice = true;
    }

    if (
      !heroicSacrifice
      && (
        deathSaveStable
        || deathSaveSuccesses >= 3
      )
    ) {
      deathSaveSuccesses = 0;
      deathSaveFailures = 0;
      deathSaveStable = true;
    }

    if (heroicSacrifice) {
      deathSaveStable = false;
    }

    const druid = normalizeDruidState(data.druid);
    const transformations = globalScope.Transformation?.normalizeState(data.transformations) || { known: {} };
    if (transformations.active) {
      druid.formKey = "";
      delete druid.itemCrForm;
    }
    return {
      characterName: normalizeCharacterName(data.characterName),
      temporaryHp: toNonNegativeInteger(
        data.temporaryHp
      ),
      deathSaveSuccesses,
      deathSaveFailures,
      deathSaveStable,
      heroicSacrifice,
      activeConditions,
      activeStates: normalizeActiveStates(data.activeStates),
      exhaustionLevel,
      concentrationSpellId: normalizeConcentrationSpellId(data.concentrationSpellId),
      mageArmorActive: data.mageArmorActive === true,
      barkskinActive: data.barkskinActive === true,
      longstriderActive: data.longstriderActive === true,
      shillelaghActive: data.shillelaghActive === true,
      droppedHands: normalizeDroppedHands(data.droppedHands),
      endedConcentrations: normalizeEndedConcentrations(data.endedConcentrations),
      builtInResourceUsage: normalizeBuiltInResourceUsage(data.builtInResourceUsage),
      createdSpellSlots: normalizeCreatedSpellSlots(data.createdSpellSlots),
      customResources: normalizeCustomResources(data.customResources),
      userClassEntities: isValidUserClassEntities(data.userClassEntities)
        ? data.userClassEntities.map(({ used, ...entry }) => used ? { ...entry, used } : entry) : [],
      druid,
      transformations
    };
  }

  function collectState() {
    return {
      mageArmorActive: combatState.mageArmorActive,
      barkskinActive: combatState.barkskinActive,
      longstriderActive: combatState.longstriderActive,
      shillelaghActive: combatState.shillelaghActive,
      characterName: combatState.characterName,
      druid: normalizeDruidState(combatState.druid),
      ...(combatState.transformations.active || Object.keys(combatState.transformations.known).length || combatState.transformations.used
        ? { transformations: globalScope.Transformation.normalizeState(combatState.transformations) } : {}),
      ...(combatState.activeStates.length ? { activeStates: normalizeActiveStates(combatState.activeStates) } : {}),
      ...(combatState.userClassEntities.length ? { userClassEntities: combatState.userClassEntities.map(entry => ({ ...entry })) } : {}),
      temporaryHp: combatState.temporaryHp,
      deathSaveSuccesses:
        combatState.deathSaveSuccesses,
      deathSaveFailures:
        combatState.deathSaveFailures,
      deathSaveStable:
        combatState.deathSaveStable,
      heroicSacrifice:
        combatState.heroicSacrifice,
      activeConditions: [
        ...combatState.activeConditions
      ],
      exhaustionLevel:
        combatState.exhaustionLevel,
      concentrationSpellId:
        combatState.concentrationSpellId,
      endedConcentrations:
        combatState.endedConcentrations.map(entry => ({ ...entry })),
      builtInResourceUsage: {
        ...combatState.builtInResourceUsage
      },
      customResources:
        combatState.customResources.map(resource => ({ ...resource })),
      // 魔力泉湧生成的臨時法術位：沒有時省略，舊資料與一般存檔的格式不變。
      ...(Object.keys(combatState.createdSpellSlots).length ? { createdSpellSlots: Object.fromEntries(
        Object.entries(combatState.createdSpellSlots).map(([level, entry]) => [level, { ...entry }])) } : {}),
      // 沒有掉落的東西時省略，舊資料與一般存檔的格式不變。
      ...(combatState.droppedHands ? { droppedHands: normalizeDroppedHands(combatState.droppedHands) } : {})
    };
  }

  function getConcentrationSpellId() {
    return combatState.concentrationSpellId;
  }

  function getEndedConcentrations() {
    return combatState.endedConcentrations.map(entry => Object.freeze({ ...entry }));
  }

  function getCharacterName() {
    return combatState.characterName;
  }

  function setCharacterName(value, message = "角色名稱已更新。") {
    const normalizedName = normalizeCharacterName(value);
    if (combatState.characterName === normalizedName) return false;
    combatState.characterName = normalizedName;
    markStateChanged(message);
    return true;
  }

  async function requestCharacterName(trigger) {
    if (typeof globalScope.AppDialog?.showContent !== "function") return;

    let input = null;

    const nextName = await globalScope.AppDialog.showContent({
      title: "修改角色名稱",
      trigger,
      cancelLabel: "取消",
      confirmLabel: "儲存名稱",
      initialFocus: "content",
      renderContent(body) {
        input = document.createElement("input");
        input.className = "app-dialog__number-input tabletop-character-name-input";
        input.setAttribute("aria-label", "角色名稱");
        input.type = "text";
        input.value = combatState.characterName;
        input.placeholder = "例如：艾尼克斯・薩卡蘭姆";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.dataset.stateTransient = "true";

        input.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          body.closest(".app-dialog__surface")
            ?.querySelector(".app-dialog__button--primary")
            ?.click();
        });

        body.appendChild(input);
      },
      resolveConfirm() {
        return input?.value.trim() || "";
      }
    });

    if (typeof nextName === "string") {
      const changed = setCharacterName(nextName);
      if (changed && normalizeCharacterName(nextName)) {
        globalScope.twAnalytics?.track?.("tabletop_name_set");
      }
    }
  }

  function setConcentrationSpellId(spellId, message = "", { silent = false } = {}) {
    const normalizedId = normalizeConcentrationSpellId(spellId);
    if (combatState.concentrationSpellId === normalizedId) return false;
    const previousId = combatState.concentrationSpellId;
    if (previousId && normalizedId) {
      combatState.endedConcentrations = [
        ...combatState.endedConcentrations,
        {
          id: createConcentrationNoticeId(previousId, normalizedId),
          spellId: previousId,
          replacementSpellId: normalizedId
        }
      ].slice(-ENDED_CONCENTRATION_LIMIT);
    }
    combatState.concentrationSpellId = normalizedId;
    if (!silent) markStateChanged(message);
    return true;
  }

  function stopConcentration(message = "已停止專注。") {
    return setConcentrationSpellId("", message);
  }

  function dismissEndedConcentration(noticeId, message = "已關閉專注提醒。") {
    const normalizedId = typeof noticeId === "string" ? noticeId.trim() : "";
    const next = combatState.endedConcentrations.filter(entry => entry.id !== normalizedId);
    if (!normalizedId || next.length === combatState.endedConcentrations.length) return false;
    combatState.endedConcentrations = next;
    markStateChanged(message);
    return true;
  }

  function getBuiltInResourceSpent(resourceKey) {
    return toNonNegativeInteger(combatState.builtInResourceUsage[resourceKey]);
  }

  function setBuiltInResourceSpent(resourceKey, value, maximum, { silent = false } = {}) {
    const key = String(resourceKey || "").trim();
    if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(key)) return false;
    const safeMaximum = toBoundedInteger(maximum, 1, BUILT_IN_RESOURCE_MAX, 1);
    const spent = toBoundedInteger(value, 0, safeMaximum, getBuiltInResourceSpent(key));
    if (spent === getBuiltInResourceSpent(key)) return true;
    combatState.builtInResourceUsage = { ...combatState.builtInResourceUsage };
    if (spent > 0) combatState.builtInResourceUsage[key] = spent;
    else delete combatState.builtInResourceUsage[key];
    if (!silent) markStateChanged();
    return true;
  }

  // 換種族時清掉其他自訂種族的次數用量（key「user-race-…-t<n>-r」，21.24：自訂 → 矮人 → 自訂不殘留）；目前選的那個種族的照留。
  function clearUserRaceResourceUsage(currentRace = "") {
    const keep = /^user-race-[a-z0-9]{8}$/u.test(String(currentRace)) ? `${currentRace}-` : null;
    const stale = Object.keys(combatState.builtInResourceUsage).filter(key => key.startsWith("user-race-") && !(keep && key.startsWith(keep)));
    if (!stale.length) return false;
    combatState.builtInResourceUsage = { ...combatState.builtInResourceUsage };
    stale.forEach(key => delete combatState.builtInResourceUsage[key]);
    markStateChanged();
    return true;
  }

  function getCustomResources() {
    return combatState.customResources.map(resource => Object.freeze({ ...resource }));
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
    return { active: combatState.mageArmorActive, ac: mageArmorRule.unarmoredBaseAc + modifier + magicBonus, dexterityModifier: modifier };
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
    return combatState.shillelaghActive ? globalScope.getActiveShillelaghHand?.() || null : null;
  }

  // 施放橡棍術的條件：手上有短棒或長棍，且沒有昏迷（昏迷時手上的東西會掉落）。回傳不能施放的原因，可以時為空字串。
  function getShillelaghCastBlocker() {
    if (combatState.activeConditions.includes("unconscious")) return `昏迷時手上的東西會掉落，不能套用${shillelaghRule.name}。`;
    const weapons = shillelaghRule.weaponDamage.weapons.join("或");
    return globalScope.getActiveShillelaghHand?.() ? "" : `手上沒有${weapons}，不能套用${shillelaghRule.name}。請先在裝備頁持用${weapons}。`;
  }

  function getPersistentSpellEffects() {
    return PERSISTENT_SPELL_EFFECTS.map(effect => ({ ...effect, active: combatState[effect.stateKey] }));
  }

  function setPersistentSpellEffect(spellId, active) {
    const effect = PERSISTENT_SPELL_EFFECTS.find(item => item.spellId === spellId);
    if (!effect) return false;
    if (spellId === "mage-armor") return setMageArmorActive(active);
    const next = active === true;
    if (combatState[effect.stateKey] === next) return false;
    combatState[effect.stateKey] = next;
    markStateChanged(`已${next ? "啟用" : "解除"}${effect.name}。`);
    return true;
  }

  // 暫時改變的數值（荒野形態、樹膚術、大步奔行、法師護甲）：綠字，來源寫在數值下面的一行說明（renderStatEffectNote；5e 使用者決定，
  // 取代以前接在數字後面的「(狼)」「(樹膚)」）。有來源時這一格的報讀說明指到那一行（aria-describedby）。
  function renderEffectStat(element, text, sources = []) {
    const value = document.createElement("span");
    value.className = "tabletop-stat--spell-effect";
    value.textContent = text;
    element.replaceChildren(value);
    if (sources.length) element.setAttribute("aria-describedby", "tabletop-stat-effect-note");
    else element.removeAttribute("aria-describedby");
  }

  // 速度格：兩種以上的速度一種一行（整行不斷開、置中；三種以上字小一點），只有一種時照舊一行。
  function splitSpeedLines(element) {
    const value = element.querySelector(".tabletop-stat--spell-effect") || element;
    const lines = value.textContent.split("、").map(line => line.trim()).filter(Boolean);
    element.classList.toggle("tabletop-speed--lines", lines.length > 1);
    element.classList.toggle("tabletop-speed--many", lines.length > 2);
    if (lines.length < 2) return;
    value.replaceChildren(...lines.map(text => {
      const line = document.createElement("span");
      line.className = "tabletop-speed-line";
      // 「飛行 60 呎（懸停）」：括號換到下一行小字，速度那一行照樣不斷開。
      const hover = text.match(/^(.*?)(（[^）]+）)$/u);
      line.textContent = hover ? hover[1] : text;
      if (hover) {
        const note = document.createElement("span");
        note.className = "tabletop-speed-line__note";
        note.textContent = hover[2];
        line.append(note);
      }
      return line;
    }));
  }

  // 總覽關鍵數值下面一行：「綠字＝巨海馬的數值（力量、敏捷、體質、AC、速度）；樹膚術（AC 至少 17）」；沒有暫時改變時不顯示。
  function renderStatEffectNote(stateNotes = []) {
    const note = elements.statEffectNote;
    if (!note) return;
    const beast = getShapeForm();
    const parts = [
      ...(beast ? [`${getDruidFormName(beast.key)}的數值（力量、敏捷、體質、AC、速度）`] : []),
      ...PERSISTENT_SPELL_EFFECTS.filter(effect => effect.note && combatState[effect.stateKey])
        .map(effect => `${effect.name}（${effect.note}）`),
      ...stateNotes
    ];
    note.hidden = parts.length === 0;
    if (!parts.length) { note.replaceChildren(); return; }
    const strong = document.createElement("strong");
    strong.textContent = "綠字";
    note.replaceChildren(strong, document.createTextNode(`＝${parts.join("；")}`));
  }

  function setMageArmorActive(active) {
    const next = active === true;
    if (next && !canApplyMageArmor()) return false;
    if (combatState.mageArmorActive === next) return false;
    combatState.mageArmorActive = next;
    markStateChanged(`已${next ? "啟用" : "解除"}${mageArmorRule.name}。`);
    return true;
  }

  // 休息後可改選的選項：index.html 帶 data-rest-change 的下拉選單、職業內容檔寫 changeOn 的能力（classRules），
  // 以及自訂子職可以換的單選組（type: userOptions，選擇存在 __userContentPicks，由 UserContent 讀寫）。
  // 職業選項的勾選狀態讀取選項 ID 對應的勾選框；選項說明只供顯示，取自該選項的跑團段落（段落 ID 規則同 action-panel.js）。
  function getRestOptionGroups() {
    const selects = Array.from(document.querySelectorAll("select[data-rest-change]")).flatMap(source => {
      const when = source.dataset.restChange;
      if (!["shortRest", "longRest", "either"].includes(when)) return [];
      if (source.disabled || source.classList.contains("is-hidden")
        || source.closest(".class-feature-option.is-hidden, .race-option-row.is-hidden")) return [];
      return [{ key: source.id, label: source.getAttribute("aria-label"), when, type: "select",
        value: source.value, choices: Array.from(source.options).filter(option => !option.disabled && !option.hidden)
          .map(option => ({ value: option.value, label: option.textContent })) }];
    });
    // 每個職業看自己的職業等級（等級未填時 0 級）。
    const features = getClassEntries({ blank: 0 }).flatMap(({ classId: className, level }) => {
      const subclass = globalScope.getSelectedSubclass?.(className);
      return (globalScope.getClassFeatureRules?.(className) || []).flatMap(feature => {
        if (feature.changeOn !== "rest" || feature.level > level) return [];
        const inputs = feature.options.map(option => document.getElementById(option.id));
        if (inputs.some(input => !(input instanceof HTMLInputElement) || input.disabled)) return [];
        return [{ key: feature.id, when: "either", type: "checkboxes",
          label: `等級 ${feature.level}：${feature.name}${feature.subclass ? `（${subclass?.shortName || ""}子職）` : ""}`,
          choices: feature.options.map((option, index) => ({ id: option.id, checked: inputs[index].checked, label: option.name,
            detail: globalScope.ActionPanel?.getClassDescription?.(className, `${className}-${option.id.slice(feature.id.length + 1)}`) || "" })) }];
      });
    });
    return [...selects, ...features, ...(globalScope.UserContent?.getRestOptionGroups?.() || [])];
  }

  function getRestContext({ includeCraftedExpiration = false, kind = "" } = {}) {
    const value = id => document.getElementById(id)?.value || "";
    const slots = getCanonicalSpellSlotGroups().map(group => ({ ...group,
      controls: group.controls.filter(control => !control.disabled) }));
    // 兼職（C6）：契約魔法卡另一組（短休恢復）；只有契約法術位時一般那幾組就是契約法術位（slotsArePact）。
    const pactGroup = getCanonicalPactSlotGroup();
    if (pactGroup) slots.push({ ...pactGroup, controls: pactGroup.controls.filter(control => !control.disabled) });
    const slotsArePact = globalScope.getCharacterSpellSlots?.(null, { blank: 0 })?.slotsArePact;
    const freeSpellUses = (globalScope.SpellManagement?.getEntries({ availableOnly: true }) || []).flatMap(entry => {
      const source = globalScope.getFreeSpellUseSpec?.(entry);
      if (!entry.spellId || !source) return [];
      const ids = (globalScope.getSpellFreeUseControls?.(entry) || [])
        .map(item => item.canonical.id).filter(id => id !== "druid-natural-recovery-used");
      return ids.length ? [{ key: source.key, label: globalScope.SpellCatalog?.getDisplayName?.(entry.spellId) || "免費施法", ids, shortRest: source.shortRest === true }] : [];
    });
    // 兼職（C7）：職業資源逐一看各職業（classEntries，每個職業用自己的職業等級）；level 是總等級（種族、熟練加值；
    // 沒選職業時照等級欄，空白時是空字串＝還沒準備好）。className 是起始職業（法術位的短休恢復照舊看它，C6）。
    const classEntries = getClassEntries();
    const options = {
      className: classEntries[0]?.classId || "", classEntries, race: value("race"),
      level: globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: "" }) ?? "",
      wisdomScore: readAbilityScore("wis") || "", charismaScore: readAbilityScore("cha") || "",
      proficiencyBonus: globalScope.getProficiencyBonus?.(getMagicEffects() || undefined),
      raceChoice: getSelectedRaceChoice(), druidLand: getDruidLandValue(),
      hasTravelCompanion: Boolean(globalScope.hasSelectedFeat?.("最佳旅伴")),
      spellSlotGroups: slots.map(group => ({ level: group.level, ids: group.controls.map(control => control.id), ...(group.pact ? { pact: true } : {}) })),
      ...(typeof slotsArePact === "boolean" ? { slotsArePact } : {}),
      freeSpellUses
    };
    const specs = globalScope.getCharacterResourceSpecs(options);
    const controls = [...new Set(specs.flatMap(spec => spec.target?.ids || (spec.target?.id ? [spec.target.id] : [])))];
    const hp = readCurrentHp();
    const maximumHp = readMaximumHp();
    const hitDice = Number(value("lifedicen"));
    const optionGroups = getRestOptionGroups();
    const hitDiceRemaining = (globalScope.getCharacterHitDice?.() || []).map(item => [item.classId, item.remaining]);
    const plannedExpiration = includeCraftedExpiration && globalScope.SHARE_MODE !== true
      ? globalScope.Inventory?.planCraftedExpiration?.() : null;
    const craftedExpiration = plannedExpiration?.removed?.length ? plannedExpiration : null;
    const craftedRemovalPreview = craftedExpiration ? describeCraftedRemoval(craftedExpiration) : [];
    const craftedRestRecoveries = craftedExpiration ? getCraftedRestRecoveries(craftedExpiration.removed) : [];
    const armorModes = getArmorModeRestContexts(kind, craftedExpiration?.removed || []);
    const restEntities = kind === "longRest" && globalScope.SHARE_MODE !== true ? getUserClassEntities() : [];
    const expiringEntities = restEntities.filter(entity => entity.expiry === "longRest").map(({ uid, label, kind }) => ({ uid, label, kind }));
    const recoveringEntityCommands = restEntities.filter(entity => entity.expiry === "keep" && entity.used > 0)
      .map(({ uid, label, kind }) => ({ uid, label, kind }));
    const alchemyGroups = kind === "longRest" ? getAlchemyRestContexts(craftedExpiration?.removed || []) : [];
    const alchemyInventory = alchemyGroups.length ? globalScope.Inventory.getState() : null;
    const token = JSON.stringify([options, collectState(), hp, maximumHp, hitDice, hitDiceRemaining, value("con"),
      controls.map(id => [id, document.getElementById(id)?.checked, document.getElementById(id)?.disabled]), optionGroups,
      craftedExpiration?.fingerprint, craftedRemovalPreview, craftedRestRecoveries, armorModes, expiringEntities, recoveringEntityCommands,
      alchemyGroups, alchemyInventory]);
    // 短休額外減少的力竭（例如不知疲倦）；長休減 1 是通則。每個職業看自己的職業等級與子職（兼職 C7）。
    const shortRestExhaustion = classEntries.reduce((total, entry) =>
      total + (globalScope.getClassShortRestExhaustionRecovery?.(entry.classId, entry.level, entry.subclassId) || 0), 0);
    return { specs, slots, optionGroups, hp, maximumHp, hitDice, token, level: Number(options.level), race: options.race, shortRestExhaustion,
      craftedExpiration, craftedRemovalPreview, craftedRestRecoveries, armorModes, expiringEntities, recoveringEntityCommands, alchemyGroups,
      ready: Boolean(options.className && Number(options.level) >= 1) };
  }

  const CRAFTED_SLOT_LABELS = Object.freeze({ mainHand: "主手", offHand: "副手", armor: "護甲", shield: "盾牌" });

  function getCraftedRestRecoveries(removed) {
    const inventory = globalScope.Inventory;
    const expiredIds = new Set(removed.map(entry => entry.uid));
    return inventory.entries().flatMap(entry => {
      if (expiredIds.has(entry.uid)) return [];
      const pools = inventory.getCharges(entry).filter(pool => ["shortRest", "longRest"].includes(pool.recover) && pool.left < pool.max);
      return pools.length ? [{ uid: entry.uid, label: inventory.getLabel(entry), pools }] : [];
    });
  }

  function describeCraftedItem(entry, entries = globalScope.Inventory.entries()) {
    const inventory = globalScope.Inventory;
    const container = entries.find(other => other.uid === entry.in);
    const location = CRAFTED_SLOT_LABELS[entry.slot] || (entry.worn ? "穿戴中" : container ? inventory.getLabel(container) : "物品欄");
    const notes = [location, ...(entry.attuned ? ["已同調"] : []),
      ...inventory.getCharges(entry).map(pool => `${pool.label} ${pool.left}／${pool.max}`)];
    return `${inventory.getLabel(entry)}（${notes.join("、")}）`;
  }

  function labelInventoryTargets(targets, entries) {
    const counts = new Map();
    const indexes = new Map();
    for (const { name } of targets) counts.set(name, (counts.get(name) || 0) + 1);
    return targets.map(target => {
      const { name, entry } = target;
      if (counts.get(name) === 1) return { ...target, shortLabel: name, label: name };
      const index = (indexes.get(name) || 0) + 1;
      indexes.set(name, index);
      return { ...target, shortLabel: `第 ${index} 件 ${name}`, label: `第 ${index} 件 ${describeCraftedItem(entry, entries)}` };
    });
  }

  function describeCraftedRemoval(plan) {
    const inventory = globalScope.Inventory;
    const entries = inventory.entries();
    return plan.removed.map(entry => {
      const destinations = new Map();
      for (const relocation of plan.relocated) {
        if (relocation.from !== entry.uid) continue;
        const parent = entries.find(other => other.uid === relocation.to);
        const name = parent ? inventory.getLabel(parent) : "物品欄";
        destinations.set(name, (destinations.get(name) || 0) + 1);
      }
      const contents = [...destinations].map(([name, count]) => `${count} 筆內容物會保留在${name}`);
      return { label: describeCraftedItem(entry, entries), contents };
    });
  }

  function getCraftingPreview(featureId, optionId, replaceUid = "", { alchemy = false } = {}) {
    const fail = reason => ({ ok: false, reason });
    if (globalScope.SHARE_MODE === true) return fail("分享頁只能查看成品。");
    const feature = globalScope.UserContent?.getCraftingFeatures?.().find(item => item.featureId === featureId);
    if (!feature) return fail("這項能力目前無法製作。物品欄沒有變更。");
    if (Boolean(feature.alchemy) !== alchemy) return fail("請從長休或指定調製使用這項能力。");
    const inventory = globalScope.Inventory;
    const owned = inventory.entries().filter(entry => entry.crafted?.featureId === featureId);
    const option = feature.options.find(item => item.optionId === optionId);
    if (!option) return fail("請選擇要製作的方案。");
    if (!option.available) return fail("找不到此方案的物品模板。請加入原作品或改選方案。");
    if (owned.length > feature.limit) return fail(`目前有 ${owned.length} 件成品，上限為 ${feature.limit} 件。請先移除多出的成品。`);
    if (owned.length === feature.limit && !owned.some(entry => entry.uid === replaceUid)) return fail("請選擇要替換的成品。");
    if (replaceUid && owned.length < feature.limit) return fail("成品數量已改變。請重新開啟製作。");
    const request = globalScope.InventoryUI?.getCraftingItemRequest?.(option.template);
    if (!request) return fail("找不到此方案的物品模板。請加入原作品或改選方案。");
    const origin = { classId: feature.classId, featureId, optionId, expiry: feature.expiry };
    const plan = inventory.planCraftedItem?.(request, origin, { replaceUid });
    if (!plan?.ok) {
      const messages = { textOnly: "請先切換到物品欄管理，再製作成品。",
        limit: "物品欄已達上限。請先騰出位置，再製作成品。",
        target: "要替換的成品已經變更。請重新開啟製作。" };
      return fail(messages[plan?.reason] || "目前無法加入這件成品。請檢查物品欄後重試。");
    }
    const templateRule = option.template.kind === "magic" ? globalScope.MagicItemCatalog.get(option.template.id) : request;
    const token = JSON.stringify([optionId, replaceUid, feature.limit, origin, templateRule, option.templateName, plan.fingerprint]);
    return { ok: true, plan, token };
  }

  async function commitCraftingItem(featureId, optionId, replaceUid, expectedToken) {
    const preview = getCraftingPreview(featureId, optionId, replaceUid);
    if (!preview.ok) return preview;
    if (expectedToken !== preview.token) return { ok: false, reason: "物品或裝備狀態已改變。請重新開啟製作確認。" };
    const result = await globalScope.runCraftedInventoryTransaction?.(() => {
      const committed = globalScope.Inventory.commitCraftedPlan(preview.plan);
      if (!committed.ok) return { ok: false, reason: "物品或裝備狀態已改變。請重新開啟製作確認。" };
      forgetRemovedCraftedHands(preview.plan.removed);
      return { ok: true, item: preview.plan.created, removed: preview.plan.removed };
    });
    if (result?.ok) {
      markStateChanged("", { saved: true });
      return result;
    }
    if (result?.reason && !["storage", "busy", "invalid", "readonly"].includes(result.reason)) return result;
    return { ok: false, reason: "無法儲存成品。物品欄沒有變更。請重試。" };
  }

  function getSpellSlotSpendChoices({ bank: wantedBank, minLevel, includeCreated = false }) {
    // 只有契約法術位時，法術頁沿用一般格的 DOM。
    const { slotsArePact } = globalScope.getCharacterSpellSlots(null, { blank: 0 });
    const groups = (includeCreated ? getCastSlotGroups() : getCanonicalSpellSlotGroups())
      .map(group => ({ ...group, pact: slotsArePact }));
    const separatePact = getCanonicalPactSlotGroup();
    if (separatePact) groups.push(separatePact);
    return groups.flatMap(({ level, pact, controls }) => {
      const bank = pact ? "pact" : "ordinary";
      if (level < minLevel || (wantedBank !== "either" && wantedBank !== bank)) return [];
      const available = controls.filter(control => !control.disabled && !control.checked);
      return available.length ? [{ id: available[0].id, bank, level, remaining: available.length,
        label: `${pact ? "契約" : "一般"} ${level} 環` }] : [];
    });
  }

  const getPermanentSpellSlotChoices = options => getSpellSlotSpendChoices(options);

  function getActionSpellSlotChoices(minLevel) {
    if (!Number.isInteger(minLevel) || minLevel < 1 || minLevel > 9) return [];
    return getSpellSlotSpendChoices({ bank: "either", minLevel, includeCreated: true })
      .map(slot => ({ ...slot, label: `${slot.level} 環${slot.bank === "pact" ? "契約" : ""}法術位` }))
      .sort((a, b) => a.level - b.level);
  }

  function spendActionSpellSlot(minLevel, selection) {
    const slot = getActionSpellSlotChoices(minLevel).find(choice => choice.id === selection?.id && choice.bank === selection.bank
      && choice.level === selection.level && choice.remaining === selection.remaining);
    return Boolean(slot && spendCastControl(slot.id));
  }

  function getChargeConversionContext(featureId) {
    const feature = globalScope.SHARE_MODE !== true
      && globalScope.UserContent?.getChargeConversionFeatures?.().find(item => item.featureId === featureId);
    if (!feature) return null;
    const inventory = globalScope.Inventory;
    const entries = inventory.entries();
    const chargedItems = entries.filter(entry => entry.crafted?.classId === feature.classId).flatMap(entry => {
      const pools = inventory.getCharges(entry);
      return pools.length ? [{ entry, pools, name: inventory.getLabel(entry) }] : [];
    });
    const slots = getPermanentSpellSlotChoices(feature);
    return { feature, targets: labelInventoryTargets(chargedItems, entries), slots };
  }

  function getChargeConversionPreview(context, uid, poolId, slotId) {
    const fail = reason => ({ ok: false, reason });
    if (!context) return fail("所選成品、充能池或法術位已變更。請重新選擇。");
    const { feature, targets, slots } = context;
    if (!targets.length) return fail("目前沒有可補充充能的成品。");
    if (!slots.length) return fail("沒有符合條件的法術位。");
    const target = targets.find(({ entry }) => entry.uid === uid);
    const pool = target?.pools.find(item => item.id === poolId);
    if (!pool) return fail("請選擇成品與充能池。");
    const room = pool.max - pool.left;
    if (room < feature.amount) return fail(`此充能池還可補充 ${room} 點，本能力每次補充 ${feature.amount} 點，無法補充。`);
    const slot = slots.find(item => item.id === slotId);
    if (!slot) return fail("請選擇法術位。");
    const after = pool.left + feature.amount;
    const token = JSON.stringify([feature, uid, target.entry.crafted, target.entry.magic, target.label, pool, slot]);
    return { ok: true, token, target, pool, slot, after };
  }

  async function commitChargeConversion(featureId, uid, poolId, slotId, expectedToken) {
    const stale = { ok: false, stale: true, reason: "所選成品、充能池或法術位已變更。請重新選擇。" };
    const result = await globalScope.runCraftedInventoryTransaction?.(() => {
      const context = getChargeConversionContext(featureId);
      const preview = getChargeConversionPreview(context, uid, poolId, slotId);
      if (!preview.ok || preview.token !== expectedToken) return stale;
      const control = document.getElementById(slotId);
      if (!(control instanceof HTMLInputElement) || control.type !== "checkbox" || control.checked || control.disabled) return stale;

      // 一起變更後才通知欄位監聽者；外層角色交易負責儲存或一起回復。
      control.checked = true;
      if (globalScope.Inventory.setCharges(uid, poolId, preview.after) !== preview.after) return stale;
      dispatchCanonicalCastUpdate(control);
      return preview;
    });
    if (result?.ok) {
      markStateChanged("", { saved: true });
      return result;
    }
    if (result?.stale) return result;
    return { ok: false, reason: "無法儲存這次補充。法術位與物品充能都沒有改變。" };
  }

  function getAlchemyContext(featureId, { rest = false, expiring = [] } = {}) {
    const feature = globalScope.SHARE_MODE !== true
      && globalScope.UserContent?.getCraftingFeatures?.().find(item => item.featureId === featureId && item.alchemy);
    if (!feature || (!rest && feature.alchemy.bank === "none")) return null;
    const gone = new Set(expiring.map(entry => entry.uid));
    const inventory = globalScope.Inventory;
    const entries = inventory.entries().filter(entry => !gone.has(entry.uid));
    const owned = entries.filter(entry => entry.crafted?.featureId === featureId);
    const options = feature.options.filter(option => option.available).map(option => ({ ...option,
      rule: option.template.kind === "magic" ? globalScope.MagicItemCatalog.get(option.template.id) : inventory.getCatalogItem(option.template.id) }));
    const slots = rest ? [] : getPermanentSpellSlotChoices(feature.alchemy);
    let message = "";
    if (inventory.isTextOnly()) message = "請先切換到物品欄管理，再調製藥劑。";
    else if (!feature.options.length) message = "請先學會至少一個可調製的方案。";
    else if (!options.length) message = "找不到已學方案的成品模板，請重新加入對應作品。";
    else if (owned.length >= feature.limit) message = `已達上限 ${feature.limit} 瓶。請先移除一瓶藥劑。`;
    else if (entries.length >= inventory.LIMITS.items) message = "物品欄已達上限。請先騰出位置，再調製藥劑。";
    else if (rest && !globalScope.DiceRoller?.isEnabled?.()) message = "請先開啟擲骰功能，才能隨機調製。";
    else if (!rest && !slots.length) message = "沒有符合條件的法術位。";
    return { feature, options, slots, message, excludesMissing: options.length > 0 && options.length < feature.options.length };
  }

  function getAlchemyRestContexts(expiring) {
    if (globalScope.SHARE_MODE === true) return [];
    return (globalScope.UserContent?.getCraftingFeatures?.() || []).filter(feature => feature.alchemy)
      .map(feature => getAlchemyContext(feature.featureId, { rest: true, expiring })).filter(Boolean);
  }

  function getAlchemyPreview(context, optionId, slotId) {
    const fail = reason => ({ ok: false, reason });
    if (!context) return fail("方案、物品或法術位已變更。請重新選擇。");
    if (context.message) return fail(context.message);
    if (!context.options.some(option => option.optionId === optionId)) return fail("請選擇方案。");
    const slot = context.slots.find(item => item.id === slotId);
    if (!slot) return fail("請選擇法術位。");
    const crafting = getCraftingPreview(context.feature.featureId, optionId, "", { alchemy: true });
    if (!crafting.ok) return crafting;
    return { ok: true, ...crafting, slot, label: globalScope.Inventory.getLabel(crafting.plan.created),
      token: JSON.stringify([context.feature, slot, crafting.token]) };
  }

  async function commitAlchemy(featureId, optionId, slotId, token) {
    const stale = { ok: false, stale: true, reason: "方案、物品或法術位已變更。請重新選擇。" };
    const result = await globalScope.runCraftedInventoryTransaction?.(() => {
      const preview = getAlchemyPreview(getAlchemyContext(featureId), optionId, slotId);
      if (!preview.ok || preview.token !== token) return stale;
      const control = document.getElementById(slotId);
      if (!(control instanceof HTMLInputElement) || control.type !== "checkbox" || control.disabled || control.checked) return stale;
      control.checked = true;
      if (!globalScope.Inventory.commitCraftedPlan(preview.plan).ok) return stale;
      dispatchCanonicalCastUpdate(control);
      return preview;
    });
    if (result?.ok) {
      markStateChanged("", { saved: true });
      return result;
    }
    if (result?.stale) return result;
    return { ok: false, reason: "無法儲存這次調製。法術位與物品欄都沒有改變。" };
  }

  function getSpellStorageContext(featureId) {
    const feature = globalScope.SHARE_MODE !== true
      && globalScope.UserContent?.getSpellStorageFeatures?.().find(item => item.featureId === featureId);
    if (!feature) return null;
    const inventory = globalScope.Inventory;
    const entries = inventory.entries();
    const items = entries.filter(entry => inventory.isStoredSpellTarget(entry, feature.target, feature.classId))
      .map(entry => ({ entry, name: inventory.getLabel(entry) }));
    return { feature, targets: labelInventoryTargets(items, entries), spells: globalScope.TabletopSpells.getSpellStorageChoices(feature) };
  }

  function getSpellStoragePreview(context, spellKey, uid) {
    const fail = reason => ({ ok: false, reason });
    if (!context) return fail("所選法術或物品已變更，請重新選擇。");
    const { feature, targets, spells } = context;
    if (!spells.length) return fail("目前沒有符合條件、可用的一環以上法術。");
    if (!targets.length) return fail("目前沒有符合條件的物品。");
    const spell = spells.find(choice => choice.key === spellKey);
    if (!spell) return fail("請選擇法術。");
    const target = targets.find(({ entry }) => entry.uid === uid);
    if (!target) return fail("請選擇物品。");
    const previous = target.entry.storedSpell || null;
    const previousName = previous && (globalScope.SpellCatalog.getSpell(previous.spellId)?.nameZh || "找不到的法術");
    const record = { ...spell.record, featureId: feature.featureId, maxUses: feature.uses };
    const token = JSON.stringify([feature, spell, target, previousName]);
    return { ok: true, token, target, spell, previous, previousName, record };
  }

  async function commitSpellStorage(featureId, spellKey, uid, expectedToken) {
    const stale = { ok: false, stale: true, reason: "所選法術或物品已變更，請重新選擇。" };
    const result = await globalScope.runCraftedInventoryTransaction?.(() => {
      const preview = getSpellStoragePreview(getSpellStorageContext(featureId), spellKey, uid);
      if (!preview.ok || preview.token !== expectedToken || !globalScope.Inventory.setStoredSpell(uid, preview.record)) return stale;
      return preview;
    });
    if (result?.ok) {
      markStateChanged("", { saved: true });
      return result;
    }
    if (result?.stale) return result;
    return { ok: false, reason: "無法儲存這次變更。物品原有的法術與次數都沒有改變。" };
  }

  function armorModeContext(feature, { kind = "", expiring = [] } = {}) {
    const inventory = globalScope.Inventory;
    const entries = inventory.entries();
    const current = globalScope.UserContent.getArmorModeChoice(feature.featureId);
    const previous = current && entries.find(entry => entry.uid === current.uid);
    const oldMode = current && feature.modes.find(mode => mode.id === current.optionId);
    const wearing = getWildShapeEquipmentWear();
    const equipped = (wearing === null || wearing.armor) ? inventory.getArmorModeTarget?.(feature.target, feature.classId) : null;
    const expires = equipped && expiring.some(entry => entry.uid === equipped.uid);
    const relevantNames = new Set([previous, equipped].filter(Boolean).map(entry => inventory.getLabel(entry)));
    const named = labelInventoryTargets(entries.map(entry => ({ entry, name: inventory.getLabel(entry) }))
      .filter(item => relevantNames.has(item.name)), entries);
    const label = entry => entry && named.find(item => item.entry.uid === entry.uid)?.shortLabel;
    const previousLabel = label(previous);
    const armor = equipped && { uid: equipped.uid, label: label(equipped) };
    const time = feature.changeOn === "never" ? "" : feature.changeOn === "longRest" ? "長休" : "短休或長休";
    const canChangeInRest = Boolean(kind && (feature.changeOn === "rest" || (kind === "longRest" && feature.changeOn === "longRest")));
    const active = Boolean(current && oldMode && armor?.uid === current.uid);
    let message = "";
    if (current && (!previous || (previous.magic && !globalScope.MagicItemCatalog?.get(previous.magic.id)))) {
      message = "找不到原本綁定的護甲，模式效果已暫停。";
    }
    else if (current && !oldMode) message = "找不到原本選擇的護甲模式，模式效果已暫停。";
    else if (current && !active) message = "目前效果已暫停。";
    if (expires) message += "這件護甲會在本次長休後消失。";
    else if (!equipped && (!current || kind)) message += feature.target === "crafted"
      ? "請先穿戴這個職業製作的護甲。" : "請先穿戴符合條件的護甲。";
    if (current && !kind) {
      if (time) message += active ? `可在${time}更改護甲模式。` : `請在${time}時改綁目前穿戴的護甲。`;
      else message += "此模式選定後無法更改。";
    }
    return { feature, current, previousLabel, oldMode, armor, modeActive: active, message,
      canChoose: Boolean(equipped && !expires && (!current || canChangeInRest)) };
  }

  function getArmorModeContext(featureId) {
    const feature = globalScope.SHARE_MODE !== true
      && globalScope.UserContent?.getArmorModeFeatures?.().find(item => item.featureId === featureId);
    return feature ? armorModeContext(feature) : null;
  }

  function getArmorModeRestContexts(kind, expiring) {
    if (!kind || globalScope.SHARE_MODE === true) return [];
    return (globalScope.UserContent?.getArmorModeFeatures?.() || []).filter(feature => feature.changeOn === "rest"
      || (kind === "longRest" && feature.changeOn === "longRest")).map(feature => armorModeContext(feature, { kind, expiring }))
      .filter(context => context.current);
  }

  function applyArmorMode(featureId, uid, optionId, kind = "") {
    if (!globalScope.Inventory.retainArmorModeIdentity?.(uid)) return false;
    return globalScope.UserContent.setArmorModeChoice(featureId, uid, optionId, { restKind: kind });
  }

  function notifyArmorModeChange() {
    document.dispatchEvent(new CustomEvent("inventory:change", { detail: { reason: "armor-mode" } }));
  }

  function isValidUserClassEntities(value) {
    if (!Array.isArray(value) || value.length > CLASS_ENTITY_LIMIT) return false;
    const keys = ["uid", "featureId", "kind", "templateId", "expiry", "hp", "used"];
    return new Set(value.map(entry => entry?.uid)).size === value.length && value.every(entry => entry
      && typeof entry === "object" && !Array.isArray(entry) && Object.keys(entry).every(key => keys.includes(key))
      && typeof entry.uid === "string" && CLASS_ENTITY_UID.test(entry.uid)
      && typeof entry.featureId === "string" && /^user-cl-[a-z0-9]{8}-f[1-9][0-9]{0,2}$/u.test(entry.featureId)
      && ["turret", "companion"].includes(entry.kind) && ["keep", "longRest"].includes(entry.expiry)
      && typeof entry.templateId === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/u.test(entry.templateId)
      && (entry.hp === undefined || (Number.isInteger(entry.hp) && entry.hp >= 0 && entry.hp <= CLASS_ENTITY_MAX_HP))
      && (entry.used === undefined || (entry.kind === "companion" && Number.isInteger(entry.used) && entry.used >= 0 && entry.used <= 99)));
  }

  function getClassEntityProfile(feature, template) {
    const growth = feature?.growth;
    const baseHp = template?.hpAverage ?? null;
    const baseArmor = template?.ac ?? null;
    const level = growth ? getClassEntry(feature.classId, { blank: 0 })?.level || 0 : 0;
    const proficiency = growth ? globalScope.getProficiencyBonus?.() || 0 : 0;
    const hpBonus = growth ? level * growth.hpPerLevel : 0;
    const armorBonus = growth?.armor === "proficiency" ? proficiency : 0;
    const attackBonus = growth?.attack === "proficiency" ? proficiency : 0;
    return { maximum: baseHp === null ? null : Math.min(CLASS_ENTITY_MAX_HP, baseHp + hpBonus),
      armorClass: baseArmor === null ? null : baseArmor + armorBonus, attackBonus,
      commandLimit: growth?.commandUses ?? null,
      growthDetail: growth ? { baseHp, hpBonus, baseArmor, armorBonus, className: feature.className } : null };
  }

  function getUserClassEntities() {
    if (!combatState.userClassEntities.length) return [];
    const counts = new Map();
    const catalog = globalScope.BestiaryCatalog;
    const features = new Map((globalScope.UserContent?.getClassEntityFeatures?.() || []).map(feature => [feature.featureId, feature]));
    return combatState.userClassEntities.map(record => {
      const index = (counts.get(record.kind) || 0) + 1;
      counts.set(record.kind, index);
      const definition = catalog?.getRow(record.templateId);
      const template = catalog?.getTabletopView(record.templateId);
      const feature = features.get(record.featureId);
      const profile = getClassEntityProfile(feature?.kind === record.kind && feature.creatureId === record.templateId ? feature : null, template);
      const hp = profile.maximum === null ? record.hp ?? null : Math.min(profile.maximum, record.hp ?? profile.maximum);
      const name = definition?.name || "找不到的生物模板";
      const unit = record.kind === "companion" ? "隻" : "座";
      return { ...record, ...profile, index, label: `第 ${index} ${unit} ${name}`, hp, template,
        remainingUses: profile.commandLimit === null ? null : Math.max(0, profile.commandLimit - (record.used || 0)) };
    });
  }

  function getClassEntityResource(feature, cost) {
    if (cost === 0) return { cost, enough: true, text: "不消耗資源。" };
    const resource = getRestContext().specs.find(spec => spec.key === `${feature.featureId}-r` && spec.target?.type === "builtIn");
    if (!resource) return { cost, enough: false, text: "找不到這項能力的資源。" };
    const { key, maximum, label, kind } = resource;
    const remaining = Math.max(0, maximum - getBuiltInResourceSpent(key));
    const unit = kind === "points" ? "點" : "次";
    const enough = remaining >= cost;
    const text = enough ? `消耗${label} ${cost} ${unit}（目前 ${remaining}→${remaining - cost}）。`
      : `${label}不足，需要 ${cost} ${unit}，目前剩 ${remaining} ${unit}。`;
    return { key, maximum, remaining, cost, enough, text };
  }

  function getClassEntityContext(featureId, operation) {
    const feature = globalScope.SHARE_MODE !== true
      && globalScope.UserContent?.getClassEntityFeatures?.().find(item => item.featureId === featureId);
    if (!feature) return null;
    const catalog = globalScope.BestiaryCatalog;
    const name = catalog?.getRow(feature.creatureId)?.name;
    const template = catalog?.getTabletopView(feature.creatureId);
    const profile = getClassEntityProfile(feature, template);
    const units = getUserClassEntities().filter(entry => entry.featureId === featureId && entry.kind === feature.kind);
    const targets = units.filter(entry => entry.templateId === feature.creatureId && entry.hp > 0);
    const resource = getClassEntityResource(feature, operation === "deploy" ? feature.deployCost : feature.commandCost);
    const companion = feature.kind === "companion";
    const [noun, unit] = companion ? ["夥伴", "隻"] : ["砲台", "座"];
    let message = "";
    if (!name || !template) message = companion ? "找不到生物模板，無法召喚或指揮。已召喚的夥伴資料會保留。"
      : "找不到生物模板，無法部署或指揮。已部署的砲台資料會保留。";
    else if (operation === "deploy" && units.length >= feature.limit) message = `已達上限 ${feature.limit} ${unit}。請先撤除一${unit}${noun}。`;
    else if (operation === "deploy" && combatState.userClassEntities.length >= CLASS_ENTITY_LIMIT) message = `${noun}已達安全上限。請先撤除一${unit}${noun}。`;
    else if (operation === "command" && !units.length) message = companion ? "目前沒有已召喚的夥伴。" : "目前沒有已部署的砲台。";
    else if (operation === "command" && !targets.length) message = `目前沒有符合條件的${noun}可以指揮。`;
    else if (!resource.enough) message = resource.text;
    return { feature, name, template, units, targets, resource, message, ...profile };
  }

  function spendClassEntityResource(resource) {
    if (!resource.enough) return false;
    if (!resource.cost) return true;
    return setBuiltInResourceSpent(resource.key, resource.maximum - resource.remaining + resource.cost, resource.maximum, { silent: true });
  }

  const CLASS_ENTITY_CHANGED = "砲台、動作或資源已變更。請重新選擇。";
  const classEntityCommandConfirmations = new WeakMap();

  function classEntityStale(kind) {
    const reason = kind === "companion" ? "夥伴、動作或資源已變更。請重新選擇。" : CLASS_ENTITY_CHANGED;
    return { ok: false, stale: true, reason };
  }

  async function applyClassEntityOperation(action, apply, kind = "turret") {
    if (globalScope.SHARE_MODE === true) return { ok: false, reason: CLASS_ENTITY_CHANGED };
    const result = await globalScope.runCraftedInventoryTransaction?.(apply);
    if (result?.ok) {
      markStateChanged("", { saved: true });
      return result;
    }
    if (result?.reason && !["storage", "busy", "invalid", "readonly"].includes(result.reason)) return result;
    const details = action === "指揮" ? (kind === "companion" ? "沒有消耗資源或次數，也沒有擲骰。" : "沒有消耗資源，也沒有擲骰。") : "資料沒有變更。";
    return { ok: false, reason: `無法儲存這次${action}。${details}` };
  }

  function commitClassEntityDeployment(featureId, token, kind = "turret") {
    return applyClassEntityOperation(kind === "companion" ? "召喚" : "部署", () => {
      const context = getClassEntityContext(featureId, "deploy");
      if (!context || JSON.stringify(context) !== token) return classEntityStale(kind);
      if (context.message) return { ok: false, reason: context.message };
      if (!spendClassEntityResource(context.resource)) return classEntityStale(kind);
      const bytes = new Uint8Array(12);
      let uid;
      do {
        if (typeof globalScope.crypto?.getRandomValues === "function") globalScope.crypto.getRandomValues(bytes);
        else bytes.forEach((value, index) => { bytes[index] = Math.floor(Math.random() * 256); });
        uid = "uce-" + Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
      } while (combatState.userClassEntities.some(entry => entry.uid === uid));
      const { kind: entityKind, expiry, creatureId: templateId } = context.feature;
      combatState.userClassEntities.push({ uid, featureId, kind: entityKind, templateId, expiry, hp: context.maximum });
      return { ok: true, title: getUserClassEntities().find(entry => entry.uid === uid).label };
    }, kind);
  }

  function commitClassEntityManagement(uid, token, operation, value, kind = "turret") {
    return applyClassEntityOperation(operation === "remove" ? "撤除" : "生命值調整", () => {
      const target = getUserClassEntities().find(entry => entry.uid === uid);
      if (!target || JSON.stringify(target) !== token) return classEntityStale(kind);
      if (operation === "remove") {
        combatState.userClassEntities = combatState.userClassEntities.filter(entry => entry.uid !== uid);
      } else if (operation === "hp" && Number.isInteger(value) && Number.isInteger(target.maximum) && value >= 0 && value <= target.maximum) {
        combatState.userClassEntities.find(entry => entry.uid === uid).hp = value;
      } else return classEntityStale(kind);
      return { ok: true, title: target.label };
    }, kind);
  }

  function prepareClassEntityCommand(context, uids, actionId) {
    const fail = reason => ({ ok: false, reason });
    if (!context) return fail(CLASS_ENTITY_CHANGED);
    if (context.message) return fail(context.message);
    const kind = context.feature.kind;
    if (!Array.isArray(uids) || !uids.length || new Set(uids).size !== uids.length) {
      return fail(kind === "companion" ? "請至少選擇一隻夥伴。" : "請至少選擇一座砲台。");
    }
    const targets = context.targets.filter(entry => uids.includes(entry.uid));
    if (targets.length !== uids.length) return classEntityStale(kind);
    if (targets.some(entry => entry.remainingUses === 0)) return fail("指揮次數已用完。");
    const action = context.template.actions.find(item => item.id === actionId);
    if (!action) return fail("請選擇動作。");
    const expressions = [];
    let attackBreakdown = null;
    if (Number.isInteger(action.hit)) {
      const total = action.hit + context.attackBonus;
      if (context.attackBonus) attackBreakdown = { base: action.hit, bonus: context.attackBonus, total };
      expressions.push({ expression: `1d20${total < 0 ? total : `+${total}`}`, label: "命中" });
    }
    for (const damage of action.damage || []) {
      if (damage.expression && !damage.inText) expressions.push({ expression: damage.expression, label: damage.type });
    }
    const dice = globalScope.DiceRoller;
    const rollable = dice?.isEnabled?.() && expressions.length && expressions.every(entry => dice.canRollExpression(entry.expression));
    const rolls = rollable ? targets.flatMap(target => expressions.map(entry => ({ ...entry, label: `${target.label}・${entry.label}` }))) : [];
    return { ok: true, fingerprint: JSON.stringify([context, uids, actionId, Boolean(rollable)]), targets, action, rolls, attackBreakdown,
      consumesPersonalUses: targets.some(entry => entry.commandLimit !== null),
      expressions: rollable ? expressions.map(entry => entry.expression) : [], resource: context.resource };
  }

  function getClassEntityCommand(context, uids, actionId) {
    const preview = prepareClassEntityCommand(context, uids, actionId);
    if (!preview.ok) return preview;
    const token = Object.freeze({});
    classEntityCommandConfirmations.set(token, { fingerprint: preview.fingerprint, kind: context.feature.kind });
    return { ...preview, token };
  }

  async function commitClassEntityCommand(featureId, uids, actionId, token) {
    const confirmation = classEntityCommandConfirmations.get(token);
    const stale = classEntityStale(confirmation?.kind);
    if (!confirmation) return stale;
    classEntityCommandConfirmations.delete(token);
    const result = await applyClassEntityOperation("指揮", () => {
      const command = prepareClassEntityCommand(getClassEntityContext(featureId, "command"), uids, actionId);
      if (!command.ok || command.fingerprint !== confirmation.fingerprint || !spendClassEntityResource(command.resource)) return stale;
      for (const target of command.targets) {
        if (target.commandLimit === null) continue;
        const record = combatState.userClassEntities.find(entry => entry.uid === target.uid);
        record.used = (record.used || 0) + 1;
      }
      return command;
    }, confirmation.kind);
    if (!result.ok && !result.stale) classEntityCommandConfirmations.set(token, confirmation);
    return result;
  }

  async function commitArmorMode(featureId, optionId, expectedToken) {
    const fail = reason => ({ ok: false, reason });
    const stale = () => fail("護甲或模式已變更。請重新選擇。");
    const result = await globalScope.runCraftedInventoryTransaction?.(() => {
      const context = getArmorModeContext(featureId);
      if (!context?.canChoose || JSON.stringify(context) !== expectedToken) return stale();
      const mode = context.feature.modes.find(item => item.id === optionId);
      if (!mode || !applyArmorMode(featureId, context.armor.uid, optionId)) return stale();
      notifyArmorModeChange();
      return { ok: true, armor: context.armor.label, mode: mode.name };
    });
    if (result?.ok) {
      markStateChanged("", { saved: true });
      return result;
    }
    if (result?.reason && !["storage", "busy", "invalid", "readonly"].includes(result.reason)) return result;
    return fail("無法儲存護甲模式，原設定保留。");
  }

  function getDyingRescueContexts() {
    if (globalScope.SHARE_MODE === true || readCurrentHp() !== 0 || combatState.heroicSacrifice || combatState.deathSaveFailures >= 3) return [];
    const inventory = globalScope.Inventory;
    const entries = inventory.entries();
    return (globalScope.UserContent?.getDyingRescueFeatures?.() || []).map(feature => {
      const items = inventory.getCraftedRescueTargets(feature.classId).map(entry => ({ entry, name: inventory.getLabel(entry) }));
      return { feature, targets: labelInventoryTargets(items, entries), maximumHp: readMaximumHp() };
    });
  }

  function getDyingRescuePreview(featureId, uids) {
    const fail = reason => ({ ok: false, reason });
    const context = getDyingRescueContexts().find(item => item.feature.featureId === featureId);
    if (!context) return fail("角色狀態或所選成品已變更。請重新選擇。");
    const { feature, targets, maximumHp } = context;
    if (maximumHp === null || maximumHp < feature.hp) return fail("目前的最大 HP 不足以套用這項能力。");
    if (targets.length < feature.items) return fail(`符合條件的成品不足，需要 ${feature.items} 件，目前有 ${targets.length} 件。`);
    if (!Array.isArray(uids) || uids.length !== feature.items) return fail(`請選擇 ${feature.items} 件成品。`);
    const plan = globalScope.Inventory.planCraftedRescue(feature.classId, uids);
    if (!plan.ok) return fail("角色狀態或所選成品已變更。請重新選擇。");
    const removed = describeCraftedRemoval(plan);
    const templates = plan.removed.map(entry => globalScope.MagicItemCatalog.get(entry.magic.id));
    return { ok: true, plan, removed, hp: feature.hp, token: JSON.stringify([feature, uids, maximumHp, removed, templates, plan.fingerprint]) };
  }

  async function commitDyingRescue(featureId, uids, token) {
    const previousUndo = undoSnapshot;
    const result = await globalScope.runCraftedInventoryTransaction?.(() => {
      const preview = getDyingRescuePreview(featureId, uids);
      if (!preview.ok || preview.token !== token) return { ok: false, stale: true, reason: "角色狀態或所選成品已變更。請重新選擇。" };
      if (!globalScope.Inventory.commitCraftedPlan(preview.plan).ok) return { ok: false, stale: true, reason: "角色狀態或所選成品已變更。請重新選擇。" };
      forgetRemovedCraftedHands(preview.plan.removed);
      if ((readMaximumHp() || 0) < preview.hp) return { ok: false, reason: "移除所選成品後，最大 HP 不足以套用這項能力。" };
      undoSnapshot = null;
      setCurrentHp(preview.hp);
      clearCriticalLifeState();
      reviveFromZeroHpCondition();
      return { ok: true, hp: preview.hp, count: preview.plan.removed.length };
    });
    if (result?.ok) {
      markStateChanged("", { saved: true });
      return result;
    }
    undoSnapshot = previousUndo;
    if (result?.reason && !["storage", "busy", "invalid", "readonly"].includes(result.reason)) return result;
    return { ok: false, reason: "無法儲存這次救援。成品與 HP 都沒有改變。" };
  }

  async function openDyingRescue(featureId, trigger, notice = "") {
    const context = getDyingRescueContexts().find(item => item.feature.featureId === featureId);
    if (!context) {
      globalScope.AppDialog.notify("目前無法使用瀕死救援。", { tone: "warning", passive: true });
      return;
    }
    const { feature, targets } = context;
    const paragraph = message => {
      const element = document.createElement("p");
      element.textContent = message;
      return element;
    };
    const content = document.createElement("div");
    content.className = "tabletop-cast-form";
    const group = document.createElement("fieldset");
    group.className = "tabletop-cast-form__methods";
    const legend = document.createElement("legend");
    legend.textContent = `請選擇 ${feature.items} 件已同調、由${feature.className}製作的成品。`;
    group.append(legend);
    const checks = targets.map(({ entry, label }) => {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.stateTransient = "true";
      input.value = entry.uid;
      const choice = document.createElement("label");
      choice.className = "tabletop-cast-form__choice";
      const caption = document.createElement("span");
      caption.textContent = label;
      choice.append(input, caption);
      group.append(choice);
      return input;
    });
    content.append(paragraph(`${feature.className}・${feature.featureName}`), group);
    const summary = document.createElement("div");
    summary.setAttribute("role", "status");
    const error = paragraph(notice);
    error.className = "tabletop-field-error";
    error.setAttribute("role", "alert");
    content.append(summary, error);
    let dialog;
    let preview;
    const selected = () => checks.filter(input => input.checked).map(input => input.value);
    function render() {
      const uids = selected();
      checks.forEach(input => { input.disabled = !input.checked && uids.length >= feature.items; });
      preview = getDyingRescuePreview(featureId, uids);
      dialog.setConfirmDisabled(!preview.ok);
      summary.replaceChildren(paragraph(`已選 ${uids.length}／${feature.items} 件`));
      if (!preview.ok) {
        summary.append(paragraph(preview.reason));
        return;
      }
      preview.removed.forEach((entry, index) => {
        const removed = preview.plan.removed[index];
        const release = removed.slot || removed.worn ? "解除裝備與同調。" : "解除同調。";
        summary.append(paragraph(`移除 ${entry.label}。${release}`));
        entry.contents.forEach(text => summary.append(paragraph(`${text}。`)));
      });
      summary.append(paragraph(`HP 0 → ${preview.hp}。`), paragraph("確認後移除以上成品並恢復 HP。取消保留物品與 HP。"));
    }
    checks.forEach(input => input.addEventListener("change", () => { error.textContent = ""; render(); }));
    const pending = globalScope.AppDialog.showContent({ title: "瀕死救援", trigger, dismissOnBackdrop: false, initialFocus: "cancel",
      cancelLabel: "取消", confirmLabel: "消耗成品並恢復", confirmDisabled: true,
      renderContent(body, controls) { dialog = controls; body.append(content); },
      async resolveConfirm() {
        if (!preview?.ok) return false;
        const result = await commitDyingRescue(featureId, selected(), preview.token);
        if (result.ok || result.stale) return result;
        error.textContent = result.reason;
        return false;
      }
    });
    render();
    const result = await pending;
    if (result?.stale) await openDyingRescue(featureId, trigger, result.reason);
    else if (result?.ok) globalScope.AppDialog.notify(`已消耗 ${result.count} 件成品，HP 恢復至 ${result.hp}。`, { tone: "success", passive: true });
  }

  function renderDyingRescueActions() {
    const existing = elements.deathSaves.querySelector("[data-dying-rescue]");
    const contexts = getDyingRescueContexts();
    if (!contexts.length) { existing?.remove(); return; }
    const row = existing || document.createElement("div");
    row.className = "tabletop-form-actions";
    row.dataset.dyingRescue = "true";
    row.replaceChildren(...contexts.map(({ feature }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tabletop-compact-button tabletop-primary-button";
      button.dataset.rescueFeatureId = feature.featureId;
      const name = contexts.length > 1 ? `${feature.className}・${feature.featureName}` : feature.featureName;
      button.textContent = `瀕死救援（${name}）`;
      button.addEventListener("click", () => void openDyingRescue(feature.featureId, button));
      return button;
    }));
    if (!existing) elements.deathSaves.append(row);
  }

  // 生命骰（C4）：每個職業一筆（沒開兼職時只有起始職業，見 character-rules.js 的 getCharacterHitDice()），
  // 各帶這個職業的骰式；remaining 是合計。die／expression 是第一筆（只有一個職業時就是那一種）。
  function getHitDiceContext(healingEffects) {
    const constitution = getShapeForm()?.abilities.con ?? readAbilityScore("con") ?? 10;
    const { bonuses, maximize } = healingEffects || globalScope.getHitDieHealingEffects?.(getEffectSources()) || { bonuses: [], maximize: false };
    const modifiers = [globalScope.calculateAbilityModifier(constitution), ...bonuses].filter(value => value !== 0);
    const modifier = modifiers.reduce((total, value) => total + value, 0);
    const bonus = modifiers.map(value => value > 0 ? "+" + value : String(value)).join("");
    const entries = (globalScope.getCharacterHitDice?.() || []).map(item => ({ ...item, expression: `1d${item.die}${bonus}` }));
    return { hp: readCurrentHp(), maximumHp: readMaximumHp(), modifier, maximize, entries, multiple: entries.length > 1,
      remaining: entries.reduce((sum, item) => sum + item.remaining, 0),
      die: entries[0]?.die || 0, expression: entries[0]?.expression || "" };
  }

  // classId：只擲這個職業的骰子；沒給時從大的骰子開始擲（同種照職業順序，C4 A3）。
  function spendHitDice({ count = 1, classId = "", manualHealing = null, preserveConditions = false, forceRoll = false, healingEffects } = {}) {
    const context = getHitDiceContext(healingEffects);
    const fail = reason => ({ ok: false, reason });
    if (context.hp === null || !(context.maximumHp > 0) || !context.entries.length) return fail("請先設定有效的 HP、職業與等級。");
    if (context.hp >= context.maximumHp) return fail("生命值已全滿。");
    const pool = classId ? context.entries.filter(item => item.classId === classId)
      : [...context.entries].sort((a, b) => b.die - a.die);
    if (!pool.length) return fail("請先設定有效的 HP、職業與等級。");
    if (!pool.some(item => item.remaining > 0)) return fail(classId && context.multiple ? `${pool[0].name}的生命骰已用盡。` : "生命骰已用盡。");
    if (!Number.isSafeInteger(count) || count < 1) return fail("請選擇有效的生命骰數量。");
    if (manualHealing !== null && (!Number.isSafeInteger(manualHealing) || manualHealing < 1 || manualHealing > 999 || count !== 1)) return fail("請輸入本顆恢復的 HP（1～999）。");
    if (manualHealing === null && !context.maximize && !forceRoll && !globalScope.DiceRoller?.isEnabled()) return fail("請啟用擲骰，或輸入實體骰的回血結果。");
    let hp = context.hp;
    const records = [];
    const spentByClass = new Map();
    for (let index = 0; index < count && hp < context.maximumHp; index += 1) {
      const entry = pool.find(item => item.remaining > 0);
      if (!entry) break;
      const label = context.multiple ? `生命骰（${entry.name} D${entry.die}）` : `第 ${index + 1} 顆生命骰`;
      let result;
      if (manualHealing !== null) result = { total: manualHealing, equation: `手動 ${manualHealing}` };
      else if (context.maximize) result = { total: entry.die + context.modifier,
        equation: `D${entry.die} 取最大值 ${entry.die} ${globalScope.formatSignedValue(context.modifier)}` };
      else result = globalScope.DiceRoller?.rollExpression(entry.expression, { label, notify: false, force: forceRoll });
      if (!Number.isFinite(result?.total)) break;
      const healed = Math.max(1, result.total);
      hp = Math.min(context.maximumHp, hp + healed);
      entry.remaining -= 1;
      spentByClass.set(entry.classId, (spentByClass.get(entry.classId) || 0) + 1);
      records.push(`${context.multiple ? `${entry.name} D${entry.die}：` : ""}${result.equation || result.total}；恢復 ${healed} HP；HP ${hp}/${context.maximumHp}`);
    }
    if (!records.length) return fail("無法擲生命骰，請再試一次。");
    undoSnapshot = null;
    setCurrentHp(hp);
    let control = null;
    spentByClass.forEach((spent, id) => {
      const entry = context.entries.find(item => item.classId === id);
      control = globalScope.setCharacterHitDiceRemaining?.(id, entry.remaining) || control;
    });
    if (control) dispatchCanonicalCastUpdate(control);
    if (!preserveConditions) handleHpSourceChange();
    markStateChanged(`已消耗 ${records.length} 顆生命骰，HP ${hp}/${context.maximumHp}。`);
    const spent = context.entries.filter(item => spentByClass.has(item.classId))
      .map(item => ({ classId: item.classId, name: item.name, die: item.die, count: spentByClass.get(item.classId) }));
    return { ok: true, records, spent: records.length, spentByClass: spent, hp,
      remaining: context.entries.reduce((sum, item) => sum + item.remaining, 0) };
  }

  // 牧師 20 級「高等神聖干預」：施放祈願術後要等待的長休次數（資源 cleric-greater-divine-intervention 的已勾格數）。
  // 還沒有這項能力時為 0。
  function getDivineInterventionLockout(context = getRestContext()) {
    const spec = context.specs.find(item => item.key === "cleric-greater-divine-intervention" && item.target?.type === "builtIn");
    return spec ? Math.min(spec.maximum, getBuiltInResourceSpent(spec.key)) : 0;
  }

  // Validate the complete selection before changing any canonical control or shared state.
  function commitRest(kind, selection = {}, expectedToken) {
    const context = getRestContext({ includeCraftedExpiration: kind === "longRest", kind });
    const fail = reason => ({ ok: false, reason });
    if (!["shortRest", "longRest"].includes(kind) || !context.ready) return fail("請先選擇職業與等級。");
    if (expectedToken !== context.token) return fail("角色資料已變更，請重新開啟休息。");
    if (kind === "longRest" && !(context.maximumHp > 0)) return fail("請先設定有效的最大 HP。");
    const usage = { ...combatState.builtInResourceUsage };
    const updates = new Map();
    const optionUpdates = [];
    const userOptionUpdates = [];
    const brewing = selection.alchemy || [];
    if (!Array.isArray(brewing) || new Set(brewing).size !== brewing.length
      || brewing.some(id => !context.alchemyGroups.some(group => group.feature.featureId === id && !group.message))) {
      return fail("方案或物品已變更。請重新開啟長休。");
    }
    const expiration = context.craftedExpiration;
    if (brewing.length) {
      const inventory = globalScope.Inventory;
      const remainingItems = inventory.entries().length - (expiration?.removed.length || 0);
      if (remainingItems + brewing.length > inventory.LIMITS.items) {
        return fail("物品欄空位不足。請取消勾選部分藥劑，再完成長休。");
      }
    }
    const armorModeUpdates = [];
    for (const [featureId, optionId] of Object.entries(selection.armorModes || {})) {
      const group = context.armorModes.find(item => item.feature.featureId === featureId);
      const mode = group?.feature.modes.find(item => item.id === optionId);
      if (!group?.canChoose || !mode) return fail("護甲或模式已變更。請重新選擇。");
      if (group.current.uid === group.armor.uid && group.current.optionId === optionId) continue;
      armorModeUpdates.push({ featureId, optionId, uid: group.armor.uid, label: group.armor.label, mode: mode.name });
    }
    for (const [key, chosen] of Object.entries(selection.options || {})) {
      const group = context.optionGroups.find(item => item.key === key && [kind, "either"].includes(item.when));
      if (!group) return fail("這項選擇無法在本次休息更換。");
      if (group.type === "userOptions") {
        if (!Array.isArray(chosen) || chosen.length > 1 || chosen.some(id => !group.choices.some(option => option.id === id))) return fail("每項能力只能選擇一個選項。");
        userOptionUpdates.push({ key, ids: [...chosen] });
      } else if (group.type === "select") {
        if (!group.choices.some(option => option.value === chosen)) return fail("請選擇有效的休息後選項。");
        optionUpdates.push({ control: document.getElementById(key), value: chosen });
      } else {
        if (!Array.isArray(chosen) || chosen.length > 1 || chosen.some(id => !group.choices.some(option => option.id === id))) return fail("每項能力只能選擇一個選項。");
        group.choices.forEach(option => optionUpdates.push({ control: document.getElementById(option.id), checked: chosen.includes(option.id) }));
      }
    }
    const setSpent = (key, amount) => { if (amount > 0) usage[key] = amount; else delete usage[key]; };
    // 等待的長休還有 2 次以上時，這次長休只減少等待次數，不恢復神聖干預；剩 1 次的那次長休才恢復。
    const divineLockout = kind === "longRest" ? getDivineInterventionLockout(context) : 0;
    for (const spec of context.specs) {
      const rule = spec.recovery?.[kind];
      if (!rule) continue;
      if (spec.key === "cleric-divine-intervention" && divineLockout > 1) continue;
      if (spec.target.type === "builtIn") {
        const spent = Math.min(spec.maximum, getBuiltInResourceSpent(spec.key));
        setSpent(spec.key, rule === "all" ? 0 : Math.max(0, spent - rule));
      } else if (spec.target.type === "checkboxes") {
        spec.target.ids.forEach(id => updates.set(id, false));
      } else if (spec.target.type === "checkbox") updates.set(spec.target.id, true);
    }
    for (const [key, chosen] of Object.entries(selection.recovery || {})) {
      if (!chosen) continue;
      const spec = context.specs.find(item => item.key === key);
      const choice = spec?.restChoice;
      if (!choice || choice.when !== kind || getBuiltInResourceSpent(key) >= spec.maximum) return fail("這項恢復能力目前無法使用。");
      if (choice.effect === "spellSlots") {
        if (!Array.isArray(chosen) || !chosen.length || new Set(chosen).size !== chosen.length) return fail("請選擇要恢復的法術位。");
        const spent = context.slots.flatMap(group => group.controls.filter(control => control.checked)
          .map(control => ({ ...control, level: group.level })));
        const picked = chosen.map(id => spent.find(control => control.id === id));
        if (picked.some(control => !control || control.level > choice.maximumSlotLevel)
          || picked.reduce((sum, control) => sum + control.level, 0) > choice.budget) return fail("所選法術位超過恢復額度。");
        picked.forEach(control => updates.set(control.id, false));
      } else if (choice.effect === "points") {
        const target = context.specs.find(item => item.key === choice.targetKey);
        const spent = Math.min(target.maximum, getBuiltInResourceSpent(target.key));
        if (!spent) return fail("術法點已全滿。");
        setSpent(target.key, Math.max(0, spent - choice.budget));
      } else return fail("無法使用這項恢復能力。");
      setSpent(key, getBuiltInResourceSpent(key) + 1);
    }
    let temporaryHp = kind === "longRest" ? 0 : combatState.temporaryHp;
    if (selection.companion) {
      const choice = context.specs.find(spec => spec.key === "travel-companion")?.restChoice;
      const { ability, amount } = selection.companion;
      if (!choice?.abilities.includes(ability) || !Number.isSafeInteger(amount) || amount < 0 || amount > 999) return fail("請設定最佳旅伴的屬性與臨時 HP（0～999）。");
      temporaryHp = amount;
    }
    const controls = [...updates].map(([id, checked]) => ({ control: document.getElementById(id), checked }));
    if (controls.some(({ control }) => !(control instanceof HTMLInputElement) || control.type !== "checkbox" || control.disabled)) return fail("資源已變更，請重新開啟休息。");
    if (optionUpdates.some(({ control }) => !control || control.disabled)) return fail("選項已變更，請重新開啟休息。");
    const hitDice = document.getElementById("lifedicen");
    if (kind === "longRest" && !Array.from(hitDice?.options || []).some(option => !option.disabled && Number(option.value) === context.level)) return fail("生命骰資料已變更，請重新開啟休息。");

    const expiredEntities = context.expiringEntities;
    const recoveredEntityCommands = context.recoveringEntityCommands;
    const previousUndo = undoSnapshot;
    const applyRest = () => {
      if (expiration) {
        const applied = globalScope.Inventory.commitCraftedPlan(expiration);
        if (!applied.ok) return fail("成品或裝備狀態已改變。請重新開啟長休。");
        forgetRemovedCraftedHands(expiration.removed);
      }
      const alchemyResults = [];
      for (const featureId of brewing) {
        const group = getAlchemyContext(featureId, { rest: true });
        if (!group || group.message) return fail(group?.message || "方案或物品已變更。請重新開啟長休。");
        const roll = globalScope.DiceRoller.prepareTableRoll(group.options.length, `調製藥劑（${group.feature.featureName}）`);
        if (!roll) return fail("請先開啟擲骰功能，才能隨機調製。");
        const option = group.options[roll.total - 1];
        const preview = getCraftingPreview(featureId, option.optionId, "", { alchemy: true });
        if (!preview.ok) return preview;
        if (!globalScope.Inventory.commitCraftedPlan(preview.plan).ok) return fail("方案或物品已變更。請重新開啟長休。");
        alchemyResults.push({ roll, label: globalScope.Inventory.getLabel(preview.plan.created) });
      }
      if (expiredEntities.length) {
        const ids = new Set(expiredEntities.map(entry => entry.uid));
        combatState.userClassEntities = combatState.userClassEntities.filter(entry => !ids.has(entry.uid));
      }
      if (recoveredEntityCommands.length) {
        const ids = new Set(recoveredEntityCommands.map(entry => entry.uid));
        for (const entry of combatState.userClassEntities) if (ids.has(entry.uid)) delete entry.used;
      }
      for (const update of armorModeUpdates) {
        if (!applyArmorMode(update.featureId, update.uid, update.optionId, kind)) return fail("護甲或模式已變更。請重新選擇。");
      }
      if (armorModeUpdates.length) notifyArmorModeChange();
      undoSnapshot = null;
      combatState.builtInResourceUsage = usage;
      const endedStates = getStatesEndingAtRest(kind);
      endedStates.forEach(definition => removeStateRecord(definition.id));
      combatState.temporaryHp = temporaryHp;
      if (kind === "shortRest" && context.shortRestExhaustion) {
        combatState.exhaustionLevel = Math.max(0, combatState.exhaustionLevel - context.shortRestExhaustion);
      }
      if (kind === "longRest") {
        combatState.concentrationSpellId = "";
        // 魔力泉湧生成的臨時法術位長休後消散。
        combatState.createdSpellSlots = {};
        combatState.exhaustionLevel = Math.max(0, combatState.exhaustionLevel - 1);
        if (combatState.druid) {
          combatState.druid.formKey = "";
          delete combatState.druid.itemCrForm;
          combatState.druid.companion = false;
        }
        delete combatState.transformations.active;
        setCurrentHp(expiration || armorModeUpdates.length || alchemyResults.length ? readMaximumHp() : context.maximumHp);
        // 生命骰全部回滿（C4 A1）：兼職時清掉每個職業的用量，#lifedicen 是剩餘合計的鏡像。
        globalScope.resetCharacterHitDiceUsed?.();
        hitDice.value = String(context.level);
      }
      controls.forEach(({ control, checked }) => { control.checked = checked; });
      controls.forEach(({ control }) => dispatchCanonicalCastUpdate(control));
      if (kind === "longRest") dispatchCanonicalCastUpdate(hitDice);
      optionUpdates.forEach(({ control, value, checked }) => {
        if (value !== undefined) control.value = value;
        else control.checked = checked;
      });
      optionUpdates.forEach(({ control }) => dispatchCanonicalCastUpdate(control));
      userOptionUpdates.forEach(({ key, ids }) => globalScope.UserContent?.setRestOptionChoice?.(key, ids));
      // 先處理到期物品，再恢復存活物品的次數池。黎明、黃昏與冷卻由玩家在物品詳情按。
      const itemCharges = globalScope.Inventory?.recoverRestCharges?.(kind) || [];
      return { ok: true, itemCharges, alchemyResults, endedStates: endedStates.map(definition => definition.id),
        endedNames: endedStates.map(definition => definition.label) };
    };
    const transactional = Boolean(expiration || armorModeUpdates.length || expiredEntities.length || recoveredEntityCommands.length || brewing.length);
    function finish(result) {
      if (!result?.ok) {
        undoSnapshot = previousUndo;
        return result?.reason && !["storage", "busy", "invalid", "readonly"].includes(result.reason)
          ? result : fail(`無法儲存這次${kind === "longRest" ? "長休" : "短休"}。角色與物品欄沒有變更。請重試。`);
      }
      const { itemCharges, endedNames, alchemyResults } = result;
      alchemyResults.forEach(({ roll }) => globalScope.DiceRoller.recordPreparedTableRoll(roll));
      const itemNames = [...new Set(itemCharges.map(item => item.label))];
      const ended = endedNames.length ? endedNames.join("、") + "結束。" : "";
      markStateChanged((kind === "longRest" ? "長休完成。" : "短休完成。")
        + (itemNames.length ? itemNames.join("、") + "的次數已恢復。" : "") + ended, { saved: transactional });
      if (ended) globalScope.AppDialog?.notify(ended);
      return { ok: true, itemCharges, alchemyResults, endedStates: result.endedStates, armorModeUpdates, expiredEntities, recoveredEntityCommands,
        ...(expiration ? { expiredCrafted: expiration.removed } : {}) };
    }
    return transactional ? globalScope.runCraftedInventoryTransaction(applyRest).then(finish) : finish(applyRest());
  }

  function addCustomResource(resource) {
    if (combatState.customResources.length >= CUSTOM_RESOURCE_LIMIT) return null;
    const normalized = normalizeCustomResources([
      ...combatState.customResources,
      { ...resource, id: createCustomResourceId() }
    ]);
    const created = normalized[normalized.length - 1];
    if (!created || normalized.length === combatState.customResources.length) return null;
    combatState.customResources = normalized;
    markStateChanged(`已新增自訂資源「${created.label}」。`);
    return Object.freeze({ ...created });
  }

  function updateCustomResource(resourceId, patch = {}) {
    const index = combatState.customResources.findIndex(resource => resource.id === resourceId);
    if (index === -1) return false;
    const next = combatState.customResources.map(resource => ({ ...resource }));
    next[index] = { ...next[index], ...patch, id: resourceId };
    const normalized = normalizeCustomResources(next);
    const updated = normalized.find(resource => resource.id === resourceId);
    if (!updated || normalized.length !== next.length) return false;
    combatState.customResources = normalized;
    markStateChanged(`已更新自訂資源「${updated.label}」。`);
    return true;
  }

  function setCustomResourceCurrent(resourceId, value) {
    const resource = combatState.customResources.find(item => item.id === resourceId);
    if (!resource) return false;
    const current = toBoundedInteger(value, 0, resource.max, resource.current);
    if (current === resource.current) return true;
    return updateCustomResource(resourceId, { current });
  }

  function removeCustomResource(resourceId) {
    const resource = combatState.customResources.find(item => item.id === resourceId);
    if (!resource) return false;
    combatState.customResources = combatState.customResources.filter(item => item.id !== resourceId);
    markStateChanged(`已刪除自訂資源「${resource.label}」。`);
    return true;
  }

  function hasDeathSaveState() {
    return (
      combatState.deathSaveSuccesses > 0
      || combatState.deathSaveFailures > 0
      || combatState.deathSaveStable
    );
  }

  function clearDeathSaves() {
    const changed = hasDeathSaveState();

    combatState.deathSaveSuccesses = 0;
    combatState.deathSaveFailures = 0;
    combatState.deathSaveStable = false;

    return changed;
  }

  function clearHeroicSacrifice() {
    const changed =
      combatState.heroicSacrifice;

    combatState.heroicSacrifice = false;

    return changed;
  }

  function clearCriticalLifeState() {
    const deathSaveChanged =
      clearDeathSaves();

    const sacrificeChanged =
      clearHeroicSacrifice();

    return (
      deathSaveChanged
      || sacrificeChanged
    );
  }

  function interruptIncapacitatedConcentration() {
    if (!isCharacterIncapacitated() || !combatState.concentrationSpellId) return false;
    combatState.concentrationSpellId = "";
    globalScope.AppDialog?.notify("你因失能失去專注。", { tone: "warning" });
    return true;
  }

  function updateActiveConditions(keys, previous = combatState.activeConditions) {
    const next = normalizeActiveConditions(keys);
    const changed = JSON.stringify(previous) !== JSON.stringify(next);
    combatState.activeConditions = next;
    interruptIncapacitatedConcentration();
    // 昏迷時手上的東西掉落，橡棍術隨之結束（放開武器即結束）。
    const droppedShillelagh = next.includes("unconscious") && combatState.shillelaghActive;
    if (droppedShillelagh) combatState.shillelaghActive = false;
    if (next.includes("unconscious") && !previous.includes("unconscious")) {
      // 主手、副手（主手 2）與主手 2 的盾牌清空、回到物品欄，記下原本的選擇讓醒來後撿回；還原存檔時不動角色卡。
      const dropped = restoringState ? null : globalScope.dropHeldEquipment?.() || null;
      if (dropped) combatState.droppedHands = normalizeDroppedHands(dropped.saved);
      const items = dropped?.labels?.length ? `：${dropped.labels.join("、")}` : "";
      globalScope.AppDialog?.notify(`你手上的東西因昏迷掉落${items}${droppedShillelagh ? `，${shillelaghRule.name}結束` : ""}。`, { tone: "warning" });
    }
    return changed || droppedShillelagh;
  }

  function addActiveCondition(conditionKey) {
    return updateActiveConditions([...combatState.activeConditions, conditionKey]);
  }

  function removeActiveCondition(conditionKey) {
    if (!combatState.activeConditions.includes(conditionKey)) {
      return false;
    }

    updateActiveConditions(combatState.activeConditions.filter(key => key !== conditionKey));
    return !combatState.activeConditions.includes(conditionKey);
  }

  function enterDeathSaveCondition() {
    const unconsciousAdded = addActiveCondition("unconscious");
    const proneAdded = addActiveCondition("prone");
    const incapacitatedAdded = addActiveCondition("incapacitated");

    return unconsciousAdded || proneAdded || incapacitatedAdded;
  }

  // 荒野形態清單（character-rules.js 的 getDruidBeastForms()，由怪物資料庫的同步索引算出）裡的形態才會在跑團顯示、可以變形。
  const druidBeastForms = () => globalScope.getDruidBeastForms?.() || [];
  const findDruidBeastForm = key => druidBeastForms().find(form => form.key === key);
  function isVisibleDruidForm(key) {
    return Boolean(findDruidBeastForm(key));
  }

  // 已知形態與目前形態：存檔只記生物 ID，不看有沒有資料，查不到的（不在怪物資料庫、找不到的自訂生物）也照原值保留；
  // 不在清單的（包括私人內容才能選的形態）只是不顯示、不能變形、不算數量，存檔、JSON 與分享照原樣帶著。清單內與清單外各最多 8 種。
  function normalizeDruidState(value = {}) {
    const data = value && typeof value === "object" ? value : {};
    const exists = key => typeof key === "string" && key.length > 0 && key.length < 100;
    let visible = 0, hidden = 0;
    const knownForms = [...new Set(Array.isArray(data.knownForms) ? data.knownForms : [])].filter(exists)
      .filter(key => isVisibleDruidForm(key) ? visible++ < 8 : hidden++ < 8);
    const equipment = {};
    for (const key of ["armor", "main", "off", "other"]) {
      equipment[key] = ["wear", "drop", "merge"].includes(data.equipment?.[key]) ? data.equipment[key] : "merge";
    }
    return {
      knownForms,
      formKey: exists(data.formKey) ? data.formKey : "",
      ...(data.itemCrForm === true && exists(data.formKey) ? { itemCrForm: true } : {}),
      equipment,
      acOverride: Number.isInteger(data.acOverride) && data.acOverride >= 0 && data.acOverride <= 99 ? data.acOverride : null,
      companion: data.companion === true,
      beastUsed: Array.isArray(data.beastUsed) ? [...new Set(data.beastUsed.filter(key => typeof key === "string" && key.length < 100))].slice(0, 100) : []
    };
  }

  // 德魯伊那一筆的大地結社地貌（兼職 C7）：起始職業讀 #druid-land，兼職的德魯伊讀那一筆的職業選項
  // （character-rules.js 的 getCharacterClassOptionValue）；角色沒有德魯伊或沒有那個函式時照舊讀 #druid-land。
  function getDruidLandValue() {
    const value = globalScope.getCharacterClassOptionValue?.("druid", "druid-land");
    if (value !== undefined) return String(value || "");
    return document.getElementById("druid-land")?.value || "";
  }

  function getDruidContext() {
    const field = id => typeof document === "undefined" ? "" : document.getElementById(id)?.value || "";
    // 德魯伊的職業等級（不是德魯伊或等級未填時 0）。
    const druidEntry = typeof document === "undefined" ? null : getClassEntry("druid", { blank: 0 });
    const level = druidEntry?.level ?? 0;
    const rules = globalScope.getDruidWildShapeRules?.(level) || { known: 0, maximum: 0, hours: 0 };
    const druid = normalizeDruidState(combatState.druid);
    const slots = getCanonicalSpellSlotGroups();
    // 兼職（C7，決定 38）：「契約魔法」卡（契約法術位）也能付荒野夥伴、野性復甦；恢復一環法術位只恢復一般法術位。
    const pactSlots = typeof document === "undefined" ? null : getCanonicalPactSlotGroup();
    const incapacitated = isCharacterIncapacitated();
    const remaining = Math.max(0, rules.maximum - getBuiltInResourceSpent("druid-wild-shape"));
    return { level, rules, druid, slots, pactSlots, incapacitated, remaining,
      token: JSON.stringify([level, druid, slots, pactSlots, combatState.builtInResourceUsage, combatState.temporaryHp,
        // 德魯伊的子職與地貌：兼職德魯伊看那一筆（C7），起始職業照舊是 #subclass、#druid-land。
        incapacitated, druidEntry?.subclassId ?? field("subclass"), typeof document === "undefined" ? "" : getDruidLandValue(), ["str", "dex", "con", "wis", "armor", "mainHand", "offHand"].map(field)]) };
  }

  // 角色自己的屬性值：有效值（屬性欄原值加上生效中的魔法物品，character-rules.js 的 getEffectiveAbilityValue）。
  function readAbilityScore(ability) {
    return globalScope.getEffectiveAbilityValue?.(ability) ?? document.getElementById(ability)?.value ?? "";
  }

  // 魔法物品改變屬性時的有效值與來源（跑團畫面，getMagicEffects）。荒野形態的力敏體以野獸數值為原值：
  // 設定值類物品和野獸數值取較高，加值類加在野獸數值上並照上限；智力、感知、魅力照角色本身的有效值。
  function getAbilityEffect(ability) {
    const beast = getShapeForm();
    const effects = getMagicEffects();
    const effective = beast && PHYSICAL_ABILITIES.includes(ability)
      ? globalScope.calculateEffectiveAbilityScore?.(String(beast.abilities[ability]), effects?.abilities?.[ability] || [])
      : globalScope.getEffectiveAbilityScore?.(ability, effects);
    return effective?.changed ? effective : null;
  }

  const PHYSICAL_ABILITIES = Object.freeze(["str", "dex", "con"]);

  // 跑團畫面用的魔法物品效果（character-rules.js 的 getActiveMagicEffects）：荒野形態時物品跟著變身時每一格的選擇
  // （combatState.druid.equipment 的 armor／main／off／other），選「穿戴」的那一格照平常規則生效，融入、掉落的不算。
  // 加值、AC、豁免、技能、熟練加值、資源次數、優勢、提示、物品按鈕與物品法術都讀這裡。預設各格都是融入。
  function getMagicEffects() {
    if (!globalScope.getActiveMagicEffects) return null;
    const wildShape = getWildShapeEquipmentWear();
    return wildShape ? globalScope.getActiveMagicEffects({ wildShape }) : globalScope.getActiveMagicEffects();
  }

  // 荒野形態時每一格（護甲、主手、副手、其他）有沒有選穿戴：{ armor, main, off, other }；不是荒野形態時 null。
  // getMagicEffects 與自訂物品的效果來源（user-content.js）共用。
  function getWildShapeEquipmentWear() {
    if (!getShapeForm()) return null;
    const equipment = getShapeEquipment();
    return Object.fromEntries(["armor", "main", "off", "other"].map(key => [key, equipment[key] === "wear"]));
  }

  // 荒野形態期間不能施法；德魯伊 18 級「獸形施法」起可以（材料成分標有價格或會消耗的法術不行，由玩家自行判斷）。
  function isWildShapeCastingBlocked() {
    const profile = getActiveTransformationProfile();
    if (profile && getShapeForm()) return !profile.casting;
    return Boolean(getDruidForm()) && !canCastInDruidForm(getDruidContext().rules);
  }

  function canCastInDruidForm(rules) {
    return Boolean(rules.beastSpells || getEffectSources(["druid-wild-shape"]).some(entry => entry.effects?.wildShapeCasting));
  }

  function getDruidTemporaryHpGain(level) {
    const multipliers = getEffectSources(["druid-wild-shape"]).map(entry => entry.effects?.wildShapeTempHp?.multiplier).filter(Number.isInteger);
    return level * Math.max(1, ...multipliers);
  }

  function getDruidForm() {
    if (!combatState.druid?.formKey) return null;
    const context = getDruidContext();
    if (context.druid.itemCrForm && context.level >= 2 && !context.incapacitated) {
      const row = globalScope.BestiaryCatalog?.getRow(context.druid.formKey);
      if (globalScope.isDruidWildShapeCandidate?.(row, Infinity)) return globalScope.BestiaryCatalog.getTabletopView(row.id);
    }
    const form = findDruidBeastForm(context.druid.formKey);
    const cap = globalScope.getDruidWildShapeMaxCr?.(context.level, undefined, { includeItems: false })?.maxCr;
    if (context.incapacitated || !globalScope.isDruidBeastAllowed?.(form, context.level, cap)) return null;
    return globalScope.BestiaryCatalog?.getTabletopView(form.key) || null;
  }

  const transformationFeature = id => globalScope.UserContent?.getTransformationFeatures?.().find(profile => profile.featureId === id);
  const getActiveTransformation = () => combatState.transformations.active || null;
  const getActiveTransformationProfile = () => {
    const active = getActiveTransformation();
    return active ? transformationFeature(active.featureId) : null;
  };
  const getShapeEquipment = () => (getActiveTransformationProfile() && getActiveTransformation()?.equipment) || combatState.druid.equipment;
  const getShapeForm = () => {
    const active = getActiveTransformation();
    if (!active) return getDruidForm();
    const profile = getActiveTransformationProfile();
    if (!profile || isCharacterIncapacitated()) return null;
    const catalog = globalScope.BestiaryCatalog;
    const row = catalog?.getRow(active.formId);
    return globalScope.Transformation.candidate(row, profile) ? catalog.getTabletopView(active.formId) : null;
  };

  function getTransformationContext(featureId) {
    const profile = transformationFeature(featureId);
    if (!profile) return null;
    const active = getActiveTransformation();
    return { profile, active: active?.featureId === featureId ? active : null,
      known: [...(combatState.transformations.known[featureId] || [])], incapacitated: isCharacterIncapacitated(),
      resource: getClassEntityResource(profile, profile.spend ? 1 : 0) };
  }

  const transformationFailure = message => ({ ok: false, message });

  function setTransformationKnown(featureId, forms, previous) {
    const context = getTransformationContext(featureId);
    const rules = globalScope.Transformation;
    if (!context || globalScope.SHARE_MODE === true) return transformationFailure("目前無法變更此能力。");
    if (previous && JSON.stringify(previous) !== JSON.stringify(context.known)) return transformationFailure("已知形態已變更，請重新開啟。");
    const known = { ...combatState.transformations.known, [featureId]: forms };
    if (!rules.normalizeState({ known }) || forms.length > context.profile.known) return transformationFailure("已知形態資料或數量不符。");
    if (context.active && context.known.includes(context.active.formId) && !forms.includes(context.active.formId)) {
      return transformationFailure("請先解除目前形態，再移除該已知形態。");
    }
    const available = rules.maxCr(context.profile, rules.possibleWear());
    if (forms.some(id => !context.known.includes(id) && !rules.candidate(globalScope.BestiaryCatalog?.getRow(id), context.profile, available))) {
      return transformationFailure("請選擇符合類型、飛行限制和 CR 上限的生物。");
    }
    if (!forms.length) delete known[featureId];
    combatState.transformations.known = known;
    markStateChanged();
    return { ok: true };
  }

  function commitTransformation(featureId, { formId, equipment, keepHp } = {}) {
    const context = getTransformationContext(featureId);
    const rules = globalScope.Transformation;
    if (!context || globalScope.SHARE_MODE === true) return transformationFailure("目前無法使用此變身能力。");
    if (context.incapacitated) return transformationFailure("失能時無法變身。");
    if (isStateActive(POLYMORPH_STATE_ID)) return transformationFailure("請先解除變形術。");
    const active = { featureId, formId, equipment };
    if (!rules.normalizeState({ known: {}, active })) return transformationFailure("形態或裝備選擇不正確。");
    const row = globalScope.BestiaryCatalog?.getRow(formId);
    const cap = rules.maxCr(context.profile, rules.wearOf(equipment));
    if (!context.known.includes(formId) || !rules.candidate(row, context.profile, cap)) {
      return transformationFailure("這個已知形態超過目前 CR 上限，或不符合能力條件。");
    }
    if (!globalScope.BestiaryCatalog.getTabletopView(formId)) return transformationFailure("形態資料尚未載入。");
    if (!spendClassEntityResource(context.resource)) return transformationFailure(context.resource.text);
    combatState.druid.formKey = "";
    delete combatState.druid.itemCrForm;
    combatState.transformations.active = { ...active, equipment: { ...equipment } };
    if (!keepHp && context.profile.tempHp) combatState.temporaryHp = context.profile.tempHp;
    undoSnapshot = null;
    markStateChanged();
    return { ok: true };
  }

  function endTransformation(featureId) {
    if (getActiveTransformation()?.featureId !== featureId || globalScope.SHARE_MODE === true) {
      return transformationFailure("目前沒有這個形態。");
    }
    delete combatState.transformations.active;
    undoSnapshot = null;
    markStateChanged();
    return { ok: true };
  }

  function setTransformationActionUsed(actionId, used) {
    const active = getActiveTransformation();
    const action = getShapeForm()?.actions.find(entry => entry.id === actionId);
    if (!active || !action?.recovery || globalScope.SHARE_MODE === true) return transformationFailure("目前沒有這項形態資源。");
    const groups = { ...combatState.transformations.used };
    const set = new Set(groups[active.featureId] || []);
    const key = `${active.formId}:${actionId}`;
    if (used) set.add(key);
    else set.delete(key);
    if (set.size) groups[active.featureId] = [...set];
    else delete groups[active.featureId];
    if (!globalScope.Transformation.normalizeState({ known: {}, used: groups })) return transformationFailure("形態用量已達上限。");
    if (Object.keys(groups).length) combatState.transformations.used = groups;
    else delete combatState.transformations.used;
    markStateChanged();
    return { ok: true };
  }

  function isTransformationActionUsed(actionId) {
    const active = getActiveTransformation();
    return Boolean(active && combatState.transformations.used?.[active.featureId]?.includes(`${active.formId}:${actionId}`));
  }

  function loadActiveTransformation() {
    const active = getActiveTransformation();
    const catalog = globalScope.BestiaryCatalog;
    if (active && catalog?.has(active.formId) && !catalog.get(active.formId)) {
      return catalog.load().then(() => { scheduleRender(); return true; }).catch(() => false);
    }
    return Promise.resolve(false);
  }

  // 其他移動方式的來源：生效中魔法物品（getActiveMagicEffects().movement）與效果來源給的（getActiveEffectMovement()），
  // { swim, climb, fly: [{ value（呎數或 "speed"）, label }], hover: [來源…] }。荒野形態的移動方式由 getDruidSpeedText 另算。
  function getMovementSources(sources = getEffectSources()) {
    const magic = getMagicEffects()?.movement;
    const granted = globalScope.getActiveEffectMovement?.(sources) || null;
    const result = { swim: [], climb: [], fly: [], hover: [] };
    ["swim", "climb", "fly", "hover"].forEach((mode) => {
      result[mode] = [...(magic?.[mode] || []), ...(granted?.[mode] || [])];
    });
    return result;
  }

  // 其他移動方式（魔法物品與給予），例如「游泳 60・攀爬 30」：多個來源取最大，
  // 「等於速度」（speed）跟著 walk（目前的步行速度，含大步奔行）；walk 不是數字時略過等於速度的來源。沒有時為空字串。
  // 速度格的第二行小字（規劃 21.10）。
  function getMagicMovementText(walk, sources) {
    const movement = getMovementSources(sources);
    const parts = [["swim", "游泳"], ["climb", "攀爬"], ["fly", "飛行"]].flatMap(([mode, label]) => {
      const values = movement[mode].map(source => source.value === "speed" ? walk : source.value).filter(Number.isFinite);
      if (!values.length) return [];
      return [`${label} ${Math.max(...values)}${mode === "fly" && movement.hover.length ? "（懸停）" : ""}`];
    });
    return parts.join("・");
  }

  // 速度格：第一行步行速度，有其他移動方式時第二行小字。
  function appendMovementLine(element, walk, sources) {
    const text = getMagicMovementText(walk, sources);
    if (!text) return;
    const line = document.createElement("span");
    line.className = "tabletop-speed-extra";
    line.textContent = text;
    element.appendChild(line);
    return line;
  }

  // 變身時的穿戴（給效果來源的條件判斷）：{ armor（穿著護甲，不含盾牌）, heavyArmor, shield（拿著盾牌，沒受盾牌訓練也算） }。
  function getDruidWornState() {
    const equipment = getShapeEquipment();
    const armorName = document.getElementById("armor")?.value || "";
    const wearsArmor = equipment.armor === "wear";
    const isShield = globalScope.isShieldItem?.(armorName) === true;
    const armor = wearsArmor && armorName && !isShield ? globalScope.getArmorByName?.(armorName) || null : null;
    const shield = (equipment.off === "wear" && globalScope.isEffectiveEquippedShield?.() === true) || (wearsArmor && isShield);
    return { armor: Boolean(armor), heavyArmor: armor?.分類 === "重甲", shield };
  }

  // 荒野形態的速度：野獸的速度（效果來源的速度加值，例如迅捷步法 +10，條件照變身時的穿戴；extra 是大步奔行的 +10），
  // 加上生效中魔法物品的移動方式（同一種取最大，等於速度的跟著步行速度，速度至少的只看步行）。例如「步行 40 呎、游泳 40 呎」。
  function getDruidSpeedText(beast, extra = 0, sources = getEffectSources()) {
    const worn = getDruidWornState();
    const effects = getMagicEffects();
    const effectBonus = (globalScope.getEffectSpeedBonuses?.(effects || undefined, sources) || [])
      .filter(item => globalScope.isEffectConditionMet?.(item.condition, worn)).reduce((total, item) => total + item.value, 0);
    // 魔法物品的速度加值（自訂物品的奇物）照變身時的選擇（getMagicEffects：那一格選穿戴才算）。
    const bonus = effectBonus + (effects?.speed || 0) + extra;
    const speeds = new Map(Object.entries(beast.speeds).map(([label, feet]) => [label, feet + bonus]));
    // 野獸的速度名稱（bestiary.js 的 getTabletopView()）：步行、游泳、攀爬、飛行、挖掘。
    const label = mode => ({ walk: "步行", swim: "游泳", climb: "攀爬", fly: "飛行" })[mode];
    const movement = effects?.movement;
    // 形態沿用既有移動規則，並加入目前狀態給的移動方式。
    const stateMovement = globalScope.getActiveEffectMovement?.(sources.filter(entry => entry.state));
    const minimum = Math.max(movement?.minimum || 0, ...(stateMovement?.minimum.map(item => item.value) || []));
    if (minimum && speeds.has(label("walk"))) speeds.set(label("walk"), Math.max(speeds.get(label("walk")), minimum));
    const walk = speeds.get(label("walk"));
    ["swim", "climb", "fly"].forEach((mode) => {
      const values = [...(movement?.[mode] || []), ...(stateMovement?.[mode] || [])]
        .map(source => source.value === "speed" ? walk : source.value).filter(Number.isFinite);
      if (values.length) speeds.set(label(mode), Math.max(speeds.get(label(mode)) ?? 0, ...values));
    });
    const hover = movement?.hover.length || stateMovement?.hover.length ? label("fly") : "";
    return [...speeds].map(([name, feet]) => `${name} ${feet} 呎${name === hover ? "（懸停）" : ""}`).join("、");
  }

  // 變形中改到的數值（屬性力敏體、AC、速度）的來源名稱：[形態名稱]，沒變形時空陣列（renderEffectStat 的報讀文字）。
  function getDruidFormMarks() {
    const beast = getShapeForm();
    return beast ? [getDruidFormName(beast.key)] : [];
  }

  // 形態的中文名（荒野形態清單、怪物資料庫或自創生物）；都查不到時是生物 ID。
  function getDruidFormName(key) {
    return findDruidBeastForm(key)?.label || globalScope.BestiaryCatalog?.getRow?.(key)?.name || key;
  }

  // 找不到的形態（5e）：自創生物被刪除或不在這台裝置上（ID 是 user-creature-…，而且查不到或不在清單）。
  // 已知形態照原值保留、不算數量；目前形態保留、數值照原形算。其他查不到的 ID（私人內容等）照 5d 不顯示。
  const isUserCreatureKey = key => /^user-creature-/u.test(String(key || ""));
  function getDruidMissingForms() {
    const druid = normalizeDruidState(combatState.druid);
    const items = druid.knownForms.filter(key => isUserCreatureKey(key) && !isVisibleDruidForm(key))
      .map(key => ({ key, label: globalScope.BestiaryCatalog?.has?.(key) ? `${getDruidFormName(key)}（不符合荒野形態的條件）` : "找不到的自創生物" }));
    // 同名的（兩隻都找不到）接上作品 ID 的尾碼，清單與「移除」的報讀分得出來。
    return items.map(item => items.filter(other => other.label === item.label).length > 1
      ? { ...item, label: `${item.label}（${item.key.replace(/^user-creature-/u, "")}）` } : item);
  }
  function getDruidMissingFormKey() {
    const key = combatState.druid?.formKey || "";
    return key && isUserCreatureKey(key) && !getDruidForm() && !getDruidContext().incapacitated ? key : "";
  }

  function getStateStatKeys(id) {
    if (id === "ac-display") return ["acBonus", "acMinimum", "acFinal", "unarmoredAc", "wildShapeAc"];
    if (id === "speed-display") return ["speedBonus", "movement"];
    if (id === "initiative-input") return ["initiativeBonus", "checkBonus"];
    if (id.startsWith("save-")) return ["saveBonus"];
    if (id.startsWith("skill-") || id === "passive-perception") return ["checkBonus", "skills", "expertise"];
    return [];
  }

  function getStateStatDifference(id, sources, magic, abilityScore, manualAc) {
    const keys = getStateStatKeys(id);
    if (!keys.length) return 0;
    sources ||= getEffectSources();
    if (!sources.some(entry => entry.state && keys.some(key => entry.effects?.[key]))) return 0;
    const permanent = sources.filter(entry => !entry.state);
    const effects = magic || getMagicEffects() || undefined;
    const useManualAc = Number.isFinite(manualAc) && !globalScope.isAutomaticKeyStatsEnabled?.()
      && sources.some(entry => entry.state && entry.effects?.acMinimum && !entry.effects.acMinimum.wildShapeOnly);
    const calculate = (active, baseAcOffset = 0) => {
      if (id === "ac-display") {
        const options = globalScope.getArmorClassCalculationOptions(effects, active);
        if (useManualAc) options.effectAcMinimums = options.effectAcMinimums.filter(item => item.state);
        return globalScope.calculateArmorClass({ ...options, baseAcOffset });
      }
      if (id === "speed-display") return globalScope.getCharacterSpeedBreakdown?.(globalScope.getSpeedCalculationOptions?.(effects, active))?.total;
      return globalScope.getDerivedCheckTotal?.(id === "passive-perception" ? "skill-察覺" : id, effects, active, abilityScore);
    };
    const before = calculate(permanent);
    if (!Number.isFinite(before)) return 0;
    const baseline = useManualAc ? manualAc : before;
    const after = calculate(sources, baseline - before);
    return Number.isFinite(after) ? after - baseline : 0;
  }

  function getStateStatLabels(sources, keys) {
    const ids = new Set(sources.filter(entry => entry.state && keys.some(key => entry.effects?.[key])).map(entry => entry.state));
    return ids.size ? getStateDefinitions().filter(state => ids.has(state.id)).map(state => state.activeLabel) : [];
  }

  function getDruidEffectiveValue(id, fallback, effectSources, compareMageArmor = false) {
    const read = key => document.getElementById(key)?.value || "0";
    const original = fallback ?? read(id);
    if (id === "ac-display") {
      const fixed = globalScope.getActiveEffectAcFinal?.(effectSources || getEffectSources());
      if (fixed) return String(fixed.value);
    }
    const beast = getShapeForm();
    if (!beast) {
      if (id === "ac-display" && compareMageArmor) {
        const options = globalScope.getArmorClassCalculationOptions(getMagicEffects(), effectSources);
        options.unarmoredBaseAc = Math.max(options.unarmoredBaseAc || 0, mageArmorRule.unarmoredBaseAc);
        return String(globalScope.calculateArmorClass(options) ?? original);
      }
      const base = parseRollModifier(id === "speed-display" ? String(original).replace(/\s*呎$/u, "") : original);
      if (base === null) return original;
      const adjustment = getStateStatDifference(id, effectSources, null, null, id === "ac-display" ? base : undefined);
      if (!adjustment) return original;
      if (id === "speed-display") return `${base + adjustment} 呎`;
      if (id === "ac-display" || id === "passive-perception") return String(base + adjustment);
      return globalScope.formatSignedValue(base + adjustment);
    }
    // 荒野形態的魔法物品跟著變身時每一格的選擇（getMagicEffects）：角色自己的屬性是這時的有效值，
    // 技能、豁免、先攻欄裡不生效的魔法物品加上的部分（屬性、技能加值、檢定加值、熟練加值、豁免加值）先扣掉，再換成野獸的屬性。
    // 力敏體以野獸數值為原值套用生效中的屬性物品（getAbilityEffect）。自動計算關閉時欄位是玩家手填的數字，當作沒有物品加值，只換算屬性。
    const formEffects = getMagicEffects();
    const own = key => Number(globalScope.getEffectiveAbilityValue?.(key, formEffects) ?? read(key)) || 0;
    const score = key => PHYSICAL_ABILITIES.includes(key) ? getAbilityEffect(key)?.score ?? beast.abilities[key] : own(key);
    const mod = key => globalScope.calculateAbilityModifier(score(key));
    const signed = value => globalScope.formatSignedValue(value);
    const magicPart = () => {
      if (!globalScope.isAutomaticKeyStatsEnabled?.() || typeof globalScope.getDerivedCheckTotal !== "function") return 0;
      const withItems = globalScope.getDerivedCheckTotal(id);
      const inForm = globalScope.getDerivedCheckTotal(id, formEffects);
      return Number.isFinite(withItems) && Number.isFinite(inForm) ? withItems - inForm : 0;
    };
    const check = (ability, beastTotal, rankBonus = 0) =>
      signed(globalScope.calculateWildShapeCheck(Number(original) - magicPart() + rankBonus, own(ability), score(ability), beastTotal)
        + getStateStatDifference(id, effectSources, formEffects, score) - rankBonus);
    if (/^(str|dex|con|int|wis|cha)-mod$/.test(id)) return signed(mod(id.slice(0, 3)));
    if (/^save-(str|dex|con|int|wis|cha)$/.test(id)) return check(id.slice(5), beast.saves?.[id.slice(5)]);
    if (id.startsWith("skill-")) {
      const key = id.slice(6);
      const ability = globalScope.CharacterSkillAbilities?.[key];
      if (!ability) return original;
      const sources = effectSources || getEffectSources();
      const ranked = sources.filter(entry => entry.state && (entry.effects?.skills?.includes(key) || entry.effects?.expertise?.includes(key)));
      if (!ranked.length) return check(ability, beast.skills[key]);
      // 先用角色的暫時熟練和野獸技能擇高，再加上作用於檢定的加值。
      const rankSources = sources.filter(entry => !entry.state).concat(ranked.map(entry => ({ ...entry,
        effects: { skills: entry.effects.skills, expertise: entry.effects.expertise } })));
      return check(ability, beast.skills[key], getStateStatDifference(id, rankSources, formEffects, score));
    }
    if (id === "initiative-input") return check("dex");
    if (id === "passive-perception") {
      const perception = Number(getDruidEffectiveValue("skill-察覺", read("skill-察覺"), effectSources));
      return String(Number(original) - Number(read("skill-察覺")) + perception);
    }
    if (id === "speed-display") return getDruidSpeedText(beast, 0, effectSources);
    if (id === "ac-display") {
      const equipment = getShapeEquipment();
      const acOverride = getActiveTransformation() ? null : combatState.druid.acOverride;
      if (acOverride !== null) return String(acOverride);
      const armorName = read("armor");
      const armor = equipment.armor === "wear" ? globalScope.getArmorByName?.(armorName) || null : null;
      const shield = ((equipment.off === "wear" && globalScope.isEffectiveEquippedShield?.())
        || (equipment.armor === "wear" && globalScope.isShieldItem?.(armorName)))
        && globalScope.isShieldProficient?.() !== false;
      // 魔法物品依變身時的選擇：穿著的護甲、盾牌照算，其他格選穿戴時戒指、斗篷等的 AC 加值也算（formEffects.ac.other）。
      const magicAc = formEffects?.ac;
      const shieldMagic = shield ? magicAc?.shield || 0 : 0;
      const otherMagic = magicAc?.other || 0;
      // 效果來源（第 7 步）：AC 加值照變身時的穿戴算條件、屬性調整值用這時的屬性；中甲敏捷上限只在穿著護甲時；
      // 無甲 AC 不和野獸的 AC 比（21.33）。
      const sources = effectSources || getEffectSources();
      const effectOptions = globalScope.getEffectArmorClassOptions?.(formEffects, score, sources, { wildShape: true }) || {};
      const worn = getDruidWornState();
      if (armor) return String(globalScope.calculateArmorClass({ armor, hasArmor: true, className: "druid",
        dexterityScore: score("dex"), constitutionScore: score("con"), wisdomScore: score("wis"), charismaScore: score("cha"),
        hasShield: shield, hasAnyShield: worn.shield, magicBonus: (magicAc?.armor || 0) + shieldMagic + otherMagic,
        effectAcBonuses: effectOptions.effectAcBonuses, effectAcMinimums: effectOptions.effectAcMinimums,
        mediumArmorDexMax: effectOptions.mediumArmorDexMax }));
      // 沒穿護甲時，大法師法袍等的基礎 AC（unarmoredAc＋敏捷）和野獸的 AC 取較高。
      const unarmored = formEffects?.unarmoredAc ? formEffects.unarmoredAc + mod("dex") : 0;
      const effectAc = (effectOptions.effectAcBonuses || []).filter(item => globalScope.isEffectConditionMet?.(item.condition, { ...worn, armor: false }))
        .reduce((total, item) => total + item.value, 0);
      const beastFloors = sources.flatMap(entry => {
        const formula = entry.effects?.wildShapeAc;
        return formula ? [formula.base + mod(formula.ability)] : [];
      });
      const stateFormulas = (effectOptions.effectUnarmoredAc || [])
        .filter(item => item.state && globalScope.isEffectConditionMet?.(item.condition, worn))
        .map(item => item.base + mod("dex") + (item.abilityModifier || 0));
      const minimums = (effectOptions.effectAcMinimums || []).map(item => item.total);
      if (compareMageArmor) minimums.push(mageArmorRule.unarmoredBaseAc + mod("dex"));
      return String(Math.max(Number(beast.ac), unarmored, ...beastFloors, ...stateFormulas, ...minimums) + (shield ? 2 + shieldMagic : 0) + otherMagic + effectAc);
    }
    return original;
  }

  // Validate every component before mutating any resource. One save/event follows the complete operation.
  function commitDruidOperation(operation, selection = {}, token = "") {
    const context = getDruidContext();
    const { level, rules, remaining, slots, pactSlots, incapacitated } = context;
    const fail = message => ({ ok: false, message });
    if (level < 2) return fail("目前角色沒有荒野形態能力。");
    if (operation === "shape" && isStateActive("spell-polymorph")) return fail("請先解除變形，再使用荒野形態。");
    if (token && token !== context.token) return fail("角色或資源已變更，請重新開啟操作；未消耗資源。");
    const next = normalizeDruidState(context.druid);
    const usage = { ...combatState.builtInResourceUsage };
    const updates = [];
    let temporaryHp = combatState.temporaryHp;
    const takeWild = () => { usage["druid-wild-shape"] = rules.maximum - remaining + 1; };
    const availableSlot = [...slots, ...(pactSlots ? [pactSlots] : [])].flatMap(group => group.controls.map(control => ({ ...control, level: group.level })))
      .find(control => control.id === selection.slotId && !control.checked && !control.disabled);
    const recoveryKey = "druid-natural-recovery-spell-slots";
    const resurgenceKey = "druid-wild-resurgence-spell-slot";
    const magicianKey = "druid-nature-magician";
    if (["shape", "companion", "aid", "resurge-shape", "resurge-slot", "evergreen", "magician", "beast-use"].includes(operation) && incapacitated) return fail("失能或死亡時無法使用此能力。");
    if (operation === "known") {
      const keys = Array.isArray(selection.keys) ? [...new Set(selection.keys)] : [];
      if (!keys.length || keys.length > rules.known || keys.some(key => !globalScope.isDruidBeastAllowed(findDruidBeastForm(key), level))) return fail(`請選擇 1～${rules.known} 種符合等級的形態。`);
      if (next.formKey && isVisibleDruidForm(next.formKey) && !keys.includes(next.formKey)) return fail("請先解除目前形態，再移除該已知形態。");
      // 清單外的已知形態（這裡看不到、不能勾選）原樣保留，不被這次的選擇覆寫。
      next.knownForms = [...keys, ...next.knownForms.filter(key => !isVisibleDruidForm(key))];
    } else if (operation === "shape") {
      if (!remaining) return fail("荒野形態次數已耗盡。");
      if (next.knownForms.filter(isVisibleDruidForm).length > rules.known) return fail("等級已變更，請先調整已知形態數量。");
      const form = findDruidBeastForm(selection.key);
      const normalized = normalizeDruidState({ equipment: selection.equipment, acOverride: selection.acOverride });
      const wear = globalScope.Transformation?.wearOf(normalized.equipment);
      const cap = globalScope.getDruidWildShapeMaxCr(level, undefined, { wear }).maxCr;
      if (!next.knownForms.includes(selection.key) || !globalScope.isDruidBeastAllowed(form, level, cap)) return fail("請選擇符合等級及變身後裝備 CR 上限的已知形態。");
      next.formKey = selection.key;
      delete next.itemCrForm;
      const base = globalScope.getDruidWildShapeMaxCr(level, undefined, { includeItems: false }).maxCr;
      if (!globalScope.isDruidBeastAllowed(form, level, base)) next.itemCrForm = true;
      next.equipment = normalized.equipment;
      next.acOverride = normalized.acOverride;
      if (!selection.keepTemporaryHp) temporaryHp = getDruidTemporaryHpGain(level);
      takeWild();
    } else if (operation === "end") {
      next.formKey = "";
      delete next.itemCrForm;
    } else if (operation === "companion") {
      const blocker = getCastingBlocker();
      if (blocker.blocked) return fail(blocker.reason);
      if (selection.method === "wild" && remaining > 0) takeWild();
      else if (selection.method === "slot" && availableSlot) updates.push([availableSlot.id, true]);
      else return fail("所選資源已耗盡。");
      next.companion = true;
    } else if (operation === "end-companion") {
      next.companion = false;
    } else if (operation === "aid") {
      if (level < 3 || remaining < 1) return fail("大地之援需要等級 3 及 1 次荒野形態。");
      takeWild();
    } else if (operation === "resurge-shape") {
      if (level < 5 || remaining !== 0 || !availableSlot) return fail("需等級 5、荒野形態剩餘 0 次及一個可用法術位。");
      usage["druid-wild-shape"] = rules.maximum - 1;
      updates.push([availableSlot.id, true]);
    } else if (operation === "resurge-slot") {
      const slot = slots.find(group => group.level === 1)?.controls.find(control => control.checked && !control.disabled);
      if (level < 5 || !remaining || usage[resurgenceKey] || !slot) return fail("需要荒野形態次數、已消耗的一環位，且本次長休後尚未使用此用法。");
      takeWild();
      usage[resurgenceKey] = 1;
      updates.push([slot.id, false]);
    } else if (operation === "evergreen") {
      // 大德魯伊「常青荒野形態」：擲先攻時荒野形態已用完，恢復 1 次。
      if (!rules.archdruid || remaining !== 0 || rules.maximum < 1) return fail("需等級 20，且荒野形態剩餘 0 次。");
      usage["druid-wild-shape"] = rules.maximum - 1;
    } else if (operation === "magician") {
      // 大德魯伊「自然術者」：消耗 N 次荒野形態，恢復 1 個 2N 環的已消耗法術位（每次長休 1 次）。
      const count = Number(selection.count);
      const slot = Number.isInteger(count) && count >= 1 && count <= 4
        ? slots.find(group => group.level === count * 2)?.controls.find(control => control.checked && !control.disabled)
        : null;
      if (!rules.archdruid || usage[magicianKey] || !slot || count > remaining) return fail("需要足夠的荒野形態次數、對應環階已消耗的法術位，且本次長休後尚未使用自然術者。");
      usage["druid-wild-shape"] = rules.maximum - remaining + count;
      usage[magicianKey] = 1;
      updates.push([slot.id, false]);
    } else if (operation === "recover") {
      const selected = [...new Set(Array.isArray(selection.slotIds) ? selection.slotIds : [])];
      if (!selected.length) return fail("請選擇要恢復的法術位。");
      if (selected.length) {
        const spentSlots = slots.flatMap(group => group.controls.filter(control => control.checked && !control.disabled).map(control => ({ ...control, level: group.level })));
        const chosen = selected.map(id => spentSlots.find(control => control.id === id));
        if (level < 6 || usage[recoveryKey] || chosen.some(slot => !slot || slot.level >= 6)
          || chosen.reduce((sum, slot) => sum + slot.level, 0) > Math.ceil(level / 2)) return fail("法術位選擇超過自然恢復額度，或此能力已使用。");
        chosen.forEach(slot => updates.push([slot.id, false]));
        usage[recoveryKey] = 1;
      }
    } else if (operation === "beast-use" || operation === "beast-recharge") {
      const beast = getDruidForm();
      const action = beast?.actions?.find(item => item.id === selection.actionId);
      if (!action?.recovery) return fail("目前沒有這項野獸資源。");
      const key = `${beast.key}:${action.id}`;
      if (operation === "beast-use") {
        if (next.beastUsed.includes(key)) return fail("此能力需要恢復後才能再次使用。");
        next.beastUsed.push(key);
      } else next.beastUsed = next.beastUsed.filter(item => item !== key);
    } else if (operation === "forget") {
      // 拿掉一種已知形態（找不到的自創生物、刪除作品時）：正變成它時一起解除，不退次數。
      const key = String(selection.key || "");
      if (!next.knownForms.includes(key) && next.formKey !== key) return fail("已知形態裡沒有這一種。");
      next.knownForms = next.knownForms.filter(item => item !== key);
      if (next.formKey === key) { next.formKey = ""; next.beastUsed = []; }
    } else return fail("未知的德魯伊操作。");
    const controls = updates.map(([id, checked]) => ({ control: document.getElementById(id), checked }));
    if (controls.some(({ control }) => !control || control.type !== "checkbox" || control.disabled)) return fail("法術位已變更；未消耗資源。");
    if (operation === "shape") delete combatState.transformations.active;
    combatState.druid = next;
    undoSnapshot = null;
    combatState.builtInResourceUsage = usage;
    combatState.temporaryHp = temporaryHp;
    controls.forEach(({ control, checked }) => { control.checked = checked; });
    controls.forEach(({ control }) => dispatchCanonicalCastUpdate(control));
    markStateChanged();
    globalScope.TabletopDruid?.render?.();
    return { ok: true, operation, aidDice: rules.aidDice };
  }

  function reviveFromZeroHpCondition() {
    const unconsciousRemoved = removeActiveCondition("unconscious");
    const incapacitatedRemoved = removeActiveCondition("incapacitated");
    const proneAdded = addActiveCondition("prone");

    return unconsciousRemoved || incapacitatedRemoved || proneAdded;
  }

  function getRevivedConditionMessage() {
    return combatState.activeConditions.includes("incapacitated")
      ? "已解除昏迷，其他狀態仍造成失能，仍為倒地。"
      : "已解除昏迷與失能，仍為倒地。";
  }

  function becomeStable() {
    if (combatState.heroicSacrifice) {
      return false;
    }

    const changed =
      !combatState.deathSaveStable
      || combatState.deathSaveSuccesses > 0
      || combatState.deathSaveFailures > 0;

    combatState.deathSaveSuccesses = 0;
    combatState.deathSaveFailures = 0;
    combatState.deathSaveStable = true;
    enterDeathSaveCondition();

    return changed;
  }

  function readIntegerInput(input) {
    if (
      !input
      || String(input.value).trim() === ""
    ) {
      return null;
    }

    const numeric = Number(input.value);

    return Number.isSafeInteger(numeric)
      ? numeric
      : null;
  }

  function readCurrentHp() {
    const value =
      readIntegerInput(
        elements.currentHpSource
      );

    return value !== null && value >= 0
      ? value
      : null;
  }

  function readMaximumHp() {
    const value =
      readIntegerInput(
        elements.maximumHpSource
      );

    return value !== null && value >= 0
      ? value
      : null;
  }

  // 玩家從角色卡進入跑團模式時，當前HP 空白就帶入最大HP；導覽的預覽不經過這裡，不改玩家資料。
  function fillEmptyCurrentHp() {
    if (!elements.currentHpSource || elements.currentHpSource.value.trim() !== "") return;
    const maximumHp = readMaximumHp();
    if (maximumHp > 0) setCurrentHp(maximumHp);
  }

  function setCurrentHp(value) {
    if (!elements.currentHpSource) {
      return;
    }

    isUpdatingHp = true;

    try {
      elements.currentHpSource.value =
        value === null
          ? ""
          : String(
              toNonNegativeInteger(value)
            );

      elements.currentHpSource.dispatchEvent(
        new Event(
          "input",
          { bubbles: true }
        )
      );

      elements.currentHpSource.dispatchEvent(
        new Event(
          "change",
          { bubbles: true }
        )
      );
    } finally {
      isUpdatingHp = false;
    }
  }

  function restoreHitPoints(
    amount,
    { sourceLabel = "治療" } = {}
  ) {
    const safeAmount =
      toNonNegativeInteger(amount);

    if (safeAmount <= 0) {
      return Object.freeze({
        ok: false,
        reason: "invalid-amount",
        requestedAmount: safeAmount,
        restoredHp: 0
      });
    }

    const currentHp = readCurrentHp();
    if (currentHp === null) {
      return Object.freeze({
        ok: false,
        reason: "current-hp-unavailable",
        requestedAmount: safeAmount,
        restoredHp: 0
      });
    }

    const maximumHp = readMaximumHp();
    if (maximumHp === null || maximumHp <= 0) {
      return Object.freeze({
        ok: false,
        reason: "maximum-hp-unavailable",
        requestedAmount: safeAmount,
        restoredHp: 0
      });
    }

    const result = applyHealingState(
      currentHp,
      maximumHp,
      safeAmount
    );
    if (result.restoredHp <= 0) {
      return Object.freeze({
        ok: true,
        reason: "at-maximum-hp",
        requestedAmount: safeAmount,
        restoredHp: 0,
        currentHp
      });
    }

    undoSnapshot = createLifeSnapshot();
    setCurrentHp(result.currentHp);

    const revived = currentHp === 0
      && result.currentHp > 0;
    if (result.currentHp > 0) {
      clearCriticalLifeState();
      if (revived) reviveFromZeroHpCondition();
    }

    const label = String(sourceLabel || "治療");
    markStateChanged(
      revived
        ? `${label}回復 ${result.restoredHp} 點 HP；${getRevivedConditionMessage()}`
        : `${label}回復 ${result.restoredHp} 點 HP。`
    );

    return Object.freeze({
      ok: true,
      reason: "",
      requestedAmount: safeAmount,
      restoredHp: result.restoredHp,
      currentHp: result.currentHp,
      revived
    });
  }

  function markHeroicSacrifice({
    forceHpZero = true
  } = {}) {
    const changed =
      !combatState.heroicSacrifice
      || combatState.deathSaveStable;

    combatState.heroicSacrifice = true;
    combatState.deathSaveStable = false;

    if (
      forceHpZero
      && readCurrentHp() !== 0
    ) {
      setCurrentHp(0);
    }

    return changed;
  }

  function addDeathSaveFailures(
    amount = 1
  ) {
    if (combatState.heroicSacrifice) {
      return Object.freeze({
        added: 0,
        total:
          combatState.deathSaveFailures,
        heroicSacrifice: true
      });
    }

    const safeAmount =
      toNonNegativeInteger(amount);

    enterDeathSaveCondition();
    combatState.deathSaveStable = false;

    const previous =
      combatState.deathSaveFailures;

    combatState.deathSaveFailures =
      Math.min(
        3,
        previous + safeAmount
      );

    if (
      combatState.deathSaveFailures >= 3
    ) {
      markHeroicSacrifice({
        forceHpZero: true
      });
    }

    return Object.freeze({
      added:
        combatState.deathSaveFailures
        - previous,
      total:
        combatState.deathSaveFailures,
      heroicSacrifice:
        combatState.heroicSacrifice
    });
  }

  function addDeathSaveSuccesses(
    amount = 1
  ) {
    if (
      combatState.heroicSacrifice
      || combatState.deathSaveStable
    ) {
      return Object.freeze({
        added: 0,
        total:
          combatState.deathSaveSuccesses,
        stable:
          combatState.deathSaveStable
      });
    }

    const safeAmount =
      toNonNegativeInteger(amount);

    enterDeathSaveCondition();
    const previous =
      combatState.deathSaveSuccesses;

    combatState.deathSaveSuccesses =
      Math.min(
        3,
        previous + safeAmount
      );

    const reachedStable =
      combatState.deathSaveSuccesses >= 3;

    if (reachedStable) {
      becomeStable();
    }

    return Object.freeze({
      added: reachedStable
        ? 3 - previous
        : combatState.deathSaveSuccesses
          - previous,
      total:
        combatState.deathSaveSuccesses,
      stable:
        combatState.deathSaveStable
    });
  }

  function createLifeSnapshot() {
    return {
      druidFormKey: combatState.druid?.formKey || "",
      druidItemCrForm: combatState.druid?.itemCrForm === true,
      activeTransformation: getActiveTransformation(),
      activeStates: normalizeActiveStates(combatState.activeStates),
      polymorphConcentration: combatState.concentrationSpellId === "polymorph"
        && getActiveStateRecord(POLYMORPH_STATE_ID)?.by === "self",
      currentHp: readCurrentHp(),
      temporaryHp:
        combatState.temporaryHp,
      deathSaveSuccesses:
        combatState.deathSaveSuccesses,
      deathSaveFailures:
        combatState.deathSaveFailures,
      deathSaveStable:
        combatState.deathSaveStable,
      heroicSacrifice:
        combatState.heroicSacrifice,
      activeConditions: [
        ...combatState.activeConditions
      ]
    };
  }

  function scheduleCharacterSave() {
    if (
      typeof globalScope
        .scheduleSaveAllFields
        === "function"
    ) {
      globalScope.scheduleSaveAllFields();
    }
  }

  function emitStateChange() {
    globalScope.dispatchEvent?.(
      new CustomEvent(
        "tabletopstatechange",
        {
          detail: collectState()
        }
      )
    );
  }

  function markStateChanged(
    message = "", { saved = false } = {}
  ) {
    render();
    if (!saved) scheduleCharacterSave();

    if (message) {
      announce(message);
    }

    emitStateChange();
  }

  function announce(message) {
    if (!elements.liveStatus) {
      return;
    }

    elements.liveStatus.textContent = "";

    globalScope.requestAnimationFrame(
      () => {
        elements.liveStatus.textContent =
          message;
      }
    );
  }

  function setFormError(
    input,
    errorElement,
    message = ""
  ) {
    if (!input || !errorElement) {
      return;
    }

    const hasError = !!message;

    input.setAttribute(
      "aria-invalid",
      String(hasError)
    );

    errorElement.textContent = message;

    if (hasError) {
      input.focus();
    }
  }

  function parseOperationAmount(
    input,
    {
      allowZero = false
    } = {}
  ) {
    const raw =
      String(
        input?.value || ""
      ).trim();

    if (!/^\d+$/.test(raw)) {
      return null;
    }

    const value = Number(raw);

    if (
      !Number.isSafeInteger(value)
      || value < (
        allowZero ? 0 : 1
      )
    ) {
      return null;
    }

    return value;
  }

  function getSelectedLabel(
    id,
    fallback
  ) {
    const select =
      document.getElementById(id);

    if (
      !(select instanceof HTMLSelectElement)
      || !select.value
    ) {
      return fallback;
    }

    return (
      select.selectedOptions[0]
        ?.textContent
        ?.trim()
      || fallback
    );
  }

  function getDisplayValue(
    id,
    suffix = ""
  ) {
    const input =
      document.getElementById(id);

    const value =
      input && "value" in input
        ? String(input.value).trim()
        : "";

    return value
      ? `${value}${suffix}`
      : "—";
  }

  function getReadOnlySourceValue(source) {
    if (!source) return "—";

    const value =
      "value" in source
        ? String(source.value).trim()
        : String(source.textContent || "").trim();

    return value || "—";
  }

  function parseRollModifier(value) {
    const normalized = String(value ?? "")
      .trim()
      .replace(/−/g, "-")
      .replace(/＋/g, "+");
    if (!/^[+-]?\d+$/.test(normalized)) return null;
    const modifier = Number(normalized);
    return Number.isSafeInteger(modifier) ? modifier : null;
  }

  function createQuickRollButton(text, label, request, className = "tabletop-inline-roll", onRoll = null) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = text;
    button.disabled = !request || !globalScope.DiceRoller?.isEnabled?.();
    button.setAttribute("aria-label", button.disabled ? `${label}；請先開啟擲骰系統` : `擲${label}`);
    button.addEventListener("click", () => {
      const result = globalScope.DiceRoller?.roll?.({ ...request, label });
      if (result && typeof onRoll === "function") onRoll(result);
    });
    return button;
  }

  function createReadOnlyValue(label, value, className, role = "", rollLabel = "") {
    const item = document.createElement("span");
    item.className = className;
    if (role) item.setAttribute("role", role);

    const name = document.createElement("span");
    name.className = `${className}__label`;
    name.textContent = label;

    const number = document.createElement("strong");
    number.className = `${className}__value`;
    number.textContent = value;

    const modifier = parseRollModifier(value);
    if (rollLabel) {
      const button = createQuickRollButton(
        "",
        rollLabel,
        modifier === null ? null : {
          count: 1,
          sides: 20,
          modifier,
          includeModifier: true
        }
      );
      button.append(name, number);
      item.appendChild(button);
    } else {
      item.append(name, number);
    }
    return item;
  }

  function getAbilityLabel(ability) {
    return document.querySelector(
      `label[for="prof-${ability}"] .save-full`
    )?.textContent?.trim() || ability.toUpperCase();
  }

  function getSelectedRace() {
    return document.getElementById("race")?.value || "";
  }

  // 目前種族所選的血統選項值（種族內容檔 choice 的選單）；沒有血統選擇時為空字串。
  function getSelectedRaceChoice() {
    const choiceId = globalScope.getRaceRules?.(getSelectedRace())?.choice?.id;
    return choiceId ? document.getElementById(choiceId)?.value || "" : "";
  }

  // 來源的顯示文字「名稱（種類）」：種類名稱只在 character-rules.js 決定（formatEffectSourceLabel）；純 Node 驗證沒有那個函式時只寫名稱。
  function formatSourceLabel(kind, label) {
    return globalScope.formatEffectSourceLabel ? globalScope.formatEffectSourceLabel({ kind, label }) : String(label ?? "");
  }

  // 黑暗視覺取種族、給予（含魔鬼視界等內建祈喚）與魔法物品的最大值（規劃 20.2、21.2 的 5.4）；來源寫在後面：
  // 只有一個來源時寫名稱，多個時寫「取最大：矮人（種族）120 呎、夜行者（專長）60 呎」。
  function getDarkvisionEntry() {
    const beast = getShapeForm();
    // 荒野形態：只列野獸的特殊感官（黑暗視覺等）；沒有時這行不出現（被動察覺看總覽）。
    if (beast) return beast.senseList?.length ? { label: "形態感官", detail: beast.senseList.map(sense => `${sense.label} ${sense.feet} 呎`).join("、") } : null;
    const sources = [];
    // 種族黑暗視覺（種族內容檔；所選血統有 darkvision 時以血統為準，例如卓爾 120 呎）。
    const race = getSelectedRace();
    const racialRange = globalScope.getRaceChoiceOption?.(race, getSelectedRaceChoice())?.darkvision
      ?? globalScope.getRaceRules?.(race)?.darkvision ?? 0;
    if (racialRange) sources.push({ value: racialRange, label: formatSourceLabel("race", globalScope.getRaceRules?.(race)?.name || race) });
    // 魔鬼視界的 120 呎是內容檔祈喚的 grants（效果來源「魔鬼視界（魔能祈喚）」）；「魔法黑暗」那句詞彙表沒有，看祈喚 ID。
    const hasDevilsSight = Boolean(globalScope.hasWarlockInvocation?.("warlock-devils-sight"));
    sources.push(...(globalScope.getActiveEffectNumbers?.("darkvision", getEffectSources()) || []));
    (getMagicEffects()?.hints || []).filter(hint => hint.darkvision > 0 && !sources.some(item => item.label === formatSourceLabel("item", hint.label)))
      .forEach(hint => sources.push({ value: hint.darkvision, label: formatSourceLabel("item", hint.label) }));
    if (!sources.length) return null;
    const range = Math.max(...sources.map(item => item.value));
    const ordered = [...sources].sort((a, b) => b.value - a.value);

    return {
      label: "黑暗視覺",
      value: `${range} 呎`,
      detail: hasDevilsSight
        ? "可在魔法黑暗、非魔法黑暗與微光中正常視物。"
        : "",
      source: ordered.length > 1 ? `取最大：${ordered.map(item => `${item.label}${item.value} 呎`).join("、")}` : ordered[0].label
    };
  }

  // 契術師「洞幽燭微」祈喚（15 級以上）：30 呎真實視覺。荒野形態等其他感官來源不在這裡。
  function getWitchSightEntry() {
    // 契術師的職業等級（等級未填時 0 級）。
    const warlockLevel = getClassEntry("warlock", { blank: 0 })?.level ?? 0;
    const hasWitchSight = warlockLevel >= 15
      && Boolean(globalScope.hasWarlockInvocation?.("warlock-witch-sight"));
    return hasWitchSight ? { label: "真實視覺", value: "30 呎" } : null;
  }

  // 技能頁「感官」一行（規劃 21.12）：黑暗視覺（取最大）與真實視覺合成「感官：黑暗視覺 120 呎、真實視覺 30 呎。」，
  // 來源點那一行展開；荒野形態的「形態感官」照舊自己一行。都在「能力提醒」組。
  function getSensesEntries() {
    const darkvision = getDarkvisionEntry();
    const witchSight = getWitchSightEntry();
    const entries = [];
    const parts = [];
    const sources = [];
    if (darkvision?.label === "形態感官") entries.push(darkvision);
    else if (darkvision) {
      parts.push(`黑暗視覺 ${darkvision.value}${darkvision.detail ? `（${darkvision.detail.replace(/。$/u, "")}）` : ""}`);
      sources.push({ name: "黑暗視覺", text: darkvision.source });
    }
    if (witchSight) {
      parts.push(`真實視覺 ${witchSight.value}`);
      sources.push({ name: "真實視覺", text: "洞幽燭微（魔能祈喚）" });
    }
    if (parts.length) entries.push({ label: "感官", detail: `${parts.join("、")}。`, sources });
    return entries.map(entry => ({ ...entry, group: "ability" }));
  }

  // 種族的傷害抗性（種族內容檔：特質的 resistances 與所選血統的 resistance，例如龍族血統、邪魔遺贈）：[{ type, label: 「矮人（種族）」 }]。
  function getRaceResistanceSources() {
    const race = getSelectedRace();
    const option = globalScope.getRaceChoiceOption?.(race, getSelectedRaceChoice());
    const label = formatSourceLabel("race", globalScope.getRaceRules?.(race)?.name || race);
    return [...(globalScope.getRaceRules?.(race)?.resistances || []), ...(option?.resistance ? [option.resistance] : [])].map(type => ({ type, label }));
  }

  /**
   * 「抗性」「免疫」：所有傷害類型合成一行（「抗性：毒素、冷凍、火焰，傷害減半。」），每一種的來源放在 sources，
   * 點那一行展開（規劃 20.2、21.12）；沒有時回傳 null。
   * 抗性來自種族、職業與子職能力（getClassResistanceSources）、元素親和、效果來源（getActiveEffectValues）與生效中魔法物品的提示；
   * 免疫來自效果來源與魔法物品提示。物品原本的提示照留。
   */
  function getDamageDefenseEntries(kind) {
    const byType = new Map();
    const add = (type, label) => {
      if (!type) return;
      const labels = byType.get(type) || [];
      if (label && !labels.includes(label)) labels.push(label);
      byType.set(type, labels);
    };
    if (kind === "resistances") {
      getRaceResistanceSources().forEach(item => add(item.type, item.label));
      // 兼職預備：職業與等級經 getCharacterClassEntries()（現在只有一筆），每個職業各自看自己的等級與子職。
      getClassEntries().forEach(({ classId, level, subclassId }) => {
        (globalScope.getClassResistanceSources?.(classId, level, subclassId) || []).forEach(item => add(item.type, item.label));
        const affinity = getSorcererElementalAffinityType(classId, level);
        if (affinity) add(affinity, formatSourceLabel("subclass", globalScope.getClassFeatureRules?.("sorcerer")?.find(feature => feature.id === "sorcerer-elemental-affinity")?.name || "元素親和"));
      });
    }
    (globalScope.getActiveEffectValues?.(kind, getEffectSources(), { showState: true }) || []).forEach(item => item.sources.forEach(label => add(item.value, label)));
    (getMagicEffects()?.hints || []).forEach(hint => (hint[kind] || []).forEach(type => add(type, formatSourceLabel("item", hint.label))));
    const types = [...byType].map(([type, labels]) => ({ name: globalScope.getDamageTypeLabel?.(type), text: labels.join("、") })).filter(item => item.name);
    if (!types.length) return null;
    return {
      label: kind === "resistances" ? "抗性" : "免疫",
      detail: `${types.map(item => item.name).join("、")}，${kind === "resistances" ? "傷害減半" : "傷害無效"}。`,
      sources: types.filter(item => item.text),
      group: "defense"
    };
  }

  // 狀態免疫（效果來源的 conditionImmunities）：一行列出全部，每一種的來源放在 sources。
  function getConditionImmunityEntry() {
    const values = globalScope.getActiveEffectValues?.("conditionImmunities", getEffectSources(), { showState: true }) || [];
    if (!values.length) return null;
    const items = values.map(item => ({ name: getConditionData().find(condition => condition.key === item.value)?.zh || item.value, text: item.sources.join("、") }));
    return { label: "狀態免疫", detail: `${items.map(item => item.name).join("、")}。`, sources: items.filter(item => item.text), group: "defense" };
  }

  // 子職能力依目前子職判斷（character-rules.js 的 hasClassFeature，以內容檔的能力 ID）；
  // 純 Node.js 驗證未載入職業資料時，視為預設子職：沿用職業與等級的判斷。
  function hasSubclassFeature(className, featureId, level, defaultClass, minimumLevel) {
    if (typeof globalScope.hasClassFeature === "function" && globalScope.getClassRules?.(className)) return globalScope.hasClassFeature(className, featureId, level);
    return className === defaultClass && level >= minimumLevel;
  }

  // 元素親和（術士）選的傷害類型：能力生效而且選了時回傳類型 ID，否則空字串（跑團「抗性」併進同一種的那一行）。
  function getSorcererElementalAffinityType(className, level) {
    const damageType = document.getElementById("sorcerer-elemental-affinity-damage-type")?.value || "";
    return damageType && hasSubclassFeature(className, "sorcerer-elemental-affinity", level, "sorcerer", 6) ? damageType : "";
  }

  // 角色的職業與等級（character-rules.js 的 getCharacterClassEntries()，options 同它的 blank；純 Node 驗證沒有那個函式時讀角色卡欄位）。
  function getClassEntries(options) {
    if (typeof globalScope.getCharacterClassEntries === "function") return globalScope.getCharacterClassEntries(null, options);
    const classId = document.getElementById("class")?.value || "";
    return classId ? [{ classId, level: Number.parseInt(document.getElementById("level")?.value || "", 10) || 0, subclassId: "" }] : [];
  }

  // 兼職預備（A3）：某個職業那一筆（沒有這個職業時 null）、起始職業那一筆（沒選職業時 null）。
  function getClassEntry(classId, options) {
    return getClassEntries(options).find(entry => entry.classId === classId) || null;
  }

  function getPrimaryClassEntry(options) {
    return getClassEntries(options)[0] || null;
  }

  function buildSorcererElementalAffinityEntry({ className, characterLevel, damageType }) {
    const level = Number.parseInt(characterLevel, 10) || 0;
    const damageTypeLabel = globalScope.getDamageTypeLabel?.(damageType) || "";
    if (!hasSubclassFeature(className, "sorcerer-elemental-affinity", level, "sorcerer", 6) || !damageTypeLabel) return null;
    return {
      label: "抗性",
      detail: `${damageTypeLabel}傷害減半。`
    };
  }

  function hasSelectedFeat(featName) {
    if (typeof globalScope.hasSelectedFeat === "function") return globalScope.hasSelectedFeat(featName);
    return Array.from(document.querySelectorAll("#feats-area select"))
      .some(select => select.value === featName);
  }

  function isWearingHeavyArmor() {
    if (getShapeForm() && getShapeEquipment().armor !== "wear") return false;
    const armorName = document.getElementById("armor")?.value || "";
    return globalScope.getArmorByName?.(armorName)?.分類 === "重甲";
  }

  // 熟練加值含魔法物品（sheet-checks.js 的 getProficiencyBonus）；荒野形態只算穿戴中的護甲與盾牌。
  function getCharacterProficiencyBonus() {
    // 熟練加值看總等級（沒選職業時照等級欄；等級未填時沒有）。
    const level = globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: null }) ?? null;
    if (!Number.isInteger(level) || level < 1) return null;
    const proficiencyBonus = Number(globalScope.getProficiencyBonus?.(getMagicEffects()) ?? globalScope.calculateProficiencyBonus?.(level));
    return Number.isFinite(proficiencyBonus) ? proficiencyBonus : null;
  }

  // 與跑團動作按鈕重複的總覽提醒改讀職業描述（class-content.generated.js）同一段落；段落缺少時不顯示，並由回歸檢查回報。
  function getClassOverviewEntry(label, className, descriptionId, extra = {}) {
    const detail = globalScope.ActionPanel?.getClassOverviewDescription?.(className, descriptionId) || "";
    return detail ? { label, detail, ...extra } : null;
  }

  // 職業能力的跑團提示：職業內容檔能力（與勾選中的選項）的 hint，panel 為 overview／skills／spells／weapons。
  // 文字取自 summary（沒有時為職業頁段落），依職業頁順序；hideWhenIncapacitated 的提示在失能時隱藏。
  // 總覽與技能頁的分組看 hint.group（defense 防禦，省略＝能力提醒）。
  function getClassHintEntries(panel) {
    const activeIds = getActiveStateIds();
    const isVisible = hint => hint?.panels.includes(panel) && (!hint.while || activeIds.includes(hint.while));
    // 每個職業看自己的職業等級（等級未填時 0 級）。
    return getClassEntries({ blank: 0 }).flatMap(({ classId: selectedClass, level: characterLevel, subclassId }) =>
      (globalScope.getClassFeatureRules?.(selectedClass, subclassId) || []).filter(feature => feature.level <= characterLevel).flatMap(feature => {
        const hints = [];
        // 自訂子職能力的單選組選了選項時，標題接選項名稱（「鏽紋刻印（寒鏽）」，user-content.js）。
        if (isVisible(feature.hint)) {
          hints.push({ label: globalScope.UserContent?.getSubclassFeatureLabel?.(feature.id) || feature.name, descriptionId: feature.id, hint: feature.hint });
        }
        (feature.options || []).forEach(option => {
          if (!isVisible(option.hint) || !(globalScope.isCharacterClassOptionChecked?.(option.id) ?? document.getElementById(option.id)?.checked)) return;
          hints.push({ label: option.name, descriptionId: `${selectedClass}-${option.id.slice(feature.id.length + 1)}`, hint: option.hint });
        });
        return hints.map(({ label, descriptionId, hint }) => getClassOverviewEntry(label, selectedClass, descriptionId,
          { group: getHintGroupKey(hint.group), ...(hint.hideWhenIncapacitated ? { hiddenWhenIncapacitated: true } : {}) }));
      })).concat((globalScope.getEffectiveBuiltinInvocations?.() || []).filter(invocation => isVisible(invocation.hint))
      // 內建魔能祈喚（勾著而且生效）的 hint：標題為祈喚名稱，文字為小節的 summary（class-features-ui.js）。
      .map(invocation => getClassOverviewEntry(invocation.name, "warlock", invocation.id,
        { group: getHintGroupKey(invocation.hint.group), ...(invocation.hint.hideWhenIncapacitated ? { hiddenWhenIncapacitated: true } : {}) })))
      .filter(Boolean);
  }

  // 角色目前職業（含子職）在此等級已取得的能力，依職業內容檔的能力 ID 判斷，不讀職業頁標題。
  // 每個職業看自己的職業等級（等級未填時 0 級）。
  function hasCurrentClassFeature(featureId) {
    return getClassEntries({ blank: 0 }).some(({ classId, level }) =>
      (globalScope.getClassFeatureRules?.(classId) || []).some(feature => feature.id === featureId && feature.level <= level));
  }

  function getPaladinAuraOverviewEntry() {
    if (!getClassEntry("paladin") || !hasCurrentClassFeature("paladin-aura-of-protection")) return null;
    const rawCharisma = String(readAbilityScore("cha") || "").trim();
    const charismaModifier = rawCharisma ? globalScope.calculateAbilityModifier?.(rawCharisma) : 0;
    const bonus = Math.max(1, Number.isFinite(charismaModifier) ? charismaModifier : 0);
    // 18 級靈氣擴張：範圍改為 30 呎。
    const range = hasCurrentClassFeature("paladin-aura-expansion") ? 30 : 10;
    return {
      label: "守護靈氣",
      detail: hasCurrentClassFeature("paladin-aura-of-devotion")
        ? `你與 ${range} 呎內盟友的豁免 +${bonus}，並免疫魅惑（已有的魅惑會暫停）。`
        : `你與 ${range} 呎內盟友的豁免 +${bonus}。`,
      hiddenWhenIncapacitated: true
    };
  }

  function getWarlockDarkOnesBlessingOverviewEntry() {
    // 臨時 HP 看契術師的職業等級（等級未填時 0 級）。
    const warlock = getClassEntry("warlock", { blank: 0 });
    if (!warlock || !hasCurrentClassFeature("warlock-dark-ones-blessing")) return null;
    const characterLevel = warlock.level;
    const rawCharisma = String(readAbilityScore("cha") || "").trim();
    const charismaModifier = rawCharisma ? globalScope.calculateAbilityModifier?.(rawCharisma) : 0;
    const temporaryHp = Math.max(1, characterLevel + (Number.isFinite(charismaModifier) ? charismaModifier : 0));
    return {
      label: "黑暗之賜",
      detail: `在你 10 呎內的敵對生物 HP 降到 0 時，你獲得 ${temporaryHp} 點臨時 HP（至少 1）。`
    };
  }

  function getSorcererElementalAffinitySpellEntry() {
    // 術士的職業等級（等級未填時 0 級）。
    const sorcerer = getClassEntry("sorcerer", { blank: 0 });
    if (!sorcerer || !hasSubclassFeature(sorcerer.classId, "sorcerer-elemental-affinity", sorcerer.level, "sorcerer", 6)) return null;
    const damageTypeSelect = document.getElementById("sorcerer-elemental-affinity-damage-type");
    if (!damageTypeSelect?.value) return null;
    const damageType = String(damageTypeSelect.selectedOptions?.[0]?.textContent || "").trim();
    if (!damageType) return null;
    const rawCharisma = String(readAbilityScore("cha") || "").trim();
    const charismaModifier = rawCharisma ? globalScope.calculateAbilityModifier?.(rawCharisma) : 0;
    const bonus = Number.isFinite(charismaModifier) ? charismaModifier : 0;
    const signedBonus = bonus >= 0 ? `+${bonus}` : String(bonus);
    return {
      label: "元素親和",
      detail: `施放造成${damageType}傷害的法術時，可在其中一次傷害擲骰 ${signedBonus}。`
    };
  }

  function getCharacterDefenseEntries() {
    const race = getSelectedRace();
    // 每個條目明確指定頁籤（總覽或技能），不依文字內容推斷。
    const inPanel = (entry, summaryPanel) => entry ? { ...entry, summaryPanel } : null;
    const entries = [
      ...getSensesEntries().map(entry => inPanel(entry, "skills")),
      // 抗性（種族、職業、元素親和、給予、魔法物品）合成一行；免疫、狀態免疫放在抗性後面。
      inPanel(getDamageDefenseEntries("resistances"), "overview"),
      inPanel(getDamageDefenseEntries("immunities"), "overview"),
      inPanel(getConditionImmunityEntry(), "overview")
    ].filter(Boolean);
    // 種族特質的跑團提示（種族內容檔的 hint）：標題為特質名稱，文字為 raceText 的 hints，頁籤為 hint.panels，分組為 hint.group。
    const raceHints = globalScope.getRaceText?.(race)?.hints || {};
    // 種族特質看總等級（沒選職業時照等級欄，空白時 0）。
    const level = globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 }) || 0;
    const racialDefenses = (globalScope.getRaceRules?.(race)?.traits || [])
      .filter(trait => trait.hint && (!trait.hint.while || isStateActive(trait.hint.while)) && Math.max(level, 1) >= trait.level)
      .flatMap(trait => trait.hint.panels.map(summaryPanel => ({ label: trait.name, detail: raceHints[trait.id], summaryPanel, group: getHintGroupKey(trait.hint.group) })));
    return entries.concat(racialDefenses);
  }

  // 失能（含麻痺、石化、震懾、昏迷帶入的失能）期間，失效的能力提醒直接隱藏。
  function isCharacterIncapacitated() {
    return combatState.heroicSacrifice || combatState.activeConditions.some(key =>
      ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].includes(key));
  }

  function withoutIncapacitatedEntries(entries) {
    return isCharacterIncapacitated() ? entries.filter(entry => !entry?.hiddenWhenIncapacitated) : entries;
  }

  // 跑團模式的豁免值：沿用荒野形態換算；角色卡不含守護靈氣，未失能時在此加上靈氣加值。
  function getTabletopSaveValue(ability, sources) {
    const id = `save-${ability}`;
    const value = getDruidEffectiveValue(id, getReadOnlySourceValue(document.getElementById(id)), sources);
    if (isCharacterIncapacitated()) return value;
    // 守護靈氣看聖騎士的職業等級。
    const paladin = getClassEntry("paladin", { blank: 0 });
    const auraBonus = Number(globalScope.getPaladinAuraSavingThrowBonus?.(
      paladin?.classId || "",
      paladin?.level ?? 0,
      readAbilityScore("cha") || "10"
    )) || 0;
    const modifier = parseRollModifier(value);
    if (!auraBonus || modifier === null) return value;
    return globalScope.formatSignedValue(modifier + auraBonus);
  }

  // 魔法物品的提示（內容檔 hints；getActiveMagicEffects() 只列目前生效的）：標題是物品名稱，panel 為 overview 或 skills，分組為 hint.group。
  // 荒野形態只列穿戴中的魔法護甲與盾牌的提示（getMagicEffects）。
  // 抗性、免疫只列在合併的「抗性」「免疫」那一行（getDamageDefenseEntries，來源寫物品名稱），物品的提示行只列其他部分（otherDetail），沒有其他部分就不列（規劃 21.32）。
  function getMagicItemHintEntries(panel) {
    return (getMagicEffects()?.hints || [])
      .filter(hint => hint.panel === panel && (hint.otherDetail ?? hint.detail))
      .map(hint => ({ label: hint.label, detail: hint.otherDetail ?? hint.detail, group: getHintGroupKey(hint.group) }));
  }

  // 專長的跑團提示（內容檔專長的 hints，依專長選單順序；選了而且可用才出現）：{熟練} 換成目前的熟練加值，
  // when: heavyArmor 只在穿重甲時出現。只列 group 符合 filter 的（法術頁把防禦類排在專注提示前面）。
  function getContentFeatHintEntries(panel, filter = () => true) {
    const rules = globalScope.getAllFeatRules?.() || {};
    return Object.entries(rules).flatMap(([featId, rule]) => (rule.source === "user" || !Array.isArray(rule.hints) || !hasSelectedFeat(featId) ? []
      : rule.hints.filter(hint => hint.panels.includes(panel) && (!hint.while || isStateActive(hint.while)) && filter(hint) && (hint.when !== "heavyArmor" || isWearingHeavyArmor())).map(hint => {
        const proficiencyBonus = getCharacterProficiencyBonus();
        const detail = hint.text.split("{熟練}").join(proficiencyBonus === null ? "「熟練加值」" : String(proficiencyBonus));
        return { label: hint.label, detail, ...(hint.hideWhenIncapacitated ? { hiddenWhenIncapacitated: true } : {}),
          ...(panel === "spells" ? {} : { group: getHintGroupKey(hint.group) }) };
      }))).concat([...(globalScope.UserContent?.getUserFeatHintEntries?.(panel) || []), ...(globalScope.UserContent?.getOptionLibraryHintEntries?.(panel) || [])]
      .filter(filter).map(entry => ({
      // 自訂專長每項效果的跑團提示（user-content.js）：同一個專長拿兩次只列一次；選項庫的選項（21.37）接在後面，重複選只列一次。
      label: entry.label, detail: entry.detail, ...(panel === "spells" ? {} : { group: getHintGroupKey(entry.group) })
    })));
  }

  // 技能頁的提示（規劃 21.12 的分組）。
  function getDefenseEntries() {
    const entries = getCharacterDefenseEntries().filter(entry => entry.summaryPanel === "skills");
    entries.push(...getClassHintEntries("skills"));
    entries.push(...getMagicItemHintEntries("skills"));
    if (hasCurrentClassFeature("paladin-aura-of-protection")) {
      entries.push({ label: "守護靈氣", detail: "額外豁免加值已自動計算。", hiddenWhenIncapacitated: true, group: "defense" });
    }
    entries.push(...getContentFeatHintEntries("skills"));
    const concentration = getConcentrationRollModeEntry();
    if (concentration) entries.push(concentration);
    return withoutIncapacitatedEntries(entries).concat(getConditionRuleEntries("skills"));
  }

  // 公開 API 相容：神佑醫者的提示（同職業內容檔 hint 的文字）。
  function getBlessedHealerEntry() {
    if (!getClassEntry("cleric") || !hasCurrentClassFeature("cleric-blessed-healer")) return null;
    return getClassOverviewEntry("神佑醫者", "cleric", "cleric-blessed-healer");
  }

  function getClassChoiceAlerts() {
    if (!getClassEntries().some(entry => ["cleric", "druid", "paladin", "ranger", "warlock", "sorcerer"].includes(entry.classId))) return [];
    return (globalScope.buildPdfPrecheckMessages?.() || [])
      .filter(entry => /神聖使命|原初使命|神佑打擊|元素狂怒|防守戰術|戰鬥風格|受祝福的勇者|德魯伊教戰士|魔能祈喚|超魔法/.test(entry.message))
      .map(entry => ({ label: "職業選項", detail: entry.message, warning: true, choiceTarget: entry }));
  }

  // 總覽的提示（規劃 21.12 的分組；職業選項缺項不分組，放在所有組上面）。
  function getOverviewRuleEntries() {
    const entries = getCharacterDefenseEntries().filter(entry => entry.summaryPanel === "overview");
    entries.push(...getClassChoiceAlerts());
    entries.push(...getClassHintEntries("overview"));
    entries.push(...getMagicItemHintEntries("overview"));
    entries.push(...getContentFeatHintEntries("overview"));
    const warlockDarkOnesBlessing = getWarlockDarkOnesBlessingOverviewEntry();
    if (warlockDarkOnesBlessing) entries.push({ ...warlockDarkOnesBlessing, group: "ability" });
    const paladinAura = getPaladinAuraOverviewEntry();
    if (paladinAura) entries.push({ ...paladinAura, group: "defense" });
    return withoutIncapacitatedEntries(entries.filter(Boolean)).concat(getConditionRuleEntries("overview"));
  }

  function getSpellRuleEntries() {
    const entries = getClassHintEntries("spells");
    const sorcererElementalAffinity = getSorcererElementalAffinitySpellEntry();
    if (sorcererElementalAffinity) entries.push(sorcererElementalAffinity);
    entries.push(...getContentFeatHintEntries("spells", hint => hint.group === "defense"));
    const concentration = getConcentrationRollModeEntry();
    if (concentration) entries.push(concentration);
    entries.push(...getContentFeatHintEntries("spells", hint => hint.group !== "defense"));
    return entries.concat(getConditionRuleEntries("spells"));
  }

  function getConditionRuleEntries(panel) {
    const keys = new Set(combatState.activeConditions);
    if (combatState.exhaustionLevel > 0) keys.add("exhaustion");
    return getTrackableStatusData().filter(condition => keys.has(condition.key)).flatMap(condition => {
      const indexes = condition.summaryPanels?.[panel] || [];
      return indexes.map(index => {
        // 提醒前已有狀態名，略去原文開頭的小標；完整原文仍由狀態說明顯示。
        let detail = String(condition.effects[index] || "").replace(/^[^：]{1,16}：/u, "");
        // 總覽與技能頁把同一個狀態合成一行（mergeConditionEntries）：力竭的標題寫等級，第一句就不再寫「目前力竭 N 級」。
        const merge = {};
        if (condition.key === "exhaustion") {
          const effects = getExhaustionEffects(combatState.exhaustionLevel);
          merge.mergedLabel = `${condition.zh} ${effects.level} 級`;
          if (index === 0) {
            detail = `目前力竭 ${effects.level} 級；達到 6 級時，你死亡。`;
            merge.mergedDetail = "達到 6 級時，你死亡。";
          }
          if (index === 1) detail = `所有 D20 檢定的結果減去 ${effects.d20Penalty}。`;
          if (index === 2) detail = `速度減少 ${effects.speedPenaltyFeet} 呎。`;
        }
        return { label: condition.zh, detail, negative: true, conditionKey: condition.key, ...merge };
      });
    });
  }

  function createDefenseSummaryItem(entry) {
    const item = document.createElement(entry.choiceTarget ? "button" : "p");
    item.className = "tabletop-defense-summary__item";
    if (entry.warning) {
      item.classList.add("tabletop-class-choice-alert");
      if (!entry.choiceTarget) item.setAttribute("role", "status");
    }
    if (entry.choiceTarget) {
      item.type = "button";
      item.setAttribute("aria-label", `${entry.detail}，前往補填`);
      item.addEventListener("click", () => {
        Promise.resolve(globalScope.onboardingTour?.jumpToTarget?.(entry.choiceTarget)).catch(error => {
          console.warn("無法前往職業選項：", error);
        });
      });
    }
    const copy = entry.negative || entry.choiceTarget ? document.createElement("span") : item;
    if (entry.negative) {
      copy.className = "tabletop-condition-warning";
      item.dataset.conditionHint = entry.conditionKey;
    }
    if (copy !== item) {
      item.appendChild(copy);
    }

    // 只有標籤粗體；數值與說明以逗號相接，避免「標籤：數值：說明」連續冒號。
    const title = document.createElement("strong");
    title.textContent = entry.value || entry.detail ? `${entry.label}：` : entry.label;
    copy.appendChild(title);

    const text = [entry.value, entry.detail].filter(Boolean).join("，");
    if (text) {
      if (globalScope.RuleReferences && !entry.choiceTarget) globalScope.RuleReferences.appendText(copy, text);
      else copy.appendChild(document.createTextNode(text));
    }
    // 來源（「矮人（種族）、元素專精（專長）」）：行尾小字。
    if (entry.source) {
      const source = document.createElement("span");
      source.className = "tabletop-effect-source";
      source.textContent = entry.source;
      copy.append(" ", source);
    }
    if (entry.choiceTarget) {
      const action = document.createElement("span");
      action.className = "tabletop-class-choice-alert__action";
      action.textContent = "前往";
      action.setAttribute("aria-hidden", "true");
      item.appendChild(action);
    }

    return item;
  }

  // ===== 總覽與技能頁的提示分組（規劃 21.12） =====
  // 職業選項缺項不分組、放最上面；「狀態警告」固定展開、排第一；「防禦」「能力提醒」可以收合。
  // 每筆提示的 group 是 "defense" 或 "ability"（沒寫算能力提醒；狀態一律是狀態警告）。內容檔的 hint.group、
  // 之後自訂專長與子職的跑團提示都直接帶這個欄位接進來。
  // 收合狀態是裝置偏好（dndStorage，只記收合的組，總覽與技能頁分開記；不進 autosave、JSON、分享，清除紀錄時重置）。
  const HINT_GROUP_DISCLOSURE_STATE_KEY = "dnd.tabletopHintGroupDisclosure.v1";
  const HINT_GROUPS = Object.freeze([
    Object.freeze({ key: "warning", label: "狀態警告", collapsible: false }),
    Object.freeze({ key: "defense", label: "防禦", collapsible: true }),
    Object.freeze({ key: "ability", label: "能力提醒", collapsible: true })
  ]);
  let hintGroupDisclosure = null;
  // 合併行的來源展開到哪幾行：只在記憶體（重畫時保留，重新載入就收起）。
  const expandedHintSources = new Set();

  function getHintGroupKey(group) {
    return group === "defense" ? "defense" : "ability";
  }

  function getHintGroupDisclosure() {
    if (!hintGroupDisclosure) {
      let saved = null;
      try { saved = JSON.parse(globalScope.dndStorage?.getItem(HINT_GROUP_DISCLOSURE_STATE_KEY) || "{}"); } catch (_error) {}
      hintGroupDisclosure = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    }
    return hintGroupDisclosure;
  }

  function setHintGroupExpanded(key, expanded) {
    const state = getHintGroupDisclosure();
    if (expanded) delete state[key];
    else state[key] = false;
    try { globalScope.dndStorage?.setItem(HINT_GROUP_DISCLOSURE_STATE_KEY, JSON.stringify(state)); } catch (_error) {}
  }

  // 同一個狀態的幾行合成一行（「力竭 1 級：達到 6 級時，你死亡；速度減少 5 呎。」）。
  function mergeConditionEntries(entries) {
    const merged = [];
    entries.forEach(entry => {
      const detail = entry.mergedDetail || entry.detail;
      const existing = merged.find(item => item.conditionKey === entry.conditionKey);
      if (existing) existing.details.push(detail);
      else merged.push({ ...entry, label: entry.mergedLabel || entry.label, details: [detail] });
    });
    return merged.map(({ details, ...entry }) => ({
      ...entry,
      detail: details.map((text, index) => index < details.length - 1 ? text.replace(/。$/u, "") : text).join("；")
    }));
  }

  // 有 sources 的合併行（抗性、免疫、狀態免疫、感官、專注）：整行是按鈕，按了在下面展開每一種的來源；
  // 行尾是圓框 i，桌機另有滑鼠提示（title）。這幾行原本不能點，沒有其他點擊行為。
  function createHintSourceRow(entry, page, index) {
    const rowKey = `${page}:${entry.label}`;
    const item = document.createElement("div");
    item.className = "tabletop-defense-summary__item tabletop-hint-row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tabletop-hint-row__toggle";
    button.dataset.hintRow = rowKey;
    const text = [entry.value, entry.detail].filter(Boolean).join("，");
    const title = document.createElement("strong");
    title.textContent = `${entry.label}：`;
    const icon = document.createElement("span");
    icon.className = "info-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "i";
    button.append(title, text, icon);
    button.title = entry.sources.map(source => `${source.name}：${source.text}`).join("\n");
    button.setAttribute("aria-label", `${entry.label}：${text}（來源）`);

    const list = document.createElement("dl");
    list.className = "tabletop-hint-sources";
    list.id = `tabletop-hint-sources-${page}-${index}`;
    entry.sources.forEach(source => {
      const name = document.createElement("dt");
      name.textContent = source.name;
      const value = document.createElement("dd");
      value.textContent = source.text;
      list.append(name, value);
    });
    button.setAttribute("aria-controls", list.id);
    const applyExpanded = expanded => {
      button.setAttribute("aria-expanded", String(expanded));
      list.hidden = !expanded;
    };
    applyExpanded(expandedHintSources.has(rowKey));
    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") !== "true";
      applyExpanded(expanded);
      if (expanded) expandedHintSources.add(rowKey);
      else expandedHintSources.delete(rowKey);
    });
    item.append(button, list);
    return item;
  }

  function renderHintGroups(page, section, output, entries) {
    if (!section || !output) return;
    section.hidden = entries.length === 0;
    const focused = output.contains(document.activeElement) ? document.activeElement : null;
    const focusedGroupKey = focused?.dataset.hintGroupToggle;
    const focusedRowKey = focused?.dataset.hintRow;
    const alerts = entries.filter(entry => entry.choiceTarget);
    const rest = entries.filter(entry => !entry.choiceTarget);
    const groups = {
      warning: mergeConditionEntries(rest.filter(entry => entry.negative)),
      defense: rest.filter(entry => !entry.negative && getHintGroupKey(entry.group) === "defense"),
      ability: rest.filter(entry => !entry.negative && getHintGroupKey(entry.group) === "ability")
    };
    const children = [];
    if (alerts.length) {
      const list = document.createElement("div");
      list.className = "tabletop-defense-summary__list tabletop-hint-alerts";
      list.append(...alerts.map(createDefenseSummaryItem));
      children.push(list);
    }
    const disclosure = getHintGroupDisclosure();
    let rowIndex = 0;
    HINT_GROUPS.forEach(group => {
      const items = groups[group.key];
      if (!items.length) return;
      const wrap = document.createElement("div");
      wrap.className = `tabletop-hint-group tabletop-hint-group--${group.key}`;
      wrap.dataset.hintGroup = group.key;
      const heading = document.createElement("h3");
      heading.className = "tabletop-hint-group__heading";
      const list = document.createElement("div");
      list.className = "tabletop-defense-summary__list";
      list.id = `tabletop-hint-group-${page}-${group.key}`;
      list.append(...items.map(entry => entry.sources?.length ? createHintSourceRow(entry, page, rowIndex++) : createDefenseSummaryItem(entry)));
      // 組名不換行、不被摘要擠壓（窄螢幕收合時摘要用省略號）。
      const name = document.createElement("span");
      name.className = "tabletop-hint-group__name";
      name.textContent = group.label;
      const count = document.createElement("span");
      count.className = "tabletop-hint-group__count";
      count.textContent = String(items.length);
      if (!group.collapsible) {
        const label = document.createElement("span");
        label.className = "tabletop-hint-group__static";
        label.append(name, count);
        heading.appendChild(label);
      } else {
        const stateKey = `${page}:${group.key}`;
        const labels = items.map(entry => entry.label);
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "spell-overview-toggle tabletop-hint-group__toggle";
        toggle.dataset.hintGroupToggle = stateKey;
        toggle.setAttribute("aria-controls", list.id);
        const arrow = document.createElement("span");
        arrow.className = "spell-overview-arrow";
        arrow.setAttribute("aria-hidden", "true");
        // 收合時標題接各行標題的摘要（放不下用省略號）。
        const preview = document.createElement("span");
        preview.className = "tabletop-hint-group__preview";
        preview.textContent = labels.join("・");
        toggle.append(arrow, name, count, preview);
        const applyExpanded = expanded => {
          toggle.setAttribute("aria-expanded", String(expanded));
          toggle.setAttribute("aria-label", expanded ? `${group.label}，${items.length} 項` : `${group.label}，${items.length} 項：${labels.join("、")}`);
          list.hidden = !expanded;
        };
        applyExpanded(disclosure[stateKey] !== false);
        toggle.addEventListener("click", () => {
          const expanded = toggle.getAttribute("aria-expanded") !== "true";
          applyExpanded(expanded);
          setHintGroupExpanded(stateKey, expanded);
        });
        heading.appendChild(toggle);
      }
      wrap.append(heading, list);
      children.push(wrap);
    });
    output.replaceChildren(...children);
    // 自訂內容的提示摘要寫的 {生物名稱}（5c）。
    globalScope.BestiaryViewer?.linkCreatureNames?.(output);
    // 重畫後焦點回到原本的收合鈕或合併行。
    const focusKey = focusedGroupKey ? ["hintGroupToggle", focusedGroupKey] : focusedRowKey ? ["hintRow", focusedRowKey] : null;
    if (focusKey) {
      Array.from(output.querySelectorAll("button")).find(button => button.dataset[focusKey[0]] === focusKey[1])?.focus({ preventScroll: true });
    }
  }

  function renderDefenseSummary() {
    renderHintGroups("skills", elements.defenseSection, elements.defenseSummary, getDefenseEntries());
  }

  function renderRuleSummary(section, output, entries) {
    if (!section || !output) return;
    section.hidden = entries.length === 0;
    output.replaceChildren(...entries.map(createDefenseSummaryItem));
  }

  function renderRuleSummaries() {
    renderHintGroups("overview", elements.overviewRuleSection, elements.overviewRuleSummary, getOverviewRuleEntries());
    renderRuleSummary(elements.spellRuleSection, elements.spellRuleSummary, getSpellRuleEntries());
    renderRuleSummary(elements.resourceRuleSection, elements.resourceRuleSummary, getConditionRuleEntries("resources"));
  }

  function renderAbilityModifiers() {
    if (!elements.abilityModifiers) return;

    const formMarks = getDruidFormMarks();
    const checkEffects = getMagicEffects();
    const checkSources = (checkEffects?.sources || []).filter(source => source.checks).map(source => source.label);
    const checkModes = checkEffects ? getTabletopRollModes(checkEffects) : {};
    const values = ABILITY_KEYS.map(ability => {
      const label = getAbilityLabel(ability);
      // 只讀調整值本身（.modifier-main），不含角色卡的 ✦ 標記。
      const modifier = getDruidEffectiveValue(`${ability}-mod`, getReadOnlySourceValue(document.querySelector(`#${ability}-mod .modifier-main`) || document.getElementById(`${ability}-mod`)));
      // 屬性檢定的魔法物品加值（幸運石，effects.checks）加在擲骰的數字上，來源寫在數值旁。
      const checkBonus = parseRollModifier(modifier) === null ? 0 : checkEffects?.checks || 0;
      const value = checkBonus ? globalScope.formatSignedValue(parseRollModifier(modifier) + checkBonus) : modifier;
      const item = createReadOnlyValue(
        label,
        value,
        "tabletop-ability-modifier",
        "",
        `${label}檢定`
      );
      // 屬性檢定的優勢、劣勢（給予的「力量檢定」）：標籤接在屬性名稱後面。
      attachRollModeTag(item.querySelector(".tabletop-inline-roll"), checkModes[`check:${ability}`],
        tag => item.querySelector(".tabletop-ability-modifier__label")?.after(tag));
      // 荒野形態只換力量、敏捷、體質；心智屬性保留角色原值，不加形態標記。
      // 魔法物品改變的屬性比照形態標記寫出物品「+5 (巨人之力腰帶（山丘）)」，名稱長時在格內換行。
      // 物品名稱放在擲骰按鈕外，窄螢幕時換到數值下方整行。
      const magic = getAbilityEffect(ability);
      const magicSources = [...new Set([...(magic?.sources || []), ...(checkBonus ? checkSources : [])])];
      // 荒野形態的力敏體：形態標記之外，生效中的屬性物品（腰帶等）讓數值高過野獸時也寫出物品名稱。
      const formAbility = formMarks.length && PHYSICAL_ABILITIES.includes(ability);
      if (formAbility) renderEffectStat(item.querySelector(".tabletop-ability-modifier__value"), value, formMarks);
      if (magicSources.length) {
        if (!formAbility) renderEffectStat(item.querySelector(".tabletop-ability-modifier__value"), value, []);
        const source = document.createElement("span");
        source.className = "tabletop-ac-effect-label tabletop-ability-modifier__source";
        source.textContent = `(${magicSources.join("、")})`;
        item.classList.add("tabletop-ability-modifier--magic");
        item.append(source);
      }
      return item;
    });

    elements.abilityModifiers.replaceChildren(...values);
  }

  // 無條件的優勢與劣勢（職業、種族、魔法物品與效果來源；護甲與重型武器的劣勢只拿來抵銷，sheet-loadout.js 的 getTabletopRollModes）：{ 標記鍵: { mode, sources } }，
  // 標記鍵是技能名稱、「先攻」、save:<屬性>、check:<屬性>、deathSave、concentration；沒有那個函式時只看魔法物品的優勢。
  function getTabletopRollModes(magicEffects) {
    // 荒野形態期間用野獸的數值，角色的護甲與武器不拿來抵銷。
    if (globalScope.getTabletopRollModes) return globalScope.getTabletopRollModes(magicEffects, { wildShape: Boolean(getShapeForm()), sources: getEffectSources() }) || {};
    return Object.fromEntries(Object.entries(globalScope.getMagicItemAdvantages?.(magicEffects) || {})
      .map(([target, sources]) => [target, { mode: "advantage", sources }]));
  }

  const ROLL_MODE_WORDS = Object.freeze({ advantage: "優勢", disadvantage: "劣勢" });
  // 「優勢」「劣勢」小標籤（index.html 的 createRollModeTag）；報讀接在按鈕的 aria-label 後面。
  function attachRollModeTag(button, mark, place) {
    if (!mark || !globalScope.createMagicAdvantageTag) return false;
    const tag = globalScope.createRollModeTag ? globalScope.createRollModeTag(mark.mode, mark.sources) : globalScope.createMagicAdvantageTag(mark.sources);
    place(tag);
    button?.setAttribute("aria-label", `${button.getAttribute("aria-label")}；${ROLL_MODE_WORDS[mark.mode]}（${mark.sources.join("、")}）`);
    return true;
  }

  // 專注（維持專注的體質豁免）的優勢、劣勢：技能頁與法術頁的提示一行。技能頁（分組）點那一行看來源（sources），
  // 法術頁照舊把來源寫在行尾（source）。
  function getConcentrationRollModeEntry() {
    const effects = getMagicEffects();
    const mark = effects ? getTabletopRollModes(effects).concentration : null;
    if (!mark) return null;
    const word = ROLL_MODE_WORDS[mark.mode];
    return { label: "專注", detail: `維持專注的體質豁免有${word}。`, source: mark.sources.join("、"), sources: [{ name: word, text: mark.sources.join("、") }], group: "defense" };
  }

  function renderSkills() {
    const formBeast = onboardingSkillPreview ? null : getShapeForm();
    const sources = onboardingSkillPreview ? [] : getEffectSources();
    const permanent = sources.filter(entry => !entry.state);
    const saveLabels = getStateStatLabels(sources, ["saveBonus"]);
    const skillLabels = getStateStatLabels(sources, ["checkBonus", "skills", "expertise"]);
    const changed = new Set();
    const markState = (item, labels) => {
      labels.forEach(label => changed.add(label));
      item.classList.add("tabletop-value--form");
      if (elements.savingThrowNote) item.querySelector(".tabletop-inline-roll")?.setAttribute("aria-describedby", elements.savingThrowNote.id);
    };
    if (elements.savingThrows) {
      const saveModes = onboardingSkillPreview || !getMagicEffects() ? {} : getTabletopRollModes(getMagicEffects());
      const saves = ABILITY_KEYS.map(ability => {
        const label = getAbilityLabel(ability);
        const value = getTabletopSaveValue(ability, sources);
        const item = createReadOnlyValue(
          label,
          value,
          "tabletop-saving-throw",
          "",
          `${label}豁免`
        );
        // 「優勢」「劣勢」標籤接在豁免名稱後面（同技能）。
        if (attachRollModeTag(item.querySelector(".tabletop-inline-roll"), saveModes[`save:${ability}`],
          tag => item.querySelector(".tabletop-saving-throw__label")?.after(tag))) {
          item.classList.add("tabletop-saving-throw--advantage");
        }
        // 荒野形態：力量、敏捷、體質豁免用野獸的屬性算，野獸明列的豁免較高時用野獸的（綠字）。
        if (formBeast && (PHYSICAL_ABILITIES.includes(ability) || Number.isFinite(formBeast.saves?.[ability]))) item.classList.add("tabletop-value--form");
        if (saveLabels.length && value !== getTabletopSaveValue(ability, permanent)) markState(item, saveLabels);
        return item;
      });
      elements.savingThrows.replaceChildren(...saves);
    }

    renderDefenseSummary();

    if (!elements.skillValues) return;

    // 魔法物品的無條件優勢：技能名稱下方的「優勢」標籤（index.html 的 createMagicAdvantageTag，角色卡技能格共用）。
    const magicEffects = getMagicEffects();
    const rollModes = onboardingSkillPreview || !magicEffects ? {} : getTabletopRollModes(magicEffects);
    const skills = Array.from(
      document.querySelectorAll("#tab-skills .skill-grid .skill-cell")
    ).flatMap(cell => {
      const input = cell.querySelector('input[id^="skill-"]');
      if (!input) return [];

      const label =
        cell.querySelector(".skill-tip")?.textContent?.trim()
        || input.id.replace("skill-", "");

      const skillKey = input.id.replace("skill-", "");
      const original = getReadOnlySourceValue(input);
      let value = getDruidEffectiveValue(input.id, original, sources);
      let hasExpertise = document.getElementById(`exp-${skillKey}`)?.checked || sources.some(entry => entry.state && entry.effects?.expertise?.includes(skillKey));
      let hasProficiency = document.getElementById(`prof-${skillKey}`)?.checked || sources.some(entry => entry.state && entry.effects?.skills?.includes(skillKey));
      let beastSkill = Number.isFinite(formBeast?.skills[skillKey]);
      if (onboardingSkillPreview) {
        const ability = cell.querySelector(".skill-ability")?.textContent.replace(/[()（）]/g, "").trim();
        const score = ONBOARDING_SKILL_PREVIEW.abilities[ability] ?? 10;
        hasExpertise = false;
        hasProficiency = ONBOARDING_SKILL_PREVIEW.proficient.has(skillKey);
        beastSkill = false;
        const modifier = Math.floor((score - 10) / 2) + (hasProficiency ? ONBOARDING_SKILL_PREVIEW.proficiencyBonus : 0);
        value = modifier >= 0 ? `+${modifier}` : String(modifier);
      }
      const rank = hasExpertise ? "expertise" : hasProficiency || beastSkill ? "proficient" : "untrained";
      const rankLabel = hasExpertise ? "專精" : hasProficiency ? "熟練" : beastSkill ? "野獸技能" : "未熟練";
      const item = createReadOnlyValue(
        label,
        value,
        "tabletop-skill-value",
        "listitem",
        `${label}技能檢定`
      );
      item.dataset.skillRank = rank;
      // 荒野形態：力量、敏捷技能用野獸的屬性算，野獸明列的技能也算（綠字）。
      if (formBeast && (beastSkill || PHYSICAL_ABILITIES.includes(globalScope.CharacterSkillAbilities?.[skillKey]))) item.classList.add("tabletop-value--form");
      if (skillLabels.length && value !== getDruidEffectiveValue(input.id, original, permanent)) markState(item, skillLabels);

      const marker = document.createElement("span");
      marker.className = "tabletop-skill-value__rank";
      marker.setAttribute("aria-hidden", "true");
      marker.title = rankLabel;
      marker.textContent = hasExpertise ? "◆" : hasProficiency ? "●" : "○";
      const button = item.querySelector(".tabletop-inline-roll");
      button.insertBefore(marker, item.querySelector(".tabletop-skill-value__label"));
      button.setAttribute("aria-label", `${button.getAttribute("aria-label")}；${rankLabel}`);
      // 「優勢」「劣勢」標籤和技能名稱包在同一格：放得下時接在名稱右邊，放不下時由 CSS 換到名稱下方。
      // 由屬性檢定帶出的（「力量檢定」），來源只寫在滑鼠提示（「優勢：大力士（專長），力量檢定」）。
      attachRollModeTag(button, rollModes[skillKey], (tag) => {
        item.classList.add("tabletop-skill-value--advantage");
        const label = item.querySelector(".tabletop-skill-value__label");
        const nameGroup = document.createElement("span");
        nameGroup.className = "tabletop-skill-value__name";
        button.insertBefore(nameGroup, label);
        nameGroup.append(label, tag);
      });
      return [item];
    });

    elements.skillValues.replaceChildren(...skills);
    const note = elements.savingThrowNote;
    if (note) {
      const parts = [
        ...(formBeast ? [`${getDruidFormName(formBeast.key)}的數值（力量、敏捷、體質；豁免與技能取較高的）`] : []),
        ...(changed.size ? [`${[...changed].join("、")}（豁免與技能）`] : [])
      ];
      note.hidden = !parts.length;
      note.replaceChildren();
      if (parts.length) {
        const strong = document.createElement("strong");
        strong.textContent = "綠字";
        note.append(strong, document.createTextNode(`＝${parts.join("；")}`));
      }
    }
  }

  // A finished character shows its own skills in the tour: every skill has a
  // number and at least 4 are proficient or expert. Anything else gets the example.
  function hasCompleteSkillData() {
    const inputs = Array.from(document.querySelectorAll('#tab-skills .skill-grid .skill-cell input[id^="skill-"]'));
    const ranked = inputs.filter(input => {
      const skillKey = input.id.replace("skill-", "");
      return document.getElementById(`prof-${skillKey}`)?.checked || document.getElementById(`exp-${skillKey}`)?.checked;
    });
    return inputs.length > 0 && ranked.length >= 4 && inputs.every(input => parseRollModifier(input.value) !== null);
  }

  // 數值頁的名字框：跑團模式關閉時也要更新，所以不放在 renderDisplay。
  function renderSheetCharacterName() {
    const button = elements.sheetCharacterName;
    if (!button) return;
    const name = combatState.characterName;
    const text = button.querySelector(".character-name-display__text") || button;
    text.textContent = name || "點我輸入";
    button.classList.toggle("is-placeholder", !name);
    button.title = name;
  }

  function renderSummary() {
    if (elements.characterName) {
      const name = combatState.characterName || "點我修改角色名稱";
      elements.characterName.textContent = name;
      elements.characterName.classList.toggle(
        "is-placeholder",
        !combatState.characterName
      );
      elements.characterName.setAttribute(
        "aria-label",
        combatState.characterName
          ? `${name}；點擊修改角色名稱`
          : "點我修改角色名稱"
      );
    }

    if (!elements.characterSummary) {
      return;
    }

    const classLabel =
      getSelectedLabel(
        "class",
        "尚未選擇職業"
      );

    const levelValue =
      document
        .getElementById("level")
        ?.value
      || "—";

    const raceLabel =
      getSelectedLabel(
        "race",
        "尚未選擇種族"
      );

    // 兩個以上職業顯示「兼職」與總等級；單職業使用起始職業與等級欄。
    const classEntries = globalScope.getCharacterClassEntries?.() || [];
    const multiclass = globalScope.isCharacterMulticlassEnabled?.() === true && classEntries.length >= 2;
    elements.characterSummary.textContent = multiclass
      ? `兼職LV${globalScope.getCharacterTotalLevel?.() || levelValue} | ${raceLabel}`
      : `${classLabel}LV${levelValue} | ${raceLabel}`;
  }

  function renderKeyStats() {
    if (!elements.ac) {
      return;
    }

    const sources = getEffectSources();
    const permanent = sources.filter(entry => !entry.state);
    const stateNotes = [];
    const labelsFor = id => getStateStatLabels(sources, getStateStatKeys(id));
    const note = (labels, stat) => { if (labels.length) stateNotes.push(`${labels.join("、")}（${stat}）`); };
    for (const element of [elements.ac, elements.speed, elements.passivePerception]) element.removeAttribute("aria-describedby");
    const baseAcText = getDisplayValue("ac-display");
    const mageArmor = getMageArmorEffect();
    const formMarks = getDruidFormMarks();
    const compareMageArmor = mageArmor.active && sources.some(({ effects }) =>
      (effects?.acMinimum && (!effects.acMinimum.wildShapeOnly || formMarks.length)) || (formMarks.length && effects?.wildShapeAc));
    const acText = getDruidEffectiveValue("ac-display", baseAcText, sources, compareMageArmor);
    elements.ac.textContent = acText;
    let acLabels = labelsFor("ac-display");
    const permanentAcText = acLabels.length ? getDruidEffectiveValue("ac-display", baseAcText, permanent, compareMageArmor) : acText;
    const difference = Number(acText) - Number(permanentAcText);
    const applyBarkskin = value => combatState.barkskinActive && Number.isFinite(value) ? Math.max(barkskinRule.acMinimum, value) : value;
    const baseAc = mageArmor.active && !compareMageArmor ? mageArmor.ac + (Number.isFinite(difference) ? difference : 0) : Number(acText);
    const ac = applyBarkskin(baseAc);
    if (!Number.isFinite(difference) || !difference || ac === applyBarkskin(baseAc - difference)) acLabels = [];
    const finalAc = globalScope.getActiveEffectAcFinal?.(sources);
    if (finalAc) {
      renderEffectStat(elements.ac, String(finalAc.value), [finalAc.label]);
      note(getStateStatLabels(sources, ["acFinal"]), "AC");
    } else if (mageArmor.active || combatState.barkskinActive || formMarks.length || acLabels.length) {
      renderEffectStat(elements.ac, Number.isFinite(ac) ? String(ac) : "—", [
        ...formMarks,
        ...(mageArmor.active ? [mageArmorRule.name] : []),
        ...(combatState.barkskinActive ? [barkskinRule.name] : []),
        ...acLabels
      ]);
      note(acLabels, "AC");
    }

    const originalInitiative = getDisplayValue("initiative-input");
    let initiative = getDruidEffectiveValue("initiative-input", originalInitiative, sources);
    let initiativeModifier = parseRollModifier(initiative);
    if (onboardingKeyStatPreview && initiativeModifier === null) {
      initiative = "+2";
      initiativeModifier = 2;
    }
    const initiativeButton = createQuickRollButton(
      initiative,
      "先攻",
      initiativeModifier === null ? null : {
        count: 1,
        sides: 20,
        modifier: initiativeModifier,
        includeModifier: true
      }
    );
    const initiativeLabels = labelsFor("initiative-input");
    if (initiativeLabels.length && initiative !== getDruidEffectiveValue("initiative-input", originalInitiative, permanent)) {
      initiativeButton.classList.add("tabletop-stat--spell-effect");
      initiativeButton.setAttribute("aria-describedby", "tabletop-stat-effect-note");
      note(initiativeLabels, "先攻");
    }
    elements.initiative.replaceChildren(initiativeButton);
    // 先攻的優勢、劣勢：標籤放在數值右邊（上下排會讓整排關鍵數值卡片長高）。
    const magicEffects = getMagicEffects();
    const initiativeMode = onboardingKeyStatPreview || !magicEffects ? null : getTabletopRollModes(magicEffects)["先攻"];
    attachRollModeTag(initiativeButton, initiativeMode, tag => elements.initiative.appendChild(tag));

    const originalSpeed = getDisplayValue("speed-display", " 呎");
    const beast = getShapeForm();
    const extra = combatState.longstriderActive ? longstriderRule.speedBonus : 0;
    const speedOf = list => {
      if (beast) return getDruidSpeedText(beast, extra, list);
      const base = getDruidEffectiveValue("speed-display", originalSpeed, list);
      const walk = parseRollModifier(base.replace(/\s*呎$/u, ""));
      return walk === null ? base : `${walk + extra} 呎`;
    };
    const speed = speedOf(sources);
    const speedLabels = labelsFor("speed-display");
    const walkingChanged = speedLabels.length && speed !== speedOf(permanent);
    const walk = parseRollModifier(speed.replace(/\s*呎$/u, ""));
    const movementChanged = !beast && speedLabels.length && getMagicMovementText(walk, sources) !== getMagicMovementText(walk, permanent);
    const speedMarks = [...formMarks, ...(extra ? [longstriderRule.name] : []), ...(walkingChanged ? speedLabels : [])];
    elements.speed.textContent = speed;
    if (speedMarks.length) renderEffectStat(elements.speed, speed, speedMarks);
    if (beast) splitSpeedLines(elements.speed);
    else {
      const movement = appendMovementLine(elements.speed, walk, sources);
      if (movement && movementChanged) {
        movement.classList.add("tabletop-stat--spell-effect");
        elements.speed.setAttribute("aria-describedby", "tabletop-stat-effect-note");
      }
    }
    if (walkingChanged || movementChanged) note(speedLabels, "速度");
    if (onboardingKeyStatPreview && !/\d/.test(elements.speed.textContent)) {
      elements.speed.textContent = "30 呎";
    }

    const originalPassive = getDisplayValue("passive-perception");
    const passive = getDruidEffectiveValue("passive-perception", originalPassive, sources);
    elements.passivePerception.textContent = passive;
    const passiveLabels = labelsFor("passive-perception");
    if (passiveLabels.length && passive !== getDruidEffectiveValue("passive-perception", originalPassive, permanent)) {
      renderEffectStat(elements.passivePerception, passive, passiveLabels);
      note(passiveLabels, "被動察覺");
    }

    elements.speed.classList.toggle("tabletop-speed--lines", Boolean(elements.speed.querySelector(".tabletop-speed-line")));
    if (!elements.speed.querySelector(".tabletop-speed-line")) elements.speed.classList.remove("tabletop-speed--many");
    renderStatEffectNote(stateNotes);
    renderAbilityModifiers();
    renderSkills();
    renderRuleSummaries();
  }

  // 受傷、治療、臨時 HP 等按鈕改變 HP 時，數字從畫面上的舊值數到新值。動畫只是畫面：
  // 原本的元素（程式、測試與報讀讀的）立刻寫入新值，動畫期間視覺隱藏；看得到的是緊接在後、
  // aria-hidden 的數字層。只有經 withHpTween() 包起來的操作會播，其他改動（載入、匯入、
  // 休息、直接填數字）直接顯示並停掉進行中的動畫。
  const HP_TWEEN_FADE_MS = 450;
  const hpTweens = new Map();
  let hpTweenRequests = 0;

  function withHpTween(handler) {
    return function hpTweenHandler(...args) {
      hpTweenRequests += 1;
      try {
        return handler.apply(this, args);
      } finally {
        hpTweenRequests -= 1;
      }
    };
  }

  function canPlayHpTween() {
    return typeof globalScope.requestAnimationFrame === "function"
      && !globalScope.document?.hidden
      && !globalScope.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  }

  // 1 點約 0.3 秒，變化越大越久（開根號），最多 1 秒。
  function getHpTweenDuration(distance) {
    return Math.min(1000, 300 + 130 * Math.sqrt(Math.max(0, distance - 1)));
  }

  function finishHpTween(element) {
    const tween = hpTweens.get(element);
    if (!tween?.active) return;
    if (tween.frame) globalScope.cancelAnimationFrame(tween.frame);
    if (tween.fadeTimer) globalScope.clearTimeout(tween.fadeTimer);
    tween.frame = 0;
    tween.fadeTimer = 0;
    tween.active = false;
    tween.display.hidden = true;
    tween.display.classList.remove("tabletop-hp-tween--down", "tabletop-hp-tween--up");
    element.classList.remove("tabletop-hp-value--tweening");
  }

  function stepHpTween(element, now) {
    const tween = hpTweens.get(element);
    if (!tween?.active) return;
    const progress = Math.min(1, Math.max(0, (now - tween.start) / tween.duration));
    const eased = 1 - Math.pow(1 - progress, 3);
    const shown = progress >= 1
      ? tween.target
      : Math.round(tween.from + (tween.target - tween.from) * eased);
    if (shown !== tween.shown) {
      tween.shown = shown;
      tween.display.textContent = String(shown);
    }
    if (progress < 1) {
      tween.frame = globalScope.requestAnimationFrame((time) => stepHpTween(element, time));
      return;
    }
    // 數到新值後顏色淡回原色，再換回原本的元素。
    tween.frame = 0;
    tween.display.classList.remove("tabletop-hp-tween--down", "tabletop-hp-tween--up");
    tween.fadeTimer = globalScope.setTimeout(() => finishHpTween(element), HP_TWEEN_FADE_MS);
  }

  function startHpTween(element, from, to) {
    let tween = hpTweens.get(element);
    if (!tween) {
      const display = globalScope.document.createElement(element.tagName.toLowerCase());
      display.className = "tabletop-hp-tween";
      display.setAttribute("aria-hidden", "true");
      display.hidden = true;
      element.insertAdjacentElement("afterend", display);
      tween = { display, active: false, frame: 0, fadeTimer: 0, from, target: to, shown: from, start: 0, duration: 0 };
      hpTweens.set(element, tween);
    }
    if (tween.frame) globalScope.cancelAnimationFrame(tween.frame);
    if (tween.fadeTimer) globalScope.clearTimeout(tween.fadeTimer);
    tween.fadeTimer = 0;
    tween.active = true;
    tween.from = from;
    tween.target = to;
    tween.shown = from;
    tween.start = globalScope.performance?.now?.() ?? Date.now();
    tween.duration = getHpTweenDuration(Math.abs(to - from));
    tween.display.textContent = String(from);
    tween.display.classList.toggle("tabletop-hp-tween--down", to < from);
    tween.display.classList.toggle("tabletop-hp-tween--up", to > from);
    tween.display.hidden = false;
    element.classList.add("tabletop-hp-value--tweening");
    tween.frame = globalScope.requestAnimationFrame((time) => stepHpTween(element, time));
  }

  function renderHpNumber(element, value) {
    if (!element) return;
    const tween = hpTweens.get(element);
    const tweening = Boolean(tween?.active);
    const previousText = element.textContent.trim();
    const shown = tweening
      ? tween.shown
      : (/^\d+$/.test(previousText) ? Number(previousText) : null);
    element.textContent = value === null ? "—" : String(value);
    if (tweening && tween.target === value) return;
    if (
      hpTweenRequests > 0
      && Number.isSafeInteger(value)
      && shown !== null
      && shown !== value
      && canPlayHpTween()
    ) {
      startHpTween(element, shown, value);
      return;
    }
    finishHpTween(element);
  }

  function renderHealth() {
    if (!elements.currentHp) {
      return;
    }

    const currentHp =
      readCurrentHp();

    const maximumHp =
      readMaximumHp();

    renderHpNumber(elements.currentHp, currentHp);

    elements.maximumHp.textContent =
      maximumHp === null
        ? "—"
        : String(maximumHp);

    renderHpNumber(elements.temporaryHp, combatState.temporaryHp);

    if (elements.undo) {
      elements.undo.disabled =
        !undoSnapshot;

      elements.undo.setAttribute(
        "aria-disabled",
        String(!undoSnapshot)
      );
    }
  }

  function renderConditions() {
    if (!elements.activeConditions) {
      return;
    }

    const conditionMap =
      new Map(
        getTrackableStatusData().map(
          (item) => [
            item.key,
            item
          ]
        )
      );

    const tags =
      combatState.activeConditions
        .map(
          (key) =>
            conditionMap.get(key)
        )
        .filter(Boolean)
        .map(
          (condition) => ({
            key: condition.key,
            label: condition.zh
          })
        );

    if (
      combatState.exhaustionLevel > 0
    ) {
      const exhaustion =
        getExhaustionEffects(
          combatState.exhaustionLevel
        );

      tags.push({
        key: "exhaustion",
        label:
          `力竭${exhaustion.level}、骰-${exhaustion.d20Penalty}、速-${exhaustion.speedPenaltyFeet}`
      });
    }

    if (!tags.length) {
      const empty =
        document.createElement("p");

      empty.className =
        "tabletop-condition-empty";

      empty.textContent =
        "目前沒有標記狀態或危害。";

      elements.activeConditions
        .replaceChildren(empty);

      return;
    }

    const buttons =
      tags.map(
        ({
          key,
          label
        }) => {
          const button =
            document.createElement(
              "button"
            );

          button.type = "button";

          button.className =
            "tabletop-condition-tag";

          button.dataset.conditionKey =
            key;

          button.setAttribute(
            "aria-label",
            `查看${label}說明`
          );

          button.textContent = label;

          return button;
        }
      );

    elements.activeConditions
      .replaceChildren(...buttons);
  }

  // 昏迷時掉落的手持物（combatState.droppedHands）：昏迷中只顯示，醒來後可「撿回」或「不用了」。
  function renderDroppedHands() {
    const container = document.getElementById("tabletop-dropped-hands");
    if (!container) return;
    const labels = getDroppedHandLabels();
    container.hidden = !labels.length;
    if (!labels.length) {
      container.replaceChildren();
      return;
    }
    const unconscious = combatState.activeConditions.includes("unconscious");
    const text = document.createElement("p");
    text.className = "tabletop-dropped-hands__text";
    text.textContent = `昏迷時掉落：${labels.join("、")}${unconscious ? "（醒來後可撿回）" : ""}`;
    if (unconscious) {
      container.replaceChildren(text);
      return;
    }
    const actions = document.createElement("div");
    actions.className = "tabletop-dropped-hands__actions";
    const pickUp = document.createElement("button");
    pickUp.type = "button";
    pickUp.dataset.droppedHands = "pick-up";
    pickUp.textContent = "撿回";
    pickUp.setAttribute("aria-label", `撿回${labels.join("、")}`);
    pickUp.addEventListener("click", () => pickUpDroppedHands());
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.dataset.droppedHands = "dismiss";
    dismiss.textContent = "不用了";
    dismiss.setAttribute("aria-label", "不撿回昏迷時掉落的物品");
    dismiss.addEventListener("click", () => dismissDroppedHands());
    actions.append(pickUp, dismiss);
    container.replaceChildren(text, actions);
  }

  // 撿回昏迷時掉落的東西（index.html 的 restoreHeldEquipment）：只填空著的欄位，物品欄沒有的跳過。昏迷中不能撿。
  function pickUpDroppedHands() {
    const dropped = combatState.droppedHands;
    if (!dropped || combatState.activeConditions.includes("unconscious")) return null;
    const result = globalScope.restoreHeldEquipment?.(dropped) || { restored: [], missing: getDroppedHandLabels(dropped) };
    combatState.droppedHands = null;
    const parts = [
      result.restored.length ? `已撿回${result.restored.join("、")}` : "",
      result.missing.length ? `${result.missing.join("、")}不在物品欄或那隻手已有東西，未裝備` : ""
    ].filter(Boolean);
    const message = `${parts.join("；")}。`;
    if (result.missing.length) globalScope.AppDialog?.notify(message, { tone: "warning" });
    markStateChanged(message);
    return result;
  }

  function dismissDroppedHands() {
    if (!combatState.droppedHands) return false;
    combatState.droppedHands = null;
    markStateChanged("已清除昏迷時掉落的物品紀錄。");
    return true;
  }

  function renderDeathSaves() {
    if (!elements.deathSaves) {
      return;
    }

    const currentHp =
      readCurrentHp();

    const sacrificed =
      combatState.heroicSacrifice;

    const visible =
      currentHp === 0
      || sacrificed;

    elements.deathSaves.hidden =
      !visible;
    renderDyingRescueActions();

    if (!visible) {
      return;
    }

    if (elements.deathEyebrow) {
      elements.deathEyebrow.textContent =
        sacrificed
          ? "生命狀態"
          : "目前 HP 為 0 · 昏迷";
    }

    if (elements.deathTitle) {
      const title = sacrificed
        ? HEROIC_SACRIFICE_LABEL
        : (
            combatState.deathSaveStable
              ? "已穩定，昏迷 1D4 小時。"
              : "死亡豁免"
          );
      const canRoll = !sacrificed && !combatState.deathSaveStable;
      // 擲骰帶上魔法物品的豁免加值；判定用按下當時的加值與癒合護墜下限（evaluateDeathSaveRoll）。
      const modifiers = getDeathSaveModifiers();
      const withBonus = canRoll && modifiers.bonus !== 0;
      const button = createQuickRollButton(
        withBonus ? `${title} ${globalScope.formatSignedValue(modifiers.bonus)}` : title,
        "死亡豁免",
        canRoll ? { count: 1, sides: 20, ...(modifiers.bonus ? { modifier: modifiers.bonus, includeModifier: true } : {}) } : null,
        "tabletop-inline-roll tabletop-death-roll",
        result => recordDeathSaveRoll(result.values[0], modifiers)
      );
      elements.deathTitle.replaceChildren(button);
      // 死亡豁免的優勢、劣勢：標籤接在標題後面。
      attachRollModeTag(button, canRoll ? modifiers.rollMode : null, tag => elements.deathTitle.appendChild(tag));
    }

    if (elements.deathHelp) {
     if (sacrificed) {
     elements.deathHelp.innerHTML =
      `<em>If he dies, he dies.</em>`;
     } else if (
    combatState.deathSaveStable
     ) {
    elements.deathHelp.textContent =
      "目前為穩定且昏迷；受到傷害會解除穩定並增加 1 次死亡豁免失敗。";
     } else {
    const modifiers = getDeathSaveModifiers();
    const notes = [
      modifiers.bonus ? `豁免加值 ${globalScope.formatSignedValue(modifiers.bonus)}（${modifiers.bonusSources.join("、")}）` : "",
      modifiers.minimum ? `${modifiers.minimumSources.join("、")}：原骰 ${modifiers.minimum - 1} 以下改為 ${modifiers.minimum}` : "",
      modifiers.rollMode ? `有${ROLL_MODE_WORDS[modifiers.rollMode.mode]}：${modifiers.rollMode.sources.join("、")}（只顯示，不會自動擲兩次）` : ""
    ].filter(Boolean);
    elements.deathHelp.textContent =
      `目前為昏迷；死亡豁免 10+ 成功，1＝2 次失敗，20＝恢復 1 HP。${notes.length ? `${notes.join("；")}。` : ""}`;
     }
    }

    elements.deathSaves
      .querySelectorAll(
        "[data-death-save-kind]"
      )
      .forEach((button) => {
        const kind =
          button.dataset
            .deathSaveKind;

        const slot =
          Number(
            button.dataset
              .deathSaveSlot
          );

        const count =
          kind === "success"
            ? combatState
                .deathSaveSuccesses
            : combatState
                .deathSaveFailures;

        const pressed =
          slot <= count;

        const kindLabel =
          kind === "success"
            ? "成功"
            : "失敗";

        button.disabled =
          sacrificed
          || combatState
            .deathSaveStable;

        button.setAttribute(
          "aria-disabled",
          String(button.disabled)
        );

        button.setAttribute(
          "aria-pressed",
          String(pressed)
        );

        button.setAttribute(
          "aria-label",
          `死亡豁免${kindLabel}第 ${slot} 格，${pressed ? "已記錄" : "未記錄"}`
        );
      });

    elements.stable.disabled =
      sacrificed;

    elements.stable.setAttribute(
      "aria-disabled",
      String(sacrificed)
    );

    elements.stable.setAttribute(
      "aria-pressed",
      String(
        combatState.deathSaveStable
      )
    );

    elements.stable.classList.toggle(
      "is-active",
      combatState.deathSaveStable
    );

    elements.deathReset.disabled =
      false;

    elements.deathReset.setAttribute(
      "aria-disabled",
      "false"
    );
  }

  function synchronizeCharacterState() {
    if (!initialized) {
      return;
    }

    if (interruptIncapacitatedConcentration()) {
      scheduleCharacterSave();
      emitStateChange();
    }
    // 失能或等級不符時結束形態；目前形態不在清單（私人內容的形態）時視為原形，但保留 formKey。
    if (combatState.druid?.formKey && !getDruidForm()
      && (getDruidContext().incapacitated || (combatState.druid.itemCrForm && getDruidContext().level < 2)
        || isVisibleDruidForm(combatState.druid.formKey))) {
      if (getDruidContext().incapacitated) combatState.concentrationSpellId = "";
      combatState.druid.formKey = "";
      delete combatState.druid.itemCrForm;
      scheduleCharacterSave();
      emitStateChange();
    }
    if (getActiveTransformation() && (isCharacterIncapacitated() || !getActiveTransformationProfile())) {
      delete combatState.transformations.active;
      scheduleCharacterSave();
      emitStateChange();
    }

    if (synchronizeActiveStates()) {
      scheduleCharacterSave();
      emitStateChange();
    }
    syncSpellPanelAvailability();
    if (combatState.mageArmorActive && !canApplyMageArmor()) {
      combatState.mageArmorActive = false;
      scheduleCharacterSave();
      announce(`已穿著護甲，${mageArmorRule.name}結束。`);
      emitStateChange();
    }
    if (combatState.shillelaghActive && !globalScope.getActiveShillelaghHand?.()) {
      combatState.shillelaghActive = false;
      scheduleCharacterSave();
      announce(`手上沒有${shillelaghRule.weaponDamage.weapons.join("或")}，${shillelaghRule.name}結束。`);
      emitStateChange();
    }
  }

  function renderDisplay() {
    if (!initialized || currentMode !== "tabletop") return;
    renderSummary();
    globalScope.TabletopStates?.render();
    globalScope.TabletopDruid?.render?.();
    renderKeyStats();
    renderHealth();
    renderConditions();
    renderDeathSaves();
    renderDroppedHands();
  }

  function render() {
    synchronizeCharacterState();
    if (scheduledRender) {
      globalScope.cancelAnimationFrame(scheduledRender);
      scheduledRender = 0;
    }
    renderSheetCharacterName();
    renderDisplay();
  }

  function scheduleRender() {
    if (!initialized || currentMode !== "tabletop" || scheduledRender) return;
    scheduledRender = globalScope.requestAnimationFrame(() => {
      scheduledRender = 0;
      renderDisplay();
    });
  }

  function handleCharacterFieldChange(event) {
    if (!isCharacterFieldEvent(event)) return;
    // Keep state correction synchronous for immediate saves and API reads;
    // only the mirrored tabletop DOM waits until the next frame.
    synchronizeCharacterState();
    scheduleRender();
  }

  function applyState(data) {
    const previousConditions = combatState.activeConditions;
    combatState =
      normalizeCombatState(data);
    loadActiveTransformation();
    restoringState = true;
    try {
      applyRestoredState(previousConditions);
    } finally {
      restoringState = false;
    }

    undoSnapshot = null;

    render();
    emitStateChange();
  }

  function applyRestoredState(previousConditions) {
    updateActiveConditions(combatState.activeConditions, previousConditions);

    if (
      combatState.heroicSacrifice
    ) {
      setCurrentHp(0);
    } else if (
      (readCurrentHp() ?? 0) > 0
    ) {
      clearDeathSaves();
    } else if (readCurrentHp() === 0) {
      enterDeathSaveCondition();
    }
  }

  function getLifeStatus() {
    return {
      currentHp: readCurrentHp(),
      maximumHp: readMaximumHp(),
      temporaryHp: combatState.temporaryHp
    };
  }

  async function handleLifeOperation(event) {
    event.preventDefault();
    const operation = event.submitter?.value === "heal" ? "heal" : "damage";
    const amount = parseOperationAmount(elements.lifeAmount);
    const result = await applyLifeOperation(operation, amount, { trigger: event.submitter });
    if (result.canceled) return;
    setFormError(elements.lifeAmount, elements.lifeError, result.message);
    if (result.ok) elements.lifeAmount.value = "";
    if (result.reason !== "missing-current-hp") return;

    Promise.resolve(window.onboardingTour?.jumpToTarget?.({
      tab: "basic",
      selector: ".basic-row--vitals",
      focusSelector: "#hp"
    })).then(jumped => {
      if (!jumped) return;
      const hpInput = document.getElementById("hp");
      if (hpInput && typeof showSkillPopup === "function") showSkillPopup("目前HP", hpInput);
    }).catch(error => console.warn("無法前往目前 HP 欄位：", error));
  }

  function getRelentlessRageContext(currentHp, amount) {
    if (!(currentHp > 0) || !isStateActive("barbarian-rage") || !hasCurrentClassFeature("barbarian-relentless-rage")) return null;
    const maximumHp = readMaximumHp();
    const damage = applyDamageState(currentHp, combatState.temporaryHp, amount);
    if (damage.currentHp !== 0 || (maximumHp > 0 && damage.overflowDamage >= maximumHp)) return null;
    const key = "barbarian-relentless-rage";
    const resource = globalScope.TabletopActions?.getActionResourceState({ resourceKey: key });
    if (!resource?.remaining) return null;
    const level = getClassEntry("barbarian", { blank: 0 })?.level;
    const spent = getBuiltInResourceSpent(key);
    const value = name => globalScope.evaluateClassValue?.("barbarian", name, { level });
    const dc = value("relentlessRageBaseDc") + spent * value("relentlessRageDcStep");
    const restoredHp = value("relentlessRageHitPoints");
    if (!Number.isSafeInteger(dc) || !Number.isSafeInteger(restoredHp) || restoredHp < 1) return null;
    return { currentHp, amount, spent, dc, restoredHp,
      token: JSON.stringify([currentHp, combatState.temporaryHp, maximumHp, amount, level, spent]) };
  }

  async function resolveRelentlessRage(context, trigger) {
    const content = document.createElement("div");
    const prompt = document.createElement("p");
    prompt.textContent = "進行 DC " + context.dc + " 體質豁免。";
    content.append(prompt);
    if (globalScope.DiceRoller?.isEnabled()) {
      const roll = document.createElement("button");
      roll.type = "button";
      roll.className = "tabletop-compact-button";
      roll.textContent = "擲體質豁免";
      const resultText = document.createElement("p");
      resultText.setAttribute("aria-live", "polite");
      roll.addEventListener("click", () => {
        const bonus = Number(getTabletopSaveValue("con"));
        const expression = "1d20" + (Number.isFinite(bonus) && bonus !== 0 ? (bonus > 0 ? "+" : "") + bonus : "");
        const result = globalScope.DiceRoller.rollExpression(expression, { label: "頑強狂暴", notify: false });
        if (!Number.isFinite(result?.total)) return;
        resultText.textContent = result.equation + "，" + (result.total >= context.dc ? "成功。" : "失敗。");
        roll.disabled = true;
      });
      content.append(roll, resultText);
    }
    const choice = await globalScope.AppDialog?.showContent({
      title: "頑強狂暴", content, trigger, allowNested: true, dismissOnBackdrop: false,
      actions: [
        { label: "取消", value: "cancel" },
        { label: "失敗", value: "failure" },
        { label: "成功（HP 改為 " + context.restoredHp + "）", value: "success", intent: "primary" }
      ]
    });
    if (choice !== "success" && choice !== "failure") return null;
    const current = getRelentlessRageContext(readCurrentHp(), context.amount);
    if (current?.token !== context.token) {
      globalScope.AppDialog?.notify("角色狀態已變更，請重新輸入傷害。", { tone: "warning" });
      return null;
    }
    return { saved: choice === "success", currentHp: context.restoredHp };
  }

  async function applyLifeOperation(operation, amount, options = {}) {
    if (!["damage", "heal"].includes(operation)) return { ok: false, message: "無法執行這項 HP 操作。" };
    if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: false, message: "請輸入大於 0 的整數。" };
    const currentHp = readCurrentHp();
    if (currentHp === null) {
      return { ok: false, reason: "missing-current-hp", message: "請先在角色卡填入目前 HP。" };
    }
    const context = operation === "damage" ? getRelentlessRageContext(currentHp, amount) : null;
    const outcome = context ? await resolveRelentlessRage(context, options.trigger) : null;
    if (context && !outcome) return { ok: false, canceled: true };
    return commitLifeOperationWithTween(operation, amount, currentHp, context, outcome);
  }

  const commitLifeOperationWithTween = withHpTween(commitLifeOperation);

  function commitLifeOperation(operation, amount, currentHp, relentlessContext, relentlessResult) {
    undoSnapshot =
      createLifeSnapshot();

    if (operation === "damage") {
      const maximumHp =
        readMaximumHp();

      const wasStable =
        combatState.deathSaveStable;

      const wasSacrificed =
        combatState.heroicSacrifice;

      const result =
        applyDamageState(
          currentHp,
          combatState.temporaryHp,
          amount
        );

      combatState.temporaryHp =
        result.temporaryHp;

      if (relentlessResult?.saved) {
        undoSnapshot.relentlessRageSpent = relentlessContext.spent;
        combatState.builtInResourceUsage["barbarian-relentless-rage"] = relentlessContext.spent + 1;
        setCurrentHp(relentlessResult.currentHp);
        markStateChanged(`頑強狂暴成功，目前 HP 是 ${relentlessResult.currentHp}，狂暴持續。`);
        return { ok: true };
      }

      setCurrentHp(
        result.currentHp
      );

      if (wasSacrificed) {
        markStateChanged(
          appendConcentrationSaveReminder(
            `${HEROIC_SACRIFICE_LABEL}；本次傷害僅更新臨時 HP 記錄。`,
            amount
          )
        );

        return { ok: true };
      }

      if (currentHp === 0) {
        if (
          maximumHp !== null
          && maximumHp > 0
          && amount >= maximumHp
        ) {
          markHeroicSacrifice({
            forceHpZero: true
          });

          markStateChanged(
            appendConcentrationSaveReminder(
              `HP 為 0 時受到 ${amount} 點傷害，達到最大 HP ${maximumHp}；${HEROIC_SACRIFICE_LABEL}。`,
              amount
            )
          );

          return { ok: true };
        }

        const failureResult =
          addDeathSaveFailures(1);

        if (
          failureResult.heroicSacrifice
        ) {
          markStateChanged(
            appendConcentrationSaveReminder(
              `HP 為 0 時受到傷害，死亡豁免失敗 +1；累積 3 次失敗，${HEROIC_SACRIFICE_LABEL}。`,
              amount
            )
          );
        } else if (wasStable) {
          markStateChanged(
            appendConcentrationSaveReminder(
              `穩定狀態已解除；死亡豁免失敗 +1，目前 ${failureResult.total}/3。`,
              amount
            )
          );
        } else {
          markStateChanged(
            appendConcentrationSaveReminder(
              `HP 為 0 時受到傷害；死亡豁免失敗 +1，目前 ${failureResult.total}/3。`,
              amount
            )
          );
        }

        return { ok: true };
      }

      if (result.currentHp === 0) {
        clearDeathSaves();
        enterDeathSaveCondition();

        if (
          maximumHp !== null
          && maximumHp > 0
          && result.overflowDamage
            >= maximumHp
        ) {
          markHeroicSacrifice({
            forceHpZero: true
          });

          markStateChanged(
            appendConcentrationSaveReminder(
              `受到 ${amount} 點傷害，降至 0 HP 後仍剩餘 ${result.overflowDamage} 點傷害，達到最大 HP ${maximumHp}；${HEROIC_SACRIFICE_LABEL}。`,
              amount
            )
          );

          return { ok: true };
        }

        const maximumHpNote =
          maximumHp === null
          || maximumHp <= 0
            ? "；目前沒有有效最大 HP，因此無法判定大量傷害即死"
            : "";

        const temporaryHpNote = result.temporaryHpLost > 0
          ? `，臨時 HP 扣除 ${result.temporaryHpLost}`
          : "";

        markStateChanged(
          appendConcentrationSaveReminder(
            `受到 ${amount} 點傷害${temporaryHpNote}，目前 HP 降至 0；角色昏迷、倒地且失能，並開始死亡豁免${maximumHpNote}。`,
            amount
          )
        );

        return { ok: true };
      }

      const temporaryHpNote = result.temporaryHpLost > 0
        ? `，臨時 HP 扣除 ${result.temporaryHpLost}`
        : "";

      markStateChanged(
        appendConcentrationSaveReminder(
          `受到 ${amount} 點傷害${temporaryHpNote}。`,
          amount
        )
      );

      return { ok: true };
    }

    const maximumHp =
      readMaximumHp();

    if (maximumHp === null || maximumHp <= 0) {
      undoSnapshot = null;
      renderHealth();
      return { ok: false, message: "請先設定有效的最大 HP。" };
    }

    const result =
      applyHealingState(
        currentHp,
        maximumHp,
        amount
      );

    setCurrentHp(
      result.currentHp
    );

    if (result.currentHp > 0) {
      clearCriticalLifeState();
      if (currentHp === 0) {
        reviveFromZeroHpCondition();
      }
    }

    markStateChanged(
      currentHp === 0 && result.currentHp > 0
        ? `獲得治療 ${result.restoredHp} 點；${getRevivedConditionMessage()}`
        : `獲得治療 ${result.restoredHp} 點。`
    );
    return { ok: true };
  }

  function grantTemporaryHitPoints(amount, { sourceLabel = "" } = {}) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return Object.freeze({ ok: false, reason: "invalid-amount" });
    }
    const previousTemporaryHp = combatState.temporaryHp;
    const temporaryHp = Math.max(previousTemporaryHp, amount);
    undoSnapshot = createLifeSnapshot();
    combatState.temporaryHp = temporaryHp;
    markStateChanged(`${sourceLabel}臨時 HP 已設為 ${temporaryHp}（與既有值取較高者，不相加）。`);
    return Object.freeze({ ok: true, previousTemporaryHp, temporaryHp });
  }

  function handleTemporaryHpSubmit(event) {
    event.preventDefault();
    const result = setTemporaryHp(parseOperationAmount(elements.temporaryHpInput, { allowZero: true }));
    setFormError(elements.temporaryHpInput, elements.temporaryHpError, result.message);
    if (result.ok) elements.temporaryHpInput.value = "";
  }

  function setTemporaryHp(amount) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      return { ok: false, message: "請輸入 0 或大於 0 的整數。" };
    }

    undoSnapshot = createLifeSnapshot();
    const previousTemporaryHp = combatState.temporaryHp;
    combatState.temporaryHp = amount;
    markStateChanged(`臨時 HP 已從 ${previousTemporaryHp} 設為 ${amount}。`);
    return { ok: true };
  }

  function toggleTemporaryHpForm() {
    if (
      !elements.temporaryHpForm
      || !elements.temporaryHpToggle
    ) {
      return;
    }

    const open =
      elements.temporaryHpForm.hidden;

    elements.temporaryHpForm.hidden =
      !open;

    elements.temporaryHpToggle
      .setAttribute(
        "aria-expanded",
        String(open)
      );

    if (open) {
      elements.temporaryHpInput
        ?.focus();
    } else {
      setFormError(
        elements.temporaryHpInput,
        elements.temporaryHpError
      );
    }
  }

  function handleUndo() {
    if (!undoSnapshot) {
      return;
    }

    const snapshot =
      undoSnapshot;

    undoSnapshot = null;

    combatState.temporaryHp =
      snapshot.temporaryHp;
    if (combatState.druid) {
      combatState.druid.formKey = snapshot.druidFormKey || "";
      if (snapshot.druidItemCrForm) combatState.druid.itemCrForm = true;
      else delete combatState.druid.itemCrForm;
    }
    if (snapshot.activeTransformation) combatState.transformations.active = snapshot.activeTransformation;
    else delete combatState.transformations.active;
    combatState.activeStates = snapshot.activeStates;
    if (snapshot.polymorphConcentration) setConcentrationSpellId("polymorph", "", { silent: true });
    if (snapshot.relentlessRageSpent !== undefined) {
      const key = "barbarian-relentless-rage";
      if (snapshot.relentlessRageSpent > 0) combatState.builtInResourceUsage[key] = snapshot.relentlessRageSpent;
      else delete combatState.builtInResourceUsage[key];
    }

    combatState.deathSaveSuccesses =
      snapshot.deathSaveSuccesses;

    combatState.deathSaveFailures =
      snapshot.deathSaveFailures;

    combatState.deathSaveStable =
      snapshot.deathSaveStable;

    combatState.heroicSacrifice =
      snapshot.heroicSacrifice;

    updateActiveConditions(snapshot.activeConditions);

    setCurrentHp(
      snapshot.currentHp
    );

    const currentHpLabel =
      snapshot.currentHp === null
        ? "未填"
        : snapshot.currentHp;

    markStateChanged(
      `已復原上一筆生命值操作：目前 HP ${currentHpLabel}，臨時 HP ${snapshot.temporaryHp}。`
    );
  }

  function handleHpSourceChange() {
    if (isUpdatingHp) {
      return;
    }

    undoSnapshot = null;

    const currentHp =
      readCurrentHp();

    const wasSacrificed =
      combatState.heroicSacrifice;

    const revived =
      currentHp !== null
      && currentHp > 0
        && (
          hasDeathSaveState()
          || combatState.activeConditions.includes("unconscious")
        );

    if (revived) {
      clearCriticalLifeState();
      reviveFromZeroHpCondition();
    } else if (currentHp === 0) {
      enterDeathSaveCondition();
    }

    render();

    if (revived) {
      scheduleCharacterSave();

      announce(
        wasSacrificed
          ? `目前 HP 已高於 0，「${HEROIC_SACRIFICE_LABEL}」與死亡豁免狀態已清除。`
          : `目前 HP 已高於 0，死亡豁免與穩定狀態已清除，${getRevivedConditionMessage()}`
      );
    }
  }

  function handleDeathSaveClick(
    event
  ) {
    const button =
      event.target.closest("button");

    if (!button) {
      return;
    }

    if (
      button === elements.deathReset
    ) {
      const hadSacrifice =
        clearHeroicSacrifice();

      clearDeathSaves();
      enterDeathSaveCondition();

      markStateChanged(
        hadSacrifice
          ? `死亡豁免、穩定與「${HEROIC_SACRIFICE_LABEL}」狀態已手動重置。`
          : "死亡豁免與穩定狀態已手動重置。"
      );

      return;
    }

    if (
      combatState.heroicSacrifice
    ) {
      return;
    }

    if (
      button === elements.stable
    ) {
      if (
        combatState.deathSaveStable
      ) {
        combatState.deathSaveStable =
          false;

        markStateChanged(
          "穩定狀態已取消，角色仍為 0 HP 並處於昏迷。"
        );
      } else {
        becomeStable();

        markStateChanged(
          "已標記為穩定；死亡豁免成功與失敗紀錄已歸零。"
        );
      }

      return;
    }

    const kind =
      button.dataset
        .deathSaveKind;

    const slot =
      Number(
        button.dataset
          .deathSaveSlot
      );

    if (
      !kind
      || !Number.isInteger(slot)
    ) {
      return;
    }

    combatState.deathSaveStable =
      false;

    const stateKey =
      kind === "success"
        ? "deathSaveSuccesses"
        : "deathSaveFailures";

    combatState[stateKey] =
      combatState[stateKey] >= slot
        ? slot - 1
        : slot;

    if (
      kind === "success"
      && combatState
        .deathSaveSuccesses >= 3
    ) {
      becomeStable();

      markStateChanged(
        "死亡豁免累積 3 次成功：角色已穩定，成功與失敗紀錄已歸零。"
      );

      return;
    }

    if (
      kind === "failure"
      && combatState
        .deathSaveFailures >= 3
    ) {
      markHeroicSacrifice({
        forceHpZero: true
      });

      markStateChanged(
        `死亡豁免累積 3 次失敗：${HEROIC_SACRIFICE_LABEL}。`
      );

      return;
    }

    const kindLabel =
      kind === "success"
        ? "成功"
        : "失敗";

    markStateChanged(
      `死亡豁免${kindLabel}已記錄 ${combatState[stateKey]} 格。`
    );
  }

  // 死亡豁免目前的豁免加值與原骰下限（跑團用的魔法物品效果，荒野形態沿用 getMagicEffects 的過濾）。
  // 原骰下限另外合併效果來源的 deathSaveMinimum（getActiveEffectNumbers()），取最大；來源寫最大的那幾個。
  // rollMode：死亡豁免的優勢或劣勢（只顯示，不自動擲兩次）。
  function getDeathSaveModifiers() {
    const effects = getMagicEffects();
    const bonus = Number.isSafeInteger(effects?.saves) ? effects.saves : 0;
    const candidates = [
      ...(effects?.deathSave?.minimum ? [{ value: effects.deathSave.minimum, sources: [...effects.deathSave.sources] }] : []),
      ...(globalScope.getActiveEffectNumbers?.("deathSaveMinimum") || []).map(item => ({ value: item.value, sources: [item.label] }))
    ];
    const minimum = candidates.reduce((best, item) => Math.max(best, item.value), 0);
    return {
      bonus,
      bonusSources: (effects?.sources || []).filter(source => source.saves).map(source => source.label),
      minimum,
      minimumSources: [...new Set(candidates.filter(item => item.value === minimum).flatMap(item => item.sources))],
      rollMode: effects ? getTabletopRollModes(effects).deathSave || null : null
    };
  }

  // 結果訊息裡的擲骰部分，例如「7」「7 +2 = 9」「7（癒合護墜改為 10）+2 = 12」。
  function formatDeathSaveRoll(evaluation, modifiers) {
    const changed = evaluation.die !== undefined && evaluation.die !== evaluation.roll;
    const dieText = changed
      ? `${evaluation.roll}（${modifiers.minimumSources.join("、")}改為 ${evaluation.die}）`
      : String(evaluation.roll);
    if (!evaluation.bonus) return dieText;
    const sign = evaluation.bonus < 0 ? "-" : "+";
    return `${dieText}${changed ? "" : " "}${sign}${Math.abs(evaluation.bonus)} = ${evaluation.total}`;
  }

  function recordDeathSaveRoll(roll, modifiers = getDeathSaveModifiers()) {
    const evaluation =
      evaluateDeathSaveRoll(roll, modifiers);
    const rollText = evaluation.valid ? formatDeathSaveRoll(evaluation, modifiers) : "";

    if (!evaluation.valid) {
      return Object.freeze({
        applied: false,
        reason: "invalid-roll",
        evaluation,
        state: collectState()
      });
    }

    const currentHp =
      readCurrentHp();

    if (currentHp !== 0) {
      return Object.freeze({
        applied: false,
        reason: "hp-not-zero",
        evaluation,
        state: collectState()
      });
    }

    if (
      combatState.heroicSacrifice
    ) {
      return Object.freeze({
        applied: false,
        reason: "heroic-sacrifice",
        evaluation,
        state: collectState()
      });
    }

    if (
      combatState.deathSaveStable
    ) {
      return Object.freeze({
        applied: false,
        reason: "stable",
        evaluation,
        state: collectState()
      });
    }

    undoSnapshot =
      createLifeSnapshot();

    if (
      evaluation.outcome
        === "revive"
    ) {
      const maximumHp =
        readMaximumHp();

      if (
        maximumHp !== null
        && maximumHp <= 0
      ) {
        undoSnapshot = null;

        return Object.freeze({
          applied: false,
          reason:
            "invalid-maximum-hp",
          evaluation,
          state: collectState()
        });
      }

      setCurrentHp(1);

      clearCriticalLifeState();
      reviveFromZeroHpCondition();

      markStateChanged(
        `死亡豁免擲出 20：恢復 1 HP，死亡豁免、穩定與英勇犧牲狀態已清除；${getRevivedConditionMessage()}`
      );

      return Object.freeze({
        applied: true,
        evaluation,
        state: collectState()
      });
    }

    if (
      evaluation.outcome
        === "success"
    ) {
      const result =
        addDeathSaveSuccesses(
          evaluation.successes
        );

      if (result.stable) {
        markStateChanged(
          "死亡豁免累積 3 次成功：角色已穩定，成功與失敗紀錄已歸零。"
        );
      } else {
        markStateChanged(
          `死亡豁免擲出 ${rollText}：成功，目前成功 ${combatState.deathSaveSuccesses}/3。`
        );
      }

      return Object.freeze({
        applied: true,
        evaluation,
        state: collectState()
      });
    }

    const result =
      addDeathSaveFailures(
        evaluation.failures
      );

    if (
      result.heroicSacrifice
    ) {
      const failureLabel =
        evaluation.die === 1
          ? "擲出 1，計 2 次失敗"
          : `擲出 ${rollText}，失敗`;

      markStateChanged(
        `死亡豁免${failureLabel}；累積 3 次失敗，${HEROIC_SACRIFICE_LABEL}。`
      );
    } else {
      const failureLabel =
        evaluation.die === 1
          ? "擲出 1：失敗 +2"
          : `擲出 ${rollText}：失敗 +1`;

      markStateChanged(
        `死亡豁免${failureLabel}，目前失敗 ${combatState.deathSaveFailures}/3。`
      );
    }

    return Object.freeze({
      applied: true,
      evaluation,
      state: collectState()
    });
  }

  function setModalBackgroundInert(
    inert
  ) {
    if (!inert) {
      conditionModalBackgroundStates
        ?.forEach(
          (
            wasInert,
            element
          ) => {
            if (element.isConnected) {
              element.inert =
                wasInert;
            }
          }
        );

      conditionModalBackgroundStates =
        null;

      return;
    }

    conditionModalBackgroundStates =
      new Map();

    document
      .querySelectorAll("body > *")
      .forEach((element) => {
        if (
          !(element instanceof HTMLElement)
          || element.id === "app-toast"
          || element.id === "scroll-buttons"
          || element
            === elements.conditionModal
        ) {
          return;
        }

        conditionModalBackgroundStates
          .set(
            element,
            element.inert
          );

        element.inert = true;
      });
  }

  function renderConditionDescription(
    container,
    conditionKey,
    {
      useDraftExhaustion = false
    } = {}
  ) {
    if (!container) {
      return;
    }

    if (
      conditionKey === "exhaustion"
    ) {
      const inputLevel =
        useDraftExhaustion
          ? readIntegerInput(
              elements.exhaustionInput
            )
          : null;

      const exhaustion =
        getExhaustionEffects(
          inputLevel === null
            ? combatState
                .exhaustionLevel
            : inputLevel
        );

      const currentEffect =
        exhaustion.level > 0
          ? (
              `目前 ${exhaustion.level} 級：`
              + `D20 檢定 −${exhaustion.d20Penalty}，`
              + `速度 −${exhaustion.speedPenaltyFeet} 呎。`
            )
          : "目前 0 級：沒有力竭減值。";

      container.textContent =
          "力竭每級使 D20 檢定 −2、速度 −5 呎；"
          + `6 級時${HEROIC_SACRIFICE_LABEL}。`
          + "完成長休可降低 1 級。"
          + currentEffect;

      return;
    }

    const isHazard =
      getHazardData().some(
        (hazard) =>
          hazard.key === conditionKey
      );

    if (
      isHazard
      && typeof globalScope
        .renderDndHazardDescription
        === "function"
    ) {
      globalScope
        .renderDndHazardDescription(
          container,
          conditionKey
        );

      return;
    }

    if (
      typeof globalScope
        .renderDndConditionDescription
        === "function"
    ) {
      globalScope
        .renderDndConditionDescription(
          container,
          conditionKey
        );
    }
  }

  function renderModalDescription(
    conditionKey
  ) {
    renderConditionDescription(
      elements.conditionDescription,
      conditionKey,
      {
        useDraftExhaustion: true
      }
    );
  }

  function rollHazardCheck(conditionKey) {
    const readModifier = id => parseRollModifier(getDruidEffectiveValue(id,
      getReadOnlySourceValue(document.getElementById(id))));
    let label = "體質豁免";
    let modifier = parseRollModifier(getTabletopSaveValue("con"));
    let dc = 10;
    if (conditionKey === "falling") {
      const athletics = readModifier("skill-運動");
      const acrobatics = readModifier("skill-體操");
      const useAthletics = athletics !== null && (acrobatics === null || athletics >= acrobatics);
      label = useAthletics ? "運動檢定" : "體操檢定";
      modifier = useAthletics ? athletics : acrobatics;
      dc = 15;
    }
    if (modifier === null) {
      globalScope.AppDialog?.notify("請先填入屬性值，才能進行危害檢定。", { tone: "warning" });
      return false;
    }
    const penalty = getExhaustionEffects(combatState.exhaustionLevel).d20Penalty;
    const expression = `1d20${modifier >= 0 ? "+" : ""}${modifier}${penalty ? `-${penalty}` : ""}`;
    const title = conditionKey === "falling" ? "落水減傷" : "進食不足";
    const result = globalScope.DiceRoller?.rollExpression(expression, {
      label: `${title}：${label}（DC ${dc}）`, force: true, notify: false
    });
    if (!result) {
      globalScope.AppDialog?.notify("無法進行危害檢定，請稍後再試。", { tone: "warning" });
      return false;
    }
    const success = result.total >= dc;
    const outcome = conditionKey === "falling"
      ? (success ? "成功，此次墜落傷害減半。" : "失敗，此次墜落傷害不減半。")
      : (success ? "成功。" : "失敗，一日結束時獲得 1 級力竭，請手動調整。");
    globalScope.AppDialog.notify(`${title}：${label}（DC ${dc}），${result.equation}，${outcome}`, {
      tone: success ? "success" : "warning", variant: "dice-roll", duration: 8000
    });
    return false;
  }

  function showConditionDescription(
    trigger,
    conditionKey
  ) {
    if (!globalScope.AppDialog) {
      return;
    }

    const condition =
      getConditionData().find(
        (item) =>
          item.key === conditionKey
      );

    const hazard =
      getHazardData().find(
        (item) =>
          item.key === conditionKey
      );

    const isHazard = Boolean(hazard);

    const label =
      conditionKey === "exhaustion"
        ? "力竭"
        : condition?.zh
          || hazard?.zh
          || "狀態／危害";

    const content =
      document.createElement("div");

    content.className =
      "tabletop-condition-detail";

    renderConditionDescription(
      content,
      conditionKey
    );

    const hazardActions = [];
    if (conditionKey === "burning") {
      hazardActions.push({ label: "倒地翻滾滅火", value: "end-prone" });
    }
    if (conditionKey === "falling") {
      hazardActions.push({ label: "危害結束並倒地", value: "end-prone" });
      hazardActions.push({ label: "落水減傷豁免", resolve: () => rollHazardCheck(conditionKey) });
    }
    if (conditionKey === "malnutrition") {
      hazardActions.push({ label: "進食不足豁免", resolve: () => rollHazardCheck(conditionKey) });
    }

    void globalScope.AppDialog.showContent({
      title: `${label}說明`,
      content,
      actions: [
        ...hazardActions,
        {
          label: isHazard
            ? "危害結束"
            : "狀態結束",
          intent: "danger",
          value: "end-condition"
        },
        {
          label: "關閉",
          intent: "primary",
          value: "close"
        }
      ],
      trigger
    }).then((result) => {
      if (result !== "end-condition" && result !== "end-prone") {
        return;
      }

      const ended =
        conditionKey === "exhaustion"
          ? combatState.exhaustionLevel > 0
          : removeActiveCondition(conditionKey);

      if (!ended) {
        if (combatState.activeConditions.includes(conditionKey)) {
          globalScope.AppDialog.notify("其他仍啟用的狀態也會造成此狀態，請先結束相關狀態。", { tone: "warning" });
        }
        return;
      }

      if (result === "end-prone") addActiveCondition("prone");

      if (conditionKey === "exhaustion") {
        combatState.exhaustionLevel = 0;
        elements.exhaustionInput.value = "0";
      } else {
        for (const checkbox of elements.conditionOptions?.querySelectorAll("input[data-condition-option]") || []) {
          checkbox.checked = combatState.activeConditions.includes(checkbox.value);
        }
      }

      markStateChanged(
        `已結束「${label}」${isHazard ? "危害" : "狀態"}${result === "end-prone" ? "，並獲得倒地狀態" : ""}。`
      );
    });
  }

  function populateConditionOptions() {
    if (!elements.conditionOptions) {
      return;
    }

    const rows =
      getTrackableStatusData()
        .filter(
          (condition) =>
            condition.key
              !== "exhaustion"
        )
        .map((condition) => {
          const row =
            document.createElement(
              "div"
            );

          row.className =
            "tabletop-condition-option";

          const label =
            document.createElement(
              "label"
            );

          const checkbox =
            document.createElement(
              "input"
            );

          checkbox.type =
            "checkbox";

          checkbox.value =
            condition.key;

          checkbox.dataset
            .conditionOption =
              condition.key;

          checkbox.dataset
            .stateTransient =
              "true";

          const labelText =
            document.createElement(
              "span"
            );

          labelText.textContent =
            condition.zh;

          label.append(
            checkbox,
            labelText
          );

          const infoButton =
            document.createElement(
              "button"
            );

          infoButton.type =
            "button";

          infoButton.className =
            "tabletop-condition-info";

          infoButton.dataset
            .conditionInfo =
              condition.key;

          infoButton.setAttribute(
            "aria-label",
            `查看${condition.zh}說明`
          );

          infoButton.textContent =
            "說明";

          row.append(
            label,
            infoButton
          );

          return row;
        });

    elements.conditionOptions
      .replaceChildren(...rows);
  }

  function openConditionModal(
    trigger,
    conditionKey = ""
  ) {
    if (!elements.conditionModal) {
      return;
    }

    conditionModalTrigger =
      trigger instanceof HTMLElement
        ? trigger
        : document.activeElement;

    elements.conditionOptions
      .querySelectorAll(
        "input[data-condition-option]"
      )
      .forEach((checkbox) => {
        checkbox.checked =
          combatState
            .activeConditions
            .includes(
              checkbox.value
            );
      });

    elements.exhaustionInput.value =
      String(
        combatState.exhaustionLevel
      );

    elements.conditionError
      .textContent = "";

    elements.exhaustionInput
      .setAttribute(
        "aria-invalid",
        "false"
      );

    const defaultKey =
      conditionKey
      || combatState
        .activeConditions[0]
      || (
        combatState
          .exhaustionLevel > 0
          ? "exhaustion"
          : ""
      )
      || getTrackableStatusData()[0]
        ?.key;

    renderModalDescription(
      defaultKey
    );

    elements.conditionModal.hidden =
      false;

    elements.conditionModal.inert =
      false;

    elements.conditionModal
      .setAttribute(
        "aria-hidden",
        "false"
      );

    globalScope.TabletopPolymorph?.renderConditionControl(elements.conditionModal, () => {
      const opener = conditionModalTrigger;
      closeConditionModal({ restoreFocus: false });
      return opener;
    });
    setModalBackgroundInert(true);

    document.documentElement
      .classList.add(
        "tabletop-condition-modal-open"
      );

    const initialFocus =
      conditionKey === "exhaustion"
        ? elements.exhaustionInput
        : (
            elements.conditionOptions
              .querySelector(
                `input[data-condition-option="${conditionKey}"]`
              )
            || elements
              .conditionOptions
              .querySelector(
                "input[data-condition-option]"
              )
            || elements
              .conditionClose
          );

    initialFocus.focus();
  }

  function closeConditionModal({
    restoreFocus = true
  } = {}) {
    if (
      !elements.conditionModal
      || elements.conditionModal.hidden
    ) {
      return;
    }

    elements.conditionModal.inert =
      true;

    elements.conditionModal.hidden =
      true;

    elements.conditionModal
      .setAttribute(
        "aria-hidden",
        "true"
      );

    setModalBackgroundInert(false);

    document.documentElement
      .classList.remove(
        "tabletop-condition-modal-open"
      );

    if (
      restoreFocus
      && conditionModalTrigger
        instanceof HTMLElement
      && conditionModalTrigger
        .isConnected
      && !conditionModalTrigger
        .closest("[inert]")
    ) {
      conditionModalTrigger.focus();
    }

    conditionModalTrigger = null;
  }

  function handleConditionModalSubmit(
    event
  ) {
    event.preventDefault();

    const exhaustionLevel =
      parseOperationAmount(
        elements.exhaustionInput,
        {
          allowZero: true
        }
      );

    if (
      exhaustionLevel === null
      || exhaustionLevel > 6
    ) {
      elements.exhaustionInput
        .setAttribute(
          "aria-invalid",
          "true"
        );

      elements.conditionError
        .textContent =
          "力竭等級請輸入 0～6 的整數。";

      elements.exhaustionInput
        .focus();

      return;
    }

    const previousExhaustionLevel =
      combatState.exhaustionLevel;

    updateActiveConditions(
      Array.from(
        elements.conditionOptions
          .querySelectorAll(
            "input[data-condition-option]:checked"
          ),
        (checkbox) =>
          checkbox.value
      ));

    combatState.exhaustionLevel =
      exhaustionLevel;

    const exhaustion =
      getExhaustionEffects(
        exhaustionLevel
      );

    const newlyReachedFatalExhaustion =
      previousExhaustionLevel < 6
      && exhaustion.heroicSacrifice;

    if (
      newlyReachedFatalExhaustion
    ) {
      undoSnapshot = null;

      markHeroicSacrifice({
        forceHpZero: true
      });
    }

    closeConditionModal();

    const total =
      combatState
        .activeConditions
        .length
      + (
        combatState
          .exhaustionLevel > 0
          ? 1
          : 0
      );

    if (
      newlyReachedFatalExhaustion
    ) {
      markStateChanged(
        `目前狀態／危害已更新，共標記 ${total} 項。力竭 6 級：${HEROIC_SACRIFICE_LABEL}。`
      );

      return;
    }

    if (exhaustion.level > 0) {
      markStateChanged(
        `目前狀態／危害已更新，共標記 ${total} 項。力竭${exhaustion.level}、骰-${exhaustion.d20Penalty}、速-${exhaustion.speedPenaltyFeet}。`
      );

      return;
    }

    markStateChanged(
      `目前狀態／危害已更新，共標記 ${total} 項。`
    );
  }

  function handleConditionModalKeydown(
    event
  ) {
    if (
      elements.conditionModal.hidden
    ) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      closeConditionModal();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable =
      Array.from(
        elements.conditionModal
          .querySelectorAll(
            "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])"
          )
      ).filter(
        (element) =>
          !element.hidden
      );

    if (!focusable.length) {
      return;
    }

    const first =
      focusable[0];

    const last =
      focusable[
        focusable.length - 1
      ];

    if (
      event.shiftKey
      && document.activeElement
        === first
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey
      && document.activeElement
        === last
    ) {
      event.preventDefault();
      first.focus();
    }
  }

  function setActivePanel(
    panel,
    {
      persist = true,
      restoreScroll = true,
      focusTab = false
    } = {}
  ) {
    const requestedPanel = TABLETOP_PANELS.includes(panel) ? panel : "overview";
    const nextPanel = isTabletopPanelAvailable(requestedPanel) ? requestedPanel : "overview";

    if (restoreScroll && initialized && currentMode === "tabletop") {
      panelScrollPositions[currentPanel] = window.scrollY;
    }

    currentPanel = nextPanel;
    const metamagic = document.getElementById("tabletop-metamagic-section");
    const metamagicMount = document.getElementById(nextPanel === "actions" ? "tabletop-actions-metamagic-mount" : "tabletop-spells-metamagic-mount");
    if (metamagic && metamagicMount && metamagic.parentElement !== metamagicMount) metamagicMount.appendChild(metamagic);
    // 選項庫的區塊（21.37）跟著超魔法區搬到目前的頁（行動頁或法術頁）。
    const optionLibraries = document.getElementById("tabletop-option-libraries");
    if (optionLibraries && metamagicMount && optionLibraries.parentElement !== metamagicMount) metamagicMount.appendChild(optionLibraries);

    elements.tabletopTabs?.forEach(tab => {
      const selected = tab.dataset.tabletopTab === nextPanel;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      tab.classList.toggle("is-active", selected);
      if (selected && focusTab) tab.focus({ preventScroll: true });
    });

    elements.tabletopPanels?.forEach(panelElement => {
      panelElement.hidden = panelElement.dataset.tabletopPanel !== nextPanel;
    });

    if (persist) {
      globalScope.dndStorage?.setItem(PANEL_PREFERENCE_KEY, nextPanel);
    }

    globalScope.dispatchEvent?.(new CustomEvent("tabletop-panelchange", {
      detail: { panel: nextPanel }
    }));

    if (restoreScroll && currentMode === "tabletop") {
      window.requestAnimationFrame(() => {
        const maximumScroll = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight
        );
        window.scrollTo(0, Math.min(panelScrollPositions[nextPanel] || 0, maximumScroll));
      });
    }
  }

  function handlePanelTabKeydown(event) {
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const tabs = (elements.tabletopTabs || []).filter(tab => !tab.hidden);
    const currentIndex = tabs.indexOf(event.currentTarget);
    let nextIndex = currentIndex;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % tabs.length;
    }
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;
    const nextTab = tabs[nextIndex];
    if (nextTab) setActivePanel(nextTab.dataset.tabletopTab, { focusTab: true });
  }

  function isTabletopPanelAvailable(panel) {
    if (panel !== "spells") return true;
    const canCast = typeof globalScope.hasSpellcastingCapability === "function"
      ? globalScope.hasSpellcastingCapability()
      : true;
    // 身上有生效中的物品法術（魔杖、法杖等）時，沒有施法能力也顯示法術頁的「物品」分組。
    return canCast
      || Boolean(getConcentrationSpellId())
      || combatState.endedConcentrations.length > 0
      || Boolean(getMagicEffects()?.actions.some(item => item.action.spell));
  }

  function syncSpellPanelAvailability() {
    if (!initialized) return;
    const spellTab = elements.tabletopTabs?.find(tab => tab.dataset.tabletopTab === "spells");
    const spellPanel = elements.tabletopPanels?.find(panel => panel.dataset.tabletopPanel === "spells");
    const available = isTabletopPanelAvailable("spells");

    if (spellTab) spellTab.hidden = !available;
    if (elements.tabletopPrimaryTabs) {
      elements.tabletopPrimaryTabs.dataset.visibleTabCount = available ? "5" : "4";
    }

    if (available) return;
    if (spellPanel) spellPanel.hidden = true;
    if (globalScope.dndStorage?.getItem(PANEL_PREFERENCE_KEY) === "spells") {
      globalScope.dndStorage.setItem(PANEL_PREFERENCE_KEY, "overview");
    }
    if (currentPanel === "spells") {
      setActivePanel("overview", {
        persist: true,
        restoreScroll: false,
        focusTab: currentMode === "tabletop"
      });
    }
  }

  function applyModeVisibility(
    mode,
    {
      restoreScroll = true
    } = {}
  ) {
    const nextMode =
      mode === "tabletop"
        ? "tabletop"
        : "sheet";
    const modeChanged = currentMode !== nextMode;

    if (
      restoreScroll
      && initialized
    ) {
      modeScrollPositions[
        currentMode
      ] = window.scrollY;
    }

    currentMode = nextMode;
    if (modeChanged && nextMode === "tabletop") {
      globalScope.twAnalytics?.track?.("tabletop_enter");
    }

    document.documentElement
      .dataset.viewMode =
        nextMode;

    if (elements.modeToggle) {
      const tabletopEnabled = nextMode === "tabletop";
      elements.modeToggle.setAttribute("aria-pressed", String(tabletopEnabled));
      const accessibleLabel = tabletopEnabled ? "返回角色卡" : "進入跑團模式";
      elements.modeToggle.setAttribute("aria-label", accessibleLabel);
      elements.modeToggle.setAttribute("title", accessibleLabel);
      const modeLabel = elements.modeToggle.querySelector("#tabletop-mode-toggle-label");
      if (modeLabel) modeLabel.textContent = "📝";
    }

    if (elements.sheetTabs) {
      elements.sheetTabs.hidden =
        nextMode === "tabletop";
    }

    if (elements.tabletopMode) {
      elements.tabletopMode.hidden =
        nextMode !== "tabletop";
    }

    moveSharedNotesToCurrentMode(nextMode);

    document
      .querySelectorAll(
        ".tab-content"
      )
      .forEach((panel) => {
        panel.hidden =
          nextMode === "tabletop"
          || !panel.classList
            .contains("active");
      });

    const activeSheetTab =
      document
        .querySelector(
          ".tab-content.active"
        )
        ?.id
        ?.replace(
          "tab-",
          ""
        )
      || "basic";

    globalScope.dispatchEvent?.(
      new CustomEvent(
        "modechange",
        {
          detail: {
            mode: nextMode
          }
        }
      )
    );

    globalScope.dispatchEvent?.(
      new CustomEvent(
        "tabchange",
        {
          detail: {
            tab:
              nextMode
                === "tabletop"
                ? "tabletop"
                : activeSheetTab
          }
        }
      )
    );

    if (restoreScroll) {
      window
        .requestAnimationFrame(
          () => {
            const maximumScroll =
              Math.max(
                0,
                document
                  .documentElement
                  .scrollHeight
                - window.innerHeight
              );

            window.scrollTo(
              0,
              Math.min(
                modeScrollPositions[
                  nextMode
                ] || 0,
                maximumScroll
              )
            );
          }
        );
    }

    render();
  }

  function moveSharedNotesToCurrentMode(mode) {
    [
      [elements.inventoryHeadingTools, elements.inventoryHeadingSheetMount, elements.inventoryHeadingTabletopMount],
      [elements.inventoryPanel, elements.gearNotesSheetMount, elements.gearNotesTabletopMount],
      [elements.gearNotesField, elements.gearNotesSheetMount, elements.gearNotesTabletopMount],
      [elements.inventoryActions, elements.gearNotesSheetMount, elements.gearNotesTabletopMount],
      [elements.classExtra, elements.classExtraSheetMount, elements.classExtraTabletopMount],
      [elements.skillExtra, elements.skillExtraSheetMount, elements.skillExtraTabletopMount],
      [elements.spellNotes, elements.spellNotesSheetMount, elements.spellNotesTabletopMount]
    ].forEach(([field, sheetMount, tabletopMount]) => {
      const target = mode === "tabletop" ? tabletopMount : sheetMount;
      if (!field || !target || field.parentElement === target) return;
      target.append(field);
    });
  }

  function cacheElements() {
    Object.assign(
      elements,
      {
        modeToggle:
          document.getElementById(
            "tabletop-mode-toggle"
          ),

        returnToSheet:
          document.getElementById(
            "tabletop-return-to-sheet"
          ),

        sheetTabs:
          document.querySelector(
            "#sheet-tabs-row .tabs"
          ),

        tabletopMode:
          document.getElementById(
            "tabletop-mode"
          ),

        inventoryHeadingTools:
          document.getElementById(
            "inventory-heading-tools"
          ),

        inventoryHeadingSheetMount:
          document.getElementById(
            "inventory-heading-sheet-mount"
          ),

        inventoryHeadingTabletopMount:
          document.getElementById(
            "inventory-heading-tabletop-mount"
          ),

        inventoryPanel:
          document.getElementById(
            "inventory-panel"
          ),

        gearNotesField:
          document.getElementById(
            "gear-notes-field"
          ),

        gearNotesSheetMount:
          document.getElementById(
            "gear-notes-sheet-mount"
          ),

        gearNotesTabletopMount:
          document.getElementById(
            "tabletop-gear-notes-mount"
          ),

        inventoryActions:
          document.getElementById(
            "inventory-actions"
          ),

        classExtra:
          document.getElementById(
            "class-extra"
          ),

        classExtraSheetMount:
          document.getElementById(
            "class-extra-sheet-mount"
          ),

        classExtraTabletopMount:
          document.getElementById(
            "tabletop-class-extra-mount"
          ),

        skillExtra:
          document.getElementById(
            "skill-extra"
          ),

        skillExtraSheetMount:
          document.getElementById(
            "skill-extra-sheet-mount"
          ),

        skillExtraTabletopMount:
          document.getElementById(
            "tabletop-skill-extra-mount"
          ),

        spellNotes:
          document.getElementById(
            "spell-notes"
          ),

        spellNotesSheetMount:
          document.getElementById(
            "spell-notes-sheet-mount"
          ),

        spellNotesTabletopMount:
          document.getElementById(
            "tabletop-spell-notes-mount"
          ),

        tabletopTabs:
          Array.from(document.querySelectorAll("[data-tabletop-tab]")),

        tabletopPrimaryTabs:
          document.querySelector(".tabletop-primary-tabs"),

        tabletopPanels:
          Array.from(document.querySelectorAll("[data-tabletop-panel]")),

        characterSummary:
          document.getElementById(
            "tabletop-character-summary"
          ),

        characterName:
          document.getElementById(
            "tabletop-title"
          ),

        sheetCharacterName:
          document.getElementById(
            "character-name-display"
          ),

        ac:
          document.getElementById(
            "tabletop-ac"
          ),

        initiative:
          document.getElementById(
            "tabletop-initiative"
          ),

        speed:
          document.getElementById(
            "tabletop-speed"
          ),

        passivePerception:
          document.getElementById(
            "tabletop-passive-perception"
          ),

        overviewRuleSection:
          document.getElementById(
            "tabletop-overview-rule-summary-section"
          ),

        overviewRuleSummary:
          document.getElementById(
            "tabletop-overview-rule-summary"
          ),

        abilityModifiers:
          document.getElementById(
            "tabletop-ability-modifiers"
          ),

        savingThrows:
          document.getElementById(
            "tabletop-saving-throw-values"
          ),

        savingThrowNote: document.getElementById("tabletop-saving-throw-note"),

        statEffectNote: document.getElementById("tabletop-stat-effect-note"),

        defenseSection:
          document.getElementById(
            "tabletop-defense-summary-section"
          ),

        defenseSummary:
          document.getElementById(
            "tabletop-defense-summary"
          ),

        spellRuleSection:
          document.getElementById(
            "tabletop-spell-rule-summary-section"
          ),

        spellRuleSummary:
          document.getElementById(
            "tabletop-spell-rule-summary"
          ),

        resourceRuleSection: document.getElementById("tabletop-resource-rule-summary-section"),
        resourceRuleSummary: document.getElementById("tabletop-resource-rule-summary"),

        skillValues:
          document.getElementById(
            "tabletop-skill-values"
          ),

        currentHp:
          document.getElementById(
            "tabletop-current-hp"
          ),

        maximumHp:
          document.getElementById(
            "tabletop-maximum-hp"
          ),

        temporaryHp:
          document.getElementById(
            "tabletop-temporary-hp"
          ),

        currentHpSource:
          document.getElementById(
            "hp"
          ),

        maximumHpSource:
          document.getElementById(
            "hp-display"
          ),

        lifeForm:
          document.getElementById(
            "tabletop-life-form"
          ),

        lifeAmount:
          document.getElementById(
            "tabletop-life-amount"
          ),

        lifeError:
          document.getElementById(
            "tabletop-life-error"
          ),

        temporaryHpForm:
          document.getElementById(
            "tabletop-temporary-hp-form"
          ),

        temporaryHpToggle:
          document.getElementById(
            "tabletop-temporary-hp-toggle"
          ),

        temporaryHpInput:
          document.getElementById(
            "tabletop-temporary-hp-input"
          ),

        temporaryHpError:
          document.getElementById(
            "tabletop-temporary-hp-error"
          ),

        undo:
          document.getElementById(
            "tabletop-undo"
          ),

        liveStatus:
          document.getElementById(
            "tabletop-live-status"
          ),

        activeConditions:
          document.getElementById(
            "tabletop-active-conditions"
          ),

        conditionManage:
          document.getElementById(
            "tabletop-condition-manage"
          ),

        deathSaves:
          document.getElementById(
            "tabletop-death-saves"
          ),

        deathEyebrow:
          document.querySelector(
            "#tabletop-death-saves .tabletop-danger-eyebrow"
          ),

        deathTitle:
          document.getElementById(
            "tabletop-death-title"
          ),

        deathHelp:
          document.querySelector(
            "#tabletop-death-saves .tabletop-field-help"
          ),

        stable:
          document.getElementById(
            "tabletop-death-stable"
          ),

        deathReset:
          document.getElementById(
            "tabletop-death-reset"
          ),

        conditionModal:
          document.getElementById(
            "tabletop-condition-modal"
          ),

        conditionForm:
          document.getElementById(
            "tabletop-condition-form"
          ),

        conditionClose:
          document.getElementById(
            "tabletop-condition-close"
          ),

        conditionCancel:
          document.getElementById(
            "tabletop-condition-cancel"
          ),

        conditionOptions:
          document.getElementById(
            "tabletop-condition-options"
          ),

        exhaustionInput:
          document.getElementById(
            "tabletop-exhaustion-level"
          ),

        conditionDescription:
          document.getElementById(
            "tabletop-condition-description"
          ),

        conditionError:
          document.getElementById(
            "tabletop-condition-error"
          )
      }
    );
  }

  function bindEvents() {
    elements.returnToSheet?.addEventListener("click", () => {
      applyModeVisibility("sheet");
      elements.sheetTabs?.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    });

    elements.tabletopTabs
      ?.forEach(tab => {
        tab.addEventListener("click", () => {
          setActivePanel(tab.dataset.tabletopTab);
        });
        tab.addEventListener("keydown", handlePanelTabKeydown);
      });

    elements.modeToggle
      ?.addEventListener(
        "click",
        async () => {
          if (currentMode === "tabletop") {
            applyModeVisibility("sheet");
            return;
          }
          const introKey = "dnd.tabletopIntroSeen.v1";
          if (globalScope.dndStorage?.getItem(introKey)) {
            fillEmptyCurrentHp();
            applyModeVisibility("tabletop");
            return;
          }
          const confirmed = await globalScope.AppDialog?.requestDecision({
            title: "跑團模式",
            message: "跑團使用的簡易介面，顯示常用數值、戰鬥可用選項、點擊丟骰等功能。",
            cancelLabel: "暫不進入",
            confirmLabel: "進入跑團模式",
            trigger: document.getElementById("utility-menu-toggle")
          });
          if (!confirmed) return;
          globalScope.dndStorage?.setItem(introKey, "1");
          fillEmptyCurrentHp();
          applyModeVisibility("tabletop");
        }
      );

    elements.characterName
      ?.addEventListener(
        "click",
        (event) => {
          requestCharacterName(event.currentTarget);
        }
      );

    elements.sheetCharacterName
      ?.addEventListener(
        "click",
        (event) => {
          requestCharacterName(event.currentTarget);
        }
      );

    elements.characterName
      ?.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          requestCharacterName(event.currentTarget);
        }
      );

    elements.lifeForm
      ?.addEventListener(
        "submit",
        handleLifeOperation
      );

    elements.temporaryHpForm
      ?.addEventListener(
        "submit",
        handleTemporaryHpSubmit
      );

    elements.temporaryHpToggle
      ?.addEventListener(
        "click",
        toggleTemporaryHpForm
      );

    elements.undo
      ?.addEventListener(
        "click",
        withHpTween(handleUndo)
      );

    elements.currentHpSource
      ?.addEventListener(
        "input",
        handleHpSourceChange
      );

    elements.currentHpSource
      ?.addEventListener(
        "change",
        handleHpSourceChange
      );

    elements.deathSaves
      ?.addEventListener(
        "click",
        handleDeathSaveClick
      );

    elements.conditionManage
      ?.addEventListener(
        "click",
        (event) =>
          openConditionModal(
            event.currentTarget
          )
      );

    elements.activeConditions
      ?.addEventListener(
        "click",
        (event) => {
          const button =
            event.target.closest(
              "button[data-condition-key]"
            );

          if (button) {
            showConditionDescription(
              button,
              button.dataset
                .conditionKey
            );
          }
        }
      );

    elements.conditionClose
      ?.addEventListener(
        "click",
        () =>
          closeConditionModal()
      );

    elements.conditionCancel
      ?.addEventListener(
        "click",
        () =>
          closeConditionModal()
      );

    elements.conditionForm
      ?.addEventListener(
        "submit",
        handleConditionModalSubmit
      );

    elements.conditionOptions
      ?.addEventListener(
        "click",
        (event) => {
          const button =
            event.target.closest(
              "button[data-condition-info]"
            );

          if (button) {
            renderModalDescription(
              button.dataset
                .conditionInfo
            );

            // 說明在視窗底部，按下後捲到底方便閱讀。
            const body =
              elements.conditionModal
                ?.querySelector(
                  ".tabletop-condition-modal__body"
                );

            body?.scrollTo({
              top: body.scrollHeight,
              behavior:
                globalScope.matchMedia?.(
                  "(prefers-reduced-motion: reduce)"
                )?.matches
                  ? "auto"
                  : "smooth"
            });
          }
        }
      );

    elements.conditionModal
      ?.addEventListener(
        "click",
        (event) => {
          if (
            event.target
              === elements
                .conditionModal
          ) {
            closeConditionModal();
          }
        }
      );

    elements.conditionModal
      ?.addEventListener(
        "keydown",
        handleConditionModalKeydown
      );

    elements.exhaustionInput
      ?.addEventListener(
        "focus",
        () =>
          renderModalDescription(
            "exhaustion"
          )
      );

    elements.exhaustionInput
      ?.addEventListener(
        "input",
        () =>
          renderModalDescription(
            "exhaustion"
          )
      );

    document.addEventListener(
      "input",
      handleCharacterFieldChange
    );

    document.addEventListener(
      "change",
      handleCharacterFieldChange
    );

    globalScope.addEventListener(
      "dicerollmodechange",
      scheduleRender
    );
    globalScope.addEventListener("spellmanagementchange", scheduleRender);
    // 同調切換與物品變動會改 AC、豁免（魔法物品加值）。
    document.addEventListener("inventory:change", scheduleRender);
  }

  function init() {
    if (initialized) {
      return;
    }

    cacheElements();

    if (!elements.tabletopMode) {
      return;
    }

    initialized = true;

    populateConditionOptions();
    bindEvents();
    renderSheetCharacterName();

    syncSpellPanelAvailability();

    const savedPanel = globalScope.dndStorage?.getItem(PANEL_PREFERENCE_KEY);
    setActivePanel(savedPanel, {
      persist: false,
      restoreScroll: false
    });

    applyModeVisibility(
      "sheet",
      {
        restoreScroll: false
      }
    );

    render();
  }

  const api = {
    init,
    collectState,
    applyState,

    recordDeathSaveRoll,
    pickUpDroppedHands,
    dismissDroppedHands,

    refresh: render,
    setOnboardingKeyStatPreview(active) {
      onboardingKeyStatPreview = Boolean(active);
      renderDisplay();
    },
    setOnboardingSkillPreview(active) {
      onboardingSkillPreview = Boolean(active) && !hasCompleteSkillData();
      renderDisplay();
    },
    isCharacterFieldEvent,
    syncSpellPanelAvailability,
    setMode: applyModeVisibility,
    getMode: () => currentMode,
    setPanel: setActivePanel,
    getPanel: () => currentPanel,
    // 滑動換頁（page-swipe.js）要把鄰頁畫在它還原後的捲動位置。
    getPanelScroll: panel => panelScrollPositions[panel] || 0,
    getTabletopActionPreferences,
    restoreSharedActionPreferences,
    setTabletopActionNotes,
    addCustomTabletopAction,
    customSpellOptions: CUSTOM_SPELL_OPTIONS,
    appendCustomDiceText,
    updateCustomTabletopAction,
    removeCustomTabletopAction,
    setTabletopActionHidden,
    restoreTabletopActionCategory,
    setTabletopActionOrder,
    setTabletopFavorites,
    getCharacterName,
    setCharacterName,
    getLifeStatus,
    applyLifeOperation,
    setTemporaryHp,
    restoreHitPoints: withHpTween(restoreHitPoints),
    grantTemporaryHitPoints: withHpTween(grantTemporaryHitPoints),
    getSpellCastOptions,
    formatFreeSpellCastCost,
    getBlessedHealerEntry,
    getClassHintEntries,
    getConditionRuleEntries,
    createRuleSummaryItem: createDefenseSummaryItem,
    getCanonicalSpellSlotGroups,
    getCanonicalPactSlotGroup,
    getActionSpellSlotChoices,
    spendActionSpellSlot,
    getCreatedSpellSlots,
    setCreatedSpellSlotUsed,
    getFontOfMagicContext,
    convertSpellSlotToPoints,
    createSpellSlotFromPoints,
    getDruidContext,
    getDruidForm,
    getShapeForm,
    getShapeEquipment,
    getActiveTransformation,
    getTransformationContext,
    setTransformationKnown,
    commitTransformation,
    endTransformation,
    setTransformationActionUsed,
    isTransformationActionUsed,
    loadActiveTransformation,
    getDruidFormName,
    getDruidMissingForms,
    getDruidMissingFormKey,
    getMagicEffects,
    getWildShapeEquipmentWear,
    getDruidEffectiveValue,
    getDruidTemporaryHpGain,
    canCastInDruidForm,
    getTabletopSaveValue,
    canApplyMageArmor,
    getMageArmorEffect,
    getPersistentSpellEffects,
    getActiveShillelaghHand,
    getShillelaghCastBlocker,
    setPersistentSpellEffect,
    setMageArmorActive,
    commitDruidOperation,
    commitSpellCastResource,
    getConcentrationSpellId,
    getEndedConcentrations,
    setConcentrationSpellId,
    stopConcentration,
    dismissEndedConcentration,
    getBuiltInResourceSpent,
    setBuiltInResourceSpent,
    clearUserRaceResourceUsage,
    getDivineInterventionLockout,
    isWildShapeCastingBlocked,
    isCharacterIncapacitated,
    getStateDefinitions,
    getActiveStateIds,
    getActiveStateRecord,
    updateActiveStateRecord,
    isStateActive,
    getCastingBlocker,
    getEffectSources,
    getStateStartDetails,
    startState,
    endState,
    getStatesEndingAtRest,
    getRestContext,
    describeCraftedItem,
    describeCraftedRemoval,
    getCraftingPreview,
    commitCraftingItem,
    getChargeConversionContext,
    getChargeConversionPreview,
    commitChargeConversion,
    getAlchemyContext,
    getAlchemyPreview,
    commitAlchemy,
    getSpellStorageContext,
    getSpellStoragePreview,
    commitSpellStorage,
    getArmorModeContext,
    commitArmorMode,
    getDyingRescueContexts,
    getDyingRescuePreview,
    commitDyingRescue,
    getUserClassEntities,
    getClassEntityContext,
    commitClassEntityDeployment,
    commitClassEntityManagement,
    getClassEntityCommand,
    commitClassEntityCommand,
    commitRest,
    getHitDiceContext,
    spendHitDice,
    getCustomResources,
    addCustomResource,
    updateCustomResource,
    setCustomResourceCurrent,
    removeCustomResource,

    logic: Object.freeze({
      applyDamageState,
      applyHealingState,
      calculateConcentrationSaveDc,
      appendConcentrationSaveReminder,
      evaluateDeathSaveRoll,
      getExhaustionEffects,
      normalizeActiveConditions,
      buildSorcererElementalAffinityEntry,
      buildSpellCastOptions,
      getFiendishVigorCastLevel,
      validateSpellCastSelection,
      normalizeBuiltInResourceUsage,
      normalizeConcentrationSpellId,
      normalizeEndedConcentrations,
      normalizeTabletopActionPreferences,
      isValidTabletopActionOrder,
      isValidTabletopFavorites,
      normalizeCustomTabletopSpells,
      isValidUserClassEntities,
      normalizeCustomResources
    })
  };

  globalScope.TabletopMode =
    Object.freeze(api);

  if (
    typeof document !== "undefined"
  ) {
    document.addEventListener(
      "DOMContentLoaded",
      init
    );
  }
})(
  typeof window !== "undefined"
    ? window
    : globalThis
);

(function attachTabletopAvatar(globalScope) {
  "use strict";

  const STORAGE_KEY = "dnd.tabletopAvatar.v1";
  const VISIBILITY_STORAGE_KEY = "dnd.tabletopAvatarVisible.v1";
  const OUTPUT_SIZE = 512;
  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const SHARE_MAX_BYTES = 64 * 1024;
  const pointers = new Map();
  let objectUrl = "";
  let lastGesture = null;
  let state = { x: 0, y: 0, scale: 1, minimumScale: 1 };

  function getElements() {
    return {
      button: document.getElementById("tabletop-avatar-button"),
      layout: document.querySelector(".tabletop-health-layout"),
      visibilityToggle: document.getElementById("tabletop-avatar-visibility-toggle"),
      image: document.getElementById("tabletop-avatar-image"),
      placeholder: document.querySelector(".tabletop-avatar__placeholder"),
      file: document.getElementById("tabletop-avatar-file"),
      modal: document.getElementById("tabletop-avatar-modal"),
      crop: document.getElementById("tabletop-avatar-crop"),
      cropImage: document.getElementById("tabletop-avatar-crop-image"),
      cancel: document.getElementById("tabletop-avatar-cancel"),
      confirm: document.getElementById("tabletop-avatar-confirm")
    };
  }

  function renderTransform(elements) {
    const cropSize = elements.crop.clientWidth;
    const halfWidth = elements.cropImage.naturalWidth * state.scale / 2;
    const halfHeight = elements.cropImage.naturalHeight * state.scale / 2;
    state.x = Math.max(cropSize / 2 - halfWidth, Math.min(halfWidth - cropSize / 2, state.x));
    state.y = Math.max(cropSize / 2 - halfHeight, Math.min(halfHeight - cropSize / 2, state.y));
    elements.cropImage.style.transform = `translate(-50%, -50%) translate(${state.x}px, ${state.y}px) scale(${state.scale})`;
  }

  function setSavedAvatar(elements, dataUrl) {
    elements.image.src = dataUrl || "";
    elements.image.hidden = !dataUrl;
    elements.placeholder.hidden = Boolean(dataUrl);
    elements.button.setAttribute("aria-label", dataUrl ? "放大角色頭像" : "選擇角色圖片");
  }

  function setAvatarVisible(elements, visible, persist = false) {
    elements.layout?.classList.toggle("tabletop-health-layout--avatar-collapsed", !visible);
    elements.button.hidden = !visible;
    elements.visibilityToggle.setAttribute("aria-expanded", String(visible));
    elements.visibilityToggle.setAttribute("aria-label", visible ? "收合角色圖片" : "展開角色圖片");
    elements.visibilityToggle.querySelector("span").textContent = visible ? "‹" : "›";
    if (persist) globalScope.dndStorage?.setItem(VISIBILITY_STORAGE_KEY, String(visible));
  }

  async function prepareAvatarForShare(dataUrl) {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    let type = "image/webp";
    let previousSize = 0;
    for (const limit of [OUTPUT_SIZE, 384, 256]) {
      const size = Math.min(limit, longest);
      if (size === previousSize) continue;
      previousSize = size;
      canvas.width = Math.max(1, Math.round(image.naturalWidth * size / longest));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * size / longest));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const encode = quality => new Promise(resolve => canvas.toBlob(resolve, type, quality));
      let blob = await encode(type === "image/webp" ? 0.82 : 0.85);
      if (blob?.type !== type && type === "image/webp") {
        type = "image/jpeg";
        blob = await encode(0.85);
      }
      if (blob?.type === type && blob.size > SHARE_MAX_BYTES && size === 384) {
        blob = await encode(type === "image/webp" ? 0.7 : 0.75);
      }
      if (blob?.type === type && blob.size && blob.size <= SHARE_MAX_BYTES) {
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      }
    }
    throw new Error("無法把角色頭像縮到 64 KiB。");
  }

  async function validateSharedAvatar(dataUrl) {
    const invalid = () => new TypeError("分享的角色頭像格式不正確或過大。");
    if (typeof dataUrl !== "string" || dataUrl.length > 30 + Math.ceil(SHARE_MAX_BYTES / 3) * 4) throw invalid();
    const parts = /^data:image\/(webp|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!parts) throw invalid();
    try {
      const bytes = atob(parts[2]);
      const matchesType = parts[1] === "webp"
        ? bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP"
        : bytes.charCodeAt(0) === 255 && bytes.charCodeAt(1) === 216 && bytes.charCodeAt(2) === 255;
      if (!matchesType || bytes.length > SHARE_MAX_BYTES) throw invalid();
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      if (Math.max(image.naturalWidth, image.naturalHeight) > OUTPUT_SIZE) throw invalid();
    } catch (_error) {
      throw invalid();
    }
  }

  function showSharedAvatar(dataUrl) {
    const elements = getElements();
    setSavedAvatar(elements, dataUrl);
    setAvatarVisible(elements, Boolean(dataUrl));
    elements.button.disabled = !dataUrl;
    elements.file.disabled = true;
    elements.visibilityToggle.disabled = !dataUrl;
    elements.visibilityToggle.title = "";
  }

  async function openAvatar(elements) {
    if (elements.image.hidden) {
      if (!globalScope.SHARE_MODE) elements.file.click();
      return;
    }
    const result = await globalScope.AppDialog.showContent({
      title: "角色頭像",
      variant: "tabletop-avatar-preview",
      trigger: elements.button,
      actions: [
        { label: "關閉", value: false },
        ...(globalScope.SHARE_MODE ? [] : [{ label: "更換圖片", value: "replace" }])
      ],
      renderContent(body) {
        const preview = document.createElement("img");
        preview.className = "tabletop-avatar-preview";
        preview.alt = "角色頭像";
        preview.src = elements.image.src;
        body.appendChild(preview);
      }
    });
    if (result === "replace") elements.file.click();
  }

  function closeCropper(elements) {
    elements.modal.hidden = true;
    elements.modal.inert = true;
    document.documentElement.classList.remove("tabletop-avatar-modal-open");
    pointers.clear();
    lastGesture = null;
    elements.file.value = "";
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = "";
    elements.button.focus();
  }

  function openFile(elements, file) {
    if (!file) return;
    if (!/^image\/(?:jpeg|png|webp)$/.test(file.type) || file.size > MAX_FILE_BYTES) {
      globalScope.AppDialog?.notify?.("請選擇 20MB 以下的 JPG、PNG 或 WebP 圖片。", { tone: "danger" });
      elements.file.value = "";
      return;
    }
    objectUrl = URL.createObjectURL(file);
    elements.cropImage.onload = () => {
      const cropSize = elements.crop.clientWidth;
      const minimumScale = Math.max(
        cropSize / elements.cropImage.naturalWidth,
        cropSize / elements.cropImage.naturalHeight
      );
      state = { x: 0, y: 0, scale: minimumScale, minimumScale };
      renderTransform(elements);
    };
    elements.cropImage.src = objectUrl;
    elements.modal.hidden = false;
    elements.modal.inert = false;
    document.documentElement.classList.add("tabletop-avatar-modal-open");
    elements.cancel.focus();
  }

  function gestureSnapshot() {
    const active = Array.from(pointers.values());
    if (!active.length) return null;
    const center = active.reduce((sum, point) => ({ x: sum.x + point.x / active.length, y: sum.y + point.y / active.length }), { x: 0, y: 0 });
    const distance = active.length > 1 ? Math.hypot(active[0].x - active[1].x, active[0].y - active[1].y) : 0;
    return { center, distance };
  }

  function init() {
    const elements = getElements();
    if (!elements.button || !elements.crop) return;
    elements.button.addEventListener("click", () => openAvatar(elements));
    // Share decoding is asynchronous, so check the hash before reading local images.
    const shareHash = globalScope.location?.hash || "";
    if (globalScope.SHARE_MODE || /^#(?:s2?|share)=/.test(shareHash)) {
      showSharedAvatar("");
      elements.visibilityToggle.addEventListener("click", () => {
        setAvatarVisible(elements, elements.visibilityToggle.getAttribute("aria-expanded") !== "true");
      });
      return;
    }
    const restoreAvatar = () => {
      const savedAvatar = globalScope.dndStorage?.getItem(STORAGE_KEY) || "";
      const savedVisibility = globalScope.dndStorage?.getItem(VISIBILITY_STORAGE_KEY);
      setSavedAvatar(elements, savedAvatar);
      setAvatarVisible(elements, savedVisibility === null ? Boolean(savedAvatar) : savedVisibility === "true");
    };
    document.addEventListener("workspace:character-ready", restoreAvatar, { once: true });
    if (!globalScope.WorkspaceCharacters) restoreAvatar();

    elements.visibilityToggle.addEventListener("click", () => {
      setAvatarVisible(elements, elements.visibilityToggle.getAttribute("aria-expanded") !== "true", true);
    });
    elements.file.addEventListener("change", () => openFile(elements, elements.file.files?.[0]));
    elements.cancel.addEventListener("click", () => closeCropper(elements));

    elements.crop.addEventListener("wheel", (event) => {
      event.preventDefault();
      const previous = state.scale;
      state.scale = Math.max(state.minimumScale, Math.min(state.minimumScale * 5, state.scale * Math.exp(-event.deltaY * 0.0015)));
      const rect = elements.crop.getBoundingClientRect();
      const cursorX = event.clientX - rect.left - rect.width / 2;
      const cursorY = event.clientY - rect.top - rect.height / 2;
      const ratio = state.scale / previous;
      state.x = cursorX - (cursorX - state.x) * ratio;
      state.y = cursorY - (cursorY - state.y) * ratio;
      renderTransform(elements);
    }, { passive: false });

    elements.crop.addEventListener("pointerdown", (event) => {
      elements.crop.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      lastGesture = gestureSnapshot();
    });
    elements.crop.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const next = gestureSnapshot();
      if (!lastGesture || !next) return;
      state.x += next.center.x - lastGesture.center.x;
      state.y += next.center.y - lastGesture.center.y;
      if (next.distance && lastGesture.distance) {
        state.scale = Math.max(state.minimumScale, Math.min(state.minimumScale * 5, state.scale * next.distance / lastGesture.distance));
      }
      lastGesture = next;
      renderTransform(elements);
    });
    const endPointer = (event) => {
      pointers.delete(event.pointerId);
      lastGesture = gestureSnapshot();
    };
    elements.crop.addEventListener("pointerup", endPointer);
    elements.crop.addEventListener("pointercancel", endPointer);

    elements.confirm.addEventListener("click", async () => {
      const canvas = document.createElement("canvas");
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ratio = OUTPUT_SIZE / elements.crop.clientWidth;
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      context.translate(OUTPUT_SIZE / 2 + state.x * ratio, OUTPUT_SIZE / 2 + state.y * ratio);
      context.scale(state.scale * ratio, state.scale * ratio);
      context.drawImage(elements.cropImage, -elements.cropImage.naturalWidth / 2, -elements.cropImage.naturalHeight / 2);
      // Safari 的 canvas 不能輸出 WebP，會改給大很多的 PNG；畫布已鋪白底，這時改存 JPEG。
      const webp = canvas.toDataURL("image/webp", 0.82);
      const dataUrl = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.85);
      const previousAvatar = globalScope.dndStorage?.getItem(STORAGE_KEY);
      const saved = globalScope.dndStorage?.setItem(STORAGE_KEY, dataUrl);
      if (!saved || (globalScope.WorkspaceCharacters?.ready() && !await globalScope.saveAllFields?.())) {
        if (saved) {
          if (previousAvatar === null) globalScope.dndStorage.removeItem(STORAGE_KEY);
          else globalScope.dndStorage.setItem(STORAGE_KEY, previousAvatar);
        }
        globalScope.AppDialog?.notify?.("圖片無法儲存，本機空間可能已滿。", { tone: "danger" });
        return;
      }
      setSavedAvatar(elements, dataUrl);
      globalScope.twAnalytics?.track?.("avatar_set");
      closeCropper(elements);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.modal.hidden) closeCropper(elements);
    });
  }

  globalScope.TabletopAvatar = Object.freeze({ prepareForShare: prepareAvatarForShare, validateShared: validateSharedAvatar, showShared: showSharedAvatar });
  if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", init);
})(typeof window !== "undefined" ? window : globalThis);
