/**
 * 法術頁：法表與準備、已選法術清單、法術位、免費次數與法術描述（傳統 script，不使用 defer）。
 *
 * - 自 index.html 原封搬出，留在最後一段角色卡 script 的原位置同步載入：
 *   前段（裝備）在本檔之前、後段（浮窗、存檔、分享、初始化）在本檔之後執行。
 * - 頂層保留原有的版面觀察器、法術總覽收合初始化與按鈕事件綁定，
 *   只呼叫本檔內的函式；新增頂層程式時不可依賴後段 script 的宣告。
 * - 維持全域名稱供 index.html、spellbook.js、tabletop-*.js、search.js 等呼叫。
 */
// ====== 法術下拉產生用 ======

function getClassSpells(classVal, level) { return classVal ? SpellCatalog.getSpells(classVal, level) : []; }

const SPELLCASTING_CLASS_GROUPS = {
  int: ["wizard"],
  wis: ["cleric", "druid", "ranger"],
  cha: ["bard", "paladin", "sorcerer", "warlock"]
};

const SPELL_PREPARE_FALLBACK_ORDER = [
  "cleric",
  "wizard",
  "bard",
  "druid",
  "ranger",
  "paladin",
  "sorcerer",
  "warlock"
];

function isSpellAutoPrepareInProgress() {
  return Boolean(window.__spellAutoPrepareInProgress || window.__magicInitiateSyncInProgress);
}



function getSpellClassSearchOrder(selectedAbility) {
  const sameAbilityClasses = Array.isArray(SPELLCASTING_CLASS_GROUPS[selectedAbility])
    ? SPELLCASTING_CLASS_GROUPS[selectedAbility]
    : [];

  if (!sameAbilityClasses.length) {
    return [...SPELL_PREPARE_FALLBACK_ORDER];
  }

  const remaining = SPELL_PREPARE_FALLBACK_ORDER.filter((classId) => !sameAbilityClasses.includes(classId));
  return [...sameAbilityClasses, ...remaining];
}

function getSpellClassSearchOrderWithPrimary(primaryClassId, selectedAbility) {
  const ordered = [];
  if (primaryClassId) {
    ordered.push(primaryClassId);
  }

  const remainingOrdered = getSpellClassSearchOrder(selectedAbility)
    .filter((classId) => classId !== primaryClassId);

  ordered.push(...remainingOrdered);
  return [...new Set(ordered)];
}



async function autoPrepareSpellFromFeature(spellId, triggerEl) {
  const spell = SpellCatalog.getSpell(spellId);
  if (!spell) return;
  // 分享模式：職業表不開放的法術只能閱讀（法師另限法術書內）。
  if (window.SHARE_MODE === true && !window.ShareReadonly?.canPrepareSpell(spellId)) {
    window.Spellbook?.openReadOnly(spellId, triggerEl, { stateNote: "分享模式不可將此法術加入準備清單。" });
    return;
  }
  // 有法術書時（法師或手動管理法術），法師法表的 1 環以上法術詳情多一個「寫入法術書」。
  const canWriteSpellbook = window.Spellbook?.canWriteSpell(spellId) === true;
  const alreadyRecorded = canWriteSpellbook && window.Spellbook?.getState().spellIds.includes(spellId);
  const detailOptions = canWriteSpellbook ? {
    spellbookAlreadyRecorded: alreadyRecorded, stateNote: alreadyRecorded ? "此法術已在法術書中。" : "",
    onWriteSpellbook: () => {
      if (!window.Spellbook?.addWizardSpell(spellId)) return false;
      window.AppDialog.notify(`已將「${spell.nameZh}」寫入法術書。`);
      return true;
    }
  } : {};
  if (!(await window.quickBuild?.openSpellPrepareDetail?.(spellId, triggerEl, detailOptions))) return;
  if (!window.SpellManagement?.canManage()) {
    await window.AppDialog.showMessage({ title: "請先完成角色選擇", message: "請先選好職業、等級、背景與種族，才能使用『準備法術』。", confirmLabel: "關閉", trigger: triggerEl });
    return;
  }
  if (hasPreparedSpell(spellId)) return;
  // 職業選項開放的他職業戲法填入選項的戲法欄（與職業特性頁、準備法術視窗同一份選擇）。
  const grant = window.SpellManagement.isManual() ? null : getClassFeatureCantripGrant();
  if (isClassFeatureCantripGrantSpell(grant, spellId)
    && !window.SpellManagement.isEntryAvailable({ spellId, level: 0, spellClass: getSpellCastingClassEntry()?.classId || "" })) {
    const slot = grant.slots.find(item => !item.spellId);
    if (slot) setClassFeatureCantripChoice(slot.key, spellId);
    else await window.AppDialog.showMessage({ title: "已達準備上限", confirmLabel: "關閉", trigger: triggerEl,
      message: `最多可選 ${grant.slots.length} 個${classOptions.find(option => option.value === grant.spellClass)?.text || ""}戲法，請先取消其他戲法。` });
    return;
  }
  const result = window.SpellManagement.addPlayerSpell(spellId);
  if (!result) {
    const limits = window.SpellManagement.getLimits();
    const castingEntry = getSpellCastingClassEntry();
    const eligible = window.SpellManagement.isEntryAvailable({ spellId, level: spell.level, spellClass: castingEntry?.classId || "" });
    const rings = window.Spellbook?.getPreparedRingLabel?.(castingEntry) || "各環";
    const warning = eligible ? { title: "已達準備上限", message: spell.level === 0 ? `最多可選 ${limits.cantrips} 個職業戲法，請先取消其他戲法。` : `${rings}${rings === "一環" ? "" : "合計"}最多可準備 ${limits.prepared} 個法術，請先取消其他法術。` }
      : getSpellPrepareWarning(spellId, castingEntry?.classId || "");
    await window.AppDialog.showMessage({ ...warning, confirmLabel: "關閉", trigger: triggerEl });
  }
}
function getSpellPrepareWarning(spellId, primaryClassId) {
  const spell = SpellCatalog.getSpell(spellId);
  const spellName = SpellCatalog.getDisplayName(spellId);
  const levelSelect = document.getElementById("level");
  // 訊息裡的角色等級（等級未填時照舊寫 8）；門檻列表照等級選單的選項。
  const characterLevel = getCharacterTotalLevel(null, { withoutClass: true, blank: 8 });
  const primaryLabel = document.getElementById("class")?.selectedOptions[0]?.textContent?.trim() || "";
  const sourceClasses = classOptions.filter(option => SpellCatalog.getClassIds(spellId).includes(option.value));
  if (!sourceClasses.length) {
    return { title: "職業來源不可用", message: `「${spellName}」沒有可供目前法術選單使用的職業來源。` };
  }
  // 門檻由共用規則與現有角色等級選項取得，不另存一份法術進度表。
  const levels = [...levelSelect.options].map(option => Number(option.value)).filter(level => level > 0).sort((a, b) => a - b);
  const requirements = sourceClasses.map(option => {
    const requiredLevel = levels.find(level => classCanAccessSpellLevel(option.value, level, spell.level));
    return requiredLevel ? `${option.text}：${requiredLevel} 級起` : `${option.text}：目前支援的等級尚未開放`;
  });
  const classMismatch = Boolean(primaryClassId && !sourceClasses.some(option => option.value === primaryClassId));
  return {
    title: classMismatch ? "職業不符" : "等級不足",
    message: [
      classMismatch ? `「${spellName}」不在${primaryLabel}的職業法術列表中。` : `「${spellName}」是${getSpellLevelLabel(spell.level === 0 ? "cantrips" : spell.level)}。`,
      classMismatch ? "自動管理僅使用角色職業的法表；其他來源法術請在對應角色能力中選擇，或啟用手動法術管理。" : `目前角色等級為 ${characterLevel}，尚未達到此環階的要求。`,
      `可用來源與等級要求：\n${requirements.join("\n")}`
    ].join("\n\n")
  };
}
function bindFeatureSpellHighlightEvents() { if(window.__featureSpellHighlightEventsBound)return;window.__featureSpellHighlightEventsBound=true;const handler=target=>{const trigger=target?.closest?.(".spell-highlight-action[data-spell-id]");if(!trigger)return false;autoPrepareSpellFromFeature(trigger.dataset.spellId||"",trigger);return true;};document.addEventListener("click",event=>{if(handler(event.target))event.preventDefault();});document.addEventListener("keydown",event=>{if((event.key==="Enter"||event.key===" ")&&handler(event.target))event.preventDefault();}); }

const classOptions = [
  {value: "bard", text: "吟遊詩人"},
  {value: "cleric", text: "牧師"},
  {value: "druid", text: "德魯伊"},
  {value: "paladin", text: "聖騎士"},
  {value: "ranger", text: "遊俠"},
  {value: "sorcerer", text: "術士"},
  {value: "warlock", text: "契術師"},
  {value: "wizard", text: "法師"},
  // ... 其他職業 ...
];
// 法術環階的唯一來源：一到九環的名稱與每環勾選框容量（SRD 全施法者表的最大值；五環為契術師 17 級的 4 個契約法術位）。
// 實際顯示幾格由 getSpellSlotCounts() 決定；規則資料開放更高環階時，這裡與版面都不用再改。
const SPELL_RING_NAMES = Object.freeze(["一", "二", "三", "四", "五", "六", "七", "八", "九"]);
const SPELL_RING_SLOT_CAPACITY = Object.freeze([4, 3, 3, 3, 4, 2, 2, 1, 1]);
// 存檔只記每環已用幾格（index.html 的 __spellSlotsUsed），所以這裡加減格子不影響存檔格式。
const SPELL_RING_CONFIGS = Object.freeze(SPELL_RING_SLOT_CAPACITY.map((maxSlots, index) => {
  const ring = index + 1;
  return Object.freeze({ ring, name: `${SPELL_RING_NAMES[index]}環`, maxSlots,
    areaId: `level${ring}spells-area`, pickedId: `picked-level${ring}`, slotRowId: `spellslot${ring}-row` });
}));
// 舊版一環一區的法術列（levelNspells-area）只有一到四環，舊存檔的轉換仍照這個範圍。
const SPELL_AREA_CONFIGS = Object.freeze([
  Object.freeze({ level: "cantrips", areaId: "cantrips-area", pickedId: "picked-cantrips" }),
  ...SPELL_RING_CONFIGS.filter(config => config.ring <= 4).map(config => Object.freeze({
    level: config.ring,
    areaId: config.areaId,
    pickedId: config.pickedId
  }))
]);
const SPELL_PICKED_CONFIGS = Object.freeze([
  Object.freeze({ level: "cantrips", pickedId: "picked-cantrips" }),
  ...SPELL_RING_CONFIGS.map(config => Object.freeze({ level: config.ring, pickedId: config.pickedId }))
]);

// 法術位卡片由設定產生；這個檔案同步載入，產生時 #spell-picked-grid-wrap 已解析，後面的頂層綁定都看得到卡片。
(function buildSpellRingCards() {
  const grid = document.getElementById("spell-picked-grid-wrap");
  if (!grid || grid.querySelector("[data-spell-disclosure]")) return;
  grid.innerHTML = SPELL_RING_CONFIGS.map(({ ring, name, maxSlots, pickedId, slotRowId }) => `
    <section class="spell-picked-box spell-overview-card" data-spell-disclosure="${ring}" hidden>
    <div class="spell-overview-card-heading">
      <h4 class="spell-picked-heading"><button type="button" class="spell-overview-toggle" aria-expanded="true" aria-controls="${pickedId}"><span class="spell-overview-arrow" aria-hidden="true">▸</span>${name}</button></h4>
    <div id="${slotRowId}" class="spell-overview-slot-checks" role="group" aria-label="${name}法術位；勾選表示已消耗">
      ${Array.from({ length: maxSlots }, (_, index) => `<input type="checkbox" id="spellslot${ring}-${index + 1}">`).join("")}
    </div>
    </div>
    <div id="${pickedId}" class="spell-picked-content">未準備此環法術</div>
    </section>`).join("");
})();

// 兼職預備（A3）：準備法術的職業那一筆（現在是起始職業；兼職時每個法術屬於某個職業，C6）。等級未填時算 0 級；沒選職業時 null。
function getSpellCastingClassEntry() {
  return window.getCharacterStartingClassEntry?.(null, { blank: 0 }) || null;
}

// 子職讓職業施法（成為施法者，B2）：{ subclassName, list, listLabel, abilityLabel, active }；不是時 null。
// active：已到子職取得的等級（有施法能力）；子職找不到或職業本身會施法時 null。
function getSubclassCasterInfo(entry = getSpellCastingClassEntry()) {
  const casting = entry ? window.getSubclassSpellcastingRules?.(entry.classId, entry.subclassId) : null;
  if (!casting) return null;
  const subclass = (window.getClassRules?.(entry.classId)?.subclasses || []).find(item => item.id === entry.subclassId);
  return { subclassName: subclass?.name || "", list: casting.list, listLabel: classOptions.find(option => option.value === casting.list)?.text || casting.list,
    abilityLabel: window.CharacterAbilityLabels?.[casting.ability] || "", active: window.getClassEntrySpellcasting?.(entry) !== "none" };
}

// options.manual 供準備法術視窗依草稿模式列出候選。
function getAvailableSpellSourceClasses(level, options = {}) {
  if (options.manual ?? window.SpellManagement?.isManual()) return classOptions.filter(option => getClassSpells(option.value, level).length);
  const entry = getSpellCastingClassEntry();
  const spellLevel = level === "cantrips" ? 0 : Number(level);
  // 環階看角色職業的法術位（職業＋子職）；一環以上另列能力開放的其他法表（吟遊詩人「魔法奧祕」），戲法只有自己的職業。
  if (!entry || !classCanAccessSpellLevel(entry, spellLevel)) return [];
  const characterClass = entry.classId;
  // 戲法只有自己的法術清單（子職讓職業施法時是子職選的清單）。
  const baseList = window.getClassBaseSpellListId?.(characterClass, entry.subclassId) || characterClass;
  const lists = spellLevel > 0 ? window.getClassSpellListIds?.(characterClass, entry.level, entry.subclassId) || [baseList] : [baseList];
  return classOptions.filter(option => lists.includes(option.value));
}

function getSpellLevelLabel(level) {
  if (level === "cantrips") return "戲法";
  const ringMap = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  return `${ringMap[level] || level}環法術`;
}



function getFreeSpellUseSpec(entry) {
  if (window.SpellManagement?.isManual()) return null;
  if (!entry?.sourceKey) return null;
  const freeUses = entry.freeUses || (entry.spellSource === MAGIC_INITIATE_SOURCE && entry.sourceKey.endsWith("-level-1") ? 1 : 0);
  const count = freeUses === "proficiency" ? getProficiencyBonus() : Number(freeUses) || 0;
  assertCharacterDataCount(count, CHARACTER_DATA_LIMITS.freeUses);
  // freeUsesRecover: "short"（例如成名法術）短休也恢復；其他來源長休恢復。
  const shortRest = entry.freeUsesRecover === "short";
  return count ? { key: entry.sourceKey, count, shortRest, label: `${entry.sourceLabel || "來源能力"}；${shortRest ? "短休或長休" : "長休"}恢復` } : null;
}

function getFreeSpellUseInputId(spec, index) {
  const safeKey = spec.key.replace(/[^A-Za-z0-9_-]/g, char => `u${char.codePointAt(0).toString(16)}`);
  return `free-spell-use-${safeKey}-${index + 1}`;
}

function renderFreeSpellUseChecks(spec, checkedState) {
  const boxes = Array.from({ length: spec.count }, (_, index) => {
    const id = getFreeSpellUseInputId(spec, index);
    const checked = checkedState.get(id) ? " checked" : "";
    return `<input type="checkbox" id="${id}" class="free-spell-use-check" aria-label="${escapeHtml(spec.label)} ${index + 1}/${spec.count}" title="${escapeHtml(spec.label)}"${checked}>`;
  }).join("");
  return `<span class="free-spell-use-checks" aria-label="免費施法次數" hidden>${boxes}</span>`;
}

// 法術頁卡片上的來源標籤只顯示一個字，完整來源放在 title；動作頁與跑團仍用完整的標籤。
// 對照表以外的標籤（例如存檔帶來的自訂文字）照原樣顯示。
const SPELL_SOURCE_TAG_SHORT = Object.freeze({ "職業": "職", "子職": "子", "種族": "族", "專長": "專", "背景": "背", "隨意": "隨", "書契": "書", "額外法術（舊資料）": "舊" });
function renderPickedSpellSourceTag(sourceTag) {
  if (!sourceTag) return "";
  const short = Object.hasOwn(SPELL_SOURCE_TAG_SHORT, sourceTag) ? SPELL_SOURCE_TAG_SHORT[sourceTag] : "";
  return short
    ? `<span class="spell-picked-source-tag" title="來源：${escapeHtml(sourceTag)}">[${short}]</span>`
    : `<span class="spell-picked-source-tag">[${escapeHtml(sourceTag)}]</span>`;
}

function getPickedSpellSourceTag(entry) {
  if (entry?.sourceTag) return entry.sourceTag;
  if (entry?.spellSource === RACE_SPELL_SOURCE) return "種族";
  if (entry?.spellSource === SUBCLASS_SPELL_SOURCE) return "子職";
  if (entry?.spellSource === CLASS_SPELL_SOURCE) return "職業";
  if (entry?.spellSource === MAGIC_INITIATE_SOURCE) return Number(entry.sourcePriority) === 10 ? "背景" : "專長";
  return "";
}

function hasDruidNaturalRecoverySpells() {
  // 德魯伊的職業等級（等級未填時 0 級）。
  const level = window.getCharacterClassLevel?.("druid", null, { blank: 0 }) || 0;
  if (!window.hasClassFeature?.("druid", "druid-natural-recovery", level) || !document.getElementById("druid-land")?.value) return false;
  return getSubclassDerivedSpellSpecs().some(spec => typeof spec.ring === "number" && spec.ring >= 1);
}

function isDruidLandSpellEntry(entry) {
  return hasDruidNaturalRecoverySpells() && entry?.spellSource === SUBCLASS_SPELL_SOURCE
    && entry.sourceKey?.startsWith("subclass-druid-") && entry.level > 0;
}

function getSpellFreeUseControls(entry) {
  if (!entry || window.SpellManagement?.isManual()) return [];
  const controls = [];
  const spec = getFreeSpellUseSpec(entry);
  if (spec) for (let index = 0; index < spec.count; index += 1) {
    const canonical = document.getElementById(getFreeSpellUseInputId(spec, index));
    if (canonical && !canonical.disabled) controls.push({ canonical, label: `${spec.label} ${index + 1}/${spec.count}`, title: spec.label });
  }
  if (isDruidLandSpellEntry(entry)) {
    const canonical = document.getElementById("druid-natural-recovery-used");
    if (canonical && !canonical.disabled) controls.push({ canonical,
      label: `自然恢復：${SpellCatalog.getSpell(entry.spellId)?.nameZh || "大地結社法術"}的免費施法次數已使用`, title: "自然恢復；長休恢復" });
  }
  return controls;
}

window.getSpellFreeUseControls = getSpellFreeUseControls;

const DEFAULT_SPELL_LIST_NOTE = "本頁僅提供 SRD 法術；部分 PHB 專屬內容未列入。";
const DUPLICATE_SPELL_LIST_NOTE = "法術列表存在重複，請冒險者留意！";

function hasDuplicateSelectedSpells() {
  const seen = new Set();
  return (window.SpellManagement?.getEntries({ availableOnly: true }) || []).some(entry => {
    if (seen.has(entry.spellId)) return true;
    seen.add(entry.spellId);
    return false;
  });
}

function updateSpellListStatusNote() {
  const note = document.getElementById("spell-list-status-note");
  if (!note) return;
  const hasDuplicates = hasDuplicateSelectedSpells();
  const nextText = hasDuplicates ? DUPLICATE_SPELL_LIST_NOTE : DEFAULT_SPELL_LIST_NOTE;
  if (note.textContent !== nextText) note.textContent = nextText;
  note.classList.toggle("spell-note-muted--warning", hasDuplicates);
}

document.getElementById("spell-prepare")?.addEventListener("click", event => window.Spellbook?.openPreparedManager(event.currentTarget));
document.getElementById("spellcasting-ability")?.addEventListener("change", () => updatePreparedSpellCounts());

// 施法屬性欄與其顯示條件相同：有施法來源（或手動管理）時顯示並須選好；欄位隱藏時不要求。
function getPreparedSpellRequirement() {
  const complete = hasCompletePrimaryCharacterSelections();
  const abilityMissing = hasSpellcastingCapability() && !document.getElementById("spellcasting-ability")?.value;
  if (complete && !abilityMissing) return "";
  const caster = getSubclassCasterInfo();
  // 子職讓職業施法時帶出子職寫的施法屬性（只是文字，不自動選；B1 Q1）。
  const abilityHint = abilityMissing && caster?.active && caster.subclassName && caster.abilityLabel ? `（${caster.subclassName}使用${caster.abilityLabel}）` : "";
  const items = !complete ? `職業、等級、背景${abilityMissing ? "、種族與施法屬性" : "與種族"}` : "施法屬性";
  return `請先選好${items}${abilityHint}，才能使用『準備法術』。`;
}

// 準備法術的缺項警示整框是按鈕，按了前往補選（DESIGN.md「缺項提示」）：
// 角色選擇沒選完就到數值頁標出沒選的欄位；只差施法屬性時留在法術頁標出施法屬性。跳轉本身不改任何選擇。
function renderPreparedSpellRequirement(container, requirement) {
  container.classList.add("spell-capability-warning--jump");
  const current = container.querySelector(".spell-requirement-jump");
  if (current?.dataset.requirement === requirement) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "class-feature-choice-link spell-requirement-jump";
  button.dataset.requirement = requirement;
  button.setAttribute("aria-label", `${requirement}前往選擇`);
  const copy = document.createElement("span");
  copy.className = "spell-requirement-jump__text";
  // 「（鏽紋劍士使用智力）」這段不從中間斷行（純文字，不經 HTML）。
  const parts = requirement.split(/(（[^（）]*）)/u);
  parts.forEach(part => {
    if (!part) return;
    if (/^（[^（）]*）$/u.test(part)) {
      const nowrap = document.createElement("span");
      nowrap.className = "spell-requirement-jump__nowrap";
      nowrap.textContent = part;
      copy.appendChild(nowrap);
    } else copy.appendChild(document.createTextNode(part));
  });
  const action = document.createElement("span");
  action.className = "spell-requirement-jump__action";
  action.textContent = "前往選擇";
  button.append(copy, action);
  button.addEventListener("click", () => {
    Promise.resolve(window.onboardingTour?.jumpToTarget(getPreparedSpellRequirementTarget()))
      .catch(error => console.warn("無法前往準備法術的缺項：", error));
  });
  container.replaceChildren(button);
}

function getPreparedSpellRequirementTarget() {
  const missing = ["class", "level", "background", "race"].filter(id => !document.getElementById(id)?.value);
  if (missing.length) return { tab: "basic", selector: missing.map(id => `#${id}`).join(", ") };
  return { tab: "spells", selector: "#spellcasting-ability" };
}

function updatePreparedSpellCounts() {
  const summary = document.getElementById("spell-prepared-summary");
  const button = document.getElementById("spell-prepare");
  const complete = hasCompletePrimaryCharacterSelections();
  const requirement = getPreparedSpellRequirement();
  if (summary) summary.hidden = false;
  if (button) button.disabled = Boolean(requirement);
  const requirements = document.getElementById("spell-prepared-requirements");
  if (requirements) {
    requirements.hidden = !requirement;
    if (requirement) renderPreparedSpellRequirement(requirements, requirement);
  }
  const status = document.getElementById("spell-prepared-status");
  if (status) { status.hidden = true; status.textContent = ""; }
  const manual = window.SpellManagement?.isManual() === true;
  const castingEntry = getSpellCastingClassEntry();
  const classValue = castingEntry?.classId || "";
  const label = document.getElementById("class").selectedOptions[0]?.textContent.trim() || classValue;
  const currentList = document.getElementById("spell-current-list");
  const caster = getSubclassCasterInfo(castingEntry);
  const listLabel = caster?.active ? caster.listLabel : label;
  if (currentList) {
    currentList.textContent = manual ? "法術清單：手動管理" : classValue ? `法術清單：${listLabel}` : "法術清單：請先選擇職業";
    // 角色不能施法（例如戰士、找不到會施法的自創子職）時沒有法術清單可言，不顯示這一行；手動管理照舊。
    currentList.hidden = !manual && Boolean(classValue) && !hasSpellcastingCapability();
  }
  const empty = document.getElementById("spell-prepared-empty");
  // 分享模式不能換法術的職業沒有準備法術按鈕，只留一行說明。
  const shareLocked = window.SHARE_MODE === true && !window.ShareReadonly?.getSpellChangeRule();
  if (button) button.hidden = shareLocked;
  if (shareLocked) {
    if (requirements) requirements.hidden = true;
    if (empty) empty.hidden = true;
    const note = window.ShareReadonly?.getPreparedNote() || "";
    if (status) { status.textContent = note; status.hidden = !note; }
    return;
  }
  if (empty) {
    const entries = window.SpellManagement?.getSheetEntries() || [];
    const limits = window.SpellManagement?.getLimits();
    empty.hidden = !complete || entries.length > 0 || (!manual && !limits?.cantrips && !limits?.prepared);
    empty.textContent = manual ? "手動管理清單尚無法術，請使用『準備法術』加入。" : "尚未準備此職業的法術，請使用『準備法術』加入。";
  }
  if (manual) return;
  const limit = window.getPreparedSpellLimit(castingEntry || { classId: classValue, level: 0, subclassId: "" });
  const players = window.SpellManagement?.getPlayerEntries() || [];
  const entries = players.filter(entry => window.SpellManagement.isEntryAvailable(entry));
  const { prepared = 0, cantrips = 0 } = window.SpellManagement?.getPreparationCounts() || {};
  const cantripLimit = window.SpellManagement?.getLimits().cantrips;
  const sourceIds = new Set((window.SpellManagement?.getSourceEntries() || []).map(entry => entry.spellId));
  const unavailable = players.filter(entry => !sourceIds.has(entry.spellId) && !window.SpellManagement.isEntryAvailable(entry)).length;
  const warnings = [];
  if (limit !== null && prepared > limit) warnings.push(`已準備 ${prepared}／${limit}，超出 ${prepared - limit} 個。`);
  if (Number.isFinite(cantripLimit) && cantrips > cantripLimit) warnings.push(`戲法 ${cantrips}／${cantripLimit}，超出 ${cantrips - cantripLimit} 個。`);
  if (warnings.length) warnings.push("請在『準備法術』取消選取；回到上限內才能新增。");
  // 找不到角色選的自創子職時，法術頁上方那一句已經寫了保留幾個（index.html 的 isMissingUserSubclassWithSpells()），這裡不重複。
  if (unavailable && !window.isMissingUserSubclassWithSpells?.()) warnings.push(`另保留 ${unavailable} 個目前不可用的選擇，恢復資格後即可使用；可在『準備法術』查看或取消。`);
  if (status && classValue && level && warnings.length) { status.textContent = warnings.join(" "); status.hidden = false; }
}


let pickedSpellLayoutFrame = 0;
function schedulePickedSpellLayout() {
  if (pickedSpellLayoutFrame) return;
  pickedSpellLayoutFrame = requestAnimationFrame(() => {
    pickedSpellLayoutFrame = 0;
    document.querySelectorAll("#spell-overview-management-wrap .spell-picked-content, .spell-prepared-source-options").forEach(list => {
      const width = list.getBoundingClientRect().width;
      const items = Array.from(list.querySelectorAll(".spell-picked-item"));
      if (!width || !items.length) return;
      const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
      // Measure complete names and source tags without wrapping, then fit every row.
      list.classList.add("is-measuring-spells");
      const widths = items.map(item => Math.ceil(item.getBoundingClientRect().width));
      list.classList.remove("is-measuring-spells");
      // 欄數只看清單（卡片）實際寬度：撐滿整列的寬卡片可以橫排多欄，窄卡片排得下才分欄。
      const maximum = Math.min(items.length, Math.floor((width + gap) / (Math.min(...widths) + gap)));
      let columns = 1, tracks = "minmax(0, 1fr)";
      for (let count = maximum; count > 1; count -= 1) {
        const columnWidths = Array(count).fill(0);
        widths.forEach((itemWidth, index) => {
          columnWidths[index % count] = Math.max(columnWidths[index % count], itemWidth);
        });
        if (columnWidths.reduce((sum, itemWidth) => sum + itemWidth, 0) + gap * (count - 1) > width) continue;
        columns = count;
        tracks = columnWidths.map(itemWidth => `${itemWidth}px`).join(" ");
        break;
      }
      list.style.setProperty("--picked-spell-tracks", tracks);
      list.dataset.spellColumns = String(columns);
    });
  });
}
if (typeof ResizeObserver === "function") {
  const previousWidths = new WeakMap();
  const observer = new ResizeObserver(entries => {
    let changed = false;
    entries.forEach(entry => {
      const width = entry.contentRect.width;
      if (previousWidths.get(entry.target) !== width) {
        previousWidths.set(entry.target, width);
        changed = true;
      }
    });
    if (changed) schedulePickedSpellLayout();
  });
  document.querySelectorAll("#spell-overview-management-wrap .spell-picked-box").forEach(card => observer.observe(card));
}
new MutationObserver(schedulePickedSpellLayout).observe(document.documentElement, {
  attributes: true, attributeFilter: ["data-theme", "data-ui-theme"]
});
window.addEventListener("resize", schedulePickedSpellLayout);
document.fonts?.ready.then(schedulePickedSpellLayout);

const SPELL_OVERVIEW_DISCLOSURE_STATE_KEY = "dnd.spellOverviewDisclosure.v1";
function initSpellOverviewDisclosures() {
  let saved = {};
  try { saved = JSON.parse(window.dndStorage.getItem(SPELL_OVERVIEW_DISCLOSURE_STATE_KEY) || "{}"); } catch (_error) {}
  const cards = Array.from(document.querySelectorAll("[data-spell-disclosure]"));
  cards.forEach(card => {
    const toggle = card.querySelector(".spell-overview-toggle");
    const content = document.getElementById(toggle.getAttribute("aria-controls"));
    const setExpanded = expanded => {
      toggle.setAttribute("aria-expanded", String(expanded));
      content.hidden = !expanded;
      if (expanded) schedulePickedSpellLayout();
    };
    setExpanded(saved?.[card.dataset.spellDisclosure] !== false);
    toggle.addEventListener("click", () => {
      setExpanded(toggle.getAttribute("aria-expanded") !== "true");
      const state = Object.fromEntries(cards.map(item => [item.dataset.spellDisclosure,
        item.querySelector(".spell-overview-toggle").getAttribute("aria-expanded") === "true"]));
      window.dndStorage.setItem(SPELL_OVERVIEW_DISCLOSURE_STATE_KEY, JSON.stringify(state));
    });
  });
}
initSpellOverviewDisclosures();

function updatePickedSpellBoxes() {
  if (characterUpdateDepth) {
    pickedSpellsPending = true;
    return;
  }
  renderPickedSpellBoxes();
}

function renderPickedSpellBoxes() {
  const entries = window.SpellManagement?.getSheetEntries({ availableOnly: true }) || [];
  const checkedState = new Map(Array.from(document.querySelectorAll(".free-spell-use-check"), box => [box.id, box.checked]));
  SPELL_PICKED_CONFIGS.forEach(({ level, pickedId }) => {
    const target = document.getElementById(pickedId);
    if (!target) return;
    const ring = level === "cantrips" ? 0 : Number(level);
    const spells = entries.filter(entry => entry.level === ring)
      .sort((a, b) => Number(Boolean(b.spellSource)) - Number(Boolean(a.spellSource)));
    const box = target.closest(".spell-picked-box");
    if (box && ring === 0) box.hidden = !spells.length;
    target.classList.toggle("spell-picked-content--empty", !spells.length);
    if (!spells.length) {
      target.textContent = ring === 0 ? "—" : "未準備此環法術";
      target.style.removeProperty("--picked-spell-tracks");
      target.dataset.spellColumns = "1";
      return;
    }
    target.innerHTML = spells.map(entry => {
      const spell = SpellCatalog.getSpell(entry.spellId);
      const spec = getFreeSpellUseSpec(entry);
      if (spec) for (let index = 0; index < spec.count; index += 1) {
        const id = getFreeSpellUseInputId(spec, index);
        if (!checkedState.has(id)) checkedState.set(id, window.SpellManagement.getFreeUse(entry.sourceKey, index));
      }
      const sourceTag = getPickedSpellSourceTag(entry);
      return `<span class="spell-picked-item"><button type="button" class="spell-picked-jump" data-spell-read="${escapeHtml(entry.spellId)}">${escapeHtml(spell?.nameZh || SpellCatalog.getMissingSpellLabel(entry.spellId))}</button>${renderPickedSpellSourceTag(sourceTag)}${spec ? renderFreeSpellUseChecks(spec, checkedState) : ""}</span>`;
    }).join("\n");
    target.querySelectorAll(".free-spell-use-check").forEach(input => input.addEventListener("change", () => {
      const entry = spells.find(item => getFreeSpellUseSpec(item) && Array.from({ length: getFreeSpellUseSpec(item).count }, (_, i) => getFreeSpellUseInputId(getFreeSpellUseSpec(item), i)).includes(input.id));
      if (entry) {
        const spec = getFreeSpellUseSpec(entry);
        const index = Array.from({ length: spec.count }, (_, i) => getFreeSpellUseInputId(spec, i)).indexOf(input.id);
        window.SpellManagement.setFreeUse(entry.sourceKey, index, input.checked);
      }
    }));
    setupAutoSave(target);
  });
  updatePreparedSpellCounts();
  updateSpellOverviewManagementVisibility();
  updateSpellListStatusNote();
  const preparedIds = new Set(entries.map(entry => entry.spellId));
  ["classFeatures", "eldritch-invocations-output", "feats-area", "character-features", "class-feature-choices-modal"]
    .forEach(id => { const root = document.getElementById(id); if (root) markPreparedSpellOptions(root, preparedIds); });
  schedulePickedSpellLayout();
  window.Spellbook?.render();
  if (typeof populateHandAttacks === "function") populateHandAttacks();
}

function getFixedTabOffsetPadding() {
  const mobile = window.matchMedia("(max-width: 768px)").matches;
  return mobile ? 12 : 8;
}

document.getElementById("spell-overview-management-wrap")?.addEventListener("click", event => {
  const trigger = event.target.closest?.("[data-spell-read]");
  if (trigger) window.Spellbook?.openReadOnly(trigger.dataset.spellRead, trigger);
});

// 法術列表供所有來源使用；只有法術位列依職業與等級調整。
function hasCompletePrimaryCharacterSelections() {
  return ["class", "level", "background", "race"].every(id => Boolean(document.getElementById(id)?.value));
}

function updateSpellOverviewManagementVisibility() {
  const overview = document.getElementById("spell-overview-management-wrap");
  const slotManagement = document.getElementById("spell-slot-management-wrap");
  const grid = document.getElementById("spell-picked-grid-wrap");
  if (!overview) return;
  const entries = window.SpellManagement?.getSheetEntries({ availableOnly: true }) || [];
  const slots = hasCompletePrimaryCharacterSelections()
    ? getSpellSlotCounts(getSpellCastingClassEntry() || { classId: "", level: 0, subclassId: "" }) : [];
  SPELL_RING_CONFIGS.forEach(({ ring, pickedId }) => {
    const card = document.getElementById(pickedId)?.closest(".spell-picked-box");
    if (card) card.hidden = !slots[ring - 1] && !entries.some(entry => entry.level === ring);
  });
  const visibleRings = grid ? grid.querySelectorAll(".spell-picked-box:not([hidden])").length : 0;
  const hasVisibleRings = visibleRings > 0;
  if (grid) {
    grid.hidden = !hasVisibleRings;
    // 桌機欄數依可見卡片數決定（css/sheet-spells.css 的 .spell-overview-grid）。
    grid.dataset.ringCount = String(visibleRings);
  }
  const hasNoSlotsMessage = document.getElementById("no-spell-slots-message")?.classList.contains("is-hidden") === false;
  slotManagement?.classList.toggle("is-hidden", !hasVisibleRings && !hasNoSlotsMessage);
  overview.classList.remove("is-hidden");
}

let previousSpellSlotClass = null;
let previousSpellSlotLevel = null;

function resetSpellSlotsAfterCharacterChange() {
  const classValue = document.getElementById("class")?.value || "";
  const level = document.getElementById("level")?.value || "";
  const changed = previousSpellSlotClass !== null && (classValue !== previousSpellSlotClass || level !== previousSpellSlotLevel);
  previousSpellSlotClass = classValue;
  previousSpellSlotLevel = level;
  if (!changed || autosaveSuspended) return;
  document.querySelectorAll("#spell-slot-management-wrap input[type='checkbox']:not(.spell-slot-placeholder)").forEach(box => { box.checked = false; });
}

function updateSpellSlotRows(slotCounts) {
  SPELL_RING_CONFIGS.forEach(({ ring, name, slotRowId }) => {
    const row = document.getElementById(slotRowId);
    if (!row) return;
    const count = slotCounts[ring - 1] || 0;
    row.style.display = count > 0 ? "" : "none";
    row.classList.toggle("is-hidden", !hasCompletePrimaryCharacterSelections());
    const boxes = Array.from(row.querySelectorAll("input[type='checkbox']:not(.spell-slot-placeholder)"));
    boxes.forEach((box, index) => {
      const visible = index < count;
      box.style.display = visible ? "" : "none";
      box.disabled = !visible;
      box.setAttribute("aria-label", `${name}法術位 ${index + 1} 已消耗`);
      if (!visible) box.checked = false;
    });
  });
}

function updateSpellsByClassLevel() {
  if (characterUpdateDepth) {
    spellDisplayPending = true;
    return;
  }
  const complete = hasCompletePrimaryCharacterSelections();
  const canCast = hasSpellcastingCapability();
  // 法術位看準備法術的職業（職業＋子職；等級未填時 0 級）。兼職合併法術位在 C6。
  const slotCounts = getSpellSlotCounts(getSpellCastingClassEntry() || { classId: "", level: 0, subclassId: "" });
  const hasSlots = slotCounts.some(Boolean);

  const noSlotsMessage = document.getElementById("no-spell-slots-message");
  if (noSlotsMessage) noSlotsMessage.classList.toggle("is-hidden", !complete || hasSlots || !canCast);
  updateSpellOverviewManagementVisibility();
  updateSpellSlotRows(slotCounts);
  updatePreparedSpellCounts();
  window.SpellManagement?.refreshVisibility();
}


// 法術描述的「- 」行（前置空白代表巢狀層級）轉為項目清單，其餘文字原樣交給 appendText。
function appendSpellDescContent(container, raw, appendText = (target, text) => target.append(text)) {
  const lists = [];
  let textLines = [];
  const flushText = () => {
    while (textLines.length && !textLines[0].trim()) textLines.shift();
    while (textLines.length && !textLines[textLines.length - 1].trim()) textLines.pop();
    if (textLines.length) appendText(container, textLines.join("\n"));
    textLines = [];
  };

  String(raw ?? "").split(/\r?\n/).forEach(line => {
    const item = line.match(/^([ \t]*)-[ \t]+(.*)$/);
    if (!item) {
      lists.length = 0;
      textLines.push(line);
      return;
    }
    flushText();
    const indent = item[1].replace(/\t/g, "  ").length;
    while (lists.length && lists[lists.length - 1].indent > indent) lists.pop();
    if (!lists.length || lists[lists.length - 1].indent < indent) {
      const list = document.createElement("ul");
      list.className = "spell-desc-list";
      (lists[lists.length - 1]?.list.lastElementChild || container).appendChild(list);
      lists.push({ indent, list });
    }
    const li = document.createElement("li");
    appendText(li, item[2]);
    lists[lists.length - 1].list.appendChild(li);
  });
  flushText();
  return container;
}

// 「網站版｜SRD 版」切換：法術詳情（法術頁、法術書、跑團與搜尋）用。
// renderSite(container) 畫出網站版（各處原本的內容），每次開啟都先顯示網站版；SRD 版唯讀、沒有擲骰按鈕，
// 第一次切換時才以 loadSrd() 載入譯文（回傳 { header?, html }，沒有時為 null，載入失敗時 reject）。
// loadSrd 為 null 時只畫網站版；renderSite 為 null（只供查閱的法術）時只顯示 SRD 版。onChange(version) 在切換後呼叫。
function createContentVersionView({ renderSite, loadSrd, onChange = null }) {
  const view = document.createElement("div");
  view.className = "spell-version";
  const site = document.createElement("div");
  site.className = "spell-version__site";
  if (renderSite) renderSite(site);
  if (!loadSrd) {
    view.appendChild(site);
    return view;
  }
  const srd = document.createElement("div");
  srd.className = "spell-version__srd";
  const note = text => Object.assign(document.createElement("p"), { className: "spell-note-muted", textContent: text });
  let loaded = false;
  const renderSrd = async () => {
    if (loaded) return;
    srd.replaceChildren(note("SRD 版載入中…"));
    const text = await loadSrd().catch(() => null);
    if (!text) {
      srd.replaceChildren(note("SRD 版載入失敗，請檢查網路連線後再切換一次。"));
      onChange?.("srd");
      return;
    }
    loaded = true;
    const parts = [];
    if (text.header) {
      const header = document.createElement("div");
      header.className = "spell-version__srd-header";
      header.innerHTML = text.header;
      parts.push(header);
    }
    const body = document.createElement("div");
    body.className = "spell-version__srd-body";
    body.innerHTML = text.html;
    srd.replaceChildren(...parts, body, Object.assign(document.createElement("p"), {
      className: "spell-version__attribution", textContent: "譯自 SRD 5.2.1（CC BY 4.0）"
    }));
    onChange?.("srd");
  };
  if (!renderSite) {
    view.appendChild(srd);
    void renderSrd();
    return view;
  }
  const tabs = document.createElement("div");
  tabs.className = "spell-version__tabs";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "說明版本");
  const buttons = [["site", "網站版"], ["srd", "SRD 版"]].map(([version, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "spell-version__tab";
    button.dataset.spellVersion = version;
    button.textContent = label;
    return button;
  });
  const separator = document.createElement("span");
  separator.setAttribute("aria-hidden", "true");
  separator.textContent = "｜";
  tabs.append(buttons[0], separator, buttons[1]);
  const show = version => {
    buttons.forEach(button => {
      const active = button.dataset.spellVersion === version;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    site.hidden = version !== "site";
    srd.hidden = version !== "srd";
    if (version === "srd") void renderSrd();
  };
  buttons.forEach(button => button.addEventListener("click", () => {
    show(button.dataset.spellVersion);
    onChange?.(button.dataset.spellVersion);
  }));
  show("site");
  view.append(tabs, site, srd);
  return view;
}

// 法術詳情的版本切換。法術沒有 SRD 版（例如自創法術）時只畫網站版。
function createSpellVersionView(spellId, renderSite) {
  const hasSrd = window.SpellCatalog?.hasSrdText?.(spellId);
  return createContentVersionView({ renderSite, loadSrd: hasSrd ? () => window.SpellCatalog.loadSrdText(spellId) : null });
}

// 純 HTML 版的法術說明（目前只有苦痛魔爆的戲法設定使用）；需要可點的野獸資料時改用 appendSpellDescription。
function renderSpellDescHtml(raw) {
  const container = document.createElement("div");
  appendSpellDescContent(container, String(raw ?? "—"), appendSpellDescTextWithBreaks);
  return container.innerHTML;
}

function appendSpellDescTextWithBreaks(target, text) {
  String(text).split("\n").forEach((line, index) => {
    if (index) target.appendChild(document.createElement("br"));
    if (line) target.append(line);
  });
}

// 法術說明裡可點開的野獸資料，依法術 ID 判斷，不從說明文字反推。法術 YAML 只寫純文字，不內嵌 beast-tip。
const SPELL_BEAST_REFERENCES = Object.freeze({
  "find-steed": Object.freeze([
    ["異界坐騎", "otherworldly_steed"]
  ]),
  "phantom-steed": Object.freeze([
    ["騎乘馬", "riding_horse"]
  ]),
  "find-familiar": Object.freeze([
    ["蝙蝠", "bat"],
    ["貓", "cat"],
    ["青蛙", "frog"],
    ["獵鷹", "hawk"],
    ["蜥蜴", "lizard"],
    ["章魚", "octopus"],
    ["貓頭鷹", "owl"],
    ["老鼠", "rat"],
    ["渡鴉", "raven"],
    ["蜘蛛", "spider"],
    ["鼬", "weasel"]
  ])
});

// 野獸資料以疊加的 AppDialog 顯示，在任何對話框或視窗裡都能操作，關閉後回到原本的畫面。
// 資料卡來自怪物資料庫（bestiary-viewer.js 的 createCardElement，只有 SRD 版；異界坐騎是不列在清單的法術召喚物，一樣畫得出來）。
function openBeastReference(beastKey, trigger, title = trigger?.textContent || "") {
  const card = window.BestiaryViewer?.createCardElement?.(beastKey) || null;
  if (!card || !window.AppDialog) return null;
  const content = document.createElement("div");
  content.className = "spell-readonly-beast";
  content.appendChild(card);
  return window.AppDialog.showContent({ title, content, variant: "spell-readonly",
    confirmLabel: "關閉", trigger, allowNested: true });
}

function createBeastReferenceButton(label, beastKey) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "spell-readonly-reference";
  button.dataset.beast = beastKey;
  button.textContent = label;
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", event => {
    event.stopPropagation();
    openBeastReference(beastKey, button, label);
  });
  return button;
}

// 法術說明的網站版：「- 」清單、野獸資料按鈕，其餘文字交給 appendText（預設保留換行；跑團另外加擲骰按鈕）。
function appendSpellDescription(container, spellId, raw, appendText = appendSpellDescTextWithBreaks) {
  const beasts = SPELL_BEAST_REFERENCES[spellId];
  if (!beasts) {
    appendSpellDescContent(container, raw, appendText);
    return container;
  }
  const keys = new Map(beasts);
  const pattern = new RegExp(beasts.map(([label]) => escapeRegExp(label))
    .sort((a, b) => b.length - a.length).join("|"), "g");
  appendSpellDescContent(container, raw, (target, text) => {
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index > cursor) appendText(target, text.slice(cursor, match.index));
      target.appendChild(createBeastReferenceButton(match[0], keys.get(match[0])));
      cursor = match.index + match[0].length;
    }
    if (cursor < text.length) appendText(target, text.slice(cursor));
  });
  return container;
}
