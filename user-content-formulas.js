"use strict";

// 只讀傳入的作品和數值。公式完成後才取整，骰式保留到玩家操作時才交給 DiceRoller。
const UserFormulas = (() => {
  // expr 是存檔（引用已換成編號）的字數上限。source 只防止原文過長，最長的名稱全部展開也不會超過。
  const limits = Object.freeze({ name: 12, expr: 120, source: 480, count: 32, depth: 16, seq: 999 });
  const own = (object, key) => object != null && Object.hasOwn(object, key);
  const namePattern = /^[\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9]{0,11}$/u;
  const validName = name => namePattern.test(name) && name !== "constructor" && name !== "prototype";
  const half = text => text.replace(/[０-９Ａ-Ｚａ-ｚ＃｛｝（）＋－＊／，．]/gu, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[−‐‑–—]/gu, "-").replace(/×/gu, "*").replace(/÷/gu, "/").replace(/[·･]/gu, "・");
  const isExpression = text => typeof text === "string" && /[〔〕]|[{｛]\s*[#＃]/u.test(text);
  // 原骰式有獨立的省略、上限和缺值行為。只有明確使用新寫法的按鈕才改走公式。
  // 「本次消耗」可能是舊等級表的欄名，只有啟用自選消耗的動作才把它當成操作參數。
  function isFormulaDice(text, selectable = false) {
    if (typeof text !== "string") return false;
    const source = half(text);
    return isExpression(text) || /[()*/.]/u.test(source) || (selectable && /\{\s*本次消耗\s*\}/u.test(source));
  }
  const lookup = (items, key, field) => Array.isArray(items) && items.find(item =>
    key.startsWith("#") ? "#" + item?.n === key : item?.[field] === key);
  const formula = (work, key) => lookup(work?.formulas, key, "name");
  const column = (work, key) => lookup(work?.table, key, "label");

  // 只改辨認得出的引用。來源暫缺或尚未完成的草稿保留原字串，不以同名作品替代。
  function mapReferences(text, visit) {
    return String(text ?? "").replace(/〔([^〔〕\n]+)〕|[{｛]([^{}｛｝\n]+)[}｝]/gu, (whole, ref, field) => {
      const key = half(ref || field).trim();
      const parent = ref && key.startsWith("主職・");
      return visit(parent ? key.slice(3) : key, Boolean(ref), Boolean(parent)) ?? whole;
    });
  }
  function convert(text, work, parent, toName, reserveSpend) {
    return mapReferences(text, (key, ref, fromParent) => {
      if (key.startsWith("#") !== toName) return;
      const entry = ref ? formula(fromParent ? parent : work, key) : column(work, key);
      if (!entry || (fromParent && entry.shared !== true)) return;
      // 新的職業算式以名稱取操作參數。已綁定的同名舊表欄維持編號，重開編輯時也不混用。
      if (reserveSpend && !ref && entry.label === "本次消耗") return;
      const target = toName ? (ref ? entry.name : entry.label) : "#" + entry.n;
      return ref ? "〔" + (fromParent ? "主職・" : "") + target + "〕" : "{" + target + "}";
    });
  }
  const encode = (text, work, parent, reserveSpend = false) => convert(text, work, parent, false, reserveSpend);
  const decode = (text, work, parent, reserveSpend = false) => convert(text, work, parent, true, reserveSpend);

  // 顯示的名稱可能比編號長。改長名稱後，仍以實際存檔的字數計算。
  const fits = (text, { work, parent, canSpend = false } = {}) => text.length <= limits.expr
    || (text.length <= limits.source && encode(text, work, parent, canSpend).length <= limits.expr);

  // 也用於敘述。只追蹤實際寫到的公式，未使用的定義不影響召喚物資格或試算欄位。
  function dependencies(text, { work, parent } = {}) {
    const result = new Set();
    const seen = new Set();
    function collect(source, owner) {
      mapReferences(source, (key, ref, fromParent) => {
        if (!ref) {
          const item = column(owner, key);
          if (item || !key.startsWith("#")) result.add(item?.label || key);
          return;
        }
        // 生物欄位的匯入檢查可能早於整庫驗證。合法引用最多走訪本作與主職兩份定義。
        if (seen.size >= limits.count * 2) return;
        const target = fromParent ? parent : owner;
        const item = formula(target, key);
        if (!item || (fromParent && item.shared !== true) || seen.has(item)) return;
        seen.add(item);
        collect(item.expr, target);
      });
    }
    collect(text, work);
    return [...result];
  }

  const fail = error => { throw new Error(error); };
  // 分子／正分母維持精確值，例如 29/100*100 不會因二進位浮點誤差取成 28。
  // null 代表試算時尚未取得數值。仍完整檢查後面的語法、型別、常數及引用。
  const number = value => ({ n: value === null ? null : BigInt(value), d: 1n, dice: [] });
  const floor = (n, d) => n < 0n ? (n - d + 1n) / d : n / d;
  function rounded(value, up = false) {
    if (value.n === null) return value;
    const n = up ? -floor(-value.n, value.d) : floor(value.n, value.d);
    if (!Number.isSafeInteger(Number(n))) fail("公式結果超出可計算的整數範圍。");
    if (value.dice.length && (n > 999n || n < -999n)) fail("骰式的加減值合計須在 −999～999 之間。");
    return { ...value, n, d: 1n };
  }
  function scalar(value) {
    if (value.dice.length) fail("此處只接受數字，骰式只能用來加減。");
    return value;
  }
  function combine(a, op, b) {
    if (op === "*" || op === "/") {
      scalar(a);
      scalar(b);
      if (op === "/" && b.n === 0n) fail("除數不能是 0。");
      if (a.n === null || b.n === null) return number(null);
      if (op === "*") return { n: a.n * b.n, d: a.d * b.d, dice: [] };
      return { n: a.n * b.d * (b.n < 0n ? -1n : 1n), d: a.d * (b.n < 0n ? -b.n : b.n), dice: [] };
    }
    const dice = a.dice.concat(op === "+" ? b.dice : b.dice.map(item => ({ ...item, sign: -item.sign })));
    if (dice.reduce((total, die) => total + (die.count ?? 1), 0) > 100) fail("骰式最多 100 顆骰子。");
    const n = a.n === null || b.n === null ? null : a.n * b.d + (op === "+" ? 1n : -1n) * b.n * a.d;
    return { n, d: a.d * b.d, dice, unknownDice: a.unknownDice || b.unknownDice,
      hasConstant: Boolean(!a.dice.length || !b.dice.length || a.hasConstant || b.hasConstant) };
  }
  function die(count, sides) {
    if (count !== null && (!Number.isInteger(count) || count < 1 || count > 100)) fail("骰數須為 1～100 的整數。");
    if (sides !== null && ![3, 4, 6, 8, 10, 12, 20, 100].includes(sides)) fail("骰面只能是 3、4、6、8、10、12、20 或 100。");
    return { n: 0n, d: 1n, dice: [{ count, sides, sign: 1 }] };
  }
  function diePart(value) {
    const { n, d } = scalar(value);
    if (n === null) return null;
    if (n % d !== 0n) fail("骰數和骰面都須是整數，請先用 floor 或 ceil 取整。");
    return Number(n / d);
  }
  function format(value) {
    const constant = Number(value.n);
    if (!value.dice.length) return constant;
    const first = value.dice.findIndex(item => item.sign > 0);
    const dice = [value.dice[first], ...value.dice.filter((_, i) => i !== first)];
    return dice.map(({ count, sides, sign }, i) => (i ? (sign < 0 ? "-" : "+") : "") + count + "d" + sides).join("")
      + (constant ? (constant > 0 ? "+" : "") + constant : "");
  }

  function parse(text, read, scope) {
    if (typeof text !== "string" || !fits(text, scope) || /[\u0000-\u001f\u007f]/u.test(text)) fail("公式請填一行，最多 " + limits.expr + " 字。");
    const source = half(text).trim();
    if (!source) fail("請填寫公式。");
    const pattern = /\s*(\d+(?:\.\d+)?|\{[^{}]+\}|〔[^〔〕]+〕|min|max|floor|ceil|[dD+*/(),-])/guy;
    const tokens = [];
    while (pattern.lastIndex < source.length) {
      const match = pattern.exec(source);
      if (!match) fail("公式只能使用數字、名稱、骰式、括號、四則運算及 min、max、floor、ceil。");
      tokens.push(match[1]);
    }
    let i = 0;
    const eat = token => tokens[i] === token && ++i;
    function group(depth, fn) {
      if (depth >= limits.depth) fail("括號最多 " + limits.depth + " 層。");
      const args = [sum(depth + 1)];
      if (fn) while (eat(",")) args.push(sum(depth + 1));
      if (!eat(")")) fail("請補上右括號。");
      if (!fn) return args[0];
      args.forEach(scalar);
      if (fn === "ceil" || fn === "floor") {
        if (args.length !== 1) fail(fn + " 只能放一個數值。");
        return args[0].unknownDice ? number(null) : rounded(args[0], fn === "ceil");
      }
      if (args.some(arg => arg.n === null)) return number(null);
      return args.reduce((a, b) => (a.n * b.d < b.n * a.d) === (fn === "min") ? a : b);
    }
    function atom(depth) {
      const token = tokens[i++];
      if (!token) fail("公式末端缺少數值。");
      if (token === "(") return group(depth);
      if (["min", "max", "floor", "ceil"].includes(token)) {
        if (!eat("(")) fail(token + " 後面請加括號。");
        return group(depth, token);
      }
      if (token[0] === "{" || token[0] === "〔") return read(token.slice(1, -1).trim(), token[0] === "〔");
      if (!/^\d/u.test(token)) fail("「" + token + "」前面缺少數值。");
      const [whole, decimals = ""] = token.split(".");
      return { n: BigInt(whole + decimals), d: 10n ** BigInt(decimals.length), dice: [] };
    }
    function term(depth) {
      const negative = eat("-");
      let value = atom(depth);
      if (eat("d") || eat("D")) value = die(diePart(value), diePart(atom(depth)));
      return negative ? combine(number(0), "-", value) : value;
    }
    function product(depth) {
      let value = term(depth);
      while (tokens[i] === "*" || tokens[i] === "/") value = combine(value, tokens[i++], term(depth));
      return value;
    }
    function sum(depth) {
      let value = product(depth);
      while (tokens[i] === "+" || tokens[i] === "-") value = combine(value, tokens[i++], product(depth));
      return value;
    }
    const value = rounded(sum(0));
    if (i < tokens.length) fail("請檢查「" + tokens[i] + "」前後的運算符號。");
    if (!value.unknownDice && value.dice.length && !value.dice.some(item => item.sign > 0)) fail("骰式至少要有一組正的骰子。");
    return value;
  }

  // 內建職業既有 API 保留骰子明細和「+ 0」。外部來源只由職業資料的 resolveName 提供。
  function classValue(expr, resolveName) {
    const value = parse(String(expr), key => {
      const resolved = resolveName(key);
      if (typeof resolved === "number") return number(resolved);
      return { n: BigInt(resolved.constant), d: 1n, dice: resolved.dice.map(item => ({ ...item, sign: 1 })),
        hasConstant: resolved.hasConstant };
    });
    if (!value.dice.length) return Number(value.n);
    if (value.dice.some(item => item.sign < 0)) fail("內建職業的骰式不能減去骰子。");
    return { dice: value.dice.map(({ count, sides }) => ({ count, sides })), constant: Number(value.n), hasConstant: Boolean(value.hasConstant) };
  }

  // 主職公式引用的是主職的成長表。即使子職有同名欄位，也不可拿來填主職的值。
  function tableValue(item, level) {
    const rows = item.values || [];
    let raw = null;
    for (const row of rows) if (row.level <= level) raw = row.value;
    if (typeof raw !== "string") return raw;
    const match = /^(\d*)d(\d+)$/u.exec(raw);
    return match ? { count: Number(match[1] || 1), sides: Number(match[2]) } : null;
  }

  function evaluate(expr, options = {}) {
    const { work, parent, names, values, checkOnly, kind, min, max, allowParent = Boolean(parent) } = options;
    const stack = [];
    const memo = new Map();
    let missing = "";
    // 主職公式只引用主職自己的公式與成長表，職業的算式保留「本次消耗」這個名稱。
    const scopeOf = owner => parent && owner === parent ? { work: parent, canSpend: true }
      : { work: owner, parent, canSpend: options.canSpend };
    // 暫缺的來源可能提供數值或正骰組。只有加減保留這個可能，乘除與函式都只會產生數值。
    function missingSource(message) {
      missing ||= message;
      return { ...number(null), unknownDice: true };
    }
    function readField(key, owner) {
      const fromParent = parent && owner === parent;
      const allowed = fromParent ? options.parentNames || names : names;
      const reserveSpend = fromParent || options.canSpend;
      const spend = reserveSpend && key === "本次消耗";
      if (spend && allowed && (!own(allowed, key) || allowed[key].group)) fail("只有自選消耗的動作能使用「{本次消耗}」。");
      const field = spend ? null : column(owner, key);
      if (options.missingSubclass && owner === work && !field &&
          (/^#子職[1-9]\d{0,2}$/u.test(key) || (validName(key) && names && !own(names, key)))) {
        return missingSource("子職暫缺，無法取得「{" + key + "}」。");
      }
      const label = field ? field.label : key;
      if (!field && (!validName(key) || (allowed && !own(allowed, key)))) fail("不認得數值名稱「{" + key + "}」。");
      const context = spend ? options.spendValues || values : fromParent && options.parentValues ? options.parentValues : values;
      const raw = checkOnly ? null : field && ((reserveSpend && label === "本次消耗") || (fromParent && !options.parentValues) || !own(context, label))
        ? tableValue(field, context?.職業等級) : own(context, label) ? context[label] : null;
      if (raw === null || raw === undefined) {
        missing ||= "缺少「{" + label + "}」的數值。";
        const type = field ? field.kind : allowed?.[label]?.kind;
        return type === "dice" || type === "die" ? die(null, null) : number(null);
      }
      if (Number.isSafeInteger(raw)) return number(raw);
      if (Number.isInteger(raw.count) && Number.isInteger(raw.sides)) return die(raw.count, raw.sides);
      fail("「{" + label + "}」的數值格式不正確。");
    }
    function read(key, ref, owner) {
      if (!ref) return readField(key, owner);
      const fromParent = key.startsWith("主職・");
      const id = fromParent ? key.slice(3) : key;
      if (!validName(id) && !/^#[1-9]\d{0,2}$/u.test(id)) fail("公式引用「〔" + key + "〕」格式不正確。");
      if (fromParent && (!allowParent || (parent && owner === parent))) fail("這裡不能引用主職公式。");
      if (fromParent && !parent) return missingSource("主職暫缺，無法取得〔" + key + "〕。");
      const target = fromParent ? parent : owner;
      const entry = formula(target, id);
      if (!entry) fail("找不到公式〔" + key + "〕。");
      if (fromParent && entry.shared !== true) fail("主職尚未開放公式〔" + key + "〕。");
      if (stack.some(frame => frame.entry === entry)) fail("公式循環引用：" + [...stack.map(frame => frame.entry.name), entry.name].join(" → ") + "。");
      const tooDeep = () => fail("公式引用最多 " + limits.depth + " 層。");
      if (stack.length >= limits.depth) tooDeep();
      if (!memo.has(entry)) {
        const frame = { entry, height: 1 };
        stack.push(frame);
        frame.result = parse(entry.expr, (name, nested) => read(name, nested, target), scopeOf(target));
        stack.pop();
        memo.set(entry, frame);
      }
      const { result, height } = memo.get(entry);
      if (stack.length + height > limits.depth) tooDeep();
      if (stack.length) stack.at(-1).height = Math.max(stack.at(-1).height, height + 1);
      return result;
    }
    try {
      const value = parse(expr, (key, ref) => read(key, ref, work), scopeOf(work));
      const type = value.dice.length ? "dice" : value.unknownDice ? "unknown" : "number";
      if (type !== "unknown" && kind && kind !== "either" && kind !== type) fail(kind === "number" ? "此欄只接受數字，不能使用骰式。" : "此欄需要骰式。");
      if (type === "number" && value.n !== null && (Number(value.n) < min || Number(value.n) > max)) {
        fail("計算結果須在 " + (min ?? "−∞") + "～" + (max ?? "∞") + " 之間。");
      }
      if (checkOnly) return { ok: true, kind: type };
      if (missing) return { ok: false, error: missing, missing: true };
      const result = { ok: true, kind: type, value: format(value) };
      if (options.withAverage && type === "dice") {
        result.average = Math.floor(value.dice.reduce((total, item) => total + item.sign * item.count * (item.sides + 1) / 2, Number(value.n)));
      }
      return result;
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  function validate(work, options = {}) {
    const { formulas = [], formulaSeq = 0 } = work;
    if (!Array.isArray(formulas) || formulas.length > limits.count) return "每件作品最多 " + limits.count + " 條公式。";
    if (!Number.isInteger(formulaSeq) || formulaSeq < 0 || formulaSeq > limits.seq) return "公式序號不正確。";
    const seen = new Set();
    const ids = new Set();
    for (const item of formulas) {
      if (!Number.isInteger(item?.n) || item.n < 1 || item.n > formulaSeq || ids.has(item.n)) return "公式的編號重複或不在序號範圍內。";
      if (typeof item.name !== "string" || !validName(item.name)) return "公式名稱限 1～12 字的中英文字與數字，不能用數字開頭。";
      if (seen.has(item.name)) return "公式「" + item.name + "」重名，請換一個名稱。";
      if (item.shared !== undefined && item.shared !== true) return "公式「" + item.name + "」的開放設定不正確。";
      ids.add(item.n);
      seen.add(item.name);
    }
    for (const item of formulas) {
      const result = evaluate("〔#" + item.n + "〕", { ...options, work, checkOnly: true });
      if (!result.ok) return "公式「" + item.name + "」：" + result.error;
    }
    return "";
  }

  return Object.freeze({ limits, fits, evaluate, classValue, validate, encode, decode, dependencies, isExpression, isFormulaDice });
})();
