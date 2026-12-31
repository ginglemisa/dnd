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
        Subclass1: { dy: 1.5 }, Class1: { dy: 1.5 },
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
        proficiencyBonus1: 8,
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
        Name1: { expandLeft: 8, width: 140.47 }
      },
      spellRows: { count: SPELL_ROW_COUNT, fontSize: 11, alignment: 'right' },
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
        appearanceFontAlias: 'NotoTCEdit',
        postscriptName: 'NotoSansTC-Regular',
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
    const cjkFont = await pdfDoc.embedFont(fontBytes, { subset: profile.subsetFont, customName: profile.postscriptName });
    // 空白橫式角色卡可能沒有任何文字。fontkit 無法寫出空的 CFF 子集，
    // 預先收錄空格即可讓空白卡照常完成匯出，不會在頁面畫出額外文字。
    if (profile.layoutId === 'compact') cjkFont.encodeText(' ');
    return { font: cjkFont, fontName: cjkFont?.name || '', fontPath: profile.fontPath };
  }

  // PDF CMap 每段最多 100 筆。自訂 Encoding 以雙位元組字碼讀取輸入，
  // 兩份 ToUnicode 則分別將首繪的 CID 和編輯後的字碼還原為 Unicode。
  function landscapeCMap(context, name, entries, encoding = false) {
    const { PDFString } = globalScope.PDFLib;
    const ordering = encoding ? 'Identity' : 'UCS';
    const operator = encoding ? 'cidchar' : 'bfchar';
    const lines = [
      '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
      `/CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 0 >> def`,
      `/CMapName /${name} def`, `/CMapType ${encoding ? 1 : 2} def`, '/WMode 0 def',
      '1 begincodespacerange\n<0000> <FFFF>',
      'endcodespacerange'
    ];
    for (let i = 0; i < entries.length; i += 100) {
      const group = entries.slice(i, i + 100);
      lines.push(`${group.length} begin${operator}`, ...group, `end${operator}`);
    }
    lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end', '');
    return context.flateStream(lines.join('\n'), encoding ? {
      Type: 'CMap', CMapName: name, WMode: 0,
      CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of(ordering), Supplement: 0 }
    } : {});
  }

  async function embedLandscapeEditingFont(pdfDoc, font, editingRef) {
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
    // Poppler 只接受兩個位元組的 ToUnicode 來源碼。這份字型沒有私用區字形，
    // 用空的私用區碼位轉接非 BMP 字形。/V 與 ToUnicode 目的端仍保留完整 Unicode。
    let spare = 0xe000;
    const drawn = [], encoding = [], unicode = [];
    for (const [cid, code] of byCid) {
      const hex = PDFHexString.fromText(String.fromCodePoint(code)).asString().slice(4); // 去除 BOM
      drawn.push(`<${cid.toString(16).padStart(4, '0')}> <${hex}>`);
      const input = code <= 0xffff ? hex : (spare++).toString(16).toUpperCase();
      encoding.push(`<${input}> ${cid}`);
      unicode.push(`<${input}> <${hex}>`);
    }
    context.assign(display.get(PDFName.of('ToUnicode')),
      landscapeCMap(context, 'NotoTC-CID-UCS', drawn));
    // /AP 的 Identity-H 直接拿來當 /DA 可能讓編輯中的中文消失。
    // 另外註冊 Type0 供閱讀器重繪，兩者共用同一份字型檔和字寬。
    const name = 'NotoTC-UCS-H';
    context.assign(editingRef, context.obj({
      Type: 'Font', Subtype: 'Type0', BaseFont: `${font.name}-${name}`,
      DescendantFonts: display.get(PDFName.of('DescendantFonts')),
      Encoding: context.register(landscapeCMap(context, name, encoding, true)),
      ToUnicode: context.register(landscapeCMap(context, 'NotoTC-Edit-UCS', unicode))
    }));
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
    const usableWidth = Math.max(1, getMeasuredWrapWidth(field, layoutSettings));
    field.setText(truncateTextToWidth(field.getText(), cjkFont, truncationMinimum, usableWidth));
    return truncationMinimum;
  }

  function expandCompactDamageFields(form, cjkFont, layoutSettings, payload) {
    const minimumFontSize = 10;

    for (let slot = 1; slot <= 7; slot += 1) {
      try {
        const damageField = form.getTextField(`dmg_type_${slot}`);
        const noteField = form.getTextField(`wp-note-${slot}`);
        const damageText = payload[`dmg_type_${slot}`] || '';
        const damageWidgets = damageField.acroField?.getWidgets?.() || [];
        const noteWidgets = noteField.acroField?.getWidgets?.() || [];
        if (!damageText || damageWidgets.length === 0 || noteWidgets.length === 0) continue;

        const requiredWidth = cjkFont.widthOfTextAtSize(damageText, minimumFontSize)
          + (damageWidgets[0].getRectangle().width - getMeasuredWrapWidth(damageField, layoutSettings));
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
        // 使用本站 pdf-lib 的 CJK 基線修正，避免重繪後子職和法術名稱的下緣被裁掉。
        field.defaultUpdateAppearances(cjkFont);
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
  const SPELL_ROWS_PER_PAGE = 25;
  const SPELL_COLUMNS = [
    ['sp-level-', '環', 27], ['sp-name-', '法術名稱', 135], ['sp-source-', '來源', 121],
    ['sp-cast-time-', '施法時間', 71], ['sp-range-', '射程', 82],
    ['sp-c-', '專注', 32, true], ['sp-r-', '儀式', 32, true], ['sp-m-', '材料', 32, true],
    ['note', '學派、持續時間與備註', 266]
  ];

  function paginateLandscapeDetails(sections, font, editable) {
    const pages = [];
    const firstPage = {};
    const bodyLine = editable ? DETAIL_BODY_SIZE * 1.5 : font.heightAtSize(DETAIL_BODY_SIZE) * 1.2;
    const titleLine = font.heightAtSize(DETAIL_TITLE_SIZE) * 1.2;
    // 保留原文切點。換欄時只把該欄的文字寫入 /V，軟換行只畫在 /AP。
    const wrap = (text, size, width) => text.split('\n').flatMap(paragraph => {
      const rows = wrapPdfTextToWidth(paragraph, value => font.widthOfTextAtSize(value, size), width);
      let offset = 0;
      return rows.map((line, index) => {
        const start = offset;
        const last = index === rows.length - 1;
        offset = last ? paragraph.length : paragraph.indexOf(line, start) + line.length;
        return { line, raw: paragraph.slice(start, offset), last };
      });
    });
    const blockText = rows => ({
      appearance: rows.map(row => row.line).join('\n'),
      value: rows.map((row, i) => (i && rows[i - 1].last ? '\n' : '') + row.raw).join('')
    });
    // 短段落之間留一行修改空間。長段落依折行數預留，總共最多三行。
    // 跨欄時先放正文，避免只為空行增加一頁。
    const bodyHeight = rows => {
      if (!editable || rows.length < 2) return rows.length * bodyLine;
      const gaps = rows.slice(0, -1).filter(row => row.last).length;
      const wraps = rows.length - 1 - gaps;
      return (rows.length + Math.min(3, gaps, Math.max(1, wraps))) * bodyLine;
    };
    let column = 2;
    let top = DETAIL_BOTTOM;
    const nextColumn = () => {
      column = (column + 1) % 3;
      if (!column) pages.push([]);
      top = DETAIL_TOP;
    };
    for (const section of sections) {
      let heading = true;
      let continued = false;
      for (const item of section.items) {
        const title = wrap(item.title, DETAIL_TITLE_SIZE, DETAIL_COLUMN_WIDTH - 17);
        const lines = item.text ? wrap(item.text, DETAIL_BODY_SIZE, DETAIL_COLUMN_WIDTH - 9) : [];
        // 超長自填名稱也能跨欄，標題至少與一行內文同行。
        if (title.length > 2) lines.unshift(...title.splice(1));
        const titleHeight = title.length * titleLine + 2;
        const space = () => top - DETAIL_BOTTOM - (heading ? DETAIL_SECTION_HEIGHT : 0) - titleHeight - 5;
        const capacity = () => Math.floor(space() / bodyLine);
        do {
          const required = bodyHeight(lines);
          const whole = titleHeight + 5 + required + DETAIL_SECTION_HEIGHT;
          if (space() < Math.min(2, lines.length) * bodyLine
            || (required > space() && whole <= DETAIL_TOP - DETAIL_BOTTOM)) {
            nextColumn();
            heading = true;
          }
          const page = pages.at(-1);
          if (heading) {
            if (!firstPage[section.kind]) firstPage[section.kind] = 2 + pages.length;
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
      for (; column < 3; column++, top = DETAIL_TOP) {
        if (top - DETAIL_BOTTOM > 100) pages.at(-1).push({ column, top: top - 4, memo: true });
      }
    }
    return { pages, firstPage };
  }

  function planLandscapePages(form, font, payload, details, profile) {
    const { sections, spells, notes, classSummary } = details;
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
    const summaryFull = [payload.classFeatures1, payload.classFeatures2].some(value => value.split('\n').length > 17);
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
      const width = layout.fieldAdjustments[name]?.width || getTextFieldRectangle(form.getTextField(name)).width;
      checkWidth(payload, name, title, width - layout.horizontalPadding, layout.truncateAtMinimumFields[name] || 7);
    }
    if (profile.flattenForm) {
      for (let slot = 1; slot <= 7; slot++) {
        const name = `wp-note-${slot}`;
        if (!payload[name]) continue;
        const title = payload[`attack-weap-name-${slot}`] || `攻擊 ${slot}`;
        checkWidth(payload, name, `${title} ｜ 備註`, getMeasuredWrapWidth(form.getTextField(name), layout), layout.truncateAtMinimumFields[name]);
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
    const { pages, firstPage } = paginateLandscapeDetails(sections, font, !profile.flattenForm);
    for (const item of overflow) {
      if (item.field) payload[item.field] = `${item.title}見第 ${firstPage.notes} 頁起`;
    }
    if (splitBook) {
      payload.extra1 = [`法術書見第 ${firstPage.book} 頁起`, payload.extra1].filter(Boolean).join('\n');
    }
    if (summaryFull) {
      const limit = 16;
      const summary = classSummary.slice(0, 2 * limit - 1).map(normalize);
      const split = Math.ceil(summary.length / 2);
      payload.classFeatures1 = summary.slice(0, split).join('\n');
      payload.classFeatures2 = [...summary.slice(split), '完整特性與筆記見第 3 頁起'].join('\n');
    }
    if (details.featsOverflow && firstPage.feats) {
      payload.feats1 = [...payload.feats1.split('\n').slice(0, 9), `詳見第${firstPage.feats}頁`].join('\n');
    }
    if (details.raceSummary && details.raceSummary !== payload.specie_features1 && firstPage.race) {
      payload.specie_features1 = [...normalize(details.raceSummary).split('\n').slice(0, 9), `詳見第${firstPage.race}頁`].join('\n');
    }
    if (firstPage.casting) {
      // 多組施法數值必須成組縮減，避免命中和 DC 落在不同職業。
      const keys = ['spell_cast_attri1', 'spell_cast_Mod1', 'spell_cast_DC1', 'spell_cast_toHit1'];
      if (keys.some(key => font.widthOfTextAtSize(payload[key] || '', 7) > getTextFieldRectangle(form.getTextField(key)).width - 4)) {
        for (const key of keys) payload[key] = (payload[key] || '').split('／')[0];
      }
    }
    return { pages, firstPage, spells, compact: profile.flattenForm };
  }

  function appendLandscapePages(pdfDoc, form, font, plan, characterName, fontAlias) {
    const { pages, spells, firstPage, compact } = plan;
    const { PDFName, TextAlignment, grayscale } = globalScope.PDFLib;
    const spellPages = Math.ceil(spells.length / SPELL_ROWS_PER_PAGE);
    const total = 2 + pages.length + spellPages;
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
    // 固定版直接畫出已分行的文字，共用原頁的子集字型，免建數百個暫時表單欄位。
    // 可編輯版每格獨立命名，依閱讀順序登記，沿用原頁的 DA 別名。
    const addText = (page, name, value, x, top, width, height, size, options = {}) => {
      const { multiline, centered, appearance = value } = options;
      if (compact) {
        if (!appearance) return;
        const lineHeight = font.heightAtSize(size) * 1.2;
        const baseline = top - height / 2 + (appearance.split('\n').length - 1) * lineHeight / 2 - size * 0.38;
        const left = centered ? x + (width - font.widthOfTextAtSize(value, size)) / 2 : x + 2;
        page.drawText(appearance, { x: left, y: baseline, lineHeight, font, size, color: ink });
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
          textLines: appearance.split('\n').map((line, i) => ({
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
    if (pages.length) {
      const refs = ['特性  3', firstPage.race && '種族  ' + firstPage.race, firstPage.feats && '專長  ' + firstPage.feats,
        firstPage.casting && '施法  ' + firstPage.casting, firstPage.notes && '補充  ' + firstPage.notes].filter(Boolean);
      const index = refs.join('  /  ');
      label(template, index, 813, 581, Math.min(8, 164 / font.widthOfTextAtSize(index, 1)), muted, true);
    }
    if (spellPages) label(pdfDoc.getPage(1), `法術續表見第 ${3 + pages.length} 頁起`, 218, 581, 9, muted);
    let id = 0;
    for (const blocks of pages) {
      const page = addPage('05', '特性與能力', '角色詳頁');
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
            addText(page, `memo-${block.column + 1}`, '', x + 2, top - 16, DETAIL_COLUMN_WIDTH - 2,
              top - 16 - DETAIL_BOTTOM, DETAIL_BODY_SIZE, { multiline: true });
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
        id++;
        page.drawRectangle({ x: x + 1, y: top - 11, width: 4, height: 4, color: ink });
        addText(page, `detail-${id}-title`, block.title.value, x + 9, top, DETAIL_COLUMN_WIDTH - 9, block.titleHeight,
          DETAIL_TITLE_SIZE, { multiline: block.title.appearance.includes('\n'), appearance: block.title.appearance });
        if (block.height) addText(page, `detail-${id}-text`, block.text.value, x + 2, top - block.titleHeight,
          DETAIL_COLUMN_WIDTH - 2, block.height, DETAIL_BODY_SIZE, { multiline: true, appearance: block.text.appearance });
      }
    }
    for (let index = 0; index < spellPages; index++) {
      const first = SPELL_ROW_COUNT + index * SPELL_ROWS_PER_PAGE + 1;
      const last = Math.min(first + SPELL_ROWS_PER_PAGE - 1, SPELL_ROW_COUNT + spells.length);
      const range = compact ? `${first}～${last}` : `${first}–${last}`;
      const page = addPage('06', '法術續表', `第 ${range} 列`);
      const rowHeight = 19.25;
      const bottom = 516 - SPELL_ROWS_PER_PAGE * rowHeight;
      page.drawRectangle({ x: 22, y: 516, width: 798, height: 23, color: grayscale(0.91) });
      let x = 22;
      for (const [prefix, title, width, check] of SPELL_COLUMNS) {
        const offset = check || prefix === 'sp-level-' ? (width - font.widthOfTextAtSize(title, 9)) / 2 : 5;
        label(page, title, x + offset, 523, 9);
        if (x > 22) rule(page, x, 539, x, bottom);
        x += width;
      }
      for (let i = 0; i < SPELL_ROWS_PER_PAGE; i++) {
        const row = first + i;
        const fields = spells[row - SPELL_ROW_COUNT - 1] || {};
        const top = 516 - rowHeight * i;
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
            addText(page, name, value, x + 3, top - 0.5, width - 6, rowHeight - 1, size, { centered: prefix === 'sp-level-' });
          }
          x += width;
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
    const landscapeDetails = sheetTemplate === 'third-party' ? {} : null;
    const payload = globalScope.buildPdfFieldPayload(state, {
      ...(landscapeDetails ? { landscapeDetails, grantedLanguages: exportOptions.grantedLanguages } : {}),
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
      if (typeof value === 'string') payload[fieldName] = normalizePdfOutputText(value, profile);
    });
    const layoutSettings = getPdfLayoutSettings(profile);
    const fontEmbedResult = await embedCjkFont(pdfDoc, profile);
    if (profile.layoutId === 'compact') {
      // 先為傷害留足空間，才能依備註欄的實際剩餘寬度決定是否需要詳頁。
      expandCompactDamageFields(form, fontEmbedResult.font, layoutSettings, payload);
    }
    const pagePlan = landscapeDetails ? planLandscapePages(form, fontEmbedResult.font, payload, landscapeDetails, profile) : null;
    const missingFields = applyPayloadToForm(form, payload);

    if (missingFields.length > 0) {
      console.info('以下欄位未成功寫入 PDF（可能不存在或型別不符）：', missingFields);
    }

    const defaultAppearanceFontAlias = profile.appearanceFontAlias || 'Noto';
    const editingRef = profile.layoutId === 'editable' ? pdfDoc.context.nextRef() : undefined;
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
    fitPayloadTextFields(form, payload, fontEmbedResult.font, layoutSettings);
    if (profile.flattenForm) markAllTextFieldsDirtyForFlattening(form);
    form.updateFieldAppearances(fontEmbedResult.font);
    normalizeProblematicFieldDA(
      globalScope.PDFLib,
      pdfDoc,
      form,
      profile.flattenForm ? fontEmbedResult.font.ref : editingRef,
      defaultAppearanceFontAlias
    );
    if (profile.layoutId === 'editable') {
      applyEditableAppearanceFontSizes(form, fontEmbedResult.font, layoutSettings);
    }
    if (sheetTemplate === 'third-party') {
      fitLandscapeClassFeatures(form, fontEmbedResult.font, layoutSettings);
    }
    applyMeasuredWrapAppearances(
      form,
      fontEmbedResult.font,
      layoutSettings,
      profile.layoutId === 'editable' ? EDITABLE_APPEARANCE_FONT_SIZES : {}
    );
    if (pagePlan) appendLandscapePages(pdfDoc, form, fontEmbedResult.font, pagePlan, payload.Name1 || '', defaultAppearanceFontAlias);
    const avatarPlaced = await placeAvatarImage(pdfDoc, form, layoutSettings, exportOptions.avatarDataUrl);

    if (profile.flattenForm) {
      form.flatten({ updateFieldAppearances: false });
      pdfDoc.catalog.delete(globalScope.PDFLib.PDFName.of('AcroForm'));
    }

    const removedObjectGenerations = removeSupersededObjectGenerations(pdfDoc);
    if (removedObjectGenerations > 0) {
      console.info(`PDF 匯出已移除 ${removedObjectGenerations} 個被取代的間接物件 generation。`);
    }

    if (editingRef) await embedLandscapeEditingFont(pdfDoc, fontEmbedResult.font, editingRef);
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
