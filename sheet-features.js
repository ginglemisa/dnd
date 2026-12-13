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
// 計算AC底部

// ====== utilities ======
let spellNameIndex = null;
function getSpellNameIndex() {
  const catalog = window.SpellCatalog;
  if (spellNameIndex?.catalog === catalog
      && spellNameIndex.getAllSpells === catalog.getAllSpells
      && spellNameIndex.getDisplayName === catalog.getDisplayName) return spellNameIndex;
  const aliases = new Map();
  // 只有內建法術：自創法術的名稱不在職業頁的文字裡標成法術連結。
  catalog.getAllSpells({ includeUser: false }).forEach(spell => {
    [spell.nameZh, spell.nameEn, catalog.getDisplayName(spell.spellId)].forEach(alias => {
      if (alias && !aliases.has(alias)) aliases.set(alias, spell.spellId);
    });
  });
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length);
  spellNameIndex = {
    catalog, getAllSpells: catalog.getAllSpells, getDisplayName: catalog.getDisplayName,
    aliases, regex: names.length ? new RegExp('(' + names.map(escapeRegExp).join('|') + ')', 'g') : null
  };
  return spellNameIndex;
}
function getSpellAliasToId() { return new Map(getSpellNameIndex().aliases); }
function highlightSpellNamesInClassFeature(html, options = {}) {
  const { aliases, regex } = getSpellNameIndex();
  if (!regex) return highlightFeatureRuleTerms(html);
  const skip = new Set(options.skipClickableNames || []);
  const decorate = match => skip.has(match) ? match
    : '<strong class="spell-highlight spell-highlight-action" role="button" tabindex="0" data-spell-id="' + escapeHtml(aliases.get(match)) + '">' + match + '</strong>';
  regex.lastIndex = 0;
  const highlighted = html.split(/(<[^>]+>)/g)
    .map(part => part.startsWith('<') && part.endsWith('>') ? part : part.replace(regex, decorate)).join('')
    .replace(/<strong>([^<]+)<\/strong>/g, (all, text) => aliases.has(text) ? decorate(text) : all);
  return highlightFeatureRuleTerms(highlighted);
}

// Only explicit synchronous initialization/restore batches defer these updates.
// Structural controls and their change events remain synchronous throughout.
let characterUpdateDepth = 0;
let spellDisplayPending = false;
let pickedSpellsPending = false;
let handAttacksPending = false;
let handAttacksForcePending = false;
// 技能與豁免的自動計算：角色資料還原中或初始化完成前都不重算，批次內延後到 flush。
const DERIVED_CHECK_INPUT_SELECTOR = '#tab-skills .save-pair input[type="text"], #tab-skills .skill-cell input[type="text"]';
const DERIVED_CHECKS_STATE_KEY = "__autoCalculatedChecks";
let characterStateLoadDepth = 0;
let derivedChecksReady = false;
let derivedChecksPending = false;
let derivedChecksStateKnown = false;
let pendingDerivedChecksLoad = null;
let saveProficiencyClass = "";
// 角色卡自訂內容目前給的豁免熟練（syncUserGrantedSaves 比對用）。
let userGrantedSaves = new Set();
// 其中由程式勾上的那幾項（勾之前已經勾著的不算）：只有這幾項在來源消失時取消。存在角色資料 __userGrantedSaves。
let userTickedSaves = new Set();
function flushCharacterUpdates() {
  const previousDepth = characterUpdateDepth;
  try {
    // Slots/counts settle before summaries, consumed uses and collection.
    characterUpdateDepth = 0;
    if (spellDisplayPending) {
      spellDisplayPending = false;
      updateSpellsByClassLevel();
    }
    if (pickedSpellsPending) {
      pickedSpellsPending = false;
      characterUpdateDepth = 1;
      renderPickedSpellBoxes();
    }
    characterUpdateDepth = 0;
    if (handAttacksPending) {
      const force = handAttacksForcePending;
      handAttacksPending = handAttacksForcePending = false;
      renderHandAttacks({ force });
    }
    if (derivedChecksPending) {
      derivedChecksPending = false;
      refreshDerivedChecks();
    }
  } finally {
    characterUpdateDepth = previousDepth;
  }
}
function withCharacterUpdateBatch(callback) {
  characterUpdateDepth += 1;
  try { return callback(); }
  finally {
    characterUpdateDepth -= 1;
    if (!characterUpdateDepth) flushCharacterUpdates();
  }
}

function markPreparedSpellOptions(root = document, preparedIds = new Set(
  (window.SpellManagement?.getEntries({ availableOnly: true }) || []).map(entry => entry.spellId))) {
  const selects = root.matches?.("select") ? [root] : root.querySelectorAll("select");
  selects.forEach(select => {
    const classChoice = Boolean(select.closest("#classFeatures, .class-features-extra, #eldritch-invocations-output, .class-feature-additional-choices"));
    const inDialog = Boolean(select.closest(".app-dialog, .spellbook-tome-manager"));
    Array.from(select.options).forEach(option => {
      const spell = SpellCatalog.getSpell(option.value);
      // 玩家選的值已不在清單（「（已不在清單）」，給予法術的下拉）：字樣保留。
      if (!spell || option.dataset.keepLabel === "true") return;
      const label = classChoice ? spell.nameZh : SpellCatalog.getDisplayName(option.value);
      const prepared = preparedIds.has(option.value) && (!inDialog || option.value !== select.value);
      const next = `${label}${prepared ? "（已準備）" : ""}`;
      if (option.textContent !== next) option.textContent = next;
    });
  });
}


function buildRaceLineageMobileView(table) {
  const headerRow = table.tHead?.rows?.[0] || table.rows?.[0];
  if (!headerRow || headerRow.cells.length < 2) return null;

  const bodyRows = table.tBodies.length
    ? Array.from(table.tBodies[0].rows)
    : Array.from(table.rows).slice(1);
  const mobileView = document.createElement("div");
  const tableLabel = table.getAttribute("aria-label") || "血統等級能力";

  mobileView.className = "race-lineage-mobile";
  mobileView.setAttribute("aria-label", `${tableLabel}（手機版）`);

  Array.from(headerRow.cells).slice(1).forEach((headerCell, lineageIndex) => {
    const group = document.createElement("section");
    const heading = document.createElement("h4");
    const list = document.createElement("dl");

    group.className = "race-lineage-mobile__group";
    heading.className = "race-lineage-mobile__heading";
    heading.textContent = headerCell.textContent.trim();
    if (headerCell.dataset.raceChoiceOption) group.dataset.raceChoiceOption = headerCell.dataset.raceChoiceOption;
    list.className = "race-lineage-mobile__list";

    bodyRows.forEach((row) => {
      const levelCell = row.cells[0];
      const abilityCell = row.cells[lineageIndex + 1];
      if (!levelCell || !abilityCell) return;

      const level = document.createElement("dt");
      const ability = document.createElement("dd");

      level.textContent = `${levelCell.textContent.trim()}級`;
      ability.innerHTML = abilityCell.innerHTML;
      list.append(level, ability);
    });

    group.append(heading, list);
    mobileView.appendChild(group);
  });

  return mobileView;
}

function enhanceRaceFeatureTables(container) {
  container.querySelectorAll(".race-lineage-table").forEach((table) => {
    const wrapper = table.closest(".race-feature-table-wrap");
    const mobileView = buildRaceLineageMobileView(table);
    if (!wrapper || !mobileView) return;

    wrapper.classList.add("race-feature-table-wrap--lineage");
    wrapper.appendChild(mobileView);
  });
}

// 選了血統選項後，種族頁只留下該選項（內容檔產生的種族頁在各選項的格子、欄、小節與說明加上 data-race-choice-option）。
function hideUnselectedRaceOptions(container, race) {
  const choiceId = getRaceRules(race)?.choice?.id;
  const selected = choiceId ? document.getElementById(choiceId)?.value || "" : "";
  if (!selected) return;
  container.querySelectorAll("[data-race-choice-option]").forEach(element => { element.hidden = element.dataset.raceChoiceOption !== selected; });
}

function updateRaceFeature() {
  const previousRaceFeat = new Map(getRaceFeatChoiceTraits().map(({ feat }) => [feat.key, document.getElementById(getFeatChoiceId(feat.key))?.value || ""]));
  const value = document.getElementById("race").value;
  const output = document.getElementById("raceFeatures");
  const html = getRaceText(value)?.html;
  // 自訂種族是玩家寫的文字：不把裡面的法術名稱變成連結（特質名稱可能和法術同名）。
  const userRace = window.UserContent?.isUserRaceId?.(value) === true;
  output.innerHTML = html ? (userRace ? html : highlightSpellNamesInClassFeature(html, { skipClickableNames: ["黑暗視覺"] })) : '<div class="race-feature-line">請先選擇種族</div>';
  enhanceRaceFeatureTables(output);
  hideUnselectedRaceOptions(output, value);
  renderRaceFeatChoice(previousRaceFeat);
  // 自訂種族的特質：玩家選的下拉、找不到作品時的說明（user-content.js）。
  window.UserContent?.decorateRaceFeatures?.(output);
  // 掛在這個種族上的選項庫（21.37）：接在特質後面。
  window.UserContent?.appendAttachedLibraries?.(output, "race", value);
  // 角色能力視窗「種族」頁正在看別的種族時，標題下的「選擇／更換」跟著重算（class-features-ui.js）。
  window.renderOriginView?.("race");
}

function syncBackgroundCaption() {
  const select = document.getElementById("background");
  setSheetSelectCaption(select, window.getBackgroundRules?.(select.value)?.name);
}

function updateBackgroundFeature() {
  syncBackgroundCaption();
  renderBackgroundFeatureInto(document.getElementById("backgroundFeatures"), document.getElementById("background").value);
  syncDerivedFeatRows();
  // 角色能力視窗「背景」頁正在看別的背景時，標題下的「選擇／更換」跟著重算（class-features-ui.js）。
  window.renderOriginView?.("background");
}

// 把某個背景的說明畫進 el（角色卡的背景頁；角色能力視窗看別的背景時也用這支畫一份，再改成只有文字的版本）。
function renderBackgroundFeatureInto(el, value) {
  // 自創背景（與找不到的）：玩家寫的文字由 user-content.js 用 DOM 組（不走下面的 innerHTML）。
  if (window.UserContent?.isUserBackgroundId?.(value)) {
    window.UserContent.renderBackgroundFeature(el, value);
    return;
  }

  const bg = getBackgroundRules(value);
  const text = getBackgroundText(value);
  if (!bg || !text) {
    el.innerText = "請先選擇背景";
    return;
  }
  const source = getBackgroundSource(value);

  el.innerHTML =
`<div id="background-ability-guide-target" class="background-guide-block">
     <div hidden><strong>背景：</strong>${formatContentSourceName(bg.name, source)}</div>
     <div><strong>屬性：</strong>${text.abilities}</div>
     <div><strong>專長：</strong>${text.feat}</div>
     <div><strong>技能熟練：</strong>${text.skills}</div>
     <div><strong>工具熟練：</strong>${text.tool}</div>
   </div>

   <div class="background-guide-block background-guide-section">
     <div><strong>裝備：</strong>A、B 二擇一</div>
     <div><strong><button type="button" class="starting-equipment-take" data-starting-equipment="A">(A)</button> </strong>${text.equipmentA}</div>
     <div><strong><button type="button" class="starting-equipment-take" data-starting-equipment="B">(B)</button> </strong>${text.equipmentB}</div>
     <div class="starting-equipment-hint">＊點按 (A) 或 (B) 取得初始裝備或金錢</div>
   </div>

   <div class="background-guide-description">
     ${text.description}
   </div>

   ${getContentSourceNotice(source) ? `<div class="feat-expansion-notice">${getContentSourceNotice(source)}</div>` : ""}`;
}


document.addEventListener("DOMContentLoaded", () => withCharacterUpdateBatch(() => {
  // 魔能祈喚與超魔法選項取自職業內容檔（class-content.generated.js 為 defer 載入，此時才可讀取）。
  loadEldritchInvocationOptions();
  loadMetamagicOptions();
  syncLevelOptions();
  window.ClassOptionMemory?.configure({ isPersistenceBlocked: () => autosaveRestoreBlocked });
  window.SpellManagement?.configure({
    isRestoring: () => autosaveSuspended || autosaveClearing,
    isPersistenceBlocked: () => autosaveRestoreBlocked,
    deferMigrationNotice: () => jsonImportInProgress,
    parseLegacyEntries: parseLegacySpellEntries,
    getSourceEntries: getCurrentSpellSourceEntries,
    onChange: () => withCharacterUpdateBatch(() => {
      syncCurrentSpellSources();
      updateSpellCastingStatsVisibility();
      updateSpellsByClassLevel();
      updatePickedSpellBoxes();
      window.TabletopSpells?.refresh();
      updateClassFeatureChoiceReminder();
      scheduleStructuralSaveAllFields();
    })
  });
  initFeatureChoiceDisclosures();
  renderEldritchInvocations();

  // 初始化顯示
  updateRaceFeature();
  updateBackgroundFeature();
  syncBackgroundChoiceOwner();
  updateHPDisplay(); // ← HP加這行
  updateHitDieLabel();
  updateACDisplay(); // AC顯示
  updateRaceOptionVisibility();
  syncProficiencyUseChecks();
  updateSpeedDisplay();
  updateAutomaticInitiative();
  updatePassivePerceptionDisplay();
  updateArmorInfo();
  updateClassFeature();
  updateEldritchInvocationSectionVisibility();
  updateExpertiseVisibility();
  updateSpellsByClassLevel();
  updateSpellCastingStatsVisibility();
  initializeToolProficiencyCard();
  bindHPDisplayEvents();
  bindEventById("hp", "input", enforceHpInputRange);
  bindEventById("hp", "change", enforceHpInputRange);
  bindSpellNotesEvents();
  bindCoreCharacterEvents();
  bindSkillRankExclusiveEvents();
  bindSkillRankLocks();
  bindSpellCastingStatsEvents();
  bindFeatureSpellHighlightEvents();
  bindCharacterFeatureDialog();
  applyStatTextMaxLengthLimit();

}));
