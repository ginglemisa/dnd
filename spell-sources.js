/**
 * 衍生法術來源：魔法學徒、書之魔契、魔法發現、種族／子職／職業／祈喚的自動準備法術（傳統 script，不使用 defer）。
 *
 * - 於 sheet-character.js 之前同步載入，
 *   維持全域名稱供角色卡、spellbook.js、spell-management.js 等呼叫。
 * - 只放函式與狀態宣告；頂層只登記 window.setPactTomeSpellSelection。
 */
const MAGIC_INITIATE_FEAT_NAME = "魔法學徒";
const MAGIC_INITIATE_SOURCE = "magic-initiate";
const RACE_SPELL_SOURCE = "race";
const SUBCLASS_SPELL_SOURCE = "subclass";
const CLASS_SPELL_SOURCE = "class";
const ELDRITCH_INVOCATION_SPELL_SOURCE = "eldritch-invocation";
const PACT_TOME_SPELL_SOURCE = "pact-tome";
// 自訂專長、主職及子職能力、種族特質與內容檔專長的給予法術（user-content.js 的 getActiveGrantedSpells）。
const GRANTED_SPELL_SOURCE = "granted";
let pactTomeSpellSelection = { cantrips: [], rituals: [] };
let pactTomeInvocationRemembered = false;
function restorePactTomeInvocationSelection(data) {
  const index = eldritchInvocations.findIndex(option => option.id === "warlock-pact-of-the-tome");
  const id = getInvocationCheckboxId(index, 1);
  pactTomeInvocationRemembered = Object.hasOwn(data, "__pactTomeInvocationSelected")
    ? data.__pactTomeInvocationSelected === true
    : Object.hasOwn(data, id) ? data[id] === true : hasCompletePactTomeSpellSelection();
}



function normalizePactTomeSpellSelection(selection) {
  const cantrips = Array.isArray(selection?.cantrips) ? selection.cantrips.filter(spellId => SpellCatalog.getSpell(spellId)?.level === 0).slice(0, 3) : [];
  const rituals = Array.isArray(selection?.rituals) ? selection.rituals.filter(spellId => {
    const spell = SpellCatalog.getSpell(spellId);
    return spell?.level === 1 && SpellCatalog.isRitual(spell);
  }).slice(0, 2) : [];
  return { cantrips: [...new Set(cantrips)], rituals: [...new Set(rituals)] };
}

function getPactTomeSpellSelection() {
  return { cantrips: [...pactTomeSpellSelection.cantrips], rituals: [...pactTomeSpellSelection.rituals] };
}

function hasCompletePactTomeSpellSelection(selection = pactTomeSpellSelection) {
  return selection.cantrips.length === 3 && selection.rituals.length === 2;
}

function setPactTomeSpellSelection(selection, options = {}) {
  pactTomeSpellSelection = normalizePactTomeSpellSelection(selection);
  if (options.sync !== false && typeof syncOriginAndSubclassDerivedSpellRows === "function") {
    syncOriginAndSubclassDerivedSpellRows();
  }
}

function getNonPactTomeSelectedSpellIds() {
  return (window.SpellManagement?.getEntries({ availableOnly: true }) || [])
    .filter(entry => entry.spellSource !== PACT_TOME_SPELL_SOURCE).map(entry => entry.spellId);
}

window.setPactTomeSpellSelection = setPactTomeSpellSelection;
const MAGIC_INITIATE_CLASS_OPTIONS = [
  { value: "cleric", text: "牧師" },
  { value: "druid", text: "德魯伊" },
  { value: "wizard", text: "法師" }
];
const BARD_MAGICAL_DISCOVERY_SLOT_COUNT = 2;
let bardMagicalDiscoverySelection = Array.from(
  { length: BARD_MAGICAL_DISCOVERY_SLOT_COUNT },
  () => ({ classValue: "", ring: "", spellId: "" })
);

function normalizeBardMagicalDiscoverySelection(selection) {
  return Array.from({ length: BARD_MAGICAL_DISCOVERY_SLOT_COUNT }, (_, index) => {
    const item = Array.isArray(selection) ? selection[index] : null;
    const classValue = MAGIC_INITIATE_CLASS_OPTIONS.some(option => option.value === item?.classValue)
      ? item.classValue
      : "";
    // 環階上限是法術目錄的最高環（九環）；角色目前用不到的環階保留選擇，只是不給予法術（getBardMagicalDiscoveryDerivedSpellSpecs）。
    const ringNumber = Number(item?.ring);
    const ring = item?.ring === "cantrips" || (/^\d$/.test(String(item?.ring || "")) && ringNumber >= 1 && ringNumber <= SpellCatalog.getMaxLevel())
      ? String(item.ring)
      : "";
    // 法術暫缺或已移出原法表時保留選擇，授予時再查目前的法表。
    const spellId = classValue && ring && typeof item?.spellId === "string" ? item.spellId : "";
    return { classValue, ring, spellId };
  });
}

function getBardMagicalDiscoverySelection() {
  return bardMagicalDiscoverySelection.map(item => ({ ...item }));
}

function setBardMagicalDiscoverySelection(selection, options = {}) {
  bardMagicalDiscoverySelection = normalizeBardMagicalDiscoverySelection(selection);
  if (options.sync !== false && typeof syncOriginAndSubclassDerivedSpellRows === "function") {
    syncOriginAndSubclassDerivedSpellRows();
  }
}

// 兼職預備（A3）：角色在某個職業的那一筆（等級未填時 0 級）；沒有這個職業時 null。
function getSpellSourceClassEntry(classId) {
  return (window.getCharacterClassEntries?.(null, { blank: 0 }) || []).find(entry => entry.classId === classId) || null;
}

// 吟遊詩人的法術位（職業＋子職；只有吟遊詩人的職業頁有這組控制項）。
function getBardMagicalDiscoveryMaxSpellLevel() {
  return getSpellSlotCounts(getSpellSourceClassEntry("bard") || { classId: "bard", level: 0, subclassId: "" }).reduce(
    (highest, count, index) => count > 0 ? index + 1 : highest,
    0
  );
}

function getBardMagicalDiscoveryControl(slot, field) {
  return document.querySelector(`[data-bard-magical-discovery-slot="${slot}"][data-bard-magical-discovery-field="${field}"]`);
}

function syncBardMagicalDiscoveryDetailButton(row) {
  const spellSelect = row?.querySelector('[data-bard-magical-discovery-field="spell"]');
  const detailButton = row?.querySelector(".bard-magical-discovery-detail");
  const spell = SpellCatalog.getSpell(spellSelect?.value);
  if (!detailButton) return;
  detailButton.disabled = !spell;
  detailButton.title = spell ? `查看${spell.nameZh}的法術詳情` : "請先選擇法術";
}

function updateBardMagicalDiscoverySpellOptions(row, preferredSpellId = "") {
  if (!row) return;
  const classValue = row.querySelector('[data-bard-magical-discovery-field="class"]')?.value || "";
  const ringSelect = row.querySelector('[data-bard-magical-discovery-field="ring"]');
  const ringValue = ringSelect.value;
  const spellSelect = row.querySelector('[data-bard-magical-discovery-field="spell"]');
  if (!spellSelect) return;
  spellSelect.disabled = !classValue || !ringValue || ringSelect.selectedOptions[0].disabled;
  const spells = !spellSelect.disabled
    ? getClassSpells(classValue, ringValue === "cantrips" ? "cantrips" : Number(ringValue))
    : [];
  const previousValue = preferredSpellId || spellSelect.value;
  spellSelect.innerHTML = '<option value="">--法術名稱--</option>' + spellOptionsHtml(spells);
  spellSelect.value = spells.some(spell => spell.spellId === previousValue) ? previousValue : "";
  // 只在重畫或還原時保留暫不可用的法術。玩家改選法表或環階時照新清單更新。
  if (preferredSpellId && !spellSelect.value && !keepMissingCustomSpellOption(spellSelect, preferredSpellId)) {
    const spell = SpellCatalog.getSpell(preferredSpellId);
    const label = spell ? `${spell.nameZh}（暫不可選）` : SpellCatalog.getMissingSpellLabel(preferredSpellId);
    const option = new Option(label, preferredSpellId);
    option.disabled = true;
    option.dataset.keepLabel = "true";
    option.dataset.restoredUnknown = "true";
    spellSelect.add(option);
    spellSelect.value = preferredSpellId;
  }
  syncBardMagicalDiscoveryDetailButton(row);
  markPreparedSpellOptions(spellSelect);
}

function syncBardMagicalDiscoveryDuplicates() {
  const active = new Set(getBardMagicalDiscoveryDerivedSpellSpecs().map(spec => spec.spellId));
  document.querySelectorAll('#bard-magical-discoveries [data-bard-magical-discovery-field="spell"]').forEach(select => {
    for (const option of select.options) {
      if (!option.dataset.restoredUnknown) option.disabled = !option.selected && active.has(option.value);
    }
  });
}

function captureBardMagicalDiscoverySelectionFromControls() {
  const mount = document.getElementById("bard-magical-discoveries");
  if (!mount?.querySelector("[data-bard-magical-discovery-row]")) return;
  bardMagicalDiscoverySelection = normalizeBardMagicalDiscoverySelection(
    Array.from({ length: BARD_MAGICAL_DISCOVERY_SLOT_COUNT }, (_, index) => {
      const slot = index + 1;
      return {
        classValue: getBardMagicalDiscoveryControl(slot, "class")?.value || "",
        ring: getBardMagicalDiscoveryControl(slot, "ring")?.value || "",
        spellId: getBardMagicalDiscoveryControl(slot, "spell")?.value || ""
      };
    })
  );
}

function commitBardMagicalDiscoverySelection() {
  captureBardMagicalDiscoverySelectionFromControls();
  syncBardMagicalDiscoveryDuplicates();
  syncOriginAndSubclassDerivedSpellRows();
  scheduleSaveAllFields();
}

function createBardMagicalDiscoveryField(labelText, control, controlId) {
  const field = document.createElement("div");
  field.className = "bard-magical-discovery-field";
  const label = document.createElement("span");
  label.className = "bard-magical-discovery-field__label";
  label.textContent = labelText;
  label.id = `${controlId}-label`;
  const labelledControl = control.matches?.("select, input, textarea, button")
    ? control
    : control.querySelector?.("select, input, textarea, button");
  labelledControl?.setAttribute("aria-labelledby", label.id);
  field.append(label, control);
  return field;
}

function renderBardMagicalDiscoveryControls() {
  const mount = document.getElementById("bard-magical-discoveries");
  if (!mount) return;
  const maxSpellLevel = getBardMagicalDiscoveryMaxSpellLevel();
  const rows = bardMagicalDiscoverySelection.map((selection, index) => {
    const slot = index + 1;
    const row = document.createElement("div");
    row.className = "bard-magical-discovery-row";
    row.dataset.bardMagicalDiscoveryRow = String(slot);

    const marker = document.createElement("strong");
    marker.className = "bard-magical-discovery-row__marker";
    marker.textContent = `選擇 ${slot}`;

    const classSelect = document.createElement("select");
    classSelect.id = `bard-magical-discovery-${slot}-class`;
    classSelect.dataset.bardMagicalDiscoverySlot = String(slot);
    classSelect.dataset.bardMagicalDiscoveryField = "class";
    classSelect.dataset.stateTransient = "true";
    classSelect.innerHTML = '<option value="">--職業--</option>' + MAGIC_INITIATE_CLASS_OPTIONS.map(option => (
      `<option value="${option.value}">${option.text}</option>`
    )).join("");
    classSelect.value = selection.classValue;

    const ringSelect = document.createElement("select");
    ringSelect.id = `bard-magical-discovery-${slot}-ring`;
    ringSelect.dataset.bardMagicalDiscoverySlot = String(slot);
    ringSelect.dataset.bardMagicalDiscoveryField = "ring";
    ringSelect.dataset.stateTransient = "true";
    ringSelect.innerHTML = '<option value="">--環階--</option><option value="cantrips">戲法</option>' +
      Array.from({ length: maxSpellLevel }, (_, ringIndex) => {
        const ring = ringIndex + 1;
        return `<option value="${ring}">${getSpellLevelLabel(ring)}</option>`;
      }).join("");
    if (Number(selection.ring) > maxSpellLevel) {
      const option = new Option(`${getSpellLevelLabel(selection.ring)}（等級不足）`, selection.ring);
      option.disabled = true;
      ringSelect.add(option);
    }
    ringSelect.value = selection.ring;

    const spellSelect = document.createElement("select");
    spellSelect.id = `bard-magical-discovery-${slot}-spell`;
    spellSelect.dataset.bardMagicalDiscoverySlot = String(slot);
    spellSelect.dataset.bardMagicalDiscoveryField = "spell";
    spellSelect.dataset.stateTransient = "true";

    const spellControl = document.createElement("span");
    spellControl.className = "bard-magical-discovery-spell-control";
    const detailButton = document.createElement("button");
    detailButton.type = "button";
    detailButton.className = "bard-magical-discovery-detail";
    detailButton.textContent = "查看";
    detailButton.disabled = true;
    detailButton.setAttribute("aria-label", `查看魔法發現選擇 ${slot} 的法術詳情`);
    detailButton.addEventListener("click", () => {
      const spell = SpellCatalog.getSpell(spellSelect.value);
      if (spell) window.quickBuild?.openSpellDetail?.(spell, detailButton);
    });
    spellControl.append(spellSelect, detailButton);

    row.append(
      marker,
      createBardMagicalDiscoveryField("職業", classSelect, classSelect.id),
      createBardMagicalDiscoveryField("戲法或環階", ringSelect, ringSelect.id),
      createBardMagicalDiscoveryField("法術名稱", spellControl, spellSelect.id)
    );
    updateBardMagicalDiscoverySpellOptions(row, selection.spellId);

    classSelect.addEventListener("change", () => {
      updateBardMagicalDiscoverySpellOptions(row);
      commitBardMagicalDiscoverySelection();
    });
    ringSelect.addEventListener("change", () => {
      updateBardMagicalDiscoverySpellOptions(row);
      commitBardMagicalDiscoverySelection();
    });
    spellSelect.addEventListener("change", () => {
      syncBardMagicalDiscoveryDetailButton(row);
      commitBardMagicalDiscoverySelection();
    });
    return row;
  });
  mount.replaceChildren(...rows);
  syncBardMagicalDiscoveryDuplicates();
}

function hasBardMagicalDiscoveries() {
  const bard = getSpellSourceClassEntry("bard");
  return bard && window.hasClassFeature("bard", "bard-magical-discoveries", bard.level, bard.subclassId);
}

function getBardMagicalDiscoveryDerivedSpellSpecs() {
  if (!hasBardMagicalDiscoveries()) return [];
  const maxSpellLevel = getBardMagicalDiscoveryMaxSpellLevel();
  const granted = new Set();
  return bardMagicalDiscoverySelection.flatMap((selection, index) => {
    const spell = SpellCatalog.getSpell(selection.spellId);
    const ring = selection.ring === "cantrips" ? "cantrips" : Number(selection.ring);
    const spellLevel = ring === "cantrips" ? 0 : ring;
    const sourceClass = MAGIC_INITIATE_CLASS_OPTIONS.find(option => option.value === selection.classValue);
    if (!spell || !sourceClass || spell.level !== spellLevel || (spellLevel > 0 && spellLevel > maxSpellLevel)) return [];
    if (granted.has(selection.spellId) || !getClassSpells(selection.classValue, ring).some(option => option.spellId === selection.spellId)) return [];
    granted.add(selection.spellId);
    return [{
      level: 6,
      ring,
      spellId: selection.spellId,
      key: `class-bard-magical-discovery-${index + 1}`,
      source: CLASS_SPELL_SOURCE,
      sourceName: "吟遊詩人",
      spellClass: "bard",
      sourceLabel: `來源：魔法發現（${sourceClass.text}）`,
      sourcePriority: 25,
      sourceTag: "職業",
      castMode: ring === "cantrips" ? "cantrip" : "slot",
      fixedCastLevel: spellLevel,
      ritualAllowed: spellLevel > 0,
      areaId: getAreaIdForSpellRing(ring)
    }];
  });
}

function getFeatSelectFromRow(row) {
  return row?.querySelector?.("select:not([id*='magic-initiate']):not([data-feat-category])") || null;
}

function isMagicInitiateFeatSelectedInRow(row) {
  return getFeatSelectFromRow(row)?.value === MAGIC_INITIATE_FEAT_NAME;
}

function hasMagicInitiateFeatSelected() {
  return hasSelectedFeat(MAGIC_INITIATE_FEAT_NAME);
}

function createMagicInitiateSelect(field, labelText) {
  const fieldWrap = document.createElement("div");
  fieldWrap.className = "magic-initiate-field";

  const select = document.createElement("select");
  select.dataset.magicInitiateField = field;
  select.innerHTML = `<option value="">--${labelText}--</option>`;

  fieldWrap.appendChild(select);
  if (field !== "class") {
    const detailButton = document.createElement("button");
    detailButton.type = "button";
    detailButton.className = "magic-initiate-spell-detail";
    detailButton.textContent = "查看";
    detailButton.disabled = true;
    detailButton.setAttribute("aria-label", `查看${labelText}法術詳情`);
    detailButton.title = "請先選擇法術";
    detailButton.addEventListener("click", () => {
      const spell = SpellCatalog.getSpell(select.value);
      if (spell) window.quickBuild?.openSpellDetail?.(spell, detailButton);
    });
    fieldWrap.appendChild(detailButton);
  }
  return { fieldWrap, select };
}

function createMagicInitiateControls(rowDiv) {
  const wrap = document.createElement("div");
  wrap.className = "magic-initiate-controls is-hidden";
  wrap.dataset.magicInitiateControls = "true";

  const classField = createMagicInitiateSelect("class", "職業");
  classField.select.innerHTML =
    `<option value="">--職業--</option>` +
    MAGIC_INITIATE_CLASS_OPTIONS.map(o => `<option value="${o.value}">${o.text}</option>`).join("");

  const cantripOneField = createMagicInitiateSelect("cantrip1", "戲法 #1");
  const cantripTwoField = createMagicInitiateSelect("cantrip2", "戲法 #2");
  const levelOneField = createMagicInitiateSelect("level1", "一環法術");

  wrap.appendChild(classField.fieldWrap);
  wrap.appendChild(cantripOneField.fieldWrap);
  wrap.appendChild(cantripTwoField.fieldWrap);
  wrap.appendChild(levelOneField.fieldWrap);

  classField.select.addEventListener("change", () => {
    syncMagicInitiateClassOptions(classField.select);
    updateMagicInitiateSpellOptions(rowDiv);
    syncMagicInitiateDerivedSpellRows();
    updateSpellCastingStatsVisibility();
    updateSpellsByClassLevel();
    scheduleSaveAllFields();
  });

  [cantripOneField.select, cantripTwoField.select, levelOneField.select].forEach((select) => {
    select.addEventListener("change", () => {
      syncMagicInitiateSpellDetailButton(select);
      syncMagicInitiateDerivedSpellRows();
      scheduleSaveAllFields();
    });
  });

  return wrap;
}

function getMagicInitiateSelect(row, field) {
  return row?.querySelector?.(`[data-magic-initiate-field="${field}"]`) || null;
}

function getIncompleteMagicInitiateControl(row) {
  if (window.SpellManagement?.isManual()) return null;
  return ["class", "cantrip1", "cantrip2", "level1"]
    .map(field => getMagicInitiateSelect(row, field))
    .find(select => !(select?.value || "").trim()) || null;
}

function syncMagicInitiateClassOptions(changedSelect) {
  if (isManualFeatManagementEnabled()) return;
  const rows = Array.from(document.querySelectorAll("#feats-area .form-row")).filter(isMagicInitiateFeatSelectedInRow);
  const selects = rows.map(row => getMagicInitiateSelect(row, "class")).filter(Boolean);
  if (!autosaveSuspended && changedSelect?.value && selects.some(select => select !== changedSelect && select.value === changedSelect.value)) {
    changedSelect.value = "";
  }
  const used = new Set();
  selects.forEach(select => {
    const row = select.closest(".form-row");
    if (!autosaveSuspended && used.has(select.value) && isDerivedFeatRow(row) && row.dataset.featSource !== "background") {
      select.value = "";
      updateMagicInitiateSpellOptions(row);
    }
    if (select.value) used.add(select.value);
    const peers = selects.filter(peer => peer !== select).map(peer => peer.value).filter(Boolean);
    Array.from(select.options).forEach(option => { option.disabled = Boolean(option.value) && peers.includes(option.value) && option.value !== select.value; });
  });
}

function syncMagicInitiateSpellDetailButton(select) {
  const detailButton = select?.parentElement?.querySelector(".magic-initiate-spell-detail");
  const spell = SpellCatalog.getSpell(select?.value);
  if (!detailButton) return;
  detailButton.disabled = !spell;
  detailButton.title = spell ? `查看${SpellCatalog.getDisplayName(select.value)}的法術詳情` : "請先選擇法術";
}

function getMagicInitiateSpellPlaceholder(field) {
  if (field === "cantrip1") return "--戲法 #1--";
  if (field === "cantrip2") return "--戲法 #2--";
  if (field === "level1") return "--一環法術--";
  return "--法術--";
}

function magicInitiateSpellOptionsHtml(spells, placeholder) {
  return '<option value="">' + escapeHtml(placeholder) + '</option>' + spellOptionsHtml(spells);
}

function updateMagicInitiateSpellOptions(row) {
  const classValue = getMagicInitiateSelect(row, "class")?.value || "";
  const preparedIds = new Set((window.SpellManagement?.getEntries({ availableOnly: true }) || []).map(entry => entry.spellId));
  const cantrips = getClassSpells(classValue, "cantrips");
  [
    { field: "cantrip1", level: "cantrips" },
    { field: "cantrip2", level: "cantrips" },
    { field: "level1", level: 1 }
  ].forEach(({ field, level }) => {
    const select = getMagicInitiateSelect(row, field);
    if (!select) return;
    const previousValue = select.value;
    const preserveUnknown = select.selectedOptions[0]?.dataset.restoredUnknown === "true";
    // 同一法表重算專長時，名稱和「已準備」由下方更新。清單異動或自創法術
    // 重新出現時仍須重建，才能正確恢復選項群組與可選狀態。
    const spells = level === "cantrips" ? cantrips : getClassSpells(classValue, level);
    const current = select.options;
    const unchanged = current.length === spells.length + 1 && spells.every((spell, index) =>
      current[index + 1].value === spell.spellId && !current[index + 1].dataset.restoredUnknown);
    if (!unchanged) select.innerHTML = magicInitiateSpellOptionsHtml(spells, getMagicInitiateSpellPlaceholder(field));
    // 找不到的自創法術（刪除、其他分頁改了內容庫之後重畫）保留原值；其他舊資料照舊。
    if (keepMissingCustomSpellOption(select, previousValue)) { /* 保留 */ }
    else if (preserveUnknown) restoreFeatSelectValue(select, previousValue);
    else select.value = spells.some(spell => spell.spellId === previousValue) ? previousValue : "";
    syncMagicInitiateSpellDetailButton(select);
    markPreparedSpellOptions(select, preparedIds);
  });
}

function clearMagicInitiateControls(row) {
  const classSelect = getMagicInitiateSelect(row, "class");
  if (classSelect) classSelect.value = "";
  updateMagicInitiateSpellOptions(row);
}

function updateMagicInitiateControlIds(row, featIndex) {
  const controls = row?.querySelector?.(".magic-initiate-controls");
  if (!controls) return;

  [
    { field: "class", suffix: "class" },
    { field: "cantrip1", suffix: "cantrip-1" },
    { field: "cantrip2", suffix: "cantrip-2" },
    { field: "level1", suffix: "level-1" }
  ].forEach(({ field, suffix }) => {
    const select = getMagicInitiateSelect(row, field);
    if (!select) return;
    const baseId = typeof featIndex === "number" ? `feat-${featIndex}` : String(featIndex || "feat-0");
    const id = `${baseId}-magic-initiate-${suffix}`;
    select.id = id;
    select.setAttribute("data-character-field", "");
  });
}

function updateMagicInitiateControlsForRow(row, options = {}) {
  const { sync = true } = options;
  const controls = row?.querySelector?.(".magic-initiate-controls");
  if (!controls) return;

  const isSelected = isMagicInitiateFeatSelectedInRow(row);
  controls.classList.toggle("is-hidden", !isSelected);

  if (isSelected) {
    updateMagicInitiateSpellOptions(row);
  } else if (sync) {
    clearMagicInitiateControls(row);
  }

  if (sync) {
    syncMagicInitiateDerivedSpellRows();
    updateSpellCastingStatsVisibility();
    updateSpellsByClassLevel();
  }
}

// defaultClass：背景魔法學徒的法術列表（職業 ID，背景內容檔的 feat.spellList）；空字串時不預設。
function applyMagicInitiateBackgroundDefault(featSelect, defaultClass) {
  const row = featSelect?.closest?.(".form-row");
  if (!row) return;

  const classSelect = getMagicInitiateSelect(row, "class");
  if (isMagicInitiateFeatSelectedInRow(row) && classSelect && defaultClass) {
    // 內建背景的法術列表照內容檔固定；自創背景的「預設法術列表」只在還沒選時先選好，玩家可以在專長列改，改過的照留（規劃 21.35）。
    const userBackground = row.dataset.featSource === "background" && getBackgroundSource(document.getElementById("background")?.value || "") === "user";
    if (!userBackground || !classSelect.value) classSelect.value = defaultClass;
    classSelect.disabled = isDerivedFeatRow(row) && !userBackground;
  }
}

function getMagicInitiateConfigs() {
  const usableSelects = new Set(getFeatUsageEntries().filter(entry => entry.usable).map(entry => entry.select));
  return Array.from(document.querySelectorAll("#feats-area .form-row"))
    .map((row, rowIndex) => {
      if (!isMagicInitiateFeatSelectedInRow(row) || !usableSelects.has(getFeatSelectFromRow(row))) return null;
      const featId = getFeatSelectFromRow(row)?.id || `feat-${rowIndex}`;
      return {
        featKey: featId,
        castAbility: getUserFeatRowChoice(row).picks.spellAbility?.[0] || "",
        sourcePriority: row.dataset.featSource === "background" ? 10 : 40,
        classValue: getMagicInitiateSelect(row, "class")?.value || "",
        cantrip1: getMagicInitiateSelect(row, "cantrip1")?.value || "",
        cantrip2: getMagicInitiateSelect(row, "cantrip2")?.value || "",
        level1: getMagicInitiateSelect(row, "level1")?.value || ""
      };
    })
    .filter(Boolean);
}

function getMagicInitiateDerivedSpellSpecs() {
  const specs = [];
  getMagicInitiateConfigs().forEach((config) => {
    specs.push({
      key: `${config.featKey}-cantrip-1`,
      castAbility: config.castAbility,
      areaId: "cantrips-area",
      level: "cantrips",
      classValue: config.classValue,
      sourcePriority: config.sourcePriority,
      spellValue: config.cantrip1
    });
    specs.push({
      key: `${config.featKey}-cantrip-2`,
      castAbility: config.castAbility,
      areaId: "cantrips-area",
      level: "cantrips",
      classValue: config.classValue,
      sourcePriority: config.sourcePriority,
      spellValue: config.cantrip2
    });
    specs.push({
      key: `${config.featKey}-level-1`,
      castAbility: config.castAbility,
      areaId: "level1spells-area",
      level: 1,
      classValue: config.classValue,
      sourcePriority: config.sourcePriority,
      spellValue: config.level1
    });
  });
  return specs;
}

function removeMagicInitiateDerivedSpellRows() {
  // The next source reconciliation replaces derived entries atomically.
}

function spellEntryFromSourceSpec(spec) {
  const spellId = spec.spellId || spec.spellValue || "";
  const level = spec.ring === "cantrips" || spec.level === "cantrips" ? 0 : Number(spec.ring ?? spec.level);
  return {
    spellId, level, spellClass: spec.spellClass || spec.classValue || "",
    spellSource: spec.source || MAGIC_INITIATE_SOURCE, sourceKey: spec.key,
    sourceLabel: spec.sourceLabel || "來源：魔法學徒", sourceTag: spec.sourceTag || "",
    sourcePriority: spec.sourcePriority, freeUses: spec.freeUses || (spec.source ? "" : level === 1 ? 1 : ""),
    castMode: spec.castMode || (level === 0 ? "cantrip" : spec.freeUses || !spec.source ? "free-or-slot" : "slot"),
    fixedCastLevel: spec.fixedCastLevel ?? level, ritualAllowed: spec.ritualAllowed ?? (level > 0 && !spec.source),
    selectableSpellClass: spec.selectableSpellClass || "",
    ...(spec.freeUsesRecover ? { freeUsesRecover: spec.freeUsesRecover } : {}),
    ...(spec.resourceKey ? { resourceKey: spec.resourceKey, resourceCost: spec.resourceCost } : {}),
    // 這個來源自己的施法屬性（和角色卡不同時跑團另算 DC 與攻擊，tabletop-spells.js 的 getEntryCastNumbers）。
    ...(spec.castAbility ? { castAbility: spec.castAbility } : {})
  };
}

function getCurrentSpellSourceSpecs({ players } = {}) {
  const origins = [...getMagicInitiateDerivedSpellSpecs(), ...getRacialDerivedSpellSpecs()];
  const grants = [...getSubclassDerivedSpellSpecs(), ...getEldritchInvocationDerivedSpellSpecs(), ...getUserGrantedSpellSpecs()];
  return [...origins, ...getClassAlwaysPreparedSpellSpecs([...origins, ...grants], players), ...grants];
}

// 給予法術（5b）：施放方式 prepared 始終準備（用法術位）、longRest 每長休免費 1 次、proficiency 每長休免費熟練加值次（都也能用法術位）、atWill 隨意施放；戲法照戲法。
// 來源識別碼是 user-content.js 給的「<作品／能力／特質 ID>-s<n>」（可重複專長第 2 格起接 @2）；不占準備名額。
const GRANTED_SPELL_KINDS = Object.freeze({
  feat: { tag: "專長", priority: 40, label: entry => `來源：${entry.name}（專長）` },
  class: { tag: "職業", priority: 25, label: entry => `來源：${entry.name}（${entry.owner}）` },
  subclass: { tag: "子職", priority: 30, label: entry => `來源：${entry.name}（${entry.owner}）` },
  race: { tag: "種族", priority: 20, label: entry => `來源：${entry.name}（${entry.owner}）` },
  // 選項庫的選項（21.37）：「來源：灼熱烙印（星契印記）」。
  option: { tag: "選項", priority: 25, label: entry => `來源：${entry.name}（${entry.owner}）` }
});
function getUserGrantedSpellSpecs() {
  return (window.UserContent?.getActiveGrantedSpells?.() || []).flatMap(entry => {
    const spell = SpellCatalog.getSpell(entry.spellId);
    const kind = GRANTED_SPELL_KINDS[entry.kind];
    if (!spell || !kind) return [];
    const ring = spell.level === 0 ? "cantrips" : spell.level;
    // 免費次數：每長休或每短休（短休版短休或長休都恢復，freeUsesRecover: "short"，同成名法術）1 次或熟練加值次。
    const freeUses = spell.level === 0 ? "" : ["longRest", "shortRest"].includes(entry.use) ? 1 : ["proficiency", "shortRestProficiency"].includes(entry.use) ? "proficiency" : "";
    const shortRest = spell.level > 0 && ["shortRest", "shortRestProficiency"].includes(entry.use);
    return [{
      ring,
      spellId: entry.spellId,
      key: entry.key,
      source: GRANTED_SPELL_SOURCE,
      sourceName: entry.name,
      sourceLabel: kind.label(entry),
      sourcePriority: kind.priority,
      sourceTag: kind.tag,
      spellClass: entry.classId || "",
      freeUses,
      ...(shortRest ? { freeUsesRecover: "short" } : {}),
      ...(entry.use === "resource" ? { resourceKey: entry.resourceKey, resourceCost: entry.resourceCost } : {}),
      castMode: entry.use === "resource" ? (entry.allowSlots && spell.level > 0 ? "resource-or-slot" : "resource")
        : spell.level === 0 ? "cantrip" : entry.use === "atWill" ? (entry.allowSlots ? "at-will-with-slots" : "at-will")
          : freeUses ? (entry.allowSlots === false ? "free-only" : "free-or-slot") : "slot",
      fixedCastLevel: spell.level,
      ritualAllowed: spell.level > 0 && entry.allowSlots !== false && !["atWill", "resource"].includes(entry.use),
      areaId: getAreaIdForSpellRing(ring),
      ...(entry.ability ? { castAbility: entry.ability } : {})
    }];
  });
}

function getCurrentSpellSourceEntries(options) {
  return getCurrentSpellSourceSpecs(options).map(spellEntryFromSourceSpec).filter(entry => entry.spellId);
}

// 法術卷軸能否閱讀：手動管理法術不檢查；否則法術要在角色職業的法術清單上，或來自魔法學徒、種族、職業、子職、祈喚等來源（戲法也算）。
// 妙手還可選物盡其用。一般來源不適用時自動提供，兩者皆可時保留一般來源為預設。
function getSpellScrollAccess(spellId, { magicDevice = false } = {}) {
  if (!magicDevice && window.SpellManagement?.isManual()) return { allowed: true, reason: "manual" };
  // 每個職業看自己的職業等級（等級未填時 0 級）。
  const classEntries = window.getCharacterClassEntries?.(null, { blank: 0 }) || [];
  if (!magicDevice) {
    const spellClassIds = SpellCatalog.getClassIds(spellId);
    if (classEntries.some(entry => spellClassIds.includes(entry.classId))) return { allowed: true, reason: "class" };
    const source = getCurrentSpellSourceEntries().find(entry => entry.spellId === spellId);
    if (source) return { allowed: true, reason: "source", label: String(source.sourceLabel || "").replace(/^來源：/u, "") };
  }
  if (classEntries.some(entry => entry.classId === "rogue" && window.hasClassFeature?.("rogue", "rogue-use-magic-device", entry.level, entry.subclassId))) {
    const spellLevel = SpellCatalog.getSpell(spellId)?.level ?? 0;
    return { allowed: true, reason: "magic-device", label: "物盡其用", ability: "int", checkDc: spellLevel >= 2 ? 10 + spellLevel : 0 };
  }
  return { allowed: false, reason: "none" };
}

// 準備法術視窗的「戲法」篩選：來源能力（如受祝福的勇者）給予戲法即算，戲法尚未選定也算。
function hasCurrentSpellSourceCantrips() {
  return getCurrentSpellSourceSpecs().some(spec => spellEntryFromSourceSpec(spec).level === 0);
}

// 職業選項給予的自選戲法（受祝福的勇者、德魯伊教戰士）：勾選時例外開放該法表的戲法，
// 名額為選項的戲法欄；選擇只存在這些欄位（classFeatureCantrips），不加入玩家準備清單。
// 自動管理才適用；手動管理不限法表。
function getClassFeatureCantripGrant(classId = "") {
  const specs = getClassAlwaysPreparedSpellSpecs().filter(spec => spec.ring === "cantrips"
    && spec.selectableSpellClass && (!classId || spec.spellClass === classId));
  if (!specs.length) return null;
  return { spellClass: specs[0].selectableSpellClass, label: specs[0].sourceLabel,
    slots: specs.map(spec => ({ key: spec.key, spellId: spec.spellId || "", classId: spec.spellClass })) };
}

function isClassFeatureCantripGrantSpell(grant, spellId) {
  return Boolean(grant) && SpellCatalog.getSpell(spellId)?.level === 0
    && SpellCatalog.getClassIds(spellId).includes(grant.spellClass);
}

function setClassFeatureCantripChoice(key, spellId) {
  const control = window.SpellManagement?.getClassFeatureCantripControl(key);
  if (!control || control.value === spellId) return false;
  control.value = spellId;
  control.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function syncCurrentSpellSources() {
  if (!window.SpellManagement || window.SpellManagement.isManual() || window.__originSpellSyncInProgress) return;
  window.__originSpellSyncInProgress = true;
  try {
    window.SpellManagement.replaceSources(getCurrentSpellSourceEntries());
    updatePickedSpellBoxes();
    syncInvocationCantripSelections({ notify: false });
  } finally { window.__originSpellSyncInProgress = false; }
}

function syncMagicInitiateDerivedSpellRows() { syncCurrentSpellSources(); }

function getAreaIdForSpellRing(ring) {
  return ring === "cantrips" ? "cantrips-area" : `level${ring}spells-area`;
}

function raceCastingFieldId(race) { return `race-${race}-spellcasting-ability`; }

// 有血統選單時須先選擇血統。依序為種族特質的法術、血統選項的自選戲法、血統法術；
// 來源識別碼含順序編號，列在 race-id-baseline.json。
function getRacialDerivedSpellSpecs() {
  // 種族特質看總等級（沒選職業時照等級欄，空白時 0）。
  const level = window.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 }) || 0;
  const race = document.getElementById("race")?.value || "";
  const rules = window.getRaceRules?.(race);
  const lineage = rules?.choice ? document.getElementById(rules.choice.id)?.value || "" : "";
  const option = window.getRaceChoiceOption?.(race, lineage);
  if (!level || !rules?.spellcasting || (rules.choice && !option)) return [];
  const raceName = rules.name;
  const toSpec = spell => ({ level: spell.level, ring: spell.ring, spellId: spell.spellId, ...(spell.freeUses ? { freeUses: spell.freeUses === "proficiencyBonus" ? "proficiency" : spell.freeUses } : {}) });
  const cantrip = option?.cantripChoice ? document.getElementById(option.cantripChoice.field)?.value || "" : "";
  const spells = [
    ...rules.spells.map(toSpec),
    ...(cantrip ? [{ level: 1, ring: "cantrips", spellId: cantrip }] : []),
    ...(option?.spells || []).map(toSpec)
  ].filter(spell => level >= spell.level);
  const choices = rules.castAbilityChoices;
  const selected = choices && document.getElementById(raceCastingFieldId(race))?.value;
  const castAbility = rules.castAbility || (choices?.includes(selected) ? selected : "");
  return spells.map((spell, index) => ({
    ...spell,
    key: `race-${race}-${lineage || "base"}-${spell.ring}-${spell.spellId}-${index}`,
    source: RACE_SPELL_SOURCE,
    sourceName: raceName,
    sourceLabel: option ? `來源：${raceName}（${option.label}）` : `來源：${raceName}`,
    ...(castAbility ? { castAbility } : {}),
    sourcePriority: 20,
    spellClass: "",
    castMode: spell.freeUses ? "free-or-slot" : "slot",
    fixedCastLevel: typeof spell.ring === "number" ? spell.ring : 0,
    ritualAllowed: typeof spell.ring === "number",
    areaId: getAreaIdForSpellRing(spell.ring)
  }));
}

// 每個職業看自己的職業等級；等級未填時沒有。
function getClassAlwaysPreparedSpellSpecs(otherSources, players) {
  const classes = (window.getCharacterClassEntries?.(null, { blank: 0 }) || []).filter(entry => entry.level)
    .map(({ classId, level }) => ({ classId, level,
      grants: [...getClassBaseSpellSpecs(classId, level), ...getClassFeatureCantripSpecs(classId, level)] }));
  const sources = otherSources && [...otherSources, ...classes.flatMap(entry => entry.grants)];
  return classes.flatMap(({ classId, level, grants }) =>
    [...grants, ...getClassSpellChoiceSpecs(classId, level, sources, players)]);
}

// 自動給予的戲法只有在其他來源已學會時才開放改選。重算時看本次的來源及玩家清單，
// 不讓上次的給予擋住玩家原有的戲法，也不把暫時無法使用的兼職法術算成已知。
function getClassCantripChoiceContext(choice, sources, players) {
  if (!choice.defaultCantrip) return null;
  const api = window.SpellManagement;
  const known = new Set();
  for (const entry of sources || api.getSourceEntries()) {
    if ((entry.sourceKey || entry.key) !== choice.slots[0].key) known.add(entry.spellId || entry.spellValue);
  }
  for (const entry of players || api.getPlayerEntries()) {
    if (!entry.spellSource && SpellCatalog.getSpell(entry.spellId)?.level === 0
      && api.isEntryAvailable(entry, { automaticSources: [] })) known.add(entry.spellId);
  }
  api.getLegacyEntries({ availableOnly: true }).forEach(entry => known.add(entry.spellId));
  return { known, automatic: !known.has(choice.defaultCantrip) };
}

// 能力自選法術（內容檔 spellChoices，例如法師爐火純青、成名法術）：可選的法術。
// from: spellbook 為法師法術書裡的法術，class 為本職業法表；環階須等於這一格，castingTime 有寫時施法時間須包含它。
function getClassSpellChoiceCandidates(classValue, choice, ring, context = getClassCantripChoiceContext(choice)) {
  if (context?.automatic) return [];
  const bookIds = choice.from === "spellbook" ? new Set(window.Spellbook?.getState?.().wizardSpellIds || []) : null;
  return SpellCatalog.getAllSpells().filter(spell => spell.level === ring
    && !context?.known.has(spell.spellId)
    && (bookIds ? bookIds.has(spell.spellId) : SpellCatalog.getClassIds(spell.spellId).includes(classValue))
    && (!choice.castingTime || SpellCatalog.getCastingTimes(spell.spellId).includes(choice.castingTime)));
}

// 選好的自選法術加進法術清單（職業來源，不佔準備數量）：use: at-will 以原環階隨意施放、升環耗法術位；
// use: once 每次休息免費 1 次（recover: short 時短休也恢復），其他時候耗法術位。不符合條件（例如已從法術書移除）的選擇不給予。
function getClassSpellChoiceSpecs(classValue, level, sources, players) {
  const chosen = window.SpellManagement?.collectClassFeatureCantrips() || {};
  return (window.getClassSpellChoices?.(classValue, level) || []).flatMap(choice => choice.slots.map(slot => {
    const context = getClassCantripChoiceContext(choice, sources, players);
    const spellId = context?.automatic ? choice.defaultCantrip : chosen[slot.key] || "";
    const eligible = context?.automatic ? SpellCatalog.getSpell(spellId)?.level === 0
      : getClassSpellChoiceCandidates(classValue, choice, slot.ring, context).some(spell => spell.spellId === spellId);
    const ring = slot.ring === 0 ? "cantrips" : slot.ring;
    return {
      level: choice.level,
      ring,
      spellId: eligible ? spellId : "",
      key: slot.key,
      source: CLASS_SPELL_SOURCE,
      sourceName: window.getClassRules?.(classValue)?.name || "",
      sourceLabel: `來源：${choice.label}`,
      sourcePriority: 25,
      sourceTag: "職業",
      spellClass: classValue,
      castMode: slot.ring === 0 ? "cantrip" : choice.use === "at-will" ? "at-will-or-slot" : "free-or-slot",
      freeUses: choice.use === "once" ? 1 : "",
      freeUsesRecover: choice.use === "once" ? choice.recover : "",
      fixedCastLevel: slot.ring,
      ritualAllowed: slot.ring > 0,
      areaId: getAreaIdForSpellRing(ring)
    };
  }));
}

// 職業選項給予的自選戲法欄（getClassFeatureCantripChoices，例如受祝福的勇者 2 個牧師戲法）。
function getClassFeatureCantripSpecs(classValue, level) {
  const chosen = window.SpellManagement?.collectClassFeatureCantrips() || {};
  return getClassFeatureCantripChoices(classValue).flatMap(choice => {
    if (level < choice.level || !(window.isCharacterClassOptionChecked?.(choice.checkboxId)
      ?? document.getElementById(choice.checkboxId)?.checked)) return [];
    return choice.keys.map(key => ({
      level: choice.level,
      ring: "cantrips",
      // 暫缺或不屬於指定法表的選擇留在原欄位，不能當成可施放的戲法。
      spellId: isClassFeatureCantripGrantSpell(choice, chosen[key]) ? chosen[key] : "",
      key,
      source: CLASS_SPELL_SOURCE,
      sourceName: choice.spellClassName,
      sourceLabel: choice.label,
      sourcePriority: 25,
      sourceTag: "職業",
      // 戰鬥風格從指定法表選戲法，施放時則算取得這個選項的職業法術。
      selectableSpellClass: choice.spellClass,
      spellClass: classValue,
      areaId: "cantrips-area"
    }));
  });
}

function classSpellCastingSpec(spell, classValue, level, spellLevel) {
  return {
    ...(spell.freeUses ? { freeUses: getSubclassSpellFreeUses(classValue, spell.freeUses, level), castMode: "free-or-slot", fixedCastLevel: spellLevel } : {}),
    ...(spell.ritualOnly ? { castMode: "ritual-only" } : {}),
    ...(spell.castAbility ? { castAbility: spell.castAbility } : {}),
    ...(spell.resource ? { castMode: "resource", resourceKey: spell.resource, resourceCost: spell.cost ?? 1 } : {}),
    ...(spell.resource || spell.restoreWith || spell.noComponents ? { resourceGrant: spell } : {}),
    ritualAllowed: !spell.resource && spell.ritualAllowed !== false
  };
}

// 重新查詢目前的職業等級與子職。存檔只保留來源識別，施法費用及說明以現行規則為準。
function getClassResourceSpellGrant(entry) {
  const classId = entry?.spellClass;
  if (!classId || !entry.sourceKey) return null;
  const level = window.getCharacterClassLevel?.(classId, null, { blank: 0 });
  if (!level) return null;
  const specs = [...getClassFeatureSpellSpecs(classId, level), ...getSubclassSpellGrantSpecsFor(classId, level)];
  return specs.find(spec => spec.key === entry.sourceKey && spec.spellId === entry.spellId && spec.resourceGrant) || null;
}

// 職業能力的始終準備法術。取得等級、來源鍵與免費施放次數都來自職業規則。
function getClassFeatureSpellSpecs(classValue, level) {
  const rules = window.getClassRules?.(classValue);
  return (rules?.features || []).filter(feature => feature.spells && level >= feature.level).flatMap(feature => feature.spells.flatMap(spell => {
    const grantedAt = spell.level ?? feature.level;
    if (level < grantedAt) return [];
    const spellLevel = SpellCatalog.getSpell(spell.id)?.level;
    if (!Number.isInteger(spellLevel)) return [];
    const ring = spellLevel === 0 ? "cantrips" : spellLevel;
    return [{
      level: grantedAt,
      ring,
      spellId: spell.id,
      key: spell.sourceKey,
      source: CLASS_SPELL_SOURCE,
      sourceName: rules.name,
      spellClass: classValue,
      // 沿用舊來源的顯示與存檔格式。德魯伊與遊俠由角色卡補上職業標籤。
      sourceLabel: classValue === "paladin" ? "職業" : `來源：${feature.name}`,
      sourcePriority: 25,
      ...(classValue === "druid" || classValue === "ranger" ? {} : { sourceTag: "職業" }),
      ...classSpellCastingSpec(spell, classValue, level, spellLevel),
      ...(feature.state?.castSpell?.id === spell.id ? { castStateId: feature.id } : {}),
      areaId: getAreaIdForSpellRing(ring)
    }];
  }));
}

function getClassBaseSpellSpecs(classValue, level) {
  const missionCantrips = getMissionCantripChoices().flatMap(({ checkboxId, className, label, sourceLabel }) => {
    const spellId = document.getElementById(`${checkboxId}-cantrip`)?.value || "";
    if (classValue !== className || level < 1 || !document.getElementById(checkboxId)?.checked || !spellId) return [];
    return [{
      level: 1, ring: "cantrips", spellId, key: `class-${checkboxId}-cantrip`,
      source: CLASS_SPELL_SOURCE, sourceName: label, sourceLabel,
      sourcePriority: 25, spellClass: className, castMode: "cantrip", areaId: "cantrips-area"
    }];
  });
  const discovery = classValue === "bard" ? getBardMagicalDiscoveryDerivedSpellSpecs() : [];
  return [...discovery, ...getClassFeatureSpellSpecs(classValue, level), ...missionCantrips];
}

// 子職法術：目前子職內容檔能力的 spells（或依下拉選單的 spellsByChoice，例如大地結社地貌），達到法術的等級才給予。
// 來源識別碼「subclass-職業-名稱-環階-法術-序號」寫進角色法術清單，名稱為 spellSourceKey 或子職名稱
// （依選項時接「・選項名稱」），序號為達到等級的法術中的位置；class-id-baseline.json 把關名稱。
// 較高等級的能力再列出已給予的法術並寫 freeUses（例如龍族術法 18 級「與龍同行」的龍族喚靈術）：不另加一筆，
// 只讓原本那筆多出免費施放次數，來源識別碼不變。
function getSubclassDerivedSpellSpecs() {
  const specs = getSubclassSpellGrantSpecs();
  const merged = [];
  specs.forEach(spec => {
    // 資源施法獨立列出。指定保留來源或可啟動狀態時只合併同職業的升級。
    const earlier = !spec.resourceKey && merged.find(item => !item.resourceKey && item.spellId === spec.spellId
      && (item.spellClass === spec.spellClass || !(item.castStateId || spec.castStateId || item.separateSpellSource || spec.separateSpellSource)));
    if (!earlier) { merged.push(spec); return; }
    if (spec.freeUses) Object.assign(earlier, { freeUses: spec.freeUses, castMode: "free-or-slot", fixedCastLevel: spec.ring === "cantrips" ? 0 : spec.ring });
  });
  // 同名法術保留兩張子職卡時，讓玩家在打開卡片前就能分辨施法來源。
  for (const spec of merged) {
    if (!spec.sourceTag && merged.some(item => item.spellId === spec.spellId && item.spellClass !== spec.spellClass)) {
      spec.sourceTag = spec.sourceLabel.replace(/^來源：/u, "");
    }
  }
  return merged;
}

// 子職法術的 freeUses：數字，或職業特性表欄位／values 名稱。
function getSubclassSpellFreeUses(classValue, freeUses, level) {
  if (typeof freeUses === "number") return freeUses;
  const abilityScores = Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(id =>
    [id, window.getEffectiveAbilityValue?.(id) ?? window.document?.getElementById?.(id)?.value]));
  const value = window.evaluateClassValue?.(classValue, freeUses, { level, abilityScores });
  return Number.isFinite(value) ? value : "";
}

// 每個職業看自己的職業等級與子職（等級未填時 0 級）。
function getSubclassSpellGrantSpecs() {
  return (window.getCharacterClassEntries?.(null, { blank: 0 }) || []).flatMap(({ classId, level }) => getSubclassSpellGrantSpecsFor(classId, level));
}

function getSubclassSpellGrantSpecsFor(classValue, level) {
  const subclass = window.getSelectedSubclass?.(classValue);
  if (!subclass) return [];
  const className = document.querySelector(`#class option[value="${classValue}"]`)?.textContent?.trim() || "職業";
  return subclass.features.filter(feature => level >= feature.level).flatMap(feature => {
    let sourceKey = feature.spellSourceKey || subclass.spellSourceKey || subclass.name;
    let label = subclass.name;
    let spells = feature.spells || [];
    if (feature.spellsByChoice) {
      // 起始職業讀頁面上的控制項，兼職的職業讀 __multiclass 那一筆的 options（例如兼職德魯伊的地貌，C6）。
      const value = String((window.getCharacterClassControlValue
        ? window.getCharacterClassControlValue(classValue, feature.spellsByChoice.control)
        : document.getElementById(feature.spellsByChoice.control)?.value) || "");
      const choice = feature.spellsByChoice.choices.find(item => item.value === value);
      if (!choice) return [];
      sourceKey += `・${choice.name}`;
      label += `・${choice.name}`;
      spells = choice.spells;
    }
    const pointCasting = feature.separateSpellSource && subclass.features.find(item =>
      item.castForSpellPoints === feature.id && item.level <= level);
    return spells.filter(spell => level >= (spell.level ?? feature.level)).flatMap((spell, index) => {
      const spellLevel = SpellCatalog.getSpell(spell.id)?.level;
      if (!Number.isInteger(spellLevel)) return [];
      const ring = spellLevel === 0 ? "cantrips" : spellLevel;
      // 另給來源鍵的資源施法與一般子職法術可同名，讓角色卡也能看出是哪項能力。
      const separateSource = spell.resource && feature.spellSourceKey;
      return [{
        level: spell.level ?? feature.level,
        ring,
        spellId: spell.id,
        key: `subclass-${classValue}-${sourceKey}-${ring}-${spell.id}-${index}`,
        source: SUBCLASS_SPELL_SOURCE,
        ...(feature.separateSpellSource ? { separateSpellSource: true } : {}),
        ...(pointCasting && spellLevel > 0 ? { pointCasting: pointCasting.name } : {}),
        sourceName: className,
        spellClass: classValue,
        sourceLabel: `來源：${separateSource ? feature.name : label}`,
        ...(separateSource ? { sourceTag: feature.name } : {}),
        sourcePriority: 30,
        ...classSpellCastingSpec(spell, classValue, level, spellLevel),
        ...(feature.state?.castSpell?.id === spell.id ? { castStateId: feature.id } : {}),
        areaId: getAreaIdForSpellRing(ring)
      }];
    });
  });
}

// 來源 key 沿用改譯前的祈喚名稱（免費次數 __spellManagement.freeUses 以此記錄，不可改成 ID）。
function getBuiltinInvocationSpellKey(invocation) {
  return `invocation-${invocation.formerName || invocation.name}-${invocation.spellId}`;
}

// 手動管理會連同原來源標籤一併保存。只依可辨識的內建來源更新顯示，不重算施法資格或用量。
function refreshSavedSpellSourceLabel(entry) {
  if (entry.spellSource === ELDRITCH_INVOCATION_SPELL_SOURCE) {
    const invocation = eldritchInvocations.find(item => item.formerName && item.spellId === entry.spellId
      && getBuiltinInvocationSpellKey(item) === entry.sourceKey);
    if (invocation) entry.sourceLabel = `來源：魔能祈喚（${invocation.name}）`;
  } else if (entry.spellSource === SUBCLASS_SPELL_SOURCE) {
    const subclass = window.getClassRules?.(entry.spellClass)?.subclasses?.find(item => item.spellSourceKey
      && entry.sourceKey.startsWith(`subclass-${entry.spellClass}-${item.spellSourceKey}-`));
    if (subclass) entry.sourceLabel = `來源：${subclass.name}`;
  } else if (entry.spellSource === CLASS_SPELL_SOURCE) {
    const choice = getMissionCantripChoices().find(item => entry.sourceKey === `class-${item.checkboxId}-cantrip`);
    if (choice) entry.sourceLabel = choice.sourceLabel;
  }
}

function getEldritchInvocationDerivedSpellSpecs() {
  if (!window.hasCharacterClass?.("warlock")) return [];
  const specs = eldritchInvocations.flatMap((invocation, index) => {
    if (!invocation.spellId || !isEffectiveInvocationInput(document.getElementById(getInvocationCheckboxId(index, 1)))) return [];
    const spell = SpellCatalog.getSpell(invocation.spellId);
    if (!spell) return [];
    const ring = spell.level === 0 ? "cantrips" : spell.level;
    return [{
      ring,
      spellId: invocation.spellId,
      key: getBuiltinInvocationSpellKey(invocation),
      source: ELDRITCH_INVOCATION_SPELL_SOURCE,
      sourceName: "契術師",
      spellClass: "warlock",
      sourceLabel: `來源：魔能祈喚（${invocation.name}）`,
      sourcePriority: 35,
      sourceTag: invocation.spellUse === "at-will" ? "隨意" : "職業",
      freeUses: invocation.spellUse === "once" ? 1 : "",
      castMode: invocation.spellUse === "at-will" ? "at-will" : "free-or-slot",
      fixedCastLevel: spell.level,
      ritualAllowed: false,
      areaId: getAreaIdForSpellRing(ring)
    }];
  });

  // 自訂魔能祈喚的給予法術（4d，user-content.js）：同內建祈喚的兩種施放方式；來源 key 用作品 ID（改名不會掉免費次數）。
  (window.UserContent?.getActiveClassOptionSpells?.() || []).forEach(entry => {
    const spell = SpellCatalog.getSpell(entry.spellId);
    if (!spell) return;
    const ring = spell.level === 0 ? "cantrips" : spell.level;
    specs.push({
      ring,
      spellId: entry.spellId,
      key: entry.key,
      source: ELDRITCH_INVOCATION_SPELL_SOURCE,
      sourceName: "契術師",
      spellClass: "warlock",
      sourceLabel: `來源：魔能祈喚（${entry.name}）`,
      sourcePriority: 35,
      sourceTag: entry.use === "at-will" ? "隨意" : "職業",
      freeUses: entry.use === "once" ? 1 : "",
      ...(entry.use === "resource" ? { resourceKey: entry.resourceKey, resourceCost: entry.resourceCost } : {}),
      castMode: entry.use === "resource" ? (entry.allowSlots && spell.level > 0 ? "resource-or-slot" : "resource")
        : entry.use === "at-will" ? (entry.allowSlots ? "at-will-with-slots" : "at-will") : entry.allowSlots === false ? "free-only" : "free-or-slot",
      fixedCastLevel: spell.level,
      ritualAllowed: false,
      areaId: getAreaIdForSpellRing(ring)
    });
  });

  if (!hasWarlockInvocation("warlock-pact-of-the-tome") || !hasCompletePactTomeSpellSelection()) return specs;
  const tomeSpells = [
    ...pactTomeSpellSelection.cantrips.map(spellId => ({ ring: "cantrips", spellId })),
    ...pactTomeSpellSelection.rituals.map(spellId => ({ ring: 1, spellId }))
  ];
  return specs.concat(tomeSpells.map((spell, index) => ({
    ...spell,
    key: `pact-tome-${spell.ring}-${index}`,
    source: PACT_TOME_SPELL_SOURCE,
    sourceName: "契術師",
    spellClass: "warlock",
    sourceLabel: "來源：書之魔契",
    sourcePriority: 36,
    sourceTag: "書契",
    castMode: "slot",
    fixedCastLevel: typeof spell.ring === "number" ? spell.ring : 0,
    ritualAllowed: true,
    areaId: getAreaIdForSpellRing(spell.ring)
  })));
}

function findFullSpellName(_ring, spellId) { return SpellCatalog.getDisplayName(spellId) || ""; }

function syncOriginAndSubclassDerivedSpellRows() { syncCurrentSpellSources(); }
