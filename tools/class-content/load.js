// 讀取 content/<內容包>/classes 與 subclasses 的 YAML，做 schema 驗證與跨檔檢查。任何錯誤都丟出 ContentError。
"use strict";
const fs = require("fs");
const path = require("path");
const { ROOT, loadSkillAbilities, loadRollModeTargets, loadToolCatalog, readIndexSelectOptions } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { tableValuesByLevel, slotCreationRows } = require("../content/markdown");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");
const { loadSpells } = require("../spell-content/load");
const { headerText } = require("../spell-content/site-data");

// 公開內容包在前；私人內容包（gitignore）存在時一併載入。
const PACKS = ["srd", "private"];
const BUILT_IN_VALUES = Object.freeze({ level: "character-level", proficiencyBonus: "proficiency-bonus" });
// 只能在 values 公式中引用的屬性調整值（沒有屬性值時視為 0）；文字不可直接寫 {dexModifier|…}。
const ABILITY_MODIFIERS = Object.freeze(["strModifier", "dexModifier", "conModifier", "intModifier", "wisModifier", "chaModifier"]);

// index.html 中下拉選單的選項值（spellsByChoice 的 control）；找不到選單時回傳 null。
function getIndexSelectValues(id) {
  const options = readIndexSelectOptions(id);
  return options ? new Set(options.map(option => option.value).filter(Boolean)) : null;
}

function createValidators() {
  const kinds = { class: "class", subclass: "subclass", extension: "class-extension", multiclassRules: "multiclass-rules" };
  // feat：魔能祈喚的 grants.movement 引用專長 schema 的移動速度定義。
  const validators = createSchemaValidators(["feature", "feat", ...Object.values(kinds)]);
  return Object.fromEntries(Object.entries(kinds).map(([kind, name]) => [kind, validators[name]]));
}

// 介紹只交給私人檔，不修改職業目錄或公開查閱文字。
function loadPrivateClassDescriptions(classes, file = path.join(CONTENT_DIR, "private", "class-descriptions.yaml")) {
  if (!fs.existsSync(file)) return {};
  const entries = readYamlFile(file);
  const where = path.relative(ROOT, file).replace(/\\/g, "/");
  const validate = createSchemaValidators(["class-descriptions"])["class-descriptions"];
  if (!validate(entries)) throw new ContentError(schemaErrors(validate, where).join("\n"));
  for (const [id, entry] of Object.entries(entries)) {
    const owner = classes.get(id);
    if (!owner?.srd) throw new ContentError(`${where}：找不到 SRD 職業「${id}」`);
    for (const sub of Object.keys(entry.subclasses || {})) {
      if (!owner.subclasses.some(item => item.id === sub && item.srd)) {
        throw new ContentError(`${where}：職業「${id}」找不到 SRD 子職「${sub}」`);
      }
    }
    for (const partId of Object.keys(entry.appendixNotes || {})) {
      if (!findAppendixPart(owner, partId)) throw new ContentError(`${where}：職業「${id}」的附錄找不到小節「${partId}」`);
    }
  }
  return entries;
}

const findAppendixPart = (classDef, partId) => (classDef.appendix || []).flatMap(item => item.parts || []).find(part => part.id === partId);

// 附錄補充併入本機的網站版與跑團說明。只改含私人包的那份資料，公開職業目錄不變。
function applyPrivateAppendixNotes(classes, entries) {
  for (const [id, { appendixNotes }] of Object.entries(entries)) {
    if (!appendixNotes) continue;
    const classDef = classes.get(id);
    for (const [partId, { reference }] of Object.entries(appendixNotes)) {
      const part = findAppendixPart(classDef, partId);
      part.text = `${part.text.trimEnd()}\n\n**${reference.header}：**${reference.body.trim().replace(/(?<!\n)\n(?!\n)/gu, "\\\n")}\n`;
    }
    (classDef.extendedBy ||= {}).appendixNotes = "content/private/class-descriptions.yaml";
  }
}

// 建置共用本輪讀取的法術。獨立載入也直接讀內容檔，不依賴舊的產物或持久化 ID 基準。
function loadContent({ packs = PACKS, spells = loadSpells({ includePrivate: packs.includes("private") }) } = {}) {
  const validators = createValidators();
  const errors = [];
  const classes = new Map();
  const subclasses = [];
  const extensions = [];
  let multiclassRules = null;
  const read = (file, kind) => {
    const where = path.relative(ROOT, file).replace(/\\/g, "/");
    let data;
    try { data = readYamlFile(file); } catch (error) { errors.push(error.message); return null; }
    if (!validators[kind](data)) {
      errors.push(...schemaErrors(validators[kind], where));
      return null;
    }
    const expected = { class: data.id, subclass: `${data.class}-${data.id}`, extension: data.class, multiclassRules: "multiclass" }[kind];
    if (path.basename(file).replace(/\.ya?ml$/, "") !== expected) errors.push(`${where}：檔名應為 ${expected}.yaml`);
    return { ...data, file: where };
  };
  for (const pack of packs) {
    for (const file of listYaml(path.join(CONTENT_DIR, pack, "classes"))) {
      const data = read(file, "class");
      if (!data) continue;
      if (classes.has(data.id)) errors.push(`${data.file}：職業 ID「${data.id}」重複（${classes.get(data.id).file}）`);
      else classes.set(data.id, { ...data, pack, subclasses: [] });
    }
    for (const file of listYaml(path.join(CONTENT_DIR, pack, "subclasses"))) {
      const data = read(file, "subclass");
      if (data) subclasses.push({ ...data, pack });
    }
    // 內容包可補充其他內容包的職業（例如私人內容包為 SRD 職業加上兼職資料）。
    for (const file of listYaml(path.join(CONTENT_DIR, pack, "class-extensions"))) {
      const data = read(file, "extension");
      if (data) extensions.push(data);
    }
    const rulesFile = path.join(CONTENT_DIR, pack, "rules", "multiclass.yaml");
    if (fs.existsSync(rulesFile)) {
      const data = read(rulesFile, "multiclassRules");
      if (data && multiclassRules) errors.push(`${data.file}：兼職規則重複（${multiclassRules.file}）`);
      else if (data) multiclassRules = data;
    }
  }
  for (const extension of extensions) {
    const owner = classes.get(extension.class);
    if (!owner) { errors.push(`${extension.file}：找不到要補充的職業「${extension.class}」`); continue; }
    for (const [key, value] of Object.entries(extension)) {
      if (key === "class" || key === "file") continue;
      if (Object.hasOwn(owner, key)) errors.push(`${extension.file}：${key} 已由 ${owner.extendedBy?.[key] || owner.file} 定義`);
      else { owner[key] = value; (owner.extendedBy ||= {})[key] = extension.file; }
    }
  }
  const withMulticlass = [...classes.values()].find(classDef => classDef.multiclass);
  if (withMulticlass && !multiclassRules) errors.push(`${withMulticlass.extendedBy?.multiclass || withMulticlass.file}：有兼職資料時須提供 rules/multiclass.yaml`);
  // 兼職施法者表：1～20 級都要有（全施法、半施法、三分之一施法共用；character-rules.js 照施法等級查）。
  if (multiclassRules) {
    const missing = Array.from({ length: 20 }, (_, index) => index + 1).filter(level => !multiclassRules.spellSlots[level]);
    if (missing.length) errors.push(`${multiclassRules.file}：spellSlots 缺少 ${missing.join("、")} 級`);
  }
  for (const subclass of subclasses) {
    const owner = classes.get(subclass.class);
    if (!owner) errors.push(`${subclass.file}：找不到所屬職業「${subclass.class}」`);
    else if (owner.subclasses.some(item => item.id === subclass.id)) errors.push(`${subclass.file}：子職 ID「${subclass.id}」重複`);
    else owner.subclasses.push(subclass);
  }
  // 多職業共用法術清單，先保留魔法發現的兩格，再檢查各職業的固定與自選法術。
  const spellSourceKeys = new Map([1, 2].map(slot => [`class-bard-magical-discovery-${slot}`, "吟遊詩人魔法發現"]));
  if (!errors.length) classes.forEach(classDef => checkClass(classDef, spells, spellSourceKeys, errors));
  // class-features-ui.js 的兩種戲法選單都讀主職；單格選單還需要卡片容器。
  const cantrips = [...spells.values()].filter(spell => spell.site && spell.level === 0);
  if (!errors.length) classes.forEach(classDef => [classDef, ...classDef.subclasses].forEach(owner => owner.features.forEach(feature => {
    for (const option of feature.options || []) {
      const grant = option.grants?.cantrips;
      if (!grant) continue;
      const where = `${owner.file}（${feature.name}）：選項 ${option.id} 的 grants.cantrips`;
      if (owner !== classDef) errors.push(`${where} 只支援主職能力`);
      if (grant.count === 1 && (feature.optionStyle !== "cards" || feature.level !== 1 || grant.list !== classDef.id)) {
        errors.push(`${where} 單格戲法須用 1 級的 optionStyle: cards，且 list 為本職業`);
      }
      if (!classes.has(grant.list)) errors.push(`${where}.list「${grant.list}」不是職業 ID`);
      else if (cantrips.filter(spell => spell.classes.includes(grant.list)).length < grant.count) {
        errors.push(`${where}.list「${grant.list}」沒有足夠的可用戲法（需要 ${grant.count} 個）`);
      } else {
        for (let n = 1; n <= grant.count; n++) {
          const key = `class-${option.id}-cantrip${grant.count > 1 ? "-" + n : ""}`;
          if (spellSourceKeys.has(key)) errors.push(`${where} 的來源鍵「${key}」重複（${spellSourceKeys.get(key)}）`);
          else spellSourceKeys.set(key, where);
        }
      }
    }
  })));
  // 子職讓職業施法（成為施法者，B2）：法術清單要是會施法的職業；有戲法時清單要有戲法；每級數字從子職取得的等級起、不變少。
  if (!errors.length) classes.forEach(classDef => classDef.subclasses.filter(subclass => subclass.spellcasting).forEach(subclass => {
    const casting = subclass.spellcasting;
    const list = classes.get(casting.list);
    if (!list || list.spellcasting.progression === "none") errors.push(`${subclass.file}：spellcasting.list「${casting.list}」不是會施法的職業`);
    const checkByLevel = (name, byLevel, required) => {
      const levels = Object.keys(byLevel || {}).map(Number).sort((a, b) => a - b);
      if (required && levels[0] !== classDef.subclassLevel) errors.push(`${subclass.file}：spellcasting.${name} 要從子職取得的等級（${classDef.subclassLevel}）開始`);
      if (levels.some(level => level < classDef.subclassLevel)) errors.push(`${subclass.file}：spellcasting.${name} 的等級不能低於 ${classDef.subclassLevel}`);
      levels.slice(1).forEach((level, index) => {
        if (byLevel[level] < byLevel[levels[index]]) errors.push(`${subclass.file}：spellcasting.${name} 在 ${level} 級變少了`);
      });
    };
    checkByLevel("cantrips", casting.cantrips, false);
    checkByLevel("prepared", casting.prepared, true);
    if (list && Object.keys(casting.cantrips || {}).length && !list.progression?.cantrips) errors.push(`${subclass.file}：${list.name}的法術清單沒有戲法，spellcasting.cantrips 不能寫`);
  }));
  if (errors.length) throw new ContentError(`內容檢查失敗（${errors.length} 項）：\n- ${errors.join("\n- ")}`);
  return { classes, multiclassRules };
}

// 文字中 {名稱|…} 的來源：特性表欄位、values 或內建數值。
function getValueNames(classDef) {
  return new Set([...Object.keys(classDef.progression || {}), ...Object.keys(classDef.values || {}), ...Object.keys(BUILT_IN_VALUES)]);
}

// 選擇（picks）最多要幾個欄位：數字，或特性表欄位在 maxLevel 以內的最大值。
function pickSlotCount(classDef, pick) {
  if (typeof pick.count === "number") return pick.count;
  return Math.max(0, ...Object.values(classDef.progression?.[pick.count]?.byLevel || {}).filter(Number.isInteger));
}

// 選擇寫進存檔的欄位 ID：fields 沿用既有欄位；武器精通自動產生「能力ID-pick-序號」；其他種類沒有自己的欄位
// （專精、技能是既有的技能勾選框，法術書法術存在法術書）。
function getPickFields(classDef, feature, pick) {
  if (pick.fields) return pick.fields;
  if (pick.kind !== "weaponMastery") return [];
  return Array.from({ length: pickSlotCount(classDef, pick) }, (_, index) => `${feature.id}-pick-${index + 1}`);
}

// 能力自選法術（spellChoices）的存檔鍵：「class-<能力 ID>-<序號>」，存在 SpellManagement 的職業特性戲法（classFeatureCantrips）。
function getSpellChoiceKeys(feature) {
  return (feature.spellChoices?.rings || []).map((ring, index) => `class-${feature.id}-${index + 1}`);
}

function getFeatureResources(feature) {
  return feature.resources || (feature.resource ? [feature.resource] : []);
}

function findResource(features, key, level = Infinity) {
  for (const feature of features) {
    if (feature.level > level) continue;
    const resource = getFeatureResources(feature).find(item => item.key === key);
    if (resource) return { label: feature.name, ...resource };
  }
}

// 能力的所有跑團按鈕：能力層、子能力（parts）與選項層。
function getActions(feature) {
  return [...(feature.actions || []), ...(feature.parts || []).flatMap(part => part.actions || []), ...(feature.options || []).flatMap(option => option.actions || [])];
}

// 職業附錄小節的跑團按鈕（例如魔能祈喚的魔能斬擊）。
function getAppendixActions(classDef) {
  return (classDef.appendix || []).flatMap(item => (item.parts || []).flatMap(part => part.actions || []));
}

const actionDice = /^(?:[1-9][0-9]?|100)d(?:3|4|6|8|10|12|20|100)$/;

// 結算動作的兩筆消耗都須來自取得當下可用的職業或所選子職，不能借用其他子職的資源。
function checkActionEffect(action, feature, classDef, features, where, errors) {
  const { effect, extraResource } = action;
  const level = action.level ?? feature.level;
  const at = `${where} 動作 ${action.key}`;
  if (level < feature.level || level > classDef.maxLevel) errors.push(at + "：結算等級須介於能力等級與 maxLevel 之間");
  if (action.state || action.healingDie || (action.restoreWith && !action.restoreCost) || action.druidOperation) {
    errors.push(at + "：effect 不可與其他結算方式並用");
  }
  if (action.freeRoll && (action.freeRoll.fromLevel < level || action.freeRoll.fromLevel > classDef.maxLevel
    || extraResource || action.cost || effect.count || effect.countAbility || effect.spellAttack || effect.optionalFromLevel)) {
    errors.push(at + "：freeRoll 須在動作等級至 maxLevel 之間取得，僅支援單一資源的直接擲骰");
  }
  if (Array.isArray(effect.ability) && !action.resource) errors.push(at + "：選擇屬性需要有資源的動作");
  if (effect.optionalFromLevel && ((!action.resource && !effect.fixedFromAbility) || effect.optionalFromLevel < level || effect.optionalFromLevel > classDef.maxLevel)) {
    errors.push(at + "：可選效果須在按鈕等級與 maxLevel 之間取得，擲骰效果須消耗職業資源");
  }
  if (effect.save?.dcAbility === "spellcasting" && !classDef.spellcasting?.ability) {
    errors.push(at + "：使用法術豁免 DC 時須有職業施法屬性");
  }
  const display = action.presentation;
  if (display) {
    if (action.resource ? display.costNote : !display.costNote || display.shared) {
      errors.push(at + "：有消耗時使用 resource 顯示餘額，無消耗時須寫 costNote 且不可寫 shared");
    }
    if (display.costNote?.byLevel) {
      const levels = Object.keys(display.costNote.byLevel).map(Number);
      if (Math.min(...levels) !== level || Math.max(...levels) > classDef.maxLevel) {
        errors.push(at + "：costNote.byLevel 須從按鈕等級開始且不可超過 maxLevel");
      }
    }
    if (display.details && action.selectedOptionOnly) {
      errors.push(at + "：獨立說明 details 不可與 selectedOptionOnly 並用");
    }
    (display.details || []).forEach((detail, index) => {
      if (index === 0 ? detail.level !== level : detail.level < display.details[index - 1].level || detail.level > classDef.maxLevel) {
        errors.push(at + "：details 須從按鈕等級開始，依職業等級排列且不可超過 maxLevel");
      }
      detail.id = `${action.key}:detail:${index}`;
    });
  }
  const checkPool = (key, cost) => {
    const pool = findResource(features, key, level);
    if (!pool || pool.kind === "counter" || (cost > 1 && pool.kind !== "points")) {
      errors.push(`${at}：取得時無法消耗職業資源「${key}」`);
    }
  };
  if (action.resource !== undefined) checkPool(action.resource, action.cost ?? 1);
  if (extraResource) {
    if (extraResource.key === action.resource) errors.push(at + "：extraResource 不可重複使用主資源");
    checkPool(extraResource.key, extraResource.cost);
  }
  if (effect.spellAttack && (effect.kind !== "damage" || effect.save || !classDef.spellcasting?.ability)) {
    errors.push(at + "：法術攻擊須有職業施法屬性，限無豁免的傷害動作");
  }
  if (effect.countAbility && !/^1d[0-9]+$/u.test(effect.formula)) errors.push(at + "：countAbility 需要固定的單顆骰式");
  if (effect.fixedFromAbility) return;
  if (!effect.progression) {
    const tiers = effect.formula?.byLevel;
    if (tiers && (Math.min(...Object.keys(tiers)) !== level || Math.max(...Object.keys(tiers)) > classDef.maxLevel)) {
      errors.push(at + "：formula.byLevel 須從按鈕等級開始且不可超過 maxLevel");
    }
    if (!(tiers ? Object.values(tiers) : [effect.formula]).every(formula => actionDice.test(formula))) errors.push(at + "：effect.formula 須為有效骰式");
    return;
  }
  checkDiceProgression(classDef, effect.progression, effect.optionalFromLevel ?? level, at, errors, Boolean(effect.count));
}

// 倍骰與逐回合追加骰都需要能直接讀出單顆骰子的面數。
function checkDiceProgression(classDef, progression, level, at, errors, single) {
  const column = classDef.progression?.[progression];
  let value;
  for (let current = 1; current <= classDef.maxLevel; current++) {
    if (column?.byLevel && Object.hasOwn(column.byLevel, current)) value = column.byLevel[current];
    const format = column?.format === "d{}" ? "1d{}" : column?.format;
    const valid = single ? format === "1d{}" && [4, 6, 8, 10, 12, 20].includes(value)
      : actionDice.test(format?.replace("{}", String(value)));
    if (current >= level && !valid) {
      errors.push(`${at}：${current} 級的特性表欄位「${progression}」無法提供${single ? "單枚" : ""}結算骰式`);
      break;
    }
  }
}

const PICK_FROM = Object.freeze({
  weaponMastery: ["proficient"],
  expertise: ["proficient", "list"],
  skill: ["class", "any", "list"],
  language: ["any"],
  spellbookSpell: ["any"]
});

function checkPicks(classDef, feature, where, errors, claimField) {
  const skills = loadSkillAbilities();
  const checkSkills = (names, label) => names.filter(name => !Object.hasOwn(skills, name))
    .forEach(name => errors.push(`${where}：${label}的技能「${name}」不存在`));
  (feature.picks || []).forEach((pick, index) => {
    const label = `picks[${index}]（${pick.kind}）`;
    const from = Array.isArray(pick.from) ? "list" : pick.from;
    if (pick.kind === "tool") {
      const group = loadToolCatalog().groups.find(group => group.id === pick.from);
      if (!group || pickSlotCount(classDef, pick) > group.options.length) errors.push(`${where}：${label}的 from 須指定有足夠選項的工具組 ID`);
    } else {
      if (!PICK_FROM[pick.kind].includes(from)) errors.push(`${where}：${label}的 from 只能是 ${PICK_FROM[pick.kind].join("、")}`);
      if (Array.isArray(pick.from)) checkSkills(pick.from, label);
    }
    if (typeof pick.count === "string" && !classDef.progression?.[pick.count]) errors.push(`${where}：${label}的 count「${pick.count}」不是特性表欄位`);
    if ((pick.school || pick.maxLevel) && pick.kind !== "spellbookSpell") errors.push(`${where}：${label}的 school／maxLevel 只用於 spellbookSpell`);
    if (pick.kind === "spellbookSpell" && !(pick.school && pick.maxLevel)) errors.push(`${where}：${label}須寫 school 與 maxLevel`);
    if (pick.exclude && pick.kind !== "language") errors.push(`${where}：${label}的 exclude 只用於語言`);
    if (pick.changeAll && (pick.kind !== "weaponMastery" || pick.changeOn !== "longRest")) {
      errors.push(`${where}：${label}的 changeAll 只用於長休可重選的武器精通`);
    }
    if (pick.weapons && pick.kind !== "weaponMastery") errors.push(`${where}：${label}的 weapons 只用於武器精通`);
    if (pick.kind === "language" && !pick.fields) errors.push(`${where}：${label}須寫 fields（語言的存檔欄位）`);
    if (pick.fields && pick.kind !== "language") errors.push(`${where}：${label}的 fields 只用於語言`);
    if (pick.fields && pick.fields.length !== pickSlotCount(classDef, pick)) errors.push(`${where}：${label}的 fields 數量須等於 count`);
    getPickFields(classDef, feature, pick).forEach(claimField);
  });
  const grantSources = [{ grants: feature.grants, label: "grants" }, ...(feature.options || []).map(option => ({ grants: option.grants, label: `選項 ${option.id} 的 grants` }))];
  grantSources.filter(source => source.grants).forEach(({ grants, label }) => {
    (grants.languages || []).forEach(language => claimField(language.field));
    if (grants.checkBonus?.skills) checkSkills(grants.checkBonus.skills, `${label}.checkBonus `);
    if (grants.unarmedStrike) checkDiceProgression(classDef, grants.unarmedStrike.progression, feature.level, `${where} ${label}.unarmedStrike`, errors, true);
  });
  const supported = ["languages", "allSaves", "saves", "checkBonus", "conditionImmunities", "blindsight", "darkvisionBonus", "weapons", "armor", "movement", "speedBonus", "unarmoredAc", "unarmedStrike"];
  if (feature.grants && Object.keys(feature.grants).some(key => !supported.includes(key))) errors.push(`${where}：能力的 grants 目前只支援 ${supported.join("、")}（其他項目寫在選項）`);
}

// 職業層的熟練機制資料：工具須存在於 content/srd/equipment/tools.yaml 的工具目錄。
function checkProficiencies(classDef, errors, claimField) {
  const tools = classDef.proficiencies?.tools;
  if (!tools) return;
  const catalog = loadToolCatalog();
  const groupIds = new Set(catalog.groups.map(group => group.id));
  if (tools.fixed && !catalog.isTool(tools.fixed)) errors.push(`${classDef.file}：proficiencies.tools.fixed「${tools.fixed}」不在工具目錄`);
  (tools.chooseFrom || []).filter(id => !groupIds.has(id)).forEach(id => errors.push(`${classDef.file}：proficiencies.tools.chooseFrom 的工具組「${id}」不存在`));
  if (tools.fixed) claimField(tools.field);
  else Array.from({ length: tools.count }, (_, index) => claimField(`${tools.field}${index + 1}`));
}

// 兼職取得的熟練：顯示文字與機制資料要成對（有文字就有 proficiencies，反之亦然）；工具照職業層的檢查。
function checkMulticlass(classDef, errors) {
  const multiclass = classDef.multiclass;
  if (!multiclass) return;
  const where = `${classDef.extendedBy?.multiclass || classDef.file} multiclass`;
  for (const key of ["weapons", "armor", "tools"]) {
    if (Boolean(multiclass[key]) !== Boolean(multiclass.proficiencies?.[key])) errors.push(`${where}：${key} 的顯示文字與 proficiencies.${key} 須同時寫或同時不寫`);
  }
  const tools = multiclass.proficiencies?.tools;
  if (!tools) return;
  const catalog = loadToolCatalog();
  const groupIds = new Set(catalog.groups.map(group => group.id));
  if (tools.fixed && !catalog.isTool(tools.fixed)) errors.push(`${where}：proficiencies.tools.fixed「${tools.fixed}」不在工具目錄`);
  (tools.chooseFrom || []).filter(id => !groupIds.has(id)).forEach(id => errors.push(`${where}：proficiencies.tools.chooseFrom 的工具組「${id}」不存在`));
}

// 起始裝備：擇一的工具組須存在；組合 ID 不重複。品名是否對得到物品目錄由 validate-spell-search.js 在網頁中檢查（目錄由裝備說明產生）。
function checkEquipment(classDef, errors) {
  const where = `${classDef.file} equipment.A`;
  const groupIds = new Set(loadToolCatalog().groups.map(group => group.id));
  const options = classDef.equipment.A.options || [classDef.equipment.A];
  const ids = options.map(option => option.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) errors.push(`${where}：options 的 id 重複`);
  if (ids.includes("default") || ids.includes("gold")) errors.push(`${where}：options 的 id 不可用 default 或 gold（快速創角保留）`);
  options.flatMap(option => option.items).forEach(item => {
    (item.tools || []).filter(id => !groupIds.has(id)).forEach(id => errors.push(`${where}：choose 的工具組「${id}」不存在`));
  });
}

// SRD 版（srd 區塊，只供職業頁顯示）：只限公開內容包；能力依等級排列；
// 子職的 srd 須所屬職業也有 srd，能力等級不低於 subclassLevel；有自己頁籤的附錄（超魔、魔祈）須有對應的 srd.appendix。
// Markdown 格式在產生 HTML 時檢查（srd-text.js）。
function checkSrd(classDef, errors) {
  for (const owner of [classDef, ...classDef.subclasses].filter(item => item.srd)) {
    if (owner.pack !== "srd") errors.push(`${owner.file}：srd 區塊只限公開內容包（content/srd）`);
    const levels = owner.srd.features.map(feature => feature.level);
    if (levels.some((level, index) => index && level < levels[index - 1])) errors.push(`${owner.file}：srd.features 須依等級排列`);
  }
  // 附錄頁籤（超魔、魔祈）的 SRD 版：以 name 對應寫了 kind 的 appendix，一對一，不可缺也不可多。
  if (classDef.srd) {
    const tabbed = (classDef.appendix || []).filter(item => item.kind).map(item => item.name);
    const written = (classDef.srd.appendix || []).map(item => item.name);
    written.filter(name => !tabbed.includes(name)).forEach(name => errors.push(`${classDef.file}：srd.appendix「${name}」沒有對應的 appendix（須與寫了 kind 的 appendix 的 name 相同）`));
    written.filter((name, index) => written.indexOf(name) !== index).forEach(name => errors.push(`${classDef.file}：srd.appendix「${name}」重複`));
    tabbed.filter(name => !written.includes(name)).forEach(name => errors.push(`${classDef.file}：appendix「${name}」有自己的頁籤，srd 區塊須寫對應的 srd.appendix`));
  }
  for (const subclass of classDef.subclasses.filter(item => item.srd)) {
    if (!classDef.srd) errors.push(`${subclass.file}：所屬職業 ${classDef.id} 沒有 srd 區塊，子職不可單獨寫 srd`);
    subclass.srd.features.filter(feature => feature.level < classDef.subclassLevel)
      .forEach(feature => errors.push(`${subclass.file}：srd 能力「${feature.name}」的等級低於 subclassLevel ${classDef.subclassLevel}`));
  }
}

function checkClass(classDef, spells, spellSourceKeys, errors) {
  const featureIds = new Map();
  const persistedIds = new Map();
  const valueNames = getValueNames(classDef);
  const claim = (map, id, where, label) => {
    if (map.has(id)) errors.push(`${where}：${label}「${id}」重複（${map.get(id)}）`);
    else map.set(id, where);
  };
  if (!classDef.subclasses.some(subclass => subclass.id === classDef.defaultSubclass)) {
    errors.push(`${classDef.file}：defaultSubclass「${classDef.defaultSubclass}」沒有對應的子職檔`);
  }
  const subclassEntries = classDef.features.filter(feature => feature.type === "subclass");
  if (subclassEntries.length !== 1 || subclassEntries[0].level !== classDef.subclassLevel) {
    errors.push(`${classDef.file}：須有且只有一項 type: subclass 的能力，且等級等於 subclassLevel`);
  }
  for (const [name, column] of Object.entries(classDef.progression || {})) {
    const levels = Object.keys(column.byLevel).map(Number);
    if (!levels.includes(1)) errors.push(`${classDef.file}：特性表欄位 ${name} 須包含 1 級`);
    levels.filter(level => level > classDef.maxLevel).forEach(level => errors.push(`${classDef.file}：特性表欄位 ${name} 的 ${level} 級超過 maxLevel`));
  }
  // 網站依名稱讀取各環法術位 spellSlots1～spellSlots9；契約魔法為 spellSlots（數量）與 spellSlotLevel（環階 1～9）。
  Object.keys(classDef.progression || {}).filter(name => /^spellSlots\d+$/.test(name)).forEach(name => {
    const ring = Number(name.slice("spellSlots".length));
    if (!(ring >= 1 && ring <= 9)) errors.push(`${classDef.file}：特性表欄位 ${name} 的環階須介於 1～9`);
  });
  Object.values(classDef.progression?.spellSlotLevel?.byLevel || {})
    .filter(value => value !== null && !(Number.isInteger(value) && value >= 1 && value <= 9))
    .forEach(value => errors.push(`${classDef.file}：特性表欄位 spellSlotLevel 的值 ${value} 須介於 1～9`));
  checkProficiencies(classDef, errors, id => claim(persistedIds, id, classDef.file, "工具欄位 ID"));
  checkMulticlass(classDef, errors);
  // 職業通常用的施法屬性（只用來提示）：不會施法的職業不寫。私人職業可以不寫（沒有提示）。
  if (classDef.spellcasting.ability && classDef.spellcasting.progression === "none") errors.push(`${classDef.file}：不會施法的職業不能寫 spellcasting.ability`);
  // 子職的施法（三分之一施法）只給原本不會施法的職業：會施法的職業再疊一份，法術位就算不清楚。
  classDef.subclasses.filter(subclass => subclass.spellcasting && classDef.spellcasting.progression !== "none")
    .forEach(subclass => errors.push(`${subclass.file}：spellcasting 只能寫在不會施法的職業（${classDef.id} 是 ${classDef.spellcasting.progression}）的子職`));
  checkEquipment(classDef, errors);
  checkSrd(classDef, errors);
  // 依等級的文字值（values 的 byLevel）只能用在文字的 {名稱|…}，不可用於公式、次數。
  const textValues = new Set(Object.entries(classDef.values || {}).filter(([, value]) => value.byLevel || value.fromTable).map(([name]) => name));
  const allFeatures = [classDef, ...classDef.subclasses].flatMap(owner => owner.features);
  function checkHints(item, where, available, feature, previous = []) {
    if (item.hint && item.hints) errors.push(`${where}：hint 和 hints 只能擇一`);
    const hints = item.hints || (item.hint ? [item.hint] : []);
    if (item.attackSummary && !hints.some(hint => !hint.text && hint.panels.some(panel => ["weapons", "spells"].includes(panel)))) {
      errors.push(`${where}：attackSummary 需要行動或法術頁提示`);
    }
    hints.forEach((hint, index) => {
      const at = `${where} ${item.hints ? `hints[${index}]` : "hint"}`;
      if (hint.text) {
        // 只有段落 ID 進規則資料。文字與數值代入沿用 action-panel 的 summaries。
        hint.textId = `${item.id}:hint:${index}`;
        for (const [, name] of hint.text.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\|/g)) {
          if (!valueNames.has(name)) errors.push(`${at}：文字引用了不存在的數值 {${name}|…}`);
        }
      }
      if (hint.group && !hint.panels.some(panel => panel === "overview" || panel === "skills")) errors.push(`${at}.group 只用於 panels 含 overview 或 skills 的提示`);
      if (!feature && (hint.minLevel || hint.maxLevel)) errors.push(at + " 附錄提示不支援等級限制");
      if (hint.maxLevel && hint.maxLevel < feature?.level) errors.push(at + ".maxLevel 低於取得能力的等級");
      if (hint.minLevel && (hint.minLevel < feature?.level || hint.minLevel > (hint.maxLevel || classDef.maxLevel))) {
        errors.push(at + ".minLevel 須介於能力等級和提示最高等級之間");
      }
      if (hint.castSlotSchools && (hint.panels.length !== 1 || hint.panels[0] !== "spells" || item !== feature)) {
        errors.push(at + ".castSlotSchools 只用於職業能力的 spells 提示");
      }
      if (hint.after && (item !== feature || !previous.some(entry => entry.id === hint.after && (entry.hint || entry.hints)))) {
        errors.push(`${at}.after 必須指定同一檔案中較早的能力提示`);
      }
      const grant = hint.spellFeature ? classDef.features.find(entry => entry.id === hint.spellFeature) : item;
      if (hint.spellFeature && (item !== feature || hint.requiresCasting !== "grantedSpell" || hint.freeUse
        || !grant || (grant.spells?.[0]?.level ?? grant.level) > feature.level)) {
        errors.push(at + ".spellFeature 需要已取得的主職法術來源，搭配 requiresCasting: grantedSpell 使用");
      }
      if (hint.panels.includes("spellCard") && !(item.spellChoices || grant?.spells || (!feature && item.spell))) {
        errors.push(`${at}：spellCard 提示需要 spellChoices、spells 或祈喚給予的 spell`);
      }
      if (hint.freeUse && (hint.panels.length !== 1 || hint.panels[0] !== "spellCard"
        || !(item.spellChoices?.use === "once" || item.spells?.some(spell => spell.freeUses)))) {
        errors.push(`${at}.freeUse 只用於有免費次數的法術卡`);
      }
      if (hint.requiresCasting === "grantedSpell" && (item !== feature || grant?.spells?.length !== 1
        || !(spells.get(grant.spells[0].id)?.level > 0))) {
        errors.push(`${at}.requiresCasting 的 grantedSpell 僅適用於固定給予一個 1 環以上法術的能力`);
      }
      if (hint.hideWhileActive && !item.state) errors.push(`${at}.hideWhileActive 需要能力狀態`);
      if (hint.whileChoice && !available.some(entry => entry.stateChoice?.state === hint.while
        && entry.stateChoice?.choices.some(choice => choice.id === hint.whileChoice))) errors.push(at + "：找不到 while 對應的狀態選項");
      if (hint.while && (hint.unless || hint.while === hint.canStart || (hint.hideWhileActive && hint.while === item.id))) {
        errors.push(`${at}：狀態條件互相矛盾`);
      }
      if (hint.canStart && !available.some(entry => entry.state && entry.id === hint.canStart)) errors.push(`${at}.canStart 找不到職業狀態 ${hint.canStart}`);
      if (hint.concentration && !spells.get(hint.concentration)?.concentration) errors.push(`${at}.concentration 找不到專注法術 ${hint.concentration}`);
      for (const { key } of hint.resources || []) {
        if (!findResource(available, key)) errors.push(`${at}：找不到提示所需的資源 ${key}`);
      }
      for (const id of hint.append || []) {
        if (!feature || id === feature.id || !available.some(entry => entry.id === id && entry.summary)) errors.push(`${at}.append 需要其他能力的 summary（${id}）`);
      }
    });
  }
  allFeatures.filter(feature => feature.slotCreation).forEach(feature => {
    try { slotCreationRows(feature, `${classDef.file} ${feature.id}`); } catch (error) { errors.push(error.message); }
  });
  for (const [name, value] of Object.entries(classDef.values || {})) {
    if (value.fromTable) {
      try { tableValuesByLevel(allFeatures, value.fromTable, `${classDef.file} values.${name}`); } catch (error) { errors.push(error.message); }
      continue;
    }
    if (textValues.has(name)) {
      Object.keys(value.byLevel).map(Number).filter(level => level > classDef.maxLevel).forEach(level => errors.push(`${classDef.file}：values.${name} 的 ${level} 級超過 maxLevel`));
      Object.values(value.byLevel).filter(text => /[<{}]|\*\*|\[\[/.test(text)).forEach(text => errors.push(`${classDef.file}：values.${name} 的文字不可含標記：${text}`));
      continue;
    }
    // { formula, format }：format 由 schema 確認含 {}，公式檢查同字串公式。
    const stripped = (value.formula ?? value).replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (all, token) => {
      if ((!valueNames.has(token) && !ABILITY_MODIFIERS.includes(token)) || token === name || textValues.has(token)) errors.push(`${classDef.file}：values.${name} 引用了不存在的數值 {${token}}`);
      return "1";
    });
    if (!/^[0-9d+\-*/(), ]+$/.test(stripped.replace(/\b(?:max|min|floor|ceil)\(/g, "("))) errors.push(`${classDef.file}：values.${name} 只能使用數字、d、四則運算、max()／min()／floor()／ceil() 與 {數值}`);
  }
  const sources = [{ owner: classDef, features: classDef.features }, ...classDef.subclasses.map(subclass => ({ owner: subclass, features: subclass.features }))];
  const classActions = new Map(classDef.features.flatMap(getActions).map(action => [action.key, action]));
  for (const { owner, features } of sources) {
    if ((owner.reference || owner.referenceEn) && (owner.pack !== "private" || !features[0]?.id)) {
      errors.push(owner.file + "：子職簡介只適用於第一項能力有 ID 的私人子職");
    }
    const available = owner === classDef ? sources.flatMap(source => source.features) : [...classDef.features, ...features];
    let previousLevel = 0;
    features.forEach((feature, index) => {
      const where = `${owner.file} features[${index}]${feature.name ? `（${feature.name}）` : ""}`;
      if (feature.level < previousLevel) errors.push(`${where}：能力須依等級排列`);
      previousLevel = feature.level;
      if (feature.level > classDef.maxLevel) errors.push(`${where}：等級超過職業的 maxLevel ${classDef.maxLevel}`);
      if (owner !== classDef && feature.level < classDef.subclassLevel) errors.push(`${where}：子職能力等級低於 subclassLevel`);
      if (owner !== classDef && feature.type) errors.push(`${where}：子職能力不可使用 type`);
      if (feature.subclassIntro && (owner === classDef || feature !== owner.features[0] || feature.name || feature.id)) {
        errors.push(where + "：subclassIntro 只適用於子職開頭無名的介紹段落");
      }
      if ((feature.reference || feature.referenceEn) && (owner.pack !== "private" || !feature.id)) {
        errors.push(where + "：reference、referenceEn 只適用於有 ID 的私人能力");
      }
      if (feature.id) claim(featureIds, feature.id, where, "能力 ID");
      // 子職可在自己的內容包補充主職按鈕。轉成既有的 append，沿用子職與等級判斷。
      if (feature.appendTo) {
        for (const key of feature.appendTo) {
          const action = classActions.get(key);
          if (owner === classDef || !action) errors.push(`${where}：appendTo 只可從子職指向主職按鈕（${key}）`);
          else if (action.selectedOptionOnly || action.presentation?.details || action.tabletopHidden) {
            errors.push(`${where}：appendTo 的按鈕「${key}」不顯示一般動作說明`);
          } else if (action.append?.includes(feature.id)) errors.push(`${where}：appendTo 與按鈕「${key}」的 append 重複`);
          else action.append = [...(action.append || []), feature.id];
        }
        delete feature.appendTo;
      }
      for (const key of ["advantage", "advantageWhileCapable"]) {
        (feature[key] || []).filter(target => !loadRollModeTargets().includes(target))
          .forEach(target => errors.push(`${where}：${key} 不認得檢定「${target}」`));
      }
      checkHints(feature, where, available, feature, features.slice(0, index));
      for (const option of feature.options || []) {
        checkHints(option, `${where} 選項 ${option.id}`, available, feature);
        const notes = [option.attackNote, ...Object.values(option.attackNoteByLevel || {})];
        for (const note of Object.keys(option.attackNoteDisplay || {})) {
          if (!notes.includes(note)) errors.push(`${where} 選項 ${option.id}：attackNoteDisplay 的「${note}」不是這個選項的攻擊備註`);
        }
      }
      if (feature.options && !feature.choose) errors.push(`${where}：有 options 時須寫 choose`);
      const counts = feature.choose?.byLevel;
      if (feature.choose && (!feature.options || (counts ? Math.max(...Object.values(counts)) : feature.choose) > feature.options.length)) errors.push(`${where}：choose 超過選項數`);
      if (counts && (Math.min(...Object.keys(counts)) !== feature.level || Math.max(...Object.keys(counts)) > classDef.maxLevel)) {
        errors.push(where + "：choose.byLevel 須從能力等級開始，且不超過 maxLevel");
      }
      if (feature.choose && feature.choose !== 1 && (feature.choiceGroup || feature.changeOn || feature.actions
        || feature.options?.some(option => option.attackNote || option.featChoice || option.grants || option.resistances || option.stateGrants))) {
        errors.push(where + "：複選只支援選項各自的說明、動作與提示");
      }
      const hasPool = key => {
        const pool = findResource(available, key, feature.level);
        return pool && (!pool.kind || pool.kind === "uses");
      };
      if (feature.stateChoice) {
        const { state, choices } = feature.stateChoice;
        const changeLevel = feature.stateChoice.changeFromLevel;
        if (changeLevel && (changeLevel <= feature.level || changeLevel > classDef.maxLevel)) {
          errors.push(where + "：changeFromLevel 須高於能力等級且不超過 maxLevel");
        }
        if (!feature.id || feature.id.length > 100 || !feature.name || !available.some(item => item.id === state && item.state)) errors.push(where + "：狀態選擇須有 ID、名稱及可用的職業狀態");
        if (new Set(choices.map(choice => choice.id)).size !== choices.length) errors.push(where + "：狀態選項 ID 重複");
        if (feature.stateChoice.pointsPerChoice) {
          const start = feature.state?.start;
          if (state !== feature.id || start?.cost || findResource(available, start?.resource, feature.level)?.kind !== "points"
            || feature.stateChoice.changeOn || choices.length > 5 || choices.some(choice => choice.resourceCost || (state + "-" + choice.id).length > 100)) {
            errors.push(where + "：逐項消耗點數須搭配本能力的點數池，每項消耗 1 點，最多 5 項");
          }
        }
        if (choices.some(choice => choice.resourceCost)) {
          const start = available.find(item => item.id === state)?.state?.start;
          if (!hasPool(start?.resource) || start.cost
            || feature.stateChoice.changeOn || choices.every(choice => choice.resourceCost)
            || features.some(item => item !== feature && item.stateChoice?.state === state && item.stateChoice.choices.some(choice => choice.resourceCost))) {
            errors.push(where + "：只有一組啟動選擇能改變次數消耗，須保留一般選項並使用次數資源");
          }
        }
        for (const choice of choices) {
          if (choice.castSpell) {
            choice.castSpellKey = `grant:${feature.id}:${choice.castSpell}`;
            if (!spells.get(choice.castSpell)?.level || choice.excludeSelf || choice.castSpellKey.length > 100) {
              errors.push(where + "：狀態選項須指定有環法術供自己施放，來源識別不得超過 100 字");
            }
          }
          if (choice.grantsFromLevel && (!choice.grants || choice.grantsFromLevel <= feature.level || choice.grantsFromLevel > classDef.maxLevel)) {
            errors.push(where + "：grantsFromLevel 需要 grants 且須高於能力等級、不超過 maxLevel");
          }
          if (choice.excludeSelf && choice.grants) errors.push(where + "：只對他人生效的選項不能另給自己效果");
          for (const target of choice.grants?.advantage || []) {
            if (!loadRollModeTargets().includes(target)) errors.push(`${where} 狀態選項 ${choice.id}：advantage 的「${target}」不是技能 ID、「先攻」或豁免`);
          }
        }
      }
      const benefit = feature.stateBenefit;
      if (benefit) {
        if ((benefit.turnDamage || benefit.saveReroll) && (!feature.id || feature.id.length > 60 || !feature.summary
          || [benefit.once, benefit.turnDamage, benefit.saveReroll].filter(Boolean).length !== 1)) {
          errors.push(where + "：單次標記需要獨立的能力 ID（60 字以內）及 summary");
        }
        if (benefit.saveReroll?.progression && !classDef.progression?.[benefit.saveReroll.progression]) errors.push(where + "：找不到重擲加值的進程欄位");
        if (benefit.turnDamage?.progression) checkDiceProgression(classDef, benefit.turnDamage.progression, feature.level, where, errors, true);
        if (!available.some(item => item.id === benefit.state && item.state)) errors.push(where + "：找不到對應的職業狀態");
        if ((benefit.rollLabel || benefit.once || benefit.healingOnEnd) && !feature.summary) errors.push(where + "：狀態卡需要 summary");
        if (benefit.healingOnEnd && features.some(item => item !== feature && item.stateBenefit?.state === benefit.state && item.stateBenefit.healingOnEnd)) {
          errors.push(where + "：每個狀態只支援一項結束治療");
        }
        if (benefit.once && (feature.id.length > 60 || !feature.actions?.some(action => action.while === benefit.state))) {
          errors.push(where + "：單次使用需要 60 字以內的能力 ID 與對應狀態的動作");
        }
      }
      if ((feature.changeOn || feature.choiceGroup || feature.optionStyle) && !feature.options) errors.push(`${where}：changeOn／choiceGroup／optionStyle 只用於有 options 的能力`);
      if (feature.optionTab && (!feature.choose?.byLevel || feature.optionStyle)) errors.push(`${where}：optionTab 只用於 choose.byLevel 的複選，且不可另寫 optionStyle`);
      if (feature.choiceName && !feature.options && !feature.select) errors.push(`${where}：choiceName 只用於有 options 或 select 的能力`);
      if (feature.changeOn && feature.choiceGroup) errors.push(`${where}：changeOn 已自動標記選擇組，不必再寫 choiceGroup`);
      if (feature.restRoll) {
        const { even, odd } = feature.restRoll;
        if (feature.changeOn !== "longRest" || feature.choose !== 1 || feature.options?.length !== 2
          || even === odd || !feature.options.every(option => option.id === even || option.id === odd)) {
          errors.push(where + "：restRoll 須為長休時二選一，偶數及奇數各對應不同的選項 ID");
        }
      }
      (feature.options || []).forEach(option => claim(persistedIds, option.id, where, "選項 ID"));
      if (feature.actions && (feature.options || []).some(option => option.actions)) errors.push(`${where}：能力層與選項層的 actions 只能擇一`);
      for (const part of feature.parts || []) {
        claim(featureIds, part.id, where, "子能力 ID");
        if (part.state && (part.actions?.length !== 1 || !part.actions[0].state || !hasPool(part.actions[0].resource)
          || part.actions[0].cost || part.actions[0].while || part.id.length > 100)) {
          errors.push(where + "：限時子能力須有一項消耗一次資源的啟動動作");
        }
        if (/^#/m.test(part.text) || /^#/m.test(part.tabletop || "")) errors.push(`${where} 子能力 ${part.name}：子能力的文字不可使用「#### 」小節`);
        if (new Set((part.actions || []).map(action => action.resource)).size > 1) errors.push(`${where} 子能力 ${part.name}：按鈕消耗的資源須相同（標題的消耗字樣只有一種）`);
      }
      if (feature.state && (!feature.id || !feature.name)) errors.push(`${where}：state 需要有 ID 與名稱的能力`);
      const start = feature.state?.start;
      const parent = feature.state?.while;
      if (feature.state?.reapply && (start || parent || feature.state.concentration || feature.stateChoice?.state !== feature.id)) {
        errors.push(where + "：reapply 需要無消耗、無須專注且有啟動選項的獨立狀態");
      }
      if (feature.state?.restart && ((!hasPool(start?.resource) && !feature.state.targetLabel && !feature.stateChoice?.pointsPerChoice && !feature.state.ward) || parent || start?.withState || feature.state.concentration || feature.state.castSpell)) {
        errors.push(where + "：restart 需要消耗使用次數且無須專注的獨立狀態");
      }
      if (start?.restoreWithSlot && (!hasPool(start.resource) || start.withState || start.cost)) {
        errors.push(where + "：用法術位恢復次數須指定可用的獨立啟動次數");
      }
      const recovery = start?.restoreWith && findResource(available, start.restoreWith, feature.level);
      if (start?.restoreWith && (!hasPool(start.resource) || (start.restoreCost ? recovery?.kind !== "points" : !hasPool(start.restoreWith))
        || start.resource === start.restoreWith || start.withState || start.cost || start.restoreWithSlot)) {
        errors.push(where + "：恢復啟動次數須指定兩個不同的次數資源，或以 restoreCost 指定點數池");
      }
      if (feature.state?.concentration && (feature.state.endsConcentration || start?.withState || parent || feature.id.length > 100)) {
        errors.push(where + "：需要專注的狀態須獨立啟動，ID 不超過 100 字，且不可同時禁止專注");
      }
      if (feature.state?.castSpell) {
        const spellId = feature.state.castSpell.id;
        const grant = feature.spells?.find(item => item.id === spellId);
        const spell = spells.get(spellId);
        if (!grant || grant.resource || grant.ritualOnly || (grant.level ?? feature.level) > feature.level
          || !spell?.level || spell.concentration || !hasPool(start?.resource) || start.cost || start.withState
          || feature.state.blocksCasting || !feature.actions?.some(action => action.state && action.mode === "bonus")) {
          errors.push(where + "：狀態施法需要附贈動作、啟動次數及同級給予的非專注有環法術");
        }
      }
      if (parent && (start?.withState || !available.some(item => item.id === parent && item.level <= feature.level
        && item.state && !item.state.while && !item.state.start?.withState))) {
        errors.push(where + "：state.while 需要同級或較低等級的獨立狀態");
      }
      if (start?.withState && (!hasPool(start.resource) || feature.id.length > 100 || start.requires || start.cost
        || !available.some(item => item.id === start.withState && item.level <= feature.level && item.state
          && !item.state.start?.withState && item.state.start?.resource !== start.resource))) {
        errors.push(where + "：一併啟動的狀態需要可用的主狀態和獨立次數資源");
      }
      if (feature.state?.zeroHpReaction && !hasPool(feature.state.zeroHpReaction.resource)) errors.push(where + "：找不到反應所需次數資源");
      if (feature.zeroHpRecovery && !hasPool(feature.resource?.key)) errors.push(where + "：歸零回復須使用本能力的次數資源");
      getActions(feature).forEach(action => {
        if (action.effect) checkActionEffect(action, feature, classDef, owner === classDef ? features : available, where, errors);
        if (action.checkBonusOnly && (action.mode !== "action" || action.effect?.kind !== "bonus" || !action.resource
          || action.requiresCapacity || action.while || action.tabletopAlso)) {
          errors.push(where + "：checkBonusOnly 只用於不需動作、消耗資源的檢定加骰");
        }
        if (action.spendOnSuccess && (!action.checkBonusOnly || action.freeRoll || action.extraResource)) {
          errors.push(where + "：spendOnSuccess 限使用單一資源的 checkBonusOnly 檢定加骰，不能搭配免費擲骰");
        }
        if (action.endConditions && (!hasPool(action.resource) || action.state || action.cost || action.effect
          || action.healingDie || action.restoreWith || action.restoreWithSlot || action.druidOperation)) {
          errors.push(where + "：解除狀態動作須消耗一次職業資源，不能與其他結算方式並用");
        }
        if (action.whileChoice && !available.some(entry => entry.stateChoice?.state === action.while
          && entry.stateChoice?.choices.some(choice => choice.id === action.whileChoice))) errors.push(where + "：找不到動作所需的狀態選項");
        if (action.restoreWithSlot && (!hasPool(action.resource) || action.restoreWith || action.cost || action.state || action.druidOperation)) {
          errors.push(where + "：動作的 restoreWithSlot 需要一次消耗一次的獨立資源");
        }
        if ((action.restorePactSlots || action.restoreSlotBank) && classDef.spellcasting?.progression !== "pact") {
          errors.push(where + "：restorePactSlots 與 restoreSlotBank 只用於契約魔法的職業");
        }
        if (action.restorePactSlots && (!hasPool(action.resource) || !valueNames.has(action.restorePactSlots) || textValues.has(action.restorePactSlots)
          || action.effect || action.cost || action.state || action.restoreWith || action.restoreWithSlot || action.endConditions || action.healingDie)) {
          errors.push(where + "：restorePactSlots 須指定數值公式，並消耗一次獨立資源，不能與其他結算方式並用");
        }
        if ((action.healingDie || action.restoreWith) && (!hasPool(action.resource) || action.state || action.cost
          || (action.restoreWith && (action.healingDie || action.restoreWith === action.resource || (action.restoreCost
            ? findResource(available, action.restoreWith, feature.level)?.kind !== "points" : !hasPool(action.restoreWith)))))) {
          errors.push(where + "：治療與恢復動作需要可用的獨立次數資源");
        }
        if (action.state && !(feature.state && feature.actions?.includes(action))
          && !feature.parts?.some(part => part.state && part.actions?.includes(action))) errors.push(`${where}：action.state 只用於同一個有 state 的能力`);
        if (action.while && (!available.some(item => item.id === action.while && item.state || Object.values(item.surgeTable?.states || {}).some(state => state.id === action.while)) || (action.state && action.while !== parent))) {
          errors.push(`${where}：action.while 須指向現有狀態，啟動時須與 state.while 一致`);
        }
        if (action.cost && !action.resource) errors.push(`${where}：action.cost 需要指定 resource`);
        if (action.source) errors.push(`${where}：動作 ${action.key} 的 source 只用於魔能祈喚附錄的小節`);
        if (action.selectedOptionOnly && !(feature.actions || []).includes(action)) errors.push(`${where}：selectedOptionOnly 只用於能力層的按鈕`);
        if (action.selectedOptionOnly && !feature.options) errors.push(`${where}：selectedOptionOnly 的能力須有 options`);
        if (action.tabletopAlso === action.mode) errors.push(`${where}：動作 ${action.key} 的 tabletopAlso 與 mode 相同`);
        claim(persistedIds, action.key, where, "動作 key");
        (action.legacyKeys || []).forEach(key => claim(persistedIds, key, where, "舊動作 key"));
        Object.keys(action.label?.byLevel || {}).map(Number).filter(level => level < (action.level ?? feature.level) || level > classDef.maxLevel)
          .forEach(level => errors.push(`${where}：動作 ${action.key} 的 label.byLevel ${level} 級不可低於按鈕出現等級或超過 maxLevel`));
      });
      for (const resource of getFeatureResources(feature)) {
        claim(persistedIds, resource.key, where, "資源 key");
        const stages = resource.uses?.byLevel;
        if (stages && (Math.min(...Object.keys(stages)) > feature.level || Math.max(...Object.keys(stages)) > classDef.maxLevel)) {
          errors.push(where + "：資源上限須涵蓋取得能力的等級且不得超過職業等級上限");
        }
        if (typeof resource.uses === "string" && (!valueNames.has(resource.uses) || textValues.has(resource.uses))) errors.push(`${where}：resource.uses「${resource.uses}」不是特性表欄位或數值公式`);
        for (const match of (resource.note || "").matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)) {
          if (!valueNames.has(match[1]) || textValues.has(match[1])) errors.push(`${where}：resource.note 引用了不存在的數值 {${match[1]}}`);
        }
        const restChoice = resource.restChoice;
        if (restChoice && (!valueNames.has(restChoice.budget) || textValues.has(restChoice.budget))) errors.push(`${where}：resource.restChoice.budget「${restChoice.budget}」不是特性表欄位或數值公式`);
        if (restChoice && (restChoice.restores === "points") !== Boolean(restChoice.target)) errors.push(`${where}：resource.restChoice 恢復點數（restores: points）時須寫 target，恢復法術位時不寫`);
        if (restChoice?.maxSlotLevel && restChoice.restores !== "spellSlots") errors.push(`${where}：resource.restChoice.maxSlotLevel 只用於恢復法術位`);
        Object.keys(resource.recoverByLevel || {}).map(Number).filter(level => level <= feature.level || level > classDef.maxLevel)
          .forEach(level => errors.push(`${where}：resource.recoverByLevel 的 ${level} 級須高於能力等級且不超過 maxLevel`));
      }
      if (feature.freeCast && !findResource(allFeatures, feature.freeCast.resource)) {
        errors.push(`${where}：freeCast.resource「${feature.freeCast.resource}」不是本職業能力的 resource.key`);
      }
      // behavior 排版 text 中標題寫成「#### 標題 {#名稱}」的小節：須有且只有一個（名稱不符或寫在其他欄位時由渲染報錯）。
      if (feature.behavior && !fs.existsSync(path.join(__dirname, "behaviors", `${feature.behavior}.js`))) errors.push(`${where}：找不到 tools/class-content/behaviors/${feature.behavior}.js`);
      if (feature.behavior && (feature.text || "").split(/\r?\n/).filter(line => /^#### /.test(line) && line.trimEnd().endsWith(`{#${feature.behavior}}`)).length !== 1) {
        errors.push(`${where}：behavior: ${feature.behavior} 的 text 須有一個「#### 標題 {#${feature.behavior}}」小節`);
      }
      const choiceSpells = (feature.spellsByChoice?.choices || []).flatMap(choice => choice.spells);
      for (const spell of [...(feature.spells || []), ...choiceSpells]) {
        if (!spells.get(spell.id)?.site) errors.push(`${where}：法術 ID「${spell.id}」不存在或沒有網站版`);
        if (spell.restoreWith) {
          const source = findResource(owner === classDef ? features : available, spell.restoreWith, spell.level ?? feature.level);
          if (!source || (source.kind && source.kind !== "uses") || !spells.get(spell.id)?.level) {
            errors.push(`${where}：法術 ${spell.id} 的 restoreWith 需要取得時可用的次數資源及一環以上法術`);
          }
        }
        if (spell.resource) {
          const pool = findResource(owner === classDef ? features : available, spell.resource, spell.level ?? feature.level);
          if (!pool || pool.kind === "counter") errors.push(`${where}：法術 ${spell.id} 找不到取得時可用的職業資源「${spell.resource}」`);
          if (spell.freeUses || spell.ritualOnly || spell.ritualAllowed !== undefined) errors.push(`${where}：法術 ${spell.id} 使用職業資源時不可另設免費次數或儀式`);
          if (pool) spell.costLabel = `${spell.cost ?? 1} ${pool.kind === "points" ? "點" : "次"}${pool.label}`;
          const original = spells.get(spell.id);
          if (spell.noConcentration && !original?.concentration) errors.push(`${where}：${spell.id} 原本就不需要專注`);
          if (spell.endsOn) {
            spell.stateId = `grant:${feature.id}:${spell.id}`;
            if (!feature.id || spell.stateId.length > 100 || !feature.spells?.includes(spell)) {
              errors.push(`${where}：${spell.id} 的狀態須由有 ID 的能力固定給予，狀態 ID 不可超過 100 字`);
            }
          }
          // 只替這個來源組網站版說明，法術目錄、其他來源與查閱版仍保留原本的規則。
          if ((spell.noComponents || spell.noConcentration || spell.durationMinutes || original?.ritual) && original?.site) {
            const header = headerText({ ...original, ritual: false, components: spell.noComponents ? ["無"] : original.components,
              concentration: original.concentration && !spell.noConcentration,
              duration: spell.durationMinutes ? { minutes: spell.durationMinutes } : original.duration },
              spell.noComponents ? { ...original.site, material: undefined } : original.site);
            spell.description = header + "\n\n" + original.site.body;
            if (original.site.tabletop) spell.tabletopDescription = header + "\n\n" + original.site.tabletop;
          }
        }
        if (spell.materialFree && !spells.get(spell.id)?.components.includes("M")) errors.push(`${where}：${spell.id} 沒有材料成分，不需寫 materialFree`);
        if (spell.concentrationFree) {
          spell.concentrationFree.stateId = `grant:${feature.id}:${spell.id}`;
          if (!spells.get(spell.id)?.concentration) errors.push(`${where}：${spell.id} 原本就不需要專注`);
          if (!feature.id || spell.concentrationFree.stateId.length > 100 || !feature.spells?.includes(spell)) {
            errors.push(`${where}：${spell.id} 的免專注狀態須由有 ID 的能力固定給予，狀態 ID 不可超過 100 字`);
          }
        }
        if (spell.ritualOnly && (!spells.get(spell.id)?.ritual || spell.ritualAllowed === false || spell.freeUses !== undefined)) errors.push(`${where}：${spell.id} 的 ritualOnly 只適用於允許儀式且沒有免費次數的儀式法術`);
        if (spell.ritualAllowed === false && !spells.get(spell.id)?.ritual) errors.push(`${where}：${spell.id} 不是儀式法術，不需寫 ritualAllowed`);
        if (owner === classDef) {
          // 在這裡決定完整的持久化鍵，ID 基準與網站使用同一個值。
          spell.sourceKey ??= `class-${feature.id}-${spell.id}`;
          claim(spellSourceKeys, spell.sourceKey, where, "職業法術來源鍵");
        } else if (spell.sourceKey) errors.push(`${where}：法術 ${spell.id} 的 sourceKey 只供主職沿用舊存檔`);
        if (typeof spell.freeUses === "string" && (!valueNames.has(spell.freeUses) || textValues.has(spell.freeUses))) errors.push(`${where}：法術 ${spell.id} 的 freeUses「${spell.freeUses}」不是特性表欄位或數值公式`);
        if (spell.level !== undefined && (spell.level < feature.level || spell.level > classDef.maxLevel)) errors.push(`${where}：法術 ${spell.id} 的 level 須介於能力等級與 maxLevel 之間`);
      }
      // 子職法術的來源識別碼（subclass-職業-名稱-…）會寫進存檔；依選項給予的法術讀取 index.html 的下拉選單。
      if ((feature.spellsByChoice || feature.spellSourceKey) && owner === classDef) errors.push(`${where}：spellsByChoice／spellSourceKey 只用於子職能力`);
      if (feature.spellSourceKey && !feature.spells && !feature.spellsByChoice) errors.push(`${where}：spellSourceKey 只用於有 spells／spellsByChoice 的能力`);
      if (feature.surgeTable) {
        const { rows, states, turnMarker } = feature.surgeTable;
        const has = key => Object.hasOwn(states, key);
        if (!has(turnMarker) || rows.at(-1).through !== 100 || rows.some((row, i) => i && row.through <= rows[i - 1].through)) {
          errors.push(where + "：百分表須依序涵蓋 1–100 並指定回合紀錄");
        }
        for (const entry of rows.flatMap(row => [row, ...(row.options || [])])) {
          if (entry.state && !has(entry.state) || entry.allStates?.some(key => !has(key))) errors.push(where + "：找不到表中狀態");
          if (entry.spellId && !spells.has(entry.spellId)) errors.push(where + "：找不到表中法術 " + entry.spellId);
        }
        for (const state of Object.values(states)) {
          if (!state.id.startsWith(classDef.id + "-")) errors.push(where + "：表中狀態 ID 需要職業前綴");
          claim(persistedIds, state.id, where, "狀態 ID");
        }
      }
      if (feature.castForSpellPoints && !available.some(entry => entry.id === feature.castForSpellPoints
        && entry.level <= feature.level && entry.separateSpellSource && entry.spells)) {
        errors.push(where + "：點數施法需要已取得且有獨立來源的固定法術");
      }
      if (feature.separateSpellSource && (owner === classDef || !(feature.spells || feature.spellsByChoice))) {
        errors.push(where + "：separateSpellSource 只用於給予法術的子職能力");
      }
      if (feature.wildShapeSpells && (classDef.id !== "druid" || !feature.separateSpellSource || !feature.spells)) {
        errors.push(where + "：wildShapeSpells 須為德魯伊子職的固定法術，並以 separateSpellSource 保留施法來源");
      }
      if (feature.spells && feature.spellsByChoice) errors.push(`${where}：spells 與 spellsByChoice 只能擇一`);
      if (feature.spellsByChoice) {
        const { control, choices } = feature.spellsByChoice;
        const values = choices.map(choice => choice.value);
        if (new Set(values).size !== values.length) errors.push(`${where}：spellsByChoice 的選項值重複`);
        const options = getIndexSelectValues(control);
        if (!options) errors.push(`${where}：index.html 找不到下拉選單 #${control}`);
        else values.filter(value => !options.has(value)).forEach(value => errors.push(`${where}：下拉選單 #${control} 沒有選項值「${value}」`));
      }
      // 可收合小節：不可再有小節；跑團說明與總覽讀取整段，寫 tabletop／summary 會漏掉可收合小節。
      for (const item of feature.collapsible || []) {
        if (/^#/m.test(item.text)) errors.push(`${where} 可收合小節 ${item.name}：文字不可使用「#### 」小節`);
      }
      if (feature.collapsible && (feature.tabletop || feature.summary)) errors.push(`${where}：有 collapsible 的能力不可寫 tabletop／summary`);
      // 下拉選擇卡片：ID 與能力的選項 ID 共用命名空間；跑團說明與總覽讀取整段（含卡片說明），故不可寫 tabletop／summary。
      if (feature.select) {
        claim(persistedIds, feature.select.id, where, "下拉選單 ID");
        const values = feature.select.choices.map(choice => choice.value);
        const fallbackSave = feature.select.fallbackSave;
        if (fallbackSave && (!feature.grants?.saves?.includes(fallbackSave) || values.some(value =>
          !["str", "dex", "con", "int", "wis", "cha"].includes(value) || feature.grants.saves.includes(value)))) {
          errors.push(where + "：替代豁免須對應固定豁免熟練，且只能選擇不同的豁免");
        }
        if ((feature.select.castManifestation || feature.select.rollTable) && (values.length > 30 || !feature.select.id.startsWith(classDef.id + "-select-")
          || feature.select.id.length > 120 || values.some(value => value.length > 200))) {
          errors.push(where + "：擲表限 30 項，ID 須用職業-select-前綴且不超過 120 字，選項值不超過 200 字");
        }
        if (new Set(values).size !== values.length) errors.push(`${where}：下拉選單 ${feature.select.id} 的選項值重複`);
        if (/^#/m.test(feature.select.text || "")) errors.push(`${where}：下拉選擇卡片的文字不可使用「#### 」小節`);
        if (feature.tabletop || feature.summary) errors.push(`${where}：有 select 的能力不可寫 tabletop／summary`);
      }
      // 選擇（picks）與固定獲得（grants）：數量、範圍與存檔欄位。
      checkPicks(classDef, feature, where, errors, id => claim(persistedIds, id, where, "選擇欄位 ID"));
      // 自選法術（spellChoices）：存檔鍵與其他欄位共用命名空間；法術書只有法師有。
      if (feature.spellChoices) {
        getSpellChoiceKeys(feature).forEach(key => {
          claim(persistedIds, key, where, "自選法術存檔鍵");
          claim(spellSourceKeys, key, where, "職業法術來源鍵");
        });
        if (feature.spellChoices.from === "spellbook" && classDef.id !== "wizard") errors.push(`${where}：spellChoices.from: spellbook 只用於法師`);
        if (feature.spellChoices.recover && feature.spellChoices.use !== "once") errors.push(`${where}：spellChoices.recover 只用於 use: once`);
        const { defaultCantrip, rings, from, use, castingTime } = feature.spellChoices;
        if (defaultCantrip || rings.includes(0)) {
          const spell = spells.get(defaultCantrip);
          if (!spell?.site || spell.level !== 0 || !spell.classes.includes(classDef.id)) errors.push(`${where}：spellChoices.defaultCantrip 須指定有網站版的本職戲法`);
          if (from !== "class" || use !== "at-will" || castingTime || rings.length !== 1 || rings[0] !== 0) {
            errors.push(`${where}：預設戲法限本職法表、隨意施放、rings: [0]，不可限制施法時間`);
          }
        }
        if (classDef.spellcasting.progression === "none") errors.push(`${where}：不施法的職業不可寫 spellChoices`);
      }
      // 升級額外戲法選單的標籤：網站由 classRules 的 cantripChoices 取得，須和文字裡的粗體標籤一致
      // （有名稱的能力看 afterFeatChoice，無名補充段落看 text），且該等級的特性表戲法數須比前一級多。
      if (feature.cantripChoiceLabel) {
        const labelText = feature.name ? feature.afterFeatChoice : feature.text;
        if (!labelText?.includes(`**${feature.cantripChoiceLabel}`)) errors.push(`${where}：${feature.name ? "afterFeatChoice" : "text"} 須以粗體寫出 cantripChoiceLabel「${feature.cantripChoiceLabel}」`);
        const cantripsAt = level => Object.entries(classDef.progression?.cantrips?.byLevel || {})
          .filter(([at]) => Number(at) <= level).sort((a, b) => Number(a[0]) - Number(b[0])).map(([, value]) => value).pop() ?? 0;
        if (!(cantripsAt(feature.level) > cantripsAt(feature.level - 1))) errors.push(`${where}：cantripChoiceLabel 的等級 ${feature.level} 戲法數沒有增加`);
        if (classDef.features.filter(item => item.cantripChoiceLabel && item.level === feature.level).length > 1) errors.push(`${where}：同一等級只能有一個 cantripChoiceLabel`);
      }
      // 插入點：DOM ID 與選項、下拉選單 ID 同在職業頁上，不可重複。
      if (feature.mount) claim(persistedIds, feature.mount.id, where, "插入點 ID");
      const partTexts = (feature.parts || []).flatMap(part => [part.text, part.tabletop, part.summary]);
      const actionTexts = getActions(feature).flatMap(action => (action.presentation?.details || []).map(detail => detail.text));
      const collapsibleTexts = (feature.collapsible || []).map(item => item.text);
      for (const text of [feature.text, feature.tabletop, feature.summary, feature.attackSummary, feature.afterFeatChoice, feature.select?.text, ...collapsibleTexts, ...partTexts, ...actionTexts, ...(feature.options || []).flatMap(option => [option.text, option.summary])].filter(Boolean)) {
        for (const match of text.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\|/g)) {
          if (!valueNames.has(match[1])) errors.push(`${where}：文字引用了不存在的數值 {${match[1]}|…}`);
        }
      }
    });
  }
  // 附錄小節：ID 與能力共用命名空間；沒有能力等級可沿用，按鈕須寫 level。
  (classDef.appendix || []).forEach((item, index) => {
    const where = `${classDef.file} appendix[${index}]（${item.name}）`;
    if (item.parts && /^#/m.test(item.text || "")) errors.push(`${where}：有 parts 時 text 不可使用「#### 」小節（小節寫在 parts）`);
    if (item.kind && !item.parts) errors.push(`${where}：kind 附錄的選項須寫成 parts`);
    if (item.kind === "invocations" && classDef.id !== "warlock") errors.push(`${where}：invocations 只用於契術師`);
    if (item.kind === "metamagic" && classDef.id !== "sorcerer") errors.push(`${where}：metamagic 只用於術士`);
    if (item.kind && classDef.appendix.filter(other => other.kind === item.kind).length > 1) errors.push(`${where}：kind「${item.kind}」重複`);
    const partNames = new Set();
    for (const part of item.parts || []) {
      if (part.id) claim(featureIds, part.id, where, "附錄小節 ID");
      // 魔能祈喚的小節都要有 ID：網站判斷特定祈喚一律用 ID（勾選框 ID 是小節序號，見 class-id-baseline.json 的 invocations）。
      if (item.kind === "invocations" && !part.id) errors.push(`${where} 附錄小節 ${part.name}：魔能祈喚須寫 id`);
      for (const name of [part.name, part.formerName].filter(Boolean)) {
        if (partNames.has(name)) errors.push(`${where}：附錄小節名稱「${name}」重複`);
        partNames.add(name);
      }
      if (part.detail && part.prerequisite) errors.push(`${where} 附錄小節 ${part.name}：detail 與 prerequisite 只能擇一`);
      // 超魔法的消耗（跑團「使用」扣術法點）：只有 kind: metamagic 的小節寫，每個都要寫，標題文字 detail 要和它一致。
      if (part.cost !== undefined && item.kind !== "metamagic") errors.push(`${where} 附錄小節 ${part.name}：cost 只用於 kind: metamagic 的附錄`);
      if (Boolean(part.metamagic) !== (item.kind === "metamagic")) errors.push(`${where} 附錄小節 ${part.name}：超魔法須寫 metamagic（施法時的效果），其他附錄不可寫`);
      if (part.metamagic && item.parts.some(other => other !== part && other.metamagic === part.metamagic)) errors.push(`${where} 附錄小節 ${part.name}：metamagic「${part.metamagic}」重複`);
      if (item.kind === "metamagic" && part.cost === undefined) errors.push(`${where} 附錄小節 ${part.name}：超魔法須寫 cost（消耗的術法點）`);
      if (item.kind === "metamagic" && part.cost !== undefined && part.detail !== `－消耗：${part.cost} 術法點`) errors.push(`${where} 附錄小節 ${part.name}：detail 須寫成「－消耗：${part.cost} 術法點」（與 cost 一致）`);
      if (part.level > classDef.maxLevel) errors.push(`${where} 附錄小節 ${part.name}：level 超過 maxLevel`);
      if (part.spell && !spells.get(part.spell.id)?.site) errors.push(`${where} 附錄小節 ${part.name}：法術 ID「${part.spell.id}」不存在或沒有網站版`);
      // 魔能祈喚的先決祈喚、給予與跑團提示（只用於 kind: invocations）。
      ["requires", "grants", "summary", "hint", "hints", "spell", "cantripTarget", "formerName"].filter(field => part[field] !== undefined && item.kind !== "invocations")
        .forEach(field => errors.push(`${where} 附錄小節 ${part.name}：${field} 只用於 kind: invocations 的附錄`));
      if (part.requires !== undefined) {
        const required = (item.parts || []).find(other => other.id === part.requires);
        if (!required || required === part) errors.push(`${where} 附錄小節 ${part.name}：requires「${part.requires}」須是同一份附錄另一個小節的 id`);
        else if (!(part.prerequisite || "").includes(`「${required.name}」`)) errors.push(`${where} 附錄小節 ${part.name}：prerequisite 須寫出先決祈喚「${required.name}」`);
      }
      (part.grants?.advantage || []).filter(target => !loadRollModeTargets().includes(target))
        .forEach(target => errors.push(`${where} 附錄小節 ${part.name}：grants.advantage 的「${target}」不是技能 ID、「先攻」、豁免或「專注」等目標`));
      checkHints(part, `${where} 附錄小節 ${part.name}`, allFeatures);
      if (part.summary && !part.hint && !part.hints) errors.push(`${where} 附錄小節 ${part.name}：summary 只給跑團提示用，須同時寫 hint 或 hints`);
      for (const match of [part.text, part.summary || ""].join("\n").matchAll(/\{([A-Za-z][A-Za-z0-9]*)\|/g)) {
        if (!valueNames.has(match[1])) errors.push(`${where} 附錄小節 ${part.name}：文字引用了不存在的數值 {${match[1]}|…}`);
      }
      for (const action of part.actions || []) {
        if (action.effect) errors.push(`${where} 附錄小節 ${part.name}：附錄小節的動作不支援 effect`);
        if (action.source === "invocation" && item.kind !== "invocations") errors.push(`${where} 附錄小節 ${part.name}：source: invocation 只用於 kind: invocations 的附錄`);
        if (action.selectedOptionOnly) errors.push(`${where} 附錄小節 ${part.name}：附錄小節的動作不支援 selectedOptionOnly`);
        claim(persistedIds, action.key, where, "動作 key");
        (action.legacyKeys || []).forEach(key => claim(persistedIds, key, where, "舊動作 key"));
        if (action.level === undefined) errors.push(`${where} 附錄小節 ${part.name}：動作 ${action.key} 須寫 level（附錄沒有等級）`);
        if (action.append) errors.push(`${where} 附錄小節 ${part.name}：附錄小節的動作不支援 append`);
        Object.keys(action.label?.byLevel || {}).map(Number).filter(level => level < (action.level ?? 1) || level > classDef.maxLevel)
          .forEach(level => errors.push(`${where}：動作 ${action.key} 的 label.byLevel ${level} 級不可低於按鈕出現等級或超過 maxLevel`));
      }
    }
  });
  // 動作的 invocation／requiresInvocation 須是本職業魔能祈喚附錄的小節 ID。
  const invocationIds = new Set((classDef.appendix || []).filter(item => item.kind === "invocations").flatMap(item => (item.parts || []).map(part => part.id).filter(Boolean)));
  [...sources.flatMap(({ features }) => features.flatMap(getActions)), ...getAppendixActions(classDef)].forEach(action => ["invocation", "requiresInvocation"]
    .filter(field => action[field] !== undefined && !invocationIds.has(action[field]))
    .forEach(field => errors.push(`${classDef.file}：動作 ${action.key} 的 ${field}「${action[field]}」不是魔能祈喚的小節 ID`)));
  // 動作的 append 與 resource 須指向本職業的能力與資源。
  const resourceKeys = new Set(sources.flatMap(({ features }) => features.flatMap(getFeatureResources).map(pool => pool.key)));
  getAppendixActions(classDef).filter(action => action.resource && !resourceKeys.has(action.resource))
    .forEach(action => errors.push(`${classDef.file} appendix：動作消耗的資源「${action.resource}」沒有定義`));
  const partIds = new Set([
    ...sources.flatMap(({ features }) => features.flatMap(feature => (feature.parts || []).map(part => part.id))),
    ...(classDef.appendix || []).flatMap(item => (item.parts || []).map(part => part.id).filter(Boolean))
  ]);
  const appendedIds = new Set(sources.flatMap(({ features }) => features.flatMap(feature => getActions(feature).flatMap(action => action.append || []))));
  // append 的能力屬於誰：職業能力的動作可接職業或任一子職的能力（網站只接目前子職有的）；子職能力的動作不可接其他子職的能力。
  const featureOwners = new Map(sources.flatMap(({ owner, features }) => features.filter(feature => feature.id).map(feature => [feature.id, owner])));
  for (const { owner, features } of sources) {
    for (const feature of features) {
      for (const name of feature.toolKits || []) {
        if (!loadToolCatalog().isTool(name)) errors.push(owner.file + "（" + feature.name + "）：工具「" + name + "」不在工具目錄");
      }
      if (feature.tabletop && !feature.actions && !appendedIds.has(feature.id)) {
        errors.push(`${owner.file}（${feature.name}）：有 tabletop 的能力須有 actions，或被其他動作 append`);
      }
      (feature.parts || []).filter(part => part.tabletop && !part.actions).forEach(part => errors.push(`${owner.file}（${feature.name}）：子能力 ${part.name} 有 tabletop 時須有 actions`));
      for (const action of getActions(feature)) {
        (action.append || []).forEach(id => {
          if (!featureIds.has(id) || partIds.has(id)) errors.push(`${owner.file}（${feature.name}）：append 的能力「${id}」不存在（子能力不可被 append）`);
          const target = featureOwners.get(id);
          if (target && owner !== classDef && target !== classDef && target !== owner) errors.push(`${owner.file}（${feature.name}）：append 的能力「${id}」屬於其他子職`);
        });
        if (action.resource && !resourceKeys.has(action.resource)) errors.push(`${owner.file}（${feature.name}）：動作消耗的資源「${action.resource}」沒有定義`);
      }
    }
  }
}

module.exports = { loadContent, loadPrivateClassDescriptions, applyPrivateAppendixNotes, findAppendixPart, getFeatureResources, getActions, getAppendixActions, getPickFields, getSpellChoiceKeys, BUILT_IN_VALUES };
