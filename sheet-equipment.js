// ====== 裝備,武器,法術相關工具 ======
function getEquipmentList(key) {
  const value = globalThis[key];
  return Array.isArray(value) ? value : [];
}

function getAllWeapons(includeShield = false) {
  let list = [];
  if (includeShield) {
    list = list.concat(getEquipmentList("shield"));
  }
  if (isMonkClassSelected()) {
    list = list.concat([getMonkMartialArtsWeapon()]);
  }
  list = list
    .concat(getFixedHandChoiceWeapons())
    .concat(getEquipmentList("weapons_simple_melee"))
    .concat(getEquipmentList("weapons_simple_ranged"))
    .concat(getEquipmentList("weapons_martial_melee"))
    .concat(getEquipmentList("weapons_martial_ranged"))
    // 特殊武器（鏈條（武器））：getWeaponByName 查得到；下拉只在熟練時列出（filterSpecialWeaponSections）。
    .concat(getEquipmentList("weapons_special"))
    // 新武器（自訂物品 6b）：getWeaponByName 與精通選單查得到；裝備下拉另外收在「自創武器」（getUserEquipmentSections）。
    .concat(window.MagicItemCatalog?.getUserWeapons?.() || []);
  return list;
}
function isMonkClassSelected() {
  return hasCharacterClass("monk");
}
// 武藝骰看武僧的職業等級（呼叫端都只在武僧時呼叫；等級未填時視為 1 級）。
function getMonkMartialArtsDie() {
  const level = getCharacterClassLevel("monk") || 1;
  return getMonkMartialArtsDieByLevel(level);
}
// 6 級氣貫拳腳可改為力場傷害，由武器傷害類型選擇（getHandDamageTypeChoiceKind）套用。
function getMonkMartialArtsWeapon() {
  return {
    名稱: "武藝",
    傷害: `${getMonkMartialArtsDie()} 鈍擊`,
    精通: "-",
    重量: "無",
    價格: "無",
    屬性1: "未穿甲未持盾，只用徒手或武僧武器才能用武藝",
    屬性2: null,
    屬性3: null,
    屬性4: null
  };
}

// 主手／副手下拉一律有的固定選項（不需要物品欄有東西）：徒手（武僧看到的是「武藝」）與臨時武器。
// 徒手與武藝都表示這隻手空著，不算物品、不會掉落。臨時武器是手上的雜物。
// 臨時武器旁的「投擲」勾選（每手一個，比照契約、橡棍術）決定近戰（力量）或投擲（敏捷），勾了時名稱顯示「臨時武器（投擲）」。
const UNARMED_STRIKE_NAME = "徒手";
const MONK_UNARMED_NAME = "武藝";
const IMPROVISED_WEAPON_NAME = "臨時武器";
const IMPROVISED_THROWN_LABEL = "臨時武器（投擲）";
const IMPROVISED_THROWN_RANGE = "20/60";
const IMPROVISED_THROWN_TOGGLES = Object.freeze({ main: "mainHandImprovisedThrown", off: "offHandImprovisedThrown" });

// 沒有武器精通（精通寫 "-"，hasMeaningfulEquipmentValue 不算），也沒有武器屬性。
function getFixedHandChoiceWeapons() {
  const fixed = (名稱, 傷害) => ({ 名稱, 傷害, 精通: "-", 重量: "-", 價格: "-", 屬性1: null, 屬性2: null, 屬性3: null, 屬性4: null });
  return [fixed(UNARMED_STRIKE_NAME, "1 鈍擊"), fixed(IMPROVISED_WEAPON_NAME, "1d4 鈍擊")];
}

// 固定選項（徒手、武藝、臨時武器）：不是物品欄的物品，也沒有武器精通。
function isFixedHandChoice(name) {
  return [UNARMED_STRIKE_NAME, MONK_UNARMED_NAME, IMPROVISED_WEAPON_NAME].includes(name);
}
function isUnarmedHandChoice(name) {
  return name === UNARMED_STRIKE_NAME || name === MONK_UNARMED_NAME;
}
function isImprovisedWeaponName(name) {
  return name === IMPROVISED_WEAPON_NAME;
}
// 這一手拿臨時武器而且勾了「投擲」：換成別的武器時勾選保留但不影響計算（比照契約勾選），勾選框隱藏。
function isImprovisedThrownHand(hand) {
  const select = document.getElementById(hand === "main" ? "mainHand" : "offHand");
  return Boolean(select) && !select.disabled && select.value === IMPROVISED_WEAPON_NAME
    && document.getElementById(IMPROVISED_THROWN_TOGGLES[hand])?.checked === true;
}
// 投擲的臨時武器：名稱「臨時武器（投擲）」、屬性寫射程，基本款仍是臨時武器（判斷規則用 getEquipmentRuleName）。
function withImprovisedThrow(weapon, hand) {
  return weapon && isImprovisedThrownHand(hand)
    ? { ...weapon, 名稱: IMPROVISED_THROWN_LABEL, 基本款: IMPROVISED_WEAPON_NAME, 屬性1: `投擲 (射程 ${IMPROVISED_THROWN_RANGE})` }
    : weapon;
}
// 攻擊列、裝備摘要顯示的名稱：投擲的臨時武器寫「臨時武器（投擲）」，其他照裝備欄位的值。
function getHandDisplayName(hand, name) {
  return isImprovisedThrownHand(hand) ? IMPROVISED_THROWN_LABEL : formatEquipmentName(name);
}
// 這隻手是不是空著：沒選、徒手或武藝。
function isEmptyHandChoice(name) {
  return !name || isUnarmedHandChoice(name);
}
// 雙手都空（徒手打擊「雙手都空時」的骰）：主手、副手都空著，主手 2 也沒拿盾牌。副手被雙手武器佔用時主手不是空的。
function areBothHandsEmpty() {
  const mainHand = document.getElementById("mainHand")?.value || "";
  const offHandSelect = document.getElementById("offHand");
  const offHand = offHandSelect && !offHandSelect.disabled ? offHandSelect.value : "";
  if (isOffHandAlternateMain() && isEffectiveEquippedShield()) return false;
  return isEmptyHandChoice(mainHand) && isEmptyHandChoice(offHand);
}
// 這個職業的徒手選項：武僧是「武藝」，其他職業是「徒手」。換職業時兩者對換（refreshWeaponSelections）。
function getClassUnarmedChoice(value) {
  if (!isUnarmedHandChoice(value)) return value;
  return isMonkClassSelected() ? MONK_UNARMED_NAME : UNARMED_STRIKE_NAME;
}
// 裝備欄位的值對應的基本款品名：魔法款（例如「長劍+2」）回基本款，其他名稱原樣回傳。可變形的物品（王者權杖）回目前形態的武器。
// 手持的非武器魔法物品（魔杖等）沒有基本款，原樣回傳。
function getEquipmentBaseName(name) {
  const magic = window.MagicItemCatalog?.resolveEquipmentName(name);
  if (!magic) return name;
  return window.Inventory?.getMagicFormBase(magic.id) || magic.base || name;
}

// 裝備欄位的值是手持的非武器魔法物品（魔杖、權杖等，MagicItemCatalog.isHandHeld）時回傳目錄的那一筆 { name, id, selection, base: "" }，否則為 null。
// 放在手上只佔用那隻手：不是武器（getWeaponByName() 查不到），沒有攻擊列，熟練、精通、武僧武器、雙持等判斷都不把它當武器。
// 裝備欄位的值在畫面上的名稱：自訂物品（值以「(自訂)」結尾）去掉後綴（分享頁是「名稱(自創)」，規劃 21.32）；
// 作品找不到時保留值並標「（找不到）」（規劃 22.6 第 5 點）。其他名稱照原樣。
function formatEquipmentName(name) {
  const catalog = window.MagicItemCatalog;
  if (!name || !catalog?.isUserItemName?.(name)) return name || "";
  const shown = catalog.getShownName(name);
  return catalog.resolveEquipmentName(name) ? shown : `${shown}（找不到）`;
}

// 裝備下拉裡魔法物品的英文名稱，接在選項文字後面。
function getMagicEquipmentEnglishSuffix(name) {
  const catalog = window.MagicItemCatalog;
  if (!name) return "";
  const magic = catalog?.resolveEquipmentName?.(name);
  const nameEn = magic ? catalog.get(magic.id)?.nameEn : "";
  return nameEn ? `（${nameEn}）` : "";
}

function getHeldMagicItem(name) {
  const magic = name ? window.MagicItemCatalog?.resolveEquipmentName(name) : null;
  return magic && !magic.base ? magic : null;
}

// 由裝備欄位的值查定義：魔法款是基本款的定義換上自己的名稱，多一個「基本款」，傷害、屬性、精通、AC、分類都繼承基本款。判斷規則時用 getEquipmentRuleName()。
function withMagicEquipmentName(definition, name) {
  if (!definition || definition.名稱 === name) return definition;
  const variant = { ...definition, 名稱: name, 基本款: definition.名稱 };
  const magic = window.MagicItemCatalog?.resolveEquipmentName(name);
  const extra = magic && window.MagicItemCatalog.get(magic.id)?.masteries;
  if (extra?.length) {
    variant.masteries = [...new Set([...getWeaponMasteryNames(definition), ...extra])];
    variant.精通 = variant.masteries.join("、");
  }
  return variant;
}

function getWeaponMasteryNames(weapon) {
  return weapon?.masteries || (hasMeaningfulEquipmentValue(weapon?.精通) ? [weapon.精通] : []);
}

function getEquipmentRuleName(item) {
  return item?.基本款 || item?.名稱;
}

function hasTwoHandedProperty(weapon) {
  return [weapon?.屬性1, weapon?.屬性2, weapon?.屬性3, weapon?.屬性4].some(p => p?.includes("雙手"));
}
function populateSelect(selectEl, items) {
  selectEl.innerHTML = ""; // 清空選項
  const emptyOption = document.createElement("option");
  emptyOption.value = "";
  emptyOption.textContent = "-- 請選擇 --";
  selectEl.appendChild(emptyOption);
  items.forEach(item => {
    const option = document.createElement("option");
    option.value = item.名稱;
    option.textContent = item.名稱;
    selectEl.appendChild(option);
  });
}
// 裝備下拉（slot：mainHand／offHand／armor）只列物品欄有的武器、護甲與盾牌；武僧武藝不需要物品。
// 同名武器主手、副手都拿時物品欄要有 2 件。目前選取或存檔中的值（keepValue）不在物品欄時保留並標示，不替玩家清掉。
// 勾選「契約」的那一手（isPactWeaponListHand）改列全部近戰武器、不看物品欄（filterPactWeaponSections）。
let pendingEquipmentValues = null;
function filterEquipmentSectionsByInventory(sections, slot, keepValue) {
  const pactHand = slot === "mainHand" ? "main" : (slot === "offHand" ? "off" : "");
  if (pactHand && isPactWeaponListHand(pactHand)) return filterPactWeaponSections(sections, keepValue);
  // 只以文字管理物品時列出全部裝備；魔法款沒有對應的物品，目前的選擇保留。
  if (window.Inventory?.isTextOnly()) return withKeptMagicOption(sections, keepValue, "");
  const counts = window.Inventory?.getEquippableCounts();
  if (!counts) return sections;
  const mainHand = document.getElementById("mainHand")?.value || "";
  const owned = name => isShieldItem(name) ? (name === "盾牌" ? counts.shields : counts.magicShields.get(name) || 0)
    : slot === "armor" ? counts.armors.get(name) || 0 : counts.weapons.get(name) || 0;
  // 主手的契約武器不從物品欄拿，副手同名只要 1 件。
  const needed = name => slot === "offHand" && !isShieldItem(name) && name === mainHand && !isPactWeaponListHand("main") ? 2 : 1;
  const notOwnedText = name => `${name}（${owned(name) ? `物品欄只有 ${owned(name)} 件` : "不在物品欄"}）`;
  const catalog = window.MagicItemCatalog;
  const isUserName = name => catalog?.isUserItemName?.(name) === true;
  // 內容庫的自訂物品（6a）不接在基本款後面，收在最後的「自創武器／自創盾牌／自創物品／自創護甲」（規劃 21.24、21.32）。
  const allMagicEquipment = window.Inventory.getMagicEquipment(slot);
  const magicEquipment = allMagicEquipment.filter(entry => !isUserName(entry.name));
  const keptMagic = keepValue && !isUserName(keepValue) ? catalog?.resolveEquipmentName(keepValue) : null;
  // 手持的非武器魔法物品（魔杖等）排在最後一組，只有主手與副手；數量與保留規則和武器相同（下方的 owned、needed）。
  const heldNames = pactHand ? magicEquipment.filter(entry => !entry.base).map(entry => entry.name) : [];
  if (pactHand && getHeldMagicItem(keepValue) && !heldNames.includes(keepValue)) heldNames.push(keepValue);
  const userSections = getUserEquipmentSections(sections, slot, allMagicEquipment.filter(entry => isUserName(entry.name)), keepValue, owned, needed, notOwnedText);
  const visible = [...sections, { label: "手持魔法物品", items: heldNames.map(name => ({ 名稱: name })) }, ...userSections].map(section => section.user ? section : ({
    ...section,
    items: section.items.flatMap((item) => {
      const name = item.名稱;
      // 魔法款是獨立的選項，緊接在同名基本款後面，value 是魔法款自己的名稱。
      const magicNames = magicEquipment.filter(entry => entry.base === name).map(entry => entry.name);
      if (keptMagic?.base === name && !magicNames.includes(keepValue)) magicNames.push(keepValue);
      const magic = magicNames.flatMap((magicName) => {
        const option = { ...item, 名稱: magicName, 基本款: name };
        if (owned(magicName) >= needed(magicName)) return [option];
        return magicName === keepValue ? [{ ...option, 選項文字: notOwnedText(magicName) }] : [];
      });
      if (isFixedHandChoice(name) || owned(name) >= needed(name)) return [item, ...magic];
      if (!keepValue || name !== keepValue) return magic;
      // 已標「（沒有熟練）」的特殊武器沿用那個標示。
      return [{ ...item, 選項文字: item.選項文字 || notOwnedText(name) }, ...magic];
    })
  })).filter(section => section.items.length > 0);
  // 只有存檔以 UID 指向暫缺的私人裝備，才把原值留在這一格，避免重新讀檔時被清空。
  const missing = keepValue && !keptMagic && window.Inventory.getMissingDmgEquipment?.(slot);
  if (missing && missing.name === keepValue && !visible.some(section => section.items.some(item => item.名稱 === keepValue))) {
    visible.push({ items: [{ 名稱: keepValue, 選項文字: missing.label }] });
  }
  return visible;
}

// 內容庫的自訂物品在裝備下拉的分組（規劃 21.32）：主手、副手是「自創武器」（雙手武器在副手被主手佔用時照內建規則拿掉）、
// 「自創盾牌」（只有列盾牌的下拉）與「自創物品」（手持的奇物），護甲是「自創護甲」；選項文字只寫名稱。
// 數量不夠或作品找不到時，目前選的值保留並標示（「（不在物品欄）」「（找不到）」），不替玩家清掉。
function getUserEquipmentSections(sections, slot, userEquipment, keepValue, owned, needed, notOwnedText) {
  const catalog = window.MagicItemCatalog;
  if (!catalog?.isUserItemName) return [];
  const listsShield = sections.some(section => section.items.some(item => item.名稱 === "盾牌"));
  const listsTwoHanded = sections.some(section => section.items.some(item => hasTwoHandedProperty(item)));
  const groupOf = (base) => {
    if (slot === "armor") return base && !isShieldItem(base) ? "armor" : "";
    if (base === "") return "item";
    if (isShieldItem(base)) return listsShield ? "shield" : "";
    return getWeaponByName(base) ? "weapon" : "";
  };
  const names = new Map(userEquipment.map(entry => [entry.name, entry.base]));
  if (keepValue && catalog.isUserItemName(keepValue) && !names.has(keepValue)) {
    const kept = catalog.resolveEquipmentName(keepValue);
    names.set(keepValue, kept ? kept.base : null);
  }
  const groups = { weapon: [], shield: [], item: [], armor: [] };
  names.forEach((base, name) => {
    const shown = catalog.getShownName(name);
    if (base === null) {
      // 作品找不到：只留目前選的值，放在這個欄位的那一組。
      groups[slot === "armor" ? "armor" : "weapon"].push({ 名稱: name, 選項文字: `${shown}（找不到）` });
      return;
    }
    const group = groupOf(base);
    if (!group) return;
    const definition = slot === "armor" ? getArmorByName(name) : getWeaponOrShieldByName(name);
    if (group === "weapon" && !listsTwoHanded && hasTwoHandedProperty(definition)) return;
    const option = { ...(definition || {}), 名稱: name, ...(base && base !== name ? { 基本款: base } : {}), 選項文字: shown };
    // 特殊武器、特殊護甲（新武器・護甲 6b）只在熟練（受過訓練）時列出；已經裝備、之後失去熟練的保留並標「（沒有熟練）」（規劃 22.3）。
    const special = group === "weapon" ? getWeaponDefinition(name)?.category === "special" : group === "armor" && definition?.分類 === "特殊";
    const proficient = !special || (group === "weapon" ? isWeaponProficient(definition) : isArmorProficient(definition));
    if (!proficient) {
      if (name === keepValue) groups[group].push({ ...option, 選項文字: `${shown}（沒有熟練）` });
      return;
    }
    if (owned(name) >= needed(name)) groups[group].push(option);
    else if (name === keepValue) groups[group].push({ ...option, 選項文字: notOwnedText(name).replace(name, shown) });
  });
  const label = kind => window.getUserContentGroupLabel?.(kind) || `自創${({ weapon: "武器", shield: "盾牌", item: "物品", armor: "護甲" })[kind]}`;
  return ["weapon", "shield", "item", "armor"].filter(kind => groups[kind].length).map(kind => ({ label: label(kind), user: true, items: groups[kind] }));
}

// 清單沒有對應物品（只以文字管理、契約武器）時，目前選的魔法款仍留一個選項，不替玩家清掉；suffix 是標示文字。
function withKeptMagicOption(sections, keepValue, suffix) {
  const kept = keepValue ? window.MagicItemCatalog?.resolveEquipmentName(keepValue) : null;
  if (!kept) return sections;
  const shown = formatEquipmentName(keepValue);
  if (!kept.base) return [...sections, { label: "手持魔法物品", items: [{ 名稱: keepValue, 選項文字: `${shown}${suffix}` }] }];
  return sections.map(section => ({
    ...section,
    items: section.items.flatMap(item => item.名稱 === kept.base
      ? [item, { ...item, 名稱: keepValue, 基本款: kept.base, 選項文字: `${shown}${suffix}` }]
      : [item])
  }));
}

// 契約武器由玩家召喚：只留近戰武器（武藝跟著職業顯示；徒手、臨時武器不是召喚的武器，不列）。目前選取的遠程武器或盾牌保留並標示，不替玩家清掉。
function filterPactWeaponSections(sections, keepValue) {
  const isMelee = name => name === MONK_UNARMED_NAME
    || (!isFixedHandChoice(name) && Boolean(getWeaponByName(name)) && !isRangedWeapon(getWeaponByName(name)));
  // 徒手、臨時武器是近戰攻擊，只是不能當契約武器。
  const notPactText = name => isFixedHandChoice(name) ? "（不能當契約武器）" : "（不是近戰武器）";
  return withKeptMagicOption(sections, keepValue, isMelee(keepValue) ? "（契約武器，沒有魔法加值）" : "（不是近戰武器）").map(section => ({
    ...section,
    items: section.items.flatMap(item => {
      if (item.基本款 || isMelee(item.名稱)) return [item];
      return keepValue && item.名稱 === keepValue ? [{ ...item, 選項文字: `${item.名稱}${notPactText(item.名稱)}` }] : [];
    })
  })).filter(section => section.items.length > 0);
}

// 特殊武器與特殊護甲（規劃 22.3）只在角色熟練（受過訓練）時列出；目前選的（例如之後失去熟練）保留並標「（沒有熟練）」，不替玩家清掉。
// 物品欄與契約武器的篩選在這之後（filterEquipmentSectionsByInventory）。
function filterSpecialWeaponSections(sections, keepValue, isProficient = isWeaponProficient) {
  return sections.map(section => !section.special ? section : {
    ...section,
    items: section.items.flatMap(item => {
      if (isProficient(item)) return [item];
      return keepValue && item.名稱 === keepValue ? [{ ...item, 選項文字: getSpecialWeaponUnproficientLabel(item.名稱) }] : [];
    })
  }).filter(section => section.items.length > 0);
}

// 沒有熟練的特殊武器在下拉的文字：「鏈條（武器）」寫成「鏈條（沒有熟練）」。
function getSpecialWeaponUnproficientLabel(name) {
  return `${String(name).replace(/（武器）$/u, "")}（沒有熟練）`;
}

// 熟練的特殊武器名稱（逗號相連，含自訂物品的新武器）；改變時（得到或失去熟練）由 syncWeaponDamageTypeControls 重建裝備下拉。
let specialWeaponListKey = null;
function getSpecialWeaponListKey() {
  const userSpecial = (window.MagicItemCatalog?.getUserWeapons?.() || []).filter(weapon => getWeaponDefinition(weapon.名稱)?.category === "special");
  return [...getEquipmentList("weapons_special"), ...userSpecial].filter(isWeaponProficient).map(weapon => weapon.名稱).join(",");
}
// 受過訓練的特殊護甲（自訂物品的新護甲，6b）：改變時重建護甲下拉（失去訓練時已穿的保留並標「（沒有熟練）」）。
let specialArmorListKey = null;
function getSpecialArmorListKey() {
  return (window.MagicItemCatalog?.getUserArmors?.() || []).filter(armor => armor.分類 === "特殊" && isArmorProficient(armor)).map(armor => armor.名稱).join(",");
}

function populateSelectWithSections(selectEl, sections, { slot = "", keepValue = "" } = {}) {
  const visibleSections = slot === "mainHand" || slot === "offHand" ? filterSpecialWeaponSections(sections, keepValue)
    : slot === "armor" ? filterSpecialWeaponSections(sections, keepValue, isArmorProficient) : sections;
  const shownSections = slot ? filterEquipmentSectionsByInventory(visibleSections, slot, keepValue) : visibleSections;
  selectEl.innerHTML = "";
  const emptyOption = document.createElement("option");
  emptyOption.value = "";
  emptyOption.textContent = "-- 請選擇 --";
  selectEl.appendChild(emptyOption);
  // 物品欄沒有武器時：主手、副手的固定選項（徒手、臨時武器）照常列出，提示接在它們後面。
  const appendEmptyHint = () => {
    const hintOption = document.createElement("option");
    hintOption.value = "";
    hintOption.textContent = slot === "armor" ? "（物品欄沒有護甲）" : "（物品欄沒有武器）";
    hintOption.disabled = true;
    selectEl.appendChild(hintOption);
  };
  const showEmptyHint = slot && !shownSections.some(section => !section.fixed);
  if (showEmptyHint && !shownSections.length) appendEmptyHint();

  shownSections.forEach((section, index) => {
    if (section.label) {
      const headingOption = document.createElement("option");
      headingOption.value = "";
      headingOption.textContent = `-- ${section.label} --`;
      headingOption.disabled = true;
      selectEl.appendChild(headingOption);
    }

    section.items.forEach(item => {
      const option = document.createElement("option");
      option.value = item.名稱;
      const label = item.選項文字 || item.名稱;
      const english = getMagicEquipmentEnglishSuffix(item.名稱);
      option.textContent = label + english;
      if (english) option.dataset.shortCaption = label;
      selectEl.appendChild(option);
    });
    if (showEmptyHint && index === shownSections.length - 1) appendEmptyHint();
  });
}

// 要保留並標示的選項。載入期間只看存檔的值：下拉這時還是上一個角色的選擇，存檔沒有裝備時不能退回它。
function getEquipmentKeepValue(select, slot) {
  return pendingEquipmentValues ? pendingEquipmentValues[slot] || "" : select?.value || "";
}

function syncEquipmentCaption(select) {
  setSheetSelectCaption(select, select.selectedOptions[0]?.dataset.shortCaption);
}

function refreshArmorSelection() {
  const armorSelect = document.getElementById("armor");
  if (!armorSelect) return;
  const previous = armorSelect.value;
  specialArmorListKey = getSpecialArmorListKey();
  populateSelectWithSections(armorSelect, getArmorSections(false), { slot: "armor", keepValue: getEquipmentKeepValue(armorSelect, "armor") });
  armorSelect.value = previous;
  if (armorSelect.value !== previous) armorSelect.value = "";
  syncEquipmentCaption(armorSelect);
}

function getWeaponSections(includeShield = false, excludeTwoHanded = false) {
  const sections = [
    { label: "簡易近戰", items: weapons_simple_melee },
    { label: "簡易遠程", items: weapons_simple_ranged },
    { label: "軍用近戰", items: weapons_martial_melee },
    { label: "軍用遠程", items: weapons_martial_ranged }
  ];
  // 固定選項排在最前面、沒有分組標題：武僧的「徒手」由「武藝」取代。
  const [unarmed, ...improvised] = getFixedHandChoiceWeapons();
  sections.unshift({ label: "", fixed: true, items: [isMonkClassSelected() ? getMonkMartialArtsWeapon() : unarmed, ...improvised] });

  if (includeShield) {
    sections.push({ label: "盾牌", items: shield });
  }

  // 特殊武器一組：只列熟練的（目前選的保留並標示），由 filterSpecialWeaponSections 篩。
  if (getEquipmentList("weapons_special").length) sections.push({ label: "特殊", special: true, items: getEquipmentList("weapons_special") });

  if (!excludeTwoHanded) return sections;

  return sections
    .map(section => ({
      ...section,
      items: section.items.filter(item => !hasTwoHandedProperty(item))
    }))
    .filter(section => section.items.length > 0);
}

function getArmorSections(includeShield = false) {
  const sections = [
    { label: "輕甲", items: armors.filter(a => a.分類 === "輕甲") },
    { label: "中甲", items: armors.filter(a => a.分類 === "中甲") },
    { label: "重甲", items: armors.filter(a => a.分類 === "重甲") }
  ];
  // 特殊護甲（內建沒有；第 6 步的自訂特殊護甲）：只列受過訓練的，由 filterSpecialWeaponSections 篩。
  const specialArmor = armors.filter(a => a.分類 === "特殊");
  if (specialArmor.length) sections.push({ label: "特殊", special: true, items: specialArmor });

  if (includeShield) {
    sections.push({ label: "盾牌", items: shield });
  }
  return sections;
}

function isShieldItem(name) {
  return getEquipmentBaseName(name) === "盾牌";
}

function isOffHandAlternateMain() {
  return document.getElementById("offHandAsMain")?.checked === true;
}

function getWeaponByName(name) {
  const base = getEquipmentBaseName(name);
  return withMagicEquipmentName(getAllWeaponsWithoutShield().find(weapon => weapon.名稱 === base), name);
}

function getWeaponOrShieldByName(name) {
  const base = getEquipmentBaseName(name);
  return withMagicEquipmentName(getAllWeaponsWithShield().find(weapon => weapon.名稱 === base), name);
}

function getArmorByName(name) {
  const base = getEquipmentBaseName(name);
  // 新護甲（自訂物品 6b）的定義在魔法物品目錄的使用者物品層。
  const definition = armors.find(armor => armor.名稱 === base) || (window.MagicItemCatalog?.getUserArmors?.() || []).find(armor => armor.名稱 === base);
  return withMagicEquipmentName(definition, name);
}

function isEffectiveShieldEquippedForState(state, options = {}) {
  const alternateMain = state?.offHandAsMain === true;
  // PDF 使用匯出時的裝備實例。缺包的盾牌保留選擇，不能視為已持盾。
  const inventory = state?.__inventory;
  const uid = inventory?.equipped?.[alternateMain ? "shield" : "offHand"];
  const magicId = uid && inventory.items?.find(item => item.uid === uid)?.magic?.id;
  if (window.MagicItemCatalog?.isDmgId?.(magicId) && !window.MagicItemCatalog.get(magicId)) return false;
  if (!alternateMain) return isShieldItem(String(state?.offHand || ""));
  const proficient = typeof options.isShieldProficient === "function"
    ? options.isShieldProficient(state)
    : false;
  const weaponIsTwoHanded = typeof options.isTwoHandedWeapon === "function"
    ? options.isTwoHandedWeapon
    : () => false;
  return state?.main2Shield === true
    && proficient
    && ![state?.mainHand, state?.offHand].filter(Boolean).some(weaponIsTwoHanded);
}

function isMain2ShieldEligible() {
  if (!isOffHandAlternateMain() || !isShieldProficient()) return false;
  // 需要物品欄有盾牌；已勾選的舊資料保留，取消後要有盾牌才能再勾。
  const shieldOwned = !window.Inventory || window.Inventory.isTextOnly() || window.Inventory.getEquippableCounts().shields > 0
    || window.Inventory.getEquippableCounts().magicShields.size > 0 || document.getElementById("main2Shield")?.checked === true;
  if (!shieldOwned) return false;
  return ["mainHand", "offHand"].every(id => {
    const name = document.getElementById(id)?.value || "";
    return !name || !hasTwoHandedProperty(getWeaponByName(name));
  });
}

// 主手 2 拿著的盾牌名稱（裝備摘要、荒野形態顯示用）。
function getMain2ShieldLabel() {
  const held = window.Inventory?.entries().find(entry => entry.slot === "shield");
  return held ? formatEquipmentName(window.Inventory.getEquipmentValue(held)) || "盾牌" : "盾牌";
}

// 跑團模式的昏迷（tabletop-mode.js）：手上的東西掉落。清空主手、副手（主手 2），取消主手 2 的盾牌，物品回到物品欄；
// 契約、橡棍等各手的勾選與主手 2 的盾牌下拉保留原值。回傳卸下前的選擇與掉落物品的名稱，手上沒東西時回傳 null。
function dropHeldEquipment() {
  const mainHand = document.getElementById("mainHand");
  const offHand = document.getElementById("offHand");
  const shieldToggle = document.getElementById("main2Shield");
  // 載入存檔途中（生命值欄位還原成 0）不動裝備欄位，以存檔為準。
  if (!mainHand || !offHand || characterStateLoadDepth) return null;
  // 徒手、武藝不是拿在手上的東西，不會掉落；臨時武器照樣掉。
  const held = select => select.disabled || isEmptyHandChoice(select.value) ? "" : select.value;
  const saved = {
    mainHand: held(mainHand),
    offHand: held(offHand),
    main2Shield: isOffHandAlternateMain() && shieldToggle?.checked === true,
    main2ShieldItem: document.getElementById("main2ShieldItem")?.value || ""
  };
  if (!saved.mainHand && !saved.offHand && !saved.main2Shield) return null;
  const equipped = window.Inventory?.getState().equipped;
  if (equipped) {
    const uids = Object.fromEntries(Object.entries({ mainHand: saved.mainHand, offHand: saved.offHand, shield: saved.main2Shield })
      .filter(([slot, held]) => held && equipped[slot]).map(([slot]) => [slot, equipped[slot]]));
    if (Object.keys(uids).length) saved.uids = uids;
  }
  const labels = [saved.mainHand, saved.offHand, saved.main2Shield ? getMain2ShieldLabel() : ""].filter(Boolean);
  if (saved.main2Shield) {
    shieldToggle.checked = false;
    shieldToggle.dispatchEvent(new Event("change", { bubbles: true }));
  }
  [mainHand, offHand].forEach((select) => {
    if (!held(select)) return;
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return { saved, labels };
}

// 撿回 dropHeldEquipment() 卸下的物品：只填目前空著的欄位，物品欄已經沒有的（下拉沒有這個選項）跳過。
// 回傳 { restored, missing }：撿回與沒撿回的物品名稱。
function restoreHeldEquipment(saved = {}) {
  const restored = [];
  const missing = [];
  const dropUid = slot => {
    const uid = saved.uids?.[slot];
    const entry = uid && window.Inventory?.getEntry(uid);
    const current = entry && !entry.slot && window.Inventory.getEquipmentValue(entry);
    return { uid, name: current && window.Inventory.canEquipUid(uid, current, slot) ? current : "" };
  };
  [["mainHand", saved.mainHand], ["offHand", saved.offHand]].forEach(([id, value]) => {
    const select = document.getElementById(id);
    if (!value || !select) return;
    const exact = dropUid(id);
    if (select.disabled || select.value || (exact.uid && !exact.name)) {
      missing.push(value);
      return;
    }
    const name = exact.uid ? exact.name : value;
    select.value = name;
    if (select.value !== name) {
      select.value = "";
      missing.push(value);
      return;
    }
    const event = new Event("change", { bubbles: true });
    if (exact.uid) event.inventoryEquipmentUid = exact.uid;
    select.dispatchEvent(event);
    restored.push(name);
  });
  if (saved.main2Shield) {
    const shieldToggle = document.getElementById("main2Shield");
    const label = saved.main2ShieldItem || "盾牌";
    const exact = dropUid("shield");
    syncMain2ShieldControl({ legalize: false });
    if ((!exact.uid || exact.name) && shieldToggle && !shieldToggle.checked && !shieldToggle.disabled && isMain2ShieldEligible()) {
      const shieldSelect = document.getElementById("main2ShieldItem");
      if (shieldSelect && (exact.name || saved.main2ShieldItem)) shieldSelect.dataset.choice = exact.name || saved.main2ShieldItem;
      shieldToggle.checked = true;
      const event = new Event("change", { bubbles: true });
      if (exact.uid) event.inventoryEquipmentUid = exact.uid;
      shieldToggle.dispatchEvent(event);
      restored.push(getMain2ShieldLabel() || label);
    } else {
      missing.push(label);
    }
  }
  return { restored, missing };
}

function isEffectiveEquippedShield() {
  const missing = window.Inventory?.getMissingDmgEquipment?.("shield");
  if (missing && isOffHandAlternateMain() && [true, missing.name].includes(getMain2ShieldChoice())) return false;
  return isEffectiveShieldEquippedForState({
    offHandAsMain: isOffHandAlternateMain(),
    main2Shield: document.getElementById("main2Shield")?.checked === true,
    mainHand: document.getElementById("mainHand")?.value || "",
    offHand: document.getElementById("offHand")?.value || ""
  }, {
    isShieldProficient,
    isTwoHandedWeapon: name => hasTwoHandedProperty(getWeaponByName(name))
  });
}

function syncMain2ShieldControl({ legalize = !autosaveSuspended } = {}) {
  const option = document.getElementById("main2ShieldOption");
  const checkbox = document.getElementById("main2Shield");
  if (!option || !checkbox) return;
  const eligible = isMain2ShieldEligible();
  option.hidden = !eligible;
  checkbox.disabled = !eligible;
  if (legalize && !eligible) checkbox.checked = false;
  syncMain2ShieldSelect(eligible && checkbox.checked);
}

// 物品欄的盾牌種類（裝備欄位的值，普通盾牌在最前面）。
function getOwnedShieldNames() {
  const counts = window.Inventory?.isTextOnly() ? null : window.Inventory?.getEquippableCounts();
  if (!counts) return [];
  return [...(counts.shields > 0 ? ["盾牌"] : []), ...counts.magicShields.keys()];
}

// 主手 2 的盾牌下拉：勾選且條件滿足、物品欄有兩種以上不同的盾牌才出現；只有一種時不出現，直接用那一面。
// 選擇存在這個控制項（autosave、JSON、分享都帶）。隱藏時以實際裝備為準，卸下時保留原本的值。
function syncMain2ShieldSelect(active) {
  const select = document.getElementById("main2ShieldItem");
  if (!select) return;
  const choice = select.dataset.choice || "";
  const names = active ? getOwnedShieldNames() : [];
  const missing = active && window.Inventory?.getMissingDmgEquipment?.("shield");
  if (missing && !names.includes(missing.name)) names.push(missing.name);
  const held = active && window.Inventory?.entries?.().find(entry => entry.slot === "shield");
  const heldName = missing?.name || (held ? window.Inventory.getEquipmentValue(held) : "");
  select.hidden = names.length < 2;
  if (select.hidden) {
    const saved = heldName || choice;
    select.replaceChildren(...(saved ? [new Option(saved, saved)] : []));
    select.value = saved;
    return;
  }
  select.replaceChildren(...names.map(name => new Option(name === missing?.name ? missing.label : formatEquipmentName(name), name)));
  select.value = [choice, heldName].find(name => names.includes(name)) || names[0];
}

// 存檔的選項這時還沒建立，先記在控制項上，syncMain2ShieldSelect 建好選項時選回來；舊資料沒有這個欄位時清空。
function restoreMain2ShieldChoice(value) {
  const select = document.getElementById("main2ShieldItem");
  if (!select) return;
  select.dataset.choice = value;
  select.replaceChildren(...(value ? [new Option(value, value)] : []));
  select.value = value;
}

// 主手 2 目前要拿哪一面盾牌：下拉顯示時是下拉的值，否則由物品欄決定。
function getMain2ShieldChoice() {
  const select = document.getElementById("main2ShieldItem");
  return select && !select.hidden ? select.value : true;
}

function updateOffHandRolePresentation() {
  const alternateMain = isOffHandAlternateMain();
  const equipmentLabel = document.getElementById("offHandLabel");
  const attackLabel = alternateMain ? "主手攻擊2" : "副手攻擊";
  const title = document.getElementById("atk-off-title-text");
  const fields = document.getElementById("atk-off-fields");
  const note = document.getElementById("atk-off-note");
  if (title) title.textContent = attackLabel;
  if (fields) fields.setAttribute("aria-label", `${attackLabel}欄位`);
  if (note) note.setAttribute("aria-label", `${attackLabel}備註`);
  if (equipmentLabel) equipmentLabel.textContent = alternateMain ? "主手2" : "副手";
  syncMain2ShieldControl();
}

function updateOffHandOptions(mainHandValue) {
  const mainWeapon = getWeaponByName(mainHandValue);
  const offHandSelect = document.getElementById("offHand");
  const offHandPopulateOptions = { slot: "offHand", keepValue: getEquipmentKeepValue(offHandSelect, "offHand") };
  if (isOffHandAlternateMain()) {
    populateSelectWithSections(offHandSelect, getWeaponSections(false, false), offHandPopulateOptions);
    offHandSelect.disabled = false;
    return;
  }
  if (!mainWeapon) {
    populateSelectWithSections(offHandSelect, getWeaponSections(true, true), offHandPopulateOptions);
    offHandSelect.disabled = false;
    return;
  }
  if (hasTwoHandedProperty(mainWeapon)) {
    offHandSelect.innerHTML = "";
    const opt = document.createElement("option");
    opt.textContent = TWO_HANDED_OFF_HAND_PLACEHOLDER;
    opt.disabled = true;
    opt.selected = true;
    offHandSelect.appendChild(opt);
    offHandSelect.disabled = true;
  } else {
    populateSelectWithSections(offHandSelect, getWeaponSections(true, true), offHandPopulateOptions);
    offHandSelect.disabled = false;
  }
}
function getAllWeaponsWithoutShield() {
  return getAllWeapons(false);
}
function getAllWeaponsWithShield() {
  return getAllWeapons(true);
}
