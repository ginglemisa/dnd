(function attachTabletopMode(globalScope) {
  const PANEL_PREFERENCE_KEY = "dnd.tabletopPanel.v1";
  const TABLETOP_PANELS = Object.freeze(["overview", "skills", "actions", "spells", "resources"]);
  const ABILITY_KEYS = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);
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
    aidBonus: 0,
    deathWardActive: false,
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

  function appendCustomDiceText(target, value, label, cast = null) {
    const text = String(value || "");
    const append = (node, part) => appendDiceExpressions(node, part, label, cast);
    if (globalScope.RuleReferences) globalScope.RuleReferences.appendText(target, text, append);
    else append(target, text);
    globalScope.BestiaryViewer?.linkCreatureNames?.(target, cast, { tabletop: true });
  }

  function appendDiceExpressions(target, text, label, cast) {
    const plain = value => target.appendChild(document.createTextNode(cast?.reading
      ? globalScope.UserContent.describeUserText(value, globalScope.UserContent.castingContext) : value));
    let cursor = 0;
    for (const match of globalScope.DiceRoller?.findExpressions?.(text) || []) {
      // 例如 1d8+{法術命中} 未填時，不能只把前半段 1d8 變成按鈕。
      if (cast && (/^\s*[+＋−－-]\s*\{/u.test(text.slice(match.index + match.text.length))
        || /\}(?:[dD]\d+)?\s*[+＋−－-]\s*$/u.test(text.slice(0, match.index)))) continue;
      plain(text.slice(cursor, match.index));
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
    plain(text.slice(cursor));
  }

  function createCustomTabletopActionId() {
    const randomId = globalScope.crypto?.randomUUID?.();
    if (randomId) return `custom-action-${randomId}`;
    return `custom-action-${Date.now().toString(36)}-${stableKeyHash(Math.random())}`;
  }

  function normalizeCharacterName(value) {
    return typeof value === "string" ? value.trim() : "";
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

  // 遊俠 13 級頑強追獵：受到傷害不會中斷獵人印記的專注。
  const ignoresConcentrationDamage = () => combatState.concentrationSpellId === "hunters-mark" && hasCurrentClassFeature("ranger-relentless-hunter");

  function appendConcentrationSaveReminder(message, amount) {
    if (!combatState.concentrationSpellId) return message;
    if (ignoresConcentrationDamage()) {
      return `${message}頑強追獵：獵人印記的專注不會因受傷中斷。`;
    }
    const difficultyClass = calculateConcentrationSaveDc(amount);
    // 結果由玩家判斷，「停止專注」在下方的專注卡。
    return `${message}專注中受傷，請擲體質豁免：${difficultyClass} 以上可繼續專注，低於 ${difficultyClass} 請按「停止專注」。`;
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

  // 死亡豁免判定：roll 是 d20 原骰。options.bonus 是豁免加值（熟練與魔法物品），
  // options.minimum 是原骰下限（癒合護墜：原骰低於它時改成它）。原骰 20（抗拒死亡為 18～20）恢復 1 HP；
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

    if (numeric === 20 || (options?.defyDeath && numeric >= 18)) {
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
    aidBonus: DEFAULT_COMBAT_STATE.aidBonus,
    deathWardActive: DEFAULT_COMBAT_STATE.deathWardActive,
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
  let isUpdatingHp = false;
  let currentMode = "sheet";
  let currentPanel = "overview";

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
      companion: copyCompanion(data.companion),
      exhaustionLevel,
      concentrationSpellId: normalizeConcentrationSpellId(data.concentrationSpellId),
      concentrationCast: normalizeConcentrationCast(data.concentrationCast, normalizeConcentrationSpellId(data.concentrationSpellId)),
      mageArmorActive: data.mageArmorActive === true,
      barkskinActive: data.barkskinActive === true,
      longstriderActive: data.longstriderActive === true,
      shillelaghActive: data.shillelaghActive === true,
      aidBonus: toBoundedInteger(data.aidBonus, 0, AID_BONUS_LIMIT, 0),
      deathWardActive: data.deathWardActive === true,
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

  // 角色選擇與其當前狀態一起保留。沒有對應的本機規則時不重新推算。
  const copyCompanion = record => {
    if (!record) return null;
    const copy = JSON.parse(JSON.stringify(record));
    const owner = globalScope.TabletopRanger?.companionSubclass;
    if (owner && !copy.sourceSubclass) copy.sourceSubclass = owner;
    return copy;
  };
  function setCompanion(record, message, { undo, slot } = {}) {
    const previous = undo && undo === undoSnapshot ? undo : createLifeSnapshot();
    if (slot) {
      if (!spendActionSpellSlot(1, slot)) return false;
      previous.spentSlot = getSpentSpellSlots(slot.level).find(entry => entry.id === slot.id);
    }
    previous.companionChanged = true;
    undoSnapshot = previous;
    combatState.companion = copyCompanion(record);
    markStateChanged(message);
    return true;
  }

  function collectState() {
    return {
      ...(combatState.companion ? { companion: copyCompanion(combatState.companion) } : {}),
      mageArmorActive: combatState.mageArmorActive,
      barkskinActive: combatState.barkskinActive,
      longstriderActive: combatState.longstriderActive,
      shillelaghActive: combatState.shillelaghActive,
      // 沒有生效時省略，舊資料與一般存檔的格式不變。
      ...(combatState.aidBonus ? { aidBonus: combatState.aidBonus } : {}),
      ...(combatState.deathWardActive ? { deathWardActive: true } : {}),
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
      ...(combatState.concentrationCast ? { concentrationCast: combatState.concentrationCast } : {}),
      endedConcentrations:
        combatState.endedConcentrations.map(entry => ({ ...entry })),
      builtInResourceUsage: {
        ...combatState.builtInResourceUsage
      },
      customResources:
        combatState.customResources.map(resource => ({ ...resource })),
      // 魔力泉源生成的臨時法術位：沒有時省略，舊資料與一般存檔的格式不變。
      ...(Object.keys(combatState.createdSpellSlots).length ? { createdSpellSlots: Object.fromEntries(
        Object.entries(combatState.createdSpellSlots).map(([level, entry]) => [level, { ...entry }])) } : {}),
      // 沒有掉落的東西時省略，舊資料與一般存檔的格式不變。
      ...(combatState.droppedHands ? { droppedHands: normalizeDroppedHands(combatState.droppedHands) } : {})
    };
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
    const effects = getMagicEffects() || undefined;
    const options = {
      className: classEntries[0]?.classId || "", classEntries, race: value("race"),
      level: globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: "" }) ?? "",
      wisdomScore: readAbilityScore("wis", effects) || "", charismaScore: readAbilityScore("cha") || "",
      proficiencyBonus: globalScope.getProficiencyBonus?.(effects),
      raceChoice: getSelectedRaceChoice(),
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
      && typeof entry.templateId === "string" && (/^[a-z0-9][a-z0-9-]{0,63}$/u.test(entry.templateId)
        || globalScope.BestiaryCatalog?.isMMId?.(entry.templateId))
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
      growthDetail: growth && template ? { baseHp, hpBonus, baseArmor, armorBonus, className: feature.className } : null };
  }

  function getUserClassEntities() {
    if (!combatState.userClassEntities.length) return [];
    const counts = new Map();
    const catalog = globalScope.BestiaryCatalog;
    const features = new Map((globalScope.UserContent?.getClassEntityFeatures?.() || []).map(feature => [feature.featureId, feature]));
    return combatState.userClassEntities.map(record => {
      const index = (counts.get(record.kind) || 0) + 1;
      counts.set(record.kind, index);
      const definition = catalog?.getRowForTabletop(record.templateId);
      const template = catalog?.getTabletopViewForPlay(record.templateId);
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
    const name = catalog?.getRowForTabletop(feature.creatureId)?.name;
    const template = catalog?.getTabletopViewForPlay(feature.creatureId);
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

  function prepareClassEntityCommand(context, uids, actionId, hitModes) {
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
      expressions.push({ expression: `1d20${total < 0 ? total : `+${total}`}`, label: "命中", check: "attack" });
    }
    for (const damage of action.damage || []) {
      if (damage.expression && !damage.inText) expressions.push({ expression: damage.expression, label: damage.type });
    }
    const dice = globalScope.DiceRoller;
    const rollable = dice?.isEnabled?.() && expressions.length && expressions.every(entry => dice.canRollExpression(entry.expression));
    // 擲骰紀錄會存到裝置，私人模板以第幾隻夥伴或第幾座砲台區分。
    const privateTemplate = globalScope.BestiaryCatalog?.isMMId?.(context.feature.creatureId);
    const rolls = rollable ? targets.flatMap(target => expressions.map(entry => {
      const mode = entry.check === "attack" && hitModes[target.uid];
      const label = privateTemplate ? `第 ${target.index} ${kind === "companion" ? "隻夥伴" : "座砲台"}` : target.label;
      return { ...entry, targetUid: target.uid, label: `${label}・${entry.label}`,
        ...(mode === "high" && { advantage: true }), ...(mode === "low" && { disadvantage: true }) };
    })) : [];
    return { ok: true, fingerprint: JSON.stringify([context, uids, actionId, Boolean(rollable)]), targets, action, rolls, attackBreakdown,
      consumesPersonalUses: targets.some(entry => entry.commandLimit !== null),
      expressions: rollable ? expressions.map(entry => entry.expression) : [], resource: context.resource };
  }

  function getClassEntityCommand(context, uids, actionId, choices) {
    // 擲法依出手者記在本次確認中，與共同資源一起確認，不寫入角色。
    const hitModes = { ...choices };
    const preview = prepareClassEntityCommand(context, uids, actionId, hitModes);
    if (!preview.ok) return preview;
    const token = Object.freeze({});
    classEntityCommandConfirmations.set(token, { fingerprint: preview.fingerprint, kind: context.feature.kind, hitModes });
    return { ...preview, token };
  }

  async function commitClassEntityCommand(featureId, uids, actionId, token) {
    const confirmation = classEntityCommandConfirmations.get(token);
    const stale = classEntityStale(confirmation?.kind);
    if (!confirmation) return stale;
    classEntityCommandConfirmations.delete(token);
    const result = await applyClassEntityOperation("指揮", () => {
      const command = prepareClassEntityCommand(getClassEntityContext(featureId, "command"), uids, actionId, confirmation.hitModes);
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
    const rescue = readCurrentHp() === 0 && !combatState.heroicSacrifice && !combatState.deathSaveStable && combatState.deathSaveFailures < 3
      && globalScope.TabletopWarlock?.patron?.createRescue();
    if (!contexts.length && !rescue) { existing?.remove(); return; }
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
    if (rescue) row.prepend(rescue);
    if (!existing) elements.deathSaves.append(row);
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

  // 荒野形態清單（character-rules.js 的 getDruidBeastForms()，由怪物資料庫的同步索引算出）裡的形態才會在跑團顯示、可以變形。
  const druidBeastForms = () => globalScope.getDruidBeastForms?.() || [];
  const findDruidBeastForm = key => druidBeastForms().find(form => form.key === key);
  function isVisibleDruidForm(key) {
    return Boolean(findDruidBeastForm(key));
  }

  // 已知形態與目前形態：存檔只記生物 ID，不看有沒有資料，查不到的（不在怪物資料庫、找不到的自訂生物）也照原值保留；
  // 換子職或補回資料會改變可見數量。存讀時保留所有引用，只有確認已知形態與變形時才檢查目前上限。
  function normalizeDruidState(value = {}) {
    const data = value && typeof value === "object" ? value : {};
    const exists = key => typeof key === "string" && key.length > 0 && (key.length < 100 || globalScope.BestiaryCatalog?.isMMId(key));
    const knownForms = [...new Set(Array.isArray(data.knownForms) ? data.knownForms : [])].filter(exists);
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
      beastUsed: Array.isArray(data.beastUsed) ? [...new Set(data.beastUsed.filter(isDruidUsageKey))].slice(0, 100) : []
    };
  }

  function isDruidUsageKey(key) {
    return typeof key === "string" && (key.length < 100 || globalScope.Transformation?.isMMUsageKey(key));
  }

  // 德魯伊那一筆的大地結社地貌（兼職 C7）：起始職業讀 #druid-land，兼職的德魯伊讀那一筆的職業選項
  // （character-rules.js 的 getCharacterClassOptionValue）；角色沒有德魯伊或沒有那個函式時照舊讀 #druid-land。
  function getDruidLandValue() {
    const value = globalScope.getCharacterClassOptionValue?.("druid", "druid-land");
    if (value !== undefined) return String(value || "");
    return document.getElementById("druid-land")?.value || "";
  }

  const WILD_COMPANION_ENTRY = Object.freeze({
    sourceKey: "class-druid-wild-companion-find-familiar", spellId: "find-familiar", spellSource: "class", spellClass: "druid"
  });

  function getDruidContext() {
    const field = id => typeof document === "undefined" ? "" : document.getElementById(id)?.value || "";
    // 德魯伊的職業等級（不是德魯伊或等級未填時 0）。
    const druidEntry = typeof document === "undefined" ? null : getClassEntry("druid", { blank: 0 });
    const level = druidEntry?.level ?? 0;
    const rules = globalScope.getDruidWildShapeRules?.(level, druidEntry?.subclassId) || { known: 0, maximum: 0, hours: 0 };
    const druid = normalizeDruidState(combatState.druid);
    const slots = getCanonicalSpellSlotGroups();
    // 兼職（C7，決定 38）：「契約魔法」卡（契約法術位）也能付荒野夥伴、野性復甦；恢復一環法術位只恢復一般法術位。
    const pactSlots = typeof document === "undefined" ? null : getCanonicalPactSlotGroup();
    const hasSlot = group => group?.controls.some(control => !control.checked && !control.disabled);
    const hasSpellSlot = slots.some(hasSlot) || Boolean(hasSlot(pactSlots));
    const incapacitated = isCharacterIncapacitated();
    const remaining = Math.max(0, rules.maximum - getBuiltInResourceSpent("druid-wild-shape"));
    return { level, rules, druid, slots, pactSlots, hasSpellSlot, incapacitated, remaining, companionEntry: WILD_COMPANION_ENTRY,
      token: JSON.stringify([level, druid, slots, pactSlots, combatState.builtInResourceUsage, combatState.temporaryHp,
        // 德魯伊的子職與地貌：兼職德魯伊看那一筆（C7），起始職業照舊是 #subclass、#druid-land。
        incapacitated, druidEntry?.subclassId ?? field("subclass"), typeof document === "undefined" ? "" : getDruidLandValue(), ["str", "dex", "con", "wis", "armor", "mainHand", "offHand"].map(field)]) };
  }

  // 角色自己的屬性值：有效值（屬性欄原值加上生效中的魔法物品，character-rules.js 的 getEffectiveAbilityValue）。
  function readAbilityScore(ability, effects) {
    return globalScope.getEffectiveAbilityValue?.(ability, effects) ?? document.getElementById(ability)?.value ?? "";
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

  // 允許特定法表時仍要核對本次施法來源。手動清單沒有子職來源，以目前取得的法術 ID 判斷。
  function getShapeCastingBlocker(entry) {
    const profile = getActiveTransformationProfile();
    if (profile && getShapeForm()) {
      if (profile.casting) return null;
    } else {
      if (!getDruidForm()) return null;
      const { rules } = getDruidContext();
      if (hasShapeCastingEffect()) return null;
      if (rules.beastSpells) {
        if (!needsPricedMaterial(entry) || (entry.spellSource === "subclass" && rules.shapeSpells?.ids.includes(entry.spellId))) return null;
        const reason = "荒野形態中不能施放：這個法術的材料有標價或會消耗。解除形態後就能施放。";
        return { blocked: true, id: "druid-wild-shape", reason, note: reason };
      }
      if (rules.shapeSpells) {
        const source = entry?.spellSource;
        // 手動法表會依清單順序自動填入職業，不能用它推斷實際施法來源。
        const manual = source === "manual" && globalScope.SpellManagement?.isManual();
        const allowed = !entry?.itemSpell && !entry?.storedSpell && (manual || !entry?.spellClass || entry.spellClass === "druid")
          && (!source || source === "manual" || source === "subclass");
        if (allowed && rules.shapeSpells.ids.includes(entry?.spellId)) return null;
        const reason = "荒野形態期間只能施放「" + rules.shapeSpells.label + "」給予的法術。";
        return { blocked: true, id: "druid-wild-shape", reason, note: reason };
      }
    }
    const name = profile?.name || "荒野形態";
    return { blocked: true, id: profile?.featureId || "druid-wild-shape",
      reason: name + "期間不能施法。", note: name + "中不能施法；正在維持的專注照常維持。" };
  }

  // 從物品施放與荒野夥伴都不需要材料，不受獸形施法的材料限制。
  function needsPricedMaterial(entry) {
    return Boolean(entry?.spellId && !entry.itemSpell && !entry.storedSpell && entry.sourceKey !== WILD_COMPANION_ENTRY.sourceKey
      && globalScope.SpellCatalog?.hasPricedMaterial?.(entry.spellId));
  }

  function isWildShapeCastingBlocked(entry) {
    return Boolean(getShapeCastingBlocker(entry));
  }

  // 房規能力開放變形期間施法，沒有獸形施法的材料限制。
  const hasShapeCastingEffect = () => getEffectSources(["druid-wild-shape"]).some(entry => entry.effects?.wildShapeCasting);

  function canCastInDruidForm(rules) {
    return Boolean(rules.beastSpells || hasShapeCastingEffect());
  }

  function getDruidTemporaryHpGain(level) {
    const multipliers = getEffectSources(["druid-wild-shape"]).map(entry => entry.effects?.wildShapeTempHp?.multiplier).filter(Number.isInteger);
    return level * Math.max(1, ...multipliers);
  }

  function getDruidForm() {
    if (!combatState.druid?.formKey) return null;
    const context = getDruidContext();
    if (context.druid.itemCrForm && context.level >= 2 && !context.incapacitated) {
      const row = globalScope.BestiaryCatalog?.getRowForTabletop(context.druid.formKey);
      if (globalScope.isDruidWildShapeCandidate?.(row, Infinity)) return globalScope.BestiaryCatalog.getTabletopViewForPlay(row.id);
    }
    const form = findDruidBeastForm(context.druid.formKey);
    const cap = globalScope.getDruidWildShapeMaxCr?.(context.level, undefined, { includeItems: false })?.maxCr;
    if (context.incapacitated || !globalScope.isDruidBeastAllowed?.(form, context.level, cap)) return null;
    return globalScope.BestiaryCatalog?.getTabletopViewForPlay(form.key) || null;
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
    const row = catalog?.getRowForTabletop(active.formId);
    return globalScope.Transformation.candidate(row, profile) ? catalog.getTabletopViewForPlay(active.formId) : null;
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
    if (forms.some(id => !context.known.includes(id) && !rules.candidate(globalScope.BestiaryCatalog?.getRowForTabletop(id), context.profile, available))) {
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
    const row = globalScope.BestiaryCatalog?.getRowForTabletop(formId);
    const cap = rules.maxCr(context.profile, rules.wearOf(equipment));
    if (!context.known.includes(formId) || !rules.candidate(row, context.profile, cap)) {
      return transformationFailure("這個已知形態超過目前 CR 上限，或不符合能力條件。");
    }
    if (!globalScope.BestiaryCatalog.getTabletopViewForPlay(formId)) return transformationFailure("形態資料尚未載入。");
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
    if (active && catalog?.getRowForTabletop(active.formId) && !catalog.getForTabletop(active.formId)) {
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
      const values = movement[mode].map(source => source.value === "doubleSpeed" && Number.isFinite(walk) ? 2 * walk : source.value === "speed" ? walk : source.value).filter(Number.isFinite);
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
    const wildShape = getDruidForm();
    const fastMovement = wildShape
      ? globalScope.getBarbarianFastMovementBonus(getClassEntry("barbarian", { blank: 0 })?.level, worn.heavyArmor)
      : 0;
    const roving = wildShape
      ? globalScope.getRangerRovingBonus(getClassEntry("ranger", { blank: 0 })?.level, worn.heavyArmor)
      : 0;
    const monkMovement = wildShape
      ? globalScope.getMonkUnarmoredMovementBonus(getClassEntry("monk", { blank: 0 })?.level, worn.armor, worn.shield)
      : 0;
    const bonus = effectBonus + fastMovement + roving + monkMovement + (effects?.speed || 0) + extra;
    const speeds = new Map(Object.entries(beast.speeds).map(([label, feet]) => [label, feet + bonus]));
    // 野獸的速度名稱（bestiary.js 的 getTabletopView()）：步行、游泳、攀爬、飛行、挖掘。
    const label = mode => ({ walk: "步行", swim: "游泳", climb: "攀爬", fly: "飛行" })[mode];
    const movement = effects?.movement;
    // 荒野形態保留職業特性給予的移動方式（越野），其他變形仍只套用目前狀態。
    const stateMovement = globalScope.getActiveEffectMovement?.(sources.filter(entry => entry.state ||
      (wildShape && entry.source.builtin && entry.source.kind === "class")));
    const minimum = Math.max(movement?.minimum || 0, ...(stateMovement?.minimum.map(item => item.value) || []));
    if (minimum && speeds.has(label("walk"))) speeds.set(label("walk"), Math.max(speeds.get(label("walk")), minimum));
    const walk = speeds.get(label("walk"));
    ["swim", "climb", "fly"].forEach((mode) => {
      const values = [...(movement?.[mode] || []), ...(stateMovement?.[mode] || [])]
        .map(source => source.value === "doubleSpeed" && Number.isFinite(walk) ? 2 * walk : source.value === "speed" ? walk : source.value).filter(Number.isFinite);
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
    return findDruidBeastForm(key)?.label || globalScope.BestiaryCatalog?.getRowForTabletop(key)?.name || key;
  }

  // 自創生物被刪除或缺少內容包時保留引用，不算已知數量，數值照原形算。
  // 資料齊全但超過 CR 上限的內建生物仍如以往隱藏。
  const isUserCreatureKey = key => /^user-creature-/u.test(String(key || ""));
  const isMissingMMForm = key => globalScope.BestiaryCatalog?.isMMId(key) && !globalScope.BestiaryCatalog.getRowForTabletop(key);
  function getDruidMissingForms() {
    const druid = normalizeDruidState(combatState.druid);
    const items = druid.knownForms.filter(key => isMissingMMForm(key) || (isUserCreatureKey(key) && !isVisibleDruidForm(key)))
      .map(key => ({ key, label: isUserCreatureKey(key)
        ? globalScope.BestiaryCatalog?.has?.(key) ? `${getDruidFormName(key)}（不符合荒野形態的條件）` : "找不到的自創生物"
        : "缺少資料的野獸" }));
    // 同名的（兩隻都找不到）接上作品 ID 的尾碼，清單與「移除」的報讀分得出來。
    return items.map(item => items.filter(other => other.label === item.label).length > 1
      ? { ...item, label: `${item.label}（${item.key.replace(/^user-creature-/u, "")}）` } : item);
  }
  function getDruidMissingFormKey() {
    const key = combatState.druid?.formKey || "";
    return key && (isUserCreatureKey(key) || isMissingMMForm(key)) && !getDruidForm() && !getDruidContext().incapacitated ? key : "";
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
    const active = sources.filter(entry => entry.state && keys.some(key => entry.effects?.[key]));
    if (!active.length) return [];
    const ids = new Set(active.map(entry => entry.state));
    return [...getStateDefinitions().filter(state => ids.has(state.id)).map(state => state.activeLabel),
      ...active.filter(entry => entry.source.kind === "spell").map(entry => entry.source.label)];
  }

  function getShapeAbilityScore(beast, effects, key) {
    if (PHYSICAL_ABILITIES.includes(key)) return getAbilityEffect(key)?.score ?? beast.abilities[key];
    return Number(readAbilityScore(key, effects)) || 0;
  }

  // 獸形 AC 和原身共用基礎算法、下限及加值順序。房規變身不套用德魯伊保留的職業特性。
  function getShapeArmorClassBreakdown(beast, sources, compareMageArmor) {
    const fixed = globalScope.getActiveEffectAcFinal?.(sources);
    if (fixed) return { total: fixed.value };
    const wildShape = !getActiveTransformation();
    if (wildShape && combatState.druid.acOverride !== null) return { total: combatState.druid.acOverride };
    const effects = getMagicEffects();
    const score = key => getShapeAbilityScore(beast, effects, key);
    const worn = getDruidWornState();
    const armor = worn.armor ? globalScope.getArmorByName(document.getElementById("armor").value) : null;
    const shield = worn.shield && globalScope.isShieldProficient?.() !== false;
    const magic = effects?.ac;
    const options = globalScope.getEffectArmorClassOptions?.(effects, score, sources, { wildShape: true }) || {};
    const useClassAc = wildShape && !armor && globalScope.isAutomaticKeyStatsEnabled?.();
    const classEntries = useClassAc
      ? getClassEntries().filter(entry => entry.classId === "barbarian" || (entry.classId === "monk" && !worn.shield)) : [];
    // 荒野形態保留內建的職業算法。既有房規的常駐無甲 AC 仍只用於原身。
    const effectUnarmoredAc = (options.effectUnarmoredAc || []).filter(item =>
      item.state || (useClassAc && item.builtinClass && globalScope.isEffectConditionMet(item.condition, worn)));
    const minimums = [...(options.effectAcMinimums || [])];
    if (!armor) {
      const addMinimum = (label, base, ability) => {
        const modifier = globalScope.calculateAbilityModifier(score(ability));
        minimums.push({ label, base, ability, modifier, total: base + modifier });
      };
      for (const entry of sources) {
        const rule = entry.effects?.wildShapeAc;
        if (rule) addMinimum(entry.source?.label || "獸形 AC", rule.base, rule.ability);
      }
      if (compareMageArmor || ((classEntries.length || effectUnarmoredAc.some(item => item.builtinClass)) && combatState.mageArmorActive)) {
        addMinimum(mageArmorRule.name, mageArmorRule.unarmoredBaseAc, "dex");
      }
    }
    return globalScope.getArmorClassBreakdown({
      ...options, armor, classEntries, hasShield: shield, hasAnyShield: worn.shield,
      dexterityScore: score("dex"), constitutionScore: score("con"), wisdomScore: score("wis"),
      beastBaseAc: { name: getDruidFormName(beast.key), value: Number(beast.ac) },
      unarmoredBaseAc: effects?.unarmoredAc,
      magicBonus: (armor ? magic?.armor || 0 : 0) + (shield ? magic?.shield || 0 : 0) + (magic?.other || 0),
      effectAcMinimums: minimums, effectUnarmoredAc
    });
  }

  function getDruidEffectiveValue(id, fallback, effectSources, compareMageArmor = false) {
    const read = key => document.getElementById(key)?.value || "0";
    const original = fallback ?? read(id);
    if (id === "ac-display") {
      const fixed = globalScope.getActiveEffectAcFinal?.(effectSources || getEffectSources());
      if (fixed) return String(fixed.value);
    }
    const beast = getShapeForm();
    if (beast && id === "ac-display") {
      return String(getShapeArmorClassBreakdown(beast, effectSources || getEffectSources(), compareMageArmor).total);
    }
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
    const score = key => getShapeAbilityScore(beast, formEffects, key);
    const mod = key => globalScope.calculateAbilityModifier(score(key));
    const signed = value => globalScope.formatSignedValue(value);
    // 自動計算欄位已含種族與物品加值。獸形只重算仍生效的常駐來源，暫時狀態在下方另加。
    const suppressedBonus = () => {
      if (!globalScope.isAutomaticKeyStatsEnabled?.() || typeof globalScope.getDerivedCheckTotal !== "function") return 0;
      const withItems = globalScope.getDerivedCheckTotal(id);
      const permanent = getActiveTransformation() ? undefined : (effectSources || getEffectSources()).filter(entry => !entry.state);
      const inForm = globalScope.getDerivedCheckTotal(id, formEffects, permanent);
      return Number.isFinite(withItems) && Number.isFinite(inForm) ? withItems - inForm : 0;
    };
    const check = (ability, beastTotal, rankBonus = 0) =>
      signed(globalScope.calculateWildShapeCheck(Number(original) - suppressedBonus() + rankBonus, own(ability), score(ability), beastTotal)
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
      if (!globalScope.BestiaryCatalog.getTabletopViewForPlay(form.key)) return fail("形態資料尚未載入。");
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
      const blocker = getCastingBlocker(context.companionEntry);
      if (blocker.blocked) return fail(blocker.reason);
      if (selection.method === "wild" && remaining > 0) takeWild();
      else if (selection.method === "slot" && availableSlot) updates.push([availableSlot.id, true]);
      else return fail("所選資源已耗盡。");
      next.companion = true;
    } else if (operation === "end-companion") {
      next.companion = false;
    } else if (operation === "aid") {
      if (!hasCurrentClassFeature("druid-lands-aid") || remaining < 1) return fail("大地之援需要大地結社德魯伊 3 級及 1 次荒野形態。");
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
      const choice = getRestContext().specs.find(spec => spec.key === recoveryKey)?.restChoice;
      if (!choice) return fail("目前角色沒有自然恢復能力。");
      const selected = [...new Set(Array.isArray(selection.slotIds) ? selection.slotIds : [])];
      if (!selected.length) return fail("請選擇要恢復的法術位。");
      if (selected.length) {
        const spentSlots = slots.flatMap(group => group.controls.filter(control => control.checked && !control.disabled).map(control => ({ ...control, level: group.level })));
        const chosen = selected.map(id => spentSlots.find(control => control.id === id));
        if (usage[recoveryKey] || chosen.some(slot => !slot || slot.level > choice.maximumSlotLevel)
          || chosen.reduce((sum, slot) => sum + slot.level, 0) > choice.budget) return fail("法術位選擇超過自然恢復額度，或此能力已使用。");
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
        if (next.beastUsed.length >= 100 || !isDruidUsageKey(key)) return fail("無法記錄這項形態用量。");
        next.beastUsed.push(key);
      } else next.beastUsed = next.beastUsed.filter(item => item !== key);
    } else if (operation === "forget") {
      // 移除目前形態時一併解除，不退次數。缺包時移除引用不重置其他形態的用量。
      const key = String(selection.key || "");
      if (!next.knownForms.includes(key) && next.formKey !== key) return fail("已知形態裡沒有這一種。");
      next.knownForms = next.knownForms.filter(item => item !== key);
      if (next.formKey === key) {
        next.formKey = "";
        delete next.itemCrForm;
        if (!globalScope.BestiaryCatalog.isMMId(key)) next.beastUsed = next.beastUsed.filter(usage => usage.startsWith("mm_"));
      }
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
    if (!combatState.activeConditions.includes("prone")) return "已解除昏迷與倒地。";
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

    if (value === null || value < 0) return null;
    // 援助術提高的部分只在跑團計入，角色卡的最大 HP 不變。
    return value > 0 ? value + combatState.aidBonus : value;
  }

  // 援助術同時提高目前與最大 HP。同名法術不相加，只補上比原本多的部分。
  function applyAid(bonus) {
    const before = getLifeStatus();
    const previous = combatState.aidBonus;
    if (bonus > previous) {
      const snapshot = createLifeSnapshot();
      snapshot.aidBonus = previous;
      undoSnapshot = snapshot;
      combatState.aidBonus = bonus;
      restoreHitPoints(bonus - previous, { sourceLabel: "援助術", undo: snapshot });
      announce(`援助術生效：目前 HP 和最大 HP 各 +${bonus - previous}。`);
    }
    return { before, after: getLifeStatus(), previous };
  }

  // 結束時最大 HP 回到原值，目前 HP 超過才跟著降。
  function endAid() {
    const { aidBonus } = combatState;
    if (!aidBonus) return "";
    const snapshot = createLifeSnapshot();
    snapshot.aidBonus = aidBonus;
    const before = getLifeStatus();
    combatState.aidBonus = 0;
    const maximumHp = readMaximumHp();
    if (maximumHp !== null && before.currentHp > maximumHp) setCurrentHp(maximumHp);
    undoSnapshot = snapshot;
    const after = getLifeStatus();
    const message = `已解除援助術。HP ${before.currentHp ?? "—"}／${before.maximumHp ?? "—"} → ${after.currentHp ?? "—"}／${after.maximumHp ?? "—"}。`;
    markStateChanged(message);
    return message;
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
    { sourceLabel = "治療", undo } = {}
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

    undoSnapshot = undo && undo === undoSnapshot ? undo : createLifeSnapshot();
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
    if (changed && globalScope.TabletopRanger?.dismissCompanionOnDeath?.()) combatState.companion = null;
    combatState.deathSaveStable = false;
    if (changed && combatState.activeStates.length) {
      const state = getStateDefinitions().find(item => item.revivalTable && isStateActive(item.id));
      if (state) {
        const current = captureStateCheck(state.id);
        // 等傷害、死亡豁免或力竭的結算寫回 HP，再提供復活。單純讀檔不會觸發。
        setTimeout(() => {
          if (current() && combatState.heroicSacrifice) globalScope.TabletopSurge?.revival(state);
        }, 0);
      }
    }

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
      companion: copyCompanion(combatState.companion),
      stateConcentration: getConcentrationState()?.id,
      polymorphConcentration: combatState.concentrationSpellId === "polymorph"
        && globalScope.TabletopPolymorph?.needsConcentration(getActiveStateRecord(POLYMORPH_STATE_ID)),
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
      ],
      concentrationSaves: [...getConcentrationSaves()]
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
    message = "", { saved = false, attention = false } = {}
  ) {
    render();
    if (!saved) scheduleCharacterSave();

    if (message) {
      announce(message, attention);
    }

    emitStateChange();
  }

  // 一般訊息用中性底。受傷、豁免失敗等要玩家注意的才用強調色。
  function announce(message, attention = false) {
    if (!elements.liveStatus) {
      return;
    }

    elements.liveStatus.textContent = "";
    elements.liveStatus.classList.toggle("tabletop-live-status--attention", attention);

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

  // 黑暗視覺取種族、給予與魔法物品的最大值（規劃 20.2、21.2 的 5.4）；魔鬼視界不是黑暗視覺，另外列。來源寫在後面：
  // 只有一個來源時寫名稱，多個時寫「取最大：矮人（種族）120 呎、夜行者（專長）60 呎」。
  function getDarkvisionEntry(effects) {
    const beast = getShapeForm();
    // 荒野形態：只列野獸的特殊感官（黑暗視覺等）；沒有時這行不出現（被動察覺看總覽）。
    if (beast) return beast.senseList?.length ? { label: "形態感官", detail: beast.senseList.map(sense => `${sense.label} ${sense.feet} 呎`).join("、") } : null;
    const sources = [];
    // 種族黑暗視覺（種族內容檔；所選血統有 darkvision 時以血統為準，例如卓爾 120 呎）。
    const race = getSelectedRace();
    const racialRange = globalScope.getRaceChoiceOption?.(race, getSelectedRaceChoice())?.darkvision
      ?? globalScope.getRaceRules?.(race)?.darkvision ?? 0;
    if (racialRange) sources.push({ value: racialRange, label: formatSourceLabel("race", globalScope.getRaceRules?.(race)?.name || race) });
    sources.push(...(globalScope.getActiveEffectNumbers?.("darkvision", effects) || []));
    (getMagicEffects()?.hints || []).filter(hint => hint.darkvision > 0 && !sources.some(item => item.label === formatSourceLabel("item", hint.label)))
      .forEach(hint => sources.push({ value: hint.darkvision, label: formatSourceLabel("item", hint.label) }));
    const bonuses = globalScope.getActiveEffectNumbers?.("darkvisionBonus", effects) || [];
    if (!sources.length && !bonuses.length) return null;
    const range = Math.max(0, ...sources.map(item => item.value)) + bonuses.reduce((sum, entry) => sum + entry.value, 0);
    const ordered = [...sources].sort((a, b) => b.value - a.value);

    return {
      label: "黑暗視覺",
      value: `${range} 呎`,
      source: [ordered.length > 1 ? `取最大：${ordered.map(item => `${item.label}${item.value} 呎`).join("、")}` : ordered[0]?.label,
        ...bonuses.map(item => item.label + " ＋" + item.value + " 呎")].filter(Boolean).join("；")
    };
  }

  // 盲視與真實視覺的各個來源保留在展開列，範圍取最大值。
  function getSightSources(sense, effects) {
    const sources = (globalScope.getActiveEffectNumbers?.(sense, effects) || [])
      .map(({ label, value }) => ({ label, feet: value }));
    if (sense === "truesight" && (getClassEntry("warlock", { blank: 0 })?.level ?? 0) >= 15 && globalScope.hasWarlockInvocation?.("warlock-witch-sight")) {
      sources.push({ label: "洞幽燭微（魔能祈喚）", feet: 30 });
    }
    for (const [id, rule] of Object.entries(globalScope.getAllFeatRules?.() || {})) {
      if (rule[sense] && hasSelectedFeat(id)) sources.push({ label: formatSourceLabel("feat", globalScope.getFeatName?.(id) || id), feet: rule[sense] });
    }
    return sources;
  }

  function getSensesEntries() {
    const effects = getEffectSources();
    const darkvision = getDarkvisionEntry(effects);
    const entries = [];
    const parts = [];
    const sources = [];
    if (darkvision?.label === "形態感官") entries.push(darkvision);
    else if (darkvision) {
      parts.push(`黑暗視覺 ${darkvision.value}`);
      sources.push({ name: "黑暗視覺", text: darkvision.source });
    }
    // 魔鬼視界不隨其他能力延長黑暗視覺而增加，變形後仍有效。
    const darknessSight = globalScope.getActiveEffectNumbers?.("darknessSight", effects) || [];
    if (darknessSight.length) {
      const [best] = darknessSight;
      parts.push(`魔鬼視界 ${best.value} 呎（可在魔法黑暗、非魔法黑暗與微光中正常視物）`);
      sources.push({ name: "魔鬼視界", text: best.label });
    }
    for (const [sense, name] of [["blindsight", "盲視"], ["truesight", "真實視覺"]]) {
      const sight = getSightSources(sense, effects);
      if (!sight.length) continue;
      parts.push(`${name} ${Math.max(...sight.map(item => item.feet))} 呎`);
      sources.push({ name, text: sight.map(item => `${item.label} ${item.feet} 呎`).join("、") });
    }
    if (parts.length) entries.push({ label: "感官", detail: `${parts.join("、")}。`, sources });
    return entries.map(entry => ({ ...entry, group: "ability" }));
  }

  // 種族的傷害抗性（種族內容檔：特質的 resistances 與所選血統的 resistance，例如龍族血統、邪魔遺贈）：[{ type, label: 「矮人（種族）」 }]。
  function getRaceResistanceSources() {
    if (getDruidForm()) return [];
    const race = getSelectedRace();
    const option = globalScope.getRaceChoiceOption?.(race, getSelectedRaceChoice());
    const label = formatSourceLabel("race", globalScope.getRaceRules?.(race)?.name || race);
    return [...(globalScope.getRaceRules?.(race)?.resistances || []), ...(option?.resistance ? [option.resistance] : [])].map(type => ({ type, label }));
  }

  function getDamageStates() {
    if (!combatState.activeStates.length) return [];
    return getStateDefinitions().filter(state => state.damageAdjustment && isStateActive(state.id));
  }

  function getDamageDefenseSources(kind, states = null) {
    const byType = new Map();
    const add = (type, label) => {
      if (!type) return;
      const labels = byType.get(type) || [];
      if (label && !labels.includes(label)) labels.push(label);
      byType.set(type, labels);
    };
    if (kind === "resistances") {
      getRaceResistanceSources().forEach(item => add(item.type, item.label));
      for (const state of states || getDamageStates()) {
        const types = state.damageAdjustment.resistance;
        if (types === "all") add("all", state.label);
        else types?.forEach(type => add(type, state.label));
      }
      const incapacitated = isCharacterIncapacitated();
      // 兼職時每個職業各自看自己的等級與子職。
      getClassEntries().forEach(({ classId, level, subclassId }) => {
        (globalScope.getClassResistanceSources?.(classId, level, subclassId, { incapacitated }) || []).forEach(item => add(item.type, item.label));
        const affinity = getSorcererElementalAffinityType(classId, level);
        if (affinity) add(affinity, formatSourceLabel("subclass", globalScope.getClassFeatureRules?.("sorcerer")?.find(feature => feature.id === "sorcerer-elemental-affinity")?.name || "元素親和"));
      });
    }
    (globalScope.getActiveEffectValues?.(kind, getEffectSources(), { showState: true }) || []).forEach(item => item.sources.forEach(label => add(item.value, label)));
    (getMagicEffects()?.hints || []).forEach(hint => (hint[kind] || []).forEach(type => add(type, formatSourceLabel("item", hint.label))));
    return byType;
  }

  /**
   * 「抗性」「免疫」：所有傷害類型合成一行（「抗性：毒素、冷凍、火焰，傷害減半。」），每一種的來源放在 sources，
   * 點那一行展開（規劃 20.2、21.12）；沒有時回傳 null。
   * 抗性來自種族、職業與子職能力（getClassResistanceSources）、元素親和、效果來源（getActiveEffectValues）與生效中魔法物品的提示；
   * 免疫來自效果來源與魔法物品提示。物品原本的提示照留。
   */
  function getDamageDefenseEntries(kind) {
    const byType = getDamageDefenseSources(kind);
    const types = [...byType].map(([type, labels]) => ({ name: type === "all" ? "所有傷害" : globalScope.getDamageTypeLabel?.(type), text: labels.join("、") })).filter(item => item.name);
    if (!types.length) return null;
    let damageHint = kind === "resistances" ? "，傷害減半。" : "，傷害無效。";
    if (kind === "resistances" && combatState.temporaryHp > 0 && isStateActive("barbarian-rage")) {
      damageHint = "。若抗性適用，請輸入減半後的傷害。" + (globalScope.TabletopWizard?.getWard?.()?.hp
        ? "系統會先扣結界，再扣臨時 HP。" : "系統會先扣臨時 HP。");
    }
    return {
      label: kind === "resistances" ? "抗性" : "免疫",
      detail: (byType.has("all") ? "所有傷害" : types.map(item => item.name).join("、")) + damageHint,
      sources: types.filter(item => item.text),
      group: "defense"
    };
  }

  function hasResistance(type) {
    const byType = getDamageDefenseSources("resistances");
    return byType.has("all") || byType.has(type);
  }

  function getConditionImmunityItems(sources) {
    const values = globalScope.getActiveEffectValues?.("conditionImmunities", sources, { showState: true }) || [];
    return values.map(item => ({ name: getConditionData().find(condition => condition.key === item.value)?.zh || item.value, text: item.sources.join("、") }));
  }

  // 靈氣也惠及盟友，和範圍、豁免加值列在一起。其他來源仍列在個人免疫。
  function getConditionImmunityEntry(sources) {
    const items = getConditionImmunityItems(sources.filter(entry => !isPaladinAuraSource(entry)));
    if (!items.length) return null;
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
    if (className !== "sorcerer" || !hasSubclassFeature(className, "sorcerer-elemental-affinity", level, "sorcerer", 6)) return "";
    const id = "sorcerer-elemental-affinity-damage-type";
    const value = globalScope.getCharacterClassControlValue?.(className, id) ?? document.getElementById(id)?.value ?? "";
    // 兼職保留暫缺選項的舊值，但只有目前子職可選的傷害類型能生效。
    const field = globalScope.getClassFeatureRules?.(className)?.find(feature => feature.select?.id === id)?.select;
    return field?.choices.some(choice => choice.value === value) ? value : "";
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

  // 按目前職業等級合併已取得的強化說明。按鈕仍使用原本的完整段落。
  function getClassOverviewEntry(label, className, descriptionId, hint = {}, panel, features = []) {
    const ids = [hint.textId || descriptionId, ...(hint.append || []).filter(id => features.some(feature => feature.id === id))];
    const detail = ids.map(id => globalScope.ActionPanel?.getClassOverviewDescription?.(className, id, panel)).join("");
    return detail ? { label, detail, ...(panel ? { group: getHintGroupKey(hint.group) } : {}),
      ...(hint.hideWhenIncapacitated ? { hiddenWhenIncapacitated: true } : {}) } : null;
  }

  // 讀取與操作按鈕相同的剩餘次數。恢復目標不能超過目前上限。
  function meetsHintResource({ key, minimum, recoverTo }) {
    const resource = globalScope.TabletopActions?.getActionResourceState({ resourceKey: key });
    if (!resource) return false;
    if (minimum != null) return resource.remaining >= minimum;
    const target = recoverTo === "max" ? resource.maximum : Math.min(recoverTo, resource.maximum);
    return resource.remaining < target;
  }

  function getHintSpellSources(feature, classId, level) {
    if (feature.spellChoices) return globalScope.SpellManagement?.isManual?.() ? [] : feature.spellChoices.keys;
    const spells = feature.spells.filter(spell => level >= (spell.level ?? feature.level));
    if (!feature.subclass) return spells.map(spell => spell.sourceKey);
    // 高等級再次給予同一法術時，取法術清單合併後保留的來源鍵。
    return (globalScope.getSubclassDerivedSpellSpecs?.() || [])
      .filter(spec => spec.spellClass === classId && spells.some(spell => spell.id === spec.spellId))
      .map(spec => spec.key);
  }

  // 不從換頁、重繪或載入推測回合開始；由玩家在當回合確認。
  function claimHeroicInspiration(trigger) {
    const control = document.getElementById("heroic-inspiration");
    if (!trigger.isConnected || !control || control.disabled || control.checked || !hasCurrentClassFeature("fighter-heroic-warrior")) return;
    globalScope.TabletopResources.setCanonicalCheckbox(control, true);
    globalScope.AppDialog.notify("戰場英雄讓你獲得英雄激勵。");
  }

  function heroicRallyAmount() {
    const hp = readCurrentHp();
    if (!(hp > 0 && hp * 2 <= readMaximumHp())) return 0;
    const context = globalScope.ActionPanel.getClassValueContext("fighter");
    return context.abilityScores.con ? globalScope.evaluateClassValue("fighter", "heroicRallyHealing", context) : 0;
  }

  async function confirmHeroicRally(trigger) {
    const amount = heroicRallyAmount();
    if (!trigger.isConnected || !(amount > 0)) return;
    const hp = readCurrentHp();
    const maximum = readMaximumHp();
    const confirm = await globalScope.AppDialog.requestDecision({
      title: "英勇重振", trigger, cancelLabel: "取消", confirmLabel: "恢復 HP",
      message: `請確認現在是你的回合開始，且本回合尚未結算英勇重振。HP ${hp} → ${Math.min(maximum, hp + amount)}。`
    });
    if (!confirm) return;
    if (!trigger.isConnected || !hasCurrentClassFeature("fighter-survivor") || hp !== readCurrentHp()
      || maximum !== readMaximumHp() || amount !== heroicRallyAmount()) {
      return globalScope.AppDialog.notify("角色狀態已變更，請重新確認。", { tone: "warning" });
    }
    api.restoreHitPoints(amount, { sourceLabel: "英勇重振" });
    globalScope.AppDialog.notify(`英勇重振。${globalScope.TabletopResolution.describeOwnHp(hp)}。`, { tone: "success" });
  }

  // 攻擊動作的攻擊次數。不同職業的額外攻擊不疊加，取最多的一項。只限契約武器的祈喚另計。
  function getAttackCounts() {
    const most = items => Math.max(1, ...items.map(item => item.extraAttack?.attacks || 0));
    return {
      regular: most(getClassEntries({ blank: 0 }).flatMap(({ classId, level, subclassId }) =>
        (globalScope.getClassFeatureRules?.(classId, subclassId) || []).filter(feature => feature.level <= level))),
      pact: most(globalScope.getEffectiveBuiltinInvocations?.() || [])
    };
  }

  function getClassHintEntries(panel, castSchool = "") {
    const activeIds = getActiveStateIds();
    const incapacitated = isCharacterIncapacitated();
    const checked = id => globalScope.isCharacterClassOptionChecked?.(id) ?? document.getElementById(id)?.checked;
    let slots, castingBlocked, prepared, conditions;
    function visibleHints(item, classId, level, features) {
      const hints = item.hints || (item.hint ? [item.hint] : []);
      return hints.filter(hint => {
        if (!hint.panels.includes(panel)) return false;
        if (hint.minLevel && level < hint.minLevel) return false;
        if (hint.maxLevel && level > hint.maxLevel) return false;
        if (castSchool ? !hint.castSlotSchools?.includes(castSchool) : hint.castSlotSchools) return false;
        if (hint.while && !activeIds.includes(hint.while)) return false;
        if (hint.whileChoice && !getActiveStateChoices().some(item =>
          item.state === hint.while && item.enabled && item.choice.id === hint.whileChoice)) return false;
        if (hint.unless && activeIds.includes(hint.unless)) return false;
        if (hint.hideWhileActive && activeIds.includes(item.id)) return false;
        if (hint.unarmored && !globalScope.isUnarmoredForFeatures(getWildShapeEquipmentWear())) return false;
        if (incapacitated && (hint.hideWhenIncapacitated || hint.requiresCasting)) return false;
        if (!canUseCheckBonus() && item.actions?.some(action => action.checkBonusOnly)) return false;
        if (hint.hideWithInspiration && document.getElementById("heroic-inspiration")?.checked) return false;
        if (hint.concentration && getConcentrationSpellId() !== hint.concentration) return false;
        if (hint.anyConditions && !hint.anyConditions.some(key => (conditions ??= getEffectiveConditionKeys()).has(key))) return false;
        if (hint.requiresCasting && (castingBlocked ??= getCastingBlocker().blocked)) return false;
        if (hint.requiresCasting === "grantedSpell") {
          // 施法方式沿用確認視窗。免費次數、一般、契約與臨時法術位都可能讓這個法術仍可施放。
          prepared ??= globalScope.SpellManagement?.getEntries({ availableOnly: true, excludeRace: Boolean(getDruidForm()) }) || [];
          const grant = hint.spellFeature ? features.find(feature => feature.id === hint.spellFeature) : item;
          if (!grant?.spells?.length) return false;
          const sources = getHintSpellSources(grant, classId, level);
          const manual = globalScope.SpellManagement?.isManual?.();
          if (!prepared.some(entry => entry.spellId === grant.spells[0].id && (manual || sources.includes(entry.sourceKey))
            && getSpellCastOptions(entry).methods.length)) return false;
        }
        if (hint.resources && !hint.resources.every(meetsHintResource)) return false;
        if (hint.slot) {
          slots ??= getActionSpellSlotChoices(1);
          if (!slots.some(slot => Array.isArray(hint.slot) ? hint.slot.includes(slot.level)
            : hint.slot === "either" || slot.bank === hint.slot)) return false;
        }
        return !hint.canStart || getStateStartDetails(hint.canStart).ok;
      });
    }
    const entries = [];
    for (const { classId, level, subclassId } of getClassEntries({ blank: 0 })) {
      const features = (globalScope.getClassFeatureRules?.(classId, subclassId) || []).filter(feature => feature.level <= level);
      const byId = new Map();
      for (const feature of features) {
        if (!castSchool && feature.hasUserHints) entries.push(...globalScope.UserContent.getFeatureHintEntries(feature.id, panel));
        for (const hint of visibleHints(feature, classId, level, features)) {
          const entry = getClassOverviewEntry(feature.name, classId, feature.id, hint, panel, features);
          if (!entry) continue;
          if (feature.evasion || feature.id === "rogue-uncanny-dodge") {
            entry.action = getHalfDamageAction(feature);
          }
          const classAction = panel === "overview" ? globalScope.TabletopMonk?.getHintAction(feature.id) || globalScope.TabletopRanger?.getHintAction(feature.id) || globalScope.TabletopWizard?.getHintAction?.(feature.id)
            : panel === "weapons" && globalScope.TabletopPaladin?.getHintAction(feature.id, hint);
          const extraAction = globalScope.TabletopWarlock?.patron?.getHintAction(feature.id, panel);
          if (classAction || extraAction) entry.action = classAction || extraAction;
          if (feature.id === "rogue-stroke-of-luck" && !combatState.heroicSacrifice && !onboardingSkillPreview) {
            entry.action = {
              primary: { label: "使用逢凶化吉", run: requestStrokeOfLuck },
              status: "確認失敗後消耗 1 次"
            };
          }
          if (panel === "skills" && ["fighter-tactical-mind", "warlock-dark-ones-own-luck", "bard-peerless-skill"].includes(feature.id)) {
            const pool = globalScope.TabletopActions.getActionResourceState({ resourceKey: hint.resources[0].key });
            entry.action = {
              status: feature.id === "bard-peerless-skill" ? `成功才消耗 1 次激勵 · 剩 ${pool.remaining}／${pool.maximum} 次`
                : feature.id === "fighter-tactical-mind" ? `回氣剩餘 ${pool.remaining}/${pool.maximum}，成功才扣 1 次`
                : `剩餘 ${pool.remaining}/${pool.maximum} 次，擲骰後就扣`,
              primary: { label: "使用" + feature.name, run: trigger => globalScope.TabletopActions.requestCheckBonus(feature.id, trigger) }
            };
          }
          if (panel === "skills" && ["fighter-indomitable", "monk-disciplined-survivor", "bard-countercharm"].includes(feature.id) && !combatState.heroicSacrifice) {
            const benefit = feature.id === "bard-countercharm" ? globalScope.TabletopBard?.getCountercharm() : getClassSaveReroll(feature.id);
            if (benefit) {
              const button = document.createElement("button");
              button.dataset.saveAbility = "";
              button.textContent = benefit.useLabel || "使用" + feature.name;
              button.addEventListener("click", () => requestSaveReroll(benefit, { trigger: button }));
              entry.action = { primary: button, status: benefit.status || benefit.summary };
            }
          }
          if (panel === "spellCard") {
            const grant = hint.spellFeature ? features.find(item => item.id === hint.spellFeature) : feature;
            entry.sourceKeys = getHintSpellSources(grant, classId, level);
            if (feature.state?.castSpell) entry.bonusSpell = feature.state.castSpell.id;
            if (hint.freeUse) entry.freeUse = hint.freeUse;
            // 能力提醒自己給的法術，和接在別的法術之後的能力分開。
            if (!hint.spellFeature) entry.ownSpell = true;
          }
          if (panel === "overview" && feature.id === "fighter-heroic-warrior") {
            entry.action = { primary: { label: "獲得英雄激勵", run: claimHeroicInspiration }, status: "戰鬥中，自己的回合開始時" };
          }
          if (panel === "overview" && feature.id === "warlock-dark-ones-blessing") {
            const blessing = globalScope.TabletopWarlock?.getBlessingAction();
            if (blessing) entry.action = blessing;
          }
          // 屹立不倒的兩項效果各列一筆，用效果名稱區分。
          if (panel === "overview" && feature.id === "fighter-survivor") {
            const rally = hint.textId === "fighter-survivor:hint:1";
            entry.label = rally ? "英勇重振" : "抗拒死亡";
            if (rally && heroicRallyAmount() > 0) {
              entry.action = { primary: { label: "英勇重振", run: confirmHeroicRally }, status: `目前 ${readCurrentHp()}／${readMaximumHp()} HP，已受創` };
            }
          }
          const previous = byId.get(hint.after);
          if (previous) entries.splice(entries.indexOf(previous) + 1, 0, entry);
          else entries.push(entry);
          if (previous) byId.set(hint.after, entry);
          byId.set(feature.id, entry);
        }
        for (const option of feature.options || []) {
          if (!(option.hint || option.hints) || !checked(option.id)) continue;
          const id = option.id.startsWith(feature.id + "-") ? `${classId}-${option.id.slice(feature.id.length + 1)}` : option.id;
          for (const hint of visibleHints(option, classId, level)) entries.push(getClassOverviewEntry(option.name, classId, id, hint, panel, features));
        }
      }
    }
    const invocations = (globalScope.getEffectiveBuiltinInvocations?.() || [])
      .flatMap(item => visibleHints(item).map(hint => ({ invocation: item, hint })));
    let previousInvocation;
    for (const { invocation, hint } of invocations) {
      const entry = getClassOverviewEntry(invocation.name, "warlock", invocation.id, hint, panel);
      if (entry && panel === "spellCard") {
        if (globalScope.SpellManagement?.isManual?.()) continue;
        entry.sourceKeys = [globalScope.getBuiltinInvocationSpellKey(invocation)];
        entry.invocationId = invocation.id;
      }
      if (entry && invocation.cantripTarget) {
        const names = (globalScope.getInvocationCantripSelections?.(invocation.id) || []).map(id => globalScope.SpellCatalog?.getDisplayName(id)).filter(Boolean);
        // 沒指定戲法時，苦痛魔爆沒有效果可提示。只有提示的兩項保留通則，並說明要先選戲法。
        if (!names.length && invocation.id === "warlock-agonizing-blast") continue;
        entry.detail = names.length ? `「${names.join("」、「")}」${entry.detail.replace(/^所選戲法/u, "").replace(/^傷害擲骰/u, "的傷害擲骰")}`
          : entry.detail + "請在魔能祈喚指定戲法。";
      }
      if (!entry) continue;
      // 同一祈喚在同一分組可以有多個獨立條件，保留一個標題。
      const last = entries[entries.length - 1];
      if (previousInvocation === invocation && last.group === entry.group) last.detail += entry.detail;
      else entries.push(entry);
      previousInvocation = invocation;
    }
    return entries.filter(Boolean);
  }

  // 角色目前職業（含子職）在此等級已取得的能力，依職業內容檔的能力 ID 判斷，不讀職業頁標題。
  // 每個職業看自己的職業等級（等級未填時 0 級）。
  function hasCurrentClassFeature(featureId) {
    return getClassEntries({ blank: 0 }).some(({ classId, level, subclassId }) =>
      (globalScope.getClassFeatureRules?.(classId, subclassId) || []).some(feature => feature.id === featureId && feature.level <= level));
  }

  function getDefenseFeatures(property) {
    return getClassEntries({ blank: 0 }).flatMap(({ classId, level, subclassId }) =>
      (globalScope.getClassFeatureRules?.(classId, subclassId) || []).filter(feature => feature[property] && feature.level <= level));
  }

  // 敏捷豁免原可減半時，成功免傷、失敗減半。多個職業都有時只需套用一次，回傳能力名稱。
  function getEvasionName() {
    if (isCharacterIncapacitated()) return "";
    return getClassEntries({ blank: 0 }).flatMap(({ classId, level, subclassId }) =>
      (globalScope.getClassFeatureRules?.(classId, subclassId) || []).filter(feature => feature.evasion && feature.level <= level))[0]?.name || "";
  }

  // 優勢和速度分開判定。若瞄準限制了速度，限制會持續到玩家結束這個回合。
  function getSteadyAim() {
    const id = "rogue-steady-aim";
    if (!isStateActive(id)) return null;
    const record = getActiveStateRecord(id);
    const current = captureStateCheck(id);
    const ready = !record.used?.attack;
    const adjustment = globalScope.TabletopInfiltration?.rovingAim();
    return {
      ready, current, stopsMovement: !adjustment,
      detail: adjustment?.detail || "這次攻擊檢定有優勢。攻擊後速度仍為 0，直到本回合結束。",
      use: () => ready && current() && updateActiveStateRecord(id, { used: { ...record.used, attack: 1 } })
    };
  }

  function captureDefense(id) {
    const current = captureCombatCheck();
    const hp = JSON.stringify(getLifeStatus());
    return () => current() && hp === JSON.stringify(getLifeStatus()) && hasCurrentClassFeature(id) && !isCharacterIncapacitated();
  }

  // 減傷能力的最後一步，抗性與易傷由玩家在這裡調整。
  // begin 啟動這次用到的狀態。取消受傷時一起取消，復原時也一起退回。
  async function applyReducedDamage({ title, trigger, message, value, valid, hint, begin }) {
    const damage = await globalScope.AppDialog.requestNumber({
      trigger, title, inputLabel: "實際承受的傷害", value, min: 0, max: 99999,
      message, hint: hint || "若有抗性、易傷等效果，請在套用前調整。",
      cancelLabel: "取消", confirmLabel: "套用傷害"
    });
    if (!Number.isSafeInteger(damage)) return;
    if (!valid()) return globalScope.AppDialog.notify("角色狀態已變更，請重新結算傷害。", { tone: "warning" });
    const states = begin && normalizeActiveStates(combatState.activeStates);
    const started = begin?.();
    if (started && !started.ok) return globalScope.AppDialog.notify(started.message, { tone: "warning" });
    if (!damage) {
      globalScope.AppDialog.notify(title + "後不受傷害。");
      return { ok: true };
    }
    const result = await applyLifeOperation("damage", damage, { trigger });
    if (states && result.ok) undoSnapshot.activeStates = states;
    else if (states) {
      combatState.activeStates = states;
      markStateChanged();
    }
    if (!result.ok && !result.canceled) globalScope.AppDialog.notify(result.message, { tone: "warning" });
    return result;
  }

  // 外部命中與豁免由玩家判定。先算出這次實際承受的傷害，再走原來的臨時 HP、專注與復原流程。
  function getHalfDamageAction({ id, name: title }) {
    const dodge = id === "rogue-uncanny-dodge";
    const status = dodge ? "看得見攻擊者且被命中時，使用反應" : "敏捷豁免原可減半時，成功免傷";
    const disabled = isCharacterIncapacitated();
    async function run(trigger) {
      const valid = captureDefense(id);
      if (!valid() || !trigger.isConnected) return;
      const amount = await globalScope.AppDialog.requestNumber({
        trigger, title, inputLabel: "減半前的傷害", min: 1, max: 99999, cancelLabel: "取消", confirmLabel: "計算傷害",
        message: dodge ? "確認你看得見攻擊者，且可以使用反應。" : "限原本可用敏捷豁免減半的效果。豁免成功不受傷害，失敗才需輸入。",
        hint: "傷害減半後無條件捨去，下一步可調整其他效果。"
      });
      if (!Number.isSafeInteger(amount) || !valid()) return;
      const half = Math.floor(amount / 2);
      await applyReducedDamage({ title, trigger, message: `${amount} 點減半為 ${half} 點。`, value: half, valid });
    }
    return { primary: { label: dodge ? "使用直覺閃避" : "豁免失敗減半", disabled, run }, status: disabled ? "失能時無法使用" : status };
  }

  // 只讀調整值本身（.modifier-main），不含角色卡的 ✦ 標記。
  function readAbilityModifier(ability) {
    return getDruidEffectiveValue(`${ability}-mod`, getReadOnlySourceValue(document.querySelector(`#${ability}-mod .modifier-main`) || document.getElementById(`${ability}-mod`)));
  }

  // 快手與靈巧動作沿用技能頁的實際加值。盜賊已熟練盜賊工具，巧手也熟練時只再取得優勢。
  function getRogueSkillCheck(skill, tools) {
    const field = "skill-" + skill;
    const sources = getEffectSources();
    const trained = Object.values(getSkillTraining(skill, sources, getShapeForm())).some(Boolean);
    const skillBonus = parseRollModifier(getDruidEffectiveValue(field, getReadOnlySourceValue(document.getElementById(field)), sources));
    const toolBonus = tools && !trained ? getToolProficiency(skill, sources) : 0;
    const penalty = getExhaustionEffects(combatState.exhaustionLevel).d20Penalty;
    const bonus = skillBonus === null || !Number.isInteger(toolBonus) ? null : skillBonus + toolBonus - penalty;
    const check = { bonus, penalty, ...getSkillRollSources(skill, tools && trained),
      optionalMinimum: getCheckDieMinimum("dex", { skill, proficient: tools }) };
    if (skill === "隱匿") {
      const strength = globalScope.TabletopBarbarian?.getPrimalModifier(skill, bonus, ability => parseRollModifier(readAbilityModifier(ability)));
      if (Number.isInteger(strength)) check.primal = { ability: "str", bonus: strength, penalty, ...getSkillRollSources(skill, false, "str"),
        optionalMinimum: getCheckDieMinimum("str", { skill }), optionalTotal: getCheckTotalMinimum("str") };
    }
    return check;
  }

  // 用工具熟練取代技能熟練時，技能欄裡萬事通的半個熟練加值不能再算一次。手填的技能欄不知道含不含，照原值。
  function getToolProficiency(skill, sources) {
    const proficiencyBonus = globalScope.getProficiencyBonus(getMagicEffects());
    if (!globalScope.isAutomaticKeyStatsEnabled?.()) return proficiencyBonus;
    const jack = globalScope.getJackOfAllTradesBonus("bard", globalScope.getCharacterClassLevel("bard"),
      globalScope.isProficiencyEffectBonus?.("checkBonus", "skills", skill, sources) === true, proficiencyBonus);
    return proficiencyBonus - (jack || 0);
  }

  // 保留所有來源，避免先抵銷後，快手的工具優勢又讓檢定變成取高。
  function getSkillRollSources(skill, bothTrained, ability = "dex") {
    const { advantages, disadvantages, notes } = globalScope.getTabletopRollSources({
      d20Target: skill, d20Kind: "check", ability, action: skill === "隱匿" ? "hide" : "sleight"
    });
    return { advantages: bothTrained ? ["工具與" + skill + "都熟練", ...advantages] : advantages, disadvantages, notes };
  }

  function getPaladinAuraBonus(level) {
    if (!level || isCharacterIncapacitated()) return 0;
    const charisma = readAbilityScore("cha", getMagicEffects() || undefined);
    return globalScope.getPaladinAuraSavingThrowBonus?.("paladin", level, charisma || "10") || 0;
  }

  function getPaladinAuraOverviewEntry(sources) {
    const level = getClassEntry("paladin", { blank: 0 })?.level;
    const bonus = getPaladinAuraBonus(level);
    if (!bonus) return null;
    const range = globalScope.getClassValueText("paladin", "auraRange", { level });
    const items = getConditionImmunityItems(sources.filter(isPaladinAuraSource));
    return {
      label: "守護靈氣",
      detail: `你與 ${range}內盟友的豁免 +${bonus}` + (items.length
        ? `，並免疫${items.map(item => item.name).join("、")}。若盟友已受影響，該狀態在靈氣內暫時失效。` : "。"),
      sources: items
    };
  }

  function getSorcererElementalAffinitySpellEntry() {
    // 術士的職業等級（等級未填時 0 級）。
    const sorcerer = getClassEntry("sorcerer", { blank: 0 });
    if (!sorcerer) return null;
    const damageType = globalScope.getDamageTypeLabel?.(getSorcererElementalAffinityType(sorcerer.classId, sorcerer.level));
    if (!damageType || isCharacterIncapacitated() || getCastingBlocker().blocked) return null;
    const rawCharisma = String(readAbilityScore("cha") || "").trim();
    const charismaModifier = rawCharisma ? globalScope.calculateAbilityModifier?.(rawCharisma) : 0;
    const bonus = Number.isFinite(charismaModifier) ? charismaModifier : 0;
    const signedBonus = bonus >= 0 ? `+${bonus}` : String(bonus);
    return {
      label: "元素親和",
      detail: `施放造成${damageType}傷害的法術時，可在其中一次傷害擲骰 ${signedBonus}。`
    };
  }

  function getRaceHintEntries(panel) {
    const race = getSelectedRace();
    const text = globalScope.getRaceText?.(race);
    const level = globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 }) || 0;
    const traits = globalScope.getRaceRules?.(race)?.traits || [];
    if (getDruidForm()) {
      // 能變身飛行的種族特質只記錄次數，無法由已消耗推斷持續時間或形態。保留說明供玩家查閱。
      if (panel !== "overview") return [];
      return traits.filter(trait => trait.flight && level >= trait.level && trait.resource?.key
        && getBuiltInResourceSpent(trait.resource.key) > 0 && text?.traits?.[trait.id]).map(trait => ({
        label: trait.name, detail: "已使用。若在變形前啟動，請自行判斷效果是否仍在持續。",
        sources: [{ name: "特質說明", text: text.traits[trait.id] }]
      }));
    }
    const entries = [];
    function add(trait, detail) {
      const hint = trait?.hint;
      if (detail && hint?.panels.includes(panel) && (!hint.while || isStateActive(hint.while))
        && (!hint.resource || meetsHintResource({ key: hint.resource, minimum: 1 }))) {
        entries.push({ label: trait.name, detail, group: getHintGroupKey(hint.group) });
      }
    }
    for (const trait of traits) {
      if (Math.max(level, 1) < trait.level) continue;
      if (trait.hasUserHints) entries.push(...globalScope.UserContent.getFeatureHintEntries(trait.id, panel));
      else add(trait, text?.hints?.[trait.id]);
    }
    const option = globalScope.getRaceChoiceOption?.(race, getSelectedRaceChoice());
    if (option) add(option, text?.optionHints?.[option.value]);
    return entries;
  }

  // 失能（含麻痺、石化、震懾、昏迷帶入的失能）期間，失效的能力提醒直接隱藏。
  function isCharacterIncapacitated() {
    if (combatState.heroicSacrifice || combatState.activeConditions.some(key =>
      ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].includes(key))) return true;
    // 荒野形態也要查失能，這裡只比對已取得的擲表效果，避免建立全部狀態時循環呼叫。
    return combatState.activeStates.length > 0 && getDefenseFeatures("surgeTable").some(({ surgeTable }) =>
      Object.values(surgeTable.states).some(state => state.condition === "incapacitated" && getActiveStateRecord(state.id)));
  }

  function canUseCheckBonus() {
    return !combatState.heroicSacrifice && !combatState.activeConditions.includes("unconscious");
  }

  function withoutIncapacitatedEntries(entries) {
    return isCharacterIncapacitated() ? entries.filter(entry => !entry?.hiddenWhenIncapacitated) : entries;
  }

  // 跑團模式的豁免值：沿用荒野形態換算；角色卡不含守護靈氣，未失能時在此加上靈氣加值。
  function getTabletopSaveValue(ability, sources) {
    const id = `save-${ability}`;
    const value = getDruidEffectiveValue(id, getReadOnlySourceValue(document.getElementById(id)), sources);
    const auraBonus = getPaladinAuraBonus(getClassEntry("paladin", { blank: 0 })?.level);
    const modifier = parseRollModifier(value);
    if (!auraBonus || modifier === null) return value;
    return globalScope.formatSignedValue(modifier + auraBonus);
  }

  function getSkillTraining(skill, sources, form) {
    return {
      hasExpertise: document.getElementById("exp-" + skill)?.checked || sources.some(entry => entry.state && entry.effects?.expertise?.includes(skill)),
      hasProficiency: document.getElementById("prof-" + skill)?.checked || sources.some(entry => entry.state && entry.effects?.skills?.includes(skill)),
      beastSkill: Number.isFinite(form?.skills?.[skill])
    };
  }

  function isSkillTrained(skill) {
    const tabletop = currentMode === "tabletop";
    return Boolean(skill && Object.values(getSkillTraining(skill, tabletop ? getEffectSources() : [], tabletop && getShapeForm())).some(Boolean));
  }

  // 可選的原骰下限只影響符合條件的檢定。體質豁免按鈕也供一般豁免使用，專注條件須交由玩家確認。
  function getCheckDieMinimum(target, { skill, proficient } = {}) {
    if (onboardingSkillPreview) return null;
    const concentration = target === "concentration";
    if (concentration && !combatState.concentrationSpellId) return null;
    let best = null;
    // 工具檢定也可以從角色卡的物品欄擲骰。暫時熟練與野獸技能只套用於跑團中的技能檢定。
    if (!concentration && (proficient || skill) && hasCurrentClassFeature("rogue-reliable-talent")) {
      if (proficient || isSkillTrained(skill)) best = { minimum: 10, label: "可靠才能" };
    }
    if (currentMode !== "tabletop" || !combatState.activeStates.length) return best;
    for (const { choice, enabled } of getActiveStateChoices()) {
      const rule = choice.checkDieMinimum;
      if (!enabled || !rule || !(concentration ? rule.concentration : rule.abilities?.includes(target))) continue;
      if (!best || rule.minimum > best.minimum) {
        best = { minimum: rule.minimum, label: (concentration ? "若維持專注，" : "") + choice.name };
      }
    }
    return best;
  }

  // 不屈之力：力量檢定與力量豁免的總值可改用力量值。變形時照當下形態的力量。
  function getCheckTotalMinimum(target) {
    if (onboardingSkillPreview || !["str", "save:str"].includes(target) || !hasCurrentClassFeature("barbarian-indomitable-might")) return null;
    const effects = getMagicEffects() || undefined;
    const beast = getShapeForm();
    const total = Number(beast ? getShapeAbilityScore(beast, effects, "str") : readAbilityScore("str", effects));
    return Number.isInteger(total) && total > 0 ? { total, label: "不屈之力" } : null;
  }

  // 目前的步行速度，計入力竭、穩定瞄準與不能移動的狀態。欄位空白時回傳 null。
  function getWalkSpeed() {
    if (getSteadyAim()?.stopsMovement) return 0;
    const beast = getShapeForm();
    const extra = combatState.longstriderActive ? longstriderRule.speedBonus : 0;
    const text = beast ? getDruidSpeedText(beast, extra) : getDruidEffectiveValue("speed-display", getReadOnlySourceValue(document.getElementById("speed-display")));
    const base = Number.parseInt(String(text).replace(/^\D+/u, ""), 10);
    if (!Number.isInteger(base)) return null;
    const conditions = getEffectiveConditionKeys();
    if (["grappled", "restrained", "paralyzed", "petrified", "unconscious"].some(key => conditions.has(key))) return 0;
    return Math.max(0, base + (beast ? 0 : extra) - getExhaustionEffects(combatState.exhaustionLevel).speedPenaltyFeet);
  }

  // 使用能力後可移動一半速度時的提醒。沒填速度就照原文寫，不能移動時為空字串。
  function getHalfSpeedText() {
    const speed = getWalkSpeed();
    return speed === null ? "最多一半速度" : speed >= 2 ? `最多 ${Math.floor(speed / 2)} 呎` : "";
  }

  // 魔法物品的提示（內容檔 hints；getActiveMagicEffects() 只列目前生效的）：標題是物品名稱，依頁籤分流，分組為 hint.group。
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
    // 一次取得本頁可用的專長，避免為每個有提示的專長重算整份先決條件。
    const usage = globalScope.getFeatUsageEntries?.();
    const selected = usage && new Set(usage.filter(entry => entry.usable).map(entry => entry.value));
    const usable = id => selected ? selected.has(id) : hasSelectedFeat(id);
    return Object.entries(rules).flatMap(([featId, rule]) => (rule.source === "user" || !Array.isArray(rule.hints) || !usable(featId) ? []
      : rule.hints.filter(hint => hint.panels.includes(panel) && (!hint.while || isStateActive(hint.while)) && filter(hint) && (hint.when !== "heavyArmor" || isWearingHeavyArmor())).map(hint => {
        const proficiencyBonus = hint.text.includes("{熟練") ? getCharacterProficiencyBonus() : null;
        const selectedTypes = hint.text.includes("{所選類型}") && rule.modePick?.unique ? (usage || [])
          .filter(entry => entry.usable && entry.value === featId)
          .flatMap(entry => globalScope.getUserFeatRowChoice(entry.row).picks.mode || [])
          .map(id => rule.modePick?.options.find(option => option.value === id)?.label).filter(Boolean) : [];
        const detail = hint.text.replace("{所選類型}", [...new Set(selectedTypes)].join("、") || "尚未選擇")
          .split("{熟練}").join(proficiencyBonus === null ? "「熟練加值」" : String(proficiencyBonus))
          .replace("{熟練十倍}", proficiencyBonus === null ? "「熟練加值 × 10」" : String(proficiencyBonus * 10));
        const resource = rule.resource;
        const spent = resource?.label === hint.label && resource.uses.kind === "fixed" && getBuiltInResourceSpent(resource.key) >= resource.uses.count;
        const label = hint.label === featId ? globalScope.getFeatName(featId) : hint.label;
        return { label: spent ? label + "（已用完）" : label, detail, featId, ...(hint.hideWhenIncapacitated ? { hiddenWhenIncapacitated: true } : {}),
          ...(panel === "weapons" && hint.weaponCondition ? { weaponCondition: hint.weaponCondition } : {}),
          ...(panel === "spells" ? {} : { group: getHintGroupKey(hint.group) }) };
      }))).concat([...(globalScope.UserContent?.getUserFeatHintEntries?.(panel) || []), ...(globalScope.UserContent?.getOptionLibraryHintEntries?.(panel) || [])]
      .filter(filter).map(entry => ({
      // 自訂專長每項效果的跑團提示（user-content.js）：同一個專長拿兩次只列一次；選項庫的選項（21.37）接在後面，重複選只列一次。
      label: entry.label, detail: entry.detail, ...(panel === "spells" ? {} : { group: getHintGroupKey(entry.group) })
    })));
  }

  // 技能頁的提示（規劃 21.12 的分組）。
  function getDefenseEntries() {
    const entries = [...getSensesEntries(), ...getRaceHintEntries("skills")];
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

  // 總覽的職業選項缺項不分組，排在戰況與規則提示之後。
  function getOverviewRuleEntries() {
    const sources = getEffectSources();
    const entries = [getDamageDefenseEntries("resistances"), getDamageDefenseEntries("immunities"),
      getConditionImmunityEntry(sources), ...getRaceHintEntries("overview")];
    entries.push(...getClassChoiceAlerts());
    entries.push(...getClassHintEntries("overview"));
    for (const { source, choice, changeOn, tabletopOnly } of getActiveStateChoices()) {
      if (changeOn !== "turnStart" && !tabletopOnly) entries.push({ label: source.label, detail: choice.detail });
    }
    entries.push(...getMagicItemHintEntries("overview"));
    entries.push(...getContentFeatHintEntries("overview"));
    const paladinAura = getPaladinAuraOverviewEntry(sources);
    if (paladinAura) entries.push({ ...paladinAura, group: "defense" });
    return withoutIncapacitatedEntries(entries.filter(Boolean)).concat(getConditionRuleEntries("overview"));
  }

  function getWeaponHintEntries() {
    const hits = getActiveStateChoices().filter(item => item.enabled && item.choice.meleeHit)
      .map(({ source, choice }) => ({ label: source.label, detail: choice.detail }));
    const blessing = getBlessing();
    if (blessing) hits.push({ label: blessing.label, detail: "攻擊檢定" + blessing.reminder });
    return withoutIncapacitatedEntries([...hits, ...getClassHintEntries("weapons"), ...getRaceHintEntries("weapons"),
      ...getMagicItemHintEntries("weapons"), ...getContentFeatHintEntries("weapons")]);
  }

  function getCastSlotHintEntries(level, spellId) {
    const school = spellId && globalScope.SpellCatalog?.getSchool?.(spellId);
    const entries = getContentFeatHintEntries("spells", hint => hint.castSlotLevels?.includes(level));
    return school ? entries.concat(getClassHintEntries("spells", school)) : entries;
  }

  // 休息視窗的提醒：職業能力在前，專長在後。
  function getRestHints(kind) {
    return [...getClassHintEntries(kind), ...getContentFeatHintEntries(kind)];
  }

  function getSpellRuleEntries() {
    const entries = [...getClassHintEntries("spells"), ...getRaceHintEntries("spells"), ...getMagicItemHintEntries("spells")];
    const sorcererElementalAffinity = getSorcererElementalAffinitySpellEntry();
    if (sorcererElementalAffinity) entries.push(sorcererElementalAffinity);
    entries.push(...getContentFeatHintEntries("spells", hint => hint.group === "defense"));
    const concentration = getConcentrationRollModeEntry();
    if (concentration) entries.push(concentration);
    entries.push(...getContentFeatHintEntries("spells", hint => hint.group !== "defense"));
    return entries.concat(getConditionRuleEntries("spells"));
  }

  // 持續效果提供的標記只在顯示與判斷時合併。存檔與手動解除仍只操作 activeConditions。
  function getStateConditions() {
    if (!combatState.activeStates.length && !combatState.concentrationCast?.onSelf) return [];
    const entries = getEffectSources().filter(entry => entry.state && entry.effects.conditions?.length);
    const conditions = globalScope.getActiveEffectValues?.("conditions", entries) || [];
    if (!conditions.length) return conditions;
    const definitions = [...getStateDefinitions(), ...entries.map(entry => entry.provider).filter(Boolean)];
    for (const condition of conditions) {
      const ids = new Set(entries.filter(entry => entry.effects.conditions.includes(condition.value)).map(entry => entry.state));
      condition.providers = definitions.filter(item => ids.has(item.id));
    }
    return conditions;
  }

  function isInvisible(sources) {
    if (combatState.activeConditions.includes("invisible")) return true;
    if (!sources && !combatState.activeStates.length && !combatState.concentrationCast?.onSelf) return false;
    return (sources || getEffectSources()).some(entry => entry.state && entry.effects.conditions?.includes("invisible"));
  }

  function endConcentrationOnSelf(cast, note) {
    if (cast !== combatState.concentrationCast || !cast?.onSelf) return;
    combatState.concentrationCast = normalizeConcentrationCast({ ...cast, onSelf: false }, cast.spellId);
    if (undoSnapshot?.concentration?.cast?.spellId === cast.spellId) undoSnapshot.concentration.cast = combatState.concentrationCast;
    markStateChanged(note);
  }

  function endInvisibleSpell(cast, automatic = false) {
    if (cast !== combatState.concentrationCast || !cast?.onSelf) return "";
    const rule = globalScope.SpellCatalog.getPersistentEffect(cast.spellId);
    if (!rule?.invisibility) return "";
    const keep = rule.invisibility === "keepDouble";
    const companion = globalScope.TabletopRanger?.keepsInvisibility?.(cast);
    const note = keep ? "誤導假象的隱形結束，分身仍在。" : companion ? "你的隱形結束，其他目標仍受專注保護。" : rule.name + "結束。";
    if (keep || companion) {
      // 分身仍在，保留同次專注、先前受傷待擲的豁免與延效設定。
      endConcentrationOnSelf(cast, note);
    } else stopConcentration(note);
    if (!automatic) globalScope.AppDialog.notify(note + (isInvisible() ? remainingInvisibility() : ""));
    return note;
  }

  // 攻擊、造成傷害、施法只結束明訂會提前現身的來源。手動標記、自然帷幕與躲藏各自處理。
  function endOffensiveInvisibility(reason) {
    if (!combatState.activeStates.length && !combatState.concentrationCast?.onSelf) return "";
    const veil = reason === "造成傷害" && globalScope.TabletopVeil?.end(reason, { silent: true });
    const ending = getEffectSources().filter(entry => entry.endsOnOffense);
    if (!ending.length) return veil || "";
    const notes = [];
    for (const { provider, state } of ending) {
      if (provider?.cast) notes.push(endInvisibleSpell(provider.cast, true));
      else {
        const result = endState(state, "", { silent: true });
        if (result.ok) notes.push(result.message);
      }
    }
    return (veil || "") + (notes.length ? reason + "後，" + notes.join("") : "");
  }

  function remainingInvisibility() {
    const granted = getStateConditions().find(item => item.value === "invisible");
    const names = granted?.providers.map(item => item.label) || [];
    if (combatState.activeConditions.includes("invisible")) names.push("手動標記");
    return names.length ? "仍有隱形（" + names.join("、") + "）。" : "隱形也一起解除。";
  }

  function getEffectiveConditionKeys() {
    return new Set([...combatState.activeConditions, ...getStateConditions().map(item => item.value)]);
  }

  // 只處理玩家勾選的狀態。持續效果的標記仍屬於各自的來源。
  const getConditionNames = keys => getConditionData().filter(item => keys.includes(item.key)).map(item => item.zh);

  function getRemovableConditions(keys) {
    return getConditionNames(keys.filter(key => combatState.activeConditions.includes(key)));
  }

  // 法術解除自己的狀態或減少力竭，不動 HP。undo 是同一次施法先前的復原紀錄，復原時一起回到施法前。
  function endOwnConditions(keys, { exhaustion = 0, undo } = {}) {
    const ended = getRemovableConditions(keys);
    const reduced = Math.min(exhaustion, combatState.exhaustionLevel);
    if (!ended.length && !reduced) return [];
    const snapshot = undo && undo === undoSnapshot ? undo : createLifeSnapshot();
    if (reduced) {
      snapshot.exhaustionLevel ??= combatState.exhaustionLevel;
      combatState.exhaustionLevel -= reduced;
    }
    if (ended.length) updateActiveConditions(combatState.activeConditions.filter(key => !keys.includes(key)));
    undoSnapshot = snapshot;
    markStateChanged();
    return ended;
  }

  function spendToEndConditions(keys, pool) {
    const next = normalizeActiveConditions(combatState.activeConditions.filter(key => !keys.includes(key)));
    if (!getRemovableConditions(keys).length || next.some(key => keys.includes(key))
      || pool.kind !== "stored" || pool.remaining < 1 || pool.maximum - pool.remaining !== getBuiltInResourceSpent(pool.key)
      || !setBuiltInResourceSpent(pool.key, pool.maximum - pool.remaining + 1, pool.maximum, { silent: true })) return false;
    updateActiveConditions(next);
    undoSnapshot = null;
    markStateChanged();
    return true;
  }

  function getConditionRuleEntries(panel) {
    const keys = getEffectiveConditionKeys();
    // 保留存檔和手動標記。內建職業的固定免疫與無我狂暴只在生效時隱藏相應的負面提醒。
    if (keys.size) {
      const sources = getEffectSources();
      for (const { source, effects, state } of sources) {
        if (state || !source.builtin || !["class", "subclass"].includes(source.kind)) continue;
        for (const key of effects.conditionImmunities || []) keys.delete(key);
      }
      for (const key of getMindlessRageImmunities(sources)) keys.delete(key);
    }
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
      if (getDruidContext().incapacitated) setConcentrationSpellId("", "", { silent: true });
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
    globalScope.TabletopWarlock?.patron?.renderDamageOptions(elements.lifeForm);
    renderConditions();
    renderDeathSaves();
    renderDroppedHands();
    renderGlance();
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

  // 同類抗性只算一次。已知傷害類型時自動套用，未指定時由玩家選擇或保留原值。
  function damageAdjustments(amount, { damageType, spellDamage, manualDamage }) {
    const spell = spellDamage && getSpellResistance();
    const states = getDamageStates();
    const adjust = manualDamage && (states.length || getDefenseFeatures("damageAdjustment")
      .some(item => !item.resistancesWhileCapable || !isCharacterIncapacitated()));
    if (!adjust && !damageType && !spell) return [];
    const resistances = getDamageDefenseSources("resistances", states);
    const immunities = getDamageDefenseSources("immunities");
    const vulnerable = states.flatMap(item => item.damageAdjustment.vulnerability || []);
    const calculate = type => {
      const half = spell || resistances.has("all") || resistances.has(type);
      const double = vulnerable.includes("all") || vulnerable.includes(type);
      const immune = immunities.has(type);
      const key = immune ? "免疫" : half ? double ? "先減半再加倍" : "減半" : double ? "加倍" : "";
      return { key, amount: immune ? 0 : (half ? Math.floor(amount / 2) : amount) * (double ? 2 : 1) };
    };
    if (damageType || spell) {
      const { key, amount: adjusted } = calculate(damageType);
      const name = damageType ? globalScope.getDamageTypeLabel(damageType) : "法術";
      return [{ automatic: true, amount: adjusted, detail: key ? name + "傷害 " + amount + " 點" + key + "為 " + adjusted + " 點。" : "" }];
    }
    const groups = new Map();
    const types = globalScope.getDamageTypes();
    for (const type of types) {
      const { key, amount: damage } = calculate(type);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, { names: [], amount: damage });
      groups.get(key).names.push(globalScope.getDamageTypeLabel(type));
    }
    return [...groups].map(([key, group]) => {
      const names = group.names.length === types.length ? "所有傷害"
        : group.names.length > types.length / 2 && (resistances.has("all") || vulnerable.includes("all")) ? "其他傷害" : group.names.join("、");
      return { detail: names + key, amount: group.amount };
    });
  }

  async function chooseDamageAmount(amount, choices, options) {
    const current = captureCombatCheck();
    const hp = JSON.stringify(getLifeStatus());
    const choice = await globalScope.AppDialog.showContent({
      title: "確認受傷點數", trigger: options.trigger, cancelLabel: "取消",
      message: "輸入的是最終傷害，或不適用下列效果，請選原值。",
      actions: [
        { value: "original", label: `原值 ${amount} 點` },
        ...choices.map((item, index) => ({ value: String(index), label: `${item.detail} ${item.amount} 點`, intent: "primary" }))
      ]
    });
    if (!choice) return null;
    if (!current() || hp !== JSON.stringify(getLifeStatus()) || JSON.stringify(choices) !== JSON.stringify(damageAdjustments(amount, options))) {
      globalScope.AppDialog.notify("角色狀態已變更，請重新輸入傷害。", { tone: "warning" });
      return null;
    }
    return choice === "original" ? amount : choices[choice]?.amount;
  }

  function getSpellResistance() {
    const feature = globalScope.TabletopWizard?.getSpellResistance?.();
    return feature ? { name: feature.name } : null;
  }

  // 攻擊已改為未命中，資源消耗仍和其他防禦共用 HP 復原。
  function applyHitReaction(id, trigger) {
    if (!hasCurrentClassFeature(id) || isCharacterIncapacitated()) return false;
    const snapshot = createLifeSnapshot();
    if (!spendLifeResource(snapshot, id, 1)) return false;
    undoSnapshot = snapshot;
    if (elements.lifeForm?.contains(trigger)) {
      elements.lifeAmount.value = "";
      setFormError(elements.lifeAmount, elements.lifeError);
    }
    markStateChanged("這次攻擊未命中，HP 不變。");
    return true;
  }

  async function handleLifeOperation(event) {
    event.preventDefault();
    const operation = event.submitter?.value === "heal" ? "heal" : "damage";
    const amount = parseOperationAmount(elements.lifeAmount);
    if (operation === "damage" && amount && readCurrentHp() !== null) {
      // 命中分身時根本沒打中本體。先判定，再考慮抗性、屏障與專注。
      const images = combatState.activeStates.length && globalScope.TabletopSurge?.effect("mirror-image");
      const redirect = images && globalScope.TabletopSpells?.getRandomSpellAction?.(images)?.onDamage;
      if (redirect) {
        const result = await redirect(event.submitter);
        if (!result) return;
        if (result === "redirected") {
          elements.lifeAmount.value = "";
          setFormError(elements.lifeAmount, elements.lifeError);
          return;
        }
      }
    }
    const trigger = event.submitter;
    const patron = globalScope.TabletopWarlock?.patron;
    const damage = operation === "damage" && amount > 0 && patron?.readDamage(elements.lifeForm, amount);
    const spellDamage = elements.spellResistance?.input.checked && elements.spellResistance.current();
    const result = await applyLifeOperation(operation, amount, {
      trigger, manualDamage: !damage, spellDamage, damageType: damage?.damageType, reaction: damage?.reaction
    });
    if (result.ok && damage) await patron.afterDamage({ ...damage, amount: result.damage ?? amount }, trigger);
    if (result.canceled) return;
    setFormError(elements.lifeAmount, elements.lifeError, result.message);
    if (result.ok) {
      elements.lifeAmount.value = "";
      if (elements.spellResistance) elements.spellResistance.input.checked = false;
    }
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

  function saveExpression(modifier, extra = 0) {
    if (!Number.isInteger(modifier)) return "";
    const penalty = getExhaustionEffects(combatState.exhaustionLevel).d20Penalty;
    return `1d20${modifier >= 0 ? "+" : ""}${modifier}${penalty ? "-" + penalty : ""}${extra ? "+" + extra : ""}${getBlessing()?.formula || ""}`;
  }

  const luckOption = Object.freeze({ resourceKey: "rogue-stroke-of-luck", classEffect: true });
  function getStrokeOfLuck() {
    if (combatState.heroicSacrifice || onboardingSkillPreview || !hasCurrentClassFeature(luckOption.resourceKey)) return null;
    return globalScope.TabletopActions?.getActionResourceState(luckOption)?.remaining ? luckOption : null;
  }

  // 玩家確認檢定已失敗才替換原骰。可用實體骰，或把未列入原公式的加減值一併填入。
  async function requestStrokeOfLuck(trigger, { modifier, label = "D20 檢定", cancelLabel = "取消", isCurrent, original } = {}) {
    const option = getStrokeOfLuck();
    if (!option) return null;
    const sameActor = captureCombatCheck();
    const penalty = getExhaustionEffects(combatState.exhaustionLevel).d20Penalty;
    const bonus = await globalScope.AppDialog.requestNumber({
      trigger, title: "逢凶化吉", confirmLabel: "確認失敗，改為 20", cancelLabel, allowNested: true,
      message: `${original ? original + "。" : ""}確認${label}失敗後，消耗 1 次將原骰改為 20。攻擊依原骰 20 判定重擊，屬性檢定與豁免仍須比對 DC。`,
      inputLabel: "本次加減值合計", value: modifier ?? 0, min: -999, max: 999,
      hint: "不含 d20 原骰。" + (penalty ? `請確認已扣除力竭減值 ${penalty}。` : "")
    });
    if (!Number.isInteger(bonus)) return null;
    if (!sameActor() || !getStrokeOfLuck() || (isCurrent && !isCurrent()) || !globalScope.TabletopActions.consumeActionResource(option)) {
      globalScope.AppDialog.notify("角色或資源已變更，未消耗逢凶化吉。", { tone: "warning" });
      return null;
    }
    const total = 20 + bonus;
    const text = `逢凶化吉・${label}（20${bonus ? " " + globalScope.formatSignedValue(bonus) : ""}）`;
    globalScope.DiceRoller?.recordFixedResult(total, text);
    globalScope.AppDialog.notify(`${text}，總值 ${total}。`);
    return { total, die: 20, modifier: bonus };
  }

  // 不屈與千錘百鍊不依附持續狀態，也不需要動作。沿用豁免重擲介面，每次都讀取職業等級和剩餘資源。
  const CLASS_SAVE_REROLLS = Object.freeze({
    "fighter-indomitable": Object.freeze({ classId: "fighter", resourceKey: "fighter-indomitable", levelBonus: true }),
    "monk-disciplined-survivor": Object.freeze({ classId: "monk", resourceKey: "monk-focus-points" })
  });

  function getClassSaveReroll(id) {
    const { classId, resourceKey, levelBonus } = CLASS_SAVE_REROLLS[id];
    const entry = getClassEntry(classId, { blank: 0 });
    if (!entry?.level || combatState.heroicSacrifice || !hasCurrentClassFeature(id)) return null;
    const option = { resourceKey, classEffect: true };
    const pool = globalScope.TabletopActions?.getActionResourceState(option);
    if (!pool?.remaining) return null;
    const { level, subclassId } = entry;
    const { name } = globalScope.getClassFeatureRules(classId, subclassId).find(feature => feature.id === id);
    const initial = combatState;
    const isCurrent = () => initial === combatState && !combatState.heroicSacrifice
      && getClassEntry(classId, { blank: 0 })?.level === level
      && globalScope.TabletopActions.getActionResourceState(option)?.remaining === pool.remaining;
    const cost = `消耗 1 ${pool.points ? "點" : "次"}`;
    return {
      id, name, ...(levelBonus ? { bonus: level } : {}), available: true, isCurrent, resourceKey,
      summary: `${cost}${pool.label}（${pool.remaining} → ${pool.remaining - 1}）。必須採用新結果。`,
      status: `${cost}${pool.points ? pool.label : ""} · 剩餘 ${pool.remaining}/${pool.maximum}`
    };
  }

  const getClassSaveRerolls = () => Object.keys(CLASS_SAVE_REROLLS).map(getClassSaveReroll).filter(Boolean);
  const getSaveRerolls = () => [...getStateBenefits("saveReroll"), ...getClassSaveRerolls()];

  // 即使花完最後一次重擲，也要確認結算仍屬於開啟視窗時的角色。
  function captureCombatCheck() {
    const initial = combatState;
    return () => initial === combatState;
  }

  function spendSaveReroll(benefit) {
    if (benefit.resourceKey) {
      return globalScope.TabletopActions.consumeActionResource({ resourceKey: benefit.resourceKey, classEffect: true });
    }
    return benefit.rule.reaction || setBenefitUsed(benefit, true);
  }

  // 一般豁免由玩家確認失敗。有 DC 的分段結算可傳入當次加值。
  // HP 對話框須等傷害確認才記次，取消時連同原豁免一起作廢。
  async function requestSaveReroll(benefit, { trigger, ability, modifier, defer = false, original, prior, passed = false } = {}) {
    const field = document.createElement("label");
    field.className = "tabletop-cast-form__field";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "失敗的豁免");
    const label = key => document.querySelector(`label[for="prof-${key}"] .save-full`)?.textContent.trim() || key;
    const read = key => saveExpression(modifier ?? parseRollModifier(getTabletopSaveValue(key)), benefit.bonus);
    const entries = new Map((ability ? [ability] : ABILITY_KEYS).map(key => [key, read(key)]));
    const recent = !ability && entries.has(trigger?.dataset.saveAbility) ? trigger.dataset.saveAbility : "";
    if (recent) prior = trigger.lastSaveRoll;
    if (!ability && !recent) {
      const placeholder = new Option("請選擇剛才失敗的豁免", "", true, true);
      placeholder.disabled = true;
      select.add(placeholder);
    }
    for (const [key, expression] of entries) select.add(new Option(label(key) + "　" + (expression || "自行結算"), key));
    if (ability) select.disabled = true;
    else if (recent) select.value = recent;
    field.append("失敗的豁免", select);
    const detail = document.createElement("span");
    detail.className = "tabletop-cast-form__hint";
    detail.textContent = (recent ? "已帶入剛才擲的豁免，可改選。" : "")
      + (benefit.advantage ? "會擲 2 顆 d20 取高。" : "若原擲有優勢或劣勢，只重擲一顆，另一顆保留。請依原優劣勢判定。");
    const penalty = getExhaustionEffects(combatState.exhaustionLevel).d20Penalty;
    const penaltyHint = !penalty ? "" : ability ? `重擲會自動扣力竭 ${penalty}。` : `剛才的總值請自行扣力竭 ${penalty}，重擲會自動扣。`;
    detail.textContent += penaltyHint;
    field.append(detail);
    // 結算仍握有原骰時只替換一顆，保留當次加值與祝福術的骰面。手擲沒有原骰，沿用玩家確認流程。
    const paired = !benefit.advantage && prior?.keptValue != null && prior.values?.length === 2;
    const replace = paired && document.createElement("select");
    if (replace) {
      replace.dataset.stateTransient = "true";
      replace.setAttribute("aria-label", "選擇重擲的 d20");
      prior.values.forEach((value, i) => replace.add(new Option(`重擲第 ${i + 1} 顆（${value}）`, String(i))));
      replace.selectedIndex = prior.values[0] <= prior.values[1] ? 0 : 1;
      const summary = detail.textContent;
      const update = () => {
        replace.hidden = Boolean(recent && select.value !== recent);
        detail.textContent = replace.hidden ? summary : "保留另一顆，依原本的" + (prior.keepLowest ? "劣勢取低。" : "優勢取高。") + penaltyHint;
      };
      select.addEventListener("change", update);
      update();
      field.append(replace);
    }
    let single = null;
    if (benefit.advantage) {
      single = document.createElement("input");
      single.type = "checkbox";
      single.dataset.stateTransient = "true";
      const update = () => {
        single.checked = Boolean(select.value && globalScope.getTabletopRollSources?.({
          d20Kind: "self-save", d20Target: "save:" + select.value
        }).disadvantages.length);
      };
      select.addEventListener("change", update);
      update();
    }
    // 有 DC 的自身豁免仍可能保留另一顆骰，或採用其他能力替換檢定結果。
    const confirmed = await globalScope.AppDialog.showContent({
      title: benefit.name, trigger, allowNested: true, cancelLabel: "取消", confirmLabel: "確認失敗，重擲",
      actions: original ? [
        { label: "判定成功", value: "success", intent: passed ? "primary" : "secondary" },
        { label: "失敗，不重擲", value: "failure" },
        { label: "確認失敗，重擲", value: "reroll", intent: passed ? "secondary" : "primary" }
      ] : undefined,
      message: [original, [benefit.summary, benefit.bonus && "本次額外 +" + benefit.bonus + "。"].filter(Boolean).join("")].filter(Boolean).join(" "),
      confirmDisabled: !entries.has(select.value),
      renderContent(body, controls) {
        body.append(field);
        if (single) {
          const choice = document.createElement("label");
          choice.className = "tabletop-cast-form__choice";
          choice.append(single, "這次同時有劣勢，改擲 1 顆");
          body.append(choice);
        }
        select.addEventListener("change", () => controls.setConfirmDisabled(!entries.has(select.value)));
      }
    });
    if (!confirmed || !entries.has(select.value)) return null;
    const key = select.value;
    const expression = entries.get(key);
    const current = () => benefit.isCurrent() && benefit.available && read(key) === expression;
    if (current()) {
      if (confirmed === "success" || confirmed === "failure") return { outcome: confirmed };
      const name = benefit.name + "・" + label(key) + "豁免";
      const twice = Boolean(single && !single.checked);
      let result;
      if (paired && !replace.hidden && globalScope.DiceRoller?.isEnabled?.()) {
        const roll = globalScope.DiceRoller.roll({ count: 1, sides: 20, label: name, notify: false });
        if (!roll) return null;
        const other = prior.values[1 - replace.selectedIndex];
        const keptValue = (prior.keepLowest ? Math.min : Math.max)(roll.total, other);
        // 技能頁的原擲由玩家自行扣力竭。分段結算和頑強狂暴的原擲已扣過，不能再扣。
        const extra = prior.total - prior.keptValue + (benefit.bonus || 0) - (recent ? penalty : 0);
        result = { label: name, values: [roll.total, other], keptValue, keepLowest: prior.keepLowest, total: keptValue + extra,
          equation: `重擲 ${roll.total}，與保留的 ${other} ${prior.keepLowest ? "取低" : "取高"}，${keptValue} ${globalScope.formatSignedValue(extra)} = ${keptValue + extra}` };
        result = await globalScope.TabletopResolution.chooseD20Minimum(result, trigger);
      } else if (expression && globalScope.DiceRoller?.isEnabled?.()) {
        const bonusDie = getBlessing();
        result = twice ? globalScope.DiceRoller.roll({ count: 2, keepHighest: true, sides: 20, includeModifier: true, label: name, notify: false, bonusDie,
          modifier: (modifier ?? parseRollModifier(getTabletopSaveValue(key))) - penalty + (benefit.bonus || 0) })
          : globalScope.DiceRoller.rollExpression(expression, { label: name, notify: false, bonusDie });
        if (result) result = await globalScope.TabletopResolution.chooseD20Minimum(result, trigger);
      } else {
        const total = await globalScope.AppDialog.requestNumber({
          title: name, message: (twice ? "擲 2 顆 d20 取高。" : "") + (expression || (benefit.bonus ? "請計入原豁免加值、力竭與額外 +" + benefit.bonus + "。" : "請計入原豁免加值與力竭。")),
          inputLabel: "重擲後的總值", min: -999, max: 999, trigger, allowNested: true
        });
        if (!Number.isInteger(total)) return null;
        result = { total, equation: String(total) };
      }
      if (Number.isFinite(result?.total) && current() && (defer || spendSaveReroll(benefit))) {
        if (recent) delete trigger.lastSaveRoll;
        if (!defer) globalScope.AppDialog.notify(name + "採用新結果 " + result.equation + "。");
        return result;
      }
    }
    globalScope.AppDialog.notify("無法完成重擲，未消耗次數。", { tone: "warning" });
    return null;
  }

  function isMassiveDamage(damage, maximumHp) {
    return damage.currentHp === 0 && maximumHp > 0 && damage.overflowDamage >= maximumHp;
  }

  function hasRelentlessRage() {
    return isStateActive("barbarian-rage") && hasCurrentClassFeature("barbarian-relentless-rage");
  }

  function getRelentlessRageContext(currentHp, amount) {
    if (!(currentHp > 0) || !hasRelentlessRage()) return null;
    const maximumHp = readMaximumHp();
    const damage = applyDamageState(currentHp, combatState.temporaryHp, amount);
    if (damage.currentHp !== 0 || isMassiveDamage(damage, maximumHp)) return null;
    const key = "barbarian-relentless-rage";
    const level = getClassEntry("barbarian", { blank: 0 })?.level;
    const spent = getBuiltInResourceSpent(key);
    const value = name => globalScope.evaluateClassValue?.("barbarian", name, { level });
    const dc = value("relentlessRageBaseDc") + spent * value("relentlessRageDcStep");
    const restoredHp = value("relentlessRageHitPoints");
    if (!Number.isSafeInteger(dc) || !Number.isSafeInteger(restoredHp) || restoredHp < 1) return null;
    const rerolls = getSaveRerolls().filter(item => item.available);
    return { currentHp, amount, spent, dc, restoredHp, rerolls,
      token: JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id, currentHp, combatState.temporaryHp,
        maximumHp, amount, level, spent, getTabletopSaveValue("con"), combatState.exhaustionLevel, rerolls.map(item => item.id)]) };
  }

  async function resolveRelentlessRage(context, trigger) {
    let dialog;
    const content = document.createElement("div");
    const resultText = document.createElement("p");
    resultText.setAttribute("aria-live", "polite");
    resultText.textContent = "進行 DC " + context.dc + " 體質豁免。";
    content.append(resultText);
    const roll = document.createElement("button");
    let rerolled = null;
    let prior;
    const rerollButtons = [];
    function showResult(result) {
      const passed = result.total >= context.dc;
      const total = (rerolled ? "重擲總值 " : "豁免總值 ") + result.total;
      resultText.textContent = total + (passed ? "，達到" : "，未達") + " DC " + context.dc + "。"
        + (result.equation && result.equation !== String(result.total) ? result.equation + "。" : "")
        + (rerolled ? "必須採用重擲結果。" : "")
        + "請一併計入保留的優勢／劣勢骰與其他調整。";
      dialog.setPrimaryAction(passed ? 3 : 2);
      // 已擲出豁免就不能再以「不使用」結算傷害而略過 DC 遞增。
      dialog.setActionDisabled(1, true);
      roll.disabled = true;
      // 保留的劣勢骰或桌上調整可能使已達 DC 的單骰仍然失敗。
      for (const button of rerollButtons) button.disabled = Boolean(rerolled);
      // 橫向窄高度時可能已捲到重擲按鈕，讓判定結果回到可見範圍。
      resultText.scrollIntoView({ block: "start" });
    }
    if (globalScope.DiceRoller?.isEnabled()) {
      roll.type = "button";
      roll.className = "tabletop-compact-button";
      roll.textContent = "擲體質豁免";
      roll.addEventListener("click", async () => {
        const bonus = parseRollModifier(getTabletopSaveValue("con"));
        if (bonus === null) {
          resultText.textContent = "缺少體質豁免加值，請自行判定 DC " + context.dc + " 體質豁免結果。";
          return;
        }
        const request = { label: "頑強狂暴", notify: false, bonusDie: getBlessing(), d20Kind: "self-save", d20Target: "save:con" };
        const penalty = getExhaustionEffects(combatState.exhaustionLevel).d20Penalty;
        const result = await globalScope.TabletopResolution.rollD20({ ...request, count: 1, sides: 20, includeModifier: true,
          modifier: bonus - penalty, penalty, beforeRoll: () => roll.isConnected && !roll.disabled }, roll);
        if (!Number.isFinite(result?.total)) return;
        prior = result;
        showResult(result);
      });
      content.append(roll);
    }
    for (const benefit of context.rerolls) {
      const reroll = document.createElement("button");
      rerollButtons.push(reroll);
      reroll.type = "button";
      reroll.className = "tabletop-compact-button";
      reroll.textContent = benefit.name + " · 失敗後重擲" + (benefit.bonus ? " +" + benefit.bonus : "");
      reroll.addEventListener("click", async () => {
        const result = await requestSaveReroll(benefit, { trigger: reroll, ability: "con", defer: true, prior });
        if (!result || !reroll.isConnected) return;
        rerolled = benefit;
        showResult(result);
      });
      content.append(" ", reroll);
    }
    const choice = await globalScope.AppDialog?.showContent({
      title: "頑強狂暴", trigger, allowNested: true, dismissOnBackdrop: false,
      renderContent(body, controls) { dialog = controls; body.append(content); },
      actions: [
        { label: "取消本次受傷", value: "cancel" },
        { label: "不使用豁免，HP 歸零", value: "decline" },
        { label: "確認失敗（HP 歸零）", value: "failure" },
        { label: "確認成功（HP 改為 " + context.restoredHp + "）", value: "success" }
      ]
    });
    if (!["decline", "success", "failure"].includes(choice)) return null;
    const current = getRelentlessRageContext(readCurrentHp(), context.amount);
    if (current?.token !== context.token || context.rerolls.some(item => !item.isCurrent())) {
      globalScope.AppDialog?.notify("角色狀態已變更，請重新輸入傷害。", { tone: "warning" });
      return null;
    }
    return { relentlessContext: { ...context, rerolled }, relentlessResult: choice };
  }

  function zeroHpChoices(currentHp, amount) {
    if (!(currentHp > 0)) return [];
    const damage = applyDamageState(currentHp, combatState.temporaryHp, amount);
    if (damage.currentHp !== 0) return [];
    const maximum = readMaximumHp();
    const choices = [];
    // 不需反應的能力不受失能限制。先判斷是否立即死亡，再從替代值計算實際回復量。
    if (maximum > 0 && !isMassiveDamage(damage, maximum)) {
      for (const { classId, subclassId, level } of getClassEntries({ blank: 0 })) {
        for (const feature of globalScope.getClassFeatureRules?.(classId, subclassId) || []) {
          const recovery = feature.zeroHpRecovery;
          if (!recovery || level < feature.level) continue;
          const pool = globalScope.TabletopActions?.getActionResourceState({ resourceKey: feature.resource.key });
          if (pool?.kind !== "stored" || !pool.remaining || pool.unavailable) continue;
          const start = Math.min(recovery.hitPoints, maximum);
          const healed = applyHealingState(start, maximum, recovery.healingPerLevel * level);
          choices.push({ id: feature.id, label: feature.name, pool, hp: healed.currentHp, start, restored: healed.restoredHp });
        }
      }
    }
    if (!combatState.activeStates.length || isCharacterIncapacitated()) return choices;
    for (const definition of getStateDefinitions()) {
      const rule = definition.zeroHpReaction;
      if (!rule || !isStateActive(definition.id)) continue;
      const pool = globalScope.TabletopActions?.getActionResourceState({ resourceKey: rule.resource });
      if (pool?.kind !== "stored" || !pool.remaining || pool.unavailable) continue;
      const level = getClassEntry(definition.owner.classId, { blank: 0 })?.level;
      const hp = Math.min(level, maximum ?? level);
      if (hp > 0) choices.push({ id: definition.id, label: rule.label, pool, hp, reaction: true });
    }
    return choices;
  }

  function zeroHpCost({ label, pool, reaction, start, restored }) {
    const resource = pool.label === label ? "" : pool.label;
    const cost = `${label}（消耗 1 次${resource}，${pool.remaining} → ${pool.remaining - 1}）`;
    return reaction ? "若仍可用反應動作，可在 HP 歸零前使用" + cost + "。"
      : `可使用${cost}，改為 ${start} HP，再恢復 ${restored} HP，無須動作。`;
  }

  // 防死結界不能不用。只有同時能用其他能力時，才讓玩家選這次先用哪一項。
  const isDeathWardTriggered = (currentHp, amount) => combatState.deathWardActive && currentHp > 0
    && applyDamageState(currentHp, combatState.temporaryHp, amount).currentHp === 0;

  async function chooseZeroHpEffect(choices, trigger, save, damage, deathWard) {
    const names = choices.map(item => item.label).join("或");
    if (deathWard) return globalScope.AppDialog.showContent({
      title: "即將降至 0 HP", trigger, dismissOnBackdrop: false, allowNested: true, cancelLabel: "取消本次受傷",
      message: `防死結界會把 HP 改為 1，然後結束。\n${choices.map(zeroHpCost).join("")}\n這次先用哪一項？同時發生時，由這回合的玩家或 DM 決定順序。`,
      actions: [
        { label: "用防死結界（改為 1 HP）", value: "decline", intent: "primary" },
        ...choices.map(({ label, hp, id }) => ({ label: `用${label}（改為 ${hp} HP），保留防死結界`, value: id }))
      ]
    });
    const maximumHp = readMaximumHp();
    const lethal = isMassiveDamage(damage, maximumHp);
    const warning = lethal
      ? `歸零後剩餘 ${damage.overflowDamage} 點傷害，達到最大 HP ${maximumHp}，會直接死亡，無法進行死亡豁免。`
        + (hasRelentlessRage() ? "這次無法使用頑強狂暴。" : "")
      : "";
    const prompt = save
      ? `放棄${names}後可判定頑強狂暴（DC ${save.dc}），但不能再對這次傷害使用${names}。`
      : "";
    const decline = lethal ? "直接死亡" : save ? "查看頑強狂暴" : "HP 歸零";
    return globalScope.AppDialog.showContent({
      title: "即將降至 0 HP", trigger, dismissOnBackdrop: false, allowNested: true, cancelLabel: "取消本次受傷",
      message: warning + choices.map(zeroHpCost).join("") + prompt,
      actions: [
        { label: `放棄${names}，${decline}`, value: "decline" },
        ...choices.map(({ label, hp, id }) => ({
          label: label + "（改為 " + hp + " HP）", value: id, intent: "primary"
        }))
      ]
    });
  }

  // 減傷骰、反應和結界在同一份 HP 快照建立後才扣用。專注與歸零只看最後餘額。
  async function prepareDamage(amount, options) {
    let wardCost, damageCost, note = "";
    const ward = combatState.activeStates.length && getStateDefinitions().find(state =>
      state.wardStatus?.target === "self" && state.wardStatus.remaining && isStateActive(state.id));
    if (ward) {
      const hint = options.reaction ? "抵減後再結算反應。" : damageAdjustments(amount, options).length
        ? "抵減後再套用抗性或易傷。" : options.damageNote;
      const reduction = await globalScope.TabletopStates.requestWardReduction(ward, amount, options.trigger, hint);
      if (!reduction) return null;
      amount = reduction.amount;
      wardCost = reduction.cost;
    }
    if (amount && options.reaction) {
      const reaction = await options.reaction(amount, options.trigger);
      if (reaction.canceled) return null;
      damageCost = reaction.damageCost;
      amount = reaction.amount;
    } else if (amount) {
      const choices = damageAdjustments(amount, options);
      if (choices[0]?.automatic) {
        note = choices[0].detail;
        amount = choices[0].amount;
      } else if (choices.length) {
        amount = await chooseDamageAmount(amount, choices, options);
        if (amount == null) return null;
      }
    }
    const wizard = globalScope.TabletopWizard;
    const hp = wizard?.getWard?.()?.hp || 0;
    const absorbed = Math.min(amount, hp);
    const remaining = hp - absorbed;
    if (absorbed) note += `結界吸收 ${absorbed} 點，剩 ${remaining} HP。`;
    return { amount: amount - absorbed, wardCost, damageCost, note, absorbed, remaining,
      current: () => (!wardCost || wardCost.current()) && (wizard?.getWard?.()?.hp || 0) === hp };
  }

  async function applyLifeOperation(operation, amount, options = {}) {
    if (!["damage", "heal"].includes(operation)) return { ok: false, message: "無法執行這項 HP 操作。" };
    // 聖療可只解除狀態。池、勾選狀態和 HP 共用同一份復原紀錄。
    const onlyConditions = operation === "heal" && amount === 0 && (options.endConditions || options.poolCost?.endConditions)?.length;
    if (!onlyConditions && (!Number.isSafeInteger(amount) || amount <= 0)) return { ok: false, message: "請輸入大於 0 的整數。" };
    const currentHp = readCurrentHp();
    if (currentHp === null && !onlyConditions) {
      return { ok: false, reason: "missing-current-hp", message: "請先在角色卡填入目前 HP。" };
    }
    const initial = combatState;
    const defense = operation === "damage" ? await prepareDamage(amount, options) : null;
    if (operation === "damage") {
      if (!defense || initial !== combatState || currentHp !== readCurrentHp()) return { ok: false, canceled: true };
      amount = defense.amount;
      if (!amount && !defense.wardCost && !defense.damageCost && !defense.absorbed) {
        announce(defense.note || "這次不受傷害。");
        return { ok: true, damage: 0, defenseNote: defense.note };
      }
    }
    // 防死結界讓 HP 不會降到 0，不必再判定頑強狂暴。
    const deathWard = operation === "damage" && isDeathWardTriggered(currentHp, amount);
    const context = operation === "damage" && !deathWard ? getRelentlessRageContext(currentHp, amount) : null;
    const choices = operation === "damage" ? zeroHpChoices(currentHp, amount) : [];
    const commit = outcome => {
      if (defense && !defense.current()) {
        globalScope.AppDialog.notify("防禦狀態已變更，請重新輸入傷害。", { tone: "warning" });
        return { ok: false, canceled: true };
      }
      const result = commitLifeOperationWithTween(operation, amount, currentHp, { ...outcome, defense });
      return result.ok && defense ? { ...result, damage: amount, defenseNote: defense.note } : result;
    };
    if (operation === "damage" && !amount) return commit({});
    if (choices.length) {
      const key = () => JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id, getLifeStatus(), combatState.deathWardActive, zeroHpChoices(readCurrentHp(), amount),
        getRelentlessRageContext(readCurrentHp(), amount)?.token]);
      const expected = key();
      const damage = applyDamageState(currentHp, combatState.temporaryHp, amount);
      const choice = await chooseZeroHpEffect(choices, options.trigger, context, damage, deathWard);
      if (!choice) return { ok: false, canceled: true };
      if (initial !== combatState || key() !== expected) {
        globalScope.AppDialog.notify("角色狀態已變更，請重新輸入傷害。", { tone: "warning" });
        return { ok: false, canceled: true };
      }
      const zeroHpEffect = choices.find(item => item.id === choice);
      if (zeroHpEffect) return commit({ zeroHpEffect });
    }
    // 歸零替代效果已處理完畢，豁免與重擲只決定這次豁免的結果。
    const outcome = context ? await resolveRelentlessRage(context, options.trigger) : null;
    if (context && (!outcome || initial !== combatState)) return { ok: false, canceled: true };
    return commit(outcome || { poolCost: options.poolCost, endConditions: options.endConditions });
  }

  // 律令醫療這類法術不擲骰，直接補滿 HP 並解除指定狀態，兩者共用一份復原紀錄。
  async function restoreAllHitPoints(endConditions = []) {
    const { currentHp, maximumHp } = getLifeStatus();
    if (currentHp === null || !(maximumHp > 0)) return { ok: false, message: "請先填寫目前與最大 HP。" };
    const keys = endConditions.filter(key => combatState.activeConditions.includes(key));
    const ended = getRemovableConditions(keys);
    const amount = Math.max(0, maximumHp - currentHp);
    const result = amount || keys.length ? await applyLifeOperation("heal", amount, { endConditions: keys }) : { ok: true };
    return { ...result, ended, currentHp, maximumHp };
  }

  // 命中、反應等結算已詢問過的狀態。等玩家確認結果後，一次寫入對象、次數和復原點。
  function commitStateUse(id, changes, cost, related, undo) {
    const definitions = getStateDefinitions();
    const records = [...combatState.activeStates];
    function apply(key, patch) {
      const definition = definitions.find(item => item.id === key);
      const index = records.findIndex(item => item.id === key);
      if (!definition || definition.derived || definition.concentration || definition.grantedSpell
          || definition.start?.resource || (index < 0 && !getStateStartDetails(key).ok)) return false;
      if (!patch) {
        if (index < 0 || (cost && key === id)) return false;
        records.splice(index, 1);
      } else {
        const next = { ...records[index], ...patch, id: key };
        if (!isValidActiveStates([next])) return false;
        // 保留其他狀態的物件身分，讓正在進行中的同一筆結算仍能辨識來源。
        records[index < 0 ? records.length : index] = normalizeActiveStates([next])[0];
      }
      return true;
    }
    if (!apply(id, changes) || related?.some(item => !apply(item.id, item.changes)) || !isValidActiveStates(records)) return false;
    // 本次施法或攻擊結算引發的狀態變更，沿用同一筆復原。
    const snapshot = undo && undo === undoSnapshot ? undo : createLifeSnapshot();
    if (cost && !payExpectedCost(snapshot, cost)) return false;
    snapshot.stateLabel = definitions.find(item => item.id === id).label;
    undoSnapshot = snapshot;
    combatState.activeStates = records;
    markStateChanged();
    return true;
  }

  function payExpectedCost(snapshot, { key, maximum, spent, count = 1 }) {
    const pool = globalScope.TabletopActions.getActionResourceState({ resourceKey: key });
    return pool?.maximum === maximum && getBuiltInResourceSpent(key) === spent && spendLifeResource(snapshot, key, count);
  }

  // 先確認擲骰結果，再扣資源。若同時恢復另一個能力，兩項共用一次復原。
  function commitResourceUse(cost, label, refill) {
    if (refill) {
      const pool = globalScope.TabletopActions.getActionResourceState({ resourceKey: refill.key });
      if (pool?.kind !== "stored" || pool.maximum !== refill.maximum || refill.key === cost.key ||
          !refill.spent || getBuiltInResourceSpent(refill.key) !== refill.spent) return false;
    }
    const snapshot = createLifeSnapshot();
    if (!payExpectedCost(snapshot, cost)) return false;
    if (refill) {
      setBuiltInResourceSpent(refill.key, 0, refill.maximum, { silent: true });
      snapshot.poolRefill = { ...refill };
    }
    snapshot.stateLabel = label;
    undoSnapshot = snapshot;
    markStateChanged();
    return true;
  }

  function spendLifeResource(snapshot, key, count) {
    const pool = globalScope.TabletopActions?.getActionResourceState({ resourceKey: key });
    if (pool?.kind !== "stored" || !Number.isSafeInteger(count) || count < 1 || count > pool.remaining) return false;
    const before = getBuiltInResourceSpent(key);
    if (!setBuiltInResourceSpent(key, before + count, pool.maximum, { silent: true })) return false;
    (snapshot.poolCosts ||= []).push({ key, before, count });
    return true;
  }

  function commitLifeOperation(operation, amount, currentHp, { relentlessContext, relentlessResult, poolCost, zeroHpEffect, endConditions, defense }) {
    const previousUndo = undoSnapshot;
    undoSnapshot =
      createLifeSnapshot();

    if (operation === "damage") {
      // 要擲的體質豁免列在專注卡上，訊息只說這次受傷的結果。
      const reportDamage = message => markStateChanged(trackConcentrationDamage(defense.note + message, amount), { attention: true });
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

      const costKey = zeroHpEffect?.pool.key || relentlessContext?.rerolled?.resourceKey;
      // 同一筆受傷可能也會消耗歸零替代或重擲次數。兩筆一起扣、一起復原。
      const beforeCosts = combatState.builtInResourceUsage;
      const { damageCost, wardCost, absorbed, remaining } = defense;
      if ([damageCost, costKey].some(key => key && !spendLifeResource(undoSnapshot, key, 1))) {
        combatState.builtInResourceUsage = beforeCosts;
        undoSnapshot = previousUndo;
        return { ok: false, message: "無法消耗能力所需的資源，請重新輸入傷害。" };
      }
      if (wardCost || absorbed) {
        // updateActiveStateRecord 會連復原快照一起更新。此處只寫這次受傷的結果。
        combatState.activeStates = combatState.activeStates.map(record => {
          if (record.id === wardCost?.id) return { ...record, used: { ...record.used, ward: wardCost.spent } };
          if (absorbed && record.id === globalScope.TabletopWizard.wardId) {
            return { ...record, choices: { ...record.choices, hp: "hp-" + remaining } };
          }
          return record;
        });
      }
      if (!amount) {
        markStateChanged(defense.note || "已減免全部傷害。");
        return { ok: true };
      }
      combatState.temporaryHp = result.temporaryHp;
      if (zeroHpEffect) {
        setCurrentHp(zeroHpEffect.hp);
        reportDamage(`已使用${zeroHpEffect.label}，目前 HP 是 ${zeroHpEffect.hp}。`);
        return { ok: true };
      }
      // 不會降到 0，因此也不判定大量傷害即死。
      if (combatState.deathWardActive && currentHp > 0 && result.currentHp === 0) {
        const { name, zeroHpReplacement } = globalScope.SpellCatalog.getPersistentEffect("death-ward");
        undoSnapshot.deathWard = true;
        combatState.deathWardActive = false;
        setCurrentHp(zeroHpReplacement);
        const message = `${name}生效：HP 沒有降到 0，改為 ${zeroHpReplacement}。${name}已結束。`;
        reportDamage(message);
        globalScope.AppDialog?.notify(message, { tone: "success" });
        return { ok: true };
      }

      // 只有實際使用才提高下次 DC。放棄豁免仍要結算傷害，取消則不進入結算。
      if (relentlessResult === "success" || relentlessResult === "failure") {
        const benefit = relentlessContext.rerolled;
        if (benefit?.state && !benefit.rule.reaction) {
          const record = combatState.activeStates.find(item => item.id === benefit.state);
          record.used = { ...record.used, [benefit.id]: 1 };
        }
        undoSnapshot.relentlessRageSpent = relentlessContext.spent;
        combatState.builtInResourceUsage["barbarian-relentless-rage"] = relentlessContext.spent + 1;
      }
      if (relentlessResult === "success") {
        setCurrentHp(relentlessContext.restoredHp);
        markStateChanged(defense.note + `頑強狂暴成功，目前 HP 是 ${relentlessContext.restoredHp}，狂暴持續。`);
        return { ok: true };
      }

      setCurrentHp(
        result.currentHp
      );

      if (wasSacrificed) {
        reportDamage(`${HEROIC_SACRIFICE_LABEL}；本次傷害僅更新臨時 HP 記錄。`);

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

          reportDamage(`HP 為 0 時受到 ${amount} 點傷害，達到最大 HP ${maximumHp}；${HEROIC_SACRIFICE_LABEL}。`);

          return { ok: true };
        }

        const failureResult =
          addDeathSaveFailures(1);

        if (
          failureResult.heroicSacrifice
        ) {
          reportDamage(`HP 為 0 時受到傷害，死亡豁免失敗 +1；累積 3 次失敗，${HEROIC_SACRIFICE_LABEL}。`);
        } else if (wasStable) {
          reportDamage(`穩定狀態已解除；死亡豁免失敗 +1，目前 ${failureResult.total}/3。`);
        } else {
          reportDamage(`HP 為 0 時受到傷害；死亡豁免失敗 +1，目前 ${failureResult.total}/3。`);
        }

        return { ok: true };
      }

      if (result.currentHp === 0) {
        clearDeathSaves();
        enterDeathSaveCondition();

        if (isMassiveDamage(result, maximumHp)) {
          markHeroicSacrifice({
            forceHpZero: true
          });

          reportDamage(`受到 ${amount} 點傷害，降至 0 HP 後仍剩餘 ${result.overflowDamage} 點傷害，達到最大 HP ${maximumHp}；${HEROIC_SACRIFICE_LABEL}。`);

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

        reportDamage(`受到 ${amount} 點傷害${temporaryHpNote}，目前 HP 降至 0；角色昏迷、倒地且失能，並開始死亡豁免${maximumHpNote}。`);

        return { ok: true };
      }

      const temporaryHpNote = result.temporaryHpLost > 0
        ? `，臨時 HP 扣除 ${result.temporaryHpLost}`
        : "";

      reportDamage(`受到 ${amount} 點傷害${temporaryHpNote}。`);

      return { ok: true };
    }

    const maximumHp =
      readMaximumHp();

    if (amount > 0 && (maximumHp === null || maximumHp <= 0)) {
      undoSnapshot = previousUndo;
      renderHealth();
      return { ok: false, message: "請先設定有效的最大 HP。" };
    }

    const keys = endConditions || poolCost?.endConditions;
    const next = keys?.length && normalizeActiveConditions(combatState.activeConditions.filter(key => !keys.includes(key)));
    if (next && (getRemovableConditions(keys).length !== keys.length || next.some(key => keys.includes(key)))) {
      undoSnapshot = previousUndo;
      return { ok: false, message: "狀態已變更，這次沒有消耗資源。" };
    }
    if (poolCost && !spendLifeResource(undoSnapshot, poolCost.key, poolCost.count)) {
      undoSnapshot = previousUndo;
      return { ok: false, message: "資源不足，這次沒有消耗資源。" };
    }
    // 調息歸元在同一次操作補滿另一個資源池，復原時退回原本的用量。
    if (poolCost?.refill) {
      const { key, maximum } = poolCost.refill;
      const spent = getBuiltInResourceSpent(key);
      setBuiltInResourceSpent(key, 0, maximum, { silent: true });
      undoSnapshot.poolRefill = { key, spent, maximum };
    }
    if (next) updateActiveConditions(next);
    if (amount === 0) {
      markStateChanged();
      return { ok: true };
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
        if (poolCost?.stand) removeActiveCondition("prone");
      }
    }

    markStateChanged(
      currentHp === 0 && result.currentHp > 0
        ? `獲得治療 ${result.restoredHp} 點；${getRevivedConditionMessage()}`
        : `獲得治療 ${result.restoredHp} 點。`
    );
    return { ok: true };
  }

  function grantTemporaryHitPoints(amount, { sourceLabel = "", replace = false } = {}) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return Object.freeze({ ok: false, reason: "invalid-amount" });
    }
    const previousTemporaryHp = combatState.temporaryHp;
    const replaceHp = replace ? prepareTemporaryHpReplacement() : undefined;
    if (replaceHp === null) return Object.freeze({ ok: false, reason: "state-full" });
    const temporaryHp = replace ? amount : Math.max(previousTemporaryHp, amount);
    undoSnapshot = createLifeSnapshot();
    replaceHp?.();
    combatState.temporaryHp = temporaryHp;
    markStateChanged(`${sourceLabel}臨時 HP 已設為 ${temporaryHp}${replace ? "" : "（與既有值取較高者，不相加）"}。`);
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
    combatState.companion = snapshot.companion;
    if (snapshot.spentSlot) recoverSpellSlot(snapshot.spentSlot);
    for (const { key, count } of snapshot.poolCosts || []) {
      const spent = getBuiltInResourceSpent(key);
      if (spent > count) combatState.builtInResourceUsage[key] = spent - count;
      else delete combatState.builtInResourceUsage[key];
    }
    if (snapshot.poolRefill) {
      const { key, spent, maximum } = snapshot.poolRefill;
      setBuiltInResourceSpent(key, Math.min(maximum, getBuiltInResourceSpent(key) + spent), maximum, { silent: true });
    }
    if (snapshot.polymorphConcentration) setConcentrationSpellId("polymorph", "", { silent: true });
    if (snapshot.stateConcentration && !combatState.concentrationSpellId) {
      setConcentrationSpellId("state:" + snapshot.stateConcentration, "", { silent: true });
    }
    if (snapshot.relentlessRageSpent !== undefined) {
      const key = "barbarian-relentless-rage";
      if (snapshot.relentlessRageSpent > 0) combatState.builtInResourceUsage[key] = snapshot.relentlessRageSpent;
      else delete combatState.builtInResourceUsage[key];
    }

    if (snapshot.exhaustionLevel !== undefined) combatState.exhaustionLevel = snapshot.exhaustionLevel;
    if (snapshot.aidBonus !== undefined) combatState.aidBonus = snapshot.aidBonus;
    if (snapshot.deathWard) combatState.deathWardActive = true;

    combatState.deathSaveSuccesses =
      snapshot.deathSaveSuccesses;

    combatState.deathSaveFailures =
      snapshot.deathSaveFailures;

    combatState.deathSaveStable =
      snapshot.deathSaveStable;

    combatState.heroicSacrifice =
      snapshot.heroicSacrifice;

    updateActiveConditions(snapshot.activeConditions);
    if (snapshot.concentration && !combatState.concentrationSpellId) {
      setConcentrationSpellId(snapshot.concentration.spellId, "", { silent: true, cast: snapshot.concentration.cast });
    }

    if (snapshot.concentrationSaves) restoreConcentrationSaves(snapshot.concentrationSaves);

    setCurrentHp(
      snapshot.currentHp
    );

    const currentHpLabel =
      snapshot.currentHp === null
        ? "未填"
        : snapshot.currentHp;

    markStateChanged(
      snapshot.stateLabel ? "已復原" + snapshot.stateLabel + "。" :
      snapshot.companionChanged ? "已復原夥伴的操作。" : `已復原上一筆生命值操作：目前 HP ${currentHpLabel}，臨時 HP ${snapshot.temporaryHp}。`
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
        `死亡豁免累積 3 次失敗：${HEROIC_SACRIFICE_LABEL}。`, { attention: true }
      );

      return;
    }

    const kindLabel =
      kind === "success"
        ? "成功"
        : "失敗";

    markStateChanged(
      `死亡豁免${kindLabel}已記錄 ${combatState[stateKey]} 格。`, { attention: kind === "failure" }
    );
  }

  // 死亡豁免不綁定屬性。「所有豁免」的熟練仍適用，多個來源也只加一次。
  // 原骰下限另外合併效果來源的 deathSaveMinimum（getActiveEffectNumbers()），取最大；來源寫最大的那幾個。
  // rollMode 合併所有來源後才判斷「抗拒死亡」能否擲兩顆取高。
  function getDeathSaveModifiers() {
    const effects = getMagicEffects();
    const proficiency = globalScope.getActiveClassGrants?.().find(item => item.grants.allSaves);
    const bonusSources = (effects?.sources || []).filter(source => source.saves).map(source => source.label);
    let bonus = Number.isSafeInteger(effects?.saves) ? effects.saves : 0;
    const penalty = getExhaustionEffects(combatState.exhaustionLevel).d20Penalty;
    if (penalty) {
      bonus -= penalty;
      bonusSources.push("力竭");
    }
    if (proficiency) {
      bonus += globalScope.getProficiencyBonus(effects || undefined);
      bonusSources.unshift(proficiency.feature.name);
    }
    const candidates = [
      ...(effects?.deathSave?.minimum ? [{ value: effects.deathSave.minimum, sources: [...effects.deathSave.sources] }] : []),
      ...(globalScope.getActiveEffectNumbers?.("deathSaveMinimum", getEffectSources([])) || []).map(item => ({ value: item.value, sources: [item.label] }))
    ];
    const minimum = candidates.reduce((best, item) => Math.max(best, item.value), 0);
    return {
      bonus,
      bonusSources,
      minimum,
      minimumSources: [...new Set(candidates.filter(item => item.value === minimum).flatMap(item => item.sources))],
      defyDeath: hasCurrentClassFeature("fighter-survivor"),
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

  // 在寫入成敗（含第三次失敗）前決定是否重擲。優劣勢只能換一顆，保留另一顆再取高或取低。
  async function resolveDeathSaveRoll(result, modifiers, trigger) {
    const roll = result.keptValue ?? result.values[0];
    const low = result.keepLowest === true;
    const evaluation = evaluateDeathSaveRoll(roll, modifiers);
    if (evaluation.outcome !== "failure") return recordDeathSaveRoll(roll, modifiers);
    const luck = getStrokeOfLuck();
    // 不屈要戰士 9 級，千錘百鍊要武僧 14 級，兼職不會同時取得。
    const [benefit] = getClassSaveRerolls();
    if (!luck && !benefit) return recordDeathSaveRoll(roll, modifiers);
    const initial = combatState;
    const { deathSaveSuccesses, deathSaveFailures } = initial;
    const choice = luck ? await globalScope.AppDialog.requestDecision({
      title: "逢凶化吉", trigger, cancelLabel: "保留失敗", confirmLabel: "改為 20，恢復 1 HP", dismissOnBackdrop: false,
      message: `死亡豁免擲出 ${formatDeathSaveRoll(evaluation, modifiers)}，失敗。可消耗 1 次逢凶化吉，將原骰改為 20。`
    }) : await globalScope.AppDialog.showContent({
      title: benefit.name, trigger, cancelLabel: "保留失敗", dismissOnBackdrop: false,
      message: `死亡豁免失敗。${benefit.summary}${benefit.bonus ? `本次豁免額外 +${benefit.bonus}。` : ""}`
        + (result.values.length > 1 ? "重擲一顆後與保留的骰子" + (low ? "取低。" : "取高。") : ""),
      actions: result.values.map((value, index) => ({
        label: result.values.length > 1 ? `重擲第 ${index + 1} 顆（${value}）` : `重擲（${value}）`,
        value: String(index)
      }))
    });
    if (initial !== combatState || readCurrentHp() !== 0 || combatState.deathSaveStable || combatState.heroicSacrifice
      || combatState.deathSaveSuccesses !== deathSaveSuccesses || combatState.deathSaveFailures !== deathSaveFailures
      || JSON.stringify(getDeathSaveModifiers()) !== JSON.stringify(modifiers)) return;
    if (luck) {
      if (!choice || !getStrokeOfLuck()) return recordDeathSaveRoll(roll, modifiers);
      const replacement = recordDeathSaveRoll(20, modifiers, luck.resourceKey);
      if (replacement.applied) globalScope.DiceRoller.recordFixedResult(replacement.evaluation.total, "逢凶化吉・死亡豁免（原骰改為 20）");
      return replacement;
    }
    if (choice == null || !Object.hasOwn(result.values, choice) || !benefit.isCurrent()) {
      return recordDeathSaveRoll(roll, modifiers);
    }
    const reroll = globalScope.DiceRoller.rollExpression("1d20", { label: benefit.name + "・死亡豁免", notify: false });
    if (!reroll) return recordDeathSaveRoll(roll, modifiers);
    const other = result.values[1 - Number(choice)] || 0;
    const kept = low && other ? Math.min(reroll.total, other) : Math.max(reroll.total, other);
    const total = { ...modifiers, bonus: modifiers.bonus + (benefit.bonus || 0) };
    const replacement = recordDeathSaveRoll(kept, total, benefit.resourceKey);
    if (replacement.applied) {
      // 原本那次失敗的骰點訊息已經不算數，換成重擲的結果。
      const { outcome } = replacement.evaluation;
      globalScope.AppDialog.dismissToasts({ variant: "dice-roll" });
      globalScope.AppDialog.notify(`${benefit.name}：重擲 ${other ? `${reroll.total}，和 ${other} ${low ? "取低" : "取高"}，` : ""}`
        + `${formatDeathSaveRoll(replacement.evaluation, total)}，${{ revive: "恢復 1 HP", success: "成功" }[outcome] || "失敗"}。`,
        outcome === "failure" ? { tone: "warning" } : { tone: "success" });
    }
    return replacement;
  }

  function recordDeathSaveRoll(roll, modifiers = getDeathSaveModifiers(), costKey = "") {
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

    if (evaluation.outcome === "revive") {
      const maximumHp =
        readMaximumHp();

      if (
        maximumHp !== null
        && maximumHp <= 0
      ) {
        return Object.freeze({
          applied: false,
          reason:
            "invalid-maximum-hp",
          evaluation,
          state: collectState()
        });
      }
    }
    const snapshot = createLifeSnapshot();
    if (costKey && !spendLifeResource(snapshot, costKey, 1)) {
      return Object.freeze({ applied: false, reason: "resource-unavailable", evaluation, state: collectState() });
    }
    undoSnapshot = snapshot;
    if (evaluation.outcome === "revive") {
      setCurrentHp(1);

      clearCriticalLifeState();
      reviveFromZeroHpCondition();

      markStateChanged(
        `死亡豁免擲出 ${evaluation.roll}${evaluation.roll === 20 ? "" : "（抗拒死亡）"}：恢復 1 HP，死亡豁免、穩定與英勇犧牲狀態已清除；${getRevivedConditionMessage()}`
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
        `死亡豁免${failureLabel}；累積 3 次失敗，${HEROIC_SACRIFICE_LABEL}。`, { attention: true }
      );
    } else {
      const failureLabel =
        evaluation.die === 1
          ? "擲出 1：失敗 +2"
          : `擲出 ${rollText}：失敗 +1`;

      markStateChanged(
        `死亡豁免${failureLabel}，目前失敗 ${combatState.deathSaveFailures}/3。`, { attention: true }
      );
    }

    return Object.freeze({
      applied: true,
      evaluation,
      state: collectState()
    });
  }

  function renderGlance() {
    if (!elements.glance || elements.quick.hidden) return;
    const { currentHp, maximumHp, temporaryHp } = getLifeStatus();
    const hp = `HP ${currentHp ?? "—"}／${maximumHp ?? "—"}`;
    const ac = `AC ${elements.ac.textContent}`;
    const active = getActiveStateIds();
    const status = [
      temporaryHp ? `臨時 HP ${temporaryHp}` : "",
      getConcentrationSaves().length ? "待擲體質豁免" : getConcentrationSpellId() ? "專注中" : "",
      ...Array.from(elements.activeConditions.querySelectorAll("button"), button => button.textContent),
      ...(active.length ? getStateDefinitions().filter(state => active.includes(state.id)).map(state => state.activeLabel) : [])
    ].filter(Boolean).join("、");
    elements.glanceHp.textContent = hp;
    elements.glanceAc.textContent = ac;
    elements.glanceAc.classList.toggle("tabletop-stat--spell-effect", Boolean(elements.ac.querySelector(".tabletop-stat--spell-effect")));
    elements.glanceStatus.textContent = status || "生命與狀態";
    elements.glance.setAttribute("aria-label", [hp, ac, status, "查看與調整生命值及狀態"].filter(Boolean).join("，"));
  }

  function fitQuickVitals() {
    const { glance, quick } = elements;
    if (glance.getAttribute("aria-expanded") !== "true") return;
    quick.style.setProperty("--glance-bottom", `${glance.getBoundingClientRect().bottom}px`);
  }

  // 總覽與跨頁浮窗共用生命值表單，換頁、旋轉或展開時不重建輸入內容。
  function arrangeVitals(expand = false) {
    const { vitals, quick, glance, overview } = elements;
    if (!vitals) return;
    const showGlance = currentMode === "tabletop" && currentPanel !== "overview";
    const opened = showGlance && expand;
    const target = opened ? quick : overview;
    quick.hidden = !showGlance;
    glance.setAttribute("aria-expanded", String(opened));
    document.documentElement.classList.toggle("tabletop-has-glance", showGlance);
    document.documentElement.classList.toggle("tabletop-has-resource-tabs", showGlance && currentPanel === "resources");
    if (vitals.parentElement !== target) {
      const focus = vitals.contains(document.activeElement) ? document.activeElement : null;
      if (opened) quick.append(vitals);
      else overview.prepend(vitals);
      if (focus) (showGlance && !opened ? glance : focus).focus({ preventScroll: true });
      if (opened && currentPanel !== "spells") globalScope.TabletopSpells?.refresh();
    }
    renderGlance();
    if (opened) fitQuickVitals();
  }

  function bindVitals() {
    const glance = document.getElementById("tabletop-glance");
    if (!glance) return;
    Object.assign(elements, {
      glance, quick: glance.parentElement,
      glanceHp: document.getElementById("tabletop-glance-hp"),
      glanceAc: document.getElementById("tabletop-glance-ac"),
      glanceStatus: document.getElementById("tabletop-glance-status"),
      vitals: document.getElementById("tabletop-vitals"),
      overview: document.getElementById("tabletop-panel-overview")
    });
    const expanded = () => glance.getAttribute("aria-expanded") === "true";
    glance.addEventListener("click", () => arrangeVitals(!expanded()));
    elements.quick.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || !expanded()
        || event.target.closest('[role="dialog"]')) return;
      event.preventDefault();
      arrangeVitals();
      glance.focus({ preventScroll: true });
    });
    const close = event => {
      if (expanded() && event.target.closest(".tabletop-sheet, .tabletop-summary, .tabs-shell, .site-footer")) arrangeVitals();
    };
    document.addEventListener("click", close);
    document.addEventListener("focusin", close);
    globalScope.addEventListener("resize", fitQuickVitals);
    // 字級放大時，固定列的實際高度也要算進次分頁的位置與焦點捲動餘裕。
    if (globalScope.ResizeObserver) {
      const observer = new globalScope.ResizeObserver(entries => {
        for (const { target } of entries) {
          const height = target.getBoundingClientRect().height;
          if (!height) continue;
          const key = target === glance ? "--tabletop-glance-height" : "--tabletop-resource-tabs-height";
          document.documentElement.style.setProperty(key, `${height}px`);
        }
        fitQuickVitals();
      });
      observer.observe(glance);
      const resourceTabs = document.querySelector(".tabletop-resource-tabs");
      if (resourceTabs) observer.observe(resourceTabs);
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
    arrangeVitals();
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

    arrangeVitals();
    if (modeChanged) {
      // 跑團頁沿用原本的擲骰按鈕，放在分頁左側，讓焦點順序跟著畫面走。
      const dice = document.getElementById("dice-roller-fab");
      const anchor = document.querySelector(nextMode === "tabletop" ? ".tabletop-primary-tabs" : "#dice-roller-modal");
      if (dice && anchor) anchor.before(dice);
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

    elements.conditionForm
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
    document.addEventListener("inventory:change", () => {
      // 卸下裝備後立即結束該件物品的效果，避免下一次存檔或攻擊仍取得隱形。
      if (!restoringState && !(typeof characterStateLoadDepth !== "undefined" && characterStateLoadDepth)
        && combatState.activeStates.some(record => record.id.startsWith("item:"))) synchronizeCharacterState();
      scheduleRender();
    });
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
    bindVitals();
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

  // applyState 會替換整份戰鬥狀態。各模組每次操作都讀目前的物件，復原快照也只由這裡持有。
  const session = {
    get combatState() { return combatState; },
    get undoSnapshot() { return undoSnapshot; },
    set undoSnapshot(value) { undoSnapshot = value; },
    get restoringState() { return restoringState; },
    get onboardingKeyStatPreview() { return onboardingKeyStatPreview; },
    get onboardingSkillPreview() { return onboardingSkillPreview; }
  };

  const {
    normalizeCustomResources, normalizeBuiltInResourceUsage, getCanonicalSpellSlotGroups,
    getCanonicalPactSlotGroup, dispatchCanonicalCastUpdate, spendCastControl, normalizeCreatedSpellSlots,
    getCreatedSpellSlots, getCastSlotGroups, setCreatedSpellSlotUsed, getFontOfMagicContext,
    convertSpellSlotToPoints, createSpellSlotFromPoints, getBuiltInResourceSpent, setBuiltInResourceSpent,
    clearUserRaceResourceUsage, getCustomResources, getPermanentSpellSlotChoices, getActionSpellSlotChoices, getSpentSpellSlots, recoverSpellSlot,
    spendActionSpellSlot, addCustomResource, updateCustomResource, setCustomResourceCurrent,
    removeCustomResource
  } = createTabletopResourcePools(globalScope, session, {
    toBoundedInteger, toNonNegativeInteger, stableKeyHash, getRestContext, markStateChanged
  });

  const {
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
  } = createTabletopEffects(globalScope, session, {
    toBoundedInteger, stableKeyHash, dispatchCanonicalCastUpdate, normalizeDroppedHands, readAbilityScore,
    getMagicEffects, isWildShapeCastingBlocked, getDruidForm, getDruidContext, getShapeCastingBlocker,
    getShapeEquipment, getShapeForm, markStateChanged, getClassEntries, getClassEntry, isWearingHeavyArmor,
    isCharacterIncapacitated, readCurrentHp, getBuiltInResourceSpent, setBuiltInResourceSpent,
    endAid: () => withHpTween(endAid)(),
    calculateConcentrationSaveDc, appendConcentrationSaveReminder, ignoresConcentrationDamage
  });

  const {
    getRestOptionGroups, getHitDiceContext, spendHitDice, getDivineInterventionLockout, commitRest
  } = createTabletopRest(globalScope, session, {
    dispatchCanonicalCastUpdate, forgetRemovedCraftedHands, getEffectSources, removeStateRecord,
    getStatesEndingAtRest, getBuiltInResourceSpent, getRestContext, getCraftingPreview, getAlchemyContext,
    applyArmorMode, notifyArmorModeChange, readAbilityScore, getShapeForm, readCurrentHp, readMaximumHp,
    setCurrentHp, markStateChanged, getClassEntries, handleHpSourceChange
  });

  const {
    buildSpellCastOptions, getFiendishVigorCastLevel, getSpellCastOptions, getFreeCastSpellEntries, getStateSpellEntry, getStateChoiceSpellEntries, formatFreeSpellCastCost,
    validateSpellCastSelection, commitSpellCastResource
  } = createTabletopCasting(globalScope, {
    getCanonicalPactSlotGroup, dispatchCanonicalCastUpdate, spendCastControl, getCastSlotGroups,
    getCastingBlocker, getBuiltInResourceSpent, setBuiltInResourceSpent, getCustomResources, getRestContext,
    setCustomResourceCurrent, getClassEntries, getClassEntry, getStateDefinitions, getStateStartDetails, getActiveStateChoices,
    startState, isStateActive, isCharacterIncapacitated, commitGrantedSpellState, getDivineInterventionLockout
  });

  const {
    createDefenseSummaryItem, getHintGroupKey, getTabletopRollModes, getConcentrationRollModeEntry,
    hasCompleteSkillData, renderSheetCharacterName, renderSummary, renderKeyStats, withHpTween,
    renderHealth, renderConditions, renderDroppedHands, renderDeathSaves, cacheElements
  } = createTabletopDisplay(globalScope, session, {
    ABILITY_KEYS, HEROIC_SACRIFICE_LABEL, getExhaustionEffects, elements, getTrackableStatusData, getEffectiveConditionKeys,
    getDroppedHandLabels, getEffectSources, mageArmorRule, barkskinRule, longstriderRule,
    getMageArmorEffect, PERSISTENT_SPELL_EFFECTS, renderDyingRescueActions, getAbilityEffect,
    PHYSICAL_ABILITIES, getMagicEffects, getShapeForm, getMagicMovementText, appendMovementLine,
    getDruidSpeedText, getDruidFormMarks, getDruidFormName, getShapeArmorClassBreakdown, getStateStatKeys, getStateStatLabels,
    getDruidEffectiveValue, readAbilityModifier, readCurrentHp, readMaximumHp, getReadOnlySourceValue, parseRollModifier,
    getTabletopSaveValue, getSkillTraining, getDefenseEntries, getDefenseFeatures, getOverviewRuleEntries, getSpellRuleEntries,
    getConditionRuleEntries, pickUpDroppedHands, dismissDroppedHands, getDeathSaveModifiers,
    resolveDeathSaveRoll
  });

  const {
    renderModalDescription, showConditionDescription, populateConditionOptions, openConditionModal,
    closeConditionModal, handleConditionModalSubmit, handleConditionModalKeydown
  } = createTabletopConditionDialog(globalScope, session, {
    HEROIC_SACRIFICE_LABEL, getExhaustionEffects, elements, getConditionData, getHazardData, getStateConditions, getEffectiveConditionKeys,
    getTrackableStatusData, updateActiveConditions, addActiveCondition, removeActiveCondition,
    getDruidEffectiveValue, readIntegerInput, markHeroicSacrifice, markStateChanged, parseOperationAmount,
    getReadOnlySourceValue, parseRollModifier, getTabletopSaveValue
  });

  const commitLifeOperationWithTween = withHpTween(commitLifeOperation);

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
    applyAid: withHpTween(applyAid),
    getConcentrationSaves, settleConcentrationSave, describeConcentrationSave, setDeathWardActive, getStopNote, getSelfSpellEffects, getSelfSpellNote, getTurnTemporaryHp, isSpellOnSelf, getBlessing,
    // 免專注施放時，把「自己是目標」記在這次啟動的狀態上。
    markStateOnSelf: id => updateActiveStateRecord(id, { choices: { ...getActiveStateRecord(id)?.choices, [EFFECT_TARGET]: "self" } }),
    getSpellCastOptions,
    getFreeCastSpellEntries,
    getStateSpellEntry,
    getStateChoiceSpellEntries,
    formatFreeSpellCastCost,
    getBlessedHealerEntry,
    getAttackCounts, getClassHintEntries, getWeaponHintEntries, getCastSlotHintEntries, getRestHints,
    getConditionRuleEntries, getStateConditions, isInvisible, remainingInvisibility, endInvisibleSpell, endOffensiveInvisibility,
    getConditionNames, getRemovableConditions, spendToEndConditions, endOwnConditions, restoreAllHitPoints,
    getUndoToken: () => undoSnapshot,
    getCompanion: () => copyCompanion(combatState.companion),
    isDeceased: () => combatState.heroicSacrifice,
    setCompanion, commitStateUse, commitResourceUse,
    createRuleSummaryItem: createDefenseSummaryItem,
    getCanonicalSpellSlotGroups,
    getCanonicalPactSlotGroup,
    getActionSpellSlotChoices,
    spendActionSpellSlot, getSpentSpellSlots, recoverSpellSlot,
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
    getTabletopSaveValue, getSpellResistance, applyHitReaction, getEffectiveConditionKeys, getD20Penalty: () => getExhaustionEffects(combatState.exhaustionLevel).d20Penalty,
    getCheckDieMinimum, getCheckTotalMinimum, isSkillTrained, getWalkSpeed, getHalfSpeedText, getSteadyAim, hasCurrentClassFeature, getDefenseFeatures, getEvasionName, getRogueSkillCheck, getHalfDamageAction, captureDefense, applyReducedDamage, hasResistance, ignoresConcentrationDamage,
    getStrokeOfLuck, requestStrokeOfLuck,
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
    getConcentrationState,
    endConcentrationOnSelf,
    getConcentrationCast: () => combatState.concentrationCast || null,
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
    canUseCheckBonus,
    getStateDefinitions, getActiveStateChoices, getTurnStartChoices, captureStateCheck,
    getStateBenefits, setBenefitUsed, getSaveRerolls, requestSaveReroll, saveExpression, captureCombatCheck,
    getActiveStateIds, useInvisibleItem,
    getActiveStateRecord,
    updateActiveStateRecord,
    isStateActive,
    getCastingBlocker,
    getEffectSources,
    getStateStartDetails,
    startState,
    endState, applyTableStates,
    endRecastSpellStates, canRecordGrantedSpellState, recordGrantedSpellState,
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
