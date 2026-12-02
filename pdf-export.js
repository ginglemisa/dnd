(function attachPdfExport(globalScope) {
  function createPdfLayoutSettings(settings) {
    return Object.freeze({
      minFontSize: settings.minFontSize,
      fieldMinFontSizes: Object.freeze({ ...(settings.fieldMinFontSizes || {}) }),
      horizontalPadding: settings.horizontalPadding,
      verticalPadding: settings.verticalPadding,
      lineHeightFactor: settings.lineHeightFactor,
      fieldLineHeightFactors: Object.freeze({ ...(settings.fieldLineHeightFactors || {}) }),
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
  const OFFICIAL_MEASURED_WRAP_FIELDS = Object.freeze([
    'class-a-1', 'class-a-2', 'speice-trat', 'feat-trat', 'wp_pro', 'tool_pro', 'Lang', 'Equip',
    ...OFFICIAL_WEAPON_NOTE_FIELDS,
    ...OFFICIAL_SPELL_NOTE_FIELDS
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
        ...Object.fromEntries(OFFICIAL_SPELL_NOTE_FIELDS.map((fieldName) => [fieldName, 5.5])),
        ...Object.fromEntries(OFFICIAL_WEAPON_NOTE_FIELDS.map((fieldName) => [fieldName, 5.5]))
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
      editableScrollableFields: ['class-a-2', 'wp_pro', 'tool_pro', 'Lang', 'Equip'],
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
      fieldAdjustments: {
        specie_features1: { dy: 3.5 },
        feats1: { dy: 3.5 }
      },
      spellRows: { count: 19, fontSize: 10, alignment: 'right' },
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
        Name1: 14,
        Level1: 20,
        proficiencyBonus1: 18,
        Class1: 9.7,
        Subclass1: 9.7,
        Background2: 9.7,
        Specie1: 9.7,
        alignment1: 9.7,
        extra1: 11,
        equipment1: 11,
        toolsProficiency1: 12,
        weaponsProficiency1: 12
      },
      fixedFontSizes: {
        Name2: 12,
        classFeatures1: 9.2,
        classFeatures2: 9.2,
        specie_features1: 8.8,
        feats1: 8.8,
        hp_max1: 24,
        AC1: 24,
        speed1: 24,
        passivePerception1: 24,
        initiative1: 24,
        spell_cast_attri1: 14,
        spell_cast_Mod1: 18,
        spell_cast_DC1: 18,
        spell_cast_toHit1: 18,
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
      widthOnlyFitFields: Array.from({ length: 19 }, (_, index) => index + 1).flatMap((row) => [
        `sp-level-${row}`,
        `sp-name-${row}`,
        `sp-cast-time-${row}`,
        `sp-range-${row}`
      ]).concat(Array.from({ length: 7 }, (_, index) => index + 1).flatMap((slot) => [
        `attack-weap-name-${slot}`,
        `toHit${slot}`,
        `dmg_type_${slot}`,
        `wp-note-${slot}`
      ]), ['toolsProficiency1', 'weaponsProficiency1']),
      // Attack columns have no safe spare horizontal space. Preserve full text
      // down to 10 pt, then truncate only an exceptionally long value.
      truncateAtMinimumFields: Object.fromEntries([
        ...Array.from({ length: 7 }, (_, index) => index + 1).flatMap((slot) => [
          [`attack-weap-name-${slot}`, 10],
          [`toHit${slot}`, 10],
          [`dmg_type_${slot}`, 10],
          [`wp-note-${slot}`, 10]
        ]),
        ...Array.from({ length: 19 }, (_, index) => index + 1).flatMap((row) => [
          [`sp-level-${row}`, 10],
          [`sp-name-${row}`, 10],
          [`sp-cast-time-${row}`, 10],
          [`sp-range-${row}`, 10]
        ]),
        ['toolsProficiency1', 10],
        ['weaponsProficiency1', 10]
      ]),
      centeredFields: ['spell_cast_attri1', 'spell_cast_Mod1', 'spell_cast_DC1', 'spell_cast_toHit1'],
      textColorRules: [
        { pattern: ABILITY_SAVE_FIELD_PATTERN, rgb: Object.freeze([0.55, 0.55, 0.55]) }
      ],
      fieldAdjustments: {
        // Align the compact values with the printed rules rather than the
        // vertically centered source widgets.
        // Compact is flattened after appearance generation, so these widgets
        // may safely use presentation rectangles sized for their final text.
        specie_features1: { dy: 3.5 },
        feats1: { dy: 3.5 },
        Name1: { x: 104.61, y: 524, width: 140.47, height: 28 },
        Level1: { x: 18.65, y: 512, width: 33, height: 28 },
        proficiencyBonus1: { x: 18.59, y: 371.5, width: 35, height: 27 },
        weaponsProficiency1: { x: 104.22, y: 71.66, width: 133.41, height: 20 },
        toolsProficiency1: { x: 104.22, y: 51.37, width: 133.41, height: 20 },
        AC1: { x: 645.5, y: 273.5, width: 34, height: 34.5 },
        speed1: { x: 686.5, y: 273.5, width: 34.5, height: 34.5 },
        passivePerception1: { x: 727.5, y: 273.5, width: 34, height: 34.5 },
        initiative1: { x: 768.5, y: 273.5, width: 34, height: 34.5 },
        spell_cast_attri1: { x: 569.26, y: 507.38, width: 62.17, height: 30 },
        // Share the CJK value's vertical anchor, with a small optical
        // correction for the 18 pt numeral glyphs beside the 14 pt CJK glyphs.
        spell_cast_Mod1: { x: 633.96, alignYTo: 'spell_cast_attri1', dy: 0.15, width: 33.66, height: 30 },
        spell_cast_DC1: { x: 699.48, alignYTo: 'spell_cast_attri1', dy: 0.15, width: 39.22, height: 30 },
        spell_cast_toHit1: { x: 765.98, alignYTo: 'spell_cast_attri1', dy: 0.15, width: 34.35, height: 30 },
        hp_dice_max1: { x: 535.42, y: 509, width: 25.23, height: 15 },
        // Match each filled value to its printed gray-label anchor. Each
        // right-hand value shares the adjusted y position of the value on the
        // same row. A uniform one-point optical correction keeps the label-to-
        // value spacing consistent across the two columns.
        Subclass1: { dy: -6 },
        Class1: { alignYTo: 'Subclass1', expandLeft: 1 },
        Specie1: { dy: -4 },
        Background2: { alignYTo: 'Specie1', expandLeft: 1 },
        alignment1: { dy: -3.25 },
        language1: { alignYTo: 'alignment1', expandLeft: 1 },

        'sp-level-1': { x: 11, y: 517.8, width: 23, height: 23 },
        'sp-name-1': { x: 36, y: 517.7, width: 91, height: 23 },
        note1: { x: 280, y: 518, width: 270, height: 23 },
        'sp-level-2': { x: 11, y: 491, width: 23, height: 23 },
        'sp-name-2': { x: 36, y: 490.9, width: 91, height: 23 },
        note2: { x: 280, y: 491.2, width: 270, height: 23 },

        ...Object.fromEntries(Array.from({ length: 17 }, (_, index) => [
          `sp-name-${index + 3}`,
          { dx: 2 }
        ])),
        ...Object.fromEntries(Array.from({ length: 19 }, (_, index) => [
          `sp-range-${index + 1}`,
          { dx: -1 }
        ])),

        strMod1: { dx: -3.75 },
        dexMod1: { dx: -4.31 },
        conMod1: { dx: -4.71 },
        intMod1: { dx: -4.31 },
        wisMod1: { dx: -4.42 },
        chaMod1: { dx: -4.55 },

        classFeatures1: { dy: 6 },
        classFeatures2: { dy: 6 },
        equipment1: { dy: 6 },
        extra1: { dy: 6 },

        // str1 is the bracket-relative baseline. The other five offsets keep
        // the same optical center inside their own template parentheses.
        str1: { dx: 0.16, dy: 0.1081 },
        dex1: { relativeTo: 'str1', referenceXOffset: 91 },
        con1: { relativeTo: 'str1', referenceXOffset: 0, dy: -0.4308 },
        int1: { relativeTo: 'str1', referenceXOffset: 91, dy: -0.01 },
        wis1: { relativeTo: 'str1', referenceXOffset: -0.25, dy: 0.0686 },
        cha1: { relativeTo: 'str1', referenceXOffset: 90.0625, dy: 0.1621 },
        strSaveMod1: { x: 321.63, dy: 1.11, width: 15, alignment: 'right' },
        dexSaveMod1: { x: 412.68, dy: 0.93, width: 15, alignment: 'right' },
        conSaveMod1: { x: 321.75, dy: 1.86, width: 15, alignment: 'right' },
        intSaveMod1: { x: 412.55, dy: 1.93, width: 15, alignment: 'right' },
        wisSaveMod1: { x: 321.5, dy: 0.49, width: 15, alignment: 'right' },
        chaSaveMod1: { x: 411.68, dy: 0.43, width: 15, alignment: 'right' }
      },
      spellRows: { count: 19, fontSize: 11, alignment: 'right' },
      spellNotes: { fontSizes: [16, 13, 10], truncateAtMinimum: true }
    }),
    'official-editable': createOfficialPdfLayoutSettings({ keepDrawnSizeFields: ['class-a-2', 'Equip'] }),
    'official-compact': createOfficialPdfLayoutSettings()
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
        subsetFont: false,
        flattenForm: false,
        layoutId: 'editable'
      }),
      compact: Object.freeze({
        sourcePdfPath: SHARED_PDF_SOURCE_PATH,
        fontPath: 'fonts/twD20SerifTC-Bold.otf',
        subsetFont: true,
        flattenForm: true,
        layoutId: 'compact'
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
  // Verified against the first-page Name1 widget in 5e_char_sheet.pdf:
  // [112.61348, 528.512085, 245.080856, 561.848206].
  const EDITABLE_CHARACTER_NAME_FIELD_WIDTH = 245.080856 - 112.61348;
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
    return `${filenameParts.join('-')}.pdf`;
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

  function applyGlyphSubstitutions(text, profile) {
    const substitutions = profile.glyphSubstitutions;
    if (!substitutions) return text;
    return Array.from(String(text)).map((character) => substitutions[character] || character).join('');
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
      const sourcePdfBytesPromise = fetch(sourcePdfPath).then(async (response) => {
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
    const text = applyGlyphSubstitutions(String(value || '').trim(), profile);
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
    const text = String(value || '').trim();
    const layoutSettings = getPdfLayoutSettings(getPdfExportProfile({ outputMode, sheetTemplate }));
    // The sheet does not print an English name, so any value is accepted.
    if (!layoutSettings.hasEnglishName) return { fits: true, width: 0, maxWidth: 0 };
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
    return { font: cjkFont, fontName: cjkFont?.name || '', fontPath: profile.fontPath };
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
    const usableWidth = Math.max(1, rectangle.width - layoutSettings.horizontalPadding);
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

  function layoutMeasuredWrapField(field, cjkFont, preferredSize, layoutSettings) {
    const text = field.getText?.() || '';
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
      if (height <= usableHeight || tenths <= minimumTenths) return { fontSize, lines };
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
      const { fontSize, lines } = layoutMeasuredWrapField(field, cjkFont, preferredSize, layoutSettings);
      const wrappedText = lines.join('\n');
      const defaults = captureDefaultAppearances(field, appearanceKey);
      try {
        // Draw the measured lines with pdf-lib's own text field appearance
        // while the stored value keeps only the player's line breaks.
        field.setFontSize(fontSize);
        field.updateAppearances(cjkFont, (textField, widget, font) => (
          PDFLib.defaultTextFieldAppearanceProvider(Object.create(textField, {
            getText: { value: () => wrappedText },
            isMultiline: { value: () => true }
          }), widget, font)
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

  // 職業、子職欄（橫式 Class1／Subclass1、官方直式 class／sub；四種版面同一套，使用者 12-02）：先降字級，最低 8 pt，之後不再降；
  // 8 pt 還放不下時截斷，在放得下的最後一個字後面寫半形「...」（「...」本身也在框內）。兼職時的簡寫在 pdf-field-map.js。
  const CLASS_NAME_FIELDS = Object.freeze(['Class1', 'Subclass1', 'class', 'sub']);
  const CLASS_NAME_MIN_FONT_SIZE = 8;
  // 這一次匯出在 8 pt 截斷過的職業、子職欄（fitPayloadTextFields 開頭清空；可編輯版的外觀字級讀它）。
  const truncatedClassNameFields = new Set();

  function fitClassNameField(field, cjkFont, preferredSize, layoutSettings) {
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
      field.setText(truncateTextToWidth(text, cjkFont, CLASS_NAME_MIN_FONT_SIZE, usableWidth, '...'));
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
    const usableWidth = Math.max(1, rectangle.width - layoutSettings.horizontalPadding);
    field.setText(truncateTextToWidth(field.getText(), cjkFont, truncationMinimum, usableWidth));
    return truncationMinimum;
  }

  function expandCompactDamageFields(form, cjkFont, layoutSettings) {
    const minimumFontSize = 10;

    for (let slot = 1; slot <= 7; slot += 1) {
      try {
        const damageField = form.getTextField(`dmg_type_${slot}`);
        const noteField = form.getTextField(`wp-note-${slot}`);
        const damageText = damageField.getText?.() || '';
        const damageWidgets = damageField.acroField?.getWidgets?.() || [];
        const noteWidgets = noteField.acroField?.getWidgets?.() || [];
        if (!damageText || damageWidgets.length === 0 || noteWidgets.length === 0) continue;

        const requiredWidth = cjkFont.widthOfTextAtSize(damageText, minimumFontSize)
          + layoutSettings.horizontalPadding;
        damageWidgets.forEach((damageWidget, widgetIndex) => {
          const damageRectangle = damageWidget.getRectangle();
          if (requiredWidth <= damageRectangle.width) return;

          const noteWidget = noteWidgets[widgetIndex] || noteWidgets[0];
          const noteRectangle = noteWidget.getRectangle();
          const originalGap = Math.max(0, noteRectangle.x - (damageRectangle.x + damageRectangle.width));
          const expandedDamageRight = damageRectangle.x + requiredWidth;
          const noteRight = noteRectangle.x + noteRectangle.width;
          const shiftedNoteLeft = expandedDamageRight + originalGap;

          damageWidget.setRectangle({
            ...damageRectangle,
            width: requiredWidth
          });
          noteWidget.setRectangle({
            ...noteRectangle,
            x: shiftedNoteLeft,
            width: Math.max(1, noteRight - shiftedNoteLeft)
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

  function fitPayloadTextFields(form, payload, cjkFont, layoutSettings) {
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
          ? fitClassNameField(field, cjkFont, preferredSize, layoutSettings)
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
    proficiencyBonus1: 18,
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
    ...Object.fromEntries(Array.from({ length: 19 }, (_, index) => index + 1).flatMap(row => [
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

  function applyEditableAppearanceFontSizes(form, cjkFont, layoutSettings) {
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
        field.updateAppearances(cjkFont);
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
    const payload = globalScope.buildPdfFieldPayload(state, {
      characterName,
      englishName,
      ...raceChoiceOptions,
      includeSpellbook: exportOptions.includeSpellbook !== false,
      weaponDamageTypeNotes: exportOptions.weaponDamageTypeNotes || {},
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
      if (typeof value === 'string') payload[fieldName] = applyGlyphSubstitutions(value, profile);
    });
    const missingFields = applyPayloadToForm(form, payload);

    if (missingFields.length > 0) {
      console.info('以下欄位未成功寫入 PDF（可能不存在或型別不符）：', missingFields);
    }

    const layoutSettings = getPdfLayoutSettings(profile);
    const defaultAppearanceFontAlias = profile.appearanceFontAlias || (profile.flattenForm ? 'Noto' : 'NotoMono');
    normalizeProblematicFieldDA(globalScope.PDFLib, pdfDoc, form, undefined, defaultAppearanceFontAlias);
    applyTemplateFieldSettings(form, layoutSettings);
    applyFieldAdjustments(form, layoutSettings);
    alignNameFields(form, layoutSettings);

    if (!profile.flattenForm) {
      configureEditableMultilineFields(form, layoutSettings);
    }

    const fontEmbedResult = await embedCjkFont(pdfDoc, profile);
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
    if (profile.layoutId === 'compact') {
      // Damage type is rules-significant, so preserve it at the compact
      // attack-row minimum instead of replacing its tail with an ellipsis.
      // Borrow only the required space from the adjacent note widget.
      expandCompactDamageFields(form, fontEmbedResult.font, layoutSettings);
    }
    fitPayloadTextFields(form, payload, fontEmbedResult.font, layoutSettings);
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
      applyEditableAppearanceFontSizes(form, fontEmbedResult.font, layoutSettings);
    }
    applyMeasuredWrapAppearances(
      form,
      fontEmbedResult.font,
      layoutSettings,
      profile.layoutId === 'editable' ? EDITABLE_APPEARANCE_FONT_SIZES : {}
    );
    const avatarPlaced = await placeAvatarImage(pdfDoc, form, layoutSettings, exportOptions.avatarDataUrl);

    if (profile.flattenForm) {
      form.flatten({ updateFieldAppearances: false });
      pdfDoc.catalog.delete(globalScope.PDFLib.PDFName.of('AcroForm'));
    }

    const removedObjectGenerations = removeSupersededObjectGenerations(pdfDoc);
    if (removedObjectGenerations > 0) {
      console.info(`PDF 匯出已移除 ${removedObjectGenerations} 個被取代的間接物件 generation。`);
    }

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

  globalScope.exportCharacterPdfFromState = exportCharacterPdfFromState;
  globalScope.preloadPdfExportAssets = preloadPdfExportAssets;
  globalScope.validatePdfCharacterName = validatePdfCharacterName;
  globalScope.validatePdfEnglishName = validatePdfEnglishName;
  globalScope.validateCompactEnglishName = validateCompactEnglishName;
})(window);
