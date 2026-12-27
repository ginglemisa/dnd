// 讀取 content/srd/feats 的專長內容檔，做 schema 驗證與跨檔檢查。任何錯誤都丟出 ContentError。
// 私人包可新增專長、整筆替換同 ID 的公開專長，或只覆蓋顯示名稱。
"use strict";
const fs = require("fs");
const path = require("path");
const { ROOT, loadSkillAbilities, loadRollModeTargets, loadDiceTemplateParser, loadEquipmentData, loadToolCatalog, crValue } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { sortByMenuOrder } = require("../content/menu-order");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");

// 檔名與新增的私人專長 ID 使用小寫英文、數字與連字號。
const FILE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

// 跑團動作說明由哪些效果組成：effects，省略時為與按鈕同名的效果。
const actionEffectNames = action => action.effects || [action.label];

// 回傳 Map（專長 ID → 內容，依選單順序）。
function loadFeats({ includePrivate = false, publicFeats, privateDir = path.join(CONTENT_DIR, "private", "feats") } = {}) {
  const errors = [];
  const validate = createSchemaValidators(["feature", "feat"]).feat;
  const byId = includePrivate ? new Map(publicFeats || loadFeats()) : new Map();
  for (const file of listYaml(includePrivate ? privateDir : path.join(CONTENT_DIR, "srd", "feats"))) {
    const where = path.relative(ROOT, file).replace(/\\/g, "/");
    let data;
    try { data = readYamlFile(file); } catch (error) { errors.push(error.message); continue; }
    if (!validate(data)) { errors.push(...schemaErrors(validate, where)); continue; }
    if (!FILE_NAME.test(path.basename(file).replace(/\.ya?ml$/, ""))) errors.push(`${where}：檔名只能用小寫英文、數字與連字號（例如 magic-initiate.yaml）`);
    if ((data.source === "private") !== includePrivate) errors.push(`${where}：私人專長須放在 content/private/feats 並標記 source: private`);
    const current = byId.get(data.id);
    if (data.replaces) {
      if (!current || current.source === "private" || current.type !== data.type) {
        errors.push(`${where}：replaces 必須對應同類別且尚未替換的公開專長「${data.id}」`);
      }
    } else if (current) errors.push(`${where}：專長 ID「${data.id}」重複（${current.file}）`);
    else if (includePrivate && !FILE_NAME.test(data.id)) errors.push(`${where}：新增私人專長 ID 須用小寫英文、數字與連字號`);
    byId.set(data.id, { ...data, file: where });
  }
  if (!errors.length) {
    byId.forEach(feat => checkFeat(feat, errors));
    checkActionKeys(byId, errors);
  }
  if (errors.length) throw new ContentError(`專長內容檢查失敗（${errors.length} 項）：\n- ${errors.join("\n- ")}`);
  return sortByMenuOrder(byId);
}

function checkFeat(feat, errors) {
  const where = feat.file;
  if (Boolean(feat.companion) !== (feat.id === "異獸之友")) errors.push(`${where}：companion 僅供異獸之友使用且不得省略`);
  if (feat.companion) {
    const { crCaps } = feat.companion;
    if (crCaps[0].level !== 1 || crCaps.some(({ level, cr }, i) => i > 0 &&
      (level <= crCaps[i - 1].level || crValue(cr) <= crValue(crCaps[i - 1].cr)))) {
      errors.push(`${where}：companion.crCaps 須從 1 級開始，等級和 CR 上限都須遞增`);
    }
  }
  if (feat.prerequisite && !["general", "epic"].includes(feat.type)) errors.push(`${where}：只有通用專長與傳奇恩惠（type: general、epic）可寫 prerequisite`);
  const names = new Set();
  feat.effects.forEach(effect => {
    if (names.has(effect.name)) errors.push(`${where}：效果名稱「${effect.name}」重複`);
    names.add(effect.name);
  });
  if (feat.toolOptions) {
    const catalog = loadToolCatalog();
    const options = Array.isArray(feat.toolOptions) ? feat.toolOptions : catalog.groups.find(group => group.id === feat.toolOptions)?.options;
    if (!Number.isInteger(feat.grants?.tools) || !options || options.length < feat.grants.tools || options.some(name => !catalog.isTool(name))) {
      errors.push(`${where}：toolOptions 需提供足夠的目錄工具供 grants.tools 選擇`);
    } else feat.toolOptions = [...options];
  }
  for (const key of ["skills", "expertise", "resistances"]) {
    const grant = feat.grants?.[key];
    if (!grant) continue;
    if (grant.from && grant.choose > grant.from.length) errors.push(`${where}：${key} 選項不足`);
    if (key !== "resistances" && grant.from?.some(skill => !Object.hasOwn(loadSkillAbilities(), skill))) errors.push(`${where}：${key} 含未定義的技能`);
    if (grant.expertiseIfProficient && (key !== "skills" || grant.choose !== 1)) errors.push(`${where}：expertiseIfProficient 只適用於選一項技能`);
  }
  const skillChoice = feat.skillChoice;
  if (skillChoice) {
    const skills = loadSkillAbilities();
    if (Array.isArray(skillChoice.from)) skillChoice.from.filter(skill => !Object.hasOwn(skills, skill))
      .forEach(skill => errors.push(`${where}：skillChoice 的技能「${skill}」不在 character-rules.js 的 CharacterSkillAbilities`));
    if (skillChoice.expertiseIfProficient && (skillChoice.orTool || skillChoice.count !== 1 || !Array.isArray(skillChoice.from))) {
      errors.push(`${where}：skillChoice 的 expertiseIfProficient 只能用在 count 為 1、from 是技能清單時，且不可與 orTool 並用`);
    }
  }
  // 給予法術的施法屬性：fixed 要寫 ability、choose 要寫 from（不能兩個都寫），而且要有 spells。
  const spellAbility = feat.spellAbility;
  if (feat.quickRitual && !feat.resource) errors.push(`${where}：quickRitual 必須提供 resource`);
  if (feat.grantRollAdvantage && !feat.resource) errors.push(`${where}：grantRollAdvantage 必須提供 resource`);
  for (const target of [...(feat.grants?.advantage || []), ...(feat.grants?.disadvantage || [])]) {
    if (!loadRollModeTargets().includes(target)) errors.push(`${where}：不認得的優勢或劣勢目標「${target}」`);
  }
  if (spellAbility) {
    // 魔法學徒的法術來自各格專用選單。
    if (!feat.spells && !(feat.id === "魔法學徒" && spellAbility.kind === "choose")) errors.push(`${where}：spellAbility 要和 spells 一起寫`);
    if (spellAbility.kind === "fixed" ? !spellAbility.ability || spellAbility.from : spellAbility.kind === "choose" ? !spellAbility.from || spellAbility.ability : spellAbility.ability || spellAbility.from) {
      errors.push(`${where}：spellAbility 的 kind 是 fixed 時只寫 ability、choose 時只寫 from、sheet 時都不寫`);
    }
  }
  if (feat.grants?.movement?.hover && feat.grants.movement.fly === undefined) errors.push(`${where}：grants.movement 的 hover 要和 fly 一起寫`);
  if (feat.grants?.meleeThrown && feat.grants.meleeThrown[1] < feat.grants.meleeThrown[0]) errors.push(`${where}：grants.meleeThrown 的遠射程不能比一般射程短`);
  // 指定武器寫武器名稱（weapons.yaml，含特殊武器）。
  const weaponNames = new Set((loadEquipmentData().EQUIPMENT_WEAPON_DEFINITIONS || []).map(weapon => weapon.name));
  for (const name of feat.weaponDamage?.weapons || []) {
    if (!weaponNames.has(name)) errors.push(`${where}：weaponDamage.weapons 的「${name}」不在武器目錄`);
  }
  for (const hint of feat.hints || []) {
    for (const skill of hint.roll?.skills || []) {
      if (!Object.hasOwn(loadSkillAbilities(), skill)) errors.push(`${where}：擲骰提示不認得技能「${skill}」`);
    }
    if (!hint.weaponCondition) continue;
    if (!hint.panels.includes("weapons") || (hint.weaponCondition === "damageBonus" && !feat.weaponDamage)
      || (hint.weaponCondition === "listedWeapon" && !feat.weaponDamage?.weapons)) {
      errors.push(`${where}：請核對 weaponCondition 的頁籤與 weaponDamage 設定`);
    }
  }
  (feat.grants?.weapons?.items || []).filter(name => !weaponNames.has(name))
    .forEach(name => errors.push(`${where}：grants.weapons.items 的「${name}」不是 content/srd/equipment/weapons.yaml 的武器`));
  (feat.actions || []).forEach(action => {
    if (action.useResource && !feat.resource) errors.push(`${where}：動作「${action.label}」寫了 useResource，但專長沒有 resource`);
    if (!action.key.startsWith(`dynamic-${action.mode}-feat-`)) errors.push(`${where}：動作「${action.label}」的 key 應以 dynamic-${action.mode}-feat- 開頭（與 mode 相同）`);
    if (action.tabletop && action.effects) errors.push(`${where}：動作「${action.label}」寫了 tabletop，不需要 effects`);
    if (!action.tabletop) actionEffectNames(action).filter(name => !names.has(name)).forEach(name => errors.push(`${where}：動作「${action.label}」的效果「${name}」不存在`));
    // 骰式和角色卡自訂專長的按鈕同一個檢查（user-content-templates.js 的 parseDiceTemplate）。
    if (action.healing && (action.dice || action.useResource)) errors.push(`${where}：治療動作已有擲骰及扣用機制，不可另設 dice 或 useResource`);
    if (action.healing?.kind === "pool" && !feat.resource) errors.push(`${where}：治療骰池需要 resource`);
    if (action.dice) {
      const parsed = loadDiceTemplateParser()(action.dice.trim());
      if (!parsed.ok || action.dice !== action.dice.trim()) errors.push(`${where}：動作「${action.label}」的骰式「${action.dice}」不合格${parsed.error ? `：${parsed.error}` : ""}`);
    }
  });
}

function checkActionKeys(feats, errors) {
  const owners = new Map();
  feats.forEach(feat => (feat.actions || []).forEach(action => {
    if (owners.has(action.key)) errors.push(`${feat.file}：動作 key「${action.key}」與 ${owners.get(action.key)} 重複`);
    owners.set(action.key, feat.file);
  }));
  // 次數資源 key（跑團記住用了幾次）：專長之間不可重複；以 feat- 開頭（schema），不和職業、種族的資源 key 相撞。
  const resourceOwners = new Map();
  feats.forEach(feat => {
    const key = feat.resource?.key;
    if (!key) return;
    if (resourceOwners.has(key)) errors.push(`${feat.file}：資源 key「${key}」與 ${resourceOwners.get(key)} 重複`);
    resourceOwners.set(key, feat.file);
  });
}

// 專長 ID 直接存進角色和草稿。名稱覆蓋另存，不能占用另一筆專長的 ID。
const NAME_FILE = "content/private/feat-names.yaml";
function loadPrivateFeatNames(feats, file = path.join(ROOT, NAME_FILE)) {
  const names = fs.existsSync(file) ? readYamlFile(file) : {};
  const validate = createSchemaValidators(["feat-names"])["feat-names"];
  if (!validate(names)) throw new ContentError(schemaErrors(validate, NAME_FILE).join("\n"));
  const owners = new Map([...feats.keys()].map(id => [id, id]));
  const errors = [];
  const claim = (id, { name, nameEn }, where) => {
    for (const label of [name, nameEn].filter(Boolean)) {
      if (owners.has(label) && owners.get(label) !== id) errors.push(`${where}：${id} 的名稱「${label}」與 ${owners.get(label)} 重複`);
      owners.set(label, id);
    }
  };
  for (const [id, feat] of feats) if (feat.source === "private") claim(id, feat, feat.file);
  for (const [id, entry] of Object.entries(names)) {
    if (!feats.has(id)) errors.push(`${NAME_FILE}：找不到專長 ID「${id}」`);
    if (feats.get(id)?.source === "private") errors.push(`${NAME_FILE}：${id} 已有完整私人專長，請直接修改該檔的名稱`);
    claim(id, entry, NAME_FILE);
  }
  if (errors.length) throw new ContentError(errors.join("\n"));
  return names;
}

module.exports = { loadFeats, loadPrivateFeatNames, actionEffectNames };
