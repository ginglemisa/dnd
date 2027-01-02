"use strict";

// 掛載與卸載作品，銜接種族、背景、法術、生物和物品目錄。
const createUserCharacterCatalogs = ({
  globalScope,
  session,
  kinds: {
    FEAT_ID_PATTERN, isCombinedUses, ABILITY_LABELS, SPELL_CLASS_LABELS, SPELL_CLASS_IDS, SPELL_SCHOOL_IDS,
    SPELL_OPTIONS, SPELL_CASTING_TIME_IDS, isUserRaceId, BACKGROUND_SPELL_LISTS, BACKGROUND_GOLD_B,
    CLASS_OPTION_KINDS, isUserCreatureId, ITEM_KINDS, isUserItemId
  },
  common: { damageLabel, copyState, tabletopHints },
  grants: { stateEffectSources, fixedPart, cleanPicks, resolveGrants, fillGrantNames },
  templates: { describeUserText, substituteUserText, canonicalName, nameInfo, castingContext, toHalfWidth },
  classValidation: { classCanCast },
  creatureValidation: {
    CREATURE_KEYS, CREATURE_ENTRY_KEYS, creatureLabels, creatureDiceAverage, usesFormula
  },
  itemValidation: {
    NEW_WEAPON_CATEGORIES, NEW_WEAPON_KINDS, NEW_WEAPON_DAMAGE_TYPES, NEW_WEAPON_PROPERTIES, NEW_ARMOR_CATEGORIES,
    poundsOf, newWeaponMasteries, ITEM_EFFECT_KEYS, ITEM_EFFECT_CONDITIONS, grantsFromItemEffects, ITEM_POOL_ID,
    USER_ITEM_NAME_SUFFIX, itemRarityLabel, itemBaseKind, itemPools
  },
  validation: { raceActionTarget, normalizeBackground },
  effects: {
    textBlocks, plainInline, plainHintEntries, grantsText, toFeatRules, toFeatText, getUserTextValues, element, appendEnglishName,
    spellPickIssues
  },
  characterClasses: {
    classById, attachClasses, detachClasses, appendClassText, appendSubclassFeatureBody,
    detachSubclasses, attachSubclasses, renderUserFeatureTabletopText, subclassPickGroups, masteryWeaponOptions,
    getTransformationTargets, renderUserFeatureSection, modeRule, effectiveFeature, optionEffectSources, featureOptionIssue,
    subclassOptionState, effectiveSubclassOptions
  },
  getItemEditor
}) => {
  // 目前掛在 featRules／featText 上的自訂專長 ID（拿下時用）。
  let appliedFeatIds = [];

  // 自創法術的標頭各項顯示字串（法術詳情、PDF 的 header 讀法和內建法術相同）。
  function spellHeaderText(spell) {
    const castingTime = spell.castingTime === "custom" ? spell.castingTimeText : SPELL_OPTIONS.castingTimes[spell.castingTime];
    const range = spell.rangeType === "custom" ? spell.rangeText : spell.rangeType === "emanation"
      ? `自身（半徑 ${spell.rangeFeet} 呎發散）` : SPELL_OPTIONS.ranges[spell.rangeType];
    const duration = spell.duration === "custom" ? spell.durationText : SPELL_OPTIONS.durations[spell.duration];
    const components = [["verbal", "V"], ["somatic", "S"], ["material", "M"]].filter(([key]) => spell[key]).map(([, label]) => label).join("、") || "無";
    return { school: spell.school, castingTime: [castingTime, ...(spell.ritual ? ["儀式"] : [])].join("／"), range, components,
      ...(spell.material ? { material: spell.materials } : {}), duration: `${spell.concentration ? "專注，" : ""}${duration}` };
  }

  // 掛進法術目錄的形狀（SpellCatalog.setUserSpells）：desc 是標頭加條列的純文字（和內建法術的網站版同形狀，顯示時一律當文字）。
  // 敘述裡的數值填空名稱換成角色卡的文字（「感知調整值」）：搜尋、全職業法術查詢等只讀目錄的地方和角色卡一致；跑團的詳情讀作品本身、另外填數字。
  function toCatalogSpell(spell) {
    const header = spellHeaderText(spell);
    return {
      spellId: spell.spellId, nameZh: spell.nameZh, nameEn: spell.nameEn, level: spell.level, school: SPELL_SCHOOL_IDS[spell.school],
      classes: spell.classes.filter(id => SPELL_CLASS_IDS.includes(id) || classCanCast(classById(id))),
      noClassList: spell.classes.length === 0,
      header: { ...header, castingTimes: SPELL_CASTING_TIME_IDS[spell.castingTime] ? [SPELL_CASTING_TIME_IDS[spell.castingTime]] : [],
        concentration: spell.concentration, ritual: spell.ritual, hasMaterial: spell.material },
      desc: [`學派: ${header.school}`, `施法時間: ${header.castingTime}`, `射程: ${header.range}`, `成分: ${header.components}`,
        ...(spell.material ? [`材料: ${spell.materials}`] : []), `持續時間: ${header.duration}`, "",
        ...UserFormulas.decode(spell.description, spell).split("\n").filter(line => line.trim()).map(line => `- ${describeUserText(line, castingContext)}`)].join("\n")
    };
  }

  // 職業清單的顯示：只有八個內建施法職業全勾時寫「全部施法職業」，另有自創職業則列出名稱。
  const spellClassText = classes => !classes.length ? "不加入任何職業的法術清單" : classes.length === SPELL_CLASS_IDS.length && classes.every(id => SPELL_CLASS_IDS.includes(id)) ? "全部施法職業"
    : classes.map(id => SPELL_CLASS_LABELS[id] || classById(id)?.name || "找不到的自創職業").join("、");

  const getSpellClassOptions = () => [
    ...Object.entries(SPELL_CLASS_LABELS).map(([id, name]) => ({ id, name, source: "builtin" })),
    ...session.state.classes.filter(classCanCast).map(({ id, name }) => ({ id, name, source: "user" }))
  ];

  // ── 掛上與拿下 ──

  function featStores() {
    return {
      rules: typeof featRules === "undefined" ? null : featRules,
      text: typeof featText === "undefined" ? null : featText
    };
  }

  function detach() {
    detachSubclasses();
    detachClasses();
    detachRaces();
    detachBackgrounds();
    const { rules, text } = featStores();
    appliedFeatIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedFeatIds = [];
  }

  function attach() {
    // 自訂生物（5c）：整份換上（怪物資料、{生物名稱}、異獸夥伴都經 BestiaryCatalog 讀）；排在最前面，之後畫的說明才認得名稱。
    globalScope.BestiaryCatalog?.setUserCreatures?.((session.state.creatures || []).map(toCreatureCard));
    // 自創法術：整份換上（列清單、選法術、跑團與 PDF 都經法術目錄讀）。
    globalScope.SpellCatalog?.setUserSpells?.((session.state.spells || []).map(toCatalogSpell));
    // 自訂物品（6a）：整份換上；所有作品掛好後才通知角色重算裝備與效果。
    globalScope.MagicItemCatalog?.setUserItems?.((session.state.items || []).map(toItemRule));
    const { rules, text } = featStores();
    // 接在內建專長之後：選單依類別篩選，自訂專長排在同類別最後。
    if (rules && text) session.state.feats.forEach(feat => {
      rules[feat.id] = toFeatRules(feat);
      text[feat.id] = toFeatText(feat);
      appliedFeatIds.push(feat.id);
    });
    attachClasses();
    attachSubclasses();
    attachRaces();
    attachBackgrounds();
    // 種族、背景選單最後一組「自創種族」「自創背景」（index.html；還沒載入時略過，開頁時由 index.html 自己畫一次）。
    globalScope.syncUserRaceOptions?.();
    globalScope.syncUserBackgroundOptions?.();
  }

  // ── 自訂種族：掛上與拿下（raceRules[作品 ID]、raceText[作品 ID]，規劃 12.2 的 overlay）、種族頁、效果來源與玩家選 ──
  // getRaceRules／getAllRaceRules／getRaceText 不用改：速度、體型、黑暗視覺、資源與休息、跑團按鈕與提示、PDF 都照內建種族的路讀。
  // 抗性、優勢等由特質的給予經 getActiveEffectSources()（kind: race）讀，不寫進 raceRules 的 resistances。
  const raceById = id => (session.state.races || []).find(race => race.id === id) || null;
  const raceTraitId = (race, trait) => `${race.id}-t${trait.n}`;
  let appliedRaceIds = [];
  const raceStores = () => ({ rules: typeof raceRules === "undefined" ? null : raceRules, text: typeof raceText === "undefined" ? null : raceText });
  // 角色等級（種族特質跟著角色等級，同內建種族；沒填當 1 級）。
  const characterLevelForRace = () => Math.max(Number(globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 })) || 0, 1);
  const raceLevelText = trait => trait.level > 1 ? `（${trait.level} 級）` : "";

  // 次數資源 → 種族內容檔的資源形狀（getCharacterResourceSpecs 照內建種族畫資源列、休息恢復）。
  function raceResourceRule(race, trait) {
    const resource = trait.resource;
    return { key: `${raceTraitId(race, trait)}-r`, label: resource.label || trait.name,
      ...(isCombinedUses(resource.uses.kind) || resource.uses.kind === "formula" ? { userUses: { ...resource.uses } }
        : { uses: resource.uses.kind === "fixed" ? resource.uses.count : "proficiencyBonus" }),
      ...(resource.recover.short === "all" ? { recover: { short: "all" } } : {}) };
  }

  function toRaceRules(race) {
    return {
      name: race.name, nameEn: race.nameEn, source: "user", creatureType: race.creatureType, sizes: [...race.sizes], speed: race.speed,
      ...(race.darkvision ? { darkvision: race.darkvision } : {}), resistances: [], spellcasting: false, spells: [],
      ...(race.originFeatChoice ? { originFeat: { key: `${race.id}-origin`, label: `${race.name}：起源專長` } } : {}),
      traits: race.traits.map(trait => ({ ...modeRule(race, trait), id: raceTraitId(race, trait), name: trait.name, level: trait.level,
        ...(tabletopHints(trait).length ? { hasUserHints: true } : {}),
        ...(trait.resource ? { resource: raceResourceRule(race, trait) } : {}) })),
      // 按鈕跟著特質的取得等級；userFeature 讓跑團用自訂內容的方式顯示（數值填空、骰式可點、「使用能力」先扣再擲）。
      actions: race.traits.flatMap(trait => (trait.actions || []).map(action => {
        const target = raceActionTarget(race, trait, action.use);
        const key = `${raceTraitId(race, trait)}-a${action.n}`;
        return { ...modeRule(race, action), id: key, key, mode: action.mode, label: action.label, level: trait.level, trait: raceTraitId(race, trait), userFeature: raceTraitId(race, trait),
          ...(action.upgrades ? { upgrades: copyState(action.upgrades), userText: trait.text } : {}),
          ...(action.dice ? { dice: action.dice } : {}), ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
          ...(target ? { resource: target.key, resourceLabel: target.label } : {}) };
      }))
    };
  }

  // 種族頁的一段特質（標題「名稱（3 級）」；說明、「給予：」一行，玩家選的下拉由 decorateRaceFeatures 接在下面）。
  function raceTraitSection(race, trait, picks = null) {
    const section = document.createElement("section");
    section.className = "class-feature-section user-race-trait";
    section.dataset.userFeature = raceTraitId(race, trait);
    section.appendChild(element("h3", "", `${trait.name}${raceLevelText(trait)}`));
    appendSubclassFeatureBody(section, trait, picks, { work: race }, race);
    return section;
  }

  // 種族頁 HTML（和建置產物同樣的結構）：類型、體型、速度三行 → 介紹 → 黑暗視覺 → 各特質。
  function raceHtml(race) {
    const root = document.createElement("div");
    root.append(element("div", "race-feature-line", `生物類型：${race.creatureType}`),
      element("div", "race-feature-line", `體型：${race.sizes.join("或")}${race.sizes.length > 1 ? "（自選）" : ""}`),
      element("div", "race-feature-line", `速度：${race.speed} 呎`));
    if (race.intro) {
      const intro = element("div", "class-feature-tagline user-race-intro");
      race.intro.split("\n").map(line => line.trim()).filter(Boolean).forEach((line, index) => {
        if (index) intro.appendChild(document.createElement("br"));
        intro.appendChild(document.createTextNode(line));
      });
      root.appendChild(intro);
    }
    const content = element("div", "class-feature-content");
    if (race.darkvision) {
      const section = element("section", "class-feature-section");
      section.append(element("h3", "", "黑暗視覺"), element("p", "", `你擁有 ${race.darkvision} 呎黑暗視覺。`));
      content.appendChild(section);
    }
    race.traits.forEach(trait => content.appendChild(raceTraitSection(race, trait)));
    root.appendChild(content);
    return root.innerHTML;
  }

  const raceResistances = row => fixedPart(row.grants?.resistances).map(type => `${damageLabel(type)}抗性`);

  // 公式次數在目前角色身上的值；算不出來時「—」。
  function raceFormulaUses(race, formula) {
    const result = globalScope.UserContent.evaluateFormula(formula, race);
    return result.ok && result.kind === "number" ? result.value : "—";
  }

  // PDF 種族特質欄（12.5、21.24）：黑暗視覺 → 固定的傷害抗性 → 每項特質一行名稱（有次數的下一行「限用N次」）；3、5 級的照角色等級出現。
  function racePdfLines(race) {
    const gated = (trait, lines) => trait.level > 1 || trait.modeCondition
      ? [{ minLevel: trait.level, ...modeRule(race, trait), lines }] : lines;
    const lines = race.darkvision ? [`黑暗視覺${race.darkvision}呎`] : [];
    race.traits.forEach(trait => {
      const resistances = raceResistances(trait);
      if (resistances.length) lines.push(...gated(trait, resistances));
    });
    race.traits.forEach(trait => {
      const rule = trait.resource?.uses;
      const uses = !rule ? [] : rule.kind === "fixed" ? [`限用${rule.count}次`] : rule.kind === "proficiency" ? ["限用{proficiency}次"]
        : rule.kind === "formula" ? ["次數：" + raceFormulaUses(race, rule.formula)]
        : [`次數：${ABILITY_LABELS[rule.ability]}調整值＋${rule.kind === "abilityFixed" ? rule.bonus : "等級成長表數字"}${rule.minimum ? `（至少 ${rule.minimum}）` : ""}`];
      lines.push(...gated(trait, [trait.name, ...uses]));
      for (const option of trait.optionSet?.items || []) {
        const details = raceResistances(option);
        if (trait.optionSet.changeOn === "never") details.unshift(option.name);
        if (details.length) lines.push(...gated(trait, [{ minLevel: trait.level, modeSource: raceTraitId(race, trait),
          modeOptions: [option.n], lines: details }]));
      }
    });
    return lines;
  }

  // print（PDF 詳頁）：名稱與公式換成目前角色的數字；角色卡照舊顯示名稱。
  function raceTraitText(race, trait, picks = [], print = false) {
    const text = fillGrantNames(trait.text, trait.grants, picks);
    return textBlocks(print ? substituteUserText(text, getUserTextValues(), { work: race }) : describeUserText(text, { work: race }))
      .filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");
  }

  // 首頁的名稱和抗性可能被截短。詳頁依匯出時的選項重建，沿用角色卡對失效或超額選項的判斷。
  function racePdfDetail(race, id, level, picks = {}) {
    const trait = race.traits.find(item => raceTraitId(race, item) === id);
    if (!trait) return "";
    const state = subclassOptionState(race, trait, id, level, picks.options || []);
    const lines = [raceTraitText(race, trait, [picks], true), ...raceResistances(trait)];
    const grants = cleanPicks(trait.grants, picks);
    for (const group of subclassPickGroups(trait)) {
      const labels = grants[group.key].map(value => group.options.find(option => option.value === value)?.label).filter(Boolean);
      if (labels.length) lines.push(`已選${group.label}：${labels.join("、")}`);
    }
    for (const { item } of effectiveSubclassOptions(state)) {
      lines.push(`已選：${item.name}`, raceTraitText(race, item, [], true), ...raceResistances(item));
    }
    return lines.filter(Boolean).join("\n");
  }

  // raceText 的形狀：種族頁 html、特質的純文字、按鈕說明（getter：跑團顯示時才代入選的值）、PDF 行。
  function toRaceText(race) {
    const traits = {};
    const actions = {};
    race.traits.forEach(trait => {
      const id = raceTraitId(race, trait);
      traits[id] = raceTraitText(race, trait);
      (trait.actions || []).forEach(action => {
        Object.defineProperty(actions, `${id}-a${action.n}`, { enumerable: true, get: () => ({ text: renderUserFeatureTabletopText(id, trait.text) }) });
      });
    });
    // PDF 行在匯出時才算，次數公式用匯出當下的角色。
    return { html: raceHtml(race), traits, actions, pdf: { get lines() { return racePdfLines(race); },
      traitDetail: (id, level, picks) => racePdfDetail(race, id, level, picks) } };
  }

  function detachRaces() {
    const { rules, text } = raceStores();
    appliedRaceIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedRaceIds = [];
  }

  // 接在內建種族之後（getAllRaceRules 的順序）；種族選單最後一組「自創種族」由 index.html 的 syncUserRaceOptions 依這裡重畫。
  function attachRaces() {
    const { rules, text } = raceStores();
    if (!rules || !text || typeof document === "undefined") return;
    (session.state.races || []).forEach(race => {
      rules[race.id] = toRaceRules(race);
      text[race.id] = toRaceText(race);
      appliedRaceIds.push(race.id);
    });
  }

  // 角色選的自訂種族（找得到的）與已取得的特質（特質等級 ≤ 角色等級）：[{ race, trait, id }]。
  function activeRaceTraits() {
    if (typeof document === "undefined") return [];
    const race = raceById(document.getElementById("race")?.value || "");
    if (!race) return [];
    const level = characterLevelForRace();
    return race.traits.filter(trait => trait.level <= level).map(trait => effectiveFeature(race, trait)).filter(Boolean)
      .map(trait => ({ race, trait, id: raceTraitId(race, trait) }));
  }

  /**
   * 種族這一種效果來源（character-rules.js 的 getActiveEffectSources() 讀）：已取得的自訂種族特質的給予，
   * [{ source: { kind: "race", id: 特質 ID, label: 特質名稱 }, effects, picks, masteries }]。
   */
  function getActiveRaceEffectSources({ includeStates = false } = {}) {
    const cached = includeStates ? session.raceStateGrantCache : session.raceGrantCache;
    if (cached) return cached;
    if (!(session.state.races || []).length) return [];
    const entries = activeRaceTraits().flatMap(({ race, trait, id }) => {
      const source = { kind: "race", id, label: trait.name };
      const sources = includeStates ? stateEffectSources(trait, source) : [];
      if (trait.optionSet) sources.push(...optionEffectSources(race, trait, id, characterLevelForRace(), "race"));
      if (trait.grants) {
        const stored = session.subclassPicks[id] || {};
        const picks = cleanPicks(trait.grants, stored);
        const masteries = (Array.isArray(stored.mastery) ? stored.mastery : []).slice(0, trait.grants.weaponMastery || 0).filter(Boolean);
        sources.push({ source, effects: resolveGrants(trait.grants, picks), picks, masteries });
      }
      return sources;
    });
    if (includeStates) session.raceStateGrantCache = entries;
    else session.raceGrantCache = entries;
    Promise.resolve().then(() => {
      session.raceGrantCache = null;
      session.raceStateGrantCache = null;
    });
    return entries;
  }

  // 一項特質或子職能力的玩家選缺項（還沒選完、不在清單、多出來的那格還有值；武器精通）。lead 是提醒開頭（「銳眼（鴉人）：」）。
  function grantPickIssues(id, feature, lead) {
    const issues = [];
    if (!feature.grants) return issues;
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

  /** 缺項提醒：已取得的自訂種族特質，玩家選的值還沒選完、不在清單或多出來；前往角色能力的種族頁那個下拉。 */
  function getRacePickIssues() {
    const level = characterLevelForRace();
    return activeRaceTraits().flatMap(({ race, trait, id }) => {
      const lead = `${trait.name}（${race.name}）：`;
      const issue = featureOptionIssue(race, trait, id, level, lead);
      return [...(issue ? [issue] : []), ...grantPickIssues(id, trait, lead), ...spellPickIssues(id, trait, lead, level)];
    }).map(issue => ({ ...issue, characterFeaturesTab: "race" }));
  }

  const MISSING_RACE_TEXT = "這台裝置的資料庫裡找不到這個角色選的自創種族。角色卡會保留這個選擇，但在找回之前不會生效（計算時當作沒有種族）。";
  /**
   * 角色能力視窗的種族頁（sheet-features.js 的 updateRaceFeature 畫完後呼叫）：自訂種族的特質照目前選的值重畫，下面接玩家選的下拉；
   * 角色選的自訂種族找不到時寫一段說明與找回來的方法。
   */
  function decorateRaceFeatures(container) {
    if (!container || typeof document === "undefined") return;
    container.querySelectorAll("section[data-user-feature]").forEach(renderUserFeatureSection);
    const value = document.getElementById("race")?.value || "";
    if (!isUserRaceId(value) || raceById(value)) return;
    container.replaceChildren(element("p", "user-subclass-missing user-race-missing", `${MISSING_RACE_TEXT}如需找回，請在「自創房規資料庫」用「從檔案加入房規」，加入當初匯出的備份檔。`));
  }

  /** 種族選單最後一組「自創種族」的選項（index.html 的 syncUserRaceOptions 讀）：[{ value, label, user: true }]；名稱在分享頁加「(自創)」。 */
  function getRaceSelectOptions() {
    return (session.state.races || []).map(race => ({ value: race.id, label: globalScope.formatUserContentName?.(race.name) || race.name, user: true }));
  }

  // ── 自訂背景（backgrounds，第 8 步、21.35）：掛成內建背景的形狀、背景頁、選單、編輯視窗 ──
  // getBackgroundRules／getBackgroundText／getBackgroundSource 不用改：屬性加值、專長列、技能自動勾選、工具列、魔法學徒的預設列表、
  // 購點、背景選擇記憶、技能提醒與 PDF 都照內建背景的路讀。背景頁的內建路是 innerHTML 拼字串，自創背景改走這裡的 DOM（renderBackgroundFeature）。
  let appliedBackgroundIds = [];

  const backgroundById = id => (session.state.backgrounds || []).find(background => background.id === id)
    || session.transientBackgrounds.find(background => background.id === id) || null;
  const shownBackgrounds = () => [...(session.state.backgrounds || []), ...session.transientBackgrounds.filter(item => !(session.state.backgrounds || []).some(other => other.id === item.id))];
  const backgroundStores = () => ({ rules: typeof backgroundRules === "undefined" ? null : backgroundRules,
    text: typeof backgroundText === "undefined" ? null : backgroundText });
  const builtinBackgroundRules = () => {
    const { rules } = backgroundStores();
    return rules ? Object.entries(rules).filter(([, item]) => item.source !== "user") : [];
  };
  const builtinBackgroundNameList = () => builtinBackgroundRules().map(([, rules]) => rules.name);
  const MAGIC_INITIATE_ID = () => (typeof MAGIC_INITIATE_FEAT_NAME === "undefined" ? "魔法學徒" : MAGIC_INITIATE_FEAT_NAME);
  const escapeBackgroundHtml = text => String(text).replace(/[&<>"']/gu, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]);
  const toolGroupOf = id => (globalScope.ToolProficiencyCatalog?.groups || []).find(group => group.id === id) || null;

  // 起源專長的名稱（背景頁、總覽）：魔法學徒帶預設法術列表「魔法學徒（牧師）」（同內建侍僧）；找不到時照「找不到」寫。作者沒有提供時是空字串。
  function backgroundFeatText(background) {
    const id = background.feat?.id;
    if (!id) return "";
    if (!globalScope.getFeatRules?.(id)) return FEAT_ID_PATTERN.test(id) ? "找不到的自創專長" : `找不到的專長「${id}」`;
    const name = globalScope.getFeatName?.(id) || id;
    return background.feat.spellList ? `${name}（${BACKGROUND_SPELL_LISTS[background.feat.spellList]}）` : name;
  }
  const backgroundTools = background => background.tool ? [].concat(background.tool) : [];
  // 固定與自填工具寫名稱，擇一工具與內建背景共用目錄摘要。作者沒有提供時是空字串。
  function backgroundToolText(background) {
    return backgroundTools(background).map(tool => tool.fixed || tool.name || toolGroupOf(tool.chooseFrom)?.chooseOneText || "").filter(Boolean).join("、");
  }
  const backgroundAbilityText = background => (background.abilities || []).map(id => ABILITY_LABELS[id]).join("、");

  // abilities、feat、tool 沒有寫代表作者不提供，規則也不帶這一欄。讀工具一律經 getBackgroundTools()。
  function toBackgroundRules(background) {
    const { abilities, feat, tool } = background;
    return {
      name: background.name, nameEn: background.nameEn, source: "user", ...(abilities ? { abilities: [...abilities] } : {}),
      ...(feat ? { feat: { id: feat.id, ...(feat.spellList ? { spellList: feat.spellList } : {}) } } : {}),
      skills: [...background.skills], ...(tool ? { tool: copyState(tool) } : {}),
      // 裝備 (A) 是自由文字（玩家自己加進物品欄），只有 (B) 能點；A 留空的形狀給起始裝備視窗讀。
      equipment: { A: { items: [], gold: 0 }, B: { gold: BACKGROUND_GOLD_B } }
    };
  }

  // backgroundText 的形狀（給讀取 API；背景頁不走這裡）：玩家的文字一律跳脫，接到 innerHTML 也不會變成標籤。
  function toBackgroundText(background) {
    const group = toolGroupOf(backgroundTools(background).find(tool => tool.chooseFrom)?.chooseFrom);
    return {
      abilities: backgroundAbilityText(background),
      feat: escapeBackgroundHtml(backgroundFeatText(background)),
      skills: background.skills.map(skill => `<span class="skill-tip" data-skill="${escapeBackgroundHtml(skill)}">${escapeBackgroundHtml(skill)}</span>`).join("、"),
      tool: escapeBackgroundHtml(backgroundToolText(background)),
      ...(group ? { toolGroup: group.label } : {}),
      equipmentAItems: [],
      equipmentA: escapeBackgroundHtml(background.equipmentA),
      equipmentB: `${BACKGROUND_GOLD_B} 金幣`,
      description: escapeBackgroundHtml(background.intro || "").replace(/\n/gu, "<br>")
    };
  }

  function detachBackgrounds() {
    const { rules, text } = backgroundStores();
    appliedBackgroundIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedBackgroundIds = [];
  }

  // 接在內建背景之後；背景選單最後一組「自創背景」由 index.html 的 syncUserBackgroundOptions 依這裡重畫。
  function attachBackgrounds() {
    const { rules, text } = backgroundStores();
    if (!rules || !text) return;
    shownBackgrounds().forEach(background => {
      rules[background.id] = toBackgroundRules(background);
      text[background.id] = toBackgroundText(background);
      appliedBackgroundIds.push(background.id);
    });
  }

  /** 本機搬家寫不進內容庫時（index.html，21.35 #25）：這些舊自訂背景只掛在這一頁的記憶體。傳空陣列拿掉。 */
  function setTransientBackgrounds(list) {
    session.transientBackgrounds = (Array.isArray(list) ? list : []).map(item => normalizeBackground(item)).filter(Boolean);
    detachBackgrounds();
    attachBackgrounds();
    globalScope.syncUserBackgroundOptions?.();
  }

  /** 背景選單最後一組「自創背景」的選項（index.html 的 syncUserBackgroundOptions 讀）：[{ value, label, user: true }]；名稱在分享頁加「(自創)」。 */
  function getBackgroundSelectOptions() {
    return shownBackgrounds().map(background => ({ value: background.id, label: globalScope.formatUserContentName?.(background.name) || background.name, user: true }));
  }

  const MISSING_BACKGROUND_TEXT = "這台裝置的資料庫裡找不到這個角色選的自創背景。角色卡會保留這個選擇，但在找回之前不會生效（計算時當作沒有背景）。";
  const BACKGROUND_EDIT_HINT = "要修改這個背景，請到選單的「房規」。";
  const appendLines = (parent, text) => String(text).split("\n").forEach((line, index) => {
    if (index) parent.appendChild(document.createElement("br"));
    parent.appendChild(document.createTextNode(line));
  });
  const labeledRow = (label, ...nodes) => {
    const row = document.createElement("div");
    row.append(element("strong", "", `${label}：`), ...nodes);
    return row;
  };

  /**
   * 角色能力視窗的背景頁（index.html 的 updateBackgroundFeature 遇到 user-bg- 時呼叫）：照內建背景頁的排法，用 DOM 組；
   * (A) 不能點、(B) 可以點拿 50 金幣；介紹在最下面；一般頁面最後一行寫去哪裡改。找不到作品時寫說明與找回來的方法。
   */
  function renderBackgroundFeature(container, value) {
    if (!container || typeof document === "undefined") return;
    const background = backgroundById(value);
    if (!background) {
      container.replaceChildren(element("p", "user-subclass-missing user-background-missing", `${MISSING_BACKGROUND_TEXT}如需找回，請在「自創房規資料庫」用「從檔案加入房規」，加入當初匯出的備份檔。`));
      return;
    }
    const guide = element("div", "background-guide-block user-background-page");
    guide.id = "background-ability-guide-target";
    const nameRow = labeledRow("背景", document.createTextNode(globalScope.formatUserContentName?.(background.name) || background.name));
    nameRow.hidden = true;
    const skills = [];
    background.skills.forEach((skill, index) => {
      if (index) skills.push(document.createTextNode("、"));
      const tip = element("span", "skill-tip", skill);
      tip.dataset.skill = skill;
      skills.push(tip);
    });
    const textRows = (label, text) => text ? [labeledRow(label, document.createTextNode(text))] : [];
    const languageText = background.grants ? grantsText(background.grants, [], { compact: true }).replace(/^語言：/u, "") : "";
    guide.append(nameRow, ...textRows("屬性", backgroundAbilityText(background)), ...textRows("專長", backgroundFeatText(background)),
      labeledRow("技能熟練", ...skills), ...textRows("工具熟練", backgroundToolText(background)), ...textRows("語言", languageText));
    const equipment = element("div", "background-guide-block background-guide-section user-background-page");
    const rowA = document.createElement("div");
    rowA.append(element("strong", "", "(A) "));
    appendLines(rowA, background.equipmentA || "尚未填寫");
    const rowB = document.createElement("div");
    const strongB = document.createElement("strong");
    const takeB = element("button", "starting-equipment-take", "(B)");
    takeB.type = "button";
    takeB.dataset.startingEquipment = "B";
    strongB.append(takeB, document.createTextNode(" "));
    rowB.append(strongB, document.createTextNode(`${BACKGROUND_GOLD_B} 金幣`));
    equipment.append(labeledRow("裝備", document.createTextNode("A、B 二擇一")), rowA, rowB,
      element("div", "starting-equipment-hint", "＊點按 (B) 取得 50 金幣；裝備 (A) 請自己加進物品欄"));
    const nodes = [guide];
    // 自選語言的下拉只放在角色目前這個背景的頁面；看別的背景時是只有文字的版本。
    if (background.grants && container.id === "backgroundFeatures" && value === document.getElementById("background")?.value) {
      const picks = element("div", "user-background-picks");
      picks.dataset.userFeature = background.id;
      renderUserFeatureSection(picks);
      if (picks.childElementCount) nodes.push(picks);
    }
    nodes.push(equipment);
    if (background.intro) {
      const description = element("div", "background-guide-description user-background-intro");
      appendLines(description, background.intro);
      nodes.push(description);
    }
    if (globalScope.SHARE_MODE !== true && (session.state.backgrounds || []).some(item => item.id === background.id)) {
      nodes.push(element("p", "user-content-note user-background-edit-hint", BACKGROUND_EDIT_HINT));
    }
    container.replaceChildren(...nodes);
  }

  const selectedBackground = () => typeof document === "undefined" ? null
    : backgroundById(document.getElementById("background")?.value || "");

  /** 背景這一種效果來源（character-rules.js 的 getActiveEffectSources() 讀）：目前選用而且找得到的自創背景給的語言。 */
  function getActiveBackgroundEffectSources() {
    const background = selectedBackground();
    if (!background?.grants) return [];
    const picks = cleanPicks(background.grants, session.subclassPicks[background.id] || {});
    return [{ source: { kind: "background", id: background.id, label: background.name },
      effects: resolveGrants(background.grants, picks), picks }];
  }

  /** 缺項提醒：角色選的自訂背景，起源專長找不到（背景專長先不給）、自選語言還沒選完。前往數值頁的背景選單。 */
  function getBackgroundIssues() {
    const background = selectedBackground();
    if (!background) return [];
    const issues = !background.feat || globalScope.getFeatRules?.(background.feat.id) ? []
      : [{ message: `自創背景「${background.name}」的起源專長已不在資料庫，暫時不會給予專長。請到「自創房規資料庫」為這個背景改選起源專長。` }];
    return [...issues, ...grantPickIssues(background.id, background, `${background.name}（背景）：`)];
  }

  // 內容庫裡把這個專長當起源專長的自訂背景（刪除專長、改類別時擋下）。
  const backgroundsUsingFeat = featId => (session.state.backgrounds || []).filter(background => background.feat?.id === featId);
  const backgroundInUse = backgroundId => typeof document !== "undefined" && document.getElementById("background")?.value === backgroundId;
  // 角色目前的背景（找得到的自訂背景）用這個專長當起源專長：總覽的「這個角色：使用中」。
  const featUsedBySelectedBackground = featId => {
    if (typeof document === "undefined") return false;
    const background = backgroundById(document.getElementById("background")?.value || "");
    return Boolean(background?.feat && background.feat.id === featId);
  };

  const creatureById = id => (session.state.creatures || []).find(creature => creature.id === id) || null;

  // 內容庫的形狀 → 怪物資料（bestiary.js）的形狀：只帶認得的欄位；技能轉回 { 技能: 加值 }（照玩家排的順序）、HP 加上平均。
  function toCreatureCard(creature) {
    const pickEntry = entry => Object.fromEntries(CREATURE_ENTRY_KEYS.filter(key => entry[key] !== undefined).map(key => [key, copyState(entry[key])]));
    const card = Object.fromEntries(CREATURE_KEYS.filter(key => key !== "entrySeq" && creature[key] !== undefined).map(key => [key, copyState(creature[key])]));
    const average = creatureDiceAverage(creature.hp?.dice);
    if (Number.isFinite(average)) card.hp = { average, dice: creature.hp.dice };
    else if (creature.hp?.value !== undefined) card.hp = { average: creature.hp.value };
    else card.hp = { dice: creature.hp?.dice || "1d4" };
    if (Array.isArray(creature.skills)) card.skills = Object.fromEntries(creature.skills.map(item => [item.skill, item.bonus]));
    ["traits", "actions", "bonusActions", "reactions"].forEach(section => { if (card[section]) card[section] = creature[section].map(pickEntry); });
    if (creature.legendary) card.legendary = { ...card.legendary, actions: creature.legendary.actions.map(pickEntry) };
    card.self = creature.self || creature.name;
    card.user = true;
    // 只看資料卡會使用的欄位。純文字提及施法者時，原有固定數值仍可供變形使用。
    const names = new Set();
    const collect = (value, prose = false) => {
      if (typeof value === "string") {
        const source = prose ? value : toHalfWidth(value).replace(/\s/gu, "");
        const variables = usesFormula(source) ? UserFormulas.dependencies(source, { work: creature })
          : Array.from(source.matchAll(/\{([^{}\n]{1,17})\}/gu), match => match[1]);
        if (!prose && usesFormula(source)) card.summon = true;
        for (const name of variables) {
          if (!nameInfo(name, castingContext)) continue;
          names.add(canonicalName(name));
          if (!prose) card.summon = true;
        }
      } else if (value && typeof value === "object") {
        for (const [key, part] of Object.entries(value)) {
          if (key !== "name" && key !== "intro" && key !== "nameEn") {
            collect(part, prose || ["text", "until", "targetText", "trigger", "response"].includes(key));
          }
        }
      }
    };
    collect(card);
    // 共用公式在掃描後才附上，未引用的定義不會使固定能力的野獸失去變形資格。
    if (creature.formulaSeq) {
      card.formulaSeq = creature.formulaSeq;
      card.formulas = copyState(creature.formulas || []);
    }
    if (card.cr === "none" || card.initiative === "shared") card.summon = true;
    if (card.cr === "none") names.add("熟練");
    if (names.size) card.castNames = [...names];
    return card;
  }

  // 生物的一行說明：「CR 1/2・中型野獸」。
  function creatureMetaText(creature) {
    const labels = creatureLabels();
    return `${creature.cr === "none" ? "無 CR" : "CR " + creature.cr}・${labels.SIZE?.[creature.size] || creature.size}${labels.TYPE?.[creature.type] || creature.type}`;
  }

  // ── {生物名稱}（21.28 第 9 項）：說明裡寫怪物資料或自創生物的名稱，角色卡與跑團變成可點開資料卡的名稱（BestiaryViewer.linkCreatureNames）。
  // 名稱指的是誰：怪物資料優先（BestiaryCatalog.findByName）。改名不會自動改其他作品的文字；編輯視窗列出這台裝置上寫到舊名稱的地方。
  const CREATURE_REFERENCE_KINDS = Object.freeze({ feats: "專長", classes: "職業", subclasses: "子職", races: "種族",
    spells: "法術", creatures: "生物", items: "物品", optionLibraries: "選項庫" });
  function userRuleReferenceIds(library) {
    // 舊庫可能有同名法術，保留所有同名作品，讓分享與備份還原後仍照法術目錄的順序解析。
    const spellsByName = new Map();
    for (const spell of library.spells || []) {
      const ids = spellsByName.get(spell.nameZh) || [];
      ids.push(spell.spellId);
      spellsByName.set(spell.nameZh, ids);
    }
    const byName = {
      userSpell: spellsByName,
      userItem: new Map((library.items || []).map(item => [item.name, [item.id]]))
    };
    return text => (globalScope.RuleReferences?.userTokens?.(text) || [])
      .flatMap(({ kind, name }) => byName[kind].get(name) || []);
  }
  // 寫到 {name} 的作品與跑團自訂按鈕：[「專長「霧中契約」」…]（library 預設是記憶體裡的內容庫；exceptId 略過那一隻生物自己）。
  function creatureNameReferences(name, { exceptId = "", library = session.state } = {}) {
    const token = `{${name}}`;
    const mentions = (item, kind) => UserFormulaLinks.referenceTexts(item, kind).some(text => text.includes(token));
    const found = [];
    Object.entries(CREATURE_REFERENCE_KINDS).forEach(([kind, label]) => {
      (library[kind] || []).forEach(item => {
        if (kind === "creatures" && item.id === exceptId) return;
        if (mentions(item, kind)) found.push(`${label}「${kind === "spells" ? item.nameZh : item.name}」`);
      });
    });
    (library.classOptions || []).forEach(option => {
      if (mentions(option, "classOptions")) found.push(`${CLASS_OPTION_KINDS[option.kind]?.label || "職業選項"}「${option.name}」`);
    });
    let actions = [];
    try { actions = globalScope.TabletopMode?.getTabletopActionPreferences?.()?.customActions || []; } catch (_error) { actions = []; }
    actions.forEach(action => { if (String(action.description || "").includes(token)) found.push(`跑團自訂按鈕「${action.label}」`); });
    return found;
  }

  // 分享用目前目錄，角色備份用指定的作品庫。兩者都優先保留怪物資料的同名連結。
  function referencedCreatureIds(texts, creaturesByName) {
    const ids = new Set();
    const pattern = /\{([^{}\n]{1,17})\}/gu;
    texts.forEach(text => {
      for (const match of text.matchAll(pattern)) {
        const id = globalScope.BestiaryCatalog?.findByName?.(match[1]);
        if (id && !isUserCreatureId(id)) continue;
        const target = creaturesByName ? creaturesByName.get(match[1]) : id;
        if (target) ids.add(target);
      }
    });
    return ids;
  }

  // 目錄名稱（裝備欄位的值）：「名稱(自訂)」。
  const itemCatalogName = item => globalScope.MagicItemCatalog?.toUserItemName?.(item.name) || `${item.name}${USER_ITEM_NAME_SUFFIX}`;
  const itemById = id => (session.state.items || []).find(item => item.id === id) || null;

  /** 內容庫的一件 → MagicItemCatalog 的規則（形狀同內容檔魔法物品）。說明不放進規則：物品詳情由 renderUserItemDetail() 用 DOM 組。 */
  function toItemRule(item) {
    const rule = { id: item.id, name: itemCatalogName(item), nameEn: item.nameEn, source: "user", rarity: item.rarity, attunement: item.attunement === true };
    if (item.kind === "wondrous") {
      Object.assign(rule, { category: "wondrous", group: "wearable", use: item.use });
      if (item.weight !== undefined) rule.weight = item.weight;
    } else if (item.kind === "weapon") {
      // 新武器：基本款就是它自己（目錄名稱），定義與中文欄位交給 index.html 的武器定義層（getUserWeaponDefinition、getUserWeapons）。
      const name = itemCatalogName(item);
      // base.label 是物品詳情副標括號裡的字（「武器（特殊近戰），常見」），不寫目錄名稱。
      Object.assign(rule, { category: "weapon", base: { fixed: name, label: `${NEW_WEAPON_CATEGORIES[item.weapon.category]}${NEW_WEAPON_KINDS[item.weapon.kind]}` },
        weapon: newWeaponDefinition(item, name), legacyWeapon: newWeaponLegacy(item, name) });
      const pounds = poundsOf(item.weapon.weight);
      if (pounds !== null) rule.weight = pounds;
    } else if (item.kind === "armor" && item.armor.category === "shield") {
      // 新盾牌：AC +2、熟練與重量照網站的盾牌（基本款「盾牌」）。
      Object.assign(rule, { category: "armor", base: { fixed: "盾牌" } });
    } else if (item.kind === "armor") {
      const name = itemCatalogName(item);
      Object.assign(rule, { category: "armor", base: { fixed: name, label: NEW_ARMOR_CATEGORIES[item.armor.category] }, legacyArmor: newArmorLegacy(item, name) });
      const pounds = poundsOf(item.armor.weight);
      if (pounds !== null) rule.weight = pounds;
    } else {
      const baseKind = itemBaseKind(item.base);
      Object.assign(rule, { category: baseKind === "weapon" ? "weapon" : "armor", base: { fixed: item.base } });
      if (item.damageType) rule.effects = { damageType: item.damageType };
      if (item.masteries) rule.masteries = [...item.masteries];
    }
    // 數值加值（7c）：認得的鍵交給 getActiveMagicEffects()（照內建魔法物品算），不認得的不交。
    // 手寫的 condition（6b 原樣保存的格式，編輯視窗不會產生）照內建魔法物品的意思交給計算：unarmored 沒穿護甲也沒拿盾牌時、held 拿在手上時，整件物品的效果才算。
    const effects = Object.fromEntries(Object.entries(item.effects || {}).filter(([key, value]) => ITEM_EFFECT_KEYS.includes(key)
      || (key === "condition" && ITEM_EFFECT_CONDITIONS.includes(value))));
    if (Object.keys(effects).length) rule.effects = { ...(rule.effects || {}), ...copyState(effects) };
    // 次數池與施法（6c）：和內建魔法物品同一種形狀（magic-item.schema.json 的 pools／actions）。
    const pools = itemPools(item);
    if (pools.length) rule.pools = pools.map(({ id, label, max, recover, amount }) => ({
      id, label, max, ...(recover ? { recover } : {}), ...(amount !== undefined ? { amount } : {})
    }));
    const cost = row => row.cost ? { pool: row.pool || ITEM_POOL_ID, cost: row.maxCost ? [row.cost, row.maxCost] : row.cost } : {};
    const actions = [
      ...(item.spells || []).map(row => ({ id: `s${row.n}`, spell: row.spell, ...cost(row), ...(row.level ? { level: row.level } : {}),
        ...(row.saveDc !== undefined ? { saveDc: row.saveDc, attackBonus: row.attackBonus } : { stats: "yours" }) })),
      ...(item.uses || []).map(row => ({ id: `u${row.n}`, name: row.name, type: row.type, text: row.text, ...cost(row) }))
    ];
    if (actions.length) rule.actions = actions;
    return rule;
  }

  // 新武器的屬性 → { id, …數值 }（同 tools/equipment-content/weapons.js）。
  const newWeaponProperty = property => typeof property === "string" ? { id: property }
    : property.thrown ? { id: "thrown", range: property.thrown } : property.versatile ? { id: "versatile", dice: property.versatile }
      : { id: "ammunition", range: property.ammunition.range, ammo: property.ammunition.ammo };
  // 新武器 → EQUIPMENT_WEAPON_DEFINITIONS 的一筆（規則判斷讀）。
  function newWeaponDefinition(item, name) {
    const weapon = item.weapon;
    const properties = weapon.properties.map(newWeaponProperty);
    const find = id => properties.find(property => property.id === id);
    const definition = { name, category: weapon.category, kind: weapon.kind, damage: { ...weapon.damage }, properties: properties.map(property => property.id), mastery: newWeaponMasteries(weapon)[0] || "", masteries: [...newWeaponMasteries(weapon)] };
    if (find("thrown")) definition.thrownRange = [...find("thrown").range];
    if (find("ammunition")) definition.ammunition = { range: [...find("ammunition").range], ammo: find("ammunition").ammo };
    if (find("versatile")) definition.versatileDice = find("versatile").dice;
    return definition;
  }
  // 新武器的屬性文字（「投擲 (射程 20/60)」「兩用 (1d10)」「彈藥 (射程 80/320；箭矢)」），同 tools/equipment-content/weapons.js。
  function newWeaponPropertyText(property) {
    const label = NEW_WEAPON_PROPERTIES[property.id];
    if (property.id === "thrown") return `${label} (射程 ${property.range[0]}/${property.range[1]})`;
    if (property.id === "versatile") return `${label} (${property.dice})`;
    if (property.id === "ammunition") return `${label} (射程 ${property.range[0]}/${property.range[1]}；${property.ammo})`;
    return label;
  }
  // 新武器 → 武器清單的一筆（中文欄位：攻擊列、裝備摘要、PDF 讀）。
  function newWeaponLegacy(item, name) {
    const texts = item.weapon.properties.map(newWeaponProperty).map(newWeaponPropertyText);
    return { 名稱: name, 傷害: `${item.weapon.damage.dice} ${NEW_WEAPON_DAMAGE_TYPES[item.weapon.damage.type]}`, 精通: newWeaponMasteries(item.weapon).join("、") || null, masteries: [...newWeaponMasteries(item.weapon)],
      重量: item.weapon.weight || null, 價格: null, 屬性1: texts[0] ?? "--", 屬性2: texts[1] ?? null, 屬性3: texts[2] ?? null, 屬性4: texts[3] ?? null };
  }
  // 新護甲 → 護甲清單的一筆（中文欄位同 armors；特殊護甲另帶 dexRule：AC 的敏捷照哪一種算法，character-rules.js 的 getArmorClassFormula）。
  function newArmorLegacy(item, name) {
    const armor = item.armor;
    return { 名稱: name, AC: String(armor.ac), 力量需求: armor.strength ? `力量 ${armor.strength}` : "--", 隱匿懲罰: armor.stealthDisadvantage ? "劣勢" : "--",
      重量: armor.weight || "--", 價格: "--", 分類: NEW_ARMOR_CATEGORIES[armor.category], ...(armor.category === "special" ? { dexRule: armor.dex } : {}) };
  }

  // ── 自訂物品這個效果來源（character-rules.js 的 getActiveEffectSources() 讀）：生效中的自訂物品的 grants ──
  // 生效照魔法物品（isMagicItemEntryActive：需同調的已同調、穿戴／手持／攜帶，有基本款的要裝備著；荒野形態時那一格要選穿戴）。同一件作品有好幾筆時只算一次。

  // 物品欄一變（穿戴、同調、裝備、刪除）就重算：inventory:change 是同步派送的，同一個流程裡接著讀也是新的。
  if (typeof document !== "undefined") document.addEventListener("inventory:change", () => { session.itemGrantCache = null; });
  function getActiveItemEffectSources({ wildShape } = {}) {
    if (!(session.state.items || []).some(item => item.grants)) return [];
    const inventory = globalScope.Inventory;
    if (!inventory || typeof globalScope.isMagicItemEntryActive !== "function") return [];
    if (wildShape === undefined) wildShape = globalScope.TabletopMode?.getWildShapeEquipmentWear?.();
    // 變身、解除或換穿戴時，同一串同步更新也可能讀到兩種裝備狀態。
    const wearKey = wildShape ? ["armor", "main", "off", "other"].map(slot => Number(wildShape[slot] === true)).join("") : "";
    if (session.itemGrantCache?.wearKey === wearKey) return session.itemGrantCache.sources;
    const context = { wildShape };
    const seen = new Set();
    const sources = inventory.entries().flatMap((entry) => {
      const item = isUserItemId(entry.magic?.id) ? itemById(entry.magic.id) : null;
      if (!item?.grants || seen.has(item.id) || !globalScope.isMagicItemEntryActive(entry, context)) return [];
      seen.add(item.id);
      return [{ source: { kind: "item", id: item.id, label: item.name }, effects: copyState(item.grants) }];
    });
    session.itemGrantCache = { wearKey, sources };
    Promise.resolve().then(() => { session.itemGrantCache = null; });
    return sources;
  }

  // 自訂物品的跑團提示（生效中的；接在自訂專長、自訂魔能祈喚後面，getUserFeatHintEntries 讀）。
  function getUserItemHintEntries(panel) {
    if (!(session.state.items || []).some(item => tabletopHints(item).some(hint => hint.panels.includes(panel)))) return [];
    const inventory = globalScope.Inventory;
    if (!inventory || typeof globalScope.isMagicItemEntryActive !== "function") return [];
    const wildShape = globalScope.TabletopMode?.getWildShapeEquipmentWear?.() || null;
    const seen = new Set();
    const values = getUserTextValues();
    return inventory.entries().flatMap((entry) => {
      const item = isUserItemId(entry.magic?.id) ? itemById(entry.magic.id) : null;
      if (!item || !tabletopHints(item).length || seen.has(item.id) || !globalScope.isMagicItemEntryActive(entry, wildShape ? { wildShape } : {})) return [];
      seen.add(item.id);
      return plainHintEntries(item, panel, { values, context: { work: item } });
    });
  }

  // 「效果：…」一行的文字（物品詳情；hideGrantLine 時不列）。
  // 數值加值（effects，7c）接在不改數字的效果後面。
  const itemGrantLine = item => item.hideGrantLine ? ""
    : grantsText({ ...(item.grants || {}), ...grantsFromItemEffects(item.effects) }, [], { compact: true, item: true });

  /**
   * 物品詳情（魔法商店的 renderDetail 交給這裡；物品欄視窗與分享頁共用）：說明（純文字，數值填空寫成說明）、
   * 「效果：…」一行，以及「到「自創房規資料庫」編輯 ›」（分享模式沒有）。玩家的文字一律 textContent。找不到作品時回傳 false。
   */
  function renderUserItemDetail(container, itemId, { readOnly = false, print = false } = {}) {
    const item = itemById(itemId);
    if (!item || typeof document === "undefined") return false;
    appendEnglishName(container, item.nameEn);
    // print（PDF）：名稱與公式換成目前角色的數字。
    if (item.text) appendClassText(container, print ? substituteUserText(item.text, getUserTextValues(), { work: item }) : describeUserText(item.text, { work: item }));
    if (item.transformationCr && !item.hideGrantLine) {
      const { target, maxCr } = item.transformationCr;
      const label = target === "all" ? "全部變身能力" : target === "druid-wild-shape" ? "荒野形態"
        : getTransformationTargets().find(([id]) => id === target)?.[1] || "找不到的變身能力";
      container.append(element("p", "user-item-detail__effects", `${label}的 CR 上限提高到 ${maxCr}。`));
    }
    const grantLine = itemGrantLine(item);
    if (grantLine) {
      const line = element("p", "user-item-detail__effects");
      line.append(element("strong", "", "效果："), document.createTextNode(`${grantLine}。`));
      container.appendChild(line);
    }
    if (!readOnly && globalScope.SHARE_MODE !== true && session.libraryStatus === "ok" && !session.writesLocked) {
      const link = element("button", "user-item-detail__edit", "到「自創房規資料庫」編輯");
      link.type = "button";
      link.appendChild(element("span", "user-item-detail__arrow", " ›"));
      link.addEventListener("click", async () => {
        link.closest(".app-dialog")?.querySelector(".app-dialog__close")?.click();
        await getItemEditor().openItemEditor(itemId, null);
      });
      const line = element("p", "user-item-detail__edit-line");
      line.appendChild(link);
      container.appendChild(line);
    }
    return true;
  }

  // 目前角色物品欄裡這件作品的使用狀況：{ count, slots: [主手…], worn, attuned }。
  const ITEM_SLOT_LABELS = Object.freeze({ mainHand: "主手", offHand: "副手", armor: "護甲", shield: "主手 2 的盾牌" });
  function itemUsage(itemId) {
    const entries = (globalScope.Inventory?.entries?.() || []).filter(entry => entry.magic?.id === itemId);
    return { entries, count: entries.reduce((sum, entry) => sum + entry.quantity, 0),
      slots: entries.filter(entry => entry.slot).map(entry => ITEM_SLOT_LABELS[entry.slot] || entry.slot),
      worn: entries.some(entry => entry.worn), attuned: entries.some(entry => entry.attuned) };
  }
  // 總覽的「目前角色：物品欄 1 件・裝備於主手」；沒有時是空字串。
  function itemUsageText(itemId) {
    const usage = itemUsage(itemId);
    if (!usage.count) return "";
    const parts = [`物品欄 ${usage.count} 件`];
    if (usage.slots.length) parts.push(`裝備於${usage.slots.join("、")}`);
    if (usage.worn) parts.push("穿戴中");
    if (usage.attuned) parts.push("同調中");
    return parts.join("・");
  }
  // 總覽與「從資料庫選」的第二行：「奇物・非常見・需同調」「魔法武器・長劍・非常見」。
  function itemMetaText(item, { weight = false } = {}) {
    const parts = item.kind === "wondrous" ? [ITEM_KINDS.wondrous]
      : item.kind === "weapon" ? ["武器", `${NEW_WEAPON_CATEGORIES[item.weapon.category]}${NEW_WEAPON_KINDS[item.weapon.kind]}`]
        : item.kind === "armor" ? [NEW_ARMOR_CATEGORIES[item.armor.category] === "盾牌" ? "盾牌" : `護甲・${NEW_ARMOR_CATEGORIES[item.armor.category]}`]
          : [itemBaseKind(item.base) === "weapon" ? "魔法武器" : "魔法護甲", item.base];
    parts.push(itemRarityLabel(item.rarity));
    if (item.attunement) parts.push("需同調");
    // 第 6c 步：「充能 7・法術 3・用法 1」。
    itemPools(item).forEach(pool => parts.push(`${pool.label} ${pool.max}`));
    if (item.spells?.length) parts.push(`法術 ${item.spells.length}`);
    if (item.uses?.length) parts.push(`用法 ${item.uses.length}`);
    if (weight) {
      const pounds = item.kind === "wondrous" ? item.weight : item.kind === "weapon" ? poundsOf(item.weapon.weight)
        : item.kind === "armor" ? (item.armor.category === "shield" ? globalScope.Inventory?.getCatalogItem?.("盾牌")?.weight : poundsOf(item.armor.weight))
          : globalScope.Inventory?.getCatalogItem?.(item.base)?.weight;
      if (Number.isFinite(pounds)) parts.push(`${Math.round(pounds * 100) / 100} 磅`);
    }
    return parts.join("・");
  }

  /** 物品欄「從資料庫選」：[{ id, name, meta, request }]，request 是 Inventory.add() 的一筆（數量另給）。 */
  function getItemPickerEntries() {
    return (session.state.items || []).map(item => ({ id: item.id, name: item.name, meta: [item.nameEn, itemMetaText(item, { weight: true })].filter(Boolean).join("・"),
      request: { ...(itemBaseItemId(item) ? { itemId: itemBaseItemId(item) } : {}), magic: { id: item.id } } }));
  }
  // 物品欄那一筆的 itemId（基本款）：魔法武器・護甲是基本款品名，新武器、新護甲是自己的目錄名稱（新盾牌是「盾牌」），奇物沒有。
  function itemBaseItemId(item) {
    if (item.kind === "base") return item.base;
    if (item.kind === "armor" && item.armor.category === "shield") return "盾牌";
    if (item.kind === "weapon" || item.kind === "armor") return itemCatalogName(item);
    return "";
  }

  return Object.freeze({
    spellClassText, getSpellClassOptions, detach, attach, raceById, characterLevelForRace, activeRaceTraits,
    getActiveRaceEffectSources, getRacePickIssues, MISSING_RACE_TEXT, decorateRaceFeatures, getRaceSelectOptions,
    shownBackgrounds, builtinBackgroundNameList, MAGIC_INITIATE_ID, toolGroupOf, setTransientBackgrounds,
    getBackgroundSelectOptions, MISSING_BACKGROUND_TEXT, renderBackgroundFeature, getBackgroundIssues, backgroundById,
    getActiveBackgroundEffectSources,
    backgroundsUsingFeat, backgroundInUse, featUsedBySelectedBackground, creatureById, toCreatureCard,
    creatureMetaText, userRuleReferenceIds, creatureNameReferences, referencedCreatureIds,
    itemCatalogName, itemById, toItemRule, getActiveItemEffectSources, getUserItemHintEntries,
    renderUserItemDetail, ITEM_SLOT_LABELS, itemUsage, itemUsageText, itemMetaText, getItemPickerEntries,
    itemBaseItemId
  });
};
