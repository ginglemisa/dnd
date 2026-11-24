/**
 * 角色卡上的自訂內容（全域 UserContent）：玩家在這張角色上自己寫的專長，之後的自訂子職也接在同一份資料。
 *
 * - 存在角色資料頂層 __userContent（{ version: 1, feats: [...], subclasses: [...] }），autosave、JSON 匯出都帶全部；
 *   分享只帶有被選到的自訂專長（getShareState）。沒有這個欄位的角色就是沒有自訂內容。
 * - apply() 把自訂內容轉成和內容檔建置產物相同的形狀，掛進 featRules／featText（先拿下上一次掛的，再掛新的），
 *   選單、資格、跑團按鈕、PDF 等既有讀取路徑都不用另寫一套。自訂專長的 ID 是 user-feat- 加 8 碼，
 *   內建內容不得使用 user- 開頭的 ID（建置檢查，見 tools/build.js）。
 * - 使用者的文字只用 DOM API 組成 HTML（textContent、createElement），不放進 innerHTML。
 * - 頂層只宣告，不碰 DOM；編輯視窗在玩家按按鈕時才建立。index.html 以 defer 載入，排在產生檔與 character-rules.js 之後。
 */
(function attachUserContent(globalScope) {
  "use strict";

  const VERSION = 1;
  // 上限（2026-11-24 使用者定案）：名稱同時是效果名稱與跑團按鈕名稱的上限；文字上限只算說明文字（不含名稱）。
  const LIMITS = Object.freeze({
    feats: 12,
    effects: 8,
    actions: 4,
    name: 12,
    effectText: 1000,
    featText: 1000,
    totalText: 10000
  });
  const MAX_LEVEL = 20;
  const FEAT_ID_PATTERN = /^user-feat-[a-z0-9]{8}$/u;
  const FEAT_KEYS = new Set(["id", "name", "type", "prerequisite", "repeatable", "proficiencies", "resource", "effects", "actions"]);
  // 次數資源（一個專長最多一個）：固定 1～20 次、等於熟練加值，或某屬性調整值（至少 1）；短休不恢復／恢復 1 次／全部恢復，長休全部恢復。
  const RESOURCE_MAX_USES = 20;
  const RESOURCE_SHORT_RECOVERY = Object.freeze({ 0: "短休不恢復", 1: "短休恢復 1 次", all: "短休全部恢復" });

  function normalizeResource(value) {
    if (!isPlainObject(value) || Object.keys(value).some(key => !["uses", "recover", "label"].includes(key))) return null;
    const uses = value.uses;
    if (!isPlainObject(uses)) return null;
    let normalizedUses = null;
    if (uses.kind === "fixed" && Object.keys(uses).length === 2 && Number.isInteger(uses.count) && uses.count >= 1 && uses.count <= RESOURCE_MAX_USES) {
      normalizedUses = { kind: "fixed", count: uses.count };
    } else if (uses.kind === "proficiency" && Object.keys(uses).length === 1) {
      normalizedUses = { kind: "proficiency" };
    } else if (uses.kind === "ability" && Object.keys(uses).length === 2 && Object.hasOwn(ABILITY_LABELS, uses.ability)) {
      normalizedUses = { kind: "ability", ability: uses.ability };
    }
    if (!normalizedUses) return null;
    const recover = value.recover;
    if (!isPlainObject(recover) || Object.keys(recover).length !== 1 || ![0, 1, "all"].includes(recover.short)) return null;
    const resource = { uses: normalizedUses, recover: { short: recover.short } };
    if (value.label !== undefined) {
      const label = cleanName(value.label);
      if (!label) return null;
      resource.label = label;
    }
    return resource;
  }
  // 給予熟練（只給技能頁的缺項與多勾提醒用，不替玩家勾）：任選的技能熟練、技能專精、工具熟練各 1～6 個。
  const PROFICIENCY_GRANTS = Object.freeze({ skills: "技能熟練", expertise: "技能專精", tools: "工具熟練" });
  const PROFICIENCY_GRANT_MAX = 6;
  const ABILITIES = Object.freeze([["str", "力量"], ["dex", "敏捷"], ["con", "體質"], ["int", "智力"], ["wis", "感知"], ["cha", "魅力"]]);
  const ABILITY_LABELS = Object.freeze(Object.fromEntries(ABILITIES));
  const ACTION_MODES = Object.freeze({ action: "動作", bonus: "附贈動作", reaction: "反應", movement: "移動" });
  const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;
  const EMPTY_STATE = Object.freeze({ version: VERSION, feats: Object.freeze([]) });

  let state = EMPTY_STATE;
  // 目前掛在 featRules／featText 上的自訂專長 ID（拿下時用）。
  let appliedFeatIds = [];
  let managing = false;

  // 一般物件（JSON 物件）：原型是 null 或某個 realm 的 Object.prototype（原型的原型是 null），不收陣列與類別實例。
  const isPlainObject = value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || Object.getPrototypeOf(prototype) === null;
  };
  const featTypes = () => globalScope.getFeatTypes?.() || ["origin", "general", "style", "epic"];

  // ── 驗證 ──

  function cleanName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    return name && name.length <= LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 說明文字可以有換行與 Tab，不能有其他控制字元。
  const TEXT_CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
  const TEXT_CONTROL_CHARS_GLOBAL = /[\u0000-\u0008\u000b-\u001f\u007f]/gu;

  function cleanText(value, limit) {
    if (typeof value !== "string") return null;
    const text = value.replace(/\r\n?/gu, "\n").trim();
    return text && text.length <= limit && !TEXT_CONTROL_CHARS.test(text) ? text : null;
  }

  // 護甲訓練的類別（和角色卡的護甲訓練 ARMOR_TRAINING_LABELS 同一組 ID）。
  const ARMOR_TRAINING = Object.freeze({ light: "輕甲", medium: "中甲", heavy: "重甲", shield: "盾牌" });

  // 先決條件只有通用專長與傳奇恩惠能寫（同內容檔），一次一種：屬性 13+（可多選，任一即可）、護甲訓練（輕甲／中甲／重甲／盾牌選一）、
  // 具有戰鬥風格（職業能力給的戰鬥風格專長選擇）、具施法能力。
  function normalizePrerequisite(value, type) {
    if (!["general", "epic"].includes(type) || !isPlainObject(value)) return null;
    const keys = Object.keys(value);
    if (keys.length !== 1) return null;
    if (keys[0] === "abilities") {
      const list = value.abilities;
      if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length
        || list.some(id => !Object.hasOwn(ABILITY_LABELS, id))) return null;
      return { abilities: ABILITIES.map(([id]) => id).filter(id => list.includes(id)) };
    }
    if (keys[0] === "armor" && typeof value.armor === "string" && Object.hasOwn(ARMOR_TRAINING, value.armor)) return { armor: value.armor };
    if (keys[0] === "fightingStyle" && value.fightingStyle === true) return { fightingStyle: true };
    if (keys[0] === "spellcasting" && value.spellcasting === true) return { spellcasting: true };
    return null;
  }

  // ── 跑團按鈕的骰式（dice）：純函式，不碰 DOM，Node 可以直接測 ──
  // 模板例如「1d8+{感知}」「{熟練}d6」「2d6+{力量}+1d4」；只做字串比對與數字代入，不經 eval。
  const DICE_TEMPLATE_MAX_LENGTH = 40;
  const DICE_TEMPLATE_MAX_TERMS = 6;
  const DICE_TEMPLATE_MAX_NAMES = 4;
  const DICE_TEMPLATE_MAX_COUNT = 20;
  const DICE_TEMPLATE_MAX_NUMBER = 99;
  const DICE_TEMPLATE_SIDES = Object.freeze([3, 4, 6, 8, 10, 12, 20, 100]);
  // DiceRoller.parseExpression 的上限：總骰數 100、常數 999。
  const DICE_TOTAL_LIMIT = 100;
  const DICE_CONSTANT_LIMIT = 999;
  // 可用的名稱；signed：來源說明寫正負號（調整值、命中加值），熟練與等級不寫。
  const DICE_TEMPLATE_NAMES = Object.freeze({
    熟練: { signed: false }, 力量: { signed: true }, 敏捷: { signed: true }, 體質: { signed: true },
    智力: { signed: true }, 感知: { signed: true }, 魅力: { signed: true }, 等級: { signed: false }, 法術攻擊: { signed: true }
  });
  const DICE_ABILITY_NAMES = Object.freeze(["力量", "敏捷", "體質", "智力", "感知", "魅力"]);
  const DICE_NAME_LIST = Object.keys(DICE_TEMPLATE_NAMES).map(name => `{${name}}`).join("、");
  const DICE_MESSAGES = Object.freeze({
    tooLong: `骰式最多 ${DICE_TEMPLATE_MAX_LENGTH} 字。`,
    characters: `骰式只能用數字、d、+、- 和 ${DICE_NAME_LIST}。`,
    firstTerm: "骰式要從骰子開始，例如 1d8+{感知}。",
    sides: "骰面只能是 d3、d4、d6、d8、d10、d12、d20、d100。",
    count: `骰數請填 1～${DICE_TEMPLATE_MAX_COUNT}，或用 {熟練}、{等級} 等名稱，例如 {熟練}d6。`,
    number: `骰式裡的數字請填 0～${DICE_TEMPLATE_MAX_NUMBER}。`,
    size: `骰式最多 ${DICE_TEMPLATE_MAX_TERMS} 項、${DICE_TEMPLATE_MAX_NAMES} 個名稱。`,
    tooMany: `這個骰式在某些等級會擲不了（超過 ${DICE_TOTAL_LIMIT} 顆骰子），請改小骰數。`
  });
  const unknownNameMessage = name => `不認得「{${name}}」。可用的名稱：${DICE_NAME_LIST}。`;

  /**
   * 檢查骰式模板，回傳 { ok, error, terms }。terms 每項是
   * { sign: 1|-1, kind: "dice", count（數字）或 countName（名稱）, sides } 、{ sign, kind: "number", value } 或 { sign, kind: "name", name }。
   * 編輯視窗與 normalize 共用；全形＋、−、－先換成半形，空白忽略，d 大小寫都可以。
   */
  function parseDiceTemplate(text) {
    const fail = error => ({ ok: false, error, terms: [] });
    if (typeof text !== "string") return fail(DICE_MESSAGES.characters);
    if (text.length > DICE_TEMPLATE_MAX_LENGTH) return fail(DICE_MESSAGES.tooLong);
    const source = text.replace(/＋/gu, "+").replace(/[−－]/gu, "-").replace(/\s+/gu, "");
    if (!source) return fail(DICE_MESSAGES.firstTerm);
    for (const match of source.matchAll(/\{([^{}]*)\}/gu)) {
      if (!Object.hasOwn(DICE_TEMPLATE_NAMES, match[1])) return fail(unknownNameMessage(match[1]));
    }
    if (!/^(?:[0-9dD+-]|\{[^{}]+\})+$/u.test(source)) return fail(DICE_MESSAGES.characters);
    const terms = [];
    let names = 0;
    const pattern = /([+-]?)((?:\{[^{}]+\}|[0-9dD])+)/gu;
    let cursor = 0;
    for (const match of source.matchAll(pattern)) {
      if (match.index !== cursor) return fail(DICE_MESSAGES.characters);
      cursor = match.index + match[0].length;
      const sign = match[1] === "-" ? -1 : 1;
      if (!match[1] && terms.length) return fail(DICE_MESSAGES.characters);
      if (match[1] && !terms.length) return fail(DICE_MESSAGES.firstTerm);
      const body = match[2];
      const dice = /^(\{[^{}]+\}|\d+)[dD](.*)$/u.exec(body);
      if (dice) {
        if (!/^\d+$/u.test(dice[2]) || !DICE_TEMPLATE_SIDES.includes(Number(dice[2]))) return fail(DICE_MESSAGES.sides);
        const sides = Number(dice[2]);
        if (dice[1].startsWith("{")) {
          names += 1;
          terms.push({ sign, kind: "dice", countName: dice[1].slice(1, -1), sides });
        } else {
          const count = Number(dice[1]);
          if (!Number.isInteger(count) || count < 1 || count > DICE_TEMPLATE_MAX_COUNT) return fail(DICE_MESSAGES.count);
          terms.push({ sign, kind: "dice", count, sides });
        }
      } else if (/^\{[^{}]+\}$/u.test(body)) {
        names += 1;
        terms.push({ sign, kind: "name", name: body.slice(1, -1) });
      } else if (/^\d+$/u.test(body)) {
        const value = Number(body);
        if (value > DICE_TEMPLATE_MAX_NUMBER) return fail(DICE_MESSAGES.number);
        terms.push({ sign, kind: "number", value });
      } else {
        return fail(DICE_MESSAGES.characters);
      }
    }
    if (cursor !== source.length || !terms.length) return fail(DICE_MESSAGES.characters);
    if (terms.length > DICE_TEMPLATE_MAX_TERMS || names > DICE_TEMPLATE_MAX_NAMES) return fail(DICE_MESSAGES.size);
    if (terms[0].kind !== "dice") return fail(DICE_MESSAGES.firstTerm);
    // 每個名稱代入 1 和 20 都要擲得了（骰數上限是 parseExpression 的總骰數 100）。
    for (const trial of [1, 20]) {
      const values = Object.fromEntries(Object.keys(DICE_TEMPLATE_NAMES).map(name => [name, trial]));
      if (!resolveDiceTemplate(terms, values).ok) return fail(DICE_MESSAGES.tooMany);
    }
    return { ok: true, error: "", terms };
  }

  const signedNumber = value => `${value < 0 ? "−" : "+"}${Math.abs(value)}`;

  /**
   * 代入角色數值（values：名稱 → 數字，沒有值為 null），回傳
   * { ok, expression, note, skipped, reason, name }：
   * - expression 是交給 DiceRoller 的一般骰式；note 是代入來源（「感知 +3」「熟練 3」）。
   * - 名稱當骰數、代入後 0 或負數：那組不擲，記在 skipped（[{ name, count, sides }]）；全部骰子都不擲時 ok 為 false、reason "noDice"。
   * - 名稱沒有值（例如沒有施法能力的 {法術攻擊}）：ok false、reason "missing"、name。
   * - 總骰數超過 100 或常數超過 999：ok false、reason "tooMany"。
   */
  function resolveDiceTemplate(terms, values) {
    const notes = new Map();
    const skipped = [];
    const dice = [];
    let constant = 0;
    const read = name => {
      const value = values?.[name];
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
      const number = Math.trunc(Number(value));
      if (!notes.has(name)) notes.set(name, `${name} ${DICE_TEMPLATE_NAMES[name]?.signed ? signedNumber(number) : number}`);
      return number;
    };
    for (const term of terms) {
      if (term.kind === "dice") {
        let count = term.count;
        if (term.countName) {
          count = read(term.countName);
          if (count === null) return { ok: false, reason: "missing", name: term.countName, expression: "", note: "", skipped };
          if (count <= 0) {
            skipped.push({ name: term.countName, count, sides: term.sides });
            continue;
          }
        }
        dice.push({ sign: term.sign, count, sides: term.sides });
      } else if (term.kind === "name") {
        const value = read(term.name);
        if (value === null) return { ok: false, reason: "missing", name: term.name, expression: "", note: "", skipped };
        constant += term.sign * value;
      } else {
        constant += term.sign * term.value;
      }
    }
    const note = [...notes.values()].join("、");
    // parseExpression 要求第一項是骰子：拿第一組正的骰子打頭，其餘照原順序。
    const leadIndex = dice.findIndex(term => term.sign > 0);
    if (leadIndex < 0) return { ok: false, reason: "noDice", expression: "", note, skipped };
    const ordered = [dice[leadIndex], ...dice.filter((_, index) => index !== leadIndex)];
    const totalDice = ordered.reduce((total, term) => total + term.count, 0);
    if (totalDice > DICE_TOTAL_LIMIT || Math.abs(constant) > DICE_CONSTANT_LIMIT) return { ok: false, reason: "tooMany", expression: "", note, skipped };
    const expression = ordered.map((term, index) => `${index ? (term.sign < 0 ? "-" : "+") : ""}${term.count}d${term.sides}`).join("")
      + (constant ? `${constant < 0 ? "-" : "+"}${Math.abs(constant)}` : "");
    return { ok: true, reason: "", expression, note, skipped };
  }

  // 「{力量}d6 的骰數是 −1，這組不擲」。
  const describeSkippedDice = skipped => skipped.map(item => `{${item.name}}d${item.sides} 的骰數是 ${item.count < 0 ? "−" : ""}${Math.abs(item.count)}，這組不擲`).join("；");

  // ── 說明文字裡的名稱：骰式的名稱，另加只用在說明裡的 {法術DC} 與 {DC力量}…{DC魅力} ──
  // 跑團顯示目前的數值（例如「1d8+{感知}」→「1d8+3」，之後可以點來擲），角色卡（專長說明、動作頁）顯示文字。
  const TEXT_NAMES = Object.freeze({
    熟練: { word: "熟練加值", signed: false },
    ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [name, { word: `${name}調整值`, signed: true }])),
    等級: { word: "角色等級", signed: false },
    法術攻擊: { word: "法術命中加值", signed: true },
    法術DC: { word: "法術豁免難度", signed: false },
    ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [`DC${name}`, { word: `8＋熟練加值＋${name}調整值`, signed: false }]))
  });
  // 名稱前面緊接的正負號一起處理（「+{力量}」在力量 −1 時是「-1」）；名稱後面緊接「d數字」時是骰數，只寫數字。
  const TEXT_NAME_PATTERN = /([+＋\-−－]?)([ \t]*)\{([^{}\n]{1,12})\}([dD](?=\d))?/gu;

  /** 角色卡顯示：名稱換成文字（「感知調整值」），不認得的照原文。 */
  function describeUserText(text) {
    return String(text ?? "").replace(TEXT_NAME_PATTERN, (whole, sign, space, name, die) => Object.hasOwn(TEXT_NAMES, name)
      ? `${sign}${space}${TEXT_NAMES[name].word}${die || ""}` : whole);
  }

  /** 跑團顯示：名稱換成目前的數值（values：名稱 → 數字，沒有值為 null，顯示「—」），不認得的照原文。 */
  function substituteUserText(text, values) {
    return String(text ?? "").replace(TEXT_NAME_PATTERN, (whole, sign, space, name, die) => {
      if (!Object.hasOwn(TEXT_NAMES, name)) return whole;
      const raw = values?.[name];
      const value = raw === null || raw === undefined || !Number.isFinite(Number(raw)) ? null : Math.trunc(Number(raw));
      if (value === null) return `${sign}${space}—${die || ""}`;
      if (die) return `${sign}${space}${value}${die}`;
      if (sign) {
        const signed = /[-−－]/u.test(sign) ? -value : value;
        return `${signed < 0 ? "-" : "+"}${Math.abs(signed)}`;
      }
      return `${space}${TEXT_NAMES[name].signed ? signedNumber(value) : value}`;
    });
  }

  // 一個自訂專長；任何欄位不合格（含不認得的欄位）就回傳 null，由 normalize 整份拒絕。
  function normalizeFeat(value) {
    if (!isPlainObject(value) || Object.keys(value).some(key => !FEAT_KEYS.has(key))) return null;
    if (typeof value.id !== "string" || !FEAT_ID_PATTERN.test(value.id)) return null;
    const name = cleanName(value.name);
    if (!name || !featTypes().includes(value.type)) return null;
    const feat = { id: value.id, name, type: value.type };
    if (value.prerequisite !== undefined) {
      const prerequisite = normalizePrerequisite(value.prerequisite, value.type);
      if (!prerequisite) return null;
      feat.prerequisite = prerequisite;
    }
    if (value.proficiencies !== undefined) {
      const grants = value.proficiencies;
      if (!isPlainObject(grants) || !Object.keys(grants).length || Object.entries(grants).some(([kind, count]) => !Object.hasOwn(PROFICIENCY_GRANTS, kind)
        || !Number.isInteger(count) || count < 1 || count > PROFICIENCY_GRANT_MAX)) return null;
      feat.proficiencies = Object.fromEntries(Object.keys(PROFICIENCY_GRANTS).filter(kind => grants[kind]).map(kind => [kind, grants[kind]]));
    }
    if (value.repeatable !== undefined && typeof value.repeatable !== "boolean") return null;
    if (value.repeatable) feat.repeatable = true;
    if (!Array.isArray(value.effects) || !value.effects.length || value.effects.length > LIMITS.effects) return null;
    feat.effects = [];
    let textLength = 0;
    for (const effect of value.effects) {
      if (!isPlainObject(effect) || Object.keys(effect).some(key => !["name", "text"].includes(key))) return null;
      const effectName = cleanName(effect.name);
      const text = cleanText(effect.text, LIMITS.effectText);
      if (!effectName || !text) return null;
      textLength += text.length;
      feat.effects.push({ name: effectName, text });
    }
    if (textLength > LIMITS.featText) return null;
    if (value.resource !== undefined) {
      const resource = normalizeResource(value.resource);
      if (!resource) return null;
      feat.resource = resource;
    }
    if (value.actions !== undefined) {
      if (!Array.isArray(value.actions) || value.actions.length > LIMITS.actions) return null;
      const actions = [];
      for (const action of value.actions) {
        if (!isPlainObject(action) || Object.keys(action).some(key => !["mode", "label", "level", "dice", "useResource"].includes(key))) return null;
        // 使用時扣 1 次：專長要有次數資源。
        if (action.useResource !== undefined && (action.useResource !== true || !feat.resource)) return null;
        const label = cleanName(action.label);
        if (!label || !Object.hasOwn(ACTION_MODES, action.mode)
          || !Number.isInteger(action.level) || action.level < 1 || action.level > MAX_LEVEL) return null;
        // 骰式（選填）：存模板（「1d8+{感知}」），和編輯視窗用同一個 parseDiceTemplate 檢查；不填時不寫這個鍵。
        if (action.dice !== undefined && (typeof action.dice !== "string" || !action.dice.trim() || !parseDiceTemplate(action.dice.trim()).ok)) return null;
        actions.push({ mode: action.mode, label, level: action.level, ...(action.useResource ? { useResource: true } : {}),
          ...(action.dice !== undefined ? { dice: action.dice.trim() } : {}) });
      }
      if (actions.length) feat.actions = actions;
    }
    return feat;
  }

  // 內建專長的 ID 就是名稱；自訂專長（source: user）掛進 featRules 時鍵是 user-feat-…，不會和名稱相撞。
  function isBuiltInFeatName(name) {
    const rules = typeof featRules === "undefined" ? null : featRules;
    return Boolean(rules && Object.hasOwn(rules, name) && rules[name]?.source !== "user");
  }

  const featTextLength = feat => feat.effects.reduce((total, effect) => total + effect.text.length, 0);

  /**
   * 驗證整份自訂內容並回傳整理過的複本（{ version, feats }）；有任何不合格的地方就回傳 null（匯入時整份拒絕、不覆寫原存檔）。
   * subclasses：自訂子職下一階段才做，這一版只接受空陣列。
   */
  function normalize(value) {
    if (!isPlainObject(value) || value.version !== VERSION) return null;
    if (Object.keys(value).some(key => !["version", "feats", "subclasses"].includes(key))) return null;
    const feats = value.feats === undefined ? [] : value.feats;
    const subclasses = value.subclasses === undefined ? [] : value.subclasses;
    if (!Array.isArray(feats) || feats.length > LIMITS.feats) return null;
    if (!Array.isArray(subclasses) || subclasses.length) return null;
    const ids = new Set();
    const names = new Set();
    const result = [];
    let totalText = 0;
    for (const item of feats) {
      const feat = normalizeFeat(item);
      // 名稱（已去掉前後空白）不可和內建專長或同一張角色的其他自訂專長相同。
      if (!feat || ids.has(feat.id) || names.has(feat.name) || isBuiltInFeatName(feat.name)) return null;
      ids.add(feat.id);
      names.add(feat.name);
      totalText += featTextLength(feat);
      result.push(feat);
    }
    if (totalText > LIMITS.totalText) return null;
    return { version: VERSION, feats: result };
  }

  const copyState = value => JSON.parse(JSON.stringify(value));

  // ── 轉成內建形狀（featRules／featText）──

  // 說明文字：空一行分段；行首「- 」是清單（顯示「·」）；**粗體**。回傳 [{ kind: "line"|"item"|"spacer", text }]。
  function textBlocks(text) {
    const blocks = [];
    text.split(/\n[ \t]*\n+/u).forEach((paragraph, index) => {
      if (index) blocks.push({ kind: "spacer", text: "" });
      paragraph.split("\n").map(line => line.trim()).filter(Boolean).forEach(line => {
        const item = /^-\s+(.*)$/u.exec(line);
        blocks.push(item ? { kind: "item", text: item[1] } : { kind: "line", text: line });
      });
    });
    return blocks;
  }

  // **粗體**：成對的 ** 之間是粗體，沒配對的 ** 照原文顯示。
  function appendInline(parent, text) {
    const parts = text.split("**");
    if (parts.length % 2 === 0) parts.splice(parts.length - 2, 2, `${parts[parts.length - 2]}**${parts[parts.length - 1]}`);
    parts.forEach((part, index) => {
      if (!part) return;
      if (index % 2) {
        const strong = document.createElement("strong");
        strong.textContent = part;
        parent.appendChild(strong);
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    });
  }

  const plainInline = text => {
    const parts = text.split("**");
    return parts.length % 2 ? parts.join("") : text;
  };
  // 效果的純文字；跑團按鈕的說明保留名稱（跑團顯示時才代入數值），其餘（plain）換成文字。
  const effectPlain = (effect, { describe = false } = {}) => textBlocks(describe ? describeUserText(effect.text) : effect.text)
    .map(block => block.kind === "spacer" ? "" : `${block.kind === "item" ? "·" : ""}${plainInline(block.text)}`).join("\n");

  function prerequisiteText(feat) {
    if (feat.type === "style") return "需具備職業特性「戰鬥風格」";
    const minLevel = globalScope.getFeatTypeMinLevel?.(feat.type) || 1;
    const prerequisite = feat.prerequisite || {};
    const condition = prerequisite.abilities ? `${prerequisite.abilities.map(id => ABILITY_LABELS[id]).join("或")} 13+`
      : prerequisite.armor ? `具${ARMOR_TRAINING[prerequisite.armor]}訓練`
        : prerequisite.fightingStyle ? "具職業特性「戰鬥風格」"
          : prerequisite.spellcasting ? "具施法或契約魔法能力" : "";
    return [minLevel > 1 ? `${minLevel} 級以上` : "", condition].filter(Boolean).join("；");
  }

  const SOURCE_NOTICE = "「自訂」是玩家在這張角色卡上自己寫的專長，網站不會自動套用效果或計算數值。";

  function featSubtitle(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const sourceLabel = globalScope.getContentSourceLabel?.("user") || "自訂";
    const prerequisite = prerequisiteText(feat);
    return `${type?.full || ""}・${sourceLabel}${prerequisite ? `（${prerequisite}）` : ""}`;
  }

  // 說明 HTML 與內容檔建置的結構相同（標題、副標，每個效果前空一段），由 DOM 序列化產生。
  function renderFeatHtml(feat) {
    const root = document.createElement("div");
    const div = (className, text) => {
      const element = document.createElement("div");
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const body = div("feat-desc-body");
    feat.effects.forEach(effect => {
      body.appendChild(div("feat-desc-spacer"));
      // 第一行是「**效果名稱**：」接說明的第一行；說明以清單開頭時，名稱自成一行。
      const head = document.createElement("strong");
      head.textContent = effect.name;
      const headLine = div();
      headLine.append(head, document.createTextNode("："));
      body.appendChild(headLine);
      let headFilled = false;
      textBlocks(describeUserText(effect.text)).forEach(block => {
        if (block.kind === "spacer") {
          body.appendChild(div("feat-desc-spacer"));
          return;
        }
        if (!headFilled && block.kind === "line") {
          appendInline(headLine, block.text);
          headFilled = true;
          return;
        }
        headFilled = true;
        const line = div();
        appendInline(line, `${block.kind === "item" ? "·" : ""}${block.text}`);
        body.appendChild(line);
      });
    });
    body.append(div("feat-desc-spacer"), div("feat-expansion-notice", SOURCE_NOTICE));
    root.append(div("feat-desc-title", feat.name), div("feat-desc-subtitle", featSubtitle(feat)), body);
    return root.innerHTML;
  }

  const actionKey = (feat, index) => `${feat.id}-a${index + 1}`;

  function toFeatRules(feat) {
    return {
      type: feat.type,
      source: "user",
      ...(feat.repeatable ? { repeatable: true } : {}),
      ...(feat.prerequisite?.abilities ? { abilities: [...feat.prerequisite.abilities] } : {}),
      ...(feat.prerequisite?.armor ? { armorTraining: feat.prerequisite.armor } : {}),
      ...(feat.prerequisite?.fightingStyle ? { fightingStyle: true } : {}),
      ...(feat.prerequisite?.spellcasting ? { spellcasting: true } : {}),
      // proficiency-check.js 讀這裡，把名額算進技能頁的缺項與多勾提醒。
      ...(feat.proficiencies ? { proficiencyChoices: { ...feat.proficiencies } } : {}),
      // 次數資源：character-rules.js 的 getCharacterResourceSpecs 讀這裡（選了而且可用的專長才出現），休息恢復、資源區與「使用能力」照職業資源。
      ...(feat.resource ? { resource: { key: `${feat.id}-r`, label: feat.resource.label || feat.name, uses: { ...feat.resource.uses },
        recover: { short: feat.resource.recover.short } } } : {}),
      actions: (feat.actions || []).map((action, index) => ({ key: actionKey(feat, index), mode: action.mode, label: action.label, level: action.level,
        ...(action.useResource ? { useResource: true } : {}), ...(action.dice ? { dice: action.dice } : {}) }))
    };
  }

  function toFeatText(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const format = globalScope.formatContentSourceName || ((name, source, tags) => `${name}(${tags.join("・")})`);
    const effectsPlain = (options = {}) => feat.effects.map(effect => `${effect.name}：${effectPlain(effect, options)}`).join("\n\n");
    return {
      name: feat.name,
      label: format(feat.name, "user", [type?.short].filter(Boolean)),
      html: renderFeatHtml(feat),
      plain: [feat.name, featSubtitle(feat), "", effectsPlain({ describe: true }), "", SOURCE_NOTICE].join("\n"),
      pdf: [format(feat.name, "", [type?.short].filter(Boolean))],
      // 跑團按鈕的說明：同名效果的內容；沒有同名效果時是全部效果。保留 {名稱}，跑團顯示時才代入（renderUserActionDescription）。
      actions: Object.fromEntries((feat.actions || []).map((action, index) => {
        const effect = feat.effects.find(item => item.name === action.label);
        return [actionKey(feat, index), effect ? effectPlain(effect) : effectsPlain()];
      }))
    };
  }

  // ── 掛上與拿下 ──

  function featStores() {
    return {
      rules: typeof featRules === "undefined" ? null : featRules,
      text: typeof featText === "undefined" ? null : featText
    };
  }

  function detach() {
    const { rules, text } = featStores();
    appliedFeatIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedFeatIds = [];
  }

  function attach() {
    const { rules, text } = featStores();
    if (!rules || !text) return;
    // 接在內建專長之後：選單依類別篩選，自訂專長排在同類別最後。
    state.feats.forEach(feat => {
      rules[feat.id] = toFeatRules(feat);
      text[feat.id] = toFeatText(feat);
      appliedFeatIds.push(feat.id);
    });
  }

  /**
   * 換上一份自訂內容（載入角色時在設任何欄位之前呼叫；沒有 __userContent 的角色傳 undefined，清掉上一張角色的內容）。
   * 不合格的資料當成沒有自訂內容（正常流程在 validateCharacterState 已先拒絕）。回傳是否為合格資料。
   */
  function apply(value) {
    const next = value === undefined || value === null ? EMPTY_STATE : normalize(value);
    detach();
    state = next || EMPTY_STATE;
    attach();
    return Boolean(next);
  }

  /** 存檔用：目前的自訂內容；沒有任何自訂內容時回傳 null（不寫進存檔）。 */
  function getState() {
    return state.feats.length ? copyState(state) : null;
  }

  // 資料裡用到的自訂專長 ID：任何一個字串值剛好是自訂專長 ID（專長選單、自行管理列、自訂背景的起源專長）。
  function collectUsedIds(data, ids) {
    const used = new Set();
    const pending = [data];
    let nodes = 0;
    while (pending.length && nodes < 50000) {
      const value = pending.pop();
      nodes += 1;
      if (typeof value === "string") {
        if (ids.has(value)) used.add(value);
      } else if (value && typeof value === "object") {
        Object.entries(value).forEach(([key, child]) => { if (key !== "__userContent") pending.push(child); });
      }
    }
    return used;
  }

  /** 分享用：只帶分享資料（data，已去掉不分享的欄位）裡有被選到的自訂專長；都沒用到時回傳 null。 */
  function getShareState(data) {
    if (!state.feats.length) return null;
    const used = collectUsedIds(data, new Set(state.feats.map(feat => feat.id)));
    const feats = state.feats.filter(feat => used.has(feat.id));
    return feats.length ? copyState({ version: VERSION, feats }) : null;
  }

  // ── 跑團：讀角色卡的數值、擲骰、顯示說明 ──

  // 屬性調整值（含魔法物品的有效值）；屬性未填當 0。
  function abilityModifier(id) {
    const raw = globalScope.getEffectiveAbilityValue?.(id) ?? document.getElementById(id)?.value;
    const score = Number.parseInt(String(raw ?? "").trim(), 10);
    return Number.isInteger(score) ? Math.floor((score - 10) / 2) : 0;
  }

  function readSignedField(id) {
    const text = String(document.getElementById(id)?.value || "").trim().replace(/[−－]/gu, "-").replace(/＋/gu, "+");
    return /^[+-]?\d+$/u.test(text) ? Number(text) : null;
  }

  /** 名稱代入用的角色數值：熟練加值、六項屬性調整值、等級、法術命中加值與豁免難度（沒有時為 null）、各屬性的 8＋熟練＋調整值。 */
  function getUserTextValues() {
    const levelValue = Number.parseInt(document.getElementById("level")?.value || "", 10);
    const level = Number.isInteger(levelValue) && levelValue > 0 ? levelValue : 1;
    const proficiency = Number(globalScope.getProficiencyBonus?.() ?? globalScope.calculateProficiencyBonus?.(level) ?? 2);
    const values = { 熟練: Number.isFinite(proficiency) ? proficiency : 2, 等級: level,
      法術攻擊: readSignedField("spell-attack-bonus"), 法術DC: readSignedField("spell-save-dc") };
    ABILITIES.forEach(([id, label]) => {
      values[label] = abilityModifier(id);
      values[`DC${label}`] = 8 + values.熟練 + values[label];
    });
    return values;
  }

  const diceRollerEnabled = () => globalScope.DiceRoller?.isEnabled?.() === true;
  const skippedCountText = item => `骰數是 ${item.count < 0 ? "−" : ""}${Math.abs(item.count)}（${item.name}）`;

  /**
   * 擲按鈕的骰式：按下時才讀角色卡的值，代入後交給 DiceRoller.rollExpression()。紀錄名稱「按鈕名稱 代入後骰式（代入來源；不擲的那組）」。
   * 擲不了時只用 toast 說明原因、不擲。回傳 DiceRoller 的結果或 null。
   */
  function rollUserDice(template, label) {
    const parsed = parseDiceTemplate(String(template || "").trim());
    if (!parsed.ok) return null;
    const notify = message => globalScope.AppDialog?.notify(message, { tone: "warning" });
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues());
    if (!resolved.ok) {
      if (resolved.reason === "missing") notify(`角色卡沒有${TEXT_NAMES[resolved.name]?.word || resolved.name}，請手動擲 ${template}。`);
      else if (resolved.reason === "noDice") notify(`${resolved.skipped.map(skippedCountText).join("、")}，這次沒有骰子可擲。`);
      else notify(`骰子太多（超過 ${DICE_TOTAL_LIMIT} 顆），請手動擲。`);
      return null;
    }
    const detail = [resolved.note, describeSkippedDice(resolved.skipped)].filter(Boolean).join("；");
    const shown = `${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}`;
    if (!diceRollerEnabled()) {
      notify(`擲骰功能已關閉，請手動擲 ${shown}。`);
      return null;
    }
    if (!globalScope.DiceRoller.canRollExpression(resolved.expression)) {
      notify(`骰子太多（超過 ${DICE_TOTAL_LIMIT} 顆），請手動擲。`);
      return null;
    }
    return globalScope.DiceRoller.rollExpression(resolved.expression, { label: `${label} ${resolved.expression}${detail ? `（${detail}）` : ""}` });
  }

  /** 「使用能力」確認視窗的骰式說明（「並擲 1d8+3（感知 +3）」）；擲不了時寫出原因，次數仍會扣。 */
  function describeActionDice(option) {
    const parsed = parseDiceTemplate(String(option?.dice || "").trim());
    if (!parsed.ok) return "";
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues());
    if (resolved.ok) return `並擲 ${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}`;
    if (resolved.reason === "missing") return `角色卡沒有${TEXT_NAMES[resolved.name]?.word || resolved.name}，不會擲骰`;
    if (resolved.reason === "noDice") return `${resolved.skipped.map(skippedCountText).join("、")}，這次沒有骰子可擲`;
    return "骰子太多，不會擲骰";
  }

  /**
   * 跑團說明區的自訂專長按鈕（action-panel.js 標 userContent 的選項）：說明的 {名稱} 代入目前數值，裡面的骰式照自訂動作可點；
   * 有骰式時下面多一個「擲骰：…」按鈕，按下直接擲（自訂專長沒有次數資源，沒有其他副作用）。
   */
  function renderUserActionDescription(target, option) {
    const values = getUserTextValues();
    const text = substituteUserText(option.userText ?? option.description, values);
    if (globalScope.TabletopMode?.appendCustomDiceText) globalScope.TabletopMode.appendCustomDiceText(target, text, option.label);
    else target.textContent = text;
    // 有次數資源的按鈕由「使用能力」先扣次數再擲（tabletop-actions.js），這裡不另外放擲骰按鈕。
    const parsed = option.dice && !option.resourceKey ? parseDiceTemplate(option.dice) : null;
    if (!parsed?.ok) return;
    const resolved = resolveDiceTemplate(parsed.terms, values);
    const row = element("div", "tabletop-user-dice");
    const button = element("button", "tabletop-dice-expression tabletop-user-dice__roll", `擲骰：${resolved.ok ? resolved.expression : option.dice}`);
    button.type = "button";
    button.disabled = !diceRollerEnabled();
    button.setAttribute("aria-label", button.disabled ? `${button.textContent}；請先開啟擲骰系統`
      : `擲 ${option.label} ${resolved.ok ? resolved.expression : option.dice}${resolved.note ? `（${resolved.note}）` : ""}`);
    button.addEventListener("click", () => rollUserDice(option.dice, option.label));
    row.appendChild(button);
    target.appendChild(row);
  }

  // ── 編輯視窗 ──

  const element = (tag, className = "", text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function createFeatId() {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const taken = new Set(state.feats.map(feat => feat.id));
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-feat-${token}`;
      if (!taken.has(id) && !globalScope.getFeatRules?.(id)) return id;
    }
    throw new Error("無法產生自訂專長 ID");
  }

  const featTypeShort = type => globalScope.getFeatTypeLabel?.(type)?.short || type;
  const usedByCustomBackground = featId => globalScope.CustomBackground?.getState()?.專長 === featId;
  const selectionLocations = featId => globalScope.getFeatSelectionLocations?.(featId) || [];
  const totalTextExcept = featId => state.feats.filter(feat => feat.id !== featId).reduce((total, feat) => total + featTextLength(feat), 0);

  // 自訂專長改動之後：重列專長選單、自訂背景說明，立刻存檔；存不了就換回原本的內容。
  function refreshSheet() {
    globalScope.refreshFeatMenusForContentChange?.();
    if (document.getElementById("background")?.value === "custom") globalScope.updateBackgroundFeature?.();
  }

  function commit(nextState) {
    const previous = copyState(state);
    if (!normalize(nextState)) return false;
    apply(nextState);
    refreshSheet();
    if (globalScope.saveAllFields?.() === false) {
      apply(previous);
      refreshSheet();
      return false;
    }
    return true;
  }

  // 字數提示：「已輸入／上限」。
  function counter(input, limit) {
    const output = element("span", "user-content-counter");
    output.setAttribute("aria-hidden", "true");
    const update = () => {
      const max = Number.isFinite(limit()) ? limit() : input.maxLength;
      output.textContent = `${input.value.length}／${max}`;
      output.classList.toggle("user-content-counter--full", input.value.length >= max);
    };
    input.addEventListener("input", update);
    update();
    return { output, update };
  }

  function textInput(id, value, limit, { multiline = false } = {}) {
    const input = document.createElement(multiline ? "textarea" : "input");
    input.id = id;
    input.dataset.stateTransient = "true";
    if (multiline) input.rows = 4;
    else {
      input.type = "text";
      input.autocomplete = "off";
    }
    input.maxLength = limit;
    input.value = value || "";
    input.setAttribute("aria-describedby", "user-feat-error");
    return input;
  }

  function labeled(labelText, input, counterOutput = null, className = "user-content-field") {
    const wrap = element("div", className);
    const head = element("div", "user-content-field__head");
    const label = element("label", "", labelText);
    label.htmlFor = input.id;
    head.appendChild(label);
    if (counterOutput) head.appendChild(counterOutput);
    wrap.append(head, input);
    return wrap;
  }

  function selectInput(id, options, value) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    options.forEach(([optionValue, text]) => select.appendChild(new Option(text, optionValue)));
    select.value = value;
    return select;
  }

  async function confirmDelete(feat, trigger) {
    if (usedByCustomBackground(feat.id)) {
      await globalScope.AppDialog.showMessage({
        title: "無法刪除自訂專長", trigger, confirmLabel: "知道了",
        message: `自訂背景的起源專長選了「${feat.name}」。請先在自訂背景改選其他起源專長，再刪除這個專長。`
      });
      return false;
    }
    const locations = selectionLocations(feat.id);
    const message = locations.length
      ? `「${feat.name}」目前用在：${locations.join("、")}。刪除後這些位置會改回未選擇。刪除後無法復原。`
      : `刪除「${feat.name}」？刪除後無法復原。`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: "刪除自訂專長", message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除專長", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 編輯（featId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openFeatEditor(featId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true) return false;
    const existing = featId ? state.feats.find(feat => feat.id === featId) || null : null;
    if (featId && !existing) return false;
    if (!existing && state.feats.length >= LIMITS.feats) return false;
    const inUse = existing ? selectionLocations(existing.id).length > 0 || usedByCustomBackground(existing.id) : false;
    const draft = existing ? copyState(existing) : {
      name: "", type: "general", effects: [{ name: "", text: "" }], actions: []
    };
    const otherText = totalTextExcept(existing?.id);
    const fields = {};
    let fieldSequence = 0;
    let effectRows = [];
    let actionRows = [];
    let error = null;
    let content = null;
    let result = false;

    const featTextUsed = () => effectRows.reduce((total, row) => total + row.text.value.length, 0);
    const featBudget = () => Math.min(LIMITS.featText, LIMITS.totalText - otherText);
    let totals = null;

    function syncLimits() {
      const used = featTextUsed();
      effectRows.forEach(row => {
        // 直接限制：每項 1000 字，且整個專長與整張角色的合計不超過上限（已打的字不截掉）。
        const room = featBudget() - (used - row.text.value.length);
        row.text.maxLength = Math.max(row.text.value.length, Math.min(LIMITS.effectText, room));
        row.textCounter.update();
      });
      if (totals) {
        totals.textContent = `效果說明合計 ${used}／${LIMITS.featText} 字；這張角色的自訂文字合計 ${otherText + used}／${LIMITS.totalText} 字。`;
      }
      effectRows.forEach((row, index) => {
        row.remove.disabled = effectRows.length <= 1;
        row.legend.textContent = `效果 ${index + 1}`;
      });
      addEffect.disabled = effectRows.length >= LIMITS.effects;
      effectLimitNote.hidden = !addEffect.disabled;
      actionRows.forEach((row, index) => { row.legend.textContent = `跑團按鈕 ${index + 1}`; });
      addAction.disabled = actionRows.length >= LIMITS.actions;
      actionLimitNote.hidden = !addAction.disabled;
    }

    function addEffectRow(effect = { name: "", text: "" }, focus = false) {
      const index = ++fieldSequence;
      const fieldset = element("fieldset", "user-content-item");
      const legend = element("legend", "user-content-item__legend");
      const name = textInput(`user-feat-effect-name-${index}`, effect.name, LIMITS.name);
      const nameCounter = counter(name, () => LIMITS.name);
      const text = textInput(`user-feat-effect-text-${index}`, effect.text, LIMITS.effectText, { multiline: true });
      const row = { fieldset, legend, name, text, remove: null, textCounter: null };
      row.textCounter = counter(text, () => text.maxLength);
      text.addEventListener("input", syncLimits);
      const remove = element("button", "user-content-item__remove", "刪除這項效果");
      remove.type = "button";
      remove.addEventListener("click", () => {
        effectRows = effectRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        (effectRows[0]?.name || addEffect).focus();
      });
      row.remove = remove;
      fieldset.append(legend, labeled("名稱", name, nameCounter.output), labeled("說明", text, row.textCounter.output), remove);
      effectList.appendChild(fieldset);
      effectRows.push(row);
      syncLimits();
      if (focus) name.focus();
    }

    function addActionRow(action = null, focus = false) {
      const index = ++fieldSequence;
      const minLevel = globalScope.getFeatTypeMinLevel?.(fields.type.value) || 1;
      const value = action || { mode: "action", label: effectRows[0]?.name.value.trim() || "", level: minLevel };
      const fieldset = element("fieldset", "user-content-item user-content-item--action");
      const legend = element("legend", "user-content-item__legend");
      const mode = selectInput(`user-feat-action-mode-${index}`, Object.entries(ACTION_MODES), value.mode);
      const label = textInput(`user-feat-action-label-${index}`, value.label, LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      const level = document.createElement("input");
      level.type = "number";
      level.id = `user-feat-action-level-${index}`;
      level.dataset.stateTransient = "true";
      level.min = "1";
      level.max = String(MAX_LEVEL);
      level.step = "1";
      level.inputMode = "numeric";
      level.value = String(value.level);
      const dice = textInput(`user-feat-action-dice-${index}`, value.dice || "", DICE_TEMPLATE_MAX_LENGTH);
      dice.spellcheck = false;
      dice.placeholder = "例如 1d8+{感知}";
      const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const diceNames = element("div", "user-content-dice-names");
      diceNames.appendChild(element("span", "user-content-note", "可用："));
      // 名稱按鈕：插在游標位置，手機上不必打大括號；放不下（超過 40 字）就不插。
      Object.keys(DICE_TEMPLATE_NAMES).forEach(name => {
        const insert = element("button", "user-content-dice-name", `{${name}}`);
        insert.type = "button";
        insert.setAttribute("aria-label", `在骰式插入 {${name}}`);
        insert.addEventListener("click", () => {
          const token = `{${name}}`;
          const start = dice.selectionStart ?? dice.value.length;
          const end = dice.selectionEnd ?? start;
          if (dice.value.length - (end - start) + token.length > DICE_TEMPLATE_MAX_LENGTH) return;
          dice.setRangeText(token, start, end, "end");
          dice.dispatchEvent(new Event("input", { bubbles: true }));
          dice.focus();
        });
        diceNames.appendChild(insert);
      });
      const dicePreview = element("p", "user-content-note user-content-dice-preview");
      dicePreview.id = `user-feat-action-dice-preview-${index}`;
      dicePreview.setAttribute("aria-live", "polite");
      dice.setAttribute("aria-describedby", `${dicePreview.id} user-feat-error`);
      const diceReminder = element("p", "user-content-note", "屬性調整值可能是 0 或負數，那時這組骰子不會擲。");
      // 即時預覽：用角色卡目前的數值代入；有錯時改成錯誤訊息。名稱當骰數而且是屬性時，多一行提醒（不擋儲存）。
      const updateDicePreview = () => {
        const template = dice.value.trim();
        const parsed = template ? parseDiceTemplate(template) : null;
        dicePreview.classList.toggle("user-content-dice-preview--error", Boolean(parsed && !parsed.ok));
        diceReminder.hidden = !parsed?.ok || !parsed.terms.some(term => DICE_ABILITY_NAMES.includes(term.countName));
        if (!parsed) {
          dicePreview.textContent = "不擲骰（骰式是選填）。";
          return;
        }
        if (!parsed.ok) {
          dicePreview.textContent = parsed.error;
          return;
        }
        const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues());
        const skipped = describeSkippedDice(resolved.skipped);
        dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
          : resolved.reason === "missing" ? `目前會擲：角色卡沒有${TEXT_NAMES[resolved.name].word}，按下時不擲骰。`
            : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
      };
      dice.addEventListener("input", updateDicePreview);
      updateDicePreview();
      const useLabel = element("label", "user-content-choice");
      const useResource = document.createElement("input");
      useResource.type = "checkbox";
      useResource.id = `user-feat-action-use-${index}`;
      useResource.dataset.stateTransient = "true";
      useResource.checked = value.useResource === true;
      useLabel.append(useResource, document.createTextNode("使用時扣 1 次次數資源（有骰式時先扣，扣成功才擲）"));
      const row = { fieldset, legend, mode, label, level, dice, useResource };
      const remove = element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      remove.addEventListener("click", () => {
        actionRows = actionRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        addAction.focus();
      });
      const grid = element("div", "user-content-action-grid");
      grid.append(labeled("分頁", mode), labeled("按鈕名稱", label, labelCounter.output), labeled("幾級起出現", level));
      const diceField = labeled("骰式（選填）", dice, diceCounter.output);
      diceField.append(diceNames, dicePreview, diceReminder);
      fieldset.append(legend, grid, useLabel, diceField, remove);
      syncResourceControls();
      actionList.appendChild(fieldset);
      actionRows.push(row);
      syncLimits();
      if (focus) mode.focus();
    }

    function syncPrerequisite() {
      const allowed = ["general", "epic"].includes(fields.type.value);
      prerequisiteBox.hidden = !allowed;
      prerequisiteNote.hidden = allowed;
      const kind = prerequisiteBox.querySelector("input[type=radio]:checked")?.value || "none";
      abilityChecks.forEach(check => { check.disabled = kind !== "abilities"; });
      armorSelect.disabled = kind !== "armor";
    }

    content = element("div", "user-content-form");
    const intro = element("p", "user-content-intro",
      "自訂專長只存在這張角色裡，跟著存檔、JSON 與分享連結走。網站不會替自訂專長自動計算數值，也不會自動加屬性；「屬性提升」之類的效果請自己改角色卡。");
    content.appendChild(intro);

    fields.name = textInput("user-feat-name", draft.name, LIMITS.name);
    const nameCounter = counter(fields.name, () => LIMITS.name);
    content.appendChild(labeled("專長名稱", fields.name, nameCounter.output));

    fields.type = selectInput("user-feat-type", featTypes().map(type => [type, featTypeShort(type)]), draft.type);
    fields.type.setAttribute("aria-describedby", "user-feat-type-note");
    const typeField = labeled("類別", fields.type);
    const typeNote = element("p", "user-content-note",
      "類別決定它出現在哪些專長選單：起源專長出現在背景、種族與自訂背景；通用專長 4 級起、傳奇恩惠 19 級起才列出。");
    typeNote.id = "user-feat-type-note";
    if (inUse) {
      // 換類別會讓已選的位置對不上（選單只列同類別），使用中的專長先鎖住。
      fields.type.disabled = true;
      typeNote.textContent = "這個專長正在使用中，不能改類別；要改類別，請先在專長選單換成其他專長。";
    }
    typeField.appendChild(typeNote);
    content.appendChild(typeField);

    const prerequisiteBox = element("fieldset", "user-content-prerequisite");
    prerequisiteBox.appendChild(element("legend", "", "先決條件"));
    const currentKind = draft.prerequisite?.abilities ? "abilities" : draft.prerequisite?.armor ? "armor"
      : draft.prerequisite?.fightingStyle ? "fightingStyle" : draft.prerequisite?.spellcasting ? "spellcasting" : "none";
    const radio = (kind, text) => {
      const label = element("label", "user-content-choice");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "user-feat-prerequisite";
      input.id = `user-feat-prerequisite-${kind}`;
      input.value = kind;
      input.dataset.stateTransient = "true";
      input.checked = kind === currentKind;
      input.addEventListener("change", syncPrerequisite);
      label.append(input, document.createTextNode(text));
      return label;
    };
    prerequisiteBox.append(radio("none", "無"), radio("abilities", "屬性 13 以上（任一項符合即可）："));
    const abilityGroup = element("div", "user-content-abilities");
    const abilityChecks = ABILITIES.map(([id, labelText]) => {
      const label = element("label", "user-content-choice");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = `user-feat-ability-${id}`;
      input.value = id;
      input.dataset.stateTransient = "true";
      input.checked = Boolean(draft.prerequisite?.abilities?.includes(id));
      label.append(input, document.createTextNode(labelText));
      abilityGroup.appendChild(label);
      return input;
    });
    const armorRow = element("div", "user-content-choice-row");
    const armorSelect = selectInput("user-feat-prerequisite-armor-type", Object.entries(ARMOR_TRAINING).map(([id, label]) => [id, `${label}訓練`]), draft.prerequisite?.armor || "heavy");
    armorSelect.setAttribute("aria-label", "需要哪一種護甲訓練");
    armorRow.append(radio("armor", "護甲訓練："), armorSelect);
    prerequisiteBox.append(abilityGroup, armorRow, radio("fightingStyle", "具有戰鬥風格"), radio("spellcasting", "具施法能力"));
    const prerequisiteNote = element("p", "user-content-note", "只有通用專長與傳奇恩惠能設定先決條件。");
    content.append(prerequisiteBox, prerequisiteNote);

    const repeatableLabel = element("label", "user-content-choice");
    fields.repeatable = document.createElement("input");
    fields.repeatable.type = "checkbox";
    fields.repeatable.id = "user-feat-repeatable";
    fields.repeatable.dataset.stateTransient = "true";
    fields.repeatable.checked = draft.repeatable === true;
    repeatableLabel.append(fields.repeatable, document.createTextNode("可以重複取得"));
    content.appendChild(repeatableLabel);

    const grantBox = element("fieldset", "user-content-prerequisite user-content-grants");
    grantBox.appendChild(element("legend", "", "給予熟練（選填）"));
    grantBox.appendChild(element("p", "user-content-note",
      "玩家自己選、自己勾。填了之後，技能頁的「尚未選完」與「多勾」提醒會把這幾格算進去；網站不會替你勾選。"));
    const grantGrid = element("div", "user-content-grant-grid");
    const grantInputs = Object.fromEntries(Object.entries(PROFICIENCY_GRANTS).map(([kind, label]) => {
      const input = document.createElement("input");
      input.type = "number";
      input.id = `user-feat-grant-${kind}`;
      input.dataset.stateTransient = "true";
      input.min = "0";
      input.max = String(PROFICIENCY_GRANT_MAX);
      input.step = "1";
      input.inputMode = "numeric";
      input.value = String(draft.proficiencies?.[kind] || 0);
      grantGrid.appendChild(labeled(`${label}（個）`, input));
      return [kind, input];
    }));
    grantBox.appendChild(grantGrid);
    content.appendChild(grantBox);

    const effectSection = element("section", "user-content-section");
    effectSection.appendChild(element("h3", "user-content-section__title", "效果"));
    effectSection.appendChild(element("p", "user-content-note", "說明：空一行分段；行首打「- 」是清單；**文字** 是粗體。可以寫 {熟練}、{感知}、{等級}、{法術攻擊}、{法術DC}、{DC感知} 這類名稱：跑團顯示角色目前的數值，角色卡顯示文字（例如「感知調整值」）；說明裡的骰式（例如 1d8+{感知}）在跑團可以點來擲。"));
    const effectList = element("div", "user-content-list");
    const addEffect = element("button", "user-content-add", "＋新增效果");
    addEffect.type = "button";
    addEffect.addEventListener("click", () => addEffectRow(undefined, true));
    const effectLimitNote = element("span", "user-content-note", `最多 ${LIMITS.effects} 項效果`);
    const effectTools = element("div", "user-content-tools");
    effectTools.append(addEffect, effectLimitNote);
    totals = element("p", "user-content-totals");
    effectSection.append(effectList, effectTools, totals);
    content.appendChild(effectSection);

    // 次數資源：勾了才填；跑團按鈕的「使用時扣 1 次」跟著能不能勾。
    const resourceBox = element("fieldset", "user-content-prerequisite user-content-resource");
    resourceBox.appendChild(element("legend", "", "次數資源（選填）"));
    const resourceEnabledLabel = element("label", "user-content-choice");
    const resourceEnabled = document.createElement("input");
    resourceEnabled.type = "checkbox";
    resourceEnabled.id = "user-feat-resource-enabled";
    resourceEnabled.dataset.stateTransient = "true";
    resourceEnabled.checked = Boolean(draft.resource);
    resourceEnabledLabel.append(resourceEnabled, document.createTextNode("這個專長有使用次數"));
    const resourceFields = element("div", "user-content-resource-fields");
    const usesKind = draft.resource?.uses.kind || "fixed";
    const usesRadio = (kind, text) => {
      const label = element("label", "user-content-choice");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "user-feat-resource-uses";
      input.id = `user-feat-resource-uses-${kind}`;
      input.value = kind;
      input.dataset.stateTransient = "true";
      input.checked = kind === usesKind;
      label.append(input, document.createTextNode(text));
      return label;
    };
    const usesCount = document.createElement("input");
    usesCount.type = "number";
    usesCount.id = "user-feat-resource-count";
    usesCount.dataset.stateTransient = "true";
    usesCount.min = "1";
    usesCount.max = String(RESOURCE_MAX_USES);
    usesCount.step = "1";
    usesCount.inputMode = "numeric";
    usesCount.value = String(draft.resource?.uses.count || 1);
    usesCount.setAttribute("aria-label", "固定次數");
    const usesAbility = selectInput("user-feat-resource-ability", ABILITIES, draft.resource?.uses.ability || "wis");
    usesAbility.setAttribute("aria-label", "等於哪一項屬性的調整值");
    const fixedRow = element("div", "user-content-choice-row");
    fixedRow.append(usesRadio("fixed", "固定次數："), usesCount);
    const abilityRow = element("div", "user-content-choice-row");
    abilityRow.append(usesRadio("ability", "等於屬性調整值（至少 1）："), usesAbility);
    const shortRecovery = selectInput("user-feat-resource-short", Object.entries(RESOURCE_SHORT_RECOVERY).map(([value, text]) => [value, text]),
      String(draft.resource?.recover.short ?? 0));
    const resourceLabel = textInput("user-feat-resource-label", draft.resource?.label || "", LIMITS.name);
    const resourceLabelCounter = counter(resourceLabel, () => LIMITS.name);
    resourceFields.append(fixedRow, usesRadio("proficiency", "等於熟練加值"), abilityRow,
      labeled("短休", shortRecovery), element("p", "user-content-note", "長休全部恢復。"),
      labeled("資源名稱（選填，預設用專長名稱）", resourceLabel, resourceLabelCounter.output));
    resourceBox.append(resourceEnabledLabel, resourceFields);
    content.appendChild(resourceBox);
    function syncResourceControls() {
      const enabled = resourceEnabled.checked;
      resourceFields.hidden = !enabled;
      const kind = resourceFields.querySelector("input[type=radio]:checked")?.value || "fixed";
      usesCount.disabled = kind !== "fixed";
      usesAbility.disabled = kind !== "ability";
      actionRows.forEach(row => {
        row.useResource.disabled = !enabled;
        if (!enabled) row.useResource.checked = false;
      });
    }
    resourceEnabled.addEventListener("change", syncResourceControls);
    resourceFields.querySelectorAll("input[type=radio]").forEach(input => input.addEventListener("change", syncResourceControls));

    const actionSection = element("section", "user-content-section");
    actionSection.appendChild(element("h3", "user-content-section__title", "跑團按鈕（選填）"));
    actionSection.appendChild(element("p", "user-content-note", "按鈕出現在跑團模式對應的分頁。說明用同名效果的內容；沒有同名效果時顯示全部效果。填了骰式時，跑團說明下方多一個「擲骰」按鈕。"));
    const actionList = element("div", "user-content-list");
    const addAction = element("button", "user-content-add", "＋新增跑團按鈕");
    addAction.type = "button";
    addAction.addEventListener("click", () => addActionRow(null, true));
    const actionLimitNote = element("span", "user-content-note", `最多 ${LIMITS.actions} 個按鈕`);
    const actionTools = element("div", "user-content-tools");
    actionTools.append(addAction, actionLimitNote);
    actionSection.append(actionList, actionTools);
    content.appendChild(actionSection);

    error = element("p", "app-dialog__number-error user-content-error");
    error.id = "user-feat-error";
    error.setAttribute("role", "alert");
    content.appendChild(error);

    let dialogControls = null;
    if (existing) {
      const remove = element("button", "user-content-delete", "刪除這個專長");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (await confirmDelete(existing, remove)) dialogControls?.close("delete");
      });
      content.appendChild(remove);
    }

    draft.effects.forEach(effect => addEffectRow(effect));
    (draft.actions || []).forEach(action => addActionRow(action));
    fields.type.addEventListener("change", syncPrerequisite);
    syncPrerequisite();
    syncLimits();

    function fail(message, input) {
      content.querySelectorAll("[aria-invalid]").forEach(node => node.removeAttribute("aria-invalid"));
      error.textContent = message;
      if (input) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
      }
      return false;
    }

    function readDraft() {
      content.querySelectorAll("[aria-invalid]").forEach(node => node.removeAttribute("aria-invalid"));
      error.textContent = "";
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name || name.length > LIMITS.name || CONTROL_CHARS.test(name)) return fail(`請填寫 1～${LIMITS.name} 字的專長名稱。`, fields.name);
      if (state.feats.some(feat => feat.id !== existing?.id && feat.name === name) || isBuiltInFeatName(name)) return fail("已有同名的專長。", fields.name);
      const type = fields.type.value;
      const feat = { id: existing?.id || createFeatId(), name, type };
      if (["general", "epic"].includes(type)) {
        const kind = prerequisiteBox.querySelector("input[type=radio]:checked")?.value || "none";
        if (kind === "abilities") {
          const abilities = abilityChecks.filter(check => check.checked).map(check => check.value);
          if (!abilities.length) return fail("請至少勾選一項屬性，或改選其他先決條件。", abilityChecks[0]);
          feat.prerequisite = { abilities };
        } else if (kind === "armor") feat.prerequisite = { armor: armorSelect.value };
        else if (kind === "fightingStyle") feat.prerequisite = { fightingStyle: true };
        else if (kind === "spellcasting") feat.prerequisite = { spellcasting: true };
      }
      if (fields.repeatable.checked) feat.repeatable = true;
      const grants = {};
      for (const [kind, input] of Object.entries(grantInputs)) {
        const count = Number(input.value || 0);
        if (!Number.isInteger(count) || count < 0 || count > PROFICIENCY_GRANT_MAX) return fail(`${PROFICIENCY_GRANTS[kind]}請填 0～${PROFICIENCY_GRANT_MAX} 個。`, input);
        if (count) grants[kind] = count;
      }
      if (Object.keys(grants).length) feat.proficiencies = grants;
      const effectNames = new Set();
      feat.effects = [];
      for (const [index, row] of effectRows.entries()) {
        const effectName = stripControls(row.name.value).trim();
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!effectName) return fail(`第 ${index + 1} 項效果的名稱不能空白。`, row.name);
        if (effectName.length > LIMITS.name) return fail(`第 ${index + 1} 項效果的名稱最多 ${LIMITS.name} 字。`, row.name);
        if (effectNames.has(effectName)) return fail(`第 ${index + 1} 項效果的名稱和前面的效果重複。`, row.name);
        if (!text) return fail(`第 ${index + 1} 項效果的說明不能空白。`, row.text);
        if (text.length > LIMITS.effectText) return fail(`第 ${index + 1} 項效果的說明最多 ${LIMITS.effectText} 字。`, row.text);
        effectNames.add(effectName);
        feat.effects.push({ name: effectName, text });
      }
      const used = featTextLength(feat);
      if (used > LIMITS.featText) return fail(`效果說明合計最多 ${LIMITS.featText} 字（目前 ${used} 字）。`, effectRows[0]?.text);
      if (otherText + used > LIMITS.totalText) {
        return fail(`這張角色的自訂文字合計最多 ${LIMITS.totalText} 字（目前 ${otherText + used} 字）。`, effectRows[0]?.text);
      }
      const actions = [];
      for (const [index, row] of actionRows.entries()) {
        const label = stripControls(row.label.value).trim();
        const level = Number(row.level.value);
        if (!label) return fail(`第 ${index + 1} 個跑團按鈕的名稱不能空白。`, row.label);
        if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return fail(`第 ${index + 1} 個跑團按鈕的出現等級要是 1～${MAX_LEVEL}。`, row.level);
        const diceText = stripControls(row.dice.value).trim();
        if (diceText) {
          const parsed = parseDiceTemplate(diceText);
          if (!parsed.ok) return fail(`第 ${index + 1} 個跑團按鈕：${parsed.error}`, row.dice);
        }
        actions.push({ mode: row.mode.value, label, level, ...(resourceEnabled.checked && row.useResource.checked ? { useResource: true } : {}),
          ...(diceText ? { dice: diceText } : {}) });
      }
      if (actions.length) feat.actions = actions;
      if (resourceEnabled.checked) {
        const kind = resourceFields.querySelector("input[type=radio]:checked")?.value || "fixed";
        const count = Number(usesCount.value);
        if (kind === "fixed" && (!Number.isInteger(count) || count < 1 || count > RESOURCE_MAX_USES)) return fail(`固定次數請填 1～${RESOURCE_MAX_USES}。`, usesCount);
        const resourceName = stripControls(resourceLabel.value).trim();
        feat.resource = {
          uses: kind === "fixed" ? { kind, count } : kind === "ability" ? { kind, ability: usesAbility.value } : { kind: "proficiency" },
          recover: { short: shortRecovery.value === "all" ? "all" : Number(shortRecovery.value) },
          ...(resourceName ? { label: resourceName } : {})
        };
      }
      return normalizeFeat(feat) ? feat : fail("專長資料不正確，請檢查各欄位。", fields.name);
    }

    const outcome = await globalScope.AppDialog.showContent({
      title: existing ? "編輯自訂專長" : "新增自訂專長",
      variant: "user-feat-editor", trigger, allowNested: true,
      renderContent(body, dialog) {
        dialogControls = dialog;
        body.appendChild(content);
      },
      initialFocus: "content", dismissOnBackdrop: false,
      cancelLabel: "取消", confirmLabel: "儲存專長",
      resolveConfirm() {
        const feat = readDraft();
        if (!feat) return false;
        const feats = existing ? state.feats.map(item => item.id === existing.id ? feat : item) : [...state.feats, feat];
        if (!commit({ version: VERSION, feats })) return fail("無法儲存，原設定已保留，請重試。");
        return true;
      }
    });
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      globalScope.clearFeatSelection?.(existing.id);
      if (commit({ version: VERSION, feats: state.feats.filter(feat => feat.id !== existing.id) })) {
        globalScope.AppDialog.notify(`已刪除自訂專長「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        globalScope.AppDialog.notify("無法儲存，原設定已保留，請重試。", { tone: "warning" });
      }
    }
    return result;
  }

  // 自訂專長清單：名稱、類別、使用中的位置與「編輯」；回傳 { edit: 專長 ID }、"new" 或 false（關閉）。
  function showManager(trigger) {
    return globalScope.AppDialog.showContent({
      title: "自訂專長", variant: "user-feats", trigger, initialFocus: "content",
      message: "自己寫的專長會出現在對應類別的專長選單最後，標「自訂」。自訂專長只存在這張角色裡。",
      showActions: false,
      renderContent(body, dialog) {
        const list = element("ul", "user-content-manager");
        if (!state.feats.length) list.appendChild(element("li", "user-content-manager__empty", "還沒有自訂專長。"));
        state.feats.forEach(feat => {
          const item = element("li", "user-content-manager__item");
          const info = element("div", "user-content-manager__info");
          const locations = selectionLocations(feat.id);
          if (usedByCustomBackground(feat.id)) locations.unshift("自訂背景");
          info.append(
            element("strong", "user-content-manager__name", feat.name),
            element("span", "user-content-manager__type", featTypeShort(feat.type)),
            element("span", "user-content-manager__usage", locations.length ? `使用中：${locations.join("、")}` : "未使用")
          );
          const edit = element("button", "user-content-manager__edit", "編輯");
          edit.type = "button";
          edit.setAttribute("aria-label", `編輯${feat.name}`);
          edit.addEventListener("click", () => dialog.close({ edit: feat.id }));
          item.append(info, edit);
          list.appendChild(item);
        });
        const tools = element("div", "user-content-manager__tools");
        const add = element("button", "user-content-add", "＋新增自訂專長");
        add.type = "button";
        add.disabled = state.feats.length >= LIMITS.feats;
        add.addEventListener("click", () => dialog.close("new"));
        tools.appendChild(add);
        if (add.disabled) tools.appendChild(element("span", "user-content-note", `最多 ${LIMITS.feats} 個自訂專長`));
        const close = element("button", "app-dialog__button app-dialog__button--secondary user-content-manager__close", "關閉");
        close.type = "button";
        close.addEventListener("click", () => dialog.close(false));
        tools.appendChild(close);
        body.append(list, tools);
      }
    });
  }

  /** 數值頁「管理自訂專長」：清單 → 編輯 → 回到清單，直到玩家關閉清單。分享模式沒有這個入口。 */
  async function openFeatManager(trigger = document.getElementById("user-feat-manage")) {
    if (managing || globalScope.SHARE_MODE === true) return;
    managing = true;
    try {
      for (;;) {
        const choice = await showManager(trigger);
        if (choice === "new") await openFeatEditor(null, trigger);
        else if (choice?.edit) await openFeatEditor(choice.edit, trigger);
        else break;
      }
    } finally {
      managing = false;
    }
  }

  globalScope.UserContent = Object.freeze({
    VERSION,
    LIMITS,
    normalize,
    apply,
    getState,
    getShareState,
    getFeats: () => copyState(state.feats),
    // 骰式與名稱代入：純函式（Node 可測）與跑團用的讀值、擲骰、說明顯示；子職與種族沿用。
    parseDiceTemplate,
    resolveDiceTemplate,
    describeUserText,
    substituteUserText,
    getUserTextValues,
    rollUserDice,
    describeActionDice,
    renderUserActionDescription,
    openFeatManager,
    openFeatEditor
  });
})(window);
