// ====== 頁面載入時全自動初始化 ======
window.addEventListener("DOMContentLoaded", async function() {
  // 選角頁仍走完整工作區啟動、房規匯入與舊資料復原流程，省下隱藏角色卡的建置。
  if (!window.isWorkspaceHomeRequest) withCharacterUpdateBatch(() => {
  updateBaseLanguageOptions();
  updateExtraLanguageFields();
  setupWeaponAttackAutomation();
  // 1. 初始化裝備下拉
  const mainHandSelect = document.getElementById("mainHand");
  const offHandSelect = document.getElementById("offHand");
  const offHandAsMainToggle = document.getElementById("offHandAsMain");
  const main2ShieldToggle = document.getElementById("main2Shield");
  const armorSelect = document.getElementById("armor");
  refreshWeaponSelections();
  refreshArmorSelection();
  let previousMainHand = mainHandSelect.value;
  let previousOffHand = offHandSelect.value;
  const readMagicEffects = () => {
    const effects = getActiveMagicEffects();
    return { key: JSON.stringify(effects), proficiencyBonus: effects.proficiencyBonus };
  };
  let activeMagicEffects = readMagicEffects();
  let activeArmorModesKey = JSON.stringify(window.UserContent?.getActiveArmorModeEffectSources?.() || []);
  const readEffectiveAbilityScores = () => Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(id => [id, getEffectiveAbilityValue(id)]));
  let activeAbilityScores = readEffectiveAbilityScores();
  // 手動調整屬性後再切換同調時，應從剛輸入的有效值比較。
  for (const id of Object.keys(activeAbilityScores)) {
    document.getElementById(id)?.addEventListener("change", () => { activeAbilityScores[id] = getEffectiveAbilityValue(id); });
  }
  // 物品欄變動時重建裝備下拉（保留目前選取），並排入自動儲存。
  document.addEventListener("inventory:change", (event) => {
    const removedEquipment = event.detail?.removed && clearInventoryEquipmentByUid(event.detail.removed);
    refreshWeaponSelections();
    refreshArmorSelection();
    previousMainHand = mainHandSelect.value;
    previousOffHand = offHandSelect.value;
    syncMain2ShieldControl({ legalize: false });
    if (removedEquipment) updateEquipmentLoadoutSummary();
    scheduleSaveAllFields();
    // 物品欄變動、同調切換、裝備變更只要改到魔法加值就重算；加值沒變時不動既有流程。切換形態時武器資料也會變。
    const magic = readMagicEffects();
    const armorModesKey = JSON.stringify(window.UserContent?.getActiveArmorModeEffectSources?.() || []);
    const armorModeChanged = armorModesKey !== activeArmorModesKey;
    activeArmorModesKey = armorModesKey;
    if (armorModeChanged && !characterStateLoadDepth) refreshFeatDerivedEffects();
    // 穿上或脫下精靈之靴等不影響數字的物品也要更新技能頁的 ✦。
    updateSkillEffectTips();
    // 魔法物品改變屬性有效值時，比照玩家改屬性欄重算一次（調整值、技能、豁免、生命值、AC、攻擊、法術數值、跑團畫面等）。
    // 屬性欄的原值不變，只派送 input 事件；載入存檔途中只重畫屬性格，其餘由載入流程最後統一計算。
    const abilityScores = readEffectiveAbilityScores();
    const changedAbilities = Object.keys(abilityScores).filter(id => abilityScores[id] !== activeAbilityScores[id]);
    activeAbilityScores = abilityScores;
    if (changedAbilities.length && characterStateLoadDepth) window.refreshAbilityScoreDisplays?.();
    else if (changedAbilities.length) {
      changedAbilities.forEach(id => document.getElementById(id)?.dispatchEvent(new Event("input", { bubbles: true })));
      // 職業法術的免費次數可能依有效屬性而變。還原時仍由完整載入流程重建。
      if (window.SpellManagement?.getEntries().some(entry => entry.freeUses &&
        (entry.spellSource === SUBCLASS_SPELL_SOURCE || entry.spellSource === CLASS_SPELL_SOURCE))) syncCurrentSpellSources();
    }
    if (!removedEquipment && magic.key === activeMagicEffects.key && event.detail?.reason !== "form") return;
    const proficiencyChanged = magic.proficiencyBonus !== activeMagicEffects.proficiencyBonus;
    activeMagicEffects = magic;
    updateACDisplay();
    // 生命值上限（狂戰斧）、速度（跑跳之靴、祕銀護甲）與熟練加值的次數（艾恩石精進）也跟著魔法物品變。
    if (!characterStateLoadDepth) {
      updateHPDisplay();
      updateSpeedDisplay();
      updateAutomaticInitiative();
    }
    syncProficiencyUseChecks();
    // 免費施法格數也可能取決於熟練加值。讀檔時由還原流程在法術來源就緒後重建。
    if (proficiencyChanged && !characterStateLoadDepth) updatePickedSpellBoxes();
    // 載入存檔時由 applyStateObjectNow 最後算一次；這裡算會用到還沒還原完的欄位。
    if (isAutomaticKeyStatsEnabled() && !characterStateLoadDepth) updateSpellCastingStats();
    else populateHandAttacks();
    refreshDerivedChecks();
  });
  // 裝備選擇改變時，物品跟著從物品欄拿出或放回；還原存檔時由 applyStateObjectNow 最後核對一次。
  const syncInventorySlots = (options) => {
    if (!autosaveSuspended) window.InventoryUI?.syncEquippedSlots(options);
  };
  const refreshEquipmentEffects = (options) => {
    syncMain2ShieldControl();
    updateEquipmentLoadoutSummary();
    if (typeof updateACDisplay === "function") updateACDisplay();
    if (typeof updateSpeedDisplay === "function") updateSpeedDisplay();
    if (typeof populateHandAttacks === "function") populateHandAttacks();
    syncInventorySlots(options);
  };
  const equipmentPreference = (event, slot) => ({ prefer: event?.inventoryEquipmentUid || "", slot });
  const confirmTwoHandedSelection = (select, previousValue, preference, accept) => {
    const requestedValue = select.value;
    const selectInstance = () => {
      if (preference.prefer && !window.Inventory?.canEquipUid(preference.prefer, requestedValue, preference.slot)) return false;
      const from = preference.prefer && window.Inventory.getEntry(preference.prefer)?.slot;
      if (from && from !== preference.slot) {
        clearInventoryEquipmentByUid([{ uid: preference.prefer, slot: from }]);
        if (from === "mainHand") previousMainHand = "";
        if (from === "offHand") previousOffHand = "";
      }
      return true;
    };
    const needsConfirmation = isOffHandAlternateMain()
      && main2ShieldToggle?.checked
      && hasTwoHandedProperty(getWeaponByName(requestedValue));
    if (!needsConfirmation) {
      if (selectInstance()) accept(preference);
      else {
        select.value = previousValue;
        refreshEquipmentEffects();
      }
      return;
    }
    select.value = previousValue;
    refreshEquipmentEffects();
    window.AppDialog.requestDecision({
      title: "卸下盾牌？",
      message: "雙手武器無法同時使用盾牌。繼續將卸下盾牌。",
      cancelLabel: "取消",
      confirmLabel: "繼續"
    }).then(confirmed => {
      if (confirmed && select.value === previousValue && selectInstance()) {
        select.value = requestedValue;
        main2ShieldToggle.checked = false;
        accept(preference);
      } else {
        refreshEquipmentEffects();
      }
    });
  };
  mainHandSelect.addEventListener("change", event => {
    confirmTwoHandedSelection(mainHandSelect, previousMainHand, equipmentPreference(event, "mainHand"), options => {
      previousMainHand = mainHandSelect.value;
      const previousOff = offHandSelect.value;
      updateOffHandOptions(mainHandSelect.value);
      if (!offHandSelect.disabled) {
        offHandSelect.value = previousOff;
        if (offHandSelect.value !== previousOff) offHandSelect.value = "";
      }
      previousOffHand = offHandSelect.value;
      refreshEquipmentEffects(options);
    });
  });
  offHandSelect.addEventListener("change", event => {
    confirmTwoHandedSelection(offHandSelect, previousOffHand, equipmentPreference(event, "offHand"), options => {
      previousOffHand = offHandSelect.value;
      refreshEquipmentEffects(options);
    });
  });
  offHandAsMainToggle?.addEventListener("change", () => {
    if (!autosaveSuspended && main2ShieldToggle) main2ShieldToggle.checked = false;
    const previousOff = offHandSelect.value;
    updateOffHandOptions(mainHandSelect.value);
    offHandSelect.value = previousOff;
    if (offHandSelect.value !== previousOff) offHandSelect.value = "";
    updateOffHandRolePresentation();
    previousOffHand = offHandSelect.value;
    refreshEquipmentEffects();
  });
  main2ShieldToggle?.addEventListener("change", event => refreshEquipmentEffects(equipmentPreference(event, "shield")));
  document.getElementById("main2ShieldItem")?.addEventListener("change", (event) => {
    event.target.dataset.choice = event.target.value;
    refreshEquipmentEffects();
  });
  armorSelect?.addEventListener("change", event => syncInventorySlots(equipmentPreference(event, "armor")));
  // 契約武器同時只有一把：勾選一手時取消另一手。
  Object.values(PACT_WEAPON_HANDS).forEach(config => {
    document.getElementById(config.checkboxId)?.addEventListener("change", event => {
      if (event.target.checked) {
        Object.values(PACT_WEAPON_HANDS).filter(other => other !== config).forEach(other => {
          const input = document.getElementById(other.checkboxId);
          if (input) input.checked = false;
        });
      }
      refreshEquipmentEffects();
    });
  });
  Object.values(IMPROVISED_THROWN_TOGGLES).forEach(id => document.getElementById(id)?.addEventListener("change", refreshEquipmentEffects));
  // 角色卡的橡棍術同樣只有一把：勾選寫回 shillelaghWeaponHand，另一手的勾選由 syncWeaponDamageTypeControls 取消。
  Object.entries(SHILLELAGH_HAND_TOGGLES).forEach(([hand, id]) => {
    document.getElementById(id)?.addEventListener("change", event => {
      setSheetShillelaghHand(event.target.checked ? hand : "none");
      refreshEquipmentEffects();
    });
  });
  updateOffHandRolePresentation();
  updateEquipmentLoadoutSummary();
  // Structured spell lists are initialized without building spell forms.
  // 3. 還原所有欄位狀態
  });
  const { data: sharedData, attachments: sharedAttachments, error: sharedError } = await decodeStateFromHash();
  if (sharedData) {
  SHARE_MODE = true;
  window.SHARE_MODE = true;
  document.documentElement.classList.add("is-share-mode");
  const exitShareLink = document.getElementById("exit-share-mode");
  const exitShareUrl = new URL(location.href);
  exitShareUrl.hash = "";
  exitShareLink.href = exitShareUrl.href;
  exitShareLink.hidden = false;
  exitShareLink.addEventListener("click", exitShareMode);
  document.querySelectorAll('.share-url-btn, #import-json-file, #set-default-abilities').forEach(control => {
    control.disabled = true;
    control.title = "分享模式不提供此功能";
  });
  closeShareModeGuideEntries();
  // 預檢（decodeStateFromHash）→ 存檔版本轉換，之後放內容庫、還原跑團偏好、還原角色都用轉換後的資料（和 JSON 匯入同一個順序）。
  const sharedState = migrateCharacterState(sharedData);
  // 分享頁的內容庫只在頁面記憶體（dndStorage），放進連結帶來的作品；看的人本機的內容庫不讀不寫。鎖定後（ShareReadonly）不能再寫。
  window.UserContent?.replaceLibrary(sharedState.__userContent);
  window.UserContent?.load();
  // 跑團偏好先還原、再還原角色（和 JSON 匯入一致，規劃 21.5）；沒帶這些資料的舊連結從空白開始。
  // 舊連結的自創法術已在轉換時變成 __userContent.spells，上面放進頁面記憶體的內容庫。
  window.TabletopMode?.restoreSharedActionPreferences?.(sharedState.__tabletopActionPreferences);
  applyStateObject(sharedState);
  if (sharedState.__tabletopActionPreferences?.favorites?.length) window.TabletopActions?.setMode("favorites", { persist: false });
  lockShareModeIdentitySelects();
  window.twAnalytics?.track?.("shared_character_opened");
  const shareModeTip = document.getElementById("share-mode-tip");
  if (shareModeTip) shareModeTip.style.display = "block";
} else {
  const hasShareHash =
    /^#(?:s2?|share)=/.test(location.hash);

  if (hasShareHash) {
    SHARE_MODE = true;
    window.SHARE_MODE = true;
    document.documentElement.classList.add("is-share-mode");
    closeShareModeGuideEntries({ includeTabletopTour: true });
    const missing = sharedError?.code === "share_not_found" || sharedError?.code === "invalid_share_code";
    const short = window.ShortShare?.isHash(location.hash);
    const action = await window.AppDialog.showContent({
      title: "分享連結讀取失敗",
      message: sharedError?.newerCharacterState ? NEWER_CHARACTER_STATE_HINT : missing
        ? "分享連結可能已失效或不完整。請向分享者索取新的連結。"
        : short ? "目前無法載入這張角色卡。請檢查網路連線後再試。"
          : "分享連結可能不完整，或這個瀏覽器無法讀取其中的角色資料。",
      actions: [
        { label: "回選角頁面", value: "home" },
        ...(!missing && short ? [{ label: "重新載入分享", value: "retry", intent: "primary" }] : [])
      ]
    });
    if (action === "retry") { location.reload(); return; }
    window.WorkspaceCharacters.navigate(null);
    return;
  } else if (window.demoTour) {
    // 重新整理、跳過及完成時都回選角頁。示範不開啟工作區，也不處理待匯入資料。
    const home = new URL(location.href);
    for (const key of ["demoTour", "character", "quickCharacter"]) home.searchParams.delete(key);
    home.hash = "";
    window.demoTour.homeUrl = home.href;
    try { history.replaceState(null, "", home.href); }
    catch (_error) { /* 部分離線環境不允許改寫網址，結束時直接導向選角頁。 */ }
    autosaveSuspended = autosaveRestoreBlocked = true;
    applyStateObject({ characterName: "示範角色", class: "cleric", level: "1", background: "soldier", race: "dwarf",
      str: "13", dex: "12", con: "14", int: "10", wis: "16", cha: "8", hp: "10" });
  } else {
    await window.WorkspaceApp.start();
  }
}
  if (!window.isWorkspaceHomeRequest) withCharacterUpdateBatch(() => {
  updateRaceOptionVisibility();
  syncSubclassOptions();
  updateClassFeatureOptionVisibility();
  updateHitDieLabel();
  syncHitDiceCountToLevel({ preserveCurrent: true });
  syncDerivedFeatRows();
  syncClassToolRows();
  syncOriginAndSubclassDerivedSpellRows();
  updateSpeedDisplay();
  updateAutomaticInitiative();
  updatePassivePerceptionDisplay();
  // ✅ 3.5 額外補充：手動觸發屬性欄位的 input 事件，以更新 modifier 顯示
  ["str", "dex", "con", "int", "wis", "cha"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.dispatchEvent(new Event("input"));
  });
  updateSpellCastingStatsVisibility();
  updateSpellCastingStats();
  updatePickedSpellBoxes();
  updateEquipmentLoadoutSummary();
  if (isWeaponAttackAutomationEnabled()) populateHandAttacks();
  else updateWeaponAutomationUI();
  setupAutomaticKeyStats();
  });
  if (!window.isWorkspaceHomeRequest) window.TabletopMode?.refresh?.();
  // 分享角色的畫面都就緒後才鎖定；讀取失敗的連結是空白頁，沒有東西要鎖。
  if (sharedData) {
    window.ShareReadonly?.activate();
    window.WorkspaceApp.setupShare(sharedAttachments);
  }
  window.twAnalytics?.observeHp?.(document.getElementById("hp"));
  // 4. 啟用自動儲存
  if (!window.demoTour && !window.isWorkspaceHomeRequest) {
    setupVisibilityAutoSave();
    setupClosePageAutoSave();
    setupNewerSaveSync();
    setupAutoSave();
  }
  setupMoneyTracker();
  const exportPdfBtn = document.getElementById("export-pdf-btn");
  if (exportPdfBtn) {
    exportPdfBtn.addEventListener("click", async () => {
      exportPdfBtn.disabled = true;
      try {
        const state = collectStateObject({ includeDerivedSpellRows: true });
        // 同名物品的充能可能不同。只在這份 PDF 快照保留按下匯出時的裝備位置，
        // 不改存檔格式，也不等到選完格式才反查當前角色。
        if (state.__inventory && window.Inventory) state.__inventory.items = window.Inventory.entries();
        const reminders = buildPdfPrecheckMessages();
        const exportOptions = await showPdfExportModal(state, reminders, document.getElementById("utility-menu-toggle"));
        if (!exportOptions) return;
      } catch (error) {
        console.warn("PDF 匯出失敗：", error);
      } finally {
        exportPdfBtn.disabled = false;
      }
    });
  }

  // 「自創房規資料庫」總覽（選單的「房規」）與它的「從 JSON 檔加入」選檔；分享模式沒有入口。
  const userLibraryBtn = document.getElementById("user-library-btn");
  if (userLibraryBtn) {
    userLibraryBtn.addEventListener("click", () => {
      if (SHARE_MODE) return;
      void window.UserContent?.openLibraryOverview(document.getElementById("utility-menu-toggle") || userLibraryBtn);
    });
  }
  const userLibraryMergeFile = document.getElementById("user-library-merge-file");
  if (userLibraryMergeFile) {
    userLibraryMergeFile.addEventListener("change", async (event) => {
      const file = event.target.files && event.target.files[0];
      event.target.value = "";
      await window.WorkspaceBackup.importFile(file, {
        libraryOnly: true,
        trigger: document.activeElement,
        chooseAnother: () => userLibraryMergeFile.click()
      });
    });
  }

  const skillInputs = document.querySelectorAll('#tab-skills .skill-grid input[id^="skill-"]');
  skillInputs.forEach((input) => {
    if (!input.getAttribute('aria-label')) {
      const skillName = input.id.replace('skill-', '');
      input.setAttribute('aria-label', `${skillName} 技能加值`);
    }
  });

  // 6. 分享模式判定完成後，才初始化版權提醒，避免時序競態
  window.onboardingTour = new OnboardingTour();
  window.onboardingTour.init();
  initLegalModal({ skipWelcome: true });
  setupUtilityMenu();
  setupSpellQrModal();
  setupSheetDownloadDialog();
  if (window.demoTour) {
    await window.onboardingTour.start(0, window.demoTour.kind);
  } else if (!SHARE_MODE && window.WorkspaceCharacters.getActive() && window.WorkspaceCharacters.consumeQuickStart()) {
    await window.quickBuild?.open?.();
    void window.WorkspaceApp.offerPendingJournal();
  } else {
    void window.WorkspaceApp.resumeLegacyImport().then(window.WorkspaceApp.offerPendingJournal);
  }
});
