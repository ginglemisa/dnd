// 狀態說明、危害檢定及狀態選擇視窗。提交後由既有狀態與生命值操作處理。
const createTabletopConditionDialog = (globalScope, session, {
  HEROIC_SACRIFICE_LABEL, getExhaustionEffects, elements, getConditionData, getHazardData, getStateConditions, getEffectiveConditionKeys,
  getTrackableStatusData, updateActiveConditions, addActiveCondition, removeActiveCondition,
  getDruidEffectiveValue, readIntegerInput, markHeroicSacrifice, markStateChanged, parseOperationAmount,
  getReadOnlySourceValue, parseRollModifier, getTabletopSaveValue
}) => {
  let conditionModalTrigger = null;
  let conditionModalBackgroundStates = null;

  function setModalBackgroundInert(
    inert
  ) {
    if (!inert) {
      conditionModalBackgroundStates
        ?.forEach(
          (
            wasInert,
            element
          ) => {
            if (element.isConnected) {
              element.inert =
                wasInert;
            }
          }
        );

      conditionModalBackgroundStates =
        null;

      return;
    }

    conditionModalBackgroundStates =
      new Map();

    document
      .querySelectorAll("body > *")
      .forEach((element) => {
        if (
          !(element instanceof HTMLElement)
          || element.id === "app-toast"
          || element.id === "scroll-buttons"
          || element
            === elements.conditionModal
        ) {
          return;
        }

        conditionModalBackgroundStates
          .set(
            element,
            element.inert
          );

        element.inert = true;
      });
  }

  function renderConditionDescription(
    container,
    conditionKey,
    {
      useDraftExhaustion = false
    } = {}
  ) {
    if (!container) {
      return;
    }

    if (
      conditionKey === "exhaustion"
    ) {
      const inputLevel =
        useDraftExhaustion
          ? readIntegerInput(
              elements.exhaustionInput
            )
          : null;

      const exhaustion =
        getExhaustionEffects(
          inputLevel === null
            ? session.combatState
                .exhaustionLevel
            : inputLevel
        );

      const currentEffect =
        exhaustion.level > 0
          ? (
              `目前 ${exhaustion.level} 級：`
              + `D20 檢定 −${exhaustion.d20Penalty}，`
              + `速度 −${exhaustion.speedPenaltyFeet} 呎。`
            )
          : "目前 0 級：沒有力竭減值。";

      container.textContent =
          "力竭每級使 D20 檢定 −2、速度 −5 呎；"
          + `6 級時${HEROIC_SACRIFICE_LABEL}。`
          + "完成長休可降低 1 級。"
          + currentEffect;

      return;
    }

    const isHazard =
      getHazardData().some(
        (hazard) =>
          hazard.key === conditionKey
      );

    if (
      isHazard
      && typeof globalScope
        .renderDndHazardDescription
        === "function"
    ) {
      globalScope
        .renderDndHazardDescription(
          container,
          conditionKey
        );

      return;
    }

    if (
      typeof globalScope
        .renderDndConditionDescription
        === "function"
    ) {
      globalScope
        .renderDndConditionDescription(
          container,
          conditionKey
        );
    }

    const granted = getStateConditions().find(item => item.value === conditionKey);
    if (granted) {
      const note = document.createElement("p");
      note.textContent = `由${(granted.providers.length ? granted.providers.map(sourceLabel) : granted.sources).join("、")}提供。手動標記可另行增減。`;
      container.prepend(note);
    }
  }

  function renderModalDescription(
    conditionKey
  ) {
    renderConditionDescription(
      elements.conditionDescription,
      conditionKey,
      {
        useDraftExhaustion: true
      }
    );
  }

  function landingModifier(skill) {
    const id = "skill-" + skill;
    return parseRollModifier(getDruidEffectiveValue(id, getReadOnlySourceValue(document.getElementById(id))));
  }

  // 沿用加值較高的預選，但兩種技能的優劣勢和適用條件可能不同，讓玩家自己選。
  function appendLandingSkillChoice(content) {
    const select = element("select");
    select.dataset.stateTransient = "true";
    let best = -Infinity;
    for (const skill of ["運動", "體操"]) {
      const modifier = landingModifier(skill);
      if (modifier === null) continue;
      const { advantages, disadvantages } = globalScope.getTabletopRollSources({ d20Kind: "check", d20Target: skill });
      const mode = advantages.length ? (disadvantages.length ? "（優劣相抵）" : "（優勢）") : disadvantages.length ? "（劣勢）" : "";
      select.add(new Option(skill + " " + globalScope.formatSignedValue(modifier) + mode, skill));
      if (modifier > best) {
        select.value = skill;
        best = modifier;
      }
    }
    if (select.options.length > 1) {
      const field = element("label", "落水減傷技能", "tabletop-cast-form__field");
      field.append(select);
      content.append(field);
    }
    return select;
  }

  async function rollHazardCheck(conditionKey, skill) {
    let d20Target = "save:con";
    let label = "體質豁免";
    let modifier = parseRollModifier(getTabletopSaveValue("con"));
    let dc = 10;
    if (conditionKey === "falling") {
      d20Target = skill;
      label = d20Target + "檢定";
      modifier = skill ? landingModifier(skill) : null;
      dc = 15;
    }
    if (modifier === null) {
      globalScope.AppDialog?.notify("請先填入屬性值，才能進行危害檢定。", { tone: "warning" });
      return false;
    }
    const penalty = getExhaustionEffects(session.combatState.exhaustionLevel).d20Penalty;
    const expression = `1d20${modifier >= 0 ? "+" : ""}${modifier}${penalty ? `-${penalty}` : ""}`;
    const title = conditionKey === "falling" ? "落水減傷" : "進食不足";
    const request = { label: `${title}：${label}（DC ${dc}）`, notify: false };
    const d20Kind = conditionKey === "falling" ? "check" : "self-save";
    const choose = globalScope.TabletopResolution?.needsD20Choice?.(d20Kind, true, { d20Target });
    const knack = skill && globalScope.TabletopKnack?.available(skill);
    const test = { ...request, d20Kind, d20Target, count: 1, sides: 20, modifier: modifier - penalty, includeModifier: true };
    const result = knack
      ? await globalScope.TabletopKnack.quick({ ...test, skill, dc,
        optionalMinimum: globalScope.TabletopMode.getCheckDieMinimum(globalScope.CharacterSkillAbilities[skill], { skill }) }, document.activeElement)
      : choose ? await globalScope.TabletopResolution.rollD20({ ...test, force: true }, document.activeElement)
        : globalScope.DiceRoller?.rollExpression(expression, { ...request, force: true });
    if (!result) {
      if (!choose && !knack) globalScope.AppDialog?.notify("無法進行危害檢定，請稍後再試。", { tone: "warning" });
      return false;
    }
    const success = result.total >= dc;
    const outcome = conditionKey === "falling"
      ? (success ? "成功，此次墜落傷害減半。" : "失敗，此次墜落傷害不減半。")
      : (success ? "成功。" : "失敗，一日結束時獲得 1 級力竭，請手動調整。");
    globalScope.AppDialog.notify(`${title}：${label}（DC ${dc}），${result.equation}，${outcome}`, {
      tone: success ? "success" : "warning", variant: "dice-roll"
    });
    return false;
  }

  function element(tag, text, css) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (css) node.className = css;
    return node;
  }

  function sourceLabel(provider) {
    const dc = provider.id === "rogue-cunning-action" && globalScope.TabletopRogue?.getHiding()?.dc;
    return dc ? provider.label + "・察覺 DC " + dc : provider.label;
  }

  function renderGrantedConditions(granted) {
    const section = elements.conditionForm.querySelector(".tabletop-condition-granted");
    section.hidden = !granted.length;
    section.replaceChildren(element("h3", "自動生效"));
    for (const item of granted) {
      const name = globalScope.getDndCondition(item.value)?.zh || item.value;
      const row = element("div", "", "tabletop-condition-source");
      const text = element("div");
      const labels = item.providers.length ? item.providers.map(sourceLabel) : item.sources;
      const sources = element("p", "", "tabletop-condition-providers");
      labels.forEach((label, index) => sources.append(element("span", label + (index < labels.length - 1 ? "、" : ""))));
      text.append(element("strong", name), sources);
      const info = element("button", "說明", "tabletop-condition-info");
      info.type = "button";
      info.dataset.conditionInfo = item.value;
      info.setAttribute("aria-label", "查看" + name + "來源與說明");
      row.append(text, info);
      section.append(row);
    }
  }

  // 只有總覽標籤提供立即解除。管理視窗裡的手動勾選全部等到按「套用」才生效。
  function renderInvisibility(body, controls, providers) {
    const content = element("div", "", "tabletop-invisibility");
    const ending = [];
    for (const provider of providers) {
      const row = element("div", "", "tabletop-condition-source");
      const text = element("div");
      text.append(element("strong", sourceLabel(provider)));
      if (provider.duration) text.append(element("p", provider.duration));
      row.append(text);
      const end = element("button", provider.endLabel || "結束" + provider.label, "tabletop-compact-button");
      end.type = "button";
      const current = provider.cast ? () => globalScope.TabletopMode.getConcentrationCast() === provider.cast
        : globalScope.TabletopMode.captureStateCheck(provider.id);
      if (provider.endsOnOffense) ending.push({ label: provider.label, current });
      end.addEventListener("click", () => controls.close({ provider, current }));
      row.append(end);
      content.append(row);
    }
    if (ending.length) {
      const row = element("div", "", "tabletop-condition-source");
      const damage = element("button", "已造成傷害", "tabletop-compact-button");
      damage.type = "button";
      const labels = [...new Set(ending.map(item => item.label))].join("、");
      const current = () => ending.every(item => item.current());
      damage.addEventListener("click", () => controls.close({ damage: true, current }));
      row.append(element("p", labels + "在攻擊或施法後自動結束。其他傷害請自行確認。"), damage);
      content.append(row);
    }
    if (session.combatState.activeConditions.includes("invisible")) {
      content.append(element("p", "手動標記會保留到你移除為止。"));
    }
    const list = element("ul");
    for (const line of ["先攻有優勢。", "對方看不見你時，你攻擊他有優勢，他攻擊你有劣勢。",
      "看不見你的人無法用需要視線的效果指定你。"]) list.append(element("li", line));
    const details = element("details");
    details.append(element("summary", "完整規則"), globalScope.createDndConditionDescription("invisible"));
    content.append(list, details);
    body.append(content);
  }

  function showConditionDescription(
    trigger,
    conditionKey
  ) {
    if (!globalScope.AppDialog) {
      return;
    }

    const condition =
      getConditionData().find(
        (item) =>
          item.key === conditionKey
      );

    const hazard =
      getHazardData().find(
        (item) =>
          item.key === conditionKey
      );

    const isHazard = Boolean(hazard);

    const label =
      conditionKey === "exhaustion"
        ? "力竭"
        : condition?.zh
          || hazard?.zh
          || "狀態／危害";

    const granted = getStateConditions().find(item => item.value === conditionKey);
    const invisible = conditionKey === "invisible";
    const content = element("div", "", "tabletop-condition-detail");
    if (!invisible) renderConditionDescription(content, conditionKey);
    const hazardActions = [];
    if (conditionKey === "burning") {
      hazardActions.push({ label: "倒地翻滾滅火", value: "end-prone" });
    }
    if (conditionKey === "falling") {
      const skill = appendLandingSkillChoice(content);
      hazardActions.push({ label: "危害結束並倒地", value: "end-prone" });
      hazardActions.push({ label: "落水減傷豁免", resolve: () => rollHazardCheck(conditionKey, skill.value) });
    }
    if (conditionKey === "malnutrition") {
      hazardActions.push({ label: "進食不足豁免", resolve: () => rollHazardCheck(conditionKey) });
    }

    void globalScope.AppDialog.showContent({
      title: `${label}說明`, allowNested: hazardActions.length > 0,
      ...(invisible ? { renderContent: (body, controls) => renderInvisibility(body, controls, granted?.providers || []) } : { content }),
      actions: [
        ...hazardActions,
        ...(!granted || session.combatState.activeConditions.includes(conditionKey) ? [{
          label: granted || invisible ? "移除手動標記" : isHazard ? "危害結束" : "狀態結束",
          intent: invisible ? "secondary" : "danger",
          value: "end-condition"
        }] : []),
        {
          label: "關閉",
          intent: "primary",
          value: "close"
        }
      ],
      trigger
    }).then((result) => {
      if (result?.current && !result.current()) return globalScope.AppDialog.notify("狀態已變更，請重新確認。", { tone: "warning" });
      if (result?.damage) {
        const mode = globalScope.TabletopMode;
        const note = mode.endOffensiveInvisibility("造成傷害");
        if (note) globalScope.AppDialog.notify(note + (mode.isInvisible() ? mode.remainingInvisibility() : ""));
        return;
      }
      if (result?.provider) {
        if (result.provider.cast) return globalScope.TabletopMode.endInvisibleSpell(result.provider.cast);
        return globalScope.TabletopStates.requestEnd(result.provider.id, trigger);
      }
      if (result !== "end-condition" && result !== "end-prone") {
        return;
      }

      const ended =
        conditionKey === "exhaustion"
          ? session.combatState.exhaustionLevel > 0
          : removeActiveCondition(conditionKey);

      if (!ended) {
        if (session.combatState.activeConditions.includes(conditionKey)) {
          globalScope.AppDialog.notify("其他仍啟用的狀態也會造成此狀態，請先結束相關狀態。", { tone: "warning" });
        }
        return;
      }

      if (result === "end-prone") addActiveCondition("prone");

      if (conditionKey === "exhaustion") {
        session.combatState.exhaustionLevel = 0;
        elements.exhaustionInput.value = "0";
      } else {
        for (const checkbox of elements.conditionOptions?.querySelectorAll("input[data-condition-option]") || []) {
          checkbox.checked = session.combatState.activeConditions.includes(checkbox.value);
        }
      }

      if (invisible && granted) {
        const note = "已移除手動標記。" + globalScope.TabletopMode.remainingInvisibility();
        markStateChanged(note);
        globalScope.AppDialog.notify(note);
        return;
      }
      markStateChanged(granted ? `已移除「${label}」的手動標記。能力提供的狀態仍然有效。`
        : `已結束「${label}」${isHazard ? "危害" : "狀態"}${result === "end-prone" ? "，並獲得倒地狀態" : ""}。`);
    });
  }

  function populateConditionOptions() {
    if (!elements.conditionOptions) {
      return;
    }

    const rows =
      getTrackableStatusData()
        .filter(
          (condition) =>
            condition.key
              !== "exhaustion"
        )
        .map((condition) => {
          const row =
            document.createElement(
              "div"
            );

          row.className =
            "tabletop-condition-option";

          const label =
            document.createElement(
              "label"
            );

          const checkbox =
            document.createElement(
              "input"
            );

          checkbox.type =
            "checkbox";

          checkbox.value =
            condition.key;

          checkbox.dataset
            .conditionOption =
              condition.key;

          checkbox.dataset
            .stateTransient =
              "true";

          const labelText =
            document.createElement(
              "span"
            );

          labelText.textContent =
            condition.zh;

          label.append(
            checkbox,
            labelText
          );

          const infoButton =
            document.createElement(
              "button"
            );

          infoButton.type =
            "button";

          infoButton.className =
            "tabletop-condition-info";

          infoButton.dataset
            .conditionInfo =
              condition.key;

          infoButton.setAttribute(
            "aria-label",
            `查看${condition.zh}說明`
          );

          infoButton.textContent =
            "說明";

          row.append(
            label,
            infoButton
          );

          return row;
        });

    elements.conditionOptions
      .replaceChildren(...rows);
  }

  function openConditionModal(
    trigger,
    conditionKey = ""
  ) {
    if (!elements.conditionModal) {
      return;
    }

    conditionModalTrigger =
      trigger instanceof HTMLElement
        ? trigger
        : document.activeElement;

    const granted = getStateConditions();
    renderGrantedConditions(granted);
    const names = new Map(getConditionData().map(item => [item.key, item.zh]));
    elements.conditionOptions
      .querySelectorAll(
        "input[data-condition-option]"
      )
      .forEach((checkbox) => {
        const name = names.get(checkbox.value);
        if (name) checkbox.nextElementSibling.textContent = name
          + (granted.some(item => item.value === checkbox.value) ? "（另有來源才勾選）" : "");
        checkbox.checked =
          session.combatState
            .activeConditions
            .includes(
              checkbox.value
            );
      });

    elements.exhaustionInput.value =
      String(
        session.combatState.exhaustionLevel
      );

    elements.conditionError
      .textContent = "";

    elements.exhaustionInput
      .setAttribute(
        "aria-invalid",
        "false"
      );

    const defaultKey =
      conditionKey
      || session.combatState
        .activeConditions[0]
      || granted[0]?.value
      || (
        session.combatState
          .exhaustionLevel > 0
          ? "exhaustion"
          : ""
      )
      || getTrackableStatusData()[0]
        ?.key;

    renderModalDescription(
      defaultKey
    );

    elements.conditionModal.hidden =
      false;

    elements.conditionModal.inert =
      false;

    elements.conditionModal
      .setAttribute(
        "aria-hidden",
        "false"
      );

    globalScope.TabletopPolymorph?.renderConditionControl(elements.conditionModal, () => {
      const opener = conditionModalTrigger;
      closeConditionModal({ restoreFocus: false });
      return opener;
    });
    setModalBackgroundInert(true);

    document.documentElement
      .classList.add(
        "tabletop-condition-modal-open"
      );

    const initialFocus =
      conditionKey === "exhaustion"
        ? elements.exhaustionInput
        : (
            elements.conditionOptions
              .querySelector(
                `input[data-condition-option="${conditionKey}"]`
              )
            || elements
              .conditionOptions
              .querySelector(
                "input[data-condition-option]"
              )
            || elements
              .conditionClose
          );

    initialFocus.focus();
  }

  function closeConditionModal({
    restoreFocus = true
  } = {}) {
    if (
      !elements.conditionModal
      || elements.conditionModal.hidden
    ) {
      return;
    }

    elements.conditionModal.inert =
      true;

    elements.conditionModal.hidden =
      true;

    elements.conditionModal
      .setAttribute(
        "aria-hidden",
        "true"
      );

    setModalBackgroundInert(false);

    document.documentElement
      .classList.remove(
        "tabletop-condition-modal-open"
      );

    if (
      restoreFocus
      && conditionModalTrigger
        instanceof HTMLElement
      && conditionModalTrigger
        .isConnected
      && !conditionModalTrigger
        .closest("[inert]")
    ) {
      conditionModalTrigger.focus();
    }

    conditionModalTrigger = null;
  }

  function handleConditionModalSubmit(
    event
  ) {
    event.preventDefault();

    const exhaustionLevel =
      parseOperationAmount(
        elements.exhaustionInput,
        {
          allowZero: true
        }
      );

    if (
      exhaustionLevel === null
      || exhaustionLevel > 6
    ) {
      elements.exhaustionInput
        .setAttribute(
          "aria-invalid",
          "true"
        );

      elements.conditionError
        .textContent =
          "力竭等級請輸入 0～6 的整數。";

      elements.exhaustionInput
        .focus();

      return;
    }

    const previousExhaustionLevel =
      session.combatState.exhaustionLevel;

    updateActiveConditions(
      Array.from(
        elements.conditionOptions
          .querySelectorAll(
            "input[data-condition-option]:checked"
          ),
        (checkbox) =>
          checkbox.value
      ));

    session.combatState.exhaustionLevel =
      exhaustionLevel;

    const exhaustion =
      getExhaustionEffects(
        exhaustionLevel
      );

    const newlyReachedFatalExhaustion =
      previousExhaustionLevel < 6
      && exhaustion.heroicSacrifice;

    if (
      newlyReachedFatalExhaustion
    ) {
      session.undoSnapshot = null;

      markHeroicSacrifice({
        forceHpZero: true
      });
    }

    closeConditionModal();

    const total =
      getEffectiveConditionKeys().size
      + (
        session.combatState
          .exhaustionLevel > 0
          ? 1
          : 0
      );

    if (
      newlyReachedFatalExhaustion
    ) {
      markStateChanged(
        `目前狀態／危害已更新，共標記 ${total} 項。力竭 6 級：${HEROIC_SACRIFICE_LABEL}。`, { attention: true }
      );

      return;
    }

    if (exhaustion.level > 0) {
      markStateChanged(
        `目前狀態／危害已更新，共標記 ${total} 項。力竭${exhaustion.level}、骰-${exhaustion.d20Penalty}、速-${exhaustion.speedPenaltyFeet}。`
      );

      return;
    }

    markStateChanged(
      `目前狀態／危害已更新，共標記 ${total} 項。`
    );
  }

  function handleConditionModalKeydown(
    event
  ) {
    if (
      elements.conditionModal.hidden
    ) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      closeConditionModal();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable =
      Array.from(
        elements.conditionModal
          .querySelectorAll(
            "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])"
          )
      ).filter(
        (element) =>
          !element.hidden
      );

    if (!focusable.length) {
      return;
    }

    const first =
      focusable[0];

    const last =
      focusable[
        focusable.length - 1
      ];

    if (
      event.shiftKey
      && document.activeElement
        === first
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey
      && document.activeElement
        === last
    ) {
      event.preventDefault();
      first.focus();
    }
  }

  return {
    renderModalDescription, showConditionDescription, populateConditionOptions, openConditionModal,
    closeConditionModal, handleConditionModalSubmit, handleConditionModalKeydown
  };
};
