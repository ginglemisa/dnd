(function (globalScope) {
  "use strict";

  const endTriggers = Object.freeze({
    incapacitated: "陷入失能",
    unconscious: "陷入昏迷",
    heavyArmor: "穿上重甲",
    armor: "穿上護甲"
  });
  let confirmationOpen = false;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function usagePips(resource) {
    const { label, maximum, remaining, points } = resource;
    const uses = element("span", "druid-uses");
    uses.setAttribute("aria-label", label + "剩 " + remaining + (points ? " 點" : " 次")
      + "，共 " + maximum + (points ? " 點" : " 次"));
    uses.append(element("span", "druid-uses__count", "剩 " + remaining + "／" + maximum));
    // 點數池或較多次數時只顯示餘額，避免把按鈕擠出版面。
    if (!points && maximum <= 8) {
      const boxes = element("span", "druid-uses__boxes");
      boxes.setAttribute("aria-hidden", "true");
      for (let index = 0; index < maximum; index += 1) {
        boxes.append(element("span", "druid-uses__box" + (index < maximum - remaining ? " is-used" : "")));
      }
      uses.append(boxes);
    }
    return uses;
  }

  function stateButton(label, handler, { primary = false, disabled = false, ariaLabel = label } = {}) {
    const button = element("button", "tabletop-compact-button" + (primary ? " tabletop-primary-button" : ""), label);
    button.type = "button";
    button.disabled = disabled;
    button.setAttribute("aria-label", ariaLabel);
    button.addEventListener("click", () => handler(button));
    return button;
  }

  function endButton(definition, primary = false) {
    const label = definition.endLabel || "結束" + definition.label;
    const button = stateButton(label, () => globalScope.TabletopMode.endState(definition.id),
      { primary, ariaLabel: definition.endAriaLabel || label });
    button.dataset.stateControl = definition.id;
    return button;
  }

  function startButton(definition, details) {
    const label = definition.startLabel || "啟動" + definition.label;
    const button = stateButton(label, trigger => requestStart(definition.id, trigger), { disabled: !details.ok });
    button.dataset.stateControl = definition.id;
    if (!details.ok) button.title = details.message;
    return button;
  }

  async function requestStart(id, trigger) {
    if (confirmationOpen) return;
    const mode = globalScope.TabletopMode;
    const details = mode.getStateStartDetails(id);
    if (!details.ok) return;
    const { resource, startLabel, spellName, conditions, temporaryHp, token } = details;
    const content = element("div", "tabletop-state-confirm");
    if (resource) {
      content.append(element("p", "", "消耗 " + resource.cost + (resource.points ? " 點" : " 次") + resource.label
        + "（" + resource.remaining + " → " + (resource.remaining - resource.cost) + "）。"));
    }
    if (spellName) content.append(element("p", "", "你正在專注於「" + spellName + "」。" + startLabel + "會結束專注。"));
    for (const condition of conditions) {
      const source = condition.sources?.[0]?.replace(/（[^）]*）$/, "");
      content.append(element("p", "", (source ? source + "：" : "") + "你身上的" + condition.label + "會解除。"));
    }
    if (temporaryHp) content.append(element("p", "", "獲得 " + temporaryHp + " 點臨時 HP，並保留較高的數值。"));
    confirmationOpen = true;
    try {
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: startLabel + "？", content, trigger, confirmLabel: startLabel, cancelLabel: "取消",
        initialFocus: "cancel", dismissOnBackdrop: false
      });
      if (!confirmed) return;
      const result = mode.startState(id, { token });
      if (!result.ok) globalScope.AppDialog.notify(result.message, { tone: "warning" });
    } finally {
      confirmationOpen = false;
    }
  }

  function activeTiming(definition) {
    const triggers = (definition.endsOn || []).map(key => endTriggers[key]).filter(Boolean);
    if (triggers.length > 1) triggers.splice(triggers.length - 2, 2, triggers.slice(-2).join("或"));
    const timing = definition.duration ? definition.duration + "。" : "";
    const ending = triggers.length ? triggers.join("、") + "時，" + definition.label + "也會結束。" : "";
    return "網站不會幫你計時。" + timing + ending;
  }

  function stateResource(definition) {
    const start = definition.start;
    return start?.resource && globalScope.TabletopActions?.getActionResourceState({
      resourceKey: start.resource, resourceCost: start.cost, label: start.resourceLabel || definition.label
    });
  }

  function renderOverviewCard(mount, definition, active) {
    const { id, label, activeLabel } = definition;
    const mode = globalScope.TabletopMode;
    if (definition.owner?.kind === "spell") {
      if (active && id === "spell-polymorph") globalScope.TabletopPolymorph?.renderOverview(mount);
      return;
    }
    const card = element("section", "druid-card tabletop-state-card" + (active ? " is-shaped" : " tabletop-state-card--ready"));
    card.dataset.tabletopState = id;
    card.setAttribute("aria-label", label + "：" + (active ? activeLabel : "沒有" + label));
    const head = element("div", "druid-card__head");
    const heading = element("div", "druid-card__title");
    heading.append(element(active ? "span" : "h3", active ? "tabletop-eyebrow" : "", label));
    if (active) heading.append(element("h3", "", activeLabel));
    head.append(heading);
    if (active) {
      const resource = stateResource(definition);
      if (resource) head.append(usagePips(resource));
      card.append(head);
      const summary = String(definition.summary || "").split("\n").map(line => line.trim()).filter(Boolean);
      if (summary.length) {
        const list = element("ul", "druid-card__traits tabletop-state-card__summary");
        summary.forEach(line => list.append(element("li", "", line)));
        card.append(list);
      }
      card.append(element("p", "druid-card__note tabletop-state-card__timing", activeTiming(definition)));
      const actions = element("div", "druid-card__actions");
      actions.append(endButton(definition, true));
      card.append(actions);
    } else {
      const details = mode.getStateStartDetails(id);
      if (details.resource) head.append(usagePips(details.resource));
      const ready = element("div", "tabletop-state-card__ready");
      const hint = details.ok ? definition.startHint : details.message;
      if (hint) ready.append(element("p", details.ok ? "druid-card__note" : "druid-card__warning", hint));
      ready.append(startButton(definition, details));
      card.append(head, ready);
    }
    mount.append(card);
  }

  function renderStrip(mount, definition, panel) {
    const strip = element("section", "druid-strip");
    strip.dataset.tabletopState = definition.id;
    const activeLabel = definition.id === "spell-polymorph"
      ? globalScope.TabletopPolymorph?.getActiveLabel() || definition.activeLabel : definition.activeLabel;
    const label = activeLabel === definition.label + "中" ? activeLabel : definition.label + "・" + activeLabel;
    strip.setAttribute("aria-label", label);
    const copy = element("p", "druid-strip__copy");
    copy.append(element("strong", "druid-strip__name", label));
    const resource = stateResource(definition);
    if (resource) copy.append(usagePips(resource));
    const actions = element("div", "druid-strip__actions");
    actions.append(endButton(definition));
    strip.append(copy, actions);
    if (panel === "spells" && definition.blocksCasting) {
      const note = definition.endsConcentration ? definition.label + "中不能施法，也不能維持專注。"
        : definition.castingReason || definition.label + "中不能施法。";
      strip.append(element("p", "druid-strip__note", note));
    }
    mount.append(strip);
  }

  function render() {
    const mode = globalScope.TabletopMode;
    const definitions = mode.getStateDefinitions().filter(definition => !definition.derived);
    const active = new Set(mode.getActiveStateIds());
    for (const panel of ["overview", "skills", "actions", "spells"]) {
      const mount = document.getElementById("tabletop-state-" + panel);
      if (!mount) continue;
      const focusId = mount.contains(document.activeElement) && document.activeElement.dataset.stateControl;
      mount.replaceChildren();
      for (const definition of definitions) {
        const enabled = active.has(definition.id);
        if (panel === "overview" && (enabled || !definition.hideWhenInactive)) renderOverviewCard(mount, definition, enabled);
        if (panel !== "overview" && enabled) renderStrip(mount, definition, panel);
      }
      mount.hidden = !mount.childElementCount;
      if (focusId) mount.querySelector("[data-state-control=\"" + focusId + "\"]")?.focus({ preventScroll: true });
    }
  }

  function appendActionControl(description, id) {
    const mode = globalScope.TabletopMode;
    const definition = mode.getStateDefinitions().find(state => state.id === id);
    if (!definition) return false;
    const active = mode.isStateActive(id);
    const details = active ? null : mode.getStateStartDetails(id);
    const container = element("div", "tabletop-action-resource-control");
    if (active) container.append(element("span", "tabletop-action-resource-status", definition.activeLabel));
    const resource = active ? stateResource(definition) : details.resource;
    if (resource) container.append(usagePips(resource));
    container.append(active ? endButton(definition) : startButton(definition, details));
    description.append(container);
    if (!active && !details.ok) description.append(element("p", "druid-card__warning", details.message));
    return true;
  }

  globalScope.TabletopStates = Object.freeze({ render, appendActionControl });
})(typeof window !== "undefined" ? window : globalThis);
