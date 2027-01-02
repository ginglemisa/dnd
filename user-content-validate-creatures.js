"use strict";

// 驗證自創生物的數值、資料卡條目與名稱。
const createUserValidateCreatures = ({
  globalScope,
  session,
  format: { isPlainObject },
  kinds: {
    EXTRA_LIMIT, ABILITIES, ABILITY_LABELS, CONTROL_CHARS, CREATURE_LIMITS, CREATURE_ID_PATTERN,
    CREATURE_ENTRY_ID_PATTERN, isUserCreatureId
  },
  common: { nameBase, TEXT_CONTROL_CHARS, cleanText, takeExtras, isInt, keyList, onlyKeys, invalidField, invalidWorkId },
  grants: { normalizeWorkFields },
  templates: { nameInfo, castingContext, canonicalName, parseCreatureFormula, parseCreatureDice, resolveDiceTemplate }
}) => {
  const CREATURE_SECTIONS = Object.freeze({ traits: { label: "特性", max: 6, kinds: ["common", "text"] },
    actions: { label: "動作", max: 8, kinds: ["attack", "save", "multi", "common", "text"] },
    bonusActions: { label: "附贈動作", max: 4, kinds: ["attack", "save", "common", "text"] },
    reactions: { label: "反應動作", max: 4, kinds: ["trigger", "text"] },
    legendary: { label: "傳奇動作", max: 4, kinds: ["attack", "save", "common", "text"] } });
  const CREATURE_ENTRY_KINDS = Object.freeze({ attack: "攻擊", save: "豁免", multi: "多重攻擊", common: "常見能力", text: "文字", trigger: "觸發＋回應" });

  const CREATURE_KEYS = Object.freeze(["id", "name", "self", "nameEn", "intro", "size", "type", "alignment", "cr", "ac", "initiative", "hp", "speed", "abilities", "saves",
    "skills", "damageResistances", "damageVulnerabilities", "damageImmunities", "conditionImmunities", "senses", "passivePerception", "languages",
    "traits", "actions", "bonusActions", "reactions", "legendary", "lair", "entrySeq"]);
  const CREATURE_ENTRY_KEYS = Object.freeze(["id", "name", "uses", "attack", "hit", "onHit", "save", "multiattack", "std", "params", "text", "trigger", "response"]);
  // 每種條目可以有的欄位（其他認得的欄位出現就整份拒絕）。
  const CREATURE_KIND_KEYS = Object.freeze({ attack: ["attack", "hit", "onHit", "text"], save: ["save", "text"], multi: ["multiattack"], common: ["std", "params"],
    text: ["text"], trigger: ["trigger", "response"] });
  // 常見能力（怪物資料的共用句，內容檔叫 std）：集群（集群不開）與吸血鬼弱點（後面要接清單）不能選；其他都能選，名稱由怪物資料裡用到它的條目決定。
  const CREATURE_COMMON_EXCLUDED = Object.freeze(["swarm", "vampire-weakness"]);
  const CREATURE_COMMON_PATTERN = /^[a-z][a-z0-9-]{0,39}$/u;
  const CREATURE_SPEEDS = Object.freeze(["walk", "swim", "climb", "fly", "burrow"]);
  const CREATURE_SENSES = Object.freeze(["darkvision", "blindsight", "tremorsense", "truesight"]);
  const CREATURE_DICE_PATTERN = /^([1-9][0-9]?)d(4|6|8|10|12|20)(?:([+-])([0-9]{1,3}))?$/u;
  const CREATURE_DEFENSES = Object.freeze({ damageResistances: "抗性", damageVulnerabilities: "易傷", damageImmunities: "傷害免疫", conditionImmunities: "狀態免疫" });
  const MISSING_CREATURE_TEXT = "找不到的生物";

  const creatureLabels = () => globalScope.BestiaryCatalog?.labels || {};
  const bestiaryNames = () => globalScope.bestiaryLabels || { damage: {}, condition: {}, language: {} };

  const creatureDiceAverage = dice => {
    const match = CREATURE_DICE_PATTERN.exec(String(dice));
    return match ? Math.floor(Number(match[1]) * (Number(match[2]) + 1) / 2 + (match[3] === "-" ? -1 : 1) * Number(match[4] || 0)) : NaN;
  };

  // 編輯、匯入和施法後的數值共用上下限。施法環階或施法者尚未確定時保留原式。
  const numberRanges = {
    ac: [1, 30], hp: [1, 9999], bonus: [-10, 30], dc: [5, 30],
    damage: [0, 999], count: [1, CREATURE_LIMITS.multiCount], passive: [0, 40]
  };
  // 保留舊格式的除數、骰數、舊別名與缺值判斷。具名公式及自行指定取整方式的欄位使用共用解析。
  const usesFormula = text => typeof text === "string" && (UserFormulas.isExpression(text) || /(?:min|max|ceil|floor)\s*[(（]/u.test(text));
  function creatureFormula(text, work, kind, inputs, range) {
    const names = {};
    const values = {};
    for (const name of UserFormulas.dependencies(text, { work })) {
      if (!nameInfo(name, castingContext)) continue;
      names[name] = {};
      const value = inputs?.[canonicalName(name)];
      values[name] = name === "法術環階" && !(isInt(value, 0, 9)) ? null : value;
    }
    return UserFormulas.evaluate(text, { work, names, values, kind, withAverage: true, checkOnly: inputs === undefined,
      min: range?.[0], max: range?.[1] });
  }
  function resolveCreatureNumber(text, field, values, work) {
    if (!Object.hasOwn(numberRanges, field)) return null;
    if (usesFormula(text)) return creatureFormula(text, work, "number", values ?? null, numberRanges[field]).value ?? null;
    const { value } = parseCreatureFormula(text, values);
    return isInt(value, ...numberRanges[field]) ? value : null;
  }

  function resolveCreatureDice(text, values, work) {
    if (usesFormula(text)) {
      const result = creatureFormula(text, work, "dice", values ?? null);
      return result.ok ? { ...result, expression: result.value } : result;
    }
    const parsed = parseCreatureDice(text);
    return parsed.ok ? resolveDiceTemplate(parsed.terms, values) : parsed;
  }

  function creatureNumberError(value, field, work) {
    const [min, max] = numberRanges[field];
    if (isInt(value, min, max)) return "";
    if (usesFormula(value)) return creatureFormula(value, work, "number", undefined, numberRanges[field]).error || "";
    if (typeof value !== "string" || !/[{｛]/u.test(value)) return `請填 ${min}～${max} 的整數或含變數的公式。`;
    const parsed = parseCreatureFormula(value);
    return parsed.ok ? "" : parsed.error;
  }

  function creatureDiceError(dice, minimum, work) {
    if (typeof dice !== "string" || CONTROL_CHARS.test(dice)) return "骰式請填一行文字。";
    if (usesFormula(dice)) return creatureFormula(dice, work, "dice").error || "";
    if (/[{｛]/u.test(dice)) {
      const parsed = parseCreatureDice(dice);
      return parsed.ok ? "" : parsed.error;
    }
    if (!CREATURE_DICE_PATTERN.test(dice)) return "請填骰式，例如 1d8+3 或 1d8+3+{法術環階}。";
    return creatureDiceAverage(dice) >= minimum ? "" : `骰式平均值至少要有 ${minimum}。`;
  }

  const isCreatureFeet = (value, min = 5, max = 300) => isInt(value, min, max) && value % 5 === 0;

  function cleanCreatureName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    const base = nameBase(name).trim();
    return name && base && base.length <= CREATURE_LIMITS.name && !CONTROL_CHARS.test(name) && !/[{}]/u.test(name) ? name : null;
  }
  // 純文字欄位（單行或多行）；長度 1～limit。counter：整隻的文字合計。
  function creatureText(value, limit, counter, { multiline = false } = {}) {
    if (typeof value !== "string") return null;
    const text = multiline ? cleanText(value, limit) : (value.trim() && value.trim().length <= limit && !CONTROL_CHARS.test(value.trim()) ? value.trim() : null);
    if (text === null) return null;
    counter.used += text.length;
    return text;
  }

  function normalizeCreatureUses(value) {
    if (!onlyKeys(value, ["recharge", "perDay", "rest"]) || Object.keys(value).length !== 1) return null;
    if (value.recharge !== undefined) return value.recharge === 5 || value.recharge === 6 ? { recharge: value.recharge } : null;
    if (value.perDay !== undefined) return isInt(value.perDay, 1, 3) ? { perDay: value.perDay } : null;
    return value.rest === "short" || value.rest === "long" ? { rest: value.rest } : null;
  }
  function normalizeCreatureDamage(list, work) {
    if (!Array.isArray(list) || list.length < 1 || list.length > CREATURE_LIMITS.damageParts) return null;
    const result = [];
    for (const item of list) {
      if (!onlyKeys(item, ["dice", "fixed", "type"]) || !Object.hasOwn(bestiaryNames().damage, item.type)
        || Object.hasOwn(item, "dice") === Object.hasOwn(item, "fixed")) return null;
      if (Object.hasOwn(item, "dice") ? creatureDiceError(item.dice, 0, work) : creatureNumberError(item.fixed, "damage", work)) return null;
      result.push({ ...item });
    }
    return result;
  }
  function normalizeCreatureCondition(list, keys, counter) {
    if (!Array.isArray(list) || list.length !== 1 || !onlyKeys(list[0], keys)) return null;
    const effect = list[0];
    if (!Object.hasOwn(bestiaryNames().condition, effect.condition)) return null;
    const result = { condition: effect.condition };
    if (effect.maxSize !== undefined) {
      if (!Object.hasOwn(creatureLabels().SIZE || {}, effect.maxSize)) return null;
      result.maxSize = effect.maxSize;
    }
    if (effect.escapeDc !== undefined) {
      if (effect.condition !== "grappled" || creatureNumberError(effect.escapeDc, "dc", counter.work)) return null;
      result.escapeDc = effect.escapeDc;
    }
    if (effect.until !== undefined) {
      const until = creatureText(effect.until, CREATURE_LIMITS.until, counter);
      if (until === null) return null;
      result.until = until;
    }
    return [result];
  }

  // 一條條目；kinds：這一區可以用的種類；counter：文字合計。回傳 { entry, kind } 或 null。
  function normalizeCreatureEntry(value, section, budget, counter) {
    if (!isPlainObject(value)) return null;
    const match = CREATURE_ENTRY_ID_PATTERN.exec(value.id);
    if (!match) return null;
    const extras = takeExtras(value, CREATURE_ENTRY_KEYS, budget);
    if (!extras) return null;
    const name = typeof value.name === "string" ? value.name.trim() : "";
    if (!name || name.length > CREATURE_LIMITS.entryName || CONTROL_CHARS.test(name)) return null;
    const kind = value.attack !== undefined ? "attack" : value.save !== undefined ? "save" : value.multiattack !== undefined ? "multi"
      : value.std !== undefined ? "common" : value.trigger !== undefined || value.response !== undefined ? "trigger" : "text";
    if (!CREATURE_SECTIONS[section].kinds.includes(kind)) return null;
    const known = CREATURE_ENTRY_KEYS.filter(key => !["id", "name", "uses"].includes(key));
    if (known.some(key => value[key] !== undefined && !CREATURE_KIND_KEYS[kind].includes(key))) return null;
    const entry = { id: value.id, name };
    if (value.uses !== undefined) {
      if (section === "legendary") return null;
      const uses = normalizeCreatureUses(value.uses);
      if (!uses) return null;
      entry.uses = uses;
    }
    if (kind === "attack") {
      const attack = value.attack;
      const table = creatureLabels().ATTACK || {};
      if (!onlyKeys(attack, ["kind", "bonus", "reach", "range"]) || !Object.hasOwn(table, attack.kind) || creatureNumberError(attack.bonus, "bonus", counter.work)) return null;
      const needsReach = attack.kind !== "ranged";
      const needsRange = attack.kind !== "melee";
      if (needsReach !== (attack.reach !== undefined) || needsRange !== (attack.range !== undefined)) return null;
      if (needsReach && !isCreatureFeet(attack.reach, 5, 100)) return null;
      // 射程：一個數字（「射程60呎」）或近／遠兩個（「射程80/320呎」）。
      if (needsRange && (!Array.isArray(attack.range) || attack.range.length < 1 || attack.range.length > 2 || !attack.range.every(feet => isCreatureFeet(feet, 5, 1000))
        || (attack.range.length === 2 && attack.range[0] >= attack.range[1]))) return null;
      entry.attack = { kind: attack.kind, bonus: attack.bonus, ...(needsReach ? { reach: attack.reach } : {}), ...(needsRange ? { range: [...attack.range] } : {}) };
      if (value.hit !== undefined) {
        const hit = normalizeCreatureDamage(value.hit, counter.work);
        if (!hit) return null;
        entry.hit = hit;
      }
      if (value.onHit !== undefined) {
        const onHit = normalizeCreatureCondition(value.onHit, ["condition", "maxSize", "escapeDc", "until"], counter);
        if (!onHit) return null;
        entry.onHit = onHit;
      }
      if (!entry.hit && !entry.onHit) return null;
    } else if (kind === "save") {
      const save = value.save;
      if (!onlyKeys(save, ["ability", "dc", "targetText", "failure", "onFail", "success"]) || !Object.hasOwn(ABILITY_LABELS, save.ability) || creatureNumberError(save.dc, "dc", counter.work)) return null;
      const targetText = creatureText(save.targetText, CREATURE_LIMITS.target, counter);
      if (targetText === null || (save.failure !== undefined && save.onFail !== undefined)) return null;
      entry.save = { ability: save.ability, dc: save.dc, targetText };
      if (save.failure !== undefined) {
        const failure = normalizeCreatureDamage(save.failure, counter.work);
        if (!failure) return null;
        entry.save.failure = failure;
      }
      if (save.onFail !== undefined) {
        const onFail = normalizeCreatureCondition(save.onFail, ["condition", "until"], counter);
        if (!onFail) return null;
        entry.save.onFail = onFail;
      }
      if (save.success !== undefined) {
        if (save.success !== "half" || !entry.save.failure) return null;
        entry.save.success = "half";
      }
    } else if (kind === "multi") {
      const list = value.multiattack;
      if (!Array.isArray(list) || list.length < 1 || list.length > CREATURE_LIMITS.multiParts) return null;
      if (!list.every(item => onlyKeys(item, ["ref", "count"]) && CREATURE_ENTRY_ID_PATTERN.test(item.ref) && !creatureNumberError(item.count, "count", counter.work))) return null;
      if (new Set(list.map(item => item.ref)).size !== list.length) return null;
      entry.multiattack = list.map(item => ({ ref: item.ref, count: item.count }));
    } else if (kind === "common") {
      if (typeof value.std !== "string" || !CREATURE_COMMON_PATTERN.test(value.std) || CREATURE_COMMON_EXCLUDED.includes(value.std)) return null;
      entry.std = value.std;
      if (value.params !== undefined) {
        if (!onlyKeys(value.params, ["attack"]) || !CREATURE_ENTRY_ID_PATTERN.test(value.params.attack)) return null;
        entry.params = { attack: value.params.attack };
      }
    } else if (kind === "trigger") {
      const trigger = creatureText(value.trigger, CREATURE_LIMITS.trigger, counter);
      const response = creatureText(value.response, CREATURE_LIMITS.response, counter, { multiline: true });
      if (trigger === null || response === null) return null;
      Object.assign(entry, { trigger, response });
    }
    if (value.text !== undefined) {
      const text = creatureText(value.text, kind === "text" ? CREATURE_LIMITS.text : CREATURE_LIMITS.note, counter, { multiline: true });
      if (text === null) return null;
      entry.text = text;
    } else if (kind === "text") return null;
    return { entry: { ...entry, ...extras }, kind, number: Number(match[1]) };
  }

  function normalizeLairBlock(value, counter) {
    if (!onlyKeys(value, ["list"]) || !Array.isArray(value.list) || value.list.length < 1 || value.list.length > CREATURE_LIMITS.lairItems) return null;
    const list = [];
    for (const item of value.list) {
      if (!onlyKeys(item, ["name", "text"])) return null;
      const name = typeof item.name === "string" ? item.name.trim() : "";
      if (!name || name.length > CREATURE_LIMITS.entryName || CONTROL_CHARS.test(name)) return null;
      const text = creatureText(item.text, CREATURE_LIMITS.lairItemText, counter, { multiline: true });
      if (text === null) return null;
      list.push({ name, text });
    }
    return { list };
  }

  /**
   * 一隻自訂生物：整理過的複本；不合格回傳 null（內容庫整份拒絕）。名稱不擋和怪物資料、數值填空同名（編輯視窗才擋；之後網站改譯名時舊資料照樣讀得進來，
   * 同名時 {名稱} 指到怪物資料）。不認得的欄位（任何一層）照其他作品原樣保存。
   */
  function normalizeCreature(value, budget = { left: EXTRA_LIMIT }) {
    if (!isPlainObject(value)) return null;
    if (!CREATURE_ID_PATTERN.test(value.id)) return invalidWorkId(budget, "user-creature-");
    const extras = normalizeWorkFields(value, CREATURE_KEYS, budget);
    if (!extras) return null;
    const labels = creatureLabels();
    const counter = { used: 0, work: value };
    const name = cleanCreatureName(value.name);
    if (!name) return invalidField(budget, "name", `請填寫生物名稱，最多 ${CREATURE_LIMITS.name} 字。`);
    const creature = { id: value.id, name };
    if (value.self !== undefined) {
      const self = typeof value.self === "string" ? value.self.trim() : "";
      if (!self || self.length > CREATURE_LIMITS.self || CONTROL_CHARS.test(self) || /[{}]/u.test(self)) return null;
      creature.self = self;
    }
    if (value.intro !== undefined) {
      if (typeof value.intro !== "string") return null;
      const intro = value.intro.replace(/\r\n?/gu, "\n");
      if (intro.length > CREATURE_LIMITS.intro || TEXT_CONTROL_CHARS.test(intro)) return null;
      if (intro.trim()) creature.intro = intro.trim();
    }
    if (!Object.hasOwn(labels.SIZE || {}, value.size)) return invalidField(budget, "size", "請核對生物的體型代碼。");
    if (!Object.hasOwn(labels.TYPE || {}, value.type)) return invalidField(budget, "type", "請核對生物的類型代碼。");
    if (!Object.hasOwn(labels.ALIGNMENT || {}, value.alignment)) return invalidField(budget, "alignment", "請核對生物的陣營代碼。");
    if (typeof value.cr !== "string" || (value.cr !== "none" && !Object.hasOwn(labels.XP_BY_CR || {}, value.cr))) return invalidField(budget, "cr", "請用字串填寫有效的挑戰等級，無 CR 時填「none」。");
    Object.assign(creature, { size: value.size, type: value.type, alignment: value.alignment, cr: value.cr });
    const acError = creatureNumberError(value.ac, "ac", value);
    if (acError) return invalidField(budget, "ac", acError);
    if (value.initiative !== "shared" && !isInt(value.initiative, -10, 20)) return null;
    if (!onlyKeys(value.hp, ["dice", "value"]) || Object.keys(value.hp).length !== 1) return invalidField(budget, "hp", "HP 請擇一填寫 dice 或 value。");
    const hpError = Object.hasOwn(value.hp, "dice") ? creatureDiceError(value.hp.dice, 1, value) : creatureNumberError(value.hp.value, "hp", value);
    if (hpError) return invalidField(budget, "hp", "請檢查生命值、骰式或公式。");
    Object.assign(creature, { ac: value.ac, initiative: value.initiative, hp: { ...value.hp } });
    const speed = value.speed;
    if (!onlyKeys(speed, [...CREATURE_SPEEDS, "hover"]) || !isCreatureFeet(speed.walk, 0)) return null;
    creature.speed = {};
    for (const mode of CREATURE_SPEEDS) {
      if (speed[mode] === undefined) continue;
      if (mode !== "walk" && !isCreatureFeet(speed[mode])) return null;
      creature.speed[mode] = speed[mode];
    }
    if (speed.hover !== undefined) {
      if (speed.hover !== true || speed.fly === undefined) return null;
      creature.speed.hover = true;
    }
    if (!onlyKeys(value.abilities, ABILITIES.map(([id]) => id)) || !ABILITIES.every(([id]) => isInt(value.abilities[id], 1, 30))) return null;
    creature.abilities = Object.fromEntries(ABILITIES.map(([id]) => [id, value.abilities[id]]));
    if (value.saves !== undefined) {
      if (!onlyKeys(value.saves, ABILITIES.map(([id]) => id)) || !Object.keys(value.saves).length || Object.values(value.saves).some(bonus => creatureNumberError(bonus, "bonus", value))) return null;
      creature.saves = Object.fromEntries(ABILITIES.filter(([id]) => value.saves[id] !== undefined).map(([id]) => [id, value.saves[id]]));
    }
    if (value.skills !== undefined) {
      const skills = value.skills;
      const known = globalScope.CharacterSkillAbilities || {};
      if (!Array.isArray(skills) || skills.length < 1 || skills.length > CREATURE_LIMITS.skills
        || !skills.every(item => onlyKeys(item, ["skill", "bonus"]) && Object.hasOwn(known, item.skill) && !creatureNumberError(item.bonus, "bonus", value))
        || new Set(skills.map(item => item.skill)).size !== skills.length) return null;
      creature.skills = skills.map(item => ({ skill: item.skill, bonus: item.bonus }));
    }
    for (const key of Object.keys(CREATURE_DEFENSES)) {
      if (value[key] === undefined) continue;
      const list = keyList(value[key], key === "conditionImmunities" ? bestiaryNames().condition : bestiaryNames().damage, 30);
      if (!list) return null;
      creature[key] = list;
    }
    if (value.senses !== undefined) {
      if (!onlyKeys(value.senses, CREATURE_SENSES) || !Object.keys(value.senses).length || !Object.values(value.senses).every(feet => isCreatureFeet(feet))) return null;
      creature.senses = Object.fromEntries(CREATURE_SENSES.filter(sense => value.senses[sense] !== undefined).map(sense => [sense, value.senses[sense]]));
    }
    if (creatureNumberError(value.passivePerception, "passive", value)) return null;
    creature.passivePerception = value.passivePerception;
    if (value.languages !== undefined) {
      const languages = value.languages;
      if (!onlyKeys(languages, ["speaks", "understands", "telepathy"]) || !Object.keys(languages).length) return null;
      creature.languages = {};
      for (const key of ["speaks", "understands"]) {
        if (languages[key] === undefined) continue;
        const list = keyList(languages[key], bestiaryNames().language, CREATURE_LIMITS.languages);
        if (!list) return null;
        creature.languages[key] = list;
      }
      if (languages.telepathy !== undefined) {
        if (!isCreatureFeet(languages.telepathy, 5, 1000)) return null;
        creature.languages.telepathy = languages.telepathy;
      }
    }
    // 條目：編號在整隻裡唯一；多重攻擊與「撲擊」這類常見能力指到的是這隻的攻擊條目（多重攻擊只能指「動作」裡的）。
    const entryIds = new Set();
    const attackIds = new Set();
    const actionAttackIds = new Set();
    const references = [];
    let highest = 0;
    const takeEntries = (list, section) => {
      if (!Array.isArray(list) || list.length < 1 || list.length > CREATURE_SECTIONS[section].max) return null;
      const result = [];
      for (const item of list) {
        const normalized = normalizeCreatureEntry(item, section, budget, counter);
        if (!normalized || entryIds.has(normalized.entry.id)) return null;
        entryIds.add(normalized.entry.id);
        highest = Math.max(highest, normalized.number);
        if (normalized.kind === "attack") {
          attackIds.add(normalized.entry.id);
          if (section === "actions") actionAttackIds.add(normalized.entry.id);
        }
        if (normalized.kind === "multi") normalized.entry.multiattack.forEach(part => references.push({ id: part.ref, actionsOnly: true }));
        if (normalized.entry.params?.attack) references.push({ id: normalized.entry.params.attack, actionsOnly: false });
        result.push(normalized.entry);
      }
      return result;
    };
    for (const section of ["traits", "actions", "bonusActions", "reactions"]) {
      if (value[section] === undefined) continue;
      const list = takeEntries(value[section], section);
      if (!list) return null;
      creature[section] = list;
    }
    if (value.legendary !== undefined) {
      const legendary = value.legendary;
      if (!onlyKeys(legendary, ["uses", "lair", "actions"]) || !isInt(legendary.uses, 1, CREATURE_LIMITS.legendaryUses)) return null;
      if (legendary.lair !== undefined && !isInt(legendary.lair, 1, CREATURE_LIMITS.legendaryLair)) return null;
      const actions = takeEntries(legendary.actions, "legendary");
      if (!actions) return null;
      creature.legendary = { uses: legendary.uses, ...(legendary.lair !== undefined ? { lair: legendary.lair } : {}), actions };
    }
    if (references.some(reference => !(reference.actionsOnly ? actionAttackIds : attackIds).has(reference.id))) return null;
    if (value.lair !== undefined) {
      const lair = value.lair;
      if (!onlyKeys(lair, ["text", "actions", "effects"]) || !Object.keys(lair).length) return null;
      creature.lair = {};
      if (lair.text !== undefined) {
        const text = creatureText(lair.text, CREATURE_LIMITS.lairText, counter, { multiline: true });
        if (text === null) return null;
        creature.lair.text = text;
      }
      for (const key of ["actions", "effects"]) {
        if (lair[key] === undefined) continue;
        const block = normalizeLairBlock(lair[key], counter);
        if (!block) return null;
        creature.lair[key] = block;
      }
    }
    if (value.entrySeq !== undefined) {
      if (!isInt(value.entrySeq, highest, CREATURE_LIMITS.entrySeq)) return null;
      if (value.entrySeq > 0) creature.entrySeq = value.entrySeq;
    } else if (highest > 0) creature.entrySeq = highest;
    if (counter.used > CREATURE_LIMITS.total) return null;
    return { ...creature, ...extras };
  }

  // 整隻的文字合計（玩家打的說明、目標、持續到、觸發、回應與巢穴文字；名稱不算）。
  function creatureTextTotal(creature) {
    let used = 0;
    const add = text => { if (typeof text === "string") used += text.trim().length; };
    const entries = [...["traits", "actions", "bonusActions", "reactions"].flatMap(section => creature[section] || []), ...(creature.legendary?.actions || [])];
    entries.forEach(entry => {
      add(entry.text); add(entry.trigger); add(entry.response); add(entry.save?.targetText);
      (entry.onHit || []).forEach(effect => add(effect.until));
      (entry.save?.onFail || []).forEach(effect => add(effect.until));
    });
    add(creature.lair?.text);
    ["actions", "effects"].forEach(key => (creature.lair?.[key]?.list || []).forEach(item => add(item.text)));
    return used;
  }

  // 名稱不能用的理由（編輯視窗與「從 JSON 檔加入」改名用）；可以用時空字串。
  function creatureNameProblem(name, exceptId = "", library = session.state) {
    if (!cleanCreatureName(name)) return /[{}]/u.test(name) ? "名稱不能有大括號。" : `名稱請填 1～${CREATURE_LIMITS.name} 字。`;
    const srd = globalScope.BestiaryCatalog?.findByName?.(name);
    if (srd && !isUserCreatureId(srd)) return "和怪物資料的生物同名，請換一個名稱。";
    if ((library.creatures || []).some(item => item.id !== exceptId && item.name === name)) return "資料庫裡已有同名的自創生物，請換一個名稱。";
    if (nameInfo(name, castingContext) && !(library.creatures || []).some(item => item.id === exceptId && item.name === name)) {
      return `「${name}」是說明裡會換成數字的名稱，請換一個名稱。`;
    }
    return "";
  }

  return Object.freeze({
    CREATURE_SECTIONS, CREATURE_ENTRY_KINDS, CREATURE_KEYS, CREATURE_ENTRY_KEYS, CREATURE_COMMON_EXCLUDED,
    CREATURE_SPEEDS, CREATURE_SENSES, CREATURE_DICE_PATTERN, CREATURE_DEFENSES, MISSING_CREATURE_TEXT,
    creatureLabels, bestiaryNames, creatureDiceAverage, creatureNumberError, resolveCreatureNumber, resolveCreatureDice, creatureDiceError, usesFormula,
    isCreatureFeet, normalizeCreatureUses, normalizeCreature,
    creatureTextTotal, creatureNameProblem
  });
};
