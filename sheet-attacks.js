// 跑團的武器強化跟著物品走。未連結物品欄的手持欄位只能用原手別及名稱辨識。
function getSpellWeaponTarget(hand, { sacred = false } = {}) {
  if (hand !== "main" && hand !== "off") return null;
  const slot = hand + "Hand";
  const weaponName = document.getElementById(slot)?.value;
  const weapon = weaponName && getWeaponOrShieldByName(weaponName);
  if (!weapon || getEquipmentRuleName(weapon) === "盾牌" || isUnarmedHandChoice(getEquipmentRuleName(weapon))) return null;
  // 祝聖武器也能用在魔法武器上，但必須是手中一把近戰武器。融入形態的裝備無法使用。
  if (sacred) {
    if (getWeaponDefinition(weapon)?.kind !== "melee"
      || (window.TabletopMode?.getShapeForm?.() && window.TabletopMode.getShapeEquipment()[hand] !== "wear")) return null;
  } else if (window.MagicItemCatalog?.resolveEquipmentName(weaponName)) return null;
  const weaponUid = window.Inventory?.entries().find(entry => entry.slot === slot)?.uid || "";
  return { weaponHand: hand, weaponName, weaponUid };
}

function matchesSpellWeapon(cast, hand, options) {
  const current = getSpellWeaponTarget(hand, options);
  return Boolean(current && cast && cast.weaponName === current.weaponName && (cast.weaponUid
    ? cast.weaponUid === current.weaponUid : !current.weaponUid && cast.weaponHand === hand));
}

// 動作命中傷害
// options.shillelaghHand：跑團模式依橡棍術持續效果指定生效的一手（null 為不生效）；沒給時依角色卡的「☐橡棍術」。
// options.magicEffects：要用的魔法物品效果（荒野形態傳 TabletopMode.getMagicEffects()，依變身時每一格的選擇）；沒給時是目前全部生效的物品。
// options.ignoreMagicEffects：完全不算魔法物品的武器效果（武器資料本身的比較用）。
function calculateHandAttacks(options = {}) {
  const featIds = new Set(getFeatUsageEntries().filter(entry => entry.usable).map(entry => entry.value));
  const shillelaghTargetHand = Object.hasOwn(options, "shillelaghHand") ? options.shillelaghHand : getSheetShillelaghHand();
  const offHandAsMain = isOffHandAlternateMain();
  const magicEffects = options.magicEffects || getActiveMagicEffects();
  const magicHands = magicEffects.hands;
  const hands = [
    { key: "main", selectId: "mainHand", prefix: "atk-main", usesMainHandRules: true },
    { key: "off", selectId: "offHand", prefix: "atk-off", usesMainHandRules: offHandAsMain }
  ];
  return hands.map(hand => {
    const weaponName = document.getElementById(hand.selectId).value;
    // 魔法加值跟著那一手的武器（荒野形態時那一手選了持用才有，見 options.magicEffects）。
    const magicHand = options.ignoreMagicEffects ? null : magicHands[hand.selectId];
    // 魔法武器改變的傷害類型、靈巧、投擲與徒手打擊直接換進武器資料，下面的判斷都讀換過的資料；投擲的臨時武器換成「臨時武器（投擲）」。
    const weapon = withImprovisedThrow(withMagicWeaponEffects(getWeaponOrShieldByName(weaponName), magicHand), hand.key);
    // 手持的非武器魔法物品（魔杖等）沒有攻擊列。
    if (getHeldMagicItem(weaponName)) return { ...hand, name: "", hit: "", damage: "", details: null };
    if (!weapon || getEquipmentRuleName(weapon) === "盾牌") {
      return { ...hand, name: formatEquipmentName(weaponName), hit: "", damage: "", details: null };
    }
    const strMod = options.strModifier ?? getModifier("str", magicEffects);
    const dexMod = options.dexModifier ?? getModifier("dex", magicEffects);
    const abilityOverride = options.attackAbility?.hand === hand.key ? options.attackAbility : null;
    if (isUnarmedHandChoice(getEquipmentRuleName(weapon))) {
      return { ...hand, ...calculateUnarmedAttack({ hand, weapon, magicHand, magicEffects, strMod, dexMod,
        tabletop: options.tabletop, effectSources: options.effectSources, abilityOverride, forceDamageAbility: options.forceDamageAbility,
        damageTypeChoice: getHandDamageTypeChoiceKind(hand.key, { shillelaghHand: shillelaghTargetHand }) }) };
    }
    const isRanged = isRangedWeapon(weapon);
    const isDexEligible = weaponHasProp(weapon, "靈巧");
    // 臨時武器：近戰用力量，投擲用敏捷（使用者決定）；熟練只有被給予臨時武器熟練才算（isWeaponProficient）。
    const improvised = isImprovisedWeaponName(getEquipmentRuleName(weapon));
    const improvisedThrown = weapon.名稱 === IMPROVISED_THROWN_LABEL;
    const pb = getProficiencyBonus(magicEffects);
    const pactWeapon = isPactWeaponHand(hand.key);
    const originalDamageType = getWeaponOwnDamageType(weapon);
    const damageTypeChoice = getHandDamageTypeChoiceKind(hand.key, { shillelaghHand: shillelaghTargetHand });
    const damageType = damageTypeChoice ? getWeaponDamageTypeLabel(damageTypeChoice, originalDamageType) : originalDamageType;
    const proficient = pactWeapon ? true : isHandWeaponProficient(weapon, magicHand, magicEffects);
    const shillelaghEffect = hand.key === shillelaghTargetHand
      ? getPreparedShillelaghEffect(weaponName, strMod, damageType, magicEffects)
      : null;
    const { useMartialArts, baseDamage, versatileDie, usesVersatileDie, thrownDie } =
      getHandWeaponDice(weapon, hand.key, shillelaghEffect?.damageDie, options.tabletop);

    let ability = "str";
    let abilityLabel = "力量";
    let attackAbilityMod = strMod;
    if (shillelaghEffect) {
      attackAbilityMod = shillelaghEffect.abilityModifier;
      abilityLabel = shillelaghEffect.abilityLabel;
      if (attackAbilityMod > strMod) ability = document.getElementById("spellcasting-ability")?.value || "";
    }
    const useDex = useMartialArts ? dexMod > attackAbilityMod
      : !shillelaghEffect && (improvisedThrown || (isDexEligible ? dexMod > strMod : isRanged));
    if (useDex) {
      ability = "dex";
      abilityLabel = "敏捷";
      attackAbilityMod = dexMod;
    }
    const charismaMod = getModifier("cha", magicEffects);
    if (pactWeapon && (!shillelaghEffect || useMartialArts) && charismaMod > attackAbilityMod) {
      ability = "cha";
      abilityLabel = "魅力";
      attackAbilityMod = charismaMod;
    }
    if (abilityOverride) {
      ability = abilityOverride.id;
      abilityLabel = window.CharacterAbilityLabels?.[ability] || "施法屬性";
      attackAbilityMod = abilityOverride.modifier;
    }

    // 效果來源的攻擊加值（第 7 步）：遠程看武器定義（同箭術：投擲的近戰武器、臨時武器算近戰）；傷害和魔法加值一樣，副手不加調整值時照加。
    const sacred = options.effectSources?.find(entry => entry.source.builtin && entry.source.id === "paladin-sacred-weapon"
      && entry.state === "paladin-sacred-weapon");
    const sacredWeapon = sacred && matchesSpellWeapon(window.TabletopMode.getActiveStateRecord(sacred.state)?.weapon, hand.key, { sacred: true });
    const effectAttack = getEffectAttackBonuses(magicEffects, isRanged, {
      ability, meleeWeapon: getWeaponDefinition(weapon)?.kind === "melee",
      sources: sacred && !sacredWeapon ? options.effectSources.filter(entry => entry !== sacred) : options.effectSources
    });
    const cast = options.concentrationCast;
    const buff = cast?.weaponHand && window.SpellCatalog.getWeaponBuff(cast.spellId, cast.effectiveLevel);
    if (buff && matchesSpellWeapon(cast, hand.key)
      && window.SpellCatalog.getSelectableCastDamageTypes(cast.spellId).includes(cast.damageType)) {
      const label = window.SpellCatalog.getSpell(cast.spellId).nameZh;
      effectAttack.attack += buff.bonus;
      effectAttack.sources.push({ label, attack: buff.bonus, damage: 0 });
      effectAttack.extraDamage.push({ label, dice: buff.formula, type: cast.damageType, ...(cast.maxDamage && { maximize: true }) });
    }
    const featDamage = getFeatWeaponDamage(featIds, hand.key, weapon, versatileDie);
    for (const feat of featDamage) {
      if (!feat.bonus || feat.thrownOnly) continue;
      effectAttack.damage += feat.bonus;
      effectAttack.sources.push({ label: feat.label, attack: 0, damage: feat.bonus });
    }
    const thrownBonus = featDamage.reduce((sum, feat) => sum + (feat.thrownOnly ? feat.bonus : 0), 0);
    const magicAttack = (magicHand?.attack || 0) + effectAttack.attack;
    const magicDamage = (magicHand?.damage || 0) + effectAttack.damage;
    // 箭術（遠程命中 +2）寫在專長內容檔的給予，算在效果來源的攻擊加值裡。
    const hitBonus = attackAbilityMod + (proficient ? pb : 0) + magicAttack;
    const hit = formatSigned(hitBonus);
    // 傷害部分
    // 武藝可換骰及改用敏捷，但不讓輕型武器的額外攻擊多加一次正值調整值。
    const shouldApplyDamageMod = Boolean(abilityOverride && options.forceDamageAbility)
      || (useMartialArts && !isLightExtraAttack(hand.key, weapon))
      || shouldApplyDamageModForSummary(hand.key, featDamage.some(feat => feat.ability), attackAbilityMod, hand.usesMainHandRules);
    // 額外傷害骰的「同武器類型」跟著這一手最後的傷害類型（橡棍術、契約武器等改過的類型）。
    const extraDamage = getMagicExtraDamage(magicHand, shillelaghEffect?.damageType || damageType, effectAttack.extraDamage);
    const damage = formatWeaponDamage(`${baseDamage} ${shillelaghEffect?.damageType || damageType}`,
      (shouldApplyDamageMod ? attackAbilityMod : 0) + magicDamage, extraDamage);
    return {
      ...hand,
      name: improvisedThrown ? IMPROVISED_THROWN_LABEL : formatEquipmentName(weaponName),
      hit,
      damage,
      details: {
        weapon,
        ...(sacredWeapon && { sacredWeapon: sacred.source.label }),
        ability,
        abilityLabel,
        abilityModifier: attackAbilityMod,
        // 武藝讓武僧武器可用敏捷取代力量，不代表武器有靈巧屬性。
        ...(useMartialArts && { strengthOrDexterity: true }),
        proficient,
        proficiencyBonus: proficient ? pb : 0,
        magicLabel: magicHand?.label || "",
        magicAttackBonus: magicAttack,
        magicDamageBonus: magicDamage,
        // 各魔法來源與效果來源（第 7 步）的命中、傷害加值 [{ label, attack, damage }]、額外傷害骰 [{ label, dice, typeLabel }]、武器說明。
        magicSources: [...(magicHand?.sources || []), ...effectAttack.sources],
        extraDamage,
        magicNotes: magicHand?.notes || [],
        baseDamage,
        usesVersatileDie,
        featDamage,
        thrownBonus,
        thrownDie: usesVersatileDie && weaponHasProp(weapon, "投擲") ? thrownDie : "",
        damageModifier: shouldApplyDamageMod ? attackAbilityMod : null,
        omittedOffHandModifier: !shouldApplyDamageMod && attackAbilityMod > 0,
        damageType: shillelaghEffect?.damageType || damageType,
        // 可改傷害類型的能力（WEAPON_DAMAGE_TYPE_CHOICES 的 key）與武器原本的類型，供裝備摘要與 PDF 備註使用。
        damageTypeChoice,
        originalDamageType,
        improvised,
        thrownRange: improvisedThrown ? IMPROVISED_THROWN_RANGE : "",
        hit,
        damage
      }
    };
  });
}

// 徒手打擊選「用哪一種攻擊」（規劃 20.6）：每一個生效中、帶徒手效果的來源是一種徒手攻擊，骰子、傷害類型、屬性一起換。
// 候選依顯示順序：武僧的武藝（武藝生效時，鍵 martial-arts）、效果來源的給予（getActiveEffectSources() 的 effects.unarmedStrike，
// 鍵「種類:ID」，例如 feat:user-feat-…；一般骰，雙手都空時用比較大的那顆）、魔法物品（惡魔護甲，鍵 item:<物品 id>）。
// 骰子、類型、屬性都相同的合併成一項（記住被併掉的鍵）。預設是骰子最大的（沒有骰子的算最小），一樣大時依魔法物品、給予、武藝的順序。
// 選的來源存在 #unarmedStrikeSource（空值＝預設）；不在候選裡時保留原值、計算改用預設，選單把原值標「（來源已不在）」，來源回來時自動恢復。
// 攻擊列、裝備摘要、跑團武器卡、PDF 都讀 getUnarmedStrikeChoice()。魔法物品的徒手命中、傷害加值屬於物品，選了別的來源照算（規劃 21.1）。
const UNARMED_STRIKE_SOURCE_FIELD = "unarmedStrikeSource";
const UNARMED_STRIKE_ABILITY_LABELS = Object.freeze({ str: "力量", dex: "敏捷", strOrDex: "力量、敏捷取高" });
const UNARMED_STRIKE_PRIORITY = Object.freeze({ item: 0, effect: 1, "martial-arts": 2 });

function pickHighestDice(list) {
  const best = getHighestDiceExpression(list.filter(Boolean));
  return best ? list.find(dice => parseDiceExpression(dice)?.text === best) || "" : "";
}

function getUnarmedStrikeCandidates({ martialArtsDie = "", magicUnarmed = null, tabletop = false } = {}) {
  const bothEmpty = areBothHandsEmpty();
  const candidates = [];
  if (martialArtsDie) {
    candidates.push({ key: "martial-arts", label: MONK_UNARMED_NAME, dice: martialArtsDie, diceLabel: "武藝骰", type: "bludgeoning", ability: "strOrDex", priority: UNARMED_STRIKE_PRIORITY["martial-arts"] });
  }
  (window.getActiveEffectSources?.() || []).forEach(entry => {
    const strike = entry.effects?.unarmedStrike;
    if (!strike) return;
    if (strike.condition === "unarmored" && !isUnarmoredForFeatures(tabletop && window.TabletopMode?.getWildShapeEquipmentWear?.())) return;
    const freeHands = bothEmpty ? strike.freeHandsDice || "" : "";
    const dice = pickHighestDice([strike.dice || "", freeHands]);
    const key = `${entry.source.kind}:${entry.source.id}`;
    if (candidates.some(candidate => candidate.key === key)) return;
    candidates.push({ key, label: entry.source.label, dice, diceLabel: dice && dice === freeHands && dice !== strike.dice ? `${entry.source.label}，雙手都空` : entry.source.label,
      type: strike.type || "bludgeoning", ability: strike.ability || "str", damageAbility: strike.damageAbility, priority: UNARMED_STRIKE_PRIORITY.effect });
  });
  if (magicUnarmed?.dice) {
    // 選項寫物品名稱（「惡魔護甲」，不寫基本款），計算說明照舊寫顯示名稱。
    const itemName = window.MagicItemCatalog?.get?.(magicUnarmed.itemId)?.name || magicUnarmed.label;
    candidates.push({ key: `item:${magicUnarmed.itemId || magicUnarmed.label}`, label: itemName, dice: magicUnarmed.dice, diceLabel: magicUnarmed.label,
      type: magicUnarmed.type || "bludgeoning", ability: "str", priority: UNARMED_STRIKE_PRIORITY.item });
  }
  // 有些職業可單獨改用敏捷攻擊，傷害則可保留一般徒手的 1＋力量，或另選該職業的骰式。
  const separateDamage = candidates.some(item => item.ability === "strOrDex" && item.damageAbility);
  if (separateDamage && !martialArtsDie) {
    candidates.push({ key: "unarmed", label: "一般徒手", dice: "", type: "bludgeoning", ability: "str", priority: UNARMED_STRIKE_PRIORITY.effect });
    for (const item of candidates) {
      if (item.ability !== "str") continue;
      item.ability = "strOrDex";
      item.damageAbility ||= "str";
    }
  }
  // 骰子、類型、攻擊與傷害屬性都相同的合併成一項（留第一個，被併掉的鍵記在 aliases）。
  return candidates.reduce((merged, candidate) => {
    const same = merged.find(other => (other.dice || "") === (candidate.dice || "") && other.type === candidate.type
      && other.ability === candidate.ability && other.damageAbility === candidate.damageAbility);
    if (same) {
      same.aliases.push(candidate.key);
      same.priority = Math.min(same.priority, candidate.priority);
    } else merged.push({ ...candidate, aliases: [candidate.key] });
    return merged;
  }, []);
}

// { candidates, selected（用來計算的那一項；沒有候選時 null）, saved（#unarmedStrikeSource 的值）, missing（存的來源不在候選裡）, showPicker }。
// showPicker：兩種以上，或存的來源不在、而且還有別的可用時，攻擊列旁（裝備頁）、摘要視窗與跑團的更換武器視窗出選單。
function getUnarmedStrikeChoice(params = {}) {
  const candidates = getUnarmedStrikeCandidates(params);
  const saved = document.getElementById(UNARMED_STRIKE_SOURCE_FIELD)?.value || "";
  const score = candidate => parseDiceExpression(candidate.dice)?.score ?? -1;
  const fallback = [...candidates].sort((a, b) => score(b) - score(a) || a.priority - b.priority)[0] || null;
  const chosen = saved ? candidates.find(candidate => candidate.aliases.includes(saved)) || null : null;
  const missing = Boolean(saved) && !chosen;
  return { candidates, saved, missing, selected: chosen || fallback, showPicker: candidates.length >= 2 || (missing && candidates.length >= 1) };
}

// 選項文字：「巨熊之掌（1d10 鈍擊）」；沒有骰子時只寫類型，屬性不是力量時加在後面。
function formatUnarmedStrikeCandidate(candidate) {
  const parts = [`${candidate.dice ? `${candidate.dice} ` : ""}${getDamageTypeLabel(candidate.type)}`];
  if (candidate.damageAbility) parts.push(`傷害加${UNARMED_STRIKE_ABILITY_LABELS[candidate.damageAbility]}`);
  else if (candidate.ability !== "str" && candidate.key !== "martial-arts") parts.push(UNARMED_STRIKE_ABILITY_LABELS[candidate.ability]);
  return `${candidate.label}（${parts.join("，")}）`;
}

// 存的來源不在時的名稱：專長查名稱（自訂專長在內容庫），魔法物品查目錄，其他寫「找不到的來源」。
function getMissingUnarmedStrikeSourceLabel(key) {
  const [kind, ...rest] = String(key).split(":");
  const id = rest.join(":");
  if (key === "martial-arts") return MONK_UNARMED_NAME;
  if (key === "unarmed") return "一般徒手";
  if (kind === "class" || kind === "subclass") {
    const grant = getActiveClassGrants().find(({ feature, option }) => (option?.id || feature.id) === id);
    if (grant) return grant.option?.name || grant.feature.name;
  }
  if (kind === "feat") return (window.UserContent?.getFeats?.() || []).find(feat => feat.id === id)?.name || (window.getFeatRules?.(id) ? window.getFeatName(id) : "找不到的來源");
  if (kind === "item") return window.MagicItemCatalog?.get?.(id)?.name || id || "找不到的來源";
  return "找不到的來源";
}

// 選單用的參數：主手是徒手（武藝）時看主手，否則看副手；兩手都不是時回傳 null（不出選單）。
function getUnarmedStrikePickerParams({ tabletop = false } = {}) {
  const wear = tabletop && window.TabletopMode?.getWildShapeEquipmentWear?.();
  const magic = wear ? getActiveMagicEffects({ wildShape: wear }) : getActiveMagicEffects();
  for (const [hand, slot] of [["main", "mainHand"], ["off", "offHand"]]) {
    if (wear && !wear[hand]) continue;
    const select = document.getElementById(slot);
    const name = select && !select.disabled ? select.value : "";
    if (!isUnarmedHandChoice(name)) continue;
    const monk = name === MONK_UNARMED_NAME && isMonkMartialArtsActive(name, tabletop);
    return { hand, tabletop, martialArtsDie: monk ? getMonkMartialArtsDie() : "", magicUnarmed: magic.hands[slot]?.unarmed || null };
  }
  return null;
}

function setUnarmedStrikeSource(value) {
  const field = document.getElementById(UNARMED_STRIKE_SOURCE_FIELD);
  if (!field || field.value === value) return;
  field.value = value;
  populateHandAttacks();
  // 隱藏欄位的 change 事件讓自動存檔與跑團頁跟著更新。
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

// 來源下拉（裝備頁那一個在 HTML，摘要視窗與跑團更換武器視窗的是這裡產生的鏡像）：都寫回 #unarmedStrikeSource，不存檔。
function createUnarmedStrikeSourceSelect() {
  const select = document.createElement("select");
  select.className = "unarmed-source-select";
  select.dataset.unarmedSourceSelect = "";
  select.dataset.stateTransient = "true";
  select.setAttribute("aria-label", "徒手攻擊來源");
  bindUnarmedStrikeSourceSelect(select);
  syncUnarmedStrikeSourceSelect(select);
  return select;
}

function bindUnarmedStrikeSourceSelect(select) {
  if (select.dataset.unarmedSourceBound === "true") return;
  select.dataset.unarmedSourceBound = "true";
  select.addEventListener("change", () => setUnarmedStrikeSource(select.value));
}

function syncUnarmedStrikeSourceSelect(select, params = getUnarmedStrikePickerParams()) {
  const choice = params ? getUnarmedStrikeChoice(params) : null;
  const options = choice ? choice.candidates.map(candidate => new Option(formatUnarmedStrikeCandidate(candidate), candidate.key)) : [];
  if (choice?.missing) options.unshift(new Option(`${getMissingUnarmedStrikeSourceLabel(choice.saved)}（來源已不在）`, choice.saved));
  select.replaceChildren(...options);
  select.value = choice ? (choice.missing ? choice.saved : choice.selected?.key || "") : "";
  return choice;
}

// 裝備頁的來源列與所有鏡像下拉（由 syncWeaponDamageTypeControls 呼叫）。
function syncUnarmedStrikeSourceControls() {
  const params = getUnarmedStrikePickerParams();
  const row = document.getElementById("unarmed-source-row");
  const select = document.getElementById("unarmed-source-select");
  if (select) bindUnarmedStrikeSourceSelect(select);
  let rowChoice = null;
  document.querySelectorAll("select[data-unarmed-source-select]").forEach(target => {
    const choice = syncUnarmedStrikeSourceSelect(target, params);
    if (target === select) rowChoice = choice;
  });
  if (row) row.hidden = !rowChoice?.showPicker;
  const missing = document.getElementById("unarmed-source-missing");
  if (missing) {
    missing.hidden = !(rowChoice?.showPicker && rowChoice.missing && rowChoice.selected);
    missing.textContent = rowChoice?.selected ? `目前改用：${formatUnarmedStrikeCandidate(rowChoice.selected)}` : "";
  }
}

// 裝備摘要的徒手傷害按鈕：視窗裡先選來源，武僧的氣貫拳腳再選類型（kind 是 WEAPON_DAMAGE_TYPE_CHOICES 的鍵，沒有時不出）。
function openUnarmedStrikeDialog(kind, trigger) {
  const content = document.createElement("div");
  content.className = "unarmed-source-dialog";
  const picker = document.createElement("label");
  picker.className = "unarmed-source-picker";
  const text = document.createElement("span");
  text.textContent = "來源";
  picker.append(text, createUnarmedStrikeSourceSelect());
  content.appendChild(picker);
  if (kind) content.appendChild(createWeaponDamageTypePicker(kind, "weapon-damage-type-dialog"));
  window.AppDialog.showContent({
    title: "徒手攻擊",
    content,
    confirmLabel: "完成",
    initialFocus: "content",
    trigger
  });
}

/**
 * 徒手打擊的一手（主手、副手選「徒手」，武僧是「武藝」）。命中＝力量＋熟練加值；傷害＝1＋力量（最低 0），有徒手骰時是骰子＋力量，
 * 多個來源的骰取最大（getUnarmedStrikeDieOptions）。武僧武藝生效時（未穿甲未持盾）改用力量、敏捷較高者，副手也加調整值（附贈的徒手打擊）；
 * 武藝不生效時照一般徒手算。徒手不算輕型武器，副手傷害不加屬性調整值（主手 2、調整值是負的除外）。
 * 回傳 { name, hit, damage, details }，details 的欄位同 calculateHandAttacks。
 */
// 效果來源的攻擊加值（第 7 步）適用這次攻擊的部分：{ attack, damage, sources: [{ label（「鏽紋精通（子職・近戰）」）, attack, damage }] }。
// ranged：遠程武器（武器定義的遠程）；近戰武器（含投擲時）、臨時武器、徒手是 false。計算說明的命中、傷害各列一行（和魔法物品的 sources 同一個形狀）。
function getEffectAttackBonuses(magicEffects, ranged, { ability, meleeWeapon = false, sources } = {}) {
  const items = (window.getActiveEffectAttackBonuses?.(getEffectBonusContext(magicEffects), sources) || [])
    .filter(item => window.isEffectAttackBonusApplicable(item, ranged, ability, { meleeWeapon }) && (item.attack || item.damage || item.damageDice));
  const range = weapons => ({ melee: "近戰", meleeWeapon: "近戰武器", ranged: "遠程" })[weapons] || "";
  return {
    attack: items.reduce((total, item) => total + item.attack, 0),
    damage: items.reduce((total, item) => total + item.damage, 0),
    extraDamage: items.filter(item => item.damageDice).map(item => ({
      label: window.formatEffectBonusLabel(item, range(item.weapons)), dice: item.damageDice, type: "weapon"
    })),
    sources: items.flatMap(item => [
      ...(item.attack ? [{ label: window.formatEffectBonusLabel(item, range(item.weapons), item.attackText), attack: item.attack, damage: 0 }] : []),
      ...(item.damage ? [{ label: window.formatEffectBonusLabel(item, range(item.weapons), item.damageText), attack: 0, damage: item.damage }] : [])])
  };
}

// 徒手觸及與每一擊可選的類型只跟著跑團狀態。即使不能使用武藝骰，仍可徒手打擊。
function getUnarmedStrikeEffects(sources) {
  if (!sources && !window.TabletopMode?.getActiveStateIds?.().length) return null;
  const active = (sources || window.TabletopMode.getEffectSources()).filter(({ source, state, effects }) =>
    state && source.builtin && (effects.unarmedReachBonus || effects.unarmedDamageTypes?.length));
  if (!active.length) return null;
  const reachBonus = active.reduce((sum, { effects }) => sum + (effects.unarmedReachBonus || 0), 0);
  const types = [...new Set(active.flatMap(({ effects }) => effects.unarmedDamageTypes || []))];
  const states = [...new Set(active.map(entry => entry.state))];
  const normalChoices = isMonkUnarmedDamageChoiceAvailable() ? WEAPON_DAMAGE_TYPE_CHOICES.monk.types : [];
  const moves = active.filter(({ effects }) => effects.unarmedMoveOnHit)
    .map(({ effects }) => ({ ...effects.unarmedMoveOnHit, types: effects.unarmedDamageTypes }));
  const label = active.map(({ source }) => source.label).join("、");
  const reach = 5 + reachBonus;
  const summary = [reachBonus && `徒手觸及 ${reach} 呎（+${reachBonus} 呎）`,
    types.length && `命中後可改為${types.map(getDamageTypeLabel).join("、")}傷害`].filter(Boolean).join("，");
  return { label, reach, reachBonus, states, types, normalChoices, moves, summary: `${label}：${summary}。` };
}

function calculateUnarmedAttack({ hand, weapon, magicHand, magicEffects, strMod, dexMod,
  damageTypeChoice = "", tabletop, effectSources, abilityOverride, forceDamageAbility = false }) {
  const name = weapon.名稱;
  const monk = name === MONK_UNARMED_NAME && isMonkMartialArtsActive(name, tabletop);
  const pb = getProficiencyBonus(magicEffects);
  // 用哪一種徒手攻擊（骰子、類型、屬性一起換）：getUnarmedStrikeChoice()。武藝生效時一律可用力量或敏捷較高者。
  const choice = getUnarmedStrikeChoice({ martialArtsDie: monk ? getMonkMartialArtsDie() : "", magicUnarmed: magicHand?.unarmed, tabletop });
  const option = choice.selected;
  const choiceAbility = monk ? "strOrDex" : option?.ability || "str";
  const useDex = choiceAbility === "dex" || (choiceAbility === "strOrDex" && dexMod > strMod);
  const ability = abilityOverride?.id ?? (useDex ? "dex" : "str");
  const abilityModifier = abilityOverride?.modifier ?? (useDex ? dexMod : strMod);
  const abilityLabel = abilityOverride ? window.CharacterAbilityLabels?.[ability] || "施法屬性" : (useDex ? "敏捷" : "力量");
  const damageAbility = !abilityOverride && option?.damageAbility;
  const damageMod = damageAbility === "dex" ? dexMod : damageAbility === "str" ? strMod : abilityModifier;
  const dieOption = option?.dice ? { dice: option.dice, label: option.diceLabel } : null;
  const originalDamageType = getDamageTypeLabel(option?.type || "bludgeoning");
  const damageType = damageTypeChoice ? getWeaponDamageTypeLabel(damageTypeChoice, originalDamageType) : originalDamageType;
  const applyMod = monk || Boolean(damageAbility || (abilityOverride && forceDamageAbility))
    || shouldApplyDamageModForSummary(hand.key, false, damageMod, hand.usesMainHandRules);
  // 效果來源的攻擊加值（第 7 步）：徒手算近戰。
  const effectAttack = getEffectAttackBonuses(magicEffects, false, { ability, sources: effectSources });
  const magicAttack = (magicHand?.attack || 0) + effectAttack.attack;
  const magicDamage = (magicHand?.damage || 0) + effectAttack.damage;
  const hit = formatSigned(abilityModifier + pb + magicAttack);
  const extraDamage = getMagicExtraDamage(magicHand, damageType, effectAttack.extraDamage);
  const modifier = (applyMod ? damageMod : 0) + magicDamage;
  // 沒有徒手骰時傷害是固定的 1＋調整值，算出來小於 0 時寫 0。
  const flatDamage = 1 + modifier;
  const damage = dieOption
    ? formatWeaponDamage(`${dieOption.dice} ${damageType}`, modifier, extraDamage)
    : formatWeaponDamage(`${Math.max(0, flatDamage)} ${damageType}`, 0, extraDamage);
  return {
    name,
    hit,
    damage,
    details: {
      weapon,
      ability,
      abilityLabel,
      abilityModifier,
      ...(choiceAbility === "strOrDex" && { strengthOrDexterity: true }),
      proficient: true,
      proficiencyBonus: pb,
      magicLabel: magicHand?.label || "",
      magicAttackBonus: magicAttack,
      magicDamageBonus: magicDamage,
      magicSources: [...(magicHand?.sources || []), ...effectAttack.sources],
      extraDamage,
      magicNotes: magicHand?.notes || [],
      baseDamage: dieOption ? dieOption.dice : "1",
      baseDamageLabel: dieOption ? `徒手傷害（${dieOption.label}）` : "徒手傷害",
      minimumDamage: !dieOption && flatDamage < 0,
      usesVersatileDie: false,
      thrownDie: "",
      ...(damageAbility && { damageAbilityLabel: UNARMED_STRIKE_ABILITY_LABELS[damageAbility] }),
      damageModifier: applyMod ? damageMod : null,
      omittedOffHandModifier: !applyMod && hand.key === "off" && damageMod > 0,
      damageType,
      damageTypeChoice,
      originalDamageType,
      ...(tabletop && { unarmedEffects: getUnarmedStrikeEffects(effectSources) }),
      // 兩種以上的徒手攻擊時，選的是哪一種（裝備摘要、計算說明、跑團武器卡的備註寫出來；攻擊列名稱照舊）。
      unarmedSource: choice.showPicker && option ? { key: option.key, label: option.label } : null,
      hit,
      damage
    }
  };
}

/**
 * 跑團武器攻擊用的力量、敏捷調整值：荒野形態與房規變身都看當前形態，含依變身選擇生效的屬性物品。
 * 回傳 { strModifier, dexModifier }；未變身時回傳 {}（用角色卡的）。跑團武器卡與「徒手」說明共用。
 */
function getTabletopAttackAbilityModifiers() {
  const beast = window.TabletopMode?.getShapeForm?.();
  if (!beast) return {};
  const modifier = ability => {
    const value = Number.parseInt(window.TabletopMode?.getDruidEffectiveValue?.(`${ability}-mod`, "") ?? "", 10);
    return Number.isFinite(value) ? value : calculateAbilityModifier(beast.abilities[ability]);
  };
  return { strModifier: modifier("str"), dexModifier: modifier("dex") };
}

/**
 * 不看兩手拿什麼的徒手打擊數值（動作面板「徒手」的說明，角色卡與跑團共用）：當成主手選了徒手（武僧是武藝）來算，
 * 魔法物品的徒手效果取穿戴中的（unarmedStrike）。options.tabletop 時照跑團武器卡：荒野形態用野獸的屬性，魔法物品依變身時每一格的選擇。
 * 回傳 { name, hit, damage }；自動計算關閉時回傳 null。
 */
function getUnarmedStrikeSummary({ tabletop = false, abilityOverride, includeDetails = false } = {}) {
  if (!isWeaponAttackAutomationEnabled()) return null;
  const magicEffects = (tabletop && window.TabletopMode?.getMagicEffects?.()) || getActiveMagicEffects();
  const abilities = tabletop ? getTabletopAttackAbilityModifiers() : {};
  const strike = magicEffects.unarmedStrike;
  const magicHand = strike ? {
    attack: strike.attack, damage: strike.damage, label: strike.label,
    sources: strike.attack || strike.damage ? [{ label: strike.label, attack: strike.attack, damage: strike.damage }] : [],
    extraDamage: [], notes: [], unarmed: { dice: strike.dice, type: strike.type, label: strike.label, itemId: strike.itemId }
  } : null;
  const monk = isMonkClassSelected();
  const weapon = monk ? getMonkMartialArtsWeapon() : getFixedHandChoiceWeapons()[0];
  const result = calculateUnarmedAttack({
    hand: { key: "main", usesMainHandRules: true }, weapon, magicHand, magicEffects,
    abilityOverride, tabletop,
    effectSources: tabletop ? window.TabletopMode?.getEffectSources?.() : undefined,
    strMod: abilities.strModifier ?? getModifier("str"), dexMod: abilities.dexModifier ?? getModifier("dex"),
    damageTypeChoice: monk && isMonkUnarmedDamageChoiceAvailable() ? "monk" : ""
  });
  if (includeDetails) return result;
  return { name: result.name, hit: result.hit, damage: result.damage,
    ...(result.details.unarmedEffects && { unarmedEffects: result.details.unarmedEffects }) };
}

function shouldApplyDamageModForSummary(handKey, lightExtraModifier, attackAbilityMod, usesMainHandRules = false) {
  return handKey !== "off" || usesMainHandRules || lightExtraModifier || attackAbilityMod < 0;
}

function isWeaponAttackAutomationEnabled() {
  return document.getElementById("weapon-attack-automation")?.checked !== false;
}

function populateHandAttacks(options = {}) {
  if (characterUpdateDepth) {
    handAttacksPending = true;
    handAttacksForcePending ||= Boolean(options.force);
    return;
  }
  renderHandAttacks(options);
}

function renderHandAttacks(options = {}) {
  syncWeaponDamageTypeControls();
  // 法術、職業或等級改變也會影響摘要的傷害（橡棍術、契約武器、氣貫拳腳）。
  updateEquipmentLoadoutSummary();
  if (isWeaponAttackAutomationEnabled() || options.force) {
    calculateHandAttacks().forEach(result => {
      document.getElementById(`${result.prefix}-name`).value = result.name;
      document.getElementById(`${result.prefix}-hit`).value = result.hit;
      document.getElementById(`${result.prefix}-dmg`).value = result.damage;
      attackCalculationDetails[result.key] = result.details;
    });
    updateWeaponAutomationUI();
  }
  syncClassFeatureAttackNotes();
  // 動作頁正打開「徒手」的說明時，數值跟著攻擊列更新。
  window.ActionPanel?.refreshUnarmedDescription?.();
}

function updateWeaponAutomationUI() {
  const automated = isWeaponAttackAutomationEnabled();
  window.ActionPanel?.refreshUnarmedDescription?.();
  const status = document.getElementById("weapon-automation-status");
  if (status) {
    status.textContent = automated
      ? "依目前裝備、屬性、熟練與戰鬥風格自動更新。"
      : "已停止自動更新；裝備或屬性變更不會覆寫攻擊資料。";
  }
  ["atk-main-name", "atk-main-hit", "atk-main-dmg", "atk-off-name", "atk-off-hit", "atk-off-dmg"].forEach(id => {
    const field = document.getElementById(id);
    if (!field) return;
    field.readOnly = automated;
    field.classList.toggle("is-automated", automated);
  });
  document.querySelectorAll(".attack-calculation-trigger").forEach(field => {
    field.classList.toggle("is-calculation-enabled", automated && Boolean(field.value));
  });
  if (!automated) window.hideCalculationPopup?.();
  updateWeaponMasteryBadges();
}

function attackFieldsDifferFromCalculation(results) {
  return results.some(result => ["name", "hit", "damage"].some(key => {
    const suffix = key === "damage" ? "dmg" : key;
    return document.getElementById(`${result.prefix}-${suffix}`)?.value !== result[key];
  }));
}

// 命中浮層與跑團結算共用。只看已取得的戰士特性，兼職及子職暫缺時也依同一份規則。
function getFighterAttackFeatures() {
  const entry = getCharacterClassEntries(null, { blank: 0 }).find(item => item.classId === "fighter");
  if (!entry) return null;
  const { level, subclassId } = entry;
  const features = getClassFeatureRules("fighter", subclassId).filter(feature => feature.level <= level);
  const find = id => features.find(feature => feature.id === id);
  const critical = find("fighter-superior-critical") || find("fighter-improved-critical");
  const minimum = critical && getClassProgressionValue("fighter", "championCriticalMinimum", level);
  return { level, subclassId, critical, minimum, athlete: find("fighter-remarkable-athlete"), studied: find("fighter-studied-attacks") };
}

// 武器命中、傷害的計算浮層內容（getCalculationTip 的一種）；武器攻擊自動化關閉或欄位空白時為 null。
function getAttackCalculationTip(trigger) {
  if (!isWeaponAttackAutomationEnabled() || !trigger.value) return null;
  return buildAttackCalculationTip(attackCalculationDetails[trigger.dataset.attackHand], trigger.dataset.calculation === "attack-hit" ? "hit" : "damage");
}

// details 是 calculateHandAttacks() 一手的 details，calculationType 為 hit 或 damage。
function buildAttackCalculationTip(details, calculationType) {
  if (!details) return null;
  const isHit = calculationType === "hit";
  const rows = [];
  if (isHit) {
    rows.push([`${details.abilityLabel}調整值`, formatSigned(details.abilityModifier)]);
    if (details.proficient) rows.push(["熟練加值", formatSigned(details.proficiencyBonus)]);
    else if (details.improvised) rows.push(["臨時武器熟練", "沒有（不加熟練加值）"]);
    else rows.push(["武器熟練", "未熟練"]);
    (details.magicSources || []).filter(source => source.attack).forEach(source => rows.push([source.label, formatSigned(source.attack)]));
  } else {
    rows.push([details.baseDamageLabel || (details.usesVersatileDie ? "武器傷害（兩用，雙手）" : "武器傷害"), details.baseDamage]);
    if (details.thrownDie) rows.push(["投擲時武器傷害", details.thrownDie]);
    if (details.damageModifier !== null) {
      const abilityFeats = details.featDamage?.filter(feat => feat.ability).map(feat => feat.label) || [];
      const source = abilityFeats.length ? `（${abilityFeats.join("、")}）` : "";
      rows.push([`${details.damageAbilityLabel || details.abilityLabel}調整值${source}`, formatSigned(details.damageModifier)]);
    } else if (details.omittedOffHandModifier) {
      rows.push([`${details.abilityLabel}調整值`, "副手傷害不加入"]);
    }
    (details.magicSources || []).filter(source => source.damage).forEach(source => rows.push([source.label, formatSigned(source.damage)]));
    for (const feat of details.featDamage || []) {
      if (feat.thrownOnly) rows.push([`${feat.label}（僅投擲時另加）`, formatSigned(feat.bonus)]);
    }
    if (details.minimumDamage) rows.push(["最低傷害", "0"]);
    if (details.thrownRange) rows.push(["投擲射程", details.thrownRange]);
    if (details.improvised) rows.push(["像某種武器時", "DM 可以照那種武器算"]);
    rows.push(["傷害類型", details.damageType]);
    (details.extraDamage || []).forEach(extra => rows.push([`${extra.label}額外傷害`, `${extra.dice} ${extra.typeLabel}`]));
  }
  const fighter = isHit && getFighterAttackFeatures();
  return {
    kind: "popup",
    title: fighter?.minimum ? `命中計算・${fighter.critical.name}（原骰 ${fighter.minimum}–20）` : isHit ? "命中計算" : "傷害計算",
    rows: rows.map(([label, value]) => ({ label, value })),
    total: { label: "結果", value: isHit ? details.hit : details.damage }
  };
}

function setupWeaponAttackAutomation() {
  const toggle = document.getElementById("weapon-attack-automation");
  if (!toggle) return;
  toggle.addEventListener("change", async () => {
    if (!toggle.checked) {
      updateWeaponAutomationUI();
      return;
    }
    const results = calculateHandAttacks();
    const hasManualContent = ["atk-main-name", "atk-main-hit", "atk-main-dmg", "atk-off-name", "atk-off-hit", "atk-off-dmg"]
      .some(id => Boolean(document.getElementById(id)?.value));
    // 還原／創角匯入已決定自動化狀態；欄位尚在逐一套用時，不以舊攻擊內容另開確認視窗。
    if (!autosaveSuspended && hasManualContent && attackFieldsDifferFromCalculation(results)) {
      const confirmed = await window.AppDialog.requestDecision({
        title: "重新產生武器攻擊",
        message: "開啟自動化會以目前裝備重新產生名稱、命中與傷害，取代現有手動內容。",
        cancelLabel: "保留手動內容",
        confirmLabel: "開啟自動化"
      });
      if (!confirmed) {
        toggle.checked = false;
        updateWeaponAutomationUI();
        return;
      }
    }
    populateHandAttacks({ force: true });
  });
  ["atk-main-name", "atk-off-name"].forEach(id => {
    const updateManualMasteryBadge = () => {
      if (!isWeaponAttackAutomationEnabled()) {
        updateWeaponMasteryBadges();
        syncClassFeatureAttackNotes();
      }
    };
    document.getElementById(id)?.addEventListener("input", updateManualMasteryBadge);
    document.getElementById(id)?.addEventListener("change", updateManualMasteryBadge);
  });
  updateWeaponAutomationUI();
}

// 內容庫的自訂物品換掉之後（開頁、儲存、刪除、其他分頁改了內容庫；user-content.js 的 attach 在 MagicItemCatalog.setUserItems() 之後呼叫）。
// renames 是 [[舊名稱, 新名稱]]（裝備欄位的值，結尾「(自訂)」）：同一批先把目前角色的主手、副手、護甲與主手 2 的盾牌換成新名稱，
// 再重建下拉、讓物品欄對應裝備（順序反過來的話，名稱對不上的物品會先被卸下；規劃 22.6 第 3 點），最後照物品欄變動重算。載入存檔途中不動。
function afterUserItemsChange(renames = []) {
  const mainHandSelect = document.getElementById("mainHand");
  if (!mainHandSelect || characterStateLoadDepth || !window.Inventory) return;
  withCharacterUpdateBatch(() => {
    const fields = ["mainHand", "offHand", "armor"].map(id => document.getElementById(id)).filter(Boolean);
    const shieldSelect = document.getElementById("main2ShieldItem");
    renames.forEach(([from, to]) => {
      if (!from || !to || from === to) return;
      fields.forEach((select) => {
        if (select.value !== from) return;
        select.add(new Option(to, to));
        select.value = to;
      });
      if (shieldSelect && (shieldSelect.value === from || shieldSelect.dataset.choice === from)) {
        shieldSelect.dataset.choice = to;
        if (shieldSelect.value === from) {
          shieldSelect.add(new Option(to, to));
          shieldSelect.value = to;
        }
      }
    });
    // 新武器（6b）的武器精通選擇存的是武器名稱：職業頁的精通選單與專長方框的精通下拉一起換（規劃 22.3、22.6 第 3 點）。
    const masterySelects = [...(typeof getWeaponMasteryPickControls === "function" ? getWeaponMasteryPickControls() : []),
      ...document.querySelectorAll('#feats-area select[id*="-user-mastery-"]')];
    renames.forEach(([from, to]) => masterySelects.forEach((select) => {
      if (!from || !to || from === to || select.value !== from) return;
      select.add(new Option(to, to));
      select.value = to;
    }));
    // 新武器加進來、改名或刪掉時，精通選單（職業頁、專長方框）重列可選的武器。
    if (typeof renderClassPickChoices === "function") renderClassPickChoices();
    if (typeof getUserFeatFields === "function" && typeof syncUserFeatControls === "function") {
      document.querySelectorAll("#feats-area > .form-row").forEach((row) => { if (getUserFeatFields(row, "mastery").length) syncUserFeatControls(row); });
    }
    // 新武器、新護甲的基本款是自己的目錄名稱：改了名稱的那幾筆換成新的基本款（Inventory.repairUserItems）。
    window.Inventory.repairUserItems?.();
    refreshWeaponSelections();
    refreshArmorSelection();
    window.InventoryUI?.syncEquippedSlots();
    // 物品欄的名稱、效果與裝備下拉照「物品欄變動」重畫與重算（sheet-init.js 的 inventory:change 監聽、物品欄標籤）。
    document.dispatchEvent(new CustomEvent("inventory:change", { detail: { reason: "catalog" } }));
    // 名稱改了加值不一定變：攻擊列與裝備摘要的名稱另外重畫。
    updateEquipmentLoadoutSummary();
    populateHandAttacks();
  });
}
window.afterUserItemsChange = afterUserItemsChange;

// 刪除自訂物品時（user-content.js）：目前角色的裝備欄位寫著這些名稱的改為未裝備，物品放回物品欄（之後由內容庫那邊換成一般物品）。
function clearUserEquipment(names = []) {
  const targets = new Set(names.filter(Boolean));
  if (!targets.size || !document.getElementById("mainHand")) return;
  withCharacterUpdateBatch(() => {
    ["mainHand", "offHand", "armor"].forEach((id) => {
      const select = document.getElementById(id);
      if (select && targets.has(select.value)) select.value = "";
    });
    const shieldSelect = document.getElementById("main2ShieldItem");
    if (shieldSelect && targets.has(shieldSelect.dataset.choice || shieldSelect.value)) {
      shieldSelect.dataset.choice = "";
      const main2 = document.getElementById("main2Shield");
      if (main2) main2.checked = false;
    }
    refreshWeaponSelections();
    refreshArmorSelection();
    syncMain2ShieldControl({ legalize: false });
    window.InventoryUI?.syncEquippedSlots();
  });
  updateEquipmentLoadoutSummary();
  populateHandAttacks();
}
window.clearUserEquipment = clearUserEquipment;

function clearInventoryEquipmentByUid(targets) {
  const equipment = window.Inventory?.entries().filter(entry => entry.slot) || [];
  let changed = false;
  for (const target of targets) {
    const uid = typeof target === "string" ? target : target.uid;
    const slot = equipment.find(entry => entry.uid === uid)?.slot || target.slot;
    if (!slot || equipment.some(entry => entry.slot === slot && entry.uid !== uid)) continue;
    if (slot === "shield") {
      const toggle = document.getElementById("main2Shield");
      const select = document.getElementById("main2ShieldItem");
      if (toggle) toggle.checked = false;
      if (select) select.dataset.choice = "";
    } else {
      const select = document.getElementById(slot);
      if (select) select.value = "";
    }
    changed = true;
  }
  return changed;
}

// 自訂物品編輯視窗「基本款」下面的一行（user-content.js）：「軍用近戰・1d8 揮砍・兩用 (1d10)・精通 削弱・3 磅。熟練、精通、屬性與重量照基本款。」
function describeEquipmentBase(name) {
  if (isShieldItem(name)) {
    const item = shield.find(entry => entry.名稱 === name);
    return item ? `盾牌・AC +${item.AC}・${item.重量}。熟練與重量照基本款。` : "";
  }
  const armor = armors.find(entry => entry.名稱 === name);
  if (armor) {
    const parts = [armor.分類, `AC ${armor.AC}`, hasMeaningfulEquipmentValue(armor.力量需求) ? armor.力量需求 : "", hasMeaningfulEquipmentValue(armor.隱匿懲罰) ? `隱匿${armor.隱匿懲罰}` : "", armor.重量];
    return `${parts.filter(Boolean).join("・")}。訓練、AC 與重量照基本款。`;
  }
  const weapon = getWeaponByName(name);
  if (!weapon) return "";
  const definition = getWeaponDefinition(name);
  const category = `${({ simple: "簡易", martial: "軍用", special: "特殊" })[definition?.category] || ""}${definition?.kind === "ranged" ? "遠程" : "近戰"}`;
  const parts = [category, weapon.傷害, ...getSummaryWeaponProperties(weapon), hasMeaningfulEquipmentValue(weapon.精通) ? `精通 ${weapon.精通}` : "", weapon.重量];
  return `${name}：${parts.filter(Boolean).join("・")}。熟練、精通、屬性與重量照基本款。`;
}
window.describeEquipmentBase = describeEquipmentBase;

function refreshWeaponSelections() {
  const mainHandSelect = document.getElementById("mainHand");
  const offHandSelect = document.getElementById("offHand");
  if (!mainHandSelect || !offHandSelect) return;

  // 換職業時徒手與武藝對換（武僧看到的是武藝）；載入存檔途中不動，以存檔的值為準。
  const convert = value => pendingEquipmentValues || characterStateLoadDepth ? value : getClassUnarmedChoice(value);
  const previousMain = convert(mainHandSelect.value);
  const previousOff = convert(offHandSelect.value);
  pactWeaponListKey = getPactWeaponListKey();
  specialWeaponListKey = getSpecialWeaponListKey();
  populateSelectWithSections(mainHandSelect, getWeaponSections(false, false), { slot: "mainHand", keepValue: getEquipmentKeepValue(mainHandSelect, "mainHand") });
  mainHandSelect.value = previousMain;
  if (mainHandSelect.value !== previousMain) mainHandSelect.value = "";

  updateOffHandOptions(mainHandSelect.value);
  if (!offHandSelect.disabled) {
    offHandSelect.value = previousOff;
    if (offHandSelect.value !== previousOff) offHandSelect.value = "";
  }

  updateOffHandRolePresentation();
  updateEquipmentLoadoutSummary();
}
// 裝備護甲顯示
function updateArmorInfo() {
  updateEquipmentLoadoutSummary();
}
