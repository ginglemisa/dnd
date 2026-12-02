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

  function appendTextParts(target, parts, rollLabel, disabled = false) {
    for (const part of parts) {
      if (!part.dice) { target.append(document.createTextNode(part.text)); continue; }
      const roll = el("button", part.dice, "tabletop-dice-expression");
      roll.type = "button";
      roll.disabled = Boolean(disabled) || !diceEnabled();
      roll.setAttribute("aria-label", !diceEnabled() ? `${part.dice}；請先開啟擲骰系統` : `擲${rollLabel}：${part.dice} ${part.after}`);
      roll.addEventListener("click", () => globalScope.DiceRoller?.rollExpression?.(part.dice, { label: `${rollLabel}：${part.dice} ${part.after}` }));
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

  function inlineRoll(text, label, roll, disabled) {
    const control = el("button", text, "tabletop-inline-roll");
    control.type = "button";
    control.disabled = disabled || !diceEnabled();
    control.setAttribute("aria-label", !diceEnabled() ? `${label}；請先開啟擲骰系統` : `擲${label}`);
    control.addEventListener("click", roll);
    return control;
  }

  function rollButton(target, label, expression) {
    const control = button(label, () => globalScope.DiceRoller?.rollExpression(expression, { label }), !diceEnabled());
    control.setAttribute("aria-label", control.disabled ? `${label}；請先開啟擲骰系統` : `擲${label}`);
    target.append(control);
    return control;
  }

  // 跑團武器區和生物視窗共用同一份野獸攻擊數字及骰子控制項。
  function createBeastAttackCard(action, { creatureName, used, primalNote, recoveryControl }) {
    const card = el("section", "", "weapon-attack-card tabletop-weapon-attack-card druid-beast-attack-card");
    card.dataset.beastAction = action.id;
    card.setAttribute("aria-label", `${action.name}野獸攻擊`);
    const list = el("dl", "", "weapon-attack-fields tabletop-weapon-fields");
    const rollLabel = `${creatureName}${action.name}`;
    weaponField(list, "名稱", el("span", action.name, "druid-beast-attack-card__name"));
    weaponField(list, "命中", inlineRoll(signed(action.hit), `${rollLabel}命中`, () => globalScope.DiceRoller?.roll?.({
      count: 1, sides: 20, modifier: action.hit, includeModifier: true, label: `${rollLabel}命中` }), used));
    weaponField(list, "傷害", ...(action.damage || []).map(damage => damage.expression
      ? inlineRoll(damageText(damage), `${rollLabel}傷害 ${damageText(damage)}`, () => globalScope.DiceRoller?.rollExpression?.(damage.expression, { label: `${rollLabel}：${damageText(damage)}` }), used)
      : el("span", damageText(damage), "druid-beast-attack-card__fixed")));
    const note = el("div", "", "druid-beast-attack-card__note");
    note.append(el("span", attackReachText(action), "druid-beast-attack-card__reach"));
    if (action.textParts) {
      const effect = el("span", "", "druid-beast-attack-card__effect");
      appendTextParts(effect, action.textParts, rollLabel, used);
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

  function appendUsage(article, action, usage, refreshers) {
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
        if (usage.set(action.id, 0)) notify(`${action.name}已經可以再用。`, "success");
      } else {
        const rolled = globalScope.DiceRoller?.rollExpression?.("1d6", { label: `${action.name}充能`, notify: false });
        if (!rolled) return;
        if (rolled.total < threshold) notify(`擲出 ${rolled.total}，${action.name}還沒充能。`, "warning");
        else if (usage.set(action.id, 0)) notify(`擲出 ${rolled.total}，${action.name}充能了，可以再用。`, "success");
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
        ? `擲骰決定${action.name}是否充能，擲出 ${numbers} 就充能`
        : "標記為已充能");
    }

    refreshers.push(refresh);
    article.append(wrap);
  }

  function appendAbility(section, action, { usage, refreshers }) {
    const article = el("article", "", "creature-sheet__ability");
    article.dataset.creatureAction = action.id;
    const heading = el("h4", action.name);
    const uses = usageLabel(action);
    if (uses) heading.append(" ", el("small", uses));
    article.append(heading);
    if (usage) appendUsage(article, action, usage, refreshers);
    const actions = el("div", "", "creature-sheet__controls");
    const canRoll = action.mode !== "legendary";
    if (Number.isFinite(action.hit)) {
      const hit = signed(action.hit);
      const label = `命中 ${hit}`;
      if (canRoll) actions.append(inlineRoll(label, `${action.name}的命中，${hit}`, () => globalScope.DiceRoller?.rollExpression?.(
        `1d20${action.hit >= 0 ? "+" : ""}${action.hit}`, { label: `${action.name}命中` }
      ), false));
      else actions.append(el("span", label));
    }
    for (const damage of (action.damage || []).filter(item => !item.inText)) {
      const label = damageText(damage);
      if (canRoll && damage.expression) actions.append(inlineRoll(label, `${action.name}的傷害，${label}`, () => globalScope.DiceRoller?.rollExpression?.(
        damage.expression, { label: `${action.name}：${label}` }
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
      if (canRoll && action.textParts) appendTextParts(description, action.textParts, action.name);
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
    input.setAttribute("aria-label", "HP 數字");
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
    const row = catalog().getRow(creatureId);
    if (row && !catalog().getTabletopView(creatureId)) {
      try { await catalog().load(); } catch { /* 讓視窗顯示找不到資料的訊息。 */ }
    }
    if (isAvailable && !isAvailable()) return false;
    const creature = catalog().getTabletopView(creatureId);
    const refreshers = [];
    const content = el("div", "", "creature-sheet");
    const subtitle = creature ? `${creature.size_type}・CR ${creature.cr}` : "";
    if (!creature) {
      content.append(el("p", missingMessage || "找不到這隻生物的資料，可能已經從自創房規資料庫刪除。"));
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
          section.append(el("p", `每輪可以用 ${creature.legendaryUses} 次。網站不會幫你記次數，請自己記。`, "creature-sheet__meta"));
        }
        entriesInGroup.forEach(entry => appendAbility(section, entry, { usage, refreshers }));
        content.append(section);
      }
      const card = globalScope.BestiaryViewer?.createCardElement?.(creatureId);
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
    if (tabletop()?.getDruidForm()) return "荒野形態中不能再套用變形術。要套用的話，請先解除荒野形態。";
    if (getPolymorph()) return "你已經在變形術中。要換一隻野獸，請先解除變形。";
    return "";
  };
  const eligible = (row, level) => globalScope.isDruidWildShapeCandidate?.(row, level);
  const recordName = record => catalog()?.getRow(record?.form)?.name || "找不到生物資料";

  function validateStart({ form, by } = {}) {
    const blocker = polymorphBlocker();
    if (blocker) return { ok: false, message: blocker };
    const level = globalScope.getCharacterTotalLevel?.() || 0;
    const row = catalog()?.getRow(form);
    const creature = catalog()?.getTabletopView(form);
    if (!["self", "other"].includes(by) || !eligible(row, level) || !creature?.hpAverage) {
      return { ok: false, message: "請選擇挑戰等級符合角色等級的野獸。" };
    }
    return { ok: true, record: { id: POLYMORPH_ID, form, by }, temporaryHp: creature.hpAverage };
  }

  function endReason(record, combatState) {
    if (!combatState.temporaryHp) return "變形術的臨時 HP 用完了，變形術結束。";
    if (record.by === "self" && combatState.concentrationSpellId !== "polymorph") return "專注結束，變形術也結束。";
    return "";
  }

  function pickForm(trigger, fixedForm = "") {
    const level = globalScope.getCharacterTotalLevel?.() || 0;
    return globalScope.BestiaryViewer?.openPicker?.({
      title: "選擇變形的野獸",
      banner: el("p", `只能選挑戰等級不超過你等級（${level}）的野獸。`, "creature-sheet__picker-note"),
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
    controls.append(el("p", "被別人的變形術變成野獸了嗎？"), launch);
    area.replaceChildren(controls);
    if (reason) area.append(el("p", reason, "creature-sheet__meta"));
  }

  function openPolymorph(record, trigger) {
    const creature = catalog()?.getTabletopView(record.form);
    const notes = [
      `你暫時變成${recordName(record)}，不能說話，也不能施法。身上的裝備融入新形態，不會發揮效果。`,
      record.by === "self" ? "臨時 HP 用完，或你停止專注時，變形術就會結束。"
        : "臨時 HP 用完，或施法者停止專注時，變形術就會結束。施法者停止專注時，網站不會知道，請自己按「解除變形」。"
    ];
    const entries = creature ? [...creature.traitActions, ...creature.actions] : [];
    const isAvailable = () => getPolymorph()?.form === record.form;
    return open({
      creatureId: record.form, trigger, notes, isAvailable,
      missingMessage: "找不到這隻生物的資料，可能已經從自創房規資料庫刪除。你還是可以按「解除變形」結束變形術。",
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

  function renderOverview(mount) {
    const record = getPolymorph();
    if (!record) return;
    const creature = catalog()?.getTabletopView(record.form);
    const name = recordName(record);
    const card = el("section", "", "druid-card is-shaped polymorph-card");
    card.setAttribute("aria-label", `變形術：${name}`);
    const head = el("div", "", "druid-card__title");
    head.append(el("span", "變形術", "tabletop-eyebrow"), el("h3", name));
    if (creature) head.append(el("p", `${creature.size_type}・CR ${creature.cr}`, "creature-sheet__meta"));
    card.append(head);
    if (creature) {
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
    const actions = el("div", "", "druid-card__actions");
    const view = button("查看資料卡", trigger => void openPolymorph(record, trigger));
    view.setAttribute("aria-label", `查看${name}的資料卡`);
    view.dataset.polymorphView = "true";
    const dismiss = button("解除變形", () => tabletop().endState(POLYMORPH_ID), false, "tabletop-compact-button tabletop-primary-button");
    dismiss.setAttribute("aria-label", "解除變形術");
    actions.append(view, dismiss);
    card.append(actions);
    mount.append(card);
  }

  globalScope.CreatureDialog = Object.freeze({ open, appendTextParts, damageText, createBeastAttackCard });
  globalScope.TabletopPolymorph = Object.freeze({
    definition: Object.freeze({
      id: POLYMORPH_ID, label: "變形術", activeLabel: "變形術中", startLabel: "套用變形術", endLabel: "解除變形",
      owner: { kind: "spell" }, hideWhenInactive: true, blocksCasting: true,
      castingReason: "變形術中不能施法。", endAriaLabel: "解除變形術", endsOn: []
    }),
    validateStart, endReason, pickForm, renderOverview, renderConditionControl, getBlocker: polymorphBlocker, getActiveLabel: () => recordName(getPolymorph())
  });
})(typeof window !== "undefined" ? window : globalThis);
