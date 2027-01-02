(function attachCharacterRules(globalScope) {
  const ABILITY_MODIFIER_TOKENS = Object.freeze({
    strModifier: "str", dexModifier: "dex", conModifier: "con", intModifier: "int", wisModifier: "wis", chaModifier: "cha"
  });

  // 背景規則：background-content.generated.js 由 content/srd/backgrounds 產生 backgroundRules（屬性、專長、技能、工具、裝備）。
  // 自創背景（user-bg-…）由 user-content.js 掛成同樣的結構（source: "user"）；沒有選擇或不認得的背景回傳 null。
  function getBackgroundRules(background) {
    const rules = typeof backgroundRules === "undefined" ? null : backgroundRules;
    return rules && Object.hasOwn(rules, background) ? rules[background] : null;
  }

  /** 背景提供的工具，依作者順序排成陣列。每項是 { fixed }、{ chooseFrom } 或 { name }（自填名稱），沒有時是空陣列。 */
  function getBackgroundTools(background) {
    const tool = getBackgroundRules(background)?.tool;
    return tool ? [].concat(tool) : [];
  }

  /** 全部背景的規則，內建背景依角色卡選單順序排列。 */
  function getAllBackgroundRules() {
    return typeof backgroundRules === "undefined" ? {} : backgroundRules;
  }

  /** 背景的顯示文字（backgroundText：屬性、專長、技能提示框 HTML、工具、裝備 A／B、描述）；自創背景的背景頁由 user-content.js 用 DOM 組。 */
  function getBackgroundText(background) {
    const text = typeof backgroundText === "undefined" ? null : backgroundText;
    if (!text || !Object.hasOwn(text, background)) return null;
    const entry = text[background];
    if (typeof privateFeatText === "undefined") return entry;
    const rules = getBackgroundRules(background);
    const id = rules?.feat?.id;
    // 背景專長可能附帶職業法表。快速創角的取得名稱仍用原值。
    if (id && rules.source !== "user" && Object.hasOwn(privateFeatText, id)) {
      return { ...entry, draftFeat: entry.feat, feat: getFeatName(id) + entry.feat.slice(id.length) };
    }
    return entry;
  }

  // 內容來源標籤：內容檔（背景、專長等）source 為 extended（本站另外撰寫）標「擴充」；srd 不加標籤。
  // 玩家自己寫的內容（user-content.js 的作品 user；custom 是第 8 步以前的自訂背景，留著不影響）標「自創」，但只在三處出現（規劃 21.24）：
  // 下拉選單的最後一組（原生 <optgroup>，組名 getUserContentGroupLabel()，選項本身只寫名稱）、分享頁（名稱後加「(自創)」）
  // 與「自訂內容」總覽。種族頁、職業頁、卡片、法術清單、跑團與 PDF 都只寫名稱。
  const CONTENT_SOURCE_LABELS = Object.freeze({ extended: "擴充", custom: "自創", user: "自創" });
  const USER_CONTENT_SOURCES = new Set(["custom", "user"]);
  const USER_CONTENT_GROUP_NOUNS = Object.freeze({
    class: "職業", feat: "專長", subclass: "子職", spell: "法術", race: "種族", background: "背景", invocation: "魔能祈喚", metamagic: "超魔法",
    weapon: "武器", shield: "盾牌", item: "物品", armor: "護甲"
  });
  // 分享頁（sheet-init.js 在掛上內容庫之前設好 SHARE_MODE）才把「自創」寫在名稱後。
  const showsUserContentTag = () => globalScope.SHARE_MODE === true;

  /** 背景來源：內建背景為內容檔的 source（srd／extended／private），自創背景為 user；沒有選擇或不認得時為空字串。讀取來源只經過這裡。 */
  function getBackgroundSource(background) {
    return getBackgroundRules(background)?.source || "";
  }

  /** 內容來源的顯示標籤（例如「擴充」，不含括號）；沒有標籤時為空字串。建置產生選單與說明文字時也讀這裡，標籤字樣只在這裡決定。 */
  function getContentSourceLabel(source) {
    return CONTENT_SOURCE_LABELS[source] || "";
  }

  /** 內容來源的說明（extended 為「「擴充」為本站以 SRD 為基底另行編寫。」）；其他來源為空字串。建置產生專長說明時也讀這裡。 */
  function getContentSourceNotice(source) {
    return source === "extended" ? `「${getContentSourceLabel(source)}」為本站以 SRD 為基底另行編寫。` : "";
  }

  /**
   * 名稱加上類別與來源標籤，例如「醫療兵(起源・擴充)」「耕者(擴充)」「警覺(起源)」；沒有標籤時只有名稱。
   * tags 是放在來源標籤前的其他標籤（例如專長類別）。選單、背景頁與快速創角的標籤寫法都由這裡產生（半形括號、以「・」連接）。
   */
  function formatContentSourceName(name, source, tags = []) {
    const sourceLabel = USER_CONTENT_SOURCES.has(source) && !showsUserContentTag() ? "" : getContentSourceLabel(source);
    const labels = [...tags, sourceLabel].filter(Boolean);
    return labels.length ? `${name}(${labels.join("・")})` : String(name);
  }

  /** 自創作品在畫面上的名稱：一般頁面只有名稱，分享頁是「名稱(自創)」（PDF 一律只寫名稱，不經這裡）。 */
  function formatUserContentName(name) {
    return formatContentSourceName(name, "user");
  }

  /** 下拉選單裡自創作品那一組的組名，例如「自創種族」；kind 是 feat、subclass、spell、race、background、invocation、metamagic。 */
  function getUserContentGroupLabel(kind) {
    return `${CONTENT_SOURCE_LABELS.user}${USER_CONTENT_GROUP_NOUNS[kind] || ""}`;
  }

  // 專長規則：feat-content.generated.js 由 content/srd/feats 產生 featRules（類別、來源、可否重複、先決條件、跑團動作）；
  // 專長 ID 即存檔的專長值。不認得的專長回傳 null。
  function getFeatRules(feat) {
    const rules = typeof featRules === "undefined" ? null : featRules;
    return rules && Object.hasOwn(rules, feat) ? rules[feat] : null;
  }

  /** 專長的顯示文字（featText：選單文字、說明 HTML、純文字說明、PDF 專長欄各行、跑團動作說明）。 */
  function getFeatText(feat) {
    if (typeof privateFeatText !== "undefined" && Object.hasOwn(privateFeatText, feat)) return privateFeatText[feat];
    const text = typeof featText === "undefined" ? null : featText;
    return text && Object.hasOwn(text, feat) ? text[feat] : null;
  }

  /** 專長顯示名稱可來自本機譯名或自創作品。角色、草稿和規則判斷一律沿用 ID。 */
  function getFeatName(feat) {
    return getFeatText(feat)?.name || String(feat ?? "");
  }

  /** 全部專長的規則（專長 ID → featRules），依專長選單順序。 */
  function getAllFeatRules() {
    return typeof featRules === "undefined" ? {} : featRules;
  }

  // 專長類別（專長內容檔的 type）的顯示名稱，依自行管理專長分類選單的順序：short 為選單與 PDF 的簡稱，full 為說明副標的全名。
  // 建置產生專長文字時也讀這裡，類別字樣只在這裡決定。
  const FEAT_TYPE_LABELS = Object.freeze({
    origin: Object.freeze({ short: "起源", full: "起源專長" }),
    general: Object.freeze({ short: "通用", full: "通用專長" }),
    style: Object.freeze({ short: "戰鬥風格", full: "戰鬥風格專長" }),
    epic: Object.freeze({ short: "傳奇恩惠", full: "傳奇恩惠專長" })
  });

  /** 專長類別的顯示名稱（{ short, full }）；不認得時為 null。 */
  function getFeatTypeLabel(type) {
    return Object.hasOwn(FEAT_TYPE_LABELS, type) ? FEAT_TYPE_LABELS[type] : null;
  }

  // 專長類別的等級門檻（角色等級）：說明副標的「N 級以上」由此產生；傳奇恩惠未達等級時不列在專長選單上。
  const FEAT_TYPE_MIN_LEVELS = Object.freeze({ general: 4, epic: 19 });

  /** 專長類別的等級門檻；沒有門檻時為 1。 */
  function getFeatTypeMinLevel(type) {
    return Object.hasOwn(FEAT_TYPE_MIN_LEVELS, type) ? FEAT_TYPE_MIN_LEVELS[type] : 1;
  }

  /** 全部專長類別，依分類選單順序。 */
  function getFeatTypes() {
    return Object.keys(FEAT_TYPE_LABELS);
  }

  // 傷害類型（種族內容檔的 resistance、魔法物品的額外傷害與抗性等）的顯示名稱，與 SpellCatalog.damageTypeLabels 相同。
  const DAMAGE_TYPE_LABELS = Object.freeze({
    acid: "強酸", bludgeoning: "鈍擊", cold: "冷凍", fire: "火焰", force: "力場", lightning: "閃電", necrotic: "黯蝕",
    piercing: "穿刺", poison: "毒素", psychic: "心靈", radiant: "光耀", slashing: "揮砍", thunder: "雷鳴"
  });

  /** 傷害類型 ID 的顯示名稱（例如 poison →「毒素」）；不認得時為空字串。建置產生種族表格文字時也讀這裡。 */
  function getDamageTypeLabel(damageType) {
    return DAMAGE_TYPE_LABELS[damageType] || "";
  }

  /** 全部傷害類型 ID（固定順序）；角色卡自訂內容的傷害類型選擇與傷害抗性讀這裡。 */
  function getDamageTypes() {
    return Object.keys(DAMAGE_TYPE_LABELS);
  }

  // 種族規則：race-content.generated.js 由 content/srd/races 產生 raceRules（體型、速度、黑暗視覺、抗性、血統選項、特質的資源與動作）；
  // 沒有選擇或不認得的種族回傳 null。
  function getRaceRules(race) {
    const rules = typeof raceRules === "undefined" ? null : raceRules;
    const rule = rules && Object.hasOwn(rules, race) ? rules[race] : null;
    if (rule?.source !== "user" || !rule.traits?.some(trait => trait.modeSource) && !rule.actions?.some(action => action.modeSource)) return rule;
    const traits = rule.traits.filter(trait => matchesUserMode(trait));
    return { ...rule, traits, actions: rule.actions.filter(action => matchesUserMode(action) && traits.some(trait => trait.id === action.trait)) };
  }

  /** 種族的顯示文字（raceText：種族頁 HTML、特質與血統選項的跑團純文字、動作說明、跑團提示、PDF 種族特質欄）。 */
  function getRaceText(race) {
    const text = typeof raceText === "undefined" ? null : raceText;
    return text && Object.hasOwn(text, race) ? text[race] : null;
  }

  /** 全部種族的規則（種族 ID → raceRules），依種族選單順序。 */
  function getAllRaceRules() {
    return typeof raceRules === "undefined" ? {} : raceRules;
  }

  /** PDF 匯出選項中存放血統選擇的 key：選單 ID 的駝峰寫法（例如 elf-lineage → elfLineage）。 */
  function getRaceChoiceOptionKey(choiceId) {
    return String(choiceId).replace(/-([a-z])/g, (all, letter) => letter.toUpperCase());
  }

  /** 種族目前所選的血統選項（依種族 choice 的選單 ID 讀取 value；沒有選擇或不認得時為 null）。 */
  function getRaceChoiceOption(race, value) {
    return getRaceRules(race)?.choice?.options.find(option => option.value === value) || null;
  }

  // 職業內容的版本號：角色卡上的自訂內容（user-content.js）把子職掛進 classRules 或拿下時加 1。
  // classRules 物件本身不換，以它當鍵的快取（class-features-ui.js）要連同這個版本號一起比對。
  let classContentRevision = 0;
  const orderedFeaturesByClass = new Map();

  /** 職業內容的版本號；自訂內容改動 classRules 後會變。 */
  function getClassContentRevision() {
    return classContentRevision;
  }

  /** 自訂內容改動 classRules（子職、能力）之後呼叫，讓以 classRules 為鍵的快取重新計算。 */
  function markClassContentChanged() {
    classContentRevision += 1;
    orderedFeaturesByClass.clear();
  }

  // 職業機制資料：class-content.generated.js 由 content/ 的職業內容檔產生 classRules（特性表、數值、資源、選項與動作）。
  function getClassRules(className) {
    const rules = typeof classRules === "undefined" ? null : classRules;
    return rules && Object.hasOwn(rules, className) ? rules[className] : null;
  }

  /** 已掛載的職業，依內容順序列出。source 可指定「user」只取得裝置作品。 */
  function getCharacterClassCatalog({ source } = {}) {
    const entries = typeof classRules === "undefined" ? [] : Object.values(classRules);
    return source ? entries.filter(rules => rules.source === source) : entries;
  }

  /** 特性表欄位在指定等級的數值（只寫有變化的等級）；沒有此欄位、未達最低等級或為「-」時回傳 null。 */
  function getClassProgressionValue(className, name, level) {
    const column = getClassRules(className)?.progression?.[name];
    const numericLevel = Number(level);
    if (!column || !Number.isFinite(numericLevel)) return null;
    let value = null;
    for (const [from, entry] of Object.entries(column.byLevel)) if (Number(from) <= numericLevel) value = entry;
    return value ?? null;
  }

  // 兼職規則：class-content.generated.js 的 classMulticlassRules（content/srd/rules/multiclass.yaml：關鍵屬性最低值、說明、兼職施法者表）。
  function getMulticlassRules() {
    return typeof classMulticlassRules === "undefined" ? null : classMulticlassRules;
  }

  /** 兼職施法者表：施法等級 1～20 的一至九環法術位（固定 9 格）；0 以下、不是整數或沒有規則資料時全部是 0，超過 20 照 20 級。 */
  function getMulticlassSpellSlots(casterLevel) {
    const level = Math.min(20, Number(casterLevel));
    const row = Number.isInteger(level) && level >= 1 ? getMulticlassRules()?.spellSlots?.[level] : null;
    return Array.from({ length: MAX_SPELL_SLOT_LEVEL }, (_, index) => row?.[index] || 0);
  }

  /** 職業的縮寫（兼職時特性視窗的職業頁籤）：width 是 "medium"（兩字）或 "narrow"（一字），其他值或沒有縮寫時回傳全名；沒有職業資料時是空字串。 */
  function getClassShortName(classId, width) {
    const rules = getClassRules(classId);
    if (!rules) return "";
    return (width === "medium" || width === "narrow") && rules.shortName?.[width] || rules.name;
  }

  /**
   * 兼職：之後才加入這個職業時取得的項目（內容檔的 multiclass；生命骰一律取得，不在這裡）：weapons／armor／tools 顯示文字、
   * skills 從職業技能清單選幾項、proficiencies 熟練的機制資料（形狀同職業的 proficiencies，工具沒有存檔欄位）。沒有資料時是 null。
   */
  function getClassMulticlassProficiencies(classId) {
    return getClassRules(classId)?.multiclass || null;
  }

  /**
   * 兼職（C5）：角色的職業熟練來源 [{ classId, starting, proficiencies }]，照 getCharacterClassEntries() 的順序。
   * 起始職業是職業的全套 proficiencies；其他職業只有兼職那一份（multiclass.proficiencies，武僧、術士、法師是空的）。
   * 護甲訓練、武器熟練、職業工具一律經這裡；豁免只看起始職業（getClassSaveProficiencies）。state 同 getCharacterClassEntries。
   */
  function getCharacterProficiencySources(state) {
    return getCharacterClassEntries(state).flatMap((entry, index) => entry.missing ? [] : [{
      classId: entry.classId,
      starting: index === 0,
      proficiencies: (index === 0 ? getClassProficiencies(entry.classId) : getClassMulticlassProficiencies(entry.classId)?.proficiencies) || {}
    }]);
  }

  /** 兼職先決條件看的關鍵屬性：{ all: [屬性代號…] }（全部）或 { any: [屬性代號…] }（擇一）；沒有職業資料時是 null。 */
  function getClassPrimaryAbilities(classId) {
    return getClassRules(classId)?.primaryAbility || null;
  }

  /**
   * 目前選擇的子職 ID：角色卡的 #subclass（目前職業的有效子職）優先，否則為職業內容檔的 defaultSubclass。
   * 角色選的自訂子職或已標記的內容包找不到時回傳空字串（沒有子職）。沒有職業資料時回傳空字串；不在瀏覽器（純 Node.js 驗證）時為預設子職。
   */
  function getSelectedSubclassId(className) {
    const rules = getClassRules(className);
    if (!rules) return "";
    const doc = globalScope.document;
    const startingClass = doc?.getElementById?.("class")?.value || "";
    // 兼職（C1）：起始職業以外的職業看 __multiclass 那一筆的子職。
    const other = className !== startingClass && characterMulticlass?.classes?.find(item => item?.classId === className);
    if (other) return resolveEntrySubclass(rules, other.subclassId);
    const selected = startingClass === className ? doc.getElementById("subclass")?.value || "" : "";
    return resolveEntrySubclass(rules, selected);
  }

  /**
   * 角色所有職業的清單，每筆 { classId, level, subclassId }（職業等級；子職照 getSelectedSubclassId 的判斷）。
   * 起始職業（class／level／subclass）在第一筆；開了兼職時接著 __multiclass 中已掛載的職業。
   * 缺少自創起始職時先留一筆 missing，避免把其他職業當成起始職。
   * 沒選起始職業時是空陣列（兼職的職業也不算）。自訂內容的新程式一律經這裡與 getCharacterTotalLevel() 取得職業與等級，
   * 不直接讀 #class／#level。state 省略時讀角色卡目前的欄位；給角色資料物件（存檔、匯入、存檔版本轉換）時讀它的 class、level、subclass。
   */
  function getCharacterClassEntries(state, options) {
    const doc = globalScope.document;
    const fromState = state && typeof state === "object";
    const classId = String((fromState ? state.class : doc?.getElementById?.("class")?.value) || "");
    const rules = getClassRules(classId);
    if (!rules && !globalScope.UserContent?.isUserClassId?.(classId)) return [];
    const rawLevel = fromState ? state.level : doc?.getElementById?.("level")?.value;
    // options.blank（A3）：等級欄空白（或讀不懂）時這一筆的 level 用這個數字，照舊程式直接讀 #level 的讀法（例如空白算 0 級）。
    const blank = options && Object.hasOwn(options, "blank") && !Number.isInteger(Number.parseInt(rawLevel, 10));
    const level = blank ? options.blank : Math.min(20, Math.max(1, Number.parseInt(rawLevel, 10) || 1));
    const start = rules ? { classId, level, subclassId: fromState ? resolveEntrySubclass(rules, state.subclass, state) : getSelectedSubclassId(classId) }
      : { classId, level, subclassId: "", missing: true };
    return [start, ...getOtherClassEntries(fromState ? state[MULTICLASS_STATE_KEY] : characterMulticlass, classId, state)];
  }

  // 等級欄（state.level 或 #level）的數字（1～20）；空白或讀不懂時 null。
  function readCharacterLevelField(state) {
    const raw = state && typeof state === "object" ? state.level : globalScope.document?.getElementById?.("level")?.value;
    const level = Number.parseInt(raw, 10);
    return Number.isInteger(level) ? Math.min(20, Math.max(1, level)) : null;
  }

  /**
   * 兼職預備：總等級（角色等級）＝所有職業等級的加總；沒選職業時為 0。state 同 getCharacterClassEntries。
   * 看總等級的規則（熟練加值、種族與專長看的等級、戲法傷害成長、經驗值）一律經這裡。
   * options（A3，照舊程式直接讀 #level 的兩種邊角；不給時照上面）：
   *   blank：等級欄空白時用這個數字（同 getCharacterClassEntries 的 options.blank；不給時空白當 1 級）；
   *   withoutClass: true：沒選職業時照樣讀等級欄（不給時是 0），空白時同 blank（不給 blank 時當 1 級）。
   */
  function getCharacterTotalLevel(state, options) {
    const opts = options || {};
    const entries = getCharacterClassEntries(state, opts).filter(entry => !entry.missing);
    if (entries.length) return entries.reduce((total, entry) => total + entry.level, 0);
    if (!opts.withoutClass) return 0;
    return readCharacterLevelField(state) ?? (Object.hasOwn(opts, "blank") ? opts.blank : 1);
  }

  /**
   * 兼職預備（A3）：角色在某個職業的職業等級；角色沒有這個職業（或沒選職業）時是 0。
   * 職業能力、子職能力、戲法數、準備數、法術位、職業資源看的等級一律經這裡或 getCharacterClassEntries() 那一筆的 level。
   * options 同 getCharacterClassEntries（blank：等級欄空白時回傳這個數字；不給時空白當 1 級）。
   */
  function getCharacterClassLevel(classId, state, options) {
    return getCharacterClassEntries(state, options).find(item => item.classId === classId && !item.missing)?.level ?? 0;
  }

  /** 兼職預備（A3）：角色有沒有這個職業（任何職業等級）。 */
  function hasCharacterClass(classId, state) {
    return getCharacterClassLevel(classId, state) > 0;
  }

  /**
   * 兼職預備（A3）：起始職業（總等級 1 的那個職業）那一筆；沒選職業時 null。
   * 只有起始職業拿的東西經這裡：1 級的最大 HP、豁免熟練、職業的全套熟練（工具、技能、護甲、武器；兼職加入的職業另算，C5）。
   * 兼職時是 getCharacterClassEntries() 的第一筆。options 同 getCharacterClassEntries（blank）。
   * 單職業時也當成「準備法術的職業」（法術頁、法術書、法術管理；兼職時每個法術屬於某個職業，C6）。
   */
  function getCharacterStartingClassEntry(state, options) {
    return getCharacterClassEntries(state, options)[0] || null;
  }

  /** 兼職預備（A3）：等級欄有沒有填（舊程式「等級未填」時不算的地方用）。 */
  function isCharacterLevelSet(state) {
    return readCharacterLevelField(state) !== null;
  }

  // ── 兼職的存檔欄位（C1，存檔第 7 版） ──
  // 起始職業照舊是 class／level／subclass（它的職業等級與子職），沒開兼職時存檔和以前一樣、不寫下面兩個欄位。
  // __multiclass：{ enabled: true, classes: [{ classId, level, subclassId?, options? }] }，classes 是起始職業以外的職業（照加入順序）：
  //   classId 是職業 ID，空字串是「職業待選」（新加的兼職；規則當成沒有這一筆）；level 是那個職業的職業等級 1～20；
  //   subclassId 照起始職業的 subclass（空白＝預設子職；找不到的自創子職保留原值、規則當成沒有子職）；
  //   options 是那個職業的職業選項 { values: { 控制項 ID: 布林或字串 }, lists: { 名稱: [字串…] } }（形狀同 class-option-memory.js 的紀錄，
  //   不含 level），起始職業的選項照舊是頁面上的控制項。開著但只有起始職業是合法的（classes 空陣列）；有其他職業時不能關（決定 4）。
  //   總等級不存，用算的；所有職業等級（含待選的那一筆與起始職業）加起來最多 20，同一個職業不能出現兩次。
  // __hitDiceUsed：開了兼職時各職業用掉幾顆生命骰 { 職業 ID: 0～20 }（計數類，0 省略；剩餘＝職業等級－用掉）；分享不帶（同 #lifedicen）。
  const MULTICLASS_STATE_KEY = "__multiclass";
  const HIT_DICE_USED_STATE_KEY = "__hitDiceUsed";
  const MULTICLASS_LIMITS = Object.freeze({ classes: 19, optionValues: 256, optionLists: 16, listItems: 64, text: 200 });
  const MULTICLASS_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
  const MULTICLASS_OPTION_KEY_PATTERN = /^[A-Za-z0-9_-]{1,120}$/u;
  const MULTICLASS_ENTRY_KEYS = new Set(["classId", "level", "subclassId", "options"]);
  let characterMulticlass = null;   // 角色卡目前的兼職資料（開著時才有）
  let characterHitDiceUsed = {};
  const isPlainObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const cloneJson = value => JSON.parse(JSON.stringify(value));

  // 職業等級的數字：同 getCharacterClassEntries 讀等級欄（空白或讀不懂當 1 級、上限 20）。
  const clampClassLevel = raw => Math.min(20, Math.max(1, Number.parseInt(raw, 10) || 1));

  /** 職業選項紀錄的形狀（__multiclass 每一筆的 options）；不合格回傳錯誤說明，合格是空字串。 */
  function inspectClassOptionRecord(record) {
    if (!isPlainObject(record) || !Object.keys(record).every(key => key === "values" || key === "lists")) return "職業選項格式不正確";
    const values = record.values === undefined ? {} : record.values;
    const lists = record.lists === undefined ? {} : record.lists;
    if (!isPlainObject(values) || !isPlainObject(lists)) return "職業選項格式不正確";
    const valueEntries = Object.entries(values), listEntries = Object.entries(lists);
    if (valueEntries.length > MULTICLASS_LIMITS.optionValues || listEntries.length > MULTICLASS_LIMITS.optionLists) return "職業選項太多";
    const text = value => typeof value === "string" && value.length <= MULTICLASS_LIMITS.text;
    if (!valueEntries.every(([key, value]) => MULTICLASS_OPTION_KEY_PATTERN.test(key) && (typeof value === "boolean" || text(value)))) return "職業選項格式不正確";
    if (!listEntries.every(([key, list]) => MULTICLASS_OPTION_KEY_PATTERN.test(key) && Array.isArray(list)
      && list.length <= MULTICLASS_LIMITS.listItems && list.every(item => text(item) && item))) return "職業選項格式不正確";
    return "";
  }

  // 子職是不是「別的職業」的子職（內建、內容檔或已掛上的自創子職）：這種寫錯的值整份拒絕；認不得的值（別台裝置的自創或私人子職）保留。
  function belongsToOtherClass(classId, subclassId, library) {
    const incoming = Array.isArray(library?.subclasses) ? library.subclasses.find(item => item?.id === subclassId) : null;
    if (incoming) return incoming.class !== classId;
    const all = typeof classRules === "undefined" ? null : classRules;
    return Boolean(all) && Object.entries(all).some(([id, rules]) => id !== classId &&
      (rules?.subclasses || []).some(item => item.id === subclassId && (!library || item.source !== "user")));
  }

  /**
   * 兼職存檔欄位的檢查（匯入、分享、autosave 的預檢，與角色卡寫入前）：data 是整份角色資料（看 class、level、__multiclass、__hitDiceUsed）。
   * 不合格回傳錯誤說明（整份拒絕），合格是空字串。屬性 13 的先決條件只提醒、不在這裡擋（決定 6）。
   */
  function inspectCharacterMulticlass(data, { library } = {}) {
    if (!isPlainObject(data)) return "";
    if (Object.hasOwn(data, HIT_DICE_USED_STATE_KEY)) {
      const used = data[HIT_DICE_USED_STATE_KEY];
      if (!isPlainObject(used) || Object.keys(used).length > 20
        || !Object.entries(used).every(([key, count]) => MULTICLASS_ID_PATTERN.test(key) && Number.isInteger(count) && count >= 0 && count <= 20)) return "生命骰用量格式不正確";
    }
    if (!Object.hasOwn(data, MULTICLASS_STATE_KEY)) return "";
    const multiclass = data[MULTICLASS_STATE_KEY];
    if (!isPlainObject(multiclass) || !Object.keys(multiclass).every(key => key === "enabled" || key === "classes")
      || typeof multiclass.enabled !== "boolean" || !Array.isArray(multiclass.classes)) return "兼職資料格式不正確";
    const classes = multiclass.classes;
    if (classes.length > MULTICLASS_LIMITS.classes) return "兼職的職業太多";
    if (!multiclass.enabled && classes.length) return "兼職沒開卻有其他職業";
    const startingClass = String(data.class || "");
    const seen = new Set(startingClass ? [startingClass] : []);
    let total = clampClassLevel(data.level);
    for (const item of classes) {
      if (!isPlainObject(item) || !Object.keys(item).every(key => MULTICLASS_ENTRY_KEYS.has(key))) return "兼職資料格式不正確";
      if (typeof item.classId !== "string" || (item.classId && !MULTICLASS_ID_PATTERN.test(item.classId))) return "兼職的職業格式不正確";
      if (!Number.isInteger(item.level) || item.level < 1 || item.level > 20) return "兼職的職業等級要是 1～20";
      if (item.classId) {
        if (seen.has(item.classId)) return "同一個職業不能出現兩次";
        seen.add(item.classId);
      }
      total += item.level;
      if (item.subclassId !== undefined && (typeof item.subclassId !== "string" || (item.subclassId && !MULTICLASS_ID_PATTERN.test(item.subclassId)))) return "兼職的子職格式不正確";
      if (item.subclassId && (!item.classId || belongsToOtherClass(item.classId, item.subclassId, library))) return "兼職的子職不屬於那個職業";
      if (item.options !== undefined) {
        const error = inspectClassOptionRecord(item.options);
        if (error) return error;
      }
    }
    if (total > 20) return "所有職業等級加起來超過 20";
    return "";
  }

  // 本機子職可能不在另一個裝置上。存檔只標記實際選用的 ID 與主職選項，兼職選項仍由 options.values 保存。
  let missingSubclassSources = [];
  function rawSubclassEntries(state) {
    const read = id => globalScope.document?.getElementById?.(id)?.value || "";
    const first = { classId: state ? state.class : read("class"), subclassId: state ? state.subclass : read("subclass") };
    const other = state ? state[MULTICLASS_STATE_KEY] : characterMulticlass;
    return [first, ...(other?.enabled && Array.isArray(other.classes) ? other.classes : [])];
  }

  function isSubclassOptionId(classId, key) {
    return typeof key === "string" && key.length <= 120 && key.startsWith(classId + "-") && /^[a-z][a-z0-9-]*$/u.test(key);
  }

  // 下拉沿用 optionIds，另以固定的欄位前綴識別。舊的勾選框仍只接受布林值 true。
  function isSubclassSelectValue(classId, key, value) {
    return key.startsWith(classId + "-select-") && typeof value === "string"
      && value.length <= MULTICLASS_LIMITS.text && /^[a-z0-9-]+$/u.test(value);
  }

  function isValidSubclassSources(sources) {
    const id = value => typeof value === "string" && MULTICLASS_ID_PATTERN.test(value) && !value.startsWith("user-");
    return Array.isArray(sources) && sources.length <= 20 && new Set(sources.map(s => s?.classId)).size === sources.length
      && sources.every(s => isPlainObject(s) && Object.keys(s).every(key => ["classId", "subclassId", "optionIds"].includes(key))
        && id(s.classId) && id(s.subclassId) && Array.isArray(s.optionIds) && s.optionIds.length <= MULTICLASS_LIMITS.optionValues
        && new Set(s.optionIds).size === s.optionIds.length
        && s.optionIds.every(key => isSubclassOptionId(s.classId, key)));
  }

  function getMissingSubclassSources(state) {
    const sources = state ? state.__subclassSources : missingSubclassSources;
    if (!sources?.length || (state && !isValidSubclassSources(sources))) return [];
    const entries = rawSubclassEntries(state);
    return sources.filter(({ classId, subclassId }) =>
      entries.some(item => item?.classId === classId && item.subclassId === subclassId)
      && !getClassRules(classId)?.subclasses.some(item => item.id === subclassId))
      .map(({ classId, subclassId, optionIds }) => ({ classId, subclassId, optionIds }));
  }

  function isMissingSubclassSource(classId, subclassId, state) {
    return Boolean(subclassId) && getMissingSubclassSources(state).some(item => item.classId === classId && item.subclassId === subclassId);
  }

  function collectSubclassSources(data) {
    const sources = [];
    for (const { classId, subclassId } of rawSubclassEntries(data)) {
      const sub = getClassRules(classId)?.subclasses.find(item => item.id === subclassId);
      if (sub?.source === "private") {
        const optionIds = classId === data.class ? sub.features.flatMap(feature => {
          const ids = (feature.options || []).map(option => option.id).filter(id => data[id] === true && isSubclassOptionId(classId, id));
          const select = feature.select;
          if (select && isSubclassOptionId(classId, select.id) && isSubclassSelectValue(classId, select.id, data[select.id])
            && select.choices.some(choice => choice.value === data[select.id])) ids.push(select.id);
          return ids;
        }) : [];
        sources.push({ classId, subclassId, optionIds });
      } else if (!sub) {
        const source = missingSubclassSources.find(item => item.classId === classId && item.subclassId === subclassId);
        if (!source) continue;
        // 僅轉存讀檔時確有選擇、目前沒有對應控制項的鍵，不能拿外來 ID 改寫其他欄位。
        const optionIds = classId === data.class ? source.optionIds.filter(id => !Object.hasOwn(data, id)
          && !globalScope.document?.getElementById?.(id)) : [];
        for (const id of optionIds) data[id] = source.values[id];
        sources.push({ classId, subclassId, optionIds });
      }
    }
    if (sources.length) data.__subclassSources = sources;
  }

  // 已標記的暫缺子職和缺少的自創子職一樣不套用任何子職。舊檔未標記的未知值仍回到預設。
  function resolveEntrySubclass(rules, value, state) {
    if (rules.subclasses.some(item => item.id === value)) return value;
    if (/^user-sc-[a-z0-9]{8}$/u.test(String(value || "")) || isMissingSubclassSource(rules.id, value, state)) return "";
    return rules.defaultSubclass;
  }

  // 起始職業以外的職業（規則看得到的：職業待選、找不到的職業、和前面重複的都略過）。
  function getOtherClassEntries(multiclass, startingClass, state) {
    if (!isPlainObject(multiclass) || multiclass.enabled !== true || !Array.isArray(multiclass.classes)) return [];
    const seen = new Set([startingClass]);
    return multiclass.classes.flatMap(item => {
      const classId = String(item?.classId || "");
      const rules = classId && !seen.has(classId) ? getClassRules(classId) : null;
      if (!rules) return [];
      seen.add(classId);
      return [{ classId, level: clampClassLevel(item.level), subclassId: resolveEntrySubclass(rules, item.subclassId, state) }];
    });
  }

  /** 角色有沒有開兼職。state 省略時看角色卡目前的資料，給角色資料物件時看它的 __multiclass。 */
  function isCharacterMulticlassEnabled(state) {
    const multiclass = state && typeof state === "object" ? state[MULTICLASS_STATE_KEY] : characterMulticlass;
    return isPlainObject(multiclass) && multiclass.enabled === true;
  }

  /** 角色卡目前的兼職資料（存檔的形狀，複本）；沒開時 null。 */
  function getCharacterMulticlassState() {
    return characterMulticlass ? cloneJson(characterMulticlass) : null;
  }

  // 角色卡目前的起始職業與等級欄（寫入前的檢查用）。
  function readSheetStartingFields() {
    const doc = globalScope.document;
    return { class: doc?.getElementById?.("class")?.value || "", level: doc?.getElementById?.("level")?.value || "" };
  }

  const isShareMode = () => globalScope.SHARE_MODE === true;

  /**
   * 改角色卡的兼職資料（數值頁職業區塊、開關用，C2）：value 是 __multiclass 的形狀，null 是關閉（還有其他職業時不能關，決定 4）。
   * 不合格、分享頁或關不掉時不改、回傳 false。不會自動存檔，呼叫端照一般欄位排程存檔。
   */
  function setCharacterMulticlassState(value) {
    if (isShareMode()) return false;
    if (value === null || value === undefined) {
      if (characterMulticlass?.classes?.length) return false;
      characterMulticlass = null;
      characterHitDiceUsed = {};
      return true;
    }
    if (inspectCharacterMulticlass({ ...readSheetStartingFields(), [MULTICLASS_STATE_KEY]: value }) || value.enabled !== true) return false;
    characterMulticlass = cloneJson(value);
    return true;
  }

  /** 某個兼職職業（起始職業以外）存著的職業選項 { values, lists }（複本）；沒有這一筆或沒存時 null。 */
  function getCharacterMulticlassOptions(classId) {
    const options = characterMulticlass?.classes?.find(item => classId && item.classId === classId)?.options;
    return options ? cloneJson(options) : null;
  }

  /**
   * 兼職（C7）：某個職業的一個職業選項值（控制項 ID，例如 druid-land、cleric-blessed-strikes-potent-spellcasting）。
   * 起始職業讀頁面上的控制項（勾選框回傳 checked，其他回傳 value）；兼職的職業讀那一筆 __multiclass 的 options.values。
   * state 給角色資料物件（存檔、PDF）時：起始職業讀 state[控制項 ID]，兼職讀 state.__multiclass 那一筆。找不到時 undefined。
   * 規則程式讀其他職業的選項值（下拉、文字）經這裡；只問勾選框有沒有勾時用 isCharacterClassOptionChecked()（C3-a）。
   * 兼職職業的 options.values 只存勾著的勾選框與下拉的值（C3-a），沒有存的回傳 undefined。
   */
  function getCharacterClassOptionValue(classId, controlId, state) {
    if (!classId || !controlId) return undefined;
    const fromState = state && typeof state === "object";
    const startingClass = String((fromState ? state.class : globalScope.document?.getElementById?.("class")?.value) || "");
    if (classId === startingClass) {
      if (fromState) return state[controlId];
      const control = globalScope.document?.getElementById?.(controlId);
      if (!control) return undefined;
      return control.type === "checkbox" ? control.checked : control.value;
    }
    const multiclass = fromState ? state[MULTICLASS_STATE_KEY] : characterMulticlass;
    if (!isPlainObject(multiclass) || multiclass.enabled !== true || !Array.isArray(multiclass.classes)) return undefined;
    const values = multiclass.classes.find(item => item?.classId === classId)?.options?.values;
    return isPlainObject(values) && Object.hasOwn(values, controlId) ? values[controlId] : undefined;
  }

  /** 存某個兼職職業的職業選項（特性視窗切換職業時，C3）；record 為 null 時清掉。不合格、沒有這一筆或分享頁回傳 false。 */
  function setCharacterMulticlassOptions(classId, record) {
    if (isShareMode()) return false;
    const item = characterMulticlass?.classes?.find(entry => classId && entry.classId === classId);
    if (!item) return false;
    if (record === null || record === undefined) {
      delete item.options;
      return true;
    }
    if (inspectClassOptionRecord(record)) return false;
    item.options = { values: { ...(record.values || {}) }, lists: cloneJson(record.lists || {}) };
    return true;
  }

  function getClassOptionLimit(feature, level) {
    return feature.choose?.byLevel ? getValueByLevel(feature.choose.byLevel, level) || 0 : feature.choose;
  }

  /**
   * 兼職 C3-a：玩家有沒有勾某個職業選項。isCharacterClassOptionChecked(optionId) → boolean。
   * optionId 是職業內容檔能力選項的 ID（就是那個勾選框的 ID，例如 "paladin-fighting-style"、"ranger-druidic-warrior"、"cleric-guardian"）。
   * 起始職業讀頁面上的勾選框，兼職讀 __multiclass 那一筆的 options.values（容器還沒畫好時也對）。
   * 複選降級時不清掉存檔中的選擇。按清單順序取目前可生效的項目，超額的勾選留給玩家改選。
   */
  function isCharacterClassOptionChecked(optionId) {
    if (!optionId) return false;
    for (const { classId, subclassId, level } of getCharacterClassEntries()) {
      const feature = getOrderedClassFeatures(classId, subclassId).find(item => item.options?.some(option => option.id === optionId));
      if (!feature) continue;
      const checked = id => getCharacterClassOptionValue(classId, id) === true;
      if (!checked(optionId)) return false;
      if (feature.choose === 1) return true;
      return feature.options.filter(option => checked(option.id)).slice(0, getClassOptionLimit(feature, level))
        .some(option => option.id === optionId);
    }
    return false;
  }

  /** 開了兼職時某個職業用掉的生命骰（0～那個職業的職業等級）；沒開兼職或沒有這個職業時 0（沒開時照舊看 #lifedicen）。 */
  function getCharacterHitDiceUsed(classId) {
    if (!characterMulticlass) return 0;
    const level = getCharacterClassLevel(classId);
    return Math.min(level, characterHitDiceUsed[classId] || 0);
  }

  /** 設定某個職業用掉的生命骰（夾在 0～職業等級）；沒開兼職或沒有這個職業時回傳 false。分享頁也可以改（同 #lifedicen，只在頁面記憶體）。 */
  function setCharacterHitDiceUsed(classId, used) {
    const level = characterMulticlass ? getCharacterClassLevel(classId) : 0;
    if (!level || !Number.isFinite(Number(used))) return false;
    const count = Math.min(level, Math.max(0, Math.trunc(Number(used))));
    if (count) characterHitDiceUsed[classId] = count;
    else delete characterHitDiceUsed[classId];
    return true;
  }

  /** 長休回滿可用的生命骰。缺少的自創職業保留用量，待作品加回。 */
  function resetCharacterHitDiceUsed() {
    characterHitDiceUsed = Object.fromEntries(Object.entries(characterHitDiceUsed)
      .filter(([classId]) => globalScope.UserContent?.isUserClassId?.(classId) && !getClassRules(classId)));
  }

  /** 清掉角色已經沒有的職業的用量（起始職業換成別的職業時；移除、換兼職的職業由 multiclass-ui.js 先清）。 */
  function pruneCharacterHitDiceUsed() {
    if (!characterMulticlass) return;
    const levels = getStoredClassLevels();
    Object.keys(characterHitDiceUsed).forEach(classId => { if (!levels.has(classId)) delete characterHitDiceUsed[classId]; });
  }

  function getStoredClassLevels() {
    const starting = readSheetStartingFields();
    const levels = new Map(starting.class ? [[starting.class, clampClassLevel(starting.level)]] : []);
    (characterMulticlass?.classes || []).forEach(({ classId, level }) => { if (classId) levels.set(classId, level); });
    return levels;
  }

  /**
   * 角色的生命骰（C4），數值頁按鈕與視窗、跑團的生命骰列、短休與長休共用：[{ classId, name, level, die, used, remaining }]。
   * 開了兼職：每個認得的職業一筆（照職業順序，起始職業在前；待選與找不到的職業沒有），用量讀 __hitDiceUsed。
   * 沒開：起始職業一筆，數量是總等級、剩餘讀 #lifedicen（照舊）。沒選職業、等級未填或職業沒有生命骰時是空陣列。
   */
  function getCharacterHitDice() {
    const entries = getCharacterClassEntries();
    if (!entries.length) return [];
    const describe = (classId, level, remaining) => {
      const rules = getClassRules(classId);
      const die = Number(rules?.hitDie) || 0;
      if (!die || !(level >= 1)) return null;
      const left = Math.min(level, Math.max(0, remaining));
      return { classId, name: rules.name || "", level, die, used: level - left, remaining: left };
    };
    if (!characterMulticlass) {
      const level = getCharacterTotalLevel(null, { blank: 0 });
      const control = globalScope.document?.getElementById?.("lifedicen");
      const item = describe(entries[0].classId, level, Number.parseInt(control?.value || "0", 10) || 0);
      return item ? [item] : [];
    }
    return entries.flatMap(({ classId, level }) => {
      const item = describe(classId, level, level - getCharacterHitDiceUsed(classId));
      return item ? [item] : [];
    });
  }

  /** 讀檔（autosave、JSON、分享，已經過預檢與版本轉換）時換上角色資料的兼職欄位；沒有時是沒開兼職（不留上一張角色的）。 */
  function restoreCharacterMulticlassState(data) {
    missingSubclassSources = data ? getMissingSubclassSources(data).map(({ classId, subclassId, optionIds }) => {
      const ids = classId === data.class ? optionIds.filter(id => id.startsWith(classId + "-select-")
        ? isSubclassSelectValue(classId, id, data[id]) : data[id] === true) : [];
      return { classId, subclassId, optionIds: ids, values: Object.fromEntries(ids.map(id => [id, data[id]])) };
    }) : [];
    const multiclass = isPlainObject(data) ? data[MULTICLASS_STATE_KEY] : null;
    characterMulticlass = isPlainObject(multiclass) && multiclass.enabled === true ? cloneJson(multiclass) : null;
    const used = isPlainObject(data) ? data[HIT_DICE_USED_STATE_KEY] : null;
    characterHitDiceUsed = characterMulticlass && isPlainObject(used) ? Object.fromEntries(Object.entries(used).filter(([, count]) => count > 0)) : {};
  }

  /** 收集角色資料時的兼職欄位（collectStateObject）：沒開兼職時是空物件，存檔和以前一樣；生命骰只留角色現在有的職業。 */
  function collectCharacterMulticlassState() {
    if (!characterMulticlass) return {};
    const used = {};
    getStoredClassLevels().forEach((level, classId) => {
      const count = Math.min(level, characterHitDiceUsed[classId] || 0);
      if (count) used[classId] = count;
    });
    return { [MULTICLASS_STATE_KEY]: cloneJson(characterMulticlass), [HIT_DICE_USED_STATE_KEY]: used };
  }

  // ── 效果來源（規劃稿 20.2）：專長（之後子職、種族）給的效果，讀取端的唯一入口 ──
  // 魔法物品不在這裡，照舊經 getActiveMagicEffects()；要合併的讀取端兩邊都讀。
  // 來源種類的顯示名稱只在這裡決定（計算說明、圓框 A、跑團標籤的「（專長）」）；subclass、race、item 先預留。
  const EFFECT_SOURCE_KIND_LABELS = Object.freeze({ feat: "專長", subclass: "子職", race: "種族", background: "背景", item: "物品", class: "職業", invocation: "魔能祈喚", option: "選項" });

  /** 來源種類的顯示名稱（不含括號），例如 feat →「專長」；不認得時為空字串。 */
  function getEffectSourceKindLabel(kind) {
    return Object.hasOwn(EFFECT_SOURCE_KIND_LABELS, kind) ? EFFECT_SOURCE_KIND_LABELS[kind] : "";
  }

  /** 來源的顯示文字：「名稱（種類）」，例如「多才多藝（專長）」；不認得的種類只寫名稱。 */
  function formatEffectSourceLabel(source) {
    const kind = getEffectSourceKindLabel(source?.kind);
    const label = String(source?.label ?? "");
    return kind ? `${label}（${kind}）` : label;
  }

  /**
   * 目前生效的每一個效果來源：[{ source: { kind, id, label }, effects, … }]。
   * kind："feat"（自訂專長與內容檔專長的 grants，選了而且可用的每一格各一筆）、"class"／"subclass"（職業／子職能力的給予按所屬職業等級生效）、
   * "invocation"（勾了而且生效的內建魔能祈喚（source.builtin）與自訂魔能祈喚（4d）的 grants），
   * "race"（已取得的自訂種族特質的 grants，5a）、"background"（目前選用的自創背景給的語言）、"item"（生效中的自訂物品的 grants，6a：穿戴、手持、攜帶與同調照 isMagicItemEntryActive），都由 user-content.js 算。
   * effects 用 20.2 詞彙表的鍵（形狀同 user-content.js 的 normalizeGrants），玩家選的已換成那一格選的值。
   * 專長來源另帶 picks（那一格選的值）、masteries（那一格選的精通武器）、row（專長列），source.builtin 標內容檔專長。
   * 回傳新的陣列（每筆物件與快取共用，不要改它）。
   */
  function getActiveEffectSources({ states, wildShape } = {}) {
    // 內建魔能祈喚（內容檔小節的 grants，勾著而且生效；class-features-ui.js）排最前面：黑暗視覺等的來源順序同以前寫死的魔鬼視界。
    const options = states?.length ? { includeStates: true } : undefined;
    const sources = [...(globalScope.getActiveBuiltinInvocationEffectSources?.() || []), ...(globalScope.UserContent?.getActiveFeatEffectSources?.(options) || []), ...(globalScope.UserContent?.getActiveSubclassEffectSources?.(options) || []),
      ...(globalScope.UserContent?.getActiveClassOptionEffectSources?.(options) || []), ...(globalScope.UserContent?.getActiveOptionLibraryEffectSources?.(options) || []),
      ...(globalScope.UserContent?.getActiveRaceEffectSources?.(options) || []),
      ...(globalScope.UserContent?.getActiveBackgroundEffectSources?.() || []),
      ...(globalScope.UserContent?.getActiveArmorModeEffectSources?.({ wildShape }) || []),
      ...(globalScope.UserContent?.getActiveItemEffectSources?.({ wildShape }) || [])];
    for (const { classId, subclassId, level } of getCharacterClassEntries()) {
      for (const { feature, option, grants } of getClassGrants(classId, level, isCharacterClassOptionChecked, subclassId)) {
        const { movement, speedBonus, blindsight, darkvisionBonus, unarmoredAc, unarmedStrike, conditionImmunities } = grants;
        if (!movement && !speedBonus && !blindsight && !darkvisionBonus && !unarmoredAc && !unarmedStrike && !conditionImmunities) continue;
        const source = { kind: feature.subclass ? "subclass" : "class", classId, id: option?.id || feature.id,
          label: option ? feature.name + "・" + option.name : feature.name, builtin: true };
        const effects = { movement, darkvisionBonus };
        if (blindsight) effects.blindsight = blindsight;
        if (conditionImmunities) effects.conditionImmunities = conditionImmunities;
        if (speedBonus) effects.speedBonus = speedBonus;
        if (unarmoredAc) effects.unarmoredAc = unarmoredAc;
        if (unarmedStrike) {
          const sides = getClassProgressionValue(classId, unarmedStrike.progression, level);
          if (sides) effects.unarmedStrike = { ...unarmedStrike, dice: `1d${sides}` };
        }
        sources.push({ source, effects, picks: {}, masteries: [] });
      }
    }
    if (!states?.length) return sources.filter(entry => !entry.state);
    const otherOnly = new Set();
    for (const { source, state, choice, enabled } of globalScope.TabletopMode?.getActiveStateChoices?.(states) || []) {
      if (choice.excludeSelf) otherOnly.add(state);
      if (enabled && choice.grants) sources.push({ source, state, effects: choice.grants, picks: {}, masteries: [] });
    }
    return [...getActiveClassStateEffectSources(), ...(globalScope.UserContent?.getWorkStateEffectSources?.(states) || []), ...sources]
      .filter(entry => !entry.state || (states.includes(entry.state) && !otherOnly.has(entry.state)));
  }

  function getActiveClassStateEffectSources() {
    const sources = [];
    for (const { classId, subclassId, level } of getCharacterClassEntries()) {
      for (const feature of getClassFeatureRules(classId, subclassId)) {
        if (feature.level > level) continue;
        const kind = feature.subclass ? "subclass" : "class";
        if (feature.surgeTable) {
          for (const item of Object.values(feature.surgeTable.states)) {
            if (!item.condition && !item.grants) continue;
            const source = { kind, classId, id: feature.id, label: item.label, builtin: true };
            const effects = item.condition ? { ...item.grants, conditions: [item.condition] } : item.grants;
            sources.push({ source, effects, state: item.id, endsOnOffense: item.endsOnOffense, picks: {}, masteries: [] });
          }
        }
        const entries = [feature, ...(feature.options || []).filter(option => option.stateGrants && isCharacterClassOptionChecked(option.id))];
        for (const item of entries) {
          const source = { kind, classId, id: item.id, label: item.name || feature.name, builtin: true };
          for (const { state, grants: effects } of item.stateGrants || []) sources.push({ source, effects, state,
            ...(item.state?.endsOnOffense && state === item.id ? { endsOnOffense: true } : {}), picks: {}, masteries: [] });
        }
      }
    }
    return sources;
  }

  /**
   * 所有效果來源合起來的結果（user-content.js 的 summarizeGrants：取聯集的去重、名額相加、徒手骰取最大）；
   * 沒有載入自訂內容時回傳 null。sources 省略時讀 getActiveEffectSources()。
   */
  function getActiveEffectSummary(sources = getActiveEffectSources()) {
    return globalScope.UserContent?.summarizeGrants?.(sources) || null;
  }

  /**
   * 無條件的檢定優勢與來源：{ 目標（技能名稱、「先攻」、「力量豁免」…）: [「名稱（種類）」…] }（角色卡的圓框 A、跑團的「優勢」標籤讀）。
   * 同一個來源（可重複取得的專長拿兩次）只列一次。
   */
  function getActiveEffectAdvantages(sources = getActiveEffectSources()) {
    return collectEffectTargets(sources, "advantage");
  }

  /** 無條件的檢定劣勢與來源（形狀同 getActiveEffectAdvantages）：給予的 disadvantage（只有固定）。 */
  function getActiveEffectDisadvantages(sources = getActiveEffectSources()) {
    return collectEffectTargets(sources, "disadvantage");
  }

  // { 值: [「名稱（種類）」…] }：每個來源 effects[key] 清單裡的值，同一個來源只列一次。
  function collectEffectTargets(sources, key, showState = false) {
    const result = {};
    sources.forEach(entry => (Array.isArray(entry.effects?.[key]) ? entry.effects[key] : []).forEach(target => {
      result[target] ||= [];
      const stateLabel = showState ? getEffectStateLabel(entry.state) : "";
      const label = [formatEffectSourceLabel(entry.source), stateLabel].filter(Boolean).join("・");
      if (!result[target].includes(label)) result[target].push(label);
    }));
    return result;
  }

  /**
   * 取聯集的清單給予（resistances、immunities、conditionImmunities、languages）合起來，附上來源：
   * [{ value, sources: [「名稱（種類）」…] }]，依各來源出現的順序；同一個值只列一次。跑團的抗性、免疫與技能頁的語言讀這裡。
   */
  function getActiveEffectValues(key, sources = getActiveEffectSources(), { showState = false } = {}) {
    return Object.entries(collectEffectTargets(sources, key, showState)).map(([value, labels]) => ({ value, sources: labels }));
  }

  /**
   * 取最大的數字給予（darkvision、deathSaveMinimum）：[{ value, label }]（每個來源一筆，大的在前）。沒有時是空陣列。
   * 和種族、魔法物品等其他來源一起取最大的由讀取端合併（跑團的黑暗視覺、死亡豁免）。
   */
  function getActiveEffectNumbers(key, sources = getActiveEffectSources()) {
    const result = [];
    sources.forEach((entry) => {
      const value = entry.effects?.[key];
      const label = formatEffectSourceLabel(entry.source);
      if (Number.isInteger(value) && !result.some(item => item.label === label && item.value === value)) result.push({ value, label });
    });
    return result.sort((a, b) => b.value - a.value);
  }

  /**
   * 給予的移動方式，形狀同 getActiveMagicEffects().movement：{ swim, climb, fly: [{ value（呎數或 "speed"）, label }], hover: [來源…],
   * minimum: [{ value, label }] }；讀取端和魔法物品的合併後同一種取最大。
   */
  function getActiveEffectMovement(sources = getActiveEffectSources()) {
    const result = { swim: [], climb: [], fly: [], hover: [], minimum: [] };
    sources.forEach((entry) => {
      const movement = entry.effects?.movement;
      if (!movement) return;
      const label = formatEffectSourceLabel(entry.source);
      ["swim", "climb", "fly"].forEach((mode) => {
        if (movement[mode] !== undefined && !result[mode].some(item => item.label === label && item.value === movement[mode])) result[mode].push({ value: movement[mode], label });
      });
      if (movement.hover && !result.hover.includes(label)) result.hover.push(label);
      if (movement.minimum && !result.minimum.some(item => item.label === label && item.value === movement.minimum)) result.minimum.push({ value: movement.minimum, label });
    });
    return result;
  }

  // ── B 層固定加值（規劃 20.5、21.33；第 7 步）：效果來源給的 AC、無甲 AC、中甲敏捷上限、速度、最大 HP 等 ──
  // 形狀同 user-content.js 的 normalizeGrants：acBonus／speedBonus 是 { value, condition? }，hitPoints 是 { perLevel } 或 { fixed }，
  // unarmoredAc 是 { ability 或 base, condition }，mediumArmorDexMax 是 3（7a）；saveBonus 是 { value, saves? }、checkBonus 是 { value, skills? }
  // （沒寫範圍是全部；checkBonus 全部時也加先攻）、initiativeBonus 是 { value }、attackBonus 是 { attack?, damage?, weapons? }、
  // spellBonus 是 { attack?, dc?, damage?, healing? }。魔法物品的 effects 由 getActiveMagicEffects() 彙總。
  // 條件只開一組固定的選項（20.4；21.33 多開 armor、notHeavyArmor），沒寫是一律。
  const EFFECT_CONDITION_LABELS = Object.freeze({
    armor: "穿著護甲時", noArmor: "沒穿護甲時", noShield: "沒拿盾牌時", unarmored: "沒穿護甲也沒拿盾牌時", notHeavyArmor: "沒穿重甲時"
  });
  const EFFECT_ABILITY_LABELS = CoreRules.abilities;

  /** 條件的顯示文字（「穿著護甲時」）；一律或不認得時為空字串。 */
  function getEffectConditionLabel(condition) {
    return Object.hasOwn(EFFECT_CONDITION_LABELS, condition || "") ? EFFECT_CONDITION_LABELS[condition] : "";
  }

  /**
   * 條件是否成立。state：{ armor（穿著護甲，不含盾牌）, heavyArmor（穿著重甲）, shield（拿著盾牌，沒受盾牌訓練也算） }。
   * 沒寫條件是一律成立；不認得的條件不成立。
   */
  function isEffectConditionMet(condition, state = {}) {
    if (!condition) return true;
    if (condition === "armor") return Boolean(state.armor);
    if (condition === "noArmor") return !state.armor;
    if (condition === "noShield") return !state.shield;
    if (condition === "unarmored") return !state.armor && !state.shield;
    if (condition === "notHeavyArmor") return !state.heavyArmor;
    return false;
  }

  /**
   * 加值的數字：整數是固定數字，"proficiency" 是熟練加值，{ ability, minimum? } 是屬性調整值（minimum 是「至少 +1」）。
   * context：{ proficiencyBonus, abilityModifier(屬性 id) }。認不得時為 0。
   */
  function resolveEffectBonusValue(value, context = {}) {
    if (value?.formula && context.owner) {
      const result = globalScope.UserContent?.evaluatePassiveFormula?.(value.formula, context.owner, context);
      if (!result?.ok) return 0;
      const amount = result.value;
      if (context.speed) return amount >= 5 && amount <= 60 && amount % 5 === 0 ? amount : 0;
      return amount >= 1 && amount <= 10 ? amount : 0;
    }
    if (Number.isInteger(value)) return value;
    if (value === "proficiency") return Number(context.proficiencyBonus) || 0;
    if (value?.progression && context.classId) {
      return Number(context.classProgression?.(context.classId, value.progression)) || 0;
    }
    if (value && typeof value === "object" && Object.hasOwn(EFFECT_ABILITY_LABELS, value.ability)) {
      const modifier = Number(context.abilityModifier?.(value.ability)) || 0;
      return Number.isInteger(value.minimum) ? Math.max(value.minimum, modifier) : modifier;
    }
    return 0;
  }

  /** 加值不是固定數字時的說明（「熟練加值」「魅力調整值，至少 +1」）；固定數字是空字串。 */
  function describeEffectBonusValue(value, classId) {
    if (value?.formula) return "共用公式";
    if (value?.progression && classId) return getClassRules(classId)?.progression?.[value.progression]?.label || "";
    if (value === "proficiency") return "熟練加值";
    if (value && typeof value === "object" && Object.hasOwn(EFFECT_ABILITY_LABELS, value.ability)) {
      return `${EFFECT_ABILITY_LABELS[value.ability]}調整值${Number.isInteger(value.minimum) ? `，至少 +${value.minimum}` : ""}`;
    }
    return "";
  }

  /** 計算說明一行的小字：「子職：熟練加值，穿著護甲時」；沒有說明與條件時只寫種類（「專長」）。 */
  function getEffectBonusDetail(item) {
    const parts = [item.valueText, getEffectConditionLabel(item.condition)].filter(Boolean).join("，");
    return parts ? `${item.kindLabel}：${parts}` : item.kindLabel;
  }

  /**
   * 某一種 B 層加值的來源：[{ source, name（來源名稱）, kindLabel（「專長」）, label（「名稱（種類）」）, value（effects[key]） }]。
   * 同一個來源（種類＋ID）重複取得只算一次（20.3，例如可重複的專長拿兩次）。
   */
  function getActiveEffectBonusEntries(key, sources = getActiveEffectSources()) {
    const seen = new Set();
    const result = [];
    sources.forEach((entry) => {
      const value = entry.effects?.[key];
      if (value === undefined || value === null) return;
      const id = `${entry.source?.kind}:${entry.source?.id}:${entry.state || ""}`;
      if (seen.has(id)) return;
      seen.add(id);
      result.push({ source: entry.source, name: String(entry.source?.label ?? ""), kindLabel: getEffectSourceKindLabel(entry.source?.kind),
        label: formatEffectSourceLabel(entry.source), value, state: entry.state });
    });
    return result;
  }

  /**
   * { value, condition? } 這種加值（acBonus、speedBonus）換成數字：[{ name, kindLabel, label, value（數字）, valueText, condition }]。
   * 條件由計算的一方判斷（AC、速度各自知道穿了什麼）。context 同 resolveEffectBonusValue。
   */
  function getActiveEffectBonusList(key, context = {}, sources = getActiveEffectSources()) {
    return getActiveEffectBonusEntries(key, sources).map(entry => ({ name: entry.name, kindLabel: entry.kindLabel, label: entry.label,
      state: entry.state, value: resolveEffectBonusValue(entry.value?.value, { ...context, classId: entry.source?.classId, owner: entry.source?.id, speed: key === "speedBonus" }),
      valueText: describeEffectBonusValue(entry.value?.value, entry.source?.classId), condition: entry.value?.condition || "" }));
  }

  /**
   * 最大 HP 的加值：[{ name, kindLabel, perLevel?, fixed?, classLevel?, classLabel? }]。
   * 每級：職業、子職、魔能祈喚照職業等級（classLevel，計算說明寫「（戰士等級）」），專長、種族照角色等級（計算時用角色等級）。
   */
  function getActiveEffectHitPoints(sources = getActiveEffectSources()) {
    const entries = getCharacterClassEntries();
    return getActiveEffectBonusEntries("hitPoints", sources).map((entry) => {
      const value = entry.value || {};
      const item = { name: entry.name, kindLabel: entry.kindLabel };
      if (Number.isInteger(value.fixed)) return { ...item, fixed: value.fixed };
      // 兼職（C5）：找不到對應的職業時不退回第一筆（會拿錯職業的等級），照角色等級算。
      const byClassId = () => entry.source?.classId ? entries.find(other => other.classId === entry.source.classId) || null : null;
      const classEntry = entry.source?.kind === "subclass"
        ? entries.find(other => other.subclassId && String(entry.source.id).startsWith(`${other.subclassId}-`)) || byClassId()
        : entry.source?.kind === "invocation" ? entries.find(other => other.classId === "warlock") || null
          // 選項庫的選項（21.37）：掛職業、子職的照那個職業的等級，掛專長、種族照角色等級。
          : ["option", "class"].includes(entry.source?.kind) ? byClassId() : null;
      return { ...item, perLevel: Number.isInteger(value.perLevel) ? value.perLevel : 0,
        ...(classEntry ? { classLevel: classEntry.level, classLabel: getClassRules(classEntry.classId)?.name || "" } : {}) };
    }).filter(item => item.fixed || item.perLevel);
  }

  /**
   * 無甲 AC 的算法：[{ name, kindLabel, label, base（固定數字或 10）, ability?（另一項屬性）, abilityModifier, condition }]。
   * context 同 resolveEffectBonusValue（讀 abilityModifier）。
   */
  function getActiveEffectUnarmoredAc(context = {}, sources = getActiveEffectSources()) {
    return getActiveEffectBonusEntries("unarmoredAc", sources).map((entry) => {
      const value = entry.value || {};
      const ability = Object.hasOwn(EFFECT_ABILITY_LABELS, value.ability) ? value.ability : "";
      return { name: entry.name, kindLabel: entry.kindLabel, label: entry.label, state: entry.state, base: ability ? 10 : Number(value.base) || 10,
        ...(entry.source?.builtin && entry.source.classId ? { builtinClass: true } : {}),
        ...(ability ? { ability, abilityModifier: Number(context.abilityModifier?.(ability)) || 0 } : {}), condition: value.condition || "noArmor" };
    });
  }

  function getActiveEffectAcFinal(sources) {
    return getActiveEffectBonusEntries("acFinal", sources).reduce((best, entry) =>
      Number.isInteger(entry.value) && (!best || entry.value > best.value) ? entry : best, null);
  }

  function getHitDieHealingEffects(sources) {
    return {
      bonuses: getActiveEffectBonusEntries("hitDieHealingBonus", sources).map(entry => entry.value),
      maximize: getActiveEffectBonusEntries("hitDieMaximum", sources).some(entry => entry.value === true)
    };
  }

  function getActiveEffectAcMinimums(context, sources, { wildShape = false } = {}) {
    return getActiveEffectBonusEntries("acMinimum", sources).flatMap(({ value, label, state }) => {
      if (value.wildShapeOnly && !wildShape) return [];
      const { base, ability } = value;
      const modifier = ability ? context.abilityModifier(ability) : 0;
      return [{ base, label, state, ability, modifier, total: base + modifier }];
    });
  }

  /**
   * 指定範圍的加值（7b：saveBonus 的 saves、checkBonus 的 skills；沒寫範圍是全部）適用 target 的那幾個：
   * [{ name, kindLabel, label, value（數字）, valueText, all（範圍是全部） }]。target 省略時只回傳範圍是全部的（先攻讀「所有屬性檢定」）。
   * initiativeBonus 沒有範圍，targetKey 傳空字串。context 同 resolveEffectBonusValue。
   */
  function getActiveEffectTargetedBonuses(key, targetKey, target, context = {}, sources = getActiveEffectSources()) {
    return getActiveEffectBonusEntries(key, sources).flatMap((entry) => {
      const range = targetKey && Array.isArray(entry.value?.[targetKey]) ? entry.value[targetKey] : null;
      if (range ? target === undefined || !range.includes(target) : false) return [];
      return [{ name: entry.name, kindLabel: entry.kindLabel, label: entry.label, state: entry.state,
        value: resolveEffectBonusValue(entry.value?.value, { ...context, classId: entry.source?.classId, owner: entry.source?.id, speed: key === "speedBonus" }),
        valueText: describeEffectBonusValue(entry.value?.value, entry.source?.classId), all: !range }];
    });
  }

  /** 加值有沒有用熟練加值（萬事通看技能是不是已經因為其他原因加上熟練加值）。 */
  function isProficiencyEffectBonus(key, targetKey, target, sources = getActiveEffectSources()) {
    return getActiveEffectBonusEntries(key, sources).some(entry => entry.value?.value === "proficiency"
      && (!Array.isArray(entry.value?.[targetKey]) || entry.value[targetKey].includes(target)));
  }

  /**
   * 攻擊加值（7b）：[{ name, kindLabel, label, weapons（""＝所有武器含徒手、melee 近戰含徒手、ranged 遠程）, attack, damage（數字，沒加是 0）,
   * damageDice（額外傷害骰）、attackText, damageText（隨角色成長的加值說明） }]。context 同 resolveEffectBonusValue。
   */
  function getActiveEffectAttackBonuses(context = {}, sources = getActiveEffectSources()) {
    return getActiveEffectBonusEntries("attackBonus", sources).map((entry) => {
      const value = entry.value || {};
      const classId = entry.source?.classId;
      const bonusContext = { ...context, owner: entry.source?.id, classId: entry.source?.builtin ? classId : "" };
      return { name: entry.name, kindLabel: entry.kindLabel, label: entry.label, state: entry.state,
        weapons: !entry.state && !entry.source?.builtin && value.weapons === "meleeWeapon" ? "" : value.weapons || "",
        ability: entry.state || entry.source?.builtin ? value.ability || "" : "",
        attack: resolveEffectBonusValue(value.attack, bonusContext), damage: resolveEffectBonusValue(value.damage, bonusContext),
        damageDice: typeof value.damage === "string" && /^\d+d\d+$/u.test(value.damage) ? value.damage : "",
        attackText: entry.state && value.attack?.progression ? "" : describeEffectBonusValue(value.attack, classId),
        damageText: entry.state && value.damage?.progression ? "" : describeEffectBonusValue(value.damage, classId) };
    });
  }

  /** 攻擊加值適不適用這一次攻擊：ranged 是遠程武器（定義的近戰／遠程），其他（近戰武器含投擲、徒手、臨時武器）是近戰。 */
  function isEffectAttackBonusApplicable(item, ranged, ability, { meleeWeapon = !ranged } = {}) {
    if (item.ability && item.ability !== ability) return false;
    if (item.weapons === "meleeWeapon") return meleeWeapon;
    return !item.weapons || (item.weapons === "ranged" ? ranged : !ranged);
  }

  /** 生效的房規與職業法術加值，保留來源供施法與結算顯示。 */
  function getActiveEffectSpellBonuses(sources = getActiveEffectSources()) {
    return getActiveEffectBonusEntries("spellBonus", sources).map(entry => ({ name: entry.name, kindLabel: entry.kindLabel, label: entry.label,
      state: entry.state, classId: entry.source?.builtin ? entry.value?.classId || "" : "",
      attack: Number.isInteger(entry.value?.attack) ? entry.value.attack : 0, dc: Number.isInteger(entry.value?.dc) ? entry.value.dc : 0,
      damage: Number.isInteger(entry.value?.damage) ? entry.value.damage : 0, healing: entry.value?.healing || 0 }));
  }

  function getEffectStateLabel(stateId) {
    return stateId ? globalScope.TabletopMode?.getStateDefinitions?.().find(state => state.id === stateId)?.activeLabel || "" : "";
  }

  /** 計算小浮層一行的名稱：「守誓之心（子職・魅力調整值）」「鏽紋精通（子職・近戰）」；extra 是範圍（近戰、遠程），接在種類後面。 */
  function formatEffectBonusLabel(item, extra = "", valueText = item.valueText) {
    const stateLabel = getEffectStateLabel(item.state);
    const parts = [item.kindLabel, extra, valueText, stateLabel].filter(Boolean).join("・");
    return parts ? `${item.name}（${parts}）` : item.name;
  }

  /** 中甲的敏捷上限：{ max, labels: [「名稱（種類）」…] }；沒有來源時為 null（照原本的 +2）。 */
  function getActiveEffectMediumArmorDexMax(sources = getActiveEffectSources()) {
    const entries = getActiveEffectBonusEntries("mediumArmorDexMax", sources).filter(entry => Number.isInteger(entry.value) && entry.value > 2);
    if (!entries.length) return null;
    const max = Math.max(...entries.map(entry => entry.value));
    return { max, labels: entries.filter(entry => entry.value === max).map(entry => entry.label) };
  }

  /** 目前選擇的子職資料（id、name、shortName、features）；沒有職業資料時回傳 null。 */
  function getSelectedSubclass(className) {
    const id = getSelectedSubclassId(className);
    return getClassRules(className)?.subclasses.find(item => item.id === id) || null;
  }

  // 只重用固定的排列。每次仍依目前角色解析子職，等級、勾選與效果由呼叫端即時計算。
  function getOrderedClassFeatures(className, subclassId) {
    const rules = getClassRules(className);
    if (!rules) return [];
    const subclass = rules.subclasses.find(item => item.id === subclassId) || getSelectedSubclass(className);
    if (!orderedFeaturesByClass.has(rules)) orderedFeaturesByClass.set(rules, new Map());
    const bySubclass = orderedFeaturesByClass.get(rules);
    if (bySubclass.has(subclass)) return bySubclass.get(subclass);
    // 排列同職業頁：各等級的子職能力接在「選擇子職」能力之後，其他等級接在該級職業能力之後。
    const levels = [...new Set([...rules.features, ...(subclass?.features || [])].map(feature => feature.level))].sort((a, b) => a - b);
    const features = levels.flatMap(level => {
      const own = rules.features.filter(feature => feature.level === level).map(feature => ({ ...feature, subclass: null }));
      const sub = (subclass?.features || []).filter(feature => feature.level === level).map(feature => ({ ...feature, subclass: subclass.id }));
      const entryIndex = own.findIndex(feature => feature.type === "subclass");
      const insertAt = entryIndex >= 0 ? entryIndex + 1 : own.length;
      return [...own.slice(0, insertAt), ...sub, ...own.slice(insertAt)];
    });
    bySubclass.set(subclass, features);
    return features;
  }

  function matchesUserMode(rule, picks) {
    return !rule.modeSource || globalScope.UserContent?.ruleMatchesMode?.(rule, picks) === true;
  }

  /** 職業能力（含指定子職的能力；未指定或無效時為目前子職）；每項加上 subclass（子職 ID，職業能力為 null），依等級排列。 */
  function getClassFeatureRules(className, subclassId, picks) {
    const active = rule => matchesUserMode(rule, picks);
    return getOrderedClassFeatures(className, subclassId).filter(active).map(feature =>
      feature.actions?.some(action => action.modeSource)
        ? { ...feature, actions: feature.actions.filter(active) } : { ...feature });
  }

  /** 角色在此等級是否具有職業能力（含目前子職或指定子職的能力，以內容檔的能力 ID 判斷）。 */
  function hasClassFeature(className, featureId, level, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return getOrderedClassFeatures(className, subclassId).some(feature => feature.id === featureId && numericLevel >= feature.level && matchesUserMode(feature));
  }

  // 魔法物品同調上限：一般 3 件；盜賊（妙手）13 級「物盡其用」起 4 件，自創主職能力可給 4～6 件。ATTUNEMENT_LIMIT_MAX 是任何角色可能的最大值，
  // 存檔讀取的清理以它為界（降級或換職業後多出來的同調保留、只提示，由玩家自己結束）。
  const ATTUNEMENT_LIMIT_BASE = 3;
  const ATTUNEMENT_LIMIT_MAX = 6;

  /** 指定職業／等級／子職的同調上限（子職未指定時為目前子職）。 */
  function getAttunementLimit(className, level, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return getOrderedClassFeatures(className, subclassId).filter(feature => matchesUserMode(feature)).reduce((limit, feature) => {
      if (feature.level > numericLevel) return limit;
      if (feature.id === "rogue-use-magic-device") return Math.max(limit, 4);
      const value = feature.attunementLimit;
      return !feature.subclass && Number.isInteger(value) && value > ATTUNEMENT_LIMIT_BASE && value <= ATTUNEMENT_LIMIT_MAX
        ? Math.max(limit, value) : limit;
    }, ATTUNEMENT_LIMIT_BASE);
  }

  /** 角色卡目前職業與等級的同調上限（每個職業各看自己的職業等級，取最大；不在瀏覽器時為一般上限）。 */
  function getCharacterAttunementLimit() {
    return getCharacterClassEntries(null, { blank: 0 }).reduce((limit, { classId, level, subclassId }) =>
      Math.max(limit, getAttunementLimit(classId, level, subclassId)), ATTUNEMENT_LIMIT_BASE);
  }

  /**
   * 準備法術（一環以上）可以挑選的職業法表：自己的職業，加上已取得能力的 extraSpellLists（例如吟遊詩人 10 級「魔法奧祕」）。
   * 戲法不受影響，仍只用自己的職業法表。從其他法表準備的法術仍算本職業的法術（spellClass 是本職業）。
   */
  function getClassSpellListIds(className, level, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    if (!className) return [];
    const extra = getClassFeatureRules(className, subclassId)
      .filter(feature => numericLevel >= feature.level && Array.isArray(feature.extraSpellLists))
      .flatMap(feature => feature.extraSpellLists);
    return [...new Set([getClassBaseSpellListId(className, subclassId), ...extra])];
  }

  /**
   * 子職讓不會施法的職業施法（成為施法者，B2）的設定：{ list, ability, cantrips: { 等級: 數量 }, prepared: { 等級: 數量 } }。
   * 職業本身會施法、子職沒有設定或找不到時是 null（不看等級；施法從職業的 subclassLevel 起，見 getClassEntrySpellcasting()）。
   */
  function getSubclassSpellcastingRules(className, subclassId) {
    const rules = getClassRules(className);
    if (!rules || !subclassId || (rules.spellcasting && rules.spellcasting !== "none")) return null;
    const subclass = (rules.subclasses || []).find(item => item.id === subclassId);
    return subclass?.spellcasting && subclass.spellcasting !== "none" && subclass.spellcastingRules ? subclass.spellcastingRules : null;
  }

  /** 準備法術與戲法用的法術清單（職業 ID）：通常是職業自己；子職讓職業施法時是子職選的清單（戲法也是）。 */
  function getClassBaseSpellListId(className, subclassId) {
    return getSubclassSpellcastingRules(className, subclassId)?.list || className;
  }

  // 施法和資源共用的分級數字，只列有變動的等級。第一個門檻以前回傳 null。
  function getValueByLevel(byLevel, level) {
    const numericLevel = Number(level);
    if (!byLevel || !Number.isFinite(numericLevel)) return null;
    let value = null;
    Object.keys(byLevel).map(Number).sort((a, b) => a - b).forEach(from => { if (from <= numericLevel) value = byLevel[from]; });
    return value;
  }

  /**
   * 用能使用精通屬性的武器攻擊時，可以改用的精通屬性（內容檔的 masteryOptions，例如戰士 9 級「戰術大師」的推離、削弱、緩速）。
   * 只回傳已取得能力給的名稱，不含武器本身的精通；沒有時是空陣列。
   */
  function getClassMasteryOptions(className, level, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return [...new Set(getClassFeatureRules(className, subclassId)
      .filter(feature => numericLevel >= feature.level && Array.isArray(feature.masteryOptions))
      .flatMap(feature => feature.masteryOptions))];
  }

  /** 職業與子職能力在短休時額外減少的力竭等級（內容檔的 exhaustionRecovery.shortRest，加總）。 */
  function getClassShortRestExhaustionRecovery(className, level, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return getClassFeatureRules(className, subclassId)
      .filter(feature => numericLevel >= feature.level && feature.exhaustionRecovery)
      .reduce((total, feature) => total + (feature.exhaustionRecovery.shortRest || 0), 0);
  }

  /**
   * 職業與子職能力給的傷害抗性（內容檔的 resistances、勾選選項的 resistances、resistancesByChoice 依下拉選單）：
   * 回傳傷害類型 ID，不重複。選項與選單讀角色卡目前的勾選與值。
   */
  function getClassResistances(className, level, subclassId, options) {
    return [...new Set(getClassResistanceSources(className, level, subclassId, options).map(entry => entry.type))];
  }

  /**
   * 職業與子職能力給的傷害抗性和來源：[{ type, label }]，label 是「能力名稱（職業）」或「能力名稱（子職）」（跑團抗性列出來源用）。
   * 範圍同 getClassResistances（固定、勾選的選項、依下拉選的）。
   */
  function getClassResistanceSources(className, level, subclassId, { incapacitated = false } = {}) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    const doc = globalScope.document;
    return getClassFeatureRules(className, subclassId).filter(feature => numericLevel >= feature.level).flatMap((feature) => {
      const label = `${feature.name}（${getEffectSourceKindLabel(feature.subclass ? "subclass" : "class")}）`;
      // 兼職德魯伊的地貌在該職業的選項中，不能讀起始職業的地貌下拉選單。
      const choice = feature.resistancesByChoice;
      const selected = choice && getCharacterClassControlValue(className, choice.control);
      return [
        ...(incapacitated && feature.resistancesWhileCapable ? [] : feature.resistances || []),
        ...(feature.options || []).filter(option => option.resistances && doc?.getElementById?.(option.id)?.checked).flatMap(option => option.resistances),
        ...(choice?.choices.find(item => item.value === selected)?.resistances || [])
      ].map(type => ({ type, label }));
    });
  }

  /**
   * 不消耗法術位的施法方式（能力的 freeCast，例如牧師 10 級「神聖干預」）：已取得能力時回傳
   * { featureId, label, resource, maxLevel, lists, excludeCastingTimes }，由跑團施法視窗列為一種施法方式，扣該能力的資源。
   */
  function getClassFreeCastFeatures(className, level, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return getClassFeatureRules(className, subclassId)
      .filter(feature => numericLevel >= feature.level && feature.freeCast)
      .map(feature => Object.freeze({
        featureId: feature.id,
        label: feature.name,
        resource: feature.freeCast.resource,
        maxLevel: feature.freeCast.maxLevel,
        lists: Object.freeze([...(feature.freeCast.lists || [className])]),
        excludeCastingTimes: Object.freeze([...(feature.freeCast.excludeCastingTimes || [])])
      }));
  }

  /**
   * 能力自選法術（內容檔 spellChoices，例如法師 18 級「爐火純青」、20 級「成名法術」）：目前職業（含子職）在此等級已取得的能力。
   * 每項 { featureId, label, level, from（spellbook／class）, use（at-will／once）, recover（short／long）, castingTime, slots: [{ key, ring }] }；
   * key 是存檔鍵（SpellManagement 的職業特性戲法），選好的法術由 spell-sources.js 加進法術清單。
   */
  function getClassSpellChoices(className, level, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return getClassFeatureRules(className, subclassId)
      .filter(feature => numericLevel >= feature.level && feature.spellChoices)
      .map(feature => Object.freeze({
        featureId: feature.id,
        label: feature.name,
        level: feature.level,
        from: feature.spellChoices.from,
        use: feature.spellChoices.use,
        recover: feature.spellChoices.recover || "long",
        castingTime: feature.spellChoices.castingTime || "",
        ...(feature.spellChoices.defaultCantrip ? { defaultCantrip: feature.spellChoices.defaultCantrip } : {}),
        slots: Object.freeze(feature.spellChoices.rings.map((ring, index) => Object.freeze({ key: feature.spellChoices.keys[index], ring })))
      }));
  }

  /** 所有職業（含全部子職）的能力自選法術存檔鍵；SpellManagement 依此接受這些鍵，職業選項記憶依此分辨所屬職業。 */
  function getClassSpellChoiceKeys(className) {
    const all = typeof classRules === "undefined" ? {} : classRules;
    return Object.values(all).filter(rules => !className || rules.id === className)
      .flatMap(rules => [...rules.features, ...rules.subclasses.flatMap(subclass => subclass.features)])
      .flatMap(feature => feature.spellChoices?.keys || []);
  }

  /** 職業的熟練機制資料（proficiencies：武器類別、護甲訓練、職業工具）；沒有時回傳 null。 */
  function getClassProficiencies(className) {
    return getClassRules(className)?.proficiencies || null;
  }

  /** 選擇在指定等級的數量：數字，或特性表欄位在該等級的值（未達最低等級時為 0）。 */
  function getClassPickCount(className, pick, level) {
    return typeof pick.count === "number" ? pick.count : getClassProgressionValue(className, pick.count, level) ?? 0;
  }

  /**
   * 角色在此等級已取得的選擇（內容檔能力的 picks，含目前子職）；kind 有值時只列該種類。
   * 每項為 { feature, pick, count }，count 是目前等級的數量，pick.fields 是存檔欄位 ID（可能比 count 多）。
   */
  function getClassPicks(className, level, { kind, subclassId } = {}) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return getClassFeatureRules(className, subclassId)
      .filter(feature => feature.picks && numericLevel >= feature.level)
      .flatMap(feature => feature.picks.filter(pick => !kind || pick.kind === kind)
        .map(pick => ({ feature, pick, count: getClassPickCount(className, pick, numericLevel) })));
  }

  /**
   * 此等級生效的 grants：能力層（取得能力即生效）與勾選中的選項（isChecked(選項 ID) 為 true）。
   * 每項為 { feature, option, grants }，能力層的 option 為 null。
   */
  function getClassGrants(className, level, isChecked = () => false, subclassId) {
    const numericLevel = Number.parseInt(level, 10) || 0;
    return getClassFeatureRules(className, subclassId).filter(feature => numericLevel >= feature.level).flatMap(feature => [
      ...(feature.grants ? [{ feature, option: null, grants: feature.grants }] : []),
      ...(feature.options || []).filter(option => option.grants && isChecked(option.id)).map(option => ({ feature, option, grants: option.grants }))
    ]);
  }

  // 內容檔 values 公式：數字、NdM 骰子、四則運算、max()／min()／floor()／ceil() 與 {數值}。
  // 結果是數字，或骰子加常數（{ dice: [{ count, sides }], constant, hasConstant }），顯示為「1d8 + 3」。
  const isDiceValue = value => typeof value === "object" && value !== null;
  const evaluateClassFormula = (formula, resolveName) => UserFormulas.classValue(formula, resolveName);

  function formatClassFormulaValue(value) {
    if (!isDiceValue(value)) return String(value);
    const dice = value.dice.map(item => `${item.count}d${item.sides}`).join(" + ");
    if (!value.hasConstant || !dice) return dice || String(value.constant);
    return `${dice} ${value.constant < 0 ? "-" : "+"} ${Math.abs(value.constant)}`;
  }

  // context：{ level, levelBlank, abilityScores: { str: "14", … } }。
  // 屬性值空白或無效時調整值視為 0、未填等級時視為 1，並記錄為 blank（values 的 blank 決定顯示）。
  function createClassValueScope(className, context = {}) {
    const rules = getClassRules(className);
    const level = Number.parseInt(context.level, 10) || 1;
    const state = { blank: false };
    const resolving = new Set();
    const resolveName = name => {
      if (name === "level") {
        if (context.levelBlank) state.blank = true;
        return level;
      }
      // context.proficiencyBonus：角色卡算好的熟練加值（含魔法物品，sheet-checks.js 的 getProficiencyBonus）；沒給時依等級。
      if (name === "proficiencyBonus") return Number.isFinite(context.proficiencyBonus) ? context.proficiencyBonus : calculateProficiencyBonus(level);
      if (Object.hasOwn(ABILITY_MODIFIER_TOKENS, name)) {
        const raw = String(context.abilityScores?.[ABILITY_MODIFIER_TOKENS[name]] ?? "").trim();
        if (!/^[+-]?\d+$/u.test(raw)) {
          state.blank = true;
          return 0;
        }
        return calculateAbilityModifier(raw);
      }
      if (Object.hasOwn(rules?.progression || {}, name)) return getClassProgressionValue(className, name, level) ?? 0;
      const entry = rules?.values?.[name];
      if (entry === undefined || entry.byLevel || resolving.has(name)) throw new Error(`${className}：無法計算 {${name}}`);
      resolving.add(name);
      try {
        return evaluateClassFormula(entry.formula ?? entry, resolveName);
      } finally {
        resolving.delete(name);
      }
    };
    return { rules, level, state, resolveName };
  }

  /** 計算職業 values 或特性表欄位的數值（數字，或骰子加常數的物件）；無法計算時回傳 null。 */
  function evaluateClassValue(className, name, context = {}) {
    try {
      return createClassValueScope(className, context).resolveName(name);
    } catch (error) {
      return null;
    }
  }

  /**
   * 跑團顯示的職業數值文字（職業內容檔文字中的 {名稱|…}）：特性表欄位套用欄位的 format；
   * values 公式套用 format；byLevel 文字取目前等級。回傳 null 表示保留職業頁文字
   * （未達等級、欄位為「-」，或屬性值／等級未填且 blank 為 keep）。
   */
  function getClassValueText(className, name, context = {}) {
    const scope = createClassValueScope(className, context);
    const { rules, level, state } = scope;
    if (name === "level" || name === "proficiencyBonus") return String(scope.resolveName(name));
    if (!rules) return null;
    const column = rules.progression?.[name];
    if (column) {
      const value = getClassProgressionValue(className, name, level);
      if (value === null) return null;
      return column.format ? column.format.replace("{}", String(value)) : String(value);
    }
    const entry = rules.values?.[name];
    if (entry === undefined || (entry.minLevel && level < entry.minLevel)) return null;
    if (entry.displayFrom === "spellSaveDc" && context.getSpellSaveDc) {
      const dc = context.getSpellSaveDc();
      if (Number.isInteger(dc)) return entry.format.replace("{}", String(dc));
      return entry.blank && entry.blank !== "keep" ? entry.blank : null;
    }
    if (entry.byLevel) {
      let text = null;
      for (const [from, item] of Object.entries(entry.byLevel)) if (Number(from) <= level) text = item;
      return text;
    }
    // 只引用一個特性表欄位（例如 { formula: "{rageUses}", format: "{} 次" }）且該欄位為「-」時保留職業頁文字。
    const onlyColumn = String(entry.formula ?? entry).match(/^\{([A-Za-z][A-Za-z0-9]*)\}$/)?.[1];
    if (onlyColumn && Object.hasOwn(rules.progression || {}, onlyColumn) && getClassProgressionValue(className, onlyColumn, level) === null) return null;
    let value;
    try {
      value = scope.resolveName(name);
    } catch (error) {
      return null;
    }
    if (state.blank && entry.blank !== undefined) return entry.blank === "keep" ? null : entry.blank;
    const text = formatClassFormulaValue(value);
    return entry.format ? entry.format.replace("{}", text) : text;
  }

  /** 跑團數值名稱是否由職業資料提供（回歸檢查用）。 */
  function hasClassValue(className, name) {
    const rules = getClassRules(className);
    return name === "level" || name === "proficiencyBonus"
      || Object.hasOwn(rules?.progression || {}, name) || Object.hasOwn(rules?.values || {}, name);
  }

  /**
   * 準備法術數量上限：getPreparedSpellLimit(職業 ID, 職業等級)（舊寫法，不看子職），或 getPreparedSpellLimit({ classId, level, subclassId })。
   * 職業特性表有 preparedSpells 欄時照它；子職讓職業施法（B2）時照子職的設定（子職取得的等級以前 null）；都沒有時 null。
   */
  function getPreparedSpellLimit(classOrEntry, level) {
    const entry = toSpellcastingEntry(classOrEntry, level);
    if (!Number.isInteger(entry.level)) return null;
    if (Object.hasOwn(getClassRules(entry.classId)?.progression || {}, "preparedSpells")) {
      const limit = getClassProgressionValue(entry.classId, "preparedSpells", entry.level);
      return limit?.formula ? evaluatePreparedFormula(limit.formula, entry) : limit;
    }
    const casting = getSubclassSpellcastingRules(entry.classId, entry.subclassId);
    if (!casting || getClassEntrySpellcasting(entry) === "none") return null;
    return getValueByLevel(casting.prepared, entry.level);
  }

  // 自創主職用公式寫的準備法術數：看目前的屬性（含魔法物品），空白照其他計算當 10。算不出來是 0。
  function evaluatePreparedFormula(formula, entry) {
    const result = globalScope.UserContent?.evaluatePassiveFormula?.(formula, entry.classId, { classLevel: entry.level,
      proficiencyBonus: globalScope.getProficiencyBonus?.(),
      abilityModifier: id => {
        const score = Number.parseInt(getEffectiveAbilityValue(id), 10);
        return calculateAbilityModifier(Number.isInteger(score) ? score : 10);
      } });
    return result?.ok ? Math.max(0, result.value) : 0;
  }

  /** 戲法數量上限：寫法同 getPreparedSpellLimit()；職業特性表的 cantrips 欄，或子職施法設定的戲法（沒有時 0）。 */
  function getClassCantripLimit(classOrEntry, level) {
    const entry = toSpellcastingEntry(classOrEntry, level);
    if (!Number.isInteger(entry.level) || entry.level < 1) return 0;
    // Origin/ability cantrips are independent sources and do not enlarge the spellcasting allowance.
    if (Object.hasOwn(getClassRules(entry.classId)?.progression || {}, "cantrips")) {
      return getClassProgressionValue(entry.classId, "cantrips", entry.level) || 0;
    }
    const casting = getSubclassSpellcastingRules(entry.classId, entry.subclassId);
    if (!casting || getClassEntrySpellcasting(entry) === "none") return 0;
    return getValueByLevel(casting.cantrips, entry.level) || 0;
  }

  /** 將屬性值換算成屬性調整值；無效輸入視為 0。 */
  function calculateAbilityModifier(score) {
    const numericScore = Number(score);
    if (!Number.isFinite(numericScore)) return 0;
    return Math.floor((numericScore - 10) / 2);
  }

  // 一般購點允許保留餘額，快速創角須用完。兩者共用成本，無效值不能視為免費。
  function getPointBuyCost(scores) {
    const { costs } = CoreRules.pointBuy;
    return Object.keys(CoreRules.abilities).reduce((total, key) => total + (costs[scores?.[key]] ?? Infinity), 0);
  }

  function canIncreasePointBuyScore(score, spent) {
    const { costs, max, budget } = CoreRules.pointBuy;
    return score < max && spent + costs[score + 1] - costs[score] <= budget;
  }

  /** 取得職業生命骰資料：Y 為一級生命值，Z 為後續每級固定生命值。 */
  function getHitDiceValues(className) {
    const hitDie = getClassRules(className)?.hitDie;
    return hitDie ? Object.freeze({ Y: hitDie, Z: hitDie / 2 + 1 }) : { Y: 0, Z: 0 };
  }

  /** 職業或子職能力的顯示名稱（計算說明用；規則判斷仍用能力 ID）。 */
  function getClassFeatureName(className, featureId, subclassId) {
    return getClassFeatureRules(className, subclassId).find(feature => feature.id === featureId)?.name || "";
  }

  /**
   * 最大生命值的算式明細，calculateCharacterMaxHp 與計算說明視窗共用：{ total, hitDie, level, rows }。
   * rows 為 [{ label, detail, expression, value }]，不符合條件的加值不列；體質調整值一定列。
   * magicHitPointSources 是 [{ label, perLevel }]（getActiveMagicEffects().sources 的 hitPointsPerLevel），沒給時以「魔法物品」一行顯示。
   * effectHitPoints 是效果來源的最大 HP（getActiveEffectHitPoints()）。
   */
  function getCharacterMaxHpBreakdown(options = {}) {
    const className = String(options.className || "").trim();
    const level = Number.parseInt(options.level, 10);
    const normalizedLevel = Number.isFinite(level) && level > 0 ? level : 1;
    const constitutionModifier = calculateAbilityModifier(options.constitutionScore);
    const { Y: firstLevelHp, Z: laterLevelHp } = getHitDiceValues(className);
    const rows = [];
    const add = (label, detail, expression, value) => rows.push({ label, detail, expression, value });
    // 兼職（C5）：options.classes 是 getCharacterClassEntries()（第一筆是起始職業）；兩筆以上時每個職業照自己的生命骰，
    // 只有起始職業拿 1 級 HP。沒給或只有一筆時照單職業的算法，明細逐字不變。
    const classes = (Array.isArray(options.classes) ? options.classes : []).filter(entry => getClassRules(entry?.classId));
    const missingStart = options.classes?.[0]?.missing === true;
    const multiclass = classes.length > 1 || missingStart;

    if (multiclass) {
      const starting = missingStart ? null : classes[0];
      if (starting) {
        const startingName = getClassRules(starting.classId).name;
        const { Y: startY, Z: startZ } = getHitDiceValues(starting.classId);
        add("1 級：生命骰最大值", `起始職業${startingName} D${startY} 的最大值`, String(startY), startY);
        if (starting.level > 1) {
          add(`${startingName} 2 級起每級固定值`, `${startY} ÷ 2 + 1 = ${startZ}，共 ${starting.level - 1} 個等級`,
            `${startZ} × ${starting.level - 1}`, startZ * (starting.level - 1));
        }
      }
      (missingStart ? classes : classes.slice(1)).forEach((entry) => {
        const { Y, Z } = getHitDiceValues(entry.classId);
        add(`${getClassRules(entry.classId).name}每級固定值`, `${Y} ÷ 2 + 1 = ${Z}，共 ${entry.level} 個等級`, `${Z} × ${entry.level}`, Z * entry.level);
      });
      add("體質調整值 × 總等級", "", `${formatSignedValue(constitutionModifier) || "0"} × ${normalizedLevel}`, constitutionModifier * normalizedLevel);
    } else {
      // 生命骰的種類寫大寫「D10」（同數值頁與跑團的生命骰；骰式照舊小寫，C7 統一）。
      add("1 級：生命骰最大值", `D${firstLevelHp} 的最大值`, String(firstLevelHp), firstLevelHp);
      if (normalizedLevel > 1) {
        add("2 級起每級固定值", `${firstLevelHp} ÷ 2 + 1 = ${laterLevelHp}，共 ${normalizedLevel - 1} 個等級`,
          `${laterLevelHp} × ${normalizedLevel - 1}`, laterLevelHp * (normalizedLevel - 1));
      }
      add("體質調整值 × 等級", "", `${formatSignedValue(constitutionModifier) || "0"} × ${normalizedLevel}`, constitutionModifier * normalizedLevel);
    }

    const race = getRaceRules(options.race);
    const racePerLevel = race?.hpPerLevel || 0;
    if (racePerLevel) {
      const traitNames = (race.traits || []).filter(trait => trait.hpPerLevel).map(trait => trait.name);
      add(traitNames.join("、") || race.name, `種族：每級 +${racePerLevel}`, `${racePerLevel} × ${normalizedLevel}`, racePerLevel * normalizedLevel);
    }
    // 龍族體魄：「每當你提升一個術士等級」，看術士的職業等級（兼職時術士可能不是起始職業）。
    if (multiclass) {
      const sorcerer = classes.find(entry => entry.classId === "sorcerer");
      if (sorcerer && hasClassFeature("sorcerer", "sorcerer-draconic-resilience", sorcerer.level, sorcerer.subclassId)) {
        add(getClassFeatureName("sorcerer", "sorcerer-draconic-resilience", sorcerer.subclassId), "子職：每個術士等級 +1", `1 × ${sorcerer.level}`, sorcerer.level);
      }
    } else if (hasClassFeature(className, "sorcerer-draconic-resilience", normalizedLevel, options.subclass)) {
      add(getClassFeatureName(className, "sorcerer-draconic-resilience", options.subclass), "子職：每級 +1", `1 × ${normalizedLevel}`, normalizedLevel);
    }
    // 效果來源的最大 HP（getActiveEffectHitPoints()，含內容檔專長強韌體魄的每級 +2）：每級的照職業等級（子職）或角色等級，固定的直接加。
    (Array.isArray(options.effectHitPoints) ? options.effectHitPoints : []).forEach((item) => {
      if (Number.isInteger(item.fixed) && item.fixed) {
        add(item.name, `${item.kindLabel}：固定 +${item.fixed}`, String(item.fixed), item.fixed);
        return;
      }
      if (!Number.isInteger(item.perLevel) || !item.perLevel) return;
      const level = Number.isInteger(item.classLevel) && item.classLevel > 0 ? item.classLevel : normalizedLevel;
      const levelText = item.classLevel && item.classLabel ? `（${item.classLabel}等級）` : "";
      add(item.name, `${item.kindLabel}：每級 +${item.perLevel}${levelText}`, `${item.perLevel} × ${level}`, item.perLevel * level);
    });
    // 魔法物品的每級生命值上限加值（狂戰斧，getActiveMagicEffects().hitPointsPerLevel）。
    const magicPerLevel = Number(options.magicHitPointsPerLevel) || 0;
    const hpSources = options.magicHitPointSources || [];
    hpSources.filter(source => source.fixed).forEach(source =>
      add(source.label, "魔法物品：固定加值", formatSignedValue(source.fixed), source.fixed));
    const magicSources = hpSources.filter(source => source.perLevel);
    const listed = magicSources.reduce((sum, source) => sum + source.perLevel, 0) === magicPerLevel
      ? magicSources : magicPerLevel ? [{ label: "魔法物品", perLevel: magicPerLevel }] : [];
    listed.forEach(source => add(source.label, `魔法物品：每級 ${formatSignedValue(source.perLevel)}`,
      `${source.perLevel} × ${normalizedLevel}`, source.perLevel * normalizedLevel));

    return { total: rows.reduce((sum, row) => sum + row.value, 0), hitDie: firstLevelHp, level: normalizedLevel, rows,
      // 各職業的生命骰（C4 的生命骰視窗也可以用）；單職業時是起始職業一筆。
      classes: (multiclass ? classes : [{ classId: className, level: normalizedLevel }]).filter(entry => getClassRules(entry.classId))
        .map(entry => ({ classId: entry.classId, name: getClassRules(entry.classId).name, level: entry.level, hitDie: getHitDiceValues(entry.classId).Y })) };
  }

  /** 計算最大生命值，包含矮人與術士的專案既有加值規則（明細見 getCharacterMaxHpBreakdown）。 */
  function calculateCharacterMaxHp(options = {}) {
    return getCharacterMaxHpBreakdown(options).total;
  }

  /** 將生命值輸入四捨五入並限制在 0～999；空值或無效值回傳空字串。 */
  function clampHpValue(rawValue) {
    if (rawValue === "" || rawValue === null || rawValue === undefined) return "";
    const numeric = Number(rawValue);
    if (!Number.isFinite(numeric)) return "";
    const rounded = Math.round(numeric);
    return String(Math.min(999, Math.max(0, rounded)));
  }

  /** 只接受目前角色卡支援的「小型」與「中型」體型。 */
  function normalizeCharacterSize(value) {
    return value === "小型" || value === "中型" ? value : "";
  }

  /** 種族可選體型超過一種時（例如人類、提夫林），角色卡顯示體型選單。 */
  function canChooseCharacterSize(race) {
    return (getRaceRules(race)?.sizes.length || 0) > 1;
  }

  /** 優先使用種族固定體型；可選體型或沒有種族時採用經驗證的備用值。 */
  function getCharacterSizeForRace(race, fallbackSize = "") {
    const sizes = getRaceRules(race)?.sizes || [];
    return sizes.length === 1 ? sizes[0] : normalizeCharacterSize(fallbackSize);
  }

  /** 依角色等級計算 1～20 級的熟練加值。 */
  function calculateProficiencyBonus(level) {
    const numericLevel = Number.parseInt(level, 10);
    if (numericLevel >= 17) return 6;
    if (numericLevel >= 13) return 5;
    if (numericLevel >= 9) return 4;
    if (numericLevel >= 5) return 3;
    return 2;
  }

  /**
   * 萬事通（SRD）只加在沒有熟練、也沒有因為其他原因加上熟練加值的技能檢定（先攻不加；使用者 2026-11-30 決定）：hasProficiency 傳這兩種情況。
   * proficiencyBonus 可傳角色卡算好的熟練加值（含魔法物品），沒給時依等級。
   */
  function getJackOfAllTradesBonus(className, level, hasProficiency = false, proficiencyBonus) {
    if (className !== "bard" || !(Number.parseInt(level, 10) >= 2) || hasProficiency) return 0;
    return Math.floor((Number.isFinite(proficiencyBonus) ? proficiencyBonus : calculateProficiencyBonus(level)) / 2);
  }

  // 資源說明（resource.note）中的 {名稱} 換成目前數值。
  function formatClassResourceNote(className, note, context) {
    return note.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (all, name) => {
      const value = evaluateClassValue(className, name, context);
      return value === null ? all : formatClassFormulaValue(value);
    });
  }

  // 短休特殊恢復（resource.restChoice，例如奧術回想、術法復甦、自然恢復）：恢復的內容與總量取自職業內容檔。
  function getClassResourceRestChoice(className, restChoice, context) {
    if (!restChoice) return null;
    const budget = evaluateClassValue(className, restChoice.budget, context);
    if (restChoice.restores === "points") {
      return { when: restChoice.when, effect: "points", targetKey: restChoice.target, budget };
    }
    return { when: restChoice.when, effect: "spellSlots", budget, ...(restChoice.maxSlotLevel ? { maximumSlotLevel: restChoice.maxSlotLevel } : {}) };
  }

  // 上限和恢復量只能是 0～999 的整數。缺少來源時不建立可用次數，也不當作全部恢復。
  function userResourceAmount(rule, owner, values) {
    const result = globalScope.UserContent?.evaluateFormula?.(rule.formula, owner, values);
    return result?.ok && result.kind === "number" && result.value >= 0 && result.value <= 999 ? result.value : null;
  }

  function getUserResourceMaximum(uses, level, proficiency, abilityModifierOf, tableValue, formulaContext) {
    if (uses.kind === "formula") return userResourceAmount(uses, formulaContext?.owner, formulaContext?.values);
    if (uses.kind === "fixed") return uses.count;
    if (uses.kind === "proficiency") return proficiency;
    if (uses.kind === "ability") return Math.max(1, abilityModifierOf(uses.ability));
    if (uses.kind === "abilityFixed") return Math.max(uses.minimum || 0, abilityModifierOf(uses.ability) + uses.bonus);
    if (tableValue === undefined) {
      tableValue = 0;
      if (uses.stages) {
        for (const stage of uses.stages) if (stage.level <= level) tableValue = stage.value;
      } else {
        for (const [from, value] of Object.entries(uses.byLevel || {})) if (Number(from) <= level) tableValue = value;
      }
    }
    const amount = Number.isInteger(tableValue) ? tableValue : 0;
    return uses.kind === "abilityTable" ? Math.max(uses.minimum || 0, abilityModifierOf(uses.ability) + amount) : amount;
  }

  /**
   * 依目前職業、種族、等級與屬性計算跑團模式應顯示的內建資源。
   * level 是總等級（種族資源、熟練加值、最佳旅伴看這個）。職業資源（兼職 C7）逐一看 options.classEntries
   * （getCharacterClassEntries() 的形狀 [{ classId, level, subclassId }]），每個職業用自己的職業等級與子職；
   * 沒給 classEntries 時照舊從 className／level／subclass 組一筆。職業資源的 spec 另帶 classId（跑團資源區依職業分組）；
   * 兩個以上職業的資源標籤相同時（牧師與聖騎士的引導神力），標籤後加「（職業名）」。
   */
  function getCharacterResourceSpecs(options = {}) {
    const className = String(options.className || "").trim();
    const race = String(options.race || "").trim();
    const level = Number.parseInt(options.level, 10);
    if (!Number.isInteger(level) || level < 1) return [];
    const classEntries = Array.isArray(options.classEntries)
      ? options.classEntries.filter(entry => entry && getClassRules(entry.classId))
        .map(entry => ({ classId: entry.classId, level: Number.parseInt(entry.level, 10) || 0, subclassId: entry.subclassId }))
      : (className ? [{ classId: className, level, subclassId: options.subclass }] : []);
    // options.proficiencyBonus：角色卡算好的熟練加值（含魔法物品）；沒給時依等級。
    const proficiency = Number.isFinite(options.proficiencyBonus) ? options.proficiencyBonus : calculateProficiencyBonus(level);
    const resources = [];
    // longRest：長休恢復的次數，預設全部；內容檔 recover.long 寫數字時只恢復該次數（高等神聖干預的等待每次長休減 1）。
    const recovery = (shortRest = null, longRest = "all") => Object.freeze({ shortRest, longRest });
    const addUses = (key, label, maximum, recoveryNote, shortRest = null, restChoice = null, longRest = "all", counter = false) => resources.push({
      key,
      kind: "uses",
      label,
      // 頑強狂暴等計數器只記錄已使用次數，勾滿仍須留一格供玩家手動增加。
      maximum: counter ? Math.max(maximum, (globalScope.TabletopMode?.getBuiltInResourceSpent?.(key) || 0) + 1) : maximum,
      ...(counter ? { counter: true } : {}),
      recoveryNote,
      target: Object.freeze({ type: "builtIn", key }),
      recovery: recovery(shortRest, longRest),
      restChoice: restChoice && Object.freeze(restChoice)
    });
    const addPoints = (key, label, maximum, recoveryNote, shortRest = null, longRest = "all") => resources.push({
      key,
      kind: "points",
      label,
      maximum,
      recoveryNote,
      target: Object.freeze({ type: "builtIn", key }),
      recovery: recovery(shortRest, longRest)
    });

    const recoveryNoteFor = (uses, shortRest, unit = "次") => {
      const fully = uses === 1 ? "回復" : "全回復";
      return shortRest === null ? `長休後${fully}。` : (shortRest === "all" ? `短休或長休後${fully}。` : `短休回 ${shortRest} ${unit}，長休全回。`);
    };

    // 種族資源：種族內容檔各特質的 resource，達到特質等級才出現（次數資源在職業資源之前，勾選框在職業資源之後）。
    const abilityModifierOf = ability => {
      const score = Number.parseInt(options.abilityScores?.[ability] ?? getEffectiveAbilityValue(ability), 10);
      return Math.floor(((Number.isInteger(score) ? score : 10) - 10) / 2);
    };
    // 兼職時總等級與職業等級分開。試算及匯出可指定屬性，不變更目前角色。
    const formulaValues = { 等級: level, 熟練: proficiency };
    for (const [id, name] of Object.entries(EFFECT_ABILITY_LABELS)) {
      const score = Number.parseInt(options.abilityScores?.[id], 10);
      if (!Number.isInteger(score)) continue;
      formulaValues[name + "值"] = score;
      formulaValues[name] = abilityModifierOf(id);
      formulaValues[name + "DC"] = 8 + proficiency + formulaValues[name];
    }
    const userUses = (uses, sourceLevel, owner, values = formulaValues) =>
      getUserResourceMaximum(uses, sourceLevel, proficiency, abilityModifierOf, undefined, { owner, values });
    const raceResourceTraits = (getRaceRules(race)?.traits || []).filter(trait => trait.resource && level >= trait.level);
    const raceUses = uses => uses === "proficiencyBonus" ? proficiency : uses;
    raceResourceTraits.filter(trait => !trait.resource.kind).forEach(({ resource }) => {
      const shortRest = resource.recover?.short ?? null;
      const maximum = resource.userUses ? userUses(resource.userUses, level, race) : raceUses(resource.uses);
      if (maximum > 0) addUses(resource.key, resource.label, maximum, recoveryNoteFor(maximum, shortRest), shortRest);
    });

    // 職業資源：職業內容檔各能力（含子職）的 resource，達到能力等級才出現；每個職業看自己的職業等級（兼職 C7）。
    const abilityScores = { wis: options.wisdomScore ?? 10, cha: options.charismaScore ?? 10 };
    for (const { classId, level: classLevel, subclassId } of classEntries) {
      const valueContext = { level: classLevel, proficiencyBonus: proficiency, abilityScores };
      const classValues = { ...formulaValues, 職業等級: classLevel };
      const first = resources.length;
      const classPools = getClassFeatureRules(classId, subclassId).flatMap(feature => {
        if (classLevel < feature.level) return [];
        if (feature.resources) return feature.resources;
        return feature.resource ? [{ ...feature.resource, label: feature.resource.label || feature.name }] : [];
      });
      for (const resource of classPools) {
        const amount = value => value?.formula ? userResourceAmount(value, resource.formulaOwner, classValues) : value;
        const maximum = resource.userUses ? userUses(resource.userUses, classLevel, resource.formulaOwner, classValues)
          : resource.uses?.byLevel ? getValueByLevel(resource.uses.byLevel, classLevel)
          : typeof resource.uses === "number" ? resource.uses : evaluateClassValue(classId, resource.uses, valueContext);
        if (resource.userUses && !(maximum >= 1)) continue;
        let recover = resource.recover;
        for (const [from, entry] of Object.entries(resource.recoverByLevel || {})) if (Number(from) <= classLevel) recover = entry;
        const shortRest = amount(recover.short ?? null);
        const longRest = amount(recover.long ?? "all");
        const unit = resource.kind === "points" ? "點" : "次";
        const recoveryText = value => value === "all" ? "全回" : value === null ? "公式無法計算，本次不恢復" : value ? "回 " + value + " " + unit : "不恢復";
        const recoveryNote = resource.note ? formatClassResourceNote(classId, resource.note, valueContext)
          : recover.long?.formula || recover.short?.formula
            ? "短休" + (recover.short ? recoveryText(shortRest) : "不恢復") + "，長休" + recoveryText(longRest) + "。"
          : recoveryNoteFor(resource.userUses || resource.uses?.byLevel ? maximum : resource.uses, shortRest, resource.kind === "points" ? "點" : "次");
        const label = resource.label;
        if (resource.kind === "points") addPoints(resource.key, label, maximum, recoveryNote, shortRest, longRest);
        else addUses(resource.key, label, maximum, recoveryNote, shortRest, getClassResourceRestChoice(classId, resource.restChoice, valueContext),
          longRest, resource.kind === "counter");
        const spec = resources[resources.length - 1];
        if (resource.restoreWith) Object.assign(spec, { restoreWith: resource.restoreWith, restoreCost: resource.restoreCost });
        if (recover.short?.formula || recover.long?.formula) spec.formulaRecovery = {
          shortRest: Boolean(recover.short?.formula), longRest: Boolean(recover.long?.formula)
        };
      }
      for (let index = first; index < resources.length; index += 1) resources[index].classId = classId;
    }
    // 同名的職業資源（兩個以上職業，例如牧師與聖騎士的引導神力）：標籤後加「（職業名）」，資源列、休息視窗與確認視窗共用。
    const classLabelOwners = new Map();
    resources.forEach(resource => {
      if (!resource.classId) return;
      if (!classLabelOwners.has(resource.label)) classLabelOwners.set(resource.label, new Set());
      classLabelOwners.get(resource.label).add(resource.classId);
    });
    resources.forEach(resource => {
      if (resource.classId && classLabelOwners.get(resource.label).size > 1) {
        resource.label = `${resource.label}（${getClassRules(resource.classId)?.name || resource.classId}）`;
      }
    });
    // 專長資源：專長規則的 resource（角色卡上的自訂專長，user-content.js；內容檔專長的 resource，feat-content.generated.js；
    // 最佳旅伴這類休息時的選擇仍在下面另外處理），
    // 選了而且可用的專長才出現。featIds 省略時讀角色卡的專長選擇（feat-ui.js 的 getFeatUsageEntries）。
    const featIds = options.featIds ?? (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.value && entry.usable).map(entry => entry.value);
    [...new Set(featIds)].forEach(featId => {
      const resource = getFeatRules(featId)?.resource;
      if (!resource) return;
      const maximum = userUses(resource.uses, level, featId);
      if (!(maximum >= 1)) return;
      const shortRest = resource.recover.short === 0 ? null : resource.recover.short;
      const note = recoveryNoteFor(maximum, shortRest) + (resource.recover.initiative ? "擲先攻時也會恢復。" : "");
      addUses(resource.key, resource.label === featId ? getFeatName(featId) : resource.label, maximum, note, shortRest);
    });
    // 選項庫的次數資源（21.37，user-content.js）：角色符合掛的位置的庫；key <庫 ID>-r，用量在跑團 builtInResourceUsage。
    (globalScope.UserContent?.getOptionLibraryResourceSpecs?.({ proficiency, abilityModifierOf, formulaValues }) || []).forEach(spec => {
      if (spec.points) addPoints(spec.key, spec.label, spec.maximum, spec.note, spec.shortRest, spec.longRest);
      else addUses(spec.key, spec.label, spec.maximum, spec.note, spec.shortRest, null, spec.longRest);
    });
    // Canonical controls are described here; callers only supply existing spell-source identities.
    const addControls = (key, label, ids, shortRest = null) => resources.push({
      key, label, kind: "canonical", maximum: ids.length,
      target: Object.freeze({ type: "checkboxes", ids: Object.freeze(ids) }),
      recovery: recovery(shortRest)
    });
    // 種族的勾選框資源（例如吐息元素）；requiresChoice 的資源在選了血統選項（options.raceChoice）後才出現。
    raceResourceTraits.filter(trait => trait.resource.kind === "checkboxes").forEach(({ resource }) => {
      if (resource.requiresChoice && !options.raceChoice) return;
      addControls(resource.key, resource.label, Array.from({ length: raceUses(resource.uses) }, (_, i) => `${resource.checkbox}${i + 1}`));
    });
    const druid = classEntries.find(entry => entry.classId === "druid");
    // 免費次數屬於自然恢復，長休前未選地貌也要重設。
    if (druid && hasClassFeature("druid", "druid-natural-recovery", druid.level, druid.subclassId)) {
      addControls("druid-natural-recovery-free", "自然恢復（免費施法）", ["druid-natural-recovery-used"]);
    }
    // 法術位（兼職 C6）：短休恢復看「是不是契約法術位」，不看起始職業。spellSlotGroups 每組 { level, ids, pact? }：
    // pact: true 是另一張「契約魔法」卡（兼職時契約＋其他法術位，key pact-slots）；options.slotsArePact 是 true 時一般那幾組就是契約法術位
    // （getCharacterSpellSlots() 的 slotsArePact）。沒給 slotsArePact 時照舊看 className 是不是契術師（舊呼叫端）。
    const slotsArePact = typeof options.slotsArePact === "boolean" ? options.slotsArePact : className === "warlock";
    for (const group of options.spellSlotGroups || []) {
      if (group.pact) addControls("pact-slots", `契約法術位（${group.level} 環）`, [...group.ids], "all");
      else addControls(`spell-slots-${group.level}`, `${group.level} 環法術位`, [...group.ids], slotsArePact ? "all" : null);
    }
    for (const group of options.freeSpellUses || []) {
      addControls(`free-${group.key}`, group.label, [...group.ids], group.shortRest ? "all" : null);
    }
    raceResourceTraits.filter(trait => trait.resource.kind === "inspiration").forEach(({ resource }) => resources.push({
      key: resource.key, label: resource.label, kind: "canonical",
      target: Object.freeze({ type: "checkbox", id: "heroic-inspiration" }),
      recovery: Object.freeze({ shortRest: null, longRest: "grant" })
    }));
    if (options.hasTravelCompanion) resources.push({
      key: "travel-companion", label: getFeatName("最佳旅伴"), kind: "restChoice",
      target: Object.freeze({ type: "state", key: "temporaryHp" }),
      restChoice: Object.freeze({ when: "either", effect: "temporaryHp", level,
        abilities: Object.freeze(["wis", "cha"]) })
    });
    return resources.map(resource => Object.freeze(resource));
  }

  /** 取得指定職業熟練的兩項豁免屬性代號。 */
  function getClassSaveProficiencies(classId) {
    return getClassRules(classId)?.saves || [];
  }

  // 只看傳入的角色選擇，預覽或讀取其他角色時不能沿用畫面上的子職。
  function getFixedClassSpells(entry) {
    const rules = getClassRules(entry?.classId);
    if (!rules || !entry.level) return [];
    const subclass = rules.subclasses.find(item => item.id === entry.subclassId);
    return [...rules.features, ...(subclass?.features || [])].flatMap(feature =>
      entry.level >= feature.level ? (feature.spells || []).filter(spell => entry.level >= (spell.level ?? feature.level)) : []);
  }

  /**
   * 判斷是否具施法能力（規劃稿決定 23）：職業或子職會施法、背景的起源專長是魔法學徒這類（grantsSpellcasting）、會魔法的種族、
   * 另外選了魔法學徒（hasMagicInitiate：專長選擇格或手動專長列，由呼叫端算）、有給予法術（hasGrantedSpells）都算。
   * 職業：classEntries（getCharacterClassEntries() 的形狀，兼職時每一筆都看）優先；只給 className 時，子職與等級取 subclass、level，
   * 沒給的話是角色卡目前的那個職業就照 getCharacterClassEntries()，否則只看職業本身。
   * 職業、背景、種族有一項還沒選（或找不到資料）時不判定，回傳 true。
   */
  function hasSpellcastingCapabilityForSelections(options = {}) {
    const className = String(options.className || "").trim();
    const background = String(options.background || "").trim();
    const raceRule = getRaceRules(String(options.race || "").trim());
    let classEntries;
    if (Array.isArray(options.classEntries)) classEntries = options.classEntries;
    else if (!className) classEntries = [];
    else if (options.subclass !== undefined || options.level !== undefined) classEntries = [{ classId: className, level: options.level, subclassId: options.subclass }];
    else classEntries = [getCharacterClassEntries().find(entry => entry.classId === className) || { classId: className, level: 0, subclassId: "" }];
    const classesKnown = classEntries.length > 0 && classEntries.every(entry => getClassRules(entry?.classId));
    // 內建與自訂背景都看起源專長的 grantsSpellcasting（例如魔法學徒）；未選擇或自訂背景尚未設定時不判定。
    const backgroundRule = getBackgroundRules(background);

    if (classEntries.some(entry => getClassEntrySpellcasting(entry) !== "none")) return true;
    // 固定給予的法術也能施放，但不因此增加職業法表、準備名額或法術位。
    if (classEntries.some(entry => getFixedClassSpells(entry).length)) return true;
    if (getFeatRules(backgroundRule?.feat?.id)?.grantsSpellcasting) return true;
    if (raceRule?.spellcasting) return true;
    if (options.hasMagicInitiate) return true;
    // 給予法術（5b）：自訂專長、子職能力、種族特質或內容檔專長給了法術（玩家還沒選法術也算）。
    if (options.hasGrantedSpells) return true;

    return !(
      classesKnown
      && backgroundRule
      && raceRule
    );
  }

  /** 回傳目前角色卡允許選擇的超魔法數量。 */
  // 超魔法可勾選數量：術士內容檔的 values.metamagicKnown（依等級）；沒給等級時讀角色卡目前等級。
  function getMetamagicSelectionLimit(level) {
    // 沒給等級時看術士的職業等級（呼叫端都只在術士時呼叫）。
    const numericLevel = Number.parseInt(level ?? getCharacterClassLevel("sorcerer"), 10) || 1;
    const value = hasClassValue("sorcerer", "metamagicKnown") ? evaluateClassValue("sorcerer", "metamagicKnown", { level: numericLevel }) : null;
    return Number.isFinite(value) && value > 0 ? value : 2;
  }

  /** 依職業與等級計算魔能祈喚選擇上限；非契術師回傳 0。 */
  function calculateWarlockInvocationSelectionLimit(className, level) {
    if (className !== "warlock") return 0;
    const numericLevel = Number.parseInt(level, 10);
    return getClassProgressionValue(className, "invocations", Number.isFinite(numericLevel) && numericLevel > 1 ? numericLevel : 1) || 0;
  }

  /** 依等級取得武僧武藝傷害骰（特性表「武藝」欄）。 */
  function getMonkMartialArtsDieByLevel(level) {
    const numericLevel = Number(level);
    return getClassValueText("monk", "martialArtsDie", { level: Number.isFinite(numericLevel) && numericLevel >= 1 ? numericLevel : 1 });
  }

  /** 橡棍術的適用武器與傷害骰來自法術目錄；damageType 是玩家選擇的類型。 */
  function getShillelaghWeaponEffect(options = {}) {
    const weaponName = String(options.weaponName || "").trim();
    if (!options.isPrepared) return null;
    const rule = globalScope.SpellCatalog.getPersistentEffect("shillelagh").weaponDamage;
    if (!rule.weapons.includes(weaponName)) return null;

    const normalizeModifier = value => value === null || value === undefined || value === "" ? Number.NaN : Number(value);
    const strengthModifier = normalizeModifier(options.strengthModifier);
    const spellcastingModifier = normalizeModifier(options.spellcastingModifier);
    const availableModifiers = [strengthModifier, spellcastingModifier].filter(Number.isFinite);
    const abilityModifier = availableModifiers.length ? Math.max(...availableModifiers) : 0;
    const level = Number.parseInt(options.level, 10);

    return Object.freeze({
      damageDie: rule.upgrades.reduce((die, step) => level >= step.level ? step.die : die, rule.formula),
      abilityModifier,
      abilityLabel: Number.isFinite(spellcastingModifier) && spellcastingModifier > strengthModifier
        ? "施法"
        : (Number.isFinite(spellcastingModifier) && spellcastingModifier === strengthModifier ? "力量／施法" : "力量"),
      damageType: String(options.damageType || "").trim() || getDamageTypeLabel(rule.originalTypes[weaponName])
    });
  }

  /** 橡棍術一次只套用一把武器；符合時優先選擇主手，否則選擇副手。 */
  function getShillelaghTargetHand(options = {}) {
    if (!options.isPrepared) return null;
    const { weapons } = globalScope.SpellCatalog.getPersistentEffect("shillelagh").weaponDamage;
    if (weapons.includes(String(options.mainHandWeaponName || "").trim())) return "main";
    if (weapons.includes(String(options.offHandWeaponName || "").trim())) return "off";
    return null;
  }

  // 法術環階的上限（SRD 的九環）。各職業實際有幾環法術位全看特性表欄位，這裡只決定陣列長度。
  const MAX_SPELL_SLOT_LEVEL = 9;

  // 法術位相關函式的第一個參數：職業 ID（舊寫法，配等級參數；不看子職）或一筆 { classId, level, subclassId }（getCharacterClassEntries() 的形狀）。
  // 回傳 { classId, level, subclassId }；舊寫法的 level 照原樣（不是整數時法術位是 0），subclassId 是空字串。
  function toSpellcastingEntry(classOrEntry, level) {
    if (classOrEntry && typeof classOrEntry === "object") {
      return { classId: String(classOrEntry.classId || ""), level: Number(classOrEntry.level), subclassId: String(classOrEntry.subclassId || "") };
    }
    return { classId: String(classOrEntry || ""), level: Number(level), subclassId: "" };
  }

  /**
   * 一筆職業（{ classId, level, subclassId }，或職業 ID 加等級）在那個職業等級的施法方式："full"／"half"／"pact"（照職業的內容檔），
   * 或 "third"（職業本身不會施法、子職會：從職業的 subclassLevel 起），其他都是 "none"。子職只在 classRules 的子職帶 spellcasting 時算
   * （內容檔子職與之後的自訂子職；SRD 子職都沒有）。
   */
  function getClassEntrySpellcasting(classOrEntry, level) {
    const entry = toSpellcastingEntry(classOrEntry, level);
    const rules = getClassRules(entry.classId);
    if (!rules) return "none";
    // 自創主職可晚於 1 級才開始施法（spellcastingLevel），在那之前視為不施法。
    if (rules.spellcasting && rules.spellcasting !== "none") return entry.level < rules.spellcastingLevel ? "none" : rules.spellcasting;
    const subclass = entry.subclassId ? rules.subclasses.find(item => item.id === entry.subclassId) : null;
    if (!subclass?.spellcasting || subclass.spellcasting === "none") return "none";
    return Number.isInteger(entry.level) && entry.level >= rules.subclassLevel ? subclass.spellcasting : "none";
  }

  /**
   * 查兼職施法者表用的施法等級（法術位）：全施法＝職業等級、半施法＝除以 2 無條件進位、契約魔法與不施法＝0。
   * 晚於 1 級才開始的半施法（自創主職），兼職時改為無條件捨去。
   * 三分之一施法：單職業（預設）時除以 3 無條件進位，這樣查兼職施法者表就重現子職自己的法術位表（是重現該表的算式，不是規則條文）；
   * multiclass: true（兼職合併法術位，C6 接）時照規劃稿決定 18 除以 3 無條件捨去。子職取得的等級以前是 0。
   */
  function getClassEntryCasterLevel(classOrEntry, levelOrOptions, maybeOptions) {
    const fromEntry = classOrEntry && typeof classOrEntry === "object";
    const entry = toSpellcastingEntry(classOrEntry, fromEntry ? undefined : levelOrOptions);
    const options = (fromEntry ? levelOrOptions : maybeOptions) || {};
    if (!Number.isInteger(entry.level) || entry.level < 1) return 0;
    const progression = getClassEntrySpellcasting(entry);
    if (progression === "full") return entry.level;
    if (progression === "half") {
      const late = options.multiclass && getClassRules(entry.classId).spellcastingLevel > 1;
      return Math[late ? "floor" : "ceil"](entry.level / 2);
    }
    if (progression === "third") return options.multiclass ? Math.floor(entry.level / 3) : Math.ceil(entry.level / 3);
    return 0;
  }

  /** 單職業的三分之一施法在某個職業等級的法術位（固定 9 格；自創子職編輯視窗的預覽用，結果同 getSpellSlotCounts() 的 third）。 */
  function getThirdCasterSpellSlots(classLevel) {
    const level = Number(classLevel);
    return getMulticlassSpellSlots(Number.isInteger(level) && level >= 1 ? Math.ceil(level / 3) : 0);
  }

  /**
   * 取得一個職業的一至九環法術位數量（固定 9 格，沒有的環階為 0）。寫法：getSpellSlotCounts(職業 ID, 職業等級)（舊寫法，不看子職），
   * 或 getSpellSlotCounts({ classId, level, subclassId })。
   * 全施法、半施法照職業的特性表欄位 spellSlots1～spellSlots9，契約魔法（spellcasting: pact）照 spellSlots（數量）與 spellSlotLevel（環階）；
   * 子職的三分之一施法沒有自己的表，照 getClassEntryCasterLevel() 查兼職施法者表。兼職的合併（C6）另外算。
   */
  function getSpellSlotCounts(classOrEntry, level) {
    const entry = toSpellcastingEntry(classOrEntry, level);
    const numericLevel = entry.level;
    const className = entry.classId;
    const rules = getClassRules(className);
    const rings = Array.from({ length: MAX_SPELL_SLOT_LEVEL }, (_, index) => index + 1);
    const progression = getClassEntrySpellcasting(entry);
    if (!Number.isInteger(numericLevel) || !rules || progression === "none") return rings.map(() => 0);
    if (progression === "third") return getMulticlassSpellSlots(getClassEntryCasterLevel(entry));
    if (progression === "pact") {
      const slotLevel = getClassProgressionValue(className, "spellSlotLevel", numericLevel);
      const count = getClassProgressionValue(className, "spellSlots", numericLevel) || 0;
      return rings.map(spellLevel => (spellLevel === slotLevel ? count : 0));
    }
    return rings.map(spellLevel => getClassProgressionValue(className, `spellSlots${spellLevel}`, numericLevel) || 0);
  }

  /**
   * 判斷職業在指定職業等級是否可使用某一法術環階（看法術位）。寫法：classCanAccessSpellLevel(職業 ID, 職業等級, 環階)（舊寫法），
   * 或 classCanAccessSpellLevel({ classId, level, subclassId }, 環階)。戲法看職業特性表有沒有 cantrips 欄。
   */
  function classCanAccessSpellLevel(classOrEntry, levelOrSpellLevel, maybeSpellLevel) {
    const fromEntry = classOrEntry && typeof classOrEntry === "object";
    const entry = toSpellcastingEntry(classOrEntry, fromEntry ? undefined : levelOrSpellLevel);
    const spellLevel = fromEntry ? levelOrSpellLevel : maybeSpellLevel;
    const numericSpellLevel = Number(spellLevel);
    if (!Number.isInteger(numericSpellLevel) || numericSpellLevel < 0 || numericSpellLevel > MAX_SPELL_SLOT_LEVEL) return false;
    if (numericSpellLevel === 0) {
      const rules = getClassRules(entry.classId);
      if (rules?.source === "user") return getClassCantripLimit(entry) > 0;
      if (Object.hasOwn(rules?.progression || {}, "cantrips")) return true;
      // 子職讓職業施法（B2）：子職取得的等級起，設定裡有戲法才算。
      const casting = getSubclassSpellcastingRules(entry.classId, entry.subclassId);
      return Boolean(casting && Object.keys(casting.cantrips || {}).length && getClassEntrySpellcasting(entry) !== "none");
    }

    const slotCounts = getSpellSlotCounts(entry);
    const highestSpellLevel = slotCounts.reduce(
      (highest, count, index) => count > 0 ? index + 1 : highest,
      0
    );
    return numericSpellLevel <= highestSpellLevel;
  }

  // ── 兼職的法術（C6） ──
  // 兼職職業（起始職業以外）的施法屬性存在 __multiclass 那一筆的 options.values（C1 的格式不改）。鍵刻意不是頁面控制項的 ID：
  // C3 若把 options 換入頁面上的控制項，不會撞到起始職業的 #spellcasting-ability。
  const MULTICLASS_SPELLCASTING_ABILITY_KEY = "mc-spellcasting-ability";
  const SPELLCASTING_ABILITY_IDS = Object.freeze(["int", "wis", "cha"]);

  /**
   * 角色會施法的職業：getCharacterClassEntries() 裡施法方式（getClassEntrySpellcasting，看職業＋子職）不是 none 的，
   * 每筆 { classId, level, subclassId, progression }（progression 是 full／half／third／pact）。起始職業在前；state、options 同 getCharacterClassEntries。
   */
  function getCharacterCasterEntries(state, options) {
    return getCharacterClassEntries(state, options).map(entry => ({ ...entry, progression: getClassEntrySpellcasting(entry) }))
      .filter(entry => entry.progression !== "none");
  }

  // 使用者仍保留的主職、兼職包含找不到的作品；這裡只辨認存檔身分，不把缺件算入法術位。
  function getCharacterCustomClassStatus(state) {
    const fromState = state && typeof state === "object";
    const starting = fromState ? state.class : globalScope.document?.getElementById("class")?.value;
    const multiclass = fromState ? state[MULTICLASS_STATE_KEY] : characterMulticlass;
    const others = multiclass?.enabled === true && Array.isArray(multiclass.classes) ? multiclass.classes : [];
    const ids = [starting, ...others.map(entry => entry?.classId)].filter(id => globalScope.UserContent?.isUserClassId?.(id));
    // 可移除的施法來源也要分開保存一般與契約法術位，缺包時不能把一般用量轉扣契約格。
    const missing = ids.some(id => !getClassRules(id)) || getMissingSubclassSources(state).length > 0;
    const selected = fromState ? state.subclass : globalScope.document?.getElementById?.("subclass")?.value;
    const usesPackSlots = (classId, subclassId) => getClassRules(classId)?.subclasses.some(item =>
      item.id === subclassId && item.source === "private" && item.spellcasting === "third");
    return { hasCustom: ids.length > 0 || missing || Boolean(usesPackSlots(starting, selected))
      || others.some(entry => usesPackSlots(entry.classId, entry.subclassId)), missing };
  }

  /**
   * 角色的法術位（兼職合併，MULTICLASS-PLAN 決定 18）：{ slots: [9 格], pact: { level, count } | null, slotsArePact }。
   * - 一般法術位：會施法的職業（契約以外）只有一個時照那個職業自己的表（getSpellSlotCounts，三分之一施法照單職業的算法）；
   *   兩個以上時每個職業的施法等級（全算／÷2 進位／÷3 捨去）相加，查兼職施法者表。
   * - 契約魔法另算（契術師自己的表），不加進施法等級。
   * - 只有契約、沒有一般法術位時（單職業契術師、契術師＋不施法的職業）slots 就是契約法術位、pact 是 null、slotsArePact 是 true
   *   （和以前單職業的樣子相同：契約法術位放在那一環的卡片裡，短休恢復）；兩種都有時 pact 另給（法術頁另一張「契約魔法」卡）。
   * state、options 同 getCharacterClassEntries（法術頁照舊傳 { blank: 0 }：等級空白算 0 級）。
   */
  function getCharacterSpellSlots(state, options) {
    const empty = Array.from({ length: MAX_SPELL_SLOT_LEVEL }, () => 0);
    const casters = getCharacterCasterEntries(state, options);
    const regular = casters.filter(entry => entry.progression !== "pact");
    const pactEntry = casters.find(entry => entry.progression === "pact");
    let slots = empty;
    if (regular.length === 1) slots = getSpellSlotCounts(regular[0]);
    else if (regular.length > 1) {
      slots = getMulticlassSpellSlots(regular.reduce((total, entry) => total + getClassEntryCasterLevel(entry, { multiclass: true }), 0));
    }
    const pactCounts = pactEntry ? getSpellSlotCounts(pactEntry) : empty;
    const pactIndex = pactCounts.findIndex(count => count > 0);
    if (pactIndex < 0) return { slots: [...slots], pact: null, slotsArePact: false };
    if (!slots.some(Boolean)) return { slots: [...pactCounts], pact: null, slotsArePact: true };
    return { slots: [...slots], pact: { level: pactIndex + 1, count: pactCounts[pactIndex] }, slotsArePact: false };
  }

  // 只有提供施法進度的作品能擴充選項。內建施法職業掛上自創子職仍用智感魅。
  function getClassSpellcastingAbilityIds(entry) {
    const rules = getClassRules(entry?.classId);
    const casting = getSubclassSpellcastingRules(entry?.classId, entry?.subclassId);
    const provider = casting ? rules.subclasses.find(item => item.id === entry.subclassId) : rules;
    return provider?.source === "user" && provider.spellcasting && provider.spellcasting !== "none"
      ? Object.keys(CharacterAbilityLabels) : SPELLCASTING_ABILITY_IDS;
  }

  /**
   * 法術屬於某個職業時用的施法屬性（沒選是空字串）：起始職業（classId 空字串或是起始職業）讀角色卡的
   * #spellcasting-ability（state 時讀 state["spellcasting-ability"]），兼職的職業讀那一筆的 options.values["mc-spellcasting-ability"]。
   */
  function getCharacterSpellcastingAbility(classId, state) {
    const fromState = isPlainObject(state);
    const startingClass = fromState ? String(state.class || "") : String(globalScope.document?.getElementById?.("class")?.value || "");
    const valid = (value, entry) => getClassSpellcastingAbilityIds(entry).includes(value) ? value : "";
    if (!classId || classId === startingClass) {
      return valid(fromState ? state["spellcasting-ability"] : globalScope.document?.getElementById?.("spellcasting-ability")?.value,
        getCharacterStartingClassEntry(state));
    }
    const multiclass = fromState ? state[MULTICLASS_STATE_KEY] : characterMulticlass;
    const item = isPlainObject(multiclass) && Array.isArray(multiclass.classes) ? multiclass.classes.find(entry => entry?.classId === classId) : null;
    return valid(item?.options?.values?.[MULTICLASS_SPELLCASTING_ABILITY_KEY], item);
  }

  /**
   * 職業（＋子職）通常用的施法屬性，只用來提示，不自動帶入（12-02）：職業內容檔的 spellcasting.ability，
   * 本身不會施法、子職讓它施法時是子職設定的 ability；都沒有時空字串。entry 是一筆 { classId, subclassId }。
   */
  function getClassUsualSpellcastingAbility(entry) {
    const classId = entry?.classId || "";
    const casting = getSubclassSpellcastingRules(classId, entry?.subclassId || "");
    let ability = casting?.ability || getClassRules(classId)?.spellcastingAbility || "";
    if (!ability && entry?.level) {
      const grants = getFixedClassSpells(entry).filter(spell => spell.castAbility);
      const abilities = new Set(grants.map(spell => spell.castAbility));
      if (abilities.size === 1) ability = grants[0].castAbility;
    }
    return getClassSpellcastingAbilityIds(entry).includes(ability) ? ability : "";
  }

  /** 設定兼職職業（起始職業以外）的施法屬性（法術頁那一列的下拉）；ability 空字串是待選。不合格、沒有這一筆或分享頁回傳 false。 */
  function setCharacterSpellcastingAbility(classId, ability) {
    if (isShareMode()) return false;
    const item = characterMulticlass?.classes?.find(entry => classId && entry.classId === classId);
    if (!item || (ability && !getClassSpellcastingAbilityIds(item).includes(ability))) return false;
    const values = { ...(item.options?.values || {}) };
    if (ability) values[MULTICLASS_SPELLCASTING_ABILITY_KEY] = ability;
    else delete values[MULTICLASS_SPELLCASTING_ABILITY_KEY];
    const record = { values, lists: cloneJson(item.options?.lists || {}) };
    if (!Object.keys(values).length && !Object.keys(record.lists).length) return setCharacterMulticlassOptions(classId, null);
    return setCharacterMulticlassOptions(classId, record);
  }

  /**
   * 職業選項控制項的值（例如大地結社地貌 druid-land）：起始職業讀頁面上的控制項，兼職的職業讀那一筆的 options.values（C1）。
   * 角色沒有這個職業時是空字串。同 getCharacterClassOptionValue()（C7；那支另外吃存檔物件、沒有值時回傳 undefined），這裡只把沒有值換成空字串。
   */
  function getCharacterClassControlValue(classId, controlId) {
    const value = getCharacterClassOptionValue(classId, controlId);
    if (value === undefined || value === null) return "";
    return typeof value === "boolean" ? value : String(value);
  }

  /** 計算聖騎士守護靈氣提供的豁免加值。 */
  function getPaladinAuraSavingThrowBonus(className, level, charismaScore) {
    const numericLevel = Number(level);
    if (className !== "paladin" || !Number.isInteger(numericLevel) || numericLevel < 6) return 0;
    return evaluateClassValue(className, "auraBonus", { level: numericLevel, abilityScores: { cha: charismaScore } }) ?? 0;
  }

  // 目前是否穿甲、持盾（防禦護腕的「沒穿護甲且沒用盾牌」）；未受盾牌訓練也算持盾。
  // handBases：主手、副手的基本款品名（魔法款回基本款，徒手與武僧的「武藝」原樣），給 effects.weapons 與 unarmedStrike 比對。
  function readMagicEffectContext() {
    const field = id => globalScope.document?.getElementById?.(id)?.value || "";
    const armorName = field("armor");
    const armorIsShield = globalScope.isShieldItem?.(armorName) === true;
    const baseName = name => (name && globalScope.getEquipmentBaseName?.(name)) || name;
    return {
      wearingArmor: Boolean(armorName) && !armorIsShield,
      usingShield: armorIsShield || globalScope.isEffectiveEquippedShield?.() === true,
      handBases: { mainHand: baseName(field("mainHand")), offHand: baseName(field("offHand")) }
    };
  }

  /**
   * 荒野形態變身時的裝備格（跑團 combatState.druid.equipment 的 key），對應只寫在這裡：
   * 護甲欄（魔法護甲，或放在護甲欄的盾牌）→ armor；主手（武器、法杖、手持物品）→ main；
   * 副手與主手 2 的盾牌（盾牌、手持物品）→ off；其他穿戴或帶在身上的物品（戒指、斗篷、靴子、艾恩石、背包裡 when: owned 的效果）→ other。
   */
  function getWildShapeEquipmentGroup(entry) {
    if (entry.slot === "armor") return "armor";
    if (entry.slot === "mainHand") return "main";
    if (entry.slot === "offHand" || entry.slot === "shield") return "off";
    return "other";
  }

  /**
   * 魔法物品（含自訂物品）的這一筆目前算不算「生效」：getActiveMagicEffects() 與自訂物品的效果來源（user-content.js）共用。
   * 回傳 { rule, usable, equipped }（usable：使用方式符合；equipped：有基本款的要裝備著，沒有基本款的依使用方式），不算時（目錄沒有、需要同調而沒同調、
   * 荒野形態時那一格沒選穿戴）回傳 null。context.wildShape 同 getActiveMagicEffects()。
   */
  function getMagicItemEntryState(entry, context = {}) {
    const catalog = globalScope.MagicItemCatalog;
    const rule = entry?.magic && catalog ? catalog.get(entry.magic.id) : null;
    if (!rule || (rule.attunement && !entry.attuned)) return null;
    if (context.wildShape && context.wildShape[getWildShapeEquipmentGroup(entry)] !== true) return null;
    const use = catalog.getUse(rule.id);
    const inHand = entry.slot === "mainHand" || entry.slot === "offHand";
    const usable = !((use === "worn" && !entry.worn) || (use === "held" && !inHand) || (use === "wornOrHeld" && !entry.worn && !inHand));
    return { rule, usable, equipped: rule.base ? Boolean(entry.slot) : usable };
  }

  /** 這一筆魔法物品的效果現在算不算（需同調的已同調、穿戴或手持或攜帶符合；見 getMagicItemEntryState）。 */
  function isMagicItemEntryActive(entry, context = {}) {
    return getMagicItemEntryState(entry, context)?.equipped === true;
  }

  // 徒手打擊的攻擊列名稱（index.html 的固定選項「徒手」，武僧是「武藝」）：魔法物品的 unarmedStrike 只加在這一手。
  const UNARMED_ATTACK_NAMES = Object.freeze(["徒手", "武藝"]);

  function emptyMagicHand() {
    return { attack: 0, damage: 0, label: "", sources: [], extraDamage: [], damageType: "", finesse: false, thrown: null, proficiencyAs: [], unarmed: null, notes: [] };
  }

  // 提示的固定說法（hints 的結構化詞）接上自由文字，例如「火焰傷害抗性；懂矮人語。」。
  function formatMagicItemHint(hint) {
    const labels = types => types.map(getDamageTypeLabel).join("、");
    const parts = [
      hint.resistances && `${labels(hint.resistances)}傷害抗性`,
      hint.immunities && `免疫${labels(hint.immunities)}傷害`,
      hint.darkvision && `黑暗視覺 ${hint.darkvision} 呎`,
      hint.languages && `懂${hint.languages.join("、")}`,
      hint.advantage && hint.panel !== "skills" && `${hint.advantage.map(target => target === "先攻" ? "先攻擲骰" : `${target}檢定`).join("、")}有優勢`
    ].filter(Boolean);
    let text = hint.text || "";
    if (hint.range) {
      const { classId, level, base, upgraded } = hint.range;
      text = text.replace("{範圍}", String(getCharacterClassLevel(classId) >= level ? upgraded : base));
    }
    return `${parts.length ? `${parts.join("；")}。` : ""}${text}`;
  }

  /**
   * 目前生效的魔法物品固定加值，規則只在這裡：物品不需同調或已同調才算。
   * - 沒有基本款的物品依使用方式（MagicItemCatalog.getUse()）：worn 要穿上（entry.worn）、held 要放在主手或副手、
   *   wornOrHeld 穿上或放在手上都算、carried 持有就算。有基本款的武器、護甲、盾牌、法杖依下面的裝備位置規則。
   * - hands.mainHand／offHand 的 attack、damage、label：裝備在那一手才算，只影響那一手。
   * - ac.armor、ac.shield：魔法護甲穿著、魔法盾牌持用中才算（盾牌訓練等既有條件由呼叫端判斷）；ac.other 是戒指、斗篷等其他物品。
   * - saves：有基本款的物品持有就算（吉兆之刃不必手持）。
   * - condition held 要裝備在手上，unarmored 要沒穿護甲且沒用盾牌。
   * - spellAttack、spellSaveDc：法術攻擊與法術豁免 DC 加值；自訂裝備必須裝備中。spellDamage、spellHealing 彙總固定加值，治療骰保留在各來源的 spellHealing。
   * - deathSave：死亡豁免原骰的下限（癒合護墜，effects.deathSaveMinimum）與來源物品名稱，條件同技能加值（裝備著才算）。
   * - sources：不靠裝備位置的加值來源 [{ label, ac, saves, spellAttack, spellSaveDc }]，裝備摘要顯示用。
   * - hands 的其他欄位（只影響那一手的武器）：sources [{ label, attack, damage }]（attack、damage 的各來源；label 是來源名稱接起來）、
   *   extraDamage [{ dice, type, label }]（type 為傷害類型 ID 或 weapon）、damageType、finesse、thrown [一般, 遠]、proficiencyAs、
   *   unarmed { dice, type, label, itemId }（這一手是徒手或武藝時的 unarmedStrike）、notes（武器說明的提示文字）。
   *   weapons（射手護腕等）與 unarmedStrike 來自裝備著的物品，依那一手的基本款（context.handBases）套用。
   * - abilities：屬性效果 { str: [{ label, itemId, set }｜{ label, itemId, bonus, max }｜{ label, itemId, setBonus, max, from }], … }，
   *   物品生效（已同調；有基本款的要裝備著，沒有基本款的依使用方式；效果寫 when: owned 時持有就算）才列；有效值由 getEffectiveAbilityScore() 計算。
   * - hints：提示 [{ uid, label, panel, group, detail, otherDetail, advantage, resistances, immunities, darkvision }]，同一件物品在同一處、同一組合成一筆；panel 為 overview、skills、weapons 或 spells，
   *   otherDetail 是 detail 去掉抗性、免疫的部分（跑團另有合併的「抗性」「免疫」行，物品的提示行只列其他部分）；
   *   group 是跑團的分組（內容檔 hint.group：defense 防禦，空字串＝能力提醒）。
   *   resistances、immunities（傷害類型 ID）與 darkvision（呎，沒有是 0）是提示的原值，給跑團合併用，文字照 detail。
   *   有基本款的物品要裝備著（拿在手上或穿著），沒有基本款的依使用方式；hint.when 為 owned 時持有就算。
   * - skills（技能 ID → 加值）、checks（所有屬性檢定）、proficiencyBonus、hitPointsPerLevel：條件同 saves 以外的一般效果
   *   （hitPoints.when 為 owned 時持有就算）；來源也列在 sources（skills、checks、proficiencyBonus、hitPointsPerLevel 欄位）。
   * - weaponProficiencies：effects.proficiencies 的武器品名（射手護腕）。unarmoredAc：沒穿護甲時的基礎 AC（取最高，0 為沒有）。
   * - speed、initiative：速度與先攻加值（自訂物品的奇物，第 7c 步），條件同技能加值；來源也列在 sources（speed、initiative 欄位）。
   *   effects.acCondition 為 unarmored 時，這件物品的 AC 加值只在沒穿護甲也沒拿盾牌時算（自訂物品的奇物）。
   * - unarmedStrike：穿戴中物品的徒手打擊效果 { dice, type, label, itemId, attack, damage }（取第一件），不看手上拿什麼；
   *   動作面板的徒手說明用（兩手沒選徒手時也要算得出來），攻擊列仍讀 hands 的 unarmed。
   * - armor：穿著中的魔法護甲本身 { trained, noStrengthRequirement, noStealthDisadvantage }。
   * - movement：{ swim, climb, fly: [{ value, label }]（value 為呎數或 "speed"）, hover: [物品名稱], minimum: 0, ignoreArmorStrength: [物品名稱] }。
   * - actions：能力（跑團按鈕）[{ uid, itemId, label, action, pool, alsoPool? }]：action 是 YAML 的 actions 一筆，pool 是它扣的次數池（Inventory.getCharges() 的一筆，含 left）或 null，
   *   alsoPool 是另外再扣 1 次的池；action.spell 是從物品施放的法術（跑團法術頁的「物品」分組，tabletop-spells.js 的 getItemSpellEntries）。
   *   條件同提示（action.when 為 owned 時持有就算；action.option 要選了那個選項），同一種物品的同一個能力只列第一件。
   * context 可傳 { wearingArmor, usingShield, handBases }，省略的欄位讀目前的裝備欄位。
   * context.wildShape 為 { armor, main, off, other }（荒野形態的跑團畫面，變身時每一格是否選「穿戴」）：物品依所在的格子
   * （getWildShapeEquipmentGroup）生效，那一格選穿戴時照平常規則算，融入或掉落時整件不算（含 when: owned 的效果）。
   */
  function getActiveMagicEffects(context = {}) {
    const result = {
      hands: { mainHand: emptyMagicHand(), offHand: emptyMagicHand() },
      ac: { armor: 0, shield: 0, other: 0 },
      saves: 0,
      spellAttack: 0,
      spellSaveDc: 0,
      spellDamage: 0,
      spellHealing: 0,
      sources: [],
      abilities: {},
      hints: [],
      rollHints: [],
      skills: {},
      checks: 0,
      proficiencyBonus: 0,
      hitPointsPerLevel: 0,
      hitPointsFixed: 0,
      speed: 0,
      initiative: 0,
      weaponProficiencies: [],
      unarmoredAc: 0,
      unarmedStrike: null,
      armor: { trained: false, noStrengthRequirement: false, noStealthDisadvantage: false },
      movement: { swim: [], climb: [], fly: [], hover: [], minimum: 0, ignoreArmorStrength: [] },
      deathSave: { minimum: 0, sources: [] },
      actions: []
    };
    const addHandBonus = (hand, label, attack, damage) => {
      if (!attack && !damage) return;
      hand.attack += attack || 0;
      if (typeof damage === "string") {
        hand.extraDamage.push({ dice: damage, type: "weapon", label });
        damage = 0;
      }
      hand.damage += damage || 0;
      hand.sources.push({ label, attack: attack || 0, damage: damage || 0 });
      hand.label = hand.sources.map(source => source.label).join("、");
    };
    const catalog = globalScope.MagicItemCatalog;
    const inventory = globalScope.Inventory;
    if (!catalog || !inventory) return result;
    const entries = inventory.entries();
    if (!entries.length) return result;
    context = { ...readMagicEffectContext(), ...context };
    const handBases = context.handBases || {};
    entries.forEach((entry) => {
      // 需要同調的要同調；荒野形態：物品所在的那一格（護甲、主手、副手、其他）變身時選了穿戴才生效（getMagicItemEntryState）。
      const entryState = getMagicItemEntryState(entry, context);
      if (!entryState) return;
      const { rule } = entryState;
      // 裝備種類：自訂物品的新武器、新護甲不在商店目錄，經 getEquipmentKind() 認得（7c 審查）。
      const kind = inventory.getEquipmentKind?.(entry.itemId) || inventory.getCatalogItem(entry.itemId)?.kind;
      // 有基本款的物品要裝備著（拿在手上或穿著）；沒有基本款的依使用方式。
      const { equipped, usable } = entryState;
      const selection = inventory.getMagicSelection(entry);
      const label = inventory.getLabel(entry);
      const hand = result.hands[entry.slot] || null;
      // 彈藥裝在箭袋等容器裡，沒有手持欄位。提示與加值都只給使用這種彈藥的武器。
      const ammunition = entry.ammo && entry.quantity > 0 && inventory.getAmmunitionType(entry.itemId);
      const ammoHands = ammunition ? Object.keys(result.hands)
        .filter(slot => inventory.getWeaponAmmunition(handBases[slot]) === ammunition)
        .map(slot => result.hands[slot]) : [];
      catalog.getHints(rule.id, selection).forEach((hint) => {
        if (hint.when !== "owned" && !equipped && !(hint.panel === "weapon" && ammoHands.length)) return;
        if (hint.requiresPool && !inventory.getCharges(entry).some(pool => pool.id === hint.requiresPool && pool.left > 0)) return;
        const panel = hint.panel || "overview";
        const detail = formatMagicItemHint(hint);
        // 分頁顯示時會合併同一物品的提示，擲骰則只列這次檢定相關的原始條件。
        if (hint.roll) result.rollHints.push({ name: label, detail, slot: entry.slot, roll: hint.roll });
        if (panel === "weapon") {
          if (hand) hand.notes.push(detail);
          ammoHands.forEach(target => target.notes.push(detail));
          return;
        }
        const group = hint.group || "";
        // 跑團的「抗性」「免疫」已合成一行（tabletop-mode.js 的 getDamageDefenseEntries，來源寫物品名稱），物品自己的提示行只列其他部分（規劃 21.32）。
        const otherDetail = formatMagicItemHint({ ...hint, resistances: null, immunities: null });
        const existing = result.hints.find(item => item.uid === entry.uid && item.panel === panel && item.group === group);
        if (existing) {
          existing.detail += detail;
          existing.otherDetail += otherDetail;
          existing.advantage.push(...(hint.advantage || []));
          existing.resistances.push(...(hint.resistances || []));
          existing.immunities.push(...(hint.immunities || []));
          existing.darkvision = Math.max(existing.darkvision, hint.darkvision || 0);
        } else {
          // 結構化的原值（不另外計算，給要合併的讀取端：跑團的抗性、免疫、黑暗視覺取最大）。
          result.hints.push({ uid: entry.uid, label, panel, group, detail, otherDetail, advantage: [...(hint.advantage || [])],
            resistances: [...(hint.resistances || [])], immunities: [...(hint.immunities || [])], darkvision: hint.darkvision || 0 });
        }
      });
      // 能力（跑團按鈕與物品法術）：生效條件同提示；寫了 option 的只在選了那個選項時才有；同一種物品同一個能力只列第一件。
      catalog.getActions(rule.id).forEach((action) => {
        if (action.when !== "owned" && !equipped) return;
        if (Object.entries(action.option || {}).some(([optionId, value]) => selection[optionId] !== value)) return;
        if (result.actions.some(item => item.itemId === rule.id && item.action.id === action.id)) return;
        const charges = action.pool ? inventory.getCharges(entry) : [];
        const pool = charges.find(item => item.id === action.pool) || null;
        const alsoPool = action.alsoPool ? charges.find(item => item.id === action.alsoPool) || null : null;
        result.actions.push({ uid: entry.uid, itemId: rule.id, label, action, pool, ...(alsoPool ? { alsoPool } : {}) });
      });
      if (rule.source === "user" && !equipped) return;
      const effects = catalog.getEffects(entry.magic.id, selection);
      // 屬性效果寫 when: owned 時持有（需同調的已同調）就算，不看穿戴或手持（雷鳴巨棒、雷神之錘）。
      Object.entries(effects.abilities || {}).forEach(([ability, { when, ...effect }]) => {
        if (when === "owned" || equipped) (result.abilities[ability] ||= []).push({ ...effect, label, itemId: rule.id });
      });
      const hp = effects.hitPoints && (effects.hitPoints.when === "owned" || equipped) ? effects.hitPoints : {};
      const hitPointsPerLevel = hp.perLevel || 0;
      const hitPointsFixed = hp.fixed || 0;
      result.hitPointsFixed += hitPointsFixed;
      result.hitPointsPerLevel += hitPointsPerLevel;
      if (!usable) {
        if (hitPointsPerLevel || hitPointsFixed) result.sources.push({ label, ac: 0, saves: 0, spellAttack: 0, spellSaveDc: 0, hitPointsPerLevel, hitPointsFixed });
        return;
      }
      // 防禦者：玩家把部分加值轉到 AC 時，攻擊與傷害減少、AC 增加相同數值（裝備在手上且已同調才有 getBonusTransfer）。
      const transferred = hand ? inventory.getBonusTransfer?.(entry.uid)?.value || 0 : 0;
      if (transferred) {
        effects.attack -= transferred;
        effects.damage -= transferred;
      }
      if (effects.condition === "held" && !hand) return;
      if (effects.condition === "unarmored" && (context.wearingArmor || context.usingShield)) return;
      ammoHands.forEach(target => addHandBonus(target, label, effects.attack, effects.damage));
      if (hand) {
        addHandBonus(hand, label, effects.attack, effects.damage);
        (effects.extraDamage || []).forEach(extra => hand.extraDamage.push({ ...extra, label }));
        if (effects.damageType) hand.damageType = effects.damageType;
        if (effects.finesse) hand.finesse = true;
        if (effects.thrown) hand.thrown = [...effects.thrown];
        hand.proficiencyAs.push(...(effects.proficiencyAs || []));
      }
      // 裝備著的物品對特定武器（射手護腕）與徒手打擊（惡魔護甲）的效果，依兩手目前的基本款套用。
      if (equipped) {
        Object.entries(result.hands).forEach(([slot, target]) => {
          if (effects.weapons?.names.includes(handBases[slot])) addHandBonus(target, label, effects.weapons.attack, effects.weapons.damage);
          if (effects.unarmedStrike && UNARMED_ATTACK_NAMES.includes(handBases[slot])) {
            target.unarmed = { dice: effects.unarmedStrike.dice, type: effects.unarmedStrike.type, label, itemId: rule.id };
            addHandBonus(target, label, effects.unarmedStrike.attack, effects.unarmedStrike.damage);
          }
        });
      }
      const spellActive = equipped || rule.source !== "user";
      const source = { label, ac: transferred, saves: effects.saves || 0, hitPointsPerLevel, hitPointsFixed,
        spellAttack: spellActive ? effects.spellAttack || 0 : 0, spellSaveDc: spellActive ? effects.spellSaveDc || 0 : 0,
        spellDamage: equipped ? effects.spellDamage || 0 : 0, spellHealing: equipped ? effects.spellHealing || 0 : 0 };
      // 技能、檢定、熟練加值、移動與武器熟練：物品生效（裝備著，或沒有基本款的依使用方式）才算。
      if (equipped) {
        source.skills = { ...(effects.skills || {}) };
        source.checks = effects.checks || 0;
        source.proficiencyBonus = effects.proficiencyBonus || 0;
        source.speed = effects.speed || 0;
        source.initiative = effects.initiative || 0;
        Object.entries(source.skills).forEach(([skill, bonus]) => { result.skills[skill] = (result.skills[skill] || 0) + bonus; });
        result.checks += source.checks;
        result.proficiencyBonus += source.proficiencyBonus;
        result.speed += source.speed;
        result.initiative += source.initiative;
        result.weaponProficiencies.push(...(effects.proficiencies || []).filter(name => !result.weaponProficiencies.includes(name)));
        if (effects.unarmoredAc) result.unarmoredAc = Math.max(result.unarmoredAc, effects.unarmoredAc);
        if (effects.unarmedStrike && !result.unarmedStrike) {
          result.unarmedStrike = { dice: effects.unarmedStrike.dice, type: effects.unarmedStrike.type, label, itemId: rule.id,
            attack: effects.unarmedStrike.attack || 0, damage: effects.unarmedStrike.damage || 0 };
        }
        if (effects.deathSaveMinimum) {
          result.deathSave.minimum = Math.max(result.deathSave.minimum, effects.deathSaveMinimum);
          result.deathSave.sources.push(label);
        }
        const movement = effects.movement || {};
        ["swim", "climb", "fly"].forEach((mode) => { if (movement[mode]) result.movement[mode].push({ value: movement[mode], label }); });
        if (movement.hover) result.movement.hover.push(label);
        if (movement.minimum) result.movement.minimum = Math.max(result.movement.minimum, movement.minimum);
        if (movement.ignoreArmorStrength) result.movement.ignoreArmorStrength.push(label);
      }
      // 護甲本身的規則（精靈鏈甲、祕銀護甲）：穿在護甲欄才算。
      if (rule.category === "armor" && kind === "armor" && entry.slot === "armor") {
        ["trained", "noStrengthRequirement", "noStealthDisadvantage"].forEach((key) => { if (effects[key]) result.armor[key] = true; });
      }
      result.ac.other += transferred;
      if (effects.ac && !(effects.acCondition === "unarmored" && (context.wearingArmor || context.usingShield))) {
        if ((rule.category !== "armor" && rule.category !== "weapon") || (rule.source === "user" && rule.category === "weapon" && hand)) {
          result.ac.other += effects.ac;
          source.ac += effects.ac;
        } else if (kind === "armor" && entry.slot === "armor") result.ac.armor += effects.ac;
        else if (kind === "shield" && (entry.slot === "offHand" || entry.slot === "shield")) result.ac.shield += effects.ac;
      }
      result.saves += source.saves;
      result.spellAttack += source.spellAttack;
      result.spellSaveDc += source.spellSaveDc;
      result.spellDamage += source.spellDamage;
      if (Number.isInteger(source.spellHealing)) result.spellHealing += source.spellHealing;
      if (source.ac || source.saves || source.spellAttack || source.spellSaveDc || source.spellDamage || source.spellHealing || source.hitPointsPerLevel || source.hitPointsFixed || source.checks
        || source.proficiencyBonus || source.speed || source.initiative || Object.keys(source.skills || {}).length) result.sources.push(source);
    });
    return result;
  }

  /**
   * 魔法物品給的優勢標籤（hints 的 advantage，有形態限制時附上說明）：{ 技能 ID 或「先攻」: [來源物品名稱…] }，只列目前生效的。
   * 角色卡技能格、跑團技能按鈕與先攻格的「優勢」標籤都讀這裡；effects 可傳已算好的 getActiveMagicEffects()。
   */
  function getMagicItemAdvantages(effects = getActiveMagicEffects()) {
    const result = {};
    (effects.hints || []).forEach(hint => hint.advantage.forEach((target) => {
      result[target] ||= [];
      const source = hint.panel === "skills" ? `${hint.label}（${hint.detail.replace(/。$/u, "")}）` : hint.label;
      if (!result[target].includes(source)) result[target].push(source);
    }));
    return result;
  }

  // 物品的使用方式、同調、變身與剩餘次數已在 getActiveMagicEffects 判斷。
  // 目標種類、豁免原因、詛咒是否仍生效等留給玩家確認，不能由持有物品直接推定。
  function getMagicItemRollOptions(effects, request) {
    const { d20Target: target, d20Kind: kind, ability } = request;
    const slot = target === "attack:main" ? "mainHand" : target === "attack:off" ? "offHand" : "";
    const weapon = slot && request.attack === "weapon" && !UNARMED_ATTACK_NAMES.includes(request.weapon);
    return (effects?.rollHints || []).flatMap(({ name, detail, slot: equipped, roll }) => {
      const matches = kind === "check" ? roll.skill && roll.skill === target && (!ability || ability === CharacterSkillAbilities[target])
        : kind === "self-save" ? roll.save && target?.startsWith("save:")
          : kind === "attack" && (roll.attack === "any"
            || (weapon && roll.attack === "thisRangedWeapon" && equipped === slot && request.ranged)
            || (weapon && roll.attack === "otherWeapon" && equipped !== slot));
      return matches ? [{ name, detail, mode: roll.mode }] : [];
    });
  }

  /**
   * 內容檔職業能力與種族特質的無條件優勢（advantage）：{ 目標: [來源…] }，來源寫「運動健將（勇士 3 級）」「侏儒狡黠（侏儒）」。
   * 角色卡的圓框 A（getRollModeMarks）與跑團的優勢標籤（sheet-loadout.js 的 getTabletopRollModes）都讀這裡，不另寫一份。
   * classes：[{ classId, level, subclassId }]（getCharacterClassEntries() 的形狀；職業能力看那個職業的等級）；
   * totalLevel：角色等級（種族特質看總等級）；race：種族 ID。目標同 expandRollModeTarget。
   * capable：只有跑團知道角色目前是否未失能，角色卡不顯示依賴這個條件的優勢。
   */
  function getContentAdvantages({ classes = [], totalLevel = 0, race = "", capable = false } = {}) {
    const result = {};
    const add = (target, label) => {
      result[target] ||= [];
      if (!result[target].includes(label)) result[target].push(label);
    };
    classes.forEach(({ classId, level = 0, subclassId = "" }) => {
      const classRules = getClassRules(classId);
      if (!classRules) return;
      getClassFeatureRules(classId, subclassId).forEach((feature) => {
        const active = capable && feature.advantageWhileCapable;
        if (level < feature.level || (!feature.advantage && !active)) return;
        const subclass = feature.subclass ? classRules.subclasses.find(item => item.id === feature.subclass) : null;
        const owner = subclass ? subclass.shortName || subclass.name : classRules.name;
        for (const target of [...(feature.advantage || []), ...(active || [])]) add(target, `${feature.name}（${owner} ${feature.level} 級）`);
      });
    });
    const raceRules = getRaceRules(race);
    (raceRules?.traits || []).filter(trait => trait.advantage && totalLevel >= trait.level)
      .forEach(trait => trait.advantage.forEach(target => add(target, `${trait.name}（${raceRules.name}）`)));
    return result;
  }

  // 情境提示只提供這次可能適用的來源，不預設成立。排除劣勢只認這次攻擊的武器，不能看另一手。
  function getD20FeatureOptions(request = {}) {
    const { kind = request.d20Kind, target = request.d20Target || "", weapon, attack } = request;
    const skill = request.skill || (Object.hasOwn(CharacterSkillAbilities, target) ? target : "");
    const ability = request.ability || CharacterSkillAbilities[skill] || target.split(":")[1];
    const options = [];
    const add = (hint, name, detail, feat) => {
      const roll = hint?.roll;
      if (!roll || roll.kind !== kind || !detail) return;
      // 沒有限定技能、屬性的特殊用途（例如以工具操作）只在一般屬性檢定詢問。
      if (kind === "check" && (target === "先攻" || (!roll.skills && !roll.ability && !target.startsWith("check:")))) return;
      if (kind === "self-save" && (target === "deathSave" || target === "concentration")) return;
      if (roll.skills && !roll.skills.includes(skill)) return;
      if (roll.ability && roll.ability !== ability) return;
      if (roll.attack && roll.attack !== attack) return;
      if (hint.while && !globalScope.TabletopMode?.isStateActive?.(hint.while)) return;
      if (roll.ignore) {
        if (request.ranged === false) return;
        if (hint.weaponCondition === "ranged" && !globalScope.isRangedWeapon?.(weapon)) return;
        if (hint.weaponCondition === "listedWeapon") {
          const base = globalScope.getWeaponDefinition?.(weapon)?.name;
          if (!base || !feat.weaponDamage?.weapons?.includes(base)) return;
        }
        options.push({ name, detail, mode: "ignore", ignores: [roll.ignore] });
      } else options.push({ name, detail, mode: "advantage" });
    };
    const usage = globalScope.getFeatUsageEntries?.() || [];
    for (const id of new Set(usage.filter(entry => entry.usable).map(entry => entry.value))) {
      const feat = getFeatRules(id);
      if (!feat || feat.source === "user") continue;
      const name = getFeatName(id);
      if (feat.grantRollAdvantage && feat.resource) options.push({
        name, detail: `消耗 1 次${feat.resource.label}，這次檢定有優勢。`, mode: "advantage", resourceKey: feat.resource.key
      });
      for (const hint of feat.hints || []) add(hint, name, hint.text, feat);
    }
    if (!request.wildShape && !globalScope.TabletopMode?.getDruidForm?.()) {
      const race = globalScope.document?.getElementById?.("race")?.value;
      const level = getCharacterTotalLevel();
      for (const trait of getRaceRules(race)?.traits || []) {
        if (trait.level <= level && trait.hint?.roll) add(trait.hint, trait.name, getRaceText(race)?.hints?.[trait.id]);
      }
    }
    return options;
  }

  /**
   * 護甲與重型武器的劣勢（純計算）：{ 標記鍵: [來源…] }（已是標記鍵，不再展開）。角色卡的圓框 D（getRollModeMarks）與
   * 跑團的抵銷（sheet-loadout.js 的 getTabletopRollModes：只拿來抵銷優勢，不顯示自己的劣勢標籤）都讀這裡。
   * context：{ armor, hands, abilityScores, weaponAutomation }（同 getRollModeMarks）。
   */
  function getEquipmentRollModeDisadvantages(context = {}) {
    const result = {};
    const add = (key, label) => {
      result[key] ||= [];
      if (!result[key].includes(label)) result[key].push(label);
    };
    const armor = context.armor;
    if (armor?.stealthDisadvantage) add("隱匿", `隱匿劣勢（${armor.name}）`);
    const hands = context.hands || [];
    if (armor && !armor.trained) {
      const label = `未受訓的護甲（${armor.name}）`;
      ["str", "dex"].forEach((ability) => {
        add(`check:${ability}`, label);
        add(`save:${ability}`, label);
      });
      Object.entries(CharacterSkillAbilities).filter(([, ability]) => ability === "str" || ability === "dex").forEach(([skill]) => add(skill, label));
      add("先攻", label);
      hands.filter(hand => hand.attackAbility === "str" || hand.attackAbility === "dex").forEach(hand => add(`attack:${hand.key}`, label));
    }
    const scores = context.abilityScores || {};
    if (context.weaponAutomation !== false && Number.isFinite(scores.str) && Number.isFinite(scores.dex)) {
      hands.filter(hand => hand.heavy).forEach((hand) => {
        const ability = hand.ranged ? "dex" : "str";
        if (scores[ability] < 13) add(`attack:${hand.key}`, `重型武器（${hand.weaponName}），${CharacterAbilityLabels[ability]}未達 13`);
      });
    }
    return result;
  }

  /**
   * 永久、無條件的優勢與劣勢（角色卡文字右側的圓框 A／D），純計算：畫面上的裝備與數值由呼叫端整理成 context。
   * 來源：職業能力與種族特質的 advantage（內容檔，getContentAdvantages）、魔法物品的無條件優勢（getMagicItemAdvantages）、自訂專長給的優勢、
   * 穿著的護甲（隱匿劣勢、未受過訓練時力量與敏捷的 D20 檢定）、重型武器（近戰力量、遠程敏捷未達 13）。
   * context：{ classes（getCharacterClassEntries() 的形狀）, totalLevel（種族特質看的總等級）, race（舊寫法 className、level、subclassId 也認得）,
   *   armor: { name, trained, stealthDisadvantage } 或 null（沒穿護甲；trained、stealthDisadvantage 已含精靈鏈甲與祕銀護甲），
   *   hands: [{ key: "main"|"off", weaponName, heavy, ranged, attackAbility }]（attackAbility 為命中用的屬性 ID，橡棍術、契約武器可能是 wis、cha），
   *   abilityScores: { str, dex }（有效值數字，屬性欄空白時為 null）, weaponAutomation（武器攻擊自動化；關閉時不判斷重型武器）,
   *   magicAdvantages（getMagicItemAdvantages() 的結果）, userAdvantages（getActiveEffectAdvantages() 的結果）,
   *   userDisadvantages（getActiveEffectDisadvantages() 的結果） }。
   * 回傳 { 目標: { mode, advantage: [來源…], disadvantage: [來源…] } }，只列有淨結果的目標：同時有優勢與劣勢時互相抵銷，不列。
   * 目標：技能 ID、「先攻」、save:<屬性 ID>（豁免）、check:<屬性 ID>（屬性檢定）、attack:<main|off>（那一手的命中）、
   * deathSave（死亡豁免）、concentration（維持專注的體質豁免）；後兩個角色卡沒有位置，只有跑團讀。
   */
  function getRollModeMarks(context = {}) {
    const marks = {};
    const add = (target, kind, label) => {
      const mark = marks[target] ||= { advantage: [], disadvantage: [] };
      if (!mark[kind].includes(label)) mark[kind].push(label);
    };
    // 目標換成標記鍵（豁免、屬性檢定、死亡豁免、專注；屬性檢定連那個屬性的技能，見 expandRollModeTarget）。
    const addTarget = (target, kind, label) => expandRollModeTarget(target, label).forEach(({ key, label: text }) => add(key, kind, text));
    // classes（getCharacterClassEntries() 的形狀）與 totalLevel 優先；舊寫法 className、level、subclassId 當成只有一個職業。
    const level = Number.parseInt(context.level, 10) || 0;
    const classes = Array.isArray(context.classes) ? context.classes
      : context.className ? [{ classId: context.className, level, subclassId: context.subclassId }] : [];
    const totalLevel = Number.isInteger(context.totalLevel) ? context.totalLevel : level;
    const contentAdvantages = getContentAdvantages({ classes, totalLevel, race: context.race });
    Object.entries(contentAdvantages).forEach(([target, labels]) => labels.forEach(label => addTarget(target, "advantage", label)));
    Object.entries(context.magicAdvantages || {}).forEach(([target, labels]) => labels.forEach(label => addTarget(target, "advantage", label)));
    // 效果來源給的優勢與劣勢（getActiveEffectAdvantages()／getActiveEffectDisadvantages()：目標同內容檔的 advantage，來源已寫成「名稱（種類）」）。
    Object.entries(context.userAdvantages || {}).forEach(([target, labels]) => labels.forEach(label => addTarget(target, "advantage", label)));
    Object.entries(context.userDisadvantages || {}).forEach(([target, labels]) => labels.forEach(label => addTarget(target, "disadvantage", label)));
    Object.entries(getEquipmentRollModeDisadvantages(context)).forEach(([key, labels]) => labels.forEach(label => add(key, "disadvantage", label)));
    return Object.fromEntries(Object.entries(marks)
      .filter(([, mark]) => !mark.advantage.length !== !mark.disadvantage.length)
      .map(([target, mark]) => [target, { mode: mark.advantage.length ? "advantage" : "disadvantage", ...mark }]));
  }

  /**
   * 屬性有效值（純計算）：rawText 是屬性欄的原值，contributions 是 getActiveMagicEffects().abilities 的其中一項。
   * 順序：原值 → 加值依序加上（每筆夾在自己的上限，不會降低）→ 與設定值比（setBonus 加在 from 物品的設定值上，夾上限）→ 取最高。
   * 回傳 { raw, base, score, value, sources, changed }：base 是原值數字、score 是有效值數字（原值不是整數時兩者為 null，物品不影響），
   * value 是給計算用的文字（原值空白時為空字串）、sources 是決定有效值的物品名稱（原值最高時為空陣列）。
   */
  function calculateEffectiveAbilityScore(rawText, contributions = []) {
    const raw = String(rawText ?? "").trim();
    const base = /^[+-]?\d+$/.test(raw) ? Number(raw) : null;
    if (base === null) return { raw, base: null, score: null, value: raw, sources: [], changed: false };
    let score = base;
    let sources = [];
    contributions.filter(item => item.bonus).forEach((item) => {
      const next = Math.min(score + item.bonus, item.max ?? Infinity);
      if (next <= score) return;
      score = next;
      sources = [...sources, item.label];
    });
    contributions.filter(item => item.set).forEach((item) => {
      const boosters = contributions.filter(other => other.setBonus && other.from.includes(item.itemId));
      const boosted = boosters.reduce((value, other) => Math.min(value + other.setBonus, other.max), item.set);
      if (boosted <= score) return;
      score = boosted;
      sources = [item.label, ...boosters.filter(() => boosted > item.set).map(other => other.label)];
    });
    return { raw, base, score, value: String(score), sources, changed: score !== base };
  }

  /** 目前屬性欄（#str 等）的有效值：原值加上目前生效的魔法物品（見 calculateEffectiveAbilityScore）；effects 可傳已算好的 getActiveMagicEffects()。 */
  function getEffectiveAbilityScore(ability, effects = getActiveMagicEffects()) {
    const field = globalScope.document?.getElementById?.(ability);
    return calculateEffectiveAbilityScore(field ? field.value : "", effects.abilities?.[ability] || []);
  }

  /** 計算用的屬性值文字：原值空白時為空字串（呼叫端照舊補 10），其餘是有效值。 */
  function getEffectiveAbilityValue(ability, effects) {
    return getEffectiveAbilityScore(ability, effects).value;
  }

  /**
   * calculateArmorClass 採用的算法（kind）與它讀的屬性（abilities，屬性欄 id）。兩者共用同一份判斷：
   * 角色卡在自動計算時，任一個要讀的屬性空白就讓 AC 留空（重甲不讀屬性，照算）。
   * 選項同 calculateArmorClass（armor、classEntries 或 className／level／subclass、hasAnyShield）；未知的護甲分類 kind 為 null。
   * 兼職有兩種以上職業算法時 kind 是 "classes"、另帶 formulas（getClassUnarmoredFormulas()）。
   */
  function getArmorClassFormula(options = {}) {
    const armor = options.armor || null;
    if (armor) {
      if (armor.分類 === "重甲") return { kind: "heavy", abilities: [] };
      if (armor.分類 === "中甲") return { kind: "medium", abilities: ["dex"] };
      if (armor.分類 === "輕甲") return { kind: "light", abilities: ["dex"] };
      // 特殊護甲（自訂物品的新護甲，6b）：敏捷照 dexRule（全加＝輕甲、最多 +2＝中甲、不加＝重甲的算法）。
      if (armor.分類 === "特殊" && armor.dexRule) {
        return armor.dexRule === "none" ? { kind: "heavy", abilities: [] } : { kind: armor.dexRule === "max2" ? "medium" : "light", abilities: ["dex"] };
      }
      return { kind: null, abilities: [] };
    }
    const formulas = getClassUnarmoredFormulas(options);
    if (!formulas.length) return { kind: "unarmored", abilities: ["dex"] };
    if (formulas.length === 1) return { kind: formulas[0].kind, abilities: [...formulas[0].abilities] };
    // 兼職（C7）：兩種以上職業算法時擇最高（getArmorClassBreakdown 比），要讀的屬性是所有職業算法的聯集（任一空白就留空）。
    return { kind: "classes", abilities: [...new Set(formulas.flatMap(item => item.abilities))], formulas };
  }

  /**
   * 沒穿護甲時職業給的 AC 算法：[{ kind: draconic|monk|barbarian, classId, subclassId, abilities }]。
   * options.classEntries（getCharacterClassEntries() 的形狀，兼職 C7）逐一看，每個職業用自己的職業等級與子職；
   * 沒給時照舊用 className／level／subclass 一筆。武僧要沒持盾（hasAnyShield）。同一種算法只列一次。
   */
  function getClassUnarmoredFormulas(options = {}) {
    const entries = Array.isArray(options.classEntries) ? options.classEntries
      : [{ classId: String(options.className || "").trim(), level: options.level, subclassId: options.subclass }];
    const formulas = [];
    const add = (kind, entry, abilities) => {
      if (!formulas.some(item => item.kind === kind)) formulas.push({ kind, classId: entry.classId, subclassId: entry.subclassId, abilities });
    };
    entries.forEach(entry => {
      const classId = String(entry?.classId || "").trim();
      if (!classId) return;
      const level = Number.parseInt(entry.level, 10) || 1;
      if (hasClassFeature(classId, "sorcerer-draconic-resilience", level, entry.subclassId)) add("draconic", entry, ["dex", "cha"]);
      if (!options.hasAnyShield && classId === "monk") add("monk", entry, ["dex", "wis"]);
      if (classId === "barbarian") add("barbarian", entry, ["dex", "con"]);
    });
    return formulas;
  }

  /**
   * AC 的算式明細，calculateArmorClass 與計算說明視窗共用：{ total, summary, rows: [{ label, detail, value }] }；算不出來時為 null。
   * summary 是採用哪一種算法的一句話。選項同 calculateArmorClass，另可傳：
   * armorLabel（護甲的顯示名稱）、unarmoredBaseLabel（給沒穿護甲基礎 AC 的物品名稱）、
   * shieldNote（持盾但不加 AC 的原因，例如未受盾牌訓練）、magicBonuses（[{ label, value }]，有給時取代 magicBonus）、
   * 效果來源（第 7 步）：effectAcBonuses（getActiveEffectBonusList("acBonus")）、effectUnarmoredAc（getActiveEffectUnarmoredAc()）、
   * mediumArmorDexMax（getActiveEffectMediumArmorDexMax()）。
   * beastBaseAc（荒野形態的名稱與 AC）取代一般的 10＋敏捷，有適用的職業算法時附上各項基礎 AC 供比較。
   * 有效果來源的無甲 AC 時另回傳 notes（沒採用的算法）；採用了它而且它讀另一項屬性時另回傳 abilities（屬性欄 id，角色卡判斷留空用）。
   */
  function getArmorClassBreakdown(options = {}) {
    if (options.effectAcFinal) {
      const { value, label } = options.effectAcFinal;
      return { total: value, summary: `「${label}」將 AC 固定為 ${value}。`,
        rows: [{ label: "固定 AC", detail: label, value }], abilities: [], usesFinal: true };
    }
    const dexModifier = calculateAbilityModifier(options.dexterityScore);
    const constitutionModifier = calculateAbilityModifier(options.constitutionScore);
    const wisdomModifier = calculateAbilityModifier(options.wisdomScore);
    const charismaModifier = calculateAbilityModifier(options.charismaScore);
    const armor = options.armor || null;
    if (options.hasArmor && !armor) return null;

    const { kind } = getArmorClassFormula(options);
    let rows = [];
    let summary = "";
    let notes = [];
    let comparison;
    let extraAbilities = [];
    const base = (label, detail = "") => ({ label, detail, value: 10 });
    const ability = (label, value, detail = "") => ({ label: `${label}調整值`, detail, value });
    const sum = list => list.reduce((total, row) => total + row.value, 0);
    if (armor) {
      const armorBase = Number.parseInt(armor.AC, 10);
      if (!Number.isFinite(armorBase)) return null;
      const name = options.armorLabel || armor.名稱 || "護甲";
      if (kind === "heavy") {
        summary = `穿著${name}（重甲）：護甲的 AC，不加敏捷調整值。`;
        rows = [{ label: `${name}（重甲）`, detail: "", value: armorBase }];
      } else if (kind === "medium") {
        // 中甲（和敏捷最多 +2 的特殊護甲）的敏捷上限：效果來源可以改成 +3（mediumArmorDexMax，第 7 步）。
        const dexMax = options.mediumArmorDexMax?.max > 2 ? options.mediumArmorDexMax.max : 2;
        const dexSource = dexMax > 2 && options.mediumArmorDexMax.labels?.length ? `（${options.mediumArmorDexMax.labels.join("、")}）` : "";
        summary = `穿著${name}（中甲）：護甲的 AC ＋ 敏捷調整值，敏捷最多加 ${dexMax}${dexSource}。`;
        rows = [{ label: `${name}（中甲）`, detail: "", value: armorBase },
          ability("敏捷", Math.min(dexMax, dexModifier), dexModifier > dexMax ? `敏捷調整值 ${formatSignedValue(dexModifier)}，中甲最多 +${dexMax}${dexSource}` : "")];
      } else if (kind === "light") {
        summary = `穿著${name}（輕甲）：護甲的 AC ＋ 敏捷調整值。`;
        rows = [{ label: `${name}（輕甲）`, detail: "", value: armorBase }, ability("敏捷", dexModifier)];
      } else {
        return null;
      }
    } else {
      // 沒穿護甲：職業的算法、魔法物品的基礎 AC、效果來源的無甲 AC 擇優（一樣高時用前面的）。
      // name 是計算說明「沒採用的算法」那一行的寫法。
      // 職業的算法（兼職 C7：每個職業各一種，全部當候選）；兩種以上時同名的「無甲防禦」前加職業名、summary 寫「用…」。
      const classFormulas = getClassUnarmoredFormulas(options);
      const identifyOwner = classFormulas.length > 1 || Boolean(options.beastBaseAc);
      const classCandidate = ({ kind: formulaKind, classId, subclassId }) => {
        const owner = getClassRules(classId)?.name || "";
        const named = feature => identifyOwner && owner ? `${owner}的${feature}` : feature;
        const verb = identifyOwner ? "用" : "有";
        if (formulaKind === "draconic") {
          // 龍族韌性的名稱本來就不重複，不加職業名。
          const feature = getClassFeatureName(classId, "sorcerer-draconic-resilience", subclassId);
          return { name: `${feature}（10＋敏捷＋魅力）`, summary: `沒穿護甲，${verb}${feature}：10 ＋ 敏捷調整值 ＋ 魅力調整值。`,
            rows: [base("基礎", feature), ability("敏捷", dexModifier), ability("魅力", charismaModifier)] };
        }
        if (formulaKind === "monk") {
          const feature = named(getClassFeatureName(classId, "monk-unarmored-defense"));
          return { name: `${feature}（10＋敏捷＋感知）`, summary: `沒穿護甲也沒持盾，${verb}${feature}：10 ＋ 敏捷調整值 ＋ 感知調整值。`,
            rows: [base("基礎", feature), ability("敏捷", dexModifier), ability("感知", wisdomModifier)] };
        }
        const feature = named(getClassFeatureName(classId, "barbarian-unarmored-defense"));
        return { name: `${feature}（10＋敏捷＋體質）`, summary: `沒穿護甲，${verb}${feature}：10 ＋ 敏捷調整值 ＋ 體質調整值。`,
          rows: [base("基礎", feature), ability("敏捷", dexModifier), ability("體質", constitutionModifier)] };
      };
      const candidates = classFormulas.map(classCandidate);
      // 職業提供另一種算法時，仍可選一般 AC。只有一般算法較高時才需另列，平手沿用職業。
      if (options.beastBaseAc) {
        const { name, value } = options.beastBaseAc;
        candidates.unshift({ name, summary: `採用${name}的 AC。`, rows: [{ label: "野獸 AC", detail: name, value }] });
      } else if (candidates.every(item => sum(item.rows) < 10 + dexModifier)) {
        candidates.push({ name: "一般（10＋敏捷）", summary: "沒穿護甲：10 ＋ 敏捷調整值。", rows: [base("基礎"), ability("敏捷", dexModifier)] });
      }
      // 大法師法袍：沒穿護甲時基礎 AC 15＋敏捷。
      const unarmoredBaseAc = Number(options.unarmoredBaseAc) || 0;
      if (unarmoredBaseAc) {
        const label = options.unarmoredBaseLabel || "魔法物品";
        candidates.push({ name: `${label}（${unarmoredBaseAc}＋敏捷）`, summary: `沒穿護甲，${label}的基礎 AC 比較高：${unarmoredBaseAc} ＋ 敏捷調整值。`,
          rows: [{ label: `${label}的基礎 AC`, detail: "", value: unarmoredBaseAc }, ability("敏捷", dexModifier)] });
      }
      // 效果來源的無甲 AC（getActiveEffectUnarmoredAc()）：「10＋敏捷＋另一項屬性」或「固定數字＋敏捷」，條件成立才比。
      const shieldState = { armor: false, shield: Boolean(options.hasAnyShield) };
      const effectFormulas = (Array.isArray(options.effectUnarmoredAc) ? options.effectUnarmoredAc : [])
        .filter(item => isEffectConditionMet(item.condition, shieldState));
      effectFormulas.forEach((item) => {
        const other = item.ability ? EFFECT_ABILITY_LABELS[item.ability] : "";
        candidates.push({
          name: `${item.label}（${item.base}＋敏捷${other ? `＋${other}` : ""}）`,
          summary: `沒穿護甲，用${item.label}的算法：${item.base} ＋ 敏捷調整值${other ? ` ＋ ${other}調整值` : ""}。`,
          rows: [{ label: "基礎", detail: item.label, value: item.base }, ability("敏捷", dexModifier),
            ...(other ? [ability(other, Number(item.abilityModifier) || 0)] : [])],
          abilities: item.ability ? [item.ability] : [],
          effect: true
        });
      });
      const best = candidates.reduce((winner, next) => sum(next.rows) > sum(winner.rows) ? next : winner, candidates[0]);
      ({ summary, rows } = best);
      extraAbilities = best.abilities || [];
      // 有效果來源的無甲 AC（21.33），或兼職有兩種以上職業算法（C7）時，最下面列出沒採用的算法。
      if (options.beastBaseAc && (classFormulas.length || effectFormulas.some(item => item.builtinClass))) {
        comparison = candidates.map(item => ({ label: item.rows[0].detail || item.name, rows: [...item.rows], value: sum(item.rows) }));
        for (const limit of options.effectAcMinimums || []) {
          comparison.push({ label: limit.label, value: limit.total, rows: [{ label: "基礎", detail: limit.label, value: limit.base },
            ...(limit.ability ? [ability(EFFECT_ABILITY_LABELS[limit.ability], limit.modifier)] : [])] });
        }
      } else if (!options.beastBaseAc && (effectFormulas.length || classFormulas.length > 1)) {
        const unused = candidates.filter(item => item !== best).map(item => `${item.name}${sum(item.rows)}`);
        if (unused.length) notes = [`沒採用的算法：${unused.join("、")}。`];
      }
    }

    // 手填 AC 在比較狀態給予的下限時，保留玩家與一般算法的差額。
    if (options.baseAcOffset) rows.push({ label: "手填 AC 差額", detail: "", value: options.baseAcOffset });
    // 先選基礎 AC，盾牌、魔法物品與其他 AC 加值在之後各算一次。
    const minimum = options.effectAcMinimums?.reduce((best, candidate) => !best || candidate.total > best.total ? candidate : best, null);
    const usesMinimum = Boolean(minimum && minimum.total > sum(rows));
    if (usesMinimum) {
      const abilityLabel = EFFECT_ABILITY_LABELS[minimum.ability];
      summary = `使用「${minimum.label}」的基礎 AC 下限 ${minimum.base}${abilityLabel ? `＋${abilityLabel}調整值` : ""}。`;
      rows = [{ label: "基礎 AC 下限", detail: minimum.label, value: minimum.base }];
      if (abilityLabel) rows.push(ability(abilityLabel, minimum.modifier));
      extraAbilities = minimum.ability ? [minimum.ability] : [];
      notes = [];
    }

    const baseRows = rows.length;
    if (options.hasShield) rows.push({ label: "盾牌", detail: "", value: 2 });
    else if (options.hasAnyShield && options.shieldNote) rows.push({ label: "盾牌", detail: options.shieldNote, value: 0 });
    // 效果來源的 AC 加值（getActiveEffectBonusList("acBonus")，含內容檔專長防禦的穿著護甲時 +1）：條件看有沒有穿護甲、拿盾牌（沒受盾牌訓練也算拿著）。
    const conditionState = { armor: Boolean(armor), shield: Boolean(options.hasAnyShield) };
    (Array.isArray(options.effectAcBonuses) ? options.effectAcBonuses : [])
      .filter(item => item.value && isEffectConditionMet(item.condition, conditionState))
      .forEach(item => rows.push({ label: item.name, detail: getEffectBonusDetail(item), value: item.value }));
    const magicBonus = Number(options.magicBonus) || 0;
    const magicBonuses = Array.isArray(options.magicBonuses) ? options.magicBonuses
      : magicBonus ? [{ label: "魔法物品", value: magicBonus }] : [];
    magicBonuses.filter(item => item.value).forEach(item => rows.push({ label: item.label, detail: "魔法物品", value: item.value }));
    return { total: sum(rows), summary, rows, ...(notes.length ? { notes } : {}),
      ...(comparison ? { comparison, sharedBonuses: rows.slice(baseRows) } : {}),
      ...(usesMinimum || extraAbilities.length ? { abilities: extraAbilities } : {}), ...(usesMinimum ? { usesMinimum } : {}) };
  }

  /**
   * 計算 AC，包含無甲防禦、護甲、盾牌、效果來源的加值與魔法物品加值（magicBonus，由 getActiveMagicEffects() 算出、呼叫端決定哪些部分生效）。
   * unarmoredBaseAc：魔法物品給的沒穿護甲時基礎 AC（大法師法袍 15，加敏捷調整值，可用盾牌），和無甲防禦等算法取最高。
   * 明細見 getArmorClassBreakdown。
   */
  function calculateArmorClass(options = {}) {
    return getArmorClassBreakdown(options)?.total ?? null;
  }

  /** 將有限數值格式化為帶正負號的顯示文字；正數補上「+」。 */
  function formatSignedValue(value) {
    if (!Number.isFinite(value)) return "";
    if (value > 0) return `+${value}`;
    return String(value);
  }

  /** 全形數字、全形正負號與常見減號變體轉成半形；其他文字不動，帶符號整數順便去掉中間的空白。 */
  function normalizeSignedValueText(value) {
    const normalized = String(value ?? "")
      .replace(/[\uFF10-\uFF19]/g, digit => String.fromCharCode(digit.charCodeAt(0) - 0xFEE0))
      .replace(/[\uFF0B\uFE62]/g, "+")
      .replace(/[\uFF0D\uFE63\u2212\u2010\u2011\u2012\u2013\u2014]/g, "-")
      .trim();
    return /^[+-]\s+\d+$/.test(normalized) ? normalized.replace(/\s+/g, "") : normalized;
  }

  /** 完全符合帶正負號整數才回傳數字，否則回傳 null（比對數字是否相同時用，不把「abc」當成 0）。 */
  function parseExactSignedValue(value) {
    const normalized = normalizeSignedValueText(value);
    return /^[+-]?\d+$/.test(normalized) ? Number(normalized) : null;
  }

  /** 將可能帶正負號的文字轉成整數；空值或無效值視為 0。 */
  function parseSignedValue(value) {
    const normalized = normalizeSignedValueText(value);
    if (!normalized) return 0;
    const parsed = Number.parseInt(normalized, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  // 角色卡的基礎速度欄（speed-input）預設 30，適用速度 30 呎的種族；種族或所選血統的速度不是 30 時以內容檔為準。
  const DEFAULT_BASE_SPEED = 30;

  /** 護甲資料的「力量需求」（例如「力量 13」）轉成需求數值；「--」、「-」、空白等沒有數字的寫法回傳 0（沒有需求）。 */
  function parseArmorStrengthRequirement(value) {
    if (Number.isFinite(value)) return value > 0 ? value : 0;
    const match = normalizeSignedValueText(value).match(/\d+/);
    return match ? Number(match[0]) : 0;
  }

  // 一般角色卡及保留職業特性的荒野形態各自提供目前的護甲狀態。
  function getBarbarianFastMovementBonus(level, heavyArmor) {
    return level >= 5 && !heavyArmor ? 10 : 0;
  }

  function getRangerRovingBonus(level, heavyArmor) {
    return level && !heavyArmor && hasClassFeature("ranger", "ranger-roving", level) ? 10 : 0;
  }

  function getMonkUnarmoredMovementBonus(level, armor, shield) {
    return level >= 2 && !armor && !shield ? getClassProgressionValue("monk", "unarmoredMovement", level) || 0 : 0;
  }

  /**
   * 計算角色速度，包含種族（options.raceChoice 為所選血統）速度及武僧、野蠻人、遊俠的職業加值條件。
   * 穿著護甲（options.isWearingArmor）且力量（options.strengthScore）低於護甲的力量需求
   * （options.armorStrengthRequirement，可傳護甲資料的原始文字）時速度降低 10 呎；力量無法判讀時不扣。
   * 魔法物品：options.ignoreArmorStrength 為 true 時不因力量需求降速（跑跳之靴），options.minimumSpeed 是速度至少的呎數（取較高）。
   * 沒有種族（options.race 空白）時回傳空字串。
   */
  function calculateCharacterSpeed(options = {}) {
    const breakdown = getCharacterSpeedBreakdown(options);
    return breakdown ? String(breakdown.total) : "";
  }

  /**
   * 速度的算式明細，calculateCharacterSpeed 與計算說明視窗共用：{ total, rows: [{ label, detail, value, display? }] }；
   * 沒有種族或基礎速度不是數字時為 null。選項同 calculateCharacterSpeed，另可傳 minimumSpeedLabel（給「速度至少」的物品名稱）、
   * effectSpeedBonuses（效果來源的速度加值，getActiveEffectBonusList("speedBonus")，條件看護甲與盾牌）、
   * magicSpeedBonuses（魔法物品的速度加值 [{ label, value }]，sheet-character.js 的 getMagicSpeedOptions()）。
   * 「速度至少」那一行不是加減，value 為 0、display 是顯示文字。
   */
  function getCharacterSpeedBreakdown(options = {}) {
    const baseSpeedValue = Number.parseFloat(options.baseSpeed);
    const race = String(options.race || "").trim();
    const className = String(options.className || "").trim();
    const level = Number.parseInt(options.level, 10);
    // 種族決定基礎速度：還沒選種族時不算（角色卡自動計算與 PDF 都留空）。
    if (!race) return null;

    const raceRules = getRaceRules(race);
    const raceChoice = getRaceChoiceOption(race, String(options.raceChoice || "").trim());
    const raceSpeed = raceChoice?.speed ?? raceRules?.speed;
    const usesRaceSpeed = Boolean(raceSpeed && raceSpeed !== DEFAULT_BASE_SPEED);
    const baseSpeed = usesRaceSpeed ? raceSpeed : baseSpeedValue;
    if (!Number.isFinite(baseSpeed)) return null;
    // 種族速度 30 時數字取自基礎速度欄；欄位仍是 30（和種族一樣）就照樣寫出種族，玩家改過才寫「基礎速度欄」。
    const raceSpeedName = raceChoice?.speed ? raceChoice.name : raceRules?.name;
    const rows = [{
      label: "基礎速度",
      detail: (usesRaceSpeed || baseSpeed === raceSpeed) && raceSpeedName ? `種族：${raceSpeedName}` : "基礎速度欄",
      value: baseSpeed
    }];

    // 職業的速度加值：每個職業看自己的職業等級，條件成立的都加（兼職 C7，決定 A1；options.classEntries，沒給時照舊用 className／level）。
    const classLevelOf = classId => {
      if (Array.isArray(options.classEntries)) {
        const entryLevel = Number.parseInt(options.classEntries.find(entry => entry?.classId === classId)?.level, 10);
        return Number.isFinite(entryLevel) ? entryLevel : NaN;
      }
      return className === classId ? level : NaN;
    };
    const monkLevel = classLevelOf("monk");
    const barbarianLevel = classLevelOf("barbarian");
    const rangerLevel = classLevelOf("ranger");
    const monkMovement = getMonkUnarmoredMovementBonus(monkLevel, options.isWearingArmor, options.hasShield);
    if (monkMovement) {
      rows.push({ label: getClassFeatureName("monk", "monk-unarmored-movement"), detail: "沒穿護甲、沒持盾", value: monkMovement });
    }
    const fastMovement = getBarbarianFastMovementBonus(barbarianLevel, options.isWearingHeavyArmor);
    if (fastMovement) {
      rows.push({ label: getClassFeatureName("barbarian", "barbarian-fast-movement"), detail: "沒穿重甲", value: fastMovement });
    }
    const roving = getRangerRovingBonus(rangerLevel, options.isWearingHeavyArmor);
    if (roving) {
      rows.push({ label: getClassFeatureName("ranger", "ranger-roving"), detail: "沒穿重甲", value: roving });
    }
    // 效果來源的速度加值（getActiveEffectBonusList("speedBonus")，含內容檔專長迅捷步法的 +10）：條件看護甲與盾牌。
    const conditionState = { armor: Boolean(options.isWearingArmor), heavyArmor: Boolean(options.isWearingHeavyArmor), shield: Boolean(options.hasShield) };
    (Array.isArray(options.effectSpeedBonuses) ? options.effectSpeedBonuses : [])
      .filter(item => item.value && isEffectConditionMet(item.condition, conditionState))
      .forEach(item => rows.push({ label: item.name, detail: getEffectBonusDetail(item), value: item.value }));
    // 魔法物品的速度加值（自訂物品的奇物，getActiveMagicEffects() 的 sources）：一件一行。
    (Array.isArray(options.magicSpeedBonuses) ? options.magicSpeedBonuses : []).filter(item => item.value)
      .forEach(item => rows.push({ label: item.label, detail: "魔法物品", value: item.value }));
    const strengthRequirement = options.isWearingArmor ? parseArmorStrengthRequirement(options.armorStrengthRequirement) : 0;
    const strengthScore = parseExactSignedValue(options.strengthScore);
    if (!options.ignoreArmorStrength && strengthRequirement > 0 && strengthScore !== null && strengthScore < strengthRequirement) {
      rows.push({ label: "護甲力量需求", detail: `力量 ${strengthScore} 低於需求 ${strengthRequirement}`, value: -10 });
    }
    const speed = Math.max(0, rows.reduce((sum, row) => sum + row.value, 0));
    const minimumSpeed = Number(options.minimumSpeed) || 0;
    if (minimumSpeed > speed) {
      rows.push({ label: options.minimumSpeedLabel || "魔法物品", detail: `速度至少 ${minimumSpeed} 呎，取較高`, value: 0, display: `至少 ${minimumSpeed}` });
    }
    return { total: Math.max(speed, minimumSpeed), rows };
  }

  // 已知形態、最大 CR 與飛行以職業文本的 2／4／8 級野獸形態表為準；使用次數與時數取自德魯伊內容檔。
  // 高等級能力看內容檔的能力 ID：強化元素狂怒（原初打擊 2d8）、獸形施法（變形期間可施法）、大德魯伊（常青荒野形態、自然術者）。
  // 荒野形態的 CR 上限（德魯伊 8 級起）：可選清單（isDruidWildShapeCandidate）也用這個數字。
  const DRUID_WILD_SHAPE_MAX_CR = 1;

  function getDruidWildShapeRules(level, subclassId) {
    const value = Number.parseInt(level, 10) || 0;
    const lists = subclassId ? getOrderedClassFeatures("druid", subclassId)
      .filter(feature => feature.wildShapeSpells && feature.level <= value) : [];
    return Object.freeze({
      ...(lists.length ? { shapeSpells: {
        label: lists.map(feature => feature.name).join("、"),
        ids: lists.flatMap(feature => feature.spells.filter(spell => value >= (spell.level ?? feature.level)).map(spell => spell.id))
      } } : {}),
      primalStrikeDice: hasClassFeature("druid", "druid-improved-elemental-fury", value) ? "2d8" : "1d8",
      beastSpells: hasClassFeature("druid", "druid-beast-spells", value),
      archdruid: hasClassFeature("druid", "druid-archdruid", value),
      known: value >= 8 ? 8 : value >= 4 ? 6 : value >= 2 ? 4 : 0,
      maxCr: value >= 8 ? DRUID_WILD_SHAPE_MAX_CR : value >= 4 ? 0.5 : 0.25,
      flight: value >= 8,
      maximum: getClassProgressionValue("druid", "wildShapeUses", value) || 0,
      hours: value >= 1 ? evaluateClassValue("druid", "wildShapeHours", { level: value }) ?? 0 : 0,
      aidDice: getClassValueText("druid", "aidDice", { level: value })
    });
  }

  const CharacterSkillAbilities = CoreRules.skills;

  // 內容檔 advantage 寫豁免時的名稱（「智力豁免」）與屬性 ID；可寫的擲骰另有技能 ID 與「先攻」（getRollModeMarks）。
  const abilityTargets = suffix => Object.freeze(Object.fromEntries(Object.entries(CoreRules.abilities).map(([id, label]) => [label + suffix, id])));
  const SAVE_ROLL_TARGETS = abilityTargets("豁免");
  // 屬性檢定（「力量檢定」）：check:<屬性 ID>；標記時連那個屬性的技能一起標，敏捷另含先攻（同未受訓護甲的劣勢）。
  const CHECK_ROLL_TARGETS = abilityTargets("檢定");
  // 死亡豁免與維持專注的體質豁免：角色卡沒有位置，只在跑團顯示（死亡豁免區、技能頁的提示）。
  const SPECIAL_ROLL_TARGETS = Object.freeze({ 死亡豁免: "deathSave", 專注: "concentration" });
  const CharacterRollModeTargets = Object.freeze(["先攻", ...Object.keys(CharacterSkillAbilities), ...Object.keys(SAVE_ROLL_TARGETS),
    ...Object.keys(SPECIAL_ROLL_TARGETS), ...Object.keys(CHECK_ROLL_TARGETS)]);

  /**
   * 優勢／劣勢的目標（內容檔與給予的寫法：技能 ID、「先攻」「力量豁免」「力量檢定」「死亡豁免」「專注」）換成標記的鍵，
   * 回傳 [{ key, label }]：技能 ID、「先攻」、save:<屬性>、check:<屬性>、deathSave、concentration。
   * 屬性檢定另外展開成那個屬性的技能（敏捷另含先攻），來源寫成「來源，力量檢定」（跑團標籤的滑鼠提示看得出是由屬性檢定帶出的）。
   */
  function expandRollModeTarget(target, label) {
    if (Object.hasOwn(SAVE_ROLL_TARGETS, target)) return [{ key: `save:${SAVE_ROLL_TARGETS[target]}`, label }];
    if (Object.hasOwn(SPECIAL_ROLL_TARGETS, target)) return [{ key: SPECIAL_ROLL_TARGETS[target], label }];
    if (Object.hasOwn(CHECK_ROLL_TARGETS, target)) {
      const ability = CHECK_ROLL_TARGETS[target];
      const derived = `${label}，${target}`;
      return [{ key: `check:${ability}`, label },
        ...Object.entries(CharacterSkillAbilities).filter(([, id]) => id === ability).map(([skill]) => ({ key: skill, label: derived })),
        ...(ability === "dex" ? [{ key: "先攻", label: derived }] : [])];
    }
    return [{ key: target, label }];
  }

  /**
   * 無條件的優勢與劣勢合起來（純函式）：advantages／disadvantages 是 { 目標: [來源…] }（目標同 expandRollModeTarget）。
   * cancelOnly 是 { 標記鍵: [來源…] }（已展開，例如 getEquipmentRollModeDisadvantages() 的結果）：只拿來抵銷同一鍵的優勢，自己不列。
   * 回傳 { 標記鍵: { mode, sources } }：同一個鍵同時有優勢與劣勢時互相抵銷、不列。跑團的優勢／劣勢標籤讀這裡。
   */
  function combineRollModes(advantages = {}, disadvantages = {}, cancelOnly = {}) {
    const collect = map => {
      const result = {};
      Object.entries(map).forEach(([target, labels]) => labels.forEach(label => expandRollModeTarget(target, label).forEach(({ key, label: text }) => {
        result[key] ||= [];
        if (!result[key].includes(text)) result[key].push(text);
      })));
      return result;
    };
    const advantage = collect(advantages);
    const disadvantage = collect(disadvantages);
    const result = {};
    [...new Set([...Object.keys(advantage), ...Object.keys(disadvantage)])].forEach((key) => {
      if (advantage[key] && (disadvantage[key] || cancelOnly?.[key]?.length)) return;
      result[key] = advantage[key] ? { mode: "advantage", sources: advantage[key] } : { mode: "disadvantage", sources: disadvantage[key] };
    });
    return result;
  }

  // CR 的數字（"1/4" → 0.25）；不是 CR 時 NaN。
  function crNumberOf(cr) {
    const text = String(cr ?? "").trim();
    if (!text) return Number.NaN;
    const parts = text.split("/").map(Number);
    return parts.length === 2 ? parts[0] / parts[1] : parts.length === 1 ? parts[0] : Number.NaN;
  }

  // 異獸夥伴的現有選擇、候選清單與怪物翻譯工具共用。不判斷是否由召喚而來，留給 DM。
  function getBeastCompanionCriteria(rule, level) {
    const { crCaps, maxIntelligence, excludeEvil, excludeSwarms } = rule;
    const cap = crCaps.reduce((value, step) => level >= step.level ? step.cr : value, crCaps[0].cr);
    const ceiling = crNumberOf(cap);
    const assess = row => {
      const cr = crNumberOf(row.cr);
      const over = !Number.isFinite(cr) || cr > ceiling;
      const unfit = Boolean(row.summon) || !(Number(row.int) <= maxIntelligence) || (excludeSwarms && Boolean(row.swarm))
        || (excludeEvil && String(row.alignment || "").includes("evil"));
      const requiredLevel = over ? crCaps.find(step => cr <= crNumberOf(step.cr))?.level : null;
      return { over, unfit, requiredLevel, eligible: !over && !unfit };
    };
    return { level, cap, next: crCaps.filter(step => step.level > level), maxIntelligence, excludeEvil, excludeSwarms, assess };
  }

  // 荒野形態可選的生物（跑團清單，含自創生物）：野獸、不是集群、CR 不超過 maxCr
  // （省略時是德魯伊本身的最高上限 1；子職給予「荒野形態 CR 上限」放寬時由呼叫端傳入）。
  // 職業頁「查看其他動物」的清單由建置用同一個判斷產生（tools/content/site-sources.js，用預設的上限、不含自創）。
  function isDruidWildShapeCandidate(row, maxCr = DRUID_WILD_SHAPE_MAX_CR) {
    if (!row || row.swarm || row.summon || !(Array.isArray(row.type) ? row.type.includes("beast") : row.type === "beast")) return false;
    const cr = crNumberOf(row.cr);
    return Number.isFinite(cr) && cr <= maxCr;
  }

  // 排序：CR 低到高；同一 CR 自創生物排最後（同怪物資料的清單）、沒有飛行速度的在前、有飛行的在後，其餘照清單列的順序。
  function sortDruidBeastForms(forms) {
    return forms.map((form, index) => ({ form, index }))
      .sort((a, b) => crNumberOf(a.form.cr) - crNumberOf(b.form.cr) || Number(Boolean(a.form.user)) - Number(Boolean(b.form.user))
        || Number(Boolean(a.form.hasFlight)) - Number(Boolean(b.form.hasFlight)) || a.index - b.index)
      .map(item => item.form);
  }

  // ── 荒野形態 CR 上限的給予（5e，規劃 21.31）：自訂子職能力的給予 wildShapeMaxCr（user-content.js 的 normalizeGrants），
  // 內容檔的職業／子職能力也可以寫同一個欄位（私人職業擴充用，content/schema/feature.schema.json）。
  // 形狀：{ divisor: 2|3|4, minimum?: CR }（德魯伊等級 ÷ N，無條件捨去，至少 minimum）或 { cr: CR }（固定）；CR 寫成 "1/4"、"1/2"、"1"…"10"。
  // 和德魯伊本身的上限取高的；只放寬 CR（集群照樣不列、飛行照樣要 8 級）。 ──
  const WILD_SHAPE_CR_VALUES = Object.freeze(["1/4", "1/2", ...Array.from({ length: 10 }, (_, index) => String(index + 1))]);
  const WILD_SHAPE_CR_DIVISORS = Object.freeze([2, 3, 4]);

  /** 給予 wildShapeMaxCr 合不合格（normalizeGrants 與跑團共用的判斷）。 */
  function isWildShapeCrGrant(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const keys = Object.keys(value);
    if (value.cr !== undefined) return keys.length === 1 && WILD_SHAPE_CR_VALUES.includes(value.cr);
    return WILD_SHAPE_CR_DIVISORS.includes(value.divisor) && keys.every(key => key === "divisor" || key === "minimum")
      && (value.minimum === undefined || WILD_SHAPE_CR_VALUES.includes(value.minimum));
  }

  /** 給予在某個德魯伊等級算出的 CR 上限（數字）；不合格時 NaN。 */
  function wildShapeCrOfGrant(grant, level) {
    if (!isWildShapeCrGrant(grant)) return Number.NaN;
    if (grant.cr !== undefined) return crNumberOf(grant.cr);
    const value = Math.floor((Number.parseInt(level, 10) || 0) / grant.divisor);
    return Math.max(value, grant.minimum === undefined ? 0 : crNumberOf(grant.minimum));
  }

  /** 給予的說明文字：「德魯伊等級 ÷ 3（無條件捨去，至少 1）」或「CR 2」。 */
  function describeWildShapeCrGrant(grant) {
    if (!isWildShapeCrGrant(grant)) return "";
    if (grant.cr !== undefined) return `CR ${grant.cr}`;
    return `德魯伊等級 ÷ ${grant.divisor}（無條件捨去${grant.minimum === undefined ? "" : `，至少 ${grant.minimum}`}）`;
  }

  /** CR 數字的顯示（0.25 →「1/4」）。 */
  function formatCrNumber(value) {
    return value === 0.125 ? "1/8" : value === 0.25 ? "1/4" : value === 0.5 ? "1/2" : String(value);
  }

  /**
   * 目前生效的 CR 上限給予：[{ grant, label, level }]（label 是「名稱（子職）」；level 是內容檔能力的等級，自訂子職能力已照職業等級篩過、寫 0）。
   * 只有德魯伊才有；自訂子職能力（getActiveEffectSources 的 subclass 來源）與目前德魯伊職業、子職的內容檔能力。
   */
  function getDruidWildShapeCrGrants() {
    const entry = getCharacterClassEntries().find(item => item.classId === "druid");
    if (!entry) return [];
    // CR 決定目前形態是否有效，這裡讀子職來源時不需要反查形態的穿戴。
    const grants = getActiveEffectSources({ wildShape: null }).filter(item => item.source?.kind === "subclass" && isWildShapeCrGrant(item.effects?.wildShapeMaxCr))
      .map(item => ({ grant: item.effects.wildShapeMaxCr, label: formatEffectSourceLabel(item.source), level: 0 }));
    getClassFeatureRules("druid", entry.subclassId).filter(feature => isWildShapeCrGrant(feature.wildShapeMaxCr))
      .forEach(feature => grants.push({ grant: feature.wildShapeMaxCr, label: formatEffectSourceLabel({ kind: feature.subclass ? "subclass" : "class", label: feature.name }), level: feature.level }));
    return grants;
  }

  /**
   * 某個德魯伊等級的荒野形態 CR 上限：{ maxCr, base（德魯伊本身）, sources: [{ label, value, grant }]（生效的給予，大的在前） }。
   * grants 省略時讀目前的角色（getDruidWildShapeCrGrants）。
   */
  function getDruidWildShapeMaxCr(level, grants = getDruidWildShapeCrGrants(), { wear, includeItems = true } = {}) {
    const numeric = Number.parseInt(level, 10) || 0;
    const base = getDruidWildShapeRules(numeric).maxCr;
    const sources = grants.filter(item => numeric >= item.level).map(item => ({ label: item.label, value: wildShapeCrOfGrant(item.grant, numeric), grant: item.grant }))
      .filter(item => Number.isFinite(item.value));
    if (includeItems && numeric >= 2) {
      sources.push(...(globalScope.Transformation?.boosts("druid-wild-shape", wear) || []).map(item => ({
        ...item, item: true
      })));
    }
    sources.sort((a, b) => b.value - a.value);
    return { maxCr: Math.max(base, ...sources.map(item => item.value)), base, sources };
  }

  // 荒野形態清單：[{ key, label, cr, hasFlight?, user? }]（key 是生物 ID，label 是中文名），
  // 依 sortDruidBeastForms 排序。清單的上限是德魯伊本身的最高上限（CR 1）與目前角色放寬後的上限取高的；超過的形態算清單外（保留、不顯示、不算數量）。
  // 怪物資料依上限快取，跑團可用的資料包變動時重建。自創生物每次都從 BestiaryCatalog 讀。
  const druidBeastFormCache = new Map();
  let druidBeastFormRevision;
  function currentDruidListCeiling() {
    const entry = getCharacterClassEntries().find(item => item.classId === "druid");
    return entry ? getDruidWildShapeMaxCr(entry.level).maxCr : DRUID_WILD_SHAPE_MAX_CR;
  }
  function getDruidBeastForms(maxCr) {
    const catalog = globalScope.BestiaryCatalog;
    if (!catalog) return [];
    const ceiling = Math.max(DRUID_WILD_SHAPE_MAX_CR, Number.isFinite(maxCr) ? maxCr : currentDruidListCeiling());
    const toForm = row => Object.freeze({ key: row.id, label: row.name, cr: String(row.cr), ...(row.fly ? { hasFlight: true } : {}), ...(row.user ? { user: true } : {}) });
    const revision = catalog.getTabletopRevision();
    if (revision !== druidBeastFormRevision) {
      druidBeastFormCache.clear();
      druidBeastFormRevision = revision;
    }
    if (!druidBeastFormCache.has(ceiling)) {
      const rows = catalog.listForTabletop({ includeUser: false });
      if (!rows.length) return [];
      druidBeastFormCache.set(ceiling, rows.filter(row => isDruidWildShapeCandidate(row, ceiling)).map(toForm));
    }
    const users = (catalog.listUser?.() || []).filter(row => isDruidWildShapeCandidate(row, ceiling)).map(toForm);
    return Object.freeze(sortDruidBeastForms([...druidBeastFormCache.get(ceiling), ...users]));
  }

  /** 這種形態在這個德魯伊等級能不能變（CR、飛行）；maxCr 省略時讀目前角色在這個等級的上限（含給予）。 */
  function isDruidBeastAllowed(form, level, maxCr) {
    if (!form) return false;
    const rule = getDruidWildShapeRules(level);
    const cap = Number.isFinite(maxCr) ? maxCr : getDruidWildShapeMaxCr(level).maxCr;
    return rule.known > 0 && crNumberOf(form.cr) <= cap && (!form.hasFlight || rule.flight);
  }

  // 保留角色熟練與特性加值，以新屬性重算，再與野獸明列的技能／豁免取高。
  function calculateWildShapeCheck(originalTotal, originalScore, effectiveScore, beastTotal) {
    const own = Number(originalTotal) - calculateAbilityModifier(originalScore) + calculateAbilityModifier(effectiveScore);
    return Number.isFinite(beastTotal) ? Math.max(own, beastTotal) : own;
  }

  // 將純規則函式提供給 index.html 的傳統 script 呼叫。
  // 屬性 ID 的中文名稱（計算說明的「力量調整值」等顯示文字）。
  const CharacterAbilityLabels = Object.freeze({ str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" });

  Object.assign(globalScope, {
    calculateAbilityModifier,
    getPointBuyCost,
    canIncreasePointBuyScore,
    CharacterSkillAbilities,
    CharacterRollModeTargets,
    CharacterAbilityLabels,
    getCharacterMaxHpBreakdown,
    getArmorClassBreakdown,
    getCharacterSpeedBreakdown,
    getDruidWildShapeRules,
    getDruidWildShapeMaxCr,
    getDruidWildShapeCrGrants,
    isWildShapeCrGrant,
    wildShapeCrOfGrant,
    describeWildShapeCrGrant,
    formatCrNumber,
    WILD_SHAPE_CR_VALUES,
    WILD_SHAPE_CR_DIVISORS,
    isDruidBeastAllowed,
    isDruidWildShapeCandidate,
    getBeastCompanionCriteria,
    sortDruidBeastForms,
    getDruidBeastForms,
    calculateWildShapeCheck,
    calculateArmorClass,
    getArmorClassFormula,
    getActiveMagicEffects,
    isMagicItemEntryActive,
    getMagicItemAdvantages,
    getMagicItemRollOptions,
    getContentAdvantages,
    getD20FeatureOptions,
    getEquipmentRollModeDisadvantages,
    getRollModeMarks,
    calculateEffectiveAbilityScore,
    getEffectiveAbilityScore,
    getEffectiveAbilityValue,
    calculateCharacterMaxHp,
    calculateCharacterSpeed,
    getBarbarianFastMovementBonus,
    getRangerRovingBonus,
    getMonkUnarmoredMovementBonus,
    calculateProficiencyBonus,
    calculateWarlockInvocationSelectionLimit,
    classCanAccessSpellLevel,
    clampHpValue,
    formatSignedValue,
    getCharacterSizeForRace,
    canChooseCharacterSize,
    getRaceRules,
    getRaceText,
    getAllRaceRules,
    getRaceChoiceOption,
    getRaceChoiceOptionKey,
    getBackgroundRules,
    getBackgroundTools,
    getAllBackgroundRules,
    getBackgroundText,
    getBackgroundSource,
    getContentSourceLabel,
    formatContentSourceName,
    formatUserContentName,
    getUserContentGroupLabel,
    getContentSourceNotice,
    getFeatRules,
    getFeatText,
    getFeatName,
    getAllFeatRules,
    getFeatTypeLabel,
    getFeatTypeMinLevel,
    getFeatTypes,
    getDamageTypeLabel,
    getDamageTypes,
    getCharacterResourceSpecs,
    getUserResourceMaximum,
    getClassSaveProficiencies,
    getClassRules,
    getClassContentRevision,
    markClassContentChanged,
    getCharacterClassCatalog,
    getClassProgressionValue,
    getClassFeatureRules,
    getSelectedSubclassId,
    isValidSubclassSources,
    isMissingSubclassSource,
    getMissingSubclassSources,
    collectSubclassSources,
    getCharacterClassEntries,
    getCharacterTotalLevel,
    getCharacterClassLevel,
    hasCharacterClass,
    getCharacterStartingClassEntry,
    isCharacterLevelSet,
    inspectCharacterMulticlass,
    isCharacterMulticlassEnabled,
    getCharacterMulticlassState,
    setCharacterMulticlassState,
    getCharacterMulticlassOptions,
    getCharacterClassOptionValue,
    setCharacterMulticlassOptions,
    isCharacterClassOptionChecked,
    getClassOptionLimit,
    getCharacterHitDiceUsed,
    setCharacterHitDiceUsed,
    resetCharacterHitDiceUsed,
    pruneCharacterHitDiceUsed,
    getCharacterHitDice,
    restoreCharacterMulticlassState,
    collectCharacterMulticlassState,
    getEffectSourceKindLabel,
    formatEffectSourceLabel,
    getActiveEffectSources,
    getActiveEffectSummary,
    getActiveEffectAdvantages,
    getActiveEffectDisadvantages,
    getActiveEffectValues,
    getActiveEffectNumbers,
    getActiveEffectMovement,
    getEffectConditionLabel,
    isEffectConditionMet,
    resolveEffectBonusValue,
    describeEffectBonusValue,
    getEffectBonusDetail,
    getActiveEffectBonusEntries,
    getActiveEffectBonusList,
    getActiveEffectHitPoints,
    getActiveEffectUnarmoredAc,
    getActiveEffectAcMinimums,
    getActiveEffectAcFinal,
    getHitDieHealingEffects,
    getActiveEffectMediumArmorDexMax,
    getActiveEffectTargetedBonuses,
    isProficiencyEffectBonus,
    getActiveEffectAttackBonuses,
    isEffectAttackBonusApplicable,
    getActiveEffectSpellBonuses,
    formatEffectBonusLabel,
    combineRollModes,
    getSelectedSubclass,
    hasClassFeature,
    ATTUNEMENT_LIMIT_MAX,
    getAttunementLimit,
    getCharacterAttunementLimit,
    getClassSpellListIds,
    getClassBaseSpellListId,
    getSubclassSpellcastingRules,
    getThirdCasterSpellSlots,
    getClassMasteryOptions,
    getClassFreeCastFeatures,
    getClassResistances,
    getClassResistanceSources,
    getClassShortRestExhaustionRecovery,
    getClassProficiencies,
    getClassPickCount,
    getClassPicks,
    getClassGrants,
    evaluateClassValue,
    getClassValueText,
    hasClassValue,
    getHitDiceValues,
    getJackOfAllTradesBonus,
    getMetamagicSelectionLimit,
    getMonkMartialArtsDieByLevel,
    getPaladinAuraSavingThrowBonus,
    getShillelaghTargetHand,
    getShillelaghWeaponEffect,
    getClassSpellChoices,
    getClassSpellChoiceKeys,
    getSpellSlotCounts,
    getClassEntrySpellcasting,
    getClassEntryCasterLevel,
    getMulticlassRules,
    getMulticlassSpellSlots,
    getCharacterCasterEntries,
    getCharacterCustomClassStatus,
    getCharacterSpellSlots,
    getCharacterSpellcastingAbility,
    getClassSpellcastingAbilityIds,
    setCharacterSpellcastingAbility,
    getClassUsualSpellcastingAbility,
    getCharacterClassControlValue,
    getClassShortName,
    getClassMulticlassProficiencies,
    getCharacterProficiencySources,
    getClassPrimaryAbilities,
    getPreparedSpellLimit,
    getClassCantripLimit,
    hasSpellcastingCapabilityForSelections,
    normalizeCharacterSize,
    normalizeSignedValueText,
    parseExactSignedValue,
    parseSignedValue
  });
})(window);
