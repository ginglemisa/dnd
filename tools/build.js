// npm run build：檢查 content/ 的格式、跨檔關係與持久化 ID 基準，再由公開內容包產生網站的 *.generated.js（不提交進 repo）。
// 本機有私人內容包（content/private）時另寫進 class-content.private.generated.js（同樣不提交），否則該檔為空檔。
// npm run build -- --stamp-version：上線建置用，一併把 index.html 的快取版本改成各產生檔的雜湊；私人資料檔一律為空檔。
// npm run build -- --public-only：本機只產生公開資料（私人資料檔為空檔），例如要確認公開網站的樣子。
// npm run build -- --update-id-baseline：確認 ID 變動是刻意的之後，改寫基準檔。
// npm run build -- --update-reader-baseline：核對私人查閱條目後，記下它們所取代的公開內容指紋。
// 任何錯誤都讓建置失敗（結束碼 1）。
"use strict";
const fs = require("fs");
const path = require("path");
const { ContentError } = require("./content/errors");
const { checkRuleIdBaseline } = require("./content/rule-ids");
const { loadReferenceData, writeReferenceData } = require("./reference-data");
const { renderPrivateReferenceBook } = require("./reference-book");
const { loadCoreRules, loadQuickBuild, writeCoreRules } = require("./core-rules");
const { useSpellContent, useBestiaryContent, useEquipmentContent, loadConditionLabels, loadRollModeTargets, loadSkillAbilities } = require("./content/site-sources");
const { loadEquipment } = require("./equipment-content/load");
const { checkEquipmentIdBaseline } = require("./equipment-content/id-baseline");
const { writeEquipmentData } = require("./equipment-content/site-data");
const { loadBestiary, loadPrivateBestiary, checkPrivateBestiaryIdBaseline, loadPrivateBestiaryDescriptions } = require("./bestiary/load");
const { checkBestiaryIdBaseline } = require("./bestiary/id-baseline");
const { writeBestiaryData, renderPrivateBestiaryData, renderPrivateBestiaryDescriptions } = require("./bestiary/site-data");
const { loadMagicItems, loadPrivateMagicItems } = require("./magic-item-content/load");
const { checkMagicItemIdBaseline, checkPrivateMagicItemIdBaseline } = require("./magic-item-content/id-baseline");
const { writeMagicItemData, renderPrivateMagicItemData } = require("./magic-item-content/site-data");
const { loadSpells, loadPrivateSpellNames, loadPrivateSpellDescriptions } = require("./spell-content/load");
const { checkSpellIdBaseline } = require("./spell-content/id-baseline");
const { renderSpellSources, renderPrivateSpells, writeSpellData } = require("./spell-content/site-data");
const { loadContent, loadPrivateClassDescriptions, applyPrivateAppendixNotes } = require("./class-content/load");
const { checkIdBaseline } = require("./class-content/id-baseline");
const { writeSiteData, renderPrivateClassDescriptions } = require("./class-content/site-data");
const { loadFeats, loadPrivateFeatNames } = require("./feat-content/load");
const { checkFeatIdBaseline, checkPrivateFeatIdBaseline } = require("./feat-content/id-baseline");
const { renderPrivateFeatText, writeFeatData } = require("./feat-content/site-data");
const { loadBackgrounds } = require("./background-content/load");
const { checkBackgroundIdBaseline } = require("./background-content/id-baseline");
const { renderPrivateBackgrounds, writeBackgroundData } = require("./background-content/site-data");
const { loadRaces, loadPrivateRaceDescriptions } = require("./race-content/load");
const { checkRaceIdBaseline } = require("./race-content/id-baseline");
const { renderPrivateRaces, writeRaceData } = require("./race-content/site-data");

// 私人預覽也依這份清單複製擴充，不掃描或執行其餘私人腳本。
const PRIVATE_TABLETOP_FILES = Object.freeze(["tabletop-warlock.js", "tabletop-wizard.js",
  "tabletop-beast-combat.js", "tabletop-beast-spells.js", "tabletop-ranger-twist.js",
  "tabletop-ranger-fey.js", "tabletop-ranger-strikes.js", "tabletop-ranger-ambush.js",
  "tabletop-ranger-sight.js", "tabletop-ranger.js", "tabletop-trickster.js", "tabletop-rogue.js",
  "tabletop-assassin.js", "tabletop-assassin-roll.js", "tabletop-infiltration.js",
  "tabletop-soulknife.js", "tabletop-veil.js", "tabletop-knack.js"]);

// 職業在 maxLevel 內開放的每一環法術位，都要有至少一個該職業可用（有網站版）的法術；
// 否則角色有法術位卻沒有法術可準備（例如提高 maxLevel 時漏了高環法術的網站版）。
function getHighestSpellSlotRing(classDef) {
  const progression = classDef.progression || {};
  const positive = column => Object.values(column?.byLevel || {}).some(value => Number(value) > 0);
  if (classDef.spellcasting?.progression === "pact") {
    return Math.max(0, ...Object.values(progression.spellSlotLevel?.byLevel || {}).filter(value => Number.isInteger(value)));
  }
  return Math.max(0, ...Object.keys(progression).filter(name => /^spellSlots\d+$/.test(name) && positive(progression[name]))
    .map(name => Number(name.slice("spellSlots".length))));
}

function checkSpellSlotRingsHaveSpells(classes, spells) {
  const problems = [];
  for (const classDef of classes.values()) {
    const highest = getHighestSpellSlotRing(classDef);
    for (let ring = 1; ring <= highest; ring += 1) {
      if (![...spells.values()].some(spell => spell.site && spell.level === ring && spell.classes.includes(classDef.id))) {
        problems.push(`${classDef.file}：${classDef.maxLevel} 級以內有 ${ring} 環法術位，但沒有任何 ${ring} 環的${classDef.name}法術有網站版（site）`);
      }
    }
  }
  if (problems.length) throw new ContentError(`法術位環階沒有可用法術：\n- ${problems.join("\n- ")}`);
}

// 網站使用者在角色卡上自訂的子職、專長、種族、生物與物品（user-content.js）以 user- 開頭（user-sc-、user-feat-、user-race-、user-creature-、user-item-），不進基準檔；
// 內容檔的 ID、能力 ID、資源與動作 key 一律不得佔用這個前綴，自訂內容才不會和內建內容相撞。
const USER_CONTENT_PREFIX = "user-";

function checkReservedUserPrefix(collections) {
  const problems = [];
  const seen = new WeakSet();
  const report = (where, key, id) => problems.push(`${where}：${key}「${id}」不可以 ${USER_CONTENT_PREFIX} 開頭（保留給角色卡上的自訂內容）`);
  const walk = (value, where) => {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (value instanceof Map) {
      value.forEach((item, id) => {
        if (typeof id === "string" && id.startsWith(USER_CONTENT_PREFIX)) report(item?.file || where, "id", id);
        walk(item, item?.file || where);
      });
      return;
    }
    const file = typeof value.file === "string" ? value.file : where;
    for (const [key, child] of Object.entries(value)) {
      if (["id", "key"].includes(key) && typeof child === "string" && child.startsWith(USER_CONTENT_PREFIX)) report(file, key, child);
      walk(child, file);
    }
  };
  Object.entries(collections).forEach(([name, collection]) => walk(collection, name));
  if (problems.length) throw new ContentError(`內建內容使用了保留前綴：\n- ${problems.join("\n- ")}`);
}

// 角色卡上的自創法術（內容庫，user-content.js）沿用已上線的 custom-spell- 前綴；內建法術的 ID 不得佔用。
const USER_SPELL_PREFIX = "custom-spell-";

function checkReservedUserSpellPrefix(spells) {
  const problems = [...spells.values()].filter(spell => String(spell.id || "").startsWith(USER_SPELL_PREFIX))
    .map(spell => `${spell.file || spell.id}：法術 ID「${spell.id}」不可以 ${USER_SPELL_PREFIX} 開頭（保留給角色卡上的自創法術）`);
  if (problems.length) throw new ContentError(`內建法術使用了保留前綴：\n- ${problems.join("\n- ")}`);
}

// 內容檔專長的給予法術要是有網站版、角色可用的法術。
function checkFeatSpells(feats, spells) {
  const problems = [];
  for (const feat of feats.values()) for (const { spell, pick } of feat.spells || []) {
    if (pick) {
      if (![...spells.values()].some(item => item.site && item.level === pick.ring && (!pick.ritual || item.ritual)
        && (!pick.schools || pick.schools.includes(item.school)))) problems.push(`${feat.file}：給予法術的選項中沒有可用的法術`);
    } else if (!spells.get(spell)?.site) problems.push(`${feat.file}：給予法術「${spell}」不是有網站版的法術`);
  }
  if (problems.length) throw new ContentError(`專長的給予法術不正確：\n- ${problems.join("\n- ")}`);
}

// Conditional grants can reference another class's state, so validate after loading the entire pack.
function checkStateGrants(classes, feats, spells) {
  const errors = [];
  const states = new Set(["druid-wild-shape", ...(spells.has("polymorph") ? ["spell-polymorph"] : [])]);
  for (const classDef of classes.values()) {
    for (const owner of [classDef, ...classDef.subclasses]) {
      for (const feature of owner.features) {
        if (!feature.state) continue;
        if (!feature.id || !feature.name) errors.push(`${owner.file}：state 須寫在有名稱和 ID 的能力上`);
        else if (states.has(feature.id)) errors.push(`${owner.file}：狀態 ID「${feature.id}」重複`);
        else states.add(feature.id);
      }
    }
  }
  const checkId = (id, where) => {
    if (id && !states.has(id)) errors.push(`${where}：沒有定義狀態「${id}」`);
  };
  const targets = new Set(loadRollModeTargets());
  const conditions = loadConditionLabels();
  const skills = loadSkillAbilities();
  const check = (item, where, classDef) => {
    for (const action of item.actions || []) {
      for (const key of action.endConditions || []) {
        if (!Object.hasOwn(conditions, key)) errors.push(`${where}：無法解除未知狀態「${key}」`);
      }
    }
    (item.hints || (item.hint ? [item.hint] : [])).forEach((hint, index) => {
      const at = `${where} ${item.hints ? `hints[${index}]` : "hint"}`;
      checkId(hint.while, at);
      checkId(hint.unless, at);
      for (const key of hint.anyConditions || []) {
        if (!Object.hasOwn(conditions, key)) errors.push(`${at}：不認得的狀態「${key}」`);
      }
    });
    const checkImmunities = grants => {
      for (const condition of grants?.conditionImmunities || []) {
        if (!Object.hasOwn(conditions, condition)) errors.push(`${where}：不認得的狀態免疫「${condition}」`);
      }
    };
    checkImmunities(item.grants);
    const seen = new Set();
    for (const { state, grants } of item.stateGrants || []) {
      checkId(state, where);
      if (seen.has(state)) errors.push(`${where}：stateGrants 重複使用狀態「${state}」`);
      seen.add(state);
      if (state !== "druid-wild-shape" && (grants.wildShapeAc || grants.wildShapeTempHp || grants.wildShapeCasting
        || grants.wildShapeDamageType || grants.wildShapeExtraDamage)) {
        errors.push(`${where}：荒野形態專用給予須指定 druid-wild-shape`);
      }
      for (const target of [...(grants.advantage || []), ...(grants.disadvantage || [])]) {
        if (!targets.has(target)) errors.push(`${where}：不認得的優勢或劣勢目標「${target}」`);
      }
      checkImmunities(grants);
      for (const skill of grants.checkBonus?.skills || []) {
        if (!Object.hasOwn(skills, skill)) errors.push(`${where}：不認得的技能「${skill}」`);
      }
      if (grants.movement?.hover && grants.movement.fly === undefined) errors.push(`${where}：懸停須同時有飛行速度`);
      if (grants.spellBonus?.classId && !classes.has(grants.spellBonus.classId)) errors.push(`${where}：法術加值的職業 ID 不存在`);
      for (const bonus of [grants.attackBonus?.attack, grants.attackBonus?.damage]) {
        if (bonus?.progression && !Object.hasOwn(classDef?.progression || {}, bonus.progression)) {
          errors.push(`${where}：本職業沒有特性表欄位「${bonus.progression}」`);
        }
      }
    }
  };
  for (const classDef of classes.values()) {
    for (const owner of [classDef, ...classDef.subclasses]) {
      for (const feature of owner.features) {
        const where = `${owner.file}（${feature.name || feature.id || feature.level}）`;
        check(feature, where, classDef);
        for (const part of feature.parts || []) check(part, `${where} ${part.id}`, classDef);
        for (const option of feature.options || []) check(option, `${where} ${option.id}`, classDef);
      }
    }
    for (const appendix of classDef.appendix || []) {
      for (const part of appendix.parts || []) check(part, `${classDef.file} ${part.id}`, classDef);
    }
  }
  for (const feat of feats.values()) check(feat, feat.file);
  for (const spell of spells.values()) {
    for (const key of [...(spell.site?.fullHealing?.endConditions || []), ...(spell.site?.endConditions?.conditions || [])]) {
      if (!Object.hasOwn(conditions, key)) errors.push(`${spell.file}：無法解除未知狀態「${key}」`);
    }
  }
  if (errors.length) throw new ContentError(`開關狀態內容檢查失敗：\n- ${errors.join("\n- ")}`);
}

function build({ quiet = false, updateIdBaseline = false, updateReaderBaseline = false, stampVersion = false, publicOnly = stampVersion } = {}) {
  const log = quiet ? () => {} : console.log;
  const core = loadCoreRules({ reload: true });
  const reference = loadReferenceData({ reload: true });
  // 裝備與工具最先載入：魔法物品的基本款、職業與背景的工具與套組，都讀取建置中的裝備內容（不讀舊的產生檔）。
  const equipment = loadEquipment();
  useEquipmentContent(equipment.sources);
  // 法術先載入：種族檢查與產生資料時讀取的法術目錄，用建置中的法術內容（不讀舊的產生檔）。
  const includePrivate = !publicOnly && !stampVersion && fs.existsSync(path.join(__dirname, "..", "content", "private"));
  const packs = includePrivate ? ["srd", "private"] : ["srd"];
  const spells = loadSpells({ includePrivate });
  const privateNames = includePrivate ? loadPrivateSpellNames(spells) : {};
  const publicSpells = new Map([...spells].filter(([, spell]) => spell.source !== "private"));
  const publicSpellSource = renderSpellSources(publicSpells).source;
  const privateSpellSource = includePrivate ? renderPrivateSpells(spells, privateNames, loadPrivateSpellDescriptions(spells)) : "";
  useSpellContent(publicSpellSource);
  // 怪物與魔法物品會檢查法術 ID、傷害類型和裝備品名，先用公開法術驗證公開包。
  const bestiary = loadBestiary();
  const magicItems = loadMagicItems();
  // 私人怪物與魔法物品可引用私人法術。驗證完立即還原公開法術目錄。
  let privateBestiary = null;
  let privateMagicItems = null;
  if (includePrivate) {
    useSpellContent(publicSpellSource + privateSpellSource);
    try {
      privateBestiary = loadPrivateBestiary(bestiary);
      privateMagicItems = loadPrivateMagicItems(magicItems);
    } finally {
      useSpellContent(publicSpellSource);
    }
  }
  const browseCreatures = privateBestiary ? new Map([...bestiary.creatures, ...privateBestiary.creatures]) : bestiary.creatures;
  const privateBestiaryDescriptions = includePrivate ? loadPrivateBestiaryDescriptions(browseCreatures) : {};
  // 職業頁的 [[野獸名]] 提示框與「查看其他動物」（荒野形態清單）讀取建置中的怪物資料庫（不讀舊的產生檔）。
  useBestiaryContent(bestiary);
  const publicContent = loadContent({ packs: ["srd"], spells: publicSpells });
  const { classes: publicClasses, multiclassRules: publicMulticlassRules } = publicContent;
  const privateClassDescriptions = includePrivate ? loadPrivateClassDescriptions(publicClasses) : {};
  const { classes, multiclassRules } = includePrivate ? loadContent({ packs, spells }) : publicContent;
  if (includePrivate) applyPrivateAppendixNotes(classes, privateClassDescriptions);
  const publicFeats = loadFeats();
  const feats = includePrivate ? loadFeats({ includePrivate, publicFeats }) : publicFeats;
  const privateFeatNames = includePrivate ? loadPrivateFeatNames(feats) : {};
  const publicBackgrounds = loadBackgrounds(publicClasses, publicFeats);
  const backgrounds = includePrivate ? loadBackgrounds(classes, feats, { includePrivate, publicBackgrounds }) : publicBackgrounds;
  const publicRaces = loadRaces();
  const races = includePrivate ? loadRaces({ includePrivate, publicRaces }) : publicRaces;
  const privateRaceDescriptions = includePrivate ? loadPrivateRaceDescriptions(races) : {};
  checkReservedUserPrefix({ classes, feats, backgrounds, races, bestiary: browseCreatures, magicItems: magicItems.items, privateMagicItems: privateMagicItems?.items });
  checkReservedUserSpellPrefix(spells);
  checkFeatSpells(publicFeats, publicSpells);
  if (includePrivate) checkFeatSpells(feats, spells);
  // 共用的快速創角資料只讀公開來源，私人背景順序與種族資料隨私人包載入。
  const quickBuild = loadQuickBuild(publicClasses, publicBackgrounds, publicRaces, publicFeats);
  const idProblems = [
    ...checkRuleIdBaseline(reference, core, quickBuild, { update: updateIdBaseline }),
    ...checkEquipmentIdBaseline(equipment, { update: updateIdBaseline }),
    ...checkMagicItemIdBaseline(magicItems.items, { update: updateIdBaseline }),
    ...(includePrivate ? checkPrivateMagicItemIdBaseline(privateMagicItems, { update: updateIdBaseline }) : []),
    ...checkBestiaryIdBaseline(bestiary, { update: updateIdBaseline }),
    ...(includePrivate ? checkPrivateBestiaryIdBaseline(privateBestiary, { update: updateIdBaseline }) : []),
    ...checkSpellIdBaseline(spells, { update: updateIdBaseline, includePrivate }),
    ...checkIdBaseline(classes, { update: updateIdBaseline, includePrivate }),
    ...checkFeatIdBaseline(publicFeats, { classes: publicClasses, races: publicRaces, backgrounds: publicBackgrounds }, { update: updateIdBaseline }),
    ...(includePrivate ? checkPrivateFeatIdBaseline(feats, { update: updateIdBaseline }) : []),
    ...checkBackgroundIdBaseline(publicBackgrounds, { update: updateIdBaseline }),
    ...(includePrivate ? checkBackgroundIdBaseline(backgrounds, { update: updateIdBaseline, privatePack: true }) : []),
    ...checkRaceIdBaseline(races, { update: updateIdBaseline, includePrivate })
  ];
  if (idProblems.length) throw new ContentError(`持久化 ID 與基準檔不符：\n- ${idProblems.join("\n- ")}`);
  checkSpellSlotRingsHaveSpells(publicClasses, publicSpells);
  if (includePrivate) checkSpellSlotRingsHaveSpells(classes, spells);
  if (updateIdBaseline) log("已更新持久化 ID 基準檔。");
  bestiary.warnings.forEach(warning => log(`警告：${warning}`));
  privateBestiary?.warnings.forEach(warning => log(`警告：${warning}`));
  // 上線建置（--stamp-version）或 --public-only 時私人資料檔為空檔。
  const privateClasses = includePrivate ? classes : null;
  checkStateGrants(publicClasses, publicFeats, publicSpells);
  // 本機跑團擴充和私人目錄一起載入。公開建置與公開離線單檔不讀取這些檔案。
  const privateTabletop = privateClasses ? PRIVATE_TABLETOP_FILES.map(name => {
    const file = path.join(__dirname, "..", "content", "private", name);
    return fs.existsSync(file) ? "\n" + fs.readFileSync(file, "utf8") : "";
  }).join("") : "";
  if (privateClasses) checkStateGrants(privateClasses, feats, spells);
  const readerBaseline = { file: path.join(__dirname, "..", "content", "private", "reader-baseline.json"),
    update: updateReaderBaseline, warn: quiet ? undefined : console.warn, info: log };
  const changed = [
    ...writeReferenceData(publicClasses, { stampIndex: stampVersion }),
    ...writeCoreRules(quickBuild, { stampIndex: stampVersion }),
    ...writeEquipmentData(equipment, { stampIndex: stampVersion }),
    ...writeMagicItemData(magicItems, { stampIndex: stampVersion }),
    ...writeBestiaryData(bestiary, { stampIndex: stampVersion }),
    ...writeSpellData(publicSpells, { stampIndex: stampVersion }),
    ...writeSiteData(publicClasses, { privateClasses, multiclassRules: publicMulticlassRules, stampIndex: stampVersion,
      privateSource: privateClasses ? renderPrivateClassDescriptions(publicClasses, privateClassDescriptions, spells)
        + privateSpellSource + renderPrivateFeatText(feats, privateFeatNames)
        + renderPrivateBackgrounds(backgrounds, classes) + renderPrivateRaces(races, privateRaceDescriptions)
        + renderPrivateBestiaryData(privateBestiary) + renderPrivateBestiaryDescriptions(privateBestiaryDescriptions)
        + renderPrivateMagicItemData(privateMagicItems) + renderPrivateReferenceBook(undefined, readerBaseline) + privateTabletop : "" }),
    ...writeFeatData(publicFeats, { stampIndex: stampVersion }),
    ...writeBackgroundData(publicBackgrounds, publicClasses, { stampIndex: stampVersion }),
    ...writeRaceData(publicRaces, { stampIndex: stampVersion })
  ];
  const playableCount = [...spells.values()].filter(spell => spell.site).length;
  const summonCount = bestiary.rows.filter(row => row.summon).length;
  const magicItemCount = magicItems.items.size + (privateMagicItems?.items.size || 0);
  log(`內容檢查通過：${playableCount} 個可用法術（另 ${spells.size - playableCount} 個只供查閱）、${classes.size} 個職業、${[...classes.values()].reduce((sum, classDef) => sum + classDef.subclasses.length, 0)} 個子職、${feats.size} 個專長、${backgrounds.size} 個背景、${races.size} 個種族、怪物資料庫 ${browseCreatures.size - summonCount} 隻（另 ${summonCount} 張召喚物卡）、${magicItemCount} 件魔法物品、${equipment.catalogIds.length} 種物品欄品項（內容包：${packs.join("、")}${multiclassRules ? "，含兼職規則" : ""}）。`);
  log(changed.length ? `已更新：${[...new Set(changed)].join("、")}。` : "網站資料沒有變動。");
  return changed;
}

if (require.main === module) {
  try {
    const stampVersion = process.argv.includes("--stamp-version");
    build({ updateIdBaseline: process.argv.includes("--update-id-baseline"),
      updateReaderBaseline: process.argv.includes("--update-reader-baseline"), stampVersion, publicOnly: stampVersion || process.argv.includes("--public-only") });
  } catch (error) {
    if (!(error instanceof ContentError)) throw error;
    console.error(`建置失敗：${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { build, checkReservedUserPrefix, PRIVATE_TABLETOP_FILES };
