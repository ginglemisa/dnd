function openCarryCapacityRules(trigger) {
  return window.AppDialog.showMessage({
    title: "負重規則（Carrying Capacity）",
    variant: "carry-capacity-rules",
    trigger,
    renderContent(body) {
      body.innerHTML = `<div class="spell-primer-content">
        <h3>一、基本負重</h3>
        <p>中型與小型角色的正常攜帶上限為<strong>力量值（STR）× 15 磅</strong>，推動、拖曳或舉起的重量上限則為<strong>STR × 30 磅</strong>。<strong>歌利亞</strong>種族負重為一般角色<strong>兩倍</strong>。</p>
        <h3>二、負重與移動速度</h3>
        <ul>
          <li><strong>正常攜帶</strong>：未超過攜帶上限，可以正常移動，沒有負重懲罰。</li>
          <li><strong>推動、拖曳、舉起</strong>：重量上限為正常攜帶能力的 <strong>2 倍</strong>。</li>
          <li><strong>超過正常攜帶上限</strong>：推、拖、舉超重物品時，移動速度最高為 <strong>5 呎</strong>。</li>
          <li><strong>超過推／拖／舉上限</strong>：超出一般規則允許的能力，須由 <strong>DM 裁定</strong>。</li>
        </ul>
        <p class="carry-capacity-example"><strong>範例</strong>：力量 16 的中型角色，可以正常攜帶 <strong>240 磅</strong>，並能推、拖或舉起最多 <strong>480 磅</strong>。搬運重量超過 240 磅時，速度最高為 5 呎。</p>
        <h3>三、裝備與容器</h3>
        <p>實際負重包含角色穿戴及攜帶的<strong>所有裝備、容器與內容物</strong>；容器有各自的容量限制，但<strong>不會減輕物品重量</strong>。</p>
        <h3>四、金錢重量</h3>
        <p>所有硬幣重量相同，不分幣值，<strong>每 50 枚硬幣重 1 磅</strong>。</p>
        <h3>五、規則使用原則</h3>
        <p>5.5e 採用簡化負重管理，<strong>通常不需要逐件計算裝備重量</strong>；只有攜帶異常沉重或大量物品時，DM 才可能要求嚴格計算。</p>
        <p>正常負重<strong>不會</strong>造成速度降低、攻擊劣勢或屬性檢定劣勢；超過攜帶上限時，依推、拖、舉規則處理。</p>
      </div>`;
    }
  });
}

function openSpellPrimer(trigger) {
  return window.AppDialog.showMessage({
    title: "法術入門",
    variant: "spell-primer",
    trigger,
    renderContent(body) {
      body.innerHTML = `<div class="spell-primer-content">
        <p>法術分為<strong>戲法（0環）</strong>及<strong>1～9環法術</strong>。</p>
        <p><strong>戲法</strong>：不消耗法術位，施放次數不限。</p>
        <p><strong>環位法術</strong>：通常需要消耗對應環數或更高環數的「法術位」（也稱法術格）。</p>
        <p>環數越高，通常代表法術越強。低環法術也能使用高環法術位施放，部分法術會因此增強效果。</p>
        <h3>施法成分：V、S、M</h3>
        <ul>
          <li><strong>V（詠唱）</strong>：必須以正常說話的音量唸出咒語，不能低吟默念。被封口或處於「沉默術」範圍時，無法施展需要 V 的法術。</li>
          <li><strong>S（姿勢）</strong>：需要至少一隻能自由活動的手做出施法手勢。</li>
          <li><strong>M（材料）#1</strong>：25 金幣的「材料包」包含所有沒有標價且不會消耗的施法材料；符合職業條件時，也可以使用「法器」替代這些材料。</li>
          <li><strong>M（材料）#2</strong>：標有價格或會被消耗的材料，必須實際備妥，不能用材料包或法器替代。施法時須有一隻手能取用材料。</li>
        </ul>
        <h3>有關姿勢的規則</h3>
        <p>法術成分同時有 <strong>S、M</strong> 時，可以用拿著材料或法器的手做出施法手勢。</p>
        <p>法術成分<strong>有 S、沒有 M</strong> 時，必須空出一隻手，不能拿著武器、盾牌或其他物品。</p>
        <h3>儀式施法</h3>
        <p>具有「儀式」標籤的法術，若已準備，可以額外花費 10 分鐘以儀式方式施放，不消耗法術位。</p>
        <h3>其他施法限制</h3>
        <ul>
          <li>每回合最多只能消耗 1 個法術位施法。不消耗法術位的施法方式（如魔法物品、法術卷軸）不受此限制。</li>
          <li>法術還有施法時間、射程、持續時間及目標條件等限制，部分法術需要看見目標。</li>
          <li><strong>專注</strong>：同一時間只能維持一個專注效果。受到傷害時須通過體質豁免才能維持專注；陷入「失能」、死亡或開始施展其他專注法術時，原本的專注立即中斷。</li>
          <li><strong>體質豁免難度</strong>＝10 或本次傷害÷2，取較高者（小數捨去）。</li>
        </ul>
      </div>`;
    }
  });
}

function updateHPDisplay() {
  if (!isAutomaticKeyStatsEnabled()) return;
  // 職業、等級、體質任一項沒填時只讓這一格留空；下面補等級 1、體質 10 的算法照舊保留。
  if (!getCharacterStartingClassEntry() || !isCharacterLevelSet() || !getEffectiveAbilityValue("con")) {
    document.getElementById("hp-display").value = "";
    return;
  }
  document.getElementById("hp-display").value = String(calculateCharacterMaxHp(getMaxHpCalculationOptions()));
}

// 最大 HP 的計算選項：角色卡數字與計算說明視窗共用。
// 1 級的生命骰看起始職業、等級看總等級（沒選職業時照等級欄，空白當 1 級）；兼職時 classes 讓每個職業照自己的生命骰（C5）。
function getMaxHpCalculationOptions(magic = getActiveMagicEffects()) {
  return {
    className: getCharacterStartingClassEntry()?.classId || "",
    classes: getCharacterClassEntries(),
    level: getCharacterTotalLevel(null, { withoutClass: true }),
    constitutionScore: getEffectiveAbilityValue("con", magic) || "10",
    race: document.getElementById("race").value,
    // 效果來源的最大 HP（第 7 步：每級或固定；強韌體魄寫在內容檔）。
    effectHitPoints: window.getActiveEffectHitPoints?.() || [],
    magicHitPointsPerLevel: magic.hitPointsPerLevel,
    magicHitPointSources: magic.sources.filter(source => source.hitPointsPerLevel || source.hitPointsFixed)
      .map(source => ({ label: source.label, perLevel: source.hitPointsPerLevel, fixed: source.hitPointsFixed }))
  };
}

const AUTOMATIC_KEY_STAT_IDS = Object.freeze([
  "hp-display",
  "ac-display",
  "initiative-input",
  "speed-display",
  "passive-perception"
]);
// 法術頁的施法調整、豁免難度、命中加值：由施法屬性算出（updateSpellCastingStats），自動計算開啟時一樣唯讀。
const AUTOMATIC_SPELL_STAT_IDS = Object.freeze([
  "spell-adjustment",
  "spell-save-dc",
  "spell-attack-bonus"
]);

function isAutomaticKeyStatsEnabled() {
  return document.getElementById("auto-calculate-key-stats-toggle")?.checked !== false;
}

function refreshAutomaticKeyStats() {
  updateHPDisplay();
  updateACDisplay();
  updateAutomaticInitiative();
  updateSpeedDisplay();
  updatePassivePerceptionDisplay();
  refreshMagicSpellCastingStats();
}

// 豁免與技能的數字：自動計算開著，或所在區塊的熟練鎖鎖住（.is-rank-locked）時唯讀。
function syncDerivedCheckReadOnly() {
  const automatic = isAutomaticKeyStatsEnabled();
  document.querySelectorAll(DERIVED_CHECK_INPUT_SELECTOR).forEach((input) => {
    const readOnly = automatic || Boolean(input.closest(".is-rank-locked"));
    input.readOnly = readOnly;
    input.setAttribute("aria-readonly", String(readOnly));
    if (readOnly) input.tabIndex = -1;
    else input.removeAttribute("tabindex");
  });
}

function syncAutomaticKeyStatsMode({ refresh = true } = {}) {
  const automatic = isAutomaticKeyStatsEnabled();
  [...AUTOMATIC_KEY_STAT_IDS, ...AUTOMATIC_SPELL_STAT_IDS].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.readOnly = automatic;
    input.setAttribute("aria-readonly", String(automatic));
  });
  syncDerivedCheckReadOnly();
  document.querySelectorAll("#tab-skills .skill-calc-button").forEach((button) => { button.hidden = automatic; });
  document.getElementById("tab-basic")?.classList.toggle("manual-key-stats", !automatic);
  document.getElementById("tab-skills")?.classList.toggle("manual-key-stats", !automatic);
  document.getElementById("tab-spells")?.classList.toggle("manual-key-stats", !automatic);
  syncEquipmentAcCalculationTrigger();
  // 上面的迴圈會解開唯讀；分享模式只留 AC 可改。
  window.ShareReadonly?.apply();
  if (automatic && refresh) refreshAutomaticKeyStats();
  else if (!automatic) updateACDisplay();
}

// 由關轉開：只有會改到不同的數字才確認；取消就維持關閉。
async function handleAutomaticKeyStatsToggle(event) {
  // 讀檔在裝備與角色欄位全部還原後才重算。中途派送的 change 不應打開手動切換的確認視窗。
  if (characterStateLoadDepth) return;
  const toggle = event.currentTarget;
  if (toggle.checked) {
    const changes = countDerivedCheckChanges();
    if (changes) {
      toggle.checked = false;
      const confirmed = await window.AppDialog.requestDecision({
        title: "開啟自動計算",
        message: `有 ${changes} 項技能、豁免或法術的數字和計算結果不同，開啟後會改成計算結果。`,
        confirmLabel: "開啟並更新", cancelLabel: "繼續手動", trigger: toggle
      });
      if (!confirmed) return;
      toggle.checked = true;
      scheduleSaveAllFields();
    }
    writeDerivedChecks();
    updateSpellCastingStats();
  }
  syncAutomaticKeyStatsMode();
  if (toggle.checked) window.TabletopMode?.refresh?.();
}

function setupAutomaticKeyStats() {
  const toggle = document.getElementById("auto-calculate-key-stats-toggle");
  if (!toggle) return;
  derivedChecksReady = true;
  finishDerivedChecksLoad(pendingDerivedChecksLoad);
  pendingDerivedChecksLoad = null;
  syncAutomaticKeyStatsMode();
  toggle.addEventListener("change", handleAutomaticKeyStatsToggle);
  document.addEventListener("input", handleDerivedCheckSourceEvent);
  document.addEventListener("change", handleDerivedCheckSourceEvent);
  // 圓框 A／D 不受自動計算開關影響：任何欄位變動都重排一次。
  document.addEventListener("input", scheduleRollModeMarks);
  document.addEventListener("change", scheduleRollModeMarks);
  scheduleRollModeMarks();
  bindEventById("ac-display", "input", () => {
    if (!isAutomaticKeyStatsEnabled()) updateEquipmentLoadoutSummary();
  });
}

function bindHPDisplayEvents() {
  bindEventById("class", "change", updateHPDisplay);
  bindEventById("level", "change", updateHPDisplay);
  // 生命骰（C4）：#lifedicen 改了（跑團、休息、讀檔）就重畫數值頁的按鈕；按鈕開生命骰視窗。
  bindEventById("lifedicen", "change", syncHitDiceButton);
  bindEventById("hit-dice-button", "click", event => window.MulticlassUI?.openHitDiceDialog?.(event.currentTarget));
  bindEventById("race", "change", updateHPDisplay);
  bindEventById("con", "input", updateHPDisplay);
}

function enforceHpInputRange() {
  const hpInput = document.getElementById("hp");
  if (!hpInput) return;
  const clamped = clampHpValue(hpInput.value);
  if (hpInput.value !== clamped) {
    hpInput.value = clamped;
  }
}

function handleSpellNotesUnlock9() {
  return;
}

function bindSpellNotesEvents() {
  return;
}

const CHARACTER_SIZE_STATE_KEY = "character-size";
let characterSize = "";

function setCharacterSize(value) {
  characterSize = normalizeCharacterSize(value);
  const sizeSelect = document.getElementById("character-size-select");
  if (sizeSelect && characterSize) sizeSelect.value = characterSize;
  return characterSize;
}

function syncCharacterSizeFromRace(savedSize = "") {
  const race = document.getElementById("race")?.value || "";
  const sizeSelect = document.getElementById("character-size-select");
  const canChooseSize = canChooseCharacterSize(race);
  const size = getCharacterSizeForRace(race, savedSize || (canChooseSize ? sizeSelect?.value : ""));

  sizeSelect?.classList.toggle("is-hidden", !canChooseSize);
  return setCharacterSize(size || (canChooseSize ? "中型" : ""));
}

window.setCharacterSize = setCharacterSize;
window.getCharacterSize = () => characterSize;

// 種族選單最後一組「自創種族」（自訂內容庫的種族，user-content.js 掛上後呼叫）：值是作品 ID（user-race-…），文字只寫名稱（分享頁加「(自創)」）。
// 自創種族或本機內容包暫缺時，保留原值但不套用規則，改選其他種族時移除。
const MISSING_USER_RACE_LABEL = "找不到的自創種族";
function isSavedBuiltInOriginId(value) {
  return typeof value === "string" && !value.startsWith("user-") && /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(value);
}
function isSavedRaceId(value) {
  return window.UserContent?.isUserRaceId?.(value) || isSavedBuiltInOriginId(value);
}
function syncUserRaceOptions() {
  const select = document.getElementById("race");
  if (!select) return;
  const value = select.value;
  select.querySelectorAll('optgroup[data-user-content-group="race"], option[data-missing-race]').forEach(node => node.remove());
  appendUserGroupedOptions(select, window.UserContent?.getRaceSelectOptions?.() || [], "race");
  if (isSavedRaceId(value) && !Array.from(select.options).some(option => option.value === value)) addMissingUserRaceOption(select, value);
  select.value = value;
  if (typeof renderCharacterFeaturePicker === "function") {
    renderCharacterFeaturePicker();
    syncCharacterFeaturePicker();
  }
}
window.syncUserRaceOptions = syncUserRaceOptions;

function addMissingUserRaceOption(select, value) {
  const option = new Option(window.UserContent?.isUserRaceId?.(value) ? MISSING_USER_RACE_LABEL : "找不到的種族", value);
  option.disabled = true;
  option.dataset.missingRace = "true";
  select.add(option);
  return option;
}

// 讀檔時保留缺少的種族，找不到自創作品時另由呼叫端提示一次。
let userRaceMissingOnRestore = false;
function keepMissingUserRaceOption(select, value) {
  if (select?.id !== "race" || !isSavedRaceId(value) || Array.from(select.options).some(option => option.value === value && !option.dataset.missingRace)) return false;
  if (!select.querySelector(`option[data-missing-race][value="${CSS.escape(value)}"]`)) addMissingUserRaceOption(select, value);
  select.value = value;
  userRaceMissingOnRestore = Boolean(window.UserContent?.isUserRaceId?.(value));
  return true;
}

// 自訂種族改了（新增、編輯、刪除、其他分頁）：選單、體型、種族頁、速度與提醒重算（同換種族，不觸發 change、不清次數用量）。
function applyUserRaceChange() {
  syncUserRaceOptions();
  syncCharacterSizeFromRace();
  updateRaceFeature();
  updateRaceOptionVisibility();
  updateSpeedDisplay();
  updateSpellCastingStatsVisibility();
  updateClassFeatureChoiceReminder();
  window.TabletopMode?.refresh?.();
}
window.applyUserRaceChange = applyUserRaceChange;

// 背景選單最後一組「自創背景」（自訂內容庫的背景，user-content.js 掛上後呼叫，規劃 21.35）：值是作品 ID（user-bg-…），option.text 供其他畫面讀取，數值頁原生選單用 option.label 顯示來源。
// 找不到自創或本機背景時保留選項，改選其他背景才移除。暫缺的背景不參與計算。
const MISSING_USER_BACKGROUND_LABEL = "找不到的自創背景";
function isSavedBackgroundId(value) {
  return window.UserContent?.isUserBackgroundId?.(value) || isSavedBuiltInOriginId(value);
}
function syncUserBackgroundOptions() {
  const select = document.getElementById("background");
  if (!select) return;
  const value = select.value;
  const missing = select.selectedOptions[0]?.dataset.missingBackground ? select.selectedOptions[0] : null;
  select.querySelectorAll('optgroup[data-user-content-group="background"], option[data-missing-background]').forEach(node => node.remove());
  appendUserGroupedOptions(select, window.UserContent?.getBackgroundSelectOptions?.() || [], "background");
  if (!window.SHARE_MODE) {
    for (const option of select.querySelectorAll('optgroup[data-user-content-group="background"] option')) {
      option.label = formatContentSourceName(option.text, "", [getContentSourceLabel("user")]);
    }
  }
  if (isSavedBackgroundId(value) && !Array.from(select.options).some(option => option.value === value)) {
    if (missing) select.add(missing);
    else addMissingUserBackgroundOption(select, value);
  }
  select.value = value;
  syncBackgroundCaption();
  if (typeof renderCharacterFeaturePicker === "function") {
    renderCharacterFeaturePicker();
    syncCharacterFeaturePicker();
  }
}
window.syncUserBackgroundOptions = syncUserBackgroundOptions;

function addMissingUserBackgroundOption(select, value) {
  const option = new Option(window.UserContent?.isUserBackgroundId?.(value) ? MISSING_USER_BACKGROUND_LABEL : "找不到的背景", value);
  option.disabled = true;
  option.dataset.missingBackground = "true";
  select.add(option);
  return option;
}

// 讀檔時保留缺少的背景，找不到自創作品時另由呼叫端提示一次。
let userBackgroundMissingOnRestore = false;
function keepMissingUserBackgroundOption(select, value) {
  if (select?.id !== "background" || !isSavedBackgroundId(value)
    || Array.from(select.options).some(option => option.value === value && !option.dataset.missingBackground)) return false;
  if (!select.querySelector(`option[data-missing-background][value="${CSS.escape(value)}"]`)) addMissingUserBackgroundOption(select, value);
  select.value = value;
  userBackgroundMissingOnRestore = Boolean(window.UserContent?.isUserBackgroundId?.(value));
  return true;
}

// 自訂背景改了（新增、編輯、刪除、其他分頁）：選單、背景頁、專長列、工具列、法術與提醒重算（同換背景，不觸發 change、不動背景選擇記憶）。
function applyUserBackgroundChange() {
  // 作品被移除時，背景專長列會跟著重建。重畫前先記下工具與魔法學徒的選擇，補回作品後沿用。
  // 掛載新的房規庫時選單可能已經換成「找不到」，畫面上的欄位仍是原本的；記過的不覆蓋。
  const choices = readBackgroundChoiceFields();
  syncUserBackgroundOptions();
  if (!document.getElementById("background")?.selectedOptions[0]?.savedChoices) keepMissingBackgroundChoices(choices);
  updateBackgroundFeature();
  updateSpellsByClassLevel();
  updateBackgroundToolRow();
  updateClassFeatureChoiceReminder();
  window.TabletopMode?.refresh?.();
}
window.applyUserBackgroundChange = applyUserBackgroundChange;

// 職業與等級都會重建職業詳情及其選項。載入角色時等兩個值就位再做一次，
// 在還原其餘欄位前同步建好選單，避免先用空白或上一張角色的等級重畫。
function refreshClassAndLevel(classChanged) {
  resetSpellSlotsAfterCharacterChange();
  refreshWeaponSelections();
  updateClassFeature();
  updateClassFeatureOptionVisibility();
  syncDerivedFeatRows();
  syncClassToolRows();
  updateACDisplay();
  updateSpeedDisplay();
  updateEldritchInvocationSectionVisibility();
  populateHandAttacks();
  syncOriginAndSubclassDerivedSpellRows();
  updateSpellsByClassLevel();
  if (classChanged) updateExpertiseVisibility();
  updateExtraLanguageFields();
  if (classChanged) syncClassSaveProficiencies();
}

function bindCoreCharacterEvents() {
  bindEventById("class", "change", updateAutomaticInitiative);
  bindEventById("race", "change", () => {
    // 改選別的種族時拿掉「找不到的自訂種族」；換掉的自訂種族的次數用量清掉（21.24：自訂 → 矮人 → 自訂不殘留，玩家選照留）。
    if (document.querySelector('#race option[data-missing-race]') && !document.getElementById("race").selectedOptions[0]?.dataset.missingRace) syncUserRaceOptions();
    window.TabletopMode?.clearUserRaceResourceUsage?.(document.getElementById("race").value);
    syncCharacterSizeFromRace(); updateRaceFeature(); syncDerivedFeatRows(); updateRaceOptionVisibility(); updateSpeedDisplay(); syncOriginAndSubclassDerivedSpellRows(); updateSpellsByClassLevel(); updateBaseLanguageOptions();
  });
  bindEventById("character-size-select", "change", event => setCharacterSize(event.target.value));
  bindEventById("background", "change", event => {
    // 改選別的背景時拿掉「找不到的自訂背景」。
    if (document.querySelector('#background option[data-missing-background]') && !document.getElementById("background").selectedOptions[0]?.dataset.missingBackground) syncUserBackgroundOptions();
    beginBackgroundChoiceTransition(event); updateBackgroundFeature(); updateSpellsByClassLevel(); updateBackgroundToolRow(); finishBackgroundChoiceTransition();
  });
  bindEventById("manual-feat-management", "change", updateFeatManagementMode);
  bindEventById("feat-add-empty", "click", () => {
    if (!isManualFeatManagementEnabled()) return;
    const row = createSingleFeatRow(null, { freshDisclosure: true });
    getManualFeatCategorySelect(row)?.focus();
    scheduleStructuralSaveAllFields();
  });
  bindEventById("armor", "change", () => { updateACDisplay(); updateSpeedDisplay(); populateHandAttacks(); });
  bindEventById("str", "input", () => { updateSpeedDisplay(); populateHandAttacks(); });
  bindEventById("dex", "input", () => { updateACDisplay(); updateAutomaticInitiative(); populateHandAttacks(); });
  bindEventById("con", "input", updateACDisplay);
  bindEventById("wis", "input", updateACDisplay);
  bindEventById("cha", "input", updateACDisplay);
  SAVE_ABILITY_IDS.forEach(id => bindEventById(id, "change", () => {
    // 讀檔時由 applyStateObjectNow 在連續的屬性欄位都套用後一起更新。
    if (!characterStateLoadDepth) syncDerivedFeatRows();
  }));
  bindEventById("armor", "change", updateArmorInfo);
  bindEventById("class", "change", event => {
    beginClassOptionTransition(event);
    syncLevelOptions();
    syncSubclassOptions();
    updateHitDieLabel();
    syncHitDiceCountToLevel({ preserveCurrent: true });
    // 起始職業缺少作品時不計入總等級，換掉或補回後熟練加值會變。
    syncProficiencyUseChecks();
    if (!characterStateLoadDepth) refreshClassAndLevel(true);
    finishClassOptionTransition();
  });
  bindEventById("level", "change", event => {
    beginClassOptionTransition(event);
    syncHitDiceCountToLevel();
    syncProficiencyUseChecks();
    updateAutomaticInitiative();
    if (!characterStateLoadDepth) refreshClassAndLevel(false);
    finishClassOptionTransition();
  });
  // 子職決定職業詳情、動作、資源、衍生法術與數值；與職業／等級同一套重算。
  bindEventById("subclass", "change", applySubclassChange);
  ["class", "level", "subclass"].forEach(id => bindEventById(id, "change", scheduleClassFeatureChoicePrompt));
  ["class", "level", "background", "race"].forEach(id => bindEventById(id, "change", maybeOpenFieldDetailsIntro));
  bindEventById("speed-input", "input", updateSpeedDisplay);
  // 血統選單（種族內容檔的 choice）：種族頁、速度、自選戲法與種族法術隨所選血統更新。
  const raceChoices = Object.values(getAllRaceRules()).flatMap(rules => rules.choice ? [rules.choice] : []);
  raceChoices.forEach(choice => {
    bindEventById(choice.id, "change", () => { updateSpeedDisplay(); updateHighElfCantripVisibility(); });
    bindEventById(choice.id, "change", updateRaceFeature);
  });
  const raceSpellFields = raceChoices.flatMap(choice => choice.options.some(option => option.spells.length || option.cantripChoice)
    ? [choice.id, ...choice.options.flatMap(option => option.cantripChoice ? [option.cantripChoice.field] : [])] : []);
  [...raceSpellFields, "druid-land"].forEach(id => {
    bindEventById(id, "change", () => { syncOriginAndSubclassDerivedSpellRows(); updateSpellsByClassLevel(); });
  });
  bindRaceCantripViewButtons();
  bindEventById("class", "change", updateSpellCastingStatsVisibility);
  bindEventById("background", "change", updateSpellCastingStatsVisibility);
  bindEventById("race", "change", updateSpellCastingStatsVisibility);
}

function updateRaceOptionVisibility() {
  const selectedRace = document.getElementById("race")?.value || "";
  let hasVisibleOptions = false;
  document.querySelectorAll("[data-race-option-for]").forEach(row => {
    const isVisible = row.dataset.raceOptionFor === "user-race" ? Boolean(getRaceRules(selectedRace)?.originFeat) : row.dataset.raceOptionFor === selectedRace;
    row.classList.toggle("is-hidden", !isVisible);
    hasVisibleOptions ||= isVisible;
  });
  // 體型選單（兩種體型可選的種族，例如自訂種族）也在這一列，沒有血統選單時也要打開。
  const optionsControl = document.getElementById("race-options-control");
  optionsControl?.classList.toggle("is-hidden", !hasVisibleOptions && !canChooseCharacterSize(selectedRace));
  // 只有體型選單時讓它撐滿整列，不在左邊留空。
  optionsControl?.classList.toggle("race-options--size-only", !hasVisibleOptions);
  updateHighElfCantripVisibility();
}

let manualSpellRemindersHidden = false;

function syncManualSpellSourceControls() {
  const manual = window.SpellManagement?.isManual() === true;
  document.body.toggleAttribute("data-manual-spells", manual);
  const elf = document.getElementById("high-elf-cantrip");
  if (elf) {
    elf.disabled = manual;
    elf.title = manual ? "手動管理準備法術：請在準備法術清單自行管理戲法。" : "";
  }
  ["manual-spell-hint-basic", "manual-spell-hint-tabletop", "manual-spell-hint-sheet"].forEach(id => {
    const hint = document.getElementById(id);
    if (!hint) return;
    if (!hint.firstChild) {
      const title = document.createElement("strong");
      title.textContent = "手動管理法術";
      const hide = document.createElement("button");
      hide.type = "button";
      hide.className = "manual-spell-source-hint__hide";
      hide.textContent = "隱藏提醒";
      hide.addEventListener("click", () => {
        const focusTarget = Array.from(hint.parentElement.querySelectorAll("select, input, button"))
          .find(control => !control.disabled && control !== hide && control.getClientRects().length > 0)
          || (id === "manual-spell-hint-tabletop" ? document.getElementById("tabletop-tab-spells") : null);
        manualSpellRemindersHidden = true;
        syncManualSpellSourceControls();
        focusTarget?.focus({ preventScroll: true });
      });
      hint.append(title, "已啟用： 請至「準備法術／法術書」自行調整，角色能力不會自動加入法術。 ", hide);
    }
    hint.hidden = !manual || manualSpellRemindersHidden;
  });
}

// 血統選項的自選戲法選單（種族內容檔的 cantripChoice，例如高等精靈）：選項取自該職業的戲法表，預設為內容檔的 default。
function getRaceCantripChoices() {
  return Object.entries(getAllRaceRules()).flatMap(([race, rules]) => (rules.choice?.options || [])
    .flatMap(option => option.cantripChoice ? [{ race, choiceId: rules.choice.id, value: option.value, ...option.cantripChoice }] : []));
}
function populateHighElfCantripOptions() {
  // 自創法術換了（法術目錄的 revision 變了）時重建選項：保留目前的值，找不到的自創法術顯示舊資料選項。
  const revision = String(SpellCatalog.getUserSpellRevision?.() ?? 0);
  getRaceCantripChoices().forEach(choice => {
    const select = document.getElementById(choice.field);
    if (!select) return;
    const built = select.options.length > 1;
    if (built && select.dataset.spellRevision === revision) return;
    const previous = select.value;
    if (built) Array.from(select.options).slice(1).forEach(option => option.remove());
    select.dataset.spellRevision = revision;
    SpellCatalog.getSpells(choice.spellList, "cantrips").forEach(spell => { const option = document.createElement("option"); option.value = spell.spellId; option.textContent = spell.nameZh; select.appendChild(option); });
    if (built) { if (!keepMissingCustomSpellOption(select, previous)) select.value = previous; }
    else if (select.querySelector(`option[value="${choice.default}"]`)) select.value = choice.default;
  });
}
// 目前種族所選的血統選項值（種族內容檔 choice 的選單）；種族沒有血統選擇時為空字串。
function getSelectedRaceChoiceValue(race = document.getElementById("race")?.value || "") {
  const choiceId = getRaceRules(race)?.choice?.id;
  return choiceId ? document.getElementById(choiceId)?.value || "" : "";
}

function updateHighElfCantripVisibility() {
  populateHighElfCantripOptions();
  const race = document.getElementById("race")?.value || "";
  getRaceCantripChoices().forEach(choice => {
    const select = document.getElementById(choice.field);
    if (!select) return;
    const visible = race === choice.race && document.getElementById(choice.choiceId)?.value === choice.value;
    select.classList.toggle("is-hidden", !visible);
    document.getElementById(`${choice.field}-control`)?.classList.toggle("is-hidden", !visible);
    document.getElementById(`${choice.choiceId}-row`)?.classList.toggle("has-cantrip", visible);
    if (visible && !select.value && select.querySelector(`option[value="${choice.default}"]`)) select.value = choice.default;
    syncRaceCantripViewButton(choice.field);
  });
}

// 自選戲法選單旁的「查看」：選單只顯示中文名，完整法術說明從這裡打開；沒選戲法時停用。
function syncRaceCantripViewButton(field) {
  const view = document.getElementById(`${field}-view`);
  if (view) view.disabled = !SpellCatalog.getSpell(document.getElementById(field)?.value || "");
}

function bindRaceCantripViewButtons() {
  getRaceCantripChoices().forEach(choice => {
    const view = document.getElementById(`${choice.field}-view`);
    if (!view) return;
    view.addEventListener("click", () => {
      const spell = SpellCatalog.getSpell(document.getElementById(choice.field)?.value || "");
      if (spell) window.quickBuild?.openSpellDetail?.(spell, view);
    });
    bindEventById(choice.field, "change", () => syncRaceCantripViewButton(choice.field));
  });
}

function updateHitDieLabel() {
  // 生命骰的種類：沒開兼職看起始職業；開了兼職時每個職業同一種才寫（C4 B1），不同種只寫「生命骰」。
  const hitDieLabel = document.getElementById("hit-die-label");
  if (!hitDieLabel) return;
  let hitDieSize = 0;
  if (window.isCharacterMulticlassEnabled?.()) {
    const sizes = new Set((window.getCharacterHitDice?.() || []).map(item => item.die));
    hitDieSize = sizes.size === 1 ? [...sizes][0] : 0;
  } else {
    hitDieSize = getHitDiceValues(getCharacterStartingClassEntry()?.classId || "").Y;
  }
  const hitDieSizeLabel = hitDieLabel.querySelector(".hit-die-size");
  if (hitDieSizeLabel) hitDieSizeLabel.textContent = hitDieSize ? ` D${hitDieSize}` : "";
}

function syncHitDiceCountToLevel({ preserveCurrent = false } = {}) {
  // 生命骰總數＝總等級（沒選職業時照等級欄，空白時 0）。
  // 開了兼職（C4）：每個職業的用量在 __hitDiceUsed，#lifedicen 只是「剩餘合計」的鏡像（隱藏，讀檔時也由用量重算）。
  const level = getCharacterTotalLevel(null, { withoutClass: true, blank: 0 });
  const hitDiceCount = document.getElementById("lifedicen");
  if (!hitDiceCount) return;
  Array.from(hitDiceCount.options).forEach(option => {
    const unavailable = Number.parseInt(option.value || "0", 10) > level;
    option.disabled = unavailable;
    option.hidden = unavailable;
  });
  if (window.isCharacterMulticlassEnabled?.()) {
    window.pruneCharacterHitDiceUsed?.();
    const remaining = (window.getCharacterHitDice?.() || []).reduce((sum, item) => sum + item.remaining, 0);
    hitDiceCount.value = String(Math.min(remaining, level));
  } else {
    const current = Number.parseInt(hitDiceCount.value || "0", 10) || 0;
    hitDiceCount.value = String(preserveCurrent ? Math.min(current, level) : level);
  }
  syncHitDiceButton();
}

/**
 * 設定某個職業剩下幾顆生命骰（C4；數值頁的生命骰視窗、跑團的生命骰列與短休共用）：
 * 開了兼職寫 __hitDiceUsed 再重算 #lifedicen 鏡像；沒開時直接改 #lifedicen。成功回傳 #lifedicen，
 * 呼叫端照舊對它送 input／change（自動存檔、跑團重畫）。分享頁也可以改（只在頁面記憶體）。
 */
function setCharacterHitDiceRemaining(classId, remaining) {
  const control = document.getElementById("lifedicen");
  const item = (window.getCharacterHitDice?.() || []).find(entry => entry.classId === classId);
  if (!(control instanceof HTMLSelectElement) || !item || !Number.isFinite(Number(remaining))) return null;
  const next = Math.min(item.level, Math.max(0, Math.trunc(Number(remaining))));
  if (window.isCharacterMulticlassEnabled?.()) {
    if (!window.setCharacterHitDiceUsed?.(classId, item.level - next)) return null;
    syncHitDiceCountToLevel({ preserveCurrent: true });
    return control;
  }
  const option = Array.from(control.options).find(candidate => Number(candidate.value) === next && !candidate.disabled);
  if (!option) return null;
  control.value = option.value;
  return control;
}

// 數值頁的生命骰（決定 13）：開了兼職時下拉換成按鈕「剩餘／最大」，按了開生命骰視窗（multiclass-ui.js）。
function syncHitDiceButton() {
  const select = document.getElementById("lifedicen");
  const button = document.getElementById("hit-dice-button");
  if (!select || !button) return;
  const on = window.isCharacterMulticlassEnabled?.() === true;
  select.hidden = on;
  button.hidden = !on;
  updateHitDieLabel();
  if (!on) return;
  const dice = window.getCharacterHitDice?.() || [];
  if (!dice.length) {
    button.textContent = "—";
    button.disabled = true;
    button.setAttribute("aria-label", "生命骰，請先選擇起始職業");
    return;
  }
  const remaining = dice.reduce((sum, item) => sum + item.remaining, 0);
  const maximum = dice.reduce((sum, item) => sum + item.level, 0);
  const sizes = new Set(dice.map(item => item.die));
  button.disabled = false;
  button.textContent = `${remaining}／${maximum}`;
  button.setAttribute("aria-label", `生命骰${sizes.size === 1 ? ` D${dice[0].die}` : ""}：剩 ${remaining} 顆，共 ${maximum} 顆`);
}

function updateSpeedDisplay() {
  const speedDisplay = document.getElementById("speed-display");
  if (!speedDisplay || !isAutomaticKeyStatsEnabled() || typeof window.calculateCharacterSpeed !== "function") return;

  // 還沒選種族時留空（不是算不出來的「--」）；找不到的自訂種族同「待選」。
  const raceValue = document.getElementById("race")?.value || "";
  if (!raceValue || !getRaceRules(raceValue)) {
    speedDisplay.value = "";
    return;
  }
  speedDisplay.value = window.calculateCharacterSpeed(getSpeedCalculationOptions()) || "--";
}

// 速度的計算選項：角色卡數字與計算說明視窗共用。
function getSpeedCalculationOptions(magic = getActiveMagicEffects(), sources) {
  const armorName = document.getElementById("armor")?.value || "";
  const armor = getArmorByName(armorName);
  return {
    baseSpeed: document.getElementById("speed-input")?.value,
    race: document.getElementById("race")?.value || "",
    raceChoice: getSelectedRaceChoiceValue(),
    // 兼職（C7）：職業的速度能力（無甲移動、快速移動、越野）每個職業看自己的職業等級，條件成立的都加。
    classEntries: getCharacterClassEntries(),
    isWearingArmor: Boolean(armorName) && !isShieldItem(armorName),
    isWearingHeavyArmor: armor?.分類 === "重甲",
    armorStrengthRequirement: armor?.力量需求,
    ...getMagicSpeedOptions(magic, sources),
    strengthScore: getEffectiveAbilityValue("str", magic),
    hasShield: isShieldItem(armorName) || isEffectiveEquippedShield(),
    // 效果來源的速度加值（第 7 步；迅捷步法寫在內容檔）：PDF 速度欄也帶同一份（pdf-launcher.js）。
    effectSpeedBonuses: getEffectSpeedBonuses(magic, sources)
  };
}

// B 層固定加值（第 7 步）：效果來源的加值換成這個角色的數字（熟練加值含魔法物品，屬性調整值用有效值）。
// abilityScore 省略時讀屬性欄的有效值；荒野形態傳野獸的屬性（tabletop-mode.js）。
function getEffectBonusContext(magic = getActiveMagicEffects(), abilityScore = null) {
  return {
    proficiencyBonus: getProficiencyBonus(magic),
    classProgression: (classId, column) => getClassProgressionValue(classId, column, getCharacterClassLevel(classId)),
    abilityModifier: ability => abilityScore ? calculateAbilityModifier(abilityScore(ability)) : getModifier(ability, magic)
  };
}

// 效果來源的速度加值：[{ name, kindLabel, value, condition }]（條件由速度的算式判斷）。角色卡、PDF、荒野形態共用。
function getEffectSpeedBonuses(magic = getActiveMagicEffects(), sources, abilityScore = null) {
  return window.getActiveEffectBonusList?.("speedBonus", getEffectBonusContext(magic, abilityScore), sources) || [];
}

// 荒野形態傳入形態的有效屬性與效果來源，角色卡則照原形與平時的裝備計算。
function getEffectArmorClassOptions(magic = getActiveMagicEffects(), abilityScore = null, sources = getActiveEffectSources({ wildShape: null }), form) {
  const context = getEffectBonusContext(magic, abilityScore);
  return {
    effectAcBonuses: window.getActiveEffectBonusList?.("acBonus", context, sources) || [],
    effectAcFinal: window.getActiveEffectAcFinal?.(sources) || null,
    effectAcMinimums: window.getActiveEffectAcMinimums?.(context, sources, form) || [],
    effectUnarmoredAc: window.getActiveEffectUnarmoredAc?.(context, sources) || [],
    mediumArmorDexMax: window.getActiveEffectMediumArmorDexMax?.(sources) || null
  };
}

// 魔法物品給 calculateCharacterSpeed 的選項：速度至少（跑跳之靴）、不因護甲力量需求降速（跑跳之靴；祕銀護甲沒有力量需求，效果相同）。
// 角色卡速度欄與 PDF 速度欄共用（pdf-launcher.js 帶進匯出選項）。
// 速度至少：魔法物品與效果來源的 movement.minimum（getActiveEffectMovement()）取最大；計算說明的那一列寫出來源
// （給予的寫「疾行者（專長）」，魔法物品照舊寫「魔法物品」）。
function getMagicSpeedOptions(magic = getActiveMagicEffects(), sources) {
  const granted = window.getActiveEffectMovement?.(sources)?.minimum || [];
  const grantedMinimum = granted.reduce((best, item) => Math.max(best, item.value), 0);
  const minimumSpeed = Math.max(magic.movement.minimum || 0, grantedMinimum);
  const winners = grantedMinimum && grantedMinimum >= (magic.movement.minimum || 0)
    ? granted.filter(item => item.value === grantedMinimum).map(item => item.label) : [];
  return {
    minimumSpeed,
    ...(winners.length ? { minimumSpeedLabel: winners.join("、") } : {}),
    // 魔法物品的速度加值（自訂物品的奇物，第 7c 步）：[{ label, value }]，計算說明一件一行、小字「魔法物品」。
    magicSpeedBonuses: magic.sources.filter(source => source.speed).map(source => ({ label: source.label, value: source.speed })),
    ignoreArmorStrength: magic.movement.ignoreArmorStrength.length > 0 || magic.armor.noStrengthRequirement
  };
}

// 手填欄保留玩家原值，裝備、跑團與匯出顯示規則指定的最終值。
function getSheetArmorClassText() {
  const fixed = document.getElementById("ac-fixed-display");
  return fixed && !fixed.hidden ? fixed.textContent : document.getElementById("ac-display")?.value?.trim() || "";
}

function updateACDisplay() {
  syncMain2ShieldControl();
  const automatic = isAutomaticKeyStatsEnabled();
  const fixed = automatic ? null : window.getActiveEffectAcFinal?.(getActiveEffectSources({ wildShape: null }));
  const display = document.getElementById("ac-fixed-display");
  display.hidden = !fixed;
  display.textContent = fixed ? String(fixed.value) : "";
  const note = document.getElementById("ac-fixed-note");
  note.hidden = !fixed;
  note.textContent = fixed ? `AC 由〈${fixed.label}〉固定，效果結束後會恢復原本的手填值。` : "";
  document.getElementById("ac-display").hidden = Boolean(fixed);
  if (!automatic) {
    updateEquipmentLoadoutSummary();
    return;
  }
  const magic = getActiveMagicEffects();
  const options = getArmorClassCalculationOptions(magic);
  // 這次算法要讀的屬性（敏捷；野蠻人加體質、武僧加感知、龍族術士加魅力；重甲不讀）任一個空白就留空。
  // 找不到護甲資料時仍照舊顯示「--」。
  // 效果來源的無甲 AC 採用了另一項屬性時（breakdown.abilities），那一項空白也留空。
  const formula = getArmorClassFormula(options);
  const breakdown = getArmorClassBreakdown(options);
  const abilities = breakdown?.usesMinimum || breakdown?.usesFinal ? breakdown.abilities : [...formula.abilities, ...(breakdown?.abilities || [])];
  if (!(options.hasArmor && !options.armor) && abilities.some(ability => !getEffectiveAbilityValue(ability, magic))) {
    document.getElementById("ac-display").value = "";
    updateEquipmentLoadoutSummary();
    return;
  }
  document.getElementById("ac-display").value = breakdown?.total ?? "--";
  updateEquipmentLoadoutSummary();
}

// AC 的計算選項：角色卡數字與計算說明視窗共用。
function getArmorClassCalculationOptions(magic = getActiveMagicEffects(), sources) {
  const armorName = document.getElementById("armor")?.value;
  const hasArmor = Boolean(armorName) && !isShieldItem(armorName);
  const hasArmorShield = isShieldItem(armorName);
  const armor = hasArmor ? getArmorByName(armorName) : null;
  const hasOffHandShield = isEffectiveEquippedShield();
  const hasAnyShield = hasOffHandShield || hasArmorShield;
  const bothShields = hasOffHandShield && hasArmorShield;
  // 未受盾牌訓練仍算持盾（影響無甲防禦），但不獲得盾牌的 AC 加值。
  const hasShield = hasAnyShield && !bothShields && isShieldProficient();
  const magicAc = magic.ac;
  // 魔法盾牌的加值和一般盾牌同一個條件（未受盾牌訓練時不算）；其他物品（防護戒指等）逐件列出，
  // 總和等於 magicAc.other（getActiveMagicEffects 的 sources 只列這一類）。
  const magicBonuses = [
    armor && magicAc.armor ? { label: "護甲的魔法加值", value: magicAc.armor } : null,
    hasShield && magicAc.shield ? { label: "盾牌的魔法加值", value: magicAc.shield } : null,
    ...magic.sources.filter(source => source.ac).map(source => ({ label: source.label, value: source.ac }))
  ].filter(Boolean);
  return {
    armor,
    // 畫面上的名稱（自訂物品去掉「(自訂)」，分享頁寫「名稱(自創)」）。
    armorLabel: window.MagicItemCatalog?.getShownName?.(armorName) ?? armorName,
    hasArmor,
    // 兼職（C7）：無甲防禦、龍族韌性每個職業看自己的職業等級與子職，有兩種以上時擇最高（getArmorClassBreakdown）。
    classEntries: getCharacterClassEntries(),
    dexterityScore: getEffectiveAbilityValue("dex", magic) || "10",
    constitutionScore: getEffectiveAbilityValue("con", magic) || "10",
    wisdomScore: getEffectiveAbilityValue("wis", magic) || "10",
    charismaScore: getEffectiveAbilityValue("cha", magic) || "10",
    hasAnyShield,
    hasShield,
    shieldNote: hasAnyShield && !hasShield ? (bothShields ? "同時拿兩面盾牌，不加 AC" : "未受盾牌訓練，不加 AC") : "",
    // 大法師法袍：沒穿護甲時基礎 AC 15＋敏捷，和無甲防禦取最高。
    unarmoredBaseAc: magic.unarmoredAc,
    magicBonuses,
    // 效果來源（第 7 步）：AC 加值（防禦寫在內容檔）、無甲 AC、中甲敏捷上限。
    ...getEffectArmorClassOptions(magic, null, sources)
  };
}
