// 管理角色卡法術位、額外法術位、術法點與內建／自訂資源。表單控制項仍是一般法術位的來源。
const createTabletopResourcePools = (globalScope, session, {
  toBoundedInteger, toNonNegativeInteger, stableKeyHash, getRestContext, markStateChanged
}) => {
  const CUSTOM_RESOURCE_LIMIT = 50;
  const CUSTOM_RESOURCE_MAX = 999;
  const BUILT_IN_RESOURCE_MAX = 999;
  // 頑強狂暴只累計次數，不是有限的次數池。留一格讓資源列能再增加一次。
  const usageLimit = key => key === "barbarian-relentless-rage" ? Number.MAX_SAFE_INTEGER - 1 : BUILT_IN_RESOURCE_MAX;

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
    // 內建用量會跨職業與作品保留，已由角色資料驗證限制大小。截取前幾筆會讓後扣的資源在重載時消失。
    return Object.fromEntries(Object.entries(value).flatMap(([key, rawSpent]) => {
      if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(key)) return [];
      const spent = toBoundedInteger(rawSpent, 0, usageLimit(key), 0);
      return spent > 0 ? [[key, spent]] : [];
    }));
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

  function dispatchCanonicalCastUpdate(control) {
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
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

  // ── 魔力泉源（術士）：法術位與術法點互換、生成的臨時法術位（規劃 21.22）──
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
    return Object.freeze(Object.entries(session.combatState.createdSpellSlots)
      .map(([level, entry]) => Object.freeze({ level: Number(level), count: entry.count, used: entry.used })));
  }

  function setCreatedSpellSlot(level, entry) {
    const next = { ...session.combatState.createdSpellSlots };
    if (entry && entry.count > 0) next[level] = { count: entry.count, used: Math.min(entry.used, entry.count) };
    else delete next[level];
    session.combatState.createdSpellSlots = normalizeCreatedSpellSlots(next);
  }

  // 施法用的法術位：角色卡那一環的法術位前面接臨時的（先扣臨時的；resourceId 是「created-slot:環」）。
  function getCastSlotGroups() {
    return getCanonicalSpellSlotGroups().map(group => {
      const created = session.combatState.createdSpellSlots[group.level];
      if (!created) return group;
      const extra = Array.from({ length: created.count }, (_, index) => ({
        id: `${CREATED_SPELL_SLOT_PREFIX}${group.level}`, checked: index < created.used, disabled: false, created: true }));
      return { ...group, controls: [...extra, ...group.controls] };
    });
  }

  // 用掉一格臨時法術位；那一環沒有法術位列或沒有剩的時回傳 false。
  function useCreatedSpellSlot(level) {
    const created = session.combatState.createdSpellSlots[level];
    if (!created || created.used >= created.count || !getCanonicalSpellSlotGroups().some(group => group.level === level)) return false;
    setCreatedSpellSlot(level, { count: created.count, used: created.used + 1 });
    return true;
  }

  /** 跑團法術頁的臨時法術位勾選（勾了幾格；那一環沒有法術位列時不能改）。 */
  function setCreatedSpellSlotUsed(level, used) {
    const created = session.combatState.createdSpellSlots[level];
    if (!created || !getCanonicalSpellSlotGroups().some(group => group.level === level)) return false;
    const next = toBoundedInteger(used, 0, created.count, created.used);
    if (next === created.used) return true;
    setCreatedSpellSlot(level, { count: created.count, used: next });
    markStateChanged();
    return true;
  }

  /**
   * 魔力泉源視窗的資料（沒有這項能力時 { available: false }）：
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
      const created = session.combatState.createdSpellSlots[row.slotLevel];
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
    session.combatState.builtInResourceUsage = { ...session.combatState.builtInResourceUsage };
    if (spent > 0) session.combatState.builtInResourceUsage[context.key] = spent;
    else delete session.combatState.builtInResourceUsage[context.key];
  }

  /** 法術位轉為術法點（無需動作）：消耗 1 個 level 環法術位（先用臨時的），得到 level 點；超過上限的部分作廢。 */
  // options.pact：用契約法術位（「契約魔法」卡，兼職 C7）。
  function convertSpellSlotToPoints(level, options = {}) {
    const context = getFontOfMagicContext();
    const fail = reason => Object.freeze({ ok: false, reason });
    if (!context.available) return fail("目前沒有魔力泉源。");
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
    if (!context.available) return fail("目前沒有魔力泉源。");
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
      const created = session.combatState.createdSpellSlots[level] || { count: 0, used: 0 };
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

  function getBuiltInResourceSpent(resourceKey) {
    return toNonNegativeInteger(session.combatState.builtInResourceUsage[resourceKey]);
  }

  function setBuiltInResourceSpent(resourceKey, value, maximum, { silent = false } = {}) {
    const key = String(resourceKey || "").trim();
    if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(key)) return false;
    const safeMaximum = toBoundedInteger(maximum, 1, usageLimit(key), 1);
    const spent = toBoundedInteger(value, 0, safeMaximum, getBuiltInResourceSpent(key));
    if (spent === getBuiltInResourceSpent(key)) return true;
    // 回補的部分不再屬於上次 HP 操作。之後又用掉的資源也不該隨 HP 一起退回。
    for (const cost of session.undoSnapshot?.poolCosts || []) {
      if (cost?.key === key) cost.count = Math.min(cost.count, Math.max(0, spent - cost.before));
    }
    session.combatState.builtInResourceUsage = { ...session.combatState.builtInResourceUsage };
    if (spent > 0) session.combatState.builtInResourceUsage[key] = spent;
    else delete session.combatState.builtInResourceUsage[key];
    if (!silent) markStateChanged();
    return true;
  }

  // 換種族時清掉其他自訂種族的次數用量（key「user-race-…-t<n>-r」，21.24：自訂 → 矮人 → 自訂不殘留）；目前選的那個種族的照留。
  function clearUserRaceResourceUsage(currentRace = "") {
    const keep = /^user-race-[a-z0-9]{8}$/u.test(String(currentRace)) ? `${currentRace}-` : null;
    const stale = Object.keys(session.combatState.builtInResourceUsage).filter(key => key.startsWith("user-race-") && !(keep && key.startsWith(keep)));
    if (!stale.length) return false;
    session.combatState.builtInResourceUsage = { ...session.combatState.builtInResourceUsage };
    stale.forEach(key => delete session.combatState.builtInResourceUsage[key]);
    markStateChanged();
    return true;
  }

  function getCustomResources() {
    return session.combatState.customResources.map(resource => Object.freeze({ ...resource }));
  }

  function getSlotGroupsWithPact(includeCreated) {
    // 只有契約法術位時，法術頁沿用一般格的 DOM。
    const { slotsArePact } = globalScope.getCharacterSpellSlots(null, { blank: 0 });
    const groups = (includeCreated ? getCastSlotGroups() : getCanonicalSpellSlotGroups())
      .map(group => ({ ...group, pact: slotsArePact }));
    const separatePact = getCanonicalPactSlotGroup();
    if (separatePact) groups.push(separatePact);
    return groups;
  }

  function getSpellSlotSpendChoices({ bank: wantedBank, minLevel, includeCreated = false }) {
    return getSlotGroupsWithPact(includeCreated).flatMap(({ level, pact, controls }) => {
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

  // 依實際來源保留每個可恢復的格子。臨時法術位共用同一個 ID，另核對已用數量。
  function getSpentSpellSlots(maxLevel = 9, { perSource = false } = {}) {
    const slots = getSlotGroupsWithPact(true).filter(group => group.level <= maxLevel).flatMap(({ controls, level, pact }) =>
      controls.filter(item => item.checked && !item.disabled).map(({ id, created }) => ({
        id, level, label: level + " 環" + (created ? "臨時" : pact ? "契約" : "") + "法術位",
        used: created ? session.combatState.createdSpellSlots[level].used : 1
      })));
    // 指定退回原本的格子時依 ID 核對，挑選要恢復哪一類時同環同來源只列一次。
    return perSource ? slots.filter((slot, i) => slots.findIndex(item => item.label === slot.label) === i) : slots;
  }

  function recoverSpellSlot(slot) {
    if (!slot || !getSpentSpellSlots(slot.level).some(item => item.id === slot.id && item.level === slot.level && item.used === slot.used)) return false;
    if (slot.id.startsWith(CREATED_SPELL_SLOT_PREFIX)) return setCreatedSpellSlotUsed(slot.level, slot.used - 1);
    const control = document.getElementById(slot.id);
    control.checked = false;
    dispatchCanonicalCastUpdate(control);
    return true;
  }

  function addCustomResource(resource) {
    if (session.combatState.customResources.length >= CUSTOM_RESOURCE_LIMIT) return null;
    const normalized = normalizeCustomResources([
      ...session.combatState.customResources,
      { ...resource, id: createCustomResourceId() }
    ]);
    const created = normalized[normalized.length - 1];
    if (!created || normalized.length === session.combatState.customResources.length) return null;
    session.combatState.customResources = normalized;
    markStateChanged(`已新增自訂資源「${created.label}」。`);
    return Object.freeze({ ...created });
  }

  function updateCustomResource(resourceId, patch = {}) {
    const index = session.combatState.customResources.findIndex(resource => resource.id === resourceId);
    if (index === -1) return false;
    const next = session.combatState.customResources.map(resource => ({ ...resource }));
    next[index] = { ...next[index], ...patch, id: resourceId };
    const normalized = normalizeCustomResources(next);
    const updated = normalized.find(resource => resource.id === resourceId);
    if (!updated || normalized.length !== next.length) return false;
    session.combatState.customResources = normalized;
    markStateChanged(`已更新自訂資源「${updated.label}」。`);
    return true;
  }

  function setCustomResourceCurrent(resourceId, value) {
    const resource = session.combatState.customResources.find(item => item.id === resourceId);
    if (!resource) return false;
    const current = toBoundedInteger(value, 0, resource.max, resource.current);
    if (current === resource.current) return true;
    return updateCustomResource(resourceId, { current });
  }

  function removeCustomResource(resourceId) {
    const resource = session.combatState.customResources.find(item => item.id === resourceId);
    if (!resource) return false;
    session.combatState.customResources = session.combatState.customResources.filter(item => item.id !== resourceId);
    markStateChanged(`已刪除自訂資源「${resource.label}」。`);
    return true;
  }

  return {
    normalizeCustomResources, normalizeBuiltInResourceUsage, getCanonicalSpellSlotGroups,
    getCanonicalPactSlotGroup, dispatchCanonicalCastUpdate, spendCastControl, normalizeCreatedSpellSlots,
    getCreatedSpellSlots, getCastSlotGroups, setCreatedSpellSlotUsed, getFontOfMagicContext,
    convertSpellSlotToPoints, createSpellSlotFromPoints, getBuiltInResourceSpent, setBuiltInResourceSpent,
    clearUserRaceResourceUsage, getCustomResources, getPermanentSpellSlotChoices, getActionSpellSlotChoices, getSpentSpellSlots, recoverSpellSlot,
    spendActionSpellSlot, addCustomResource, updateCustomResource, setCustomResourceCurrent,
    removeCustomResource
  };
};
