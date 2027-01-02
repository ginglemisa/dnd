(function attachTabletopResolutionEditor(globalScope) {
  "use strict";

  const abilities = { str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" };
  const checks = { direct: "直接生效", attack: "攻擊", "target-save": "目標豁免", "self-save": "自身豁免", check: "屬性／技能檢定" };
  const effects = { damage: "傷害", healing: "治療", "temporary-hp": "臨時 HP", manual: "說明／手動處理", "": "只進行判定" };
  const damageTypes = { "": "沿用原本設定或不指定", acid: "強酸", bludgeoning: "鈍擊", cold: "冷凍", fire: "火焰",
    force: "力場", lightning: "閃電", necrotic: "黯蝕", piercing: "穿刺", poison: "毒素", psychic: "心靈",
    radiant: "光耀", slashing: "揮砍", thunder: "雷鳴" };
  const results = { hit: "命中", miss: "未命中", failure: "失敗", success: "成功" };
  const manualAmount = "請填入有效骰式或 0～999 的整數。";
  const node = (tag, className = "", text = "") => {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };

  function setChoices(select, choices, value = select.value) {
    select.replaceChildren(...Object.entries(choices).map(([key, label]) => {
      const option = node("option", "", label);
      option.value = key;
      return option;
    }));
    if (Object.hasOwn(choices, value)) select.value = value;
  }

  function create(saved, { spellLevel, formulas = true } = {}) {
    const resolution = globalScope.TabletopResolution;
    const spell = spellLevel !== undefined;
    const element = node("details", "tabletop-resolution-editor");
    const title = node("summary", "", "擲骰與效果結算（選填）");
    const body = node("div", "tabletop-resolution-editor__body");
    const list = node("div", "tabletop-resolution-editor__list");
    const preview = node("div", "tabletop-resolution-editor__preview");
    preview.setAttribute("aria-live", "polite");
    const add = node("button", "tabletop-compact-button", "＋ 新增步驟");
    add.type = "button";
    const rows = [];
    let edited = false;
    const hint = spell ? "新增步驟後，施法時會依這些設定結算。"
      : "新增步驟後，玩家可在跑團使用這個動作時結算。";
    body.append(node("p", "user-content-note", hint + "可設定攻擊、豁免、傷害或治療，並依上一步的結果決定下一步。"), list, add, preview);
    element.append(title, body);

    function read() {
      if (!rows.length) return undefined;
      const steps = !edited && Array.isArray(saved) ? saved : rows.map(row => row.read());
      const normalized = resolution.normalizeUser(steps, spellLevel);
      if (!normalized) throw new Error("請檢查結算步驟的骰式、數值、次數和套用條件。");
      return normalized;
    }

    function refresh() {
      title.textContent = "擲骰與效果結算（選填）" + (rows.length ? "　" + rows.length + " 步" : "");
      add.disabled = rows.length >= resolution.MAX_STEPS;
      rows.forEach((row, index) => row.update(index));
      if (!rows.length) {
        preview.textContent = spell ? "使用法術敘述與可點骰式。" : "使用說明與既有骰式。";
        return;
      }
      try {
        const steps = read();
        const descriptions = resolution.describeSteps?.(steps, spellLevel) ?? steps.map(step =>
          [step.label, checks[step.check?.kind || "direct"], effects[step.effect?.kind || ""],
            step.effect?.amountFormula || step.effect?.formula || step.effect?.fixed].filter(value => value !== undefined && value !== "").join("・"));
        const summary = node("ol");
        for (const text of descriptions) summary.append(node("li", "", text));
        preview.replaceChildren(node("strong", "", "結算預覽"), summary);
      } catch (error) {
        preview.textContent = error.message;
      }
    }

    function addRow(value = {}, focus = false) {
      const step = node("fieldset", "tabletop-resolution-editor__step");
      const legend = node("legend");
      const grid = node("div", "tabletop-resolution-editor__grid");
      const fields = {};
      const remove = node("button", "user-content-item__remove", "移除步驟");
      remove.type = "button";
      step.append(legend, grid, remove);
      const input = (key, label, value, choices, { type = "text", maxLength, parent = grid } = {}) => {
        const wrap = node("label", "tabletop-resolution-editor__field");
        const control = node(choices ? "select" : "input");
        control.dataset.stateTransient = "true";
        control.setAttribute("aria-label", label);
        if (choices) setChoices(control, choices, value);
        else {
          control.type = type;
          if (maxLength) control.maxLength = maxLength;
          if (type === "number") {
            control.inputMode = "numeric";
            control.step = "1";
          }
          control.value = value ?? "";
        }
        wrap.append(node("span", "", label), control);
        parent.append(wrap);
        fields[key] = { control, wrap };
        return control;
      };
      const val = key => fields[key].control.value;
      const show = (key, visible) => {
        fields[key].wrap.hidden = !visible;
        fields[key].control.disabled = !visible;
      };
      const check = value.check || {};
      const effect = value.effect || {};
      const dc = check.dc;
      const bySource = effect.fixed === undefined && !effect.formula && ["weapon", "unarmed"].includes(check.attack);
      input("label", "步驟名稱（選填）", value.label, null, { maxLength: 160 });
      input("when", "何時執行", value.when ? `${value.when.step}:${value.when.result}` : "", { "": "一律執行" });
      input("check", "判定", check.kind || "direct", checks);
      input("attack", "攻擊來源", check.attack || (spell ? "spell" : "weapon"), { weapon: "武器", unarmed: "徒手", spell: "法術" });
      input("mode", "攻擊方式", check.mode || "", { "": "照來源", melee: "近戰", ranged: "遠程" });
      input("hand", "使用手", check.hand || "", { "": "目前來源", main: "主手", off: "副手" });
      input("skill", "檢定種類", check.skill || "", { "": "屬性檢定",
        ...Object.fromEntries(Object.keys(globalScope.CharacterSkillAbilities || {}).map(key => [key, key])) });
      input("ability", "使用屬性", check.ability || "current", { current: "照來源", spellcasting: "施法屬性", ...abilities });
      input("save", "豁免屬性", check.abilities?.[0] || check.ability || "dex", abilities);
      for (let index = 1; index < 6; index += 1) {
        input(`saveAlt${index}`, "目標可改用的豁免屬性（選填）", check.abilities?.[index] || "", { "": "無", ...abilities });
      }
      const dcSources = { fixed: "固定 DC", ...(formulas ? { formula: "公式" } : {}), spell: "施法來源的 DC", ability: "8＋熟練＋屬性調整值" };
      input("dcSource", "難度等級", check.dcFormula ? "formula" : typeof dc === "number" ? "fixed" : dc?.source || (check.kind === "check" ? "" : spell ? "spell" : "fixed"),
        { "": "只擲出檢定結果", ...dcSources });
      input("dcValue", "固定 DC", typeof dc === "number" ? dc : 10, null, { type: "number" });
      const dcInput = input("dcFormula", "DC 公式", check.dcFormula, null, { maxLength: 120 });
      if (formulas) globalScope.UserFormulaEditor?.attach(dcInput, { label: "DC 公式", compact: true });
      input("dcAbility", "DC 使用屬性", dc?.ability || "str", abilities);
      input("bonus", "固定判定加值（選填）", check.bonus, null, { type: "number" });
      input("effect", "效果", value.effect ? effect.kind : value.check ? "" : "damage",
        spell ? { ...effects, value: "其他數值（只顯示）" } : effects);
      input("amountKind", "數值", effect.amountFormula ? "expr" : effect.fixed !== undefined ? "fixed" : bySource ? "source" : "dice",
        { dice: "擲骰", fixed: "固定值", ...(formulas ? { expr: "公式" } : {}), source: "目前武器／徒手傷害" });
      input("formula", "骰式", effect.formula, null, { maxLength: 100 }).placeholder = "例如 2d6+3";
      const amountInput = input("amountFormula", "數值或骰式公式", effect.amountFormula, null, { maxLength: 120 });
      if (formulas) globalScope.UserFormulaEditor?.attach(amountInput, { label: "結算公式", kind: "either", compact: true });
      input("fixed", "固定值", effect.fixed, null, { type: "number" });
      input("add", "加值來源（選填）", effect.add?.source || "", { "": "無", ability: "屬性調整值",
        spellcasting: "施法調整值", "class-level": "職業等級", proficiency: "熟練加值" });
      input("addAbility", "加值使用屬性", effect.add?.ability || "str", abilities);
      const classes = { ...Object.fromEntries((globalScope.UserContent?.getSpellClassOptions?.() || [])
        .map(({ id, name }) => [id, name])), ...Object.fromEntries([...(document.getElementById("class")?.options || [])]
        .filter(option => option.value).map(option => [option.value, option.text])) };
      if (effect.add?.classId && !Object.hasOwn(classes, effect.add.classId)) classes[effect.add.classId] = effect.add.classId;
      input("addClass", "使用職業", effect.add?.classId || "", { "": "請選擇職業", ...classes });
      input("min", "效果最低值（選填）", effect.min, null, { type: "number" });
      input("damageType", "傷害類型", effect.damageType || "", { ...damageTypes,
        ...(effect.damageType && !Object.hasOwn(damageTypes, effect.damageType) ? { [effect.damageType]: effect.damageType } : {}) });
      input("damageTarget", "傷害處理方式", effect.kind === "damage" ? effect.target || "display" : "display",
        { display: "只顯示傷害數值", self: "對自己套用傷害" });
      input("healingTarget", "可以治療誰", effect.kind === "healing" ? effect.target || "display" : "display",
        { display: "僅限他人", self: "僅限自己", choice: "自己或他人" });
      const healingNote = node("small", "", "顯示治療量，由玩家告知他人。");
      fields.healingTarget.wrap.append(healingNote);
      input("temporaryTarget", "臨時 HP 套用", effect.kind === "temporary-hp" ? effect.target || "display" : "display",
        { display: "顯示臨時 HP", self: "自動更新自己的臨時 HP" });
      input("text", "說明", effect.text, null, { maxLength: 400 });
      input("onSuccess", "豁免成功時", value.onSuccess || "none", { none: "無效果", half: "傷害減半" });
      const scaling = node("details", "tabletop-resolution-editor__scaling");
      const scalingTitle = node("summary");
      const cantrip = node("div", "tabletop-resolution-editor__grid");
      const upcast = node("div", "tabletop-resolution-editor__grid");
      if (spell) {
        scaling.open = Boolean(value.scaling);
        scaling.append(scalingTitle, cantrip, upcast);
        step.insertBefore(scaling, remove);
        cantrip.append(node("p", "user-content-note", `填入該等級起使用的值，留空沿用前一級。每步最多結算 ${resolution.MAX_REPEATS} 次。`));
        for (const level of resolution.CANTRIP_TIERS) {
          const tier = value.scaling?.tiers?.[level];
          input(`formula${level}`, `${level} 級骰式`, tier?.formula, null, { maxLength: 100, parent: cantrip }).placeholder = "例如 2d10";
          input(`fixed${level}`, `${level} 級固定值`, tier?.fixed, null, { type: "number", parent: cantrip });
          input(`text${level}`, `${level} 級效果說明`, tier?.text, null, { maxLength: 400, parent: cantrip });
          input(`repeat${level}`, `${level} 級結算次數`, tier?.repeat, null, { type: "number", parent: cantrip }).placeholder = "例如 2";
        }
        const perSlot = value.scaling?.perSlot;
        upcast.append(node("p", "user-content-note", `每比原環位高一環，就加上填入的骰數、固定值或額外次數。升至九環時，每個骰式最多 100 顆骰，每步最多結算 ${resolution.MAX_REPEATS} 次。`));
        input("upcastDice", "每環額外骰數", perSlot?.dice, null, { maxLength: 12, parent: upcast }).placeholder = "例如 1d6";
        input("upcastFixed", "每環額外固定值", perSlot?.fixed, null, { type: "number", parent: upcast }).placeholder = "例如 2";
        input("upcastRepeat", "每升一環增加的執行次數", perSlot?.repeat, null, { type: "number", parent: upcast }).placeholder = "例如 1";
      }

      function readScaling() {
        if (!spell || scaling.hidden) return undefined;
        const filled = keys => Object.fromEntries(keys.flatMap(([key, field]) => {
          if (fields[field].control.disabled) return [];
          const control = fields[field].control;
          if (control.validity.badInput) throw new Error("請填入有效的法術成長數值。");
          const value = control.value.trim();
          return value ? [[key, control.type === "number" ? Number(value) : value]] : [];
        }));
        if (spellLevel === 0) {
          const tiers = Object.fromEntries(resolution.CANTRIP_TIERS.flatMap(level => {
            const values = filled(["formula", "fixed", "text", "repeat"].map(key => [key, key + level]));
            return Object.keys(values).length ? [[level, values]] : [];
          }));
          return Object.keys(tiers).length ? { tiers } : undefined;
        }
        const perSlot = filled([["dice", "upcastDice"], ["fixed", "upcastFixed"], ["repeat", "upcastRepeat"]]);
        return Object.keys(perSlot).length ? { perSlot } : undefined;
      }

      const whenDraft = { value: value.when ? `${value.when.step}:${value.when.result}` : "" };

      const row = {
        update(index) {
          legend.textContent = `步驟 ${index + 1}`;
          const kind = val("check");
          const attack = kind === "attack";
          const save = ["target-save", "self-save"].includes(kind);
          const targetSave = kind === "target-save";
          const effect = val("effect");
          const amount = Boolean(effect && effect !== "manual");
          const derivedAmount = attack && val("attack") !== "spell" && effect === "damage";
          setChoices(fields.amountKind.control, { dice: "擲骰", fixed: "固定值", ...(formulas ? { expr: "公式" } : {}), ...(derivedAmount ? { source: "目前武器／徒手傷害" } : {}) });
          const amountKind = val("amountKind");
          const availableWhen = { "": "一律執行" };
          rows.slice(0, index).forEach((prior, offset) => {
            const earlier = prior.checkKind();
            const outcomes = earlier === "attack" ? ["hit", "miss"]
              : earlier === "direct" ? [] : ["failure", "success"];
            for (const result of outcomes) availableWhen[`${offset}:${result}`] = `步驟 ${offset + 1}${results[result]}時`;
          });
          if (whenDraft.value && !Object.hasOwn(availableWhen, whenDraft.value)) {
            availableWhen[whenDraft.value] = "條件已失效，請重新選擇";
          }
          setChoices(fields.when.control, availableWhen, whenDraft.value);
          whenDraft.value = val("when");
          remove.disabled = rows.slice(index + 1).some(next => next.dependsOn(index));
          remove.title = remove.disabled ? "先修改後續步驟的執行條件。" : "";
          show("when", Object.keys(availableWhen).length > 1);
          show("attack", attack);
          show("mode", attack);
          show("hand", attack && val("attack") === "weapon");
          show("skill", kind === "check");
          if (attack || kind === "check") {
            setChoices(fields.ability.control, attack ? { current: "照來源", spellcasting: "施法屬性", ...abilities } : abilities);
          }
          show("ability", attack || (kind === "check" && !val("skill")));
          show("save", save);
          for (let offset = 1; offset < 6; offset += 1) {
            show(`saveAlt${offset}`, targetSave && (offset === 1 || Boolean(val(`saveAlt${offset - 1}`)) || Boolean(val(`saveAlt${offset}`))));
          }
          setChoices(fields.dcSource.control, kind === "check" ? { "": "只擲出檢定結果", ...dcSources } : dcSources);
          show("dcSource", save || kind === "check");
          show("dcValue", (save || kind === "check") && val("dcSource") === "fixed");
          show("dcFormula", (save || kind === "check") && val("dcSource") === "formula");
          show("dcAbility", (save || kind === "check") && val("dcSource") === "ability");
          show("bonus", ["attack", "self-save", "check"].includes(kind));
          show("amountKind", amount);
          show("amountFormula", amount && amountKind === "expr");
          show("formula", amount && amountKind === "dice");
          show("fixed", amount && amountKind === "fixed");
          show("add", amount && amountKind !== "source");
          show("addAbility", amount && amountKind !== "source" && val("add") === "ability");
          show("addClass", amount && amountKind !== "source" && val("add") === "class-level");
          show("min", amount && amountKind !== "source");
          show("damageType", effect === "damage");
          show("damageTarget", effect === "damage");
          show("healingTarget", effect === "healing");
          healingNote.textContent = {
            display: "顯示治療量，由玩家告知他人。",
            self: "將治療量回復到這張角色卡的 HP。",
            choice: "使用時選擇回復自身 HP 或顯示治療量。"
          }[val("healingTarget")];
          show("temporaryTarget", effect === "temporary-hp");
          show("text", effect === "manual");
          show("onSuccess", save && effect === "damage");
          if (spell) {
            const isCantrip = spellLevel === 0;
            const canUpcast = spellLevel > 0 && spellLevel < 9;
            scaling.hidden = (!isCantrip && !canUpcast) || (!effect && kind === "direct");
            scalingTitle.textContent = isCantrip ? "戲法成長（選填）" : "升環加成（選填）";
            cantrip.hidden = !isCantrip;
            upcast.hidden = !canUpcast;
            for (const level of resolution.CANTRIP_TIERS) {
              show(`formula${level}`, isCantrip && amount && amountKind === "dice");
              show(`fixed${level}`, isCantrip && amount && amountKind === "fixed");
              show(`text${level}`, isCantrip && effect === "manual");
              show(`repeat${level}`, isCantrip);
            }
            show("upcastDice", canUpcast && amount && amountKind !== "source");
            show("upcastFixed", canUpcast && amount && amountKind !== "source");
            show("upcastRepeat", canUpcast);
          }
        },
        checkKind: () => val("check"),
        dependsOn: index => whenDraft.value.split(":")[0] === String(index),
        getWhen: () => whenDraft.value,
        setWhen(choice) { whenDraft.value = choice; },
        read() {
          const result = {};
          if (val("label").trim()) result.label = val("label").trim();
          if (value.detail !== undefined) result.detail = value.detail;
          if (val("when")) {
            const [index, outcome] = val("when").split(":");
            result.when = { step: Number(index), result: outcome };
          }
          const kind = val("check");
          if (kind !== "direct" || value.check?.kind === "direct") {
            const check = result.check = { kind };
            const currentAbility = val("ability");
            if (kind === "attack") {
              check.attack = val("attack");
              if (val("mode")) check.mode = val("mode");
              if (check.attack === "weapon" && val("hand")) check.hand = val("hand");
              if (currentAbility !== "current" || value.check?.ability === "current") check.ability = currentAbility;
            } else if (kind === "target-save" || kind === "self-save") {
              const ability = val("save");
              const selected = [ability, ...Array.from({ length: 5 }, (_, index) => val(`saveAlt${index + 1}`)).filter(Boolean)];
              if (kind === "target-save" && new Set(selected).size !== selected.length) throw new Error("目標自選的豁免屬性必須不同。");
              if (kind === "target-save") check.abilities = selected;
              else check.ability = ability;
            } else if (kind === "check") {
              if (val("skill")) check.skill = val("skill");
              else check.ability = currentAbility === "current" ? "str" : currentAbility;
            }
            if (["target-save", "self-save", "check"].includes(kind)) {
              const source = val("dcSource");
              if (source === "fixed" && !val("dcValue")) throw new Error("請填入固定 DC。");
              if (source === "formula") check.dcFormula = val("dcFormula").trim();
              else if (source) check.dc = source === "fixed" ? Number(val("dcValue"))
                : source === "spell" ? { source } : { source, ability: val("dcAbility") };
            }
            if (!fields.bonus.wrap.hidden && val("bonus") !== "") check.bonus = Number(val("bonus"));
          }
          const scalingValues = readScaling();
          if (scalingValues) result.scaling = scalingValues;
          const effectKind = val("effect");
          if (!effectKind) return result;
          const effect = result.effect = { kind: effectKind };
          if (effectKind === "manual") {
            effect.text = val("text").trim();
            if (!effect.text) throw new Error("請填入手動處理的說明。");
          } else {
            const amountKind = val("amountKind");
            if (amountKind !== "source") {
              const amount = val(amountKind === "expr" ? "amountFormula" : amountKind === "fixed" ? "fixed" : "formula").trim();
              if (!amount) throw new Error(manualAmount);
              if (amountKind === "fixed") effect.fixed = Number(amount);
              else if (amountKind === "expr") effect.amountFormula = amount;
              else effect.formula = amount;
              const source = val("add");
              if (source) effect.add = { source, ...(source === "ability" ? { ability: val("addAbility") } : {}),
                ...(source === "class-level" ? { classId: val("addClass") } : {}) };
              if (val("min") !== "") effect.min = Number(val("min"));
            }
            if (effectKind === "damage" && val("damageType")) effect.damageType = val("damageType");
            if (effectKind === "damage" && (val("damageTarget") === "self" || value.effect?.target === "display")) effect.target = val("damageTarget");
            if (effectKind === "healing") effect.target = val("healingTarget");
            if (effectKind === "temporary-hp") effect.target = val("temporaryTarget");
            if (effectKind === "value" && value.effect?.target === "display") effect.target = "display";
            if (value.effect?.kind === effectKind && value.effect.text !== undefined) effect.text = value.effect.text;
          }
          if (!fields.onSuccess.wrap.hidden && (val("onSuccess") === "half" || value.onSuccess === "none")) result.onSuccess = val("onSuccess");
          return result;
        }
      };
      fields.when.control.addEventListener("change", () => { whenDraft.value = val("when"); });
      remove.addEventListener("click", () => {
        const removedIndex = rows.indexOf(row);
        rows.forEach((entry, index) => {
          if (index <= removedIndex) return;
          const [prior, outcome] = entry.getWhen().split(":");
          if (outcome && Number(prior) >= removedIndex) {
            entry.setWhen(Number(prior) === removedIndex ? "" : `${Number(prior) - 1}:${outcome}`);
          }
        });
        rows.splice(removedIndex, 1);
        step.remove();
        edited = true;
        refresh();
        add.focus();
      });
      rows.push(row);
      list.append(step);
      if (focus) {
        edited = true;
        refresh();
        fields.check.control.focus();
      }
    }

    add.addEventListener("click", () => addRow({}, true));
    body.addEventListener("change", () => { edited = true; refresh(); });
    body.addEventListener("input", event => {
      if (event.target.tagName === "SELECT") return;
      edited = true;
      refresh();
    });
    (saved || []).forEach(value => addRow(value));
    refresh();
    return { element, read, setSpellLevel(level) {
      spellLevel = level;
      edited = true;
      refresh();
    } };
  }

  globalScope.TabletopResolutionEditor = Object.freeze({ create });
})(window);
