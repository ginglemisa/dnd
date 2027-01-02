(function attachPdfFieldMap(globalScope) {
  // 職業機制資料（class-content.generated.js 的 classRules，由 content/ 的職業內容檔產生）。
  function getClassRules(classKey) {
    const rules = typeof classRules !== 'undefined' ? classRules : (globalScope.classRules || {});
    return Object.hasOwn(rules, classKey) ? rules[classKey] : null;
  }

  function getClassFeatureRules(classKey, state) {
    return globalScope.getClassFeatureRules?.(classKey, state?.subclass, state ? state.__userContentPicks || {} : undefined) || [];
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
  function getClassFeatureHeading(feature, classKey, landscapeSummary = false) {
    const rules = getClassRules(classKey);
    const subclass = feature.subclass ? rules?.subclasses.find((item) => item.id === feature.subclass) : null;
    if (landscapeSummary && feature.pdfHeading) return `等級 ${feature.level}：${feature.pdfHeading}`;
    const suffix = (landscapeSummary && subclass?.pdfName) || subclass?.shortName;
    return `等級 ${feature.level}：${feature.name}${suffix ? `（${suffix}）` : ''}`;
  }

  function getClassFeatureHeadings(classKey, levelLimit, state, landscapeSummary) {
    const limit = Number.parseInt(levelLimit, 10);
    return [...new Set(getClassFeatureRules(classKey, state)
      .filter((feature) => feature.type !== 'subclass' && !(Number.isFinite(limit) && feature.level > limit))
      .map((feature) => getClassFeatureHeading(feature, classKey, landscapeSummary)))];
  }

  // 選項與下拉選擇卡片：勾選的選項接在標題後（「／選項」）。短休或長休可改選的選項（changeOn）與給予專長的選項不列。
  function getClassFeatureChoiceSpecs(classKey, state, landscapeSummary) {
    const derived = getClassFeatureRules(classKey, state).flatMap((feature) => {
      const heading = getClassFeatureHeading(feature, classKey, landscapeSummary);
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
  function getPdfEntrySubclassLabel(entry, { short = false, summary = false } = {}) {
    const subclass = getClassRules(entry.classId)?.subclasses?.find((item) => item.id === entry.subclassId);
    return (summary && subclass?.pdfName) || (short && subclass?.shortName) || subclass?.name || '';
  }

  // 職業的一字簡稱（兼職的職業欄「蠻5/武3」，使用者 12-02）：職業內容檔的 shortName.pdf；沒寫時（私人職業）退回
  // getClassShortName(, 'narrow')（它沒有簡稱時就是全名）。
  function getPdfClassShortName(classId) {
    return getClassRules(classId)?.shortName?.pdf || globalScope.getClassShortName?.(classId, 'narrow') || getClassLabel(classId);
  }

  // 兼職不另列總覽時，摘要與詳頁標題都列生命骰。摘要過長時仍可在詳頁逐職核對。
  function getPdfClassHeading(entry, details) {
    const title = `${getClassLabel(entry.classId)} ${entry.level} 級`;
    const die = details?.classes.length > 1 && !details.hasOverview && getHitDieByClass(entry.classId);
    return die ? `${title}｜${entry.level}d${die}` : title;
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
    // 兼職取得的指名武器（起始職業的已在 profile 文字裡）：已熟練整類或已列名的不重列。
    const covered = name => {
      const category = (globalScope.EQUIPMENT_WEAPON_DEFINITIONS || []).find(weapon => weapon.name === name)?.category;
      return starting.items?.includes(name) || categories.includes(category) || addedCategories.has(category);
    };
    const joinedItems = multiclass.flatMap((weapons) => weapons.items || []).filter(name => !covered(name));
    const items = [...new Set([...joinedItems, ...(pdfUserGrants?.weaponItems || []).map(item => /^user-item-/u.test(item)
      ? (globalScope.MagicItemCatalog?.get?.(item) ? globalScope.MagicItemCatalog.getShownName(globalScope.MagicItemCatalog.getDisplayName(item, {}), { plain: true }) : '') : item)])];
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
    const slot = key => Number.parseInt(key.split('-').at(-1), 10) || 1;
    const classToolKeys = Object.keys(state)
      .filter((key) => classFields.has(key) || /^(?:bard-instrument|monk-tool-proficiency)-\d+$/.test(key)
        || /^(?:druid|rogue)-fixed-tool-proficiency$/.test(key))
      .sort((a, b) => slot(a) - slot(b));
    // 背景與玩家新增的工具（含第 2 項背景工具與自填名稱）在前，接著職業的。
    return (globalScope.getStateToolNames?.(state) || []).map(normalizeText)
      .concat(classToolKeys
        .map((key) => normalizeText(state[key])))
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

  // 直式有對應欄位，橫式同一份文字交給詳頁排版，不佔用裝備或玩家筆記欄。
  function getPdfProfileFields(state) {
    return {
      APP: normalizeUserTextForPdf(state['character-appearance']),
      BG_AND_PER: normalizeUserTextForPdf(state['character-story'])
    };
  }

  function normalizeEquipmentListForPdf(rawText) {
    return normalizeText(rawText).replace(/\r/g, '').replace(/\t/g, ' ')
      .split(/\n+/)
      .map((line) => line.split('、').map((item) => item.trim()).filter(Boolean).join('、'))
      .filter(Boolean)
      .join('\n');
  }

  // 基本語言印在 PDF 時只有通用手語改寫成「手語」，其他照語言清單（sheet-utils.js）的名稱。
  const PDF_BASE_LANGUAGE_LABELS = Object.freeze({
    'common-sign': '手語'
  });

  // 生效格子裡的基本語言（收起的格子不印，自填印打的字）。value 是語言身分，見 sheet-proficiencies.js。
  function getBaseLanguagesForPdf(state) {
    return (globalScope.getStateBaseLanguages?.(state) || [])
      .map(({ value, label }) => ({ value, text: PDF_BASE_LANGUAGE_LABELS[value] || label }));
  }

  // 依語言身分去重後才換成各模板的文字：基本語言的「手語」和職業、來源給的「通用手語」是同一種。
  // others 是職業與來源給的語言名稱。同一種保留先出現的寫法。
  function joinLanguagesForPdf(base, others, separator) {
    const languages = new Map();
    [...base, ...others.filter(Boolean).map(text => ({ value: globalScope.getLanguageKeyForName?.(text) || text, text }))]
      .forEach(({ value, text }) => { if (!languages.has(value)) languages.set(value, text); });
    return [...new Set(languages.values())].join(separator);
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

  function insertSelectedClassFeatureChoices(lines, classKey, state, landscapeSummary) {
    const specs = getClassFeatureChoiceSpecs(classKey, state, landscapeSummary);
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
        const classSource = !state.__spellManagement.manual && (!entry.spellSource ||
          (globalScope.TabletopSpells?.logic?.isClassSpell?.(entry) ?? ['class', 'subclass'].includes(entry.spellSource)));
        const list = entry.spellSource === 'magic-initiate' && MAGIC_INITIATE_CLASS_LABELS[classKey];
        const sourceLabel = list ? `魔法學徒（${list}）` : entry.sourceLabel;
        return [{ idx, level: spell.level, classKey, classSource, spellId, sourceLabel, spellSource: entry.spellSource, racial: entry.spellSource === 'race',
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
    'ray-of-frost': Object.freeze({ name: '冷凍射線', mode: 'attack', dmg: '1d8 冷凍', dmg5: '2d8 冷凍', dmg11: '3d8 冷凍', dmg17: '4d8 冷凍', note: '60呎 減速10呎' }),
    'poison-spray': Object.freeze({ name: '毒霧噴射', mode: 'attack', dmg: '1d12 毒素', dmg5: '2d12 毒素', dmg11: '3d12 毒素', dmg17: '4d12 毒素', note: '30呎' }),
    'starry-wisp': Object.freeze({ name: '流光閃靈', mode: 'attack', dmg: '1d8 光耀', dmg5: '2d8 光耀', dmg11: '3d8 光耀', dmg17: '4d8 光耀', note: '60呎 微光10呎 隱形無效' }),
    'chill-touch': Object.freeze({ name: '幽冥之觸', mode: 'attack', dmg: '1d10 黯蝕', dmg5: '2d10 黯蝕', dmg11: '3d10 黯蝕', dmg17: '4d10 黯蝕', note: '觸及 至下回末無法回血' }),
    'sorcerous-burst': Object.freeze({ name: '術法衝擊', mode: 'attack', dmg: '1d8自選', dmg5: '2d8自選', dmg11: '3d8自選', dmg17: '4d8自選', note: '120呎 擲8加骰' }),
    'vicious-mockery': Object.freeze({ name: '惡言相加', mode: 'save', dmg: '1d6 精神', dmg5: '2d6 精神', dmg11: '3d6 精神', dmg17: '4d6 精神', note: '60呎感知豁免 下次攻擊劣勢' }),
    'sacred-flame': Object.freeze({ name: '聖火術', mode: 'save', dmg: '1d8 光耀', dmg5: '2d8 光耀', dmg11: '3d8 光耀', dmg17: '4d8 光耀', note: '60呎/敏捷豁免' }),
    'shocking-grasp': Object.freeze({ name: '電爪', mode: 'attack', dmg: '1d8 閃電', dmg5: '2d8 閃電', dmg11: '3d8 閃電', dmg17: '4d8 閃電', note: '觸及 不能藉機攻擊' }),
    'acid-splash': Object.freeze({ name: '酸液飛濺', mode: 'save', dmg: '1d6 強酸', dmg5: '2d6 強酸', dmg11: '3d6 強酸', dmg17: '4d6 強酸', note: '60呎敏捷豁免 半徑5呎' }),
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
    'produce-flame': Object.freeze({ name: '燃火術', mode: 'attack', dmg: '1d8 火焰', dmg5: '2d8 火焰', dmg11: '3d8 火焰', dmg17: '4d8 火焰', note: '60呎 附贈照明 動作投擲' }),
    'eldritch-blast': Object.freeze({ name: '魔能爆', mode: 'attack', dmg: '1d10 力場', note: '120呎', note5: '120呎/2束分別攻擊', note11: '120呎/3束分別攻擊', note17: '120呎/4束分別攻擊' })
  });

  // 只用這筆戲法所屬職業的等級與勾選。從牧師法表選來的聖火術也可能是聖騎士法術。
  function shouldApplyPotentSpellcasting(row, state) {
    const owner = getPdfClassState(state, row.classKey);
    if (!owner || getSelectedLevelNumber(owner.level) < 7 || !getSpellCatalog()?.hasDamageOutcome?.(row.spellId)) return false;
    return (owner.class === 'cleric' && owner['cleric-blessed-strikes-potent-spellcasting'] === true)
      || (owner.class === 'druid' && owner['druid-elemental-fury-potent-spellcasting'] === true);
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

  // 擴充內容沿用跑團的等級、傷害、攻擊與豁免資料。多段或需另選效果的法術保留在法術表。
  function getCatalogDamageCantripConfig(row, state) {
    const catalog = getSpellCatalog();
    const outcomes = catalog?.getCastMetadata?.(row.spellId)?.outcomes;
    if (!outcomes?.length || outcomes.some(item => item.kind !== 'damage' || item.damageTypes || item.abilityModifier)) return null;
    const byHealth = outcomes.length === 2 && ['full', 'injured'].every(key => outcomes.some(item => item.targetHealth === key));
    if (!byHealth && (outcomes.length !== 1 || outcomes[0].targetHealth)) return null;
    const characterLevel = getSelectedLevelNumber(getPdfTotalLevelText(state)) || 1;
    const resolve = targetHealth => {
      const rolls = catalog.resolveCastOutcomes(row.spellId, { characterLevel, targetHealth });
      return rolls.length === 1 && rolls[0].expression ? rolls[0] : null;
    };
    const base = resolve('full');
    if (!base || !base.damageTypeLabel) return null;
    const injured = byHealth && resolve('injured');
    if (byHealth && (!injured || injured.attack !== base.attack || injured.save !== base.save
      || injured.onSuccess !== base.onSuccess || injured.damageType !== base.damageType)) return null;
    const save = base.save && globalScope.CharacterAbilityLabels?.[base.save];
    if (!save && base.attack !== 'spell') return null;
    const header = getSpellRowHeader(row);
    return {
      name: getCanonicalSpell(row.spellId).nameZh, mode: save ? 'save' : 'attack',
      dmg: `${base.expression} ${base.damageTypeLabel}`, injuredDamage: injured?.expression,
      note: [[header.range, save && `${save[0]}豁`, base.attackMode === 'melee' && '近戰'].filter(Boolean).join(header.range === '自身' ? ' ' : ''),
        base.onSuccess === 'half' && '成功減半', header.pdfAttackNote].filter(Boolean).join(' ')
    };
  }

  // 一次法術攻擊或豁免的傷害骰才可忠實放進單列，其餘留在法術欄。
  function getCustomDamageCantripConfig(row, state, castingRows) {
    const spell = globalScope.UserContent?.getSpellRecord?.(row.spellId);
    if (spell?.level !== 0 || spell.resolution?.length !== 1 || row.castAbility) return null;
    const characterLevel = getSelectedLevelNumber(getPdfTotalLevelText(state)) || 1;
    let resolution = spell.resolution;
    if (resolution[0].effect?.amountFormula || resolution[0].check?.dcFormula) {
      // 匯出讀取同一列的施法來源與匯出當時的有效屬性，不回頭讀取畫面或其他角色。
      const caster = row.caster || castingRows.find(entry => row.racial ? entry.racial : entry.classId === row.classKey);
      const read = raw => {
        const text = normalizeText(raw).replace(/−/gu, '-');
        return /^[+-]?\d+$/u.test(text) ? Number(text) : null;
      };
      const values = { 等級: characterLevel, 熟練: getProficiencyBonusNumberByLevel(characterLevel), 法術環階: 0,
        法術DC: read(caster ? caster.saveDc : state['spell-save-dc']), 法術命中: read(caster ? caster.attack : state['spell-attack-bonus']) };
      for (const [id, name] of Object.entries(globalScope.CharacterAbilityLabels || {})) {
        values[name + '值'] = read(state[id]);
        values[name] = getAbilityModifierNumber(state[id]);
        values[name + 'DC'] = values[name] == null ? null : 8 + values.熟練 + values[name];
      }
      const result = globalScope.UserContent.resolveFormulaSteps(resolution, spell, values, { spellLevel: 0, snapshot: true });
      if (!result.ok) return null;
      resolution = result.steps;
    }
    const steps = globalScope.TabletopResolution?.resolveSpellSteps(resolution, { spellLevel: 0, characterLevel, effectiveLevel: 0 });
    if (steps?.length !== 1) return null;
    const { effect, check, onSuccess, label, detail } = steps[0];
    if (effect?.kind !== 'damage' || !effect.formula || effect.add || effect.target === 'self'
      || effect.text || effect.min !== undefined || label || detail) return null;
    const mode = check?.kind || 'direct';
    if (mode === 'attack' && (check.attack !== 'spell' || check.bonus !== undefined
      || (check.ability && check.ability !== 'spellcasting' && check.ability !== 'current'))) return null;
    const formulaDc = spell.resolution[0].check?.dcFormula && Number.isInteger(check?.dc);
    if (mode === 'target-save' && ((!formulaDc && check.dc?.source !== 'spell') || check.abilities.length !== 1)) return null;
    if (!['attack', 'target-save'].includes(mode)) return null;
    const catalog = getSpellCatalog();
    const type = catalog.damageTypeLabels?.[effect.damageType] || effect.damageType;
    const ability = mode === 'target-save' ? globalScope.CharacterAbilityLabels?.[check.abilities[0]] : '';
    if (mode === 'target-save' && !ability) return null;
    return { name: spell.nameZh, mode: mode === 'target-save' ? 'save' : mode, custom: true, damageType: effect.damageType,
      ...(formulaDc ? { dc: check.dc } : {}),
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
      return `${type ? '' : bonus.label}一次${type}傷害${formatFormulaModifier(bonus.value)}`;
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

    let injuredDamage = config.injuredDamage;
    const addModifier = value => {
      if (!Number.isFinite(value) || value === 0) return;
      const append = text => text.replace(/^(\d+d\d+)/, `$1${formatFormulaModifier(value)}`);
      damage = append(damage);
      if (injuredDamage) injuredDamage = append(injuredDamage);
    };
    if (shouldApplyPotentSpellcasting(row, state)) {
      addModifier(getAbilityModifierNumber(state.wis));
    }

    // 條件同跑團施法：只加在契術師來源的戲法上；同一戲法另有其他職業來源的列不加。
    if (row.classKey === 'warlock' && getAgonizingBlastCantripIds(state).has(spellId)) {
      addModifier(getAbilityModifierNumber(state.cha));
    }

    return {
      damage,
      note: [pickTier('note') || config.note, injuredDamage && `未滿血${injuredDamage}`,
        ...getOnceDamageNotes(config, row, state)].filter(Boolean).join(' ')
    };
  }

  function isWeaponRowEmpty(payload, slot) {
    return ['attack-weap-name-', 'toHit', 'dmg_type_', 'wp-note-']
      .every(prefix => !normalizeText(payload[prefix + slot]));
  }

  // 職業提供的臨時攻擊和傷害戲法共用剩餘列。手填的命中、傷害或備註即使沒有名稱也要保留。
  function fillTemporaryAttackAndGetFreeRows(payload, state, options, maxSlots) {
    const slots = Array.from({ length: maxSlots }, (_, i) => i + 1);
    const free = slots.filter(slot => isWeaponRowEmpty(payload, slot));
    const attack = globalScope.Soulknife?.pdfAttack?.(state, {
      bonuses: options.temporaryWeaponBonuses,
      hasShield: hasEffectiveShieldForPdf,
      proficiency: getProficiencyBonusNumberByLevel(getPdfTotalLevelText(state)),
      modifier: getAbilityModifierNumber
    });
    if (attack && free.length && !slots.some(slot => normalizeText(payload[`attack-weap-name-${slot}`]) === attack.name)) {
      const slot = free.shift();
      payload[`attack-weap-name-${slot}`] = attack.name;
      payload[`toHit${slot}`] = attack.hit;
      payload[`dmg_type_${slot}`] = attack.damage;
      payload[`wp-note-${slot}`] = attack.note;
    }
    return free;
  }

  function getFullPdfSpellSource(row) {
    const label = normalizeText(row.sourceLabel).replace(/^來源[：:]\s*/u, '');
    return (label && label !== '職業' ? label : getClassLabel(row.classKey)) || (row.racial ? '種族' : '自選');
  }

  // 只縮短能確認來源的標籤。祈喚、房規等名稱內的括號及施法總覽的完整法表都保留。
  function getPdfSpellSource(row, state) {
    if (row.spellSource === 'magic-initiate') return '魔法學徒';
    const label = getFullPdfSpellSource(row);
    if (row.racial) {
      const race = globalScope.getRaceRules?.(state.race)?.name;
      if (race && (label === '種族' || label.startsWith(`${race}（`))) return race;
    }
    if (row.spellSource === 'subclass') {
      return getClassRules(row.classKey)?.subclasses?.find(item => item.name === label)?.pdfName || label;
    }
    return label;
  }

  // 攻擊列與法術表共用同一組來源，當中一筆因空間不足留在法術表也能辨別。
  function assignPdfSpellSources(rows, state, castingRows) {
    const groups = new Map();
    for (const row of rows) {
      row.pdfSource = getPdfSpellSource(row, state);
      const name = getCanonicalSpell(row.spellId)?.nameZh || row.spellId;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(row);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const labels = group.map(row => row.pdfSource);
      const used = new Set();
      group.forEach((row, index) => {
        if (labels.indexOf(row.pdfSource) !== labels.lastIndexOf(row.pdfSource)) {
          const ability = row.castAbility || (row.classSource && castingRows.find(c => c.classId === row.classKey)?.ability)
            || state['spellcasting-ability'];
          row.pdfSource += ` ${SPELL_CAST_ABILITY_LABELS[ability] || index + 1}`;
        }
        if (used.has(row.pdfSource)) row.pdfSource += ` ${index + 1}`;
        used.add(row.pdfSource);
        row.attackSource = row.pdfSource;
      });
    }
  }

  function fillSpellcastingFields(payload, state, castingRows, spellRows, details) {
    const classKey = normalizeText(state.class);
    const main = { ability: state['spellcasting-ability'], modifier: state['spell-adjustment'],
      saveDc: state['spell-save-dc'], attack: state['spell-attack-bonus'] };
    const entries = globalScope.getCharacterCasterEntries?.(state, { blank: 0 });
    const primaryCaster = !entries || entries.some(entry => entry.classId === classKey);
    // 正式施法職業即使數值相同也要分列名額。欄位待選時保留其位置，不取用其他職業的數字。
    const classes = (entries || []).map(entry => {
      const row = entry.classId === classKey ? main : castingRows.find(item => item.classId === entry.classId);
      const ability = row?.ability || globalScope.getCharacterSpellcastingAbility?.(entry.classId, state);
      return { ...row, classId: entry.classId, name: getClassLabel(entry.classId) || entry.classId,
        ability: SPELL_CAST_ABILITY_LABELS[ability] || '',
        cantrips: globalScope.getClassCantripLimit?.(entry), prepared: globalScope.getPreparedSpellLimit?.(entry) };
    });
    const features = [], feats = [];
    const races = castingRows.filter(row => row.racial).map(row =>
      ({ ...row, name: payload.Specie1 || '種族', ability: SPELL_CAST_ABILITY_LABELS[row.ability] }));
    const common = { ...main, name: '其他來源', ability: SPELL_CAST_ABILITY_LABELS[main.ability] };
    if (!primaryCaster && common.ability && state.__spellManagement?.manual) features.push(common);
    for (const row of spellRows) {
      const entry = state.__spellManagement?.entries?.[row.idx];
      if (row.racial) {
        // 血統另選時不用主列，若未選則只沿用該種族允許的屬性。
        const choices = globalScope.getRaceRules?.(state.race)?.castAbilityChoices;
        if (!races.length && common.ability && (!row.castAbility || row.castAbility === main.ability)
          && (!choices || choices.includes(main.ability))) races.push({ ...common, name: payload.Specie1 || '種族' });
        continue;
      }
      if (row.classSource && !row.castAbility && classes.some(c => c.classId === row.classKey)) continue;
      // 來源指定的屬性沿用跑團數字（含物品和效果）。與主列相同時 getEntryCastNumbers 回傳 null。
      const cast = row.castAbility && globalScope.TabletopSpells?.getEntryCastNumbers?.(entry);
      if (cast && cast.attackBonus != null && cast.saveDc != null) {
        row.caster = { name: getFullPdfSpellSource(row), ability: SPELL_CAST_ABILITY_LABELS[cast.ability],
          modifier: globalScope.formatSignedValue(cast.modifier), saveDc: String(cast.saveDc),
          attack: globalScope.formatSignedValue(cast.attackBonus) };
      }
      const source = row.caster || (!primaryCaster && common.ability && (!row.castAbility || row.castAbility === main.ability) && common);
      if (!source) continue;
      if (entry?.sourceTag === '種族') races.push(source);
      else if (entry?.spellSource === 'magic-initiate' || entry?.sourceTag === '專長') feats.push(source);
      else features.push(source);
    }
    // 先取主職、依加入順序的施法兼職，才取特性、種族、專長。僅有一組數字的單職直接印在原欄位。
    const casters = [...classes];
    for (const row of [...features, ...races, ...feats]) {
      if (!casters.some(item => item.ability === row.ability && item.modifier === row.modifier
        && item.saveDc === row.saveDc && item.attack === row.attack)) casters.push(row);
    }
    if (primaryCaster) {
      payload.spell_cast_attri1 = common.ability || payload.spell_cast_attri1;
    } else {
      const fallback = casters.find(row => row.ability);
      payload.spell_cast_attri1 = fallback?.ability || '';
      payload.spell_cast_Mod1 = fallback?.modifier || '';
      payload.spell_cast_DC1 = fallback?.saveDc || '';
      payload.spell_cast_toHit1 = fallback?.attack || '';
    }
    if (details) details.casters = casters;
  }

  // 回傳實際寫進第一頁武器列的戲法，第二頁法術欄據此略過；列不下的戲法不在其中。
  function fillDamageCantripsToWeaponRows(payload, spellRows, state, freeSlots, castingRows = [], separateSources = false) {
    const placed = new Set();
    const cantripRows = spellRows.filter((row) => row.level === 0);
    if (!cantripRows.length) return placed;

    const attackBonus = normalizeText(state['spell-attack-bonus']);
    const saveDc = normalizeText(state['spell-save-dc']);

    for (const row of cantripRows) {
      if (!freeSlots.length) break;
      const config = DAMAGE_CANTRIP_EXPORT_MAP[row.spellId] || getCatalogDamageCantripConfig(row, state)
        || getCustomDamageCantripConfig(row, state, castingRows);
      if (!config) continue;
      const caster = row.caster || (row.racial ? castingRows.find(entry => entry.racial)
        : (config.custom || (row.classSource && !row.castAbility)) && castingRows.find(entry => entry.classId === row.classKey));
      // 缺少血統數值時只列在法術欄，避免在武器欄誤用主列命中與 DC。
      if (row.racial && !caster) {
        const primary = state['spellcasting-ability'];
        const choices = globalScope.getRaceRules?.(state.race)?.castAbilityChoices;
        if (choices && (!choices.includes(primary) || (row.castAbility && row.castAbility !== primary))) continue;
      }
      if (config.custom && row.classKey && row.classKey !== state.class && !caster) continue;
      const exportValues = getDamageCantripExportValues(config, row, state, caster);

      const slot = freeSlots.shift();
      payload[`attack-weap-name-${slot}`] = config.name;
      const rowSaveDc = config.dc !== undefined ? String(config.dc) : caster ? normalizeText(caster.saveDc) : saveDc;
      payload[`toHit${slot}`] = config.mode === 'save'
        ? (rowSaveDc ? `DC${rowSaveDc}` : 'DC')
        : caster ? normalizeText(caster.attack) : attackBonus;
      payload[`dmg_type_${slot}`] = exportValues.damage;
      payload[`wp-note-${slot}`] = exportValues.note;
      if (separateSources) {
        payload[`wp-note-${slot}`] = [row.attackSource, exportValues.note, row.freeLabel].filter(Boolean).join(' | ');
      }
      placed.add(separateSources ? row : row.spellId);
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
    // 熟練沿用角色卡的總等級（留白時視為 1 級）與魔法物品加值。只展開內容檔的效果，保留玩家自訂的名稱。
    const width = getPdfTextSpecs(options).feats1.maxUnitsPerLine;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].replace(/\{(proficiency|proficiencyTimesTen|doubleLevel)\}/gu, (_, key) => {
        if (key === 'doubleLevel') {
          const level = globalScope.getCharacterTotalLevel(state, { withoutClass: true, blank: 0 });
          return level ? String(level * 2) : '等級×2';
        }
        const bonus = getProficiencyBonusNumberByLevel(globalScope.getCharacterTotalLevel(state, { withoutClass: true }));
        if (key === 'proficiencyTimesTen') return bonus === null ? '熟×10' : String(bonus * 10);
        return bonus === null ? '熟' : String(bonus);
      });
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
    const titles = otherFeats.map((entry) => getFeatPdfTitle(entry, options));
    // 橫式列印版依實際欄寬逐行量字。先保留完整標題，避免估算換行把尾端括註拆開。
    if (options.outputMode === 'compact' && options.landscapeDetails && !isOfficialSheet(options)) {
      options.landscapeDetails.featLines = { detailed: detailedLines, brief: [...effects, ...titles] };
    }
    const detailedResult = wrapTextForPdfWithOverflow(
      detailedLines.join('\n'), featSpec
    );
    if (!detailedResult.truncated) {
      return { text: detailedResult.text, overflowTitles: [] };
    }

    // 空間不足時只縮減其他專長，起始專長的效果仍排在最前面。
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

  // 僅看這次匯出的快照，不讀目前正在操作的角色。裝備欄與物品欄通常指同一件，
  // 先用存檔的實例對應，再用目錄的完整裝備名稱。自由文字及暫缺作品都不反查。
  function collectPdfMagicItems(state) {
    const catalog = globalScope.MagicItemCatalog;
    const inventory = globalScope.Inventory;
    if (!catalog || !inventory) return [];
    const saved = state.__inventory;
    const rows = [];
    for (const entry of Array.isArray(saved?.items) ? saved.items : []) {
      const rule = entry?.magic ? catalog.get(entry.magic.id)
        : entry?.itemId && catalog.getByEquipmentName(entry.itemId);
      if (!rule) continue;
      const selection = inventory.getMagicSelection(entry) || {};
      // 一般商店的藥水和卷軸只存裝備品名，等級由一般款或卷軸上的法術決定。
      if (!entry.magic) {
        for (const option of rule.options) {
          const value = option.id === 'spellLevel' ? inventory.getScrollSpellLevel(entry)
            : option.choices.find(choice => choice.omitInName)?.value;
          if (value != null) selection[option.id] = value;
        }
      }
      rows.push({ entry: { ...entry, quantity: entry.quantity ?? 1 }, rule, selection });
    }
    // 忽略標籤識別碼、數量與取得方式，位置、同調、形態、充能與儲法有別就分列。
    const instanceKey = ({ uid, quantity, source, ...instance }) => JSON.stringify(instance);
    const slots = { mainHand: state.mainHand, offHand: state.offHand, armor: state.armor };
    if (state.offHandAsMain && state.main2Shield) slots.shield = state.main2ShieldItem;
    // 先綁定所有明確指定的位置，避免同名的另一手搶先配對。
    for (const slot of Object.keys(slots)) {
      const uid = saved?.equipped?.[slot];
      const row = uid && rows.find(row => row.entry.uid === uid);
      if (row) row.entry.slot = slot;
    }
    for (const [slot, name] of Object.entries(slots)) {
      if (!name || saved?.equipped?.[slot] || rows.some(row => row.entry.slot === slot)) continue;
      const match = catalog.resolveEquipmentName(name);
      if (!match) continue;
      const candidates = rows.filter(({ entry, rule, selection }) => !entry.slot && !entry.worn
        && rule.id === match.id && catalog.getDisplayName(rule.id, selection) === name);
      const carried = candidates.filter(row => !row.entry.in);
      const possible = carried.length ? carried : candidates;
      const target = possible[0];
      // 純存檔不一定記錄同名物品中拿了哪一件。狀態不同時不可把位置配給第一件。
      if (possible.some(row => instanceKey(row.entry) !== instanceKey(target.entry))) {
        for (const row of possible) (row.possibleSlots ||= []).push(slot);
        continue;
      }
      if (target && target.entry.quantity === 1) {
        target.entry.slot = slot;
        continue;
      }
      // 舊存檔可能只記裝備欄，或一疊仍未拆出裝備中的那一件。
      if (target) target.entry.quantity--;
      const { base, ...options } = match.selection;
      rows.push({ rule: catalog.get(match.id), selection: match.selection,
        entry: { slot, quantity: 1, itemId: base, magic: { id: match.id, ...options } } });
    }
    const grouped = new Map();
    for (const row of rows) {
      const key = instanceKey(row.entry);
      if (grouped.has(key)) grouped.get(key).entry.quantity += row.entry.quantity;
      else grouped.set(key, row);
    }
    return [...grouped.values()];
  }

  // 只有目錄產生的 HTML 進入未掛載的 template。自訂物品沿用唯讀說明，
  // 玩家文字不當 HTML 解析。表格逐列保留欄界，避免骰表與效果黏成一串。
  async function pdfMagicDescription(rule) {
    const catalog = globalScope.MagicItemCatalog;
    const template = document.createElement('template');
    if (catalog.isUserItemId(rule.id)) {
      globalScope.UserContent?.renderUserItemDetail?.(template.content, rule.id, { readOnly: true, print: true });
    } else {
      let description;
      try {
        description = await catalog.getText(rule.id);
      } catch {
        return '物品說明載入失敗，請稍後重新匯出。';
      }
      if (!description?.html) return '物品說明暫缺。';
      template.innerHTML = description.html;
    }
    const block = template.content;
    block.querySelectorAll('script, style, template, [hidden], iframe, object').forEach(node => node.remove());
    block.querySelectorAll('tr').forEach(row => {
      row.replaceWith([...row.cells].map(cell => cell.textContent.trim()).join(' ｜ ') + '\n');
    });
    block.querySelectorAll('p, li, h3, h4, h5, caption, br, div').forEach(node => node.after('\n'));
    return pdfDetailLines(block.textContent);
  }

  async function buildPdfMagicItemDetails(state) {
    const rows = collectPdfMagicItems(state);
    if (!rows.length) return [];
    const catalog = globalScope.MagicItemCatalog;
    const inventory = globalScope.Inventory;
    const categories = new Map(catalog.getCategories().map(item => [item.id, item.label]));
    const slots = { mainHand: '主手', offHand: state.offHandAsMain ? '主手 2' : '副手', armor: '護甲', shield: '主手 2 的盾牌' };
    const descriptions = new Map();
    // 同一次匯出共用說明檔的載入結果。網路失敗不為每一件物品重試。
    for (const { rule } of rows) {
      if (!descriptions.has(rule.id)) descriptions.set(rule.id, pdfMagicDescription(rule));
    }
    const items = [];
    for (const { entry, rule, selection, possibleSlots } of rows) {
      const { id, attunement } = rule;
      const title = inventory.getLabel(entry, { plain: true });
      const rarity = catalog.getRarityLabel(catalog.getRarity(id, selection)) || rule.rarityText || '稀有度不定';
      const need = !attunement ? '無需同調' : attunement === true ? '需同調' : `需${attunement}同調`;
      const kind = [categories.get(rule.category), rarity, need].filter(Boolean).join(' ｜ ');
      const equipment = slots[entry.slot] ? '已裝備（' + slots[entry.slot] + '）'
        : possibleSlots ? `${possibleSlots.map(slot => slots[slot]).join('、')}有同名物品，裝備狀態待確認`
        : entry.worn ? '已穿戴' : entry.ammo ? '已裝備（彈藥）' : catalog.isWearable(id) ? '未穿戴'
        : rule.base || catalog.isHandHeld(id) ? '未裝備' : '攜帶中';
      const status = [`數量 ${entry.quantity}`, equipment, attunement && (entry.attuned ? '已同調' : '未同調')].filter(Boolean).join(' ｜ ');
      const base = catalog.getShownName(selection.base || rule.base?.fixed, { plain: true });
      const form = catalog.getForm(id, selection);
      const pools = inventory.getCharges(entry);
      const charges = pools.map(pool => `${pool.label} ${pool.left}/${pool.max}（${catalog.getRecoverText(pool) || '用完不恢復'}）`);
      // 房規的能力和可施放法術獨立於文字說明。內建物品本文已含使用規則。
      const actions = catalog.isUserItemId(id) ? catalog.getActions(id).map(action => {
        const pool = pools.find(pool => pool.id === action.pool);
        const cost = Array.isArray(action.cost) ? action.cost.join('～') : action.cost || 1;
        const expense = pool ? `（消耗 ${cost} ${pool.label}）` : '';
        if (action.spell) {
          const spell = globalScope.SpellCatalog?.getItemSpell?.(action.spell);
          const level = action.level ? `（${action.level} 環）` : '';
          const stats = action.stats === 'yours' ? '使用你的施法數值'
            : `豁免 DC ${action.saveDc}、法術攻擊 ${action.attackBonus >= 0 ? '+' : ''}${action.attackBonus}`;
          return spell ? `施放${spell.nameZh}${level}${expense}，${stats}。` : '';
        }
        const type = { action: '動作', magic: '魔法動作', bonus: '附贈動作', reaction: '反應' }[action.type];
        return `${action.name}（${type}）${expense}：${action.text}`;
      }) : [];
      const text = pdfDetailLines(kind, status, base && base !== title && '基底：' + base,
        form?.label && '目前形態：' + form.label, charges, await descriptions.get(id), actions);
      items.push({ title, text });
    }
    return items;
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

  function pdfClassSelections(feature, state, entry, details, transformation) {
    if (feature.behavior === 'wild-shape-known-forms') {
      const { level } = entry;
      const rules = globalScope.getDruidWildShapeRules(level, state.subclass);
      const { maxCr } = globalScope.getDruidWildShapeMaxCr(level);
      const known = new Set(state.druid?.knownForms || []);
      // 名單與野獸卡共用同一次篩選，未通過的已知形態不給可用的資料卡。
      const forms = globalScope.getDruidBeastForms(maxCr)
        .filter(form => known.has(form.key) && globalScope.isDruidBeastAllowed(form, level, maxCr));
      details.wildShapes = forms;
      if (forms.length) details.shapeGroups.push({ title: '荒野形態', hours: rules.hours, forms });
      return pdfDetailLines(
        `已知形態上限 ${rules.known} 種｜最高 CR ${globalScope.formatCrNumber(maxCr)}｜${rules.flight ? '可飛行' : '不可飛行'}`,
        forms.length && `已知形態：${forms.map(form => form.label).join('、')}\n野獸數值見附頁「荒野形態」。`,
        known.size > forms.length && `另有 ${known.size - forms.length} 種形態不符目前條件或資料暫缺。`
      );
    }
    if (transformation) {
      const rules = globalScope.Transformation;
      const catalog = globalScope.BestiaryCatalog;
      const { name, hours, flight, casting, types, mode, tempHp, spend } = transformation;
      // 與「新增形態」一樣看可穿戴的裝備。變身當下融入或掉落裝備可能降低上限。
      const maxCr = rules.maxCr(transformation, rules.possibleWear());
      const boosted = maxCr > rules.crNumber(transformation.maxCr);
      const cap = `最高 CR ${globalScope.formatCrNumber(maxCr)}${boosted ? '（須保留裝備加成）' : ''}`;
      const flightText = flight ? '可飛行' : '不可飛行';
      const forms = [], unavailable = [];
      let missing = 0;
      for (const key of state.transformations?.known?.[feature.id] || []) {
        const row = catalog?.getRowForTabletop(key);
        if (!row) missing++;
        else if (!rules.candidate(row, transformation, maxCr)) unavailable.push(row.name);
        else forms.push({ key, label: row.name, cr: row.cr });
      }
      const use = [rules.modeLabel(mode), cap, flightText, casting ? '可施法' : '不可施法', tempHp && `臨時 HP ${tempHp}`,
        spend && '消耗 1 次或 1 點資源'].filter(Boolean).join('｜');
      if (forms.length) details.shapeGroups.push({ title: name, hours, forms, note: use });
      return pdfDetailLines(
        `${types.map(type => catalog?.labels.TYPE[type] || type).join('、')}｜已知形態上限 ${transformation.known} 種｜最長 ${hours} 小時`,
        use, forms.length && `已知形態：${forms.map(form => form.label).join('、')}（見附頁「${name}」）`,
        unavailable.length && `目前不符條件：${unavailable.join('、')}`, missing && `另有 ${missing} 種形態資料暫缺。`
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

  function pdfBackgroundItem(state) {
    const rules = globalScope.getBackgroundRules?.(state.background);
    if (!rules) return null;
    const text = globalScope.getBackgroundText?.(state.background);
    // 背景的工具依作者順序最多兩項，第 2 項的選擇在 background-tool-2。只有一項時照舊可退回背景的工具說明。
    const tools = globalScope.getBackgroundTools?.(state.background) || [];
    const tool = tools.map((spec, index) => spec.fixed || spec.name || state[index ? 'background-tool-2' : 'tool-proficiency-0']
      || (tools.length === 1 ? text?.tool : globalScope.ToolProficiencyCatalog?.groups.find(group => group.id === spec.chooseFrom)?.chooseOneText))
      .filter(Boolean).join('、');
    // 背景給的語言（含玩家選的）只有角色卡知道選了什麼，這裡照目前掛著的這個背景讀。
    const languages = (globalScope.UserContent?.getActiveBackgroundEffectSources?.() || [])
      .filter(entry => entry.source.id === state.background)
      .flatMap(({ effects }) => [...(Array.isArray(effects.languages) ? effects.languages.map(getLanguageLabelByValue) : []),
        ...(effects.languageNames || [])]);
    const featName = globalScope.getFeatName?.(rules.feat?.id) || text?.feat;
    const list = rules.feat?.spellList && getClassLabel(rules.feat.spellList);
    // 自創背景的簡介已跳脫成 HTML，換回純文字。不要把系統產生的效果摘要併入。
    let intro = '';
    if (rules.source === 'user' && text?.description) {
      const template = document.createElement('template');
      template.innerHTML = text.description.replace(/<br>/gu, '\n');
      intro = template.content.textContent;
    }
    return {
      title: rules.name,
      text: pdfDetailLines(
        text?.abilities && '可提升屬性：' + text.abilities,
        rules.skills.length && '技能熟練：' + rules.skills.join('、'),
        tool && '工具熟練：' + tool,
        languages.length && '語言：' + [...new Set(languages)].join('、'),
        featName && '起源專長：' + featName + (list ? `（${list}）` : ''),
        intro
      )
    };
  }

  function buildLandscapeFeatureSections(state, options, classStates, featEntries) {
    const sections = [];
    const transformations = new Map((globalScope.UserContent?.getTransformationFeatures?.() || [])
      .map(profile => [profile.featureId, profile]));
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
    if (race) {
      const items = pdfRaceItems(state, race, choice, level, resources);
      if (items.length) sections.push({ kind: 'race', title: `種族特性｜${race.name}`, items });
    }
    const background = pdfBackgroundItem(state);
    if (background) sections.push({ kind: 'background', title: '背景', items: [background] });
    if (featEntries.length) {
      const items = featEntries.map(entry => pdfFeatDetail(state, entry, options, resources, level));
      sections.push({ kind: 'feats', title: '專長', items });
    }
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
          text: pdfDetailLines(pdfClassSelections(feature, local, entry, options.landscapeDetails, transformations.get(feature.id)),
            pdfResourceLines(feature, resources, description), description)
        };
      });
      if (local.class === 'ranger' && globalScope.TabletopRanger?.getCompanionReference) {
        const attack = local.class === state.class ? state['spell-attack-bonus']
          : options.spellCastingRows?.find(row => row.classId === local.class)?.attack;
        const number = value => Number.isFinite(Number.parseInt(value, 10)) ? Number.parseInt(value, 10) : null;
        const companion = globalScope.TabletopRanger.getCompanionReference({
          entry, features, record: state.companion, wisdom: state.wis, proficiencyBonus, attack: number(attack), dc: number(dc)
        });
        if (companion) {
          // 只引用本次匯出已取得的能力，沿用同一份等級與職業數值代入結果。
          const commands = features.flatMap((feature, i) => companion.commandIds.includes(feature.id)
            ? [`${feature.level} 級 ${feature.name}　${items[i].text.replace(/\n/gu, '')}`] : []);
          options.landscapeDetails.companion = { ...companion, commands };
        }
      }
      items.push(...pdfClassAppendixItems(rules, local, context));
      const subclass = entry.level >= rules.subclassLevel ? getPdfEntrySubclassLabel(entry) : '';
      const title = [getPdfClassHeading(entry, options.landscapeDetails), subclass].filter(Boolean).join('｜');
      if (items.length) sections.push({ kind: 'class', title, items });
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
    // 單查範本欄位時可省略明細。快速創角與一般匯出共用相同的附頁資料。
    const details = options.landscapeDetails;
    const textSpecs = getPdfTextSpecs(options);

    Object.entries(DIRECT_FIELD_MAP).forEach(([stateKey, pdfFieldName]) => {
      payload[pdfFieldName] = normalizeText(state[stateKey]);
    });
    // 網站停用副手欄時顯示的提示不占攻擊列，該列其餘欄位仍依玩家填寫的內容判斷。
    if (/^[（(]\s*雙手[佔占]用\s*[）)]$/u.test(payload['attack-weap-name-2'])) payload['attack-weap-name-2'] = '';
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
    const selectedSubclass = !startingEntry && globalScope.getSelectedSubclass?.(classKey);
    payload.Class1 = (Number.isFinite(levelNumber) && levelNumber >= (getClassRules(classKey)?.subclassLevel ?? 3))
      ? (startingEntry ? getPdfEntrySubclassLabel(startingEntry, { summary: true }) : selectedSubclass?.pdfName || selectedSubclass?.name || '')
      : '';
    // 兼職（C7）：兩個以上職業時職業欄、子職欄一律用簡寫、半形「/」分隔（使用者 12-02）：職業欄「蠻5/武3」（職業內容檔 shortName.pdf 的一字簡稱
    // 緊接職業等級）、子職欄「狂戰/散手」（子職的 shortName，自創子職沒有簡稱時寫全名；還沒到子職等級的職業不列）；等級欄是總等級、
    // 第三方範本（橫式）的生命骰欄空著（使用者 12-02：那一格只放得下一種骰子；官方角色卡的總數在 convertPayloadToOfficialSheet）。
    const multiclass = classStates.length > 1;
    if (multiclass) {
      // 首頁兩欄只列同一批職業，含主職最多三個。保留名稱分界，避免切斷含斜線的自訂名稱。
      const shown = classStates.slice(0, 3);
      const jobs = shown.map(({ entry }) => `${getPdfClassShortName(entry.classId)}${entry.level}`);
      if (classStates.length > shown.length) jobs.push('...');
      payload.Subclass1 = jobs.join('/');
      const subclassName = ({ entry }) => entry.level >= (getClassRules(entry.classId)?.subclassLevel ?? 3)
        ? getPdfEntrySubclassLabel(entry, { short: true, summary: true }) : '';
      const subclasses = shown.map(subclassName).filter(Boolean);
      if (classStates.slice(shown.length).some(subclassName)) subclasses.push('...');
      payload.Class1 = subclasses.join('/');
      if (details) details.classNameParts = official ? { class: jobs, sub: subclasses } : { Subclass1: jobs, Class1: subclasses };
      payload.Level1 = getPdfTotalLevelText(state);
      payload.hp_dice_max1 = '';
    }
    payload.Background2 = getOfficialSheetName(OFFICIAL_SHEET_BACKGROUND_NAMES, backgroundKey, options)
      || globalScope.getBackgroundRules?.(backgroundKey)?.name
      || payload.Background2;
    payload.Specie1 = globalScope.getRaceRules?.(normalizeText(state.race))?.name || payload.Specie1;
    payload.alignment1 = ALIGNMENT_LABELS[normalizeText(state.alignment)] || payload.alignment1;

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
    // 紙本要反覆勾記消耗與取得，只有可編輯版沿用這次的勾選。
    if (options.outputMode === 'compact') payload.heroInspiration1 = false;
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
    const baseLanguages = getBaseLanguagesForPdf(state);
    payload.language1 = joinLanguagesForPdf(baseLanguages, grantedLanguages, ', ');

    // 先辨識所有施法來源，再決定是否需要職業總覽。只有兩、三個非施法職業時，
    // 若首頁放得下簡稱，用各段標題補足生命骰即可。字型實測後仍可能恢復總覽。
    const sortedSpellRows = buildSpellRows(state);
    const castingRows = (options.spellCastingRows || []).filter(row => row && SPELL_CAST_ABILITY_LABELS[row.ability]);
    if (details) assignPdfSpellSources(sortedSpellRows, state, castingRows);
    fillSpellcastingFields(payload, state, castingRows, sortedSpellRows, details);
    const characterSlots = globalScope.getCharacterSpellSlots?.(state, { blank: 0 });
    if (details) {
      details.pact = characterSlots?.pact;
      details.classes = classStates.filter(({ entry }) => entry).map(({ entry }) => ({
        name: getClassLabel(entry.classId) || entry.classId, level: String(entry.level),
        subclass: entry.level >= (getClassRules(entry.classId)?.subclassLevel ?? 3) ? getPdfEntrySubclassLabel(entry) : '',
        die: getHitDieByClass(entry.classId)
      }));
      details.hasOverview = details.classes.length > 3 || Boolean(details.pact)
        || details.casters.length > (multiclass ? 0 : 1);
    }

    // 職業特性欄：兼職每職業一段，段內各看自己的職業等級、子職與選項。
    const classFeatureBlocks = (multiclass ? classStates : [{ entry: null, state }]).map((item) => {
      const blockClass = item.entry ? item.entry.classId : classKey;
      const blockState = item.state;
      const merged = mergeClassFeatureHeadings(
        insertSelectedClassFeatureChoices(
          getClassFeatureHeadings(blockClass, item.entry ? blockState.level : level, blockState, !official),
          blockClass,
          blockState,
          !official
        ),
        blockClass
      );
      // The official language field holds Common and every class language, so
      // class features keep only their own headings there.
      const lines = official ? merged : insertClassLanguageLines(merged, blockClass, blockState);
      return {
        lines: item.entry ? [`【${getPdfClassHeading(item.entry, details)}】`, ...lines] : lines,
        languages: getClassLanguageLabels(blockClass, blockState)
      };
    });
    const classFeatureLines = classFeatureBlocks.flatMap((block) => block.lines);
    if (official) {
      payload.language1 = joinLanguagesForPdf([{ value: globalScope.getLanguageKeyForName?.('通用語') || '通用語', text: '通用語' }, ...baseLanguages],
        [...classFeatureBlocks.flatMap((block) => block.languages), ...grantedLanguages], '、');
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
      details.shapeGroups = [];
      details.companion = null;
      details.sections = buildLandscapeFeatureSections(state, options, classStates, featEntries);
      if (!official) details.characterProfile = getPdfProfileFields(state);
      details.notes = [state['class-extra'], state['skill-extra']].map(normalizeText).filter(Boolean).join('\n');
      details.classSummary = options.outputMode === 'compact'
        ? [...classFeatureLines, ...extraClassLines]
        : [...headings, ...choices];
      details.optionsText = extraClassLines.join('\n');
      details.featsOverflow = featResult.overflowTitles.length > 0;
      if (multiclass && details.sections.filter(section => section.kind === 'class').length < classStates.length) {
        details.hasOverview = true;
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
    const freeWeaponRows = fillTemporaryAttackAndGetFreeRows(payload, state, options, official ? OFFICIAL_MAX_PDF_WEAPON_ROWS : MAX_PDF_WEAPON_ROWS);
    // 已寫進攻擊欄的傷害戲法不重複印在法術表。
    const cantripsOnAttackRows = fillDamageCantripsToWeaponRows(
      payload,
      sortedSpellRows,
      state,
      freeWeaponRows,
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
        const source = row.pdfSource || '';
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

    // 兩份範本各有三個同調欄。照物品欄順序列出，卸下但仍同調的物品也要保留。
    const attuned = Array.isArray(state.__inventory?.items) && globalScope.Inventory?.getLabel
      ? state.__inventory.items.filter(entry => entry?.magic && entry.attuned === true)
        .map(entry => globalScope.Inventory.getLabel(entry, { plain: true })) : [];
    attuned.slice(0, 3).forEach((name, index) => { payload[`attunedItem${index + 1}`] = name; });

    // 物品欄（標籤）排在攜帶物品自由文字之前。
    // 自訂物品只寫名稱（分享頁畫面上的「(自創)」不印，規劃 21.24）。
    const inventoryText = state.__inventory && typeof globalScope.Inventory?.formatText === 'function'
      ? globalScope.Inventory.formatText(state.__inventory, { plain: true }) : '';
    if (inventoryText) payload.equipment1 = [inventoryText, payload.equipment1].filter(Boolean).join('\n');
    if (attuned.length > 3) payload.equipment1 = [`同調（第 4 件起）：${attuned.slice(3).join('、')}`, payload.equipment1].filter(Boolean).join('\n');
    payload.equipment1 = normalizeEquipmentListForPdf(payload.equipment1);
    // 攻擊列的名稱是畫面上的名稱：自訂物品在分享頁寫「名稱(自創)」，PDF 只寫名稱（規劃 21.24）。
    [['mainHand', 'attack-weap-name-1'], ['offHand', 'attack-weap-name-2']].forEach(([slot, field]) => {
      const catalog = globalScope.MagicItemCatalog;
      const value = String(state[slot] || '');
      // 橫式列印版的名稱欄可放五個全形字。只縮寫與裝備相符的自動攻擊，補充頁仍用全名。
      if (!official && options.outputMode === 'compact' && state['weapon-attack-automation'] !== false
        && value && payload[field] === value) {
        const weapon = catalog?.resolveEquipmentName?.(value);
        if (weapon?.id === 'vicious-weapon' && weapon.base) {
          if (details) (details.fullAttackNames ||= {})[field] = value;
          payload[field] = '惡毒' + weapon.base;
        }
      }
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
    attunedItem1: 'MI1',
    attunedItem2: 'MI2',
    attunedItem3: 'MI3',
    'cp-coin1': 'CP',
    'sp-coin1': 'SP',
    'gp-coin1': 'GP',
    'pp-coin1': 'PP'
  });

  // Translate the shared payload into the official sheet's field names. The
  // shared builder still owns every rule and text decision.
  function convertPayloadToOfficialSheet(payload, state) {
    const official = getPdfProfileFields(state);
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
    SKILL_ROWS,
    hasMagicItems: state => collectPdfMagicItems(state).length > 0,
    buildMagicItemDetails: buildPdfMagicItemDetails
  };
  globalScope.buildPdfFieldPayload = buildPdfFieldPayload;
})(window);
