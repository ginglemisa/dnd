// Device-local tabletop settings travel only in exported JSON, never in autosave or share data.
const TABLETOP_ACTION_PREFERENCES_STORAGE_KEY = "dnd.tabletopActionPreferences.v1";
const TABLETOP_AVATAR_STORAGE_KEY = "dnd.tabletopAvatar.v1";
const TABLETOP_AVATAR_MAX_LENGTH = 1024 * 1024;
const CHARACTER_PROFILE_LIMITS = Object.freeze({
  "character-appearance": Object.freeze({ recommended: 75, max: 800 }),
  "character-story": Object.freeze({ recommended: 300, max: 3200 })
});

// 編輯、存檔和分享共用同一種算法。罕用漢字算一字，JSON 換行與 textarea 一致。
function characterProfileLength(value) {
  return Array.from(value.replace(/\r\n/g, "\n")).length;
}

function isValidTabletopAvatar(value) {
  return typeof value === "string" && value.length <= TABLETOP_AVATAR_MAX_LENGTH
    && /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
function assertCharacterDataCount(value, maximum) {
  if (value === undefined || value === null || value === "") return;
  if (!["number", "string"].includes(typeof value) || !/^\d+$/.test(String(value))
      || !Number.isSafeInteger(Number(value)) || Number(value) > maximum) {
    throw new RangeError("角色資料的數量超過安全限制或格式不正確");
  }
}

// 物品欄（inventory.js）的匯入預檢：版本 1、至多 300 筆，每筆只有約定欄位且型別正確；細部清理由 Inventory.restore() 負責。
const INVENTORY_KEYS = new Set(["version", "textOnly", "items", "equipped", "receivedToolKits"]);
const INVENTORY_ENTRY_KEYS = new Set(["uid", "itemId", "name", "quantity", "in", "weight", "container", "desc", "source", "uses", "magic", "attuned", "worn", "spellId", "charges", "ammo", "crafted", "storedSpell"]);
// 魔法物品：{ id, <選項 id>: 字串或數字 }。
function isValidInventoryMagic(magic) {
  if (!magic || typeof magic !== "object" || Array.isArray(magic) || typeof magic.id !== "string" || !magic.id || magic.id.length > 64) return false;
  const fields = Object.entries(magic);
  return fields.length <= 16 && fields.every(([key, field]) => key.length <= 32
    && ((typeof field === "string" && field.length <= 64) || (typeof field === "number" && Number.isFinite(field))));
}
// 魔法物品的剩餘次數：{ 池 id: 0～99 的整數 }，最多 16 個池。
function isValidInventoryCharges(charges) {
  if (!charges || typeof charges !== "object" || Array.isArray(charges)) return false;
  const fields = Object.entries(charges);
  return fields.length <= 16 && fields.every(([key, left]) => key.length <= 32 && Number.isInteger(left) && left >= 0 && left <= 99);
}
function isValidInventoryState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 1 || !Array.isArray(value.items)) return false;
  if (!Object.keys(value).every(key => INVENTORY_KEYS.has(key)) || (value.textOnly !== undefined && typeof value.textOnly !== "boolean")) return false;
  if (value.items.length > 300) return false;
  if (Object.hasOwn(value, "receivedToolKits")) {
    const ids = value.receivedToolKits;
    if (!Array.isArray(ids) || ids.length > 100 || new Set(ids).size !== ids.length
        || ids.some(id => typeof id !== "string" || id.length > 100 || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/u.test(id))) return false;
  }
  const uidCounts = new Map();
  for (const entry of value.items) {
    if (typeof entry?.uid === "string") uidCounts.set(entry.uid, (uidCounts.get(entry.uid) || 0) + 1);
  }
  if (Object.hasOwn(value, "equipped")) {
    if (value.textOnly || !window.Inventory?.isEquipmentUidMap(value.equipped)) return false;
    if (Object.values(value.equipped).some(uid => {
      const matches = value.items.filter(entry => entry?.uid === uid);
      return matches.length !== 1 || matches[0].quantity !== 1 || matches[0].worn === true;
    })) return false;
  }
  return value.items.every(entry => entry && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).every(key => INVENTORY_ENTRY_KEYS.has(key))
    && ["uid", "itemId", "name", "in", "source", "spellId"].every(key => entry[key] === undefined || (typeof entry[key] === "string" && entry[key].length <= 64))
    // 彈藥是唯一可以 ×0 的物品（用完後保留）；彈藥種類與 Inventory 相同（商店「彈藥」群組）。
    && Number.isInteger(entry.quantity) && entry.quantity <= 9999
    && (entry.quantity >= 1 || (entry.quantity === 0 && Boolean(window.Inventory?.getAmmunitionType?.(entry.itemId))))
    && (entry.weight === undefined || (typeof entry.weight === "number" && Number.isFinite(entry.weight) && entry.weight >= 0 && entry.weight <= 9999))
    && (entry.container === undefined || typeof entry.container === "boolean")
    && (entry.uses === undefined || (Number.isInteger(entry.uses) && entry.uses >= 1 && entry.uses <= 9999))
    && (entry.desc === undefined || (typeof entry.desc === "string" && entry.desc.length <= 400))
    && (entry.magic === undefined || isValidInventoryMagic(entry.magic))
    && (entry.attuned === undefined || typeof entry.attuned === "boolean")
    && (entry.worn === undefined || typeof entry.worn === "boolean")
    && (entry.ammo === undefined || typeof entry.ammo === "boolean")
    && (!Object.hasOwn(entry, "crafted") || (!value.textOnly && entry.quantity === 1
      && window.Inventory?.normalizeCraftedSource(entry.crafted) && window.Inventory?.isEquipmentUidMap({ mainHand: entry.uid })
      && uidCounts.get(entry.uid) === 1 && (Boolean(entry.itemId) || entry.magic !== undefined)))
    && (!Object.hasOwn(entry, "storedSpell") || (!value.textOnly && entry.quantity === 1
      && window.Inventory?.normalizeStoredSpell(entry.storedSpell) && window.Inventory?.isEquipmentUidMap({ mainHand: entry.uid })
      && uidCounts.get(entry.uid) === 1 && (Boolean(entry.itemId) || entry.magic !== undefined)))
    && (entry.charges === undefined || (entry.magic !== undefined && isValidInventoryCharges(entry.charges)))
    && (typeof entry.itemId === "string" || typeof entry.name === "string" || entry.magic !== undefined));
}

// 昏迷掉落紀錄的名稱兼容舊存檔；有實例 UID 時依該筆撿回。
function isValidDroppedHands(value) {
  if (value === null) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const text = key => value[key] === undefined || (typeof value[key] === "string" && value[key].length <= 100);
  return Object.keys(value).every(key => ["mainHand", "offHand", "main2Shield", "main2ShieldItem", "uids"].includes(key))
    && text("mainHand") && text("offHand") && text("main2ShieldItem")
    && (value.uids === undefined || (window.Inventory?.isEquipmentUidMap(value.uids, ["mainHand", "offHand", "shield"])
      && (!value.uids.mainHand || Boolean(value.mainHand)) && (!value.uids.offHand || Boolean(value.offHand))
      && (!value.uids.shield || value.main2Shield === true)))
    && (value.main2Shield === undefined || typeof value.main2Shield === "boolean");
}

// 跑團狀態的魔力泉源臨時法術位（tabletop-resource-pools.js 的 createdSpellSlots，規劃 21.22）：{ 環: { count, used } }，
// 只收 1～5 環、整數、count 1～20、used 0～count，沒有其他欄位；不合格整份拒絕。
function isValidCreatedSpellSlots(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([level, entry]) => /^[1-5]$/.test(level)
    && entry && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).every(key => key === "count" || key === "used")
    && Number.isInteger(entry.count) && entry.count >= 1 && entry.count <= 20
    && Number.isInteger(entry.used) && entry.used >= 0 && entry.used <= entry.count);
}

function isTabletopStateId(value) {
  return typeof value === "string" && (/^[a-z0-9][a-z0-9:_-]{0,99}$/i.test(value)
    || /^ws:custom-spell-[a-z0-9_.:-]{1,80}$/i.test(value));
}

function isValidStateWeapon(weapon) {
  return Boolean(weapon && typeof weapon === "object" && !Array.isArray(weapon)
    && Object.keys(weapon).every(key => ["weaponHand", "weaponName", "weaponUid"].includes(key))
    && (weapon.weaponHand === "main" || weapon.weaponHand === "off")
    && typeof weapon.weaponName === "string" && weapon.weaponName.trim() && weapon.weaponName.length <= 160
    && (weapon.weaponUid === "" || window.Inventory?.isEquipmentUidMap({ mainHand: weapon.weaponUid })));
}

function isValidActiveStates(value) {
  if (!Array.isArray(value) || value.length > 20) return false;
  const isRecord = item => Boolean(item && typeof item === "object" && !Array.isArray(item));
  const ids = new Set();
  return value.every(entry => {
    if (!isRecord(entry) || !isTabletopStateId(entry.id)
      || ids.has(entry.id) || Object.keys(entry).some(key => !["id", "form", "by", "used", "choices", "weapon", "targetName", "targets"].includes(key))) return false;
    if ("weapon" in entry && (entry.id !== "paladin-sacred-weapon" || !isValidStateWeapon(entry.weapon))) return false;
    ids.add(entry.id);
    if ("targets" in entry && (!Array.isArray(entry.targets) || entry.targets.length > 100
        || entry.targets.some(item => typeof item !== "string" || !item.trim() || item.length > 60))) return false;
    if ("targetName" in entry && (typeof entry.targetName !== "string" || !entry.targetName.trim() || entry.targetName.length > 60)) return false;
    if ("form" in entry && (typeof entry.form !== "string" || !entry.form.length || entry.form.length > 100)) return false;
    if ("by" in entry && entry.by !== "self" && entry.by !== "other") return false;
    if ("choices" in entry && (!isRecord(entry.choices) || Object.keys(entry.choices).length > 20
      || Object.entries(entry.choices).some(pair => pair.some(id => typeof id !== "string" || id.length > 100 || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id))))) return false;
    if ("used" in entry && (!isRecord(entry.used) || Object.keys(entry.used).length > 30
      || Object.entries(entry.used).some(([key, count]) =>
        !/^[a-z0-9][a-z0-9_-]{0,59}$/i.test(key) || !Number.isInteger(count) || count < 1 || count > 20))) return false;
    return true;
  });
}

// 不受單一文字 256 K 字防線限制、只算進總量的欄位：金錢紀錄（「復原上一筆」最多 10 份快照（舊存檔可能有 20 份）、每份帶最多 100 筆交易，
// 購買的交易名稱列出所有品項，長期使用會超過單一文字的防線；21.36 F1）。
const LONG_TEXT_STATE_KEYS = new Set(["money-log-data", "money-history-data"]);

function validateCharacterState(data, { library } = {}) {
  if (!data || typeof data !== "object" || Array.isArray(data) || data.kind === "twd20-adventure-journal") {
    throw new TypeError("角色資料格式不正確");
  }
  getCharacterStateVersion(data);
  if (data.__autosaveProtected === true) throw new TypeError("保護中的角色存檔無法讀取");
  const pending = [[data, 0]];
  let nodes = 0, textLength = 0;
  while (pending.length) {
    const [value, depth] = pending.pop();
    if (++nodes > 20000 || depth > 20) throw new RangeError("角色資料結構超過安全限制");
    if (typeof value === "string") {
      textLength += value.length;
      if (value.length > 256 * 1024 || textLength > CHARACTER_DATA_LIMITS.bytes) throw new RangeError("角色文字超過安全限制");
    } else if (value && typeof value === "object") {
      const entries = Object.entries(value);
      if (entries.length > (Array.isArray(value) ? 1024 : 4096)) throw new RangeError("角色資料項目過多");
      for (const [key, child] of entries) {
        if (["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError("角色資料包含不允許的欄位");
        textLength += key.length;
        if (textLength > CHARACTER_DATA_LIMITS.bytes) throw new RangeError("角色資料過大");
        if (depth === 0 && key === "__tabletopAvatar") {
          // The avatar is the only string allowed past the per-text ceiling, and only as an image data URL.
          if (!isValidTabletopAvatar(child)) throw new TypeError("角色圖片格式不正確或過大");
          textLength += child.length;
          if (textLength > CHARACTER_DATA_LIMITS.bytes) throw new RangeError("角色資料過大");
          continue;
        }
        if (depth === 0 && LONG_TEXT_STATE_KEYS.has(key) && typeof child === "string") {
          textLength += child.length;
          if (textLength > CHARACTER_DATA_LIMITS.bytes) throw new RangeError("角色資料過大");
          continue;
        }
        if (depth === 0 && key === "__tabletopActionPreferences"
            && (!child || typeof child !== "object" || Array.isArray(child) || child.version !== 1)) throw new TypeError("跑團按鈕設定格式不正確");
        if (depth === 0 && key === "__inventory" && !isValidInventoryState(child)) throw new TypeError("物品欄格式不正確或物品過多");
        if (depth === 0 && key === "__userClassSpellbooks" && !window.Spellbook?.isValidClassBookState(child)) {
          throw new TypeError("自創職業法術書格式不正確");
        }
        if (depth === 0 && key === "magic-item-acquire" && typeof child !== "boolean") throw new TypeError("魔法物品開關格式不正確");
        if (depth === 0 && Object.hasOwn(CHARACTER_PROFILE_LIMITS, key)) {
          const label = key === "character-story" ? "背景故事與性格" : "外貌";
          const { max } = CHARACTER_PROFILE_LIMITS[key];
          if (typeof child !== "string") throw new TypeError(`角色介紹的「${label}」必須是文字。`);
          if (child.length > 2 * max || characterProfileLength(child) > max) throw new RangeError(`「${label}」最多 ${max} 字。`);
        }
        if (depth === 0 && key === "droppedHands" && !isValidDroppedHands(child)) throw new TypeError("昏迷掉落紀錄格式不正確");
        if (depth === 0 && key === "companion" && (!child || typeof child !== "object" || Array.isArray(child) || typeof child.form !== "string" || child.form.length > 64
            || typeof child.name !== "string" || child.name.length > 60 || typeof child.damageType !== "string"
            || ("sourceSubclass" in child && (typeof child.sourceSubclass !== "string" || !/^[a-z][a-z0-9-]{0,119}$/u.test(child.sourceSubclass)))
            || child.damageType.length > 64 || window.TabletopRanger?.isValidCompanion?.(child) === false)) {
          throw new TypeError("夥伴紀錄格式不正確");
        }
        if (depth === 0 && key === "activeStates" && !isValidActiveStates(child)) throw new TypeError("開關狀態格式不正確");
        if (depth === 0 && key === "druid" && child?.itemCrForm !== undefined
            && (child.itemCrForm !== true || typeof child.formKey !== "string"
              || !Array.isArray(child.knownForms) || !child.knownForms.includes(child.formKey))) {
          throw new TypeError("荒野形態的物品加成紀錄格式不正確");
        }
        if (depth === 0 && key === "transformations") {
          if (!window.Transformation?.normalizeState(child)) throw new TypeError("自創變身紀錄格式不正確");
          if (child.active && (data.druid?.formKey
              || (Array.isArray(data.activeStates) && data.activeStates.some(state => state?.id === "spell-polymorph")))) {
            throw new TypeError("同一角色不能同時維持兩種形態");
          }
        }
        if (depth === 0 && key === "userClassEntities" && !window.TabletopMode?.logic?.isValidUserClassEntities(child)) {
          throw new TypeError("自創職業衍生物紀錄格式不正確");
        }
        if (depth === 0 && key === "createdSpellSlots" && !isValidCreatedSpellSlots(child)) throw new TypeError("魔力泉源的臨時法術位格式不正確");
        if (depth === 0 && (key === SPELL_SLOTS_USED_STATE_KEY || key === RACE_RESOURCES_USED_STATE_KEY) && !isUsedCountMap(child)) throw new TypeError("已用次數格式不正確");
        if (depth === 0 && key === PACT_SLOTS_USED_STATE_KEY && !isValidPactSlotsUsed(child)) throw new TypeError("契約法術位用量格式不正確");
        if (depth === 0 && key === SPELL_SLOT_BANKS_STATE_KEY && child !== true) throw new TypeError("法術位用途標記格式不正確");
        if (depth === 0 && key === UNAVAILABLE_REGULAR_SLOTS_STATE_KEY && (data[SPELL_SLOT_BANKS_STATE_KEY] !== true || !isUsedCountMap(child)
          || Object.entries(child).some(([ring, used]) => !/^[1-9]$/u.test(ring) || used > SPELL_RING_SLOT_CAPACITY[Number(ring) - 1]
            || !Number.isInteger(data[SPELL_SLOTS_USED_STATE_KEY]?.[ring]) || used > data[SPELL_SLOTS_USED_STATE_KEY][ring]))) {
          throw new TypeError("暫存法術位用量格式不正確");
        }
        if (key === "sourceTag" && (typeof child !== "string" || child.length > 256)) throw new TypeError("法術來源標籤格式不正確");
        if (key === "entries" && Array.isArray(child)) {
          if (child.length > CHARACTER_DATA_LIMITS.entries) throw new RangeError("角色清單項目過多");
          const controls = child.reduce((total, entry) => total + (entry?.freeUses === "proficiency"
            ? CHARACTER_DATA_LIMITS.freeUses : Number(entry?.freeUses) || 0), 0);
          if (controls > CHARACTER_DATA_LIMITS.freeUseControls) throw new RangeError("法術使用次數控制項過多");
          if (child.some(entry => ["__proto__", "constructor", "prototype"].includes(entry?.sourceKey || entry?.key))) throw new TypeError("法術來源識別碼格式不正確");
        }
        if (key === "freeUses") {
          if (child && typeof child === "object") {
            if (Array.isArray(child)) throw new TypeError("法術使用次數格式不正確");
            let controls = 0;
            // 每個來源是已用次數；第 1 版以前是逐格的布林陣列。
            for (const uses of Object.values(child)) {
              const count = Array.isArray(uses) ? uses.length : uses;
              if (!Number.isInteger(count) || count < 0 || count > CHARACTER_DATA_LIMITS.freeUses) throw new RangeError("法術使用次數超過安全限制");
              controls += count;
            }
            if (controls > CHARACTER_DATA_LIMITS.freeUseControls) throw new RangeError("法術使用次數控制項過多");
          } else if (child !== "proficiency") assertCharacterDataCount(child, CHARACTER_DATA_LIMITS.freeUses);
        }
        pending.push([child, depth + 1]);
      }
    } else if (value !== null && value !== undefined && typeof value !== "boolean" && !(typeof value === "number" && Number.isFinite(value))) {
      throw new TypeError("角色資料包含無效值");
    }
  }
  // 自創法術：第 5 版以前在跑團偏好（照舊格式檢查，轉換時搬進內容庫）；第 5 版起在內容庫，資料還帶 customSpells 就整份拒絕。
  const customSpells = data.__tabletopActionPreferences?.customSpells;
  if (customSpells !== undefined && (getCharacterStateVersion(data) >= 5 || !Array.isArray(customSpells)
      || !window.TabletopMode?.logic?.normalizeCustomTabletopSpells
      || window.TabletopMode.logic.normalizeCustomTabletopSpells(customSpells).length !== customSpells.length)) {
    throw new TypeError("自創法術資料格式不正確或超過安全限制");
  }
  const customActions = data.__tabletopActionPreferences?.customActions;
  const order = data.__tabletopActionPreferences?.order;
  const favorites = data.__tabletopActionPreferences?.favorites;
  if (favorites !== undefined && !window.TabletopMode?.logic.isValidTabletopFavorites(favorites, customActions)) {
    throw new TypeError("跑團常用按鈕格式不正確");
  }
  if (order !== undefined && !window.TabletopMode?.logic.isValidTabletopActionOrder(order, customActions)) {
    throw new TypeError("跑團按鈕排列格式不正確");
  }
  if (Array.isArray(customActions) && customActions.some(action => action && Object.hasOwn(action, "resolution")
      && !window.TabletopResolution?.normalize(action.resolution))) {
    throw new TypeError("自訂按鈕的結算資料不正確");
  }
  // 自訂背景：第 6 版以前在角色資料（__customBackground，轉換時搬進內容庫，不合格的只丟掉背景）；第 6 版起在內容庫，還帶這個欄位就整份拒絕。
  if (Object.hasOwn(data, "__customBackground") && getCharacterStateVersion(data) >= 6) throw new TypeError("自創背景資料格式不正確");
  // 兼職（__multiclass、__hitDiceUsed；character-rules.js 的 inspectCharacterMulticlass）：格式、同一個職業兩次、等級加起來超過 20、
  // 別的職業的子職都整份拒絕。屬性 13 的先決條件只提醒、不擋。
  const multiclassError = window.inspectCharacterMulticlass?.(data, { library: library || data.__userContent });
  if (multiclassError) throw new TypeError(`兼職資料不正確：${multiclassError}`);
  if (Object.hasOwn(data, "__subclassSources") && !window.isValidSubclassSources?.(data.__subclassSources)) {
    throw new TypeError("子職來源資料格式不正確");
  }
  // 舊資料的額外法術：不重複的 custom-spell- 編號，最多 50 個。
  const legacyCustomSpellIds = data.__spellManagement?.legacyCustomSpellIds;
  if (legacyCustomSpellIds !== undefined && (!Array.isArray(legacyCustomSpellIds) || legacyCustomSpellIds.length > LEGACY_CUSTOM_SPELL_LIMIT
      || new Set(legacyCustomSpellIds).size !== legacyCustomSpellIds.length
      || !legacyCustomSpellIds.every(id => typeof id === "string" && /^custom-spell-[A-Za-z0-9_.:-]{1,80}$/.test(id)))) {
    throw new TypeError("額外法術（舊資料）格式不正確");
  }
  const savedPreparations = data.__spellManagement?.automaticPreparations;
  if (savedPreparations !== undefined) {
    const classId = /^[a-z0-9][a-z0-9-]{0,63}$/u;
    if (!savedPreparations || typeof savedPreparations !== "object" || Array.isArray(savedPreparations)
      || Object.keys(savedPreparations).some(key => key !== "classId" && key !== "entries")
      || data.__spellManagement.manual !== true || typeof savedPreparations.classId !== "string" || !classId.test(savedPreparations.classId)
      || !Array.isArray(savedPreparations.entries) || !savedPreparations.entries.every(entry => entry && typeof entry === "object"
        && !Array.isArray(entry) && typeof entry.spellId === "string" && entry.spellId.length >= 1 && entry.spellId.length <= 200
        && typeof entry.spellClass === "string" && (entry.spellClass === "" || classId.test(entry.spellClass)) && !entry.spellSource)) {
      throw new TypeError("法術準備資料格式不正確");
    }
  }
  // 自訂內容（JSON 是整個內容庫、分享是用到的作品）：任何一項不合格（格式、ID、字數或數量超過上限）就整份拒絕，不覆寫原存檔；
  // 內容庫版本比這個頁面認得的新時，照存檔版本較新的方式提示。
  // 專長方框裡玩家選的值也一樣：不是字串、格號超過那一種給予的最大數量、自行管理列的 userPicks 形狀不對，都整份拒絕。
  const userContentStatus = Object.hasOwn(data, "__userContent") ? window.UserContent?.inspectLibrary(data.__userContent).status : "ok";
  if (userContentStatus === "newer") {
    const error = new RangeError("自創房規資料庫來自較新版本的網站");
    error.newerCharacterState = true;
    throw error;
  }
  if (userContentStatus !== "ok"
    || (Object.hasOwn(data, USER_TICKED_SAVES_STATE_KEY) && !window.UserContent?.normalizeTickedSaves(data[USER_TICKED_SAVES_STATE_KEY]))
    || (window.UserContent && !window.UserContent.isValidPickState(data))) {
    const error = new TypeError("自創房規資料庫或角色選用作品的資料不正確或超過上限");
    error.userContentInvalid = true;
    throw error;
  }
  for (const key of ["feats-area-count", "tool-proficiency-list-count"]) assertCharacterDataCount(data[key], CHARACTER_DATA_LIMITS.rows);
  // 基本語言最多 10 格（sheet-proficiencies.js 的 BASE_LANGUAGE_MAX_COUNT）。
  assertCharacterDataCount(data["base-language-count"], 10);
  const legacyFreeUses = new Map();
  for (const key of Object.keys(data).filter(key => key.startsWith("free-spell-use-"))) {
    const match = key.match(/^(free-spell-use-.+)-([^-]+)$/);
    if (!match) throw new TypeError("法術使用次數欄位格式不正確");
    assertCharacterDataCount(match[2], CHARACTER_DATA_LIMITS.freeUses);
    legacyFreeUses.set(match[1], Math.max(legacyFreeUses.get(match[1]) || 0, Number(match[2])));
  }
  if (Array.from(legacyFreeUses.values()).reduce((sum, count) => sum + count, 0) > CHARACTER_DATA_LIMITS.freeUseControls) throw new RangeError("舊版法術使用次數控制項過多");
  if (Array.isArray(data.__managedFeatRows) && data.__managedFeatRows.length > CHARACTER_DATA_LIMITS.rows) throw new RangeError("專長列過多");
  if (Object.keys(data).filter(key => /^(cantrips-area|level\d+spells-area)-spell-\d+$/.test(key)).length > CHARACTER_DATA_LIMITS.entries) throw new RangeError("舊版法術清單項目過多");
  return data;
}

function assertCharacterJsonSize(text) {
  if (typeof text !== "string" || text.length > CHARACTER_DATA_LIMITS.bytes
      || new TextEncoder().encode(text).byteLength > CHARACTER_DATA_LIMITS.bytes) throw new RangeError("角色資料超過 2 MiB 安全限制");
}

function parseCharacterStateJson(text) {
  assertCharacterJsonSize(text);
  return validateCharacterState(JSON.parse(text));
}
