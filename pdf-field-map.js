(function attachPdfFieldMap(globalScope) {
  // 職業機制資料（class-content.generated.js 的 classRules，由 content/ 的職業內容檔產生）。
  function getClassRules(classKey) {
    const rules = typeof classRules !== 'undefined' ? classRules : (globalScope.classRules || {});
    return Object.hasOwn(rules, classKey) ? rules[classKey] : null;
  }

  function getClassFeatureRules(classKey, state) {
    return globalScope.getClassFeatureRules?.(classKey, state?.subclass, state ? state.__userContentPicks || {} : undefined) || [];
  }

  // 背景的規則與顯示文字（background-content.generated.js；自創背景由 user-content.js 掛在同一份，PDF 只印名稱）。
  function getBuiltInBackground(backgroundKey) {
    const rules = typeof backgroundRules !== 'undefined' ? backgroundRules : (globalScope.backgroundRules || {});
    const text = typeof backgroundText !== 'undefined' ? backgroundText : (globalScope.backgroundText || {});
    return Object.hasOwn(rules, backgroundKey) ? { rules: rules[backgroundKey], text: text[backgroundKey] } : null;
  }

  function getSpellCatalog() {
    const root = typeof globalThis !== 'undefined' ? globalThis : globalScope;
    const catalog = root?.SpellCatalog || globalScope?.SpellCatalog;
    return catalog && typeof catalog.getSpell === 'function' ? catalog : null;
  }

  function getLanguageOptions() {
    const base = (typeof BASE_LANGUAGE_OPTIONS !== 'undefined') ? BASE_LANGUAGE_OPTIONS : (globalScope.BASE_LANGUAGE_OPTIONS || []);
    const extra = (typeof EXTRA_LANGUAGE_OPTIONS !== 'undefined') ? EXTRA_LANGUAGE_OPTIONS : (globalScope.EXTRA_LANGUAGE_OPTIONS || []);
    return [...base, ...extra];
  }

  const DIRECT_FIELD_MAP = Object.freeze({
    class: 'Class1',
    level: 'Level1',
    background: 'Background2',
    race: 'Specie1',
    alignment: 'alignment1',
    // The template's internal ability-score and modifier field names are
    // opposite to their visible labels.
    str: 'strMod1',
    dex: 'dexMod1',
    con: 'conMod1',
    int: 'intMod1',
    wis: 'wisMod1',
    cha: 'chaMod1',
    'save-str': 'strSaveMod1',
    'save-dex': 'dexSaveMod1',
    'save-con': 'conSaveMod1',
    'save-int': 'intSaveMod1',
    'save-wis': 'wisSaveMod1',
    'save-cha': 'chaSaveMod1',
    'initiative-input': 'initiative1',
    'speed-input': 'speed1',
    'passive-perception': 'passivePerception1',
    'ac-display': 'AC1',
    'hp-display': 'hp_max1',
    'spellcasting-ability': 'spell_cast_attri1',
    'spell-adjustment': 'spell_cast_Mod1',
    'spell-save-dc': 'spell_cast_DC1',
    'spell-attack-bonus': 'spell_cast_toHit1',
    'atk-main-name': 'attack-weap-name-1',
    'atk-main-hit': 'toHit1',
    'atk-main-dmg': 'dmg_type_1',
    'atk-main-note': 'wp-note-1',
    'atk-off-name': 'attack-weap-name-2',
    'atk-off-hit': 'toHit2',
    'atk-off-dmg': 'dmg_type_2',
    'atk-off-note': 'wp-note-2',
    'gear-notes': 'equipment1'
  });

  const CHECKBOX_FIELD_MAP = Object.freeze({
    'heroic-inspiration': 'heroInspiration1',
    'prof-str': 'strSaveChk1',
    'prof-dex': 'dexSaveChk1',
    'prof-con': 'conSaveChk1',
    'prof-int': 'intSaveChk1',
    'prof-wis': 'wisSaveChk1',
    'prof-cha': 'chaSaveChk1'
  });

  // Text specs recalibrated against the resized PDF fields using the
  // calibration overlay. Values are intentionally conservative so form
  // rendering has some headroom for punctuation and mixed-width text.
  const PDF_TEXT_SPECS = Object.freeze({
    classFeatures1: Object.freeze({ maxUnitsPerLine: 28, maxLines: 10 }),
    // classFeatures2 maps to player-authored textarea content. The PDF field
    // is multiline, scrollable, and has no MaxLen, so we preserve the full
    // text instead of truncating it during export.
    classFeatures2: Object.freeze({ maxUnitsPerLine: 28, maxLines: Number.MAX_SAFE_INTEGER }),
    // 16 display units fit eight CJK glyphs per line. Ten lines keep these
    // narrow columns readable when printed on A4 paper.
    specie_features1: Object.freeze({ maxUnitsPerLine: 16, maxLines: 10, maxTotalUnits: 160 }),
    feats1: Object.freeze({ maxUnitsPerLine: 16, maxLines: 10, maxTotalUnits: 160 })
  });
  const MAX_PDF_SPELL_ROWS = 20;
  const MAX_PDF_WEAPON_ROWS = 7;

  // The official sheet's multiline fields are wider and taller. Units assume
  // a 9 pt appearance: each CJK glyph takes two units of 4.5 pt.
  const OFFICIAL_PDF_TEXT_SPECS = Object.freeze({
    classFeatures1: Object.freeze({ maxUnitsPerLine: 38, maxLines: 17 }),
    classFeatures2: Object.freeze({ maxUnitsPerLine: 38, maxLines: Number.MAX_SAFE_INTEGER }),
    specie_features1: Object.freeze({ maxUnitsPerLine: 36, maxLines: 14, maxTotalUnits: 36 * 14 }),
    feats1: Object.freeze({ maxUnitsPerLine: 38, maxLines: 14, maxTotalUnits: 38 * 14 })
  });
  const OFFICIAL_MAX_PDF_SPELL_ROWS = 30;
  const OFFICIAL_MAX_PDF_WEAPON_ROWS = 6;
  const OFFICIAL_SPELL_ROW_SUFFIXES = Array.from('123456789abcdefghijklmnopqrstu');

  function isOfficialSheet(options = {}) {
    return options.sheetTemplate === 'official';
  }

  function getPdfTextSpecs(options = {}) {
    return isOfficialSheet(options) ? OFFICIAL_PDF_TEXT_SPECS : PDF_TEXT_SPECS;
  }

  const SKILL_ROWS = Object.freeze([
    { name: '運動', profId: 'prof-運動', expId: 'exp-運動', modId: 'skill-運動', chkField: 'athleticsChk1', modField: 'athleticsMod1' },
    { name: '體操', profId: 'prof-體操', expId: 'exp-體操', modId: 'skill-體操', chkField: 'acrobaticsChk1', modField: 'acrobaticsMod1' },
    { name: '巧手', profId: 'prof-巧手', expId: 'exp-巧手', modId: 'skill-巧手', chkField: 'sleightOfHandChk1', modField: 'sleightOfHandMod1' },
    { name: '隱匿', profId: 'prof-隱匿', expId: 'exp-隱匿', modId: 'skill-隱匿', chkField: 'stealthChk1', modField: 'stealthMod1' },
    { name: '奧祕', profId: 'prof-奧祕', expId: 'exp-奧祕', modId: 'skill-奧祕', chkField: 'arcanaChk1', modField: 'arcanaMod1' },
    { name: '歷史', profId: 'prof-歷史', expId: 'exp-歷史', modId: 'skill-歷史', chkField: 'historyChk1', modField: 'historyMod1' },
    { name: '調查', profId: 'prof-調查', expId: 'exp-調查', modId: 'skill-調查', chkField: 'investigationChk1', modField: 'investigationMod1' },
    { name: '自然', profId: 'prof-自然', expId: 'exp-自然', modId: 'skill-自然', chkField: 'natureChk1', modField: 'natureMod1' },
    { name: '宗教', profId: 'prof-宗教', expId: 'exp-宗教', modId: 'skill-宗教', chkField: 'religionChk1', modField: 'religionMod1' },
    { name: '馴獸', profId: 'prof-馴獸', expId: 'exp-馴獸', modId: 'skill-馴獸', chkField: 'animalHandlingChk2', modField: 'animalHandlingMod2' },
    { name: '洞悉', profId: 'prof-洞悉', expId: 'exp-洞悉', modId: 'skill-洞悉', chkField: 'insightChk1', modField: 'insightMod1' },
    { name: '醫藥', profId: 'prof-醫藥', expId: 'exp-醫藥', modId: 'skill-醫藥', chkField: 'medicineChk1', modField: 'medicineMod1' },
    { name: '察覺', profId: 'prof-察覺', expId: 'exp-察覺', modId: 'skill-察覺', chkField: 'perceptionChk1', modField: 'perceptionMod1' },
    { name: '求生', profId: 'prof-求生', expId: 'exp-求生', modId: 'skill-求生', chkField: 'survivalChk1', modField: 'survivalMod1' },
    { name: '欺瞞', profId: 'prof-欺瞞', expId: 'exp-欺瞞', modId: 'skill-欺瞞', chkField: 'deceptionChk1', modField: 'deceptionMod1' },
    { name: '威嚇', profId: 'prof-威嚇', expId: 'exp-威嚇', modId: 'skill-威嚇', chkField: 'intimidationChk1', modField: 'intimidationMod1' },
    { name: '表演', profId: 'prof-表演', expId: 'exp-表演', modId: 'skill-表演', chkField: 'performanceChk1', modField: 'performanceMod1' },
    { name: '遊說', profId: 'prof-遊說', expId: 'exp-遊說', modId: 'skill-遊說', chkField: 'persuasionChk1', modField: 'persuasionMod1' }
  ]);

  // 職業名稱與子職名稱（PDF 的 Subclass1／Class1 欄）取自職業內容檔；子職目前為各職業的預設子職。
  function getClassLabel(classKey) {
    return getClassRules(classKey)?.name || '';
  }

  // A selected option is appended to its heading as "／選項"; nextLine specs
  // print "選擇：選項" below instead. Unselected options leave the heading as is.
  // 一般選項與下拉選擇卡片的選擇由職業內容檔推得（getClassFeatureChoiceSpecs）；
  // 下列是給予專長或戲法的選擇（戰鬥風格、受祝福的勇者、德魯伊教戰士），另讀角色的專長與戲法。
  const CLASS_FEATURE_CHOICE_SPECS = Object.freeze({
    fighter: Object.freeze([
      Object.freeze({ heading: '等級 1：戰鬥風格', featStateKey: 'derived-feat-fighting-style-fighter' }),
      Object.freeze({ heading: '等級 7：額外戰鬥風格（勇士）', featStateKey: 'derived-feat-fighting-style-fighter-2', nextLine: true })
    ]),
    paladin: Object.freeze([
      Object.freeze({
        heading: '等級 2：戰鬥風格',
        featureId: 'paladin-fighting-style',
        styleStateKey: 'paladin-fighting-style',
        featStateKey: 'derived-feat-fighting-style-paladin'
      })
    ]),
    ranger: Object.freeze([
      Object.freeze({
        heading: '等級 2：戰鬥風格',
        featureId: 'ranger-fighting-style',
        styleStateKey: 'ranger-fighting-style',
        featStateKey: 'derived-feat-fighting-style-ranger'
      })
    ])
  });

  // 職業特性欄的標題：「等級 N：能力名稱」，子職能力加上「（子職簡稱）」；依職業頁順序，略過「選擇子職」的入口。
  function getClassFeatureHeading(feature, classKey) {
    const rules = getClassRules(classKey);
    const subclass = feature.subclass ? rules?.subclasses.find((item) => item.id === feature.subclass) : null;
    return `等級 ${feature.level}：${feature.name}${subclass ? `（${subclass.shortName}）` : ''}`;
  }

  function getClassFeatureHeadings(classKey, levelLimit, state) {
    const limit = Number.parseInt(levelLimit, 10);
    return [...new Set(getClassFeatureRules(classKey, state)
      .filter((feature) => feature.type !== 'subclass' && !(Number.isFinite(limit) && feature.level > limit))
      .map((feature) => getClassFeatureHeading(feature, classKey)))];
  }

  // 選項與下拉選擇卡片：勾選的選項接在標題後（「／選項」）。短休或長休可改選的選項（changeOn）與給予專長的選項不列。
  function getClassFeatureChoiceSpecs(classKey, state) {
    const derived = getClassFeatureRules(classKey, state).flatMap((feature) => {
      const heading = getClassFeatureHeading(feature, classKey);
      if (feature.select) {
        return [{ heading, selectStateKey: feature.select.id, labels: Object.fromEntries(feature.select.choices.map((choice) => [choice.value, choice.name])) }];
      }
      // 自訂子職的選項清單（user-content.js 掛上的 userOptionSet）：只有「選了就固定」的單選組，選擇在 __userContentPicks。
      if (feature.userOptionSet?.mode === 'single' && feature.userOptionSet.changeOn === 'never') {
        return [{ heading, userPicksKey: feature.id, labels: Object.fromEntries(feature.userOptionSet.items.map((item) => [item.id, item.name])) }];
      }
      if (!feature.options || feature.changeOn || feature.options.some((option) => option.featChoice)) return [];
      return [{ heading, choices: feature.options.map((option) => ({ stateKey: option.id, label: option.name })) }];
    });
    return [...derived, ...(CLASS_FEATURE_CHOICE_SPECS[classKey] || []).map((spec) => (
      spec.featureId ? { ...spec, ...getClassFeatureCantripSpec(classKey, spec.featureId) } : spec
    ))];
  }

  // 改選自選戲法的選項（內容檔選項 grants.cantrips 數量 2 以上，例如受祝福的勇者）：選了就以該選項取代戰鬥風格標題。
  // 戲法欄位鍵與網站 getClassFeatureCantripChoices 相同：class-<選項 ID>-cantrip-<序號>。
  function getClassFeatureCantripSpec(classKey, featureId) {
    const feature = getClassRules(classKey)?.features.find((item) => item.id === featureId);
    const option = feature?.options?.find((item) => item.grants?.cantrips?.count > 1);
    if (!option) return {};
    const { count, label } = option.grants.cantrips;
    return {
      magicStateKey: option.id,
      magicHeading: `等級 ${feature.level}：${label || option.name}`,
      cantripKeys: Array.from({ length: count }, (_, index) => `class-${option.id}-cantrip-${index + 1}`)
    };
  }

  const ALIGNMENT_LABELS = Object.freeze({
    LG: '守序善良',
    NG: '中立善良',
    CG: '混亂善良',
    LN: '守序中立',
    TN: '絕對中立',
    CN: '混亂中立',
    LE: '守序邪惡',
    NE: '中立邪惡',
    CE: '混亂邪惡'
  });

  const SPELL_CAST_ABILITY_LABELS = Object.freeze({
    str: '力量',
    dex: '敏捷',
    con: '體質',
    int: '智力',
    wis: '感知',
    cha: '魅力'
  });

  const METAMAGIC_OPTION_NAMES = Object.freeze([
    '謹慎法術',
    '遠程法術',
    '強效法術',
    '延效法術',
    '升階法術',
    '瞬發法術',
    '追蹤法術',
    '精妙法術',
    '轉化法術',
    '孿生法術'
  ]);

  const MAGIC_INITIATE_CLASS_LABELS = Object.freeze({
    cleric: '牧師',
    druid: '德魯伊',
    wizard: '法師'
  });

  // 只有直式角色卡（原版版面的非官方中翻，程式裡叫 official）的輸出使用這些名稱；網站畫面、存檔、分享與另一種角色紙都維持原本的名稱。
  const OFFICIAL_SHEET_BACKGROUND_NAMES = Object.freeze({
    fieldhand: '農夫',
    seeker: '隱士'
  });
  const OFFICIAL_SHEET_FEAT_NAMES = Object.freeze({
    封鎖者: '哨兵',
    尋物好手: '觀察力',
    最佳旅伴: '領袖之證',
    臨陣施法: '戰地施法者',
    衝鋒猛擊: '衝鋒手',
    迅捷步法: '快速移動',
    重甲減傷: '重甲大師',
    雙持追擊: '雙持客'
  });

  function usesManualSpells(state) {
    return state.__spellManagement?.version === 2
      ? state.__spellManagement.manual === true : state['manual-spell-management'] === true;
  }

  // PDF 種族特質欄：種族內容檔的 pdf 行（raceText.pdf）。{choice} 為所選血統選項的 pdfLabel（PDF 匯出選項傳入），
  // { choice: 等級 } 插入該選項該等級的行，{ minLevel } 的行在等級達到或未填等級時出現。
  function buildRaceTemplateText(state, options = {}) {
    const raceKey = normalizeText(state?.race);
    const pdf = globalScope.getRaceText?.(raceKey)?.pdf;
    const choiceId = globalScope.getRaceRules?.(raceKey)?.choice?.id;
    const option = choiceId ? globalScope.getRaceChoiceOption?.(raceKey, normalizeText(options[globalScope.getRaceChoiceOptionKey(choiceId)])) : null;
    const cantrip = option?.cantripChoice;
    const chosenSpell = cantrip && !usesManualSpells(state)
      ? getCanonicalSpell(resolveStateSpellId(state[cantrip.field] || cantrip.default)) : null;
    const constitutionModifier = getAbilityModifierNumber(state?.con);
    // 種族特質看總等級（兼職 C7；單職業照舊是等級欄）。
    const totalLevel = state ? getPdfTotalLevelText(state) : undefined;
    const values = {
      proficiency: getPdfProficiencyValueByLevel(totalLevel),
      choice: option?.pdfLabel || pdf?.choiceFallback || '',
      cantrip: chosenSpell?.level === 0 ? chosenSpell.nameZh : '自選戲法',
      conModifier: formatFormulaModifier(constitutionModifier),
      breathSaveDc: getDragonbornBreathSaveDc(totalLevel, constitutionModifier),
      breathDice: getDragonbornBreathDamageDice(totalLevel)
    };
    const fill = (line) => line.replace(/\{([A-Za-z]+)\}/g, (all, name) => values[name] ?? all);
    const expand = (lines) => lines.flatMap((line) => {
      if (typeof line === 'string') return [fill(line)];
      if (line.modeSource && !globalScope.UserContent?.ruleMatchesMode?.(line, state?.__userContentPicks || {})) return [];
      if (line.lines) return shouldShowAtOrAboveSelectedLevel(totalLevel, line.minLevel) ? expand(line.lines) : [];
      return (option ? (pdf.options?.[option.value]?.[line.choice] || []) : line.fallback).map(fill);
    });
    const lines = pdf ? expand(pdf.lines) : [];
    const spec = getPdfTextSpecs(options).specie_features1;
    if (options.landscapeDetails) {
      options.landscapeDetails.raceSummary = wrapTextForPdf(lines.join('\n'), { maxUnitsPerLine: spec.maxUnitsPerLine, maxLines: Infinity });
    }
    return wrapTextForPdf(lines.join('\n'), spec);
  }

  function normalizeText(value) {
    if (value === undefined || value === null) return '';
    return String(value).trim();
  }

  function formatSkillModifierForPdf(value) {
    const text = normalizeText(value).replace(/\s+/g, '');
    if (!/^[+-]?\d+$/.test(text)) return text;

    const modifier = Number.parseInt(text, 10);
    if (!Number.isSafeInteger(modifier)) return text;
    if (modifier >= 10) return String(modifier);
    if (modifier >= 0) return `+${modifier}`;
    return String(modifier);
  }

  // Both PDF fonts carry proportional Latin widths, so dice and bonuses stay
  // half-width; full-width forms would spread "1d12" across the field.
  function formatDamageTypeForPdf(value) {
    return normalizeText(value).replace(/\s+/g, ' ');
  }

  function getSelectedLevelNumber(level) {
    const text = normalizeText(level);
    if (!text) return null;
    const parsed = Number.parseInt(text, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  function shouldShowAtOrAboveSelectedLevel(level, targetLevel) {
    const parsedLevel = getSelectedLevelNumber(level);
    return parsedLevel === null || parsedLevel >= targetLevel;
  }

  function normalizeCommaList(values) {
    return values.map(normalizeText).filter(Boolean).join(',');
  }

  function getAbilityModifierNumber(score) {
    const parsed = Number.parseInt(score, 10);
    if (!Number.isFinite(parsed)) return null;
    return Math.floor((parsed - 10) / 2);
  }

  function getSignedAbilityModifier(score) {
    const mod = getAbilityModifierNumber(score);
    if (!Number.isFinite(mod)) return '';
    return mod > 0 ? `+${mod}` : String(mod);
  }

  function formatCompactSavingThrowModifier(value) {
    const text = normalizeText(value);
    return /^\+\d{2}$/.test(text) ? text.slice(1) : text;
  }

  // 魔法物品的熟練加值（艾恩石精進）：buildPdfFieldPayload 執行期間由 options.magicProficiencyBonus 設定，結束時歸零。
  let pdfMagicProficiencyBonus = 0;

  function getProficiencyBonusByLevel(level) {
    const lv = Number.parseInt(level, 10);
    if (!Number.isFinite(lv) || lv <= 0) return '';
    const base = globalScope.calculateProficiencyBonus(lv);
    return `+${base + pdfMagicProficiencyBonus}`;
  }

  function getPdfProficiencyValueByLevel(level) {
    const profBonus = getProficiencyBonusByLevel(level);
    return profBonus ? profBonus.replace(/^\+/, '') : 'P';
  }

  function getProficiencyBonusNumberByLevel(level) {
    const profBonus = getProficiencyBonusByLevel(level);
    const parsed = Number.parseInt(profBonus, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function getDragonbornBreathSaveDc(level, constitutionModifier) {
    const parsedLevel = getSelectedLevelNumber(level);
    const proficiencyBonus = getProficiencyBonusNumberByLevel(level);
    if (parsedLevel === null || !Number.isFinite(constitutionModifier) || !Number.isFinite(proficiencyBonus)) {
      return '__';
    }
    return String(8 + proficiencyBonus + constitutionModifier);
  }

  // 龍裔吐息的傷害骰數：5／11／17 級起 2／3／4 顆 d10（同 action-panel.js 的 getDragonbornBreathDamageDice）。
  function getDragonbornBreathDamageDice(level) {
    const parsedLevel = getSelectedLevelNumber(level);
    if (parsedLevel === null) return '_';
    if (parsedLevel >= 17) return '4';
    if (parsedLevel >= 11) return '3';
    return parsedLevel >= 5 ? '2' : '1';
  }

  function formatFormulaModifier(modifier, fallback = '+C') {
    if (!Number.isFinite(modifier)) return fallback;
    return modifier >= 0 ? `+${modifier}` : String(modifier);
  }

  function getHitDieByClass(classKey) {
    const hitDie = getClassRules(classKey)?.hitDie;
    return hitDie ? String(hitDie) : '';
  }

  // ── 兼職（C7）：PDF 從角色資料物件讀所有職業 ──
  // 職業清單：character-rules.js 的 getCharacterClassEntries(state)（起始職業在第一筆，開了兼職時接著其他職業）。
  // 兩個以上職業時才走兼職的寫法；一個職業（含沒開兼職）時一律照舊，輸出和以前逐字相同。
  function getPdfClassEntries(state) {
    return globalScope.getCharacterClassEntries?.(state) || [];
  }

  // 每個職業看的角色資料：class、level、subclass 換成那個職業、它的職業等級與子職，兼職職業的職業選項
  // （__multiclass 那一筆的 options.values）蓋在上面。單職業時只有一筆、就是 state 本身。
  function getPdfClassStates(state) {
    const entries = getPdfClassEntries(state);
    if (entries.length < 2) return [{ entry: entries[0] || null, state }];
    return entries.map((entry, index) => {
      const values = index === 0 ? null
        : state.__multiclass?.classes?.find((item) => item?.classId === entry.classId)?.options?.values;
      return {
        entry,
        state: { ...state, ...(values && typeof values === 'object' ? values : {}), class: entry.classId, level: String(entry.level), subclass: entry.subclassId }
      };
    });
  }

  // 某個職業看的角色資料；角色沒有這個職業時 null（單職業時照舊：state.class 是這個職業才回傳 state）。
  function getPdfClassState(state, classId) {
    const classStates = getPdfClassStates(state);
    if (classStates.length < 2) return normalizeText(state.class) === classId ? state : null;
    return classStates.find((item) => item.entry.classId === classId)?.state || null;
  }

  // 兼職以角色卡的有效職業計算，排除暫缺作品。單職業保留等級欄空白的寫法。
  function getPdfTotalLevelText(state) {
    return getPdfClassEntries(state).length > 1
      ? String(globalScope.getCharacterTotalLevel(state, { withoutClass: true })) : state.level;
  }

  // 生命骰：同種骰子合併，照職業順序 [{ die, count }]（最大值，不看用量）。和數值頁同一個來源：character-rules.js 的
  // getCharacterHitDice()（C4，讀頁面目前的角色）；傳進來的角色資料和頁面的職業對不上時（或沒有那個函式）從角色資料算。
  function getPdfHitDiceGroups(state) {
    const entries = getPdfClassEntries(state);
    const sheet = typeof globalScope.getCharacterHitDice === 'function' ? globalScope.getCharacterHitDice() : [];
    const matches = sheet.length === entries.length && sheet.every((item, index) => item.classId === entries[index].classId && item.level === entries[index].level);
    const dice = matches ? sheet.map((item) => ({ die: item.die, level: item.level }))
      : entries.map((entry) => ({ die: Number(getClassRules(entry.classId)?.hitDie) || 0, level: entry.level }));
    const groups = [];
    dice.forEach(({ die, level }) => {
      if (!die) return;
      const group = groups.find((item) => item.die === die);
      if (group) group.count += level;
      else groups.push({ die, count: level });
    });
    return groups;
  }

  // 那一筆的子職名稱（兼職的子職欄）；short：簡稱（子職內容檔的 shortName；自創子職沒有簡稱時用全名）。
  function getPdfEntrySubclassLabel(entry, { short = false } = {}) {
    const subclass = getClassRules(entry.classId)?.subclasses?.find((item) => item.id === entry.subclassId);
    return (short && subclass?.shortName) || subclass?.name || '';
  }

  // 職業的一字簡稱（兼職的職業欄「蠻5/武3」，使用者 12-02）：職業內容檔的 shortName.pdf；沒寫時（私人職業）退回
  // getClassShortName(, 'narrow')（它沒有簡稱時就是全名）。
  function getPdfClassShortName(classId) {
    return getClassRules(classId)?.shortName?.pdf || globalScope.getClassShortName?.(classId, 'narrow') || getClassLabel(classId);
  }

  // 目前職業此等級生效的 grants（能力層與勾選中的選項，例如守護者、哨衛），等級未填時同網站視為 1 級。
  // 兼職（C7）：每個職業看自己的職業等級、子職與勾選（getPdfClassStates）。
  function getActiveClassGrantsForPdf(state) {
    const classStates = state ? getPdfClassStates(state) : [];
    if (classStates[0]?.entry) {
      return classStates.flatMap(({ entry, state: classState }) => getClassGrants(entry.classId, entry.level, (id) => classState[id] === true, entry.subclassId));
    }
    const classKey = normalizeText(state?.class);
    const level = getSelectedLevelNumber(state?.level) || 1;
    return getClassGrants(classKey, level, (id) => state?.[id] === true);
  }

  // 效果來源（自訂專長與專長）給的熟練（character-rules.js 的 getActiveEffectSummary() 的結果）：匯出當下由頁面算好，以 options.userGrants 傳入，
  // buildPdfFieldPayload 執行期間放在這裡（同 pdfMagicProficiencyBonus）。網站的護甲訓練、武器熟練讀的是同一個來源。
  let pdfUserGrants = null;

  // 兼職（C7）：兩個以上職業時各職業的熟練來源（C5 的 getCharacterProficiencySources(state)：起始職業全套、其他職業只有兼職那一份）；
  // 單職業時 null（照舊讀起始職業的 proficiencies）。
  function getPdfProficiencySources(state) {
    if (!state || getPdfClassEntries(state).length < 2 || typeof globalScope.getCharacterProficiencySources !== 'function') return null;
    return globalScope.getCharacterProficiencySources(state);
  }

  // 護甲訓練（light／medium／heavy／shield）：職業內容檔 proficiencies.armor、選項 grants.armor，加上自訂內容給的。
  function getClassArmorTrainingForPdf(state) {
    const classKey = normalizeText(state?.class);
    const sources = getPdfProficiencySources(state);
    return [...new Set([
      ...(sources ? sources.flatMap((source) => source.proficiencies.armor || []) : getClassRules(classKey)?.proficiencies?.armor || []),
      ...getActiveClassGrantsForPdf(state).flatMap((item) => item.grants.armor || []),
      ...(pdfUserGrants?.armor || [])
    ])];
  }

  // 武器熟練：職業內容檔的純文字，再接上選項 grants.weapons 與自訂內容給的、職業本身沒有的類別（例如守護者的軍用武器、特殊武器），
  // 指定武器（鐵索使的鏈條（武器）；自訂物品用目前的名稱）與有某些屬性的某分類武器，最後是臨時武器熟練（專長或自訂內容的 improvised）。
  const WEAPON_CATEGORY_LABELS = Object.freeze({ simple: '簡易武器', martial: '軍用武器', special: '特殊武器' });
  const WEAPON_GROUP_CATEGORY_LABELS = Object.freeze({ simple: '簡易', martial: '軍用' });

  function getWeaponProficiencyTextForPdf(state) {
    const classKey = normalizeText(state?.class);
    const starting = getClassRules(classKey)?.proficiencies?.weapons || {};
    const categories = starting.categories || [];
    const multiclass = (getPdfProficiencySources(state) || []).filter((source) => !source.starting)
      .map((source) => source.proficiencies.weapons || {});
    const addedCategories = new Set([...multiclass.flatMap((weapons) => weapons.categories || []),
      ...getActiveClassGrantsForPdf(state).flatMap((item) => item.grants.weapons || []), ...(pdfUserGrants?.weaponCategories || [])]);
    const extra = [...addedCategories]
      .filter((category) => !categories.includes(category) && WEAPON_CATEGORY_LABELS[category])
      .map((category) => WEAPON_CATEGORY_LABELS[category]);
    // 兼職取得的軍用武器熟練可能限於某些屬性。已有整類或相同屬性時不重列。
    if (!categories.includes('martial') && !addedCategories.has('martial')) {
      for (const property of new Set(multiclass.flatMap((weapons) => weapons.martialWithProperty || []))) {
        if (!starting.martialWithProperty?.includes(property)) extra.push(`具${property}的軍用武器`);
      }
    }
    const propertyLabel = id => (globalScope.EQUIPMENT_WEAPON_PROPERTIES || []).find(property => property.id === id)?.label || id;
    const items = (pdfUserGrants?.weaponItems || []).map(item => /^user-item-/u.test(item)
      ? (globalScope.MagicItemCatalog?.get?.(item) ? globalScope.MagicItemCatalog.getShownName(globalScope.MagicItemCatalog.getDisplayName(item, {}), { plain: true }) : '') : item);
    const groups = (pdfUserGrants?.weaponWithProperty || []).map(group => `${(group.categories || []).map(id => WEAPON_GROUP_CATEGORY_LABELS[id] || id).join('或')}武器中有${(group.properties || []).map(propertyLabel).join('或')}的`);
    return [getClassProfileText(classKey, 'weapons'), ...extra, ...items, ...groups, pdfUserGrants?.improvisedWeapons ? '臨時武器' : ''].filter(Boolean).join('和');
  }

  function hasShieldProficiencyForPdf(state) {
    return getClassArmorTrainingForPdf(state).includes('shield');
  }

  function hasEffectiveShieldForPdf(state) {
    const weaponList = [
      ...(globalScope.weapons_simple_melee || []),
      ...(globalScope.weapons_simple_ranged || []),
      ...(globalScope.weapons_martial_melee || []),
      ...(globalScope.weapons_martial_ranged || []),
      // 自訂物品的新武器（6b）。
      ...(globalScope.MagicItemCatalog?.getUserWeapons?.() || [])
    ];
    const isTwoHandedWeapon = name => {
      const base = globalScope.getEquipmentBaseName?.(name) ?? name;
      const weapon = weaponList.find(item => item?.名稱 === base);
      return [weapon?.屬性1, weapon?.屬性2, weapon?.屬性3, weapon?.屬性4]
        .some(property => String(property || '').includes('雙手'));
    };
    if (typeof globalScope.isEffectiveShieldEquippedForState === 'function') {
      return globalScope.isEffectiveShieldEquippedForState(state, {
        isShieldProficient: hasShieldProficiencyForPdf,
        isTwoHandedWeapon
      });
    }
    return state.offHandAsMain !== true && (globalScope.isShieldItem?.(normalizeText(state.offHand)) ?? normalizeText(state.offHand) === '盾牌');
  }

  function collectToolProficiencyNames(state) {
    const seen = new Set();
    const classTools = globalScope.getClassToolSlots?.(state.class) || [];
    const classFields = new Set(classTools.map(spec => spec.field));
    return Object.keys(state)
      .filter((key) => classFields.has(key) || /^(?:tool-proficiency|bard-instrument|monk-tool-proficiency)-\d+$/.test(key)
        || /^(?:druid|rogue)-fixed-tool-proficiency$/.test(key))
      .sort((a, b) => {
        const aGroup = a.startsWith('tool-proficiency-') ? 0 : 1;
        const bGroup = b.startsWith('tool-proficiency-') ? 0 : 1;
        const slot = key => Number.parseInt(key.split('-').at(-1), 10) || 1;
        return aGroup - bGroup || slot(a) - slot(b);
      })
      .map((key) => normalizeText(state[key]))
      // 兼職（C7）：其他職業兼職那一份的工具（C5）接在後面：固定工具（例如盜賊工具），與那一筆選的 options.values["multiclass-tool-<n>"]。
      .concat(getPdfClassEntries(state).slice(1).flatMap((entry) => {
        const fixed = globalScope.getClassMulticlassProficiencies?.(entry.classId)?.proficiencies?.tools?.fixed;
        const values = state.__multiclass?.classes?.find((item) => item?.classId === entry.classId)?.options?.values || {};
        const picked = Object.keys(values).filter((key) => /^multiclass-tool-\d+$/u.test(key))
          .sort((a, b) => Number(a.split('-').at(-1)) - Number(b.split('-').at(-1))).map((key) => normalizeText(values[key]));
        return [].concat(fixed || []).map(normalizeText).concat(picked);
      }))
      .concat(getPdfClassEntries(state).flatMap(entry =>
        (globalScope.getClassToolKitFeatures?.(entry) || []).flatMap(feature => feature.toolKits)))
      .filter((value) => {
        if (!value || seen.has(value)) return false;
        seen.add(value);
        return true;
      });
  }

  function countDisplayUnits(text) {
    return Array.from(normalizeText(text)).reduce((sum, ch) => {
      return sum + (/[\u3400-\u9FFF\uF900-\uFAFF]/.test(ch) ? 2 : 1);
    }, 0);
  }

  function wrapTextForPdf(rawText, options = {}) {
    const text = normalizeText(rawText).replace(/\r/g, '').replace(/\t/g, ' ');
    if (!text) return '';
    const maxUnitsPerLine = options.maxUnitsPerLine || 40;
    const maxLines = options.maxLines || 3;
    const maxTotalUnits = Number.isFinite(options.maxTotalUnits) ? options.maxTotalUnits : Number.POSITIVE_INFINITY;
    const sourceLines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const wrapped = [];
    let consumedUnits = 0;
    let reachedTotalLimit = false;

    sourceLines.forEach((line) => {
      if (reachedTotalLimit) return;
      let chunk = '';
      for (const ch of Array.from(line)) {
        const charUnits = countDisplayUnits(ch);
        if ((consumedUnits + charUnits) > maxTotalUnits) {
          reachedTotalLimit = true;
          break;
        }
        const next = chunk + ch;
        if (countDisplayUnits(next) > maxUnitsPerLine && chunk) {
          wrapped.push(chunk);
          chunk = ch;
        } else {
          chunk = next;
        }
        consumedUnits += charUnits;
      }
      if (chunk) wrapped.push(chunk);
    });

    return wrapped.slice(0, maxLines).join('\n');
  }

  // equipment1 / extra1 keep only source line breaks here. pdf-export.js wraps
  // them by measured glyph widths when it draws the field appearance.
  function normalizeUserTextForPdf(rawText) {
    const lines = [];
    normalizeText(rawText).replace(/\r/g, '').replace(/\t/g, ' ').split('\n').forEach((line) => {
      const trimmedLine = line.trim();
      if (trimmedLine) lines.push(trimmedLine);
      else if (lines.length > 0 && lines.at(-1) !== '') lines.push('');
    });
    return lines.join('\n');
  }

  function normalizeEquipmentListForPdf(rawText) {
    return normalizeText(rawText).replace(/\r/g, '').replace(/\t/g, ' ')
      .split(/\n+/)
      .map((line) => line.split('、').map((item) => item.trim()).filter(Boolean).join('、'))
      .filter(Boolean)
      .join('\n');
  }

  // 語言 1、2 印在 PDF 時只有通用手語改寫成「手語」，其他照語言清單（sheet-utils.js）的名稱。
  const PDF_BASE_LANGUAGE_LABELS = Object.freeze({
    'common-sign': '手語'
  });

  function getBaseLanguageLabelForPdf(value) {
    const normalizedValue = normalizeText(value);
    return PDF_BASE_LANGUAGE_LABELS[normalizedValue] || getLanguageLabelByValue(normalizedValue);
  }

  // 語言 1、2 印的名稱：選「自填…」（custom）時照打的字印（index.html 的 language1-custom／language2-custom），沒打字不印。
  function getStateBaseLanguageLabelsForPdf(state) {
    return ['language1', 'language2'].map((id) => (normalizeText(state[id]) === 'custom'
      ? normalizeText(state[`${id}-custom`]) : getBaseLanguageLabelForPdf(state[id])));
  }

  function getSpareTheDyingRangeForPdf(level) {
    const parsedLevel = getSelectedLevelNumber(level);
    if (parsedLevel === null) return '變動';
    if (parsedLevel <= 4) return '15呎';
    if (parsedLevel <= 10) return '30呎';
    if (parsedLevel <= 16) return '60呎';
    return '120呎';
  }

  function wrapTextForPdfWithOverflow(rawText, options = {}) {
    const text = normalizeText(rawText).replace(/\r/g, '').replace(/\t/g, ' ');
    if (!text) {
      return {
        text: '',
        overflow: '',
        truncated: false
      };
    }

    const maxUnitsPerLine = options.maxUnitsPerLine || 40;
    const maxLines = options.maxLines || 3;
    const maxTotalUnits = Number.isFinite(options.maxTotalUnits) ? options.maxTotalUnits : Number.POSITIVE_INFINITY;
    const sourceLines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const wrapped = [];
    let consumedUnits = 0;
    let reachedTotalLimit = false;

    sourceLines.forEach((line) => {
      if (reachedTotalLimit) return;
      let chunk = '';
      for (const ch of Array.from(line)) {
        const charUnits = countDisplayUnits(ch);
        if ((consumedUnits + charUnits) > maxTotalUnits) {
          reachedTotalLimit = true;
          break;
        }
        const next = chunk + ch;
        if (countDisplayUnits(next) > maxUnitsPerLine && chunk) {
          wrapped.push(chunk);
          chunk = ch;
        } else {
          chunk = next;
        }
        consumedUnits += charUnits;
      }
      if (chunk) wrapped.push(chunk);
    });

    const fittedLines = wrapped.slice(0, maxLines);
    const overflowLines = wrapped.slice(maxLines);
    return {
      text: fittedLines.join('\n'),
      overflow: overflowLines.join('\n'),
      truncated: reachedTotalLimit || overflowLines.length > 0
    };
  }

  function wrapTextForPdfWithEllipsis(rawText, options = {}) {
    const result = wrapTextForPdfWithOverflow(rawText, options);
    if (!result.truncated || !result.text) return result.text;

    const maxUnitsPerLine = options.maxUnitsPerLine || 40;
    const lines = result.text.split('\n');
    let finalLine = lines.at(-1) || '';
    while (finalLine && countDisplayUnits(`${finalLine}…`) > maxUnitsPerLine) {
      finalLine = Array.from(finalLine).slice(0, -1).join('');
    }
    lines[lines.length - 1] = `${finalLine}…`;
    return lines.join('\n');
  }

  function getSelectedClassFeatureChoiceLabel(spec, state) {
    if (spec.selectStateKey) {
      return spec.labels?.[normalizeText(state[spec.selectStateKey])] || '';
    }
    if (spec.featStateKey) {
      // 自訂專長（user-content.js）的值是 user-feat-…，印名稱。
      const featId = normalizeText(state[spec.featStateKey]);
      return featId ? normalizeText(globalScope.getFeatName?.(featId) || featId) : '';
    }
    if (spec.userPicksKey) {
      const chosen = state.__userContentPicks?.[spec.userPicksKey]?.options;
      return (Array.isArray(chosen) ? chosen : []).map((id) => spec.labels[id]).find(Boolean) || '';
    }
    return spec.choices?.find((choice) => Boolean(state[choice.stateKey]))?.label || '';
  }

  function getClassFeatureCantripNames(state, keys) {
    const saved = state.__spellManagement?.classFeatureCantrips || state.__classFeatureCantrips || {};
    return keys
      .map((key) => getCanonicalSpell(resolveStateSpellId(normalizeText(saved[key])))?.nameZh)
      .filter(Boolean);
  }

  function getClassFeatureChoiceLines(spec, state) {
    // Paladin/ranger level 2: the magic option replaces the fighting style
    // heading; the style feat is shown only while Fighting Style is chosen.
    if (spec.magicStateKey && state[spec.magicStateKey]) {
      const cantrips = getClassFeatureCantripNames(state, spec.cantripKeys);
      return cantrips.length ? [spec.magicHeading, `選擇：${cantrips.join('、')}`] : [spec.magicHeading];
    }
    if (spec.styleStateKey && !state[spec.styleStateKey]) return [spec.heading];
    const label = getSelectedClassFeatureChoiceLabel(spec, state);
    if (!label) return [spec.heading];
    return spec.nextLine ? [spec.heading, `選擇：${label}`] : [`${spec.heading}／${label}`];
  }

  function insertSelectedClassFeatureChoices(lines, classKey, state) {
    const specs = getClassFeatureChoiceSpecs(classKey, state);
    if (!specs.length) return lines;

    const specByHeading = new Map(specs.map((spec) => [spec.heading, spec]));
    return lines.flatMap((line) => {
      const spec = specByHeading.get(line);
      return spec ? getClassFeatureChoiceLines(spec, state) : [line];
    });
  }

  // 同等級標記 pdfMerge 的能力（職業內容檔）合併成一行，依職業頁順序以「、」連接，放在第一個的位置。
  function mergeClassFeatureHeadings(lines, classKey) {
    let output = [...lines];
    const groups = new Map();
    getClassFeatureRules(classKey).filter((feature) => feature.pdfMerge).forEach((feature) => {
      if (!groups.has(feature.level)) groups.set(feature.level, []);
      groups.get(feature.level).push(feature.name);
    });
    groups.forEach((titles, level) => {
      const presentTitles = titles.filter((title) => output.includes(`等級 ${level}：${title}`));
      if (presentTitles.length < 2) return;
      const presentHeadings = new Set(presentTitles.map((title) => `等級 ${level}：${title}`));
      let placed = false;
      output = output.flatMap((line) => {
        if (!presentHeadings.has(line)) return [line];
        if (placed) return [];
        placed = true;
        return [`等級 ${level}：${presentTitles.join('、')}`];
      });
    });
    return output;
  }

  function getCanonicalSpell(spellId) {
    const catalog = getSpellCatalog();
    if (!catalog || typeof spellId !== 'string') return null;
    try {
      return catalog.getSpell(spellId) || null;
    } catch (_) {
      return null;
    }
  }

  function resolveStateSpellId(value) {
    const rawValue = typeof value === 'string' ? value : '';
    const catalog = getSpellCatalog();
    if (!rawValue || !catalog) return '';

    const directSpell = getCanonicalSpell(rawValue);
    if (directSpell) return rawValue;
    if (typeof catalog.resolveSpellId !== 'function') return '';
    try {
      const legacySpellId = catalog.resolveSpellId(rawValue);
      return getCanonicalSpell(legacySpellId) ? legacySpellId : '';
    } catch (_) {
      return '';
    }
  }

  // 法術標頭（學派、施法時間、射程、持續時間、專注、儀式、材料）讀結構化資料：
  // 一律用 SpellCatalog.getSpellHeader（自創法術也在目錄裡，header 同形狀），不解析說明文字。
  function getSpellRowHeader(row) {
    const catalog = getSpellCatalog();
    try {
      return catalog?.getSpellHeader?.(row.spellId) || {};
    } catch (_) {
      return {};
    }
  }

  const PDF_CAST_TIME_LABELS = Object.freeze({ action: '動作', 'bonus-action': '附贈', reaction: '反應' });

  // 角色紙的施法時間欄：多種施法時間以「或」連接，附贈／反應用簡稱，不列儀式與觸發條件。
  function formatPdfCastTimes(castingTimes) {
    return castingTimes.map(time => (typeof time === 'string' ? PDF_CAST_TIME_LABELS[time]
      : time.minutes ? `${time.minutes}分鐘` : `${time.hours}小時`)).join('或');
  }


  // Non-spell display fallback for legacy feat class labels only; never use for spell identity.
  function extractChineseDisplayLabel(value) {
    const text = normalizeText(value);
    const englishIndex = text.search(/[A-Za-z]/);
    return englishIndex === -1 ? text : text.slice(0, englishIndex).trim();
  }

  // 自創法術的施法時間文字（可為玩家自訂）轉成角色紙的簡短寫法。
  function convertCastTimeText(raw) {
    const text = normalizeText(raw);
    // Trigger conditions belong in the spell description and can overflow the
    // character sheet's compact casting-time field. Keep the full Chinese
    // action name while omitting the clause that follows it.
    return text
      .replace(/\s*或儀式\s*$/u, '')
      .replace(/^((?:附贈|反應)動作)\s*[,，].*$/, '$1')
      .replaceAll('附贈動作', '附贈')
      .replaceAll('反應動作', '反應');
  }

  function convertSpellSchoolForNote(raw) {
    const school = normalizeText(raw);
    return school ? `學派:${school}` : '';
  }

  function convertDurationForNote(raw) {
    const text = normalizeText(raw);
    if (!text || text === '立即') return '';
    const duration = text
      .replace(/專注\s*[,，、;；:：]?\s*/gu, '')
      .replace(/\s+/gu, '')
      .trim();
    return duration ? `持續:${duration}` : '';
  }

  // 法術列備註欄最後的免費施放標示（接在學派、持續時間之後），讀角色法術清單已算好的 castMode／freeUses／freeUsesRecover（spell-sources.js），
  // 不另推規則：隨意施放寫「隨意」（升環才耗法術位的寫「隨意(升環耗位)」），有免費次數寫「免費N/長休」或「免費N/短休」。
  function getSpellFreeUseLabel(entry, state) {
    const castMode = String(entry?.castMode || '');
    if (castMode === 'at-will') return '隨意';
    if (castMode === 'at-will-or-slot') return '隨意(升環耗位)';
    if (castMode === 'at-will-with-slots') return '隨意(可耗位)';
    if ((castMode === 'resource' || castMode === 'resource-or-slot') && Number.isInteger(entry.resourceCost)) {
      return `資源×${entry.resourceCost}${castMode === 'resource-or-slot' ? '(可耗位)' : ''}`;
    }
    const count = entry?.freeUses === 'proficiency'
      ? getProficiencyBonusNumberByLevel(state ? getPdfTotalLevelText(state) : undefined)
      : Number(entry?.freeUses);
    if (!Number.isInteger(count) || count < 1) return '';
    return `免費${count}/${entry.freeUsesRecover === 'short' ? '短休' : '長休'}`;
  }

  // 舊資料的額外法術（__spellManagement.legacyCustomSpellIds，不占名額）：內容庫找得到的才列，排在同環最後。
  function buildLegacyCustomSpellRows(state, offset) {
    const ids = state.__spellManagement?.legacyCustomSpellIds;
    if (!Array.isArray(ids)) return [];
    return ids.flatMap((spellId, index) => {
      const spell = typeof spellId === 'string' && /^custom-spell-/.test(spellId) ? getCanonicalSpell(spellId) : null;
      return spell ? [{ idx: offset + index, level: spell.level, classKey: '', spellId }] : [];
    });
  }

  function buildSpellRows(state) {
    if (state.__spellManagement?.version === 2 && Array.isArray(state.__spellManagement.entries)) {
      return state.__spellManagement.entries.flatMap((entry, idx) => {
        const spellId = resolveStateSpellId(entry.spellId);
        const spell = getCanonicalSpell(spellId);
        if (!spell) return [];
        if (typeof globalScope.SpellManagement?.isEntryAvailable === 'function'
          && !globalScope.SpellManagement.isEntryAvailable(entry, { state })) return [];
        const classKey = entry.spellClass || (!entry.spellSource && !state.__spellManagement.manual ? state.class || '' : '');
        // 書之魔契與職業能力給予的法術沿用該職業的施法列。來源另有指定時優先使用指定屬性，
        // 即使與主欄相同（getEntryCastNumbers 回傳 null），也不能再改用兼職數值。
        const classCast = !entry.castAbility && !state.__spellManagement.manual && (!entry.spellSource ||
          (globalScope.TabletopSpells?.logic?.isClassSpell?.(entry) ?? ['class', 'subclass'].includes(entry.spellSource)));
        const list = entry.spellSource === 'magic-initiate' && MAGIC_INITIATE_CLASS_LABELS[classKey];
        const sourceLabel = list ? `魔法學徒（${list}）` : entry.sourceLabel;
        return [{ idx, level: spell.level, classKey, classCast, spellId, sourceLabel, racial: entry.spellSource === 'race',
          castAbility: entry.castAbility || '', freeLabel: getSpellFreeUseLabel(entry, state) }];
      }).concat(buildLegacyCustomSpellRows(state, state.__spellManagement.entries.length))
        .sort((a, b) => a.level - b.level || a.idx - b.idx);
    }
    // Legacy saved characters remain readable by the standalone PDF mapper.
    const rows = [];
    const areaConfig = [
      { area: 'cantrips-area', level: 0 },
      { area: 'level1spells-area', level: 1 },
      { area: 'level2spells-area', level: 2 },
      { area: 'level3spells-area', level: 3 },
      { area: 'level4spells-area', level: 4 }
    ];

    areaConfig.forEach(({ area, level }) => {
      const classRegex = new RegExp(`^${area}-class-(\\d+)$`);
      Object.keys(state)
        .map((key) => {
          const matched = key.match(classRegex);
          if (!matched) return null;
          const idx = matched[1];
          const classKey = state[key];
          const spellId = resolveStateSpellId(state[`${area}-spell-${idx}`]);
          const spell = getCanonicalSpell(spellId);
          if (!classKey || !spell || spell.level !== level) return null;
          return { idx: Number.parseInt(idx, 10), level, classKey, spellId };
        })
        .filter(Boolean)
        .sort((a, b) => a.idx - b.idx)
        .forEach((item) => rows.push(item));
    });

    return rows;
  }

  const DAMAGE_CANTRIP_EXPORT_MAP = Object.freeze({
    'fire-bolt': Object.freeze({ name: '火焰箭', mode: 'attack', dmg: '1d10 火焰', dmg5: '2d10 火焰', dmg11: '3d10 火焰', dmg17: '4d10 火焰', note: '120呎' }),
    'true-strike': Object.freeze({ name: '真擊術', mode: 'attack', dmg: '武器骰', dmg5: '武骰+1d6', dmg11: '武骰+2d6', dmg17: '武骰+3d6', note: '傷害可改光耀', usesSpellAdjustment: true }),
    'ray-of-frost': Object.freeze({ name: '冷凍射線', mode: 'attack', dmg: '1d8 冷凍', dmg5: '2d8 冷凍', dmg11: '3d8 冷凍', dmg17: '4d8 冷凍', note: '60呎' }),
    'poison-spray': Object.freeze({ name: '毒霧噴射', mode: 'attack', dmg: '1d12 毒素', dmg5: '2d12 毒素', dmg11: '3d12 毒素', dmg17: '4d12 毒素', note: '30呎' }),
    'starry-wisp': Object.freeze({ name: '流光閃靈', mode: 'attack', dmg: '1d8 光耀', dmg5: '2d8 光耀', dmg11: '3d8 光耀', dmg17: '4d8 光耀', note: '60呎/發微光消隱形' }),
    'chill-touch': Object.freeze({ name: '幽冥之觸', mode: 'attack', dmg: '1d10 黯蝕', dmg5: '2d10 黯蝕', dmg11: '3d10 黯蝕', dmg17: '4d10 黯蝕', note: '觸及/不能回復HP' }),
    'sorcerous-burst': Object.freeze({ name: '術法衝擊', mode: 'attack', dmg: '1d8自選', dmg5: '2d8自選', dmg11: '3d8自選', dmg17: '4d8自選', note: '120呎/傷害出8可再次擲骰' }),
    'vicious-mockery': Object.freeze({ name: '惡言相加', mode: 'save', dmg: '1d6 精神', dmg5: '2d6 精神', dmg11: '3d6 精神', dmg17: '4d6 精神', note: '60呎/感知豁免/攻擊劣勢' }),
    'sacred-flame': Object.freeze({ name: '聖火術', mode: 'save', dmg: '1d8 光耀', dmg5: '2d8 光耀', dmg11: '3d8 光耀', dmg17: '4d8 光耀', note: '60呎/敏捷豁免' }),
    'shocking-grasp': Object.freeze({ name: '電爪', mode: 'attack', dmg: '1d8 閃電', dmg5: '2d8 閃電', dmg11: '3d8 閃電', dmg17: '4d8 閃電', note: '觸及/不能藉機' }),
    'acid-splash': Object.freeze({ name: '酸液飛濺', mode: 'save', dmg: '1d6 強酸', dmg5: '2d6 強酸', dmg11: '3d6 強酸', dmg17: '4d6 強酸', note: '60呎/敏捷豁免' }),
    get shillelagh() {
      const catalog = getSpellCatalog();
      const { name, weaponDamage } = catalog.getPersistentEffect('shillelagh');
      const { castingTimes, duration } = catalog.getSpellHeader('shillelagh');
      const types = new Set([weaponDamage.damageType, ...Object.values(weaponDamage.originalTypes)]);
      const typeLabel = [...types].map(type => catalog.damageTypeLabels[type]).join('or');
      return {
        name, mode: 'attack', usesSpellAdjustment: true, dmg: `${weaponDamage.formula} 自選`,
        ...Object.fromEntries(weaponDamage.upgrades.map(({ level, die }) => [`dmg${level}`, `${die} 自選`])),
        note: [typeLabel, formatPdfCastTimes(castingTimes), duration.replace('分鐘', '分')].join('/')
      };
    },
    'produce-flame': Object.freeze({ name: '燃火術', mode: 'attack', dmg: '1d8 火焰', dmg5: '2d8 火焰', dmg11: '3d8 火焰', dmg17: '4d8 火焰', note: '60呎/附贈/可照明' }),
    'eldritch-blast': Object.freeze({ name: '魔能爆', mode: 'attack', dmg: '1d10 力場', note: '120呎', note5: '120呎/2束分別攻擊', note11: '120呎/3束分別攻擊', note17: '120呎/4束分別攻擊' })
  });

  // 只用這筆戲法所屬職業的等級與勾選。從牧師法表選來的聖火術也可能是聖騎士法術。
  function shouldApplyPotentSpellcasting(row, state, custom) {
    const owner = getPdfClassState(state, row.classKey);
    return owner && shouldApplyClassPotentSpellcasting(row.spellId, owner, custom);
  }

  function shouldApplyClassPotentSpellcasting(spellId, state, custom) {
    const level = getSelectedLevelNumber(state.level);
    if (level === null || level < 7) return false;
    if (
      state.class === 'cleric'
      && state['cleric-blessed-strikes-potent-spellcasting'] === true
    ) {
      return custom || spellId === 'sacred-flame';
    }
    if (
      state.class === 'druid'
      && state['druid-elemental-fury-potent-spellcasting'] === true
    ) {
      return custom || ['poison-spray', 'produce-flame', 'starry-wisp'].includes(spellId);
    }
    return false;
  }

  // 勾選中而且生效的苦痛魔爆（eldritch-invocation-<序號>-<次數>）與它套用的戲法（同 ID 加 -cantrip）。
  // 兼職（C7）：讀契術師那一筆（祈喚的勾選與契術師等級）；單職業照舊讀 state。
  function getAgonizingBlastCantripIds(sourceState) {
    const state = getPdfClassStates(sourceState).length > 1 ? getPdfClassState(sourceState, 'warlock') : sourceState;
    if (!state) return new Set();
    const isEffective = getPdfInvocationEffectiveness(state);
    // 魔能長槍與斥力魔爆也用同一種欄位指定戲法，但不加傷害。
    const agonizing = (getClassRules('warlock')?.appendix || []).find((item) => item.kind === 'invocations')?.parts
      .findIndex((part) => part.id === 'warlock-agonizing-blast');
    return new Set(Object.keys(state).flatMap((key) => {
      const matched = key.match(/^(eldritch-invocation-(\d+)-\d+)-cantrip$/);
      const spellId = matched && Number(matched[2]) === agonizing && state[matched[1]] && isEffective(agonizing) ? normalizeText(state[key]) : '';
      return spellId ? [spellId] : [];
    }));
  }

  // 一次法術攻擊或豁免的傷害骰才可忠實放進單列，其餘留在法術欄。
  function getCustomDamageCantripConfig(row, state) {
    const spell = globalScope.UserContent?.getSpellRecord?.(row.spellId);
    if (spell?.level !== 0 || spell.resolution?.length !== 1 || row.castAbility) return null;
    const characterLevel = getSelectedLevelNumber(getPdfTotalLevelText(state)) || 1;
    const steps = globalScope.TabletopResolution?.resolveSpellSteps(spell.resolution, { spellLevel: 0, characterLevel, effectiveLevel: 0 });
    if (steps?.length !== 1) return null;
    const { effect, check, onSuccess, label, detail } = steps[0];
    if (effect?.kind !== 'damage' || !effect.formula || effect.add || effect.target === 'self'
      || effect.text || effect.min !== undefined || label || detail) return null;
    const mode = check?.kind || 'direct';
    if (mode === 'attack' && (check.attack !== 'spell' || check.bonus !== undefined
      || (check.ability && check.ability !== 'spellcasting' && check.ability !== 'current'))) return null;
    if (mode === 'target-save' && (check.dc?.source !== 'spell' || check.abilities.length !== 1)) return null;
    if (!['attack', 'target-save'].includes(mode)) return null;
    const catalog = getSpellCatalog();
    const type = catalog.damageTypeLabels?.[effect.damageType] || effect.damageType;
    const ability = mode === 'target-save' ? globalScope.CharacterAbilityLabels?.[check.abilities[0]] : '';
    if (mode === 'target-save' && !ability) return null;
    return { name: spell.nameZh, mode: mode === 'target-save' ? 'save' : mode, custom: true, damageType: effect.damageType,
      dmg: [effect.formula.replace(/\s+/g, '').replace(/−/g, '-').toLowerCase(), type].filter(Boolean).join(' '),
      note: [catalog.getSpellHeader(row.spellId)?.range, ability && `${ability}豁免`, onSuccess === 'half' && '成功減半'].filter(Boolean).join('/') };
  }

  function getOnceDamageNotes(config, row, state) {
    const classes = getPdfClassEntries(state);
    const types = config.custom ? [config.damageType] : getSpellCatalog()?.getCastDamageTypes?.(row.spellId) || [];
    const bonuses = globalScope.TabletopSpells?.logic?.getOnceDamageModifiers?.({
      spellId: row.spellId, spellClass: row.classKey
    }, types, {
      elementalType: globalScope.getCharacterClassOptionValue?.('sorcerer', 'sorcerer-elemental-affinity-damage-type', state),
      hasFeature(id, feature) {
        const entry = classes.find(item => item.classId === id);
        return entry && globalScope.hasClassFeature?.(id, feature, entry.level, entry.subclassId);
      },
      modifier: ability => getAbilityModifierNumber(state[ability])
    }) || [];
    return bonuses.filter(bonus => bonus.value).map(bonus => {
      // 單一類型已列在傷害欄。術法衝擊等自選類型才要在備註特別指明。
      const type = bonus.damageType && types.length > 1 ? globalScope.getDamageTypeLabel(bonus.damageType) : '';
      return `${bonus.label}一次${type}傷害${formatFormulaModifier(bonus.value)}`;
    });
  }

  function getDamageCantripExportValues(config, row, state, caster) {
    const { spellId } = row;
    // 戲法升級看總等級（兼職 C7；單職業照舊是等級欄）。
    const level = getSelectedLevelNumber(getPdfTotalLevelText(state));
    // 戲法升級：5、11、17 級起改用 dmg5／dmg11／dmg17 與 note5／note11／note17（取已達到的最高一級）。
    const pickTier = (prefix) => [17, 11, 5].map(tier => level !== null && level >= tier ? config[`${prefix}${tier}`] : null).find(Boolean);
    const baseDamage = pickTier('dmg') || config.dmg;
    let damage = baseDamage;

    if (config.usesSpellAdjustment) {
      const rawAdjustment = normalizeText(caster ? caster.modifier : state['spell-adjustment']).replace(/\s+/g, '');
      const adjustment = /^[+-]?\d+$/.test(rawAdjustment)
        ? formatSkillModifierForPdf(rawAdjustment)
        : '';
      if (adjustment) {
        damage = baseDamage.replace(/^(武器骰|武骰|\d+d\d+)/, `$1${adjustment}`);
      }
    }

    if (shouldApplyPotentSpellcasting(row, state, config.custom)) {
      const wisdomModifier = getAbilityModifierNumber(state.wis);
      if (Number.isFinite(wisdomModifier)) {
        damage = damage.replace(/^(\d+d\d+)/, `$1${formatFormulaModifier(wisdomModifier)}`);
      }
    }

    // 條件同跑團施法：只加在契術師來源的戲法上；同一戲法另有其他職業來源的列不加。
    if (row.classKey === 'warlock' && getAgonizingBlastCantripIds(state).has(spellId)) {
      const charismaModifier = getAbilityModifierNumber(state.cha);
      if (Number.isFinite(charismaModifier) && charismaModifier !== 0) {
        damage = damage.replace(/^(\d+d\d+)/, `$1${formatFormulaModifier(charismaModifier)}`);
      }
    }

    return {
      damage,
      note: [pickTier('note') || config.note, ...getOnceDamageNotes(config, row, state)].filter(Boolean).join('/')
    };
  }

function isWeaponRowEmpty(payload, slot) {
  const weaponName = normalizeText(payload[`attack-weap-name-${slot}`]);
  const otherValues = [
    payload[`toHit${slot}`],
    payload[`dmg_type_${slot}`],
    payload[`wp-note-${slot}`]
  ];
  const otherFieldsAreEmpty = otherValues.every((value) => !normalizeText(value));

  // A two-handed main weapon leaves a disabled placeholder in the off-hand
  // name field. When the rest of row 2 is blank, let a damage cantrip replace
  // that placeholder just as it would replace a fully empty row.
  if (
    slot === 2
    && /^[（(]\s*雙手[佔占]用\s*[）)]$/u.test(weaponName)
    && otherFieldsAreEmpty
  ) {
    return true;
  }

  return !weaponName && otherFieldsAreEmpty;
}

  // 橫式續頁以個別來源為單位，避免一個戲法有兩種施法方式時，誤刪另一列。
  function getLandscapeSpellSource(row) {
    const label = normalizeText(row.sourceLabel).replace(/^來源[：:]\s*/u, '');
    return (label && label !== '職業' ? label : getClassLabel(row.classKey)) || (row.racial ? '種族' : '自選');
  }

  // 回傳實際寫進第一頁武器列的戲法，第二頁法術欄據此略過；列不下的戲法不在其中。
  function fillDamageCantripsToWeaponRows(payload, spellRows, state, maxSlots, castingRows = [], separateSources = false) {
    const placed = new Set();
    const cantripRows = spellRows.filter((row) => row.level === 0);
    if (!cantripRows.length) return placed;

    const attackBonus = normalizeText(state['spell-attack-bonus']);
    const saveDc = normalizeText(state['spell-save-dc']);
    let slot = 3;

    if (isWeaponRowEmpty(payload, 1)) {
      slot = 1;
    } else if (isWeaponRowEmpty(payload, 2)) {
      slot = 2;
    }

    for (const row of cantripRows) {
      if (slot > maxSlots) break;
      const config = DAMAGE_CANTRIP_EXPORT_MAP[row.spellId] || getCustomDamageCantripConfig(row, state);
      if (!config) continue;
      const caster = row.caster || (row.racial ? castingRows.find(entry => entry.racial)
        : (config.custom || row.classCast) && castingRows.find(entry => entry.classId === row.classKey));
      // 缺少血統數值時只列在法術欄，避免在武器欄誤用主列命中與 DC。
      if (row.racial && !caster) {
        const primary = state['spellcasting-ability'];
        const choices = globalScope.getRaceRules?.(state.race)?.castAbilityChoices;
        if (choices && (!choices.includes(primary) || (row.castAbility && row.castAbility !== primary))) continue;
      }
      if (config.custom && row.classKey && row.classKey !== state.class && !caster) continue;
      const exportValues = getDamageCantripExportValues(config, row, state, caster);

      payload[`attack-weap-name-${slot}`] = config.name;
      const rowSaveDc = caster ? normalizeText(caster.saveDc) : saveDc;
      payload[`toHit${slot}`] = config.mode === 'save'
        ? (rowSaveDc ? `DC${rowSaveDc}` : 'DC')
        : caster ? normalizeText(caster.attack) : attackBonus;
      payload[`dmg_type_${slot}`] = exportValues.damage;
      payload[`wp-note-${slot}`] = exportValues.note;
      if (separateSources) {
        payload[`wp-note-${slot}`] = [getLandscapeSpellSource(row), exportValues.note, row.freeLabel].filter(Boolean).join(' | ');
      }
      placed.add(separateSources ? row : row.spellId);
      slot += 1;

      while (slot <= 2 && !isWeaponRowEmpty(payload, slot)) {
        slot += 1;
      }

      if (slot === 2 && !isWeaponRowEmpty(payload, 2)) {
        slot = 3;
      }
    }
    return placed;
  }

  // 角色紙的法術位欄位是 spell-level-1～spell-level-9（直式角色卡另由 lvl-1～lvl-9 複製），數量來自 getSpellSlotCounts()。
  const PDF_SPELL_SLOT_LEVELS = 9;
  // subclassId：子職讓職業施法（成為施法者，B2）時照子職算；會施法的職業結果和不帶子職相同。
  function parseSpellSlotsFromClassFeature(classKey, level, subclassId = '') {
    const getSlotCounts = globalScope.getSpellSlotCounts;
    const counts = typeof getSlotCounts === 'function' ? getSlotCounts({ classId: classKey, level: Number(level), subclassId }) : [];
    return Array.from({ length: PDF_SPELL_SLOT_LEVELS }, (_, index) => Number(counts[index]) > 0 ? String(counts[index]) : '');
  }

  // 武器熟練項與護甲訓練：職業內容檔的純文字（換行改為「,」）。
  function getClassProfileText(classKey, field) {
    return normalizeText(getClassRules(classKey)?.profile?.[field] || '');
  }

  function getLanguageLabelByValue(value) {
    if (!value) return '';
    const lookup = getLanguageOptions();
    const found = lookup.find((item) => item.value === value);
    return found?.label || '';
  }

  // Class features that grant languages, by feature id: the ranger's two
  // languages follow Deft Explorer; Thieves' Cant joins the rogue's extra language.
  const CLASS_LANGUAGE_FEATURE_IDS = Object.freeze({
    ranger: 'ranger-deft-explorer',
    rogue: 'rogue-thieves-cant'
  });

  // The feature and its class-feature line, built the same way as getClassFeatureHeadings().
  function getClassLanguageFeature(classKey) {
    const feature = getClassFeatureRules(classKey).find((item) => item.id === CLASS_LANGUAGE_FEATURE_IDS[classKey]);
    return feature ? { feature, heading: getClassFeatureHeading(feature, classKey) } : null;
  }

  // 固定語言直接讀職業給予（例如德魯伊語），避開與兼職的自選語言共用欄位。
  function getClassLanguageLabels(classKey, state) {
    const level = getSelectedLevelNumber(state.level) || 1;
    return getClassFeatureRules(classKey, state).filter(feature => feature.level <= level).flatMap(feature => [
      ...(feature.grants?.languages || []).map(language => language.id),
      ...(feature.picks || []).filter(pick => pick.kind === 'language').flatMap(pick => pick.fields.map(id => state[id]))
    ]).map(getLanguageLabelByValue).filter(Boolean);
  }

  function insertClassLanguageLines(classFeatureLines, classKey, state) {
    const lines = [...classFeatureLines];
    const granted = getClassLanguageFeature(classKey);
    const headingIndex = granted ? lines.indexOf(granted.heading) : -1;
    if (headingIndex < 0) return lines;

    if (classKey === 'rogue') {
      // Thieves' Cant and the extra language share one line without a level.
      lines[headingIndex] = [granted.feature.name, getLanguageLabelByValue(state['language-extra-2'])]
        .filter(Boolean)
        .join('、');
      return lines;
    }

    const languageText = [state['language-extra-1'], state['language-extra-2']]
      .map(getLanguageLabelByValue)
      .filter(Boolean)
      .join('、');
    if (languageText) lines.splice(headingIndex + 1, 0, languageText);
    return lines;
  }

  const STARTING_FEAT_SOURCE = /^derived-feat-(?:background|human-origin|user-race-[a-z0-9]{8}-origin)$/;

  function getSelectedFeatEntries(state, numericLevels = false) {
    const entries = Object.keys(state)
      // Match source rows only, excluding feat-choice mirrors and Magic Initiate subfields.
      .filter((key) => /^feat-\d+$/.test(key) || STARTING_FEAT_SOURCE.test(key) || /^derived-feat-(?:fighting-style-[a-z]+(?:-\d+)?|[a-z]+-level-\d+|lessons-\d+)$/.test(key))
      .sort((a, b) => {
        const aDerived = a.startsWith('derived-feat-') ? 0 : 1;
        const bDerived = b.startsWith('derived-feat-') ? 0 : 1;
        if (aDerived !== bDerived) return aDerived - bDerived;
        if (!aDerived) return a.localeCompare(b, 'zh-Hant', numericLevels ? { numeric: true } : undefined);
        return Number.parseInt(a.split('-')[1], 10) - Number.parseInt(b.split('-')[1], 10);
      })
      .map((key) => ({
        key,
        name: normalizeText(state[key])
      }));
    // 自創職業只在能力或選項的 picks 記專長。取匯出當下仍有的專長格，沿用來源列鍵讀取魔法學徒的法表。
    const picks = state.__userContentPicks;
    if (picks && state['manual-feat-management'] !== true) {
      for (const { classId, level } of globalScope.getCharacterClassEntries?.(state, { blank: 0 }) || []) {
        for (const { key, type } of globalScope.UserContent?.getClassFeatSlots?.(classId, level, picks) || []) {
          const name = normalizeText(globalScope.UserContent.getClassFeatSelection(key, picks));
          // 刪除作品或修改格子類別時，存檔仍保留舊選擇。
          const rule = globalScope.getFeatRules?.(name);
          if (rule && [].concat(type).includes(rule.type)) entries.push({ key: `derived-feat-${key}`, name });
        }
      }
    }
    return entries.filter((entry) => entry.name);
  }

  function getMagicInitiateFeatLines(state, featKey) {
    if (usesManualSpells(state)) return [getFeatPdfTitle({ name: '魔法學徒' })];
    const classValue = normalizeText(state[`${featKey}-magic-initiate-class`]);
    // 還沒選法表時，列出內容檔的 PDF 行（選擇方式的提示）；所選法術另列在法術欄。
    if (!classValue) return getFeatPdfLines('魔法學徒');

    const classLabel = MAGIC_INITIATE_CLASS_LABELS[classValue] || extractChineseDisplayLabel(classValue);
    return [getFeatPdfTitle({ name: '魔法學徒' }), `${classLabel}表2戲1環`];
  }

  function getOfficialSheetName(names, key, options) {
    return isOfficialSheet(options) && Object.hasOwn(names, key) ? names[key] : '';
  }

  // PDF 專長欄的各行：專長內容檔的 pdf（featText.pdf，第一行是標題）；不認得的專長只列名稱。
  function getFeatPdfLines(featName, options = {}) {
    const lines = [...(globalScope.getFeatText?.(featName)?.pdf || [normalizeText(featName)])];
    const rule = globalScope.getFeatRules?.(featName);
    if (rule?.type === 'epic' && rule.source !== 'user') {
      lines[0] = lines[0].replace(/[（(]傳奇恩惠[）)]$/u, '');
    }
    const officialName = getOfficialSheetName(OFFICIAL_SHEET_FEAT_NAMES, featName, options);
    if (officialName && lines[0].startsWith(featName)) {
      lines[0] = `${officialName}${lines[0].slice(featName.length)}`;
    }
    return lines;
  }

  function getFeatPdfLineGroup(state, entry, options) {
    if (entry.name === '魔法學徒') {
      return getMagicInitiateFeatLines(state, entry.key);
    }
    const lines = getFeatPdfLines(entry.name, options);
    // 專長次數沿用角色卡的總等級（留白時視為 1 級）與魔法物品加值。只展開效果，保留玩家自訂的名稱。
    const width = getPdfTextSpecs(options).feats1.maxUnitsPerLine;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].replace(/\{proficiency\}/gu, () =>
        getPdfProficiencyValueByLevel(globalScope.getCharacterTotalLevel(state, { withoutClass: true })));
      // 窄欄換行時將句尾括註整段移到下一行，避免把數字從中間拆開。
      const note = countDisplayUnits(line) > width && line.match(/^(.+?)([（(][^（）()]+[）)])$/u);
      lines[i] = note && countDisplayUnits(note[1]) <= width && countDisplayUnits(note[2]) <= width
        ? `${note[1]}\n${note[2]}` : line;
    }
    // 與挑選夥伴的清單共用查詢，找不到資料時不印。
    if (entry.name === '異獸之友') {
      const companion = state.beastCompanion && globalScope.BestiaryCatalog?.getRowForTabletop?.(state.beastCompanion);
      if (companion && (!companion.summon || companion.user)) lines.push(`夥伴:${companion.name}`);
    }
    return lines;
  }

  // The title-only fallback must omit Magic Initiate's chosen spell list.
  function getFeatPdfTitle(entry, options) {
    return getFeatPdfLines(entry.name, options)[0];
  }

  function buildFeatPdfText(state, entries, startingFeats, options) {
    const featSpec = getPdfTextSpecs(options).feats1;
    // 圓框已列出名稱，依同一順序保留第一行標題之後的效果。其他來源即使同名也各自列出。
    const effects = startingFeats.flatMap((entry) => getFeatPdfLineGroup(state, entry, options).slice(1));
    const otherFeats = entries.filter((entry) => !startingFeats.includes(entry));
    const detailedLines = effects.concat(otherFeats.flatMap((entry) => getFeatPdfLineGroup(state, entry, options)));
    const detailedResult = wrapTextForPdfWithOverflow(
      detailedLines.join('\n'), featSpec
    );
    if (!detailedResult.truncated) {
      return { text: detailedResult.text, overflowTitles: [] };
    }

    // 空間不足時只縮減其他專長，起始專長的效果仍排在最前面。
    const titles = otherFeats.map((entry) => getFeatPdfTitle(entry, options));
    const titleResult = wrapTextForPdfWithOverflow([...effects, ...titles].join('\n'), featSpec);
    if (!titleResult.truncated) {
      return { text: titleResult.text, overflowTitles: [] };
    }

    // Count actual wrapped PDF lines, keeping each title intact and reserving
    // the final line for the existing overflow notice.
    const shownLines = wrapTextForPdf(effects.join('\n'), featSpec).split('\n').filter(Boolean);
    const maxContentLines = featSpec.maxLines - 1;
    let shownCount = 0;
    for (const title of titles) {
      const titleLines = wrapTextForPdf(title, {
        ...featSpec,
        maxLines: Number.MAX_SAFE_INTEGER
      }).split('\n');
      if (shownLines.length + titleLines.length > maxContentLines) break;
      shownLines.push(...titleLines);
      shownCount++;
    }
    return {
      text: [...shownLines, '另有專長未列出'].join('\n'),
      overflowTitles: titles.slice(shownCount)
    };
  }

  function getSelectedMetamagicNames(state) {
    return METAMAGIC_OPTION_NAMES
      .map((name, index) => ({ name, checked: Boolean(state[`metamagic-option-${index + 1}`]) }))
      .filter((item) => item.checked)
      .map((item) => item.name)
      // 自訂超魔法（4d）：生效的照勾選先後接在內建後面，名稱照原文（不加「自訂」）。
      .concat(globalScope.UserContent?.getActiveClassOptionNames?.('metamagic') || []);
  }

  // 魔能祈喚的名稱與順序讀契術師內容檔的附錄（kind: invocations）；勾選框 eldritch-invocation-<小節序號>-<第幾次>
  // 依小節順序編號（class-features-ui.js），可重複的祈喚沒有固定次數，數存檔裡勾了幾格。
  // 內建祈喚是否生效（同角色卡 class-features-ui.js 的先決條件，規劃 21.21）：勾著、等級夠、先決祈喚（requires）也生效。
  // 回傳 (序號) => boolean；先決條件不符的勾選保留在存檔，但 PDF 不印。
  function getPdfInvocationEffectiveness(state) {
    const parts = (getClassRules('warlock')?.appendix || []).find((item) => item.kind === 'invocations')?.parts || [];
    const level = getSelectedLevelNumber(state?.level) || 0;
    const isChecked = (index) => Object.keys(state).some((key) => new RegExp(`^eldritch-invocation-${index}-\\d+$`).test(key) && Boolean(state[key]));
    const isEffective = (index, depth = 0) => {
      const part = parts[index];
      if (!part || !isChecked(index) || level < (part.level || 1)) return false;
      if (!part.requires) return true;
      return depth < 4 && isEffective(parts.findIndex((other) => other.id === part.requires), depth + 1);
    };
    return isEffective;
  }

  function getSelectedEldritchInvocationNames(state) {
    const appendix = (getClassRules('warlock')?.appendix || []).find((item) => item.kind === 'invocations');
    const isEffective = getPdfInvocationEffectiveness(state);
    const picks = [];
    (appendix?.parts || []).forEach((part, index) => {
      if (!isEffective(index)) return;
      const slotPattern = new RegExp(`^eldritch-invocation-${index}-\\d+$`);
      const count = Object.keys(state).filter((key) => slotPattern.test(key) && Boolean(state[key])).length;
      if (count) picks.push(count > 1 ? `${part.name}×${count}` : part.name);
    });
    // 自訂魔能祈喚（4d）：生效的照勾選先後接在內建後面，名稱照原文。
    return picks.concat(globalScope.UserContent?.getActiveClassOptionNames?.('invocations') || []);
  }

  // 橫式詳頁直接讀內容庫，不用首頁已經截短、合併或換行的欄位。
  function pdfDetailLines(...lines) {
    return lines.flat().filter(Boolean).join('\n').split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n');
  }

  function pdfResourceLines(owner, resources, description = '') {
    return (owner?.resources || [owner?.resource]).flatMap(rule => {
      const pool = resources.get(rule?.key);
      if (!pool?.maximum || pool.counter || Number.isInteger(pool.recovery?.longRest)) return [];
      // 跑團文字已有特殊恢復方式，只補上短休時可用的實際額度。
      if (pool.restChoice?.budget) {
        const amount = pool.restChoice.budget;
        return [pool.restChoice.effect === 'points' ? `短休最多恢復 ${amount} 點` : `短休恢復法術位的環階總和上限：${amount}`];
      }
      if (rule.note && description) return [];
      const unit = pool.kind === 'points' ? '點' : '次';
      const count = `${pool.maximum} ${unit}`;
      if (description.includes(`使用次數：${count}`) || description.includes(`目前上限 ${count}`)) return [];
      const recovery = pool.recoveryNote || (rule.kind === 'checkboxes' ? '長休後恢復。' : '');
      return [`${pool.label} ${count}${recovery ? `，${recovery}` : ''}`];
    });
  }

  // 跑團摘要可能只保留表名，或只列出部分等級。法術與取得等級一律讀職業內容檔。
  function pdfGrantedSpellLines(feature, classLevel) {
    if (!feature?.spells?.some(spell => spell.level)) return null;
    const granted = new Map();
    for (const spell of feature.spells) {
      const level = spell.level ?? feature.level;
      if (level > classLevel) continue;
      const name = getCanonicalSpell(spell.id)?.nameZh;
      if (!name) continue;
      if (!granted.has(level)) granted.set(level, []);
      granted.get(level).push(name);
    }
    return [...granted].sort(([a], [b]) => a - b)
      .map(([level, names]) => `${level} 級：${names.join('、')}。`).join('\n');
  }

  // 跑團文字由 tools/class-content/render.js 產生。用匯出當下的職業等級、
  // 有效屬性、總等級熟練加值與該職業的 DC 代入，避免沿用畫面上的另一個角色。
  function pdfClassDescription(html, state, context, feature) {
    const spells = pdfGrantedSpellLines(feature, context.level);
    if (!html || !globalScope.document?.createElement) return spells || '';
    const template = document.createElement('template');
    template.innerHTML = html;
    const block = template.content;
    if (block.querySelector('[data-user-text]')) {
      return globalScope.ActionPanel?.getClassDescription(state.class, feature.id) || '';
    }
    block.querySelectorAll('table, input, button, select, label, [hidden], .is-hidden, script, style').forEach(node => node.remove());
    // 跑團版的選項依 feature.options 排列。一般卡片只有效果，休息可換的卡片已帶名稱。
    if (feature?.options) {
      const list = [...block.children].filter(node => node.matches('.druid-mission-options, ul.class-rule-list')).at(-1);
      if (list?.children.length === feature.options.length) {
        [...list.children].forEach((node, index) => {
          const option = feature.options[index];
          if (!state[option.id]) node.remove();
          else if (!node.textContent.startsWith(option.name)) {
            const label = option.grants?.cantrips?.label || option.name;
            (node.querySelector('.druid-mission-option__heading') || node).prepend(label);
          }
        });
        if (!list.children.length) list.textContent = `尚未選擇（${feature.options.map(option => option.name).join('、')}）`;
        const prompt = list.previousElementSibling;
        if (prompt?.matches('p')) {
          prompt.textContent = prompt.textContent.replace(/^(?:從下列.+中選擇|選擇並獲得下列|選擇下列) 1 項[：，。]/u, '');
        }
      }
    }
    // 替換等級清單或表名，保留同一能力中其餘的選項與說明。
    if (spells !== null) {
      const target = [...block.querySelectorAll('ul.class-rule-list')].find(node => /^\s*\d+\s*級(?:[：:]|\s)/u.test(node.textContent))
        || [...block.querySelectorAll('p')].find(node => node.textContent.trim() === feature.name);
      if (target) target.replaceWith('\n', spells, '\n');
      else if (spells) block.append('\n', spells);
    }
    block.querySelectorAll('[data-tabletop-value]').forEach(node => {
      const value = globalScope.getClassValueText?.(state.class, node.dataset.tabletopValue, context);
      if (value != null && String(value).trim()) node.textContent = value;
    });
    block.querySelectorAll('p, li, h4, h5, summary, br, .druid-mission-option__heading').forEach(node => node.after('\n'));
    const lines = block.textContent
      .replace(/完整內容請見「[^」]+」頁籤的「[^」]+」。/gu, '')
      .replace(/選擇下表的/gu, '選擇').replace(/依下表生成/gu, '生成')
      .replace(/按「[^」]+」查看法術並確認施放，不會改動準備清單。|按「[^」]+」並確認後，|可在資源區查看剩餘次數，/gu, '')
      .split('\n').map(line => line.trim()).filter(line => line && !/^(?:建議選擇：|例如 \d+ 級)/u.test(line));
    if (feature && lines[0]?.startsWith(`${feature.name}：`)) lines[0] = lines[0].slice(feature.name.length + 1);
    return lines.join('\n');
  }

  function pdfClassSelections(feature, state, entry, details) {
    if (feature.behavior === 'wild-shape-known-forms') {
      const { level } = entry;
      const rules = globalScope.getDruidWildShapeRules(level, state.subclass);
      const { maxCr } = globalScope.getDruidWildShapeMaxCr(level);
      const known = new Set(state.druid?.knownForms || []);
      // 名單與野獸卡共用同一次篩選。暫缺資料、等級或飛行條件不符的形態只留在存檔。
      const forms = globalScope.getDruidBeastForms(maxCr)
        .filter(form => known.has(form.key) && globalScope.isDruidBeastAllowed(form, level, maxCr));
      details.wildShapes = forms;
      return pdfDetailLines(
        `已知形態上限 ${rules.known} 種｜最高 CR ${globalScope.formatCrNumber(maxCr)}｜${rules.flight ? '可飛行' : '不可飛行'}`,
        forms.length ? `已知形態：${forms.map(form => form.label).join('、')}\n野獸數值見卷末「荒野形態」。` : ''
      );
    }
    if (feature.id === `${state.class}-spellcasting` || feature.id === 'warlock-pact-magic') {
      const prepared = globalScope.getPreparedSpellLimit?.(entry);
      const cantrips = globalScope.getClassCantripLimit?.(entry);
      return [cantrips && `戲法 ${cantrips} 個`, prepared && `準備法術 ${prepared} 個`].filter(Boolean).join('｜');
    }
    const choices = [];
    const addFeat = key => {
      if (state[key]) choices.push(globalScope.getFeatName?.(state[key]) || state[key]);
    };
    if (feature.feat === 'level') addFeat(`derived-feat-${state.class}-level-${feature.level}`);
    if (feature.feat === 'style' || feature.options?.some(option => option.featChoice && state[option.id])) {
      const style = CLASS_FEATURE_CHOICE_SPECS[state.class]?.find(spec => spec.heading === getClassFeatureHeading(feature, state.class));
      if (style) addFeat(style.featStateKey);
    }
    if (feature.select) choices.push(feature.select.choices.find(choice => choice.value === state[feature.select.id])?.name);
    if (!usesManualSpells(state) && (feature.spellChoices || feature.options)) {
      const spec = getClassFeatureCantripSpec(state.class, feature.id);
      const keys = feature.spellChoices?.keys || (state[spec.magicStateKey] && spec.cantripKeys) || [];
      const entries = state.__spellManagement?.entries;
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          if (keys.includes(entry.sourceKey) && globalScope.SpellManagement?.isEntryAvailable?.(entry, { state }) !== false) {
            choices.push(getCanonicalSpell(resolveStateSpellId(entry.spellId))?.nameZh);
          }
        }
      } else choices.push(...getClassFeatureCantripNames(state, keys));
    }
    for (const pick of feature.picks || []) {
      const count = globalScope.getClassPickCount(state.class, pick, entry.level);
      for (const field of pick.fields.slice(0, count)) {
        choices.push(pick.kind === 'language' ? getLanguageLabelByValue(state[field]) : state[field]);
      }
    }
    const terrain = feature.spellsByChoice || feature.resistancesByChoice;
    const selected = terrain?.choices.find(choice => choice.value === state[terrain.control]);
    if (selected) {
      choices.push(selected.name);
      for (const spell of selected.spells || []) {
        if (!spell.level || spell.level <= entry.level) choices.push(getCanonicalSpell(spell.id)?.nameZh);
      }
      for (const type of selected.resistances || []) choices.push(`${globalScope.getDamageTypeLabel(type)}抗性`);
    }
    const names = choices.filter(Boolean);
    return names.length ? `已選：${names.join('、')}` : '';
  }

  function pdfClassAppendixItems(rules, state, context) {
    const items = [];
    for (const appendix of rules.appendix || []) {
      const isInvocation = appendix.kind === 'invocations';
      if (!isInvocation && appendix.kind !== 'metamagic') continue;
      const effective = isInvocation && getPdfInvocationEffectiveness(state);
      if (!isInvocation && !rules.features.some(feature => feature.id === 'sorcerer-metamagic' && feature.level <= context.level)) continue;
      appendix.parts.forEach((part, index) => {
        if (isInvocation ? !effective(index) : !state[`metamagic-option-${index + 1}`]) return;
        const keys = isInvocation ? Object.keys(state).filter(key =>
          new RegExp(`^eldritch-invocation-${index}-\\d+$`).test(key) && state[key]) : [];
        const targets = keys.map(key => getCanonicalSpell(resolveStateSpellId(state[`${key}-cantrip`]))?.nameZh).filter(Boolean);
        const title = `${isInvocation ? '魔能祈喚' : '超魔法'}｜${part.name}${keys.length > 1 ? ` ×${keys.length}` : ''}`;
        const text = pdfDetailLines(targets.join('、'), part.detail?.replace(/^－/u, ''), pdfClassDescription(part.html, state, context));
        items.push({ title, text });
      });
      for (const option of globalScope.UserContent?.getActiveClassOptionDetails?.(appendix.kind) || []) {
        if (!state.__userClassOptions?.[appendix.kind]?.includes(option.id)) continue;
        const title = `${isInvocation ? '魔能祈喚' : '超魔法'}｜${option.name}`;
        const text = pdfDetailLines(!isInvocation && `消耗：${option.cost} 術法點`, option.text, option.dice && `骰式：${option.dice}`);
        items.push({ title, text });
      }
    }
    return items;
  }

  function pdfRaceItems(state, race, choice, level, resources) {
    const content = globalScope.getRaceText(state.race);
    const items = [];
    const darkvision = choice?.darkvision || race.darkvision;
    if (darkvision) items.push({ title: '黑暗視覺', text: `你擁有 ${darkvision} 呎黑暗視覺。` });
    for (const trait of race.traits) {
      if (trait.level > level || (trait.id === 'darkvision' && darkvision)) continue;
      if (trait.modeSource && !globalScope.UserContent?.ruleMatchesMode?.(trait, state.__userContentPicks || {})) continue;
      if (choice && trait.name === race.choice.label && !trait.resource) continue;
      let text = content?.pdf?.traitDetail?.(trait.id, level, state.__userContentPicks?.[trait.id]) ?? content?.traits?.[trait.id];
      if (trait.resource?.key === 'dragonborn-breath') {
        const dc = getDragonbornBreathSaveDc(level, getAbilityModifierNumber(state.con));
        text = pdfDetailLines(`目前為 ${getDragonbornBreathDamageDice(level)}d10，敏捷豁免 DC ${dc}。`, text);
      }
      items.push({ title: trait.name, text: pdfDetailLines(pdfResourceLines(trait, resources), text) });
    }
    if (choice) {
      const text = [];
      if (choice.resistance) text.push(`${globalScope.getDamageTypeLabel(choice.resistance)}傷害抗性`);
      if (choice.speed) text.push(`速度 ${choice.speed} 呎`);
      if (content?.options?.[choice.value]) text.push(content.options[choice.value]);
      const pick = choice.cantripChoice;
      if (pick) {
        const spell = !usesManualSpells(state) && getCanonicalSpell(resolveStateSpellId(state[pick.field] || pick.default));
        text.push(`自選戲法：${spell?.nameZh || getClassLabel(pick.spellList) + '戲法'}`);
      }
      const ability = SPELL_CAST_ABILITY_LABELS[state[`race-${state.race}-spellcasting-ability`]];
      if (ability && (pick || choice.spells?.length)) text.push(`施法屬性：${ability}`);
      for (const spell of choice.spells || []) {
        const name = getCanonicalSpell(spell.spellId)?.nameZh;
        if (name && spell.level <= level) {
          const count = spell.freeUses === 'proficiencyBonus' ? getPdfProficiencyValueByLevel(level) : spell.freeUses;
          text.push(`${spell.ring === 'cantrips' ? '戲法' : `${spell.ring} 環`}｜${name}${count ? `（免費 ${count} 次／長休）` : ''}`);
        }
      }
      items.push({ title: `${race.choice.label}｜${choice.heading || choice.name}`, text: pdfDetailLines(text) });
    }
    return items;
  }

  // 自行管理的列用原來的索引（中間可能留空），自動來源用完整的欄位 ID。
  // 兩套選擇都可能保存在同一份角色資料裡，不能依專長名稱合併。
  function pdfFeatSelections(state, { key, name }, rule, characterLevel) {
    const manual = /^feat-(\d+)$/u.exec(key);
    const row = manual && state.__managedFeatRows?.[Number(manual[1])];
    const stored = row?.value === name && row.userPicks || Object.create(null);
    if (!manual) {
      const prefix = `${key}-user-pick-`;
      for (const id of Object.keys(state)) {
        if (!id.startsWith(prefix) || !state[id]) continue;
        const field = /^([a-zA-Z0-9]+)-([1-9]\d?)$/u.exec(id.slice(prefix.length));
        if (field) (stored[field[1]] ||= [])[Number(field[2]) - 1] = state[id];
      }
    }
    const picks = {};
    const selected = [];
    function read(group, print = true) {
      if (!group || group.hidden || group.minLevel > characterLevel) return;
      const values = stored[group.key]?.slice(0, group.count) || [];
      const chosen = [...new Set(values.filter(Boolean))].map(value => group.options.find(item => item.value === value)).filter(Boolean);
      if (!chosen.length) return;
      picks[group.key] = chosen.map(item => item.value);
      // 自創專長的玩家選給予已由作品的純文字逐格代入。
      if (!print) return;
      const labels = chosen.map(item => item.label).join('、');
      selected.push(group.key === 'mode' ? labels : `${group.label}：${labels}`);
    }
    read(rule.modePick);
    for (const group of rule.picks || []) read(group, rule.source !== 'user');
    if (!usesManualSpells(state)) {
      // 選中的法術會決定施法屬性是否顯示，查詢時要傳入整格的選擇。
      // 魔法學徒的三個自選法術另有欄位，施法屬性下拉由專長列單獨建立。
      if (name === '魔法學徒') read(globalScope.getUserFeatPickGroups?.(name).find(group => group.key === 'spellAbility'));
      else for (const group of globalScope.UserContent?.getFeatSpellPickGroups?.(name, stored) || []) read(group);
    }
    return { picks, selected };
  }

  function pdfFeatDetail(state, entry, options, resources, characterLevel) {
    const { name, key } = entry;
    const rule = globalScope.getFeatRules?.(name);
    const notice = globalScope.getContentSourceNotice?.(rule?.source);
    // plain 開頭為名稱、副標和空白行。使用效果原文，避免每個擴充專長重複說明來源。
    const { picks, selected } = pdfFeatSelections(state, entry, rule || {}, characterLevel);
    const content = globalScope.getFeatText?.(name);
    const effects = content?.pdfDetail?.(picks) ?? content?.plain?.split('\n').slice(3).filter(line => line !== notice).join('\n');
    const lines = getFeatPdfLineGroup(state, entry, options).slice(1);
    const level = key.match(/^derived-feat-([a-z]+)-level-(\d+)$/u);
    const style = key.match(/^derived-feat-fighting-style-([a-z]+)/u);
    const source = level ? `${getClassLabel(level[1])} ${level[2]} 級` : style ? `${getClassLabel(style[1])}戰鬥風格`
      : key === 'derived-feat-background' ? '背景' : STARTING_FEAT_SOURCE.test(key) ? '種族'
      : key.startsWith('derived-feat-lessons-') ? '遠古者的教誨' : '';
    if (name === '魔法學徒' && !usesManualSpells(state)) {
      const prefix = `${key}-magic-initiate-`;
      const list = state[`${prefix}class`];
      if (list) selected.unshift(`${MAGIC_INITIATE_CLASS_LABELS[list] || extractChineseDisplayLabel(list)}表`);
      for (const field of ['cantrip-1', 'cantrip-2', 'level-1']) {
        const spell = getCanonicalSpell(resolveStateSpellId(state[prefix + field]));
        if (spell) selected.push(spell.nameZh);
      }
    }
    const title = [globalScope.getFeatName?.(name) || name, source].filter(Boolean).join('｜');
    const text = pdfDetailLines(selected.length ? `已選：${selected.join('、')}` : '', pdfResourceLines(rule, resources),
      effects || lines, effects ? lines.filter(line => line.startsWith('夥伴:')) : []);
    return { title, text };
  }

  function buildLandscapeFeatureSections(state, options, classStates, featEntries) {
    const sections = [];
    const level = globalScope.getCharacterTotalLevel(state, { withoutClass: true });
    const proficiencyBonus = getProficiencyBonusNumberByLevel(level);
    const race = globalScope.getRaceRules?.(state.race);
    const choice = race?.choice && globalScope.getRaceChoiceOption(state.race, getPdfRaceChoiceValue(state, options));
    const specs = globalScope.getCharacterResourceSpecs?.({
      level, proficiencyBonus, classEntries: classStates.map(item => item.entry).filter(Boolean),
      race: state.race, raceChoice: choice?.value, featIds: featEntries.map(entry => entry.name),
      abilityScores: state, wisdomScore: state.wis, charismaScore: state.cha
    }) || [];
    const resources = new Map(specs.map(spec => [spec.key, spec]));
    for (const { entry, state: local } of classStates) {
      const rules = getClassRules(local.class);
      if (!rules || !entry) continue;
      const dc = local.class === state.class ? state['spell-save-dc']
        : options.spellCastingRows?.find(row => row.classId === local.class)?.saveDc;
      const context = {
        level: entry.level, levelBlank: !local.level, proficiencyBonus, abilityScores: state,
        ...(Number.parseInt(dc, 10) ? { getSpellSaveDc: () => Number.parseInt(dc, 10) } : {})
      };
      const blocks = typeof classTabletopText === 'undefined' ? {} : classTabletopText[local.class]?.tabletop;
      const features = getClassFeatureRules(local.class, { ...local, subclass: entry.subclassId })
        .filter(feature => feature.type !== 'subclass' && feature.level <= entry.level);
      // 牧師、德魯伊的強化卡是施法選項的續文，若走武器路線，要用對應等級的攻擊提示。
      const upgrades = new Map();
      for (const base of features.filter(item => item.choiceGroup)) {
        const selected = base.options.find(option => local[option.id]);
        for (const option of base.options) {
          if (option === selected) continue;
          for (const id of option.hint?.append || []) {
            const level = features.find(item => item.id === id)?.level;
            const note = selected?.attackNoteByLevel?.[level];
            if (note) upgrades.set(id, selected.attackNoteDisplay?.[note]?.card || note);
            else if (!selected) upgrades.set(id, `尚未選擇「${base.name}」的選項。`);
          }
        }
      }
      const items = features.map(feature => {
        const description = upgrades.get(feature.id) || pdfClassDescription(blocks?.[feature.id], local, context, feature);
        return {
          title: getClassFeatureHeading(feature, local.class),
          text: pdfDetailLines(pdfClassSelections(feature, local, entry, options.landscapeDetails), pdfResourceLines(feature, resources, description), description)
        };
      });
      items.push(...pdfClassAppendixItems(rules, local, context));
      const subclass = entry.level >= rules.subclassLevel ? getPdfEntrySubclassLabel(entry) : '';
      const title = [`${rules.name} ${entry.level} 級`, subclass].filter(Boolean).join('｜');
      if (items.length) sections.push({ kind: 'class', title, items });
    }
    if (race) {
      const items = pdfRaceItems(state, race, choice, level, resources);
      if (items.length) sections.push({ kind: 'race', title: `種族特性｜${race.name}`, items });
    }
    if (featEntries.length) {
      const items = featEntries.map(entry => pdfFeatDetail(state, entry, options, resources, level));
      sections.push({ kind: 'feats', title: '專長', items });
    }
    return sections;
  }

  // 種族所選的血統選項值：PDF 匯出選項（getRaceChoiceOptionKey，例如 elfLineage）優先，沒有時取角色資料。
  function getPdfRaceChoiceValue(state, options = {}) {
    const choiceId = globalScope.getRaceRules?.(normalizeText(state?.race))?.choice?.id;
    if (!choiceId) return '';
    return normalizeText(options[globalScope.getRaceChoiceOptionKey(choiceId)] || state[choiceId]);
  }

  // 專長等效果來源能否生效（條件、重複取得、手動管理）只有角色卡判斷得出來，
  // 速度加值由匯出流程以 options.effectSpeedBonuses 傳入，這裡不從存檔另推一套。
  function resolveSpeedForPdf(state, options = {}) {
    if (state['auto-calculate-key-stats-toggle'] === false) {
      return normalizeText(state['speed-display']);
    }
    if (typeof globalScope.calculateCharacterSpeed !== 'function') {
      return normalizeText(state['speed-input']);
    }
    const armorName = normalizeText(state.armor);
    const armorList = typeof armors !== 'undefined' ? armors : (globalScope.armors || []);
    const armorBaseName = globalScope.getEquipmentBaseName?.(armorName) ?? armorName;
    // 自訂物品的新護甲（6b）在魔法物品目錄的使用者物品層（同 sheet-equipment.js 的 getArmorByName）。
    const armor = armorList.find((item) => item.名稱 === armorBaseName)
      || (globalScope.MagicItemCatalog?.getUserArmors?.() || []).find((item) => item.名稱 === armorBaseName);
    const isShield = typeof globalScope.isShieldItem === 'function'
      ? globalScope.isShieldItem
      : () => false;
    return globalScope.calculateCharacterSpeed({
      baseSpeed: state['speed-input'],
      race: state.race,
      raceChoice: getPdfRaceChoiceValue(state, options),
      className: state.class,
      level: state.level,
      // 兼職（C7）：職業的速度加值每個職業看自己的職業等級（單職業照舊用 className／level）。
      ...(getPdfClassEntries(state).length > 1 ? { classEntries: getPdfClassEntries(state) } : {}),
      isWearingArmor: Boolean(armorName) && !isShield(armorName),
      isWearingHeavyArmor: armor?.分類 === '重甲',
      armorStrengthRequirement: armor?.力量需求,
      strengthScore: state.str,
      hasShield: isShield(armorName) || hasEffectiveShieldForPdf(state),
      // 效果來源的速度加值（第 7 步），由匯出流程以 options.effectSpeedBonuses 傳入（同角色卡的 getEffectSpeedBonuses()）。
      effectSpeedBonuses: Array.isArray(options.effectSpeedBonuses) ? options.effectSpeedBonuses : [],
      // 魔法物品的速度選項（速度至少、不因護甲力量需求降速），由匯出流程以 options.magicSpeedOptions 傳入。
      ...(options.magicSpeedOptions || {})
    });
  }

  function buildPdfFieldPayload(sourceState, options = {}) {
    pdfMagicProficiencyBonus = Number(options.magicProficiencyBonus) || 0;
    pdfUserGrants = options.userGrants || null;
    try {
      return buildPdfFieldPayloadNow(sourceState, options);
    } finally {
      pdfMagicProficiencyBonus = 0;
      pdfUserGrants = null;
    }
  }

  function buildPdfFieldPayloadNow(sourceState, options = {}) {
    // 屬性格與用到屬性的數字寫有效值：匯出流程以 options.abilityScores 傳入頁面算好的有效值（魔法物品），存檔本身仍是原值。
    const state = options.abilityScores ? { ...sourceState, ...options.abilityScores } : sourceState;
    const payload = {};
    const classKey = normalizeText(state.class);
    const backgroundKey = normalizeText(state.background);
    const level = normalizeText(state.level);
    const official = isOfficialSheet(options);
    // 查原始範本欄位和快速創角時不要求續頁，兩種方向的完整匯出共用明細。
    const details = options.landscapeDetails;
    const textSpecs = getPdfTextSpecs(options);

    Object.entries(DIRECT_FIELD_MAP).forEach(([stateKey, pdfFieldName]) => {
      payload[pdfFieldName] = normalizeText(state[stateKey]);
    });
    // 自動加的攻擊備註在窄欄位改印短版，存檔仍是原文。
    ['wp-note-1', 'wp-note-2'].forEach((fieldName) => {
      payload[fieldName] = globalScope.formatAttackNote?.(payload[fieldName], 'pdf') ?? payload[fieldName];
    });
    // 可改傷害類型的武器（契約武器、氣貫拳腳、橡棍術）：匯出當下由頁面算好可選類型（getWeaponDamageTypePdfNotes），
    // 加在武器備註最前面，例如「可選砍/黯/心/光」；備註太長被截斷時保留這段。
    const weaponDamageTypeNotes = options.weaponDamageTypeNotes || {};
    [['main', 'wp-note-1'], ['off', 'wp-note-2']].forEach(([hand, fieldName]) => {
      const note = normalizeText(weaponDamageTypeNotes[hand]);
      if (note) payload[fieldName] = [note, payload[fieldName]].filter(Boolean).join('；');
    });

    if (!official && options.outputMode === 'compact') {
      ['str', 'dex', 'con', 'int', 'wis', 'cha'].forEach((ability) => {
        const fieldName = `${ability}SaveMod1`;
        payload[fieldName] = formatCompactSavingThrowModifier(payload[fieldName]);
      });
    }

    const mapMoneyField = (value, candidates) => {
      const text = normalizeText(value);
      candidates.forEach((name) => {
        payload[name] = text;
      });
    };

    // PDF 金錢欄位支援。
    mapMoneyField(state['money-balance-cp'] ?? state['money-cp'], ['cp-coin1']);
    mapMoneyField(state['money-balance-sp'] ?? state['money-sp'], ['sp-coin1']);
    mapMoneyField(state['money-balance-gp'] ?? state['money-gp'], ['gp-coin1']);
    mapMoneyField(state['money-balance-pp'] ?? state['money-pp'], ['pp-coin1']);

    const levelNumber = Number.parseInt(level, 10);
    const hitDie = getHitDieByClass(classKey);
    if (hitDie) payload.hp_dice_max1 = String(hitDie);

    // The template's internal field names are opposite to their visible labels.
    const classStates = getPdfClassStates(state);
    const startingEntry = classStates[0]?.entry;
    payload.Subclass1 = getClassLabel(classKey) || payload.Class1;
    payload.Class1 = (Number.isFinite(levelNumber) && levelNumber >= (getClassRules(classKey)?.subclassLevel ?? 3))
      ? (startingEntry ? getPdfEntrySubclassLabel(startingEntry) : globalScope.getSelectedSubclass?.(classKey)?.name || '')
      : '';
    // 兼職（C7）：兩個以上職業時職業欄、子職欄一律用簡寫、半形「/」分隔（使用者 12-02）：職業欄「蠻5/武3」（職業內容檔 shortName.pdf 的一字簡稱
    // 緊接職業等級）、子職欄「狂戰/散手」（子職的 shortName，自創子職沒有簡稱時寫全名；還沒到子職等級的職業不列）；等級欄是總等級、
    // 第三方範本（橫式）的生命骰欄空著（使用者 12-02：那一格只放得下一種骰子；官方角色卡的總數在 convertPayloadToOfficialSheet）。
    const multiclass = classStates.length > 1;
    if (multiclass) {
      // 首頁兩欄只列同一批職業，含主職最多三個。完整職業、子職與各職等級由總覽逐筆列出。
      const shown = classStates.slice(0, 3);
      const jobs = shown.map(({ entry }) => `${getPdfClassShortName(entry.classId)}${entry.level}`);
      if (classStates.length > shown.length) jobs.push('...');
      payload.Subclass1 = jobs.join('/');
      const subclassName = ({ entry }) => entry.level >= (getClassRules(entry.classId)?.subclassLevel ?? 3)
        ? getPdfEntrySubclassLabel(entry, { short: true }) : '';
      const subclasses = shown.map(subclassName).filter(Boolean);
      if (classStates.slice(shown.length).some(subclassName)) subclasses.push('...');
      payload.Class1 = subclasses.join('/');
      payload.Level1 = getPdfTotalLevelText(state);
      payload.hp_dice_max1 = '';
    }
    payload.Background2 = getOfficialSheetName(OFFICIAL_SHEET_BACKGROUND_NAMES, backgroundKey, options)
      || getBuiltInBackground(backgroundKey)?.rules.name
      || payload.Background2;
    payload.Specie1 = globalScope.getRaceRules?.(normalizeText(state.race))?.name || payload.Specie1;
    payload.alignment1 = ALIGNMENT_LABELS[normalizeText(state.alignment)] || payload.alignment1;
    payload.spell_cast_attri1 = SPELL_CAST_ABILITY_LABELS[normalizeText(state['spellcasting-ability'])] || payload.spell_cast_attri1;
    // 主欄優先顯示起始職業。主職不施法時，依角色職業順序取第一組已選屬性的施法兼職，血統與其他來源只列在增頁。
    const castingRows = (options.spellCastingRows || []).filter(row => row && SPELL_CAST_ABILITY_LABELS[row.ability]);
    const casterEntries = globalScope.getCharacterCasterEntries?.(state, { blank: 0 });
    const primaryCaster = !casterEntries || casterEntries.some(entry => entry.classId === classKey);
    if (!primaryCaster) {
      const fallback = casterEntries.map(entry => castingRows.find(row => row.classId === entry.classId)).find(Boolean);
      payload.spell_cast_attri1 = SPELL_CAST_ABILITY_LABELS[fallback?.ability] || '';
      payload.spell_cast_Mod1 = fallback?.modifier || '';
      payload.spell_cast_DC1 = fallback?.saveDc || '';
      payload.spell_cast_toHit1 = fallback?.attack || '';
    }

    payload.str1 = getSignedAbilityModifier(state.str);
    payload.dex1 = getSignedAbilityModifier(state.dex);
    payload.con1 = getSignedAbilityModifier(state.con);
    payload.int1 = getSignedAbilityModifier(state.int);
    payload.wis1 = getSignedAbilityModifier(state.wis);
    payload.cha1 = getSignedAbilityModifier(state.cha);

    // 熟練加值看總等級（兼職 C7；單職業照舊是等級欄）。
    const profBonus = getProficiencyBonusByLevel(getPdfTotalLevelText(state));
    payload.proficiencyBonus1 = profBonus;

    const selectedToolNames = collectToolProficiencyNames(state);
    // The official sheet's tool field is multiline and holds every tool.
    payload.toolsProficiency1 = (official ? selectedToolNames : selectedToolNames.slice(0, 2)).join('、');

    Object.entries(CHECKBOX_FIELD_MAP).forEach(([stateKey, pdfFieldName]) => {
      payload[pdfFieldName] = Boolean(state[stateKey]);
    });
    payload.chk_shld1 = hasShieldProficiencyForPdf(state);

    const characterSize = normalizeText(state['character-size']);
    payload['SIZE-CHK-S'] = characterSize === '小型';
    payload['SIZE-CHK-M'] = characterSize === '中型';

    SKILL_ROWS.forEach((skill) => {
      payload[skill.chkField] = Boolean(state[skill.profId] || state[skill.expId]);
      payload[skill.modField] = formatSkillModifierForPdf(state[skill.modId]);
    });

    // 效果來源（自訂專長等）給的語言（options.grantedLanguages：匯出當下由頁面算好的中文名稱）接在後面，重複的只列一次。
    const grantedLanguages = Array.isArray(options.grantedLanguages) ? options.grantedLanguages.filter(item => typeof item === 'string' && item) : [];
    payload.language1 = [...new Set([...getStateBaseLanguageLabelsForPdf(state), ...grantedLanguages].filter(Boolean))]
      .join(', ');

    // 職業特性欄：兩個以上職業時每個職業一段，段首一行「【野蠻人 5 級】」，段內各看自己的職業等級、子職與選項（兼職 C7）。
    const classFeatureBlocks = (multiclass ? classStates : [{ entry: null, state }]).map((item) => {
      const blockClass = item.entry ? item.entry.classId : classKey;
      const blockState = item.state;
      const merged = mergeClassFeatureHeadings(
        insertSelectedClassFeatureChoices(
          getClassFeatureHeadings(blockClass, item.entry ? blockState.level : level, blockState),
          blockClass,
          blockState
        ),
        blockClass
      );
      // The official language field holds Common and every class language, so
      // class features keep only their own headings there.
      const lines = official ? merged : insertClassLanguageLines(merged, blockClass, blockState);
      return {
        lines: item.entry ? [`【${getClassLabel(blockClass)} ${item.entry.level} 級】`, ...lines] : lines,
        languages: getClassLanguageLabels(blockClass, blockState)
      };
    });
    const classFeatureLines = classFeatureBlocks.flatMap((block) => block.lines);
    if (official) {
      payload.language1 = [...new Set([
        '通用語',
        ...getStateBaseLanguageLabelsForPdf(state),
        ...classFeatureBlocks.flatMap((block) => block.languages),
        ...grantedLanguages
      ].filter(Boolean))].join('、');
    }
    const extraClassLines = [];
    // 兼職（C7）：有這個職業就列，讀那個職業的勾選（單職業照舊只看 state.class）。
    const sorcererState = getPdfClassState(state, 'sorcerer');
    if (sorcererState) {
      const metamagicNames = getSelectedMetamagicNames(sorcererState);
      if (metamagicNames.length) {
        extraClassLines.push(`超魔法：${metamagicNames.join(',')}`);
      }
    }
    const warlockState = getPdfClassState(state, 'warlock');
    if (warlockState) {
      const invocationNames = getSelectedEldritchInvocationNames(warlockState);
      if (invocationNames.length) {
        extraClassLines.push(`魔能祈喚：${invocationNames.join(',')}`);
      }
    }
    // 選項庫（21.37）：生效的選項，每個庫一行「庫名：選項 A、選項 B」（照勾選先後；名稱照原文、不寫「自創」）。
    (globalScope.UserContent?.getActiveOptionLibraryLines?.() || []).forEach((line) => {
      if (line.picks.length) extraClassLines.push(`${line.name}：${line.picks.join(',')}`);
    });

    // 高等級或兼職的特性可能超過兩欄預設行數。兩欄平均分配特性，
    // 祈喚等選項和玩家筆記仍放右欄。pdf-export.js 依實際行數調整字級與行距。
    const headings = wrapTextForPdf(classFeatureLines.join('\n'), textSpecs.classFeatures2).split('\n').filter(Boolean);
    const choices = wrapTextForPdf(extraClassLines.join('\n'), textSpecs.classFeatures2).split('\n').filter(Boolean);
    const split = Math.max(textSpecs.classFeatures1.maxLines, Math.ceil((headings.length + choices.length) / 2));
    const remaining = [...headings.slice(split), ...choices];
    payload.classFeatures1 = headings.slice(0, split).join('\n');
    payload.classFeatures2 = [...remaining, normalizeText(state['class-extra']), normalizeText(state['skill-extra'])]
      .filter(Boolean).join('\n');
    const featEntries = getSelectedFeatEntries(state, Boolean(details));
    const startingFeats = official ? [] : featEntries.filter(({ key }) => STARTING_FEAT_SOURCE.test(key)).slice(0, 2);
    startingFeats.forEach(({ name }, index) => {
      payload[`originFeat${index + 1}`] = globalScope.getFeatName?.(name) || name;
    });
    const featResult = buildFeatPdfText(state, featEntries, startingFeats, options);
    payload.feats1 = featResult.text;
    if (details) {
      details.wildShapes = [];
      details.sections = buildLandscapeFeatureSections(state, options, classStates, featEntries);
      details.notes = [state['class-extra'], state['skill-extra']].map(normalizeText).filter(Boolean).join('\n');
      details.classSummary = [...headings, ...choices];
      details.optionsText = extraClassLines.join('\n');
      details.featsOverflow = featResult.overflowTitles.length > 0;
      details.classes = classStates.filter(({ entry }) => entry).map(({ entry }) => ({
        name: getClassLabel(entry.classId) || entry.classId, level: String(entry.level),
        subclass: entry.level >= (getClassRules(entry.classId)?.subclassLevel ?? 3) ? getPdfEntrySubclassLabel(entry) : '',
        die: getHitDieByClass(entry.classId)
      }));
      const main = { classId: classKey, ability: state['spellcasting-ability'], modifier: state['spell-adjustment'],
        saveDc: state['spell-save-dc'], attack: state['spell-attack-bonus'] };
      // 依存檔順序保留每個施法職業，即使有部分屬性尚未選取，後面的數字也不能錯位。
      details.casters = (casterEntries || []).map(entry => {
        const row = entry.classId === classKey ? main : castingRows.find(item => item.classId === entry.classId);
        const ability = row?.ability || globalScope.getCharacterSpellcastingAbility?.(entry.classId, state);
        return { ...row, classId: entry.classId, name: getClassLabel(entry.classId) || entry.classId,
          ability: SPELL_CAST_ABILITY_LABELS[ability] || '',
          cantrips: globalScope.getClassCantripLimit?.(entry), prepared: globalScope.getPreparedSpellLimit?.(entry) };
      });
      if (!primaryCaster && SPELL_CAST_ABILITY_LABELS[main.ability]) {
        details.casters.push({ ...main, name: '其他來源', ability: SPELL_CAST_ABILITY_LABELS[main.ability] });
      }
      for (const row of castingRows.filter(item => item.racial)) {
        details.casters.push({ ...row, name: payload.Specie1 || '種族', ability: SPELL_CAST_ABILITY_LABELS[row.ability] });
      }
    }
    if (!details && featResult.overflowTitles.length) {
      const remainingFeats = `其餘專長:${featResult.overflowTitles.join(', ')}`;
      payload.classFeatures2 = payload.classFeatures2
        ? `${payload.classFeatures2}\n${remainingFeats}`
        : remainingFeats;
    }
    // 有續頁時要先量完整筆記，首頁放不下的部分由詳頁接續。
    payload.classFeatures2 = !details && options.outputMode === 'compact' && !featResult.overflowTitles.length
      ? wrapTextForPdfWithEllipsis(payload.classFeatures2, {
        ...textSpecs.classFeatures2,
        maxLines: Math.max(textSpecs.classFeatures1.maxLines, remaining.length + 1)
      })
      : wrapTextForPdf(payload.classFeatures2, textSpecs.classFeatures2);

    payload.specie_features1 = buildRaceTemplateText(state, options);
    payload.speed1 = resolveSpeedForPdf(state, options);

    payload.weaponsProficiency1 = getWeaponProficiencyTextForPdf(state);
    const armorTraining = getClassArmorTrainingForPdf(state);
    payload.chk_light1 = armorTraining.includes('light');
    payload.chk_medium1 = armorTraining.includes('medium');
    payload.chk_heavy1 = armorTraining.includes('heavy');


    // The official sheet marks a shield with its AC checkbox, so a bare
    // shield attack row is dropped and attack cantrips move up into it.
    if (official) {
      let removedShieldRow = false;
      for (let slot = 1; slot <= 2; slot++) {
        const fields = [`attack-weap-name-${slot}`, `toHit${slot}`, `dmg_type_${slot}`, `wp-note-${slot}`];
        const [name, hit, damage, note] = fields.map((fieldName) => normalizeText(payload[fieldName]));
        if (name === '盾牌' && !hit && !damage && ['', '盾面繪有聖徽'].includes(note)) {
          fields.forEach((fieldName) => { payload[fieldName] = ''; });
          removedShieldRow = true;
        }
      }
      if (removedShieldRow && isWeaponRowEmpty(payload, 1) && !isWeaponRowEmpty(payload, 2)) {
        ['attack-weap-name-', 'toHit', 'dmg_type_', 'wp-note-'].forEach((prefix) => {
          payload[`${prefix}1`] = payload[`${prefix}2`];
          payload[`${prefix}2`] = '';
        });
      }
    }

    const maxSpellRows = official ? OFFICIAL_MAX_PDF_SPELL_ROWS : MAX_PDF_SPELL_ROWS;
    // 自創法術和內建法術一樣從角色選的法術讀（法術目錄有它們）；舊資料的額外法術在 buildSpellRows 接上。
    const sortedSpellRows = buildSpellRows(state);
    // 來源指定的施法屬性可不同於職業，沿用跑團結算的加值（含物品、效果與來源限制）。
    for (const row of sortedSpellRows) {
      if (!row.castAbility || row.racial) continue;
      const cast = globalScope.TabletopSpells?.getEntryCastNumbers?.(state.__spellManagement.entries[row.idx]);
      if (!cast || cast.attackBonus == null || cast.saveDc == null) continue;
      row.caster = { name: getLandscapeSpellSource(row), ability: SPELL_CAST_ABILITY_LABELS[cast.ability],
        modifier: globalScope.formatSignedValue(cast.modifier), saveDc: String(cast.saveDc),
        attack: globalScope.formatSignedValue(cast.attackBonus) };
      if (details && !details.casters.some(item => item.name === row.caster.name && item.ability === row.caster.ability
        && item.saveDc === row.caster.saveDc && item.attack === row.caster.attack)) details.casters.push(row.caster);
    }
    if (details) details.hasOverview = multiclass || details.casters.some(row => !primaryCaster || row.classId !== classKey);
    // 已寫進攻擊欄的傷害戲法不重複印在法術表。
    const cantripsOnAttackRows = fillDamageCantripsToWeaponRows(
      payload,
      sortedSpellRows,
      state,
      official ? OFFICIAL_MAX_PDF_WEAPON_ROWS : MAX_PDF_WEAPON_ROWS,
      castingRows,
      Boolean(details)
    );
    const allSpellRows = sortedSpellRows.filter((row) => !(row.level === 0 && cantripsOnAttackRows.has(details ? row : row.spellId)));
    const spellRows = details ? allSpellRows : allSpellRows.slice(0, maxSpellRows);
    const remainingSpellRows = allSpellRows.slice(spellRows.length);
    if (details) details.spells = [];
    if (spellRows.length > 0) {
      spellRows.forEach((row, index) => {
        const xx = String(index + 1);
        const header = getSpellRowHeader(row);
        const continuation = details && index >= maxSpellRows;
        const fields = continuation ? {} : payload;
        const source = details ? getLandscapeSpellSource(row) : '';
        if (continuation) {
          fields[`sp-source-${xx}`] = source;
          details.spells.push(fields);
        }

        fields[`sp-level-${xx}`] = String(row.level);
        const spellName = getCanonicalSpell(row.spellId)?.nameZh || '';
        // Spell-name fields on both sheets are single-line and fit by width.
        fields[`sp-name-${xx}`] = normalizeText(spellName);
        // 自創法術的「自訂」施法時間沒有結構化形狀（castingTimes 是空的），改讀顯示文字。
        fields[`sp-cast-time-${xx}`] = header.castingTimes?.length
          ? formatPdfCastTimes(header.castingTimes)
          : convertCastTimeText(header.castingTime || '');
        fields[`sp-range-${xx}`] = row.spellId === 'spare-the-dying'
          ? getSpareTheDyingRangeForPdf(details ? getPdfTotalLevelText(state) : level)
          : header.range || '';
        fields[`sp-c-${xx}`] = Boolean(header.concentration);
        fields[`sp-r-${xx}`] = Boolean(header.ritual);
        fields[`sp-m-${xx}`] = Boolean(header.hasMaterial);
        // Keep spell notes unwrapped here. The two PDF modes use different
        // fonts and field heights, so pdf-export.js measures the real glyph
        // widths and chooses either the comfortable or smaller single-line
        // style for the selected template.
        fields[`note${xx}`] = [
          continuation ? '' : source,
          convertSpellSchoolForNote(header.school),
          convertDurationForNote(header.duration),
          row.freeLabel || ''
        ].filter(Boolean).join(' | ');
      });
    }

    // 兼職（C6）：法術位照 getCharacterSpellSlots(state)（合併後的一般法術位；只有契約時就是契約法術位）。
    // 兼職時另一張「契約魔法」卡的法術位怎麼寫在角色紙上交給 C7。
    const characterSlots = typeof globalScope.getCharacterSpellSlots === 'function' ? globalScope.getCharacterSpellSlots(state, { blank: 0 }) : null;
    if (details) details.pact = characterSlots?.pact;
    (characterSlots
      ? Array.from({ length: PDF_SPELL_SLOT_LEVELS }, (_, index) => Number(characterSlots.slots[index]) > 0 ? String(characterSlots.slots[index]) : '')
      : parseSpellSlotsFromClassFeature(classKey, level, normalizeText(state.subclass))).forEach((count, index) => {
      payload[`spell-level-${index + 1}`] = count;
    });

    const extraNotes = [];
    // 長法術書移到詳頁時，按原始法術資料分環，玩家筆記仍留在原頁。
    const books = [];
    const addSpellbook = (name, spells, markRituals) => {
      if (!spells.length) return;
      const ritual = spell => markRituals && getSpellCatalog()?.isRitual(spell) ? '*' : '';
      const text = spells.map(spell => `${spell.nameZh}(${spell.level}環)${ritual(spell)}`).join('、');
      extraNotes.push(`${name}：${text}。${markRituals ? '* 為儀式法術。' : ''}`);
      if (!details) return;
      const byRing = new Map();
      for (const spell of spells) {
        if (!byRing.has(spell.level)) byRing.set(spell.level, []);
        byRing.get(spell.level).push(spell.nameZh + ritual(spell));
      }
      const items = [...byRing.keys()].sort((a, b) => a - b).map(ring => ({
        title: `${ring ? ring + ' 環' : '戲法'} ｜ ${byRing.get(ring).length} 道`,
        text: byRing.get(ring).join('、')
      }));
      books.push({ kind: 'book', title: name + (markRituals ? '　* 儀式法術' : ''), items });
    };
    const overflowToolNames = official ? [] : selectedToolNames.slice(2);
    if (overflowToolNames.length > 0) {
      extraNotes.push(`其他工具熟練：${overflowToolNames.join('、')}`);
    }
    // 兼職（C7，決定 38）：契約法術位和其他職業的法術位都有時，角色紙每環只有一格（寫一般法術位），契約法術位寫在備註。
    if (characterSlots?.pact) {
      extraNotes.push(`契約法術位：${characterSlots.pact.level} 環 ${characterSlots.pact.count} 個（短休或長休後恢復）。`);
    }
    if (remainingSpellRows.length > 0) {
      const remainingSpellText = remainingSpellRows
        // 可免費或隨意施放的法術在名稱後加「*」，次數見角色卡。
        .map((row) => `${getCanonicalSpell(row.spellId)?.nameZh || ''}(${row.level})${row.freeLabel ? '*' : ''}`)
        .join('、');
      extraNotes.push(`其他準備法術：${remainingSpellText}。`);
    }

    const spellNotesText = normalizeText(state['spell-notes']);
    const manualSpellbook = usesManualSpells(state);
    // 兼職（C7）：兼職的法師也有法術書。
    const showSpellbook = manualSpellbook || state.class === 'wizard' || getPdfClassEntries(state).some((entry) => entry.classId === 'wizard');
    const bookState = state.__wizardSpellbook;
    const bookIds = bookState?.version >= 2
      ? (manualSpellbook ? bookState.manualSpellIds : bookState.wizardSpellIds)
      : bookState?.spellIds;
    const bookStart = extraNotes.length;
    if (options.includeSpellbook !== false && showSpellbook && Array.isArray(bookIds)) {
      const bookSpells = [...new Set(bookIds)].map(getCanonicalSpell).filter(Boolean);
      addSpellbook('法術書', bookSpells, true);
    }
    if (options.includeSpellbook !== false && state.__userClassSpellbooks) {
      (globalScope.UserContent?.getActiveClassSpellbooks?.(state) || []).forEach(book => {
        const spells = (state.__userClassSpellbooks[book.id] || []).map(getCanonicalSpell).filter(Boolean);
        addSpellbook(book.name, spells, false);
      });
    }
    if (spellNotesText) {
      extraNotes.push(spellNotesText);
    }

    if (options.characterName) {
      payload.Name1 = normalizeText(options.characterName);
    }
    if (options.englishName) {
      payload.Name2 = normalizeText(options.englishName);
    }

    const gearExtraText = normalizeText(state['gear-extra']);
    if (gearExtraText) {
      extraNotes.push(`其他備註：${gearExtraText}`);
    }

    if (extraNotes.length) {
      payload.extra1 = normalizeUserTextForPdf(extraNotes.join('\n'));
    }

    if (books.length) {
      details.books = books;
      details.otherNotes = normalizeUserTextForPdf(extraNotes.filter((_, i) => i < bookStart || i >= bookStart + books.length).join('\n'));
    }

    // 橫式角色卡只有三個同調欄，依物品欄順序填入，攜帶物品仍照常列出全部。
    if (!official && Array.isArray(state.__inventory?.items) && globalScope.Inventory?.getLabel) {
      state.__inventory.items.filter(entry => entry?.magic && entry.attuned).slice(0, 3).forEach((entry, index) => {
        payload[`attunedItem${index + 1}`] = globalScope.Inventory.getLabel(entry, { plain: true });
      });
    }

    // 物品欄（標籤）排在攜帶物品自由文字之前。
    // 自訂物品只寫名稱（分享頁畫面上的「(自創)」不印，規劃 21.24）。
    const inventoryText = state.__inventory && typeof globalScope.Inventory?.formatText === 'function'
      ? globalScope.Inventory.formatText(state.__inventory, { plain: true }) : '';
    if (inventoryText) payload.equipment1 = [inventoryText, payload.equipment1].filter(Boolean).join('\n');
    payload.equipment1 = normalizeEquipmentListForPdf(payload.equipment1);
    // 攻擊列的名稱是畫面上的名稱：自訂物品在分享頁寫「名稱(自創)」，PDF 只寫名稱（規劃 21.24）。
    [['mainHand', 'attack-weap-name-1'], ['offHand', 'attack-weap-name-2']].forEach(([slot, field]) => {
      const catalog = globalScope.MagicItemCatalog;
      const value = String(state[slot] || '');
      if (!payload[field] || !catalog?.isUserItemName?.(value)) return;
      const shown = catalog.getShownName(value);
      const plain = catalog.getShownName(value, { plain: true });
      if (shown !== plain) payload[field] = String(payload[field]).split(shown).join(plain);
    });

    for (let slot = 1; slot <= 7; slot++) {
      const fieldName = `dmg_type_${slot}`;
      if (Object.prototype.hasOwnProperty.call(payload, fieldName)) {
        payload[fieldName] = formatDamageTypeForPdf(payload[fieldName]);
      }
    }

    if (official && details && details.books) payload.extra1 = details.otherNotes;
    return official ? convertPayloadToOfficialSheet(payload, state) : payload;
  }

  const OFFICIAL_ABILITY_FIELD_PREFIXES = Object.freeze({
    str: 'str', dex: 'dex', con: 'con', int: 'int', wis: 'wis', cha: 'chr'
  });

  const OFFICIAL_SKILL_FIELD_NAMES = Object.freeze({
    athletics: 'str-ath',
    acrobatics: 'dex-acr',
    sleightOfHand: 'dex-soh',
    stealth: 'dex-ste',
    arcana: 'int-arc',
    history: 'int-his',
    investigation: 'int-inv',
    nature: 'int-nat',
    religion: 'int-rel',
    animalHandling: 'wis-ah',
    insight: 'wis-ins',
    medicine: 'wis-med',
    perception: 'wis-per',
    survival: 'wis-sur',
    deception: 'chr-dec',
    intimidation: 'chr-thr',
    performance: 'chr-per',
    persuasion: 'chr-psu'
  });

  const OFFICIAL_DIRECT_FIELD_NAMES = Object.freeze({
    Name1: 'name',
    Background2: 'bg',
    Specie1: 'spiece',
    // The third-party template stores the class label in Subclass1 and the
    // subclass label in Class1; the official sheet uses visible names.
    Subclass1: 'class',
    Class1: 'sub',
    Level1: 'LV',
    AC1: 'AC',
    hp_max1: 'max',
    initiative1: 'initiative',
    speed1: 'speed',
    passivePerception1: 'passiv-dcp',
    proficiencyBonus1: 'pro',
    heroInspiration1: 'hero insp',
    chk_light1: 'light',
    chk_medium1: 'medium',
    chk_heavy1: 'heavy',
    chk_shld1: 'shld_pro',
    weaponsProficiency1: 'wp_pro',
    toolsProficiency1: 'tool_pro',
    classFeatures1: 'class-a-1',
    classFeatures2: 'class-a-2',
    specie_features1: 'speice-trat',
    feats1: 'feat-trat',
    spell_cast_attri1: 'cast_atri',
    spell_cast_Mod1: 'cast_m',
    spell_cast_DC1: 'cast_dc',
    spell_cast_toHit1: 'cast_hit',
    alignment1: 'Ali',
    language1: 'Lang',
    'cp-coin1': 'CP',
    'sp-coin1': 'SP',
    'gp-coin1': 'GP',
    'pp-coin1': 'PP'
  });

  // Translate the shared payload into the official sheet's field names. The
  // shared builder still owns every rule and text decision.
  function convertPayloadToOfficialSheet(payload, state) {
    const official = {};
    const copy = (sourceName, targetName) => {
      if (Object.prototype.hasOwnProperty.call(payload, sourceName)) {
        official[targetName] = payload[sourceName];
      }
    };

    Object.entries(OFFICIAL_DIRECT_FIELD_NAMES).forEach(([sourceName, targetName]) => {
      copy(sourceName, targetName);
    });

    Object.entries(OFFICIAL_ABILITY_FIELD_PREFIXES).forEach(([ability, prefix]) => {
      // Third-party names are swapped: `${ability}Mod1` holds the score.
      copy(`${ability}Mod1`, prefix);
      copy(`${ability}1`, `${prefix}-m`);
      copy(`${ability}SaveMod1`, `${prefix}-st`);
      copy(`${ability}SaveChk1`, `${prefix}-st-c`);
    });

    SKILL_ROWS.forEach((skill) => {
      const key = skill.modField.replace(/Mod\d$/, '');
      const targetName = OFFICIAL_SKILL_FIELD_NAMES[key];
      if (!targetName) return;
      copy(skill.modField, targetName);
      copy(skill.chkField, `${targetName}-c`);
    });

    for (let slot = 1; slot <= OFFICIAL_MAX_PDF_WEAPON_ROWS; slot++) {
      copy(`attack-weap-name-${slot}`, `attack-wp-name${slot}`);
      copy(`toHit${slot}`, `tohit${slot}`);
      copy(`dmg_type_${slot}`, `dmg-type${slot}`);
      copy(`wp-note-${slot}`, `note${slot}`);
    }

    for (let level = 1; level <= 9; level++) {
      copy(`spell-level-${level}`, `lvl-${level}`);
    }

    OFFICIAL_SPELL_ROW_SUFFIXES.forEach((suffix, index) => {
      const row = index + 1;
      copy(`sp-level-${row}`, `sp${suffix}`);
      copy(`sp-name-${row}`, `spn-${suffix}`);
      copy(`sp-cast-time-${row}`, `spt-${suffix}`);
      // The template names only the first range field without a hyphen.
      copy(`sp-range-${row}`, row === 1 ? 'spr1' : `spr-${suffix}`);
      copy(`sp-c-${row}`, `chk-c${suffix}`);
      copy(`sp-r-${row}`, `chk-r${suffix}`);
      copy(`sp-m-${row}`, `chk-m${suffix}`);
      copy(`note${row}`, `spnt-${suffix}`);
    });

    official.size = normalizeText(state['character-size']);
    official.shld = hasEffectiveShieldForPdf(state);
    const hitDie = normalizeText(payload.hp_dice_max1);
    const levelNumber = getSelectedLevelNumber(state.level);
    official['max-hd'] = hitDie ? `${levelNumber || ''}d${hitDie}` : '';
    // 兼職（C7）：同種合併、照職業順序「5d12+5d8」（骰式用半形加號）。
    const hitDiceGroups = getPdfClassEntries(state).length > 1 ? getPdfHitDiceGroups(state) : [];
    if (hitDiceGroups.length) official['max-hd'] = hitDiceGroups.map((group) => `${group.count}d${group.die}`).join('+');
    // The official sheet has no notes field, so notes follow the equipment.
    official.Equip = [payload.equipment1, payload.extra1]
      .map(normalizeText)
      .filter(Boolean)
      .join('\n');

    return official;
  }

  globalScope.PDF_FIELD_MAP = {
    DIRECT_FIELD_MAP,
    CHECKBOX_FIELD_MAP,
    SKILL_ROWS
  };
  globalScope.buildPdfFieldPayload = buildPdfFieldPayload;
})(window);
