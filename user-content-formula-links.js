"use strict";

// 房規的作用域只沿作品本身的掛載方向查找。檢查匯入檔時只讀候選庫，不能借用本機的同名作品。
const UserFormulaLinks = (() => {
  const types = ["classes", "subclasses", "optionLibraries", "classOptions", "races", "feats", "items", "spells", "creatures", "backgrounds"];
  const fields = new Set(["text", "summary", "description", "append", "dice", "expr", "formula", "amountFormula", "dcFormula"]);
  const creatureFields = new Set(["ac", "value", "passivePerception", "bonus", "fixed", "dc", "escapeDc", "count"]);
  const creatureParts = new Set(["hp", "saves", "skills", "bonusActions", "reactions", "legendary", "lair", "list",
    "attack", "hit", "onHit", "save", "failure", "onFail", "multiattack"]);
  const creatureText = new Set(["until", "trigger", "response", "targetText"]);
  const handles = new Set(["features", "effects", "traits", "hints", "hint", "state", "optionSet", "options", "items", "use", "uses", "actions", "upgrades",
    "workState", "acBonus", "speedBonus", "saveBonus", "checkBonus", "initiativeBonus", "attackBonus", "damage", "attack", "value",
    "resource", "start", "restoreUse", "recover", "short", "long", "temporaryHp", "maxCost", "resolution", "effect", "check", "count", "formulas", "grants", "stateGrants"]);
  const reference = /〔(?:主職・)?(?:#[1-9]\d{0,2}|[\p{Script=Han}a-zA-Z][\p{Script=Han}a-zA-Z0-9]{0,11})〕/gu;
  const classIdOf = (work, library) => {
    if (!work) return "";
    if (work.class && (!work.id || work.id.startsWith("user-sc-"))) return work.class;
    if (work.attach?.kind === "class" && (!work.id || work.id.startsWith("user-ol-"))) return work.attach.id;
    if (work.attach?.kind === "subclass" && (!work.id || work.id.startsWith("user-ol-"))) return library.subclasses?.find(sub => sub.id === work.attach.id)?.class || "";
    if (work.kind === "invocation" && work.id?.startsWith("user-co-")) return "warlock";
    if (work.kind === "metamagic" && work.id?.startsWith("user-co-")) return "sorcerer";
    return /^user-cl-/.test(work.id) ? work.id : "";
  };
  const parentOf = (work, library) => {
    if (!work || (work.id && !/^user-(?:sc|ol)-/u.test(work.id))) return null;
    const id = classIdOf(work, library);
    return library.classes?.find(entry => entry.id === id) || null;
  };
  const findWork = (key, library) => {
    if (!key || typeof key === "object") return key;
    const id = /^(user-[a-z]+-[a-z0-9]{8})(?:-|$)/.exec(key)?.[1] || key;
    for (const type of types) {
      const work = library[type]?.find(row => (row.id || row.spellId) === id);
      if (work) return work;
    }
    return null;
  };
  // 不掃描未知欄位、標題或外部作品 ID。文字中的大括號仍交給既有填空及規則連結。
  function visit(work, apply) {
    const creature = work.id?.startsWith("user-creature-");
    function walk(item, path, selectable) {
      if (Array.isArray(item)) return item.forEach((child, i) => walk(child, path + "[" + i + "]", selectable));
      if (!item || typeof item !== "object") return;
      if (item.use?.maxCost !== undefined) selectable = true;
      for (const [key, value] of Object.entries(item)) {
        if (key === "uses" && Array.isArray(value)) continue; // 魔法物品用法為純文字。
        const field = path ? path + "." + key : key;
        if (typeof value === "string" && (fields.has(key) || (creature && (creatureFields.has(key) || creatureText.has(key) || path === "saves")))) {
          const out = apply(value, creature && creatureText.has(key) ? "text" : key, field, selectable, item);
          if (out !== undefined && out !== value) item[key] = out;
        } else if (handles.has(key) || (creature && creatureParts.has(key)) || value?.kind === "formula") walk(value, field, selectable);
      }
    }
    walk(work, "", false);
  }
  function convert(work, parent, decode) {
    if (!work) return work;
    const copy = JSON.parse(JSON.stringify(work));
    const convertOne = decode ? UserFormulas.decode : UserFormulas.encode;
    visit(copy, (text, key) => {
      if (["text", "summary", "description", "append"].includes(key)) {
        return text.replace(reference, token => convertOne(token, work, parent));
      }
      if (key === "dice" && !UserFormulas.isFormulaDice(text)) return text;
      return convertOne(text, work, parent);
    });
    return copy;
  }
  // v10 的額外鍵可能碰巧與正式欄位同名。改用等長保留鍵，不啟用碰撞的舊資料。
  function preserve(value, keys) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    let copy = value;
    for (const key of keys) if (Object.hasOwn(value, key)) {
      if (copy === value) copy = { ...value };
      let alternate = key.toUpperCase();
      for (let n = 1; Object.hasOwn(copy, alternate); n++) alternate = "X" + String(n).padStart(key.length - 1, "0");
      copy[alternate] = copy[key];
      delete copy[key];
    }
    return copy;
  }
  function migrate(library) {
    const next = { ...library };
    for (const kind of types) if (Array.isArray(library[kind])) {
      next[kind] = library[kind].map(raw => {
        let work = preserve(raw, ["formulas", "formulaSeq"]);
        if (!["classes", "subclasses"].includes(kind) || !Array.isArray(work?.features)) return work;
        work = { ...work, features: work.features.map(feature => {
          if (!feature || typeof feature !== "object" || Array.isArray(feature)) return feature;
          const value = { ...feature };
          if (value.resource) value.resource = preserve(value.resource, ["restoreUse"]);
          if (value.state) {
            value.state = preserve(value.state, ["shieldDie"]);
            if (value.state.start?.use) value.state = { ...value.state, start: { ...value.state.start, use: preserve(value.state.start.use, ["maxCost"]) } };
          }
          if (Array.isArray(value.actions)) value.actions = value.actions.map(action => action?.use
            ? { ...action, use: preserve(action.use, ["maxCost"]) } : action);
          return value;
        }) };
        return work;
      });
    }
    return next;
  }

  const disallowedAbility = (name, includeModifiers) => /^(?:DC)?(?:力量|敏捷|體質|智力|感知|魅力)(?:值|DC)?$/u.test(name)
    && (includeModifiers || name.length > 2);

  function inspect(library, kinds, templates) {
    for (const kind of kinds) for (const [index, work] of library[kind].entries()) {
      const fail = (field, message) => ({ path: kind + "[" + index + "]", issues: [{ field, message }] });
      if (!Object.hasOwn(work, "formulas") && !Object.hasOwn(work, "formulaSeq") && !/〔|"(?:dice|formula|dcFormula|amountFormula)"/.test(JSON.stringify(work))) continue;
      const parent = parentOf(work, library);
      const classId = classIdOf(work, library);
      const allowParent = Boolean(work.class || ["class", "subclass"].includes(work.attach?.kind));
      const names = templates.formulaNames(classId, kind, work, library);
      const canSpend = kind === "classes" || kind === "subclasses";
      const spendName = { 本次消耗: { kind: "number" } };
      const context = { work, parent, allowParent, names, parentNames: parent ? templates.formulaNames(parent.id, "classes", parent, library) : undefined };
      if (work.formulas !== undefined || work.formulaSeq !== undefined) {
        const problem = UserFormulas.validate(work, canSpend ? { ...context, names: { ...names, ...spendName },
          parentNames: { ...context.parentNames, ...spendName } } : context);
        if (problem) return fail("formulas", problem);
        if (kind !== "classes" && work.formulas?.some(row => row.shared)) return fail("formulas", "只有主職可開放共用公式。");
      }
      let issue = null;
      visit(work, (text, key, path, selectable, row) => {
        if (issue || key === "expr") return;
        const prose = ["text", "summary", "description", "append"].includes(key);
        const hasRef = key === "dice" ? UserFormulas.isFormulaDice(text) : UserFormulas.isExpression(text);
        if (prose && !hasRef) return;
        if (prose && !work.formulaSeq && !text.includes("〔主職・#")) return;
        const optionCount = path.endsWith(".optionSet.count.formula");
        const passive = /(?:^|\.)(acBonus|speedBonus|checkBonus|saveBonus|initiativeBonus|attackBonus)\.(value|attack|damage)\.formula$/u.test(path);
        if ((optionCount || passive) && UserFormulas.dependencies(text, context).some(name =>
          /^(?:法術(?:DC|攻擊|命中)|本次消耗)$/u.test(name) || disallowedAbility(name, optionCount))) {
          issue = fail(path, optionCount ? "可選項數只可依等級、成長表或基礎熟練加值計算。" : "給予加值只可使用等級、成長表、熟練與屬性調整值。");
          return;
        }
        if (!prose && !passive && !optionCount && !hasRef && !["dcFormula","amountFormula"].includes(key) && row.kind !== "formula"
          && !path.endsWith("Cost.formula") && !path.includes(".recover.") && !text.includes("{本次消耗}")) return;
        const useSpend = canSpend && selectable && !path.endsWith("maxCost.formula");
        const vars = useSpend ? { ...names, ...spendName } : names;
        const expressions = prose ? text.match(reference) || [] : [text];
        for (const expr of expressions) {
          const expected = key === "dice" ? "dice" : key === "dcFormula" || (key === "formula" && !path.includes(".effect.")) ? "number" : undefined;
          const result = UserFormulas.evaluate(expr, { ...context, names: vars, checkOnly: true, kind: expected,
            parentNames: useSpend ? { ...context.parentNames, ...spendName } : context.parentNames });
          if (!result.ok && !(allowParent && !parent && result.missing)) { issue = fail(path, result.error); return; }
        }
      });
      if (issue) return issue;
      if (work.formulas || parent || work.table?.length) Object.assign(work, convert(work, parent, false));
    }
    return null;
  }

  function api({session, templates, globalScope, kinds}) {
    const get = key => findWork(key, session.state);
    const parentFor = work => parentOf(work, session.state);
    function evaluateFormula(expr, key, extraValues = {}, { snapshot = false } = {}) {
      const work = get(key);
      if (!work) return { ok: false, missing: true, error: "找不到公式所屬的作品。" };
      const parent = parentFor(work);
      const allowParent = Boolean(work.class || ["class", "subclass"].includes(work.attach?.kind));
      if (snapshot) {
        const values = { ...extraValues };
        for (const [alias, name] of Object.entries(templates.NAME_ALIASES)) values[alias] = values[name];
        return UserFormulas.evaluate(expr, { work, parent, values, allowParent });
      }
      const classId = classIdOf(work, session.state);
      const level = extraValues.職業等級 ?? (classId ? templates.characterClassLevel(classId) : extraValues.等級);
      const local = templates.subclassNameContext(classId, work.table, level);
      const supplied = globalScope.document ? globalScope.UserContent.getUserTextValues(local) : local.values;
      const values = { ...supplied, ...extraValues };
      for (const [alias, name] of Object.entries(templates.NAME_ALIASES)) values[alias] = values[name];
      const parentValues = parent ? { ...values, ...templates.subclassNameContext(parent.id, parent.table, level).values } : undefined;
      return UserFormulas.evaluate(expr, { work, parent, values, parentValues, allowParent });
    }
    function renderFormulaText(text, key, extraValues = {}, options = {}) {
      if (!text?.includes("〔")) return text;
      const work = get(key);
      if (!work || (!work.formulaSeq && !text.includes("〔主職・"))) return text;
      return text.replace(reference, (token, offset) => {
        const result = evaluateFormula(token, work, extraValues, options);
        if (!result.ok) return options.snapshot ? UserFormulas.decode(token, work, parentFor(work)) : "—";
        if (result.kind === "number" && result.value <= 0 && /^[dD]\d/u.test(text.slice(offset + token.length))) return result.value + "\u2060";
        return String(result.value);
      });
    }
    // 選項會影響給予，給予又影響角色卡。這裡不讀角色卡的最終數值或目前的法術 DC。
    function evaluatePassiveFormula(expr, key, context = {}) {
      const work = get(key);
      if (!work) return { ok: false, missing: true };
      const classId = classIdOf(work, session.state);
      const level = context.classLevel ?? (classId ? templates.characterClassLevel(classId) : null);
      const total = globalScope.getCharacterTotalLevel?.(null, { withoutClass: true }) || level || 1;
      const values = { ...templates.subclassNameContext(classId, work.table, level).values, 等級: total,
        熟練: context.proficiencyBonus ?? globalScope.calculateProficiencyBonus?.(total) };
      if (context.abilityModifier) {
        for (const [id, name] of kinds.ABILITIES) values[name] = context.abilityModifier(id);
      }
      return UserFormulas.evaluate(expr, { work, parent: parentFor(work), values, kind: "number" });
    }
    function resolveFormulaSteps(steps, key, values, options = {}) {
      if (!steps?.some(step => step.check?.dcFormula || step.effect?.amountFormula)) return { ok: true, steps };
      let error = "";
      const resolved = globalScope.TabletopResolution.materialize(steps, options.spellLevel, (expr, dc) => {
        const result = evaluateFormula(expr, key, values, options);
        if (!result.ok) error = result.error;
        else if (dc && (result.kind !== "number" || result.value < 0 || result.value > 99)) error = "難度等級須在 0～99 之間。";
        else if (result.kind === "number" && (result.value < 0 || result.value > 999)) error = "結算數值須在 0～999 之間。";
        return error ? null : result.value;
      });
      return resolved ? { ok: true, steps: resolved } : { ok: false, error: error || "結算公式超出數值或骰式上限。" };
    }
    function getFormulaReferences(work, n) {
      const target = work?.formulas?.find(row => row.n === n);
      if (!work || !target) return [];
      return [...session.state.subclasses, ...session.state.optionLibraries].filter(child => {
        if (parentFor(child)?.id !== work.id) return false;
        let used = false;
        visit(child, text => { if (text.includes("〔主職・#" + n + "〕") || text.includes("〔主職・" + target.name + "〕")) used = true; });
        return used;
      }).map(child => child.name);
    }
    return {
      formulaParent: work => { const parent = parentFor(work); return parent && JSON.parse(JSON.stringify(parent)); },
      getFormulaReferences, evaluateFormula, evaluatePassiveFormula, renderFormulaText, resolveFormulaSteps,
      isFormulaDice: UserFormulas.isFormulaDice,
      encodeFormulaWork: (work, parent = parentFor(work)) => convert(work, parent, false),
      decodeFormulaWork: (work, parent = parentFor(work)) => convert(work, parent, true),
      describeFormulaText: (text, key) => {
        const work = get(key);
        return work && text?.includes("〔") ? text.replace(reference, token => UserFormulas.decode(token, work, parentFor(work))) : text;
      }
    };
  }
  return Object.freeze({ migrate, inspect, api });
})();
