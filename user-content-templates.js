"use strict";

// 解析作者的骰式與說明文字，依作品情境代入數值。
const createUserContentTemplates = ({
  globalScope,
  format: { isPlainObject },
  kinds: { MAX_LEVEL, SUBCLASS_LIMITS, CLASS_OPTION_KINDS },
  common: { classLabel },
  grants: { GRANT_TEXT_NAMES }
}) => {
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
  // max：儲存時試擲用的上限（這個名稱實際可能到的最大值）：熟練加值 7、調整值 10（屬性值 30）、等級 20、法術命中 30。
  // 之後新增的名稱（4b 的 {職業等級} 20、{激勵骰} 等）照同一個欄位各自定。
  const DICE_TEMPLATE_NAMES = Object.freeze({
    熟練: { signed: false, max: 7 }, 力量: { signed: true, max: 10 }, 敏捷: { signed: true, max: 10 }, 體質: { signed: true, max: 10 },
    智力: { signed: true, max: 10 }, 感知: { signed: true, max: 10 }, 魅力: { signed: true, max: 10 }, 等級: { signed: false, max: 20 },
    法術命中: { signed: true, max: 30 }
  });
  // 說明可以用、骰式還不收的名稱的試擲上限（之後開放到骰式時直接用）：屬性值 30（傳奇恩惠）、法術DC 與各屬性的 DC 30。
  const NAME_TRIAL_MAX = Object.freeze({
    ...Object.fromEntries(Object.entries(DICE_TEMPLATE_NAMES).map(([name, info]) => [name, info.max])),
    ...Object.fromEntries(["力量", "敏捷", "體質", "智力", "感知", "魅力"].flatMap(name => [[`${name}值`, 30], [`${name}DC`, 30]])),
    法術DC: 30
  });
  const DICE_ABILITY_NAMES = Object.freeze(["力量", "敏捷", "體質", "智力", "感知", "魅力"]);
  // ── 自訂子職的名稱（4b，規劃 21.18）：{職業等級}、所屬職業的特性表欄位與子職等級表的欄名，只在子職的說明、跑團摘要與骰式認得 ──
  // 由 context（subclassNameContext）帶進解析與數值填空：context.names[名稱] = { word（角色卡的文字）, kind: number|dice, max（試擲上限：數字或 { count, sides }） }，
  // context.values[名稱] = 數字、骰子 { count, sides } 或 null（角色不是那個職業、等級表那一級還沒有值）。
  // 骰子類（dice）自己就是一項骰子（{鏽紋骰}+{感知} → 1d8+3），不能再當骰數；數字類可以當骰數或加值，跑團單獨寫時不帶正號。
  // 職業欄位一律讀 classRules 的特性表欄位（不從顯示文字反推）；kind：die＝欄位值是骰面（1 顆），count＝欄位值是骰數（骰面是規則固定的 sides），number＝數字。
  const CLASS_LEVEL_NAME = "職業等級";
  const CLASS_TEXT_FIELDS = Object.freeze({
    bard: Object.freeze([Object.freeze({ name: "激勵骰", column: "inspirationDie", kind: "die" })]),
    monk: Object.freeze([Object.freeze({ name: "武藝骰", column: "martialArtsDie", kind: "die" })]),
    rogue: Object.freeze([Object.freeze({ name: "偷襲骰", column: "sneakAttackDice", kind: "count", sides: 6 })]),
    barbarian: Object.freeze([Object.freeze({ name: "狂暴傷害", column: "rageDamage", kind: "number" })])
  });
  const isDiceValue = value => Boolean(value) && typeof value === "object" && Number.isInteger(value.count) && Number.isInteger(value.sides);
  const diceValueText = value => `${value.count}d${value.sides}`;
  // 舊名稱（2026-11-26 改名，規劃 21.16）：照樣認得、代入同一個值，編輯視窗、錯誤訊息與 (i) 只列新名稱；已存的作品不轉換。
  const NAME_ALIASES = Object.freeze({ 法術攻擊: "法術命中", ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [`DC${name}`, `${name}DC`])) });
  const canonicalName = name => Object.hasOwn(NAME_ALIASES, name) ? NAME_ALIASES[name] : name;
  const DICE_MESSAGES = Object.freeze({
    tooLong: `骰式最多 ${DICE_TEMPLATE_MAX_LENGTH} 字。`,
    characters: "骰式只能用數字、d、＋、－ 和下方的名稱。",
    missingCount: "骰子前面要寫骰數，例如 1d6。",
    danglingSign: "＋、－ 後面要接數字或骰子。",
    firstTerm: "骰式要從骰子開始，例如 1d8+{感知}。",
    sides: "骰面只能是 d3、d4、d6、d8、d10、d12、d20、d100。",
    count: `骰數請填 1～${DICE_TEMPLATE_MAX_COUNT}，或用 {熟練}、{等級} 等名稱，例如 {熟練}d6。`,
    number: `骰式裡的數字請填 0～${DICE_TEMPLATE_MAX_NUMBER}。`,
    size: `骰式最多 ${DICE_TEMPLATE_MAX_TERMS} 項、${DICE_TEMPLATE_MAX_NAMES} 個名稱。`,
    tooMany: `這個骰式在某些等級會擲不了（超過 ${DICE_TOTAL_LIMIT} 顆骰子），請改小骰數。`
  });
  // 點名是哪個名稱到最高時超過總骰數（幾個名稱一起到最高才超過時全部列出）。trialMax：名稱 → 上限（數字或骰子）。
  const trialMaxText = value => isDiceValue(value) ? diceValueText(value) : String(value);
  const tooManyNamesMessage = (names, trialMax) => names.length === 1
    ? `「{${names[0]}}」最高 ${trialMaxText(trialMax(names[0]))} 時，這個骰式會超過 ${DICE_TOTAL_LIMIT} 顆骰子，請改小骰數。`
    : `${names.map(name => `「{${name}}」`).join("")}都到最高（${names.map(name => trialMaxText(trialMax(name))).join("、")}）時，這個骰式會超過 ${DICE_TOTAL_LIMIT} 顆骰子，請改小骰數。`;
  // 說明可以用、骰式不能用的名稱（屬性值、難度、給予選的值）另外說明。
  const unknownNameMessage = name => textNameInfo(name) || Object.hasOwn(GRANT_TEXT_NAMES, name)
    ? `「{${name}}」只能寫在說明裡，骰式不能用。` : `不認得「{${name}}」。`;
  // 全形數字、ｄ、｛｝、＋與各種減號先換成半形（手機輸入法常打出全形）。
  const toHalfWidth = text => text.replace(/[０-９ｄＤ｛｝]/gu, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/＋/gu, "+").replace(/[−－‐‑–—]/gu, "-");

  /**
   * 檢查骰式模板，回傳 { ok, error, terms }。terms 每項是
   * { sign: 1|-1, kind: "dice", count（數字）或 countName（名稱）, sides } 、{ sign, kind: "number", value } 或 { sign, kind: "name", name }。
   * 自訂子職的骰式另外認得 context.names 的名稱（4b）：骰子類單獨一項是 { sign, kind: "diceName", name }。
   * 編輯視窗與 normalize 共用；全形＋、−、－先換成半形，空白忽略，d 大小寫都可以。
   */
  const isFormulaDice = UserFormulas.isFormulaDice;
  function parseDiceTemplate(text, context = null, selectable = false) {
    const fail = error => ({ ok: false, error, terms: [] });
    const extra = isPlainObject(context?.names) ? context.names : {};
    const extraInfo = name => Object.hasOwn(extra, name) ? extra[name] : null;
    if (typeof text !== "string") return fail(DICE_MESSAGES.characters);
    // 作品可能尚未整份讀完，引用的來源及型別由整庫驗證統一檢查。
    if (isFormulaDice(text, selectable)) {
      // 這裡還不知道引用能不能換成編號。有引用時由公式引擎檢查存檔後的字數。
      if (text.length > (UserFormulas.isExpression(text) ? UserFormulas.limits.source : UserFormulas.limits.expr)) return fail("公式最多 " + UserFormulas.limits.expr + " 字。");
      if (!/[〔{｛]/u.test(text)) {
        const result = UserFormulas.evaluate(text, { kind: "dice", checkOnly: true });
        if (!result.ok) return fail(result.error);
      }
      return { ok: true, terms: [{ kind: "formula", expr: text, work: context?.work }] };
    }
    if (text.length > DICE_TEMPLATE_MAX_LENGTH) return fail(DICE_MESSAGES.tooLong);
    const source = toHalfWidth(text).replace(/\s+/gu, "");
    if (!source) return fail(DICE_MESSAGES.firstTerm);
    if (/[+-]$/u.test(source) || /[+-]{2,}/u.test(source)) return fail(DICE_MESSAGES.danglingSign);
    if (/(^|[+-])[dD]/u.test(source)) return fail(DICE_MESSAGES.missingCount);
    for (const match of source.matchAll(/\{([^{}]*)\}/gu)) {
      if (!Object.hasOwn(DICE_TEMPLATE_NAMES, canonicalName(match[1])) && !extraInfo(match[1])) return fail(unknownNameMessage(match[1]));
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
      // 幾顆骰子類名稱（21.37 B13）：「2{霜羽骰}」＝擲兩組霜羽骰（2d8）；只有骰子類名稱前面可以寫數字。
      const repeated = /^(\d+)(\{[^{}]+\})$/u.exec(body);
      if (repeated) {
        names += 1;
        const name = canonicalName(repeated[2].slice(1, -1));
        if (extraInfo(name)?.kind !== "dice") return fail(`「{${name}}」不是骰子，前面不能寫數字。`);
        const times = Number(repeated[1]);
        if (!Number.isInteger(times) || times < 1 || times > DICE_TEMPLATE_MAX_COUNT) return fail(DICE_MESSAGES.count);
        terms.push({ sign, kind: "diceName", name, times });
        continue;
      }
      const dice = /^(\{[^{}]+\}|\d+)[dD](.*)$/u.exec(body);
      if (dice) {
        if (!/^\d+$/u.test(dice[2]) || !DICE_TEMPLATE_SIDES.includes(Number(dice[2]))) return fail(DICE_MESSAGES.sides);
        const sides = Number(dice[2]);
        if (dice[1].startsWith("{")) {
          names += 1;
          const countName = canonicalName(dice[1].slice(1, -1));
          if (extraInfo(countName)?.kind === "dice") return fail(`「{${countName}}」是骰子，不能當骰數。`);
          terms.push({ sign, kind: "dice", countName, sides });
        } else {
          const count = Number(dice[1]);
          if (!Number.isInteger(count) || count < 1 || count > DICE_TEMPLATE_MAX_COUNT) return fail(DICE_MESSAGES.count);
          terms.push({ sign, kind: "dice", count, sides });
        }
      } else if (/^\{[^{}]+\}$/u.test(body)) {
        names += 1;
        const name = canonicalName(body.slice(1, -1));
        terms.push({ sign, kind: extraInfo(name)?.kind === "dice" ? "diceName" : "name", name });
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
    if (terms[0].kind !== "dice" && terms[0].kind !== "diceName") return fail(DICE_MESSAGES.firstTerm);
    // 每個名稱填入 1 和自己的上限（NAME_TRIAL_MAX；子職的名稱是 context.names 的 max）都要擲得了（骰數上限是 parseExpression 的總骰數 100）；
    // 到最高時擲不了，點名是哪個名稱（一個一個到最高都擲得了、一起到最高才不行時列出用到的全部名稱）。骰子類名稱的「1」是 1 顆。
    const trialMax = name => Object.hasOwn(NAME_TRIAL_MAX, name) ? NAME_TRIAL_MAX[name] : extraInfo(name)?.max;
    const trialLow = name => { const max = trialMax(name); return isDiceValue(max) ? { count: 1, sides: max.sides } : 1; };
    const trialValues = pick => Object.fromEntries([...Object.keys(DICE_TEMPLATE_NAMES), ...Object.keys(extra)].map(name => [name, pick(name)]));
    if (!resolveDiceTemplate(terms, trialValues(trialLow)).ok) return fail(DICE_MESSAGES.tooMany);
    if (!resolveDiceTemplate(terms, trialValues(trialMax)).ok) {
      const used = [...new Set(terms.flatMap(term => term.countName ? [term.countName] : term.kind === "name" || term.kind === "diceName" ? [term.name] : []))];
      const alone = used.filter(name => !resolveDiceTemplate(terms, trialValues(other => other === name ? trialMax(other) : trialLow(other))).ok);
      return fail(tooManyNamesMessage(alone.length ? alone : used, trialMax));
    }
    return { ok: true, error: "", terms };
  }

  const signedNumber = value => `${value < 0 ? "−" : "+"}${Math.abs(value)}`;
  // 不帶正號的數字（負數照樣寫「−」）：說明裡單獨寫的調整值、屬性值、等級等。
  const plainNumber = value => `${value < 0 ? "−" : ""}${Math.abs(value)}`;

  // 顯示骰式與公式錯誤用：存檔的編號（〔#1〕、{#1}）換回作者寫的名稱；來源暫缺換不回來時寫「公式」「欄位」。
  function describeDiceText(value, context = null) {
    let text = String(value ?? "");
    const work = context?.work;
    if (work && text.includes("〔")) text = globalScope.UserContent.describeFormulaText(text, work);
    // 掛子職的選項庫另外帶 formulaTable（子職等級表的欄位，編號寫成 {#子職1}）。
    const table = context?.formulaTable || work?.table;
    if (table && /[{｛]\s*[#＃]/u.test(text)) text = UserFormulas.decode(text, { table }, null);
    return text.replace(/〔(主職・)?#\d+〕/gu, (_, parent) => `〔${parent ? "主職" : ""}公式〕`)
      .replace(/[{｛]\s*[#＃](?:子職)?\d+[}｝]/gu, "{欄位}");
  }

  /**
   * 代入角色數值（values：名稱 → 數字，沒有值為 null），回傳
   * { ok, expression, note, skipped, reason, name }：
   * - expression 是交給 DiceRoller 的一般骰式；note 是代入來源（「感知 +3」「熟練 3」）。
   * - 名稱當骰數、代入後 0 或負數：那組不擲，記在 skipped（[{ name, count, sides }]）；全部骰子都不擲時 ok 為 false、reason "noDice"。
   * - 名稱沒有值（例如沒有施法能力的 {法術命中}）：ok false、reason "missing"、name。
   * - 總骰數超過 100 或常數超過 999：ok false、reason "tooMany"。
   * - 公式算不出骰式：ok false、reason "formula"、error（原因，句尾沒有句號）。
   */
  function resolveDiceTemplate(terms, values) {
    if (terms[0]?.kind === "formula") {
      const { expr, work } = terms[0];
      const result = work ? globalScope.UserContent.evaluateFormula(expr, work, values) : UserFormulas.evaluate(expr, { values });
      return result.ok && result.kind === "dice" ? { ok: true, expression: result.value, note: "", skipped: [] }
        : { ok: false, reason: "formula", error: describeDiceText(result.error || "需要骰式", { work }).replace(/。$/u, ""), skipped: [] };
    }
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
      } else if (term.kind === "diceName") {
        // 子職的骰子類名稱（{鏽紋骰}、{武藝骰}）：自己就是一組骰子。
        const value = values?.[term.name];
        if (!isDiceValue(value)) return { ok: false, reason: "missing", name: term.name, expression: "", note: "", skipped };
        if (!notes.has(term.name)) notes.set(term.name, `${term.name} ${diceValueText(value)}`);
        dice.push({ sign: term.sign, count: value.count * (term.times || 1), sides: value.sides });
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
    const average = Math.floor(ordered.reduce((sum, term) => sum + term.sign * term.count * (term.sides + 1) / 2, constant));
    return { ok: true, reason: "", expression, note, skipped, average };
  }

  // 「{力量}d6 的骰數是 −1，這組不擲」。
  const describeSkippedDice = skipped => skipped.map(item => `{${item.name}}d${item.sides} 的骰數是 ${item.count < 0 ? "−" : ""}${Math.abs(item.count)}，這組不擲`).join("；");

  // ── 說明文字裡的名稱：骰式的名稱，另加只用在說明裡的 {法術DC}、{力量DC}…{魅力DC} 與屬性值 {力量值}…{魅力值} ──
  // 跑團顯示目前的數值（例如「1d8+{感知}」→「1d8+3」，之後可以點來擲），角色卡（專長說明、動作頁）顯示文字。
  // 舊名稱（{法術攻擊}、{DC力量}…）經 NAME_ALIASES 照樣認得。
  // signed：跑團單獨寫時要不要帶正號。六項調整值不帶（「最多 {感知} 名」→「最多 3 名」，負數照樣寫「−1」；作者要正負號就自己在前面寫 ＋，21.17），法術命中帶。
  const TEXT_NAMES = Object.freeze({
    熟練: { word: "熟練加值", signed: false },
    ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [name, { word: `${name}調整值`, signed: false }])),
    ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [`${name}值`, { word: `${name}值`, signed: false }])),
    等級: { word: "角色等級", signed: false },
    法術命中: { word: "法術命中加值", signed: true },
    法術DC: { word: "法術豁免難度", signed: false },
    ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [`${name}DC`, { word: `8＋熟練加值＋${name}調整值`, signed: false }]))
  });
  function textNameInfo(name) {
    const key = canonicalName(name);
    return Object.hasOwn(TEXT_NAMES, key) ? TEXT_NAMES[key] : null;
  }
  // 僅在施法情境保留這個名稱。一般作品的同名等級表欄位仍可讀寫。
  const castingContext = Object.freeze({ names: Object.freeze({
    法術環階: Object.freeze({ word: "法術環階", kind: "number", max: 9 })
  }) });
  const creatureDiceContext = { names: { ...TEXT_NAMES, ...castingContext.names } };
  function parseCreatureDice(text) {
    const parsed = parseDiceTemplate(text, creatureDiceContext);
    if (parsed.ok && !parsed.terms.some(term => term.countName || term.name)) {
      return { ok: false, error: "固定骰式請用 1d8+3 這類寫法。", terms: [] };
    }
    return parsed;
  }

  // 只接受整數、白名單內的數值、四則與括號。除數限正整數常數，避免角色換了才遇到除以零。
  // 同一個分析器負責匯入、編輯與資料卡；缺值仍檢查完整語法，最後才向下取整。
  function parseCreatureFormula(text, values = null) {
    const fail = error => ({ ok: false, error, value: null });
    if (typeof text !== "string" || text.length > 80 || /[\u0000-\u001f\u007f]/u.test(text)) return fail("公式請填一行，最多 80 字。");
    const source = toHalfWidth(text).replace(/[（）＊／]/gu, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
      .replace(/×/gu, "*").replace(/÷/gu, "/").replace(/\s/gu, "");
    let pos = 0;
    let named = false;
    let error = "";
    const invalid = message => { error ||= message; return NaN; };
    function integer() {
      const token = /^\d+/u.exec(source.slice(pos))?.[0];
      if (!token || Number(token) > 9999) return invalid("公式中的整數請填 0～9999。");
      pos += token.length;
      return Number(token);
    }
    function factor(depth) {
      if (source[pos] === "(") {
        if (depth >= 8) return invalid("括號最多 8 層。");
        pos++;
        const result = sum(depth + 1);
        if (source[pos++] !== ")") return invalid("請補上右括號。");
        return result;
      }
      const token = /^\{([^{}]+)\}/u.exec(source.slice(pos));
      if (!token) return integer();
      const name = canonicalName(token[1]);
      if (!nameInfo(name, castingContext)) return invalid(`不認得「${token[0]}」。`);
      named = true;
      pos += token[0].length;
      const n = values?.[name];
      return Number.isSafeInteger(n) && (name !== "法術環階" || (n >= 0 && n <= 9)) ? n : NaN;
    }
    function product(depth) {
      let n = factor(depth);
      while (!error && (source[pos] === "*" || source[pos] === "/")) {
        if (source[pos++] === "*") n *= factor(depth);
        else {
          const divisor = integer();
          if (!divisor) return invalid("除數請填 1～9999 的整數。");
          n /= divisor;
        }
      }
      return n;
    }
    function sum(depth) {
      const negative = source[pos] === "-";
      if (negative) pos++;
      let n = (negative ? -1 : 1) * product(depth);
      while (!error && (source[pos] === "+" || source[pos] === "-")) {
        const sign = source[pos++] === "+" ? 1 : -1;
        n += sign * product(depth);
      }
      return n;
    }
    const n = Math.floor(sum(0));
    if (error || pos !== source.length) return fail(error || "請用整數、數值名稱、加減乘除和括號。");
    if (!named) return fail("公式需含數值名稱，例如 11+{法術環階}。");
    return { ok: true, error: "", value: Number.isSafeInteger(n) ? n : null };
  }
  // 名稱前面緊接的正負號一起處理（「+{力量}」在力量 −1 時是「-1」）；名稱後面緊接「d數字」時是骰數，只寫數字。
  const TEXT_NAME_PATTERN = /([+＋\-−－]?)([ \t]*)\{([^{}\n]{1,17})\}([dD](?=\d))?/gu;

  // 名稱的說明（共通名稱，或 context 帶的子職名稱）；不認得時 null。
  function nameInfo(name, context) {
    return textNameInfo(name) || (isPlainObject(context?.names) && Object.hasOwn(context.names, name) ? context.names[name] : null);
  }

  /** 角色卡顯示：名稱換成文字（「感知調整值」），不認得的照原文。context：子職的名稱（subclassNameContext）。 */
  function describeUserText(text, context = null) {
    if (context?.work && text?.includes?.("〔")) text = globalScope.UserContent.describeFormulaText(text, context.work);
    return String(text ?? "").replace(TEXT_NAME_PATTERN, (whole, sign, space, name, die) => nameInfo(name, context)
      ? `${sign}${space}${nameInfo(name, context).word}${die || ""}` : whole);
  }

  /**
   * 跑團顯示：名稱換成目前的數值（values：名稱 → 數字，沒有值為 null，顯示「—」），不認得的照原文。
   * 子職的骰子類名稱（context）寫成「1d8」，跑團可以點來擲；緊接 d數字（拿骰子當骰數）時照原文。
   */
  function substituteUserText(text, values, context = null) {
    if (context?.work && text?.includes?.("〔")) text = globalScope.UserContent.renderFormulaText(text, context.work, values);
    return String(text ?? "").replace(TEXT_NAME_PATTERN, (whole, sign, space, name, die) => {
      const info = nameInfo(name, context);
      if (!info) return whole;
      if (info.kind === "dice") {
        const dice = values?.[name];
        if (die) return whole;
        return `${sign}${space}${isDiceValue(dice) ? diceValueText(dice) : "—"}`;
      }
      const raw = values?.[canonicalName(name)];
      const value = raw === null || raw === undefined || !Number.isFinite(Number(raw)) ? null : Math.trunc(Number(raw));
      if (value === null) return context === castingContext ? whole : `${sign}${space}—${die || ""}`;
      // 骰數 0 以下（例如感知 −1 的 {感知}d8）：顯示「−1d8」但不能變成可點的骰式（DiceRoller.findExpressions 會從「−」後面掃到 1d8）。
      // 數字和 d 之間放一個看不見的 U+2060（字連接符），掃描就接不起來；正數照舊。
      if (die) return value > 0 ? `${sign}${space}${value}${die}` : `${sign}${space}${plainNumber(value)}\u2060${die}`;
      if (sign) {
        const signed = /[-−－]/u.test(sign) ? -value : value;
        return `${signed < 0 ? "-" : "+"}${Math.abs(signed)}`;
      }
      return `${space}${info.signed ? signedNumber(value) : plainNumber(value)}`;
    });
  }

  // 等級表欄名：1～6 字的中文、英文字母與數字，不能數字開頭，不能像骰子（d8）。和內建名稱同名在 tableLabelProblem() 擋。
  const TABLE_LABEL_PATTERN = /^[\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9]{0,5}$/u;

  // 數值填空的名稱：{職業等級}＝契術師或術士等級，加上那個職業的特性表欄位（照自訂子職）。
  const classOptionNameContext = (kind, classLevel) => CLASS_OPTION_KINDS[kind] ? subclassNameContext(CLASS_OPTION_KINDS[kind].classId, [], classLevel) : null;

  // 骰式的語法檢查（驗證用）：名稱可能來自掛的自訂子職的等級表，存檔時不一定認得，所以只看寫法，名稱換成一顆骰或骰數 1；
  // 名稱認不認得由編輯視窗與跑團（resolveDiceTemplate）處理。
  function libraryDiceSyntaxOk(template) {
    if (typeof template !== "string") return false;
    const text = template.trim();
    if (isFormulaDice(text)) return parseDiceTemplate(text).ok;
    if (!text || text.length > DICE_TEMPLATE_MAX_LENGTH) return false;
    const probe = toHalfWidth(text).replace(/\s+/gu, "").replace(/\{[^{}]{1,12}\}(?=[dD])/gu, "1").replace(/\d*\{[^{}]{1,12}\}/gu, "1d4");
    return parseDiceTemplate(probe).ok;
  }

  // 等級表的一格：數字 0～99、一顆骰「d8」或幾顆骰「2d6」（骰面照骰式）；回傳 { kind: number, value } 或 { kind: die|dice, count, sides }，不合格 null。
  function parseTableCell(value) {
    if (Number.isInteger(value)) return value >= 0 && value <= SUBCLASS_LIMITS.tableNumber ? { kind: "number", value } : null;
    if (typeof value !== "string") return null;
    const match = /^([1-9][0-9]?)?d([1-9][0-9]{0,2})$/u.exec(value);
    if (!match || !DICE_TEMPLATE_SIDES.includes(Number(match[2]))) return null;
    const count = match[1] ? Number(match[1]) : 1;
    if (count > SUBCLASS_LIMITS.tableDiceCount) return null;
    return { kind: match[1] ? "dice" : "die", count, sides: Number(match[2]) };
  }

  // 一欄的種類：全部數字 number；全部骰子時有幾顆骰就是 dice、都是一顆骰就是 die；數字和骰子混用 null。
  function tableColumnKind(cells) {
    if (!cells.length) return null;
    if (cells.every(cell => cell.kind === "number")) return "number";
    if (cells.some(cell => cell.kind === "number")) return null;
    return cells.some(cell => cell.kind === "dice") ? "dice" : "die";
  }
  const tableCellValue = cell => cell.kind === "number" ? cell.value : { count: cell.count, sides: cell.sides };
  /** 等級表一欄在某一級的值（往後沿用）：數字、骰子 { count, sides }，那一級還沒有值時 null。 */
  function tableValueAt(column, level) {
    let found = null;
    column.values.forEach(entry => { if (entry.level <= level) found = entry.value; });
    const cell = found === null ? null : parseTableCell(found);
    return cell ? tableCellValue(cell) : null;
  }
  // 試擲上限：數字欄是最大的數字；骰子欄是骰數最多的（同骰數時骰面最大）。
  function tableColumnMax(column) {
    const cells = column.values.map(entry => parseTableCell(entry.value)).filter(Boolean);
    if (column.kind === "number") return Math.max(...cells.map(cell => cell.value));
    return cells.map(tableCellValue).reduce((best, value) => !best || value.count > best.count || (value.count === best.count && value.sides > best.sides) ? value : best, null);
  }
  // 欄名不能和這些名稱同名：共通名稱（含舊別名）、給予選的值、{職業等級} 與所有職業欄位。
  function reservedTableLabels() {
    return new Set([...Object.keys(TEXT_NAMES), ...Object.keys(NAME_ALIASES), ...Object.keys(GRANT_TEXT_NAMES), CLASS_LEVEL_NAME,
      ...Object.values(CLASS_TEXT_FIELDS).flat().map(field => field.name)]);
  }
  /** 欄名的問題（編輯視窗與驗證共用）；沒問題時空字串。 */
  function tableLabelProblem(label) {
    if (!label) return "欄名不能空白。";
    if (label.length > SUBCLASS_LIMITS.tableLabel) return `欄名最多 ${SUBCLASS_LIMITS.tableLabel} 字。`;
    if (!TABLE_LABEL_PATTERN.test(label) || /^d[0-9]/iu.test(label)) return "欄名只能用中文、英文字母與數字，不能數字開頭，也不能像骰子（d8）。";
    if (reservedTableLabels().has(label)) return `「${label}」是網站本來就有的名稱，請換一個欄名。`;
    return "";
  }

  // 角色在這個職業的等級（兼職預備：經 getCharacterClassEntries，不讀 #level）；角色不是這個職業時 null。
  const characterClassLevel = classId => (globalScope.getCharacterClassEntries?.() || []).find(entry => entry.classId === classId)?.level ?? null;

  /**
   * 子職的數值填空名稱（見 CLASS_TEXT_FIELDS 上面的說明）：{ names, values }。table 是子職的等級表（編輯視窗傳編輯中的那一份），
   * classLevel 省略時讀角色目前在這個職業的等級（不是這個職業時各名稱沒有值）。
   */
  function subclassNameContext(classId, table = [], classLevel, displayName = classLabel(classId)) {
    const level = classLevel === undefined ? characterClassLevel(classId) : classLevel;
    const names = { [CLASS_LEVEL_NAME]: { word: `${displayName}等級`, kind: "number", max: MAX_LEVEL, group: "class" } };
    const values = { [CLASS_LEVEL_NAME]: level ?? null };
    const rules = globalScope.getClassRules?.(classId);
    (CLASS_TEXT_FIELDS[classId] || []).forEach(field => {
      const column = rules?.progression?.[field.column];
      if (!column) return;
      const toValue = raw => !Number.isInteger(raw) ? null : field.kind === "die" ? { count: 1, sides: raw }
        : field.kind === "count" ? { count: raw, sides: field.sides } : raw;
      const highest = Math.max(...Object.values(column.byLevel).filter(Number.isInteger));
      names[field.name] = { word: field.name, kind: field.kind === "number" ? "number" : "dice", max: toValue(highest), group: "class" };
      values[field.name] = level ? toValue(globalScope.getClassProgressionValue?.(classId, field.column, level)) : null;
    });
    (Array.isArray(table) ? table : []).forEach(column => {
      if (!column?.label || !Array.isArray(column.values) || !column.values.length || !column.kind) return;
      names[column.label] = { word: column.label, kind: column.kind === "number" ? "number" : "dice", max: tableColumnMax(column), group: "table" };
      values[column.label] = level ? tableValueAt(column, level) : null;
    });
    return { names, values, classTitle: displayName };
  }
  // 驗證匯入檔時不得向本機借用同 ID 的自創子職。只有內建子職需要查職業目錄。
  function builtinSubclassClassId(id) {
    if (!id || id.startsWith("user-")) return "";
    return globalScope.getCharacterClassCatalog?.().find(rule => rule.subclasses?.some(sub => sub.id === id))?.id || "";
  }
  function formulaNames(classId, kind, work) {
    const names = { ...TEXT_NAMES, ...Object.fromEntries(Object.entries(NAME_ALIASES).map(([alias, key]) => [alias, TEXT_NAMES[key]])) };
    if (classId || (kind === "optionLibraries" && work.attach?.kind === "subclass")) {
      Object.assign(names, subclassNameContext(classId, work.table, null).names);
    }
    if (kind === "spells" || kind === "creatures") Object.assign(names, castingContext.names);
    return names;
  }
  const contextForSubclass = (subclass, classLevel) => subclass ? { ...subclassNameContext(subclass.class, subclass.table || [], classLevel), work: subclass } : null;

  // 每次顯示從原文重算。只覆蓋有填的欄位，保留原動作的 key、資源與選項條件。
  function resolveActionUpgrades(action, level, text) {
    const result = { label: action.label, text, dice: action.dice || "", resourceCost: action.resourceCost };
    for (const row of action.upgrades || []) {
      if (row.level > level) break;
      if (row.label) result.label = row.label;
      if (row.text) result.text = row.append ? [result.text, row.text].filter(Boolean).join("\n\n") : row.text;
      if (row.dice) result.dice = row.dice;
      if (row.cost) result.resourceCost = row.cost;
    }
    return result;
  }

  return Object.freeze({
    castingContext, parseCreatureFormula, parseCreatureDice, canonicalName,
    DICE_TEMPLATE_MAX_LENGTH, DICE_TOTAL_LIMIT, DICE_TEMPLATE_NAMES, DICE_ABILITY_NAMES, isDiceValue,
    diceValueText, DICE_MESSAGES, toHalfWidth, parseDiceTemplate, signedNumber, plainNumber, resolveDiceTemplate, describeDiceText,
    describeSkippedDice, textNameInfo, nameInfo, describeUserText, substituteUserText, classOptionNameContext,
    libraryDiceSyntaxOk, parseTableCell, tableColumnKind, tableValueAt, tableColumnMax, tableLabelProblem,
    formulaNames, builtinSubclassClassId, NAME_ALIASES, characterClassLevel, subclassNameContext, contextForSubclass, resolveActionUpgrades
  });
};
