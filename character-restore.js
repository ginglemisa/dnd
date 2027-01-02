function applyClassFeatureCantrips(choices) {
  Object.entries(choices || {}).forEach(([key, value]) => {
    const control = window.SpellManagement?.getClassFeatureCantripControl(key);
    if (control) control.value = value;
  });
}

// 物品欄先於裝備欄位還原，裝備下拉才有對應選項。已裝備的武器、護甲與盾牌不在物品欄時補進物品欄（舊資料沒有 __inventory 時從空的開始）；
// 仍對不上的選擇（例如不在目錄的名稱）在下拉保留並標示「不在物品欄」，不替玩家清掉。
// 契術師勾選「契約」的那一手是召喚的契約武器，不補進物品欄（祈喚此時還沒還原，只看職業與勾選；兼職的契術師也算，C7）。
function restoreInventoryState(data) {
  if (!window.Inventory) return;
  pendingEquipmentValues = { mainHand: String(data.mainHand || ""), offHand: String(data.offHand || ""), armor: String(data.armor || "") };
  const pactHand = !stateHasClass(data, "warlock") ? "" : (data.mainHandPactWeapon === true ? "main" : (data.offHandPactWeapon === true ? "off" : ""));
  const hasInventory = Object.hasOwn(data, "__inventory");
  if (hasInventory) window.Inventory.restore(data.__inventory);
  const equipment = {
    mainHand: pactHand === "main" ? "" : pendingEquipmentValues.mainHand,
    offHand: pactHand === "off" ? "" : pendingEquipmentValues.offHand,
    armor: pendingEquipmentValues.armor,
    shield: data.offHandAsMain === true && data.main2Shield === true && (String(data.main2ShieldItem || "") || true)
  };
  if (data.__inventory?.equipped) {
    const exact = data.__inventory.equipped;
    const keepMissingArmor = Boolean(exact.armor && Object.values(data.__userContentPicks || {}).some(picks => picks.armorMode?.uid === exact.armor));
    window.Inventory.syncEquipped(equipment, { exact, keepMissingArmor });
  }
  else window.Inventory.ensureEquipped(equipment, { reset: !hasInventory });
}

function applyStateObject(data) {
  if (!data || typeof data !== "object") return;
  validateCharacterState(data);
  data = migrateCharacterState(data);
  let result;
  characterStateLoadDepth += 1;
  try {
    result = withCharacterUpdateBatch(() => applyStateObjectNow(data));
  } finally {
    characterStateLoadDepth -= 1;
  }
  if (derivedChecksReady) finishDerivedChecksLoad(data);
  else {
    pendingDerivedChecksLoad = data;
    if (data[DERIVED_CHECKS_STATE_KEY] === true) derivedChecksStateKnown = true;
  }
  // 兼職（C2）：數值頁的兼職區塊與特性視窗的開關照讀進來的資料重畫（沒有 __multiclass 時回到單職的樣子）。
  window.MulticlassUI?.render?.();
  return result;
}

function applyStateObjectNow(data) {
  const legacyFeatManagement = !Object.hasOwn(data, "manual-feat-management") && Number(data["feats-area-count"]) >= 1;
  data = normalizeLegacyFeatState(data);
  data = normalizeLegacyPactWeaponDamage(data);
  // 舊資料與分享省略的關閉狀態維持關閉。
  if (!Object.hasOwn(data, "magic-item-acquire")) data = { ...data, "magic-item-acquire": false };
  // 舊資料沒有角色卡的橡棍術開關：維持舊版自動套用（auto）。
  if (!Object.hasOwn(data, "shillelaghWeaponHand")) data = { ...data, shillelaghWeaponHand: "auto" };
  // 異獸之友的夥伴（5b）：舊資料、分享省略時沒有這個欄位，補成空的，不留著上一個角色的值。
  if (!Object.hasOwn(data, "beastCompanion")) data = { ...data, beastCompanion: "" };
  // 舊角色或分享連結未附介紹時，不沿用前一張角色的私人文字。
  for (const id of ["character-story", "character-appearance"]) {
    if (!Object.hasOwn(data, id)) data = { ...data, [id]: "" };
  }
  // 舊檔沒有格數時是 2 格，沒有背景第 2 項工具時是還沒選。明確補上，不留上一張角色的值。
  data = { ...data, "base-language-count": String(normalizeBaseLanguageCount(data["base-language-count"])), "background-tool-2": data["background-tool-2"] || "" };
  // 徒手與武藝一一對應：讀檔時照職業對換（非武僧的「武藝」變「徒手」、武僧的「徒手」變「武藝」），是裝備欄位讀檔不轉換的唯一例外。
  // 兼職（C7）：兼職的武僧也是「武藝」（同角色卡的 isMonkClassSelected()）。
  const unarmedChoice = stateHasClass(data, "monk") ? MONK_UNARMED_NAME : UNARMED_STRIKE_NAME;
  ["mainHand", "offHand"].forEach(id => {
    if (isUnarmedHandChoice(data[id]) && data[id] !== unarmedChoice) data = { ...data, [id]: unarmedChoice };
  });
  // 臨時武器的「投擲」勾選：沒有這個欄位（舊資料、分享省略的 false）等於沒勾，不留上一張角色的勾選。
  Object.values(IMPROVISED_THROWN_TOGGLES).forEach(id => { if (!Object.hasOwn(data, id)) data = { ...data, [id]: false }; });
  const prevAutosaveSuspended = autosaveSuspended;
  autosaveSuspended = true;
  clearSpellSlotBankMemory();
  const resumeHpTracking = window.twAnalytics?.suspendHpTracking?.();
  let subclassReplaced = false;
  window.ClassOptionMemory?.clearExpertise?.();
  window.ClassOptionMemory?.clearBackgroundChoices?.();

  try {
    window.resetUserClassFeatSubchoices?.();
    // 自訂內容依裝置上的內容庫掛上（頁面啟動時、JSON 匯入與分享頁寫好內容庫之後），套用角色資料、快速創角都不動它；
    // 角色資料裡的 __userContent 由匯入與分享的流程先處理，這裡不讀。給予的快取跟著角色重算。
    window.UserContent?.invalidateGrants();
    window.syncStartingClassOptions?.(data.class);
    // 舊檔或分享省略的種族施法選擇回到預設，不沿用上一張角色卡。
    document.querySelectorAll("#race-casting-choices select").forEach(select => { select.value = ""; });
    userTickedSaves = new Set(window.UserContent?.normalizeTickedSaves?.(data[USER_TICKED_SAVES_STATE_KEY]) || []);
    // 沒有這個欄位（舊資料、沒選過）時清空，不留上一張角色選的值。
    window.UserContent?.setContentPicksState?.(data[USER_CONTENT_PICKS_STATE_KEY]);
    window.UserContent?.setClassOptionPicksState?.(data[USER_CLASS_OPTIONS_STATE_KEY]);
    // 兼職（C1）：先換上其他職業，後面依職業重算的都看得到；沒有這兩個欄位時是沒開兼職（不留上一張角色的）。
    window.restoreCharacterMulticlassState?.(data);
    // 兼職職業的「特性」容器（C3-a）照新的兼職重畫：上一張角色的容器先拿掉，下面逐欄套用時才不會撞到同 ID 的控制項。
    window.renderMulticlassFeatureContainers?.();
    window.SpellManagement?.beforeApplyState(data);
    if (data.__shareStateVersion === SHARE_STATE_VERSION) {
      resetOmittedShareCheckboxes(data);
    }
    const hasManagementState = Object.hasOwn(data, "manual-feat-management");
    const restoringManagement = hasManagementState || legacyFeatManagement;
    const requestedManualMode = hasManagementState ? data["manual-feat-management"] === true : legacyFeatManagement;
    // 完整的專長狀態先以自動那套還原，最後由 restoreFeatManagementState 決定模式與自行管理那套。
    if (restoringManagement) resetFeatManagementState();
    removeMagicInitiateDerivedSpellRows();
    setPactTomeSpellSelection(data.__pactTomeSpellSelection, { sync: false });
    restorePactTomeInvocationSelection(data);
    setBardMagicalDiscoverySelection(data.__bardMagicalDiscoverySelection, { sync: false });
    restoreInventoryState(data);
    const offHandAsMain = document.getElementById("offHandAsMain");
    if (offHandAsMain) offHandAsMain.checked = data.offHandAsMain === true;
    const main2Shield = document.getElementById("main2Shield");
    if (main2Shield) main2Shield.checked = false;
    restoreMain2ShieldChoice(String(data.main2ShieldItem || ""));

    getDynamicAreaConfigs().forEach(area => {
      if (area.key === "feats-area") return;
      const n = parseInt(data[`${area.key}-count`] || "0", 10);
      area.ensureCount(n);
    });
    prepareBaseLanguageSlots(data);
    clearSavedToolRows();

    // syncStartingClassOptions 已選定起始職業。先依它建立等級選項，再套等級，
    // 讓兩次 change 都看到完整職等，避免兼職驗證拿上一張卡的等級計算而退回舊職業。
    const hasClass = Object.hasOwn(data, "class");
    const hasLevel = Object.hasOwn(data, "level");
    if (hasClass && hasLevel) syncLevelOptions();
    if (hasLevel) CharacterFields.restore("level", data.level);
    if (hasClass) CharacterFields.restore("class", data.class);
    if (hasClass || hasLevel) refreshClassAndLevel(hasClass);

    // 自動計算開關要比手填的數字先套用，數字才不會被計算結果蓋掉。存檔把開關寫在最前面，排在後面的資料遇到第一個數字時就先套用。
    // 沒有存數字的舊檔照原本的位置套用，關閉前算好的結果留著當起點。
    const automaticToggle = "auto-calculate-key-stats-toggle";
    const handTyped = new Set([...AUTOMATIC_KEY_STAT_IDS, ...AUTOMATIC_SPELL_STAT_IDS]);
    let automaticPending = Object.hasOwn(data, automaticToggle);

    const fieldIds = Object.keys(data);
    for (const [index, id] of fieldIds.entries()) {
      if (automaticPending && (id === automaticToggle || handTyped.has(id))) {
        automaticPending = false;
        CharacterFields.restore(automaticToggle, data[automaticToggle]);
      }
      if (id === automaticToggle || id === "class" || id === "level" || id === "spellcasting-ability") continue;
      // 職業詳情已用相同子職建立，略過無變化的重畫。下方仍核對缺失與無效子職。
      if (id === "subclass" && (hasClass || hasLevel) && data.subclass === document.getElementById(id)?.value) continue;
      if (id === "manual-feat-management" || id === "manual-spell-management") continue;
      if (restoringManagement && /^(?:feat-\d+|derived-feat-).*$/u.test(id)) continue;
      if (/^feat-\d+-magic-initiate-/u.test(id)) continue;
      if (id === "__deletedSpellRowCache" || id === "__pactTomeSpellSelection" || id === "__bardMagicalDiscoverySelection" || id === "__classFeatureCantrips") continue;
      if (isSpellRowStateKey(id)) continue;
      if (isInvocationCantripSelectId(id) || isEldritchInvocationCheckboxId(id)) continue;
      CharacterFields.restore(id, data[id]);
      // 六項屬性通常相鄰，只需重算一次專長先決條件與效果。舊檔可能把自動計算
      // 開關或手填數值放在屬性之間，遇到其他欄位前就要照當時的模式算完。
      if (SAVE_ABILITY_IDS.includes(id) && !SAVE_ABILITY_IDS.includes(fieldIds[index + 1])) syncDerivedFeatRows();
    }
    // 同頁匯入另一張術士時，前一張的勾選會先占住名額。整組依這張角色重設，再套用等級上限。
    restoreMetamagicSelection(data);
    subclassReplaced = restoreSubclassSelection(data);
    // 子職控制項可能在讀完該欄位後才出現。只按這張角色的選擇還原，省略的選項不沿用上一張角色。
    for (const feature of window.getSelectedSubclass?.(data.class)?.features || []) {
      if (feature.select?.castManifestation || feature.select?.rollTable || feature.select?.fallbackSave) {
        const { id, choices } = feature.select;
        const select = document.getElementById(id);
        if (select && !select.dataset.multiclassOption) select.value = choices.find(choice => choice.value === data[id])?.value || "";
      }
      if (feature.choose === 1) continue;
      for (const { id } of feature.options || []) {
        const box = document.getElementById(id);
        if (box?.type === "checkbox" && !box.dataset.multiclassOption) box.checked = data[id] === true;
      }
    }
    // 由實際提供施法的職業或子職決定選單，存檔欄位順序不影響力敏體的還原。
    if (Object.hasOwn(data, "spellcasting-ability")) {
      syncCastingAbilityOptions(document.getElementById("spellcasting-ability"), getSpellCastingClassEntry(), data["spellcasting-ability"]);
      CharacterFields.restore("spellcasting-ability", data["spellcasting-ability"]);
    }
    // 武器精通選單依職業、等級重建；兩者還原後再補回選擇，不受 JSON 欄位順序影響。
    renderClassPickChoices();
    getWeaponMasteryPickControls().forEach(select => {
      if (Object.hasOwn(data, select.id) && Array.from(select.options).some(option => option.value === data[select.id])) select.value = data[select.id];
    });
    syncClassPickChoices();
    updateWeaponMasteryBadges();
    syncCharacterSizeFromRace(data[CHARACTER_SIZE_STATE_KEY]);
    // Class/level can rebuild these controls before all saved fields have been
    // applied (especially on a fresh share page). Restore their choices once
    // the final class and level are in place.
    setBardMagicalDiscoverySelection(data.__bardMagicalDiscoverySelection, { sync: false });
    renderBardMagicalDiscoveryControls();
    getMissionCantripChoices().forEach(({ checkboxId }) => {
      const checkbox = document.getElementById(checkboxId);
      const select = document.getElementById(`${checkboxId}-cantrip`);
      if (checkbox && Object.hasOwn(data, checkboxId)) checkbox.checked = data[checkboxId] === true;
      if (select && Object.hasOwn(data, select.id)) select.value = data[select.id];
    });
    syncMissionCantripChoices();
    syncDerivedFeatRows();
    syncClassToolRows({ restored: true });
    // 職業來源列建立後再補還原，避免 JSON／分享欄位順序遺失選擇。
    getToolProficiencyRows().filter(row => isDerivedToolProficiencyRow(row) && !isBackgroundToolRow(row)).forEach(row => {
      const select = row.querySelector("select");
      if (!row.dataset.fixedClassTool && Object.hasOwn(data, select.id)) select.value = data[select.id];
    });
    removeDuplicateToolProficiencies();
    syncToolProficiencyOptions();
    // 能力自選法術（法師爐火純青、成名法術）只能選法術書裡的法術：第 2 版以上的法術書先還原，
    // 來源同步與免費次數還原才看得到書（舊版法術書仍由下方 Spellbook.restoreState 依準備法術補上）。
    if (data.__wizardSpellbook?.version >= 2) window.Spellbook?.setState(data.__wizardSpellbook, { sync: false });
    window.Spellbook?.setClassBookState(data.__userClassSpellbooks);
    // Both legacy source helpers reconcile the complete source list.
    syncMagicInitiateDerivedSpellRows();
    applyClassFeatureCantrips(data.__classFeatureCantrips);
    syncOriginAndSubclassDerivedSpellRows();
    renderEldritchInvocations({ state: data });
    // 契術師（含兼職）照常在限制數量後重建。其他職業只在有舊勾選產生的額外格時，
    // 需要再依清空後的畫面重畫一次，移除額外格。
    if (window.hasCharacterClass?.("warlock") || document.querySelector('#eldritch-invocations-output [data-invocation-slot="2"]')) {
      syncWarlockInvocationSelectionLimit();
      renderEldritchInvocations();
    }
    applyInvocationCantripState(data);
    // 來源控制項必須先建立再還原，避免 JSON 欄位順序或重繪遺失選擇。
    const restoringFullFeatState = Object.hasOwn(data, "feats-area-count") || data.__shareStateVersion === SHARE_STATE_VERSION;
    getFeatChoiceSpecs().forEach(spec => {
      const select = document.getElementById(getFeatChoiceId(spec.key));
      // 兼職職業的專長選單：值在 __multiclass 那一筆的 options（下面重畫兼職容器時套回）。
      if (!select || select.dataset.multiclassOption || spec.userClassFeat) return;
      const value = data[select.id] ?? data[`derived-feat-${spec.key}`] ?? (restoringFullFeatState ? "" : select.value);
      // 未達等級而沒列出的傳奇恩惠（等級調降前選的）先補回選項再還原。
      if (typeof value === "string") syncFeatChoiceSelectOptions(select, value, spec);
      select.value = value;
    });
    // 兼職職業的職業選項（C3-a）：上面的祈喚、苦痛魔爆照頂層資料重畫過，最後再照各職業的 options 套一次。
    window.renderMulticlassFeatureContainers?.();
    syncDerivedFeatRows();
    restoreDerivedFeatMagicValues(data);
    updateClassFeatureOptionVisibility();
    updateHighElfCantripVisibility();
    updateBaseLanguageOptions();
    updateExtraLanguageFields(hasClass ? data : undefined);
    updateBackgroundToolRow(data["tool-proficiency-0"] || "", data["background-tool-2"]);
    // 找不到背景（本機內容包或自創作品）時，保留原本的工具與專長選項供存檔，不讓這些值啟用規則。
    keepMissingBackgroundChoices(Object.fromEntries(Object.entries(data).filter(([key, value]) =>
      (Object.hasOwn(BACKGROUND_TOOL_FIELDS, key) || /^derived-feat-background(?:-|$)/u.test(key)) && value && typeof value === "string")));
    updateSpellCastingStatsVisibility();
    updateSpellsByClassLevel();
    updatePickedSpellBoxes();
    syncHitDiceCountToLevel({ preserveCurrent: true });
    syncAdvancedClassFeatureControls();
    // 「專長N」列與其魔法學徒子選項一起從 __managedFeatRows（或舊的 feat-N 欄位）還原，不受 JSON 欄位順序影響。
    // restoreFeatManagementState 切換模式後已經同步專長列及效果。
    if (restoringManagement) restoreFeatManagementState(data, requestedManualMode);
    else refreshFeatDerivedEffects();
    syncAutomaticKeyStatsMode();
    updateOffHandRolePresentation();
    syncMain2ShieldControl();
    // Free-use checkboxes are canonical saved controls created by the summary.
    // Finish the source/selection sync before restoring their consumed uses.
    flushCharacterUpdates();
    Object.entries(data).forEach(([id, value]) => {
      if (!id.startsWith("free-spell-use-")) return;
      const control = document.getElementById(id);
      if (control?.type === "checkbox") control.checked = !!value;
    });
    restoreCharacterSpellSlotUses(data);
    restoreUsedCounts(getRaceResourceBoxGroups(), data[RACE_RESOURCES_USED_STATE_KEY]);
    window.SpellManagement?.restoreState(data);
    updatePickedSpellBoxes();
    flushCharacterUpdates();
    window.TabletopMode?.applyState?.(data);
    window.Spellbook?.restoreState(data);
    window.SpellManagement?.refreshVisibility();
  } finally {
    resumeHpTracking?.();
    autosaveSuspended = prevAutosaveSuspended;
    pendingEquipmentValues = null;
    window.SpellManagement?.finishRestore();
  }
  syncDerivedFeatRows();
  window.syncBeastCompanionBlocks?.();
  syncMain2ShieldControl({ legalize: true });
  // 物品的裝備位置不進存檔：裝備欄位都還原後才重新對應（舊資料也從這裡把已裝備的物品拿出來）。
  window.InventoryUI?.syncEquippedSlots({ restoring: true });
  window.refreshAbilityScoreDisplays?.();
  refreshMagicSpellCastingStats();
  // 有魔法物品的生命值上限加值（狂戰斧）才重算；沒有的角色維持存檔裡的數字。
  const magicHp = getActiveMagicEffects();
  if (magicHp.hitPointsPerLevel || magicHp.hitPointsFixed) updateHPDisplay();
  // 有所有檢定加值（幸運石）時先攻也重算；沒有的角色維持存檔裡的數字。
  if (getActiveMagicEffects().checks) updateAutomaticInitiative();
  updateACDisplay();
  updateSpeedDisplay();
  syncProficiencyUseChecks();
  updateClassFeatureChoiceReminder();
  if (userRaceMissingOnRestore) {
    userRaceMissingOnRestore = false;
    window.AppDialog?.notify(window.UserContent?.MISSING_RACE_TEXT || "這台裝置的資料庫裡找不到這個角色選的自創種族。", { tone: "warning" });
  }
  if (userBackgroundMissingOnRestore) {
    userBackgroundMissingOnRestore = false;
    window.AppDialog?.notify(window.UserContent?.MISSING_BACKGROUND_TEXT || "這台裝置的資料庫裡找不到這個角色選的自創背景。", { tone: "warning" });
  }
  if (subclassReplaced === "missingSource" || window.getMissingSubclassSources?.().length) {
    window.AppDialog?.notify("這台裝置缺少角色選用的子職內容包。已保留選擇，補回內容包後即可恢復。", { tone: "warning" });
  } else if (subclassReplaced === "missing") {
    window.AppDialog?.notify(window.UserContent?.MISSING_SUBCLASS_TEXT || "這台裝置的資料庫裡找不到這個角色選的自創子職。", { tone: "warning" });
  } else if (subclassReplaced) {
    window.AppDialog?.notify(`無法辨識存檔中的子職，已改為「${window.getSelectedSubclass?.(data.class)?.name || ""}」。`, { tone: "warning" });
  }
  // 載入資料優先：不從職業選項記憶套用，只搬走舊存檔裡其他職業的殘留值。
  syncClassOptionOwner();
  syncBackgroundChoiceOwner();
  if (migrateLegacyClassOptionResidue()) {
    syncOriginAndSubclassDerivedSpellRows();
    updateSpellsByClassLevel();
    scheduleStructuralSaveAllFields();
  }
}
