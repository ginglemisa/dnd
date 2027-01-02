(function (globalScope) {
  "use strict";

  const endTriggers = Object.freeze({
    recast: "再次施放同一法術",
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

  // state 和資源不同名時寫出是哪一項的次數，例如自然聖域消耗的是荒野形態。
  function usagePips(resource, state = resource.label) {
    const { label, maximum, remaining, points } = resource;
    const name = state === label ? "" : label;
    const uses = element("span", "druid-uses");
    uses.setAttribute("aria-label", label + "剩 " + remaining + (points ? " 點" : " 次")
      + "，共 " + maximum + (points ? " 點" : " 次"));
    uses.append(element("span", "druid-uses__count", name + "剩 " + remaining + "／" + maximum));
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

  function activeButton(definition) {
    if (definition.reapply) return startButton(definition, globalScope.TabletopMode.getStateStartDetails(definition.id));
    const label = definition.endLabel || "結束" + definition.label;
    const button = stateButton(label, trigger => requestEnd(definition, trigger),
      { ariaLabel: definition.endAriaLabel || label });
    button.dataset.stateControl = definition.id;
    return button;
  }

  async function requestEnd(definition, trigger) {
    const mode = globalScope.TabletopMode;
    const { id, owner } = definition;
    // 結束後不能復原，而且會白費已經花掉的資源時先確認。
    if (definition.endConfirm) {
      const active = mode.captureStateCheck(id);
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: `結束${definition.label}？`, trigger, message: definition.endConfirm,
        cancelLabel: "取消", confirmLabel: definition.endLabel || "結束", dismissOnBackdrop: false
      });
      if (!confirmed) return;
      if (!active()) return globalScope.AppDialog.notify("角色狀態已變更，請重新確認。", { tone: "warning" });
    }
    const benefit = definition.benefits?.find(item => item.healingOnEnd);
    if (!benefit) return mode.endState(id);
    const current = mode.captureStateCheck(id);
    const choice = await globalScope.AppDialog.showContent({
      title: benefit.name, trigger, cancelLabel: "取消", dismissOnBackdrop: false,
      message: globalScope.ActionPanel.getClassOverviewDescription(owner.classId, benefit.id),
      actions: [{ label: "治療自己", value: "self" }, { label: "治療其他生物", value: "other" }]
    });
    if (!choice) return;
    const updated = mode.getStateDefinitions().find(item => item.id === id)?.benefits?.find(item => item.id === benefit.id);
    if (!current() || updated?.healingOnEnd !== benefit.healingOnEnd) {
      return globalScope.AppDialog.notify("角色狀態已變更，請重新確認。", { tone: "warning" });
    }
    if (choice === "self") {
      const { currentHp } = mode.getLifeStatus();
      const result = mode.restoreHitPoints(benefit.healingOnEnd, { sourceLabel: benefit.name });
      if (!result.ok) return globalScope.AppDialog.notify("請先設定目前與最大 HP。", { tone: "warning" });
      notifyOwnHp(benefit.name, currentHp);
    }
    return mode.endState(id);
  }

  const notifyOwnHp = (name, before) =>
    globalScope.AppDialog.notify(`${name}。${globalScope.TabletopResolution.describeOwnHp(before, true)}。`, { tone: "success" });

  function startButton(definition, details, { compact = false, restart = false } = {}) {
    const label = restart ? definition.restartLabel || "重新啟動" : definition.startLabel || "啟動" + definition.label;
    const cost = compact && details.resource && details.resource.key !== definition.start?.resource
      ? `（消耗 ${details.resource.cost} 點${details.resource.label}）` : "";
    const button = stateButton(label + cost, trigger => requestStart(definition.id, trigger), { disabled: !details.ok });
    button.dataset.stateControl = restart ? "restart:" + definition.id : definition.id;
    if (restart) button.setAttribute("aria-label", definition.restartLabel ? definition.label + "・" + label : label + definition.label);
    if (!details.ok) button.title = details.message;
    return button;
  }

  function costText(resource, groups, ward) {
    if (ward) return `消耗 1 至 ${ward.maximum} 點${resource.label}`;
    if (groups?.some(group => group.pointsPerChoice)) return "每項消耗 1 點" + resource.label;
    const costs = new Set([resource.cost]);
    for (const group of groups || []) {
      for (const choice of group.choices) if (choice.resourceCost) costs.add(choice.resourceCost);
    }
    return "消耗 " + [...costs].sort().join(" 或 ") + (resource.points ? " 點" : " 次") + resource.label;
  }

  function wardDicePicker(maximum, sides, resource) {
    const field = element("label", "tabletop-resolution-target", resource ? "消耗" + resource.label : "使用幾枚骰子？");
    const select = element("select");
    select.dataset.stateTransient = "true";
    for (let count = 1; count <= maximum; count++) {
      select.add(new Option((resource ? count + " 點，獲得 " : "") + count + "d" + sides, String(count)));
    }
    field.append(select);
    return { field, select, get count() { return Number(select.value); } };
  }

  async function requestStart(id, trigger) {
    if (confirmationOpen) return;
    const mode = globalScope.TabletopMode;
    const details = mode.getStateStartDetails(id);
    if (!details.ok) { globalScope.AppDialog.notify(details.message, { tone: "warning" }); return; }
    if (details.definition.castSpell) return globalScope.TabletopSpells.castStateSpell(details.definition, trigger);
    const { resource, startLabel, spellName, conditions, temporaryHp, preview, token } = details;
    const content = element("div", "tabletop-state-confirm");
    const previousActive = details.reapplying && mode.captureStateCheck(id);
    const { ward, wardStatus } = details.definition;
    if (details.reapplying) content.append(element("p", "", wardStatus
      ? `確認後會取代「${wardStatus.name}」的屏障，剩餘的 ${wardStatus.remaining}d${wardStatus.sides} 不保留。`
      : details.definition.restartLabel
      ? "舊紀錄未指定武器。這次補選不消耗引導神力，持續時間照舊。"
      : "確認後將取代原本的" + details.definition.label + "。"));
    const parentActive = details.definition.while && mode.captureStateCheck(details.definition.while);
    if (parentActive) content.append(element("p", "", details.definition.startHint || details.definition.summary));
    let target, wardTarget, wardDice, save;
    if (ward) {
      wardTarget = globalScope.TabletopResolution.createTargetPicker("要保護誰？", [["self", "自己"], ["other", "他人"]]);
      wardDice = wardDicePicker(Math.min(ward.maximum, resource.remaining), ward.sides, resource);
      if (details.definition.startHint) content.append(element("p", "", details.definition.startHint));
      content.append(wardTarget.element);
    }
    if (details.definition.targetLabel) {
      const label = element("label", "tabletop-state-choices", details.definition.targetLabel + (details.definition.requireTarget ? "" : "（選填）"));
      target = element("input", "tabletop-compact-button");
      target.type = "text";
      target.maxLength = 60;
      target.required = Boolean(details.definition.requireTarget);
      target.placeholder = "生物名稱或代號";
      target.dataset.stateTransient = "true";
      label.append(target);
      content.append(label);
      if (wardTarget) {
        label.hidden = true;
        wardTarget.element.addEventListener("change", () => { label.hidden = wardTarget.value !== "other"; });
      } else if (details.definition.startHint) content.append(element("p", "", details.definition.startHint));
    }
    if (details.targetSave) {
      const label = element("label", "tabletop-cast-form__field", details.targetSave.label);
      save = element("select");
      save.dataset.stateTransient = "true";
      save.append(new Option("不使用", ""), new Option("目標豁免失敗", "failed"), new Option("目標豁免成功", "saved"));
      label.append(save);
      content.append(label);
    }
    const resourceLine = element("p");
    const variableCost = details.groups.find(group => group.choices.some(choice => choice.resourceCost));
    function showCost(cost) {
      resourceLine.textContent = resource.label + "將消耗 " + cost + (resource.points ? " 點" : " 次")
        + "（" + resource.remaining + " → " + (resource.remaining - cost) + "）。";
    }
    if (resource) {
      if (wardDice) {
        content.append(wardDice.field);
        resourceLine.setAttribute("aria-live", "polite");
        wardDice.select.addEventListener("change", () => showCost(wardDice.count));
        showCost(wardDice.count);
      } else if (details.groups.some(group => group.pointsPerChoice)) {
        resourceLine.setAttribute("aria-live", "polite");
        resourceLine.textContent = costText(resource, details.groups) + "，剩 " + resource.remaining + " 點。";
      } else if (variableCost) {
        resourceLine.setAttribute("aria-live", "polite");
        resourceLine.textContent = costText(resource, details.groups) + "，剩餘 " + resource.remaining + " 次。";
      } else showCost(resource.cost);
      content.append(resourceLine);
    }
    if (spellName) content.append(element("p", "tabletop-cast-warning", "會結束你對「" + spellName + "」的專注。"));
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
    if (!content.childElementCount && !details.groups.length && details.definition.startHint) {
      content.append(element("p", "", details.definition.startHint));
    }
    const choices = {};
    for (const group of details.groups) {
      if (group.choices.length === 1 && group.choices[0].weapon) choices[group.id] = group.choices[0].id;
    }
    const multiple = details.groups.some(group => group.pointsPerChoice);
    const complete = () => (!target?.required || target.value.trim()) && (!wardTarget || wardTarget.value) && details.groups.every(item => choices[item.id]);
    confirmationOpen = true;
    try {
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: multiple ? details.definition.label : startLabel + "？", trigger, confirmLabel: multiple ? "套用變化" : startLabel, cancelLabel: "取消",
        confirmDisabled: !complete(),
        renderContent(body, controls) {
          target?.addEventListener("input", () => controls.setConfirmDisabled(!complete()));
          wardTarget?.element.addEventListener("change", () => controls.setConfirmDisabled(!complete()));
          for (const group of details.groups) {
            const fieldset = element("fieldset", "tabletop-state-choices");
            fieldset.append(element("legend", "", group.label + (group.pointsPerChoice ? "（可複選）" : "（選 1 項）")));
            for (const choice of group.choices) {
              const label = element("label");
              const input = element("input");
              input.type = group.pointsPerChoice ? "checkbox" : "radio";
              input.name = "state-" + group.id;
              input.value = choice.id;
              input.checked = choices[group.id] === choice.id;
              input.disabled = Boolean(choice.resourceCost && choice.resourceCost > resource.remaining);
              input.addEventListener("change", () => {
                if (group.pointsPerChoice) {
                  const selected = [...fieldset.querySelectorAll("input:checked")].map(node => node.value);
                  choices[group.id] = selected.length ? selected : undefined;
                  for (const node of fieldset.querySelectorAll("input")) node.disabled = !node.checked && selected.length >= resource.remaining;
                  showCost(selected.length);
                } else choices[group.id] = choice.id;
                if (group === variableCost) showCost(choice.resourceCost || resource.cost);
                controls.setConfirmDisabled(!complete());
              });
              const copy = element("span");
              const costLabel = group === variableCost ? "（" + (choice.resourceCost || resource.cost) + " 次" + (input.disabled ? "，次數不足" : "") + "）" : "";
              copy.append(element("strong", "", choice.name + costLabel + "："), choice.detail);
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
      if ((parentActive && !parentActive()) || (previousActive && !previousActive())) {
        globalScope.AppDialog.notify("角色狀態已變更，請重新開啟確認視窗。", { tone: "warning" });
        return;
      }
      const useBenefits = [...optionalUses.keys()].filter(key => optionalUses.get(key).checked);
      const companions = [...companionChecks.keys()].filter(key => companionChecks.get(key).checked);
      const result = mode.startState(id, { token, targetName: target?.value, targetSave: save?.value, wardTarget: wardTarget?.value, wardDice: wardDice?.count,
        choices, useBenefits, companions, keepTemporaryHp: keepHp?.checked });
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
    if (definition.restOnly) return definition.duration + "。";
    if (definition.endsAtRestStart) return definition.duration + "。完成休息後恢復使用次數。";
    const triggers = (definition.endsOn || []).map(key => endTriggers[key]).filter(Boolean);
    if (triggers.length > 1) triggers.splice(triggers.length - 2, 2, triggers.slice(-2).join("或"));
    const timing = definition.duration ? definition.duration + "。請自行計時。" : "如有時限，請依能力說明自行計時。";
    const ending = triggers.length ? triggers.join("、") + "時，" + definition.label + "也會結束。" : "";
    return timing + ending;
  }

  const isUserClassState = definition => ["user-class", "user-subclass"].includes(definition.owner?.kind);

  function stateResource(definition) {
    const start = definition.start;
    return start?.resource && globalScope.TabletopActions?.getActionResourceState({
      resourceKey: start.resource, resourceCost: start.cost, label: start.resourceLabel || definition.label,
      ...(isUserClassState(definition) ? { userFeature: definition.owner.featureId } : {})
    });
  }

  // 內建能力的兌換由啟動條件指定，房規則跟著啟動時消耗的資源。恢復次數不改變生效中的狀態。
  function stateRecoveryAction(definition, resource) {
    const { id, start } = definition;
    const source = start?.restoreWith || resource?.restoreWith;
    if (!start || !source || !resource) return null;
    const cost = start.restoreWith ? start.restoreCost : resource.restoreCost;
    return globalScope.TabletopActions.resourceRecoveryAction(resource, source, () => {
      const current = globalScope.TabletopMode.getStateDefinitions().find(state => state.id === id);
      if (!current?.start || current.start.restoreWith !== start.restoreWith || current.start.restoreCost !== start.restoreCost) return null;
      return stateResource(current);
    }, id, cost);
  }

  // 回合進度由玩家掌握，不在重繪或載入存檔時自動治療。
  function turnStartHealingButton({ id, label, turnStartHealing: amount }) {
    const mode = globalScope.TabletopMode;
    const button = stateButton("回合開始時恢復 " + amount + " HP", async trigger => {
      const current = mode.captureStateCheck(id);
      const hp = mode.getLifeStatus();
      if (hp.currentHp === null || !hp.maximumHp) return globalScope.AppDialog.notify("請先設定目前與最大 HP。", { tone: "warning" });
      if (hp.currentHp >= hp.maximumHp) return globalScope.AppDialog.notify("HP 已滿。");
      const confirm = await globalScope.AppDialog.requestDecision({
        title: label, trigger, cancelLabel: "取消", confirmLabel: "恢復 HP",
        message: `請確認現在是你的回合開始，且本回合尚未結算。HP ${hp.currentHp} → ${Math.min(hp.maximumHp, hp.currentHp + amount)}。`
      });
      if (!confirm) return;
      const next = mode.getLifeStatus();
      if (!current() || hp.currentHp !== next.currentHp || hp.maximumHp !== next.maximumHp) {
        return globalScope.AppDialog.notify("角色狀態已變更，請重新確認。", { tone: "warning" });
      }
      const result = mode.restoreHitPoints(amount, { sourceLabel: label });
      if (!result.ok) globalScope.AppDialog.notify("無法恢復 HP，請確認角色狀態。", { tone: "warning" });
      else notifyOwnHp(label, hp.currentHp);
    });
    button.dataset.stateControl = "heal:" + id;
    return button;
  }

  // 狀態名稱和「生效中」分開顯示。生效時另有名稱的（祝聖武器的手持、變形的形態），能力名稱放在上方。
  function describeState({ label, activeLabel, tone, concentration, tableKey, tag }, active) {
    if (!active) return { title: label };
    if (tag) return { eyebrow: label, title: activeLabel, tag };
    if (concentration) return { title: label, tag: "專注中" };
    if (activeLabel === label) return { title: label, tag: !tableKey && tone === "warning" ? "已暫停" : "生效中" };
    if (!activeLabel.endsWith("中")) return { eyebrow: label, title: activeLabel, tag: "生效中" };
    return { title: label, tag: [label + "中", label + "生效中"].includes(activeLabel) ? "生效中" : activeLabel };
  }

  const stateTone = definition => definition.tone || (definition.concentration ? "focus" : "benefit");
  const fullLabel = ({ eyebrow, title }, definition) => eyebrow ? eyebrow + "：" + title : definition.activeLabel;

  function createOverviewCard(mount, compact, definition, active, { activeLabel = definition.activeLabel, className = "", extras = [], ...controls } = {}) {
    const { id, label } = definition;
    const collapsed = collapsedOverviewStates.has(id);
    const names = describeState({ ...definition, activeLabel }, active);
    const toggle = element("button", "tabletop-state-card__toggle", names.title);
    toggle.type = "button";
    toggle.dataset.stateDisclosure = id;
    toggle.setAttribute("aria-expanded", String(!collapsed));
    if (names.eyebrow) toggle.setAttribute("aria-label", fullLabel(names, definition));
    toggle.addEventListener("click", () => {
      if (collapsed) collapsedOverviewStates.delete(id);
      else collapsedOverviewStates.add(id);
      toggle.focus({ preventScroll: true });
      render(["overview"]);
      document.activeElement?.scrollIntoView({ block: "nearest" });
    });
    const tone = active ? stateTone(definition) : "";
    if (collapsed) {
      if (active) {
        toggle.classList.add("tabletop-effect-card--" + tone);
        toggle.append(element("span", "tabletop-effect-card__tag", names.tag));
      }
      compact.append(toggle);
      return null;
    }

    const card = element("section", "tabletop-state-card" + className);
    card.dataset.tabletopState = id;
    card.setAttribute("aria-label", active ? fullLabel(names, definition) : label + "未啟用");
    const name = element("h3");
    name.append(toggle);
    globalScope.createTabletopEffectCard(card, { tone, tag: names.tag,
      heading: [names.eyebrow && element("span", "tabletop-eyebrow", names.eyebrow), name, ...extras], ...controls });
    mount.append(card);
    return card;
  }

  // 受保護者決定消耗幾枚骰子。先結算減傷，確認後才和受傷一起記帳。
  async function requestWardReduction({ id, label: title, wardStatus: ward }, amount, trigger, damageNote = "") {
    const mode = globalScope.TabletopMode;
    const own = ward.target === "self";
    const active = mode.captureStateCheck(id);
    const hp = own && JSON.stringify(mode.getLifeStatus());
    const current = () => active() && (!own || hp === JSON.stringify(mode.getLifeStatus()));
    const expired = () => {
      globalScope.AppDialog.notify("屏障或角色狀態已變更，請重新結算。", { tone: "warning" });
      return null;
    };
    if (!ward.remaining || !current()) return expired();
    const picker = wardDicePicker(ward.remaining, ward.sides);
    const choice = await globalScope.AppDialog.showContent({
      trigger, title, stackOnTrigger: true, dismissOnBackdrop: false, cancelLabel: "取消",
      message: `${own ? "你" : ward.name}受到 ${amount} 點傷害，屏障剩 ${ward.remaining}d${ward.sides}。` + damageNote,
      content: picker.field,
      actions: [
        ...(own ? [{ label: "不減傷", value: "skip" }] : []),
        { label: globalScope.DiceRoller?.isEnabled?.() ? "擲骰減傷" : "手動擲骰", value: "roll", intent: "primary" }
      ]
    });
    if (!choice) return null;
    if (!current()) return expired();
    if (choice === "skip") return { amount };
    const count = picker.count;
    if (!Number.isInteger(count) || count < 1 || count > ward.remaining) return expired();
    const expression = count + "d" + ward.sides;
    const roll = globalScope.DiceRoller?.isEnabled?.() && globalScope.DiceRoller.rollExpression(expression, { label: title + "減傷", notify: false });
    const total = roll ? roll.total : await globalScope.AppDialog.requestNumber({
      title, trigger, stackOnTrigger: true, inputLabel: expression + " 的總值", min: count, max: count * ward.sides,
      hint: "請輸入減少的傷害點數。", cancelLabel: "取消", confirmLabel: "計算傷害"
    });
    if (!Number.isSafeInteger(total)) return null;
    if (!current()) return expired();
    const left = Math.max(0, amount - total);
    const message = `減傷 ${roll ? roll.equation : total}，${amount} 點減為 ${left} 點。屏障將剩 ${ward.remaining - count}d${ward.sides}。`;
    const spent = ward.spent + count;
    if (!own) {
      const confirmed = await globalScope.AppDialog.requestDecision({
        title, trigger, cancelLabel: "取消", confirmLabel: "扣除屏障骰", message: message + "\n請對方再算抗性或易傷，自己記錄 HP。"
      });
      if (!confirmed) return null;
      const used = { ...mode.getActiveStateRecord(id)?.used, ward: spent };
      if (!current() || !mode.updateActiveStateRecord(id, { used })) return expired();
      globalScope.AppDialog.notify(`${ward.name}的傷害減為 ${left} 點，屏障剩 ${ward.remaining - count}d${ward.sides}。`);
      return null;
    }
    const damage = await globalScope.AppDialog.requestNumber({
      title, trigger, stackOnTrigger: true, message, inputLabel: "實際承受的傷害", value: left, min: 0, max: Math.max(99999, amount),
      hint: damageNote || "若有抗性或易傷，請在這裡調整。", cancelLabel: "取消", confirmLabel: "套用傷害"
    });
    if (!Number.isSafeInteger(damage)) return null;
    return current() ? { amount: damage, cost: { id, spent, current } } : expired();
  }

  async function requestWardDamage(definition, trigger) {
    if (!trigger.isConnected) return;
    const { id, label: title, wardStatus: ward } = definition;
    const mode = globalScope.TabletopMode;
    const current = mode.captureStateCheck(id);
    const amount = await globalScope.AppDialog.requestNumber({
      trigger, title, inputLabel: "減傷前的傷害", min: 1, max: 99999,
      hint: `保護對象為${ward.name}，先填減傷和抗性計算前的點數。`, confirmLabel: "選擇骰數", cancelLabel: "取消"
    });
    if (!Number.isSafeInteger(amount) || !current()) return;
    if (ward.target === "other") return requestWardReduction(definition, amount, trigger);
    const result = await mode.applyLifeOperation("damage", amount, { trigger, wardId: id });
    if (!result.ok && !result.canceled) globalScope.AppDialog.notify(result.message, { tone: "warning" });
  }

  function getOwnAction(definition) {
    if (definition.tableKey) return globalScope.TabletopSurge?.stateAction(definition);
    const { id, wardStatus: ward } = definition;
    if (ward) return { label: "結算減傷", disabled: !ward.remaining, run: trigger => requestWardDamage(definition, trigger),
      status: ward.remaining ? `保護${ward.name}，剩 ${ward.remaining}d${ward.sides}` : "屏障骰已用完" };
    return globalScope.TabletopMonk?.getStateAction(id) || globalScope.TabletopPaladin?.getStateAction(id)
      || globalScope.TabletopRanger?.getStateAction(id) || globalScope.TabletopWizard?.getStateAction?.(id)
      || globalScope.TabletopSpells?.getStateChoiceAction?.(id);
  }

  function ownActionButton(own) {
    return own && stateButton(own.label, own.run, own);
  }

  // 重新施放會取代原效果的狀態沒有結束按鈕，和「重新啟動」一樣放在卡片下方。
  function endControls(definition) {
    return definition.reapply || definition.restOnly ? {} : { end: activeButton(definition) };
  }

  function renderOverviewCard(mount, compact, definition, active) {
    const { id } = definition;
    const mode = globalScope.TabletopMode;
    if (id === "spell-polymorph") {
      if (active) {
        globalScope.TabletopPolymorph?.renderOverview((activeLabel, end) =>
          createOverviewCard(mount, compact, definition, active, { activeLabel, end, className: " polymorph-card" }));
      }
      return;
    }
    const details = active ? null : mode.getStateStartDetails(id);
    const resource = active || (isUserClassState(definition) && !details.resource) ? stateResource(definition) : details.resource;
    const card = createOverviewCard(mount, compact, definition, active, { extras: [resource && usagePips(resource, definition.label)],
      ...(active ? endControls(definition) : { start: startButton(definition, details, { compact: true }) }) });
    if (!card) return;
    if (resource?.restoreWith) {
      const recovery = stateRecoveryAction(definition, resource);
      if (recovery) card.append(globalScope.createTabletopActionArea({ secondary: [recovery] }));
    }
    if (active) {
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
      const targets = mode.getActiveStateRecord(id)?.targets;
      if (targets?.length) summary.push(...(definition.targetSummary || globalScope.TabletopRanger?.getTwistSummary?.(id)
        || ["目標：" + targets.join("、")]));
      const extra = globalScope.TabletopWarlock?.patron?.stateSummary(id);
      if (extra) summary.push(extra);
      for (const item of globalScope.TabletopMode.getActiveStateChoices()) {
        if (item.state === definition.id && item.changeOn !== "turnStart") {
          summary.push(definition.activeLabel === item.choice.name ? item.choice.detail : item.source.label + "：" + item.choice.detail);
        }
      }
      for (const group of mode.getTurnStartChoices(id)) card.append(turnStartChoice(group));
      if (summary.length || definition.benefits?.length) {
        const list = element("ul", "tabletop-effect-card__list");
        summary.forEach(line => list.append(element("li", "", line)));
        for (const benefit of definition.benefits || []) {
          const { rollLabel, once } = benefit;
          if (!rollLabel && !benefit.healingOnEnd && (!once || mode.isCharacterIncapacitated())) continue;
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
      if (definition.grantedSpell) card.append(...globalScope.TabletopSpells.createStateSummonButtons(definition));
      const actions = element("div", "tabletop-effect-card__actions");
      if (definition.turnStartHealing) actions.append(turnStartHealingButton(definition));
      if (definition.restart) {
        const restart = mode.getStateStartDetails(id);
        actions.append(startButton(definition, restart, { restart: true }));
        const prefix = restart.groups?.some(group => group.pointsPerChoice) ? "重新啟動時，" : "重新啟動會再";
        const note = !restart.ok ? restart.message : restart.resource
          ? prefix + costText(restart.resource, restart.groups, definition.ward) + "。" : "";
        if (note) actions.append(element("p", restart.ok ? "druid-card__note" : "druid-card__warning", note));
      }
      if (definition.reapply) actions.append(activeButton(definition));
      const own = getOwnAction(definition);
      if (own) actions.append(ownActionButton(own));
      const ownStatus = own?.status;
      if (ownStatus) actions.append(element("p", "druid-card__note", ownStatus + "。"));
      if (actions.childElementCount) card.append(actions);
      const timing = element("details", "tabletop-state-card__timing");
      const trigger = element("summary", "", "持續與結束條件");
      trigger.setAttribute("aria-label", definition.label + "的持續與結束條件");
      timing.append(trigger, element("p", "druid-card__note", activeTiming(definition)));
      card.append(timing);
    } else {
      const hint = details.ok ? definition.startHint : details.message;
      if (hint) card.append(element("p", details.ok ? "druid-card__note" : "druid-card__warning", hint));
    }
  }

  function renderStrip(mount, definition, panel) {
    const strip = element("section");
    strip.dataset.tabletopState = definition.id;
    const activeLabel = definition.id === "spell-polymorph"
      ? globalScope.TabletopPolymorph?.getActiveLabel() || definition.activeLabel : definition.activeLabel;
    const { eyebrow, title, tag } = describeState({ ...definition, activeLabel }, true);
    const name = eyebrow ? eyebrow + "・" + title : title;
    strip.setAttribute("aria-label", eyebrow ? name : activeLabel);
    const resource = stateResource(definition);
    globalScope.createTabletopEffectCard(strip, { tone: stateTone(definition), tag,
      heading: [element("strong", "", name), resource && usagePips(resource, definition.label)],
      ...(definition.reapply ? { start: activeButton(definition) } : endControls(definition)) });
    const own = (panel === "actions" || definition.showAction) && getOwnAction(definition);
    if (own) {
      const actions = element("div", "tabletop-effect-card__actions");
      actions.append(ownActionButton(own));
      if (own.disabled && own.status) actions.append(element("p", "druid-card__note", own.status + "。"));
      strip.append(actions);
    }
    if (panel === "spells" && definition.blocksCasting) {
      const note = definition.endsConcentration ? definition.label + "中不能施法，也不能維持專注。"
        : definition.castingReason || definition.label + "中不能施法。";
      strip.append(element("p", "", note));
    }
    mount.append(strip);
  }

  function render(panels = ["overview", "skills", "actions", "spells"]) {
    const mode = globalScope.TabletopMode;
    const definitions = mode.getStateDefinitions().filter(definition => !definition.derived)
      .map(definition => globalScope.TabletopWizard?.statePresentation?.(definition) || definition);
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
          const row = element("div");
          const value = benefit.rule.reaction ? "反應" : (save ? "" : "1d" + benefit.rule.die) + (save || benefit.bonus ? "+" + benefit.bonus : "");
          const status = benefit.used ? (save ? "本次已用" : "本回合已用") : value;
          const button = benefit.used
            ? stateButton(save ? "改為未使用" : "重設" + benefit.name, () => mode.setBenefitUsed(benefit, false))
            : stateButton(save ? "失敗後重擲" : globalScope.DiceRoller?.isEnabled?.() ? "單擲額外傷害" : "結算額外傷害", trigger => save
              ? mode.requestSaveReroll(benefit, { trigger })
              : globalScope.TabletopResolution.rollTurnDamage(benefit, trigger), { disabled: !benefit.available });
          // 同一能力也可能提供能獨立解除的狀態，重畫後兩顆按鈕須各自保留焦點。
          button.dataset.stateControl = definitions.some(item => item.id === benefit.id) ? "benefit:" + benefit.id : benefit.id;
          if (save && !benefit.used) button.dataset.saveAbility = "";
          globalScope.createTabletopEffectCard(row, { heading: [element("strong", "", benefit.name + " · " + status)], start: button });
          row.append(element("p", "", !save && benefit.used ? "輪到你的下一回合時重設。" : benefit.summary));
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

  // 回補次數是獨立操作。確認後才一併更新原池與指定的一格法術位，既有狀態不變。
  function slotRecoveryAction(level, pool, readCurrentPool, dialog) {
    const pact = dialog?.bank === "pact";
    const choices = () => globalScope.TabletopMode.getActionSpellSlotChoices(level)
      .filter(slot => (!dialog?.exactSlot || slot.level === level) && (!pact || slot.bank === "pact"));
    const available = choices().length;
    const cost = pact ? "契約法術位" : level + (dialog?.exactSlot ? " 環法術位" : " 環以上法術位");
    return {
      button: { label: dialog?.label || "恢復 1 次", disabled: !available, run: trigger => restoreWithSlot(level, pool, readCurrentPool, trigger, dialog, choices(), cost) },
      status: (available ? "消耗 1 個" : "沒有可用的") + (pact ? "" : " ") + cost
    };
  }

  async function restoreWithSlot(level, pool, readCurrentPool, trigger, dialog, slots, cost) {
    const mode = globalScope.TabletopMode;
    if (confirmationOpen || !slots.length) return;
    const characterId = globalScope.WorkspaceCharacters?.getActive()?.id;
    const field = element("label", "tabletop-cast-form__field");
    const select = element("select");
    select.setAttribute("aria-label", "使用環位");
    select.dataset.stateTransient = "true";
    slots.forEach((slot, index) => select.append(new Option(`${slot.label}（剩餘 ${slot.remaining}）`, String(index))));
    field.append(element("span", "", "使用環位"), select);
    confirmationOpen = true;
    let slot;
    try {
      slot = await globalScope.AppDialog.showContent({
        title: dialog?.title || "恢復" + pool.label + "？", trigger, content: field, cancelLabel: "取消", confirmLabel: dialog?.confirmLabel || "恢復 1 次",
        message: dialog?.message || `消耗 1 個${/^\d/u.test(cost) ? " " : ""}${cost}。只恢復 1 次使用次數，不會啟動${pool.label}。`,
        resolveConfirm: () => slots[select.selectedIndex] || false
      });
    } finally {
      confirmationOpen = false;
    }
    if (!slot) return;
    const latest = readCurrentPool();
    const spent = pool.maximum - pool.remaining;
    const warn = () => globalScope.AppDialog.notify("角色、次數或法術位已變更，這次沒有消耗資源。", { tone: "warning" });
    if (globalScope.WorkspaceCharacters?.getActive()?.id !== characterId
      || latest?.kind !== "stored" || latest.key !== pool.key || latest.maximum !== pool.maximum || latest.remaining !== pool.remaining
      || spent < 1 || !mode.setBuiltInResourceSpent(pool.key, spent - 1, pool.maximum, { silent: true })) return warn();
    if (!mode.spendActionSpellSlot(level, slot)) {
      mode.setBuiltInResourceSpent(pool.key, spent, pool.maximum, { silent: true });
      return warn();
    }
    globalScope.AppDialog.notify(`已消耗 1 個 ${slot.label}，恢復 1 次${pool.label}。`, { tone: "success" });
  }

  function appendActionControl(description, id) {
    const mode = globalScope.TabletopMode;
    const definition = mode.getStateDefinitions().find(state => state.id === id);
    if (!definition) return false;
    const active = mode.isStateActive(id);
    const ending = active && !definition.reapply;
    const details = ending && !definition.restart ? null : mode.getStateStartDetails(id);
    const level = definition.start?.restoreWithSlot;
    const source = definition.start?.restoreWith;
    // 暫時無法啟動不妨礙獨立的法術位或資源兌換。
    const resource = active || ((level || source || isUserClassState(definition)) && !details.resource) ? stateResource(definition) : details.resource;
    const status = [];
    if (active) status.push(definition.activeLabel);
    else if (resource) status.push(costText(resource, details.groups, definition.ward));
    if (resource) status.push(usagePips(resource));
    if (!ending && !details.ok) status.push(element("span", "druid-card__warning", details.message));
    const secondary = [];
    if (active && definition.restart) secondary.push({
      button: startButton(definition, details, { restart: true }),
      status: details.ok ? (details.resource ? costText(details.resource, details.groups, definition.ward) : definition.targetLabel ? "取代原連結" : "補選不消耗次數") : details.message
    });
    if (active && definition.castSpell) {
      const blocker = mode.getCastingBlocker();
      const spell = globalScope.SpellCatalog.getSpell(definition.castSpell.id);
      secondary.push({
        button: { label: "施放" + (spell?.nameZh || "法術"), disabled: !spell || blocker.blocked,
          run: trigger => globalScope.TabletopSpells.castStateSpell(definition, trigger) },
        status: !spell ? "找不到法術" : blocker.blocked ? blocker.reason : "附贈動作，無須法術位"
      });
    }
    const own = active && getOwnAction(definition);
    if (own) secondary.push({ button: own, status: own.status });
    if (level && resource?.kind === "stored" && resource.remaining < resource.maximum) {
      secondary.push(slotRecoveryAction(level, resource, () => {
        const current = mode.getStateDefinitions().find(state => state.id === definition.id);
        return current?.start?.restoreWithSlot === level && current.start.exactSlot === definition.start.exactSlot && stateResource(current);
      }, { exactSlot: definition.start.exactSlot }));
    }
    const recovery = stateRecoveryAction(definition, resource);
    if (recovery) secondary.push(recovery);
    description.append(globalScope.createTabletopActionArea({
      primary: ending ? activeButton(definition) : startButton(definition, details),
      status, secondary, end: ending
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

  globalScope.TabletopStates = Object.freeze({ render, requestStart, requestWardReduction, requestEnd: (id, trigger) => requestEnd(globalScope.TabletopMode.getStateDefinitions().find(item => item.id === id), trigger), appendActionControl, appendBenefitControl, slotRecoveryAction });
})(typeof window !== "undefined" ? window : globalThis);
