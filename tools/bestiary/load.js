// 公開與私人怪物分開載入，各做 schema 驗證與跨檔檢查，再用網站的 bestiary.js 把每隻都畫一次。
// 任何錯誤都丟出 ContentError。
"use strict";
const fs = require("fs");
const path = require("path");
const { ROOT, loadSkillAbilities, loadConditionLabels, loadSpellCatalog, loadEquipmentData, loadInventoryCatalog, loadLanguageOptions, isUserTextName } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { compareBaseline } = require("../content/baseline");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");
const { siteLabels, loadBestiaryCatalog } = require("./catalog");

const BESTIARY_DIR = path.join(CONTENT_DIR, "srd", "bestiary");
const SHARED_FILE = path.join(BESTIARY_DIR, "_shared.yaml");
const ENTRY_SECTIONS = Object.freeze(["traits", "actions", "bonusActions", "reactions"]);
// 中文欄位（翻譯的部分）：沒有 TODO、沒有沒翻的英文。
const TEXT_KEYS = new Set(["name", "self", "text", "until", "trigger", "response", "note", "targetText", "failureText", "successText", "either", "hitText", "requires", "advantage", "lead", "miss", "hitOrMiss"]);

const crNumber = cr => String(cr).includes("/") ? String(cr).split("/").reduce((a, b) => Number(a) / Number(b)) : Number(cr);

// 一隻的所有條目（依資料卡順序：特性、動作、附贈、反應、傳奇動作），附上所在區塊。
function creatureEntries(creature) {
  return [
    ...ENTRY_SECTIONS.flatMap(section => (creature[section] || []).map(entry => ({ section, entry }))),
    ...(creature.legendary?.actions || []).map(entry => ({ section: "legendary", entry }))
  ];
}

// 清單用的列（bestiary-index.generated.js）：查詢視窗、異獸之友的篩選讀這裡，不必載入完整資料。
function indexRow(creature) {
  return {
    id: creature.id, name: creature.name, nameEn: creature.nameEn, size: creature.size, type: creature.type,
    ...(creature.tags ? { tags: creature.tags } : {}), ...(creature.summon ? { summon: true } : { cr: creature.cr }), alignment: creature.alignment, int: creature.abilities.int,
    ...(creature.swarm ? { swarm: creature.swarm } : {}),
    ...(creature.speed.fly !== undefined ? { fly: true } : {}), ...(creature.speed.swim !== undefined ? { swim: true } : {})
  };
}
// 法術召喚物（summon，沒有 CR）排在最後；清單與搜尋不列它們（bestiary.js 的 list()）。
const sortRows = rows => rows.sort((a, b) => Number(Boolean(a.summon)) - Number(Boolean(b.summon)) || (a.summon ? 0 : crNumber(a.cr) - crNumber(b.cr))
  || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

// 中文欄位裡沒翻的部分：TODO、或記號以外連續 3 個以上的小寫英文字母（AC、DC、HP、GM 這類大寫縮寫可以）。
function untranslated(text) {
  if (/TODO/.test(text)) return "留有 TODO";
  const rest = String(text).replace(/\{[^{}]*\}/g, "");
  return /[a-z]{3,}/.test(rest) ? "有沒翻的英文" : "";
}

function checkTexts(value, where, errors, key = "") {
  if (typeof value === "string") {
    const reason = TEXT_KEYS.has(key) ? untranslated(value) : "";
    if (reason) errors.push(`${where}：${reason}：${value}`);
    return;
  }
  if (Array.isArray(value)) return value.forEach((item, index) => checkTexts(item, `${where}[${index}]`, errors, item && typeof item === "object" ? "" : key));
  if (value && typeof value === "object") {
    for (const [child, item] of Object.entries(value)) {
      // 形態與附註的值都是中文；params 只有 text 類是中文（在 checkCreature 檢查）。
      if (child === "params") continue;
      const textKey = ["forms", "defenseNotes", "senseNotes", "speedNotes", "skillNotes"].includes(key) && typeof item === "string" ? "text" : child;
      checkTexts(item, `${where}.${child}`, errors, textKey);
    }
  }
}

function checkShared(shared, errors) {
  const { base, rare } = loadLanguageOptions();
  const siteCodes = new Set([...base, ...rare].map(option => option.value));
  Object.keys(shared.labels.languages).filter(code => siteCodes.has(code)).forEach(code => errors.push(`content/srd/bestiary/_shared.yaml：labels.languages 的「${code}」是網站語言清單已有的代號，不用另外寫`));
  checkTexts(shared.sentences, "content/srd/bestiary/_shared.yaml sentences", errors);
  checkTexts(Object.fromEntries(Object.entries({ ...shared.labels.tags, ...shared.labels.languages }).map(([key, name]) => [key, name])), "content/srd/bestiary/_shared.yaml labels", errors, "forms");
}

function checkCreature(creature, where, context, errors) {
  const { labels, skills, conditions, gearNames, spells, shared } = context;
  if (creature.hp.dice && creature.hp.average !== context.averageOf(creature.hp.dice)) errors.push(`${where}：hp.average 應為 ${context.averageOf(creature.hp.dice)}（${creature.hp.dice} 的平均）`);
  // 法術召喚物（summon）的法術須在網站目錄內。只有召喚物的 AC、HP 能隨法術環階變化，MM 也可有多個生物類型。
  if (creature.summon && !spells(creature.summon.spell)) errors.push(`${where}：summon.spell「${creature.summon.spell}」不在網站法術目錄`);
  if (creature.summon?.flyFrom && (!creature.speed.fly || creature.speedNotes?.fly)) errors.push(`${where}：summon.flyFrom 須有飛行速度，飛行門檻說明由環階產生`);
  const summonTypes = creature.summon && Array.isArray(creature.type) ? creature.type : [];
  const typeDamage = creature.summon?.typeDamage;
  if (typeDamage && (!summonTypes.length || Object.keys(typeDamage).length !== summonTypes.length || !summonTypes.every(type => typeDamage[type]))) {
    errors.push(`${where}：summon.typeDamage 必須對應所有可選的生物類型`);
  }
  Object.keys(creature.speedNotes || {}).filter(mode => creature.speed[mode] === undefined).forEach(mode => errors.push(`${where}：speedNotes.${mode} 沒有對應的速度`));
  Object.keys(creature.skillNotes || {}).filter(skill => !Object.hasOwn(creature.skills || {}, skill)).forEach(skill => errors.push(`${where}：skillNotes.${skill} 沒有對應的技能`));
  if (creature.xp !== undefined && creature.cr !== "0") errors.push(`${where}：xp 只用於 CR 0 而 XP 是 0 的生物`);
  if (creature.source === "srd" && creature.lair) errors.push(`${where}：source: srd 的生物不寫 lair（SRD 5.2.1 沒有巢穴動作與區域效應）`);
  if (creature.legendary?.lair && creature.legendary.lair <= creature.legendary.uses) errors.push(`${where}：legendary.lair（巢穴中的次數）應大於 uses`);
  (creature.tags || []).filter(tag => !labels.tag[tag]).forEach(tag => errors.push(`${where}：tags 的「${tag}」不在 _shared.yaml 的 labels.tags`));
  const languages = creature.languages;
  if (languages.none && Object.keys(languages).length > 1) errors.push(`${where}：languages.none 不和其他語言欄位一起寫`);
  [...(languages.speaks || []), ...(languages.understands || [])].filter(code => !labels.language[code]).forEach(code => errors.push(`${where}：語言代號「${code}」不在網站語言清單，也不在 _shared.yaml 的 labels.languages`));
  Object.keys(creature.skills || {}).filter(skill => !skills[skill]).forEach(skill => errors.push(`${where}：skills 的「${skill}」不是網站的技能名稱`));
  Object.keys(creature.saves || {}).filter(ability => creature.saves[ability] === Math.floor((creature.abilities[ability] - 10) / 2)).forEach(ability => errors.push(`${where}：saves.${ability} 和調整值相同，不用寫`));
  (creature.conditionImmunities || []).filter(key => !conditions[key]).forEach(key => errors.push(`${where}：conditionImmunities 的「${key}」不是 rules/conditions.yaml 的狀態 key`));
  (creature.gear || []).map(item => typeof item === "string" ? item : item.name).filter(name => !gearNames.has(name)).forEach(name => errors.push(`${where}：gear 的「${name}」不是網站的裝備品名`));
  const forms = new Set(Object.keys(creature.forms || {}));
  (creature.speed.forms || []).flatMap(item => item.forms).filter(form => !forms.has(form)).forEach(form => errors.push(`${where}：speed.forms 的形態「${form}」不在 forms`));
  if (creature.speed.forms?.length && !creature.forms) errors.push(`${where}：speed.forms 需要頂層 forms`);

  // 條目：ID 不重複；有攻擊檢定的依序 attack-0、attack-1…（特性、動作、附贈、反應、傳奇動作的順序），其他不用 attack- 開頭；多重攻擊是 multi。
  const entries = creatureEntries(creature);
  const ids = entries.map(({ entry }) => entry.id);
  ids.filter((id, index) => ids.indexOf(id) !== index).forEach(id => errors.push(`${where}：條目 ID「${id}」重複`));
  let attackIndex = 0;
  for (const { section, entry } of entries) {
    const at = `${where} ${section} ${entry.id}`;
    if (entry.onlyType && !summonTypes.includes(entry.onlyType)) errors.push(`${at}：onlyType 必須是召喚物可選的生物類型`);
    if (entry.attack ? entry.id !== `attack-${attackIndex++}` : /^attack-/.test(entry.id)) errors.push(`${at}：有攻擊檢定的條目依序為 attack-0、attack-1…，其他條目不可用 attack- 開頭`);
    if (entry.multiattack && entry.id !== "multi") errors.push(`${at}：多重攻擊的 ID 是 multi`);
    const hitFields = ["hit", "hitAlt", "hitText", "onHit", "miss", "hitOrMiss"].filter(key => entry[key]);
    if (entry.attack && !hitFields.length && !entry.text) errors.push(`${at}：攻擊要有命中效果（hit、hitText、onHit、miss、hitOrMiss）或 text`);
    if (!entry.attack && hitFields.length) errors.push(`${at}：${hitFields.join("、")} 只用於有 attack 的條目`);
    if (entry.hitAlt && !entry.hit) errors.push(`${at}：hitAlt 需要 hit`);
    if (entry.response && entry.save) errors.push(`${at}：反應的回應是豁免時寫 save，不寫 response`);
    if ((entry.trigger || entry.response) && section !== "reactions") errors.push(`${at}：trigger、response 只用於反應`);
    if (entry.trigger && !entry.response && !entry.save) errors.push(`${at}：有 trigger 的反應要寫 response 或 save`);
    if (entry.params && !entry.std) errors.push(`${at}：params 只用於共用句（std）`);
    (entry.forms || []).filter(form => !forms.has(form)).forEach(form => errors.push(`${at}：forms 的「${form}」不在頂層 forms`));
    const uses = entry.uses;
    if (uses && [uses.recharge, uses.perDay, uses.rest].filter(value => value !== undefined).length !== 1) errors.push(`${at}：uses 的 recharge、perDay、rest 擇一`);
    if (uses && (uses.each || uses.lair) && !uses.perDay) errors.push(`${at}：uses.each、uses.lair 只用於 perDay`);
    const save = entry.save;
    // 目標寫在前導句（lead）時可以三個都不寫。
    const saveTargets = save ? [save.area, save.target, save.targetText].filter(Boolean).length : 0;
    if (save && (saveTargets > 1 || (saveTargets === 0 && !entry.lead))) errors.push(`${at}：save 的 area、target、targetText 擇一（目標寫在 lead 時可以都不寫）`);
    if (save?.success === "half" && !save.failure) errors.push(`${at}：success: half 需要 failure 傷害`);
    if (save?.area?.shape === "line" && !save.area.width) errors.push(`${at}：線形範圍要寫 width`);
    if (save?.area?.shape === "cylinder" && !save.area.height) errors.push(`${at}：柱形範圍要寫 height`);
    [...(entry.hit || []), ...(save?.failure || []), ...(entry.hitAlt || []).flatMap(alt => alt.damage)]
      .forEach(damage => { if ((damage.dice === undefined) === (damage.fixed === undefined)) errors.push(`${at}：傷害的 dice 與 fixed 擇一`); });
    [...(entry.onHit || []), ...(save?.onFail || [])].filter(effect => !conditions[effect.condition]).forEach(effect => errors.push(`${at}：狀態「${effect.condition}」不是 rules/conditions.yaml 的狀態 key`));
    (entry.multiattack || []).forEach(part => {
      if (Boolean(part.ref) === Boolean(part.any)) errors.push(`${at}：multiattack 每項 ref 與 any 擇一`);
    });
    if (entry.std) {
      const sentence = shared.sentences[entry.std];
      if (!sentence) errors.push(`${at}：共用句「${entry.std}」不在 _shared.yaml`);
      else Object.entries(sentence.params || {}).filter(([name]) => entry.params?.[name]).forEach(([name, kind]) => {
        const reason = kind === "text" ? untranslated(entry.params[name]) : "";
        if (reason) errors.push(`${at}：參數 ${name} ${reason}：${entry.params[name]}`);
        if (kind !== "text" && !ids.includes(entry.params[name])) errors.push(`${at}：參數 ${name} 指的條目「${entry.params[name]}」不存在`);
      });
    }
    const spellRefs = [...(entry.spellcasting?.lists || []).flatMap(list => list.spells), ...(entry.cast?.spells || [])];
    for (const spell of spellRefs) {
      const id = typeof spell === "string" ? spell : spell.id;
      if (typeof spell === "object" && Boolean(spell.id) === Boolean(spell.name)) errors.push(`${at}：法術寫 id（網站法術）或 name（對不到網站的法術）擇一`);
      else if (id && !spells(id)) errors.push(`${at}：法術 ID「${id}」不在網站法術目錄`);
      else if (!id) context.warnings.push(`${at}：法術「${spell.name}」對不到網站法術（不連結）`);
    }
  }
  checkTexts(creature, where, errors);
}

// .yaml 與 .yml 可以同名，轉成以 ID 為鍵的資料前先檢查。中文名也不得重複或和自訂內容的數值名稱相撞。
function checkNames(creatures, errors) {
  const files = new Map();
  const owners = new Map();
  for (const creature of creatures) {
    if (files.has(creature.id)) errors.push(`${creature.file}：怪物 ID「${creature.id}」與 ${files.get(creature.id)} 重複`);
    files.set(creature.id, creature.file);
    if (owners.has(creature.name)) errors.push(`${creature.file}：中文名「${creature.name}」與 ${owners.get(creature.name)} 重複`);
    owners.set(creature.name, creature.id);
    if (isUserTextName(creature.name)) errors.push(`${creature.file}：中文名「${creature.name}」和自訂內容說明的數值名稱相同（{${creature.name}}），請換一個`);
  }
}

// 回傳 { creatures: Map（id → 內容，依 id 排序）, shared, rows（清單列）, labels, warnings }。
function loadBestiary() {
  const errors = [];
  const validators = createSchemaValidators(["bestiary", "bestiary#/definitions/shared"]);
  const validateShared = validators["bestiary#/definitions/shared"];
  let shared = { sentences: {}, labels: { tags: {}, languages: {} } };
  if (!fs.existsSync(SHARED_FILE)) errors.push("content/srd/bestiary/_shared.yaml 不存在");
  else {
    try {
      const data = readYamlFile(SHARED_FILE);
      if (validateShared(data)) shared = data;
      else errors.push(...schemaErrors(validateShared, "content/srd/bestiary/_shared.yaml"));
    } catch (error) {
      errors.push(error.message);
    }
  }
  if (errors.length) throw new ContentError(`怪物資料庫檢查失敗（${errors.length} 項）：\n- ${errors.join("\n- ")}`);
  checkShared(shared, errors);
  const files = listYaml(BESTIARY_DIR).filter(file => file !== SHARED_FILE);
  return loadCreatures(files, validators.bestiary, { shared, labels: siteLabels(shared), errors });
}

function checkBrowseTarget(creatures, id, where) {
  const creature = creatures.get(id);
  if (!creature || creature.summon) throw new ContentError(`${where}：找不到可查閱的怪物 ID「${id}」`);
}

// 按 YAML 的棲地順序整理每隻怪物的標籤，和清單列、數值分開存放。
function privateBrowseData(browse, creatures, where) {
  if (!browse.habitats) return browse;
  const habitats = new Map();
  for (const [label, ids] of Object.entries(browse.habitats)) {
    for (const id of ids) {
      checkBrowseTarget(creatures, id, `${where} browse.habitats「${label}」`);
      if (!habitats.has(id)) habitats.set(id, []);
      habitats.get(id).push(label);
    }
  }
  return { ...browse, habitats: Object.fromEntries(habitats) };
}

// 私人查閱可連到 SRD，也可互相引用。回傳值只含私人怪物，公開目錄不變。
function loadPrivateBestiary(bestiary, dir = path.join(CONTENT_DIR, "private", "bestiary")) {
  const sharedFile = path.join(dir, "_shared.yaml");
  const files = listYaml(dir).filter(file => file !== sharedFile);
  const hasShared = fs.existsSync(sharedFile);
  if (!files.length && !hasShared) return null;
  const validators = createSchemaValidators(["bestiary", "bestiary#/definitions/privateShared"]);
  const where = path.relative(ROOT, sharedFile).replace(/\\/g, "/");
  const extra = hasShared ? readYamlFile(sharedFile) : {};
  const validate = validators["bestiary#/definitions/privateShared"];
  if (hasShared && !validate(extra)) throw new ContentError(schemaErrors(validate, where).join("\n"));
  const errors = [];
  const labels = { ...bestiary.labels };
  const privateLabels = {};
  if (extra.labels) {
    for (const [key, section] of [["tag", "tags"], ["language", "languages"]]) {
      const additions = extra.labels[section] || {};
      for (const id of Object.keys(additions)) {
        if (Object.hasOwn(labels[key], id)) errors.push(`${where}：labels.${section} 的「${id}」與公開資料重複`);
      }
      checkTexts(additions, `${where} labels.${section}`, errors, "forms");
      labels[key] = { ...labels[key], ...additions };
      privateLabels[key] = additions;
    }
  }
  const pack = loadCreatures(files, validators.bestiary, { shared: bestiary.shared, labels, errors, publicBestiary: bestiary });
  if (!pack.creatures.size && !extra.browse) return null;
  if (extra.labels) pack.privateLabels = privateLabels;
  if (extra.browse) pack.browse = privateBrowseData(extra.browse, new Map([...bestiary.creatures, ...pack.creatures]), where);
  return pack;
}

function loadCreatures(files, validate, { shared, labels, errors, publicBestiary = null }) {
  const source = publicBestiary ? "mm" : "srd";
  const warnings = [];
  const catalog = loadSpellCatalog();
  const context = {
    labels, shared, warnings,
    skills: loadSkillAbilities(),
    conditions: loadConditionLabels(),
    gearNames: new Set(loadInventoryCatalog(loadEquipmentData()).map(item => item.id)),
    spells: id => Boolean(catalog.getReferenceSpell(id)),
    averageOf: dice => {
      const match = String(dice).match(/^(\d+)d(\d+)(?:([+-])(\d+))?$/);
      return Math.floor(Number(match[1]) * (Number(match[2]) + 1) / 2 + (match[3] === "-" ? -1 : 1) * Number(match[4] || 0));
    }
  };
  const creatures = [];
  for (const file of files) {
    const where = path.relative(ROOT, file).replace(/\\/g, "/");
    let data;
    try { data = readYamlFile(file); } catch (error) { errors.push(error.message); continue; }
    if (!validate(data)) { errors.push(...schemaErrors(validate, where)); continue; }
    if (data.source !== source) errors.push(`${where}：此目錄須使用 source: ${source}`);
    if (path.basename(file).replace(/\.ya?ml$/, "") !== data.id) errors.push(`${where}：檔名應為 ${data.id}.yaml`);
    checkCreature(data, where, context, errors);
    creatures.push({ ...data, file: where });
  }
  checkNames(publicBestiary ? [...publicBestiary.creatures.values(), ...creatures] : creatures, errors);
  creatures.sort((a, b) => (a.id < b.id ? -1 : 1));

  // 用網站的產生器把每隻都畫一次：不認得的名稱、指不到的條目或生物、沒代入的記號都算錯。
  const rows = sortRows(creatures.map(indexRow));
  const data = { creatures: Object.fromEntries(creatures.map(({ file, ...creature }) => [creature.id, creature])), shared: { sentences: shared.sentences } };
  if (!errors.length) {
    // 私人卡的生物連結只能指向查閱清單中可開啟的資料卡。
    const linkRows = publicBestiary ? [...publicBestiary.rows.filter(row => !row.summon), ...rows] : rows;
    const bestiary = loadBestiaryCatalog({ rows: linkRows, labels, data });
    for (const creature of creatures) {
      const { problems } = bestiary.checkCreature(data.creatures[creature.id]);
      problems.forEach(message => errors.push(`${creature.file}：資料卡 ${message}`));
    }
  }
  if (errors.length) throw new ContentError(`怪物資料庫檢查失敗（${errors.length} 項）：\n- ${errors.join("\n- ")}`);
  return { creatures: new Map(creatures.map(creature => [creature.id, creature])), shared, rows, labels, data, warnings };
}

// 只有書籤會保存私人怪物 ID。尚未建立私人基準時，沿用既有私人包的載入方式。
function checkPrivateBestiaryIdBaseline(pack, { update = false, file = path.join(CONTENT_DIR, "private", "bestiary-id-baseline.json") } = {}) {
  if (!fs.existsSync(file) && (!update || !pack)) return [];
  const creatures = pack ? [...pack.creatures.keys()].sort() : [];
  return compareBaseline(file, { creatures }, { creatures: "私人怪物書籤 ID" }, { update });
}

// 只給私人查閱畫面使用。共用段落與個別補充依檔名、檔內順序串接，不改寫怪物物件。
function loadPrivateBestiaryDescriptions(creatures, dir = path.join(CONTENT_DIR, "private", "bestiary-descriptions")) {
  const files = listYaml(dir);
  if (!files.length) return {};
  const validate = createSchemaValidators(["bestiary-descriptions"])["bestiary-descriptions"];
  const sections = new Map();
  for (const file of files) {
    const where = path.relative(ROOT, file).replace(/\\/g, "/");
    const entries = readYamlFile(file);
    if (!validate(entries)) throw new ContentError(schemaErrors(validate, where).join("\n"));
    for (const { targets, intro } of entries) {
      for (const id of targets) {
        checkBrowseTarget(creatures, id, where);
        if (!sections.has(id)) sections.set(id, []);
        sections.get(id).push(intro.trim());
      }
    }
  }
  return Object.fromEntries([...sections].map(([id, parts]) => [id, parts.join("\n\n")]));
}

module.exports = { loadBestiary, loadPrivateBestiary, checkPrivateBestiaryIdBaseline, loadPrivateBestiaryDescriptions, creatureEntries, indexRow, sortRows, BESTIARY_DIR };
