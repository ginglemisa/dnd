(function attachTabletopResolution(globalScope) {
  "use strict";

  const MAX_STEPS = 8;
  const MAX_REPEATS = 20;
  const CANTRIP_TIERS = Object.freeze([5, 11, 17]);
  const abilities = ["str", "dex", "con", "int", "wis", "cha"];
  const abilityLabels = { str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" };
  const kindLabels = { damage: "傷害", healing: "治療量", "temporary-hp": "臨時 HP", value: "數值", manual: "手動處理" };
  const outcomeLabels = { hit: "命中", miss: "未命中", failure: "失敗", success: "成功" };
  const own = (object, key) => Object.hasOwn(object, key);
  const isInteger = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
  const isRecord = value => value !== null && Object.prototype.toString.call(value) === "[object Object]";
  const hasFields = (value, keys) => isRecord(value) && Object.keys(value).every(key => keys.includes(key));
  const optional = (object, key, check) => !own(object, key) || check(object[key]);
  const isText = (value, max) => typeof value === "string" && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
  const isAbility = value => abilities.includes(value);
  const member = (...values) => value => values.includes(value);
  const compactDice = value => value.replace(/\s+/g, "").replace(/−/g, "-").toLowerCase();
  const diceCount = formula => Array.from(compactDice(formula).matchAll(/(\d+)d\d+/g))
    .reduce((count, match) => count + Number(match[1]), 0);

  function isDiceFormula(value) {
    if (!isText(value, 100)) return false;
    const formula = compactDice(value);
    const dice = /\d+d(?:100|20|12|10|8|6|4|3)/.source;
    if (!new RegExp("^" + dice + "(?:[+-](?:" + dice + "|\\d{1,3}))*$").test(formula)) return false;
    let count = 0;
    for (const match of formula.matchAll(/(\d+)d\d+/g)) {
      const term = Number(match[1]);
      if (!isInteger(term, 1, 100)) return false;
      count += term;
    }
    return count <= 100;
  }

  function readExtraDice(value) {
    const match = isText(value, 12) && compactDice(value).match(/^(\d{1,3})d(100|20|12|10|8|6|4|3)$/);
    return match && isInteger(Number(match[1]), 1, 100) ? { count: Number(match[1]), sides: match[2] } : null;
  }

  function isDc(value) {
    if (isInteger(value, 0, 99)) return true;
    if (!hasFields(value, ["source", "ability"])) return false;
    return value.source === "spell" ? !own(value, "ability") : value.source === "ability" && isAbility(value.ability);
  }

  function isCheck(check) {
    const { kind } = check || {};
    if (kind === "direct") return hasFields(check, ["kind"]);
    if (kind === "attack") {
      return hasFields(check, ["kind", "attack", "mode", "ability", "hand", "bonus"])
        && member("weapon", "unarmed", "spell")(check.attack)
        && optional(check, "mode", member("melee", "ranged"))
        && optional(check, "hand", member("main", "off"))
        && optional(check, "ability", value => isAbility(value) || member("spellcasting", "current")(value))
        && optional(check, "bonus", value => isInteger(value, -99, 99));
    }
    if (kind === "target-save" || kind === "self-save") {
      return hasFields(check, ["kind", "abilities", "ability", "dc", "bonus"])
        && (kind === "target-save"
          ? Array.isArray(check.abilities) && check.abilities.length >= 1 && check.abilities.length <= 6
            && check.abilities.every(isAbility) && new Set(check.abilities).size === check.abilities.length
            && !own(check, "ability") && !own(check, "bonus")
          : isAbility(check.ability) && !own(check, "abilities") && optional(check, "bonus", value => isInteger(value, -99, 99)))
        && isDc(check.dc);
    }
    return kind === "check" && hasFields(check, ["kind", "ability", "skill", "dc", "bonus"])
      && (own(check, "skill") ? isText(check.skill, 20) && /^[\p{L} -]+$/u.test(check.skill)
        && (!globalScope.CharacterSkillAbilities || own(globalScope.CharacterSkillAbilities, check.skill)) && !own(check, "ability")
        : isAbility(check.ability))
      && optional(check, "dc", isDc) && optional(check, "bonus", value => isInteger(value, -99, 99));
  }

  function isAdd(add) {
    if (!hasFields(add, ["source", "ability", "classId"])) return false;
    switch (add.source) {
      case "ability": return isAbility(add.ability) && !own(add, "classId");
      case "class-level": return !own(add, "ability") && typeof add.classId === "string" && /^[a-z][a-z0-9-]{0,79}$/.test(add.classId);
      case "spellcasting":
      case "proficiency": return !own(add, "ability") && !own(add, "classId");
      default: return false;
    }
  }

  function isEffect(effect, check, spellLevel) {
    if (!hasFields(effect, ["kind", "formula", "fixed", "add", "target", "damageType", "text", "min"])) return false;
    if (effect.kind === "manual") return hasFields(effect, ["kind", "text"]) && isText(effect.text, 400) && Boolean(effect.text.trim());
    if (!own(kindLabels, effect.kind) || (effect.kind === "value" && !isInteger(spellLevel, 0, 9))) return false;
    const formula = own(effect, "formula");
    const fixed = own(effect, "fixed");
    const weapon = check?.kind === "attack" && member("weapon", "unarmed")(check.attack);
    return (formula !== fixed || (!formula && !fixed && weapon && effect.kind === "damage" && !own(effect, "add")))
      && optional(effect, "formula", isDiceFormula)
      && optional(effect, "fixed", value => isInteger(value, 0, 999))
      && optional(effect, "add", isAdd)
      && optional(effect, "target", value => value === "display" || (effect.kind !== "value" && value === "self")
        || (effect.kind === "healing" && value === "choice"))
      && optional(effect, "damageType", value => effect.kind === "damage" && isText(value, 32) && Boolean(value.trim()))
      && optional(effect, "text", value => isText(value, 400))
      && optional(effect, "min", value => isInteger(value, 0, 999));
  }

  function cloneFrozen(value) {
    if (Array.isArray(value)) return Object.freeze(value.map(cloneFrozen));
    if (isRecord(value)) return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneFrozen(child)])));
    return value;
  }

  function isScaling(scaling, step, spellLevel) {
    const effect = step.effect;
    const hasAmount = Boolean(effect?.formula) || effect?.fixed !== undefined;
    if (spellLevel === 0) {
      const tiers = scaling?.tiers;
      return hasFields(scaling, ["tiers"]) && hasFields(tiers, CANTRIP_TIERS.map(String)) && Object.keys(tiers).length > 0
        && Object.values(tiers).every(tier => hasFields(tier, ["formula", "fixed", "text", "repeat"]) && Object.keys(tier).length > 0
          && optional(tier, "formula", value => Boolean(effect?.formula) && isDiceFormula(value))
          && optional(tier, "fixed", value => effect?.fixed !== undefined && isInteger(value, 0, 999))
          && optional(tier, "text", value => effect?.kind === "manual" && isText(value, 400) && Boolean(value.trim()))
          && optional(tier, "repeat", value => isInteger(value, 1, MAX_REPEATS)));
    }
    if (!isInteger(spellLevel, 1, 8) || !hasFields(scaling, ["perSlot"])) return false;
    const perSlot = scaling.perSlot;
    if (!hasFields(perSlot, ["dice", "fixed", "repeat"]) || Object.keys(perSlot).length === 0) return false;
    const extraDice = readExtraDice(perSlot.dice);
    return optional(perSlot, "dice", () => hasAmount && extraDice !== null
      && diceCount(effect.formula || "") + extraDice.count * (9 - spellLevel) <= 100)
      && optional(perSlot, "fixed", value => hasAmount && isInteger(value, 1, 999))
      && optional(perSlot, "repeat", value => isInteger(value, 1, MAX_REPEATS - 1)
        && 1 + value * (9 - spellLevel) <= MAX_REPEATS);
  }

  function scaleStep(step, { spellLevel, characterLevel, effectiveLevel }) {
    const scaling = step.scaling;
    if (!scaling) return { step, repeat: 1 };
    const effect = step.effect && { ...step.effect };
    if (spellLevel === 0) {
      const tier = Object.assign({}, ...CANTRIP_TIERS.filter(level => level <= characterLevel).map(level => scaling.tiers[level]));
      const { repeat = 1, ...changes } = tier;
      return { step: effect ? { ...step, effect: { ...effect, ...changes } } : step, repeat };
    }
    const difference = Math.max(0, Math.min(9, effectiveLevel) - spellLevel);
    if (!difference) return { step, repeat: 1 };
    const perSlot = scaling.perSlot;
    const addedDice = readExtraDice(perSlot.dice);
    const addedFixed = (perSlot.fixed || 0) * difference;
    if (addedDice) {
      const dice = `${addedDice.count * difference}d${addedDice.sides}`;
      effect.formula = effect.formula ? effect.formula + "+" + dice : dice + (effect.fixed ? suffix(effect.fixed) : "");
      delete effect.fixed;
    }
    if (addedFixed) {
      if (!effect.formula) effect.fixed += addedFixed;
      else effect.formula += addedFixed <= 999 ? suffix(addedFixed) : suffix(perSlot.fixed).repeat(difference);
    }
    return { step: effect ? { ...step, effect } : step, repeat: 1 + (perSlot.repeat || 0) * difference };
  }

  function resolveSpellSteps(steps, cast) {
    const expanded = [];
    const instances = [];
    for (const original of steps || []) {
      const { step, repeat } = scaleStep(original, cast);
      // 依賴前一步結果時，每次判定都有自己的後續步驟。
      const parents = step.when ? instances[step.when.step] : [null];
      if (expanded.length + parents.length * repeat > MAX_STEPS * MAX_REPEATS) return null;
      const indices = [];
      for (const parent of parents) {
        for (let index = 1; index <= repeat; index += 1) {
          if (parent === null && repeat === 1) expanded.push(step);
          else expanded.push({ ...step, ...(parent === null ? {} : { when: { ...step.when, step: parent } }),
            repeatLabel: parents.length * repeat > 1 ? `第 ${indices.length + 1}／${parents.length * repeat} 次` : "" });
          indices.push(expanded.length - 1);
        }
      }
      instances.push(indices);
    }
    return expanded;
  }

  function normalize(steps, spellLevel, builtInSpell = false) {
    if (!Array.isArray(steps) || steps.length > MAX_STEPS) return null;
    const fields = ["label", "detail", "check", "effect", "when", "onSuccess", "scaling"];
    if (builtInSpell) fields.push("sharePreviousSave", "halveOnMiss");
    for (const [index, step] of steps.entries()) {
      if (!hasFields(step, fields)
        || !optional(step, "label", value => isText(value, 160))
        || !optional(step, "detail", value => isText(value, 600))
        || !optional(step, "check", isCheck)
        || !optional(step, "effect", value => isEffect(value, step.check, spellLevel))
        || (!step.effect && (!step.check || step.check.kind === "direct"))
        || !optional(step, "onSuccess", member("half", "none"))
        || !optional(step, "scaling", value => isScaling(value, step, spellLevel))) return null;
      if (step.halveOnMiss && (step.check?.kind !== "direct" || step.effect?.kind !== "damage" || !step.effect.formula)) return null;
      if (step.sharePreviousSave) {
        const prior = steps[index - 1];
        if (step.check || prior?.check?.kind !== "target-save" || prior.onSuccess !== "half"
          || step.onSuccess !== "half" || step.effect?.kind !== "damage") return null;
      } else if (step.onSuccess === "half" && (step.effect?.kind !== "damage" || !member("target-save", "self-save")(step.check?.kind))) return null;
      if (step.when) {
        const { step: prior, result } = step.when;
        if (!hasFields(step.when, ["step", "result"]) || !isInteger(prior, 0, index - 1)) return null;
        const checkKind = steps[prior].check?.kind;
        if (!checkKind || checkKind === "direct" || (checkKind === "attack" ? !member("hit", "miss")(result) : !member("success", "failure")(result))) return null;
      } else if (own(step, "when")) return null;
    }
    if (steps.some(step => step.scaling)) {
      const casts = spellLevel === 0 ? CANTRIP_TIERS.map(characterLevel => ({ spellLevel, characterLevel, effectiveLevel: 0 }))
        : [{ spellLevel, effectiveLevel: 9 }];
      if (casts.some(cast => !resolveSpellSteps(steps, cast))) return null;
    }
    return cloneFrozen(steps);
  }

  function numberFrom(value) {
    const raw = typeof value === "string" ? value.trim().replace(/−/g, "-") : value;
    if (typeof raw === "string" && !/^[+-]?\d+$/.test(raw)) return null;
    if (raw === null || raw === undefined || typeof raw === "boolean") return null;
    return Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
  }

  function fieldValue(id) {
    const field = globalScope.document?.getElementById(id);
    return field?.value ?? field?.textContent ?? "";
  }

  function currentAbility(ability) {
    const mode = globalScope.TabletopMode;
    const effective = globalScope.getEffectiveAbilityValue?.(ability, mode?.getMagicEffects?.());
    const base = numberFrom(effective);
    return numberFrom(mode?.getDruidEffectiveValue?.(ability + "-mod", base === null ? "" : Math.floor((base - 10) / 2)));
  }

  function currentProficiency() {
    return globalScope.getProficiencyBonus?.(globalScope.TabletopMode?.getMagicEffects?.()) ?? 0;
  }

  function getCastingNumbers(provided) {
    if (provided) return provided;
    return { attackBonus: numberFrom(fieldValue("spell-attack-bonus")), saveDc: numberFrom(fieldValue("spell-save-dc")),
      modifier: numberFrom(fieldValue("spell-adjustment")), ability: fieldValue("spellcasting-ability") };
  }

  function addValue(add, numbers) {
    if (!add) return 0;
    switch (add.source) {
      case "ability": return currentAbility(add.ability);
      case "spellcasting": return numberFrom(numbers.modifier);
      case "proficiency": return numberFrom(numbers.proficiencyBonus) ?? currentProficiency();
      case "class-level": return globalScope.getCharacterClassEntries?.().find(entry => entry.classId === add.classId)?.level ?? null;
      default: return null;
    }
  }

  function readDc(dc, numbers) {
    if (typeof dc === "number") return dc;
    if (!dc) return null;
    if (dc.source === "spell") return numberFrom(numbers.saveDc);
    const modifier = currentAbility(dc.ability);
    return modifier === null ? null : 8 + currentProficiency() + modifier;
  }

  const suffix = value => value < 0 ? String(value) : "+" + value;
  const parts = (...values) => values.filter(Boolean).join("；");

  function getAttack(check, effect, options, numbers) {
    if (check.attack === "spell" || (check.bonus !== undefined && (effect?.kind !== "damage" || own(effect, "formula") || own(effect, "fixed")))) return null;
    if (options.attack) return options.attack(check);
    return globalScope.TabletopActions?.getResolutionAttack?.({ ...check, kind: check.attack },
      { spellcastingModifier: numbers.modifier, spellcastingAbility: numbers.ability });
  }

  function readCheck(check, attack, numbers, hideAttackMode) {
    if (!check || check.kind === "direct") return { kind: "direct" };
    if (check.kind === "attack") {
      const alternative = check.attack === "spell" && !numbers.lockAttack && isAbility(check.ability) && check.ability !== numbers.ability
        ? globalScope.getSpellCastingBreakdown?.(check.ability, { sources: globalScope.TabletopMode?.getEffectSources?.() })
        : null;
      const bonus = numberFrom(check.bonus ?? (check.attack === "spell" ? alternative?.attack.total ?? numbers.attackBonus : attack?.attackBonus));
      const type = { weapon: "武器", unarmed: "徒手", spell: "法術" }[check.attack];
      const distance = hideAttackMode ? "" : ({ melee: "近戰", ranged: "遠程" }[check.mode || attack?.mode] || "");
      const attackLabel = distance + type + "攻擊";
      const reminders = !hideAttackMode && (check.mode || attack?.mode) === "melee"
        ? (globalScope.TabletopMode?.getActiveStateChoices?.() || []).filter(item => item.enabled && item.choice.meleeHit)
          .map(item => item.source.label + "：" + item.choice.detail) : [];
      return { kind: check.kind, bonus, attackLabel, label: attackLabel + "命中",
        detail: parts(attack?.label, attack?.unarmedEffects?.reachBonus && `觸及 ${attack.unarmedEffects.reach} 呎`,
          "對照目標 AC 判定命中", ...reminders) };
    }
    const dc = readDc(check.dc, numbers);
    const dcText = check.dc ? (dc === null ? "請確認豁免或檢定 DC" : "DC " + dc) : "";
    if (check.kind === "target-save") {
      const label = check.abilities.map(ability => abilityLabels[ability]).join("／");
      return { kind: check.kind, dc, label: "目標" + label + "豁免", detail: parts(check.abilities.length > 1 && "由目標選擇屬性", dcText) };
    }
    const mode = globalScope.TabletopMode;
    const field = check.skill ? "skill-" + check.skill : check.ability + "-mod";
    const bonus = numberFrom(check.bonus ?? (check.kind === "self-save" ? mode?.getTabletopSaveValue?.(check.ability)
      : check.skill ? mode?.getDruidEffectiveValue?.(field, fieldValue(field)) : currentAbility(check.ability)));
    const label = (check.skill || abilityLabels[check.ability]) + (check.kind === "self-save" ? "豁免" : "檢定");
    return { kind: check.kind, bonus, dc, label, detail: dcText };
  }

  function buildPlan(steps, options) {
    const numbers = getCastingNumbers(options.numbers);
    return steps.map((step, index) => {
      const readAttack = () => getAttack(step.check, step.effect, options, numbers);
      const attack = step.check?.kind === "attack" ? readAttack() : null;
      const check = readCheck(step.check, attack, numbers, options.hideAttackMode);
      const effect = step.effect;
      // 只有明寫數值的傷害與治療可套用法術加值。未指定數值的武器／徒手攻擊沿用攻擊來源。
      const modifiers = effect && (effect.formula || effect.fixed !== undefined)
        ? (options.spellOutcomeModifiers || []).filter(modifier => (modifier.kind || "damage") === effect.kind
          && (!modifier.requiresRoll || effect.formula)
          && (!modifier.damageType || modifier.damageType === effect.damageType)
          && (!modifier.requiredTag || (modifier.requiredTag === "restores-hit-points" && effect.kind === "healing")))
        : [];
      const label = [step.label || check.label || kindLabels[effect?.kind] || "結算", step.repeatLabel].filter(Boolean).join("｜");
      return { step, label, check, attack, readAttack, modifiers, added: addValue(effect?.add, numbers),
        sharesSaveWithNext: steps[index + 1]?.sharePreviousSave,
        maximizeHealing: options.maximizeHealing && effect?.kind === "healing" };
    });
  }

  function getEffectValues(item, usedOnce) {
    const { step, attack, modifiers, added, maximizeHealing } = item;
    const effect = step.effect;
    const note = parts(step.detail, effect?.text);
    if (!effect || effect.kind === "manual") return { note, values: [] };
    if (added === null) return { note: parts(note, "缺少加值來源，請手動計算" + kindLabels[effect.kind]), values: [] };
    if (!effect.formula && effect.fixed === undefined) {
      const values = attack?.damage || [];
      return { note: parts(note, !values.length && "請使用武器或徒手的手動數值"), values };
    }
    const applicable = modifiers.filter(modifier => !usedOnce.has(modifier) && (modifier.value || modifier.dice?.length));
    const extra = applicable.reduce((sum, modifier) => sum + (modifier.value || 0), added);
    const dice = applicable.flatMap(modifier => modifier.dice || []);
    for (const modifier of applicable) {
      if (modifier.frequency === "once") usedOnce.add(modifier);
    }
    const value = effect.formula ? { expression: effect.formula + (extra ? suffix(extra) : "") + (dice.length ? "+" + dice.join("+") : "") }
      : dice.length ? { expression: dice.join("+") + (effect.fixed + extra ? suffix(effect.fixed + extra) : "") }
        : { fixed: Math.max(effect.min ?? 0, effect.fixed + extra) };
    const maximum = maximizeHealing && value.expression
      ? globalScope.SpellCatalog?.getExpressionMaximum?.(value.expression) : null;
    const values = Number.isFinite(maximum) ? [{ fixed: Math.max(effect.min ?? 0, maximum) }] : [value];
    return { note: parts(step.detail, ...applicable.map(modifier => modifier.label),
      Number.isFinite(maximum) && "至高治療：治療骰取最大值", effect.text), values };
  }

  function describeSteps(steps, spellLevel) {
    return (normalize(steps, spellLevel) || []).map(({ label, check, effect, when, onSuccess, scaling }, index) => {
      const ability = abilityLabels[check?.ability] || (check?.ability === "spellcasting" ? "施法屬性" : "");
      const attack = { weapon: "武器", unarmed: "徒手", spell: "法術" }[check?.attack] || "";
      const distance = { melee: "近戰", ranged: "遠程" }[check?.mode] || "";
      const checkLabel = check?.kind === "target-save" ? check.abilities.map(id => abilityLabels[id]).join("／") + "豁免"
        : ({ attack: distance + attack + "攻擊", "self-save": "自身" + ability + "豁免", check: (check?.skill || ability) + "檢定" })[check?.kind];
      const dc = check?.dc;
      const dcLabel = typeof dc === "number" ? "DC " + dc : dc?.source === "spell" ? "施法 DC"
        : dc?.source === "ability" ? "DC 8＋熟練＋" + abilityLabels[dc.ability] : "";
      const amount = effect?.formula || effect?.fixed;
      const tiers = Object.entries(scaling?.tiers || {}).map(([level, tier]) =>
        level + " 級：" + [tier.formula ?? tier.fixed ?? tier.text, tier.repeat && tier.repeat + " 次"].filter(value => value !== undefined).join("、"));
      const perSlot = scaling?.perSlot;
      const upcast = perSlot && "每升一環：" + [perSlot.dice, perSlot.fixed, perSlot.repeat && perSlot.repeat + " 次"]
        .filter(Boolean).map(value => "+" + value).join("、");
      return [label || "第 " + (index + 1) + " 步", when && "第 " + (when.step + 1) + " 步" + outcomeLabels[when.result] + "時",
        checkLabel, check?.kind === "attack" && ability, dcLabel, effect && kindLabels[effect.kind],
        amount === undefined ? "" : String(amount), effect?.kind === "manual" && effect.text,
        effect?.target === "self" && "套用自身", effect?.target === "choice" && "自己或他人",
        onSuccess === "half" && "成功減半", ...tiers, upcast].filter(Boolean).join("・");
    });
  }

  function applyEffect(kind, amount, { target = "display", sourceLabel = "", trigger } = {}) {
    if (target !== "self" || amount === 0) return { ok: true, restoredHp: 0 };
    if (!isInteger(amount, 1, Number.MAX_SAFE_INTEGER)) return { ok: false };
    const mode = globalScope.TabletopMode;
    if (kind === "healing") return mode?.restoreHitPoints?.(amount, { sourceLabel }) ?? { ok: false };
    if (kind === "temporary-hp") return mode?.grantTemporaryHitPoints?.(amount, { sourceLabel }) ?? { ok: false };
    if (kind === "damage") return mode?.applyLifeOperation?.("damage", amount, { trigger }) ?? { ok: false };
    return { ok: true };
  }

  const hasChoice = steps => Array.isArray(steps) && steps.some(step => step.effect?.kind === "healing" && step.effect.target === "choice");

  function createHealingTargetControl(steps) {
    if (!hasChoice(steps)) return null;
    const element = globalScope.document.createElement("label");
    element.className = "tabletop-resolution-target";
    const question = globalScope.document.createElement("span");
    question.textContent = "這次治療誰？";
    const select = globalScope.document.createElement("select");
    select.dataset.stateTransient = "true";
    select.append(new Option("選擇治療對象", "", true, true), new Option("自己", "self"), new Option("他人", "display"));
    select.options[0].disabled = true;
    select.required = true;
    element.append(question, select);
    return { element, read: () => select.value || null };
  }

  async function pickHealingTarget(steps, options) {
    if (!hasChoice(steps)) return "display";
    if (member("self", "display")(options.healingTarget)) return options.healingTarget;
    return globalScope.AppDialog?.showContent?.({
      title: options.title,
      message: "這次治療誰？",
      trigger: options.trigger,
      cancelLabel: "取消",
      actions: [{ label: "自己", value: "self" }, { label: "他人", value: "display" }]
    });
  }

  function reportedHalf(total) {
    return Math.floor(Math.max(0, total) / 2);
  }

  function checkRows(item) {
    const { check, label } = item;
    if (check.kind === "direct") return [];
    const row = { label: [check.label, item.step.repeatLabel].filter(Boolean).join("｜"), detail: check.detail };
    if (check.kind === "target-save") return [row];
    if (check.bonus === null) return [{ ...row, detail: parts(row.detail, "缺少數值，請手動擲骰") }];
    const displayLabel = label === row.label ? label : label + "｜" + check.label;
    return [{ ...row, label: displayLabel, expression: "1d20" + suffix(check.bonus) }];
  }

  function effectRows(item, target, usedOnce, outcome = null, strikeType = "") {
    const { step, check, label } = item;
    const { values, note } = getEffectValues(item, usedOnce);
    const effect = step.effect;
    const condition = outcome ? ""
      : check.kind === "attack" ? "命中時套用"
        : check.kind === "target-save" || (check.kind === "self-save" && check.dc !== null)
          ? (step.onSuccess === "half" ? "失敗時受到完整傷害" : "失敗時套用") : "";
    if (!effect || effect.kind === "manual") return note ? [{ label, detail: parts(effect && condition, note) }] : [];
    const actualTarget = effect.target === "choice" ? target : effect.target || "display";
    if (!values.length) return note ? [{ label: kindLabels[effect.kind], detail: parts(globalScope.getDamageTypeLabel?.(strikeType), note) }] : [];
    return values.map((value, index) => {
      // 只改本擊與明訂跟隨攻擊類型的額外骰。獨立指定類型的傷害照原值。
      const type = strikeType && (!index || value.sameType) ? strikeType : value.damageType || effect.damageType;
      const typeLabel = globalScope.getDamageTypeLabel?.(type) || type;
      const spellAttackDamage = step.check?.attack === "spell" && effect.kind === "damage" && !step.label && !value.label;
      const heading = spellAttackDamage ? [check.attackLabel + kindLabels.damage, step.repeatLabel] : (value.label || label).split("｜");
      const kindLabel = effect.kind === "healing" && heading.includes("治療") ? "治療" : kindLabels[effect.kind];
      const resultLabel = [...new Set([...heading, !spellAttackDamage && kindLabel, typeLabel].filter(Boolean))].join("｜");
      return {
        ...value, label: resultLabel, detail: parts(condition, note), damageType: type,
        min: effect.min ?? 0,
        ...(step.halveOnMiss ? { halveOnMiss: true } : {}),
        ...(step.sharePreviousSave ? { sharePreviousSave: true } : {}),
        target: actualTarget, kind: effect.kind, onSuccess: item.sharesSaveWithNext ? undefined : step.onSuccess, outcome
      };
    });
  }

  function summarizeRow(row, result = null) {
    const amount = result?.equation ?? row.expression ?? row.fixed;
    const half = row.halveOnMiss && !result ? "未命中時傷害減半（向下取整）"
      : row.sharePreviousSave ? "豁免成功時，兩項傷害合計減半（向下取整）"
      : row.onSuccess === "half" && (result || Number.isFinite(row.fixed))
      ? "成功減半 " + reportedHalf(result?.total ?? row.fixed)
      : row.onSuccess === "half" ? "成功時減半（向下取整）" : "";
    return parts(row.label + (amount === undefined || amount === null ? "" : " " + amount), row.detail, half);
  }

  function showSummary(rows, options, extra = []) {
    const document = globalScope.document;
    const lines = [...rows, ...extra].filter(Boolean);
    if (!lines.length || !document || !globalScope.AppDialog?.showContent) return;
    const list = document.createElement("ul");
    for (const line of lines) {
      const item = document.createElement("li");
      item.textContent = line;
      list.appendChild(item);
    }
    return globalScope.AppDialog.showContent({ title: options.title || "結算結果", message: options.summary,
      content: list, confirmLabel: "完成", trigger: options.trigger });
  }

  function applyRow(row, amount, options) {
    const finalAmount = row.outcome === "success" && row.onSuccess === "half" ? reportedHalf(amount) : amount;
    if (row.target !== "self") {
      if (row.kind === "healing" && finalAmount > 0) return options.onHealOther?.();
      return;
    }
    const result = applyEffect(row.kind, finalAmount, { target: row.target, sourceLabel: options.sourceLabel, trigger: options.trigger });
    const verify = status => {
      if (!status?.ok) globalScope.AppDialog?.notify?.("請手動處理 " + finalAmount + " 點" + kindLabels[row.kind] + "。", { tone: "warning" });
    };
    if (typeof result?.then === "function") return result.then(verify);
    verify(result);
  }

  function canRollRows(rows) {
    const roller = globalScope.DiceRoller;
    return rows.every(row => !row.expression || !roller?.canRollExpression || roller.canRollExpression(row.expression));
  }

  function isNumericRow(row) {
    return Boolean(row.expression) || Number.isSafeInteger(row.fixed);
  }

  function present(rows, options = {}) {
    const dice = globalScope.DiceRoller;
    const rollRows = rows.filter(isNumericRow);
    const notes = rows.filter(row => !isNumericRow(row)).map(row => summarizeRow(row));
    if (!canRollRows(rollRows)) return { ok: false, reason: "invalid-expression", results: [] };
    if (rollRows.length && dice?.isEnabled?.()) {
      const result = dice.rollExpressionsInModal(rollRows, { ...options, summary: parts(options.summary, ...notes) });
      if (!result?.ok) return result;
      rollRows.forEach((row, index) => applyRow(row, result.results[index].total, options));
      return result;
    }
    const results = [];
    if (rollRows.length && !dice?.isEnabled?.()) {
      for (const row of rollRows) {
        if (!Number.isSafeInteger(row.fixed)) continue;
        applyRow(row, row.fixed, options);
        results.push({ label: row.label, total: row.fixed, fixed: true, equation: String(row.fixed) });
      }
    }
    const manual = rollRows.some(row => row.expression) ? ["擲骰已停用，請手動擲骰並依結果處理。"] : [];
    void showSummary(rows.map(row => summarizeRow(row)), options, manual);
    return { ok: true, results };
  }

  async function manualTotal(row, options, isCheckRoll = false) {
    const dice = options.rollDamage && row.kind === "damage" && readExtraDice(row.expression);
    return globalScope.AppDialog?.requestNumber?.({
      title: options.title || "結算",
      message: parts(row.label, row.expression, row.detail),
      inputLabel: "手動擲骰總值",
      min: dice ? dice.count : isCheckRoll ? -999 : 0,
      max: dice ? dice.count * Number(dice.sides) : 99999,
      trigger: options.trigger,
      cancelLabel: "取消",
      confirmLabel: "確定"
    });
  }

  async function readTotal(row, options, isCheckRoll = false) {
    if (Number.isSafeInteger(row.fixed)) return globalScope.DiceRoller?.recordFixedResult?.(row.fixed, row.label)
      || { total: row.fixed, equation: String(row.fixed) };
    const result = globalScope.DiceRoller?.rollExpression?.(row.expression, { label: row.label, min: row.min, halveOnMiss: row.halveOnMiss, notify: false });
    if (Number.isSafeInteger(result?.total)) return result;
    const manual = await manualTotal(row, options, isCheckRoll);
    if (!Number.isSafeInteger(manual)) return null;
    const total = Math.max(row.min ?? -999, manual);
    if (row.halveOnMiss) return { total: reportedHalf(total), equation: `${total} → ${reportedHalf(total)}（未命中減半）` };
    return { total, equation: String(total) };
  }

  function attackDamageType(attack, effect) {
    const explicit = effect?.formula || effect?.fixed !== undefined;
    return (!explicit && attack?.damage?.[0]?.damageType) || effect?.damageType || "";
  }

  function unarmedChoices(attack, readAttack, effect) {
    const strike = attack?.unarmedEffects || globalScope.getUnarmedStrikeEffects?.();
    if (!strike?.types.length) return null;
    const current = attackDamageType(attack, effect);
    const original = effect?.formula || effect?.fixed !== undefined ? current : attack?.originalType || current;
    const types = [...new Set([original, ...strike.normalChoices, ...strike.types])];
    const checks = strike.states.map(id => globalScope.TabletopMode.captureStateCheck(id));
    // 即使同一狀態仍生效，也不可把前一個攻擊來源的骰式帶到本擊。
    const snapshot = JSON.stringify(attack);
    return { ...strike, types, current, original, isCurrent: () =>
      checks.every(check => check()) && JSON.stringify(readAttack()) === snapshot };
  }

  function moveReminder(strike, type) {
    const move = strike?.moves.find(entry => entry.types.includes(type));
    if (!move) return "";
    const dc = readDc({ source: "ability", ability: move.dcAbility });
    const value = dc ?? `8＋熟練加值＋${abilityLabels[move.dcAbility]}調整值`;
    return `造成${globalScope.getDamageTypeLabel(type)}傷害時，可要求目標進行${abilityLabels[move.save]}豁免（DC ${value}）。若失敗，可將目標拉近或推離最多 ${move.distance} 呎。`;
  }

  function strikeTypeControl(strike) {
    const label = document.createElement("label");
    label.className = "tabletop-resolution-target";
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    for (const type of strike.types) {
      const text = globalScope.getDamageTypeLabel(type) || type;
      select.append(new Option(type === strike.original ? (text ? `原類型（${text}）` : "原類型") : text, type));
    }
    select.value = strike.current;
    label.append("這一擊的傷害類型", select);
    const note = document.createElement("p");
    note.setAttribute("aria-live", "polite");
    const update = () => {
      note.textContent = moveReminder(strike, select.value);
      note.hidden = !note.textContent;
    };
    select.addEventListener("change", update);
    update();
    return { label, select, note };
  }

  function turnDamageFor({ step, attack, readAttack }) {
    if (step.check?.kind !== "attack" || step.effect?.kind !== "damage") return null;
    const strike = step.check.attack === "unarmed" && unarmedChoices(attack, readAttack, step.effect);
    const benefits = globalScope.TabletopMode?.getStateBenefits?.("turnDamage").filter(item =>
      item.available && item.rule.attacks.includes(step.check.attack)) || [];
    if (!strike && !benefits.length) return null;
    return { strike, benefits, baseType: attackDamageType(attack, step.effect) };
  }

  const criticalExpression = value => value.replace(/(\d+)\s*d/gi, (_, n) => (Number(n) * 2) + "d");
  const damageIsCurrent = ({ strike, benefits }) => (!strike || strike.isCurrent()) && benefits.every(item => item.isCurrent());

  // 命中與自己的回合由玩家確認。傷害類型只留在本次對話框，不改角色卡上的預設。
  async function chooseTurnDamage({ strike, benefits, baseType }, trigger, check, result) {
    const benefit = benefits.find(item => !item.rule.sameType) || benefits[0];
    const content = document.createElement("div");
    const control = strike ? strikeTypeControl(strike) : null;
    if (control) content.append(control.label, control.note);
    const label = document.createElement("label");
    const critical = document.createElement("input");
    critical.type = "checkbox";
    critical.dataset.stateTransient = "true";
    critical.checked = result?.values?.[0] === 20;
    label.append(critical, " 重擊（傷害骰加倍）");
    const expression = entry => (critical.checked ? "2d" : "1d") + entry.rule.die + (entry.bonus ? suffix(entry.bonus) : "");
    // 兼職可能同時取得要指定類型及跟隨本擊類型的兩項額外傷害，各自選用、記錄。
    const additional = new Map();
    for (const entry of benefits) {
      const preview = document.createElement("p");
      preview.setAttribute("aria-live", "polite");
      const update = () => {
        const name = benefits.length > 1 ? entry.name + " " : "";
        preview.textContent = name + (critical.checked ? "重擊額外傷害 " : "額外傷害 ") + expression(entry);
      };
      critical.addEventListener("change", update);
      update();
      content.append(preview);
      if (entry !== benefit && entry.rule.sameType) {
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.dataset.stateTransient = "true";
        const extra = document.createElement("label");
        extra.append(toggle, " 命中時加" + entry.name);
        content.append(extra, document.createElement("br"));
        additional.set(entry, toggle);
      }
    }
    content.append(label);
    const types = !benefit ? [] : benefit.rule.sameType ? [{ value: "add", label: check ? benefit.name : "擲額外傷害" }]
      : benefit.rule.types.map(value => ({ value, label: globalScope.getDamageTypeLabel(value) }));
    const actions = check ? [{ value: "miss", label: "未命中" },
      benefit ? { value: "hit", label: "命中，不加" + benefit.name } : { value: "hit", label: "命中", intent: "primary" }]
      : benefit ? [] : [{ value: "hit", label: "擲傷害", intent: "primary" }];
    const type = await globalScope.AppDialog.showContent({
      title: benefit?.name || "徒手打擊", trigger, content, cancelLabel: "取消",
      message: [parts(check?.label, result?.equation, check?.detail), ...benefits.map(entry => entry.summary),
        benefit && !benefit.rule.sameType && (check ? "符合條件時，請選擇傷害類型。" : "單擲額外傷害，請選擇傷害類型。")].filter(Boolean).join("　"),
      actions: [...actions,
        ...types.map(item => ({ ...item, label: check ? "命中＋" + item.label : item.label, intent: "primary" }))]
    });
    if (!type || !damageIsCurrent({ strike, benefits }) || (control && !strike.types.includes(control.select.value))) return null;
    const strikeType = control?.select.value || "";
    const rows = [];
    for (const entry of benefits) {
      if (entry === benefit ? !types.some(item => item.value === type) : !additional.get(entry)?.checked) continue;
      const damageType = entry.rule.sameType ? strikeType || baseType : type;
      const typeLabel = globalScope.getDamageTypeLabel(damageType) || damageType || "與本擊同類型";
      rows.push({ label: entry.name + "｜" + typeLabel, kind: "damage", target: "display",
        benefit: entry, damageType, expression: expression(entry) });
    }
    return { outcome: type === "miss" ? "miss" : "hit", critical: critical.checked, strikeType, rows };
  }

  function currentUnarmedChoices(hand) {
    const read = () => globalScope.TabletopActions.getResolutionAttack({ kind: "unarmed", hand });
    return unarmedChoices(read(), read);
  }

  async function rollUnarmedDamage(hand, expression, label, trigger) {
    const strike = currentUnarmedChoices(hand);
    if (!strike) return;
    const hit = await chooseTurnDamage({ strike, benefits: [] }, trigger);
    if (!hit) return;
    const damageType = globalScope.getDamageTypeLabel(hit.strikeType) || "原類型";
    globalScope.DiceRoller.rollExpression(hit.critical ? criticalExpression(expression) : expression,
      { label: label + "傷害｜" + damageType });
  }

  async function rollTurnDamage(benefit, trigger) {
    const strike = benefit.rule.sameType && benefit.rule.attacks.includes("unarmed") && currentUnarmedChoices();
    const choice = await chooseTurnDamage({ strike, benefits: [benefit] }, trigger);
    const row = choice?.rows[0];
    if (!row) return;
    const result = await readTotal(row, { trigger, title: benefit.name });
    if (result && globalScope.TabletopMode.setBenefitUsed(benefit, true)) {
      globalScope.AppDialog.notify(summarizeRow(row, result));
    }
  }

  async function pickOutcome(item, result, options, confirmSave = false) {
    const { check } = item;
    let expected;
    if (check.dc !== null && check.dc !== undefined && result && check.kind !== "target-save") {
      expected = result.total >= check.dc ? "success" : "failure";
      if (!confirmSave) return expected;
    }
    const values = check.kind === "attack" ? ["hit", "miss"] : ["failure", "success"];
    return globalScope.AppDialog?.showContent?.({
      title: item.label,
      message: parts(check.label, result?.equation, check.detail,
        confirmSave ? "請計入保留的骰子、其他能力或情境調整，確認最終結果。" : "選擇這次判定的結果"),
      trigger: options.trigger,
      cancelLabel: "結束結算",
      actions: values.map(value => ({ label: outcomeLabels[value], value, intent: value === expected ? "primary" : "secondary" }))
    });
  }

  function needsOutcome(item, index, plans, target, options) {
    const { check, step } = item;
    if (turnDamageFor(item)) return true;
    if (check.kind === "self-save" && check.dc !== null
      && globalScope.TabletopMode?.getStateBenefits?.("saveReroll").some(entry => entry.available)) return true;
    if (check.kind === "direct") return false;
    const writes = step.effect?.target === "self" || (step.effect?.target === "choice" && target === "self")
      || (options.onHealOther && step.effect?.kind === "healing");
    const fromPrior = plans.some(next => next.step.when?.step === index);
    const checkWithDc = member("self-save", "check")(check.kind) && check.dc !== null;
    return (writes && (check.kind !== "check" || checkWithDc)) || fromPrior || (checkWithDc && Boolean(step.effect));
  }

  async function runStaged(plans, options, target) {
    const outcomes = new Map();
    const usedOnce = new Set();
    const results = [];
    const lines = [];
    for (const [index, item] of plans.entries()) {
      const { check, step } = item;
      if (step.when && outcomes.get(step.when.step) !== step.when.result) continue;
      if (options.canApply?.() === false) break;
      const checkRow = checkRows(item)[0];
      // 手擲尚未確認攻擊總值時可以取消。確認後即使未命中也要扣彈藥。
      const manualAttack = check.kind === "attack" && checkRow?.expression && !globalScope.DiceRoller?.isEnabled?.();
      const pending = turnDamageFor(item);
      const spendAmmo = () => globalScope.TabletopActions?.spendAttackAmmo?.(step.check) !== false;
      const noAmmo = () => {
        if (lines.length) void showSummary(lines, options);
        return { ok: false, reason: "ammunition", results };
      };
      if (!manualAttack && !spendAmmo()) return noAmmo();
      const mode = globalScope.TabletopMode;
      const rerolls = check.kind === "self-save" && mode?.getStateBenefits?.("saveReroll");
      if (rerolls?.length && checkRow?.expression) checkRow.expression = mode.saveExpression(check.bonus);
      let result = checkRow?.expression ? await readTotal(checkRow, options, true) : null;
      if (checkRow?.expression && !result) break;
      if (rerolls?.length && !rerolls[0].isCurrent()) return { ok: false, reason: "canceled", results };
      if (manualAttack) {
        if ((pending && !damageIsCurrent(pending)) || options.canApply?.() === false) break;
        if (!spendAmmo()) return noAmmo();
      }
      let saveOutcome;
      if (rerolls?.length && check.dc !== null && result && result.total < check.dc) {
        const benefit = rerolls.find(entry => entry.available && entry.isCurrent());
        if (benefit) {
          const rerolled = await mode.requestSaveReroll(benefit, { trigger: options.trigger, ability: step.check.ability,
            modifier: check.bonus, original: summarizeRow(checkRow, result) });
          if (!rerolled) return { ok: false, reason: "canceled", results };
          if (rerolled.outcome) saveOutcome = rerolled.outcome;
          else {
            lines.push(summarizeRow(checkRow, result), benefit.name + "重擲");
            result = rerolled;
          }
        }
      }
      if (checkRow) {
        if (result) results.push(result);
        lines.push(summarizeRow(checkRow, result));
      }
      const hit = pending && await chooseTurnDamage(pending, options.trigger, check, result);
      if (pending && !hit) break;
      const guard = rerolls?.length && !saveOutcome && mode.getStateBenefits("saveReroll")[0];
      const outcome = hit?.outcome || saveOutcome || (needsOutcome(item, index, plans, target, options)
        ? await pickOutcome(item, result, options, Boolean(guard)) : null);
      if (outcome === false || (guard && !guard.isCurrent()) || options.canApply?.() === false) break;
      if (outcome) outcomes.set(index, outcome);
      if (outcome === "miss" || (outcome === "success" && member("target-save", "self-save")(check.kind) && step.onSuccess !== "half")
        || (outcome === "failure" && check.kind === "check" && check.dc !== null)) {
        lines.push(item.label + "｜" + outcomeLabels[outcome]);
        continue;
      }
      const rows = effectRows(item, target, usedOnce, outcome, hit?.strikeType);
      if (hit?.critical) {
        for (const row of rows) {
          if (row.expression) row.expression = criticalExpression(row.expression);
        }
      }
      if (hit) rows.push(...hit.rows);
      let reminder = "";
      for (const row of rows) {
        if (row.benefit && !row.benefit.isCurrent()) break;
        const rolled = isNumericRow(row) ? await readTotal(row, options) : null;
        if (isNumericRow(row) && !rolled) {
          void showSummary(lines, options);
          return { ok: true, results };
        }
        if (rolled) {
          if (!row.benefit && pending?.strike && !pending.strike.isCurrent()) break;
          if (row.benefit && !globalScope.TabletopMode.setBenefitUsed(row.benefit, true)) break;
          if (rolled.total > 0 && pending?.strike) reminder ||= moveReminder(pending.strike, row.damageType);
          results.push(rolled);
          if (options.canApply?.() !== false) await applyRow(row, rolled.total, options);
        }
        lines.push(summarizeRow(row, rolled));
      }
      if (reminder) lines.push(reminder);
    }
    void showSummary(lines, options);
    return { ok: true, results };
  }

  const running = new Set();
  async function run(steps, options = {}) {
    const normalized = normalize(steps, options.spellCast?.spellLevel, options.builtInSpell === true);
    if (!normalized?.length) return { ok: false, reason: "invalid-steps", results: [] };
    const resolved = options.spellCast ? resolveSpellSteps(normalized, options.spellCast) : normalized;
    if (!resolved) return { ok: false, reason: "invalid-steps", results: [] };
    const key = options.key ?? options.trigger;
    if (key && running.has(key)) return { ok: false, reason: "busy", results: [] };
    if (key) running.add(key);
    try {
      const target = await pickHealingTarget(normalized, options);
      if (!target || options.canApply?.() === false) return { ok: false, reason: "canceled", results: [] };
      const plans = buildPlan(resolved, options);
      const usedOnce = new Set();
      const rows = plans.flatMap(item => [...checkRows(item), ...effectRows(item, target, usedOnce)]);
      if (!canRollRows(rows)) return { ok: false, reason: "invalid-expression", results: [] };
      const ammoBlocker = globalScope.TabletopActions?.getAttackAmmoBlocker?.(resolved);
      if (ammoBlocker) {
        globalScope.AppDialog?.notify?.(ammoBlocker, { tone: "warning" });
        return { ok: false, reason: "ammunition", results: [] };
      }
      // 單次職業動作先收齊手擲結果才扣資源。目標豁免另列 DC，不替外部目標擲骰。
      if (options.directEffect) {
        const { check } = plans[0];
        const hasSave = check.kind === "target-save" && check.dc !== null;
        const index = hasSave ? 1 : 0;
        const row = rows[index];
        if (plans.length !== 1 || (!hasSave && check.kind !== "direct")
          || rows.length !== index + 1 || !row.expression) {
          return { ok: false, reason: "invalid-expression", results: [] };
        }
        if ((row.kind === "healing" || options.rollDamage) && !globalScope.DiceRoller?.isEnabled?.()) {
          const total = await manualTotal(row, options);
          if (!Number.isSafeInteger(total)) return { ok: false, reason: "canceled", results: [] };
          rows[index] = { ...row, fixed: Math.max(row.min, total), expression: undefined };
        }
      }
      const commit = await options.commit?.(target);
      if (commit === false || commit?.ok === false) return { ok: false, reason: "commit", results: [] };
      if (plans.some((item, index) => needsOutcome(item, index, plans, target, options))
        || rows.some(row => row.expression && (row.target === "self" || row.kind === "healing") && !globalScope.DiceRoller?.isEnabled?.())
        || rows.some(row => row.target === "self" && row.kind === "damage")) {
        return await runStaged(plans, options, target);
      }
      for (const { step } of plans) {
        if (globalScope.TabletopActions?.spendAttackAmmo?.(step.check) === false) return { ok: false, reason: "ammunition", results: [] };
      }
      return present(rows, options);
    } finally {
      if (key) running.delete(key);
    }
  }

  globalScope.TabletopResolution = Object.freeze({ MAX_STEPS, MAX_REPEATS, CANTRIP_TIERS, normalize, describeSteps,
    resolveSpellSteps, present, run, applyEffect, createHealingTargetControl, rollTurnDamage, rollUnarmedDamage });
})(typeof window !== "undefined" ? window : globalThis);
