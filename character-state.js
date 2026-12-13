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
  const includeMoneyLogs = options.includeMoneyLogs !== false;
  const data = {};
  captureBardMagicalDiscoverySelectionFromControls();
  const skippedShareFields = new Set(["money-log-data", "money-history-data"]);
  document.querySelectorAll("input, select, textarea").forEach(el => {
    if (!el.id) return;
    if (el.type === "file") return;
    if (el.dataset.stateTransient === "true") return;
    if (!includeMoneyLogs && skippedShareFields.has(el.id)) return;
    if (isSpellRowStateKey(el.id)) return;
    if (isUsedCountCheckbox(el)) return;
    data[el.id] = el.type === "checkbox" ? el.checked : el.value;
  });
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
  return data;
}
