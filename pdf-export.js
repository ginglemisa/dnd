(function attachPdfExport(globalScope) {
  function createPdfLayoutSettings(settings) {
    return Object.freeze({
      minFontSize: settings.minFontSize,
      fieldMinFontSizes: Object.freeze({ ...(settings.fieldMinFontSizes || {}) }),
      horizontalPadding: settings.horizontalPadding,
      verticalPadding: settings.verticalPadding,
      lineHeightFactor: settings.lineHeightFactor,
      fieldLineHeightFactors: Object.freeze({ ...(settings.fieldLineHeightFactors || {}) }),
      singleLineFontSizes: Object.freeze({ ...settings.singleLineFontSizes }),
      widthOnlyFitFields: Object.freeze([...(settings.widthOnlyFitFields || [])]),
      truncateAtMinimumFields: Object.freeze({ ...(settings.truncateAtMinimumFields || {}) }),
      centeredFields: Object.freeze([...(settings.centeredFields || [])]),
      namedFontSizes: Object.freeze({ ...settings.namedFontSizes }),
      fixedFontSizes: Object.freeze({ ...settings.fixedFontSizes }),
      patternFontSizes: Object.freeze(settings.patternFontSizes.map((rule) => Object.freeze({ ...rule }))),
      textColorRules: Object.freeze((settings.textColorRules || []).map((rule) => Object.freeze({ ...rule }))),
      fieldAdjustments: Object.freeze(Object.fromEntries(
        Object.entries(settings.fieldAdjustments || {}).map(([fieldName, adjustment]) => (
          [fieldName, Object.freeze({ ...adjustment })]
        ))
      )),
      spellRows: Object.freeze({ ...settings.spellRows }),
      spellNotes: Object.freeze({
        ...settings.spellNotes,
        fontSizes: Object.freeze([...(settings.spellNotes?.fontSizes || [])])
      }),
      spellNotePattern: settings.spellNotePattern === undefined ? /^note\d+$/ : settings.spellNotePattern,
      measuredWrapFields: Object.freeze([...(settings.measuredWrapFields || ['equipment1', 'extra1'])]),
      // Measured fields holding an equipment list ("、"-separated, containers
      // in brackets): lines end only between items.
      listWrapFields: Object.freeze([...(settings.listWrapFields || ['equipment1'])]),
      // Measured fields whose DA keeps the size they were drawn at, so a reader
      // redraws an edited field at that size instead of the preferred size.
      keepDrawnSizeFields: Object.freeze([...(settings.keepDrawnSizeFields || [])]),
      editableFixedMultilineFields: Object.freeze([
        ...(settings.editableFixedMultilineFields || ['classFeatures1', 'specie_features1', 'feats1'])
      ]),
      editableScrollableFields: Object.freeze([
        ...(settings.editableScrollableFields || ['classFeatures2', 'extra1', 'equipment1'])
      ]),
      avatarFieldSuffix: settings.avatarFieldSuffix || '',
      nameField: settings.nameField || 'Name1',
      nameFieldWidth: settings.nameFieldWidth || null,
      hasEnglishName: settings.hasEnglishName !== false
    });
  }

  // Official sheet field groups, named after the template's own fields.
  const OFFICIAL_SPELL_ROW_SUFFIXES = Array.from('123456789abcdefghijklmnopqrstu');
  const OFFICIAL_SPELL_NOTE_FIELDS = OFFICIAL_SPELL_ROW_SUFFIXES.map((suffix) => `spnt-${suffix}`);
  const OFFICIAL_WEAPON_NOTE_FIELDS = Array.from({ length: 6 }, (_, index) => `note${index + 1}`);
  const OFFICIAL_NOTE_FIELDS = [...OFFICIAL_WEAPON_NOTE_FIELDS, ...OFFICIAL_SPELL_NOTE_FIELDS];
  const OFFICIAL_MEASURED_WRAP_FIELDS = Object.freeze([
    'class-a-1', 'class-a-2', 'speice-trat', 'feat-trat', 'wp_pro', 'tool_pro', 'Lang', 'Equip', 'BG_AND_PER', 'APP',
    ...OFFICIAL_NOTE_FIELDS
  ]);

  function createOfficialPdfLayoutSettings(overrides = {}) {
    return createPdfLayoutSettings({
      minFontSize: 6,
      fieldMinFontSizes: {
        name: 8,
        // 職業、子職欄：最低 8 pt，再放不下就截斷（fitClassNameField，四種版面同一套）。
        class: 8,
        sub: 8,
        'class-a-1': 7,
        'class-a-2': 7,
        'speice-trat': 7,
        'feat-trat': 7,
        Equip: 7,
        BG_AND_PER: 8,
        APP: 8,
        ...Object.fromEntries(OFFICIAL_NOTE_FIELDS.map((fieldName) => [fieldName, 5.5]))
      },
      horizontalPadding: 4,
      verticalPadding: 2,
      lineHeightFactor: 1.15,
      namedFontSizes: {
        name: 12,
        bg: 10,
        spiece: 10,
        class: 10,
        sub: 10,
        LV: 14,
        AC: 16,
        max: 14,
        'max-hd': 8,
        initiative: 14,
        speed: 12,
        size: 12,
        'passiv-dcp': 14,
        pro: 18,
        cast_atri: 12,
        cast_m: 14,
        cast_dc: 14,
        cast_hit: 14,
        Ali: 10,
        Lang: 9,
        Equip: 9,
        MI1: 10, MI2: 10, MI3: 10,
        BG_AND_PER: 10,
        APP: 9,
        wp_pro: 9,
        tool_pro: 9,
        'class-a-1': 9,
        'class-a-2': 9,
        'speice-trat': 9,
        'feat-trat': 9,
        CP: 10,
        SP: 10,
        GP: 10,
        PP: 10
      },
      fixedFontSizes: {
        str: 16, dex: 16, con: 16, int: 16, wis: 16, chr: 16,
        'str-m': 22, 'dex-m': 22, 'con-m': 22, 'int-m': 22, 'wis-m': 22, 'chr-m': 22
      },
      patternFontSizes: [
        { pattern: /^(?:str|dex|con|int|wis|chr)-[a-z]+$/, fontSize: 9 },
        { pattern: /^lvl-\d$/, fontSize: 10 },
        { pattern: /^attack-wp-name\d$/, fontSize: 10 },
        { pattern: /^(?:tohit|dmg-type)\d$/, fontSize: 9 },
        { pattern: /^note\d$/, fontSize: 8 },
        { pattern: /^sp[1-9a-u]$/, fontSize: 10 },
        { pattern: /^spn-[1-9a-u]$/, fontSize: 10 },
        { pattern: /^(?:spt-[1-9a-u]|spr1|spr-[1-9a-u])$/, fontSize: 8 },
        { pattern: /^spnt-[1-9a-u]$/, fontSize: 7.5 }
      ],
      centeredFields: [
        'LV', 'AC', 'max', 'max-hd', 'initiative', 'speed', 'size', 'passiv-dcp', 'pro',
        'cast_m', 'cast_dc', 'cast_hit', 'CP', 'SP', 'GP', 'PP'
      ],
      spellRows: { count: 0 },
      spellNotes: { fontSizes: [] },
      spellNotePattern: null,
      measuredWrapFields: OFFICIAL_MEASURED_WRAP_FIELDS,
      listWrapFields: ['Equip'],
      editableFixedMultilineFields: ['speice-trat', 'feat-trat', 'class-a-1'],
      editableScrollableFields: ['class-a-2', 'wp_pro', 'tool_pro', 'Lang', 'Equip', 'BG_AND_PER', 'APP'],
      // The appearance box's image button; its CJK prefix is stored in an
      // encoding that decodes differently across readers.
      avatarFieldSuffix: '_af_image',
      nameField: 'name',
      // Verified against the first-page name widget in 5e_char_sheet_of.pdf:
      // [26.9363, 759.0692, 253.7608, 778.0199].
      nameFieldWidth: 253.7608 - 26.9363,
      hasEnglishName: false,
      ...overrides
    });
  }

  const SPELL_ROW_COUNT = 20;
  const ORIGIN_AND_ATTUNEMENT_SIZES = Object.freeze({
    originFeat1: 8, originFeat2: 8,
    attunedItem1: 12, attunedItem2: 12, attunedItem3: 12
  });
  // 橫式武器熟練欄利用標籤旁的留白，讓武僧與盜賊的完整熟練條件至少能以 7 pt 印出。
  const WEAPON_PROFICIENCY_BOUNDS = Object.freeze({ expandLeft: 4, width: 137 });
  const SKILL_MODIFIER_FIELD_PATTERN = /^(?:athleticsMod1|acrobaticsMod1|sleightOfHandMod1|stealthMod1|arcanaMod1|historyMod1|investigationMod1|natureMod1|religionMod1|animalHandlingMod2|insightMod1|medicineMod1|perceptionMod1|survivalMod1|deceptionMod1|intimidationMod1|performanceMod1|persuasionMod1)$/;
  const ABILITY_SCORE_FIELD_PATTERN = /^(?:str|dex|con|int|wis|cha)Mod1$/;
  const ABILITY_MODIFIER_FIELD_PATTERN = /^(?:str|dex|con|int|wis|cha)1$/;
  const ABILITY_SAVE_FIELD_PATTERN = /^(?:str|dex|con|int|wis|cha)SaveMod1$/;

  // Keep field mapping and payload generation shared. Only visual presentation
  // belongs here, with one independent block for each export mode.
  const PDF_LAYOUT_SETTINGS = Object.freeze({
    editable: createPdfLayoutSettings({
      // The smallest CJK text that stays comfortable on a printed A4 sheet.
      minFontSize: 7,
      fieldMinFontSizes: {
        Name1: 7,
        // 職業、子職欄：最低 8 pt，再放不下就截斷（fitClassNameField）。
        Class1: 8,
        Subclass1: 8,
        Background2: 7,
        Specie1: 7,
        alignment1: 7,
        language1: 7,
        extra1: 9,
        equipment1: 9
      },
      horizontalPadding: 4,
      verticalPadding: 3,
      lineHeightFactor: 1.2,
      namedFontSizes: {
        ...ORIGIN_AND_ATTUNEMENT_SIZES,
        Name1: 12,
        Class1: 9,
        Subclass1: 9,
        Background2: 9,
        Specie1: 9,
        alignment1: 9,
        extra1: 9,
        equipment1: 9
      },
      fixedFontSizes: {
        Name2: 12,
        proficiencyBonus1: 8,
        classFeatures1: 9,
        classFeatures2: 9,
        specie_features1: 8.5,
        feats1: 8.5,
        'spell-level-1': 14,
        'spell-level-2': 14,
        'spell-level-3': 14,
        'spell-level-4': 14,
        'spell-level-5': 14,
        'spell-level-6': 14,
        'spell-level-7': 14,
        'spell-level-8': 14,
        'spell-level-9': 14
      },
      patternFontSizes: [
        { pattern: SKILL_MODIFIER_FIELD_PATTERN, fontSize: 10.5, fixed: true },
        { pattern: ABILITY_MODIFIER_FIELD_PATTERN, fontSize: 10 },
        { pattern: /^attack-weap-name-\d+$/, fontSize: 8 },
        { pattern: /^(?:dmg_type_|toHit|wp-note-)\d+$/, fontSize: 8 },
        { pattern: /^sp-name-\d+$/, fontSize: 9 },
        { pattern: /^(?:sp-level-|sp-cast-time-|sp-range-)\d+$/, fontSize: 10 },
        { pattern: /^note\d+$/, fontSize: 8 }
      ],
      // Exp1 is left for the player and has no exported value.
      centeredFields: ['Exp1'],
      // 可編輯版的無襯線字基線較低，稍微上移，避免文字壓到標籤底線。
      fieldAdjustments: {
        weaponsProficiency1: WEAPON_PROFICIENCY_BOUNDS,
        // 三職含兩位數等級、三個雙字子職加 /... 在 8 pt 分別需 57.84、64.08 pt。
        Subclass1: { dy: 1.5, dx: -0.5, width: 62 }, Class1: { dy: 1.5, dx: -0.5, width: 69 },
        Specie1: { dy: 1.5 }, Background2: { dy: 1.5 },
        alignment1: { dy: 1.5 }, language1: { dy: 1.5 },
        proficiencyBonus1: { dy: 0.5 },
        originFeat1: { dy: 0.5 }, originFeat2: { dy: 0.5 }
      },
      spellRows: { count: SPELL_ROW_COUNT, fontSize: 10, alignment: 'right' },
      spellNotes: { fontSizes: [9, 7.5, 6.5], truncateAtMinimum: false },
      keepDrawnSizeFields: ['equipment1', 'extra1']
    }),
    compact: createPdfLayoutSettings({
      minFontSize: 4,
      // 職業、子職欄：最低 8 pt，再放不下就截斷（fitClassNameField）。
      fieldMinFontSizes: { Name1: 9, equipment1: 9, extra1: 9, Class1: 8, Subclass1: 8 },
      horizontalPadding: 3,
      verticalPadding: 2,
      lineHeightFactor: 1.2,
      namedFontSizes: {
        ...ORIGIN_AND_ATTUNEMENT_SIZES,
        Name1: 14,
        Level1: 20,
        Class1: 9.7,
        Subclass1: 9.7,
        Background2: 9.7,
        Specie1: 9.7,
        alignment1: 9.7,
        extra1: 11,
        equipment1: 11,
        spell_cast_attri1: 14,
        spell_cast_Mod1: 18,
        spell_cast_DC1: 18,
        spell_cast_toHit1: 18,
        toolsProficiency1: 12,
        weaponsProficiency1: 12
      },
      fixedFontSizes: {
        Name2: 12,
        proficiencyBonus1: 8.5,
        classFeatures1: 9.2,
        classFeatures2: 9.2,
        specie_features1: 8.8,
        feats1: 8.8,
        hp_max1: 24,
        AC1: 24,
        speed1: 24,
        passivePerception1: 24,
        initiative1: 24,
        hp_dice_max1: 9,
        'spell-level-1': 13,
        'spell-level-2': 13,
        'spell-level-3': 13,
        'spell-level-4': 13,
        'spell-level-5': 13,
        'spell-level-6': 13,
        'spell-level-7': 13,
        'spell-level-8': 13,
        'spell-level-9': 13,
      },
      patternFontSizes: [
        { pattern: SKILL_MODIFIER_FIELD_PATTERN, fontSize: 9.5, fixed: true },
        { pattern: ABILITY_SCORE_FIELD_PATTERN, fontSize: 22, fixed: true },
        { pattern: ABILITY_MODIFIER_FIELD_PATTERN, fontSize: 7.8, fixed: true },
        { pattern: ABILITY_SAVE_FIELD_PATTERN, fontSize: 9, fixed: true },
        { pattern: /^attack-weap-name-\d+$/, fontSize: 14 },
        { pattern: /^(?:dmg_type_|toHit|wp-note-)\d+$/, fontSize: 14 },
        { pattern: /^sp-name-\d+$/, fontSize: 16 },
        { pattern: /^sp-level-\d+$/, fontSize: 16 },
        { pattern: /^(?:sp-cast-time-|sp-range-)\d+$/, fontSize: 16 },
        { pattern: /^note\d+$/, fontSize: 8 }
      ],
      // Every spell row favours a 16 pt appearance. Unlike ordinary fields,
      // only each field's original usable width can reduce it.
      widthOnlyFitFields: Array.from({ length: SPELL_ROW_COUNT }, (_, index) => index + 1).flatMap((row) => [
        `sp-level-${row}`,
        `sp-name-${row}`,
        `sp-cast-time-${row}`,
        `sp-range-${row}`
      ]).concat(Array.from({ length: 7 }, (_, index) => index + 1).flatMap((slot) => [
        `attack-weap-name-${slot}`,
        `toHit${slot}`,
        `dmg_type_${slot}`,
        `wp-note-${slot}`
      ]), ['toolsProficiency1', 'weaponsProficiency1', 'spell_cast_attri1', 'spell_cast_Mod1', 'spell_cast_DC1', 'spell_cast_toHit1'],
        Object.keys(ORIGIN_AND_ATTUNEMENT_SIZES)),
      // 攻擊名稱與傷害保留 10 pt。含戲法來源的備註可降到 8 pt，仍放不下就另列全文。
      truncateAtMinimumFields: Object.fromEntries([
        ...Array.from({ length: 7 }, (_, index) => index + 1).flatMap((slot) => [
          [`attack-weap-name-${slot}`, 10],
          [`toHit${slot}`, 10],
          [`dmg_type_${slot}`, 10],
          [`wp-note-${slot}`, 8]
        ]),
        ...Array.from({ length: SPELL_ROW_COUNT }, (_, index) => index + 1).flatMap((row) => [
          [`sp-level-${row}`, 10],
          [`sp-name-${row}`, 10],
          [`sp-cast-time-${row}`, 10],
          [`sp-range-${row}`, 10]
        ]),
        ...Object.keys(ORIGIN_AND_ATTUNEMENT_SIZES).map(name => [name, 7]),
        ['toolsProficiency1', 10],
        ['weaponsProficiency1', 7]
      ]),
      centeredFields: ['spell_cast_attri1', 'spell_cast_Mod1', 'spell_cast_DC1', 'spell_cast_toHit1'],
      textColorRules: [
        { pattern: ABILITY_SAVE_FIELD_PATTERN, rgb: Object.freeze([0.55, 0.55, 0.55]) }
      ],
      fieldAdjustments: {
        weaponsProficiency1: WEAPON_PROFICIENCY_BOUNDS,
        // 宋體在 8 pt 的三職與三子職（含 /...）各需約 59.6、65.64 pt。
        Subclass1: { dx: -1, width: 63 }, Class1: { dx: -0.5, width: 69 },
        Name1: { expandLeft: 8, width: 140.47 }
      },
      spellRows: { count: SPELL_ROW_COUNT, fontSize: 11, alignment: 'right' },
      spellNotes: { fontSizes: [16, 13, 10], truncateAtMinimum: true }
    }),
    'official-editable': createOfficialPdfLayoutSettings({ keepDrawnSizeFields: OFFICIAL_MEASURED_WRAP_FIELDS }),
    'official-compact': createOfficialPdfLayoutSettings({
      singleLineFontSizes: Object.fromEntries(OFFICIAL_NOTE_FIELDS.map(name => [name, 9]))
    })
  });

  const SHARED_PDF_SOURCE_PATH = '5e_char_sheet.pdf';
  const OFFICIAL_PDF_SOURCE_PATH = '5e_char_sheet_of.pdf';
  const OFFICIAL_PDF_FONT_PATH = 'fonts/AdobeFanHeitiStd-Bold.otf';
  // The official template's own default appearance font. Keeping its alias
  // lets an editing reader use the template's resource for new input.
  const OFFICIAL_PDF_FONT_ALIAS = 'AdobeFanHeitiStd-Bold';
  // Adobe Fan Heiti has no katakana middle dot, which names and feat text use.
  const OFFICIAL_PDF_GLYPH_SUBSTITUTIONS = Object.freeze({ '・': '‧' });
  const PDF_EXPORT_PROFILES = Object.freeze({
    'third-party': Object.freeze({
      editable: Object.freeze({
        sourcePdfPath: SHARED_PDF_SOURCE_PATH,
        fontPath: 'fonts/NotoSansTC-Regular-IdentityCID.otf',
        // 保留未登錄的編輯別名，讓閱讀器選用本機字型。Windows Adobe Reader
        // 遇到把 /DA 綁到內嵌 Noto 的 Identity-H 或自訂 CMap 時，欄位會卡住。
        appearanceFontAlias: 'NotoMono',
        subsetFont: false,
        flattenForm: false,
        layoutId: 'editable'
      }),
      compact: Object.freeze({
        sourcePdfPath: SHARED_PDF_SOURCE_PATH,
        fontPath: 'fonts/twD20SerifTC-Bold.otf',
        subsetFont: true,
        flattenForm: true,
        layoutId: 'compact',
        // 思源宋體子集的 en dash 會消失，改用同份字型可正常顯示的範圍符號。
        glyphSubstitutions: Object.freeze({ '–': '～' })
      })
    }),
    official: Object.freeze({
      editable: Object.freeze({
        sourcePdfPath: OFFICIAL_PDF_SOURCE_PATH,
        fontPath: OFFICIAL_PDF_FONT_PATH,
        subsetFont: false,
        flattenForm: false,
        layoutId: 'official-editable',
        appearanceFontAlias: OFFICIAL_PDF_FONT_ALIAS,
        glyphSubstitutions: OFFICIAL_PDF_GLYPH_SUBSTITUTIONS,
        completeCheckboxAppearances: true
      }),
      compact: Object.freeze({
        sourcePdfPath: OFFICIAL_PDF_SOURCE_PATH,
        fontPath: OFFICIAL_PDF_FONT_PATH,
        subsetFont: true,
        flattenForm: true,
        layoutId: 'official-compact',
        appearanceFontAlias: OFFICIAL_PDF_FONT_ALIAS,
        glyphSubstitutions: OFFICIAL_PDF_GLYPH_SUBSTITUTIONS,
        completeCheckboxAppearances: true
      })
    })
  });
  const DEFAULT_PDF_EXPORT_MODE = 'editable';
  const DEFAULT_PDF_SHEET_TEMPLATE = 'third-party';
  const ENGLISH_NAME_FONT_SIZE = 12;
  // Match the Name1 widget in the landscape template.
  const EDITABLE_CHARACTER_NAME_FIELD_WIDTH = 132.46738;
  const PDF_FILENAME_CLASS_LABELS = Object.freeze({
    barbarian: '野蠻人',
    bard: '吟遊詩人',
    cleric: '牧師',
    druid: '德魯伊',
    fighter: '戰士',
    monk: '武僧',
    paladin: '聖騎士',
    ranger: '遊俠',
    rogue: '盜賊',
    sorcerer: '術士',
    warlock: '契術師',
    wizard: '法師'
  });
  const sourcePdfBytesPromises = new Map();
  const cjkFontBytesPromises = new Map();
  const validationFontPromises = new Map();

  function getUtc8Timestamp(date = new Date()) {
    const utc8Date = new Date(date.getTime() + (8 * 60 * 60 * 1000));
    const pad = (value) => String(value).padStart(2, '0');
    return [
      utc8Date.getUTCFullYear(),
      pad(utc8Date.getUTCMonth() + 1),
      pad(utc8Date.getUTCDate()),
      pad(utc8Date.getUTCHours()),
      pad(utc8Date.getUTCMinutes())
    ].join('-');
  }

  function sanitizePdfFilenamePart(value) {
    return String(value || '')
      .trim()
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/[. ]+$/g, '');
  }

  function buildPdfFilename(state, characterName, date = new Date()) {
    const classKey = String(state?.class || '').trim();
    const level = String(state?.level || '').trim();
    const filenameParts = [
      characterName,
      PDF_FILENAME_CLASS_LABELS[classKey] || classKey,
      level ? `等級${level}` : '',
      getUtc8Timestamp(date)
    ].map(sanitizePdfFilenamePart).filter(Boolean);
    // 正規化分數時新增的斜線不可作為檔名的一部分。
    return normalizePdfOutputText(`${filenameParts.join('-')}.pdf`).replace(/\//g, '／');
  }

  function triggerDownload(bytes, filename) {
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getPdfSheetTemplate(exportOptions = {}) {
    return PDF_EXPORT_PROFILES[exportOptions.sheetTemplate] ? exportOptions.sheetTemplate : DEFAULT_PDF_SHEET_TEMPLATE;
  }

  function getPdfExportProfile(exportOptions = {}) {
    const profiles = PDF_EXPORT_PROFILES[getPdfSheetTemplate(exportOptions)];
    const outputMode = exportOptions.outputMode || DEFAULT_PDF_EXPORT_MODE;
    return profiles[outputMode] || profiles[DEFAULT_PDF_EXPORT_MODE];
  }

  // 橫式美觀易讀版的字型缺「祢」和「⅓」。只在輸出時替換，帶分數需隔開整數（1⅓ → 1 1/3）。
  function normalizePdfOutputText(text, profile) {
    const normalized = text.replace(/祢/g, '你')
      .replace(/([0-9０-９]?)⅓/g, (_, digit) => digit ? `${digit} 1/3` : '1/3');
    const substitutions = profile?.glyphSubstitutions;
    if (!substitutions) return normalized;
    return Array.from(normalized).map((character) => substitutions[character] || character).join('');
  }

  // The official template draws only each checkbox's checked state and has
  // no /Off entry. pdf-lib would then redraw the whole widget with its own
  // square style, so add the empty /Off state a reader shows for unchecked.
  function completeCheckboxOffAppearances(pdfDoc, form) {
    const { PDFCheckBox, PDFDict, PDFName } = globalScope.PDFLib;
    const offState = PDFName.of('Off');
    form.getFields().forEach((field) => {
      if (!(field instanceof PDFCheckBox)) return;
      field.acroField.getWidgets().forEach((widget) => {
        const normal = widget.getAppearances()?.normal;
        if (!(normal instanceof PDFDict) || normal.has(offState)) return;
        const { width, height } = widget.getRectangle();
        const emptyAppearance = pdfDoc.context.formXObject([], { BBox: [0, 0, width, height] });
        normal.set(offState, pdfDoc.context.register(emptyAppearance));
      });
    });
  }

  // The saved avatar may be WebP, which pdf-lib cannot embed. Redraw it as
  // JPEG on a white background, matching how the avatar was cropped.
  async function getAvatarJpegBytes(dataUrl) {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error('角色圖片轉換失敗');
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function placeAvatarImage(pdfDoc, form, layoutSettings, avatarDataUrl) {
    if (!avatarDataUrl || !layoutSettings.avatarFieldSuffix) return false;
    const { PDFButton } = globalScope.PDFLib;
    const button = form.getFields().find((field) => (
      field instanceof PDFButton && field.getName().endsWith(layoutSettings.avatarFieldSuffix)
    ));
    if (!button) return false;
    const image = await pdfDoc.embedJpg(await getAvatarJpegBytes(avatarDataUrl));
    button.setImage(image);
    return true;
  }

  function getPdfLayoutSettings(profile) {
    return PDF_LAYOUT_SETTINGS[profile.layoutId] || PDF_LAYOUT_SETTINGS[DEFAULT_PDF_EXPORT_MODE];
  }

  function removeSupersededObjectGenerations(pdfDoc) {
    const context = pdfDoc?.context;
    if (!context?.enumerateIndirectObjects || !context?.delete) return 0;

    const refsByObjectNumber = new Map();
    context.enumerateIndirectObjects().forEach(([ref]) => {
      const refs = refsByObjectNumber.get(ref.objectNumber) || [];
      refs.push(ref);
      refsByObjectNumber.set(ref.objectNumber, refs);
    });

    const trailerRefs = Object.values(context.trailerInfo || {}).filter((value) => (
      Number.isInteger(value?.objectNumber) && Number.isInteger(value?.generationNumber)
    ));
    let removedCount = 0;

    refsByObjectNumber.forEach((refs, objectNumber) => {
      if (refs.length < 2) return;

      const trailerRef = trailerRefs.find((ref) => ref.objectNumber === objectNumber);
      const activeRef = refs.find((ref) => (
        trailerRef && ref.generationNumber === trailerRef.generationNumber
      )) || refs.reduce((latest, ref) => (
        ref.generationNumber > latest.generationNumber ? ref : latest
      ));

      refs.forEach((ref) => {
        if (ref !== activeRef && context.delete(ref)) removedCount += 1;
      });
    });

    return removedCount;
  }

  async function getSourcePdfBytes(sourcePdfPath) {
    if (!sourcePdfBytesPromises.has(sourcePdfPath)) {
      const sourcePdfBytesPromise = fetch(sourcePdfPath, { cache: 'no-cache' }).then(async (response) => {
        if (!response.ok) {
          throw new Error(`載入 PDF 範本失敗：${response.status}`);
        }
        return response.arrayBuffer();
      }).catch((error) => {
        sourcePdfBytesPromises.delete(sourcePdfPath);
        throw error;
      });
      sourcePdfBytesPromises.set(sourcePdfPath, sourcePdfBytesPromise);
    }
    return sourcePdfBytesPromises.get(sourcePdfPath);
  }

  async function getCjkFontBytes(fontPath) {
    if (!cjkFontBytesPromises.has(fontPath)) {
      const cjkFontBytesPromise = fetch(fontPath).then(async (response) => {
        if (!response.ok) {
          throw new Error(`載入字型失敗：${response.status}`);
        }
        return response.arrayBuffer();
      }).catch((error) => {
        cjkFontBytesPromises.delete(fontPath);
        throw error;
      });
      cjkFontBytesPromises.set(fontPath, cjkFontBytesPromise);
    }
    return cjkFontBytesPromises.get(fontPath);
  }

  async function preloadPdfExportAssets(exportOptions = {}) {
    const profile = getPdfExportProfile(exportOptions);
    await Promise.all([
      getSourcePdfBytes(profile.sourcePdfPath),
      getCjkFontBytes(profile.fontPath)
    ]);
  }

  function measureTextWidth(cjkFont, text, fontSize) {
    if (!text) return 0;
    if (typeof cjkFont.widthOfTextAtSize === 'function') {
      return cjkFont.widthOfTextAtSize(text, fontSize);
    }
    return cjkFont.layout(text).glyphs.reduce((sum, glyph) => (
      sum + glyph.advanceWidth
    ), 0) / cjkFont.unitsPerEm * fontSize;
  }

  async function getValidationFont(profile) {
    if (!globalScope.fontkit?.create) throw new Error('fontkit 尚未載入');
    if (!validationFontPromises.has(profile.fontPath)) {
      const fontPromise = getCjkFontBytes(profile.fontPath)
        .then((fontBytes) => globalScope.fontkit.create(new Uint8Array(fontBytes)))
        .catch((error) => {
          validationFontPromises.delete(profile.fontPath);
          throw error;
        });
      validationFontPromises.set(profile.fontPath, fontPromise);
    }
    return validationFontPromises.get(profile.fontPath);
  }

  function measurePdfCharacterName(cjkFont, value, outputMode, sheetTemplate) {
    const profile = getPdfExportProfile({ outputMode, sheetTemplate });
    const text = normalizePdfOutputText(String(value || '').trim(), profile);
    const layoutSettings = getPdfLayoutSettings(profile);
    const nameField = layoutSettings.nameField;
    const preferredFontSize = layoutSettings.namedFontSizes[nameField];
    const minimumFontSize = layoutSettings.fieldMinFontSizes[nameField] || layoutSettings.minFontSize;
    const fieldWidth = layoutSettings.fieldAdjustments[nameField]?.width
      || layoutSettings.nameFieldWidth
      || EDITABLE_CHARACTER_NAME_FIELD_WIDTH;
    const maxWidth = fieldWidth - layoutSettings.horizontalPadding;
    const width = measureTextWidth(cjkFont, text, preferredFontSize);
    const fittedFontSize = !text || width <= maxWidth
      ? preferredFontSize
      : Math.floor(preferredFontSize * (maxWidth / width) * 10) / 10;
    return {
      fits: fittedFontSize >= minimumFontSize,
      fontSize: Math.max(minimumFontSize, fittedFontSize),
      preferredFontSize,
      minimumFontSize,
      shrinks: fittedFontSize < preferredFontSize,
      width,
      maxWidth
    };
  }

  async function validatePdfCharacterName(value, outputMode = DEFAULT_PDF_EXPORT_MODE, sheetTemplate) {
    const profile = getPdfExportProfile({ outputMode, sheetTemplate });
    return measurePdfCharacterName(await getValidationFont(profile), value, outputMode, sheetTemplate);
  }

  function measurePdfEnglishName(cjkFont, value, outputMode, sheetTemplate) {
    const profile = getPdfExportProfile({ outputMode, sheetTemplate });
    const layoutSettings = getPdfLayoutSettings(profile);
    // The sheet does not print an English name, so any value is accepted.
    if (!layoutSettings.hasEnglishName) return { fits: true, width: 0, maxWidth: 0 };
    const text = normalizePdfOutputText(String(value || '').trim(), profile);
    // Name2 shares Name1's horizontal bounds in both modes.
    const fieldWidth = layoutSettings.fieldAdjustments.Name1?.width
      || EDITABLE_CHARACTER_NAME_FIELD_WIDTH;
    const maxWidth = fieldWidth - layoutSettings.horizontalPadding;
    const width = measureTextWidth(cjkFont, text, ENGLISH_NAME_FONT_SIZE);
    return { fits: width <= maxWidth, width, maxWidth };
  }

  async function validatePdfEnglishName(value, outputMode = DEFAULT_PDF_EXPORT_MODE, sheetTemplate) {
    const profile = getPdfExportProfile({ outputMode, sheetTemplate });
    if (!getPdfLayoutSettings(profile).hasEnglishName) return measurePdfEnglishName(null, value, outputMode, sheetTemplate);
    return measurePdfEnglishName(await getValidationFont(profile), value, outputMode, sheetTemplate);
  }

  async function validateCompactEnglishName(value) {
    return validatePdfEnglishName(value, 'compact');
  }

  function setCheckboxField(form, fieldName, checked) {
    try {
      const field = form.getCheckBox(fieldName);
      if (checked) {
        field.check();
      } else {
        field.uncheck();
      }
      syncCheckboxWidgetStates(field, checked);
      return true;
    } catch (error) {
      return false;
    }
  }

  function syncCheckboxWidgetStates(field, checked) {
    try {
      const PDFName = globalScope?.PDFLib?.PDFName;
      if (!PDFName) return;
      const widgets = field?.acroField?.getWidgets?.();
      if (!Array.isArray(widgets) || widgets.length === 0) return;

      widgets.forEach((widget) => {
        const appearanceState = checked
          ? (widget?.getOnValue?.() || field?.acroField?.getOnValue?.() || PDFName.of('Yes'))
          : PDFName.of('Off');

        widget?.setAppearanceState?.(appearanceState);
        widget?.dict?.set?.(PDFName.of('AS'), appearanceState);
      });
    } catch (error) {
      console.warn('同步 checkbox 外觀狀態失敗。', error);
    }
  }

  function setTextField(form, fieldName, value) {
    try {
      const field = form.getTextField(fieldName);
      field.setText(value);
      return true;
    } catch (error) {
      return false;
    }
  }

  function countDisplayUnits(text) {
    return Array.from(text).reduce((sum, ch) => {
      return sum + (/[\u3400-\u9FFF\uF900-\uFAFF]/.test(ch) ? 2 : 1);
    }, 0);
  }

  function applyPayloadToForm(form, payload) {
    const missingFields = [];

    Object.entries(payload).forEach(([fieldName, value]) => {
      if (typeof value === 'boolean') {
        const success = setCheckboxField(form, fieldName, value);
        if (!success) missingFields.push(fieldName);
        return;
      }

      const textValue = value == null ? '' : String(value);
      const success = setTextField(form, fieldName, textValue);
      if (!success) missingFields.push(fieldName);
    });

    return missingFields;
  }

  function decodeDefaultAppearance(daObject) {
    if (!daObject) return '';
    if (typeof daObject.decodeText === 'function') return daObject.decodeText();
    if (typeof daObject.asString === 'function') return daObject.asString();
    return String(daObject);
  }

  function normalizeProblematicFieldDA(pdfLib, pdfDoc, form, fontRef, fontResourceAlias = 'Noto') {
    const { PDFDict, PDFName, PDFString } = pdfLib;
    const acroFormDict = form?.acroForm?.dict;
    const fontAlias = PDFName.of(fontResourceAlias);
    const fontAliasToken = `/${fontResourceAlias}`;

    if (!acroFormDict) return;

    if (fontRef) {
      let defaultResources = acroFormDict.lookupMaybe(PDFName.of('DR'), PDFDict);
      if (!defaultResources) {
        defaultResources = pdfDoc.context.obj({});
        acroFormDict.set(PDFName.of('DR'), defaultResources);
      }

      let defaultFonts = defaultResources.lookupMaybe(PDFName.of('Font'), PDFDict);
      if (!defaultFonts) {
        defaultFonts = pdfDoc.context.obj({});
        defaultResources.set(PDFName.of('Font'), defaultFonts);
      }
      defaultFonts.set(fontAlias, fontRef);
    }

    const normalizeDaFontAlias = (daText) => {
      if (!daText || !daText.includes('Tf')) return daText;
      return daText
        .replace(/\/NotoS\b/g, fontAliasToken)
        .replace(/\/([^\s/]+)\s+(-?\d+(?:\.\d+)?)\s+Tf/g, `${fontAliasToken} $2 Tf`);
    };

    form.getFields().forEach((field) => {
      const acroField = field?.acroField;
      const dict = acroField?.dict;
      if (!dict) return;
      const daObject = dict.get(PDFName.of('DA'));
      const daText = decodeDefaultAppearance(daObject);
      const normalizedDa = normalizeDaFontAlias(daText);
      if (normalizedDa && normalizedDa.includes('Tf')) {
        dict.set(PDFName.of('DA'), PDFString.of(normalizedDa));
      }
    });

    if (acroFormDict) {
      const formDaObject = acroFormDict.get(PDFName.of('DA'));
      const formDaText = decodeDefaultAppearance(formDaObject);
      const normalizedFormDa = normalizeDaFontAlias(formDaText);
      if (normalizedFormDa && normalizedFormDa.includes('Tf')) {
        acroFormDict.set(PDFName.of('DA'), PDFString.of(normalizedFormDa));
      }
    }
  }

  async function embedCjkFont(pdfDoc, profile) {
    if (!globalScope.fontkit) throw new Error('fontkit 尚未載入');

    pdfDoc.registerFontkit(globalScope.fontkit);
    const fontBytes = await getCjkFontBytes(profile.fontPath);
    if (!fontBytes) throw new Error('字型載入失敗');
    const cjkFont = await pdfDoc.embedFont(fontBytes, { subset: profile.subsetFont });
    // 空白角色卡可能沒有任何文字。fontkit 無法寫出空的 CFF 子集，
    // 預先收錄空格即可讓空白卡照常完成匯出，不會在頁面畫出額外文字。
    if (profile.subsetFont) cjkFont.encodeText(' ');
    return { font: cjkFont, fontName: cjkFont?.name || '', fontPath: profile.fontPath };
  }

  // 只修正首繪字型的文字擷取對照表，不將它登錄為表單編輯字型。
  async function setLandscapeDisplayUnicode(pdfDoc, font) {
    await font.embed();
    const { PDFName, PDFHexString } = globalScope.PDFLib;
    const { context } = pdfDoc;
    const display = context.lookup(font.ref);
    // 這份 IdentityCID 字型的 GID 就是 CID。PDF.js 反查 CFF 字形時只能取一個
    // 字碼，故優先採用一般漢字，避免「長、力、月」等被同形部首搶走。
    const byCid = new Map();
    const face = font.embedder.font;
    for (const code of font.getCharacterSet()) {
      if (code < 32) continue;
      const cid = face.glyphForCodePoint(code).id;
      if (!cid) continue;
      const preferred = (code >= 0x3400 && code <= 0x9fff) || code === 0x20
        || '–‧／〈〉～　'.includes(String.fromCodePoint(code));
      if (preferred || !byCid.has(cid)) byCid.set(cid, code);
    }
    const entries = Array.from(byCid, ([cid, code]) => {
      const hex = PDFHexString.fromText(String.fromCodePoint(code)).asString().slice(4); // 去除 BOM
      return `<${cid.toString(16).padStart(4, '0')}> <${hex}>`;
    });
    const lines = [
      '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /NotoTC-CID-UCS def', '/CMapType 2 def',
      '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange'
    ];
    // 每個 bfchar 區塊最多 100 筆。
    for (let i = 0; i < entries.length; i += 100) {
      const group = entries.slice(i, i + 100);
      lines.push(`${group.length} beginbfchar`, ...group, 'endbfchar');
    }
    lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end', '');
    context.assign(display.get(PDFName.of('ToUnicode')), context.flateStream(lines.join('\n')));
  }

  // fontkit 匯出的子集是 CID-keyed CFF，pdf-lib 卻沿用原始 OTF 容器的標籤。
  // 僅修正這次嵌入的 CFF 子集，保留可編輯版的完整 OpenType 字型和範本字型。
  async function embedCjkSubset(pdfDoc, font) {
    await font.embed();
    const { PDFName, decodePDFRawStream } = globalScope.PDFLib;
    const parent = pdfDoc.context.lookup(font.ref);
    const descendant = parent.lookup(PDFName.of('DescendantFonts')).lookup(0);
    if (descendant.get(PDFName.of('Subtype')) !== PDFName.of('CIDFontType0')) return;
    const stream = descendant.lookup(PDFName.of('FontDescriptor')).lookup(PDFName.of('FontFile3'));
    if (stream?.dict.get(PDFName.of('Subtype')) !== PDFName.of('OpenType')) return;
    const bytes = decodePDFRawStream(stream).decode();
    if (bytes[0] === 1 && bytes[1] === 0) stream.dict.set(PDFName.of('Subtype'), PDFName.of('CIDFontType0C'));
  }

  function getFieldDefaultFontSize(field, fallback = 10) {
    try {
      const defaultAppearance = decodeDefaultAppearance(field?.acroField?.getDefaultAppearance?.());
      const match = /\/[^\s/]+\s+(-?\d+(?:\.\d+)?)\s+Tf/.exec(defaultAppearance);
      const fontSize = Number.parseFloat(match?.[1]);
      return Number.isFinite(fontSize) && fontSize > 0 ? fontSize : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function getMatchingPatternFontRule(fieldName, layoutSettings) {
    return layoutSettings.patternFontSizes.find((rule) => rule.pattern.test(fieldName));
  }

  function getMatchingTextColorRule(fieldName, layoutSettings) {
    return layoutSettings.textColorRules.find((rule) => rule.pattern.test(fieldName));
  }

  function setTextFieldDefaultRgbColor(field, rgbValues) {
    const numberPattern = '[-+]?(?:\\d*\\.)?\\d+';
    const colorOperatorPattern = new RegExp(
      `(?:${numberPattern}\\s+){3}${numberPattern}\\s+k\\b|` +
      `(?:${numberPattern}\\s+){2}${numberPattern}\\s+rg\\b|` +
      `${numberPattern}\\s+g\\b`,
      'g'
    );
    const defaultAppearance = decodeDefaultAppearance(field?.acroField?.getDefaultAppearance?.());
    const normalizedAppearance = defaultAppearance.replace(colorOperatorPattern, ' ').replace(/\s+/g, ' ').trim();
    const colorOperator = rgbValues.map((value) => String(Number(value))).join(' ');
    field.acroField.setDefaultAppearance(`${normalizedAppearance} ${colorOperator} rg`.trim());
  }

  function getPreferredFontSize(fieldName, field, layoutSettings) {
    if (layoutSettings.fixedFontSizes[fieldName]) return layoutSettings.fixedFontSizes[fieldName];
    if (fieldName === 'language1' && layoutSettings.namedFontSizes.alignment1) {
      return layoutSettings.namedFontSizes.alignment1;
    }
    if (layoutSettings.namedFontSizes[fieldName]) return layoutSettings.namedFontSizes[fieldName];
    const matchingRule = getMatchingPatternFontRule(fieldName, layoutSettings);
    if (matchingRule) return matchingRule.fontSize;
    return getFieldDefaultFontSize(field);
  }

  function getTextFieldRectangle(field) {
    try {
      const widget = field?.acroField?.getWidgets?.()[0];
      const rectangle = widget?.getRectangle?.();
      if (!rectangle || rectangle.width <= 0 || rectangle.height <= 0) return null;
      return rectangle;
    } catch (error) {
      return null;
    }
  }

  function getFittedFontSize(field, cjkFont, preferredSize, layoutSettings) {
    const text = field.getText?.() || '';
    const rectangle = getTextFieldRectangle(field);
    if (!text || !rectangle) return preferredSize;

    const lines = text.replace(/\r/g, '').split('\n');
    const widestLine = lines.reduce((widest, line) => {
      return Math.max(widest, cjkFont.widthOfTextAtSize(line || ' ', preferredSize));
    }, 0);
    const usableWidth = Math.max(1, rectangle.width - layoutSettings.horizontalPadding);
    const fontHeightAtOnePoint = cjkFont.heightAtSize(1);
    const usableHeight = Math.max(1, rectangle.height - layoutSettings.verticalPadding);
    const maxByWidth = widestLine > 0 ? preferredSize * (usableWidth / widestLine) : preferredSize;
    const lineHeightFactor = layoutSettings.fieldLineHeightFactors[field.getName()] || layoutSettings.lineHeightFactor;
    const maxByHeight = usableHeight / Math.max(1, lines.length * fontHeightAtOnePoint * lineHeightFactor);
    const fittedSize = Math.min(preferredSize, maxByWidth, maxByHeight);

    const minFontSize = layoutSettings.fieldMinFontSizes[field.getName()] || layoutSettings.minFontSize;
    return Math.max(minFontSize, Math.floor(fittedSize * 10) / 10);
  }

  function getWidthFittedFontSize(field, cjkFont, preferredSize, layoutSettings) {
    const text = field.getText?.() || '';
    const rectangle = getTextFieldRectangle(field);
    if (!text || !rectangle) return preferredSize;

    const widestLine = text.replace(/\r/g, '').split('\n').reduce((widest, line) => (
      Math.max(widest, cjkFont.widthOfTextAtSize(line || ' ', preferredSize))
    ), 0);
    const usableWidth = Math.max(1, getMeasuredWrapWidth(field, layoutSettings));
    const fittedSize = widestLine > 0 ? preferredSize * (usableWidth / widestLine) : preferredSize;
    // A field widened to fit its text exactly can compute 9.9999... for 10;
    // tolerate that rounding error before flooring to 0.1 pt.
    return Math.max(layoutSettings.minFontSize, Math.floor(Math.min(preferredSize, fittedSize) * 10 + 1e-6) / 10);
  }

  // Player-authored notes keep only their source line breaks in the field
  // value. Their appearance is wrapped here by measured glyph widths, so a
  // reader can still reflow the value after the player edits it. Each layout
  // lists these fields in measuredWrapFields.
  const NO_LINE_START_PATTERN = /^[、，。；：！？）」』】〉》…・,.;:!?)\]%×]/u;
  const NO_LINE_END_PATTERN = /[（「『【〈《(\[]$/u;
  const OPENING_BRACKET_PATTERN = /^[（「『【〈《(\[]/u;

  function hasUnclosedBracket(text) {
    const opened = (text.match(/[（「『【〈《(\[]/gu) || []).length;
    return opened > (text.match(/[）」』】〉》)\]]/gu) || []).length;
  }

  function getPdfWrapSegments(line) {
    const Segmenter = globalScope.Intl?.Segmenter;
    return Segmenter
      ? Array.from(new Segmenter('zh-Hant', { granularity: 'word' }).segment(line), ({ segment }) => segment)
      : Array.from(line);
  }

  // Each unit is the smallest run that may end a line. Closing punctuation
  // stays with the preceding word, bracketed text with the word before it,
  // and a number with what follows it ("8 金幣", "羊皮紙 ×10").
  function getPdfWrapUnits(line) {
    const units = [];
    getPdfWrapSegments(line).forEach((segment) => {
      const previous = units.at(-1);
      const previousText = previous?.trimEnd() || '';
      const spaced = previous !== undefined && previousText !== previous;
      const keepTogether = previous !== undefined && (
        /^\s+$/u.test(segment)
        || NO_LINE_START_PATTERN.test(segment)
        || NO_LINE_END_PATTERN.test(previousText)
        || hasUnclosedBracket(previousText)
        || /[\d×]$/u.test(previousText)
        || (!spaced && OPENING_BRACKET_PATTERN.test(segment))
      );
      if (keepTogether) units[units.length - 1] += segment;
      else units.push(segment);
    });
    return units;
  }

  // Equipment list items, each ending with its "、". Items inside a
  // container's brackets count too, so "背包（繩索、火把 ×10）" can continue on
  // the next line after any of its contents.
  function getPdfListItems(line) {
    return line.match(/[^、]+(?:、+|$)|、+/gu) || [];
  }

  // Fills each line with whole units. "、" always ends a unit, so a list item
  // is split only at the end of a line and only between words; a unit wider
  // than a full line is split by character. With breakAtListItems a line
  // ends only after "、", and only an item wider than a full line is split
  // like that.
  function wrapPdfTextToWidth(text, measureWidth, maxWidth, { breakAtListItems = false } = {}) {
    const fits = (value) => measureWidth(value) < maxWidth;
    const lines = [];
    String(text || '').split('\n').forEach((sourceLine) => {
      const line = sourceLine.trim();
      if (!line) {
        lines.push('');
        return;
      }
      let current = '';
      const placeUnits = (units) => units.forEach((unit) => {
        const candidate = `${current}${unit}`;
        if (fits(candidate.trimEnd())) {
          current = candidate;
          return;
        }
        if (current.trim()) lines.push(current.trimEnd());
        current = '';
        Array.from(unit.trimStart()).forEach((character) => {
          if (current && !fits(`${current}${character}`.trimEnd())) {
            lines.push(current.trimEnd());
            current = character.trimStart();
          } else {
            current += character;
          }
        });
      });
      if (!breakAtListItems) placeUnits(getPdfWrapUnits(line));
      else {
        getPdfListItems(line).forEach((item) => {
          const candidate = `${current}${item}`;
          if (fits(candidate.trimEnd())) current = candidate;
          else if (current.trim() && fits(item.trim())) {
            lines.push(current.trimEnd());
            current = item.trimStart();
          } else placeUnits(getPdfWrapUnits(item));
        });
      }
      if (current.trim()) lines.push(current.trimEnd());
    });
    return lines;
  }

  function getMeasuredWrapWidth(field, layoutSettings) {
    const widget = field.acroField.getWidgets()[0];
    const width = widget.getRectangle().width;
    const borderWidth = widget.getBorderStyle?.()?.getWidth?.() ?? 0;
    // pdf-lib lays out multiline text inside the border plus 1 pt of padding
    // and re-splits any line that is not strictly narrower than that.
    return Math.min(width - layoutSettings.horizontalPadding, width - 2 * (borderWidth + 1));
  }

  function layoutMeasuredWrapField(field, cjkFont, preferredSize, layoutSettings, text = field.getText?.() || '') {
    const rectangle = getTextFieldRectangle(field);
    if (!text || !rectangle) return { fontSize: preferredSize, lines: text ? text.split('\n') : [] };

    const fieldName = field.getName();
    const minimumTenths = Math.round((layoutSettings.fieldMinFontSizes[fieldName] || layoutSettings.minFontSize) * 10);
    const maxWidth = getMeasuredWrapWidth(field, layoutSettings);
    const usableHeight = Math.max(1, rectangle.height - layoutSettings.verticalPadding);
    const lineHeightFactor = layoutSettings.fieldLineHeightFactors[fieldName] || layoutSettings.lineHeightFactor;
    const wrapOptions = { breakAtListItems: layoutSettings.listWrapFields.includes(fieldName) };
    // Wrapping depends on the font size, so rewrap at each 0.1 pt step until
    // the lines fit the height or the field minimum is reached.
    for (let tenths = Math.round(preferredSize * 10); ; tenths -= 1) {
      const fontSize = tenths / 10;
      const lines = wrapPdfTextToWidth(text, (value) => cjkFont.widthOfTextAtSize(value, fontSize), maxWidth, wrapOptions);
      const height = lines.length * cjkFont.heightAtSize(fontSize) * lineHeightFactor;
      if (height <= usableHeight || tenths <= minimumTenths) return { fontSize, lines, overflow: height > usableHeight };
    }
  }

  // pdf-lib's appearance provider rewrites DA with the embedded font's name.
  // Restore the editing font alias, optionally carrying over the size the
  // appearance was drawn at so a reader redraws an edited field the same.
  function captureDefaultAppearances(field, appearanceKey) {
    return [field.acroField.dict, ...field.acroField.getWidgets().map(widget => widget.dict)]
      .map(dict => ({ dict, value: dict.get(appearanceKey) }));
  }

  function restoreDefaultAppearances(defaults, appearanceKey, fontSize) {
    const { PDFString } = globalScope.PDFLib;
    defaults.forEach(({ dict, value }) => {
      if (!value) {
        dict.delete(appearanceKey);
        return;
      }
      const text = decodeDefaultAppearance(value);
      if (fontSize === undefined || !/Tf/.test(text)) {
        dict.set(appearanceKey, value);
        return;
      }
      dict.set(appearanceKey, PDFString.of(
        text.replace(/(\/[^\s/]+\s+)(-?\d*\.?\d+)(\s+Tf)/, `$1${fontSize}$3`)
      ));
    });
  }

  function applyMeasuredWrapAppearances(form, cjkFont, layoutSettings, appearanceFontSizes = {}) {
    const PDFLib = globalScope.PDFLib;
    const appearanceKey = PDFLib.PDFName.of('DA');
    layoutSettings.measuredWrapFields.forEach((fieldName) => {
      let field;
      try {
        field = form.getTextField(fieldName);
      } catch (error) {
        return;
      }
      const preferredSize = appearanceFontSizes[fieldName] || getPreferredFontSize(fieldName, field, layoutSettings);
      // 直式列印版的短備註用單行基線垂直置中。若需縮得比原字級更小，仍按多行排版。
      const singleLineSize = layoutSettings.singleLineFontSizes[fieldName];
      if (singleLineSize && field.getText() && !/[\r\n]/.test(field.getText())) {
        const size = getWidthFittedFontSize(field, cjkFont, singleLineSize, layoutSettings);
        if (size >= preferredSize) {
          field.disableMultiline();
          field.setFontSize(size);
          field.defaultUpdateAppearances(cjkFont);
          return;
        }
      }
      const { fontSize, lines, overflow } = layoutMeasuredWrapField(field, cjkFont, preferredSize, layoutSettings);
      const wrappedText = lines.join('\n');
      // 直式以 1.15 倍字高估算，pdf-lib 預設則隔 1.2 倍才畫下一行。
      // 滿欄時只收緊初繪行距，在內框下方另留 2 pt 給字尾，保留原字級與編輯值。
      let drawFont = cjkFont;
      if (layoutSettings.nameField === 'name' && lines.length && !overflow) {
        const height = getTextFieldRectangle(field).height - layoutSettings.verticalPadding - 2;
        const box = height / lines.length / 1.2;
        if (box < cjkFont.heightAtSize(fontSize)) {
          drawFont = Object.create(cjkFont, { heightAtSize: { value: () => box } });
        }
      }
      const defaults = captureDefaultAppearances(field, appearanceKey);
      try {
        // Draw the measured lines with pdf-lib's own text field appearance
        // while the stored value keeps only the player's line breaks.
        field.setFontSize(fontSize);
        field.updateAppearances(cjkFont, (textField, widget) => (
          PDFLib.defaultTextFieldAppearanceProvider(Object.create(textField, {
            getText: { value: () => wrappedText },
            isMultiline: { value: () => true }
          }), widget, drawFont)
        ));
      } finally {
        restoreDefaultAppearances(
          defaults,
          appearanceKey,
          layoutSettings.keepDrawnSizeFields.includes(fieldName) ? fontSize : undefined
        );
      }
    });
  }

  // 列印版先用滿左欄的正常字級行數。兩欄都放不下時，將右欄的筆記計入分欄，
  // 讓後續的字級調整與詳頁溢位檢查使用相同的分行。
  function arrangeCompactClassFeatures(form, font, payload, details, profile, portrait) {
    if (!details.classSummary?.length) return;
    const layout = getPdfLayoutSettings(profile);
    const names = portrait ? ['class-a-1', 'class-a-2'] : ['classFeatures1', 'classFeatures2'];
    const fields = names.map(name => form.getTextField(name));
    const width = Math.min(...fields.map(field => getMeasuredWrapWidth(field, layout)));
    const height = Math.min(...fields.map(field => getTextFieldRectangle(field).height)) - 6;
    const size = getPreferredFontSize(names[0], fields[0], layout);
    // 直式使用正常初繪行距，避免末行碰到左下角的斜框。橫式與 fitLandscapeClassFeatures 相同。
    const leading = portrait ? font.heightAtSize(size) * 1.2 : size * 1.25;
    const wrap = text => wrapPdfTextToWidth(text, value => font.widthOfTextAtSize(value, size), width);
    const lines = wrap(normalizePdfOutputText(details.classSummary.join('\n'), profile));
    const notes = normalizePdfOutputText(details.notes || '', profile).replace(/\r/g, '').replace(/\t/g, ' ');
    const count = lines.length + (notes ? wrap(notes).length : 0);
    let split = Math.max(Math.floor(height / leading), Math.ceil(count / 2));
    if (split < lines.length && /^【.+】$/u.test(lines[split - 1])) split--;
    payload[names[0]] = lines.slice(0, split).join('\n');
    payload[names[1]] = [...lines.slice(split), notes].filter(Boolean).join('\n');
  }

  // 橫式角色紙的特性欄預設只放得下十行。高等兼職兩欄要用相同的行距，
  // 先收窄中日文字型預留的上下空白，再縮字。pdf-lib 的行距為字框高度的 1.2 倍。
  function fitLandscapeClassFeatures(form, cjkFont, layoutSettings) {
    const fields = ['classFeatures1', 'classFeatures2'].map(name => form.getTextField(name));
    const rows = Math.max(...fields.map(field => (field.getText() || '').split('\n').length));
    if (rows <= 10) return;
    const height = Math.min(...fields.map(field => getTextFieldRectangle(field).height)) - 6;
    const spacing = height / rows;
    const preferred = layoutSettings.fixedFontSizes.classFeatures1;
    const size = Math.max(7, Math.min(preferred, Math.floor(spacing / 1.25 * 10) / 10));
    const lineBox = Math.max(size * 1.25, spacing) / 1.2;
    const { PDFName, defaultTextFieldAppearanceProvider } = globalScope.PDFLib;
    const appearanceKey = PDFName.of('DA');
    const drawFont = Object.create(cjkFont, { heightAtSize: { value: () => lineBox } });
    fields.forEach(field => {
      const defaults = captureDefaultAppearances(field, appearanceKey);
      try {
        field.setFontSize(size);
        field.updateAppearances(cjkFont, (textField, widget) => (
          defaultTextFieldAppearanceProvider(textField, widget, drawFont)
        ));
      } finally {
        restoreDefaultAppearances(defaults, appearanceKey, size);
      }
    });
  }

  // suffix：截斷時接在最後的字（預設「…」；職業、子職欄用半形「...」）。接上之後整段仍在 usableWidth 內。
  function truncateTextToWidth(text, cjkFont, fontSize, usableWidth, suffix = '…') {
    const normalizedText = String(text || '').replace(/\r?\n/g, ' ').trim();
    if (cjkFont.widthOfTextAtSize(normalizedText, fontSize) <= usableWidth) return normalizedText;

    let shortened = '';
    for (const character of normalizedText) {
      if (cjkFont.widthOfTextAtSize(`${shortened}${character}${suffix}`, fontSize) > usableWidth) break;
      shortened += character;
    }
    return shortened ? `${shortened}${suffix}` : suffix;
  }

  // 同調欄一列一件。太長時在原欄留下提示，完整名稱隨裝備一起量測、續印，
  // 即使不附物品詳情，紙本也能對回同調狀態。
  function fitAttunedNames(form, font, layout, payload, portrait) {
    const full = [];
    for (let n = 1; n <= 3; n++) {
      const field = (portrait ? 'MI' : 'attunedItem') + n;
      const name = payload[field];
      if (!name) continue;
      const width = getMeasuredWrapWidth(form.getTextField(field), layout);
      const preview = truncateTextToWidth(name, font, 7, width);
      if (preview !== name) {
        payload[field] = preview;
        full.push(`同調 ${n}：${name}`);
      }
    }
    const gear = portrait ? 'Equip' : 'equipment1';
    if (full.length) payload[gear] = [...full, payload[gear]].filter(Boolean).join('\n');
  }

  // 職業、子職欄（橫式 Class1／Subclass1、官方直式 class／sub；四種版面同一套，使用者 12-02）：先降字級，最低 8 pt，之後不再降；
  // 8 pt 還放不下時，先保留完整的職業／子職和 /...。單一長名仍可在字尾截短。
  const CLASS_NAME_FIELDS = Object.freeze(['Class1', 'Subclass1', 'class', 'sub']);
  const CLASS_NAME_MIN_FONT_SIZE = 8;
  // 這一次匯出在 8 pt 截斷過的職業、子職欄（fitPayloadTextFields 開頭清空；可編輯版的外觀字級讀它）。
  const truncatedClassNameFields = new Set();

  function fitClassNameField(field, cjkFont, preferredSize, layoutSettings, parts) {
    const text = (field.getText?.() || '').replace(/\r?\n/g, ' ').trim();
    const rectangle = getTextFieldRectangle(field);
    const preferred = Math.max(CLASS_NAME_MIN_FONT_SIZE, preferredSize || CLASS_NAME_MIN_FONT_SIZE);
    if (!text || !rectangle) return preferred;
    const usableWidth = Math.max(1, rectangle.width - layoutSettings.horizontalPadding);
    const usableHeight = Math.max(1, rectangle.height - layoutSettings.verticalPadding);
    const lineHeightFactor = layoutSettings.fieldLineHeightFactors[field.getName()] || layoutSettings.lineHeightFactor;
    const width = cjkFont.widthOfTextAtSize(text, preferred);
    const maxByWidth = width > 0 ? preferred * (usableWidth / width) : preferred;
    const maxByHeight = usableHeight / Math.max(0.001, cjkFont.heightAtSize(1) * lineHeightFactor);
    const fitted = Math.floor(Math.min(preferred, maxByWidth, maxByHeight) * 10 + 1e-6) / 10;
    if (fitted >= CLASS_NAME_MIN_FONT_SIZE) return fitted;
    if (cjkFont.widthOfTextAtSize(text, CLASS_NAME_MIN_FONT_SIZE) > usableWidth) {
      let shortened;
      if (parts?.length > 1) {
        for (let n = parts.length - 1; n > 0; n--) {
          const group = parts.slice(0, n).join('/') + '/...';
          if (cjkFont.widthOfTextAtSize(group, CLASS_NAME_MIN_FONT_SIZE) <= usableWidth) {
            shortened = group;
            break;
          }
        }
        if (!shortened) shortened = truncateTextToWidth(parts[0] + '/...', cjkFont, CLASS_NAME_MIN_FONT_SIZE, usableWidth, '/...');
      }
      field.setText(shortened || truncateTextToWidth(text, cjkFont, CLASS_NAME_MIN_FONT_SIZE, usableWidth, '...'));
      truncatedClassNameFields.add(field.getName());
    }
    return CLASS_NAME_MIN_FONT_SIZE;
  }

  function fitWidthOnlyField(field, cjkFont, preferredSize, layoutSettings) {
    const fittedSize = getWidthFittedFontSize(field, cjkFont, preferredSize, layoutSettings);
    const truncationMinimum = layoutSettings.truncateAtMinimumFields[field.getName()];
    if (!truncationMinimum || fittedSize >= truncationMinimum) return fittedSize;

    const rectangle = getTextFieldRectangle(field);
    if (!rectangle) return truncationMinimum;
    const usableWidth = Math.max(1, getMeasuredWrapWidth(field, layoutSettings));
    field.setText(truncateTextToWidth(field.getText(), cjkFont, truncationMinimum, usableWidth));
    return truncationMinimum;
  }

  function expandCompactDamageFields(form, cjkFont, layoutSettings, payload) {
    for (let slot = 1; slot <= 7; slot += 1) {
      try {
        const damage = `dmg_type_${slot}`;
        const note = `wp-note-${slot}`;
        const damageField = form.getTextField(damage);
        const noteField = form.getTextField(note);
        const damageText = payload[damage] || '';
        const damageWidgets = damageField.acroField?.getWidgets?.() || [];
        const noteWidgets = noteField.acroField?.getWidgets?.() || [];
        if (!damageText || damageWidgets.length === 0 || noteWidgets.length === 0) continue;

        const requiredWidth = cjkFont.widthOfTextAtSize(damageText, layoutSettings.truncateAtMinimumFields[damage])
          + (damageWidgets[0].getRectangle().width - getMeasuredWrapWidth(damageField, layoutSettings));
        // 只借用備註欄的空白。原本就放不下的備註改印頁碼，仍須為指引留寬。
        const noteSize = layoutSettings.truncateAtMinimumFields[note];
        const noteWidth = getMeasuredWrapWidth(noteField, layoutSettings);
        const noteTextWidth = cjkFont.widthOfTextAtSize(payload[note] || '', noteSize);
        const reserve = noteTextWidth > noteWidth ? cjkFont.widthOfTextAtSize('第9999頁', noteSize) : noteTextWidth;
        damageWidgets.forEach((damageWidget, widgetIndex) => {
          const damageRectangle = damageWidget.getRectangle();
          if (requiredWidth <= damageRectangle.width) return;

          const noteWidget = noteWidgets[widgetIndex] || noteWidgets[0];
          const noteRectangle = noteWidget.getRectangle();
          const originalGap = Math.max(0, noteRectangle.x - (damageRectangle.x + damageRectangle.width));
          const expandedDamageRight = damageRectangle.x + requiredWidth;
          const noteRight = noteRectangle.x + noteRectangle.width;
          const shiftedNoteLeft = expandedDamageRight + originalGap;
          // 即使傷害遠長於整列，兩欄的右界都不可越過範本。整段改在補充頁列印。
          if (noteRight - shiftedNoteLeft < reserve + noteRectangle.width - noteWidth) return;

          damageWidget.setRectangle({
            ...damageRectangle,
            width: requiredWidth
          });
          noteWidget.setRectangle({
            ...noteRectangle,
            x: shiftedNoteLeft,
            width: noteRight - shiftedNoteLeft
          });
        });
      } catch (error) {
        // Both fields are optional for compatibility with alternative templates.
      }
    }
  }

  function fitSpellNoteField(field, cjkFont, layoutSettings) {
    const text = (field.getText?.() || '').replace(/\r?\n/g, ' ').trim();
    const rectangle = getTextFieldRectangle(field);
    if (!text || !rectangle) return false;

    const settings = layoutSettings.spellNotes;
    const fontSizes = settings.fontSizes.length ? settings.fontSizes : [8];
    const usableWidth = Math.max(1, rectangle.width - layoutSettings.horizontalPadding);
    const fittedFontSize = fontSizes.find((fontSize) => (
      cjkFont.widthOfTextAtSize(text, fontSize) <= usableWidth
    ));

    field.disableMultiline();
    if (fittedFontSize) {
      field.setText(text);
      field.setFontSize(fittedFontSize);
      return true;
    }

    const minimumFontSize = fontSizes.at(-1);
    field.setText(settings.truncateAtMinimum
      ? truncateTextToWidth(text, cjkFont, minimumFontSize, usableWidth)
      : text);
    field.setFontSize(minimumFontSize);
    if (!settings.truncateAtMinimum) {
      console.warn(`PDF 法術備註超過可讀單行容量：`, text);
    }
    return true;
  }

  function configureEditableMultilineFields(form, layoutSettings) {
    layoutSettings.editableFixedMultilineFields.forEach((fieldName) => {
      try {
        const field = form.getTextField(fieldName);
        field.enableMultiline();
        field.disableScrolling();
      } catch (error) {
        // The field is optional for compatibility with alternative templates.
      }
    });

    layoutSettings.editableScrollableFields.forEach((fieldName) => {
      try {
        const field = form.getTextField(fieldName);
        field.enableMultiline();
        field.enableScrolling();
      } catch (error) {
        // The field is optional for compatibility with alternative templates.
      }
    });
  }

  function applyTemplateFieldSettings(form, layoutSettings) {
    // Named sizes are preferred sizes for populated fields, but also form the
    // editable baseline when a conditional field has no exported value. This
    // prevents the template's 0 Tf auto-size from taking over when a player
    // later fills a blank field such as extra1.
    Object.entries(layoutSettings.namedFontSizes).forEach(([fieldName, fontSize]) => {
      try {
        form.getTextField(fieldName).setFontSize(fontSize);
      } catch (error) {
        // The field is optional for compatibility with alternative templates.
      }
    });

    Object.entries(layoutSettings.fixedFontSizes).forEach(([fieldName, fontSize]) => {
      try {
        form.getTextField(fieldName).setFontSize(fontSize);
      } catch (error) {
        // The field is optional for compatibility with alternative templates.
      }
    });

    for (let row = 1; row <= layoutSettings.spellRows.count; row += 1) {
      try {
        const field = form.getTextField(`sp-level-${row}`);
        field.setFontSize(layoutSettings.spellRows.fontSize);
        if (layoutSettings.spellRows.alignment === 'right') {
          field.setAlignment(globalScope.PDFLib.TextAlignment.Right);
        }
      } catch (error) {
        // The row is optional for compatibility with alternative templates.
      }
    }
  }

  function alignNameFields(form, layoutSettings) {
    // Only the third-party layout centers its name and shares bounds with Name2.
    if (layoutSettings.nameField !== 'Name1') return;
    const nameField = form.getTextField('Name1');
    nameField.setAlignment(globalScope.PDFLib.TextAlignment.Center);
    try {
      const englishNameField = form.getTextField('Name2');
      const nameRectangle = nameField.acroField.getWidgets()[0].getRectangle();
      englishNameField.acroField.getWidgets().forEach((widget) => {
        // Share Name1's horizontal bounds while preserving the second row.
        widget.setRectangle({
          ...widget.getRectangle(),
          x: nameRectangle.x,
          width: nameRectangle.width
        });
      });
      englishNameField.setAlignment(globalScope.PDFLib.TextAlignment.Center);
    } catch (error) {
      // Name2 is optional for compatibility with alternative templates.
    }
  }

  function applyFieldAdjustments(form, layoutSettings) {
    Object.entries(layoutSettings.fieldAdjustments).forEach(([fieldName, adjustment]) => {
      try {
        const field = form.getField(fieldName);
        let referenceRectangle = null;
        let yAlignmentRectangle = null;
        if (adjustment.relativeTo) {
          referenceRectangle = form.getField(adjustment.relativeTo)
            .acroField?.getWidgets?.()[0]?.getRectangle?.() || null;
        }
        if (adjustment.alignYTo) {
          yAlignmentRectangle = form.getField(adjustment.alignYTo)
            .acroField?.getWidgets?.()[0]?.getRectangle?.() || null;
        }
        field.acroField?.getWidgets?.().forEach((widget) => {
          const rectangle = widget.getRectangle();
          const expandLeft = adjustment.expandLeft || 0;
          widget.setRectangle({
            x: adjustment.x ?? (
              referenceRectangle
                ? referenceRectangle.x + (adjustment.referenceXOffset || 0)
                : rectangle.x + (adjustment.dx || 0) - expandLeft
            ) - (referenceRectangle ? expandLeft : 0),
            y: adjustment.y ?? (
              yAlignmentRectangle
                ? yAlignmentRectangle.y + (adjustment.dy || 0)
                : rectangle.y + (adjustment.dy || 0)
            ),
            width: adjustment.width ?? (rectangle.width + expandLeft),
            height: adjustment.height ?? rectangle.height
          });
        });
        if (adjustment.alignment === 'right' && typeof field.setAlignment === 'function') {
          field.setAlignment(globalScope.PDFLib.TextAlignment.Right);
        }
      } catch (error) {
        // The field is optional for compatibility with alternative templates.
      }
    });
  }

  function fitPayloadTextFields(form, payload, cjkFont, layoutSettings, classNameParts) {
    truncatedClassNameFields.clear();
    Object.entries(payload).forEach(([fieldName, value]) => {
      if (typeof value === 'boolean') return;
      try {
        const field = form.getTextField(fieldName);
        if (layoutSettings.spellNotePattern?.test(fieldName) && fitSpellNoteField(field, cjkFont, layoutSettings)) {
          return;
        }
        // Sized together with their wrapped lines in applyMeasuredWrapAppearances().
        if (layoutSettings.measuredWrapFields.includes(fieldName)) return;
        const preferredSize = getPreferredFontSize(fieldName, field, layoutSettings);
        const matchingRule = getMatchingPatternFontRule(fieldName, layoutSettings);
        const fontSize = CLASS_NAME_FIELDS.includes(fieldName)
          ? fitClassNameField(field, cjkFont, preferredSize, layoutSettings, classNameParts?.[fieldName])
          : layoutSettings.fixedFontSizes[fieldName] || matchingRule?.fixed
          ? preferredSize
          : layoutSettings.widthOnlyFitFields.includes(fieldName)
            ? fitWidthOnlyField(field, cjkFont, preferredSize, layoutSettings)
            : getFittedFontSize(field, cjkFont, preferredSize, layoutSettings);
        field.setFontSize(fontSize);
        const textColorRule = getMatchingTextColorRule(fieldName, layoutSettings);
        if (textColorRule?.rgb) setTextFieldDefaultRgbColor(field, textColorRule.rgb);
        if (layoutSettings.centeredFields.includes(fieldName)) {
          field.setAlignment(globalScope.PDFLib.TextAlignment.Center);
        }
        if (/^sp-level-\d+$/.test(fieldName) && layoutSettings.spellRows.alignment === 'right') {
          field.setAlignment(globalScope.PDFLib.TextAlignment.Right);
        }
      } catch (error) {
        // Non-text fields and absent fields are already reported by payload application.
      }
    });
  }

  const EDITABLE_APPEARANCE_FONT_SIZES = Object.freeze({
    Subclass1: 14,
    Class1: 14,
    Specie1: 14,
    Background2: 14,
    alignment1: 14,
    language1: 14,
    Level1: 18,
    ...ORIGIN_AND_ATTUNEMENT_SIZES,
    proficiencyBonus1: 8,
    Name1: 18,
    hp_max1: 18,
    hp_dice_max1: 12,
    spell_cast_attri1: 14,
    spell_cast_Mod1: 18,
    spell_cast_DC1: 18,
    spell_cast_toHit1: 18,
    AC1: 18,
    speed1: 18,
    passivePerception1: 18,
    initiative1: 18,
    Exp1: 9,
    toolsProficiency1: 10,
    weaponsProficiency1: 10,
    extra1: 10,
    ...Object.fromEntries(['cp', 'sp', 'gp', 'pp'].map(coin => [`${coin}-coin1`, 12])),
    ...Object.fromEntries(['str', 'dex', 'con', 'int', 'wis', 'cha'].flatMap(ability => [
      [`${ability}1`, 10],
      [`${ability}Mod1`, 18],
      [`${ability}SaveMod1`, 13]
    ])),
    ...Object.fromEntries(Array.from({ length: 7 }, (_, index) => index + 1).flatMap(row => [
      [`attack-weap-name-${row}`, 14],
      [`toHit${row}`, 14],
      [`dmg_type_${row}`, 12],
      [`wp-note-${row}`, 12]
    ])),
    ...Object.fromEntries(Array.from({ length: SPELL_ROW_COUNT }, (_, index) => index + 1).flatMap(row => [
      [`sp-level-${row}`, 14],
      [`sp-name-${row}`, 14],
      [`sp-cast-time-${row}`, 12],
      [`sp-range-${row}`, 12],
      [`note${row}`, 12]
    ])),
    ...Object.fromEntries(Array.from({ length: 9 }, (_, index) => [
      `spell-level-${index + 1}`, 16
    ]))
  });

  function getEditableAppearanceFontSize(field, cjkFont, preferredSize, layoutSettings) {
    // 職業、子職欄在 8 pt 截斷過的：外觀也停在 8 pt（縮短的文字不再放大）。
    if (truncatedClassNameFields.has(field.getName())) return CLASS_NAME_MIN_FONT_SIZE;
    if (field.isMultiline()) {
      return getFittedFontSize(field, cjkFont, preferredSize, layoutSettings);
    }
    const text = (field.getText() || '').replace(/\r?\n/g, ' ');
    const widget = field.acroField.getWidgets()[0];
    const rectangle = getTextFieldRectangle(field);
    if (!widget || !rectangle) return preferredSize;

    // A reader redraws an edited field from DA alone, so this size must also
    // suit its redraw. Fit 70% of the font's line box inside the text area
    // pdf-lib draws in, blank fields included: a single line's glyphs never
    // fill the whole box, and Adobe Reader redraws edits at this ratio
    // without clipping or shifting the text.
    const EDITABLE_LINE_BOX_RATIO = 0.7;
    const borderWidth = widget.getBorderStyle?.()?.getWidth?.() ?? 0;
    const maxByHeight = Math.max(1, rectangle.height - 2 * (borderWidth + 1))
      / Math.max(0.001, cjkFont.heightAtSize(1) * EDITABLE_LINE_BOX_RATIO);
    const maxByWidth = text.trim()
      ? Math.max(1, rectangle.width - layoutSettings.horizontalPadding)
        / Math.max(0.001, cjkFont.widthOfTextAtSize(text, 1))
      : preferredSize;
    // Below the readable minimum, keep that size and let the text overflow;
    // the field value still holds the full text.
    const minimumFontSize = Math.min(
      preferredSize,
      layoutSettings.fieldMinFontSizes[field.getName()] || layoutSettings.minFontSize
    );
    return Math.max(minimumFontSize, Math.floor(Math.min(preferredSize, maxByWidth, maxByHeight) * 10) / 10);
  }

  function applyEditableAppearanceFontSizes(form, cjkFont, layoutSettings, attackGuides) {
    const appearanceKey = globalScope.PDFLib.PDFName.of('DA');
    for (const [fieldName, preferredSize] of Object.entries(EDITABLE_APPEARANCE_FONT_SIZES)) {
      if (layoutSettings.measuredWrapFields.includes(fieldName)) continue;
      let field;
      try {
        field = form.getTextField(fieldName);
      } catch (error) {
        continue;
      }
      const defaults = captureDefaultAppearances(field, appearanceKey);
      let fontSize;
      try {
        // DA keeps the size drawn here so an edited field looks unchanged.
        fontSize = getEditableAppearanceFontSize(field, cjkFont, preferredSize, layoutSettings);
        field.setFontSize(fontSize);
        if (layoutSettings.centeredFields.includes(fieldName)) {
          field.setAlignment(globalScope.PDFLib.TextAlignment.Center);
        }
        // 攻擊長名、傷害及備註的全文已在同列或補充頁。初次顯示省略號或頁碼，
        // /V 仍放原字串，讓玩家點入原欄位就能編輯。
        const value = field.getText() || '';
        const preview = attackGuides?.[fieldName] || (/^attack-weap-name-\d+$/.test(fieldName)
          ? truncateTextToWidth(value, cjkFont, fontSize, getMeasuredWrapWidth(field, layoutSettings)) : value);
        if (preview === value) field.defaultUpdateAppearances(cjkFont);
        else field.updateAppearances(cjkFont, (textField, widget, font) => (
          globalScope.PDFLib.defaultTextFieldAppearanceProvider(Object.create(textField, {
            getText: { value: () => preview }
          }), widget, font)
        ));
      } finally {
        restoreDefaultAppearances(defaults, appearanceKey, fontSize);
      }
    }
  }

  function markAllTextFieldsDirtyForFlattening(form) {
    form.getFields().forEach((field) => {
      if (typeof field?.getText !== 'function' || typeof field?.setText !== 'function') return;

      // Interactive readers can rebuild an incomplete blank /AP, but after
      // flattening that appearance becomes a page XObject with no form field
      // left to regenerate it. Reapply the current value so pdf-lib rebuilds
      // every text appearance before the AcroForm is removed.
      field.setText(field.getText() || '');
    });
  }

  // 橫式先用各版本的實際字型算好分頁，才能在前兩頁填入正確的頁碼。
  const DETAIL_COLUMN_WIDTH = 254;
  const DETAIL_BODY_SIZE = 9;
  const DETAIL_TITLE_SIZE = 10.5;
  const DETAIL_TOP = 539;
  const DETAIL_BOTTOM = 32;
  const DETAIL_SECTION_HEIGHT = 25;
  const SPELL_ROW_HEIGHT = 19.25;
  const SPELL_HEADER_HEIGHT = 23;
  const SPELL_COLUMNS = [
    ['sp-level-', '環', 27], ['sp-name-', '法術名稱', 135], ['sp-source-', '來源', 121],
    ['sp-cast-time-', '施法時間', 71], ['sp-range-', '射程', 82],
    ['sp-c-', '專注', 32, true], ['sp-r-', '儀式', 32, true], ['sp-m-', '材料', 32, true],
    ['note', '學派、持續時間與備註', 266]
  ];

  // 橫式直接排在特性後。直式只有原欄放不下的項目列全文，兩段分別記錄起頁。
  function appendCharacterProfile(sections, fields, measure, reserve) {
    const items = [];
    for (const [field, title] of [['APP', '外貌'], ['BG_AND_PER', '背景故事與性格']]) {
      const text = fields?.[field];
      if (!text) continue;
      if (measure) {
        const fitted = measure(field, text);
        if (!fitted.overflow) continue;
        reserve(field, 'profile', '全文', fitted.lines);
      }
      items.push({ title, text, guideField: field });
    }
    if (items.length) sections.push({ kind: 'profile', title: '角色介紹', items });
  }

  function paginateDetails(sections, font, editable, previousPages, portrait = false) {
    const columns = portrait ? 2 : 3;
    const columnTop = portrait ? 715 : DETAIL_TOP;
    const columnWidth = portrait ? 264 : DETAIL_COLUMN_WIDTH;
    const pages = [];
    const firstPage = {};
    const bodyLine = editable ? DETAIL_BODY_SIZE * 1.5 : font.heightAtSize(DETAIL_BODY_SIZE) * 1.2;
    const titleLine = font.heightAtSize(DETAIL_TITLE_SIZE) * 1.2;
    // Windows Edge 重畫文字時可能只在 /V 的換行處斷行。將量好的行也寫入欄位，
    // 避免中文長段落超出右界。段落邊界另用於估算編輯所需的留白。
    const wrap = (text, size, width) => text.split('\n').flatMap(paragraph => {
      const rows = wrapPdfTextToWidth(paragraph, value => font.widthOfTextAtSize(value, size), width);
      return rows.map((line, i) => ({ line, last: i === rows.length - 1 }));
    });
    const blockText = rows => rows.map(row => row.line).join('\n');
    // 短段落之間留一行修改空間。長段落依折行數預留，總共最多三行。
    // 跨欄時先放正文，避免只為空行增加一頁。
    const bodyHeight = rows => {
      if (!editable || rows.length < 2) return rows.length * bodyLine;
      const gaps = rows.slice(0, -1).filter(row => row.last).length;
      const wraps = rows.length - 1 - gaps;
      return (rows.length + Math.min(3, gaps, Math.max(1, wraps))) * bodyLine;
    };
    let column = columns - 1;
    let top = DETAIL_BOTTOM;
    const nextColumn = () => {
      column = (column + 1) % columns;
      if (!column) pages.push([]);
      top = columnTop;
    };
    for (const section of sections) {
      let heading = true;
      let continued = false;
      for (const item of section.items) {
        const title = wrap(item.title, DETAIL_TITLE_SIZE, columnWidth - 17);
        const lines = item.text ? wrap(item.text, DETAIL_BODY_SIZE, columnWidth - 9) : [];
        // 超長自填名稱也能跨欄，標題至少與一行內文同行。
        if (title.length > 2) lines.unshift(...title.splice(1));
        const titleHeight = title.length * titleLine + 2;
        const space = () => top - DETAIL_BOTTOM - (heading ? DETAIL_SECTION_HEIGHT : 0) - titleHeight - 5;
        const capacity = () => Math.floor(space() / bodyLine);
        do {
          const required = bodyHeight(lines);
          const whole = titleHeight + 5 + required + DETAIL_SECTION_HEIGHT;
          // 角色介紹優先利用職業特性後的餘白，可跨欄接續；一般規則盡量整筆放在同一欄。
          if (space() < Math.min(2, lines.length) * bodyLine
            || (section.kind !== 'profile' && required > space() && whole <= columnTop - DETAIL_BOTTOM)) {
            nextColumn();
            heading = true;
          }
          const page = pages.at(-1);
          // 欄位指引要指向該筆補充資料真正開始的頁面，前面的長筆記可能已跨頁。
          if (item.guideField && !firstPage[item.guideField]) firstPage[item.guideField] = previousPages + pages.length;
          if (heading) {
            if (!firstPage[section.kind]) firstPage[section.kind] = previousPages + pages.length;
            page.push({ column, top, section: section.title + (continued ? '（續）' : '') });
            top -= DETAIL_SECTION_HEIGHT;
            heading = false;
            continued = true;
          }
          const body = lines.splice(0, capacity());
          const height = body.length ? Math.min(bodyHeight(body), space()) + 5 : 0;
          page.push({ column, top, title: blockText(title), titleHeight, text: blockText(body), height });
          top -= titleHeight + height + 6;
          if (lines.length) {
            nextColumn();
            heading = true;
          }
        } while (lines.length);
      }
    }
    // 最後一頁的空欄留作可填寫的筆記。只有真正空下來的區域才建立欄位。
    if (pages.length) {
      for (; column < columns; column++, top = columnTop) {
        if (top - DETAIL_BOTTOM > 100) pages.at(-1).push({ column, top: top - 4, memo: true });
      }
    }
    return { pages, firstPage };
  }

  function supplementTextWriter(pdfDoc, form, font, compact, fontAlias) {
    const { PDFName, TextAlignment, grayscale } = globalScope.PDFLib;
    const ink = grayscale(0.09);
    // 固定版直接畫出已分行的文字，共用原頁的子集字型，免建數百個暫時表單欄位。
    // 可編輯版每格獨立命名，依閱讀順序登記，沿用原頁的 DA 別名。
    return (page, name, value, x, top, width, height, size, multiline = false, centered = false) => {
      if (compact) {
        if (!value) return;
        const lineHeight = font.heightAtSize(size) * 1.2;
        const baseline = top - height / 2 + (value.split('\n').length - 1) * lineHeight / 2 - size * 0.38;
        const left = centered ? x + (width - font.widthOfTextAtSize(value, size)) / 2 : x + 2;
        page.drawText(value, { x: left, y: baseline, lineHeight, font, size, color: ink });
        return;
      }
      const field = form.createTextField(name);
      if (multiline) field.enableMultiline();
      if (centered) field.setAlignment(TextAlignment.Center);
      const da = `/${fontAlias} ${size} Tf 0 g`;
      field.acroField.setDefaultAppearance(da);
      if (value && !multiline) field.setText(value);
      field.addToPage(page, { x, y: top - height, width, height, font, borderWidth: 0,
        borderColor: undefined, backgroundColor: undefined, textColor: ink });
      if (multiline && value) {
        field.setText(value);
        // 9 pt 內文的預設行距約 16 pt，閱讀器重繪常落在 12–13 pt。
        // 首繪也用接近的行距，讓預留的空間能供玩家繼續填寫。
        field.updateAppearances(font, () => globalScope.PDFLib.drawTextField({
          x: 0, y: 0, width, height, borderWidth: 0, padding: 1,
          font: font.name, fontSize: size, textColor: ink,
          textLines: value.split('\n').map((line, i) => ({
            encoded: font.encodeText(line), x: 1, y: height - size * (1.2 + i * 1.4)
          }))
        }));
      }
      field.acroField.setDefaultAppearance(da);
      form.markFieldAsClean(field.ref);
      // 續頁每欄只顯示一次，仿範本將欄位與註解合一。否則 Poppler 會把
      // 修改寫到子註解的 /V，表單樹仍讀出父欄位的舊值。
      const widgetRef = field.acroField.Kids().get(0);
      const dict = field.acroField.dict;
      for (const [key, item] of pdfDoc.context.lookup(widgetRef).entries()) {
        if (key !== PDFName.of('Parent')) dict.set(key, item);
      }
      dict.delete(PDFName.of('Kids'));
      page.node.removeAnnot(widgetRef);
      page.node.addAnnot(field.ref);
      pdfDoc.context.delete(widgetRef);
    };
  }

  // 續頁的職業與施法列各有來源鍵。即使同屬性、同名法術，也不合併職業。
  function planOverviews(details, profile, portrait) {
    if (!details.hasOverview) return [];
    const pages = [];
    const limit = 12;
    const normalize = value => normalizePdfOutputText(String(value ?? ''), profile);
    const classes = details.classes.map(row => [row.name, row.level, row.subclass,
      row.die ? row.level + 'd' + row.die : ''].map(normalize));
    const casters = details.casters.map(row => [row.name, row.ability, row.modifier, row.saveDc, row.attack,
      row.cantrips, row.prepared].map(normalize));
    for (let i = 0; i < Math.max(classes.length, casters.length); i += limit) {
      const jobs = classes.slice(i, i + limit);
      const magic = casters.slice(i, i + limit);
      const rows = list => Math.max(2, list.length > 4 && portrait ? Math.ceil(list.length / 2) : list.length);
      const pact = i === 0 ? details.pact : null;
      const height = list => list.length ? 50 + rows(list) * 21 : 0;
      const tables = portrait ? height(jobs) + height(magic) + (jobs.length && magic.length ? 10 : 0)
        : Math.max(height(jobs), height(magic));
      pages.push({ jobs, magic, pact, offset: i, height: tables + (pact ? 42 : 0) });
    }
    return pages;
  }

  // 以向量線條繪製直式續頁。只使用原頁已載入的字型，不引用原稿圖像。
  function sheetLines(page, font) {
    const gray = globalScope.PDFLib.grayscale;
    const line = (x, y, x2, y2, weight = 0.5, shade = 0.6) =>
      page.drawLine({ start: { x, y }, end: { x: x2, y: y2 }, color: gray(shade), thickness: weight });
    const text = (value, x, y, size, span, shade = 0.12) => {
      const unit = font.widthOfTextAtSize(value, 1);
      size = Math.min(size, (span - 4) / (unit || 1));
      page.drawText(value, { x: x + (span - unit * size) / 2, y: y - size * 0.35, font, size, color: gray(shade) });
    };
    const frame = (x, top, w, h) => {
      for (const d of [0, 2.2]) {
        const l = x + d, r = x + w - d, t = top - d, b = top - h + d, c = 7 - d;
        const points = [[l+c,t],[r-c,t],[r,t-c],[r,b+c],[r-c,b],[l+c,b],[l,b+c],[l,t-c]];
        points.forEach(([a, z], i) => line(a, z, ...points[(i + 1) % 8], d ? 0.5 : 1.45, 0.14));
      }
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        const cx = a === 1 ? x : x+w, cy = b === 1 ? top-h : top;
        line(cx+2*a, cy+11*b, cx+11*a, cy+2*b, 0.7, 0.17);
        line(cx, cy+2*b, cx+2*a, cy, 2, 0.14);
      }
    };
    return { line, text, frame };
  }

  function drawOverview(page, font, form, addText, overview, top, compact, portrait) {
    const { line, frame, text } = sheetLines(page, font);
    const { jobs, magic, pact, offset } = overview;
    const table = (id, rows, title, labels, ratios, x, start, width) => {
      if (!rows.length) return start;
      const columns = portrait && rows.length > 4 ? 2 : 1;
      const count = Math.max(2, Math.ceil(rows.length / columns));
      const h = 50 + 21 * count;
      const w = (width - 12) / columns;
      if (portrait) frame(x, start, width, h);
      else page.drawRectangle({ x, y: start - 24, width, height: 24, color: globalScope.PDFLib.grayscale(0.91) });
      text(title, x, start - 12, 11.5, width);
      line(x+5, start-23, x+width-5, start-23, 0.75, 0.18);
      for (let c = 0; c < columns; c++) {
        const left = x + 6 + w*c;
        if (c) line(left, start-24, left, start-h+5, 0.95, 0.16);
        let cell = left;
        const cells = labels.map((heading, j) => {
          const span = w * ratios[j] / 100;
          text(heading, cell, start-34, 8.55, span, 0.26);
          if (j) line(cell, start-26, cell, start-h+6);
          const x = cell + 1;
          cell += span;
          return { x, span };
        });
        for (let k = 0; k < count; k++) {
          const n = c*count + k;
          const y = start-44-k*21;
          line(left+2, y, left+w-2, y);
          cells.forEach(({ x, span }, j) => {
            const v = rows[n]?.[j] || '';
            const size = Math.min(10, (span - 6) / (font.widthOfTextAtSize(v, 1) || 1));
            addText(page, id + '-' + (offset+n+1) + '-' + (j+1), v, x, y, span-2, 20, size, false, true);
          });
        }
      }
      return start - h;
    };
    const w = portrait ? 568 : 390;
    const base = table('job', jobs, '職業等級', ['職業', '等級', '子職', '生命骰'], [29,14,37,20], 22, top, w);
    let y = table('caster', magic, '施法能力', ['來源', '屬性', '調整', '豁免 DC', '命中', '戲法上限', '準備上限'],
      [24,12,11,13,12,14,14], portrait ? 22 : 430, portrait && jobs.length && magic.length ? base-10 : portrait ? base : top, w);
    if (!portrait) y = Math.min(base, y);
    if (pact) {
      y -= 10;
      if (portrait) frame(22, y, 568, 32);
      text('契約法術位　' + pact.level + ' 環', 29, y-16, 10, 120);
      for (let j = 0; j < pact.count; j++) {
        const x = 156 + 19*j;
        if (compact) page.drawRectangle({ x, y: y-21, width: 10, height: 10, borderWidth: 0.8, borderColor: globalScope.PDFLib.grayscale(0.2) });
        else form.createCheckBox('pact-spent-' + (j+1)).addToPage(page, { x, y: y-21, width: 10, height: 10, borderWidth: 0.8 });
      }
      text('短休或長休後恢復', 276, y-16, 9, 120, 0.3);
    }
  }

  // 橫式兩表並排，從較低的表底（含契約法術位）接續。後續整頁可放 25 列。
  function planLandscapeFronts(details, profile) {
    const fronts = planOverviews(details, profile, false).map(overview => ({ overview }));
    for (let i = 0; i < details.spells.length;) {
      let sheet = fronts.at(-1);
      if (!sheet || sheet.first) {
        sheet = {};
        fronts.push(sheet);
      }
      const top = DETAIL_TOP - (sheet.overview ? sheet.overview.height + 10 : 0);
      const capacity = Math.floor((top - SPELL_HEADER_HEIGHT - DETAIL_BOTTOM) / SPELL_ROW_HEIGHT);
      const count = Math.min(capacity, details.spells.length - i);
      // 合頁保留兩列給玩家添寫，再將剩餘空間留作筆記。空白列不另開頁。
      const rows = sheet.overview ? Math.min(capacity, count + 2) : capacity;
      Object.assign(sheet, { top, first: SPELL_ROW_COUNT + i + 1, count, rows });
      i += count;
    }
    return fronts;
  }

  // 橫式專長標題略寬時，以 0.2 pt 為單位微調該行，其餘文字維持原字級。
  function compactFeatSize(font, text, width, preferred) {
    return Math.min(preferred, Math.floor(width / font.widthOfTextAtSize(text, 1) * 5) / 5);
  }

  function arrangeCompactLandscapeFeats(form, font, payload, details, profile) {
    if (!details.featLines) return;
    const layout = getPdfLayoutSettings(profile);
    const field = form.getTextField('feats1');
    const width = getMeasuredWrapWidth(field, layout);
    const preferred = layout.fixedFontSizes.feats1;
    const capacity = Math.floor((getTextFieldRectangle(field).height - 4) / (font.heightAtSize(preferred) * 1.2));
    const wrap = lines => lines.map(value => {
      const text = normalizePdfOutputText(value, profile);
      if (!text.includes('\n') && compactFeatSize(font, text, width, preferred) >= 8) return [text];
      return wrapPdfTextToWidth(text, line => font.widthOfTextAtSize(line, preferred), width);
    });
    let groups = wrap(details.featLines.detailed);
    if (groups.flat().length > capacity) groups = wrap(details.featLines.brief);
    let count = groups.flat().length;
    details.featsOverflow = count > capacity;
    // 附頁指引預留一行，最後一筆要能完整印出。
    if (details.featsOverflow) {
      while (groups.length && count >= capacity) count -= groups.pop().length;
    }
    payload.feats1 = groups.flat().join('\n');
  }

  function drawCompactLandscapeValues(form, font, layout) {
    const { degrees, drawText, grayscale } = globalScope.PDFLib;
    const text = (value, size, x, y) => drawText(font.encodeText(value), {
      font: font.name, size, x, y, color: grayscale(0), rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0)
    });
    const feats = form.getTextField('feats1');
    const lines = (feats.getText() || '').split('\n');
    const preferred = layout.fixedFontSizes.feats1;
    const width = getMeasuredWrapWidth(feats, layout);
    if (lines.some(line => font.widthOfTextAtSize(line, preferred) > width)) {
      const rect = getTextFieldRectangle(feats);
      const leading = font.heightAtSize(preferred) * 1.2;
      feats.updateAppearances(font, () => lines.flatMap((line, i) => {
        const size = compactFeatSize(font, line, width, preferred);
        return text(line, size, (rect.width - font.widthOfTextAtSize(line, size)) / 2, rect.height - 2 - (i + 1) * leading);
      }));
    }
    // 正負號和兩位數分開量測，字面中心對齊，整組置中。一般一位數維持範本外觀。
    const initiative = form.getTextField('initiative1');
    const match = /^([+−-])(\d{2,})$/u.exec(initiative.getText() || '');
    if (!match) return;
    const [, sign, digits] = match;
    const rect = getTextFieldRectangle(initiative);
    const unitWidth = font.widthOfTextAtSize(sign, 0.65) + font.widthOfTextAtSize(digits, 1);
    const size = Math.min(20, getMeasuredWrapWidth(initiative, layout) / unitWidth);
    const x = (rect.width - unitWidth * size) / 2;
    const y = rect.height / 2;
    initiative.updateAppearances(font, () => [
      ...text(sign, size * 0.65, x, y - size * 0.65 * (sign === '-' ? 0.28 : 0.36)),
      ...text(digits, size, x + font.widthOfTextAtSize(sign, size * 0.65), y - size * 0.37)
    ]);
  }

  function planLandscapePages(form, font, payload, details, profile) {
    const { sections, spells, notes, classSummary } = details;
    appendCharacterProfile(sections, details.characterProfile);
    const overflow = [];
    const layout = getPdfLayoutSettings(profile);
    const normalize = text => normalizePdfOutputText(text || '', profile);
    for (const fields of spells) {
      for (const key of Object.keys(fields)) if (typeof fields[key] === 'string') fields[key] = normalize(fields[key]);
    }
    // 與原頁使用同一套量測。只在最低字級仍放不下時，將法術書按環階搬到詳頁。
    const exceeds = (name, text) => layoutMeasuredWrapField(form.getTextField(name), font,
      layout.fieldMinFontSizes[name], layout, text).overflow;
    const splitBook = details.books && exceeds('extra1', payload.extra1);
    if (splitBook) {
      sections.push(...details.books);
      payload.extra1 = normalize(details.otherNotes);
    }
    for (const [name, title] of [['extra1', '其他特性與備註'], ['equipment1', '攜帶物品']]) {
      const text = payload[name];
      const reserve = name === 'extra1' && splitBook ? '\n法術書見第 999 頁起' : '';
      if (text && exceeds(name, text + reserve)) overflow.push({ title, text, field: name });
    }
    // 英文大寫等字元可能比欄位對照估算的半形寬。先依實際字型量出
    // 兩欄的行數，讓分頁、fitLandscapeClassFeatures 與表單初繪一致。
    const summaryFields = ['classFeatures1', 'classFeatures2'];
    const summaryWidth = Math.min(...summaryFields.map(name => getMeasuredWrapWidth(form.getTextField(name), layout)));
    const wrapSummary = text => wrapPdfTextToWidth(text,
      value => font.widthOfTextAtSize(value, layout.fixedFontSizes.classFeatures1), summaryWidth);
    const columns = summaryFields.map(name => wrapSummary(payload[name]));
    const summaryFull = columns.some(lines => lines.length > 17);
    if (!summaryFull) summaryFields.forEach((name, i) => { payload[name] = columns[i].join('\n'); });
    if (summaryFull && notes) overflow.push({ title: '職業與技能筆記', text: notes });
    if (summaryFull && details.optionsText) overflow.push({ title: '能力選項', text: details.optionsText });
    // 狹窄的單行欄位若連最小字級也放不下，完整內容另列，不靠捲動閱讀。
    const checkWidth = (fields, name, title, width, size) => {
      const text = fields[name];
      if (!text || font.widthOfTextAtSize(text, size) <= width) return;
      overflow.push({ title, text });
      fields[name] = truncateTextToWidth(text, font, size, width);
    };
    for (const [name, title] of [['language1', '語言'], ['weaponsProficiency1', '武器熟練'], ['toolsProficiency1', '工具熟練']]) {
      const field = form.getTextField(name);
      const width = layout.fieldAdjustments[name]?.width || getTextFieldRectangle(field).width;
      const size = layout.truncateAtMinimumFields[name] || 7;
      const text = payload[name];
      if (!text || font.widthOfTextAtSize(text, size) <= width - layout.horizontalPadding) continue;
      // 主欄放不下時全文另列。主欄留摘要和頁碼，留白要同初繪時（含框線），免得頁碼又被截掉。
      const border = field.acroField.getWidgets()[0].getBorderStyle?.()?.getWidth?.() ?? 0;
      overflow.push({ title, text, guideField: name,
        summary: { size, width: width - Math.max(layout.horizontalPadding, 2 * (border + 1)) } });
    }
    // 攻擊欄的傷害戲法不再出現在法術表。長名優先借用同列備註，
    // 若兩者放不下就另列全文，保留原備註與來源。
    for (let slot = 1; slot <= 7; slot++) {
      const name = `attack-weap-name-${slot}`;
      const damage = `dmg_type_${slot}`;
      const note = `wp-note-${slot}`;
      if (!payload[name] && !payload[damage] && !payload[note]) continue;
      const title = details.fullAttackNames?.[name] || payload[name] || `攻擊 ${slot}`;
      const damageSize = layout.truncateAtMinimumFields[damage] || layout.minFontSize;
      if (payload[damage] && font.widthOfTextAtSize(payload[damage], damageSize)
        > getMeasuredWrapWidth(form.getTextField(damage), layout) + 1e-6) {
        overflow.push({ title: `${title} ｜ 傷害`, text: payload[damage], guideField: damage });
      }
      const noteWidth = getMeasuredWrapWidth(form.getTextField(note), layout);
      const noteSize = layout.truncateAtMinimumFields[note] || layout.minFontSize;
      const nameSize = layout.truncateAtMinimumFields[name] || layout.minFontSize;
      if (payload[note] && font.widthOfTextAtSize(payload[note], noteSize) > noteWidth) {
        overflow.push({ title: `${title} ｜ 備註`, text: payload[note], guideField: note });
      } else if (payload[name] && font.widthOfTextAtSize(payload[name], nameSize) > getMeasuredWrapWidth(form.getTextField(name), layout)) {
        const full = [title, payload[note]].filter(Boolean).join('  ');
        if (font.widthOfTextAtSize(full, noteSize) <= noteWidth) payload[note] = full;
        else overflow.push({ title: `攻擊 ${slot} ｜ 名稱`, text: title });
      }
    }
    for (let row = 1; row <= SPELL_ROW_COUNT + spells.length; row++) {
      const continuation = row > SPELL_ROW_COUNT;
      const fields = continuation ? spells[row - SPELL_ROW_COUNT - 1] : payload;
      const spell = fields[`sp-name-${row}`];
      if (!spell) continue;
      const note = `note${row}`;
      // 扁平化後無法點入看全文。首頁依各欄的截短門檻檢查，續表維持至少 7 pt。
      const noteSize = layout.spellNotes.truncateAtMinimum ? layout.spellNotes.fontSizes.at(-1) : 7;
      for (const [prefix, label, width, checkbox] of SPELL_COLUMNS) {
        const name = prefix + row;
        if (checkbox || !fields[name]) continue;
        const minimum = continuation ? 7 : name === note ? noteSize : layout.truncateAtMinimumFields[name] || 7;
        const available = continuation ? width - 10 : getMeasuredWrapWidth(form.getTextField(name), layout);
        // 多種施法時間（例如植物滋長的「動作或8小時」）優先留在同一行，避免截斷關鍵數字。
        if (!continuation && (prefix === 'sp-cast-time-' || prefix === 'sp-range-')
          && font.widthOfTextAtSize(fields[name], minimum) > available) {
          const full = [fields[note], `${label}:${fields[name]}`].filter(Boolean).join(' | ');
          const noteWidth = getTextFieldRectangle(form.getTextField(note)).width - layout.horizontalPadding;
          if (font.widthOfTextAtSize(full, noteSize) <= noteWidth) {
            fields[note] = full;
            fields[name] = '見備註';
            continue;
          }
        }
        checkWidth(fields, name, `第 ${row} 列 ${spell} ｜ ${label}`, available, minimum);
      }
    }
    if (overflow.length) sections.push({ kind: 'notes', title: '補充資料', items: overflow });
    for (const section of sections) {
      section.title = normalize(section.title);
      for (const item of section.items) {
        item.title = normalize(item.title);
        item.text = normalize(item.text);
      }
    }
    const fronts = planLandscapeFronts(details, profile);
    const { pages, firstPage } = paginateDetails(sections, font, !profile.flattenForm, 2 + fronts.length);
    if (spells.length) firstPage.spells = 3 + fronts.findIndex(sheet => sheet.first);
    if (fronts[0]?.overview) firstPage.overview = 3;
    const attackGuides = {};
    for (const item of overflow) {
      if (item.field) payload[item.field] = `${item.title}見第 ${firstPage.notes} 頁起`;
      if (item.summary) {
        const { size, width } = item.summary;
        const guide = `見第${firstPage[item.guideField]}頁`;
        payload[item.guideField] = truncateTextToWidth(item.text, font, size, width - font.widthOfTextAtSize(guide, size)) + guide;
      } else if (item.guideField) {
        const page = firstPage[item.guideField];
        const guide = page < 100 ? `見第${page}頁` : `第${page}頁`;
        if (profile.flattenForm) payload[item.guideField] = guide;
        else attackGuides[item.guideField] = guide;
      }
    }
    if (splitBook) {
      payload.extra1 = [`法術書見第 ${firstPage.book} 頁起`, payload.extra1].filter(Boolean).join('\n');
    }
    if (summaryFull) {
      const limit = 16;
      const summary = classSummary.flatMap(line => wrapSummary(normalize(line))).slice(0, 2 * limit - 1);
      const split = Math.ceil(summary.length / 2);
      payload.classFeatures1 = summary.slice(0, split).join('\n');
      payload.classFeatures2 = [...summary.slice(split), '完整特性與筆記見第 ' + (firstPage.class || firstPage.notes) + ' 頁起'].join('\n');
    }
    if (details.featsOverflow && firstPage.feats) {
      payload.feats1 = [...payload.feats1.split('\n').slice(0, 9), `詳見第${firstPage.feats}頁`].join('\n');
    }
    if (details.raceSummary && details.raceSummary !== payload.specie_features1 && firstPage.race) {
      payload.specie_features1 = [...normalize(details.raceSummary).split('\n').slice(0, 9), `詳見第${firstPage.race}頁`].join('\n');
    }
    return { pages, firstPage, spells, fronts, attackGuides, compact: profile.flattenForm };
  }

  function appendLandscapePages(pdfDoc, form, font, plan, characterName, fontAlias) {
    const { pages, spells, fronts, firstPage, compact } = plan;
    const { PDFName, grayscale } = globalScope.PDFLib;
    const total = 2 + fronts.length + pages.length + plan.wildPages.length + plan.magicPages.length;
    const ink = grayscale(0.09);
    const muted = grayscale(0.32);
    const lineColor = grayscale(0.75);
    const label = (page, value, x, y, size, color = ink, right = false) => {
      if (right) x -= font.widthOfTextAtSize(value, size);
      page.drawText(value, { x, y, font, size, color });
    };
    const rule = (page, x, y, endX, endY, thickness = 0.45, color = lineColor) =>
      page.drawLine({ start: { x, y }, end: { x: endX, y: endY }, color, thickness });
    const pad = value => String(value).padStart(2, '0');
    const template = pdfDoc.getPage(0);
    const { width, height } = template.getSize();
    const addPage = (number, heading, section) => {
      const page = pdfDoc.addPage([width, height]);
      if (!compact) page.node.set(PDFName.of('Tabs'), PDFName.of('A'));
      page.drawRectangle({ x: 22, y: 554, width: 45, height: 24, color: ink });
      label(page, number, 34, 560, 14, grayscale(1));
      label(page, heading, 78, 559, 15);
      label(page, section, 200, 560, 9, muted);
      label(page, characterName, width - 22, 560, 11, ink, true);
      rule(page, 22, 550, width - 22, 550, 1, ink);
      rule(page, 22, 26, width - 22, 26, 1.5, ink);
      label(page, 'twD20    /    ' + heading, 22, 11, 8, muted);
      label(page, pad(pdfDoc.getPageCount()) + '   /   ' + pad(total), width - 22, 10, 9, ink, true);
      return page;
    };
    const addText = supplementTextWriter(pdfDoc, form, font, compact, fontAlias);
    if (firstPage.spells) label(pdfDoc.getPage(1), `法術續表見第 ${firstPage.spells} 頁起`, 218, 581, 9, muted);
    const drawSpells = (page, { top: header, first, rows }) => {
      const rowHeight = SPELL_ROW_HEIGHT;
      const start = header - SPELL_HEADER_HEIGHT;
      const bottom = start - rows * rowHeight;
      page.drawRectangle({ x: 22, y: start, width: 798, height: SPELL_HEADER_HEIGHT, color: grayscale(0.91) });
      let x = 22;
      for (const [prefix, title, width, check] of SPELL_COLUMNS) {
        const offset = check || prefix === 'sp-level-' ? (width - font.widthOfTextAtSize(title, 9)) / 2 : 5;
        label(page, title, x + offset, start + 7, 9);
        if (x > 22) rule(page, x, header, x, bottom);
        x += width;
      }
      for (let i = 0; i < rows; i++) {
        const row = first + i;
        const fields = spells[row - SPELL_ROW_COUNT - 1] || {};
        const top = start - rowHeight * i;
        rule(page, 22, top - rowHeight, 820, top - rowHeight);
        x = 22;
        for (const [prefix, , width, check] of SPELL_COLUMNS) {
          const name = prefix + row;
          if (check && compact) {
            const left = x + (width - 9) / 2;
            page.drawRectangle({ x: left, y: top - 14, width: 9, height: 9, borderWidth: 0.65, borderColor: muted });
            if (fields[name]) {
              rule(page, left + 1.5, top - 9.5, left + 3.5, top - 12, 1.2, ink);
              rule(page, left + 3.5, top - 12, left + 7.5, top - 7, 1.2, ink);
            }
          } else if (check) {
            const field = form.createCheckBox(name);
            field.addToPage(page, { x: x + (width - 9) / 2, y: top - 14, width: 9, height: 9,
              borderWidth: 0.65, borderColor: muted, textColor: ink });
            if (fields[name]) field.check();
          } else {
            const value = fields[name] || '';
            const size = value ? Math.min(10, Math.floor((width - 10) / font.widthOfTextAtSize(value, 1) * 10) / 10) : 10;
            addText(page, name, value, x + 3, top - 0.5, width - 6, rowHeight - 1, size, false, prefix === 'sp-level-');
          }
          x += width;
        }
      }
      return bottom;
    };
    for (const sheet of fronts) {
      const { overview, first, count } = sheet;
      const range = count > 1 ? first + (compact ? '～' : '–') + (first + count - 1) : first;
      const subtitle = first ? (overview ? '法術續表　' : '') + '第 ' + range + ' 列' : '兼職與其他施法來源';
      const page = addPage('05', overview ? '職業與施法' : '法術續表', subtitle);
      if (overview) drawOverview(page, font, form, addText, overview, DETAIL_TOP, compact, false);
      const bottom = first ? drawSpells(page, sheet) : DETAIL_TOP - overview.height;
      const noteTop = bottom - 32;
      if (!overview || noteTop < 56) continue;
      label(page, '職業與施法筆記', 27, noteTop + 9, 10);
      for (let j = 0; j < 2; j++) {
        const x = 22 + j * 408;
        if (compact) for (let b = noteTop - 20; b > 35; b -= 21) rule(page, x, b, x + 390, b);
        else addText(page, 'overview-notes-' + (overview.offset + j + 1), '', x, noteTop, 390, noteTop - 34, 10, true);
      }
    }
    if (pages.length || firstPage.overview) {
      const refs = [['overview', '職業'], ['race', '種族'], ['background', '背景'], ['feats', '專長'],
        ['class', '特性'], ['profile', '介紹'], ['notes', '補充']].filter(([kind]) => firstPage[kind]);
      let index = refs.map(([kind, title]) => title + ' ' + firstPage[kind]).join(' / ');
      // 索引較多時先收掉空格，避免為了加入「介紹」把頁碼縮得太小。
      if (font.widthOfTextAtSize(index, 7) > 164) index = index.replace(/ /g, '');
      if (index) label(template, index, 813, 581, Math.min(8, 164 / font.widthOfTextAtSize(index, 1)), muted, true);
    }
    let id = 0;
    const drawDetails = (blocks, magic = false) => {
      const page = magic ? addPage('08', '魔法物品詳情', '物品欄與裝備') : addPage('06', '特性與能力', '角色詳頁');
      for (const x of [285, 557]) rule(page, x, 538, x, 36);
      for (const block of blocks) {
        const x = 22 + block.column * 272;
        const top = block.top;
        if (block.memo) {
          label(page, '自由筆記', x + 3, top - 11, 9, muted);
          rule(page, x + 45, top - 8, x + DETAIL_COLUMN_WIDTH, top - 8);
          if (compact) {
            for (let y = top - 35; y > DETAIL_BOTTOM; y -= 22) rule(page, x + 2, y, x + DETAIL_COLUMN_WIDTH, y);
          } else {
            addText(page, `${magic ? 'magic-' : ''}memo-${block.column + 1}`, '', x + 2, top - 16, DETAIL_COLUMN_WIDTH - 2,
              top - 16 - DETAIL_BOTTOM, DETAIL_BODY_SIZE, true);
          }
          continue;
        }
        if (block.section) {
          page.drawRectangle({ x, y: top - 20, width: DETAIL_COLUMN_WIDTH, height: 20, color: grayscale(0.91) });
          page.drawRectangle({ x, y: top - 20, width: 3, height: 20, color: ink });
          const size = Math.min(11, 236 / font.widthOfTextAtSize(block.section, 1));
          label(page, block.section, x + 9, top - 14, size);
          continue;
        }
        const key = (magic ? 'magic-item-' : 'detail-') + ++id;
        page.drawRectangle({ x: x + 1, y: top - 11, width: 4, height: 4, color: ink });
        addText(page, key + '-title', block.title, x + 9, top, DETAIL_COLUMN_WIDTH - 9, block.titleHeight,
          DETAIL_TITLE_SIZE, block.title.includes('\n'));
        if (block.height) addText(page, key + '-text', block.text, x + 2, top - block.titleHeight,
          DETAIL_COLUMN_WIDTH - 2, block.height, DETAIL_BODY_SIZE, true);
      }
    };
    for (const blocks of pages) drawDetails(blocks);
    if (plan.wildPages.length) {
      const createPage = (heading, section) => {
        const page = addPage('07', heading, section);
        return { page, ...sheetLines(page, font) };
      };
      appendWildShapePages(pdfDoc, form, font, plan.wildPages, fontAlias, false, compact, createPage);
    }
    for (const blocks of plan.magicPages) drawDetails(blocks, true);
  }

  const PORTRAIT_SPELL_COLUMNS = [
    ['sp-level-', '環', 25], ['sp-name-', '法術名稱', 102], ['sp-source-', '來源', 90],
    ['sp-cast-time-', '施法時間', 53], ['sp-range-', '射程', 51],
    ['sp-c-', '專注', 24, true], ['sp-r-', '儀式', 24, true], ['sp-m-', '材料', 24, true],
    ['note', '學派、持續時間與備註', 163]
  ];

  function planPortraitPages(form, font, payload, details, profile) {
    const layout = getPdfLayoutSettings(profile);
    const normalize = value => normalizePdfOutputText(value || '', profile);
    const wrapBook = value => wrapPdfTextToWidth(normalize(value), s => font.widthOfTextAtSize(s, 9), 456, { breakAtListItems: true });
    const extra = [];
    const measure = (key, value) => layoutMeasuredWrapField(form.getTextField(key), font,
      layout.fieldMinFontSizes[key] || layout.minFontSize, layout, value);
    // 摘要仍在前兩頁，額外資料必須有完整的對應段落，不能只縮字或留在捲動區。
    const refs = [];
    const appearanceSizes = {};
    const reserve = (field, kind, label, lines) => {
      const size = layout.fieldMinFontSizes[field] || layout.minFontSize;
      const height = getTextFieldRectangle(form.getTextField(field)).height - layout.verticalPadding;
      const leading = font.heightAtSize(size) * (layout.fieldLineHeightFactors[field] || layout.lineHeightFactor);
      lines = lines.slice(0, Math.floor(height / leading));
      appearanceSizes[field] = size;
      refs.push({ field, kind, label, lines });
    };
    appendCharacterProfile(details.sections, payload, measure, reserve);
    for (const [field, kind, title, full] of [
      ['class-a-1', 'class', '職業能力', payload['class-a-1']],
      ['class-a-2', 'class', '職業能力', payload['class-a-2']],
      ['speice-trat', 'race', '種族特性', normalize(details.raceSummary) || payload['speice-trat']],
      ['feat-trat', 'feats', '專長', payload['feat-trat']],
      ['Equip', 'notes', '裝備與備註', payload.Equip],
      ['wp_pro', 'notes', '武器熟練', payload.wp_pro],
      ['tool_pro', 'notes', '工具熟練', payload.tool_pro],
      ['Lang', 'notes', '語言', payload.Lang]
    ]) {
      if (!full) continue;
      const fitted = measure(field, full);
      if (!fitted.overflow && full === payload[field] && !(kind === 'feats' && details.featsOverflow)) continue;
      if (kind === 'notes' || kind === 'class' || !details.sections.some(s => s.kind === kind)) {
        extra.push({ title, text: full, guideField: field });
      }
      reserve(field, kind, title, fitted.lines);
    }
    const preserve = (values, key, label, width, min) => {
      const value = values[key];
      if (!value || font.widthOfTextAtSize(value, min) <= width) return;
      extra.push({ title: label, text: value });
      values[key] = truncateTextToWidth(value, font, min, width);
    };
    const original = (key, title) => {
      if (!payload[key]) return;
      const width = getMeasuredWrapWidth(form.getTextField(key), layout);
      preserve(payload, key, title, width, layout.minFontSize);
    };
    for (let n = 1; n <= 6; n++) {
      original('attack-wp-name'+n, '攻擊 ' + n + ' 名稱');
      original('dmg-type'+n, '攻擊 ' + n + ' 傷害');
    }
    OFFICIAL_SPELL_ROW_SUFFIXES.forEach((suffix, i) => {
      original('spn-'+suffix, '法術第 ' + (i+1) + ' 列名稱');
      original('spt-'+suffix, '法術第 ' + (i+1) + ' 列施法時間');
      original(i ? 'spr-'+suffix : 'spr1', '法術第 ' + (i+1) + ' 列射程');
    });
    for (const [idx, name] of OFFICIAL_NOTE_FIELDS.entries()) {
      if (!payload[name] || !measure(name, payload[name]).overflow) continue;
      const label = idx < 6 ? '攻擊 ' + (idx + 1) : '法術第 ' + (idx - 5) + ' 列';
      extra.push({ title: label + '備註', text: payload[name], guideField: name });
      reserve(name, 'notes', '', []);
    }
    const fronts = [];
    let sheet;
    const ensure = needed => {
      if (!sheet || sheet.y - needed < 38) {
        sheet = { y: 723, blocks: [] };
        fronts.push(sheet);
      }
    };
    const push = (block, height) => {
      sheet.blocks.push({ ...block, top: sheet.y, height });
      sheet.y -= height + 10;
    };
    for (const overview of planOverviews(details, profile, true)) {
      ensure(overview.height);
      push({ overview }, overview.height);
    }
    const spells = details.spells;
    const from = OFFICIAL_SPELL_ROW_SUFFIXES.length + 1;
    for (let i = 0; i < spells.length;) {
      ensure(48 + Math.min(4, spells.length - i) * 21);
      const capacity = Math.min(30, Math.floor((sheet.y - 38 - 48) / 21));
      const count = Math.min(capacity, spells.length - i);
      const rows = spells.slice(i, i+count);
      rows.forEach((row, j) => {
        const n = from + i + j;
        for (const [key, title, width, check] of PORTRAIT_SPELL_COLUMNS) {
          if (check) continue;
          row[key+n] = normalize(row[key+n]);
          preserve(row, key+n, '法術第 ' + n + ' 列 ' + title, width-6, 7);
        }
      });
      // 尚有餘裕又沒有書單時，留下可逐格填寫的法術列，不為空列額外加頁。
      if (!details.books?.length) {
        while (rows.length < Math.min(capacity, count + 12)) rows.push({});
      }
      push({ rows, first: from+i, count }, 48+21*rows.length);
      i += count;
    }
    // 法術書與房規的命名清單用同一套分環排版，清單過長可分段續印。
    let group = 0;
    for (const book of details.books || []) {
      let current;
      for (const item of book.items) {
        const lines = wrapBook(item.text);
        while (lines.length) {
          if (!current || sheet.y < 38 + 30) {
            ensure(68);
            current = { title: normalize(book.title), items: [], top: sheet.y, height: 31 };
            sheet.blocks.push(current);
            sheet.y -= 41;
          }
          const take = Math.max(1, Math.floor((sheet.y-38-8)/15));
          const body = lines.splice(0, take);
          const height = body.length*15 + 8;
          current.items.push({ id: ++group, title: normalize(item.title), value: body.join('\n'), height });
          sheet.y -= height;
          current.height += height;
        }
      }
    }
    if (extra.length) details.sections.push({ kind: 'notes', title: '補充資料', items: extra });
    for (const section of details.sections) {
      section.title = normalize(section.title);
      for (const item of section.items) {
        item.title = normalize(item.title);
        item.text = normalize(item.text);
      }
    }
    const { pages, firstPage } = paginateDetails(details.sections, font, !profile.flattenForm, 2+fronts.length, true);
    for (const ref of refs) {
      // 補充資料可能跨頁。欄題已有同頁的「詳見」時，末行留給摘要或筆記。
      const dest = firstPage[ref.field] || firstPage[ref.kind];
      if (!dest) continue;
      if (ref.kind === 'profile' || ref.kind === 'notes' || dest !== firstPage[ref.kind]) {
        const guide = ref.label + '見第 ' + dest + ' 頁';
        while (ref.lines.length && measure(ref.field, [...ref.lines, guide].join('\n')).overflow) ref.lines.pop();
        ref.lines.push(guide);
      }
      payload[ref.field] = ref.lines.join('\n');
    }
    return { fronts, pages, firstPage, appearanceSizes, compact: profile.flattenForm };
  }

  function appendPortraitPages(pdfDoc, form, font, plan, name, fontAlias) {
    const { compact, fronts, pages, firstPage } = plan;
    const { PDFName, grayscale } = globalScope.PDFLib;
    const total = 2 + fronts.length + pages.length + plan.wildPages.length + plan.magicPages.length;
    const addText = supplementTextWriter(pdfDoc, form, font, compact, fontAlias);
    // 原稿的欄題右側留白，只加列印用頁碼，不移動原有欄位。
    const guide = (n, right, y, label, dest) => {
      if (!dest) return;
      const value = label + '第 ' + dest + ' 頁';
      pdfDoc.getPage(n).drawText(value, { x: right - font.widthOfTextAtSize(value, 8), y, size: 8, font, color: grayscale(0.28) });
    };
    guide(0, 592, 442, '詳見', firstPage.class);
    guide(0, 389, 198, '詳見', firstPage.race);
    guide(0, 592, 198, '詳見', firstPage.feats);
    const findPage = key => fronts.findIndex(s => s.blocks.some(b => b[key]));
    const spellPage = findPage('rows'), bookPage = findPage('items');
    if (spellPage >= 0) guide(1, 392, 635, '第 31 列起見', spellPage+3);
    if (bookPage >= 0) guide(1, 592, 381, '法術書見', bookPage+3);
    if (findPage('overview') >= 0) guide(0, 302, 442, '職業總覽見', 3);
    const createPage = heading => {
      const page = pdfDoc.addPage([612, 792]);
      if (!compact) page.node.set(PDFName.of('Tabs'), PDFName.of('A'));
      const { line, text, frame } = sheetLines(page, font);
      const num = pdfDoc.getPageCount();
      for (const [x, value, label] of [[22, name, '角色名稱'], [426, num + ' / ' + total, '頁碼']]) {
        frame(x, 773, 164, 39);
        text(value, x+9, 760, 11.8, 146);
        line(x+10, 751, x+154, 751);
        text(label, x+8, 743, 8, 148, 0.28);
      }
      text(heading, 192, 761, 16, 228);
      // 八芒星與兩側的細線飾帶。
      for (const sign of [-1, 1]) {
        line(306+sign*12, 742, 306+sign*104, 742, 0.9, 0.12);
        for (const k of [-1, 1]) {
          line(306+sign*16,742,306+sign*25,742+k*2.6,0.6,0.17);
          line(306+sign*25,742+k*2.6,306+sign*93,742,0.6,0.17);
          line(306+sign*104,742,306+sign*110,742+k*3,0.7,0.13);
        }
      }
      for (let j = 0; j < 8; j++) {
        const angle = Math.PI*j/4, x = Math.cos(angle), y = Math.sin(angle), r = j%2 ? 5 : 9;
        line(306,742,306+r*x,742+r*y,0.9,0.13);
        line(306-y*2,742+x*2,306+r*x,742+r*y,0.65,0.16);
      }
      text('角色主卡　第 1 頁', 22, 17, 8.2, 82, 0.28);
      text('twD20　‧　直式角色卡續頁', 182, 17, 8.3, 248, 0.28);
      text('法術與裝備　第 2 頁', 497, 17, 8.2, 93, 0.28);
      return { page, line, text, frame };
    };
    const notes = (sheet, x, y, w, h, field) => {
      const { frame, text, line, page } = sheet;
      frame(x, y, w, h);
      text('筆記', x, y-11, 10, w);
      line(x+6, y-21, x+w-6, y-21, 0.65, 0.22);
      if (compact) for (let b = y-40; b > y-h+8; b -= 20) line(x+8, b, x+w-8, b, 0.42, 0.72);
      else addText(page, field, '', x+8, y-24, w-16, h-32, 9, true);
    };
    for (const sheet of fronts) {
      const title = sheet.blocks[0].overview ? '職業與施法' : sheet.blocks[0].rows ? '法術續表' : '法術清單';
      const drawing = createPage(title);
      const { frame, line, text, page } = drawing;
      for (const b of sheet.blocks) {
        const { top, height, rows, first } = b;
        if (b.overview) {
          drawOverview(page, font, form, addText, b.overview, top, compact, true);
          continue;
        }
        frame(22, top, 568, height);
        line(27, top-23, 585, top-23, 0.75, 0.16);
        if (b.items) {
          text(b.title, 34, top-12, 11, 544);
          let y = top-25;
          for (const item of b.items) {
            if (y !== top-25) line(29, y, 583, y);
            text(item.title, 30, y-item.height/2, 9, 80);
            line(111, y, 111, y-item.height);
            addText(page, 'book-' + item.id, item.value, 117, y-2, 464, item.height-3, 9, true);
            y -= item.height;
          }
          continue;
        }
        text('戲法與準備法術（續）', 140, top-12, 11.5, 332);
        const range = b.count === 1 ? '第 ' + first + ' 列起' : '第 ' + first + ' 至 ' + (first+b.count-1) + ' 列';
        text(range, 482, top-12, 8, 100, 0.25);
        let left = 28;
        for (const [key, title, width] of PORTRAIT_SPELL_COLUMNS) {
          text(title, left, top-33, 8.3, width, 0.22);
          if (left > 28) line(left, top-25, left, top-height+5);
          left += width;
        }
        rows.forEach((row, i) => {
          const y = top-42-i*21;
          line(28,y,584,y);
          let x = 28;
          for (const [prefix, , w, check] of PORTRAIT_SPELL_COLUMNS) {
            const key = prefix+(first+i);
            if (check) {
              const cx = x+w/2, cy = y-10;
              if (compact) {
                for (const a of [-1,1]) for (const c of [-1,1]) line(cx+a*5,cy,cx,cy+c*5,0.8,0.12);
                if (row[key]) line(cx-2, cy, cx+2, cy, 4, 0.12);
              } else {
                const box = form.createCheckBox(key);
                box.addToPage(page,{ x: cx-5, y: cy-5, width:10, height:10, borderWidth:0.6, borderColor:grayscale(0.28) });
                if (row[key]) box.check();
              }
            } else {
              const value = row[key] || '';
              const size = Math.min(9, (w-6)/(font.widthOfTextAtSize(value,1)||1));
              addText(page, key, value, x+1, y, w-2, 20, size, false, prefix === 'sp-level-');
            }
            x += w;
          }
        });
      }
      if (sheet.y >= 104) notes(drawing,22,sheet.y,568,sheet.y-35,'portrait-notes-'+pdfDoc.getPageCount());
    }
    let id = 0;
    const drawDetails = (blocks, magic = false) => {
      const drawing = createPage(magic ? '魔法物品詳情' : '特性與補充資料');
      const { page, frame, line, text } = drawing;
      for (let c = 0; c < 2; c++) {
        const x = 22 + 290*c;
        const column = blocks.filter(b => b.column === c);
        const memo = column.find(b => b.memo);
        if (column.some(b => !b.memo)) frame(x,723,278,723-(memo ? memo.top+8 : 32));
        for (const b of column) {
          const top = b.top;
          if (b.memo) {
            notes(drawing,x,top,278,top-32,(magic ? 'magic-memo-' : 'portrait-memo-')+(c+1));
          } else if (b.section) {
            text(b.section, x+8, top-8, 11.2, 262);
            line(x+5, top-19, x+273, top-19, 0.85, 0.15);
          } else {
            const key = (magic ? 'magic-item-' : 'detail-') + ++id;
            addText(page, key+'-title', b.title, x+9, top, 257, b.titleHeight, DETAIL_TITLE_SIZE, b.title.includes('\n'));
            if (b.height) addText(page, key+'-text', b.text, x+9, top-b.titleHeight, 260, b.height, DETAIL_BODY_SIZE, true);
            const bottom = top-b.titleHeight-b.height-1;
            if (bottom > 44) line(x+9, bottom, x+269, bottom, 0.45, 0.72);
          }
        }
      }
    };
    for (const blocks of pages) drawDetails(blocks);
    if (plan.wildPages.length) {
      appendWildShapePages(pdfDoc, form, font, plan.wildPages, fontAlias, true, compact, createPage);
    }
    for (const blocks of plan.magicPages) drawDetails(blocks, true);
  }

  // 各變身能力分開排頁，夥伴獨立一頁。同頁共用四格框架、續卡及紙本筆記。
  function planWildShapePages(font, portrait, details, profile) {
    const catalog = globalScope.BestiaryCatalog;
    const width = portrait ? 278 : 393;
    const height = portrait ? 325 : 234;
    const normalize = value => normalizePdfOutputText(String(value ?? '').replace(/−/g, '-'), profile);
    const signed = n => Number.isFinite(n) && n >= 0 ? '+' + n : String(n);
    const measure = (text, size) => font.widthOfTextAtSize(text, size);
    const wrap = (text, size) => wrapPdfTextToWidth(normalize(text), value => measure(value, size), width - 23);
    const pages = [];
    const ability = score => score == null ? '' : score + ' (' + signed(globalScope.calculateAbilityModifier(score)) + ')';
    const modes = { bonus: '附贈動作', reaction: '反應', legendary: '傳奇動作' };
    // 形態使用圖鑑原值及跑團的完整動作，保留角色的生命值、生命骰和心智三屬性。
    function shapeCard(shape, shapeIndex) {
      const beast = catalog?.getTabletopViewForPlay(shape.key);
      const source = catalog?.getForTabletop(shape.key);
      const name = normalize(shape.label);
      const type = normalize([beast?.size_type, 'CR ' + shape.cr].filter(Boolean).join('　'));
      const ac = beast ? 'AC ' + beast.ac : '';
      const abilities = ['str', 'dex', 'con'].map(key => ability(beast?.abilities[key]));
      const longName = measure(name, 8.5) > width - 169;
      const longType = measure(type, 8.5) > 96;
      const stats = [longName && name, longType && type].filter(Boolean);
      const groups = [];
      if (beast) {
        const skills = Object.entries(beast.skills).map(([label, bonus]) => {
          const note = source?.skillNotes?.[label];
          return label + ' ' + signed(bonus) + (note ? '（' + note + '）' : '');
        });
        const pair = (left, right) => {
          const both = left + '　　' + right;
          return measure(normalize(both), 9.5) < width - 23 ? both : left + '\n' + right;
        };
        stats.push(pair('速度　' + beast.speed, '感官　' + beast.senses),
          pair('技能　' + (skills.join('、') || '—'), '豁免　' + beast.savingThrows));
        const actionLines = beast.attackDescriptions?.map((description, i) => {
          const label = modes[beast.actions[i].mode];
          return label ? '【' + label + '】' + description : description;
        }) || [beast.attacks].filter(Boolean);
        if (beast.legendaryUses) actionLines.unshift('傳奇動作次數　' + beast.legendaryUses);
        if (actionLines.length) groups.push({ id: 'actions', title: '攻擊與動作', body: actionLines.join('\n') });
        const traits = beast.traits.split('\n').filter(line => line !== '語言：無' && line !== '—').join('\n');
        if (traits) groups.push({ id: 'traits', title: '特性', body: traits });
      } else {
        stats.push('形態資料暫缺，請確認來源後再使用。');
      }
      groups.unshift({ id: 'stats', title: '', body: stats.join('\n') });
      return { name: longName ? '形態 ' + (shapeIndex + 1) : name, type: longType ? 'CR ' + shape.cr : type,
        ac, abilities, groups };
    }

    function placeCard(sheet, { name, type, ac, abilities, groups }) {
      // 四格共用尺寸，依實際字型量行。一般形態以一格為限，超過最小字級能容納的
      // 行數就改用正常字級續卡，保留名稱、攻防與原本段落順序。
      const available = height - 33 - (abilities?.length || 0) / 3 * 20;
      const sizes = [9.5, 9, 8.5, 8];
      const leading = size => size * (profile.flattenForm ? 1.35 : 1.45);
      const overhead = group => group.title ? 17 : 3;
      const layouts = sizes.map(size => ({ size, line: leading(size) }));
      let layout;
      for (const candidate of layouts) {
        candidate.blocks = groups.map(group => ({ id: group.id, title: group.title, rows: wrap(group.body, candidate.size) }));
        if (candidate.blocks.reduce((h, block) => h + overhead(block) + block.rows.length * candidate.line, 0) <= available) {
          layout = candidate;
          break;
        }
      }
      // 動作整段剛好能單獨放一格時，先試能否與數值同格，避免第一格只印兩行數值。
      if (!layout && groups[1]?.id === 'actions') {
        layout = layouts.slice(1).find(candidate =>
          candidate.blocks.slice(0, 2).reduce((h, block) => h + overhead(block) + block.rows.length * candidate.line, 0) <= available);
      }
      const { size, line, blocks } = layout || layouts[1];
      let part = 0, remaining = 0, card;
      const newCard = () => {
        if (pages.at(-1)?.sheet !== sheet || pages.at(-1).cards.length === 4) pages.push({ width, height, sheet, cards: [] });
        card = { name: name + (part++ ? '（續）' : ''), type, ac, abilities, size, line, groups: [] };
        pages.at(-1).cards.push(card);
        remaining = available;
      };
      newCard();
      for (const block of blocks) {
        const extra = overhead(block);
        const required = block.rows.length * line + extra;
        if (required > remaining && required <= available) newCard();
        let start = 0;
        while (start < block.rows.length) {
          if (remaining < Math.min(2, block.rows.length - start) * line + extra) newCard();
          const rows = block.rows.slice(start, start + Math.floor((remaining - extra) / line));
          card.groups.push({ id: block.id, title: block.title + (start && block.title ? '（續）' : ''), rows });
          remaining -= extra + rows.length * line;
          start += rows.length;
        }
      }
    }
    for (const group of details.shapeGroups || []) {
      const title = normalize(group.title);
      const short = !portrait && measure(title, 15) > 116;
      const sheet = { title: short ? '已知形態' : title, section: short ? title : group.note ? '已知形態' : '已知野獸形態',
        info: '最長 ' + group.hours + ' 小時',
        note: normalize(group.note || '以下為野獸原值。變形保留角色生命值、生命骰與智力、感知、魅力。技能與豁免取變形後角色與野獸較高值。') };
      group.forms.forEach((shape, i) => placeCard(sheet, shapeCard(shape, i)));
    }
    const companion = details.companion;
    if (companion) {
      const sheet = { title: normalize(companion.title), section: '夥伴資料卡', info: normalize(companion.info), note: normalize(companion.note) };
      for (const card of companion.cards) {
        placeCard(sheet, { name: normalize(card.name), type: normalize(card.type), ac: 'AC ' + card.ac, abilities: card.scores.map(ability),
          groups: [{ id: 'stats', title: '', body: card.stats }, { id: 'actions', title: normalize(card.action), body: card.actions }] });
      }
      placeCard(sheet, { name: '共通指令', groups: [{ id: 'commands', title: '', body: companion.commands.join('\n') }] });
    }
    return pages;
  }

  function appendWildShapePages(pdfDoc, form, font, pages, fontAlias, portrait, compact, createPage) {
    const addText = supplementTextWriter(pdfDoc, form, font, compact, fontAlias);
    const gray = globalScope.PDFLib.grayscale;
    const top = portrait ? 723 : 539;
    let index = 0;
    for (const { width, height, cards, sheet } of pages) {
      const { page, frame, line, text } = createPage(sheet.title, sheet.section);
      const span = width * 2 + 12;
      text(sheet.info, 22, top - 8, 9.3, 72);
      line(96, top - 2, 96, top - 14, 0.7, 0.25);
      text(sheet.note, 99, top - 8, 9.1, span - 77, 0.22);
      for (let i = 0; i < 4; i++) {
        const card = cards[i];
        const x = 22 + i % 2 * (width + 12);
        const y = top - 22 - Math.floor(i / 2) * (height + 11);
        const id = 'wild-' + (++index) + '-';
        if (portrait) frame(x, y, width, height);
        else {
          page.drawRectangle({ x, y: y - 23, width, height: 23, color: gray(0.91) });
          page.drawRectangle({ x, y: y - 23, width: 3, height: 23, color: gray(0.09) });
          line(x, y - height, x + width, y - height, 0.6, 0.55);
        }
        const field = (key, value, left, w, preferred, row = 0) => {
          const size = Math.min(preferred, (w - 5) / (font.widthOfTextAtSize(value || '', 1) || 1));
          addText(page, id + key, value || '', left, y - 3 - row, w, 18, size, false, true);
        };
        const commands = card && !card.abilities;
        field('name', card?.name, x + 8, width - (commands ? 16 : 161), 11.5);
        if (!commands) {
          field('type', card?.type, x + width - 150, 102, 9.2);
          field('ac', card?.ac, x + width - 45, 38, 10);
          for (const offset of [151, 46]) line(x + width - offset, y - 5, x + width - offset, y - 19, 0.55, 0.45);
        }
        line(x + 5, y - 23, x + width - 5, y - 23, 0.75, 0.2);
        const col = (width - 12) / 3;
        let cursor = y - 26;
        const count = commands ? 0 : card?.abilities.length || 3;
        for (let k = 0; k < count; k++) {
          const left = x + 6 + k % 3 * col;
          if (k % 3) line(left, cursor + 1, left, cursor - 15, 0.5, 0.65);
          text(['力量', '敏捷', '體質', '智力', '感知', '魅力'][k], left, cursor - 7, 8.6, col * 0.4, 0.28);
          field(['str', 'dex', 'con', 'int', 'wis', 'cha'][k], card?.abilities[k], left + col * 0.4, col * 0.6, 9.7, y - cursor - 5);
          if (k % 3 === 2) {
            line(x + 5, cursor - 17, x + width - 5, cursor - 17, 0.62, 0.35);
            cursor -= 20;
          }
        }
        const caption = value => {
          const w = font.widthOfTextAtSize(value, 9) + 8;
          text(value, x + 6, cursor - 6, 9, w, 0.16);
          line(x + 10 + w, cursor - 6, x + width - 9, cursor - 6, 0.5, 0.52);
          cursor -= 14;
        };
        for (const block of card?.groups || []) {
          if (block.title) caption(block.title);
          const h = block.rows.length * card.line;
          if (compact) {
            // 固定版逐行以排好的基線繪製，避開橫式字型偏高的預設行框。
            block.rows.forEach((value, j) => addText(page, id + block.id, value,
              x + 8, cursor - j * card.line, width - 16, card.line, card.size));
          } else addText(page, id + block.id, block.rows.join('\n'), x + 8, cursor, width - 16, h + 2, card.size, true);
          cursor -= h + 3;
        }
        const spare = cursor - (y - height + 8);
        if (spare >= 37) {
          caption(card ? '筆記' : '形態與動作');
          if (compact) {
            for (let b = cursor - 17; b > y - height + 7; b -= 18) line(x + 9, b, x + width - 9, b, 0.45, 0.74);
          } else addText(page, id + 'notes', '', x + 8, cursor, width - 16, spare - 14, 9, true);
        }
      }
    }
  }

  async function exportCharacterPdfFromState(state, exportOptions = {}) {
    if (!globalScope.PDFLib || !globalScope.PDFLib.PDFDocument) {
      throw new Error('pdf-lib 尚未載入');
    }
    if (typeof globalScope.buildPdfFieldPayload !== 'function') {
      throw new Error('PDF 欄位映射函式不存在');
    }

    const profile = getPdfExportProfile(exportOptions);
    const sheetTemplate = getPdfSheetTemplate(exportOptions);
    const outputMode = exportOptions.outputMode || DEFAULT_PDF_EXPORT_MODE;

    const sourceBytes = await getSourcePdfBytes(profile.sourcePdfPath);
    const pdfDoc = await globalScope.PDFLib.PDFDocument.load(sourceBytes);
    const form = pdfDoc.getForm();
    if (profile.completeCheckboxAppearances) completeCheckboxOffAppearances(pdfDoc, form);
    const characterName = (exportOptions.characterName || '').trim();
    const englishName = (exportOptions.englishName || '').trim();
    // 血統選擇（種族內容檔各 choice 的駝峰 key，例如 elfLineage）原樣傳給 PDF 欄位對照。
    const raceChoiceOptions = Object.fromEntries(Object.values(globalScope.getAllRaceRules?.() || {})
      .flatMap((rules) => rules.choice ? [globalScope.getRaceChoiceOptionKey(rules.choice.id)] : [])
      .map((key) => [key, exportOptions[key] || '']));
    const portrait = sheetTemplate === 'official';
    const landscapeDetails = {};
    const payload = globalScope.buildPdfFieldPayload(state, {
      landscapeDetails,
      grantedLanguages: exportOptions.grantedLanguages,
      characterName,
      englishName,
      ...raceChoiceOptions,
      includeSpellbook: exportOptions.includeSpellbook !== false,
      weaponDamageTypeNotes: exportOptions.weaponDamageTypeNotes || {},
      temporaryWeaponBonuses: exportOptions.temporaryWeaponBonuses,
      userGrants: exportOptions.userGrants || null,
      // 效果來源的速度加值（第 7 步，pdf-launcher.js 帶入；條件由速度的算式判斷）。
      effectSpeedBonuses: exportOptions.effectSpeedBonuses,
      // 兼職（C7）：法術頁兼職職業的施法能力列（pdf-launcher.js 帶入）。
      spellCastingRows: exportOptions.spellCastingRows || [],
      // 魔法物品：屬性有效值、熟練加值與速度選項（pdf-launcher.js 帶入），存檔本身不變。
      abilityScores: exportOptions.abilityScores,
      magicProficiencyBonus: exportOptions.magicProficiencyBonus,
      magicSpeedOptions: exportOptions.magicSpeedOptions,
      outputMode,
      sheetTemplate
    });
    Object.entries(payload).forEach(([fieldName, value]) => {
      if (typeof value === 'string') payload[fieldName] = normalizePdfOutputText(value, profile);
    });
    const layoutSettings = getPdfLayoutSettings(profile);
    const fontEmbedResult = await embedCjkFont(pdfDoc, profile);
    fitAttunedNames(form, fontEmbedResult.font, layoutSettings, payload, portrait);
    if (profile.layoutId === 'compact') {
      // 先為傷害留足空間，才能依備註欄的實際剩餘寬度決定是否需要詳頁。
      expandCompactDamageFields(form, fontEmbedResult.font, layoutSettings, payload);
    }
    if (profile.flattenForm) {
      arrangeCompactClassFeatures(form, fontEmbedResult.font, payload, landscapeDetails, profile, portrait);
      if (!portrait) arrangeCompactLandscapeFeats(form, fontEmbedResult.font, payload, landscapeDetails, profile);
    }
    const planPages = portrait ? planPortraitPages : planLandscapePages;
    // 首頁欄位若需要截短，即使只有一個自訂子職也要能查到全名。
    const { classNameParts } = landscapeDetails;
    for (const name of CLASS_NAME_FIELDS) {
      if (!payload[name]) continue;
      if (classNameParts?.[name]) classNameParts[name] = classNameParts[name].map(part => normalizePdfOutputText(part, profile));
      const width = layoutSettings.fieldAdjustments[name]?.width || getTextFieldRectangle(form.getTextField(name)).width;
      if (landscapeDetails.classes?.length && fontEmbedResult.font.widthOfTextAtSize(payload[name], CLASS_NAME_MIN_FONT_SIZE)
        > width - layoutSettings.horizontalPadding) landscapeDetails.hasOverview = true;
    }
    // 直式的總骰式若放不下，依實際版面改指向總覽或同頁的職業能力。
    if (portrait && payload['max-hd']
      && fontEmbedResult.font.widthOfTextAtSize(payload['max-hd'], layoutSettings.minFontSize)
        > getMeasuredWrapWidth(form.getTextField('max-hd'), layoutSettings)) {
      payload['max-hd'] = landscapeDetails.hasOverview ? '見第3頁' : '見職業能力';
    }
    const pagePlan = planPages(form, fontEmbedResult.font, payload, landscapeDetails, profile);
    // 非野獸的公開圖鑑預設只載入索引。未開過圖鑑也要能印出完整形態。
    const catalog = globalScope.BestiaryCatalog;
    if (catalog?.load && landscapeDetails.shapeGroups?.some(group => group.forms.some(form => !catalog.getForTabletop(form.key)))) {
      try { await catalog.load(); } catch { /* 缺少資料的卡片顯示提示，其他形態照常輸出。 */ }
    }
    pagePlan.wildPages = planWildShapePages(fontEmbedResult.font, portrait, landscapeDetails, profile);
    pagePlan.magicPages = [];
    if (exportOptions.includeMagicItems === true) {
      const items = await globalScope.PDF_FIELD_MAP.buildMagicItemDetails(state);
      if (items.length) {
        const section = { kind: 'magic', title: '魔法物品', items: items.map(item => ({
          title: normalizePdfOutputText(item.title, profile), text: normalizePdfOutputText(item.text, profile)
        })) };
        pagePlan.magicPages = paginateDetails([section], fontEmbedResult.font, !profile.flattenForm, 0, portrait).pages;
      }
    }
    const missingFields = applyPayloadToForm(form, payload);

    if (missingFields.length > 0) {
      console.info('以下欄位未成功寫入 PDF（可能不存在或型別不符）：', missingFields);
    }

    const defaultAppearanceFontAlias = profile.appearanceFontAlias || 'Noto';
    normalizeProblematicFieldDA(globalScope.PDFLib, pdfDoc, form, undefined, defaultAppearanceFontAlias);
    applyTemplateFieldSettings(form, layoutSettings);
    applyFieldAdjustments(form, layoutSettings);
    alignNameFields(form, layoutSettings);

    if (!profile.flattenForm) {
      configureEditableMultilineFields(form, layoutSettings);
    }

    const characterNameMeasurement = measurePdfCharacterName(
      fontEmbedResult.font,
      characterName,
      outputMode,
      sheetTemplate
    );
    if (!characterNameMeasurement.fits) {
      throw new Error(`角色名稱在 ${characterNameMeasurement.minimumFontSize} pt 的可讀下限仍超出 ${layoutSettings.nameField} 欄位，請縮短後再試。`);
    }
    const englishNameMeasurement = measurePdfEnglishName(
      fontEmbedResult.font,
      englishName,
      outputMode,
      sheetTemplate
    );
    if (!englishNameMeasurement.fits) {
      throw new Error('英文名超出 Name2 欄位在 12 pt 可容納的寬度，請縮短後再試。');
    }
    fitPayloadTextFields(form, payload, fontEmbedResult.font, layoutSettings, classNameParts);
    if (profile.flattenForm) markAllTextFieldsDirtyForFlattening(form);
    form.updateFieldAppearances(fontEmbedResult.font);
    normalizeProblematicFieldDA(
      globalScope.PDFLib,
      pdfDoc,
      form,
      profile.flattenForm ? fontEmbedResult.font.ref : undefined,
      defaultAppearanceFontAlias
    );
    if (profile.layoutId === 'editable') {
      applyEditableAppearanceFontSizes(form, fontEmbedResult.font, layoutSettings, pagePlan.attackGuides);
    }
    if (sheetTemplate === 'third-party') {
      fitLandscapeClassFeatures(form, fontEmbedResult.font, layoutSettings);
      if (profile.flattenForm) drawCompactLandscapeValues(form, fontEmbedResult.font, layoutSettings);
    }
    applyMeasuredWrapAppearances(
      form,
      fontEmbedResult.font,
      layoutSettings,
      profile.layoutId === 'editable' ? EDITABLE_APPEARANCE_FONT_SIZES : pagePlan.appearanceSizes || {}
    );
    const appendPages = portrait ? appendPortraitPages : appendLandscapePages;
    appendPages(pdfDoc, form, fontEmbedResult.font, pagePlan, payload.Name1 || payload.name || '', defaultAppearanceFontAlias);
    const avatarPlaced = await placeAvatarImage(pdfDoc, form, layoutSettings, exportOptions.avatarDataUrl);

    if (profile.flattenForm) {
      form.flatten({ updateFieldAppearances: false });
      pdfDoc.catalog.delete(globalScope.PDFLib.PDFName.of('AcroForm'));
    }

    const removedObjectGenerations = removeSupersededObjectGenerations(pdfDoc);
    if (removedObjectGenerations > 0) {
      console.info(`PDF 匯出已移除 ${removedObjectGenerations} 個被取代的間接物件 generation。`);
    }

    if (profile.layoutId === 'editable') await setLandscapeDisplayUnicode(pdfDoc, fontEmbedResult.font);
    if (profile.subsetFont) await embedCjkSubset(pdfDoc, fontEmbedResult.font);
    const outputBytes = await pdfDoc.save({
      updateFieldAppearances: false,
      useObjectStreams: false
    });
    triggerDownload(outputBytes, buildPdfFilename(state, characterName));

    return {
      missingFields,
      filledFieldCount: Object.keys(payload).length,
      outputMode,
      sheetTemplate,
      avatarPlaced
    };
  }

  globalScope.normalizePdfOutputText = normalizePdfOutputText;
  globalScope.exportCharacterPdfFromState = exportCharacterPdfFromState;
  globalScope.preloadPdfExportAssets = preloadPdfExportAssets;
  globalScope.validatePdfCharacterName = validatePdfCharacterName;
  globalScope.validatePdfEnglishName = validatePdfEnglishName;
  globalScope.validateCompactEnglishName = validateCompactEnglishName;
})(window);
