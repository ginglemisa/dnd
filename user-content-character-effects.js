"use strict";

// 給予、專長、法術來源與說明。以角色現有選擇計算生效結果。
const createUserCharacterEffects = ({
  globalScope,
  session,
  format: { isPlainObject },
  kinds: {
    KINDS, ABILITIES, ABILITY_LABELS, SPELL_CLASS_LABELS, SPELL_LEVEL_LABELS, SPELL_SCHOOL_IDS,
    RACE_TRAIT_ID_PATTERN, GRANTED_SPELL_USE_SHORT, grantUsesSlotsByDefault, SPELL_ABILITY_PICK_KEY, itemId,
    itemName, isUserSpellId
  },
  common: {
    WEAPON_CATEGORIES, WITH_PROPERTY_CATEGORIES, weaponProperties, ARMOR_TRAINING, ARMOR_GRANTS, sortedAbilities,
    isAbilityList, PREREQUISITE_KINDS, skillNames, damageTypes, damageLabel, abilityIds, equipmentItemLabel,
    copyState, tabletopHints
  },
  grants: {
    COUNT_GRANTS, UNARMED_STRIKE_DICE, UNARMED_DAMAGE_LABELS, UNARMED_ABILITIES, advantageTargets, GRANT_ITEMS,
    PICK_KEYS, PICK_LABELS, grantValueLabel, isWildShapeCrValue, wildShapeCrText, MOVEMENT_MODES,
    BONUS_CONDITION_LABELS, SPELL_BONUS_LABELS, SPELL_BONUS_PARTS, ATTACK_BONUS_SUMMARY_LABELS, bonusValueText,
    bonusNotes, BUILTIN_TOGGLE_STATES, stateEffectSources, isPickGrant, pickOptions, fixedPart, cleanPicks,
    resolveGrants, fillGrantNames, isSpellPickKey
  },
  templates: {
    DICE_TOTAL_LIMIT, parseDiceTemplate, resolveDiceTemplate, describeSkippedDice, nameInfo, describeUserText,
    substituteUserText, classOptionNameContext, subclassNameContext, describeDiceText
  },
  classValidation: { subclassActionTarget, OPTION_CHANGE_LABELS },
  getCharacterClasses,
  getOptions,
  getCatalogs
}) => {
  // ── 轉成內建形狀（featRules／featText）──

  // 說明文字：空一行分段；行首「- 」是清單（顯示「·」）；**粗體**。回傳 [{ kind: "line"|"item"|"spacer", text }]。
  function textBlocks(text) {
    const blocks = [];
    text.split(/\n[ \t]*\n+/u).forEach((paragraph, index) => {
      if (index) blocks.push({ kind: "spacer", text: "" });
      paragraph.split("\n").map(line => line.trim()).filter(Boolean).forEach(line => {
        const item = /^-\s+(.*)$/u.exec(line);
        blocks.push(item ? { kind: "item", text: item[1] } : { kind: "line", text: line });
      });
    });
    return blocks;
  }

  // **粗體**：成對的 ** 之間是粗體，沒配對的 ** 照原文顯示。
  function appendInline(parent, text) {
    const parts = text.split("**");
    if (parts.length % 2 === 0) parts.splice(parts.length - 2, 2, `${parts[parts.length - 2]}**${parts[parts.length - 1]}`);
    parts.forEach((part, index) => {
      if (!part) return;
      const target = index % 2 ? parent.appendChild(document.createElement("strong")) : parent;
      if (globalScope.RuleReferences) globalScope.RuleReferences.appendText(target, part);
      else target.appendChild(document.createTextNode(part));
    });
  }

  const plainInline = text => {
    const parts = text.split("**");
    return parts.length % 2 ? parts.join("") : text;
  };
  // 效果的純文字；跑團按鈕的說明保留名稱（跑團顯示時才代入數值），其餘（plain）換成文字。
  const effectPlain = (effect, { describe = false, print = false, work } = {}) => textBlocks(print ? substituteUserText(effect.text, getUserTextValues(), { work })
    : describe ? describeUserText(effect.text, { work }) : effect.text)
    .map(block => block.kind === "spacer" ? "" : `${block.kind === "item" ? "·" : ""}${plainInline(block.text)}`).join("\n");

  function conditionText(condition) {
    if (condition.kind === "ability") return `${condition.abilities.map(id => ABILITY_LABELS[id]).join("或")} 13+`;
    if (condition.kind === "armor") return `具${ARMOR_TRAINING[condition.armor]}訓練`;
    if (condition.kind === "fightingStyle") return "具職業特性「戰鬥風格」";
    if (condition.kind === "spellcasting") return "具施法或契約魔法能力";
    if (condition.kind === "feat") return `具專長「${featReferenceName(condition.feat)}」`;
    if (condition.kind === "martialWeapons") return "具軍用武器熟練";
    return "此版本無法辨識的條件";
  }

  // 先決條件「已有某專長」指到的專長名稱：自訂專長看內容庫、內建專長是 ID 本身；找不到時寫「找不到的自訂專長」。
  function featReferenceName(id) {
    const own = session.state.feats.find(feat => feat.id === id);
    if (own) return own.name;
    const rules = globalScope.getFeatRules?.(id);
    if (rules && rules.source !== "user") return globalScope.getFeatName?.(id) || id;
    return MISSING_FEAT_REFERENCE;
  }
  const MISSING_FEAT_REFERENCE = "找不到的自創專長";

  function prerequisiteText(feat) {
    if (feat.type === "style") return "需具備職業特性「戰鬥風格」";
    const minLevel = globalScope.getFeatTypeMinLevel?.(feat.type) || 1;
    const prerequisite = feat.prerequisite;
    const condition = prerequisite ? prerequisite.conditions.map(conditionText).join(prerequisite.mode === "any" ? " 或 " : " 且 ") : "";
    return [minLevel > 1 ? `${minLevel} 級以上` : "", condition].filter(Boolean).join("；");
  }

  // 「給予」的文字：編輯視窗每一行收起時的摘要、角色卡專長說明的「給予：」一行共用（短寫，項目之間用「；」）。
  // picksList：這一格（或這個專長每一格）選的值；玩家選的項目有選時寫選的值，還沒選時寫「從哪些擇幾」。
  const CHINESE_COUNTS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const countWord = count => CHINESE_COUNTS[count] || String(count);
  // 「智力或感知擇一」「力量、敏捷、體質擇二」「任選一項」。
  function chooseText(key, value, unit = "項") {
    const universe = GRANT_ITEMS[key].universe().filter(id => !value.fixed?.includes(id));
    const from = value.from && value.from.length < universe.length ? value.from : null;
    if (!from) return `任選${countWord(value.choose)}${unit}`;
    const names = from.map(item => grantValueLabel(key, item));
    return `${names.join(value.choose === 1 && names.length === 2 ? "或" : "、")}擇${countWord(value.choose)}`;
  }

  /**
   * 一項給予的文字（key 是 GRANT_ITEMS 的鍵；武器一項看 weapons、improvisedWeapons、weaponMastery 三個鍵）。沒有這一項時是空字串。
   * 開頭一律是編輯視窗的項目名稱（「豁免熟練：」「傷害抗性：」）。
   * abilityMax：屬性+1 的上限（傳奇恩惠 30，其他 20，見 abilityMaxForType）。
   * compact（角色卡）：玩家選的只寫固定的值加上選好的值，還沒選的寫「另外選 N 項」，不列可選範圍；
   * 沒有 compact（編輯視窗的摘要）：寫出可選範圍（「體質，另外智力或感知擇一」）。
   * item（自訂物品的效果）：攻擊加值寫「這件武器」。
   */
  function grantItemText(key, grants, picksList = [], { abilityMax = 20, compact = false, item = false, stateGrants = false } = {}) {
    const value = grants?.[key];
    const names = list => list.map(item => grantValueLabel(key, item)).join("、");
    // 語言：自己寫的名稱（languageNames）接在固定的語言後面。
    const extra = key === "languages" && Array.isArray(grants?.languageNames) ? grants.languageNames : [];
    const namesWithExtra = list => [...list.map(item => grantValueLabel(key, item)), ...extra].join("、");
    const picked = () => [...new Set(picksList.flatMap(picks => cleanPicks(grants, picks)[key] || []))];
    const label = GRANT_ITEMS[key].label;
    if (key === "weapons") {
      const weapons = grants?.weapons || {};
      const parts = [...(weapons.categories || []).map(id => WEAPON_CATEGORIES[id]),
        ...(grants?.improvisedWeapons && !weapons.categories?.includes("improvised") ? ["臨時武器"] : []),
        ...(weapons.items || []).map(equipmentItemLabel),
        ...(weapons.withProperty || []).map(group => `${group.categories.map(id => WITH_PROPERTY_CATEGORIES[id]).join("或")}武器中有${group.properties
          .map(id => weaponProperties().find(([property]) => property === id)?.[1] || id).join("或")}的`)];
      if (grants?.weaponMastery) parts.push(`精通 ${grants.weaponMastery} 種`);
      return parts.length ? `${label}：${parts.join("、")}` : "";
    }
    if (key === "armor") {
      const parts = [...(grants?.armor || []).map(id => ARMOR_GRANTS[id]), ...(grants?.armorItems || []).map(equipmentItemLabel)];
      return parts.length ? `${label}：${parts.join("、")}` : "";
    }
    if (value === undefined) return extra.length ? `${label}：${extra.join("、")}` : "";
    if (key === "abilityIncrease") {
      const all = !value.from || value.from.length === ABILITIES.length;
      return `${label}：${all ? `任選${countWord(value.choose)}項` : chooseText(key, value)}（${value.choose > 1 ? "各 +1，" : ""}最高 ${abilityMax}）`;
    }
    if (key === "tools") return `${label}：任選${countWord(value)}項（自己填）`;
    if (key === "acFinal") return `${label}：${value}`;
    if (key === "hitDieHealingBonus") return `短休時，每顆生命骰額外恢復 ${value} HP`;
    if (key === "hitDieMaximum") return label;
    if (key === "darkvision") return `${label}：${value} 呎`;
    if (key === "deathSaveMinimum") return `${label}：原骰 ${value - 1} 以下算 ${value}`;
    if (key === "wildShapeMaxCr") return isWildShapeCrValue(value) ? `${label}：${wildShapeCrText(value)}` : "";
    if (key === "acMinimum") {
      const modifier = value.ability ? `＋${ABILITY_LABELS[value.ability]}調整值` : "";
      return `${label}：${value.base}${modifier}${value.wildShapeOnly ? "（荒野形態中）" : ""}`;
    }
    if (key === "wildShapeAc") return label + "：" + value.base + "＋" + ABILITY_LABELS[value.ability] + "調整值";
    if (key === "wildShapeTempHp") return label + "：德魯伊等級 × " + value.multiplier;
    if (key === "wildShapeCasting") return label + "：可以施法";
    if (key === "movement") return `${label}：${movementText(value)}`;
    // B 層固定加值：「AC 加值：+1（穿著護甲時）」「無甲 AC：10＋敏捷＋感知（沒穿護甲時）」「最大 HP：每級 +2」。
    if (key === "acBonus" || key === "speedBonus") {
      const notes = bonusNotes(value, value.condition);
      const amount = value.value?.formula ? "+公式" : key === "speedBonus" ? `+${value.value} 呎` : bonusValueText(value.value);
      return `${label}：${amount}${notes.length ? `（${notes.join("，")}）` : ""}`;
    }
    if (key === "unarmoredAc") {
      const formula = value.ability ? `10＋敏捷＋${ABILITY_LABELS[value.ability] || value.ability}` : `${value.base}＋敏捷`;
      return `${label}：${formula}（${BONUS_CONDITION_LABELS[value.condition] || ""}）`;
    }
    if (key === "mediumArmorDexMax") return `${label}：中甲的敏捷最多 +${value}`;
    if (key === "hitPoints") return `${label}：${value.perLevel ? `每級 +${value.perLevel}` : `固定 +${value.fixed}`}`;
    // 7b：「豁免加值：全部豁免 +魅力調整值（至少 +1）」「檢定加值：察覺、求生 +2」「攻擊加值：近戰武器：命中 +1、傷害 +1」「法術加值：法術命中 +1、法術 DC +1」。
    if (key === "saveBonus" || key === "checkBonus" || key === "initiativeBonus") {
      const notes = bonusNotes(value);
      const range = key === "saveBonus" ? (value.saves ? `${value.saves.map(id => ABILITY_LABELS[id] || id).join("、")}豁免` : "全部豁免")
        : key === "checkBonus" ? (value.skills ? value.skills.join("、") : "所有屬性檢定") : "";
      return `${label}：${range ? `${range} ` : ""}${bonusValueText(value.value)}${notes.length ? `（${notes.join("，")}）` : ""}`;
    }
    if (key === "attackBonus") {
      const minimum = ["attack", "damage"].some(name => isPlainObject(value[name]) && value[name].minimum === 1);
      const parts = [["attack", "命中"], ["damage", "傷害"]].filter(([name]) => value[name] !== undefined).map(([name, text]) => `${text} ${bonusValueText(value[name])}`);
      if (item && value.extraDamage) parts.push(`額外 ${value.extraDamage.dice} ${value.extraDamage.type === "weapon" ? "武器傷害" : damageLabel(value.extraDamage.type)}`);
      // 自訂物品（item）的攻擊加值只加在這一件武器。
      const weapons = value.weapons === "meleeWeapon" ? "近戰武器（不含徒手）" : ATTACK_BONUS_SUMMARY_LABELS[value.weapons || ""];
      const range = item ? "這件武器" : weapons + (stateGrants && value.ability ? "／使用" + ABILITY_LABELS[value.ability] : "");
      return `${label}：${range}：${parts.join("、")}${minimum ? "（至少 +1）" : ""}`;
    }
    if (key === "spellBonus") {
      const parts = SPELL_BONUS_PARTS.filter(name => value[name]).map(name => `${SPELL_BONUS_LABELS[name]} +${value[name]}`);
      return `${label}：${parts.join("、")}`;
    }
    // 7c 自訂物品：「屬性值：力量設為 19」「屬性值：力量 +2（最高 22）」。
    if (key === "abilityScore") {
      const ability = ABILITY_LABELS[value.ability] || value.ability;
      return `${label}：${value.set ? `${ability}設為 ${value.set}` : `${ability} +${value.bonus}（最高 ${value.max}）`}`;
    }
    if (key === "unarmedStrike") {
      const typeText = value.type ? UNARMED_DAMAGE_LABELS[value.type] || damageLabel(value.type) : "";
      const parts = value.dice ? [`${value.dice}${typeText ? ` ${typeText}` : ""}`]
        : [...(value.freeHandsDice ? [] : ["不改骰子"]), ...(typeText ? [typeText] : [])];
      if (value.freeHandsDice) parts.push(`雙手都空 ${value.freeHandsDice}`);
      if (value.ability) parts.push(UNARMED_ABILITIES[value.ability]);
      return `${label}：${parts.join("，")}`;
    }
    if (key === "skills" || key === "expertise") {
      if (Array.isArray(value)) return `${label}：${names(value)}（技能頁勾）`;
      return `${label}：${chooseText(key, value)}（技能頁勾${value.expertiseIfProficient ? "；已熟練改專精" : ""}）`;
    }
    // 豁免、抗性、優勢：固定的部分與玩家選的部分。
    const fixed = fixedPart(value);
    if (!isPickGrant(value)) return `${label}：${namesWithExtra(fixed)}`;
    if (compact) {
      const values = [...fixed, ...picked()];
      const remaining = value.choose - (values.length - fixed.length);
      const more = remaining > 0 ? `${values.length || extra.length ? "，另外" : ""}選 ${remaining} 項` : "";
      return `${label}：${namesWithExtra(values)}${more}`;
    }
    const choose = chooseText(key, value, ["resistances", "languages"].includes(key) ? "種" : "項");
    return `${label}：${fixed.length || extra.length ? `${namesWithExtra(fixed)}，另外${choose}` : choose}`;
  }

  // 移動的文字：「游泳＝步行速度、攀爬 30 呎、飛行 30 呎（懸停），步行至少 35 呎」。
  function movementText(movement) {
    const speeds = Object.entries(MOVEMENT_MODES).filter(([mode]) => movement[mode] !== undefined)
      .map(([mode, label]) => `${label}${movement[mode] === "speed" ? "＝步行速度" : ` ${movement[mode]} 呎`}${mode === "fly" && movement.hover ? "（懸停）" : ""}`);
    return [speeds.join("、"), movement.minimum ? `步行至少 ${movement.minimum} 呎` : ""].filter(Boolean).join("，");
  }

  // 屬性+1 的上限：傳奇恩惠 30，其他類別 20（使用者決定）。
  const abilityMaxForType = type => type === "epic" ? 30 : 20;

  // 角色卡專長說明的「給予：」一行。
  const grantsText = (grants, picksList = [], options = {}) => Object.keys(GRANT_ITEMS).map(key => grantItemText(key, grants, picksList, options)).filter(Boolean).join("；");

  function formatStateGrantSummary(sources) {
    return sources.flatMap(({ source, effects }) => {
      const summary = grantsText(effects, [], { stateGrants: true });
      if (!summary) return [];
      return [source?.label ? source.label + "　" + summary : summary];
    });
  }

  // 效果文字的 {豁免}、{抗性}、{優勢}（picksList 是空陣列時，玩家選的寫「［豁免］」）。
  const fillFeatGrants = (feat, text, picksList = []) => fillGrantNames(text, feat.grants, picksList);

  // 副標「起源專長（先決條件）」；分享頁照舊在類別後標「・自創」（規劃 21.24：只有分享頁、選單分組與總覽標來源）。
  function featSubtitle(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const sourceLabel = globalScope.SHARE_MODE === true ? `・${globalScope.getContentSourceLabel?.("user") || "自創"}` : "";
    const prerequisite = prerequisiteText(feat);
    return `${type?.full || ""}${sourceLabel}${prerequisite ? `（${prerequisite}）` : ""}`;
  }

  function selectedFeatOption(feat, picks) {
    return feat.optionSet?.items.find(item => `o${item.n}` === picks?.mode?.[0]);
  }

  function featSpellsForChoice(feat, picks) {
    if (!feat?.spells?.some(row => row.modeCondition)) return feat;
    const chosen = selectedFeatOption(feat, picks);
    return { ...feat, spells: feat.spells.filter(row => !row.modeCondition || row.modeCondition.options.includes(chosen?.n)) };
  }

  // 說明 HTML 與內容檔建置的結構相同（標題、副標，每個效果前空一段），由 DOM 序列化產生。
  // picksList：這一格（或這個專長每一格）選的值，說明的 {豁免}、{抗性}、{優勢} 與「給予」代入；沒有時寫「［豁免］」。
  function renderFeatHtml(feat, picksList = []) {
    const root = document.createElement("div");
    const div = (className, text) => {
      const element = document.createElement("div");
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const body = div("feat-desc-body");
    // 「選擇」「給予」各一行，放在效果前面。
    // 「給予」一行放在效果前面（「選擇」只存資料，角色卡不顯示）；作品設了 hideGrantLine 時不顯示這一行（效果、玩家選的下拉照舊）。
    [["效果", feat.hideGrantLine ? "" : grantsText(feat.grants, picksList, { abilityMax: abilityMaxForType(feat.type), compact: true })],
      ["獲得的法術", feat.hideSpellLine ? "" : grantedSpellsText(picksList.length ? featSpellsForChoice(feat, picksList[0]) : feat)]].filter(([, text]) => text).forEach(([label, text]) => {
      const line = div("feat-desc-grants");
      const head = document.createElement("strong");
      head.textContent = label;
      line.append(head, document.createTextNode(`：${text}`));
      body.appendChild(line);
    });
    feat.effects.forEach(effect => {
      body.appendChild(div("feat-desc-spacer"));
      // 第一行是「**效果名稱**：」接說明的第一行；說明以清單開頭時，名稱自成一行。
      const head = document.createElement("strong");
      head.textContent = effect.name;
      const headLine = div();
      headLine.append(head, document.createTextNode("："));
      body.appendChild(headLine);
      let headFilled = false;
      textBlocks(describeUserText(fillFeatGrants(feat, effect.text, picksList), { work: feat })).forEach(block => {
        if (block.kind === "spacer") {
          body.appendChild(div("feat-desc-spacer"));
          return;
        }
        if (!headFilled && block.kind === "line") {
          appendInline(headLine, block.text);
          headFilled = true;
          return;
        }
        headFilled = true;
        const line = div();
        appendInline(line, `${block.kind === "item" ? "·" : ""}${block.text}`);
        body.appendChild(line);
      });
    });
    if (feat.optionSet) {
      const chosen = selectedFeatOption(feat, picksList[0]);
      for (const item of feat.optionSet.items) {
        const line = div();
        if (chosen === item) line.appendChild(element("strong", "", "已選　"));
        appendInline(line, item.name + "：" + describeUserText(fillGrantNames(item.text, item.grants, []), { work: feat }));
        body.appendChild(line);
        if (item.grants && !feat.hideGrantLine) body.appendChild(div("feat-desc-grants", grantsText(item.grants, [], { compact: true })));
      }
    }
    const title = div("feat-desc-title", feat.name);
    appendEnglishName(title, feat.nameEn);
    root.append(title, div("feat-desc-subtitle", featSubtitle(feat)), body);
    return root.innerHTML;
  }

  const actionKey = (feat, action) => `${feat.id}-a${action.n}`;

  function toFeatRules(feat) {
    return {
      type: feat.type,
      source: "user",
      ...(feat.repeatable ? { repeatable: true } : {}),
      ...(feat.optionSet ? { modePick: { key: "mode", count: 1, changeOn: feat.optionSet.changeOn,
        label: `選項（${OPTION_CHANGE_LABELS[feat.optionSet.changeOn]}${feat.optionSet.changeOn === "never" ? "" : "可換"}）`,
        options: feat.optionSet.items.map(item => ({ value: `o${item.n}`, label: item.name, grants: copyState(item.grants || {}) })) } } : {}),
      // 自訂專長的先決條件（feat-ui.js 的 isFeatChoiceEligible 讀；內建專長仍是 abilities／heavyArmor／spellcasting）。
      // 不認得的條件只留 kind，判斷時當成不符合。
      ...(feat.prerequisite ? { prerequisite: { mode: feat.prerequisite.mode, conditions: feat.prerequisite.conditions.map(condition =>
        Object.hasOwn(PREREQUISITE_KINDS, condition.kind)
          ? { kind: condition.kind, ...(condition.abilities ? { abilities: [...condition.abilities] } : {}), ...(condition.armor ? { armor: condition.armor } : {}),
            ...(condition.feat ? { feat: condition.feat } : {}) }
          : { kind: condition.kind, unknown: true }) } } : {}),
      // 玩家選的給予（豁免、抗性、優勢）：專長方框裡、說明下方每項一行，選幾項就幾個下拉（feat-ui.js）。「選擇」只存資料，不給角色卡。
      ...(feat.grants && PICK_KEYS.some(key => isPickGrant(feat.grants[key])) ? { picks: PICK_KEYS.filter(key => isPickGrant(feat.grants[key]))
        .map(key => ({ key, label: PICK_LABELS[key], count: feat.grants[key].choose,
          options: pickOptions(feat.grants, key).map(value => ({ value, label: grantValueLabel(key, value) })) })) } : {}),
      // 熟練給予：讀取端一律經 character-rules.js 的 getActiveEffectSources()，這裡只給專長列判斷要不要顯示武器精通下拉。
      ...(feat.grants ? { grants: copyState(feat.grants) } : {}),
      // 次數資源：character-rules.js 的 getCharacterResourceSpecs 讀這裡（選了而且可用的專長才出現），休息恢復、資源區與「使用能力」照職業資源。
      ...(feat.resource ? { resource: { key: `${feat.id}-r`, label: feat.resource.label || feat.name, uses: { ...feat.resource.uses },
        recover: { short: feat.resource.recover.short } } } : {}),
      actions: (feat.actions || []).map(action => ({ key: actionKey(feat, action), mode: action.mode, label: action.label, level: action.level,
        ...(action.upgrades ? { upgrades: copyState(action.upgrades) } : {}),
        ...(action.modeCondition ? { modeOptions: action.modeCondition.options.map(n => `o${n}`) } : {}),
        ...(action.useResource ? { useResource: true } : {}), ...(action.dice ? { dice: action.dice } : {}),
        ...(action.resolution ? { resolution: copyState(action.resolution) } : {}) }))
    };
  }

  function toFeatText(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const format = globalScope.formatContentSourceName || ((name, source, tags) => tags.length ? `${name}(${tags.join("・")})` : name);
    // 角色卡顯示的純文字（describe）先代入固定的值、玩家選的寫「［豁免］」；跑團按鈕的說明保留，顯示時才代入選的值（action-panel.js）。
    const effectsPlain = (options = {}, picksList = []) => feat.effects.map(effect => `${effect.name}：${effectPlain(options.describe
      ? { text: fillFeatGrants(feat, effect.text, picksList) } : effect, options)}`).join("\n\n");
    // print（PDF 詳頁）：名稱與公式換成目前角色的數字。
    const description = (picksList = [], print = false) => {
      const grants = grantsText(feat.grants, picksList, { abilityMax: abilityMaxForType(feat.type), compact: true });
      return [grants && `效果：${grants}`, effectsPlain({ describe: true, print, work: feat }, picksList)].filter(Boolean).join("\n");
    };
    return {
      name: feat.name,
      // 選單文字「名稱(類別)」（選單收進最後一組「自創專長」；分享頁是「名稱(類別・自創)」，規劃 21.24）。
      label: format(feat.name, "user", [type?.short].filter(Boolean)),
      html: renderFeatHtml(feat),
      plain: [feat.name, featSubtitle(feat), "", description()].join("\n"),
      // PDF 專長欄只印名稱（規劃 21.24 推翻舊決定「名稱（自訂）」）。
      pdf: [feat.name],
      // 同一專長可重複取得。詳頁只代入這一格的選擇，不合併其他來源的數值。
      pdfDetail(picks) {
        const option = selectedFeatOption(feat, picks);
        const extra = option?.text && effectPlain({ text: fillGrantNames(option.text, option.grants) }, { print: true, work: feat });
        return [description([picks], true), extra].filter(Boolean).join("\n");
      },
      // 跑團按鈕的說明：同名效果的內容；沒有同名效果時是全部效果。保留 {名稱}，跑團顯示時才代入（renderUserActionDescription）。
      actions: Object.fromEntries((feat.actions || []).map(action => {
        const effect = feat.effects.find(item => item.name === action.label);
        return [actionKey(feat, action), effect ? effectPlain(effect) : effectsPlain()];
      }))
    };
  }

  // ── 專長這個效果來源：自訂專長與內容檔專長目前生效的 grants（character-rules.js 的 getActiveEffectSources() 讀） ──
  // 讀取端一律經 getActiveEffectSources()／getActiveEffectSummary()／getActiveEffectAdvantages()，不直接讀這裡。
  // 同一個同步流程裡重複讀取時用快取；專長選擇、專長列的選項或自訂內容改變時由呼叫端 invalidateGrants()，下一個 microtask 也會清掉。
  let grantCache = null;
  let featStateGrantCache = null;
  let computingGrants = false;

  function invalidateGrants() {
    grantCache = null;
    featStateGrantCache = null;
    grantedSpellCache = null;
    session.subclassGrantCache = null;
    session.subclassStateGrantCache = null;
    session.raceGrantCache = null;
    session.raceStateGrantCache = null;
    session.classOptionCache = null;
    session.itemGrantCache = null;
    session.libraryStateCache = null;
  }

  // 內建專長（內容檔）的 grants：featRules 的 grants（目前只有 unarmedStrike、improvisedWeapons）。
  function getBuiltinFeatGrants(id) {
    const rules = globalScope.getFeatRules?.(id);
    return rules && rules.source !== "user" && rules.grants ? rules.grants : null;
  }
  const hasBuiltinFeatGrants = includeStates => Object.keys(globalScope.getAllFeatRules?.() || {}).some(id =>
    getBuiltinFeatGrants(id) || (includeStates && globalScope.getFeatRules?.(id)?.stateGrants?.length));

  /**
   * 專長這一種效果來源（只給 character-rules.js 的 getActiveEffectSources() 用）：
   * [{ source: { kind: "feat", id, label, builtin? }, effects（玩家選的豁免、抗性、優勢已換成選的值，見 resolveGrants）,
   *   picks（這一格選的值，{ saves|resistances|advantage: [值…] }，已去掉不在清單上的）, masteries, row }]。
   * 專長只算「選了而且可用」的那幾格（feat-ui.js 的 getFeatUsageEntries），每一格各算一次（可重複取得的專長拿兩次就有兩筆）。
   * 自訂專長的 picks／masteries 是那一格專長方框裡選的值（feat-ui.js 的 getUserFeatRowChoice）；內建專長（內容檔的 grants）標 builtin。
   * getFeatUsageEntries 判斷資格時會讀護甲訓練而繞回這裡：計算中重入時回傳空陣列（feat-ui.js 的 isFeatChoiceEligible 自己依順序加上）。
   */
  function getActiveFeatEffectSources({ includeStates = false } = {}) {
    if (computingGrants) return [];
    const cached = includeStates ? featStateGrantCache : grantCache;
    if (cached) return cached;
    if (!session.state.feats.some(feat => feat.optionSet || feat.grants || (includeStates && feat.stateGrants?.length)) && !hasBuiltinFeatGrants(includeStates)) return [];
    computingGrants = true;
    try {
      const byId = new Map(session.state.feats.map(feat => [feat.id, feat]));
      const seenStateGrants = new Set();
      const sources = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable).flatMap(entry => {
        const feat = byId.get(entry.value);
        const source = { kind: "feat", id: entry.value, label: feat?.name || globalScope.getFeatName?.(entry.value) || entry.value, ...(!feat ? { builtin: true } : {}) };
        const result = [];
        // 固定給予不因同一專長重複取得而疊加。
        if (includeStates && !seenStateGrants.has(entry.value)) {
          const holder = feat || globalScope.getFeatRules?.(entry.value);
          result.push(...stateEffectSources(holder, source, { row: entry.row }));
          seenStateGrants.add(entry.value);
        }
        if (!feat) {
          const builtin = getBuiltinFeatGrants(entry.value);
          if (builtin) {
            const picked = globalScope.getUserFeatRowChoice?.(entry.row) || { picks: {}, masteries: [] };
            const picks = cleanPicks(builtin, picked.picks);
            result.push({ source, effects: resolveGrants(builtin, picks), picks, masteries: builtin.weaponMastery ? picked.masteries : [], row: entry.row });
          }
        } else if (feat.grants || feat.optionSet) {
          const picked = globalScope.getUserFeatRowChoice?.(entry.row) || { picks: {}, masteries: [] };
          const choice = selectedFeatOption(feat, picked.picks);
          if (choice?.grants) result.push({ source: { ...source, id: `${feat.id}-o${choice.n}`, label: feat.name + "・" + choice.name },
            effects: resolveGrants(choice.grants, {}), picks: {}, masteries: [], row: entry.row });
          if (!feat.grants) return result;
          const picks = cleanPicks(feat.grants, picked.picks);
          result.push({ source, effects: resolveGrants(feat.grants, picks), picks, masteries: picked.masteries, row: entry.row });
        }
        return result;
      });
      if (includeStates) featStateGrantCache = sources;
      else grantCache = sources;
      Promise.resolve().then(invalidateGrants);
      return sources;
    } finally {
      computingGrants = false;
    }
  }

  // 徒手打擊骰取最大（都是 1dN，比骰面）。
  const largerDie = (current, next) => !next ? current : !current || UNARMED_STRIKE_DICE.indexOf(next) > UNARMED_STRIKE_DICE.indexOf(current) ? next : current;

  /**
   * 合併多個效果來源（純函式，entries 是 getActiveEffectSources() 的形狀，只讀 effects；effects 是 resolveGrants 之後的）：護甲、武器類別、豁免、優勢、抗性取聯集（固定順序），名額相加；
   * skills／expertise 只算固定給的技能名稱（技能頁勾 N 項的由 proficiency-check.js 逐來源讀）；
   * expertiseSkills 是可以勾專精的技能（固定給的專精、「技能頁勾」專精的可選範圍、「已熟練改專精」的可選範圍）。
   * 武器：分類取聯集（weaponCategories，含 improvised、special）、指定武器取聯集（weaponItems）、有屬性的組合起來（weaponWithProperty）；
   * 護甲：訓練取聯集（armor，含 special）、指定護甲取聯集（armorItems）。
   * 臨時武器熟練任一來源有就有；徒手打擊骰兩種各取最大（unarmedStrike: { dice, freeHandsDice }，沒有時是 null；攻擊列另依來源逐一比較，見 index.html）。
   */
  function summarizeGrants(entries) {
    const fixed = (entry, key) => Array.isArray(entry.effects[key]) ? entry.effects[key] : [];
    const union = (key, universe) => universe.filter(id => entries.some(entry => key === "weapons"
      ? entry.effects.weapons?.categories?.includes(id) : fixed(entry, key).includes(id)));
    const total = key => entries.reduce((sum, entry) => sum + (Number.isInteger(entry.effects[key]) ? entry.effects[key] : 0), 0);
    const skills = skillNames();
    const sheetRange = value => isPlainObject(value) ? value.from || skills : [];
    const expertiseSkills = new Set(entries.flatMap(entry => [...fixed(entry, "expertise"), ...sheetRange(entry.effects.expertise),
      ...(entry.effects.skills?.expertiseIfProficient ? sheetRange(entry.effects.skills) : [])]));
    return {
      armor: union("armor", Object.keys(ARMOR_GRANTS)),
      armorItems: [...new Set(entries.flatMap(entry => Array.isArray(entry.effects.armorItems) ? entry.effects.armorItems : []))],
      weaponCategories: union("weapons", Object.keys(WEAPON_CATEGORIES)),
      weaponItems: [...new Set(entries.flatMap(entry => Array.isArray(entry.effects.weapons?.items) ? entry.effects.weapons.items : []))],
      weaponWithProperty: entries.flatMap(entry => Array.isArray(entry.effects.weapons?.withProperty) ? entry.effects.weapons.withProperty : []),
      saves: union("saves", abilityIds()),
      advantage: union("advantage", advantageTargets()),
      resistances: union("resistances", damageTypes()),
      skills: union("skills", skills),
      expertise: union("expertise", skills),
      expertiseSkills: skills.filter(skill => expertiseSkills.has(skill)),
      ...Object.fromEntries(Object.keys(COUNT_GRANTS).map(key => [key, total(key)])),
      improvisedWeapons: entries.some(entry => entry.effects.improvisedWeapons === true || entry.effects.weapons?.categories?.includes("improvised") === true),
      unarmedStrike: entries.reduce((best, entry) => {
        const strike = entry.effects.unarmedStrike;
        if (!strike) return best;
        return { dice: largerDie(best?.dice || "", strike.dice || ""), freeHandsDice: largerDie(best?.freeHandsDice || "", strike.freeHandsDice || "") };
      }, null)
    };
  }

  /** 自訂專長某一格（或這個專長每一格）選的值代入後的專長說明 HTML；不是自訂專長時回傳 null。 */
  function renderFeatDescription(featId, picksList = []) {
    const feat = session.state.feats.find(item => item.id === featId);
    return feat ? renderFeatHtml(feat, picksList) : null;
  }

  /**
   * 自訂專長的文字（跑團按鈕的名稱、說明）代入 {豁免}、{抗性}、{優勢}：用這個專長每一格選的值（可重複取得時合在一起）。
   * 不是自訂專長或沒有給予時照原文。
   */
  function fillFeatGrantText(featId, text) {
    const feat = session.state.feats.find(item => item.id === featId);
    if (!feat?.grants) return String(text ?? "");
    const picksList = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.value === featId)
      .map(entry => globalScope.getUserFeatRowChoice?.(entry.row)?.picks || {});
    return fillGrantNames(text, feat.grants, picksList);
  }

  // 每一種玩家選的給予最多幾格：那一種可能的值的總數（豁免 6、語言 16、抗性 13、優勢＝可選目標的總數）。
  // 「選 N 項」改少後多出來的格子仍保留在存檔裡，所以不照目前的 N 擋。
  // 給予法術的 spell<n>、spellAbility 各 1 格（5b）。
  const pickSlotLimit = key => key === "mode" || isSpellPickKey(key) ? 1 : GRANT_ITEMS[key].universe().length;
  const PICK_CONTROL_PATTERN = /^derived-feat-.+-user-pick-(saves|languages|resistances|advantage|mode|spell[1-9][0-9]{0,2}|spellAbility)-(\d+)$/u;

  /**
   * 匯入檢查：專長方框裡玩家選的值（自動那套的控制項 derived-feat-…-user-pick-<項目>-<N>，自行管理列的 __managedFeatRows[].userPicks）。
   * 值一律是字串、格號 1～上限；userPicks 是 { saves|languages|resistances|advantage: [不重複的字串…] }（空字串是中間沒選的格子）。
   * 不合格回傳 false（整份拒絕、不悄悄清理）。
   */
  function isValidPickState(data) {
    if (!isPlainObject(data)) return true;
    if (!getCharacterClasses().isValidContentPicks(data.__userContentPicks) || !getOptions().isValidClassOptionPicks(data.__userClassOptions)) return false;
    for (const [id, value] of Object.entries(data)) {
      const match = PICK_CONTROL_PATTERN.exec(id);
      if (!match) continue;
      const slot = Number(match[2]);
      if (typeof value !== "string" || !Number.isInteger(slot) || slot < 1 || slot > pickSlotLimit(match[1])) return false;
    }
    const rows = data.__managedFeatRows;
    if (!Array.isArray(rows)) return true;
    return rows.every(row => {
      if (!isPlainObject(row) || row.userPicks === undefined) return true;
      if (!isPlainObject(row.userPicks)) return false;
      return Object.entries(row.userPicks).every(([key, list]) => (key === "mode" || PICK_KEYS.includes(key) || isSpellPickKey(key)) && Array.isArray(list) && list.length <= pickSlotLimit(key)
        && list.every(item => typeof item === "string") && new Set(list.filter(Boolean)).size === list.filter(Boolean).length);
    });
  }

  /** 角色資料 __userGrantedSaves（自訂內容自動勾上的豁免）：1～6 個不重複的屬性 ID；不合格回傳 null（匯入整份拒絕）。 */
  const normalizeTickedSaves = value => isAbilityList(value) ? sortedAbilities(value) : null;

  // ── 跑團：讀角色卡的數值、擲骰、顯示說明 ──

  // 屬性值（含魔法物品的有效值）；屬性未填時沒有值（null）。
  function abilityScore(id) {
    const raw = globalScope.getEffectiveAbilityValue?.(id) ?? document.getElementById(id)?.value;
    const score = Number.parseInt(String(raw ?? "").trim(), 10);
    return Number.isInteger(score) ? score : null;
  }

  // 屬性調整值（含魔法物品的有效值）；屬性未填當 0。
  function abilityModifier(id) {
    const raw = globalScope.getEffectiveAbilityValue?.(id) ?? document.getElementById(id)?.value;
    const score = Number.parseInt(String(raw ?? "").trim(), 10);
    return Number.isInteger(score) ? Math.floor((score - 10) / 2) : 0;
  }

  function readSignedField(id) {
    const text = String(document.getElementById(id)?.value || "").trim().replace(/[−－]/gu, "-").replace(/＋/gu, "+");
    return /^[+-]?\d+$/u.test(text) ? Number(text) : null;
  }

  /**
   * 數值填空用的角色數值：熟練加值、六項屬性調整值與屬性值、等級、法術命中加值與豁免難度（沒有時為 null）、各屬性的 8＋熟練＋調整值。
   * context（子職的名稱，subclassNameContext）：另外加上 {職業等級}、職業欄位與等級表的值。
   */
  function getUserTextValues(context = null) {
    // {等級} 是角色等級（總等級；沒選職業時照等級欄，等級未填時 1 級）。
    const level = Math.max(1, Number(globalScope.getCharacterTotalLevel?.(null, { withoutClass: true })) || 1);
    const proficiency = Number(globalScope.getProficiencyBonus?.() ?? globalScope.calculateProficiencyBonus?.(level) ?? 2);
    const values = { 熟練: Number.isFinite(proficiency) ? proficiency : 2, 等級: level,
      法術命中: readSignedField("spell-attack-bonus"), 法術DC: readSignedField("spell-save-dc") };
    ABILITIES.forEach(([id, label]) => {
      values[label] = abilityModifier(id);
      values[`${label}值`] = abilityScore(id);
      values[`${label}DC`] = 8 + values.熟練 + values[label];
    });
    return isPlainObject(context?.values) ? { ...values, ...context.values } : values;
  }

  // 跑團選項的名稱：自訂子職的按鈕（option.userFeature）用那個子職的名稱，其他沒有。
  // 自訂職業選項的按鈕與超魔法（option.userClassOption）用那個職業的名稱（{職業等級} 等）。
  const contextForOption = option => option?.userFeature ? getCharacterClasses().userFeatureTextContext(option.userFeature)
    : option?.userClassOption ? { ...classOptionNameContext(getOptions().classOptionById(option.userClassOption)?.kind), work: option.userClassOption }
      : option?.userLibraryOption ? getOptions().libraryContextForOptionId(option.userLibraryOption) : { work: option?.formulaOwner || option?.key };
  // 名稱的文字（「角色卡沒有…」「沒有…」用）。
  const nameWord = (name, context) => nameInfo(name, context)?.word || name;

  const diceRollerEnabled = () => globalScope.DiceRoller?.isEnabled?.() === true;
  const skippedCountText = item => `骰數是 ${item.count < 0 ? "−" : ""}${Math.abs(item.count)}（${item.name}）`;
  function resolveActionDice(terms, context, option) {
    const values = getUserTextValues(context);
    if (terms[0]?.kind === "formula" && option?.userFeature) delete values.本次消耗;
    return resolveDiceTemplate(terms, { ...values, ...option?.formulaValues });
  }

  /**
   * 擲按鈕的骰式：按下時才讀角色卡的值，代入後交給 DiceRoller.rollExpression()。紀錄名稱「按鈕名稱 代入後骰式（代入來源；不擲的那組）」。
   * 擲不了時只用 toast 說明原因、不擲。回傳 DiceRoller 的結果或 null。
   */
  function rollUserDice(template, label, option = null, { notify: announce } = {}) {
    const context = contextForOption(option);
    const parsed = parseDiceTemplate(String(template || "").trim(), context, Boolean(option?.resourceMaxCost));
    if (!parsed.ok) return null;
    const notify = message => globalScope.AppDialog?.notify(message, { tone: "warning" });
    const resolved = resolveActionDice(parsed.terms, context, option);
    if (!resolved.ok) {
      if (resolved.reason === "missing") notify(`角色卡沒有${nameWord(resolved.name, context)}，請手動擲 ${template}。`);
      else if (resolved.reason === "noDice") notify(`${resolved.skipped.map(skippedCountText).join("、")}，這次沒有骰子可擲。`);
      else if (resolved.reason === "formula") notify(`${resolved.error}，請手動擲 ${describeDiceText(template, context)}。`);
      else notify(`骰子太多（超過 ${DICE_TOTAL_LIMIT} 顆），請手動擲。`);
      return null;
    }
    const detail = [resolved.note, describeSkippedDice(resolved.skipped)].filter(Boolean).join("；");
    const shown = `${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}`;
    if (!diceRollerEnabled()) {
      notify(`擲骰功能已關閉，請手動擲 ${shown}。`);
      return null;
    }
    if (!globalScope.DiceRoller.canRollExpression(resolved.expression)) {
      notify(`骰子太多（超過 ${DICE_TOTAL_LIMIT} 顆），請手動擲。`);
      return null;
    }
    return globalScope.DiceRoller.rollExpression(resolved.expression, { label: `${label} ${resolved.expression}${detail ? `（${detail}）` : ""}`, notify: announce });
  }

  /**
   * 「使用能力」確認視窗的骰式那一段（規劃 21.18 的精簡寫法，不列代入來源）：{ ok, text }。
   * 擲得了是「擲 1d8+3」；擲不了時寫出原因（次數仍會扣）：「沒有法術命中加值，不會擲骰」「骰數是 −1（力量），不會擲骰」
   * 「擲骰功能已關閉，請手動擲 1d8+3」「骰子太多，請手動擲」。沒有骰式時 null。
   */
  function describeActionDice(option) {
    const context = contextForOption(option);
    const parsed = parseDiceTemplate(String(option?.dice || "").trim(), context, Boolean(option?.resourceMaxCost));
    if (!parsed.ok) return null;
    const resolved = resolveActionDice(parsed.terms, context, option);
    if (resolved.ok) {
      if (!diceRollerEnabled()) return { ok: false, text: `擲骰功能已關閉，請手動擲 ${resolved.expression}` };
      if (!globalScope.DiceRoller?.canRollExpression?.(resolved.expression)) return { ok: false, text: "骰子太多，請手動擲" };
      return { ok: true, text: `擲 ${resolved.expression}` };
    }
    if (resolved.reason === "missing") return { ok: false, text: `沒有${nameWord(resolved.name, context)}，不會擲骰` };
    if (resolved.reason === "noDice") return { ok: false, text: `${resolved.skipped.map(skippedCountText).join("、")}，不會擲骰` };
    if (resolved.reason === "formula") return { ok: false, text: `${resolved.error}，不會擲骰` };
    return { ok: false, text: "骰子太多，請手動擲" };
  }

  /**
   * 跑團說明區的自訂專長按鈕（action-panel.js 標 userContent 的選項）：說明的 {名稱} 代入目前數值，裡面的骰式照自訂動作可點；
   * 有骰式而且不用消耗時，下面多一個「擲骰：…」按鈕，擲骰關閉時改成文字。
   */
  function renderUserActionDescription(target, option, controls = target) {
    const context = contextForOption(option);
    const values = { ...getUserTextValues(context), ...option.formulaValues };
    const text = substituteUserText(option.userText ?? option.description, values, context);
    if (globalScope.TabletopMode?.appendCustomDiceText) globalScope.TabletopMode.appendCustomDiceText(target, text, option.label);
    else target.textContent = text;
    // 有消耗設定的按鈕由「使用能力」先扣資源再擲（tabletop-actions.js）。
    if (!option.dice || option.resourceKey || option.spellSlotMinLevel || option.resolution?.length) return;
    const parsed = parseDiceTemplate(option.dice, context);
    if (!parsed.ok) return;
    const resolved = resolveDiceTemplate(parsed.terms, values);
    const shownDice = resolved.ok ? resolved.expression : describeDiceText(option.dice, context);
    if (!diceRollerEnabled()) {
      controls.appendChild(element("p", "tabletop-user-dice__text", `骰式：${shownDice}${resolved.note ? `（${resolved.note}）` : ""}`));
      return;
    }
    const button = element("button", "tabletop-user-dice__roll", `擲骰：${shownDice}`);
    button.type = "button";
    button.setAttribute("aria-label", `擲 ${option.label} ${shownDice}${resolved.note ? `（${resolved.note}）` : ""}`);
    button.addEventListener("click", () => rollUserDice(option.dice, option.label, option));
    const area = createTabletopActionArea({ primary: button });
    controls.appendChild(area);
  }

  const element = (tag, className = "", text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function appendEnglishName(container, nameEn) {
    if (!nameEn) return;
    const english = element("small", "user-work-name-en", nameEn);
    english.lang = "en";
    english.dataset.creatureLinks = "off";
    container.append(" ", english);
  }

  // 作品定義與啟用角色分開。對手的法術或生物也能給予角色狀態。
  let workStateCache;
  function workStates() {
    if (workStateCache?.library === session.state) return workStateCache.entries;
    const entries = new Map();
    for (const kind of KINDS) {
      for (const work of session.state[kind] || []) {
        if (!work.workState) continue;
        const workId = itemId(kind, work);
        const id = `ws:${workId}`;
        const name = itemName(kind, work);
        const definition = toToggleStateDefinition(id, work.workState, { kind: "user-work", workId, name }, {}, name);
        definition.startLabel = `開啟「${definition.label}」`;
        definition.endLabel = `關閉「${definition.label}」`;
        definition.hideWhenInactive = true;
        // 自訂效果也能記錄對手造成的影響。給予的內容只有劣勢時，用警告色。
        const grants = Object.keys(work.workState.grants || {});
        if (grants.length && grants.every(key => key === "disadvantage")) definition.tone = "warning";
        entries.set(id, { definition, effects: work.workState.grants || {}, source: { id: workId, kind: "work", label: name } });
      }
    }
    workStateCache = { library: session.state, entries };
    return entries;
  }

  function getWorkStateEffectSources(ids) {
    const entries = workStates();
    return ids.flatMap(id => {
      const entry = entries.get(id);
      return entry ? [{ source: entry.source, effects: entry.effects, state: id, picks: {}, masteries: [] }] : [];
    });
  }

  function getToggleStateLabel(id) {
    if (typeof id === "string" && id.startsWith("ws:")) return workStates().get(id)?.definition.activeLabel || "狀態中";
    if (Object.hasOwn(BUILTIN_TOGGLE_STATES, id)) return BUILTIN_TOGGLE_STATES[id].label;
    const match = RACE_TRAIT_ID_PATTERN.exec(String(id));
    const definition = (getCharacterClasses().findClassFeature(id) || getCharacterClasses().findSubclassFeature(id))?.feature.state || session.state.feats.find(feat => feat.id === id)?.state
      || (match && getCatalogs().raceById(match[1])?.traits.find(trait => trait.n === Number(match[2]))?.state);
    return definition ? `${definition.label}中` : "狀態中";
  }

  function toToggleStateDefinition(id, definition, owner, start, summary) {
    return { id, label: definition.label, activeLabel: `${definition.label}中`, owner, start, endsOn: definition.endsOn || [],
      keepOnLongRest: definition.keepOnLongRest === true, blocksCasting: definition.blocksCasting === true, endsConcentration: definition.blocksCasting === true, summary };
  }

  function getStateDefinitions() {
    const active = [...getCharacterClasses().activeSubclassFeatures(), ...getCharacterClasses().activeUserClassFeatures()].filter(({ feature }) => feature.state);
    const definitions = active.map(({ subclass, record, feature, id, classId, level }) => {
      const work = record || subclass;
      const definition = feature.state;
      const use = definition.start?.use;
      const target = subclassActionTarget(work, feature, use);
      const start = target ? { resource: target.key, resourceLabel: target.label, cost: use.cost || 1 } : {};
      if (use && !target) start.unavailable = "找不到原本指定的資源。";
      const amount = (rule, max, label) => {
        if (Number.isInteger(rule)) return rule;
        const result = globalScope.UserContent.evaluateFormula(rule.formula, work, { 職業等級: level });
        if (result.ok && result.kind === "number" && result.value >= 1 && result.value <= max) return result.value;
        start.unavailable = label + (result.error || "須為 1～" + max + " 的整數。");
        return 0;
      };
      const hp = definition.temporaryHp;
      if (hp) start.temporaryHp = hp.kind === "formula" ? amount(hp, 999, "臨時 HP ") : hp.kind === "fixed" ? hp.value
        : (hp.kind === "classLevel" ? level : globalScope.getCharacterTotalLevel?.() || level) * (hp.multiplier || 1);
      const context = { ...subclassNameContext(classId, work.table, level), work };
      const text = fillGrantNames(feature.summary || feature.text, feature.grants, [session.subclassPicks[id] || {}]);
      const summary = textBlocks(substituteUserText(text, getUserTextValues(context), context))
        .filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");
      const state = toToggleStateDefinition(id, definition, { kind: record ? "user-class" : "user-subclass", classId, featureId: id }, start, summary);
      if (definition.shieldDie) {
        state.ward = { maximum: amount(use.maxCost, 20, "護盾骰上限"), sides: definition.shieldDie };
        state.targetLabel = "保護對象";
        state.restart = true;
      }
      return state;
    });
    for (const { race, trait, id } of getCatalogs().activeRaceTraits()) {
      if (!trait.state) continue;
      const definition = trait.state;
      const start = definition.start ? { resource: `${id}-r`, resourceLabel: trait.resource.label || trait.name, cost: 1 } : {};
      const values = getUserTextValues();
      const hp = definition.temporaryHp;
      if (hp) start.temporaryHp = hp.kind === "fixed" ? hp.value : values.等級 * (hp.multiplier || 1);
      const text = substituteUserText(fillGrantNames(trait.summary || trait.text, trait.grants, [session.subclassPicks[id] || {}]), values, { work: race });
      const summary = textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");
      definitions.push(toToggleStateDefinition(id, definition, { kind: "user-race", raceId: race.id, featureId: id }, start, summary));
    }
    const feats = session.state.feats.filter(feat => feat.state);
    const usage = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable);
    for (const feat of feats) {
      const entries = usage.filter(entry => entry.value === feat.id);
      if (!entries.length) continue;
      const picks = entries.map(entry => globalScope.getUserFeatRowChoice?.(entry.row)?.picks || {});
      const definition = feat.state;
      const start = definition.start ? { resource: `${feat.id}-r`, resourceLabel: feat.resource.label || feat.name, cost: 1 } : {};
      const values = getUserTextValues();
      const hp = definition.temporaryHp;
      if (hp) start.temporaryHp = hp.kind === "fixed" ? hp.value : values.等級 * (hp.multiplier || 1);
      const summary = feat.effects.map(effect => effectPlain({
        text: substituteUserText(fillFeatGrants(feat, effect.summary || effect.text, picks), values, { work: feat })
      })).join("\n");
      definitions.push(toToggleStateDefinition(feat.id, definition, { kind: "user-feat", featId: feat.id }, start, summary));
    }
    return [...definitions, ...Array.from(workStates().values(), entry => entry.definition)];
  }

  // 每列獨立判斷。未選、選項失效時，不讓有選項限制的提示退回無條件顯示。
  function matchingHints(value, panel, matchesMode) {
    const active = id => globalScope.TabletopMode?.isStateActive?.(id);
    return tabletopHints(value).filter(hint => hint.panels.includes(panel)
      && (!hint.while || active(hint.while)) && (!hint.unless || !active(hint.unless))
      && (!hint.modeCondition || matchesMode?.(hint)));
  }

  function plainHintEntries(value, panel, { context, matchesMode, grants, picks, values } = {}) {
    const hints = matchingHints(value, panel, matchesMode);
    if (!hints.length) return [];
    const current = values || getUserTextValues(context);
    return hints.map(hint => {
      const template = hint.text || value.summary || value.text || "";
      const text = substituteUserText(grants ? fillGrantNames(template, grants, picks) : template, current, context);
      const detail = textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("");
      return { label: value.name, detail, ...(hint.group ? { group: hint.group } : {}) };
    });
  }

  function getUserFeatHintEntries(panel) {
    if (typeof document === "undefined") return [];
    // 自訂魔能祈喚的跑團提示（4d）接在自訂專長後面，自訂物品（6a）再接在後面。
    return [...featHintEntries(panel), ...getOptions().getClassOptionHintEntries(panel), ...getCatalogs().getUserItemHintEntries(panel)];
  }
  // 同一專長重複取得時，每筆提示最多顯示一次。條件只看可用的專長格。
  function featHintEntries(panel) {
    if (!session.state.feats.some(feat => feat.effects.some(effect => tabletopHints(effect).length))) return [];
    const byId = new Map(session.state.feats.map(feat => [feat.id, feat]));
    const picksByFeat = new Map();
    (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable && byId.has(entry.value)).forEach(entry => {
      const picked = globalScope.getUserFeatRowChoice?.(entry.row) || { picks: {} };
      picksByFeat.set(entry.value, [...(picksByFeat.get(entry.value) || []), picked.picks || {}]);
    });
    const values = getUserTextValues();
    return [...picksByFeat.entries()].flatMap(([featId, picksList]) => {
      const feat = byId.get(featId);
      return feat.effects.flatMap(effect => plainHintEntries(effect, panel, {
        values, context: { work: feat }, grants: feat.grants, picks: picksList,
        matchesMode: hint => picksList.some(picks => hint.modeCondition.options.includes(selectedFeatOption(feat, picks)?.n))
      }));
    });
  }

  function spellResourceChoices(localResources = []) {
    const choices = new Map();
    for (const target of localResources) choices.set(target.value.replace(/^c:/u, ""), { text: target.text, label: target.label || target.text, unit: target.points ? "點" : "次" });
    const put = (key, owner, label, points) => choices.set(key, { text: owner && owner !== label ? `${owner}・${label}` : label,
      label, unit: points ? "點" : "次" });
    const add = (record, owner) => {
      const resource = record?.resource;
      if (resource?.key && resource.kind !== "inspiration") put(resource.key, owner, resource.label || record.name || owner, resource.kind === "points");
    };
    for (const rules of Object.values(getCharacterClasses().classStores().rules || {})) {
      rules.features.forEach(feature => add(feature, rules.name));
      rules.subclasses.forEach(subclass => subclass.features.forEach(feature => add(feature, subclass.name)));
    }
    for (const race of Object.values(globalScope.getAllRaceRules?.() || {})) race.traits.forEach(trait => add(trait, race.name));
    for (const [id, feat] of Object.entries(globalScope.getAllFeatRules?.() || {})) add(feat, globalScope.getFeatName?.(id) || id);
    for (const library of session.state.optionLibraries || []) if (library.resource) put(`${library.id}-r`, library.name, library.resource.label, library.resource.pool);
    for (const resource of globalScope.TabletopMode?.getCustomResources?.() || []) put(`personal:${resource.id}`, "角色自訂", resource.label);
    return choices;
  }

  const missingSpellResource = "找不到原本指定的資源。請確認來源作品是否已匯入，或重新選擇資源。";
  function spellResourceUnavailableMessage(key) {
    const label = spellResourceChoices().get(key)?.label;
    return label ? `角色目前沒有「${label}」，無法用這個方式施放。請確認是否已取得對應能力。` : missingSpellResource;
  }

  function spellPaymentText(row, holder, owner) {
    const key = row.resourceKey;
    // 專長說明在職業、種族掛上前就會產生，跨作品引用直接查本次載入的作品。
    const source = key.startsWith("user-") && key.endsWith("-r") ? key.slice(0, -2) : "";
    const local = key === "self" ? (owner?.options ? owner : holder)
      : key.startsWith("f:") ? owner?.features?.find(item => item.n === Number(key.slice(2)))
      : key.startsWith("t:") ? owner?.traits?.find(item => item.n === Number(key.slice(2)))
      : source && (getCharacterClasses().findClassFeature(source)?.feature || getCharacterClasses().findSubclassFeature(source)?.feature || session.state.feats.find(feat => feat.id === source));
    const target = local?.resource ? { label: local.resource.label || local.name, unit: local.resource.pool ? "點" : "次" }
      : spellResourceChoices().get(key);
    return target ? `每次消耗 ${row.resourceCost} ${target.unit}${target.label}` : "找不到原本指定的資源";
  }

  // ── 給予法術（5b）：玩家選的清單、下拉的組、說明的一行、目前生效的法術（spell-sources.js 讀） ──

  const spellRingLabel = ring => ring === 0 ? "戲法" : `${SPELL_LEVEL_LABELS[ring]}法術`;
  const spellAbilityOf = holder => holder?.spellAbility || { kind: "sheet" };
  // 法術名稱（中文名，說明文字與標籤用）；作品不在內容庫的自創法術、目錄沒有的法術照「找不到」標示。
  const grantedSpellName = spellId => globalScope.SpellCatalog?.getSpell?.(spellId)?.nameZh
    || (isUserSpellId(spellId) ? "找不到的自創法術" : `找不到的法術「${spellId}」`);

  /** 玩家選那一列可以選的法術（法術目錄，含自創法術、排在同一環最後）：環階、法表、學派、儀式都要符合。 */
  function spellPickCandidates(pick) {
    const catalog = globalScope.SpellCatalog;
    if (!catalog || !pick) return [];
    return catalog.getAllSpells().filter(spell => spell.level === pick.ring
      && (!pick.classes || catalog.getClassIds(spell.spellId).some(id => pick.classes.includes(id)))
      && (!pick.schools || pick.schools.includes(catalog.getSchool(spell.spellId)))
      && (!pick.ritual || catalog.isRitual(spell)));
  }

  // 篩選的文字：「德魯伊、法師法表；惑控、預言；儀式」。
  function spellPickFilterText(pick) {
    const schoolLabels = Object.fromEntries(Object.entries(SPELL_SCHOOL_IDS).map(([label, id]) => [id, label]));
    return [pick.classes ? `${pick.classes.map(id => SPELL_CLASS_LABELS[id]).join("、")}法術清單` : "",
      pick.schools ? pick.schools.map(id => schoolLabels[id]).join("、") : "", pick.ritual ? "儀式" : ""].filter(Boolean).join("；");
  }

  /**
   * 說明裡的一行（專長方框、職業頁、種族頁）：「迷蹤步（每長休免費 1 次，也能用法術位）；一環法術 1 個（德魯伊、法師法表；惑控）。施法屬性：智力、感知、魅力選一」。
   * 取得等級較高的列寫「5 級起」；戲法不寫施放方式；施法屬性是角色卡的時不寫。沒有法術時回傳空字串。
   */
  function grantedSpellsText(holder, owner) {
    const spells = holder?.spells || [];
    if (!spells.length) return "";
    const rows = spells.map(row => {
      const cantrip = row.pick ? row.pick.ring === 0 : globalScope.SpellCatalog?.getSpell?.(row.spell)?.level === 0;
      let use = row.use === "resource" ? spellPaymentText(row, holder, owner) : cantrip ? "" : GRANTED_SPELL_USE_SHORT[row.use] || "";
      if (row.allowSlots === false) use = use.replace("，也能用法術位", "");
      if (row.allowSlots === true && !cantrip && !grantUsesSlotsByDefault(row.use)) use += "，或改用法術位";
      const notes = [row.level ? `${row.level} 級起` : "", row.pick ? spellPickFilterText(row.pick) : "", use].filter(Boolean);
      const name = row.pick ? `${spellRingLabel(row.pick.ring)} 1 個` : grantedSpellName(row.spell);
      return notes.length ? `${name}（${notes.join("；")}）` : name;
    }).join("；");
    const ability = spellAbilityOf(holder);
    const abilityText = ability.kind === "fixed" ? ABILITY_LABELS[ability.ability]
      : ability.kind === "choose" ? `${ability.from.map(id => ABILITY_LABELS[id]).join("、")}選一` : "";
    return abilityText ? `${rows}。施法屬性：${abilityText}` : rows;
  }

  // 法術用不用得到施法屬性的數字（豁免 DC、法術攻擊、加施法調整值）：內建法術看法術目錄（SpellCatalog.usesCastingNumbers），
  // 自創法術只追蹤敘述、結算和連結生物實際用到的數值，略過尚未引用的共用公式。
  const usesCastingNumber = name => name === "法術DC" || name === "法術命中" || name === "法術攻擊";
  function spellUsesCastingNumbers(spellId) {
    if (isUserSpellId(spellId)) {
      const spell = session.state.spells.find(spell => spell.spellId === spellId);
      if (!spell) return false;
      const work = { formulas: spell.formulas };
      const needsAbility = text => Boolean(text && UserFormulas.dependencies(text, { work }).some(usesCastingNumber));
      return needsAbility(spell.description)
        || Boolean(globalScope.BestiaryCatalog?.linkedCastNames?.(spell.description).some(usesCastingNumber))
        || Boolean(spell.resolution?.some(({ check, effect }) =>
          check?.attack === "spell" || check?.ability === "spellcasting" || check?.dc?.source === "spell" || effect?.add?.source === "spellcasting"
          || needsAbility(check?.dcFormula) || needsAbility(effect?.amountFormula)));
    }
    return globalScope.SpellCatalog?.usesCastingNumbers?.(spellId) === true;
  }

  /**
   * 這一處要不要問施法屬性（21.27 補充）：給的法術（指定的，加上玩家已經選、還在清單上的）至少有一個用得到數字時才要。
   * 不要時施法屬性的下拉不出現、不提醒、跑團不另算數字；已經存的值照留。
   */
  function holderNeedsCastingAbility(holder, picks, level) {
    return (holder?.spells || []).some(row => {
      if (level !== undefined && (row.level || 0) > level) return false;
      const spellId = row.spell || resolveGrantedRow(row, picks);
      return Boolean(spellId) && spellUsesCastingNumbers(spellId);
    });
  }

  /**
   * 一處的玩家選下拉（專長列、職業頁、種族頁共用）：[{ key, label, count: 1, options, minLevel?, hidden? }]，施法屬性在前，接著每一列玩家選的法術。
   * 標籤：「施法屬性」（只有一列、而且是指定的法術時「施法屬性（動物交談）」）、「一環法術」（同環有兩列時加序號；取得等級較高時接「（5 級起）」）。
   * picks 是那一處目前選的值：給的法術都用不到數字時，施法屬性那一組標 hidden（專長列留著下拉、只是不顯示，值照存；其他地方直接略過）。
   */
  function spellPickGroups(holder, picks = {}, level) {
    const spells = holder?.spells || [];
    if (!spells.length) return [];
    const groups = [];
    const ability = spellAbilityOf(holder);
    if (ability.kind === "choose") {
      const only = spells.length === 1 && spells[0].spell ? grantedSpellName(spells[0].spell) : "";
      groups.push({ key: SPELL_ABILITY_PICK_KEY, label: only ? `施法屬性（${only}）` : "施法屬性", count: 1,
        options: ability.from.map(id => ({ value: id, label: ABILITY_LABELS[id] })), ...(holderNeedsCastingAbility(holder, picks, level) ? {} : { hidden: true }) });
    }
    const rows = spells.filter(row => row.pick);
    const labels = rows.map(row => spellRingLabel(row.pick.ring));
    rows.forEach((row, index) => {
      const sameRing = labels.filter(label => label === labels[index]).length > 1;
      const number = sameRing ? ` ${labels.slice(0, index + 1).filter(label => label === labels[index]).length}` : "";
      groups.push({ key: `spell${row.n}`, label: `${labels[index]}${number}${row.level ? `（${row.level} 級起）` : ""}`, count: 1, minLevel: row.level || 0,
        // 下拉選項照其他法術選單的寫法（「人型魅惑術 Charm Person」，自創法術只寫名稱）。
        options: spellPickCandidates(row.pick).map(spell => ({ value: spell.spellId, label: globalScope.SpellCatalog.getDisplayName(spell.spellId) || spell.nameZh })) });
    });
    return groups;
  }

  // 專長的給予法術：自訂專長是作品本身，內容檔專長是 featRules 的 spells／spellAbility（建置照同一個形狀）。沒有時 null。
  function featSpellHolder(featId) {
    const feat = session.state.feats.find(item => item.id === featId);
    if (feat) return feat.spells?.length ? feat : null;
    const rules = globalScope.getFeatRules?.(featId);
    return rules && rules.source !== "user" && rules.spells?.length ? { id: featId, name: globalScope.getFeatName?.(featId) || featId, spells: rules.spells, ...(rules.spellAbility ? { spellAbility: rules.spellAbility } : {}) } : null;
  }

  /** 專長列下面給予法術的玩家選下拉（feat-ui.js 的 syncUserFeatControls、缺項提醒讀；picks 是那一格選的值）；沒有時是空陣列。 */
  function getFeatSpellPickGroups(featId, picks = {}) {
    const holder = featSpellHolder(featId);
    const active = featSpellsForChoice(holder, picks);
    const groups = spellPickGroups(holder, picks);
    if (active === holder) return groups;
    // 保留其他選項已選的法術，切回時可直接沿用。
    const visible = new Set(spellPickGroups(active, picks).filter(group => !group.hidden).map(group => group.key));
    return groups.map(group => ({ ...group, hidden: !visible.has(group.key) }));
  }

  // 一列的法術：指定的（目錄找不到時不給）或玩家選的（還在清單上才給）。picks 是那一處選的值（{ spell<n>: [ID], spellAbility: [屬性] }）。
  const selectedGrantedSpellId = (row, picks) => row.spell || picks?.[`spell${row.n}`]?.[0] || "";
  function resolveGrantedRow(row, picks) {
    if (row.spell) return globalScope.SpellCatalog?.getSpell?.(row.spell) ? row.spell : "";
    const value = selectedGrantedSpellId(row, picks);
    return value && spellPickCandidates(row.pick).some(spell => spell.spellId === value) ? value : "";
  }

  // 施法屬性：固定的、玩家選的（還沒選或不在清單時是空字串＝用角色卡的施法屬性）。
  function resolveSpellAbility(holder, picks) {
    const ability = spellAbilityOf(holder);
    if (ability.kind === "fixed") return ability.ability;
    if (ability.kind !== "choose") return "";
    const value = Array.isArray(picks?.[SPELL_ABILITY_PICK_KEY]) ? picks[SPELL_ABILITY_PICK_KEY][0] : "";
    return ability.from.includes(value) ? value : "";
  }

  let grantedSpellCache = null;
  let computingGrantedSpells = false;
  const hasFeatSpellHolders = () => session.state.feats.some(feat => feat.spells?.length)
    || Object.values(globalScope.getAllFeatRules?.() || {}).some(rules => rules?.source !== "user" && rules?.spells?.length);

  /**
   * 目前生效的給予法術：{ entries: [{ key, spellId, use, ability（空字串＝角色卡的施法屬性）, kind: feat|subclass|race, name, owner?, classId? }], sources }。
   * sources 是有給予法術、而且已取得的地方數（玩家還沒選法術也算，給「有施法來源」判斷）。
   * 專長算選了而且可用的每一格（同一個專長第 2 格起來源識別碼接 @2、@3）；子職能力跟著職業等級、種族特質跟著角色等級，列的 level 另外擋。
   * getFeatUsageEntries 判斷專長資格時會讀「有施法來源」而繞回這裡：計算中重入時回傳空的。
   */
  function getActiveGrantedSpellState() {
    if (computingGrantedSpells) return { entries: [], missing: [], sources: 0 };
    if (grantedSpellCache) return grantedSpellCache;
    computingGrantedSpells = true;
    try {
      const entries = [];
      const missing = [];
      let sources = 0;
      const collect = (holder, base, picks, level, suffix, info) => {
        const rows = (holder.spells || []).filter(row => (row.level || 0) <= level);
        if (rows.length) sources += 1;
        // 給的法術都用不到數字時不另算施法屬性（跑團不多寫那一行）。
        const ability = holderNeedsCastingAbility(holder, picks, info.kind === "class" ? level : undefined) ? resolveSpellAbility(holder, picks) : "";
        rows.forEach(row => {
          const spellId = resolveGrantedRow(row, picks);
          const key = `${base}-s${row.n}${suffix}`;
          const resource = row.allowSlots === undefined ? {} : { allowSlots: row.allowSlots };
          if (row.use === "resource") {
            const owner = base.replace(/-[fto][1-9][0-9]*$/u, "");
            resource.resourceKey = row.resourceKey === "self" ? `${info.kind === "option" ? owner : base}-r`
              : /^[ft]:/u.test(row.resourceKey) ? `${owner}-${row.resourceKey.replace(":", "")}-r` : row.resourceKey;
            resource.resourceCost = row.resourceCost;
            resource.allowSlots = Boolean(row.allowSlots);
          }
          if (spellId) {
            entries.push({ key, spellId, use: row.use, ability, ...resource, ...info });
          } else {
            const retained = selectedGrantedSpellId(row, picks);
            if (isUserSpellId(retained) && !globalScope.SpellCatalog?.getSpell?.(retained)) {
              missing.push({ key, spellId: retained, use: row.use, ability, ...info, missing: true });
            }
          }
        });
      };
      if (typeof document !== "undefined" && hasFeatSpellHolders()) {
        const level = Math.max(Number(globalScope.getCharacterTotalLevel?.()) || 0, 1);
        const counts = new Map();
        (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable).forEach(entry => {
          const holder = featSpellHolder(entry.value);
          if (!holder) return;
          const count = (counts.get(holder.id) || 0) + 1;
          counts.set(holder.id, count);
          const picks = globalScope.getUserFeatRowChoice?.(entry.row)?.picks || {};
          collect(featSpellsForChoice(holder, picks), holder.id, picks, level, count > 1 ? `@${count}` : "", { kind: "feat", name: holder.name });
        });
      }
      getCharacterClasses().activeSubclassFeatures().filter(({ feature }) => feature.spells?.length).forEach(({ subclass, feature, id, level, classId }) => {
        collect(feature, id, session.subclassPicks[id], level, "", { kind: "subclass", name: feature.name, owner: subclass.name, classId });
      });
      getCharacterClasses().classChoiceSources(getCharacterClasses().activeUserClassFeatures()).filter(({ feature }) => feature.spells?.length).forEach(({ record, feature, id, level, classId }) => {
        collect(feature, id, session.subclassPicks[id], level, "", { kind: "class", name: feature.name, owner: record.name, classId });
      });
      const raceLevel = typeof document === "undefined" ? 0 : getCatalogs().characterLevelForRace();
      getCatalogs().activeRaceTraits().filter(({ trait }) => trait.spells?.length).forEach(({ race, trait, id }) => {
        collect(trait, id, session.subclassPicks[id], raceLevel, "", { kind: "race", name: trait.name, owner: race.name });
      });
      // 選項庫（21.37）：生效的每一次；玩家選的法術每一次各自給，指定的法術只在第一次給（重複選不重複給）。
      getOptions().effectiveLibraryOptions().filter(({ option }) => option.spells?.length).forEach(({ library, option, entries, level, classId }) => {
        entries.forEach((entry, index) => {
          const holder = index === 0 ? option : { ...option, spells: option.spells.filter(row => row.pick) };
          collect(holder, getOptions().libraryOptionId(library, option), session.subclassPicks[entry.pickId], level, entry.k > 1 ? `@${entry.k}` : "",
            { kind: "option", name: option.name, owner: library.name, ...(classId ? { classId } : {}) });
        });
      });
      grantedSpellCache = { entries, missing, sources };
      Promise.resolve().then(() => { grantedSpellCache = null; });
      return grantedSpellCache;
    } finally {
      computingGrantedSpells = false;
    }
  }
  function getActiveGrantedSpells({ includeMissing = false } = {}) {
    const { entries, missing } = getActiveGrantedSpellState();
    return copyState(includeMissing ? entries.concat(missing) : entries);
  }
  /** 有沒有已取得的給予法術來源（character-rules.js 的「有施法來源」判斷讀；玩家還沒選法術也算）。 */
  const hasActiveGrantedSpellSource = () => getActiveGrantedSpellState().sources > 0;

  /**
   * 子職能力、種族特質給予法術的缺項：施法屬性、法術還沒選或已不在清單（列的取得等級還沒到不提醒）。level 是那一處的等級（職業或角色等級）。
   */
  function spellPickIssues(id, holder, lead, level, abilityLevel) {
    const picks = session.subclassPicks[id] || {};
    return spellPickGroups(holder, picks, abilityLevel).filter(group => !group.hidden && (group.minLevel || 0) <= level).flatMap(group => {
      const value = Array.isArray(picks[group.key]) ? picks[group.key][0] || "" : "";
      const selector = `#${CSS.escape(`${id}-pick-${group.key}-1`)}`;
      if (!value) return [{ tab: "basic", selector, focusSelector: selector, message: `${lead}${group.label}尚未選擇。` }];
      if (!group.options.some(option => option.value === value)) return [{ tab: "basic", selector, focusSelector: selector, message: `${lead}選的${group.label}已不在清單，請重選。` }];
      return [];
    });
  }

  return Object.freeze({
    textBlocks, appendInline, plainInline, effectPlain, MISSING_FEAT_REFERENCE, grantItemText, abilityMaxForType,
    grantsText, formatStateGrantSummary, toFeatRules, toFeatText, invalidateGrants, getActiveFeatEffectSources,
    summarizeGrants, renderFeatDescription, fillFeatGrantText, pickSlotLimit, isValidPickState,
    normalizeTickedSaves, abilityModifier, getUserTextValues, nameWord, rollUserDice, describeActionDice,
    renderUserActionDescription, element, appendEnglishName, getWorkStateEffectSources, getToggleStateLabel,
    getStateDefinitions, matchingHints, plainHintEntries, getUserFeatHintEntries, spellResourceChoices, missingSpellResource,
    spellResourceUnavailableMessage, spellPaymentText, grantedSpellName, spellPickCandidates, grantedSpellsText,
    spellPickGroups, getFeatSpellPickGroups, resolveGrantedRow, getActiveGrantedSpells, spellUsesCastingNumbers,
    hasActiveGrantedSpellSource, spellPickIssues
  });
};
