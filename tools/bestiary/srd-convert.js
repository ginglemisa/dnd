// 怪物資料庫的 M3 翻譯工具（共用部分）：解析 SRD 5.2.1 英文怪物資料塊（monsters-A-Z.md、animals.md），轉成新格式的結構。
// 數字、攻擊、豁免、傷害、次數、施法、法術、狀態都填進欄位；要翻的中文欄位先放「TODO:<key>」，英文（已換成代入記號）另外列成待翻項目。
// 英文只在記憶體與 repo 外的工作資料夾（todo.js 的 --work），不寫進 repo 的任何檔案；不在 npm test、不進產物。
// 轉換是固定的：同一份英文每次轉出同樣的結構，verify.js 再轉一次就能逐欄核對 content/srd/bestiary 的內容檔。
"use strict";
const fs = require("fs");
const path = require("path");
const { loadConditionLabels, loadEquipmentData, loadLanguageOptions } = require("../content/site-sources");

const SRD_FILES = Object.freeze([["monsters-A-Z.md", 3], ["animals.md", 2]]);
const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
const TYPES = ["aberration", "beast", "celestial", "construct", "dragon", "elemental", "fey", "fiend", "giant", "humanoid", "monstrosity", "ooze", "plant", "undead"];
const DAMAGE = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
const ABILITIES = { STR: "str", DEX: "dex", CON: "con", INT: "int", WIS: "wis", CHA: "cha" };
const ABILITY_NAMES = { Strength: "str", Dexterity: "dex", Constitution: "con", Intelligence: "int", Wisdom: "wis", Charisma: "cha" };
// 網站技能名（character-rules.js 的 CharacterSkillAbilities）。
const SKILLS = {
  Athletics: "運動", Acrobatics: "體操", "Sleight of Hand": "巧手", Stealth: "隱匿", Arcana: "奧祕", History: "歷史", Investigation: "調查",
  Nature: "自然", Religion: "宗教", "Animal Handling": "馴獸", Insight: "洞悉", Medicine: "醫藥", Perception: "察覺", Survival: "求生",
  Deception: "欺瞞", Intimidation: "威嚇", Performance: "表演", Persuasion: "遊說"
};
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const SECTION_KEYS = Object.freeze({ Traits: "traits", Actions: "actions", "Bonus Actions": "bonusActions", Reactions: "reactions", "Legendary Actions": "legendary" });

const slug = name => name.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const kebab = name => name.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const minus = text => String(text).replace(/[−–]/g, "-");
const int = text => Number(minus(text).replace(/,/g, ""));
const diceOf = text => minus(text).replace(/\s+/g, "");
const averageOf = dice => {
  const match = String(dice).match(/^(\d+)d(\d+)(?:([+-])(\d+))?$/);
  return match ? Math.floor(Number(match[1]) * (Number(match[2]) + 1) / 2 + (match[3] === "-" ? -1 : 1) * Number(match[4] || 0)) : NaN;
};
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ── 解析英文 Markdown：一個資料塊 { name, group, file, line, typeLine, head, abilities, sections } ──
function parseSrd(dir) {
  const blocks = [];
  for (const [file, level] of SRD_FILES) {
    const source = path.join(dir, file);
    if (!fs.existsSync(source)) throw new Error(`找不到 SRD 英文檔 ${source}`);
    const lines = fs.readFileSync(source, "utf8").split(/\r?\n/);
    const nameMark = `${"#".repeat(level)} `, sectionMark = `${"#".repeat(level + 1)} `, groupMark = level === 3 ? "## " : null;
    let group = null, current = null, section = null;
    lines.forEach((raw, index) => {
      if (groupMark && raw.startsWith(groupMark)) { group = raw.slice(3).trim(); return; }
      if (raw.startsWith(nameMark)) {
        const name = raw.slice(nameMark.length).trim();
        current = { name, group: group || name, file, line: index + 1, headLines: [], table: [], sections: {} };
        blocks.push(current);
        section = "head";
        return;
      }
      if (!current) return;
      if (raw.startsWith(sectionMark)) { section = raw.slice(sectionMark.length).trim(); current.sections[section] = []; return; }
      if (section === "head") {
        const cell = raw.match(/<td>(.*?)<\/td>/);
        if (cell) current.table.push(cell[1]);
        else if (raw.trim() && !raw.trim().startsWith("<")) current.headLines.push(raw.trim());
      } else if (section && raw.trim() && raw.trim() !== "<hr>") current.sections[section].push(raw);
    });
  }
  return blocks.map(block => {
    const joined = block.headLines.join("\n").replace(/<br>/g, "\n");
    const head = {};
    for (const match of joined.matchAll(/\*\*(AC|Initiative|HP|Speed|Skills|Resistances|Vulnerabilities|Immunities|Gear|Senses|Languages|CR)\*\*\s*([^*\n]*)/g)) head[match[1]] = match[2].trim();
    const abilities = {};
    // 屬性表：<strong>STR</strong> 後面依序是值、調整值、豁免。少數資料塊的表格排版錯位（格子合併或多出標籤），照順序取數字。
    let label = null;
    for (const cell of block.table) {
      const strong = cell.match(/^<strong>([A-Z]{3})<\/strong>$/);
      if (strong) { label = strong[1]; abilities[label] = []; continue; }
      if (label) abilities[label].push(...(cell.match(/[+−-]?\d+/g) || []));
    }
    for (const [key, numbers] of Object.entries(abilities)) {
      // 值漏掉、只剩調整值與豁免時（Will-o'-Wisp 的力量），調整值 −5 只可能是 1。
      const list = numbers.length === 2 && minus(numbers[0]) === "-5" ? ["1", ...numbers] : numbers;
      abilities[key] = { score: list[0], mod: list[1], save: list[2] };
    }
    const sections = {};
    for (const [name, lines] of Object.entries(block.sections)) sections[name] = splitEntries(lines);
    return { name: block.name, group: block.group, file: block.file, line: block.line, typeLine: block.headLines.find(line => /^_.*_$/.test(line)), head, abilities, sections };
  });
}

function splitEntries(lines) {
  const entries = [];
  let intro = null;
  for (const raw of lines) {
    const line = raw.replace(/<br>\s*$/, "").trim();
    const match = line.match(/^\*\*_(.+?)\._\*\*\s*(.*)$/);
    if (match) entries.push({ name: match[1], text: match[2] });
    else if (!entries.length) intro = intro ? `${intro}\n${line}` : line;
    else entries[entries.length - 1].text += `\n${line.replace(/^&emsp;/, "")}`;
  }
  return { intro, entries };
}

// ── 轉換時用到的網站資料（法術、裝備、狀態、語言、舊 91 隻）──
function createContext({ spells, oldMonsters, blocks }) {
  const spellsByEn = new Map([...spells.values()].map(spell => [spell.nameEn.toLowerCase(), spell.id]));
  const gearByEn = new Map(Object.entries(loadEquipmentData().EQUIPMENT_ENGLISH_NAMES).map(([zh, en]) => [String(en).toLowerCase(), zh]));
  const conditions = Object.keys(loadConditionLabels());
  const { base, rare } = loadLanguageOptions();
  const creatureIds = new Map();
  for (const block of blocks) {
    const id = slug(block.name);
    creatureIds.set(block.name.toLowerCase(), id);
    creatureIds.set(`${block.name.toLowerCase()}s`, id);
    creatureIds.set(`${block.name.toLowerCase()}es`, id);
  }
  // 現有 91 隻的條目 ID（有些不是英文名 kebab，例如 ink、dash、escape）：舊檔 en 區塊的英文名 → 動作 ID，同 id 的生物沿用。
  const oldEntryIds = new Map();
  for (const old of (oldMonsters || new Map()).values()) {
    if (!old.en) continue;
    const map = new Map();
    for (const [mode, section] of [["action", "actions"], ["bonus", "bonusActions"], ["reaction", "reactions"]]) {
      const actions = old.actions.filter(action => (action.mode || "action") === mode);
      (old.en[section] || []).forEach((entry, index) => { if (actions[index]) map.set(entry.name.replace(/\s*\([^)]*\)$/, ""), actions[index].id); });
    }
    oldEntryIds.set(old.id, map);
  }
  return { spellsByEn, gearByEn, conditions, siteLanguages: new Set([...base, ...rare].map(option => option.value)), creatureIds, oldMonsters, oldEntryIds };
}

// ── 英文句換成代入記號（翻譯時把記號原樣放進中文句）──
// 只處理記號以外的部分；順序：法術（斜體）→ 傷害 → 生物（粗體）→ 狀態 → 主詞 → 這隻的其他條目名。
function mapOutside(text, fn) {
  return text.split(/(\{[^{}]*\})/).map((part, index) => index % 2 ? part : fn(part)).join("");
}
function tokenize(text, state) {
  const { ctx, creature, problems } = state;
  let out = String(text).replace(/\s*<br>\s*/g, "\n").replace(/&emsp;/g, "").replace(/−(?=\d)/g, "-").trim();
  out = out.replace(/_([^_]+)_(?: \(level (\d) version\))?/g, (whole, inner, level) => {
    const names = inner.split(/,\s*/);
    const ids = names.map(name => spellIdOf(ctx, name));
    if (ids.every(Boolean)) return ids.map((id, index) => `{spell:${id}${level && index === ids.length - 1 ? `@${level}` : ""}}`).join(", ");
    return whole;
  });
  out = out.replace(/(\d+) \((\d+d\d+(?:\s*[+−-]\s*\d+)?)\)\s+(\w+) damage/g, (whole, average, dice, type) => {
    const id = type.toLowerCase();
    if (!DAMAGE.includes(id)) return whole;
    if (averageOf(diceOf(dice)) !== Number(average)) problems.push(`傷害平均值不合：${whole}`);
    return `{dice:${diceOf(dice)} ${id}}`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, (whole, name) => {
    const id = ctx.creatureIds.get(name.toLowerCase());
    return id ? `{creature:${id}}` : whole;
  });
  out = mapOutside(out, part => part.replace(new RegExp(`\\b(${ctx.conditions.map(key => key[0].toUpperCase() + key.slice(1)).join("|")})\\b`, "g"), name => `{cond:${name.toLowerCase()}}`));
  if (creature.selfWord) out = mapOutside(out, part => part.replace(new RegExp(`\\b[Tt]he ${escapeRe(creature.selfWord)}\\b`, "g"), "{self}"));
  for (const [name, id] of state.entryNames) {
    out = mapOutside(out, part => part.replace(new RegExp(`(^|[^A-Za-z-])${escapeRe(name)}(?![A-Za-z-])`, "g"), (whole, before) => `${before}{entry:${id}}`));
  }
  return out;
}
// 法術英文名 → 網站法術 ID（容忍來源的連字號排版，例如 Long-strider）。
const spellIdOf = (ctx, name) => ctx.spellsByEn.get(name.toLowerCase()) || ctx.spellsByEn.get(name.toLowerCase().replace(/-/g, ""));
const tokensOf = text => (String(text).match(/\{[^{}]*\}/g) || []);

// 主詞：條目文字裡最常出現的「the <名稱裡的字>」（the dragon、the goblin、the spider）。
function selfWordOf(block) {
  const text = Object.values(block.sections).flatMap(section => section.entries.map(entry => entry.text)).join("\n");
  const words = block.name.toLowerCase().replace(/[^a-z' -]/g, " ").split(/[\s-]+/).filter(word => word.length > 2 && !["the", "of", "and"].includes(word));
  const candidates = [...new Set([...words, ...words.slice(1).map((word, index) => `${words[index]} ${word}`)])];
  let best = null, bestCount = 0;
  for (const word of candidates) {
    const count = (text.match(new RegExp(`\\b[Tt]he ${escapeRe(word)}\\b`, "g")) || []).length;
    if (count > bestCount || (count === bestCount && count > 0 && word.length > best.length)) { best = word; bestCount = count; }
  }
  return best || words[words.length - 1] || block.name.toLowerCase();
}

// ── 頭部 ──
function parseTypeLine(line, state) {
  const match = String(line || "").match(/^_(.+), ([A-Za-z ]+)_$/);
  if (!match) throw new Error(`類型行看不懂：${line}`);
  const sizeWords = SIZES.map(size => size[0].toUpperCase() + size.slice(1)).join("|");
  const left = match[1].match(new RegExp(`^((?:${sizeWords})(?: or (?:${sizeWords}))*) (?:Swarm of (${sizeWords}) (\\w+)|(\\w+))(?: \\(([^)]+)\\))?$`));
  if (!left) throw new Error(`類型行看不懂：${line}`);
  const sizes = left[1].split(" or ").map(size => size.toLowerCase());
  const typeWord = (left[3] || left[4]).toLowerCase().replace(/s$/, "");
  const type = TYPES.find(item => item === typeWord || `${item}s` === typeWord || item === `${typeWord}s`) || (typeWord === "undead" ? "undead" : null);
  if (!type) throw new Error(`生物類型看不懂：${line}`);
  const result = { size: sizes.length > 1 ? sizes : sizes[0], ...(left[2] ? { swarm: left[2].toLowerCase() } : {}), type };
  if (left[5]) result.tags = left[5].split(/,\s*/).map(tag => { const key = kebab(tag); state.labels.tags.set(key, tag); return key; });
  result.alignment = kebab(match[2]);
  return result;
}

function parseSpeed(text, state) {
  const speed = {};
  for (const part of text.split(/,\s*(?![^(]*\))/)) {
    const oneOf = part.match(/^(Burrow|Climb|Fly|Swim) or (Burrow|Climb|Fly|Swim) (\d+) ft\.(?: \(([^)]+)\))?$/);
    if (oneOf) {
      speed.oneOf = { modes: [oneOf[1].toLowerCase(), oneOf[2].toLowerCase()], feet: int(oneOf[3]), ...(oneOf[4] ? { note: state.todo("speed.oneOf.note", "note", oneOf[4]) } : {}) };
      continue;
    }
    const match = part.match(/^(?:(Burrow|Climb|Fly|Swim) )?(\d+) ft\.(?: \((hover|([a-z]+) form only)\))?$/);
    if (!match) { state.problems.push(`速度看不懂：${part}`); continue; }
    const mode = (match[1] || "walk").toLowerCase();
    if (match[4]) {
      const form = state.form(match[4]);
      (speed.forms ||= []).push({ mode, feet: int(match[2]), forms: [form] });
      continue;
    }
    speed[mode] = int(match[2]);
    if (match[3] === "hover") speed.hover = true;
  }
  return speed;
}

function parseDefenses(text, state, field) {
  const result = { damage: [], conditions: [], notes: [] };
  if (!text) return result;
  for (const token of text.split(/;\s*|,\s*(?![^(]*\))/)) {
    const key = token.toLowerCase();
    if (DAMAGE.includes(key)) result.damage.push(key);
    else if (state.ctx.conditions.includes(key)) result.conditions.push(key);
    else result.notes.push(token);
  }
  return result;
}

function parseLanguages(text, state) {
  if (!text || text === "None") return { none: true };
  const languages = {};
  const code = name => {
    const dialect = name.match(/^Primordial \((\w+)\)$/);
    const key = dialect ? `primordial-${dialect[1].toLowerCase()}` : kebab(name);
    if (!state.ctx.siteLanguages.has(key)) state.labels.languages.set(key, name);
    return key;
  };
  const list = part => part.replace(/\bPrimordial \(([^)]+)\)/g, (whole, inner) => inner.split(/,\s*/).map(name => `Primordial (${name})`).join(", "))
    .split(/,\s*(?:and\s+)?|\s+and\s+/).map(name => name.trim()).filter(Boolean);
  const notes = [];
  for (const part of text.split(/;\s*/)) {
    const telepathy = part.match(/^telepathy (\d+) ft\.$/i);
    if (telepathy) { languages.telepathy = int(telepathy[1]); continue; }
    const understands = part.match(/^[Uu]nderstands (.+?)(?: plus (\w+) other languages?)? but can['’]t speak(?: them)?$/);
    if (understands && !/commands|any language/.test(understands[1])) {
      languages.understands = list(understands[1]).map(code);
      if (understands[2]) languages.plusAny = NUMBER_WORDS[understands[2]];
      continue;
    }
    const plus = part.match(/^(.+?) plus (\w+) other languages?$/);
    if (plus && NUMBER_WORDS[plus[2]]) { languages.speaks = list(plus[1]).map(code); languages.plusAny = NUMBER_WORDS[plus[2]]; continue; }
    if (part === "All") { languages.all = true; continue; }
    const speakNote = part.match(/^(.+?) \(([^)]*can['’]t speak[^)]*)\)$/);
    if (speakNote) { languages.speaks = list(speakNote[1]).map(code); notes.push(speakNote[2]); continue; }
    if (/^[A-Z][A-Za-z'’ ,()]+$/.test(part) && !/[Uu]nderstands/.test(part)) { languages.speaks = [...(languages.speaks || []), ...list(part).map(code)]; continue; }
    notes.push(part);
  }
  if (notes.length) languages.note = state.todo("languages.note", "note", notes.join("; "));
  return languages;
}

// ── 條目 ──
const USE_PATTERNS = [
  [/^Recharge (\d)[–-]6$/, match => ({ uses: { recharge: Number(match[1]) } })],
  [/^Recharge 6$/, () => ({ uses: { recharge: 6 } })],
  [/^Recharge after a Short or Long Rest$/, () => ({ uses: { rest: "short" } })],
  [/^(\d+)\/Day( Each)?(?:, or (\d+)\/Day(?: Each)? in Lair)?$/, match => ({ uses: { perDay: Number(match[1]), ...(match[2] ? { each: true } : {}), ...(match[3] ? { lair: Number(match[3]) } : {}) } })]
];
function parseName(name, state, keyBase) {
  const match = name.match(/^(.+?) \(([^)]+)\)$/);
  if (!match) return { base: name };
  const result = { base: match[1] };
  for (const part of match[2].split(/;\s*/)) {
    const use = USE_PATTERNS.map(([pattern, build]) => [part.match(pattern), build]).find(([found]) => found);
    if (use) { Object.assign(result, use[1](use[0])); continue; }
    const forms = part.match(/^(.+) Form Only$/);
    if (forms) { result.forms = forms[1].split(/ or /).map(form => state.form(form)); continue; }
    result.requires = state.todo(`${keyBase}#requires`, "requires", part);
  }
  return result;
}

const DAMAGE_RE = /^(?:\{dice:(\S+) (\w+)\}|(\d+) (\w+) damage)/;
function takeDamageList(text) {
  const list = [];
  let rest = text;
  for (;;) {
    const match = rest.match(DAMAGE_RE);
    if (!match) break;
    list.push(match[1] ? { dice: match[1], type: match[2] } : { fixed: Number(match[3]), type: match[4].toLowerCase() });
    rest = rest.slice(match[0].length);
    const plus = rest.match(/^ plus (?=\{dice:|\d+ \w+ damage)/);
    if (!plus) break;
    rest = rest.slice(plus[0].length);
  }
  return { list, rest };
}

const ATTACK_RE = /^_?(Melee or _?Ranged|Melee|Ranged) Attack Roll:_ ([+-]\d+)(?: to hit)?(?: \(([^)]*)\))?,\s*(?:reach (\d+) (?:ft\.?|feet)(?: or range (\d+)(?:\/(\d+))? (?:ft\.?|feet))?|range (\d+)(?:\/(\d+))? (?:ft\.?|feet))\.?\s*/;
function parseAttack(entry, text, state, keyBase) {
  const match = text.match(ATTACK_RE);
  if (!match) return false;
  const kind = /Melee or/.test(match[1]) ? "melee-or-ranged" : match[1].toLowerCase();
  const reach = match[4] ? Number(match[4]) : undefined;
  const range = match[5] ? [Number(match[5]), ...(match[6] ? [Number(match[6])] : [])] : match[7] ? [Number(match[7]), ...(match[8] ? [Number(match[8])] : [])] : undefined;
  entry.attack = { kind, bonus: Number(match[2]), ...(reach !== undefined ? { reach } : {}), ...(range ? { range } : {}), ...(match[3] ? { advantage: state.todo(`${keyBase}#attack.advantage`, "advantage", match[3]) } : {}) };
  let rest = text.slice(match[0].length);
  const sections = rest.split(/(_Hit:_|_Miss:_|_Hit or Miss:_)\s*/);
  const after = [];
  if (sections[0].trim()) after.push(sections[0].trim());
  for (let i = 1; i < sections.length; i += 2) {
    const label = sections[i], body = sections[i + 1].trim();
    if (label === "_Miss:_") { entry.miss = state.todo(`${keyBase}#miss`, "text", body); continue; }
    if (label === "_Hit or Miss:_") { entry.hitOrMiss = state.todo(`${keyBase}#hitOrMiss`, "text", body); continue; }
    parseHit(entry, body, state, keyBase);
  }
  if (after.length) entry.text = state.todo(`${keyBase}#text`, "text", after.join(" "));
  return true;
}

function parseHit(entry, body, state, keyBase) {
  const { list, rest: afterDamage } = takeDamageList(body);
  let rest = afterDamage;
  if (list.length) entry.hit = list;
  // 「, plus 2 (1d4) Slashing damage if the attack roll had Advantage」「, or 3 (1d4 + 1) Poison damage if the swarm is Bloodied」「when used with two hands」。
  for (;;) {
    const alt = rest.match(/^,? (plus|or) (\{dice:\S+ \w+\}(?: plus \{dice:\S+ \w+\})*) (if the attack roll had Advantage|if \{self\} is Bloodied|if the target is Bloodied|when used with two hands)/);
    if (!alt || !list.length) break;
    const when = /Advantage/.test(alt[3]) ? "advantage" : /\{self\}/.test(alt[3]) ? "bloodied-self" : /target/.test(alt[3]) ? "bloodied-target" : "two-handed";
    (entry.hitAlt ||= []).push({ when, mode: alt[1] === "plus" ? "extra" : "instead", damage: takeDamageList(alt[2]).list });
    rest = rest.slice(alt[0].length);
  }
  rest = rest.trim();
  if (rest.startsWith(".")) rest = rest.slice(1).trim();
  else if (list.length && rest) {
    // 同一句接下去的部分（逗號、and）→ hitText
    const end = rest.indexOf(". ");
    const clause = (end < 0 ? rest.replace(/\.$/, "") : rest.slice(0, end)).replace(/^,\s*/, "").trim();
    entry.hitText = state.todo(`${keyBase}#hitText`, "text", clause);
    rest = end < 0 ? "" : rest.slice(end + 1).trim();
  }
  const onHit = [];
  for (;;) {
    const grapple = rest.match(/^If the target is a (\w+) or smaller creature, it has the \{cond:(\w+)\} condition(?: \(escape DC (\d+)\))?\.\s*/);
    const plain = rest.match(/^The target has the \{cond:(\w+)\} condition(?: until ([^.]+))?\.\s*/);
    if (grapple && SIZES.includes(grapple[1].toLowerCase())) {
      onHit.push({ condition: grapple[2], maxSize: grapple[1].toLowerCase(), ...(grapple[3] ? { escapeDc: Number(grapple[3]) } : {}) });
      rest = rest.slice(grapple[0].length);
    } else if (plain) {
      onHit.push({ condition: plain[1], ...(plain[2] ? { until: state.todo(`${keyBase}#onHit.${onHit.length}.until`, "until", plain[2]) } : {}) });
      rest = rest.slice(plain[0].length);
    } else break;
  }
  if (onHit.length) entry.onHit = onHit;
  if (!list.length && !onHit.length && !entry.hitText && rest) { entry.hitText = state.todo(`${keyBase}#hitText`, "text", rest.replace(/\.$/, "")); rest = ""; }
  if (rest.trim()) entry.text = state.todo(`${keyBase}#text`, "text", rest.trim());
}

const SAVE_RE = /_(?:Response—)?(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw:_ DC (\d+),?\s*/;
function parseSaveTarget(target, state, keyBase) {
  let match = target.match(/^each (creature|enemy) in an? (\d+)-foot (Cone|Cube|Emanation originating from \{self\})$/);
  if (match) return { area: { shape: match[3].startsWith("Emanation") ? "emanation" : match[3].toLowerCase(), size: Number(match[2]), ...(match[1] === "enemy" ? { who: "enemy" } : {}) } };
  match = target.match(/^each (creature|enemy) in an? (\d+)-foot-long, (\d+)-foot-wide Line$/);
  if (match) return { area: { shape: "line", size: Number(match[2]), width: Number(match[3]), ...(match[1] === "enemy" ? { who: "enemy" } : {}) } };
  match = target.match(/^each (creature|enemy) in an? (\d+)-foot-radius Sphere centered on a point (\{self\} can see )?within (\d+) feet(?: of \{self\})?$/);
  if (match) return { area: { shape: "sphere", size: Number(match[2]), within: Number(match[4]), ...(match[3] ? { see: true } : {}), ...(match[1] === "enemy" ? { who: "enemy" } : {}) } };
  match = target.match(/^one (?:(\w+) or smaller )?creature (\{self\} can see )?within (\d+) feet$/);
  if (match && (!match[1] || SIZES.includes(match[1].toLowerCase()))) return { target: { count: 1, ...(match[2] ? { see: true } : {}), within: Number(match[3]), ...(match[1] ? { maxSize: match[1].toLowerCase() } : {}) } };
  return { targetText: state.todo(`${keyBase}#save.targetText`, "text", target) };
}

function parseSave(entry, text, state, keyBase) {
  const match = text.match(SAVE_RE);
  if (!match) return false;
  const lead = text.slice(0, match.index).trim();
  if (lead && !/^_Trigger:_/.test(lead)) entry.lead = state.todo(`${keyBase}#lead`, "text", lead);
  let rest = text.slice(match.index + match[0].length);
  const targetEnd = rest.search(/\.\s*(?=_|$)/);
  const target = (targetEnd < 0 ? rest : rest.slice(0, targetEnd)).trim();
  rest = targetEnd < 0 ? "" : rest.slice(targetEnd + 1).trim();
  const save = { ability: ABILITY_NAMES[match[1]], dc: Number(match[2]), ...(target ? parseSaveTarget(target, state, keyBase) : {}) };
  const parts = rest.split(/(_Failure:_|_Success:_|_Failure or Success:_)\s*/);
  const extra = [];
  if (parts[0].trim()) extra.push(parts[0].trim());
  for (let i = 1; i < parts.length; i += 2) {
    let body = parts[i + 1].trim();
    // 「_First Failure:_」這類不認得的小標：從那裡開始整段放進 text。
    const unknown = body.search(/_[A-Z][A-Za-z ]+:_/);
    if (unknown >= 0) { extra.push(body.slice(unknown)); body = body.slice(0, unknown).trim(); }
    if (parts[i] === "_Failure:_") {
      const { list, rest: after } = takeDamageList(body);
      if (list.length) save.failure = list;
      let left = after.replace(/^[.,]\s*/, "").trim();
      const onFail = [];
      for (;;) {
        const plain = left.match(/^(?:and )?[Tt]he target has the \{cond:(\w+)\} condition(?: \(escape DC (\d+)\))?(?: until ([^.]+))?\.\s*/);
        if (!plain) break;
        onFail.push({ condition: plain[1], ...(plain[2] ? { escapeDc: Number(plain[2]) } : {}), ...(plain[3] ? { until: state.todo(`${keyBase}#save.onFail.${onFail.length}.until`, "until", plain[3]) } : {}) });
        left = left.slice(plain[0].length).trim();
      }
      if (onFail.length) save.onFail = onFail;
      if (left) save.failureText = state.todo(`${keyBase}#save.failureText`, "text", left.replace(/\.$/, ""));
    } else if (parts[i] === "_Success:_") {
      const half = body.match(/^Half damage(?: only)?\.?\s*(.*)$/);
      if (half && save.failure) {
        save.success = "half";
        if (half[1]) save.successText = state.todo(`${keyBase}#save.successText`, "text", half[1].replace(/\.$/, ""));
      } else if (body) save.successText = state.todo(`${keyBase}#save.successText`, "text", body.replace(/\.$/, ""));
    } else if (body) save.either = state.todo(`${keyBase}#save.either`, "text", body.replace(/\.$/, ""));
  }
  entry.save = save;
  if (extra.length) entry.text = state.todo(`${keyBase}#text`, "text", extra.join(" "));
  return true;
}

function parseSpellcasting(entry, text, state, keyBase) {
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  const head = lines[0].match(/^\{self\} casts one of the following spells, (?:requiring no ([\w, ]+?) components and )?using (\w+) as the spellcasting ability \(spell save DC (\d+)(?:, ([+-]\d+) to hit with spell attacks)?\)(.*?):$/);
  if (!head || head[5].trim()) return false;
  const components = head[1] ? head[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map(word => ({ Material: "M", Verbal: "V", Somatic: "S" })[word]) : [];
  if (components.some(item => !item)) return false;
  const lists = [];
  const extra = [];
  for (const line of lines.slice(1)) {
    const match = line.match(/^\*\*(At Will|(\d+)\/Day( Each)?):\*\*\s*(.*)$/);
    if (!match) { extra.push(line); continue; }
    const spells = [];
    for (const part of match[4].split(/,\s*(?![^(]*\))/)) {
      const spell = part.match(/^\{spell:([a-z0-9-]+)(?:@(\d))?\}(?: \(([^)]+)\))?$/);
      const plainId = !spell && spellIdOf(state.ctx, part.trim());
      if (plainId) { spells.push(plainId); continue; }
      if (!spell) { state.problems.push(`施法清單看不懂：${part}`); continue; }
      const note = spell[3] ? state.todo(`${keyBase}#spell.${spell[1]}.note`, "note", spell[3]) : null;
      spells.push(spell[2] || note ? { id: spell[1], ...(spell[2] ? { level: Number(spell[2]) } : {}), ...(note ? { note } : {}) } : spell[1]);
    }
    lists.push({ use: match[2] ? { perDay: Number(match[2]), ...(match[3] ? { each: true } : {}) } : "at-will", spells });
  }
  entry.spellcasting = { ability: ABILITY_NAMES[head[2]], dc: Number(head[3]), ...(head[4] ? { attack: Number(head[4]) } : {}), ...(components.length ? { noComponents: components } : {}), lists };
  if (extra.length) entry.text = state.todo(`${keyBase}#text`, "text", extra.join("\n"));
  return true;
}

function parseCast(entry, text) {
  const spellList = list => list.split(/,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).map(part => part.match(/^\{spell:([a-z0-9-]+)(?:@(\d))?\}$/));
  let match = text.match(/^\{self\} uses \{entry:spellcasting\} to cast (.+?)\.$/);
  if (match) {
    const spells = spellList(match[1]);
    if (spells.every(Boolean)) { entry.cast = { via: "spellcasting", spells: spells.map(spell => spell[2] ? { id: spell[1], level: Number(spell[2]) } : spell[1]) }; return true; }
  }
  match = text.match(/^\{self\} casts (.+?)( in response to the spell['’]s trigger)?, using the same spellcasting ability as \{entry:spellcasting\}\.$/);
  if (match) {
    const spells = spellList(match[1]);
    if (spells.every(Boolean)) {
      entry.cast = { via: "same-ability", spells: spells.map(spell => spell[2] ? { id: spell[1], level: Number(spell[2]) } : spell[1]), ...(/ or /.test(match[1]) ? { join: "or" } : {}), ...(match[2] ? { inResponse: true } : {}) };
      return true;
    }
  }
  return false;
}

function parseMultiattack(entry, text, state, keyBase) {
  const [first, ...more] = text.replace(/\.\s+/g, ".\u0001").split("\u0001");
  const entryId = name => {
    const token = name.match(/^\{entry:([a-z0-9-]+)\}$/);
    return token ? token[1] : null;
  };
  let parts = null;
  const any = first.match(/^\{self\} makes (\w+) attacks, using (.+) in any combination\.$/);
  if (any && NUMBER_WORDS[any[1]]) {
    const ids = any[2].split(/,\s*(?:or\s+)?|\s+or\s+/).map(entryId);
    if (ids.every(Boolean)) parts = [{ any: ids, count: NUMBER_WORDS[any[1]] }];
  }
  const fixed = first.match(/^\{self\} makes (.+)\.$/);
  if (!parts && fixed) {
    const items = fixed[1].split(/,\s*(?:and\s+)?|\s+and\s+/).map(item => item.match(/^(\w+) (\{entry:[a-z0-9-]+\}) attacks?$/));
    if (items.every(item => item && NUMBER_WORDS[item[1]] && entryId(item[2]))) parts = items.map(item => ({ ref: entryId(item[2]), count: NUMBER_WORDS[item[1]] }));
  }
  if (!parts) { entry.text = state.todo(`${keyBase}#text`, "text", text); return; }
  entry.multiattack = parts;
  if (more.length) entry.text = state.todo(`${keyBase}#text`, "text", more.join(" "));
}

function convertEntry(raw, section, state) {
  const keyBase = `${state.id}:${raw.id}`;
  const name = state.todo(`${keyBase}#name`, "entryName", raw.base);
  const { base, ...suffix } = parseName(raw.name, state, keyBase);
  void base;
  const entry = { id: raw.id, name, ...suffix };
  let text = tokenize(raw.text, state);
  const once = text.match(/\s*\{self\} can['’]t take this action again until the start of its next turn\.$/);
  if (once) { entry.oncePerTurn = true; text = text.slice(0, once.index).trim(); }
  if (base === "Multiattack") parseMultiattack(entry, text, state, keyBase);
  else if (base === "Spellcasting" && parseSpellcasting(entry, text, state, keyBase)) { /* 施法 */ }
  else if (parseAttack(entry, text, state, keyBase)) { /* 攻擊 */ }
  else if (section === "reactions" && /^_Trigger:_/.test(text)) {
    const trigger = text.match(/^_Trigger:_ (.+?)\.\s*(?=_Response)/s);
    const response = text.match(/_Response:_ ([\s\S]+)$/);
    if (trigger) entry.trigger = state.todo(`${keyBase}#trigger`, "trigger", trigger[1]);
    if (response) entry.response = state.todo(`${keyBase}#response`, "response", response[1]);
    else if (!trigger || !parseSave(entry, text.slice(text.indexOf("_Response")), state, keyBase)) entry.text = state.todo(`${keyBase}#text`, "text", text);
  } else if (parseSave(entry, text, state, keyBase)) { /* 豁免 */ }
  else if (parseCast(entry, text)) { /* 施法動作 */ }
  else if (text) entry.text = state.todo(`${keyBase}#text`, "text", text);
  if (!entry.text && !entry.attack && !entry.save && !entry.multiattack && !entry.spellcasting && !entry.cast && !entry.trigger && !entry.oncePerTurn) entry.text = state.todo(`${keyBase}#text`, "text", text || "(empty)");
  return entry;
}

// ── 一隻 ──
function convertBlock(block, ctx) {
  const id = slug(block.name);
  const items = [];
  const state = {
    ctx, id, problems: [], creature: { selfWord: selfWordOf(block) }, entryNames: new Map(), forms: new Map(),
    labels: { tags: new Map(), languages: new Map() },
    todo(key, kind, en) {
      const fullKey = key.includes("#") ? key : `${id}#${key}`;
      const text = String(en).trim();
      items.push({ key: fullKey, kind, en: text, tokens: tokensOf(text) });
      return `TODO:${fullKey}`;
    },
    form(name) {
      const key = kebab(name.replace(/ form$/i, ""));
      if (!state.forms.has(key)) state.forms.set(key, name.replace(/ form$/i, "").replace(/^\w/, char => char.toUpperCase()));
      return key;
    }
  };
  const head = block.head;
  const creature = { id, name: state.todo("name", "name", block.name), nameEn: block.name, self: state.todo("self", "self", `the ${state.creature.selfWord}`), source: "srd" };
  Object.assign(creature, parseTypeLine(block.typeLine, state));
  const cr = String(head.CR || "").match(/^(\S+) \((?:XP ([\d,]+)|([\d,]+) XP)(?:, or ([\d,]+) in lair)?; PB \+(\d+)\)$/);
  if (!cr) state.problems.push(`CR 看不懂：${head.CR}`);
  creature.cr = cr ? cr[1] : "0";
  if (cr && creature.cr === "0" && int(cr[2] || cr[3]) === 0) creature.xp = 0;
  if (cr?.[4]) creature.xpLair = int(cr[4]);
  creature.ac = int(head.AC);
  const initiative = String(head.Initiative || "").match(/^([+−-]\d+) \((\d+)\)$/);
  creature.initiative = initiative ? int(initiative[1]) : 0;
  const hp = String(head.HP || "").match(/^(\d+) \((\d+d\d+(?:\s*[+−-]\s*\d+)?)\)$/);
  creature.hp = hp ? { average: Number(hp[1]), dice: diceOf(hp[2]) } : { average: 0, dice: "1d4" };
  if (!hp || averageOf(creature.hp.dice) !== creature.hp.average) state.problems.push(`HP 看不懂或平均值不合：${head.HP}`);
  creature.speed = parseSpeed(head.Speed || "", state);
  creature.abilities = {};
  const saves = {};
  for (const [label, key] of Object.entries(ABILITIES)) {
    const cell = block.abilities[label];
    if (!cell) { state.problems.push(`缺少屬性 ${label}`); continue; }
    creature.abilities[key] = int(cell.score);
    if (int(cell.save) !== int(cell.mod)) saves[key] = int(cell.save);
    if (int(cell.mod) !== Math.floor((int(cell.score) - 10) / 2)) state.problems.push(`${label} 調整值不合：${cell.score} ${cell.mod}`);
  }
  if (Object.keys(saves).length) creature.saves = saves;
  if (head.Skills) {
    creature.skills = {};
    for (const part of head.Skills.split(/,\s*/)) {
      const match = part.match(/^([A-Za-z ]+) ([+−-]\d+)$/);
      if (match && SKILLS[match[1]]) creature.skills[SKILLS[match[1]]] = int(match[2]);
      else state.problems.push(`技能看不懂：${part}`);
    }
  }
  const resist = parseDefenses(head.Resistances, state), vuln = parseDefenses(head.Vulnerabilities, state), immune = parseDefenses(head.Immunities, state);
  if (resist.damage.length) creature.damageResistances = resist.damage;
  if (vuln.damage.length) creature.damageVulnerabilities = vuln.damage;
  if (immune.damage.length) creature.damageImmunities = immune.damage;
  if (immune.conditions.length) creature.conditionImmunities = immune.conditions;
  [...resist.conditions, ...vuln.conditions].forEach(key => resist.notes.push(key));
  const notes = {};
  if (resist.notes.length) notes.resistances = state.todo("defenseNotes.resistances", "note", tokenize(resist.notes.join(", "), state));
  if (vuln.notes.length) notes.vulnerabilities = state.todo("defenseNotes.vulnerabilities", "note", tokenize(vuln.notes.join(", "), state));
  if (immune.notes.length) notes.immunities = state.todo("defenseNotes.immunities", "note", tokenize(immune.notes.join(", "), state));
  if (Object.keys(notes).length) creature.defenseNotes = notes;
  if (head.Gear) {
    creature.gear = head.Gear.split(/,\s*(?![^(]*\))/).map(part => {
      const match = part.match(/^(.+?)(?: \((\d+)\))?$/);
      const name = match[1].toLowerCase();
      const zh = ctx.gearByEn.get(name) || ctx.gearByEn.get(name.replace(/es$/, "")) || ctx.gearByEn.get(name.replace(/s$/, ""));
      const label = zh || state.todo(`gear.${kebab(match[1])}`, "gear", match[1]);
      return match[2] ? { name: label, count: Number(match[2]) } : label;
    });
  }
  const senses = {}, senseNotes = {};
  let passive = 10;
  for (const part of String(head.Senses || "").split(/;\s*|,\s*(?![^(]*\))/)) {
    const match = part.match(/^(Blindsight|Darkvision|Tremorsense|Truesight) (\d+) ft\.(?: \(([^)]+)\))?$/);
    const passiveMatch = part.match(/^Passive Perception (\d+)$/);
    if (match) {
      const key = match[1].toLowerCase();
      senses[key] = int(match[2]);
      if (match[3]) senseNotes[key] = state.todo(`senseNotes.${key}`, "note", tokenize(match[3], state));
    } else if (passiveMatch) passive = int(passiveMatch[1]);
    else state.problems.push(`感官看不懂：${part}`);
  }
  if (Object.keys(senses).length) creature.senses = senses;
  if (Object.keys(senseNotes).length) creature.senseNotes = senseNotes;
  creature.passivePerception = passive;
  creature.languages = parseLanguages(head.Languages, state);

  // 條目 ID：有攻擊檢定的依序 attack-0…，多重攻擊 multi，其他英文名 kebab（重複時加 -2）。先定好 ID，條目互相引用時才換得成 {entry:id}。
  const raws = [];
  let attackIndex = 0;
  const used = new Set();
  for (const [title, section] of Object.entries(SECTION_KEYS)) {
    for (const raw of block.sections[title]?.entries || []) {
      const base = raw.name.replace(/\s*\([^)]*\)$/, "");
      const oldId = ctx.oldEntryIds?.get(id)?.get(base);
      let entryId = ATTACK_RE.test(minus(raw.text)) ? `attack-${attackIndex++}` : base === "Multiattack" ? "multi" : oldId && !/^attack-/.test(oldId) ? oldId : kebab(base);
      if (used.has(entryId)) entryId = `${entryId}-${section === "legendary" ? "legendary" : "2"}`;
      used.add(entryId);
      raws.push({ ...raw, id: entryId, base, section });
    }
  }
  for (const raw of [...raws].sort((a, b) => b.base.length - a.base.length)) if (!state.entryNames.has(raw.base)) state.entryNames.set(raw.base, raw.id);
  for (const raw of raws) {
    const entry = convertEntry(raw, raw.section, state);
    if (raw.section === "legendary") (creature.legendary ||= { uses: 0, actions: [] }).actions.push(entry);
    else (creature[raw.section] ||= []).push(entry);
  }
  if (creature.legendary) {
    const intro = block.sections["Legendary Actions"].intro || "";
    const match = intro.match(/Legendary Action Uses: (\d+)(?: \((\d+) in Lair\))?\./);
    if (!match) state.problems.push(`傳奇動作開頭看不懂：${intro}`);
    creature.legendary = { uses: match ? Number(match[1]) : 1, ...(match?.[2] ? { lair: Number(match[2]) } : {}), actions: creature.legendary.actions };
  }
  if (state.forms.size) {
    creature.forms = Object.fromEntries([...state.forms].map(([key, en]) => [key, state.todo(`forms.${key}`, "form", en)]));
  }
  // 欄位順序照內容檔的寫法（forms 放在 languages 後面）。
  const ordered = {};
  for (const key of ["id", "name", "nameEn", "self", "source", "size", "swarm", "type", "tags", "alignment", "cr", "xp", "xpLair", "ac", "initiative", "hp", "speed", "abilities", "saves", "skills",
    "damageResistances", "damageVulnerabilities", "damageImmunities", "conditionImmunities", "defenseNotes", "gear", "senses", "senseNotes", "passivePerception", "languages", "forms",
    "traits", "actions", "bonusActions", "reactions", "legendary"]) if (creature[key] !== undefined) ordered[key] = creature[key];
  return { id, draft: ordered, items, problems: state.problems, labels: state.labels, group: block.group, file: block.file };
}

// ── 共用句：名稱相同、換成記號後英文完全一樣的純文字條目（2 隻以上）→ std ──
// 指到這隻其他條目的「{entry:X} attack」換成參數 {attack}（顯示「撕裂攻擊」「咬擊」），集群的「a Tiny X」換成參數 {member}。
function extractShared(results, existing) {
  const groups = new Map();
  const isPlain = entry => entry.text && !["attack", "save", "multiattack", "spellcasting", "cast", "trigger", "lead", "std"].some(key => entry[key]);
  for (const result of results) {
    const itemsByKey = new Map(result.items.map(item => [item.key, item]));
    const entries = [...["traits", "actions", "bonusActions", "reactions"].flatMap(key => result.draft[key] || []), ...(result.draft.legendary?.actions || [])];
    for (const entry of entries.filter(isPlain)) {
      const textItem = itemsByKey.get(entry.text.slice(5));
      const nameItem = itemsByKey.get(entry.name.slice(5));
      if (!textItem || !nameItem) continue;
      const params = {};
      let template = textItem.en.replace(/\{entry:([a-z0-9-]+)\} attacks?/g, (whole, ref) => { params.attack = ref; return "{attack}"; });
      if (/^Swarm$/.test(nameItem.en)) template = template.replace(/large enough for an? (Tiny [a-z]+)/, (whole, member) => { params.member = member; return "large enough for a {member}"; });
      if (/\{entry:/.test(template)) continue;
      // 「, and it knows」和「, and the spider knows」中文一樣：分組時把子句開頭的 it 當成主詞。
      const groupKey = `${nameItem.en}\n${template.replace(/, and it /g, ", and {self} ")}`;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push({ result, entry, textItem, params, template, name: nameItem.en });
    }
  }
  const shared = new Map();
  for (const members of [...groups.values()].filter(list => list.length >= 2)) {
    const { name, template } = members[0];
    // 已有的共用句（_shared.yaml）沿用同一個 ID；不同寫法的同名條目加 -2、-3。
    const baseId = kebab(name);
    let id = baseId;
    for (let n = 2; shared.has(id); n += 1) id = `${baseId}-${n}`;
    const paramKinds = Object.fromEntries(Object.keys(members[0].params).map(param => [param, param === "attack" ? "attack" : "text"]));
    shared.set(id, { id, en: template, params: paramKinds, count: members.length, existing: Boolean(existing.sentences?.[id]) });
    for (const member of members) {
      const { result, entry, textItem, params } = member;
      delete entry.text;
      entry.std = id;
      result.items = result.items.filter(item => item !== textItem);
      if (Object.keys(params).length) {
        entry.params = Object.fromEntries(Object.entries(params).map(([param, value]) => [param, paramKinds[param] === "attack" ? value
          : (result.items.push({ key: `${entry.name.slice(5).replace(/#name$/, "")}#params.${param}`, kind: "param", en: value, tokens: [] }), `TODO:${entry.name.slice(5).replace(/#name$/, "")}#params.${param}`)]));
      }
    }
  }
  return shared;
}

// 轉換全部：回傳 { results（每隻）, shared（共用句）, labels（類型標籤、網站沒有的語言）}。
function convertAll(blocks, ctx, existingShared) {
  const results = blocks.map(block => {
    try {
      return convertBlock(block, ctx);
    } catch (error) {
      return { id: slug(block.name), error: error.message, group: block.group, file: block.file, items: [], problems: [error.message] };
    }
  });
  const ok = results.filter(result => !result.error);
  const shared = extractShared(ok, existingShared);
  const labels = { tags: new Map(), languages: new Map() };
  for (const result of ok) {
    result.labels.tags.forEach((en, key) => labels.tags.set(key, en));
    result.labels.languages.forEach((en, key) => labels.languages.set(key, en));
  }
  return { results, shared, labels };
}

module.exports = { parseSrd, createContext, convertBlock, convertAll, tokensOf, slug, kebab, averageOf, SRD_FILES };
