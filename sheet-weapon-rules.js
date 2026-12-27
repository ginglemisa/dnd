// === 武器定義層（規劃 22.4）===
// 規則判斷（近戰／遠程、簡易／軍用／特殊、武僧武器、熟練、精通）看定義的欄位，不看名稱清單或屬性文字：
// 內建武器（含特殊武器）來自 EQUIPMENT_WEAPON_DEFINITIONS（content/srd/equipment/weapons.yaml）；魔法款與選基材的自訂物品經基本款
// （getEquipmentRuleName）查；從零定義的自訂武器由 MagicItemCatalog 的使用者物品層提供（getUserWeaponDefinition，第 6 步接上）。
// 固定選項（徒手、武藝、臨時武器）、盾牌與手持的非武器魔法物品沒有定義（null）。
// 定義：{ name, category: simple|martial|special, kind: melee|ranged, damage: { dice, type }, properties: [屬性 id…], mastery,
//   thrownRange?, ammunition?: { range, ammo }, versatileDice?, twoHandedUnlessMounted? }。
let weaponDefinitionIndex = null;
function getWeaponDefinition(weapon) {
  const name = typeof weapon === "string" ? getEquipmentBaseName(weapon) : getEquipmentRuleName(weapon);
  if (!name) return null;
  weaponDefinitionIndex ||= new Map(getEquipmentList("EQUIPMENT_WEAPON_DEFINITIONS").map(definition => [definition.name, definition]));
  return weaponDefinitionIndex.get(name) || window.MagicItemCatalog?.getUserWeaponDefinition?.(name) || null;
}

// 武器屬性的中文名 → 屬性 id（內容檔職業的 martialWithProperty 寫中文名）。
function getWeaponPropertyId(label) {
  return getEquipmentList("EQUIPMENT_WEAPON_PROPERTIES").find(property => property.label === label)?.id || label;
}

function isRangedWeapon(weapon) {
  return getWeaponDefinition(weapon)?.kind === "ranged";
}

function weaponHasProp(weapon, keyword) {
  return [weapon.屬性1, weapon.屬性2, weapon.屬性3, weapon.屬性4].some(p => p?.includes(keyword));
}

function formatSigned(value) {
  if (!Number.isFinite(value)) return "";
  return value >= 0 ? `+${value}` : `${value}`;
}

// extraDamage：魔法武器的額外傷害骰 [{ dice, typeLabel }]。同類型的骰子併在武器骰後面（1d8+2d6+3揮砍），
// 其他類型接在最後（1d8+3揮砍+1d6冷凍）；跑團擲骰時略過類型文字（tabletop-actions.js 的 getDamageRollExpression）。
function formatWeaponDamage(baseDamage, modifier, extraDamage = []) {
  const normalizedDamage = String(baseDamage || "").trim();
  if (!normalizedDamage) return "";

  const [damageRoll, ...damageTypeParts] = normalizedDamage.split(/\s+/);
  const damageType = damageTypeParts.join("");
  const modifierText = Number.isFinite(modifier) && modifier !== 0 ? formatSigned(modifier) : "";
  const sameType = extraDamage.filter(extra => extra.typeLabel === damageType).map(extra => `+${extra.dice}`).join("");
  const otherTypes = extraDamage.filter(extra => extra.typeLabel !== damageType).map(extra => `+${extra.dice}${extra.typeLabel}`).join("");
  if (/^\d+$/.test(damageRoll) && sameType) {
    const fixed = Number(damageRoll) + modifier;
    return `${sameType.slice(1)}${fixed ? formatSigned(fixed) : ""}${damageType}${otherTypes}`;
  }
  return `${damageRoll}${sameType}${modifierText}${damageType}${otherTypes}`;
}

// 魔法物品改變的武器資料（getActiveMagicEffects() 的 hands 其中一手）：傷害類型、靈巧、投擲射程（也接內容檔專長的 meleeThrown），以及武藝的徒手打擊（惡魔護甲）。
// 回傳換過的定義副本，傷害類型、屬性判斷與屬性列表都讀它；沒有要改的時回傳原物件。
// 內容檔專長給的「近戰武器獲得投擲」（grants.meleeThrown：[一般, 遠]，例如活俠忘形）：只認內容檔專長（source.builtin），
// 自訂內容的給予沒有這一項。看武器定義的 kind（近戰），徒手、武藝、臨時武器不套用（臨時武器本來就有「投擲」勾選）。
function getFeatMeleeThrownRange(weapon) {
  const name = getEquipmentRuleName(weapon);
  if (!name || isUnarmedHandChoice(name) || isImprovisedWeaponName(name) || getWeaponDefinition(weapon)?.kind !== "melee") return null;
  const entry = (window.getActiveEffectSources?.() || []).find(source => source.source?.kind === "feat" && source.source.builtin
    && Array.isArray(source.effects?.meleeThrown) && source.effects.meleeThrown.length === 2);
  return entry ? entry.effects.meleeThrown : null;
}

function withMagicWeaponEffects(weapon, magicHand) {
  if (!weapon || getEquipmentRuleName(weapon) === "盾牌") return weapon;
  // 專長給的投擲射程和魔法物品的投擲走同一條顯示路（魔法物品的射程優先）。
  const featThrown = magicHand?.thrown ? null : getFeatMeleeThrownRange(weapon);
  if (!magicHand && !featThrown) return weapon;
  magicHand = featThrown ? { ...(magicHand || {}), thrown: featThrown } : magicHand;
  const changes = {};
  const [die, ...typeParts] = String(weapon.傷害 || "").split(/\s+/u);
  // 徒手打擊（武藝）的骰子與類型由 getUnarmedStrikeChoice() 決定（選來源），這裡不改。
  if (magicHand.damageType && typeParts.length && !isUnarmedHandChoice(getEquipmentRuleName(weapon))) {
    changes.傷害 = `${die} ${getDamageTypeLabel(magicHand.damageType)}`;
  }
  const properties = [weapon.屬性1, weapon.屬性2, weapon.屬性3, weapon.屬性4].filter(hasMeaningfulEquipmentValue).map(String);
  const added = [
    magicHand.finesse && !weaponHasProp(weapon, "靈巧") ? "靈巧" : "",
    magicHand.thrown && !weaponHasProp(weapon, "投擲") ? `投擲 (射程 ${magicHand.thrown[0]}/${magicHand.thrown[1]})` : ""
  ].filter(Boolean);
  if (added.length) [...properties, ...added].slice(0, 4).forEach((property, index) => { changes[`屬性${index + 1}`] = property; });
  return Object.keys(changes).length ? { ...weapon, ...changes } : weapon;
}

// 這一手的武器是否熟練：原本的武器熟練，或魔法武器的 proficiencyAs（熟練其中任一件武器就算，陽炎劍），
// 或生效中魔法物品的 proficiencies（射手護腕的長弓、短弓，依基本款）。不改職業的武器熟練，所以精通選項不變。
function isHandWeaponProficient(weapon, magicHand, effects = getActiveMagicEffects()) {
  if (isWeaponProficient(weapon)) return true;
  if (weapon && effects.weaponProficiencies.includes(getEquipmentRuleName(weapon))) return true;
  return (magicHand?.proficiencyAs || []).some(name => isWeaponProficient(getWeaponByName(name)));
}

// 這一手的額外傷害骰，類型換成顯示文字；weapon 為武器目前的傷害類型（damageTypeLabel）。
function getMagicExtraDamage(magicHand, damageTypeLabel, effectDice = []) {
  return [...(magicHand?.extraDamage || []), ...effectDice].map(extra => ({
    label: extra.label,
    dice: extra.dice,
    ...(extra.maximize && { maximize: true }),
    ...(extra.type === "weapon" && { sameType: true }),
    typeLabel: extra.type === "weapon" ? damageTypeLabel : getDamageTypeLabel(extra.type)
  }));
}

function parseDiceExpression(raw) {
  if (!raw) return null;
  const normalized = String(raw).trim();
  const match = normalized.match(/(\d+)d(\d+)/i);
  if (!match) return null;
  return {
    text: `${match[1]}d${match[2]}`,
    count: Number(match[1]),
    sides: Number(match[2]),
    score: Number(match[1]) * Number(match[2])
  };
}

function getHighestDiceExpression(diceExpressions) {
  const parsed = diceExpressions
    .map(parseDiceExpression)
    .filter(Boolean);
  if (!parsed.length) return null;
  parsed.sort((a, b) => b.score - a.score || b.sides - a.sides || b.count - a.count);
  return parsed[0].text;
}

function getWeaponBaseDamageDie(weapon) {
  return parseDiceExpression(weapon?.傷害)?.text || null;
}

function getWeaponVersatileDie(weapon) {
  const props = [weapon?.屬性1, weapon?.屬性2, weapon?.屬性3, weapon?.屬性4].filter(Boolean);
  for (const prop of props) {
    if (!String(prop).includes("兩用")) continue;
    const die = parseDiceExpression(prop)?.text;
    if (die) return die;
  }
  return null;
}

// 這一手的兩用武器是否算雙手持用：主手2模式下兩手都是主手，沒持盾就算；
// 一般模式只有主手適用，副手要空著或是徒手、武藝（等於沒拿東西）。
function isHandFreeForVersatile(hand) {
  if (isOffHandAlternateMain()) return !isEffectiveEquippedShield();
  if (hand !== "main") return false;
  return isEmptyHandChoice(getHandWeaponName("off"));
}

function getHandVersatileDie(weapon, hand) {
  return isHandFreeForVersatile(hand) ? getWeaponVersatileDie(weapon) : null;
}

// 攻擊列與裝備摘要共用。兼職武僧即使不熟練該武器也能用武藝，投擲時不採雙手的兩用骰。
function getHandWeaponDice(weapon, hand, shillelaghDie, tabletop) {
  const useMartialArts = isMonkMartialArtsActive(weapon.名稱, tabletop) && isMonkWeapon(weapon);
  const versatileDie = getHandVersatileDie(weapon, hand);
  let thrownDie = weapon.傷害.split(/\s+/u)[0];
  let baseDamage = shillelaghDie || versatileDie || thrownDie;
  let usesVersatileDie = Boolean(versatileDie) && !shillelaghDie;
  if (useMartialArts && !shillelaghDie) {
    thrownDie = getHighestDiceExpression([getMonkMartialArtsDie(), getWeaponBaseDamageDie(weapon)]);
    baseDamage = getHighestDiceExpression([thrownDie, versatileDie]);
    usesVersatileDie &&= baseDamage !== thrownDie;
  }
  return { useMartialArts, baseDamage, versatileDie, usesVersatileDie, thrownDie };
}

function hasPreparedSpell(spellId) {
  return (window.SpellManagement?.getEntries({ availableOnly: true }) || []).some(entry => entry.spellId === spellId);
}

function getPreparedShillelaghEffect(weaponName, strengthModifier, damageType, magicEffects) {
  const spellcastingAbility = document.getElementById("spellcasting-ability")?.value || "";
  return getShillelaghWeaponEffect({
    weaponName: getEquipmentBaseName(weaponName),
    isPrepared: true,
    // 戲法傷害成長看總等級（沒選職業時照等級欄，空白當 1 級）。
    level: getCharacterTotalLevel(null, { withoutClass: true }),
    strengthModifier,
    spellcastingModifier: spellcastingAbility ? getModifier(spellcastingAbility, magicEffects) : null,
    damageType
  });
}

// 武僧武器：簡易近戰武器，以及有輕型屬性的軍用近戰武器（看定義的分類、近戰／遠程與屬性）。
function isMonkWeapon(weapon) {
  const name = getEquipmentRuleName(weapon);
  if (!weapon || name === "盾牌") return false;
  if (name === "武藝") return true;
  const definition = getWeaponDefinition(weapon);
  if (definition?.kind !== "melee") return false;
  return definition.category === "simple" || (definition.category === "martial" && definition.properties.includes("light"));
}

// 角色卡用平時裝備，跑團變身時只看仍穿戴的欄位。未受盾牌訓練也算持盾。
function isUnarmoredForFeatures(wear) {
  return (wear?.armor === false || !document.getElementById("armor")?.value)
    && (wear?.main === false || !isShieldItem(document.getElementById("mainHand")?.value || ""))
    && (wear?.off === false || !isEffectiveEquippedShield());
}

function isMonkMartialArtsActive(weaponName = "", tabletop = false) {
  if (!hasCharacterClass("monk")) return false;

  // 跑團荒野形態只計入仍穿戴的裝備。角色卡始終使用原身的裝備。
  const equipmentWear = tabletop && window.TabletopMode?.getDruidForm?.() ? window.TabletopMode.getWildShapeEquipmentWear() : null;
  const mainHandName = equipmentWear?.main === false ? "" : document.getElementById("mainHand")?.value || "";
  const offHandName = equipmentWear?.off === false ? "" : document.getElementById("offHand")?.value || "";
  if (!isUnarmoredForFeatures(equipmentWear)) return false;

  if (isOffHandAlternateMain()) {
    const currentWeapon = getWeaponOrShieldByName(weaponName);
    return !weaponName || Boolean(getHeldMagicItem(weaponName)) || isMonkWeapon(currentWeapon);
  }

  const mainWeapon = getWeaponOrShieldByName(mainHandName);
  const offWeapon = getWeaponOrShieldByName(offHandName);
  // 手持的非武器魔法物品不是武器，不影響武藝。
  const mainIsValid = !mainHandName || Boolean(getHeldMagicItem(mainHandName)) || isMonkWeapon(mainWeapon);
  const offIsValid = !offHandName || Boolean(getHeldMagicItem(offHandName)) || isMonkWeapon(offWeapon);
  return mainIsValid && offIsValid;
}

// 護甲訓練的內容檔 ID → 護甲資料的分類名稱（special 只有給予有：特殊護甲只有明確給予才受過訓練）。
const ARMOR_TRAINING_LABELS = Object.freeze({ light: "輕甲", medium: "中甲", heavy: "重甲", shield: "盾牌", special: "特殊" });

// 各職業此等級生效的 grants（能力層與勾選中的選項，例如守護者、哨衛）：每個職業看自己的職業等級。
function getActiveClassGrants() {
  return getCharacterClassEntries().flatMap(entry =>
    window.getClassGrants?.(entry.classId, entry.level, id => document.getElementById(id)?.checked === true, entry.subclassId) || []);
}

// 護甲訓練（護甲資料的分類名稱）：職業、生效中選項的 grants，加上效果來源（getActiveEffectSources()：自訂專長與專長）目前生效的 grants。
// includeUserContent: false 只算職業的（專長資格判斷自己依順序加上自訂專長給的，見 feat-ui.js 的 getFeatUsageEntries）。
function getArmorTrainingProficiencies({ includeUserContent = true } = {}) {
  // 起始職業的全套、兼職加入的職業只有兼職那一份（C5，getCharacterProficiencySources()）。
  const classArmor = getCharacterProficiencySources().flatMap(source => source.proficiencies.armor || []);
  const armor = [...classArmor, ...getActiveClassGrants().flatMap(item => item.grants.armor || []),
    ...(includeUserContent ? window.getActiveEffectSummary?.()?.armor || [] : [])];
  return new Set(armor.map(id => ARMOR_TRAINING_LABELS[id]));
}

// 整個類別的武器熟練（simple、martial；自訂專長的先決條件「軍用武器熟練」讀）：職業的武器類別、生效中選項的 grants（守護者、哨衛），
// 以及效果來源的 grants（getActiveEffectSummary()）；盜賊、武僧那種只熟練部分軍用武器（martialWithProperty）不算。
// includeUserContent: false 只算職業的（專長資格判斷自己依順序加上專長給的，見 feat-ui.js 的 getFeatUsageEntries）。
// 兼職（C5）：起始職業的全套、兼職加入的職業只有兼職那一份（getCharacterProficiencySources()）。
function getWeaponCategoryProficiencies({ includeUserContent = true } = {}) {
  const classCategories = (window.getCharacterProficiencySources?.() || []).flatMap(source => source.proficiencies.weapons?.categories || []);
  return new Set([...classCategories, ...getActiveClassGrants().flatMap(item => item.grants.weapons || []),
    ...(includeUserContent ? window.getActiveEffectSummary?.()?.weaponCategories || [] : [])]);
}

// 穿著的魔法護甲寫了 trained（精靈鏈甲）時，未受過該類別訓練也算受過訓練。指定護甲（給予的 armorItems，只能是特殊護甲）也算。
function isArmorProficient(armor) {
  if (!armor?.分類) return false;
  if (isEquipmentItemGranted(window.getActiveEffectSummary?.()?.armorItems, armor)) return true;
  return getArmorTrainingProficiencies().has(armor.分類) || getActiveMagicEffects().armor.trained;
}

// 給予指定的武器、護甲（weapons.items、armorItems）有沒有這一件：內建比基本款品名，自訂物品比作品 ID（改名不受影響）。
function isEquipmentItemGranted(items, item) {
  if (!items?.length || !item) return false;
  if (items.includes(getEquipmentRuleName(item))) return true;
  const id = window.MagicItemCatalog?.resolveEquipmentName?.(item.名稱)?.id;
  return Boolean(id) && items.includes(id);
}

function isShieldProficient() {
  return getArmorTrainingProficiencies().has("盾牌");
}

// 武器熟練（規劃 20.2、22.3）看武器定義的分類與屬性：
// - 職業內容檔的 proficiencies.weapons（categories、martialWithProperty）與選項 grants（守護者、哨衛的軍用武器）；
// - 效果來源的 grants（getActiveEffectSummary()）：分類（weaponCategories，含 improvised、special）、指定武器（weaponItems）、
//   有某些屬性的某分類武器（weaponWithProperty），三種寫法取聯集。
// 特殊武器只有分類含 special 或指定這把才熟練；職業的「簡易＋軍用」不涵蓋特殊。
// 武僧的武藝不在內容檔的熟練欄位，由此處補上。契術師刃之魔契只熟練標記為契約武器的那一把（isPactWeaponHand）。
// 徒手打擊一律加熟練加值；臨時武器只有自訂內容或專長給了「臨時武器」熟練才算（不看職業的武器類別）。
function isWeaponProficient(weapon) {
  const weaponName = getEquipmentRuleName(weapon);
  if (!weapon || weaponName === "盾牌") return false;
  if (weaponName === UNARMED_STRIKE_NAME) return true;
  const effectSummary = window.getActiveEffectSummary?.();
  if (isImprovisedWeaponName(weaponName)) return effectSummary?.improvisedWeapons === true;
  if (hasCharacterClass("monk") && weaponName === "武藝") return true;
  const definition = getWeaponDefinition(weapon);
  if (!definition) return false;
  if (isEquipmentItemGranted(effectSummary?.weaponItems, weapon)) return true;
  // 兼職加入的職業只有兼職那一份（盜賊兼職不拿靈巧、輕型的軍用武器）。
  const classWeapons = getCharacterProficiencySources().map(source => source.proficiencies.weapons || {});
  const categories = new Set([...classWeapons.flatMap(proficiencies => proficiencies.categories || []),
    ...getActiveClassGrants().flatMap(item => item.grants.weapons || []), ...(effectSummary?.weaponCategories || [])]);
  if (categories.has(definition.category)) return true;
  const classGroups = classWeapons.filter(proficiencies => proficiencies.martialWithProperty?.length)
    .map(proficiencies => ({ categories: ["martial"], properties: proficiencies.martialWithProperty.map(getWeaponPropertyId) }));
  return [...classGroups, ...(effectSummary?.weaponWithProperty || [])].some(group => isWeaponInPropertyGroup(definition, group));
}

// 「有某些屬性的某分類武器」（{ categories: [simple|martial…], properties: [屬性 id…] }，屬性符合任一即可）；特殊武器不算。
function isWeaponInPropertyGroup(definition, group) {
  return Boolean(definition) && (group.categories || []).includes(definition.category)
    && (group.properties || []).some(property => definition.properties.includes(property));
}

// 刃之魔契：主手或副手可標記為契約武器（同時只有一把，兩把都勾時以主手為準）。
// 「契約」開關在選了刃之魔契後一律顯示；勾選的那一手由玩家自選近戰武器，不需要物品欄有這把武器。
// 契約武器熟練、可用魅力計算命中與傷害，傷害類型見下方的武器傷害類型選擇。
const PACT_WEAPON_HANDS = Object.freeze({
  main: Object.freeze({ selectId: "mainHand", checkboxId: "mainHandPactWeapon" }),
  off: Object.freeze({ selectId: "offHand", checkboxId: "offHandPactWeapon" })
});
// 舊版每手各有一個契約武器傷害選單，存的是中文名稱；還原時轉成 pactWeaponDamageType（normalizeLegacyPactWeaponDamage）。
const LEGACY_PACT_DAMAGE_IDS = Object.freeze({ main: "mainHandPactDamage", off: "offHandPactDamage" });
const LEGACY_PACT_DAMAGE_VALUES = Object.freeze({ "": "normal", 黯蝕: "necrotic", 心靈: "psychic", 光耀: "radiant" });

function canUsePactWeapon() {
  return hasCharacterClass("warlock") && hasWarlockInvocation("warlock-pact-of-the-blade");
}

function getPactWeaponHandWeapon(hand) {
  const name = document.getElementById(PACT_WEAPON_HANDS[hand]?.selectId)?.value || "";
  return isFixedHandChoice(name) ? null : getWeaponByName(name) || null;
}

// 勾選「契約」的那一手：裝備下拉列全部近戰武器，物品欄不為它補上武器，也不把它算成用掉的物品（inventory-ui.js）。
function isPactWeaponListHand(hand) {
  const config = PACT_WEAPON_HANDS[hand];
  if (!config || !canUsePactWeapon() || !document.getElementById(config.checkboxId)?.checked) return false;
  return hand !== "off" || !isPactWeaponListHand("main");
}

function isPactWeaponHand(hand) {
  return isPactWeaponListHand(hand) && Boolean(getPactWeaponHandWeapon(hand));
}

// 哪幾手的下拉是契約武器清單；改變時（勾選、職業或祈喚變動、還原存檔）由 syncWeaponDamageTypeControls 重建裝備下拉。
let pactWeaponListKey = null;
function getPactWeaponListKey() {
  return Object.keys(PACT_WEAPON_HANDS).filter(isPactWeaponListHand).join(",");
}

function normalizeLegacyPactWeaponDamage(data) {
  if (Object.hasOwn(data, "pactWeaponDamageType")) return data;
  const hand = data.mainHandPactWeapon === true ? "main" : (data.offHandPactWeapon === true ? "off" : "");
  const legacy = hand && Object.hasOwn(data, LEGACY_PACT_DAMAGE_IDS[hand]) ? data[LEGACY_PACT_DAMAGE_IDS[hand]] : undefined;
  return typeof legacy === "string" && Object.hasOwn(LEGACY_PACT_DAMAGE_VALUES, legacy)
    ? { ...data, pactWeaponDamageType: LEGACY_PACT_DAMAGE_VALUES[legacy] }
    : data;
}

// 橡棍術：角色卡由「☐橡棍術」決定哪一手用橡棍術計算（shillelaghWeaponHand：none、main、off）。
// 舊資料沒有這個欄位時記為 auto，維持舊版「準備了就自動套用」：短棒或長棍優先主手。
// 跑團模式另以持續效果（TabletopMode 的 shillelaghActive）決定是否生效，不看這個欄位的開關。
const SHILLELAGH_HAND_TOGGLES = Object.freeze({ main: "mainHandShillelagh", off: "offHandShillelagh" });

// 判斷規則用（橡棍術、武藝）：魔法款回基本款品名。
function getHandWeaponName(hand) {
  return getEquipmentBaseName(document.getElementById(PACT_WEAPON_HANDS[hand]?.selectId)?.value || "");
}

// 指定一手時只看那一手是否拿著短棒或長棍；不指定時依 getShillelaghTargetHand 主手優先。
function getShillelaghEligibleHand(preferredHand = "") {
  if (preferredHand) {
    const target = getShillelaghTargetHand({ isPrepared: true, [`${preferredHand}HandWeaponName`]: getHandWeaponName(preferredHand) });
    return target === preferredHand ? preferredHand : null;
  }
  return getShillelaghTargetHand({
    isPrepared: true,
    mainHandWeaponName: getHandWeaponName("main"),
    offHandWeaponName: getHandWeaponName("off")
  });
}

function getSheetShillelaghHand() {
  if (!hasPreparedSpell("shillelagh")) return null;
  const value = document.getElementById("shillelaghWeaponHand")?.value || "none";
  if (value === "auto") return getShillelaghEligibleHand();
  return value === "main" || value === "off" ? getShillelaghEligibleHand(value) : null;
}

// 跑團的橡棍術持續效果：角色卡勾了哪一手就用那一手，否則短棒或長棍優先主手。
function getActiveShillelaghHand() {
  const value = document.getElementById("shillelaghWeaponHand")?.value || "";
  return (value === "main" || value === "off" ? getShillelaghEligibleHand(value) : null) || getShillelaghEligibleHand();
}

function setSheetShillelaghHand(hand) {
  const field = document.getElementById("shillelaghWeaponHand");
  if (!field) return;
  field.value = hand === "main" || hand === "off" ? hand : "none";
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

// 武器傷害類型選擇：契約武器（黯蝕、心靈、光耀）、武僧氣貫拳腳的徒手打擊與橡棍術（力場）、臨時武器（由 DM 決定，預設鈍擊，可改穿刺、揮砍）。
// 選擇只存在 fieldId 的隱藏欄位：空值是沒選過、套用 defaultType，normal 是武器原本的類型。
// 裝備摘要視窗、刃之魔契卡片、氣貫拳腳段落、跑團動作與持續效果的下拉都是 createWeaponDamageTypeSelect 產生的鏡像，不存檔。
const WEAPON_DAMAGE_TYPE_CHOICES = Object.freeze({
  pact: Object.freeze({ fieldId: "pactWeaponDamageType", label: "契約武器", defaultType: "necrotic", types: Object.freeze(["necrotic", "psychic", "radiant"]) }),
  monk: Object.freeze({ fieldId: "monkUnarmedDamageType", label: "氣貫拳腳", defaultType: "force", types: Object.freeze(["force"]) }),
  // 本檔在法術目錄之前載入，等到讀取選項才取用持續效果。
  get shillelagh() {
    const { name, weaponDamage } = SpellCatalog.getPersistentEffect("shillelagh");
    return { fieldId: "shillelaghDamageType", label: name, defaultType: weaponDamage.damageType, types: [weaponDamage.damageType] };
  },
  improvised: Object.freeze({ fieldId: "improvisedDamageType", label: "臨時武器", defaultType: "normal", types: Object.freeze(["piercing", "slashing"]) })
});
// PDF 備註的簡寫：武器原本的類型另有對照，其餘取第一個字（黯蝕→黯、力場→力）。
const WEAPON_DAMAGE_TYPE_SHORT_LABELS = Object.freeze({ 揮砍: "砍", 穿刺: "刺", 鈍擊: "鈍" });

function getWeaponDamageTypeChoice(kind) {
  const config = WEAPON_DAMAGE_TYPE_CHOICES[kind];
  if (!config) return "";
  const value = document.getElementById(config.fieldId)?.value || "";
  return value === "normal" || config.types.includes(value) ? value : config.defaultType;
}

function setWeaponDamageTypeChoice(kind, value) {
  const config = WEAPON_DAMAGE_TYPE_CHOICES[kind];
  const field = config && document.getElementById(config.fieldId);
  if (!field || (value !== "normal" && !config.types.includes(value)) || field.value === value) return;
  field.value = value;
  populateHandAttacks();
  // 隱藏欄位的 change 事件讓自動存檔與跑團頁跟著更新。
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

function isMonkUnarmedDamageChoiceAvailable() {
  return hasCharacterClass("monk") && Boolean(window.hasClassFeature?.("monk", "monk-empowered-strikes", getCharacterClassLevel("monk")));
}

function getWeaponOwnDamageType(weapon) {
  return String(weapon?.傷害 || "").split(/\s+/u).slice(1).join(" ");
}

// 這一手的傷害類型由哪個能力決定：橡棍術優先（施放後才生效的主動效果），其次契約武器、武僧徒手打擊；臨時武器由玩家選。
function getHandDamageTypeChoiceKind(hand, options = {}) {
  const shillelaghHand = Object.hasOwn(options, "shillelaghHand") ? options.shillelaghHand : getSheetShillelaghHand();
  if (shillelaghHand === hand) return "shillelagh";
  if (isPactWeaponHand(hand)) return "pact";
  if (isImprovisedWeaponName(getHandWeaponName(hand))) return "improvised";
  return getHandWeaponName(hand) === "武藝" && isMonkUnarmedDamageChoiceAvailable() ? "monk" : "";
}

// 原本的類型：契約武器依目前標記的武器，橡棍術依適用武器，武藝與臨時武器預設都是鈍擊。
function getWeaponDamageTypeOriginalLabel(kind) {
  if (kind === "shillelagh") {
    const { originalTypes } = SpellCatalog.getPersistentEffect(kind).weaponDamage;
    return [...new Set(Object.values(originalTypes))].map(getDamageTypeLabel).join("或");
  }
  if (kind === "pact") {
    const hand = ["main", "off"].find(isPactWeaponHand);
    return hand ? getWeaponOwnDamageType(getPactWeaponHandWeapon(hand)) : "";
  }
  return kind ? "鈍擊" : "";
}

function getWeaponDamageTypeLabel(kind, originalLabel = getWeaponDamageTypeOriginalLabel(kind)) {
  const choice = getWeaponDamageTypeChoice(kind);
  return choice === "normal" ? originalLabel : getDamageTypeLabel(choice);
}

// PDF 備註的可選類型，例如「可選砍/黯/心/光」。
function getWeaponDamageTypeOptionsText(kind, originalLabel) {
  const config = WEAPON_DAMAGE_TYPE_CHOICES[kind];
  if (!config || !originalLabel) return "";
  const labels = [originalLabel, ...config.types.map(getDamageTypeLabel)];
  return `可選${labels.map(label => WEAPON_DAMAGE_TYPE_SHORT_LABELS[label] || label.slice(0, 1)).join("/")}`;
}

// 匯出 PDF 時加在武器備註最前面；關閉武器攻擊自動化時攻擊列是玩家自填，不加。
function getWeaponDamageTypePdfNotes() {
  if (!isWeaponAttackAutomationEnabled()) return {};
  return Object.fromEntries(calculateHandAttacks()
    .filter(result => result.details?.damageTypeChoice)
    .map(result => [result.key, getWeaponDamageTypeOptionsText(result.details.damageTypeChoice, result.details.originalDamageType)]));
}

function createWeaponDamageTypeSelect(kind) {
  const config = WEAPON_DAMAGE_TYPE_CHOICES[kind];
  if (!config) return null;
  const select = document.createElement("select");
  select.className = "weapon-damage-type-select";
  select.dataset.weaponDamageTypeChoice = kind;
  select.dataset.stateTransient = "true";
  select.setAttribute("aria-label", `${config.label}傷害類型`);
  ["normal", ...config.types].forEach(value => select.appendChild(new Option(value, value)));
  syncWeaponDamageTypeSelect(select);
  select.addEventListener("change", () => setWeaponDamageTypeChoice(kind, select.value));
  return select;
}

function syncWeaponDamageTypeSelect(select) {
  const kind = select.dataset.weaponDamageTypeChoice;
  const original = getWeaponDamageTypeOriginalLabel(kind);
  Array.from(select.options).forEach(option => {
    // 臨時武器沒有「原類型」，預設的鈍擊直接寫鈍擊。
    option.textContent = option.value === "normal"
      ? (kind === "improvised" ? original : original ? `原類型（${original}）` : "原類型")
      : getDamageTypeLabel(option.value);
  });
  select.value = getWeaponDamageTypeChoice(kind);
}

function createWeaponDamageTypePicker(kind, className = "weapon-damage-type-picker") {
  const picker = document.createElement("label");
  picker.className = className;
  picker.dataset.weaponDamageTypePicker = kind;
  const text = document.createElement("span");
  text.textContent = "傷害類型";
  picker.append(text, createWeaponDamageTypeSelect(kind));
  return picker;
}

// 職業頁與魔能祈喚卡片的下拉：能力可用時才顯示（重繪時由 renderHandAttacks 補上）。
function mountWeaponDamageTypePicker(container, kind, available) {
  if (!container) return;
  let picker = container.querySelector(`:scope > [data-weapon-damage-type-picker="${kind}"]`);
  if (!picker) {
    picker = createWeaponDamageTypePicker(kind);
    container.appendChild(picker);
  }
  picker.hidden = !available;
}

// 跑團動作說明放傷害類型下拉的能力（能力 ID → 選擇種類）；能力目前可用才回傳種類。
const WEAPON_DAMAGE_TYPE_FEATURES = Object.freeze({ "warlock-pact-of-the-blade": "pact", "monk-martial-arts": "monk" });

function getFeatureWeaponDamageTypeChoice(featureId) {
  const kind = WEAPON_DAMAGE_TYPE_FEATURES[featureId] || "";
  if (kind === "pact") return canUsePactWeapon() ? kind : "";
  return kind === "monk" && isMonkUnarmedDamageChoiceAvailable() ? kind : "";
}

function syncWeaponDamageTypeControls() {
  const pactAvailable = canUsePactWeapon();
  const shillelaghPrepared = hasPreparedSpell("shillelagh");
  const sheetShillelaghHand = getSheetShillelaghHand();
  if (getPactWeaponListKey() !== pactWeaponListKey || getSpecialWeaponListKey() !== specialWeaponListKey) refreshWeaponSelections();
  if (getSpecialArmorListKey() !== specialArmorListKey) refreshArmorSelection();
  Object.entries(PACT_WEAPON_HANDS).forEach(([hand, config]) => {
    const pactControl = document.querySelector(`[data-pact-weapon-hand="${hand}"]`);
    if (pactControl) pactControl.hidden = !pactAvailable;
    // 主手拿雙手武器時副手被佔用，副手不能當契約武器。
    const pactInput = document.getElementById(config.checkboxId);
    if (pactInput) pactInput.disabled = Boolean(document.getElementById(config.selectId)?.disabled);
    const shillelaghControl = document.querySelector(`[data-shillelagh-hand="${hand}"]`);
    const shillelaghInput = document.getElementById(SHILLELAGH_HAND_TOGGLES[hand]);
    if (shillelaghControl) shillelaghControl.hidden = !(shillelaghPrepared && getShillelaghEligibleHand(hand) === hand);
    if (shillelaghInput) shillelaghInput.checked = sheetShillelaghHand === hand;
    // 臨時武器的「投擲」：那一手選了臨時武器才出現；換成別的武器時隱藏，勾選保留但不影響計算。
    const thrownControl = document.querySelector(`[data-improvised-thrown-hand="${hand}"]`);
    const handSelect = document.getElementById(config.selectId);
    if (thrownControl) thrownControl.hidden = !(handSelect && !handSelect.disabled && handSelect.value === IMPROVISED_WEAPON_NAME);
  });
  const blade = document.querySelector('#eldritch-invocations-output input[data-invocation-id="warlock-pact-of-the-blade"]');
  mountWeaponDamageTypePicker(blade?.closest(".feature-choice-card"), "pact", pactAvailable);
  mountWeaponDamageTypePicker(document.querySelector(':is(#classFeatures, .class-features-extra) [data-feature-id="monk-empowered-strikes"]'), "monk", isMonkUnarmedDamageChoiceAvailable());
  document.querySelectorAll("select[data-weapon-damage-type-choice]").forEach(syncWeaponDamageTypeSelect);
  syncUnarmedStrikeSourceControls();
}

// 裝備摘要的傷害文字：可改類型時是按鈕，點了開啟選擇視窗。
function openWeaponDamageTypeDialog(kind, trigger) {
  const config = WEAPON_DAMAGE_TYPE_CHOICES[kind];
  if (!config) return;
  window.AppDialog.showContent({
    title: `${config.label}傷害類型`,
    content: createWeaponDamageTypePicker(kind, "weapon-damage-type-dialog"),
    confirmLabel: "完成",
    initialFocus: "content",
    trigger
  });
}

// 「主手 2」是替換裝備，只有同時持用兩把輕型武器時，副手才代表輕型額外攻擊。
function isLightExtraAttack(hand, weapon) {
  return hand === "off" && !isOffHandAlternateMain() && weaponHasProp(weapon, "輕型")
    && Boolean(getWeaponDefinition(getHandWeaponName("main"))?.properties.includes("light"));
}

// 逐手檢查武器專長。
// 近戰武器的「投擲」另算，避免把投擲加值混入一般傷害。
function getFeatWeaponDamage(ids, hand, weapon, versatileDie, definition = getWeaponDefinition(weapon)) {
  const kind = definition?.kind;
  if (!kind || !ids.size) return [];
  const other = isOffHandAlternateMain() ? null : getWeaponByName(getHandWeaponName(hand === "main" ? "off" : "main"));
  const otherWeapon = other && !isUnarmedHandChoice(getEquipmentRuleName(other));
  const lightExtra = isLightExtraAttack(hand, weapon);
  const oneMelee = kind === "melee" && !otherWeapon && !hasTwoHandedProperty(weapon);
  const throwable = weaponHasProp(weapon, "投擲");
  const result = [];
  for (const id of ids) {
    const rule = window.getFeatRules(id)?.weaponDamage;
    if (!rule || (rule.weapons && !rule.weapons.includes(getEquipmentRuleName(weapon)))) continue;
    if (rule.when === "lightExtra" && !lightExtra) continue;
    if (rule.when === "oneHandedMelee" && (!oneMelee || (versatileDie && !throwable))) continue;
    if (rule.when === "thrown" && !throwable) continue;
    result.push({
      id, label: window.getFeatName(id), ability: rule.when === "lightExtra",
      bonus: rule.bonus || 0,
      thrownOnly: rule.when === "thrown" ? kind === "melee" : rule.when === "oneHandedMelee" && Boolean(versatileDie)
    });
  }
  return result;
}
