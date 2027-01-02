function bytesToBase64Url(bytes) {
  let binary = "";
  bytes.forEach(b => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(base64url) {
  const b64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4 || 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}

async function compressJson(json) {
  if (typeof CompressionStream !== "function") return null;
  const input = new TextEncoder().encode(json);
  const stream = new Blob([input]).stream().pipeThrough(new CompressionStream("gzip"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

async function decompressJson(bytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("此瀏覽器不支援壓縮分享還原");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > CHARACTER_DATA_LIMITS.bytes) {
        await reader.cancel();
        throw new RangeError("解壓後的角色資料超過 2 MiB 安全限制");
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    return parts.join("") + decoder.decode();
  } finally { reader.releaseLock(); }
}

const SHARE_STATE_VERSION = 1;
const SHARE_ALWAYS_INCLUDED_IDS = new Set([
  DERIVED_CHECKS_STATE_KEY,
  "__pactTomeInvocationSelected",
  "auto-calculate-key-stats-toggle",
  "manual-feat-management",
  "weapon-attack-automation"
]);
// 不進存檔的控制項有兩種登記方式，新增時二選一：
// 1. 永遠不存的暫時輸入（搜尋框、視窗裡打到一半的字、裝置設定開關）：在控制項上標 data-state-transient="true"，
//    autosave、JSON 與分享都不收，讀檔時也不套用（舊存檔留下的同名欄位會被略過）。
// 2. 要存、但不隨分享連結帶出去的當下狀態：列在這裡（跑團狀態另見 SHARE_TABLETOP_STATE_KEYS）。
const SHARE_OMITTED_IDS = new Set([
  // 角色介紹只由分享視窗在玩家勾選後加入這次的快照。
  "character-story",
  "character-appearance",
  "lifedicen",
  "__hitDiceUsed", // 兼職時各職業用掉的生命骰（同 #lifedicen 不分享）
  "heroic-inspiration",
  "druid-natural-recovery-used",
  SPELL_SLOTS_USED_STATE_KEY,
  SPELL_SLOT_BANKS_STATE_KEY,
  UNAVAILABLE_REGULAR_SLOTS_STATE_KEY,
  PACT_SLOTS_USED_STATE_KEY, // 兼職的契約法術位用量（C6，同法術位不分享）
  RACE_RESOURCES_USED_STATE_KEY,
  "__deletedSpellRowCache"
]);
const SHARE_TABLETOP_STATE_KEYS = new Set([
  "mageArmorActive",
  "barkskinActive",
  "longstriderActive",
  "shillelaghActive",
  "aidBonus",
  "deathWardActive",
  "temporaryHp",
  "deathSaveSuccesses",
  "deathSaveFailures",
  "deathSaveStable",
  "heroicSacrifice",
  "activeConditions",
  "activeStates",
  "exhaustionLevel",
  "concentrationSpellId",
  "concentrationCast",
  "endedConcentrations",
  "builtInResourceUsage",
  "createdSpellSlots",
  "customResources"
]);
const SHARE_AUTOMATIC_ATTACK_IDS = new Set([
  "atk-main-name",
  "atk-main-hit",
  "atk-main-dmg",
  "atk-off-name",
  "atk-off-hit",
  "atk-off-dmg"
]);
const SHARE_AUTOMATIC_KEY_STAT_IDS = new Set([
  "hp-display",
  "ac-display",
  "initiative-input",
  "speed-display",
  "passive-perception"
]);

// 讀檔、分享用的角色資料物件有沒有這個職業（起始職業或兼職；character-rules.js 的 getCharacterClassEntries(state)，兼職 C7）。
function stateHasClass(data, classId) {
  return getCharacterClassEntries(data).some(entry => entry.classId === classId);
}

// 職業控制項要不要分享（起始職業的頂層欄位與兼職那一筆的 options.values 共用，兼職 C3-a）：entry 是 { classId, level, subclassId }。
// 不是職業控制項時回傳 null（交給呼叫端的其他規則）。
function isClassFieldRelevant(id, { classId, level, subclassId }) {
  if (id.startsWith("language-extra-")) return getClassPicks(classId, level, { kind: "language", subclassId }).some(({ pick }) => pick.fields.includes(id));
  if (id === "druid-land") return Boolean(window.hasClassFeature?.(classId, "druid-circle-of-the-land-spells", level, subclassId));
  if (id === "ranger-fighting-style" || id === "ranger-druidic-warrior") return classId === "ranger" && level >= 2;
  if (id.startsWith("ranger-hunters-prey-")) return hasClassFeature(classId, "ranger-hunters-prey", level, subclassId);
  if (id.startsWith("ranger-defensive-tactics-")) return hasClassFeature(classId, "ranger-defensive-tactics", level, subclassId);
  if (id === "paladin-fighting-style" || id === "paladin-blessed-warrior") return classId === "paladin" && level >= 2;
  if (id.startsWith("cleric-")) return classId === "cleric";
  if (id.startsWith("druid-")) return classId === "druid";
  if (id.startsWith("monk-tool-proficiency-")) return classId === "monk";
  if (id === "rogue-fixed-tool-proficiency") return classId === "rogue";
  if (id === "sorcerer-elemental-affinity-damage-type" || id.startsWith("metamagic-option-")) return classId === "sorcerer";
  if (id === "pactWeaponDamageType" || Object.values(PACT_WEAPON_HANDS).some(config => id === config.checkboxId)) return classId === "warlock";
  if (id === "monkUnarmedDamageType") return classId === "monk";
  if (id.startsWith("eldritch-invocation-")) return classId === "warlock";
  if (id.startsWith("bard-instrument-")) return classId === "bard";
  return null;
}

function isShareFieldRelevant(id, data) {
  const classFeatSubchoice = window.isUserClassFeatSubchoiceShared?.(id);
  if (typeof classFeatSubchoice === "boolean") return classFeatSubchoice;
  const classValue = data.class || "";
  const level = Number.parseInt(data.level || "0", 10) || 0;
  const raceValue = data.race || "";

  if (id === "subclass") return Boolean(classValue);
  // 血統選單只在該種族時分享；血統選項的自選戲法只在選了該選項時分享。
  const raceChoice = Object.entries(getAllRaceRules()).find(([, rules]) => rules.choice?.id === id);
  if (raceChoice) return raceValue === raceChoice[0];
  const cantripChoice = getRaceCantripChoices().find(choice => choice.field === id);
  if (cantripChoice) return raceValue === cantripChoice.race && data[cantripChoice.choiceId] === cantripChoice.value;
  // 相容舊存檔，沒有撞名的兼職自選語言仍在頂層。固定語言可由職業推得。
  if (id.startsWith("language-extra-")) return getCharacterClassEntries(data).some(entry => isClassFieldRelevant(id, entry));
  const classField = isClassFieldRelevant(id, { classId: classValue, level, subclassId: data.subclass });
  if (classField !== null) return classField;
  // 臨時武器的投擲勾選與傷害類型：那一手（任一手）拿臨時武器時才分享。
  if (id === IMPROVISED_THROWN_TOGGLES.main) return data.mainHand === IMPROVISED_WEAPON_NAME;
  if (id === IMPROVISED_THROWN_TOGGLES.off) return data.offHand === IMPROVISED_WEAPON_NAME;
  if (id === "improvisedDamageType") return [data.mainHand, data.offHand].includes(IMPROVISED_WEAPON_NAME);
  // 徒手打擊的來源（規劃 20.6）：主手或副手是徒手（武藝）時才帶。
  if (id === UNARMED_STRIKE_SOURCE_FIELD) return [data.mainHand, data.offHand].some(isUnarmedHandChoice);
  // 異獸之友的夥伴（5b）：角色有這個專長（選了而且可用）時才帶。
  if (id === "beastCompanion") return !window.BestiaryCatalog?.isMMId?.(String(data[id]).trim()) && typeof hasSelectedFeat === "function" && hasSelectedFeat("異獸之友");
  return true;
}

// 形態和魔法物品的動作偏好鍵含來源 ID。只篩分享副本，保留本機偏好與玩家自行輸入的文字。
function shareActionPreferences(preferences) {
  if (!preferences) return preferences;
  const keep = key => !/^official:[^:]+:(?:(?:druid-beast-|[^:]+-shape-)mm_|magic-item-dmg-)/u.test(key);
  const { hiddenKeys, favorites, order, ...rest } = preferences;
  const shared = { ...rest, hiddenKeys: hiddenKeys.filter(keep) };
  const stars = favorites?.filter(keep);
  if (stars?.length) shared.favorites = stars;
  if (order) {
    const groups = Object.entries(order).map(([group, keys]) => [group, keys.filter(keep)]).filter(([, keys]) => keys.length);
    if (groups.length) shared.order = Object.fromEntries(groups);
  }
  return shared;
}

// 只處理物品引用，不用名稱搜尋備註等自由文字。缺包時靠裝備實例 UID，沒有實例的選擇才靠目錄。
function omitPrivateMagicItems(data) {
  const catalog = window.MagicItemCatalog;
  if (!catalog?.isDmgId) return;
  const inventory = data.__inventory;
  const removed = new Map((inventory?.items || []).filter(entry => catalog.isDmgId(entry.magic?.id)).map(entry => [entry.uid, entry]));
  const omitEquipment = (fields, uids) => {
    for (const slot of ["mainHand", "offHand", "armor", "shield"]) {
      const field = slot === "shield" ? "main2ShieldItem" : slot;
      const uid = uids?.[slot];
      const byName = fields[field] && catalog.isDmgId(catalog.resolveEquipmentName(fields[field])?.id);
      if (!removed.has(uid) && !byName) continue;
      delete fields[field];
      // 隱藏的盾牌下拉可能仍記著上一面盾牌，保留現在裝備的公開實例。
      if (uid && !removed.has(uid)) continue;
      if (slot === "shield") delete fields.main2Shield;
      if (uids) delete uids[slot];
    }
    // 卸下或刪除盾牌後，角色卡與掉落記錄仍可能留有舊選項，這時已沒有裝備 UID 可查。
    const shield = fields.main2ShieldItem;
    if (!fields.main2Shield && shield && !catalog.isUserItemName(shield) && !isShieldItem(shield)) delete fields.main2ShieldItem;
  };
  omitEquipment(data, inventory?.equipped);
  if (data.droppedHands) {
    const dropped = data.droppedHands;
    omitEquipment(dropped, dropped.uids);
    if (dropped.uids && !Object.keys(dropped.uids).length) delete dropped.uids;
    if (!dropped.mainHand && !dropped.offHand && !dropped.main2Shield) delete data.droppedHands;
  }
  if (!removed.size) return;
  inventory.items = inventory.items.filter(entry => !removed.has(entry.uid));
  // 私人容器中的公開物品移到上一層，巢狀容器也保留。
  for (const entry of inventory.items) {
    while (removed.has(entry.in)) entry.in = removed.get(entry.in).in;
    if (!entry.in) delete entry.in;
  }
}

function collectShareState() {
  const data = collectStateObject({ includeMoneyLogs: false });
  omitPrivateMagicItems(data);
  const sharedBooks = window.Spellbook?.getClassBookState({ share: true });
  if (sharedBooks && Object.keys(sharedBooks).length) data.__userClassSpellbooks = sharedBooks;
  else delete data.__userClassSpellbooks;
  // 自訂專長另外處理：等其他欄位篩完，只帶分享資料裡有被選到的那幾個。
  delete data.__userContent;
  // 收起的語言格不算角色會的語言。自創背景暫缺時留著的選擇也還沒取得，分享都不帶。
  const activeLanguages = new Set(getActiveBaseLanguageIds());
  for (const id of getBaseLanguageIds().filter(id => !activeLanguages.has(id))) {
    delete data[id];
    delete data[`${id}-custom`];
  }
  if (window.UserContent?.isUserBackgroundId?.(data.background)) {
    Object.keys(document.getElementById("background").selectedOptions[0]?.savedChoices || {}).forEach(key => { delete data[key]; });
  }
  // 援助術不隨連結分享，目前 HP 也要回到原本的上限。
  if (data.aidBonus && Number(data["hp-display"]) > 0 && Number(data.hp) > Number(data["hp-display"])) data.hp = data["hp-display"];
  // Share character choices, preserving the existing exclusion of live combat state.
  // 兼職（C7）：角色有德魯伊這個職業（起始或兼職）就分享已知形態。
  const publicCreature = id => !window.BestiaryCatalog?.isMMId?.(id);
  const knownForms = data.druid?.knownForms?.filter(publicCreature);
  if (stateHasClass(data, "druid") && knownForms?.length) data.druid = { knownForms };
  else delete data.druid;
  if (data.companion) {
    // 只分享召喚時的選擇，不帶 HP、用量、效果與對手。缺包時也保留可還原的選擇。
    const { form, name, damageType, sourceSubclass } = data.companion;
    const missing = sourceSubclass && window.isMissingSubclassSource?.("ranger", sourceSubclass, data)
      && window.getCharacterClassLevel?.("ranger") >= window.getClassRules?.("ranger")?.subclassLevel;
    if (window.TabletopRanger?.getBeast?.() || missing) data.companion = { form, name, damageType };
    else delete data.companion;
  }
  if (data.transformations) {
    const activeFeatures = new Set((window.UserContent?.getTransformationFeatures?.() || []).map(feature => feature.featureId));
    const known = Object.fromEntries(Object.entries(data.transformations.known)
      .filter(([id]) => activeFeatures.has(id))
      .map(([id, forms]) => [id, forms.filter(publicCreature)]).filter(([, forms]) => forms.length));
    if (Object.keys(known).length) data.transformations = { known };
    else delete data.transformations;
  }
  data.__shareStateVersion = SHARE_STATE_VERSION;
  // 跑團自訂動作、隱藏按鈕與戰鬥筆記隨連結分享。分享視窗將勾選的頭像與日誌加在角色核心之外。
  const actionPreferences = shareActionPreferences(window.TabletopMode?.getTabletopActionPreferences?.());
  const hasActionPreferences = Boolean(actionPreferences && (actionPreferences.customActions.length
    || actionPreferences.hiddenKeys.length || actionPreferences.notes || actionPreferences.order || actionPreferences.favorites?.length));

  Object.keys(data).forEach((id) => {
    if (SHARE_ALWAYS_INCLUDED_IDS.has(id)) return;
    if (SHARE_OMITTED_IDS.has(id) || SHARE_TABLETOP_STATE_KEYS.has(id)) {
      delete data[id];
      return;
    }
    if (data["weapon-attack-automation"] === true && SHARE_AUTOMATIC_ATTACK_IDS.has(id)) {
      delete data[id];
      return;
    }
    if (data["auto-calculate-key-stats-toggle"] === true && SHARE_AUTOMATIC_KEY_STAT_IDS.has(id)) {
      delete data[id];
      return;
    }
    if (typeof data[id] === "boolean" && data[id] === false) {
      delete data[id];
      return;
    }
    if (data[id] === "" || !isShareFieldRelevant(id, data)) {
      delete data[id];
    }
  });

  // 兼職的職業選項（C3-a）：每一筆照那個職業與它的等級、子職篩（同起始職業的規則：例如遊俠 1 級不帶戰鬥風格）。
  if (Array.isArray(data.__multiclass?.classes)) {
    data.__multiclass = { ...data.__multiclass, classes: data.__multiclass.classes.map(entry => {
      if (!entry.options) return entry;
      const scope = { classId: entry.classId, level: Number.parseInt(entry.level, 10) || 0, subclassId: entry.subclassId || "" };
      // 兼職與前一個職業的自選語言撞名時，空字串表示這一格還沒選，不能當成舊檔省略。
      const values = Object.fromEntries(Object.entries(entry.options.values || {})
        .filter(([id, value]) => value !== false && (value !== "" || id.startsWith("language-extra-")) && isClassFieldRelevant(id, scope) !== false));
      const lists = entry.options.lists || {};
      const next = { ...entry };
      if (Object.keys(values).length || Object.keys(lists).length) next.options = { values, lists };
      else delete next.options;
      return next;
    }) };
  }

  if (hasActionPreferences) data.__tabletopActionPreferences = actionPreferences;
  if (data[USER_CONTENT_PICKS_STATE_KEY] && window.UserContent?.getShareContentPicks) {
    const picks = window.UserContent.getShareContentPicks(data);
    if (Object.keys(picks).length) data[USER_CONTENT_PICKS_STATE_KEY] = picks;
    else delete data[USER_CONTENT_PICKS_STATE_KEY];
  }
  if (data.__inventory?.items?.some(entry => entry.storedSpell)) {
    data.__inventory.items = data.__inventory.items.map(entry => {
      if (!entry.storedSpell) return entry;
      const { used, ...storedSpell } = entry.storedSpell;
      return { ...entry, storedSpell };
    });
  }
  const entities = data.userClassEntities?.filter(entry => publicCreature(entry.templateId));
  if (entities?.length) data.userClassEntities = entities.map(({ hp, used, ...entity }) => entity);
  else delete data.userClassEntities;
  const sharedUserContent = window.UserContent?.getShareState(data);
  if (sharedUserContent) data.__userContent = sharedUserContent;
  if (data.__spellManagement) {
    delete data.__spellManagement.freeUses;
    delete data.__spellManagement.automaticPreparations;
  }
  if (data.__pactTomeSpellSelection?.cantrips?.length === 0 && data.__pactTomeSpellSelection?.rituals?.length === 0) {
    delete data.__pactTomeSpellSelection;
  }
  if (Object.keys(data.__classFeatureCantrips || {}).length === 0) {
    delete data.__classFeatureCantrips;
  }
  return data;
}

function resetOmittedShareCheckboxes(data) {
  CharacterFields.controls().forEach((input) => {
    if (input.type !== "checkbox" || !input.id || SHARE_ALWAYS_INCLUDED_IDS.has(input.id) || Object.hasOwn(data, input.id)) return;
    input.checked = false;
  });
}

// 角色檔允許較長的介紹，無論網址是否附帶頭像或日誌，分享與還原都沿用較短的上限。
function validateSharedCharacter(character) {
  validateCharacterState(character);
  for (const [id, { recommended }] of Object.entries(CHARACTER_PROFILE_LIMITS)) {
    if (Object.hasOwn(character, id) && characterProfileLength(character[id]) > recommended) {
      const label = id === "character-story" ? "背景故事與性格" : "外貌描述";
      throw new RangeError(`「${label}」超過分享上限 ${recommended} 字。`);
    }
  }
  return character;
}

async function encodeStateToHash(data) {
  const { __shareAttachments, ...character } = data;
  validateSharedCharacter(character);
  const json = JSON.stringify(data);
  assertCharacterJsonSize(json);
  const compressed = await compressJson(json);
  if (compressed && compressed.length < json.length) {
    return `#s2=${bytesToBase64Url(compressed)}`;
  }

  const bytes = new TextEncoder().encode(json);
  let binary = "";
  bytes.forEach(b => { binary += String.fromCharCode(b); });
  return `#s=${btoa(binary)}`;
}

async function parseSharedCharacterStateJson(text) {
  assertCharacterJsonSize(text);
  const snapshot = JSON.parse(text);
  if (!snapshot || !Object.hasOwn(snapshot, "__shareAttachments")) {
    return { data: validateSharedCharacter(snapshot), attachments: {} };
  }
  const { __shareAttachments: extras, ...character } = snapshot;
  if (character.__shareStateVersion !== SHARE_STATE_VERSION || !extras || typeof extras !== "object" || Array.isArray(extras)) {
    throw new TypeError("分享的附件格式不正確。");
  }
  const data = validateSharedCharacter(character);
  const attachments = {};
  if (Object.hasOwn(extras, "avatar")) {
    await window.TabletopAvatar.validateShared(extras.avatar);
    attachments.avatar = extras.avatar;
  }
  if (Object.hasOwn(extras, "journal")) {
    const book = window.AdventureJournal.validate(extras.journal);
    if (book.entries.length) attachments.journal = book;
  }
  return { data, attachments };
}

async function decodeStateFromHash() {
  if (window.ShortShare?.isHash(location.hash)) {
    try {
      return await parseSharedCharacterStateJson(await window.ShortShare.read(location.hash));
    } catch (error) {
      return { data: null, error };
    }
  }
  if (!location.hash.startsWith("#s=") && !location.hash.startsWith("#s2=")) {
    return { data: null, error: null };
  }

  try {
    let json = "";
    if (location.hash.length > Math.ceil(CHARACTER_DATA_LIMITS.bytes * 4 / 3) + 4) throw new RangeError("分享網址超過安全限制");
    if (location.hash.startsWith("#s2=")) {
      const payload = location.hash.slice(4);
      const bytes = base64UrlToBytes(payload);
      json = await decompressJson(bytes);
    } else {
      const b64 = location.hash.slice(3);
      const binary = atob(b64);
      const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
      json = new TextDecoder().decode(bytes);
    }
    return await parseSharedCharacterStateJson(json);
  } catch (e) {
    return { data: null, error: e };
  }
}
