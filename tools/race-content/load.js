// 讀取公開種族與選用的私人包，做 schema 驗證與跨檔檢查。任何錯誤都丟出 ContentError。
"use strict";
const fs = require("fs");
const path = require("path");
const { ROOT, loadSkillAbilities, loadRollModeTargets, loadSpellCatalog, loadLanguageOptions } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");

const PDF_PLACEHOLDERS = new Set(["proficiency", "choice", "cantrip", "conModifier", "breathSaveDc", "breathDice"]);

// 選項的預設文字：label 預設 name、pdfLabel 預設 label、draftValue 預設小節標題（name，有 subtitle 時加括號）。
const optionHeading = option => option.subtitle ? `${option.name}（${option.subtitle}）` : option.name;
const optionLabel = option => option.label || option.name;
const optionPdfLabel = option => option.pdfLabel || optionLabel(option);
const optionDraftValue = option => option.draftValue || optionHeading(option);

// 種族的全部跑團動作，依種族頁順序（血統選項的動作接在 choice 特質之後），附上所屬的特質或選項。
function getRaceActions(race) {
  return race.traits.flatMap(trait => [
    ...(trait.actions || []).map(action => ({ action, trait })),
    ...(trait.choice ? race.choice.options.flatMap(option => (option.actions || []).map(action => ({ action, option }))) : [])
  ]);
}

// 回傳 Map（種族 ID → 內容，各包依檔名排序，私人種族接在公開種族之後）。
function loadRaces({ includePrivate = false, publicRaces, privateDir = path.join(CONTENT_DIR, "private", "races") } = {}) {
  const errors = [];
  const validate = createSchemaValidators(["feature", "feat", "race"]).race;
  const races = includePrivate ? new Map(publicRaces || loadRaces()) : new Map();
  for (const file of listYaml(includePrivate ? privateDir : path.join(CONTENT_DIR, "srd", "races"))) {
    const where = path.relative(ROOT, file).replace(/\\/g, "/");
    let data;
    try { data = readYamlFile(file); } catch (error) { errors.push(error.message); continue; }
    if (!validate(data)) { errors.push(...schemaErrors(validate, where)); continue; }
    if ((data.source === "private") !== includePrivate) errors.push(`${where}：私人種族須放在 content/private/races 並標記 source: private`);
    if (includePrivate && (data.choice || data.traits.some(trait => trait.resource?.kind === "checkboxes"))) {
      errors.push(`${where}：私人種族不支援需要在首頁預留欄位的血統選單與資源勾選框`);
    }
    if (path.basename(file).replace(/\.ya?ml$/, "") !== data.id) errors.push(`${where}：檔名應為 ${data.id}.yaml`);
    if (races.has(data.id)) errors.push(`${where}：種族 ID「${data.id}」重複（${races.get(data.id).file}）`);
    else races.set(data.id, { ...data, file: where });
  }
  if (!errors.length) {
    races.forEach(race => checkRace(race, errors));
    checkUniqueAcrossRaces(races, errors);
  }
  if (errors.length) throw new ContentError(`種族內容檢查失敗（${errors.length} 項）：\n- ${errors.join("\n- ")}`);
  return races;
}

// 覆蓋只交給私人包的顯示文字產生器。公開與本機目錄共用種族物件，不能在這裡改寫。
function loadPrivateRaceDescriptions(races, file = path.join(CONTENT_DIR, "private", "race-descriptions.yaml")) {
  if (!fs.existsSync(file)) return {};
  const descriptions = readYamlFile(file);
  const where = path.relative(ROOT, file).replace(/\\/g, "/");
  const validate = createSchemaValidators(["race-descriptions"])["race-descriptions"];
  if (!validate(descriptions)) throw new ContentError(schemaErrors(validate, where).join("\n"));
  for (const [id, entry] of Object.entries(descriptions)) {
    const race = races.get(id);
    if (!race) throw new ContentError(`${where}：找不到種族 ID「${id}」`);
    for (const value of Object.keys(entry.options || {})) {
      if (!race.choice?.options.some(option => option.value === value)) {
        throw new ContentError(`${where}：種族「${id}」找不到血統選項「${value}」`);
      }
    }
  }
  return descriptions;
}

function checkRace(race, errors) {
  const where = race.file;
  const catalog = loadSpellCatalog();
  const skills = loadSkillAbilities();
  const choice = race.choice;
  const options = choice?.options || [];
  // 草稿的欄位不能互相覆蓋。現行精靈只有一格種族技能，人類的專長另有專屬匯入流程。
  if (race.traits.filter(trait => trait.skillChoice).length > 1) errors.push(where + "：目前只支援一個種族技能選擇");
  if (race.sizes.length > 1 && race.sizes[0].size === race.sizes[1].size) errors.push(where + "：種族體型不可重複");
  const display = choice?.display.type;
  const traitIds = new Set();
  race.traits.forEach(trait => {
    if (traitIds.has(trait.id)) errors.push(`${where}：特質 ID「${trait.id}」重複`);
    traitIds.add(trait.id);
    if (trait.skillChoice && trait.level > 1) errors.push(where + "：種族技能選擇須在 1 級取得");
    if (trait.feat && (race.id !== "human" || trait.feat.key !== "human-origin" || trait.level > 1)) {
      errors.push(where + "：目前只支援人類 1 級的起源專長選擇（human-origin）");
    }
    if (!trait.text && !(trait.id === "darkvision" && race.darkvision)) errors.push(`${where}：特質「${trait.name}」須有 text（只有 id 為 darkvision 且種族有 darkvision 時可省略）`);
    if (trait.afterChoice && !trait.choice) errors.push(`${where}：特質「${trait.name}」有 afterChoice 時須寫 choice: true`);
    if (trait.afterChoice && display !== "lineage-table") errors.push(`${where}：afterChoice 只能接在 lineage-table 表格之後`);
    (trait.advantage || []).filter(target => !loadRollModeTargets().includes(target))
      .forEach(target => errors.push(`${where}：特質「${trait.name}」advantage 的「${target}」不是技能 ID、「先攻」或「力量豁免」等豁免`));
    for (const skill of trait.hint?.roll?.skills || []) {
      if (!Object.hasOwn(skills, skill)) errors.push(`${where}：特質「${trait.name}」擲骰提示不認得技能「${skill}」`);
    }
    if (Array.isArray(trait.skillChoice)) trait.skillChoice.forEach(skill => {
      if (!Object.hasOwn(skills, skill)) errors.push(`${where}：技能「${skill}」不在 character-rules.js 的 CharacterSkillAbilities`);
    });
    const resource = trait.resource;
    if (resource) {
      const checkboxes = resource.kind === "checkboxes";
      if (checkboxes !== Boolean(resource.container && resource.checkbox)) errors.push(`${where}：資源「${resource.key}」的 container 與 checkbox 只能（且必須）用在 kind: checkboxes`);
      if (resource.requiresChoice && (!checkboxes || !choice)) errors.push(`${where}：資源「${resource.key}」的 requiresChoice 只能用在有 choice 的種族的 checkboxes 資源`);
      if ((resource.kind === "inspiration") === Boolean(resource.uses)) errors.push(`${where}：資源「${resource.key}」${resource.kind === "inspiration" ? "（inspiration）不可寫" : "須寫"} uses`);
      if (resource.recover && resource.kind) errors.push(`${where}：資源「${resource.key}」的 recover 只能用在次數資源`);
    }
  });
  const choiceTraits = race.traits.filter(trait => trait.choice);
  if (race.castAbility && race.castAbilityChoices) errors.push(`${where}：castAbility 與 castAbilityChoices 不可同時設定`);
  if (choice ? choiceTraits.length !== 1 : choiceTraits.length) errors.push(`${where}：有 choice 時須剛好一個特質寫 choice: true（沒有 choice 時不可寫）`);

  const values = new Set();
  const drafts = new Set();
  options.forEach(option => {
    const at = `${where} 選項「${option.value}」`;
    if (values.has(option.value)) errors.push(`${at}：選項值重複`);
    values.add(option.value);
    if (drafts.has(optionDraftValue(option))) errors.push(`${at}：快速創角的值「${optionDraftValue(option)}」重複`);
    drafts.add(optionDraftValue(option));
    if (["lineage", "legacy"].includes(choice.draftField) !== Boolean(option.quickBuildIntro)) {
      errors.push(at + "：draftField 為 lineage 或 legacy 時須寫 quickBuildIntro，其他選項不使用");
    }
    if (option.description && !option.short) errors.push(`${at}：有 description 時須寫 short`);
    if (Boolean(option.text) !== (display === "sections")) errors.push(`${at}：text ${display === "sections" ? "必填（display 為 sections）" : "只能用在 display 為 sections"}`);
    if (option.actions && display !== "sections") errors.push(`${at}：選項的 actions 只能用在 display 為 sections`);
    if (Boolean(option.damage) !== (display === "ancestry-table")) errors.push(`${at}：damage ${display === "ancestry-table" ? "必填（display 為 ancestry-table）" : "只能用在 ancestry-table"}`);
    if (option.cantripChoice) {
      const cantrips = catalog.getSpells(option.cantripChoice.spellList, "cantrips");
      if (!cantrips.length) errors.push(`${at}：cantripChoice 的法術表「${option.cantripChoice.spellList}」沒有戲法`);
      else if (!cantrips.some(spell => spell.spellId === option.cantripChoice.default)) errors.push(`${at}：預設戲法「${option.cantripChoice.default}」不在 ${option.cantripChoice.spellList} 戲法表`);
    }
    Object.keys(option.pdf || {}).forEach(level => {
      if (!pdfChoiceLevels(race.pdf.lines).has(Number(level))) errors.push(`${at}：pdf 的 ${level} 級沒有被種族 pdf 的 { choice: ${level} } 使用`);
    });
    (option.pdf ? Object.values(option.pdf).flat() : []).forEach(line => checkPdfPlaceholders(line, at, errors));
  });
  if (display === "lineage-table" && !choice.display.label) errors.push(`${where}：lineage-table 須寫 display.label`);
  if (display === "ancestry-table" && !(choice.display.label && choice.display.columns)) errors.push(`${where}：ancestry-table 須寫 display.label 與 display.columns`);

  [...race.traits.map(trait => [trait.spells, `特質「${trait.name}」`]), ...options.map(option => [option.spells, `選項「${option.value}」`])].forEach(([spells, at]) => {
    (spells || []).forEach(entry => {
      const spell = catalog.getSpell(entry.spell);
      if (!spell) errors.push(`${where} ${at}：法術「${entry.spell}」不是可用法術（content/srd/spells 中有 site 區塊的法術）`);
      else if (spell.level === 0 && entry.freeUses) errors.push(`${where} ${at}：戲法「${entry.spell}」不可寫 freeUses`);
    });
  });

  const resources = new Set(race.traits.flatMap(trait => trait.resource ? [trait.resource.key, trait.resource.container].filter(Boolean) : []));
  for (const item of [...race.traits, ...(choice?.options || [])]) {
    if (item.hint?.resource && !resources.has(item.hint.resource)) errors.push(`${where}：找不到提示所需的資源 ${item.hint.resource}`);
  }
  getRaceActions(race).forEach(({ action }) => {
    if (action.resource && !resources.has(action.resource)) errors.push(`${where} 動作「${action.id}」：resource「${action.resource}」不是此種族的資源 key 或 container`);
    if (action.behavior && action.tabletop) errors.push(`${where} 動作「${action.id}」：behavior 與 tabletop 只能擇一`);
    if (action.behavior && action.healingDie) errors.push(`${where} 動作「${action.id}」：behavior 與 healingDie 只能擇一`);
  });

  if (!choice && (race.pdf.choiceFallback || pdfChoiceLevels(race.pdf.lines).size)) errors.push(`${where}：沒有 choice 的種族，pdf 不可用 choiceFallback 或 { choice }`);
  if (choice && !race.pdf.choiceFallback) errors.push(`${where}：有 choice 的種族，pdf 須寫 choiceFallback`);
  flattenPdfStrings(race.pdf.lines).forEach(line => checkPdfPlaceholders(line, `${where} pdf`, errors));
  if (/\n\n\n/.test(race.description)) errors.push(`${where}：description 的段落之間只空一行`);
  if (/[<>]|\*\*|\[\[/.test(race.description)) errors.push(`${where}：description 只能是純文字`);

  // 語言 1、2 下拉由 sheet-utils.js 的語言清單產生：標準語言，加上標了 raceOption 的稀有語言。
  const { base, rare } = loadLanguageOptions();
  const listed = [...base, ...rare.filter(option => option.raceOption)];
  (race.languageOptions || []).forEach(language => {
    if (!listed.some(option => option.value === language)) errors.push(`${where}：語言「${language}」不在語言 1、2 的選單（sheet-utils.js 的標準語言或標了 raceOption 的稀有語言）`);
  });
}

function pdfChoiceLevels(lines, found = new Set()) {
  lines.forEach(line => {
    if (typeof line === "string") return;
    if (line.choice) found.add(line.choice);
    if (line.lines) pdfChoiceLevels(line.lines, found);
  });
  return found;
}

function flattenPdfStrings(lines) {
  return lines.flatMap(line => typeof line === "string" ? [line] : line.lines ? flattenPdfStrings(line.lines) : line.fallback);
}

function checkPdfPlaceholders(line, where, errors) {
  for (const match of line.matchAll(/\{([^{}]*)\}/g)) {
    if (!PDF_PLACEHOLDERS.has(match[1])) errors.push(`${where}：「${line}」的 {${match[1]}} 不是 PDF 可用的數值（可用：${[...PDF_PLACEHOLDERS].join("、")}）`);
  }
}

// 跑團動作 key、資源 key、選單 ID 在所有種族間不可重複。
function checkUniqueAcrossRaces(races, errors) {
  const seen = new Map();
  const claim = (kind, id, owner) => {
    const key = `${kind}:${id}`;
    if (seen.has(key)) errors.push(`${owner}：${kind}「${id}」與 ${seen.get(key)} 重複`);
    else seen.set(key, owner);
  };
  races.forEach(race => {
    getRaceActions(race).forEach(({ action }) => claim("動作 key", action.key, race.file));
    race.traits.forEach(trait => { if (trait.resource) claim("資源 key", trait.resource.key, race.file); });
    if (race.choice) claim("選單 ID", race.choice.id, race.file);
    for (const option of race.choice?.options || []) {
      if (option.cantripChoice) claim("選單 ID", option.cantripChoice.field, race.file);
    }
  });
}

module.exports = { loadRaces, loadPrivateRaceDescriptions, getRaceActions, optionHeading, optionLabel, optionPdfLabel, optionDraftValue };
