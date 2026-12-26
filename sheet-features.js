// 職業特性中的法術連結。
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
let preparedSpellCountsPending = false;
let handAttacksPending = false;
let handAttacksForcePending = false;
let equipmentLoadoutPending = false;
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
    if (preparedSpellCountsPending) updatePreparedSpellCounts();
    if (handAttacksPending) {
      const force = handAttacksForcePending;
      handAttacksPending = handAttacksForcePending = false;
      renderHandAttacks({ force });
    }
    // renderHandAttacks 也會重畫裝備摘要，已更新就不再重畫。
    if (equipmentLoadoutPending) updateEquipmentLoadoutSummary();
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

function updateBackgroundFeature({ syncFeats = true } = {}) {
  syncBackgroundCaption();
  renderBackgroundFeatureInto(document.getElementById("backgroundFeatures"), document.getElementById("background").value);
  if (syncFeats) syncDerivedFeatRows();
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
    el.innerText = value ? "這台裝置找不到所選背景，已保留原本的選擇。" : "請先選擇背景";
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


// defer 內容已載入，工作區還沒掛上自創選項或還原存檔。保留原本的 select 與欄位 ID。
function populateCharacterCatalogs() {
  const classes = document.getElementById("class");
  for (const rules of getCharacterClassCatalog()) {
    if (rules.source !== "user") classes.add(new Option(rules.name, rules.id));
  }
  const backgrounds = document.getElementById("background");
  for (const [id, rules] of Object.entries(getAllBackgroundRules())) {
    if (rules.source !== "user") backgrounds.add(new Option(formatContentSourceName(rules.name, rules.source), id));
  }
  const races = document.getElementById("race");
  for (const [id, { name, source, choice }] of Object.entries(getAllRaceRules())) {
    if (source === "user") continue;
    races.add(new Option(formatContentSourceName(name, source), id));
    if (!choice) continue;
    const field = document.getElementById(choice.id);
    field.setAttribute("aria-label", choice.label);
    field.add(new Option("--請選擇" + choice.label + "--", ""));
    for (const option of choice.options) field.add(new Option(option.label, option.value));
  }
}

document.addEventListener("DOMContentLoaded", () => withCharacterUpdateBatch(() => {
  populateCharacterCatalogs();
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
    refreshSavedSpellSourceLabel,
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
  // 選角頁保留房規與匯入會用到的選項和設定。開啟角色會重新導頁，再建立表單與監聽。
  if (window.isWorkspaceHomeRequest) return;
  initFeatureChoiceDisclosures();
  // 指定角色由 applyStateObjectNow 依存檔建立祈喚格數與專長列，省去空白清單的重建。
  const openingCharacter = window.WorkspaceCharacters.getRoute() && !window.demoTour && !location.hash;
  if (!openingCharacter) renderEldritchInvocations();

  // 初始化顯示
  updateRaceFeature();
  updateBackgroundFeature({ syncFeats: !openingCharacter || !!document.getElementById("background").value });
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
