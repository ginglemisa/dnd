(function attachTabletopResolution(globalScope) {
  "use strict";

  const MAX_STEPS = 8;
  const MAX_REPEATS = 20;
  const CANTRIP_TIERS = Object.freeze([5, 11, 17]);
  const abilities = ["str", "dex", "con", "int", "wis", "cha"];
  const abilityLabels = { str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" };
  const kindLabels = { damage: "傷害", healing: "治療量", "temporary-hp": "臨時 HP", bonus: "加值", penalty: "減值", reduction: "減傷", value: "數值", manual: "手動處理" };
  const REPORT_TOTAL = "把總值報給 DM，確認有沒有命中";
  const withoutReport = detail => (detail || "").split("；").filter(part => part !== REPORT_TOTAL).join("；");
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

  // beast 是變形後的野獸攻擊，數值由呼叫端提供，自訂內容不能指定。
  function isCheck(check, beast = false) {
    const { kind } = check || {};
    if (kind === "direct") return hasFields(check, ["kind"]);
    if (kind === "attack") {
      return hasFields(check, ["kind", "attack", "mode", "ability", "hand", "bonus"])
        && (member("weapon", "unarmed", "spell")(check.attack) || (beast && check.attack === "beast"))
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

  function isAdd(add, classAction = false) {
    if (!hasFields(add, ["source", "ability", "classId"])) return false;
    switch (add.source) {
      case "ability": return isAbility(add.ability) && !own(add, "classId");
      case "half-class-level":
      case "class-level": return (classAction || add.source === "class-level") && !own(add, "ability")
        && typeof add.classId === "string" && /^[a-z][a-z0-9-]{0,79}$/.test(add.classId);
      case "spellcasting":
      case "proficiency": return !own(add, "ability") && !own(add, "classId");
      default: return false;
    }
  }

  function isEffect(effect, check, spellLevel, classAction) {
    if (classAction && effect?.kind === "temporary-hp" && own(effect, "fixed")) {
      return !check && hasFields(effect, ["kind", "fixed", "target"]) && member("choice", "self")(effect.target) && isInteger(effect.fixed, 0, 999);
    }
    // 倍率只限顯示其他生物獲得的臨時 HP。只有指定自身的能力可直接套用，其他能力須由玩家選擇對象。
    if (effect?.kind === "bonus" || effect?.kind === "penalty" || effect?.kind === "reduction" || (classAction && effect?.kind === "temporary-hp")) {
      const canChoose = effect.kind === "temporary-hp" && !own(effect, "multiplier");
      const reduction = effect.kind === "reduction";
      return classAction && !check && hasFields(effect, ["kind", "formula", "target", "multiplier", "add", "min"])
        && Boolean(readExtraDice(effect.formula)) && optional(effect, "target", value => value === "display" || (canChoose && member("choice", "self")(value)))
        && optional(effect, "min", value => value === 1 && (reduction || (canChoose && effect.target === "self")))
        && optional(effect, "add", add => isAdd(add, true) && (reduction && add.source === "ability"
          || canChoose && ["ability", "class-level", "half-class-level"].includes(add.source)))
        && optional(effect, "multiplier", value => effect.kind === "temporary-hp" && value === 2);
    }
    if (!hasFields(effect, ["kind", "formula", "fixed", "add", "target", "damageType", "text", "min"])) return false;
    if (effect.kind === "manual") return hasFields(effect, ["kind", "text"]) && isText(effect.text, 400) && Boolean(effect.text.trim());
    if (!own(kindLabels, effect.kind) || (effect.kind === "value" && !isInteger(spellLevel, 0, 9))) return false;
    const formula = own(effect, "formula");
    const fixed = own(effect, "fixed");
    const weapon = check?.kind === "attack" && member("weapon", "unarmed", "beast")(check.attack);
    return (formula !== fixed || (!formula && !fixed && weapon && effect.kind === "damage" && !own(effect, "add")))
      && optional(effect, "formula", isDiceFormula)
      && optional(effect, "fixed", value => isInteger(value, 0, 999))
      && optional(effect, "add", add => isAdd(add, classAction))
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

  // 結算只接受已代入的數字或骰式。作品尚未掛載時先驗證步驟形狀，算式由作品驗證器核對。
  function materialize(steps, spellLevel, evaluate) {
    if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) return null;
    const resolved = [];
    for (const step of steps) {
      if (!isRecord(step)) return null;
      const row = { ...step };
      for (const [field, key] of [["check", "dcFormula"], ["effect", "amountFormula"]]) {
        const source = step[field];
        if (!isRecord(source) || !own(source, key)) continue;
        // 編輯器傳入的是顯示名稱，可能比存檔的編號長。存檔 120 字的上限由公式引擎檢查。
        if (!isText(source[key], 480) || !source[key].trim()) return null;
        const dc = field === "check";
        if (dc ? own(source, "dc") : own(source, "formula") || own(source, "fixed")) return null;
        const value = evaluate ? evaluate(source[key], dc) : 1;
        if (value == null) return null;
        row[field] = { ...source, [dc ? "dc" : typeof value === "string" ? "formula" : "fixed"]: value };
        delete row[field][key];
      }
      resolved.push(row);
    }
    return normalize(resolved, spellLevel);
  }
  function normalizeUser(steps, spellLevel) {
    if (!Array.isArray(steps) || !steps.some(step => step?.check?.dcFormula !== undefined || step?.effect?.amountFormula !== undefined)) {
      return normalize(steps, spellLevel);
    }
    return materialize(steps, spellLevel) && cloneFrozen(steps);
  }

  function normalizeClassAction(steps) {
    return normalize(steps, undefined, false, true);
  }

  function normalize(steps, spellLevel, builtInSpell = false, classAction = false, beast = false) {
    // 內建法術已把重複的射線展開成逐擊判定，自創內容仍依原始步驟上限檢查。
    if (!Array.isArray(steps) || steps.length > (builtInSpell ? MAX_REPEATS : MAX_STEPS)) return null;
    const fields = ["label", "detail", "check", "effect", "when", "onSuccess", "scaling"];
    if (builtInSpell) fields.push("sharePreviousSave", "halveOnMiss", "maximize", "repeatLabel", "bonusDieOn");
    for (const [index, step] of steps.entries()) {
      if (!hasFields(step, fields)
        || !optional(step, "label", value => isText(value, 160))
        || !optional(step, "detail", value => isText(value, 600))
        || !optional(step, "repeatLabel", value => isText(value, 40))
        || !optional(step, "bonusDieOn", value => isInteger(value, 2, 20))
        || !optional(step, "check", check => isCheck(check, beast))
        || !optional(step, "effect", value => isEffect(value, step.check, spellLevel, classAction))
        || (!step.effect && (!step.check || step.check.kind === "direct"))
        || !optional(step, "onSuccess", member("half", "none"))
        || !optional(step, "scaling", value => isScaling(value, step, spellLevel))) return null;
      if (step.halveOnMiss && (step.check?.kind !== "direct" || step.effect?.kind !== "damage" || !step.effect.formula)) return null;
      if (own(step, "maximize") && (step.maximize !== true || step.effect?.kind !== "damage")) return null;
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
      case "half-class-level":
      case "class-level": {
        const level = globalScope.getCharacterClassEntries?.().find(entry => entry.classId === add.classId)?.level;
        return level == null ? null : add.source === "half-class-level" ? Math.floor(level / 2) : level;
      }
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

  function readCheck(check, attack, numbers, { hideAttackMode, title = "", flurry, chained, saveDisadvantage, turnSaveNote } = {}) {
    if (!check || check.kind === "direct") return { kind: "direct" };
    if (check.kind === "attack") {
      const alternative = check.attack === "spell" && !numbers.lockAttack && isAbility(check.ability) && check.ability !== numbers.ability
        ? globalScope.getSpellCastingBreakdown?.(check.ability, { sources: globalScope.TabletopMode?.getEffectSources?.() })
        : null;
      const bonus = numberFrom(check.bonus ?? (check.attack === "spell" ? alternative?.attack.total ?? numbers.attackBonus : attack?.attackBonus));
      const type = { weapon: "武器", unarmed: "徒手", spell: "法術" }[check.attack] || "";
      const distance = hideAttackMode ? "" : ({ melee: "近戰", ranged: "遠程" }[check.mode || attack?.mode] || "");
      // 擲 d20 時還不知道有沒有打中，名稱寫「命中檢定」。徒手都是近戰，不另外標。
      const source = check.attack === "unarmed" ? type : distance + type;
      const reminders = !hideAttackMode && (check.mode || attack?.mode) === "melee"
        ? (globalScope.TabletopMode?.getActiveStateChoices?.() || []).filter(item => item.enabled && item.choice.meleeHit)
          .map(item => item.source.label + "：" + item.choice.detail) : [];
      if (!chained?.marked && !globalScope.DiceRoller?.isEnabled?.() && globalScope.TabletopSpells?.getMarkAdvantage?.()) {
        reminders.push("精準追獵：攻擊標記目標時有優勢，若另有劣勢則抵銷");
      } else if (!globalScope.DiceRoller?.isEnabled?.() && globalScope.TabletopSpells?.getGlowAdvantage?.()) {
        reminders.push("閃耀斬：打被照亮的目標擲 2 顆取高，同時有劣勢就擲 1 顆");
      }
      return { kind: check.kind, bonus, attackLabel: distance + type + "攻擊", damageLabel: source + kindLabels.damage, label: source + "命中檢定",
        // 標題已有武器名稱，或已寫明是疾風連擊的哪一擊時不再寫一次。
        detail: parts(!flurry && !title.includes(attack?.label) && attack?.label, attack?.unarmedEffects?.reachBonus && `觸及 ${attack.unarmedEffects.reach} 呎`,
          REPORT_TOTAL, ...reminders) };
    }
    const dc = readDc(check.dc, numbers);
    const dcText = check.dc ? (dc === null ? "請確認豁免或檢定 DC" : "DC " + dc) : "";
    if (check.kind === "target-save") {
      const label = check.abilities.map(ability => abilityLabels[ability]).join("／");
      return { kind: check.kind, dc, label: "目標" + label + "豁免",
        detail: parts(check.abilities.length > 1 && "由目標選擇屬性", dcText, saveDisadvantage ? "豁免有劣勢" : turnSaveNote) };
    }
    const mode = globalScope.TabletopMode;
    const field = check.skill ? "skill-" + check.skill : check.ability + "-mod";
    const base = numberFrom(check.bonus ?? (check.kind === "self-save" ? mode?.getTabletopSaveValue?.(check.ability)
      : check.skill ? mode?.getDruidEffectiveValue?.(field, fieldValue(field)) : currentAbility(check.ability)));
    const extra = check.kind === "check" && !check.skill && check.bonus === undefined
      && globalScope.getClassAbilityCheckBonus?.(check.ability, mode?.getMagicEffects?.());
    const bonus = base === null ? null : base + (extra?.total || 0);
    const label = (check.skill || abilityLabels[check.ability]) + (check.kind === "self-save" ? "豁免" : "檢定");
    const alternate = check.kind === "check" && mode?.getCheckDieMinimum?.(check.skill ? globalScope.CharacterSkillAbilities?.[check.skill] : check.ability, check);
    const note = alternate && `${alternate.label}可將原骰視為至少 ${alternate.minimum}，總值至少 ${alternate.minimum + bonus}`;
    const replacement = alternate && check.skill && mode.hasCurrentClassFeature?.("rogue-reliable-talent") ? alternate : null;
    const floor = mode?.getCheckTotalMinimum?.(check.kind === "self-save" ? "save:" + check.ability
      : check.skill ? globalScope.CharacterSkillAbilities?.[check.skill] : check.ability) || null;
    return { kind: check.kind, bonus, dc, label, alternate: replacement, floor, ...(check.skill && { skill: check.skill }),
      detail: parts(dcText, extra?.rows?.map(row => row.label + " +" + row.value).join("、"), bonus !== null && note, floor && `${floor.label}：總值低於 ${floor.total} 時可改用 ${floor.total}`) };
  }

  function buildPlan(steps, options) {
    const numbers = getCastingNumbers(options.numbers);
    return steps.map((step, index) => {
      const readAttack = () => getAttack(step.check, step.effect, options, numbers);
      const attack = step.check?.kind === "attack" ? readAttack() : null;
      const check = readCheck(step.check, attack, numbers, options);
      const effect = step.effect;
      // 只有明寫數值的傷害與治療可套用法術加值。未指定數值的武器／徒手攻擊沿用攻擊來源。
      const modifiers = effect && (effect.formula || effect.fixed !== undefined)
        ? (options.spellOutcomeModifiers || []).filter(modifier => (modifier.kind || "damage") === effect.kind
          && (!modifier.requiresRoll || effect.formula)
          && (!modifier.damageType || modifier.damageType === effect.damageType)
          && (!modifier.requiredTag || (modifier.requiredTag === "restores-hit-points" && effect.kind === "healing")))
        : [];
      const named = name => [step.label || name || kindLabels[effect?.kind] || "結算", step.repeatLabel].filter(Boolean).join("｜");
      const label = named(check.label);
      // 視窗標題與命中後的其他效果說的是整個攻擊，不是那次檢定。
      const heading = named(check.attackLabel || check.label);
      // 內建法術的攻擊與命中傷害分開列出（例如以施法屬性使用武器）。其他附帶效果仍各自結算。
      const linkedDamage = options.builtInSpell && check.kind === "attack" && steps.some(next =>
        next.when?.step === index && next.when.result === "hit" && !next.check && next.effect?.kind === "damage");
      const spellWeapon = linkedDamage && step.check.attack === "weapon" ? options.spellWeapon : null;
      // 多次攻擊中途耗掉最後一次能力，後續各擊依然要確認命中與重擊。
      const damagingAttack = check.kind === "attack" && (effect?.kind === "damage" || linkedDamage);
      const d20 = member("attack", "check", "self-save")(check.kind) ? getD20Context(step, spellWeapon || attack, numbers) : null;
      const confirmAttack = damagingAttack && (options.confirmAttack || needsD20Choice("attack", options.attackAdvantage, d20));
      const fighter = damagingAttack ? fighterAttack(step.check.attack, attack, readAttack) : null;
      const spellSave = check.kind === "self-save" && (options.spellCast || options.builtInSpell)
        && globalScope.TabletopMode?.getSpellResistance?.();
      return { step, label, heading, check, d20, attack, readAttack, fighter, spellWeapon, linkedDamage, confirmAttack, spellSave, modifiers, added: addValue(effect?.add, numbers),
        advantage: step.check?.kind === "attack" && (options.attackRoll === "advantage"
          || Boolean(options.attackAdvantage && step.check.attack === "spell")),
        attackFeature: step.check?.kind === "attack" ? options.attackFeature : null, offTurn: Boolean(options.offTurn), flurry: Boolean(options.flurry), chained: options.chained,
        sharesSaveWithNext: steps[index + 1]?.sharePreviousSave,
        maximizeDamage: Boolean(step.maximize || options.maximizeDamage) && effect?.kind === "damage" && effect.target !== "self",
        halfOnAvoid: Boolean(options.halfOnAvoid) && effect?.kind === "damage" && effect.target !== "self",
        maximizeHealing: effect?.kind === "healing" && options.maximizeHealing || "" };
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
      Number.isFinite(maximum) && maximizeHealing + "：治療骰取最大值", effect.text), values };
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

  // undo 是同一次施法先前的復原紀錄，復原時一起回到施法前。
  function applyEffect(kind, amount, { target = "display", sourceLabel = "", trigger, undo, spellDamage } = {}) {
    if (target !== "self" || amount === 0) return { ok: true, restoredHp: 0 };
    if (!isInteger(amount, 1, Number.MAX_SAFE_INTEGER)) return { ok: false };
    const mode = globalScope.TabletopMode;
    if (kind === "healing") return mode?.restoreHitPoints?.(amount, { sourceLabel, undo }) ?? { ok: false };
    if (kind === "temporary-hp") return mode?.grantTemporaryHitPoints?.(amount, { sourceLabel }) ?? { ok: false };
    if (kind === "damage") return mode?.applyLifeOperation?.("damage", amount, { trigger, spellDamage }) ?? { ok: false };
    return { ok: true };
  }

  const hasChoice = steps => Array.isArray(steps) && steps.some(step => step.effect?.target === "choice");
  const optionalTemporaryHp = steps => steps.length === 1 && steps[0].effect?.kind === "temporary-hp" && steps[0].effect.target === "choice";

  let targetPickerCount = 0;

  // 自己、他人等對象用並排按鈕直接選。預設不選，避免誤套用在自己身上。
  function createTargetPicker(question, choices, selected = "") {
    const { document } = globalScope;
    const element = document.createElement("fieldset");
    element.className = "tabletop-target-picker";
    const legend = document.createElement("legend");
    legend.textContent = question;
    const row = document.createElement("div");
    row.className = "tabletop-target-picker__options";
    element.append(legend, row);
    const name = "tabletop-target-" + ++targetPickerCount;
    const add = (value, label, disabled = false) => {
      const option = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio";
      Object.assign(input, { name, value, disabled, checked: value === selected });
      input.dataset.stateTransient = "true";
      const text = document.createElement("span");
      text.textContent = label;
      option.append(input, text);
      row.append(option);
    };
    choices.forEach(choice => add(...choice));
    const current = () => row.querySelector("input:checked");
    return { element, add, get value() { return current()?.value || ""; },
      focus: () => (current() || row.querySelector("input:not(:disabled)"))?.focus() };
  }

  function createHealingTargetControl(steps) {
    if (!hasChoice(steps)) return null;
    const temporary = optionalTemporaryHp(steps);
    const picker = createTargetPicker(temporary ? "這次給誰臨時 HP？" : "這次治療誰？",
      [["self", "自己"], ["display", "他人"], ...(temporary ? [["skip", "不給予"]] : [])]);
    return { element: picker.element, add: picker.add, focus: picker.focus, read: () => picker.value || null };
  }

  async function pickHealingTarget(steps, options) {
    if (options.directEffect && steps.length === 1 && steps[0].effect?.target === "self") return "self";
    if (!hasChoice(steps)) return "display";
    const temporary = options.directEffect && optionalTemporaryHp(steps);
    if (temporary && options.healingTarget === "skip") return "skip";
    if (member("self", "display")(options.healingTarget)) return options.healingTarget;
    return globalScope.AppDialog?.showContent?.({
      title: options.title,
      message: temporary ? "這次給誰臨時 HP？" : "這次治療誰？",
      trigger: options.trigger,
      cancelLabel: "取消",
      actions: [{ label: "自己", value: "self" }, { label: "他人", value: "display" },
        ...(temporary ? [{ label: "不給予臨時 HP", value: "skip" }] : [])]
    });
  }

  function reportedHalf(total) {
    return Math.floor(Math.max(0, total) / 2);
  }

  function checkRows(item) {
    const { check, label } = item;
    if (check.kind === "direct") return [];
    // 祝福術只加在自己的攻擊檢定與豁免。
    const blessing = member("attack", "self-save")(check.kind) ? globalScope.TabletopMode?.getBlessing?.() : null;
    const row = { label: [check.label, item.step.repeatLabel].filter(Boolean).join("｜"), detail: parts(check.detail, blessing?.note), check: check.kind,
      ...(item.advantage ? { advantage: true } : {}), ...(blessing ? { bonusDie: blessing } : {}) };
    if (item.spellSave && !globalScope.DiceRoller?.isEnabled?.()) {
      row.detail = parts(row.detail, item.spellSave.name + "：豁免有優勢，同時有劣勢則抵銷");
    }
    if (check.kind === "target-save") return [row];
    if (check.bonus === null) return [{ ...row, detail: parts(row.detail, "缺少數值，請手動擲骰") }];
    const displayLabel = label === row.label ? label : label + "｜" + check.label;
    const expression = check.kind === "self-save" ? globalScope.TabletopMode?.saveExpression?.(check.bonus) : "";
    return [{ ...row, label: displayLabel, expression: expression || "1d20" + suffix(check.bonus) + (blessing?.formula || "") }];
  }

  function effectRows(item, target, usedOnce, outcome = null, strikeType = "") {
    const { step, check, heading: label } = item;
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
      const attackDamage = check.damageLabel && effect.kind === "damage" && !step.label && !value.label;
      const heading = attackDamage ? [check.damageLabel, step.repeatLabel] : (value.label || label).split("｜");
      const kindLabel = effect.kind === "healing" && heading.includes("治療") ? "治療" : kindLabels[effect.kind];
      // 攻擊附加的傷害已有能力名稱與類型，不再寫「傷害」。
      const namedDamage = effect.kind === "damage" && value.label && typeLabel;
      const resultLabel = [...new Set([...heading, !attackDamage && !namedDamage && kindLabel, typeLabel].filter(Boolean))].join("｜");
      return {
        ...value, label: resultLabel, detail: parts(condition, note), damageType: type,
        min: effect.min ?? 0,
        ...(effect.multiplier ? { multiplier: effect.multiplier } : {}),
        ...(step.halveOnMiss || (outcome === "miss" && item.halfOnAvoid) ? { halveOnMiss: true } : {}),
        ...(!outcome && item.halfOnAvoid && step.check?.attack === "spell" ? { onMiss: "half" } : {}),
        ...(item.maximizeDamage && value.expression ? { maximize: true } : {}),
        ...(step.sharePreviousSave ? { sharePreviousSave: true } : {}),
        ...(step.bonusDieOn && value.expression ? { bonusDieOn: step.bonusDieOn } : {}),
        target: actualTarget, kind: effect.kind, onSuccess: item.sharesSaveWithNext ? undefined : step.onSuccess, outcome
      };
    });
  }

  // 雷霆萬鈞：重擊加倍骰數後才取最大值，未命中減半也以最大值計算。
  function maximizeRow(row) {
    const maximum = row.maximize && row.expression ? globalScope.SpellCatalog.getExpressionMaximum(row.expression) : null;
    if (!Number.isFinite(maximum)) return row;
    const total = Math.max(row.min ?? 0, maximum);
    const { expression, halveOnMiss, ...rest } = row;
    return { ...rest, fixed: halveOnMiss ? reportedHalf(total) : total,
      detail: parts(row.detail, `${expression} 取最大值${halveOnMiss ? ` ${total}，未命中減半` : ""}`) };
  }

  function summarizeRow(row, result = null) {
    row = maximizeRow(row);
    const amount = result?.equation ?? row.expression ?? row.fixed;
    const half = row.evasion ? row.evasion + "，失敗減半 " + reportedHalf(result?.total ?? row.fixed)
      : row.halveOnMiss && !result ? "未命中時傷害減半（向下取整）"
      : row.sharePreviousSave ? "豁免成功時，兩項傷害合計減半（向下取整）"
      : row.onSuccess === "half" && (result || Number.isFinite(row.fixed))
      ? "成功減半 " + reportedHalf(result?.total ?? row.fixed)
      : row.onSuccess === "half" ? "成功時減半（向下取整）"
      : row.onMiss === "half" ? result || Number.isFinite(row.fixed) ? "未命中減半 " + reportedHalf(result?.total ?? row.fixed) : "未命中時減半（向下取整）" : "";
    return parts(row.label + (amount === undefined || amount === null ? "" : " " + amount), row.detail, half);
  }

  // 玩家要報給 DM 的是總值，在結果清單中加粗。
  function resultLine(row, result) {
    if (result?.byHand) {
      const text = summarizeRow(row);
      const { expression } = maximizeRow(row);
      const start = expression ? text.indexOf(expression, row.label.length) : -1;
      return start < 0 ? text : { text, strong: [start, start + expression.length] };
    }
    const text = summarizeRow(row, result);
    if (!result?.equation || !Number.isFinite(result.total)) return text;
    const total = String(result.total);
    const offset = result.equation.lastIndexOf(total);
    const start = text.indexOf(result.equation, row.label.length) + offset;
    return offset < 0 || start < row.label.length ? text : { text, strong: [start, start + total.length] };
  }

  // 「你的 HP：30 → 38（已更新）」。before 是使用前的 HP，healed 表示這次有治療自己，已滿時也要說明。
  function describeOwnHp(before, healed = false) {
    const { currentHp, maximumHp } = globalScope.TabletopMode?.getLifeStatus?.() || {};
    if (!Number.isInteger(before) || !Number.isInteger(currentHp)) return "";
    return before !== currentHp ? `你的 HP：${before} → ${currentHp}（已更新）`
      : healed && maximumHp > 0 && currentHp >= maximumHp ? `你的 HP：${currentHp}（已滿）` : "";
  }

  // 施法與能力造成的變化列在結果後面。法術自行帶入 hpBefore，其他能力只在治療自己時由 run 補上。
  const healsSelf = row => row.kind === "healing" && row.target === "self";
  const castNotes = (options, rows) => [describeOwnHp(options.hpBefore, rows.some(healsSelf)), ...(options.notes || [])].filter(Boolean);

  // 清單先列結果，消耗與提醒放在下面。lines 可以是文字、指定粗體範圍的 { text, strong }，
  // 或一項能力的 { title, text, details }，名稱粗體，說明列在下一層。
  function showSummary(rows, options, extra = []) {
    const document = globalScope.document;
    const lines = [...rows, ...extra].filter(Boolean);
    if (!lines.length || !document || !globalScope.AppDialog?.showContent) return;
    const content = document.createElement("div");
    content.className = "tabletop-result-summary";
    const list = document.createElement("ul");
    for (const line of lines) {
      const item = document.createElement("li");
      const { text, strong, title, details } = typeof line === "string" ? { text: line } : line;
      if (title) {
        const name = document.createElement("strong");
        name.textContent = title;
        item.append(name, "：" + text);
      } else if (strong) {
        const emphasis = document.createElement("strong");
        emphasis.textContent = text.slice(...strong);
        // 總值和前面的等號同進退，不單獨折到下一行。
        const start = text.slice(0, strong[0]).endsWith("= ") ? strong[0] - 2 : strong[0];
        const unit = document.createElement("span");
        unit.className = "tabletop-result-total";
        unit.append(text.slice(start, strong[0]), emphasis);
        item.append(text.slice(0, start), unit, text.slice(strong[1]));
      } else item.textContent = text;
      if (details?.length) {
        const nested = document.createElement("ul");
        for (const detail of details) {
          const entry = document.createElement("li");
          entry.textContent = detail;
          nested.append(entry);
        }
        item.append(nested);
      }
      list.appendChild(item);
    }
    content.append(list);
    if (options.summary) {
      const note = document.createElement("p");
      note.textContent = options.summary;
      content.append(note);
    }
    const followup = options.createFollowup?.(options.rolledEntries || [], { staged: true, resolved: Boolean(options.rolledEntries), ...options.attackResult });
    if (followup) content.append(followup);
    if (!options.createFollowup && options.rolledEntries) {
      const bonus = globalScope.TabletopWarlock?.patron?.damageChoice(options.rolledEntries.filter(entry => entry.row.spellDamage));
      if (bonus) content.append(bonus.root);
    }
    return globalScope.AppDialog.showContent({ title: options.title || "結算結果", content, confirmLabel: "完成", trigger: options.trigger });
  }

  // 休息的結果：幾句話用 toast，太長就用視窗逐項列出，方便對照。
  function report(title, lines, { trigger } = {}) {
    lines = lines.filter(Boolean);
    const text = lines.join("");
    if (globalScope.AppDialog.isLongMessage(text)) return showSummary(lines, { title, trigger });
    globalScope.AppDialog.notify(text, { tone: "success" });
  }

  function applyRow(row, amount, options) {
    const finalAmount = row.evasion || (row.outcome === "success" && row.onSuccess === "half") ? reportedHalf(amount) : amount;
    const applyAdditional = () => {
      const note = options.onApplyEffect?.(row, finalAmount, options.undo);
      if (note) (options.notes ||= []).push(note);
    };
    if (row.target !== "self") {
      if (row.kind === "damage" && finalAmount > 0) globalScope.TabletopVeil?.end("造成傷害", { undo: options.undo });
      applyAdditional();
      if (row.kind === "healing" && finalAmount > 0) return options.onHealOther?.();
      return;
    }
    const spellDamage = row.kind === "damage" && Boolean(options.spellCast || options.builtInSpell);
    const result = applyEffect(row.kind, finalAmount, { target: row.target, sourceLabel: options.sourceLabel, trigger: options.trigger, undo: options.undo, spellDamage });
    const verify = status => {
      applyAdditional();
      if (status?.defenseNote) row.detail = parts(row.detail, status.defenseNote);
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
    rows = rows.map(maximizeRow);
    const dice = globalScope.DiceRoller;
    const rollRows = rows.filter(isNumericRow);
    const notes = rows.filter(row => !isNumericRow(row)).map(row => summarizeRow(row));
    if (!canRollRows(rollRows)) return { ok: false, reason: "invalid-expression", results: [] };
    if (rollRows.length && dice?.isEnabled?.()) {
      const { createFollowup } = options;
      const changes = options.hpBefore === undefined ? null : globalScope.document?.createElement("div");
      const status = changes && globalScope.document.createElement("div");
      const result = dice.rollExpressionsInModal(rollRows, { ...options, summary: parts(options.summary, ...notes).replace(/。；/gu, "。"),
        renderFollowup: !createFollowup && !changes ? null : ((results, onTotal) => {
          const followup = createFollowup?.(rollRows.map((row, index) => ({ row, result: results[index] })), { onTotal });
          if (!changes) return followup;
          changes.className = "tabletop-spell-changes";
          status.setAttribute("role", "status");
          changes.append(status, ...(followup ? [followup] : []));
          return changes;
        }) });
      if (!result?.ok) return result;
      rollRows.forEach((row, index) => applyRow(row, result.results[index].total, options));
      // 套用後才知道實際恢復多少。
      if (changes) {
        const list = globalScope.document.createElement("ul");
        list.append(...castNotes(options, rollRows).map(line => {
          const item = globalScope.document.createElement("li");
          item.textContent = line;
          return item;
        }));
        if (list.children.length) status.append(list);
        else if (changes.children.length > 1) status.remove();
        else changes.remove();
      }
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
    const manual = rollRows.some(row => row.advantage) ? ["本次攻擊有優勢，擲 2 顆取高。"] : [];
    const closed = showSummary(rows.map(row => resultLine(row, byHand)), options, [...manual, ...castNotes(options, rollRows.filter(row => Number.isSafeInteger(row.fixed)))]);
    options.onFinish?.(closed);
    return { ok: true, results };
  }

  // 「擲 1d20，加 7」骰子和加值分開寫，不必看懂骰式。
  function describeHandRoll(expression, d20Choice) {
    const terms = String(expression || "").replace(/\s+/g, "").match(/[+-]?[^+-]+/g) || [];
    const dice = terms.filter(term => /d/i.test(term));
    if (d20Choice && dice[0] === "1d20") dice[0] = "2d20 " + d20Choice;
    const modifier = terms.filter(term => !/d/i.test(term)).reduce((sum, term) => sum + Number(term), 0);
    if (!dice.length || !Number.isFinite(modifier)) return "";
    return [`擲 ${dice.join("").replace(/^\+/, "")}`, modifier && `${modifier < 0 ? "減" : "加"} ${Math.abs(modifier)}`].filter(Boolean).join("，");
  }

  function describeManualRoll(expression, multiplier, d20Choice) {
    const roll = describeHandRoll(expression, d20Choice);
    return roll && `${roll}，${multiplier ? `輸入擲出的點數，系統會乘以 ${multiplier}` : "輸入總值"}。`;
  }

  // 擲骰關閉時，命中和傷害由玩家自己擲、自己報給 DM，網站只列骰式，不問總值。
  // 會改自己 HP 的骰子仍要輸入總值，見 readTotal。
  const byHand = Object.freeze({ byHand: true });
  const diceEnabled = () => Boolean(globalScope.DiceRoller?.isEnabled?.());

  // 用預兆換掉的 d20 已知點數，直接代入。
  function describeHandAttack(row, replacement) {
    if (!replacement) return { ...byHand, instruction: describeHandRoll(row.expression, row.d20Choice) };
    const terms = row.expression.replace(/^1d20/, String(replacement.value));
    return { ...byHand, values: [replacement.value], instruction: "總值 " + terms.replace(/([+-])/g, " $1 ") };
  }

  async function manualTotal(row, options, isCheckRoll = false, plan = null) {
    const added = plan?.added || 0;
    const dice = ((options.rollDamage && (row.kind === "damage" || row.kind === "healing"))
      || (options.directEffect && ["bonus", "penalty", "temporary-hp", "reduction"].includes(row.kind)))
      && readExtraDice(plan?.step.effect.formula ?? row.expression);
    const minimum = row.kind === "temporary-hp" ? row.min || 0 : 0;
    const instruction = describeManualRoll(row.expression, row.multiplier, row.d20Choice);
    const lowerBound = isCheckRoll && getD20Minimum();
    return globalScope.AppDialog?.requestNumber?.({
      title: options.title || "結算",
      message: parts(row.label, !instruction && row.expression, minimum && `總值至少 ${minimum} 點`, !instruction && row.multiplier && "輸入擲出的點數，系統會乘以 " + row.multiplier, row.detail,
        lowerBound && `${lowerBound.label}可將低於 ${lowerBound.d20Minimum} 的 d20 視為 ${lowerBound.d20Minimum}，請計入總值`),
      ...(instruction && { hint: instruction }),
      inputLabel: "手動擲骰總值",
      min: dice ? Math.max(minimum, dice.count + added) : isCheckRoll ? -999 : 0,
      max: dice ? Math.max(minimum, dice.count * Number(dice.sides) + added) : 99999,
      trigger: options.trigger,
      cancelLabel: "取消",
      confirmLabel: "確定"
    });
  }

  async function readTotal(row, options, isCheckRoll = false) {
    row = maximizeRow(row);
    if (Number.isSafeInteger(row.fixed)) return globalScope.DiceRoller?.recordFixedResult?.(row.fixed, row.label)
      || { total: row.fixed, equation: String(row.fixed) };
    const result = globalScope.DiceRoller?.rollExpression?.(row.expression, { label: row.label, min: row.min, halveOnMiss: row.halveOnMiss, notify: false, bonusDie: row.bonusDie });
    if (Number.isSafeInteger(result?.total)) return result;
    const manual = await manualTotal(row, options, isCheckRoll);
    if (!Number.isSafeInteger(manual)) return null;
    const total = Math.max(row.min ?? -999, manual);
    if (row.halveOnMiss) return { total: reportedHalf(total), equation: `${total} → ${reportedHalf(total)}（未命中減半）` };
    return { total, equation: String(total) };
  }

  // 能力已使用並擲完骰，此處只決定保留哪一份臨時 HP。即使點數相同，來源也可能不同。
  async function chooseTemporaryHp(row, options) {
    const mode = globalScope.TabletopMode;
    const current = mode.getLifeStatus().temporaryHp;
    const actor = globalScope.WorkspaceCharacters?.getActive?.()?.id;
    const form = "spell-polymorph";
    const sameForm = mode.isStateActive(form) ? mode.captureStateCheck(form) : () => !mode.isStateActive(form);
    const result = await readTotal(row, options);
    if (!result) return { ok: false, reason: "roll-failed", results: [] };
    const message = parts(options.summary, summarizeRow(row, result));
    // 強調點數較高的一邊，一樣多時兩邊都不強調。選哪一份仍由玩家決定。
    const emphasize = better => better ? "primary" : undefined;
    if (result.total <= 0) {
      void showSummary([resultLine(row, result), `保留原有的 ${current} 點臨時 HP。`], options);
    } else if (await globalScope.AppDialog.requestDecision({
      title: options.title, trigger: options.trigger, dismissOnBackdrop: false,
      message: message + "。臨時 HP 不相加，請選擇要保留的來源。",
      actions: [{ value: "keep", label: `保留原有 ${current} 點`, intent: emphasize(current > result.total) },
        { value: "use", label: `改用新得 ${result.total} 點`, intent: emphasize(result.total > current) }]
    }) === "use") {
      if (actor !== globalScope.WorkspaceCharacters?.getActive?.()?.id || !sameForm() || mode.getLifeStatus().temporaryHp !== current
        || !mode.grantTemporaryHitPoints(result.total, { sourceLabel: options.sourceLabel, replace: true }).ok) {
        globalScope.AppDialog.notify(`角色狀態已變更，請手動確認這次獲得的 ${result.total} 點臨時 HP。`, { tone: "warning" });
      }
    }
    return { ok: true, results: [result] };
  }

  function attackDamageType(attack, effect) {
    const explicit = effect?.formula || effect?.fixed !== undefined;
    return (!explicit && attack?.damage?.[0]?.damageType) || effect?.damageType || "";
  }

  function strikeChoices(attack, readAttack, { effect, unarmed, typeChosen } = {}) {
    const useWeapon = !effect?.formula && effect?.fixed === undefined;
    const sacred = useWeapon && attack?.sacredWeapon;
    const onHit = useWeapon && attack?.onHit;
    const strike = unarmed ? attack?.unarmedEffects || globalScope.getUnarmedStrikeEffects?.() : null;
    if (!strike?.types.length && !sacred && !onHit) return null;
    const current = attackDamageType(attack, effect);
    const original = useWeapon ? attack?.originalType || current : current;
    const types = strike?.types.length ? [...new Set([original, ...strike.normalChoices, ...strike.types])]
      : sacred && !typeChosen && current !== "radiant" ? [current, "radiant"] : [];
    const states = sacred ? ["paladin-sacred-weapon"] : strike?.states || [];
    const checks = states.map(id => globalScope.TabletopMode.captureStateCheck(id));
    const actor = globalScope.WorkspaceCharacters?.getActive?.()?.id;
    // 即使同一狀態仍生效，也不可把前一個攻擊來源的骰式帶到本擊。
    const snapshot = JSON.stringify(attack);
    return { ...strike, types, current, original, sacred, onHit, isCurrent: () =>
      actor === globalScope.WorkspaceCharacters?.getActive?.()?.id && checks.every(check => check()) && JSON.stringify(readAttack()) === snapshot };
  }

  function moveReminder(strike, type) {
    const move = strike?.moves?.find(entry => entry.types.includes(type));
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

  // 有些攻擊在目標或自己受創時改用另一組傷害。條件由玩家判斷，預設用一般傷害。
  function damageVariantControl(attack, variants) {
    const label = document.createElement("label");
    label.className = "tabletop-resolution-target";
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    const text = damage => damage.map(part => [part.expression ?? part.fixed, globalScope.getDamageTypeLabel(part.damageType)].filter(Boolean).join(" ")).join("＋");
    const choices = [{ name: "一般傷害", damage: attack.damage }, ...variants];
    choices.forEach((choice, index) => select.add(new Option(choice.name + "：" + text(choice.damage), String(index))));
    label.append("這一擊的傷害", select);
    const element = document.createElement("div");
    const note = document.createElement("p");
    note.textContent = "受創：HP 不超過上限的一半。";
    element.append(label, note);
    return { element, read: () => choices[Number(select.value)].damage };
  }

  // 運動健將和鑽研攻擊也適用於法術攻擊，只有武器與徒手能擴大重擊範圍。
  function fighterAttack(kind, attack, readAttack) {
    const fighter = globalScope.getFighterAttackFeatures?.();
    if (!fighter?.athlete && !fighter?.studied && !fighter?.critical) return null;
    const actor = globalScope.WorkspaceCharacters?.getActive?.()?.id;
    const snapshot = JSON.stringify(attack);
    const expanded = member("weapon", "unarmed")(kind);
    const distance = fighter.athlete && globalScope.TabletopMode.getHalfSpeedText();
    return {
      minimum: expanded ? fighter.minimum : 20,
      source: expanded && fighter.critical?.name,
      onCritical: distance && `${fighter.athlete.name}：現在可移動${distance}，不引發藉機攻擊。`,
      onMiss: fighter.studied && fighter.studied.name + "：下次攻擊時會提醒你。",
      isCurrent() {
        const now = globalScope.getFighterAttackFeatures();
        return actor === globalScope.WorkspaceCharacters?.getActive?.()?.id && now?.level === fighter.level
          && now.subclassId === fighter.subclassId && JSON.stringify(readAttack()) === snapshot;
      }
    };
  }

  // 上一擊留給下一次攻擊的優勢（鑽研攻擊、侵擾）。只留在記憶體，不寫進存檔。還原存檔或換角色會換掉戰鬥狀態，舊的就失效。
  // 網站不記目標與回合，是不是同一個目標、過期了沒有都由玩家在擲骰前判斷。
  let followUps = { isCurrent: () => false, entries: new Map() };

  // text 與 keep 給時限或保留條件不同的能力自訂說明。ask 是只問這一項時的標題與內文。
  function rememberFollowUp(name, target, { text, keep, ask } = {}) {
    if (!followUps.isCurrent()) followUps = { isCurrent: globalScope.TabletopMode.captureCombatCheck(), entries: new Map() };
    followUps.entries.set(name, { name, keep, ask, text: text || `${name}：再攻擊${target}的目標時有優勢，到你的下個回合結束前。` });
  }

  const hasFollowUps = () => followUps.isCurrent() && followUps.entries.size > 0;

  // 詢問擲幾顆的視窗共用。擲出後才算用掉，勾選保留的留到下一次再問。
  function createFollowUpField() {
    if (!hasFollowUps()) return null;
    const { isCurrent, entries } = followUps;
    const shown = [...entries.values()];
    const element = document.createElement("div");
    element.className = "tabletop-cast-form";
    const kept = shown.map(({ name, keep }) => {
      const label = document.createElement("label");
      label.className = "tabletop-cast-form__choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.stateTransient = "true";
      const text = document.createElement("span");
      if (keep) {
        const title = document.createElement("strong");
        const note = document.createElement("small");
        text.className = "tabletop-cast-metamagic__copy";
        [title.textContent, note.textContent] = keep;
        text.append(title, note);
      } else text.textContent = `打別的目標，${name}留到下次再問`;
      label.append(input, text);
      element.append(label);
      return input;
    });
    return {
      element, isCurrent, names: shown.map(entry => entry.name), text: shown.map(entry => entry.text).join("\n"),
      ask: shown.length === 1 ? shown[0].ask : null,
      use() {
        shown.forEach((entry, index) => {
          if (!kept[index].checked && entries.get(entry.name) === entry) entries.delete(entry.name);
        });
      }
    };
  }

  // 每次攻擊只看實際使用的精通。戰術大師替換後，原本的精通（包含劃傷）不再生效。
  function getUsedMasteries({ attack, spellWeapon }, replacement) {
    const masteries = (spellWeapon || attack)?.masteries || [];
    return masteries.length && replacement ? [replacement] : masteries;
  }

  function getMasteryNotes(item, outcome, replacement) {
    const source = item.spellWeapon || item.attack;
    if (!source?.masteries?.length) return [];
    const { mode, abilityModifier } = source;
    // 迅切只改變輕型武器額外攻擊用的動作，和這一擊是否命中無關。順劈限近戰攻擊檢定。
    const applies = name => name === "迅切" || (name === "劃傷" ? outcome === "miss" : outcome === "hit" && (name !== "順劈" || mode !== "ranged"));
    return getUsedMasteries(item, replacement).filter(applies).map(name => {
      const prefix = (replacement ? "戰術大師改用" : "武器精通・") + name;
      if (Number.isInteger(abilityModifier)) {
        if (name === "失衡") return { text: `${prefix}：可要求目標進行體質豁免（DC ${8 + abilityModifier + currentProficiency()}），失敗則倒地。` };
        if (name === "劃傷") {
          const type = globalScope.getDamageTypeLabel?.(source.damage[0]?.damageType) || "";
          const before = prefix + "｜未命中仍造成 ";
          const amount = String(abilityModifier);
          return abilityModifier > 0 ? { row: { label: [prefix, type].filter(Boolean).join("｜"), kind: "damage", target: "display", fixed: abilityModifier },
            text: { text: `${before}${amount} 點${type}傷害`, strong: [before.length, before.length + amount.length] } }
            : { text: `${prefix}：${globalScope.CharacterAbilityLabels?.[source.ability] || "攻擊屬性"}調整值不是正數，這次沒有傷害。` };
        }
      }
      return { name, text: `${prefix}：${globalScope.WEAPON_RULE_DESCRIPTIONS?.mastery?.[name] || "請依精通說明處理。"}` };
    });
  }

  // 兇蠻打手只重擲武器自己的傷害骰。徒手打擊與野獸攻擊不是武器，法術指定的武器攻擊照樣適用。
  function getSavageAttacker({ effect }, attack, spellWeapon) {
    const usesWeaponDice = spellWeapon || (effect?.kind === "damage" && !effect.formula && effect.fixed === undefined);
    return usesWeaponDice && (spellWeapon || attack)?.damage[0]?.expression && globalScope.hasSelectedFeat?.("兇蠻打手")
      ? globalScope.getFeatName?.("兇蠻打手") || "兇蠻打手" : "";
  }

  // 規則可以任選一次，網站採用較高的，兩次的點數都列出來。
  async function readBetterTotal(row, name, options) {
    if (!globalScope.DiceRoller?.isEnabled?.()) {
      return readTotal({ ...row, detail: parts(row.detail, name + "：傷害骰擲兩次，輸入要用的那一次") }, options);
    }
    const first = await readTotal({ ...row, label: row.label + "｜第 1 次" }, options);
    const second = first && await readTotal({ ...row, label: row.label + "｜第 2 次" }, options);
    if (!second) return null;
    return { ...(second.total > first.total ? second : first), note: `${name}：第 1 次 ${first.total}，第 2 次 ${second.total}`
      + (first.total === second.total ? "" : "，採用較高的") };
  }

  // 斬殺者只附加於武器。目標是否已失去 HP、當前回合是否已用過，都由玩家判定。
  function getColossusSlayer() {
    const level = globalScope.getCharacterClassLevel?.("ranger");
    const id = "ranger-hunters-prey-colossus-slayer";
    if (!level || !globalScope.isCharacterClassOptionChecked?.(id)) return null;
    const feature = globalScope.getClassFeatureRules("ranger").find(row => row.id === "ranger-hunters-prey" && level >= row.level);
    const option = feature?.options?.find(row => row.id === id);
    const formula = option && globalScope.getClassValueText("ranger", "colossusSlayerDice", { level });
    if (!formula) return null;
    const sameActor = globalScope.TabletopMode.captureCombatCheck();
    return {
      name: option.name, rule: { sameType: true, formula }, oncePerTurn: true,
      createControl({ critical, expression }) {
        const element = document.createElement("div");
        element.className = "tabletop-attack-benefit";
        const card = createChoiceCard("", ["命中 HP 未滿的生物時，每回合 1 次。", globalScope.TabletopRanger?.getUsedNote(option.name)].filter(Boolean).join("\n"));
        const update = () => { card.title.textContent = `${option.name}：傷害 +${expression()}`; };
        critical.addEventListener("change", update);
        update();
        element.append(card.label);
        return { element, get checked() { return card.input.checked; } };
      },
      isCurrent: () => sameActor() && getColossusSlayer()?.rule.formula === formula
    };
  }

  // 偷襲看武器本身。投擲近戰武器或改用敏捷攻擊都不會賦予靈巧。手填攻擊由玩家確認武器資格。
  function getSneakAttack(attack, readAttack, offTurn) {
    if (!attack || (!attack.manual && !attack.finesse && attack.weaponKind !== "ranged")) return null;
    return createSneakAttack(readAttack, { offTurn, weaponType: attack.weaponDamageType, attack });
  }

  function createSneakAttack(readAttack = () => null, { offTurn = false, weaponType, attack } = {}) {
    const rogue = () => globalScope.getCharacterClassEntries?.().find(entry => entry.classId === "rogue");
    const entry = rogue();
    if (!entry) return null;
    const { level, subclassId } = entry;
    const features = globalScope.getClassFeatureRules("rogue", subclassId).filter(feature => level >= feature.level);
    const feature = features.find(item => item.id === "rogue-sneak-attack");
    const dice = globalScope.getClassProgressionValue("rogue", "sneakAttackDice", level);
    if (!feature || !dice) return null;
    const strike = features.find(item => item.cunningStrike)?.name;
    const effects = features.flatMap(item => item.cunningStrike || []);
    const limit = features.some(item => item.id === "rogue-improved-cunning-strike") ? 2 : 1;
    const readStrikeDc = () => effects.length && globalScope.getClassValueText("rogue", "cunningStrikeDc",
      globalScope.ActionPanel.getClassValueContext("rogue"));
    const dc = readStrikeDc();
    const sameActor = globalScope.TabletopMode.captureCombatCheck();
    const snapshot = JSON.stringify(readAttack());
    return {
      name: feature.name, condition: "每回合 1 次", rule: { sameType: true },
      sneak: { dice, strike, effects, limit, dc, offTurn, attack }, ...(weaponType !== undefined && { weaponType }),
      isCurrent() {
        const now = rogue();
        return sameActor() && now?.level === level && now.subclassId === subclassId
          && readStrikeDc() === dc && JSON.stringify(readAttack()) === snapshot;
      }
    };
  }

  // attackFeature 是發起這次攻擊的能力（魯莽攻擊、荒野形態的野獸攻擊），固定先確認命中與重擊，再處理它的額外傷害。
  function turnDamageFor({ step, attack, readAttack, fighter, spellWeapon, linkedDamage, confirmAttack, attackFeature, offTurn, flurry, chained }) {
    if (step.check?.kind !== "attack") return null;
    const weapon = step.check.attack === "weapon";
    // 武器與徒手攻擊一律先確認命中與重擊，沒有命中加成的角色也一樣。
    const strikes = weapon || step.check.attack === "unarmed";
    const savage = weapon && getSavageAttacker(step, attack, spellWeapon);
    const luck = globalScope.TabletopMode?.getStrokeOfLuck?.();
    const peerless = globalScope.TabletopBard?.getPeerlessAttack();
    const ranger = globalScope.TabletopRanger;
    // 破陣者接著打的是另一個生物。剛才打的是標記目標，這一擊就不會是。
    const marks = chained?.marked ? [] : globalScope.TabletopSpells?.getMarkBenefits?.() || [];
    const optional = [weapon && (step.effect || linkedDamage) && ranger?.getWeaponStrike?.(spellWeapon || attack, spellWeapon ? {} : step.check, chained),
      ...marks, ...marks.map(mark => ranger?.getSuperiorPrey(mark)), weapon && getColossusSlayer(),
      ...(weapon && (step.effect || linkedDamage) && globalScope.TabletopWarlock?.getPactWeaponBenefits(spellWeapon || attack) || []),
      weapon && (step.effect || linkedDamage) && getSneakAttack(spellWeapon || attack, spellWeapon ? () => spellWeapon : readAttack, offTurn),
      strikes && (step.effect || linkedDamage) && globalScope.TabletopMonk?.getStrikeBenefit(spellWeapon || attack, { unarmed: !weapon, flurry }),
      strikes && (step.effect || linkedDamage) && globalScope.TabletopPaladin?.getSmiteBenefit(spellWeapon || attack, { unarmed: !weapon, offTurn, flurry }),
      weapon && !offTurn && !chained && (step.effect || linkedDamage) && ranger?.getHordeBreaker(spellWeapon || attack, spellWeapon ? {} : step.check)].filter(Boolean);
    // 神聖打擊與原初打擊限自己的回合，用反應攻擊時不列。真擊術也是用武器進行的攻擊檢定。
    const turnStrikes = weapon && !offTurn && (step.effect || linkedDamage)
      ? [globalScope.ActionPanel?.getDivineStrike?.(), globalScope.TabletopDruid?.getPrimalStrike()].filter(Boolean) : [];
    if (!step.effect) {
      optional.unshift(...turnStrikes);
      // 真擊術已在施法時指定武器和傷害類型，聖光打擊也已列入後續傷害。
      const strike = spellWeapon && strikeChoices(spellWeapon, () => spellWeapon, { typeChosen: true });
      return fighter || strike || luck || peerless || spellWeapon || (linkedDamage && (optional.length || confirmAttack))
        ? { fighter, strike, benefits: optional, luck, peerless, savage, baseType: attackDamageType(spellWeapon) } : null;
    }
    if (attackFeature) optional.push(...attackFeature.benefits);
    const title = attackFeature?.title;
    const variants = attack?.variants;
    if (step.effect.kind !== "damage") {
      return step.effect.kind === "manual" && (optional.length || luck || peerless || title || strikes) ? { benefits: optional, luck, peerless, title } : null;
    }
    const strike = strikeChoices(attack, readAttack, { effect: step.effect, unarmed: step.check.attack === "unarmed" });
    const benefits = globalScope.TabletopMode?.getStateBenefits?.("turnDamage").filter(item =>
      item.available && item.rule.attacks.includes(step.check.attack)) || [];
    benefits.push(...turnStrikes, ...optional);
    if (!strike && !benefits.length && !fighter && !luck && !peerless && !title && !strikes && !confirmAttack) return null;
    return { strike, benefits, fighter, luck, peerless, savage, title, attack, variants, baseType: attackDamageType(attack, step.effect) };
  }

  const criticalExpression = value => value.replace(/(\d+)\s*d/gi, (_, n) => (Number(n) * 2) + "d");
  const damageIsCurrent = ({ strike, benefits, fighter }) => (!strike || strike.isCurrent())
    && (!fighter || fighter.isCurrent()) && benefits.every(item => item.isCurrent());

  const SNEAK_CONDITION = "符合一項就能用：\n・攻擊有優勢\n・目標 5 呎內有盟友（沒有失能），且攻擊沒有劣勢";

  // 靈巧打擊的一項效果。豁免與結果分開寫，念給目標聽就懂。
  function describeCunningStrike({ requirement, save, effect, halfSpeed, keepsHiding }, dc) {
    if (keepsHiding && globalScope.TabletopRogue?.getHiding()) return { text: "這次攻擊不會結束躲藏。回合結束時若不在四分之三或全掩蔽後方，請結束躲藏。" };
    const need = requirement ? requirement + "。" : "";
    if (save) {
      return { text: `${need}目標進行${abilityLabels[save]}豁免（DC ${dc || "8＋熟練加值＋敏捷調整值"}）`, details: ["失敗：" + effect] };
    }
    if (!halfSpeed) return { text: need + effect };
    const speed = globalScope.TabletopMode.getWalkSpeed();
    if (speed === null) return { text: need + effect };
    return { text: need + (speed >= 2 ? `你可以立刻移動最多 ${Math.floor(speed / 2)} 呎，不引發藉機攻擊。`
      : globalScope.TabletopMode.getSteadyAim()?.stopsMovement ? "你用過穩定瞄準，這回合速度是 0，不能移動。" : "你目前的速度是 0，不能移動。") };
  }

  // 命中視窗只寫選擇時需要的部分，完整效果留在結果清單，免得把重擊的勾選擠出畫面。
  function previewCunningStrike(item, dc) {
    const { requirement, save, effect, cost, halfSpeed, keepsHiding } = item;
    if (keepsHiding && !globalScope.TabletopRogue?.getHiding()) return `網站沒有記錄你在躲藏。因躲藏而隱形時才能用，否則會白花 ${cost}d6。`;
    if (save) return `${requirement ? requirement + "。" : ""}${abilityLabels[save]}豁免 DC ${dc || "8＋熟練加值＋敏捷調整值"}，失敗就${effect.split("。")[0]}。`;
    const { text } = describeCunningStrike(item, dc);
    return halfSpeed && globalScope.TabletopMode.getWalkSpeed() === 0 ? `${text}選了仍會用掉 ${cost}d6。` : text;
  }

  // 選擇只屬於這一次命中，取消、未命中或取消勾選都不結算。目標的豁免、狀態與掩蔽留給玩家確認。
  // manual 是從動作卡單擲偷襲，不用再勾選。
  function appendSneakAttack(content, entry, critical, { manual, firstRound, noDamage }) {
    const { dice, strike, effects, limit, dc, offTurn } = entry.sneak;
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.dataset.stateTransient = "true";
    toggle.checked = manual;
    const label = document.createElement("label");
    label.className = "tabletop-cast-form__choice";
    label.hidden = manual;
    const copy = document.createElement("span");
    copy.className = "tabletop-cast-metamagic__copy";
    const title = document.createElement("strong");
    title.textContent = entry.name + " ＋" + dice + "d6";
    const note = document.createElement("small");
    note.textContent = (offTurn ? "每回合 1 次，別人的回合也能用。" : "每回合 1 次，") + SNEAK_CONDITION;
    copy.append(title, note);
    label.append(toggle, copy);
    const panel = document.createElement("div");
    panel.className = "tabletop-attack-benefit";
    const selects = [];
    const preview = document.createElement("div");
    preview.setAttribute("aria-live", "polite");
    for (let index = 0; effects.length && index < limit; index++) {
      const field = document.createElement("label");
      field.className = "tabletop-resolution-target";
      const select = document.createElement("select");
      select.dataset.stateTransient = "true";
      select.add(new Option("不套用", ""));
      for (const effect of effects) {
        const save = effect.save ? "・" + abilityLabels[effect.save] + "豁免" : "";
        select.add(new Option(effect.name + "（" + effect.cost + "d6）" + save, effect.name));
      }
      field.append(strike + (index ? "第 2 種" : "") + "（可不選）", select);
      selects.push(select);
      panel.append(field);
      select.addEventListener("change", update);
    }
    const opening = globalScope.TabletopAssassin?.opening(panel, entry, firstRound);
    const afterDamage = globalScope.Soulknife?.sneakControl(panel, entry);
    const extension = globalScope.RogueActions?.strikeControl(panel, entry);
    if (afterDamage) noDamage?.addEventListener("change", update);
    panel.append(preview);
    content.append(label, panel);
    critical.addEventListener("change", update);
    toggle.addEventListener("change", update);
    update();
    return { toggle, read: update };

    function update() {
      const chosen = selects.map(select => effects[select.selectedIndex - 1]).filter(Boolean);
      const cost = chosen.reduce((sum, item) => sum + item.cost, 0);
      if (new Set(chosen).size !== chosen.length || cost > dice) return null;
      for (const select of selects) {
        const own = effects[select.selectedIndex - 1];
        effects.forEach((item, index) => {
          select.options[index + 1].disabled = item !== own && (chosen.includes(item) || cost - (own?.cost || 0) + item.cost > dice);
        });
      }
      // 選好第一種才需要看到第二個選單，窄螢幕少捲一段。
      if (selects[1]) selects[1].parentElement.hidden = !chosen.length;
      const count = (dice - cost) * (critical.checked ? 2 : 1);
      const expression = count ? count + "d6" : "";
      preview.replaceChildren();
      const line = (name, text) => {
        const row = document.createElement("p");
        const strong = document.createElement("strong");
        strong.textContent = name;
        row.append(strong, text);
        preview.append(row);
      };
      const spent = cost ? `用掉 ${cost}d6` : "";
      if (!count) line("沒有偷襲傷害", "（" + spent + "）。這回合仍算用過偷襲。");
      else if (cost || critical.checked || manual) line(`偷襲傷害 ${expression}`, cost || critical.checked ? `（${[spent, critical.checked && "重擊加倍"].filter(Boolean).join("，")}）。` : "。");
      for (const item of chosen) line(item.name + "：", previewCunningStrike(item, dc));
      const extra = extension?.(chosen, count);
      const firstHit = opening?.();
      const diceNote = count ? "" : firstHit ? "偷襲骰已全部用掉。" : "偷襲骰全部用掉，沒有額外傷害；";
      panel.hidden = !toggle.checked || (!selects.length && !opening && !preview.childElementCount);
      return { expression, opening: firstHit, afterDamage: afterDamage?.(count, noDamage?.checked), detail: diceNote + "這回合已用過偷襲",
        ambush: chosen.some(item => item.keepsHiding),
        // 傷害全部列完才處理，免得悶棍先生效又被這一擊剩下的傷害打醒。
        effects: chosen.map(item => ({ title: `${strike}・${item.name}`, ...describeCunningStrike(item, dc),
          targetSave: Boolean(item.save), resolve: extra?.(item) })) };
    }
  }

  // 命中與自己的回合由玩家確認。傷害類型只留在本次對話框，不改角色卡上的預設。
  async function chooseTurnDamage(pending, trigger, check, result, canApply) {
    const { strike, benefits, baseType, fighter, luck, peerless } = pending;
    const primary = benefits.filter(item => !item.condition && !item.optional && !item.createControl);
    const benefit = primary.find(item => !item.rule.sameType) || primary[0];
    const content = document.createElement("div");
    const control = strike?.types?.length ? strikeTypeControl(strike) : null;
    if (control) content.append(control.label, control.note);
    const variant = pending.variants?.length ? damageVariantControl(pending.attack, pending.variants) : null;
    if (variant) content.append(variant.element);
    const label = document.createElement("label");
    const critical = document.createElement("input");
    critical.type = "checkbox";
    critical.dataset.stateTransient = "true";
    // 手擲只知道總值，重擊由玩家勾選。
    const minimum = fighter?.minimum ?? 20;
    const original = result?.keptValue ?? result?.values?.[0];
    critical.checked = original >= minimum;
    const certain = check && { 1: "擲出 1，必定未命中。", 20: "擲出 20，必定命中，而且是重擊。" }[original];
    const criticalText = document.createElement("span");
    criticalText.textContent = "重擊（傷害骰加倍）";
    label.className = "tabletop-hit-choice";
    label.append(critical, criticalText);
    // 靠擴大的範圍才重擊時說明。手擲只知道總值，一律列出讓玩家判斷。
    if (fighter?.source && (original === undefined || (critical.checked && original !== 20))) {
      content.append(`${fighter.source}：d20 擲出 ${minimum === 19 ? "19 或 20" : minimum + " 至 20"}，命中就是重擊。`, document.createElement("br"));
    }
    const expression = entry => {
      const formula = entry.rule.formula || "1d" + entry.rule.die;
      return (critical.checked ? criticalExpression(formula) : formula) + (entry.bonus ? suffix(entry.bonus) : "");
    };
    // 兼職的多項額外傷害可分別選用，指定類型時也各自選擇。
    const additional = new Map();
    const extras = new Map();
    const noDamage = globalScope.TabletopVeil?.damageChoice(pending.attack);
    let sneak;
    for (const entry of benefits) {
      if (entry.sneak) {
        sneak = appendSneakAttack(content, entry, critical, { manual: !check, firstRound: pending.firstRound, noDamage: noDamage?.input });
        additional.set(entry, sneak.toggle);
        continue;
      }
      if (entry.createControl) {
        const own = entry.createControl({ critical, typeSelect: control?.select, parent: additional.get(entry.parent), expression: () => expression(entry),
          typeLabel: () => globalScope.getDamageTypeLabel(control?.select.value || baseType) || "" });
        content.append(own.element);
        additional.set(entry, own);
        continue;
      }
      if (entry.condition) {
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.dataset.stateTransient = "true";
        // 穩定瞄準也能擲兩顆取高，只有選用精準追獵才表示攻擊了標記目標。
        toggle.checked = Boolean(entry.targetMark && pending.markedTarget);
        const extra = document.createElement("label");
        const text = document.createElement("span");
        const update = () => {
          text.textContent = " " + entry.name + "（" + entry.condition + "）＋" + expression(entry) + (entry.damageTypeLabel || "");
        };
        update();
        critical.addEventListener("change", update);
        extra.append(toggle, text);
        content.append(extra, document.createElement("br"));
        additional.set(entry, toggle);
        continue;
      }
      const preview = document.createElement("p");
      preview.setAttribute("aria-live", "polite");
      const update = () => {
        preview.textContent = entry.name + (entry.optional ? "（" + entry.optional + "）" : "") + "傷害 " + expression(entry) + (critical.checked ? "（重擊）" : "");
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
      } else if (entry !== benefit) {
        const select = document.createElement("select");
        select.dataset.stateTransient = "true";
        select.add(new Option("不追加", ""));
        for (const value of entry.rule.types) select.add(new Option(globalScope.getDamageTypeLabel(value), value));
        const extra = document.createElement("label");
        extra.append(entry.name + "傷害類型 ", select);
        content.append(extra, document.createElement("br"));
        additional.set(entry, select);
        // 跟著這項傷害一起選的代價，例如啜飲生機的生命骰。
        const cost = entry.createExtra?.();
        if (cost) {
          const sync = () => cost.setEnabled(Boolean(select.value));
          select.addEventListener("change", sync);
          sync();
          content.append(cost.element);
          extras.set(entry, cost);
        }
      }
    }
    content.append(label);
    if (noDamage) content.append(noDamage.label);
    const savage = pending.savage ? document.createElement("input") : null;
    if (savage) {
      savage.type = "checkbox";
      savage.dataset.stateTransient = "true";
      const twice = document.createElement("label");
      twice.className = "tabletop-hit-choice";
      const text = document.createElement("span");
      text.textContent = pending.savage + "：傷害擲兩次（每回合 1 次）";
      twice.append(savage, text);
      content.append(twice);
    }
    const types = !benefit ? [] : benefit.rule.sameType ? [{ value: "add", label: check ? benefit.name : "擲額外傷害" }]
      : benefit.rule.types.map(value => ({ value, label: globalScope.getDamageTypeLabel(value) }));
    // 原骰 1 必定失手，主按鈕改成未命中。
    const hitIntent = original === 1 && check ? undefined : "primary";
    const actions = check ? [{ value: "miss", label: "未命中", intent: hitIntent ? undefined : "primary" },
      benefit ? { value: "hit", label: "命中，不加" + benefit.name } : { value: "hit", label: "命中", intent: hitIntent }]
      : benefit ? [] : [{ value: "hit", label: diceEnabled() ? "擲傷害" : "結算", intent: "primary" }];
    const offerLuck = luck && result && original !== 20;
    if (offerLuck) actions.splice(1, 0, { value: "luck", label: "未命中，用逢凶化吉" });
    // 原骰 1 必定失手，加骰也無法改變。手擲只知道總值，由玩家判斷。
    const offerPeerless = peerless && result && original !== 20 && original !== 1;
    const correction = result && original !== 20 && original !== 1 && globalScope.Soulknife?.homing(pending.attack);
    if (correction) actions.splice(1, 0, { value: "correct", label: correction.label });
    if (offerPeerless) actions.splice(1, 0, { value: "peerless", label: `未命中，用${peerless.name}` });
    // 標題是攻擊名稱，說明要寫出是哪一項能力。
    const summaryOf = entry => check && entry.summary && !entry.summary.includes(entry.name) ? entry.name + "：" + entry.summary : entry.summary;
    const hitControls = [...additional.values()].filter(control => control.validateHit);
    let type = await globalScope.AppDialog.showContent({
      // 確認命中時標題是這次攻擊，單擲額外傷害時才是能力名稱。攻擊骰已經擲出，關閉視窗只略過傷害。
      title: check ? pending.title || pending.attackTitle || check.attackLabel : pending.title || benefit?.name || strike?.sacred || "徒手打擊",
      trigger, content, cancelLabel: check && !result?.byHand ? "結束，不擲傷害" : "取消",
      // 第一行只放總值，其他說明各自一行。
      message: [pending.message, result?.byHand ? `${check.label}：${result.instruction}` : [check?.label, result?.equation].filter(Boolean).join(" "), certain ? withoutReport(check.detail) : check?.detail, certain, ...benefits.map(entry => summaryOf(entry)),
        offerLuck && "要用逢凶化吉的話，先勾好這一擊的效果。",
        correction?.note,
        offerPeerless && `未命中時可加 1d${peerless.sides}，變成命中才消耗 1 次激勵。${additional.size ? "請先勾好命中時的效果。" : ""}`,
        ...(strike?.onHit || []).map(item => item.label + "：命中時自動加擲 " + item.formula + " " + globalScope.getDamageTypeLabel(item.damageType) + "傷害。"),
        benefit && !benefit.rule.sameType && (check ? `要加${benefit.name}，就按下方的傷害類型。` : "單擲額外傷害，請選擇傷害類型。")].filter(Boolean).join("\n"),
      actions: [...actions,
        ...types.map(item => ({ ...item, label: check ? "命中＋" + item.label : item.label, intent: hitIntent }))]
        .map(action => !hitControls.length || action.value === "miss" ? action : { ...action, resolve: () =>
          hitControls.some(control => control.validateHit() === false) ? false : action.value })
    });
    // 沒看完命中結果就結束，勾好的下一擊不會開始，提醒玩家還沒用掉。手擲取消表示這一擊還沒打。
    if (!type && !result?.byHand) benefits.find(entry => additional.get(entry)?.startsNext?.())?.onSkip();
    if (!type || !damageIsCurrent(pending) || (control && !strike.types.includes(control.select.value))) return null;
    let replacement;
    if (type === "luck" && offerLuck) {
      replacement = await globalScope.TabletopMode.requestStrokeOfLuck(trigger, {
        modifier: check.bonus, label: check.label, cancelLabel: "保留未命中",
        isCurrent: () => damageIsCurrent(pending) && canApply?.() !== false
      });
      type = replacement ? "hit" : "miss";
      critical.checked = Boolean(replacement);
    } else if ((type === "peerless" && offerPeerless) || (type === "correct" && correction)) {
      const improve = type === "correct" ? correction.run : globalScope.TabletopBard.requestPeerlessAttack;
      // 加骰要接在命中總值後面，手擲時選了這項才問。
      const base = result.byHand ? await pending.readAttackTotal() : result;
      replacement = base && await improve(trigger, {
        label: check.label, result: base, isCurrent: () => damageIsCurrent(pending) && canApply?.() !== false
      });
      type = replacement ? "hit" : "miss";
      // 列在按鈕上的額外傷害不能預先勾選，確認命中後再問。
      if (replacement && benefit) {
        type = await globalScope.AppDialog.showContent({
          title: benefit.name, trigger, dismissOnBackdrop: false, cancelLabel: "不加" + benefit.name, message: replacement.note,
          actions: types.map(item => ({ ...item, label: "加" + item.label, intent: "primary" }))
        }) || "hit";
      }
    }
    const strikeType = control?.select.value || "";
    const rows = [];
    const strikes = [];
    let ambush = false;
    for (const entry of benefits) {
      // 命中後不追加傷害、只施加效果的能力，自行列出結果。
      if (entry.effectOnly) {
        rows.push(...additional.get(entry).readRows());
        continue;
      }
      const toggle = entry.rule.sameType || Boolean(entry.condition);
      const choice = entry === benefit ? type : toggle
        ? (additional.get(entry).checked ? "add" : "") : additional.get(entry).value;
      if (toggle ? choice !== "add" : !entry.rule.types.includes(choice)) continue;
      const damageType = entry.rule.fixedType || entry.weaponType || (entry.rule.sameType ? strikeType || baseType : choice);
      const typeLabel = globalScope.getDamageTypeLabel(damageType) || damageType || (entry.sneak ? "與武器同類型" : "與本擊同類型");
      const { effects = [], ambush: keepsHiding, ...damage } = (entry.sneak ? sneak.read() : { expression: expression(entry), ...additional.get(entry)?.read?.() }) || {};
      if (!Object.keys(damage).length) return null;
      ambush ||= Boolean(keepsHiding);
      strikes.push(...effects.map(line => ({ label: line.title, kind: "manual", target: "display", line, benefit: entry })));
      const afterHit = extras.get(entry)?.read();
      rows.push({ label: entry.name + "｜" + typeLabel, kind: "damage", target: "display", ...(entry.detail && { detail: entry.detail }),
        benefit: entry, damageType, ...damage, ...(entry.maximize && { maximize: true }), ...(afterHit && { afterHit }),
        ...(entry.describeLeft && !diceEnabled() && { closingNote: entry.describeLeft }) });
    }
    // 接著再攻擊一次的能力，打中或沒打中都算。
    const nextAttack = benefits.find(entry => additional.get(entry)?.startsNext?.());
    const marked = benefits.some(entry => entry.targetMark && additional.get(entry).checked);
    const opening = type !== "miss" && rows.find(row => row.opening)?.opening;
    const attackEffect = opening && await opening(trigger, !check);
    if (opening && (!attackEffect || !damageIsCurrent(pending) || canApply?.() === false)) return null;
    return { outcome: type === "miss" ? "miss" : "hit", critical: critical.checked, strikeType, rows, strikes, ambush, replacement, nextAttack, marked, noDamage: noDamage?.input.checked, damage: variant?.read(), savage: savage?.checked ? pending.savage : "", attackEffect };
  }

  // 手擲時不知道總值，按了命中又沒勾「不造成傷害」就當作有造成傷害。
  const dealsDamage = rolled => Boolean(rolled && (rolled.byHand || rolled.total > 0));

  // 攻擊的倍率作用於各類型的總值，沿用已擲出的點數。另擲的豁免傷害不在這些列內。
  function resolveAttackDamage(row, rolled, effect) {
    if (!effect || !rolled || row.kind !== "damage" || row.target === "self") return rolled;
    const extra = row.opening ? effect.bonus : 0;
    const factor = effect.factor;
    if (!extra && factor === 1) return rolled;
    if (rolled.byHand) return { ...rolled, note: [rolled.note, extra && "再加 " + extra, factor !== 1 && "加總後 × " + factor].filter(Boolean).join("，") };
    const total = (rolled.total + extra) * factor;
    const sum = String(rolled.total) + (extra ? "＋" + extra : "");
    const equation = (factor === 1 ? sum : "（" + sum + "）× " + factor) + " ＝ " + total;
    return { ...rolled, total, equation: rolled.equation === String(rolled.total) ? equation : rolled.equation + " → " + equation };
  }

  function currentUnarmedChoices(hand) {
    const read = () => globalScope.TabletopActions.getResolutionAttack({ kind: "unarmed", hand });
    const attack = read();
    const strike = strikeChoices(attack, read, { unarmed: true });
    return strike && { ...strike, onHit: null };
  }

  async function rollUnarmedDamage(hand, expression, label, trigger) {
    const strike = currentUnarmedChoices(hand);
    if (!strike) return;
    const hit = await chooseTurnDamage({ strike, benefits: [] }, trigger);
    if (!hit) return;
    const damageType = globalScope.getDamageTypeLabel(hit.strikeType) || "原類型";
    const rolled = globalScope.DiceRoller.rollExpression(hit.critical ? criticalExpression(expression) : expression,
      { label: label + "傷害｜" + damageType });
    if (rolled?.total > 0 && !hit.noDamage) globalScope.TabletopVeil?.end("造成傷害");
  }

  async function rollTurnDamage(benefit, trigger) {
    const strike = benefit.rule.sameType && benefit.rule.attacks.includes("unarmed") && currentUnarmedChoices();
    const choice = await chooseTurnDamage({ strike, benefits: [benefit] }, trigger);
    const row = choice?.rows[0];
    if (!row) return;
    const result = diceEnabled() ? await readTotal(row, { trigger, title: benefit.name }) : byHand;
    if (result && globalScope.TabletopMode.setBenefitUsed(benefit, true)) {
      if (row.kind === "damage" && dealsDamage(result) && !choice.noDamage) globalScope.TabletopVeil?.end("造成傷害");
      globalScope.AppDialog.notify(summarizeRow(row, result.byHand ? null : result));
    }
  }

  // 手擲攻擊或忘了在命中視窗勾選時，從動作卡補擲偷襲。這次攻擊是否符合條件由玩家確認。
  async function rollSneakAttack(trigger) {
    const benefit = createSneakAttack();
    if (!benefit) return;
    const title = benefit.name;
    const choice = await chooseTurnDamage({ benefits: [benefit], title,
      message: `用靈巧或遠程武器命中後使用。命中視窗勾過就不用再按。\n每回合 1 次，${SNEAK_CONDITION}` }, trigger);
    const row = choice?.rows[0];
    if (!row) return;
    const result = row.expression ? diceEnabled() ? await readTotal(row, { trigger, title }) : byHand : row.opening ? { total: 0, equation: "0" } : null;
    if (row.expression && !result) return;
    if (!benefit.isCurrent()) return globalScope.AppDialog.notify("角色資料剛才有變動，請再按一次。", { tone: "warning" });
    const rolled = resolveAttackDamage(row, result, choice.attackEffect);
    if (dealsDamage(rolled) && !choice.noDamage) globalScope.TabletopVeil?.end("造成傷害");
    const lines = [...(choice.attackEffect?.notes || []), resultLine(rolled?.note ? { ...row, detail: parts(row.detail, rolled.note) } : row, rolled)];
    for (const item of choice.strikes) {
      if (item.line.targetSave) globalScope.TabletopVeil?.end("迫使豁免");
      lines.push(await item.line.resolve?.(trigger) || item.line);
    }
    return showSummary(lines, { title, trigger });
  }

  async function pickOutcome(item, result, options, { confirmSave = false, noDamage } = {}) {
    const { check } = item;
    let expected;
    if (check.dc !== null && check.dc !== undefined && result && check.kind !== "target-save") {
      expected = result.total >= check.dc ? "success" : "failure";
      if (!confirmSave) return expected;
    }
    const values = check.kind === "attack" ? ["hit", "miss"] : ["failure", "success"];
    return globalScope.AppDialog?.showContent?.({
      title: item.heading,
      message: parts(check.label, result?.instruction || result?.equation, check.detail,
        confirmSave ? "請計入保留的骰子、其他能力或情境調整，確認最終結果。" : "選擇這次判定的結果"),
      trigger: options.trigger,
      content: noDamage?.label,
      cancelLabel: result?.byHand ? "取消" : "結束結算",
      actions: values.map(value => ({ label: outcomeLabels[value], value, intent: value === expected ? "primary" : "secondary" }))
    });
  }

  // 只處理角色自己的檢定。手擲時只知道總值，原骰下限由玩家依輸入視窗的說明計入。
  async function replaceFailedCheck(check, result, options, isCurrent) {
    const mode = globalScope.TabletopMode;
    const original = result.keptValue ?? result.values?.[0];
    const minimum = check.alternate?.minimum;
    const luck = mode?.getStrokeOfLuck?.();
    const message = parts(check.label, result.equation, check.dc !== null && "DC " + check.dc);
    const knack = check.skill && globalScope.TabletopKnack?.available(check.skill);
    let adjusted, useLuck;
    // 不屈之力直接換掉總值，達到 DC 時不必再花其他能力。
    const { floor } = check;
    if (check.dc !== null && floor && floor.total > result.total && floor.total >= check.dc) {
      const use = await globalScope.AppDialog.requestDecision({ title: check.label, message, trigger: options.trigger,
        cancelLabel: "保留失敗", confirmLabel: `${floor.label}改用力量值 ${floor.total}` });
      if (!isCurrent()) return null;
      if (use) {
        globalScope.DiceRoller.recordFixedResult(floor.total, `${floor.label}・${check.label}`);
        return { total: floor.total, note: `${floor.label}將總值改為 ${floor.total}。` };
      }
    }
    if (check.dc !== null && Number.isInteger(original) && original < minimum) {
      const total = minimum + check.bonus;
      const label = check.alternate.label;
      const choice = await globalScope.AppDialog.showContent({
        title: check.label, message, trigger: options.trigger, cancelLabel: "保留失敗",
        actions: [{ value: "minimum", label: `${label}改為 ${minimum}，總值 ${total}` },
          ...(luck ? [{ value: "luck", label: "使用逢凶化吉" }] : [])]
      });
      if ((!choice && !knack) || !isCurrent()) return null;
      useLuck = choice === "luck";
      if (choice === "minimum") {
        globalScope.DiceRoller.recordFixedResult(total, `${label}・${check.label}（原骰改為 ${minimum}）`);
        adjusted = { total, label, die: minimum };
        if (!knack || total >= check.dc) return adjusted;
      }
    }
    if (knack && !useLuck) {
      const bonus = await globalScope.TabletopKnack.failed({ label: check.label, skill: check.skill, trigger: options.trigger,
        isCurrent, total: adjusted?.total ?? result.total, line: adjusted ? `${adjusted.label}，總值 ${adjusted.total}` : result.equation, dc: check.dc });
      if (bonus?.success) options.undo = mode.getUndoToken();
      if (bonus?.success || !luck || !isCurrent() || check.dc === null) return bonus || adjusted;
      if (bonus) adjusted = bonus;
    }
    if (!luck || check.dc === null) return adjusted;
    const replacement = await mode.requestStrokeOfLuck(options.trigger, {
      label: check.label, original: parts(result.equation, "DC " + check.dc), cancelLabel: "保留失敗", isCurrent,
      modifier: Number.isInteger(original) ? result.total - original : check.bonus
    });
    return replacement ? { ...replacement, label: "逢凶化吉" } : adjusted;
  }

  // 只有自己的 D20 檢定經過這裡。目標豁免、查表與一般骰式不受影響。
  function getD20Minimum() {
    const mode = globalScope.TabletopMode;
    if (mode?.getMode?.() !== "tabletop" || !mode.getActiveStateIds?.().length) return null;
    return mode.getStateDefinitions().find(item => item.d20Minimum && mode.isStateActive(item.id));
  }

  function getD20Resource(property) {
    const mode = globalScope.TabletopMode;
    if (mode?.getMode?.() !== "tabletop") return null;
    const feature = mode.getDefenseFeatures?.(property)[0];
    if (!feature?.resource || (property === "cancelRollMode" && mode.isCharacterIncapacitated())) return null;
    const option = { resourceKey: feature.resource.key, classEffect: true };
    const pool = globalScope.TabletopActions?.getActionResourceState(option);
    if (!pool || pool.unavailable || pool.remaining < 1) return null;
    const current = mode.captureCombatCheck();
    return {
      id: feature.id, name: feature.name, remaining: pool.remaining,
      spend() {
        const now = current() && getD20Resource(property);
        return now?.id === feature.id && now.remaining === pool.remaining && globalScope.TabletopActions.consumeActionResource(option);
      }
    };
  }

  function getCancelRollMode() {
    const ability = getD20Resource("cancelRollMode");
    return ability && {
      ...ability,
      action: { value: "cancel-mode", label: ability.name + "，擲 1 顆" },
      hint: `反應・${ability.name}可取消優劣勢，消耗 1 次（剩 ${ability.remaining} 次）。`
    };
  }

  // 網站代擲 D20 前一律先問，讓玩家確認場景的優劣勢，也保留擲骰前的反應時間。手擲不必多問。
  const asksD20 = ({ force } = {}) => Boolean(force || globalScope.DiceRoller?.isEnabled?.());

  // 三個擲法固定順序與位置，不適用的停用而不隱藏。extra 是花資源或改用手擲的按鈕，另排在上方。
  // only 表示前一步已決定擲法，這裡只確認要不要花資源。
  function d20Actions({ high = false, low = false, only = "", primary = "", extra = [] } = {}) {
    const main = only || primary || (high === low ? "single" : high ? "advantage" : "disadvantage");
    const blocked = value => only ? value !== only : (high && value === "disadvantage") || (low && value === "advantage");
    return [...extra.map(action => ({ ...action, wide: true })),
      ...[["disadvantage", "劣勢"], ["single", "D20檢定"], ["advantage", "優勢"]].map(([value, label]) => ({
        value, label, disabled: blocked(value), intent: value === main ? "primary" : undefined
      }))];
  }

  // 右上的 ✕ 就能取消，底部只放擲骰按鈕。
  const askD20Mode = ({ high, low, only, primary, extra, actions = d20Actions({ high, low, only, primary, extra }), ...options }) =>
    globalScope.AppDialog.showContent({ variant: "d20-roll", initialFocus: "primary", ...options, actions });

  function getD20Context(step, attack, numbers) {
    const { kind, skill, ability, hand } = step.check;
    if (kind === "check") return { d20Kind: kind, d20Target: skill || "check:" + ability, ability, skill };
    if (kind === "self-save") return { d20Kind: kind, d20Target: "save:" + ability, ability };
    const used = hand || attack?.hand;
    const weapon = attack?.transientWeapon || (step.check.attack === "weapon" && used ? globalScope.getHandWeaponName?.(used) : "");
    return { d20Kind: kind, attack: step.check.attack, weapon, ranged: (step.check.mode || attack?.mode) === "ranged",
      ...(attack?.disadvantages && { disadvantages: attack.disadvantages }),
      d20Target: used ? "attack:" + used : "", ability: isAbility(ability) ? ability
        : ability === "spellcasting" ? numbers.ability : !attack?.manual && attack?.ability || "" };
  }

  // 標籤可能省略裝備劣勢或兩邊相抵的項目，不能拿標籤推斷這次的擲法。
  function d20Sources(request) {
    const known = globalScope.getTabletopRollSources?.(request);
    const advantages = [...new Set([...(known?.advantages || []), ...(request.advantages || [])])];
    const disadvantages = [...new Set([...(known?.disadvantages || []), ...(request.disadvantages || [])])];
    const high = Boolean(advantages.length || request.keepHighest || request.advantage);
    const low = Boolean(disadvantages.length || request.keepLowest || request.disadvantage);
    return { advantages, disadvantages, high, low, notes: known?.notes || [], features: known?.features || [] };
  }

  // 這些情境由玩家判定，只在已經開啟的擲前視窗提醒，不單獨觸發詢問。
  function getD20RollNotes(request, sources = globalScope.getTabletopRollSources?.(request)) {
    const ignores = sources?.features?.flatMap(item => item.ignores || []) || [];
    return [
      request.d20Target === "先攻" && "遭到突襲時，先攻有劣勢。",
      request.ranged && !ignores.includes("nearby") && "5 呎內有能看見你且未失能的敵人時，遠程攻擊有劣勢。",
      request.ranged && request.attack === "weapon" && !ignores.includes("longRange") && "超過常規射程時有劣勢。",
      ...(sources?.notes || [])
    ].filter(Boolean);
  }

  function needsD20Choice(kind, advantage = false, context = {}) {
    if (kind === "attack" && globalScope.TabletopAssassinRoll?.hasFeature()) return true;
    if (asksD20(context) || globalScope.TabletopWizard?.canReplace?.() || getD20Minimum() || getD20Resource("grantRollAdvantage")
      || (advantage && getCancelRollMode())) return true;
    const { high, low, notes, features } = d20Sources({ ...context, d20Kind: kind });
    return high || low || Boolean(notes.length || features.some(item => item.resourceKey));
  }

  // 顆數只依是否有任一來源決定。優勢與劣勢同時存在時，不再提供耗費資源的選項。
  function withRollMode(request, high, low) {
    const canceled = high && low;
    return { ...request, count: high !== low ? 2 : 1, keepHighest: high && !low, keepLowest: low && !high,
      ...(canceled ? { rollModeNote: "優劣相抵" } : {}) };
  }

  function featureResource(features) {
    if (globalScope.TabletopMode?.getMode?.() !== "tabletop") return null;
    for (const { resourceKey, name } of features) {
      if (!resourceKey) continue;
      const option = { resourceKey };
      const read = () => globalScope.TabletopActions.getActionResourceState(option);
      const pool = read();
      if (!pool || pool.unavailable || pool.remaining < (pool.cost || 1)) continue;
      return { name, remaining: pool.remaining, spend: () => read()?.remaining === pool.remaining
        && globalScope.TabletopActions.consumeActionResource(option) };
    }
    return null;
  }

  // 先決定要採用的擲法，彈藥等前置條件通過後才扣次數。
  async function prepareD20(request, trigger) {
    const wizard = globalScope.TabletopWizard;
    if (wizard?.canReplace?.()) {
      const replacement = await wizard.choosePortent?.(request.label, trigger);
      if (replacement === false) return null;
      if (replacement) return { ...withRollMode(request, false, false), replacement, spendD20: null };
    }
    if (request.modeChosen && !request.keepHighest && !request.keepLowest) return withRollMode(request, false, false);
    const { advantages, disadvantages, high, low, notes, features } = d20Sources(request);
    const usual = withRollMode(request, high, low);
    const both = high && low;
    const decided = request.modeOffered || request.modeChosen;
    const grants = high ? [] : [getD20Resource("grantRollAdvantage"), featureResource(features)].filter(Boolean);
    const reaction = !both && !request.reactionOffered && (high || low) && getCancelRollMode();
    if (!reaction && !grants.length && (decided || (!asksD20(request) && (both || (!low && !high && !notes.length))))) return usual;
    const current = globalScope.TabletopMode?.captureCombatCheck?.() || (() => true);
    const benefit = low ? "抵銷劣勢，擲 1 顆" : "獲得優勢，擲 2 顆取高";
    const guidance = both ? "優勢和劣勢抵銷，擲 1 顆。" : high ? "另有劣勢就抵銷，擲 1 顆。" : low ? "另有優勢就抵銷，擲 1 顆。"
      : "同時有優勢與劣勢時，擲 1 顆。";
    // 前一個視窗已讓玩家選好顆數時，只確認是否要花資源改變擲法。
    const details = decided ? [] : [
      high && (advantages.length ? "優勢來源：" + advantages.join("、") + "。" : "本次檢定有優勢。"),
      low && (disadvantages.length ? "劣勢來源：" + disadvantages.join("、") + "。" : "本次檢定有劣勢。"),
      ...getD20RollNotes(request, { features, notes }), guidance
    ];
    globalScope.AppDialog.dismissToasts?.({ variant: "dice-roll" });
    const choice = await askD20Mode({
      title: request.label, trigger, stackOnTrigger: true, high, low,
      only: decided && (high ? "advantage" : low ? "disadvantage" : "single"),
      message: [...details,
        ...grants.map(item => item.name + "可讓這次檢定" + benefit + "。消耗 1 次（剩 " + item.remaining + " 次）。"),
        reaction?.hint].filter(Boolean).join("\n"),
      extra: [
        ...grants.map((item, index) => ({ value: "grant-" + index, label: item.name + (low ? "，擲 1 顆" : "，擲 2 顆取高") })),
        ...(reaction ? [reaction.action] : [])
      ]
    });
    if (!choice || !current()) return null;
    const grant = choice.startsWith("grant-") && grants[Number(choice.slice(6))];
    const roll = both ? usual : withRollMode(request, Boolean(grant || choice === "advantage"), choice === "disadvantage" || Boolean(grant && low));
    return { ...roll, spendD20: grant ? grant.spend : choice === "cancel-mode" ? reaction.spend : null };
  }

  async function chooseD20Minimum(result, trigger) {
    const die = result?.keptValue ?? result?.values?.[0];
    if (!Number.isInteger(die)) return result;
    const effect = getD20Minimum();
    if (!effect || die >= effect.d20Minimum) return result;
    const current = globalScope.TabletopMode.captureStateCheck(effect.id);
    const { label, d20Minimum: minimum } = effect;
    const total = result.total - die + minimum;
    const use = await globalScope.AppDialog.requestDecision({
      title: label, trigger, stackOnTrigger: true, dismissOnBackdrop: false,
      message: `${result.label}　${result.equation}。\n將 d20 的 ${die} 視為 ${minimum}，總值改為 ${total}。`,
      cancelLabel: "保留原骰", confirmLabel: "改為 " + minimum
    });
    if (!current()) return null;
    if (!use) return result;
    globalScope.DiceRoller.recordFixedResult(total, `${label}・${result.label}（${die} 改為 ${minimum}）`);
    // 保留擲骰紀錄。命中、死亡豁免、重擲等後續流程只看本次採用的骰值。
    return { ...result, total, ...(result.keptValue === undefined ? { values: [minimum, ...result.values.slice(1)] } : { keptValue: minimum }),
      equation: `${result.equation}（${label}將 ${die} 改為 ${minimum}）→ ${total}` };
  }

  // 其他生物的攻擊沒有角色本人的裝備、狀態、預兆或反應資源。
  async function rollCreatureAttack(modifier, label, trigger, { notify = true, bonusDie, advantage, note, isCurrent } = {}) {
    const dice = globalScope.DiceRoller;
    if (!dice?.isEnabled?.() || isCurrent?.() === false) return null;
    const request = { count: 1, sides: 20, modifier, includeModifier: true, label, notify, bonusDie };
    const choice = await askD20Mode({
      title: label, trigger, stackOnTrigger: true, primary: advantage ? "advantage" : "",
      message: (note ? note + "\n" : "") + "依這隻生物與目標的狀況決定。優勢與劣勢相抵時，擲 1 顆。"
    });
    if (!choice || !trigger.isConnected || isCurrent?.() === false) return null;
    return dice.roll(withRollMode(request, choice === "advantage", choice === "disadvantage"));
  }

  async function rollD20(request, trigger) {
    const roll = await prepareD20(request, trigger);
    if (!roll || (!roll.force && !globalScope.DiceRoller?.isEnabled?.()) || (roll.beforeRoll && await roll.beforeRoll() === false)) return null;
    if (roll.spendD20 && !roll.spendD20()) return null;
    const ask = getD20Minimum();
    const result = globalScope.DiceRoller.roll(ask ? { ...roll, notify: false, describeTotal: undefined } : roll);
    if (!ask || !result) return result;
    const chosen = await chooseD20Minimum(result, trigger);
    if (chosen && roll.notify !== false) {
      const note = [roll.describeTotal?.(chosen.total), chosen === result && result.note].filter(Boolean).join("。");
      globalScope.AppDialog.notify(chosen.label + "：" + chosen.equation + (note ? "。" + note : ""), { variant: "dice-roll" });
    }
    return chosen;
  }

  function needsOutcome(item, index, plans, target, options) {
    const { check, step } = item;
    if (turnDamageFor(item)) return true;
    if (check.kind === "attack" && step.effect?.kind === "damage" && globalScope.TabletopVeil?.active()) return true;
    if (check.kind === "self-save" && (options.onSelfSave || options.saveRoll || (check.dc !== null
      && globalScope.TabletopMode?.getSaveRerolls?.().some(entry => entry.available)))) return true;
    if (check.kind === "direct") return false;
    const writes = step.effect?.target === "self" || (step.effect?.target === "choice" && target === "self")
      || (options.onHealOther && step.effect?.kind === "healing");
    const fromPrior = plans.some(next => next.step.when?.step === index);
    const checkWithDc = member("self-save", "check")(check.kind) && check.dc !== null;
    return (writes && (check.kind !== "check" || checkWithDc)) || fromPrior
      || (check.skill && globalScope.TabletopKnack?.available(check.skill))
      || (checkWithDc && Boolean(step.effect || check.alternate || check.floor || globalScope.TabletopMode?.getStrokeOfLuck?.()));
  }

  // 傷害寫在攻擊或豁免的後續步驟時，未命中與豁免成功也改為一半傷害。回傳目標避開的方式，不適用時回傳空字串。
  function getAvoidedHalf(item, plans, outcomes) {
    if (!item.halfOnAvoid || item.check.kind !== "direct") return "";
    const { step, result } = item.step.when;
    const prior = plans[step].step.check;
    const outcome = outcomes.get(step);
    return (result === "hit" && outcome === "miss" && prior.attack === "spell")
      || (result === "failure" && outcome === "success" && prior.kind === "target-save") ? outcome : "";
  }

  const hasConditionalAttackAdvantage = () => hasFollowUps() || globalScope.TabletopMode?.isInvisible() || globalScope.TabletopAssassinRoll?.hasFeature()
    || globalScope.TabletopRanger?.getSightAttack?.() || globalScope.TabletopWarlock?.patron?.attackTarget();

  async function runStaged(plans, options, target) {
    const outcomes = new Map();
    const criticalHits = new Set();
    const attackEffects = new Map();
    const noCreatureDamage = new Set();
    const usedOnce = new Set();
    const results = [];
    const lines = [];
    // 真擊術的傷害另有步驟，精通的提醒等傷害列完再放。
    const closing = [];
    const rolledEntries = [];
    const attackResult = {};
    options = { ...options, rolledEntries, attackResult };
    // 只有一次攻擊，未命中後也沒有要處理的事，用短提示就好，不必再關一次視窗。
    let missed = null;
    // 連續好幾擊的能力要等這一擊的結果關掉，再問下一擊。
    const finish = () => {
      const closed = showResults();
      options.onFinish?.(closed);
      return closed;
    };
    const showResults = () => {
      const notes = castNotes(options, rolledEntries.map(({ row }) => row));
      if (missed?.count === lines.length && !closing.length && !notes.length && !options.summary
        && !options.createFollowup?.(rolledEntries, { staged: true, resolved: true, ...attackResult })) {
        return globalScope.AppDialog.notify(missed.text);
      }
      return showSummary([...lines, ...closing], options, notes);
    };
    const sameCombat = globalScope.TabletopMode?.captureCombatCheck?.();
    // 侵擾要造成傷害才生效。真擊術的傷害另有步驟，所以記下是哪一次攻擊。
    const vexing = new Set();
    let vexNote = null;
    const rememberVex = () => {
      if (!sameCombat?.()) return;
      rememberFollowUp("侵擾", "剛才打傷");
      if (vexNote) vexNote.text += "下次攻擊時會提醒你。";
      vexNote = null;
    };
    for (const [index, item] of plans.entries()) {
      const { check, step } = item;
      const avoided = step.when && outcomes.get(step.when.step) !== step.when.result ? getAvoidedHalf(item, plans, outcomes) : "";
      if (step.when && !avoided && outcomes.get(step.when.step) !== step.when.result) continue;
      if (options.canApply?.() === false) break;
      const checkRow = checkRows(item)[0];
      // 手擲還沒選命中或未命中前可以取消。選了之後即使未命中也要扣彈藥。
      const manualRoll = checkRow?.expression && !globalScope.DiceRoller?.isEnabled?.();
      const manualAttack = check.kind === "attack" && manualRoll;
      const pending = turnDamageFor(item);
      // 法術的標題是「某某施法結果」，這時還沒有結果，只寫法術名稱。
      if (pending) pending.attackTitle = [options.sourceLabel || options.title, step.repeatLabel].filter(Boolean).join("｜");
      // 已在能力視窗選好顆數時不再詢問，穩定瞄準仍算在這次攻擊用掉。
      const rollChosen = check.kind === "attack" && Boolean(options.attackRoll);
      // 手擲有上一擊留下的優勢時，也要讓玩家判斷是不是同一個目標。
      const hiding = check.kind === "attack" ? globalScope.TabletopRogue?.getHiding() : null;
      const saveRoll = item.spellSave && options.saveRoll === "disadvantage" ? "canceled" : options.saveRoll;
      const choose = item.spellSave && saveRoll !== "canceled" && checkRow?.expression && !manualRoll
        ? globalScope.TabletopSpells.chooseAdvantage(check.label, item.spellSave.name + "：對抗法術的豁免有優勢。",
          () => sameCombat() && globalScope.TabletopMode.getSpellResistance(), { context: item.d20 })
        : check.kind === "attack" && !rollChosen && (!manualAttack || hasConditionalAttackAdvantage()) && checkRow?.expression
        && globalScope.TabletopSpells?.getAttackAdvantage?.({ ...item.d20, innate: Boolean(checkRow.advantage),
          canceled: step.check.attack === "spell" && options.attackModeCanceled, unmarked: Boolean(item.chained?.marked) });
      const aim = !choose && (manualAttack || rollChosen) ? globalScope.TabletopMode?.getSteadyAim?.() : null;
      if (aim?.ready && !rollChosen) checkRow.detail = parts(checkRow.detail, "穩定瞄準：本次攻擊有優勢，若另有劣勢則抵銷");
      let selection = choose ? await choose(options.trigger)
        : rollChosen && options.attackRoll === "disadvantage" ? { count: 2, keepLowest: true, modeChosen: true }
        : (checkRow?.advantage || (aim?.ready && !rollChosen)) && checkRow.expression ? { count: 2, keepHighest: true, modeChosen: true } : null;
      if (!choose && check.kind === "self-save" && checkRow?.expression && saveRoll) {
        const high = saveRoll === "advantage";
        const low = saveRoll === "disadvantage";
        selection = { count: high || low ? 2 : 1, keepHighest: high, keepLowest: low, disadvantage: low, modeChosen: !(high || low) };
        if (!high && !low) checkRow.detail = parts(checkRow.detail, "優劣相抵");
      }
      if (choose && (!selection || (pending && !damageIsCurrent(pending)) || options.canApply?.() === false)) break;
      if (checkRow?.expression) {
        const canceled = (step.check?.attack === "spell" && options.attackModeCanceled) || (rollChosen && options.attackRoll === "single");
        selection = await prepareD20({ ...item.d20, ...selection, label: checkRow.label,
          modeOffered: selection?.modeOffered || rollChosen, modeChosen: selection?.modeChosen || canceled }, options.trigger);
        if (!selection || sameCombat?.() === false || (pending && !damageIsCurrent(pending)) || options.canApply?.() === false) break;
        if (selection.rollModeNote) checkRow.detail = parts(checkRow.detail, selection.rollModeNote);
        if (selection.keepLowest && pending) pending.benefits = pending.benefits.filter(benefit => !benefit.sneak);
        const { replacement } = selection;
        if (replacement) checkRow.detail = parts(checkRow.detail, replacement.label + " " + replacement.value + " 點");
      }
      if (pending && selection?.markedTarget) pending.markedTarget = true;
      if (pending) pending.firstRound = selection?.firstRound ?? options.firstRound;
      if (manualRoll) {
        checkRow.d20Choice = selection.keepHighest ? "取高" : selection.keepLowest ? "取低" : "";
        if (!manualAttack && (checkRow.d20Choice || choose || selection.spendD20)) {
          checkRow.detail = parts(checkRow.detail, checkRow.d20Choice ? "擲 2 顆" + checkRow.d20Choice : "擲 1 顆");
        }
      }
      const spendAmmo = () => options.spendAttack ? options.spendAttack() !== false : globalScope.TabletopActions?.spendAttackAmmo?.(step.check) !== false;
      const noAmmo = () => {
        if (lines.length) void finish();
        return { ok: false, reason: "ammunition", results };
      };
      if (!manualAttack && !spendAmmo()) return noAmmo();
      if (!manualRoll && selection?.spendD20 && !selection.spendD20()) break;
      const mode = globalScope.TabletopMode;
      const rerolls = check.kind === "self-save" && mode?.getSaveRerolls?.();
      const sameActor = member("self-save", "check")(check.kind) && mode?.captureCombatCheck?.();
      let result = (selection?.keepHighest || selection?.keepLowest || selection?.replacement) && !manualRoll
        ? globalScope.DiceRoller.roll({ ...selection, sides: 20, modifier: check.bonus - (check.kind === "self-save" ? mode.getD20Penalty() : 0),
          includeModifier: true, label: checkRow.label, notify: false, bonusDie: checkRow.bonusDie })
        : manualAttack ? describeHandAttack(checkRow, selection.replacement)
        : checkRow?.expression ? await readTotal(checkRow, options, true) : null;
      if (result?.values && !result.byHand) result = await chooseD20Minimum(result, options.trigger);
      if (checkRow?.expression && !result) break;
      if ((sameActor && !sameActor()) || (rerolls?.length && !rerolls[0].isCurrent())) return { ok: false, reason: "canceled", results };
      // 擲出後才扣用彈藥、優勢來源等。回傳空字串以外的值就停在這裡。
      const commitRoll = () => {
        if (manualRoll) {
          if ((aim && !aim.current()) || (pending && !damageIsCurrent(pending)) || options.canApply?.() === false) return "changed";
          if (manualAttack && !spendAmmo()) return "ammunition";
          if (selection.spendD20 && !selection.spendD20()) return "changed";
        }
        if (result) {
          (selection?.aim || aim)?.use();
          if (check.kind === "attack") (selection?.followUps || options.followUps)?.use();
          if (check.kind === "attack" && options.onAttackRoll && !options.onAttackRoll()) return "changed";
        }
        return "";
      };
      if (!manualAttack && commitRoll()) break;
      let saveOutcome;
      if (rerolls?.length && check.dc !== null && result) {
        const available = rerolls.filter(entry => entry.available && entry.isCurrent());
        let benefit = available[0];
        if (available.length > 1) {
          const id = await globalScope.AppDialog.showContent({
            title: "選擇豁免重擲能力", message: summarizeRow(checkRow, result), trigger: options.trigger,
            cancelLabel: "不重擲", actions: available.map(entry => ({
              label: parts(entry.name, entry.bonus && "+" + entry.bonus), value: entry.id
            }))
          });
          benefit = available.find(entry => entry.id === id);
        }
        if (benefit) {
          const rerolled = await mode.requestSaveReroll(benefit, { trigger: options.trigger, ability: step.check.ability,
            modifier: check.bonus, original: summarizeRow(checkRow, result), prior: result, passed: result.total >= check.dc });
          if (!rerolled) return { ok: false, reason: "canceled", results };
          if (rerolled.outcome) saveOutcome = rerolled.outcome;
          else {
            lines.push(resultLine(checkRow, result), benefit.name + "重擲");
            result = rerolled;
          }
        }
      }
      // 沒有武器命中選項的法術攻擊也可能只打到物件或免疫目標。每一擊分開回報。
      const damageChoice = !pending && check.kind === "attack" && globalScope.TabletopVeil?.damageChoice();
      // 手擲時先問命中與否，選定才算打出這一擊。結果不再列一次命中骰式。
      const asked = manualAttack && Boolean(pending || needsOutcome(item, index, plans, target, options));
      if (checkRow && !asked) {
        if (result) results.push(result);
        // 接著就由玩家確認命中時，結果不再重複提醒。
        const detail = pending ? withoutReport(checkRow.detail) : checkRow.detail;
        lines.push(resultLine({ ...checkRow, detail }, result));
      }
      // 攻擊已擲出，先結束會提前現身的來源。躲藏要等玩家選擇是否使用伏擊。
      const endInvisibility = () => check.kind === "attack" && result && mode.endOffensiveInvisibility("攻擊");
      let visibilityNote = !manualAttack && endInvisibility();
      const minimumD20 = manualAttack && getD20Minimum();
      const handCheck = manualAttack && { ...check, detail: [checkRow.detail,
        minimumD20 && `${minimumD20.label}可將低於 ${minimumD20.d20Minimum} 的 d20 視為 ${minimumD20.d20Minimum}`].filter(Boolean).join("；") };
      if (manualAttack && pending) pending.readAttackTotal = () => readTotal(checkRow, options, true);
      const hit = pending && await chooseTurnDamage(pending, options.trigger, handCheck || check, result, options.canApply);
      let picked = null;
      if (manualAttack) {
        if (!pending && asked) picked = await pickOutcome({ ...item, check: handCheck }, result, options, { noDamage: damageChoice });
        if (asked && !hit && !picked) break;
        const stopped = commitRoll();
        if (stopped === "ammunition") return noAmmo();
        if (stopped) break;
        if (asked) results.push(result);
        visibilityNote = endInvisibility();
      }
      if (visibilityNote) {
        const remaining = (!hiding || hit?.ambush) && mode.isInvisible() ? mode.remainingInvisibility() : "";
        closing.push({ title: "隱形", text: visibilityNote + remaining });
      }
      // 攻擊檢定擲出後躲藏就結束，不管有沒有命中。只有伏擊能留住。
      if (hiding?.isCurrent() && !(hit?.outcome === "hit" && hit.ambush)) closing.push(globalScope.TabletopRogue.finishHiding());
      if (pending && !hit) break;
      if (hit?.replacement) {
        results.push(hit.replacement);
        lines.push(hit.replacement.note || "逢凶化吉將原骰改為 20，攻擊總值 " + hit.replacement.total + "。");
      }
      const guard = rerolls?.length && !saveOutcome && mode.getSaveRerolls()[0];
      let outcome = hit?.outcome || picked || saveOutcome || (rerolls?.length || needsOutcome(item, index, plans, target, options)
        ? await pickOutcome(item, result, options, { confirmSave: Boolean(rerolls?.length), noDamage: damageChoice }) : null);
      if (outcome === "miss" && result && options.onMiss) {
        let replacement = await options.onMiss({ result, trigger: options.trigger });
        if (replacement) replacement = await chooseD20Minimum({ ...replacement, label: check.label }, options.trigger);
        if (options.canApply?.() === false) break;
        if (replacement) {
          results.push(replacement);
          lines.push("追蹤法術：" + replacement.equation);
          outcome = await pickOutcome(item, replacement, options, { noDamage: damageChoice });
        }
      }
      if (sameActor && !sameActor()) return { ok: false, reason: "canceled", results };
      if (outcome === false || (guard && !guard.isCurrent()) || options.canApply?.() === false) break;
      if (outcome === "failure" && sameActor && (check.dc !== null || (check.skill && globalScope.TabletopKnack?.available(check.skill))) && result) {
        const current = () => sameActor() && options.canApply?.() !== false;
        const replacement = await replaceFailedCheck(check, result, options, current);
        if (!current()) return { ok: false, reason: "canceled", results };
        if (replacement) {
          results.push(replacement);
          outcome = (replacement.success ?? replacement.total >= check.dc) ? "success" : "failure";
          lines.push(replacement.note || `${replacement.label}將原骰改為 ${replacement.die}，總值 ${replacement.total}。`);
        }
      }
      if (check.kind === "target-save") globalScope.TabletopVeil?.end("迫使豁免", { undo: options.undo });
      if (outcome) outcomes.set(index, outcome);
      // 成敗確定後才套用依自身豁免觸發的效果，包含重擲和改寫原骰的結果。
      if (outcome && check.kind === "self-save" && options.onSelfSave) {
        const note = await options.onSelfSave(outcome, index);
        if (note) lines.push(note);
      }
      if (hit) {
        Object.assign(attackResult, { outcome, critical: outcome === "hit" && hit.critical });
        globalScope.TabletopRanger?.recordStrike([hit.nextAttack, ...(outcome === "hit" ? hit.rows.map(row => row.benefit) : [])], Boolean(item.chained));
        if (hit.nextAttack) options.followOn.start = () => hit.nextAttack.start({ marked: hit.marked, trigger: options.trigger });
      }
      if (hit?.noDamage || damageChoice?.input?.checked) noCreatureDamage.add(index);
      const noDamage = noCreatureDamage.has(index) || noCreatureDamage.has(step.when?.step);
      const masteryNotes = hit ? getMasteryNotes(item, outcome, options.mastery) : [];
      const studied = check.kind === "attack" && outcome === "miss" && globalScope.getFighterAttackFeatures?.()?.studied;
      if (studied && sameCombat?.()) rememberFollowUp(studied.name, "剛才沒打中");
      if (hit && !noDamage && outcome === "hit" && getUsedMasteries(item, options.mastery).includes("侵擾")) {
        vexing.add(index);
        vexNote = masteryNotes.find(note => note.name === "侵擾");
        // 手填攻擊可能沒有傷害數值，由玩家自行結算。
        if (step.effect?.kind === "manual") rememberVex();
      }
      // 強力戲法：攻擊未命中仍造成一半傷害，不套用只在命中時追加的效果。
      const missedHalf = outcome === "miss" && item.halfOnAvoid && step.check?.attack === "spell";
      const evasion = check.kind === "self-save" && step.check.ability === "dex" && step.onSuccess === "half" && mode?.getEvasionName?.();
      if (evasion && outcome === "success") {
        lines.push(item.label + "｜" + evasion + "，豁免成功不受傷害。");
        continue;
      }
      if ((outcome === "miss" && !missedHalf) || (outcome === "success" && member("target-save", "self-save")(check.kind) && step.onSuccess !== "half")
        || (outcome === "failure" && check.kind === "check" && check.dc !== null)) {
        const plain = lines.length === (asked ? 0 : 1) && !masteryNotes.length;
        lines.push([outcome === "miss" && !step.label ? step.repeatLabel : item.label, outcomeLabels[outcome]].filter(Boolean).join("｜"));
        for (const { row, text } of masteryNotes) {
          const result = row && await readTotal(row, options);
          if (!noDamage && row?.kind === "damage" && result?.total > 0) globalScope.TabletopVeil?.end("造成傷害", { undo: options.undo });
          if (result) results.push(result);
          lines.push(text);
        }
        if (outcome === "miss" && item.fighter?.onMiss) lines.push(item.fighter.onMiss);
        // 前面只有這次擲骰時，留到最後再看是不是整個結算只有這一行。
        if (outcome === "miss" && plain) missed = { count: lines.length, text: [options.sourceLabel || options.title, "未命中。"].filter(Boolean).join("：") + (item.fighter?.onMiss || "") };
        continue;
      }
      if (hit?.attackEffect) {
        attackEffects.set(index, hit.attackEffect);
        lines.push(...hit.attackEffect.notes);
      }
      const attackEffect = hit?.attackEffect || (step.when?.result === "hit" && attackEffects.get(step.when.step));
      const rows = effectRows(hit?.damage ? { ...item, attack: { ...item.attack, damage: hit.damage } } : item, target, usedOnce, avoided || outcome, hit?.strikeType);
      if (avoided === "success") rows.forEach(row => { row.onSuccess = "half"; });
      if (evasion && outcome === "failure") rows.forEach(row => { row.evasion = evasion; });
      if (hit?.critical) {
        criticalHits.add(index);
        lines.push("重擊", ...(item.fighter?.onCritical ? [item.fighter.onCritical] : []));
      }
      if (hit?.critical || (options.builtInSpell && !step.check && step.effect?.kind === "damage"
        && step.when?.result === "hit" && criticalHits.has(step.when.step))) {
        for (const row of rows) {
          if (row.expression) row.expression = criticalExpression(row.expression);
        }
      }
      // 真擊術的武器傷害、額外光耀傷害各有步驟。偷襲結算放在最後一筆傷害之後，
      // 避免先提示悶棍生效，再處理這一擊本身的傷害。偷襲骰已經計過重擊。
      if (hit && !missedHalf) {
        for (const row of hit.rows) {
          if (item.spellWeapon && row.benefit?.sneak) {
            const last = plans.reduce((found, next) => next.step.when?.step === index && next.step.when.result === "hit"
              && next.step.effect?.kind === "damage" ? next : found, null);
            if (last) {
              last.sneakDamage = [row, ...hit.strikes];
              hit.strikes = [];
              continue;
            }
          }
          rows.push(row);
        }
        rows.push(...hit.strikes);
      }
      if (item.sneakDamage) rows.push(...item.sneakDamage);
      if (hit?.savage) {
        const weaponDamage = item.spellWeapon ? plans.find(next => next.step.when?.step === index && next.step.when.result === "hit"
          && next.step.effect?.kind === "damage") : item;
        if (weaponDamage) weaponDamage.savage = hit.savage;
      }
      if (item.savage && rows[0]?.expression) rows[0].savage = item.savage;
      let reminder = "";
      // 手擲的攻擊傷害只列骰式。要用總值選項目的法術仍要輸入。
      const fromAttack = check.kind === "attack" || plans[step.when?.step]?.check.kind === "attack";
      const listsDamage = row => fromAttack && !diceEnabled() && row.kind === "damage" && row.target !== "self" && Boolean(maximizeRow(row).expression);
      const needsTotal = row => options.builtInSpell && globalScope.TabletopWarlock?.patron?.needsDamageRoll([row]);
      const readDamage = async row => {
        const listed = listsDamage(row);
        if (listed && row.savage) return { ...byHand, note: row.savage + "：傷害骰擲兩次，選一次用" };
        if (listed && !needsTotal(row)) return byHand;
        // 取消輸入也不影響後面已經勾好的效果。
        return await (row.savage ? readBetterTotal(row, row.savage, options) : readTotal(row, options)) || (listed ? byHand : null);
      };
      for (const row of rows) {
        if (row.benefit && !row.benefit.isCurrent()) break;
        // 需要另外付費的命中效果，扣用失敗時不擲這一筆，其他傷害照常。
        if (row.benefit?.spend && !await row.benefit.spend(options.trigger)) {
          lines.push(row.benefit.name + "所需的資源已變更，這次沒有追加。");
          continue;
        }
        const raw = isNumericRow(row) ? await readDamage(row) : row.opening ? { total: 0, equation: "0" } : null;
        const rolled = resolveAttackDamage(row, raw, attackEffect);
        if (sameActor && !sameActor()) return { ok: false, reason: "canceled", results };
        if (isNumericRow(row) && !rolled) {
          // 資源已經扣掉才取消輸入點數，仍要列出來請玩家自己擲。
          if (row.benefit?.spend) lines.push(`${row.label}：請自行擲 ${row.expression}。`, ...(row.notes || []));
          void finish();
          return { ok: true, results };
        }
        if (rolled) {
          if (row.commitHit && !row.commitHit()) {
            lines.push(row.label + "：狀態或剩餘次數已變更，這次不追加。");
            continue;
          }
          if (row.followHit) options.followOn.start = () => row.followHit({ marked: hit.marked, trigger: options.trigger });
          if (!row.benefit && pending?.strike && !pending.strike.isCurrent()) break;
          if (row.benefit?.state && !globalScope.TabletopMode.setBenefitUsed(row.benefit, true)) break;
          if (dealsDamage(rolled) && pending?.strike) reminder ||= moveReminder(pending.strike, row.damageType);
          results.push(rolled);
          rolledEntries.push({ row, result: rolled });
          if (!noDamage && dealsDamage(rolled) && row.kind === "damage" && row.target !== "self"
            && (vexing.has(index) || vexing.has(step.when?.step))) rememberVex();
          if (row.kind === "temporary-hp") await options.chooseAdditionalHp?.(rolled.total, options.trigger);
          if (rolled.byHand) {
            if (!noDamage) globalScope.TabletopVeil?.end("造成傷害", { undo: options.undo });
          } else if (options.canApply?.() !== false) await applyRow(row, noDamage && row.kind === "damage" && row.target !== "self" ? 0 : rolled.total, options);
        }
        if (row.line?.targetSave) globalScope.TabletopVeil?.end("迫使豁免", { undo: options.undo });
        const resolved = await row.line?.resolve?.(options.trigger);
        lines.push(resolved || row.line || resultLine(rolled?.note ? { ...row, detail: parts(row.detail, rolled.note) } : row, rolled), ...(row.notes || []));
        const note = await row.afterHit?.(options.trigger);
        if (note) lines.push(note);
        if (!noDamage && row.afterDamage && dealsDamage(rolled)) {
          const effect = await row.afterDamage(options.trigger);
          if (effect) lines.push(effect);
        }
        // 好幾項能力共用的資源只在最後寫一次餘量。
        if (row.closingNote) closing.push(row.closingNote());
      }
      if (reminder) lines.push(reminder);
      (item.spellWeapon ? closing : lines).push(...masteryNotes);
    }
    void finish();
    return { ok: true, results };
  }

  // 擒抱與推撞的豁免和結果合成一句，念給目標聽就懂。
  function describeSave({ step, check }) {
    const abilities = step.check.abilities.map(ability => abilityLabels[ability]).join("或");
    return { label: [step.detail && step.detail + "。", `請目標做${abilities}豁免（目標自選），`,
      check.dc === null ? "請確認 DC。" : `DC ${check.dc}。`, step.effect.text].filter(Boolean).join("") };
  }

  // 名稱粗體、說明另起一行的勾選卡，整張卡都是點擊範圍。
  function createChoiceCard(name, detail) {
    const label = document.createElement("label");
    label.className = "tabletop-cast-form__choice";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.stateTransient = "true";
    const copy = document.createElement("span");
    copy.className = "tabletop-cast-metamagic__copy";
    const title = document.createElement("strong");
    title.textContent = name;
    const note = document.createElement("small");
    note.textContent = detail;
    copy.append(title, note);
    label.append(input, copy);
    return { label, input, title, note };
  }

  // 命中視窗選了接著再攻擊一次的能力時，等玩家看完這一擊的結果才開始。
  async function run(steps, options = {}) {
    const followOn = {};
    let closed;
    const result = await runSteps(steps, { ...options, followOn, onFinish(promise) {
      closed = promise;
      options.onFinish?.(promise);
    } });
    if (followOn.start) {
      await closed;
      await followOn.start();
    }
    return result;
  }

  const running = new Set();
  // saveSentence：只有一次目標豁免時，把豁免與失敗的結果寫成一句。
  async function runSteps(steps, options) {
    const normalized = options.directEffect ? normalizeClassAction(steps) : normalize(steps, options.spellCast?.spellLevel, options.builtInSpell === true, false, Boolean(options.attack));
    if (!normalized?.length) return { ok: false, reason: "invalid-steps", results: [] };
    const expanded = options.spellCast ? resolveSpellSteps(normalized, options.spellCast) : normalized;
    const resolved = options.halfOnAvoid ? expanded?.map(step => step.check?.kind === "target-save" && step.effect?.kind === "damage"
      ? { ...step, onSuccess: "half" } : step) : expanded;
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
      if (options.saveSentence) rows.splice(0, rows.length, ...plans.map(describeSave));
      if (!canRollRows(rows)) return { ok: false, reason: "invalid-expression", results: [] };
      if (options.hpBefore === undefined && rows.some(healsSelf)) {
        options = { ...options, hpBefore: globalScope.TabletopMode?.getLifeStatus?.().currentHp };
      }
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
        // 大地之援的治療和目標豁免無關。傷害與治療各擲一次，共用同一筆消耗。
        const paired = plans.length === 2 && hasSave && plans[0].step.effect?.kind === "damage"
          && plans[1].check.kind === "direct" && plans[1].step.effect?.kind === "healing" && !plans[1].step.when;
        if ((!paired && plans.length !== 1) || (!hasSave && check.kind !== "direct")
          || rows.length !== index + plans.length || !rows.slice(index).every(isNumericRow)) {
          return { ok: false, reason: "invalid-expression", results: [] };
        }
        for (const [offset, plan] of plans.entries()) {
          const row = rows[index + offset];
          if (!row.expression || target === "skip" || (row.kind === "damage" && !options.rollDamage) || globalScope.DiceRoller?.isEnabled?.()) continue;
          const total = await manualTotal(row, options, false, plan);
          if (!Number.isSafeInteger(total)) return { ok: false, reason: "canceled", results: [] };
          rows[index + offset] = { ...row, fixed: Math.max(row.min, total) * (row.multiplier || 1), expression: undefined,
            detail: parts(row.detail, row.multiplier && `${total} × ${row.multiplier}`) };
        }
        // 檢定結果由玩家判斷。只擲一次，成功後才交給呼叫端重新檢查並扣用資源。
        if (options.confirmBonus && rows[index].kind === "bonus") {
          const result = await readTotal(rows[index], options);
          if (!result || options.canApply?.() === false || !await options.confirmBonus(result.total)) {
            return { ok: false, reason: "canceled", results: result ? [result] : [] };
          }
          const spent = await options.commit(target);
          return { ok: spent, reason: spent ? "" : "commit", results: [result] };
        }
      }
      const commit = await options.commit?.(target);
      if (commit === false || commit?.ok === false) return { ok: false, reason: "commit", results: [] };
      if (target === "skip") {
        globalScope.AppDialog.notify(parts(options.title, options.summary, "這次不給予臨時 HP。"));
        return { ok: true, results: [] };
      }
      if (options.directEffect && target === "self" && rows[0].kind === "temporary-hp" && globalScope.TabletopMode.getLifeStatus().temporaryHp) {
        return await chooseTemporaryHp(rows[0], options);
      }
      const d20 = plans.filter(item => member("attack", "check", "self-save")(item.check.kind));
      if (options.chooseAdditionalHp || plans.some((item, index) => needsOutcome(item, index, plans, target, options))
        || d20.some(item => (item.spellSave && globalScope.DiceRoller?.isEnabled?.()) || needsD20Choice(item.check.kind, item.advantage, item.d20))
        || (plans.some(item => item.check.kind === "attack")
          && (globalScope.TabletopMode?.getSteadyAim?.()?.ready || hasConditionalAttackAdvantage()))
        || rows.some(row => row.expression && (row.target === "self" || row.kind === "healing") && !globalScope.DiceRoller?.isEnabled?.())
        || (!globalScope.DiceRoller?.isEnabled?.() && options.builtInSpell && globalScope.TabletopWarlock?.patron?.needsDamageRoll(rows))
        || rows.some(row => row.target === "self" && row.kind === "damage")) {
        return await runStaged(plans, options, target);
      }
      for (const { step } of plans) {
        if (globalScope.TabletopActions?.spendAttackAmmo?.(step.check) === false) return { ok: false, reason: "ammunition", results: [] };
      }
      if (plans.some(item => item.check.kind === "target-save")) globalScope.TabletopVeil?.end("迫使豁免", { undo: options.undo });
      return present(rows, options);
    } finally {
      if (key) running.delete(key);
    }
  }

  globalScope.TabletopResolution = Object.freeze({ MAX_STEPS, MAX_REPEATS, CANTRIP_TIERS, normalize, normalizeUser, materialize, normalizeClassAction, describeSteps,
    readTotal,
    resolveSpellSteps, getD20Minimum, getCancelRollMode, getD20RollNotes, needsD20Choice, d20Actions, askD20Mode, prepareD20, chooseD20Minimum, rollD20, rollCreatureAttack, present, run, report, showSummary, applyEffect, describeOwnHp, createChoiceCard, getColossusSlayer, hasFollowUps, rememberFollowUp, createFollowUpField, createTargetPicker, createHealingTargetControl, criticalExpression, rollTurnDamage, rollSneakAttack, rollUnarmedDamage, describeManualRoll });
})(typeof window !== "undefined" ? window : globalThis);
