/**
 * 法術頁：法表與準備、已選法術清單、法術位、免費次數與法術描述（傳統 script，不使用 defer）。
 *
 * - 同步載入，維持角色卡腳本的執行順序：
 *   前段（裝備）在本檔之前、後段（浮窗、存檔、分享、初始化）在本檔之後執行。
 * - 頂層保留原有的版面觀察器、法術總覽收合初始化與按鈕事件綁定，
 *   只呼叫本檔內的函式；新增頂層程式時不可依賴後段 script 的宣告。
 * - 維持全域名稱供角色卡、spellbook.js、tabletop-*.js、search.js 等呼叫。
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
  const books = window.Spellbook?.writingTargets(spellId) || [];
  const alreadyRecorded = books.length > 0 && books.every(book => book.recorded);
  const detailOptions = books.length ? {
    spellbookAlreadyRecorded: alreadyRecorded, stateNote: alreadyRecorded ? "此法術已在法術書中。" : "",
    onWriteSpellbook: trigger => window.Spellbook.writeFromDetail(spellId, trigger)
  } : {};
  if (!(await window.quickBuild?.openSpellPrepareDetail?.(spellId, triggerEl, detailOptions))) return;
  const api = window.SpellManagement;
  if (!api?.canManage()) {
    await window.AppDialog.showMessage({ title: "請先完成角色選擇", message: "請先選好職業、等級、背景與種族，才能使用『準備法術』。", confirmLabel: "關閉", trigger: triggerEl });
    return;
  }
  const manual = api.isManual();
  if (manual && hasPreparedSpell(spellId)) return;
  const defaultClass = getDefaultSpellCastingClassEntry()?.classId || "";
  // 兼職時先選施法職業。兩種戰鬥風格可以同時存在，各自只能填自己的兩格。
  let spellClass = manual ? "" : defaultClass;
  if (isMulticlassCasting() && !manual) {
    spellClass = await chooseSpellCastingClassForSpell(spellId, triggerEl);
    if (spellClass === null || (!spellClass && hasPreparedSpell(spellId))) return;
    spellClass ||= defaultClass;
  }
  // 職業選項開放的他職業戲法填入選項的戲法欄（與職業特性頁、準備法術視窗同一份選擇）。
  const grant = manual || spell.level !== 0 || window.SHARE_MODE === true ? null : getClassFeatureCantripGrant(spellClass);
  if (isClassFeatureCantripGrantSpell(grant, spellId)
    && !api.isEntryAvailable({ spellId, level: 0, spellClass })) {
    if (grant.slots.some(item => item.spellId === spellId)) return;
    const slot = grant.slots.find(item => !item.spellId);
    if (slot) setClassFeatureCantripChoice(slot.key, spellId);
    else await window.AppDialog.showMessage({ title: "已達準備上限", confirmLabel: "關閉", trigger: triggerEl,
      message: `最多可選 ${grant.slots.length} 個${classOptions.find(option => option.value === grant.spellClass)?.text || ""}戲法，請先取消其他戲法。` });
    return;
  }
  if (!manual && (api.getBlockingSpellPreparations(spellId, { classId: spellClass }).length
    || api.getBlockingSpellSources(spellId, { classId: spellClass }).length)) return;
  const result = api.addPlayerSpell(spellId, spellClass ? { spellClass } : {});
  if (!result) {
    const limits = api.getLimits(spellClass ? { classId: spellClass } : {});
    const castingEntry = getSpellCastingClassEntryFor(spellClass);
    const eligible = api.isEntryAvailable({ spellId, level: spell.level, spellClass: castingEntry?.classId || "" });
    const rings = window.Spellbook?.getPreparedRingLabel?.(castingEntry) || "各環";
    // 兼職時句子前面加職業名（「法師一至二環最多可準備 6 個法術……」）。
    const owner = isMulticlassCasting() ? getSpellClassLabel(spellClass) : "";
    const warning = eligible ? { title: "已達準備上限", message: spell.level === 0
      ? (owner ? `${owner}最多可選 ${limits.cantrips} 個戲法，請先取消其他戲法。` : `最多可選 ${limits.cantrips} 個職業戲法，請先取消其他戲法。`)
      : `${owner}${rings}${rings === "一環" ? "" : "合計"}最多可準備 ${limits.prepared} 個法術，請先取消其他法術。` }
      : getSpellPrepareWarning(spellId, castingEntry?.classId || "");
    await window.AppDialog.showMessage({ ...warning, confirmLabel: "關閉", trigger: triggerEl });
  }
}
// 兼職：從職業頁點法術準備時，這個法術要算哪個職業。回傳職業 ID；不在任何施法職業可以準備的清單時回傳空字串（之後照一般的警告），
// 取消時 null。只有一個職業可以準備時直接用它；兩個以上時問（主要按鈕：還有名額的、起始職業優先）。
async function chooseSpellCastingClassForSpell(spellId, triggerEl) {
  const api = window.SpellManagement;
  const spell = SpellCatalog.getSpell(spellId);
  const grants = new Map();
  if (spell.level === 0 && window.SHARE_MODE !== true) {
    for (const { classId } of getSpellCastingClassEntries()) {
      const grant = getClassFeatureCantripGrant(classId);
      if (isClassFeatureCantripGrantSpell(grant, spellId) && !api.getBlockingSpellSources(spellId, { classId }).length) {
        grants.set(classId, grant);
      }
    }
  }
  const candidates = getSpellCastingClassEntries().map(entry => entry.classId)
    .filter((classId, index, list) => list.indexOf(classId) === index
      && (window.SHARE_MODE !== true || window.ShareReadonly?.canPrepareSpell(spellId, classId))
      && !api.getBlockingSpellPreparations(spellId, { classId }).length
      && (grants.has(classId) || api.isEntryAvailable({ spellId, level: spell.level, spellClass: classId })));
  if (candidates.length <= 1) return candidates[0] || "";
  const hasRoom = classId => {
    if (grants.has(classId)) return grants.get(classId).slots.some(slot => !slot.spellId);
    const limits = api.getLimits({ classId });
    const counts = api.getPreparationCounts(undefined, { classId });
    return spell.level === 0 ? counts.cantrips < limits.cantrips : counts.prepared < (limits.prepared ?? 0);
  };
  const ordered = [...candidates].sort((a, b) => Number(hasRoom(b)) - Number(hasRoom(a)));
  const names = candidates.map(getSpellClassLabel);
  const choice = await window.AppDialog.requestDecision({
    title: `要用哪個職業準備「${SpellCatalog.getDisplayName(spellId)}」？`,
    message: `這個法術在${joinChineseList(names)}的法術清單裡都有，準備後會占用那個職業的名額，並使用它的施法屬性。`,
    cancelLabel: "取消", trigger: triggerEl,
    actions: [...ordered].reverse().map((classId, index, list) => ({ label: getSpellClassLabel(classId), value: classId,
      intent: index === list.length - 1 ? "primary" : "secondary" }))
  });
  return typeof choice === "string" && candidates.includes(choice) ? choice : null;
}

function getSpellPrepareWarning(spellId, primaryClassId) {
  const spell = SpellCatalog.getSpell(spellId);
  const spellName = SpellCatalog.getDisplayName(spellId);
  const levelSelect = document.getElementById("level");
  // 訊息裡的角色等級（等級未填時照舊寫 8）；門檻列表照等級選單的選項。
  const characterLevel = getCharacterTotalLevel(null, { withoutClass: true, blank: 8 });
  // 兼職（C6）：兩個以上職業會施法時，職業不符看所有施法職業（「不在德魯伊或法師的職業法術列表中」）。
  const castingClasses = isMulticlassCasting() ? getSpellCastingClassEntries().map(entry => entry.classId) : [];
  const primaryLabel = castingClasses.length ? joinChineseList(castingClasses.map(getSpellClassLabel), "或")
    : getSpellClassLabel(primaryClassId);
  const spellClassIds = SpellCatalog.getClassIds(spellId);
  const sourceClasses = getSpellSourceClassOptions().filter(option => spellClassIds.includes(option.value));
  if (!sourceClasses.length) {
    return { title: "職業來源不可用", message: `「${spellName}」沒有可供目前法術選單使用的職業來源。` };
  }
  // 門檻由共用規則與現有角色等級選項取得，不另存一份法術進度表。
  const levels = [...levelSelect.options].map(option => Number(option.value)).filter(level => level > 0).sort((a, b) => a - b);
  const requirements = sourceClasses.map(option => {
    const requiredLevel = levels.find(level => classCanAccessSpellLevel(option.value, level, spell.level));
    return requiredLevel ? `${option.text}：${requiredLevel} 級起` : `${option.text}：目前支援的等級尚未開放`;
  });
  const classMismatch = castingClasses.length ? !sourceClasses.some(option => castingClasses.includes(option.value))
    : Boolean(primaryClassId && !sourceClasses.some(option => option.value === primaryClassId));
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
];
function getSpellSourceClassOptions() {
  return window.UserContent?.getSpellClassOptions?.().map(({ id, name }) => ({ value: id, text: name })) || classOptions;
}
// 法術環階的唯一來源：一到九環的名稱與每環勾選框容量（SRD 全施法者表的最大值；五環為契術師 17 級的 4 個契約法術位）。
// 實際顯示幾格由 getSpellSlotCounts() 決定；規則資料開放更高環階時，這裡與版面都不用再改。
const SPELL_RING_NAMES = Object.freeze(["一", "二", "三", "四", "五", "六", "七", "八", "九"]);
const SPELL_RING_SLOT_CAPACITY = Object.freeze([4, 3, 3, 3, 4, 2, 2, 1, 1]);
// 契約魔法卡（兼職 C6）：契約法術位和其他職業的法術位都有時另一張卡（#pactslot-row、#pactslot-{n}；契術師表最多 4 格），
// 存檔只記用了幾格（character-migrations.js 的 __pactSlotsUsed）。只有契約法術位時照舊放在那一環的卡片裡，不出現這張卡。
const PACT_SLOT_CAPACITY = 4;
// 存檔只記每環已用幾格（character-migrations.js 的 __spellSlotsUsed），所以這裡加減格子不影響存檔格式。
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
      ${Array.from({ length: maxSlots }, (_, index) => `<input type="checkbox" id="spellslot${ring}-${index + 1}" data-character-field>`).join("")}
    </div>
    </div>
    <div id="${pickedId}" class="spell-picked-content">未準備此環法術</div>
    </section>`).join("") + `
    <section class="spell-picked-box spell-overview-card spell-pact-card" data-spell-disclosure="pact" hidden>
    <div class="spell-overview-card-heading">
      <h4 class="spell-picked-heading"><button type="button" class="spell-overview-toggle" aria-expanded="true" aria-controls="picked-pact"><span class="spell-overview-arrow" aria-hidden="true">▸</span><span id="pactslot-title">契約魔法</span></button></h4>
    <div id="pactslot-row" class="spell-overview-slot-checks" role="group" aria-label="契約法術位；勾選表示已消耗">
      ${Array.from({ length: PACT_SLOT_CAPACITY }, (_, index) => `<input type="checkbox" id="pactslot-${index + 1}" data-character-field>`).join("")}
    </div>
    </div>
    <div id="picked-pact" class="spell-picked-content spell-picked-content--empty">短休或長休後恢復。</div>
    </section>`;
})();

// 起始職業那一筆（等級未填時算 0 級；沒選職業時 null）。兼職時每個法術屬於某個職業（spellClass，C6），找職業用 getSpellCastingClassEntryFor()。
function getSpellCastingClassEntry() {
  return window.getCharacterStartingClassEntry?.(null, { blank: 0 }) || null;
}

// 兼職（C6）：會施法的職業（職業＋子職，含契約；起始職業在前，等級未填時算 0 級）。
function getSpellCastingClassEntries() {
  return window.getCharacterCasterEntries?.(null, { blank: 0 }) || [];
}

// 兩個以上職業會施法：法術頁的施法能力逐職業一列、準備法術視窗有職業頁籤、名額逐職業。
function isMulticlassCasting() {
  return getSpellCastingClassEntries().length > 1;
}

// 角色某個職業那一筆（classId 空字串＝起始職業）；角色沒有這個職業時 null。
function getSpellCastingClassEntryFor(classId) {
  const entries = window.getCharacterClassEntries?.(null, { blank: 0 }) || [];
  return classId ? entries.find(entry => entry.classId === classId) || null : entries[0] || null;
}

// 沒指定職業時準備法術用的職業：第一個會施法的職業（起始職業不會施法時是第一個會施法的兼職）；都不會施法時是起始職業。
function getDefaultSpellCastingClassEntry() {
  return getSpellCastingClassEntries()[0] || getSpellCastingClassEntry();
}

function getSpellClassLabel(classId) {
  return window.getClassRules?.(classId)?.name || classOptions.find(option => option.value === classId)?.text || classId;
}

// 「德魯伊和法師」「契術師、術士和吟遊詩人」。
function joinChineseList(items, conjunction = "和") {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join("、")}${conjunction}${items[items.length - 1]}`;
}

// 子職讓職業施法（成為施法者，B2）：{ subclassName, list, listLabel, abilityLabel, active }；不是時 null。
// active：已到子職取得的等級（有施法能力）；子職找不到或職業本身會施法時 null。
function getSubclassCasterInfo(entry = getSpellCastingClassEntry()) {
  const casting = entry ? window.getSubclassSpellcastingRules?.(entry.classId, entry.subclassId) : null;
  if (!casting) return null;
  const subclass = (window.getClassRules?.(entry.classId)?.subclasses || []).find(item => item.id === entry.subclassId);
  return { subclassName: subclass?.name || "", list: casting.list, listLabel: getSpellClassLabel(casting.list),
    ...(casting.changeNote ? { changeNote: casting.changeNote } : {}),
    abilityLabel: window.CharacterAbilityLabels?.[casting.ability] || "", active: window.getClassEntrySpellcasting?.(entry) !== "none" };
}

// options.manual 供準備法術視窗依草稿模式列出候選。
// options.classId（兼職，C6）：看那個職業的法術清單與法術位；沒給時是第一個會施法的職業。
function getAvailableSpellSourceClasses(level, options = {}) {
  const classChoices = getSpellSourceClassOptions();
  if (options.manual ?? window.SpellManagement?.isManual()) return classChoices.filter(option => getClassSpells(option.value, level).length);
  const entry = options.classId ? getSpellCastingClassEntryFor(options.classId) : getDefaultSpellCastingClassEntry();
  const spellLevel = level === "cantrips" ? 0 : Number(level);
  // 環階看角色職業的法術位（職業＋子職）；一環以上另列能力開放的其他法表（吟遊詩人「魔法奧祕」），戲法只有自己的職業。
  if (!entry || !classCanAccessSpellLevel(entry, spellLevel)) return [];
  const characterClass = entry.classId;
  // 戲法只有自己的法術清單（子職讓職業施法時是子職選的清單）。
  const baseList = window.getClassBaseSpellListId?.(characterClass, entry.subclassId) || characterClass;
  const lists = spellLevel > 0 ? window.getClassSpellListIds?.(characterClass, entry.level, entry.subclassId) || [baseList] : [baseList];
  return classChoices.filter(option => lists.includes(option.value));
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
    return `<input type="checkbox" id="${id}" class="free-spell-use-check" aria-label="${escapeHtml(spec.label)} ${index + 1}/${spec.count}" title="${escapeHtml(spec.label)}"${checked} data-character-field>`;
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

// 兼職（C6 的 B4）：兩個以上職業會施法時，玩家準備的法術標職業的一字縮寫（[德]、[法]），title 寫「職業：法師」；其他時候不標。
function renderPickedSpellClassTag(entry) {
  if (!entry || entry.spellSource || !isMulticlassCasting() || window.SpellManagement?.isManual()) return "";
  const classId = window.SpellManagement?.spellClassOf?.(entry) || entry.spellClass || "";
  if (!classId) return "";
  const short = window.getClassShortName?.(classId, "narrow") || getSpellClassLabel(classId).slice(0, 1);
  return `<span class="spell-picked-source-tag" title="職業：${escapeHtml(getSpellClassLabel(classId))}">[${escapeHtml(short)}]</span>`;
}

function getPickedSpellSourceTag(entry) {
  if (entry?.sourceTag) return entry.sourceTag;
  if (entry?.spellSource === RACE_SPELL_SOURCE) return "種族";
  if (entry?.spellSource === SUBCLASS_SPELL_SOURCE) return "子職";
  if (entry?.spellSource === CLASS_SPELL_SOURCE) return "職業";
  if (entry?.spellSource === MAGIC_INITIATE_SOURCE) return Number(entry.sourcePriority) === 10 ? "背景" : "專長";
  return "";
}

function hasDruidNaturalRecoverySpells(entry) {
  const druid = getSpellCastingClassEntryFor("druid");
  const level = druid?.level || 0;
  if (!window.hasClassFeature?.("druid", "druid-natural-recovery", level, druid?.subclassId)) return false;
  // 長休改選地貌或降低等級後，原先開啟的卡片可能已失去這個來源。
  return getSubclassSpellGrantSpecsFor("druid", level).some(spec => typeof spec.ring === "number" && spec.ring >= 1
    && (!entry || (spec.key === entry.sourceKey && spec.spellId === entry.spellId)));
}

function isDruidLandSpellEntry(entry) {
  return entry?.spellSource === SUBCLASS_SPELL_SOURCE && entry.level > 0
    && entry.spellClass === "druid" && hasDruidNaturalRecoverySpells(entry);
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
      label: `自然恢復：${SpellCatalog.getSpell(entry.spellId)?.nameZh || "大地結社法術"}的免費施法次數已使用`, title: "自然恢復；長休恢復", text: "免費（共用）" });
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
  const count = window.SpellCatalog?.privateSpellCount;
  const nextText = hasDuplicates ? DUPLICATE_SPELL_LIST_NOTE
    : count ? `本機法術庫另含 ${count} 道私人法術。` : DEFAULT_SPELL_LIST_NOTE;
  if (note.textContent !== nextText) note.textContent = nextText;
  note.classList.toggle("spell-note-muted--warning", hasDuplicates);
}

document.getElementById("spell-prepare")?.addEventListener("click", event => window.Spellbook?.openPreparedManager(event.currentTarget));
document.getElementById("spellcasting-ability")?.addEventListener("change", () => updatePreparedSpellCounts());

// 施法屬性欄與其顯示條件相同：有施法來源（或手動管理）時顯示並須選好；欄位隱藏時不要求。
// 兼職（C6 的 A6）：起始職業以外會施法的職業也要選好施法屬性；第一列（#spellcasting-ability）只在它出現時才要求。
function getMissingSpellcastingAbilityClasses() {
  return getMulticlassCastingRowClasses().filter(entry => !window.getCharacterSpellcastingAbility?.(entry.classId)).map(entry => entry.classId);
}

function getPreparedSpellRequirement() {
  const complete = hasCompletePrimaryCharacterSelections();
  const primaryNeeded = typeof isPrimarySpellcastingRowNeeded !== "function" || isPrimarySpellcastingRowNeeded();
  const abilityMissing = hasSpellcastingCapability() && primaryNeeded && !document.getElementById("spellcasting-ability")?.value;
  const missingClasses = getMissingSpellcastingAbilityClasses();
  if (complete && missingClasses.length) {
    const startingClass = getSpellCastingClassEntry()?.classId || "";
    const startingCasts = getSpellCastingClassEntries().some(entry => entry.classId === startingClass);
    // 第一列也沒選時一起寫（起始職業不會施法時那一列叫「其他來源」）。
    const names = [...(abilityMissing ? [startingCasts ? getSpellClassLabel(startingClass) : OTHER_SPELL_SOURCE_LABEL] : []),
      ...missingClasses.map(getSpellClassLabel)];
    return `請先選好${joinChineseList(names)}的施法屬性，才能使用『準備法術』。`;
  }
  if (complete && !abilityMissing) return "";
  const current = getSpellCastingClassEntry();
  const caster = getSubclassCasterInfo(current);
  const customClass = window.getClassRules?.(current?.classId);
  const customAbility = customClass?.source === "user" ? window.CharacterAbilityLabels?.[customClass.spellcastingAbility] : "";
  const grantedAbility = customClass?.spellcasting === "none" && !caster && !window.SpellManagement?.isManual()
    ? window.CharacterAbilityLabels?.[window.getClassUsualSpellcastingAbility?.(current)] : "";
  // 子職讓職業施法時帶出子職寫的施法屬性（只是文字，不自動選；B1 Q1）。
  const abilityHint = !abilityMissing ? ""
    : caster?.active && caster.subclassName && caster.abilityLabel ? `（${caster.subclassName}使用${caster.abilityLabel}）`
      : customAbility ? `（${customClass.name}使用${customAbility}）`
        : grantedAbility ? `（職業特性給予的法術使用${grantedAbility}）` : "";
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
  // 兼職職業那一列沒選施法屬性（C6）：第一列已選好時標那一列的下拉。
  const missingClass = getMissingSpellcastingAbilityClasses()[0];
  const primaryMissing = !document.getElementById("spellcasting-ability")?.value
    && (typeof isPrimarySpellcastingRowNeeded !== "function" || isPrimarySpellcastingRowNeeded());
  if (missingClass && !primaryMissing) return { tab: "spells", selector: `#spellcasting-ability-mc-${missingClass}` };
  return { tab: "spells", selector: "#spellcasting-ability" };
}

// 兼職（C6）：超額提醒逐職業（「法師：已準備 7／6，超出 1 個。」）。
function updateMulticlassPreparedWarnings(status) {
  const api = window.SpellManagement;
  if (!api || !status) return;
  const warnings = [];
  (api.getLimitsByClass?.() || []).forEach(limits => {
    const name = getSpellClassLabel(limits.classId);
    const entry = getSpellCastingClassEntryFor(limits.classId);
    const limit = entry ? window.getPreparedSpellLimit(entry) : null;
    const { prepared = 0, cantrips = 0 } = api.getPreparationCounts(undefined, { classId: limits.classId }) || {};
    if (limit !== null && prepared > limit) warnings.push(`${name}：已準備 ${prepared}／${limit}，超出 ${prepared - limit} 個。`);
    if (Number.isFinite(limits.cantrips) && cantrips > limits.cantrips) warnings.push(`${name}：戲法 ${cantrips}／${limits.cantrips}，超出 ${cantrips - limits.cantrips} 個。`);
  });
  if (warnings.length) warnings.push("請在『準備法術』取消選取；回到上限內才能新增。");
  const players = api.getPlayerEntries() || [];
  const unavailable = players.filter(entry => !api.getBlockingSpellSources(entry.spellId, { classId: api.spellClassOf(entry) }).length
    && !api.isEntryAvailable(entry)).length;
  if (unavailable) warnings.push(`另保留 ${unavailable} 個目前不可用的選擇，恢復資格後即可使用；可在『準備法術』查看或取消。`);
  if (warnings.length) { status.textContent = warnings.join(" "); status.hidden = false; }
}

function updatePreparedSpellCounts() {
  preparedSpellCountsPending = characterUpdateDepth > 0;
  if (preparedSpellCountsPending) return;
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
  const castingEntry = getDefaultSpellCastingClassEntry();
  const classValue = castingEntry?.classId || "";
  const label = getSpellClassLabel(classValue);
  const currentList = document.getElementById("spell-current-list");
  const caster = getSubclassCasterInfo(castingEntry);
  const listLabel = caster?.active ? caster.listLabel : label;
  const multiCasting = isMulticlassCasting();
  if (currentList) {
    // 與施法能力表的職業欄共用顯示條件。只有兼職職業會施法時，表上也有職業名。
    currentList.hidden = getMulticlassCastingRowClasses().length > 0;
    const source = manual ? "手動管理" : !classValue ? "請先選擇職業" : hasSpellcastingCapability() ? listLabel : "無";
    currentList.textContent = currentList.hidden ? "" : `法術清單：${source}`;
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
    const allLimits = multiCasting ? window.SpellManagement?.getLimitsByClass?.() || [] : [window.SpellManagement?.getLimits({ classId: classValue })];
    empty.hidden = !complete || entries.length > 0 || (!manual && !allLimits.some(limits => limits?.cantrips || limits?.prepared));
    empty.textContent = manual ? "手動管理清單尚無法術，請使用『準備法術』加入。"
      : multiCasting ? "尚未準備法術，請使用『準備法術』加入。" : "尚未準備此職業的法術，請使用『準備法術』加入。";
  }
  if (manual) return;
  if (multiCasting) {
    updateMulticlassPreparedWarnings(status);
    return;
  }
  const limit = window.getPreparedSpellLimit(castingEntry || { classId: classValue, level: 0, subclassId: "" });
  const api = window.SpellManagement;
  const players = api?.getPlayerEntries() || [];
  const { prepared = 0, cantrips = 0 } = api?.getPreparationCounts(undefined, { classId: classValue }) || {};
  const cantripLimit = api?.getLimits({ classId: classValue }).cantrips;
  const unavailable = players.filter(entry => !api.getBlockingSpellSources(entry.spellId, { classId: api.spellClassOf(entry) }).length
    && !api.isEntryAvailable(entry)).length;
  const warnings = [];
  if (limit !== null && prepared > limit) warnings.push(`已準備 ${prepared}／${limit}，超出 ${prepared - limit} 個。`);
  if (Number.isFinite(cantripLimit) && cantrips > cantripLimit) warnings.push(`戲法 ${cantrips}／${cantripLimit}，超出 ${cantrips - cantripLimit} 個。`);
  if (warnings.length) warnings.push("請在『準備法術』取消選取；回到上限內才能新增。");
  // 找不到角色選的自創子職時，法術頁上方那一句已經寫了保留幾個（sheet-checks.js 的 isMissingUserSubclassWithSpells()），這裡不重複。
  if (unavailable && !window.isMissingUserSubclassWithSpells?.()) warnings.push(`另保留 ${unavailable} 個目前不可用的選擇，恢復資格後即可使用；可在『準備法術』查看或取消。`);
  if (status && castingEntry?.level && warnings.length) { status.textContent = warnings.join(" "); status.hidden = false; }
}


const PICKED_SPELL_MEASURE_CLASS = "is-measuring-spells";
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
      list.classList.add(PICKED_SPELL_MEASURE_CLASS);
      const widths = items.map(item => Math.ceil(item.getBoundingClientRect().width));
      list.classList.remove(PICKED_SPELL_MEASURE_CLASS);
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
      const source = (entry.resourceKey || (spec && ["class", "subclass"].includes(entry.spellSource))) && entry.sourceKey
        ? ` data-spell-source-key="${escapeHtml(entry.sourceKey)}"` : "";
      return `<span class="spell-picked-item"><button type="button" class="spell-picked-jump" data-spell-read="${escapeHtml(entry.spellId)}"${source}>${escapeHtml(spell?.nameZh || SpellCatalog.getMissingSpellLabel(entry.spellId))}</button>${sourceTag ? renderPickedSpellSourceTag(sourceTag) : renderPickedSpellClassTag(entry)}${spec ? renderFreeSpellUseChecks(spec, checkedState) : ""}</span>`;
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
  if (!trigger) return;
  const { spellRead, spellSourceKey } = trigger.dataset;
  const entry = spellSourceKey && window.SpellManagement.getSheetEntries({ availableOnly: true })
    .find(item => item.spellId === spellRead && item.sourceKey === spellSourceKey);
  window.Spellbook?.openReadOnly(spellRead, trigger, { entry });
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
  const complete = hasCompletePrimaryCharacterSelections();
  const { slots, pact } = complete ? getCharacterSpellSlotState() : { slots: [], pact: null };
  SPELL_RING_CONFIGS.forEach(({ ring, pickedId }) => {
    const card = document.getElementById(pickedId)?.closest(".spell-picked-box");
    if (card) card.hidden = !slots[ring - 1] && !entries.some(entry => entry.level === ring);
  });
  const pactCard = document.getElementById("picked-pact")?.closest(".spell-picked-box");
  if (pactCard) pactCard.hidden = !pact;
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

// 角色的法術位（兼職合併、契約另算；character-rules.js 的 getCharacterSpellSlots，等級未填時算 0 級）。
function getCharacterSpellSlotState() {
  return window.getCharacterSpellSlots?.(null, { blank: 0 })
    || { slots: getSpellSlotCounts(getSpellCastingClassEntry() || { classId: "", level: 0, subclassId: "" }), pact: null, slotsArePact: false };
}

let previousSpellSlotSignature = null;
let renderedSpellSlotLayout = null;
let unavailableRegularSpellSlotsUsed = {};

function clearSpellSlotBankMemory() {
  renderedSpellSlotLayout = null;
  unavailableRegularSpellSlotsUsed = {};
}

function getFoldedPactSlotRing(layout) {
  return layout.slotsArePact ? layout.slots.findIndex(count => count > 0) + 1 : 0;
}

function collectSpellSlotBanks(layout = renderedSpellSlotLayout || getCharacterSpellSlotState()) {
  const ordinary = collectUsedCounts(getSpellSlotBoxGroups().map(([ring, boxes]) => [ring, boxes.filter(box => !box.disabled)]));
  const pactRing = getFoldedPactSlotRing(layout);
  const pact = pactRing ? ordinary[pactRing] || 0 : getPactSlotBoxes().filter(box => !box.disabled && box.checked).length;
  const regular = { ...unavailableRegularSpellSlotsUsed };
  if (!pactRing) Object.entries(ordinary).forEach(([ring, count]) => { regular[ring] = (regular[ring] || 0) + count; });
  return { regular, pact, unavailableRegular: { ...unavailableRegularSpellSlotsUsed } };
}

function restoreSpellSlotBanks(banks, layout = renderedSpellSlotLayout || getCharacterSpellSlotState(), previous = null) {
  const pactRing = getFoldedPactSlotRing(layout);
  const missing = window.getCharacterCustomClassStatus?.().missing;
  const ordinary = {};
  const unavailable = {};
  const capacity = (view, ring) => !view.slotsArePact ? view.slots[Number(ring) - 1] || 0 : 0;
  Object.entries(banks.regular).forEach(([ring, count]) => {
    const current = capacity(layout, ring);
    // 仍缺職時已凍結的用量只用新增加的容量解凍，避免吃掉玩家已恢復的可見格。
    const restored = previous ? Math.max(0, current - capacity(previous, ring)) : 0;
    const held = missing ? Math.min(count, Math.max(0, (banks.unavailableRegular?.[ring] || 0) - restored)) : 0;
    const visible = Math.min(current, count - held);
    if (visible > 0) ordinary[ring] = visible;
    if (missing && count > visible) unavailable[ring] = count - visible;
  });
  const visibleUses = pactRing ? { [pactRing]: banks.pact } : ordinary;
  restoreUsedCounts(getSpellSlotBoxGroups().map(([ring, boxes]) => [ring, boxes.filter(box => !box.disabled)]), visibleUses);
  getPactSlotBoxes().forEach((box, index) => { box.checked = !box.disabled && index < banks.pact; });
  unavailableRegularSpellSlotsUsed = unavailable;
}

function sameSpellSlotLayout(a, b) {
  return a.slotsArePact === b.slotsArePact && a.pact?.level === b.pact?.level && a.pact?.count === b.pact?.count
    && a.slots.every((count, index) => count === b.slots[index]);
}

// 換職業或等級時清掉法術位勾選；兼職（C6）的職業與職業等級改了也算（加入、移除、換職業、改等級；數值頁的兼職區塊不觸發
// #class／#level 的 change，由 updateSpellsByClassLevel() 呼叫這裡比對）。
function resetSpellSlotsAfterCharacterChange() {
  const classValue = document.getElementById("class")?.value || "";
  const level = document.getElementById("level")?.value || "";
  const others = (window.getCharacterMulticlassState?.()?.classes || []).map(entry => [entry.classId, entry.level]);
  const signature = JSON.stringify([classValue, level, others]);
  const changed = previousSpellSlotSignature !== null && signature !== previousSpellSlotSignature;
  previousSpellSlotSignature = signature;
  if (!changed || autosaveSuspended) return;
  clearSpellSlotBankMemory();
  document.querySelectorAll("#spell-slot-management-wrap input[type='checkbox']:not(.spell-slot-placeholder)").forEach(box => { box.checked = false; });
}

// ── 施法能力逐職業一列（兼職 C6，MULTICLASS-PLAN 決定 24、C6 的 A2） ──
// 開了兼職、而且起始職業以外還有會施法的職業時才有：第一列照舊是 #spellcasting-ability 那四格（起始職業；起始職業不會施法時叫「其他來源」，
// 只在專長、種族、給予法術用得到時出現，見 sheet-checks.js 的 isPrimarySpellcastingRowNeeded()），下面每個會施法的兼職職業一列：
// 施法屬性下拉是 __multiclass 那一筆 options 的鏡像（data-state-transient），三個數字唯讀、一律照算（C6 的 B1）。
const OTHER_SPELL_SOURCE_LABEL = "其他來源";
const OTHER_SPELL_SOURCE_TIP = "種族與專長給予的法術若有另選施法屬性，就用該屬性計算。其餘沿用這一列的數字。";

// 兩個以上的列要顯示職業名稱：開了兼職、起始職業以外有會施法的職業。
function getMulticlassCastingRowClasses() {
  if (!window.isCharacterMulticlassEnabled?.()) return [];
  const startingClass = getSpellCastingClassEntry()?.classId || "";
  return getSpellCastingClassEntries().filter(entry => entry.classId !== startingClass);
}

function syncCastingAbilityOptions(select, entry, saved = select.value) {
  const ids = window.getClassSpellcastingAbilityIds(entry);
  // 暫缺作品時保留已存的設定，不開放其他力敏體選項。
  const missing = entry?.missing || (select.id === "spellcasting-ability" && !entry?.subclassId
    && (document.getElementById("subclass")?.value.startsWith("user-sc-")
      || window.getMissingSubclassSources?.().some(source => source.classId === entry?.classId)));
  const retained = missing && !ids.includes(saved) && Object.hasOwn(CharacterAbilityLabels, saved) ? saved : "";
  const options = retained ? [...ids, retained] : ids;
  if (select.options.length === options.length + 1 && options.every((id, i) => select.options[i + 1].value === id)) return;
  select.replaceChildren(new Option("待選", ""), ...options.map(id => {
    const option = new Option(CharacterAbilityLabels[id], id);
    option.disabled = id === retained;
    return option;
  }));
  select.value = options.includes(saved) ? saved : "";
}

function buildSpellCastingClassRow(classId) {
  const label = getSpellClassLabel(classId);
  const row = document.createElement("div");
  row.className = "spell-casting-stats spell-casting-stats--class spell-casting-stats--multiclass";
  row.dataset.castingClass = classId;
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", `${label}的施法能力`);
  const name = document.createElement("div");
  name.className = "spell-casting-class-name";
  // 還沒選施法屬性時，職業名下面一行灰字「通常用感知」（只提示、不自動帶入；12-02 使用者定案）。
  const hint = document.createElement("span");
  hint.className = "spell-casting-class-name__hint";
  hint.id = `spellcasting-ability-mc-${classId}-hint`;
  hint.hidden = true;
  const body = Object.assign(document.createElement("span"), { className: "spell-casting-class-name__body" });
  body.append(Object.assign(document.createElement("span"), { className: "spell-casting-class-name__label", textContent: label }), hint);
  name.appendChild(body);
  const field = (labelText, control) => {
    const wrap = document.createElement("div");
    wrap.className = "spell-casting-field";
    const title = document.createElement("div");
    title.className = "stat-label";
    title.textContent = labelText;
    wrap.append(title, control);
    return wrap;
  };
  const select = document.createElement("select");
  select.id = `spellcasting-ability-mc-${classId}`;
  select.dataset.stateTransient = "true";
  select.dataset.shareIdentity = "true";
  select.setAttribute("aria-label", `${label}的施法屬性`);
  select.addEventListener("change", () => {
    if (!window.setCharacterSpellcastingAbility?.(classId, select.value)) {
      select.value = window.getCharacterSpellcastingAbility?.(classId) || "";
      return;
    }
    updateSpellCastingClassRows();
    updatePreparedSpellCounts();
    window.dispatchEvent(new CustomEvent("spellmanagementchange", { detail: { castingAbility: true } }));
    if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
  });
  const output = (kind, calculation, text) => {
    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.dataset.stateTransient = "true";
    input.dataset.castingNumber = kind;
    if (calculation) input.dataset.calculation = calculation;
    input.setAttribute("aria-label", `${label}的${text}`);
    return input;
  };
  row.append(name, field("施法屬性", select), field("施法調整", output("modifier", "", "施法調整")),
    field("豁免難度", output("saveDc", "spell-save-dc", "豁免難度")), field("命中加值", output("attack", "spell-attack", "命中加值")));
  return row;
}

function updateRaceCastingChoice() {
  const container = document.getElementById("race-casting-choices");
  if (!container) return;
  const race = document.getElementById("race")?.value || "";
  const choices = window.getRaceRules?.(race)?.castAbilityChoices;
  const select = choices && document.getElementById(raceCastingFieldId(race));
  const spells = select && !window.SpellManagement?.isManual() ? getRacialDerivedSpellSpecs() : [];
  const visible = spells.some(spell => window.UserContent.spellUsesCastingNumbers(spell.spellId));
  for (const label of container.children) label.hidden = !visible || !label.contains(select);
  if (!visible) return;
  const primary = document.getElementById("spellcasting-ability").value;
  const required = primary && !choices.includes(primary);
  select.options[0].textContent = required ? "請選擇施法屬性" : "沿用角色卡";
  if (required && !select.value) select.setAttribute("aria-invalid", "true");
  else select.removeAttribute("aria-invalid");
}

function updateSpellCastingClassRows() {
  const wrap = document.getElementById("spell-casting-stats-wrap");
  const container = document.getElementById("spell-casting-class-rows");
  const primaryName = document.getElementById("spell-casting-primary-name");
  if (!wrap || !container) return;
  const others = getMulticlassCastingRowClasses();
  const show = others.length > 0;
  const starting = getSpellCastingClassEntry();
  const startingClass = starting?.classId || "";
  const primary = document.getElementById("spellcasting-ability");
  if (primary) {
    const previous = primary.value;
    syncCastingAbilityOptions(primary, starting);
    if (previous !== primary.value) updatePrimarySpellCastingStats();
  }
  const startingCasts = getSpellCastingClassEntries().some(entry => entry.classId === startingClass);
  updateRaceCastingChoice();
  wrap.classList.toggle("spell-casting-stats--multiclass", show);
  if (primaryName) {
    primaryName.hidden = !show;
    primaryName.textContent = show ? (startingCasts ? getSpellClassLabel(startingClass) : OTHER_SPELL_SOURCE_LABEL) : "";
    if (show && !startingCasts) primaryName.title = OTHER_SPELL_SOURCE_TIP;
    else primaryName.removeAttribute("title");
  }
  if (show) wrap.setAttribute("aria-label", startingCasts ? `${getSpellClassLabel(startingClass)}的施法能力` : `${OTHER_SPELL_SOURCE_LABEL}的施法能力。${OTHER_SPELL_SOURCE_TIP}`);
  else wrap.setAttribute("aria-label", "施法能力計算");
  container.hidden = !show;
  // 緊湊表（手機排版，12-02 使用者定案）：表頭只出現一次，在第一個看得到的一列（第一列收起時是第一個兼職職業）。
  const headIsPrimary = show && !wrap.hidden;
  wrap.classList.toggle("spell-casting-stats--head", headIsPrimary);
  const wanted = others.map(entry => entry.classId);
  Array.from(container.children).forEach(row => { if (!wanted.includes(row.dataset.castingClass)) row.remove(); });
  wanted.forEach((classId, index) => {
    let row = Array.from(container.children).find(item => item.dataset.castingClass === classId);
    if (!row) row = buildSpellCastingClassRow(classId);
    if (container.children[index] !== row) container.insertBefore(row, container.children[index] || null);
    const ability = window.getCharacterSpellcastingAbility?.(classId) || "";
    const select = row.querySelector("select");
    syncCastingAbilityOptions(select, others[index]);
    if (select.value !== ability) select.value = ability;
    select.disabled = window.SHARE_MODE === true;
    // 職業（子職讓它施法時是子職）通常用的施法屬性：只在還沒選時提示。
    const usual = window.getClassUsualSpellcastingAbility?.(others[index]) || "";
    const hint = row.querySelector(".spell-casting-class-name__hint");
    hint.textContent = usual ? `通常用${window.CharacterAbilityLabels?.[usual] || ""}` : "";
    hint.hidden = Boolean(ability) || !usual;
    if (hint.hidden) select.removeAttribute("aria-describedby");
    else select.setAttribute("aria-describedby", hint.id);
    const breakdown = ability && typeof getSpellCastingBreakdown === "function" ? getSpellCastingBreakdown(ability) : null;
    const signed = value => (typeof formatSignedValue === "function" ? formatSignedValue(value) : `${value >= 0 ? "+" : ""}${value}`);
    const values = { modifier: breakdown ? signed(breakdown.modifier) : "—", saveDc: breakdown ? String(breakdown.saveDc.total) : "—",
      attack: breakdown ? signed(breakdown.attack.total) : "—" };
    row.classList.toggle("spell-casting-stats--head", !headIsPrimary && index === 0);
    row.querySelectorAll("[data-casting-number]").forEach(input => {
      input.value = values[input.dataset.castingNumber];
      if (ability) input.dataset.spellAbility = ability;
      else delete input.dataset.spellAbility;
    });
  });
}

// 契約魔法卡的格子（pact 是 { level, count }，null 時全部收起並取消勾選）。
function updatePactSlotRow(pact) {
  const row = document.getElementById("pactslot-row");
  if (!row) return;
  const count = pact?.count || 0;
  const ringName = pact ? SPELL_RING_CONFIGS[pact.level - 1]?.name || `${pact.level} 環` : "";
  const title = document.getElementById("pactslot-title");
  if (title) title.textContent = pact ? `契約魔法・${ringName}` : "契約魔法";
  row.setAttribute("aria-label", pact ? `契約法術位（${ringName}）；勾選表示已消耗` : "契約法術位；勾選表示已消耗");
  row.classList.toggle("is-hidden", !hasCompletePrimaryCharacterSelections());
  Array.from(row.querySelectorAll("input[type='checkbox']")).forEach((box, index) => {
    const visible = index < count;
    box.style.display = visible ? "" : "none";
    box.disabled = !visible;
    box.setAttribute("aria-label", `契約法術位 ${index + 1} 已消耗`);
    if (!visible) box.checked = false;
  });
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
  // 法術位看會施法的職業（職業＋子職；等級未填時 0 級），兼職時合併、契約另算（C6）。
  resetSpellSlotsAfterCharacterChange();
  const layout = getCharacterSpellSlotState();
  const { slots: slotCounts, pact } = layout;
  const status = window.getCharacterCustomClassStatus?.();
  const previous = renderedSpellSlotLayout;
  const adjustBanks = status?.hasCustom && previous
    && (!sameSpellSlotLayout(previous, layout) || previous.missing !== status.missing);
  const banks = adjustBanks ? collectSpellSlotBanks(previous) : null;
  const hasSlots = slotCounts.some(Boolean) || Boolean(pact);

  const noSlotsMessage = document.getElementById("no-spell-slots-message");
  if (noSlotsMessage) noSlotsMessage.classList.toggle("is-hidden", !complete || hasSlots || !canCast);
  updateSpellOverviewManagementVisibility();
  updateSpellSlotRows(slotCounts);
  updatePactSlotRow(pact);
  renderedSpellSlotLayout = { ...layout, missing: status?.missing === true };
  if (banks) restoreSpellSlotBanks(banks, layout, previous);
  updateSpellCastingClassRows();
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

// 私人查閱文字以純文字顯示，保留段落與換行，不解析 HTML 或擲骰語法。
function createReferencePanel({ header, body }, english) {
  const panel = document.createElement("div");
  panel.className = "spell-version__srd";
  if (header) {
    const title = document.createElement("div");
    title.className = "spell-version__srd-header";
    title.innerText = header;
    panel.appendChild(title);
  }
  const content = document.createElement("div");
  content.className = "spell-version__srd-body";
  if (english) panel.lang = "en";
  for (const paragraph of body.trim().split(/\n{2,}/)) {
    // 純文字表格以標題獨立一行，接著是以 Tab 分欄的欄名及各列。
    if (paragraph.includes("\t")) {
      const [caption, ...lines] = paragraph.split("\n");
      const rows = lines.map(line => line.split("\t"));
      if (!caption.includes("\t") && rows.length >= 2 && rows[0].length > 1 && rows.every(row => row.length === rows[0].length)) {
        const table = document.createElement("table");
        table.className = "spell-srd-table";
        table.createCaption().textContent = caption;
        const head = table.createTHead().insertRow();
        for (const label of rows[0]) {
          const th = document.createElement("th");
          th.scope = "col";
          th.textContent = label;
          head.appendChild(th);
        }
        const tbody = table.createTBody();
        for (const cells of rows.slice(1)) {
          const row = tbody.insertRow();
          for (const cell of cells) row.insertCell().textContent = cell;
        }
        content.appendChild(table);
        continue;
      }
    }
    const p = document.createElement("p");
    p.innerText = paragraph;
    content.appendChild(p);
  }
  panel.appendChild(content);
  return panel;
}

// 預設顯示網站版。公開 SRD 版第一次切換時才載入，私人查閱版隨私人包提供。
// 沒有網站版時直接顯示第一份查閱文字。onChange 供內容改變後重排視窗。
function createContentVersionView({ renderSite, loadSrd, references, spell = false, onChange = null,
  siteLabel = "網站版", renderOriginal = null }) {
  const view = document.createElement("div");
  view.className = "spell-version";
  const versions = [];
  if (renderSite) {
    const site = document.createElement("div");
    site.className = "spell-version__site";
    renderSite(site);
    versions.push(["site", siteLabel, site]);
  }
  if (renderOriginal) {
    const original = document.createElement("div");
    original.className = "spell-version__site";
    original.lang = "en";
    renderOriginal(original);
    versions.push(["en", "原文", original]);
  }
  // 法術的兩個 SRD 分頁共用延遲載入檔，各自保留已排好的內容。物品仍只有 SRD 譯文。
  function addSrdVersion(key, label, english = false) {
    const panel = document.createElement("div");
    panel.className = "spell-version__srd";
    if (english) panel.lang = "en";
    const note = text => Object.assign(document.createElement("p"), { className: "spell-note-muted", textContent: text });
    let loaded = false;
    const render = async () => {
      if (loaded) return;
      loaded = true;
      panel.replaceChildren(note(label + "載入中…"));
      const source = await loadSrd().catch(() => null);
      const text = english ? source?.en : source;
      if (!text) {
        loaded = false;
        panel.replaceChildren(note(label + "載入失敗，請檢查網路連線後再切換一次。"));
        onChange?.(key);
        return;
      }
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
      panel.replaceChildren(...parts, body, Object.assign(document.createElement("p"), {
        className: "spell-version__attribution", textContent: english ? "SRD 5.2.1 (CC BY 4.0)" : "譯自 SRD 5.2.1（CC BY 4.0）"
      }));
      onChange?.(key);
    };
    versions.push([key, label, panel, render]);
  }
  if (loadSrd) {
    addSrdVersion("srd", spell ? "SRD" : "SRD 版");
    if (spell && renderSite) addSrdVersion("en", "原文", true);
  }
  for (const [key, label] of [["reference", "PHB"], ["referenceEn", "原文"]]) {
    const text = references?.[key];
    if (text?.body.trim()) versions.push([key, label, createReferencePanel(text, key === "referenceEn")]);
  }
  if (versions.length <= 1) {
    if (versions.length) {
      view.appendChild(versions[0][2]);
      versions[0][3]?.();
    }
    return view;
  }
  const tabs = document.createElement("div");
  tabs.className = "spell-version__tabs";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "說明版本");
  const buttons = versions.map(([version, label]) => {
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
  buttons.forEach((button, index) => {
    if (index) tabs.appendChild(separator.cloneNode(true));
    tabs.appendChild(button);
  });
  const show = version => {
    buttons.forEach(button => {
      const active = button.dataset.spellVersion === version;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    versions.forEach(([key, , panel, render]) => {
      panel.hidden = version !== key;
      if (!panel.hidden) render?.();
    });
  };
  buttons.forEach(button => button.addEventListener("click", () => {
    show(button.dataset.spellVersion);
    onChange?.(button.dataset.spellVersion);
  }));
  show(versions[0][0]);
  view.append(tabs, ...versions.map(([, , panel]) => panel));
  return view;
}

// 法術詳情共用同一個入口，沒有查閱文字（例如自創法術）時只畫網站版。
function createSpellVersionView(spellId, renderSite) {
  const references = window.SpellCatalog?.getPrivateReferences?.(spellId);
  const hasSrd = !references?.reference && window.SpellCatalog?.hasSrdText?.(spellId);
  return createContentVersionView({
    renderSite,
    spell: true,
    loadSrd: hasSrd ? () => window.SpellCatalog.loadSrdText(spellId) : null,
    references
  });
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
  "summon-dragon": Object.freeze([
    ["龍族靈體", "draconic_spirit"]
  ]),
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
// createCardElement 可畫出怪物資料庫裡的卡與內建法術附帶的召喚物。
function openBeastReference(beastKey, trigger, title = trigger?.textContent || "", cast = null) {
  const card = window.BestiaryViewer?.createCardElement?.(beastKey, { cast }) || null;
  if (!card || !window.AppDialog) return null;
  const content = document.createElement("div");
  content.className = "spell-readonly-beast";
  content.appendChild(card);
  return window.AppDialog.showContent({ title, content, variant: "spell-readonly",
    confirmLabel: "關閉", trigger, allowNested: true, stackOnTrigger: true });
}

function createBeastReferenceButton(label, beastKey, cast = null) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "spell-readonly-reference";
  button.dataset.beast = beastKey;
  button.textContent = label;
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", event => {
    event.stopPropagation();
    openBeastReference(beastKey, button, label, cast);
  });
  return button;
}

// 怪物目錄的索引已包含召喚物可選的生物類型。施法時不必先載入完整資料卡。
function getSpellSummonTypes(spellId) {
  return SPELL_BEAST_REFERENCES[spellId]?.flatMap(([, id]) => {
    const row = window.BestiaryCatalog?.getRow(id);
    return row?.summon && Array.isArray(row.type)
      ? row.type.map(key => [key, window.BestiaryCatalog.labels.TYPE[key]]) : [];
  }) || [];
}

function getSpellSummonReferences(spellId) {
  return SPELL_BEAST_REFERENCES[spellId]?.filter(([, id]) => window.BestiaryCatalog?.getRow(id)?.summon) || [];
}

// 法術附帶的形態和怪物目錄中的靈體共用判定，不必建立按鈕才能分辨傷害來源。
function hasSpellSummon(spellId) {
  return Boolean(window.SpellCatalog?.getCastMetadata?.(spellId)?.summon || getSpellSummonReferences(spellId).length);
}

// 只將內建法術附帶或目錄標為召喚物的資料卡帶進施法確認與結果視窗。
function createSpellSummonButtons(spellId, level, { numbers, storedSpell, damageType, summonForm, halfSummonHp, committed = false } = {}) {
  const summon = window.SpellCatalog?.getCastMetadata?.(spellId)?.summon;
  const references = getSpellSummonReferences(spellId);
  if (!summon && !references?.length) return [];
  const cast = {
    locked: true, committed, values: {
      法術環階: level, 法術命中: numbers?.attackBonus, 法術DC: numbers?.saveDc, damageType, summonForm, halfSummonHp,
      熟練: numbers?.proficiencyBonus ?? (storedSpell ? undefined : window.getProficiencyBonus?.())
    }
  };
  if (summon) {
    const form = summon.forms.find(item => item.id === summonForm)
      || summon.forms.find(item => damageType && item.damageType === damageType);
    const label = form ? `${summon.name}（${form.name}）` : summon.name;
    return [createBeastReferenceButton(label, spellId, { ...cast, summon, summonForm: form?.id })];
  }
  const type = getSpellSummonTypes(spellId).find(([key]) => key === summonForm)?.[1];
  return references.map(([label, id]) => createBeastReferenceButton(type ? `${label}（${type}）` : label, id, cast));
}

// 法術說明的網站版：「- 」清單、野獸資料按鈕，其餘文字交給 appendText（預設保留換行；跑團另外加擲骰按鈕）。
function appendSpellDescription(container, spellId, raw, appendText = appendSpellDescTextWithBreaks, { hideSummonLinks = false } = {}) {
  if (window.RuleReferences && window.SpellCatalog?.isUserSpell?.(spellId)) {
    appendSpellDescContent(container, raw, (node, text) => window.RuleReferences.appendText(node, text, appendText));
    return container;
  }
  const summon = !hideSummonLinks && window.SpellCatalog?.getCastMetadata?.(spellId)?.summon;
  const beasts = summon ? [[summon.name, spellId]]
    : SPELL_BEAST_REFERENCES[spellId]?.filter(([, id]) => !hideSummonLinks || !window.BestiaryCatalog?.getRow(id)?.summon);
  if (!beasts?.length) {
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
      target.appendChild(createBeastReferenceButton(match[0], keys.get(match[0]), summon ? { summon } : null));
      cursor = match.index + match[0].length;
    }
    if (cursor < text.length) appendText(target, text.slice(cursor));
  });
  return container;
}
