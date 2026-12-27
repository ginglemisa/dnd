(function attachActionPanel(globalScope) {
  "use strict";

  const actions = globalScope.ReferenceData.actions;
  const { options: STATIC_OPTIONS, meta: MODE_META } = actions;

  const FEATURE_SOURCE_LABELS = Object.freeze({
    class: "職業",
    race: "種族",
    feat: "專長",
    invocation: "魔能祈喚",
    metamagic: "超魔法"
  });

  // 職業動作：職業內容檔各能力（含子職能力、子能力、選項與附錄小節）的 actions（class-content.generated.js 的 classRules）。
  // key／legacyKeys 是跑團偏好記住的按鈕識別（class-id-baseline.json 把關）。出現條件只看等級、勾選的選項與魔能祈喚；
  // 說明段落依段落 ID 讀 classTabletopText，不解析職業頁標題或內文。附錄小節的 source: invocation 按鈕是魔能祈喚本身。
  const classActionRuleCache = new Map();

  function getClassActionLabel(label, fallback, className) {
    if (typeof label === "string") return label;
    if (!label?.byLevel) return fallback;
    return () => {
      let text = fallback;
      for (const [from, entry] of Object.entries(label.byLevel)) if (getClassRuleLevel(className) >= Number(from)) text = entry;
      return text;
    };
  }

  // 職業進程依目前的職業等級取骰式，屬性調整值交給共用結算在使用時代入。
  function getClassActionResolution(className, { progression, count, countAbility, ability, fixedFromAbility, addClassLevel, minimum, save, spellAttack, ...effect }, label) {
    const context = getClassValueContext(className);
    const spellDc = save?.dcAbility === "spellcasting";
    const dcAbility = spellDc ? null : save?.dcAbility;
    for (const id of [ability, dcAbility, countAbility, fixedFromAbility?.ability].filter(Boolean)) {
      const score = context.abilityScores[id];
      if (!/^[+-]?\d+$/u.test(score) || !Number.isSafeInteger(Number(score))) return null;
    }
    const dc = spellDc ? context.getSpellSaveDc() : { source: "ability", ability: dcAbility };
    const formula = progression ? globalScope.getClassValueText?.(className, progression, context)?.replace(/^d(?=\d+$)/u, "1d")
      : effect.formula?.byLevel ? getClassActionLabel(effect.formula, "", className)() : effect.formula;
    if (countAbility) count = Math.max(1, globalScope.calculateAbilityModifier(context.abilityScores[countAbility]));
    if (count && !/^1d\d+$/u.test(formula)) return null;
    let bonus;
    if (spellAttack) {
      bonus = globalScope.TabletopSpells?.getResolutionCastNumbers?.({ spellClass: className, spellSource: "class" })?.attackBonus
        ?? globalScope.getSpellCastingBreakdown?.(ability, { classId: className, sources: globalScope.TabletopMode?.getEffectSources?.() })?.attack.total;
      if (!Number.isInteger(bonus)) return null;
    }
    return globalScope.TabletopResolution?.normalizeClassAction([{
      label: label.replace(/^等級\s*\d+\s*[：:]\s*/u, ""),
      ...(spellAttack ? { check: { kind: "attack", attack: "spell", mode: spellAttack, bonus } } : {}),
      ...(save ? {
        check: { kind: "target-save", abilities: [save.ability], dc },
        onSuccess: save.onSuccess
      } : {}),
      effect: { ...effect, ...(fixedFromAbility
        ? { fixed: Math.max(0, globalScope.calculateAbilityModifier(context.abilityScores[fixedFromAbility.ability]) * fixedFromAbility.multiplier) }
        : { formula: count ? count + formula.slice(1) : formula }),
        ...(minimum ? { min: minimum } : {}),
        ...(addClassLevel ? { add: { source: addClassLevel === "half" ? "half-class-level" : "class-level", classId: className } }
          : ability ? { add: { source: "ability", ability } } : {}) }
    }]);
  }

  // 按鈕清單依「職業＋目前子職」建立並快取：子職能力與 append 的段落都只算目前子職的。
  function getClassActionRules(className, subclassId = globalScope.getSelectedSubclassId?.(className) || "") {
    const rules = globalScope.getClassRules?.(className);
    if (!rules) return [];
    const revision = globalScope.getClassContentRevision?.() ?? 0;
    const cached = classActionRuleCache.get(className);
    if (cached?.rules === rules && cached.subclassId === subclassId && cached.revision === revision) return cached.list;
    const features = globalScope.getClassFeatureRules(className, subclassId);
    // append 只接目前職業與目前子職有的能力：其他子職的能力（例如換成私人子職時的妙手「神出鬼沒」）不接。
    const featureLevels = new Map(features.map(feature => [feature.id, feature.level]));
    const subclassNames = new Map(rules.subclasses.map(subclass => [subclass.id, subclass.shortName]));
    const list = [];
    const add = (action, { name, level, subclass, descriptionId, extra = {}, plainLabel = false }) => {
      const suffix = subclass ? `（${subclassNames.get(subclass)}子職）` : "";
      const { damageTypes, optionalFromLevel, ...effect } = action.effect || {};
      list.push(Object.freeze({
        mode: action.mode,
        level: action.level ?? level,
        key: action.key,
        label: getClassActionLabel(action.label, plainLabel ? name : `等級 ${level}：${name}${suffix}`, className),
        descriptionIds: Object.freeze([descriptionId, ...(action.append || []).filter(id => featureLevels.has(id))
          .map(id => Object.freeze({ id, level: featureLevels.get(id) }))]),
        source: action.source === "invocation" ? "invocation" : "class",
        ...(action.legacyKeys ? { legacyKeys: Object.freeze([...action.legacyKeys]) } : {}),
        ...(action.resource ? { resourceKey: action.resource } : {}),
        ...(action.endConditions ? { endConditions: action.endConditions } : {}),
        ...(action.requiresCapacity ? { requiresCapacity: true } : {}),
        ...(action.checkBonusOnly && !action.userFeature ? { checkBonusOnly: true } : {}),
        ...(action.effect && !action.userFeature ? {
          classEffect: true,
          optionalFromLevel,
          ...(action.spendOnSuccess ? { spendOnSuccess: true } : {}),
          ...(action.presentation ? { presentation: Object.freeze({ ...action.presentation }) } : {}),
          ...(damageTypes ? { damageTypes: Object.freeze([...damageTypes]) } : {}),
          ...(action.freeRoll ? { freeRoll: action.freeRoll } : {}),
          ...(Array.isArray(effect.ability) ? { getAbilityChoices: () => {
            const { abilityScores } = getClassValueContext(className);
            return effect.ability.filter(id => /^[+-]?\d+$/u.test(abilityScores[id]))
              .map(id => ({ id, modifier: globalScope.calculateAbilityModifier(abilityScores[id]) }));
          } } : {}),
          resolveSteps: (label, choices) => choices && !choices.length ? null
            : getClassActionResolution(className, choices ? { ...effect, ability: choices[0].id } : effect, label),
          ...(action.extraResource ? { extraResource: Object.freeze({ ...action.extraResource }) } : {})
        } : {}),
        ...(action.spellSlotMinLevel ? { spellSlotMinLevel: action.spellSlotMinLevel } : {}),
        // 自訂子職的按鈕（user-content.js 掛上）：扣的資源名稱與點數、骰式，跑團用那個子職的名稱填數字（userFeature）。
        ...(action.resourceLabel ? { resourceLabel: action.resourceLabel } : {}),
        ...(action.cost || action.resourceCost ? { resourceCost: action.cost || action.resourceCost } : {}),
        ...(action.state === "start" ? { stateId: descriptionId } : {}),
        ...(action.healingDie ? { healingDie: action.healingDie } : {}),
        ...(action.restoreWith ? { restoreWith: action.restoreWith, restoreCost: action.restoreCost } : {}),
        ...(action.restoreWithSlot ? { restoreWithSlot: action.restoreWithSlot } : {}),
        ...(action.restoreSlotBank ? { restoreSlotBank: action.restoreSlotBank } : {}),
        ...(action.restorePactSlots ? { getPactSlotLimit: () =>
          globalScope.evaluateClassValue(className, action.restorePactSlots, getClassValueContext(className)) } : {}),
        ...(action.adjustRoll ? { adjustRoll: action.adjustRoll } : {}),
        ...(action.areaRestoration ? { areaRestoration: action.areaRestoration } : {}),
        ...(action.escapeCost ? { escapeCost: action.escapeCost } : {}),
        ...(action.whileChoice ? { whileChoice: action.whileChoice } : {}),
        ...(action.while ? { while: action.while } : {}),
        ...(action.dice ? { dice: action.dice } : {}),
        ...(action.resolution ? { resolution: action.resolution } : {}),
        ...(action.userFeature ? { userFeature: action.userFeature } : {}),
        ...(action.upgrades ? { upgrades: action.upgrades, userText: action.userText } : {}),
        ...(action.druidOperation ? { druidOperation: action.druidOperation } : {}),
        ...(action.invocation ? { invocation: action.invocation } : {}),
        ...(action.requiresInvocation ? { requiresInvocation: action.requiresInvocation } : {}),
        ...(action.tabletopHidden ? { tabletopHidden: true } : {}),
        ...(action.tabletopAlso ? { tabletopAlso: action.tabletopAlso } : {}),
        ...extra
      }));
    };
    for (const feature of features) {
      const context = { level: feature.level, subclass: feature.subclass };
      // 只顯示勾選中的選項（selectedOptionOnly，例如狩獵目標）：記下選項勾選框與說明段落。
      const optionBlocks = (feature.options || []).map(option => ({
        inputId: option.id,
        blockId: `${className}-${option.id.slice(feature.id.length + 1)}`
      }));
      (feature.actions || []).forEach(action => add(action, {
        ...context,
        name: feature.name,
        descriptionId: feature.id,
        extra: feature.cancelRollMode ? { cancelRollMode: true } : action.selectedOptionOnly ? { selectedOptionOnly: Object.freeze({ name: feature.name, options: Object.freeze(optionBlocks) }) } : {}
      }));
      (feature.parts || []).forEach(part => (part.actions || []).forEach(action => add(action, { ...context, name: part.name, descriptionId: part.id })));
      (feature.options || []).forEach((option, index) => (option.actions || []).forEach(action => add(action, {
        ...context,
        name: option.name,
        descriptionId: optionBlocks[index].blockId,
        extra: { checkedId: option.id }
      })));
    }
    (rules.appendix || []).forEach(item => (item.parts || []).forEach(part => (part.actions || []).forEach(action => add(action, {
      level: action.level,
      name: part.name,
      descriptionId: part.id,
      plainLabel: true,
      extra: action.source === "invocation" ? { invocation: part.id } : {}
    }))));
    classActionRuleCache.set(className, { rules, subclassId, revision, list });
    return list;
  }

  // 常用管理仍要能辨識換職或降級前留下的捷徑。僅查名稱，不建立可使用的行動。
  function getInactiveActionLabels(keys) {
    const remaining = new Set(keys);
    const labels = new Map();
    function collect(rules) {
      for (const rule of rules) {
        if (!remaining.delete(rule.key)) continue;
        labels.set(rule.key, typeof rule.label === "function" ? rule.label() : rule.label);
      }
    }
    for (const rules of Object.values(globalScope.getAllRaceRules())) collect(rules.actions);
    for (const rules of Object.values(globalScope.getAllFeatRules())) collect(rules.actions);
    for (const option of document.getElementById("class").options) {
      if (!remaining.size) break;
      const rules = globalScope.getClassRules(option.value);
      if (!rules) continue;
      collect(getClassActionRules(option.value));
      for (const subclass of rules.subclasses) {
        if (!remaining.size) break;
        collect(getClassActionRules(option.value, subclass.id));
      }
    }
    return labels;
  }

  // 與角色卡速查第一次選到的「攻擊」一致，尚未建立速查時也沿用相同的通知條件。
  let currentMode = "basic";
  let scheduledRefresh = 0;

  function sourceToPlainText(raw) {
    const holder = document.createElement("div");
    holder.innerHTML = String(raw ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<hr\b[^>]*>/gi, "\n")
      .replace(/<\/(?:div|p|li|tr|h[1-6]|details)>/gi, "$&\n");
    holder.querySelectorAll("table, input, button, select, label, [hidden], .is-hidden").forEach(element => element.remove());
    return (holder.textContent || "")
      .replace(/\u00a0/g, " ")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function stableKeyHash(value) {
    let hash = 2166136261;
    for (const character of String(value)) {
      hash ^= character.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  // 兼職預備（A3）：總等級（專長、種族看這個；沒選職業時照等級欄，等級未填時 1 級），經 character-rules.js。
  function getCharacterLevel() {
    return Number(globalScope.getCharacterTotalLevel?.(null, { withoutClass: true })) || 1;
  }

  // 角色的職業（character-rules.js 的 getCharacterClassEntries()；現在只有一筆）。
  function getClassEntries() {
    return globalScope.getCharacterClassEntries?.() || [];
  }

  // 某個職業的職業等級：角色沒有這個職業時 0，等級未填時 1 級。
  function getClassLevel(className) {
    return Number(globalScope.getCharacterClassLevel?.(className)) || 0;
  }

  // 職業能力（按鈕、說明的等級門檻與數值）看的等級：角色有這個職業時是它的職業等級，否則照總等級（查閱別的職業的段落時，舊行為）。
  function getClassRuleLevel(className) {
    return getClassLevel(className) || getCharacterLevel();
  }

  // 角色卡的熟練加值（含魔法物品，sheet-checks.js 的 getProficiencyBonus）；沒有時依等級。
  function getProficiencyBonus() {
    return globalScope.getProficiencyBonus?.() ?? (globalScope.calculateProficiencyBonus?.(getCharacterLevel()) || 2);
  }

  function getSelectedFeatNames() {
    return new Set(Array.from(document.querySelectorAll("#feats-area select"), select => select.value).filter(Boolean));
  }

  // 專長動作：專長內容檔的 actions（feat-content.generated.js 的 featRules.actions；key 是跑團偏好記住的按鈕識別，
  // feat-id-baseline.json 把關），說明取自 featText.actions（效果的文字或另寫的跑團文字），依專長選單順序。
  function getTabletopFeatRuleEntries(mode) {
    const selectedFeats = getSelectedFeatNames();
    return Object.entries(globalScope.getAllFeatRules?.() || {}).flatMap(([feat, rules]) => {
      if (!selectedFeats.has(feat)) return [];
      return rules.actions.flatMap(action => {
        if (action.mode !== mode || getCharacterLevel() < action.level) return [];
        if (action.modeOptions && !globalScope.getFeatUsageEntries?.().some(entry => entry.value === feat && entry.usable
          && action.modeOptions.includes(globalScope.getUserFeatRowChoice?.(entry.row)?.picks.mode?.[0]))) return [];
        let description = globalScope.getFeatText(feat).actions[action.key];
        if (action.proficiencyValue && globalScope.isCharacterLevelSet?.()) {
          description = description.replace(/熟練加值/gu, String(getProficiencyBonus()));
        }
        // 角色卡上的自訂專長（user-content.js）：說明的 {名稱} 在角色卡換成文字，跑團由 UserContent 代入數值並顯示骰式按鈕。
        // 按鈕名稱與說明的 {豁免}、{抗性}、{優勢} 先換成每一格選的值（可重複取得時合在一起）。
        if (rules.source === "user") {
          const fill = text => globalScope.UserContent?.fillFeatGrantText?.(feat, text) ?? text;
          const current = globalScope.UserContent.resolveActionUpgrades(action, getCharacterLevel(), description);
          description = fill(current.text);
          return [{ key: action.key, label: fill(current.label), source: FEATURE_SOURCE_LABELS.feat, dynamic: true,
            description: globalScope.UserContent?.describeUserText?.(description) ?? description,
            userContent: true, userText: description, dice: current.dice,
            ...(action.resolution ? { resolution: action.resolution } : {}),
            // 使用時扣 1 次：說明區的「使用能力」照職業資源（tabletop-actions.js 的 requestActionResourceUse）。
            ...(action.useResource && rules.resource ? { resourceKey: rules.resource.key } : {}) }];
        }
        if (action.healing) {
          return [{ key: action.key, label: action.label, source: FEATURE_SOURCE_LABELS.feat, description, dynamic: true,
            featHealing: { ...action.healing, featId: feat, poolKey: rules.resource?.key } }];
        }
        // 內容檔專長的按鈕寫了 useResource 時，使用時扣此專長的次數資源 1 次（同自訂專長）。
        const resource = action.useResource && rules.resource ? { resourceKey: rules.resource.key } : {};
        // 內容檔專長的按鈕寫了骰式（actions[].dice）時，說明區照自訂專長多一個「擲骰」按鈕（同一個實作）。
        if (action.dice) {
          return [{ key: action.key, label: action.label, source: FEATURE_SOURCE_LABELS.feat, description, dynamic: true,
            userContent: true, userText: description, dice: action.dice, ...resource }];
        }
        return [{ key: action.key, label: action.label, source: FEATURE_SOURCE_LABELS.feat, description, dynamic: true, ...resource }];
      });
    });
  }

  // 屬性用有效值（含魔法物品，character-rules.js 的 getEffectiveAbilityValue）。
  function readAbilityScore(abilityId) {
    return String((window.getEffectiveAbilityValue?.(abilityId) ?? document.getElementById(abilityId)?.value) || "").trim();
  }

  function getAbilityModifier(abilityId) {
    const rawScore = readAbilityScore(abilityId);
    if (!/^[+-]?\d+$/u.test(rawScore)) return null;
    const score = Number(rawScore);
    return Number.isSafeInteger(score) ? Math.floor((score - 10) / 2) : null;
  }

  function getDragonbornBreathDamageDice(level) {
    if (level >= 17) return "4d10";
    if (level >= 11) return "3d10";
    if (level >= 5) return "2d10";
    return "1d10";
  }

  // option：所選的血統選項（種族內容檔，damage 為吐息的傷害類型文字）。
  function getDragonbornBreathDescription(option) {
    const constitutionModifier = getAbilityModifier("con");
    const saveDc = constitutionModifier === null
      ? "8＋熟練加值＋體質調整值"
      : String(8 + getProficiencyBonus() + constitutionModifier);
    return `在自己的回合執行攻擊動作時，可將其中 1 次攻擊換成吐息。\n選擇 15 呎錐形，或 5 呎寬、30 呎長的直線。\n範圍內的生物各自進行敏捷豁免（DC ${saveDc}）。\n失敗受 ${getDragonbornBreathDamageDice(getCharacterLevel())} 點${option?.damage || ""}傷害，成功則減半。\n使用次數＝熟練加值，長休後恢復。`;
  }

  function getDragonbornBreathResolution(option) {
    if (!option) return [];
    return [{
      check: { kind: "target-save", abilities: ["dex"], dc: { source: "ability", ability: "con" } },
      effect: { kind: "damage", formula: getDragonbornBreathDamageDice(getCharacterLevel()), damageType: option.resistance },
      onSuccess: "half"
    }];
  }

  // 種族動作說明中依角色數值計算的部分（種族內容檔動作的 behavior）；option 為所選的血統選項。
  const RACE_ACTION_BEHAVIORS = Object.freeze({
    "dragonborn-breath": option => getDragonbornBreathDescription(option),
    "goliath-stone-endurance": () => {
      const modifier = getAbilityModifier("con");
      const dice = modifier === null ? "1d12 + 體質調整值" : formatDiceWithModifier("1d12", modifier);
      return `受傷時可用反應扣除 ${dice} 傷害。`;
    }
  });

  // 種族動作：定義（key、模式、等級、資源、血統與職業條件）取自種族內容檔的 raceRules.actions，
  // 說明取自 raceText.actions（特質或血統選項的文字、另寫的跑團文字），tabletopSuffix 空一行接在後面。
  function getRaceActionRules(race) {
    const rules = globalScope.getRaceRules?.(race);
    const text = globalScope.getRaceText?.(race);
    if (!rules || !text) return [];
    return rules.actions.map(action => ({
      id: action.id,
      mode: action.mode,
      level: action.level,
      label: action.label,
      key: action.key,
      ...(action.className ? { className: action.className } : {}),
      ...(action.resource ? { resourceKey: action.resource } : {}),
      ...(action.choiceValue ? { choiceId: rules.choice.id, choiceValue: action.choiceValue } : {}),
      ...(action.proficiencyValue ? { proficiencyValue: true } : {}),
      ...(action.tabletopOnly ? { tabletopOnly: true } : {}),
      ...(action.resolution ? { resolution: action.resolution } : {}),
      ...(action.healingDie ? {
        resolveSteps: () => [{ effect: { kind: "healing", formula: getProficiencyBonus() + action.healingDie, target: "choice" } }]
      } : {}),
      ...(action.behavior === "dragonborn-breath" ? {
        resolveSteps: () => getDragonbornBreathResolution(globalScope.getRaceChoiceOption?.(
          race, document.getElementById(rules.choice?.id)?.value || ""
        ))
      } : {}),
      // 自訂種族的按鈕（user-content.js 掛上）：扣的資源名稱、骰式，跑團照自訂內容顯示（數值填空、骰式可點、「使用能力」先扣再擲）。
      ...(action.userFeature ? { userFeature: action.userFeature, ...(action.dice ? { dice: action.dice } : {}),
        ...(action.resourceLabel ? { resourceLabel: action.resourceLabel } : {}) } : {}),
      ...(action.upgrades ? { upgrades: action.upgrades, userText: action.userText } : {}),
      description: () => {
        const { text: base, suffix } = text.actions[action.key];
        const option = rules.choice ? globalScope.getRaceChoiceOption?.(race, document.getElementById(rules.choice.id)?.value || "") : null;
        const description = action.behavior ? RACE_ACTION_BEHAVIORS[action.behavior](option) : base;
        return description && suffix ? `${description}\n\n${suffix}` : description;
      }
    }));
  }

  // 魔能祈喚本身的按鈕（內容檔附錄小節的 source: invocation 動作）：說明為整段祈喚文字。
  // 自訂魔能祈喚（4d）的按鈕接在內建後面：說明照自訂內容（數值填空、骰式可點），不扣資源。
  function getSelectedInvocationEntries(mode) {
    if (typeof eldritchInvocations === "undefined" || !getClassLevel("warlock")) return [];
    return [...getBuiltinInvocationEntries(mode), ...(globalScope.UserContent?.getClassOptionActionEntries?.(mode, FEATURE_SOURCE_LABELS.invocation) || [])];
  }

  function getBuiltinInvocationEntries(mode) {
    return getClassActionRules("warlock").filter(rule => rule.source === "invocation" && rule.mode === mode).flatMap(rule => {
      if (getClassRuleLevel("warlock") < rule.level || !hasSelectedEldritchInvocation(rule.invocation)) return [];
      if (rule.requiresInvocation && !hasSelectedEldritchInvocation(rule.requiresInvocation)) return [];
      const invocation = eldritchInvocations.find(entry => entry.id === rule.invocation);
      if (!invocation) return [];
      return [{
        key: rule.key,
        featureId: rule.descriptionIds[0],
        label: invocation.name,
        source: FEATURE_SOURCE_LABELS.invocation,
        description: sourceToPlainText(getFeatureChoiceSourceHtml(invocation)),
        dynamic: true
      }];
    });
  }

  function getSelectedMetamagicEntries(mode) {
    if (mode !== "bonus" || getClassLevel("sorcerer") < 2) return [];

    return Array.from(
      document.querySelectorAll("#metamagicOptions input[data-metamagic-name]:checked")
    ).flatMap(input => {
      const option = typeof metamagicOptions === "undefined" ? null : metamagicOptions.find(entry => entry.name === input.dataset.metamagicName);
      if (option?.metamagic !== "quickened") return [];
      const description = sourceToPlainText(getFeatureChoiceSourceHtml(option));
      if (!description) return [];

      const label = input.dataset.metamagicName || "超魔法";
      return [{
        key: `dynamic-${mode}-metamagic-${stableKeyHash(label)}`,
        label,
        source: FEATURE_SOURCE_LABELS.metamagic,
        description,
        dynamic: true
      }];
    });
  }


  function formatSignedModifier(value) {
    const modifier = Number(value);
    if (!Number.isFinite(modifier) || modifier === 0) return "+ 0";
    return modifier > 0 ? `+ ${modifier}` : `- ${Math.abs(modifier)}`;
  }

  function formatDiceWithModifier(dice, modifier) {
    return `${dice} ${formatSignedModifier(modifier)}`;
  }


  // invocationId：魔能祈喚小節的 ID（內容檔動作的 invocation／requiresInvocation）；勾著而且生效（先決條件符合）才算。
  function hasSelectedEldritchInvocation(invocationId) {
    if (!invocationId) return true;
    return globalScope.hasWarlockInvocation?.(invocationId) === true;
  }


  // 職業的跑團說明來自 class-content.generated.js 的 classTabletopText（由 content/ 的職業內容檔建置，段落 ID → HTML）：
  // tabletop 為各段落的跑團動作說明，summaries 為跑團總覽與 tabletop 不同時的版本。網站只處理一種標記：
  // - data-tabletop-value="名稱"：內文是通用文字，跑團改顯示該職業內容檔數值（特性表欄位、values）
  //   依目前等級與屬性值算出的文字（character-rules.js 的 getClassValueText，套用 format）；無值時保留通用文字。
  // 職業說明的數值（內容檔 values）：看這個職業的職業等級；等級未填時另外標記（levelBlank）。
  function getClassValueContext(className) {
    // 跑團的職業豁免 DC 隨獸形與實際穿戴的物品換算，與攻擊列共用有效屬性。
    const form = globalScope.TabletopMode?.getShapeForm?.();
    const effects = form && globalScope.TabletopMode.getMagicEffects();
    const score = id => {
      if (!form) return readAbilityScore(id);
      if (["str", "dex", "con"].includes(id)) {
        return globalScope.calculateEffectiveAbilityScore(form.abilities[id], effects?.abilities?.[id]).value;
      }
      return globalScope.getEffectiveAbilityValue(id, effects);
    };
    const context = {
      level: getClassRuleLevel(className),
      levelBlank: !globalScope.isCharacterLevelSet?.(),
      proficiencyBonus: form ? globalScope.getProficiencyBonus(effects) : getProficiencyBonus(),
      // 只在實際顯示這項數值時讀取施法來源，避免計算一般職業資源時再查詢狀態。
      getSpellSaveDc: () => {
        // 手動法術清單沒有來源欄位，引導神力與大地之援仍使用各自職業的施法屬性。
        const classCasting = ["cleric", "druid", "paladin", "sorcerer"].includes(className);
        const castAbility = classCasting ? globalScope.getCharacterSpellcastingAbility?.(className) : "";
        // 兼職未選施法屬性時，不借用起始職業的施法列。
        if (!classCasting || castAbility || globalScope.getCharacterStartingClassEntry?.()?.classId === className) {
          const cast = globalScope.TabletopSpells?.getResolutionCastNumbers?.({ spellClass: className, spellSource: "class", castAbility });
          if (Number.isInteger(cast?.saveDc)) return cast.saveDc;
        }
        // 施法列尚無 DC，且內容沒有指定留白文字時，沿用職業本身的 DC 公式。
        const value = globalScope.getClassRules?.(className)?.values?.spellSaveDc;
        return value?.formula && value.blank === undefined
          ? globalScope.evaluateClassValue?.(className, "spellSaveDc", context) : null;
      },
      abilityScores: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(id => [id, score(id)]))
    };
    return context;
  }

  // 跑團純文字說明的清單符號（全站共用一個：ActionPanel.LIST_BULLET；user-content.js 的子職說明產生、tabletop-druid.js 讀回排成清單）。
  // 使用者在編輯視窗輸入的「- 」寫法不變，只改顯示。不用「・」（同一張卡片裡是分隔符號）。
  const LIST_BULLET = "• ";

  // 職業描述段落轉為跑團純文字：忽略原始碼縮排，區塊之間空一行，清單項目以清單符號開頭並連續排列。
  const CLASS_DESCRIPTION_SKIPPED = "table, input, button, select, label, [hidden], .is-hidden, script, style";
  const CLASS_DESCRIPTION_BLOCKS = new Set(["P", "DIV", "SECTION", "UL", "OL", "H4", "H5", "H6", "BLOCKQUOTE", "DETAILS", "SUMMARY"]);

  function classDescriptionToPlainText(root) {
    const lines = [];
    let text = "";
    let inListItem = false;
    const flush = () => {
      const line = text.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
      if (line) lines.push({ line: inListItem ? `${LIST_BULLET}${line}` : line, listItem: inListItem });
      text = "";
    };
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.nodeValue.replace(/ /g, " ").replace(/[ \t\r]*\n\s*/g, "");
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(CLASS_DESCRIPTION_SKIPPED)) return;
      if (node.tagName === "BR") {
        text += "\n";
        return;
      }
      const isListItem = node.tagName === "LI";
      const isBlock = isListItem || CLASS_DESCRIPTION_BLOCKS.has(node.tagName);
      const outerListItem = inListItem;
      if (isBlock) flush();
      if (isListItem) inListItem = true;
      node.childNodes.forEach(walk);
      if (isBlock) flush();
      inListItem = outerListItem;
    };
    root.childNodes.forEach(walk);
    flush();
    return lines.map((entry, index) => {
      if (!index) return entry.line;
      return `${entry.listItem && lines[index - 1].listItem ? "\n" : "\n\n"}${entry.line}`;
    }).join("");
  }

  const classTextBlockCache = new Map();

  // 跑團文字（kind 為 "tabletop" 或 "summaries"）的段落包成區塊；沒有時回傳 null。
  function getClassTextBlock(className, kind, id) {
    const map = typeof classTabletopText === "undefined" ? null : classTabletopText[className]?.[kind];
    if (!map || !Object.hasOwn(map, id)) return null;
    const raw = String(map[id]);
    const cacheKey = `${className}:${kind}:${id}`;
    let cached = classTextBlockCache.get(cacheKey);
    if (!cached || cached.raw !== raw) {
      const block = document.createElement("div");
      block.innerHTML = raw;
      cached = { raw, block };
      classTextBlockCache.set(cacheKey, cached);
    }
    return cached.block;
  }

  function getClassTextBlocks(className) {
    const entries = typeof classTabletopText === "undefined" ? {} : classTabletopText[className] || {};
    return ["tabletop", "summaries"].flatMap(kind => Object.keys(entries[kind] || {}).map(id => getClassTextBlock(className, kind, id)));
  }

  function resolveTabletopValue(element, className, context) {
    let value = null;
    try {
      value = globalScope.getClassValueText?.(className, element.dataset.tabletopValue, context) ?? null;
    } catch (error) {
      value = null;
    }
    if (value === null || !String(value).trim()) return;
    // 數值文字裡的換行（例如術士生成法術位一環一行，fromTable 的 join 是換行）換成 <br>，轉純文字時才留得住。
    element.replaceChildren();
    String(value).split("\n").forEach((line, index) => {
      if (index) element.appendChild(document.createElement("br"));
      element.appendChild(document.createTextNode(line));
    });
  }

  function getTabletopBlockText(block, className, { overview = false, values } = {}) {
    // 自訂子職能力的段落（user-content.js 掛上，data-user-text 是原文）：名稱與給予選的值在這時才代入；
    // 有選項清單時接上選的選項（總覽是一句話提醒，按鈕說明列出每個選項）。
    const userText = block.querySelector?.("[data-user-text]");
    if (userText && globalScope.UserContent?.renderUserFeatureTabletopText) {
      return globalScope.UserContent.renderUserFeatureTabletopText(userText.dataset.userFeature, userText.dataset.userText, { overview });
    }
    const copy = block.cloneNode(true);
    const context = getClassValueContext(className);
    copy.querySelectorAll("[data-tabletop-value]").forEach(element => {
      const key = element.dataset.tabletopValue;
      if (values && Object.hasOwn(values, key)) element.textContent = values[key];
      else resolveTabletopValue(element, className, context);
    });
    return classDescriptionToPlainText(copy);
  }

  // descriptionIds 為 "id" 或 ["id", { id, level }]；已達等級的段落依序以空行串接。
  // 任一需要的段落缺少時回傳空字串：按鈕不出現（建置與回歸檢查會回報缺少的段落）。
  function getClassActionDescription(className, descriptionIds, values) {
    const level = getClassRuleLevel(className);
    const parts = [];
    for (const item of [].concat(descriptionIds || [])) {
      const isGated = Boolean(item) && typeof item === "object";
      if (isGated && level < (Number(item.level) || 0)) continue;
      const id = isGated ? item.id : item;
      const block = getClassTextBlock(className, "tabletop", id);
      if (!block) return "";
      const aim = id === "rogue-steady-aim" && globalScope.TabletopInfiltration?.rovingAim();
      parts.push(aim?.description || getTabletopBlockText(block, className, { values }));
    }
    return parts.filter(Boolean).join("\n\n");
  }

  // 跑團總覽是一句話提醒：與動作按鈕同一段落（summaries 有不同版本時改讀 summaries），清單併為一行。
  // 顯示條件與等級門檻由呼叫端決定；段落缺少時回傳空字串。
  function getClassOverviewDescription(className, descriptionId, panel) {
    const aim = descriptionId === "rogue-steady-aim" && globalScope.TabletopInfiltration?.rovingAim();
    if (aim) return aim.description;
    const block = ((panel === "weapons" || panel === "spells") && getClassTextBlock(className, "summaries", `${descriptionId}:attack`))
      || getClassTextBlock(className, "summaries", descriptionId) || getClassTextBlock(className, "tabletop", descriptionId);
    if (!block) return "";
    return getTabletopBlockText(block, className, { overview: true })
      .split("\n")
      .map(line => (line.startsWith(LIST_BULLET) ? line.slice(LIST_BULLET.length) : line).trim())
      .filter(Boolean)
      .join("");
  }

  // 建置時已檢查段落與數值名稱（tools/class-content）；這裡另對網站實際讀到的 classTabletopText 做同樣的檢查（回歸檢查用）。
  function getClassDescriptionIssues() {
    const issues = [];
    const classNames = new Set([
      ...(typeof classTabletopText === "undefined" ? [] : Object.keys(classTabletopText)),
      ...(typeof classRules === "undefined" ? [] : Object.keys(classRules))
    ]);
    classNames.forEach(className => {
      const blocks = typeof classTabletopText === "undefined" ? {} : classTabletopText[className]?.tabletop || {};
      // 動作說明段落、只顯示勾選選項的段落，以及內容檔每個能力與子能力的段落（跑團總覽依 ID 讀取）。
      const ids = [
        ...getClassActionRules(className).flatMap(rule => [
          ...rule.descriptionIds,
          ...(rule.presentation?.details || []),
          ...(rule.selectedOptionOnly?.options || []).map(option => option.blockId)
        ]),
        ...(globalScope.getClassFeatureRules?.(className) || []).flatMap(feature => [feature.id, ...(feature.parts || []).map(part => part.id)])
      ].map(item => (item && typeof item === "object" ? item.id : item));
      new Set(ids).forEach(id => {
        if (!Object.hasOwn(blocks, id)) issues.push(`${className}: 找不到 "${id || ""}" 的跑團說明段落`);
      });
      new Set(getClassTextBlocks(className).flatMap(root => Array.from(root.querySelectorAll("[data-tabletop-value]"), element => element.dataset.tabletopValue))).forEach(key => {
        if (!globalScope.hasClassValue?.(className, key)) issues.push(`${className}: data-tabletop-value="${key}" 不是此職業內容檔的數值`);
      });
    });
    return issues;
  }

  // 一般種族動作看總等級。需要職業能力的動作（例如附贈躲藏）看該職業等級。
  function resolveFeatureRules(rules, mode, source, describe, level) {
    return rules.flatMap(rule => {
      if (rule.mode !== mode || (rule.className ? getClassLevel(rule.className) : level) < rule.level) return [];
      if (rule.choiceId && document.getElementById(rule.choiceId)?.value !== rule.choiceValue) return [];
      if (rule.checkedId && !globalScope.isCharacterClassOptionChecked(rule.checkedId)) return [];
      if (rule.invocation && !hasSelectedEldritchInvocation(rule.invocation)) return [];
      if (rule.requiresInvocation && !hasSelectedEldritchInvocation(rule.requiresInvocation)) return [];
      // 快取只保存定義。先合併作者原文，再一次代入目前角色的數值與已選選項。
      const current = rule.upgrades && level >= rule.upgrades[0].level
        ? globalScope.UserContent.resolveActionUpgrades(rule, level, rule.userText) : null;
      let description = current ? globalScope.UserContent.renderUserFeatureTabletopText(rule.userFeature, current.text)
        : typeof rule.description === "function" ? rule.description() : rule.description || describe(rule);
      if (!description) return [];
      if (rule.proficiencyValue) description = description.replace(/熟練加值/gu, String(getProficiencyBonus()));
      const label = current ? current.label : typeof rule.label === "function" ? rule.label() : rule.label;
      // 追加的擲骰尚未取得時，原能力仍能按原費用使用。
      const resolveSteps = rule.optionalFromLevel > level ? null : rule.resolveSteps;
      const abilityChoices = rule.getAbilityChoices?.();
      const resolvedSteps = resolveSteps?.(label, abilityChoices);
      return [{
        key: rule.key || `dynamic-${mode}-${source}-${rule.id}`,
        label,
        source: FEATURE_SOURCE_LABELS[source],
        description,
        requiredLevel: rule.level,
        ...(rule.legacyKeys ? { legacyKeys: rule.legacyKeys } : {}),
        ...(rule.resourceKey ? { resourceKey: rule.resourceKey } : {}),
        ...(rule.requiresCapacity ? { requiresCapacity: true } : {}),
        ...(rule.checkBonusOnly ? { checkBonusOnly: true } : {}),
        ...(rule.spendOnSuccess ? { spendOnSuccess: true } : {}),
        ...(rule.classEffect && resolveSteps ? { classEffect: true } : {}),
        ...(rule.optionalFromLevel && resolvedSteps?.[0].effect.kind === "damage" ? { optionalDamage: true } : {}),
        ...(rule.freeRoll?.fromLevel <= level ? { freeRoll: rule.freeRoll } : {}),
        ...(abilityChoices ? { abilityChoices } : {}),
        ...(rule.endConditions ? { endConditions: rule.endConditions } : {}),
        ...(rule.damageTypes ? { damageTypes: rule.damageTypes } : {}),
        ...(rule.extraResource ? { extraResource: rule.extraResource } : {}),
        ...(rule.spellSlotMinLevel ? { spellSlotMinLevel: rule.spellSlotMinLevel } : {}),
        ...(rule.resourceCost ? { resourceCost: current?.resourceCost ?? rule.resourceCost } : {}),
        ...(rule.stateId ? { stateId: rule.stateId } : {}),
        ...(rule.healingDie ? { healingDie: rule.healingDie } : {}),
        ...(rule.restoreWith ? { restoreWith: rule.restoreWith, restoreCost: rule.restoreCost } : {}),
        ...(rule.restoreWithSlot ? { restoreWithSlot: rule.restoreWithSlot } : {}),
        ...(rule.restoreSlotBank ? { restoreSlotBank: rule.restoreSlotBank } : {}),
        ...(rule.getPactSlotLimit ? { pactSlotLimit: rule.getPactSlotLimit() } : {}),
        ...(rule.adjustRoll ? { adjustRoll: rule.adjustRoll } : {}),
        ...(rule.areaRestoration ? { areaRestoration: rule.areaRestoration } : {}),
        ...(rule.cancelRollMode ? { cancelRollMode: true } : {}),
        ...(rule.escapeCost ? { escapeCost: rule.escapeCost } : {}),
        ...(rule.whileChoice ? { whileChoice: rule.whileChoice } : {}),
        ...(rule.while ? { while: rule.while, hideWhenIncapacitated: source === "class" && !rule.userFeature } : {}),
        ...(rule.resolution ? { resolution: rule.resolution } : {}),
        ...(resolvedSteps?.length ? { resolution: resolvedSteps } : {}),
        ...(resolveSteps && !resolvedSteps?.length ? {
          resolutionUnavailable: rule.classEffect ? "請確認職業等級與屬性值" : "請先選擇龍族血統"
        } : {}),
        // 自訂子職的按鈕：說明區照自訂專長（數值填空、骰式可點、擲骰；有扣資源時「使用能力」先扣再擲）。
        ...(rule.userFeature ? { userFeature: rule.userFeature, userContent: true, dice: current?.dice ?? rule.dice ?? "",
          ...(rule.resourceLabel ? { resourceLabel: rule.resourceLabel } : {}) } : {}),
        ...(rule.druidOperation ? { druidOperation: rule.druidOperation } : {}),
        ...(typeof rule.descriptionIds?.[0] === "string" ? { featureId: rule.descriptionIds[0] } : {}),
        ...(rule.tabletopOnly ? { tabletopOnly: true } : {}),
        dynamic: true
      }];
    });
  }

  // 每個職業看自己的職業等級。
  function getExplicitClassEntries(mode) {
    return getClassEntries().flatMap(({ classId: className }) =>
      resolveFeatureRules(getClassActionRules(className).filter(rule => rule.source === "class"), mode, "class",
        rule => getClassActionDescription(className, rule.descriptionIds), getClassRuleLevel(className)));
  }

  function getExplicitRaceEntries(mode) {
    if (globalScope.TabletopMode?.getDruidForm?.()) return [];
    const raceName = document.getElementById("race")?.value || "";
    return resolveFeatureRules(getRaceActionRules(raceName), mode, "race", () => "", getCharacterLevel());
  }

  // 兼職（C7）：不同職業給的額外攻擊不疊加（content/srd/rules/multiclass.yaml）。按鈕的能力有 extraAttack（內容檔）時，
  // 每個職業算出它的攻擊次數（那個職業達到等級的 extraAttack 取最大），只留次數最多的那個職業的按鈕（一樣多時留前面的職業）；
  // 只限契約武器的（饑渴魔刃、饕餮魔刃，pactWeapon）次數比任何武器的最多次數還多時才另外留。只有一個來源時什麼都不藏。
  function withoutStackedExtraAttacks(entries) {
    const classEntries = getClassEntries();
    const sources = new Map();
    const owners = new Map();
    entries.forEach(entry => {
      if (!entry.featureId) return;
      // 魔能祈喚的按鈕（來源可能標成職業或魔能祈喚）：契術師附錄小節的 extraAttack。
      const part = (globalScope.getClassRules?.("warlock")?.appendix || []).flatMap(item => item.parts || [])
        .find(item => item.id === entry.featureId && item.extraAttack);
      if (part) {
        const source = sources.get("pact") || { attacks: 0, pact: true };
        source.attacks = Math.max(source.attacks, part.extraAttack.attacks);
        sources.set("pact", source);
        owners.set(entry, "pact");
        return;
      }
      if (entry.source !== FEATURE_SOURCE_LABELS.class) return;
      const owner = classEntries.find(({ classId }) => (globalScope.getClassFeatureRules?.(classId) || [])
        .some(feature => feature.id === entry.featureId && feature.extraAttack));
      if (!owner) return;
      if (!sources.has(owner.classId)) {
        const attacks = Math.max(0, ...(globalScope.getClassFeatureRules?.(owner.classId) || [])
          .filter(feature => feature.extraAttack && feature.level <= owner.level).map(feature => feature.extraAttack.attacks));
        sources.set(owner.classId, { attacks, pact: false });
      }
      owners.set(entry, owner.classId);
    });
    if (sources.size < 2) return entries;
    const anyWeapon = [...sources.entries()].filter(([, source]) => !source.pact);
    const best = anyWeapon.reduce((winner, next) => next[1].attacks > winner[1].attacks ? next : winner, anyWeapon[0] || [null, { attacks: 0 }]);
    const keep = new Set(best[0] ? [best[0]] : []);
    if ((sources.get("pact")?.attacks || 0) > best[1].attacks) keep.add("pact");
    return entries.filter(entry => !owners.has(entry) || keep.has(owners.get(entry)));
  }

  function getDynamicOptions(mode) {
    if (mode !== "action" && mode !== "bonus" && mode !== "reaction" && mode !== "movement") return [];
    const entries = [
      ...getExplicitClassEntries(mode),
      ...getExplicitRaceEntries(mode),
      ...getTabletopFeatRuleEntries(mode),
      ...getSelectedInvocationEntries(mode),
      ...getSelectedMetamagicEntries(mode),
      // 選項庫的選項按鈕（21.37，user-content.js）：重複選只出現一次，扣資源的帶 resourceKey／resourceCost。
      ...(globalScope.UserContent?.getOptionLibraryActionEntries?.(mode) || [])
    ];
    const seen = new Set();
    return withoutStackedExtraAttacks(entries).filter(entry => {
      // 同名同文的結算動作或房規按鈕仍可能有不同的消耗、骰式與啟用條件。
      const fingerprint = entry.userContent || entry.classEffect ? entry.key : `${entry.source}|${entry.label}|${entry.description}`.replace(/\s+/g, " ");
      if (seen.has(fingerprint)) return false;
      seen.add(fingerprint);
      return true;
    });
  }

  let sheetUnarmedCopy = null;
  function createDescriptionCopy(option) {
    const copy = document.createElement("div");
    copy.className = "action-description-copy";
    if (globalScope.RuleReferences) globalScope.RuleReferences.appendText(copy, option.description);
    else copy.textContent = option.description;
    if (option.key === "unarmed") sheetUnarmedCopy = { copy, option };
    return copy;
  }

  function createDescriptionHeading(option) {
    const heading = document.createElement("div");
    heading.className = "action-description-heading";
    const titleGroup = document.createElement("div");
    titleGroup.className = "action-description-title";
    const title = document.createElement("strong");
    title.textContent = option.label;
    titleGroup.appendChild(title);
    if (option.englishLabel) {
      const english = document.createElement("span");
      english.className = "action-description-english";
      english.lang = "en";
      english.textContent = option.englishLabel;
      titleGroup.appendChild(english);
    }
    heading.appendChild(titleGroup);
    if (option.source) {
      const source = document.createElement("span");
      source.className = "action-description-timing";
      source.textContent = option.source;
      heading.appendChild(source);
    }
    return heading;
  }

  // 「徒手」（含攻擊動作底下的那一段）在顯示時才接上目前的數值，按鈕列建好之後屬性或裝備改了也是目前的數值。
  function renderDescription(description, option, details = []) {
    option = withUnarmedStrikeNumbers(option);
    details = details.map(detail => withUnarmedStrikeNumbers(detail));
    if (description.id === "action-description") sheetUnarmedCopy = null;
    const sections = details.map(detail => {
      const section = document.createElement("div");
      section.className = "action-description-section";
      section.dataset.actionDetail = detail.key;
      section.append(createDescriptionHeading(detail), createDescriptionCopy(detail));
      return section;
    });
    description.replaceChildren(createDescriptionHeading(option), createDescriptionCopy(option), ...sections);
  }

function getButtonLabel(option) {
  return String(option.label).replace(/^等級\s*\d+\s*[：:]\s*/u, "");
}

  // 「徒手」的說明接上目前的數值：和攻擊列同一個計算（sheet-attacks.js 的 getUnarmedStrikeSummary，角色卡與跑團共用），武器攻擊自動化關閉時不接。
  // 說明顯示時（renderDescription）再算一次；基底一律用 STATIC_OPTIONS 的原文，重複套用也不會疊加。
  // tabletop：跑團的說明照武器卡（荒野形態用野獸的屬性）。
  function withUnarmedStrikeNumbers(option, { tabletop = false } = {}) {
    if (option?.key !== "unarmed") return option;
    const base = STATIC_OPTIONS.basic.find(item => item.key === "unarmed").description;
    const summary = globalScope.getUnarmedStrikeSummary?.({ tabletop });
    return { ...option, description: summary ? `${base}
目前（${summary.name}）：命中 ${summary.hit}，傷害 ${summary.damage}。` : base };
  }

  function getAvailableStaticOptions(mode) {
    return (STATIC_OPTIONS[mode] || []).map(withUnarmedStrikeNumbers);
  }

function getModeOptions(mode) {
  if (!STATIC_OPTIONS[mode]) return [];
  return [...getAvailableStaticOptions(mode), ...getDynamicOptions(mode)];
}

  function getPublicModeOptions(mode) {
    return Object.freeze(
      getAvailableStaticOptions(mode).map(option => Object.freeze({ ...option }))
    );
  }

  // 角色各職業的職業按鈕裡找這個按鈕：{ rule, className }，沒有時 null。
  function getCurrentClassActionRule(option) {
    if (option.source !== FEATURE_SOURCE_LABELS.class) return null;
    for (const { classId: className } of getClassEntries()) {
      const rule = getClassActionRules(className).find(item => item.key === option.key);
      if (rule) return { rule, className };
    }
    return null;
  }

  // 神聖打擊與動作頁共用選項、等級和骰式。是否在自己的回合已使用，由玩家在命中時確認。
  function getDivineStrike() {
    const level = getClassLevel("cleric");
    if (!level) return null;
    const action = getClassActionRules("cleric").find(rule => rule.checkedId === "cleric-blessed-strikes-divine-strike");
    if (!action?.damageTypes || level < action.level || !globalScope.isCharacterClassOptionChecked(action.checkedId)) return null;
    const step = action.resolveSteps(action.label)?.[0];
    if (!step) return null;
    const actor = globalScope.WorkspaceCharacters?.getActive?.()?.id;
    return {
      name: step.label, rule: { types: action.damageTypes, formula: step.effect.formula },
      summary: getClassOverviewDescription("cleric", action.descriptionIds[0], "weapons"),
      isCurrent: () => actor === globalScope.WorkspaceCharacters?.getActive?.()?.id
        && level === getClassLevel("cleric") && globalScope.isCharacterClassOptionChecked(action.checkedId)
    };
  }

  function getTabletopDescription(option) {
    let description = option.description;
    const current = getCurrentClassActionRule(option);
    // 同一項能力可有多個用途。分頁只呈現當次效果，角色卡與常用仍以原 key 和完整名稱辨認。
    const presentation = current?.rule.presentation;
    if (presentation) {
      if (presentation.details) description = getClassActionDescription(current.className, presentation.details);
      if (presentation.costNote?.byLevel) {
        const costNote = getClassActionLabel(presentation.costNote, "", current.className)();
        return { ...option, description, presentation: Object.freeze({ ...presentation, costNote }) };
      }
      return { ...option, description, presentation };
    }
    if (option.featureId === "cleric-divine-spark") {
      const context = getClassValueContext("cleric");
      const expression = globalScope.getClassValueText("cleric", "divineSparkRoll", context);
      const dc = context.getSpellSaveDc();
      if (!expression || !Number.isInteger(dc)) return { ...option, resolutionUnavailable: "請確認感知與牧師法術豁免 DC" };
      const { dice, constant } = globalScope.evaluateClassValue("cleric", "divineSparkRoll", context);
      const maximum = globalScope.evaluateClassValue("cleric", "divineSparkMax", context);
      const supreme = globalScope.hasClassFeature("cleric", "cleric-supreme-healing", context.level);
      return { ...option, divineSpark: { expression, dc, minimum: Math.max(0, dice[0].count + constant), maximum, supreme } };
    }
    if (option.featureId === "cleric-turn-undead") {
      const dc = getClassValueContext("cleric").getSpellSaveDc();
      return { ...option, turnUndead: { dc: Number.isInteger(dc) ? dc : null } };
    }
    if (option.featureId === "cleric-preserve-life") {
      return { ...option, preserveLife: globalScope.evaluateClassValue("cleric", "preserveLifeTotal", { level: getClassLevel("cleric") }) };
    }
    if (option.featureId === "paladin-lay-on-hands") {
      const level = getClassLevel("paladin");
      const conditions = ["poisoned"];
      if (globalScope.hasClassFeature("paladin", "paladin-restoring-touch", level)) {
        conditions.push("blinded", "charmed", "deafened", "frightened", "paralyzed", "stunned");
      }
      return { ...option, layOnHands: { conditions, conditionCost: globalScope.evaluateClassValue("paladin", "layOnHandsConditionCost", { level }) } };
    }
    if (option.featureId === "rogue-cunning-action" && current) {
      const speed = globalScope.TabletopMode?.getWalkSpeed?.();
      if (Number.isInteger(speed)) {
        description = getClassActionDescription(current.className, current.rule.descriptionIds,
          { dashEffect: speed ? `這回合可多移動 ${speed} 呎` : "目前速度是 0，疾走也不能移動" });
      }
      return { ...option, description };
    }
    // 有些狀態讓疾風連擊免用專注點，其他兩招仍要花點。
    if (option.featureId === "monk-focus" && current && globalScope.TabletopMode?.getEffectSources?.()
      .some(({ state, effects }) => state && effects.freeFlurryOfBlows)) {
      description = getClassActionDescription(current.className, current.rule.descriptionIds, { flurryOfBlowsCost: "無須消耗專注點" });
      return { ...option, description };
    }
    if (option.druidOperation === "shape") {
      const level = getClassLevel("druid");
      const mode = globalScope.TabletopMode;
      const rules = mode?.getDruidContext?.().rules || globalScope.getDruidWildShapeRules(level);
      const hp = mode?.getDruidTemporaryHpGain?.(level);
      const values = {};
      if (hp > level) values.wildShapeTempHp = `等同德魯伊等級 ${hp / level} 倍的臨時生命值（目前 ${hp} 點）`;
      if (!rules.beastSpells && mode?.canCastInDruidForm?.(rules)) values.wildShapeCastingText = "變形期間仍可施法";
      else if (!rules.beastSpells && rules.shapeSpells) values.wildShapeCastingText = "變形期間只能施放「" + rules.shapeSpells.label + "」給予的法術";
      if (current && Object.keys(values).length) description = getClassActionDescription(current.className, current.rule.descriptionIds, values);
      const cr = globalScope.formatCrNumber(globalScope.getDruidWildShapeMaxCr(level).maxCr);
      description = `可選 ${rules.known} 種已知形態，挑戰等級（CR）上限 ${cr}，${rules.flight ? "可選會飛的野獸" : "只能選沒有飛行速度的野獸"}。\n\n${description}`;
    }
    // 兩種施法共用同一個動作與次數，達到高等神聖干預的等級才加上祈願術。
    if (option.featureId === "cleric-divine-intervention") {
      const wish = getClassActionRules("cleric").find(rule =>
        rule.descriptionIds[0] === "cleric-greater-divine-intervention" && rule.level <= getClassLevel("cleric"));
      const blocker = globalScope.TabletopMode?.getCastingBlocker?.();
      return { ...option, wish: Boolean(wish), resolutionUnavailable: blocker?.blocked ? blocker.reason : "" };
    }
    const selectedOnly = current?.rule.selectedOptionOnly;
    if (selectedOnly) {
      // 跑團只顯示目前勾選的選項段落（例如狩獵目標）。
      const className = current.className;
      const choice = selectedOnly.options.find(item => document.getElementById(item.inputId)?.checked);
      const selected = choice && getClassActionDescription(className, choice.blockId);
      description = selected || [`請在職業能力中選擇${selectedOnly.name}。`, ...selectedOnly.options.map(item =>
        getClassActionDescription(className, item.blockId))].filter(Boolean).join("\n");
    }
    return { ...option, description };
  }

  // 跑團分頁：內容檔的 tabletopAlso 讓按鈕另外列在其他分頁（例如吟遊詩人激勵也列在動作）；tabletopHidden 不顯示。
  function getTabletopAlsoOptions(mode) {
    const rules = getClassEntries().flatMap(({ classId }) => getClassActionRules(classId)).filter(rule => rule.tabletopAlso === mode);
    return [...new Set(rules.map(rule => rule.mode))].flatMap(otherMode => getModeOptions(otherMode)
      .filter(option => rules.some(rule => rule.mode === otherMode && rule.key === option.key))
      .map(option => ({ ...option, originalMode: otherMode })));
  }

  // 角色卡動作頁正顯示「徒手」（攻擊動作底下那一段）的說明時重繪（攻擊列重算時由 sheet-attacks.js 的 renderHandAttacks 呼叫），數值跟著屬性與裝備更新。
  function refreshUnarmedDescription() {
    const state = sheetUnarmedCopy;
    if (!state?.copy.isConnected) return;
    const option = withUnarmedStrikeNumbers(state.option);
    if (option.description !== state.option.description) state.copy.replaceWith(createDescriptionCopy(option));
  }

  // 只更新這三種徒手打擊的目標距離。推撞成功時的移動距離與其他動作照舊。
  function withTabletopUnarmedEffects(option) {
    const basic = ["unarmed", "grapple", "shove"].includes(option.key);
    if (!basic && !["monk-martial-arts", "monk-focus"].includes(option.featureId)) return option;
    const strike = globalScope.getUnarmedStrikeEffects?.();
    if (!strike) return option;
    const description = basic ? option.description.replace("5 呎內", strike.reach + " 呎內") : option.description;
    const reminder = ["grapple", "shove"].includes(option.key)
      ? (strike.reachBonus ? `${strike.label}：徒手觸及增加 ${strike.reachBonus} 呎。` : "") : strike.summary;
    return { ...option, description: [description, reminder].filter(Boolean).join("\n\n") };
  }

  function getPublicTabletopModeOptions(mode, { forFavorites = false } = {}) {
    const selected = globalScope.TabletopMode?.getActiveStateChoices?.() || [];
    const bonus = mode === "bonus" ? selected.filter(item => item.enabled && item.choice.bonusAction)
      .map(({ source, choice, state }) => ({ key: "state-" + source.id + "-" + choice.id,
        label: choice.bonusAction, description: choice.detail, while: state })) : [];
    return Object.freeze(
      [...(actions.tabletop[mode] || []), ...getModeOptions(mode), ...getTabletopAlsoOptions(mode), ...bonus]
        .filter(option => {
          // 「獵人學識」已併入獵人印記。只有舊常用清單保留查看說明的捷徑。
          if (getCurrentClassActionRule(option)?.rule.tabletopHidden) return forFavorites && option.featureId === "ranger-hunters-lore";
          if (mode !== "movement") return true;
          if (option.key === "special-speeds" || option.key === "speed-changes") return false;
          return option.key !== "flying"
            || selected.some(item => item.enabled && item.choice.grants?.movement?.fly)
            || globalScope.TabletopMode?.getEffectSources?.().some(({ state, source, effects }) =>
              state && source.builtin && effects.movement?.fly)
            || (!globalScope.TabletopMode?.getDruidForm?.()
              && (globalScope.getRaceRules?.(document.getElementById("race")?.value || "")?.traits || []).some(trait => trait.flight && getCharacterLevel() >= trait.level))
            || Boolean(globalScope.TabletopMode?.getShapeForm?.()?.speeds?.["飛行"] || globalScope.TabletopMode?.getShapeForm?.()?.speeds?.["游泳"])
            || (getClassLevel("wizard") > 0 && globalScope.TabletopSpells?.isSpellCurrentlySelected?.("fly"));
        })
        .map(option => option.key === "unarmed" ? withUnarmedStrikeNumbers(option, { tabletop: true }) : option)
        .map(option => Object.freeze(withTabletopUnarmedEffects(getTabletopDescription(option))))
    );
  }

  function getPublicModeMeta(mode) {
    return MODE_META[mode]
      ? Object.freeze({ ...MODE_META[mode] })
      : null;
  }

  function mountReferenceChoices(gridId, descriptionId, options, render = renderDescription) {
    const grid = document.getElementById(gridId);
    const description = document.getElementById(descriptionId);
    const buttons = options.map(option => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "action-option-button";
      button.dataset.actionOptionKey = option.key;
      button.textContent = option.label || option.zh;
      button.addEventListener("click", () => select(option, button));
      return button;
    });

    function select(option, selectedButton) {
      buttons.forEach(button => {
        const selected = button === selectedButton;
        button.classList.toggle("is-selected", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
      render(description, option);
    }

    grid.replaceChildren(...buttons);
    select(options[0], buttons[0]);
  }

  function scheduleDynamicRefresh() {
    if (scheduledRefresh) return;
    scheduledRefresh = requestAnimationFrame(() => {
      scheduledRefresh = 0;
      // The legacy panel displays fixed rules. Character changes only invalidate
      // its dynamic consumers; keep the static buttons, selection and focus intact.
      // getTabletopOptions still reads canonical controls synchronously.
      if (currentMode === "action" || currentMode === "bonus" || currentMode === "reaction" || currentMode === "movement") {
        globalScope.dispatchEvent?.(new CustomEvent("actionpanelchange", {
          detail: { mode: currentMode, source: "character" }
        }));
      }
    });
  }

  function handleDynamicSourceChange(event) {
    const target = event.target;
    if (!target?.matches) return;
    if (target.matches("#class, #race, #level, #str, #dex, #con, #int, #wis, #cha")
      || target.closest("#classFeatures, .class-option-panel, #raceFeatures, #feats-area, #eldritch-invocations-output, #metamagicOptions")) {
      scheduleDynamicRefresh();
    }
  }

  function bindRuleTabs(tabList) {
    const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));
    const panels = tabs.map(tab => document.getElementById(tab.getAttribute("aria-controls")));
    function activateTab(index) {
      tabs.forEach((tab, current) => {
        const active = current === index;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        panels[current].hidden = !active;
      });
    }

    tabs.forEach((tab, index) => tab.addEventListener("click", () => activateTab(index)));
    tabList.addEventListener("keydown", event => {
      const current = tabs.indexOf(event.target);
      if (current < 0) return;
      let next;
      switch (event.key) {
        case "ArrowRight": next = (current + 1) % tabs.length; break;
        case "ArrowLeft": next = (current - 1 + tabs.length) % tabs.length; break;
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      activateTab(next);
      tabs[next].focus();
    });
  }

  function observeDynamicSources() {
    const observer = new MutationObserver(scheduleDynamicRefresh);
    [
      "classFeatures", "raceFeatures", "feats-area", "eldritch-invocations-output", "metamagicOptions"
    ].forEach(id => {
      const target = document.getElementById(id);
      if (target) observer.observe(target, { childList: true, subtree: true, characterData: true });
    });
    document.addEventListener("change", handleDynamicSourceChange);
    document.addEventListener("input", handleDynamicSourceChange);
    globalScope.addEventListener("spellmanagementchange", scheduleDynamicRefresh);
  }

  function mountActionReferences(sheet) {
    sheet.querySelectorAll(".combat-guide-tabs, .action-mode-tabs").forEach(bindRuleTabs);
    const labels = { basic: "動作", bonus: "附贈", reaction: "反應", movement: "移動" };
    // 這三種效果跟著該次攻擊的來源走，可能出現在攻擊動作或反應中。
    const unarmedKeys = ["unarmed", "grapple", "shove"];
    const sheetOptions = Object.entries(STATIC_OPTIONS).flatMap(([mode, options]) => options.map(option => ({
      ...option,
      ...actions.sheet[option.key],
      mode,
      source: unarmedKeys.includes(option.key) ? null : labels[mode],
      ...(option.key === "offhand-attack" ? { description: globalScope.WEAPON_RULE_DESCRIPTIONS?.property?.輕型 || option.description } : {})
    })));
    const byKey = new Map(sheetOptions.map(option => [option.key, option]));
    const attackKeys = ["offhand-attack", "opportunity-attack", ...unarmedKeys];
    const movementKeys = ["climbing", "crawling", "long-jump", "high-jump", "swimming", "flying"];
    const speedKeys = ["special-speeds", "speed-changes"];
    const excluded = new Set([...attackKeys, ...movementKeys, ...speedKeys, "execute-ready", "drink-potion"]);
    const detailsByKey = {
      attack: attackKeys.map(key => byKey.get(key)),
      movement: ["dash", ...movementKeys].map(key => byKey.get(key)),
      ready: [byKey.get("execute-ready")]
    };
    const movement = { ...actions.movement, mode: "movement", source: labels.movement };
    const general = sheetOptions.filter(option => !excluded.has(option.key))
      .map(option => option.key === "dash" ? movement : option);
    mountReferenceChoices("action-option-grid", "action-description", general, (description, option) => {
      currentMode = option.mode;
      renderDescription(description, option, detailsByKey[option.key]);
    });
    mountReferenceChoices("condition-button-grid", "condition-display-grid", globalScope.DND_CONDITIONS, globalScope.renderDndConditionDescription);
    mountReferenceChoices("hazard-button-grid", "hazard-display-grid", globalScope.DND_HAZARDS, globalScope.renderDndHazardDescription);
    mountReferenceChoices("action-reference-other-grid", "action-reference-other-description", [...actions.other, ...speedKeys.map(key => byKey.get(key))]);
  }

  function initializeActionPanel() {
    const sheet = document.getElementById("tab-actions");
    if (!sheet) return;
    // 跑團模式隨時需要角色來源；速查沒有存檔欄位，首次切入或預覽時才照當下數值建立。
    observeDynamicSources();
    function mount() {
      mountActionReferences(sheet);
      sheet.removeEventListener("page-swipe-preview", mount);
      globalScope.removeEventListener("tabchange", onTabChange);
    }
    function onTabChange() {
      if (sheet.classList.contains("active")) mount();
    }
    sheet.addEventListener("page-swipe-preview", mount);
    globalScope.addEventListener("tabchange", onTabChange);
    onTabChange();
  }

  globalScope.ActionPanel = Object.freeze({
    getModes() {
      return Object.freeze(Object.keys(MODE_META));
    },
    getModeMeta: getPublicModeMeta,
    getOptions: getPublicModeOptions,
    getTabletopOptions: getPublicTabletopModeOptions,
    getSourceLabels() {
      return Object.freeze({ ...FEATURE_SOURCE_LABELS });
    },
    getButtonLabel,
    getInactiveActionLabels,
    LIST_BULLET,
    getClassDescription: getClassActionDescription,
    getClassOverviewDescription, getClassValueContext, getDivineStrike,
    getClassDescriptionIssues,
    requestRefresh: scheduleDynamicRefresh,
    refreshUnarmedDescription
  });

  document.addEventListener("DOMContentLoaded", initializeActionPanel);
})(typeof window !== "undefined" ? window : globalThis);
