// bestiary.js
// 怪物資料庫（BestiaryCatalog）：資料卡由結構化欄位在瀏覽器裡畫出來。查閱與跑團可另取本機私人包的 MM 怪物。
// SRD 5.2.1 怪物（content/srd/bestiary）來自 npm run build 產生的兩個檔案：
// - bestiary-index.generated.js（同步 defer 載入）：bestiaryIndex（清單用的列與延遲載入檔名）、bestiaryLabels（傷害類型、狀態、語言、類型標籤的中文名）、
//   bestiaryBeasts（野獸 type: beast 的完整結構與共用句：德魯伊荒野形態的規則同步讀，不等延遲載入）。
// - bestiary-data.generated.js（延遲載入，離線版內嵌）：bestiaryData（野獸以外每隻的完整結構與中文句、共用句）。
// 德魯伊荒野形態（tabletop-mode.js、tabletop-druid.js）經 getTabletopViewForPlay() 讀野獸數值。建置用 Node 載入同一支檔案，把每隻都畫一次（checkCreature），
// 畫不出來或有沒代入的記號就失敗；自創生物（5c，UserContent 經 setUserCreatures() 掛上）也用同一支產生器，SRD 怪物和自創生物才會長得一樣。
// 自創生物的文字一律跳脫，只認數值填空和 {生物名稱}，不解析內容檔的記號。
(function (globalScope) {
  "use strict";

  // ── 固定用詞（資料卡的文法）；會翻譯的名稱（傷害類型、狀態、語言、類型標籤）在 bestiaryLabels ──
  const SIZE = Object.freeze({ tiny: "微型", small: "小型", medium: "中型", large: "大型", huge: "巨型", gargantuan: "超巨型" });
  const TYPE = Object.freeze({
    aberration: "異怪", beast: "野獸", celestial: "天界生物", construct: "構裝生物", dragon: "龍類", elemental: "元素生物", fey: "精類",
    fiend: "邪魔", giant: "巨人", humanoid: "人型生物", monstrosity: "怪獸", ooze: "軟泥怪", plant: "植物", undead: "不死生物"
  });
  const ALIGNMENT = Object.freeze({
    unaligned: "無陣營", "lawful-good": "守序善良", "neutral-good": "中立善良", "chaotic-good": "混亂善良", "lawful-neutral": "守序中立",
    neutral: "中立", "chaotic-neutral": "混亂中立", "lawful-evil": "守序邪惡", "neutral-evil": "中立邪惡", "chaotic-evil": "混亂邪惡"
  });
  const SPEED = Object.freeze({ walk: "", burrow: "挖掘", climb: "攀爬", fly: "飛行", swim: "游泳" });
  const SPEED_NAME = Object.freeze({ walk: "步行", burrow: "挖掘", climb: "攀爬", fly: "飛行", swim: "游泳" });
  const SENSE = Object.freeze({ blindsight: "盲視", darkvision: "黑暗視覺", tremorsense: "顫動感知", truesight: "真實視覺" });
  const ABILITY = Object.freeze({ str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" });
  const ABILITY_SHORT = Object.freeze({ str: "力", dex: "敏", con: "體", int: "智", wis: "感", cha: "魅" });
  const ATTACK = Object.freeze({ melee: "近戰", ranged: "遠程", "melee-or-ranged": "近戰或遠程" });
  const COMPONENT = Object.freeze({ V: "言語", S: "姿勢", M: "材料" });
  const NUMBER = Object.freeze(["零", "一", "兩", "三", "四", "五", "六", "七", "八", "九", "十"]);
  const SECTIONS = Object.freeze([["traits", "特性"], ["actions", "動作"], ["bonusActions", "附贈動作"], ["reactions", "反應動作"]]);
  const MODE = Object.freeze({ actions: "action", bonusActions: "bonus", reactions: "reaction" });
  const HIT_ALT_WHEN = Object.freeze({
    advantage: () => "若攻擊檢定具有優勢",
    "bloodied-self": self => `若${self}處於受創狀態`,
    "bloodied-target": () => "若目標處於受創狀態",
    "two-handed": () => "若以雙手使用"
  });
  const HIT_ALT_LABEL = Object.freeze({ advantage: "優勢額外傷害", "bloodied-self": "受創時的傷害", "bloodied-target": "受創目標的傷害", "two-handed": "雙手使用的傷害" });
  const TEXT_DICE_LABEL = "說明中的傷害";
  const XP_BY_CR = Object.freeze({
    0: 10, "1/8": 25, "1/4": 50, "1/2": 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900,
    11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000, 21: 33000, 22: 41000,
    23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000, 28: 120000, 29: 135000, 30: 155000
  });
  // 中文句裡的代入記號（content/README.md「怪物資料庫」）；其他 {…} 只有共用句的參數。
  const TOKEN_PATTERN = /\{(self|spell|dice|cond|creature|entry|cast)(?::([^{}]*))?\}/g;

  const hasOwn = (object, key) => Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
  const escapeHtml = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const modifier = score => Math.floor((score - 10) / 2);
  const signed = value => `${value >= 0 ? "+" : "−"}${Math.abs(value)}`;
  const crValue = cr => String(cr).includes("/") ? String(cr).split("/").reduce((a, b) => Number(a) / Number(b)) : Number(cr);
  const proficiencyBonus = cr => 2 + Math.max(0, Math.floor((Math.max(crValue(cr), 1) - 1) / 4));
  const xpOf = creature => creature.xp !== undefined ? creature.xp : XP_BY_CR[creature.cr];
  const thousands = value => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const countText = count => NUMBER[count] || String(count);
  const DICE_PATTERN = /^(\d+)d(\d+)(?:([+-])(\d+))?$/;
  const averageOf = dice => {
    const match = String(dice).match(DICE_PATTERN);
    return match ? Math.floor(Number(match[1]) * (Number(match[2]) + 1) / 2 + (match[3] === "-" ? -1 : 1) * Number(match[4] || 0)) : NaN;
  };
  const spacedDice = dice => String(dice).replace(/([+-])/g, " $1 ");

  const index = () => globalScope.bestiaryIndex || { creatures: [], dataFile: "bestiary-data.generated.js" };
  const labels = () => globalScope.bestiaryLabels || { damage: {}, condition: {}, language: {}, tag: {} };
  const data = () => globalScope.bestiaryData || null;
  const privateData = () => globalScope.SHARE_MODE === true ? null : globalScope.privateBestiaryData;
  // 野獸（type: beast）的完整資料與共用句跟著索引同步載入（德魯伊荒野形態的規則要立刻拿到數值），延遲載入的完整資料不再放這幾隻。
  const beasts = () => globalScope.bestiaryBeasts || null;

  // ── 畫資料卡：ctx 收集問題（建置的 checkCreature 讀；網頁上照樣畫出能畫的部分） ──
  function createContext(creature, shared, values = null) {
    const entries = new Map();
    [...SECTIONS.map(([key]) => creature[key] || []), creature.legendary?.actions || []].flat().forEach(entry => entries.set(entry.id, entry));
    return { creature, values, shared: shared || data()?.shared || beasts()?.shared || { sentences: {} }, entries, problems: [], self: escapeHtml(creature.self || creature.name || ""), user: creature.user === true };
  }
  const problem = (ctx, message) => { ctx.problems.push(message); return "？"; };
  const label = (ctx, table, key, kind) => hasOwn(table, key) ? table[key] : problem(ctx, `不認得的${kind}「${key}」`);
  const damageLabel = (ctx, type) => label(ctx, labels().damage, type, "傷害類型");
  const conditionLabel = (ctx, key) => label(ctx, labels().condition, key, "狀態");
  // MM 才能使用私人包補充的類型標籤與語言，不改動共用的名稱表。
  function creatureLabel(ctx, group, key, kind) {
    const table = labels()[group];
    if (hasOwn(table, key)) return table[key];
    const extra = !ctx.user && ctx.creature.source === "mm" && privateData()?.labels?.[group];
    return label(ctx, extra, key, kind);
  }

  function spellName(ctx, id) {
    const spell = globalScope.SpellCatalog?.getReferenceSpell?.(id);
    return spell ? spell.nameZh : problem(ctx, `不認得的法術 ID「${id}」`);
  }
  // 法術名：斜體、可點開（data-bestiary-spell）；{ id, level } 加「（N環版本）」，{ id, note } 加附註，{ name } 是對不到網站法術的中文名（不連結）。
  function spellHtml(ctx, spell) {
    const item = typeof spell === "string" ? { id: spell } : spell;
    const name = item.id ? `<button type="button" class="bestiary-link" data-bestiary-spell="${escapeHtml(item.id)}"><em>${escapeHtml(spellName(ctx, item.id))}</em></button>` : `<em>${escapeHtml(item.name || problem(ctx, "法術沒有 id 也沒有 name"))}</em>`;
    return `${name}${item.level ? `（${item.level}環版本）` : ""}${item.note ? `（${textOf(ctx, item.note)}）` : ""}`;
  }
  function creatureHtml(ctx, id) {
    const row = findRow(id) || (ctx.creature.source === "mm" && privateCreature(id));
    if (!row) return problem(ctx, `不認得的生物 ID「${id}」`);
    return `<button type="button" class="bestiary-link" data-bestiary-creature="${escapeHtml(id)}"><strong>${escapeHtml(row.name)}</strong></button>`;
  }
  const conditionHtml = (ctx, key) => `<button type="button" class="bestiary-link" data-bestiary-condition="${escapeHtml(key)}">${escapeHtml(conditionLabel(ctx, key))}</button>`;

  // 編輯器也會傳入尚未驗證的草稿。公式只在顯示時求值，缺值或超界時保留已跳脫的原式。
  function cardNumber(ctx, raw, field, format = String) {
    if (Number.isInteger(raw)) return format(raw);
    const value = ctx.user && globalScope.UserContent?.resolveCreatureNumber?.(raw, field, ctx.values, ctx.creature);
    return Number.isInteger(value) ? format(value) : escapeHtml(ctx.user ? globalScope.UserContent?.describeFormulaText?.(raw, ctx.creature) ?? raw : raw);
  }
  function rollHtml(ctx, expression, text, label, d20 = null) {
    if (!ctx.monsterRolls && ((!ctx.user && !ctx.creature.summon) || !ctx.values)) return text;
    const bonus = d20 ? ` data-bestiary-${d20.kind}="${d20.bonus}"` : "";
    const purpose = ctx.monsterRolls ? ` data-bestiary-label="${escapeHtml(label)}"` : "";
    return `<button type="button" class="tabletop-dice-expression" data-bestiary-roll="${escapeHtml(expression)}"${bonus}${purpose} aria-label="擲${escapeHtml(label)} ${escapeHtml(expression)}">${text}</button>`;
  }
  function d20RollHtml(ctx, bonus, check = "") {
    const text = signed(bonus);
    if (check && !ctx.monsterRolls) return text;
    const label = check || (ctx.monsterRolls ? "命中檢定" : "攻擊");
    return rollHtml(ctx, "1d20" + text.replace("−", "-"), text, label, { kind: check ? "check" : "hit", bonus });
  }
  function diceHtml(ctx, dice, minimum, label) {
    let average = averageOf(dice);
    if (!Number.isFinite(average)) {
      if (!ctx.user) return problem(ctx, `骰式「${dice}」格式不對`);
      const result = globalScope.UserContent?.resolveCreatureDice?.(dice, ctx.values, ctx.creature);
      if (!result?.ok || result.average < minimum) return escapeHtml(globalScope.UserContent?.describeFormulaText?.(dice, ctx.creature) ?? dice);
      average = result.average;
      dice = result.expression;
    }
    return `${average}（${rollHtml(ctx, dice, escapeHtml(spacedDice(dice)), label)}）`;
  }
  function damageItem(ctx, item) {
    if (item.dice !== undefined) {
      const label = `${damageLabel(ctx, item.type)}傷害`;
      return `${diceHtml(ctx, item.dice, 0, label)}${label}`;
    }
    return `${cardNumber(ctx, item.fixed, "damage")}點${damageLabel(ctx, item.type)}傷害`;
  }
  const damageList = (ctx, list) => (list || []).map((item, index) => `${index ? "外加" : ""}${damageItem(ctx, item)}`).join("");

  // 自創生物的文字先代入施法數值，再連結生物名稱。
  const NAME_TOKEN_PATTERN = /\{([^{}\n]{1,17})\}/gu;
  function userText(ctx, text) {
    const user = globalScope.UserContent;
    const source = ctx.values && user
      ? user.substituteUserText(user.renderFormulaText(text, ctx.creature, ctx.values, { snapshot: true }), ctx.values, user.castingContext)
      : String(user?.describeFormulaText?.(text, ctx.creature) ?? text ?? "");
    let html = "";
    let cursor = 0;
    for (const match of source.matchAll(NAME_TOKEN_PATTERN)) {
      const id = findIdByName(match[1]);
      if (!id) continue;
      html += escapeHtml(source.slice(cursor, match.index))
        + `<button type="button" class="bestiary-link" data-bestiary-creature="${escapeHtml(id)}">${escapeHtml(match[1])}</button>`;
      cursor = match.index + match[0].length;
    }
    return html + escapeHtml(source.slice(cursor));
  }
  // 距離「N 呎」前面接中文時也空一格（「觸及 5 呎」「半徑 20 呎」）：產生的句子與 fill() 都寫成「N 呎」，玩家打的「30呎」不動。
  const spaceFeet = text => String(text).replace(/([\u3400-\u9fff])(\d+) 呎/g, "$1 $2 呎");
  // 資料裡的文字欄位：SRD 照內容檔的寫法代入記號；自創生物走 userText。
  const textOf = (ctx, text) => ctx.user ? userText(ctx, text) : fill(ctx, text);

  // 中文句：代入 {self}、{spell:id}、{spell:id@環}、{dice:骰式 類型}、{cond:key}、{creature:id}、{entry:id} 與共用句的參數；
  // _斜體_、**粗體** 照 SRD 版的寫法（結構表達不了的「_第一次失敗：_」這類小標）。
  // 記號先換成佔位（生物 id 有底線），排好斜體、粗體再換回代入的結果。
  function fill(ctx, text, params = {}, paramKinds = {}) {
    const tokens = [];
    const marked = escapeHtml(text).replace(/\{[a-z]+(?::[^{}]*)?\}/g, token => `\u0000${tokens.push(token) - 1}\u0000`)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/_([^_]+)_/g, "<em>$1</em>");
    // 「20呎」顯示成「20 呎」（內容檔照 SRD 譯文不空格，網站其他地方都空一格；5e 使用者決定）。
    return marked.replace(/\u0000(\d+)\u0000/g, (_, index) => fillToken(ctx, tokens[Number(index)], params, paramKinds)).replace(/(\d)呎/g, "$1 呎");
  }
  // 內建召喚物只讀這一張卡的試算值。延後效果直接引用法術的 outcomes，不套用角色的法術傷害或治療加值。
  function summonText(ctx, arg) {
    const spell = ctx.creature.summon.spell;
    const { 法術環階: level, 法術命中: attack, 法術DC: dc, damageType } = ctx.values || {};
    if (arg === "attack") return Number.isInteger(attack)
      ? d20RollHtml(ctx, attack) : "加值等於你的法術攻擊調整值";
    if (arg === "dc") return Number.isInteger(dc) ? `DC ${dc}` : "DC 等於你的法術豁免 DC";
    if (arg === "half") return Number.isInteger(level) ? countText(Math.floor(level / 2)) : "法術環階一半（無條件捨去）";
    if (arg === "type-damage" && ctx.creature.summon.typeDamage) {
      const { type, summon } = ctx.creature;
      if (!Array.isArray(type)) return damageLabel(ctx, summon.typeDamage[type]);
      const parts = type.map(key => `${damageLabel(ctx, summon.typeDamage[key])}（${TYPE[key]}）`);
      return `${parts.slice(0, -1).join("、")}或${parts.at(-1)}`;
    }
    const roll = /^(\d+d\d+)\+level$/u.exec(arg);
    if (roll) {
      if (!Number.isInteger(level)) return `${roll[1]} 加上法術環階`;
      const expression = `${roll[1]}+${level}`;
      return rollHtml(ctx, expression, spacedDice(expression), "骰");
    }
    const index = Number(/^outcome-([1-9]\d*)$/u.exec(arg)?.[1]) - 1;
    const catalog = globalScope.SpellCatalog;
    const outcome = catalog?.getCastMetadata(spell)?.outcomes[index];
    if (!outcome || outcome.autoOnCast || (!outcome.formula && outcome.fixed === undefined)) return problem(ctx, `找不到延後結算的效果「${arg}」`);
    const type = outcome.kind !== "damage" ? "" : outcome.damageTypes
      ? outcome.damageTypes.includes(damageType) ? damageLabel(ctx, damageType) : "施法時所選類型的"
      : damageLabel(ctx, outcome.damageType);
    const unit = type ? type + "傷害" : outcome.kind === "temporary-hp" ? "臨時生命值" : "生命值";
    if (!Number.isInteger(level) && outcome.addSlotLevel) return `${spacedDice(outcome.formula)} 加上法術環階的${unit}`;
    const { expression, fixed } = catalog.resolveCastOutcomes(spell, { effectiveLevel: level, damageType }).find(item => item.outcomeIndex === index);
    return `${expression ? rollHtml(ctx, expression, spacedDice(expression), unit) : fixed} 點${unit}`;
  }
  function fillToken(ctx, token, params, paramKinds) {
    return token.replace(/^\{([a-z]+)(?::([^{}]*))?\}$/, (whole, name, arg) => {
      if (name === "self" && arg === undefined) return ctx.self;
      if (name === "cast" && ctx.creature.summon) return summonText(ctx, arg);
      if (name === "spell") {
        const match = String(arg || "").match(/^([a-z0-9-]+)(?:@(\d))?$/);
        return match ? spellHtml(ctx, { id: match[1], ...(match[2] ? { level: Number(match[2]) } : {}) }) : problem(ctx, `記號「${whole}」格式不對`);
      }
      if (name === "dice") {
        const match = String(arg || "").match(/^(\S+) ([a-z]+)$/);
        if (match && ctx.markDice) return `${match[1]}${damageLabel(ctx, match[2])}傷害`;
        return match ? damageItem(ctx, { dice: match[1], type: match[2] }) : problem(ctx, `記號「${whole}」格式不對`);
      }
      if (name === "cond") return conditionHtml(ctx, arg);
      if (name === "creature") return creatureHtml(ctx, arg);
      if (name === "entry") return ctx.entries.has(arg) ? escapeHtml(ctx.entries.get(arg).name) : problem(ctx, `記號「${whole}」指的條目不存在`);
      if (arg === undefined && hasOwn(params, name)) {
        if (paramKinds[name] === "attack") return attackName(ctx, params[name]);
        if (paramKinds[name] === "entry") return ctx.entries.has(params[name]) ? escapeHtml(ctx.entries.get(params[name]).name) : problem(ctx, `參數 ${name} 指的條目「${params[name]}」不存在`);
        return fill(ctx, String(params[name]));
      }
      return problem(ctx, `沒有代入的記號「${whole}」`);
    });
  }

  const usesPart = uses => {
    if (!uses) return "";
    if (uses.recharge) return `充能${uses.recharge === 6 ? "6" : `${uses.recharge}–6`}`;
    if (uses.rest) return uses.rest === "short" ? "短休或長休後恢復" : "長休後恢復";
    if (uses.perDay) return `每天${uses.each ? "各" : ""}${uses.perDay}次${uses.lair ? `，在巢穴中為每天${uses.each ? "各" : ""}${uses.lair}次` : ""}`;
    return "";
  };
  const formsPart = (ctx, forms) => forms?.length ? `只限${forms.map(form => escapeHtml(formLabel(ctx, form))).join("或")}形態` : "";
  const formsText = (ctx, forms) => forms?.length ? `（${formsPart(ctx, forms)}）` : "";
  // 名稱後的括號：「（每天1次；需要靈魂袋）」「（只限熊或混種形態）」。
  const suffixText = (ctx, entry) => {
    const parts = [usesPart(entry.uses), entry.requires ? textOf(ctx, entry.requires) : "",
      entry.onlyType ? "僅限" + TYPE[entry.onlyType] : "", formsPart(ctx, entry.forms)].filter(Boolean);
    return parts.length ? `（${parts.join("；")}）` : "";
  };
  const formLabel = (ctx, form) => hasOwn(ctx.creature.forms, form) ? ctx.creature.forms[form] : problem(ctx, `形態「${form}」不在 forms`);

  // 「若目標是中型或更小的生物，目標陷入擒抱狀態（掙脫DC 12）」。
  function conditionEffect(ctx, effect) {
    const size = effect.maxSize ? `若目標是${label(ctx, SIZE, effect.maxSize, "體型")}或更小的生物，` : "";
    const escape = effect.escapeDc ? `（掙脫DC ${cardNumber(ctx, effect.escapeDc, "dc")}）` : "";
    const until = effect.until ? `，直到${textOf(ctx, effect.until)}` : "";
    return `${size}目標陷入${conditionHtml(ctx, effect.condition)}狀態${escape}${until}`;
  }
  const conditionEffects = (ctx, list) => (list || []).map(effect => conditionEffect(ctx, effect)).join("。");

  function hitText(ctx, entry) {
    let text = damageList(ctx, entry.hit);
    for (const alt of entry.hitAlt || []) {
      const when = hasOwn(HIT_ALT_WHEN, alt.when) ? HIT_ALT_WHEN[alt.when](ctx.self) : problem(ctx, `不認得的 hitAlt.when「${alt.when}」`);
      text += `${text ? "，" : ""}${when}則${alt.mode === "instead" ? "改為" : "外加"}${damageList(ctx, alt.damage)}`;
    }
    if (entry.hitText) text += `${text ? "，" : ""}${textOf(ctx, entry.hitText)}`;
    return text ? `${text}。` : "";
  }
  const hasHit = entry => Boolean(entry.hit || entry.hitAlt || entry.hitText || entry.onHit);

  function attackText(ctx, entry) {
    const attack = entry.attack;
    const where = [attack.reach ? `觸及${attack.reach} 呎` : "", attack.range ? `射程${attack.range.join("/")} 呎` : ""].filter(Boolean).join("或");
    const advantage = attack.advantage ? `（${textOf(ctx, attack.advantage)}）` : "";
    const onHit = entry.onHit?.length ? `${conditionEffects(ctx, entry.onHit)}。` : "";
    const hit = hasHit(entry) ? `<em>命中：</em> ${hitText(ctx, entry)}${onHit}` : "";
    // 攻擊的 text 是命中後接著的句子，排在「未命中」「命中或未命中」之前。
    const after = entry.text ? textOf(ctx, entry.text) : "";
    const miss = entry.miss ? `<em>未命中：</em> ${textOf(ctx, entry.miss)}` : "";
    const either = entry.hitOrMiss ? `<em>命中或未命中：</em> ${textOf(ctx, entry.hitOrMiss)}` : "";
    const bonus = cardNumber(ctx, attack.bonus, "bonus", n => d20RollHtml(ctx, n));
    return `<em>${label(ctx, ATTACK, attack.kind, "攻擊方式")}攻擊檢定：</em> ${bonus}${advantage}，${where}。${hit}${after}${miss}${either}`;
  }

  function areaText(ctx, area) {
    const who = area.who === "enemy" ? "每個敵人" : "每個生物";
    const size = area.size;
    switch (area.shape) {
      case "cone": return `${size} 呎錐形區域內的${who}`;
      case "line": return `${size} 呎長、${area.width} 呎寬的線形區域內的${who}`;
      case "cube": return `${size} 呎立方區域內的${who}`;
      case "sphere": return `${area.within ? `以${ctx.self}${area.see ? "看得見、" : ""}${area.within} 呎內的一點為中心、` : ""}半徑${size} 呎球形區域內的${who}`;
      case "emanation": return `從${ctx.self}散發的${size} 呎範圍內的${who}`;
      case "cylinder": return `半徑${size} 呎、高${area.height} 呎的柱形區域內的${who}`;
      default: return problem(ctx, `不認得的範圍「${area.shape}」`);
    }
  }
  function targetText(ctx, save, lead) {
    if (save.area) return areaText(ctx, save.area);
    if (save.target) {
      const target = save.target;
      const count = target.count && target.count > 1 ? `至多${countText(target.count)}個` : "一個";
      const size = target.maxSize ? `${label(ctx, SIZE, target.maxSize, "體型")}或更小的` : "";
      return `目標為${target.see ? `${ctx.self}看得見、` : ""}${target.within ? `${target.within} 呎內的` : ""}${count}${size}生物`;
    }
    if (save.targetText) return textOf(ctx, save.targetText);
    // 目標寫在前導句（lead，例如「它進入空間的每個生物都成為下列效果的目標一次」）時，DC 後面不再寫目標。
    return lead ? "" : problem(ctx, "豁免沒有寫範圍或目標");
  }

  function saveText(ctx, entry, prefix = "") {
    const save = entry.save;
    const target = targetText(ctx, save, entry.lead);
    let text = `<em>${prefix}${label(ctx, ABILITY, save.ability, "屬性")}豁免：</em> DC ${cardNumber(ctx, save.dc, "dc")}${target ? `，${target}` : ""}。`;
    const failure = [save.failure ? damageList(ctx, save.failure) : "", save.onFail?.length ? conditionEffects(ctx, save.onFail) : ""].filter(Boolean);
    const failureText = [failure.join("，且"), save.failureText ? textOf(ctx, save.failureText) : ""].filter(Boolean).join(failure.length ? "。" : "");
    if (failureText) text += `<em>失敗：</em> ${failureText}。`;
    const success = save.success === "half" ? `傷害減半${save.successText ? `，${textOf(ctx, save.successText)}` : ""}` : save.successText ? textOf(ctx, save.successText) : "";
    if (success) text += `<em>成功：</em> ${success}。`;
    if (save.either) text += `<em>失敗或成功：</em> ${textOf(ctx, save.either)}。`;
    return text;
  }

  // 「龍進行三次撕裂攻擊」「熊進行一次咬擊與一次爪擊」；any：「進行兩次攻擊，可任意組合使用X或Y」。
  const attackName = (ctx, ref) => {
    const name = ctx.entries.get(ref)?.name;
    if (!name) return problem(ctx, `多重攻擊指的條目「${ref}」不存在`);
    return escapeHtml(/擊$/.test(name) ? name : `${name}攻擊`);
  };
  function multiattackText(ctx, list) {
    const parts = list.map(item => item.any
      ? `${countText(item.count)}次攻擊，可任意組合使用${item.any.map(ref => escapeHtml(ctx.entries.get(ref)?.name || problem(ctx, `多重攻擊指的條目「${ref}」不存在`))).join("或")}`
      : `${cardNumber(ctx, item.count, "count", countText)}次${attackName(ctx, item.ref)}`);
    return `${ctx.self}進行${parts.join("與")}。`;
  }

  function spellcastingText(ctx, spellcasting) {
    const numbers = [`法術豁免DC ${spellcasting.dc}`, spellcasting.attack !== undefined ? `法術攻擊${ctx.monsterRolls ? d20RollHtml(ctx, spellcasting.attack) : signed(spellcasting.attack)}` : ""].filter(Boolean).join("，");
    const components = spellcasting.noComponents?.length ? `不需要${spellcasting.noComponents.map(key => label(ctx, COMPONENT, key, "成分")).join("、")}成分，` : "";
    const lists = spellcasting.lists.map(list => {
      const use = list.use === "at-will" ? "隨意" : `每天${list.use.each ? "各" : ""}${list.use.perDay}次`;
      return `<br>&emsp;<strong>${use}：</strong> ${list.spells.map(spell => spellHtml(ctx, spell)).join("、")}`;
    }).join("");
    return `${ctx.self}施放下列法術之一，${components}以${label(ctx, ABILITY, spellcasting.ability, "屬性")}作為施法屬性（${numbers}）：${lists}`;
  }
  function castText(ctx, cast) {
    const names = cast.spells.map(spell => spellHtml(ctx, spell)).join(cast.join === "or" ? "或" : "、");
    if (cast.via === "spellcasting") return `${ctx.self}使用「施法」施放${names}。`;
    return `${ctx.self}施放${names}${cast.inResponse ? "來回應該法術的觸發條件" : ""}，使用與「施法」相同的施法屬性。`;
  }
  function sharedText(ctx, entry) {
    const sentence = ctx.shared.sentences?.[entry.std];
    if (!sentence) return problem(ctx, `共用句「${entry.std}」不存在`);
    const params = entry.params || {};
    Object.keys(sentence.params || {}).filter(name => !hasOwn(params, name)).forEach(name => problem(ctx, `共用句「${entry.std}」缺少參數 ${name}`));
    Object.keys(params).filter(name => !hasOwn(sentence.params, name)).forEach(name => problem(ctx, `共用句「${entry.std}」沒有參數 ${name}`));
    return fill(ctx, sentence.text, params, sentence.params || {});
  }

  function entryBody(ctx, entry) {
    const parts = [];
    if (entry.lead) parts.push(textOf(ctx, entry.lead));
    if (entry.std) parts.push(sharedText(ctx, entry));
    if (entry.multiattack) parts.push(multiattackText(ctx, entry.multiattack));
    if (entry.attack) parts.push(attackText(ctx, entry));
    if (entry.trigger) parts.push(`<em>觸發：</em> ${textOf(ctx, entry.trigger)}。`);
    if (entry.save) parts.push(saveText(ctx, entry, entry.trigger ? "回應─" : ""));
    if (entry.response) parts.push(`<em>回應：</em> ${textOf(ctx, entry.response)}`);
    if (entry.spellcasting) parts.push(spellcastingText(ctx, entry.spellcasting));
    if (entry.cast) parts.push(castText(ctx, entry.cast));
    if (entry.text && !entry.attack) parts.push(textOf(ctx, entry.text));  // 攻擊的 text 由 attackText 排
    if (entry.oncePerTurn) parts.push(`${ctx.self}在它下個回合開始前不能再使用這個動作。`);
    if (!parts.length) problem(ctx, `條目「${entry.id}」沒有內容`);
    return parts.join("");
  }
  // 段落標上條目 ID（自創生物編輯預覽定位、擲骰識別動作）。
  const entryHtml = (ctx, entry) => `<p${ctx.user || ctx.creature.summon || ctx.monsterRolls ? ` data-bestiary-entry="${escapeHtml(entry.id)}"` : ""}><strong><em>${escapeHtml(entry.name)}${suffixText(ctx, entry)}。</em></strong> ${entryBody(ctx, entry)}</p>`;

  // ── 頭部 ──
  function typeLine(ctx) {
    const creature = ctx.creature;
    const sizes = [].concat(creature.size).map(size => label(ctx, SIZE, size, "體型")).join("或");
    // 召喚物的多種類型由施法者選擇。MM 怪物則直接列出適用類型。
    const types = [].concat(creature.type).map(key => label(ctx, TYPE, key, "生物類型"));
    const type = types.length > 1 ? `${types.slice(0, -1).join("、")}或${types.at(-1)}${creature.summon ? "（由你選擇）" : ""}` : types[0];
    const tags = creature.tags?.length ? `（${creature.tags.map(tag => creatureLabel(ctx, "tag", tag, "類型標籤")).join("、")}）` : "";
    const core = creature.swarm ? `${sizes}${label(ctx, SIZE, creature.swarm, "體型")}${type}集群${tags}` : `${sizes}${type}${tags}`;
    return `${core}，${label(ctx, ALIGNMENT, creature.alignment, "陣營")}`;
  }
  function speedText(ctx) {
    const speed = ctx.creature.speed || {};
    const flyFrom = ctx.creature.summon?.flyFrom;
    const level = ctx.values?.法術環階;
    const parts = Object.keys(SPEED).filter(mode => speed[mode] !== undefined
      && !(mode === "fly" && Number.isInteger(level) && level < flyFrom))
      .map(mode => {
        const note = mode === "fly" && flyFrom && !Number.isInteger(level) ? `需${flyFrom}環以上法術` : ctx.creature.speedNotes?.[mode];
        return `${SPEED[mode]}${speed[mode]} 呎${mode === "fly" && speed.hover ? "（懸浮）" : ""}${note ? `（${textOf(ctx, note)}）` : ""}`;
      });
    (speed.forms || []).forEach(item => parts.push(`${SPEED[item.mode]}${item.feet} 呎${formsText(ctx, item.forms)}`));
    if (speed.oneOf) parts.push(`${speed.oneOf.modes.map(mode => SPEED_NAME[mode]).join("或")}${speed.oneOf.feet} 呎${speed.oneOf.note ? `（${textOf(ctx, speed.oneOf.note)}）` : ""}`);
    return parts.join("，");
  }
  function languageText(ctx) {
    const languages = ctx.creature.languages || { none: true };
    const name = code => escapeHtml(creatureLabel(ctx, "language", code, "語言"));
    const parts = [];
    if (languages.all) parts.push("所有語言");
    if (languages.speaks?.length) parts.push(languages.speaks.map(name).join("、") + (languages.plusAny ? `，以及另外${countText(languages.plusAny)}種語言` : ""));
    else if (languages.plusAny && !languages.understands) parts.push(`${countText(languages.plusAny)}種語言`);
    if (languages.understands?.length || (languages.plusAny && languages.understands)) {
      const list = (languages.understands || []).map(name).join("、") + (languages.plusAny && !languages.speaks?.length ? `，以及另外${countText(languages.plusAny)}種語言` : "");
      parts.push(`聽得懂${list}但不會說`);
    }
    if (languages.note) parts.push(textOf(ctx, languages.note));
    if (languages.telepathy) parts.push(`心靈感應${languages.telepathy} 呎`);
    return parts.join("；") || "無";
  }
  function defenseText(ctx, list, note, kind) {
    const names = (list || []).map(key => kind === "damage" ? damageLabel(ctx, key) : conditionLabel(ctx, key));
    return [names.join("、"), note ? textOf(ctx, note) : ""].filter(Boolean).join("；");
  }

  function sensesText(ctx) {
    const creature = ctx.creature, notes = creature.senseNotes || {};
    const senses = Object.keys(SENSE).filter(sense => creature.senses?.[sense] !== undefined)
      .map(sense => `${SENSE[sense]}${creature.senses[sense]} 呎${notes[sense] ? `（${textOf(ctx, notes[sense])}）` : ""}`).join("，");
    return [senses, `被動察覺${cardNumber(ctx, creature.passivePerception, "passive")}`].filter(Boolean).join("；");
  }

  function lairHtml(ctx) {
    const lair = ctx.creature.lair;
    if (!lair) return "";
    const paragraphs = text => text ? String(text).split(/\n+/).map(line => `<p>${textOf(ctx, line)}</p>`).join("") : "";
    const group = (title, block) => block ? `<h4 class="spell-srd-heading">${title}</h4>${paragraphs(block.text)}${(block.list || []).map(item => `<p><strong><em>${escapeHtml(item.name)}。</em></strong> ${textOf(ctx, item.text)}</p>`).join("")}` : "";
    return `${lair.text ? `<h4 class="spell-srd-heading">巢穴</h4>${paragraphs(lair.text)}` : ""}${group("巢穴動作", lair.actions)}${group("區域效應", lair.effects)}`;
  }

  function renderHtml(ctx) {
    const creature = ctx.creature;
    const line = (title, value) => value ? `<strong>${title}</strong> ${value}` : "";
    const saves = creature.saves || {};
    const rows = Object.keys(ABILITY).map(key => {
      const score = creature.abilities?.[key];
      if (!Number.isInteger(score)) return problem(ctx, `缺少屬性值 ${key}`);
      const check = d20RollHtml(ctx, modifier(score), ABILITY[key] + "檢定");
      const save = cardNumber(ctx, hasOwn(saves, key) ? saves[key] : modifier(score), "bonus", n => d20RollHtml(ctx, n, ABILITY[key] + "豁免"));
      return `<tr><th>${ABILITY[key]}</th><td>${score}</td><td>${check}</td><td>${save}</td></tr>`;
    }).join("");
    // 法術召喚物（summon）沒有 CR、先攻，AC 與 HP 可以隨法術環階變化（照 SRD 寫成公式）。
    const summon = ctx.user ? creature.cr === "none" : Boolean(creature.summon);
    const xp = summon ? 0 : xpOf(creature);
    if (xp === undefined) problem(ctx, `不認得的 CR「${creature.cr}」`);
    const pb = ctx.values?.熟練;
    const cr = summon ? `無（XP 0；PB 等於你的熟練加值${Number.isInteger(pb) ? " " + signed(pb) : ""}）`
      : `${escapeHtml(creature.cr)}（XP ${thousands(xp)}${creature.xpLair ? `，在巢穴中為${thousands(creature.xpLair)}` : ""}；PB +${proficiencyBonus(creature.cr)}）`;
    const level = ctx.values?.法術環階;
    const perLevel = value => Number.isInteger(level) ? value.base + value.perSpellLevel * Math.max(0, level - (value.above || 0))
      : value.above ? `${value.base} + 每高於${value.above}環一環加${value.perSpellLevel}` : `${value.base} + 每法術環階${value.perSpellLevel}`;
    const ac = !ctx.user && typeof creature.ac === "object" ? perLevel(creature.ac) : cardNumber(ctx, creature.ac, "ac");
    const initiative = creature.initiative === "shared" ? "　<strong>先攻</strong> 與施法者共用"
      : creature.initiative === undefined ? "" : `　<strong>先攻</strong> ${d20RollHtml(ctx, creature.initiative, "先攻")}（${10 + creature.initiative}）`;
    // 先算完本次形態與環階的 HP，再套用減半。圖鑑和下次施法仍讀原值。
    const levelHp = () => {
      const total = perLevel(creature.hp);
      const value = creature.summon && ctx.values?.halfSummonHp === true && Number.isInteger(total)
        ? `${Math.floor(total / 2)}（原 ${total}，減半）` : total;
      return value + (creature.hp.hitDie ? `（${ctx.self}的生命骰 [${escapeHtml(creature.hp.hitDie)}] 數量等於法術環階）` : "");
    };
    const hp = ctx.user ? (creature.hp.dice ? diceHtml(ctx, creature.hp.dice, 1, "生命值") : cardNumber(ctx, creature.hp.average, "hp"))
      : creature.hp.dice ? `${creature.hp.average}（${spacedDice(creature.hp.dice)}）`
      : levelHp();
    const gear = (creature.gear || []).map(item => typeof item === "string" ? { name: item } : item)
      .map(item => `<button type="button" class="bestiary-link" data-bestiary-gear="${escapeHtml(item.name)}">${escapeHtml(item.name)}</button>${item.count ? `（${item.count}）` : ""}`).join("、");
    const notes = creature.defenseNotes || {};
    const immunities = [defenseText(ctx, creature.damageImmunities, "", "damage"), defenseText(ctx, creature.conditionImmunities, "", "condition"), notes.immunities ? textOf(ctx, notes.immunities) : ""].filter(Boolean).join("；");
    const sections = SECTIONS.filter(([key]) => creature[key]?.length)
      .map(([key, title]) => `<h4 class="spell-srd-heading">${title}</h4>${creature[key].map(entry => entryHtml(ctx, entry)).join("")}`).join("");
    const legendary = creature.legendary;
    const legendaryHtml = legendary ? `<h4 class="spell-srd-heading">傳奇動作</h4><p><em>傳奇動作次數：${legendary.uses}${legendary.lair ? `（在巢穴中為${legendary.lair}）` : ""}。在另一個生物的回合結束後，${ctx.self}可以消耗一次使用次數，執行下列動作之一。${ctx.self}在它每個回合開始時恢復所有已消耗的次數。</em></p>${legendary.actions.map(entry => entryHtml(ctx, entry)).join("")}` : "";
    return `<p class="monster-srd__type"><em>${escapeHtml(typeLine(ctx))}</em></p>`
      + `<p class="monster-srd__stats"><strong>AC</strong> ${ac}${initiative}<br><strong>HP</strong> ${hp}<br>${line("速度", speedText(ctx))}</p>`
      + `<table class="spell-srd-table monster-srd__abilities"><thead><tr><th></th><th>屬性值</th><th>調整值</th><th>豁免</th></tr></thead><tbody>${rows}</tbody></table>`
      + `<p class="monster-srd__stats">${[
        line("技能", Object.entries(creature.skills || {}).map(([skill, value]) => {
          const note = creature.source === "mm" && creature.skillNotes?.[skill];
          const bonus = cardNumber(ctx, value, "bonus", n => d20RollHtml(ctx, n, skill + "檢定"));
          return `${escapeHtml(skill)} ${bonus}${note ? `（${escapeHtml(note)}）` : ""}`;
        }).join("，")),
        line("抗性", defenseText(ctx, creature.damageResistances, notes.resistances, "damage")),
        line("易傷", defenseText(ctx, creature.damageVulnerabilities, notes.vulnerabilities, "damage")),
        line("免疫", immunities),
        line("裝備", gear), line("感官", sensesText(ctx)), line("語言", languageText(ctx)), line("CR", cr)
      ].filter(Boolean).join("<br>")}</p>`
      + sections + legendaryHtml + lairHtml(ctx);
  }

  // 建置與核對用：畫一次，回傳 { html, problems }；problems 包含不認得的名稱、沒代入的記號與格式錯誤。
  function checkCreature(creature, shared, values, { monsterRolls = false } = {}) {
    const ctx = createContext(creature, shared, values);
    // 僅跑團「怪物資料」明確開啟。召喚與自創卡的擲骰仍由原本的試算值控制。
    ctx.monsterRolls = monsterRolls && !ctx.user && !creature.summon && privateData()?.rows?.length > 0;
    let html = "";
    try {
      html = renderHtml(ctx);
    } catch (error) {
      ctx.problems.push(`畫不出來：${error.message}`);
    }
    // 自創生物的文字照原文，大括號是玩家打的。
    if (!ctx.user && /\{[^{}]*\}/.test(html.replace(/<[^>]*>/g, ""))) ctx.problems.push("資料卡留有沒代入的 {…}");
    if (/undefined|NaN|\[object /.test(html)) ctx.problems.push("資料卡出現 undefined、NaN 或 [object …]");
    // 介紹是獨立的純文字，保留原本的換行、標點與大括號。
    const intro = typeof creature.intro === "string" ? creature.intro.trim() : "";
    const introHtml = intro && html ? `<p class="bestiary-card__intro">${escapeHtml(intro)}</p>` : "";
    return { html: introHtml + spaceFeet(html), problems: [...new Set(ctx.problems)] };
  }

  // ── 跑團用的數值（德魯伊荒野形態）：資料卡文字（name、size_type、ac、hp、speed、ability、savingThrows、senses、traits、attacks）加上
  // cr、abilities、saves、skills（技能名 → 加值）、speeds（中文速度名 → 呎）、senseList（[{ label, feet }]）、
  // actions（name、text（攻擊只有傷害以外的效果）、hit、attack{ kind, reach, range }、damage[{ type, typeId, expression, fixed }]、
  // conditional[{ name, expression, damage, replaces }]（damage 與 replaces 只有依條件改變的命中傷害才有）、id、mode、recovery、uses、save{ ability, dc }）、conditionalDamage（各動作的 conditional 攤平）、
  // traitList（特性 [{ name, text }]）與 key（生物 ID）。2026-11-30 前德魯伊讀的舊格式野獸資料也是這個形狀。 ──
  const plain = html => spaceFeet(String(html)).replace(/<br>/g, "\n").replace(/<[^>]*>/g, "").replace(/&emsp;/g, "　").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
  const RECOVERY = uses => !uses ? null : uses.recharge === 5 ? "recharge-5" : uses.recharge === 6 ? "recharge-6" : uses.recharge === 4 ? "recharge-4" : uses.perDay ? "daily" : uses.rest ? "long-rest" : null;

  function tabletopView(creature, shared) {
    const ctx = createContext(creature, shared);
    const baseCtx = ctx;
    // 說明分段（5e）：句子裡的 {dice:…} 換成 { dice, after }（骰式與「鈍擊傷害」），跑團把骰子畫成可按的骰子、不另放按鈕。
    const markCtx = { ...createContext(creature, shared), markDice: true };
    const textParts = entry => {
      const marked = extraText(entry, markCtx);
      if (!marked.includes("")) return null;
      return marked.split("").map((part, index) => index % 2 ? { dice: part.split("")[0], after: part.split("")[1] || "" } : { text: part })
        .filter(part => part.dice || part.text);
    };
    const damage = item => ({ type: `${damageLabel(ctx, item.type)}傷害`, typeId: item.type, expression: item.dice || "", fixed: item.dice ? averageOf(item.dice) : item.fixed });
    // 句子裡的 {dice:骰式 類型} 記號（衝鋒的額外或替代傷害、吞下的持續傷害這類寫成文字的骰子）：攻擊條目的 text／hitText 當成條件傷害，
    // 其他條目的 text 當成傷害按鈕。自創生物的文字是純文字，沒有記號。
    const textDice = list => list.filter(text => typeof text === "string" && !ctx.user)
      .flatMap(text => [...text.matchAll(/\{dice:(\S+) ([a-z]+)\}/g)].map(match => ({ dice: match[1], type: match[2] })));
    const conditional = entry => [
      ...(entry.hitAlt || []).flatMap(alt => alt.damage.map(item => ({ name: HIT_ALT_LABEL[alt.when] || alt.when, expression: item.dice || String(item.fixed),
        damage: damage(item), ...(alt.mode === "instead" ? { replaces: true } : {}) }))),
      ...(entry.attack ? textDice([entry.text, entry.hitText]).map(item => ({ name: TEXT_DICE_LABEL, expression: item.dice, inText: true })) : [])
    ];
    const damageOf = entry => {
      const list = [...(entry.hit || entry.save?.failure || []).map(damage), ...(entry.attack ? [] : textDice([entry.text]).map(item => ({ ...damage(item), inText: true })))];
      return list.length ? list : null;
    };
    // 跑團按鈕的說明：攻擊只留傷害以外的效果（狀態、未命中、接在後面的句子），其他條目是整段。
    const extraText = (entry, ctx = baseCtx) => {
      if (!entry.attack) return plain(entryBody(ctx, entry));
      const rest = { ...entry, attack: undefined, hit: undefined, hitAlt: undefined, hitText: undefined, onHit: undefined, text: undefined, miss: undefined, hitOrMiss: undefined };
      const hasRest = ["lead", "std", "save", "cast", "oncePerTurn"].some(key => rest[key]);
      return plain([
        entry.onHit?.length ? `${conditionEffects(ctx, entry.onHit)}。` : "",
        entry.hitText ? `${textOf(ctx, entry.hitText)}。` : "",
        entry.text ? textOf(ctx, entry.text) : "",
        entry.miss ? `未命中：${textOf(ctx, entry.miss)}` : "",
        entry.hitOrMiss ? `命中或未命中：${textOf(ctx, entry.hitOrMiss)}` : "",
        hasRest ? entryBody(ctx, rest) : ""
      ].join(""));
    };
    const sections = [...SECTIONS.slice(1).flatMap(([key]) => (creature[key] || []).map(entry => ({ entry, mode: MODE[key] }))),
      ...(creature.legendary?.actions || []).map(entry => ({ entry, mode: "legendary" }))];
    const actionEntry = ({ entry, mode }) => {
      const text = extraText(entry);
      const parts = text ? textParts(entry) : null;
      return {
        name: entry.name,
        ...(text ? { text } : {}),
        ...(parts ? { textParts: parts } : {}),
        ...(entry.attack ? { hit: entry.attack.bonus, attack: { kind: ATTACK[entry.attack.kind], ...(entry.attack.reach ? { reach: entry.attack.reach } : {}), ...(entry.attack.range ? { range: [...entry.attack.range] } : {}) } } : {}),
        ...(damageOf(entry) ? { damage: damageOf(entry) } : {}),
        ...(conditional(entry).length ? { conditional: conditional(entry) } : {}),
        id: entry.id,
        mode,
        ...(RECOVERY(entry.uses) ? { recovery: RECOVERY(entry.uses) } : {}),
        ...(entry.uses?.perDay ? { uses: entry.uses.perDay } : {}),
        ...(entry.save ? { save: { ability: ABILITY[entry.save.ability], dc: entry.save.dc } } : {})
      };
    };
    // 單一動作的內文也可能換行。保留和 actions 逐筆對應的完整文字供野獸卡排版。
    const attackDescriptions = sections.map(({ entry }) => `${entry.name}${plain(suffixText(ctx, entry))}：${plain(entryBody(ctx, entry))}`);
    const statLines = [
      ...(creature.traits || []).map(entry => `${entry.name}${plain(suffixText(ctx, entry))}：${plain(entryBody(ctx, entry))}`),
      ...[["抗性", defenseText(ctx, creature.damageResistances, creature.defenseNotes?.resistances, "damage")],
        ["易傷", defenseText(ctx, creature.damageVulnerabilities, creature.defenseNotes?.vulnerabilities, "damage")],
        ["免疫", [defenseText(ctx, creature.damageImmunities, "", "damage"), defenseText(ctx, creature.conditionImmunities, creature.defenseNotes?.immunities, "condition")].filter(Boolean).join("；")]]
        .filter(([, text]) => text).map(([title, text]) => `${title}：${plain(text)}`),
      `語言：${plain(languageText(ctx))}`,
      ...(creature.gear?.length ? [`裝備：${creature.gear.map(item => typeof item === "string" ? item : `${item.name}${item.count ? `（${item.count}）` : ""}`).join("、")}`] : [])
    ];
    const speeds = Object.fromEntries(Object.keys(SPEED_NAME).filter(mode => creature.speed?.[mode] !== undefined).map(mode => [SPEED_NAME[mode], creature.speed[mode]]));
    return {
      name: `${creature.name} (${creature.nameEn || ""}) CR:${creature.cr}`,
      size_type: plain(typeLine(ctx)).replace(/，[^，]*$/, ""),
      ac: creature.ac,
      hp: creature.hp.dice ? `${creature.hp.average} (${creature.hp.dice})` : String(creature.hp.average),
      hpAverage: creature.hp.average,
      passivePerception: creature.passivePerception,
      speed: plain(speedText(ctx)).replace(/，/g, "、"),
      ability: Object.keys(ABILITY).map(key => `${ABILITY_SHORT[key]}${creature.abilities[key]}(${signed(modifier(creature.abilities[key])).replace("−", "-")})`).join("、"),
      savingThrows: Object.entries(creature.saves || {}).map(([key, value]) => `${ABILITY[key]}${signed(value).replace("−", "-")}`).join("、") || "—",
      senses: plain(sensesText(ctx)).replace(/[，；]/g, "、"),
      traits: statLines.join("\n") || "—",
      attackDescriptions,
      attacks: attackDescriptions.join("\n"),
      cr: creature.cr,
      abilities: { ...creature.abilities },
      ...(creature.saves ? { saves: { ...creature.saves } } : {}),
      skills: { ...(creature.skills || {}) },
      speeds,
      senseList: Object.keys(SENSE).filter(sense => creature.senses?.[sense] !== undefined).map(sense => ({ label: SENSE[sense], feet: creature.senses[sense] })),
      actions: sections.map(actionEntry),
      traitActions: (creature.traits || []).map(entry => actionEntry({ entry, mode: "trait" })),
      legendaryUses: creature.legendary?.uses || 0,
      conditionalDamage: sections.flatMap(({ entry }) => conditional(entry)),
      traitList: (creature.traits || []).map(entry => ({ name: entry.name, text: plain(entryBody(ctx, entry)) })),
      key: creature.id
    };
  }

  // ── 清單與延遲載入 ──
  let rowsById = null;
  let rowsByName = null;
  function rows() {
    if (!rowsById) {
      const list = index().creatures || [];
      rowsById = new Map(list.map(row => [row.id, row]));
      // {生物名稱} 只認怪物資料清單裡的生物（法術召喚物不列在清單，也不認）。
      rowsByName = new Map(list.filter(row => !row.summon).map(row => [row.name, row.id]));
    }
    return rowsById;
  }
  // 自創生物（UserContent 掛上；內容庫的形狀已轉成資料卡的形狀）：清單列與完整資料都在這裡，不用等 load()。
  let userCreatures = new Map();
  let userRows = new Map();
  let userNames = new Map();
  const userRow = creature => ({ id: creature.id, name: creature.name, nameEn: creature.nameEn || "", size: creature.size, type: creature.type, tags: [],
    cr: creature.cr, alignment: creature.alignment, int: creature.abilities?.int, ...(creature.summon ? { summon: true } : {}), ...(creature.speed?.fly ? { fly: true } : {}),
    ...(creature.speed?.swim ? { swim: true } : {}), ...(creature.speed?.climb ? { climb: true } : {}), user: true });
  function setUserCreatures(list) {
    userCreatures = new Map();
    userRows = new Map();
    userNames = new Map();
    (Array.isArray(list) ? list : []).forEach(creature => {
      if (!creature || typeof creature.id !== "string" || userCreatures.has(creature.id) || rows().has(creature.id)) return;
      const copy = { ...creature, user: true };
      userCreatures.set(copy.id, copy);
      userRows.set(copy.id, userRow(copy));
      if (!userNames.has(copy.name)) userNames.set(copy.name, copy.id);
    });
  }
  const findRow = id => rows().get(id) || userRows.get(id) || null;
  // {生物名稱} 查表：怪物資料的中文名優先，再找自創生物。
  function findIdByName(name) {
    rows();
    return rowsByName.has(name) ? rowsByName.get(name) : userNames.get(name) || null;
  }

  // 法術可能只連結生物，本身沒有命中或豁免填空。施法來源和視窗都須檢查連結的數值。
  function linkedCastNames(text) {
    const names = new Set();
    for (const match of String(text || "").matchAll(NAME_TOKEN_PATTERN)) {
      const creature = userCreatures.get(findIdByName(match[1]));
      for (const name of creature?.castNames || []) names.add(name);
    }
    return [...names];
  }

  let loadPromise = null;
  function load() {
    if (data()) return Promise.resolve(data());
    loadPromise ||= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = index().dataFile || "bestiary-data.generated.js";
      script.onload = () => data() ? resolve(data()) : reject(new Error("怪物資料格式不符"));
      script.onerror = () => {
        script.remove();
        reject(new Error("怪物資料載入失敗"));
      };
      document.head.appendChild(script);
    }).catch(error => {
      loadPromise = null;
      throw error;
    });
    return loadPromise;
  }
  const getCreature = idOrCreature => {
    // 查閱摘要與卡片會傳入已取得的物件。切換到分享頁或更換包後，不再接受先前的私人資料。
    if (idOrCreature?.source === "mm" && privateCreature(idOrCreature.id) !== idOrCreature) return null;
    if (typeof idOrCreature !== "string") return idOrCreature || null;
    if (hasOwn(beasts()?.creatures, idOrCreature)) return beasts().creatures[idOrCreature];
    return hasOwn(data()?.creatures, idOrCreature) ? data().creatures[idOrCreature] : userCreatures.get(idOrCreature) || null;
  };
  // 私人包在本檔之後載入。獨立的索引跟著包切換，跑團清單的快取也據此失效。
  // 既有的 SRD 和自創生物優先，普通查詢、房規複製與相依分析都不會讀到私人包。
  let privateIndex = { byId: new Map(), byName: new Map(), revision: 0 };
  function privateRows() {
    const pack = privateData();
    if (privateIndex.pack !== pack) {
      const rows = (pack?.rows || []).filter(row => !row.summon && hasOwn(pack.creatures, row.id));
      privateIndex = { pack, revision: privateIndex.revision + 1,
        byId: new Map(rows.map(row => [row.id, { ...row, mm: true }])),
        byName: new Map(rows.map(row => [row.name, row.id])) };
    }
    return privateIndex;
  }
  function privateCreature(id) {
    const creatures = privateData()?.creatures;
    return typeof id === "string" && hasOwn(creatures, id) && !findRow(id) ? creatures[id] : null;
  }
  const getWithPrivate = id => typeof id === "string" ? getCreature(id) || privateCreature(id) : null;
  function listRows({ includeUser = true, includeSummons = false } = {}, includePrivate = false) {
    const extra = includePrivate ? [...privateRows().byId.values()].filter(row => !findRow(row.id)) : [];
    return [...(index().creatures || []).filter(row => includeSummons || !row.summon),
      ...extra, ...(includeUser ? userRows.values() : [])].map(row => ({ ...row }));
  }
  // 只在查閱用的副本加分類。介紹中的全形空格區分標頭和內文，位面括號裡也可能有頓號。
  function listForBrowse() {
    const list = listRows({}, true);
    if (globalScope.SHARE_MODE === true) return list;
    const descriptions = globalScope.privateBestiaryDescriptions;
    const extra = privateData()?.browse?.habitats;
    if (!descriptions && !extra) return list;
    const tags = text => text.split("、").map(tag => tag.trim()).filter(Boolean);
    for (const row of list) {
      if (row.user) continue;
      const intro = descriptions?.[row.id] || "";
      const habitat = intro.match(/^棲地　(.+)$/mu)?.[1] || "";
      const treasure = intro.match(/^寶藏　(.+)$/mu)?.[1] || "";
      const supplement = extra?.[row.id] || [];
      if (!habitat && !treasure && !supplement.length) continue;
      const main = tags(habitat.replace(/（[^）]*）/gu, ""));
      const additions = supplement.filter(tag => !main.includes(tag));
      row.habitats = [...new Set([...main, ...additions])];
      // 篩選列只列大類，關鍵字和摘要保留個別位面名。
      row.habitatText = [habitat, ...additions].filter(Boolean).join("、");
      row.treasures = treasure ? tags(treasure) : ["未標示"];
      if (additions.length) {
        row.habitatNote = (habitat ? "附錄另列棲地" : "棲地") + "　" + additions.join("、")
          + (treasure ? "" : "\n寶藏　未標示");
      }
    }
    return list;
  }

  // 法術內文已有連結的形態。查閱分類與法術按鈕共用 ID，名稱只從已載入的索引取得。
  const spellForms = new Map([
    ["summon-dragon", ["draconic_spirit"]],
    ["find-steed", ["otherworldly_steed"]],
    ["phantom-steed", ["riding_horse"]],
    ["find-familiar", ["bat", "cat", "frog", "hawk", "lizard", "octopus", "owl", "rat", "raven", "spider", "weasel"]]
  ]);
  function getSpellReferences(spellId) {
    const byId = rows();
    return (spellForms.get(spellId) || []).filter(id => byId.has(id)).map(id => [byId.get(id).name, id]);
  }

  // 查閱的是各種用途，不用目前角色的等級篩選，也不改怪物、荒野形態和變形的候選清單。
  function listPlayerCreatures(browseRows) {
    const share = globalScope.SHARE_MODE === true;
    const spells = globalScope.SpellCatalog;
    const list = browseRows && !share ? browseRows : listForBrowse();
    const cards = new Map([...list, ...index().creatures.filter(row => row.summon)].map(row => [row.id, row]));
    const entries = new Map();
    function add(id, category, source) {
      if (!cards.has(id)) return;
      if (!entries.has(id)) entries.set(id, { ...cards.get(id), categories: [], sources: [] });
      const entry = entries.get(id);
      if (!entry.categories.includes(category)) entry.categories.push(category);
      if (source) entry.sources.push({ category, ...source });
    }
    function spellSource(spellId) {
      const spell = spells?.getSpell?.(spellId) || spells?.getReferenceSpell?.(spellId);
      return { spellId, label: (share && spell?.publicNameZh) || spell?.nameZh || spellId };
    }
    function featureSource(classId, featureId) {
      const feature = globalScope.getClassRules?.(classId)?.features?.find(item => item.id === featureId);
      return feature && { label: feature.name, referenceId: `class-feature:${classId}:${featureId}` };
    }

    // 尋獲魔寵也允許其他 CR 0 野獸。鏈之魔契讀取實際掛載的附錄，包括只標中英名的私人補文。
    const familiar = spellSource("find-familiar");
    const wildCompanion = featureSource("druid", "druid-wild-companion");
    const chain = globalScope.getClassRules?.("warlock")?.appendix?.find(item => item.kind === "invocations")
      ?.parts?.find(part => part.id === "warlock-pact-of-the-chain");
    const special = new Set(Array.from((chain?.html || "").matchAll(/data-beast="([^"]+)"/gu), match => match[1]));
    for (const row of list) {
      const beast = globalScope.isDruidWildShapeCandidate(row, Infinity);
      if (beast) add(row.id, "beast");
      if ((beast && String(row.cr) === "0") || spellForms.get("find-familiar").includes(row.id)) {
        add(row.id, "familiar", familiar);
        if (wildCompanion) add(row.id, "familiar", wildCompanion);
      }
      if (special.has(row.id) || (row.mm && row.nameEn && chain?.html?.includes(`${row.name}（${row.nameEn}）`))) {
        add(row.id, "familiar", { label: chain.name, spellId: "find-familiar",
          referenceId: `class-appendix:warlock:invocations:${chain.id}` });
      }
      if (row.user && row.summon) add(row.id, "summon");
    }
    // 一般坐騎只取裝備章表列的動物。魅影駒另連回法術，供查閱速度等差異。
    for (const id of spellForms.get("phantom-steed")) add(id, "mount", spellSource("phantom-steed"));
    for (const id of spellForms.get("find-steed")) {
      add(id, "mount", spellSource("find-steed"));
      add(id, "mount", featureSource("paladin", "paladin-faithful-steed"));
    }
    for (const id of ["camel", "elephant", "draft_horse", "riding_horse", "mastiff", "mule", "pony", "warhorse"]) {
      add(id, "mount", { label: "坐騎與載具", referenceId: "gear:mounts-and-vehicles" });
    }
    for (const id of spellForms.get("summon-dragon")) add(id, "summon", spellSource("summon-dragon"));
    for (const id of ["skeleton", "zombie"]) add(id, "summon", spellSource("animate-dead"));
    for (const id of ["ghoul", "ghast", "wight", "mummy"]) add(id, "summon", spellSource("create-undead"));

    // 法術專用的資料保留法術 ID 與所有形態，沒有獨立資料卡時直接查閱法術原文。
    for (const spell of spells?.getAllSpells?.() || []) {
      const { spellId } = spell;
      if (spells.isUserSpell?.(spellId)) {
        // {名稱} 也可能只是在說明中提及一般生物，只為房規已標示的召喚物補上連結。
        const text = globalScope.UserContent?.getSpellRecord?.(spellId)?.description || spell.desc;
        const ids = new Set(Array.from(String(text || "").matchAll(NAME_TOKEN_PATTERN), match => findIdByName(match[1])));
        for (const id of ids) if (userRows.get(id)?.summon) add(id, "summon", spellSource(spellId));
        continue;
      }
      if (share && !spells.hasSrdText?.(spellId)) continue;
      const summon = spells.getCastMetadata?.(spellId)?.summon;
      if (!summon?.forms?.length && !["giant-insect", "animate-objects"].includes(spellId)) continue;
      entries.set(spellId, {
        id: spellId, name: summon?.name || (share && spell.publicNameZh) || spell.nameZh,
        nameEn: summon?.nameEn || (share && spell.publicNameEn) || spell.nameEn,
        summon: true, categories: ["summon"], sources: [{ category: "summon", ...spellSource(spellId) }],
        ...(summon ? { spellSummon: summon, type: summon.type, size: summon.size } : { spellOnly: true })
      });
    }
    // 只列明確指定的夥伴，角色不必已選該職業。未掛載的來源不建立空卡。
    for (const owner of globalScope.UserContent?.getClasses?.() || []) {
      for (const feature of owner.features) if (feature.deployable?.kind === "companion") {
        add(feature.deployable.creatureId, "summon", { label: feature.name, referenceId: `class-feature:${owner.id}:${owner.id}-f${feature.n}` });
      }
    }
    const owner = !share && globalScope.TabletopRanger?.companionSubclass;
    const subclass = owner && globalScope.getClassRules?.("ranger")?.subclasses?.find(item => item.id === owner);
    const companion = subclass?.features?.[0];
    if (companion) entries.set(companion.id, {
      id: companion.id, name: companion.name, nameEn: companion.nameEn || "", summon: true,
      referenceOnly: `class-feature:ranger:${companion.id}`, categories: ["summon"],
      sources: [{ category: "summon", label: subclass.name, referenceId: `subclass:ranger:${owner}` }]
    });
    return [...entries.values()];
  }
  // 跑團數值依生物物件快取（德魯伊的規則一次重畫會讀很多次）；自創生物整份換掉時物件也換了，快取自然失效。
  const tabletopCache = new WeakMap();
  function cachedTabletopView(creature) {
    if (!creature || creature.summon) return null;
    if (!tabletopCache.has(creature)) tabletopCache.set(creature, tabletopView(creature));
    return tabletopCache.get(creature);
  }

  globalScope.BestiaryCatalog = Object.freeze({
    // 清單（同步，不用等 load）：[{ id, name, nameEn, size, type, tags, cr, alignment, int, swarm, fly, swim }]，依 CR、中文名排序；
    // 自創生物接在最後（多 user: true）。{ includeUser: false } 只列怪物資料。法術召喚物（summon: true，例如「召來坐騎」的異界坐騎）
    // 不列在清單與搜尋（不是怪物章的生物），{ includeSummons: true } 才列；get()、renderCard()、getRow() 照樣認得。
    list: options => listRows(options),
    listForBrowse,
    listPlayerCreatures,
    getSpellReferences,
    getBrowseNotes: () => privateData()?.browse?.notes || [],
    getForBrowse: getWithPrivate,
    // 跑團才顯式採用這組查詢。沒有包或在分享頁時，結果與一般查詢相同。
    listForTabletop: options => listRows(options, true),
    getRowForTabletop(id) {
      const row = findRow(id) || privateRows().byId.get(id);
      return row ? { ...row } : null;
    },
    getForTabletop: getWithPrivate,
    getTabletopViewForPlay: id => cachedTabletopView(getWithPrivate(id)),
    getTabletopRevision: () => privateRows().revision,
    findByNameForTabletop(name) {
      const existing = findIdByName(name);
      if (existing) return existing;
      const id = privateRows().byName.get(name);
      return id && !findRow(id) ? id : null;
    },
    // 僅辨認可保留的引用格式（含暫缺的包），是否可用仍須查詢清單或資料卡。
    isMMId: id => typeof id === "string" && /^mm_[a-z0-9][a-z0-9_]{0,96}$/u.test(id),
    // 只有自創生物的清單列（德魯伊荒野形態每次重畫都讀，不複製整份怪物資料）。
    listUser: () => [...userRows.values()].map(row => ({ ...row })),
    has: id => rows().has(id) || userRows.has(id),
    // 一隻的清單列（含法術召喚物與自創生物）；沒有時 null。
    getRow: id => { const row = findRow(id); return row ? { ...row } : null; },
    isUser: id => userRows.has(id),
    // 中文名 → id（{生物名稱} 查表；只認中文名，怪物資料優先、再找自創生物）；找不到時 null。
    findByName: name => findIdByName(name),
    linkedCastNames,
    // 自創生物（UserContent 掛上，整份換）：[資料卡形狀的生物]；ID 和怪物資料相同的略過。
    setUserCreatures,
    // 完整資料：野獸與自創生物一直都有，其他怪物資料要 load() 完成後才有；還沒載入或沒有這隻時 null。
    get: id => getCreature(id),
    isLoaded: () => Boolean(data()),
    load,
    // SRD 版資料卡的 HTML（不含標題列；樣式沿用野獸 SRD 版的 monster-srd__*、spell-srd-*）。參數可以是 id 或生物物件（5c 自訂生物）；
    // 資料還沒載入（野獸不用等）或沒有這隻時 null。
    renderCard(idOrCreature, values = null, options = {}) {
      let creature = getCreature(idOrCreature);
      // 本次施法的選擇只套用於這張卡。從圖鑑或術文查閱時保留所有類型和能力。
      if (creature?.summon && Array.isArray(creature.type) && creature.type.includes(values?.summonForm)) {
        creature = { ...creature, type: values.summonForm };
        for (const [key] of SECTIONS) {
          if (creature[key]) creature[key] = creature[key].filter(entry => !entry.onlyType || entry.onlyType === creature.type);
        }
      }
      return creature ? checkCreature(creature, null, values, options).html : null;
    },
    // 跑團用的數值（德魯伊荒野形態讀這裡）；野獸與自創生物一直都有，其他怪物資料要 load() 完成後才有，沒有這隻時 null。
    // 同一隻回傳同一個物件（快取），呼叫端不可以改它。
    // 法術召喚物（數值隨法術環階變化）沒有跑團數值，回傳 null。
    getTabletopView: idOrCreature => cachedTabletopView(getCreature(idOrCreature)),
    checkCreature,
    // 一條條目的 HTML（M3 翻譯工具的待翻清單用來附上產生的前半句；自創生物編輯視窗收合的條目）；沒有這個條目時 null。
    renderEntry(creature, entryId, values = null) {
      const ctx = createContext(creature, null, values);
      return ctx.entries.has(entryId) ? spaceFeet(entryHtml(ctx, ctx.entries.get(entryId))) : null;
    },
    xpOf,
    proficiencyBonus,
    averageOf,
    TOKEN_PATTERN,
    labels: Object.freeze({ SIZE, TYPE, ALIGNMENT, SPEED: SPEED_NAME, SENSE, ABILITY, ATTACK, XP_BY_CR })
  });
})(typeof window !== "undefined" ? window : globalThis);
