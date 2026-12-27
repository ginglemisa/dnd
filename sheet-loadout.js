const attackCalculationDetails = { main: null, off: null };

// 有武器精通選擇（內容檔 picks 的 weaponMastery）的職業才顯示武器的精通標籤。
// 效果來源給了武器精通名額（getActiveEffectSummary() 的 weaponMastery）也算。
function hasWeaponMasteryFeature() {
  return getCharacterClassEntries().some(entry =>
    (window.getClassPicks?.(entry.classId, entry.level, { kind: "weaponMastery", subclassId: entry.subclassId }) || []).length > 0)
    || (window.getActiveEffectSummary?.()?.weaponMastery || 0) > 0;
}

function normalizeWeaponRuleName(value) {
  return String(value || "").trim().replace(/\s*[（(].*$/u, "");
}

// 精通與限回合的武器效果都以裝備為準。只有手填且沒有裝備可用時才認攻擊名稱。
function getAttackWeaponName(hand) {
  const select = document.getElementById(hand === "main" ? "mainHand" : "offHand");
  if (select && !select.disabled && select.value) return select.value;
  return isWeaponAttackAutomationEnabled() ? "" : document.getElementById(`atk-${hand}-name`)?.value.trim() || "";
}

// 職業頁或效果來源真的選了這把武器的精通。
function isWeaponMasteryChosen(hand) {
  const weapon = getWeaponOrShieldByName(getAttackWeaponName(hand));
  return Boolean(weapon) && (window.getSelectedWeaponMasteries?.() || new Set()).has(getEquipmentRuleName(weapon));
}

function getWeaponMasteryReplacements(masteries) {
  if (!masteries.length) return [];
  return [...new Set(getCharacterClassEntries(null, { blank: 0 }).flatMap(entry =>
    window.getClassMasteryOptions(entry.classId, entry.level, entry.subclassId)))]
    .filter(name => !masteries.includes(name));
}

// 限自己回合的效果跟著武器顯示，不寫入攻擊備註，也不改藉機攻擊的常態觸及。
function buildTurnWeaponNote(hand, masteries, attack, { tabletop = false, replacements } = {}) {
  const weapon = getWeaponDefinition(getAttackWeaponName(hand));
  if (weapon?.kind !== "melee") return null;
  const feature = getCharacterClassEntries(null, { blank: 0 }).flatMap(({ classId, subclassId, level }) =>
    window.getClassFeatureRules(classId, subclassId).filter(item => item.level <= level && item.turnWeapon))
    .find(item => item.turnWeapon.properties.some(id => weapon.properties.includes(id)));
  if (!feature) return null;
  const { reachBonus, additionalMasteries } = feature.turnWeapon;
  const reach = (weapon.properties.includes("reach") ? 10 : 5) + reachBonus;
  const note = document.createElement("div");
  note.className = "weapon-turn-note";
  const title = document.createElement("strong");
  title.textContent = feature.name;
  note.append(title, `　僅限你的回合，觸及 ${reach} 呎。`);
  if (!masteries.length) return note;

  // 魔法武器可能有多項精通，戰術大師另能替換。只有確定使用哪一項時才能排除同名選項。
  const choices = [...masteries, ...(replacements || getWeaponMasteryReplacements(masteries))];
  const extra = additionalMasteries.filter(name => choices.some(choice => choice !== name));
  if (!extra.length) return note;
  const line = document.createElement("div");
  line.append("命中並發動精通時，可再用 ");
  for (const [index, mastery] of extra.entries()) {
    if (index) line.append(" 或 ");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "weapon-rule-link weapon-rule-link--mastery";
    button.textContent = mastery;
    button.dataset.weaponRuleKind = "mastery";
    button.dataset.weaponRule = mastery;
    button.setAttribute("aria-label", `額外精通：${mastery}，點擊查看說明`);
    line.append(button);
  }
  line.append(choices.length > 1 ? "，不能與這次發動的精通相同。" : "。");
  if (attack && [...masteries, ...extra].includes("失衡")) {
    const effects = tabletop ? window.TabletopMode.getMagicEffects() : undefined;
    const form = tabletop && window.TabletopMode.getShapeForm();
    const score = form && ["str", "dex", "con"].includes(attack.ability)
      ? form.abilities[attack.ability] : window.getEffectiveAbilityValue(attack.ability, effects);
    if (/^[+-]?\d+$/u.test(String(score)) && Number.isInteger(attack.abilityModifier)) {
      const dc = 8 + attack.abilityModifier + getProficiencyBonus(effects);
      const save = document.createElement("span");
      save.textContent = `若用失衡，目標進行 DC ${dc} 體質豁免。`;
      line.append(save);
    }
  }
  note.append(line);
  return note;
}

// 精通標籤只顯示在職業頁武器精通選單選了的武器；一個都沒選（例如舊存檔）時，熟練的武器都顯示並由缺項提醒補選。
function updateWeaponMasteryBadges() {
  const canUseMastery = hasWeaponMasteryFeature();
  const selectedMasteries = window.getSelectedWeaponMasteries?.() || new Set();
  ["main", "off"].forEach(hand => {
    const badge = document.getElementById(`atk-${hand}-mastery`);
    if (!badge) return;
    const weaponName = getAttackWeaponName(hand);
    const weapon = getWeaponOrShieldByName(weaponName);
    const mastery = canUseMastery && getEquipmentRuleName(weapon) !== "盾牌" && hasMeaningfulEquipmentValue(weapon?.精通)
      && (!selectedMasteries.size || selectedMasteries.has(getEquipmentRuleName(weapon)))
      ? String(weapon.精通).trim()
      : "";
    badge.hidden = !mastery;
    badge.textContent = mastery;
    const masteries = mastery ? getWeaponMasteryNames(weapon) : [];
    badge.dataset.weaponRule = masteries[0] || "";
    badge.dataset.masteries = JSON.stringify(masteries);
    badge.setAttribute("aria-label", mastery ? `${weaponName}的${mastery}精通，點擊查看說明` : "");
    // 摘要保留武器規則入口。職業或專長改選時，同步標明這一手尚未選取的精通。一個都沒選時也算未選。
    document.querySelectorAll(`#equipment-loadout-summary-content [data-mastery-hand="${hand}"]`).forEach(button => {
      button.textContent = (mastery && isWeaponMasteryChosen(hand) ? "精通：" : "未選精通：") + button.dataset.weaponRule;
    });
    const card = badge.closest(".weapon-attack-card");
    if (card) {
      card.querySelector(".weapon-turn-note")?.remove();
      const attack = isWeaponAttackAutomationEnabled() ? attackCalculationDetails[hand] : null;
      const note = buildTurnWeaponNote(hand, masteries, attack);
      if (note) card.append(note);
    }
  });
}

function getSummaryWeaponProperties(weapon) {
  return [weapon?.屬性1, weapon?.屬性2, weapon?.屬性3, weapon?.屬性4]
    .filter(Boolean)
    .map(value => String(value))
    .map(value => value.replace(/^(彈藥\s*[（(][^；;）)]*)[；;][^）)]*([）)])/u, "$1$2"))
    .filter(hasMeaningfulEquipmentValue);
}

function getSummaryWeaponType(weapon) {
  return isRangedWeapon(weapon) || weapon?.名稱 === IMPROVISED_THROWN_LABEL ? "遠程" : "近戰";
}

function hasMeaningfulEquipmentValue(value) {
  const normalized = String(value || "").trim();
  return Boolean(normalized) && normalized !== "--" && normalized !== "-";
}

function buildEquipmentSummaryRow(label, name, details = [], options = {}) {
  const row = document.createElement("div");
  row.className = "equipment-summary-row";
  const nameEl = document.createElement("strong");
  nameEl.textContent = name ? `${name}：` : `${label}：`;
  row.appendChild(nameEl);
  if (details.length) {
    const detailEl = document.createElement("small");
    details.forEach((detail, index) => {
      if (index) detailEl.append("、");
      if (detail?.ruleKind && detail?.ruleName) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = `weapon-rule-link weapon-rule-link--${detail.ruleKind}`;
        link.textContent = detail.text;
        link.dataset.weaponRuleKind = detail.ruleKind;
        link.dataset.weaponRule = detail.ruleName;
        if (detail.masteryHand) link.dataset.masteryHand = detail.masteryHand;
        detailEl.appendChild(link);
      } else {
        detailEl.append(detail instanceof Node ? detail : detail?.text ?? detail);
      }
    });
    if (options.warningKey) {
      detailEl.append("、");
      // 顯示文字相同，說明依武器、盾牌或護甲對應 skills_example_uses 的鍵。
      const warningEl = createFeatureRuleTip(options.warningKey, "警告：未熟練");
      warningEl.classList.add("equipment-proficiency-warning");
      detailEl.appendChild(warningEl);
    }
    row.appendChild(detailEl);
  } else {
    const emptyEl = document.createElement("small");
    emptyEl.textContent = "未裝備";
    row.appendChild(emptyEl);
  }
  return row;
}

// 隱匿與劣勢沿用共用技能／規則說明。
function buildStealthPenaltyDetail(penalty) {
  const value = String(penalty).trim();
  const fragment = document.createDocumentFragment();
  fragment.append(createFeatureRuleTip("隱匿"), "懲罰：", value === "劣勢" ? createFeatureRuleTip("劣勢") : value);
  return fragment;
}

// 內容檔職業能力與種族特質（getContentAdvantages()，和角色卡圓框 A 同一份）、魔法物品與效果來源（getActiveEffectAdvantages()／getActiveEffectDisadvantages()）
// 給的無條件優勢與劣勢（getTabletopRollModes()）：
// 跑團技能按鈕、豁免、屬性、先攻格、死亡豁免與專注的「優勢」「劣勢」小標籤，滑鼠提示與報讀寫出來源。
// 同一項同時有優勢與劣勢時互相抵銷、都不標；屬性檢定連那個屬性的技能（敏捷含先攻），來源寫「大力士（專長），力量檢定」。
// 護甲與重型武器造成的劣勢（getEquipmentRollModeDisadvantages()，和角色卡圓框 D 同一份）只拿來抵銷同一項的優勢，跑團不顯示它們自己的「劣勢」標籤
// （使用者決定）；荒野形態期間不算（用野獸的數值）。標「優勢」的擲骰會先詢問擲 1 顆或 2 顆取高。角色卡改用圓框 A／D（updateRollModeMarks）。
// 回傳 { 標記鍵（技能名稱、「先攻」、save:<屬性>、check:<屬性>、deathSave、concentration）: { mode, sources } }。
function getTabletopRollModes(magic = getActiveMagicEffects(), { wildShape = false, sources, testTarget } = {}) {
  const advantages = {};
  // 職業與等級經 getCharacterClassEntries()／getCharacterTotalLevel()（兼職預備），不直接讀 #class／#level。
  const contentAdvantages = window.getContentAdvantages?.({ classes: window.getCharacterClassEntries?.() || [],
    totalLevel: window.getCharacterTotalLevel?.() || 0, race: window.TabletopMode?.getDruidForm?.() ? "" : document.getElementById("race")?.value || "" }) || {};
  [contentAdvantages, getMagicItemAdvantages(magic), window.getActiveEffectAdvantages?.(sources) || {}].forEach(source => Object.entries(source).forEach(([target, labels]) => {
    advantages[target] = [...new Set([...(advantages[target] || []), ...labels])];
  }));
  if (window.TabletopMode?.isInvisible?.(sources)) {
    advantages["先攻"] = [...new Set([...(advantages["先攻"] || []), "隱形"])];
  }
  const equipmentDisadvantages = wildShape ? {} : window.getEquipmentRollModeDisadvantages?.(getEquipmentRollModeContext(magic)) || {};
  const modes = window.combineRollModes(advantages, window.getActiveEffectDisadvantages?.(sources) || {}, equipmentDisadvantages);
  // 擲前加優勢時才需要分辨「沒有優劣勢」和「優劣相抵」。裝備劣勢仍不在跑團模式加標籤。
  if (testTarget && !modes[testTarget]) {
    if (window.combineRollModes(advantages)[testTarget]) modes[testTarget] = { mode: "canceled", sources: [] };
    else if (equipmentDisadvantages[testTarget]?.length) modes[testTarget] = { mode: "disadvantage", sources: equipmentDisadvantages[testTarget] };
  }
  return modes;
}

// 「優勢」「劣勢」小標籤：mode 是 advantage 或 disadvantage；滑鼠提示「優勢：來源、來源」，報讀接在後面。
function createRollModeTag(mode, sources) {
  const tag = document.createElement("span");
  tag.className = mode === "disadvantage" ? "magic-advantage-tag roll-disadvantage-tag" : "magic-advantage-tag";
  tag.dataset.rollMode = mode;
  const label = ROLL_MODE_LABELS[mode];
  tag.textContent = label;
  tag.title = `${label}：${sources.join("、")}`;
  const hidden = document.createElement("span");
  hidden.className = "sr-only";
  hidden.textContent = `（${sources.join("、")}）`;
  tag.appendChild(hidden);
  return tag;
}

function createMagicAdvantageTag(sources) {
  return createRollModeTag("advantage", sources);
}

// 角色卡技能頁的 ✦（和屬性格同一種 .skill-tip.ability-effect-tip，點了在規則說明浮層 #skillPopup 顯示內容）：
// - 技能名稱旁：這個技能專屬的固定加值「+5・竊賊手套」，多個來源接在同一個浮層。物品給的無條件優勢改用圓框 A（updateRollModeMarks）。
// - 技能頁標題旁：影響全部技能的效果，「所有屬性檢定 +1・幸運石」「熟練加值 +1・艾恩石（精進）」。
// 沒有物品影響的格子不加任何東西；內容沒變時不重建按鈕。
function createSkillEffectTip(title, text) {
  const tip = document.createElement("button");
  tip.type = "button";
  tip.className = "skill-tip ability-effect-tip skill-effect-tip";
  tip.dataset.skill = title;
  tip.dataset.tipText = text;
  tip.textContent = "✦";
  tip.setAttribute("aria-controls", "skillPopup");
  tip.setAttribute("aria-label", `${title}：${text}`);
  return tip;
}

function syncSkillEffectTip(container, title, text) {
  if (!container) return;
  const current = container.querySelector(":scope > .skill-effect-tip");
  if ((current?.dataset.tipText || "") === text) return;
  current?.remove();
  if (text) container.appendChild(createSkillEffectTip(title, text));
}

function updateSkillEffectTips(magic = getActiveMagicEffects()) {
  document.querySelectorAll("#tab-skills .skill-cell").forEach((cell) => {
    const skill = cell.querySelector(".skill-tip")?.dataset.skill || "";
    const parts = magic.sources.filter(source => source.skills?.[skill]).map(source => `${formatSigned(source.skills[skill])}・${source.label}`);
    syncSkillEffectTip(cell.querySelector(".skill-name"), skill, parts.join("；"));
  });
  const overall = [
    ...magic.sources.filter(source => source.checks).map(source => `所有屬性檢定 ${formatSigned(source.checks)}・${source.label}`),
    ...magic.sources.filter(source => source.proficiencyBonus).map(source => `熟練加值 ${formatSigned(source.proficiencyBonus)}・${source.label}`)
  ];
  syncSkillEffectTip(document.querySelector("#skill-bonus-section .skill-section-heading h3"), "技能", overall.join("；"));
  scheduleRollModeMarks();
}

// 永久、無條件的優勢與劣勢（getRollModeMarks）：角色卡文字右側的圓框 A／D（.roll-mode-badge，圓框沿用 .info-icon），
// 點了在規則說明浮層 #skillPopup 顯示來源。同時有優勢與劣勢時互相抵銷，不顯示；只是顯示，擲骰不會自動擲兩次。
// 位置：數值頁 STR／DEX 標題（屬性檢定）與「先攻」標題、技能頁的技能名稱與豁免名稱、動作頁兩手的「命中」。
// 自動計算開關關閉時照樣顯示；武器攻擊自動化關閉時不判斷重型武器（攻擊欄是玩家自填的）。
const ROLL_MODE_LETTERS = Object.freeze({ advantage: "A", disadvantage: "D" });
const ROLL_MODE_LABELS = Object.freeze({ advantage: "優勢", disadvantage: "劣勢" });

// 護甲與重型武器的劣勢要讀的裝備與數值（角色卡的圓框 D 與跑團的抵銷共用）。
function getEquipmentRollModeContext(magic = getActiveMagicEffects()) {
  const abilityIdsByLabel = Object.fromEntries(Object.entries(CharacterAbilityLabels).map(([id, label]) => [label, id]));
  const armorName = document.getElementById("armor")?.value || "";
  const armor = getArmorByName(armorName);
  const hands = calculateHandAttacks({ magicEffects: magic }).filter(result => result.details).map(result => ({
    key: result.key,
    weaponName: result.name,
    heavy: weaponHasProp(result.details.weapon, "重型"),
    ranged: isRangedWeapon(result.details.weapon),
    attackAbility: abilityIdsByLabel[result.details.abilityLabel] || ""
  }));
  return {
    armor: armor ? {
      name: armorName,
      trained: isArmorProficient(armor),
      // 祕銀護甲沒有隱匿劣勢（魔法物品資料的 noStealthDisadvantage）。
      stealthDisadvantage: String(armor.隱匿懲罰 || "").trim() === "劣勢" && !magic.armor.noStealthDisadvantage
    } : null,
    hands,
    abilityScores: { str: getEffectiveAbilityScore("str", magic).score, dex: getEffectiveAbilityScore("dex", magic).score },
    weaponAutomation: isWeaponAttackAutomationEnabled()
  };
}

function getRollModeContext(magic = getActiveMagicEffects()) {
  return {
    // 職業能力看各自的職業等級、種族特質看總等級；等級未填時算 0 級（沒有任何能力），沒選職業時總等級照等級欄。
    classes: getCharacterClassEntries(null, { blank: 0 }),
    totalLevel: getCharacterTotalLevel(null, { withoutClass: true, blank: 0 }),
    race: document.getElementById("race")?.value || "",
    ...getEquipmentRollModeContext(magic),
    magicAdvantages: getMagicItemAdvantages(magic),
    userAdvantages: window.getActiveEffectAdvantages?.() || {},
    userDisadvantages: window.getActiveEffectDisadvantages?.() || {}
  };
}

function createRollModeBadge(title, mode, text) {
  const badge = document.createElement("button");
  badge.type = "button";
  badge.className = "skill-tip roll-mode-badge";
  badge.dataset.rollMode = mode;
  badge.dataset.skill = title;
  badge.dataset.tipText = text;
  badge.setAttribute("aria-controls", "skillPopup");
  badge.setAttribute("aria-label", `${title}，${text}`);
  const icon = document.createElement("span");
  icon.className = "info-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = ROLL_MODE_LETTERS[mode];
  badge.appendChild(icon);
  return badge;
}

// 圓框放在 container 的 before 之前（✦ 在它後面），沒有 before 時接在最後；內容沒變時不重建按鈕。
function syncRollModeBadge(container, title, mark, before = null) {
  if (!container) return;
  const current = container.querySelector(":scope > .roll-mode-badge");
  const text = mark ? `${ROLL_MODE_LABELS[mark.mode]}：${mark[mark.mode].join("、")}` : "";
  if ((current?.dataset.tipText || "") === text) return;
  current?.remove();
  if (text) container.insertBefore(createRollModeBadge(title, mark.mode, text), before?.parentNode === container ? before : null);
}

function updateRollModeMarks(magic = getActiveMagicEffects()) {
  const marks = getRollModeMarks(getRollModeContext(magic));
  document.querySelectorAll("#tab-skills .skill-cell").forEach((cell) => {
    const skill = cell.querySelector(".skill-tip")?.dataset.skill || "";
    const name = cell.querySelector(".skill-name");
    syncRollModeBadge(name, skill, marks[skill], name?.querySelector(":scope > .skill-effect-tip"));
  });
  SAVE_ABILITY_IDS.forEach((ability) => {
    syncRollModeBadge(document.getElementById(`prof-${ability}`)?.closest(".save-name"), `${CharacterAbilityLabels[ability]}豁免`, marks[`save:${ability}`]);
  });
  syncRollModeBadge(document.getElementById("initiative-input")?.closest(".basic-combat-field")?.querySelector(".mini-stat-label"), "先攻", marks["先攻"]);
  // 屬性檢定：未受訓護甲（力量、敏捷）與給予的「力量檢定」等優勢、劣勢。
  SAVE_ABILITY_IDS.forEach((ability) => {
    const title = document.getElementById(ability)?.closest(".ability")?.querySelector(".ability-title");
    syncRollModeBadge(title, `${CharacterAbilityLabels[ability]}檢定`, marks[`check:${ability}`], title?.querySelector(":scope > .ability-effect-tip"));
  });
  ["main", "off"].forEach((hand) => {
    syncRollModeBadge(document.getElementById(`atk-${hand}-hit`)?.closest("label")?.querySelector(".weapon-attack-label"), "命中", marks[`attack:${hand}`]);
  });
}

// 任何欄位、物品欄或載入變動後排一次：同一輪的多個變動只算一次。
let rollModeMarksQueued = false;
function scheduleRollModeMarks() {
  if (rollModeMarksQueued) return;
  rollModeMarksQueued = true;
  Promise.resolve().then(() => {
    rollModeMarksQueued = false;
    updateRollModeMarks();
    // 技能頁語言區的給予語言與重複提醒（語言欄位、專長方框的選擇或專長本身變動都會經過這裡）。
    updateGrantedLanguages();
  });
}

function updateEquipmentLoadoutSummary() {
  equipmentLoadoutPending = characterUpdateDepth > 0;
  if (equipmentLoadoutPending) return;
  const content = document.getElementById("equipment-loadout-summary-content");
  if (!content) return;
  for (const id of ["mainHand", "offHand", "armor"]) syncEquipmentCaption(document.getElementById(id));
  const mainName = document.getElementById("mainHand")?.value || "";
  const offName = document.getElementById("offHand")?.value || "";
  const armorName = document.getElementById("armor")?.value || "";
  const mainWeapon = getWeaponOrShieldByName(mainName);
  const offWeapon = getWeaponOrShieldByName(offName);
  const armor = getArmorByName(armorName);
  const canUseMastery = hasWeaponMasteryFeature();
  const magic = getActiveMagicEffects();
  const magicHandOf = hand => magic.hands[hand === "main" ? "mainHand" : "offHand"];
  const handMagicDetail = (hand) => {
    const { attack, damage } = magicHandOf(hand);
    if (!attack && !damage) return "";
    return attack === damage ? `魔法 ${formatSigned(attack)}` : `魔法 命中${formatSigned(attack)}、傷害${formatSigned(damage)}`;
  };
  const shieldDetails = () => ["AC+2 (裝備/卸除需 1 個動作)", ...(magic.ac.shield && isShieldProficient() ? [`魔法 AC${formatSigned(magic.ac.shield)}`] : [])];

  // 可改傷害類型時（契約武器、氣貫拳腳、角色卡勾選的橡棍術）傷害是按鈕，點了開啟選擇視窗。
  // 魔法武器的額外傷害骰接在後面，例如「1d8 揮砍＋1d6 冷凍」。
  const extraDamageText = (hand, typeLabel) => getMagicExtraDamage(magicHandOf(hand), typeLabel).map(extra => `＋${extra.dice} ${extra.typeLabel}`).join("");
  const weaponDamageDetail = (weapon, hand) => {
    const kind = getHandDamageTypeChoiceKind(hand);
    // 徒手（武藝）：骰子由徒手骰的來源決定（專長、武藝骰、魔法物品取最大），沒有骰子時寫「1＋力量」。
    const unarmed = isUnarmedHandChoice(getEquipmentRuleName(weapon)) ? calculateUnarmedAttack({
      hand: { key: hand, usesMainHandRules: hand === "main" || isOffHandAlternateMain() }, weapon, magicHand: magicHandOf(hand), magicEffects: magic,
      strMod: getModifier("str"), dexMod: getModifier("dex"), damageTypeChoice: kind
    }).details : null;
    const ownType = unarmed ? unarmed.originalDamageType : getWeaponOwnDamageType(weapon);
    // 沒有徒手骰時寫「1＋力量」；副手不加調整值時只寫「1」，和攻擊列一致。
    const shillelaghDie = kind === "shillelagh" ? getPreparedShillelaghEffect(weapon.名稱, 0)?.damageDie : null;
    const handDie = unarmed ? (unarmed.baseDamage === "1" ? (unarmed.damageModifier === null ? "1" : `1＋${unarmed.damageAbilityLabel || unarmed.abilityLabel}`) : unarmed.baseDamage)
      : getHandWeaponDice(weapon, hand, shillelaghDie).baseDamage;
    // 兩種以上的徒手攻擊：傷害後面寫來源，按了開「徒手攻擊」視窗（選來源，武僧再選氣貫拳腳的類型）。
    if (unarmed?.unarmedSource) {
      const typeLabel = kind ? getWeaponDamageTypeLabel(kind, ownType) : ownType;
      const text = `${handDie} ${typeLabel}${extraDamageText(hand, typeLabel)}（${unarmed.unarmedSource.label}）`;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "weapon-damage-type-link";
      button.textContent = text;
      button.dataset.weaponDamageTypeHand = hand;
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-label", `${text}，選擇徒手攻擊來源`);
      button.addEventListener("click", () => openUnarmedStrikeDialog(kind, button));
      return button;
    }
    if (!kind) return `${handDie} ${ownType}${extraDamageText(hand, ownType)}`;
    const typeLabel = getWeaponDamageTypeLabel(kind, ownType);
    const text = `${handDie} ${typeLabel}${extraDamageText(hand, typeLabel)}`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "weapon-damage-type-link";
    button.textContent = text;
    button.dataset.weaponDamageTypeHand = hand;
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-label", `${text}，選擇${WEAPON_DAMAGE_TYPE_CHOICES[kind].label}傷害類型`);
    button.addEventListener("click", () => openWeaponDamageTypeDialog(kind, button));
    return button;
  };
  const weaponDetails = (weapon, hand, name) => {
    // 手持的非武器魔法物品：只寫類別（例如「魔杖」），加值列在下方「魔法物品」。
    const held = getHeldMagicItem(name);
    if (held) return [window.MagicItemCatalog.getCategories().find(category => category.id === window.MagicItemCatalog.get(held.id)?.category)?.label || "魔法物品"];
    if (!weapon) return [];
    if (getEquipmentRuleName(weapon) === "盾牌") return shieldDetails();
    weapon = withImprovisedThrow(withMagicWeaponEffects(weapon, magicHandOf(hand)), hand);
    const details = [
      getSummaryWeaponType(weapon),
      weaponDamageDetail(weapon, hand),
      handMagicDetail(hand),
      ...getSummaryWeaponProperties(weapon).map(property => ({
        text: property,
        ruleKind: "property",
        ruleName: normalizeWeaponRuleName(property)
      }))
    ].filter(Boolean);
    // 沒有武器精通的職業不列精通。
    if (canUseMastery && hasMeaningfulEquipmentValue(weapon.精通)) {
      getWeaponMasteryNames(weapon).forEach(name => details.push({
        text: `精通：${name}`, ruleKind: "mastery", ruleName: name, masteryHand: hand
      }));
    }
    // 魔法武器的武器說明（hints 的 panel: weapon）。
    details.push(...magicHandOf(hand).notes);
    return details;
  };
  const armorDetails = armor ? [
    `AC ${armor.AC}`,
    magic.ac.armor ? `魔法 AC${formatSigned(magic.ac.armor)}` : "",
    // 祕銀護甲沒有力量需求，也不會讓隱匿有劣勢。
    hasMeaningfulEquipmentValue(armor.力量需求) && !magic.armor.noStrengthRequirement ? `力量需求 ${String(armor.力量需求).replace(/^力量\s*/u, "")}` : "",
    hasMeaningfulEquipmentValue(armor.隱匿懲罰) && !magic.armor.noStealthDisadvantage ? buildStealthPenaltyDetail(armor.隱匿懲罰) : ""
  ].filter(Boolean) : [];
  const weaponWarning = (weapon, hand) => {
    if (!weapon) return "";
    if (getEquipmentRuleName(weapon) === "盾牌") return isShieldProficient() ? "" : "盾牌未熟練";
    // 臨時武器沒有熟練是常態，不標警示（命中的計算浮層寫出來）。
    if (isImprovisedWeaponName(getEquipmentRuleName(weapon))) return "";
    return isHandWeaponProficient(weapon, magicHandOf(hand)) || isPactWeaponHand(hand) ? "" : "武器未熟練";
  };
  const mainWeaponWarning = weaponWarning(mainWeapon, "main");
  const offWeaponWarning = weaponWarning(offWeapon, "off");
  const armorWarning = armor && !isArmorProficient(armor) ? "護甲未熟練" : "";

  const summaryRows = [
    mainName && buildEquipmentSummaryRow("主手", getHandDisplayName("main", mainName), weaponDetails(mainWeapon, "main", mainName), { warningKey: mainWeaponWarning }),
    offName && buildEquipmentSummaryRow(isOffHandAlternateMain() ? "主手2" : "副手", getHandDisplayName("off", offName), weaponDetails(offWeapon, "off", offName), { warningKey: offWeaponWarning }),
    isOffHandAlternateMain() && isEffectiveEquippedShield() && buildEquipmentSummaryRow("盾牌", getMain2ShieldLabel(), shieldDetails()),
    armorName && buildEquipmentSummaryRow("護甲", formatEquipmentName(armorName), armorDetails, { warningKey: armorWarning }),
    magic.sources.length && buildEquipmentSummaryRow("魔法物品", "魔法物品", magic.sources.map(source => [
      source.label, source.ac ? `AC${formatSigned(source.ac)}` : "", source.saves ? `豁免${formatSigned(source.saves)}` : "",
      source.spellAttack ? `法術命中${formatSigned(source.spellAttack)}` : "", source.spellSaveDc ? `法術DC${formatSigned(source.spellSaveDc)}` : "",
      source.spellDamage ? `法術傷害${formatSigned(source.spellDamage)}` : "", source.spellHealing ? `法術治療量+${source.spellHealing}` : "",
      ...Object.entries(source.skills || {}).map(([skill, bonus]) => `${skill}${formatSigned(bonus)}`),
      source.checks ? `屬性檢定${formatSigned(source.checks)}` : "", source.proficiencyBonus ? `熟練加值${formatSigned(source.proficiencyBonus)}` : "",
      source.hitPointsFixed ? `生命值上限${formatSigned(source.hitPointsFixed)}` : "",
      source.hitPointsPerLevel ? `生命值上限每級${formatSigned(source.hitPointsPerLevel)}` : "",
      source.initiative ? `先攻${formatSigned(source.initiative)}` : "", source.speed ? `速度${formatSigned(source.speed)}呎` : ""
    ].filter(Boolean).join(" ")))
  ].filter(Boolean);
  // 摘要重建時保留傷害按鈕的焦點（選擇視窗關閉後回到同一手的按鈕）。
  const focusedHand = content.contains(document.activeElement) ? document.activeElement.dataset.weaponDamageTypeHand : "";
  content.replaceChildren(...summaryRows);
  document.getElementById("equipment-proficiency-indicator").hidden = !(mainWeaponWarning || offWeaponWarning || armorWarning);
  if (focusedHand) content.querySelector(`[data-weapon-damage-type-hand="${focusedHand}"]`)?.focus();
  const acValue = document.getElementById("equipment-current-ac-value");
  if (acValue) acValue.textContent = getSheetArmorClassText() || "—";
  syncEquipmentAcCalculationTrigger();
  updateSkillEffectTips(magic);
  updateWeaponMasteryBadges();
  window.ShareReadonly?.onEquipmentChanged();
}
