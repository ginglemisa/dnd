"use strict";

// 作品種類、識別、欄位與容量限制。讀取舊資料與新增作品使用不同的額度。
const createUserContentKinds = ({
  format: { VERSION, isPlainObject }
}) => {
  // 內容庫的頂層種類（一次定好）：每一種都有實作（backgrounds 是自訂背景，第 8 步；之前的頁面把它當成還沒實作的種類原樣保存）。
  // items 是自訂物品（6a：奇物、魔法武器・護甲；5e 以前的頁面把它當成還沒實作的種類原樣保存）。
  // classOptions 是自訂職業選項（魔能祈喚、超魔法，4d）；creatures 是自訂生物（5c，不加 version：1b 起的頁面把它當成不認得的種類原樣保存）。
  // optionLibraries 是玩家建的選項庫（21.37，不加 version：之前的頁面把它當成不認得的種類原樣保存）；classOptions 是官方庫（魔能祈喚、超魔法）裡的自創選項。
  const KINDS = Object.freeze(["feats", "classes", "subclasses", "races", "spells", "items", "backgrounds", "classOptions", "creatures", "optionLibraries"]);
  const KIND_LABELS = Object.freeze({ feats: "專長", subclasses: "子職", races: "種族", spells: "法術", items: "物品", backgrounds: "背景", classOptions: "自創選項", creatures: "生物",
    optionLibraries: "選項庫", classes: "職業" });
  // 上限（2026-11-24 使用者定案；2026-11-25 改成內容庫層級）：名稱同時是效果名稱與跑團按鈕名稱的上限；文字上限只算說明文字（不含名稱）。
  const LIMITS = Object.freeze({
    feats: 30,
    effects: 8,
    actions: 4,
    name: 16,
    nameEn: 40,
    effectText: 2000,
    featText: 4000,
    // 不認得的欄位（JSON 長度）：每一筆作品各自一份（頂層不認得的欄位另一份）。還沒實作或不認得的種類不算在這裡。
    extra: 8000
  });
  // 整庫容量另以 UTF-8 位元組計算。classOptions 是魔能祈喚與超魔法合計，各類上限見 CLASS_OPTION_ADD_LIMITS。
  const ADD_LIMITS = Object.freeze({ feats: 30, classes: 6, subclasses: 24, races: 12, spells: 80, items: 50, backgrounds: 12, classOptions: 40, creatures: 12, optionLibraries: 8 });
  // 刪除作品的確認視窗都用這一句說明怎麼還原（自創法術的刪除視窗在 tabletop-custom-spells.js，經 UserContent 讀）。
  const DELETE_RESTORE_TEXT = "這個作品只會從這台裝置刪除。先前匯出的 JSON 檔不受影響，之後可以用「從檔案加入房規」加回來。";
  // 還沒實作的種類：每種最多幾筆、每一筆的 JSON 長度與結構上限（寬鬆，只為了不收到怪資料；實作那一種時換成正式的檢查）。
  // 頂層種類現在全部有實作（背景在第 8 步換成正式檢查），這裡只剩頂層不認得的種類用 UNKNOWN_KIND_ITEMS。
  const RAW_KIND_LIMITS = Object.freeze({});
  const RAW_ITEM_LIMITS = Object.freeze({ length: 64000, depth: 10, items: 200, text: 20000 });
  // 頂層不認得的種類（之後的版本新增的、這一版不認得的）：頂層由一般物件組成的陣列都算一種，原樣保存、不使用；
  // 每種最多 UNKNOWN_KIND_ITEMS 筆（每筆照 RAW_ITEM_LIMITS），最多 UNKNOWN_KIND_MAX 種。
  const UNKNOWN_KIND_ITEMS = 60;
  const UNKNOWN_KIND_MAX = 12;
  const RAW_KEY_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/u;
  const MAX_LEVEL = 20;
  const FEAT_ID_PATTERN = /^user-feat-[a-z0-9]{8}$/u;
  // proficiencies 是第一版的給予名額（只有 skills／expertise／tools），讀進來時併進 grants。
  // hideGrantLine：角色卡專長說明不顯示「給予：」那一行（只在不顯示時寫 true；21.11）。hideSpellLine：同樣地不顯示「給予法術：」那一行（12-02）。
  const FEAT_KEYS = new Set(["optionSet", "optionSetSeq", "state", "stateGrants", "id", "name", "nameEn", "type", "prerequisite", "repeatable", "choices", "grants", "hideGrantLine", "proficiencies", "resource", "effects", "actions", "actionSeq",
    "spells", "spellSeq", "spellAbility", "hideSpellLine"]);
  // 不認得的欄位（之後的版本新增的）原樣保存、不使用：鍵名要像識別字、不能是危險鍵，
  // 值只能是 JSON 的基本型別、陣列與一般物件，每一筆作品合計不超過 EXTRA_LIMIT 字（JSON 長度）、最深 EXTRA_MAX_DEPTH 層。
  const EXTRA_LIMIT = LIMITS.extra;
  const EXTRA_MAX_DEPTH = 10;
  const EXTRA_MAX_ITEMS = 50;
  const EXTRA_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/u;
  const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  // 跑團按鈕的序號（n）只增不減：刪掉的號碼不重用，按鈕 key「<專長 ID>-a<n>」與隱藏偏好不會因為刪掉前面的按鈕而位移。
  // actionSeq 記到目前發過的最大序號。
  const ACTION_SEQ_MAX = 999;
  // 每個專長最多一項次數資源。固定次數沿用 1～20，組合算法的加數可為 0。
  const RESOURCE_MAX_USES = 20;
  const RESOURCE_SHORT_RECOVERY = Object.freeze({ 0: "短休不恢復", 1: "短休恢復 1 次", all: "短休全部恢復" });

  const combinedUsesKinds = [["abilityFixed", "屬性調整值＋固定數字"], ["abilityTable", "屬性調整值＋等級對應的次數"]];
  const isCombinedUses = kind => kind === "abilityFixed" || kind === "abilityTable";

  // 自訂物品的作品 ID（第 6 步的內容庫 items；指定武器、護甲可以指到它，改名不受影響）。
  const USER_ITEM_ID_PATTERN = /^user-item-[a-z0-9]{8}$/u;

  const ABILITIES = Object.freeze([["str", "力量"], ["dex", "敏捷"], ["con", "體質"], ["int", "智力"], ["wis", "感知"], ["cha", "魅力"]]);
  const ABILITY_LABELS = Object.freeze(Object.fromEntries(ABILITIES));
  const ACTION_MODES = Object.freeze({ action: "動作", bonus: "附贈動作", reaction: "反應", movement: "移動" });
  const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;
  // ── 自創法術（spells）──
  // 欄位沿用跑團偏好時代的自創法術（文字上限、選項、custom-spell- 編號都不變，舊資料轉進來不會被拒），
  // 拿掉 showOnSheet、countsAsPrepared、hidden（角色的選擇，改成和內建法術一樣存在角色的法術選擇），新增職業清單 classes（至少一個）。
  const SPELL_LIMITS = Object.freeze({ spells: 80, name: 80, nameEn: LIMITS.nameEn, castingTimeText: 240, rangeText: 240, materials: 1000, durationText: 240, description: 8000 });
  const SPELL_EDIT_DESCRIPTION = SPELL_LIMITS.description;
  const SPELL_ID_PATTERN = /^custom-spell-[A-Za-z0-9_.:-]{1,80}$/u;
  const SPELL_CLASS_LABELS = Object.freeze({ bard: "吟遊詩人", cleric: "牧師", druid: "德魯伊", paladin: "聖騎士",
    ranger: "遊俠", sorcerer: "術士", warlock: "契術師", wizard: "法師" });
  const SPELL_CLASS_IDS = Object.freeze(Object.keys(SPELL_CLASS_LABELS));
  const SPELL_LEVEL_LABELS = Object.freeze(["戲法", "一環", "二環", "三環", "四環", "五環", "六環", "七環", "八環", "九環"]);
  // 學派存中文標籤（舊資料就是這樣存的），掛進法術目錄時對照成內容檔的學派 ID（塑能師等依學派的規則照常判斷）。
  const SPELL_SCHOOL_IDS = Object.freeze({ 防護: "abjuration", 咒法: "conjuration", 預言: "divination", 惑控: "enchantment",
    塑能: "evocation", 幻術: "illusion", 死靈: "necromancy", 變化: "transmutation" });
  const SPELL_OPTIONS = Object.freeze({
    schools: Object.freeze(Object.keys(SPELL_SCHOOL_IDS)),
    castingTimes: Object.freeze({ action: "動作", bonus: "附贈動作", reaction: "反應", custom: "自訂" }),
    ranges: Object.freeze({ self: "自身", touch: "觸及", "30": "30 呎", "60": "60 呎", "120": "120 呎", emanation: "發散", custom: "自訂" }),
    durations: Object.freeze({ instant: "立即", round: "1 輪", minute: "1 分鐘", tenMinutes: "10 分鐘", hour: "1 小時", eightHours: "8 小時", custom: "自訂" })
  });
  // 施法時間對照內容檔的形狀（動作頁、跑團依這個分組）；「自訂」施法時間沒有對應，當成沒有。
  const SPELL_CASTING_TIME_IDS = Object.freeze({ action: "action", bonus: "bonus-action", reaction: "reaction" });
  const SPELL_KEYS = Object.freeze(["spellId", "nameZh", "nameEn", "level", "school", "castingTime", "castingTimeText", "ritual", "rangeType", "rangeFeet",
    "rangeText", "verbal", "somatic", "material", "materials", "duration", "durationText", "concentration", "description", "classes", "resolution"]);
  // 跑團偏好時代的欄位：讀進來時直接拿掉（角色的選擇已經在轉換時搬到角色資料）。
  const SPELL_LEGACY_KEYS = Object.freeze(["version", "hidden", "showOnSheet", "countsAsPrepared"]);
  const SPELL_BOOLEAN_KEYS = Object.freeze(["ritual", "verbal", "somatic", "material", "concentration"]);
  const SPELL_SHORT_TEXT_KEYS = Object.freeze(["castingTimeText", "rangeText", "materials", "durationText"]);

  const emptyLibrary = () => ({ version: VERSION, ...Object.fromEntries(KINDS.map(kind => [kind, []])) });
  const EMPTY_LIBRARY = Object.freeze({ version: VERSION, ...Object.fromEntries(KINDS.map(kind => [kind, Object.freeze([])])) });

  // ── 自訂子職的驗證（4a；4b 加上等級表、次數資源與跑團按鈕）──
  // 一筆的形狀：
  // { id: "user-sc-<8 碼>", class（建立時決定，不能改）, name, shortName（≤4）, featureSeq（能力序號只增不減）,
  //   table?: [{ n, label（欄名 1～6 字）, kind: "number"|"die"|"dice"（由值算出、照存）, values: [{ level（1～20）, value（數字 0～99 或 "d8"／"2d6"） }] }]（最多 3 欄，稀疏、往後沿用，依等級排）,
  //   tableSeq?（欄的序號只增不減；次數資源記欄的 n）,
  //   features: [{ n, level（只能是該職業的子職能力等級）, name（空字串＝補充段落）, text（≤1000，全部合計 ≤4000）,
  //     summary?（跑團摘要 ≤120）, hints?: [{ panels, text?, group?, modeCondition?, while? 或 unless? }]（單筆可用 hint）, grants?, hideGrantLine?,
  //     resource?: { uses（normalizeSubclassResource 驗證上限規則）,
  //       recover: { short: 0|1|"all", byLevel?: [{ level（比能力等級高）, short: 0|1|"all" }]（最多 3 段，依等級排） }, label?, pool?: true（點數池）,
  //       restoreUse?（從 feature 或 class 恢復 1 次。點數池必填 cost，次數資源省略 cost） },
  //     actionSeq?（按鈕序號只增不減）, actions?: [{ n, mode, label, level（不低於能力等級）, dice?,
  //       use?: { from: "self"|"feature"|"class", n?（feature：同子職哪一項能力）, key?（class：職業資源 key）, cost?（1～99，只有點數池） } }] }] }
  // 等級表與分段恢復用陣列、不用「等級 → 值」的物件：舊版網站把不認得的欄位原樣保存時，物件的鍵只收英文字母開頭的（cloneExtra），數字鍵會讓整份被拒。
  // 補充段落沒有提示、給予、資源與按鈕。共用資源池＝別項能力的按鈕扣「擁有它的那一項」的資源（from: "feature"），資源 key 只有 <能力 ID>-r 一種。
  // 跑團按鈕也能用 { from: "spellSlot", minLevel: 1～9 }，由玩家在使用時選一個法術位。
  // 4c 加上子職介紹與選項清單（規劃 21.19）：
  //   intro?: 純文字（可以換行；不做數值填空，不算進能力說明總額；空的不存）
  //   features[].optionSet?: 一項能力最多一份，補充段落不能有；能力與選項說明各有總字數限制。
  //     單選組 { mode: "single", changeOn: "rest"|"never"|"longRest", itemSeq, items }（2～4 項，固定選 1 個，所以沒有 count）
  //     從清單選 N 項 { mode: "learn", count: 1～30 或 { column: 等級表數字欄的 n }, itemSeq, items }（2～30 項；換法固定是升級時，所以沒有 changeOn）
  //     items: [{ n（itemSeq 只增不減）, name, text（數值填空同子職說明）, grants?（只能給固定的值，不能再讓玩家選） }]
  //     選項 ID 是 <能力 ID>-o<n>；角色選的存在 __userContentPicks[能力 ID].options（照勾選先後）。
  // 成為施法者（兼職 B2，規劃稿 MULTICLASS-PLAN 決定 22）：只有本身不會施法的職業（野蠻人、戰士、武僧、盜賊）的子職能寫，
  //   spellcasting?: { progression: "third", list: 會施法的職業 ID, ability: 六項屬性 ID,
  //     cantrips: [{ level, value 0～6 }]（法術清單沒有戲法時是空陣列）, prepared: [{ level, value 1～25 }]（第一列是子職取得的等級） }
  //   每級數字只寫有變的等級、等級遞增、數字不能變少（用陣列不用物件：舊版網站原樣保存時數字鍵會讓整份被拒）。法術位不存，照兼職施法者表算。
  //   B2 以前的網站把它當成不認得的欄位原樣保存（那邊的角色不會施法），所以不加內容庫版本。
  const SUBCLASS_LIMITS = Object.freeze({ subclasses: 24, perClass: 8, features: 20, name: 16, shortName: 4, featureText: 2000, subclassText: 10000, summary: 120, hints: 8, featureSeq: 999,
    tableColumns: 3, tableLabel: 6, tableNumber: 99, tableDiceCount: 20, tableSeq: 999, actionsPerFeature: 3, actionsPerSubclass: 30, actionSeq: 999, recoverStages: 3, poolCost: 99,
    intro: 600, optionText: 1000, optionTextTotal: 12000, singleOptions: [2, 4], learnOptions: [2, 30], itemSeq: 999 });
  const SUBCLASS_ID_PATTERN = /^user-sc-[a-z0-9]{8}$/u;
  const USER_CLASS_ID_PATTERN = /^user-cl-[a-z0-9]{8}$/u;
  const CLASS_RESOURCE_KEY_PATTERN = /^(user-cl-[a-z0-9]{8})-f([1-9][0-9]{0,2})-r$/u;
  const CLASS_LIMITS = Object.freeze({ classes: 6, intro: 600, features: 40, text: 24000, featureText: 2000, spellList: 400 });
  const isUserClassId = id => typeof id === "string" && USER_CLASS_ID_PATTERN.test(id);

  // ── 自訂種族（races，規劃第 12 節、第 19 節 5a、21.23、21.24）：資料形狀與檢查 ──
  // 一筆：{ id: user-race-<8 碼>, name（≤4 字）, creatureType（≤6 字）, sizes: [中型|小型…], speed（25／30／35／40）, darkvision?（60／120）,
  //   intro?（純文字）, traitSeq, traits: [{ n, level（1／3／5）, name, text, summary?, hints?, grants?, hideGrantLine?, resource?, actionSeq?, actions? }] }。
  // 特質 ID <種族 ID>-t<n>、資源 key <特質 ID>-r、按鈕 key <特質 ID>-a<n>；序號只增不減。特質的次數只有固定 N 次或熟練加值，
  // 短休不恢復或全部恢復、長休全部恢復（21.24：不開子職的進階功能）；按鈕跟著特質的取得等級，每項最多 2 個，
  // 能扣這項或同種族另一項特質的次數。不認得的欄位原樣保存。
  const RACE_LIMITS = Object.freeze({ races: 12, name: 6, creatureType: 6, intro: 1000, traits: 8, traitText: 2000, raceText: 5000, traitSeq: 999,
    actionsPerTrait: 2, actionSeq: 999 });
  const RACE_ID_PATTERN = /^user-race-[a-z0-9]{8}$/u;
  const RACE_TRAIT_ID_PATTERN = /^(user-race-[a-z0-9]{8})-t([1-9][0-9]{0,2})$/u;
  const RACE_KEYS = Object.freeze(["id", "name", "nameEn", "creatureType", "sizes", "speed", "darkvision", "originFeatChoice", "intro", "traitSeq", "traits"]);
  const RACE_TRAIT_KEYS = Object.freeze(["modeCondition", "optionSet", "optionSetSeq", "state", "stateGrants", "n", "level", "name", "text", "summary", "hint", "hints", "grants", "hideGrantLine", "resource", "actionSeq", "actions",
    "spells", "spellSeq", "spellAbility", "hideSpellLine"]);
  const RACE_TRAIT_LEVELS = Object.freeze([1, 3, 5]);
  const RACE_SIZES = Object.freeze(["中型", "小型"]);
  const RACE_SPEEDS = Object.freeze([25, 30, 35, 40]);
  const RACE_DARKVISION = Object.freeze([0, 60, 120]);
  const RACE_SHORT_RECOVERY = Object.freeze({ 0: "短休不恢復", all: "短休全部恢復" });
  const isUserRaceId = value => typeof value === "string" && RACE_ID_PATTERN.test(value);

  // ── 自訂背景（backgrounds，規劃第 19 節第 8 步、21.35）：資料形狀與檢查 ──
  // 一筆：{ id: user-bg-<8 碼>, name（結尾的編號「(2)」不算）, intro?（純文字；舊資料轉換來的最多 2000）,
  //   abilities?: [3 個不重複的屬性 ID], feat?: { id: 起源專長 ID（內建專長名稱或 user-feat-…）, spellList?: cleric|druid|wizard（魔法學徒的預設法術列表）},
  //   skills: [2 個不重複的技能], tool?: 一項工具，或兩項不同工具的陣列, grants?: { languages?, languageNames? }（寫法同種族特質）,
  //   equipmentA（裝備 (A) 的文字；舊資料可以是空的、最多 500） }。
  // 一項工具：{ fixed: 內建工具 } | { chooseFrom: artisan|instrument|gaming } | { name: 自填名稱 }。只有一項時存成物件，和第 11 版以前相同。
  // abilities、feat、tool 省略代表作者不提供。feat 有寫但查不到代表作品暫缺，兩者的提醒不同。
  // 裝備 (B) 固定 50 金幣，不存。形狀和內建背景（backgroundRules）一樣，attach() 掛成 backgroundRules[作品 ID]；起源專長找不到時作品照留（21.35 #9）。
  // 角色選的（屬性加值怎麼分、專長裡的玩家選、工具類別選哪一種、拿哪一組裝備）照內建背景存在角色資料。不認得的欄位原樣保存。
  const BACKGROUND_LIMITS = Object.freeze({ backgrounds: 12, name: 6, intro: 1200, legacyIntro: 2000, equipmentA: 300, legacyEquipmentA: 500, tools: 2, toolName: 12 });
  const BACKGROUND_ID_PATTERN = /^user-bg-[a-z0-9]{8}$/u;
  const BACKGROUND_KEYS = Object.freeze(["id", "name", "nameEn", "intro", "abilities", "feat", "skills", "tool", "grants", "equipmentA"]);
  const BACKGROUND_GRANT_KEYS = Object.freeze(["languages", "languageNames"]);
  const BACKGROUND_TOOL_GROUPS = Object.freeze(["artisan", "instrument", "gaming"]);
  const BACKGROUND_SPELL_LISTS = Object.freeze({ cleric: "牧師", druid: "德魯伊", wizard: "法師" });
  const BACKGROUND_GOLD_B = 50;
  const isUserBackgroundId = value => typeof value === "string" && BACKGROUND_ID_PATTERN.test(value);

  // ── 自訂職業選項（classOptions，規劃第 19 節 4d、21.20）：掛在內建清單最後的魔能祈喚、超魔法 ──
  // 一筆 = 一個作品：{ id: user-co-<8 碼>, kind: invocation|metamagic, name, text,
  //   魔能祈喚另有 prereq?: { level?, invocation?（內建名稱或 user-co-…） }、spell?: { id, use: at-will|once }、summary?、hints?、grants?（只收固定值）、
  //   hideGrantLine?、actionSeq?、actions?: [{ n, mode, label, dice? }]（最多 3 個，不扣資源）；
  //   超魔法另有 cost（1～99 術法點，必填）、dice?（使用時擲）}。kind 決定職業（建立後無法變更），不另存職業。
  // 角色勾的存在 __userClassOptions：{ invocations?: [作品 ID…], metamagic?: [作品 ID…] }（照勾選先後），職業頁的勾選框只是鏡像。
  const CLASS_OPTION_LIMITS = Object.freeze({ options: 40, text: 1500, editText: 1500, actions: 3, actionSeq: 999, cost: SUBCLASS_LIMITS.poolCost });
  const CLASS_OPTION_ADD_LIMITS = Object.freeze({ invocation: 30, metamagic: 10 });
  const CLASS_OPTION_ID_PATTERN = /^user-co-[a-z0-9]{8}$/u;
  // 種類 → 職業、名稱、角色欄位的清單、可以選的最低職業等級（超魔法同內建，術士 2 級起）。
  const CLASS_OPTION_KINDS = Object.freeze({
    invocation: Object.freeze({ classId: "warlock", label: "魔能祈喚", list: "invocations", minLevel: 1 }),
    metamagic: Object.freeze({ classId: "sorcerer", label: "超魔法", list: "metamagic", minLevel: 2 })
  });
  const CLASS_OPTION_LISTS = Object.freeze({ invocations: "invocation", metamagic: "metamagic" });
  const CLASS_OPTION_KEYS = Object.freeze(["stateGrants", "id", "kind", "name", "nameEn", "text", "prereq", "spell", "hideSpellLine", "summary", "hint", "hints", "grants", "hideGrantLine", "actionSeq", "actions", "cost", "dice", "resolution"]);
  // 只有魔能祈喚、只有超魔法才有的欄位（寫了另一種的欄位整份拒絕，不當成不認得的欄位收下）。
  const INVOCATION_ONLY_KEYS = Object.freeze(["stateGrants", "prereq", "spell", "hideSpellLine", "summary", "hint", "hints", "grants", "hideGrantLine", "actionSeq", "actions"]);
  const METAMAGIC_ONLY_KEYS = Object.freeze(["cost", "dice", "resolution"]);
  const CLASS_OPTION_SPELL_USES = Object.freeze({ "at-will": "隨意施放", once: "每次長休後可免費施放 1 次", resource: "消耗指定資源" });
  // 給予法術的法術 ID：內建法術（小寫英數與 -）或自創法術（custom-spell-…）。
  const CLASS_OPTION_SPELL_ID_PATTERN = /^(?:[a-z0-9][a-z0-9-]{0,79}|custom-spell-[A-Za-z0-9_.:-]{1,80})$/u;
  // ── 給予法術（5b，規劃 21.27）：自訂專長（整個專長）、自訂子職能力、自訂種族特質與內容檔專長共用 ──
  // 一列一個法術：{ n, level?, spell（指定的法術 ID）或 pick（玩家選：{ ring, classes?, schools?, ritual? }）, use }；
  // n 只增不減（spellSeq 是用過的最大號），來源識別碼「<作品／能力／特質 ID>-s<n>」寫進角色法術清單與免費次數，刪列不位移。
  // level：角色（專長、種族）或職業（子職）達到這個等級才給；省略是取得專長、能力、特質時就給。
  // spellAbility：施法屬性，一個專長／能力／特質一份，套用到那一處全部的法術：sheet 角色卡的施法屬性、fixed 固定、choose 讓玩家選。
  // shortRest／shortRestProficiency（12-02）：免費次數短休或長休都恢復（同網站其他短休恢復的資源；spell-sources.js 寫 freeUsesRecover: "short"）。
  // 下拉照這個順序：長休的兩種後面接短休的兩種。
  const GRANTED_SPELL_USES = Object.freeze({ prepared: "始終準備（用法術位施放）", longRest: "每次長休後可免費施放 1 次（也能用法術位）",
    proficiency: "每長休免費「熟練加值」次（也能用法術位）", shortRest: "每次短休或長休後可免費施放 1 次（也能用法術位）",
    shortRestProficiency: "每短休或長休免費「熟練加值」次（也能用法術位）", atWill: "隨意施放（不耗法術位）", resource: "消耗指定資源" });
  // 簡短的寫法（說明裡「給予法術」那一行）。
  const GRANTED_SPELL_USE_SHORT = Object.freeze({ prepared: "始終準備", longRest: "每次長休後可免費施放 1 次，也能用法術位", proficiency: "每長休免費熟練加值次，也能用法術位",
    shortRest: "每次短休或長休後可免費施放 1 次，也能用法術位", shortRestProficiency: "每短休或長休免費熟練加值次，也能用法術位", atWill: "隨意施放" });
  const GRANTED_SPELL_MAX = Object.freeze({ feat: 5, race: 4, class: 10, subclass: 10, conditionalFeature: 24, option: 3 });
  const GRANTED_SPELL_SEQ_MAX = 999;
  const GRANTED_SPELL_ROW_KEYS = Object.freeze(["modeCondition", "n", "level", "spell", "pick", "use", "resourceKey", "resourceCost", "allowSlots"]);
  const grantUsesSlotsByDefault = use => !["atWill", "at-will", "resource"].includes(use);
  const SPELL_RESOURCE_KEY = /^(?:[a-z0-9][a-z0-9-]{0,79}|[ft]:[1-9][0-9]{0,2}|personal:[A-Za-z0-9][A-Za-z0-9_.:-]{0,79})$/u;
  const SPELL_PICK_KEYS = Object.freeze(["ring", "classes", "schools", "ritual"]);
  const SPELL_ABILITY_KINDS = Object.freeze({ sheet: "角色卡的施法屬性", choose: "讓玩家選", fixed: "固定" });
  const SPELL_ABILITY_DEFAULT_CHOICES = Object.freeze(["int", "wis", "cha"]);
  // 玩家選的格子（__userContentPicks、專長列下拉的組）：spell<n> 是第 n 列選的法術，spellAbility 是選的施法屬性；各 1 格。
  const SPELL_PICK_GROUP_PATTERN = /^spell[1-9][0-9]{0,2}$/u;
  const SPELL_ABILITY_PICK_KEY = "spellAbility";

  // ── 選項庫（optionLibraries，規劃第 19 節選項庫、21.37）：玩家自己建的選項清單，掛在職業、子職、專長或種族上 ──
  // 一筆 = 一個庫：{ id: user-ol-<8 碼>, name, shortName（1～2 字，頁籤上的字）, intro?（純文字、可換行）,
  //   attach: { kind: class|subclass|feat|race|multiclass, id? }（multiclass 是兼職，格式先留、這一版不出現；之後新增的種類舊頁面「庫保留、不出現」）,
  //   picks（能選幾個）：掛專長是 1～30 的數字，其他是 [{ level, value }]（只寫有變的等級，往後沿用；第一列以前不能選）,
  //   table?、tableSeq?（額外的等級欄，格式照子職等級表，最多 3 欄；專長沒有）,
  //   resource?（庫自己的次數資源，格式照子職能力的 resource，另加 recover.long: 0＝長休也不恢復；label 必填）,
  //   spend?（選項的「使用」與按鈕扣哪個資源）：{ from: "library" } 庫自己的｜{ from: "class", key } 職業資源（照子職按鈕開放的清單）｜
  //     { from: "feature", n } 掛的自訂子職第 n 項能力的資源,
  //   panels?: ["spells"]（跑團的庫區塊也放在法術頁）, optionSeq, options }
  // 一個選項：{ n, name（同庫不重名）, text, summary?, hints?, grants?（只收固定值）, hideGrantLine?, spells?、spellSeq?、spellAbility?,
  //   prereq?: { level?, option?（同庫另一個選項的 n） }, use?: { cost?（1～99）, dice? }（庫區塊卡片上的「使用」）,
  //   actionSeq?, actions?: [{ n, mode, label, dice?, cost? }]（動作分頁的按鈕，最多 3 個）, repeatable?: true, repeatNote?: { label（1～8 字） } }
  // 選項 ID 是 <庫 ID>-o<n>；可以重複選的第 2 次起是 <選項 ID>@<k>（選取 ID）。角色勾的存在 __userClassOptions.libraries[庫 ID]（照勾選先後），
  // 每一次的玩家選（給予法術、備註 note）存在 __userContentPicks[選取 ID]。物件鍵只用英文（舊版頁面把不認得的種類原樣保存）。
  const OPTION_LIBRARY_LIMITS = Object.freeze({ libraries: 8, options: 40, name: 16, shortName: 2, intro: 600, text: 1000, textTotal: 12000, summary: 120,
    picksRows: 20, picksMax: 30, actions: 3, cost: SUBCLASS_LIMITS.poolCost, spells: GRANTED_SPELL_MAX.option, note: 20, noteLabel: 8, optionSeq: 999, actionSeq: 999, attachId: 80, resourceLabel: 6,
    // 整個庫的合計（21.37 方案 E，容量）：跑團按鈕 20 個、給予法術 20 列。只擋新增（編輯視窗）；讀檔不擋，超過的舊資料照常讀得懂、可以編輯與刪除。
    libraryActions: 20, librarySpellRows: 20 });
  const OPTION_LIBRARY_ID_PATTERN = /^user-ol-[a-z0-9]{8}$/u;
  // 選項 ID、選取 ID（第 2 次起接 @k）。
  const LIBRARY_OPTION_ID_PATTERN = /^(user-ol-[a-z0-9]{8})-o([1-9][0-9]{0,2})$/u;
  const LIBRARY_PICK_ID_PATTERN = /^(user-ol-[a-z0-9]{8})-o([1-9][0-9]{0,2})(?:@([2-9]|[1-2][0-9]|30))?$/u;
  const OPTION_LIBRARY_ATTACH_KINDS = Object.freeze(["class", "subclass", "feat", "race", "multiclass"]);
  const OPTION_LIBRARY_ATTACH_LABELS = Object.freeze({ class: "職業", subclass: "子職", feat: "專長", race: "種族" });
  const OPTION_LIBRARY_KEYS = Object.freeze(["id", "name", "nameEn", "shortName", "intro", "attach", "picks", "table", "tableSeq", "resource", "spend", "panels", "optionSeq", "options"]);
  const LIBRARY_OPTION_KEYS = Object.freeze(["stateGrants", "n", "name", "text", "summary", "hint", "hints", "grants", "hideGrantLine", "spells", "spellSeq", "spellAbility", "hideSpellLine", "prereq", "use",
    "actionSeq", "actions", "repeatable", "repeatNote"]);
  const isOptionLibraryId = value => typeof value === "string" && OPTION_LIBRARY_ID_PATTERN.test(value);
  // 官方庫的名稱（玩家的庫不能同名）。
  const OFFICIAL_LIBRARY_NAMES = Object.freeze(["魔能祈喚", "超魔法"]);

  // 頂層由一般物件組成的陣列：還沒實作或不認得的種類（空陣列也算）。
  const isKindList = value => Array.isArray(value) && value.every(isPlainObject);
  const rawKindLimit = kind => RAW_KIND_LIMITS[kind] ?? UNKNOWN_KIND_ITEMS;

  // 整理過的內容庫裡的種類：KINDS，再接頂層不認得的種類（頂層由一般物件組成的陣列）。
  const libraryKinds = library => [...KINDS,
    ...Object.keys(library || {}).filter(key => key !== "version" && !KINDS.includes(key) && isKindList(library[key]))];
  // 種類的名稱；不認得的種類寫「其他（鍵名）」。
  const kindLabel = kind => Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : `其他（${kind}）`;
  // 頂層除了 version 與各種類以外的欄位（之後的版本新增的、這一版不認得的）。
  const topLevelExtrasOf = library => {
    const kinds = libraryKinds(library);
    return Object.fromEntries(Object.entries(library).filter(([key]) => key !== "version" && !kinds.includes(key)));
  };
  const hasContent = library => libraryKinds(library).some(kind => library[kind]?.length) || Object.keys(topLevelExtrasOf(library)).length > 0;

  // 還沒實作的種類，一筆的編號：id 或 spellId（自創法術沿用 custom-spell-）；都沒有時是空字串。
  const rawItemId = item => typeof item?.id === "string" ? item.id : typeof item?.spellId === "string" ? item.spellId : "";
  const itemId = (kind, item) => kind === "feats" ? item.id : kind === "spells" ? item.spellId : rawItemId(item);
  const itemName = (kind, item) => kind === "spells" && typeof item?.nameZh === "string" && item.nameZh ? item.nameZh
    : typeof item?.name === "string" && item.name ? item.name : itemId(kind, item) || kindLabel(kind);
  // 這一版有正式實作（驗證、合併、總覽可編輯）的種類；其他種類原樣保存。
  const IMPLEMENTED_KINDS = KINDS;

  // 數量上限（21.36）：只在這一種真的多了作品時檢查（同內容略過的不算，已經超過新上限的內容庫照樣能加入重複的檔案）。
  // mode：add（預設：從 JSON 檔加入）照新上限 ADD_LIMITS；file（沒有 __userContent 的舊版檔案匯入）可以到新上限或檔案裡這一種的數量
  // （取大的；以前匯出的檔案單獨一定匯得回來）；keep（本機搬家：把這台裝置原有的資料搬進內容庫）照讀檔的舊上限。
  const READ_COUNT_LIMITS = () => ({ feats: LIMITS.feats, subclasses: SUBCLASS_LIMITS.subclasses, races: RACE_LIMITS.races, spells: SPELL_LIMITS.spells,
    items: ITEM_LIMITS.items, backgrounds: BACKGROUND_LIMITS.backgrounds, classOptions: CLASS_OPTION_LIMITS.options, creatures: CREATURE_LIMITS.creatures,
    optionLibraries: OPTION_LIBRARY_LIMITS.libraries, classes: CLASS_LIMITS.classes });

  /** 子職能力的 ID（由作品 ID 與只增不減的序號推出，不另存）。 */
  const subclassFeatureId = (subclass, feature) => `${subclass.id}-f${feature.n}`;
  const SUBCLASS_FEATURE_ID_PATTERN = /^(user-sc-[a-z0-9]{8})-f([1-9][0-9]{0,2})$/u;
  const USER_CLASS_FEATURE_ID_PATTERN = /^(user-cl-[a-z0-9]{8})-f([1-9][0-9]{0,2})$/u;
  const USER_CLASS_OPTION_ID_PATTERN = /^user-cl-[a-z0-9]{8}-f[1-9][0-9]{0,2}-o[1-9][0-9]{0,2}$/u;
  const isClassPickSource = id => USER_CLASS_FEATURE_ID_PATTERN.test(id) || USER_CLASS_OPTION_ID_PATTERN.test(id);

  /** 角色選的子職值是不是自訂子職的格式（user-sc-…；不管內容庫有沒有）。 */
  const isUserSubclassId = value => typeof value === "string" && SUBCLASS_ID_PATTERN.test(value);

  const isUserClassOptionId = value => typeof value === "string" && CLASS_OPTION_ID_PATTERN.test(value);

  const isUserSpellId = id => typeof id === "string" && id.startsWith("custom-spell-");

  // ── 自訂生物（creatures，規劃第 19 節 5c、21.29）：沿用怪物資料庫的新格式與資料卡產生器（bestiary.js），存在內容庫 ──
  // 作品 ID user-creature- 加 8 碼。內容庫裡的形狀和怪物資料的 YAML 幾乎一樣，差別：
  // - 技能存成陣列 [{ skill, bonus }]（舊版頁面原樣保存不認得的種類時，物件的鍵只收英文；SRD 的 { 察覺: 4 } 會讓舊版頁面拒絕整份內容庫）；
  // - HP 存 { dice } 或 { value }；簡稱 self 選填（預設＝名稱）；條目編號 e1、e2…（entrySeq 記最大號，只增不減）。
  // 畫資料卡前由 toCreatureCard() 轉成怪物資料的形狀（只帶認得的欄位，user: true），經 BestiaryCatalog.setUserCreatures() 掛上：
  // 怪物資料查詢視窗、資料卡、{生物名稱}、異獸夥伴都經 BestiaryCatalog 讀。玩家文字只代入數值與生物連結。
  const CREATURE_LIMITS = Object.freeze({ creatures: 12, name: 12, self: 8, nameEn: LIMITS.nameEn, intro: 400, entryName: 12, text: 800, note: 400, target: 40, until: 30,
    trigger: 100, response: 200, lairText: 300, lairItems: 3, lairItemText: 200, total: 8000, skills: 6, senses: 4, languages: 8, damageParts: 3,
    multiParts: 3, multiCount: 5, entrySeq: 999, legendaryUses: 5, legendaryLair: 6 });

  const CREATURE_ID_PATTERN = /^user-creature-[a-z0-9]{8}$/u;
  const CREATURE_ENTRY_ID_PATTERN = /^e([1-9][0-9]{0,2})$/u;

  const isUserCreatureId = value => typeof value === "string" && CREATURE_ID_PATTERN.test(value);

  // ── 自訂物品（items，規劃第 19 節 6a、第 22 節、21.32）：入口只在「自創房規資料庫」總覽，取得在物品欄「自訂物品 → 從資料庫選」 ──
  // 作品 ID user-item- 加 8 碼。四種：
  // - wondrous（奇物）：use（worn 穿戴／held 手持／carried 攜帶）、weight?（每件磅數）；
  // - base（魔法武器・護甲）：base（內建武器、護甲或盾牌的品名，不收彈藥）、damageType?（只有武器：傷害類型 ID，骰子與屬性照基本款）；
  // - weapon（新武器，6b）：weapon { category, kind, damage: { dice, type }, properties（寫法同 weapons.yaml，最多 4 種）, mastery?, weight? }；
  // - armor（新護甲，6b）：armor { category: light|medium|heavy|shield|special, ac（11～18，盾牌沒有，固定 +2）, dex（只有 special：full／max2／none）,
  //   strength?（13／15）, stealthDisadvantage?: true, weight? }。全部欄位只收內建裝備出現過的值（規劃 21.32 第 4、5 項）。
  // 共通：name（結尾的「(2)」不算）、rarity（魔法物品的稀有度鍵）、text?（數值填空）、attunement?: true、
  // grants?（固定效果：ITEM_GRANT_KEYS）、hideGrantLine?、summary?／hints?（跑團提示）、
  // effects?（第 7c 步 B 層的數值加值，形狀照魔法物品 schema 的 effects，由 getActiveMagicEffects() 算）：
  //   武器專屬：attack、damage（1～10，damage 也可選單骰，只加這一把）。ac（1～10）各類皆可設定；acCondition（"unarmored"）只適用武器與奇物。
  //   unarmoredAc（11～20，沒穿護甲時的基礎 AC＋敏捷）適用武器、盾牌、奇物；以下各類皆可設定：saves（全部豁免）、
  //   checks（所有屬性檢定，也加先攻）或 skills（{ 技能: 加值 }，加值都一樣）、initiative、speed（5～60，5 的倍數）、hitPoints: { perLevel: 1～5 }、
  //   abilities（一項屬性：{ set: 11～30 } 或 { bonus: 1～10, max: 11～30 }）。
  //   所有種類：spellAttack、spellSaveDc、spellDamage、spellHealing（各 1～10，spellHealing 也可選單骰）。不認得的鍵原樣保存。
  // 掛上時經 toItemRule() 轉成魔法物品規則交給 MagicItemCatalog.setUserItems()：名稱是「名稱(自訂)」（裝備欄位的值），
  // 物品欄那一筆是 { magic: { id }, itemId?: 基本款 }；不改數字的效果由這裡的效果來源 item 交給 getActiveEffectSources()。
  const ITEM_LIMITS = Object.freeze({ items: 50, text: 3000, weight: 999 });
  const ITEM_ID_PATTERN = USER_ITEM_ID_PATTERN;
  const ITEM_KINDS = Object.freeze({ wondrous: "奇物", base: "魔法武器・護甲", weapon: "新武器", armor: "新護甲" });

  const isUserItemId = id => typeof id === "string" && ITEM_ID_PATTERN.test(id);

  // 這一版能新增、編輯的種類（一律列出）；其他種類（還沒實作、不認得的）只在內容庫有資料時列出名稱，原樣保留。
  const EDITABLE_KINDS = IMPLEMENTED_KINDS;
  // 各類的上限與「＋新增」按鈕文字。
  const KIND_LIMITS = ADD_LIMITS;

  const KIND_ADD_LABELS = Object.freeze({ feats: "＋新增自創專長", classes: "＋新增自創職業", subclasses: "＋新增自創子職", races: "＋新增自創種族", spells: "＋新增自創法術", items: "＋新增自創物品",
    backgrounds: "＋新增自創背景", creatures: "＋新增自創生物" });
  const KIND_EMPTY_TEXT = Object.freeze({ feats: "還沒有自創專長。", subclasses: "還沒有自創子職。", races: "還沒有自創種族。", spells: "還沒有自創法術。", items: "還沒有自創物品。",
    backgrounds: "還沒有自創背景。", classOptions: "還沒有自創魔能祈喚或超魔法。", creatures: "還沒有自創生物。" });
  const KIND_LIMIT_NOUNS = Object.freeze({ feats: "自創專長", classes: "自創職業", subclasses: "自創子職", races: "自創種族", spells: "自創法術", items: "自創物品", backgrounds: "自創背景",
    classOptions: "自創職業選項", creatures: "自創生物" });
  const KIND_NEW_CHOICES = Object.freeze({ feats: "new", classes: "newClass", subclasses: "newSubclass", races: "newRace", spells: "newSpell", items: "newItem", backgrounds: "newBackground",
    creatures: "newCreature" });
  // 總覽用 classOptions 顯示合併後的「選項庫」一組，其他不認得的種類接在最後。
  const OVERVIEW_KINDS = Object.freeze(["races", "backgrounds", "classes", "subclasses", "classOptions", "feats", "spells", "items", "creatures"]);

  const KIND_COUNT_UNITS = Object.freeze({ creatures: "隻", items: "件" });
  // 職業選項一組有兩個「＋新增」（魔能祈喚、超魔法）。
  const CLASS_OPTION_ADD_BUTTONS = Object.freeze([["invocation", "＋新增魔能祈喚"], ["metamagic", "＋新增超魔法"]]);

  return Object.freeze({
    KINDS, KIND_LABELS, LIMITS, ADD_LIMITS, DELETE_RESTORE_TEXT, RAW_ITEM_LIMITS, UNKNOWN_KIND_MAX,
    RAW_KEY_PATTERN, MAX_LEVEL, FEAT_ID_PATTERN, FEAT_KEYS, EXTRA_LIMIT, EXTRA_MAX_DEPTH, EXTRA_MAX_ITEMS,
    EXTRA_KEY_PATTERN, DANGEROUS_KEYS, ACTION_SEQ_MAX, RESOURCE_MAX_USES, RESOURCE_SHORT_RECOVERY,
    combinedUsesKinds, isCombinedUses, USER_ITEM_ID_PATTERN, ABILITIES, ABILITY_LABELS, ACTION_MODES,
    CONTROL_CHARS, SPELL_LIMITS, SPELL_EDIT_DESCRIPTION, SPELL_ID_PATTERN, SPELL_CLASS_LABELS, SPELL_CLASS_IDS,
    SPELL_LEVEL_LABELS, SPELL_SCHOOL_IDS, SPELL_OPTIONS, SPELL_CASTING_TIME_IDS, SPELL_KEYS, SPELL_LEGACY_KEYS,
    SPELL_BOOLEAN_KEYS, SPELL_SHORT_TEXT_KEYS, emptyLibrary, EMPTY_LIBRARY, SUBCLASS_LIMITS, SUBCLASS_ID_PATTERN,
    CLASS_RESOURCE_KEY_PATTERN, CLASS_LIMITS, isUserClassId, RACE_LIMITS, RACE_TRAIT_ID_PATTERN, RACE_KEYS,
    RACE_TRAIT_KEYS, RACE_TRAIT_LEVELS, RACE_SIZES, RACE_SPEEDS, RACE_DARKVISION, RACE_SHORT_RECOVERY,
    isUserRaceId, BACKGROUND_LIMITS, BACKGROUND_KEYS, BACKGROUND_GRANT_KEYS, BACKGROUND_TOOL_GROUPS, BACKGROUND_SPELL_LISTS,
    BACKGROUND_GOLD_B, isUserBackgroundId, CLASS_OPTION_LIMITS, CLASS_OPTION_ADD_LIMITS, CLASS_OPTION_ID_PATTERN,
    CLASS_OPTION_KINDS, CLASS_OPTION_LISTS, CLASS_OPTION_KEYS, INVOCATION_ONLY_KEYS, METAMAGIC_ONLY_KEYS,
    CLASS_OPTION_SPELL_USES, CLASS_OPTION_SPELL_ID_PATTERN, GRANTED_SPELL_USES, GRANTED_SPELL_USE_SHORT,
    GRANTED_SPELL_MAX, GRANTED_SPELL_SEQ_MAX, GRANTED_SPELL_ROW_KEYS, grantUsesSlotsByDefault, SPELL_RESOURCE_KEY,
    SPELL_PICK_KEYS, SPELL_ABILITY_KINDS, SPELL_ABILITY_DEFAULT_CHOICES, SPELL_PICK_GROUP_PATTERN,
    SPELL_ABILITY_PICK_KEY, OPTION_LIBRARY_LIMITS, LIBRARY_OPTION_ID_PATTERN, LIBRARY_PICK_ID_PATTERN,
    OPTION_LIBRARY_ATTACH_KINDS, OPTION_LIBRARY_ATTACH_LABELS, OPTION_LIBRARY_KEYS, LIBRARY_OPTION_KEYS,
    isOptionLibraryId, OFFICIAL_LIBRARY_NAMES, isKindList, rawKindLimit, libraryKinds, kindLabel, topLevelExtrasOf,
    hasContent, rawItemId, itemId, itemName, IMPLEMENTED_KINDS, READ_COUNT_LIMITS, subclassFeatureId,
    SUBCLASS_FEATURE_ID_PATTERN, USER_CLASS_FEATURE_ID_PATTERN, USER_CLASS_OPTION_ID_PATTERN, isClassPickSource,
    isUserSubclassId, isUserClassOptionId, isUserSpellId, CREATURE_LIMITS, CREATURE_ID_PATTERN,
    CREATURE_ENTRY_ID_PATTERN, isUserCreatureId, ITEM_LIMITS, ITEM_KINDS, isUserItemId, EDITABLE_KINDS,
    KIND_LIMITS, KIND_ADD_LABELS, KIND_EMPTY_TEXT, KIND_LIMIT_NOUNS, KIND_NEW_CHOICES, OVERVIEW_KINDS,
    KIND_COUNT_UNITS, CLASS_OPTION_ADD_BUTTONS
  });
};
