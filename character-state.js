// 按次數、法術來源保存的選擇由各模組序列化。舊資料還原時仍接受既有的單格欄位。
const CharacterFields = createCharacterFields({
  isStructured: el => isSpellRowStateKey(el.id) || isUsedCountCheckbox(el),
  restoreSelect(el, value) {
    if (el.closest("#feats-area")) restoreFeatSelectValue(el, value);
    else if (!keepMissingCustomSpellOption(el, value) && !keepMissingUserRaceOption(el, value) && !keepMissingUserBackgroundOption(el, value)) {
      el.value = value;
    }
  }
});

function getSpellAreaConfigs() {
  return SPELL_AREA_CONFIGS.map(({ areaId, level }) => ({ id: areaId, level }));
}

function isSpellAreaId(areaId) {
  return areaId === "cantrips-area" || /^level\d+spells-area$/.test(areaId);
}

function isSpellRowStateKey(key) {
  return /^(cantrips-area|level\d+spells-area)-(?:class|spell|count)(?:-\d+)?$/.test(key);
}

function parseLegacySpellEntries(data) {
  const entries = [];
  getSpellAreaConfigs().forEach(({ id, level }) => {
    const indices = new Set(Object.keys(data).flatMap(key => key.startsWith(`${id}-spell-`) ? [Number(key.slice(`${id}-spell-`.length))] : []));
    indices.forEach(index => {
      const value = data[`${id}-spell-${index}`];
      if (value === undefined || value === null || value === "") return;
      const spellId = String(value);
      const retained = data.__retainedSpells?.find(item => item?.areaId === id && item.index === index);
      entries.push({ spellId, spellClass: String(data[`${id}-class-${index}`] || ""),
        level: level === "cantrips" ? 0 : Number(level),
        ...(retained ? { sourceKey: retained.key, sourceLabel: retained.label || "原取得來源", spellSource: retained.source || "legacy-source" } : {}) });
    });
  });
  return entries;
}

function setFeatRowCount(requestedCount) {
  assertCharacterDataCount(requestedCount, CHARACTER_DATA_LIMITS.rows);
  const area = document.getElementById("feats-area");
  const parsedCount = Number.parseInt(requestedCount, 10);
  const count = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : 1;
  // 「專長N」列只屬於自行管理那套。
  if (!area || !isManualFeatManagementEnabled()) return;

  let rows = getManualFeatRows();
  while (rows.length < count) {
    createSingleFeatRow();
    rows = getManualFeatRows();
  }
  while (rows.length > count) {
    rows[rows.length - 1]?.remove();
    rows = getManualFeatRows();
  }
  refreshFeatRows();
}

function getDynamicAreaConfigs() {
  return [
    {
      key: "feats-area",
      // 自行管理那套的列數（不論目前模式）；載入時改由 __managedFeatRows 或舊欄位還原。
      getCount: () => collectManagedFeatRows().length,
      ensureCount: setFeatRowCount
    },
    {
      key: "tool-proficiency-list",
      getCount: () => getManualToolProficiencyRows().length,
      ensureCount: setToolProficiencyRowCount
    }
  ];
}

function collectStateObject(options = {}) {
  flushCharacterUpdates();
  captureBardMagicalDiscoverySelectionFromControls();
  // 自動計算開關決定其他數字能不能手填，一律寫在最前面。舊版網站照欄位順序還原，排在後面時手填的數字會先被計算結果蓋掉。
  const data = { "auto-calculate-key-stats-toggle": isAutomaticKeyStatsEnabled(), ...CharacterFields.collect(options) };
  const bankedSlots = window.getCharacterCustomClassStatus?.().hasCustom ? collectSpellSlotBanks() : null;
  if (bankedSlots) {
    data[SPELL_SLOT_BANKS_STATE_KEY] = true;
    if (Object.keys(bankedSlots.unavailableRegular).length) data[UNAVAILABLE_REGULAR_SLOTS_STATE_KEY] = bankedSlots.unavailableRegular;
  }
  data[SPELL_SLOTS_USED_STATE_KEY] = bankedSlots?.regular || collectUsedCounts(getSpellSlotBoxGroups());
  data[RACE_RESOURCES_USED_STATE_KEY] = collectUsedCounts(getRaceResourceBoxGroups());
  const pactSlotsUsed = bankedSlots ? bankedSlots.pact : getPactSlotBoxes().filter(box => box.checked).length;
  if (pactSlotsUsed) data[PACT_SLOTS_USED_STATE_KEY] = pactSlotsUsed;
  data[CHARACTER_STATE_VERSION_KEY] = CHARACTER_STATE_VERSION;
  data[CHARACTER_SIZE_STATE_KEY] = characterSize;
  // 兼職（C1）：開了兼職才寫 __multiclass（其他職業）與 __hitDiceUsed（各職業用掉的生命骰）；沒開時存檔和以前一樣。
  Object.assign(data, window.collectCharacterMulticlassState?.() || {});
  collectExtraLanguageChoices(data);
  // 標記存在代表這份資料已經過自動計算判斷；判斷前（例如匯入途中先存檔）不寫，留給下次載入判斷。
  if (derivedChecksStateKnown) data[DERIVED_CHECKS_STATE_KEY] = true;
  // 自訂內容的作品存在裝置上的內容庫（user-content.js），角色只記選了哪個：autosave 不寫 __userContent，
  // JSON 匯出（collectJsonExportText）帶整個內容庫、分享（collectShareState）只帶用到的。
  // 自訂內容自動勾上的豁免（syncUserGrantedSaves）；沒有時不寫。
  if (userTickedSaves.size) data[USER_TICKED_SAVES_STATE_KEY] = SAVE_ABILITY_IDS.filter(ability => userTickedSaves.has(ability));
  // 自訂子職能力（之後種族特質）玩家選的值：結構化欄位，不靠畫面上的下拉（等級調低時下拉不在畫面上）；沒有時不寫。
  const contentPicks = window.UserContent?.getContentPicksState?.() || {};
  if (Object.keys(contentPicks).length) data[USER_CONTENT_PICKS_STATE_KEY] = contentPicks;
  // 自訂魔能祈喚、超魔法勾的作品（找不到的也照存）；沒有時不寫。
  const classOptionPicks = window.UserContent?.getClassOptionPicksState?.() || {};
  if (Object.keys(classOptionPicks).length) data[USER_CLASS_OPTIONS_STATE_KEY] = classOptionPicks;
  // 自動與自行管理兩套專長都存：自行管理那套不論模式都寫入；自行管理時另存自動那套來源列的魔法學徒子選項。
  data.__managedFeatRows = collectManagedFeatRows();
  Object.assign(data, getStoredAutomaticFeatMagicValues());
  const backgroundOption = document.getElementById("background")?.selectedOptions[0];
  if (backgroundOption?.dataset.missingBackground) Object.assign(data, backgroundOption.savedChoices);
  data.__spellManagement = window.SpellManagement?.getState() || { version: 2, manual: false, entries: [] };
  // 手動管理勾選框改在準備法術視窗內；舊欄位仍隨 JSON／分享輸出，維持既有格式。
  data["manual-spell-management"] = data.__spellManagement.manual === true;
  getDynamicAreaConfigs().forEach(area => {
    if (isSpellAreaId(area.key)) return;
    data[`${area.key}-count`] = area.getCount();
  });
  data.__pactTomeSpellSelection = getPactTomeSpellSelection();
  data.__pactTomeInvocationSelected = pactTomeInvocationRemembered || hasWarlockInvocation("warlock-pact-of-the-tome");
  data.__wizardSpellbook = window.Spellbook?.getState() || { version: 1, spellIds: [] };
  const userClassSpellbooks = window.Spellbook?.getClassBookState();
  if (userClassSpellbooks && Object.keys(userClassSpellbooks).length) data.__userClassSpellbooks = userClassSpellbooks;
  data.__bardMagicalDiscoverySelection = getBardMagicalDiscoverySelection();
  data.__classFeatureCantrips = window.SpellManagement?.collectClassFeatureCantrips() || {};
  if (window.Inventory) data.__inventory = window.Inventory.getState();

  Object.assign(data, window.TabletopMode?.collectState?.() || {});
  window.collectSubclassSources?.(data);
  return data;
}

function isUsedCountCheckbox(el) {
  return el.type === "checkbox" && (/^(?:spellslot\d+-\d+|pactslot-\d+|free-spell-use-.+)$/.test(el.id) || Boolean(getRaceResourceOfCheckboxId(el.id)));
}
function getPactSlotBoxes() {
  return Array.from(document.querySelectorAll('#pactslot-row input[type="checkbox"][id^="pactslot-"]'));
}
function getSpellSlotBoxGroups() {
  return Array.from(document.querySelectorAll('[id^="spellslot"][id$="-row"]')).flatMap(row => {
    const ring = /^spellslot(\d+)-row$/.exec(row.id)?.[1];
    return ring ? [[ring, Array.from(row.querySelectorAll(`input[type="checkbox"][id^="spellslot${ring}-"]`))]] : [];
  });
}
function getRaceResourceBoxGroups() {
  const number = (resource, box) => Number(box.id.slice(resource.checkbox.length));
  return getRaceCheckboxResources().map(resource => [resource.key, Array.from(document.querySelectorAll(`input[type="checkbox"][id^="${resource.checkbox}"]`))
    .filter(box => getRaceResourceOfCheckboxId(box.id) === resource).sort((a, b) => number(resource, a) - number(resource, b))]);
}
function collectUsedCounts(groups) {
  return Object.fromEntries(groups.map(([key, boxes]) => [key, boxes.filter(box => box.checked).length]).filter(([, used]) => used > 0));
}
// 區塊存在才還原（沒列到的組是 0）；區塊不存在時不動畫面，和以前「沒有那個欄位就不動」相同。
function restoreUsedCounts(groups, counts) {
  if (!isUsedCountMap(counts)) return;
  groups.forEach(([key, boxes]) => boxes.forEach((box, index) => { box.checked = index < (counts[key] || 0); }));
}
function restoreCharacterSpellSlotUses(data) {
  const ordinary = data[SPELL_SLOTS_USED_STATE_KEY];
  const pact = isValidPactSlotsUsed(data[PACT_SLOTS_USED_STATE_KEY]) ? data[PACT_SLOTS_USED_STATE_KEY] : 0;
  if (data[SPELL_SLOT_BANKS_STATE_KEY] !== true && !window.getCharacterCustomClassStatus?.().hasCustom) {
    restoreUsedCounts(getSpellSlotBoxGroups(), ordinary);
    getPactSlotBoxes().forEach((box, index) => { box.checked = !box.disabled && index < pact; });
    return;
  }
  const counts = isUsedCountMap(ordinary) ? Object.fromEntries(SPELL_RING_CONFIGS
    .map(({ ring, maxSlots }) => [ring, Math.min(ordinary[ring] || 0, maxSlots)]).filter(([, count]) => count > 0)) : {};
  const layout = getCharacterSpellSlotState();
  const pactRing = getFoldedPactSlotRing(layout);
  const unavailableRegular = data[SPELL_SLOT_BANKS_STATE_KEY] === true ? data[UNAVAILABLE_REGULAR_SLOTS_STATE_KEY] : null;
  // 舊檔有分開的契約用量，或環階或格數超過契約卡，便能確定環階用量屬於普通法術位。其他舊檔照當前版面還原。
  const legacyFolded = data[SPELL_SLOT_BANKS_STATE_KEY] !== true && !pact && pactRing
    && Object.entries(counts).every(([ring, count]) => Number(ring) === pactRing && count <= layout.slots[pactRing - 1]);
  restoreSpellSlotBanks(legacyFolded ? { regular: {}, pact: counts[pactRing] || 0 } : { regular: counts, pact, unavailableRegular }, layout);
}
