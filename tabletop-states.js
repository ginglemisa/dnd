(function (globalScope) {
  "use strict";

  const endTriggers = Object.freeze({
    incapacitated: "陷入失能",
    unconscious: "陷入昏迷",
    zeroHp: "生命值歸零",
    heavyArmor: "穿上重甲",
    armor: "穿上護甲",
    shortRest: "完成短休"
  });
  let confirmationOpen = false;
  const collapsedOverviewStates = new Set();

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

  function stateButton(label, handler, { disabled = false, ariaLabel = label } = {}) {
    const button = element("button", "tabletop-compact-button", label);
    button.type = "button";
    button.disabled = disabled;
    button.setAttribute("aria-label", ariaLabel);
    button.addEventListener("click", () => handler(button));
    return button;
  }

  function endButton(definition) {
    const label = definition.endLabel || "結束" + definition.label;
    const button = stateButton(label, () => globalScope.TabletopMode.endState(definition.id),
      { ariaLabel: definition.endAriaLabel || label });
    button.dataset.stateControl = definition.id;
    return button;
  }

  function startButton(definition, details, { compact = false } = {}) {
    const label = definition.startLabel || "啟動" + definition.label;
    const cost = compact && details.resource && details.resource.key !== definition.start?.resource
      ? `（消耗 ${details.resource.cost} 點${details.resource.label}）` : "";
    const button = stateButton(label + cost, trigger => requestStart(definition.id, trigger), { disabled: !details.ok });
    button.dataset.stateControl = definition.id;
    if (!details.ok) button.title = details.message;
    return button;
  }

  async function requestStart(id, trigger) {
    if (confirmationOpen) return;
    const mode = globalScope.TabletopMode;
    const details = mode.getStateStartDetails(id);
    if (!details.ok) { globalScope.AppDialog.notify(details.message, { tone: "warning" }); return; }
    const { resource, startLabel, spellName, conditions, temporaryHp, preview, token } = details;
    const content = element("div", "tabletop-state-confirm");
    const parentActive = details.definition.while && mode.captureStateCheck(details.definition.while);
    if (parentActive) content.append(element("p", "", details.definition.startHint || details.definition.summary));
    if (resource) {
      content.append(element("p", "", resource.label + "將消耗 " + resource.cost + (resource.points ? " 點" : " 次")
        + "（" + resource.remaining + " → " + (resource.remaining - resource.cost) + "）。"));
    }
    if (spellName) content.append(element("p", "", "會結束你對「" + spellName + "」的專注。"));
    if (preview?.blocksCasting) content.append(element("p", "", "生效期間無法施法。"));
    for (const condition of conditions) {
      const source = condition.sources?.[0]?.replace(/（[^）]*）$/, "");
      content.append(element("p", "", (source ? source + "：" : "") + "會解除" + condition.label + "。"));
    }
    let keepHp;
    if (details.endsOwnPolymorph) {
      content.append(element("p", "", "解除變形時，變形術給的臨時 HP 會消失。" + (temporaryHp ? `接著獲得 ${temporaryHp} 點臨時 HP。` : "")));
    } else if (details.hpChoice) {
      const { current, fromPolymorph } = details.hpChoice;
      const group = element("div", "tabletop-state-choices");
      const label = element("label");
      keepHp = element("input");
      keepHp.type = "checkbox";
      keepHp.checked = current >= temporaryHp;
      label.append(keepHp, `保留目前的 ${current} 點臨時 HP（未勾選則改用新的 ${temporaryHp} 點，兩者不相加）`);
      group.append(label);
      if (fromPolymorph) group.append(element("p", "", "解除變形時，只有變形術給的臨時 HP 會消失。"));
      content.append(group);
    } else if (temporaryHp) {
      content.append(element("p", "", mode.getLifeStatus().temporaryHp
        ? `本次提供 ${temporaryHp} 點臨時 HP，與目前的臨時 HP 取較高值。`
        : `這次會獲得 ${temporaryHp} 點臨時 HP。`));
    }
    const companionChecks = new Map();
    for (const item of details.companions) {
      const group = element("fieldset", "tabletop-state-choices");
      const label = element("label");
      const input = element("input");
      input.type = "checkbox";
      companionChecks.set(item.id, input);
      label.append(input, element("strong", "", (item.startLabel || item.label) + `（剩 ${item.pool.remaining} 次，消耗 1 次）`));
      group.append(element("legend", "", item.label), label);
      if (item.hint) group.append(element("p", "", item.hint));
      if (item.warning) group.append(element("p", "druid-card__warning", item.warning));
      content.append(group);
    }
    const optionalUses = new Map();
    for (const { id, name, once } of details.definition.benefits || []) {
      if (!once) continue;
      const group = element("fieldset", "tabletop-state-choices");
      const label = element("label");
      const input = element("input");
      input.type = "checkbox";
      optionalUses.set(id, input);
      label.append(input, element("strong", "", "現在使用 " + once.label));
      group.append(element("legend", "", name), element("p", "", once.startHint), label, element("p", "", once.detail));
      content.append(group);
    }
    if (preview?.effects.length) {
      const effects = element("ul", "");
      preview.effects.forEach(text => effects.append(element("li", "", text)));
      content.append(element("p", "", "生效期間的效果"), effects);
    }
    const choices = {};
    confirmationOpen = true;
    try {
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: startLabel + "？", trigger, confirmLabel: startLabel, cancelLabel: "取消",
        confirmDisabled: details.groups.length > 0,
        renderContent(body, controls) {
          for (const group of details.groups) {
            const fieldset = element("fieldset", "tabletop-state-choices");
            fieldset.append(element("legend", "", group.label + "（選 1 項）"));
            for (const choice of group.choices) {
              const label = element("label");
              const input = element("input");
              input.type = "radio";
              input.name = "state-" + group.id;
              input.value = choice.id;
              input.addEventListener("change", () => {
                choices[group.id] = choice.id;
                controls.setConfirmDisabled(!details.groups.every(item => choices[item.id]));
              });
              const copy = element("span");
              copy.append(element("strong", "", choice.name + "："), choice.detail);
              label.append(input, copy);
              fieldset.append(label);
            }
            content.append(fieldset);
          }
          body.append(content);
        },
        initialFocus: "cancel", dismissOnBackdrop: false
      });
      if (!confirmed) return;
      if (parentActive && !parentActive()) {
        globalScope.AppDialog.notify("角色狀態已變更，請重新開啟確認視窗。", { tone: "warning" });
        return;
      }
      const useBenefits = [...optionalUses.keys()].filter(key => optionalUses.get(key).checked);
      const companions = [...companionChecks.keys()].filter(key => companionChecks.get(key).checked);
      const result = mode.startState(id, { token, choices, useBenefits, companions, keepTemporaryHp: keepHp?.checked });
      if (!result.ok) globalScope.AppDialog.notify(result.message, { tone: "warning" });
    } finally {
      confirmationOpen = false;
    }
  }

  function turnStartChoice(group) {
    const label = element("label", "druid-card__note");
    const select = element("select", "tabletop-compact-button");
    select.dataset.stateTransient = "true";
    select.dataset.stateControl = "choice:" + group.id;
    const current = group.choices.find(choice => choice.id === group.selected);
    if (!current) {
      const placeholder = new Option(group.selected ? "原選項暫缺" : "請選擇", "");
      placeholder.disabled = true;
      select.append(placeholder);
    }
    for (const choice of group.choices) select.append(new Option(choice.name, choice.id));
    select.value = current?.id || "";
    select.addEventListener("change", () => {
      if (!select.isConnected || group.choose(select.value)) return;
      select.value = current?.id || "";
      globalScope.AppDialog.notify("無法改選「" + group.label + "」，已保留原選項。", { tone: "warning" });
    });
    label.append(group.label + " ", select, "　你的每個回合開始時可改選。");
    return label;
  }

  function activeTiming(definition) {
    const triggers = (definition.endsOn || []).map(key => endTriggers[key]).filter(Boolean);
    if (triggers.length > 1) triggers.splice(triggers.length - 2, 2, triggers.slice(-2).join("或"));
    const timing = definition.duration ? definition.duration + "。請自行計時。" : "如有時限，請依能力說明自行計時。";
    const ending = triggers.length ? triggers.join("、") + "時，" + definition.label + "也會結束。" : "";
    return timing + ending;
  }

  function stateResource(definition) {
    const start = definition.start;
    return start?.resource && globalScope.TabletopActions?.getActionResourceState({
      resourceKey: start.resource, resourceCost: start.cost, label: start.resourceLabel || definition.label
    });
  }

  function createOverviewCard(mount, compact, definition, active, {
    title = active ? definition.activeLabel : definition.label, className = "", metadata
  } = {}) {
    const { id, label, activeLabel } = definition;
    const collapsed = collapsedOverviewStates.has(id);
    const toggle = element("button", "tabletop-state-card__toggle", title);
    toggle.type = "button";
    toggle.dataset.stateDisclosure = id;
    toggle.setAttribute("aria-expanded", String(!collapsed));
    if (active && title !== activeLabel) toggle.setAttribute("aria-label", label + "：" + title);
    toggle.classList.toggle("is-active", active);
    toggle.addEventListener("click", () => {
      if (collapsed) collapsedOverviewStates.delete(id);
      else collapsedOverviewStates.add(id);
      toggle.focus({ preventScroll: true });
      render(["overview"]);
      document.activeElement?.scrollIntoView({ block: "nearest" });
    });
    if (collapsed) {
      compact.append(toggle);
      return null;
    }

    const card = element("section", "druid-card tabletop-state-card" + (active ? " is-shaped" : " tabletop-state-card--ready") + className);
    card.dataset.tabletopState = id;
    card.setAttribute("aria-label", active ? toggle.getAttribute("aria-label") || title : label + "未啟用");
    const head = element("div", "druid-card__head");
    const heading = element("div", "druid-card__title");
    if (active && title !== label && title !== label + "中") heading.append(element("span", "tabletop-eyebrow", label));
    const name = element("h3");
    name.append(toggle);
    heading.append(name);
    if (metadata) heading.append(metadata);
    head.append(heading);
    card.append(head);
    mount.append(card);
    return { card, head };
  }

  function renderOverviewCard(mount, compact, definition, active) {
    const { id } = definition;
    const mode = globalScope.TabletopMode;
    if (definition.owner?.kind === "spell") {
      if (active && id === "spell-polymorph") {
        globalScope.TabletopPolymorph?.renderOverview((title, metadata) =>
          createOverviewCard(mount, compact, definition, active, { title, metadata, className: " polymorph-card" })?.card);
      }
      return;
    }
    const overview = createOverviewCard(mount, compact, definition, active);
    if (!overview) return;
    const { card, head } = overview;
    if (active) {
      const resource = stateResource(definition);
      if (resource) head.append(usagePips(resource));
      head.append(endButton(definition));
      const reaction = definition.zeroHpReaction;
      if (reaction) {
        const pool = globalScope.TabletopActions.getActionResourceState({ resourceKey: reaction.resource });
        if (pool?.remaining === 0) {
          const warning = element("p", "druid-card__warning", `${pool.label}次數已用完，目前無法使用${reaction.label}。`);
          warning.setAttribute("role", "status");
          card.append(warning);
        }
      }
      const summary = String(definition.summary || "").split("\n").map(line => line.trim()).filter(Boolean);
      for (const item of globalScope.TabletopMode.getActiveStateChoices()) {
        if (item.state === definition.id && item.changeOn !== "turnStart") summary.push(item.source.label + "：" + item.choice.detail);
      }
      for (const group of mode.getTurnStartChoices(id)) card.append(turnStartChoice(group));
      if (summary.length || definition.benefits?.length) {
        const list = element("ul", "druid-card__traits tabletop-state-card__summary");
        summary.forEach(line => list.append(element("li", "", line)));
        for (const benefit of definition.benefits || []) {
          const { rollLabel, once } = benefit;
          if (!rollLabel && (!once || mode.isCharacterIncapacitated())) continue;
          const detail = globalScope.ActionPanel.getClassOverviewDescription(definition.owner.classId, benefit.id);
          const line = element("li");
          line.append(element("strong", "", (rollLabel || benefit.name) + "　"));
          if (rollLabel) mode.appendCustomDiceText(line, detail, rollLabel);
          else line.append(detail);
          if (once) line.append(mode.getActiveStateRecord(id)?.used?.[benefit.id]
            ? `本次${definition.label}已用過「${once.label}」。` : `本次${definition.label}可用 1 次「${once.label}」。`);
          list.append(line);
        }
        if (list.childElementCount) card.append(list);
      }
      const timing = element("details", "tabletop-state-card__timing");
      const trigger = element("summary", "", "持續與結束條件");
      trigger.setAttribute("aria-label", definition.label + "的持續與結束條件");
      timing.append(trigger, element("p", "druid-card__note", activeTiming(definition)));
      card.append(timing);
    } else {
      const details = mode.getStateStartDetails(id);
      if (details.resource) head.append(usagePips(details.resource));
      head.append(startButton(definition, details, { compact: true }));
      const hint = details.ok ? definition.startHint : details.message;
      if (hint) card.append(element("p", details.ok ? "druid-card__note" : "druid-card__warning", hint));
    }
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

  function render(panels = ["overview", "skills", "actions", "spells"]) {
    const mode = globalScope.TabletopMode;
    const definitions = mode.getStateDefinitions().filter(definition => !definition.derived);
    const active = new Set(mode.getActiveStateIds());
    for (const panel of panels) {
      const mount = document.getElementById("tabletop-state-" + panel);
      if (!mount) continue;
      const focus = mount.contains(document.activeElement) ? document.activeElement : null;
      const focusId = focus?.dataset.stateControl;
      const disclosureId = focus?.dataset.stateDisclosure;
      const compact = panel === "overview" ? element("div", "tabletop-state-overview__collapsed") : null;
      // HP 或次數更新也會重畫卡片，保留原本展開的持續條件與鍵盤焦點。
      const openTiming = compact && new Set(Array.from(mount.querySelectorAll(".tabletop-state-card__timing[open]"),
        node => node.closest("[data-tabletop-state]").dataset.tabletopState));
      const timingFocus = focus?.closest(".tabletop-state-card__timing")?.closest("[data-tabletop-state]").dataset.tabletopState;
      mount.replaceChildren();
      for (const definition of definitions) {
        if (definition.while && !active.has(definition.while)) continue;
        const enabled = active.has(definition.id);
        if (compact && (enabled || !definition.hideWhenInactive)) renderOverviewCard(mount, compact, definition, enabled);
        if (panel !== "overview" && enabled) renderStrip(mount, definition, panel);
      }
      if (compact?.childElementCount) mount.prepend(compact);
      if (compact) {
        for (const timing of mount.querySelectorAll(".tabletop-state-card__timing")) {
          const id = timing.closest("[data-tabletop-state]").dataset.tabletopState;
          timing.open = openTiming.has(id);
          if (id === timingFocus) timing.querySelector("summary").focus({ preventScroll: true });
        }
      }
      if (panel === "skills" || panel === "actions") {
        const save = panel === "skills";
        for (const benefit of mode.getStateBenefits(save ? "saveReroll" : "turnDamage")) {
          const row = element("div", "druid-strip");
          const copy = element("p", "druid-strip__copy");
          const value = (save ? "" : "1d" + benefit.rule.die) + (save || benefit.bonus ? "+" + benefit.bonus : "");
          const status = benefit.used ? (save ? "本次已用" : "本回合已用") : value;
          copy.append(element("strong", "druid-strip__name", benefit.name + " · " + status),
            !save && benefit.used ? "輪到你的下一回合時重設。" : benefit.summary);
          const button = benefit.used
            ? stateButton(save ? "改為未使用" : "重設" + benefit.name, () => mode.setBenefitUsed(benefit, false))
            : stateButton(save ? "失敗後重擲" : "單擲額外傷害", trigger => save
              ? mode.requestSaveReroll(benefit, { trigger })
              : globalScope.TabletopResolution.rollTurnDamage(benefit, trigger), { disabled: !benefit.available });
          // 同一能力也可能提供能獨立解除的狀態，重畫後兩顆按鈕須各自保留焦點。
          button.dataset.stateControl = definitions.some(item => item.id === benefit.id) ? "benefit:" + benefit.id : benefit.id;
          if (save && !benefit.used) button.dataset.saveAbility = "";
          row.append(copy, button);
          mount.append(row);
        }
      }
      if (panel === "overview") {
        const available = definitions.filter(definition => definition.owner?.kind === "user-work" && !active.has(definition.id));
        if (available.length) {
          const select = element("select", "tabletop-compact-button");
          select.setAttribute("aria-label", "開啟自訂效果");
          select.appendChild(new Option("＋ 開啟自訂效果", ""));
          for (const definition of available) select.appendChild(new Option(`${definition.label}（${definition.owner.name}）`, definition.id));
          select.addEventListener("change", () => {
            const id = select.value;
            select.value = "";
            if (id) requestStart(id, select);
          });
          mount.append(select);
        }
      }
      mount.hidden = !mount.childElementCount;
      if (disclosureId) mount.querySelector("[data-state-disclosure=\"" + disclosureId + "\"]")?.focus({ preventScroll: true });
      if (focusId) mount.querySelector("[data-state-control=\"" + focusId + "\"]")?.focus({ preventScroll: true });
    }
  }

  function appendActionControl(description, id) {
    const mode = globalScope.TabletopMode;
    const definition = mode.getStateDefinitions().find(state => state.id === id);
    if (!definition) return false;
    const active = mode.isStateActive(id);
    const details = active ? null : mode.getStateStartDetails(id);
    const resource = active ? stateResource(definition) : details.resource;
    const status = [];
    if (active) status.push(definition.activeLabel);
    else if (resource) status.push(`消耗 ${resource.cost} ${resource.points ? "點" : "次"}${resource.label}`);
    if (resource) status.push(usagePips(resource));
    if (!active && !details.ok) status.push(element("span", "druid-card__warning", details.message));
    description.append(globalScope.createTabletopActionArea({
      primary: active ? endButton(definition) : startButton(definition, details),
      status, end: active
    }));
    return true;
  }

  // 一次性加強與主動作分開記，勾選不會再消耗啟動資源。
  function appendBenefitControl(description, state, featureId) {
    const mode = globalScope.TabletopMode;
    const findBenefit = () => mode.getStateDefinitions().find(item => item.id === state)
      ?.benefits?.find(item => item.id === featureId);
    const once = findBenefit()?.once;
    if (!once) return;
    const checked = Boolean(mode.getActiveStateRecord(state)?.used?.[featureId]);
    const action = stateButton(checked ? "改為未使用" : "使用 " + once.label, trigger => {
      const record = mode.getActiveStateRecord(state);
      if (!trigger.isConnected || !record || !findBenefit()?.once || mode.isCharacterIncapacitated()
        || Boolean(record.used?.[featureId]) !== checked) return;
      const used = { ...record.used };
      if (checked) delete used[featureId];
      else used[featureId] = 1;
      if (!mode.updateActiveStateRecord(state, { used })) {
        globalScope.AppDialog.notify("這次使用未記下，請自行記錄。", { tone: "warning" });
      }
    }, { ariaLabel: checked ? `將「${once.label}」改為未使用` : "使用 " + once.label });
    action.classList.add("tabletop-state-benefit-use");
    description.append(element("p", "tabletop-action-description__copy", once.detail), globalScope.createTabletopActionArea({
      primary: action, status: once.label + (checked ? " · 已用" : " · 可用"), end: checked
    }));
  }

  globalScope.TabletopStates = Object.freeze({ render, appendActionControl, appendBenefitControl });
})(typeof window !== "undefined" ? window : globalThis);
