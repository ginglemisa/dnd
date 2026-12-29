// 讀取指定內容包的法術內容檔，做 schema 驗證與檢查。任何錯誤都丟出 ContentError。
// 有 site 區塊的法術才是角色可用的法術（職業法表、準備法術、跑團、PDF）；只有 srd 區塊的法術只供查閱。
"use strict";
const fs = require("fs");
const path = require("path");
const { ROOT, loadEquipmentData } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");

const TEXT_BLOCKS = ["site", "srd", "en"];
const TRIGGER_TIMES = new Set(["reaction", "bonus-action"]);
// 網站版說明中，以更高環位施放的段落（upcast: true 的法術須有，其餘不可有）。
const UPCAST_TEXT = /(?:升環施法|更高環階|提升法術位|高階法術位|提升\s*[:：])/;
const DICE = /^\d+d(?:4|6|8|10|12|20|100)(?:\+\d+)?$/;

// 回傳 Map（法術 ID → 內容，依環階再依 ID 排序）。
function loadSpells({ includePrivate = false } = {}) {
  const errors = [];
  const validate = createSchemaValidators(["bestiary", "spell"]).spell;
  const byId = new Map();
  const packs = includePrivate ? ["srd", "private"] : ["srd"];
  for (const pack of packs) for (const file of listYaml(path.join(CONTENT_DIR, pack, "spells"))) {
    const where = path.relative(ROOT, file).replace(/\\/g, "/");
    let data;
    try { data = readYamlFile(file); } catch (error) { errors.push(error.message); continue; }
    if (!validate(data)) { errors.push(...schemaErrors(validate, where)); continue; }
    if (path.basename(file).replace(/\.ya?ml$/, "") !== data.id) errors.push(`${where}：檔名應為 ${data.id}.yaml`);
    if ((pack === "private") !== (data.source === "private")) errors.push(`${where}：私人法術須放在 content/private/spells/ 並標記 source: private`);
    checkSpell(data, where, errors);
    if (byId.has(data.id)) errors.push(`${where}：法術 ID「${data.id}」重複（${byId.get(data.id).file}）`);
    else byId.set(data.id, { ...data, file: where });
  }
  const spells = [...byId.values()];
  checkNames(byId, errors);
  if (errors.length) throw new ContentError(`法術內容檢查失敗（${errors.length} 項）：\n- ${errors.join("\n- ")}`);
  spells.sort((a, b) => a.level - b.level || (a.id < b.id ? -1 : 1));
  return new Map(spells.map(spell => [spell.id, spell]));
}

// 這些法術各有專屬的存檔欄位和生效／解除流程，不讓其他法術誤用，也避免漏寫造成舊存檔失效。
const PERSISTENT_EFFECT_KEYS = new Map([
  ["mage-armor", "unarmoredBaseAc"], ["barkskin", "acMinimum"], ["longstrider", "speedBonus"], ["shillelagh", "weaponDamage"],
  ["invisibility", "invisibility"], ["greater-invisibility", "invisibility"], ["mislead", "invisibility"],
  ["shield-of-faith", "acBonus"], ["bless", "attackSaveDie"], ["heroism", "turnTemporaryHp"], ["aid", "raisesMaximumHp"], ["death-ward", "zeroHpReplacement"]
]);
// 這些效果跟著專注結束，不另存欄位。其他持續效果都不需專注。
const CONCENTRATION_EFFECT_KEYS = new Set(["acBonus", "attackSaveDie", "turnTemporaryHp", "invisibility"]);

function checkPersistentEffect(spell, where, errors) {
  const key = PERSISTENT_EFFECT_KEYS.get(spell.id);
  const effect = spell.site?.persistentEffect;
  if (key && !effect?.[key]) errors.push(`${where}：缺少 site.persistentEffect.${key}`);
  if (!effect) return;
  if (!key) errors.push(`${where}：此法術未支援 site.persistentEffect`);
  if (typeof spell.duration !== "object" || spell.duration.upTo) errors.push(`${where}：持續效果須有固定持續時間`);
  if (Boolean(spell.concentration) !== CONCENTRATION_EFFECT_KEYS.has(key)) errors.push(`${where}：${key} ${spell.concentration ? "不支援" : "須為"}專注法術`);
  if (effect.raisesMaximumHp && !(spell.site.outcomes?.length === 1 && spell.site.outcomes[0].fixed)) {
    errors.push(`${where}：raisesMaximumHp 須在 outcomes 寫一筆固定點數`);
  }
  if (!effect.weaponDamage) return;
  if (spell.level !== 0 || spell.range !== "self") errors.push(`${where}：weaponDamage 只適用於自身戲法`);
  const weapons = new Set(loadEquipmentData().EQUIPMENT_WEAPON_DEFINITIONS.map(weapon => weapon.name));
  for (const name of effect.weaponDamage.weapons) {
    if (!weapons.has(name)) errors.push(`${where}：weaponDamage.weapons 的「${name}」不是裝備內容檔的武器`);
  }
}

function checkSummon(spell, where, errors) {
  const summon = spell.site?.summon;
  if (!summon) return;
  const forms = new Set(summon.forms.map(form => form.id));
  if (forms.size !== summon.forms.length) errors.push(`${where}：召喚物形態 ID 重複`);
  if (!spell.site.body.includes(summon.name)) errors.push(`${where}：網站版說明缺少召喚物名稱「${summon.name}」，無法連結資料卡`);
  const entries = new Set();
  for (const section of ["traits", "actions", "bonusActions", "reactions"]) {
    for (const entry of summon[section] || []) {
      const at = `${where} site.summon.${section} ${entry.id}`;
      if (entries.has(entry.id)) errors.push(`${at}：條目 ID 重複`);
      entries.add(entry.id);
      for (const id of entry.only || []) if (!forms.has(id)) errors.push(`${at}：未定義形態「${id}」`);
      for (const [, index] of entry.text.matchAll(/\{cast:outcome-(\d+)\}/g)) {
        const outcome = spell.site.outcomes?.[Number(index) - 1];
        if (!outcome || outcome.autoOnCast || (!outcome.formula && outcome.fixed === undefined)) {
          errors.push(`${at}：找不到第 ${index} 筆延後效果`);
        } else if (outcome.damageTypes) {
          for (const form of summon.forms) {
            if (entry.only && !entry.only.includes(form.id)) continue;
            if (!outcome.damageTypes.includes(form.damageType)) errors.push(`${at}：形態「${form.id}」的傷害類型不在第 ${index} 筆效果中`);
          }
        }
      }
    }
  }
}

// 材料標有價格或施法時會消耗（獸形施法據此判斷）。只看 material 欄位，不看法術說明。
const PRICED_MATERIAL = { zh: /\d\s*(?:CP|SP|EP|GP|PP)|消耗|耗盡/u, en: /\d\+?\s*(?:CP|SP|EP|GP|PP)\b|consume/iu };
const hasPricedMaterial = spell => PRICED_MATERIAL.zh.test((spell.site || spell.srd)?.material || "");

function checkSpell(spell, where, errors) {
  if (spell.en && hasPricedMaterial(spell) !== PRICED_MATERIAL.en.test(spell.en.material || "")) {
    errors.push(`${where}：材料是否標有價格或會消耗，中文與 en 原文不一致`);
  }
  checkSummon(spell, where, errors);
  checkPersistentEffect(spell, where, errors);
  if (spell.source === "srd" && !spell.srd) errors.push(`${where}：SRD 法術須有 srd 區塊`);
  if (spell.source === "srd" && !spell.en?.body.trim()) errors.push(`${where}：SRD 法術須有 en 原文`);
  if (spell.source !== "srd" && (spell.srd || spell.en)) errors.push(`${where}：只有 source: srd 的法術可寫 srd、en 區塊`);
  if (spell.source !== "private" && (spell.reference || spell.referenceEn)) errors.push(`${where}：reference、referenceEn 只用於私人內容包`);
  if (!spell.site && !spell.srd) errors.push(`${where}：至少要有 site 或 srd 區塊`);
  const times = spell.castingTime.map(time => typeof time === "string" ? time : JSON.stringify(time));
  if (new Set(times).size !== times.length) errors.push(`${where}：castingTime 重複`);
  // save 寫兩種以上時照力敏體智感魅的順序（不重複由 schema 檢查）。
  const saveOrder = ["str", "dex", "con", "int", "wis", "cha"];
  // usesSpellcasting 只給 save、法術攻擊、abilityModifier 都沒有的法術（有了就重複）。
  const castingOutcome = [...(spell.site?.outcomes || []), ...(spell.srd?.outcomes || [])].some(outcome => outcome.save || outcome.attack === "spell" || outcome.attack === "weapon-spellcasting" || outcome.abilityModifier === "spellcasting");
  if (spell.usesSpellcasting && (spell.save || castingOutcome)) errors.push(`${where}：已有 save 或用到施法屬性的 outcomes，不需要 usesSpellcasting`);
  if (Array.isArray(spell.save) && spell.save.join() !== saveOrder.filter(id => spell.save.includes(id)).join()) errors.push(`${where}：save 請照 str、dex、con、int、wis、cha 的順序`);
  if (spell.concentration && typeof spell.duration === "object" && spell.duration.upTo) errors.push(`${where}：專注法術已顯示「最長」，duration 不需寫 upTo`);
  if (typeof spell.duration === "object" && Object.keys(spell.duration).filter(key => key !== "upTo").length !== 1) errors.push(`${where}：duration 只能有一種時間單位`);
  const order = ["V", "S", "M"];
  if (spell.components.join() !== order.filter(item => spell.components.includes(item)).join()) errors.push(`${where}：components 須依 V、S、M 順序`);
  const hasMaterial = spell.components.includes("M");
  const canTrigger = spell.castingTime.some(time => TRIGGER_TIMES.has(time));
  TEXT_BLOCKS.filter(name => spell[name]).forEach(name => {
    const block = spell[name];
    if (hasMaterial && !block.material) errors.push(`${where}：${name} 缺少 material（components 有 M）`);
    if (!hasMaterial && block.material) errors.push(`${where}：${name} 寫了 material，但 components 沒有 M`);
    if (block.trigger && !canTrigger) errors.push(`${where}：${name} 的 trigger 只能用在反應或附贈動作`);
    if (spell.castingTime.includes("reaction") && !block.trigger) errors.push(`${where}：${name} 缺少反應動作的 trigger`);
  });
  if (spell.upcast && spell.level === 0) errors.push(`${where}：戲法不可寫 upcast（戲法升級寫在 outcomes 的 cantripAt5／11／17、repeatAt5／11／17）`);
  if (spell.upcastTargets && !spell.upcast) errors.push(`${where}：upcastTargets 需要法術的 upcast: true`);
  if (spell.upcastHours) {
    let previous = spell.duration.hours;
    if (!spell.upcast || !spell.concentration || !previous) errors.push(`${where}：upcastHours 須同時指定 upcast、concentration 及 duration.hours`);
    for (const [level, hours] of Object.entries(spell.upcastHours)) {
      if (Number(level) <= spell.level || hours <= previous) errors.push(`${where}：upcastHours 的環階須高於法術本身，且專注時間須逐次延長`);
      previous = hours;
    }
  }
  if (spell.srd?.classes) {
    // SRD 的職業清單只在網站法表刻意不同時才寫（只供查閱）；只有 SRD 版的法術直接以頂層 classes 為 SRD 清單。
    if (!spell.site) errors.push(`${where}：srd.classes 只用於有 site 的法術（只有 SRD 版的法術直接寫在 classes）`);
    const sameClasses = [...spell.srd.classes].sort().join() === [...spell.classes].sort().join();
    if (sameClasses) errors.push(`${where}：srd.classes 與 classes 相同，不需另寫`);
  }
  // srd.outcomes：只有 SRD 版的法術從魔法物品施放時的擲骰資料；有 site 的法術寫在 site.outcomes。
  if (spell.srd?.outcomes && spell.site) errors.push(`${where}：srd.outcomes 只用於沒有 site 的法術（有 site 的寫在 site.outcomes）`);
  checkOutcomes(spell, spell.srd?.outcomes, `${where} srd.outcomes`, errors);
  if (!spell.site) return;
  const outcomes = spell.site.outcomes || [];
  const tiers = spell.site.weaponBuff;
  if (tiers && (!spell.concentration || tiers[0].level !== spell.level
    || tiers.some((tier, i) => i && tier.level <= tiers[i - 1].level)
    || outcomes.length !== 1 || outcomes[0].kind !== "damage" || !outcomes[0].triggerLabel
    || !outcomes[0].damageTypes || outcomes[0].formula !== tiers[0].formula)) {
    errors.push(`${where}：武器強化須專注、從基礎環階遞增，並對應一項同骰式、可選傷害類型的命中效果`);
  }
  const conditions = outcomes.filter(row => row.targetHealth);
  if (conditions.length && (conditions.length !== 2 || new Set(conditions.map(row => row.targetHealth)).size !== 2
    || conditions.some(row => !row.autoOnCast))) errors.push(`${where}：targetHealth 須各有一個全滿和受傷的施法結果`);
  if (outcomes.some(row => row.triggerLabel && (!spell.concentration || row.autoOnCast))) {
    errors.push(`${where}：triggerLabel 只能用於專注期間手動觸發的結果`);
  }
  if (spell.site.chooseUpcastDamage && new Set(outcomes.filter(row => row.upcastDice && row.damageType).map(row => row.damageType)).size < 2) {
    errors.push(`${where}：chooseUpcastDamage 需要至少兩種可升環的傷害`);
  }
  if (spell.site.hitDiceHealing && (!spell.level || outcomes.length || !spell.usesSpellcasting)) {
    errors.push(`${where}：生命骰治療須使用施法屬性、有環階且不可重複設定結算項目`);
  }
  if (spell.site.fullHealing && (!spell.level || outcomes.length || spell.site.hitDiceHealing)) {
    errors.push(`${where}：恢復所有生命值的法術須有環階，且不可另設結算項目或生命骰治療`);
  }
  const ending = spell.site.endConditions;
  if (ending && (spell.site.fullHealing || (ending.choose ? outcomes.length > 0 : !outcomes.some(row => row.kind === "healing" && row.autoOnCast)))) {
    errors.push(`${where}：endConditions 沒寫 choose 時須隨治療結算，寫了 choose 則不可另設結算項目`);
  }
  if (ending && !ending.choose && (ending.exhaustion || ending.other)) errors.push(`${where}：endConditions 的 exhaustion、other 需要 choose`);
  if (spell.level > 0 && Boolean(spell.upcast) !== UPCAST_TEXT.test(spell.site.body)) {
    errors.push(`${where}：${spell.upcast ? "upcast: true 但網站版說明沒有以更高環位施放的段落" : "網站版說明有以更高環位施放的段落，但沒有 upcast: true"}`);
  }
  if (!spell.classes.length) errors.push(`${where}：有 site 的法術至少要在一個職業法表`);
  if (spell.site.wildCompanion && spell.id !== "find-familiar") errors.push(`${where}：site.wildCompanion 只用於 find-familiar`);
  if (spell.site.rollMode && !spell.concentration) errors.push(`${where}：rollMode 只適用於專注法術`);
  checkOutcomes(spell, spell.site.outcomes, `${where} site.outcomes`, errors);
}

function checkOutcomes(spell, outcomes, where, errors) {
  (outcomes || []).forEach((outcome, index) => {
    const at = `${where}[${index}]`;
    if (outcome.kind !== "attack" && !outcome.formula && outcome.fixed === undefined) errors.push(`${at}：需要 formula 或 fixed`);
    if (outcome.kind === "attack" && (outcome.formula || outcome.fixed !== undefined)) errors.push(`${at}：attack 不寫 formula、fixed`);
    if (outcome.attackMode && !outcome.attack) errors.push(`${at}：attackMode 需要先指定 attack`);
    if (outcome.quickAttack && (outcome.attack !== "spell" || !outcome.attackMode)) errors.push(`${at}：quickAttack 須指定法術攻擊和攻擊方式`);
    if (outcome.save && (outcome.attack || ![].concat(spell.save || []).includes(outcome.save))) errors.push(`${at}：效果豁免須列於法術的 save，且不能與這段攻擊並列`);
    if (outcome.onSuccess && (!outcome.save || outcome.kind !== "damage")) errors.push(`${at}：onSuccess 需要有豁免的傷害`);
    if (outcome.halfOnMiss && (!outcome.autoOnCast || outcome.kind !== "damage" || !outcome.formula || outcome.attack || outcome.save)) {
      errors.push(`${at}：halfOnMiss 只用於施法時直接擲骰的傷害`);
    }
    if (outcome.onHit && (!outcome.autoOnCast || outcome.kind !== "damage" || !outcome.formula || outcome.attack || outcome.save || outcome.halfOnMiss)) {
      errors.push(`${at}：onHit 只用於命中後施放並直接擲骰的額外傷害`);
    }
    if (outcome.castTurn && (outcome.autoOnCast || outcome.kind !== "damage" || !outcome.formula)) {
      errors.push(`${at}：castTurn 只用於施法後才擲骰的傷害`);
    }
    if (outcome.sharePreviousSave) {
      const previous = outcomes[index - 1];
      if (!previous || previous.sharePreviousSave || !outcome.save || previous.save !== outcome.save
        || [previous, outcome].some(part => !part.autoOnCast || part.kind !== "damage" || part.onSuccess !== "half"
          || part.repeat || part.repeatPerSlot || part.repeatAt5)) {
        errors.push(`${at}：sharePreviousSave 需要相鄰兩段各擲一次的傷害，且兩段的豁免相同、成功時減半`);
      }
    }
    if (outcome.target && !["healing", "temporary-hp"].includes(outcome.kind)) errors.push(`${at}：target 只用於治療與臨時生命值`);
    if (outcome.target === "choice" && outcome.kind !== "healing") errors.push(`${at}：只有治療可以設定施放時選擇目標`);
    const cantripFields = ["cantripAt5", "cantripAt11", "cantripAt17", "repeatAt5", "repeatAt11", "repeatAt17"];
    if (cantripFields.some(name => outcome[name] !== undefined) && spell.level !== 0) errors.push(`${at}：${cantripFields.join("、")} 只用於戲法`);
    // 戲法升級依 5 → 11 → 17 級逐級寫：後一級須有前一級，次數須遞增。
    [["cantripAt11", "cantripAt5"], ["cantripAt17", "cantripAt11"], ["repeatAt11", "repeatAt5"], ["repeatAt17", "repeatAt11"]]
      .filter(([name, previous]) => outcome[name] !== undefined && outcome[previous] === undefined)
      .forEach(([name, previous]) => errors.push(`${at}：寫 ${name} 時須同時寫 ${previous}`));
    [["repeatAt11", "repeatAt5"], ["repeatAt17", "repeatAt11"]]
      .filter(([name, previous]) => outcome[name] !== undefined && outcome[previous] !== undefined && !(outcome[name] > outcome[previous]))
      .forEach(([name, previous]) => errors.push(`${at}：${name} 須大於 ${previous}`));
    if ((outcome.upcastDice || outcome.upcastFixed || outcome.repeatPerSlot) && !spell.upcast) errors.push(`${at}：升環欄位需要法術的 upcast: true`);
    if (outcome.damageType && outcome.damageTypes) errors.push(`${at}：damageType 與 damageTypes 擇一`);
    [outcome.formula, outcome.cantripAt5, outcome.cantripAt11, outcome.cantripAt17, outcome.upcastDice].filter(Boolean).forEach(dice => { if (!DICE.test(dice)) errors.push(`${at}：骰式「${dice}」無法解析`); });
  });
}

// 中文名、英文名與「中文名 英文名」會用來把舊存檔的名稱轉成 ID，不可重複；改名前的舊名（formerNames）也一樣。
function checkNames(spells, errors, overrides = {}) {
  const owners = new Map();
  function claim(id, name, file) {
    const owner = owners.get(name);
    if (owner && owner !== id) errors.push(`${file}：名稱「${name}」與 ${owner} 重複`);
    owners.set(name, id);
  }
  function claimNames(id, { name, nameEn, formerNames = [] }, file) {
    for (const zh of [name, ...formerNames]) {
      claim(id, zh, file);
      claim(id, `${zh} ${nameEn}`, file);
    }
    claim(id, nameEn, file);
  }
  for (const spell of spells.values()) claimNames(spell.id, spell, spell.file);
  for (const [id, names] of Object.entries(overrides)) {
    const base = spells.get(id);
    if (base?.source !== "srd" || !base.site) {
      errors.push(`${NAME_FILE}：${id} 不是有網站版的公開 SRD 法術`);
      continue;
    }
    claimNames(id, names, NAME_FILE);
  }
}

// 名稱另存，不改動建置共用資料與 ID 基準使用的法術物件。
const NAME_FILE = "content/private/spell-names.yaml";
function loadPrivateSpellNames(spells, file = path.join(ROOT, NAME_FILE)) {
  if (!fs.existsSync(file)) return {};
  const names = readYamlFile(file);
  const validate = createSchemaValidators(["spell-names"])["spell-names"];
  if (!validate(names)) throw new ContentError(schemaErrors(validate, NAME_FILE).join("\n"));
  const errors = [];
  checkNames(spells, errors, names);
  if (errors.length) throw new ContentError(errors.join("\n"));
  return names;
}

// 私人查閱版只顯示純文字。節錄沿用 SRD 其餘段落，去掉粗、斜體標記。
function replaceReferenceParagraphs(spell, patches, where) {
  const zh = spell.srd.body.trim().split(/\n{2,}/);
  const en = spell.en.body.trim().split(/\n{2,}/);
  if (zh.length !== en.length) throw new ContentError(`${where}：SRD 中英文段數不一致`);
  const replacements = new Map();
  function locate(paragraphs, prefix) {
    const matches = paragraphs.map((text, i) => text.startsWith(prefix) ? i : -1).filter(i => i >= 0);
    if (matches.length !== 1) throw new ContentError(`${where}：段首「${prefix}」須對應唯一的 SRD 段落`);
    return matches[0];
  }
  for (const patch of patches) {
    const i = locate(zh, patch.startsWith);
    if (i !== locate(en, patch.startsWithEn)) throw new ContentError(`${where}：中英文節錄須對應相同段落`);
    if (replacements.has(i)) throw new ContentError(`${where}：重複替換第 ${i + 1} 段`);
    replacements.set(i, patch);
  }
  function assemble(paragraphs, key) {
    return paragraphs.map((text, i) => {
      if (replacements.has(i)) return replacements.get(i)[key];
      if (/^(#|\||- )/m.test(text)) throw new ContentError(`${where}：第 ${i + 1} 段含小標、表格或清單，請提供純文字查閱稿`);
      return text.replace(/[*_]/g, "");
    }).join("\n\n");
  }
  return { reference: { body: assemble(zh, "reference") }, referenceEn: { body: assemble(en, "referenceEn") } };
}

const DESCRIPTION_FILE = "content/private/spell-descriptions.yaml";
function loadPrivateSpellDescriptions(spells, file = path.join(ROOT, DESCRIPTION_FILE)) {
  if (!fs.existsSync(file)) return {};
  const data = readYamlFile(file);
  const validate = createSchemaValidators(["spell-descriptions"])["spell-descriptions"];
  if (!validate(data)) throw new ContentError(schemaErrors(validate, DESCRIPTION_FILE).join("\n"));
  const descriptions = {};
  for (const [id, { site, references }] of Object.entries(data)) {
    const spell = spells.get(id);
    const where = `${DESCRIPTION_FILE} ${id}`;
    if (spell?.source !== "srd" || !spell.site) throw new ContentError(`${where}：不是有網站版的公開 SRD 法術`);
    let body = spell.site.body;
    for (const { from, to } of site) {
      if (!body.includes(from) || body.indexOf(from) !== body.lastIndexOf(from)) {
        throw new ContentError(`${where}：網站版說明中須有唯一的「${from}」`);
      }
      body = body.replace(from, () => to);
    }
    if (UPCAST_TEXT.test(body) !== UPCAST_TEXT.test(spell.site.body)) throw new ContentError(`${where}：不可變更升環施法標示`);
    descriptions[id] = { body, references: Array.isArray(references) ? replaceReferenceParagraphs(spell, references, where) : references };
  }
  return descriptions;
}

module.exports = { hasPricedMaterial, loadSpells, loadPrivateSpellNames, loadPrivateSpellDescriptions };
