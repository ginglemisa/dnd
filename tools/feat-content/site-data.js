// 網站讀取的專長資料：npm run build 由 content/srd/feats 產生根目錄的 feat-content.generated.js（衍生產物，不提交）。
// featRules 是結構化規則（網站以此判斷類別、資格、可否重複與跑團動作），featText 是建置組好的顯示文字。
// 選單的類別與來源字樣、副標的先決條件文字都由規則產生；類別字樣、來源標籤與說明取自 character-rules.js。
// index.html 載入此檔的快取版本（?v=）是檔案內容的雜湊，只在上線建置（--stamp-version）時改寫。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT, contentSourceLabel, contentSourceName, contentSourceNotice, featTypeLabel, featTypeMinLevel, damageTypeLabel } = require("../content/site-sources");
const { loadCoreRules } = require("../core-rules");
const { ContentError } = require("../content/errors");
const { renderInline } = require("../content/markdown");
const { writeIfChanged, contentVersion, stampScriptVersion } = require("../content/output");
const { actionEffectNames } = require("./load");

const OUTPUT_NAME = "feat-content.generated.js";
const OUTPUT_FILE = path.join(ROOT, OUTPUT_NAME);
const INDEX_FILE = path.join(ROOT, "index.html");

const armorPrerequisites = { lightArmor: "輕甲", mediumArmor: "中甲", heavyArmor: "重甲", shield: "盾牌" };
const armorRequirement = feat => Object.keys(armorPrerequisites).find(key => feat.prerequisite?.[key]);
function featRules(feat) {
  const { guidance, notes, ...companion } = feat.companion || {};
  const picks = [];
  const damageOptions = values => values.map(value => ({ value, label: damageTypeLabel(value) }));
  const { saves, resistances } = feat.grants || {};
  if (saves) picks.push({ key: "saves", count: saves.choose, label: "豁免熟練",
    options: Object.entries(loadCoreRules().abilities).map(([value, label]) => ({ value, label })) });
  if (resistances) picks.push({ key: "resistances", count: resistances.choose, label: "傷害抗性", options: damageOptions(resistances.from) });
  return {
    type: feat.type,
    ...(feat.companion ? { companion } : {}),
    source: feat.source,
    ...(feat.repeatable ? { repeatable: true } : {}),
    ...feat.prerequisite,
    ...(picks.length ? { picks } : {}),
    ...(feat.damageChoice ? { modePick: { key: "mode", count: 1, label: "傷害類型", unique: true, options: damageOptions(feat.damageChoice) } } : {}),
    ...(feat.grantsSpellcasting ? { grantsSpellcasting: true } : {}),
    ...(feat.grants ? { grants: JSON.parse(JSON.stringify(feat.grants)) } : {}),
    ...(feat.weaponDamage ? { weaponDamage: feat.weaponDamage } : {}),
    ...(feat.toolOptions ? { toolOptions: feat.toolOptions } : {}),
    ...(feat.shopDiscountPercent ? { shopDiscountPercent: feat.shopDiscountPercent } : {}),
    ...(feat.stateGrants ? { stateGrants: feat.stateGrants } : {}),
    // 次數資源：形狀同角色卡自訂專長（user-content-character-effects.js 的 toFeatRules），character-rules.js 的 getCharacterResourceSpecs 讀。
    ...(feat.resource ? { resource: { key: feat.resource.key, label: feat.resource.label || feat.name || feat.id, uses: { ...feat.resource.uses },
      recover: { ...feat.resource.recover } } } : {}),
    ...(feat.quickRitual ? { quickRitual: true } : {}),
    ...(feat.grantRollAdvantage ? { grantRollAdvantage: true } : {}),
    ...(feat.skillChoice ? { skillChoice: {
      count: feat.skillChoice.count,
      from: Array.isArray(feat.skillChoice.from) ? [...feat.skillChoice.from] : feat.skillChoice.from,
      ...(feat.skillChoice.orTool ? { orTool: true } : {}),
      ...(feat.skillChoice.expertiseIfProficient ? { expertiseIfProficient: true } : {})
    } } : {}),
    // 給予法術（同角色卡自訂專長的形狀，user-content-character-effects.js 的 getActiveGrantedSpells 讀）：序號照清單從 1 起算。
    ...(feat.spells ? { spells: feat.spells.map((spell, index) => ({ n: index + 1, ...spell })) } : {}),
    ...(feat.spellAbility ? { spellAbility: { kind: feat.spellAbility.kind, ...(feat.spellAbility.ability ? { ability: feat.spellAbility.ability } : {}),
      ...(feat.spellAbility.from ? { from: ["str", "dex", "con", "int", "wis", "cha"].filter(id => feat.spellAbility.from.includes(id)) } : {}) } } : {}),
    // 跑團提示（tabletop-mode.js 的 getContentFeatHintEntries 讀）。
    ...(feat.truesight ? { truesight: feat.truesight } : {}),
    ...(feat.blindsight ? { blindsight: feat.blindsight } : {}),
    ...(feat.hints ? { hints: feat.hints.map(hint => ({ ...hint, panels: [...hint.panels] })) } : {}),
    actions: (feat.actions || []).map(action => ({
      key: action.key,
      mode: action.mode,
      label: action.label,
      level: action.level || 1,
      ...(action.proficiencyValue ? { proficiencyValue: true } : {}),
      ...(action.healing ? { healing: action.healing } : {}),
      ...(action.useResource ? { useResource: true } : {}),
      ...(action.dice ? { dice: action.dice } : {})
    }))
  };
}

// 副標的先決條件：通用專長與傳奇恩惠為類別的等級門檻（「4 級以上」「19 級以上」）加 prerequisite；戰鬥風格專長須有職業特性。
function prerequisiteText(feat) {
  if (feat.type === "style") return "需具備職業特性「戰鬥風格」";
  const minLevel = featTypeMinLevel(feat.type);
  const prerequisite = feat.prerequisite || {};
  const condition = prerequisite.abilities ? `${prerequisite.abilities.map(id => loadCoreRules().abilities[id]).join("或")} 13+`
    : armorRequirement(feat) ? `具${armorPrerequisites[armorRequirement(feat)]}訓練`
      : prerequisite.spellcastingFeature ? (prerequisite.spellcastingFeature === "either" ? "具施法或契約魔法特性" : "具施法特性")
      : prerequisite.spellcasting ? "具施法或契約魔法能力" : "";
  return [minLevel > 1 ? `${minLevel} 級以上` : "", condition].filter(Boolean).join("；");
}

const escapeHtml = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (text, where) => renderInline(text, { resolveValue: () => { throw new ContentError(`${where}：專長文字不可使用數值標記`); } }, where);
const plain = text => text.replace(/\[\[([^\]]+)\]\]/g, "$1");
// 補充段落：一段或多段（清單）。
const afterParagraphs = effect => effect.after === undefined ? [] : [].concat(effect.after);
// 效果的純文字（跑團動作說明、快速創角草稿）：內容、「·」清單、空一行的補充段落。
const effectPlain = effect => plain(`${effect.text}${(effect.list || []).map(item => `\n·${item}`).join("")}${afterParagraphs(effect).map(paragraph => `\n\n${paragraph}`).join("")}`);

function featText(feat, names) {
  const where = feat.file;
  const name = names?.name || feat.id;
  const english = names?.nameEn ? ` <small class="user-work-name-en" lang="en" data-creature-links="off">${escapeHtml(names.nameEn)}</small>` : "";
  // 類別：選單與 PDF 的簡稱、說明副標的全名。
  const type = featTypeLabel(feat.type);
  if (!type) throw new ContentError(`${where}：專長類別「${feat.type}」沒有 character-rules.js 的顯示名稱`);
  const sourceLabel = contentSourceLabel(feat.source);
  const notice = contentSourceNotice(feat.source);
  const prerequisite = prerequisiteText(feat);
  const subtitle = `${type.full}${sourceLabel ? `・${sourceLabel}` : ""}${prerequisite ? `（${prerequisite}）` : ""}`;
  const spacer = `<div class="feat-desc-spacer"></div>`;
  // 說明 HTML：標題、副標，內文每個效果前空一段；提示框輸出為 span（網站顯示時換成說明按鈕，見 feat-ui.js）。
  const body = feat.effects.map((effect, index) => {
    const at = `${where} effects[${index}]`;
    return spacer + `<div><strong>${escapeHtml(effect.name)}</strong>：${inline(effect.text, at)}</div>`
      + (effect.list || []).map(item => `<div>${inline(`·${item}`, at)}</div>`).join("")
      + afterParagraphs(effect).map(paragraph => spacer + `<div>${inline(paragraph, at)}</div>`).join("");
  }).join("") + (notice ? spacer + `<div class="feat-expansion-notice">${escapeHtml(notice)}</div>` : "");
  const effects = new Map(feat.effects.map(effect => [effect.name, effect]));
  const pdf = feat.pdf && (name === feat.id || feat.source === "private") ? [...feat.pdf] : [contentSourceName(name, "", [type.short]), ...(feat.pdf || []).slice(1)];
  return {
    ...names,
    label: contentSourceName(name, feat.source, [type.short]),
    ...(feat.companion ? { companion: { guidance: feat.companion.guidance, notes: feat.companion.notes } } : {}),
    html: `<div class="feat-desc-title">${escapeHtml(name)}${english}</div><div class="feat-desc-subtitle">${escapeHtml(subtitle)}</div><div class="feat-desc-body">${body}</div>`,
    plain: [name, subtitle, "", feat.effects.map(effect => `${effect.name}：${effectPlain(effect)}`).join("\n\n"), ...(notice ? ["", notice] : [])].join("\n"),
    // PDF 不列來源標籤。
    pdf,
    // 跑團說明：一個效果時只有內容；列多個效果時每段寫「名稱：內容」，段落之間空一行。
    actions: Object.fromEntries((feat.actions || []).map(action => {
      const names = actionEffectNames(action);
      return [action.key, action.tabletop || (names.length === 1 ? effectPlain(effects.get(names[0]))
        : names.map(name => `${name}：${effectPlain(effects.get(name))}`).join("\n\n"))];
    }))
  };
}

function renderPrivateFeatText(feats, names) {
  const entries = Object.entries(names).map(([id, entry]) => [id, featText(feats.get(id), entry)]);
  const rules = [];
  for (const [id, feat] of feats) {
    if (feat.source !== "private") continue;
    const { name, nameEn, reference, referenceEn, quickBuildIntro } = feat;
    entries.push([id, { ...featText(feat, { name, nameEn }), reference, referenceEn, quickBuildIntro }]);
    rules.push([id, featRules(feat)]);
  }
  const text = entries.length ? "\nconst privateFeatText = " + JSON.stringify(Object.fromEntries(entries)) + ";\n" : "";
  if (!rules.length) return text;
  const data = { order: [...feats.keys()], rules: Object.fromEntries(rules) };
  return text + "const privateFeatData = " + JSON.stringify(data) + ";\n";
}

function renderFeatData(feats) {
  if ([...feats.values()].some(feat => feat.source === "private")) throw new ContentError("公開專長產物不可包含私人專長");
  const ids = [...feats.keys()];
  const rules = Object.fromEntries(ids.map(id => [id, featRules(feats.get(id))]));
  const text = Object.fromEntries(ids.map(id => [id, featText(feats.get(id))]));
  const entries = map => ids.map(id => `  ${JSON.stringify(id)}: ${JSON.stringify(map[id])}`).join(",\n");
  const source = `// ${OUTPUT_NAME}：由 npm run build 從 content/srd/feats 的專長內容檔產生，請勿手動修改。
// featRules：各專長的結構化規則（類別、來源、可否重複、先決條件、技能熟練選擇、給予（grants）、給予法術（spells、spellAbility）、次數資源、跑團動作的 key／分頁／名稱／等級／扣次數／骰式），依專長選單順序。
// featText：建置組好的顯示文字（label 選單文字、html 說明、plain 純文字說明、pdf PDF 專長欄各行、actions 跑團動作說明）。
const featRules = (() => {
  const rules = {
${entries(rules)}
  };
  if (typeof privateFeatData === "undefined") return rules;
  return Object.fromEntries(privateFeatData.order.map(id => [id, privateFeatData.rules[id] || rules[id]]));
})();

const featText = {
${entries(text)}
};
`;
  // 確認產生的程式執行結果與資料相同。
  const context = {};
  vm.runInNewContext(`${source}\nthis.result = { featRules, featText };`, context);
  if (JSON.stringify(context.result) !== JSON.stringify({ featRules: rules, featText: text })) throw new ContentError(`${OUTPUT_NAME}：產生結果與資料不同`);
  return source;
}

// 寫入產生檔；stampIndex 為 true 時一併更新 index.html 的快取版本。內容沒變時不改檔案。回傳有變更的檔名。
function writeFeatData(feats, { stampIndex = false } = {}) {
  const source = renderFeatData(feats);
  const changed = [];
  const html = fs.readFileSync(INDEX_FILE, "utf8");
  const updated = stampScriptVersion(html, OUTPUT_NAME, contentVersion(source));
  writeIfChanged(OUTPUT_FILE, source, changed);
  if (stampIndex && updated !== html) {
    fs.writeFileSync(INDEX_FILE, updated);
    changed.push("index.html");
  }
  return changed;
}

module.exports = { renderFeatData, renderPrivateFeatText, writeFeatData };
