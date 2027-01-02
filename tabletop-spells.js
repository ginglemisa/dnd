(function attachTabletopSpells(globalScope) {
  "use strict";

  const LEVEL_LABELS = Object.freeze(["戲法", "一環", "二環", "三環", "四環", "五環", "六環", "七環", "八環", "九環"]);
  const DICE_TOKEN_PATTERN = /\d+\s*d\s*(?:100|20|12|10|8|6|4)(?:\s*[+-]\s*(?:\d+\s*d\s*(?:100|20|12|10|8|6|4)|\d+))*/gi;
  // 已選法術各組（戲法／儀式／各環／物品）的收合：裝置偏好，不進角色 JSON、autosave 與分享；清除紀錄時重置（APP_STORAGE_KEYS）。
  const SPELL_GROUP_DISCLOSURE_STATE_KEY = "dnd.tabletopSpellGroupDisclosure.v1";
  const elements = {};
  let initialized = false;
  let spellGroupDisclosure = null;

  // { 組 key: false } 表示收合；沒有記錄的組預設展開。
  function getSpellGroupDisclosure() {
    if (!spellGroupDisclosure) {
      let saved = null;
      try { saved = JSON.parse(globalScope.dndStorage?.getItem(SPELL_GROUP_DISCLOSURE_STATE_KEY) || "{}"); } catch (_error) {}
      spellGroupDisclosure = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    }
    return spellGroupDisclosure;
  }

  function setSpellGroupExpanded(key, expanded) {
    const state = getSpellGroupDisclosure();
    if (expanded) delete state[key];
    else state[key] = false;
    try { globalScope.dndStorage?.setItem(SPELL_GROUP_DISCLOSURE_STATE_KEY, JSON.stringify(state)); } catch (_error) {}
  }
  let scheduledRender = 0;

  function createElement(tagName, className = "", text = "") {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  // 角色選了的法術（含舊資料的額外法術）。自創法術帶內容庫作品，保留自己的施法入口。
  function getSelectedSpellEntries({ includeSuppressed = false } = {}) {
    if (!globalScope.SpellCatalog) return [];
    const management = globalScope.SpellManagement;
    const excludeRace = !includeSuppressed && Boolean(globalScope.TabletopMode?.getDruidForm?.());
    return [...(management?.getEntries({ availableOnly: true, excludeRace }) || []), ...(management?.getLegacyEntries?.({ availableOnly: true }) || [])]
      .flatMap(entry => {
        const spellId = entry.spellId || "";
        const spell = globalScope.SpellCatalog.getSpell(spellId);
        if (!spell) return [];
        const customSpell = spell.source === "user" ? globalScope.TabletopCustomSpells?.getRecord(spellId) : null;
        if (spell.source === "user" && !customSpell) return [];
        const source = typeof globalScope.getPickedSpellSourceTag === "function"
          ? globalScope.getPickedSpellSourceTag(entry)
          : "";
        const spellSource = entry.spellSource || "manual";
        const freeUseControls = globalScope.getSpellFreeUseControls?.(entry) || [];
        return [{
          ...entry,
          spellId,
          spell,
          spellSource,
          spellClass: entry.spellClass || "",
          source: source || (entry.spellSource ? "能力" : "職業"),
          sourceLabel: entry.sourceLabel || "來源：職業法表",
          sourceKey: entry.sourceKey,
          castMode: entry.castMode || entry.spellUse || (spell.level === 0 ? "cantrip" : "slot"),
          spellUse: entry.spellUse || entry.castMode || (spell.level === 0 ? "cantrip" : "slot"),
          fixedCastLevel: Number.parseInt(entry.fixedCastLevel || "", 10) || spell.level,
          ritualAllowed: entry.ritualAllowed === true || entry.ritualAllowed === "true" || spellSource === "manual",
          freeUseControls,
          ...(customSpell ? { customSpell } : {})
        }];
      }).concat(globalScope.TabletopMode?.getStateChoiceSpellEntries?.() || [], globalScope.Spellbook?.getRitualEntries() || [],
        globalScope.RogueActions?.preparedEntries() || []);
  }

  function getSpellStorageChoices(feature) {
    if (!feature || globalScope.SHARE_MODE === true) return [];
    const results = [];
    const seen = new Set();
    for (const entry of getSelectedSpellEntries()) {
      const { spell, spellId, spellClass = "" } = entry;
      if (entry.itemSpell || entry.castWithChoice || entry.spellUse === "ritual-only" || entry.castMode === "ritual-only"
        || entry.spellSource === "wizard-spellbook" || spell.level < 1 || spell.level > feature.maxLevel) continue;
      if (feature.castingTime === "action" && !globalScope.SpellCatalog.getCastingTimes(spell).includes("action")) continue;
      const fallbackSource = globalScope.SpellManagement?.isManual?.() ? "manual" : "prepared";
      const sourceKey = entry.sourceKey || `${fallbackSource}:${spellClass || "character"}`;
      const source = { key: sourceKey, classId: spellClass };
      const key = JSON.stringify([spellId, source.key, source.classId]);
      if (seen.has(key)) continue;
      const numbers = getEntryCastNumbers(entry);
      if (numbers?.missingAbility) continue;
      const primary = numbers ? null : getPrimaryCastNumbers(spellClass);
      const values = {
        ability: numbers ? numbers.ability : entry.castAbility || getEntryClassAbility(entry) || getFieldValue("spellcasting-ability"),
        modifier: numbers ? numbers.modifier : parseModifier(getFieldValue("spell-adjustment")),
        saveDc: numbers?.saveDc ?? parseModifier(primary?.saveDc),
        attackBonus: numbers?.attackBonus ?? parseModifier(primary?.attack),
        characterLevel: getCharacterLevel(),
        proficiencyBonus: globalScope.getProficiencyBonus?.(castingEffects())
      };
      const stats = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null && value !== undefined && value !== ""));
      const record = globalScope.Inventory?.normalizeStoredSpell({ featureId: feature.featureId, spellId, source, level: spell.level, maxUses: feature.uses, stats });
      if (!record) continue;
      // 儲法只保存施法摘要。用釋放時的快照檢查結算公式，不要求儲入時已備妥彈藥。
      const blocked = entry.customSpell?.resolution?.length && customFormulaSteps(entry.customSpell, entry, {
        storedSpell: true, effectiveLevel: record.level, numbers: record.stats
      }).error;
      const className = spellClass && globalScope.getClassRules?.(spellClass)?.name;
      const label = (entry.sourceLabel || entry.source || "").replace(/^來源[：:]\s*/u, "");
      const detail = className && label === "職業法表" ? "" : label;
      const sourceLabel = [className, detail].filter((value, index, all) => value && all.indexOf(value) === index).join("・")
        || (entry.spellSource === "manual" ? "手動管理" : "角色法術");
      seen.add(key);
      results.push({ key, label: [spell.nameZh, sourceLabel].filter(Boolean).join("・"), name: spell.nameZh, sourceLabel,
        ...(blocked ? { blocked: "儲法快照無法結算這個法術。" + blocked } : {}),
        record: { spellId, source: record.source, level: record.level, stats: record.stats } });
    }
    return results;
  }

  // 從魔法物品施放的法術（內容檔 actions 的 spell；character-rules.js 的 getActiveMagicEffects().actions）：
  // 生效中的物品（已同調、穿戴或手持，when: owned 持有就算）才列，不看職業法表。荒野形態期間不能施法（castItemSpell 擋下）。
  function getItemSpellEntries() {
    const effects = globalScope.TabletopMode?.getMagicEffects?.() || globalScope.getActiveMagicEffects?.();
    return (effects?.actions || []).flatMap((item) => {
      if (!item.action.spell) return [];
      const resolved = globalScope.SpellCatalog?.getItemSpell?.(item.action.spell);
      const spell = resolved || { spellId: item.action.spell, level: item.action.level || 0,
        nameZh: globalScope.SpellCatalog.getMissingSpellLabel(item.action.spell), nameEn: "", castingTimes: [] };
      return [{
        spellId: spell.spellId,
        spell,
        missing: !resolved,
        itemSpell: item,
        source: item.label,
        sourceLabel: item.label,
        sourceKey: `magic-item:${item.itemId}:${item.action.id}`,
        spellSource: "magic-item",
        spellClass: ""
      }];
    }).concat((globalScope.Inventory?.entries() || []).map(getStoredSpellEntry).filter(Boolean));
  }

  const STORED_SPELL_CHANGED = "儲存的法術已變更。請關閉並重新開啟施放視窗。";
  const STORED_SPELL_MANUAL = "施放會消耗 1 次，法術效果請依說明自行處理。";
  const STORED_SPELL_ITEM_BLOCKS = Object.freeze({
    template: "找不到這件物品的模板，無法使用儲存的法術。",
    dropped: "這件物品不在身上，無法使用儲存的法術。",
    attunement: "請先同調這件物品。"
  });

  function getStoredSpellEntry(entry) {
    const record = entry?.storedSpell;
    if (!record) return null;
    const { spellId, level } = record;
    const spell = globalScope.SpellCatalog?.getSpell(spellId);
    const label = globalScope.Inventory.getLabel(entry);
    return { spellId, spell: spell || { spellId, level, nameEn: "", nameZh: globalScope.SpellCatalog.getMissingSpellLabel(spellId) },
      missing: !spell, storedSpell: record, itemSpell: { uid: entry.uid, label, action: { id: "stored-spell" } },
      source: label, sourceLabel: label, spellSource: "stored-spell", sourceKey: `stored-spell:${entry.uid}`, spellClass: "" };
  }

  function getStoredSpellState(entry) {
    const live = globalScope.Inventory?.getEntry(entry.itemSpell.uid);
    const current = live?.storedSpell;
    const record = entry.storedSpell;
    const remaining = Math.max(0, record.maxUses - (record.used || 0));
    const numbers = record.stats;
    const numbersText = formatCastNumbers(numbers);
    if (globalScope.SHARE_MODE === true) return { remaining: record.maxUses, numbers, numbersText, blocked: "" };
    let blocked = "";
    if (!current || JSON.stringify(current) !== JSON.stringify(record)) blocked = STORED_SPELL_CHANGED;
    else if (entry.missing || !globalScope.SpellCatalog.getSpell(record.spellId)) blocked = "找不到這個自創法術，無法使用儲存的法術。";
    else if (globalScope.SpellCatalog.getSpell(record.spellId).level !== record.level) blocked = STORED_SPELL_CHANGED;
    else if (remaining === 0) blocked = "此物品儲存的法術已無剩餘次數。";
    else blocked = STORED_SPELL_ITEM_BLOCKS[globalScope.Inventory.getStoredSpellItemBlock(live)] || "";
    return { remaining, numbers, numbersText, blocked, pool: { left: remaining, max: record.maxUses } };
  }

  // 花費：[最少, 最多]；沒寫是 1，沒有池是 0。
  function getItemSpellCost(action) {
    if (!action.pool) return [0, 0];
    return Array.isArray(action.cost) ? action.cost : [action.cost || 1, action.cost || 1];
  }

  // 目前的剩餘次數（施法視窗開著時可能已在物品詳情改過）。
  function readItemPool(uid, poolId) {
    if (!poolId) return null;
    const entry = globalScope.Inventory?.getEntry(uid);
    return entry ? globalScope.Inventory.getCharges(entry).find(pool => pool.id === poolId) || null : null;
  }

  /**
   * 物品法術目前能不能施放：
   * - choices：付得起的花費與對應環階 [{ cost, level }]（cost 是範圍時每多 1 次 +1 環，maxLevel 為上限）；
   * - numbers：物品固定的 { saveDc?, attackBonus? }（stats: yours 時為 null，用角色卡的數字）；numbersText 是顯示文字；
   * - blocked：不能施放的原因（用你的 DC 但沒有施法屬性、次數不夠）。
   */
  function getItemSpellState(entry) {
    if (entry.storedSpell) return getStoredSpellState(entry);
    const { action, uid } = entry.itemSpell;
    const pool = readItemPool(uid, action.pool);
    const alsoPool = readItemPool(uid, action.alsoPool);
    const [minimum, maximum] = getItemSpellCost(action);
    const baseLevel = Math.max(action.level || 0, entry.spell.level);
    const maxLevel = action.maxLevel || 9;
    const available = action.pool ? pool?.left ?? 0 : 0;
    const choices = [];
    for (let cost = minimum; cost <= maximum; cost += 1) {
      if (action.pool && cost > available) break;
      choices.push({ cost, level: entry.spell.level === 0 ? 0 : Math.min(maxLevel, baseLevel + cost - minimum) });
    }
    const yours = action.stats === "yours";
    const numbers = !yours && (Number.isInteger(action.saveDc) || Number.isInteger(action.attackBonus))
      ? { ...(Number.isInteger(action.saveDc) ? { saveDc: action.saveDc } : {}), ...(Number.isInteger(action.attackBonus) ? { attackBonus: action.attackBonus } : {}) }
      : null;
    const hasAbility = Boolean(getFieldValue("spellcasting-ability"));
    let numbersText = numbers ? formatCastNumbers(numbers) : "";
    if (yours && hasAbility) {
      numbersText = [getFieldValue("spell-save-dc") ? `你的豁免 DC ${getFieldValue("spell-save-dc")}` : "",
        getFieldValue("spell-attack-bonus") ? `攻擊 ${getFieldValue("spell-attack-bonus")}` : ""].filter(Boolean).join("・");
    }
    let blocked = "";
    if (!globalScope.SpellCatalog?.getItemSpell?.(action.spell)) blocked = "找不到此物品指定的法術，暫時無法施放。";
    else if (yours && !hasAbility) blocked = "這件物品使用你的法術豁免 DC 與攻擊，但你沒有施法屬性。";
    else if (action.pool && !choices.length) blocked = `${pool?.label || "次數"}不夠（剩餘 ${available}/${pool?.max ?? 0}）。`;
    else if (action.alsoPool && !(alsoPool?.left > 0)) blocked = `${alsoPool?.label || "次數"}已用完。`;
    return { pool, alsoPool, minimum, maximum, choices, numbers, numbersText, blocked };
  }

  // 「消耗 1～3 次充能」「消耗 2 次充能」；沒有池時是空字串。
  function getItemSpellCostText(entry, state) {
    if (!state.pool) return "";
    const range = state.minimum === state.maximum ? `${state.minimum}` : `${state.minimum}～${state.maximum}`;
    return `消耗 ${range} 次${state.pool.label}${state.alsoPool ? `與 1 次${state.alsoPool.label}` : ""}`;
  }

  function storedSpellUsage(record, state) {
    return [`剩餘 ${state.remaining}／${record.maxUses} 次`, state.numbersText].filter(Boolean).join("・");
  }

  // 物品法術的說明：「消耗 1～3 次充能（剩餘 5/7）・豁免 DC 15。只能以你自己為目標。」；withItem 時前面加「火球魔杖：」。
  function getItemSpellSummary(entry, { state = getItemSpellState(entry), withItem = true } = {}) {
    if (entry.storedSpell) {
      const spell = `儲存法術：${entry.spell.nameZh}`;
      if (globalScope.SHARE_MODE === true) return `${spell}；可施放 ${entry.storedSpell.maxUses} 次`;
      return [withItem ? entry.itemSpell.label : "", spell, storedSpellUsage(entry.storedSpell, state)].filter(Boolean).join("・");
    }
    const cost = getItemSpellCostText(entry, state);
    const parts = [cost ? `${cost}（剩餘 ${state.pool.left}/${state.pool.max}）` : "隨意施放", state.numbersText].filter(Boolean);
    return `${withItem ? `${entry.itemSpell.label}：` : ""}${parts.join("・")}。${entry.itemSpell.action.note || ""}`;
  }

  function resourceSpellGrant(entry) {
    return (entry?.resourceKey || (entry?.freeUses && ["class", "subclass"].includes(entry.spellSource)
      && !globalScope.SpellManagement?.isManual())) && globalScope.getClassResourceSpellGrant?.(entry)?.resourceGrant;
  }

  function grantCostText(grant) {
    if (grant.freeUses) return grant.noComponents ? "使用免費次數施放時無須法術成分。" : "";
    const parts = [`消耗 ${grant.costLabel}`];
    if (grant.noComponents) parts.push("無須法術成分");
    if (grant.noConcentration) parts.push("無須專注");
    if (grant.durationMinutes) parts.push(`持續 ${grant.durationMinutes} 分鐘`);
    return parts.join("，") + "。";
  }

  function requiresConcentration(entry, castResult = null) {
    if (castResult?.noConcentration || entry.itemSpell?.action.concentration === false
      || (!castResult && resourceSpellGrant(entry)?.noConcentration)) return false;
    return globalScope.SpellCatalog.isConcentration(entry.spell);
  }

  function isSpellCurrentlySelected(spellId) {
    return getSelectedSpellEntries().some(entry => entry.spellId === spellId);
  }

  function createSpellUseMirrors(entry, useControls) {
    if (!useControls.length) return null;

    const controls = createElement("span", "tabletop-spell-card__uses");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", `${entry.spell.nameZh}免費施法次數；勾選表示已使用`);
    useControls.forEach(({ canonical, label, title, text }) => {
      const mirror = document.createElement("input");
      mirror.type = "checkbox";
      mirror.dataset.spellUseId = canonical.id;
      mirror.dataset.spellSourceKey = entry.sourceKey;
      mirror.checked = canonical.checked;
      mirror.setAttribute("aria-label", label || `${entry.spell.nameZh}免費施法已使用`);
      mirror.title = title || "免費施法";
      mirror.addEventListener("change", () => {
        globalScope.TabletopResources?.setCanonicalCheckbox?.(canonical, mirror.checked);
      });
      const target = createElement("label", `tabletop-spell-card__use${text ? " tabletop-spell-card__use--text" : ""}`);
      target.appendChild(mirror);
      if (text) target.append(text);
      controls.appendChild(target);
    });
    return controls;
  }

  function getFieldValue(id) {
    const field = document.getElementById(id);
    return field && "value" in field ? String(field.value || "").trim() : "";
  }

  function getSelectedLabel(id) {
    const select = document.getElementById(id);
    return select instanceof HTMLSelectElement && select.value
      ? select.selectedOptions[0]?.textContent?.trim() || "—"
      : "—";
  }

  // 法術命中加值的擲骰按鈕（施法摘要用）。
  function createSpellAttackRollButton(term, value, classIds = []) {
    if (!globalScope.DiceRoller?.isEnabled?.()) return createElement("span", "", value);
    const modifier = parseModifier(value);
    const button = createElement("button", "tabletop-inline-roll", value);
    button.type = "button";
    const reason = modifier === null ? "尚未設定加值" : "";
    button.disabled = Boolean(reason);
    button.setAttribute("aria-label", reason ? `${term}；${reason}` : `擲${term}`);
    const getChoice = () => {
      const innate = classIds.includes("sorcerer") && getInnateAdvantage();
      return getAttackAdvantage({ innate: Boolean(innate), attack: "spell" }) || innate;
    };
    if (getChoice()) button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", async () => {
      // 上一擊留下的優勢不會觸發重繪，按下時再讀。
      const choose = getChoice();
      const roll = choose ? await choose(button) : {};
      if (!roll || !button.isConnected) return;
      if (await globalScope.TabletopResolution.rollD20({ count: 1, sides: 20, modifier, includeModifier: true, label: term, d20Kind: "attack", attack: "spell",
        bonusDie: globalScope.TabletopMode?.getBlessing?.(), ...roll }, button)) {
        roll.aim?.use();
        roll.followUps?.use();
        globalScope.TabletopRogue?.finishSingleAttack();
      }
    });
    return button;
  }

  // 角色卡保留原形數值。獸形的法術命中、豁免 DC、傷害與治療只算仍生效的物品。
  const castingEffects = () => globalScope.TabletopMode?.getMagicEffects?.() || undefined;
  function getCastingBreakdown(ability, classId, sources = globalScope.TabletopMode?.getEffectSources?.()) {
    return globalScope.getSpellCastingBreakdown?.(ability, { classId, sources, effects: castingEffects() });
  }

  function getPrimaryCastNumbers(classId) {
    const sources = globalScope.TabletopMode?.getEffectSources?.();
    // 角色卡自動算出的施法數字可能已含種族加值，獸形須依可用來源重算。
    if (globalScope.TabletopMode?.getDruidForm?.() && globalScope.isAutomaticKeyStatsEnabled?.()) {
      const breakdown = getCastingBreakdown("", classId, sources);
      if (breakdown) {
        const saveDc = String(breakdown.saveDc.total);
        const attack = signedCastNumber(breakdown.attack.total);
        const modifier = breakdown.modifier;
        return { saveDc, attack, modifier, modified: saveDc !== getFieldValue("spell-save-dc")
          || attack !== getFieldValue("spell-attack-bonus") || modifier !== parseModifier(getFieldValue("spell-adjustment")) };
      }
    }
    const bonuses = (globalScope.getActiveEffectSpellBonuses?.(sources) || [])
      .filter(item => item.state && (!item.classId || item.classId === classId));
    const value = (id, part) => {
      const original = getFieldValue(id);
      const base = parseModifier(original);
      const adjustment = bonuses.reduce((total, item) => total + item[part], 0);
      if (!adjustment || base === null) return original;
      return part === "attack" ? signedCastNumber(base + adjustment) : String(base + adjustment);
    };
    return {
      saveDc: value("spell-save-dc", "dc"),
      attack: value("spell-attack-bonus", "attack"),
      modified: bonuses.some(item => item.dc || item.attack)
    };
  }

  function signedCastNumber(value) {
    return `${value >= 0 ? "+" : ""}${value}`;
  }

  // 兼職的施法摘要依「施法屬性、DC、命中」分組，職業專屬的狀態加值可能另成一組。
  // 一組一列「智力｜豁免 DC 17・命中 +9」，接著列出套用這組數值的職業。還沒選施法屬性的職業另列一行。
  // 第一列（起始職業或「其他來源」）照舊讀法術頁那一格的數字（關掉自動計算時可能是手填的，和照算的不同就分開一組）。
  function renderMulticlassCastingSummary(rowClasses) {
    const groups = [];
    const missing = [];
    const add = (name, ability, abilityLabel, saveDc, attack, classId = "") => {
      if (!ability) { missing.push(name); return; }
      const key = `${ability}\u0000${saveDc}\u0000${attack}`;
      const group = groups.find(item => item.key === key);
      if (group) {
        group.names.push(name);
        group.classIds.push(classId);
      } else groups.push({ key, abilityLabel, saveDc, attack, names: [name], classIds: [classId] });
    };
    const starting = globalScope.getCharacterStartingClassEntry?.()?.classId || "";
    const startingCasts = (globalScope.getCharacterCasterEntries?.() || []).some(entry => entry.classId === starting);
    if (typeof globalScope.isPrimarySpellcastingRowNeeded !== "function" || globalScope.isPrimarySpellcastingRowNeeded()) {
      const name = startingCasts ? globalScope.getClassRules?.(starting)?.name || starting : "其他來源";
      const ability = getFieldValue("spellcasting-ability");
      const numbers = getPrimaryCastNumbers(startingCasts ? starting : "");
      add(name, ability, ability ? getSelectedLabel("spellcasting-ability") : "", numbers.saveDc, numbers.attack, startingCasts ? starting : "");
    }
    rowClasses.forEach(({ classId }) => {
      const ability = globalScope.getCharacterSpellcastingAbility?.(classId) || "";
      const breakdown = ability ? getCastingBreakdown(ability, classId) : null;
      add(globalScope.getClassRules?.(classId)?.name || classId, ability, globalScope.CharacterAbilityLabels?.[ability] || "",
        breakdown ? String(breakdown.saveDc.total) : "", breakdown ? signedCastNumber(breakdown.attack.total) : "", classId);
    });
    const rows = groups.map(group => {
      const row = createElement("div", "tabletop-casting-summary__item tabletop-casting-summary__item--group");
      const term = createElement("dt", "", group.abilityLabel);
      const value = createElement("dd");
      value.append(document.createTextNode(`豁免 DC ${group.saveDc || "—"}・命中 `));
      value.appendChild(group.attack ? createSpellAttackRollButton(`${group.abilityLabel}的法術命中加值`, group.attack, group.classIds) : document.createTextNode("—"));
      const classes = createElement("dd", "tabletop-casting-summary__classes", group.names.join("、"));
      row.append(term, value, classes);
      return row;
    });
    if (missing.length) {
      const row = createElement("div", "tabletop-casting-summary__item tabletop-casting-summary__item--missing");
      row.append(createElement("dt", "", "未選施法屬性"),
        createElement("dd", "", `${missing.join("、")}：請到角色卡的法術頁選擇施法屬性。`));
      rows.push(row);
    }
    elements.castingSummary.classList.add("tabletop-casting-summary--groups");
    elements.castingSummary.replaceChildren(...rows);
  }

  function renderCastingSummary() {
    if (!elements.castingSummary) return;
    const rowClasses = typeof globalScope.getMulticlassCastingRowClasses === "function" ? globalScope.getMulticlassCastingRowClasses() : [];
    elements.castingSummary.classList.remove("tabletop-casting-summary--groups");
    if (rowClasses.length) {
      renderMulticlassCastingSummary(rowClasses);
      return;
    }
    const caster = (globalScope.getCharacterCasterEntries?.() || [])[0];
    const numbers = getPrimaryCastNumbers(caster?.classId || "");
    const rows = [
      ["施法屬性", getSelectedLabel("spellcasting-ability")],
      ["法術豁免 DC", numbers.saveDc || "—"],
      ["法術命中加值", numbers.attack || "—"]
    ].map(([term, value]) => {
      const row = createElement("div", "tabletop-casting-summary__item");
      const name = createElement("dt");
      const number = createElement("dd");
      name.textContent = term;
      if (term === "法術命中加值") {
        number.appendChild(createSpellAttackRollButton(term, value, [caster?.classId]));
      } else {
        number.textContent = value;
      }
      row.append(name, number);
      return row;
    });
    elements.castingSummary.replaceChildren(...rows);
  }

  function renderSpellSlots() {
    const slotCount = globalScope.TabletopResources?.renderSpellSlots(elements.spellSlots) || 0;
    if (elements.spellSlotsSection) elements.spellSlotsSection.hidden = slotCount === 0;
  }

  // 篩選沿用每張卡實際顯示的施法時機，包含物品覆寫、僅限儀式與來源改成動作的法術。
  const SPELL_TIMING_LABELS = Object.freeze({ action: "動作", "bonus-action": "附贈", reaction: "反應" });
  function getTimingKey(label) {
    if (label === "儀式" || label === "僅限儀式") return "ritual";
    if (label === "附贈動作") return "bonus-action";
    return Object.keys(SPELL_TIMING_LABELS).find(key => SPELL_TIMING_LABELS[key] === label) || "other";
  }

  // 搜尋只改卡片可見性。暫時展開命中組，期間的收合不寫入裝置偏好。
  let spellFilterGroups = [];
  const collapsedMatches = new Set();
  function applySpellFilters() {
    const query = elements.spellSearch.value.trim().toLowerCase();
    const timing = elements.spellTiming.value;
    const filtered = Boolean(query || timing);
    const disclosure = getSpellGroupDisclosure();
    let matches = 0;
    for (const { key, section, cards, applyExpanded } of spellFilterGroups) {
      const before = matches;
      for (const { card, names, timings } of cards) {
        card.hidden = !names.includes(query) || Boolean(timing && !timings.includes(timing));
        if (!card.hidden) matches++;
      }
      section.hidden = matches === before;
      applyExpanded(filtered ? !collapsedMatches.has(key) : disclosure[key] !== false);
    }
    elements.spellFilterClear.hidden = !filtered;
    elements.spellFilterStatus.classList.toggle("sr-only", matches > 0);
    elements.spellFilterStatus.textContent = !filtered ? "" : matches ? `符合 ${matches} 筆法術` : "沒有符合篩選的法術";
  }

  function updateSpellFilters() {
    collapsedMatches.clear();
    applySpellFilters();
  }

  function clearSpellFilters() {
    elements.spellSearch.value = "";
    elements.spellTiming.value = "";
    updateSpellFilters();
  }

  function renderSelectedSpells(entries, itemEntries = []) {
    if (!elements.selectedSpells) return;
    const focused = elements.selectedSpells.contains(document.activeElement) ? document.activeElement : null;
    const focusedUseId = focused?.dataset.spellUseId;
    const focusedSourceKey = focused?.dataset.spellSourceKey;
    const focusedSpellId = focused?.dataset.spellId;
    const focusedGroupKey = focused?.dataset.spellGroupToggle;
    const actionSpellsAsBonus = globalScope.TabletopMode.getEffectSources?.().some(entry => entry.effects?.actionSpellsAsBonus)
      && !globalScope.TabletopMode.isCharacterIncapacitated() && !globalScope.TabletopMode.getCastingBlocker().blocked;
    const quickCast = globalScope.TabletopSurge?.effect("quickCast");
    // 以能力給予或自選法術的來源鍵配對，同名的其他來源不套用。
    const cardHints = new Map();
    for (const hint of globalScope.TabletopMode.getClassHintEntries("spellCard")) {
      for (const key of hint.sourceKeys) {
        if (!cardHints.has(key)) cardHints.set(key, []);
        cardHints.get(key).push(hint);
      }
    }
    const spellGroups = LEVEL_LABELS.map((label, level) => ({
      key: level === 0 ? "cantrips" : String(level),
      label,
      spells: entries.filter(entry => entry.castMode !== "ritual-only" && entry.spell.level === level)
    }));
    spellGroups.splice(1, 0, {
      key: "ritual",
      label: "儀式",
      spells: entries.filter(entry => entry.castMode === "ritual-only")
    });
    spellGroups.push({ key: "items", label: "物品", spells: itemEntries });
    spellFilterGroups = spellGroups.flatMap(({ key, label, spells }) => {
      if (!spells.length) return [];
      const section = createElement("section", "tabletop-spell-level");
      const cards = [];
      const list = createElement("div", "tabletop-spell-list");
      list.id = `tabletop-spell-group-${key}`;
      // 標題是收合按鈕（做法同角色卡法術頁）；箭頭由樣式繪製，標題文字維持只有組名。
      const heading = createElement("h4");
      const toggle = createElement("button", "spell-overview-toggle tabletop-spell-level__toggle");
      toggle.type = "button";
      toggle.dataset.spellGroupToggle = key;
      toggle.setAttribute("aria-controls", list.id);
      const arrow = createElement("span", "spell-overview-arrow");
      arrow.setAttribute("aria-hidden", "true");
      toggle.append(arrow, label);
      const applyExpanded = expanded => {
        toggle.setAttribute("aria-expanded", String(expanded));
        list.hidden = !expanded;
      };
      toggle.addEventListener("click", () => {
        const expanded = toggle.getAttribute("aria-expanded") !== "true";
        applyExpanded(expanded);
        if (elements.spellFilterClear.hidden) setSpellGroupExpanded(key, expanded);
        else if (expanded) collapsedMatches.delete(key);
        else collapsedMatches.add(key);
      });
      heading.appendChild(toggle);
      section.appendChild(heading);
      spells.forEach(entry => {
        const card = createElement("div", "tabletop-spell-card");
        const button = createElement("button", "tabletop-spell-button");
        if (entry.customSpell) button.classList.add("tabletop-spell-button--custom");
        button.type = "button";
        button.dataset.spellId = entry.spellId;
        button.dataset.spellSourceKey = entry.sourceKey;
        button.setAttribute("aria-haspopup", "dialog");
        const names = createElement("span", "tabletop-spell-button__names");
        names.append(
          createElement("strong", "", entry.spell.nameZh),
          createElement("span", "", entry.spell.nameEn)
        );
        const timing = createElement("span", "tabletop-spell-button__timing");
        const useControls = entry.freeUseControls || globalScope.getSpellFreeUseControls?.(entry) || [];
        const freeUse = !useControls.length ? null : useControls.some(({ canonical }) => !canonical.checked) ? "available" : "spent";
        const hints = (cardHints.get(entry.sourceKey) || []).filter(hint => !hint.freeUse || hint.freeUse === freeUse);
        const magicAction = isWildCompanionEntry(entry) || hints.some(hint => hint.invocationId === "warlock-pact-of-the-chain");
        const grant = resourceSpellGrant(entry);
        const timingLabels = entry.castMode === "ritual-only" ? ["僅限儀式"] : entry.customSpell
          ? globalScope.TabletopCustomSpells.getTimingLabels(entry.customSpell)
          : entry.itemSpell ? getItemSpellTimingLabels(entry) : magicAction
            ? [SPELL_TIMING_LABELS.action]
            : getSpellTimingLabels(entry.spell, !grant?.resource);
        // 施法時間被改寫時，清單與篩選都只保留新時機。另有指定動作的能力不改。
        const actionIndex = timingLabels.indexOf(SPELL_TIMING_LABELS.action);
        if (quickCast && !magicAction && actionIndex >= 0) {
          if (timingLabels.some(label => getTimingKey(label) === "bonus-action")) timingLabels.splice(actionIndex, 1);
          else timingLabels[actionIndex] = SPELL_TIMING_LABELS["bonus-action"];
        }
        const canCastAsBonus = (actionSpellsAsBonus && timingLabels.includes(SPELL_TIMING_LABELS.action))
          || globalScope.TabletopWizard?.bonusSpell?.(entry.spellId) || globalScope.TabletopTrickster?.bonusSpell(entry.spellId)
          || hints.some(hint => hint.bonusSpell === entry.spellId);
        if (canCastAsBonus && !timingLabels.some(label => getTimingKey(label) === "bonus-action")) {
          timingLabels.push(SPELL_TIMING_LABELS["bonus-action"]);
        }
        timingLabels.forEach(label => timing.appendChild(createElement("span", "", label)));
        cards.push({
          card,
          names: [entry.spell.nameZh, ...(entry.spell.aliasesZh || [])]
            .map(name => `${name} ${entry.spell.nameEn || ""}`).join("\n").toLowerCase(),
          timings: timingLabels.length ? timingLabels.map(getTimingKey) : ["other"]
        });
        const sourceLabel = hints[0]?.label || entry.source;
        const cost = (globalScope.TabletopDruid?.getShapeNote(entry) || "") + (grant ? grantCostText(grant) : "");
        const detail = cost + hints.map(hint => hint.label === sourceLabel ? hint.detail : hint.label + "：" + hint.detail)
          .concat(getCantripNotes(entry).map(({ name, detail: note }) => name + "：" + note)).join("");
        button.setAttribute("aria-label", [entry.spell.nameZh, entry.spell.nameEn, ...timingLabels, sourceLabel, detail].filter(Boolean).join(" "));
        button.append(names, timing);
        button.addEventListener("click", () => entry.customSpell
          ? globalScope.TabletopCustomSpells.showDetail(entry.customSpell, button, { castable: true, entry, castNumbers: getEntryCastNumbers(entry) })
          : showSpellDetail(entry, button));
        const source = createElement("div", "tabletop-spell-card__source tabletop-source-tag");
        source.appendChild(createElement("span", "tabletop-spell-card__source-label", sourceLabel));
        // 物品法術：物品名稱後接剩餘次數；不能施放（次數不夠、沒有施法屬性）時整張卡變灰，仍可點開看說明與原因。
        if (entry.itemSpell) {
          const state = getItemSpellState(entry);
          if (state.pool) source.appendChild(createElement("span", "tabletop-spell-card__count", `${state.pool.left}/${state.pool.max}`));
          else if (entry.storedSpell && globalScope.SHARE_MODE === true) {
            source.appendChild(createElement("span", "tabletop-spell-card__count", `可施放 ${entry.storedSpell.maxUses} 次`));
          }
          if (state.blocked) card.classList.add("is-depleted");
        }
        const useMirrors = createSpellUseMirrors(entry, useControls);
        if (useMirrors) source.appendChild(useMirrors);
        card.append(button, source);
        if (detail) card.appendChild(createElement("span", "tabletop-spell-card__hint", detail));
        list.appendChild(card);
      });
      section.appendChild(list);
      return [{ key, section, cards, applyExpanded }];
    });
    elements.selectedSpellsSection.hidden = !spellFilterGroups.length;
    if (spellFilterGroups.length) applySpellFilters();
    else clearSpellFilters();
    elements.selectedSpells.replaceChildren(...spellFilterGroups.map(group => group.section));
    if (focusedGroupKey) {
      Array.from(elements.selectedSpells.querySelectorAll("button[data-spell-group-toggle]"))
        .find(button => button.dataset.spellGroupToggle === focusedGroupKey)
        ?.focus({ preventScroll: true });
    }
    if (focusedSpellId && !focusedUseId) {
      Array.from(elements.selectedSpells.querySelectorAll("button[data-spell-id]"))
        .find(button => button.dataset.spellId === focusedSpellId && button.dataset.spellSourceKey === focusedSourceKey)
        ?.focus({ preventScroll: true });
    }
    if (focusedUseId) {
      Array.from(elements.selectedSpells.querySelectorAll("input[data-spell-use-id]"))
        .find(input => input.dataset.spellUseId === focusedUseId && input.dataset.spellSourceKey === focusedSourceKey)
        ?.focus({ preventScroll: true });
    }
  }

  // 按鈕上的施法時間小標讀法術目錄的結構化施法時間（可有多種），儀式另列。
  function getSpellTimingLabels(spell, allowRitual = true) {
    const labels = (globalScope.SpellCatalog?.getCastingTimes(spell) || []).map(time => (
      typeof time === "string" ? SPELL_TIMING_LABELS[time] : time.minutes ? `${time.minutes}分鐘` : `${time.hours}小時`
    ));
    if (allowRitual && globalScope.SpellCatalog?.isRitual(spell)) labels.push("儀式");
    return [...new Set(labels)];
  }

  // 物品法術：castingTime 覆寫時只列那一種；儀式不列（從物品施放不是儀式）。
  function getItemSpellTimingLabels(entry) {
    const override = entry.itemSpell.action.castingTime;
    if (!override && entry.spell.source === "user") {
      const record = globalScope.TabletopCustomSpells?.getRecord(entry.spellId);
      if (record) return globalScope.TabletopCustomSpells.getTimingLabels(record);
    }
    const times = override ? [override] : (entry.storedSpell ? globalScope.SpellCatalog.getCastingTimes(entry.spell) : entry.spell.castingTimes);
    return [...new Set(times.map(time => (
      typeof time === "string" ? SPELL_TIMING_LABELS[time] : time.minutes ? `${time.minutes}分鐘` : `${time.hours}小時`
    )))];
  }

  /**
   * 給予法術的來源自己的施法屬性（entry.castAbility，spell-sources.js）和角色卡不同時：{ ability, label, modifier, saveDc, attackBonus, text }；
   * 一樣或沒有時 null（用角色卡的數字）。魔法物品的法術加值照算（同角色卡，getSpellCastingBreakdown）。
   */
  // 兼職（C6）：屬於起始職業以外會施法的職業的法術（玩家準備的，或職業、子職、魔能祈喚、書之魔契的來源）用那個職業的施法屬性。
  const CLASS_OWNED_SOURCES = new Set(["class", "subclass", "eldritch-invocation", "pact-tome", "wizard-spellbook"]);
  const classOwnsSource = entry => CLASS_OWNED_SOURCES.has(entry.spellSource)
    || (entry.spellSource === "granted" && (entry.sourceKey?.startsWith("user-sc-") || globalScope.SpellManagement?.isUserClassGrant?.(entry)));
  function getEntryClassAbility(entry) {
    if (!entry?.spellClass || (entry.spellSource && entry.spellSource !== "manual" && !classOwnsSource(entry))) return "";
    if (globalScope.SpellManagement?.isManual?.()) return "";
    const rowClasses = typeof globalScope.getMulticlassCastingRowClasses === "function" ? globalScope.getMulticlassCastingRowClasses() : [];
    return rowClasses.some(item => item.classId === entry.spellClass) ? globalScope.getCharacterSpellcastingAbility?.(entry.spellClass) || "" : "";
  }

  // 同一法術也可能來自其他職業、專長或種族。用職業能力施放時，數值與持續效果跟隨該職業。
  function getFeatureCastEntry(entry, method) {
    const classId = method?.classId;
    if (!classId) return entry;
    return { ...entry, spellClass: classId, spellSource: "class", sourceKey: method.resourceId,
      sourceLabel: method.label || entry.sourceLabel, castAbility: globalScope.getCharacterSpellcastingAbility?.(classId) || "" };
  }

  function getEntryCastNumbers(entry) {
    if (!entry || entry.itemSpell) return null;
    const classId = !entry.spellSource || entry.spellSource === "manual" || classOwnsSource(entry)
      ? entry.spellClass || "" : "";
    const primaryAbility = getFieldValue("spellcasting-ability");
    // 種族沿用主列只限血統允許的屬性。不能回傳 null，否則結算會再取主列。
    if (entry.spellSource === "race" && !entry.castAbility && primaryAbility) {
      const choices = globalScope.getRaceRules?.(getFieldValue("race"))?.castAbilityChoices;
      if (choices && !choices.includes(primaryAbility)) {
        const missingAbility = globalScope.UserContent.spellUsesCastingNumbers(entry.spellId);
        return { ability: "", modifier: null, saveDc: null, attackBonus: null, missingAbility,
          text: missingAbility ? "請先到法術頁選擇種族施法屬性" : "" };
      }
    }
    const ability = entry.castAbility || getEntryClassAbility(entry) || primaryAbility;
    if (!ability) return null;
    const label = globalScope.CharacterAbilityLabels?.[ability] || ability;
    const primary = getPrimaryCastNumbers(classId);
    if (ability === primaryAbility) {
      if (!primary.modified) return null;
      const numbers = { saveDc: parseModifier(primary.saveDc), attackBonus: parseModifier(primary.attack) };
      const modifier = primary.modifier ?? parseModifier(getFieldValue("spell-adjustment")) ?? 0;
      return { ability, label, modifier, ...numbers, text: `${label}・${formatCastNumbers(numbers)}` };
    }
    const breakdown = getCastingBreakdown(ability, classId);
    if (!breakdown) return null;
    const numbers = { saveDc: breakdown.saveDc.total, attackBonus: breakdown.attack.total };
    return { ability, label, modifier: breakdown.modifier, ...numbers, text: `${label}・${formatCastNumbers(numbers)}` };
  }

  function createSpellDetailContent(spell, entry = null, { hideSummonLinks = false, itemSummary, activeCast } = {}) {
    const content = createElement("div", "tabletop-spell-detail");
    const blocker = globalScope.TabletopMode?.getCastingBlocker?.(entry);
    if (blocker?.blocked) content.appendChild(createElement("p", "tabletop-cast-warning", blocker.note));
    else if (globalScope.TabletopMode?.getDruidForm?.() && !globalScope.TabletopMode.getDruidContext().rules.beastSpells) {
      // 獸形施法不能施放的法術已在上面寫出原因，其他法術不必再提醒材料限制。
      const mode = globalScope.TabletopMode;
      const { rules } = mode.getDruidContext();
      const note = rules.shapeSpells && !mode.canCastInDruidForm(rules) ? "荒野形態期間可施放「" + rules.shapeSpells.label + "」給予的法術。"
          : "變形期間仍可施法。";
      content.appendChild(createElement("p", "druid-resource-note", note));
    }
    const custom = entry?.itemSpell && spell.source === "user" ? globalScope.TabletopCustomSpells?.getRecord(spell.spellId) : null;
    if (!custom) content.appendChild(createElement("p", "tabletop-spell-detail__english", spell.nameEn));
    if (entry?.itemSpell) {
      const state = getItemSpellState(entry);
      content.appendChild(createElement("p", "tabletop-spell-detail__source", itemSummary ?? getItemSpellSummary(entry, { state })));
      if (state.blocked) content.appendChild(createElement("p", "druid-resource-note", state.blocked));
    } else if (entry?.sourceLabel) {
      content.appendChild(createElement("p", "tabletop-spell-detail__source", entry.sourceLabel));
      const castNumbers = getEntryCastNumbers(entry);
      if (castNumbers?.text) content.appendChild(createElement("p", "tabletop-spell-detail__source tabletop-spell-detail__ability", `施法屬性：${castNumbers.text}`));
    }
    const castNote = !entry?.storedSpell && globalScope.TabletopWizard?.castNote?.(spell.spellId, activeCast);
    if (castNote) content.appendChild(createElement("p", "tabletop-spell-detail__source", "本次施法：" + castNote));
    for (const { name, detail } of getCantripNotes(entry)) content.appendChild(createElement("p", "tabletop-spell-detail__source", `${name}：${detail}`));
    // 部分戲法按下「施法」就直接結算，先讓玩家知道這次會用掉哪些效果。
    if (entry && spell.level === 0 && !entry.itemSpell && !blocker?.blocked) {
      const rows = getCastEffectRows(entry, "cantrip");
      if (rows.length) {
        const effects = createElement("dl", "tabletop-cast-summary");
        effects.append(...rows);
        content.append(effects);
      }
    }
    const grant = resourceSpellGrant(entry) || (activeCast?.sourceKey && globalScope.getClassResourceSpellGrant?.(activeCast)?.resourceGrant);
    const grantText = grant && grantCostText(grant) + (grant.castNote || "");
    if (grantText) content.appendChild(createElement("p", "tabletop-spell-detail__source", grantText));
    if (custom) {
      const numbers = getItemSpellState(entry).numbers;
      content.appendChild(globalScope.TabletopCustomSpells.createDetailBody(custom, numbers ? { ...numbers, text: formatCastNumbers(numbers) } : null, entry.storedSpell));
    } else if (!entry?.missing) content.appendChild(createSpellDescriptionView(spell, {
      wildCompanion: isWildCompanionEntry(entry), stored: Boolean(entry?.storedSpell), hideSummonLinks, grant
    }));
    return content;
  }

  function isWildCompanionEntry(entry) {
    return entry?.sourceKey === "class-druid-wild-companion-find-familiar";
  }

  // 魔能長槍與斥力魔爆只影響契術師來源的指定戲法。
  const countFreeUses = entry => (globalScope.getSpellFreeUseControls?.(entry) || []).filter(({ canonical }) => canonical && !canonical.checked && !canonical.disabled).length;

  // 命中視窗能直接施放的斬技，每種施法方式與環階各列一項。超魔法等其他調整仍從法術頁施放。
  function getHitSpells() {
    const mode = globalScope.TabletopMode;
    return getSelectedSpellEntries().flatMap(entry => {
      if (!entry.spell || entry.customSpell || !globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.outcomes.some(outcome => outcome.onHit)
        || mode.getCastingBlocker(entry).blocked) return [];
      const options = mode.getSpellCastOptions(entry);
      const payments = options.methods.flatMap(method => method.id === "ritual" ? [] : method.id === "slot"
        ? options.slots.map(slot => ({ method: "slot", slotLevel: slot.level, resourceId: slot.resourceId, effectiveLevel: slot.level,
          label: `${slot.level} 環法術位（剩 ${slot.available}）` }))
        : [{ method: method.id, slotLevel: 0, resourceId: method.resourceId, startToken: method.startToken, effectiveLevel: method.effectiveLevel,
          label: method.id === "pact-slot" ? `${method.effectiveLevel} 環契約法術位（剩 ${method.available}）`
            : method.id === "free" ? `免費施法（剩 ${countFreeUses(entry)}）` : method.label }]);
      if (!payments.length) return [];
      const selected = payments.findIndex(item => item.method === options.defaultMethod
        && (item.method !== "slot" || item.slotLevel === options.defaultSlotLevel));
      return [{ entry, payments, selected: Math.max(0, selected) }];
    });
  }

  const getHitOutcomes = (entry, castResult) => getResolvedSpellOutcomes(entry, castResult, getResolutionCastNumbers(entry)).filter(outcome => outcome.onHit);

  // 斬技的傷害併入這次攻擊結算，這裡只扣資源、開始專注並記下持續效果。資源已變動時回傳 null。
  async function castHitSpell(entry, payment, trigger) {
    const previous = readConcentration();
    const result = globalScope.TabletopMode.commitSpellCastResource(entry, payment);
    if (!result?.ok) return null;
    entry = getFeatureCastEntry(entry, result);
    const committed = applyCastEffects(entry, result);
    const visibilityNote = onSpellCast(entry, committed);
    beginConcentration(entry, committed);
    const notes = [visibilityNote, recordSpellState(entry, committed, { intro: false }), endedConcentrationNote(previous)].filter(Boolean);
    if (!await afterClassCast(entry, committed, trigger)) return null;
    return { summary: describeCast(entry, committed), notes, maximize: committed.maxDamage };
  }

  const getCantripNotes = entry => [...(globalScope.TabletopWarlock?.getCantripNotes(entry) || []), ...(globalScope.TabletopDruid?.getCantripNotes(entry) || [])];

  function getClassSpellNotes(spellId) {
    const mark = spellId === "hunters-mark";
    if (!mark && spellId !== "divine-smite") return [];
    const classId = mark ? "ranger" : "paladin";
    const level = getClassLevel(classId);
    if (!level) return [];
    const ids = mark ? ["ranger-hunters-lore", "ranger-superior-hunters-prey", "ranger-relentless-hunter", "ranger-precise-hunter"]
      : ["paladin-smite-of-protection"];
    const notes = [];
    for (const feature of globalScope.getClassFeatureRules?.(classId) || []) {
      if (feature.level > level || !ids.includes(feature.id)) continue;
      const detail = feature.subclass ? globalScope.ActionPanel?.getClassOverviewDescription(classId, feature.id)
        : globalScope.ActionPanel?.getClassDescription(classId, feature.id);
      if (detail) notes.push({ name: feature.name, detail });
    }
    return notes;
  }

  // 法術原有的傷害骰與宿敵剋星共用於跑團說明、專注卡和攻擊結算。SRD 原文維持不變。
  function markDice(text) {
    const level = getClassLevel("ranger");
    const damage = level && globalScope.getClassValueText?.("ranger", "huntersMarkDice", { level });
    const base = globalScope.SpellCatalog.getCastMetadata("hunters-mark")?.outcomes.find(outcome => outcome.kind === "damage")?.formula;
    return damage && base ? text.replace(base, damage) : text;
  }

  function concentrationDuration(metadata, level) {
    const hours = metadata?.concentrationHours;
    if (!hours) return "";
    const tier = Math.max(...Object.keys(hours).map(Number).filter(min => min <= level));
    return hours[tier] ? "最長 " + hours[tier] + " 小時" : "";
  }

  // 穩定瞄準不限定目標，和精準追獵同時生效也只取高一次。
  // 固定優勢只有取高或抵銷，條件不符時則可能只有劣勢。
  const ROLL_COUNT_HINT = "沒有劣勢：擲 2 顆取高。\n同時有劣勢：互相抵銷，擲 1 顆。";
  // 只對特定目標或情況有優勢時用這兩段。不符合時沒有優勢可以抵銷，有劣勢就要取低。
  const describeCondition = (yes, no) => `${yes}：擲 2 顆取高。同時有劣勢就擲 1 顆。\n${no}：擲 1 顆。同時有劣勢就擲 2 顆取低。`;
  const FOLLOW_UP_HINT = describeCondition("符合", "不符合");
  const QUESTION_HINT = describeCondition("是", "不是");

  // unmarked：已知這次打的不是獵人印記的目標。
  function getAttackAdvantage({ innate = false, unmarked = false, ...attack } = {}) {
    const context = { ...attack, d20Kind: "attack" };
    const aim = globalScope.TabletopMode?.getSteadyAim?.();
    const invisible = globalScope.TabletopMode?.isInvisible();
    if (invisible || globalScope.TabletopAssassinRoll?.hasFeature() || globalScope.TabletopRanger?.getSightAttack?.() || globalScope.TabletopWarlock?.patron?.attackTarget()
      || globalScope.TabletopResolution?.hasFollowUps?.()) return trigger => chooseWithFollowUps(aim?.ready ? aim : null, innate, trigger, unmarked, context);
    if (!aim?.ready) return innate || context.canceled ? null : (unmarked ? null : getMarkAdvantage("", context)) || getGlowAdvantage(context);
    return async trigger => {
      const roll = await chooseAdvantage("穩定瞄準", aim.detail,
        () => aim.current(), { context })(trigger);
      return roll && { ...roll, aim };
    };
  }

  // 上一擊留下的優勢、隱形和其他來源合併成一次詢問。擲 2 顆不一定是打標記目標，所以不預先勾選印記傷害。
  async function chooseWithFollowUps(aim, innate, trigger, unmarked, context) {
    const field = globalScope.TabletopResolution.createFollowUpField();
    const round = globalScope.TabletopAssassinRoll?.createRound();
    const hiding = globalScope.TabletopRogue?.getHiding();
    const invisible = globalScope.TabletopMode?.isInvisible();
    const isMarked = () => !unmarked && Boolean(getMarkAdvantage());
    const marked = isMarked();
    const glowing = Boolean(getGlowAdvantage());
    const enabled = Boolean(globalScope.DiceRoller?.isEnabled?.());
    const sight = globalScope.TabletopRanger?.getSightAttack?.();
    const observer = sight && await sight.choose(trigger);
    if (sight && !observer) return null;
    const always = [aim && ["穩定瞄準", aim.detail],
      observer?.advantage && [sight.label, sight.detail],
      innate && ["天生術法", "術士法術的攻擊檢定有優勢。"]].filter(Boolean);
    const target = globalScope.TabletopWarlock?.patron?.attackTarget();
    const sources = [...always, target && [target.label, target.detail], invisible && ["隱形", "目標看不見你時，這次攻擊檢定有優勢。"],
      marked && ["精準追獵", "對獵人印記標記的生物進行攻擊檢定時有優勢。"],
      glowing && [getConcentrationName(GLOWING_TARGET), GLOWING_TEXT]].filter(Boolean);
    const isCurrent = () => (!sight || sight.current()) && (!target || target.current()) && (!field || field.isCurrent()) && (!hiding || hiding.isCurrent())
      && invisible === globalScope.TabletopMode?.isInvisible() && (!aim || aim.current()) && marked === isMarked() && glowing === Boolean(getGlowAdvantage())
      && enabled === Boolean(globalScope.DiceRoller?.isEnabled?.());
    if (sight && !sources.length && !field && !round) return isCurrent() ? {} : null;
    // 只有隱形時直接問玩家要判斷的事。
    const ask = round ? null : !sources.length ? field?.ask : invisible && !field && sources.length === 1
      ? { title: "目標看得見你嗎？", text: "你目前隱形。",
        hint: "看不見：擲 2 顆取高，劣勢擲 1 顆。\n看得見：擲 1 顆，劣勢擲 2 顆取低。" } : null;
    const roll = await chooseAdvantage(ask ? ask.title : [round?.name, ...sources.map(([name]) => name), ...(field?.names || [])].filter(Boolean).join("、"),
      ask ? ask.text : [...sources.map(source => source.join("：")), field?.text].filter(Boolean).join("\n"),
      isCurrent, { context, round, content: field?.element, manual: !enabled,
        hint: ask ? ask.hint : always.length ? ROLL_COUNT_HINT : sources.length || field ? FOLLOW_UP_HINT : "" })(trigger);
    return roll && { ...roll, ...(round && { firstRound: round.firstRound }), ...(aim && { aim }), followUps: field };
  }

  // 同名法術看這次實際採用的職業來源，不把物品、專長或其他職業的法術視為本職法術。
  function isClassSpell(entry, result = {}) {
    return Boolean(entry?.spellClass && (!result.classId || result.classId === entry.spellClass)
      && !entry.itemSpell && !entry.storedSpell && !result.storedSpell && !["item", "scroll"].includes(result.method)
      && (!entry.spellSource || entry.spellSource === "manual" || classOwnsSource(entry)));
  }

  const isSorcererSpell = (entry, result) => entry?.spellClass === "sorcerer" && isClassSpell(entry, result);

  function hasInnateAdvantage(entry) {
    return isSorcererSpell(entry) && Boolean(globalScope.TabletopMetamagic?.isInnateSorceryActive());
  }

  // 內建與房規的天生術法共用選項。已知劣勢會在逐擊結算時再核對，施法視窗先說明。
  function createInnateAttackField(advantage, change, ranged) {
    const context = { d20Kind: "attack", attack: "spell", ranged };
    const sources = globalScope.getTabletopRollSources(context);
    const low = sources.disadvantages;
    if (low?.length) return createElement("p", "tabletop-cast-form__hint",
      `天生術法的優勢與${low.join("、")}的劣勢抵銷，法術攻擊擲 1 顆。`);
    const field = createSelectField("法術攻擊檢定", [["advantage", "有優勢（天生術法）"], ["", "一般（另有劣勢，互相抵銷）"]],
      advantage ? "advantage" : "", value => change(value === "advantage"));
    for (const note of globalScope.TabletopResolution.getD20RollNotes(context, sources)) {
      field.append(createElement("small", "tabletop-cast-form__hint", note));
    }
    return field;
  }

  function describeCastManifestation(entry, result) {
    if (!isClassSpell(entry, result)) return "";
    const { spellClass } = entry;
    const feature = globalScope.getSelectedSubclass?.(spellClass)?.features
      .find(item => item.select?.castManifestation && item.level <= getClassLevel(spellClass));
    if (!feature) return "";
    const { id, choices, castManifestation } = feature.select;
    const value = globalScope.getCharacterClassControlValue(spellClass, id);
    const choice = choices.find(option => option.value === value);
    return choice ? `${castManifestation}：${choice.name}` : "";
  }

  function chooseAdvantage(title, message, isCurrent, { content, round, manual = false, hint = ROLL_COUNT_HINT, context, conditional = hint !== ROLL_COUNT_HINT } = {}) {
    return async trigger => {
      const known = context && globalScope.getTabletopRollSources?.(context);
      const advantages = [...new Set([...(context?.advantages || []), ...(known?.advantages || [])])];
      const notes = context ? globalScope.TabletopResolution.getD20RollNotes(context, known) : [];
      const high = !conditional || Boolean(context?.canceled || advantages.length);
      const low = Boolean(context?.canceled || known?.disadvantages.length || context?.disadvantages?.length);
      const reaction = !(low && high) && globalScope.TabletopResolution?.getCancelRollMode?.();
      const guidance = low ? high ? "優勢和劣勢抵銷，擲 1 顆。" : "符合優勢條件就抵銷，擲 1 顆。否則擲 2 顆取低。"
        : high ? ROLL_COUNT_HINT : hint;
      const actions = globalScope.TabletopResolution.d20Actions({ high, low, primary: low ? "" : "advantage", extra: reaction ? [reaction.action] : [] });
      const choice = await globalScope.TabletopResolution.askD20Mode({
        title, trigger, actions, ...(round ? { renderContent: round.configure(actions, high, low, content) } : { content }),
        message: [message,
          advantages.length && "優勢來源：" + advantages.join("、") + "。",
          (known?.disadvantages.length || context?.disadvantages?.length) && "劣勢：" + [...(known?.disadvantages || []), ...(context?.disadvantages || [])].join("、") + "。", ...notes, guidance, reaction?.hint].filter(Boolean).join("\n")
      });
      if (!isCurrent() || (round && !round.current()) || (!manual && !globalScope.DiceRoller?.isEnabled?.())) return null;
      // 情境不符而選單骰時，仍可另花資源取得優勢。已相抵或已用反應則確定擲一顆。
      const chosen = { modeOffered: true, modeChosen: choice !== "single" || high || low || Boolean(round?.advantage), reactionOffered: Boolean(reaction) };
      if (choice === "cancel-mode") return { ...chosen, count: 1, spendD20: reaction.spend };
      if (choice === "disadvantage") return { ...chosen, count: 2, keepLowest: true, disadvantage: true };
      return choice === "advantage" ? { ...chosen, count: 2, keepHighest: true } : choice === "single" ? { ...chosen, count: 1 } : null;
    };
  }

  // 閃耀斬專注期間，任何人攻擊發光的目標都有優勢。打的是不是同一個目標由玩家判斷。
  const GLOWING_TARGET = "shining-smite";
  const GLOWING_TEXT = "攻擊被照亮的目標時有優勢。";
  function getGlowAdvantage(context = { d20Kind: "attack" }) {
    const active = () => globalScope.TabletopMode?.getConcentrationSpellId?.() === GLOWING_TARGET;
    return active() ? chooseAdvantage(getConcentrationName(GLOWING_TARGET), "這次打的是被閃耀斬照亮的目標嗎？", active,
      { hint: QUESTION_HINT, context }) : null;
  }

  function getInnateAdvantage() {
    const active = () => Boolean(globalScope.TabletopMetamagic?.isInnateSorceryActive());
    return active() ? chooseAdvantage("天生術法", "術士法術的攻擊檢定有優勢。", active, { context: { d20Kind: "attack", attack: "spell" } }) : null;
  }

  // 目標由玩家判定。專注期間只在追蹤獵物或有精準追獵時提供取高，劣勢抵銷仍可選單骰。
  function getMarkAdvantage(skill = "", context = skill ? { d20Kind: "check", d20Target: skill } : { d20Kind: "attack" }) {
    const mode = globalScope.TabletopMode;
    if (mode?.getConcentrationSpellId?.() !== "hunters-mark") return null;
    const precise = () => globalScope.hasClassFeature?.("ranger", "ranger-precise-hunter", getClassLevel("ranger"));
    if (skill ? !["察覺", "求生"].includes(skill) : !precise()) return null;
    const cast = mode.getConcentrationCast();
    const sameActor = mode.captureCombatCheck();
    return async (trigger, manual = false) => {
      const roll = await chooseAdvantage(skill ? "獵人印記・" + skill : "精準追獵",
        skill ? "為了尋找標記目標而進行這次檢定時有優勢。" : "對獵人印記標記的生物進行攻擊檢定時有優勢。",
        () => sameActor() && mode.getConcentrationSpellId() === "hunters-mark" && mode.getConcentrationCast() === cast && (skill || precise()),
        { hint: FOLLOW_UP_HINT, context, manual: Boolean(skill && manual) })(trigger);
      return roll?.keepHighest && !skill ? { ...roll, markedTarget: true } : roll;
    };
  }

  // 標記一個目標，之後每次攻擊命中就追加傷害的專注法術。transfer 是目標倒下後改標記另一個生物的方式。
  const TARGET_MARKS = Object.freeze({
    "hunters-mark": Object.freeze({ classId: "ranger", condition: "命中標記目標", transfer: "轉移印記", usedNote: "\n攻擊結算時勾過，就不用再按。",
      transferText: range => `原目標 HP 降到 0 後，可改標記 ${range.replace("呎", " 呎")}內你看得見的另一個生物。專注時間接著算，不花免費次數或法術位。` }),
    hex: Object.freeze({ classId: "warlock", condition: "命中詛咒目標", transfer: "轉移詛咒", usedNote: "攻擊結算已追加時，請勿重複擲骰。",
      transferText: () => "原目標的 HP 降至 0 後，可在之後的回合詛咒另一個生物。保留剩餘的專注時間，不再消耗法術位。" })
  });
  const hasTargetMark = spellId => Object.hasOwn(TARGET_MARKS, spellId || "");

  // 舊存檔只記了專注法術，仍能依當前職業等級擲傷害，不推測當時的環階。
  function getTargetMark() {
    const mode = globalScope.TabletopMode;
    const spellId = mode?.getConcentrationSpellId?.();
    if (!hasTargetMark(spellId)) return null;
    const { classId, condition } = TARGET_MARKS[spellId];
    const spell = globalScope.SpellCatalog.getSpell(spellId);
    const meta = globalScope.SpellCatalog.getCastMetadata(spellId);
    const triggerIndex = meta?.outcomes.findIndex(row => row.kind === "damage");
    if (!spell || !(triggerIndex >= 0)) return null;
    const cast = mode.getConcentrationCast();
    const level = getClassLevel(classId);
    const sameActor = mode.captureCombatCheck();
    const [damage] = getResolvedSpellOutcomes({ spell, spellId, spellClass: cast?.spellClass }, { ...cast, triggerIndex }, cast?.numbers || {});
    if (!damage?.expression) return null;
    return {
      name: spell.nameZh, condition, targetMark: true, rule: { formula: damage.expression, fixedType: damage.damageType },
      ...(cast?.maxDamage ? { maximize: true } : {}),
      triggerLabel: meta.outcomes[triggerIndex].triggerLabel, damageTypeLabel: damage.damageTypeLabel,
      superior: spellId === "hunters-mark" && globalScope.hasClassFeature?.("ranger", "ranger-superior-hunters-prey", level),
      isCurrent: () => sameActor() && mode.getConcentrationSpellId() === spellId && mode.getConcentrationCast() === cast
        && level === getClassLevel(classId)
    };
  }

  const getMarkBenefits = () => [getTargetMark()].filter(Boolean);

  // 只在跑團網站版說明附上目前職業與子職已取得的效果。施法與命中仍各自結算。
  function getClassSpellText(spellId, text) {
    if (spellId === "hunters-mark") text = markDice(text);
    return [text, ...getClassSpellNotes(spellId).map(({ name, detail }) => `- ${name}：${detail}`)].join("\n");
  }

  // 法術說明本文（含網站版／SRD 版切換與野獸資料）；法術詳情與行動頁的荒野夥伴共用。
  // wildCompanion：網站版改用荒野夥伴施放時的說明；SRD 版是法術原文的譯文，不變。
  function createSpellDescriptionView(spell, { wildCompanion = false, stored = false, hideSummonLinks = false, grant } = {}) {
    // 只有 SRD 版的法術（從魔法物品施放）沒有網站版說明。
    if (spell.playable === false && typeof globalScope.createSpellVersionView === "function") return globalScope.createSpellVersionView(spell.spellId, null);
    const copy = createElement("div", "tabletop-spell-detail__copy");
    const text = String(grant?.tabletopDescription || grant?.description || (wildCompanion && globalScope.SpellCatalog?.getWildCompanionText(spell))
      || globalScope.SpellCatalog?.getTabletopText(spell) || spell.desc || "");
    const description = stored ? text : getClassSpellText(spell.spellId, text);
    if (typeof globalScope.appendSpellDescription === "function") {
      globalScope.appendSpellDescription(copy, spell.spellId, description, (target, text) => appendDiceText(target, text, spell), { hideSummonLinks });
    } else {
      appendDiceText(copy, description, spell);
    }
    return typeof globalScope.createSpellVersionView === "function"
      ? globalScope.createSpellVersionView(spell.spellId, site => site.appendChild(copy))
      : copy;
  }

  function appendDiceText(copy, description, spell) {
    if (!globalScope.DiceRoller?.isEnabled?.()) return void copy.appendChild(document.createTextNode(description));
    let cursor = 0;
    for (const match of description.matchAll(DICE_TOKEN_PATTERN)) {
      const expression = match[0].replace(/\s+/g, "").toLowerCase();
      copy.appendChild(document.createTextNode(description.slice(cursor, match.index)));
      const button = createElement("button", "tabletop-dice-expression", expression);
      button.type = "button";
      button.setAttribute("aria-label", `擲 ${expression}`);
      button.addEventListener("click", () => {
        globalScope.DiceRoller?.rollExpression?.(expression, {
          label: `${spell.nameZh} ${expression}`
        });
      });
      copy.appendChild(button);
      cursor = match.index + match[0].length;
    }
    copy.appendChild(document.createTextNode(description.slice(cursor)));
  }

  function parseModifier(value) {
    const normalized = String(value || "").trim().replace(/−/g, "-");
    if (!/^[+-]?\d+$/.test(normalized)) return null;
    const modifier = Number(normalized);
    return Number.isSafeInteger(modifier) ? modifier : null;
  }

  // 專注與施法對象是唯一的狀態來源。沒記錄對象的舊存檔不視為對自己施放。
  function getSelfRollEffect(cast) {
    if (!cast?.onSelf) return null;
    const rule = globalScope.SpellCatalog.getCastMetadata(cast.spellId)?.rollMode;
    if (!rule || rule.when) return null;
    const labels = globalScope.CharacterAbilityLabels;
    if (rule.saves) return { targets: rule.saves.map(id => id === "death" ? "死亡豁免" : labels[id] + "豁免") };
    if (rule.checks?.includes(cast.targetAbility)) return { targets: [labels[cast.targetAbility] + "檢定"] };
    if (rule.size && ["enlarge", "reduce"].includes(cast.sizeChange)) {
      return { targets: ["力量檢定", "力量豁免"], low: cast.sizeChange === "reduce" };
    }
    return null;
  }

  // 用既有的目標鍵，屬性延伸到技能與先攻、體質豁免延伸到專注均交給共用標記處理。
  function getRollMaps() {
    const cast = globalScope.TabletopMode?.getConcentrationCast?.();
    const advantages = {};
    const disadvantages = {};
    if (cast?.extended) advantages.專注 = ["延效法術"];
    const effect = getSelfRollEffect(cast);
    if (effect) {
      const label = globalScope.SpellCatalog.getSpell(cast.spellId).nameZh;
      const targets = effect.low ? disadvantages : advantages;
      for (const target of effect.targets) targets[target] = [label];
    }
    return { advantages, disadvantages };
  }

  function getRollSources({ d20Kind, d20Target }) {
    const spellId = globalScope.TabletopMode?.getConcentrationSpellId?.();
    const rule = spellId && globalScope.SpellCatalog.getCastMetadata(spellId)?.rollMode;
    const applies = rule?.when && ((rule.when === d20Kind && (d20Kind !== "self-save" || d20Target?.startsWith("save:"))) || rule.when === d20Target
      || (rule.when === "save:con" && d20Target === "concentration"));
    return { notes: applies ? [globalScope.SpellCatalog.getSpell(spellId).nameZh + "：" + rule.hint] : [] };
  }

  async function rollConcentrationSave(spellName, trigger) {
    const modifier = parseModifier(globalScope.TabletopMode?.getTabletopSaveValue?.("con") ?? getFieldValue("save-con"));
    if (modifier === null) {
      globalScope.AppDialog?.notify("無法取得體質豁免加值，請手動擲骰。", { tone: "warning" });
      return null;
    }
    const mode = globalScope.TabletopMode;
    const cast = mode.getConcentrationCast?.();
    const spellId = mode.getConcentrationSpellId();
    // 受傷後的豁免有難度，連同結果一起告訴玩家。平常自行加擲時只列總值。
    const [dc] = globalScope.TabletopMode.getConcentrationSaves();
    const result = await globalScope.TabletopResolution.rollD20({
      count: 1,
      sides: 20,
      modifier,
      includeModifier: true,
      label: `${spellName}專注體質豁免`, d20Kind: "self-save", d20Target: "concentration",
      beforeRoll: () => mode.getConcentrationSpellId() === spellId && mode.getConcentrationCast?.() === cast,
      bonusDie: globalScope.TabletopMode.getBlessing(),
      ...(dc === undefined ? {} : { describeTotal: total => globalScope.TabletopMode.describeConcentrationSave(total, dc) })
    }, trigger);
    if (result && mode.getConcentrationSpellId() === spellId && mode.getConcentrationCast?.() === cast) mode.settleConcentrationSave(result.total);
    return result;
  }

  // 專注紀錄指向的法術（自創法術也在法術目錄裡）。
  function getConcentrationSpell(spellId) {
    return globalScope.SpellCatalog?.getSpell(spellId) || null;
  }

  function getConcentrationName(spellId) {
    const state = globalScope.TabletopMode?.getConcentrationState?.(spellId);
    if (state) return state.label;
    const spell = getConcentrationSpell(spellId);
    return spell?.nameZh || globalScope.SpellCatalog?.getMissingSpellLabel?.(spellId) || `未知法術（${spellId}）`;
  }

  function restoreStableFocus(spellId = "", preferredTarget = null, sourceKey = "") {
    globalScope.requestAnimationFrame(() => {
      if (
        preferredTarget instanceof HTMLElement
        && preferredTarget.isConnected
        && !preferredTarget.closest("[inert]")
      ) {
        preferredTarget.focus({ preventScroll: true });
        return;
      }
      const currentPanel = globalScope.TabletopMode?.getPanel?.() || "overview";
      const selector = currentPanel === "spells"
        ? ".tabletop-spell-button[data-spell-id]"
        : currentPanel === "actions"
          ? ".tabletop-action-option[data-spell-id]"
          : "";
      const spellButton = selector
        ? Array.from(document.querySelectorAll(selector))
          .find(button => (
            button.dataset.spellId === spellId
            && (!sourceKey || button.dataset.spellSourceKey === sourceKey)
          ))
        : null;
      const target = spellButton || document.getElementById(`tabletop-tab-${currentPanel}`);
      target?.focus({ preventScroll: true });
    });
  }

  // 兼職預備（A3）：總等級（戲法傷害成長看這個；沒選職業時照等級欄，等級未填時 1 級），經 character-rules.js；
  // 純 Node 驗證（validate-tabletop-spellcasting.js）沒有那個函式時讀角色卡欄位。
  function getCharacterLevel() {
    if (typeof globalScope.getCharacterTotalLevel === "function") return Math.max(1, globalScope.getCharacterTotalLevel(null, { withoutClass: true }) || 1);
    return Math.max(1, Number.parseInt(document.getElementById("level")?.value || "1", 10) || 1);
  }

  // 某個職業的職業等級（職業能力看這個）：角色沒有這個職業時 0，等級未填時 1 級（同 getCharacterLevel）。純 Node 驗證時讀角色卡欄位。
  function getClassLevel(classId) {
    if (typeof globalScope.getCharacterClassLevel === "function") return globalScope.getCharacterClassLevel(classId);
    return (document.getElementById("class")?.value || "") === classId ? getCharacterLevel() : 0;
  }

  // 有這個職業時是職業 ID，否則空字串（只吃一個職業的舊函式用，例如 buildBlessedHealerRecovery）。
  const classIdIfPresent = classId => getClassLevel(classId) > 0 ? classId : "";

  // 屬性用有效值（含魔法物品，character-rules.js 的 getEffectiveAbilityValue）。
  function getAbilityModifier(abilityId) {
    const score = Number.parseInt((globalScope.getEffectiveAbilityValue?.(abilityId, castingEffects()) ?? document.getElementById(abilityId)?.value) || "10", 10);
    return Number.isFinite(score) ? Math.floor((score - 10) / 2) : 0;
  }

  // 子職能力依目前子職判斷（character-rules.js 的 hasClassFeature，以內容檔的能力 ID）；
  // 純 Node.js 驗證未載入職業資料時，視為預設子職：沿用職業與等級的判斷。
  function hasSubclassFeature(className, featureId, level, defaultClass, minimumLevel) {
    if (typeof globalScope.hasClassFeature === "function" && globalScope.getClassRules?.(className)) return globalScope.hasClassFeature(className, featureId, level);
    return className === defaultClass && level >= minimumLevel;
  }

  function buildLifeDiscipleModifier(spec = {}) {
    const className = String(spec.className || "");
    const characterLevel = Number.parseInt(spec.characterLevel, 10) || 0;
    const castMethod = String(spec.castMethod || "");
    const effectiveLevel = Number.parseInt(spec.effectiveLevel, 10) || 0;
    // 契約法術位（兼職，C6）也是法術位。
    if (!hasSubclassFeature(className, "cleric-disciple-of-life", characterLevel, "cleric", 3) || !["slot", "pact-slot"].includes(castMethod) || effectiveLevel < 1) {
      return null;
    }
    return Object.freeze({
      id: "cleric-life-disciple",
      label: "生命門徒",
      value: 2 + effectiveLevel,
      frequency: "once",
      kind: "healing",
      requiredTag: "restores-hit-points"
    });
  }

  function buildBlessedHealerRecovery(spec = {}) {
    const className = String(spec.className || "");
    const characterLevel = Number.parseInt(spec.characterLevel, 10) || 0;
    const castMethod = String(spec.castMethod || "");
    const effectiveLevel = Number.parseInt(spec.effectiveLevel, 10) || 0;
    if (
      !hasSubclassFeature(className, "cleric-blessed-healer", characterLevel, "cleric", 6)
      || !["slot", "pact-slot"].includes(castMethod)
      || effectiveLevel < 1
      || spec.restoresOtherCreatureHitPoints !== true
    ) return null;
    return Object.freeze({
      id: "cleric-blessed-healer",
      label: "神佑醫者",
      amount: 2 + effectiveLevel
    });
  }

  // 專注期間另行結算時無從得知是否仍在施法當回合，不再自動加上生命門徒。
  function getLifeDiscipleModifier(castResult) {
    return castResult.triggerIndex === undefined && buildLifeDiscipleModifier({
      className: classIdIfPresent("cleric"),
      characterLevel: getClassLevel("cleric"),
      castMethod: castResult.method,
      effectiveLevel: castResult.effectiveLevel
    });
  }

  function getSpellOutcomeBonuses(classId) {
    const magic = globalScope.TabletopMode?.getMagicEffects?.() || globalScope.getActiveMagicEffects?.();
    const grants = (globalScope.getActiveEffectSpellBonuses?.(globalScope.TabletopMode?.getEffectSources?.()) || [])
      .filter(grant => !grant.classId || grant.classId === classId);
    const bonuses = {};
    for (const [kind, key] of [["damage", "spellDamage"], ["healing", "spellHealing"]]) {
      const applicable = grants.filter(grant => grant[kind]);
      const value = (magic?.[key] || 0) + applicable.reduce((sum, grant) => sum + (Number.isInteger(grant[kind]) ? grant[kind] : 0), 0);
      const sources = [
        ...(magic?.sources || []).filter(source => source[key]).map(source => ({ label: source.label, bonus: source[key] })),
        ...applicable.map(grant => ({ label: grant.label, bonus: grant[kind] }))
      ];
      const dice = sources.map(source => source.bonus).filter(bonus => typeof bonus === "string");
      if (!value && !dice.length) continue;
      bonuses[kind] = { kind, value, dice, label: sources.map(source => `${source.label} +${source.bonus}`).join("、"), frequency: "each-roll",
        ...(kind === "healing" ? { requiredTag: "restores-hit-points" } : {}) };
    }
    return bonuses;
  }

  function getSpellOutcomeModifiers(entry, castResult) {
    const modifiers = Object.values(getSpellOutcomeBonuses(entry.spellClass));
    const damageType = castResult.damageType;
    const override = globalScope.TabletopWarlock?.patron?.damageOverride(castResult);
    const selectableDamageTypes = globalScope.SpellCatalog.getSelectableCastDamageTypes(entry.spellId);
    const castDamageTypes = override ? [override] : (selectableDamageTypes.length > 1
      ? (damageType ? [damageType] : [])
      : globalScope.SpellCatalog.getCastDamageTypes(entry.spellId))
      .map(type => type === castResult.transmute?.from ? castResult.transmute.to : type);
    const isDamageCantrip = entry.spell.level === 0 && entry.spellClass && globalScope.SpellCatalog.hasDamageOutcome(entry.spellId);

    if (
      isDamageCantrip
      && entry.spellClass === "cleric"
      && getClassLevel("cleric") >= 7
      && (globalScope.isCharacterClassOptionChecked?.("cleric-blessed-strikes-potent-spellcasting")
        ?? document.getElementById("cleric-blessed-strikes-potent-spellcasting")?.checked)
    ) modifiers.push({
      id: "cleric-potent-spellcasting",
      label: "牧師強力施法",
      value: getAbilityModifier("wis"),
      frequency: "each-roll"
    });

    if (
      isDamageCantrip
      && entry.spellClass === "druid"
      && getClassLevel("druid") >= 7
      && (globalScope.isCharacterClassOptionChecked?.("druid-elemental-fury-potent-spellcasting")
        ?? document.getElementById("druid-elemental-fury-potent-spellcasting")?.checked)
    ) modifiers.push({
      id: "druid-potent-spellcasting",
      label: "德魯伊強力施法",
      value: getAbilityModifier("wis"),
      frequency: "each-roll"
    });

    modifiers.push(...getOnceDamageModifiers(entry, castDamageTypes, {
      elementalType: document.getElementById("sorcerer-elemental-affinity-damage-type")?.value || "",
      hasFeature: (id, feature, level) => hasSubclassFeature(classIdIfPresent(id), feature, getClassLevel(id), id, level),
      modifier: getAbilityModifier
    }));

    const agonizingCantrips = globalScope.getAgonizingBlastSelections?.() || [];
    if (
      isDamageCantrip
      && entry.spellClass === "warlock"
      && agonizingCantrips.includes(entry.spellId)
    ) modifiers.push({
      id: `agonizing-blast-${entry.spellId}`,
      label: "苦痛魔爆",
      value: getAbilityModifier("cha"),
      frequency: "each-roll",
      requiresRoll: true
    });

    // 可分配的治療總量不變，分配給各生物後再個別加上生命門徒。
    const lifeDisciple = getLifeDiscipleModifier(castResult);
    if (lifeDisciple && !globalScope.SpellCatalog.hasCastOutcomeTag(entry.spellId, "divided-healing")) modifiers.push(lifeDisciple);

    return modifiers;
  }

  // 跑團帶入這次施法的傷害類型；PDF 帶入戲法可選的類型，標明加值適用的那一次傷害。
  function getOnceDamageModifiers(entry, castDamageTypes, { elementalType, hasFeature, modifier }) {
    const modifiers = [];
    // 自創法術由共用結算逐步比對實際傷害種類。
    if (hasFeature("sorcerer", "sorcerer-elemental-affinity", 6)
      && elementalType && (entry.customSpell || castDamageTypes.includes(elementalType))) {
      modifiers.push({
        id: "sorcerer-elemental-affinity",
        label: "元素親和",
        value: modifier("cha"),
        frequency: "once",
        requiresRoll: true,
        damageType: elementalType
      });
    }

    // 塑能師 10 級「強效塑能」：施放塑能學派的法師法術時，一次傷害擲骰加智力調整值。
    if (
      hasFeature("wizard", "wizard-empowered-evocation", 10)
      && entry.spellClass === "wizard"
      && globalScope.SpellCatalog.getSchool?.(entry.spellId) === "evocation"
    ) modifiers.push({
      id: "wizard-empowered-evocation",
      label: "強效塑能",
      value: modifier("int"),
      frequency: "once",
      requiresRoll: true
    });

    return modifiers;
  }

  function formatCastLevel(level) {
    return Number(level) === 0 ? "戲法" : `${Number(level)} 環`;
  }

  // 「豁免 DC 15・攻擊 +5」（只列有的數字）。
  function formatCastNumbers(numbers) {
    return [Number.isInteger(numbers.saveDc) ? `豁免 DC ${numbers.saveDc}` : "",
      Number.isInteger(numbers.attackBonus) ? `攻擊 ${numbers.attackBonus < 0 ? "" : "+"}${numbers.attackBonus}` : ""].filter(Boolean).join("・");
  }

  function createSummaryRow(term, detail) {
    const row = createElement("div", "tabletop-cast-summary__row");
    row.append(createElement("dt", "", term), createElement("dd", "", detail));
    return row;
  }

  // 換專注會讓前一個法術結束。內建、自創、卷軸與儲存的法術共用同一句提示。
  function createConcentrationWarning() {
    const element = createElement("p", "tabletop-cast-warning");
    element.setAttribute("aria-live", "polite");
    element.hidden = true;
    return { element, update(name) {
      element.textContent = name ? `施放後，${name}會結束。你同時只能專注 1 個法術。` : "";
      element.hidden = !name;
    } };
  }

  // 沒有換掉其他專注時的說明。
  const concentrationText = (spellId, currentId) => currentId !== spellId ? "施放後開始專注"
    : hasTargetMark(spellId) ? `已在專注這個法術。原目標倒下後，按「${TARGET_MARKS[spellId].transfer}」就能換目標，不用重新施放。`
      : "重新施放，時間重新計算";

  // 施法前正在專注的法術。名稱先記下，換掉後狀態紀錄可能已經移除。
  function readConcentration() {
    const id = globalScope.TabletopMode?.getConcentrationSpellId?.() || "";
    return id ? Object.freeze({ id, name: getConcentrationName(id) }) : null;
  }

  // 專注換到這次的法術後，施法結果點名前一個已結束的法術。
  function endedConcentrationNote(previous) {
    const currentId = globalScope.TabletopMode?.getConcentrationSpellId?.() || "";
    return previous && currentId && currentId !== previous.id
      ? `${previous.name}已結束。${globalScope.TabletopMode.getStopNote(previous.id)}` : "";
  }

  // 「已施放療傷術。消耗 1 個 1 環法術位（4 → 3）。」從消耗看不出實際環階時另外註明。
  function describeCast(entry, castResult) {
    const { spell } = entry;
    const { method, effectiveLevel, metamagic } = castResult;
    const raised = effectiveLevel > spell.level && (!["slot", "pact-slot"].includes(method) || metamagic?.levelBonus > 0);
    const points = metamagic?.cost ? `，另消耗 ${metamagic.cost} 點術法點` : "";
    const cost = method === "free" ? globalScope.TabletopMode.formatFreeSpellCastCost(entry, { spent: true }) + points
      : castResult.resourceLabel === "不消耗資源" ? "" : castResult.resourceLabel;
    return `已施放${spell.nameZh}${raised ? `（${formatCastLevel(effectiveLevel)}）` : ""}。${cost ? cost.replace(/。$/u, "") + "。" : ""}`
      + describeCastManifestation(entry, castResult);
  }

  // 施法視窗的摘要：消耗與會影響這次結果的列直接列出，來源等收在「施法細節」，不重複上方已有的資訊。
  // 更新內容時保留展開狀態。內建、自創、卷軸與物品施法共用。
  function createCastSummary() {
    const element = createElement("div", "tabletop-cast-overview");
    const main = createElement("dl", "tabletop-cast-summary");
    main.dataset.castSummary = "true";
    const details = createElement("details", "tabletop-cast-details");
    const more = createElement("dl", "tabletop-cast-details__list");
    details.append(createElement("summary", "", "施法細節"), more);
    element.append(main, details);
    return { element, main, update(rows, detailRows) {
      main.replaceChildren(...rows);
      main.hidden = !rows.length;
      more.replaceChildren(...detailRows);
      details.hidden = !detailRows.length;
    } };
  }

  const slotCostText = slot => slot ? `1 個 ${slot.level} 環法術位（${slot.available} → ${slot.available - 1}）` : "沒有可用法術位";

  function getCastingWeapon(hand, attackMode, options, radiant = false) {
    if (!Number.isInteger(options.modifier)) return null;
    return globalScope.TabletopActions?.getResolutionAttack?.({
      kind: "weapon", mode: attackMode, ability: "spellcasting", hand
    }, { spellcastingModifier: options.modifier, spellcastingAbility: options.ability, trueStrike: true, radiant }) || null;
  }

  const hasLifeHealingChoice = row => row?.autoOnCast && row.modifierTags?.some(tag =>
    tag === "single-healing-target" || tag === "multiple-healing-targets");

  function getSpellHealingTarget(outcomes, lifeDomain = false) {
    // 生命領域以同一次選擇決定自己是否受療，以及神佑醫者是否觸發。
    // 需要玩家分配總量的法術只詢問有無治療他人，不能把整池套用在自己身上。
    const healing = outcomes.find(row => hasLifeHealingChoice(row) && (lifeDomain || row.target === "choice"));
    const control = globalScope.TabletopResolution.createHealingTargetControl(
      outcomes.map(effect => ({ effect: effect === healing ? { ...effect, target: "choice" } : effect }))
    );
    if (healing) {
      if (healing.modifierTags.includes("multiple-healing-targets")) control.add("both", "自己和他人");
      if (outcomes.some(row => row.autoOnCast && row.kind === "damage")) control.add("none", "不治療");
    }
    return control;
  }

  // 恢復所有 HP 的法術沒有治療骰。能多指定一個生物時，自己和他人可以同時受治療。
  function getFullHealingTarget(canTargetTwo) {
    const control = globalScope.TabletopResolution.createHealingTargetControl([{ effect: { kind: "healing", target: "choice" } }]);
    if (canTargetTwo) control.add("both", "自己和他人");
    return control;
  }

  const healsAnother = target => target === "display" || target === "both" || target === "companion";
  const canHealAnother = spellId => Boolean(globalScope.SpellCatalog.getCastMetadata(spellId)?.fullHealing)
    || globalScope.SpellCatalog.hasCastOutcomeTag(spellId, "can-restore-other-creature-hit-points");
  const dividedHealingNote = bonus => `分配後，每個受治療的生物另加 ${bonus.value} 點 HP`;

  const NO_CAST_METHOD = "沒有可用的法術位，也沒有其他施法方式。";

  function unavailableCastMessage(entry, options) {
    if (options?.grantShortage) {
      const { label, cost, remaining, unit } = options.grantShortage;
      return `施放需要 ${cost} ${unit}${label}，目前剩 ${remaining} ${unit}。請先恢復資源。`;
    }
    if (entry.resourceKey && ["class", "subclass"].includes(entry.spellSource)) return "目前無法使用這項能力。請重新選擇施法來源。";
    if (entry.resourceKey) return globalScope.UserContent.spellResourceUnavailableMessage(entry.resourceKey);
    return NO_CAST_METHOD;
  }

  // 法術的生命骰可以跨職業合擲，與短休逐顆加體質、回滿即停止不同。
  function createSpellHitDiceControl(entry, getCast, clearError) {
    if (!globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.hitDiceHealing) return null;
    const element = createElement("fieldset", "tabletop-cast-form__methods");
    const preview = createElement("p", "tabletop-cast-form__single");
    preview.setAttribute("aria-live", "polite");
    const manual = createElement("label", "tabletop-cast-form__field");
    const total = document.createElement("input");
    total.type = "number";
    total.dataset.stateTransient = "true";
    total.addEventListener("input", clearError);
    manual.append(createElement("span", "", "實體骰治療總值（含上方加值）"), total);
    let key = "";
    let rows = [];
    function read() {
      const cast = getCast();
      const numbers = getResolutionCastNumbers(entry, cast);
      const context = globalScope.TabletopMode.getHitDiceContext();
      const pools = context.entries.filter(pool => pool.remaining > 0);
      const limit = Math.min(cast.effectiveLevel, context.remaining);
      const currentKey = JSON.stringify([pools, limit, numbers.modifier, globalScope.DiceRoller.isEnabled()]);
      if (key !== currentKey) return { pools, limit, key: currentKey };
      if (!limit) return { error: "沒有可用的生命骰。" };
      if (!Number.isInteger(numbers.modifier)) return { error: cast.storedSpell
        ? "儲法快照缺少施法屬性調整值，請重新儲法。" : "請先設定施法屬性調整值。" };
      if (context.hp === null || !(context.maximumHp > 0)) return { error: "請先設定目前與最大 HP。" };
      const spent = rows.map(({ pool, select }) => ({ ...pool, count: Number(select.value) })).filter(p => p.count);
      if (spent.some(p => !Number.isInteger(p.count) || p.count < 1 || p.count > p.remaining)) return { error: "選取的生命骰數量無效。" };
      const count = spent.reduce((sum, p) => sum + p.count, 0);
      if (!count || count > limit) return { error: `請選擇 1～${limit} 顆生命骰，目前選了 ${count} 顆。` };
      const hitDiceFormula = spent.map(p => `${p.count}d${p.die}`).join("+");
      const outcomes = getResolvedSpellOutcomes(entry, { ...cast, hitDiceFormula }, numbers);
      const [row] = buildRollEntries(entry, cast, numbers, outcomes);
      if (!row || (row.expression && !globalScope.DiceRoller.canRollExpression(row.expression))) return { error: "無法計算這次治療。" };
      if (row.expression && !globalScope.DiceRoller.isEnabled()) {
        const bound = formula => Math.max(0, globalScope.SpellCatalog.getExpressionMaximum(formula));
        return { spent, count, row, manual: true, min: bound(row.expression.replace(/d\d+/gi, "d1")), max: bound(row.expression) };
      }
      return { spent, count, row };
    }
    function update() {
      let data = read();
      if (data.key) {
        key = data.key;
        element.replaceChildren(createElement("legend", "", data.limit ? `消耗生命骰（至多 ${data.limit} 顆）` : "消耗生命骰"));
        rows = data.pools.map((pool, index) => {
          const label = createElement("label", "tabletop-cast-form__field");
          const select = document.createElement("select");
          select.dataset.stateTransient = "true";
          for (let n = 0; n <= Math.min(data.limit, pool.remaining); n++) select.add(new Option(n + " 顆", String(n)));
          select.value = index ? "0" : "1";
          select.addEventListener("change", () => { clearError(); update(); });
          label.append(createElement("span", "", `${pool.name} d${pool.die}（剩 ${pool.remaining} 顆）`), select);
          element.append(label);
          return { pool, select };
        });
        element.append(preview, manual);
        data = read();
      }
      preview.textContent = data.error || `消耗 ${data.count} 顆，回復 ${data.row.expression || data.row.fixed} HP`;
      manual.hidden = !data.manual;
      if (data.manual) {
        total.min = String(data.min);
        total.max = String(data.max);
        total.placeholder = `${data.min}～${data.max}`;
      }
      total.value = "";
    }
    function prepare() {
      const data = read();
      if (data.key) {
        update();
        return { error: "生命骰或施法數值已變更，請重新確認。" };
      }
      if (data.error) return data;
      let row = { ...data.row, min: 0 };
      if (data.manual) {
        const value = total.valueAsNumber;
        if (!Number.isSafeInteger(value) || value < data.min || value > data.max) {
          return { error: `請輸入實體骰的治療總值（${data.min}～${data.max}）。` };
        }
        row = { ...row, expression: "", fixed: value };
      }
      return { spent: data.spent, row };
    }
    return { element, update, prepare };
  }

  // 法術位、物品或卷軸已確認消耗後才寫回生命骰。先扣足本次所選的每一顆，再由共用結算限制回復上限。
  function spendSpellHitDice(plan) {
    let control;
    for (const pool of plan.spent) {
      control = globalScope.setCharacterHitDiceRemaining(pool.classId, pool.remaining - pool.count);
    }
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // 一般施法、卷軸、物品和儲法共用。選項只屬於這一次施法，狀態變動時不重設已選的值。
  function createCastChoices(metadata, onChange) {
    const fields = [];
    const choice = {};
    const forms = metadata?.summon?.forms || [];
    const outcomes = metadata?.outcomes || [];
    function add(label, options, apply) {
      const field = createElement("label", "tabletop-cast-form__field");
      const select = document.createElement("select");
      select.dataset.stateTransient = "true";
      for (const [value, name] of options) select.add(new Option(name, value));
      apply(select.value);
      select.addEventListener("change", () => { apply(select.value); onChange(); });
      field.append(createElement("span", "", label), select);
      fields.push(field);
      return field;
    }
    if (outcomes.some(o => o.targetHealth)) {
      add("目標生命值", [["full", "全滿"], ["injured", "未滿"]], value => { choice.targetHealth = value; });
    }
    const roll = metadata?.rollMode;
    if (roll && !roll.when) {
      const options = roll.checks ? roll.checks.map(id => [id, globalScope.CharacterAbilityLabels[id] + "檢定有優勢"])
        : roll.size ? [["enlarge", "變巨，力量檢定與豁免有優勢"], ["reduce", "縮小，力量檢定與豁免有劣勢"]]
          : [["self", "自己也受益，套用豁免優勢"]];
      add("這次法術對自己的影響", [["other", "未選自己，手動處理其他目標"], ...options], value => {
        choice.spellTarget = value === "other" ? "other" : "self";
        if (roll.checks) choice.targetAbility = value === "other" ? "" : value;
        if (roll.size) choice.sizeChange = value === "other" ? "" : value;
      });
    }
    const extraDice = outcomes.find(o => o.onHit?.fiendOrUndeadDice)?.onHit.fiendOrUndeadDice;
    if (extraDice) {
      add("目標類型", [["other", "其他生物"], ["fiend-or-undead", `邪魔或不死生物（+${extraDice}）`]],
        value => { choice.fiendOrUndead = value === "fiend-or-undead"; });
    }
    if (outcomes.some(o => o.onHit)) {
      add("觸發攻擊結果", [["hit", "命中"], ["critical", "重擊（傷害骰加倍）"]], value => { choice.critical = value === "critical"; });
    }
    if (metadata?.weaponBuff) {
      const weapons = ["main", "off"].map(hand => globalScope.getSpellWeaponTarget(hand)).filter(Boolean);
      add("受術武器", [["", "其他非魔法武器（手動結算）"], ...weapons.map(w => [
        w.weaponHand, (w.weaponHand === "main" ? "主手・" : "副手・") + w.weaponName
      ])], hand => {
        const weapon = weapons.find(w => w.weaponHand === hand);
        Object.assign(choice, weapon || { weaponHand: "", weaponName: "", weaponUid: "" });
      });
    }
    if (outcomes.some(o => o.halfOnMiss)) {
      add("觸發攻擊結果", [["hit", "命中"], ["miss", "未命中（主目標傷害減半）"]], value => { choice.missed = value === "miss"; });
    }
    if (forms.length) {
      add("召喚形態", forms.map(form => [form.id, form.name]), value => {
        choice.summonForm = value;
        const form = forms.find(item => item.id === value);
        if (form?.damageType) choice.damageType = form.damageType;
      });
    } else {
      const types = globalScope.getSpellSummonTypes?.(metadata?.spellId);
      if (types?.length) add("召喚物類型", types, value => { choice.summonForm = value; });
    }
    const upgrade = metadata?.chooseUpcastDamage && add("升環加骰", outcomes.filter(o => o.upcastDice)
      .map(o => [o.damageType, globalScope.SpellCatalog.damageTypeLabels[o.damageType]]), value => { choice.damageType = value; });
    return {
      fields,
      weaponChanged: () => choice.weaponHand && !globalScope.matchesSpellWeapon(choice, choice.weaponHand),
      controlsDamage: forms.some(form => form.damageType),
      read(level) {
        if (upgrade) {
          upgrade.hidden = level <= metadata.baseLevel;
          if (upgrade.hidden) return { ...choice, damageType: "" };
        }
        return { ...choice };
      }
    };
  }

  function createSelectField(label, options, value, change) {
    const field = createElement("label", "tabletop-cast-form__field");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    select.setAttribute("aria-label", label);
    options.forEach(([id, name]) => select.add(new Option(name, id)));
    select.value = value;
    select.addEventListener("change", () => change(select.value));
    field.append(createElement("span", "", label), select);
    return field;
  }

  function concentrationField(spellId, feature, skip, change) {
    return createSelectField("專注", [["", globalScope.SpellCatalog.getSpellHeader(spellId).duration],
      ["free", `免專注，持續 ${feature.concentrationFree.durationMinutes} 分鐘（${feature.label}）`]], skip ? "free" : "",
    value => change(value === "free"));
  }

  // 已取得的職業能力若調整特定法術的成分或專注，不論從哪個來源施放都適用，例如與龍同行。
  function getSpellFeature(spellId) {
    for (const { classId, subclassId, level } of globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || []) {
      for (const feature of globalScope.getClassFeatureRules?.(classId, subclassId) || []) {
        const spell = feature.level <= level && feature.spells?.find(item => item.id === spellId
          && (item.materialFree || (item.concentrationFree && (item.concentrationFree.fromLevel ?? 1) <= level)) && (item.level ?? feature.level) <= level);
        if (spell) return { label: spell.concentrationFree?.label || feature.name, materialFree: spell.materialFree === true,
          concentrationFree: (spell.concentrationFree?.fromLevel ?? 1) <= level ? spell.concentrationFree : null };
      }
    }
    return null;
  }

  // 免除可由精妙法術省略的成分時，標價或消耗的材料仍須在施法摘要中列出。
  const skipsOrdinaryComponents = (entry, method) => method === "item" || method === "spell-points"
    || Boolean(["grant-resource", "free"].includes(method) && resourceSpellGrant(entry)?.noComponents);

  function patronControl(entry) {
    const control = globalScope.TabletopWarlock?.patron?.castControl(entry, !entry.castWithFeature && isClassSpell(entry));
    if (!control) return null;
    // 同一張法術卡可能改由別的職業能力施放。預覽和扣費後都以實際採用的來源為準。
    const applies = method => !method?.classId || method.classId === entry.spellClass;
    return { ...control,
      update(method) {
        control.element.hidden = !applies(method);
        return this.read(method);
      },
      read: method => applies(method) ? control.read() : {}
    };
  }

  // 預覽、超魔法與施法結算依本次選擇讀取射程和成分，不改寫法術目錄。
  function getCastTraits(entry, choices) {
    const traits = globalScope.TabletopWizard?.getIllusion?.(entry.spellId, choices?.illusion)?.traits
      || globalScope.SpellCatalog.getCastTraits(entry.spellId);
    return choices?.omitVerbal && traits ? { ...traits, components: traits.components.filter(part => part !== "V" && part !== "S") } : traits;
  }

  function breaksHiding(entry, method, metamagic, choices) {
    return globalScope.TabletopRogue?.getHiding() && !skipsOrdinaryComponents(entry, method) && !metamagic?.keys.includes("subtle")
      && getCastTraits(entry, choices)?.components?.includes("V");
  }

  // 以施法屬性使用武器的戲法，只有達到取得額外傷害骰的級距，才有法術本身的傷害。
  function hasSpellDamage(spellId) {
    if (globalScope.hasSpellSummon?.(spellId)) return false;
    const catalog = globalScope.SpellCatalog;
    return catalog.hasDamageOutcome(spellId) || Boolean(catalog.getCastMetadata(spellId)?.outcomes.some(row => row.attack === "weapon-spellcasting")
      && catalog.resolveCastOutcomes(spellId, { characterLevel: getCharacterLevel() }).some(row => row.weaponBonusDamage));
  }

  // 施法前只預覽。扣費成功後鎖定適用的效果，先消耗舊狀態，避免這次施法新取得的效果回頭套用。
  function getCastEffects(entry, methodId = "") {
    const surge = globalScope.TabletopSurge;
    if (!surge) return [];
    const effects = [];
    const quick = surge.effect("quickCast");
    const save = surge.effect("saveDisadvantage");
    const damage = surge.effect("maxDamage");
    const traits = (quick || save) && globalScope.SpellCatalog.getCastTraits(entry.spellId);
    const override = entry.itemSpell?.action?.castingTime;
    if (quick && !["ritual", "random", "feature-cleric-divine-intervention"].includes(methodId) && !methodId.startsWith("state-")
      && (override ? override === "action" : traits?.castingTimes?.includes("action"))) {
      effects.push({ key: "quickCast", state: quick, note: "改用附贈動作施放" });
    }
    if (save && traits?.hasSave) effects.push({ key: "saveDisadvantage", state: save, note: "目標對抗此法術的豁免有劣勢" });
    if (damage && hasSpellDamage(entry.spellId)) {
      effects.push({ key: "maxDamage", state: damage, note: "法術傷害骰取最大值" });
    }
    return effects;
  }

  function getCastEffectRows(entry, methodId) {
    const rows = getCastEffects(entry, methodId).map(({ state, note }) => createSummaryRow(state.label, note));
    const save = globalScope.TabletopTrickster?.turnSaveEffect(entry);
    if (save) rows.push(createSummaryRow(save.label, save.note));
    return rows;
  }

  function applyCastEffects(entry, result) {
    // 先記下施法當下的條件。稍後詠唱可能解除躲藏，這項效果也不會寫入專注。
    const save = !result.skipSave && globalScope.TabletopTrickster?.turnSaveEffect(entry);
    if (save) result = { ...result, turnSaveNote: save.label + "：" + save.note };
    // 自願接受、因此完全不需豁免的目標，不消耗下一次豁免的效果。
    const effects = getCastEffects(entry, result.method).filter(effect => !result.skipSave || effect.key !== "saveDisadvantage");
    if (!effects.length) return result;
    const cast = { ...result, castEffectNote: effects.map(effect => effect.note + "。").join("") };
    for (const { key, state } of effects) {
      cast[key] = true;
      if (key !== "quickCast") globalScope.TabletopMode.endState(state.id, "", { silent: true });
    }
    return cast;
  }

  // 先鎖定這次施法消耗的效果與專注，再結算職業能力。切換角色後不再套用後續效果。
  async function afterClassCast(entry, result, trigger) {
    const patron = globalScope.TabletopWarlock?.patron;
    const surge = ["slot", "pact-slot"].includes(result.method) && isSorcererSpell(entry, result) && globalScope.TabletopSurge;
    const veil = globalScope.TabletopVeil?.active();
    if (!patron && !surge && !veil) return true;
    const current = globalScope.TabletopMode.captureCombatCheck();
    if (veil) {
      await globalScope.TabletopVeil.afterCast(entry, result, trigger);
      if (!current()) return false;
    }
    if (patron) await patron.afterCast(entry, result, trigger);
    if (surge && current()) await surge.afterCast(entry, result, getStableSpellTrigger(entry, trigger));
    return current();
  }

  // 只在施法已成立時處理。含詠唱的法術先結束躲藏，再判斷法術攻擊是否有優勢。
  function onSpellCast(entry, result) {
    const mode = globalScope.TabletopMode;
    let note = mode.endOffensiveInvisibility("施法");
    if (breaksHiding(entry, result.method, result.metamagic, result)) {
      mode.endState("rogue-cunning-action", "", { silent: true });
      note += "詠唱使躲藏結束。";
    }
    return note + (result.castEffectNote || "") + (result.turnSaveNote ? result.turnSaveNote + "。" : "");
  }

  // 超魔法適用條件用到的本次施法資料。召喚法術列出的類型屬於召喚物的攻擊，不是法術本身的傷害。
  function getMetamagicContext(entry, { methodId, metadata, damageType = "", ...details }) {
    const customSpell = entry.customSpell || (entry.spell?.source === "user" ? globalScope.TabletopCustomSpells?.getRecord(entry.spellId) : null);
    const catalog = globalScope.SpellCatalog;
    const selectable = customSpell ? [] : catalog.getSelectableCastDamageTypes(entry.spellId);
    const summons = metadata?.summon || globalScope.hasSpellSummon?.(entry.spellId);
    const damageTypes = customSpell ? customSpell.resolution?.map(step => step.effect?.damageType).filter(Boolean)
      : summons ? [] : selectable.length > 1 ? [damageType] : catalog.getCastDamageTypes(entry.spellId);
    return {
      traits: getCastTraits(entry, details), methodId,
      damageTypes: details.damageOverride ? [details.damageOverride] : damageTypes && [...new Set(damageTypes)],
      reservedPoints: getGrantPointCost(entry, methodId),
      castEffects: getCastEffects(entry, methodId).map(effect => effect.key).concat(details.handTiming === "bonus" ? ["quickCast"] : []),
      concentrationHours: metadata?.concentrationHours, material: catalog.getSpellHeader(entry.spellId)?.material,
      noComponents: skipsOrdinaryComponents(entry, methodId), ...details
    };
  }

  // 這次施法本身就以術法點支付時，和超魔法合計檢查。
  function getGrantPointCost(entry, methodId) {
    if (methodId === "spell-points") return entry.spell.level;
    const grant = methodId === "grant-resource" && globalScope.getClassResourceSpellGrant?.(entry);
    return grant && grant.resourceKey === globalScope.TabletopMetamagic?.pointsKey ? grant.resourceCost : 0;
  }

  // 卷軸不耗法術位、不升環，確認後由呼叫端用掉卷軸。物品依花費次數決定環階，確認時扣物品的次數池。
  async function requestCastConfiguration(entry, trigger, cantrip = false, scroll = null, item = null, showDialog = globalScope.AppDialog.showContent) {
    const customItemSpell = item && entry.spell.source === "user" ? globalScope.TabletopCustomSpells.getRecord(entry.spellId) : null;
    const metadata = globalScope.SpellCatalog.getCastMetadata(entry.spellId) || { outcomes: [], hasUpcastEffect: Boolean(customItemSpell?.resolution?.length) };
    const lifeDomain = hasSubclassFeature(classIdIfPresent("cleric"), "cleric-disciple-of-life", getClassLevel("cleric"), "cleric", 3);
    const creation = globalScope.TabletopBard?.getCreationNote(entry.spellId);
    const creationNote = creation && createElement("p", "tabletop-cast-form__hint", "創世之言：" + creation.choose);
    const divided = globalScope.SpellCatalog.hasCastOutcomeTag(entry.spellId, "divided-healing") ? metadata.outcomes[0].fixed : 0;
    const companionSpell = globalScope.TabletopRanger?.getCompanionSpell?.(entry.spellId);
    const healingTarget = divided ? globalScope.TabletopCleric.createDividedHealingControl(divided,
      () => getLifeDiscipleModifier({ method: methodId, effectiveLevel: getEffectiveLevel() })?.value || 0,
      () => blessedHealerEligible && getBlessedHealerRecovery({ method: methodId, effectiveLevel: getEffectiveLevel() }, true)?.amount || 0,
      () => { clearError(); updateSummary(); })
      : customItemSpell?.resolution?.length ? globalScope.TabletopResolution.createHealingTargetControl(customItemSpell.resolution)
      : metadata.fullHealing ? getFullHealingTarget(Boolean(creation)) : getSpellHealingTarget(metadata.outcomes, lifeDomain || companionSpell?.healing);
    const cleric = globalScope.TabletopCleric;
    const restoration = cleric?.createRestorationControl(metadata.endConditions, () => { clearError(); updateSummary(); });
    const selfOnly = entry.spellId === "invisibility" && entry.spellSource === "eldritch-invocation"
      && eldritchInvocations.some(item => item.id === "warlock-one-with-shadows" && globalScope.getBuiltinInvocationSpellKey(item) === entry.sourceKey);
    const blessing = cleric?.createBlessingControl(entry.spellId, () => { clearError(); updateSummary(); }, selfOnly);
    // 專注希望信標時才詢問。這次施法若會取代專注，信標隨之結束。
    const hitNote = metadata.outcomes.some(outcome => outcome.onHit)
      && createElement("p", "tabletop-cast-warning", "按「攻擊結算」時已經選過的話，不用再施放，否則會重複消耗。");
    const beacon = cleric?.createBeaconControl(!requiresConcentration(entry) && !hasSupremeHealing()
      && (customItemSpell?.resolution ? customItemSpell.resolution.some(({ effect }) => effect?.kind === "healing" && effect.formula) : hasHealingDice(metadata)));
    const usesWeapon = metadata.outcomes.some(outcome => outcome.attack === "weapon-spellcasting");
    const getWeaponNumbers = () => getResolutionCastNumbers(entry, { scroll, numbers: item?.numbers });
    const getAvailableWeapons = () => ["main", "off"].map(hand => ({
      hand, weapon: getCastingWeapon(hand, undefined, getWeaponNumbers())
    })).filter(({ weapon }) => weapon);
    let weaponHand = usesWeapon ? getAvailableWeapons()[0]?.hand || "" : "";
    let attackMode;
    let radiant = false;
    const choices = createCastChoices(metadata, () => { clearError(); updateSummary(); });
    const patron = !scroll && !item ? patronControl(entry) : null;
    const hand = globalScope.TabletopTrickster?.createHandControl(entry);
    if (hand) hand.element.addEventListener("change", () => { clearError(); updateSummary(); });
    const ranger = globalScope.TabletopRanger?.createRangerCast?.(entry);
    if (patron) patron.element.addEventListener("change", () => { clearError(); updateSummary(); });
    const selectableTypes = choices.controlsDamage ? [] : globalScope.SpellCatalog.getSelectableCastDamageTypes(entry.spellId);
    const damageLabel = entry.spellId === "summon-dragon" ? "吐息傷害類型" : "本次傷害類型";
    const canRestoreOtherCreatureHitPoints = canHealAnother(entry.spellId);
    const blessedHealerEligible = !scroll && !item && canRestoreOtherCreatureHitPoints && Boolean(buildBlessedHealerRecovery({
      className: classIdIfPresent("cleric"),
      characterLevel: getClassLevel("cleric"),
      castMethod: "slot",
      effectiveLevel: entry.spell.level,
      restoresOtherCreatureHitPoints: true
    }));
    const affinityType = document.getElementById("sorcerer-elemental-affinity-damage-type")?.value || "";
    let damageType = selectableTypes.includes(affinityType) ? affinityType : selectableTypes[0] || "";
    let restoresOtherCreatureHitPoints = false;
    const persistentEffect = globalScope.TabletopMode?.getPersistentSpellEffects?.().find(effect => effect.spellId === entry.spellId);
    let effectSelf = true;
    const polymorph = entry.spellId === "polymorph" && requiresConcentration(entry);
    const fixedPolymorphForm = entry.itemSpell?.itemId === "cloak-of-the-bat" ? "bat" : "";
    let polymorphTarget = fixedPolymorphForm || !globalScope.TabletopPolymorph?.getBlocker?.() ? "self" : "other";
    const scrollNumbers = scroll ? `豁免 DC ${scroll.saveDc}・攻擊 +${scroll.attackBonus}` : "";
    const charge = item?.pool && globalScope.TabletopActions?.createMagicChargeControl?.(entry.itemSpell, item.pool);
    let itemCost = item?.choices[0]?.cost ?? 0;
    const getItemChoice = () => item?.choices.find(choice => choice.cost === itemCost) || null;
    const itemPoolText = pool => pool ? `剩餘 ${pool.left}/${pool.max}` : "";
    let castOptions = item
      ? Object.freeze({
        methods: Object.freeze([Object.freeze({ id: "item", label: [entry.itemSpell.label, itemPoolText(item.pool)].filter(Boolean).join("，"), effectiveLevel: item.choices[0]?.level ?? entry.spell.level, resourceId: "", resourceLabel: entry.itemSpell.label })]),
        slots: Object.freeze([]),
        defaultMethod: "item",
        defaultSlotLevel: 0
      })
      : cantrip
      ? null
      : scroll
        ? Object.freeze({
          methods: Object.freeze([Object.freeze({ id: "scroll", label: "法術卷軸", effectiveLevel: entry.spell.level, resourceId: "", resourceLabel: `用掉 1 張卷軸（${scrollNumbers}）` })]),
          slots: Object.freeze([]),
          defaultMethod: "scroll",
          defaultSlotLevel: 0
        })
        : globalScope.TabletopMode?.getSpellCastOptions?.(entry);
    let methodId = cantrip ? "cantrip" : castOptions?.defaultMethod || "";
    let slotLevel = castOptions?.defaultSlotLevel || entry.spell.level;
    let errorMessage = "";
    let previousConcentration = null;
    let dialogControls = null;
    // 沒有施法方式時不能按「施法」，原因寫在視窗上方。
    const unavailable = () => !cantrip && !castOptions?.methods.length;
    // 職業能力對這個法術的調整與施法來源無關，卷軸和物品也適用。
    const spellFeature = getSpellFeature(entry.spellId);
    const concentrationFree = requiresConcentration(entry) ? spellFeature?.concentrationFree : null;
    let skipConcentration = false;
    const usesAdvantage = !scroll && !item && metadata.outcomes.some(outcome => outcome.attack === "spell");
    const canHaveAdvantage = () => usesAdvantage && hasInnateAdvantage(getFeatureCastEntry(entry, getMethod()));
    let attackAdvantage = true;
    const metamagic = globalScope.TabletopMetamagic?.createControl(() => { clearError(); updateSummary(); },
      { source: scroll ? "scroll" : item ? "item" : "" });
    // 雷霆萬鈞只看法術位，卷軸、物品與戲法不適用。
    const overchannel = scroll || item || cantrip || globalScope.TabletopSurge?.effect("maxDamage") ? null
      : globalScope.TabletopWizard?.createControl(() => { clearError(); updateSummary(); });
    const school = globalScope.TabletopWizard?.createSchoolControl?.(entry, () => { clearError(); updateSummary(); });
    let confirmedOverchannel = null;
    const content = createElement("div", "tabletop-cast-form");
    const clearError = () => {
      errorMessage = "";
      // 沒有可用施法方式的說明要留著，只清掉送出後的錯誤。
      const error = content.querySelector('.tabletop-cast-form__error[role="status"]');
      if (error) error.textContent = "";
    };

    const castSummary = createCastSummary();
    const concentrationWarning = createConcentrationWarning();
    const getMethod = () => castOptions?.methods.find(method => method.id === methodId) || null;
    const getSlot = () => castOptions?.slots.find(slot => slot.level === Number(slotLevel)) || null;
    const getEffectiveLevel = () => {
      if (cantrip) return 0;
      if (item) return getItemChoice()?.level ?? entry.spell.level;
      if (methodId === "slot") return getSlot()?.level || entry.spell.level;
      return getMethod()?.effectiveLevel || entry.spell.level;
    };
    // 高等幻影以 4 環以上法術位施放時持續到解除，不會中斷既有專注。
    const permanentImage = () => entry.spellId === "major-image" && ["slot", "pact-slot"].includes(methodId) && getEffectiveLevel() >= 4;
    const getResourceId = () => methodId === "slot"
      ? getSlot()?.resourceId || ""
      : getMethod()?.resourceId || "";
    const hitDice = createSpellHitDiceControl(entry, () => ({
      method: methodId, effectiveLevel: getEffectiveLevel(), scroll, numbers: item?.numbers
    }), clearError);
    const companion = companionSpell?.createControl({
      healingTarget, polymorph, onChange: () => { clearError(); updateSummary(); },
      getTarget: () => healingTarget?.read() || blessing?.read() || restoration?.read()?.target
        || (polymorph ? polymorphTarget : persistentEffect ? effectSelf ? "self" : "other" : choices.read(getEffectiveLevel()).spellTarget),
      getOutcomes: () => getResolvedSpellOutcomes(entry, {
        method: methodId, effectiveLevel: getEffectiveLevel(), beaconOfHope: beacon?.read()
      }, getWeaponNumbers())
    });

    const getFreeMinutes = enhancement => concentrationFree.durationMinutes * (enhancement?.keys.includes("extended") ? 2 : 1);
    // 確認時一起定案的選擇。施法資源扣妥後才扣術法點，卷軸由呼叫端用掉後再扣。
    function finishCast(result, enhancement) {
      if (!result?.ok) return result;
      const choice = choices.read(getEffectiveLevel());
      const cast = Object.freeze({
        ...result,
        ...school?.read(result.method),
        ...hand?.read(),
        ...patron?.read(result),
        ...ranger?.read?.(),
        ...(permanentImage() ? { noConcentration: true, permanentImage: true } : {}),
        previousConcentration,
        ...(canHaveAdvantage() ? { attackAdvantage } : {}),
        ...(skipConcentration ? { noConcentration: true, freeState: Object.freeze({ id: concentrationFree.stateId, choices: Object.freeze({
          "cast-level": "level-" + result.effectiveLevel,
          ...(choice.summonForm ? { "summon-form": choice.summonForm } : {}),
          ...globalScope.TabletopWarlock?.patron?.summonChoices(entry, getWeaponNumbers()),
          ...globalScope.TabletopRanger?.rangerSummonChoices?.(entry, getWeaponNumbers()),
          ...(cleric?.isOnSelf(result.spellTarget) ? { "effect-target": "self" } : {}),
          ...(choice.damageType || damageType ? { "damage-type": choice.damageType || damageType } : {}),
          ...(enhancement?.keys.includes("extended") ? { duration: "extended" } : {})
        }) }) } : {})
      });
      if (scroll) return { ...cast, enhancement };
      const enhanced = globalScope.TabletopMetamagic?.applyToCast(cast, enhancement) || cast;
      return globalScope.TabletopWizard?.applyToCast(enhanced, confirmedOverchannel) || enhanced;
    }

    const render = () => {
      content.replaceChildren(...[hitNote, concentrationWarning.element].filter(Boolean));
      dialogControls?.setConfirmDisabled(unavailable());
      // 只有一種施法方式時不必選，消耗與環階已經寫清楚。
      if (!cantrip) {
        if (unavailable()) {
          content.appendChild(createElement(
            "p",
            "tabletop-cast-form__error",
            unavailableCastMessage(entry, castOptions)
          ));
        } else if (castOptions.methods.length > 1) {
          const methods = createElement("fieldset", "tabletop-cast-form__methods");
          methods.appendChild(createElement("legend", "", "施法方式"));
          castOptions.methods.forEach(method => {
            const label = createElement("label", "tabletop-cast-form__choice");
            const input = document.createElement("input");
            input.type = "radio";
            input.name = "tabletop-cast-method";
            input.value = method.id;
            input.checked = method.id === methodId;
            input.addEventListener("change", () => {
              clearError();
              methodId = input.value;
              if (methodId === "slot" && !getSlot()) slotLevel = castOptions.defaultSlotLevel;
              updateDynamicFields();
            });
            label.append(input, document.createTextNode(method.label));
            if (method.id === "ritual") label.appendChild(createElement("small", "", `（${metadata.ritualExtraTime}）`));
            methods.appendChild(label);
          });
          content.appendChild(methods);
        }
      }

      // 物品：花費是範圍時選這次花幾次（只列付得起的），環階跟著變。
      if (item && item.choices.length > 1) {
        const costField = createElement("label", "tabletop-cast-form__field");
        costField.appendChild(createElement("span", "", `消耗${item.pool.label}`));
        const select = document.createElement("select");
        select.setAttribute("aria-label", `消耗${item.pool.label}`);
        select.dataset.castItemCost = "true";
        item.choices.forEach(choice => {
          const option = document.createElement("option");
          option.value = String(choice.cost);
          option.textContent = entry.spell.level === 0 ? `${choice.cost} 次` : `${choice.cost} 次（${formatCastLevel(choice.level)}）`;
          option.selected = choice.cost === itemCost;
          select.appendChild(option);
        });
        select.addEventListener("change", () => {
          clearError();
          itemCost = Number(select.value);
          updateSummary();
        });
        costField.appendChild(select);
        content.appendChild(costField);
      }
      if (charge) content.append(charge.element);

      const slotField = createElement("label", "tabletop-cast-form__field");
      slotField.dataset.castSlotField = "true";
      slotField.appendChild(createElement("span", "", "使用環位"));
      if ((castOptions?.slots.length || 0) > 1) {
        const select = document.createElement("select");
        select.setAttribute("aria-label", "使用環位");
        castOptions.slots.forEach(slot => {
          const option = document.createElement("option");
          option.value = String(slot.level);
          option.textContent = `${slot.level} 環（剩餘 ${slot.available}${slot.noExtraEffect ? "，效果不變" : ""}）`;
          option.selected = slot.level === Number(slotLevel);
          select.appendChild(option);
        });
        select.addEventListener("change", () => {
          clearError();
          slotLevel = Number(select.value);
          updateSummary();
        });
        slotField.appendChild(select);
      } else if (castOptions?.slots.length === 1) {
        slotLevel = castOptions.slots[0].level;
        slotField.appendChild(createElement("strong", "", `${slotLevel} 環（唯一可用環位）`));
      }
      if (!cantrip && castOptions?.slots.length) content.appendChild(slotField);
      if (creationNote && !healingTarget) content.append(creationNote);

      if (usesWeapon) {
        const weapons = getAvailableWeapons();
        if (!weapons.length) {
          content.append(createElement("p", "tabletop-cast-form__error", "請先準備熟練武器與施法屬性。"));
        } else {
          const handField = createElement("label", "tabletop-cast-form__field");
          const handSelect = document.createElement("select");
          weapons.forEach(({ hand, weapon }) => handSelect.add(new Option(
            `${hand === "main" ? "主手" : "副手"}・${weapon.label}`, hand
          )));
          if (!weapons.some(({ hand }) => hand === weaponHand)) weaponHand = weapons[0].hand;
          handSelect.value = weaponHand;
          handSelect.addEventListener("change", () => {
            weaponHand = handSelect.value;
            attackMode = undefined;
            clearError();
            render();
            content.querySelector("[data-cast-weapon]")?.focus();
          });
          handSelect.dataset.castWeapon = "true";
          handField.append("施法武器", handSelect);
          content.append(handField);
          const weapon = weapons.find(({ hand }) => hand === weaponHand).weapon;
          if (!weapon.modes?.includes(attackMode)) attackMode = weapon.mode;
          if (weapon.modes?.length > 1) {
            const attackField = createElement("label", "tabletop-cast-form__field");
            const modeSelect = document.createElement("select");
            weapon.modes.forEach(mode => modeSelect.add(new Option(mode === "ranged" ? "遠程" : "近戰", mode)));
            modeSelect.value = attackMode;
            modeSelect.addEventListener("change", () => { attackMode = modeSelect.value; clearError(); });
            attackField.append("本次攻擊方式", modeSelect);
            content.append(attackField);
          }
          const damageField = createElement("label", "tabletop-cast-form__field");
          const damageSelect = document.createElement("select");
          damageSelect.add(new Option("武器原本的傷害類型", "weapon"));
          damageSelect.add(new Option("光耀", "radiant"));
          damageSelect.value = radiant ? "radiant" : "weapon";
          damageSelect.addEventListener("change", () => { radiant = damageSelect.value === "radiant"; clearError(); });
          damageField.append("武器傷害類型", damageSelect);
          content.append(damageField);
        }
      }

      content.append(...choices.fields);
      if (patron) content.append(patron.element);
      if (hand) content.append(hand.element);
      if (ranger?.element) content.append(ranger.element);
      if (selectableTypes.length > 1) {
        const damageField = createElement("label", "tabletop-cast-form__field");
        damageField.appendChild(createElement("span", "", damageLabel));
        const select = document.createElement("select");
        select.setAttribute("aria-label", damageLabel);
        selectableTypes.forEach(type => {
          const option = document.createElement("option");
          option.value = type;
          option.textContent = globalScope.SpellCatalog.damageTypeLabels[type] || type;
          option.selected = type === damageType;
          select.appendChild(option);
        });
        select.addEventListener("change", () => {
          clearError();
          damageType = select.value;
          updateSummary();
        });
        damageField.appendChild(select);
        content.appendChild(damageField);
      }

      if (concentrationFree) {
        content.append(concentrationField(entry.spellId, spellFeature, skipConcentration,
          skip => { skipConcentration = skip; clearError(); updateSummary(); }));
      }
      if (usesAdvantage) {
        const ranged = metadata.outcomes.some(outcome => outcome.attack === "spell" && outcome.attackMode === "ranged");
        const field = createInnateAttackField(attackAdvantage, value => { attackAdvantage = value; clearError(); }, ranged);
        field.dataset.castAdvantageField = "true";
        content.append(field);
      }
      if (metamagic) content.append(metamagic.element);
      if (school) content.append(school.element);
      if (overchannel) content.append(overchannel.element);
      if (healingTarget) content.appendChild(healingTarget.element);
      if (restoration) content.appendChild(restoration.element);
      if (blessing) content.appendChild(blessing.element);
      if (beacon) content.appendChild(beacon.element);
      if (healingTarget && creationNote) content.append(creationNote);
      if (blessedHealerEligible && !healingTarget) {
        const targetField = createElement("fieldset", "tabletop-cast-form__methods");
        targetField.dataset.blessedHealerTargetField = "true";
        targetField.appendChild(createElement("legend", "", "神佑醫者：本次治療目標"));
        [
          { value: true, label: "至少一名其他生物會恢復生命值" },
          { value: false, label: "沒有其他生物恢復生命值" }
        ].forEach(option => {
          const label = createElement("label", "tabletop-cast-form__choice");
          const input = document.createElement("input");
          input.type = "radio";
          input.name = "tabletop-cast-blessed-healer-target";
          input.value = String(option.value);
          input.checked = option.value === restoresOtherCreatureHitPoints;
          input.addEventListener("change", () => {
            clearError();
            restoresOtherCreatureHitPoints = input.value === "true";
            updateSummary();
          });
          label.append(input, document.createTextNode(option.label));
          targetField.appendChild(label);
        });
        content.appendChild(targetField);
      }

      if (persistentEffect && !persistentEffect.selfOnly) {
        const target = globalScope.TabletopResolution.createTargetPicker("這次對誰施放？",
          [["self", "自己"], ["other", "他人"]], effectSelf ? "self" : "other");
        target.element.addEventListener("change", () => {
          effectSelf = target.value === "self";
          clearError();
          updateSummary();
        });
        content.append(target.element);
      }

      if (polymorph) {
        const blocked = globalScope.TabletopPolymorph?.getBlocker?.();
        const target = globalScope.TabletopResolution.createTargetPicker("這次對誰施放？",
          [["self", "自己", Boolean(blocked)], ...(fixedPolymorphForm ? [] : [["other", "他人"]])], polymorphTarget);
        target.element.addEventListener("change", () => {
          polymorphTarget = target.value;
          clearError();
          updateSummary();
        });
        if (blocked) target.element.append(createElement("small", "", blocked));
        content.append(target.element);
      }

      if (companion) content.append(companion.element);
      if (hitDice) content.append(hitDice.element);
      content.appendChild(castSummary.element);
      const error = createElement("p", "tabletop-cast-form__error", errorMessage);
      error.setAttribute("role", "status");
      error.setAttribute("aria-live", "polite");
      content.appendChild(error);
      updateDynamicFields();
    };

    // 錯誤放在選單正下方，窄螢幕不必捲到視窗底部才看得到。
    const showTargetError = (message, control = healingTarget) => {
      errorMessage = message;
      render();
      control.element.after(content.querySelector(".tabletop-cast-form__error"));
      control.focus();
      return false;
    };

    const updateDynamicFields = () => {
      const slotField = content.querySelector("[data-cast-slot-field]");
      if (slotField) slotField.hidden = methodId !== "slot";
      const blessedHealerField = content.querySelector("[data-blessed-healer-target-field]");
      if (blessedHealerField) blessedHealerField.hidden = !["slot", "pact-slot"].includes(methodId);
      const advantageField = content.querySelector("[data-cast-advantage-field]");
      if (advantageField) advantageField.hidden = !canHaveAdvantage();
      updateSummary();
    };

    const updateSummary = () => {
      hitDice?.update();
      if (!castSummary.element.isConnected && !content.contains(castSummary.element)) return;
      const method = getMethod();
      const slot = getSlot();
      const castChoices = { ...school?.update(methodId), ...patron?.update(method), ...hand?.read() };
      const castNote = globalScope.TabletopWizard?.castNote?.(entry.spellId, castChoices);
      metamagic?.update(getMetamagicContext(entry, { methodId, metadata, damageType, ...castChoices, effectiveLevel: getEffectiveLevel(),
        noMaterial: Boolean(scroll) || spellFeature?.materialFree, concentration: requiresConcentration(entry) && !skipConcentration && !permanentImage(),
        durationMinutes: skipConcentration ? concentrationFree.durationMinutes : 0 }));
      const enhancement = metamagic?.read() || null;
      overchannel?.update({ entry, methodId, slotLevel: getEffectiveLevel() });
      const effectiveLevel = getEffectiveLevel() + (enhancement?.levelBonus || 0);
      const sculptNote = globalScope.TabletopWizard?.getSculptNote(entry.spellId, effectiveLevel);
      const selection = choices.read(effectiveLevel);
      blessing?.update(effectiveLevel);
      companion?.update();
      const currentId = globalScope.TabletopMode?.getConcentrationSpellId?.() || "";
      let resource = "不消耗資源";
      const classGrantUse = methodId === "free" && globalScope.SpellManagement?.isUserClassGrant(entry);
      if (classGrantUse) resource = globalScope.TabletopMode.formatFreeSpellCastCost(entry);
      else if (methodId === "free") resource = method?.costText || method?.resourceLabel || "免費施法次數";
      else if (methodId === "slot") resource = slotCostText(slot);
      else if (methodId === "pact-slot") resource = method?.costText || "契約法術位";
      else if (methodId === "ritual") resource = `不消耗法術位（儀式施法，${metadata.ritualExtraTime}）`;
      else if (methodId === "at-will") resource = method.resourceLabel;
      else if (methodId === "scroll") resource = "1 張卷軸（施法後消失）";
      else if (method?.stateId || ["grant-resource", "spell-points"].includes(methodId) || methodId.startsWith("feature-")) resource = method?.costText || method?.resourceLabel || "能力次數";
      else if (methodId === "item") resource = item.pool
        ? itemCost ? `${itemCost} 次${item.pool.label}（${item.pool.left} → ${item.pool.left - itemCost}）${item.alsoPool ? `，另消耗 1 次${item.alsoPool.label}` : ""}` : "不消耗次數"
        : "不消耗次數";
      if (charge?.waived) resource = "物盡其用免耗充能" + (item.alsoPool ? `，仍消耗 1 次${item.alsoPool.label}` : "");
      if (enhancement?.cost) resource += `，另消耗 ${enhancement.cost} 點術法點`;
      if (enhancement?.freeName) resource += `，${enhancement.freeName}由奧術昇華免除消耗`;
      const duration = requiresConcentration(entry) && !skipConcentration && !permanentImage() && concentrationDuration(metadata, effectiveLevel);
      // 用法術位升環卻沒有額外效果時，選單已經註明。
      const upcast = effectiveLevel <= entry.spell.level ? "" : metadata.hasUpcastEffect ? "效果會增強" : methodId === "slot" ? "" : "效果不變";
      const grant = (methodId === "grant-resource" || methodId === "free") && resourceSpellGrant(entry);
      const material = methodId === "spell-points" && globalScope.SpellCatalog.hasPricedMaterial(entry.spellId)
        && globalScope.SpellCatalog.getSpellHeader(entry.spellId).material;
      const replaced = unavailable() ? "" : (method?.stateId ? method.replacesConcentration
        : currentId && currentId !== entry.spellId && !skipConcentration && !permanentImage() && requiresConcentration(entry)) ? getConcentrationName(currentId) : "";
      concentrationWarning.update(replaced);
      const concentration = method?.concentration || (permanentImage() ? "不需專注，持續到解除" : skipConcentration ? `不需專注（${spellFeature.label}）` : requiresConcentration(entry)
        ? concentrationText(entry.spellId, currentId)
        : entry.itemSpell?.action.concentration === false ? "不需專注（物品）" : "不需專注");
      const target = healingTarget?.read();
      const disciple = canRestoreOtherCreatureHitPoints && !metadata.fullHealing && target !== "none" && getLifeDiscipleModifier({ method: methodId, effectiveLevel });
      const maximizeHealing = target !== "none" && metadata.outcomes.some(row => row.autoOnCast && row.formula
        && row.modifierTags?.includes("restores-hit-points")) && hasSupremeHealing();
      const blessedHealer = blessedHealerEligible
        ? buildBlessedHealerRecovery({
            className: classIdIfPresent("cleric"),
            characterLevel: getClassLevel("cleric"),
            castMethod: methodId,
            effectiveLevel,
            restoresOtherCreatureHitPoints: healingTarget ? healsAnother(target) : restoresOtherCreatureHitPoints
          })
        : null;
      const castingEntry = getFeatureCastEntry(entry, method);
      const focusHint = !scroll && !spellFeature?.materialFree && !skipsOrdinaryComponents(castingEntry, methodId)
        && !enhancement?.keys?.includes("subtle") && globalScope.TabletopTrickster?.focusHint(castingEntry);
      const castingText = !scroll && !item && getEntryCastNumbers(castingEntry)?.text;
      const hitDamage = metadata.outcomes.some(o => o.onHit) ? getResolvedSpellOutcomes(castingEntry, {
        ...selection, ...castChoices, method: methodId, effectiveLevel, damageType, transmute: enhancement?.transmute
      }, getResolutionCastNumbers(castingEntry, { scroll, numbers: item?.numbers })).filter(o => o.onHit) : [];
      // 環階和所用法術位不同時，玩家要先看到實際環階。
      const levelRow = createSummaryRow("施放環階", formatCastLevel(effectiveLevel));
      const levelChanged = methodId !== "slot" ? effectiveLevel > entry.spell.level : Boolean(enhancement?.levelBonus);
      const concentrationRow = createSummaryRow("專注", concentration);
      // 平常要專注的法術這次免專注，也要讓玩家看到。
      const concentrationMatters = requiresConcentration(entry) || Boolean(method?.concentration) || Boolean(globalScope.SpellCatalog.isConcentration(entry.spellId));
      const rows = [
        ...(unavailable() ? [] : [createSummaryRow("消耗", resource)]),
        ...getCastEffectRows(castingEntry, methodId),
        ...(castNote ? [createSummaryRow("特性效果", castNote)] : []),
        ...(focusHint ? [createSummaryRow("材料", focusHint)] : []),
        ...(breaksHiding(entry, methodId, enhancement, castChoices) ? [createSummaryRow("躲藏", "詠唱後結束")] : []),
        ...((method?.stateId || methodId === "spell-points") && castOptions.methods.length === 1 ? [createSummaryRow("方式", method.label)] : []),
        ...(levelChanged ? [levelRow] : []),
        ...(duration ? [createSummaryRow("持續時間", "專注" + duration)] : []),
        ...(grant?.noComponents || methodId === "spell-points" ? [createSummaryRow("成分", material ? `只需材料：${material}` : "無須法術成分")]
          : spellFeature?.materialFree ? [createSummaryRow("成分", `無須材料成分（${spellFeature.label}）`)] : []),
        ...(enhancement ? enhancement.notes.map(({ name, note }) => createSummaryRow(name, note)) : []),
        ...(sculptNote ? [createSummaryRow("法術塑形", sculptNote)] : []),
        ...((methodId === "slot" || methodId === "pact-slot") && method
          ? globalScope.TabletopMode.getCastSlotHintEntries(effectiveLevel, entry.spellId).map(hint => createSummaryRow(hint.label, hint.detail))
          : []),
        ...(method?.note ? [createSummaryRow("特性效果", method.note)] : []),
        ...hitDamage.map(row => createSummaryRow("額外傷害", `${row.expression} ${row.damageTypeLabel}`)),
        ...(hitDamage.length ? getClassSpellNotes(entry.spellId).map(({ name, detail }) => createSummaryRow(name, detail)) : []),
        ...(selectableTypes.length > 1 ? [createSummaryRow(
          entry.spellId === "summon-dragon" ? damageLabel : "傷害類型",
          globalScope.SpellCatalog.damageTypeLabels[castChoices?.damageOverride || damageType] || damageType || "尚未選擇"
        )] : []),
        ...(disciple ? [createSummaryRow("生命門徒", globalScope.SpellCatalog.hasCastOutcomeTag(entry.spellId, "divided-healing")
          ? dividedHealingNote(disciple)
          : `每個受治療的生物多恢復 ${disciple.value} 點 HP（已計入）`)] : []),
        ...(blessing ? [createSummaryRow("效果", blessing.describe(effectiveLevel))] : []),
        ...(metadata.endConditions && !metadata.endConditions.choose ? [createSummaryRow("解除狀態",
          globalScope.TabletopMode.getConditionNames(metadata.endConditions.conditions).join("、"))] : []),
        ...(maximizeHealing ? [createSummaryRow("至高治療", "每顆治療骰取最大點數")] : []),
        ...(blessedHealerEligible ? [createSummaryRow(
          "神佑醫者",
          blessedHealer
            ? `施法後你恢復 ${blessedHealer.amount} 點 HP`
            : !["slot", "pact-slot"].includes(methodId)
              ? "不套用（要用法術位施放）"
              : healingTarget && !target ? "待選擇治療對象"
              : "不套用（這次沒有治療他人）"
        )] : []),
        ...(item?.numbersText || scroll ? [createSummaryRow("豁免 DC／攻擊", item?.numbersText || scrollNumbers)] : []),
        ...(scroll?.ability === "int" ? [createSummaryRow(scroll.feature || "物盡其用", scrollAbilityText(scroll))] : []),
        ...(concentrationMatters && !unavailable() && !(replaced && !method?.concentration) ? [concentrationRow] : []),
        ...(grant?.durationMinutes ? [createSummaryRow("持續時間", `${grant.durationMinutes} 分鐘`)] : []),
        ...(globalScope.TabletopWarlock?.patron?.castNotes(entry, skipConcentration) || []).map(([name, text]) => createSummaryRow(name, text)),
        ...(skipConcentration ? [createSummaryRow("持續時間", `${getFreeMinutes(enhancement)} 分鐘`)] : []),
        ...(polymorph && polymorphTarget === "self" ? [createSummaryRow("變形術", "選定野獸後才會完成施法。")] : []),
        ...(entry.itemSpell?.action.note ? [createSummaryRow("備註", entry.itemSpell.action.note)] : []),
        ...(persistentEffect ? [createSummaryRow("持續效果", effectSelf
          ? persistentEffect.summary
          : "套用於其他生物；自身數值不變。")] : [])
      ];
      castSummary.update(rows, [
        createSummaryRow("來源", (castingEntry.sourceLabel || entry.source || "").replace(/^來源：/u, "")),
        // 用法術位施放時，環階已寫在上方。
        ...(levelChanged || unavailable() || ["slot", "pact-slot"].includes(methodId) ? [] : [levelRow]),
        ...(upcast ? [createSummaryRow("升環", entry.spell.level === 0 ? "依角色總等級成長" : upcast)] : []),
        ...(castingText ? [createSummaryRow("施法屬性", castingText)] : []),
        ...(concentrationMatters ? [] : [concentrationRow])
      ]);
      if (customItemSpell) {
        content.querySelector(".tabletop-custom-spell-description")?.remove();
        const preview = globalScope.TabletopCustomSpells.castDescription(customItemSpell, entry, { effectiveLevel, numbers: item?.numbers });
        if (preview) castSummary.element.after(preview);
      } else {
        const buttons = globalScope.createSpellSummonButtons?.(entry.spellId, effectiveLevel, {
          numbers: getResolutionCastNumbers(castingEntry, { scroll, numbers: item?.numbers }), damageType, ...selection, ...castChoices
        });
        if (buttons?.length) {
          const row = createSummaryRow("召喚物", "");
          row.querySelector("dd").append(...buttons);
          castSummary.main.append(row);
        }
      }
    };

    charge?.element.addEventListener("change", () => { clearError(); updateSummary(); });
    healingTarget?.element.addEventListener("change", () => { clearError(); updateSummary(); });
    render();
    const configuration = await showDialog({
      title: `施放${entry.spell.nameZh}`,
      renderContent(body, controls) { dialogControls = controls; body.append(content); },
      cancelLabel: "取消",
      confirmLabel: "施法",
      confirmDisabled: unavailable(),
      initialFocus: unavailable() ? "cancel" : companion || ranger?.element || patron || school || hand || concentrationFree || hitDice || choices.fields.length || (item?.choices.length || 0) > 1 || Boolean(persistentEffect) || polymorph || usesWeapon || Boolean(healingTarget || restoration || blessing) || selectableTypes.length > 1
        || (blessedHealerEligible && castOptions?.methods.some(method => ["slot", "pact-slot"].includes(method.id)))
        || (!cantrip && ((castOptions?.methods.length || 0) > 1 || (castOptions?.slots.length || 0) > 1))
        ? "content"
        : "primary",
      dismissOnBackdrop: false,
      trigger,
      resolveConfirm() {
        previousConcentration = readConcentration();
        if ((patron && !patron.valid()) || (ranger && !ranger.valid()) || (hand && !hand.valid())) {
          errorMessage = "角色狀態已變更，請取消後重新施法。";
          render();
          return false;
        }
        if (skipConcentration && !globalScope.TabletopMode.canRecordGrantedSpellState(concentrationFree.stateId, entry.spellId)) {
          errorMessage = "無法新增免專注效果，請確認能力與狀態上限。未消耗資源。";
          render();
          return false;
        }
        if (choices.weaponChanged()) {
          errorMessage = "受術武器已變更，請重新選擇或取消後再施法。";
          render();
          return false;
        }
        const chosenTarget = healingTarget?.read();
        if (healingTarget && !chosenTarget) return showTargetError("請先選這次治療的對象。");
        const amountError = healingTarget?.getError?.();
        if (amountError) return showTargetError(amountError);
        const restorationError = restoration?.getError();
        if (restorationError) return showTargetError(restorationError, restoration);
        const blessingError = blessing?.getError();
        if (blessingError) return showTargetError(blessingError, blessing);
        const companionError = companion?.getError();
        if (companionError) return showTargetError(companionError, companion);
        const targetChoice = chosenTarget ? { healingTarget: chosenTarget === "both" ? "self" : chosenTarget === "companion" ? "display" : chosenTarget,
          healsOther: healsAnother(chosenTarget) } : {};
        if ((metadata.fullHealing || divided) && targetChoice.healingTarget === "self") {
          const { currentHp, maximumHp } = globalScope.TabletopMode.getLifeStatus();
          if (currentHp === null || !(maximumHp > 0)) return showTargetError("請先填寫目前與最大 HP，才能治療自己。未消耗資源。");
        }
        Object.assign(targetChoice, choices.read(getEffectiveLevel()), companion?.read(), restoration ? { restoration: restoration.read() } : {}, blessing ? { spellTarget: blessing.read() } : {},
          beacon?.read() ? { beaconOfHope: true } : {}, divided ? { ownHealing: healingTarget.readOwn() } : {});
        if (hitDice) {
          const plan = hitDice.prepare();
          if (plan.error) {
            content.querySelector(".tabletop-cast-form__error").textContent = plan.error;
            return false;
          }
          targetChoice.hitDiceHealing = plan;
        }
        if (entry.spellId === "mage-armor" && effectSelf && !globalScope.TabletopMode?.canApplyMageArmor()) {
          errorMessage = `自己已穿著護甲，不能套用${persistentEffect.name}；未消耗資源。請卸下護甲或選擇其他生物。`;
          render();
          return false;
        }
        const shillelaghBlocker = entry.spellId === "shillelagh" ? globalScope.TabletopMode?.getShillelaghCastBlocker?.() : "";
        if (shillelaghBlocker) {
          errorMessage = shillelaghBlocker;
          render();
          return false;
        }
        // 卷軸不需要材料，只看能不能施法，不看這個法術的材料限制。
        const blocker = globalScope.TabletopMode?.getCastingBlocker?.(scroll ? undefined : entry);
        if (blocker?.blocked) {
          errorMessage = blocker.reason + "施法資源維持原狀。";
          render();
          return false;
        }
        const weapon = usesWeapon ? getCastingWeapon(weaponHand, attackMode, getWeaponNumbers(), radiant) : null;
        if (usesWeapon && !weapon) {
          errorMessage = "施法武器或數值已變更，請重新確認。";
          render();
          return false;
        }
        if (weapon) {
          const ammoBlocker = globalScope.TabletopActions.getAttackAmmoBlocker([{ check: {
            kind: "attack", attack: "weapon", hand: weapon.hand, mode: weapon.mode
          } }]);
          if (ammoBlocker) {
            errorMessage = ammoBlocker;
            render();
            return false;
          }
        }
        const enhancement = metamagic?.read() || null;
        confirmedOverchannel = overchannel?.read() || null;
        const spendError = globalScope.TabletopMetamagic?.getSpendError(enhancement, getGrantPointCost(entry, methodId))
          || globalScope.TabletopWizard?.getSpendError(confirmedOverchannel);
        if (spendError) {
          errorMessage = spendError;
          render();
          return false;
        }
        if (cantrip) return finishCast(Object.freeze({
          ok: true,
          method: "cantrip",
          effectiveLevel: 0,
          resourceLabel: "不消耗資源",
          effectSelf: Boolean(persistentEffect) && effectSelf,
          damageType,
          restoresOtherCreatureHitPoints: false,
          ...targetChoice,
          ...(weapon ? { weapon, weaponHand } : {})
        }), enhancement);
        if (!methodId) {
          return false;
        }
        const selection = {
          method: methodId,
          startToken: getMethod()?.startToken,
          slotLevel: methodId === "slot" ? Number(slotLevel) : 0,
          resourceId: getResourceId()
        };
        if (polymorph && polymorphTarget === "self") {
          const blocked = globalScope.TabletopPolymorph?.getBlocker?.();
          if (blocked) {
            errorMessage = blocked;
            render();
            return false;
          }
          return { choosePolymorphForm: true, fixedPolymorphForm, selection, itemChoice: getItemChoice(), enhancement, targetChoice };
        }
        if (item) {
          const committed = commitItemSpell(entry, getItemChoice(), {
            charge, enhancement,
            effectSelf: Boolean(persistentEffect) && effectSelf,
            damageType,
            onError(message) {
              errorMessage = message;
              render();
            }
          });
          return committed && finishCast(Object.freeze({ ...committed, ...targetChoice, ...(weapon ? { weapon, weaponHand } : {}) }), enhancement);
        }
        if (scroll) return finishCast(Object.freeze({
          ok: true,
          method: "scroll",
          effectiveLevel: entry.spell.level,
          resourceId: "",
          resourceLabel: getMethod().resourceLabel,
          hasUpcastEffect: true,
          effectSelf: Boolean(persistentEffect) && effectSelf,
          damageType,
          restoresOtherCreatureHitPoints: false,
          scroll,
          ...targetChoice,
          ...(weapon ? { weapon, weaponHand } : {})
        }), enhancement);
        const committed = globalScope.TabletopMode?.commitSpellCastResource?.(entry, selection);
        if (!committed?.ok) {
          castOptions = globalScope.TabletopMode?.getSpellCastOptions?.(entry);
          methodId = castOptions?.defaultMethod || "";
          slotLevel = castOptions?.defaultSlotLevel || entry.spell.level;
          errorMessage = "可用的施法資源已變更。請確認選項後再施法。";
          render();
          return false;
        }
        return finishCast(Object.freeze({
          ...committed,
          effectSelf: Boolean(persistentEffect) && effectSelf,
          damageType,
          ...targetChoice,
          restoresOtherCreatureHitPoints: blessedHealerEligible
            && ["slot", "pact-slot"].includes(methodId)
            && (healingTarget ? healsAnother(chosenTarget) : restoresOtherCreatureHitPoints)
        }), enhancement);
      }
    });
    if (!configuration?.choosePolymorphForm) return configuration;
    const polymorphForm = await globalScope.TabletopPolymorph?.pickForm?.(
      getStableSpellTrigger(entry, trigger), configuration.fixedPolymorphForm
    );
    if (!polymorphForm) {
      globalScope.AppDialog?.notify("已取消施放變形術。施法資源與目前的專注維持原狀。");
      return false;
    }

    const mode = globalScope.TabletopMode;
    const blocker = mode?.getCastingBlocker?.();
    const ready = mode?.getStateStartDetails?.("spell-polymorph", { form: polymorphForm, by: "self" });
    if (blocker?.blocked || !ready?.ok) {
      globalScope.AppDialog?.notify(blocker?.reason || ready?.message || "目前不能變形。", { tone: "warning" });
      return false;
    }

    const spendError = companion?.getError() || globalScope.TabletopMetamagic?.getSpendError(configuration.enhancement);
    if (spendError) {
      globalScope.AppDialog?.notify(spendError, { tone: "warning" });
      return false;
    }
    const formChoice = { ...configuration.targetChoice, polymorphForm };
    if (item) {
      const result = commitItemSpell(entry, configuration.itemChoice, {
        charge, enhancement: configuration.enhancement,
        onError: message => globalScope.AppDialog?.notify(message, { tone: "warning" })
      });
      return result ? finishCast(Object.freeze({ ...result, ...formChoice }), configuration.enhancement) : false;
    }
    if (scroll) return finishCast(Object.freeze({
      ok: true, method: "scroll", effectiveLevel: entry.spell.level,
      resourceLabel: getMethod().resourceLabel, scroll, ...formChoice
    }), configuration.enhancement);
    const result = mode.commitSpellCastResource(entry, configuration.selection);
    if (!result.ok) {
      globalScope.AppDialog?.notify("可用的施法資源已變更。請重新施法。", { tone: "warning" });
      return false;
    }
    return finishCast(Object.freeze({ ...result, ...formChoice }), configuration.enhancement);
  }

  // 確認施法時扣物品的次數池（alsoPool 另扣 1 次）；次數在視窗開著時被改到不夠時不扣、留在視窗。
  function commitItemSpell(entry, choice, { charge, enhancement, effectSelf, damageType, onError }) {
    const state = getItemSpellState(entry);
    const current = choice && state.choices.find(item => item.cost === choice.cost);
    if (state.blocked || !current) {
      onError(state.blocked || "次數已變更或不足，未消耗任何次數。");
      return false;
    }
    const fresh = getItemSpellEntries().find(other => other.itemSpell.uid === entry.itemSpell.uid && other.itemSpell.action.id === entry.itemSpell.action.id);
    if (!fresh || fresh.missing || fresh.spellId !== entry.spellId || JSON.stringify(fresh.itemSpell.action) !== JSON.stringify(entry.itemSpell.action)) {
      onError("物品或法術已變更，請重新開啟施法視窗。");
      return false;
    }
    const record = entry.spell.source === "user" ? globalScope.TabletopCustomSpells.getRecord(entry.spellId) : null;
    const effectiveLevel = current.level + (enhancement?.levelBonus || 0);
    const blocker = getCustomCastAmmoBlocker(record, { effectiveLevel, numbers: state.numbers }, entry);
    if (blocker) { onError(blocker); return false; }
    const { uid, action } = entry.itemSpell;
    let resourceLabel = entry.itemSpell.label;
    if (state.pool && current.cost) {
      const result = charge?.resolve();
      if (result?.error) { onError(result.error); return false; }
      const left = result?.keep ? state.pool.left : globalScope.Inventory.setCharges(uid, state.pool.id, state.pool.left - current.cost);
      const cost = result?.keep ? "不消耗充能" : `消耗 ${current.cost} 次${state.pool.label}`;
      resourceLabel += `，${result ? result.text + "，" : ""}${cost}（剩餘 ${left}/${state.pool.max}）`;
    }
    if (state.alsoPool) globalScope.Inventory.setCharges(uid, state.alsoPool.id, state.alsoPool.left - 1);
    return Object.freeze({
      ok: true,
      method: "item",
      effectiveLevel: current.level,
      resourceId: "",
      resourceLabel,
      hasUpcastEffect: true,
      effectSelf,
      damageType,
      restoresOtherCreatureHitPoints: false,
      noConcentration: action.concentration === false,
      ...(state.numbers ? { numbers: state.numbers } : {})
    });
  }

  function getStableSpellTrigger(entry, preferredTarget = null) {
    if (
      preferredTarget instanceof HTMLElement
      && preferredTarget.isConnected
      && !preferredTarget.closest("[inert]")
    ) return preferredTarget;
    return Array.from(document.querySelectorAll(
      ".tabletop-spell-button[data-spell-id], .tabletop-action-option[data-spell-id]"
    ))
      .find(button => (
        button.dataset.spellId === entry.spellId
        && button.dataset.spellSourceKey === entry.sourceKey
      )) || null;
  }

  function getResolutionCastNumbers(entry, { scroll, numbers, storedSpell, triggerIndex } = {}) {
    if (storedSpell) return { ...numbers, lockAttack: true, label: "儲法快照" };
    if (Number.isInteger(triggerIndex) && numbers) return { ...numbers, lockAttack: true, label: "施法時" };
    const primaryModifier = parseModifier(getFieldValue("spell-adjustment"));
    const primaryAbility = getFieldValue("spellcasting-ability");
    if (scroll) return {
      ability: primaryAbility, ...scroll, lockAttack: true, label: "法術卷軸",
      modifier: scroll.ability
        ? globalScope.calculateAbilityModifier?.(globalScope.getEffectiveAbilityValue?.(scroll.ability, castingEffects()) || 10) ?? null
        : primaryModifier
    };
    if (numbers) return { ability: primaryAbility, modifier: primaryModifier, ...numbers, lockAttack: true, label: "物品" };
    const source = getEntryCastNumbers(entry);
    if (source) return { ...source, label: source.label ? `施法屬性${source.label}` : "" };
    const primary = getPrimaryCastNumbers(entry?.spellClass);
    return { ability: primaryAbility, modifier: primaryModifier, saveDc: parseModifier(primary.saveDc), attackBonus: parseModifier(primary.attack) };
  }

  const hasHealingDice = metadata => Boolean(metadata?.outcomes.some(row => row.kind === "healing" && row.autoOnCast && row.formula
    && row.modifierTags?.includes("restores-hit-points")));
  const maximizedHealingLabel = castResult => !castResult.storedSpell && hasSupremeHealing() ? "至高治療"
    : castResult.beaconOfHope ? globalScope.TabletopCleric.getBeaconName() : "";
  // 生命領域 17 級「至高治療」：用法術恢復生命值時，治療骰取最大點數。
  const hasSupremeHealing = () => hasSubclassFeature(classIdIfPresent("cleric"), "cleric-supreme-healing", getClassLevel("cleric"), "cleric", 17);

  // 強力戲法改變的是這次施法，不看戲法屬於哪個職業。儲存法術沒有戲法。
  const halvesAvoidedDamage = (entry, castResult) => !castResult.storedSpell
    && globalScope.TabletopWizard?.getPotentCantrip(entry.spell) === "half";

  function getResolvedSpellOutcomes(entry, castResult, numbers) {
    const stored = castResult.storedSpell === true;
    const halfOnAvoid = halvesAvoidedDamage(entry, castResult);
    return globalScope.SpellCatalog.resolveCastOutcomes(entry.spellId, {
      hitDiceFormula: castResult.hitDiceFormula,
      effectiveLevel: castResult.effectiveLevel,
      characterLevel: stored ? numbers.characterLevel : getCharacterLevel(),
      maximizeDice: Boolean(castResult.fiendishVigor),
      maximizeHealingDice: Boolean(maximizedHealingLabel(castResult)),
      damageType: castResult.damageType,
      transmute: castResult.transmute,
      damageOverride: globalScope.TabletopWarlock?.patron?.damageOverride(castResult),
      targetHealth: castResult.targetHealth,
      fiendOrUndead: castResult.fiendOrUndead,
      triggerIndex: castResult.triggerIndex,
      spellcastingModifier: numbers.modifier ?? 0,
      proficiencyBonus: stored ? numbers.proficiencyBonus : globalScope.getProficiencyBonus?.(castingEffects()) || 0,
      // 強化武器的附傷與武器攻擊共用骰式。延後觸發仍屬同一次施法。
      modifiers: stored || globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.weaponBuff
        ? [] : getSpellOutcomeModifiers(entry, castResult).filter(modifier => !castResult.usedOnceModifiers?.includes(modifier.id))
    }).filter(outcome => (outcome.autoOnCast || outcome.outcomeIndex === castResult.triggerIndex)
      && !(outcome.kind === "healing" && castResult.healingTarget === "none"))
      .map(outcome => {
        if (["healing", "temporary-hp"].includes(outcome.kind) && Number.isInteger(castResult.companionTotal)) {
          outcome = { ...outcome, fixed: castResult.companionTotal, expression: undefined };
        }
        // 強酸箭未命中時，術文本來就造成一半的初始傷害。
        if (outcome.kind === "damage" && (halfOnAvoid || (entry.spellId === "acid-arrow" && outcome.attack))) {
          if (outcome.save) return { ...outcome, onSuccess: "half" };
          if (outcome.attack === "spell") return { ...outcome, onMiss: "half" };
        }
        if (!stored && entry.spellId === "hunters-mark" && outcome.kind === "damage") {
          return { ...outcome, expression: markDice(outcome.expression) };
        }
        // 命中的攻擊已由玩家判定，升環、目標額外骰和其他加值合併後，只加倍骰數。
        if (outcome.onHit && castResult.critical) return {
          ...outcome, expression: globalScope.TabletopResolution.criticalExpression(outcome.expression),
          modifierLabels: [...outcome.modifierLabels, "重擊"]
        };
        return outcome.kind === "healing" && !outcome.target && castResult.healingTarget
          ? { ...outcome, target: "choice" } : outcome;
      });
  }

  function getOutcomeDisplay(entry, castResult, outcome, numbers) {
    const kindLabel = outcome.kind === "healing" ? "治療" : outcome.kind === "temporary-hp" ? "臨時生命值"
      : outcome.kind === "attack" ? "武器攻擊" : "傷害";
    const repeatLabel = outcome.repeat > 1 ? `${outcome.repeatLabel || "第"} ${outcome.repeatIndex + 1}/${outcome.repeat}` : "";
    const attackResult = outcome.halfOnMiss
      ? (castResult.missed === true ? "主目標（未命中）" : castResult.missed === false ? "主目標（命中）" : "主目標") : "";
    const label = [entry.spell.nameZh, formatCastLevel(castResult.effectiveLevel), kindLabel,
      outcome.kind !== "attack" ? outcome.damageTypeLabel : "", attackResult, repeatLabel].filter(Boolean).join("｜");
    const castNumbers = numbers.label ? formatCastNumbers(numbers) : "";
    const dividedBonus = outcome.kind === "healing" && globalScope.SpellCatalog.hasCastOutcomeTag(entry.spellId, "divided-healing")
      && getLifeDiscipleModifier(castResult);
    const detail = [
      castResult.fiendishVigor ? "邪魔活力：2d4 視為 8" : "",
      outcome.maximizedHealing ? maximizedHealingLabel(castResult) + "：治療骰取最大值" : "",
      dividedBonus ? `生命門徒：${dividedHealingNote(dividedBonus)}` : "",
      outcome.halfOnMiss && typeof castResult.missed !== "boolean" ? "未命中時傷害減半" : "",
      outcome.kind === "damage" && halvesAvoidedDamage(entry, castResult)
        ? `強力戲法：${outcome.save ? "豁免成功" : "未命中"}仍受一半傷害，不受其他效果影響` : "",
      outcome.context || (outcome.sharePreviousSave ? "與前一項共用同一次豁免" : "依術文處理"),
      outcome.kind === "healing" && !outcome.target && hasLifeHealingChoice(globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.outcomes[outcome.outcomeIndex])
        ? "不直接修改角色 HP" : "",
      outcome.modifierLabels.length ? `已套用：${outcome.modifierLabels.join("、")}` : "",
      outcome.attack === "spell" && outcome.repeat > 1 && outcome.onceLabels
        ? `若這次未命中，${outcome.onceLabels.join("、")}可改加到另一次命中的傷害` : "",
      ...(outcome.onHit && !castResult.storedSpell
        ? getClassSpellNotes(entry.spellId).map(({ name, detail }) => `${name}：${detail}`) : []),
      ...(outcome.attack && !castResult.storedSpell ? getCantripNotes(entry).filter(note => note.onHit).map(({ name, detail }) => `${name}：${detail}`) : []),
      castNumbers ? `${numbers.label}：${castNumbers}` : ""
    ].filter(Boolean).join("；");
    return { label, detail, repeatLabel };
  }

  // 只有塑能師的能力要結算反噬，其餘來源沿用同一套重擊、減半與取最大值的處理。
  const maximizesDamage = result => Boolean(result.overchannel || result.maxDamage);

  function buildRollEntries(entry, castResult, numbers = getResolutionCastNumbers(entry, castResult),
    outcomes = getResolvedSpellOutcomes(entry, castResult, numbers)) {
    return outcomes.flatMap(outcome => {
      const { label, detail, repeatLabel } = getOutcomeDisplay(entry, castResult, outcome, numbers);
      const result = Object.freeze({
        expression: outcome.expression,
        fixed: outcome.fixed,
        ...(outcome.kind === "damage" ? { damageType: outcome.damageType } : {}),
        kind: outcome.kind,
        target: outcome.target || "display",
        ...(outcome.bonusDieOn ? { bonusDieOn: outcome.bonusDieOn } : {}),
        ...(outcome.onMiss ? { onMiss: outcome.onMiss } : {}),
        ...(maximizesDamage(castResult) && outcome.kind === "damage" ? { maximize: true } : {}),
        label,
        detail
      });
      if (outcome.attack !== "spell") return [result];
      const { attackBonus } = numbers;
      if (!Number.isInteger(attackBonus)) throw new Error("Missing spell attack bonus");
      const blessing = globalScope.TabletopMode?.getBlessing?.();
      return [Object.freeze({
        expression: `1d20${attackBonus < 0 ? "" : "+"}${attackBonus}${blessing?.formula || ""}`,
        ...(blessing ? { bonusDie: blessing } : {}),
        label: `${entry.spell.nameZh}｜${formatCastLevel(castResult.effectiveLevel)}｜命中檢定${repeatLabel ? `｜${repeatLabel}` : ""}`,
        detail: (castResult.attackAdvantage ? "天生術法使攻擊有優勢，擲 2 顆取高。" : "") + (blessing ? `${blessing.note}。` : "") + "把總值報給 DM，確認有沒有命中。"
          + (outcome.onMiss ? "命中套用完整傷害，未命中減半。" : "命中才套用對應傷害。"),
        check: "attack",
        ...(castResult.attackAdvantage ? { advantage: true } : {})
      }), result];
    });
  }

  // 手擲時不逐束列出。數值相同的多束合成一組，寫明次數，攻擊另附重擊的骰式。
  function buildHandEntries(entry, castResult, numbers, outcomes) {
    const groups = [];
    for (const outcome of outcomes) {
      const same = outcome.repeat > 1 && groups.find(([first]) => first.outcomeIndex === outcome.outcomeIndex
        && first.expression === outcome.expression && first.fixed === outcome.fixed && first.damageType === outcome.damageType);
      if (same) same.push(outcome);
      else groups.push([outcome]);
    }
    return groups.flatMap(group => {
      const [first] = group;
      const rows = buildRollEntries(entry, castResult, numbers, [group.length > 1 ? { ...first, repeat: 1 } : first]);
      return rows.map(row => {
        const critical = first.attack === "spell" && row.kind === "damage" && row.expression && !row.maximize
          && `重擊 ${globalScope.TabletopResolution.criticalExpression(row.expression)}`;
        // 「每束各自擲骰」已寫在次數後面。
        const notes = String(row.detail || "").split("；").filter(note => group.length < 2 || note !== first.context);
        return { ...row, detail: [critical, ...notes].filter(Boolean).join("；"),
          ...(group.length > 1 && { label: `${row.label}｜共 ${group.length} 次，各自擲` }) };
      });
    });
  }

  function buildResolutionSteps(entry, castResult, numbers = getResolutionCastNumbers(entry, castResult),
    outcomes = getResolvedSpellOutcomes(entry, castResult, numbers)) {
    const marked = hasTargetMark(globalScope.TabletopMode?.getConcentrationSpellId?.());
    // 穩定瞄準、躲藏、逢凶化吉、無雙絕技、鑽研攻擊與上一擊留下的優勢，都要先確認命中，再處理傷害。
    const chooseDamage = globalScope.TabletopWarlock?.patron?.needsDamageRoll(outcomes);
    const stagedAttack = outcomes.some(outcome => outcome.attack === "spell")
      && (globalScope.TabletopResolution?.hasFollowUps?.() || globalScope.TabletopMode?.isInvisible() || globalScope.getFighterAttackFeatures?.()?.studied
        || globalScope.TabletopMode?.getSteadyAim?.()?.ready || globalScope.TabletopMode?.getStrokeOfLuck?.() || globalScope.TabletopBard?.getPeerlessAttack()
        || getGlowAdvantage() || outcomes.some(outcome => outcome.attack === "spell"
          && globalScope.TabletopResolution?.needsD20Choice?.("attack", castResult.attackAdvantage, {
            attack: "spell", ranged: outcome.attackMode === "ranged"
          }))
        || globalScope.TabletopRanger?.getSightAttack?.() || globalScope.TabletopWarlock?.patron?.attackTarget() || chooseDamage);
    if (!chooseDamage && !outcomes.some(outcome => outcome.save || outcome.halfOnMiss || (outcome.attackMode && !outcome.quickAttack) || ["self", "choice"].includes(outcome.target)
      || outcome.attack === "weapon-spellcasting" || ((marked || stagedAttack) && outcome.attack === "spell"))) return [];
    const steps = [];
    // 複合傷害的豁免 DC 由結算視窗統一列出，避免每項傷害重複顯示。
    const displayNumbers = outcomes.some(outcome => outcome.sharePreviousSave || outcome.halfOnMiss) ? {} : numbers;
    for (const outcome of outcomes) {
      const { label, detail, repeatLabel } = getOutcomeDisplay(entry, castResult, outcome, displayNumbers);
      if (outcome.attack === "weapon-spellcasting") {
        const weapon = castResult.weapon;
        if (!weapon) return [];
        const attackStep = steps.length;
        steps.push({ label: `${label}｜${weapon.label}`, detail, check: {
          kind: "attack", attack: "weapon", ability: "spellcasting", mode: weapon.mode,
          hand: castResult.weaponHand, bonus: weapon.attackBonus
        } });
        const extra = outcome.weaponBonusDamage ? [{
          expression: outcome.weaponBonusDamage, damageType: outcome.damageType,
          label: castResult.damageOverride ? "額外傷害" : "額外光耀傷害", maximize: castResult.maxDamage
        }] : [];
        const override = globalScope.TabletopWarlock?.patron?.damageOverride(castResult);
        const parts = override ? weapon.damage.map((part, index) => index ? part : { ...part, damageType: override }) : weapon.damage;
        for (const damage of [...parts, ...extra]) {
          const type = globalScope.SpellCatalog.damageTypeLabels[damage.damageType] || damage.damageType || "";
          steps.push({
            label: [entry.spell.nameZh, damage.label || "武器傷害", type].filter(Boolean).join("｜"),
            ...(damage.maximize ? { maximize: true } : {}),
            when: { step: attackStep, result: "hit" },
            effect: { kind: "damage", ...(damage.damageType ? { damageType: damage.damageType } : {}), ...(damage.expression ? { formula: damage.expression } : { fixed: damage.fixed }) }
          });
        }
        continue;
      }
      const check = outcome.attack === "spell"
        ? { kind: "attack", attack: "spell", ...(outcome.attackMode ? { mode: outcome.attackMode } : {}) }
        : outcome.save ? { kind: "target-save", abilities: [outcome.save], dc: { source: "spell" } } : { kind: "direct" };
      const effect = { kind: outcome.kind,
        ...(outcome.kind === "damage" && outcome.damageType ? { damageType: outcome.damageType } : {}),
        ...(outcome.expression ? { formula: outcome.expression } : { fixed: outcome.fixed }),
        ...(outcome.target ? { target: outcome.target } : {})
      };
      // 強酸箭原本由玩家照說明處理未命中減半。改為逐擊判定時，不能略掉這筆初始傷害。強力戲法由共用結算減半。
      const halfOnMiss = (marked || stagedAttack) && entry.spellId === "acid-arrow";
      if (outcome.attack === "spell" && ((outcome.attackMode && !outcome.quickAttack) || halfOnMiss || stagedAttack)) {
        const attackStep = steps.length;
        steps.push({ label: entry.spell.nameZh, check, ...(repeatLabel ? { repeatLabel } : {}) });
        steps.push({ label, detail, effect, when: { step: attackStep, result: "hit" }, ...(outcome.bonusDieOn ? { bonusDieOn: outcome.bonusDieOn } : {}) });
        if (halfOnMiss) steps.push({ label, check: { kind: "direct" }, effect,
          when: { step: attackStep, result: "miss" }, halveOnMiss: true });
        continue;
      }
      steps.push({
        label, detail,
        ...(outcome.sharePreviousSave ? { sharePreviousSave: true } : { check }),
        ...(outcome.halfOnMiss && castResult.missed === true ? { halveOnMiss: true } : {}),
        ...(outcome.save ? { onSuccess: outcome.onSuccess } : {}),
        effect
      });
    }
    return steps;
  }

  // 內建與自創法術共用：攻擊優勢、未命中重擲，以及看到傷害後才決定的重擲與追加骰。
  // 牧師戲法造成傷害後可給的臨時 HP 也接在同一處。
  function getFollowupOptions(entry, castResult, numbers) {
    const metamagic = globalScope.TabletopMetamagic;
    if (!metamagic) return {};
    const spellName = entry.spell.nameZh;
    return {
      attackAdvantage: Boolean(castResult.attackAdvantage), attackModeCanceled: castResult.attackAdvantage === false,
      onMiss: metamagic.createMissHandler(spellName, castResult),
      createFollowup(entries, details) {
        const damaged = !details.resolved || entries.some(({ row }) => row.kind === "damage");
        const damageChoice = globalScope.TabletopWarlock?.patron?.damageChoice(entries);
        const parts = [
          damageChoice?.root,
          metamagic.createRollFollowup(entries, {
            ...details, spellName, castResult, bonusDieLimit: numbers?.modifier || 0,
            onDamageTotals: damageChoice?.updateTotals
          }),
          globalScope.TabletopCleric?.createConditionNote(castResult.conditionNote),
          damaged && !castResult.storedSpell && globalScope.TabletopCleric?.createVitalityFollowup(entry.spell, entry.spellClass),
          globalScope.TabletopCleric?.createShortRestFollowup(entry.spell, castResult)
        ].filter(Boolean);
        if (parts.length < 2) return parts[0] || null;
        const root = createElement("div", "tabletop-spell-followup");
        root.append(...parts);
        return root;
      }
    };
  }

  async function resolveSpellCast(entry, castResult, options, concentration = null) {
    options = { hpBefore: globalScope.TabletopMode?.getLifeStatus?.().currentHp, ...options };
    if (castResult.hitDiceHealing) return globalScope.TabletopResolution.present([castResult.hitDiceHealing.row], options);
    const numbers = getResolutionCastNumbers(entry, castResult);
    const outcomes = getResolvedSpellOutcomes(entry, castResult, numbers);
    if (!outcomes.length) {
      const buttons = globalScope.createSpellSummonButtons?.(entry.spellId, castResult.effectiveLevel, {
        numbers, damageType: castResult.damageType, summonForm: castResult.summonForm, halfSummonHp: castResult.halfSummonHp, storedSpell: castResult.storedSpell, committed: true
      });
      if (!buttons?.length) return null;
      const content = createElement("div", "tabletop-spell-detail");
      content.append(createElement("p", "", options.summary + (options.notes || []).join("")), ...buttons);
      await globalScope.AppDialog.showContent({ title: options.title, content, trigger: options.trigger, confirmLabel: "關閉", allowNested: true });
      return { ok: true };
    }
    // 直接由擲表觸發的法術沒有施法選項，擲骰後也不能追加超魔法。
    const automatic = castResult.method === "random";
    if (!automatic) options = { ...options, ...getFollowupOptions(entry, castResult, numbers) };
    const steps = buildResolutionSteps(entry, castResult, numbers, outcomes);
    const result = steps.length
      ? await globalScope.TabletopResolution.run(steps, { ...options, numbers, builtInSpell: true,
        spellWeapon: castResult.weapon, healingTarget: castResult.healingTarget,
        confirmAttack: Boolean(globalScope.TabletopWarlock?.patron?.needsDamageRoll(outcomes) || globalScope.TabletopWarlock?.patron?.attackTarget()),
        maximizeDamage: !castResult.weapon && maximizesDamage(castResult), saveDisadvantage: castResult.saveDisadvantage,
        turnSaveNote: castResult.turnSaveNote,
        halfOnAvoid: halvesAvoidedDamage(entry, castResult) })
      : globalScope.TabletopResolution.present(globalScope.DiceRoller?.isEnabled?.() ? buildRollEntries(entry, castResult, numbers, outcomes)
        : buildHandEntries(entry, castResult, numbers, outcomes), options);
    const used = outcomes[outcomes.length - 1].usedOnceModifiers;
    if (concentration && used?.length && result?.ok && globalScope.TabletopMode.getConcentrationCast() === concentration) {
      const usedOnceModifiers = [...(concentration.usedOnceModifiers || []), ...used];
      globalScope.TabletopMode.setConcentrationSpellId(entry.spellId, "", { cast: { ...concentration, usedOnceModifiers } });
    }
    return result;
  }

  function getCustomSpellCastContext(spell, { effectiveLevel = spell.level, storedSpell, numbers } = {}) {
    return { spellLevel: spell.level, effectiveLevel, characterLevel: storedSpell ? numbers.characterLevel : getCharacterLevel() };
  }

  function customFormulaSteps(spell, entry, castResult) {
    if (!spell.resolution.some(step => step.check?.dcFormula || step.effect?.amountFormula)) return { ok: true, steps: spell.resolution };
    const snapshot = castResult.storedSpell === true;
    const values = globalScope.TabletopCustomSpells.formulaValues(getResolutionCastNumbers(entry, castResult),
      castResult.effectiveLevel ?? spell.level, snapshot);
    return globalScope.UserContent.resolveFormulaSteps(spell.resolution, spell, values, { snapshot, spellLevel: spell.level });
  }

  function getCustomCastAmmoBlocker(spell, castResult = {}, entry) {
    if (!spell?.resolution?.length) return "";
    const resolved = customFormulaSteps(spell, entry, castResult);
    if (!resolved.ok) return resolved.error;
    const steps = globalScope.TabletopResolution.resolveSpellSteps(resolved.steps, getCustomSpellCastContext(spell, castResult));
    if (!steps) return "請確認升環後的結算數值和骰數。";
    return globalScope.TabletopActions?.getAttackAmmoBlocker?.(steps) || "";
  }

  function getBlessedHealerRecovery(castResult, restoresOtherCreatureHitPoints) {
    return buildBlessedHealerRecovery({
      className: classIdIfPresent("cleric"),
      characterLevel: getClassLevel("cleric"),
      castMethod: castResult.method,
      effectiveLevel: castResult.effectiveLevel,
      restoresOtherCreatureHitPoints
    });
  }

  function applyBlessedHealerRecovery(amount) {
    let recovery = null;
    try {
      recovery = globalScope.TabletopResolution.applyEffect("healing", amount, {
        target: "self", sourceLabel: "神佑醫者："
      });
    } catch (error) {
      console.error("Blessed Healer recovery failed after cast commit.", error);
    }
    if (recovery?.ok) {
      return recovery.restoredHp > 0
        ? `神佑醫者：你恢復 ${recovery.restoredHp} 點 HP`
        : "神佑醫者：你的 HP 已滿";
    }
    return `神佑醫者：HP 沒有自動更新，請手動恢復 ${amount} 點`;
  }

  async function resolveCustomCast(spell, entry, castResult, trigger, summary) {
    entry = getFeatureCastEntry(entry, castResult);
    const description = spell && globalScope.TabletopCustomSpells?.castDescription?.(spell, entry, castResult, true);
    const resolved = await runCustomSteps(spell, entry, castResult, trigger, summary);
    if (!description) return resolved;
    const content = createElement("div", "tabletop-spell-detail");
    content.append(createElement("p", "", summary), description);
    await globalScope.AppDialog.showContent({ title: `${spell.nameZh}施法結果`, content, trigger, confirmLabel: "關閉", allowNested: true });
    return true;
  }

  async function runCustomSteps(spell, entry, castResult, trigger, summary) {
    if (!spell?.resolution?.length) return false;
    const stored = castResult.storedSpell === true;
    const healsOther = spell.resolution.some(({ effect }) => effect?.kind === "healing" && effect.target !== "self"
      && (effect.target !== "choice" || castResult.healingTarget === "display"));
    const recovery = !stored && getBlessedHealerRecovery(castResult, healsOther);
    const numbers = getResolutionCastNumbers(entry, castResult);
    const { transmute } = castResult;
    const override = globalScope.TabletopWarlock?.patron?.damageOverride(castResult);
    const resolved = customFormulaSteps(spell, entry, castResult);
    if (!resolved.ok) {
      globalScope.AppDialog.notify(resolved.error, { tone: "warning" });
      return false;
    }
    const steps = override ? resolved.steps.map(step => step.effect?.kind === "damage"
      ? { ...step, effect: { ...step.effect, damageType: override } } : step)
      : transmute ? resolved.steps.map(step => step.effect?.damageType === transmute.from
      ? { ...step, effect: { ...step.effect, damageType: transmute.to } } : step) : resolved.steps;
    let triggeredRecovery = false;
    const result = await globalScope.TabletopResolution.run(steps, {
      title: `${spell.nameZh}施法結果`, sourceLabel: spell.nameZh, trigger, summary, numbers,
      hpBefore: globalScope.TabletopMode?.getLifeStatus?.().currentHp,
      ...getFollowupOptions({ ...entry, spell }, castResult, numbers),
      spellCast: getCustomSpellCastContext(spell, castResult),
      spellOutcomeModifiers: stored ? [] : getSpellOutcomeModifiers({ ...entry, spellId: spell.spellId, spell, customSpell: spell }, castResult),
      maximizeHealing: maximizedHealingLabel(castResult),
      maximizeDamage: maximizesDamage(castResult),
      saveDisadvantage: castResult.saveDisadvantage,
      turnSaveNote: castResult.turnSaveNote,
      halfOnAvoid: halvesAvoidedDamage({ spell }, castResult),
      healingTarget: castResult.healingTarget,
      onHealOther: recovery ? () => {
        if (triggeredRecovery) return;
        triggeredRecovery = true;
        const message = applyBlessedHealerRecovery(recovery.amount);
        globalScope.AppDialog?.notify(message, { tone: "info" });
      } : null
    });
    if (!result?.ok && !["canceled", "ammunition"].includes(result?.reason)) {
      globalScope.AppDialog?.notify(`${summary}請依術文手動處理。`, { tone: "warning" });
    }
    return true;
  }

  function concentrationCast(entry, result) {
    const meta = globalScope.SpellCatalog.getCastMetadata(entry.spellId);
    const sourceKey = ["grant-resource", "spell-points", "feature-cleric-divine-intervention"].includes(result.method)
      && ["class", "subclass"].includes(entry.spellSource) && entry.sourceKey;
    const onSelf = globalScope.TabletopCleric?.isOnSelf(result.spellTarget);
    if (!sourceKey && !result.extended && !result.saveDisadvantage && !result.maxDamage && !onSelf && !result.onCompanion
      && !result.illusion && !result.halfSummonHp && !result.damageOverride && !result.targetAbility
      && !meta?.summon && !meta?.weaponBuff && !meta?.outcomes.some(row => row.triggerLabel)) return null;
    return {
      ...(sourceKey ? { sourceKey } : {}),
      spellId: entry.spellId, spellClass: entry.spellClass, storedSpell: result.storedSpell,
      effectiveLevel: result.effectiveLevel, damageType: result.damageType, summonForm: result.summonForm,
      ...(result.illusion ? { illusion: true } : {}), ...(result.halfSummonHp ? { halfSummonHp: true } : {}),
      ...(result.damageOverride ? { damageOverride: result.damageOverride } : {}),
      ...(result.targetAbility ? { targetAbility: result.targetAbility } : {}),
      ...(result.sizeChange ? { sizeChange: result.sizeChange } : {}),
      ...(result.extended ? { extended: true } : {}), ...(result.transmute ? { transmute: result.transmute } : {}),
      ...(result.saveDisadvantage ? { saveDisadvantage: true } : {}),
      ...(result.maxDamage ? { maxDamage: true } : {}),
      ...(onSelf ? { onSelf: true } : {}),
      ...(result.onCompanion ? { onCompanion: true } : {}),
      weaponHand: result.weaponHand, weaponName: result.weaponName, weaponUid: result.weaponUid,
      numbers: { proficiencyBonus: globalScope.getProficiencyBonus?.(castingEffects()), characterLevel: getCharacterLevel(),
        ...getResolutionCastNumbers(entry, result) }
    };
  }

  // 雷霆萬鈞的反噬在這裡扣 HP。施法後才會擲的傷害沒有自動結算，另列出這個回合的最大值。
  async function describeEvokerCast(entry, castResult, trigger) {
    const wizard = globalScope.TabletopWizard;
    if (!wizard) return "";
    const lines = [await wizard.settleSchoolCast?.(entry, castResult, trigger), await wizard.settleBacklash(castResult, trigger)];
    if (castResult.overchannel) {
      const numbers = getResolutionCastNumbers(entry, castResult);
      const later = (globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.outcomes || []).flatMap((outcome, triggerIndex) => {
        if (!outcome.castTurn) return [];
        const [row] = globalScope.SpellCatalog.resolveCastOutcomes(entry.spellId, { effectiveLevel: castResult.effectiveLevel,
          characterLevel: getCharacterLevel(), spellcastingModifier: numbers.modifier ?? 0, triggerIndex });
        return `${outcome.triggerLabel || outcome.context}：${row.expression} 取 ${globalScope.SpellCatalog.getExpressionMaximum(row.expression)}。`;
      });
      if (later.length) lines.push("這個回合內造成的傷害請手動取最大值。" + later.join(""));
    }
    const sculpt = wizard.getSculptNote(entry.spellId, castResult.effectiveLevel);
    if (sculpt) lines.push(`法術塑形：${sculpt}`);
    if (wizard.getPotentCantrip(entry.spell) === "ask") lines.push("強力戲法：這個戲法不是直接對生物施放，未命中時能否減半請詢問 DM。");
    return lines.join("");
  }

  // 補滿 HP 不經擲骰。自己的部分直接套用，其他生物列出要請對方處理的內容。
  // HP 的變化由呼叫端統一列出。
  async function settleFullHealing(entry, castResult) {
    const rule = globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.fullHealing;
    if (!rule || !castResult.healingTarget) return [];
    const mode = globalScope.TabletopMode;
    const lines = [];
    if (castResult.healingTarget === "self") {
      const { ok, ended } = await mode.restoreAllHitPoints(rule.endConditions);
      if (!ok) lines.push("你的 HP 沒有自動更新，請手動補滿。");
      if (ended?.length) lines.push(`你的${ended.join("、")}已解除。`);
      if (mode.getRemovableConditions(["prone"]).length) lines.push("你可以用反應動作起身。");
    }
    if (castResult.healsOther) {
      lines.push(`對方：請補滿 HP，解除${mode.getConditionNames(rule.endConditions).join("、")}。倒地時可用反應動作起身。`);
    }
    return lines;
  }

  function showSettled(lines, entry, summary, trigger) {
    const content = createElement("div", "tabletop-result-summary");
    const list = document.createElement("ul");
    list.append(...lines.map(line => createElement("li", "", line)));
    content.append(list, createElement("p", "", summary));
    return globalScope.AppDialog.showContent({ title: `${entry.spell.nameZh}施法結果`, content, confirmLabel: "完成", trigger });
  }

  function beginConcentration(entry, castResult) {
    if (castResult.polymorphForm || !requiresConcentration(entry, castResult)) return;
    const mode = globalScope.TabletopMode;
    const currentId = mode?.getConcentrationSpellId?.() || "";
    const message = currentId && currentId !== entry.spellId
      ? `${getConcentrationName(currentId)}已結束，改為專注${entry.spell.nameZh}。`
      : `開始專注於${entry.spell.nameZh}。`;
    mode?.setConcentrationSpellId(entry.spellId, message, { recast: true, cast: concentrationCast(entry, castResult) });
  }

  // 不需專注、但要記得結算的法術（神恩、熾焰斬）用狀態卡記下這次的環階與豁免 DC。
  function recordSpellState(entry, castResult, { intro = true } = {}) {
    if (castResult.handForm) return globalScope.TabletopTrickster.recordHand(castResult);
    const mode = globalScope.TabletopMode;
    const state = mode?.getStateDefinitions?.().find(item => item.grantedSpell === entry.spellId &&
      (item.owner?.kind === "spell" || (entry.castWithChoice && item.id === entry.sourceKey)));
    if (!state) return "";
    const { saveDc } = getResolutionCastNumbers(entry, castResult);
    const { ok, replaced } = mode.recordGrantedSpellState(state.id, entry.spellId, {
      "cast-level": "level-" + castResult.effectiveLevel, ...(Number.isInteger(saveDc) ? { "save-dc": "dc-" + saveDc } : {}),
      ...(castResult.saveDisadvantage ? { "save-disadvantage": "yes" } : {}),
      ...(castResult.maxDamage ? { "max-damage": "yes" } : {}),
      ...(entry.castWithChoice && castResult.extended ? { duration: "extended" } : {})
    });
    if (!ok) return `同時生效的狀態已達上限，請自行記錄${state.label}。`;
    return (intro ? state.startNote || "" : "") + (replaced ? state.replacedNote || "" : "");
  }

  async function completeCast(entry, castResult, trigger = null) {
    if (await settleCast(entry, castResult, trigger) === false) return;
    await globalScope.TabletopMetamagic?.resolveUserRolls(castResult, getStableSpellTrigger(entry, trigger));
  }

  async function settleCast(entry, castResult, trigger) {
    entry = getFeatureCastEntry(entry, castResult);
    castResult = applyCastEffects(entry, castResult);
    const visibilityNote = onSpellCast(entry, castResult);
    const { previousConcentration = readConcentration() } = castResult;
    if (!castResult.grantedStateId) globalScope.TabletopMode?.endRecastSpellStates?.(entry.spellId);
    if (castResult.hitDiceHealing) spendSpellHitDice(castResult.hitDiceHealing);
    if (castResult.polymorphForm) {
      const result = globalScope.TabletopMode.startState("spell-polymorph", { form: castResult.polymorphForm, by: "self" });
      if (!result.ok) globalScope.AppDialog?.notify(result.message, { tone: "warning" });
      // 變形時已開始專注，沿用這次施法的延效與額外對象。
      else if (castResult.extended || castResult.onCompanion) globalScope.TabletopMode.setConcentrationSpellId(entry.spellId, "", { cast: concentrationCast(entry, castResult) });
    }
    if (castResult.effectSelf) {
      globalScope.TabletopMode?.setPersistentSpellEffect(entry.spellId, true);
    }
    beginConcentration(entry, castResult);
    const endedNote = endedConcentrationNote(previousConcentration);
    let enhancementSummary = visibilityNote + (globalScope.TabletopMetamagic?.describe(castResult.metamagic) || "") + recordSpellState(entry, castResult);
    if (castResult.freeState) {
      const { ok, replaced } = globalScope.TabletopMode.recordGrantedSpellState(castResult.freeState.id, entry.spellId, castResult.freeState.choices);
      if (!ok) enhancementSummary += "請自行記錄免專注的持續時間。";
      else if (replaced) enhancementSummary += "狀態卡改記這次施法，先前免專注的那次請自行計時。";
    }

    // 本次施法的隱形、專注與持續狀態先處理完，再等耗位觸發的效果結束，才進行法術攻擊等結算。
    if (!await afterClassCast(entry, castResult, trigger)) return false;
    const hpBefore = globalScope.TabletopMode?.getLifeStatus?.().currentHp;
    // 不擲骰的結果用視窗逐行列出，自己的部分直接套用。
    const initialUndo = globalScope.TabletopMode?.getUndoToken?.();
    const settled = [...await settleFullHealing(entry, castResult), ...globalScope.TabletopCleric?.settleRestoration(castResult.restoration) || [],
      ...globalScope.TabletopCleric?.settleBlessing(entry.spellId, castResult, getResolutionCastNumbers(entry, castResult).modifier) || []];
    const companion = castResult.onCompanion && globalScope.TabletopRanger?.settleCompanionSpell?.(entry, castResult, initialUndo);
    if (companion?.note) enhancementSummary += companion.note;
    enhancementSummary += globalScope.TabletopRanger?.rangerCastNote?.(castResult) || "";
    const blessedHealer = getBlessedHealerRecovery(castResult, Boolean(castResult.restoresOtherCreatureHitPoints && canHealAnother(entry.spellId)));
    const before = globalScope.TabletopMode?.getUndoToken?.();
    const blessedHealerSummary = blessedHealer ? `${applyBlessedHealerRecovery(blessedHealer.amount)}。` : "";
    // 神佑醫者、解除狀態和接下來的治療屬於同一次施法，復原時一起回到施法前。
    const getCastUndo = () => {
      const token = globalScope.TabletopMode?.getUndoToken?.();
      return token === before ? null : token;
    };
    const conditionNote = castResult.ownHealing === undefined && globalScope.TabletopCleric?.settleHealingConditions(
      globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.endConditions, castResult.healingTarget, getCastUndo());
    if (conditionNote) castResult = { ...castResult, conditionNote };

    await new Promise(resolve => globalScope.requestAnimationFrame(resolve));
    enhancementSummary += await describeEvokerCast(entry, castResult, getStableSpellTrigger(entry, trigger));
    const creation = globalScope.TabletopBard?.getCreationNote(entry.spellId);
    if (creation?.result) enhancementSummary += `創世之言：${creation.result}`;
    const stableTrigger = getStableSpellTrigger(entry, trigger);

    const summary = describeCast(entry, castResult) + blessedHealerSummary + (enhancementSummary ? `${enhancementSummary.replace(/。$/u, "")}。` : "");
    const ownHp = (healed = false) => globalScope.TabletopResolution.describeOwnHp(hpBefore, healed);
    // 要照著請隊友改 HP 和狀態，用視窗列出，看完再關。援助術另外列出最大 HP，不重複。
    const fullHealing = castResult.healingTarget && globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.fullHealing;
    if (settled.length || fullHealing) {
      await showSettled([castResult.spellTarget ? "" : ownHp(castResult.healingTarget === "self"), ...settled, endedNote].filter(Boolean),
        entry, summary, stableTrigger);
      return;
    }
    let result;
    try {
      // 分配治療量不擲骰，用清單列出自己與其他生物各拿多少。
      if (castResult.ownHealing !== undefined) {
        const [row] = getResolvedSpellOutcomes(entry, castResult, getResolutionCastNumbers(entry, castResult));
        const lines = globalScope.TabletopCleric.settleDividedHealing(castResult, {
          total: row.fixed ?? row.expression, bonus: getLifeDiscipleModifier(castResult)?.value || 0, undo: getCastUndo(),
          conditions: globalScope.SpellCatalog.getCastMetadata(entry.spellId).endConditions?.conditions || []
        });
        await showSettled([ownHp(castResult.ownHealing > 0), ...lines, endedNote].filter(Boolean), entry, summary, stableTrigger);
        return;
      }
      const customItemSpell = entry.itemSpell && entry.spell.source === "user" ? globalScope.TabletopCustomSpells.getRecord(entry.spellId) : null;
      if (customItemSpell) {
        if (!await resolveCustomCast(customItemSpell, entry, castResult, stableTrigger, summary + endedNote)) {
          globalScope.AppDialog?.notify(summary + endedNote, { tone: "success" });
        }
        return;
      }
      result = await resolveSpellCast(entry, castResult, {
        title: `${entry.spell.nameZh}施法結果`,
        onApplyEffect: companion?.onApplyEffect,
        chooseAdditionalHp: companion?.chooseAdditionalHp,
        sourceLabel: entry.spell.nameZh,
        trigger: stableTrigger,
        undo: getCastUndo(),
        summary, hpBefore, notes: [endedNote].filter(Boolean)
      });
    } catch (error) {
      console.error("Spell outcome resolution failed after cast commit.", error);
      globalScope.AppDialog?.notify(`${summary}${endedNote}施法結果無法計算，請依法術說明手動處理。`, { tone: "warning" });
      restoreStableFocus(entry.spellId, stableTrigger, entry.sourceKey);
      return;
    }
    if (result === null) {
      globalScope.AppDialog?.notify(summary + endedNote, { tone: "success" });
      restoreStableFocus(entry.spellId, stableTrigger, entry.sourceKey);
    } else if (!result?.ok && result?.reason !== "canceled" && result?.reason !== "ammunition") {
      globalScope.AppDialog?.notify(`${summary}${endedNote}請依法術說明手動處理。`, { tone: "warning" });
      restoreStableFocus(entry.spellId, stableTrigger, entry.sourceKey);
    }
  }

  // 沒有擲骰結果的戲法原本不能在跑團施放；有持續效果的（橡棍術）例外，施放時啟用效果。
  function canCastSpellFromTabletop(spellId, entry) {
    if (entry?.spellSource === "race" && getEntryCastNumbers(entry)?.missingAbility) return false;
    return Boolean((entry?.resourceKey || entry?.castWithFeature) && globalScope.SpellCatalog.getCastMetadata(spellId))
      || globalScope.TabletopWizard?.bonusSpell?.(spellId)
      || globalScope.TabletopTrickster?.bonusSpell(spellId)
      || globalScope.SpellCatalog.canCastFromTabletop(spellId)
      || Boolean(globalScope.TabletopRanger?.getCompanionSpell?.(spellId))
      || Boolean(globalScope.TabletopMode?.getPersistentSpellEffects?.().some(effect => effect.spellId === spellId));
  }

  let castPending = false;
  async function castOnce(cast) {
    if (castPending) return false;
    castPending = true;
    try {
      return await cast();
    } finally {
      castPending = false;
    }
  }

  async function castSpell(entry, trigger) {
    const blocker = globalScope.TabletopMode?.getCastingBlocker?.(entry);
    if (blocker?.blocked) {
      globalScope.AppDialog?.notify(blocker.reason, { tone: "warning" });
      return;
    }
    if (isWildCompanionEntry(entry)) {
      await globalScope.TabletopDruid?.openOperation("companion", trigger);
      return;
    }
    if (!entry?.spell || !canCastSpellFromTabletop(entry.spellId, entry)) return;
    const selectableTypes = globalScope.SpellCatalog.getSelectableCastDamageTypes(entry.spellId);
    // 開始專注前讓玩家確認是否替換，需選目標狀態或施法武器時也使用同一個視窗。
    const needsChoice = globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.outcomes.some(outcome => outcome.targetHealth || outcome.attack === "weapon-spellcasting");
    const needsCantripDialog = entry.spell.level === 0 && (requiresConcentration(entry) || selectableTypes.length > 1 || needsChoice || patronControl(entry)
      || globalScope.TabletopRanger?.getCompanionSpell?.(entry.spellId)
      || globalScope.TabletopWizard?.getIllusion?.(entry.spellId)?.minor
      || globalScope.TabletopTrickster?.bonusSpell(entry.spellId)
      || globalScope.TabletopMode?.getPersistentSpellEffects?.().some(effect => effect.spellId === entry.spellId));
    const freeCantrip = entry.spell.level === 0 && !entry.resourceKey && !entry.castWithFeature;
    const metamagic = globalScope.TabletopMetamagic;
    const needsEnhancement = freeCantrip && !needsCantripDialog && Boolean(metamagic) && (
      (globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.outcomes.some(outcome => outcome.attack === "spell") && hasInnateAdvantage(entry))
      || metamagic.hasUsableOption(getMetamagicContext(entry, { methodId: "cantrip", effectiveLevel: 0, concentration: false,
        damageType: selectableTypes[0], metadata: globalScope.SpellCatalog.getCastMetadata(entry.spellId) })));
    const castResult = freeCantrip && !needsCantripDialog && !needsEnhancement
      ? Object.freeze({ ok: true, method: "cantrip", effectiveLevel: 0, resourceLabel: "不消耗資源", damageType: "" })
      : await requestCastConfiguration(entry, trigger, freeCantrip);
    if (!castResult?.ok) {
      restoreStableFocus(entry.spellId, trigger, entry.sourceKey);
      return;
    }
    await completeCast(entry, castResult, trigger);
  }

  // 同一個法術有好幾個來源時，優先用有免費次數的那一筆。
  function getPreparedSpellEntry(spellId, preferredClass) {
    const entries = getSelectedSpellEntries().filter(entry => entry.spellId === spellId && !entry.itemSpell);
    if (preferredClass) {
      const own = entries.find(entry => entry.spellClass === preferredClass && entry.spellSource === "subclass");
      if (own) return own;
    }
    return entries.find(entry => entry.freeUseControls?.length) || entries[0] || null;
  }

  function getStateChoiceAction(id) {
    const entry = globalScope.TabletopMode.getStateChoiceSpellEntries([id])[0];
    if (!entry) return null;
    const blocker = globalScope.TabletopMode.getCastingBlocker(entry);
    return { label: "施放" + entry.spell.nameZh, disabled: blocker.blocked,
      status: blocker.reason || globalScope.SpellCatalog.getSpellHeader(entry.spellId).castingTime + "，無須法術位",
      run: trigger => castOnce(() => castSpell(entry, trigger)) };
  }

  // 先預覽，下一步仍由一般施法視窗決定目標、專注與消耗。選擇本身不改動法術清單。
  async function chooseFeatureSpell(featureId, trigger) {
    const mode = globalScope.TabletopMode;
    const entries = mode.getFreeCastSpellEntries(featureId);
    if (!entries.length) {
      globalScope.AppDialog.notify("目前無法使用這項能力施法。", { tone: "warning" });
      return;
    }
    const content = createElement("div", "tabletop-cast-form");
    const field = createElement("label", "tabletop-cast-form__field");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    select.required = true;
    select.add(new Option("請選擇法術", "", true, true));
    select.options[0].disabled = true;
    let group;
    for (const { spell } of entries) {
      const level = formatCastLevel(spell.level);
      if (group?.label !== level) {
        group = document.createElement("optgroup");
        group.label = level;
        select.append(group);
      }
      group.append(new Option(spell.source === "user" ? globalScope.formatUserContentName(spell.nameZh) : spell.nameZh, spell.spellId));
    }
    field.append("牧師法術（含未準備的法術）", select);
    const preview = document.createElement("div");
    content.append(field, preview);
    const selected = () => entries.find(entry => entry.spellId === select.value);
    select.addEventListener("change", () => {
      const entry = selected();
      if (entry) preview.replaceChildren(entry.customSpell
        ? globalScope.TabletopCustomSpells.createDetailBody(entry.customSpell, getEntryCastNumbers(entry))
        : createSpellDetailContent(entry.spell, entry));
    });
    const entry = await globalScope.AppDialog.showContent({
      title: entries[0].sourceLabel, trigger, content, cancelLabel: "取消", confirmLabel: "下一步", initialFocus: "content",
      message: "以魔法動作施放，免材料成分。確認施法後才消耗次數。",
      resolveConfirm: () => select.reportValidity() && selected()
    });
    if (!entry) return;
    if (!mode.getSpellCastOptions(entry).methods.length) {
      globalScope.AppDialog.notify("能力、法術或資源已變更，請重新選擇。", { tone: "warning" });
      return;
    }
    if (entry.customSpell) return globalScope.TabletopCustomSpells.cast(entry.customSpell, trigger, entry);
    return castSpell(entry, trigger);
  }

  function canRollStoredSpell(entry) {
    if (entry.missing) return false;
    const outcomes = globalScope.SpellCatalog.getCastMetadata(entry.spellId)?.outcomes?.filter(outcome => outcome.autoOnCast);
    if (!outcomes?.length) return false;
    const stats = entry.storedSpell.stats;
    return Number.isInteger(stats.modifier) && Number.isInteger(stats.characterLevel) && Number.isInteger(stats.proficiencyBonus)
      && (!outcomes.some(outcome => outcome.attack === "spell") || Number.isInteger(stats.attackBonus))
      && (!outcomes.some(outcome => outcome.save) || Number.isInteger(stats.saveDc));
  }

  async function castStoredSpell(entry, trigger, afterCommit) {
    if (globalScope.SHARE_MODE === true) return false;
    const mode = globalScope.TabletopMode;
    const inventory = globalScope.Inventory;
    globalScope.AppDialog.dismissToasts?.({ variant: "stored-spell-cast" });
    const state = getStoredSpellState(entry);
    const blocker = mode?.getCastingBlocker?.();
    if (state.blocked || blocker?.blocked) {
      globalScope.AppDialog?.notify(state.blocked || blocker.reason, { tone: "warning" });
      return false;
    }
    const { spellId, spell, storedSpell: record } = entry;
    const hand = globalScope.TabletopTrickster?.createHandControl(entry);
    const companionSpell = globalScope.TabletopRanger?.getCompanionSpell?.(spellId);
    const ranger = globalScope.TabletopRanger?.createRangerCast?.(entry);
    const getCustomSpell = () => globalScope.TabletopCustomSpells?.getRecord(spellId);
    const customSpell = spell.source === "user" ? getCustomSpell() : null;
    const structuredCustom = Boolean(customSpell?.resolution?.length);
    const healingTarget = structuredCustom ? globalScope.TabletopResolution.createHealingTargetControl(customSpell.resolution)
      : getSpellHealingTarget(globalScope.SpellCatalog.getCastMetadata(spellId)?.outcomes || [], companionSpell?.healing);
    const blessing = globalScope.TabletopCleric?.createBlessingControl(spellId, () => { error.textContent = ""; });
    const hitDice = createSpellHitDiceControl(entry, () => ({
      storedSpell: true, effectiveLevel: record.level, numbers: record.stats
    }), () => { error.textContent = ""; });
    let hitDiceHealing;
    const shouldRoll = Boolean(hitDice) || canRollStoredSpell(entry);
    const choices = createCastChoices(globalScope.SpellCatalog.getCastMetadata(spellId), () => previewSummon());
    const summonButtons = (damageType, level = record.level) => globalScope.createSpellSummonButtons?.(spellId, level,
      { numbers: record.stats, storedSpell: true, damageType, ...choices.read(level) }) || [];
    const hasSummon = summonButtons().length > 0;
    const types = !choices.controlsDamage && (shouldRoll || hasSummon || globalScope.SpellCatalog.getCastMetadata(spellId)?.weaponBuff)
      ? globalScope.SpellCatalog.getSelectableCastDamageTypes(spellId) : [];
    const body = createElement("div", "tabletop-cast-form");
    // 儲法確認視窗只保留摘要中套用儲法快照、隨傷害選擇更新的召喚物連結。
    body.appendChild(createSpellDetailContent(spell, entry, {
      hideSummonLinks: hasSummon, itemSummary: storedSpellUsage(record, state)
    }));
    const summary = createElement("dl", "tabletop-cast-summary");
    const currentId = mode.getConcentrationSpellId();
    let concentration = requiresConcentration(entry);
    const feature = ranger && concentration && getSpellFeature(spellId);
    const optional = feature?.concentrationFree;
    const levelRow = createSummaryRow("施放環階", formatCastLevel(record.level));
    levelRow.dataset.castLevel = "true";
    summary.append(createSummaryRow("消耗", `1 次儲存的法術（${state.remaining} → ${state.remaining - 1}）`), levelRow);
    summary.append(...getCastEffectRows(entry, "item"));
    const warning = concentration && currentId && currentId !== spellId && createConcentrationWarning();
    if (warning) body.prepend(warning.element);
    const focusRow = concentration && createSummaryRow("專注", "");
    if (focusRow) summary.append(focusRow);
    body.appendChild(summary);
    if (ranger?.element) body.append(ranger.element);
    if (hand) body.append(hand.element);
    if (optional) body.append(concentrationField(spellId, feature, false, skip => {
      concentration = !skip;
      error.textContent = "";
      updateMetamagic();
    }));
    if (healingTarget) body.appendChild(healingTarget.element);
    if (blessing) body.appendChild(blessing.element);
    if (hitDice) {
      body.append(hitDice.element);
      hitDice.update();
    }
    if (!shouldRoll && !structuredCustom && !hasSummon && !blessing) body.appendChild(createElement("p", "", STORED_SPELL_MANUAL));
    let damageType = types[0] || "";
    const summonRow = hasSummon ? createSummaryRow("召喚物", "") : null;
    const previewSummon = () => summonRow?.querySelector("dd").replaceChildren(...summonButtons(damageType, getLevel()));
    body.append(...choices.fields);
    const metamagic = globalScope.TabletopMetamagic?.createControl(() => { error.textContent = ""; updateMetamagic(); }, { source: "item" });
    const getLevel = () => record.level + (metamagic?.read()?.levelBonus || 0);
    const storedCast = () => ({ storedSpell: true, effectiveLevel: record.level, damageType, numbers: record.stats, ...choices.read(getLevel()) });
    const companion = companionSpell?.createControl({
      healingTarget, onChange: () => { error.textContent = ""; companion.update(); },
      getTarget: () => healingTarget?.read() || blessing?.read() || choices.read(getLevel()).spellTarget,
      getOutcomes: () => getResolvedSpellOutcomes(entry, { ...storedCast(), effectiveLevel: getLevel() }, record.stats),
      stored: !blessing
    });
    if (companion) {
      body.append(companion.element);
      body.addEventListener("change", companion.update);
    }
    const enhancementRows = [];
    const updateMetamagic = () => {
      metamagic?.update(getMetamagicContext(entry, { methodId: "item", metadata: globalScope.SpellCatalog.getCastMetadata(spellId),
        ...hand?.read(), damageType, effectiveLevel: record.level, concentration, durationMinutes: !concentration && optional ? optional.durationMinutes : 0 }));
      const enhancement = metamagic?.read();
      if (warning) warning.update(concentration ? getConcentrationName(currentId) : "");
      if (focusRow) {
        focusRow.hidden = Boolean(warning && concentration);
        const minutes = optional?.durationMinutes * (enhancement?.keys.includes("extended") ? 2 : 1);
        focusRow.querySelector("dd").textContent = concentration ? concentrationText(spellId, currentId) : `不需專注（${feature.label}），持續 ${minutes} 分鐘`;
      }
      blessing?.update(getLevel());
      companion?.update();
      summary.querySelector("[data-cast-level] dd").textContent = formatCastLevel(getLevel());
      enhancementRows.splice(0).forEach(row => row.remove());
      if (enhancement) enhancementRows.push(
        createSummaryRow("術法點", enhancement.cost ? `消耗 ${enhancement.cost} 點` : `${enhancement.freeName}由奧術昇華免除消耗`),
        ...enhancement.notes.map(({ name, note }) => createSummaryRow(name, note))
      );
      summary.append(...enhancementRows);
      previewSummon();
    };
    if (summonRow) summary.append(summonRow);
    if (types.length > 1) {
      const field = createElement("label", "tabletop-cast-form__field");
      const select = document.createElement("select");
      select.dataset.stateTransient = "true";
      types.forEach(type => select.add(new Option(globalScope.getDamageTypeLabel?.(type) || type, type)));
      select.addEventListener("change", () => { damageType = select.value; updateMetamagic(); });
      field.append(spellId === "summon-dragon" ? "吐息傷害類型" : "傷害類型", select);
      body.appendChild(field);
    }
    if (metamagic) body.append(metamagic.element);
    if (hand) hand.element.addEventListener("change", updateMetamagic);
    updateMetamagic();
    const error = createElement("p", "tabletop-cast-form__error");
    error.setAttribute("role", "alert");
    body.appendChild(error);
    let castResult = null;
    let settled = null;
    let hpBefore;
    let endedNote = "";
    let visibilityNote = "";
    const initialSpell = JSON.stringify(customSpell || spell);
    const committed = await globalScope.AppDialog.showContent({
      title: `施放${spell.nameZh}`, variant: "stored-spell-cast", content: body, trigger, allowNested: true,
      headerNote: createElement("p", "dialog-header-note", `使用「${entry.itemSpell.label}」儲存的法術`),
      initialFocus: hitDice || blessing || ranger || companion ? "content" : "primary", dismissOnBackdrop: false,
      actions: [
        { label: "取消", value: false },
        { label: "施放", intent: "primary", resolve: async () => {
          const result = await globalScope.runCraftedInventoryTransaction(() => {
            const latestBlocker = mode.getCastingBlocker();
            const latest = getStoredSpellState(entry);
            if (latestBlocker?.blocked || latest.blocked) return { ok: false, message: latestBlocker?.reason || latest.blocked };
            if ((ranger && !ranger.valid()) || (hand && !hand.valid()) || (!concentration && optional && !mode.canRecordGrantedSpellState(optional.stateId, spellId))) {
              return { ok: false, message: "角色或狀態已變更，請確認後再施法。未消耗次數。" };
            }
            if (JSON.stringify(customSpell ? getCustomSpell() : globalScope.SpellCatalog.getSpell(spellId)) !== initialSpell
              || (concentration && mode.getConcentrationSpellId() !== currentId)) return { ok: false, message: STORED_SPELL_CHANGED };
            if (healingTarget && !healingTarget.read()) return { ok: false, message: "請先選這次治療的對象。" };
            const companionError = companion?.getError();
            if (companionError) return { ok: false, message: companionError };
            const blessingError = blessing?.getError();
            if (blessingError) return { ok: false, message: blessingError };
            if (choices.weaponChanged()) return { ok: false, message: "受術武器已變更，請重新選擇或取消後再施法。" };
            hitDiceHealing = hitDice?.prepare();
            if (hitDiceHealing?.error) return { ok: false, message: hitDiceHealing.error };
            const ammoBlocker = getCustomCastAmmoBlocker(customSpell, { effectiveLevel: getLevel(), storedSpell: true, numbers: record.stats }, entry);
            if (ammoBlocker) return { ok: false, message: ammoBlocker };
            const enhancement = metamagic?.read() || null;
            const spendError = globalScope.TabletopMetamagic?.getSpendError(enhancement);
            if (spendError) return { ok: false, message: spendError };
            if (!inventory.spendStoredSpell(entry.itemSpell.uid, record)) return { ok: false, message: STORED_SPELL_CHANGED };
            const previousConcentration = readConcentration();
            hpBefore = mode.getLifeStatus().currentHp;
            mode.endRecastSpellStates(spellId, { silent: true });
            if (hitDiceHealing) spendSpellHitDice(hitDiceHealing);
            const target = healingTarget?.read();
            castResult = { ...storedCast(), ...ranger?.read?.(), ...companion?.read(), ...hand?.read(),
              healingTarget: target === "both" ? "self" : target === "companion" ? "display" : target, healsOther: healsAnother(target), hitDiceHealing,
              ...(blessing ? { spellTarget: blessing.read() } : {}) };
            if (enhancement) castResult = globalScope.TabletopMetamagic.applyToCast(castResult, enhancement);
            castResult = applyCastEffects(entry, { ...castResult, method: "item" });
            visibilityNote = onSpellCast(entry, castResult);
            if (concentration) mode.setConcentrationSpellId(spellId, "", { silent: true, recast: true, cast: concentrationCast(entry, castResult) });
            else if (optional) {
              const state = mode.recordGrantedSpellState(optional.stateId, spellId, {
                "cast-level": "level-" + castResult.effectiveLevel, "summon-form": castResult.summonForm,
                ...globalScope.TabletopRanger.rangerSummonChoices(entry, record.stats),
                ...(enhancement?.keys.includes("extended") ? { duration: "extended" } : {})
              });
              if (state.replaced) visibilityNote += "狀態卡改記這次施法，先前免專注的那次請自行計時。";
            }
            endedNote = endedConcentrationNote(previousConcentration);
            settled = globalScope.TabletopCleric?.settleBlessing(spellId, castResult, record.stats?.modifier);
            return { ok: true };
          });
          if (result.ok) return true;
          error.textContent = result.message || "無法儲存這次施放，未消耗次數。";
          return false;
        } }
      ]
    });
    if (committed !== true) return false;
    const focus = afterCommit?.() || getStableSpellTrigger(entry, trigger);
    if (!await afterClassCast(entry, castResult, focus)) return true;
    const beastEffect = castResult.onCompanion && globalScope.TabletopRanger?.settleCompanionSpell?.(entry, castResult, mode.getUndoToken());
    const paid = castResult.metamagic?.cost ? `消耗 ${castResult.metamagic.cost} 點術法點。` : "";
    const success = `已從${entry.itemSpell.label}施放${spell.nameZh}。${paid}${globalScope.TabletopMetamagic?.describe(castResult.metamagic) || ""}`
      + (beastEffect?.note || "") + (globalScope.TabletopRanger?.rangerCastNote?.(castResult) || "")
      + (globalScope.TabletopCleric?.settleHealingConditions(globalScope.SpellCatalog.getCastMetadata(spellId)?.endConditions, castResult.healingTarget) || "")
      + visibilityNote + recordSpellState(entry, castResult) + await describeEvokerCast(entry, castResult, focus);
    mode.refresh();
    const finish = async () => {
      await globalScope.TabletopMetamagic?.resolveUserRolls(castResult, focus);
      return true;
    };
    if (settled?.length) {
      await showSettled([...settled, endedNote].filter(Boolean), entry, success, focus);
      return finish();
    }
    if (shouldRoll || customSpell || hasSummon) {
      try {
        if (customSpell) {
          if (await resolveCustomCast(customSpell, entry, castResult, focus, success + endedNote)) return finish();
        } else {
          const result = await resolveSpellCast(entry, castResult, { title: `${spell.nameZh}施法結果`, trigger: focus, sourceLabel: spell.nameZh, summary: success,
            onApplyEffect: beastEffect?.onApplyEffect, chooseAdditionalHp: beastEffect?.chooseAdditionalHp,
            hpBefore, notes: [endedNote].filter(Boolean) });
          if (result?.ok || result?.canceled) return finish();
        }
      } catch (error) {
        console.warn("儲存法術的擲骰無法完成", error);
      }
    }
    globalScope.AppDialog.notify(success + endedNote + "法術效果請依說明自行處理。",
      { tone: "success", variant: "stored-spell-cast", passive: true });
    restoreStableFocus(spellId, focus, entry.sourceKey);
    return finish();
  }

  // 從魔法物品施放：不耗法術位，確認後扣物品的次數池；擲骰開著時自動擲骰（物品固定的 DC／攻擊寫在擲骰說明）。
  // afterCommit()：扣完次數、擲骰前呼叫（物品欄關閉物品視窗），回傳之後要還焦點的元素。
  async function castItemSpell(entry, trigger = null, { afterCommit = null } = {}) {
    if (entry?.storedSpell) return castStoredSpell(entry, trigger, afterCommit);
    const blocker = globalScope.TabletopMode?.getCastingBlocker?.();
    if (blocker?.blocked) {
      globalScope.AppDialog?.notify(blocker.reason, { tone: "warning" });
      return false;
    }
    const state = getItemSpellState(entry);
    if (state.blocked) {
      globalScope.AppDialog?.notify(state.blocked, { tone: "warning" });
      return false;
    }
    const castResult = await requestCastConfiguration(entry, trigger, false, null, state);
    if (!castResult?.ok) {
      restoreStableFocus(entry.spellId, trigger, entry.sourceKey);
      return false;
    }
    await completeCast(entry, castResult, afterCommit?.() || trigger);
    return true;
  }

  function scrollAbilityText(scroll) {
    return scroll.checkDc
      ? `以智力作為施法屬性；先通過智力（奧祕）檢定 DC ${scroll.checkDc}，失敗時卷軸瓦解。`
      : "以智力作為施法屬性；戲法與 1 環法術可以直接施放。";
  }

  // 內建與自創卷軸共用。保留實體骰與檢定後的調整，讓玩家確認最終結果才消耗卷軸。
  async function showScrollDialog(options, scroll, commit) {
    if (!scroll.checkDc) return globalScope.AppDialog.showContent(options);
    const mode = globalScope.TabletopMode;
    const field = "skill-奧祕";
    const bonus = parseModifier(mode.getDruidEffectiveValue(field, getFieldValue(field)));
    const penalty = mode.logic.getExhaustionEffects(mode.collectState().exhaustionLevel).d20Penalty;
    const modifier = bonus === null ? null : bonus - penalty;
    const label = `物盡其用・智力（奧祕）檢定 DC ${scroll.checkDc}`;
    const controls = createElement("div", "tabletop-cast-form__methods");
    let dialogControls = null;
    const status = createElement("p", "", "請確認檢定結果。成功時選「施法」，失敗時選「卷軸瓦解」。");
    status.setAttribute("role", "status");
    // 寫出成敗，並讓該按的那顆成為主按鈕。兩顆都能按，加值有調整時由玩家決定。
    const describeOutcome = total => {
      const passed = total >= scroll.checkDc;
      dialogControls?.setPrimaryAction(passed ? 1 : 0);
      return passed ? `檢定成功，請按「${options.confirmLabel}」。`
        : `檢定失敗，請按「卷軸瓦解」${mode.getStrokeOfLuck?.() ? "，或先用逢凶化吉" : ""}。`;
    };
    if (penalty) controls.append(createElement("small", "", `力竭使檢定減 ${penalty}，網站擲骰已計入。`));
    if (modifier !== null && globalScope.DiceRoller?.isEnabled?.()) {
      const roll = createElement("button", "tabletop-inline-roll", `擲奧祕檢定 ${signedCastNumber(modifier)}（DC ${scroll.checkDc}）`);
      roll.type = "button";
      roll.addEventListener("click", async () => {
        const optionalMinimum = mode.getCheckDieMinimum("int", { skill: "奧祕" });
        const result = await globalScope.TabletopResolution.rollD20({ count: 1, sides: 20, modifier, includeModifier: true, label, d20Kind: "check", d20Target: "奧祕", optionalMinimum, notify: false }, roll);
        if (!result) return;
        // 可靠才能只在骰子低於下限時才有用，直接用調整後的總值判斷。
        const total = optionalMinimum && (result.keptValue ?? result.values[0]) < optionalMinimum.minimum ? optionalMinimum.minimum + modifier : result.total;
        status.textContent = `${result.equation}（DC ${scroll.checkDc}）。${result.note || ""}${describeOutcome(total)}`;
      });
      controls.append(roll);
    }
    if (mode.getStrokeOfLuck?.()) {
      const luck = createElement("button", "tabletop-inline-roll", "檢定失敗後使用逢凶化吉");
      luck.type = "button";
      luck.addEventListener("click", async () => {
        const result = await mode.requestStrokeOfLuck(luck, { modifier, label });
        if (!result) return;
        luck.disabled = true;
        status.textContent = `逢凶化吉將原骰改為 20，總值 ${result.total}（DC ${scroll.checkDc}）。${describeOutcome(result.total)}`;
      });
      controls.append(luck);
    }
    controls.append(status);
    const result = await globalScope.AppDialog.showContent({
      ...options, content: null, allowNested: true, initialFocus: "content",
      renderContent(body, dialog) {
        dialogControls = dialog;
        body.append(controls);
        if (options.content) body.append(options.content);
        else options.renderContent(body, dialog);
      },
      actions: [
        { label: "卷軸瓦解", value: "failed" },
        { label: options.confirmLabel, intent: "primary", resolve: options.resolveConfirm }
      ]
    });
    if (result !== "failed") return result;
    const target = commit();
    if (target) {
      target.focus?.({ preventScroll: true });
      globalScope.AppDialog.notify("奧祕檢定失敗，1 張卷軸瓦解，未施法。", { tone: "warning" });
    }
    return false;
  }

  // 物品欄的法術卷軸施法：資格由呼叫端檢查。commit() 在玩家確認後用掉卷軸，回傳之後要還焦點的元素；用不掉時回傳 null，不施法。
  async function castSpellScroll(spellId, { scroll, trigger = null, commit } = {}) {
    const blocker = globalScope.TabletopMode?.getCastingBlocker?.();
    if (blocker?.blocked) {
      globalScope.AppDialog?.notify(blocker.reason, { tone: "warning" });
      return false;
    }
    const spell = globalScope.SpellCatalog.getSpell(spellId);
    if (!spell || !scroll || typeof commit !== "function") return false;
    const showDialog = options => showScrollDialog(options, scroll, commit);
    // 自創法術的卷軸保留原本施法、物品與專注流程，結算由作品決定。
    if (spell.source === "user") return (await globalScope.TabletopCustomSpells?.castFromScroll?.(spellId, {
      scroll, trigger, commit, showDialog, abilityText: scroll.ability === "int" ? scrollAbilityText(scroll) : ""
    })) === true;
    const entry = Object.freeze({ spellId, spell, sourceKey: `spell-scroll:${spellId}`, sourceLabel: "法術卷軸", spellClass: "" });
    const castResult = await requestCastConfiguration(entry, trigger, false, scroll, null, showDialog);
    if (!castResult?.ok) return false;
    const { enhancement, ...cast } = castResult;
    const metamagic = globalScope.TabletopMetamagic;
    const spendError = metamagic?.getSpendError(enhancement);
    if (spendError) {
      globalScope.AppDialog.notify(spendError + "卷軸沒有消耗。", { tone: "warning" });
      return false;
    }
    const focusTarget = commit();
    if (!focusTarget) return false;
    await completeCast(entry, metamagic?.applyToCast(cast, enhancement) || cast, focusTarget);
    return true;
  }

  // 免費次數沿用這張來源卡的核取方塊。回補時不能改動同名法術或其他能力共用的次數。
  function freeUseRecovery(entry) {
    const resourceKey = resourceSpellGrant(entry)?.restoreWith;
    if (!resourceKey || globalScope.SHARE_MODE || !globalScope.TabletopResources?.setCanonicalCheckbox) return null;
    const controls = globalScope.getSpellFreeUseControls(entry)
      .map(item => item.canonical).filter(input => input.classList.contains("free-spell-use-check"));
    const control = controls.find(input => input.checked);
    const pool = control && globalScope.TabletopActions.getActionResourceState({ resourceKey });
    if (pool?.kind !== "stored" || pool.points) return null;
    const token = JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id, pool.key, pool.maximum, pool.remaining,
      controls.map(input => [input.id, input.checked])]);
    return { token, control, pool };
  }

  async function restoreFreeUse(entry, before, trigger) {
    const { pool } = before;
    if (!pool.remaining || !await globalScope.AppDialog.requestDecision({
      title: `恢復${entry.spell.nameZh}的免費次數？`, trigger, cancelLabel: "取消", confirmLabel: "恢復 1 次",
      message: `消耗 1 次${pool.label}（${pool.remaining} → ${pool.remaining - 1}）。只恢復次數，不施放法術。`
    })) return;
    const current = freeUseRecovery(entry);
    if (current?.token !== before.token
      || !globalScope.TabletopActions.consumeActionResource({ resourceKey: pool.key }, { deferUpdate: true })) {
      globalScope.AppDialog.notify("角色或資源已變更，這次沒有消耗資源。", { tone: "warning" });
      return;
    }
    globalScope.TabletopResources.setCanonicalCheckbox(current.control, false);
    globalScope.AppDialog.notify(`${entry.spell.nameZh}已恢復 1 次免費施法。`);
  }

  async function showSpellDetail(entryOrSpellId, trigger, activeCast) {
    const entry = entryOrSpellId && typeof entryOrSpellId === "object" && entryOrSpellId.spell
      ? entryOrSpellId
      : null;
    const spellId = entry?.spellId || String(entryOrSpellId || "");
    if (!entry && globalScope.TabletopCustomSpells && (globalScope.SpellCatalog?.isUserSpell?.(spellId) || /^custom-spell-/.test(spellId))) {
      // 給予法術的來源施法屬性：這個法術的每一筆都是同一組數字時才用（同時也是職業法術等情況照角色卡）。
      const sources = getSelectedSpellEntries().filter(item => item.spellId === spellId);
      const numbers = sources.map(getEntryCastNumbers);
      const castNumbers = numbers.length && numbers.every(item => item && item.text === numbers[0].text) ? numbers[0] : null;
      return globalScope.TabletopCustomSpells.showDetail({ spellId }, trigger, {
        castable: sources.length === 1, entry: sources.length === 1 ? sources[0] : null, manageConcentration: true,
        castNumbers: activeCast?.spellId === spellId ? activeCast.numbers : castNumbers });
    }
    // 用 ID 開啟時沒有施法按鈕；只有 SRD 版的法術（物品法術、藥水的法術效果）也能查看。
    const spell = entry?.spell || globalScope.SpellCatalog?.getSpell(spellId) || globalScope.SpellCatalog?.getItemSpell?.(spellId);
    if (!spell || !globalScope.AppDialog) return;
    const currentId = globalScope.TabletopMode?.getConcentrationSpellId?.() || "";
    const actions = [{ label: "關閉", value: "close" }];
    const recovery = freeUseRecovery(entry);
    if (recovery) actions.push({
      label: recovery.pool.remaining ? "恢復免費次數" : recovery.pool.label + "不足",
      value: "restore-free", disabled: !recovery.pool.remaining, intent: "secondary"
    });
    if (currentId === spellId && !resourceSpellGrant(entry)?.noConcentration
      && !(entry?.storedSpell && globalScope.SHARE_MODE === true)) actions.push({
      label: "停止專注",
      value: "stop-concentration",
      intent: "secondary"
    });
    const castable = entry?.itemSpell ? !getItemSpellState(entry).blocked : entry && canCastSpellFromTabletop(spellId, entry);
    if (castable && !(entry?.storedSpell && globalScope.SHARE_MODE === true) && !globalScope.TabletopMode?.getCastingBlocker?.(entry).blocked) actions.push({
      label: entry?.storedSpell ? "施放" : "施法",
      value: "cast",
      intent: "primary"
    });

    const result = await globalScope.AppDialog.showContent({
      title: spell.nameZh,
      content: createSpellDetailContent(spell, entry, { activeCast }),
      actions,
      trigger,
      allowNested: true
    });
    if (result === "restore-free") {
      await restoreFreeUse(entry, recovery, trigger);
      restoreStableFocus(spellId, trigger, entry.sourceKey);
      return;
    }
    if (result === "stop-concentration") {
      globalScope.TabletopMode?.stopConcentration(`已停止專注於${spell.nameZh}。`);
      globalScope.AppDialog.notify(`已停止專注：${spell.nameZh}。${globalScope.TabletopMode.getStopNote(spellId)}`, { tone: "info" });
      restoreStableFocus(spellId, trigger, entry?.sourceKey || "");
      return;
    }
    if (result === "cast") await castOnce(() => entry.itemSpell ? castItemSpell(entry, trigger) : castSpell(entry, trigger));
  }

  function getActiveConcentrationNote(spellId, spell) {
    if (!spell) {
      return `匯入的 spellId「${spellId}」不在目前法術目錄中；記錄未被清除，可手動停止專注。`;
    }
    if (spell.source === "user") return "";
    if (!globalScope.SpellCatalog.isConcentration(spell)) {
      return "這筆匯入記錄的來源法術不是專注法術；記錄未被清除，可手動停止專注。";
    }
    const cast = globalScope.TabletopMode.getConcentrationCast?.();
    if (cast?.spellId === spellId && cast.sourceKey === "builtin:cleric-divine-intervention") return "";
    if (!getSelectedSpellEntries({ includeSuppressed: true }).some(entry => entry.spellId === spellId)
      && !(globalScope.Inventory?.entries() || []).some(entry => entry.storedSpell?.spellId === spellId)) {
      return "來源法術已移除；專注記錄會保留，直到你手動停止。";
    }
    return "";
  }

  // 目標與回合次數留給玩家判定。轉移沿用同一次專注，不走重施的扣費或重設流程。
  function appendTargetMarkActions(copy, controls, spell, cast) {
    const mark = getTargetMark();
    if (!mark) return;
    const { transfer } = TARGET_MARKS[spell.spellId];
    const { formula } = mark.rule;
    const level = cast?.effectiveLevel;
    const duration = concentrationDuration(globalScope.SpellCatalog.getCastMetadata(spell.spellId), level);
    const labels = level ? [formatCastLevel(level), duration].filter(Boolean) : [];
    const byHand = !globalScope.DiceRoller?.isEnabled?.();
    const { criticalExpression } = globalScope.TabletopResolution;
    const amount = value => mark.maximize ? globalScope.SpellCatalog.getExpressionMaximum(value) : value;
    labels.push("命中 +" + amount(formula) + " " + mark.damageTypeLabel + (byHand ? `（重擊 ${amount(criticalExpression(formula))}）` : ""));
    const note = globalScope.TabletopWarlock?.patron?.markNote(cast);
    if (note) labels.push(note);
    copy.appendChild(createElement("p", "", labels.join("・")));
    const add = (label, run) => {
      const button = createElement("button", "tabletop-concentration__trigger", label);
      button.type = "button";
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", () => castOnce(() => mark.isCurrent() && run(button)));
      controls.appendChild(button);
    };
    const deal = (trigger, name, critical = false) => {
      globalScope.TabletopResolution.present([{
        label: name + "｜" + mark.damageTypeLabel, kind: "damage", target: "display", maximize: mark.maximize,
        expression: critical ? globalScope.TabletopResolution.criticalExpression(formula) : formula
      }], { title: name + "傷害", trigger });
    };
    // 手擲時這兩項只會列出骰式，直接寫在卡片上。
    if (byHand) {
      if (mark.superior) copy.appendChild(createElement("p", "", `卓越狩獵目標：每回合 1 次，標記目標 30 呎內的另一個生物受 ${amount(formula)} ${mark.damageTypeLabel}傷害，重擊不加倍。`));
      add(transfer, transferTargetMark);
      return;
    }
    add(mark.triggerLabel, async trigger => {
      const choice = await globalScope.AppDialog.showContent({
        title: mark.name + "・額外傷害", trigger, cancelLabel: "取消",
        message: "攻擊檢定" + TARGET_MARKS[spell.spellId].condition + "時，才追加" + mark.damageTypeLabel + "傷害。" + TARGET_MARKS[spell.spellId].usedNote,
        actions: [{ value: "critical", label: "重擊" }, { value: "hit", label: "命中", intent: "primary" }]
      });
      if (!choice || !mark.isCurrent()) return;
      const critical = choice === "critical";
      deal(trigger, critical ? mark.name + "・重擊" : mark.name, critical);
    });
    // 只要對標記目標造成傷害即可觸發，包含無須攻擊檢定的效果。另一生物的傷害不隨重擊加倍。
    if (mark.superior) add("卓越狩獵目標", async trigger => {
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: "卓越狩獵目標", trigger, cancelLabel: "取消", confirmLabel: "對另一生物造成傷害",
        message: [globalScope.ActionPanel.getClassOverviewDescription("ranger", "ranger-superior-hunters-prey", "weapons"),
          globalScope.TabletopRanger.USED_ON_HIT, globalScope.TabletopRanger.getUsedNote("卓越狩獵目標")].filter(Boolean).join("\n")
      });
      if (!confirmed || !mark.isCurrent() || !getTargetMark()?.superior) return;
      globalScope.TabletopRanger.recordStrike([{ name: "卓越狩獵目標", oncePerTurn: true }], true);
      deal(trigger, "卓越狩獵目標");
    });
    add(transfer, transferTargetMark);
  }

  async function transferTargetMark(trigger) {
    const mark = getTargetMark();
    if (!mark) return;
    const spellId = globalScope.TabletopMode.getConcentrationSpellId();
    const { range } = globalScope.SpellCatalog.getSpellHeader(globalScope.SpellCatalog.getSpell(spellId));
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: "轉移" + mark.name, trigger, cancelLabel: "取消", confirmLabel: "使用附贈動作",
      message: TARGET_MARKS[spellId].transferText(range)
    });
    if (confirmed && mark.isCurrent()) globalScope.AppDialog.notify("已轉移" + mark.name + "。請向 DM 指明新目標。", { tone: "success" });
  }

  // 只使用本次專注的環階與施法數值，觸發效果不重新施法或消耗資源。
  let turnTemporaryHpCast = null;
  function appendConcentrationActions(copy, controls, spell) {
    const cast = globalScope.TabletopMode.getConcentrationCast?.();
    if (hasTargetMark(spell?.spellId)) return appendTargetMarkActions(copy, controls, spell, cast);
    if (spell?.spellId === GLOWING_TARGET) copy.appendChild(createElement("p", "", GLOWING_TEXT + "按「攻擊結算」時會問你。"));
    if (!spell || !cast || cast.spellId !== spell.spellId || cast.effectiveLevel < spell.level) return;
    const rollEffect = getSelfRollEffect(cast);
    if (rollEffect) copy.appendChild(createElement("p", "", `你進行${rollEffect.targets.join("、")}時有${rollEffect.low ? "劣勢" : "優勢"}。`));
    const grant = cast.sourceKey && globalScope.getClassResourceSpellGrant?.(cast)?.resourceGrant;
    if (grant?.castNote) copy.appendChild(createElement("p", "", grant.castNote));
    const selfNote = cast.onSelf && globalScope.TabletopMode.getSelfSpellNote(cast.spellId);
    if (selfNote) {
      copy.appendChild(createElement("p", "", selfNote));
      const action = globalScope.TabletopMode.getTurnTemporaryHp(cast);
      if (action) {
        const button = createElement("button", "tabletop-concentration__trigger", `回合開始：獲得 ${action.amount} 點臨時 HP`);
        button.type = "button";
        button.addEventListener("click", () => castOnce(() => {
          const mode = globalScope.TabletopMode;
          if (mode.getConcentrationCast() !== cast) return false;
          // 上次給的還沒用掉，換新的也一樣，不必問要保留哪一份。
          if (turnTemporaryHpCast === cast && mode.getLifeStatus().temporaryHp === action.amount) {
            return globalScope.AppDialog.notify(`${spell.nameZh}：已有 ${action.amount} 點臨時 HP，維持不變。`);
          }
          turnTemporaryHpCast = cast;
          // 每回合都會按，沒有舊的臨時 HP 時直接套用。還有剩時由玩家選擇保留哪一份。
          if (!mode.getLifeStatus().temporaryHp) {
            if (mode.grantTemporaryHitPoints(action.amount, { sourceLabel: spell.nameZh }).ok) {
              globalScope.AppDialog.notify(`${spell.nameZh}：獲得 ${action.amount} 點臨時 HP。`, { tone: "success" });
            }
            return true;
          }
          return globalScope.TabletopResolution.run([{ label: spell.nameZh, effect: { kind: "temporary-hp", target: "self", fixed: action.amount } }],
            { title: spell.nameZh, sourceLabel: spell.nameZh, trigger: button, directEffect: true });
        }));
        controls.appendChild(button);
      }
      return;
    }
    const meta = globalScope.SpellCatalog.getCastMetadata(cast.spellId);
    if (!meta) return;
    const form = meta.summon?.forms.find(option => option.id === cast.summonForm);
    if (meta.summon && !form) return;
    if (meta.weaponBuff && !globalScope.SpellCatalog.getSelectableCastDamageTypes(cast.spellId).includes(cast.damageType)) return;
    if (meta.chooseUpcastDamage && cast.effectiveLevel > spell.level
      && !meta.outcomes.some(row => row.upcastDice && row.damageType === cast.damageType)) return;
    const damage = globalScope.SpellCatalog.damageTypeLabels[cast.damageType && cast.transmute?.from === cast.damageType ? cast.transmute.to : cast.damageType];
    const override = globalScope.TabletopWarlock?.patron?.damageOverride(cast);
    const labels = [formatCastLevel(cast.effectiveLevel), form?.name, cast.illusion && "幻術", cast.halfSummonHp && "HP 減半",
      override ? globalScope.getDamageTypeLabel(override) + "傷害" : damage && (meta.chooseUpcastDamage ? damage + "加骰" : damage)];
    const buff = globalScope.SpellCatalog.getWeaponBuff(cast.spellId, cast.effectiveLevel);
    let autoWeapon = false;
    if (buff) {
      const hand = cast.weaponHand && ["main", "off"].find(key => globalScope.matchesSpellWeapon(cast, key));
      autoWeapon = Boolean(hand && globalScope.isWeaponAttackAutomationEnabled?.());
      labels.push(cast.weaponName || "其他武器", "命中 +" + buff.bonus, "額外 " + buff.formula,
        autoWeapon ? (hand === "main" ? "已套用至主手" : "已套用至副手") : "手動結算");
    }
    copy.appendChild(createElement("p", "", labels.filter(Boolean).join("・")));
    if (meta.summon && form) {
      copy.append(...globalScope.createSpellSummonButtons(cast.spellId, cast.effectiveLevel, { ...cast, committed: true }),
        ...globalScope.TabletopWarlock?.patron?.summonActions(cast) || []);
    }
    meta.outcomes.forEach((row, triggerIndex) => {
      if (!row.triggerLabel || autoWeapon) return;
      const original = globalScope.SpellCatalog.damageTypeLabels[row.damageType];
      const triggerLabel = override && original ? row.triggerLabel.replace(original, globalScope.getDamageTypeLabel(override)) : row.triggerLabel;
      const button = createElement("button", "tabletop-concentration__trigger", triggerLabel);
      button.type = "button";
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", () => castOnce(async () => {
        if (globalScope.TabletopMode.getConcentrationCast() !== cast) return;
        const entry = { spell, spellId: cast.spellId, spellClass: cast.spellClass };
        await resolveSpellCast(entry, { ...cast, triggerIndex }, {
          title: spell.nameZh, sourceLabel: spell.nameZh, summary: triggerLabel + (cast.saveDisadvantage ? "（目標豁免有劣勢）" : ""), trigger: button
        }, cast);
      }));
      controls.appendChild(button);
    });
  }

  // 免專注的召喚物沒有專注卡，由狀態卡提供當次環階與傷害類型的資料卡。
  function createStateSummonButtons(definition) {
    const choices = globalScope.TabletopMode.getActiveStateRecord(definition.id)?.choices;
    const level = Number(choices?.["cast-level"]?.slice("level-".length));
    const spell = globalScope.SpellCatalog.getSpell(definition.grantedSpell);
    if (!spell || !Number.isInteger(level)) return [];
    const entry = { spellId: spell.spellId, spell, spellClass: definition.owner.classId, spellSource: definition.owner.kind };
    const numbers = getResolutionCastNumbers(entry);
    const cast = { spellId: spell.spellId, effectiveLevel: level, summonForm: choices["summon-form"],
      numbers: globalScope.TabletopWarlock?.patron?.summonNumbers(choices, numbers) || numbers,
      damageType: choices["damage-type"], committed: true };
    return [...globalScope.createSpellSummonButtons?.(spell.spellId, level, cast) || [],
      ...globalScope.TabletopWarlock?.patron?.summonActions(cast, definition.id, choices) || []];
  }

  function createConcentrationCard(record, viewName, index) {
    const ended = record.status === "ended";
    const spell = getConcentrationSpell(record.spellId);
    const state = globalScope.TabletopMode?.getConcentrationState?.(record.spellId);
    const name = state?.label || spell?.nameZh;
    const replacementName = ended && (globalScope.TabletopMode?.getConcentrationState?.(record.replacementSpellId)?.label
      || getConcentrationSpell(record.replacementSpellId)?.nameZh);
    const cast = !ended && globalScope.TabletopMode.getConcentrationCast?.();
    const card = createElement("section", "tabletop-concentration");
    const titleKey = String(record.noticeId || record.spellId || index)
      .replace(/[^A-Za-z0-9_-]/g, "-")
      .slice(0, 80);
    const titleId = `tabletop-concentration-${viewName}-${titleKey}-${index}`;
    card.setAttribute("aria-labelledby", titleId);

    const copy = createElement("div", "tabletop-concentration__copy");
    const saves = ended ? [] : globalScope.TabletopMode.getConcentrationSaves();
    if (saves.length) card.classList.add("tabletop-concentration--save-due");

    const detail = createElement("button", "tabletop-concentration__detail");
    detail.type = "button";
    detail.disabled = !name;
    detail.dataset.concentrationAction = ended ? "ended-detail" : "active-detail";
    detail.dataset.spellId = record.spellId;
    const title = createElement(
      "span",
      "",
      name
        ? `${ended ? "已結束" : "專注"}：${name}`
        : `${ended ? "已結束" : "專注"}：來源法術不存在`
    );
    title.id = titleId;
    detail.appendChild(title);

    detail.setAttribute("aria-haspopup", "dialog");
    detail.setAttribute("aria-label", `查看${name || "專注法術"}說明`);
    const controls = createElement("div", "tabletop-effect-card__actions");
    if (!ended) appendConcentrationActions(copy, controls, spell);
    if (cast?.extended && cast.spellId === record.spellId) copy.append(createElement("p", "tabletop-concentration__save-note", "延效法術：持續時間加倍，最長 24 小時。維持專注的豁免有優勢。"));
    if (cast?.spellId === record.spellId && (cast.saveDisadvantage || cast.maxDamage)) {
      copy.append(createElement("p", "tabletop-concentration__save-note",
        (cast.saveDisadvantage ? "目標對抗此法術的豁免有劣勢。" : "") + (cast.maxDamage ? "法術傷害骰取最大值。" : "")));
    }

    const note = ended
      ? replacementName
        ? `因開始專注於「${replacementName}」而結束。`
        : "因開始另一個專注法術而結束。"
      : state ? state.duration : getActiveConcentrationNote(record.spellId, spell);
    if (note) copy.appendChild(createElement("p", "", note));

    if (saves.length) {
      copy.append(
        createElement("p", "tabletop-concentration__save-due", saves.length === 1 ? `擲體質豁免，${saves[0]} 以上才能維持專注。`
          : `還要擲 ${saves.length} 次體質豁免，依序要 ${saves.join("、")} 以上。`),
        createElement("p", "tabletop-concentration__save-note", saves.length === 1 ? `低於 ${saves[0]} 請按「停止專注」。` : "有 1 次沒過，就按「停止專注」。")
      );
    }
    const saveActions = createElement("div", "tabletop-effect-card__actions");
    const addSaveAction = (label, action, className) => {
      const button = createElement("button", `tabletop-compact-button ${className}`, label);
      button.type = "button";
      button.dataset.concentrationAction = action;
      button.dataset.spellId = record.spellId;
      saveActions.append(button);
      return button;
    };
    const focusNote = !ended && globalScope.TabletopRanger?.getFocusNote();
    if (focusNote) copy.append(createElement("p", "tabletop-concentration__save-note", focusNote));
    if (!ended && name && !focusNote && globalScope.DiceRoller?.isEnabled?.()) {
      addSaveAction("擲體質豁免", "save", "tabletop-concentration__save").setAttribute("aria-label", `擲${name}專注體質豁免`);
    }
    if (saves.length) addSaveAction("已擲過", "save-done", "tabletop-concentration__save-done");

    const action = createElement("button", "", ended ? "關閉" : "停止專注");
    action.type = "button";
    action.dataset.concentrationAction = ended ? "dismiss" : "stop";
    if (record.noticeId) action.dataset.noticeId = record.noticeId;
    action.setAttribute(
      "aria-label",
      ended
        ? `關閉${name || "這筆"}專注結束提醒`
        : `停止專注於${name || "目前法術"}`
    );

    globalScope.createTabletopEffectCard(card, { tone: ended ? "warning" : "focus", heading: [detail], end: action });
    card.append(...[copy, controls, saveActions].filter(part => part.childElementCount));
    return card;
  }

  function renderConcentrationSummaries() {
    const views = [elements.concentrationOverview, elements.concentrationSpells].filter(Boolean);
    if (!views.length) return;

    const spellId = globalScope.TabletopMode?.getConcentrationSpellId?.() || "";
    const ended = globalScope.TabletopMode?.getEndedConcentrations?.() || [];
    const records = [
      ...(spellId ? [{ status: "active", spellId }] : []),
      ...ended.slice().reverse().map(entry => ({
        status: "ended",
        noticeId: entry.id,
        spellId: entry.spellId,
        replacementSpellId: entry.replacementSpellId
      }))
    ];

    views.forEach(view => {
      const mode = globalScope.TabletopMode;
      const effects = [...mode?.getSelfSpellEffects?.() || [], ...mode?.getPersistentSpellEffects?.() || []].filter(effect => effect.active);
      view.hidden = records.length === 0 && effects.length === 0;
      view.replaceChildren(...records.map((record, index) => (
        createConcentrationCard(record, view.dataset.concentrationView || "view", index)
      )));
      view.append(...effects.map(effect => createPersistentEffectCard(effect, view === elements.concentrationSpells)));
    });
  }

  // 法術頁的增益只列一行，點開才看說明。重畫時保留展開的項目。
  const openEffects = new Set();

  function createPersistentEffectCard(effect, compact) {
    const card = createElement(compact ? "details" : "section", "tabletop-concentration");
    card.setAttribute("aria-label", `${effect.name}持續效果`);
    const copy = createElement("div", "tabletop-concentration__copy");
    copy.append(createElement("p", "", effect.summary));
    const detail = createElement("button", "tabletop-concentration__detail");
    detail.type = "button";
    detail.setAttribute("aria-haspopup", "dialog");
    detail.setAttribute("aria-label", `查看${effect.name}說明`);
    detail.appendChild(createElement("span", "", compact ? "看法術說明" : effect.name));
    detail.addEventListener("click", () => showSpellDetail(effect.spellId, detail));
    // 橡棍術的傷害類型下拉與角色卡的選擇是同一個欄位。
    if (effect.weaponDamageTypeChoice && globalScope.createWeaponDamageTypePicker) {
      copy.appendChild(globalScope.createWeaponDamageTypePicker(effect.weaponDamageTypeChoice, "weapon-damage-type-picker tabletop-weapon-damage-type"));
    }
    const stop = createElement("button", "", "解除");
    stop.type = "button";
    stop.setAttribute("aria-label", `解除${effect.name}`);
    stop.addEventListener("click", () => {
      openEffects.delete(effect.spellId);
      const message = effect.end?.();
      if (!effect.end) globalScope.TabletopMode?.setPersistentSpellEffect(effect.spellId, false);
      globalScope.AppDialog?.notify(message || `已解除${effect.name}。`, { tone: "info" });
      restoreStableFocus(effect.spellId);
    });
    const face = { tone: "benefit", heading: [detail], end: stop };
    if (!compact) {
      globalScope.createTabletopEffectCard(card, face).append(copy);
      return card;
    }
    const summary = createElement("summary");
    summary.append(createElement("span", "", effect.name), createElement("span", "tabletop-concentration__brief", effect.brief));
    card.open = openEffects.has(effect.spellId);
    // toggle 事件較晚才觸發，點擊當下先記住，緊接著的重畫才不會收合。
    summary.addEventListener("click", () => openEffects[card.open ? "delete" : "add"](effect.spellId));
    card.append(summary, copy);
    globalScope.createTabletopEffectCard(card, { ...face, tag: "" });
    return card;
  }

  function renderEmptyState(message) {
    const empty = createElement("div");
    empty.appendChild(createElement("strong", "", message.title));
    empty.appendChild(createElement("p", "", message.body));
    elements.empty.replaceChildren(empty);
  }

  function getEmptyMessage(entries) {
    if (entries.some(entry => entry.customSpell || entry.itemSpell)) return null;
    const hasClass = Boolean(document.getElementById("class")?.value);
    const hasLevel = Boolean(document.getElementById("level")?.value);
    if (!hasClass || !hasLevel) return {
      title: "尚未完成角色基礎選擇",
      body: "請先在角色卡的數值頁選擇職業與等級，再到法術頁完成法術選擇。"
    };
    const canCast = typeof globalScope.hasSpellcastingCapability === "function"
      ? globalScope.hasSpellcastingCapability()
      : true;
    if (!canCast) return {
      title: "目前角色沒有施法來源",
      body: "可在角色卡調整職業、種族、背景或專長；跑團模式不會自行建立法術能力。"
    };
    if (!entries.length) return {
      title: "尚未選擇法術",
      body: "請到角色卡的法術頁新增或完成法術選擇；只有實際選取與能力衍生的法術會顯示在這裡。"
    };
    return null;
  }

  function render() {
    if (!initialized) return;
    if (globalScope.TabletopMode.getMode() !== "tabletop") return;
    const panel = globalScope.TabletopMode.getPanel();
    if (panel !== "spells") {
      renderConcentrationSummaries();
      return;
    }
    const entries = getSelectedSpellEntries();
    const itemEntries = getItemSpellEntries();
    const emptyMessage = getEmptyMessage(entries.concat(itemEntries));
    elements.empty.hidden = !emptyMessage;
    elements.content.hidden = false;
    if (emptyMessage) renderEmptyState(emptyMessage);
    renderCastingSummary();
    renderSpellSlots();
    renderSelectedSpells(entries, itemEntries);
    renderConcentrationSummaries();
  }

  function scheduleRender(event) {
    if ((event?.type === "input" || event?.type === "change")
      && !globalScope.TabletopMode.isCharacterFieldEvent(event)) return;
    if (globalScope.TabletopMode?.getMode?.() !== "tabletop"
      || (!["overview", "spells"].includes(globalScope.TabletopMode.getPanel())
        && !elements.concentrationOverview?.closest(".tabletop-quick"))
      || scheduledRender) return;
    scheduledRender = requestAnimationFrame(() => {
      scheduledRender = 0;
      render();
    });
  }

  function handleConcentrationAction(event) {
    const button = event.target.closest("button[data-concentration-action]");
    if (!button || !event.currentTarget.contains(button)) return;
    const action = button.dataset.concentrationAction;
    const spellId = button.dataset.spellId || "";

    if (action === "save") {
      if (spellId && spellId === globalScope.TabletopMode?.getConcentrationSpellId?.()
        && globalScope.DiceRoller?.isEnabled?.()) {
        void rollConcentrationSave(getConcentrationName(spellId), button);
      }
      return;
    }

    if (action === "save-done") {
      globalScope.TabletopMode.settleConcentrationSave();
      restoreStableFocus();
      return;
    }

    if (action === "active-detail" || action === "ended-detail") {
      const state = globalScope.TabletopMode?.getConcentrationState?.(spellId);
      if (state) {
        globalScope.AppDialog.showContent({ title: state.label, message: [state.duration, state.summary].filter(Boolean).join("\n"),
          actions: [{ label: "關閉", value: "close" }], trigger: button });
        return;
      }
      const cast = action === "active-detail" && globalScope.TabletopMode?.getConcentrationCast?.();
      if (spellId) showSpellDetail(spellId, button, cast?.spellId === spellId ? cast : null);
      return;
    }

    if (action === "stop") {
      const currentId = globalScope.TabletopMode?.getConcentrationSpellId?.() || "";
      if (!currentId) return;
      const name = getConcentrationName(currentId);
      globalScope.TabletopMode.stopConcentration(`已停止專注於${name}。`);
      globalScope.AppDialog?.notify(`已停止專注：${name}。${globalScope.TabletopMode.getStopNote(currentId)}`, { tone: "info" });
      restoreStableFocus();
      return;
    }

    if (action !== "dismiss") return;
    const noticeId = button.dataset.noticeId || "";
    const notice = globalScope.TabletopMode?.getEndedConcentrations?.()
      .find(entry => entry.id === noticeId);
    if (!notice) return;
    const name = getConcentrationName(notice.spellId);
    if (!globalScope.TabletopMode.dismissEndedConcentration(
      noticeId,
      `已關閉${name}的專注結束提醒。`
    )) return;
    globalScope.AppDialog?.notify(`已關閉專注提醒：${name}。`, { tone: "info" });
    restoreStableFocus();
  }

  function init() {
    Object.assign(elements, {
      empty: document.getElementById("tabletop-spells-empty"),
      content: document.getElementById("tabletop-spells-content"),
      castingSummary: document.getElementById("tabletop-casting-summary"),
      spellSlotsSection: document.getElementById("tabletop-spell-slots-section"),
      spellSlots: document.getElementById("tabletop-spell-slots"),
      selectedSpells: document.getElementById("tabletop-selected-spells"),
      selectedSpellsSection: document.getElementById("tabletop-selected-spells-section"),
      spellSearch: document.getElementById("tabletop-spell-search"),
      spellTiming: document.getElementById("tabletop-spell-timing"),
      spellFilterStatus: document.getElementById("tabletop-spell-filter-status"),
      spellFilterClear: document.getElementById("tabletop-spell-filter-clear"),
      concentrationOverview: document.getElementById("tabletop-concentration-overview"),
      concentrationSpells: document.getElementById("tabletop-concentration-spells")
    });
    if (
      !elements.empty
      || (!elements.concentrationOverview && !elements.concentrationSpells)
      || !globalScope.TabletopMode
      || !globalScope.SpellCatalog
    ) return;
    initialized = true;

    elements.spellSearch.addEventListener("input", updateSpellFilters);
    elements.spellTiming.addEventListener("change", updateSpellFilters);
    elements.spellFilterClear.addEventListener("click", () => {
      clearSpellFilters();
      elements.spellSearch.focus({ preventScroll: true });
    });
    globalScope.addEventListener("workspace:character-scope", clearSpellFilters);

    [
      [elements.concentrationOverview, "overview"],
      [elements.concentrationSpells, "spells"]
    ].forEach(([view, name]) => {
      if (!view) return;
      view.dataset.concentrationView = name;
      view.addEventListener("click", handleConcentrationAction);
    });
    document.addEventListener("input", scheduleRender);
    document.addEventListener("change", scheduleRender);
    globalScope.addEventListener("tabletopstatechange", scheduleRender);
    // 物品法術：同調、穿戴、手持與剩餘次數。
    document.addEventListener("inventory:change", scheduleRender);
    globalScope.addEventListener("spellmanagementchange", scheduleRender);
    globalScope.addEventListener("tabletopactionpreferenceschange", scheduleRender);
    globalScope.addEventListener("dicerollmodechange", scheduleRender);
    globalScope.addEventListener("modechange", scheduleRender);
    globalScope.addEventListener("tabletop-panelchange", scheduleRender);

    if (globalScope.MutationObserver) {
      const observer = new MutationObserver(scheduleRender);
      ["spell-slot-management-wrap"]
        .map(id => document.getElementById(id)).filter(Boolean).forEach(root => observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true
      }));
    }
    render();
  }

  async function startFreePolymorph(form, trigger, current) {
    const mode = globalScope.TabletopMode;
    const id = "spell-polymorph";
    const options = { form, by: "self", concentrationFree: true, silent: true };
    const details = mode.getStateStartDetails(id, options);
    if (!details.ok) return "豁免失敗。" + details.message;
    const name = globalScope.BestiaryCatalog.getRow(form).name;
    const { temporaryHp, hpChoice } = details;
    if (hpChoice) {
      const take = await globalScope.AppDialog.requestDecision({
        title: "變為" + name, trigger, message: "豁免失敗。臨時 HP 只能保留一份。",
        cancelLabel: `保留原有 ${hpChoice.current} 點`, confirmLabel: `改用 ${temporaryHp} 點`, dismissOnBackdrop: false
      });
      if (!current()) return "";
      options.keepTemporaryHp = !take;
    }
    const started = mode.startState(id, { ...options, token: details.token });
    if (!started.ok) return "豁免失敗。" + started.message;
    return `豁免失敗，變為${name}。${options.keepTemporaryHp ? "保留原有 " + hpChoice.current : "獲得 " + temporaryHp} 點臨時 HP。`;
  }

  async function resolveRandomSelfSave(ability, cast, options, onFailure) {
    const mode = globalScope.TabletopMode;
    const current = mode.captureCombatCheck();
    const testTarget = "save:" + ability;
    const mark = globalScope.getTabletopRollModes?.(mode.getMagicEffects(), {
      wildShape: Boolean(mode.getShapeForm()), sources: mode.getEffectSources(), testTarget
    })?.[testTarget]?.mode;
    const saveRoll = !cast.saveDisadvantage ? mark
      : mark === "advantage" || mark === "canceled" ? "canceled" : "disadvantage";
    let resolved = false;
    const result = await globalScope.TabletopResolution.run([{
      label: options.sourceLabel, check: { kind: "self-save", ability, dc: { source: "spell" } }
    }], {
      ...options, builtInSpell: true, saveRoll, canApply: current,
      onSelfSave(outcome) {
        resolved = true;
        return outcome === "failure" ? onFailure(current) : "";
      }
    });
    if (!resolved && current()) globalScope.AppDialog.notify(`豁免尚未結算，請自行判定${options.sourceLabel}效果。`, { tone: "warning" });
    return result;
  }

  function spellSaveText(spellId, dc, disadvantage) {
    const saves = globalScope.SpellCatalog.getSaveAbilities(spellId);
    if (!saves.length) return "";
    const label = saves.map(key => globalScope.CharacterAbilityLabels[key] || key).join("／");
    return label + "豁免"
      + (dc != null ? " DC " + dc : "，請確認 DC") + (disadvantage ? "，有劣勢" : "");
  }

  function showRandomSpell(spell, title, message, trigger) {
    const content = createElement("div", "tabletop-spell-detail");
    content.append(createSpellDescriptionView(spell));
    return globalScope.AppDialog.showContent({ title, trigger, message, content, confirmLabel: "完成", allowNested: true });
  }

  function startRandomSpellState(state, spellId, cast, saveDc) {
    if (!state) return "";
    const surge = globalScope.TabletopSurge;
    const replaced = surge?.effect(state);
    const active = surge?.activate(state) && surge.effect(state);
    if (!active) return "請自行記錄持續時間。";
    // 後續回合用施放當時的 DC，即使施法者的加值已經改變。
    const choices = { spell: spellId };
    if (Number.isInteger(saveDc)) choices.dc = "dc-" + saveDc;
    if (cast.saveDisadvantage) choices.save = "disadvantage";
    globalScope.TabletopMode.updateActiveStateRecord(active.id, { choices });
    return [active.duration, replaced && "狀態卡已改記這次施法，原效果請自行計時。"].filter(Boolean).join("。");
  }

  // 擲表只傳法術、環階與指定的效果。施法數值、升環和傷害沿用普通施法，不再扣費或觸發耗位流程。
  async function castRandomSpell({ spellId, level, note, trigger, label, form, state, self, classId = "sorcerer" }) {
    const spell = globalScope.SpellCatalog.getSpell(spellId);
    if (!spell) {
      await globalScope.AppDialog.showContent({ title: label, message: [note, "找不到法術資料，請手動結算。"].filter(Boolean).join("\n"), trigger });
      return;
    }
    const title = [label, spell.nameZh].filter(Boolean).join("・");
    const save = globalScope.SpellCatalog.getSaveAbilities(spellId)[0];
    const optionalSave = self && spellId === "levitate" && save;
    const current = globalScope.TabletopMode.captureCombatCheck();
    const skipSave = optionalSave && await globalScope.AppDialog.requestDecision({
      title, trigger, message: [note, "你可以接受浮空，或嘗試抵抗。"].filter(Boolean).join("\n"),
      cancelLabel: "擲體質豁免", confirmLabel: "接受浮空", dismissOnBackdrop: false
    });
    if (!current()) return;
    const entry = getFeatureCastEntry({ spellId, spell }, { classId, label });
    const cast = applyCastEffects(entry, { method: "random", effectiveLevel: level || spell.level, skipSave });
    const numbers = getResolutionCastNumbers(entry, cast);
    const summary = [note, "這次不耗法術位，無須專注。", onSpellCast(entry, cast)].filter(Boolean).join("\n");
    let closed;
    const options = { title, summary, trigger, numbers, sourceLabel: spell.nameZh, onFinish(promise) { closed = promise; } };
    const fixedForm = form && save && spellId === "polymorph";
    if (fixedForm || (optionalSave && !skipSave)) {
      await resolveRandomSelfSave(save, cast, options, check => fixedForm
        ? startFreePolymorph(form, trigger, check)
        : "豁免失敗，開始浮空。" + startRandomSpellState(state, spellId, cast));
      await closed;
      return;
    }
    if (globalScope.SpellCatalog.hasDamageOutcome(spellId)) {
      const result = await resolveSpellCast(entry, cast, options);
      if (result?.ok) {
        // 可能還要查下一次表或結算原本的法術。先等手擲摘要或擲骰視窗關閉。
        if (closed) await closed;
        else if (document.getElementById("dice-roller-modal")?.getAttribute("aria-hidden") === "false") {
          await new Promise(resolve => globalScope.addEventListener("dicerollermodalchange", function onChange({ detail }) {
            if (detail.open) return;
            globalScope.removeEventListener("dicerollermodalchange", onChange);
            resolve();
          }));
        }
        return;
      }
    }
    const duration = startRandomSpellState(state, spellId, cast, save && !skipSave ? numbers.saveDc : null);
    const message = [summary, !skipSave && spellSaveText(spellId, numbers.saveDc), duration].filter(Boolean).join("\n");
    await showRandomSpell(spell, title, message, trigger);
  }

  async function rollConfusion(definition, save, trigger) {
    const current = globalScope.TabletopMode.captureStateCheck(definition.id);
    const roll = globalScope.TabletopSurge.roll;
    const value = await roll("1d10", definition.label + "行為", trigger);
    if (!value || !current()) return;
    let action;
    if (value === 1) {
      const heading = "擲出 1，不執行動作，用盡移動力。";
      const direction = await roll("1d4", heading + "擲移動方向", trigger);
      if (!current()) return;
      action = direction ? `不執行動作，往${["北", "東", "南", "西"][direction - 1]}移動，耗盡移動力（1d4 擲出 ${direction}）。`
        : "不執行動作，用盡移動力。請擲 1d4 決定方向（1 北、2 東、3 南、4 西）。";
    } else if (value <= 6) action = "不移動，也不執行動作。";
    else if (value <= 8) action = "不移動，對觸及內隨機一個生物近戰攻擊一次。沒有目標就不執行動作。";
    else action = "目標自行決定行為。";
    await globalScope.AppDialog.showContent({
      title: definition.label + "・擲出 " + value, trigger, confirmLabel: "完成",
      message: `${action}\n無法執行附贈動作或反應。回合結束時重擲${save}，成功就解除該目標的效果。`
    });
  }

  function mirrorImageAction({ id, label }, record) {
    const mode = globalScope.TabletopMode;
    const spent = record.used?.images || 0;
    const count = 3 - spent;
    if (count < 1) return null;
    const status = `剩 ${count} 個分身，失明、有盲視或真實視覺的攻擊者不受影響`;
    async function checkHit(trigger, fromDamage = false) {
      const current = mode.captureStateCheck(id);
      if (!current() || (mode.getActiveStateRecord(id)?.used?.images || 0) !== spent) return null;
      const dialog = globalScope.AppDialog;
      if (fromDamage) {
        const choice = await dialog.showContent({
          title: label, trigger, cancelLabel: "取消受傷", message: status + "。",
          actions: [
            { label: "不適用或已判定", value: "skip" },
            { label: `攻擊命中，擲 ${count}d6`, value: "roll", intent: "primary" }
          ]
        });
        if (!choice || !current()) return null;
        if (choice === "skip") return "hit";
      }
      const result = globalScope.DiceRoller.roll({ count, sides: 6, modifier: 0, label, notify: false });
      const highest = result ? Math.max(...result.values) : await dialog.requestNumber({
        title: label, trigger, inputLabel: `${count}d6 的最高點數`, min: 1, max: 6,
        message: "任一顆擲出 3 以上，這次改為命中分身。", cancelLabel: "取消", confirmLabel: "確認"
      });
      if (!Number.isInteger(highest) || !current()) return null;
      const note = label + "擲出 " + (result ? result.values.join("、") : highest) + "。";
      if (highest < 3) {
        dialog.notify(note + "命中本體，照常結算傷害。");
        return "hit";
      }
      if (count === 1) mode.endState(id, "", { silent: true });
      else mode.updateActiveStateRecord(id, { used: { ...record.used, images: spent + 1 } });
      dialog.notify(note + "分身代替你被命中。" + (count === 1 ? label + "結束。" : `剩 ${count - 1} 個分身。`));
      return "redirected";
    }
    return { label: "命中時擲分身", status, run: trigger => checkHit(trigger), onDamage: trigger => checkHit(trigger, true) };
  }

  function getRandomSpellAction(definition) {
    const { id, tableKey: spellId } = definition;
    const record = globalScope.TabletopMode.getActiveStateRecord(id);
    if (!record) return null;
    if (spellId === "mirror-image") return mirrorImageAction(definition, record);
    const { choices = {} } = record;
    if (choices.spell !== spellId) return null;
    const spell = globalScope.SpellCatalog.getSpell(spellId);
    if (!spell) return null;
    const status = spellId === "levitate" ? "" : spellSaveText(spellId, choices.dc?.slice(3), choices.save === "disadvantage");
    if (spellId === "confusion") return {
      label: "回合開始時擲行為", status, run: trigger => rollConfusion(definition, status, trigger)
    };
    return { label: "查看法術", status, run: trigger => showRandomSpell(spell, definition.label,
      [definition.summary, status, definition.duration].filter(Boolean).join("\n"), trigger) };
  }

  globalScope.TabletopSpells = Object.freeze({
    castRandomSpell, getRandomSpellAction,
    getSelectedSpellEntries,
    getStateChoiceAction,
    hasSupremeHealing,
    createCastSummary, concentrationText, readConcentration, endedConcentrationNote, describeCast,
    slotCostText,
    NO_CAST_METHOD,
    getSpellStorageChoices,
    // 法術用的施法數字和角色卡第一列不同時（給予法術的來源、兼職職業的法術）：{ ability, label, modifier, saveDc, attackBonus, text }；相同時 null。
    getEntryCastNumbers,
    getFeatureCastEntry, beginConcentration, concentrationCast, getConcentrationName, getCastEffectRows, applyCastEffects, afterClassCast,
    getResolutionCastNumbers,
    getCustomCastAmmoBlocker,
    resolveCustomCast, describeEvokerCast,
    isSpellCurrentlySelected,
    showSpellDetail, getMetamagicContext, getGrantPointCost, onSpellCast, isSorcererSpell, patronControl, hasInnateAdvantage,
    createSelectField, createInnateAttackField, createStateSummonButtons,
    chooseFeatureSpell: (featureId, trigger) => castOnce(() => chooseFeatureSpell(featureId, trigger)),
    castStateSpell: (definition, trigger) => castOnce(() => castSpell(globalScope.TabletopMode.getStateSpellEntry(definition), trigger)),
    castSpellScroll: (...args) => castOnce(() => castSpellScroll(...args)),
    castItemSpell: (...args) => castOnce(() => castItemSpell(...args)),
    getItemSpellEntries,
    getStoredSpellEntry,
    getItemSpellSummary,
    getHitSpells, getHitOutcomes, castHitSpell, getClassSpellNotes, createConcentrationWarning,
    getPreparedSpellEntry, transferTargetMark: trigger => castOnce(() => transferTargetMark(trigger)),
    castPreparedSpell: (spellId, trigger, preferredClass) => castOnce(() => castSpell(getPreparedSpellEntry(spellId, preferredClass), trigger)),
    getRollMaps, getRollSources, getTargetMark, getMarkBenefits, getMarkAdvantage, getGlowAdvantage, getAttackAdvantage, chooseAdvantage, ROLL_COUNT_HINT, QUESTION_HINT,
    createSpellDescriptionView,
    refresh: scheduleRender,
    logic: Object.freeze({
      isClassSpell,
      getOnceDamageModifiers,
      buildRollEntries,
      buildResolutionSteps,
      getItemSpellState,
      buildLifeDiscipleModifier,
      buildBlessedHealerRecovery
    })
  });

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", init);
  }
})(typeof window !== "undefined" ? window : globalThis);
