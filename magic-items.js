// magic-items.js：魔法物品的讀取入口（window.MagicItemCatalog）。
// SRD 來自 magic-item-content.generated.js；說明本文 magic-item-text.generated.js 第一次需要時才載入（離線版內嵌）。
// 物品的選擇（selection）是 { base: 基本款中文品名, <選項 id>: 選項值 }，與物品欄存檔 magic 物件的選項同名；對不上的值視為沒選。
// 使用者物品層（規劃 22.6 第 4 點，比照 SpellCatalog 的使用者法術層）：setUserItems() 掛上內容庫的自訂物品（id 以 user-item- 開頭，
// 規則形狀同內建物品），「查一件」的 get()、getUse()、isWearable()、getEffects()、getHints()、getDisplayName()、resolveEquipmentName()
// 與裝備欄位的枚舉 getEquipmentVariants() 認得它們；「列清單」的 getAll()、getCategories()、getByEquipmentName()（魔法商店、快速創角、搜尋）
// 預設只有內建物品。掛上或換掉時清掉所有依目錄算的快取。說明不走 getText()（自訂物品的說明由呼叫端用 DOM 組成，見規劃 22.6）。
// 從零定義的自訂武器的定義（分類、近戰／遠程、傷害、屬性）由 getUserWeaponDefinition() 交給 sheet-weapon-rules.js 的 getWeaponDefinition()。
// 自訂物品的名稱（getDisplayName、裝備欄位的值）一律以「(自訂)」結尾（USER_ITEM_SUFFIX，規劃 22.6 第 1 點；建置檢查內建品名與魔法物品不會有），
// 畫面上經 getShownName() 去掉（分享頁改成「名稱(自創)」，規劃 21.32）。
// 頂層不碰 window 以外的頁面狀態：建置用 Node 載入這個檔做名稱檢查（tools/magic-item-content/load.js）。
"use strict";

(function () {
  const CATEGORY_ORDER = Object.keys(magicItemLabels.category);
  const views = new Map();
  const USER_ITEM_PREFIX = "user-item-";
  const USER_ITEM_SUFFIX = "(自訂)";
  // 選基材的自訂物品（第 6 步 B 類）可選的基本款：簡易、軍用武器與輕、中、重甲、盾牌（不收彈藥）。
  const USER_BASE_GROUPS = Object.freeze([["simple-weapon", "簡易武器"], ["martial-weapon", "軍用武器"], ["light-armor", "輕甲"], ["medium-armor", "中甲"], ["heavy-armor", "重甲"]]);
  const USER_SHIELD_BASE = "盾牌";
  // 使用者物品層：id → 規則（setUserItems 換整份）。
  let userRules = new Map();
  const userListeners = new Set();
  let pack = null;
  let equipmentIndex = null;
  let ammunitionIndex = null;

  function clearIndexes() {
    views.clear();
    equipmentIndex = null;
    ammunitionIndex = null;
  }

  // 私人包的 script 排在目錄之後。切換到分享頁時，連同別名、裝備與彈藥的反查一起隔離。
  function privateData() {
    const current = globalThis.SHARE_MODE === true ? null : globalThis.privateMagicItemData || null;
    if (current !== pack) {
      pack = current;
      clearIndexes();
    }
    return pack;
  }

  function isDmgId(id) {
    return typeof id === "string" && id.startsWith("dmg-");
  }

  function getTreasureTables() {
    return privateData()?.treasureTables || null;
  }

  function rule(id) {
    const rules = privateData()?.rules;
    if (Object.hasOwn(magicItemRules, id)) return magicItemRules[id];
    if (rules && Object.hasOwn(rules, id)) return rules[id];
    return userRules.get(id) || null;
  }

  // 目錄的一筆：規則加上 id，options 一定是陣列。回傳同一個物件，呼叫端不要修改。
  function viewOf(id) {
    if (!views.has(id)) {
      const item = rule(id);
      const alias = pack?.supplements?.[id];
      const names = [item.nameEn, alias?.name, alias?.nameEn].filter(Boolean);
      views.set(id, Object.freeze({ id, ...item, ...(alias ? { nameEn: names.join(" / ") } : {}), options: item.options || [] }));
    }
    return views.get(id);
  }

  function get(id) {
    return rule(id) ? viewOf(id) : null;
  }

  // 一般商店也賣的物品（治療藥水、法術卷軸）：由裝備品名找到對應的魔法物品；沒有時為 null。
  function getByEquipmentName(name) {
    return getAll().find(item => item.equipmentName === name) || null;
  }

  // 列清單：預設只有內建物品（魔法商店、類別、快速創角、搜尋）；includeUser 時接上使用者物品（裝備欄位的枚舉）。
  function getAll({ includeUser = false } = {}) {
    const extra = Object.keys(privateData()?.rules || {});
    return [...Object.keys(magicItemRules), ...extra, ...(includeUser ? userRules.keys() : [])].map(viewOf);
  }

  function isUserItemId(id) {
    return typeof id === "string" && id.startsWith(USER_ITEM_PREFIX);
  }

  // 掛上（或換掉）使用者物品：[{ id: "user-item-…", ...規則 }]，id 不是 user-item- 開頭或和內建重複的略過。
  // 換掉時清掉依目錄算的快取（views、equipmentIndex、ammunitionIndex），並通知 onUserItemsChange 的監聽者（例如 index.html 重建裝備下拉）。
  function setUserItems(items = []) {
    userRules = new Map((Array.isArray(items) ? items : [])
      .filter(item => isUserItemId(item?.id) && !Object.hasOwn(magicItemRules, item.id))
      .map(item => [item.id, Object.freeze({ ...item })]));
    clearIndexes();
    userListeners.forEach(listener => listener());
  }

  // 選基材的自訂物品可選的基本款：[{ label, names }]（簡易武器、軍用武器、輕甲、中甲、重甲、盾牌）。
  function getUserItemBaseGroups() {
    const groups = USER_BASE_GROUPS.map(([key, label]) => ({ label, kind: key.endsWith("-weapon") ? "weapon" : "armor", names: [...(magicItemBaseLists[key] || [])] }));
    const special = typeof getEquipmentList === "function" ? getEquipmentList("weapons_special") : [];
    if (special.length) groups.splice(2, 0, { label: "特殊武器", kind: "weapon", names: special.map(item => item.名稱) });
    return [...groups, { label: "盾牌", kind: "shield", names: [USER_SHIELD_BASE] }];
  }

  // 名稱（裝備欄位的值、getDisplayName 的結果）是不是自訂物品的名稱：以「(自訂)」結尾。
  function isUserItemName(name) {
    return typeof name === "string" && name.length > USER_ITEM_SUFFIX.length && name.endsWith(USER_ITEM_SUFFIX);
  }

  // 自訂物品的作品名稱 → 目錄裡的名稱（加上「(自訂)」）。
  function toUserItemName(name) {
    return `${name}${USER_ITEM_SUFFIX}`;
  }

  // 畫面上的名稱：自訂物品去掉「(自訂)」（分享頁經 character-rules.js 的 formatUserContentName 寫成「名稱(自創)」）；其他名稱照原樣。
  // PDF 傳 { plain: true }：只寫名稱。
  function getShownName(name, { plain = false } = {}) {
    if (!isUserItemName(name)) return name ?? "";
    const base = name.slice(0, -USER_ITEM_SUFFIX.length);
    return !plain && typeof globalThis.formatUserContentName === "function" ? globalThis.formatUserContentName(base) : base;
  }

  function onUserItemsChange(listener) {
    userListeners.add(listener);
    return () => userListeners.delete(listener);
  }

  // 新武器、新護甲（6b，基本款就是自己的目錄名稱）在武器、護甲清單的那一筆（中文欄位，形狀同 weapons_* 與 armors 的一筆）：
  // sheet-equipment.js 的 getAllWeapons()、getArmorByName() 與 inventory.js 的裝備種類讀這裡。回傳新的陣列（每筆是規則裡的同一個物件，呼叫端不要修改）。
  function getUserWeapons() {
    return [...userRules.values()].map(item => item.legacyWeapon).filter(Boolean);
  }
  function getUserArmors() {
    return [...userRules.values()].map(item => item.legacyArmor).filter(Boolean);
  }

  // 從零定義的自訂武器：裝備欄位的值（顯示名稱）→ 武器定義（形狀同 EQUIPMENT_WEAPON_DEFINITIONS 的一筆）；沒有時為 null。
  // 自訂物品的規則在 weapon 欄位寫定義（第 6 步定格式）；選基材的自訂物品沒有 weapon，規則照基本款。
  function getUserWeaponDefinition(name) {
    for (const [id, item] of userRules) {
      if (item.weapon && getDisplayName(id, {}) === name) return item.weapon;
    }
    return null;
  }

  // 類別依固定順序，只列有物品的類別；奇物另有小標（groups）。
  function getCategories() {
    const items = getAll();
    return CATEGORY_ORDER.map(id => {
      const members = items.filter(item => item.category === id);
      const groupIds = [...new Set(members.map(item => item.group).filter(Boolean))];
      return {
        id,
        label: magicItemLabels.category[id],
        count: members.length,
        groups: Object.keys(magicItemLabels.group).filter(group => groupIds.includes(group)).map(group => ({
          id: group,
          label: magicItemLabels.group[group],
          count: members.filter(item => item.group === group).length
        }))
      };
    }).filter(category => category.count);
  }

  // 可選的基本款（中文品名，與 equipment-content.generated.js 相同）；沒有基本款時為空陣列，固定一種時只有一項。
  function getBaseChoices(id) {
    const base = rule(id)?.base;
    if (!base) return [];
    if (base.fixed) return [base.fixed];
    if (base.from) return [...base.from];
    const except = new Set(base.except || []);
    return [...new Set(base.any.flatMap(group => magicItemBaseLists[group]))].filter(name => !except.has(name));
  }

  function selectedChoice(option, selection) {
    return option.choices.find(choice => choice.value === selection?.[option.id]) || null;
  }

  function selectedBase(id, selection) {
    return getBaseChoices(id).includes(selection?.base) ? selection.base : null;
  }

  // 顯示名稱，例如「長劍+1」「治療藥水（高等）」「焰舌（長劍）」。有 displayName 樣板但選擇不完整時回傳物品名稱。
  function getDisplayName(id, selection) {
    const item = rule(id);
    if (!item) return "";
    const options = item.options || [];
    const base = selectedBase(id, selection);
    if (item.displayName) {
      const values = { base, ...Object.fromEntries(options.map(option => [option.id, selectedChoice(option, selection)?.label ?? null])) };
      const tokens = item.displayName.match(/\{[^}]*\}/g) || [];
      if (tokens.some(token => values[token.slice(1, -1)] === null)) return item.name;
      return item.displayName.replace(/\{([^}]*)\}/g, (_, key) => values[key]);
    }
    const parts = [
      ...(base && !item.base?.fixed ? [base] : []),
      ...options.map(option => selectedChoice(option, selection)).filter(choice => choice && !choice.omitInName).map(choice => choice.label)
    ];
    return parts.length ? `${item.name}（${parts.join("、")}）` : item.name;
  }

  // 使用方式（YAML 的 use）：worn 穿戴、held 手持、wornOrHeld 穿戴或手持、carried 帶在身上；有基本款或沒寫的物品為空字串。
  function getUse(id) {
    return rule(id)?.use || "";
  }

  // 可以放進主手或副手的非武器物品（手持、穿戴或手持）。
  function isHandHeld(id) {
    return ["held", "wornOrHeld"].includes(getUse(id));
  }

  // 可以穿戴的物品（物品詳情的「裝備／卸下」）。
  function isWearable(id) {
    return ["worn", "wornOrHeld"].includes(getUse(id));
  }

  // 可裝備在裝備欄位的魔法物品的全部可能：[{ name, id, selection, base }]，name 就是裝備欄位的值。
  // 武器、護甲與盾牌（彈藥不算）的 base 是基本款品名；手持類的非武器物品（魔杖等，isHandHeld）沒有基本款，base 是空字串，只放主手或副手。
  // 由目錄枚舉，不解析名稱字串、不依賴物品欄；建置檢查 name 彼此唯一、也不與普通品名相撞（tools/magic-item-content/load.js）。
  function getEquipmentVariants() {
    return getAll({ includeUser: true }).flatMap((item) => {
      const bases = item.base ? getBaseChoices(item.id).filter(base => !isAmmunitionBase(base)) : isHandHeld(item.id) ? [""] : [];
      const choices = item.options.reduce((selections, option) => selections.flatMap(selection => option.choices.map(choice => ({ ...selection, [option.id]: choice.value }))), [{}]);
      return bases.flatMap(base => choices.map((choice) => {
        const selection = base ? { ...choice, base } : choice;
        return { name: getDisplayName(item.id, selection), id: item.id, selection, base };
      }));
    });
  }

  // 由裝備欄位的值查回魔法款 { name, id, selection, base }（手持類的 base 是空字串）；普通品名與對不上的名稱為 null。
  function resolveEquipmentName(name) {
    privateData();
    equipmentIndex ||= new Map(getEquipmentVariants().map(variant => [variant.name, Object.freeze(variant)]));
    return equipmentIndex.get(name) || null;
  }

  function isAmmunitionBase(base) {
    return magicItemBaseLists.ammunition.includes(base);
  }
  // 由顯示名稱查回魔法彈藥 { name, id, selection, base }（例如「箭矢+1」「屠殺彈藥（箭矢、龍類）」）；物品欄文字轉回標籤用。
  // 和 resolveEquipmentName 一樣由目錄枚舉（基本款只取彈藥），不解析字串；對不上或名稱重複時為 null。
  function resolveAmmunitionName(name) {
    privateData();
    if (!ammunitionIndex) {
      const counts = new Map();
      const variants = getAll().flatMap((item) => {
        const bases = item.base ? getBaseChoices(item.id).filter(isAmmunitionBase) : [];
        const choices = item.options.reduce((selections, option) => selections.flatMap(selection => option.choices.map(choice => ({ ...selection, [option.id]: choice.value }))), [{}]);
        return bases.flatMap(base => choices.map((choice) => {
          const selection = { ...choice, base };
          const variant = Object.freeze({ name: getDisplayName(item.id, selection), id: item.id, selection, base });
          counts.set(variant.name, (counts.get(variant.name) || 0) + 1);
          return variant;
        }));
      });
      ammunitionIndex = new Map(variants.filter(variant => counts.get(variant.name) === 1).map(variant => [variant.name, variant]));
    }
    return ammunitionIndex.get(name) || null;
  }

  // 目前的形態：selection.form 對得上就是那個形態，否則是原本形態（第一個）；沒有形態的物品為 null。
  function getForm(id, selection) {
    const forms = rule(id)?.forms;
    return forms ? forms.find(form => form.id === selection?.form) || forms[0] : null;
  }

  // 合併多個來源的 effects：數字相加，清單（extraDamage、proficiencyAs、proficiencies）接在後面，abilities、movement 依欄位合併，
  // skills 依技能相加，其餘以後面的為準。
  const LIST_EFFECT_KEYS = new Set(["extraDamage", "proficiencyAs", "proficiencies"]);
  function mergeEffect(result, key, value) {
    if (typeof value === "number") result[key] = (Number(result[key]) || 0) + value;
    else if (LIST_EFFECT_KEYS.has(key)) result[key] = [...(result[key] || []), ...value];
    else if (key === "abilities" || key === "movement") result[key] = { ...result[key], ...value };
    else if (key === "skills") {
      result[key] = { ...result[key] };
      Object.entries(value).forEach(([skill, bonus]) => { result[key][skill] = (result[key][skill] || 0) + bonus; });
    } else result[key] = value;
  }

  // 自動計算的 effects（見 content/schema/magic-item.schema.json）依序合併物品本身（形態 noEffects 時略過）、目前形態、所選選項，
  // bonus 已代入 bonus 選項的值；沒有時為空物件。回傳新的物件，呼叫端可以修改。
  function getEffects(id, selection) {
    const item = rule(id);
    const result = {};
    if (!item) return result;
    const options = item.options || [];
    const bonus = selectedChoice(options.find(option => option.id === "bonus") || { choices: [] }, selection)?.value;
    const form = getForm(id, selection);
    const itemEffects = form?.noEffects ? {} : item.effects || {};
    for (const [key, value] of Object.entries(itemEffects)) {
      if (value !== "bonus") result[key] = Array.isArray(value) ? [...value] : value && typeof value === "object" ? { ...value } : value;
      else if (bonus !== undefined) result[key] = bonus;
    }
    const extra = [form?.effects, ...options.map(option => selectedChoice(option, selection)?.effects)].filter(Boolean);
    extra.forEach(effects => Object.entries(effects).forEach(([key, value]) => mergeEffect(result, key, value)));
    return result;
  }

  // 提示（YAML 的 hints）：物品本身、目前形態、所選選項的提示依序列出，每筆是內容檔的原樣物件（呼叫端不要修改）。
  function getHints(id, selection) {
    const item = rule(id);
    if (!item) return [];
    const form = getForm(id, selection);
    return [
      ...(item.hints || []),
      ...(form?.hints || []),
      ...(item.options || []).flatMap(option => selectedChoice(option, selection)?.hints || [])
    ];
  }

  // 目錄與存檔驗證讀取所有池。物品實例只提供所選款式能使用的池。
  function getPools(id, selection) {
    const pools = rule(id)?.pools || [];
    return selection ? pools.filter(pool => Object.entries(pool.option || {}).every(([key, value]) => selection[key] === value)) : pools;
  }

  // 能力（YAML 的 actions）：[{ id, name, type, text, pool?, cost?, when? }]，內容檔的原樣物件。
  function getActions(id) {
    return rule(id)?.actions || [];
  }

  // 恢復按鈕與說明的文字：「黎明恢復 1d6 + 1」「冷卻結束（7 天）」「長休時自動恢復」；不恢復時為空字串。
  const RECOVER_LABELS = Object.freeze({ dawn: "黎明", dusk: "黃昏", shortRest: "短休或長休", longRest: "長休" });
  function getRecoverText(pool) {
    if (!pool?.recover) return "";
    if (pool.recover === "cooldown") return `冷卻結束（${pool.cooldown}）`;
    if (pool.recover === "shortRest" || pool.recover === "longRest") return `${RECOVER_LABELS[pool.recover]}時自動恢復${pool.amount ? ` ${pool.amount}` : ""}`;
    return `${RECOVER_LABELS[pool.recover]}恢復${pool.amount ? ` ${pool.amount}` : ""}`;
  }

  // 稀有度 key；隨選項變動且還沒選時為 null。
  function getRarity(id, selection) {
    const item = rule(id);
    if (!item) return null;
    if (item.rarity !== "varies") return item.rarity;
    const option = (item.options || []).find(entry => entry.choices.some(choice => choice.rarity));
    return (option && selectedChoice(option, selection)?.rarity) || null;
  }

  function getRarityLabel(rarity) {
    return magicItemLabels.rarity[rarity] || "";
  }

  // 說明上方的副標，例如「武器（任意近戰武器），傳說（需同調）」。
  function getSubtitle(id) {
    const item = rule(id);
    if (!item) return "";
    const { base } = item;
    const named = item.category === "weapon" || item.category === "armor";
    const baseText = !base || !named ? "" : base.label || base.fixed || `${base.from.slice(0, -1).join("、")}或${base.from[base.from.length - 1]}`;
    const rarity = item.rarity === "varies" ? item.rarityText || "稀有度不定" : magicItemLabels.rarity[item.rarity];
    const attunement = item.attunement === true ? "（需同調）" : item.attunement ? `（需${item.attunement}同調）` : "";
    const source = item.source === "dmg" ? "DMG｜" : "";
    return `${source}${magicItemLabels.category[item.category]}${baseText ? `（${baseText}）` : ""}，${rarity}${attunement}`;
  }

  // 治療藥水恢復的生命值骰式；不是治療藥水或還沒選等級時為 null。
  function getHeal(id, selection) {
    const options = rule(id)?.options || [];
    for (const option of options) {
      const heal = selectedChoice(option, selection)?.heal;
      if (heal) return heal;
    }
    return null;
  }

  let textPromise = null;
  function loadText() {
    if (globalThis.magicItemText) return Promise.resolve(globalThis.magicItemText);
    textPromise ||= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = magicItemTextFile;
      script.onload = () => globalThis.magicItemText ? resolve(globalThis.magicItemText) : reject(new Error("魔法物品說明資料格式不符"));
      script.onerror = () => {
        script.remove();
        reject(new Error("魔法物品說明載入失敗"));
      };
      document.head.appendChild(script);
    }).catch(error => {
      textPromise = null;
      throw error;
    });
    return textPromise;
  }

  // 回傳 { html }（建置產生的 HTML）；沒有這件物品時為 null，載入失敗時 reject（之後可再試）。
  async function getText(id) {
    if (!rule(id) || isUserItemId(id)) return null;
    if (isDmgId(id)) return pack?.text?.[id] || null;
    const text = await loadText();
    if (!Object.hasOwn(text, id)) return null;
    const extra = privateData()?.supplements?.[id]?.html;
    return extra ? { html: text[id].html + "<h4>DMG 補充</h4>" + extra } : text[id];
  }

  window.MagicItemCatalog = Object.freeze({
    getAll,
    getTreasureTables,
    isDmgId,
    isAmmunitionBase,
    isUserItemId,
    isUserItemName,
    toUserItemName,
    getShownName,
    getUserItemBaseGroups,
    setUserItems,
    onUserItemsChange,
    getUserWeaponDefinition,
    getUserWeapons,
    getUserArmors,
    get,
    getByEquipmentName,
    getCategories,
    getBaseChoices,
    getDisplayName,
    getUse,
    isHandHeld,
    isWearable,
    getEquipmentVariants,
    resolveEquipmentName,
    resolveAmmunitionName,
    getEffects,
    getHints,
    getForm,
    getRarity,
    getRarityLabel,
    getSubtitle,
    getHeal,
    getPools,
    getActions,
    getRecoverText,
    loadText,
    getText
  });
})();
