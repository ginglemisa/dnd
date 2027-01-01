// 屬性調整值用有效值（屬性欄的原值加上生效中的魔法物品，character-rules.js 的 getEffectiveAbilityValue）。
// effects 可傳已算好的 getActiveMagicEffects()（荒野形態的跑團畫面傳只含護甲與盾牌的結果）。
function getModifier(statId, effects) {
  return calculateAbilityModifier(getEffectiveAbilityValue(statId, effects) || "10");
}

/** 依等級回傳熟練加值，加上魔法物品（艾恩石精進，getActiveMagicEffects().proficiencyBonus）；effects 同 getModifier。 */
// 熟練加值看總等級（沒選職業時照等級欄，空白當 1 級）。
function getProficiencyBonus(effects = getActiveMagicEffects()) {
  const lvl = getCharacterTotalLevel(null, { withoutClass: true });
  return calculateProficiencyBonus(lvl) + (effects.proficiencyBonus || 0);
}

// 種族的勾選框資源（種族內容檔 kind: checkboxes，例如吐息元素）：container 為包住勾選框的元素，checkbox 為勾選框 ID 前綴。
function getRaceCheckboxResources() {
  return Object.values(getAllRaceRules()).flatMap(rules => rules.traits.flatMap(trait => trait.resource?.kind === "checkboxes" ? [trait.resource] : []));
}

// 數值頁標題列的熟練加值文字：還沒選等級（總等級 0）時是「--」，和等級選單一致。其他計算照舊把空白當 1 級。
function getProficiencyBonusText() {
  return getCharacterTotalLevel(null, { withoutClass: true, blank: 0 }) ? formatSignedValue(getProficiencyBonus()) : "--";
}

// 熟練加值改變時同步：數值頁標題列的數字（只供顯示，不存檔），以及次數等於熟練加值的種族資源。
function syncProficiencyUseChecks() {
  const count = getProficiencyBonus();
  const text = getProficiencyBonusText();
  document.getElementById("proficiency-bonus-value").textContent = text;
  document.getElementById("proficiency-bonus").setAttribute("aria-label", `熟練加值 ${text === "--" ? "未定" : text}，查看等級對照`);
  getRaceCheckboxResources().forEach(({ container: containerId }) => {
    document.querySelectorAll(`#${containerId} input[type='checkbox']`).forEach((checkbox, index) => {
      const isAvailable = index < count;
      checkbox.hidden = !isAvailable;
      checkbox.disabled = !isAvailable;
    });
  });
}

// 計算說明的明細共用工具：rows 為 [{ label, value, text? }]，text 是不帶正負號的顯示文字（例如基礎 8）。
function sumCalculationRows(rows) {
  return rows.reduce((sum, row) => sum + row.value, 0);
}

// 魔法物品加值逐件列出（getActiveMagicEffects().sources）；逐件加總和 total 對不上時（例如只傳了部分效果）併成一行「魔法物品」。
function getMagicBonusRows(effects, readValue, total) {
  const rows = (effects?.sources || []).map(source => ({ label: source.label, value: readValue(source) || 0 })).filter(row => row.value);
  const expected = Number(total) || 0;
  if (sumCalculationRows(rows) === expected) return rows;
  return expected ? [{ label: "魔法物品", value: expected }] : [];
}

// 「熟練加值（5 級）」；魔法物品提高熟練加值時加上物品名稱（艾恩石精進）。
function getProficiencyBonusLabel(effects = getActiveMagicEffects()) {
  const level = getCharacterTotalLevel(null, { withoutClass: true });
  const items = (effects?.sources || []).filter(source => source.proficiencyBonus).map(source => source.label);
  return `熟練加值（${level} 級${items.length ? `，含${items.join("、")}` : ""}）`;
}

// 施法調整、豁免難度、命中加值的明細；沒選施法屬性時為 null。
// abilityOverride：另一個施法屬性（給予法術的來源自己的施法屬性，跑團另算 DC 與攻擊；tabletop-spells.js）。
function getSpellCastingBreakdown(abilityOverride = "", { sources, classId = "", effects } = {}) {
  const ability = abilityOverride || document.getElementById("spellcasting-ability")?.value;
  if (!ability) return null;
  effects ??= getActiveMagicEffects();
  const modifier = getModifier(ability, effects);
  const proficiency = { label: getProficiencyBonusLabel(effects), value: getProficiencyBonus(effects) };
  const abilityRow = { label: `${CharacterAbilityLabels[ability] || ""}調整值（施法屬性）`, value: modifier };
  // 魔法物品的加值只在自動計算開啟時算進去，關閉時比照 AC，玩家自己填的數字不動。
  const magic = isAutomaticKeyStatsEnabled() ? effects : { spellAttack: 0, spellSaveDc: 0, sources: [] };
  // 效果來源的法術加值（第 7 步）：同魔法物品，只在自動計算開啟時算。
  const spellBonuses = (window.getActiveEffectSpellBonuses?.(sources) || [])
    .filter(item => (!item.classId || item.classId === classId) && (item.state || isAutomaticKeyStatsEnabled()));
  const effectRows = part => spellBonuses.filter(item => item[part]).map(item => ({ label: window.formatEffectBonusLabel(item), value: item[part] }));
  const saveDcRows = [{ label: "基礎", value: 8, text: "8" }, proficiency, abilityRow,
    ...getMagicBonusRows(magic, source => source.spellSaveDc, magic.spellSaveDc), ...effectRows("dc")];
  const attackRows = [proficiency, abilityRow, ...getMagicBonusRows(magic, source => source.spellAttack, magic.spellAttack), ...effectRows("attack")];
  return {
    modifier,
    saveDc: { total: sumCalculationRows(saveDcRows), rows: saveDcRows },
    attack: { total: sumCalculationRows(attackRows), rows: attackRows }
  };
}

// 施法調整、豁免難度、命中加值的計算結果，順序同 AUTOMATIC_SPELL_STAT_IDS；沒選施法屬性時都是空白。
function getNextSpellCastingTexts() {
  const breakdown = getSpellCastingBreakdown();
  if (!breakdown) return ["", "", ""];
  return [formatSignedValue(breakdown.modifier), String(breakdown.saveDc.total), formatSignedValue(breakdown.attack.total)];
}

// 自動計算關閉時比照 HP、AC 與技能，不覆蓋玩家填的數字（包括重新整理與載入時），只更新武器攻擊。
function updatePrimarySpellCastingStats() {
  const inputs = AUTOMATIC_SPELL_STAT_IDS.map(id => document.getElementById(id));
  if (inputs.some(input => !input)) return;
  if (isAutomaticKeyStatsEnabled()) getNextSpellCastingTexts().forEach((text, index) => { inputs[index].value = text; });
  if (typeof populateHandAttacks === "function") populateHandAttacks();
}

function updateSpellCastingStats() {
  updatePrimarySpellCastingStats();
  // 兼職職業那幾列的數字一律照算（C6）。
  if (typeof updateSpellCastingClassRows === "function") updateSpellCastingClassRows();
}

// 魔法物品的法術加值：有加值才重算。載入後的完整重算在 finishDerivedChecksLoad，由關轉開的確認與重算在 handleAutomaticKeyStatsToggle。
function refreshMagicSpellCastingStats() {
  if (!isAutomaticKeyStatsEnabled()) return;
  const magic = getActiveMagicEffects();
  // 效果來源的法術加值（第 7 步）也算「有加值」。
  if (magic.spellAttack || magic.spellSaveDc || (window.getActiveEffectSpellBonuses?.() || []).length) updateSpellCastingStats();
}

function bindSpellCastingStatsEvents() {
  const container = document.getElementById("race-casting-choices");
  for (const [race, rules] of Object.entries(getAllRaceRules())) {
    if (!rules.castAbilityChoices) continue;
    const label = document.createElement("label");
    label.hidden = true;
    const select = document.createElement("select");
    select.id = raceCastingFieldId(race);
    select.setAttribute("data-character-field", "");
    select.add(new Option("沿用角色卡", ""));
    rules.castAbilityChoices.forEach(id => select.add(new Option(CharacterAbilityLabels[id], id)));
    label.append(`${rules.name}施法屬性`, select);
    container.append(label);
    select.addEventListener("change", () => {
      syncOriginAndSubclassDerivedSpellRows();
      updateRaceCastingChoice();
    });
  }
  bindEventById("spellcasting-ability", "change", updateSpellCastingStats);
  [...SAVE_ABILITY_IDS, "level"].forEach(id => {
    bindEventById(id, id === "level" ? "change" : "input", updateSpellCastingStats);
  });
}

// 具施法能力（規劃稿決定 23）：職業或子職會施法（classEntries）、背景或專長列的魔法學徒、會魔法的種族、給予法術；法術自行管理時一律算。
function hasSpellcastingCapability() {
  if (window.SpellManagement?.isManual()) return true;
  const backgroundValue = document.getElementById("background")?.value || "";
  const raceValue = document.getElementById("race")?.value || "";
  return hasSpellcastingCapabilityForSelections({
    classEntries: getCharacterClassEntries(),
    background: backgroundValue,
    race: raceValue,
    hasMagicInitiate: hasMagicInitiateFeatSelected(),
    hasGrantedSpells: window.UserContent?.hasActiveGrantedSpellSource?.() === true
  });
}

// 法術頁施法能力的第一列（#spellcasting-ability 那四格）要不要出現（兼職 C6 的 A2）：起始職業會施法、或專長／種族／給予法術用得到時要；
// 開了兼職、起始職業不會施法、只有兼職的職業會施法時，這一列叫「其他來源」，用不到就收起（兼職職業各自一列）。
function isPrimarySpellcastingRowNeeded() {
  if (window.SpellManagement?.isManual()) return true;
  const entries = getCharacterClassEntries();
  if (!window.isCharacterMulticlassEnabled?.() || entries.length < 2) return true;
  return hasSpellcastingCapabilityForSelections({
    // 兼職有自己的施法列時才排除。只靠特性施法的兼職仍用「其他來源」。
    classEntries: entries.filter((entry, index) => !index || (!entry.missing && getClassEntrySpellcasting(entry) === "none")),
    background: document.getElementById("background")?.value || "",
    race: document.getElementById("race")?.value || "",
    hasMagicInitiate: hasMagicInitiateFeatSelected(),
    hasGrantedSpells: window.UserContent?.hasActiveGrantedSpellSource?.() === true
  });
}

// 角色選的自創子職找不到（職業本身不會施法），而且存著玩家準備的法術：那個子職可能是會施法的（成為施法者，B2）。
function isMissingUserSubclassWithSpells() {
  const entry = window.getCharacterStartingClassEntry?.(null, { blank: 0 });
  const value = document.getElementById("subclass")?.value || "";
  const progression = entry ? getClassRules(entry.classId)?.spellcasting : "";
  if (!entry || entry.subclassId || !value.startsWith("user-sc-") || (progression && progression !== "none")) return false;
  return (window.SpellManagement?.getPlayerEntries?.() || []).length > 0;
}

function updateSpellCastingStatsVisibility() {
  const canCast = hasSpellcastingCapability();
  const castingStats = document.getElementById("spell-casting-stats-wrap");
  const spellTab = document.getElementById("tab-spells");
  const spellTabButton = document.getElementById("spells-tab-button");
  const capabilityMessage = document.getElementById("no-spellcasting-capability-message");

  // 一般模式保留法術頁供規則查閱；跑團模式則依施法能力與專注紀錄決定是否顯示。
  if (spellTab) spellTab.style.display = "";
  if (spellTabButton) spellTabButton.style.display = "";
  if (capabilityMessage) {
    capabilityMessage.hidden = canCast;
    // 找不到角色選的自創子職、而且角色存著準備的法術時（成為施法者，B2）換成說明原因的一句。
    if (!capabilityMessage.dataset.defaultText) capabilityMessage.dataset.defaultText = capabilityMessage.textContent;
    const missing = !canCast && isMissingUserSubclassWithSpells();
    const kept = missing ? (window.SpellManagement?.getPlayerEntries?.() || []).length : 0;
    capabilityMessage.textContent = missing
      ? `這個裝置的資料庫裡找不到角色選的自創子職，因此角色目前無法施法。已準備的 ${kept} 個法術會保留，將這個子職加入資料庫後即可恢復；也可以在「準備法術」查看或取消。`
      : capabilityMessage.dataset.defaultText;
    capabilityMessage.classList.toggle("user-subclass-missing", missing);
  }
  if (castingStats) castingStats.hidden = !canCast || !isPrimarySpellcastingRowNeeded();
  if (typeof updateSpellCastingClassRows === "function") updateSpellCastingClassRows();
  updateSpellOverviewManagementVisibility();
  // 「準備法術」是否需要施法屬性與此欄位顯示同步。
  updatePreparedSpellCounts();
  window.TabletopMode?.syncSpellPanelAvailability?.();
}

const SAVE_ABILITY_IDS = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);

function isAbilityScoreBlank(ability) {
  return !String(document.getElementById(ability)?.value ?? "").trim();
}

function writeDerivedCheckValue(input, value) {
  if (input && input.value !== value) input.value = value;
}

// 豁免的明細：屬性調整值、熟練加值（有熟練時）、魔法物品。守護靈氣的豁免加值只在跑團模式顯示（失能時移除），角色卡保留一般數值。
function getSaveBreakdown(ability, proficient, effects = getActiveMagicEffects(), sources, abilityScore = null) {
  const rows = [{ label: `${CharacterAbilityLabels[ability] || ""}調整值`, value: getModifier(ability, effects) }];
  if (proficient) rows.push({ label: getProficiencyBonusLabel(effects), value: getProficiencyBonus(effects) });
  rows.push(...getMagicBonusRows(effects, source => source.saves, effects.saves));
  // 效果來源的豁免加值（第 7 步）：全部豁免或指定的豁免。
  rows.push(...getEffectCheckRows("saveBonus", "saves", ability, effects, sources, abilityScore));
  return { total: sumCalculationRows(rows), rows };
}

// 效果來源的豁免、檢定、先攻加值（第 7 步）的明細行：「守誓之心（子職・魅力調整值）」。target 省略時只算範圍是全部的（先攻的所有屬性檢定）。
function getEffectCheckRows(key, targetKey, target, effects = getActiveMagicEffects(), sources, abilityScore = null) {
  return (window.getActiveEffectTargetedBonuses?.(key, targetKey, target, getEffectBonusContext(effects, abilityScore), sources) || [])
    .filter(item => item.value).map(item => ({ label: window.formatEffectBonusLabel(item), value: item.value }));
}

function getSaveTotal(ability, proficient, effects = getActiveMagicEffects(), sources, abilityScore) {
  return getSaveBreakdown(ability, proficient, effects, sources, abilityScore).total;
}

function getNextSaveText(ability) {
  if (isAbilityScoreBlank(ability)) return "";
  return formatSignedValue(getSaveTotal(ability, document.getElementById("prof-" + ability)?.checked === true));
}

function writeSaveValues() {
  SAVE_ABILITY_IDS.forEach(ability => writeDerivedCheckValue(document.getElementById("save-" + ability), getNextSaveText(ability)));
}

function fillSaves() {
  writeSaveValues();
}

// 快速創角與從未計算過的舊角色，套用起始職業與已取得的額外熟練。
function applyClassSaveProficiencies() {
  // 豁免熟練只有起始職業給（兼職加入的職業不給）。
  const selectedClass = getCharacterStartingClassEntry()?.classId || "";
  if (!selectedClass) return;
  const proficient = new Set(getClassSaveProficiencies(selectedClass));
  const granted = getUserContentSaves();
  SAVE_ABILITY_IDS.forEach(ability => {
    const checkbox = document.getElementById("prof-" + ability);
    if (checkbox) checkbox.checked = proficient.has(ability) || granted.has(ability);
    if (granted.has(ability) && !proficient.has(ability)) userTickedSaves.add(ability);
  });
  saveProficiencyClass = selectedClass;
}

// 直接換職業時保留玩家和自訂內容額外勾選的豁免熟練；改回「待選」時清除六項勾選。
function syncClassSaveProficiencies() {
  if (!derivedChecksReady || characterStateLoadDepth) return;
  const selectedClass = getCharacterStartingClassEntry()?.classId || "";
  if (selectedClass === saveProficiencyClass) return;
  const savesToClear = selectedClass
    ? getClassSaveProficiencies(saveProficiencyClass).filter(ability => !userGrantedSaves.has(ability))
    : SAVE_ABILITY_IDS;
  if (!selectedClass) userTickedSaves.clear();
  savesToClear.forEach(ability => {
    const checkbox = document.getElementById("prof-" + ability);
    if (checkbox) checkbox.checked = false;
  });
  getClassSaveProficiencies(selectedClass).forEach(ability => {
    const checkbox = document.getElementById("prof-" + ability);
    if (checkbox) checkbox.checked = true;
  });
  saveProficiencyClass = selectedClass;
}

// 職業特性與自訂內容給的豁免熟練：來源出現時勾上、來源消失時取消。
// 只取消程式勾上的（userTickedSaves，存在角色資料）：來源出現前玩家已經勾著的、職業也給的都不動；玩家自己點過那一格後也不再算程式勾的。
// 載入時記下目前來源，只對自動計算的角色補齊職業特性給予的熟練（finishDerivedChecksLoad）。
function hasAllClassSaves(sources = window.getActiveClassGrants?.() || []) {
  return sources.some(item => item.grants.allSaves);
}
function getClassFeatureSaves({ external, syncChoices = false } = {}) {
  const sources = window.getActiveClassGrants?.() || [];
  const saves = new Set(hasAllClassSaves(sources) ? SAVE_ABILITY_IDS : sources.flatMap(({ grants }) => grants.saves || []));
  for (const source of sources) {
    const select = source.feature?.select;
    if (source.option || !select?.fallbackSave) continue;
    // 只把其他來源與玩家原本的勾選算成既有熟練，避免讀檔後把本身的授予當成第二項。
    const primary = select.fallbackSave;
    const starting = getCharacterStartingClassEntry()?.classId || "";
    const known = getClassSaveProficiencies(starting).includes(primary)
      || sources.some(other => other !== source && (other.grants.allSaves || other.grants.saves?.includes(primary)))
      || (external || window.getActiveEffectSummary?.()?.saves || []).includes(primary)
      || (saveProficiencyClass === starting && !userTickedSaves.has(primary) && document.getElementById("prof-" + primary)?.checked);
    const control = document.getElementById(select.id);
    const card = control?.closest(".feature-choice-card");
    if (syncChoices && card) card.hidden = !known;
    if (!known) continue;
    const owner = getClassOptionRules().availability.get(select.id)?.className;
    const value = window.getCharacterClassOptionValue?.(owner, select.id);
    if (select.choices.some(choice => choice.value === value)) saves.add(value);
  }
  return saves;
}

function getUserContentSaves() {
  const external = window.getActiveEffectSummary?.()?.saves || [];
  return new Set([...getClassFeatureSaves({ external, syncChoices: true }), ...external]);
}
const USER_TICKED_SAVES_STATE_KEY = "__userGrantedSaves";
// 自訂子職能力（之後種族特質）玩家選的值：{ 能力 ID: { saves|languages|resistances|advantage|mastery: [值…] } }（user-content.js）。
const USER_CONTENT_PICKS_STATE_KEY = "__userContentPicks";
// 自訂魔能祈喚、超魔法（4d）勾的作品 ID：{ invocations?: [...], metamagic?: [...] }，職業頁的勾選框只是鏡像。
const USER_CLASS_OPTIONS_STATE_KEY = "__userClassOptions";

function syncUserGrantedSaves() {
  if (!derivedChecksReady || characterStateLoadDepth) return;
  const next = getUserContentSaves();
  const classSaves = new Set(getClassSaveProficiencies(getCharacterStartingClassEntry()?.classId || ""));
  let changed = false;
  userGrantedSaves.forEach(ability => {
    if (next.has(ability) || !userTickedSaves.has(ability)) return;
    userTickedSaves.delete(ability);
    const checkbox = document.getElementById("prof-" + ability);
    if (!checkbox?.checked || classSaves.has(ability)) return;
    checkbox.checked = false;
    changed = true;
  });
  next.forEach(ability => {
    if (userGrantedSaves.has(ability)) return;
    const checkbox = document.getElementById("prof-" + ability);
    if (!checkbox || checkbox.checked) return;
    checkbox.checked = true;
    userTickedSaves.add(ability);
    changed = true;
  });
  userGrantedSaves = next;
  if (changed) {
    window.syncUserFeatChoiceExclusion?.();
    refreshDerivedChecks();
    scheduleSaveAllFields();
  }
}

// 玩家自己點了豁免熟練勾選框：那一格不再算程式勾的。
document.addEventListener("change", event => {
  const match = /^prof-(str|dex|con|int|wis|cha)$/u.exec(event.target?.id || "");
  if (match && event.isTrusted) userTickedSaves.delete(match[1]);
  if (match) window.syncUserFeatChoiceExclusion?.();
}, true);

// 職業選擇值等兼職的 options.values 同步後再讀。
document.addEventListener("change", event => {
  const id = event.target?.id;
  if (!id || !getClassOptionRules().selects.some(item => item.fallbackSave && (id === item.id || id === "prof-" + item.fallbackSave))) return;
  syncUserGrantedSaves();
  updateClassFeatureChoiceReminder();
});

function enforceSkillRankExclusivity(changedInput) {
  const skill = changedInput?.dataset?.skillRank;
  if (!skill || !changedInput.checked) return;

  const profInput = document.getElementById("prof-" + skill);
  const expInput = document.getElementById("exp-" + skill);

  if (changedInput.id.startsWith("prof-")) {
    if (expInput) expInput.checked = false;
  } else if (changedInput.id.startsWith("exp-")) {
    if (profInput) profInput.checked = false;
  }
}

function bindSkillRankExclusiveEvents() {
  document.querySelectorAll("input[data-skill-rank]").forEach(el => {
    el.addEventListener("change", event => {
      enforceSkillRankExclusivity(el);
      if (event.isTrusted && el.checked && el.id.startsWith("prof-")) releaseBackgroundSkillGrant(el.dataset.skillRank);
      if (el.dataset.skillRank === "察覺") updatePassivePerceptionDisplay();
    });
  });
  bindEventById("skill-察覺", "input", updatePassivePerceptionDisplay);
}

// 技能頁豁免與技能的熟練鎖：本機裝置偏好，不進角色存檔。鎖住時擋掉點擊（含 label 與空白鍵），
// 程式直接改 checked（快速創角、背景帶入）不受影響。
// 自動計算關閉時同一個鎖也鎖住該區的數字（唯讀，外觀不變）與「填入計算值」；程式寫入數字照常。
const SKILL_RANK_LOCKS = Object.freeze({
  saves: { key: "dnd.saveRanksLocked.v1", section: "save-section", inputs: ".save-name input[type=\"checkbox\"]", values: ".save-pair input[type=\"text\"]" },
  skills: { key: "dnd.skillRanksLocked.v1", section: "skill-bonus-section", inputs: "input[data-skill-rank]", values: ".skill-cell input[type=\"text\"]" }
});

function bindSkillRankLocks() {
  Object.entries(SKILL_RANK_LOCKS).forEach(([name, lock]) => {
    const section = document.getElementById(lock.section);
    const button = section?.querySelector(`.skill-rank-lock[data-rank-lock="${name}"]`);
    if (!section || !button) return;
    const apply = locked => {
      button.setAttribute("aria-pressed", String(locked));
      section.classList.toggle("is-rank-locked", locked);
      syncDerivedCheckReadOnly();
      // 上一行會解開唯讀；分享模式的鎖定照舊。
      window.ShareReadonly?.apply();
    };
    apply(window.dndStorage.getItem(lock.key) === "true");
    button.addEventListener("click", () => {
      const locked = button.getAttribute("aria-pressed") !== "true";
      apply(locked);
      window.dndStorage.setItem(lock.key, String(locked));
    });
    button.addEventListener("animationend", () => button.classList.remove("is-nudged"));
    section.addEventListener("click", event => {
      if (!section.classList.contains("is-rank-locked")) return;
      const target = event.target;
      const rankClick = target.matches?.(lock.inputs);
      // 數字與「填入計算值」只在自動計算關閉時才改得動；開著時點數字是看計算說明，不攔。
      const valueClick = !isAutomaticKeyStatsEnabled() && (target.matches?.(lock.values) || target.closest?.(".skill-calc-button"));
      if (!rankClick && !valueClick) return;
      event.preventDefault();
      // 「填入計算值」是行內 onclick：在捕獲階段攔下，事件不往下傳。
      if (!rankClick) event.stopPropagation();
      button.classList.remove("is-nudged");
      void button.offsetWidth;
      button.classList.add("is-nudged");
    }, true);
  });
}

function applyStatTextMaxLengthLimit() {
  document.querySelectorAll('#tab-skills .save-pair input[type="text"], #tab-skills .skill-cell input[type="text"], #spell-adjustment, #spell-attack-bonus').forEach(input => {
    input.setAttribute("maxlength", "4");
  });
}

// 被動察覺只套用已確定的淨優劣勢。擲前才知道的情境（如仰賴視覺）由 DM 判斷。
function getPassivePerceptionBreakdown(perception, mark) {
  if (mark === undefined) {
    const { advantages, disadvantages } = getRollSourceMaps(getActiveMagicEffects(), { request: { d20Kind: "check" } });
    mark = combineRollModes(advantages, disadvantages).察覺;
  }
  const rows = [{ label: "基礎", value: 10, text: "10" }, { label: "察覺技能", value: perception }];
  if (mark) rows.push({ label: mark.mode === "advantage" ? "察覺優勢" : "察覺劣勢", value: mark.mode === "advantage" ? 5 : -5 });
  return { total: sumCalculationRows(rows), rows };
}

function updatePassivePerceptionDisplay() {
  const perceptionRaw = String(document.getElementById("skill-察覺")?.value ?? "").trim();
  const passivePerception = document.getElementById("passive-perception");
  if (!passivePerception || !isAutomaticKeyStatsEnabled()) return;
  passivePerception.value = perceptionRaw ? String(getPassivePerceptionBreakdown(parseSignedValue(perceptionRaw)).total) : "";
}

// 技能限定的加值只套用該技能。屬性限定的加值看本次檢定使用的屬性，不改動原本的屬性調整值。
function getClassCheckBonuses(effects = getActiveMagicEffects()) {
  return getActiveClassGrants().flatMap(({ feature, option, grants }) => {
    const rule = grants.checkBonus;
    return rule ? [{ label: option?.name || feature.name, skills: rule.skills, checks: rule.checks,
      value: Math.max(rule.min, getModifier(rule.ability, effects)) }] : [];
  });
}

function getClassAbilityCheckBonus(ability, effects, bonuses = getClassCheckBonuses(effects)) {
  const rows = bonuses.filter(row => row.checks === ability);
  return { rows, total: sumCalculationRows(rows) };
}

// 先攻的計算值；敏捷空白或無法判讀時為 null。effects 同 getModifier。
// 魔法物品的所有屬性檢定加值（幸運石，effects.checks）也加在先攻（使用者決定）；角色卡、跑團與 PDF 都讀這個值。
function getInitiativeTotal(effects = getActiveMagicEffects(), sources, abilityScore) {
  return getInitiativeBreakdown(effects, sources, abilityScore)?.total ?? null;
}

// 先攻的明細：敏捷調整值、魔法物品的所有檢定加值、效果來源的先攻加值（警覺的熟練加值寫在專長內容檔）與所有屬性檢定加值；
// 敏捷空白或無法判讀時為 null。萬事通只加在技能檢定（SRD；使用者 2026-11-30 決定），先攻不加。
function getInitiativeBreakdown(effects = getActiveMagicEffects(), sources, abilityScore = null) {
  const dexScore = Number.parseInt(getEffectiveAbilityValue("dex", effects), 10);
  if (!Number.isFinite(dexScore) && !sources) return null;
  const rows = [{ label: "敏捷調整值", value: calculateAbilityModifier(Number.isFinite(dexScore) ? dexScore : 10) }];
  rows.push(...getMagicBonusRows(effects, source => source.checks, effects.checks));
  rows.push(...getClassAbilityCheckBonus("dex", effects).rows);
  // 魔法物品的先攻加值（自訂物品的奇物，第 7c 步）。
  rows.push(...getMagicBonusRows(effects, source => source.initiative, effects.initiative));
  // 效果來源的先攻加值與「所有屬性檢定」的檢定加值（第 7 步）。
  rows.push(...getEffectCheckRows("initiativeBonus", "", undefined, effects, sources, abilityScore),
    ...getEffectCheckRows("checkBonus", "skills", undefined, effects, sources, abilityScore));
  return { total: sumCalculationRows(rows), rows };
}

function updateAutomaticInitiative() {
  const initiative = document.getElementById("initiative-input");
  if (!initiative || !isAutomaticKeyStatsEnabled()) return;
  const total = getInitiativeTotal();
  initiative.value = total === null ? "" : formatSignedValue(total);
}

// 技能檢定的計算值（Map：技能 → 數字）。effects 同 getModifier；魔法物品的技能加值（skills）與所有檢定加值（checks）也加在這裡。
function getSkillTotals(effects = getActiveMagicEffects(), sources, abilityScore, onlySkill) {
  return new Map([...getSkillBreakdowns(effects, sources, abilityScore, onlySkill)].map(([skill, breakdown]) => [skill, breakdown.total]));
}

// 技能檢定的明細（Map：技能 → { total, rows }）：屬性調整值、熟練或專精、萬事通、職業選項的檢定加值、魔法物品。
function getSkillBreakdowns(effects = getActiveMagicEffects(), sources, abilityScore = null, onlySkill = "") {
  const skillMap = CharacterSkillAbilities;
  const breakdowns = new Map();

  // 萬事通看吟遊詩人的職業等級（不是吟遊詩人時 0）。
  const bardLevel = getCharacterClassLevel("bard");
  const proficiencyBonus = getProficiencyBonus(effects);
  const proficiencyLabel = getProficiencyBonusLabel(effects);
  const skillCheckBonuses = getClassCheckBonuses(effects);

  for (const skill of onlySkill ? [onlySkill] : Object.keys(skillMap)) {
    const ab = skillMap[skill];
    const profInput = document.getElementById("prof-" + skill);
    const expInput = document.getElementById("exp-" + skill);
    const input = document.getElementById("skill-" + skill);
    if (!input || !profInput || !expInput) continue;

    const rows = [{ label: `${CharacterAbilityLabels[ab] || ""}調整值`, value: getModifier(ab, effects) }];
    const hasStateRank = key => sources?.some(entry => entry.state && entry.effects?.[key]?.includes(skill));
    const expert = expInput.checked || hasStateRank("expertise");
    const proficient = profInput.checked || hasStateRank("skills");
    if (expert) rows.push({ label: "專精（熟練加值 ×2）", value: proficiencyBonus * 2 });
    else if (proficient) rows.push({ label: proficiencyLabel, value: proficiencyBonus });
    // 萬事通（SRD）：沒有熟練、也沒有因為其他原因加上熟練加值（效果來源的「檢定＋熟練加值」）的技能檢定才加。
    const jackOfAllTradesBonus = getJackOfAllTradesBonus(
      "bard", bardLevel, proficient || expert || window.isProficiencyEffectBonus?.("checkBonus", "skills", skill, sources) === true, proficiencyBonus
    );
    if (jackOfAllTradesBonus) rows.push({ label: "萬事通（熟練加值的一半）", value: jackOfAllTradesBonus });
    skillCheckBonuses.filter(item => item.checks === ab || item.skills?.includes(skill)).forEach(item => rows.push({ label: item.label, value: item.value }));
    rows.push(...getMagicBonusRows(effects, source => source.skills?.[skill], effects.skills?.[skill]));
    rows.push(...getMagicBonusRows(effects, source => source.checks, effects.checks));
    // 效果來源的檢定加值（第 7 步）：所有屬性檢定或指定的技能。
    rows.push(...getEffectCheckRows("checkBonus", "skills", skill, effects, sources, abilityScore));
    breakdowns.set(skill, { total: sumCalculationRows(rows), rows });
  }
  return breakdowns;
}

// 技能（skill-*）、豁免（save-*）與先攻（initiative-input）的計算值；不是這三種或屬性空白時為 null。
// 跑團的荒野形態以 effects 傳只含穿戴中護甲與盾牌的結果，比較兩者就是其他魔法物品加上的部分（tabletop-mode.js）。
function getDerivedCheckTotal(id, effects = getActiveMagicEffects(), sources, abilityScore) {
  if (/^save-(str|dex|con|int|wis|cha)$/.test(id)) {
    const ability = id.slice(5);
    return !sources && isAbilityScoreBlank(ability) ? null : getSaveTotal(ability, document.getElementById("prof-" + ability)?.checked === true, effects, sources, abilityScore);
  }
  if (id.startsWith("skill-")) {
    const skill = id.slice(6);
    return Object.hasOwn(CharacterSkillAbilities, skill) && (sources || !isAbilityScoreBlank(CharacterSkillAbilities[skill]))
      ? getSkillTotals(effects, sources, abilityScore, skill).get(skill) ?? null : null;
  }
  if (id === "initiative-input") return getInitiativeTotal(effects, sources, abilityScore);
  return null;
}

// 計算浮層與計算說明視窗的內容（rule-tips.js 在點擊或按 Enter 時呼叫，格式見該檔「計算浮層與計算說明視窗」）。
// 數字欄標 data-calculation；欄位空白、自動計算關閉或跑團模式時回傳 null。武器命中、傷害看武器攻擊自己的 AUTO 開關。
// 不是輸入框的顯示（裝備頁「目前 AC」）用 data-calculation-field 指向真正的數字欄，空白與否看那一欄。
function getCalculationTip(trigger) {
  const type = trigger?.dataset?.calculation;
  // 熟練加值一直是自動算的，也不是輸入框：自動計算關閉、還沒選等級時都可以看對照表。
  if (type === "proficiency-bonus") return getProficiencyBonusTip();
  const field = trigger?.dataset?.calculationField ? document.getElementById(trigger.dataset.calculationField) : trigger;
  if (!type || !String(field?.value ?? "").trim()) return null;
  // 兼職的總等級（C2）：不是自動計算的數字，自動計算關閉時也可以看。
  if (type === "total-level") return window.MulticlassUI?.getTotalLevelTip?.() || null;
  if (type === "attack-hit" || type === "attack-damage") return getAttackCalculationTip(trigger);
  if (!isAutomaticKeyStatsEnabled() || document.documentElement.dataset.viewMode === "tabletop") return null;
  if (type === "max-hp") return getMaxHpCalculationTip();
  if (type === "ac") return getArmorClassCalculationTip();
  if (type === "speed") return getSpeedCalculationTip();
  if (type === "passive-perception") {
    const perception = parseSignedValue(document.getElementById("skill-察覺")?.value);
    return buildCalculationPopupTip("被動察覺計算", getPassivePerceptionBreakdown(perception), String);
  }
  if (type === "initiative") return buildCalculationPopupTip("先攻計算", getInitiativeBreakdown());
  if (type === "save") {
    const ability = trigger.id.slice(5);
    if (!Object.hasOwn(CharacterAbilityLabels, ability) || isAbilityScoreBlank(ability)) return null;
    return buildCalculationPopupTip(`${CharacterAbilityLabels[ability]}豁免計算`,
      getSaveBreakdown(ability, document.getElementById("prof-" + ability)?.checked === true));
  }
  if (type === "skill") {
    const skill = trigger.id.slice(6);
    if (!Object.hasOwn(CharacterSkillAbilities, skill) || isAbilityScoreBlank(CharacterSkillAbilities[skill])) return null;
    return buildCalculationPopupTip(`${skill}計算`, getSkillBreakdowns().get(skill));
  }
  // 兼職職業那一列（C6，sheet-spells.js 的 updateSpellCastingClassRows）：用那一列的施法屬性；沒選時沒有浮層。
  const classRow = trigger.closest?.(".spell-casting-stats--class");
  if (classRow && !trigger.dataset.spellAbility) return null;
  const spellAbility = classRow ? trigger.dataset.spellAbility : "";
  if (type === "spell-save-dc") return buildCalculationPopupTip("法術豁免難度計算", getSpellCastingBreakdown(spellAbility)?.saveDc, String);
  if (type === "spell-attack") return buildCalculationPopupTip("法術命中計算", getSpellCastingBreakdown(spellAbility)?.attack);
  return null;
}

// 裝備頁「目前 AC」不是輸入框：可以看計算說明時才當成按鈕（可聚焦、讀屏念出用途），否則維持一般文字。
function syncEquipmentAcCalculationTrigger() {
  const trigger = document.getElementById("equipment-current-ac-value");
  if (!trigger) return;
  const value = document.getElementById("ac-display")?.value?.trim() || "";
  if (isAutomaticKeyStatsEnabled() && value) {
    trigger.tabIndex = 0;
    trigger.setAttribute("role", "button");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-label", `目前 AC ${value}，查看計算`);
  } else {
    ["tabindex", "role", "aria-haspopup", "aria-label"].forEach(name => trigger.removeAttribute(name));
  }
}

// 熟練加值的浮層：總等級與熟練加值的對照，魔法物品（艾恩石精進）另列一行，最後是目前的結果。
function getProficiencyBonusTip() {
  const level = getCharacterTotalLevel(null, { withoutClass: true, blank: 0 });
  const effects = getActiveMagicEffects();
  const items = level ? getMagicBonusRows(effects, source => source.proficiencyBonus, effects.proficiencyBonus) : [];
  return {
    kind: "popup",
    title: "熟練加值計算",
    summary: "做你熟練的事情時，可以加上的數值，隨總等級提升。",
    rows: [
      { label: "角色總等級", value: "熟練加值" },
      ...[1, 5, 9, 13, 17].map(from => ({ label: `Level ${from}~${from + 3}`, value: formatSigned(calculateProficiencyBonus(from)) })),
      ...items.map(row => ({ label: row.label, value: formatSigned(row.value) }))
    ],
    total: { label: level ? `結果（${level} 級）` : "結果", value: getProficiencyBonusText() }
  };
}

function buildCalculationPopupTip(title, breakdown, formatTotal = formatSignedValue) {
  if (!breakdown) return null;
  return {
    kind: "popup",
    title,
    rows: breakdown.rows.map(row => ({ label: row.label, value: row.text ?? formatSigned(row.value) })),
    total: { label: "結果", value: formatTotal(breakdown.total) }
  };
}

function getMaxHpCalculationTip() {
  const options = getMaxHpCalculationOptions();
  const breakdown = getCharacterMaxHpBreakdown(options);
  const className = document.getElementById("class")?.selectedOptions[0]?.textContent.trim() || "";
  const constitutionModifier = calculateAbilityModifier(options.constitutionScore);
  const constitutionText = `體質 ${options.constitutionScore}（調整值 ${formatSigned(constitutionModifier)}）`;
  // 兼職（C5）：兩個以上職業時列出各職業的等級；待選與這台裝置找不到的職業沒有生命骰，不算進最大 HP（另寫一句）。
  if (breakdown.classes.length > 1) {
    const uncounted = (window.getCharacterMulticlassState?.()?.classes || [])
      .filter(item => !item?.classId || !window.getClassRules?.(item.classId))
      .reduce((sum, item) => sum + (Number.parseInt(item?.level, 10) || 0), 0);
    return {
      kind: "dialog",
      title: "最大 HP",
      summary: `${breakdown.classes.map(entry => `${entry.name} ${entry.level} 級`).join("／")}（總等級 ${breakdown.level}），${constitutionText}`,
      rows: breakdown.rows.map(row => ({ ...row, value: String(row.value) })),
      total: { label: "最大 HP", value: String(breakdown.total) },
      notes: ["升級時也可以改用擲骰：擲升級那個職業的生命骰，再加體質調整值。\n若採用此規則，請到選單的「設定」關閉「自動計算」。",
        ...(uncounted ? [`有 ${uncounted} 級屬於還沒選職業或這個裝置找不到的職業，它們沒有生命骰，所以不算進最大 HP。`] : [])]
    };
  }
  return {
    kind: "dialog",
    title: "最大 HP",
    summary: `${className} ${breakdown.level} 級，生命骰 D${breakdown.hitDie}，${constitutionText}`,
    rows: breakdown.rows.map(row => ({ ...row, value: String(row.value) })),
    total: { label: "最大 HP", value: String(breakdown.total) },
    notes: [`升級時也可以改用擲骰（d${breakdown.hitDie} + 體質調整值）。\n若採用此規則，請到選單的「設定」關閉「自動計算」。`]
  };
}

function getArmorClassCalculationTip() {
  const breakdown = getArmorClassBreakdown(getArmorClassCalculationOptions());
  if (!breakdown) return null;
  return {
    kind: "dialog",
    title: "AC",
    summary: breakdown.summary,
    rows: breakdown.rows.map((row, index) => ({ label: row.label, detail: row.detail, value: index === 0 ? String(row.value) : formatSigned(row.value) })),
    total: { label: "AC", value: String(breakdown.total) },
    // 效果來源的無甲 AC：沒採用的算法（21.33）。
    ...(breakdown.notes ? { notes: breakdown.notes } : {})
  };
}

function getSpeedCalculationTip() {
  const breakdown = getCharacterSpeedBreakdown(getSpeedCalculationOptions());
  if (!breakdown) return null;
  const movement = getSpeedMovementRows(breakdown.total);
  return {
    kind: "dialog",
    title: "速度",
    rows: breakdown.rows.map((row, index) => ({ label: row.label, detail: row.detail,
      value: `${row.display ?? (index === 0 ? row.value : formatSigned(row.value))} 呎` })),
    total: { label: "速度", value: `${breakdown.total} 呎` },
    ...(movement.length ? { sections: [{ title: "其他移動方式（跑團總覽顯示；同一種取最大）", rows: movement }] } : {})
  };
}

// 速度計算說明的「其他移動方式」：游泳、攀爬、飛行各一列，值是各來源取最大，說明寫出每個來源
// （「水棲（專長）：等於步行速度」「攀爬手套 30 呎、壁虎（專長）20 呎」），可以懸停時接「；可以懸停」。
// 來源：生效中魔法物品（getActiveMagicEffects().movement）與效果來源（getActiveEffectMovement()）；walk 是角色卡的速度。
function getSpeedMovementRows(walk, magic = getActiveMagicEffects()) {
  const granted = window.getActiveEffectMovement?.() || {};
  const hover = [...(magic.movement.hover || []), ...(granted.hover || [])];
  return [["swim", "游泳"], ["climb", "攀爬"], ["fly", "飛行"]].flatMap(([mode, label]) => {
    const sources = [...(magic.movement[mode] || []), ...(granted[mode] || [])];
    const values = sources.map(source => source.value === "doubleSpeed" && Number.isFinite(walk) ? 2 * walk : source.value === "speed" ? walk : source.value).filter(Number.isFinite);
    if (!values.length) return [];
    const detail = sources.map(source => source.value === "doubleSpeed" ? `${source.label}：步行速度 × 2` : source.value === "speed" ? `${source.label}：等於步行速度` : `${source.label} ${source.value} 呎`).join("、");
    return [{ label, detail: `${detail}${mode === "fly" && hover.length ? "；可以懸停" : ""}`, value: `${Math.max(...values)} 呎` }];
  });
}

function getNextSkillTexts() {
  return Array.from(getSkillTotals(), ([skill, total]) => [
    skill,
    isAbilityScoreBlank(CharacterSkillAbilities[skill]) ? "" : formatSignedValue(total)
  ]);
}

function writeSkillValues() {
  getNextSkillTexts().forEach(([skill, text]) => writeDerivedCheckValue(document.getElementById("skill-" + skill), text));
}

function fillSkills() {
  writeSkillValues();
  updatePassivePerceptionDisplay();
  updateAutomaticInitiative();
}

function writeDerivedChecks() {
  writeSaveValues();
  writeSkillValues();
  updatePassivePerceptionDisplay();
}

// 自動計算的單一入口：只寫值、不派送事件，值沒變就不寫。
function refreshDerivedChecks() {
  if (!derivedChecksReady || characterStateLoadDepth || !isAutomaticKeyStatsEnabled()) return;
  if (characterUpdateDepth) {
    derivedChecksPending = true;
    return;
  }
  writeDerivedChecks();
}

// 玩家或程式改動任何角色欄位都重算一次；數值框本身只在手動輸入完成時轉成半形。
function handleDerivedCheckSourceEvent(event) {
  const field = event.target;
  if (!field?.matches?.("input[id], select[id]") || field.type === "file") return;
  if (field.matches(DERIVED_CHECK_INPUT_SELECTOR)) {
    if (event.type === "change") normalizeDerivedCheckInput(field);
    return;
  }
  // 開關本身由 handleAutomaticKeyStatsToggle 處理：先確認才能覆寫手動數字。
  if (field.id === "auto-calculate-key-stats-toggle" || field.dataset.stateTransient === "true"
    || field.closest('form[role="search"], .money-section, .money-modal')) return;
  refreshDerivedChecks();
}

function normalizeDerivedCheckInput(input) {
  const normalized = normalizeSignedValueText(input.value);
  if (input.value !== normalized) input.value = normalized;
}

// 由關轉開時會改到幾個數字：空白補上不算改動，非數字內容算不同。
function countDerivedCheckChanges() {
  const nextTexts = [
    ...SAVE_ABILITY_IDS.map(ability => ["save-" + ability, getNextSaveText(ability)]),
    ...getNextSkillTexts().map(([skill, text]) => ["skill-" + skill, text]),
    ...getNextSpellCastingTexts().map((text, index) => [AUTOMATIC_SPELL_STAT_IDS[index], text])
  ];
  return nextTexts.filter(([id, text]) => {
    const current = String(document.getElementById(id)?.value ?? "").trim();
    return current && parseExactSignedValue(current) !== (text ? parseExactSignedValue(text) : null);
  }).length;
}

function matchesDerivedCheck(input, acceptedTotals) {
  const current = String(input?.value ?? "").trim();
  return !current || acceptedTotals.includes(parseExactSignedValue(current));
}

// 舊資料的數字是否都算得出來：空白、新算法或舊算法（空白屬性視為 10、豁免熟練由職業決定）都算正確。
function isLegacyDerivedChecksCurrent() {
  const classSaves = new Set(getClassSaveProficiencies(getCharacterStartingClassEntry()?.classId || ""));
  const savesMatch = SAVE_ABILITY_IDS.every(ability => matchesDerivedCheck(document.getElementById("save-" + ability), [
    getSaveTotal(ability, document.getElementById("prof-" + ability)?.checked === true),
    getSaveTotal(ability, classSaves.has(ability))
  ]));
  if (!savesMatch) return false;
  return Array.from(getSkillTotals()).every(([skill, total]) => matchesDerivedCheck(document.getElementById("skill-" + skill), [total]));
}

function hasNeverCalculatedSaves() {
  return SAVE_ABILITY_IDS.every(ability => !String(document.getElementById("save-" + ability)?.value ?? "").trim()
    && document.getElementById("prof-" + ability)?.checked !== true);
}

// 所有載入路徑在資料完全還原後判斷一次：
// 開關關閉不動；有標記就重算；舊資料的數字都正確就保持自動，只要有一項不同就保留所有數字並關閉開關。
function finishDerivedChecksLoad(data) {
  scheduleRollModeMarks();
  updateExpertiseVisibility({ refresh: false });
  document.querySelectorAll(DERIVED_CHECK_INPUT_SELECTOR).forEach(normalizeDerivedCheckInput);
  saveProficiencyClass = getCharacterStartingClassEntry()?.classId || "";
  userGrantedSaves = getUserContentSaves();
  if (isAutomaticKeyStatsEnabled()) {
    // 既有角色升級後首次開啟也要取得新熟練。保留手填欄位與玩家原本的勾選。
    const automatic = data?.[DERIVED_CHECKS_STATE_KEY] === true;
    const legacyCurrent = !automatic && isLegacyDerivedChecksCurrent();
    if (legacyCurrent && hasNeverCalculatedSaves()) applyClassSaveProficiencies();
    if (automatic || legacyCurrent) {
      // 換到缺少內建子職的裝置時，只撤下已無來源且由程式勾選的熟練。選擇值另由子職記錄保留。
      if (window.getMissingSubclassSources?.(data)?.length) {
        for (const id of userTickedSaves) {
          if (userGrantedSaves.has(id) || getClassSaveProficiencies(saveProficiencyClass).includes(id)) continue;
          const box = document.getElementById("prof-" + id);
          if (box) box.checked = false;
          userTickedSaves.delete(id);
        }
      }
      for (const id of getClassFeatureSaves()) {
        const box = document.getElementById("prof-" + id);
        if (box && !box.checked) {
          box.checked = true;
          userTickedSaves.add(id);
        }
      }
      writeDerivedChecks();
    } else {
      // 舊分享連結可能沒帶 HP、AC 等欄位：關閉前先算好，避免留空。
      refreshAutomaticKeyStats();
      document.getElementById("auto-calculate-key-stats-toggle").checked = false;
    }
  }
  window.syncUserFeatChoiceExclusion?.();
  // 法術數值在自動計算時唯讀，載入後仍開著就一律重算（存檔裡手改過的數字換成計算結果）。
  if (isAutomaticKeyStatsEnabled()) updateSpellCastingStats();
  derivedChecksStateKnown = true;
  syncAutomaticKeyStatsMode({ refresh: false });
}
