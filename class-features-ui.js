/**
 * 職業能力 UI：職業選項（祈喚、超魔、苦痛魔爆、互斥與進階選項、職業攻擊備註）、
 * 角色能力視窗、補齊職業選項提示與缺項檢查、使命／升級戲法與職業選項記憶接線
 * （傳統 script，不使用 defer）。職業資料以 class-content.generated.js 為準（由 content/ 職業內容檔建置）。
 *
 * - 於 sheet-character.js 之前同步載入，
 *   維持全域名稱供角色卡、pdf-launcher.js、spell-sources.js、spellbook.js、
 *   onboarding-tour.js、action-panel.js、tabletop-*.js 等呼叫。
 * - 只放函式與狀態宣告；頂層只登記 window.getInvocationCantripSelections、window.getAgonizingBlastSelections
 *   與 spellmanagementchange 監聽。種族／背景能力、AC 與核心事件綁定、初始化仍在 index.html。
 */
// 兼職預備（A3）：某個職業的職業等級（character-rules.js；沒有這個職業或等級未填時 0）。算規則的地方經這裡或
// getCharacterClassEntries()；職業區塊與職業頁的畫面（子職選單、等級選單、職業選項記憶、頁面內容）照舊讀控制項，C2／C3 重做。
function getClassFeatureClassLevel(classId) {
  return window.getCharacterClassLevel?.(classId, null, { blank: 0 }) || 0;
}

function syncStartingClassOptions(saved) {
  const select = document.getElementById("class");
  if (!select) return;
  const selected = typeof saved === "string" ? saved : select.value;
  const choices = (window.getCharacterClassCatalog?.({ source: "user" }) || []).map(rules => ({
    value: rules.id, label: window.formatUserContentName(rules.name), user: true
  }));
  if (window.UserContent?.isUserClassId?.(selected) && !choices.some(option => option.value === selected)) {
    choices.push({ value: selected, label: "找不到的自創職業", user: true, disabled: true });
  }
  select.querySelector('[data-user-content-group="class"]')?.remove();
  appendUserGroupedOptions(select, choices, "class");
  select.value = Array.from(select.options).some(option => option.value === selected) ? selected : "";
}

function updateClassFeatureOptionVisibility() {
  const classValue = document.getElementById("class")?.value || "";
  const level = Number.parseInt(document.getElementById("level")?.value || "0", 10) || 0;
  // 子職選單：達到子職等級就顯示；只有一個子職時也顯示，但鎖住不給選（見 syncSubclassOptions），存預設子職。
  const rules = window.getClassRules?.(classValue);
  const select = document.getElementById("subclass");
  const hideSubclass = !rules || !rules.subclassLevel || (!rules.subclasses.length && !select?.value) || level < rules.subclassLevel;
  document.getElementById("subclass-control")?.classList.toggle("is-hidden", hideSubclass);
  window.SubclassControl?.sync(select, !hideSubclass && rules.subclasses.length === 1);
  document.getElementById("druid-land-control")?.classList.toggle("is-hidden", !window.hasClassFeature?.(classValue, "druid-circle-of-the-land-spells", level));
}

// 可選等級依職業內容檔的 maxLevel（未選職業時取各職業的最大值）；生命骰數量選單同步為 0～最高等級。
// 目前等級超過新職業的上限時改為上限。index.html 的靜態選項只是腳本載入前的預設。
function syncLevelOptions() {
  const all = typeof classRules === "undefined" ? {} : classRules;
  const classValue = document.getElementById("class")?.value || "";
  const maxLevel = window.getClassRules?.(classValue)?.maxLevel || Math.max(0, ...Object.values(all).map(rules => rules.maxLevel || 0));
  if (!maxLevel) return;
  const rebuild = (select, from, placeholder) => {
    if (!select) return;
    const values = Array.from({ length: maxLevel - from + 1 }, (_, index) => String(from + index));
    if (Array.from(select.options, option => option.value).filter(Boolean).join(" ") === values.filter(Boolean).join(" ")) return;
    const previous = select.value;
    select.replaceChildren(...(placeholder ? [new Option(placeholder, "")] : []), ...values.map(value => new Option(value, value, value === "0")));
    select.value = !previous && placeholder ? "" : (values.includes(previous) ? previous : values[values.length - 1]);
  };
  rebuild(document.getElementById("level"), 1, "--");
  rebuild(document.getElementById("lifedicen"), 0);
}

// 子職選單（#subclass，存進角色資料）：選項為目前職業內容檔的子職（預設子職在前，自創子職收進最後一組「自創子職」、只寫名稱）；
// 目前值不屬於此職業時改為預設子職。只有一個子職時鎖定（選單照常顯示，見 updateClassFeatureOptionVisibility）；
// 分享模式由 lockShareModeIdentitySelects() 鎖定（data-share-locked）。
// 找不到的自訂子職（規劃 15.5）：值是 user-sc-…、這台裝置的內容庫沒有它時保留原值，多一個停用的「找不到的自訂子職」選項並選著它
// （data-missing-subclass 記著原值與當時的職業；換職業才改回預設，換等級、換其他選項都留著；玩家改選別的子職才換掉）。
const MISSING_SUBCLASS_LABEL = "找不到的自創子職";
function syncSubclassOptions() {
  const select = document.getElementById("subclass");
  if (!select) return;
  const classValue = document.getElementById("class")?.value || "";
  const rules = window.getClassRules?.(classValue);
  const subclasses = rules?.subclasses || [];
  const ids = subclasses.map(subclass => subclass.id);
  const current = select.value || select.dataset.missingSubclass || "";
  const sameClass = select.dataset.subclassOwner === classValue;
  select.dataset.subclassOwner = classValue;
  // 玩家改選了別的子職、或換了職業：找不到的那個值不再保留。
  if (select.dataset.missingSubclass && (select.dataset.missingClass !== classValue
    || (select.value && select.value !== select.dataset.missingSubclass))) {
    delete select.dataset.missingSubclass;
    delete select.dataset.missingClass;
  }
  const missingClass = window.UserContent?.isUserClassId?.(classValue) && !rules;
  if (sameClass && (missingClass || rules?.source === "user") && window.UserContent?.isUserSubclassId?.(current) && !ids.includes(current)) {
    select.dataset.missingSubclass = current;
    select.dataset.missingClass = classValue;
  }
  const missing = select.dataset.missingSubclass && !ids.includes(select.dataset.missingSubclass) ? select.dataset.missingSubclass : "";
  const missingLabel = window.isMissingSubclassSource?.(classValue, missing) ? "缺少內容包的子職" : MISSING_SUBCLASS_LABEL;
  // 自創子職收進最後一組「自創子職」、只寫名稱（分享頁加「(自創)」）；找不到的那個接在最後。
  const placeholder = rules?.source === "user" && subclasses.length ? [{ value: "", label: "選擇子職" }] : [];
  const wanted = [...placeholder, ...subclasses.map(subclass => subclass.source === "user"
    ? { value: subclass.id, label: window.formatUserContentName?.(subclass.name) || subclass.name, user: true }
    : { value: subclass.id, label: subclass.name }), ...(missing ? [{ value: missing, label: missingLabel, disabled: true }] : [])];
  const optionKey = option => `${option.value}\u0000${option.label}\u0000${option.user ? 1 : 0}`;
  const currentKeys = Array.from(select.options, option => optionKey({ value: option.value, label: option.textContent, user: option.parentElement?.tagName === "OPTGROUP" }));
  if (currentKeys.join("\u0001") !== wanted.map(optionKey).join("\u0001")) {
    select.replaceChildren();
    appendUserGroupedOptions(select, wanted, "subclass");
  }
  if (missing) select.value = missing;
  else {
    select.value = current;
    if (!ids.includes(select.value)) select.value = rules?.defaultSubclass || "";
  }
  if (!missing) {
    delete select.dataset.missingSubclass;
    delete select.dataset.missingClass;
  }
  select.disabled = wanted.length <= 1 || select.dataset.shareLocked === "true";
}

// 子職改變：重算職業詳情、選項可用性、數值、動作、資源與衍生法術（同職業／等級改變）。
function applySubclassChange(event) {
  // 親自切換子職時，沿用職業選項記憶記下剛離開的子職選項。讀檔與分享不讀寫本機記憶。
  const owner = getCurrentClassOptionOwner();
  const selects = isCommittedCharacterSelectionChange(event) && canUseClassOptionMemory()
    ? getClassOptionRules().selects.filter(item => item.className === owner.className && item.subclass && (item.rollTable || item.fallbackSave)) : [];
  if (selects.length) {
    const values = {};
    for (const { id } of selects) {
      const control = document.getElementById(id);
      if (control) values[id] = control.value;
    }
    if (Object.keys(values).length) window.ClassOptionMemory.remember(owner.className, { level: owner.level, values });
  }
  syncSubclassOptions();
  syncClassToolRows();
  updateHPDisplay();
  updateClassFeature();
  if (selects.length) {
    const values = window.ClassOptionMemory.get(owner.className)?.values;
    for (const { id } of selects) {
      if (values?.[id]) setClassOptionControlValue(document.getElementById(id), values[id]);
    }
  }
  updateClassFeatureOptionVisibility();
  syncAdvancedClassFeatureControls();
  syncDerivedFeatRows();
  updateACDisplay();
  updateSpeedDisplay();
  populateHandAttacks();
  syncOriginAndSubclassDerivedSpellRows();
  updateSpellsByClassLevel();
  updateClassFeatureChoiceReminder();
}

// 載入資料後確定子職（選單選項依職業建立，欄位順序不影響結果）。沒有子職欄位的舊資料為預設子職；
// 無法辨識的子職改為預設子職，回傳 true 讓呼叫端提示。找不到的自訂子職（user-sc-…）保留原值、規則當成沒有子職，
// 回傳 "missing" 讓呼叫端提示一次（規劃 15.5）。
function restoreSubclassSelection(data) {
  const select = document.getElementById("subclass");
  if (!select) return false;
  const saved = typeof data.subclass === "string" ? data.subclass : "";
  const classValue = document.getElementById("class")?.value || "";
  const rules = window.getClassRules?.(classValue);
  const missingSource = window.isMissingSubclassSource?.(classValue, saved, data);
  if (missingSource || (window.UserContent?.isUserSubclassId?.(saved) && (rules || window.UserContent.isUserClassId?.(classValue))
    && !rules?.subclasses.some(subclass => subclass.id === saved))) {
    select.dataset.missingSubclass = saved;
    select.dataset.missingClass = classValue;
    select.value = "";
    syncSubclassOptions();
    // 不觸發 change（不改值、不寫選項記憶），只重算規則與畫面。
    applySubclassChange();
    return missingSource ? "missingSource" : "missing";
  }
  syncSubclassOptions();
  const known = Array.from(select.options).some(option => option.value === saved && !option.disabled);
  const next = known ? saved : window.getClassRules?.(document.getElementById("class")?.value || "")?.defaultSubclass || "";
  if (select.value !== next) {
    select.value = next;
    select.dispatchEvent(new Event("change"));
  }
  return Boolean(saved) && !known && select.options.length > 0;
}

// 勾選後額外學會 1 個戲法的選項（內容檔選項的 grants.cantrips，count 為 1，例如魔術使、術者）：選項下方出現戲法選單
// 「選項 ID-cantrip」。學會 2 個戲法的選項（受祝福的勇者、德魯伊教戰士）另由職業能力戲法處理。
let missionCantripChoicesCache = null;
function getMissionCantripChoices() {
  const source = typeof classRules === "undefined" ? null : classRules;
  const revision = window.getClassContentRevision?.() ?? 0;
  if (missionCantripChoicesCache?.source === source && missionCantripChoicesCache.revision === revision) return missionCantripChoicesCache.choices;
  const choices = Object.values(source || {}).flatMap(rules => rules.features.flatMap(feature => (feature.options || [])
    .filter(option => option.grants?.cantrips?.count === 1)
    .map(option => Object.freeze({
      checkboxId: option.id,
      className: option.grants.cantrips.list,
      label: `${option.name}：額外${source[option.grants.cantrips.list]?.name || ""}戲法`,
      sourceLabel: `來源：${option.name}`
    }))));
  missionCantripChoicesCache = { source, revision, choices: Object.freeze(choices) };
  return missionCantripChoicesCache.choices;
}

// 選項 grants.cantrips 數量 2 以上（受祝福的勇者、德魯伊教戰士）：勾選且達到能力等級後自選戲法，
// 選擇存在 SpellManagement 的職業特性戲法，欄位鍵為 class-<選項 ID>-cantrip-<序號>。不帶職業時回傳全部。
let classFeatureCantripChoicesCache = null;
function getClassFeatureCantripChoices(className) {
  const source = typeof classRules === "undefined" ? null : classRules;
  const revision = window.getClassContentRevision?.() ?? 0;
  if (classFeatureCantripChoicesCache?.source !== source || classFeatureCantripChoicesCache.revision !== revision) {
    const choices = Object.values(source || {}).flatMap(rules => rules.features.flatMap(feature => (feature.options || [])
      .filter(option => option.grants?.cantrips?.count > 1)
      .map(option => {
        const { count, list, label } = option.grants.cantrips;
        const sourceKey = `class-${option.id}`;
        return Object.freeze({
          className: rules.id,
          checkboxId: option.id,
          level: feature.level,
          spellClass: list,
          spellClassName: source[list]?.name || "",
          label: label || option.name,
          sourceKey,
          keys: Object.freeze(Array.from({ length: count }, (_, index) => `${sourceKey}-cantrip-${index + 1}`))
        });
      })));
    classFeatureCantripChoicesCache = { source, revision, choices: Object.freeze(choices) };
  }
  const { choices } = classFeatureCantripChoicesCache;
  return className === undefined ? choices : choices.filter(choice => choice.className === className);
}

// 能力自選法術（spellChoices，例如法師爐火純青）也存在 SpellManagement 的職業特性戲法，職業選項記憶一併處理。
function isClassFeatureCantripKey(className, key) {
  return getClassFeatureCantripChoices(className).some(choice => choice.keys.includes(key))
    || (window.getClassSpellChoiceKeys?.(className) || []).includes(key);
}

// 武器精通選單（內容檔 picks 的 weaponMastery；建置在職業頁「武器精通」段落輸出空選單，data-class-pick 為能力 ID）：
// 選項為職業熟練、有精通屬性的武器，值為武器名稱；超過目前等級數量的選單隱藏但保留選擇。
function getWeaponMasteryPickControls() {
  return Array.from(document.querySelectorAll(`:is(${CLASS_FEATURE_CONTAINER_SELECTOR}) select[data-class-pick]`));
}

// 每個職業看自己的職業等級（等級未填時視為 1 級）。
function getActiveWeaponMasteryPicks() {
  return (window.getCharacterClassEntries?.() || []).flatMap(entry =>
    window.getClassPicks?.(entry.classId, entry.level, { kind: "weaponMastery", subclassId: entry.subclassId }) || []);
}

function getWeaponMasteryWeapon(name) {
  if (!name) return null;
  return (typeof getAllWeapons === "function" ? getAllWeapons() : []).find(weapon => weapon.名稱 === name) || null;
}

function renderClassPickChoices() {
  // 武器與熟練判斷在 index.html 後段的 script 定義；早於它們的呼叫先略過，之後的重繪會補上。
  if (typeof getAllWeapons !== "function" || typeof isWeaponProficient !== "function") return;
  const controls = getWeaponMasteryPickControls();
  if (!controls.length) return;
  const allWeapons = getAllWeapons().filter(weapon => !isFixedHandChoice(weapon.名稱) && hasMeaningfulEquipmentValue(weapon.精通) && isWeaponProficient(weapon));
  // picks 的 weapons: melee（例如野蠻人）只列近戰武器。
  const meleeOnly = new Set((window.getCharacterClassEntries?.() || []).flatMap(entry =>
    window.getClassPicks?.(entry.classId, 20, { kind: "weaponMastery", subclassId: entry.subclassId }) || [])
    .filter(({ pick }) => pick.weapons === "melee").map(({ feature }) => feature.id));
  // 同一輪共用選項文字。熟練、作品或名稱異動時重建，僅等級或選擇變動則保留原選項。
  const choices = allWeapons.map(weapon => ({
    weapon, value: weapon.名稱, label: `${window.formatEquipmentName?.(weapon.名稱) ?? weapon.名稱}（${weapon.精通}）`
  }));
  const melee = meleeOnly.size ? choices.filter(({ weapon }) => getWeaponDefinition(weapon)?.kind === "melee") : [];
  controls.forEach(select => {
    const options = meleeOnly.has(select.dataset.classPick) ? melee : choices;
    const existing = select.options;
    if (existing.length !== options.length + 1 || options.some(({ value, label }, index) =>
      existing[index + 1].value !== value || existing[index + 1].textContent !== label)) {
      const current = select.value;
      select.replaceChildren(new Option("-- 請選擇武器 --", ""), ...options.map(({ value, label }) => new Option(label, value)));
      if (options.some(option => option.value === current)) select.value = current;
    }
    if (select.dataset.classPickBound === "true") return;
    select.dataset.classPickBound = "true";
    select.addEventListener("change", () => {
      syncClassPickChoices();
      if (typeof syncUserFeatMasteryExclusion === "function") syncUserFeatMasteryExclusion();
      window.updateWeaponMasteryBadges?.();
      updateClassFeatureChoiceReminder();
      scheduleSaveAllFields();
    });
  });
  syncClassPickChoices();
}

// 先依各職業等級決定名額，再排除所有生效格已選的武器。降級時仍保留隱藏格的值。
function syncClassPickChoices() {
  const controls = getWeaponMasteryPickControls();
  if (!controls.length) return;
  const counts = new Map(getActiveWeaponMasteryPicks().map(({ feature, count }) => [feature.id, count]));
  // 自訂專長列旁已選的精通武器（feat-ui.js）也不能重複選。
  const userPicks = typeof getUserFeatRowChoice === "function"
    ? Array.from(document.querySelectorAll("#feats-area > .form-row")).flatMap(row => getUserFeatRowChoice(row).masteries) : [];
  controls.forEach(select => {
    const slot = select.closest("[data-class-pick-slot]");
    const visible = Number(slot?.dataset.classPickSlot || 0) <= (counts.get(select.dataset.classPick) || 0);
    if (slot) slot.hidden = !visible;
  });
  const taken = new Set([...controls.filter(select => !isClassPickSlotHidden(select)).map(select => select.value), ...userPicks]);
  controls.forEach(select => {
    const slot = select.closest("[data-class-pick-slot]");
    // 目前選的值即使重複也保留可選（既有資料不靜默清掉，由缺項提醒請玩家改選）。
    Array.from(select.options).forEach(option => { option.disabled = Boolean(option.value) && taken.has(option.value) && option.value !== select.value; });
    const view = slot?.querySelector("[data-weapon-rule-kind]");
    const masteries = getWeaponMasteryNames(getWeaponMasteryWeapon(select.value));
    const mastery = masteries.join("、");
    if (view) {
      view.dataset.weaponRule = masteries[0] || "";
      view.dataset.masteries = JSON.stringify(masteries);
      view.disabled = !mastery;
      view.setAttribute("aria-label", mastery ? `查看${mastery}精通說明` : "請先選擇武器");
    }
  });
}

// 目前等級已選的精通武器（顯示中的選單），加上效果來源給的精通名額選的武器（getActiveEffectSources() 每筆的 masteries）；
// 沒有武器精通選擇時為空集合。
function getSelectedWeaponMasteries() {
  return new Set([...getWeaponMasteryPickControls().filter(select => !isClassPickSlotHidden(select)).map(select => select.value),
    ...(window.getActiveEffectSources?.() || []).flatMap(entry => entry.masteries || [])].filter(Boolean));
}

// 超過目前等級數量的選單（欄位本身 hidden；職業頁所在的視窗關閉時不算）。
function isClassPickSlotHidden(select) {
  return Boolean(select.closest("[data-class-pick-slot]")?.hidden);
}

// 職業選擇（內容檔 picks）的缺項：專精（技能列的專精勾選框總數）、職業額外語言、武器精通，達到能力等級仍未選滿時提醒。
// 法術書法術（塑能學者）無法分辨來源，不提醒。額外技能熟練（原初學識、額外熟練項）由 proficiency-check.js 提醒；
// 它有結果時專精也由它提醒（skipExpertise），這裡的專精總數只是它不適用時的備援。
function getClassPickIssues(className, level, { skipExpertise = false, seenLanguages = new Set(), seenMasteries = new Set() } = {}) {
  const rules = window.getClassRules?.(className);
  if (!rules) return [];
  const picks = window.getClassPicks?.(className, level) || [];
  const issues = [];
  const expertiseRequired = picks.filter(({ pick }) => pick.kind === "expertise").reduce((sum, { count }) => sum + count, 0);
  const expertiseChecked = document.querySelectorAll(".circle-checkbox:checked").length;
  if (!skipExpertise && expertiseRequired && expertiseChecked < expertiseRequired) issues.push({
    message: `${rules.name}專精尚未選完（${expertiseChecked}/${expertiseRequired}）。`,
    tab: "skills",
    selector: "#skill-bonus-section",
    focusSelector: ".circle-checkbox:not(:checked):not(:disabled)"
  });
  const languages = picks.some(({ pick }) => pick.kind === "language") ? getClassLanguageSelects(className) : [];
  const missingLanguage = languages.find(select => !select.value);
  const duplicate = languages.find(select => {
    if (!select.value) return false;
    if (seenLanguages.has(select.value)) return true;
    seenLanguages.add(select.value);
    return false;
  });
  const languageTarget = duplicate || missingLanguage;
  if (languageTarget) issues.push({
    message: duplicate ? `${rules.name}額外語言「${getLanguageLabel(duplicate.value)}」和已知語言重複，請改選。` : `${rules.name}額外語言尚未選擇。`,
    tab: "skills",
    selector: `#${languageTarget.id}`,
    focusSelector: `#${languageTarget.id}`,
    highlightSelector: "#tab-skills .language-card"
  });
  picks.filter(({ pick }) => pick.kind === "weaponMastery").forEach(({ feature, pick, count }) => {
    const fields = pick.fields.slice(0, count).map(id => document.getElementById(id)).filter(Boolean);
    const missing = fields.find(field => !field.value);
    let duplicate;
    const before = seenMasteries.size;
    for (const field of fields) {
      if (!field.value) continue;
      if (seenMasteries.has(field.value)) duplicate ||= field;
      seenMasteries.add(field.value);
    }
    const target = duplicate || missing;
    if (target) issues.push({
      message: duplicate
        ? `${rules.name}${feature.name}「${duplicate.value}」和其他精通重複，請改選。`
        : `${rules.name}${feature.name}尚未選完（${seenMasteries.size - before}/${count}）。`,
      tab: "basic",
      selector: `#${target.id}`,
      focusSelector: `#${target.id}`
    });
  });
  return issues;
}

// 職業選項（勾選框與下拉選單）的職業、可用等級與群組：由職業內容檔的 options／select、choose 與能力等級推得
// （class-content.generated.js 的 classRules）。本檔同步載入、早於產生檔，故第一次使用時才建立。
let classOptionRulesCache = null;
function getClassOptionRules() {
  const source = typeof classRules === "undefined" ? null : classRules;
  const revision = window.getClassContentRevision?.() ?? 0;
  if (classOptionRulesCache?.source === source && classOptionRulesCache.revision === revision) return classOptionRulesCache;
  const groups = [];
  const selects = [];
  const availability = new Map();
  const attackNotes = [];
  const featureAttackNotes = [];
  Object.values(source || {}).forEach(rules => {
    [...rules.features.map(feature => [feature, null]), ...rules.subclasses.flatMap(subclass => subclass.features.map(feature => [feature, subclass.id]))].forEach(([feature, subclass]) => {
      // subclass：子職能力的選項只在選擇該子職時可用（職業能力為 null）。
      const requirement = Object.freeze({ className: rules.id, minimumLevel: feature.level, subclass });
      const label = `${rules.name}${feature.choiceName || feature.name}`;
      if (feature.options) {
        const ids = Object.freeze(feature.options.map(option => option.id));
        ids.forEach(id => availability.set(id, requirement));
        feature.options.filter(option => option.attackNote).forEach(option => attackNotes.push(Object.freeze({
          id: option.id,
          note: option.attackNote,
          byLevel: Object.freeze(Object.entries(option.attackNoteByLevel || {}).map(([level, note]) => [Number(level), note]).sort((x, y) => x[0] - y[0])),
          display: option.attackNoteDisplay || {}
        })));
        groups.push(Object.freeze({
          ...requirement,
          ids,
          label,
          // choose: 1 的選項互斥；changeOn／choiceGroup 的選項是同一選擇組（只保留一個勾選）。
          choose: feature.choose,
          exclusive: feature.choose === 1,
          choiceGroup: Boolean(feature.changeOn || feature.choiceGroup),
          featChoice: feature.options.some(option => option.featChoice)
        }));
      }
      // 能力本身的攻擊備註（聖光打擊）：達到能力等級就加，不需勾選；attackNoteWeapons: melee 只加在近戰武器。
      if (feature.attackNote) featureAttackNotes.push(Object.freeze({
        requirement,
        note: feature.attackNote,
        onHit: feature.onHitDamage && { ...feature.onHitDamage, label: feature.name },
        melee: feature.attackNoteWeapons === "melee"
      }));
      if (feature.select) {
        availability.set(feature.select.id, requirement);
        const { id, rollTable, castManifestation, fallbackSave } = feature.select;
        selects.push(Object.freeze({ ...requirement, id, label, rollTable: rollTable || castManifestation, fallbackSave }));
      }
    });
  });
  classOptionRulesCache = { source, revision, groups, selects, availability, attackNotes, featureAttackNotes };
  return classOptionRulesCache;
}

function getClassOptionGroup(id) {
  return getClassOptionRules().groups.find(group => group.ids.includes(id)) || null;
}

function isClassOptionControl(id) {
  return Boolean(getClassOptionGroup(id));
}

function isClassOptionChoiceGroupControl(id) {
  return Boolean(getClassOptionGroup(id)?.choiceGroup);
}

function enforceExclusiveCheckboxChoice(ids, changedId) {
  const changed = document.getElementById(changedId);
  if (!ids.includes(changedId) || !changed?.checked) return;
  ids.filter(id => id !== changedId).forEach(id => {
    const input = document.getElementById(id);
    if (input) input.checked = false;
  });
}

// 互斥選項（choose: 1，例如神聖使命、戰鬥風格類型、狩獵目標）：勾選一項時取消同組其他項。
function enforceClassOptionExclusivity(changedId) {
  const group = getClassOptionGroup(changedId);
  if (group?.exclusive) enforceExclusiveCheckboxChoice(group.ids, changedId);
  else if (group) syncClassOptionCount(group);
}

// 超額時仍能取消任何一項。讀檔或降級留下的勾選照清單順序生效，不能在還原途中截斷。
function syncClassOptionCount(group) {
  const controls = group.ids.map(id => document.getElementById(id)).filter(Boolean);
  if (!controls.length || !isClassOptionRequirementMet(group)) return;
  const limit = window.getClassOptionLimit(group, getClassFeatureClassLevel(group.className));
  const checked = controls.filter(input => input.checked);
  const list = controls[0].closest(".druid-mission-options, ul");
  const panel = controls[0].closest(CLASS_OPTION_PANEL_SELECTOR);
  if (list) {
    let lead = list.previousElementSibling;
    if (!lead?.classList.contains("user-subclass-options__lead")) {
      lead = document.createElement("p");
      lead.className = "user-subclass-options__lead";
      lead.setAttribute("aria-live", "polite");
      list.before(lead);
    }
    lead.textContent = `已選 ${checked.length}／${limit}` + (checked.length > limit ? "，依清單順序生效。" : "");
  }
  controls.forEach(input => {
    input.disabled = !input.checked && checked.length >= limit;
    input.setAttribute("aria-disabled", String(input.disabled));
    const label = input.closest("label");
    label?.querySelector(".user-subclass-option__tag")?.remove();
    if (checked.indexOf(input) >= limit) label?.append(Object.assign(document.createElement("span"), {
      className: "user-subclass-option__tag", textContent: "超過數量・不生效"
    }));
  });
  if (panel) syncClassOptionPanel(panel);
}

let characterChoiceWarningsHidden = false;

function isCharacterCoreSelectionComplete() {
  return ["class", "level", "background", "race"].every(id => Boolean(document.getElementById(id)?.value));
}

// 快速創角會覆寫整張角色卡，入口只放在還沒開始填的角色卡。
const QUICK_BUILD_BLANK_FIELDS = Object.freeze(["class", "level", "background", "race", "str", "dex", "con", "int", "wis", "cha"]);
function syncQuickBuildEntry() {
  const entry = document.getElementById("help-quick-build-btn");
  if (entry) entry.hidden = QUICK_BUILD_BLANK_FIELDS.some(id => document.getElementById(id)?.value);
}
document.addEventListener("change", event => {
  if (QUICK_BUILD_BLANK_FIELDS.includes(event.target?.id)) syncQuickBuildEntry();
});
// 屬性擲骰與購點由程式填入，只送出 input。玩家正在打字時不收起，免得輸入框跳走，等離開欄位（change）再更新。
document.addEventListener("input", event => {
  if (!event.isTrusted && QUICK_BUILD_BLANK_FIELDS.includes(event.target?.id)) syncQuickBuildEntry();
});

function updateClassFeatureChoiceReminder() {
  syncQuickBuildEntry();
  syncManualSpellSourceControls();
  syncMissionCantripChoices();
  syncLevelUpCantripChoice();
  const reminder = document.getElementById("class-feature-choice-reminder");
  if (!reminder) return;

  // 職業缺項提醒等職業、等級、背景與種族都選好才顯示。
  // 多勾的技能與專精只列在這裡，不進匯出前檢查；要關掉用「隱藏警告」。
  const issues = isCharacterCoreSelectionComplete()
    ? [...getClassFeatureChoiceIssues(), ...(window.ProficiencyCheck?.getExtraIssues?.() || []),
      // 兼職的屬性 13 先決條件（C2，multiclass-ui.js）：只提醒、不進匯出前檢查。
      ...(window.MulticlassUI?.getPrerequisiteIssues?.() || [])]
    : [];
  const warningToggle = document.getElementById("character-choice-warning-toggle");
  if (warningToggle) warningToggle.hidden = characterChoiceWarningsHidden || issues.length === 0;
  reminder.replaceChildren();
  issues.forEach(issue => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "class-feature-choice-link";
    button.setAttribute("aria-label", `${issue.message}前往補填`);
    const copy = document.createElement("span");
    copy.textContent = issue.message;
    const action = document.createElement("span");
    action.textContent = "前往";
    button.append(copy, action);
    button.addEventListener("click", () => {
      if (issue.expandFeatSelector) {
        const row = document.querySelector(issue.expandFeatSelector)?.closest("#feats-area .form-row");
        if (row) {
          row.dataset.featDisclosureInitialized = "true";
          row.dataset.featExpanded = "true";
          syncFeatRowDisclosure(row);
          saveFeatDisclosurePreferences();
        }
      }
      Promise.resolve(window.onboardingTour?.jumpToTarget(issue)).catch(error => console.warn("無法前往職業選項：", error));
    });
    reminder.appendChild(button);
  });
  reminder.hidden = characterChoiceWarningsHidden || issues.length === 0;
}

function isClassOptionControlAvailable(id) {
  const requirement = getClassOptionRules().availability.get(id);
  if (!requirement) return true;
  return isClassOptionRequirementMet(requirement);
}

// 角色有這個職業、職業等級（等級未填時 0）達到、子職相符。
function isClassOptionRequirementMet(requirement) {
  const classValue = requirement.className;
  return Boolean(window.hasCharacterClass?.(classValue)) && getClassFeatureClassLevel(classValue) >= requirement.minimumLevel
    && (!requirement.subclass || window.getSelectedSubclassId?.(classValue) === requirement.subclass);
}

function removeManagedAttackNoteFragment(value, fragment) {
  const escaped = escapeRegExp(fragment);
  const pattern = new RegExp(`(^|[；;]\\s*)${escaped}(?=\\s*(?:[；;]|$))`, "gu");
  return String(value || "")
    .replace(pattern, "")
    .replace(/^\s*[；;]\s*/u, "")
    .trimEnd();
}

function setManagedAttackNoteFragment(input, fragment, enabled) {
  if (!input || !fragment) return;
  const withoutFragment = removeManagedAttackNoteFragment(input.value, fragment);
  const nextValue = enabled
    ? `${withoutFragment}${withoutFragment ? "；" : ""}${fragment}`
    : withoutFragment;
  if (input.value === nextValue) return;
  input.value = nextValue;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

// 雙手武器佔用副手時，副手下拉的值與攻擊列名稱都是這段佔位文字，不是武器。
const TWO_HANDED_OFF_HAND_PLACEHOLDER = "(雙手佔用)";

function getClassAttackNoteName(hand) {
  const name = isWeaponAttackAutomationEnabled()
    ? document.getElementById(hand === "main" ? "mainHand" : "offHand")?.value || ""
    : document.getElementById(`atk-${hand}-name`)?.value.trim() || "";
  if (!name || name === TWO_HANDED_OFF_HAND_PLACEHOLDER || window.isShieldItem?.(name) || window.getHeldMagicItem?.(name)) return "";
  return name;
}

// 選項的攻擊備註（內容檔 options[].attackNote，例如神聖打擊的「+1d8光/黯傷害」）：勾選且可用時加進武器攻擊備註。
// 備註隨角色保存，移除時以完全相同的字串比對，故內容檔不可改字（class-id-baseline.json 把關）。
// attackNoteByLevel：達到等級後改用另一段字（神聖打擊 14 級「+2d8光/黯傷害」），其他等級的字串一律移除。
// level 省略時看這個選項所屬職業的職業等級。
function getClassOptionAttackNote(id, level = getClassFeatureClassLevel(getClassOptionRules().availability.get(id)?.className)) {
  const entry = getClassOptionRules().attackNotes.find(item => item.id === id);
  if (!entry) return "";
  const numericLevel = Number.parseInt(level, 10) || 0;
  return entry.byLevel.reduce((note, [minimum, text]) => numericLevel >= minimum ? text : note, entry.note);
}

// 把備註裡的自動文字換成跑團攻擊卡（card）或 PDF（pdf）的寫法。存檔與備註欄仍是原文，玩家自己寫的部分不變。
function formatAttackNote(text, place) {
  return getClassOptionRules().attackNotes.flatMap(({ display }) => Object.entries(display))
    .reduce((note, [stored, shown]) => shown[place] ? note.split(stored).join(shown[place]) : note, String(text || ""));
}
window.formatAttackNote = formatAttackNote;

// 跑團的額外傷害與角色卡備註共用取得條件。備註可以手填，不能從文字反推加骰。
function getMeleeHitDamage() {
  return getClassOptionRules().featureAttackNotes
    .filter(entry => entry.onHit && isClassOptionRequirementMet(entry.requirement)).map(entry => entry.onHit);
}

function syncClassFeatureAttackNotes() {
  const { attackNotes, featureAttackNotes } = getClassOptionRules();
  const notes = attackNotes.flatMap(({ id, note, byLevel }) => {
    const current = getClassOptionAttackNote(id);
    const enabled = isClassOptionControlAvailable(id) && Boolean(document.getElementById(id)?.checked);
    return [note, ...byLevel.map(([, text]) => text)].map(text => ({ note: text, enabled: enabled && text === current }));
  });
  featureAttackNotes.forEach(({ requirement, note, melee }) => notes.push({
    note,
    melee,
    enabled: isClassOptionRequirementMet(requirement)
  }));
  ["main", "off"].forEach(hand => {
    const noteInput = document.getElementById(`atk-${hand}-note`);
    const name = getClassAttackNoteName(hand);
    // 神聖打擊、原初打擊只在武器列加註。聖光打擊也適用於徒手與武藝。
    const weapon = Boolean(name) && !window.isUnarmedHandChoice?.(name);
    // 手填的自訂名稱沿用原本的近戰備註，留給玩家自行刪改。
    const meleeAttack = Boolean(name) && (isWeaponAttackAutomationEnabled()
      ? window.isUnarmedHandChoice?.(name) || window.getWeaponDefinition?.(name)?.kind === "melee"
      : !window.isRangedWeapon?.(window.getWeaponByName?.(name)));
    // 先移除不適用的字串，再加上目前等級的那一段，備註裡的順序才會和只有一段時相同。
    notes.filter(({ enabled }) => !enabled).forEach(({ note }) => setManagedAttackNoteFragment(noteInput, note, false));
    notes.filter(({ enabled }) => enabled).forEach(({ note, melee }) => setManagedAttackNoteFragment(noteInput, note, melee ? meleeAttack : weapon));
  });
}

function syncAdvancedClassFeatureControls() {
  const { availability, groups } = getClassOptionRules();
  availability.forEach((requirement, id) => {
    const control = document.getElementById(id);
    if (!control) return;
    const available = isClassOptionControlAvailable(id);
    control.disabled = !available;
    control.setAttribute("aria-disabled", String(!available));
    control.closest(".feature-choice-card, .class-feature-option")?.classList.toggle("is-unavailable", !available);
    if (!available && control.type === "checkbox") control.checked = false;
    if (control instanceof HTMLSelectElement) {
      if (!available) control.value = "";
      const roll = control.parentElement.querySelector("button[data-roll-class-choice]");
      if (roll) roll.disabled = !available;
      syncRollTableDetail(control);
    }
  });
  // 同一選擇組（changeOn／choiceGroup）只保留第一個勾選，修正舊資料的重複勾選。
  groups.filter(group => group.choiceGroup).forEach(group => {
    const checked = group.ids.map(id => document.getElementById(id)).filter(input => input?.checked);
    checked.slice(1).forEach(input => { input.checked = false; });
  });
  groups.filter(group => !group.exclusive).forEach(syncClassOptionCount);
  const output = document.getElementById("classFeatures");
  if (output) setupAutoSave(output);
  document.querySelectorAll(CLASS_OPTION_PANEL_SELECTOR).forEach(panel => setupAutoSave(panel));
  syncClassFeatureAttackNotes();
}

// 魔能祈喚與超魔法選項：契術師、術士內容檔的附錄小節（classRules 的 appendix，kind 為 invocations／metamagic）。
// 勾選框 ID 依小節順序編號並寫進存檔，故內容檔只能在最後新增小節。本檔早於產生檔載入，
// 由 index.html 初始化時呼叫 loadEldritchInvocationOptions()／loadMetamagicOptions() 填入同一個陣列。
const eldritchInvocations = [];
const metamagicOptions = [];

// 選擇卡片的資料：prerequisite／detail 為純文字（先決條件或消耗），body 為小節內文 HTML。
function getClassAppendixOptions(className, kind) {
  const rules = typeof classRules === "undefined" ? null : classRules[className];
  const appendix = (rules?.appendix || []).find(item => item.kind === kind);
  return (appendix?.parts || []).map(part => ({
    part,
    prerequisite: part.prerequisite || "",
    detail: part.detail || "",
    body: part.html || ""
  }));
}

function loadEldritchInvocationOptions() {
  eldritchInvocations.splice(0, eldritchInvocations.length, ...getClassAppendixOptions("warlock", "invocations").map(({ part, prerequisite, detail, body }) => ({
    id: part.id,
    name: part.name,
    prerequisite,
    detail,
    body,
    ...(part.spell ? { spellId: part.spell.id, spellUse: part.spell.use, formerName: part.formerName } : {}),
    ...(part.repeatable ? { repeatable: true } : {}),
    // 每次選取要指定的契術師戲法（苦痛魔爆、魔能長槍、斥力魔爆）。
    ...(part.cantripTarget ? { cantripTarget: part.cantripTarget } : {}),
    ...(part.level > 1 ? { minWarlockLevel: part.level } : {}),
    // 先決祈喚（小節 ID）、給予（效果來源）與跑團提示（tabletop-mode.js 的 getClassHintEntries），見 syncWarlockInvocationStates。
    ...(part.requires ? { requires: part.requires } : {}),
    ...(part.grants ? { grants: part.grants } : {}),
    ...(part.extraAttack ? { extraAttack: part.extraAttack } : {}),
    ...(part.hint ? { hint: part.hint } : {}),
    ...(part.hints ? { hints: part.hints } : {})
  })));
}

function getInvocationCheckboxId(index, slot = 1) {
  return `eldritch-invocation-${index}-${slot}`;
}

// 判斷特定祈喚一律用內容檔小節的 ID（勾選框的 data-invocation-id），不用名稱。
const AGONIZING_BLAST_INVOCATION_ID = "warlock-agonizing-blast";
const PACT_OF_THE_TOME_INVOCATION_ID = "warlock-pact-of-the-tome";

function getInvocationCantripSelectId(index, slot = 1) {
  return `eldritch-invocation-${index}-${slot}-cantrip`;
}

function isInvocationCantripSelectId(id) {
  return /^eldritch-invocation-\d+-\d+-cantrip$/.test(String(id || ""));
}

function isEldritchInvocationCheckboxId(id) {
  return /^eldritch-invocation-\d+-\d+$/.test(String(id || ""));
}

// 祈喚指定的戲法要造成傷害。斥力魔爆另需攻擊檢定，魔能長槍的射程至少 10 呎。
// 自創戲法的射程由作者填文字時無法判斷，保留可選。
function canTargetInvocationCantrip(spellId, target = {}) {
  if (target.attack && !SpellCatalog.hasAttackRoll(spellId)) return false;
  if (!target.attack && !SpellCatalog.hasDamageOutcome(spellId)) return false;
  if (!target.minRange) return true;
  const range = SpellCatalog.getCastTraits(spellId)?.range;
  return range === undefined || range?.feet >= target.minRange || Boolean(range?.miles);
}

function getKnownWarlockCantrips(target) {
  const spells = (window.SpellManagement?.getEntries({ availableOnly: true }) || []).flatMap(entry => {
    const spell = SpellCatalog.getSpell(entry.spellId);
    const isWarlock = entry.spellClass === "warlock" || entry.spellSource === PACT_TOME_SPELL_SOURCE;
    return spell?.level === 0 && isWarlock && canTargetInvocationCantrip(entry.spellId, target) ? [spell] : [];
  });
  return [...new Map(spells.map(spell => [spell.spellId, spell])).values()]
    .sort((left, right) => left.nameZh.localeCompare(right.nameZh, "zh-Hant"));
}

function getInvocationCantripSelects(invocationId = "") {
  return Array.from(document.querySelectorAll("select[data-invocation-cantrip-slot]"))
    .filter(select => !invocationId || select.dataset.cantripInvocation === invocationId);
}

const getInvocationCantripOption = select => eldritchInvocations.find(option => option.id === select?.dataset.cantripInvocation);
const getInvocationCantripPlaceholder = option => `<option value="">--選擇契術師${option?.cantripTarget?.attack ? "攻擊" : "傷害"}戲法--</option>`;

// 生效中的祈喚指定了哪些戲法。
function getInvocationCantripSelections(invocationId) {
  return getInvocationCantripSelects(invocationId).flatMap(select => {
    const checkbox = document.getElementById(select.dataset.checkboxId || "");
    return isEffectiveInvocationInput(checkbox) && select.value ? [select.value] : [];
  });
}

const getAgonizingBlastSelections = () => getInvocationCantripSelections(AGONIZING_BLAST_INVOCATION_ID);

function syncInvocationCantripSelections(options = {}) {
  const manual = Boolean(window.SpellManagement?.isManual());
  const cleared = [];
  eldritchInvocations.filter(option => option.cantripTarget).forEach(option => {
    const selects = getInvocationCantripSelects(option.id);
    if (!selects.length) return;
    if (manual) {
      // Hidden automatic choices must not be cleared by edits to the manual list.
      const spells = SpellCatalog.getAllSpells().filter(spell => spell.level === 0
        && canTargetInvocationCantrip(spell.spellId, option.cantripTarget));
      selects.forEach(select => {
        const previous = select.value;
        select.innerHTML = getInvocationCantripPlaceholder(option) + spellOptionsHtml(spells);
        if (!keepMissingCustomSpellOption(select, previous)) select.value = previous;
      });
    } else if (syncInvocationCantripGroup(option, selects)) cleared.push(option.name);
  });
  if (cleared.length && options.notify !== false) {
    window.AppDialog?.notify(`${cleared.join("、")}的戲法選擇已失效或重複，已清除；請重新選擇。`, { tone: "warning" });
  }
}

// 同一個祈喚重複選取時，每次要指定不同的戲法。不同祈喚可以指定同一個。
function syncInvocationCantripGroup(option, selects) {
  const eligible = getKnownWarlockCantrips(option.cantripTarget);
  const eligibleIds = new Set(eligible.map(spell => spell.spellId));
  const accepted = new Set();
  let clearedInvalid = false;

  selects.forEach(select => {
    const checkbox = document.getElementById(select.dataset.checkboxId || "");
    const active = isEffectiveInvocationInput(checkbox);
    // 勾著但先決條件不符（不生效）：戲法選擇照留、不檢查，恢復生效時再檢查。
    const retained = Boolean(checkbox?.checked) && !active;
    const previous = select.value || "";
    const valid = active && eligibleIds.has(previous) && !accepted.has(previous);
    const nextValue = valid || retained || (active && isMissingCustomSpellValue(previous)) ? previous : "";
    if (previous && !nextValue) clearedInvalid = true;
    if (nextValue) accepted.add(nextValue);
    select.disabled = !active;
    select.setAttribute("aria-disabled", String(!active));
    select.innerHTML = getInvocationCantripPlaceholder(option) + spellOptionsHtml(eligible);
    if (!keepMissingCustomSpellOption(select, nextValue)) {
      if (retained && nextValue && !Array.from(select.options).some(item => item.value === nextValue)) {
        select.appendChild(new Option(SpellCatalog.getDisplayName?.(nextValue) || nextValue, nextValue));
      }
      select.value = nextValue;
    }
  });

  const selectedValues = new Set(getInvocationCantripSelections(option.id));
  selects.forEach(select => {
    Array.from(select.options).forEach(item => {
      if (!item.value) return;
      item.disabled = item.dataset.missingCustomSpell === "true" || (item.value !== select.value && selectedValues.has(item.value));
    });
  });
  return clearedInvalid;
}

function applyInvocationCantripState(data = {}) {
  syncInvocationCantripSelections({ notify: false });
  getInvocationCantripSelects().forEach(select => {
    const requested = String(data[select.id] || "");
    // 這張角色有這次選取的紀錄卻沒指定戲法時清空，不沿用同頁前一張角色的選擇。
    if (!requested && [select.id, select.dataset.checkboxId].some(id => Object.hasOwn(data, id))) select.value = "";
    else if (requested && Array.from(select.options).some(option => option.value === requested && !option.disabled)) {
      select.value = requested;
    } else if (document.getElementById(select.dataset.checkboxId)?.checked) {
      keepMissingCustomSpellOption(select, requested);
    }
    syncInvocationCantripSelections({ notify: false });
  });
  updateWarlockInvocationSummary();
}

window.getInvocationCantripSelections = getInvocationCantripSelections;
window.getAgonizingBlastSelections = getAgonizingBlastSelections;

async function openInvocationCantripModal(invocationIndex, trigger) {
  if (window.SpellManagement?.isManual()) return;
  const activeSlots = getInvocationCheckboxInputs(invocationIndex)
    .filter(isEffectiveInvocationInput)
    .map(input => ({
      slot: Number.parseInt(input.dataset.invocationSlot || "0", 10),
      select: document.getElementById(getInvocationCantripSelectId(invocationIndex, input.dataset.invocationSlot))
    }))
    .filter(entry => Number.isFinite(entry.slot) && entry.slot > 0 && entry.select);
  if (!activeSlots.length) return;
  const { name } = eldritchInvocations[invocationIndex];

  syncInvocationCantripSelections({ notify: false });
  const modalSlots = [];
  await window.AppDialog?.showContent({
    title: `${name}：戲法設定`,
    message: `為每個已選的${name}指定不同的契術師戲法。`,
    cancelLabel: "取消",
    confirmLabel: "套用設定",
    initialFocus: "content",
    trigger,
    renderContent(body) {
      const refreshModalSlots = () => {
        const chosen = new Set(modalSlots.map(entry => entry.control.value).filter(Boolean));
        modalSlots.forEach(entry => {
          Array.from(entry.control.options).forEach(option => {
            option.disabled = option.dataset.missingCustomSpell === "true"
              || Boolean(option.value && option.value !== entry.control.value && chosen.has(option.value));
          });
          const spell = SpellCatalog.getSpell(entry.control.value);
          entry.description.innerHTML = spell
            ? renderSpellDescHtml(spell.desc || "—")
            : "選擇戲法後，可在此查看法術說明。";
        });
      };

      activeSlots.forEach(({ slot, select: sourceSelect }) => {
        const field = document.createElement("section");
        field.className = "invocation-cantrip-setting";
        const label = document.createElement("label");
        label.textContent = `第 ${slot} 次套用戲法`;
        const control = document.createElement("select");
        control.className = "invocation-cantrip-setting__select";
        control.innerHTML = sourceSelect.innerHTML;
        control.value = sourceSelect.value;
        label.appendChild(control);
        const description = document.createElement("div");
        description.className = "invocation-cantrip-setting__description";
        field.append(label, description);
        body.appendChild(field);
        modalSlots.push({ control, description, sourceSelect });
        control.addEventListener("change", refreshModalSlots);
      });
      refreshModalSlots();
    },
    resolveConfirm() {
      modalSlots.forEach(({ control, sourceSelect }) => { sourceSelect.value = control.value; });
      syncInvocationCantripSelections();
      updateWarlockInvocationSummary();
      // 兼職的契術師：選的戲法收進那個職業的 options（這裡不派 change，C3-a）。
      scheduleMulticlassFeatureCapture(getMulticlassAppendixOwner("invocations"));
      if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
      return true;
    }
  });
}

// 先決條件或消耗（純文字）；沒有則為空字串。
function getFeatureChoiceDetail(option) {
  return option.prerequisite ? `（先決條件：${option.prerequisite}）` : option.detail;
}

// 說明的 HTML（先決條件或消耗一行＋內文），供跑團動作說明與快速創角轉成純文字。
function getFeatureChoiceSourceHtml(option) {
  const detail = option ? getFeatureChoiceDetail(option) : "";
  return `${detail ? `<p>${escapeHtml(detail)}</p>` : ""}${option?.body || ""}`;
}

function formatFeatureChoiceText(option) {
  const detail = getFeatureChoiceDetail(option);
  const detailHtml = !detail ? ""
    : `<div class="feature-choice-card__meta">${option.prerequisite ? `<span class="invocation-prereq">先決條件：${escapeHtml(option.prerequisite)}</span>` : escapeHtml(detail)}</div>`;
  return `${detailHtml}${option.body ? highlightSpellNamesInClassFeature(option.body) : ""}`;
}

// invocationId：魔能祈喚小節的 ID（例如 warlock-pact-of-the-blade）。勾著而且生效（先決條件符合）才算。
function hasWarlockInvocation(invocationId) {
  return isWarlockInvocationIdEffective(invocationId);
}

function renderSelectedFeatureSummary(summaryEl, items, emptyText, formatOption) {
  if (!summaryEl) return;
  if (!items.length) {
    summaryEl.innerHTML = `<div class="selection-summary-empty">${escapeHtml(emptyText)}</div>`;
    return;
  }

  const merged = [];
  items.forEach(item => {
    const existing = merged.find(entry => entry.name === item.name);
    if (existing) {
      existing.count += 1;
      return;
    }
    merged.push({ ...item, count: 1 });
  });

  summaryEl.innerHTML = `<div class="selection-summary-list">${merged.map(item => {
    const body = item.option ? formatOption(item.option) : "";
    return `<article class="selection-summary-card">
      <div class="selection-summary-head">
        <strong class="selection-summary-title">${escapeHtml(item.name)}</strong>
        ${item.count > 1 ? `<span class="selection-summary-badge">x${item.count}</span>` : ""}
      </div>
      ${body ? `<div class="selection-summary-body">${body}</div>` : ""}
    </article>`;
  }).join("")}</div>`;
}

// 契術師的職業等級（等級未填時視為 1 級）；不是契術師時 0。
function getWarlockInvocationSelectionLimit() {
  return window.hasCharacterClass?.("warlock") ? calculateWarlockInvocationSelectionLimit("warlock", window.getCharacterClassLevel("warlock")) : 0;
}

function isWarlockInvocationAvailable(invocation) {
  if (!invocation) return false;
  const level = getClassFeatureClassLevel("warlock");
  return level >= 1
    && (!invocation.minWarlockLevel || level >= invocation.minWarlockLevel);
}

// 先決條件（規劃 21.21，和自訂魔能祈喚一致）：契術師、等級夠、先決祈喚（內容檔的 requires）勾著而且生效。
// 等級不夠（含不是契術師）時不能勾；先決祈喚沒勾可以先勾（2026-11-28 修訂）。勾著但不符的保留、標「先決條件不符・不生效」，
// 不給法術、按鈕、專長格、效果與提示，不算數量，取消勾選就移除；先決祈喚勾上就生效。
function isWarlockInvocationPrereqMet(invocation, depth = 0) {
  if (!isWarlockInvocationAvailable(invocation)) return false;
  if (!invocation.requires) return true;
  return depth < 4 && isWarlockInvocationIdEffective(invocation.requires, depth + 1);
}

function isWarlockInvocationIdEffective(invocationId, depth = 0) {
  const index = eldritchInvocations.findIndex(option => option.id === invocationId);
  if (index < 0 || !getInvocationCheckboxInputs(index).some(input => input.checked)) return false;
  return isWarlockInvocationPrereqMet(eldritchInvocations[index], depth);
}

// 勾選框（含可重複祈喚的第 2 次以後）是否勾著而且生效。
function isEffectiveInvocationInput(input) {
  const invocation = eldritchInvocations[Number.parseInt(input?.dataset.invocationIndex ?? "", 10)];
  return Boolean(input?.checked && invocation && isWarlockInvocationPrereqMet(invocation));
}

function getEffectiveWarlockInvocationInputs() {
  return Array.from(document.querySelectorAll("#eldritch-invocations-output input[data-invocation-id]")).filter(isEffectiveInvocationInput);
}

// 勾著而且生效的內建祈喚（跑團提示等讀；每個祈喚一筆，可重複的也只一筆）。
function getEffectiveBuiltinInvocations() {
  if (!window.hasCharacterClass?.("warlock")) return [];
  return eldritchInvocations.filter((invocation, index) => getInvocationCheckboxInputs(index).some(isEffectiveInvocationInput));
}

// 內建祈喚的給予（內容檔的 grants）當成效果來源，character-rules.js 的 getActiveEffectSources() 讀（照內容檔專長的 builtin）。
function getActiveBuiltinInvocationEffectSources() {
  return getEffectiveBuiltinInvocations().filter(invocation => invocation.grants).map(invocation => ({
    source: { kind: "invocation", id: invocation.id, label: invocation.name, builtin: true },
    effects: JSON.parse(JSON.stringify(invocation.grants)), picks: {}, masteries: []
  }));
}

const INVOCATION_PREREQ_TAG = "先決條件不符・不生效";

// 卡片狀態：沒勾而且等級不夠的停用；勾著但條件不符的保持可按（才能取消）並標示。不是契術師時取消勾選（換職業）。
function syncWarlockInvocationStates() {
  const isWarlock = Boolean(window.hasCharacterClass?.("warlock"));
  eldritchInvocations.forEach((invocation, index) => {
    const inputs = getInvocationCheckboxInputs(index);
    if (!isWarlock) inputs.forEach(input => { input.checked = false; });
  });
  eldritchInvocations.forEach((invocation, index) => {
    const inputs = getInvocationCheckboxInputs(index);
    const met = isWarlockInvocationPrereqMet(invocation);
    // 可以勾＝職業與等級夠（先決祈喚沒勾也可以先勾）。
    const checkable = isWarlockInvocationAvailable(invocation);
    inputs.forEach(input => { input.disabled = !checkable && !input.checked; });
    const retained = !met && inputs.some(input => input.checked);
    const card = document.getElementById(getInvocationCheckboxId(index, 1))?.closest(".feature-choice-card");
    if (!card) return;
    const unavailable = !checkable && !retained;
    card.classList.toggle("is-unavailable", unavailable);
    card.setAttribute("aria-disabled", String(unavailable));
    let tag = card.querySelector("[data-invocation-status]");
    if (retained && !tag) {
      tag = document.createElement("span");
      tag.className = "user-subclass-option__tag";
      tag.dataset.invocationStatus = "prereq";
      tag.textContent = INVOCATION_PREREQ_TAG;
      card.querySelector(".feature-choice-card__heading strong")?.after(tag);
    } else if (!retained) tag?.remove();
    const settings = card.querySelector("[data-invocation-cantrip-settings]");
    if (settings) settings.disabled = !inputs.some(isEffectiveInvocationInput);
  });
}

function syncWarlockInvocationAvailability() {
  syncWarlockInvocationStates();
  syncInvocationCantripSelections({ notify: false });
  updateWarlockInvocationSummary();
}

function enforceCheckboxSelectionLimit(inputs, limit, changedInput, alertMessage, shouldAlert = true) {
  const checkedInputs = inputs.filter(input => input.checked);
  if (checkedInputs.length <= limit) return true;

  if (changedInput?.checked) {
    changedInput.checked = false;
    if (shouldAlert) window.AppDialog?.notify(alertMessage, { tone: "info" });
    return false;
  }

  checkedInputs.slice(limit).forEach(input => {
    input.checked = false;
  });
  return false;
}

function syncMetamagicSelectionLimit() {
  const inputs = Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]"));
  if (!inputs.length) return true;
  // 術士的職業等級（不是術士或等級未填時 0）。
  const available = getClassFeatureClassLevel("sorcerer") >= 2;
  inputs.forEach(input => {
    input.disabled = !available;
    input.setAttribute("aria-disabled", String(!available));
    input.closest(".feature-choice-card")?.classList.toggle("is-unavailable", !available);
    if (!available) input.checked = false;
  });
  if (!available) return true;
  return enforceCheckboxSelectionLimit(inputs, getMetamagicSelectionLimit(), null, `目前等級的超魔法已達可選數量（${getMetamagicSelectionLimit()} 個）。如需更換，請先取消一個。`, false);
}

// 只處理起始職業的勾選，兼職的術士由兼職選項還原。資料沒有這組欄位時（例如只改等級）保留目前選擇。
function restoreMetamagicSelection(data) {
  const inputs = Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]"))
    .filter(input => !input.dataset.multiclassOption);
  if (!inputs.some(input => Object.hasOwn(data, input.id))) return;
  inputs.forEach(input => { input.checked = data[input.id] === true; });
  syncMetamagicSelectionLimit();
  updateMetamagicSummary();
}

function syncWarlockInvocationSelectionLimit() {
  const inputs = Array.from(document.querySelectorAll("#eldritch-invocations-output input[data-invocation-name]"));
  if (!inputs.length) return true;
  // 先決條件不符的勾選保留、不算數量。
  return enforceCheckboxSelectionLimit(inputs.filter(isEffectiveInvocationInput), getWarlockInvocationSelectionLimit(), null, "魔能祈喚勾選數量超過目前等級上限。", false);
}

function getMetamagicCheckboxId(index) {
  return `metamagic-option-${index + 1}`;
}

function loadMetamagicOptions() {
  // cost：消耗的術法點（內容檔小節的 cost），跑團超魔法區的「使用」按鈕照這個數扣點。metamagic：施法視窗套用的效果。
  metamagicOptions.splice(0, metamagicOptions.length, ...getClassAppendixOptions("sorcerer", "metamagic").map(({ part, prerequisite, detail, body }) => ({
    name: part.name, prerequisite, detail, body, metamagic: part.metamagic, ...(Number.isInteger(part.cost) ? { cost: part.cost } : {}) })));
}

function getCheckedMetamagicNames() {
  return Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]:checked"))
    .map(input => input.dataset.metamagicName)
    .filter(Boolean);
}

function renderMetamagicOptions() {
  const output = document.getElementById("metamagicOptions");
  if (!output) return;

  const previouslyChecked = new Set(getCheckedMetamagicNames());
  const availableOptions = metamagicOptions;

  if (!availableOptions.length) {
    output.innerHTML = "無資料";
    return;
  }

  output.innerHTML = availableOptions.map((option, index) => {
    const checkboxId = getMetamagicCheckboxId(index);
    const checked = previouslyChecked.has(option.name) ? " checked" : "";
    const detail = getFeatureChoiceDetail(option);

    return `<article class="feature-choice-card feature-choice-card--metamagic">
      <label class="feature-choice-card__heading" for="${checkboxId}">
        <input type="checkbox" id="${checkboxId}" data-metamagic-name="${escapeHtml(option.name)}"${checked} data-character-field>
        <strong>${escapeHtml(option.name)}</strong>
        ${detail ? `<span class="feature-choice-card__meta">${escapeHtml(detail)}</span>` : ""}
      </label>
      ${option.body ? `<div class="feature-choice-card__body">${highlightSpellNamesInClassFeature(option.body)}</div>` : ""}
    </article>`;
  }).join("");

  output.querySelectorAll("input[type='checkbox']").forEach(el => {
    el.addEventListener("change", event => {
      if (el.checked) {
        const allowed = enforceCheckboxSelectionLimit(
          Array.from(output.querySelectorAll("input[data-metamagic-name]")),
          // 玩家點的才把自訂的算進去（讀檔、職業記憶還原時內建優先，多的自訂由 user-content.js 標「超過數量」）。
          Math.max(0, getMetamagicSelectionLimit() - (event.isTrusted ? getUserClassOptionCountedCount("metamagic") : 0)),
          el,
          `目前等級的超魔法已達可選數量（${getMetamagicSelectionLimit()} 個）。如需更換，請先取消一個。`,
          event.isTrusted
        );
        if (!allowed) {
          updateMetamagicSummary();
          if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
          return;
        }
      }
      updateMetamagicSummary();
      if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
    });
  });  markMulticlassAppendixControls("metamagic");
}

function updateMetamagicSummary() {
  const summaryEl = document.getElementById("metamagic-summary");
  if (!summaryEl) return;

  const picks = [];
  metamagicOptions.forEach((option, index) => {
    const input = document.getElementById(getMetamagicCheckboxId(index));
    if (input?.checked) picks.push({ name: option.name, option });
  });

  renderSelectedFeatureSummary(summaryEl, picks, "尚未勾選超魔法", formatFeatureChoiceText);
  window.UserContent?.appendClassOptionSummary?.("metamagic", summaryEl);
  renderUserClassOptionCards("metamagic");
}

// ── 自訂職業選項（4d，user-content.js）：內建清單最後的自訂魔能祈喚、超魔法卡片與「已選 N／M」 ──
// 勾選存在 __userClassOptions（UserContent），卡片只是鏡像；和內建一起算數量上限（內建排在前面）。
const USER_CLASS_OPTION_VIEWS = Object.freeze({
  invocations: Object.freeze({ classId: "warlock", output: "eldritch-invocations-output", count: "invocation-choice-count" }),
  metamagic: Object.freeze({ classId: "sorcerer", output: "metamagicOptions", count: "metamagic-choice-count" })
});

// 這份清單算進數量的自訂選項（生效的加超過數量的）：勾內建時要把它們算進上限。
function getUserClassOptionCountedCount(listKey) {
  return window.UserContent?.getClassOptionCount?.(listKey)?.user || 0;
}

function renderUserClassOptionCards(listKey) {
  const view = USER_CLASS_OPTION_VIEWS[listKey];
  const output = document.getElementById(view.output);
  const countEl = document.getElementById(view.count);
  const active = Boolean(window.hasCharacterClass?.(view.classId));
  if (!output) return;
  if (!active || !window.UserContent?.renderClassOptionCards) {
    output.querySelectorAll("[data-user-class-option-card]").forEach(item => item.remove());
    if (countEl) countEl.textContent = "";
    return;
  }
  window.UserContent.renderClassOptionCards(listKey, output);
  const count = window.UserContent.getClassOptionCount(listKey);
  if (countEl) countEl.textContent = count.limit ? `已選 ${count.selected}／${count.limit}` : "";
}

// 自訂職業選項或內容庫改了（user-content.js 呼叫）：兩份清單的摘要、卡片與計數重畫。
function renderUserClassOptionViews() {
  updateWarlockInvocationSummary();
  updateMetamagicSummary();
  renderOptionLibraryViews();
}
window.renderUserClassOptionViews = renderUserClassOptionViews;

// ── 「職業、特性、背景、種族」以外的頁籤（超魔、魔祈、掛職業與掛子職的選項庫）──
// 只有一個時插在「背景」前面，兩個以上時全部放到第二排。只看數量、不看寬度，轉向時不換位置。
const CHARACTER_FEATURE_MAIN_TABS = Object.freeze(["creation", "class", "background", "race"]);

function getCharacterFeatureTabButtons() {
  return Array.from(document.querySelectorAll(".character-features-tabs [data-feature-tab]"));
}

function getSelectedCharacterFeatureTab() {
  return document.querySelector('.character-features-tabs [aria-selected="true"]')?.dataset.featureTab || "class";
}

function layoutCharacterFeatureTabs() {
  const [main, extra] = document.querySelectorAll(".character-features-tabs");
  if (!main || !extra) return;
  const current = getCharacterFeatureTabButtons().filter(button => !CHARACTER_FEATURE_MAIN_TABS.includes(button.dataset.featureTab));
  // 內建的在前，選項庫照建立先後接在後面。
  const buttons = current.slice().sort((a, b) => Number(a.dataset.featureTabOrder || 0) - Number(b.dataset.featureTabOrder || 0));
  const split = buttons.filter(button => !button.hidden).length > 1;
  const row = split ? extra : main;
  if (buttons.some((button, index) => button.parentElement !== row || button !== current[index])) {
    const focused = document.activeElement;
    const anchor = split ? null : main.querySelector('[data-feature-tab="background"]');
    buttons.forEach(button => row.insertBefore(button, anchor));
    if (buttons.includes(focused)) focused.focus({ preventScroll: true });
  }
  extra.hidden = !split;
}

// 依角色增減的頁籤與面板（ID 照 key，不存檔）。entry：{ key, label, name, order, classId, classTitle }；create 建立面板的內容容器。
function syncCharacterFeatureExtraTab(entry, kind, create) {
  const tabId = `character-features-tab-${entry.key}`;
  const panelId = `character-features-panel-${entry.key}`;
  let button = document.getElementById(tabId);
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.id = tabId;
    button.className = "condition-reference-tab";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", "false");
    button.setAttribute("aria-controls", panelId);
    button.tabIndex = -1;
    button.dataset.featureTab = entry.key;
    button.dataset.featureTabKind = kind;
    document.querySelector('.character-features-tabs [data-feature-tab="background"]').before(button);
  }
  button.dataset.featureTabOrder = String(entry.order);
  button.textContent = entry.label;
  button.title = entry.name;
  button.setAttribute("aria-label", entry.name);
  let panel = document.getElementById(panelId);
  if (!panel) {
    panel = document.createElement("div");
    panel.id = panelId;
    panel.className = "section character-feature-panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tabId);
    panel.dataset.featurePanel = entry.key;
    panel.dataset.featureTabKind = kind;
    panel.hidden = true;
    panel.inert = true;
    if (entry.classTitle) {
      const title = document.createElement("h3");
      title.className = "character-feature-title";
      title.dataset.featureTitle = "class";
      title.hidden = true;
      panel.appendChild(title);
    }
    create(panel);
    document.getElementById("background-features-section").before(panel);
  }
  // 面板標題寫擁有它的職業（兼職時不一定是起始職業）。
  panel.dataset.featureClass = entry.classId || "";
  return panel;
}

function removeCharacterFeatureExtraTabs(kind, keys) {
  document.querySelectorAll(`[data-feature-tab-kind="${kind}"]`).forEach(item => {
    if (!keys.includes(item.dataset.featureTab || item.dataset.featurePanel)) item.remove();
  });
}

// ── 有自己頁籤的職業選項（內容檔的 optionTab）──
// 建置把選項清單放在能力段落的 [data-class-options]。角色擁有這項能力時，清單搬到自己頁籤的面板，段落改列已選名稱與前往的按鈕。
// 只是預覽別的子職時沒有頁籤，清單留在段落裡供閱讀。勾選框的 ID、存檔欄位與兼職標記都照原本的。
const CLASS_OPTION_PANEL_SELECTOR = ".class-option-panel";

function getClassOptionTabFeature(classId, featureId) {
  const rules = window.getClassRules?.(classId);
  return [rules, ...(rules?.subclasses || [])].flatMap(owner => owner?.features || []).find(feature => feature.id === featureId && feature.optionTab) || null;
}

const getClassOptionTabKey = featureId => `options-${featureId}`;
const getClassOptionPanel = featureId => document.getElementById(`character-features-panel-${getClassOptionTabKey(featureId)}`);

function getClassOptionPanels(classId) {
  return Array.from(document.querySelectorAll(CLASS_OPTION_PANEL_SELECTOR)).filter(panel => panel.dataset.featureClass === classId);
}

// 重畫職業內容前先拿掉面板裡的舊清單，不和剛畫好的同 ID 勾選框並存。
function detachClassOptionLists(panels) {
  panels.forEach(panel => panel.querySelector("[data-class-options]")?.remove());
}

function createClassOptionTabLink(feature) {
  const link = document.createElement("p");
  link.className = "class-option-tab-link";
  link.dataset.classOptionLink = feature.id;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.openFeatureTab = getClassOptionTabKey(feature.id);
  button.textContent = `前往「${feature.optionTab.label}」`;
  button.setAttribute("aria-label", `前往${feature.choiceName || feature.name}頁籤`);
  link.append(Object.assign(document.createElement("span"), { textContent: getClassOptionPanel(feature.id)?.dataset.selection || "" }), button);
  return link;
}

function buildClassOptionPanel(panel, feature) {
  const name = feature.choiceName || feature.name;
  panel.classList.add("class-option-panel");
  panel.dataset.classOptionFeature = feature.id;
  const add = (tag, className) => panel.appendChild(Object.assign(document.createElement(tag), { className }));
  if (readingCharacterRules) add("div", "output class-option-panel__list");
  else {
    add("div", "selection-summary class-option-panel__summary").setAttribute("aria-live", "polite");
    add("div", "class-option-panel__facts");
    const disclosure = add("details", "feature-choice-disclosure option-library__disclosure");
    disclosure.open = true;
    const summary = Object.assign(document.createElement("summary"), { textContent: `${name}選項` });
    summary.tabIndex = 0;
    summary.appendChild(Object.assign(document.createElement("span"), { className: "feature-choice-count option-library__count" }));
    disclosure.append(summary, Object.assign(document.createElement("div"), { className: "class-option-panel__list" }));
  }
  const reference = add("div", "output class-srd-output");
  reference.id = `${panel.id}-srd`;
  reference.hidden = true;
}

function mountClassOptionLists(container, classId) {
  container.querySelectorAll("[data-class-options]").forEach(list => {
    const feature = getClassOptionTabFeature(classId, list.dataset.classOptions);
    if (!feature) return;
    list.replaceWith(createClassOptionTabLink(feature));
    const panel = syncCharacterFeatureExtraTab({
      key: getClassOptionTabKey(feature.id), label: feature.optionTab.label, name: feature.choiceName || feature.name, order: -1, classId, classTitle: true
    }, "option", item => buildClassOptionPanel(item, feature));
    panel.querySelector(".class-option-panel__list").replaceChildren(list);
  });
}

// 已選摘要、次數、骰子與提醒，以及能力段落裡的已選名稱。生效的是清單順序在數量內的那幾項。
function syncClassOptionPanel(panel) {
  const classId = panel.dataset.featureClass;
  const feature = getClassOptionTabFeature(classId, panel.dataset.classOptionFeature);
  if (!feature || readingCharacterRules) return;
  const level = getClassFeatureClassLevel(classId);
  const limit = window.getClassOptionLimit(feature, level);
  const checked = feature.options.filter(option => panel.querySelector(`#${CSS.escape(option.id)}`)?.checked);
  const over = checked.slice(limit);
  const names = checked.slice(0, limit).map(option => option.name).join("、");
  const summary = panel.querySelector(".class-option-panel__summary");
  if (names) summary.replaceChildren(Object.assign(document.createElement("strong"), { textContent: "已選：" }), names);
  else summary.textContent = `尚未勾選${feature.choiceName || feature.name}`;
  const count = panel.querySelector(".option-library__count");
  count.textContent = `已選 ${checked.length}／${limit}`;
  count.classList.toggle("option-library__count--over", over.length > 0);
  const facts = panel.querySelector(".class-option-panel__facts");
  facts.replaceChildren();
  const classEntries = window.getCharacterClassEntries?.() || [];
  const resource = feature.resource && window.getCharacterResourceSpecs?.({
    className: classId, classEntries, level: window.getCharacterTotalLevel?.() || level
  }).find(item => item.key === feature.resource.key);
  if (resource) {
    const die = Object.entries(feature.optionTab.die?.byLevel || {}).filter(([from]) => Number(from) <= level).pop()?.[1];
    const line = Object.assign(document.createElement("p"), { className: "option-library__resource" });
    line.append(Object.assign(document.createElement("strong"), { textContent: resource.label }), `${resource.maximum}${die ? ` × ${die}` : " 次"}，${resource.recoveryNote}`);
    facts.appendChild(line);
  }
  const reminder = window.ActionPanel?.getClassOverviewDescription?.(classId, feature.id, "overview");
  if (reminder) facts.appendChild(Object.assign(document.createElement("p"), { textContent: reminder }));
  if (over.length) facts.appendChild(Object.assign(document.createElement("p"), {
    className: "option-library__warning",
    textContent: `⚠ 目前可選 ${limit} 項，但已勾選 ${checked.length} 項。依清單順序，${over.map(option => `「${option.name}」`).join("")}不會生效，請取消其中 ${over.length} 項。`
  }));
  panel.dataset.selection = `已選 ${checked.length}／${limit}${names ? `：${names}` : ""}`;
  document.querySelectorAll(`[data-class-option-link="${CSS.escape(feature.id)}"] > span`).forEach(text => { text.textContent = panel.dataset.selection; });
}

// 清單已不在的面板連同頁籤移除（換職業、換子職、降級），其他的更新數值。
function syncClassOptionTabs() {
  const panels = Array.from(document.querySelectorAll(CLASS_OPTION_PANEL_SELECTOR)).filter(panel => panel.querySelector("[data-class-options]"));
  removeCharacterFeatureExtraTabs("option", panels.map(panel => panel.dataset.featurePanel));
  panels.forEach(syncClassOptionPanel);
}

// 選項庫（21.37，user-content.js）：掛職業、掛子職的庫各一個頁籤，掛種族的接在種族頁特質後面（sheet-features.js 的 updateRaceFeature），
// 掛專長的在數值頁的專長方框（feat-ui.js）。只有角色符合掛的位置時才出現；內容由 UserContent.renderOptionLibraryBlock() 畫。
function syncOptionLibraryTabs() {
  const entries = (window.UserContent?.getCharacterOptionLibraryTabs?.() || [])
    .map((entry, index) => ({ ...entry, key: `lib-${entry.id}`, label: entry.shortName, order: index + 1, classTitle: entry.kind === "class" }));
  removeCharacterFeatureExtraTabs("library", entries.map(entry => entry.key));
  entries.forEach(entry => {
    const panel = syncCharacterFeatureExtraTab(entry, "library", item => {
      item.classList.add("option-library-panel");
      item.dataset.optionLibraryPanel = entry.id;
      item.appendChild(Object.assign(document.createElement("div"), { className: "option-library-panel__body" }));
    });
    // 掛職業的庫有職業標題列；掛子職的庫改用庫名＋子職的標題（renderOptionLibraryBlock 的 ownerTitle）。
    window.UserContent?.renderOptionLibraryBlock?.(panel.querySelector(".option-library-panel__body"), entry.id, { ownerTitle: entry.kind === "subclass" });
  });
}

// 選項庫的勾選或內容庫改了：頁籤、面板與種族頁、專長方框的區塊重畫。
function renderOptionLibraryViews() {
  const selected = getSelectedCharacterFeatureTab();
  syncOptionLibraryTabs();
  layoutCharacterFeatureTabs();
  selectCharacterFeatureTab(selected);
  syncCharacterFeatureTitles();
  window.UserContent?.appendAttachedLibraries?.(document.getElementById("raceFeatures"), "race", document.getElementById("race")?.value || "");
  window.syncFeatOptionLibraries?.();
}
window.renderOptionLibraryViews = renderOptionLibraryViews;

async function handleEldritchInvocationChange(el, event, output) {
  const invocation = eldritchInvocations.find(option => option.id === el.dataset.invocationId);
  // 等級不夠時不能勾（先決祈喚沒勾可以先勾，勾了不生效）；已勾著但不符的可以取消（往下照一般流程）。
  if (el.checked && (!invocation || !isWarlockInvocationAvailable(invocation))) {
    el.checked = false;
    syncWarlockInvocationStates();
    syncInvocationCantripSelections();
    updateWarlockInvocationSummary();
    syncOriginAndSubclassDerivedSpellRows();
    if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
    return;
  }

  // 剛勾的這個不生效（先決祈喚沒勾）時不算數量、不檢查上限。
  if (el.checked && isEffectiveInvocationInput(el)) {
    // 只算生效的勾選（剛勾的這個會讓依賴它的祈喚恢復生效，一起算）。
    const allowed = enforceCheckboxSelectionLimit(
      Array.from(output.querySelectorAll("input[data-invocation-id]")).filter(isEffectiveInvocationInput),
      Math.max(0, getWarlockInvocationSelectionLimit() - (event.isTrusted ? getUserClassOptionCountedCount("invocations") : 0)),
      el,
      `目前等級的魔能祈喚已達可選數量（${getWarlockInvocationSelectionLimit()} 個）。如需更換，請先取消一個。`,
      event.isTrusted
    );
    if (!allowed) {
      syncInvocationCantripSelections();
      updateWarlockInvocationSummary();
      updateACDisplay();
      populateHandAttacks();
      if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
      return;
    }
  }

  if (el.checked && el.dataset.invocationId === PACT_OF_THE_TOME_INVOCATION_ID && event.isTrusted && !window.SpellManagement?.isManual()) {
    const selection = await window.Spellbook?.openTomeSelection?.({
      initial: getPactTomeSpellSelection(),
      knownSpellIds: getNonPactTomeSelectedSpellIds()
    });
    if (!selection) el.checked = false;
    else setPactTomeSpellSelection(selection, { sync: false });
  }
  if (el.dataset.invocationId === PACT_OF_THE_TOME_INVOCATION_ID) pactTomeInvocationRemembered = el.checked;

  if (invocation?.repeatable) renderEldritchInvocations();
  // 先決祈喚勾選改了：依賴它的祈喚的停用、標示跟著更新（連鎖）。
  syncWarlockInvocationStates();
  syncDerivedFeatRows();

  updateWarlockInvocationSummary();
  updateACDisplay();
  populateHandAttacks();
  // 刃之魔契決定裝備頁能否標記契約武器，摘要的熟練警告跟著更新。
  if (typeof updateEquipmentLoadoutSummary === "function") updateEquipmentLoadoutSummary();
  syncOriginAndSubclassDerivedSpellRows();
  syncInvocationCantripSelections();
  if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
  updateClassFeatureChoiceReminder();
}

function getInvocationCheckboxInputs(index) {
  return Array.from(document.querySelectorAll(`#eldritch-invocations-output input[data-invocation-index="${index}"]`));
}

function getRepeatableInvocationSlotCount(index, checkedIds) {
  const slotPattern = new RegExp(`^${getInvocationCheckboxId(index, "").replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}(\\d+)$`);
  const largestCheckedSlot = Array.from(checkedIds).reduce((largest, id) => {
    const match = slotPattern.exec(id);
    return match ? Math.max(largest, Number.parseInt(match[1], 10) || 0) : largest;
  }, 0);
  return largestCheckedSlot + 1;
}

// 可重複祈喚的額外勾選框固定接在說明之後。
function appendRepeatableInvocationChecks(bodyHtml, checksHtml) {
  return checksHtml ? `${bodyHtml}<span class="feature-choice-card__repeatable-checks">${checksHtml}</span>` : bodyHtml;
}

function renderEldritchInvocations(options = {}) {
  const output = document.getElementById("eldritch-invocations-output");
  if (!output) return;
  // 讀檔只看這張角色的勾選，不混入畫面上前一張角色的選擇。資料沒有這組欄位時保留目前選擇。
  const saved = Object.entries(options.state || {}).filter(([id]) => isEldritchInvocationCheckboxId(id));
  const previousChecked = new Set(saved.length ? saved.filter(([, value]) => value === true).map(([id]) => id)
    : Array.from(output.querySelectorAll("input[data-invocation-name]:checked"), input => input.id));
  const previousTargets = new Map(Array.from(output.querySelectorAll("select[data-invocation-cantrip-slot]"), select => [select.id, select.value]));
  const tomeIndex = eldritchInvocations.findIndex(option => option.id === PACT_OF_THE_TOME_INVOCATION_ID);
  if (options.state) restorePactTomeInvocationSelection(options.state);
  else if (previousChecked.has(getInvocationCheckboxId(tomeIndex, 1))) pactTomeInvocationRemembered = true;
  const previousFeats = new Map(Array.from(output.querySelectorAll("[data-feat-choice] select"), select => [select.id, select.value]));

  // 勾選照存檔與畫面還原（等級不夠、先決祈喚沒勾的也保留）；停用與「先決條件不符」的標示由 syncWarlockInvocationStates() 補上。
  const isWarlock = Boolean(window.hasCharacterClass?.("warlock"));
  output.innerHTML = eldritchInvocations.map((invocation, index) => {
    const checkCount = invocation.repeatable ? getRepeatableInvocationSlotCount(index, previousChecked) : 1;
    const checks = Array.from({ length: checkCount }, (_, slotIndex) => {
      const checkboxId = getInvocationCheckboxId(index, slotIndex + 1);
      const slotLabel = checkCount > 1 ? `選擇 ${invocation.name}（第 ${slotIndex + 1} 次）` : `選擇 ${invocation.name}`;
      const checked = isWarlock && (invocation.id === PACT_OF_THE_TOME_INVOCATION_ID
        ? pactTomeInvocationRemembered : previousChecked.has(checkboxId)) ? " checked" : "";
      return `<span class="feature-choice-card__invocation-pick"><label class="inline-check-label"><input type="checkbox" id="${checkboxId}" data-invocation-index="${index}" data-invocation-slot="${slotIndex + 1}" data-invocation-id="${escapeHtml(invocation.id)}" data-invocation-name="${escapeHtml(invocation.name)}" aria-label="${escapeHtml(slotLabel)}"${checked} data-character-field></label></span>`;
    }).join("");
    const repeatableChecks = invocation.repeatable ? checks.split(/(?=<span class="feature-choice-card__invocation-pick">)/u) : [];
    const primaryCheck = invocation.repeatable ? repeatableChecks.shift() : checks;
    const bodyHtml = appendRepeatableInvocationChecks(formatFeatureChoiceText(invocation), repeatableChecks.join(""));
    const cantripTargets = invocation.cantripTarget
      ? Array.from({ length: checkCount }, (_, slotIndex) => {
        const checkboxId = getInvocationCheckboxId(index, slotIndex + 1);
        return `<select id="${getInvocationCantripSelectId(index, slotIndex + 1)}" data-invocation-cantrip-slot="${slotIndex + 1}" data-cantrip-invocation="${escapeHtml(invocation.id)}" data-checkbox-id="${checkboxId}" hidden data-character-field>${getInvocationCantripPlaceholder(invocation)}</select>`;
      }).join("")
      : "";
    const hasCantripSelection = invocation.cantripTarget
      && Array.from({ length: checkCount }, (_, slotIndex) => previousChecked.has(getInvocationCheckboxId(index, slotIndex + 1))).some(Boolean);
    const settingsButton = invocation.cantripTarget
      ? `<button type="button" class="feature-choice-card__settings-button" data-invocation-cantrip-settings="${index}" aria-label="${escapeHtml(invocation.name)}：戲法設定"${hasCantripSelection ? "" : " disabled"}>戲法設定</button>`
      : "";

    return `<article class="feature-choice-card feature-choice-card--invocation">
      <div class="feature-choice-card__heading">
        <span class="feature-choice-card__checks">${primaryCheck}</span>
        <strong>${escapeHtml(invocation.name)}</strong>
        ${settingsButton}
      </div>
      ${bodyHtml ? `<div class="feature-choice-card__body">${bodyHtml}</div>` : ""}
      ${cantripTargets}
    </article>`;
  }).join("");

  output.querySelectorAll("input[type='checkbox']").forEach(el => {
    // 擁有者是兼職的契術師時，處理完（可能等書之魔契的視窗）再把勾選收進那個職業的 options（C3-a）。
    el.addEventListener("change", event => { void handleEldritchInvocationChange(el, event, output).then(() => scheduleMulticlassFeatureCapture(el.dataset.multiclassOption)); });
  });
  syncWarlockInvocationStates();
  renderInvocationFeatChoices(previousFeats);
  // 非契術師讀檔時，祈喚已全數取消，待還原專長選單後再一起同步。
  if (!characterStateLoadDepth || window.hasCharacterClass?.("warlock")) syncDerivedFeatRows();
  syncInvocationCantripSelections({ notify: false });
  output.querySelectorAll("select[data-invocation-cantrip-slot]").forEach(select => {
    const previous = previousTargets.get(select.id) || "";
    if (previous && Array.from(select.options).some(option => option.value === previous && !option.disabled)) {
      select.value = previous;
    }
  });
  output.querySelectorAll("[data-invocation-cantrip-settings]").forEach(button => {
    button.addEventListener("click", () => { void openInvocationCantripModal(Number.parseInt(button.dataset.invocationCantripSettings || "", 10), button); });
  });
  syncInvocationCantripSelections({ notify: false });  markMulticlassAppendixControls("invocations");
}

function updateWarlockInvocationSummary() {
  const summaryEl = document.getElementById("warlock-invocation-summary");
  if (!summaryEl) return;

  const picks = [];
  // 只列生效的（先決條件不符的保留在清單上標示，不進摘要；同自訂祈喚）。
  eldritchInvocations.forEach((invocation, index) => {
    getInvocationCheckboxInputs(index).forEach(input => {
      if (isEffectiveInvocationInput(input)) {
        const slot = Number.parseInt(input.dataset.invocationSlot || "0", 10);
        const targetId = getInvocationCantripSelectId(index, slot);
        const targetSpellId = document.getElementById(targetId)?.value || "";
        const targetSpell = SpellCatalog.getSpell(targetSpellId);
        picks.push({
          name: targetSpell ? `${invocation.name}（${targetSpell.nameZh}）` : invocation.name,
          option: invocation
        });
      }
    });
  });

  renderSelectedFeatureSummary(
    summaryEl,
    picks,
    "尚未勾選魔能祈喚",
    formatFeatureChoiceText
  );
  window.UserContent?.appendClassOptionSummary?.("invocations", summaryEl);
  renderUserClassOptionCards("invocations");
}

function updateEldritchInvocationSectionVisibility() {
  const section = document.getElementById("eldritch-invocations-section");
  if (!section) return;

  const isWarlock = Boolean(window.hasCharacterClass?.("warlock"));
  section.style.display = isWarlock ? "block" : "none";
  syncCharacterFeatureTabs();

  if (isWarlock) {
    syncWarlockInvocationAvailability();
    syncWarlockInvocationSelectionLimit();
    updateWarlockInvocationSummary();
    updateACDisplay();
    populateHandAttacks();
    // 只有祈喚勾選可能在此改變專長來源，其他職業已由職業／等級更新同步。
    syncDerivedFeatRows();
  }
  updateClassFeatureChoiceReminder();
}

// 角色能力視窗頁籤下的快速選擇列：按鈕只代替主頁下拉選單，沿用同一個 change 流程。
// 「特性」頁籤（class）改用等級跳轉列（data-feature-level-nav），見下方 syncCharacterFeatureLevelNav。
const CHARACTER_FEATURE_PICKER_FIELDS = Object.freeze({ creation: "class", background: "background", race: "race" });
const CHARACTER_FEATURE_PICKER_CLASS_LABELS = Object.freeze({
  barbarian: "蠻", bard: "詩", cleric: "牧", druid: "德", fighter: "戰", monk: "武",
  paladin: "聖", ranger: "遊", rogue: "盜", sorcerer: "術", warlock: "契", wizard: "法"
});
// 圖示為 512×512 單一填色路徑，顏色跟隨按鈕文字色以配合主題。
const CHARACTER_FEATURE_PICKER_ICONS = Object.freeze({
  barbarian: 'M240.094 19.594c-56.69.364-110.882 29.054-151.594 72.344-53.428 56.81-81.948 137.907-61.03 210.093 16.33-8.797 32.757-15.987 48.936-21.374-6.327-123.16 89.247-210.922 200.03-210.344 4.255-13.365 10.268-27.308 18.127-41.874-16.323-5.43-32.736-8.36-48.97-8.782-1.833-.047-3.67-.074-5.5-.062zM271.28 88.97c-97.556 1.745-179.913 77.1-176.373 186.31 10.986-2.73 21.788-4.582 32.28-5.436 14.59-1.187 28.69-.463 41.783 2.437L278.312 162.94a114.81 114.81 0 0 1-9.344-38.75c-.716-11.256.14-22.983 2.592-35.22-.093.002-.187 0-.28 0zm60.845 60.718-16.875 16.875L345.75 197l16.813-16.813-30.438-30.5zm-37.125 23L175.625 292.063l44.625 44.562 119.313-119.313L295 172.688zm189.875 46.093c-14.466 7.808-28.318 13.807-41.594 18.064.75 111.013-87.243 206.8-210.686 200.28-5.39 16.104-12.552 32.462-21.313 48.72 72.19 20.922 153.313-7.6 210.126-61.03 57.045-53.65 88.516-130.72 63.47-206.033zm-136 15.657L240.687 342.625c3.23 13.563 4.086 28.245 2.844 43.47-.862 10.58-2.752 21.476-5.53 32.56 109.585 3.718 185.128-79.008 186.594-176.905-12.342 2.506-24.16 3.403-35.5 2.688-14.287-.9-27.698-4.347-40.22-10zM169.5 312.313 20.094 461.72V494H48.75l151.188-151.188-30.438-30.5z',
  bard: 'M227.346 21.72C166.6 21.42 106.33 48.002 65.633 99.272c-70.398 88.68-55.576 217.634 33.103 288.032 6.407 5.09 13.482 9.924 20.276 14.13C46.694 328.73 38.35 211.73 103.664 129.462c65.31-82.275 181.147-100.695 268.36-46.756-5.63-5.66-11.952-11.454-18.358-16.54-37.412-29.7-81.993-44.23-126.32-44.448zm40.79 68.012c-17.173-.17-34.464 4.025-50.984 13.588l.13.237-3.91 1.95c32.484 65.062 44.2 140.54 37.956 217.565-16.43-21.657-45.042-39.13-74.498-43.38-40.71-5.87-67.6 15.738-60.06 48.265 7.542 32.527 46.656 63.654 87.365 69.525 33.316 4.805 57.36-8.8 60.87-31.726h.005c8.48-53.158 9.01-106.548.57-157.475 59.49-1.135 110.173 84.413 71.965 171.062 80.733-78.593 6.76-226.6-81.28-213.508a395.884 395.884 0 0 0-6.144-20.176c76.357-22.337 165.25 73.996 134.405 190.856C461.34 235.536 366.66 90.718 268.137 89.732zm119.83 14.264c74.538 70.422 86.508 187.106 23.778 271.363-62.724 84.26-177.937 106.267-266.78 55.062 5.804 5.48 12.3 11.076 18.862 15.96 90.823 67.61 219.258 48.798 286.867-42.028 67.612-90.823 48.798-219.256-42.025-286.868-6.56-4.887-13.783-9.498-20.703-13.49z',
  cleric: 'M257.47 23.406c-66.354 0-120.158 53.415-120.158 119.313 0 18.87 4.427 36.7 12.282 52.56h-.094l1.938 3.564c.212.395.408.795.625 1.187l45.343 84.19-89.53-47.595v214.5l61.343-32.625 77.405-162.125c-17.123-32.793-48.563-96.2-48.563-119.938 0-32.592 26.59-59 59.407-59 32.816 0 59.436 26.41 59.436 59 0 30.663-51.987 126.665-58.22 138.063L196.97 403.78l.436-.25-2.906 5.376-39.875 83.563h210.813l-47.907-88.94 89.564 47.595v-214.5l-61.688 32.78-96.594 166.658h41.907v18.687h-74.346l8.126-14.03 122.72-211.626 15.874-29.5 2.344-4.313h-.094c7.85-15.86 12.25-33.694 12.25-52.56 0-65.896-53.772-119.314-120.125-119.314zm0 72.78c-22.19 0-39.908 17.658-39.908 39.595 0 21.94 17.717 39.564 39.907 39.564 22.19 0 39.936-17.625 39.936-39.563 0-21.936-17.747-39.593-39.937-39.593z',
  druid: 'M255.688 19.438c-131.508 0-238.313 106.808-238.313 238.312 0 131.504 106.808 238.313 238.313 238.313C387.19 496.063 494 389.257 494 257.75c0-131.504-106.805-238.313-238.313-238.313zm0 18.687c121.407 0 219.625 98.22 219.625 219.625 0 121.407-98.22 219.625-219.625 219.625-121.404 0-219.625-98.22-219.625-219.625 0-121.404 98.217-219.625 219.625-219.625zm.562 20.438c-110.988 0-200.72 89.73-200.72 200.718 0 95.257 66.098 174.875 155 195.533l-3.593-1.188s2.312.576 3.5.563c7.687-.085 14.32-4.367 18.094-10.5 15.59-43.605 18.01-85.436-6.405-103.375-22.6-16.605-66.756-17.003-92.28-40.875C86.304 258.717 86.03 182.03 86.03 182.03c50.518 0 92.432 20.467 123.814 59.595-.12-1.665-.544-3.61-.563-5.28-.703-51.122 45.532-104.533 45.532-104.532 0 0 47.202 48.756 47.907 99.875.055 3.507.36 6.99 0 10.5 28.538-36.8 67.034-60.157 123.217-60.157 0 0-.273 76.687-43.812 117.407-25.32 23.683-69.467 23.692-92.25 40.282-24.086 17.536-22.317 58.325-7.594 101.03.057.16-.073.426 0 .594 3.268 7.82 10.848 13.437 19.845 13.437 88.826-20.713 154.844-100.298 154.844-195.5 0-110.986-89.732-200.717-200.72-200.717zm-.22 191.218c-15.42 7.026-25.842 22.305-25.842 40.345s10.423 33.82 25.843 40.844c15.23-7.1 25.845-22.943 25.845-40.845 0-17.902-10.613-33.244-25.844-40.344z',
  fighter: 'm146.326 6.15 87.813 128.725-60.87-39.916 34.925 62.864L38.56 48.06h-.003c40.207 71.33 82.046 134.913 129.23 191.764L303.94 103.67c-45.164-37.052-96.674-69.324-157.614-97.52zm347.145 9.496L372.983 61.713l-214.59 214.09 13.213 13.215L383.367 77.75l78.078-29.85-29.402 78.56-211.746 211.25 13.213 13.214 214.61-214.106 45.35-121.172zM407.177 89.13l-259.95 259.95c-11.956-17.32-11.687-40.444.25-57.764l-31.26-31.255c-28.637 34.832-28.588 85.102.167 119.864L52.336 443.97a22.29 22.29 0 0 0-7.842-1.43c-5.74 0-11.476 2.216-15.908 6.647-8.864 8.865-8.866 22.953 0 31.82 8.864 8.863 22.954 8.863 31.818 0 6.512-6.513 8.234-15.844 5.178-23.853l64.057-64.056c34.788 28.437 85.12 28.65 119.817.203l-31.262-31.26c-17.28 11.84-40.352 11.907-57.68.18L420.39 102.347l-13.214-13.215zm-2.196 117.01L268.186 342.937c55.29 48.057 118.235 90.138 192.464 127.216L398.783 351.41l102.78 68.85-117.75-164.645 86.816 42.908c-20.895-33.04-42.523-63.772-65.65-92.382z',
  monk: 'M91.773 25.994C189.313 167.854 104.52 157.17 65.64 169.2c38.8 52.918 16.554 102.644-44.503 133.788 52.5 21.085 122.25 30.452 42.027 141.707 79.578-45.024 134.707-48.82 127.13 53.15 57.795-58.495 133.043-87.973 208.054-38.53-8.558-73.916 12.66-106.284 86.88-74.4-79.58-73.01-46.696-116.363.458-158.83-81.492-3.232-92.92-65.497-89.922-139.92-49.183 53.518-86.497 47.756-104.002-56.962-33.806 76.857-79.335 125.91-199.99-3.21zM202.15 135.336c16.1.356 25.565 12.198 34.666 24.678L177.312 263.08c-20.422 1.985-35.31-4.577-41.787-24.123l59.51-103.074a38.747 38.747 0 0 1 5.537-.545 33.23 33.23 0 0 1 1.578-.002zm69.037 11.197c16.1.352 25.567 12.2 34.668 24.676L238.947 290.24c-20.423 1.985-35.31-4.586-41.785-24.127l66.91-119.03a38.778 38.778 0 0 1 5.537-.55 34.57 34.57 0 0 1 1.577-.002zm58.704 32.05c16.102.357 25.567 12.198 34.67 24.673l-65.945 117.547c-20.423 1.98-35.31-4.58-41.783-24.123l65.94-117.55a38.897 38.897 0 0 1 5.54-.544c.532-.013 1.06-.013 1.58-.002zm46.342 55.233c16.773.098 26.746 11.977 36.354 24.485l-55.557 96.227c-20.026 1.297-34.856-5.367-41.786-24.125l55.56-96.224a38.819 38.819 0 0 1 5.428-.362zM127.55 271.713l105.83 47.52c3.015 21.69-2.782 38.788-21.958 48.91L105.588 320.62c-4.508-21.618 8.273-35.485 21.96-48.907z',
  paladin: 'M246.78 18.656v101.22c7.988.266 16.003.267 24 0V18.655h-24zm-72.155 110.406v30.813h168.313v-30.813c-55.755 12.73-113.104 12.604-168.313 0zm-150.28 35.063 9.343 37.594 132.187 8.093 9.406.562-.655 9.406c-2.594 38.077 5.257 78.673 25.563 112.44l7.625-146.47-183.47-21.625zm463.186 0-177.842 20.97 7.187 137.843c16.457-31.775 22.736-68.503 20.375-103.157l-.625-9.405 9.375-.563 132.188-8.093 9.343-37.595zm-260.624 14.438L216.25 383.188v44.187l44.375 66.53 43.03-65.342-13-250h-22.53V429.5h-18.688V178.562h-22.53zM38.186 220.72c3.52 11.234 8.043 23.026 13.345 34.936l104.5-8.562a232.159 232.159 0 0 1-.28-19.188L38.187 220.72zm435.502 0-117.563 7.186c.172 6.353.077 12.768-.28 19.188l104.5 8.562c5.3-11.91 9.825-23.702 13.342-34.937zm-315.844 45-97.72 8a439.139 439.139 0 0 0 17.782 31.81l84.063-18.28a218.645 218.645 0 0 1-4.126-21.53zm196.187 0a218.497 218.497 0 0 1-4.092 21.53l84.03 18.28a438.002 438.002 0 0 0 17.782-31.81l-97.72-8zM167.19 305.25l-78.44 17.063c6.694 9.8 13.67 19.05 20.75 27.468l64.938-26.342a196.167 196.167 0 0 1-7.25-18.188zm177.5 0a196.727 196.727 0 0 1-7.25 18.188l64.937 26.343c7.08-8.415 14.056-17.666 20.75-27.467l-78.438-17.063z',
  ranger: 'M27.48 25.695C37 62.802 51.945 100.233 69.07 137.86c17.496-31.598 41.214-52.96 71.563-70.473C102.823 50.575 65.097 36.27 27.48 25.695zm456.24 0c-37.62 10.575-75.347 24.88-113.156 41.692 30.35 17.514 54.067 38.875 71.563 70.472 17.125-37.627 32.07-75.058 41.592-112.165zm-367.1 81.315a146.074 146.074 0 0 0-10.224 10.117L232.12 242.85l10.257-10.243L116.62 107.01zm277.956 0L28.018 473.11l10.54 10.26L404.8 117.126a145.208 145.208 0 0 0-10.224-10.117zm-138.963 26.81c-24.338 0-47.014 7.245-65.998 19.682l13.494 13.477c15.33-9.19 33.285-14.472 52.503-14.472 19.214 0 37.16 5.28 52.483 14.465l13.492-13.477c-18.975-12.433-41.64-19.676-65.975-19.676zm-.004 45.08a75.11 75.11 0 0 0-32.967 7.588l14.246 14.23a57.163 57.163 0 0 1 18.72-3.138c6.56 0 12.848 1.11 18.702 3.13l14.25-14.228a75.09 75.09 0 0 0-32.953-7.582zm102.27 11.58-13.556 13.55c8.464 14.877 13.297 32.102 13.297 50.488 0 19.172-5.255 37.087-14.403 52.392l13.496 13.48c12.386-18.958 19.598-41.59 19.598-65.872 0-23.51-6.76-45.467-18.43-64.04zm-204.56 0c-11.677 18.573-18.443 40.527-18.443 64.038 0 24.282 7.217 46.912 19.61 65.87l13.493-13.478c-9.154-15.305-14.416-33.22-14.416-52.392 0-18.386 4.838-35.61 13.307-50.487l-13.55-13.55zm171.315 33.24-14.457 14.458a57.324 57.324 0 0 1 2.373 16.343 57.204 57.204 0 0 1-3.113 18.654l14.25 14.23a75.117 75.117 0 0 0 7.543-32.883c0-10.962-2.37-21.38-6.595-30.8zm-138.072.003a75.016 75.016 0 0 0-6.598 30.798 75.087 75.087 0 0 0 7.547 32.882l14.25-14.23a57.191 57.191 0 0 1-3.117-18.65c0-5.69.837-11.17 2.375-16.344l-14.458-14.455zm92.523 45.547-10.274 10.273 203.83 203.826 10.54-10.26-204.096-203.84zm-39.84 39.84-14.453 14.452a75.063 75.063 0 0 0 30.816 6.604 75.02 75.02 0 0 0 30.798-6.6l-14.453-14.453a57.27 57.27 0 0 1-16.346 2.375 57.26 57.26 0 0 1-16.364-2.38zM81.87 341.3l-68.024 68.026h51.588l68.11-68.025H81.872zm295.78 0 68.112 68.026h51.59L429.326 341.3H377.65zm-172.546 1.95-13.55 13.553c18.58 11.68 40.544 18.45 64.06 18.45 23.51 0 45.464-6.768 64.036-18.444l-13.55-13.552c-14.875 8.47-32.102 13.306-50.487 13.306-18.39 0-35.625-4.84-50.51-13.314zm-34.88 34.883-68.03 68.025.003 51.52 68.026-68.024v-51.52zm170.75 0v51.52L409 497.68l.002-51.52-68.027-68.025z',
  rogue: 'M254.07 19.707c-56.303 28.998-106.297 107.317-122.64 168.707 32.445 2.11 58.63 12.963 78.638 30.848l9.334-10.198c-13.336-13.056-30.596-23.9-52.994-34.707 12.68-31.542 32.01-79.29 56.598-82.07 9.62-1.088 19.92 4.722 31.13 21.068 35.08-58.334 68.394 18.705 87.727 61.002-21.94 11.897-39.132 22.82-52.63 36.024l8.68 9.76c19.68-17.732 45.72-29.358 78.55-31.673C358.24 127.335 311.515 50.14 254.07 19.707zM219.617 144.57c-8.894 0-16.103 3.952-16.103 8.826 0 4.875 7.21 8.827 16.103 8.827 8.894 0 16.106-3.95 16.106-8.827 0-4.874-7.212-8.826-16.106-8.826zm68.965 0c-8.894 0-16.105 3.952-16.105 8.826 0 4.875 7.21 8.827 16.105 8.827 8.894 0 16.106-3.95 16.106-8.827 0-4.874-7.212-8.826-16.106-8.826zm-118.894 70.88a233.216 233.216 0 0 0-6.444 11.52c-25.587 48.98-43.26 123.643-43.896 223.48 32.776 18.89 64.322 31.324 95.707 36.988-35.5-24.36-60.375-80.893-60.375-146.754 0-45.97 12.12-87.39 31.51-116.506a96.185 96.185 0 0 0-16.502-8.727zm168.933.35a98.526 98.526 0 0 0-16.298 8.764c19.24 29.095 31.254 70.354 31.254 116.12 0 65.82-24.844 122.322-60.306 146.707 30.88-5.598 62.44-17.812 95.656-36.947-.638-99.57-18.31-174.163-43.9-223.177a233.816 233.816 0 0 0-6.405-11.467zm-97.665 23.61c7.026 22.543 9.128 45.086.98 67.63h-41.552v18.513c10.057-3.24 20.25-5.39 30.502-6.594.066 50.215 1.313 96.574 19.82 145.435l4.193 11.074 4.485-10.962c19.48-47.615 18.045-95.297 17.933-145.024 10.257 1.333 20.463 3.4 30.545 6.07v-18.515h-41.374c-6.888-22.544-5.932-45.087.803-67.63h-26.335z',
  sorcerer: 'M108.28 18.78c-1.2 6.05 1.1 13.32 9.095 19.876 15.883 13.01 36.716-3.12 27.875-19.875h-36.97zm174.564 0c13.572 15.575 25.36 48.026 21.687 77.22-3.915 31.118-22.083 59.048-73.624 67.094v.094a37.068 37.068 0 0 0-5.812 1.343c4.17.89 8.657 2.86 13.344 6.22 24.482 17.577 3.918 55.804-26.125 36.47-8.196-5.266-12.213-12.31-13.032-19.19-4.615 11.776-2.376 25.68 12.47 37.126 42.122 32.48 76.872-19.863 48.844-50.437 35.076-12.994 54.042-38.53 60.594-65.97 17.85 2.145 40.616 8.678 58.156 22.22 19.867 15.337 34.025 38.73 29.844 79.25l-.032.405v.406c-.43 27.1 3.257 52.267 13.906 77.314-.175-.088-.355-.164-.53-.25 10.834 28.695-4.215 77.915-32.094 76.375a47.369 47.369 0 0 1-4.625-.47c10.87-3.895 19.736-14.11 20.187-31.47.57-21.935-30.486-31.816-48.688-21.28 1.853-10.077 5.738-19.852 11.125-27.53a60.126 60.126 0 0 0 6.188-7.095c.204.627.43 1.27.72 1.906 9.98 22.058 34.89 7.416 25.186-11.405-4.35-8.457-11.074-10.648-16.686-9.03 3.504-11.767 3.415-24.225.406-35.72-3.952-15.098-13.013-28.82-26.625-37.03-7.976-4.812-17.48-7.51-27.844-7.44a61.5 61.5 0 0 0-2.092.064c-5.57.233-11.385 1.277-17.313 3.186-5.246.927-10.17 3.588-14.03 8.438-23.005 28.896 14.76 74.018 41.967 39.687 8.61-10.862 8.926-21.705 4.813-30.374a35.115 35.115 0 0 1 4.844 2.438c8.787 5.3 15.35 14.822 18.217 25.78 2.87 10.96 1.946 23.044-3.312 33.126-4.384 8.406-11.626 15.654-23.28 20.28-1.272.41-2.53.853-3.783 1.314 18.878 44.79-9.97 58.624-46.03 37.156-6.794 10.808-11.198 22.857-13.25 35.47 9.883-4.887 23.666-6.502 41.687-2.595 28.884 6.263 33.747 41 18.75 61.906.643-2.984 1.033-6.202 1.124-9.686.48-18.44-18.605-29.432-37-29.156-17.28.258-33.966 10.457-33.28 33.75.14 4.844 1.124 9.19 2.748 13.03-4.827-1.217-9.4-2.263-13.593-3.312-20.567-5.145-33.424-9.23-50.25-42.22-11.65-22.837-13.746-44.61-9.657-62.717.35-1.55.75-3.07 1.187-4.564.887-2.386 2.22-4.867 4.063-7.437 14.096-19.637 44.76-3.16 29.25 20.936-1.586 2.468-3.375 4.467-5.282 6.03 10.913-.16 22-6.1 29.69-20.56 13.784-25.93-8.35-51.58-31.5-51.688-1.84-.01-3.696.173-5.532.5-3.696-10.15-11.607-14.724-19.125-14.657-11.395.103-21.84 10.833-15.063 28.814 1.5 3.97 3.765 6.996 6.438 9.187-15.838 24.13-20.18 58.28-6.22 93.376-28.655 4.51-48 1-62.25-6.375-16.074-8.32-26.524-22.114-35.718-38.124-9.194-16.01-16.705-33.956-27.813-48.97-9.438-12.754-22.502-23.363-40.28-26.686v19c10.905 2.694 18.18 9.218 25.28 18.813 9.153 12.37 16.656 29.85 26.594 47.156 9.94 17.305 22.74 34.724 43.376 45.405 19.365 10.023 44.896 13.558 79.28 7.28 17.85 31.407 38.335 40.456 59 45.626 20.14 5.04 40.485 7.83 68.376 28.97 1.97 1.66 3.995 3.258 6.032 4.78.594.49 1.18.965 1.78 1.47l.095-.094c44.505 32.063 102.997 31.564 138.467-3.906 38.87-38.87 35.765-105.384-6.187-150.844-26.624-35.576-33.77-66.875-33.156-105.562h-.03c4.428-45.38-13.045-76.668-37.033-95.188-21.172-16.346-46.585-23.457-67-25.875 1.496-26.37-5.78-52.345-17.717-71.5h-23.22zM88.438 52.688c-3.178 0-6.483.374-9.907 1.188-5.71 1.356-10.715 4.073-15 7.75-.027.024-.064.038-.093.063-2.25 1.463-4.222 3.494-5.75 6.093-.033.058-.092.1-.124.157-2.415 4.2-3.617 9.88-2.907 17.063 2.628 26.407 40.834 27.546 39.313-3.875-.388-8.14-3.673-14.105-8.19-17.813 15.426 4.92 26.523 22.082 16.72 48.063-10.34 27.408-41.76 29.372-55.47 12.313 5.018 20.444 20.162 35.828 46.44 29.656 14.73-3.46 24.825-11.138 31-20.78.233 17.556-5.215 34.5-14.782 47.967-18.347 25.828-50.26 39.48-90.782 19.126v20.375c40.907 16.38 78.436 3.814 100.875-22.155 19.068 10 28.71 30.633 27.782 48.344-.462 8.83-3.42 16.56-8.75 22.25 1.273-11.394-3.145-22.947-14.906-28.064-35.92-15.636-71.766 35.453-29.125 53.906 2.805 1.213 5.5 2.042 8.095 2.563v.03c.085.01.165.024.25.033 3.398.657 6.63.743 9.625.375 14.957-.285 27.384-4.945 36.375-12.844 10.904-9.582 16.36-23.27 17.094-37.283 1.275-24.38-11.26-50.987-35.69-64.78 6.762-12.177 10.956-25.986 12.157-40.313a45.402 45.402 0 0 0 15.97 5.656c12.77 1.955 25.603-1.35 36.312-7.844 10.708-6.493 19.516-16.308 23.75-28.437 3.2-9.173 3.47-19.695-.032-30.064-3.167-14.78-14.114-27.622-29.438-27.625-2.21 0-4.495.248-6.875.814-30.3 7.19-32.07 68.89 1.625 70.062-7.1 3.967-15.24 5.71-22.53 4.594-7.578-1.16-14.436-4.948-20.095-13.906-2.58-13.888-8.185-27.66-17.25-40.344-7.554-12.997-20.047-22.31-35.688-22.313zm157.156 57.75c-4.71.03-9.694 2.802-13.156 9.532-9.705 18.82 15.205 33.46 25.187 11.405 5.02-11.105-3.04-20.995-12.03-20.938zm48.437 145.5c-19.927.602-18.62 25.754-.717 27.532 24.093 2.383 23.874-26.494 2.718-27.5a24.556 24.556 0 0 0-2-.032z',
  warlock: 'M403.313 41.625c-1.107 0-2.24.017-3.344.063-30.174 1.248-56.498 23.386-71.72 55.906-29.436-20.315-63.812-25.884-91.313-12.125-22.492 11.25-38.903 33.383-42.687 60.843 10.962-4.476 21.618-7.177 31.75-8.438 4.333-11.497 12.952-19.848 24-25.375 20.797-10.404 49.765-8.923 72.656 13.97l18.625 18.624 6.533-25.156c8.723-32.558 30.745-47.522 53.093-48.438 22.346-.927 45.982 11.665 54.97 43.78 12.795 45.728-29.2 82.442-57.907 123.126h-95.19c-23.612-9.383-45.98-18.687-60.967-34.25-7.368-2.142-14.748-2.2-22.594.22-3.735 1.15-7.638 2.92-11.69 5.436 16.42 28.053 44.66 45.767 74.845 61.063.43.218.85.44 1.28.656a742.992 742.992 0 0 0 10.126 5c.89.434 1.763.882 2.658 1.314 2.396 1.155 4.79 2.293 7.187 3.437 14.53 6.938 28.997 13.736 42.313 21.25 17.27 9.75 36.245 28.402 50 48.814 4.14-23.795 6.27-45.762 19.875-66.5 35.98-54.857 86.962-108.22 68.03-178.875-11.262-42.03-46.238-64.318-80.53-64.345zm-298.75 77.656c-34.293.028-69.27 22.317-80.532 64.345C5.1 254.28 56.053 307.643 92.03 362.5c13.605 20.74 15.737 42.706 19.876 66.5 13.755-20.412 32.728-39.065 50-48.813 44.413-25.066 101.483-42.217 131.875-82.875-17.71-8.498-33.892-16.466-55.405-30.156H72.625c-16.633-23.38-28.21-47.227-20.656-74.22 8.705-31.11 31.163-43.916 52.874-43.842.7.002 1.395.033 2.094.062 22.347.916 44.4 15.88 53.124 48.438l6.5 25.156 18.657-18.625c22.89-22.892 51.858-24.404 72.655-14 8.082 4.043 14.844 9.614 19.594 16.813 12.327 6.815 23.973 11.22 35.967 15.687-4.12-26.854-20.396-48.43-42.53-59.5-27.5-13.76-61.846-8.22-91.282 12.094-15.222-32.52-41.577-54.628-71.75-55.876a77.8 77.8 0 0 0-3.313-.063zm292.843 264.626c-6.496 53.84-30.488 46.8-30.97 80.72-.208 15.372 14.203 28.062 32.064 28.062 17.86 0 32.594-12.684 32.594-28.063 0-34.092-26.52-27.088-33.688-80.72z',
  wizard: 'M319.61 20.654c13.145 33.114 13.144 33.115-5.46 63.5 33.114-13.145 33.116-13.146 63.5 5.457-13.145-33.114-13.146-33.113 5.457-63.498-33.114 13.146-33.113 13.145-63.498-5.459zM113.024 38.021c-11.808 21.04-11.808 21.04-35.724 24.217 21.04 11.809 21.04 11.808 24.217 35.725 11.808-21.04 11.808-21.04 35.724-24.217-21.04-11.808-21.04-11.808-24.217-35.725zm76.55 56.184c-.952 50.588-.95 50.588-41.991 80.18 50.587.95 50.588.95 80.18 41.99.95-50.588.95-50.588 41.99-80.18-50.588-.95-50.588-.95-80.18-41.99zm191.177 55.885c-.046 24.127-.048 24.125-19.377 38.564 24.127.047 24.127.046 38.566 19.375.047-24.126.046-24.125 19.375-38.564-24.126-.047-24.125-.046-38.564-19.375zm-184.086 83.88a96.38 96.38 0 0 0-3.492.134c-18.591 1.064-41.868 8.416-77.445 22.556L76.012 433.582c78.487-20.734 132.97-21.909 170.99-4.615V247.71c-18.076-8.813-31.79-13.399-46.707-13.737a91.166 91.166 0 0 0-3.629-.002zm122.686 11.42a209.3 209.3 0 0 0-8.514.098c-12.81.417-27.638 2.215-45.84 4.522v177.135c43.565-7.825 106.85-4.2 171.244 7.566l-39.78-177.197c-35.904-8.37-56.589-11.91-77.11-12.123zm2.289 16.95c18.889.204 36.852 2.768 53.707 5.02l4.437 16.523c-23.78-3.75-65.966-4.906-92.467-.98l-.636-17.805c11.959-2.154 23.625-2.88 34.959-2.758zm-250.483 4.658L60.54 313.002h24.094l10.326-46.004H71.158zm345.881 0 39.742 177.031 2.239 9.973 22.591-.152-40.855-186.852h-23.717zm-78.857 57.82c16.993.026 33.67.791 49.146 2.223l3.524 17.174c-32.645-3.08-72.58-2.889-102.995 0l-.709-17.174c16.733-1.533 34.04-2.248 51.034-2.223zm-281.793 6.18-6.924 30.004h24.394l6.735-30.004H56.389zm274.418 27.244c4.656.021 9.487.085 14.716.203l2.555 17.498c-19.97-.471-47.115.56-59.728 1.05l-.7-17.985c16.803-.493 29.189-.828 43.157-.766zm41.476.447c8.268.042 16.697.334 24.121.069l2.58 17.74c-8.653-.312-24.87-.83-32.064-.502l-2.807-17.234a257.25 257.25 0 0 1 8.17-.073zm-326.97 20.309-17.985 77.928 25.035-.17 17.455-77.758H45.313zm303.164 11.848c19.608-.01 38.66.774 56.449 2.572l2.996 20.787c-34.305-4.244-85.755-7.697-119.1-3.244l-.14-17.922c20.02-1.379 40.186-2.183 59.795-2.193zm-166.606 44.05c-30.112.09-67.916 6.25-115.408 19.76l-7.22 2.053 187.759-1.27v-6.347c-16.236-9.206-37.42-14.278-65.13-14.196zm134.41 6.174c-19.63.067-37.112 1.439-51.283 4.182v10.064l177.594-1.203c-44.322-8.634-89.137-13.17-126.31-13.043zM26 475v18h460v-18H26z'
});

function getCharacterFeaturePickerLabel(field, option) {
  if (field === "class") return CHARACTER_FEATURE_PICKER_CLASS_LABELS[option.value] || Array.from(option.text)[0] || "";
  if (field === "race") return window.getRaceText?.(option.value)?.shortName || Array.from(option.text)[0] || "";
  return option.text.replace(/\s*[（(][^）)]*[）)]\s*$/u, "");
}

function buildCharacterFeatureIcon(classValue, className) {
  const path = CHARACTER_FEATURE_PICKER_ICONS[classValue];
  return path ? `<svg class="${className}" viewBox="0 0 512 512" aria-hidden="true" focusable="false"><path fill="currentColor" d="${path}"/></svg>` : "";
}

// ===== 正在看的職業（兼職 C3：定案 A1～A5、B3、B4、B11、B12、B14、B15、B19、C2～C4、C6、C9）=====
// 角色能力視窗的「職業」「特性」兩頁共用一個「正在看的職業」（classViewId）：點職業圖示只換它，不改角色；
// 每次打開視窗照入口重設（起始職業，或數值頁「兼職 ›」那一組的職業）。起始職業照舊畫在 #classCreationInfo／#classFeatures
// （「特性」頁到目前等級、有控制項）；其他職業（角色沒有的、兼職的）畫成只有文字的版本（#classViewCreation／#classViewFeatures：
// 沒有控制項、沒有 ID，能力段落的 data-feature-id 改名 data-view-feature-id，免得和起始職業的段落混在一起）。
// 「查看高等級特性」（classViewHigh）把目前等級以後的段落接在後面（起始職業在 #classFeaturesHigh）。
// 標題下一行（.class-view-row）：左邊的子職下拉切換預覽，只有按「更換子職」才改角色，
// 右邊「選擇職業」「更換職業」（選職業動畫，class-ritual.js）、「兼職」（兼職視窗，multiclass-ui.js）或「查看高等級特性」。
// 都只在頁面記憶體，不存檔、不分享。
let classViewId = "";
let classViewHigh = false;
// 角色擁有的職業，「職業」頁網站版預設顯示角色的表格（見下方 buildStartingCharacterTable、multiclass-ui.js 的 buildMulticlassInfo）；
// 標題下右邊「顯示原表格」切回原本的創角內容（只在頁面記憶體，換看的職業或打開視窗時回到角色的表格；使用者 12-02）。
let classViewOriginalTable = false;
let classViewStarting = null;
let classViewPreview = "";

// 選角頁的資料查閱只使用文字版。忽略隱藏表單（包括瀏覽器自動還原的值），不建立可套用的操作。
const readingCharacterRules = window.isWorkspaceHomeRequest === true;
const getFeatureCurrentValue = field => readingCharacterRules ? "" : document.getElementById(field)?.value || "";
// 角色卡從「資料查閱」開啟時只供瀏覽。連角色自己的職業也顯示文字版，不放選擇與更換按鈕。
// 角色的選項控制項留在原處、只是收著，關閉後照常顯示，不可在這時重建或搬動。
let browsingCharacterRules = false;
let browsingHiddenTabs = [];
window.isBrowsingCharacterRules = () => browsingCharacterRules;
const getStartingClassValue = () => getFeatureCurrentValue("class");
const hasClassFeatureHtml = classId => Boolean(classId) && typeof classFeatures !== "undefined" && Object.hasOwn(classFeatures, classId);

// 兼職那一筆的子職：照 character-rules.js 的 resolveEntrySubclass（找不到的自創子職當成沒有子職）。
function resolveClassViewSubclass(rules, saved) {
  if (window.isMissingSubclassSource?.(rules.id, saved)) return "";
  if (window.UserContent?.isUserSubclassId?.(saved) && !rules.subclasses.some(item => item.id === saved)) return "";
  return rules.subclasses.some(item => item.id === saved) ? saved : rules.defaultSubclass || "";
}

// 角色擁有的職業：[{ classId, level, levelBlank, subclassId, index }]（index -1 是起始職業，其他是 __multiclass 的第幾筆）。
// 起始職業還沒選時，開了兼職的那幾筆照樣算擁有（「特性」頁看得到它們）。
function getOwnedClassViewEntries() {
  const owned = [];
  if (readingCharacterRules) return owned;
  const starting = getStartingClassValue();
  if (starting && window.getClassRules?.(starting)) {
    const raw = Number.parseInt(document.getElementById("level")?.value, 10);
    owned.push({
      classId: starting,
      level: Number.isInteger(raw) ? Math.min(20, Math.max(1, raw)) : 1,
      levelBlank: !Number.isInteger(raw),
      subclassId: window.getSelectedSubclassId?.(starting) || "",
      index: -1
    });
  }
  if (window.isCharacterMulticlassEnabled?.() === true) {
    (window.getCharacterMulticlassState?.()?.classes || []).forEach((entry, index) => {
      const rules = entry.classId && window.getClassRules?.(entry.classId);
      if (!rules || owned.some(item => item.classId === entry.classId)) return;
      owned.push({
        classId: entry.classId,
        level: Math.min(20, Math.max(1, Number.parseInt(entry.level, 10) || 1)),
        levelBlank: false,
        subclassId: resolveClassViewSubclass(rules, entry.subclassId || ""),
        // 存檔裡的子職原值（找不到的自創子職說明用；subclassId 已換成空字串）。
        rawSubclassId: entry.subclassId || "",
        index
      });
    });
  }
  return owned;
}

function getClassViewContext() {
  const starting = getStartingClassValue();
  const classId = classViewId || starting;
  const rules = classId ? window.getClassRules?.(classId) : null;
  if (!rules || !hasClassFeatureHtml(classId)) return { classId: "", rules: null, owned: null, isStarting: false, maxLevel: Infinity, subclassId: "" };
  const owned = browsingCharacterRules ? null : getOwnedClassViewEntries().find(item => item.classId === classId) || null;
  const isStarting = !browsingCharacterRules && Boolean(starting) && classId === starting;
  // maxLevel：「特性」頁平常列到第幾級（角色沒有的職業、起始職業等級空白時全部列出）。
  const maxLevel = owned && !owned.levelBlank ? owned.level : Infinity;
  const selected = owned ? owned.subclassId : rules.defaultSubclass || rules.subclasses[0]?.id || "";
  const preview = Boolean(classViewPreview) && classViewPreview !== selected && maxLevel >= (rules.subclassLevel || 0)
    && rules.subclasses.some(item => item.id === classViewPreview);
  return { classId, rules, owned, isStarting, maxLevel, preview, subclassId: preview ? classViewPreview : selected };
}

/** 正在看的職業 ID（沒有時空字串）。 */
function getCharacterFeatureViewClass() {
  return getClassViewContext().classId;
}
window.getCharacterFeatureViewClass = getCharacterFeatureViewClass;

// 換正在看的職業：重設閱讀範圍、收起高等級特性。
function setClassView(classId) {
  classViewId = classId || "";
  classViewPreview = "";
  classViewHigh = false;
  classViewOriginalTable = false;
  characterFeatureLevelNavPinned = null;
  setCharacterFeatureSubclassFilter(false);
  renderClassView();
}

// 只有文字的版本：拿掉輸入控制項與 ID，起始裝備的 (A)(B) 按鈕換成文字，能力 ID 改名（見上方說明）。
function toClassViewText(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const content = template.content;
  // 下拉卡片的可選項有時只寫在選單裡。正文已經列齊時不重複顯示。
  content.querySelectorAll(".feature-choice-card > select").forEach(select => {
    const card = select.parentElement;
    const names = Array.from(select.options).filter(option => option.value).map(option => option.textContent);
    select.remove();
    const description = card.closest("section")?.textContent || "";
    if (names.some(name => !description.includes(name))) {
      card.prepend(Object.assign(document.createElement("p"), { textContent: names.join("、") }));
    }
    if (!card.childElementCount) card.remove();
  });
  content.querySelectorAll("input, select, textarea").forEach(control => control.remove());
  content.querySelectorAll("[data-starting-equipment]").forEach(button => button.replaceWith(document.createTextNode(button.textContent)));
  // 「＊點按 (A) 或 (B) 取得…」只在角色自己那一份：查看版的 (A)(B) 是文字、不能點（主管 12-02）。
  content.querySelectorAll(".starting-equipment-hint").forEach(hint => hint.remove());
  content.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
  content.querySelectorAll("label[for]").forEach(label => label.removeAttribute("for"));
  content.querySelectorAll("[data-feature-id]").forEach(element => {
    element.dataset.viewFeatureId = element.dataset.featureId;
    element.removeAttribute("data-feature-id");
  });
  return content;
}

// 子職不一定每級都有特性，分界從篩選後的第一段起算。
function syncClassViewDivider(divider) {
  const selector = characterFeatureSubclassFilter ? "section[data-feature-level][data-subclass]" : "section[data-feature-level]";
  const first = divider.nextElementSibling?.querySelector(selector);
  divider.textContent = first ? `以下是 ${first.dataset.featureLevel} 級以後的特性` : "";
}

function insertSubclassIntro(section, name, label = "PHB") {
  const intro = document.createElement("section");
  intro.className = "class-feature-section class-subclass-intro";
  intro.dataset.subclass = section.dataset.subclass;
  intro.dataset.featureLevel = section.dataset.featureLevel;
  const heading = document.createElement("h3");
  heading.textContent = name;
  heading.appendChild(Object.assign(document.createElement("small"), { textContent: label }));
  intro.appendChild(heading);
  section.before(intro);
  return intro;
}

// 自選與擲表共用原本的職業下拉。兼職收集、缺項提示與自動存檔都走相同的 change 事件。
function syncRollTableDetail(select) {
  const detail = select.parentElement?.nextElementSibling;
  if (!detail?.matches("[data-roll-choice-detail]")) return;
  detail.textContent = select.selectedOptions[0]?.title || "";
  detail.hidden = !detail.textContent;
}

function decorateClassRollTable(select, label) {
  const title = document.createElement("label");
  title.className = "feature-choice-card__heading";
  title.htmlFor = select.id;
  title.textContent = label;
  const row = document.createElement("div");
  row.className = "feat-choice-control";
  select.before(title, row);
  row.append(select);
  const choices = Array.from(select.options).filter(option => option.value);
  choices.forEach((option, index) => { option.textContent = `${index + 1}　${option.textContent}`; });
  if (choices.some(option => option.title)) {
    const detail = document.createElement("p");
    detail.dataset.rollChoiceDetail = "";
    detail.setAttribute("role", "status");
    row.after(detail);
    select.addEventListener("change", () => syncRollTableDetail(select));
    syncRollTableDetail(select);
  }
  if (window.SHARE_MODE) return;
  const roll = document.createElement("button");
  roll.type = "button";
  roll.className = "feat-choice-view";
  roll.dataset.rollClassChoice = select.id;
  roll.textContent = `擲 1d${choices.length}`;
  roll.setAttribute("aria-label", `${roll.textContent} 決定${label}`);
  roll.addEventListener("click", () => {
    if (window.SHARE_MODE || select.disabled || !select.isConnected || !isClassOptionControlAvailable(select.id)) return;
    const result = window.DiceRoller?.prepareTableRoll(choices.length, label);
    if (!result) {
      window.AppDialog.notify("請先開啟擲骰功能，或自行選擇。");
      return;
    }
    const choice = choices[result.total - 1];
    select.value = choice.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    window.DiceRoller.recordPreparedTableRoll(result);
    window.AppDialog.notify(`${label}：${choice.textContent}`);
  });
  row.append(roll);
}

function decorateClassFeatureText(root, classId) {
  const rules = window.getClassRules(classId);
  for (const { className, id, rollTable } of getClassOptionRules().selects) {
    if (className !== classId || !rollTable) continue;
    const select = root.querySelector(`.feature-choice-card > select#${CSS.escape(id)}`);
    if (select) decorateClassRollTable(select, rollTable);
  }
  const byId = typeof privateFeatureReferences !== "undefined" && privateFeatureReferences[classId];
  const entry = rules.features.find(feature => feature.type === "subclass");
  // 依這個職業實際可選的子職判斷，包含仍選著預設子職的情況。
  if (entry && rules.source !== "user") {
    const id = CSS.escape(entry.id);
    const section = root.querySelector(`section:is([data-feature-id="${id}"], [data-view-feature-id="${id}"])`);
    section?.querySelectorAll(".class-subclass-notice").forEach(notice => {
      notice.hidden = rules.subclasses.length > 1;
    });
    // 子職介紹可能是獨立的無標題段落，也可能附在第一項能力前。
    const next = section?.nextElementSibling;
    if (next?.matches("section[data-subclass]") && (next.classList.contains("class-subclass-intro") || !next.querySelector(":scope > h3")
      || byId?.[next.dataset.featureId || next.dataset.viewFeatureId]?.intro)) {
      section.classList.add("class-subclass-lead");
    }
  }
  // 正文永遠保留原有的表單節點。只有缺少整理文字時才補上參考文字。
  if (!byId) return;
  root.querySelectorAll("section[data-feature-id], section[data-view-feature-id]").forEach(section => {
    const refs = byId[section.dataset.featureId || section.dataset.viewFeatureId];
    if (!refs) return;
    const name = rules.subclasses.find(item => item.id === section.dataset.subclass)?.name;
    if (refs.intro) appendClassReference(insertSubclassIntro(section, name), refs.intro, "reference", name);
    const body = Array.from(section.childNodes).some(node =>
      !node.matches?.("h3, input, select, textarea") && node.textContent.trim());
    if (!body) appendClassReference(section, refs, "reference", section.querySelector(":scope > h3")?.firstChild?.textContent);
  });
}

function appendClassReference(parent, refs, key, name = "", heading = null) {
  const english = key === "referenceEn";
  const alternate = english ? "reference" : "referenceEn";
  const actual = refs?.[key]?.body?.trim() ? key : refs?.[alternate]?.body?.trim() ? alternate : "";
  if (!actual) return false;
  if (actual !== key) {
    const note = document.createElement("p");
    note.className = "spell-note-muted";
    note.textContent = english ? "未提供英文原文，以下顯示 PHB 譯文。" : "未提供 PHB 譯文，以下顯示英文原文。";
    parent.appendChild(note);
  }
  const ref = refs[actual];
  const lines = ref.body.split("\n");
  // 只略過與畫面標題完全相同的首行，副標與英文名稱照常保留。
  const normalized = text => text.replace(/[\s：:]/g, "");
  if (name && actual === "reference" && normalized(lines[0]) === normalized(name)) lines.shift();
  if (heading?.firstChild && actual === "referenceEn" && /^Level \d+:\s+\S/u.test(lines[0]) && !/[.!?]$/u.test(lines[0])) {
    heading.firstChild.textContent = lines.shift();
  }
  const header = name && normalized(ref.header || "") === normalized(name) ? "" : ref.header;
  if (lines.join("").trim()) {
    const panel = createReferencePanel({ header, body: lines.join("\n") }, actual === "referenceEn");
    if (actual === "reference") panel.lang = "zh-Hant";
    parent.appendChild(panel);
  }
  return true;
}

// 「特性」頁某個職業的能力段落（文字版）：from < 等級 ≤ to。
function getClassViewFeatureSections(ctx, from, to) {
  const template = document.createElement("template");
  template.innerHTML = highlightSpellNamesInClassFeature(getClassFeatureHtmlBeforeLevel(classFeatures[ctx.classId], Infinity, ctx.subclassId, ctx.classId));
  const panel = template.content.querySelector('[data-class-feature-panel="class"]');
  if (!panel) return null;
  panel.querySelectorAll(":scope > section[data-feature-level]").forEach(section => {
    const level = Number(section.dataset.featureLevel);
    if (level <= from || (level > to && !(ctx.preview && section.hasAttribute("data-subclass")))) section.remove();
  });
  const content = toClassViewText(panel.outerHTML);
  decorateClassFeatureText(content, ctx.classId);
  // 已經有自己頁籤的選項，譯文與原文的段落也只留前往的按鈕。
  if (!readingCharacterRules && !browsingCharacterRules) content.querySelectorAll("[data-class-options]").forEach(list => {
    const feature = getClassOptionTabFeature(ctx.classId, list.dataset.classOptions);
    if (feature && getClassOptionPanel(feature.id)) list.replaceWith(createClassOptionTabLink(feature));
  });
  if (from > 0) {
    const divider = document.createElement("p");
    divider.className = "class-view-divider";
    content.prepend(divider);
    syncClassViewDivider(divider);
  }
  return content;
}

// ===== 角色的表格（兼職 C3，使用者 12-02）=====
// 「職業」頁網站版看角色擁有的職業時，預設顯示「角色的表格」：核心創角資訊（起始職業是原本的創角資訊，兼職是兼職的那一份，
// multiclass-ui.js 的 buildMulticlassInfo）＋職業特性表只列到那個職業目前的職業等級；標題下右邊「顯示原表格」⇄「顯示角色表格」。
// 職業特性表照職業頁原本那一張（.class-feature-table，同一套樣式與能力名稱跳轉）。

/**
 * 職業頁的職業特性表，只留 1～maxLevel 級（maxLevel 不是有限數字時全部）：回傳 section.class-feature-table-details，沒有表時 null。
 * options.dropProficiency：拿掉「熟練加值」欄（兼職時熟練加值看總等級，職業表那一欄對不上）。
 * options.keepJumps：false 時能力名稱的跳轉換成一般文字（兼職視窗裡沒有「特性」頁可跳）。
 * options.note：表下面一行灰字（施法職業兼職時的「法術位與其他施法職業合併計算」）。
 */
function buildClassLevelTableSection(classId, maxLevel, { dropProficiency = false, keepJumps = true, note = "" } = {}) {
  if (!hasClassFeatureHtml(classId)) return null;
  const template = document.createElement("template");
  template.innerHTML = classFeatures[classId];
  const source = template.content.querySelector("section[data-class-feature-table]");
  const wrap = source?.querySelector(".class-feature-table-wrap");
  const table = wrap?.querySelector("table.class-feature-table");
  if (!source || !wrap || !table) return null;
  const limit = Number.isFinite(maxLevel) ? Math.max(1, Math.min(20, Math.trunc(maxLevel))) : Infinity;
  table.querySelectorAll("tbody tr").forEach(row => {
    const level = Number.parseInt(row.cells[0]?.textContent, 10);
    if (Number.isInteger(level) && level > limit) row.remove();
  });
  if (dropProficiency) {
    const headers = Array.from(table.querySelectorAll("thead tr:first-child th"));
    const index = headers.findIndex(cell => cell.textContent.trim() === "熟練加值");
    if (index >= 0) {
      table.classList.add("class-feature-table--no-proficiency");
      headers[index].remove();
      table.querySelectorAll("tbody tr").forEach(row => row.cells[index]?.remove());
    }
  }
  if (!keepJumps) {
    table.querySelectorAll(".class-feature-jump").forEach(link => link.replaceWith(document.createTextNode(link.textContent)));
  }
  table.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
  const section = document.createElement("section");
  section.className = "class-feature-table-details";
  section.dataset.classFeatureTable = source.dataset.classFeatureTable;
  const heading = document.createElement("h3");
  heading.textContent = !Number.isFinite(limit) ? (source.querySelector("h3")?.textContent || "職業特性表格")
    : limit === 1 ? "1 級的職業特性" : `1～${limit} 級的職業特性`;
  section.append(heading, wrap);
  if (note) section.appendChild(Object.assign(document.createElement("p"), { className: "multiclass-add__note", textContent: note }));
  return section;
}
window.buildClassLevelTableSection = buildClassLevelTableSection;

// 施法職業（全、半、三分之一；契約魔法另算）在兼職時法術位要和其他施法職業合併。
function getMergedSlotsNote(classId, subclassId) {
  const rules = window.getClassRules?.(classId);
  const subclass = rules?.subclasses?.find(item => item.id === subclassId);
  const progression = subclass?.spellcasting === "third" ? "third" : rules?.spellcasting;
  return ["full", "half", "third"].includes(progression) ? "法術位與其他施法職業合併計算" : "";
}

// 起始職業的角色表格：原本的核心創角資訊（含 (A)(B) 起始裝備，照原本的路）＋職業特性表到目前等級。
// 角色還有其他職業時拿掉熟練加值欄，施法職業多一行法術位合併的說明。
function buildStartingCharacterTable(ctx) {
  const template = document.createElement("template");
  template.innerHTML = classFeatures[ctx.classId];
  const core = template.content.querySelector('[data-class-feature-panel="creation"] section.class-core-creation-info');
  const multiclassing = getOwnedClassViewEntries().length > 1;
  const level = buildClassLevelTableSection(ctx.classId, ctx.maxLevel, {
    dropProficiency: multiclassing,
    note: multiclassing ? getMergedSlotsNote(ctx.classId, ctx.subclassId) : ""
  });
  const content = document.createElement("div");
  content.className = "class-character-table";
  [core, level].filter(Boolean).forEach(node => content.appendChild(node));
  return content.childElementCount ? content : null;
}

function renderClassViewOutputs(ctx) {
  const creationPanel = document.getElementById("class-creation-panel");
  const featuresPanel = document.getElementById("class-abilities-panel");
  const viewCreation = document.getElementById("classViewCreation");
  const viewFeatures = document.getElementById("classViewFeatures");
  const high = document.getElementById("classFeaturesHigh");
  if (!creationPanel || !featuresPanel || !viewCreation || !viewFeatures || !high) return;
  const other = Boolean(ctx.rules) && (!ctx.isStarting || ctx.preview);
  // 起始職業的角色表格（網站版預設）：放在 #classCharacterTable，原本的 #classCreationInfo（有記憶與 (A)(B) 的那份）照舊在，只是收起來。
  const characterTable = document.getElementById("classCharacterTable");
  const showStartingTable = Boolean(characterTable) && !ctx.preview && ctx.isStarting && Boolean(ctx.owned) && !classViewOriginalTable;
  creationPanel.toggleAttribute("data-class-character-table", showStartingTable);
  characterTable?.replaceChildren(...(showStartingTable ? [buildStartingCharacterTable(ctx)].filter(Boolean) : []));
  [creationPanel, featuresPanel].forEach(panel => panel.toggleAttribute("data-class-view-other", other));
  const showHigh = Boolean(ctx.owned) && !ctx.preview && classViewHigh && Number.isFinite(ctx.maxLevel);
  // 角色擁有的兼職職業（C3-a）：「特性」頁顯示它自己的容器（有職業選項），高等級的文字接在它自己的高等級區。
  const extra = other && !ctx.preview && ctx.owned ? getMulticlassFeatureContainer(ctx.classId) : null;
  document.querySelectorAll("#class-abilities-panel > .class-features-extra").forEach(container => { container.hidden = container !== extra; });
  document.querySelectorAll("#class-abilities-panel > .class-features-extra-high").forEach(output => {
    const mine = Boolean(extra) && output.dataset.classFeaturesClass === ctx.classId && showHigh;
    output.hidden = !mine;
    output.replaceChildren();
    if (!mine) return;
    const rest = getClassViewFeatureSections(ctx, ctx.maxLevel, Infinity);
    if (rest) output.replaceChildren(rest);
  });
  high.hidden = !(showHigh && ctx.isStarting);
  high.replaceChildren();
  if (showHigh && ctx.isStarting) {
    const rest = getClassViewFeatureSections(ctx, ctx.maxLevel, Infinity);
    if (rest) high.replaceChildren(rest);
  }
  if (!other) {
    viewCreation.replaceChildren();
    viewFeatures.replaceChildren();
    return;
  }
  const template = document.createElement("template");
  template.innerHTML = highlightSpellNamesInClassFeature(getClassFeatureHtmlBeforeLevel(classFeatures[ctx.classId], Infinity, ctx.subclassId, ctx.classId));
  const creation = template.content.querySelector('[data-class-feature-panel="creation"]');
  // 角色已兼職的職業：網站版預設是兼職表格。
  const multiclassInfo = !ctx.preview && ctx.owned && !classViewOriginalTable ? window.MulticlassUI?.buildMulticlassInfo?.(ctx.classId, { level: ctx.maxLevel, subclassId: ctx.subclassId }) : null;
  viewCreation.replaceChildren(multiclassInfo || (creation ? toClassViewText(creation.outerHTML) : document.createTextNode("無資料")));
  if (extra) {
    viewFeatures.replaceChildren();
    return;
  }
  const limit = ctx.owned ? ctx.maxLevel : Infinity;
  const nodes = [getClassViewFeatureSections(ctx, 0, limit)];
  if (showHigh) nodes.push(getClassViewFeatureSections(ctx, limit, Infinity));
  viewFeatures.replaceChildren(...nodes.filter(Boolean));
}

// 子職下拉的寬度照選著的名稱（C9：iOS 15 沒有 field-sizing，量文字寬度；最寬到一整行由 CSS 的 max-width 擋，B19）。
let classViewMeasureContext = null;
function fitClassViewSubclassSelect(select) {
  if (!select) return;
  const style = getComputedStyle(select);
  if (!classViewMeasureContext) classViewMeasureContext = document.createElement("canvas").getContext("2d");
  if (!classViewMeasureContext) return;
  classViewMeasureContext.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const text = select.selectedOptions[0]?.text || "";
  const extra = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce((sum, key) => sum + (parseFloat(style[key]) || 0), 0);
  // 原生下拉的箭頭畫在內容區右側（保留原生箭頭，DESIGN），另外留 1.6rem。
  const arrow = 1.6 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
  select.style.width = `${Math.ceil(classViewMeasureContext.measureText(text).width + extra + arrow)}px`;
}

// 角色擁有的職業的子職控制項：起始職業是 #subclass，兼職是數值頁那一組的子職下拉（multiclass-ui.js）。
function getClassViewSubclassSource(ctx) {
  if (!ctx.owned) return null;
  return ctx.owned.index === -1 ? document.getElementById("subclass") : document.getElementById(`multiclass-subclass-${ctx.owned.index}`);
}

function buildClassViewSubclass(ctx) {
  const rules = ctx.rules;
  if (!rules?.subclasses?.length) return null;
  // 角色擁有的職業還沒到子職等級：不顯示（B3）。
  if (ctx.owned && !ctx.owned.levelBlank && ctx.owned.level < rules.subclassLevel) return null;
  const source = getClassViewSubclassSource(ctx);
  const subclass = rules.subclasses.find(item => item.id === ctx.subclassId);
  const wrap = document.createElement("span");
  wrap.className = "class-view-row__subclass";
  wrap.appendChild(Object.assign(document.createElement("span"), { className: "class-view-row__label", textContent: "子職：" }));
  if (rules.subclasses.length === 1 && !(source?.options.length > 1)) {
    wrap.appendChild(Object.assign(document.createElement("span"), {
      className: "class-view-row__value", textContent: subclass?.name || source?.selectedOptions[0]?.text || rules.subclasses[0].name
    }));
    return wrap;
  }
  // 下拉只切換閱讀內容。角色資料及控制項留在原處，直到按下「更換子職」才走既有的 change 流程。
  const select = document.createElement("select");
  select.className = "class-view-row__select";
  select.dataset.stateTransient = "true";
  select.dataset.pageSwipe = "off";
  select.setAttribute("aria-label", "子職");
  if (source) {
    Array.from(source.children).forEach(child => select.appendChild(child.cloneNode(true)));
  } else {
    for (const item of rules.subclasses) select.add(new Option(item.name, item.id));
  }
  select.value = ctx.subclassId || source?.value || "";
  const refocus = () => document.querySelector('#character-features-modal [data-feature-panel]:not([hidden]) .class-view-row__select')?.focus({ preventScroll: true });
  select.addEventListener("change", event => {
    event.stopPropagation();
    classViewPreview = select.value === source?.value ? "" : select.value;
    renderClassView();
    refocus();
  });
  wrap.appendChild(select);
  requestAnimationFrame(() => fitClassViewSubclassSelect(select));
  if (ctx.preview && source && !source.disabled && !window.SHARE_MODE) {
    const apply = createClassViewButton("更換子職", { accent: true });
    apply.dataset.classViewAction = "apply-subclass";
    apply.addEventListener("click", () => {
      const current = getClassViewContext();
      if (!current.preview || current.classId !== ctx.classId || current.subclassId !== ctx.subclassId ||
          getClassViewSubclassSource(current) !== source || source.disabled || window.SHARE_MODE ||
          !Array.from(source.options).some(option => option.value === ctx.subclassId && !option.disabled)) return;
      classViewPreview = "";
      source.value = ctx.subclassId;
      source.dispatchEvent(new Event("change", { bubbles: true }));
      refocus();
    });
    wrap.appendChild(apply);
  }
  return wrap;
}

// 讀屏與語音操作直接念畫面上的字（「選擇職業：聖騎士」），不另設 aria-label；較長的說明放滑鼠提示（title）。
function createClassViewButton(text, { accent = false, label = "" } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `class-view-row__button${accent ? " class-view-row__button--accent" : ""}`;
  button.textContent = text;
  button.dataset.pageSwipe = "off";
  if (label) button.title = label;
  return button;
}

// 選職業動畫視窗（還沒有職業時「選擇職業」、有職業時「更換職業」）：按「成為〇〇」才改起始職業，等同玩家在下拉親自選
// （職業選項記憶、入口教學、補齊職業選項照常）。
async function chooseClassFromView(classId, trigger) {
  const select = document.getElementById("class");
  const option = Array.from(select?.options || []).find(item => item.value === classId);
  if (!select || select.disabled || !option || !window.ClassRitual) return;
  const from = select.value ? select.selectedOptions[0]?.text || "" : "";
  const confirmed = await window.ClassRitual.open({ classId, className: option.text, fromName: from, trigger });
  if (!confirmed || select.disabled || select.value === classId || option.disabled) return;
  select.value = classId;
  const change = new Event("change", { bubbles: true });
  change.dndCharacterSelectionCommitted = true;
  select.dispatchEvent(change);
}

function buildClassViewAction(ctx, panel) {
  if (readingCharacterRules || browsingCharacterRules || (ctx.preview && ctx.owned)) return [];
  const rules = ctx.rules;
  const name = rules.name;
  if (ctx.owned) {
    // 角色擁有的職業（起始職業與兼職），「職業」頁：「顯示原表格」⇄「顯示角色表格」。
    if (panel === "creation" && (ctx.isStarting || window.MulticlassUI?.buildMulticlassInfo)) {
      const button = createClassViewButton(classViewOriginalTable ? "顯示角色表格" : "顯示原表格", {
        label: classViewOriginalTable ? `顯示角色的${name}表格` : `顯示${name}原本的職業表格`
      });
      button.dataset.classViewAction = "creation-table";
      button.addEventListener("click", () => {
        classViewOriginalTable = !classViewOriginalTable;
        renderClassView();
        document.querySelector('#class-creation-panel [data-class-view-action="creation-table"]')?.focus({ preventScroll: true });
      });
      return [button];
    }
    // 「職業」頁不放（A4）；沒有更高的等級可看時也不放。
    if (panel !== "class" || !Number.isFinite(ctx.maxLevel) || ctx.maxLevel >= (rules.maxLevel || 20)) return [];
    const button = createClassViewButton(classViewHigh ? "收起高等級特性" : "查看高等級特性");
    button.dataset.classViewAction = "high";
    button.setAttribute("aria-pressed", String(classViewHigh));
    button.addEventListener("click", () => {
      classViewHigh = !classViewHigh;
      characterFeatureLevelNavPinned = null;
      renderClassView();
      document.querySelector('#class-abilities-panel [data-class-view-action="high"]')?.focus({ preventScroll: true });
    });
    return [button];
  }
  if (window.SHARE_MODE === true) return [];
  if (!getStartingClassValue()) {
    const button = createClassViewButton(`選擇職業：${name}`, { accent: true, label: `選擇${name}作為角色的職業` });
    button.dataset.classViewAction = "choose";
    button.addEventListener("click", () => { void chooseClassFromView(ctx.classId, button); });
    return [button];
  }
  if (window.isCharacterMulticlassEnabled?.() === true) {
    const button = createClassViewButton(`兼職：${name}`, { accent: true, label: `把${name}加入兼職` });
    button.dataset.classViewAction = "multiclass";
    const total = window.MulticlassUI?.getDisplayTotal?.();
    const full = Number.isInteger(total) && total >= 20;
    button.disabled = full;
    button.addEventListener("click", () => { void window.MulticlassUI?.openAddDialog?.(ctx.classId, button); });
    if (!full) return [button];
    return [button, Object.assign(document.createElement("p"), { className: "class-view-row__note", textContent: "總等級已達 20 級，無法再加入兼職。" })];
  }
  const button = createClassViewButton(`更換職業：${name}`, { accent: true, label: `把角色的職業改成${name}` });
  button.dataset.classViewAction = "change";
  button.addEventListener("click", () => { void chooseClassFromView(ctx.classId, button); });
  return [button];
}

function renderClassViewRows(ctx) {
  [["creation", "class-creation-panel"], ["class", "class-abilities-panel"]].forEach(([panelKey, panelId]) => {
    const panel = document.getElementById(panelId);
    const title = panel?.querySelector(':scope > [data-feature-title="class"]');
    if (!title) return;
    let row = panel.querySelector(":scope > .class-view-row");
    const subclass = ctx.rules ? buildClassViewSubclass(ctx) : null;
    const actions = ctx.rules ? buildClassViewAction(ctx, panelKey) : [];
    if ((!subclass && !actions.length) || title.hidden) {
      row?.remove();
      title.classList.remove("has-class-view-row");
      return;
    }
    if (!row) {
      row = document.createElement("div");
      row.className = "class-view-row";
      title.after(row);
    }
    // 左邊沒有子職時放一個空的佔位，按鈕照樣靠右。
    row.replaceChildren(subclass || Object.assign(document.createElement("span"), { className: "class-view-row__subclass" }), ...actions);
    title.classList.add("has-class-view-row");
  });
}

/** 依正在看的職業重畫「職業」「特性」兩頁的內容、標題、標題下一行、圖示列與版本切換。 */
function renderClassView() {
  const starting = getStartingClassValue();
  // 起始職業變了（下拉、選擇或更換職業、讀檔）：正在看的職業跟著換成新的職業（改回待選時留在剛才看的）。
  if (classViewStarting !== null && starting !== classViewStarting) {
    if (starting) classViewId = starting;
    classViewPreview = "";
    classViewHigh = false;
    classViewOriginalTable = false;
  }
  classViewStarting = starting;
  const ctx = getClassViewContext();
  renderClassViewOutputs(ctx);
  if (readingCharacterRules) syncReferenceAppendices(ctx.rules);
  syncCharacterFeatureTitles();
  renderClassViewRows(ctx);
  syncCharacterFeaturePicker();
  void renderClassSrdView();
}
window.renderClassView = renderClassView;

// ── 兼職職業的「特性」頁與職業選項（C3-a） ──
// 角色擁有的兼職職業（起始職業以外）各有一個常駐的容器 .class-features-extra（id classFeatures-<職業>），放在 #class-abilities-panel 裡、
// 不是正在看的職業時 hidden，但一直留在頁面上：規則多半直接讀頁面上的勾選框（戰鬥風格、祈喚、武器精通、選項的給予），
// 沒畫出來的職業不會生效。容器裡的控制項 ID 照原本的（職業頁的控制項 ID 都帶職業或能力 ID，和起始職業不會撞），
// 加上 data-state-transient（全頁掃描的 autosave、JSON、分享都不收成頂層欄位）與 data-multiclass-option="<職業>"；
// 值存在 __multiclass 那一筆的 options（{ values: { 控制項 ID: true 或字串 }, lists }，只存勾著的、有值的），
// 每次重畫都照 options 套回（options 是唯一的來源，讀檔、換等級、換子職都一樣）。
// 只屬於一個職業的附錄（魔能祈喚 #eldritch-invocations-output、超魔法 #metamagicOptions）不複製：擁有者是兼職時同樣標記、存進那個職業的 options。
// 以能力或作品 ID 為鍵的結構化欄位（__userContentPicks、__userClassOptions、__classFeatureCantrips、__pactTomeSpellSelection、
// __bardMagicalDiscoverySelection、法術管理）照舊在頂層，所有職業共用。升級額外戲法（4、10 級）是法術管理的準備清單，兼職職業的畫在它的容器（C6）。
const CLASS_FEATURE_CONTAINER_SELECTOR = "#classFeatures, .class-features-extra";
const MULTICLASS_APPENDIX_OUTPUTS = Object.freeze({ invocations: "eldritch-invocations-output", metamagic: "metamagicOptions" });

function getMulticlassFeatureContainer(classId) {
  return classId ? document.querySelector(`.class-features-extra[data-class-features-class="${CSS.escape(classId)}"]`) : null;
}

/** 某個職業的「特性」容器：起始職業是 #classFeatures，兼職是它自己的容器；沒有時 null。 */
function getClassFeatureContainer(classId) {
  if (classId && classId === getStartingClassValue()) return document.getElementById("classFeatures");
  return getMulticlassFeatureContainer(classId);
}

// 有容器的兼職職業（起始職業以外、角色擁有、有職業頁內容；待選與找不到的職業沒有）。
function getMulticlassFeatureEntries() {
  return getOwnedClassViewEntries().filter(entry => entry.index >= 0 && hasClassFeatureHtml(entry.classId));
}

/** 附錄（kind：invocations／metamagic）屬於角色的哪個職業；沒有時空字串。 */
function getCharacterAppendixOwner(kind) {
  if (readingCharacterRules) return window.getClassRules?.(classViewId)?.appendix?.some(item => item.kind === kind) ? classViewId : "";
  return (window.getCharacterClassEntries?.() || []).find(entry => getClassAppendixOptions(entry.classId, kind).length > 0)?.classId || "";
}

// 附錄的擁有者是兼職的職業時回傳那個職業（起始職業或沒有時空字串）。
function getMulticlassAppendixOwner(kind) {
  const owner = getCharacterAppendixOwner(kind);
  return owner && owner !== getStartingClassValue() ? owner : "";
}

function markMulticlassOptionControl(control, classId) {
  // 本來就不存的（玩家選的鏡像、魔法發現…）不動。
  if (control.dataset.stateTransient === "true" && !control.dataset.multiclassOption) return;
  control.dataset.stateTransient = "true";
  control.dataset.multiclassOption = classId;
}

function markMulticlassAppendixControls(kind) {
  const output = document.getElementById(MULTICLASS_APPENDIX_OUTPUTS[kind]);
  if (!output) return;
  const owner = getMulticlassAppendixOwner(kind);
  output.querySelectorAll("input[id], select[id]").forEach(control => {
    if (owner) markMulticlassOptionControl(control, owner);
    else if (control.dataset.multiclassOption) {
      delete control.dataset.multiclassOption;
      delete control.dataset.stateTransient;
    }
  });
}

function getMulticlassOptionControls(classId) {
  return Array.from(document.querySelectorAll(`[data-multiclass-option="${CSS.escape(classId)}"]`)).filter(control => control.matches("input, select"));
}

function setMulticlassSelectValue(select, value) {
  if (!value) {
    select.value = "";
    return;
  }
  if (select.id.startsWith("feat-choice-")) syncFeatChoiceSelectOptions(select, value);
  if (Array.from(select.options).some(option => option.value === value)) select.value = value;
  else if (!keepMissingCustomSpellOption(select, value)) select.value = "";
}

// 把一個兼職職業的 options 套回它的容器（不派 change；呼叫端照常重算）。
function applyMulticlassFeatureOptions(classId) {
  const values = window.getCharacterMulticlassOptions?.(classId)?.values || {};
  const container = getMulticlassFeatureContainer(classId);
  if (!container) return;
  const controls = [container, ...getClassOptionPanels(classId)].flatMap(root => Array.from(root.querySelectorAll("[data-multiclass-option]")))
    .filter(control => control.matches("input, select"));
  // 先勾選框，再依勾選出現的下拉（戰鬥風格的專長、額外戲法）。
  controls.filter(control => control.type === "checkbox").forEach(control => { control.checked = values[control.id] === true; });
  controls.filter(control => control.tagName === "SELECT").forEach(select => setMulticlassSelectValue(select, typeof values[select.id] === "string" ? values[select.id] : ""));
}

// 擁有者是兼職的魔能祈喚、超魔法：照那個職業的 options 重畫勾選。
function applyMulticlassAppendixOptions() {
  const warlock = getMulticlassAppendixOwner("invocations");
  const invocations = document.getElementById(MULTICLASS_APPENDIX_OUTPUTS.invocations);
  if (warlock && invocations) {
    const values = window.getCharacterMulticlassOptions?.(warlock)?.values || {};
    invocations.querySelectorAll("input[data-invocation-name]").forEach(input => { input.checked = false; });
    // 書之魔契的勾選是頂層的 __pactTomeInvocationSelected（照讀檔時的值）。
    const state = { ...values, __pactTomeInvocationSelected: pactTomeInvocationRemembered };
    renderEldritchInvocations({ state });
    syncWarlockInvocationSelectionLimit();
    renderEldritchInvocations();
    applyInvocationCantripState(values);
    invocations.querySelectorAll("[data-feat-choice] select[id]").forEach(select => {
      if (typeof values[select.id] === "string") setMulticlassSelectValue(select, values[select.id]);
    });
    updateWarlockInvocationSummary();
  }
  const sorcerer = getMulticlassAppendixOwner("metamagic");
  const metamagic = document.getElementById(MULTICLASS_APPENDIX_OUTPUTS.metamagic);
  if (sorcerer && metamagic) {
    const values = window.getCharacterMulticlassOptions?.(sorcerer)?.values || {};
    metamagic.querySelectorAll("input[data-metamagic-name]").forEach(input => { input.checked = values[input.id] === true; });
    syncMetamagicSelectionLimit();
    updateMetamagicSummary();
  }
  markMulticlassAppendixControls("invocations");
  markMulticlassAppendixControls("metamagic");
}

function renderMulticlassFeatureContainer(entry, container) {
  const template = document.createElement("template");
  template.innerHTML = highlightSpellNamesInClassFeature(getClassFeatureHtmlBeforeLevel(classFeatures[entry.classId], entry.level + 1, entry.subclassId, entry.classId));
  const abilities = template.content.querySelector('[data-class-feature-panel="class"]');
  container.replaceChildren(abilities || document.createTextNode("無資料"));
  decorateClassFeatureText(container, entry.classId);
  // 屬性值提升（含傳奇恩惠）的專長格放在數值頁的隱藏收納處、頂層 ID（C5），這裡只畫戰鬥風格這類專長選單；屬性值提升段落只有文字。
  renderClassFeatChoices(entry.classId, spec => spec.type !== "level");
  renderMissionCantripChoices(container);
  // 升級額外戲法（C6）：這個職業的準備清單（選單本身不存，不標 data-multiclass-option）。
  renderLevelUpCantripChoice(entry.classId);
  // 自創子職的段落與玩家選；找不到的自創子職寫一句說明（照這個職業存的子職原值）。
  window.UserContent?.decorateSubclassFeatures?.(container, { classId: entry.classId, level: entry.level, subclassId: entry.rawSubclassId || "" });
  container.querySelectorAll("input[id], select[id], textarea[id]").forEach(control => markMulticlassOptionControl(control, entry.classId));
  mountClassOptionLists(container, entry.classId);
}

/** 依目前的兼職重畫各職業的容器並套回 options（updateClassFeature 的最後、讀檔的最後都會呼叫，重複呼叫沒關係）。 */
function renderMulticlassFeatureContainers() {
  const panel = document.getElementById("class-abilities-panel");
  const anchor = document.getElementById("classViewFeatures");
  const entries = getMulticlassFeatureEntries();
  const wanted = new Set(entries.map(entry => entry.classId));
  const starting = getStartingClassValue();
  detachClassOptionLists(Array.from(document.querySelectorAll(CLASS_OPTION_PANEL_SELECTOR)).filter(item => item.dataset.featureClass !== starting));
  document.querySelectorAll(".class-features-extra, .class-features-extra-high").forEach(node => {
    if (!wanted.has(node.dataset.classFeaturesClass)) node.remove();
  });
  entries.forEach(entry => {
    let container = getMulticlassFeatureContainer(entry.classId);
    if (!container) {
      if (!panel || !anchor || anchor.parentElement !== panel) return;
      container = document.createElement("div");
      container.className = "output class-features-extra";
      container.id = `classFeatures-${entry.classId}`;
      container.dataset.classFeaturesClass = entry.classId;
      container.hidden = true;
      const high = document.createElement("div");
      high.className = "output class-feature-high-output class-features-extra-high";
      high.dataset.classFeaturesClass = entry.classId;
      high.hidden = true;
      panel.insertBefore(container, anchor);
      panel.insertBefore(high, anchor);
    }
    renderMulticlassFeatureContainer(entry, container);
  });
  if (entries.length) {
    // 武器精通的選項（照武器熟練）要先列好才套得回選擇。
    renderClassPickChoices();
    entries.forEach(entry => applyMulticlassFeatureOptions(entry.classId));
    if (wanted.has("bard")) renderBardMagicalDiscoveryControls();
    syncMissionCantripChoices();
    syncClassPickChoices();
    window.updateWeaponMasteryBadges?.();
  }
  applyMulticlassAppendixOptions();
  syncClassOptionTabs();
  layoutCharacterFeatureTabs();
  if (!document.querySelector('.character-features-tabs [aria-selected="true"]')) selectCharacterFeatureTab("class");
}
window.renderMulticlassFeatureContainers = renderMulticlassFeatureContainers;

/**
 * 把一個兼職職業畫面上的選擇收進 __multiclass 那一筆的 options（玩家改了容器或附錄裡的控制項時）。
 * 合併式：只改這個職業容器與附錄裡有的控制項的鍵，其他鍵原樣保留——別處存在同一份 options 的值（數值頁的兼職德魯伊地貌
 * druid-land、C5 的兼職工具 multiclass-tool-<n>）、畫面上沒有的控制項（等級降低暫時拿掉的）；下拉存著的值不在選單裡
 * （例如武器暫時沒有熟練）時也保留。唯一例外是換了子職後別的子職的選項（職業選項的 ID）會拿掉。
 */
function captureMulticlassFeatureOptions(classId) {
  if (!classId || window.SHARE_MODE === true || autosaveSuspended) return false;
  const stored = window.getCharacterMulticlassOptions?.(classId);
  const values = { ...(stored?.values || {}) };
  getMulticlassOptionControls(classId).forEach(control => {
    if (control.type === "checkbox") {
      if (control.checked) values[control.id] = true;
      else delete values[control.id];
      return;
    }
    if (control.value) values[control.id] = control.value;
    else if (typeof values[control.id] !== "string" || Array.from(control.options || []).some(option => option.value === values[control.id])) delete values[control.id];
  });
  // 別的子職的選項（換了子職，畫面上已經沒有）不留著，同起始職業。
  const subclassId = window.getSelectedSubclassId?.(classId) || "";
  const { availability } = getClassOptionRules();
  Object.keys(values).forEach(id => {
    const requirement = availability.get(id);
    if (requirement?.subclass && requirement.subclass !== subclassId) delete values[id];
  });
  const lists = stored?.lists || {};
  const record = Object.keys(values).length || Object.keys(lists).length ? { values, lists } : null;
  if (!window.setCharacterMulticlassOptions?.(classId, record)) return false;
  if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
  return true;
}
window.captureMulticlassFeatureOptions = captureMulticlassFeatureOptions;

// ── 兼職職業的職業選項記憶（C3-a 定案 A6） ──
// 換掉或移除一個兼職時，它的職業選項和起始職業一樣記在這台裝置（class-option-memory.js，同一個職業共用一份紀錄），
// 之後再把同一個職業加入兼職（或改成起始職業）時自動還原。紀錄的格式同起始職業的 collectClassOptionSnapshot()：
// 控制項 ID → 值（ID 和起始職業相同）、subclass、職業特性戲法、魔法發現、書之魔契、自訂魔能祈喚與超魔法、選項庫；超魔法照名稱記在 lists.metamagic。
let classStaticControlIdCache = null;
function getClassStaticControlIds(classId) {
  const revision = window.getClassContentRevision?.() ?? 0;
  if (classStaticControlIdCache?.revision !== revision) classStaticControlIdCache = { revision, byClass: new Map() };
  if (!classStaticControlIdCache.byClass.has(classId)) {
    const template = document.createElement("template");
    template.innerHTML = hasClassFeatureHtml(classId) ? classFeatures[classId] : "";
    classStaticControlIdCache.byClass.set(classId, new Set(Array.from(template.content.querySelectorAll("input[id], select[id]"), control => control.id)));
  }
  return classStaticControlIdCache.byClass.get(classId);
}

// 記憶裡的這個 ID 是不是這個職業「特性」頁（或它的附錄）的控制項（起始職業的記憶還有工具、語言這些數值頁的欄位，兼職不收）。
function isMulticlassOptionKey(classId, id) {
  if (id === "druid-land") return classId === "druid";
  if (id.startsWith("language-extra-")) return getClassPicks(classId, 20, { kind: "language" }).some(({ pick }) => pick.fields.includes(id));
  // 兼職工具列的選擇（C5，sheet-proficiencies.js 的 syncClassToolRows）：和其他職業選項一樣記在這台裝置、加回時還原。
  if (/^multiclass-tool-[1-9]$/u.test(id)) return true;
  if (getClassStaticControlIds(classId).has(id)) return true;
  // 屬性值提升的專長格（feat-choice-<職業>-level-N）是頂層欄位（C5），不進 options。
  if (id.startsWith(`feat-choice-fighting-style-${classId}`)) return true;
  if (id.endsWith("-cantrip") && getClassOptionRules().availability.get(id.slice(0, -"-cantrip".length))?.className === classId) return true;
  if (classId === "warlock" && (isEldritchInvocationCheckboxId(id) || isInvocationCantripSelectId(id) || id.startsWith("feat-choice-lessons-"))) return true;
  return classId === "sorcerer" && id.startsWith("metamagic-option-");
}

function getMulticlassStateEntry(classId) {
  return (window.getCharacterMulticlassState?.()?.classes || []).find(entry => classId && entry.classId === classId) || null;
}

/** 這個兼職職業有沒有職業選項（「移除」確認視窗的文字用）：options 或以作品、能力 ID 為鍵的結構化選擇。 */
function hasMulticlassClassOptions(classId) {
  const entry = getMulticlassStateEntry(classId);
  if (!entry) return false;
  if (Object.keys(entry.options?.values || {}).some(id => id !== "druid-land") || Object.keys(entry.options?.lists || {}).length) return true;
  return Object.keys(window.SpellManagement?.collectClassFeatureCantrips?.() || {}).some(key => isClassFeatureCantripKey(classId, key)
    && window.SpellManagement.collectClassFeatureCantrips()[key])
    || (window.UserContent?.getClassOptionPicksFor?.(classId) || []).length > 0
    || Object.values(window.UserContent?.getClassLibraryPicksFor?.(classId) || {}).some(list => list.length > 0)
    || (classId === "bard" && getBardMagicalDiscoverySelection().some(item => item.spellId))
    || (classId === "warlock" && pactTomeInvocationRemembered);
}
window.hasMulticlassClassOptions = hasMulticlassClassOptions;

/**
 * 換掉或移除兼職前呼叫（multiclass-ui.js）：把這個職業的選擇記進這台裝置，再清掉頂層裡屬於它的結構化選擇（同起始職業離開職業時）。
 * 不能用記憶時（分享頁、讀檔中、瀏覽器沒有）只清掉。回傳有沒有記住。
 */
function rememberMulticlassClassOptions(classId) {
  const entry = getMulticlassStateEntry(classId);
  if (!entry) return false;
  let remembered = false;
  if (canUseClassOptionMemory()) {
    captureMulticlassFeatureOptions(classId);
    const current = getMulticlassStateEntry(classId) || entry;
    const values = { ...(current.options?.values || {}) };
    for (const select of getClassLanguageSelects(classId)) values[select.dataset.languageChoice] = select.value;
    const lists = { ...(current.options?.lists || {}) };
    if (current.subclassId) values.subclass = current.subclassId;
    const cantrips = window.SpellManagement?.collectClassFeatureCantrips?.() || {};
    Object.entries(cantrips).filter(([key]) => isClassFeatureCantripKey(classId, key)).forEach(([key, value]) => { values[key] = value; });
    if (classId === "bard") {
      captureBardMagicalDiscoverySelectionFromControls();
      Object.assign(values, getBardMagicalDiscoveryMemoryValues(getBardMagicalDiscoverySelection()));
    }
    if (classId === "warlock") {
      values["pact-tome-invocation"] = pactTomeInvocationRemembered;
      const tome = getPactTomeSpellSelection();
      lists["pact-tome-cantrips"] = tome.cantrips;
      lists["pact-tome-rituals"] = tome.rituals;
    }
    if (classId === "sorcerer") {
      // 起始職業的記憶照名稱記超魔法（lists.metamagic），兼職存的是勾選框 ID：換成名稱，兩邊互通。
      lists.metamagic = metamagicOptions.filter((option, index) => values[getMetamagicCheckboxId(index)] === true).map(option => option.name);
      metamagicOptions.forEach((option, index) => { delete values[getMetamagicCheckboxId(index)]; });
    }
    const userClassOptions = window.UserContent?.getClassOptionPicksFor?.(classId) || [];
    if (userClassOptions.length) lists["user-class-options"] = userClassOptions;
    Object.entries(window.UserContent?.getClassLibraryPicksFor?.(classId) || {}).forEach(([libraryId, picks]) => { lists[`option-library-${libraryId}`] = picks; });
    remembered = window.ClassOptionMemory.remember(classId, { level: Number.parseInt(current.level, 10) || 0, values, lists });
  }
  clearLeftClassOptionResidue(classId);
  return remembered;
}
window.rememberMulticlassClassOptions = rememberMulticlassClassOptions;

/**
 * 加入兼職（兼職視窗、數值頁下拉）時，這台裝置有記住這個職業的選擇：回傳要放進那一筆的 { subclassId?, options? }；沒有時 null。
 * 寫進角色之後再呼叫 restoreMulticlassStructuredOptions() 還原結構化的選擇。
 */
function getMulticlassClassOptionMemory(classId) {
  if (!canUseClassOptionMemory()) return null;
  const record = window.ClassOptionMemory.get(classId);
  if (!record) return null;
  const values = record.values || {};
  const optionValues = {};
  Object.entries(values).forEach(([id, value]) => {
    if (!isMulticlassOptionKey(classId, id)) return;
    if (value === true || (typeof value === "string" && value)) optionValues[id] = value;
  });
  if (classId === "sorcerer" && Array.isArray(record.lists?.metamagic)) {
    const names = new Set(record.lists.metamagic);
    metamagicOptions.forEach((option, index) => { if (names.has(option.name)) optionValues[getMetamagicCheckboxId(index)] = true; });
  }
  const patch = {};
  const rules = window.getClassRules?.(classId);
  if (typeof values.subclass === "string" && values.subclass && rules?.subclasses?.some(subclass => subclass.id === values.subclass)) patch.subclassId = values.subclass;
  if (Object.keys(optionValues).length) patch.options = { values: optionValues, lists: {} };
  return Object.keys(patch).length || hasStructuredClassOptionMemory(classId, record) ? patch : null;
}
window.getMulticlassClassOptionMemory = getMulticlassClassOptionMemory;

function hasStructuredClassOptionMemory(classId, record) {
  return Object.keys(record.values || {}).some(key => isClassFeatureCantripKey(classId, key) || key.startsWith("bard-magical-discovery-"))
    || Object.keys(record.lists || {}).some(key => key === "user-class-options" || key.startsWith("option-library-") || key.startsWith("pact-tome-"));
}

/** 加入兼職、寫進角色之後：還原記憶裡以能力或作品 ID 為鍵的選擇（職業特性戲法、魔法發現、書之魔契、自訂魔能祈喚與超魔法、選項庫）。 */
function restoreMulticlassStructuredOptions(classId) {
  if (!canUseClassOptionMemory() || !getMulticlassStateEntry(classId)) return false;
  const record = window.ClassOptionMemory.get(classId);
  if (!record) return false;
  const values = record.values || {};
  const lists = record.lists || {};
  const cantrips = Object.fromEntries(Object.entries(values).filter(([key, value]) => isClassFeatureCantripKey(classId, key) && typeof value === "string"));
  if (Object.keys(cantrips).length) applyClassFeatureCantrips(cantrips);
  if (classId === "bard" && Object.keys(values).some(key => key.startsWith("bard-magical-discovery-"))) {
    setBardMagicalDiscoverySelection(Array.from({ length: BARD_MAGICAL_DISCOVERY_SLOT_COUNT }, (_, index) => ({
      classValue: values[`bard-magical-discovery-${index + 1}-class`] || "",
      ring: values[`bard-magical-discovery-${index + 1}-ring`] || "",
      spellId: values[`bard-magical-discovery-${index + 1}-spell`] || ""
    })), { sync: false });
    renderBardMagicalDiscoveryControls();
  }
  if (classId === "warlock") {
    pactTomeInvocationRemembered = values["pact-tome-invocation"] === true;
    setPactTomeSpellSelection({ cantrips: lists["pact-tome-cantrips"] || [], rituals: lists["pact-tome-rituals"] || [] }, { sync: false });
  }
  if (Array.isArray(lists["user-class-options"]) && window.UserContent?.setClassOptionPicksFor) {
    window.UserContent.setClassOptionPicksFor(classId, lists["user-class-options"]);
    renderUserClassOptionViews();
  }
  const libraryLists = Object.fromEntries(Object.entries(lists).filter(([key, list]) => key.startsWith("option-library-user-ol-") && Array.isArray(list))
    .map(([key, list]) => [key.slice("option-library-".length), list]));
  if (Object.keys(libraryLists).length && window.UserContent?.setClassLibraryPicksFor) {
    window.UserContent.setClassLibraryPicksFor(classId, libraryLists);
    renderOptionLibraryViews();
  }
  // 祈喚、書之魔契與職業特性戲法改了：照 options 重畫一次，衍生的法術與專長跟著更新。
  renderMulticlassFeatureContainers();
  syncDerivedFeatRows();
  syncOriginAndSubclassDerivedSpellRows();
  updateSpellsByClassLevel();
  scheduleStructuralSaveAllFields();
  return true;
}
window.restoreMulticlassStructuredOptions = restoreMulticlassStructuredOptions;

// 玩家改了兼職職業的控制項：先照互斥規則（index.html 的 change 處理晚一步才做）再收進 options；
// 有些處理（祈喚的上限、書之魔契的視窗）在之後才改畫面，下一輪再收一次。
const pendingMulticlassCaptures = new Set();
function scheduleMulticlassFeatureCapture(classId) {
  if (!classId || pendingMulticlassCaptures.has(classId)) return;
  pendingMulticlassCaptures.add(classId);
  setTimeout(() => {
    pendingMulticlassCaptures.delete(classId);
    captureMulticlassFeatureOptions(classId);
  }, 0);
}
document.addEventListener("change", event => {
  const classId = event.target?.dataset?.multiclassOption;
  if (!classId) return;
  if (isClassOptionControl(event.target.id)) enforceClassOptionExclusivity(event.target.id);
  captureMulticlassFeatureOptions(classId);
  scheduleMulticlassFeatureCapture(classId);
});

// ===== 背景、種族的「正在看的」（兼職 C3 延伸，使用者 12-02）=====
// 角色能力視窗的「背景」「種族」頁籤照職業的做法：點快選只換查看的內容，不改角色；看的不是角色目前的背景／種族時，
// 內容畫成只有文字的版本（#backgroundViewFeatures／#raceViewFeatures，同 toClassViewText：沒有控制項、沒有 ID、(A)(B) 是文字），
// 角色目前的那一份照舊在 #backgroundFeatures／#raceFeatures（有控制項），只是收著。標題下一行右邊：角色還沒選時「選擇背景：〇〇」
// （直接設定、跳一句提示），已選、看的是另一個時「更換背景：〇〇」（先確認）；正在看的就是目前選項時，改成角色介紹入口。
// 換背景／種族照數值頁下拉那條路（committed change：背景選擇記憶、技能自動勾選、入口教學照常）。瀏覽中的選項只留在頁面記憶體。
const ORIGIN_VIEW_FIELDS = Object.freeze({
  background: Object.freeze({ label: "背景", panel: "background-features-section", output: "backgroundFeatures", view: "backgroundViewFeatures" }),
  race: Object.freeze({ label: "種族", panel: "race-features-section", output: "raceFeatures", view: "raceViewFeatures" })
});
const originViewIds = { background: "", race: "" };

// 提示與確認視窗只寫名稱，不帶來源標籤（「耕者(擴充)」寫「耕者」；自創作品在一般頁面本來就不帶「自創」）。
function getOriginPlainName(field, option) {
  const text = option?.text || "";
  const source = field === "background" ? window.getBackgroundSource?.(option?.value) : window.getRaceRules?.(option?.value)?.source;
  const label = source ? window.getContentSourceLabel?.(source) || "" : "";
  const suffix = label ? `(${label})` : "";
  return suffix && text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

function getOriginOption(field, value) {
  return value ? Array.from(document.getElementById(field)?.options || []).find(option => option.value === value) || null : null;
}

/** 「背景」「種族」頁正在看的值（沒在看別的時是角色目前的值）。 */
function getOriginViewValue(field) {
  const current = getFeatureCurrentValue(field);
  const viewed = originViewIds[field];
  return viewed && getOriginOption(field, viewed) ? viewed : current;
}
window.getOriginViewValue = getOriginViewValue;

function setOriginView(field, value) {
  originViewIds[field] = value || "";
  renderOriginView(field);
}

// 看別的背景、種族時的文字版內容（照角色卡畫法畫一份，再拿掉控制項與 ID）。
function buildOriginViewContent(field, value) {
  const scratch = document.createElement("div");
  if (field === "background") {
    if (typeof renderBackgroundFeatureInto !== "function") return null;
    renderBackgroundFeatureInto(scratch, value);
  } else {
    const html = typeof getRaceText === "function" ? getRaceText(value)?.html : "";
    if (!html) return null;
    // 自訂種族是玩家寫的文字：不把裡面的法術名稱變成連結（同角色卡的種族頁）。
    const userRace = window.UserContent?.isUserRaceId?.(value) === true;
    scratch.innerHTML = userRace ? html : highlightSpellNamesInClassFeature(html, { skipClickableNames: ["黑暗視覺"] });
    if (typeof enhanceRaceFeatureTables === "function") enhanceRaceFeatureTables(scratch);
  }
  return toClassViewText(scratch.innerHTML);
}

// 選擇或更換背景／種族：還沒選時直接設定並跳一句提示，已選時先確認（同數值頁下拉換值的那條路）。
async function chooseOriginFromView(field, value, trigger) {
  const config = ORIGIN_VIEW_FIELDS[field];
  const select = document.getElementById(field);
  const option = getOriginOption(field, value);
  if (!config || !select || select.disabled || !option || option.disabled || window.SHARE_MODE === true) return;
  const name = getOriginPlainName(field, option);
  const fromName = select.value ? getOriginPlainName(field, select.selectedOptions[0]) : "";
  if (fromName) {
    const message = field === "background"
      ? [
        `角色的背景會從${fromName}換成${name}。起源專長、技能熟練與工具熟練都會照${name}重新設定，${fromName}自動勾上的技能會取消勾選。`,
        `${fromName}的工具、魔法學徒法術等選擇會記在這台裝置上，之後換回${fromName}時會自動還原。`,
        `屬性值不會自動調整。如果已經照${fromName}分配了屬性加值，請改照${name}可以加的屬性重新分配。`
      ]
      : [
        `角色的種族會從${fromName}換成${name}。`,
        `速度、體型、感官、種族法術與種族特質都會照${name}重新計算。${fromName}的血統等選擇會保留在角色資料裡，之後換回${fromName}時會自動還原。`
      ];
    // 一段一行，段落之間空一行（.app-dialog__body p 是 pre-line；文案審過，第一句之後換段）。
    const confirmed = await window.AppDialog?.requestDecision({
      title: `把${config.label}換成${name}？`,
      message: message.join("\n\n"),
      cancelLabel: "取消",
      confirmLabel: `更換${config.label}`,
      trigger
    });
    if (!confirmed) return;
  }
  if (select.disabled || select.value === value || option.disabled) return;
  select.value = value;
  const change = new Event("change", { bubbles: true });
  change.dndCharacterSelectionCommitted = true;
  select.dispatchEvent(change);
  originViewIds[field] = "";
  renderOriginView(field);
  if (!fromName) window.AppDialog?.notify(`已將${config.label}設為${name}。`);
}

function createCharacterProfileHint(editor, { recommended, max }) {
  const hint = document.createElement("div");
  hint.id = "character-profile-hint";
  hint.className = "character-profile__hint";
  const count = document.createElement("span");
  count.className = "character-profile__count";
  hint.append(`建議字數 ${recommended} 字以內`, count);
  editor.setAttribute("aria-describedby", hint.id);

  // 原生 maxlength 依 UTF-16 計數。等輸入法組字完成，再只移除游標前多出的字，保留貼上位置後的原文。
  let accepted = editor.value;
  const update = () => {
    let used = characterProfileLength(editor.value);
    if (used > max) {
      const end = editor.selectionStart;
      const before = Array.from(editor.value.slice(0, end));
      const keep = before.length - (used - max);
      if (keep < 0) editor.value = accepted;
      else editor.setRangeText("", before.slice(0, keep).join("").length, end, "end");
      used = characterProfileLength(editor.value);
    }
    accepted = editor.value;
    count.textContent = `${used} / ${max}`;
    count.classList.toggle("is-over-recommended", used > recommended);
  };
  editor.addEventListener("input", event => { if (!event.isComposing) update(); });
  editor.addEventListener("compositionend", update);
  update();
  return hint;
}

// 兩個入口共用同一份角色介紹。只讀已儲存的欄位，編輯時另外開草稿，避免自動儲存收進未確認的文字。
function openCharacterProfile(field, trigger) {
  if (readingCharacterRules || browsingCharacterRules) return;
  const shared = window.SHARE_MODE === true;
  const owner = shared ? null : window.WorkspaceCharacters?.getActive()?.id;
  const story = document.getElementById("character-story");
  const appearance = document.getElementById("character-appearance");
  let current = field === "background" ? story : appearance;
  if (shared && !current.value.trim()) return;
  let draft = null;
  let saving = false;
  const name = document.createElement("div");
  name.className = "character-profile__name";
  name.textContent = window.TabletopMode?.getCharacterName?.() || "未命名角色";
  const content = document.createElement("div");
  content.className = "character-profile__content";
  content.tabIndex = 0;
  const heading = document.createElement("h3");
  heading.setAttribute("aria-live", "polite");
  const text = document.createElement("div");
  text.className = "character-profile__text";
  const actions = document.createElement("div");
  actions.className = "app-dialog__actions";
  const button = (label, action, primary = false) => {
    const control = document.createElement("button");
    control.type = "button";
    control.className = `app-dialog__button app-dialog__button--${primary ? "primary" : "secondary"}`;
    control.textContent = label;
    control.addEventListener("click", action);
    return control;
  };
  const background = button("故事與性格", () => read(story));
  const edit = shared ? null : button("修改", beginEdit);
  const looks = button("外貌", () => read(appearance));
  if (shared && story.value.trim() && appearance.value.trim()) actions.append(background, looks);
  function read(page) {
    current = page;
    draft = null;
    heading.textContent = current === story ? "背景故事與性格" : "外貌";
    text.textContent = current.value || "尚未填寫。按「修改」開始撰寫。";
    text.classList.toggle("is-empty", !current.value);
    background.setAttribute("aria-pressed", String(current === story));
    looks.setAttribute("aria-pressed", String(current === appearance));
    content.replaceChildren(heading, text);
    content.scrollTop = 0;
    if (edit && edit.parentElement !== actions) actions.replaceChildren(background, edit, looks);
  }
  function endEdit() {
    read(current);
    edit.focus();
  }
  function beginEdit() {
    draft = document.createElement("textarea");
    draft.dataset.stateTransient = "true";
    draft.setAttribute("aria-label", heading.textContent);
    draft.value = current.value;
    const note = createCharacterProfileHint(draft, CHARACTER_PROFILE_LIMITS[current.id]);
    const save = button("儲存", async () => {
      if (current.value === draft.value) return endEdit();
      if (owner !== window.WorkspaceCharacters?.getActive()?.id) {
        window.AppDialog.notify("角色已切換。請先複製草稿，再重新開啟角色介紹。", { tone: "error" });
        return;
      }
      saving = save.disabled = cancel.disabled = draft.readOnly = true;
      try {
        const result = await runCharacterTransaction(() => {
          current.value = draft.value;
          return { ok: true };
        });
        if (result.ok) endEdit();
        else window.AppDialog.notify("角色介紹未儲存，草稿已保留。請重試或先複製文字。", { tone: "error" });
      } finally {
        saving = false;
        if (draft) save.disabled = cancel.disabled = draft.readOnly = false;
      }
    }, true);
    const cancel = button("取消", endEdit);
    content.replaceChildren(heading, draft, note);
    actions.replaceChildren(save, cancel);
    draft.focus();
  }
  read(current);
  window.AppDialog.showContent({
    title: "角色介紹", headerNote: name, variant: "character-profile", content, trigger,
    allowNested: true, showActions: false, initialFocus: "content",
    confirmClose() {
      if (saving) return false;
      if (!draft || draft.value === current.value) return true;
      return window.AppDialog.requestDecision({
        title: "捨棄未儲存的修改？", message: "關閉後將保留上次儲存的內容。",
        cancelLabel: "繼續編輯", confirmLabel: "捨棄修改", intent: "danger", trigger: draft
      });
    }
  });
  // 保持 AppDialog 的固定操作列位置，讓儲存失敗等提示顯示在按鈕上方。
  if (actions.childElementCount) content.closest(".app-dialog__body").after(actions);
}

function renderOriginViewRow(field, panel, current, viewed) {
  const config = ORIGIN_VIEW_FIELDS[field];
  const title = panel.querySelector(`:scope > [data-feature-title="${field}"]`);
  let row = panel.querySelector(":scope > .class-view-row");
  const select = document.getElementById(field);
  const option = getOriginOption(field, viewed);
  // 分享時只能讀角色自己的介紹。即使未選背景或種族，對應分頁仍可閱讀收到的文字。
  const show = title && !readingCharacterRules && !browsingCharacterRules && (window.SHARE_MODE
    ? current === viewed && document.getElementById(field === "background" ? "character-story" : "character-appearance")?.value.trim()
    : !title.hidden && option && !option.disabled && !select?.disabled);
  if (!show) {
    row?.remove();
    title?.classList.remove("has-class-view-row");
    return;
  }
  if (!row) {
    row = document.createElement("div");
    row.className = "class-view-row";
    title.after(row);
  }
  let button;
  if (current === viewed) {
    // 存檔失敗還原角色會重畫這一列，保留原入口讓視窗關閉後焦點能回來。
    if (row.querySelector('[data-origin-view-action="profile"]')) return;
    button = createClassViewButton(field === "background" ? "背景故事與性格" : "外貌", { accent: true });
    button.dataset.originViewAction = "profile";
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => openCharacterProfile(field, button));
  } else {
    const plainName = getOriginPlainName(field, option);
    button = createClassViewButton(current ? `更換${config.label}：${plainName}` : `選擇${config.label}：${plainName}`, {
      accent: true,
      label: current ? `把角色的${config.label}換成${plainName}` : `選擇${plainName}作為角色的${config.label}`
    });
    button.dataset.originViewAction = current ? "change" : "choose";
    button.addEventListener("click", () => { void chooseOriginFromView(field, viewed, button); });
  }
  row.replaceChildren(Object.assign(document.createElement("span"), { className: "class-view-row__subclass" }), button);
  title.classList.add("has-class-view-row");
}

/** 依正在看的背景／種族重畫那一頁（不給 field 時兩頁都畫）。 */
function renderOriginView(field) {
  (field ? [field] : Object.keys(ORIGIN_VIEW_FIELDS)).forEach(key => {
    const config = ORIGIN_VIEW_FIELDS[key];
    const panel = document.getElementById(config.panel);
    const view = document.getElementById(config.view);
    if (!panel || !view) return;
    const current = getFeatureCurrentValue(key);
    // 選單裡已經沒有的值（其他分頁刪了作品）：回到角色目前的。
    if (originViewIds[key] && !getOriginOption(key, originViewIds[key])) originViewIds[key] = "";
    const viewed = getOriginViewValue(key);
    const other = Boolean(viewed) && (browsingCharacterRules || viewed !== current);
    panel.toggleAttribute("data-origin-view-other", other);
    view.replaceChildren(...(other ? [buildOriginViewContent(key, viewed)].filter(Boolean) : []));
    syncCharacterFeatureTitles();
    renderOriginViewRow(key, panel, current, viewed);
  });
  syncCharacterFeaturePicker();
}
window.renderOriginView = renderOriginView;

function syncCharacterFeatureTitles() {
  document.querySelectorAll("[data-feature-title]").forEach(title => {
    const field = title.dataset.featureTitle;
    // 「職業」「特性」兩頁的標題是正在看的職業（兼職 C3）；超魔、魔祈與掛職業的選項庫寫擁有它的職業（兼職 C3-a，
    // 例如兼職的術士）；沒有擁有者時照舊是起始職業。
    const viewing = field === "class" && title.closest("#class-creation-panel, #class-abilities-panel");
    const panel = field === "class" && !viewing ? title.closest(".character-feature-panel") : null;
    const ownerId = !panel ? ""
      : panel.id === "metamagic-options-section" ? getCharacterAppendixOwner("metamagic")
        : panel.id === "eldritch-invocations-section" ? getCharacterAppendixOwner("invocations")
          : panel.dataset.featureClass || "";
    const viewId = viewing ? getCharacterFeatureViewClass() : ownerId;
    // 「背景」「種族」頁的標題是正在看的背景／種族（兼職 C3 延伸）。
    const originField = field === "background" || field === "race";
    const option = viewing || viewId
      ? Array.from(document.getElementById("class")?.options || []).find(item => item.value && item.value === viewId) || null
      : originField ? getOriginOption(field, getOriginViewValue(field)) : readingCharacterRules ? null : document.getElementById(field)?.selectedOptions[0];
    const value = option?.value || "";
    const userWork = option?.parentElement?.dataset.userContentGroup === field
      || option?.dataset.missingRace === "true" || option?.dataset.missingBackground === "true";
    // 背景標題照選單文字，擴充背景保留「(擴充)」（快選列另外拿掉標籤）。
    const name = !value ? "" : option.text;
    title.hidden = !name;
    const english = userWork
      ? (field === "race" ? getRaceRules(value) : field === "background" ? getBackgroundRules(value) : getClassRules(value))?.nameEn || ""
      : (field === "background" && getBackgroundRules(value)?.nameEn) || value.charAt(0).toUpperCase() + value.slice(1);
    const titleKey = name && `${value}\n${name}\n${english}`;
    if (title.dataset.titleValue === titleKey) return;
    title.dataset.titleValue = titleKey;
    const subtitle = !english ? ""
      : `<span class="character-feature-title__en" lang="en">${escapeHtml(english)}</span>`;
    title.innerHTML = name
      ? `${field === "class" ? buildCharacterFeatureIcon(value, "character-feature-title__icon") : ""}<span class="character-feature-title__name">${escapeHtml(name)}</span>${subtitle}`
      : "";
  });
  syncClassContentVersion();
}

// 快選只供瀏覽。真正的角色選擇仍由表單還原，首次開啟視窗時再依最新選項建立按鈕。
let characterFeaturePickerReady = false;
function renderCharacterFeaturePicker() {
  if (!characterFeaturePickerReady) return;
  document.querySelectorAll("#character-features-picker [data-feature-picker]").forEach(group => {
    const field = group.dataset.featurePicker;
    const select = document.getElementById(field);
    if (!select) return;
    const button = option => {
      const value = escapeHtml(option.value);
      const icon = field === "class" ? buildCharacterFeatureIcon(option.value, "character-features-picker__icon") : "";
      const ownedDot = '<span class="character-features-picker__owned" aria-hidden="true" hidden></span>';
      return `<button type="button" class="character-features-picker__option" data-picker-value="${value}" aria-pressed="false" aria-label="${escapeHtml(option.text)}" tabindex="-1">${icon}<span class="character-features-picker__label">${escapeHtml(getCharacterFeaturePickerLabel(field, option))}</span>${ownedDot}</button>`;
    };
    // 自創作品放獨立一列；已選為兼職的職業仍可查閱，缺件不列。
    const options = Array.from(select.options).filter(option => option.value && (!option.disabled
      || (field === "class" && window.getClassRules?.(option.value))));
    const isUserRow = option => option.parentElement?.dataset.userContentGroup === field
      || ((field === "race" || field === "background") && option.parentElement?.tagName === "OPTGROUP");
    // 全名＋第一個字兩種寫法（量寬度後只顯示一種）；滑鼠提示與無障礙名稱一律是全名。
    const fullAndShort = (option, text) => button(option).replace(
      /<span class="character-features-picker__label">[^<]*<\/span>/u,
      `<span class="character-features-picker__label character-features-picker__label--full">${escapeHtml(text)}</span><span class="character-features-picker__label character-features-picker__label--short" aria-hidden="true">${escapeHtml(Array.from(text)[0] || "")}</span>`)
      .replace("<button ", `<button title="${escapeHtml(text)}" `);
    // 內建背景也保留全名與單字，視每格寬度切換。
    const builtIn = options.filter(option => !isUserRow(option))
      .map(option => field === "background" ? fullAndShort(option, getCharacterFeaturePickerLabel(field, option)) : button(option)).join("");
    const user = options.filter(isUserRow).map(option => fullAndShort(option, option.text)).join("");
    group.innerHTML = user ? `${builtIn}<div class="character-features-picker__user-row">${user}</div>` : builtIn;
    syncCharacterFeaturePickerUserLabels(group);
  });
}

// 自創作品另列。內建種族只顯示一字，左右各留約四分之一字寬，放不下才平分兩列。
// 背景較多時先平分列數，盡量保留全名，再依實際寬度判斷是否縮字。
function syncCharacterFeaturePickerBuiltInLabels(group) {
  const field = group?.dataset.featurePicker;
  if (field !== "background" && field !== "race") return;
  const buttons = Array.from(group.children).filter(node => node.matches?.(".character-features-picker__option"));
  if (!group.clientWidth || !buttons.length) return;
  if (field === "background") group.dataset.labelFit = "full";
  const fontSize = parseFloat(getComputedStyle(buttons[0]).fontSize);
  const count = buttons.length;
  const rows = field === "race"
    ? (group.clientWidth / count >= fontSize * 1.5 + 1 ? 1 : 2)
    : Math.ceil(count / Math.max(8, Math.floor(group.clientWidth / (fontSize * 3.5))));
  const columns = Math.ceil(count / rows);
  group.style.setProperty("--picker-columns", String(columns));
  buttons.forEach((button, index) => {
    button.classList.toggle("is-row-start", index % columns === 0);
    button.classList.toggle("is-next-row", index >= columns);
  });
  if (field === "race") return;
  const overflows = () => buttons.some(button => {
    const label = button.querySelector(".character-features-picker__label--full");
    if (!label) return false;
    const style = getComputedStyle(button);
    return label.scrollWidth > button.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 0.5;
  });
  if (!overflows()) return;
  group.dataset.labelFit = "small";
  if (overflows()) group.dataset.labelFit = "short";
}

// 快選末列的自創作品：按鈕平均撐滿整列，用撐開後的實際寬度判斷——每一格都放得下全名就寫全名，
// 有一格放不下時全部只寫第一個字；提示文字與無障礙名稱一律是全名（21.24 #13）。沒有自創種族時沒有這一列。
function syncCharacterFeaturePickerUserLabels(group) {
  syncCharacterFeaturePickerBuiltInLabels(group);
  const row = group?.querySelector(".character-features-picker__user-row");
  if (!row) return;
  row.classList.remove("is-short");
  if (!row.offsetParent) return;
  if (Array.from(row.children).some(button => button.scrollWidth > button.clientWidth + 1)) row.classList.add("is-short");
}

// 「特性」頁籤的職業頁籤列（MULTICLASS-PLAN 決定 10、11，兼職 C3-a）：開放兼職、角色擁有兩個以上職業時，在上排頁籤與等級列之間。
// 每格「職業名 職業等級」，平均分寬、沒有圖示、沒有「全部」；點了換的是「職業」「特性」兩頁共用的「正在看的職業」（同職業圖示）。
// 正在看角色沒有的職業時列照樣在、沒有一格選中。縮寫整列同一段：全名 → 兩字（getClassShortName medium）→ 一字（narrow），
// 一字還放不下時只有這一列左右滑（data-label-fit="scroll"）。只改畫面，不存檔、不分享，分享頁也能切換。
const CLASS_TAB_LABEL_FITS = Object.freeze(["full", "medium", "narrow"]);

function getClassTabLabels(classId) {
  const rules = window.getClassRules?.(classId);
  const name = rules?.name || classId;
  const chars = Array.from(name);
  // 縮寫表沒有的職業（私人內容包）：兩字取名稱前兩個字、一字取第一個字。
  return {
    full: name,
    medium: rules?.shortName?.medium || chars.slice(0, 2).join(""),
    narrow: rules?.shortName?.narrow || chars[0] || ""
  };
}

function getCharacterFeatureClassTabEntries() {
  // 資料查閱看的是整個職業，不列角色自己的職業與等級。
  if (browsingCharacterRules || window.isCharacterMulticlassEnabled?.() !== true) return [];
  const owned = getOwnedClassViewEntries();
  return owned.length >= 2 ? owned : [];
}

function renderCharacterFeatureClassTabs(group, entries) {
  const key = entries.map(entry => `${entry.classId}:${entry.levelBlank ? "-" : entry.level}:${entry.index}`).join("|");
  if (group.dataset.renderKey === key) return;
  group.dataset.renderKey = key;
  group.style.setProperty("--picker-columns", String(Math.max(1, entries.length)));
  group.replaceChildren(...entries.map(entry => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "character-features-picker__option character-features-class-tab";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", "false");
    button.tabIndex = -1;
    button.dataset.classTab = entry.classId;
    const labels = getClassTabLabels(entry.classId);
    CLASS_TAB_LABEL_FITS.forEach(fit => button.appendChild(Object.assign(document.createElement("span"), {
      className: `character-features-class-tab__name character-features-class-tab__name--${fit}`, textContent: labels[fit]
    })));
    button.appendChild(Object.assign(document.createElement("span"), {
      className: "character-features-class-tab__level", textContent: entry.levelBlank ? "–" : String(entry.level)
    }));
    button.querySelectorAll("span").forEach(span => span.setAttribute("aria-hidden", "true"));
    // 讀屏與滑鼠提示一律是全名：「德魯伊 5 級」，起始職業加「，起始職業」。
    const name = `${labels.full}${entry.levelBlank ? "" : ` ${entry.level} 級`}${entry.index === -1 ? "，起始職業" : ""}`;
    button.setAttribute("aria-label", name);
    button.title = name;
    return button;
  }));
}

// 量每一格放不放得下：整列同一段（有一格放不下就整列換下一段），一字還放不下才橫向滑。
function syncCharacterFeatureClassTabLabels(group) {
  if (!group || group.hidden) return;
  const buttons = Array.from(group.querySelectorAll("[data-class-tab]"));
  group.dataset.labelFit = "full";
  if (!group.offsetParent || !buttons.length) return;
  const overflows = () => buttons.some(button => button.scrollWidth > button.clientWidth + 1);
  for (const fit of CLASS_TAB_LABEL_FITS.slice(1)) {
    if (!overflows()) return;
    group.dataset.labelFit = fit;
  }
  if (overflows()) {
    group.dataset.labelFit = "scroll";
    scrollCharacterFeatureClassTabIntoView(group);
  }
}

// 橫向滑動時選中的格子捲進來（只捲這一列，不捲整個視窗）。
function scrollCharacterFeatureClassTabIntoView(group) {
  const selected = group?.querySelector('[data-class-tab][aria-selected="true"]');
  if (!selected || group.dataset.labelFit !== "scroll") return;
  const left = selected.offsetLeft - group.offsetLeft;
  if (left < group.scrollLeft) group.scrollLeft = left;
  else if (left + selected.offsetWidth > group.scrollLeft + group.clientWidth) group.scrollLeft = left + selected.offsetWidth - group.clientWidth;
}

function syncCharacterFeatureClassTabs(show) {
  const group = document.querySelector("#character-features-picker [data-feature-class-nav]");
  if (!group) return false;
  const entries = show ? getCharacterFeatureClassTabEntries() : [];
  group.hidden = entries.length < 2;
  if (group.hidden) return false;
  renderCharacterFeatureClassTabs(group, entries);
  const viewClass = getCharacterFeatureViewClass();
  const buttons = Array.from(group.querySelectorAll("[data-class-tab]"));
  const current = buttons.find(button => button.dataset.classTab === viewClass) || null;
  const focusTarget = buttons.includes(document.activeElement) ? document.activeElement : current || buttons[0];
  buttons.forEach(button => {
    button.setAttribute("aria-selected", String(button === current));
    button.tabIndex = button === focusTarget ? 0 : -1;
  });
  syncCharacterFeatureClassTabLabels(group);
  scrollCharacterFeatureClassTabIntoView(group);
  return true;
}

// 點職業頁籤：換正在看的職業（同職業圖示：收起高等級特性、關掉子職篩選），內容從頂端開始看（B3）。
function chooseCharacterFeatureClassTab(button) {
  const classId = button?.dataset.classTab || "";
  if (!classId || classId === getCharacterFeatureViewClass()) return;
  setClassView(classId);
  const body = document.querySelector(".character-features-tabs")?.closest(".app-dialog")?.querySelector(".app-dialog__body");
  if (body) body.scrollTop = 0;
  document.querySelector(`#character-features-picker [data-class-tab="${CSS.escape(classId)}"]`)?.focus({ preventScroll: true });
}

function syncCharacterFeaturePicker(tab = getSelectedCharacterFeatureTab()) {
  const picker = document.getElementById("character-features-picker");
  if (!picker) return;
  const activeField = CHARACTER_FEATURE_PICKER_FIELDS[tab] || "";
  const levelNav = picker.querySelector("[data-feature-level-nav]");
  const showLevelNav = tab === "class" && Boolean(levelNav);
  picker.hidden = !activeField && !showLevelNav;
  if (levelNav) levelNav.hidden = !showLevelNav;
  syncCharacterFeatureClassTabs(tab === "class" && !picker.hidden);
  if (showLevelNav) syncCharacterFeatureLevelNav();
  picker.querySelectorAll("[data-feature-picker]").forEach(group => {
    const select = document.getElementById(group.dataset.featurePicker);
    const buttons = Array.from(group.querySelectorAll("[data-picker-value]"));
    const isClass = group.dataset.featurePicker === "class";
    const selected = isClass ? getCharacterFeatureViewClass() : getOriginViewValue(group.dataset.featurePicker);
    const current = buttons.find(button => button.dataset.pickerValue === selected);
    // 角色擁有的職業：起始職業（index -1）與兼職分開標（使用者 12-02）。
    const owned = isClass ? new Map(getOwnedClassViewEntries().map(entry => [entry.classId, entry.index === -1 ? "starting" : "multiclass"])) : null;
    const multiclassOn = isClass && !readingCharacterRules && window.isCharacterMulticlassEnabled?.() === true;
    const focusTarget = buttons.includes(document.activeElement) ? document.activeElement : current || buttons[0];
    group.hidden = group.dataset.featurePicker !== activeField;
    if (!group.hidden) syncCharacterFeaturePickerUserLabels(group);
    group.title = select?.disabled && !isClass ? select.title : "";
    buttons.forEach(button => {
      button.setAttribute("aria-pressed", String(button === current));
      if (isClass) {
        // 職業圖示只換正在看的職業，不改角色：分享頁也可以點（C7）。角色擁有的職業右下角一個標記（B14、B15）：
        // 起始職業五角星、兼職圓點；讀屏接「（角色的起始職業）」「（角色的兼職）」（沒開兼職時「（角色的職業）」）。
        const option = Array.from(select?.options || []).find(item => item.value === button.dataset.pickerValue);
        const kind = owned.get(button.dataset.pickerValue) || "";
        const suffix = kind === "multiclass" ? "（角色的兼職）" : kind ? (multiclassOn ? "（角色的起始職業）" : "（角色的職業）") : "";
        button.disabled = !select;
        button.setAttribute("aria-label", `${option?.text || ""}${suffix}`);
        const dot = button.querySelector(".character-features-picker__owned");
        if (dot) {
          dot.hidden = !kind;
          if (kind) dot.dataset.ownedKind = kind;
          else delete dot.dataset.ownedKind;
        }
      } else {
        // 背景、種族的快選只換正在看的（兼職 C3 延伸）：分享頁也可以點。角色目前的那一個右下角一個圓點，
        // 讀屏接「（角色的背景）」「（角色的種族）」。
        const isCurrent = button.dataset.pickerValue === getFeatureCurrentValue(group.dataset.featurePicker);
        const option = getOriginOption(group.dataset.featurePicker, button.dataset.pickerValue);
        const fullName = option?.text || button.getAttribute("aria-label") || "";
        button.disabled = !select;
        button.setAttribute("aria-label", `${fullName}${isCurrent ? `（角色的${ORIGIN_VIEW_FIELDS[group.dataset.featurePicker]?.label || ""}）` : ""}`);
        const dot = button.querySelector(".character-features-picker__owned");
        if (dot) {
          dot.hidden = !isCurrent;
          if (isCurrent) dot.dataset.ownedKind = "current";
          else delete dot.dataset.ownedKind;
        }
      }
      button.tabIndex = button === focusTarget ? 0 : -1;
    });
  });
}

function chooseCharacterFeaturePickerOption(button) {
  const select = document.getElementById(button.closest("[data-feature-picker]")?.dataset.featurePicker || "");
  const value = button.dataset.pickerValue || "";
  // 職業圖示只換正在看的職業，不改角色（兼職 C3，使用者 12-02 第 6 點）；換職業走數值頁下拉或標題下的「更換職業」。
  if (select?.id === "class") {
    if (button.disabled || value === getCharacterFeatureViewClass()) return;
    setClassView(value);
    return;
  }
  // 背景、種族的快選也只換正在看的（兼職 C3 延伸，使用者 12-02）；換背景、種族走數值頁下拉或標題下的「選擇」「更換」。
  if (!select || button.disabled || !Object.hasOwn(ORIGIN_VIEW_FIELDS, select.id)) return;
  if (!getOriginOption(select.id, value) || value === getOriginViewValue(select.id)) return;
  setOriginView(select.id, value === getFeatureCurrentValue(select.id) ? "" : value);
}

// 「特性」頁籤的等級跳轉列：四個等級格（1–4、5–10、11–16、17–20）捲動目前顯示的特性內容，
// 「子職」格是篩選開關：開著時只列子職能力（data-subclass，含 SRD 版的子職標題段落），再按一次或按等級格就回到完整列表。
// 都只改畫面，不改資料、不存檔，分享模式也可用；關閉視窗或換職業時篩選關掉。
// 區段看建置加在能力段落上的 data-feature-level／data-subclass，不從標題文字反推等級；子職能力照等級算在等級格。
// 頁面上沒有段落的區段停用（等級未到、等級未到子職、沒選職業）；換版本、等級、子職後重新計算。
const CHARACTER_FEATURE_LEVEL_NAV_RANGES = Object.freeze({ "1-4": [1, 4], "5-10": [5, 10], "11-16": [11, 16], "17-20": [17, 20] });
// 點了某格後，捲動位置沒再變動前維持亮那一格（最後幾段捲不到頂端時，依位置會算成前一段）。
let characterFeatureLevelNavPinned = null;
let characterFeatureLevelNavFrame = 0;
let characterFeatureSubclassFilter = false;

function getCharacterFeatureLevelNavSections() {
  const srd = document.getElementById("classFeaturesSrd");
  const other = document.getElementById("class-abilities-panel")?.hasAttribute("data-class-view-other");
  const extra = other ? document.querySelector("#class-abilities-panel > .class-features-extra:not([hidden])") : null;
  const containers = srd && !srd.hidden ? [srd]
    : extra ? [extra, document.querySelector(`#class-abilities-panel > .class-features-extra-high[data-class-features-class="${CSS.escape(extra.dataset.classFeaturesClass)}"]`)]
      : other ? [document.getElementById("classViewFeatures")]
        : [document.getElementById("classFeatures"), document.getElementById("classFeaturesHigh")];
  return containers.filter(Boolean).flatMap(container => Array.from(container.querySelectorAll("section[data-feature-level]")));
}

function getCharacterFeatureLevelNavKey(section) {
  const level = Number(section.dataset.featureLevel);
  return Object.keys(CHARACTER_FEATURE_LEVEL_NAV_RANGES)
    .find(key => level >= CHARACTER_FEATURE_LEVEL_NAV_RANGES[key][0] && level <= CHARACTER_FEATURE_LEVEL_NAV_RANGES[key][1]) || "";
}

function getCharacterFeatureLevelNavBody() {
  const panel = document.getElementById("class-abilities-panel");
  return panel && !panel.hidden ? panel.closest(".app-dialog__body") : null;
}

function getCharacterFeatureLevelNavTop(body) {
  return body.getBoundingClientRect().top + parseFloat(getComputedStyle(body).paddingTop);
}

// 目前所在區段：捲動區頂端以上的最後一個段落；還沒捲到第一個段落時算第一段。
function getCurrentCharacterFeatureLevelNavKey(sections) {
  const body = getCharacterFeatureLevelNavBody();
  if (!body) return "";
  const rendered = sections.filter(section => section.getClientRects().length > 0);
  if (!rendered.length) return "";
  const pinned = characterFeatureLevelNavPinned;
  if (pinned && pinned.scrollTop === body.scrollTop && rendered.some(section => getCharacterFeatureLevelNavKey(section) === pinned.key)) return pinned.key;
  characterFeatureLevelNavPinned = null;
  const top = getCharacterFeatureLevelNavTop(body) + 2;
  let current = rendered[0];
  for (const section of rendered) {
    if (section.getBoundingClientRect().top > top) break;
    current = section;
  }
  return getCharacterFeatureLevelNavKey(current);
}

// 篩選用 CSS 隱藏非子職段落（見 css/sheet-equipment.css），重畫內容或換版本時不用重套。
function setCharacterFeatureSubclassFilter(active) {
  if (characterFeatureSubclassFilter === Boolean(active)) return;
  characterFeatureSubclassFilter = Boolean(active);
  const panel = document.getElementById("class-abilities-panel");
  if (panel) {
    panel.toggleAttribute("data-subclass-filter", characterFeatureSubclassFilter);
    panel.querySelectorAll(".class-view-divider").forEach(syncClassViewDivider);
  }
  characterFeatureLevelNavPinned = null;
  syncClassContentVersion();
  void renderClassSrdView();
}

function syncCharacterFeatureLevelNav() {
  const nav = document.querySelector("#character-features-picker [data-feature-level-nav]");
  if (!nav || nav.hidden) return;
  const sections = getCharacterFeatureLevelNavSections();
  const available = new Set(sections.map(getCharacterFeatureLevelNavKey));
  const hasSubclass = sections.some(section => section.hasAttribute("data-subclass"));
  if (hasSubclass) available.add("subclass");
  // 內容已畫好卻沒有子職段落（等級降到子職以下）才關掉篩選；SRD 版載入中還沒有段落時維持原狀。
  if (characterFeatureSubclassFilter && sections.length && !hasSubclass) return setCharacterFeatureSubclassFilter(false);
  const filtering = characterFeatureSubclassFilter && hasSubclass;
  const current = filtering ? "" : getCurrentCharacterFeatureLevelNavKey(sections);
  const buttons = Array.from(nav.querySelectorAll("[data-level-nav]"));
  buttons.forEach(button => {
    button.disabled = !available.has(button.dataset.levelNav);
    if (button.dataset.levelNav === "subclass") {
      button.setAttribute("aria-pressed", String(filtering));
      return;
    }
    if (button.dataset.levelNav === current) button.setAttribute("aria-current", "location");
    else button.removeAttribute("aria-current");
  });
  const enabled = buttons.filter(button => !button.disabled);
  const focusTarget = enabled.includes(document.activeElement) ? document.activeElement
    : enabled.find(button => button.dataset.levelNav === (filtering ? "subclass" : current)) || enabled[0];
  buttons.forEach(button => { button.tabIndex = button === focusTarget ? 0 : -1; });
}

function queueCharacterFeatureLevelNavSync() {
  if (characterFeatureLevelNavFrame) return;
  characterFeatureLevelNavFrame = requestAnimationFrame(() => {
    characterFeatureLevelNavFrame = 0;
    syncCharacterFeatureLevelNav();
  });
}

// 等級格：先關掉子職篩選，再捲到該區段第一個段落（子職能力照等級算）。焦點留在跳轉列。
function jumpToCharacterFeatureLevel(key) {
  const body = getCharacterFeatureLevelNavBody();
  if (characterFeatureSubclassFilter) setCharacterFeatureSubclassFilter(false);
  const target = getCharacterFeatureLevelNavSections().find(section => getCharacterFeatureLevelNavKey(section) === key);
  if (!body || !target) return;
  body.scrollTop = Math.max(0, body.scrollTop + target.getBoundingClientRect().top - getCharacterFeatureLevelNavTop(body));
  characterFeatureLevelNavPinned = { key, scrollTop: body.scrollTop };
  syncCharacterFeatureLevelNav();
}

// 「子職」格：切換篩選，內容變短或變長，都從頂端開始看。
function toggleCharacterFeatureSubclassFilter() {
  setCharacterFeatureSubclassFilter(!characterFeatureSubclassFilter);
  const body = getCharacterFeatureLevelNavBody();
  if (body) body.scrollTop = 0;
  syncCharacterFeatureLevelNav();
}

function bindCharacterFeaturePicker() {
  const picker = document.getElementById("character-features-picker");
  if (!picker) return;
  // 寬度改變（轉向、拉視窗）時重量全名放不放得下。
  let resizeFrame = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      picker.querySelectorAll("[data-feature-picker]").forEach(group => {
        if (!group.hidden) syncCharacterFeaturePickerUserLabels(group);
      });
      syncCharacterFeatureClassTabLabels(picker.querySelector("[data-feature-class-nav]"));
    });
  });
  picker.addEventListener("click", event => {
    const classTab = event.target.closest("[data-class-tab]");
    if (classTab) {
      chooseCharacterFeatureClassTab(classTab);
      return;
    }
    const levelButton = event.target.closest("[data-level-nav]");
    if (levelButton) {
      if (levelButton.disabled) return;
      if (levelButton.dataset.levelNav === "subclass") toggleCharacterFeatureSubclassFilter();
      else jumpToCharacterFeatureLevel(levelButton.dataset.levelNav);
      return;
    }
    const button = event.target.closest("[data-picker-value]");
    if (button) chooseCharacterFeaturePickerOption(button);
  });
  // 捲動事件不冒泡：在 document 以捕捉階段接角色能力視窗內容區的捲動。
  document.addEventListener("scroll", event => {
    const body = event.target;
    if (body instanceof Element && body.matches(".app-dialog__body") && body.contains(document.getElementById("class-abilities-panel"))) queueCharacterFeatureLevelNavSync();
  }, { capture: true, passive: true });
  picker.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.target.closest("[data-feature-picker], [data-feature-level-nav], [data-feature-class-nav]")?.querySelectorAll(".character-features-picker__option:not(:disabled):not([hidden])") || []);
    const current = buttons.indexOf(document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons.forEach((button, index) => { button.tabIndex = index === next ? 0 : -1; });
    buttons[next].focus({ preventScroll: true });
  });
  bindEventById("class", "change", () => setCharacterFeatureSubclassFilter(false));
  ["class", "background", "race"].forEach(id => bindEventById(id, "change", () => { syncCharacterFeaturePicker(); syncCharacterFeatureTitles(); }));
  // 角色的背景、種族換了（數值頁下拉、讀檔、選擇或更換）：正在看的跟著回到角色目前的。
  ["background", "race"].forEach(id => bindEventById(id, "change", () => { originViewIds[id] = ""; renderOriginView(id); }));
  syncCharacterFeaturePicker();
  syncCharacterFeatureTitles();
}

// The ability controls stay in the document; only their container moves.
function selectCharacterFeatureTab(tab) {
  const container = document.getElementById("character-features");
  if (!container) return;
  const buttons = getCharacterFeatureTabButtons();
  const selected = buttons.find(button => button.dataset.featureTab === tab && !button.hidden)
    || buttons.find(button => button.dataset.featureTab === "class");
  buttons.forEach(button => {
    const active = button === selected;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  container.querySelectorAll("[data-feature-panel]").forEach(panel => {
    const active = panel.dataset.featurePanel === selected.dataset.featureTab;
    panel.hidden = !active;
    panel.inert = !active;
  });
  syncCharacterFeaturePicker(selected.dataset.featureTab);
  syncCharacterFeatureTitles();
  // Hidden mounted controls have no usable tab-strip geometry. Opening the
  // dialog selects again after mounting, preserving visible tab scrolling.
  const tabs = selected.parentElement;
  if (tabs.closest("#character-features-modal")) {
    const tabRect = selected.getBoundingClientRect();
    const stripRect = tabs.getBoundingClientRect();
    if (tabRect.left < stripRect.left) tabs.scrollLeft += tabRect.left - stripRect.left;
    else if (tabRect.right > stripRect.right) tabs.scrollLeft += tabRect.right - stripRect.right;
  }
}

// 玩家切換角色能力分頁（點分頁按鈕、滑動換頁）：換頁後回到頂端，再通知 page-swipe.js 接手轉場。
function showCharacterFeatureTab(tab) {
  if (classViewHigh) {
    classViewHigh = false;
    renderClassView();
  }
  selectCharacterFeatureTab(tab);
  const body = document.querySelector(".character-features-tabs")?.closest(".app-dialog")?.querySelector(".app-dialog__body");
  if (body) body.scrollTop = 0;
  window.dispatchEvent(new CustomEvent("character-features-tabchange"));
}

// 「職業」頁籤特性表（網站版）的能力名稱：點了切到「特性」頁籤並捲到該能力。標記由建置加上（.class-feature-jump），
// 有能力 ID 的找 data-feature-id；「子職特性」找目前子職在該等級的第一個能力。特性頁只列到目前等級與目前子職，找不到時以 toast 說明。
function findClassFeatureJumpTarget(link) {
  // 看的是角色擁有的兼職職業時，「特性」頁是它自己的容器（有控制項、能力 ID 照原本的，C3-a）。
  const extra = link.closest("#classViewCreation") && !getClassViewContext().preview ? getMulticlassFeatureContainer(getCharacterFeatureViewClass()) : null;
  const other = Boolean(link.closest("#classViewCreation")) && !extra;
  const output = extra || document.getElementById(other ? "classViewFeatures" : "classFeatures");
  const attribute = other ? "viewFeatureId" : "featureId";
  const id = link.dataset.featureJump;
  const level = link.dataset.featureJumpLevel;
  return id
    ? Array.from(output.querySelectorAll("section")).find(section => section.dataset[attribute] === id) || null
    : output.querySelector(`section[data-feature-level="${Number(level)}"][data-subclass]`);
}

function jumpToClassFeature(link) {
  const target = findClassFeatureJumpTarget(link);
  if (!target && link.closest("#classViewCreation")) {
    // 看的是兼職的職業、還沒到那個等級：照那個職業的職業等級說明。
    const ctx = getClassViewContext();
    const level = Number(link.dataset.featureJumpLevel);
    if (ctx.owned) window.AppDialog?.notify(ctx.owned.level < level ? `${ctx.rules.name}等級 ${level} 才會在「特性」頁列出這項能力。` : "選擇子職後才會在「特性」頁列出子職特性。");
    return;
  }
  if (!target) {
    const level = Number(link.dataset.featureJumpLevel);
    // 角色等級（沒選職業時照等級欄，等級未填時 0）；兼職時改看那個職業頁的職業等級（C3）。
    const characterLevel = window.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 }) || 0;
    window.AppDialog?.notify(characterLevel > 0 && characterLevel < level
      ? `角色等級 ${level} 才會在「特性」頁列出這項能力。`
      : "選擇子職後才會在「特性」頁列出子職特性。");
    return;
  }
  if (characterFeatureSubclassFilter && !target.hasAttribute("data-subclass")) setCharacterFeatureSubclassFilter(false);
  showCharacterFeatureTab("class");
  focusCharacterFeatureSection(target);
}

function focusCharacterFeatureSection(target) {
  const body = target.closest(".app-dialog__body");
  if (body) {
    const offset = target.getBoundingClientRect().top - getCharacterFeatureLevelNavTop(body);
    body.scrollTop = Math.max(0, body.scrollTop + offset);
  }
  const heading = target.querySelector(":scope > h3, :scope > h4");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

function bindClassFeatureTableJumps() {
  ["classCreationInfo", "classCharacterTable", "classViewCreation"].forEach(id => bindClassFeatureTableJumpsIn(document.getElementById(id)));
}

function bindClassFeatureTableJumpsIn(creation) {
  if (!creation) return;
  const linkFrom = target => {
    const link = target instanceof Element ? target.closest(".class-feature-jump") : null;
    // 表格文字裡若另有法術或規則提示按鈕，交給它們自己處理。
    if (!link || target.closest(".spell-highlight-action, .feature-rule-tip, button")) return null;
    return link;
  };
  creation.addEventListener("click", event => {
    const link = linkFrom(event.target);
    if (link) jumpToClassFeature(link);
  });
  creation.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    const link = linkFrom(event.target);
    if (!link) return;
    event.preventDefault();
    jumpToClassFeature(link);
  });
}

// 讀取職業頁原有的完整附錄。選角頁沒有角色，不建立超魔法或魔能祈喚的勾選卡片。
function syncReferenceAppendices(rules) {
  for (const kind of Object.keys(MULTICLASS_APPENDIX_OUTPUTS)) {
    const appendix = rules?.appendix?.find(item => item.kind === kind);
    const panel = document.querySelector(`[data-feature-panel="${kind}"]`);
    const tab = document.querySelector(`[data-feature-tab="${kind}"]`);
    tab.hidden = !appendix;
    panel.classList.toggle("is-hidden", !appendix);
    if (!appendix) continue;
    panel.querySelectorAll(":scope > .selection-summary, :scope > details").forEach(item => { item.hidden = true; });
    let output = panel.querySelector(":scope > .reference-appendix");
    if (!output) {
      output = document.createElement("div");
      output.className = "output reference-appendix";
      panel.appendChild(output);
    }
    const template = document.createElement("template");
    template.innerHTML = classFeatures[rules.id];
    const section = template.content.querySelector(`[data-class-appendix="${kind}"]`);
    output.replaceChildren(toClassViewText(highlightSpellNamesInClassFeature(section?.outerHTML || "")));
    decorateClassFeatureText(output, rules.id);
  }
  // 查閱的子職有獨立頁籤的選項時，清單也從能力段落搬過去。
  detachClassOptionLists(Array.from(document.querySelectorAll(CLASS_OPTION_PANEL_SELECTOR)));
  if (rules) mountClassOptionLists(document.getElementById("classViewFeatures"), rules.id);
  syncClassOptionTabs();
  layoutCharacterFeatureTabs();
}

function syncCharacterFeatureTabs() {
  const nav = document.querySelector(".character-features-nav");
  if (!nav) return;
  const selected = getSelectedCharacterFeatureTab();
  if (!readingCharacterRules) {
    // 未達可選等級時仍顯示頁籤供查閱，勾選框由各自的可用性同步停用。
    nav.querySelector('[data-feature-tab="metamagic"]').hidden = !window.hasCharacterClass?.("sorcerer");
    nav.querySelector('[data-feature-tab="invocations"]').hidden = !window.hasCharacterClass?.("warlock");
    syncClassOptionTabs();
    syncOptionLibraryTabs();
  }
  layoutCharacterFeatureTabs();
  selectCharacterFeatureTab(selected);
}

// options.classId：要看的職業（數值頁兼職那一組的「兼職 ›」「等級 ›」）；不給時看起始職業，起始職業還沒選時留在上次看的（定案 A3）。
// options.browseOnly：角色卡的資料查閱。只留四個主要頁籤，關閉後還原角色自己的畫面。
function startBrowsingCharacterRules() {
  browsingCharacterRules = true;
  browsingHiddenTabs = getCharacterFeatureTabButtons()
    .filter(button => !CHARACTER_FEATURE_MAIN_TABS.includes(button.dataset.featureTab) && !button.hidden);
  browsingHiddenTabs.forEach(button => { button.hidden = true; });
  layoutCharacterFeatureTabs();
}

function stopBrowsingCharacterRules() {
  browsingCharacterRules = false;
  browsingHiddenTabs.forEach(button => { button.hidden = false; });
  browsingHiddenTabs = [];
  classViewId = getStartingClassValue();
  originViewIds.background = "";
  originViewIds.race = "";
  renderOriginView();
  renderClassView();
  syncCharacterFeatureTabs();
}

function openCharacterFeatures(tab = "class", trigger, options = {}) {
  const content = document.getElementById("character-features");
  const mount = document.getElementById("character-features-mount");
  const nav = document.querySelector(".character-features-nav");
  if (!content || !mount || !nav || !window.AppDialog) return false;
  if (!characterFeaturePickerReady) {
    characterFeaturePickerReady = true;
    renderCharacterFeaturePicker();
    if (readingCharacterRules) bindCharacterFeatureReader();
  }
  const browse = options.browseOnly === true && !readingCharacterRules && !content.closest("#character-features-modal");
  const reading = readingCharacterRules || browse;
  if (browse) browsingCharacterRules = true;
  classViewPreview = reading ? options.subclassId || "" : "";
  classContentVersion = "site";
  classViewId = options.classId || getStartingClassValue() || classViewId;
  classViewHigh = false;
  // 背景、種族每次打開都看角色目前的（兼職 C3 延伸）。
  originViewIds.background = reading ? options.background || "" : "";
  originViewIds.race = reading ? options.race || "" : "";
  renderOriginView();
  classViewOriginalTable = false;
  setCharacterFeatureSubclassFilter(false);
  renderClassView();
  if (!reading) syncManualFeatGuidance();
  syncCharacterFeatureTabs();
  if (browse) startBrowsingCharacterRules();
  selectCharacterFeatureTab(tab);
  if (!content.closest("#character-features-modal")) {
    const contextPopups = ["skillPopup", "beastPopup"].map(id => document.getElementById(id)).filter(Boolean);
    let removeAdditionalChoices = () => {};
    window.AppDialog.showContent({
      title: "角色能力",
      variant: "character-features",
      content,
      trigger,
      initialFocus: "content",
      allowNested: true,
      stackOnTrigger: reading,
      onEscape() {
        const visible = contextPopups.filter(popup => popup.style.display === "block");
        visible.forEach(popup => { popup.style.display = "none"; });
        return visible.length === 0;
      },
      onClose() {
        removeAdditionalChoices();
        setCharacterFeatureSubclassFilter(false);
        classViewPreview = "";
        content.prepend(nav);
        mount.appendChild(content);
        contextPopups.forEach(popup => {
          popup.style.display = "none";
          document.body.appendChild(popup);
        });
        if (browse) stopBrowsingCharacterRules();
        options.onClose?.();
      }
    });
    const modal = content.closest(".app-dialog");
    if (!reading) removeAdditionalChoices = createClassFeatureAdditionalChoices(content);
    modal.id = "character-features-modal";
    modal.querySelector(".app-dialog__actions").remove();
    const header = modal.querySelector(".app-dialog__header");
    header.querySelector("h2").classList.add("sr-only");
    header.insertBefore(nav, header.querySelector(".app-dialog__close"));
    header.querySelector(".app-dialog__close").setAttribute("aria-label", "關閉角色能力");
    // Keep reference popups interactive inside the modal's background lock.
    contextPopups.forEach(popup => {
      modal.appendChild(popup);
      popup.inert = false;
    });
  }
  selectCharacterFeatureTab(tab);
  nav.querySelector('.character-features-tabs [aria-selected="true"]')?.focus({ preventScroll: true });
  if (options.userFeatureId) {
    const container = tab === "race" ? document.getElementById("raceFeatures") : getClassFeatureContainer(classViewId);
    const section = container?.querySelector(`section[data-user-feature="${CSS.escape(options.userFeatureId)}"]`);
    if (section) focusCharacterFeatureSection(section);
  }
  return true;
}

// 角色能力視窗的入口教學（每張新角色卡一次）：玩家第一次選定職業、等級、背景或種族（四個任一個）時，
// 自動打開對應分頁；第一次關掉時用導覽遮罩亮起四個標題，告訴玩家點標題可以再打開。玩家先自己點標題打開過，就當作已經知道入口。
const FIELD_DETAILS_INTRO_SEEN_KEY = "dnd.fieldDetailsIntroSeen.v1";
const FIELD_DETAILS_INTRO_TABS = Object.freeze({ class: "creation", level: "class", background: "background", race: "race" });

function isFieldDetailsIntroSeen() {
  // 新建角色才有待提示標記。舊角色和沒有此設定的舊備份不重播。
  return window.dndStorage.getItem(FIELD_DETAILS_INTRO_SEEN_KEY) !== "0";
}

function markFieldDetailsIntroSeen() {
  if (!SHARE_MODE && !isFieldDetailsIntroSeen()) window.dndStorage.setItem(FIELD_DETAILS_INTRO_SEEN_KEY, "1");
}

function canStartFieldDetailsIntro() {
  return !SHARE_MODE && !autosaveSuspended && !autosaveClearing && !jsonImportInProgress && !isFieldDetailsIntroSeen()
    && !window.onboardingTour?.active && !document.querySelector(".app-dialog");
}

function maybeOpenFieldDetailsIntro(event) {
  const select = event.currentTarget;
  const tab = FIELD_DETAILS_INTRO_TABS[select?.id];
  // 只算玩家自己選的值（快速創角、匯入、讀檔不算）；改回「待選」也不算。
  if (!tab || !isCommittedCharacterSelectionChange(event) || !select.value || !canStartFieldDetailsIntro()) return;
  // 等這次選擇引起的其他視窗（例如職業選項記憶）先出現；有視窗開著就留到下次選擇。
  setTimeout(() => {
    if (!canStartFieldDetailsIntro() || !select.value) return;
    markFieldDetailsIntroSeen();
    openCharacterFeatures(tab, select, { onClose: () => setTimeout(showFieldDetailsReopenTip, 0) });
  }, 0);
}

function showFieldDetailsReopenTip() {
  // 數值頁最上面一框收合時先展開（只在畫面），亮的是平常那四個標題（職業、等級、背景、種族）。
  window.MulticlassUI?.revealOverview?.();
  void window.onboardingTour?.showTip?.({
    text: "點標題可以再次打開說明",
    // 只亮看得到的四個標題（兼職那一組的標題不算）。
    getTargets: () => Array.from(document.querySelectorAll("#tab-basic .mini-stat-label--features[data-character-features-tab]")).filter(label => label.getClientRects().length > 0),
    onTargetClick: label => openCharacterFeatures(label.dataset.characterFeaturesTab, label)
  });
}

function bindCharacterFeatureDialog() {
  const warningToggle = document.getElementById("character-choice-warning-toggle");
  warningToggle.addEventListener("click", () => {
    characterChoiceWarningsHidden = true;
    warningToggle.setAttribute("aria-expanded", "false");
    updateClassFeatureChoiceReminder();
    // 數值頁最上面一框收合時種族選單收著：焦點改到那一框的箭頭（就在「隱藏警告」下面）。
    const race = document.getElementById("race");
    (race?.getClientRects().length ? race : document.getElementById("basic-overview-toggle"))?.focus({ preventScroll: true });
  });
  document.querySelectorAll("[data-character-features-tab]").forEach(button => {
    button.addEventListener("click", () => {
      markFieldDetailsIntroSeen();
      openCharacterFeatures(button.dataset.characterFeaturesTab, button);
    });
  });
  bindCharacterFeatureReader();
}

function bindCharacterFeatureReader() {
  document.getElementById("character-features").addEventListener("click", event => {
    const button = event.target.closest("[data-open-feature-tab]");
    if (!button) return;
    showCharacterFeatureTab(button.dataset.openFeatureTab);
    document.querySelector('.character-features-tabs [aria-selected="true"]')?.focus({ preventScroll: true });
  });
  const nav = document.querySelector(".character-features-nav");
  nav.addEventListener("click", event => {
    const button = event.target.closest(".character-features-tabs [data-feature-tab]");
    if (!button) return;
    showCharacterFeatureTab(button.dataset.featureTab);
  });
  // 左右鍵依畫面順序走完兩排。
  nav.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = getCharacterFeatureTabButtons().filter(button => !button.hidden);
    const current = buttons.indexOf(document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].click();
    buttons[next].focus({ preventScroll: true });
  });
  bindClassFeatureTableJumps();
  bindCharacterFeaturePicker();
  syncCharacterFeatureTabs();
}

// 選項收合只包裝顯示層；原始職業文字與選項控制項保持原位。
const FEATURE_CHOICE_DISCLOSURE_STATE_KEY = "dnd.featureChoiceDisclosure.v1";
function initFeatureChoiceDisclosures() {
  let saved = {};
  try { saved = JSON.parse(window.dndStorage.getItem(FEATURE_CHOICE_DISCLOSURE_STATE_KEY) || "{}"); } catch (_error) {}
  const disclosures = Array.from(document.querySelectorAll("[data-feature-choice-disclosure]"));
  disclosures.forEach(details => {
    details.open = saved?.[details.dataset.featureChoiceDisclosure] !== false;
    details.addEventListener("toggle", () => {
      if (autosaveClearing) return;
      const state = Object.fromEntries(disclosures.map(item => [item.dataset.featureChoiceDisclosure, item.open]));
      window.dndStorage.setItem(FEATURE_CHOICE_DISCLOSURE_STATE_KEY, JSON.stringify(state));
    });
  });
}

const CLASS_FEATURE_TABLE_STATE_KEY = "dndchar_class_feature_table_state_v1";
const CLASS_CORE_CREATION_INFO_STATE_KEY = "dndchar_class_core_creation_info_state_v1";

const CLASS_FEATURE_PROMPT_DISABLED_KEY = "dnd.classFeaturePromptDisabled.v1";
// 大地結社地貌所屬的能力（等級 3 大地結社法術）在職業頁的段落。
const DRUID_LAND_FEATURE_SECTION = '#classFeatures section[data-feature-id="druid-circle-of-the-land-spells"]';
let classFeaturePromptTimer = null;

// classId：只列這個職業的段落（兼職 C3-a：「補齊職業選項」一次只補一個職業；那個職業的附錄頁籤也算它的）。
function getMissingClassFeatureChoiceSections(classId = getStartingClassValue()) {
  const missingSections = new Set();
  const container = getClassFeatureContainer(classId);
  const appendixIds = [["metamagic", "metamagic-options-section"], ["invocations", "eldritch-invocations-section"]]
    .filter(([kind]) => getCharacterAppendixOwner(kind) === classId).map(([, id]) => id);
  getClassFeatureChoiceIssues().forEach(issue => {
    let control = document.querySelector(issue.choiceSelector || issue.focusSelector || issue.selector);
    const featRow = control?.closest("#feats-area [data-feat-source]");
    if (featRow) control = document.getElementById(getFeatChoiceId(featRow.dataset.sourceKey));
    let section = control?.closest(`:is(${CLASS_FEATURE_CONTAINER_SELECTOR}) section[data-feature-level], ${CLASS_OPTION_PANEL_SELECTOR}, #metamagic-options-section, #eldritch-invocations-section, #druid-land-control`);
    // 地貌選單留在數值頁，提示改列出等級 3 大地結社法術區段並在其中連動選擇（只有起始職業的地貌）。
    if (section?.id === "druid-land-control") section = classId === getStartingClassValue() ? document.querySelector(DRUID_LAND_FEATURE_SECTION) || section : null;
    if (!section) return;
    if (section.id === "druid-land-control" || (section.matches(CLASS_OPTION_PANEL_SELECTOR) ? section.dataset.featureClass === classId : section.matches("section[data-feature-level]") ? container?.contains(section) : appendixIds.includes(section.id))) missingSections.add(section);
  });
  return missingSections;
}

// These fields edit the existing canonical controls. They carry no character
// state of their own, and resolve the source again after spell rows are rebuilt.
function appendClassFeatureLinkedSelect(container, links, { label: labelText, getSource, getOptions, showView = true, feat = false }) {
  const field = document.createElement("div");
  field.className = "class-feature-linked-field";
  const label = document.createElement("label");
  const select = document.createElement("select");
  select.id = `class-feature-linked-${container.dataset.classFeatureAdditional}-${links.length}`;
  select.dataset.stateTransient = "true";
  label.htmlFor = select.id;
  label.textContent = labelText;
  const controls = document.createElement("div");
  controls.className = "feat-choice-control";
  const view = document.createElement("button");
  view.type = "button";
  view.className = "feat-choice-view";
  view.textContent = "查看";
  view.setAttribute("aria-label", `查看${labelText}詳情`);
  view.addEventListener("click", () => {
    if (feat) return showFeatChoiceDetail(select, view);
    const spell = SpellCatalog.getSpell(getSource()?.value);
    if (spell) window.quickBuild?.openSpellDetail?.(spell, view);
  });
  select.addEventListener("change", () => {
    const source = getSource();
    if (!source || source.disabled) return;
    source.value = select.value;
    source.dispatchEvent(new Event("change", { bubbles: true }));
    scheduleSaveAllFields();
  });
  controls.append(select, view);
  field.append(label, controls);
  container.appendChild(field);
  links.push(() => {
    const source = getSource();
    const html = getOptions ? getOptions() : source?.innerHTML;
    if (typeof html === "string" && select.innerHTML !== html) select.innerHTML = html;
    select.value = source?.value || "";
    select.disabled = !source || source.disabled;
    if (feat) {
      view.disabled = !select.value;
      return;
    }
    // 來源存的是找不到的自創法術時，這個鏡像選單也顯示舊資料選項（來源的值不動）。
    if (source?.value && select.value !== source.value) keepMissingCustomSpellOption(select, source.value);
    view.hidden = !showView || labelText === "魔法學徒法表";
    view.disabled = !SpellCatalog.getSpell(select.value);
    markPreparedSpellOptions(select);
  });
}

function createClassFeatureAdditionalChoices(content) {
  const mounts = new Map();
  const refresh = () => {
    const desired = new Set();
    const add = (key, parent, fields, spellChoice = true) => {
      if (!parent || (spellChoice && window.SpellManagement?.isManual())) return;
      desired.add(key);
      let entry = mounts.get(key);
      if (entry && entry.mount.parentNode !== parent) {
        entry.mount.remove();
        mounts.delete(key);
        entry = null;
      }
      if (!entry) {
        const mount = document.createElement("div");
        mount.className = "class-feature-additional-choices";
        mount.dataset.classFeatureAdditional = key;
        parent.appendChild(mount);
        const links = [];
        fields.forEach(field => appendClassFeatureLinkedSelect(mount, links, field));
        entry = { mount, links };
        mounts.set(key, entry);
      }
      entry.links.forEach(sync => sync());
    };
    // 自創職業單選組的專長格與數值頁共用來源，切換選項後重新掛在該能力下方。
    content.querySelectorAll("input[data-user-option]:checked").forEach(input => {
      const getSource = () => document.getElementById(getFeatChoiceId(input.id));
      if (getSource()) add(input.id, input.closest("section[data-user-feature]"), [
        { label: "戰鬥風格專長", getSource, feat: true }
      ], false);
    });
    content.querySelectorAll("[data-feat-choice]").forEach(wrap => {
      const key = wrap.dataset.featChoice;
      const row = () => document.querySelector(`#feats-area [data-source-key="${key}"]`);
      if (isManualFeatManagementEnabled() || !isMagicInitiateFeatSelectedInRow(row())) return;
      add(key, wrap, [
        ["class", "魔法學徒法表"], ["cantrip1", "戲法 #1"], ["cantrip2", "戲法 #2"], ["level1", "一環法術"]
      ].map(([field, label]) => ({ label, getSource: () => getMagicInitiateSelect(row(), field) })));
    });
    getInvocationCantripSelects().forEach(source => {
      const checkbox = document.getElementById(source.dataset.checkboxId);
      if (!checkbox?.checked || checkbox.disabled || !content.contains(source)) return;
      add(source.id, source.closest(".feature-choice-card"), [{
        label: `${getInvocationCantripOption(source)?.name || "魔能祈喚"}：戲法 #${source.dataset.invocationCantripSlot}`,
        getSource: () => document.getElementById(source.id)
      }]);
    });
    getClassFeatureCantripChoices().forEach(({ checkboxId, sourceKey, spellClass, keys }) => {
        const checkbox = document.getElementById(checkboxId);
        if (!checkbox?.checked || !content.contains(checkbox)) return;
        add(sourceKey, checkbox.closest("section[data-feature-level]"), keys.map((key, index) => {
          const getSource = () => window.SpellManagement?.getClassFeatureCantripControl(key);
          return {
            label: `戲法 #${index + 1}`, getSource,
            getOptions: () => {
              const chosen = window.SpellManagement.collectClassFeatureCantrips();
              const others = new Set(keys.filter(other => other !== key).map(other => chosen[other]).filter(Boolean));
              return '<option value="">-- 請選擇戲法 --</option>' + spellOptionsHtml(getClassSpells(spellClass, "cantrips"), spell => others.has(spell.spellId));
            }
          };
        }));
      });
    // 能力自選法術（spellChoices，例如法師爐火純青、成名法術）：選單接在該能力段落，選擇存在 SpellManagement 的職業特性戲法。
    // 每個職業各自（兼職 C3-a），在那個職業的「特性」容器裡找段落；職業等級未填時 0。
    (window.getCharacterClassEntries?.(null, { blank: 0 }) || []).forEach(spellChoiceEntry => {
    const spellChoiceClass = spellChoiceEntry.classId;
    const spellChoiceRoot = getClassFeatureContainer(spellChoiceClass);
    (window.getClassSpellChoices?.(spellChoiceClass, spellChoiceEntry.level ?? 0) || []).forEach(choice => {
      if (choice.defaultCantrip && getClassCantripChoiceContext(choice).automatic) return;
      const section = spellChoiceRoot && content.contains(spellChoiceRoot) ? spellChoiceRoot.querySelector(`section[data-feature-id="${choice.featureId}"]`) : null;
      const keys = choice.slots.map(slot => slot.key);
      add(`class-${choice.featureId}`, section, choice.slots.map((slot, index) => {
        const sameRing = choice.slots.filter(other => other.ring === slot.ring);
        const getSource = () => window.SpellManagement?.getClassFeatureCantripControl(slot.key);
        return {
          label: choice.defaultCantrip ? `額外${window.getClassRules(spellChoiceClass).name}戲法`
            : `${getSpellLevelLabel(slot.ring)}${sameRing.length > 1 ? ` #${sameRing.indexOf(slot) + 1}` : ""}`,
          getSource,
          getOptions: () => {
            const chosen = window.SpellManagement.collectClassFeatureCantrips();
            const others = new Set(keys.filter(other => other !== slot.key).map(other => chosen[other]).filter(Boolean));
            const candidates = getClassSpellChoiceCandidates(spellChoiceClass, choice, slot.ring);
            const current = chosen[slot.key] || "";
            // 已選、但不再符合條件（例如從法術書移除）的法術照樣列出並標示，不悄悄清掉。
            const stale = current && !candidates.some(spell => spell.spellId === current) && SpellCatalog.getSpell(current)
              ? `<option value="${escapeHtml(current)}" data-keep-label="true">${escapeHtml(SpellCatalog.getDisplayName(current))}（不符合條件）</option>` : "";
            const placeholder = candidates.length ? (choice.defaultCantrip ? "-- 請選擇戲法 --" : "-- 請選擇法術 --")
              : choice.from === "spellbook" ? "-- 法術書沒有符合的法術 --" : "-- 沒有符合的法術 --";
            return `<option value="">${placeholder}</option>${stale}` + spellOptionsHtml(candidates, spell => others.has(spell.spellId));
          }
        };
      }));
    });
    });
    // 地貌不是法術選擇，手動管理法術時仍需選擇；選單本體留在數值頁職業欄。
    if (!document.getElementById("druid-land-control")?.classList.contains("is-hidden")) {
      add("druid-land", content.querySelector(DRUID_LAND_FEATURE_SECTION), [{
        label: "大地結社地貌", getSource: () => document.getElementById("druid-land"), showView: false
      }], false);
    }
    mounts.forEach((entry, key) => {
      if (!desired.has(key)) { entry.mount.remove(); mounts.delete(key); }
    });
    markPreparedSpellOptions(content);
  };
  // Document delegation runs after the canonical change handlers, including
  // exclusivity and derived spell updates. Keep completed fields in place.
  document.addEventListener("change", refresh);
  window.addEventListener("spellmanagementchange", refresh);
  refresh();
  return () => {
    document.removeEventListener("change", refresh);
    window.removeEventListener("spellmanagementchange", refresh);
    mounts.forEach(entry => entry.mount.remove());
  };
}

function scheduleClassFeatureChoicePrompt(event) {
  // Restores and quick-build imports dispatch synthetic changes. Only a player
  // changing the class/level selector should interrupt with this dialog.
  if ((!event.isTrusted && !event.dndCharacterSelectionCommitted) || autosaveSuspended || autosaveClearing) return;
  clearTimeout(classFeaturePromptTimer);
  const trigger = event.currentTarget;
  classFeaturePromptTimer = setTimeout(() => {
    classFeaturePromptTimer = null;
    // 與職業缺項提醒相同：職業、等級、背景與種族都選好才自動跳出。
    if (window.dndStorage.getItem(CLASS_FEATURE_PROMPT_DISABLED_KEY) === "true"
        || autosaveSuspended || autosaveClearing || document.querySelector(".app-dialog") || !isCharacterCoreSelectionComplete()) return;
    const missingSections = getMissingClassFeatureChoiceSections();
    if (missingSections.size) openClassFeatureChoicePrompt(missingSections, trigger);
  }, 120);
}

/**
 * 兼職的職業（C3-a，multiclass-ui.js 呼叫）：從待選選了職業、換職業、升等級、從兼職視窗加入後，那個職業有沒選的職業選項時跳「補齊職業選項」，
 * 只列那個職業的段落。條件同起始職業（玩家親自改的、沒有關掉自動跳、四項角色選擇都選好、沒有其他視窗）。
 */
function scheduleMulticlassFeatureChoicePrompt(classId, trigger) {
  if (!classId || window.SHARE_MODE === true || autosaveSuspended || autosaveClearing) return;
  clearTimeout(classFeaturePromptTimer);
  classFeaturePromptTimer = setTimeout(() => {
    classFeaturePromptTimer = null;
    if (window.dndStorage.getItem(CLASS_FEATURE_PROMPT_DISABLED_KEY) === "true"
        || autosaveSuspended || autosaveClearing || document.querySelector(".app-dialog") || !isCharacterCoreSelectionComplete()) return;
    const missingSections = getMissingClassFeatureChoiceSections(classId);
    if (missingSections.size) openClassFeatureChoicePrompt(missingSections, trigger?.isConnected ? trigger : null, classId);
  }, 120);
}
window.scheduleMulticlassFeatureChoicePrompt = scheduleMulticlassFeatureChoicePrompt;

function openClassFeatureChoicePrompt(missingSections, trigger, classId = getStartingClassValue()) {
  const output = getClassFeatureContainer(classId) || document.getElementById("classFeatures");
  const parent = output?.parentNode;
  if (!parent || !missingSections.size) return;
  // 兼職的容器平常 hidden（不是正在看的職業），借進視窗時打開、關掉時還原。
  const outputHidden = output.hidden;
  output.hidden = false;
  const nextSibling = output.nextSibling;
  const sections = Array.from(output.querySelectorAll("section[data-feature-level]"));
  const visibility = sections.map(section => ({ section, hidden: section.hidden, inert: section.inert }));
  sections.forEach(section => {
    section.hidden = !missingSections.has(section);
    section.inert = section.hidden;
  });
  const content = document.createElement("div");
  content.className = "class-feature-choices-content";
  content.appendChild(output);
  const moved = [];
  missingSections.forEach(section => {
    if (output.contains(section)) return;
    const marker = document.createComment("class feature choice location");
    section.before(marker);
    moved.push({ section, marker, hidden: section.hidden, inert: section.inert, role: section.getAttribute("role") });
    section.hidden = false;
    section.inert = false;
    section.removeAttribute("role");
    content.appendChild(section);
  });
  let removeAdditionalChoices = () => {};
  const contextPopups = ["skillPopup", "beastPopup"].map(id => document.getElementById(id)).filter(Boolean);
  // 角色有兩個以上職業時標題寫是哪個職業（起始職業也寫，UI 審查 S3）。
  const promptClassName = (window.getCharacterClassEntries?.() || []).length >= 2 ? window.getClassRules?.(classId)?.name || "" : "";
  window.AppDialog.showContent({
    title: promptClassName ? `補齊${promptClassName}的職業選項` : "補齊職業選項",
    variant: "class-feature-choices",
    content,
    trigger,
    initialFocus: "content",
    confirmLabel: "關閉",
    showCloseButton: false,
    dismissOnBackdrop: false,
    allowNested: true,
    onEscape() {
      const visible = contextPopups.filter(popup => popup.style.display === "block");
      visible.forEach(popup => { popup.style.display = "none"; });
      return visible.length === 0;
    },
    onClose() {
      removeAdditionalChoices();
      visibility.forEach(({ section, hidden, inert }) => {
        section.hidden = hidden;
        section.inert = inert;
      });
      parent.insertBefore(output, nextSibling?.parentNode === parent ? nextSibling : null);
      output.hidden = outputHidden;
      // 視窗開著時畫面可能換了正在看的職業：照目前的狀態重新決定兼職容器顯示哪一個。
      if (output.classList.contains("class-features-extra")) renderClassView();
      moved.forEach(({ section, marker, hidden, inert, role }) => {
        marker.replaceWith(section);
        section.hidden = hidden;
        section.inert = inert;
        if (role) section.setAttribute("role", role);
      });
      contextPopups.forEach(popup => {
        popup.style.display = "none";
        document.body.appendChild(popup);
      });
    }
  });
  const modal = content.closest(".app-dialog");
  modal.id = "class-feature-choices-modal";
  removeAdditionalChoices = createClassFeatureAdditionalChoices(content);
  const preference = document.createElement("label");
  preference.className = "class-feature-choices-preference";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.id = "class-feature-prompt-disabled";
  checkbox.dataset.stateTransient = "true";
  checkbox.checked = window.dndStorage.getItem(CLASS_FEATURE_PROMPT_DISABLED_KEY) === "true";
  checkbox.addEventListener("change", () => {
    if (checkbox.checked) window.dndStorage.setItem(CLASS_FEATURE_PROMPT_DISABLED_KEY, "true");
    else window.dndStorage.removeItem(CLASS_FEATURE_PROMPT_DISABLED_KEY);
  });
  preference.append(checkbox, "不要再自動跳出職業選項");
  modal.querySelector(".app-dialog__actions").prepend(preference);
  contextPopups.forEach(popup => {
    modal.appendChild(popup);
    popup.inert = false;
  });
}

function renderClassFeaturePanels(html, output, creationOutput) {
  const template = document.createElement("template");
  template.innerHTML = html;
  // 頁籤歸屬由職業 HTML（class-content.generated.js）的明確標記決定，不解析標題或改寫排版結構。
  const abilities = template.content.querySelector('[data-class-feature-panel="class"]');
  const creation = template.content.querySelector('[data-class-feature-panel="creation"]');
  output.replaceChildren(abilities || document.createTextNode("無資料"));
  creationOutput.replaceChildren(creation || document.createTextNode("無資料"));
}

const CLASS_CONTENT_VERSION_PANELS = Object.freeze([
  Object.freeze({ panel: "creation", srdId: "classCreationSrd" }),
  Object.freeze({ panel: "class", srdId: "classFeaturesSrd" }),
  Object.freeze({ panel: "metamagic", srdId: "metamagicSrd", appendix: true }),
  Object.freeze({ panel: "invocations", srdId: "invocationsSrd", appendix: true })
]);
// 有獨立頁籤的職業選項跟著角色增減，對照文字是該能力的 options（privateFeatureReferences）。
function getClassContentVersionPanels() {
  return [...CLASS_CONTENT_VERSION_PANELS, ...Array.from(document.querySelectorAll(CLASS_OPTION_PANEL_SELECTOR), panel => ({
    panel: panel.dataset.featurePanel, srdId: `${panel.id}-srd`, optionOwner: panel.dataset.featureClass, optionFeature: panel.dataset.classOptionFeature
  }))];
}

function getClassOptionReference(classId, featureId) {
  return (typeof privateFeatureReferences !== "undefined" && privateFeatureReferences[classId]?.[featureId]?.options) || null;
}
let classContentVersion = "site";
let classContentVersionClass = "";
let classSrdRenderToken = 0;
let classSrdPromise = null;

function hasClassSrdText(className) {
  return typeof classSrdClasses !== "undefined" && Array.isArray(classSrdClasses) && classSrdClasses.includes(className);
}

function loadClassSrdData() {
  if (globalThis.classSrdText) return Promise.resolve(globalThis.classSrdText);
  classSrdPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = typeof classSrdFile === "string" ? classSrdFile : "class-srd.generated.js";
    script.onload = () => globalThis.classSrdText ? resolve(globalThis.classSrdText) : reject(new Error("SRD 版資料格式不符"));
    script.onerror = () => {
      script.remove();
      reject(new Error("SRD 版資料載入失敗"));
    };
    document.head.appendChild(script);
  }).catch(error => {
    classSrdPromise = null;
    throw error;
  });
  return classSrdPromise;
}

// 只有子職預覽列到滿級，已擁有職業的主職仍沿用目前閱讀範圍。
function getClassReadingContext() {
  const ctx = getClassViewContext();
  if (!ctx.preview && classViewHigh) ctx.maxLevel = Infinity;
  return ctx;
}

function getClassReferenceVersions(ctx) {
  const subclass = ctx.rules?.subclasses.find(item => item.id === ctx.subclassId);
  if (hasClassSrdText(ctx.classId) && (!characterFeatureSubclassFilter || subclass?.hasSrd)) return ["srd", "en"];
  const refs = typeof privateFeatureReferences !== "undefined" && privateFeatureReferences[ctx.classId];
  if (!refs) return [];
  // 無標題補充段落不在規則清單中，新包以等級、子職配對，舊包仍可依能力 ID 查找。
  const texts = Object.entries(refs).filter(([id, item]) => {
    const owner = item.level == null
      ? (subclass?.features.some(feature => feature.id === id) ? subclass : ctx.rules)
      : item.subclassId ? subclass : ctx.rules;
    if (!owner || (owner !== subclass && characterFeatureSubclassFilter)) return false;
    const limit = owner === subclass && ctx.preview ? Infinity : ctx.maxLevel;
    return item.level == null ? owner.features.some(feature => feature.id === id && feature.level <= limit)
      : item.subclassId === (owner === subclass ? ctx.subclassId : "") && item.level <= limit;
  }).flatMap(([, item]) => [item, item.intro]);
  return ["srd", "en"].filter(version => texts.some(item => item?.[version === "en" ? "referenceEn" : "reference"]?.body?.trim()));
}

function createClassContentVersionSwitch(versions) {
  const tabs = document.createElement("span");
  tabs.className = "spell-version__tabs class-version-switch";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "職業文字版本");
  tabs.dataset.pageSwipe = "off";
  tabs.dataset.versions = versions.join(" ");
  const labels = { site: "網站版", srd: "譯文", en: "原文" };
  for (const version of ["site", ...versions]) {
    if (version !== "site") {
      const separator = document.createElement("span");
      separator.setAttribute("aria-hidden", "true");
      separator.textContent = "｜";
      tabs.appendChild(separator);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "spell-version__tab";
    button.dataset.spellVersion = version;
    button.textContent = labels[version];
    button.addEventListener("click", () => setClassContentVersion(version));
    tabs.appendChild(button);
  }
  return tabs;
}

// 共用版本偏好，但只在各頁有該語言時套用。切回可讀的頁面即恢復，網站版的表單始終留在 DOM。
function syncClassContentVersion() {
  const ctx = getClassReadingContext();
  if (ctx.classId !== classContentVersionClass) classContentVersion = "site";
  classContentVersionClass = ctx.classId;
  getClassContentVersionPanels().forEach(({ panel, srdId, appendix, optionOwner, optionFeature }) => {
    const output = document.getElementById(srdId);
    const container = output?.closest(".character-feature-panel");
    const title = container?.querySelector(':scope > [data-feature-title="class"]');
    if (!title) return;
    const owner = appendix ? getCharacterAppendixOwner(panel) || getStartingClassValue() : ctx.classId;
    const versions = title.hidden ? [] : panel === "class" ? getClassReferenceVersions(ctx)
      : optionFeature ? ["srd", "en"].filter(version => getClassOptionReference(optionOwner, optionFeature)?.[version === "en" ? "referenceEn" : "reference"])
      : hasClassSrdText(owner) ? ["srd", "en"] : [];
    let tabs = title.querySelector(".class-version-switch");
    if (tabs?.dataset.versions !== versions.join(" ")) {
      tabs?.remove();
      tabs = versions.length ? createClassContentVersionSwitch(versions) : null;
      if (tabs) title.appendChild(tabs);
    }
    const version = versions.includes(classContentVersion) ? classContentVersion : "site";
    tabs?.querySelectorAll("[data-spell-version]").forEach(button => {
      const active = button.dataset.spellVersion === version;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    output.hidden = version === "site";
    if (output.hidden) delete container.dataset.contentVersion;
    else container.dataset.contentVersion = version;
  });
}

function setClassContentVersion(version) {
  const anchor = getClassReadingAnchor();
  classContentVersion = version;
  characterFeatureLevelNavPinned = null;
  syncClassContentVersion();
  void renderClassSrdView(anchor);
}

// 相同能力優先依 ID 對位；沒有 ID 的 SRD 條目依等級、是否為子職及同級次序對位。
function getClassReadingAnchor() {
  const body = getCharacterFeatureLevelNavBody();
  if (!body?.scrollTop) return null;
  const top = getCharacterFeatureLevelNavTop(body);
  const sections = getCharacterFeatureLevelNavSections().filter(section => section.getClientRects().length);
  const origin = sections.filter(section => section.getBoundingClientRect().top <= top + 2).pop();
  if (!origin) return null;
  const matches = section => section.dataset.featureLevel === origin.dataset.featureLevel && section.dataset.subclass === origin.dataset.subclass;
  return {
    id: origin.dataset.featureId || origin.dataset.viewFeatureId, matches,
    index: sections.filter(matches).indexOf(origin), offset: top - origin.getBoundingClientRect().top
  };
}

function restoreClassReadingAnchor(anchor) {
  const body = getCharacterFeatureLevelNavBody();
  if (!anchor || !body) return;
  const matching = getCharacterFeatureLevelNavSections().filter(anchor.matches);
  const target = (anchor.id && matching.find(section => (section.dataset.featureId || section.dataset.viewFeatureId) === anchor.id))
    || matching[Math.min(anchor.index, matching.length - 1)];
  if (target) body.scrollTop += target.getBoundingClientRect().top - getCharacterFeatureLevelNavTop(body)
    + Math.min(anchor.offset, target.offsetHeight - 1);
}

// 同一職業可混用公開與私人資料。保留網站版的段落順序與等級，缺少指定語言時逐段退回可讀文字。
function renderPrivateClassReference(ctx, sub) {
  const content = getClassViewFeatureSections(ctx, 0, ctx.maxLevel);
  const list = content?.querySelector(".class-feature-content") || document.createElement("div");
  list.querySelectorAll(":scope > section").forEach(section => {
    if (!section.hasAttribute("data-feature-level") || section.hasAttribute("data-subclass") !== sub) section.remove();
  });
  const refs = (typeof privateFeatureReferences !== "undefined" && privateFeatureReferences[ctx.classId]) || {};
  const sections = Array.from(list.querySelectorAll(":scope > section[data-feature-level]"));
  const first = sections.find(section => refs[section.dataset.viewFeatureId]?.intro);
  const key = classContentVersion === "en" ? "referenceEn" : "reference";
  const anyReference = sections.some(section => refs[section.dataset.viewFeatureId]);
  for (const section of sections) {
    const intro = section.classList.contains("class-subclass-intro");
    const reference = intro ? refs[first?.dataset.viewFeatureId]?.intro : refs[section.dataset.viewFeatureId];
    const heading = section.querySelector(":scope > h3");
    const title = intro ? ctx.rules.subclasses.find(item => item.id === ctx.subclassId)?.name : heading?.firstChild?.textContent;
    const text = document.createDocumentFragment();
    if (appendClassReference(text, reference, key, title, intro ? null : heading)) {
      // 選項清單的對照文字：有自己頁籤時只留前往的按鈕，否則接在這項能力後面。
      if (!intro && reference.options) {
        const feature = getClassOptionTabFeature(ctx.classId, section.dataset.viewFeatureId);
        if (feature && getClassOptionPanel(feature.id)) text.append(createClassOptionTabLink(feature));
        else appendClassReference(text, reference.options, key);
      }
      section.replaceChildren(...(heading ? [heading] : []), text);
    } else if (anyReference || section === sections[0]) {
      const note = document.createElement("p");
      note.className = "spell-note-muted";
      note.textContent = !anyReference && sub ? "此子職僅提供網站版。" : "此段未提供對照，以下顯示網站版。";
      if (heading) heading.after(note);
      else section.prepend(note);
    }
  }
  return list;
}

function combineClassReference(ctx, srd) {
  const list = srd || renderPrivateClassReference(ctx, false);
  if (ctx.subclassId && !list.querySelector("section[data-subclass]")) {
    const sub = renderPrivateClassReference(ctx, true);
    list.append(...sub.children);
  }
  // SRD 來源先列完職業才列子職，與網站版一致按等級穿插，同級內仍保持原順序。
  list.append(...Array.from(list.children).sort((a, b) => Number(a.dataset.featureLevel) - Number(b.dataset.featureLevel)));
  return list;
}

async function renderClassSrdView(anchor) {
  const token = ++classSrdRenderToken;
  const ctx = getClassReadingContext();
  const containers = getClassContentVersionPanels().map(({ panel, srdId, appendix, optionOwner, optionFeature }) => ({
    panel, element: document.getElementById(srdId), optionFeature,
    owner: optionOwner || (appendix ? getCharacterAppendixOwner(panel) || getStartingClassValue() : ctx.classId)
  })).filter(({ element }) => element && !element.hidden);
  if (!containers.length) {
    restoreClassReadingAnchor(anchor);
    syncCharacterFeatureLevelNav();
    return;
  }
  const note = text => Object.assign(document.createElement("p"), { className: "spell-note-muted", textContent: text });
  if (!globalThis.classSrdText && containers.some(item => hasClassSrdText(item.owner))) {
    containers.forEach(({ element }) => element.replaceChildren(note("載入中…")));
    await loadClassSrdData().catch(() => null);
    if (token !== classSrdRenderToken) return;
  }
  const english = classContentVersion === "en";
  const data = english ? globalThis.classSrdTextEn : globalThis.classSrdText;
  const templates = new Map();
  containers.forEach(({ panel, owner, element, optionFeature }) => {
    if (optionFeature) {
      element.replaceChildren();
      appendClassReference(element, getClassOptionReference(owner, optionFeature), english ? "referenceEn" : "reference");
      return;
    }
    if (!templates.has(owner) && hasClassSrdText(owner) && data && Object.hasOwn(data, owner)) {
      const template = document.createElement("template");
      const same = owner === ctx.classId;
      const subclass = same ? ctx.subclassId : window.getSelectedSubclassId?.(owner) || "";
      const max = same ? ctx.maxLevel : window.getCharacterClassLevel?.(owner, null, { blank: 0 }) || Infinity;
      const preview = same && ctx.preview;
      template.innerHTML = getClassFeatureHtmlBeforeLevel(data[owner], preview ? Infinity : max + 1, subclass, owner, classContentVersion);
      if (preview) template.content.querySelectorAll("section[data-feature-level]:not([data-subclass])").forEach(section => {
        if (Number(section.dataset.featureLevel) > max) section.remove();
      });
      template.content.querySelectorAll("span.skill-tip").forEach(tip => tip.replaceWith(createFeatureRuleTip(tip.dataset.skill, tip.textContent)));
      templates.set(owner, template);
    }
    const srd = templates.get(owner)?.content.querySelector(`[data-class-feature-panel="${panel}"]`);
    const content = panel === "class" ? combineClassReference(ctx, srd) : srd;
    element.replaceChildren();
    if (!srd && hasClassSrdText(owner)) element.appendChild(note("SRD 載入失敗，請檢查網路連線後重試。"));
    if (content) element.appendChild(content);
    if (srd && !(panel === "class" && characterFeatureSubclassFilter && !srd.querySelector(".class-srd-subclass"))) {
      const mixed = [
        srd.querySelector(".class-feature-tagline") && (english ? "Introduction" : "介紹"),
        srd.querySelector(".class-phb-spells") && (english ? "Additional Spells" : "法術表補充"),
        srd.querySelector(".class-phb-sidebar") && (english ? "Sidebar" : "側欄"),
        srd.querySelector(".class-phb-note") && (english ? "Added Notes" : "補充說明")
      ].filter(Boolean).join(english ? " and " : "及");
      const attribution = mixed
        ? (english ? `${mixed}: PHB 2024 · Rules: SRD 5.2.1 (CC BY 4.0)` : `${mixed}譯自 PHB 2024，規則譯自 SRD 5.2.1（CC BY 4.0）`)
        : (english ? "SRD 5.2.1 (CC BY 4.0)" : "譯自 SRD 5.2.1（CC BY 4.0）");
      element.appendChild(Object.assign(document.createElement("p"), {
        className: "spell-version__attribution", textContent: attribution
      }));
    }
  });
  restoreClassReadingAnchor(anchor);
  syncCharacterFeatureLevelNav();
}

// 只處理已篩選的副本，保留網站版的表單與查閱版的核心表格、子職標題及各級能力。
function applyPrivateClassDescriptions(root, classId, subclassId, version) {
  const entry = typeof privateClassDescriptions !== "undefined" && privateClassDescriptions[classId];
  if (!entry) return;
  const key = version === "en" ? "referenceEn" : "reference";
  const creation = root.querySelector(".class-creation-content");
  if (creation && entry[key]) {
    creation.querySelector(".class-feature-tagline")?.remove();
    creation.querySelector(".class-flavor-quote")?.remove();
    creation.insertAdjacentHTML("afterbegin", entry[key]);
  }
  if (creation && version !== "site" && entry.spellListAdditions?.[key]) {
    creation.insertAdjacentHTML("beforeend", entry.spellListAdditions[key]);
  }
  // 網站版的附錄補充已在建置時併入小節內文，查閱版另以側欄標示。
  if (version !== "site") for (const note of entry.appendixNotes || []) {
    if (!note[key]) continue;
    const headings = Array.from(root.querySelectorAll(".class-srd-appendix .class-srd-subheading"));
    const index = headings.findIndex(heading => heading.textContent.trim() === note.heading[key]);
    if (index < 0) continue;
    if (headings[index + 1]) headings[index + 1].insertAdjacentHTML("beforebegin", note[key]);
    else headings[index].parentElement.insertAdjacentHTML("beforeend", note[key]);
  }
  const sidebar = entry.sidebar;
  if (version !== "site" && !characterFeatureSubclassFilter && sidebar?.[key]) {
    const sections = root.querySelectorAll(`.class-srd-feature[data-feature-level="${sidebar.afterLevel}"]:not([data-subclass])`);
    sections[sections.length - 1]?.insertAdjacentHTML("beforeend", sidebar[key]);
  }
  const sub = entry.subclasses[subclassId];
  if (!sub) return;
  if (version !== "site") {
    const intro = root.querySelector(".class-srd-subclass");
    if (intro && sub[key]) {
      intro.replaceChildren(intro.querySelector("h3"));
      intro.insertAdjacentHTML("beforeend", sub[key]);
    }
    return;
  }
  const first = root.querySelector("section[data-subclass]");
  if (!first) return;
  const name = window.getClassRules(classId).subclasses.find(item => item.id === subclassId)?.name;
  if (name) {
    insertSubclassIntro(first, name, sub.label).insertAdjacentHTML("beforeend", sub.reference || sub.site);
    if (first.classList.contains("class-subclass-summary")) first.remove();
  }
}

// 職業能力頁籤：只列到目前等級與目前子職（data-subclass 為子職 ID，特性表的「子職特性」另有 data-subclass-except）；
// 做成選擇卡片的附錄（超魔法、魔能祈喚，data-class-appendix）另在專屬區塊顯示。
function getClassFeatureHtmlBeforeLevel(raw, nextLevel, subclassId, classId, version = "site") {
  const template = document.createElement("template");
  template.innerHTML = raw;
  template.content.querySelectorAll("[data-class-appendix]").forEach(section => section.remove());
  template.content.querySelectorAll("[data-subclass]").forEach(element => {
    if (!element.dataset.subclass.split(" ").includes(subclassId)) element.remove();
  });
  template.content.querySelectorAll("[data-subclass-except]").forEach(element => {
    if (element.dataset.subclassExcept.split(" ").includes(subclassId)) element.remove();
  });
  template.content.querySelectorAll("section[data-feature-level]").forEach(section => {
    if (Number(section.dataset.featureLevel) >= nextLevel) section.remove();
  });
  applyPrivateClassDescriptions(template.content, classId, subclassId, version);
  return template.innerHTML;
}

function updateClassFeature() {
  const selectedClass = document.getElementById("class").value;
  const level = document.getElementById("level").value;
  const output = document.getElementById("classFeatures");
  const creationOutput = document.getElementById("classCreationInfo");
  const metamagicSection = document.getElementById("metamagic-options-section");
  const metamagicOutput = document.getElementById("metamagicOptions");
  const metamagicSummary = document.getElementById("metamagic-summary");
  captureBardMagicalDiscoverySelectionFromControls();
  characterFeatureLevelNavPinned = null;
  const optionPanels = Array.from(document.querySelectorAll(CLASS_OPTION_PANEL_SELECTOR));
  const preservedControlStates = new Map([output, creationOutput, ...optionPanels]
    .flatMap(container => Array.from(container.querySelectorAll("input[id]:not([data-multiclass-option]), select[id]:not([data-multiclass-option])"))).map(control => [
      control.id,
      control.type === "checkbox" ? control.checked : control.value
    ]));
  detachClassOptionLists(optionPanels);

  if (!selectedClass || !classFeatures[selectedClass]) {
    output.innerHTML = "請先選擇職業";
    creationOutput.textContent = "點上方的職業圖示，可以查看各職業的說明。";
    metamagicSection.style.display = "none";
    metamagicOutput.innerHTML = "無資料";
    if (metamagicSummary) metamagicSummary.innerHTML = "尚未勾選超魔法";
    renderMulticlassFeatureContainers();
    syncAdvancedClassFeatureControls();
    syncCharacterFeatureTabs();
    updateClassFeatureChoiceReminder();
    syncClassOptionOwner();
    renderClassView();
    return;
  }

  const raw = classFeatures[selectedClass];
  // 超魔法看角色有沒有術士（起始職業或兼職，C3-a）。
  const hasMetamagic = getCharacterAppendixOwner("metamagic") !== "";
  const visibleHtml = getClassFeatureHtmlBeforeLevel(raw, level && !isNaN(level) ? parseInt(level) + 1 : Infinity, window.getSelectedSubclassId?.(selectedClass) || "", selectedClass);
  renderClassFeaturePanels(highlightSpellNamesInClassFeature(visibleHtml), output, creationOutput);
  decorateClassFeatureText(output, selectedClass);
  mountClassOptionLists(output, selectedClass);

  renderBardMagicalDiscoveryControls();
  renderClassFeatChoices(selectedClass);
  renderMissionCantripChoices(output);
  renderLevelUpCantripChoice();
  renderClassPickChoices();
  // 自訂子職的段落：照目前選的值重畫，加上玩家選的下拉；找不到的自訂子職寫一句說明（user-content.js）。
  window.UserContent?.decorateSubclassFeatures?.(output);
  preservedControlStates.forEach((value, id) => {
    const control = document.getElementById(id);
    if (!control) return;
    if (control.type === "checkbox") control.checked = Boolean(value);
    else if (Array.from(control.options || []).some(option => option.value === value)) control.value = value;
  });
  syncMissionCantripChoices();
  syncClassPickChoices();
  window.updateWeaponMasteryBadges?.();
  syncLevelUpCantripChoice();

  // 等級 2 前仍列出超魔法供查閱，syncMetamagicSelectionLimit 會停用勾選。
  if (hasMetamagic) {
    metamagicSection.style.display = "block";
    renderMetamagicOptions();
    syncMetamagicSelectionLimit();
    updateMetamagicSummary();
  } else {
    metamagicSection.style.display = "none";
    metamagicOutput.innerHTML = "無資料";
    if (metamagicSummary) metamagicSummary.innerHTML = "尚未勾選超魔法";
  }
  // 兼職的職業（C3-a）：每個職業一個常駐的容器，照 __multiclass 那一筆的 options 畫好控制項。
  renderMulticlassFeatureContainers();
  syncAdvancedClassFeatureControls();
  syncCharacterFeatureTabs();
  updateClassFeatureChoiceReminder();
  // 職業詳情現在屬於這組職業與等級；下一次切換由此擷取記憶。
  syncClassOptionOwner();
  // 正在看的職業與標題下一行跟著目前等級與子職重新畫。
  renderClassView();
}


function syncClassFeatureDerivedChoices() {
  syncDerivedFeatRows();
  syncOriginAndSubclassDerivedSpellRows();
  updateSpellsByClassLevel();
}

// root：剛畫好的職業容器（起始職業 #classFeatures，或兼職的容器）；只補這個容器裡的勾選框，不重複補其他容器。
function renderMissionCantripChoices(root = document.getElementById("classFeatures")) {
  getMissionCantripChoices().forEach(({ checkboxId, className, label: labelText }) => {
    const checkbox = document.getElementById(checkboxId);
    if (!checkbox || !root?.contains(checkbox)) return;
    const field = document.createElement("div");
    field.className = "class-feature-mission-cantrip";
    const label = document.createElement("label");
    label.textContent = labelText;
    label.htmlFor = `${checkboxId}-cantrip`;
    const controls = document.createElement("div");
    controls.className = "feat-choice-control";
    const select = document.createElement("select");
    select.id = label.htmlFor;
    select.setAttribute("data-character-field", "");
    select.innerHTML = magicInitiateSpellOptionsHtml(getClassSpells(className, "cantrips"), "-- 請選擇額外戲法 --");
    const view = document.createElement("button");
    view.type = "button";
    view.className = "feat-choice-view";
    view.textContent = "查看";
    view.setAttribute("aria-label", `查看${labelText}詳情`);
    const syncView = () => { view.disabled = !SpellCatalog.getSpell(select.value); };
    view.addEventListener("click", () => {
      const spell = SpellCatalog.getSpell(select.value);
      if (spell) window.quickBuild?.openSpellDetail?.(spell, view);
    });
    select.addEventListener("change", () => {
      syncView();
      syncOriginAndSubclassDerivedSpellRows();
      scheduleSaveAllFields();
    });
    controls.append(select, view);
    field.append(label, controls);
    checkbox.closest(".druid-mission-option").appendChild(field);
    syncView();
  });
  syncMissionCantripChoices();
}

function syncMissionCantripChoices() {
  getMissionCantripChoices().forEach(({ checkboxId }) => {
    const select = document.getElementById(`${checkboxId}-cantrip`);
    const field = select?.closest(".class-feature-mission-cantrip");
    if (!field) return;
    field.hidden = !document.getElementById(checkboxId)?.checked;
    field.querySelector("button").disabled = !SpellCatalog.getSpell(select.value);
  });
}

// 升級時透過施法／契約魔法額外學會的職業戲法（4 級、10 級）屬於職業戲法共用上限。
// 選單只編輯自動管理的準備清單，各等級以自己的標記辨識（class-level-<等級>）；舊資料戲法已選滿、沒有標記時，
// 由高等級的選單從最後一個戲法往前認領，視為已選。
// 例外：只需職業與等級即可預選與查看，不等背景／種族開放「準備法術」；未選提示仍需四項都選好。
// 哪些等級有選單、標籤是什麼由 classRules 的 cantripChoices 決定（內容檔的 cantripChoiceLabel）。
const LEVEL_UP_CANTRIP_SELECT_ID = "class-level-up-cantrip";
// 起始職業：標記 class-level-<等級>、4 級沿用原本的選單 ID（缺項提示與舊測試都指向它），其他等級在後面加等級。
// 兼職職業（C6）：標記 class-<職業>-level-<等級>（寫進準備清單那一筆的 classFeatureCantrip），選單 ID 帶職業。
const getLevelUpCantripTag = (level, classId = "") => classId ? `class-${classId}-level-${level}` : `class-level-${level}`;
const getLevelUpCantripSelectId = (level, classId = "") => classId ? `${LEVEL_UP_CANTRIP_SELECT_ID}-${classId}-${level}`
  : level === 4 ? LEVEL_UP_CANTRIP_SELECT_ID : `${LEVEL_UP_CANTRIP_SELECT_ID}-${level}`;

// 每個職業各自（起始職業與兼職職業，C6），看那個職業的職業等級（等級未填時 0）。classId 給的時候只列那個職業。
function getLevelUpCantripChoices(classId) {
  const cantripLimit = window.getClassCantripLimit;
  if (typeof cantripLimit !== "function") return [];
  const entries = window.getCharacterClassEntries?.(null, { blank: 0 }) || [];
  const startingClass = entries[0]?.classId || "";
  const multiclass = window.isCharacterMulticlassEnabled?.() === true;
  return entries.filter((entry, index) => (index === 0 || multiclass) && (!classId || entry.classId === classId)).flatMap(entry => {
    const className = entry.classId;
    const level = entry.level;
    const classLabel = classOptions.find(option => option.value === className)?.text || "";
    if (!classLabel) return [];
    const other = className !== startingClass ? className : "";
    const limit = cantripLimit(className, level);
    return (window.getClassRules?.(className)?.cantripChoices || [])
      .filter(choice => level >= choice.level && cantripLimit(className, choice.level) > cantripLimit(className, choice.level - 1))
      .map(choice => ({ className, classLabel, level: choice.level, label: choice.label, limit,
        tag: getLevelUpCantripTag(choice.level, other), selectId: getLevelUpCantripSelectId(choice.level, other) }));
  });
}

// 兼職時只數屬於那個職業的戲法（spellClass；起始職業包含沒寫職業的舊資料）。
function getLevelUpCantripScope(className) {
  return window.isCharacterMulticlassEnabled?.() === true ? { classId: className } : {};
}

function getLevelUpCantripStates() {
  const api = window.SpellManagement;
  if (!api || api.isManual()) return [];
  const all = getLevelUpCantripChoices();
  const byClass = new Map();
  all.forEach(choice => byClass.set(choice.className, [...(byClass.get(choice.className) || []), choice]));
  return [...byClass.entries()].flatMap(([className, choices]) => {
    const scope = getLevelUpCantripScope(className);
    const cantrips = api.getPlayerEntries().filter(entry => entry.level === 0 && api.isEntryAvailable(entry)
      && (!scope.classId || api.spellClassOf?.(entry) === className));
    const tags = new Set(choices.map(choice => choice.tag));
    const untagged = cantrips.filter(entry => !tags.has(entry.classFeatureCantrip));
    const claimed = new Map();
    if (cantrips.length >= choices[0].limit) {
      [...choices].reverse().filter(choice => !cantrips.some(entry => entry.classFeatureCantrip === choice.tag))
        .forEach((choice, index) => {
          const entry = untagged[untagged.length - 1 - index];
          if (entry) claimed.set(choice.tag, entry);
        });
    }
    return choices.map(choice => ({ ...choice,
      entry: cantrips.find(entry => entry.classFeatureCantrip === choice.tag) || claimed.get(choice.tag) || null }));
  });
}

function setLevelUpCantrip(level, spellId, className = window.getCharacterStartingClassEntry?.()?.classId || "") {
  const api = window.SpellManagement;
  const state = getLevelUpCantripStates().find(item => item.level === level && item.className === className);
  if (!state) return false;
  if (spellId && (!SpellCatalog.getSpell(spellId) || api.getEntries().some(entry => entry.spellId === spellId && entry.spellId !== state.entry?.spellId))) return false;
  const players = api.getPlayerEntries();
  const index = state.entry ? players.findIndex(entry => api.entryKey(entry) === api.entryKey(state.entry)) : -1;
  players.forEach(entry => { if (entry.classFeatureCantrip === state.tag) delete entry.classFeatureCantrip; });
  const next = spellId ? { spellId, spellClass: state.className, classFeatureCantrip: state.tag } : null;
  if (next && index < 0 && api.getPreparationCounts(undefined, getLevelUpCantripScope(state.className)).cantrips >= state.limit) return false;
  if (index >= 0) players.splice(index, 1, ...(next ? [next] : []));
  else if (next) players.push(next);
  api.setPlayerEntries(players);
  return true;
}

// classId 省略時是起始職業（#classFeatures）；兼職職業畫在它自己的容器（renderMulticlassFeatureContainers 呼叫）。
function renderLevelUpCantripChoice(classId) {
  const className = classId || window.getCharacterStartingClassEntry?.()?.classId || "";
  const container = getClassFeatureContainer(className);
  if (!container) return;
  getLevelUpCantripChoices(className).forEach(choice => {
    const paragraph = Array.from(container.querySelectorAll(`[data-cantrip-choice-level="${choice.level}"]`)).at(-1);
    if (!paragraph) return;
    const labelText = `${choice.label}：額外${choice.classLabel}戲法`;
    const field = document.createElement("div");
    field.className = "class-feature-mission-cantrip class-feature-level-up-cantrip";
    const label = document.createElement("label");
    label.textContent = labelText;
    label.htmlFor = choice.selectId;
    const controls = document.createElement("div");
    controls.className = "feat-choice-control";
    const select = document.createElement("select");
    select.id = choice.selectId;
    select.dataset.stateTransient = "true";
    select.dataset.cantripChoiceLevel = String(choice.level);
    select.dataset.cantripChoiceClass = choice.className;
    const view = document.createElement("button");
    view.type = "button";
    view.className = "feat-choice-view";
    view.textContent = "查看";
    view.setAttribute("aria-label", `查看${labelText}詳情`);
    view.addEventListener("click", () => {
      const spell = SpellCatalog.getSpell(select.value);
      if (spell) window.quickBuild?.openSpellDetail?.(spell, view);
    });
    select.addEventListener("change", () => {
      if (!setLevelUpCantrip(choice.level, select.value, choice.className)) syncLevelUpCantripChoice();
    });
    controls.append(select, view);
    field.append(label, controls);
    paragraph.after(field);
  });
  syncLevelUpCantripChoice();
}

function syncLevelUpCantripChoice() {
  const selects = Array.from(document.querySelectorAll(".class-feature-level-up-cantrip select[data-cantrip-choice-level]"));
  if (!selects.length) return;
  const states = getLevelUpCantripStates();
  const taken = new Set((window.SpellManagement?.getEntries() || []).map(entry => entry.spellId));
  selects.forEach(select => {
    const field = select.closest(".class-feature-level-up-cantrip");
    const state = states.find(item => item.level === Number(select.dataset.cantripChoiceLevel)
      && (!select.dataset.cantripChoiceClass || item.className === select.dataset.cantripChoiceClass));
    field.hidden = !state;
    if (!state) return;
    const current = state.entry?.spellId || "";
    const takenElsewhere = new Set(taken);
    takenElsewhere.delete(current);
    const spells = getClassSpells(state.className, "cantrips");
    const full = !state.entry && window.SpellManagement.getPreparationCounts(undefined, getLevelUpCantripScope(state.className)).cantrips >= state.limit;
    const optionsKey = `${state.className}\u0000${full}\u0000${spells.map(spell => `${spell.spellId}${takenElsewhere.has(spell.spellId) ? "!" : ""}`).join(",")}`;
    if (select.dataset.optionsKey !== optionsKey) {
      select.innerHTML = '<option value="">-- 請選擇額外戲法 --</option>' + spells.map(spell =>
        `<option value="${escapeHtml(spell.spellId)}"${full || takenElsewhere.has(spell.spellId) ? " disabled" : ""}>${escapeHtml(spell.nameZh)}</option>`
      ).join("");
      select.dataset.optionsKey = optionsKey;
    }
    select.value = current;
    markPreparedSpellOptions(select);
    field.querySelector("button").disabled = !SpellCatalog.getSpell(select.value);
  });
}
window.addEventListener("spellmanagementchange", syncLevelUpCantripChoice);

// 職業選項記憶：玩家親自切換職業或等級時，把離開前的職業選項存入 ClassOptionMemory，
// 換回時靜默還原。畫面與角色資料仍只含目前職業；還原、匯入、快速創角與分享模式不讀寫記憶。
let classOptionOwner = { className: "", level: 0 };
let classOptionTransition = null;
const CLASS_OPTION_FEATURE_CONTROLS = "#classFeatures input[id], #classFeatures select[id], #classCreationInfo input[id], #classCreationInfo select[id], .class-option-panel input[id]";

function getCurrentClassOptionOwner() {
  return {
    className: document.getElementById("class")?.value || "",
    level: Number.parseInt(document.getElementById("level")?.value || "0", 10) || 0
  };
}

function syncClassOptionOwner() { classOptionOwner = getCurrentClassOptionOwner(); }

function getClassOptionFeatureControls() {
  return Array.from(document.querySelectorAll(CLASS_OPTION_FEATURE_CONTROLS)).filter(control =>
    control.dataset.stateTransient !== "true" && (control.type === "checkbox" || control.tagName === "SELECT"));
}

function getClassOptionToolSelects() {
  // 只有起始職業的職業列（兼職的工具列存在 __multiclass 的 options，C5）。
  return getToolProficiencyRows().filter(row => row.dataset.toolSource === "class" && !row.dataset.fixedClassTool)
    .map(row => row.querySelector("select")).filter(select => select?.id);
}

function getBardMagicalDiscoveryMemoryValues(selection) {
  const values = {};
  selection.forEach((item, index) => {
    values[`bard-magical-discovery-${index + 1}-class`] = item.classValue;
    values[`bard-magical-discovery-${index + 1}-ring`] = item.ring;
    values[`bard-magical-discovery-${index + 1}-spell`] = item.spellId;
  });
  return values;
}

// 合併式擷取：只記錄目前畫面上存在的控制項，等級不足而暫時移除的選擇留在記憶中。
function collectClassOptionSnapshot(className, level) {
  const values = {};
  const lists = {};
  const put = (id, value) => { if (id) values[id] = value; };
  getClassOptionFeatureControls().forEach(control => put(control.id, control.type === "checkbox" ? control.checked : control.value));
  // 自動那套的來源專長以 feat-choice-* 為準；自行管理時仍照常記住，連同不在畫面上的來源列魔法學徒子選項。
  Object.entries(collectDerivedFeatMagicValues(["class", "invocation"])).forEach(([id, value]) => put(id, value));
  put("subclass", document.getElementById("subclass")?.value || "");
  if (className === "druid") put("druid-land", document.getElementById("druid-land")?.value || "");
  Object.entries(window.SpellManagement?.collectClassFeatureCantrips?.() || {})
    .filter(([key]) => isClassFeatureCantripKey(className, key)).forEach(([key, value]) => put(key, value));
  if (className === "bard") {
    captureBardMagicalDiscoverySelectionFromControls();
    Object.entries(getBardMagicalDiscoveryMemoryValues(getBardMagicalDiscoverySelection())).forEach(([id, value]) => put(id, value));
  }
  // 降級時超出數量上限而被取消的選擇（魔能祈喚、超魔法）：目前的勾選都在先前的記憶裡、且已勾滿這個等級的上限時，
  // 沿用先前較多的那份，升回去時還原；玩家在低等級改選了別的就以目前為準。
  const previous = window.ClassOptionMemory?.get(className) || null;
  const keepPrevious = (current, before, limit) => current.length >= limit && before.length > current.length
    && current.every(item => before.includes(item));
  if (className === "warlock") {
    const invocationInputs = Array.from(document.querySelectorAll("#eldritch-invocations-output input[data-invocation-name]:not(:disabled)"));
    const checkedIds = invocationInputs.filter(input => input.checked).map(input => input.id);
    const previousIds = Object.entries(previous?.values || {}).filter(([id, value]) => isEldritchInvocationCheckboxId(id) && value === true).map(([id]) => id);
    const restoreIds = keepPrevious(checkedIds, previousIds, calculateWarlockInvocationSelectionLimit(className, level)) ? previousIds : checkedIds;
    invocationInputs.forEach(input => put(input.id, restoreIds.includes(input.id)));
    document.querySelectorAll("#eldritch-invocations-output select[id]").forEach(select => put(select.id, select.value));
    put("pact-tome-invocation", pactTomeInvocationRemembered);
    const tome = getPactTomeSpellSelection();
    lists["pact-tome-cantrips"] = tome.cantrips;
    lists["pact-tome-rituals"] = tome.rituals;
  }
  // 自訂魔能祈喚、超魔法（4d）：這個職業勾的作品 ID。
  const userClassOptions = window.UserContent?.getClassOptionPicksFor?.(className) || [];
  if (userClassOptions.length) lists["user-class-options"] = userClassOptions;
  // 選項庫（21.37）：掛這個職業或它的子職的庫，每個庫一份清單（選取 ID）。
  Object.entries(window.UserContent?.getClassLibraryPicksFor?.(className) || {}).forEach(([libraryId, picks]) => { lists[`option-library-${libraryId}`] = picks; });
  const metamagicInputs = Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]"));
  if (className === "sorcerer" && metamagicInputs.some(input => !input.disabled)) {
    const checked = getCheckedMetamagicNames();
    const before = Array.isArray(previous?.lists?.metamagic) ? previous.lists.metamagic : [];
    lists.metamagic = keepPrevious(checked, before, getMetamagicSelectionLimit(level)) ? before : checked;
  }
  getClassLanguageSelects(className).forEach(select => put(select.dataset.languageChoice, select.value));
  getClassOptionToolSelects().forEach(select => put(select.id, select.value));
  return { level, values, lists };
}

// 離開職業時先存入記憶，再靜默清掉不在職業詳情內的殘留值，避免其他職業的選擇留在存檔、PDF 或跑團。
function clearLeftClassOptionResidue(className) {
  // 自訂魔能祈喚、超魔法（4d）：已記進職業記憶，離開職業時清掉，回來時由記憶還原。
  window.UserContent?.setClassOptionPicksFor?.(className, []);
  window.UserContent?.setClassLibraryPicksFor?.(className, {});
  if (className === "druid") {
    const land = document.getElementById("druid-land");
    if (land) land.value = "";
  }
  Object.keys(window.SpellManagement?.collectClassFeatureCantrips?.() || {}).filter(key => isClassFeatureCantripKey(className, key)).forEach(key => {
    const control = window.SpellManagement.getClassFeatureCantripControl(key);
    if (control) control.value = "";
  });
  if (className === "bard") {
    // updateClassFeature 重繪前會再讀一次控制項，所以控制項也要一起清空。
    document.querySelectorAll("#bard-magical-discoveries select").forEach(select => { select.value = ""; });
    setBardMagicalDiscoverySelection([], { sync: false });
  }
  if (className === "warlock") {
    setPactTomeSpellSelection({}, { sync: false });
    pactTomeInvocationRemembered = false;
    document.querySelectorAll("#eldritch-invocations-output input[data-invocation-name]").forEach(input => { input.checked = false; });
    document.querySelectorAll("#eldritch-invocations-output select[data-invocation-cantrip-slot]").forEach(select => { select.value = ""; });
    renderEldritchInvocations();
  }
}

function isCommittedCharacterSelectionChange(event) {
  return Boolean(event && (event.isTrusted || event.dndCharacterSelectionCommitted));
}

function canUseClassOptionMemory() {
  return Boolean(window.ClassOptionMemory) && !SHARE_MODE && !autosaveSuspended && !autosaveClearing && !jsonImportInProgress;
}

// 在職業／等級 handler 重繪職業詳情之前呼叫；此時畫面仍屬於前一個職業與等級。
function beginClassOptionTransition(event) {
  classOptionTransition = null;
  if (!isCommittedCharacterSelectionChange(event) || !canUseClassOptionMemory()) return;
  const from = { ...classOptionOwner };
  const to = getCurrentClassOptionOwner();
  if (from.className === to.className && from.level === to.level) return;
  if (from.className) {
    window.ClassOptionMemory.remember(from.className, collectClassOptionSnapshot(from.className, from.level));
    window.ClassOptionMemory.rememberExpertise(from.className, Array.from(document.querySelectorAll(".circle-checkbox:checked"), checkbox => checkbox.dataset.skillRank).filter(Boolean));
    if (from.className !== to.className) clearLeftClassOptionResidue(from.className);
  }
  classOptionTransition = { from, to };
}

function setClassOptionControlValue(control, value) {
  if (!control) return false;
  if (control.type === "checkbox") {
    control.checked = value === true;
    return true;
  }
  if (control.tagName === "SELECT" && keepMissingCustomSpellOption(control, value)) return true;
  if (typeof value !== "string" || !Array.from(control.options || []).some(option => option.value === value)) return false;
  control.value = value;
  return true;
}

function restoreClassOptionMemory(className, record) {
  const values = record.values || {};
  const lists = record.lists || {};
  const has = id => Object.hasOwn(values, id);
  const dispatchRestoreChange = control => control.dispatchEvent(new Event("change"));

  // 子職決定職業詳情有哪些選項，最先還原。
  const subclass = document.getElementById("subclass");
  if (has("subclass") && subclass && subclass.value !== values.subclass && !subclass.disabled
      && setClassOptionControlValue(subclass, values.subclass)) applySubclassChange();
  // 與載入存檔相同：先還原勾選，再還原會依勾選顯示的選單，最後建立衍生專長列。
  const featureControls = getClassOptionFeatureControls();
  featureControls.filter(control => control.type === "checkbox" && has(control.id)).forEach(control => {
    if (setClassOptionControlValue(control, values[control.id])) dispatchRestoreChange(control);
  });
  getClassOptionFeatureControls().filter(control => control.tagName === "SELECT" && has(control.id) && !control.id.startsWith("feat-choice-")).forEach(control => {
    if (setClassOptionControlValue(control, values[control.id])) dispatchRestoreChange(control);
  });
  if (className === "druid" && has("druid-land")) {
    const land = document.getElementById("druid-land");
    if (setClassOptionControlValue(land, values["druid-land"])) dispatchRestoreChange(land);
  }
  if (className === "warlock") {
    const state = { __pactTomeInvocationSelected: values["pact-tome-invocation"] === true };
    Object.entries(values).forEach(([id, value]) => {
      if (isEldritchInvocationCheckboxId(id) || isInvocationCantripSelectId(id)) state[id] = value;
    });
    setPactTomeSpellSelection({ cantrips: lists["pact-tome-cantrips"] || [], rituals: lists["pact-tome-rituals"] || [] }, { sync: false });
    renderEldritchInvocations({ state });
    syncWarlockInvocationSelectionLimit();
    renderEldritchInvocations();
    applyInvocationCantripState(state);
    document.querySelectorAll("#eldritch-invocations-output [data-feat-choice] select[id]").forEach(select => {
      if (has(select.id)) setClassOptionControlValue(select, values[select.id]);
    });
  }
  getClassOptionFeatureControls().filter(control => control.id.startsWith("feat-choice-") && has(control.id)).forEach(control => {
    // 未達等級而沒列出的傳奇恩惠（記住時已選的）先補回選項再還原。
    if (typeof values[control.id] === "string") syncFeatChoiceSelectOptions(control, values[control.id]);
    setClassOptionControlValue(control, values[control.id]);
  });
  syncDerivedFeatRows();
  restoreDerivedFeatMagicValues(values, setClassOptionControlValue);
  const cantrips = Object.fromEntries(Object.entries(values)
    .filter(([key, value]) => isClassFeatureCantripKey(className, key) && typeof value === "string"));
  if (Object.keys(cantrips).length) applyClassFeatureCantrips(cantrips);
  if (className === "bard") {
    setBardMagicalDiscoverySelection(Array.from({ length: BARD_MAGICAL_DISCOVERY_SLOT_COUNT }, (_, index) => ({
      classValue: values[`bard-magical-discovery-${index + 1}-class`] || "",
      ring: values[`bard-magical-discovery-${index + 1}-ring`] || "",
      spellId: values[`bard-magical-discovery-${index + 1}-spell`] || ""
    })), { sync: false });
    renderBardMagicalDiscoveryControls();
  }
  if (Array.isArray(lists["user-class-options"]) && window.UserContent?.setClassOptionPicksFor) {
    window.UserContent.setClassOptionPicksFor(className, lists["user-class-options"]);
    renderUserClassOptionViews();
  }
  const libraryLists = Object.fromEntries(Object.entries(lists).filter(([key, list]) => key.startsWith("option-library-user-ol-") && Array.isArray(list))
    .map(([key, list]) => [key.slice("option-library-".length), list]));
  if (Object.keys(libraryLists).length && window.UserContent?.setClassLibraryPicksFor) {
    window.UserContent.setClassLibraryPicksFor(className, libraryLists);
    renderOptionLibraryViews();
  }
  if (className === "sorcerer" && Array.isArray(lists.metamagic)) {
    const names = new Set(lists.metamagic);
    document.querySelectorAll("#metamagicOptions input[data-metamagic-name]:not(:disabled)").forEach(input => {
      input.checked = names.has(input.dataset.metamagicName);
    });
    syncMetamagicSelectionLimit();
    updateMetamagicSummary();
  }
  // 職業工具：略過已在其他列出現的工具，不覆蓋玩家目前的選擇。
  syncClassToolRows();
  getClassOptionToolSelects().forEach(select => {
    const value = values[select.id];
    if (!has(select.id) || !value || select.value) return;
    if (getToolProficiencyRows().some(row => row.querySelector("select") !== select && getToolRowName(row) === value)) return;
    setClassOptionControlValue(select, value);
  });
  removeDuplicateToolProficiencies();
  syncToolProficiencyOptions();
  updateExtraLanguageFields();
  getClassLanguageSelects(className).forEach(select => {
    const key = select.dataset.languageChoice;
    const value = values[key];
    if (has(key) && value && Array.from(select.options).some(option => option.value === value && !option.disabled)) select.value = value;
  });
  updateExpertiseVisibility();
}

// 切回職業時補回它的專精（短暫記憶）。只補回、不取消：無法區分專精來源，玩家目前已勾的專精一律保留。
function restoreClassExpertise(skills) {
  updateExpertiseVisibility();
  skills.forEach(skill => {
    const expertise = Array.from(document.querySelectorAll(".circle-checkbox")).find(checkbox => checkbox.dataset.skillRank === skill);
    if (!expertise || expertise.disabled || expertise.checked) return;
    expertise.checked = true;
    const proficiency = document.getElementById(`prof-${skill}`);
    if (proficiency) proficiency.checked = false;
  });
}

// 在職業／等級 handler 的最後呼叫：所有依職業重建的控制項都已就緒。
function finishClassOptionTransition() {
  const transition = classOptionTransition;
  classOptionTransition = null;
  syncClassOptionOwner();
  if (!transition || !canUseClassOptionMemory()) return;
  const { className } = transition.to;
  const record = className ? window.ClassOptionMemory.get(className) : null;
  const expertise = className ? window.ClassOptionMemory.getExpertise(className) : [];
  if (!record) {
    if (!expertise.length) return;
    restoreClassExpertise(expertise);
    refreshDerivedChecks();
    scheduleStructuralSaveAllFields();
    return;
  }
  const previousAutosaveSuspended = autosaveSuspended;
  autosaveSuspended = true;
  try {
    withCharacterUpdateBatch(() => {
      restoreClassOptionMemory(className, record);
      restoreClassExpertise(expertise);
      syncMissionCantripChoices();
      syncClassPickChoices();
      window.updateWeaponMasteryBadges?.();
      syncDerivedFeatRows();
      syncOriginAndSubclassDerivedSpellRows();
      updateSpellsByClassLevel();
      updateClassFeatureOptionVisibility();
      updateEldritchInvocationSectionVisibility();
      syncAdvancedClassFeatureControls();
      syncLevelUpCantripChoice();
      refreshWeaponSelections();
      updateACDisplay();
      updateSpeedDisplay();
      populateHandAttacks();
    });
  } finally {
    autosaveSuspended = previousAutosaveSuspended;
  }
  refreshDerivedChecks();
  updateClassFeatureChoiceReminder();
  scheduleStructuralSaveAllFields();
}

// 背景選擇記憶：玩家親自切換背景時，各背景記住自選工具、魔法學徒法術與免費施放勾選，換回時靜默還原。
// 紀錄只在頁面記憶體（ClassOptionMemory 的 *BackgroundChoices），不進 autosave、JSON 或分享；載入角色與清除紀錄時清空。
const BACKGROUND_FEAT_KEY_PREFIX = "derived-feat-background-";
let backgroundChoiceOwner = "";
let backgroundChoiceTransition = null;

// 背景技能自動勾選：玩家親自改背景時勾上新背景的技能，只收回這個機制親手勾上、仍是熟練的項目。
// tracking 的 granted 是「這次由背景勾上的」，只在頁面記憶體；載入後是空的，切走時什麼都不移除（寧可多勾，也不刪玩家資料）。
// id 是目前算數的背景：選回空白不算離開，id 仍是前一個背景。各背景的「玩家不要」清單放在背景選擇記憶的 skillsDeclined。
let backgroundSkillTracking = { id: "", skills: [], granted: [] };
let backgroundSkillChangeCommitted = false;

function getBackgroundSkills(backgroundId) { return [...(getBackgroundRules(backgroundId)?.skills || [])]; }

function resetBackgroundSkillTracking() {
  backgroundSkillTracking = { id: backgroundChoiceOwner, skills: getBackgroundSkills(backgroundChoiceOwner), granted: [] };
}

function isSkillRanked(skill) {
  return document.getElementById(`prof-${skill}`)?.checked === true || document.getElementById(`exp-${skill}`)?.checked === true;
}

// 回傳勾選是否可能改變。自創背景原地編輯（user-content.js 存檔後送一個玩家改選的 change）時 id 不變但技能可能變了：兩邊都有的技能不動。
function applyBackgroundSkills(nextId) {
  if (!nextId) return false;
  const { id: fromId, skills: fromSkills, granted } = backgroundSkillTracking;
  const nextSkills = getBackgroundSkills(nextId);
  if (fromId === nextId && fromSkills.length === nextSkills.length && fromSkills.every(skill => nextSkills.includes(skill))) return false;
  if (fromId) window.ClassOptionMemory.rememberBackgroundChoices(fromId, { skillsDeclined: fromSkills.filter(skill => !isSkillRanked(skill)) });
  const keeps = skill => fromId === nextId && nextSkills.includes(skill);
  // 先移除再勾新的，兩個背景共有的技能才會正確。專精的熟練框本來就沒勾，不會被動到。
  granted.filter(skill => !keeps(skill)).forEach(skill => {
    const proficiency = document.getElementById(`prof-${skill}`);
    if (proficiency) proficiency.checked = false;
  });
  const nextGranted = granted.filter(keeps);
  const declined = window.ClassOptionMemory.getBackgroundChoices(nextId)?.skillsDeclined || [];
  nextSkills.forEach(skill => {
    const proficiency = document.getElementById(`prof-${skill}`);
    if (!proficiency || isSkillRanked(skill) || declined.includes(skill)) return;
    proficiency.checked = true;
    nextGranted.push(skill);
  });
  backgroundSkillTracking = { id: nextId, skills: nextSkills, granted: nextGranted };
  return true;
}

// 玩家親手勾上熟練後，這個勾選就是玩家的，切走背景時不收回。升成專精不算（熟練框是被互斥取消的）。
function releaseBackgroundSkillGrant(skill) {
  backgroundSkillTracking.granted = backgroundSkillTracking.granted.filter(item => item !== skill);
}

// 載入角色與初始化時呼叫：之後切走不移除任何技能。
function syncBackgroundChoiceOwner() {
  backgroundChoiceOwner = document.getElementById("background")?.value || "";
  resetBackgroundSkillTracking();
}

function collectBackgroundChoices(backgroundId) {
  const rules = getBackgroundRules(backgroundId);
  // 非魔法學徒背景的隱藏欄位可能留著前一個背景的值，不算這個背景的選擇。
  const choices = { magic: rules?.feat?.id === MAGIC_INITIATE_FEAT_NAME ? collectDerivedFeatMagicValues(["background"]) : {} };
  // 每一項自選工具各記各的，固定與自填的由規則決定，不必記。
  const fields = Object.entries(BACKGROUND_TOOL_FIELDS);
  getBackgroundTools(backgroundId).forEach((tool, index) => {
    const [id, key] = fields[index];
    if (tool.chooseFrom) choices[key] = document.getElementById(id)?.value || "";
  });
  if (window.SpellManagement && !window.SpellManagement.isManual()) {
    choices.freeUses = Object.fromEntries(Object.entries(window.SpellManagement.getFreeUseFlags())
      .filter(([key]) => key.startsWith(BACKGROUND_FEAT_KEY_PREFIX)));
  }
  return choices;
}

// 背景專長列沿用同一組控制項 ID：沒有紀錄的背景從自己的預設開始，不繼承前一個背景選的法術。
function getBackgroundMagicDefaults(backgroundId) {
  const prefix = `${BACKGROUND_FEAT_KEY_PREFIX}magic-initiate-`;
  return { [`${prefix}class`]: getBackgroundRules(backgroundId)?.feat?.spellList || "",
    [`${prefix}cantrip-1`]: "", [`${prefix}cantrip-2`]: "", [`${prefix}level-1`]: "" };
}

function setBackgroundMagicControlValue(control, value) {
  // 被其他魔法學徒來源佔用（已停用）的職業不還原，也不搶走對方的選擇。
  if (Array.from(control.options || []).some(option => option.value === value && option.disabled)) return false;
  return setClassOptionControlValue(control, value);
}

// 工具已在別列時不還原：removeDuplicateToolProficiencies 會偏袒第 0 列，還原會清掉玩家在別列的選擇。
function restoreBackgroundToolChoices(record) {
  const values = Object.entries(BACKGROUND_TOOL_FIELDS).map(([id, key]) => {
    const select = document.getElementById(id);
    const value = record?.[key];
    if (!value || !select || select.disabled) return "";
    return getToolProficiencyRows().some(row => row.querySelector("select") !== select && getToolRowName(row) === value) ? "" : value;
  });
  if (values.some(Boolean)) updateBackgroundToolRow(...values);
}

// 背景專長的來源識別碼各背景相同：先歸零前一個背景的勾選，再套用這個背景的紀錄。
function restoreBackgroundFreeUses(previous, next) {
  const apply = (uses, checked) => Object.entries(uses || {}).forEach(([key, list]) => list.forEach((use, index) => {
    window.SpellManagement?.setFreeUse(key, index, checked(use), { silent: true });
  }));
  apply(previous, () => false);
  apply(next, use => use === true);
}

// 在背景 handler 重建控制項之前呼叫；此時工具列與專長列仍屬於前一個背景。
function beginBackgroundChoiceTransition(event) {
  backgroundChoiceTransition = null;
  backgroundSkillChangeCommitted = false;
  if (!isCommittedCharacterSelectionChange(event) || !canUseClassOptionMemory()) return;
  backgroundSkillChangeCommitted = true;
  const from = backgroundChoiceOwner;
  if (from === (document.getElementById("background")?.value || "")) return;
  backgroundChoiceTransition = { from, choices: from ? collectBackgroundChoices(from) : null };
}

// 在背景 handler 的最後呼叫。
function finishBackgroundChoiceTransition() {
  const transition = backgroundChoiceTransition;
  const committed = backgroundSkillChangeCommitted;
  backgroundChoiceTransition = null;
  backgroundSkillChangeCommitted = false;
  // 導覽預覽與還原存檔暫停 autosave：導覽結束會靜默還原選單，還原存檔則在最後同步擁有者，這裡不跟著改。
  if (autosaveSuspended) return;
  const previousOwner = backgroundChoiceOwner;
  backgroundChoiceOwner = document.getElementById("background")?.value || "";
  if (!committed || !canUseClassOptionMemory()) {
    // 不是玩家親自改的（合成事件、匯入途中等）：勾選不動，比照載入，之後切走也不移除。
    if (backgroundChoiceOwner !== previousOwner) resetBackgroundSkillTracking();
    return;
  }
  const skillsChanged = applyBackgroundSkills(backgroundChoiceOwner);
  // 背景沒換（自創背景原地編輯）：只有技能可能要處理，背景選擇記憶不動。
  if (!transition || transition.from === backgroundChoiceOwner) {
    if (skillsChanged) {
      refreshDerivedChecks();
      updateClassFeatureChoiceReminder();
      scheduleStructuralSaveAllFields();
    }
    return;
  }
  if (transition.from) window.ClassOptionMemory.rememberBackgroundChoices(transition.from, transition.choices);
  const record = backgroundChoiceOwner ? window.ClassOptionMemory.getBackgroundChoices(backgroundChoiceOwner) : null;
  autosaveSuspended = true;
  try {
    withCharacterUpdateBatch(() => {
      restoreBackgroundToolChoices(record);
      restoreDerivedFeatMagicValues({ ...getBackgroundMagicDefaults(backgroundChoiceOwner), ...record?.magic }, setBackgroundMagicControlValue);
      syncOriginAndSubclassDerivedSpellRows();
      updateSpellsByClassLevel();
    });
    // 免費施放的勾選框要等法術列畫好才存在。
    restoreBackgroundFreeUses(transition.choices?.freeUses, record?.freeUses);
  } finally {
    autosaveSuspended = false;
  }
  // 恢復後再同步一次：讓跑團模式等 spellmanagementchange 的訂閱者看到還原後的法術。
  syncOriginAndSubclassDerivedSpellRows();
  refreshDerivedChecks();
  updateClassFeatureChoiceReminder();
  scheduleStructuralSaveAllFields();
}

// 舊存檔可能留有非目前職業的殘留值；載入後靜默搬進該職業的記憶（不覆蓋既有記憶）並清空。
// 兼職的職業（C3-a）也是角色的職業：它的職業特性戲法、魔法發現、祈喚與書之魔契不是殘留。
function migrateLegacyClassOptionResidue() {
  if (!window.ClassOptionMemory || SHARE_MODE) return false;
  const currentClass = document.getElementById("class")?.value || "";
  const owns = className => className === currentClass || Boolean(window.hasCharacterClass?.(className));
  const moves = [];
  const land = document.getElementById("druid-land");
  if (currentClass !== "druid" && land?.value) moves.push(["druid", { values: { "druid-land": land.value } }]);
  const spellChoiceClasses = Object.keys(typeof classRules === "undefined" ? {} : classRules)
    .filter(className => (window.getClassSpellChoiceKeys?.(className) || []).length);
  new Set([...getClassFeatureCantripChoices().map(choice => choice.className), ...spellChoiceClasses]).forEach(className => {
    if (owns(className)) return;
    const cantrips = Object.fromEntries(Object.entries(window.SpellManagement?.collectClassFeatureCantrips?.() || {})
      .filter(([key, value]) => isClassFeatureCantripKey(className, key) && value));
    if (Object.keys(cantrips).length) moves.push([className, { values: cantrips }]);
  });
  const discovery = getBardMagicalDiscoverySelection();
  if (!owns("bard") && discovery.some(item => item.classValue || item.ring || item.spellId)) {
    moves.push(["bard", { values: getBardMagicalDiscoveryMemoryValues(discovery) }]);
  }
  const tome = getPactTomeSpellSelection();
  const invocations = Array.from(document.querySelectorAll("#eldritch-invocations-output input[data-invocation-name]:checked"));
  if (!owns("warlock") && (tome.cantrips.length || tome.rituals.length || pactTomeInvocationRemembered || invocations.length)) {
    moves.push(["warlock", {
      values: { "pact-tome-invocation": pactTomeInvocationRemembered, ...Object.fromEntries(invocations.map(input => [input.id, true])) },
      lists: { "pact-tome-cantrips": tome.cantrips, "pact-tome-rituals": tome.rituals }
    }]);
  }
  if (!moves.length) return false;
  moves.forEach(([className, snapshot]) => {
    const existing = window.ClassOptionMemory.get(className);
    const values = Object.fromEntries(Object.entries(snapshot.values || {}).filter(([key]) => !Object.hasOwn(existing?.values || {}, key)));
    const lists = Object.fromEntries(Object.entries(snapshot.lists || {}).filter(([key]) => !Object.hasOwn(existing?.lists || {}, key)));
    window.ClassOptionMemory.remember(className, { level: existing?.level || 0, values, lists });
    clearLeftClassOptionResidue(className);
  });
  return true;
}

function getClassFeatureChoiceIssues() {
  const issues = [];
  const manualSpells = window.SpellManagement?.isManual() === true;
  // 起始職業（等級未填時職業選項不提醒）；兼職時每個職業各自檢查（C3-a），角色有兩個以上職業時沒寫職業名的提醒前面加職業名
  // （直接接項目，照現有的「盜賊專精尚未選完」「術士超魔法尚未選完」；C7 統一：原本是「職業名：」）。
  const reminderEntry = window.isCharacterLevelSet?.() ? window.getCharacterStartingClassEntry?.() || null : null;
  const selectedClass = reminderEntry?.classId || "";
  const selectedLevel = reminderEntry ? reminderEntry.level : NaN;
  const classEntries = reminderEntry ? window.getCharacterClassEntries?.() || [reminderEntry] : [];
  const classPrefix = classId => classEntries.length >= 2 ? window.getClassRules?.(classId)?.name || "" : "";
  const pushGeneral = issue => issues.push({ reminderType: "general", ...issue });
  const incompleteMagicRow = Array.from(document.querySelectorAll("#feats-area > .form-row"))
    .find(row => getFeatSelectFromRow(row)?.value === MAGIC_INITIATE_FEAT_NAME
      && getIncompleteMagicInitiateControl(row));
  if (incompleteMagicRow) {
    const missing = getIncompleteMagicInitiateControl(incompleteMagicRow);
    const featSelect = getFeatSelectFromRow(incompleteMagicRow);
    pushGeneral({
      message: "魔法學徒法術尚未選完",
      tab: "basic",
      selector: "#feats-area",
      highlightSelector: Array.from(incompleteMagicRow.querySelectorAll("select[data-magic-initiate-field]"), select => `#${select.id}`).join(", "),
      focusSelector: `#${missing.id}`,
      expandFeatSelector: `#${featSelect.id}`
    });
  }
  // 自訂專長列旁的選項與武器精通（feat-ui.js）。
  if (typeof getUserFeatChoiceIssues === "function") getUserFeatChoiceIssues().forEach(pushGeneral);
  // 基本語言（預設兩格，收起的不算）每個角色都要選，不看職業；匯出前檢查也經這裡列出。選了「自填…」沒打字也算還沒選（跳到文字框）。
  const baseLanguageIds = getActiveBaseLanguageIds();
  const missingBaseLanguage = baseLanguageIds.find(id => !getBaseLanguageValue(id));
  const missingLanguageTarget = missingBaseLanguage && document.getElementById(missingBaseLanguage)?.value === "custom" ? `${missingBaseLanguage}-custom` : missingBaseLanguage;
  if (missingBaseLanguage) pushGeneral({
    message: "基本語言尚未選完。",
    tab: "skills",
    selector: `#${missingLanguageTarget}`,
    focusSelector: `#${missingLanguageTarget}`,
    highlightSelector: "#tab-skills .language-card"
  });
  if (!selectedClass || !Number.isInteger(selectedLevel)) return issues;

  // 職業選項：內容檔每個有 options 的能力是一組，達到能力等級仍未勾選時提醒；
  // 給予專長選擇的選項（featChoice，例如戰鬥風格類型）在自行管理專長時不提醒。
  const { groups: optionGroups, selects: optionSelects } = getClassOptionRules();
  optionGroups.forEach(group => {
    if (!isClassOptionRequirementMet(group)) return;
    if (isManualFeatManagementEnabled() && group.featChoice) return;
    const count = group.ids.filter(id => document.getElementById(id)?.checked).length;
    const limit = window.getClassOptionLimit(group, getClassFeatureClassLevel(group.className));
    if (count === limit || (group.exclusive && count)) return;
    const target = group.ids.find(id => Boolean(document.getElementById(id)?.checked) === (count > limit));
    pushGeneral({
      message: group.exclusive ? `${group.label}尚未選擇。`
        : count > limit ? `${group.label}已選 ${count} 項，超過目前上限 ${limit} 項。`
        : `${group.label}尚未選完（${count}/${limit}）。`,
      tab: "basic",
      selector: group.ids.map(id => `#${id}`).join(", "),
      focusSelector: `#${target || group.ids[0]}`
    });
  });

  // 技能／工具熟練與專精的缺項由 proficiency-check.js 依來源配對（不適用或沒載入時為 null，專精退回只比總數）。
  const proficiencyIssues = window.ProficiencyCheck?.getIssues() ?? null;
  (proficiencyIssues || []).forEach(pushGeneral);
  // 兼職的語言也按職業檢查。固定語言先算，讓提醒指向可以改選的那一格。
  const seenLanguages = new Set([...baseLanguageIds.map(getBaseLanguageValue),
    ...Array.from(document.querySelectorAll("#extra-language-container select:not([data-language-choice])"), select => select.value)]);
  const seenMasteries = new Set();
  classEntries.forEach((entry, index) => getClassPickIssues(entry.classId, entry.level, {
    skipExpertise: Boolean(proficiencyIssues) || index > 0, seenLanguages, seenMasteries
  }).forEach(pushGeneral));

  if (window.hasClassFeature?.(selectedClass, "druid-circle-of-the-land-spells", selectedLevel) && !(document.getElementById("druid-land")?.value || "").trim()) {
    pushGeneral({
      message: `${classPrefix(selectedClass)}大地結社地貌尚未選擇。`,
      tab: "basic",
      selector: "#druid-land",
      focusSelector: "#druid-land"
    });
  }
  // 兼職德魯伊的地貌（存在那一筆的 options.values["druid-land"]，下拉在數值頁那一組）。
  (window.getCharacterMulticlassState?.()?.classes || []).forEach((entry, index) => {
    if (entry.classId !== "druid" || !classEntries.some(item => item.classId === "druid")) return;
    if (!window.hasClassFeature?.("druid", "druid-circle-of-the-land-spells", window.getCharacterClassLevel?.("druid") || 0, window.getSelectedSubclassId?.("druid") || "")) return;
    if (typeof entry.options?.values?.["druid-land"] === "string" && entry.options.values["druid-land"]) return;
    pushGeneral({
      message: `${classPrefix("druid")}大地結社地貌尚未選擇。`,
      tab: "basic",
      selector: `#multiclass-druid-land-${index}`,
      focusSelector: `#multiclass-druid-land-${index}`
    });
  });

  optionSelects.forEach(({ id, label, fallbackSave }) => {
    const select = document.getElementById(id);
    if (!isClassOptionControlAvailable(id) || select?.value || (fallbackSave && select?.closest(".feature-choice-card")?.hidden)) return;
    pushGeneral({
      message: `${label}尚未選擇。`,
      tab: "basic",
      selector: `#${id}`,
      focusSelector: `#${id}`
    });
  });

  if (!isManualFeatManagementEnabled()) {
    getFeatChoiceSpecs()
      .filter(spec => spec.active && (spec.source === "class" || spec.source === "invocation"))
      .forEach(spec => {
        const id = getFeatChoiceId(spec.key);
        if (!(document.getElementById(id)?.value || "").trim()) {
          const selector = spec.userClassFeat ? `#derived-feat-${spec.key}` : `#${id}`;
          pushGeneral({ message: `${spec.classId ? classPrefix(spec.classId) : ""}${spec.label}尚未選擇。`, tab: "basic", selector,
            ...(spec.userClassFeat ? { focusSelector: selector } : {}) });
        }
      });

  }

  if (!manualSpells && hasBardMagicalDiscoveries() && getBardMagicalDiscoveryDerivedSpellSpecs().length < BARD_MAGICAL_DISCOVERY_SLOT_COUNT) {
    pushGeneral({
      message: "吟遊詩人魔法發現法術尚未選完。請選擇 2 個符合條件且不重複的法術。",
      tab: "basic",
      selector: "#bard-magical-discoveries",
      focusSelector: "#bard-magical-discoveries select"
    });
  }

  getMissionCantripChoices().forEach(({ checkboxId, label }) => {
    const id = `${checkboxId}-cantrip`;
    const owner = getClassOptionRules().availability.get(checkboxId)?.className || "";
    if (manualSpells || !classEntries.some(entry => entry.classId === owner) || !document.getElementById(checkboxId)?.checked || document.getElementById(id)?.value) return;
    pushGeneral({ message: `${classPrefix(owner)}${label}尚未選擇。`, tab: "basic", selector: `#${id}`, focusSelector: `#${id}` });
  });

  // 下拉選單只需職業與等級即可預選；未選提示仍等四項角色選擇都完成才出現。
  if (!manualSpells && isCharacterCoreSelectionComplete()) getLevelUpCantripStates().filter(state => !state.entry).forEach(state => pushGeneral({
    message: `${state.classLabel} ${state.level} 級額外戲法尚未選擇。`,
    tab: "basic",
    selector: `#${state.selectId}`,
    focusSelector: `#${state.selectId}`
  }));

  if (!manualSpells) classEntries.forEach(entry => getClassFeatureCantripChoices(entry.classId).forEach(({ checkboxId, level, label, sourceKey, keys }) => {
    if (entry.level < level || !document.getElementById(checkboxId)?.checked) return;
    const choices = window.SpellManagement?.collectClassFeatureCantrips() || {};
    const missingIndex = keys.findIndex(key => !choices[key]);
    if (missingIndex < 0) return;
    // 戲法選單只在角色能力視窗開啟時建立（勾選框下方）；以勾選框定位頁籤，高亮全部戲法選單。
    pushGeneral({
      message: `${classPrefix(entry.classId)}${label}戲法尚未選完。`,
      tab: "basic",
      choiceSelector: `#${checkboxId}`,
      selector: `#${checkboxId}`,
      highlightSelector: `[data-class-feature-additional="${sourceKey}"] select`,
      focusSelector: `#class-feature-linked-${sourceKey}-${missingIndex}`
    });
  }));

  // 能力自選法術（spellChoices）：選單只在角色能力視窗建立；以能力段落定位，高亮這個能力的選單。每個職業各自（兼職 C3-a）。
  if (!manualSpells) classEntries.forEach(entry => {
    const spellChoices = window.getClassSpellChoices?.(entry.classId, entry.level) || [];
    const containerId = getClassFeatureContainer(entry.classId)?.id || "classFeatures";
    spellChoices.forEach(choice => {
    const context = choice.defaultCantrip ? getClassCantripChoiceContext(choice) : null;
    if (context?.automatic) return;
    const chosen = window.SpellManagement?.collectClassFeatureCantrips() || {};
    const missingIndex = choice.slots.findIndex(slot => !getClassSpellChoiceCandidates(entry.classId, choice, slot.ring, context)
      .some(spell => spell.spellId === chosen[slot.key]));
    if (missingIndex < 0) return;
    const section = `#${containerId} section[data-feature-id="${choice.featureId}"]`;
    // 同名能力出現在多個等級（契術師幽玄祕傳 11／13／15／17 級）時，提醒加上這一格的環階。
    const ringNote = spellChoices.filter(other => other.label === choice.label).length > 1 ? `（${choice.slots[missingIndex].ring} 環）` : "";
    pushGeneral({
      message: choice.defaultCantrip ? `${choice.label}的額外戲法尚未選擇。`
        : `${window.getClassRules?.(entry.classId)?.name || ""}${choice.label}${ringNote}${choice.label.endsWith("法術") ? "" : "法術"}尚未選完。`,
      tab: "basic",
      choiceSelector: section,
      selector: section,
      highlightSelector: `[data-class-feature-additional="class-${choice.featureId}"] select`,
      focusSelector: `#class-feature-linked-class-${choice.featureId}-${missingIndex}`
    });
    });
  });

  if (!manualSpells && classEntries.some(entry => entry.classId === "warlock")) {
    const missingCantripTarget = getInvocationCantripSelects().find(select => {
      const checkbox = document.getElementById(select.dataset.checkboxId || "");
      return checkbox?.checked && !checkbox.disabled && (!select.value || isMissingCustomSpellValue(select.value));
    });
    if (missingCantripTarget) {
      const { name } = getInvocationCantripOption(missingCantripTarget);
      // 原始選單是隱藏的；畫面上操作的是角色能力視窗內同步的選單。
      const linkedSelector = `[data-class-feature-additional="${missingCantripTarget.id}"] select`;
      pushGeneral({
        message: missingCantripTarget.value ? `找不到${name}套用的自創戲法。` : `${name}套用的戲法尚未選擇。`,
        tab: "basic",
        choiceSelector: `#${missingCantripTarget.id}`,
        selector: `#${missingCantripTarget.id}`,
        highlightSelector: linkedSelector,
        focusSelector: linkedSelector
      });
    }
  }

  if (classEntries.some(entry => entry.classId === "sorcerer" && entry.level >= 2)) {
    const metamagicCount = getCheckedMetamagicNames().length + (window.UserContent?.getClassOptionCount?.("metamagic")?.effective || 0);
    const metamagicLimit = getMetamagicSelectionLimit();
    if (metamagicCount < metamagicLimit) issues.push({
      reminderType: "metamagic",
      message: `術士超魔法尚未選完（${metamagicCount}/${metamagicLimit}）。`,
      tab: "basic",
      selector: "#metamagicOptions input[data-metamagic-name]:not(:checked)",
      highlightSelector: "#metamagic-options-disclosure > summary",
      focusSelector: "#metamagicOptions input[data-metamagic-name]:not(:checked)"
    });
  }

  if (classEntries.some(entry => entry.classId === "warlock")) {
    const invocationInputs = Array.from(document.querySelectorAll("#eldritch-invocations-output input[data-invocation-name]"));
    const invocationCount = invocationInputs.filter(isEffectiveInvocationInput).length + (window.UserContent?.getClassOptionCount?.("invocations")?.effective || 0);
    const invocationLimit = getWarlockInvocationSelectionLimit();
    if (invocationInputs.length && invocationCount < invocationLimit) issues.push({
      reminderType: "invocations",
      message: `契術師魔能祈喚尚未選完（${invocationCount}/${invocationLimit}）。`,
      tab: "basic",
      selector: "#eldritch-invocations-output input[data-invocation-name]:not(:checked)",
      highlightSelector: "#invocation-options-disclosure > summary",
      focusSelector: "#eldritch-invocations-output input[data-invocation-name]:not(:checked)"
    });
  }

  // 自訂子職：已取得的能力玩家選還沒選完、不在清單、多出來，選項清單沒選完或超過。前往職業頁那個下拉或勾選框（升級時的選擇視窗也列出那一段）。
  (window.UserContent?.getSubclassPickIssues?.() || []).forEach(pushGeneral);

  // 自創背景（第 8 步）：起源專長找不到。前往數值頁的背景選單。
  (window.UserContent?.getBackgroundIssues?.() || []).forEach(issue => issues.push({
    reminderType: "general", message: issue.message, tab: "basic", selector: "#background", focusSelector: "#background", highlightSelector: "#background"
  }));

  // 自訂種族（5a）：已取得的特質的玩家選還沒選完、不在清單。前往數值頁的種族選單（下拉在角色能力的種族頁）。
  (window.UserContent?.getRacePickIssues?.() || []).forEach(issue => issues.push({
    reminderType: "general", message: issue.message, tab: "basic", selector: "#race", focusSelector: "#race", highlightSelector: "#race"
  }));

  // 自訂魔能祈喚、超魔法（4d）：作品找不到、超過數量。
  (window.UserContent?.getClassOptionIssues?.() || []).forEach(issue => {
    const view = USER_CLASS_OPTION_VIEWS[issue.listKey];
    issues.push({
      reminderType: `user-class-options-${issue.listKey}`,
      message: issue.message,
      tab: "basic",
      selector: `#${view.output} input[data-user-class-option]:checked`,
      highlightSelector: issue.listKey === "invocations" ? "#invocation-options-disclosure > summary" : "#metamagic-options-disclosure > summary",
      focusSelector: `#${view.output} input[data-user-class-option]:checked`
    });
  });

  // 選項庫（21.37）：超過數量、找不到的選項、不能重複選、還可以再選；這台裝置沒有的庫。
  (window.UserContent?.getOptionLibraryIssues?.() || []).forEach(issue => {
    if (!issue.libraryId) {
      pushGeneral({ message: issue.message });
      return;
    }
    const block = `[data-option-library="${issue.libraryId}"]`;
    const target = issue.kind === "feat" ? `#feats-area ${block}` : issue.kind === "race" ? `#raceFeatures ${block}` : `#character-features ${block}`;
    issues.push({ reminderType: `option-library-${issue.libraryId}`, message: issue.message, tab: "basic", selector: target, highlightSelector: target,
      focusSelector: `${target} input:not(:disabled)` });
  });

  return issues;
}
