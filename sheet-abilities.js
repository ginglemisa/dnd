const defaultAbilityByClass = {
  barbarian: [15, 13, 14, 10, 12, 8],
  bard:      [8, 14, 12, 13, 10, 15],
  cleric:    [14, 8, 13, 10, 15, 12],
  druid:     [8, 12, 14, 13, 15, 10],
  fighter:   [15, 14, 13, 8, 10, 12],
  monk:      [12, 15, 13, 10, 14, 8],
  paladin:   [15, 10, 13, 8, 12, 14],
  ranger:    [12, 15, 13, 8, 14, 10],
  rogue:     [12, 15, 13, 14, 10, 8],
  sorcerer:  [10, 13, 14, 8, 12, 15],
  warlock:   [8, 14, 13, 12, 10, 15],
  wizard:    [8, 12, 13, 15, 14, 10]
};

const POINT_BUY_LAST_APPLIED_KEY = "dnd.pointBuyLastApplied.v1";

(() => {
  document.addEventListener("DOMContentLoaded", () => {
  const triggerButton = document.getElementById("set-default-abilities");
  const abilityChoiceModal = document.getElementById("ability-choice-modal");
  const pointBuyModal = document.getElementById("point-buy-modal");
  const defaultAbilityClassModal = document.getElementById("default-ability-class-modal");
  const pointBuyExitModal = document.getElementById("point-buy-exit-modal");
  if (!triggerButton) return;

  const BASE_MIN = 8;
  const BASE_MAX = 15;
  const POINT_BUDGET = 27;
  const abilities = ["str", "dex", "con", "int", "wis", "cha"];
  const abilityLabels = {
    str: "力量",
    dex: "敏捷",
    con: "體質",
    int: "智力",
    wis: "感知",
    cha: "魅力"
  };
  // 購點的背景（內建與自創背景）；可加值的屬性取自背景規則（getBackgroundRules）。
  const getPointBuyBackgroundAbilities = (background) => getBackgroundRules(background)?.abilities || [];
  const pointCostTable = {
    8: 0,
    9: 1,
    10: 2,
    11: 3,
    12: 4,
    13: 5,
    14: 7,
    15: 9
  };
  const pointBuyState = {
    base: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 },
    bonus: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }
  };

  const pointBuyRows = document.getElementById("point-buy-rows");
  const pointBuyUsed = document.getElementById("point-buy-used");
  const pointBuyRemain = document.getElementById("point-buy-remain");
  const pointBuyHint = document.getElementById("point-buy-hint");
  const pointBuyBackgroundSelect = document.getElementById("point-buy-background");
  const pointBuyPresetStatus = document.getElementById("point-buy-preset-status");
  const pointBuyApplyBtn = document.getElementById("point-buy-apply");
  const pointBuyResetBtn = document.getElementById("point-buy-reset");
  const pointBuyCloseBtn = document.getElementById("point-buy-close");
  const abilityChoiceCloseBtn = document.getElementById("ability-choice-close");
  const abilityChoiceDefaultBtn = document.getElementById("ability-choice-default");
  const abilityChoicePointBuyBtn = document.getElementById("ability-choice-point-buy");
  const abilityRollBtn = document.getElementById("ability-choice-roll");
  const backgroundSelect = document.getElementById("background");
  const classSelect = document.getElementById("class");
  const defaultAbilityClassCloseBtn = document.getElementById("default-ability-class-close");
  const defaultAbilityClassGrid = document.querySelector(".default-ability-class-grid");
  const pointBuyExitMessage = document.getElementById("point-buy-exit-message");
  const pointBuyExitTitle = document.getElementById("point-buy-exit-title");
  const pointBuyExitContinueBtn = document.getElementById("point-buy-exit-continue");
  const pointBuyExitConfirmBtn = document.getElementById("point-buy-exit-confirm");
  let pendingPointBuyExitAction = null;
  let pointBuyOpeningSnapshot = null;

  function openAbilityChoiceModal() {
    if (!abilityChoiceModal) return;
    abilityChoiceModal.inert = false;
    abilityChoiceModal.classList.add("open");
    abilityChoiceModal.setAttribute("aria-hidden", "false");
    abilityChoiceCloseBtn?.focus();
  }

  function restoreAbilityTriggerFocus() {
    const target = triggerButton.closest("[inert]") ? document.getElementById("utility-menu-toggle") : triggerButton;
    target?.focus();
  }

  function closeAbilityChoiceModal({ restoreFocus = true } = {}) {
    if (!abilityChoiceModal) return;
    if (restoreFocus && abilityChoiceModal.contains(document.activeElement)) restoreAbilityTriggerFocus();
    abilityChoiceModal.inert = true;
    abilityChoiceModal.classList.remove("open");
    abilityChoiceModal.setAttribute("aria-hidden", "true");
  }

  function openDefaultAbilityClassModal() {
    if (!defaultAbilityClassModal) return;
    defaultAbilityClassGrid?.querySelectorAll("button[data-default-ability-class]").forEach((button) => {
      const isCurrentClass = button.dataset.defaultAbilityClass === classSelect?.value;
      button.classList.toggle("is-current-class", isCurrentClass);
      button.title = isCurrentClass ? "目前角色職業" : "";
    });
    defaultAbilityClassModal.inert = false;
    defaultAbilityClassModal.classList.add("open");
    defaultAbilityClassModal.setAttribute("aria-hidden", "false");
    defaultAbilityClassGrid?.querySelector("button")?.focus();
    pointBuyModal.inert = true;
  }

  function closeDefaultAbilityClassModal({ restoreFocus = true } = {}) {
    if (!defaultAbilityClassModal) return;
    if (restoreFocus && defaultAbilityClassModal.contains(document.activeElement)) abilityChoiceDefaultBtn?.focus();
    defaultAbilityClassModal.inert = true;
    defaultAbilityClassModal.classList.remove("open");
    defaultAbilityClassModal.setAttribute("aria-hidden", "true");
    pointBuyModal.inert = false;
  }

  function syncPointBuyBackgroundSelect() {
    if (!backgroundSelect || !pointBuyBackgroundSelect) return;
    const supportedOptions = (select) => Array.from(select.options).filter(option => !option.dataset.missingBackground);
    const optionSignature = (select) => supportedOptions(select)
      .map((option) => `${option.value}:${option.textContent}`)
      .join("|");
    if (optionSignature(pointBuyBackgroundSelect) !== optionSignature(backgroundSelect)) {
      pointBuyBackgroundSelect.replaceChildren(
        ...supportedOptions(backgroundSelect).map(option => new Option(option.text, option.value))
      );
    }
  }

  function resetPointBuyPresetStatus() {
    if (!pointBuyPresetStatus) return;
    pointBuyPresetStatus.textContent = "尚未套用職業範本";
    pointBuyPresetStatus.classList.remove("is-applied");
  }

  function applyDefaultAbilityPresetToPointBuy(classKey, classLabel) {
    const stats = defaultAbilityByClass[classKey];
    if (!stats) return false;
    abilities.forEach((key, index) => {
      pointBuyState.base[key] = stats[index];
    });
    renderPointBuyRows();
    if (pointBuyPresetStatus) {
      pointBuyPresetStatus.textContent = `已套用：${classLabel}範本，可繼續調整`;
      pointBuyPresetStatus.classList.add("is-applied");
    }
    return true;
  }

  function closePointBuyExitModal({ restoreFocus = true } = {}) {
    if (!pointBuyExitModal) return;
    const action = pendingPointBuyExitAction;
    if (restoreFocus && pointBuyExitModal.contains(document.activeElement)) {
      (action === "apply" ? pointBuyApplyBtn : pointBuyCloseBtn)?.focus();
    }
    pointBuyExitModal.inert = true;
    pointBuyExitModal.classList.remove("open");
    pointBuyExitModal.setAttribute("aria-hidden", "true");
    pendingPointBuyExitAction = null;
    pointBuyModal.inert = false;
  }

  function openPointBuyExitModal(action) {
    if (!pointBuyExitModal || !pointBuyExitTitle || !pointBuyExitMessage || !pointBuyExitConfirmBtn) return;
    pendingPointBuyExitAction = action;
    const isApply = action === "apply";
    const remainingPoints = getRemainingPoints();
    pointBuyExitTitle.textContent = isApply ? "套用 27 購點屬性？" : "放棄未套用的變更？";
    pointBuyExitMessage.textContent = isApply
      ? `${remainingPoints > 0 ? `還有 ${remainingPoints} 點未使用，確定仍要套用嗎？` : ""}這會直接取代角色目前的六項屬性。若角色已有後續的屬性成長，這些數值也會被覆蓋。`
      : "目前的修改尚未套用，離開後將不會保留。";
    if (pointBuyExitContinueBtn) pointBuyExitContinueBtn.textContent = isApply ? "返回編輯" : "繼續編輯";
    pointBuyExitConfirmBtn.textContent = isApply ? "確認套用" : "放棄變更";
    pointBuyExitModal.inert = false;
    pointBuyExitModal.classList.add("open");
    pointBuyExitModal.setAttribute("aria-hidden", "false");
    pointBuyExitContinueBtn?.focus();
    pointBuyModal.inert = true;
  }

  function getBackgroundBonusAbilities() {
    if (!pointBuyBackgroundSelect) return [];
    return getPointBuyBackgroundAbilities(pointBuyBackgroundSelect.value);
  }

  function getSpentPoints() {
    return abilities.reduce((total, key) => total + (pointCostTable[pointBuyState.base[key]] || 0), 0);
  }

  function getRemainingPoints() {
    return POINT_BUDGET - getSpentPoints();
  }

  function resetBonusByBackground() {
    const allowed = new Set(getBackgroundBonusAbilities());
    for (const key of abilities) {
      if (!allowed.has(key)) pointBuyState.bonus[key] = 0;
    }
  }

  function enforceBackgroundBonusRules() {
    const allowed = new Set(getBackgroundBonusAbilities());
    let bonusTotal = abilities.reduce((sum, key) => sum + (allowed.has(key) ? pointBuyState.bonus[key] : 0), 0);
    if (bonusTotal <= 3) return;

    for (const key of abilities) {
      if (!allowed.has(key)) continue;
      while (pointBuyState.bonus[key] > 0 && bonusTotal > 3) {
        pointBuyState.bonus[key] -= 1;
        bonusTotal -= 1;
      }
      if (bonusTotal <= 3) break;
    }
  }

  function syncPointBuyHeader() {
    if (!pointBuyHint) return;
    const allowed = getBackgroundBonusAbilities();
    const hasBackground = allowed.length === 3;
    pointBuyHint.textContent = hasBackground
      ? `背景加值可分配在：${allowed.map((key) => abilityLabels[key]).join("、")}（共 3 點，單項上限 +2）`
      : "尚未選擇背景：背景加值欄位已鎖定";
  }

  function renderPointBuyRows() {
    if (!pointBuyRows) return;
    const allowed = new Set(getBackgroundBonusAbilities());
    const bonusTotal = abilities.reduce((sum, key) => sum + pointBuyState.bonus[key], 0);
    const remaining = getRemainingPoints();

    pointBuyRows.innerHTML = abilities.map((key) => {
      const baseValue = pointBuyState.base[key];
      const bonusValue = pointBuyState.bonus[key];
      const totalValue = baseValue + bonusValue;
      const canMinusBase = baseValue > BASE_MIN;
      const canPlusBase = baseValue < BASE_MAX && remaining >= ((pointCostTable[baseValue + 1] || 0) - (pointCostTable[baseValue] || 0));
      const bonusEnabled = allowed.has(key);
      const canMinusBonus = bonusEnabled && bonusValue > 0;
      const canPlusBonus = bonusEnabled && bonusValue < 2 && bonusTotal < 3;
      return `
        <div class="point-buy-row ${bonusEnabled ? "" : "point-buy-row--bonus-locked"}" data-ability="${key}">
          <div class="point-buy-ability">${abilityLabels[key]}</div>
          <div class="point-buy-control-group">
            <button type="button" class="point-buy-step" data-action="base-dec" data-ability="${key}" ${canMinusBase ? "" : "disabled"}>▼</button>
            <span class="point-buy-value">${baseValue}</span>
            <button type="button" class="point-buy-step" data-action="base-inc" data-ability="${key}" ${canPlusBase ? "" : "disabled"}>▲</button>
          </div>
          <div class="point-buy-control-group point-buy-control-group--bonus">
            <button type="button" class="point-buy-step" data-action="bonus-dec" data-ability="${key}" ${canMinusBonus ? "" : "disabled"}>▼</button>
            <span class="point-buy-value point-buy-value--bonus">${bonusEnabled ? `+${bonusValue}` : "—"}</span>
            <button type="button" class="point-buy-step" data-action="bonus-inc" data-ability="${key}" ${canPlusBonus ? "" : "disabled"}>▲</button>
          </div>
          <div class="point-buy-total">${totalValue}</div>
        </div>
      `;
    }).join("");

    if (pointBuyUsed) pointBuyUsed.textContent = String(getSpentPoints());
    if (pointBuyRemain) pointBuyRemain.textContent = String(POINT_BUDGET - getSpentPoints());
    syncPointBuyHeader();
  }

  function resetPointBuyState() {
    for (const key of abilities) {
      pointBuyState.base[key] = 8;
      pointBuyState.bonus[key] = 0;
    }
    resetPointBuyPresetStatus();
    renderPointBuyRows();
  }

  function getPointBuySnapshot() {
    return {
      base: Object.fromEntries(abilities.map((key) => [key, pointBuyState.base[key]])),
      bonus: Object.fromEntries(abilities.map((key) => [key, pointBuyState.bonus[key]])),
      background: pointBuyBackgroundSelect?.value || ""
    };
  }

  function isValidPointBuyRecord(record) {
    if (!record || typeof record !== "object" || !record.base || !record.bonus) return false;
    if (!pointBuyBackgroundSelect || !Array.from(pointBuyBackgroundSelect.options).some((option) => option.value === record.background)) return false;
    const allowed = new Set(getPointBuyBackgroundAbilities(record.background));
    let bonusTotal = 0;
    let spentPoints = 0;
    for (const key of abilities) {
      if (!Number.isInteger(record.base[key]) || record.base[key] < BASE_MIN || record.base[key] > BASE_MAX) return false;
      if (!Number.isInteger(record.bonus[key]) || record.bonus[key] < 0 || record.bonus[key] > 2) return false;
      if (!allowed.has(key) && record.bonus[key] !== 0) return false;
      spentPoints += pointCostTable[record.base[key]];
      bonusTotal += record.bonus[key];
    }
    return spentPoints <= POINT_BUDGET && bonusTotal <= 3;
  }

  function initializePointBuyState() {
    let record = null;
    try {
      record = JSON.parse(window.dndStorage.getItem(POINT_BUY_LAST_APPLIED_KEY));
    } catch (_error) {
      record = null;
    }
    const saved = isValidPointBuyRecord(record) ? record : null;
    for (const key of abilities) {
      pointBuyState.base[key] = saved ? saved.base[key] : 8;
      pointBuyState.bonus[key] = saved ? saved.bonus[key] : 0;
    }
    if (pointBuyBackgroundSelect) pointBuyBackgroundSelect.value = saved?.background || "";
    resetPointBuyPresetStatus();
    renderPointBuyRows();
    pointBuyOpeningSnapshot = JSON.stringify(getPointBuySnapshot());
  }

  function isPointBuyDirty() {
    return pointBuyOpeningSnapshot !== JSON.stringify(getPointBuySnapshot());
  }

  function applyPointBuyToSheet() {
    if (getSpentPoints() > POINT_BUDGET) return false;
    for (const key of abilities) {
      const finalValue = pointBuyState.base[key] + pointBuyState.bonus[key];
      const field = document.getElementById(key);
      if (!field) continue;
      field.value = finalValue;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (backgroundSelect && pointBuyBackgroundSelect) {
      backgroundSelect.value = pointBuyBackgroundSelect.value;
      backgroundSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
    window.dndStorage.setItem(POINT_BUY_LAST_APPLIED_KEY, JSON.stringify(getPointBuySnapshot()));
    return true;
  }

  function openPointBuyModal() {
    if (!pointBuyModal) return;
    syncPointBuyBackgroundSelect();
    initializePointBuyState();
    pointBuyModal.inert = false;
    pointBuyModal.classList.add("open");
    pointBuyModal.setAttribute("aria-hidden", "false");
    pointBuyCloseBtn?.focus();
  }

  function closePointBuyModal() {
    if (!pointBuyModal) return;
    closeDefaultAbilityClassModal({ restoreFocus: false });
    closePointBuyExitModal({ restoreFocus: false });
    if (pointBuyModal.contains(document.activeElement)) restoreAbilityTriggerFocus();
    pointBuyModal.inert = true;
    pointBuyModal.classList.remove("open");
    pointBuyModal.setAttribute("aria-hidden", "true");
    pointBuyOpeningSnapshot = null;
  }

  function requestClosePointBuyModal() {
    if (pointBuyModal?.classList.contains("onboarding-tour-preview")) {
      closePointBuyModal();
      return;
    }
    if (!isPointBuyDirty()) {
      closePointBuyModal();
      return;
    }
    openPointBuyExitModal("close");
  }

  function requestApplyPointBuyToSheet() {
    if (getSpentPoints() > POINT_BUDGET) return;
    openPointBuyExitModal("apply");
  }

  function handleEscClose(event) {
    if (event.key !== "Escape") return;
    if (pointBuyExitModal?.classList.contains("open")) {
      closePointBuyExitModal();
      return;
    }
    if (defaultAbilityClassModal?.classList.contains("open")) {
      closeDefaultAbilityClassModal();
      return;
    }
    if (pointBuyModal?.classList.contains("open")) {
      requestClosePointBuyModal();
      return;
    }
    if (abilityChoiceModal?.classList.contains("open")) {
      closeAbilityChoiceModal();
    }
  }

  triggerButton.addEventListener("click", openAbilityChoiceModal);

  pointBuyRows?.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-action][data-ability]");
    if (!btn) return;
    const action = btn.dataset.action;
    const key = btn.dataset.ability;
    if (!abilities.includes(key)) return;

    if (action === "base-dec" && pointBuyState.base[key] > BASE_MIN) pointBuyState.base[key] -= 1;
    if (action === "base-inc" && pointBuyState.base[key] < BASE_MAX) {
      const currentCost = pointCostTable[pointBuyState.base[key]] || 0;
      const nextCost = pointCostTable[pointBuyState.base[key] + 1] || 0;
      if (getRemainingPoints() >= (nextCost - currentCost)) {
        pointBuyState.base[key] += 1;
      }
    }

    const allowed = new Set(getBackgroundBonusAbilities());
    const bonusTotal = abilities.reduce((sum, ability) => sum + pointBuyState.bonus[ability], 0);
    if (action === "bonus-dec" && allowed.has(key) && pointBuyState.bonus[key] > 0) pointBuyState.bonus[key] -= 1;
    if (action === "bonus-inc" && allowed.has(key) && pointBuyState.bonus[key] < 2 && bonusTotal < 3) pointBuyState.bonus[key] += 1;

    enforceBackgroundBonusRules();
    renderPointBuyRows();
  });

  pointBuyApplyBtn?.addEventListener("click", requestApplyPointBuyToSheet);
  abilityChoiceDefaultBtn?.addEventListener("click", openDefaultAbilityClassModal);
  abilityChoicePointBuyBtn?.addEventListener("click", () => {
    closeAbilityChoiceModal({ restoreFocus: false });
    openPointBuyModal();
  });
  abilityRollBtn?.addEventListener("click", () => {
    closeAbilityChoiceModal({ restoreFocus: false });
    window.DiceRoller?.rollAbilities({
      trigger: triggerButton,
      abilities: abilities.map(key => ({ key, label: abilityLabels[key] })),
      onApply(scores) {
        for (const key of abilities) {
          const field = document.getElementById(key);
          if (!field) continue;
          field.value = scores[key];
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (typeof scheduleSaveAllFields === "function") scheduleSaveAllFields();
      }
    });
  });
  abilityChoiceCloseBtn?.addEventListener("click", closeAbilityChoiceModal);
  abilityChoiceModal?.addEventListener("click", (event) => {
    if (event.target === abilityChoiceModal) closeAbilityChoiceModal();
  });
  pointBuyResetBtn?.addEventListener("click", resetPointBuyState);
  pointBuyCloseBtn?.addEventListener("click", requestClosePointBuyModal);
  pointBuyModal?.addEventListener("click", (event) => {
    if (event.target === pointBuyModal) requestClosePointBuyModal();
  });
  pointBuyBackgroundSelect?.addEventListener("change", () => {
    resetBonusByBackground();
    enforceBackgroundBonusRules();
    renderPointBuyRows();
  });
  defaultAbilityClassGrid?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-default-ability-class]");
    if (!button || !classSelect) return;
    const classKey = button.dataset.defaultAbilityClass;
    if (!defaultAbilityByClass[classKey]) return;
    if (applyDefaultAbilityPresetToPointBuy(classKey, button.textContent.trim())) closeDefaultAbilityClassModal();
  });
  defaultAbilityClassCloseBtn?.addEventListener("click", closeDefaultAbilityClassModal);
  defaultAbilityClassModal?.addEventListener("click", (event) => {
    if (event.target === defaultAbilityClassModal) closeDefaultAbilityClassModal();
  });
  pointBuyExitContinueBtn?.addEventListener("click", closePointBuyExitModal);
  pointBuyExitConfirmBtn?.addEventListener("click", () => {
    const action = pendingPointBuyExitAction;
    if (action !== "apply" || applyPointBuyToSheet()) closePointBuyModal();
  });
  pointBuyExitModal?.addEventListener("click", (event) => {
    if (event.target === pointBuyExitModal) closePointBuyExitModal();
  });
  syncPointBuyBackgroundSelect();
  document.addEventListener("keydown", handleEscClose);
  });
})();


    const ACTIVE_TAB_KEY = "activeTab";
    const tabScrollPositions = {};
    const savedTab = window.dndStorage.getItem(ACTIVE_TAB_KEY);
    const hasSavedTab = !!(savedTab && document.getElementById(`tab-${savedTab}`));
    let activeTab = (hasSavedTab ? savedTab : null) || document.querySelector('.tab-content.active')?.id?.replace('tab-', '') || 'basic';
    function showTab(tab, button, options = {}) {
      if (options.activateSheet !== false && document.documentElement.dataset.viewMode === "tabletop") {
        window.TabletopMode?.setMode("sheet");
      }
      if (activeTab) {
        tabScrollPositions[activeTab] = window.scrollY;
      }

      document.querySelectorAll('.tab-content').forEach(div => {
        div.classList.remove('active');
        div.setAttribute('hidden', 'hidden');
      });
      document.querySelectorAll('.tab-button').forEach(btn => {
        btn.classList.remove('active');
        btn.setAttribute('aria-selected', 'false');
      });
      const nextPanel = document.getElementById(`tab-${tab}`);
      nextPanel.classList.add('active');
      nextPanel.removeAttribute('hidden');
      if (button) {
        button.classList.add('active');
        button.setAttribute('aria-selected', 'true');
      } else {
        const targetBtn = document.querySelector(`.tab-button[onclick*="'${tab}'"]`);
        if (targetBtn) {
          targetBtn.classList.add('active');
          targetBtn.setAttribute('aria-selected', 'true');
        }
      }

      activeTab = tab;
      window.dispatchEvent(new CustomEvent("tabchange", { detail: { tab } }));
      if (options.persist !== false) window.dndStorage.setItem(ACTIVE_TAB_KEY, tab);
      const nextScrollY = tabScrollPositions[tab] ?? 0;
      requestAnimationFrame(() => {
        const maxScroll = Math.max(0, document.body.scrollHeight - window.innerHeight);
        window.scrollTo(0, Math.min(nextScrollY, maxScroll));
      });
    }

    // 滑動換頁（page-swipe.js）要把鄰頁畫在它還原後的捲動位置。
    window.getSheetTabScroll = tab => tabScrollPositions[tab] ?? 0;

    if (hasSavedTab) {
      showTab(savedTab, null, { activateSheet: false, persist: false });
    }

    function calculateModifier(score) {
      if (!score || isNaN(score)) return "";
      const mod = calculateAbilityModifier(score);
      return `${mod > 0 ? "+" : ""}${mod}`;
    }

    function updateAbilityScore(input, modDisplay) {
      if (input.value !== "") {
        const value = input.valueAsNumber;
        if (Number.isFinite(value)) {
          const min = Number(input.min);
          const max = Number(input.max);
          input.value = String(Math.min(max, Math.max(min, Math.round(value))));
        }
      }

      // 調整值用有效值；魔法物品改變屬性時，STR 等縮寫右側加 ✦ 標記，點了（觸控也可）在規則說明浮層顯示「有效 21・巨人之力腰帶（山丘）」。
      const effective = getEffectiveAbilityScore(input.id);
      const mod = calculateModifier(effective.score ?? input.valueAsNumber);
      const title = modDisplay.closest(".ability")?.querySelector(".ability-title");
      title?.querySelector(".ability-effect-tip")?.remove();
      if (!mod) {
        modDisplay.textContent = "";
        return;
      }
      modDisplay.innerHTML = `<span class="modifier-main">${mod}</span>`;
      if (effective.changed) title?.appendChild(createAbilityEffectTip(input.id, effective));
    }

    const ABILITY_EFFECT_LABELS = { str: "力量", dex: "敏捷", con: "體質", int: "智力", wis: "感知", cha: "魅力" };
    function createAbilityEffectTip(ability, effective) {
      const label = ABILITY_EFFECT_LABELS[ability];
      const text = `有效 ${effective.score}・${effective.sources.join("、")}`;
      const tip = document.createElement("button");
      tip.type = "button";
      tip.className = "skill-tip ability-effect-tip";
      tip.dataset.ability = ability;
      tip.dataset.skill = label;
      tip.dataset.tipText = text;
      tip.textContent = "✦";
      tip.setAttribute("aria-controls", "skillPopup");
      tip.setAttribute("aria-label", `${label}${text}`);
      return tip;
    }

    const abilities = ["str", "dex", "con", "int", "wis", "cha"];
    const abilityDisplayUpdates = [];
    abilities.forEach(ability => {
      const input = document.getElementById(ability);
      const modDisplay = document.getElementById(`${ability}-mod`);
      const groupMod = document.querySelector(`.skill-group-mod[data-ability="${ability}"]`);
      const update = () => {
        updateAbilityScore(input, modDisplay);
        if (groupMod) groupMod.textContent = calculateModifier(getEffectiveAbilityScore(ability).score ?? input.valueAsNumber);
      };
      abilityDisplayUpdates.push(update);
      input.addEventListener("input", update);
      input.addEventListener("change", update);


      if (input.value) {
        input.dispatchEvent(new Event("input"));
      }
    });
    // 只重畫屬性格（調整值與有效值那一行），不派送事件：載入存檔時物品的裝備位置最後才對應，用這個補畫。
    window.refreshAbilityScoreDisplays = () => abilityDisplayUpdates.forEach(update => update());
