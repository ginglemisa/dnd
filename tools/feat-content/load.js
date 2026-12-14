// 讀取 content/srd/feats 的專長內容檔與 content/srd/feat-order.yaml（選單順序），做 schema 驗證與跨檔檢查。任何錯誤都丟出 ContentError。
// 私人內容包目前不支援專長：私人資料檔（class-content.private.generated.js）只放職業資料，私人專長另需私人基準檔與產物合併。
"use strict";
const fs = require("fs");
const path = require("path");
const { ROOT, loadSkillAbilities, loadDiceTemplateParser, loadEquipmentData, crValue } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");

const ORDER_FILE = path.join(CONTENT_DIR, "srd", "feat-order.yaml");
// 檔名：小寫英文、數字與連字號，與專長 ID 無關（ID 是中文名，寫在檔內的 id）。
const FILE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

// 跑團動作說明由哪些效果組成：effects，省略時為與按鈕同名的效果。
const actionEffectNames = action => action.effects || [action.label];

// 回傳 Map（專長 ID → 內容，依 feat-order.yaml 的順序）。
function loadFeats() {
  const errors = [];
  const privateDir = path.join(CONTENT_DIR, "private", "feats");
  if (fs.existsSync(privateDir)) errors.push("content/private/feats/：私人內容包尚未支援專長（私人資料檔只放職業資料），請移除此資料夾");
  const validate = createSchemaValidators(["feature", "feat"]).feat;
  const byId = new Map();
  for (const file of listYaml(path.join(CONTENT_DIR, "srd", "feats"))) {
    const where = path.relative(ROOT, file).replace(/\\/g, "/");
    let data;
    try { data = readYamlFile(file); } catch (error) { errors.push(error.message); continue; }
    if (!validate(data)) { errors.push(...schemaErrors(validate, where)); continue; }
    if (!FILE_NAME.test(path.basename(file).replace(/\.ya?ml$/, ""))) errors.push(`${where}：檔名只能用小寫英文、數字與連字號（例如 magic-initiate.yaml）`);
    if (byId.has(data.id)) errors.push(`${where}：專長 ID「${data.id}」重複（${byId.get(data.id).file}）`);
    else byId.set(data.id, { ...data, file: where });
  }
  const feats = new Map();
  if (!errors.length) {
    readOrder(byId, errors).forEach(id => feats.set(id, byId.get(id)));
    feats.forEach(feat => checkFeat(feat, errors));
    checkActionKeys(feats, errors);
  }
  if (errors.length) throw new ContentError(`專長內容檢查失敗（${errors.length} 項）：\n- ${errors.join("\n- ")}`);
  return feats;
}

// feat-order.yaml：專長 ID 的清單，須剛好列出全部專長內容檔各一次。
function readOrder(byId, errors) {
  const where = path.relative(ROOT, ORDER_FILE).replace(/\\/g, "/");
  if (!fs.existsSync(ORDER_FILE)) { errors.push(`${where} 不存在`); return []; }
  let order;
  try { order = readYamlFile(ORDER_FILE); } catch (error) { errors.push(error.message); return []; }
  if (!Array.isArray(order) || !order.every(id => typeof id === "string")) { errors.push(`${where}：應為專長 ID 的清單`); return []; }
  const seen = new Set();
  order.forEach(id => {
    if (seen.has(id)) errors.push(`${where}：「${id}」重複`);
    else if (!byId.has(id)) errors.push(`${where}：「${id}」不是 content/srd/feats 任何專長的 id`);
    seen.add(id);
  });
  byId.forEach((feat, id) => { if (!seen.has(id)) errors.push(`${feat.file}：${where} 沒有列出「${id}」`); });
  return [...new Set(order)].filter(id => byId.has(id));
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
  if (spellAbility) {
    if (!feat.spells) errors.push(`${where}：spellAbility 要和 spells 一起寫`);
    if (spellAbility.kind === "fixed" ? !spellAbility.ability || spellAbility.from : spellAbility.kind === "choose" ? !spellAbility.from || spellAbility.ability : spellAbility.ability || spellAbility.from) {
      errors.push(`${where}：spellAbility 的 kind 是 fixed 時只寫 ability、choose 時只寫 from、sheet 時都不寫`);
    }
  }
  if (feat.grants?.movement?.hover && feat.grants.movement.fly === undefined) errors.push(`${where}：grants.movement 的 hover 要和 fly 一起寫`);
  if (feat.grants?.meleeThrown && feat.grants.meleeThrown[1] < feat.grants.meleeThrown[0]) errors.push(`${where}：grants.meleeThrown 的遠射程不能比一般射程短`);
  // 指定武器寫武器名稱（weapons.yaml，含特殊武器）。
  const weaponNames = new Set((loadEquipmentData().EQUIPMENT_WEAPON_DEFINITIONS || []).map(weapon => weapon.name));
  (feat.grants?.weapons?.items || []).filter(name => !weaponNames.has(name))
    .forEach(name => errors.push(`${where}：grants.weapons.items 的「${name}」不是 content/srd/equipment/weapons.yaml 的武器`));
  (feat.actions || []).forEach(action => {
    if (action.useResource && !feat.resource) errors.push(`${where}：動作「${action.label}」寫了 useResource，但專長沒有 resource`);
    if (!action.key.startsWith(`dynamic-${action.mode}-feat-`)) errors.push(`${where}：動作「${action.label}」的 key 應以 dynamic-${action.mode}-feat- 開頭（與 mode 相同）`);
    if (action.tabletop && action.effects) errors.push(`${where}：動作「${action.label}」寫了 tabletop，不需要 effects`);
    if (!action.tabletop) actionEffectNames(action).filter(name => !names.has(name)).forEach(name => errors.push(`${where}：動作「${action.label}」的效果「${name}」不存在`));
    // 骰式和角色卡自訂專長的按鈕同一個檢查（user-content-templates.js 的 parseDiceTemplate）。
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

module.exports = { loadFeats, actionEffectNames };
