(function attachCreatureDialog(globalScope) {
  "use strict";

  const COLLAPSE_AFTER = 8;
  const POLYMORPH_ID = "spell-polymorph";
  const GROUPS = Object.freeze([
    ["trait", "特性"], ["action", "動作"], ["bonus", "附贈動作"],
    ["reaction", "反應"], ["legendary", "傳奇動作"]
  ]);
  const tabletop = () => globalScope.TabletopMode;
  const catalog = () => globalScope.BestiaryCatalog;
  const diceEnabled = () => Boolean(globalScope.DiceRoller?.isEnabled?.());
  const signed = number => globalScope.formatSignedValue(number);
  const notify = (message, tone) => globalScope.AppDialog?.notify(message, { tone });

  function el(tag, text = "", className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function button(label, handler, disabled = false, className = "tabletop-compact-button") {
    const control = el("button", label, className);
    control.type = "button";
    control.disabled = disabled;
    control.addEventListener("click", () => handler(control));
    return control;
  }

  function damageText(damage) {
    return damage.expression ? `${damage.expression} ${damage.type}` : `${damage.fixed} ${damage.type}`;
  }

  function attackReachText(action, { compact = false } = {}) {
    const attack = action.attack || {};
    if (compact && attack.reach) return `近戰 ${attack.reach} 呎`;
    if (compact && attack.range) return `遠程 ${attack.range.join("／")} 呎`;
    const distance = [attack.reach ? `觸及 ${attack.reach} 呎` : "", attack.range ? `射程 ${attack.range.join("／")} 呎` : ""].filter(Boolean).join("或");
    return [attack.kind, distance].filter(Boolean).join("・");
  }

  // 按鈕和報讀仍指出是哪個動作，留在裝置的擲骰紀錄不含私人怪物或條目名稱。
  const historyName = (creatureId, label) => catalog()?.isMMId(creatureId) ? "形態" : label;

  function appendTextParts(target, parts, rollLabel, disabled = false, creatureId = "") {
    for (const part of parts) {
      if (!part.dice) { target.append(document.createTextNode(part.text)); continue; }
      if (!diceEnabled()) { target.append(document.createTextNode(`${part.dice} ${part.after}`)); continue; }
      const roll = el("button", part.dice, "tabletop-dice-expression");
      roll.type = "button";
      roll.disabled = Boolean(disabled);
      roll.setAttribute("aria-label", `擲${rollLabel}：${part.dice} ${part.after}`);
      roll.addEventListener("click", () => globalScope.DiceRoller?.rollExpression?.(part.dice, { label: `${historyName(creatureId, rollLabel)}：${part.dice} ${part.after}` }));
      target.append(roll, document.createTextNode(` ${part.after}`));
    }
  }

  function weaponField(list, term, ...children) {
    const item = el("div", "", "tabletop-weapon-field");
    const description = el("dd");
    description.append(...children);
    item.append(el("dt", term, "sr-only"), description);
    list.appendChild(item);
    return item;
  }

  // 擲骰關閉時只留數值，不放按不動的按鈕。
  function inlineRoll(text, label, roll, disabled) {
    if (!diceEnabled()) return el("span", text, "tabletop-roll-value");
    const control = el("button", text, "tabletop-inline-roll");
    control.type = "button";
    control.disabled = disabled;
    control.setAttribute("aria-label", `擲${label}`);
    control.addEventListener("click", roll);
    return control;
  }

  function rollButton(target, label, expression) {
    const control = diceEnabled() ? button(label, () => globalScope.DiceRoller?.rollExpression(expression, { label })) : el("span", label);
    if (diceEnabled()) control.setAttribute("aria-label", `擲${label}`);
    target.append(control);
    return control;
  }

  // 角色自己的形態沿用一般命中的優劣勢、祝福和攻擊後消耗。其他生物獨立擲骰。
  async function rollOwnAttack(action, label, trigger) {
    const context = { d20Kind: "attack", attack: "beast", ranged: Boolean(action.attack?.range) };
    const choose = globalScope.TabletopSpells?.getAttackAdvantage?.(context);
    const roll = choose ? await choose(trigger) : {};
    if (!roll || !trigger.isConnected || !diceEnabled()) return;
    const result = await globalScope.TabletopResolution.rollD20({
      count: 1, sides: 20, modifier: action.hit, includeModifier: true, label,
      ...context, bonusDie: tabletop()?.getBlessing?.(), ...roll
    }, trigger);
    if (result) {
      roll.aim?.use();
      roll.followUps?.use();
      globalScope.TabletopRogue?.finishSingleAttack();
    }
  }

  // 跑團武器區和生物視窗共用同一份野獸攻擊數字及骰子控制項。
  function createBeastAttackCard(action, { creatureName, creatureId, used, primalNote, recoveryControl, onResolve }) {
    const card = el("section", "", "weapon-attack-card tabletop-weapon-attack-card druid-beast-attack-card");
    card.dataset.beastAction = action.id;
    card.setAttribute("aria-label", `${action.name}野獸攻擊`);
    const list = el("dl", "", "weapon-attack-fields tabletop-weapon-fields");
    const rollLabel = `${creatureName}${action.name}`;
    const name = historyName(creatureId, rollLabel);
    weaponField(list, "名稱", el("span", action.name, "druid-beast-attack-card__name"));
    weaponField(list, "命中", inlineRoll(signed(action.hit), `${rollLabel}命中`,
      event => rollOwnAttack(action, `${name}命中`, event.currentTarget), used));
    weaponField(list, "傷害", ...(action.damage || []).map(damage => damage.expression
      ? inlineRoll(damageText(damage), `${rollLabel}傷害 ${damageText(damage)}`, () => globalScope.DiceRoller?.rollExpression?.(damage.expression, { label: `${name}：${damageText(damage)}` }), used)
      : el("span", damageText(damage), "druid-beast-attack-card__fixed")));
    const note = el("div", "", "druid-beast-attack-card__note");
    note.append(el("span", attackReachText(action), "druid-beast-attack-card__reach"));
    if (action.textParts) {
      const effect = el("span", "", "druid-beast-attack-card__effect");
      appendTextParts(effect, action.textParts, rollLabel, used, creatureId);
      note.append(effect);
    } else if (action.text) note.append(el("span", action.text, "druid-beast-attack-card__effect"));
    if (primalNote) note.append(el("span", primalNote, "druid-beast-attack-card__effect"));
    const extras = [];
    for (const item of (action.conditional || []).filter(entry => !entry.inText)) {
      const row = el("div", "", "druid-button-row");
      rollButton(row, `${item.name} ${item.expression}（條件成立時）`, item.expression).disabled ||= used;
      extras.push(row);
    }
    if (recoveryControl) extras.push(recoveryControl);
    const noteField = weaponField(list, "備註", note, ...extras);
    noteField.classList.add("druid-beast-attack-card__note-field");
    card.append(list);
    if (onResolve) {
      const footer = el("div", "", "tabletop-weapon-footer");
      const controls = el("div", "", "tabletop-weapon-controls");
      const resolve = button("攻擊結算", onResolve, Boolean(used), "tabletop-compact-button tabletop-action-resource-use");
      resolve.setAttribute("aria-label", `${rollLabel}攻擊結算`);
      controls.append(resolve);
      footer.append(controls);
      card.append(footer);
    }
    return card;
  }

  function recoveryThreshold(action) {
    const threshold = /^recharge-([456])$/.exec(action.recovery || "");
    return threshold ? Number(threshold[1]) : 0;
  }

  function usageLimit(action) {
    if (!action.recovery || action.mode === "legendary") return 0;
    return action.recovery === "daily" ? Math.min(20, action.uses || 1) : 1;
  }

  function usageLabel(action) {
    if (action.recovery === "daily") return `每天 ${action.uses || 1} 次`;
    if (action.recovery === "long-rest") return "長休後恢復";
    const threshold = recoveryThreshold(action);
    if (threshold) return `充能 ${threshold === 6 ? "6" : `${threshold}–6`}`;
    return "";
  }

  function appendUsage(article, action, usage, refreshers, name) {
    const limit = usageLimit(action);
    if (!limit) return;
    const wrap = el("div", "", "creature-sheet__controls");
    const usedCount = () => Number(usage.get()?.[action.id]) || 0;
    const boxes = Array.from({ length: limit }, (_, index) => {
      const control = el("input");
      control.type = "checkbox";
      control.dataset.stateTransient = "true";
      control.setAttribute("aria-label", limit > 1 ? `${action.name}第 ${index + 1} 次已用` : `${action.name}已用`);
      const label = el("label", "", "druid-check");
      label.append(control);
      if (limit === 1 || index === limit - 1) label.append(document.createTextNode("已用"));
      wrap.append(label);
      control.addEventListener("change", () => {
        usage.set(action.id, usedCount() + (control.checked ? 1 : -1));
        refresh();
      });
      return control;
    });
    const threshold = recoveryThreshold(action);
    const recharge = threshold ? button("", () => {
      if (!diceEnabled()) {
        if (usage.set(action.id, 0)) notify(`${action.name}已恢復使用。`, "success");
      } else {
        const rolled = globalScope.DiceRoller?.rollExpression?.("1d6", { label: `${name}充能`, notify: false });
        if (!rolled) return;
        if (rolled.total < threshold) notify(`擲出 ${rolled.total}，${action.name}充能失敗。`, "warning");
        else if (usage.set(action.id, 0)) notify(`擲出 ${rolled.total}，${action.name}已充能，可以再用。`, "success");
      }
      refresh();
    }) : null;
    if (recharge) wrap.append(recharge);

    function refresh() {
      const used = usedCount();
      boxes.forEach((control, index) => { control.checked = index < used; });
      if (!recharge) return;
      recharge.disabled = used === 0;
      recharge.textContent = diceEnabled() ? "擲骰充能" : "標記為已充能";
      const numbers = [4, 5, 6].filter(value => value >= threshold).join(" 或 ");
      recharge.setAttribute("aria-label", diceEnabled()
        ? `擲骰充能：${action.name}（擲出 ${numbers} 時成功）`
        : "標記為已充能");
    }

    refreshers.push(refresh);
    article.append(wrap);
  }

  function appendAbility(section, action, { usage, refreshers, own, creatureId }) {
    const article = el("article", "", "creature-sheet__ability");
    article.dataset.creatureAction = action.id;
    const heading = el("h4", action.name);
    const uses = usageLabel(action);
    if (uses) heading.append(" ", el("small", uses));
    article.append(heading);
    const name = historyName(creatureId, action.name);
    if (usage) appendUsage(article, action, usage, refreshers, name);
    const actions = el("div", "", "creature-sheet__controls");
    const canRoll = action.mode !== "legendary";
    if (Number.isFinite(action.hit)) {
      const hit = signed(action.hit);
      const label = `命中 ${hit}`;
      if (canRoll) actions.append(inlineRoll(label, `${action.name}的命中，${hit}`, event => {
        if (own) return rollOwnAttack(action, `${name}命中`, event.currentTarget);
        return globalScope.TabletopResolution.rollCreatureAttack(action.hit, `${name}命中`, event.currentTarget);
      }, false));
      else actions.append(el("span", label));
    }
    for (const damage of (action.damage || []).filter(item => !item.inText)) {
      const label = damageText(damage);
      if (canRoll && damage.expression) actions.append(inlineRoll(label, `${action.name}的傷害，${label}`, () => globalScope.DiceRoller?.rollExpression?.(
        damage.expression, { label: `${name}：${label}` }
      ), false));
      else actions.append(el("span", label));
    }
    for (const item of (action.conditional || []).filter(entry => !entry.inText)) {
      if (canRoll) rollButton(actions, `${item.name} ${item.expression}`, item.expression);
      else actions.append(el("span", `${item.name} ${item.expression}`));
    }
    if (actions.childElementCount) article.append(actions);
    if (action.attack) article.append(el("p", attackReachText(action, { compact: true }), "creature-sheet__meta"));
    if (action.text) {
      const description = el("p");
      if (canRoll && action.textParts) appendTextParts(description, action.textParts, action.name, false, creatureId);
      else description.textContent = action.text;
      article.append(description);
    }
    section.append(article);
  }

  function appendHp(content, hp, refreshers) {
    const section = el("section", "", "creature-sheet__hp");
    const totals = el("p", "", "creature-sheet__totals");
    section.append(el("h3", "HP"), totals);
    const form = el("form", "", "creature-sheet__controls");
    form.noValidate = true;
    const input = el("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.dataset.stateTransient = "true";
    input.placeholder = "數值";
    input.setAttribute("aria-label", "輸入 HP 數值");
    const error = el("p", "", "creature-sheet__error");
    error.setAttribute("role", "status");
    error.id = "creature-sheet-hp-error";
    input.setAttribute("aria-describedby", error.id);
    form.append(input);
    for (const [value, label] of [["damage", "受傷"], ["heal", "治療"], ["temporary", "設為臨時 HP"]]) {
      const control = el("button", label, "tabletop-compact-button");
      control.type = "submit";
      control.value = value;
      form.append(control);
    }
    let pending = false;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (pending) return;
      pending = true;
      try {
        const operation = event.submitter?.value || "damage";
        const raw = input.value.trim();
        const amount = /^\d+$/.test(raw) ? Number(raw) : NaN;
        const result = operation === "temporary"
          ? tabletop().setTemporaryHp(amount)
          : await tabletop().applyLifeOperation(operation, amount, { trigger: event.submitter });
        if (result.canceled) return;
        error.textContent = result.message || "";
        input.setAttribute("aria-invalid", String(!result.ok));
        if (result.ok) input.value = "";
        else input.focus();
      } finally {
        pending = false;
      }
    });
    input.addEventListener("input", () => {
      error.textContent = "";
      input.removeAttribute("aria-invalid");
    });
    section.append(form, error);
    content.append(section);
    refreshers.push(() => {
      const { currentHp, maximumHp, temporaryHp } = tabletop().getLifeStatus();
      const temporary = hp.temporaryMaximum === undefined ? temporaryHp : `${temporaryHp}／${hp.temporaryMaximum}`;
      totals.textContent = `目前 HP ${currentHp ?? "—"}／${maximumHp ?? "—"}　臨時 HP ${temporary}`;
    });
  }

  async function open({ creatureId, notes = [], hp, usage, actions = [], trigger, isAvailable = null, missingMessage = "" } = {}) {
    if (!globalScope.AppDialog || !catalog()) return false;
    const row = catalog().getRowForTabletop(creatureId);
    if (row && !catalog().getTabletopViewForPlay(creatureId)) {
      try { await catalog().load(); } catch { /* 讓視窗顯示找不到資料的訊息。 */ }
    }
    if (isAvailable && !isAvailable()) return false;
    const creature = catalog().getTabletopViewForPlay(creatureId);
    const refreshers = [];
    const content = el("div", "", "creature-sheet");
    const subtitle = creature ? `${creature.size_type}・CR ${creature.cr}` : "";
    if (!creature) {
      content.append(el("p", missingMessage || "找不到這隻生物的資料。"));
    } else {
      const lines = Array.isArray(notes) ? notes : [notes];
      if (lines.length) {
        const introduction = el("div", "", "creature-sheet__notes");
        lines.forEach(line => introduction.append(el("p", line)));
        content.append(introduction);
      }
      if (hp?.binding === "character") appendHp(content, hp, refreshers);
      const entries = [...creature.traitActions, ...creature.actions];
      for (const [mode, label] of GROUPS) {
        const entriesInGroup = entries.filter(entry => entry.mode === mode);
        if (!entriesInGroup.length) continue;
        const section = el("section", "", "creature-sheet__group");
        section.append(el("h3", label));
        if (mode === "legendary" && creature.legendaryUses) {
          section.append(el("p", `每輪可用 ${creature.legendaryUses} 次，請自行記錄。`, "creature-sheet__meta"));
        }
        entriesInGroup.forEach(entry => appendAbility(section, entry, { usage, refreshers, own: hp?.binding === "character", creatureId }));
        content.append(section);
      }
      const card = globalScope.BestiaryViewer?.createCardElement?.(creatureId, { tabletop: true });
      if (card) {
        const details = el("details", "", "creature-sheet__details");
        details.open = entries.length <= COLLAPSE_AFTER;
        details.append(el("summary", "完整資料卡"), card);
        content.append(details);
      }
    }

    let close = null;
    const refresh = () => {
      if (isAvailable && !isAvailable() && !content.closest(".app-dialog")?.inert) {
        close?.(false);
        return;
      }
      refreshers.forEach(update => update());
    };
    const dialog = globalScope.AppDialog.showContent({
      title: row?.name || "找不到生物資料",
      variant: "creature-sheet",
      allowNested: true,
      trigger,
      actions: [...actions, { label: "關閉", value: "close" }],
      initialFocus: "close",
      renderContent(body, controls) {
        close = result => controls.close(result);
        body.append(content);
      },
      onClose() {
        globalScope.removeEventListener("tabletopstatechange", refresh);
        content.removeEventListener("focusin", refresh);
      }
    });
    const surface = content.closest(".app-dialog__surface");
    const header = surface?.querySelector(".app-dialog__header");
    surface?.querySelector(`[data-dialog-action-index="${actions.length}"]`)?.focus({ preventScroll: true });
    if (header && subtitle) {
      const title = header.querySelector("h2");
      const heading = el("div", "", "creature-sheet__heading");
      title.replaceWith(heading);
      heading.append(title, el("p", subtitle, "creature-sheet__meta"));
    }
    actions.forEach((action, index) => {
      if (action.ariaLabel) content.closest(".app-dialog__surface")?.querySelector(
        `[data-dialog-action-index="${index}"]`
      )?.setAttribute("aria-label", action.ariaLabel);
    });
    globalScope.addEventListener("tabletopstatechange", refresh);
    content.addEventListener("focusin", refresh);
    refresh();
    return dialog;
  }

  const getPolymorph = () => tabletop()?.getActiveStateRecord?.(POLYMORPH_ID);
  const polymorphBlocker = () => {
    if (tabletop()?.getActiveTransformation?.()) return "請先解除目前形態，再套用變形術。";
    if (tabletop()?.getDruidForm() || catalog()?.isMMId(tabletop()?.getDruidMissingFormKey?.())) return "請先解除荒野形態，再套用變形術。";
    if (getPolymorph()) return "請先解除目前的變形，再選擇野獸。";
    return "";
  };
  const eligible = (row, level) => globalScope.isDruidWildShapeCandidate?.(row, level);
  const recordName = record => catalog()?.getRowForTabletop(record?.form)?.name || "找不到生物資料";
  // 缺包時仍保留狀態，讓玩家解除並依原紀錄處理專注與臨時 HP。
  const missingForm = record => catalog()?.isMMId(record?.form) && !catalog().getTabletopViewForPlay(record.form);

  // 自己施放也可能免專注。這種變形不取代原本的專注，也不隨它結束。
  const needsConcentration = record => record?.by === "self" && record.choices?.concentration !== "free";
  function validateStart({ form, by, concentrationFree = false } = {}) {
    const blocker = polymorphBlocker();
    if (blocker) return { ok: false, message: blocker };
    const level = globalScope.getCharacterTotalLevel?.() || 0;
    const row = catalog()?.getRowForTabletop(form);
    const creature = catalog()?.getTabletopViewForPlay(form);
    if (!["self", "other"].includes(by) || !eligible(row, level) || !creature?.hpAverage) {
      return { ok: false, message: "請選擇挑戰等級不超過角色等級的野獸。" };
    }
    const record = { id: POLYMORPH_ID, form, by };
    if (by === "self" && concentrationFree) record.choices = { concentration: "free" };
    return { ok: true, record, temporaryHp: creature.hpAverage };
  }

  function endReason(record, combatState) {
    if (!combatState.temporaryHp) return "臨時 HP 歸零，變形術結束。";
    if (needsConcentration(record) && combatState.concentrationSpellId !== "polymorph") return "專注結束，已解除變形。";
    return "";
  }

  function pickForm(trigger, fixedForm = "") {
    const level = globalScope.getCharacterTotalLevel?.() || 0;
    return globalScope.BestiaryViewer?.openPicker?.({
      tabletop: !fixedForm,
      title: "選擇變形後的野獸",
      banner: el("p", `可選上限為挑戰等級（CR）${level}，等同角色等級。`, "creature-sheet__picker-note"),
      crCap: level,
      eligible: row => eligible(row, level) && (!fixedForm || row.id === fixedForm),
      trigger
    });
  }

  function renderConditionControl(modal, closeModal) {
    const body = modal?.querySelector(".tabletop-condition-modal__body");
    if (!body) return;
    let area = body.querySelector(".polymorph-condition");
    if (!area) {
      area = el("div", "", "polymorph-condition");
      const options = body.querySelector("#tabletop-condition-options");
      if (options) options.after(area);
      else body.append(area);
    }
    const reason = polymorphBlocker();
    const controls = el("div", "", "creature-sheet__controls");
    const launch = button("選擇野獸", async () => {
      const trigger = closeModal();
      const form = await pickForm(trigger);
      if (!form) return;
      const started = tabletop().startState(POLYMORPH_ID, { form, by: "other" });
      if (!started.ok) notify(started.message, "warning");
    }, Boolean(reason));
    controls.append(el("p", "套用其他生物施放的變形術"), launch);
    area.replaceChildren(controls);
    if (reason) area.append(el("p", reason, "creature-sheet__meta"));
  }

  function openPolymorph(record, trigger) {
    const creature = catalog()?.getTabletopViewForPlay(record.form);
    const notes = [
      "變形期間無法說話或施法，裝備會融入新形態並暫時失效。",
      record.choices?.concentration === "free" ? "這次免專注。臨時 HP 歸零時會自動解除變形，時間到請按「解除變形」。"
        : needsConcentration(record) ? "臨時 HP 歸零或失去專注時，會自動解除變形。"
        : "臨時 HP 歸零時會自動解除變形。施法者失去專注時，請按「解除變形」。"
    ];
    const entries = creature ? [...creature.traitActions, ...creature.actions] : [];
    const isAvailable = () => getPolymorph()?.form === record.form;
    return open({
      creatureId: record.form, trigger, notes, isAvailable,
      missingMessage: "找不到這隻生物的資料。可按「解除變形」結束效果。",
      hp: { binding: "character", temporaryMaximum: creature?.hpAverage },
      usage: {
        get: () => getPolymorph()?.used || {},
        set(id, count) {
          const current = getPolymorph();
          const action = entries.find(entry => entry.id === id);
          if (current?.form !== record.form || !action || !Number.isSafeInteger(count) || count < 0 || count > usageLimit(action)) return false;
          const used = { ...current.used };
          if (count) used[id] = count;
          else delete used[id];
          return tabletop().updateActiveStateRecord(POLYMORPH_ID, { used });
        }
      },
      actions: [{
        label: "解除變形", ariaLabel: "解除變形術", value: "end",
        resolve() { return tabletop().endState(POLYMORPH_ID).ok; }
      }]
    }).then(result => {
      if (!trigger?.isConnected) globalScope.requestAnimationFrame(() => {
        document.querySelector("[data-polymorph-view]:not([disabled])")?.focus();
      });
      return result;
    });
  }

  function renderOverview(createCard) {
    const record = getPolymorph();
    if (!record) return;
    const creature = catalog()?.getTabletopViewForPlay(record.form);
    const name = recordName(record);
    const dismiss = button("解除變形", () => tabletop().endState(POLYMORPH_ID));
    dismiss.setAttribute("aria-label", "解除變形術");
    const card = createCard(name, dismiss);
    if (!card) return;
    if (missingForm(record)) {
      card.append(el("p", "缺少形態資料，暫時不限制施法。可解除變形，或補回資料後繼續使用。", "creature-sheet__meta"));
      return;
    }
    if (record.choices?.concentration === "free") {
      const hours = globalScope.SpellCatalog?.getCastTraits("polymorph")?.duration?.hours;
      card.append(el("p", hours ? `免專注，${hours} 小時後請解除變形。` : "免專注，時間到請解除變形。", "creature-sheet__meta"));
    }
    if (creature) {
      card.append(el("p", `${creature.size_type}・CR ${creature.cr}`, "creature-sheet__meta"));
      const stats = el("dl", "", "polymorph-card__stats");
      const temporary = tabletop().getLifeStatus().temporaryHp;
      for (const [label, value] of [
        ["臨時 HP", `${temporary}／${creature.hpAverage}`], ["AC", creature.ac],
        ["速度", creature.speed], ["被動察覺", creature.passivePerception]
      ]) {
        const stat = el("div");
        stat.append(el("dt", label), el("dd", String(value)));
        stats.append(stat);
      }
      card.append(stats);
    }
    const actions = el("div", "", "tabletop-effect-card__actions");
    const view = button("查看資料卡", trigger => void openPolymorph(record, trigger));
    view.setAttribute("aria-label", `查看${name}的資料卡`);
    view.dataset.polymorphView = "true";
    actions.append(view);
    card.append(actions);
  }

  globalScope.CreatureDialog = Object.freeze({ open, appendTextParts, damageText, createBeastAttackCard });
  globalScope.TabletopPolymorph = Object.freeze({
    definition: Object.freeze({
      id: POLYMORPH_ID, label: "變形術", activeLabel: "變形術中", startLabel: "套用變形術", endLabel: "解除變形",
      owner: { kind: "spell" }, hideWhenInactive: true,
      get blocksCasting() { return !missingForm(getPolymorph()); },
      castingReason: "變形術中不能施法。", endAriaLabel: "解除變形術", endsOn: []
    }),
    validateStart, needsConcentration, endReason, pickForm, renderOverview, renderConditionControl, getBlocker: polymorphBlocker, getActiveLabel: () => recordName(getPolymorph())
  });
})(typeof window !== "undefined" ? window : globalThis);
