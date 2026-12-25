(function initDiceRoller() {
  const DICE_SIDES = Object.freeze([100, 20, 12, 10, 8, 6, 4]);
  // 骰式另外認得 d3（魔法物品的恢復量 1d3 等）；骰子面板只有上面那幾種實體骰。
  const EXPRESSION_SIDES = Object.freeze([...DICE_SIDES, 3]);
  const TABLE_ROLL_MAX_SIDES = 30;
  const STORAGE_KEY = "dnd.diceSystemEnabled.v1";
  const HISTORY_STORAGE_KEY = "dnd.diceRollHistory.v1";
  const getDiceAsset = () => document.documentElement.dataset.uiTheme === "warm"
    ? "images/dice-warm-animated.webp" : "images/dice.webp";
  const ROLL_ANIMATION_MS = 1800;
  const ABILITY_ROLL_ANIMATION_MS = 1200;
  const ABILITY_ROLL_STORAGE_KEY = "dnd.abilityRollLast.v1";
  const ABILITY_BONUS_PATTERNS = Object.freeze(["1,1,1", "2,1,0"]);
  const REDUCED_MOTION_ROLL_MS = 100;
  const LONG_PRESS_MS = 1300;
  const HISTORY_LIMIT = 66;
  const DIE_EXPRESSION_SOURCE = String.raw`\d+\s*d\s*(?:100|20|12|10|8|6|4|3)(?!\d)`;
  const EXPRESSION_PATTERN = new RegExp(
    `${DIE_EXPRESSION_SOURCE}(?:\\s*[+-]\\s*(?:${DIE_EXPRESSION_SOURCE}|\\d+))*`,
    "i"
  );

  const setup = () => {
    const toggle = document.getElementById("dice-system-toggle");
    const fab = document.getElementById("dice-roller-fab");
    const modal = document.getElementById("dice-roller-modal");
    const card = modal?.querySelector(".dice-roller-card");
    const closeButton = document.getElementById("dice-roller-close");
    const stage = document.getElementById("dice-roller-stage");
    const title = document.getElementById("dice-roller-title");
    const totalOutput = document.getElementById("dice-roller-total-value");
    const historyButton = document.getElementById("dice-roller-history-view");
    const totalButton = document.getElementById("dice-roller-total-view");
    const rollButton = document.getElementById("dice-roller-roll");
    const clearButton = document.getElementById("dice-roller-clear");
    const dieButtons = Array.from(document.querySelectorAll(".dice-roller-die[data-die]"));

    if (!toggle || !fab || !modal || !card || !closeButton || !stage || !title || !totalOutput || !historyButton || !totalButton || !rollButton || !clearButton || dieButtons.length !== DICE_SIDES.length) return;

    const viewTabs = historyButton.parentElement;
    const totalBar = totalOutput.parentElement;
    const emptyStage = stage.querySelector(".dice-roller-empty");

    const counts = new Map(DICE_SIDES.map(sides => [sides, 0]));
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let opener = null;
    let isOpen = false;
    let isRolling = false;
    let rollTimer = 0;
    let closeTimer = 0;
    let rollSequence = 0;
    let currentResults = [];
    let currentView = "results";
    let abilitySession = null;
    const loadHistory = () => {
      try {
        const stored = JSON.parse(window.dndStorage?.getItem(HISTORY_STORAGE_KEY) || "[]");
        if (!Array.isArray(stored)) return [];
        return stored.map(entry => {
          if (typeof entry === "string") return Object.freeze({ legacyText: entry });
          if (entry && typeof entry.legacyText === "string") return Object.freeze({ legacyText: entry.legacyText });
          if (!entry || typeof entry !== "object" || typeof entry.expression !== "string") return null;
          const rawValues = Array.isArray(entry.values) ? entry.values : [];
          const values = rawValues.filter(value => {
            if (!Number.isSafeInteger(value?.value)) return false;
            if (EXPRESSION_SIDES.includes(value.sides)) return true;
            // 調製表可以用一顆無法在一般擲骰面板選擇的骰子。
            return rawValues.length === 1 && Number.isInteger(value.sides) && value.sides >= 1 && value.sides <= TABLE_ROLL_MAX_SIDES
              && entry.expression === `1d${value.sides}` && value.value >= 1 && value.value <= value.sides && entry.total === value.value;
          });
          return Object.freeze({
            label: String(entry.label || "").trim(),
            note: String(entry.note || "").trim(),
            expression: entry.expression,
            total: Number.isFinite(entry.total) ? entry.total : null,
            values: Object.freeze(values.map(value => Object.freeze({ value: value.value, sides: value.sides, ...(value.dropped === true ? { dropped: true } : {}) })))
          });
        }).filter(Boolean).slice(0, HISTORY_LIMIT);
      } catch (_error) {
        return [];
      }
    };
    const historyEntries = loadHistory();
    let analyticsRollCount = 0;
    let backgroundInertStates = new Map();
    let previousBodyOverflow = "";
    let previousBodyPaddingRight = "";

    const formatNumber = value => new Intl.NumberFormat("zh-Hant").format(value);
    const getTotalDice = () => DICE_SIDES.reduce((sum, sides) => sum + counts.get(sides), 0);

    const saveHistory = () => {
      window.dndStorage?.setItem(HISTORY_STORAGE_KEY, JSON.stringify(historyEntries));
    };

    const formatHistoryEntry = entry => entry.legacyText || `${entry.label ? `${entry.label}：` : ""}${entry.expression}=${entry.total}${entry.note ? `｜${entry.note}` : ""}`;

    const removeDetailNavigation = () => {
      totalBar?.querySelectorAll(".dice-roller-detail-back").forEach(button => button.remove());
    };

    const restoreHistoryHeader = () => {
      title.textContent = "擲骰";
      stage.setAttribute("role", "status");
      stage.setAttribute("aria-live", "polite");
      totalOutput.hidden = Boolean(abilitySession);
      if (abilitySession) card.removeAttribute("aria-describedby");
      removeDetailNavigation();
      if (viewTabs && !viewTabs.isConnected) totalBar?.prepend(viewTabs);
    };

    const updateHistoryButton = () => {
      const showingHistory = currentView === "history";
      const recordCount = historyEntries.length;
      historyButton.classList.toggle("is-active", showingHistory);
      historyButton.setAttribute("aria-pressed", String(showingHistory));
      historyButton.setAttribute("aria-label", `顯示擲骰紀錄${recordCount ? `，共 ${recordCount} 筆` : ""}`);
      totalButton.classList.toggle("is-active", !showingHistory);
      totalButton.setAttribute("aria-pressed", String(!showingHistory));
      totalButton.textContent = abilitySession ? "屬性" : "總和";
      totalButton.setAttribute("aria-label", abilitySession ? "返回屬性分配" : "顯示目前擲骰總和");
      historyButton.disabled = isRolling;
      totalButton.disabled = isRolling;
    };

    const getFocusable = () => Array.from(card.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(element => !element.hidden && element.getClientRects().length > 0);

    const updateControls = () => {
      const focusedControl = document.activeElement;
      dieButtons.forEach(button => {
        const sides = Number.parseInt(button.dataset.die || "0", 10);
        const count = counts.get(sides) || 0;
        const countLabel = button.querySelector(".dice-roller-count");
        button.classList.toggle("has-count", count > 0);
        button.setAttribute("aria-pressed", String(count > 0));
        button.setAttribute("aria-label", `${sides} 面骰，已選 ${count} 顆。點擊增加，長按清空。`);
        button.disabled = isRolling;
        if (countLabel) countLabel.textContent = count > 0 ? `×${count}` : "";
      });
      rollButton.disabled = isRolling || getTotalDice() === 0;
      rollButton.setAttribute("aria-busy", String(isRolling));
      updateHistoryButton();
      // Disabling the focused control drops focus to <body>, where Escape and Tab
      // no longer reach the modal; keep focus on the card instead.
      if (isOpen && focusedControl instanceof HTMLButtonElement && focusedControl.disabled && card.contains(focusedControl)) {
        card.focus({ preventScroll: true });
      }
    };

    const renderEmptyStage = () => {
      restoreHistoryHeader();
      currentResults = [];
      currentView = "results";
      stage.classList.remove("is-history");
      stage.tabIndex = -1;
      stage.removeAttribute("aria-busy");
      stage.removeAttribute("aria-label");
      stage.replaceChildren(emptyStage);
      totalOutput.textContent = "—";
      updateHistoryButton();
    };

    const layoutResults = () => {
      const resultsGrid = stage.querySelector(".dice-roller-results");
      const resultNodes = Array.from(stage.querySelectorAll(".dice-roller-result"));
      const count = resultNodes.length;
      if (!resultsGrid || !count) return;

      const width = Math.max(stage.clientWidth, 1);
      const height = Math.max(stage.clientHeight, 1);
      let columns = 1;
      if (count === 2) columns = 2;
      else if (count > 2) columns = Math.min(count, Math.max(2, Math.ceil(Math.sqrt(count * (width / height)))));
      const rows = Math.ceil(count / columns);
      const maxDigits = Math.max(...currentResults.map(result => String(result.value).length), 1);
      const numberWidth = Math.max(1.18, maxDigits * 0.62);
      const fontSize = Math.max(22, Math.min(112, width / (columns * numberWidth), height / (rows * 1.28)));

      resultsGrid.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      resultNodes.forEach(node => { node.style.fontSize = `${fontSize}px`; });
    };

    const renderResults = results => {
      restoreHistoryHeader();
      currentResults = results;
      currentView = "results";
      stage.classList.remove("is-history");
      stage.tabIndex = -1;
      const total = results.reduce((sum, result) => sum + result.value, 0);
      const resultsGrid = document.createElement("div");
      resultsGrid.className = "dice-roller-results";
      resultsGrid.setAttribute("aria-hidden", "true");

      results.forEach((result, index) => {
        const number = document.createElement("span");
        number.className = "dice-roller-result";
        number.textContent = formatNumber(result.value);
        number.style.animationDelay = reduceMotion.matches ? "0ms" : `${Math.min(index * 35, 280)}ms`;
        resultsGrid.appendChild(number);
      });

      stage.removeAttribute("aria-busy");
      stage.setAttribute("aria-label", `擲骰結果：${results.map(result => result.value).join("、")}。總和 ${total}。`);
      stage.replaceChildren(resultsGrid);
      totalOutput.textContent = formatNumber(total);
      updateHistoryButton();
      window.requestAnimationFrame(layoutResults);
    };

    const renderHistory = (focusEntry = null) => {
      restoreHistoryHeader();
      currentView = "history";
      stage.classList.add("is-history");
      stage.tabIndex = 0;
      stage.removeAttribute("aria-busy");

      if (!historyEntries.length) {
        stage.setAttribute("aria-label", "尚無擲骰紀錄");
        stage.replaceChildren(Object.assign(document.createElement("span"), {
          className: "dice-roller-empty",
          textContent: "尚無擲骰紀錄"
        }));
        updateHistoryButton();
        return;
      }

      const list = document.createElement("ol");
      list.className = "dice-roller-history";
      let focusTarget = null;
      historyEntries.forEach(entry => {
        const item = document.createElement("li");
        item.className = "dice-roller-history-entry";
        if (entry.values?.length) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "dice-roller-history-open";
          button.setAttribute("aria-label", `查看 ${formatHistoryEntry(entry)} 的個別骰面`);
          button.append(
            Object.assign(document.createElement("span"), { textContent: formatHistoryEntry(entry) }),
            Object.assign(document.createElement("span"), { className: "dice-roller-history-chevron", textContent: "›", ariaHidden: "true" })
          );
          if (entry.values.some(value => value.dropped)) {
            const dice = document.createElement("span");
            dice.className = "dice-ability-history-dice";
            entry.values.forEach(({ value, sides, dropped }) => {
              const die = document.createElement("span");
              die.className = dropped ? "is-dropped" : "";
              die.textContent = String(value);
              die.setAttribute("aria-label", `D${sides}：${value}${dropped ? "，捨棄" : ""}`);
              dice.append(die);
            });
            button.firstElementChild.append(dice);
          }
          button.addEventListener("click", () => renderHistoryDetail(entry));
          if (entry === focusEntry) focusTarget = button;
          item.append(button);
        } else {
          item.classList.add("is-legacy");
          item.textContent = formatHistoryEntry(entry);
        }
        list.appendChild(item);
      });
      stage.setAttribute("aria-label", `擲骰紀錄，共 ${historyEntries.length} 筆，由新到舊排列。`);
      stage.replaceChildren(list);
      stage.scrollTop = 0;
      updateHistoryButton();
      focusTarget?.focus({ preventScroll: true });
    };

    const showCurrentResult = () => {
      if (abilitySession) renderAbilitySession();
      else if (currentResults.length) renderResults(currentResults);
      else renderEmptyStage();
    };

    const renderHistoryDetail = entry => {
      currentView = "detail";
      title.textContent = "擲骰詳情";
      stage.classList.add("is-history");
      stage.tabIndex = 0;
      const backButton = document.createElement("button");
      backButton.type = "button";
      backButton.className = "dice-roller-detail-back";
      backButton.textContent = "‹ 返回紀錄";
      backButton.addEventListener("click", () => renderHistory(entry));
      removeDetailNavigation();
      viewTabs?.remove();
      totalBar?.prepend(backButton);

      const detail = document.createElement("section");
      detail.className = "dice-roller-history-detail";
      detail.setAttribute("aria-label", `${entry.label || "擲骰"}詳情`);
      const heading = document.createElement("p");
      heading.className = "dice-roller-detail-expression";
      heading.textContent = `${entry.label ? `${entry.label}｜` : ""}${entry.expression}${entry.note ? `｜${entry.note}` : ""}`;
      const results = document.createElement("div");
      results.className = "dice-roller-detail-results";
      entry.values.forEach(({ value, sides, dropped }, index) => {
        const result = document.createElement("span");
        result.className = "dice-roller-detail-result";
        if (value === 1) result.classList.add("is-low");
        if (value === sides) result.classList.add("is-high");
        if (dropped) result.classList.add("is-dropped");
        result.textContent = formatNumber(value);
        result.setAttribute("aria-label", `第 ${index + 1} 顆 D${sides}：${value}${dropped ? "，捨棄最低骰" : ""}`);
        results.appendChild(result);
      });
      detail.append(heading, results);
      stage.setAttribute("aria-label", `${formatHistoryEntry(entry)}，共 ${entry.values.length} 顆骰子。`);
      stage.replaceChildren(detail);
      totalOutput.textContent = Number.isFinite(entry.total) ? formatNumber(entry.total) : "—";
      totalOutput.hidden = false;
      updateHistoryButton();
      backButton.focus({ preventScroll: true });
    };

    const addHistoryEntry = ({ expression, total, label = "", note = "", values = [] }) => {
      historyEntries.unshift(Object.freeze({
        label: String(label || "").trim(),
        note: String(note || "").trim(),
        expression,
        total,
        values: Object.freeze(values.map(({ value, sides, dropped }) => Object.freeze({ value, sides, ...(dropped ? { dropped: true } : {}) })))
      }));
      if (historyEntries.length > HISTORY_LIMIT) historyEntries.length = HISTORY_LIMIT;
      saveHistory();
      updateHistoryButton();
      analyticsRollCount += 1;
      if (analyticsRollCount > 10) window.twAnalytics?.trackOnce?.("dice_used_10_plus");
    };

    const recordRoll = (rollCounts, results, note = "") => {
      const diceExpression = DICE_SIDES
        .filter(sides => (rollCounts.get(sides) || 0) > 0)
        .map(sides => `${rollCounts.get(sides)}d${sides}`)
        .join("+");
      const total = results.reduce((sum, result) => sum + result.value, 0);
      addHistoryEntry({ expression: diceExpression, total, note, values: results });
    };

    const rollDie = sides => {
      if (window.crypto?.getRandomValues) {
        const values = new Uint32Array(1);
        const range = 0x100000000;
        const ceiling = range - (range % sides);
        do window.crypto.getRandomValues(values); while (values[0] >= ceiling);
        return (values[0] % sides) + 1;
      }
      return Math.floor(Math.random() * sides) + 1;
    };

    const resetAbilitySession = () => {
      if (abilitySession && isRolling) cancelRoll();
      abilitySession = null;
      card.classList.remove("is-ability-roll");
      card.querySelector(".dice-roller-controls").hidden = false;
      card.setAttribute("aria-describedby", "dice-roller-instructions");
      totalOutput.hidden = false;
    };

    const renderAbilitySession = () => {
      restoreHistoryHeader();
      currentView = "abilities";
      title.textContent = "屬性擲骰";
      stage.classList.add("is-history");
      stage.setAttribute("role", "region");
      stage.setAttribute("aria-live", "off");
      stage.setAttribute("aria-label", "六組屬性結果與分配");
      stage.replaceChildren(abilitySession.form);
      card.setAttribute("aria-describedby", "dice-ability-instructions");
      stage.scrollTop = 0;
      updateHistoryButton();
    };

    // 裝置暫存上次屬性擲骰的六個數值與表單選擇，重新擲骰才換掉。
    const loadAbilityRoll = abilityKeys => {
      let stored = null;
      try { stored = JSON.parse(window.dndStorage?.getItem(ABILITY_ROLL_STORAGE_KEY) || "null"); } catch { return null; }
      const totals = stored?.totals;
      if (!Array.isArray(totals) || totals.length !== 6 || !totals.every(total => Number.isInteger(total) && total >= 3 && total <= 18)) return null;
      const pickDistinct = (values, length, allowed) => {
        if (!Array.isArray(values) || values.length !== length || !values.every(value => value === "" || allowed.includes(value))) return Array(length).fill("");
        const chosen = values.filter(Boolean);
        return new Set(chosen).size === chosen.length ? [...values] : Array(length).fill("");
      };
      const pattern = ABILITY_BONUS_PATTERNS.includes(stored.pattern) ? stored.pattern : ABILITY_BONUS_PATTERNS[0];
      const bonuses = pickDistinct(stored.bonuses, 3, abilityKeys);
      pattern.split(",").forEach((increment, index) => { if (increment === "0") bonuses[index] = ""; });
      return { totals, assignments: pickDistinct(stored.assignments, 6, ["0", "1", "2", "3", "4", "5"]), pattern, bonuses };
    };

    const saveAbilityRoll = record => {
      try { window.dndStorage?.setItem(ABILITY_ROLL_STORAGE_KEY, JSON.stringify(record)); } catch { /* 存不了時只留在這次視窗。 */ }
    };

    // This dedicated entry uses the shared RNG and history, even when automatic dice are off.
    const rollAbilities = (options = {}) => {
      const abilities = options.abilities;
      if (!Array.isArray(abilities) || abilities.length !== 6 || new Set(abilities.map(ability => ability.key)).size !== 6 || typeof options.onApply !== "function") return false;
      cancelRoll();
      let rolls = [];
      let sortedRolls = [];
      const form = document.createElement("form");
      form.className = "dice-ability-form";
      form.innerHTML = `
        <div class="dice-ability-head">
          <p id="dice-ability-instructions" class="dice-ability-hint">六次 4d6 取 3 高，分配給六項屬性。</p>
          <button type="button" class="dice-ability-reroll" hidden>重新擲骰</button>
        </div>
        <div class="dice-ability-results" aria-label="可用數值"></div>
        <div class="dice-ability-assignments" role="group" aria-label="分配基礎屬性"></div>
        <fieldset class="dice-ability-background">
          <legend>背景加值</legend>
          <div class="dice-ability-pattern" role="group" aria-label="背景加值方式">
            <label><input type="radio" name="ability-bonus-pattern" value="1,1,1" checked> +1／+1／+1</label>
            <label><input type="radio" name="ability-bonus-pattern" value="2,1,0"> +2／+1</label>
          </div>
          <div class="dice-ability-bonuses"></div>
        </fieldset>
        <p class="dice-ability-status" aria-live="polite"></p>
        <button type="submit" class="dice-ability-apply" disabled>套用至角色卡</button>`;
      const results = form.querySelector(".dice-ability-results");
      const rerollButton = form.querySelector(".dice-ability-reroll");
      const startButton = document.createElement("button");
      startButton.type = "button";
      startButton.className = "dice-ability-start";
      startButton.innerHTML = '<span class="dice-ability-art" aria-hidden="true"><canvas width="360" height="360"></canvas></span><span class="dice-ability-start-label">點擊開啟命運</span>';
      results.append(startButton);
      // Snapshot the existing animated asset once, keeping the invitation still until clicked.
      const staticDice = new Image();
      const canvas = startButton.querySelector("canvas");
      staticDice.onload = () => canvas.getContext("2d")?.drawImage(staticDice, 0, 0, canvas.width, canvas.height);
      staticDice.onerror = () => { startButton.querySelector(".dice-ability-art").textContent = "🎲"; };
      staticDice.src = getDiceAsset();
      const makeSelect = (parent, labelText, ariaLabel) => {
        const label = document.createElement("label");
        const caption = document.createElement("span");
        caption.textContent = labelText;
        const select = document.createElement("select");
        select.setAttribute("aria-label", ariaLabel);
        label.append(caption, select);
        parent.append(label);
        return select;
      };
      const assignments = abilities.map(({ label }) => makeSelect(form.querySelector(".dice-ability-assignments"), label, `${label}基礎值`));
      const bonuses = Array.from({ length: 3 }, (_, i) => makeSelect(form.querySelector(".dice-ability-bonuses"), "+1", `背景屬性 ${i + 1}`));
      const populateRemaining = (selects, choices, placeholder) => {
        const selected = selects.map(select => select.value);
        selects.forEach((select, index) => {
          const available = choices.filter(choice => choice.value === selected[index] || !selected.includes(choice.value));
          select.replaceChildren(new Option(placeholder, ""), ...available.map(choice => new Option(choice.label, choice.value)));
          select.value = selected[index];
        });
      };
      const getBonuses = () => form.querySelector('input[name="ability-bonus-pattern"]:checked').value.split(",").map(Number);
      const getScores = () => {
        const increments = getBonuses();
        return Object.fromEntries(abilities.map(({ key }, index) => [key,
          rolls[Number(assignments[index].value)].total + bonuses.reduce((sum, select, i) => sum + (select.value === key ? increments[i] : 0), 0)
        ]));
      };
      const updateForm = () => {
        populateRemaining(assignments, sortedRolls.map(roll => ({ value: roll.id, label: String(roll.total) })), "選數值");
        assignments.forEach(select => { select.disabled = !rolls.length; });
        const increments = getBonuses();
        bonuses.forEach((select, index) => {
          const isActive = increments[index] > 0;
          if (!isActive) select.value = "";
          select.disabled = !isActive;
          select.parentElement.hidden = !isActive;
          select.previousElementSibling.textContent = isActive ? `+${increments[index]}` : "不加值";
        });
        populateRemaining(bonuses, abilities.map(ability => ({ value: ability.key, label: ability.label })), "選屬性");
        const activeBonuses = bonuses.filter((_, index) => increments[index] > 0);
        const complete = rolls.length === 6 && [...assignments, ...activeBonuses].every(select => select.value !== "");
        form.querySelector(".dice-ability-apply").disabled = !complete;
        const scores = complete ? getScores() : null;
        form.querySelector(".dice-ability-status").textContent = complete
          ? abilities.map(({ key, label }) => `${label} ${scores[key]}`).join(" · ")
          : `分配六個數值，並選擇${activeBonuses.length === 3 ? "三" : "兩"}個不同的背景屬性。`;
        rerollButton.hidden = rolls.length !== 6;
        // 重擲動畫期間不寫入，中途關閉時保留上一次的結果。
        if (rolls.length === 6) saveAbilityRoll({
          totals: rolls.map(roll => roll.total),
          assignments: assignments.map(select => select.value),
          pattern: form.querySelector('input[name="ability-bonus-pattern"]:checked').value,
          bonuses: bonuses.map(select => select.value)
        });
      };
      const showRolls = () => {
        sortedRolls = [...rolls].sort((a, b) => b.total - a.total);
        results.replaceChildren(...sortedRolls.map(roll => Object.assign(document.createElement("strong"), { textContent: String(roll.total) })));
      };
      const beginRoll = () => {
        if (isRolling || rolls.length) return;
        const session = abilitySession;
        isRolling = true;
        startButton.disabled = true;
        closeButton.focus({ preventScroll: true });
        startButton.setAttribute("aria-busy", "true");
        startButton.querySelector(".dice-ability-start-label").textContent = "命運轉動中…";
        if (!reduceMotion.matches) {
          const animation = new Image();
          animation.alt = "";
          animation.src = `${getDiceAsset()}?roll=${++rollSequence}`;
          startButton.querySelector(".dice-ability-art").replaceChildren(animation);
        }
        updateControls();
        rollTimer = window.setTimeout(() => {
          rollTimer = 0;
          if (abilitySession !== session || !isOpen) return;
          isRolling = false;
          rolls = Array.from({ length: 6 }, (_, index) => {
            const values = Array.from({ length: 4 }, () => ({ sides: 6, value: rollDie(6) }));
            const minimum = Math.min(...values.map(die => die.value));
            values[values.findIndex(die => die.value === minimum)].dropped = true;
            return { id: String(index), total: values.reduce((sum, die) => sum + (die.dropped ? 0 : die.value), 0), values };
          });
          // Keep the six history rows in their original order, newest batch first.
          [...rolls].reverse().forEach(({ id, total, values }) => addHistoryEntry({
            label: `屬性 ${Number(id) + 1}`, expression: "4d6 取 3 高", total, values
          }));
          showRolls();
          updateForm();
          updateControls();
          assignments[0].focus({ preventScroll: true });
        }, ABILITY_ROLL_ANIMATION_MS);
      };
      startButton.addEventListener("click", beginRoll);
      rerollButton.addEventListener("click", async () => {
        if (isRolling || rolls.length !== 6) return;
        const session = abilitySession;
        const confirmed = window.AppDialog ? await window.AppDialog.requestDecision({
          title: "重新擲骰？",
          message: "目前的六個數值會換成新擲出的結果，屬性分配要重選，背景加值保留。舊的數值仍可在擲骰紀錄查看。",
          cancelLabel: "取消",
          confirmLabel: "重新擲骰",
          trigger: rerollButton
        }) : true;
        if (!confirmed || abilitySession !== session || !isOpen || isRolling) return;
        rolls = [];
        sortedRolls = [];
        assignments.forEach(select => { select.value = ""; });
        results.replaceChildren(startButton);
        updateForm();
        beginRoll();
      });
      form.addEventListener("change", updateForm);
      form.addEventListener("submit", event => {
        event.preventDefault();
        const increments = getBonuses();
        const activeBonuses = bonuses.filter((_, index) => increments[index] > 0);
        if (rolls.length !== 6 || [...assignments, ...activeBonuses].some(select => select.value === "")) return;
        options.onApply(getScores());
        closeModal();
        window.AppDialog?.notify("已套用六項屬性，含背景加值。", { tone: "success" });
      });
      abilitySession = { form };
      currentResults = [];
      card.classList.add("is-ability-roll");
      card.querySelector(".dice-roller-controls").hidden = true;
      card.setAttribute("aria-describedby", "dice-ability-instructions");
      const saved = loadAbilityRoll(abilities.map(ability => ability.key));
      if (saved) {
        rolls = saved.totals.map((total, index) => ({ id: String(index), total }));
        showRolls();
        form.querySelector(`input[name="ability-bonus-pattern"][value="${saved.pattern}"]`).checked = true;
        // 先填滿選項才能設定值，設定後再依已選的項目收斂選項。
        updateForm();
        assignments.forEach((select, index) => { select.value = saved.assignments[index]; });
        bonuses.forEach((select, index) => { select.value = saved.bonuses[index]; });
      }
      updateForm();
      openModal(options.trigger);
      renderAbilitySession();
      return true;
    };

    const normalizeRollRequest = request => {
      const count = Number(request?.count);
      const sides = Number(request?.sides);
      const modifier = Number(request?.modifier ?? 0);
      if (!Number.isSafeInteger(count) || count < 1 || count > 100) return null;
      if (!DICE_SIDES.includes(sides)) return null;
      if (!Number.isSafeInteger(modifier) || Math.abs(modifier) > 999) return null;
      return {
        count,
        sides,
        modifier,
        includeModifier: Boolean(request?.includeModifier) || modifier !== 0,
        label: String(request?.label || "擲骰").trim() || "擲骰"
      };
    };

    const parseExpression = expression => {
      const sourceExpression = String(expression || "").trim().replace(/−/g, "-");
      const matchedExpression = sourceExpression.match(EXPRESSION_PATTERN)?.[0] || "";
      if (!matchedExpression) return null;
      const compactSource = sourceExpression.replace(/\s+/g, "").toLowerCase();
      const compactMatch = matchedExpression.replace(/\s+/g, "").toLowerCase();
      if (compactSource !== compactMatch) return null;

      const termPattern = /([+-]?)\s*(?:(\d+)\s*d\s*(100|20|12|10|8|6|4|3)(?!\d)|(\d+))/gi;
      const terms = [];
      let totalDice = 0;
      for (const match of matchedExpression.matchAll(termPattern)) {
        const sign = match[1] === "-" ? -1 : 1;
        if (match[2] && match[3]) {
          const count = Number(match[2]);
          const sides = Number(match[3]);
          if (!Number.isSafeInteger(count) || count < 1 || !EXPRESSION_SIDES.includes(sides)) return null;
          totalDice += count;
          if (totalDice > 100) return null;
          terms.push(Object.freeze({ type: "dice", sign, count, sides }));
          continue;
        }

        const value = Number(match[4]);
        if (!Number.isSafeInteger(value) || value > 999) return null;
        terms.push(Object.freeze({ type: "modifier", value: sign * value }));
      }

      if (!terms.length || terms[0].type !== "dice") return null;
      return Object.freeze({ terms: Object.freeze(terms) });
    };

    const formatSignedTerm = modifier => modifier < 0
      ? `− ${Math.abs(modifier)}`
      : `+ ${modifier}`;

    const notifyQuickRoll = equation => {
      window.AppDialog?.notify(equation, {
        tone: "info",
        variant: "dice-roll"
      });
    };

    // bonusDie 是另外加上的一顆骰（祝福術），算式寫出來源。它不列進 values，優勢取高與重擊判定只看 d20。
    const performQuickRoll = request => {
      if (!toggle.checked) return null;
      const normalized = normalizeRollRequest(request);
      if (!normalized) return null;

      const values = Array.from(
        { length: normalized.count },
        () => rollDie(normalized.sides)
      );
      // 有優勢時只記一筆，保留兩個原骰與捨棄的骰子；一般 2d20 仍然相加。
      const keepHighest = request.keepHighest === true && normalized.sides === 20 && normalized.count === 2;
      const dropped = keepHighest ? (values[0] >= values[1] ? 1 : 0) : -1;
      const bonusDie = DICE_SIDES.includes(request.bonusDie?.sides) ? request.bonusDie : null;
      const bonusRoll = bonusDie ? rollDie(bonusDie.sides) : 0;
      const diceTotal = keepHighest ? values[1 - dropped] : values.reduce((sum, value) => sum + value, 0);
      const extra = normalized.modifier + bonusRoll;
      const total = diceTotal + extra;
      const modifierExpression = normalized.includeModifier
        ? `${normalized.modifier < 0 ? "-" : "+"}${Math.abs(normalized.modifier)}`
        : "";
      const expression = `${normalized.count}d${normalized.sides}${keepHighest ? " 取高" : ""}${modifierExpression}${bonusDie ? `+1d${bonusDie.sides}` : ""}`;
      const diceEquation = keepHighest ? `${values.join("、")} 取高` : values.join(" + ");
      const calculation = (normalized.includeModifier
        ? `${diceEquation} ${formatSignedTerm(normalized.modifier)}`
        : diceEquation) + (bonusDie ? ` + ${bonusDie.label} ${bonusRoll}` : "");
      const equation = values.length > 1 || normalized.includeModifier || bonusDie
        ? `${calculation} = ${total}`
        : String(total);
      // 玩家可改用下限時保留原骰和原總值，提示及歷史另列候選結果。
      const { minimum, label } = request.optionalMinimum || {};
      const singleD20 = normalized.sides === 20 && (normalized.count === 1 || keepHighest);
      // optionalTotal 比的是總值（不屈之力），和換掉原骰的下限分開列。
      const { total: floor, label: floorLabel } = request.optionalTotal || {};
      // describeTotal 說明總值的結果（例如有沒有達到難度）。
      const note = !singleD20 ? "" : [
        request.describeTotal?.(total),
        Number.isInteger(minimum) && minimum <= 20 && diceTotal < minimum
          && `${label || ""}可將原骰視為 ${minimum}，總值 ${minimum + extra}`,
        Number.isInteger(floor) && total < floor && `可用${floorLabel || "能力"}，總值算 ${floor}`
      ].filter(Boolean).join("。");

      addHistoryEntry({
        expression,
        total,
        label: normalized.label,
        note,
        values: [...values.map((value, index) => ({ value, sides: normalized.sides, dropped: index === dropped })),
          ...(bonusDie ? [{ value: bonusRoll, sides: bonusDie.sides }] : [])]
      });
      if (request.notify !== false) notifyQuickRoll(`${normalized.label}：${equation}${note ? "。" + note : ""}`);

      const detail = Object.freeze({
        label: normalized.label,
        expression,
        values: Object.freeze([...values]),
        ...(keepHighest ? { keptValue: diceTotal } : {}),
        modifier: normalized.modifier,
        ...(bonusDie ? { bonusRoll } : {}),
        equation,
        ...(note ? { note } : {}),
        total
      });
      window.dispatchEvent?.(new CustomEvent("diceroll", { detail }));
      return detail;
    };

    // 骰式已含加骰時，options.bonusDie 只用來在算式標出最後一顆骰的來源。
    const performExpressionRoll = (parsed, options = {}) => {
      if ((!toggle.checked && options.force !== true) || !parsed?.terms?.length) return null;

      const rolledTerms = parsed.terms.map(term => {
        if (term.type === "modifier") return term;
        return Object.freeze({
          ...term,
          values: Object.freeze(Array.from({ length: term.count }, () => rollDie(term.sides)))
        });
      });
      const rawTotal = rolledTerms.reduce((sum, term) => {
        if (term.type === "modifier") return sum + term.value;
        return sum + term.sign * term.values.reduce((termSum, value) => termSum + value, 0);
      }, 0);
      const minimum = Number.isFinite(options.min) ? options.min : null;
      const fullTotal = minimum !== null ? Math.max(rawTotal, minimum) : rawTotal;
      const isRaised = fullTotal !== rawTotal;
      const doubled = options.multiplier === 2 && !options.halveOnMiss;
      const total = options.halveOnMiss ? Math.floor(Math.max(0, fullTotal) / 2) : doubled ? fullTotal * 2 : fullTotal;
      const expressionText = rolledTerms.map((term, index) => {
        const sign = index === 0 ? (term.sign < 0 ? "-" : "") : (term.sign < 0 || term.value < 0 ? "-" : "+");
        const value = term.type === "dice"
          ? `${term.count}d${term.sides}`
          : String(Math.abs(term.value));
        return `${sign}${value}`;
      }).join("");
      const equationParts = [];
      rolledTerms.forEach((term, index) => {
        if (term.type === "modifier") {
          equationParts.push(formatSignedTerm(term.value));
          return;
        }
        const source = options.bonusDie && index && index === rolledTerms.length - 1 ? options.bonusDie.label + " " : "";
        term.values.forEach(value => {
          const signedValue = term.sign < 0 ? -value : value;
          equationParts.push(equationParts.length && signedValue >= 0 ? `+ ${source}${signedValue}` : signedValue < 0 ? `− ${Math.abs(signedValue)}` : String(signedValue));
        });
      });
      const calculation = equationParts.join(" ");
      const raisedNote = isRaised ? `原 ${rawTotal}，最少 ${minimum}` : "";
      const fullEquation = isRaised
        ? `${equationParts.length > 1 ? `${calculation} = ${rawTotal}` : String(rawTotal)} → ${fullTotal}（最少 ${minimum}）`
        : equationParts.length > 1 ? `${calculation} = ${fullTotal}` : String(fullTotal);
      const equation = options.halveOnMiss ? `${fullEquation} → ${total}（未命中減半）`
        : doubled ? `${fullEquation === String(fullTotal) ? "" : fullEquation + " → "}${fullTotal} × 2 = ${total}` : fullEquation;
      const expression = doubled ? `(${expressionText}) × 2` : expressionText;
      const label = String(options.label || "擲骰").trim() || "擲骰";

      addHistoryEntry({
        expression,
        total,
        label,
        note: options.halveOnMiss ? [raisedNote, `原傷害 ${fullTotal}，未命中減半`].filter(Boolean).join("；") : raisedNote,
        values: rolledTerms.flatMap(term => term.type === "dice"
          ? term.values.map(value => ({ value, sides: term.sides }))
          : [])
      });
      if (options.notify !== false) notifyQuickRoll(`${label}：${equation}`);

      const values = rolledTerms.flatMap(term => term.type === "dice" ? term.values : []);
      const detail = Object.freeze({
        label,
        expression,
        values: Object.freeze(values),
        terms: Object.freeze(rolledTerms),
        equation,
        total,
        ...(isRaised ? { rawTotal, min: minimum } : {})
      });
      window.dispatchEvent?.(new CustomEvent("diceroll", { detail }));
      return detail;
    };

    const rollExpression = (expression, options = {}) => {
      const parsed = parseExpression(expression);
      return parsed
        ? performExpressionRoll(parsed, options)
        : null;
    };

    // 調製表可有不同項目數。先取得結果，等角色交易存妥才記錄。
    const pendingTableRolls = new WeakSet();
    const prepareTableRoll = (sides, label) => {
      if (!toggle.checked || !Number.isInteger(sides) || sides < 1 || sides > TABLE_ROLL_MAX_SIDES) return null;
      const result = Object.freeze({ expression: `1d${sides}`, total: rollDie(sides), sides, label: String(label || "擲骰") });
      pendingTableRolls.add(result);
      return result;
    };
    const recordPreparedTableRoll = result => {
      if (!pendingTableRolls.delete(result)) return false;
      addHistoryEntry({ expression: result.expression, total: result.total, label: result.label,
        values: [{ value: result.total, sides: result.sides }] });
      window.dispatchEvent?.(new CustomEvent("diceroll", { detail: result }));
      return true;
    };

    const rollExpressions = (entries, options = {}) => {
      if (!toggle.checked || !Array.isArray(entries)) return Object.freeze([]);
      const rolls = entries.flatMap(entry => {
        const result = rollExpression(entry?.expression, {
          label: entry?.label,
          min: entry?.min,
          notify: false
        });
        if (!result) return [];
        const toastLabel = String(entry?.toastLabel || result.label).trim() || result.label;
        return [{ result, toastLabel }];
      });
      if (rolls.length) {
        const message = rolls
          .map(({ result, toastLabel }) => `${toastLabel}：${result.equation}`)
          .join(options.separator || " ／ ");
        notifyQuickRoll(message);
      }
      return Object.freeze(rolls.map(({ result }) => result));
    };

    // renderFollowup 可在結果下方加入後續操作，只有單筆結果時一起更新總值。
    // append 把結果接在視窗目前的自動擲骰下方，保留先前的結果與後續操作。
    const renderAutomatedRolls = (rolls, options = {}) => {
      const previous = options.append && currentView === "automated" ? stage.querySelector(".dice-roller-automated-results") : null;
      const list = previous || document.createElement("div");
      if (previous) {
        const heading = document.createElement("h3");
        heading.textContent = String(options.title || "自動擲骰結果");
        list.appendChild(heading);
      } else {
        restoreHistoryHeader();
        currentResults = [];
        currentView = "automated";
        title.textContent = String(options.title || "自動擲骰結果");
        stage.classList.add("is-history");
        stage.tabIndex = 0;
        stage.removeAttribute("aria-busy");
        list.className = "dice-roller-automated-results";
      }
      const summary = String(options.summary || "").trim();
      if (summary) {
        const note = document.createElement("p");
        note.className = "dice-roller-automated-result__detail";
        note.textContent = summary;
        list.appendChild(note);
      }
      const ariaLines = [];
      rolls.forEach(({ entry, result }, index) => {
        const item = document.createElement("article");
        item.className = "dice-roller-automated-result";
        const heading = document.createElement("strong");
        heading.textContent = entry.label;
        const equation = document.createElement("span");
        equation.className = "dice-roller-automated-result__equation";
        equation.textContent = result.fixed
          ? `${result.total}（固定值）`
          : result.equation;
        item.append(heading, equation);
        let half = "";
        if (entry.halfOnSuccess) {
          // 同一次豁免的兩種傷害保留個別擲骰記錄，合計後才減半，避免兩個奇數各自捨去。
          const paired = entry.sharePreviousSave && index > 0 ? rolls[index - 1].result : null;
          const damage = Math.max(0, result.total) + (paired ? Math.max(0, paired.total) : 0);
          half = (paired ? `兩項合計 ${damage}，` : "") + `成功減半 ${Math.floor(damage / 2)}`;
        } else if (entry.halfOnMiss) half = `未命中減半 ${Math.floor(Math.max(0, result.total) / 2)}`;
        if (entry.detail || half) {
          const detail = document.createElement("span");
          detail.className = "dice-roller-automated-result__detail";
          detail.textContent = [entry.detail, half].filter(Boolean).join("；");
          item.appendChild(detail);
        }
        list.appendChild(item);
        ariaLines.push(`${entry.label}：${result.fixed ? `${result.total}，固定值` : result.equation}${half ? `；${half}` : ""}`);
      });

      const ariaText = ariaLines.join("；");
      if (previous) {
        stage.setAttribute("aria-label", `${stage.getAttribute("aria-label") || ""}；${ariaText}`);
        updateHistoryButton();
        list.lastElementChild.scrollIntoView({ block: "nearest" });
        return;
      }
      stage.setAttribute("aria-label", `自動擲骰結果：${summary ? `${summary}。` : ""}${ariaText}`);
      const followup = options.renderFollowup?.(rolls.map(({ result }) => result), total => {
        if (rolls.length === 1) totalOutput.textContent = formatNumber(total);
      });
      if (followup) list.append(followup);
      stage.replaceChildren(list);
      // 還有下一步要按時收起骰子鍵盤，按鈕才不會落在捲動範圍外。
      card.classList.toggle("has-followup", Boolean(followup?.querySelector("button:not([hidden])")));
      totalOutput.textContent = rolls.length === 1 ? formatNumber(rolls[0].result.total) : "—";
      updateHistoryButton();
      stage.scrollTop = 0;
    };

    const recordFixedResult = (total, label) => {
      if (!toggle.checked || !Number.isSafeInteger(total)) return null;
      const expression = String(total);
      addHistoryEntry({ expression, total, label });
      return Object.freeze({ label, expression, values: Object.freeze([]), terms: Object.freeze([]), equation: expression, total, fixed: true });
    };

    const rollExpressionsInModal = (entries, options = {}) => {
      if (!toggle.checked) return Object.freeze({ ok: false, reason: "disabled", results: Object.freeze([]) });
      if (!Array.isArray(entries) || !entries.length) {
        return Object.freeze({ ok: false, reason: "empty", results: Object.freeze([]) });
      }

      const normalizedEntries = entries.map((entry, index) => {
        const expression = String(entry?.expression || "").trim();
        const fixed = Number(entry?.fixed);
        const hasFixed = entry?.fixed !== null && entry?.fixed !== undefined && Number.isFinite(fixed);
        if (!expression && !hasFixed) return null;
        if (expression && !parseExpression(expression)) return null;
        return Object.freeze({
          expression,
          fixed: hasFixed ? fixed : null,
          min: entry?.min !== null && entry?.min !== undefined && Number.isFinite(Number(entry.min)) ? Number(entry.min) : null,
          label: String(entry?.label || `結果 ${index + 1}`).trim() || `結果 ${index + 1}`,
          detail: String(entry?.detail || "").trim(),
          halfOnSuccess: entry?.onSuccess === "half",
          halfOnMiss: entry?.onMiss === "half",
          multiplier: entry?.multiplier,
          sharePreviousSave: entry?.sharePreviousSave === true,
          halveOnMiss: entry?.halveOnMiss === true,
          advantage: entry?.advantage === true,
          bonusDie: entry?.bonusDie || null
        });
      });
      const invalidIndex = normalizedEntries.findIndex(entry => !entry);
      if (invalidIndex >= 0) {
        return Object.freeze({
          ok: false,
          reason: "invalid-expression",
          invalidIndex,
          results: Object.freeze([])
        });
      }

      const rolls = normalizedEntries.map(entry => {
        const [die, ...modifiers] = entry.advantage ? parseExpression(entry.expression).terms : [];
        // 有優勢時改擲兩顆 d20，骰式最後的加骰仍只擲一顆。
        if (entry.bonusDie && modifiers.length && modifiers[modifiers.length - 1].type === "dice") modifiers.pop();
        if (die?.sides === 20 && die.count === 1 && modifiers.every(term => term.type === "modifier")) {
          const result = performQuickRoll({ count: 2, sides: 20, keepHighest: true, includeModifier: true, notify: false, bonusDie: entry.bonusDie,
            modifier: modifiers.reduce((sum, term) => sum + term.value, 0), label: entry.label });
          return result ? { entry, result } : null;
        }
        if (entry.expression) {
          const result = performExpressionRoll(parseExpression(entry.expression), {
            label: entry.label,
            min: entry.min,
            halveOnMiss: entry.halveOnMiss,
            multiplier: entry.multiplier,
            bonusDie: entry.bonusDie,
            notify: false
          });
          return result ? { entry, result } : null;
        }
        const result = recordFixedResult(entry.fixed, entry.label);
        if (!result) return null;
        return { entry, result };
      });
      if (rolls.some(rollEntry => !rollEntry)) {
        return Object.freeze({ ok: false, reason: "roll-failed", results: Object.freeze([]) });
      }

      resetAbilitySession();
      // 重新開啟的視窗仍留著上次的內容，只有原本就開著才接續。
      const append = Boolean(options.append) && isOpen;
      openModal(options.trigger);
      renderAutomatedRolls(rolls, { ...options, append });
      const results = Object.freeze(rolls.map(({ result }) => result));
      window.dispatchEvent?.(new CustomEvent("diceautomatedroll", {
        detail: Object.freeze({ title: String(options.title || ""), results })
      }));
      return Object.freeze({ ok: true, reason: "", results });
    };

    const cancelRoll = () => {
      window.clearTimeout(rollTimer);
      rollTimer = 0;
      isRolling = false;
      updateControls();
    };

    const clearAll = () => {
      cancelRoll();
      DICE_SIDES.forEach(sides => counts.set(sides, 0));
      updateControls();
      renderEmptyStage();
    };

    const clearHistory = () => {
      if (!historyEntries.length) return;
      historyEntries.length = 0;
      saveHistory();
      if (currentView === "history" || currentView === "detail") renderHistory();
      else updateHistoryButton();
    };

    const clearDie = sides => {
      counts.set(sides, 0);
      updateControls();
    };

    // 擲骰中的畫面：骰子滾動動畫（減少動態效果時改成文字）。
    const renderRollingStage = () => {
      isRolling = true;
      currentView = "results";
      stage.classList.remove("is-history");
      stage.tabIndex = -1;
      updateControls();
      stage.setAttribute("aria-busy", "true");
      stage.setAttribute("aria-label", "擲骰中");
      totalOutput.textContent = "—";

      if (reduceMotion.matches) {
        const message = document.createElement("span");
        message.className = "dice-roller-empty";
        message.textContent = "擲骰中…";
        stage.replaceChildren(message);
      } else {
        const animation = document.createElement("img");
        animation.className = "dice-roller-animation";
        animation.src = `${getDiceAsset()}?roll=${++rollSequence}`;
        animation.alt = "";
        animation.setAttribute("aria-hidden", "true");
        stage.replaceChildren(animation);
      }
    };

    const roll = (note = "") => {
      if (isRolling || getTotalDice() === 0) return;

      const rollCounts = new Map(DICE_SIDES.map(sides => [sides, counts.get(sides) || 0]));
      const results = DICE_SIDES.flatMap(sides => Array.from(
        { length: rollCounts.get(sides) || 0 },
        () => ({ sides, value: rollDie(sides) })
      ));

      renderRollingStage();

      rollTimer = window.setTimeout(() => {
        rollTimer = 0;
        isRolling = false;
        updateControls();
        recordRoll(rollCounts, results, note);
        renderResults(results);
      }, reduceMotion.matches ? REDUCED_MOTION_ROLL_MS : ROLL_ANIMATION_MS);
    };

    const requestRollNote = async () => {
      if (isRolling || getTotalDice() === 0 || typeof window.AppDialog?.showContent !== "function") return;
      let noteInput = null;
      const note = await window.AppDialog.showContent({
        title: "擲骰備註",
        message: "輸入這次擲骰的文字備註，儲存後會顯示在擲骰紀錄中。",
        trigger: rollButton,
        cancelLabel: "取消",
        confirmLabel: "擲骰",
        initialFocus: "content",
        dismissOnBackdrop: false,
        renderContent(body) {
          const label = document.createElement("label");
          label.className = "app-dialog__roll-note-field";
          label.textContent = "文字備註（選填）";
          noteInput = document.createElement("textarea");
          noteInput.className = "app-dialog__roll-note-input";
          noteInput.rows = 3;
          noteInput.maxLength = 120;
          noteInput.placeholder = "例如：調查密門";
          noteInput.dataset.stateTransient = "true";
          label.appendChild(noteInput);
          body.appendChild(label);
        },
        resolveConfirm() {
          return noteInput?.value.trim() || "";
        }
      });
      if (typeof note === "string") roll(note);
    };

    const restoreBackground = () => {
      backgroundInertStates.forEach((wasInert, element) => { element.inert = wasInert; });
      backgroundInertStates = new Map();
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.paddingRight = previousBodyPaddingRight;
      document.body.classList.remove("dice-roller-open");
    };

    const setBackgroundInert = () => {
      backgroundInertStates = new Map();
      Array.from(document.body.children).forEach(element => {
        if (element === modal || element.id === "app-toast" || element.id === "scroll-buttons" || ["SCRIPT", "STYLE"].includes(element.tagName)) return;
        backgroundInertStates.set(element, element.inert);
        element.inert = true;
      });

      previousBodyOverflow = document.body.style.overflow;
      previousBodyPaddingRight = document.body.style.paddingRight;
      const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      if (scrollbarWidth) document.body.style.paddingRight = `${scrollbarWidth}px`;
      document.body.style.overflow = "hidden";
      document.body.classList.add("dice-roller-open");
    };

    const openModal = trigger => {
      if (isOpen) return;
      window.clearTimeout(closeTimer);
      isOpen = true;
      opener = trigger instanceof HTMLElement
        ? trigger
        : document.activeElement instanceof HTMLElement ? document.activeElement : fab;
      modal.hidden = false;
      modal.inert = false;
      modal.setAttribute("aria-hidden", "false");
      fab.setAttribute("aria-expanded", "true");
      setBackgroundInert();
      window.dispatchEvent(new CustomEvent("dicerollermodalchange", { detail: Object.freeze({ open: true }) }));
      window.requestAnimationFrame(() => {
        modal.classList.add("is-open");
        closeButton.focus({ preventScroll: true });
        layoutResults();
      });
    };

    const closeModal = () => {
      if (!isOpen) return;
      if (abilitySession && isRolling) cancelRoll();
      isOpen = false;
      card.classList.remove("has-followup");
      modal.classList.remove("is-open");
      modal.setAttribute("aria-hidden", "true");
      fab.setAttribute("aria-expanded", "false");
      restoreBackground();

      if (opener?.isConnected && !opener.closest("[inert]")) opener.focus({ preventScroll: true });
      opener = null;
      window.dispatchEvent(new CustomEvent("dicerollermodalchange", { detail: Object.freeze({ open: false }) }));

      closeTimer = window.setTimeout(() => {
        modal.inert = true;
        modal.hidden = true;
      }, reduceMotion.matches ? 100 : 180);
    };

    // Glows once so a newly shown dice button is easy to spot.
    const announceFab = () => {
      fab.classList.remove("dice-roller-fab--announce");
      void fab.offsetWidth;
      fab.classList.add("dice-roller-fab--announce");
    };
    fab.addEventListener("animationend", event => {
      if (event.animationName.startsWith("dice-roller-fab-announce")) fab.classList.remove("dice-roller-fab--announce");
    });

    const setEnabled = (enabled, { persist = true, announce } = {}) => {
      const nextEnabled = Boolean(enabled);
      const wasShown = !fab.classList.contains("is-hidden");
      toggle.checked = nextEnabled;
      fab.classList.toggle("is-hidden", !nextEnabled);
      if (!nextEnabled) fab.classList.remove("dice-roller-fab--announce");
      else if (announce ?? (persist && !wasShown)) announceFab();
      if (!nextEnabled) closeModal();
      if (persist) window.dndStorage?.setItem(STORAGE_KEY, String(nextEnabled));
      window.dispatchEvent?.(new CustomEvent("dicerollmodechange", {
        detail: Object.freeze({ enabled: nextEnabled })
      }));
    };

    // Read whole candidate tokens before validating: unsupported dice such as
    // 1d200 / 1d2 must never become a clickable prefix of a different roll.
    // 不用 lookbehind：iOS 16.4 以前的 Safari 解析不了，整個檔案會載入失敗。
    // 前一個字元改由群組 1 吃掉，骰式本身在群組 2。
    const findExpressions = text => Array.from(String(text || "").matchAll(
      /(^|[^A-Za-z0-9_.])(\d+[ \t]*d[ \t]*\d+(?:[ \t]*[+−-][ \t]*(?:\d+[ \t]*d[ \t]*\d+|\d+))*)(?![A-Za-z0-9_.])/gi
    )).filter(match => parseExpression(match[2])).map(match => ({
      index: match.index + match[1].length, text: match[2], expression: match[2].replace(/\s+/g, "").toLowerCase().replace(/−/g, "-")
    }));

    window.DiceRoller = Object.freeze({
      isEnabled: () => toggle.checked,
      close: () => closeModal(),
      setEnabled: (enabled, { announce } = {}) => setEnabled(enabled, { announce }),
      canRollExpression: expression => Boolean(parseExpression(expression)),
      findExpressions,
      roll: performQuickRoll,
      rollExpression,
      prepareTableRoll,
      recordPreparedTableRoll,
      rollExpressions,
      rollExpressionsInModal,
      recordFixedResult,
      rollAbilities
    });

    dieButtons.forEach(button => {
      const sides = Number.parseInt(button.dataset.die || "0", 10);
      let holdTimer = 0;
      let suppressClick = false;

      const cancelHold = () => {
        window.clearTimeout(holdTimer);
        holdTimer = 0;
        button.classList.remove("is-holding");
      };

      button.addEventListener("click", () => {
        if (suppressClick) {
          suppressClick = false;
          return;
        }
        counts.set(sides, (counts.get(sides) || 0) + 1);
        updateControls();
      });

      button.addEventListener("pointerdown", event => {
        if (event.button !== 0 || button.disabled) return;
        suppressClick = false;
        button.classList.add("is-holding");
        holdTimer = window.setTimeout(() => {
          holdTimer = 0;
          suppressClick = true;
          button.classList.remove("is-holding");
          clearDie(sides);
          window.navigator.vibrate?.(30);
        }, LONG_PRESS_MS);
      });
      ["pointerup", "pointerleave", "pointercancel"].forEach(eventName => button.addEventListener(eventName, cancelHold));
      button.addEventListener("contextmenu", event => event.preventDefault());
      button.addEventListener("keydown", event => {
        if (event.key !== "Delete" && event.key !== "Backspace") return;
        event.preventDefault();
        clearDie(sides);
      });
    });

    toggle.addEventListener("change", () => setEnabled(toggle.checked));
    fab.addEventListener("click", () => {
      if (abilitySession) {
        resetAbilitySession();
        renderEmptyStage();
      }
      openModal(fab);
    });
    closeButton.addEventListener("click", closeModal);
    historyButton.addEventListener("click", () => renderHistory());
    totalButton.addEventListener("click", showCurrentResult);
    let rollNoteTimer = 0;
    let suppressRollClick = false;
    const cancelRollNoteHold = () => {
      window.clearTimeout(rollNoteTimer);
      rollNoteTimer = 0;
      rollButton.classList.remove("is-holding");
    };
    rollButton.addEventListener("click", event => {
      // Keep suppressing the held pointer's click even if its dialog was cancelled.
      // Keyboard activation has detail 0 and must not consume that suppression.
      if (suppressRollClick && event.detail > 0) {
        suppressRollClick = false;
        return;
      }
      roll();
    });
    rollButton.addEventListener("keydown", event => {
      if (event.key !== "Enter" || !event.shiftKey) return;
      event.preventDefault();
      if (event.repeat) return;
      cancelRollNoteHold();
      void requestRollNote();
    });
    rollButton.addEventListener("pointerdown", event => {
      if (event.button !== 0 || rollButton.disabled) return;
      suppressRollClick = false;
      rollButton.classList.add("is-holding");
      rollNoteTimer = window.setTimeout(() => {
        rollNoteTimer = 0;
        suppressRollClick = true;
        rollButton.classList.remove("is-holding");
        window.navigator.vibrate?.(30);
        void requestRollNote();
      }, LONG_PRESS_MS);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(eventName => rollButton.addEventListener(eventName, cancelRollNoteHold));
    rollButton.addEventListener("contextmenu", event => event.preventDefault());
    let clearHistoryTimer = 0;
    let suppressClearClick = false;
    const cancelClearHistoryHold = () => {
      window.clearTimeout(clearHistoryTimer);
      clearHistoryTimer = 0;
      clearButton.classList.remove("is-holding");
    };
    clearButton.addEventListener("click", () => {
      if (suppressClearClick) {
        suppressClearClick = false;
        return;
      }
      clearAll();
    });
    clearButton.addEventListener("pointerdown", event => {
      if (event.button !== 0 || clearButton.disabled) return;
      suppressClearClick = false;
      clearButton.classList.add("is-holding");
      clearHistoryTimer = window.setTimeout(() => {
        clearHistoryTimer = 0;
        suppressClearClick = true;
        clearButton.classList.remove("is-holding");
        clearHistory();
        window.navigator.vibrate?.(30);
      }, LONG_PRESS_MS);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(eventName => clearButton.addEventListener(eventName, cancelClearHistoryHold));
    clearButton.addEventListener("contextmenu", event => event.preventDefault());
    modal.addEventListener("click", event => {
      if (event.target === modal) closeModal();
    });
    modal.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      if (!focusable.length) {
        event.preventDefault();
        card.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    if (window.ResizeObserver) new ResizeObserver(layoutResults).observe(stage);
    else window.addEventListener("resize", layoutResults, { passive: true });
    setEnabled(window.dndStorage?.getItem(STORAGE_KEY) === "true", { persist: false });
    updateControls();
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup, { once: true });
  else setup();
})();
