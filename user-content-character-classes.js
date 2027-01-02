"use strict";

// 主職與子職的規則掛載、角色能力選擇和生效來源。
const createUserCharacterClasses = ({
  globalScope,
  session,
  format: { isPlainObject },
  kinds: {
    MAX_LEVEL, ABILITIES, ABILITY_LABELS, SUBCLASS_LIMITS, isUserClassId, RACE_TRAIT_ID_PATTERN,
    CLASS_OPTION_SPELL_ID_PATTERN, SPELL_PICK_GROUP_PATTERN, OPTION_LIBRARY_LIMITS, subclassFeatureId,
    SUBCLASS_FEATURE_ID_PATTERN, USER_CLASS_FEATURE_ID_PATTERN, USER_CLASS_OPTION_ID_PATTERN, isClassPickSource,
    isUserSubclassId, isUserSpellId, isUserBackgroundId
  },
  common: {
    WEAPON_CATEGORIES, TEXT_CONTROL_CHARS, ARMOR_TRAINING, languageOptions, USER_PICK_STALE_SUFFIX, copyState,
    onlyKeys, tabletopHints
  },
  grants: {
    PROFICIENCY_GRANT_MAX, PICK_KEYS, PICK_LABELS, grantValueLabel, stateEffectSources, isPickGrant, pickOptions,
    cleanPicks, resolveGrants, fillGrantNames, isSpellPickKey
  },
  templates: {
    describeUserText, describeDiceText, substituteUserText, tableValueAt, characterClassLevel, subclassNameContext,
    contextForSubclass
  },
  classValidation: {
    subclassActionTarget, optionSetCount, CLASS_SPELL_SLOT_SOURCE, classEquipmentRuleIsFixed,
    getClassEquipmentItemLabel, isFixedCraftingGear
  },
  effects: {
    textBlocks, appendInline, plainInline, matchingHints, grantsText, invalidateGrants, pickSlotLimit, getUserTextValues, element,
    appendEnglishName, grantedSpellName, grantedSpellsText, spellPickGroups, spellPickIssues
  },
  getCatalogs
}) => {
  const classById = id => session.state.classes.find(item => item.id === id) || null;
  const builtinClassEntries = () => Object.entries(classStores().rules || {}).filter(([id]) => !appliedClassIds.has(id));
  const builtinClassRules = id => appliedClassIds.has(id) ? null : globalScope.getClassRules?.(id);

  // ── 自訂子職（subclasses，規劃第 19 節 4a）──
  // 職業頁的段落、跑團文字與 classRules 的子職由 attach() 掛上（attachSubclasses），選擇存在角色的 #subclass；
  // 子職能力「玩家選」的值存在角色的 __userContentPicks（subclassPicks，畫面上的下拉只是鏡像）。

  // 作品保留所有分支。讀取時由同一份角色選擇判斷目前生效的能力、法術與動作。
  function modeRule(owner, row) {
    const condition = row.modeCondition;
    if (!condition) return {};
    const modeSource = owner.traits ? `${owner.id}-t${condition.feature}` : subclassFeatureId(owner, { n: condition.feature });
    return { modeSource, modeOptions: [...condition.options] };
  }

  function ruleMatchesMode(rule, picks = session.subclassPicks) {
    const id = rule.modeSource;
    if (!id) return true;
    const found = findClassFeature(id) || findSubclassFeature(id);
    if (!found?.feature.optionSet || found.feature.armorMode) return false;
    const owner = found.record || found.subclass || found.race;
    const state = subclassOptionState(owner, found.feature, id, found.feature.level, picks[id]?.options || []);
    return rule.modeOptions.some(n => state.effective[0] === subclassOptionId(id, { n }));
  }

  function effectiveFeature(owner, feature, picks = session.subclassPicks) {
    const applies = row => !row.modeCondition || ruleMatchesMode(modeRule(owner, row), picks);
    if (!applies(feature)) return null;
    if (!feature.spells?.some(row => row.modeCondition) && !feature.actions?.some(row => row.modeCondition)) return feature;
    return { ...feature, ...(feature.spells ? { spells: feature.spells.filter(applies) } : {}),
      ...(feature.actions ? { actions: feature.actions.filter(applies) } : {}) };
  }

  // 能力依等級排（同一等級照清單順序）。
  const sortedSubclassFeatures = subclass => subclass.features.map((feature, index) => ({ feature, index }))
    .sort((a, b) => a.feature.level - b.feature.level || a.index - b.index).map(item => item.feature);
  const subclassById = id => (session.state.subclasses || []).find(subclass => subclass.id === id) || null;

  /** 子職能力 ID → { subclass, feature }；找不到時 null。 */
  // 自訂種族的特質（<種族 ID>-t<n>，5a）也走同一套（玩家選、跑團文字）：回傳 { subclass: null, race, feature: 特質 }。
  function findSubclassFeature(featureId) {
    const match = SUBCLASS_FEATURE_ID_PATTERN.exec(String(featureId || ""));
    const subclass = match ? subclassById(match[1]) : null;
    const feature = subclass?.features.find(item => item.n === Number(match[2]));
    if (feature) return { subclass, feature };
    const raceMatch = RACE_TRAIT_ID_PATTERN.exec(String(featureId || ""));
    const race = raceMatch ? getCatalogs().raceById(raceMatch[1]) : null;
    const trait = race?.traits.find(item => item.n === Number(raceMatch[2]));
    return trait ? { subclass: null, race, feature: trait } : null;
  }

  // ── 掛上與拿下：classRules[職業].subclasses、classFeatures[職業]、classTabletopText[職業] ──

  const appliedClassIds = new Set();

  function classStores() {
    return {
      rules: typeof classRules === "undefined" ? null : classRules,
      features: typeof classFeatures === "undefined" ? null : classFeatures,
      tabletop: typeof classTabletopText === "undefined" ? null : classTabletopText
    };
  }

  function customClassCastingRules(casting) {
    if (casting.progression === "none") return { spellcasting: "none", progression: {} };
    // 準備法術數首列的等級就是開始施法的等級：之前沒有法術位，開始那一級沿用原表當級的值。
    const start = casting.prepared[0].level;
    const levelsFrom = byLevel => Object.fromEntries(Object.entries(byLevel).map(([level, value]) => [Math.max(start, Number(level)), value]));
    const source = builtinClassRules(CLASS_SPELL_SLOT_SOURCE[casting.progression])?.progression || {};
    const slots = Object.fromEntries(Object.entries(source).filter(([key]) => /^spellSlots[1-9]$/u.test(key))
      .map(([key, column]) => [key, { label: column.label, byLevel: levelsFrom(column.byLevel) }]));
    return {
      ...(start > 1 ? { spellcastingLevel: start } : {}),
      spellcasting: casting.progression, spellcastingAbility: casting.ability,
      spellcastingRules: { ...(casting.list ? { list: casting.list } : {}), spells: [...(casting.spells || [])] },
      progression: {
        ...(casting.cantrips.length ? { cantrips: { label: "戲法", byLevel: castingByLevel(casting.cantrips) } } : {}),
        preparedSpells: { label: "準備法術", byLevel: castingByLevel(casting.prepared) }, ...slots
      }
    };
  }

  function customClassRules(record) {
    const { id, name, shortName, hitDie, proficiencies, subclassLevels, skills } = record;
    const codes = new Map(ABILITIES.map(([code, label]) => [label, code]));
    const [[requirement, baseAbilities]] = Object.entries(record.primaryAbility);
    const multiclassProficiencies = record.multiclass.proficiencies || {};
    const weaponText = value => [
      ...(value.weapons?.categories || []).map(category => WEAPON_CATEGORIES[category]),
      ...(value.weapons?.martialWithProperty || []).map(property => `具${property}的軍用武器`),
      ...(value.weapons?.items || [])
    ].join("、");
    const armorText = value => (value.armor || []).map(category => ARMOR_TRAINING[category]).join("、");
    const toolText = ({ tools }) => {
      if (tools?.fixed) return [].concat(tools.fixed).join("、");
      if (!tools?.chooseFrom) return "";
      const groups = globalScope.ToolProficiencyCatalog?.groups || [];
      const labels = tools.chooseFrom.map(id => groups.find(group => group.id === id)?.label).filter(Boolean);
      return `${labels.join("、")}中選 ${tools.count} 項`;
    };
    const tools = proficiencies.tools;
    return {
      id, name, nameEn: record.nameEn, shortName, source: "user", maxLevel: MAX_LEVEL, hitDie,
      subclassLevels, subclassLevel: subclassLevels[0] ?? null, defaultSubclass: "", subclasses: [],
      saves: record.saves.map(label => codes.get(label)), skills, ...customClassCastingRules(record.spellcasting),
      proficiencies: { ...proficiencies, ...(tools ? { tools: { ...tools, field: `${id}-tool${typeof tools.fixed === "string" ? "" : "-"}` } } : {}) },
      profile: { weapons: weaponText(proficiencies), armor: armorText(proficiencies), tools: toolText(proficiencies) },
      multiclass: { ...record.multiclass, weapons: weaponText(multiclassProficiencies), armor: armorText(multiclassProficiencies),
        tools: toolText(multiclassProficiencies) },
      primaryAbility: { [requirement]: baseAbilities.map(label => codes.get(label)) },
      values: {}, cantripChoices: [], appendix: [],
      ...(record.equipment ? { equipment: {
        A: [{ id: "default", label: "", ...record.equipment.A }], B: record.equipment.B
      } } : {}),
      features: sortedSubclassFeatures(record).map(feature => {
        const featureId = subclassFeatureId(record, feature);
        const actions = (feature.actions || []).map(action => subclassActionRule(record, feature, action));
        if (feature.extraAttack) actions.push({ mode: "action", key: `${featureId}-extra-attack`, label: feature.name, level: feature.level, userFeature: featureId });
        return { id: featureId, name: feature.name, level: feature.level, ...modeRule(record, feature), ...(tabletopHints(feature).length ? { hasUserHints: true } : {}),
          ...(feature.feat ? { feat: feature.feat.slice() } : {}),
          ...(feature.attunementLimit ? { attunementLimit: feature.attunementLimit } : {}),
          ...(feature.extraAttack ? { extraAttack: feature.extraAttack } : {}), ...(actions.length ? { actions } : {}),
          ...(feature.resource ? { resource: subclassResourceRule(record, feature) } : {}),
          ...userFeatureOptionRules(feature, featureId) };
      })
    };
  }

  // 準備法術公式的說明：名稱換成文字，引用的共用公式接著列出內容，不露出存檔編號。
  function preparedFormulaText(record, formula, context) {
    const describe = text => describeUserText(describeDiceText(text, { work: record }), context);
    const names = new Set();
    const collect = text => (globalScope.UserContent.describeFormulaText(text, record).match(/〔[^〔〕]+〕/gu) || []).forEach(token => {
      if (names.has(token)) return;
      const shared = record.formulas?.find(row => `〔${row.name}〕` === token);
      if (!shared) return;
      names.add(token);
      collect(shared.expr);
    });
    collect(formula);
    const definitions = [...names].map(token => `${token}＝${describe(record.formulas.find(row => `〔${row.name}〕` === token).expr)}`);
    return [`準備法術公式：${describe(formula)}`, ...definitions].join("。");
  }

  function customClassHtml(record, rule, context) {
    const root = document.createElement("div");
    const creation = element("section", "class-creation-content");
    creation.dataset.classFeaturePanel = "creation";
    if (record.intro) {
      const intro = element("div", "class-feature-tagline");
      record.intro.split("\n").forEach(line => intro.appendChild(element("p", "", line)));
      creation.appendChild(intro);
    }
    const core = element("section", "class-core-creation-info");
    const profile = element("table", "class-core-profile-table");
    profile.setAttribute("aria-label", `${record.name}核心創角資訊`);
    const [[requirement, abilities]] = Object.entries(record.primaryAbility);
    const skills = record.skills.from === "any" ? "任選" : record.skills.from.join("、");
    const rows = [["關鍵屬性", abilities.join(requirement === "all" ? "、" : "或")], ["生命骰", `D${record.hitDie}`],
      ["豁免熟練", record.saves.join("、")], ["技能熟練", `${skills}（選 ${record.skills.choose} 項）`],
      ["武器熟練", rule.profile.weapons], ["護甲訓練", rule.profile.armor], ["工具熟練", rule.profile.tools]];
    const profileBody = document.createElement("tbody");
    rows.forEach(([label, text]) => {
      const row = document.createElement("tr");
      row.append(element("td", "", label), element("td", "", text || "無"));
      profileBody.appendChild(row);
    });
    if (record.equipment) {
      const row = document.createElement("tr");
      const gear = document.createElement("td");
      const { A, B } = record.equipment;
      const names = A.items.map(item => `${getClassEquipmentItemLabel(item)}${item.quantity > 1 ? ` ×${item.quantity}` : ""}`);
      if (A.gold) names.push(`${A.gold} 金幣`);
      for (const [key, label, summary] of [["A", "裝備與金幣", names.join("、")], ["B", "金幣", `${B.gold} 金幣`]]) {
        const line = document.createElement("div");
        const take = element("button", "starting-equipment-take", `（${key}）`);
        take.type = "button";
        take.dataset.startingEquipment = key;
        take.dataset.startingClassId = record.id;
        take.setAttribute("aria-label", `取得（${key}）${label}`);
        line.append(take, " ", summary);
        gear.appendChild(line);
      }
      row.append(element("td", "", "起始裝備"), gear);
      profileBody.appendChild(row);
    }
    profile.appendChild(profileBody);
    core.append(element("h3", "", "核心創角資訊"), profile);
    creation.appendChild(core);
    const table = element("section", "class-feature-table-details");
    table.dataset.classFeatureTable = record.id;
    const wrapper = element("div", "class-feature-table-wrap");
    const grid = element("table", "class-feature-table");
    const head = document.createElement("thead");
    const header = document.createElement("tr");
    const columns = record.table || [];
    const castingColumns = Object.entries(rule.progression);
    ["等級", "熟練加值", "職業特性", ...columns.map(column => column.label), ...castingColumns.map(([, column]) => column.label)]
      .forEach(text => header.appendChild(element("th", "", text)));
    head.appendChild(header);
    const body = document.createElement("tbody");
    for (let level = 1; level <= MAX_LEVEL; level += 1) {
      const row = document.createElement("tr");
      const names = document.createElement("td");
      rule.features.filter(feature => feature.level === level).forEach(feature => {
        if (names.hasChildNodes()) names.append("、");
        const link = element("span", "class-feature-jump", feature.name);
        link.setAttribute("role", "link");
        link.tabIndex = 0;
        link.dataset.featureJump = feature.id;
        link.dataset.featureJumpLevel = String(level);
        names.appendChild(link);
      });
      if (record.subclassLevels.includes(level)) names.append(names.hasChildNodes() ? "、子職特性" : "子職特性");
      if (!names.hasChildNodes()) names.textContent = "—";
      row.append(element("td", "", String(level)), element("td", "", `+${globalScope.calculateProficiencyBonus(level)}`), names);
      columns.forEach(column => {
        const value = tableValueAt(column, level);
        row.appendChild(element("td", "", typeof value === "number" ? String(value) : value ? `${value.count}d${value.sides}` : "—"));
      });
      castingColumns.forEach(([key]) => {
        const value = globalScope.getClassProgressionValue(record.id, key, level);
        row.appendChild(element("td", "", value === null ? "—" : value.formula ? "公式" : String(value)));
      });
      body.appendChild(row);
    }
    grid.append(head, body);
    wrapper.appendChild(grid);
    // 公式只列一次。放在表格的捲動容器裡，角色的表格複製容器時一起帶著。
    const formula = record.spellcasting.prepared?.[0]?.value?.formula;
    if (formula) wrapper.appendChild(element("p", "class-feature-table-note", preparedFormulaText(record, formula, context)));
    table.append(element("h3", "", `${record.name}特性表格`), wrapper);
    creation.appendChild(table);
    const classPanel = element("div", "class-feature-content");
    classPanel.dataset.classFeaturePanel = "class";
    sortedSubclassFeatures(record).forEach(feature => {
      const section = element("section", `${record.id}-feature class-feature-section`);
      section.dataset.featureLevel = String(feature.level);
      section.dataset.featureId = subclassFeatureId(record, feature);
      section.dataset.userFeature = section.dataset.featureId;
      section.appendChild(element("h3", "", `等級 ${feature.level}：${feature.name}`));
      appendSubclassFeatureBody(section, feature, null, context, record);
      classPanel.appendChild(section);
    });
    root.append(creation, classPanel);
    return root.innerHTML;
  }

  // 公式寫的準備法術數跟著屬性走。屬性欄（含魔法物品改變有效值時補發的 input）與物品變動後，重算法術頁的超量提醒。
  let watchingFormulaInputs = false;
  function watchPreparedFormulaInputs() {
    if (watchingFormulaInputs || typeof document === "undefined") return;
    watchingFormulaInputs = true;
    const refresh = () => {
      const formulaCaster = (globalScope.getCharacterClassEntries?.() || []).some(entry =>
        classById(entry.classId)?.spellcasting.prepared?.[0]?.value?.formula);
      if (formulaCaster) globalScope.updatePreparedSpellCounts?.();
    };
    document.addEventListener("input", event => { if (ABILITIES.some(([id]) => id === event.target.id)) refresh(); });
    document.addEventListener("inventory:change", refresh);
  }

  function attachClasses() {
    const { rules, features, tabletop } = classStores();
    if (!rules) return;
    session.state.classes.forEach(record => {
      if (Object.hasOwn(rules, record.id)) return;
      const rule = customClassRules(record);
      rules[record.id] = rule;
      appliedClassIds.add(record.id);
      if (record.spellcasting.prepared?.[0]?.value?.formula) watchPreparedFormulaInputs();
      if (typeof document === "undefined") return;
      const context = { ...subclassNameContext(record.id, record.table, null), work: record };
      if (features) features[record.id] = customClassHtml(record, rule, context);
      if (tabletop) {
        const text = { tabletop: {}, summaries: {} };
        record.features.forEach(feature => {
          const id = subclassFeatureId(record, feature);
          text.tabletop[id] = tabletopBlockHtml(id, feature, feature.text, context);
          if (feature.summary) text.summaries[id] = tabletopBlockHtml(id, feature, feature.summary, context);
        });
        tabletop[record.id] = text;
      }
    });
  }

  function detachClasses() {
    const { rules, features, tabletop } = classStores();
    appliedClassIds.forEach(id => {
      if (rules) delete rules[id];
      if (features) delete features[id];
      if (tabletop) delete tabletop[id];
    });
    appliedClassIds.clear();
  }

  function findClassFeature(featureId) {
    const match = USER_CLASS_FEATURE_ID_PATTERN.exec(String(featureId || ""));
    const record = match ? classById(match[1]) : null;
    const feature = record?.features.find(item => item.n === Number(match[2]));
    return feature ? { record, feature } : null;
  }

  function userFeatureTextContext(featureId) {
    const primary = findClassFeature(featureId);
    if (primary) return { ...subclassNameContext(primary.record.id, primary.record.table), work: primary.record };
    const found = findSubclassFeature(featureId);
    return found?.race ? { work: found.race } : contextForSubclass(found?.subclass);
  }

  // 說明文字 → 職業頁的段落（<p>、<ul class="class-rule-list">），由 DOM 組出，使用者的字不會變成 HTML。
  function appendClassText(parent, text) {
    let list = null;
    textBlocks(text).forEach(block => {
      if (block.kind === "spacer") {
        list = null;
        return;
      }
      if (block.kind === "item") {
        if (!list) {
          list = document.createElement("ul");
          list.className = "class-rule-list";
          parent.appendChild(list);
        }
        const item = document.createElement("li");
        appendInline(item, block.text);
        list.appendChild(item);
        return;
      }
      list = null;
      const paragraph = document.createElement("p");
      appendInline(paragraph, block.text);
      parent.appendChild(paragraph);
    });
  }

  // 一項能力的說明與「給予：」一行（picks：這項能力選的值；沒有時「［抗性］」）。名稱換成文字（角色卡顯示）。
  function appendSubclassFeatureBody(parent, feature, picks, context, owner, spellLabel = "獲得的法術") {
    const picksList = picks ? [picks] : [];
    appendClassText(parent, describeUserText(fillGrantNames(feature.text, feature.grants, picksList), context));
    const grantLine = feature.grants && !feature.hideGrantLine ? grantsText(feature.grants, picksList, { compact: true }) : "";
    // 給予法術（5b）：子職叫「子職法術」，種族特質叫「給予法術」。
    [["效果", grantLine], [spellLabel, feature.hideSpellLine ? "" : grantedSpellsText(feature, owner)]].filter(([, text]) => text).forEach(([label, text]) => {
      const line = element("p", "user-grant-line");
      const head = document.createElement("strong");
      head.textContent = label;
      line.append(head, document.createTextNode(`：${text}`));
      parent.appendChild(line);
    });
  }

  function appendModeCondition(section, owner, feature, active) {
    if (feature.modeCondition) {
      const source = (owner.features || owner.traits).find(item => item.n === feature.modeCondition.feature);
      const names = source.optionSet.items.filter(item => feature.modeCondition.options.includes(item.n)).map(item => item.name);
      section.appendChild(element("p", "user-subclass-options__lead",
        `在「${source.name}」選擇「${names.join("」或「")}」時生效${active === false ? "（目前未生效）" : ""}`));
    }
  }

  function appendSubclassOptionText(item, option, feature, context) {
    item.appendChild(document.createTextNode("："));
    const blocks = textBlocks(optionFillText(option, null, context)).filter(block => block.kind !== "spacer");
    blocks.forEach((block, index) => {
      if (index) item.appendChild(document.createElement("br"));
      appendInline(item, `${block.kind === "item" ? "·" : ""}${block.text}`);
    });
    const grantLine = option.grants && !feature.hideGrantLine ? grantsText(option.grants, [], { compact: true }) : "";
    if (grantLine) item.appendChild(element("span", "user-subclass-option__grant", `效果：${grantLine}`));
  }

  // 職業頁的一段（標題「等級 3：鏽紋刻印（鏽紋子職）」＋「自訂」小標；補充段落沒有標題）。
  function subclassSectionElement(classId, subclass, feature) {
    const section = document.createElement("section");
    section.className = `${classId}-feature class-feature-section user-subclass-section`;
    section.dataset.featureLevel = String(feature.level);
    section.dataset.subclass = subclass.id;
    if (feature.name) {
      const id = subclassFeatureId(subclass, feature);
      section.dataset.featureId = id;
      section.dataset.userFeature = id;
      const title = document.createElement("h3");
      title.append(document.createTextNode(`等級 ${feature.level}：${feature.name}`),
        element("span", "class-subclass-suffix", `（${subclass.shortName}子職）`),
        element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
      section.appendChild(title);
    }
    const context = contextForSubclass(subclass, null);
    appendModeCondition(section, subclass, feature);
    appendSubclassFeatureBody(section, feature, null, context, subclass, "子職法術");
    // 純文字預覽不掛選項控制項。角色已取得的段落由 renderUserFeatureSection 換成可操作版。
    if (feature.optionSet?.items?.length) {
      const set = feature.optionSet;
      const column = subclass.table?.find(item => item.n === set.count?.column);
      const count = optionSetCount(set, subclass.table, feature.level, subclass);
      section.appendChild(optionLead({ set, count, column }));
      const list = element("ul", "class-rule-list");
      feature.optionSet.items.forEach(option => {
        const item = document.createElement("li");
        item.appendChild(element("strong", "", option.name));
        appendSubclassOptionText(item, option, feature, context);
        list.appendChild(item);
      });
      section.appendChild(list);
    }
    return section;
  }

  // 把自訂子職的段落插進職業頁 HTML：該等級有「選擇子職」段落時接在它（與後面內建子職的段落）之後，
  // 沒有時接在該等級最後；排序和 getClassFeatureRules 一致。
  function insertSubclassSections(raw, classId, subclasses) {
    const template = document.createElement("template");
    template.innerHTML = raw;
    const container = template.content.querySelector('[data-class-feature-panel="class"]') || template.content;
    const entryId = globalScope.getClassRules?.(classId)?.features.find(feature => feature.type === "subclass")?.id || "";
    subclasses.forEach(subclass => {
      sortedSubclassFeatures(subclass).forEach(feature => insertSubclassSection(container, classId, subclass, feature, entryId));
      if (subclass.intro || subclass.nameEn) insertSubclassIntro(container, classId, subclass);
    });
    return template.innerHTML;
  }

  // 子職介紹（4c）：一段斜體小字，放在這個子職第一項能力的上方（同一個等級，跟著能力的等級顯示）；每一行一段，純文字、不做數值填空。
  function insertSubclassIntro(container, classId, subclass) {
    const first = container.querySelector(`section[data-subclass="${CSS.escape(subclass.id)}"]`);
    if (!first) return;
    const intro = document.createElement("section");
    intro.className = `${classId}-feature class-feature-section user-subclass-intro`;
    intro.dataset.featureLevel = first.dataset.featureLevel;
    intro.dataset.subclass = subclass.id;
    intro.dataset.userSubclassIntro = subclass.id;
    if (subclass.nameEn) {
      const title = element("strong", "", subclass.name);
      appendEnglishName(title, subclass.nameEn);
      intro.appendChild(title);
    }
    (subclass.intro || "").split("\n").map(line => line.trim()).filter(Boolean).forEach(line => intro.appendChild(element("p", "", line)));
    first.before(intro);
  }

  // 一項能力的段落插進職業頁：該等級有「選擇子職」段落時接在它（與後面內建子職的段落）之後，沒有時接在該等級最後。
  function insertSubclassSection(container, classId, subclass, feature, entryId) {
    const section = subclassSectionElement(classId, subclass, feature);
    const sections = Array.from(container.querySelectorAll("section[data-feature-level]"));
    const sameLevel = sections.filter(item => Number(item.dataset.featureLevel) === feature.level);
    let anchor = sameLevel.find(item => item.dataset.featureId === entryId) || null;
    if (anchor) {
      while (anchor.nextElementSibling?.matches("section[data-subclass]") && Number(anchor.nextElementSibling.dataset.featureLevel) === feature.level) {
        anchor = anchor.nextElementSibling;
      }
    } else if (sameLevel.length) anchor = sameLevel[sameLevel.length - 1];
    if (anchor) anchor.after(section);
    else {
      const later = sections.find(item => Number(item.dataset.featureLevel) > feature.level);
      if (later) later.before(section);
      else container.appendChild(section);
    }
  }

  // 跑團用的段落（classTabletopText）：data-user-text 存原文（名稱、給予選的值在跑團顯示時才代入，action-panel.js 經
  // renderUserFeatureTabletopText 讀），內容是角色卡的文字版（沒載入跑團代入時的備用）。
  function tabletopBlockHtml(featureId, feature, text, context = null) {
    const block = document.createElement("div");
    block.dataset.userText = text;
    block.dataset.userFeature = featureId;
    appendClassText(block, describeUserText(fillGrantNames(text, feature.grants, []), context));
    return block.outerHTML;
  }

  // 次數資源 → 職業內容檔的資源形狀（character-rules.js 的 getCharacterResourceSpecs 照職業資源畫資源列、休息恢復）：
  // key 是 <能力 ID>-r（兼職預備：用能力自己的編號）；點數池是 kind: points；短休不恢復＝沒有 short；隨等級改的恢復方式是 recoverByLevel。
  // 掛載時展開引用的等級欄。跑團依所屬職業等級和角色當下屬性讀 userUses。
  function subclassResourceRule(subclass, feature) {
    const resource = feature.resource;
    const recovery = short => ({ ...(short === 0 ? {} : { short }), ...(resource.recover.long ? { long: resource.recover.long } : {}) });
    const restore = resource.restoreUse && subclassActionTarget(subclass, feature, resource.restoreUse);
    const { column, ...uses } = resource.uses;
    if (column !== undefined) {
      const values = subclass.table?.find(item => item.n === column)?.values || [];
      uses.byLevel = Object.fromEntries(values.map(entry => [String(entry.level), entry.value]));
    }
    return {
      key: `${subclassFeatureId(subclass, feature)}-r`, label: resource.label || feature.name, ...(resource.pool ? { kind: "points" } : {}),
      userUses: uses, recover: recovery(resource.recover.short),
      ...(uses.formula || resource.recover.short?.formula || resource.recover.long ? { formulaOwner: subclass.id } : {}),
      // 主職暫缺或來源種類改變時不開放兌換。點數池必須有固定費用，次數則固定一換一。
      ...(restore && restore.points === (resource.restoreUse.cost !== undefined)
        ? { restoreWith: restore.key, restoreCost: resource.restoreUse.cost } : {}),
      ...(resource.recover.byLevel ? { recoverByLevel: Object.fromEntries(resource.recover.byLevel.map(stage => [String(stage.level), recovery(stage.short)])) } : {})
    };
  }

  // 跑團按鈕 → 職業內容檔的按鈕形狀（action-panel.js 的 getClassActionRules 照內建子職按鈕的流程）：key 是 <能力 ID>-a<n>；
  // 扣的資源 resource（＋名稱 resourceLabel、點數 resourceCost），骰式 dice，userFeature 讓跑團知道要用這個子職的名稱填數字。
  function subclassActionRule(subclass, feature, action) {
    const target = subclassActionTarget(subclass, feature, action.use);
    return {
      ...modeRule(subclass, action), mode: action.mode, key: `${subclassFeatureId(subclass, feature)}-a${action.n}`, label: action.label, level: action.level,
      userFeature: subclassFeatureId(subclass, feature), ...(action.dice ? { dice: action.dice } : {}), ...(action.while ? { while: action.while } : {}),
      ...(action.upgrades ? { upgrades: copyState(action.upgrades), userText: feature.text } : {}),
      ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
      ...(action.use?.from === "spellSlot" ? { spellSlotMinLevel: action.use.minLevel } : {}),
      ...(action.use?.maxCost ? { resourceMaxCost: action.use.maxCost, formulaOwner: subclass.id } : {}),
      ...(target ? { resource: target.key, resourceLabel: target.label, ...(target.points ? { resourceCost: action.use.cost || 1 } : {}) } : {})
    };
  }

  // classRules 的子職形狀：補充段落（沒有名稱）只在職業頁顯示，不是能力（同內建子職的補充段落）。
  // 每級數字的陣列 → 內容檔的 { 等級: 數量 }（classRules 的 spellcastingRules，character-rules.js 的 getSubclassSpellcastingRules() 讀）。
  const castingByLevel = rows => Object.fromEntries(rows.map(row => [row.level, row.value]));

  function toSubclassRules(subclass) {
    const casting = subclass.spellcasting;
    return {
      id: subclass.id, name: subclass.name, nameEn: subclass.nameEn, shortName: subclass.shortName, source: "user",
      // 成為施法者（B2）：形狀同內容檔子職（tools/class-content/rules-data.js）。
      ...(casting ? { spellcasting: casting.progression, spellcastingRules: { list: casting.list, ability: casting.ability,
        cantrips: castingByLevel(casting.cantrips), prepared: castingByLevel(casting.prepared) } } : {}),
      features: sortedSubclassFeatures(subclass).filter(feature => feature.name).map(feature => ({
        id: subclassFeatureId(subclass, feature), level: feature.level, name: feature.name, ...modeRule(subclass, feature),
        ...(tabletopHints(feature).length ? { hasUserHints: true } : {}),
        ...(feature.resource ? { resource: subclassResourceRule(subclass, feature) } : {}),
        ...(feature.actions?.length ? { actions: feature.actions.map(action => subclassActionRule(subclass, feature, action)) } : {}),
        // 選項清單（4c）：PDF 職業特性欄照內建規則，只有「選了就固定」的單選組把選的選項接在標題後（pdf-field-map.js）。
        ...userFeatureOptionRules(feature, subclassFeatureId(subclass, feature))
      }))
    };
  }

  function detachSubclasses() {
    const { rules, features, tabletop } = classStores();
    session.appliedSubclassClasses.forEach((original, classId) => {
      if (rules?.[classId]) rules[classId].subclasses = original.subclasses;
      if (features && Object.hasOwn(features, classId)) features[classId] = original.features;
      const text = tabletop?.[classId];
      original.textIds.forEach(id => {
        if (text?.tabletop) delete text.tabletop[id];
        if (text?.summaries) delete text.summaries[id];
      });
    });
    session.appliedSubclassClasses = new Map();
  }

  function attachSubclasses() {
    const { rules, features, tabletop } = classStores();
    if (!rules) return;
    const canRender = typeof document !== "undefined";
    const byClass = new Map();
    (session.state.subclasses || []).forEach(subclass => {
      if (!rules[subclass.class]) return;
      byClass.set(subclass.class, [...(byClass.get(subclass.class) || []), subclass]);
    });
    byClass.forEach((list, classId) => {
      const classRule = rules[classId];
      const original = { subclasses: classRule.subclasses, features: features?.[classId], textIds: [] };
      classRule.subclasses = [...classRule.subclasses, ...list.map(toSubclassRules)];
      if (canRender && features && typeof original.features === "string") features[classId] = insertSubclassSections(original.features, classId, list);
      if (canRender && tabletop) {
        if (!tabletop[classId]) tabletop[classId] = { tabletop: {}, summaries: {} };
        const text = tabletop[classId];
        if (!text.tabletop) text.tabletop = {};
        if (!text.summaries) text.summaries = {};
        list.forEach(subclass => subclass.features.filter(feature => feature.name).forEach(feature => {
          const id = subclassFeatureId(subclass, feature);
          const context = contextForSubclass(subclass, null);
          text.tabletop[id] = tabletopBlockHtml(id, feature, feature.text, context);
          if (feature.summary) text.summaries[id] = tabletopBlockHtml(id, feature, feature.summary, context);
          original.textIds.push(id);
        }));
      }
      session.appliedSubclassClasses.set(classId, original);
    });
  }

  /**
   * 跑團顯示子職能力的說明或摘要（action-panel.js 讀 classTabletopText 時遇到 data-user-text）：
   * 給予選的值填入這項能力選的值，{感知} 這類名稱數值填空（角色目前的數值）；回傳純文字（清單項目以 ActionPanel.LIST_BULLET 開頭，段落換行）。
   */
  // 選項清單（4c）：說明後面接生效的選項。總覽（overview: true，一句話提醒）：單選組接選項說明（標題由 getSubclassFeatureLabel 接選項名稱），
  // 從清單選 N 項只接名稱；按鈕說明：「已選：」清單列出每個選項的名稱與說明。
  function renderUserFeatureTabletopText(featureId, text, { overview = false, includeOptions = true } = {}) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    const picks = session.subclassPicks[featureId] || {};
    const template = fillGrantNames(String(text ?? ""), found?.feature.grants, [picks]);
    // 種族按鈕由 renderUserActionDescription 代入數值，強化前後都保留原本的段落。
    if (found?.race && !overview) return template;
    const context = userFeatureTextContext(featureId);
    const values = getUserTextValues(context);
    const filled = substituteUserText(template, values, context);
    const compact = overview && !found?.race;
    const lines = compact ? [plainTextOf(filled)] : textBlocks(filled).filter(block => block.kind !== "spacer")
      .map(block => `${block.kind === "item" ? globalScope.ActionPanel.LIST_BULLET : ""}${plainInline(block.text)}`);
    const chosen = includeOptions ? getEffectiveFeatureOptions(found, featureId) : [];
    if (chosen.length) {
      if (overview && found.feature.optionSet.mode === "single") lines.push(plainTextOf(optionFillText(chosen[0].item, values, context)));
      else if (overview) lines.push(`已選：${chosen.map(entry => entry.item.name).join("、")}。`);
      else lines.push("", "已選：", ...chosen.map(entry => `${globalScope.ActionPanel.LIST_BULLET}${entry.item.name}：${plainTextOf(optionFillText(entry.item, values, context))}`));
    }
    return lines.join(compact ? "" : "\n");
  }

  // 呼叫端已按等級與能力本身的條件篩選。自填文字只呈現這一列，沿用摘要時保留原本的選項說明。
  function getFeatureHintEntries(id, panel) {
    const found = findClassFeature(id) || findSubclassFeature(id);
    if (!found) return [];
    const { feature, record, subclass, race } = found;
    const matches = hint => ruleMatchesMode(modeRule(record || subclass || race, hint));
    const hints = matchingHints(feature, panel, matches);
    if (!hints.length) return [];
    const label = (!race && getSubclassFeatureLabel(id)) || feature.name;
    return hints.map(hint => {
      const detail = renderUserFeatureTabletopText(id, hint.text || feature.summary || feature.text,
        { overview: true, includeOptions: !hint.text });
      return { label, detail, group: hint.group || "ability" };
    }).filter(entry => entry.detail);
  }

  /** 跑團提示的標題：自創主職或自訂子職能力的單選組選了選項時，將選項名稱接在能力名稱後。 */
  function getSubclassFeatureLabel(featureId) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (found?.feature.optionSet?.mode !== "single") return null;
    const [chosen] = getEffectiveFeatureOptions(found, featureId);
    return chosen ? `${found.feature.name}（${chosen.item.name}）` : null;
  }

  function modeEntries() {
    const races = getCatalogs().activeRaceTraits().map(({ race, trait, id }) =>
      ({ race, feature: trait, id, level: getCatalogs().characterLevelForRace() }));
    return [...activeUserClassFeatures(), ...activeSubclassFeatures(), ...races]
      .filter(({ feature }) => feature.optionSet?.mode === "single" && !feature.armorMode);
  }

  function getSheetModeChoices() {
    return modeEntries().flatMap(({ record, subclass, race, feature, id, level, classId }) => {
      const owner = record || subclass || race;
      const set = feature.optionSet;
      const referenced = row => row.modeCondition?.feature === feature.n;
      if (!(set.sheet ?? (owner.features || owner.traits).some(item =>
        referenced(item) || tabletopHints(item).some(referenced) || item.actions?.some(referenced) || item.spells?.some(referenced)))) return [];
      const state = subclassOptionState(owner, feature, id, level);
      return [{ id, kind: race ? "race" : record ? "class" : "subclass", classId, ownerName: owner.name,
        name: feature.name, label: set.sheetLabel || feature.name, changeOn: set.changeOn,
        value: state.effective[0] || "", missing: !state.effective.length && Boolean(state.missing.length),
        items: state.items.map(entry => ({ id: entry.id, name: entry.item.name })) }];
    });
  }

  function setSheetModeChoice(id, value) {
    if (globalScope.SHARE_MODE === true) return false;
    const mode = getSheetModeChoices().find(item => item.id === id);
    if (!mode || (value !== "" && !mode.items.some(item => item.id === value)) || (!value && mode.missing)) return false;
    return setSingleOptionChoice(id, value ? [value] : []);
  }

  /**
   * 休息視窗的選項（tabletop-rest.js 的 getRestOptionGroups 讀）：已取得、可以換的單選組，「短休或長休後」兩種休息都列（when: either），
   * 「長休後」只在長休列；說明填目前的數值。[{ key: 能力 ID, when, type: "userOptions", label, choices: [{ id, checked, label, detail }] }]
   */
  function getRestOptionGroups() {
    if (typeof document === "undefined") return [];
    return modeEntries().flatMap(({ record, subclass, race, feature, id, classId, level }) => {
      const set = feature.optionSet;
      if (!["rest", "longRest"].includes(set.changeOn)) return [];
      const owner = record || subclass || race;
      const optionState = subclassOptionState(owner, feature, id, level);
      const context = { ...(race ? {} : subclassNameContext(classId, owner.table, level)), work: owner };
      const values = getUserTextValues(context);
      return [{ key: id, when: set.changeOn === "longRest" ? "longRest" : "either", type: "userOptions",
        label: `等級 ${feature.level}：${feature.name}（${record?.name || race?.name || subclass.shortName + "子職"}）`,
        choices: optionState.items.map(({ item, id: optionId }) => ({ id: optionId, checked: optionState.effective.includes(optionId), label: item.name,
          detail: plainTextOf(optionFillText(item, values, context)) })) }];
    });
  }

  // 數值頁與休息視窗共用同一份選擇。ids 是這項能力要勾的選項（0～1 個）。
  function setSingleOptionChoice(featureId, ids) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (!found?.feature.optionSet || found.feature.armorMode) return false;
    const picks = { ...(session.subclassPicks[featureId] || {}) };
    if (ids.length) picks.options = [...ids];
    else delete picks.options;
    if (Object.keys(picks).length) session.subclassPicks[featureId] = picks;
    else delete session.subclassPicks[featureId];
    afterSubclassChoiceChange(null, found.feature);
    return true;
  }

  // ── 子職能力的玩家選（角色資料 __userContentPicks：{ 能力 ID: { saves|languages|resistances|advantage|mastery: [值…], options: [選項 ID…] } }） ──
  // 存的是每一格選的值（空字串是那一格還沒選），作品改了或刪了照樣保留（作品回來就恢復；14.7 多出來的值保留並標示）。
  // options（4c）是選項清單勾的選項 ID（<能力 ID>-o<n>，照勾選先後，沒有空字串）。

  // 選項庫的每一次（21.37）也存在這裡：鍵是選取 ID（<庫 ID>-o<n>，第 2 次起接 @k），值有給予法術的 spell<n>、spellAbility 與備註 note（≤20 字）。
  const CONTENT_PICK_KEYS = Object.freeze([...PICK_KEYS, "mastery", "options", "note", "feat"]);
  const CONTENT_PICKS_MAX = 300;
  // 自創背景的鍵就是作品 ID，只有自選語言。
  const CONTENT_PICK_ID_PATTERN = /^(?:user-bg-[a-z0-9]{8}|user-cl-[a-z0-9]{8}-f[1-9][0-9]{0,2}|user-(?:sc|race)-[a-z0-9]{8}-[ft][1-9][0-9]{0,2}|user-ol-[a-z0-9]{8}-o[1-9][0-9]{0,2}(?:@(?:[2-9]|[1-2][0-9]|30))?)$/u;
  const contentPickSlotLimit = key => isSpellPickKey(key) || key === "note" || key === "feat" ? 1
    : key === "mastery" ? PROFICIENCY_GRANT_MAX : key === "options" ? SUBCLASS_LIMITS.learnOptions[1] : pickSlotLimit(key);
  // 存檔認得的鍵：豁免等給予、武器精通、選項清單，加上給予法術的 spell<n> 與 spellAbility（5b）。
  const isContentPickKey = key => CONTENT_PICK_KEYS.includes(key) || isSpellPickKey(key);
  // 選項 ID 要是這項能力的（能力 ID 只有小寫英數與 -，已由 CONTENT_PICK_ID_PATTERN 檢查）。
  const isOptionIdOf = (featureId, value) => typeof value === "string" && value.startsWith(`${featureId}-o`)
    && /^[1-9][0-9]{0,2}$/u.test(value.slice(featureId.length + 2));
  // UID 與物品欄存檔格式一致；匯入時只檢查形狀，作品、選項或物品暫缺時仍保留。
  const isArmorModePick = (id, pick) => typeof id === "string" && USER_CLASS_FEATURE_ID_PATTERN.test(id) && onlyKeys(pick, ["uid", "optionId"])
    && typeof pick.uid === "string" && /^[A-Za-z0-9_-]{1,24}$/u.test(pick.uid) && isOptionIdOf(id, pick.optionId);

  /** 存檔用（autosave、JSON、分享）：只寫有選值的。 */
  function getContentPicksState() {
    const result = {};
    Object.entries(session.subclassPicks).forEach(([id, picks]) => {
      const entry = {};
      Object.keys(picks || {}).filter(isContentPickKey).forEach(key => {
        const list = Array.isArray(picks?.[key]) ? [...picks[key]] : [];
        while (list.length && !list[list.length - 1]) list.pop();
        if (list.some(Boolean)) entry[key] = list;
      });
      if (isArmorModePick(id, picks?.armorMode)) entry.armorMode = { ...picks.armorMode };
      if (Object.keys(entry).length) result[id] = entry;
    });
    return copyState(result);
  }

  /** 套用角色資料（applyStateObject）：沒有這個欄位時清空。格式已由 isValidPickState 檢查過。 */
  function setContentPicksState(value) {
    session.subclassPicks = isPlainObject(value) ? copyState(value) : {};
    globalScope.markClassContentChanged?.();
    invalidateGrants();
  }

  /** 匯入檢查：__userContentPicks 的形狀（能力 ID、項目、格數、字串、不重複）；不合格整份拒絕。 */
  function isValidContentPicks(value) {
    if (value === undefined) return true;
    if (!isPlainObject(value)) return false;
    const entries = Object.entries(value);
    if (entries.length > CONTENT_PICKS_MAX) return false;
    return entries.every(([id, picks]) => isPlainObject(picks)
      && (USER_CLASS_OPTION_ID_PATTERN.test(id) ? onlyKeys(picks, ["feat", "spell1", "spell2"])
        && (!picks.spell1?.[0] || picks.spell1[0] !== picks.spell2?.[0]) : CONTENT_PICK_ID_PATTERN.test(id)
        && (!isUserBackgroundId(id) || onlyKeys(picks, ["languages"])))
      && Object.entries(picks).every(([key, list]) => key === "armorMode" ? isArmorModePick(id, list)
        : isContentPickKey(key) && Array.isArray(list) && list.length <= contentPickSlotLimit(key)
        && list.every(item => typeof item === "string" && item.length <= 80) && new Set(list.filter(Boolean)).size === list.filter(Boolean).length
        && (key !== "feat" || (isClassPickSource(id) && list.every(item => !TEXT_CONTROL_CHARS.test(item))))
        && (key !== "options" || list.every(item => isOptionIdOf(id, item)))
        && (key !== "note" || list.every(item => item.length <= OPTION_LIBRARY_LIMITS.note && !TEXT_CONTROL_CHARS.test(item)))));
  }

  // 一項能力的玩家選：[{ key, label, count, options: [{ value, label }] }]（豁免、語言、抗性、優勢；武器精通另外算）。
  function subclassPickGroups(feature) {
    return PICK_KEYS.filter(key => isPickGrant(feature.grants?.[key])).map(key => ({
      key, label: PICK_LABELS[key], count: feature.grants[key].choose,
      options: pickOptions(feature.grants, key).map(value => ({ value, label: grantValueLabel(key, value) }))
    }));
  }
  const masteryWeaponOptions = () => (globalScope.getUserFeatMasteryWeapons?.() || []).map(weapon => ({ value: weapon.名稱, label: `${globalScope.formatEquipmentName?.(weapon.名稱) ?? weapon.名稱}（${weapon.精通}）` }));

  // 目前職業、等級已取得的自訂子職能力（兼職預備：經 getCharacterClassEntries，看職業等級）：[{ subclass, feature, id, classId, level（職業等級） }]。
  function activeSubclassFeatures() {
    return (globalScope.getCharacterClassEntries?.() || []).flatMap(entry => {
      const subclass = subclassById(entry.subclassId);
      if (!subclass || subclass.class !== entry.classId) return [];
      return sortedSubclassFeatures(subclass).filter(feature => feature.name && feature.level <= entry.level)
        .map(feature => effectiveFeature(subclass, feature)).filter(Boolean)
        .map(feature => ({ subclass, feature, id: subclassFeatureId(subclass, feature), classId: entry.classId, level: entry.level }));
    });
  }

  // 主職能力看其擁有者的職業等級，與是否起始職、其他職業等級及子職選擇無關。
  function activeUserClassFeatures(classEntries = globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || [], picks = session.subclassPicks) {
    return classEntries.flatMap(({ classId, level, missing }) => {
      const record = !missing && classById(classId);
      return record ? sortedSubclassFeatures(record).filter(feature => feature.level <= level)
        .map(feature => effectiveFeature(record, feature, picks)).filter(Boolean)
        .map(feature => ({ record, feature, id: subclassFeatureId(record, feature), classId, level })) : [];
    });
  }

  function getActiveClassSpellbooks(state) {
    return activeUserClassFeatures(globalScope.getCharacterCasterEntries?.(state, { blank: 0 }) || [], state ? state.__userContentPicks || {} : session.subclassPicks)
      .filter(({ feature }) => feature.spellbook)
      .map(({ feature, id, classId, level }) => ({ id, classId, level, ...feature.spellbook }));
  }

  // 單選組的後續選擇沿用專長格與給予法術，依選項永久 ID 保存，切換時只啟用目前的分支。
  function classOptionChoiceSource({ record, feature, id, level }, picks = session.subclassPicks) {
    if (feature.optionSet?.mode !== "single" || feature.armorMode || level < feature.level) return null;
    const selected = subclassOptionState(record, feature, id, level, picks[id]?.options || []);
    const option = effectiveSubclassOptions(selected)[0];
    const choice = option?.item.playerChoice;
    if (!choice) return null;
    const grant = choice.kind === "style" ? { feat: "style" } : {
      spells: [1, 2].map(n => ({ n, pick: { ring: 0, classes: [choice.list] }, use: "prepared" }))
    };
    return { id: option.id, feature: { name: option.item.name, level: feature.level, ...grant } };
  }

  function classChoiceSources(entries, picks = session.subclassPicks) {
    return entries.flatMap(entry => {
      const choice = classOptionChoiceSource(entry, picks);
      return choice ? [entry, { ...entry, ...choice }] : [entry];
    });
  }

  function getClassFeatSlots(classId, level, picks = session.subclassPicks) {
    return classChoiceSources(activeUserClassFeatures([{ classId, level }], picks), picks).filter(({ feature }) => feature.feat)
      .map(({ feature, id }) => ({ key: id, label: feature.name, type: feature.feat.slice(), level: feature.level }));
  }

  function getClassFeatSelection(featureId, picks = session.subclassPicks) {
    return isClassPickSource(featureId) ? picks[featureId]?.feat?.[0] || "" : "";
  }

  function setClassFeatSelection(featureId, featId) {
    if (globalScope.SHARE_MODE === true || typeof featId !== "string") return false;
    const entry = classChoiceSources(activeUserClassFeatures()).find(item => item.id === featureId && item.feature.feat);
    if (!entry || (featId && ![].concat(entry.feature.feat).includes(globalScope.getFeatRules?.(featId)?.type))) return false;
    const picks = { ...session.subclassPicks[featureId] };
    if (featId) picks.feat = [featId];
    else delete picks.feat;
    if (Object.keys(picks).length) session.subclassPicks[featureId] = picks;
    else delete session.subclassPicks[featureId];
    invalidateGrants();
    return true;
  }

  // ── 子職能力的選項清單（4c，規劃 21.19）：角色勾的選項 ID 存在 __userContentPicks[能力 ID].options（照勾選先後） ──
  const subclassOptionId = (featureId, item) => `${featureId}-o${item.n}`;
  function userFeatureOptionRules(feature, featureId) {
    const set = feature.optionSet;
    return set && !feature.armorMode ? { userOptionSet: { mode: set.mode, ...(set.changeOn ? { changeOn: set.changeOn } : {}),
      items: set.items.map(item => ({ id: subclassOptionId(featureId, item), name: item.name })) } } : {};
  }
  /**
   * 一項能力的選項狀態（level 是職業等級）：count 能選幾項；stored 存檔裡的值（照勾選先後）；valid 還在清單上的；
   * effective 生效的（valid 的前 count 個）；over 超過數量的；missing 找不到的（選項被刪、整份清單被拿掉）。
   */
  function subclassOptionState(owner, feature, featureId, level, stored = session.subclassPicks[featureId]?.options || []) {
    const set = feature.armorMode ? null : feature.optionSet || null;
    const items = set ? set.items.map(item => ({ item, id: subclassOptionId(featureId, item) })) : [];
    const known = new Set(items.map(entry => entry.id));
    const count = set ? optionSetCount(set, owner.table, Math.max(level || 0, feature.level), owner) : 0;
    const valid = stored.filter(id => known.has(id));
    return { set, items, stored, count, valid, effective: valid.slice(0, count), over: valid.slice(count), missing: stored.filter(id => !known.has(id)) };
  }
  // 生效的選項（照清單順序）：[{ item, id }]。
  const effectiveSubclassOptions = optionState => optionState.items.filter(entry => optionState.effective.includes(entry.id));
  function getEffectiveFeatureOptions(found, id) {
    if (!found?.feature.optionSet) return [];
    if (found.race) return effectiveSubclassOptions(subclassOptionState(found.race, found.feature, id, getCatalogs().characterLevelForRace()));
    const { record, subclass, feature } = found;
    const classId = record?.id || subclass.class;
    const entry = (globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || [])
      .find(item => !item.missing && item.classId === classId && (!subclass || item.subclassId === subclass.id));
    return entry && entry.level >= feature.level
      ? effectiveSubclassOptions(subclassOptionState(record || subclass, feature, id, entry.level)) : [];
  }

  function getCraftingFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.crafting).map(({ record, feature, id, classId, level }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.crafting,
      ...(feature.alchemy ? { alchemy: { ...feature.alchemy } } : {}),
      options: effectiveSubclassOptions(subclassOptionState(record, feature, id, level))
        .filter(({ item }) => item.template)
        .map(({ item, id: optionId }) => {
          const template = { ...item.template };
          const available = template.kind === "gear" ? isFixedCraftingGear(globalScope.Inventory?.getCatalogItem?.(template.id))
            : classEquipmentRuleIsFixed(globalScope.MagicItemCatalog?.get?.(template.id));
          return { optionId, name: item.name, template, templateName: getClassEquipmentItemLabel(template), available };
        })
    }));
  }

  function getChargeConversionFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.chargeConversion).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.chargeConversion
    }));
  }

  function getSpellStorageFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.spellStorage).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.spellStorage
    }));
  }

  function getDyingRescueFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.dyingRescue).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.dyingRescue
    }));
  }

  function getClassEntityFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.deployable).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...copyState(feature.deployable)
    }));
  }

  function getTransformationFeatures() {
    return [...activeUserClassFeatures(), ...activeSubclassFeatures()].flatMap(({ feature, id }) =>
      feature.transformation ? [{ featureId: id, name: feature.name, ...copyState(feature.transformation) }] : []);
  }

  function getTransformationTargets() {
    return [...(session.state.classes || []), ...(session.state.subclasses || [])].flatMap(record => record.features
      .filter(feature => feature.transformation)
      .map(feature => [subclassFeatureId(record, feature), `${record.name}・${feature.name}`]));
  }

  function getArmorModeFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.armorMode).map(({ record, feature, id, classId, level }) => {
      const context = { ...subclassNameContext(classId, record.table, level), work: record };
      const values = typeof document === "undefined" ? null : getUserTextValues(context);
      return { classId, className: record.name, featureId: id, featureName: feature.name, target: feature.armorMode.target,
        changeOn: feature.optionSet.changeOn, modes: feature.optionSet.items.map(item => ({
          id: subclassOptionId(id, item), name: item.name, detail: plainTextOf(optionFillText(item, values, context)),
          effects: item.grants ? [grantsText(item.grants, [], { compact: true })].filter(Boolean) : []
        })) };
    });
  }

  function getArmorModeChoice(featureId) {
    const pick = session.subclassPicks[featureId]?.armorMode;
    return isArmorModePick(featureId, pick) ? { ...pick } : null;
  }

  function isArmorModeBoundUid(uid) {
    return typeof uid === "string" && Object.keys(session.subclassPicks).some(id => getArmorModeChoice(id)?.uid === uid);
  }

  const eligibleArmorModeArmor = ({ classId, feature }) => feature.armorMode
    ? globalScope.Inventory?.getArmorModeTarget?.(feature.armorMode.target, classId) || null : null;
  const armorModeOption = ({ id, feature }, optionId) => feature.armorMode
    ? feature.optionSet.items.find(item => subclassOptionId(id, item) === optionId) : undefined;
  const armorModeWearing = (wildShape = globalScope.TabletopMode?.getWildShapeEquipmentWear?.()) => !wildShape || wildShape.armor === true;

  function setArmorModeChoice(featureId, uid, optionId, { restKind = "" } = {}) {
    if (session.writesLocked || globalScope.SHARE_MODE === true || !isArmorModePick(featureId, { uid, optionId })
      || !["", "shortRest", "longRest"].includes(restKind) || !armorModeWearing()) return false;
    const entry = activeUserClassFeatures().find(item => item.id === featureId);
    if (!entry || !armorModeOption(entry, optionId) || eligibleArmorModeArmor(entry)?.uid !== uid) return false;
    const current = getArmorModeChoice(featureId);
    if (current?.uid === uid && current.optionId === optionId) return true;
    const when = entry.feature.optionSet.changeOn;
    if (current && (when === "never" || !restKind || (when === "longRest" && restKind !== "longRest"))) return false;
    session.subclassPicks[featureId] = { ...session.subclassPicks[featureId], armorMode: { uid, optionId } };
    invalidateGrants();
    return true;
  }

  function getActiveArmorModeEffectSources({ wildShape } = {}) {
    if (!armorModeWearing(wildShape)) return [];
    return activeUserClassFeatures().flatMap(entry => {
      const { id, classId, feature } = entry;
      if (!feature.armorMode) return [];
      const pick = getArmorModeChoice(id);
      if (!pick || eligibleArmorModeArmor(entry)?.uid !== pick.uid) return [];
      const item = armorModeOption(entry, pick.optionId);
      if (!item?.grants) return [];
      return [{ source: { kind: "option", classId, id: pick.optionId, label: feature.name + "・" + item.name },
        effects: resolveGrants(item.grants), picks: {}, masteries: [] }];
    });
  }

  function optionEffectSources(owner, feature, id, level, kind, classId) {
    return effectiveSubclassOptions(subclassOptionState(owner, feature, id, level)).filter(entry => entry.item.grants).map(({ item, id: optionId }) => ({
      source: { kind, id: optionId, label: feature.name + "・" + item.name, ...(classId ? { classId } : {}) },
      effects: resolveGrants(item.grants, {}), picks: {}, masteries: []
    }));
  }

  // 職業頁那行灰字：「選 1 項・短休或長休後可以換」「選 4 項（已選 3／4）・升級時可以換」。回傳 [前段, 粗體, 後段]。
  function optionLeadParts({ set, count, valid, column }) {
    if (set.mode === "learn") {
      const amount = column ? `依「${column.label}」決定項數` : `選 ${count} 項`;
      const selected = valid ? `（已選 ${valid.length}／${count}）` : "";
      return [amount + selected + "・", "升級時", "可以換"];
    }
    if (set.changeOn === "never") return ["選 1 項・", "選了就固定", ""];
    if (set.changeOn === "levelUp" || set.changeOn === "anytime") return ["選 1 項・", set.changeOn === "levelUp" ? "升級時" : "隨時", "可以換"];
    return ["選 1 項・", set.changeOn === "longRest" ? "長休後" : "短休或長休後", "可以換"];
  }
  function optionLead(optionState) {
    const [before, strong, after] = optionLeadParts(optionState);
    const lead = element("p", "user-subclass-options__lead", before);
    lead.append(element("strong", "", strong), document.createTextNode(after));
    return lead;
  }
  // 選項說明的數值填空（跑團填數字；context 省略時是角色卡的文字版）。
  const optionFillText = (item, values, context) => values
    ? substituteUserText(fillGrantNames(item.text, item.grants, []), values, context)
    : describeUserText(fillGrantNames(item.text, item.grants, []), context);
  const plainTextOf = text => textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("");

  function featureGrantSource(grants, source) {
    const stored = session.subclassPicks[source.id] || {};
    const picks = cleanPicks(grants, stored);
    const masteries = (Array.isArray(stored.mastery) ? stored.mastery : []).slice(0, grants.weaponMastery || 0).filter(Boolean);
    return { source, effects: resolveGrants(grants, picks), picks, masteries };
  }

  /**
   * 自訂子職與自創主職能力的給予，由 character-rules.js 的 getActiveEffectSources() 彙總。
   * 給予與選項依各自的職業等級生效；主職能力是 class，主職選項是 option，子職兩者皆為 subclass。
   */
  function getActiveSubclassEffectSources({ includeStates = false } = {}) {
    const cached = includeStates ? session.subclassStateGrantCache : session.subclassGrantCache;
    if (cached) return cached;
    if (!(session.state.subclasses || []).length && !session.state.classes.length) return [];
    // 能力自己的給予，接著是生效選項的給予（4c：選了才生效；來源 id 是選項 ID，名稱「能力名稱・選項名稱」）。
    const entries = activeSubclassFeatures().flatMap(({ subclass, feature, id, level }) => {
      const sources = includeStates ? stateEffectSources(feature, { kind: "subclass", id, label: feature.name, classId: subclass.class }) : [];
      if (feature.grants) sources.push(featureGrantSource(feature.grants, { kind: "subclass", id, label: feature.name }));
      if (feature.optionSet) sources.push(...optionEffectSources(subclass, feature, id, level, "subclass"));
      return sources;
    });
    activeUserClassFeatures().forEach(({ record, feature, id, level, classId }) => {
      const source = { kind: "class", id, label: feature.name, classId };
      if (includeStates) entries.push(...stateEffectSources(feature, source));
      if (feature.grants) entries.push(featureGrantSource(feature.grants, source));
      if (feature.optionSet) entries.push(...optionEffectSources(record, feature, id, level, "option", classId));
    });
    if (includeStates) session.subclassStateGrantCache = entries;
    else session.subclassGrantCache = entries;
    Promise.resolve().then(() => {
      session.subclassGrantCache = null;
      session.subclassStateGrantCache = null;
    });
    return entries;
  }

  // 一格下拉的值不在清單上時補一個標示的選項（同專長方框）。
  function setPickSelectOptions(select, options, value, staleSuffix) {
    select.replaceChildren(new Option("請選擇", ""), ...options.map(option => new Option(option.label, option.value)));
    if (value && !options.some(option => option.value === value)) {
      const known = options.find(option => option.value === value);
      const label = known?.label || ABILITY_LABELS[value] || globalScope.getDamageTypeLabel?.(value)
        || languageOptions().find(option => option.value === value)?.label || (CLASS_OPTION_SPELL_ID_PATTERN.test(value) && globalScope.SpellCatalog?.getSpell?.(value) ? grantedSpellName(value) : "")
        || (isUserSpellId(value) ? "找不到的自創法術" : value);
      const stale = new Option(`${label}${staleSuffix}`, value);
      stale.dataset.restoredUnknown = "true";
      stale.dataset.keepLabel = "true";
      select.add(stale);
    }
    select.value = value || "";
  }

  // 改了某一格：存回 subclassPicks，重畫這段的說明，重算給予（豁免自動勾、精通、提醒）並存檔。
  function onSubclassPickChange(section, featureId, key, index, value) {
    const picks = session.subclassPicks[featureId] = { ...(session.subclassPicks[featureId] || {}) };
    const list = Array.isArray(picks[key]) ? [...picks[key]] : [];
    while (list.length <= index) list.push("");
    list[index] = value;
    while (list.length && !list[list.length - 1]) list.pop();
    if (list.length) picks[key] = list;
    else delete picks[key];
    if (!Object.keys(picks).length) delete session.subclassPicks[featureId];
    afterSubclassChoiceChange(section);
  }

  // 勾了或取消一個選項（4c）：單選組只留這一個；從清單選 N 項照勾選先後加在後面（勾滿時其他沒勾的已停用）。
  function onSubclassOptionChange(section, featureId, optionId, checked, single) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (found?.feature.armorMode) return;
    const picks = { ...(session.subclassPicks[featureId] || {}) };
    let list = Array.isArray(picks.options) ? picks.options.filter(id => id !== optionId) : [];
    if (checked) list = single ? [optionId] : [...list, optionId];
    // 找不到的選項太多時（作品刪了很多項），先拿掉最早的那些，存檔照樣在上限內。
    const known = new Set((found?.feature.optionSet?.items || []).map(item => subclassOptionId(featureId, item)));
    while (list.length > SUBCLASS_LIMITS.learnOptions[1] && list.some(id => !known.has(id))) list.splice(list.findIndex(id => !known.has(id)), 1);
    if (list.length) picks.options = list;
    else delete picks.options;
    if (Object.keys(picks).length) session.subclassPicks[featureId] = picks;
    else delete session.subclassPicks[featureId];
    afterSubclassChoiceChange(section, found?.feature);
  }

  // 玩家選或選項改了：重畫這段（section 是 null 時重畫職業頁所有自訂子職段落），重算給予（豁免自動勾、精通、提醒）並存檔。
  function afterSubclassChoiceChange(section, changedFeature) {
    invalidateGrants();
    // 跑團動作清單有快取。改選和還原角色時都要讓它重新讀取目前的動作。
    if (changedFeature?.optionSet) globalScope.markClassContentChanged?.();
    if (section && !changedFeature?.optionSet) renderUserFeatureSection(section);
    else if (typeof document !== "undefined") document.querySelectorAll("#classFeatures section[data-user-feature], .class-features-extra section[data-user-feature], #raceFeatures section[data-user-feature], #backgroundFeatures [data-user-feature]").forEach(renderUserFeatureSection);
    if (changedFeature?.optionSet && typeof document !== "undefined" && typeof globalScope.CustomEvent === "function") {
      document.dispatchEvent(new globalScope.CustomEvent("user-mode-change"));
    }
    if (changedFeature?.optionSet?.items.some(item => item.playerChoice?.kind === "style")
      || (changedFeature?.optionSet && session.state.classes.some(record => record.features.some(item => item.feat && item.modeCondition)))) globalScope.syncDerivedFeatRows?.();
    else globalScope.refreshFeatDerivedEffects?.();
    globalScope.updateWeaponMasteryBadges?.();
    globalScope.syncClassPickChoices?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.scheduleSaveAllFields?.();
    // 勾選框與下拉標 data-state-transient，跑團不會因為它們的 change 事件重畫：跑團開著時直接重畫（提示標題、抗性跟著換）。
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
  }

  // 職業頁上一段自訂子職能力：說明與「給予：」照目前選的值重畫，說明下方是玩家選的下拉（小型原生 select，同專長方框）。
  // 下拉標 data-state-transient（不進存檔，存檔讀 subclassPicks）；同一項的各格不能選重複的值。
  // 自創背景的自選語言（角色能力視窗的背景頁），和種族特質同一種下拉。作者改成不給自選時，已選的值照樣列出讓玩家改回。
  function renderBackgroundPicks(section, background) {
    const picks = session.subclassPicks[background.id] || {};
    const focusedId = section.contains(document.activeElement) ? document.activeElement.id : "";
    section.replaceChildren();
    const groups = subclassPickGroups(background).map(group => ({ ...group, staleSuffix: USER_PICK_STALE_SUFFIX.pick }));
    if (!groups.length && picks.languages?.some(Boolean)) {
      groups.push({ key: "languages", label: PICK_LABELS.languages, count: 0, options: [], staleSuffix: USER_PICK_STALE_SUFFIX.pick });
    }
    appendFeaturePickGroups(section, background.id, background, groups, picks);
    if (focusedId) document.getElementById(focusedId)?.focus();
  }

  function renderUserFeatureSection(section) {
    const featureId = section.dataset.userFeature;
    if (isUserBackgroundId(featureId)) {
      const background = getCatalogs().backgroundById(featureId);
      if (background) renderBackgroundPicks(section, background);
      return;
    }
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (!found) return;
    const owner = found.record || found.subclass || found.race;
    const active = effectiveFeature(owner, found.feature);
    const feature = active || found.feature;
    const picks = session.subclassPicks[featureId] || {};
    const focusedId = section.contains(document.activeElement) ? document.activeElement.id : "";
    Array.from(section.children).filter(child => child.tagName !== "H3").forEach(child => child.remove());
    const context = found.record ? { ...subclassNameContext(found.record.id, found.record.table, null), work: found.record } : found.race ? { work: found.race } : contextForSubclass(found.subclass, null);
    appendModeCondition(section, owner, feature, Boolean(active));
    appendSubclassFeatureBody(section, feature, picks, context, owner, found.subclass ? "子職法術" : "獲得的法術");
    if (!active) return;
    if (feature.transformation) globalScope.Transformation?.appendFeatureControls(section, featureId);
    globalScope.BestiaryViewer?.linkCreatureNames?.(section);
    appendSubclassOptions(section, owner, feature, featureId, context);
    const spellLevel = found.record ? characterClassLevel(found.record.id) || 0 : undefined;
    const spellGroups = spellPickGroups(feature, picks, spellLevel)
      .filter(group => !group.hidden && (spellLevel === undefined || (group.minLevel || feature.level) <= spellLevel));
    const groups = [...subclassPickGroups(feature), ...spellGroups]
      .map(group => ({ ...group, staleSuffix: USER_PICK_STALE_SUFFIX.pick }));
    const masteryCount = feature.grants?.weaponMastery || 0;
    if (masteryCount || (picks.mastery || []).some(Boolean)) {
      groups.push({ key: "mastery", label: "武器精通", count: masteryCount, options: masteryWeaponOptions(), staleSuffix: USER_PICK_STALE_SUFFIX.mastery });
    }
    // 整項拿掉、但存檔裡還有選的值：照樣列出那一行（多出來的格），提醒改回。
    PICK_KEYS.filter(key => !groups.some(group => group.key === key) && (picks[key] || []).some(Boolean)).forEach(key => {
      groups.push({ key, label: PICK_LABELS[key], count: 0, options: [], staleSuffix: USER_PICK_STALE_SUFFIX.pick });
    });
    appendFeaturePickGroups(section, featureId, feature, groups, picks);
    const option = found.record && classOptionChoiceSource({ ...found, id: featureId, level: spellLevel });
    if (option?.feature.spells) {
      const selected = session.subclassPicks[option.id] || {};
      const choices = spellPickGroups(option.feature, selected).map(group => ({
        ...group, staleSuffix: USER_PICK_STALE_SUFFIX.pick,
        options: group.options.filter(item => item.value !== selected[group.key === "spell1" ? "spell2" : "spell1"]?.[0])
      }));
      appendFeaturePickGroups(section, option.id, option.feature, choices, selected);
    }
    if (focusedId) document.getElementById(focusedId)?.focus();
  }

  function appendFeaturePickGroups(section, featureId, feature, groups, picks) {
    if (!groups.length) return;
    const controls = element("div", "user-feat-controls user-subclass-picks");
    groups.forEach(group => {
      const stored = Array.isArray(picks[group.key]) ? picks[group.key] : [];
      const slots = Math.max(group.count, stored.length);
      if (!slots) return;
      const line = element("div", "user-feat-line");
      line.dataset.userFeatLine = group.key;
      const body = element("span", "user-feat-line__body");
      line.append(element("span", "user-feat-line__label", `${group.label}：`), body);
      const selects = [];
      for (let index = 0; index < slots; index += 1) {
        const value = stored[index] || "";
        const extra = index >= group.count;
        if (extra && !value) continue;
        const select = document.createElement("select");
        select.id = `${featureId}-pick-${group.key}-${index + 1}`;
        select.dataset.stateTransient = "true";
        select.dataset.userPickGroup = group.key;
        if (extra) {
          select.classList.add("user-feat-select--extra");
          select.dataset.userFeatExtra = "true";
        }
        select.setAttribute("aria-label", extra ? `${feature.name}的${group.label} 第 ${index + 1} 格（不再生效）`
          : group.count > 1 ? `${feature.name}的${group.label} ${index + 1}` : `${feature.name}的${group.label}`);
        setPickSelectOptions(select, group.options, value, group.staleSuffix);
        select.addEventListener("change", () => onSubclassPickChange(section, featureId, group.key, index, select.value));
        selects.push(select);
        body.appendChild(select);
        // 給予法術（5b）玩家選的法術：右邊一個「查看」（同專長列）。
        if (SPELL_PICK_GROUP_PATTERN.test(group.key)) {
          const view = element("button", "feat-choice-view", "查看");
          view.type = "button";
          const spell = globalScope.SpellCatalog?.getSpell?.(value);
          view.disabled = !spell;
          view.setAttribute("aria-label", spell ? `查看${grantedSpellName(value)}的法術詳情` : "請先選擇法術");
          view.addEventListener("click", () => { if (spell) globalScope.quickBuild?.openSpellDetail?.(spell, view); });
          body.appendChild(view);
        }
      }
      // 同一項的各格互斥：別格選了的值停用。
      selects.forEach(select => Array.from(select.options).forEach(option => {
        if (option.value) option.disabled = option.value !== select.value && selects.some(other => other !== select && other.value === option.value);
      }));
      if (selects.length) controls.appendChild(line);
    });
    if (!controls.childElementCount) return;
    section.appendChild(controls);
  }

  const MISSING_OPTION_TEXT = "這個選項已從子職刪除，不會生效。請改選其他選項，或取消勾選。";
  /**
   * 職業頁上這項能力的選項清單（4c；勾選框是 __userContentPicks 的鏡像，標 data-state-transient）：一行灰字（選幾項、什麼時候可以換），
   * 每個選項「☐ 名稱：說明」（有給予時下面一行「給予：…」，跟著能力的開關）。超過數量的標「超過數量・不生效」、
   * 找不到的保留勾著並說明；從清單選 N 項勾滿時其他沒勾的停用。
   */
  function appendSubclassOptions(section, owner, feature, featureId, context) {
    if (feature.armorMode) return;
    const isMain = isUserClassId(owner.id);
    const optionState = subclassOptionState(owner, feature, featureId, owner.traits ? getCatalogs().characterLevelForRace() : characterClassLevel(isMain ? owner.id : owner.class));
    const { set } = optionState;
    if (!set && !optionState.missing.length) return;
    const box = element("div", "user-subclass-options");
    if (set) box.appendChild(optionLead(optionState));
    const list = element("ul", "class-rule-list user-subclass-options__list");
    const single = set?.mode === "single";
    const full = set?.mode === "learn" && optionState.valid.length >= optionState.count;
    const checkbox = (id, checked, labelText) => {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = id;
      input.checked = checked;
      input.dataset.stateTransient = "true";
      input.dataset.userOption = featureId;
      input.setAttribute("aria-label", `${feature.name}：${labelText}`);
      input.addEventListener("change", () => onSubclassOptionChange(section, featureId, id, input.checked, single));
      return input;
    };
    optionState.missing.forEach(id => {
      const item = element("li", "user-subclass-option user-subclass-option--missing");
      const label = document.createElement("label");
      label.append(checkbox(id, true, "找不到的選項"), document.createTextNode(" 找不到的選項"));
      const missingText = MISSING_OPTION_TEXT.replace("子職", owner.traits ? "種族" : isMain ? "職業" : "子職");
      item.append(label, document.createTextNode(`：${missingText}`));
      list.appendChild(item);
    });
    optionState.items.forEach(({ item: option, id }) => {
      const checked = optionState.valid.includes(id);
      const item = element("li", "user-subclass-option");
      const input = checkbox(id, checked, option.name);
      input.disabled = full && !checked;
      const label = document.createElement("label");
      label.append(input, document.createTextNode(` ${option.name}`));
      item.appendChild(label);
      if (optionState.over.includes(id)) item.appendChild(element("span", "user-subclass-option__tag", "超過數量・不生效"));
      appendSubclassOptionText(item, option, feature, context);
      list.appendChild(item);
    });
    box.appendChild(list);
    if (optionState.over.length) {
      const names = optionState.items.filter(entry => optionState.over.includes(entry.id)).map(entry => `「${entry.item.name}」`).join("");
      box.appendChild(element("p", "user-subclass-options__warning",
        `⚠ 目前可選 ${optionState.count} 項，但已勾選 ${optionState.valid.length} 項。最後勾選的${names}不會生效，請取消其中 ${optionState.over.length} 項。`));
    }
    section.appendChild(box);
  }

  const MISSING_SUBCLASS_TEXT = "這台裝置的資料庫裡找不到這個角色選的自創子職。角色卡會保留這個選擇，但在找回之前不會生效（計算時當作沒有子職）。";

  /**
   * 職業頁畫好之後（class-features-ui.js 的 updateClassFeature）：自訂子職能力的段落換成目前選的值並加上玩家選的下拉；
   * 角色選的自訂子職找不到時，在「選擇子職」段落後面加一句說明。
   */
  // owner：兼職職業的容器（C3-a）傳 { classId, level, subclassId（存檔裡的子職原值） }；省略時是起始職業（#class、#level、#subclass）。
  function decorateSubclassFeatures(container, owner = null) {
    if (!container || typeof document === "undefined") return;
    container.querySelectorAll("section[data-user-feature]").forEach(renderUserFeatureSection);
    container.querySelectorAll(".user-subclass-missing-section").forEach(item => item.remove());
    const subclassId = owner ? owner.subclassId || "" : document.getElementById("subclass")?.value || "";
    const classId = owner ? owner.classId : document.getElementById("class")?.value || "";
    const rules = globalScope.getClassRules?.(classId);
    if (!rules || !isUserSubclassId(subclassId) || rules.subclasses.some(item => item.id === subclassId)) return;
    const level = owner ? owner.level : Number.parseInt(document.getElementById("level")?.value || "", 10) || 0;
    const entry = rules.features.find(feature => feature.type === "subclass");
    if (!entry || entry.level > level) return;
    const anchor = container.querySelector(`section[data-feature-id="${CSS.escape(entry.id)}"]`);
    if (!anchor) return;
    const note = document.createElement("section");
    note.className = `${classId}-feature class-feature-section user-subclass-missing-section`;
    note.dataset.featureLevel = String(entry.level);
    note.appendChild(element("p", "user-subclass-missing", `${MISSING_SUBCLASS_TEXT}如需找回，請在「自創房規資料庫」用「從檔案加入房規」，加入當初匯出的備份檔。`));
    anchor.after(note);
  }

  /**
   * 缺項提醒：目前已取得的自訂子職能力，玩家選的值還沒選完、不在清單、或多出來的那格還有值；武器精通沒選完。
   * 提醒寫「能力名稱（簡稱子職）：…」，前往職業頁那個下拉。
   */
  function featureOptionIssue(owner, feature, id, level, lead) {
    if (feature.armorMode) return null;
    const optionState = subclassOptionState(owner, feature, id, level);
    const optionTarget = optionId => ({ tab: "basic", selector: `#${CSS.escape(optionId)}`, focusSelector: `#${CSS.escape(optionId)}` });
    if (optionState.missing.length) return { ...optionTarget(optionState.missing[0]), message: `${lead}選的選項已不在清單，請重選。` };
    if (optionState.over.length) {
      return { ...optionTarget(optionState.over[optionState.over.length - 1]),
        message: `${lead}已勾選 ${optionState.valid.length} 項，超過目前可選的 ${optionState.count} 項，請取消 ${optionState.over.length} 項。` };
    }
    if (optionState.set && optionState.valid.length < optionState.count) {
      const next = optionState.items.find(entry => !optionState.valid.includes(entry.id));
      return { ...optionTarget(next.id), message: optionState.count > 1
        ? `${lead}選項尚未選完（${optionState.valid.length}/${optionState.count}）。` : `${lead}選項尚未選擇。` };
    }
    return null;
  }

  function featureGrantPickIssues(feature, id, lead) {
    if (!feature.grants) return [];
    const issues = [];
    const picks = session.subclassPicks[id] || {};
    const target = index => ({ tab: "basic", selector: `#${CSS.escape(`${id}-pick-${index}`)}`, focusSelector: `#${CSS.escape(`${id}-pick-${index}`)}` });
    const check = (key, label, count, options) => {
      const stored = Array.isArray(picks[key]) ? picks[key] : [];
      const values = stored.slice(0, count);
      const missingIndex = Array.from({ length: count }, (_, index) => index).find(index => !values[index]);
      const staleIndex = values.findIndex(value => value && !options.includes(value));
      if (staleIndex >= 0) issues.push({ ...target(`${key}-${staleIndex + 1}`), message: `${lead}選的${label}已不在清單，請重選。` });
      else if (missingIndex !== undefined) {
        const done = values.filter(Boolean).length;
        issues.push({ ...target(`${key}-${missingIndex + 1}`), message: count > 1 ? `${lead}${label}尚未選完（${done}/${count}）。` : `${lead}${label}尚未選擇。` });
      }
      stored.slice(count).forEach((value, offset) => {
        if (value) issues.push({ ...target(`${key}-${count + offset + 1}`), message: `${lead}${label}只選 ${count} 項，第 ${count + offset + 1} 格不再生效，請改回「請選擇」。` });
      });
    };
    subclassPickGroups(feature).forEach(group => check(group.key, group.label, group.count, group.options.map(option => option.value)));
    const masteryCount = feature.grants.weaponMastery || 0;
    if (masteryCount) check("mastery", "武器精通", masteryCount, masteryWeaponOptions().map(option => option.value));
    return issues;
  }

  function getSubclassPickIssues() {
    if (typeof document === "undefined") return [];
    return [...classChoiceSources(activeUserClassFeatures()), ...activeSubclassFeatures()].flatMap(({ record, subclass, feature, id, level }) => {
      const lead = `${feature.name}（${record?.name || subclass.shortName + "子職"}）：`;
      const optionIssue = featureOptionIssue(record || subclass, feature, id, level, lead);
      return [...(optionIssue ? [optionIssue] : []), ...spellPickIssues(id, feature, lead, level, record ? level : undefined),
        ...featureGrantPickIssues(feature, id, lead)];
    });
  }

  return Object.freeze({
    modeRule, ruleMatchesMode, effectiveFeature, optionEffectSources, featureOptionIssue, getSheetModeChoices, setSheetModeChoice,
    classById, builtinClassEntries, builtinClassRules, subclassById, findSubclassFeature, appliedClassIds,
    classStores, attachClasses, detachClasses, findClassFeature, userFeatureTextContext, appendClassText,
    appendSubclassFeatureBody, detachSubclasses, attachSubclasses, renderUserFeatureTabletopText,
    getFeatureHintEntries, getSubclassFeatureLabel, getRestOptionGroups, setRestOptionChoice: setSingleOptionChoice, getContentPicksState, setContentPicksState,
    isValidContentPicks, subclassPickGroups, masteryWeaponOptions, activeSubclassFeatures, activeUserClassFeatures,
    getActiveClassSpellbooks, classChoiceSources, getClassFeatSlots, getClassFeatSelection, setClassFeatSelection,
    subclassOptionState, effectiveSubclassOptions, getCraftingFeatures, getChargeConversionFeatures,
    getSpellStorageFeatures, getDyingRescueFeatures, getClassEntityFeatures, getTransformationFeatures,
    getTransformationTargets, getArmorModeFeatures, getArmorModeChoice, isArmorModeBoundUid,
    eligibleArmorModeArmor, armorModeOption, setArmorModeChoice, getActiveArmorModeEffectSources,
    getActiveSubclassEffectSources, renderUserFeatureSection, MISSING_SUBCLASS_TEXT, decorateSubclassFeatures,
    getSubclassPickIssues
  });
};
