"use strict";

// 房規的作用域只沿作品本身的掛載方向查找。檢查匯入檔時只讀候選庫，不能借用本機的同名作品。
const UserFormulaLinks = (() => {
  const types = ["classes", "subclasses", "optionLibraries", "classOptions", "races", "feats", "items", "spells", "creatures", "backgrounds"];
  const reference = /〔(?:主職・)?(?:#[1-9]\d{0,2}|[\p{Script=Han}a-zA-Z][\p{Script=Han}a-zA-Z0-9]{0,11})〕/gu;
  const idKinds = { cl: "classes", sc: "subclasses", ol: "optionLibraries", co: "classOptions", race: "races",
    feat: "feats", item: "items", creature: "creatures", bg: "backgrounds" };
  // 驗證整庫時由呼叫端提供種類。編輯器的新草稿可能還沒有 ID，法術則從不以 id 辨認。
  function kindOf(work) {
    if (!work) return "";
    if (typeof work.nameZh === "string" && (work.spellId || !work.id)) return "spells";
    if (typeof work.id === "string") return idKinds[/^user-([a-z]+)-/u.exec(work.id)?.[1]] || "";
    return work.attach ? "optionLibraries" : work.class ? "subclasses" : "";
  }
  const tableOf = (work, kind = kindOf(work)) => ["classes", "subclasses", "optionLibraries"].includes(kind) ? work.table : undefined;
  const spendKind = kind => kind === "classes" || kind === "subclasses";
  const allowsParent = (work, kind = kindOf(work)) => kind === "subclasses"
    || (kind === "optionLibraries" && ["class", "subclass"].includes(work.attach?.kind));
  function scopeOf(work, kind = kindOf(work)) {
    if (!work) return work;
    return { ...work, table: tableOf(work, kind), class: kind === "subclasses" ? work.class : undefined,
      attach: kind === "optionLibraries" ? work.attach : undefined, id: kind === "spells" ? work.spellId : work.id };
  }
  const classIdOf = (work, library, kind = kindOf(work)) => {
    if (kind === "classes") return work.id;
    if (kind === "subclasses") return work.class;
    if (kind === "optionLibraries" && work.attach?.kind === "class") return work.attach.id;
    if (kind === "optionLibraries" && work.attach?.kind === "subclass") return library.subclasses?.find(sub => sub.id === work.attach.id)?.class || "";
    if (kind === "classOptions" && work.kind === "invocation") return "warlock";
    if (kind === "classOptions" && work.kind === "metamagic") return "sorcerer";
    return "";
  };
  const parentOf = (work, library, kind = kindOf(work)) => {
    if (!allowsParent(work, kind)) return null;
    const id = classIdOf(work, library, kind);
    return library.classes?.find(entry => entry.id === id) || null;
  };
  const findWork = (key, library) => {
    if (!key || typeof key === "object") return key;
    const id = /^(user-[a-z]+-[a-z0-9]{8})(?:-|$)/.exec(key)?.[1] || key;
    for (const type of types) {
      const work = library[type]?.find(row => (type === "spells" ? row.spellId : row.id) === id);
      if (work) return work;
    }
    return null;
  };
  // 只走驗證器實際接受公式或敘述的路徑。額外欄位即使名稱、內容和公式完全相同，也不啟用。
  const amount = { formula: true };
  const bonus = { value: amount };
  const grants = { acBonus: bonus, speedBonus: bonus, saveBonus: bonus, checkBonus: bonus, initiativeBonus: bonus,
    attackBonus: { attack: amount, damage: amount } };
  const benefits = { grants, stateGrants: { grants } };
  const prose = { text: true };
  const tips = { summary: true, hint: prose, hints: prose };
  const resolution = { check: { dcFormula: true }, effect: { amountFormula: true } };
  const roll = { dice: true, resolution };
  const actions = { ...roll, upgrades: { dice: true, text: true } };
  const variableUse = { maxCost: amount };
  const classAction = { ...actions, use: variableUse };
  const resource = { uses: amount };
  const optionSet = { count: amount, items: { text: true, grants } };
  const feature = { ...tips, ...benefits, text: true, optionSet, actions: classAction,
    resource: { ...resource, recover: { short: amount, long: amount } },
    state: { temporaryHp: amount, start: { use: variableUse } } };
  const damage = { dice: true, fixed: true };
  const entry = { text: true, trigger: "text", response: "text", attack: { bonus: true }, hit: damage,
    onHit: { escapeDc: true, until: "text" }, multiattack: { count: true },
    save: { dc: true, targetText: "text", failure: damage, onFail: { until: "text" } } };
  const schemas = {
    classes: { features: feature, spellcasting: { prepared: bonus } }, subclasses: { features: feature },
    optionLibraries: { resource, options: { ...tips, ...benefits, text: true, actions, use: roll } },
    classOptions: { ...tips, ...benefits, text: true, actions, ...roll },
    feats: { ...benefits, resource, actions, optionSet, effects: { ...tips, text: true } },
    races: { traits: { ...tips, ...benefits, text: true, resource, actions, optionSet } },
    items: { ...tips, text: true, grants },
    spells: { description: true, resolution },
    creatures: { ac: true, hp: { value: true, dice: true }, passivePerception: true,
      saves: { str: true, dex: true, con: true, int: true, wis: true, cha: true }, skills: { bonus: true },
      traits: entry, actions: entry, bonusActions: entry, reactions: entry, legendary: { actions: entry },
      lair: { text: true, actions: { list: prose }, effects: { list: prose } } }
  };
  const proseField = key => key === "text" || key === "summary" || key === "description";
  function visit(work, apply, kind = kindOf(work)) {
    function walk(item, schema, path, selectable) {
      if (Array.isArray(item)) return item.forEach((child, i) => walk(child, schema, path + "[" + i + "]", selectable));
      if (!item || typeof item !== "object") return;
      if (schema === classAction) selectable = item.use?.maxCost !== undefined;
      for (const [key, next] of Object.entries(schema)) {
        const value = item[key];
        if (value === undefined) continue;
        const field = path ? path + "." + key : key;
        if (typeof next === "object") walk(value, next, field, selectable);
        else if (typeof value === "string") {
          const out = apply(value, next === "text" ? "text" : key, field, selectable, item);
          if (out !== undefined && out !== value) item[key] = out;
        }
      }
    }
    walk(work, { formulas: { expr: true }, workState: { grants }, ...schemas[kind] }, "", false);
  }
  function referenceTexts(work, kind = kindOf(work)) {
    const texts = [];
    visit(work, (text, key) => { if (proseField(key)) texts.push(text); }, kind);
    // 物品用法在跑團動作中顯示，選項庫介紹在選項頁顯示。兩者可連結生物，但不代入公式。
    if (kind === "items" && Array.isArray(work.uses)) {
      for (const use of work.uses) if (typeof use?.text === "string") texts.push(use.text);
    }
    if (kind === "optionLibraries" && typeof work.intro === "string") texts.push(work.intro);
    return texts;
  }
  function convert(work, parent, decode, scope = scopeOf(work), kind = kindOf(work), changes) {
    if (!work) return work;
    const copy = JSON.parse(JSON.stringify(work));
    const convertOne = decode ? UserFormulas.decode : UserFormulas.encode;
    visit(copy, (text, key, path, selectable) => {
      if (key === "dice" && !UserFormulas.isFormulaDice(text, selectable)) return text;
      const converted = proseField(key) ? text.replace(reference, token => convertOne(token, scope, parent))
        : convertOne(text, scope, parent, spendKind(kind));
      if (changes && converted !== text) changes.changed = true;
      return converted;
    }, kind);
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

  // 第 11 版的背景會原樣保留不認得的 grants。第 12 版開始給予語言，先把舊資料移到保留鍵。
  function reserveBackgroundGrants(library) {
    return Array.isArray(library.backgrounds)
      ? { ...library, backgrounds: library.backgrounds.map(work => preserve(work, ["grants"])) } : { ...library };
  }

  const disallowedAbility = (name, includeModifiers) => /^(?:DC)?(?:力量|敏捷|體質|智力|感知|魅力)(?:值|DC)?$/u.test(name)
    && (includeModifiers || name.length > 2);

  // 選項庫與所掛子職的表各有自己的序號。只在公式脈絡合併，儲存仍各自擁有原表。
  // {#1} 指庫自己的第一欄，{#子職1} 指所掛子職的第一欄，改名時不必重寫庫。
  function optionFormulaTable(own = [], attached = []) {
    // 子職改名後可能與庫內原有欄同名。保留兩個來源，避免重開時將兩欄都綁到庫內。
    return [...own, ...attached.map(column => ({ ...column, n: "子職" + column.n,
      label: own.some(local => local.label === column.label) ? "子職・" + column.label : column.label }))];
  }
  function formulaScope(work, library, kind = kindOf(work)) {
    const scope = scopeOf(work, kind);
    if (kind !== "optionLibraries" || scope.attach?.kind !== "subclass") return { work: scope, canSpend: spendKind(kind) };
    const subclass = library.subclasses.find(row => row.id === scope.attach.id);
    if (!subclass) return { work: scope, missingSubclass: Boolean(scope.attach.id?.startsWith("user-sc-")) };
    if (!subclass.table?.length) return { work: scope };
    return { work: { ...scope, table: optionFormulaTable(scope.table, subclass.table) } };
  }

  function formulaClassId(work, library, templates, kind = kindOf(work)) {
    return classIdOf(work, library, kind) || (kind === "optionLibraries" && work.attach?.kind === "subclass"
      ? templates.builtinSubclassClassId(work.attach.id) : "");
  }

  function inspect(library, kinds, templates) {
    const changes = { changed: false };
    for (const kind of kinds) for (const [index, work] of library[kind].entries()) {
      const fail = (field, message) => ({ path: kind + "[" + index + "]", issues: [{ field, message }] });
      if (!Object.hasOwn(work, "formulas") && !Object.hasOwn(work, "formulaSeq") && !/〔|"(?:dice|formula|dcFormula|amountFormula)"/.test(JSON.stringify(work))) continue;
      const parent = parentOf(work, library, kind);
      const classId = formulaClassId(work, library, templates, kind);
      const allowParent = allowsParent(work, kind);
      const scope = formulaScope(work, library, kind);
      const names = templates.formulaNames(classId, kind, scope.work);
      const canSpend = scope.canSpend;
      const spendName = { 本次消耗: { kind: "number" } };
      const context = { ...scope, parent, allowParent, names, parentNames: parent ? templates.formulaNames(parent.id, "classes", parent) : undefined };
      if (work.formulas !== undefined || work.formulaSeq !== undefined) {
        const problem = UserFormulas.validate(context.work, canSpend ? { ...context, names: { ...names, ...spendName },
          parentNames: { ...context.parentNames, ...spendName } } : context);
        if (problem) return fail("formulas", problem);
        if (kind !== "classes" && work.formulas?.some(row => row.shared)) return fail("formulas", "只有主職可開放共用公式。");
      }
      let issue = null;
      const checkedProse = new Set();
      visit(work, (text, key, path, selectable, row) => {
        if (issue || key === "expr") return;
        const prose = proseField(key);
        const hasRef = key === "dice" ? UserFormulas.isFormulaDice(text, selectable) : UserFormulas.isExpression(text);
        if ((prose || key === "dice") && !hasRef) return;
        if (prose && !work.formulaSeq && !text.includes("〔主職・#")) return;
        const optionCount = path.endsWith(".optionSet.count.formula");
        const passive = /(?:^|\.)(acBonus|speedBonus|checkBonus|saveBonus|initiativeBonus|attackBonus)\.(value|attack|damage)\.formula$/u.test(path);
        const prepared = path === "spellcasting.prepared[0].value.formula";
        if ((optionCount || passive || prepared) && UserFormulas.dependencies(text, context).some(name =>
          /^(?:法術(?:DC|攻擊|命中)|本次消耗)$/u.test(name) || disallowedAbility(name, optionCount))) {
          issue = fail(path, optionCount ? "可選項數只可依等級、成長表或基礎熟練加值計算。"
            : prepared ? "準備法術數只可使用等級、成長表、熟練與屬性調整值。" : "給予加值只可使用等級、成長表、熟練與屬性調整值。");
          return;
        }
        if (!prose && !passive && !optionCount && !prepared && !hasRef && !["dcFormula","amountFormula"].includes(key) && row.kind !== "formula"
          && !path.endsWith("Cost.formula") && !path.includes(".recover.") && !text.includes("{本次消耗}")) return;
        const useSpend = canSpend && selectable && !path.endsWith("maxCost.formula");
        const vars = useSpend ? { ...names, ...spendName } : names;
        const expressions = prose ? text.match(reference) || [] : [text];
        for (const expr of expressions) {
          if (prose) {
            const key = useSpend ? "spend:" + expr : expr;
            if (checkedProse.has(key)) continue;
            checkedProse.add(key);
          }
          const expected = key === "dice" ? "dice" : key === "dcFormula" || (key === "formula" && !path.includes(".effect.")) ? "number" : undefined;
          const result = UserFormulas.evaluate(expr, { ...context, names: vars, checkOnly: true, kind: expected,
            parentNames: useSpend ? { ...context.parentNames, ...spendName } : context.parentNames });
          if (!result.ok && !(allowParent && !parent && result.missing)) { issue = fail(path, result.error); return; }
        }
      }, kind);
      if (issue) return issue;
      if (work.formulas || parent || context.work.table?.length) {
        Object.assign(work, convert(work, parent, false, context.work, kind, changes));
      }
    }
    return changes;
  }

  function api({ session, templates, globalScope, kinds, libraryNameContext }) {
    const get = key => findWork(key, session.state);
    const parentFor = work => parentOf(work, session.state);
    // 顯示、給予與結算套用相同的等級來源。先傳入等級，避免在計算給予時重查有效專長。
    function localValues(work, classLevel, total) {
      const classId = formulaClassId(work, session.state, templates);
      const level = classLevel ?? (classId ? templates.characterClassLevel(classId) : null);
      if (kindOf(work) === "optionLibraries") {
        const byClass = allowsParent(work);
        return libraryNameContext(work, byClass ? level : total);
      }
      return templates.subclassNameContext(classId, tableOf(work), level);
    }
    const totalLevel = fallback => globalScope.getCharacterTotalLevel?.(null, { withoutClass: true }) || fallback || 1;
    function currentScope(work) {
      const scope = formulaScope(work, session.state);
      if (scope.missingSubclass) scope.names = templates.formulaNames("", "optionLibraries", scope.work);
      return scope;
    }
    function evaluateFormula(expr, key, extraValues = {}, { snapshot = false } = {}) {
      const work = get(key);
      if (!work) return { ok: false, missing: true, error: "找不到公式所屬的作品。" };
      const parent = parentFor(work);
      const scope = currentScope(work);
      const allowParent = allowsParent(work);
      if (snapshot) {
        const values = { ...extraValues };
        for (const [alias, name] of Object.entries(templates.NAME_ALIASES)) values[alias] = values[name];
        return UserFormulas.evaluate(expr, { ...scope, parent, values, allowParent });
      }
      const local = localValues(work, extraValues.職業等級, extraValues.等級 ?? totalLevel());
      const supplied = globalScope.document ? globalScope.UserContent.getUserTextValues(local) : local.values;
      const values = { ...supplied, ...extraValues };
      for (const [alias, name] of Object.entries(templates.NAME_ALIASES)) values[alias] = values[name];
      const parentValues = parent ? { ...values, ...templates.subclassNameContext(parent.id, parent.table, local.values.職業等級).values } : undefined;
      return UserFormulas.evaluate(expr, { ...scope, parent, values, parentValues, allowParent, spendValues: extraValues });
    }
    function renderFormulaText(text, key, extraValues = {}, options = {}) {
      if (!text?.includes("〔")) return text;
      const work = get(key);
      if (!work || (!work.formulaSeq && !text.includes("〔主職・"))) return text;
      const results = new Map();
      return text.replace(reference, (token, offset) => {
        if (!results.has(token)) results.set(token, evaluateFormula(token, work, extraValues, options));
        const result = results.get(token);
        if (!result.ok) return options.snapshot ? UserFormulas.decode(token, work, parentFor(work)) : "—";
        if (result.kind === "number" && result.value <= 0 && /^[dD]\d/u.test(text.slice(offset + token.length))) return result.value + "\u2060";
        return String(result.value);
      });
    }
    // 選項會影響給予，給予又影響角色卡。這裡不讀角色卡的最終數值或目前的法術 DC。
    function evaluatePassiveFormula(expr, key, context = {}) {
      const work = get(key);
      if (!work) return { ok: false, missing: true };
      const total = totalLevel(context.classLevel);
      const local = localValues(work, context.classLevel, total);
      const values = { ...local.values, 等級: total,
        熟練: context.proficiencyBonus ?? globalScope.calculateProficiencyBonus?.(total) };
      if (context.abilityModifier) {
        for (const [id, name] of kinds.ABILITIES) values[name] = context.abilityModifier(id);
      }
      return UserFormulas.evaluate(expr, { ...currentScope(work), parent: parentFor(work), values, kind: "number" });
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
      encodeFormulaWork: (work, parent = parentFor(work)) => convert(work, parent, false, formulaScope(work, session.state).work),
      decodeFormulaWork: (work, parent = parentFor(work)) => convert(work, parent, true, formulaScope(work, session.state).work),
      describeFormulaText: (text, key) => {
        const work = get(key);
        return work && text?.includes("〔") ? text.replace(reference, token => UserFormulas.decode(token, work, parentFor(work))) : text;
      }
    };
  }
  return Object.freeze({ migrate, reserveBackgroundGrants, inspect, api, referenceTexts, optionFormulaTable });
})();
