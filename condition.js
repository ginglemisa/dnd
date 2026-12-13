(function attachConditionData(globalScope) {
  // 危害維持獨立集合，是否可追蹤由消費端決定。
  const { conditions: CONDITIONS, hazards: HAZARDS } = globalScope.ReferenceData;
  const CONDITIONS_BY_KEY = new Map(CONDITIONS.map((condition) => [condition.key, condition]));
  const HAZARDS_BY_KEY = new Map(HAZARDS.map((hazard) => [hazard.key, hazard]));

  function getCondition(conditionOrKey) {
    if (conditionOrKey && typeof conditionOrKey === "object") return conditionOrKey;
    return CONDITIONS_BY_KEY.get(String(conditionOrKey || "")) || null;
  }

  function getHazard(hazardOrKey) {
    if (hazardOrKey && typeof hazardOrKey === "object") return hazardOrKey;
    return HAZARDS_BY_KEY.get(String(hazardOrKey || "")) || null;
  }

  // 明確標記引用，以穩定 key 對應規則；label 可保留原文別名，不自動掃描同名敘述。
  function createConditionTip(key, label) {
    const condition = getCondition(key);
    if (!condition || typeof document === "undefined") return null;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "condition-tip feature-rule-tip";
    button.dataset.condition = condition.key;
    button.textContent = label ?? condition.zh;
    button.setAttribute("aria-controls", "skillPopup");
    button.setAttribute("aria-haspopup", "dialog");
    return button;
  }

  function decorateConditionTips(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    template.content.querySelectorAll("span.condition-tip[data-condition]").forEach(tip => {
      if (tip.closest('a, button, select, [role="button"]')) return;
      const button = createConditionTip(tip.dataset.condition, tip.textContent);
      if (button) tip.replaceWith(button);
    });
    return template.innerHTML;
  }

  function createConditionDescription(conditionOrKey) {
    const condition = getCondition(conditionOrKey);
    if (!condition || typeof document === "undefined") return null;

    const card = document.createElement("div");
    card.className = "condition-display-card";

    const titleRow = document.createElement("div");
    titleRow.className = "condition-title-row";
    const title = document.createElement("strong");
    title.textContent = condition.zh;
    const englishName = document.createElement("span");
    englishName.textContent = condition.en;
    titleRow.append(title, englishName);

    const effects = document.createElement("ul");
    condition.effects.forEach((effect) => {
      const item = document.createElement("li");
      item.textContent = effect;
      effects.appendChild(item);
    });

    card.append(titleRow, effects);
    return card;
  }

  function renderConditionDescription(container, conditionOrKey) {
    if (!container) return;
    const description = createConditionDescription(conditionOrKey);
    container.replaceChildren(...(description ? [description] : []));
  }

  function createHazardDescription(hazardOrKey) {
    let hazard = getHazard(hazardOrKey);
    if (!hazard) return null;

    if (hazard.key === "suffocation") {
      const rawConstitution = globalScope.TabletopMode?.getShapeForm?.()?.abilities.con
        ?? (typeof document !== "undefined" ? globalScope.getEffectiveAbilityValue?.("con") ?? document.getElementById("con")?.value : "");
      const modifier = globalScope.calculateAbilityModifier?.(rawConstitution);
      if (Number.isFinite(modifier)) {
        const duration = modifier + 1 >= 1 ? `${modifier + 1} 分鐘` : "30 秒";
        hazard = { ...hazard, effects: hazard.effects.map((effect, index) => index === 0
          ? `憋氣時間：你可以憋氣 ${duration}。`
          : effect) };
      }
    }

    // 共用既有卡片結構，不改變其他模組呼叫的狀態說明 API。
    const card = createConditionDescription(hazard);
    if (!card) return null;

    // 僅在危害說明中突出規則重點，保留提供的完整原文。
    const items = card.querySelectorAll("li");
    hazard.effects.forEach((effect, index) => {
      const colon = effect.indexOf("：");
      if (colon < 0) return;
      const label = document.createElement("strong");
      label.textContent = effect.slice(0, colon + 1);
      items[index].replaceChildren(label, document.createTextNode(effect.slice(colon + 1)));
    });

    if (!hazard.requirements) return card;
    const createCaption = () => {
      const caption = document.createElement("caption");
      caption.textContent = hazard.requirements.zh;
      const captionEn = document.createElement("span");
      captionEn.className = "condition-requirements-english";
      captionEn.textContent = hazard.requirements.en;
      caption.appendChild(captionEn);
      return caption;
    };
    const table = document.createElement("table");
    table.className = "condition-requirements-table condition-requirements-table--tall";
    const caption = createCaption();

    const thead = document.createElement("thead");
    const headingRow = document.createElement("tr");
    ["體型", "每日需求"].forEach((text) => {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = text;
      headingRow.appendChild(th);
    });
    thead.appendChild(headingRow);

    const tbody = document.createElement("tbody");
    hazard.requirements.rows.forEach((row) => {
      const tr = document.createElement("tr");
      const size = document.createElement("th");
      size.scope = "row";
      size.textContent = row.sizeZh;
      const sizeEn = document.createElement("span");
      sizeEn.className = "condition-size-english";
      sizeEn.textContent = row.sizeEn;
      size.appendChild(sizeEn);
      const amount = document.createElement("td");
      amount.textContent = row.amount;
      tr.append(size, amount);
      tbody.appendChild(tr);
    });
    table.append(caption, thead, tbody);

    // 橫式（英文、中文、需求三列）：同一份資料的另一種排法，由 CSS 決定顯示哪一張；
    // 只有動作頁的危害說明在寬螢幕改用橫式，其他地方（跑團模式）一直是直式。
    const wideTable = document.createElement("table");
    wideTable.className = "condition-requirements-table condition-requirements-table--wide";
    const createRow = (className, heading, headingScope, cellTag, values) => {
      const tr = document.createElement("tr");
      if (className) tr.className = className;
      const th = document.createElement("th");
      th.scope = headingScope;
      th.textContent = heading;
      tr.appendChild(th);
      values.forEach((value) => {
        const cell = document.createElement(cellTag);
        if (cellTag === "th") cell.scope = "col";
        cell.textContent = value;
        tr.appendChild(cell);
      });
      return tr;
    };
    const rows = hazard.requirements.rows;
    const wideHead = document.createElement("thead");
    wideHead.append(
      createRow("condition-requirements-english-row", "Size", "col", "th", rows.map(row => row.sizeEn)),
      createRow("", "體型", "col", "th", rows.map(row => row.sizeZh))
    );
    const wideBody = document.createElement("tbody");
    wideBody.appendChild(createRow("", "每日需求", "row", "td", rows.map(row => row.amount)));
    wideTable.append(createCaption(), wideHead, wideBody);

    card.append(table, wideTable);
    return card;
  }

  function renderHazardDescription(container, hazardOrKey) {
    if (!container) return;
    const description = createHazardDescription(hazardOrKey);
    container.replaceChildren(...(description ? [description] : []));
  }

  Object.assign(globalScope, {
    DND_CONDITIONS: CONDITIONS,
    DND_HAZARDS: HAZARDS,
    getDndCondition: getCondition,
    getDndHazard: getHazard,
    createDndConditionTip: createConditionTip,
    decorateDndConditionTips: decorateConditionTips,
    createDndConditionDescription: createConditionDescription,
    createDndHazardDescription: createHazardDescription,
    renderDndConditionDescription: renderConditionDescription,
    renderDndHazardDescription: renderHazardDescription
  });

})(typeof window !== "undefined" ? window : globalThis);
