(function attachTabletopResolution(globalScope) {
  "use strict";

  const MAX_STEPS = 8;
  const abilities = ["str", "dex", "con", "int", "wis", "cha"];
  const abilityLabels = { str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" };
  const kindLabels = { damage: "傷害", healing: "治療量", "temporary-hp": "臨時 HP", manual: "手動處理" };
  const outcomeLabels = { hit: "命中", miss: "未命中", failure: "失敗", success: "成功" };
  const own = (object, key) => Object.hasOwn(object, key);
  const isInteger = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
  const isRecord = value => value !== null && Object.prototype.toString.call(value) === "[object Object]";
  const hasFields = (value, keys) => isRecord(value) && Object.keys(value).every(key => keys.includes(key));
  const optional = (object, key, check) => !own(object, key) || check(object[key]);
  const isText = (value, max) => typeof value === "string" && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
  const isAbility = value => abilities.includes(value);
  const member = (...values) => value => values.includes(value);

  function isDiceFormula(value) {
    if (!isText(value, 100)) return false;
    const formula = value.replace(/\s+/g, "").replace(/−/g, "-").toLowerCase();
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

  function isEffect(effect, check) {
    if (!hasFields(effect, ["kind", "formula", "fixed", "add", "target", "damageType", "text", "min"])) return false;
    if (effect.kind === "manual") return hasFields(effect, ["kind", "text"]) && isText(effect.text, 400) && Boolean(effect.text.trim());
    if (!own(kindLabels, effect.kind)) return false;
    const formula = own(effect, "formula");
    const fixed = own(effect, "fixed");
    const weapon = check?.kind === "attack" && member("weapon", "unarmed")(check.attack);
    return (formula !== fixed || (!formula && !fixed && weapon && effect.kind === "damage" && !own(effect, "add")))
      && optional(effect, "formula", isDiceFormula)
      && optional(effect, "fixed", value => isInteger(value, 0, 999))
      && optional(effect, "add", isAdd)
      && optional(effect, "target", value => member("display", "self")(value) || (effect.kind === "healing" && value === "choice"))
      && optional(effect, "damageType", value => effect.kind === "damage" && isText(value, 32) && Boolean(value.trim()))
      && optional(effect, "text", value => isText(value, 400))
      && optional(effect, "min", value => isInteger(value, 0, 999));
  }

  function cloneFrozen(value) {
    if (Array.isArray(value)) return Object.freeze(value.map(cloneFrozen));
    if (isRecord(value)) return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneFrozen(child)])));
    return value;
  }

  function normalize(steps) {
    if (!Array.isArray(steps) || steps.length > MAX_STEPS) return null;
    for (const [index, step] of steps.entries()) {
      if (!hasFields(step, ["label", "detail", "check", "effect", "when", "onSuccess"])
        || !optional(step, "label", value => isText(value, 160))
        || !optional(step, "detail", value => isText(value, 600))
        || !optional(step, "check", isCheck)
        || !optional(step, "effect", value => isEffect(value, step.check))
        || (!step.effect && (!step.check || step.check.kind === "direct"))
        || !optional(step, "onSuccess", member("half", "none"))) return null;
      if (step.onSuccess === "half" && (step.effect?.kind !== "damage" || !member("target-save", "self-save")(step.check?.kind))) return null;
      if (step.when) {
        const { step: prior, result } = step.when;
        if (!hasFields(step.when, ["step", "result"]) || !isInteger(prior, 0, index - 1)) return null;
        const checkKind = steps[prior].check?.kind;
        if (!checkKind || checkKind === "direct" || (checkKind === "attack" ? !member("hit", "miss")(result) : !member("success", "failure")(result))) return null;
      } else if (own(step, "when")) return null;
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

  function readCheck(check, attack, numbers) {
    if (!check || check.kind === "direct") return { kind: "direct" };
    if (check.kind === "attack") {
      const alternative = check.attack === "spell" && !numbers.lockAttack && isAbility(check.ability) && check.ability !== numbers.ability
        ? globalScope.getSpellCastingBreakdown?.(check.ability, { sources: globalScope.TabletopMode?.getEffectSources?.() })
        : null;
      const bonus = numberFrom(check.bonus ?? (check.attack === "spell" ? alternative?.attack.total ?? numbers.attackBonus : attack?.attackBonus));
      const type = { weapon: "武器", unarmed: "徒手", spell: "法術" }[check.attack];
      const distance = { melee: "近戰", ranged: "遠程" }[check.mode || attack?.mode] || "";
      return { kind: check.kind, bonus, label: distance + type + "攻擊命中", detail: parts(attack?.label, "對照目標 AC 判定命中") };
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
    return steps.map(step => {
      const attack = step.check?.kind === "attack" ? getAttack(step.check, step.effect, options, numbers) : null;
      const check = readCheck(step.check, attack, numbers);
      const effect = step.effect;
      const values = [];
      let note = step.detail;
      if (effect?.kind === "manual") note = parts(note, effect.text);
      else if (effect) {
        // 自創法術的明確傷害與治療才吃物品加值。沒有寫數值的攻擊沿用武器／徒手的傷害。
        const bonus = (effect.formula || effect.fixed !== undefined) && options.spellEffectBonuses?.[effect.kind];
        const added = addValue(effect.add, numbers);
        const extra = added === null ? null : added + (bonus?.value || 0);
        if (bonus && extra !== null) note = parts(note, bonus.label);
        if (extra === null) note = parts(note, "缺少加值來源，請手動計算" + kindLabels[effect.kind]);
        else if (effect.formula) values.push({ expression: effect.formula + (extra ? suffix(extra) : "") });
        else if (effect.fixed !== undefined) values.push({ fixed: Math.max(effect.min ?? 0, effect.fixed + extra) });
        else values.push(...(attack?.damage || []));
        if (!values.length && extra !== null) note = parts(note, "請使用武器或徒手的手動數值");
      }
      const label = step.label || check.label || kindLabels[effect?.kind] || "結算";
      return { step, label, check, attack, note: parts(note, effect?.kind !== "manual" && effect?.text), values };
    });
  }

  function describeSteps(steps) {
    return (normalize(steps) || []).map(({ label, check, effect, when, onSuccess }, index) => {
      const ability = abilityLabels[check?.ability] || (check?.ability === "spellcasting" ? "施法屬性" : "");
      const attack = { weapon: "武器", unarmed: "徒手", spell: "法術" }[check?.attack] || "";
      const distance = { melee: "近戰", ranged: "遠程" }[check?.mode] || "";
      const checkLabel = check?.kind === "target-save" ? check.abilities.map(id => abilityLabels[id]).join("／") + "豁免"
        : ({ attack: distance + attack + "攻擊", "self-save": "自身" + ability + "豁免", check: (check?.skill || ability) + "檢定" })[check?.kind];
      const dc = check?.dc;
      const dcLabel = typeof dc === "number" ? "DC " + dc : dc?.source === "spell" ? "施法 DC"
        : dc?.source === "ability" ? "DC 8＋熟練＋" + abilityLabels[dc.ability] : "";
      const amount = effect?.formula || effect?.fixed;
      return [label || "第 " + (index + 1) + " 步", when && "第 " + (when.step + 1) + " 步" + outcomeLabels[when.result] + "時",
        checkLabel, check?.kind === "attack" && ability, dcLabel, effect && kindLabels[effect.kind],
        amount === undefined ? "" : String(amount), effect?.kind === "manual" && effect.text,
        effect?.target === "self" && "套用自身", effect?.target === "choice" && "自己或他人",
        onSuccess === "half" && "成功減半"].filter(Boolean).join("・");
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
    const row = { label: check.label, detail: check.detail };
    if (check.kind === "target-save") return [row];
    if (check.bonus === null) return [{ ...row, detail: parts(row.detail, "缺少數值，請手動擲骰") }];
    const displayLabel = label === row.label ? label : label + "｜" + row.label;
    return [{ ...row, label: displayLabel, expression: "1d20" + suffix(check.bonus) }];
  }

  function effectRows(item, target, outcome = null) {
    const { step, check, label, values, note } = item;
    const effect = step.effect;
    const condition = outcome ? ""
      : check.kind === "attack" ? "命中時套用"
        : check.kind === "target-save" || (check.kind === "self-save" && check.dc !== null)
          ? (step.onSuccess === "half" ? "失敗時受到完整傷害" : "失敗時套用") : "";
    if (!effect || effect.kind === "manual") return note ? [{ label, detail: parts(effect && condition, note) }] : [];
    const actualTarget = effect.target === "choice" ? target : effect.target || "display";
    if (!values.length) return note ? [{ label: kindLabels[effect.kind], detail: note }] : [];
    return values.map(value => {
      const type = value.damageType || effect.damageType;
      const typeLabel = globalScope.getDamageTypeLabel?.(type) || type;
      const heading = (value.label || label).split("｜");
      const kindLabel = effect.kind === "healing" && heading.includes("治療") ? "治療" : kindLabels[effect.kind];
      const resultLabel = [...new Set([...heading, kindLabel, typeLabel].filter(Boolean))].join("｜");
      return {
        ...value, label: resultLabel, detail: parts(condition, note),
        min: effect.min ?? 0,
        target: actualTarget, kind: effect.kind, onSuccess: step.onSuccess, outcome
      };
    });
  }

  function summarizeRow(row, result = null) {
    const amount = result?.equation ?? row.expression ?? row.fixed;
    const half = row.onSuccess === "half" && (result || Number.isFinite(row.fixed))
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
    if (row.target !== "self") return;
    const finalAmount = row.outcome === "success" && row.onSuccess === "half" ? reportedHalf(amount) : amount;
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
    return globalScope.AppDialog?.requestNumber?.({
      title: options.title || "結算",
      message: parts(row.label, row.expression, row.detail),
      inputLabel: "手動擲骰總值",
      min: isCheckRoll ? -999 : 0,
      max: 99999,
      trigger: options.trigger,
      cancelLabel: "取消",
      confirmLabel: "確定"
    });
  }

  async function readTotal(row, options, isCheckRoll = false) {
    if (Number.isSafeInteger(row.fixed)) return globalScope.DiceRoller?.recordFixedResult?.(row.fixed, row.label)
      || { total: row.fixed, equation: String(row.fixed) };
    const result = globalScope.DiceRoller?.rollExpression?.(row.expression, { label: row.label, min: row.min, notify: false });
    if (Number.isSafeInteger(result?.total)) return result;
    const manual = await manualTotal(row, options, isCheckRoll);
    if (!Number.isSafeInteger(manual)) return null;
    const total = Math.max(row.min ?? -999, manual);
    return { total, equation: String(total) };
  }

  async function pickOutcome(item, result, options) {
    const { check } = item;
    if (check.dc !== null && check.dc !== undefined && result && check.kind !== "target-save") {
      return result.total >= check.dc ? "success" : "failure";
    }
    const values = check.kind === "attack" ? ["hit", "miss"] : ["failure", "success"];
    return globalScope.AppDialog?.showContent?.({
      title: item.label,
      message: parts(check.label, result?.equation, check.detail, "選擇這次判定的結果"),
      trigger: options.trigger,
      cancelLabel: "結束結算",
      actions: values.map(value => ({ label: outcomeLabels[value], value }))
    });
  }

  function needsOutcome(item, index, plans, target) {
    const { check, step } = item;
    if (check.kind === "direct") return false;
    const writes = step.effect?.target === "self" || (step.effect?.target === "choice" && target === "self");
    const fromPrior = plans.some(next => next.step.when?.step === index);
    const checkWithDc = member("self-save", "check")(check.kind) && check.dc !== null;
    return (writes && (check.kind !== "check" || checkWithDc)) || fromPrior || (checkWithDc && Boolean(step.effect));
  }

  async function runStaged(plans, options, target) {
    const outcomes = new Map();
    const results = [];
    const lines = [];
    for (const [index, item] of plans.entries()) {
      const { check, step } = item;
      if (step.when && outcomes.get(step.when.step) !== step.when.result) continue;
      if (options.canApply?.() === false) break;
      if (globalScope.TabletopActions?.spendAttackAmmo?.(step.check) === false) {
        if (lines.length) void showSummary(lines, options);
        return { ok: false, reason: "ammunition", results };
      }
      const checkRow = checkRows(item)[0];
      const result = checkRow?.expression ? await readTotal(checkRow, options, true) : null;
      if (checkRow?.expression && !result) break;
      if (checkRow) {
        if (result) results.push(result);
        lines.push(summarizeRow(checkRow, result));
      }
      const outcome = needsOutcome(item, index, plans, target) ? await pickOutcome(item, result, options) : null;
      if (outcome === false || options.canApply?.() === false) break;
      if (outcome) outcomes.set(index, outcome);
      if (outcome === "miss" || (outcome === "success" && member("target-save", "self-save")(check.kind) && step.onSuccess !== "half")
        || (outcome === "failure" && check.kind === "check" && check.dc !== null)) {
        lines.push(item.label + "｜" + outcomeLabels[outcome]);
        continue;
      }
      for (const row of effectRows(item, target, outcome)) {
        const rolled = isNumericRow(row) ? await readTotal(row, options) : null;
        if (isNumericRow(row) && !rolled) {
          void showSummary(lines, options);
          return { ok: true, results };
        }
        if (rolled) {
          results.push(rolled);
          if (options.canApply?.() !== false) await applyRow(row, rolled.total, options);
        }
        lines.push(summarizeRow(row, rolled));
      }
    }
    void showSummary(lines, options);
    return { ok: true, results };
  }

  const running = new Set();
  async function run(steps, options = {}) {
    const normalized = normalize(steps);
    if (!normalized?.length) return { ok: false, reason: "invalid-steps", results: [] };
    const key = options.key ?? options.trigger;
    if (key && running.has(key)) return { ok: false, reason: "busy", results: [] };
    if (key) running.add(key);
    try {
      const target = await pickHealingTarget(normalized, options);
      if (!target || options.canApply?.() === false) return { ok: false, reason: "canceled", results: [] };
      const plans = buildPlan(normalized, options);
      const rows = plans.flatMap(item => [...checkRows(item), ...effectRows(item, target)]);
      if (!canRollRows(rows)) return { ok: false, reason: "invalid-expression", results: [] };
      const ammoBlocker = globalScope.TabletopActions?.getAttackAmmoBlocker?.(normalized);
      if (ammoBlocker) {
        globalScope.AppDialog?.notify?.(ammoBlocker, { tone: "warning" });
        return { ok: false, reason: "ammunition", results: [] };
      }
      const commit = await options.commit?.();
      if (commit === false || commit?.ok === false) return { ok: false, reason: "commit", results: [] };
      if (plans.some((item, index) => needsOutcome(item, index, plans, target))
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

  globalScope.TabletopResolution = Object.freeze({ MAX_STEPS, normalize, describeSteps, present, run, applyEffect, createHealingTargetControl });
})(typeof window !== "undefined" ? window : globalThis);
