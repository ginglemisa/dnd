// ====== 通用 localStorage 儲存/還原 ======
const AUTO_SAVE_KEY = "dndchar_autosave_v1";
// 一旦存過自創職業就改由這一格保存角色。已開啟的舊頁只會回寫原本那一格。
const PROTECTED_AUTO_SAVE_KEY = "dndchar_autosave_protected_v1";
function getStoredCharacterAutosave() {
  if (window.WorkspaceCharacters?.ready()) {
    const role = window.WorkspaceCharacters.getActive();
    return role ? JSON.stringify(role.state) : null;
  }
  const storage = window.dndStorage;
  return storage.getItem(PROTECTED_AUTO_SAVE_KEY) ?? storage.getItem(AUTO_SAVE_KEY);
}
// Safety ceilings, not character rules. Reject before changing the current sheet.
const CHARACTER_DATA_LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, rows: 100, entries: 512, freeUses: 64, freeUseControls: 1024 });
// 整份角色資料（autosave、JSON、分享共用）的格式版本，寫在頂層 __saveVersion。
// 沒有這個欄位的資料是加入版本號之前存的，視為第 0 版。
// 舊資料需要轉換，或舊頁面會讀錯新資料再覆寫時，加 1 並在 CHARACTER_STATE_MIGRATIONS 補上「上一版 → 這一版」的轉換。
// 單純新增欄位（舊資料沒有就用預設值）不用加。比目前還新的版本不載入。
// 各區塊自己的 version（__inventory、__spellManagement 等）與分享專用的 __shareStateVersion 照舊，各管各的。
const CHARACTER_STATE_VERSION_KEY = "__saveVersion";
const CHARACTER_STATE_VERSION = 12;
const PROTECTED_AUTO_SAVE_MARKER = JSON.stringify({ [CHARACTER_STATE_VERSION_KEY]: CHARACTER_STATE_VERSION, __autosaveProtected: true });
// 計數類的勾選框（法術位、種族的次數資源、免費施法次數）：畫面是一格一個勾選框，存檔只記每一組勾了幾格（0 省略），
// 讀檔時從左邊填回，所以加減格子不影響存檔格式。勾選框的 id 與結構不變，只有收集與還原這一層換算。
const SPELL_SLOTS_USED_STATE_KEY = "__spellSlotsUsed";       // { "環階": 已用格數 }
const RACE_RESOURCES_USED_STATE_KEY = "__raceResourcesUsed"; // { 種族資源 key: 已用次數 }
// 兼職（C6）：契約法術位另一張卡（契約＋其他職業的法術位都有時）用了幾格，整數 1～4（0 省略）；只有契約時照舊記在 __spellSlotsUsed。
const PACT_SLOTS_USED_STATE_KEY = "__pactSlotsUsed";
// 自創職業的兩種法術位依實際用途存檔，即使契約格暫時畫在一般環階列。
const SPELL_SLOT_BANKS_STATE_KEY = "__spellSlotBanks";
const UNAVAILABLE_REGULAR_SLOTS_STATE_KEY = "__unavailableRegularSpellSlotsUsed"; // 普通已用格數中，目前缺職而暫存的部分
const isValidPactSlotsUsed = value => Number.isInteger(value) && value >= 0 && value <= 4;
const USED_COUNT_MAX = 99;
function isUsedCountMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fields = Object.entries(value);
  return fields.length <= 64 && fields.every(([key, used]) => key.length <= 80 && Number.isInteger(used) && used >= 0 && used <= USED_COUNT_MAX);
}
function getRaceResourceOfCheckboxId(id) {
  return getRaceCheckboxResources().find(resource => id.startsWith(resource.checkbox) && /^\d+$/.test(id.slice(resource.checkbox.length))) || null;
}
// 第 1 版以前逐格存布林（spellslot1-1: true…）：數出每組勾了幾格。那一組的欄位一個都沒有時不產生對應的區塊，還原時就不動畫面。
function migrateCheckboxUsesToCounts(data) {
  const result = { ...data };
  const slots = {}, raceUses = {};
  let hasSlots = false, hasRaceUses = false;
  Object.keys(data).forEach(id => {
    const slot = /^spellslot(\d+)-\d+$/.exec(id);
    const resource = slot ? null : getRaceResourceOfCheckboxId(id);
    if (!slot && !resource) return;
    delete result[id];
    if (slot) {
      hasSlots = true;
      if (data[id] === true) slots[slot[1]] = (slots[slot[1]] || 0) + 1;
    } else {
      hasRaceUses = true;
      if (data[id] === true) raceUses[resource.key] = (raceUses[resource.key] || 0) + 1;
    }
  });
  if (hasSlots && !Object.hasOwn(data, SPELL_SLOTS_USED_STATE_KEY)) result[SPELL_SLOTS_USED_STATE_KEY] = slots;
  if (hasRaceUses && !Object.hasOwn(data, RACE_RESOURCES_USED_STATE_KEY)) result[RACE_RESOURCES_USED_STATE_KEY] = raceUses;
  // 免費施法次數：新版法術資料（version 2 以上）原本同時存布林陣列與頂層勾選框兩份，只留陣列換成的數字；
  // 更舊的資料只有頂層勾選框，留給 SpellManagement.restoreState() 照原本的方式讀。
  const management = data.__spellManagement;
  if (management && typeof management === "object" && Number(management.version) >= 2) {
    Object.keys(result).filter(id => id.startsWith("free-spell-use-")).forEach(id => { delete result[id]; });
    if (management.freeUses && typeof management.freeUses === "object") {
      result.__spellManagement = { ...management, freeUses: Object.fromEntries(Object.entries(management.freeUses)
        .map(([key, uses]) => [key, Array.isArray(uses) ? uses.filter(used => used === true).length : uses]).filter(([, used]) => used !== 0)) };
    }
  }
  return result;
}
// 第 3 版以前「祕」寫作「秘」：技能「奧秘」的熟練、專精勾選框與調整值以技能名當 id，自訂背景的技能熟練也記名稱；
// 祕銀護甲（護甲欄）與探祕魔杖（主手／副手、昏迷掉落紀錄）的值是魔法物品的顯示名稱。舊字換成新字，其他值不動。
const LEGACY_ARCANA_SKILL = "奧秘";
const ARCANA_SKILL = "奧祕";
function renameLegacySecretItemName(value) {
  if (value === "探秘魔杖") return "探祕魔杖";
  return typeof value === "string" && /^秘銀護甲（[^（）]+）$/.test(value) ? `祕${value.slice(1)}` : value;
}
function migrateSecretCharacter(data) {
  const result = {};
  Object.entries(data).forEach(([key, value]) => {
    const match = /^(prof|exp|skill)-(.+)$/.exec(key);
    const renamed = match?.[2] === LEGACY_ARCANA_SKILL ? `${match[1]}-${ARCANA_SKILL}` : key;
    if (renamed !== key && Object.hasOwn(data, renamed)) return;
    result[renamed] = value;
  });
  ["armor", "mainHand", "offHand"].forEach(id => { if (Object.hasOwn(result, id)) result[id] = renameLegacySecretItemName(result[id]); });
  const dropped = data.droppedHands;
  if (dropped && typeof dropped === "object" && !Array.isArray(dropped)) {
    result.droppedHands = { ...dropped };
    ["mainHand", "offHand"].forEach(key => { if (Object.hasOwn(dropped, key)) result.droppedHands[key] = renameLegacySecretItemName(dropped[key]); });
  }
  const background = data.__customBackground;
  if (background && typeof background === "object" && !Array.isArray(background) && typeof background.技能熟練 === "string") {
    result.__customBackground = { ...background,
      技能熟練: background.技能熟練.split(",").map(skill => skill === LEGACY_ARCANA_SKILL ? ARCANA_SKILL : skill).join(",") };
  }
  return result;
}
// 第 4 版以前自創法術放在跑團偏好（__tabletopActionPreferences.customSpells），作品和角色的選擇（出現在法術清單、列為準備、
// 跑團隱藏）存在一起；第 5 版起作品在自訂內容庫（__userContent.spells，職業清單先設成全部施法職業），選擇存在角色的法術資料。
// 轉換表（規劃第 16.5 節，由上往下第一個符合的就用）：列為準備 → 這個角色已準備（目前職業不能準備那一環時改成下一列）；
// 出現在法術清單，或沒出現但跑團沒隱藏 → 額外法術（舊資料，__spellManagement.legacyCustomSpellIds，不占名額、只能移除）；
// 沒出現也隱藏 → 只進內容庫。法師準備的一環以上法術一併寫進法術書。存檔版本轉換（JSON、分享）與本機搬家共用這幾個函式。
const LEGACY_CUSTOM_SPELL_CLASSES = Object.freeze(["bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock", "wizard"]);
const LEGACY_CUSTOM_SPELL_DROPPED_KEYS = Object.freeze(["version", "hidden", "showOnSheet", "countsAsPrepared"]);
const LEGACY_CUSTOM_SPELL_SHORT_TEXT = Object.freeze(["nameZh", "castingTimeText", "rangeText", "materials", "durationText"]);
const LEGACY_CUSTOM_SPELL_LIMIT = 50;
// 舊的跑團偏好自創法術（已通過舊格式的檢查）→ 內容庫的一筆：拿掉角色的選擇，職業清單是全部施法職業；
// 舊格式沒擋控制字元，這裡拿掉（短欄位的換行換成空格），內容庫的檢查才收得下。
function legacyCustomSpellToLibraryRecord(spell) {
  const record = {};
  Object.entries(spell).forEach(([key, value]) => {
    if (LEGACY_CUSTOM_SPELL_DROPPED_KEYS.includes(key)) return;
    if (typeof value === "string") {
      const text = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
      record[key] = LEGACY_CUSTOM_SPELL_SHORT_TEXT.includes(key) ? text.replace(/[\n\t]+/g, " ").trim() : text.trim();
    } else record[key] = value;
  });
  record.classes = [...LEGACY_CUSTOM_SPELL_CLASSES];
  return record;
}
// 名稱撞到時加遞增的「(2)」「(3)」（同內容庫的規則）。
function numberLegacyCustomSpellName(name, taken) {
  const base = name.replace(/\((\d{1,3})\)$/, "");
  for (let number = 2; number < 1000; number += 1) if (!taken.has(`${base}(${number})`)) return `${base}(${number})`;
  return name;
}
// 把轉好的作品併進資料裡的內容庫（沒有就建一份）：同編號的已經有了就用內容庫那一筆；名稱和內建法術或其他自創法術相同時加編號。
function mergeLegacyCustomSpellsIntoLibrary(library, records) {
  const base = library && typeof library === "object" && !Array.isArray(library) ? library : { version: 1 };
  const spells = Array.isArray(base.spells) ? [...base.spells] : [];
  const ids = new Set(spells.map(spell => spell?.spellId));
  const names = new Set(spells.map(spell => spell?.nameZh));
  records.forEach(record => {
    if (ids.has(record.spellId) || spells.length >= LEGACY_CUSTOM_SPELL_LIMIT) return;
    const copy = { ...record };
    if (names.has(copy.nameZh) || window.SpellCatalog?.resolveSpellId?.(copy.nameZh)) copy.nameZh = numberLegacyCustomSpellName(copy.nameZh, names);
    ids.add(copy.spellId);
    names.add(copy.nameZh);
    spells.push(copy);
  });
  return { ...base, version: Number.isInteger(base.version) ? base.version : 1, spells };
}
// 列為準備的舊法術能不能照一般法術準備：目前職業有法表，且這個等級開放那一環（戲法要有戲法名額）；手動管理不限。
function canPrepareLegacyCustomSpell(classEntry, spellLevel, manual) {
  if (!classEntry || !LEGACY_CUSTOM_SPELL_CLASSES.includes(classEntry.classId)) return false;
  if (manual) return true;
  return spellLevel === 0 ? (window.getClassCantripLimit?.(classEntry.classId, classEntry.level) || 0) > 0
    : window.classCanAccessSpellLevel?.(classEntry.classId, classEntry.level, spellLevel) === true;
}
// 角色的選擇（照上面的轉換表）：重做也沒關係，已經有的項目不重複加。法術資料不是第 2 版（很舊的存檔）時角色不動，作品照樣進內容庫。
// idMap：作品編號在內容庫被換掉時（本機搬家，同編號不同內容）的對照。
function applyLegacyCustomSpellSelections(data, legacySpells, idMap = new Map()) {
  const management = data.__spellManagement;
  if (!management || typeof management !== "object" || Array.isArray(management) || Number(management.version) < 2) return data;
  const manual = management.manual === true;
  const entries = Array.isArray(management.entries) ? [...management.entries] : [];
  const legacyIds = Array.isArray(management.legacyCustomSpellIds) ? [...management.legacyCustomSpellIds] : [];
  // 兼職預備：職業與等級經共用函式（character-rules.js）取得，現在清單只有一筆。
  const [classEntry] = window.getCharacterClassEntries?.(data) || [];
  let book = data.__wizardSpellbook && typeof data.__wizardSpellbook === "object" && !Array.isArray(data.__wizardSpellbook)
    ? { ...data.__wizardSpellbook } : null;
  let bookChanged = false;
  const addToBook = spellId => {
    book ||= { version: 2, spellIds: [], wizardSpellIds: [], manualSpellIds: [] };
    const key = Number(book.version) >= 2 ? (manual ? "manualSpellIds" : "wizardSpellIds") : "spellIds";
    const ids = Array.isArray(book[key]) ? [...book[key]] : [];
    if (ids.includes(spellId)) return;
    book[key] = [...ids, spellId];
    bookChanged = true;
  };
  const seen = new Set();
  legacySpells.forEach(spell => {
    const spellId = idMap.get(spell.spellId) || spell.spellId;
    if (seen.has(spellId)) return;
    seen.add(spellId);
    if (spell.showOnSheet === true && spell.countsAsPrepared === true && canPrepareLegacyCustomSpell(classEntry, spell.level, manual)) {
      const spellClass = classEntry.classId;
      if (!entries.some(entry => entry?.spellId === spellId && !entry?.spellSource && String(entry?.spellClass || "") === spellClass)) {
        entries.push({ spellId, level: spell.level, spellClass });
      }
      if (spellClass === "wizard" && spell.level >= 1) addToBook(spellId);
    } else if (spell.showOnSheet === true || spell.hidden !== true) {
      if (!legacyIds.includes(spellId) && legacyIds.length < LEGACY_CUSTOM_SPELL_LIMIT) legacyIds.push(spellId);
    }
  });
  const result = { ...data, __spellManagement: { ...management, entries, ...(legacyIds.length ? { legacyCustomSpellIds: legacyIds } : {}) } };
  if (bookChanged) result.__wizardSpellbook = book;
  return result;
}
// 4 → 5：資料裡（JSON、分享連結）的 __tabletopActionPreferences.customSpells 轉進 __userContent.spells 與角色的法術選擇，
// 並從跑團偏好拿掉。沒有這個欄位的資料（autosave 不帶跑團偏好）只換版本號。
function migrateLegacyCustomSpells(data) {
  const preferences = data.__tabletopActionPreferences;
  if (!preferences || typeof preferences !== "object" || Array.isArray(preferences) || !Object.hasOwn(preferences, "customSpells")) return data;
  const { customSpells, ...restPreferences } = preferences;
  const result = { ...data, __tabletopActionPreferences: restPreferences };
  const legacy = window.TabletopMode?.logic?.normalizeCustomTabletopSpells?.(customSpells) || [];
  if (!legacy.length) return result;
  result.__userContent = mergeLegacyCustomSpellsIntoLibrary(result.__userContent, legacy.map(legacyCustomSpellToLibraryRecord));
  return applyLegacyCustomSpellSelections(result, legacy);
}
// 第 5 版以前自訂背景是角色資料裡的一份（__customBackground，中文欄位；背景的值是 "custom"），第 6 版起作品在自訂內容庫
// （__userContent.backgrounds），背景的值是作品 ID（規劃 21.35）。存檔版本轉換（JSON、分享）與本機搬家共用這幾個函式。
const LEGACY_CUSTOM_BACKGROUND_ABILITIES = Object.freeze({ 力量: "str", 敏捷: "dex", 體質: "con", 智力: "int", 感知: "wis", 魅力: "cha" });
// 舊資料的介紹與裝備 (A) 沒有字數上限（很舊的存檔），超過內容庫收的長度時截掉多的。
const LEGACY_CUSTOM_BACKGROUND_TEXT_LIMITS = Object.freeze({ intro: 2000, equipmentA: 500 });
function stableCharacterJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableCharacterJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableCharacterJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
// 作品編號用轉換後的內容算（同樣的內容永遠得到同一個 user-bg-…）：同一份舊檔匯入兩次、兩張舊角色同一個背景、本機搬家重做，都不會多一筆。
function legacyCustomBackgroundId(record) {
  const text = stableCharacterJson({ ...record, id: "" });
  const hash = seed => {
    let value = seed >>> 0;
    for (const character of text) value = Math.imul(value ^ character.codePointAt(0), 16777619) >>> 0;
    return value.toString(36).padStart(7, "0").slice(-4);
  };
  return `user-bg-${hash(2166136261)}${hash(0x9747b28c)}`;
}
// 舊的自訂背景 → 內容庫的一筆；不合格（名稱、屬性、技能、工具不對）時回傳 null（只丟掉背景，21.35 #24）。
// 起源專長找不到不算不合格（作品照留，背景頁寫「找不到」）。名稱和內建背景相同時加編號（15.4，4 字不含編號）。
function legacyCustomBackgroundToRecord(legacy) {
  if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) return null;
  const clean = (value, limit) => typeof value === "string"
    ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, limit) : "";
  const name = typeof legacy.名稱 === "string" ? legacy.名稱.trim() : "";
  if (!name || Array.from(name).length > 4 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  const builtInNames = new Set(Object.values(typeof backgroundRules === "undefined" ? {} : backgroundRules).filter(rules => rules.source !== "user").map(rules => rules.name));
  let numbered = name;
  for (let number = 2; builtInNames.has(numbered) && number < 1000; number += 1) numbered = `${name}(${number})`;
  const abilities = typeof legacy.屬性 === "string" ? legacy.屬性.split(",").map(label => LEGACY_CUSTOM_BACKGROUND_ABILITIES[label.trim()]) : [];
  const skills = typeof legacy.技能熟練 === "string" ? legacy.技能熟練.split(",").map(skill => skill.trim()) : [];
  const intro = clean(legacy.描述, LEGACY_CUSTOM_BACKGROUND_TEXT_LIMITS.intro);
  const record = { name: numbered, ...(intro ? { intro } : {}), abilities, feat: { id: typeof legacy.專長 === "string" ? legacy.專長 : "" },
    skills, tool: { fixed: typeof legacy.工具熟練 === "string" ? legacy.工具熟練 : "" }, equipmentA: clean(legacy.裝備A, LEGACY_CUSTOM_BACKGROUND_TEXT_LIMITS.equipmentA) };
  const id = legacyCustomBackgroundId(record);
  return window.UserContent?.normalizeBackground?.({ id, ...record }) || null;
}
// 5 → 6：__customBackground 換成內容庫的一筆（放進 __userContent.backgrounds；同編號已經有了就不重複加），選著它時背景換成作品 ID；
// 不合格的只丟掉背景（選著時改「待選」）。沒有這個欄位的資料只換版本號。
function migrateLegacyCustomBackground(data) {
  if (!Object.hasOwn(data, "__customBackground") && data.background !== "custom") return data;
  const { __customBackground: legacy, ...result } = data;
  const record = legacyCustomBackgroundToRecord(legacy);
  const library = result.__userContent && typeof result.__userContent === "object" && !Array.isArray(result.__userContent) ? result.__userContent : null;
  const backgrounds = Array.isArray(library?.backgrounds) ? [...library.backgrounds] : [];
  const limit = window.UserContent?.BACKGROUND_LIMITS?.backgrounds ?? 12;
  const kept = record && (backgrounds.some(item => item?.id === record.id) || backgrounds.length < limit);
  if (kept) {
    if (!backgrounds.some(item => item?.id === record.id)) backgrounds.push(record);
    result.__userContent = { ...(library || {}), version: Number.isInteger(library?.version) ? library.version : 1, backgrounds };
  }
  if (result.background === "custom") result.background = kept ? record.id : "";
  return result;
}
// 轉到第 target 版（本機搬家先轉到第 5 版，拿出舊的自訂背景）；已經是那一版或更新時原樣回傳。
function migrateCharacterStateTo(data, target) {
  let result = data;
  for (let version = getCharacterStateVersion(data); version < target; version += 1) {
    result = { ...CHARACTER_STATE_MIGRATIONS[version](result), [CHARACTER_STATE_VERSION_KEY]: version + 1 };
  }
  return result;
}
// 第 n 項把第 n 版轉成第 n+1 版：回傳新物件，不改傳入的資料。
const CHARACTER_STATE_MIGRATIONS = Object.freeze([
  // 0 → 1：只多了版本號，內容不變。
  data => data,
  // 1 → 2：計數類的勾選框由逐格布林改成已用數。
  migrateCheckboxUsesToCounts,
  // 2 → 3：內容不變。這一版原本用來換魔法物品的舊譯名，後來決定改名不做轉換；
  // 號碼保留，因為已有存檔與分享連結寫了第 3 版，退回 2 會被當成較新版本而讀不到。
  data => data,
  // 3 → 4：「秘」統一寫作「祕」，技能「奧祕」的欄位 id、自訂背景技能與祕銀護甲、探祕魔杖的裝備值換成新字。
  migrateSecretCharacter,
  // 4 → 5：自創法術從跑團偏好搬進自訂內容庫與角色的法術選擇（規劃第 16.5 節）。
  migrateLegacyCustomSpells,
  // 5 → 6：自訂背景從角色資料（__customBackground）搬進自訂內容庫，背景的值換成作品 ID（規劃 21.35）。
  migrateLegacyCustomBackground,
  // 6 → 7：內容不變。兼職（__multiclass、__hitDiceUsed）只是新增欄位，但舊頁面讀到兼職資料會默默只剩起始職業、存回時丟掉其他職業，
  // 所以加一版，讓舊頁面看到就不載入、不覆寫（兼職規劃決定 20）。
  data => data,
  // 7 → 8：內容不變。舊頁面的起始職業下拉會清空陌生的自創職業，必須在還原前拒讀。
  data => data,
  // 8 → 9：舊頁面重寫跑團自訂按鈕時會丟掉結算步驟。
  data => data,
  // 9 → 10：舊頁面會丟掉自創職業的法術書收錄。
  data => data,
  // 10 → 11：舊頁面找不到自創專長的開關狀態，會在還原後將它移除。
  data => data,
  // 11 → 12：保護自創種族的開關狀態。
  data => data
]);
function isUsedCountCheckbox(el) {
  return el.type === "checkbox" && (/^(?:spellslot\d+-\d+|pactslot-\d+|free-spell-use-.+)$/.test(el.id) || Boolean(getRaceResourceOfCheckboxId(el.id)));
}
function getPactSlotBoxes() {
  return Array.from(document.querySelectorAll('#pactslot-row input[type="checkbox"][id^="pactslot-"]'));
}
function getSpellSlotBoxGroups() {
  return Array.from(document.querySelectorAll('[id^="spellslot"][id$="-row"]')).flatMap(row => {
    const ring = /^spellslot(\d+)-row$/.exec(row.id)?.[1];
    return ring ? [[ring, Array.from(row.querySelectorAll(`input[type="checkbox"][id^="spellslot${ring}-"]`))]] : [];
  });
}
function getRaceResourceBoxGroups() {
  const number = (resource, box) => Number(box.id.slice(resource.checkbox.length));
  return getRaceCheckboxResources().map(resource => [resource.key, Array.from(document.querySelectorAll(`input[type="checkbox"][id^="${resource.checkbox}"]`))
    .filter(box => getRaceResourceOfCheckboxId(box.id) === resource).sort((a, b) => number(resource, a) - number(resource, b))]);
}
function collectUsedCounts(groups) {
  return Object.fromEntries(groups.map(([key, boxes]) => [key, boxes.filter(box => box.checked).length]).filter(([, used]) => used > 0));
}
// 區塊存在才還原（沒列到的組是 0）；區塊不存在時不動畫面，和以前「沒有那個欄位就不動」相同。
function restoreUsedCounts(groups, counts) {
  if (!isUsedCountMap(counts)) return;
  groups.forEach(([key, boxes]) => boxes.forEach((box, index) => { box.checked = index < (counts[key] || 0); }));
}
function restoreCharacterSpellSlotUses(data) {
  const ordinary = data[SPELL_SLOTS_USED_STATE_KEY];
  const pact = isValidPactSlotsUsed(data[PACT_SLOTS_USED_STATE_KEY]) ? data[PACT_SLOTS_USED_STATE_KEY] : 0;
  if (data[SPELL_SLOT_BANKS_STATE_KEY] !== true && !window.getCharacterCustomClassStatus?.().hasCustom) {
    restoreUsedCounts(getSpellSlotBoxGroups(), ordinary);
    getPactSlotBoxes().forEach((box, index) => { box.checked = !box.disabled && index < pact; });
    return;
  }
  const counts = isUsedCountMap(ordinary) ? Object.fromEntries(SPELL_RING_CONFIGS
    .map(({ ring, maxSlots }) => [ring, Math.min(ordinary[ring] || 0, maxSlots)]).filter(([, count]) => count > 0)) : {};
  const layout = getCharacterSpellSlotState();
  const pactRing = getFoldedPactSlotRing(layout);
  const unavailableRegular = data[SPELL_SLOT_BANKS_STATE_KEY] === true ? data[UNAVAILABLE_REGULAR_SLOTS_STATE_KEY] : null;
  // 舊檔有分開的契約用量，或環階或格數超過契約卡，便能確定環階用量屬於普通法術位。其他舊檔照當前版面還原。
  const legacyFolded = data[SPELL_SLOT_BANKS_STATE_KEY] !== true && !pact && pactRing
    && Object.entries(counts).every(([ring, count]) => Number(ring) === pactRing && count <= layout.slots[pactRing - 1]);
  restoreSpellSlotBanks(legacyFolded ? { regular: {}, pact: counts[pactRing] || 0 } : { regular: counts, pact, unavailableRegular }, layout);
}
function getCharacterStateVersion(data) {
  if (!Object.hasOwn(data, CHARACTER_STATE_VERSION_KEY)) return 0;
  const version = data[CHARACTER_STATE_VERSION_KEY];
  if (!Number.isInteger(version) || version < 0) throw new TypeError("角色資料的版本號格式不正確");
  if (version > CHARACTER_STATE_VERSION) {
    const error = new RangeError("角色資料來自較新版本的網站");
    error.newerCharacterState = true;
    throw error;
  }
  return version;
}
// 把通過預檢的資料轉成目前版本；已是目前版本時原樣回傳。
function migrateCharacterState(data) {
  return migrateCharacterStateTo(data, CHARACTER_STATE_VERSION);
}
const NEWER_CHARACTER_STATE_HINT = "這份角色資料是較新版本的網站存的，這個頁面無法讀取；請重新整理頁面，或改用最新的網站／離線檔。";
