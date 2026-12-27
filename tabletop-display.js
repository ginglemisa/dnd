// 每個決策有自己的資訊與主鍵。既有控制項可直接傳入，簡單入口只需提供標籤及處理函式。
let tabletopActionStatusId = 0;
function createTabletopActionArea({ primary, status, secondary = [], end = false }) {
  const area = document.createElement("div");
  area.className = "tabletop-action-resource-control";

  function row(control, details, main) {
    const line = document.createElement("div");
    line.className = main ? "tabletop-action-main" : "tabletop-action-alternative";
    const button = control instanceof HTMLButtonElement ? control : document.createElement("button");
    if (button !== control) {
      button.textContent = control.label;
      button.disabled = Boolean(control.disabled);
      if (control.ariaLabel) button.setAttribute("aria-label", control.ariaLabel);
      if (control.run) button.addEventListener("click", () => control.run(button));
    }
    button.type = "button";
    button.classList.remove("tabletop-primary-button");
    button.classList.add("tabletop-compact-button", main ? "tabletop-action-resource-use" : "tabletop-action-secondary-use");
    if (main && end) button.classList.add("tabletop-action-end");
    const parts = (Array.isArray(details) ? details : [details]).filter(Boolean);
    if (parts.length) {
      const info = document.createElement("div");
      info.className = main ? "tabletop-action-resource-status" : "tabletop-action-secondary-status";
      info.id = "tabletop-action-status-" + ++tabletopActionStatusId;
      parts.forEach((part, index) => {
        if (index) info.append(" · ");
        info.append(part);
      });
      button.setAttribute("aria-describedby", [button.getAttribute("aria-describedby"), info.id].filter(Boolean).join(" "));
      line.append(info);
    }
    if (!main && secondary.length > 1) line.prepend(button);
    else line.append(button);
    return line;
  }

  if (secondary.length) {
    const group = document.createElement("div");
    group.className = "tabletop-action-secondary";
    for (const item of secondary) group.append(row(item.button, item.status, false));
    area.append(group);
  }
  // 結束按鈕已在狀態卡右上角時，下方只有次操作。
  if (primary) area.append(row(primary, status, true));
  return area;
}

// 狀態、增益與專注卡共用的外觀，職業、子職、自創內容與法術都用這個，不另寫版面。
// tone：benefit 是對玩家有利的效果，focus 是專注，warning 是負面效果或資料缺漏，不填是還沒啟動的能力。
// end 是結束按鈕，縮在右上角。start 是啟動等一般按鈕。其餘內容由呼叫端接在 card 後面。
function createTabletopEffectCard(card, { tone = "", heading, tag = tone === "benefit" ? "生效中" : "", start, end, endNote }) {
  card.classList.add("tabletop-effect-card");
  if (tone) card.classList.add("tabletop-effect-card--" + tone);
  const add = (parent, name, ...content) => {
    const node = document.createElement("div");
    node.className = "tabletop-effect-card__" + name;
    node.append(...content);
    parent.append(node);
    return node;
  };
  const head = add(card, "head");
  const title = add(head, "heading", ...heading.filter(Boolean));
  if (tag) {
    const label = document.createElement("span");
    label.className = "tabletop-effect-card__tag";
    label.textContent = tag;
    const first = title.querySelector("h3, strong, button");
    (first || title.lastChild).after(label);
  }
  if (start) head.append(start);
  if (end) {
    end.className = "tabletop-effect-card__end";
    head.append(end);
    if (endNote) add(card, "end-note", endNote);
  }
  return card;
}

function createTabletopHintHeading(title, items, list, stateKey, initiallyExpanded, onToggle) {
  const heading = document.createElement("h3");
  heading.className = "tabletop-hint-group__heading";
  // 組名不換行、不被摘要擠壓（窄螢幕收合時摘要用省略號）。
  const name = document.createElement("span");
  name.className = "tabletop-hint-group__name";
  name.textContent = title;
  const count = document.createElement("span");
  count.className = "tabletop-hint-group__count";
  count.textContent = String(items.length);
  if (!stateKey) {
    const label = document.createElement("span");
    label.className = "tabletop-hint-group__static";
    label.append(name, count);
    heading.appendChild(label);
  } else {
    // 同一能力可能分成幾筆提示，摘要只列一次名稱。
    const labels = [...new Set(items.map(entry => entry.label))];
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "spell-overview-toggle tabletop-hint-group__toggle";
    toggle.dataset.hintGroupToggle = stateKey;
    toggle.setAttribute("aria-controls", list.id);
    const arrow = document.createElement("span");
    arrow.className = "spell-overview-arrow";
    arrow.setAttribute("aria-hidden", "true");
    // 收合時標題接各行標題的摘要（放不下用省略號）。
    const preview = document.createElement("span");
    preview.className = "tabletop-hint-group__preview";
    preview.textContent = labels.join("・");
    toggle.append(arrow, name, count, preview);
    const applyExpanded = expanded => {
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.setAttribute("aria-label", expanded ? `${title}，${items.length} 項` : `${title}，${items.length} 項：${labels.join("、")}`);
      list.hidden = !expanded;
    };
    applyExpanded(initiallyExpanded);
    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") !== "true";
      applyExpanded(expanded);
      onToggle?.(expanded);
    });
    heading.appendChild(toggle);
  }
  return heading;
}

// 行動與法術頁保留警告，只有多筆一般提醒才收合。重繪沿用頁內的展開狀態。
function renderTabletopRuleHints(section, output, entries, title, createItem) {
  if (!section || !output) return;
  const alerts = [];
  const hints = [];
  for (const entry of entries) {
    (entry.negative || entry.warning || entry.choiceTarget ? alerts : hints).push(entry);
  }
  const previous = output.querySelector("[data-hint-group-toggle]");
  const restoreFocus = previous === document.activeElement;
  const children = alerts.map(createItem);
  if (hints.length > 1) {
    const list = document.createElement("div");
    list.className = "tabletop-defense-summary__list";
    list.id = output.id + "-details";
    list.append(...hints.map(createItem));
    const expanded = previous?.getAttribute("aria-expanded") === "true";
    children.push(createTabletopHintHeading(title, hints, list, output.id, expanded), list);
  } else if (hints.length) children.push(createItem(hints[0]));
  section.hidden = !children.length;
  output.replaceChildren(...children);
  if (restoreFocus) output.querySelector("[data-hint-group-toggle]")?.focus({ preventScroll: true });
}

// 快取畫面節點，繪製摘要、能力、提示、生命值及狀態。操作與存檔仍交由跑團入口處理。
const createTabletopDisplay = (globalScope, session, {
  ABILITY_KEYS, HEROIC_SACRIFICE_LABEL, getExhaustionEffects, elements, getTrackableStatusData, getEffectiveConditionKeys,
  getDroppedHandLabels, getEffectSources, mageArmorRule, barkskinRule, longstriderRule, getMageArmorEffect,
  PERSISTENT_SPELL_EFFECTS, renderDyingRescueActions, getAbilityEffect, PHYSICAL_ABILITIES, getMagicEffects,
  getShapeForm, getMagicMovementText, appendMovementLine, getDruidSpeedText, getDruidFormMarks,
  getDruidFormName, getShapeArmorClassBreakdown, getStateStatKeys, getStateStatLabels, getDruidEffectiveValue, readAbilityModifier, readCurrentHp,
  readMaximumHp, getReadOnlySourceValue, parseRollModifier, getTabletopSaveValue, getSkillTraining, getDefenseEntries, getDefenseFeatures,
  getOverviewRuleEntries, getSpellRuleEntries, getConditionRuleEntries, pickUpDroppedHands,
  dismissDroppedHands, getDeathSaveModifiers, resolveDeathSaveRoll
}) => {
  const ONBOARDING_SKILL_PREVIEW = {
    abilities: { str: 18, dex: 16, int: 12, wis: 14, cha: 8 },
    proficient: new Set(["運動", "奧祕", "自然", "威嚇"]),
    proficiencyBonus: 2
  };

  // 暫時改變的數值（荒野形態、樹膚術、大步奔行、法師護甲）：綠字，來源寫在數值下面的一行說明（renderStatEffectNote；5e 使用者決定，
  // 取代以前接在數字後面的「(狼)」「(樹膚)」）。有來源時這一格的報讀說明指到那一行（aria-describedby）。
  function renderEffectStat(element, text, sources = []) {
    const value = document.createElement("span");
    value.className = "tabletop-stat--spell-effect";
    value.textContent = text;
    element.replaceChildren(value);
    if (sources.length) element.setAttribute("aria-describedby", "tabletop-stat-effect-note");
    else element.removeAttribute("aria-describedby");
  }

  function renderShapeAcComparison(element, breakdown, ac) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tabletop-ac-comparison";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-label", `AC ${ac}，查看荒野形態 AC 比較`);
    button.setAttribute("aria-describedby", "tabletop-stat-effect-note");
    button.append(...element.childNodes);
    element.replaceChildren(button);
    button.addEventListener("click", () => {
      const bonus = breakdown.sharedBonuses.reduce((sum, row) => sum + row.value, 0);
      const notes = [];
      const bonuses = breakdown.sharedBonuses.map(row => `${row.label} ${globalScope.formatSignedValue(row.value)}`);
      if (bonuses.length) notes.push(`各項結果都已計入${bonuses.join("、")}。`);
      if (ac > breakdown.total) notes.push(`${barkskinRule.name}使 AC 至少為 ${ac}。`);
      const rows = breakdown.comparison.map(item => {
        const detail = item.rows.slice(1).map(row => {
          const name = row.label.replace("調整值", "");
          const source = ["力量", "敏捷", "體質"].includes(name) ? "野獸" : "角色";
          return `${source}${name} ${globalScope.formatSignedValue(row.value)}`;
        });
        return { label: item.label, detail: detail.length ? [`基礎 ${item.rows[0].value}`, ...detail].join("、") : item.rows[0].label,
          value: item.value + bonus };
      });
      globalScope.AppDialog.showMessage({
        title: "荒野形態 AC 比較", variant: "calculation", trigger: button,
        renderContent(body) {
          body.insertAdjacentHTML("beforeend", globalScope.renderCalculationDialogHtml({ rows, total: { label: "採用 AC", value: ac }, notes }));
        }
      });
    });
  }

  // 速度格：兩種以上的速度一種一行（整行不斷開、置中；三種以上字小一點），只有一種時照舊一行。
  function splitSpeedLines(element) {
    const value = element.querySelector(".tabletop-stat--spell-effect") || element;
    const lines = value.textContent.split("、").map(line => line.trim()).filter(Boolean);
    element.classList.toggle("tabletop-speed--lines", lines.length > 1);
    element.classList.toggle("tabletop-speed--many", lines.length > 2);
    if (lines.length < 2) return;
    value.replaceChildren(...lines.map(text => {
      const line = document.createElement("span");
      line.className = "tabletop-speed-line";
      // 「飛行 60 呎（懸停）」：括號換到下一行小字，速度那一行照樣不斷開。
      const hover = text.match(/^(.*?)(（[^）]+）)$/u);
      line.textContent = hover ? hover[1] : text;
      if (hover) {
        const note = document.createElement("span");
        note.className = "tabletop-speed-line__note";
        note.textContent = hover[2];
        line.append(note);
      }
      return line;
    }));
  }

  // 總覽關鍵數值下面一行：「綠字＝巨海馬的數值（力量、敏捷、體質、AC、速度）；樹膚術（AC 至少 17）」；沒有暫時改變時不顯示。
  function renderStatEffectNote(stateNotes = []) {
    const note = elements.statEffectNote;
    if (!note) return;
    const beast = getShapeForm();
    const parts = [
      ...(beast ? [`${getDruidFormName(beast.key)}的數值（力量、敏捷、體質、AC、速度）`] : []),
      ...PERSISTENT_SPELL_EFFECTS.filter(effect => effect.note && session.combatState[effect.stateKey])
        .map(effect => `${effect.name}（${effect.note}）`),
      ...stateNotes
    ];
    note.hidden = parts.length === 0;
    if (!parts.length) { note.replaceChildren(); return; }
    const strong = document.createElement("strong");
    strong.textContent = "綠字";
    note.replaceChildren(strong, document.createTextNode(`＝${parts.join("；")}`));
  }

  function getSelectedLabel(
    id,
    fallback
  ) {
    const select =
      document.getElementById(id);

    if (
      !(select instanceof HTMLSelectElement)
      || !select.value
    ) {
      return fallback;
    }

    return (
      select.selectedOptions[0]
        ?.textContent
        ?.trim()
      || fallback
    );
  }

  function getDisplayValue(
    id,
    suffix = ""
  ) {
    const input =
      document.getElementById(id);

    const value =
      input && "value" in input
        ? String(input.value).trim()
        : "";

    return value
      ? `${value}${suffix}`
      : "—";
  }

  function createQuickRollButton(text, label, request, className = "tabletop-inline-roll", onRoll = null, missing = "尚未設定加值") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = text;
    const reason = !request ? missing : !globalScope.DiceRoller?.isEnabled?.() && !request.manual && !request.manualSkill ? "請先開啟擲骰系統" : "";
    button.disabled = Boolean(reason);
    button.setAttribute("aria-label", reason ? `${label}；${reason}` : `擲${label}`);
    const choose = typeof request === "function";
    if (choose) button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", async () => {
      // 連續擲骰時先收起上一次的骰點訊息，避免蓋住窄螢幕的視窗按鈕。
      if (choose) globalScope.AppDialog?.dismissToasts?.({ variant: "dice-roll" });
      if (request?.manual && !globalScope.DiceRoller?.isEnabled?.()) {
        const result = await request.manual(button);
        if (result && typeof onRoll === "function") onRoll(result);
        return;
      }
      const roll = choose ? await request(button) : request;
      if (!roll || (choose && !button.isConnected)) return;
      const { rollLabel, ...values } = roll;
      const optionalMinimum = roll.checkTarget && globalScope.TabletopMode?.getCheckDieMinimum?.(roll.checkTarget, roll);
      const optionalTotal = roll.checkTarget && globalScope.TabletopMode?.getCheckTotalMinimum?.(roll.checkTarget);
      // 體質豁免的 checkTarget 是 concentration。屬性與技能檢定不加祝福術。
      const save = /^(?:save:|concentration$)/u.test(roll.checkTarget || "");
      const bonusDie = save ? globalScope.TabletopMode?.getBlessing?.() : null;
      const testRoll = { ...values, label: rollLabel || label, optionalMinimum, optionalTotal, bonusDie,
        d20Kind: save ? "self-save" : roll.checkTarget ? "check" : roll.d20Kind };
      const result = session.onboardingSkillPreview || session.onboardingKeyStatPreview
        ? globalScope.DiceRoller?.roll?.(testRoll)
        : testRoll.skill && testRoll.proficient && globalScope.TabletopKnack?.available()
          ? await globalScope.TabletopKnack.quick(testRoll, button) : await globalScope.TabletopResolution.rollD20(testRoll, button);
      if (result && typeof onRoll === "function") onRoll(result);
      if (result) await roll.onResult?.(result, button);
    });
    return button;
  }

  // 標著「優勢」的擲骰先問顆數。目標或環境造成的劣勢網站無從得知，由玩家改擲 1 顆。
  function chooseRollCount(label, mark, context) {
    if (mark?.mode !== "advantage" || !globalScope.TabletopSpells?.chooseAdvantage) return null;
    return (trigger, manual = false) => globalScope.TabletopSpells.chooseAdvantage(label, "", globalScope.TabletopMode.captureCombatCheck(),
      { manual, context: { ...context, advantages: mark.sources } })(trigger);
  }

  // 角色卡沒有記這次豁免的原因。兼職角色也只需確認一次是否符合任一優勢來源。
  function chooseSaveRoll(label, mark, features, ability) {
    const context = { d20Kind: "self-save", d20Target: "save:" + ability, ability };
    const offer = !session.onboardingSkillPreview && globalScope.TabletopRanger?.getSaveTrigger?.(features);
    if (offer) {
      // 豁免原因還會觸發後續結算時先確認。一般豁免只檢查其餘來源。
      const ordinary = chooseSaveRoll(label, mark, features.filter(item => item.id !== offer.id), ability);
      return trigger => offer.choose(trigger, label, context, ordinary);
    }
    const choose = globalScope.TabletopPaladin?.getSaveChoice(label, mark, context) || chooseRollCount(label, mark, context);
    if (choose || session.onboardingSkillPreview) return choose;
    const mode = globalScope.TabletopMode;
    const resistance = mode?.getSpellResistance?.();
    if (!resistance && !features.length) return null;
    const spells = globalScope.TabletopSpells;
    const conditions = mode.getConditionNames(features.flatMap(item => item.saveAdvantageAgainst));
    const reasons = [
      resistance && `${resistance.name}：這次豁免是對抗法術嗎？`,
      conditions.length && `${features.map(item => item.name).join("、")}：這次豁免是為了避免或結束${conditions.join("或")}嗎？`
    ].filter(Boolean);
    if (!reasons.length) return null;
    const current = mode.captureCombatCheck();
    return spells.chooseAdvantage(label, reasons.join("\n"),
      () => current() && (!resistance || mode.getSpellResistance()) && features.every(item => mode.hasCurrentClassFeature(item.id)),
      { hint: spells.QUESTION_HINT, context });
  }

  function createReadOnlyValue(label, value, className, role = "", rollLabel = "", checkTarget = "", choose = null, proficient = false, mark = null, skill = "") {
    const item = document.createElement("span");
    item.className = className;
    if (role) item.setAttribute("role", role);

    const name = document.createElement("span");
    name.className = `${className}__label`;
    name.textContent = label;

    const number = document.createElement("strong");
    number.className = `${className}__value`;
    number.textContent = value;

    const modifier = parseRollModifier(value);
    if (rollLabel) {
      const d20Target = skill || (checkTarget === "concentration" ? "save:con"
        : checkTarget.startsWith("save:") ? checkTarget : "check:" + checkTarget);
      const roll = { count: 1, sides: 20, modifier, checkTarget, d20Target, skill, proficient, includeModifier: true, disadvantage: mark?.mode === "disadvantage" };
      // 手擲熟練技能也要先選檢定屬性和優劣勢，再把選定的加值交給手擲視窗。
      const manualSkill = Boolean(skill && proficient && !session.onboardingSkillPreview && !globalScope.DiceRoller?.isEnabled?.() && globalScope.TabletopKnack?.available());
      const request = modifier === null ? null : !choose ? roll : async trigger => {
        const choice = await choose(trigger, manualSkill);
        return choice && { ...roll, ...choice };
      };
      if (request && manualSkill) request.manualSkill = true;
      const button = createQuickRollButton("", rollLabel, request, "tabletop-inline-roll", checkTarget === "concentration" || checkTarget.startsWith("save:") ? result => {
        // 只在本次畫面的重擲按鈕保留剛擲出的豁免。取消、換角色或重新繪製後不沿用舊骰面。
        for (const button of document.querySelectorAll(":is(#tabletop-state-skills, #tabletop-defense-summary) button[data-save-ability]")) {
          button.dataset.saveAbility = d20Target.slice(5);
          button.lastSaveRoll = result;
        }
      } : null);
      button.append(name, number);
      item.appendChild(button);
    } else {
      item.append(name, number);
    }
    return item;
  }

  function getAbilityLabel(ability) {
    return document.querySelector(
      `label[for="prof-${ability}"] .save-full`
    )?.textContent?.trim() || ability.toUpperCase();
  }

  function createDefenseSummaryItem(entry) {
    const item = document.createElement(entry.choiceTarget ? "button" : entry.action ? "div" : "p");
    item.className = "tabletop-defense-summary__item";
    if (entry.warning) {
      item.classList.add("tabletop-class-choice-alert");
      if (!entry.choiceTarget) item.setAttribute("role", "status");
    }
    if (entry.choiceTarget) {
      item.type = "button";
      item.setAttribute("aria-label", `${entry.detail}，前往補填`);
      item.addEventListener("click", () => {
        Promise.resolve(globalScope.onboardingTour?.jumpToTarget?.(entry.choiceTarget)).catch(error => {
          console.warn("無法前往職業選項：", error);
        });
      });
    }
    const copy = entry.negative || entry.choiceTarget ? document.createElement("span") : item;
    if (entry.negative) {
      copy.className = "tabletop-condition-warning";
      item.dataset.conditionHint = entry.conditionKey;
    }
    if (copy !== item) {
      item.appendChild(copy);
    }

    // 只有標籤粗體；數值與說明以逗號相接，避免「標籤：數值：說明」連續冒號。
    const title = document.createElement("strong");
    title.textContent = entry.value || entry.detail ? `${entry.label}：` : entry.label;
    copy.appendChild(title);

    const text = [entry.value, entry.detail].filter(Boolean).join("，");
    if (text) {
      if (globalScope.RuleReferences && !entry.choiceTarget) globalScope.RuleReferences.appendText(copy, text);
      else copy.appendChild(document.createTextNode(text));
    }
    // 來源（「矮人（種族）、元素專精（專長）」）：行尾小字。
    if (entry.source) {
      const source = document.createElement("span");
      source.className = "tabletop-effect-source";
      source.textContent = entry.source;
      copy.append(" ", source);
    }
    if (entry.choiceTarget) {
      const action = document.createElement("span");
      action.className = "tabletop-class-choice-alert__action";
      action.textContent = "前往";
      action.setAttribute("aria-hidden", "true");
      item.appendChild(action);
    }
    if (entry.action) item.append(createTabletopActionArea(entry.action));

    return item;
  }

  // ===== 總覽與技能頁的提示分組（規劃 21.12） =====
  // 狀態警告固定展開、靠近當下操作。防禦與能力提醒可收合，待補職業選項另列在最後。
  // 每筆提示的 group 是 "defense" 或 "ability"（沒寫算能力提醒；狀態一律是狀態警告）。內容檔的 hint.group、
  // 之後自訂專長與子職的跑團提示都直接帶這個欄位接進來。
  // 收合狀態是裝置偏好（dndStorage，只記收合的組，總覽與技能頁分開記；不進 autosave、JSON、分享，清除紀錄時重置）。
  const HINT_GROUP_DISCLOSURE_STATE_KEY = "dnd.tabletopHintGroupDisclosure.v1";
  const HINT_GROUPS = Object.freeze([
    Object.freeze({ key: "warning", label: "狀態警告", collapsible: false }),
    Object.freeze({ key: "defense", label: "防禦", collapsible: true }),
    Object.freeze({ key: "ability", label: "能力提醒", collapsible: true })
  ]);
  let hintGroupDisclosure = null;
  // 合併行的來源展開到哪幾行：只在記憶體（重畫時保留，重新載入就收起）。
  const expandedHintSources = new Set();

  function getHintGroupKey(group) {
    return group === "defense" ? "defense" : "ability";
  }

  function getHintGroupDisclosure() {
    if (!hintGroupDisclosure) {
      let saved = null;
      try { saved = JSON.parse(globalScope.dndStorage?.getItem(HINT_GROUP_DISCLOSURE_STATE_KEY) || "{}"); } catch (_error) {}
      hintGroupDisclosure = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    }
    return hintGroupDisclosure;
  }

  function setHintGroupExpanded(key, expanded) {
    const state = getHintGroupDisclosure();
    if (expanded) delete state[key];
    else state[key] = false;
    try { globalScope.dndStorage?.setItem(HINT_GROUP_DISCLOSURE_STATE_KEY, JSON.stringify(state)); } catch (_error) {}
  }

  // 同一個狀態的幾行合成一行（「力竭 1 級：達到 6 級時，你死亡；速度減少 5 呎。」）。
  function mergeConditionEntries(entries) {
    const merged = [];
    entries.forEach(entry => {
      const detail = entry.mergedDetail || entry.detail;
      const existing = merged.find(item => item.conditionKey === entry.conditionKey);
      if (existing) existing.details.push(detail);
      else merged.push({ ...entry, label: entry.mergedLabel || entry.label, details: [detail] });
    });
    return merged.map(({ details, ...entry }) => ({
      ...entry,
      detail: details.map((text, index) => index < details.length - 1 ? text.replace(/。$/u, "") : text).join("；")
    }));
  }

  // 有 sources 的合併行（抗性、免疫、狀態免疫、感官、專注）：整行是按鈕，按了在下面展開每一種的來源；
  // 行尾是圓框 i，桌機另有滑鼠提示（title）。這幾行原本不能點，沒有其他點擊行為。
  function createHintSourceRow(entry, page, index) {
    const rowKey = `${page}:${entry.label}`;
    const item = document.createElement("div");
    item.className = "tabletop-defense-summary__item tabletop-hint-row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tabletop-hint-row__toggle";
    button.dataset.hintRow = rowKey;
    const text = [entry.value, entry.detail].filter(Boolean).join("，");
    const title = document.createElement("strong");
    title.textContent = `${entry.label}：`;
    const icon = document.createElement("span");
    icon.className = "info-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "i";
    button.append(title, text, icon);
    button.title = entry.sources.map(source => `${source.name}：${source.text}`).join("\n");
    button.setAttribute("aria-label", `${entry.label}：${text}（來源）`);

    const list = document.createElement("dl");
    list.className = "tabletop-hint-sources";
    list.id = `tabletop-hint-sources-${page}-${index}`;
    entry.sources.forEach(source => {
      const name = document.createElement("dt");
      name.textContent = source.name;
      const value = document.createElement("dd");
      value.textContent = source.text;
      list.append(name, value);
    });
    button.setAttribute("aria-controls", list.id);
    const applyExpanded = expanded => {
      button.setAttribute("aria-expanded", String(expanded));
      list.hidden = !expanded;
    };
    applyExpanded(expandedHintSources.has(rowKey));
    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") !== "true";
      applyExpanded(expanded);
      if (expanded) expandedHintSources.add(rowKey);
      else expandedHintSources.delete(rowKey);
    });
    item.append(button, list);
    return item;
  }

  function renderHintGroups(page, section, output, entries, warnings) {
    if (!section || !output) return;
    const focused = output.contains(document.activeElement) ? document.activeElement : null;
    const focusedGroupKey = focused?.dataset.hintGroupToggle;
    const focusedRowKey = focused?.dataset.hintRow;
    const alerts = entries.filter(entry => entry.choiceTarget);
    const rest = entries.filter(entry => !entry.choiceTarget);
    const groups = {
      warning: mergeConditionEntries(rest.filter(entry => entry.negative)),
      defense: rest.filter(entry => !entry.negative && getHintGroupKey(entry.group) === "defense"),
      ability: rest.filter(entry => !entry.negative && getHintGroupKey(entry.group) === "ability")
    };
    const children = [];
    const warningGroups = [];
    const disclosure = getHintGroupDisclosure();
    let rowIndex = 0;
    HINT_GROUPS.forEach(group => {
      const items = groups[group.key];
      if (!items.length) return;
      const wrap = document.createElement("div");
      wrap.className = `tabletop-hint-group tabletop-hint-group--${group.key}`;
      wrap.dataset.hintGroup = group.key;
      const list = document.createElement("div");
      list.className = "tabletop-defense-summary__list";
      list.id = `tabletop-hint-group-${page}-${group.key}`;
      list.append(...items.map(entry => entry.sources?.length ? createHintSourceRow(entry, page, rowIndex++) : createDefenseSummaryItem(entry)));
      const stateKey = group.collapsible ? `${page}:${group.key}` : null;
      const heading = createTabletopHintHeading(group.label, items, list, stateKey,
        disclosure[stateKey] !== false, expanded => setHintGroupExpanded(stateKey, expanded));
      wrap.append(heading, list);
      if (warnings && group.key === "warning") {
        heading.classList.add("sr-only");
        warningGroups.push(wrap);
      } else children.push(wrap);
    });
    if (warnings) {
      warnings.hidden = !warningGroups.length;
      warnings.replaceChildren(...warningGroups);
    }
    if (alerts.length) {
      const list = document.createElement("div");
      list.className = "tabletop-defense-summary__list tabletop-hint-alerts";
      list.append(...alerts.map(createDefenseSummaryItem));
      children.push(list);
    }
    section.hidden = !children.length;
    output.replaceChildren(...children);
    // 自訂內容的提示摘要寫的 {生物名稱}（5c）。
    globalScope.BestiaryViewer?.linkCreatureNames?.(output);
    // 重畫後焦點回到原本的收合鈕或合併行。
    const focusKey = focusedGroupKey ? ["hintGroupToggle", focusedGroupKey] : focusedRowKey ? ["hintRow", focusedRowKey] : null;
    if (focusKey) {
      Array.from(output.querySelectorAll("button")).find(button => button.dataset[focusKey[0]] === focusKey[1])?.focus({ preventScroll: true });
    }
  }

  function renderDefenseSummary() {
    renderHintGroups("skills", elements.defenseSection, elements.defenseSummary, getDefenseEntries(), elements.skillsWarnings);
  }

  function renderRuleSummary(section, output, entries) {
    if (!section || !output) return;
    section.hidden = entries.length === 0;
    output.replaceChildren(...entries.map(createDefenseSummaryItem));
  }

  function renderRuleSummaries() {
    renderHintGroups("overview", elements.overviewRuleSection, elements.overviewRuleSummary, getOverviewRuleEntries(), elements.overviewWarnings);
    renderTabletopRuleHints(elements.spellRuleSection, elements.spellRuleSummary, getSpellRuleEntries(), "施法提示", createDefenseSummaryItem);
    renderRuleSummary(elements.resourceRuleSection, elements.resourceRuleSummary, getConditionRuleEntries("resources"));
  }

  function renderAbilityModifiers() {
    if (!elements.abilityModifiers) return;

    const formMarks = getDruidFormMarks();
    const checkEffects = getMagicEffects();
    const classBonuses = session.onboardingSkillPreview ? [] : globalScope.getClassCheckBonuses?.(checkEffects);
    const checkSources = (checkEffects?.sources || []).filter(source => source.checks).map(source => source.label);
    const checkModes = checkEffects ? getTabletopRollModes(checkEffects) : {};
    const values = ABILITY_KEYS.map(ability => {
      const label = getAbilityLabel(ability);
      const modifier = readAbilityModifier(ability);
      // 魔法物品與職業的檢定加值只寫在這次擲骰的數字上，來源列在旁邊。
      const bonus = globalScope.getClassAbilityCheckBonus?.(ability, checkEffects, classBonuses);
      const checkBonus = parseRollModifier(modifier) === null ? 0 : (checkEffects?.checks || 0) + (bonus?.total || 0);
      const value = checkBonus ? globalScope.formatSignedValue(parseRollModifier(modifier) + checkBonus) : modifier;
      const item = createReadOnlyValue(
        label,
        value,
        "tabletop-ability-modifier",
        "",
        `${label}檢定`,
        ability,
        chooseRollCount(`${label}檢定`, checkModes[`check:${ability}`], { d20Kind: "check", d20Target: "check:" + ability, ability }),
        false, checkModes[`check:${ability}`]
      );
      // 屬性檢定的優勢、劣勢（給予的「力量檢定」）：標籤接在屬性名稱後面。
      attachRollModeTag(item.querySelector(".tabletop-inline-roll"), checkModes[`check:${ability}`],
        tag => item.querySelector(".tabletop-ability-modifier__label")?.after(tag));
      // 荒野形態只換力量、敏捷、體質；心智屬性保留角色原值，不加形態標記。
      // 魔法物品改變的屬性比照形態標記寫出物品「+5 (巨人之力腰帶（山丘）)」，名稱長時在格內換行。
      // 物品名稱放在擲骰按鈕外，窄螢幕時換到數值下方整行。
      const magic = getAbilityEffect(ability);
      const magicSources = [...new Set([...(magic?.sources || []), ...(checkBonus ? checkSources : []), ...(bonus?.rows || []).map(row => row.label)])];
      // 荒野形態的力敏體：形態標記之外，生效中的屬性物品（腰帶等）讓數值高過野獸時也寫出物品名稱。
      const formAbility = formMarks.length && PHYSICAL_ABILITIES.includes(ability);
      if (formAbility) renderEffectStat(item.querySelector(".tabletop-ability-modifier__value"), value, formMarks);
      if (magicSources.length) {
        if (!formAbility) renderEffectStat(item.querySelector(".tabletop-ability-modifier__value"), value, []);
        const source = document.createElement("span");
        source.className = "tabletop-ac-effect-label tabletop-ability-modifier__source";
        source.textContent = `(${magicSources.join("、")})`;
        item.classList.add("tabletop-ability-modifier--magic");
        item.append(source);
      }
      return item;
    });

    elements.abilityModifiers.replaceChildren(...values);
  }

  // 無條件的優勢與劣勢（職業、種族、魔法物品與效果來源；護甲與重型武器的劣勢只拿來抵銷，sheet-loadout.js 的 getTabletopRollModes）：{ 標記鍵: { mode, sources } }，
  // 標記鍵是技能名稱、「先攻」、save:<屬性>、check:<屬性>、deathSave、concentration；沒有那個函式時只看魔法物品的優勢。
  function getTabletopRollModes(magicEffects) {
    // 變形時依形態數值和各欄的穿戴選擇判定裝備劣勢。
    if (globalScope.getTabletopRollModes) return globalScope.getTabletopRollModes(magicEffects, { wildShape: Boolean(getShapeForm()), sources: getEffectSources() }) || {};
    return Object.fromEntries(Object.entries(globalScope.getMagicItemAdvantages?.(magicEffects) || {})
      .map(([target, sources]) => [target, { mode: "advantage", sources }]));
  }

  const ROLL_MODE_WORDS = Object.freeze({ advantage: "優勢", disadvantage: "劣勢" });
  // 「優勢」「劣勢」小標籤（index.html 的 createRollModeTag）；報讀接在按鈕的 aria-label 後面。
  function attachRollModeTag(button, mark, place) {
    if (!mark || !globalScope.createMagicAdvantageTag) return false;
    const tag = globalScope.createRollModeTag ? globalScope.createRollModeTag(mark.mode, mark.sources) : globalScope.createMagicAdvantageTag(mark.sources);
    place(tag);
    button?.setAttribute("aria-label", `${button.getAttribute("aria-label")}；${ROLL_MODE_WORDS[mark.mode]}（${mark.sources.join("、")}）`);
    return true;
  }

  // 專注（維持專注的體質豁免）的優勢、劣勢：技能頁與法術頁的提示一行。技能頁（分組）點那一行看來源（sources），
  // 法術頁照舊把來源寫在行尾（source）。
  function getConcentrationRollModeEntry() {
    const effects = getMagicEffects();
    const mark = effects ? getTabletopRollModes(effects).concentration : null;
    if (!mark) return null;
    const word = ROLL_MODE_WORDS[mark.mode];
    return { label: "專注", detail: `維持專注的體質豁免有${word}。`, source: mark.sources.join("、"), sources: [{ name: word, text: mark.sources.join("、") }], group: "defense" };
  }

  function renderProficiencies() {
    if (!elements.proficiencies?.open) return;
    const languages = globalScope.getSheetLanguageEntries().map(({ value }) => getLanguageLabel(value));
    const tools = globalScope.getToolProficiencyRows().map(row => row.querySelector("select")?.value).filter(Boolean);
    elements.languages.textContent = [...new Set(["通用語", ...languages, ...globalScope.getGrantedLanguageLabels()])].join("、");
    elements.tools.textContent = [...new Set(tools)].join("、") || "—";
  }

  function renderSkills(passive, passiveLabels) {
    renderProficiencies();
    if (passiveLabels.length) {
      renderEffectStat(elements.skillsPassive, passive);
      elements.skillsPassive.setAttribute("aria-describedby", elements.savingThrowNote.id);
    } else {
      elements.skillsPassive.textContent = passive;
      elements.skillsPassive.removeAttribute("aria-describedby");
    }
    const formBeast = session.onboardingSkillPreview ? null : getShapeForm();
    const sources = session.onboardingSkillPreview ? [] : getEffectSources();
    const permanent = sources.filter(entry => !entry.state);
    const saveLabels = getStateStatLabels(sources, ["saveBonus"]);
    const skillLabels = getStateStatLabels(sources, ["checkBonus", "skills", "expertise"]);
    const changed = new Set();
    const markState = (item, labels) => {
      labels.forEach(label => changed.add(label));
      item.classList.add("tabletop-value--form");
      if (elements.savingThrowNote) item.querySelector(".tabletop-inline-roll")?.setAttribute("aria-describedby", elements.savingThrowNote.id);
    };
    if (elements.savingThrows) {
      const saveModes = session.onboardingSkillPreview || !getMagicEffects() ? {} : getTabletopRollModes(getMagicEffects());
      const conditional = session.onboardingSkillPreview ? [] : getDefenseFeatures("saveAdvantageAgainst");
      const saves = ABILITY_KEYS.map(ability => {
        const label = getAbilityLabel(ability);
        const value = getTabletopSaveValue(ability, sources);
        const item = createReadOnlyValue(
          label,
          value,
          "tabletop-saving-throw",
          "",
          `${label}豁免`,
          ability === "con" ? "concentration" : `save:${ability}`,
          chooseSaveRoll(`${label}豁免`, saveModes[`save:${ability}`], conditional, ability), false, saveModes[`save:${ability}`]
        );
        // 「優勢」「劣勢」標籤接在豁免名稱後面（同技能）。
        if (attachRollModeTag(item.querySelector(".tabletop-inline-roll"), saveModes[`save:${ability}`],
          tag => item.querySelector(".tabletop-saving-throw__label")?.after(tag))) {
          item.classList.add("tabletop-saving-throw--advantage");
        }
        // 荒野形態：力量、敏捷、體質豁免用野獸的屬性算，野獸明列的豁免較高時用野獸的（綠字）。
        if (formBeast && (PHYSICAL_ABILITIES.includes(ability) || Number.isFinite(formBeast.saves?.[ability]))) item.classList.add("tabletop-value--form");
        if (saveLabels.length && value !== getTabletopSaveValue(ability, permanent)) markState(item, saveLabels);
        return item;
      });
      elements.savingThrows.replaceChildren(...saves);
    }

    renderDefenseSummary();

    if (!elements.skillValues) return;

    // 魔法物品的無條件優勢：技能名稱下方的「優勢」標籤（index.html 的 createMagicAdvantageTag，角色卡技能格共用）。
    const magicEffects = getMagicEffects();
    const rollModes = session.onboardingSkillPreview || !magicEffects ? {} : getTabletopRollModes(magicEffects);
    const chooseSkillRoll = (skill, label, value) => globalScope.TabletopSpells?.getMarkAdvantage?.(skill)
      || globalScope.TabletopBarbarian?.getPrimalCheck({ skill, label, modifier: parseRollModifier(value), readModifier: ability => parseRollModifier(readAbilityModifier(ability)) })
      || chooseRollCount(label, rollModes[skill], { d20Kind: "check", d20Target: skill });
    const skills = Array.from(
      document.querySelectorAll("#tab-skills .skill-grid .skill-cell")
    ).flatMap(cell => {
      const input = cell.querySelector('input[id^="skill-"]');
      if (!input) return [];

      const label =
        cell.querySelector(".skill-tip")?.textContent?.trim()
        || input.id.replace("skill-", "");

      const skillKey = input.id.replace("skill-", "");
      const original = getReadOnlySourceValue(input);
      let value = getDruidEffectiveValue(input.id, original, sources);
      let { hasExpertise, hasProficiency, beastSkill } = getSkillTraining(skillKey, sources, formBeast);
      if (session.onboardingSkillPreview) {
        const ability = globalScope.CharacterSkillAbilities[skillKey];
        const score = ONBOARDING_SKILL_PREVIEW.abilities[ability] ?? 10;
        hasExpertise = false;
        hasProficiency = ONBOARDING_SKILL_PREVIEW.proficient.has(skillKey);
        beastSkill = false;
        const modifier = Math.floor((score - 10) / 2) + (hasProficiency ? ONBOARDING_SKILL_PREVIEW.proficiencyBonus : 0);
        value = modifier >= 0 ? `+${modifier}` : String(modifier);
      }
      const rank = hasExpertise ? "expertise" : hasProficiency || beastSkill ? "proficient" : "untrained";
      const rankLabel = hasExpertise ? "專精" : hasProficiency ? "熟練" : beastSkill ? "野獸技能" : "未熟練";
      const item = createReadOnlyValue(
        label,
        value,
        "tabletop-skill-value",
        "listitem",
        `${label}技能檢定`,
        globalScope.CharacterSkillAbilities?.[skillKey],
        !session.onboardingSkillPreview && chooseSkillRoll(skillKey, `${label}技能檢定`, value),
        rank !== "untrained", rollModes[skillKey], skillKey
      );
      item.dataset.skillRank = rank;
      // 荒野形態：力量、敏捷技能用野獸的屬性算，野獸明列的技能也算（綠字）。
      if (formBeast && (beastSkill || PHYSICAL_ABILITIES.includes(globalScope.CharacterSkillAbilities?.[skillKey]))) item.classList.add("tabletop-value--form");
      if (skillLabels.length && value !== getDruidEffectiveValue(input.id, original, permanent)) markState(item, skillLabels);

      const marker = document.createElement("span");
      marker.className = "tabletop-skill-value__rank";
      marker.setAttribute("aria-hidden", "true");
      marker.title = rankLabel;
      marker.textContent = hasExpertise ? "◆" : hasProficiency ? "●" : "○";
      const button = item.querySelector(".tabletop-inline-roll");
      button.insertBefore(marker, item.querySelector(".tabletop-skill-value__label"));
      button.setAttribute("aria-label", `${button.getAttribute("aria-label")}；${rankLabel}`);
      // 「優勢」「劣勢」標籤和技能名稱包在同一格：放得下時接在名稱右邊，放不下時由 CSS 換到名稱下方。
      // 由屬性檢定帶出的（「力量檢定」），來源只寫在滑鼠提示（「優勢：大力士（專長），力量檢定」）。
      attachRollModeTag(button, rollModes[skillKey], (tag) => {
        item.classList.add("tabletop-skill-value--advantage");
        const label = item.querySelector(".tabletop-skill-value__label");
        const nameGroup = document.createElement("span");
        nameGroup.className = "tabletop-skill-value__name";
        button.insertBefore(nameGroup, label);
        nameGroup.append(label, tag);
      });
      return [item];
    });

    elements.skillValues.replaceChildren(...skills);
    const note = elements.savingThrowNote;
    if (note) {
      const parts = [
        ...(formBeast ? [`${getDruidFormName(formBeast.key)}的數值（力量、敏捷、體質；豁免與技能取較高的）`] : []),
        ...(changed.size ? [`${[...changed].join("、")}（豁免與技能）`] : []),
        ...(passiveLabels.length ? [`${passiveLabels.join("、")}（被動察覺）`] : [])
      ];
      const blessing = globalScope.TabletopMode?.getBlessing?.();
      note.hidden = !parts.length && !blessing;
      note.replaceChildren();
      if (parts.length) {
        const strong = document.createElement("strong");
        strong.textContent = "綠字";
        note.append(strong, document.createTextNode(`＝${parts.join("；")}`));
      }
      if (blessing) note.append((parts.length ? "。" : "") + `${blessing.label}：豁免${blessing.reminder}`);
    }
  }

  // A finished character shows its own skills in the tour: every skill has a
  // number and at least 4 are proficient or expert. Anything else gets the example.
  function hasCompleteSkillData() {
    const inputs = Array.from(document.querySelectorAll('#tab-skills .skill-grid .skill-cell input[id^="skill-"]'));
    const ranked = inputs.filter(input => {
      const skillKey = input.id.replace("skill-", "");
      return document.getElementById(`prof-${skillKey}`)?.checked || document.getElementById(`exp-${skillKey}`)?.checked;
    });
    return inputs.length > 0 && ranked.length >= 4 && inputs.every(input => parseRollModifier(input.value) !== null);
  }

  // 數值頁的名字框：跑團模式關閉時也要更新，所以不放在 renderDisplay。
  function renderSheetCharacterName() {
    const button = elements.sheetCharacterName;
    if (!button) return;
    const name = session.combatState.characterName;
    const text = button.querySelector(".character-name-display__text") || button;
    text.textContent = name || "點我輸入";
    button.classList.toggle("is-placeholder", !name);
    button.title = name;
  }

  function renderSummary() {
    if (elements.characterName) {
      const name = session.combatState.characterName || "點我修改角色名稱";
      elements.characterName.textContent = name;
      elements.characterName.classList.toggle(
        "is-placeholder",
        !session.combatState.characterName
      );
      elements.characterName.setAttribute(
        "aria-label",
        session.combatState.characterName
          ? `${name}；點擊修改角色名稱`
          : "點我修改角色名稱"
      );
    }

    if (!elements.characterSummary) {
      return;
    }

    const classLabel =
      getSelectedLabel(
        "class",
        "尚未選擇職業"
      );

    const levelValue =
      document
        .getElementById("level")
        ?.value
      || "—";

    const raceLabel =
      getSelectedLabel(
        "race",
        "尚未選擇種族"
      );

    // 兩個以上職業顯示「兼職」與總等級；單職業使用起始職業與等級欄。
    const classEntries = globalScope.getCharacterClassEntries?.() || [];
    const multiclass = globalScope.isCharacterMulticlassEnabled?.() === true && classEntries.length >= 2;
    elements.characterSummary.textContent = multiclass
      ? `兼職LV${globalScope.getCharacterTotalLevel?.() || levelValue} | ${raceLabel}`
      : `${classLabel}LV${levelValue} | ${raceLabel}`;
  }

  function renderKeyStats() {
    if (!elements.ac) {
      return;
    }

    const sources = getEffectSources();
    const permanent = sources.filter(entry => !entry.state);
    const stateNotes = [];
    const labelsFor = id => getStateStatLabels(sources, getStateStatKeys(id));
    const note = (labels, stat) => { if (labels.length) stateNotes.push(`${labels.join("、")}（${stat}）`); };
    for (const element of [elements.ac, elements.speed, elements.passivePerception]) element.removeAttribute("aria-describedby");
    const baseAcText = getDisplayValue("ac-display");
    const mageArmor = getMageArmorEffect();
    const formMarks = getDruidFormMarks();
    const compareMageArmor = mageArmor.active && sources.some(({ effects }) =>
      (effects?.acMinimum && (!effects.acMinimum.wildShapeOnly || formMarks.length)) || (formMarks.length && effects?.wildShapeAc));
    const beast = getShapeForm();
    const shapeAc = beast && getShapeArmorClassBreakdown(beast, sources, compareMageArmor);
    const acText = shapeAc ? String(shapeAc.total) : getDruidEffectiveValue("ac-display", baseAcText, sources, compareMageArmor);
    elements.ac.textContent = acText;
    let acLabels = labelsFor("ac-display");
    const permanentAcText = acLabels.length ? getDruidEffectiveValue("ac-display", baseAcText, permanent, compareMageArmor) : acText;
    const difference = Number(acText) - Number(permanentAcText);
    const applyBarkskin = value => session.combatState.barkskinActive && Number.isFinite(value) ? Math.max(barkskinRule.acMinimum, value) : value;
    const baseAc = mageArmor.active && !compareMageArmor && !shapeAc?.comparison
      ? mageArmor.ac + (Number.isFinite(difference) ? difference : 0) : Number(acText);
    const ac = applyBarkskin(baseAc);
    if (!Number.isFinite(difference) || !difference || ac === applyBarkskin(baseAc - difference)) acLabels = [];
    const finalAc = globalScope.getActiveEffectAcFinal?.(sources);
    if (finalAc) {
      renderEffectStat(elements.ac, String(finalAc.value), [finalAc.label]);
      note(getStateStatLabels(sources, ["acFinal"]), "AC");
    } else if (mageArmor.active || session.combatState.barkskinActive || formMarks.length || acLabels.length) {
      renderEffectStat(elements.ac, Number.isFinite(ac) ? String(ac) : "—", [
        ...formMarks,
        ...(mageArmor.active ? [mageArmorRule.name] : []),
        ...(session.combatState.barkskinActive ? [barkskinRule.name] : []),
        ...acLabels
      ]);
      note(acLabels, "AC");
      if (shapeAc?.comparison) renderShapeAcComparison(elements.ac, shapeAc, ac);
    }

    const originalInitiative = getDisplayValue("initiative-input");
    let initiative = getDruidEffectiveValue("initiative-input", originalInitiative, sources);
    let initiativeModifier = parseRollModifier(initiative);
    if (session.onboardingKeyStatPreview && initiativeModifier === null) {
      initiative = "+2";
      initiativeModifier = 2;
    }
    const magicEffects = getMagicEffects();
    const initiativeMode = session.onboardingKeyStatPreview || !magicEffects ? null : getTabletopRollModes(magicEffects)["先攻"];
    const initiativeButton = createQuickRollButton(
      initiative,
      "先攻",
      initiativeModifier === null ? null : initiativeRequest(
        { count: 1, sides: 20, modifier: initiativeModifier, d20Kind: "check", d20Target: "先攻", includeModifier: true, disadvantage: initiativeMode?.mode === "disadvantage" }, initiativeMode),
      "tabletop-inline-roll", result => {
        if (session.onboardingKeyStatPreview) return;
        const mode = globalScope.TabletopMode;
        globalScope.TabletopMonk?.restorePerfectFocus();
        if (mode.hasCurrentClassFeature("rogue-thiefs-reflexes")) {
          globalScope.AppDialog.notify(`眼明手快・第一輪可行動兩回合，先攻 ${result.total} 與 ${result.total - 10}。若另有調整，請一併計入。`);
        }
        for (const entry of globalScope.getFeatUsageEntries?.() || []) {
          const resource = entry.usable && globalScope.getFeatRules(entry.value)?.resource;
          if (!resource?.recover?.initiative || !mode.getBuiltInResourceSpent(resource.key)) continue;
          const spec = globalScope.TabletopActions.getActionResourceState({ resourceKey: resource.key });
          if (spec) mode.setBuiltInResourceSpent(resource.key, 0, spec.maximum);
        }
      }
    );
    const initiativeLabels = labelsFor("initiative-input");
    if (initiativeLabels.length && initiative !== getDruidEffectiveValue("initiative-input", originalInitiative, permanent)) {
      initiativeButton.classList.add("tabletop-stat--spell-effect");
      initiativeButton.setAttribute("aria-describedby", "tabletop-stat-effect-note");
      note(initiativeLabels, "先攻");
    }
    elements.initiative.replaceChildren(initiativeButton);
    // 先攻的優勢、劣勢：標籤放在數值右邊（上下排會讓整排關鍵數值卡片長高）。
    attachRollModeTag(initiativeButton, initiativeMode, tag => elements.initiative.appendChild(tag));

    const originalSpeed = getDisplayValue("speed-display", " 呎");
    const extra = session.combatState.longstriderActive ? longstriderRule.speedBonus : 0;
    const speedOf = list => {
      if (beast) return getDruidSpeedText(beast, extra, list);
      const base = getDruidEffectiveValue("speed-display", originalSpeed, list);
      const walk = parseRollModifier(base.replace(/\s*呎$/u, ""));
      return walk === null ? base : `${walk + extra} 呎`;
    };
    const aiming = globalScope.TabletopMode.getSteadyAim()?.stopsMovement;
    const speed = aiming ? "0 呎" : speedOf(sources);
    const speedLabels = aiming ? ["穩定瞄準"] : labelsFor("speed-display");
    const walkingChanged = aiming || (speedLabels.length && speed !== speedOf(permanent));
    const walk = parseRollModifier(speed.replace(/\s*呎$/u, ""));
    const movementChanged = !beast && speedLabels.length && getMagicMovementText(walk, sources) !== getMagicMovementText(walk, permanent);
    const speedMarks = aiming ? speedLabels : [...formMarks, ...(extra ? [longstriderRule.name] : []), ...(walkingChanged ? speedLabels : [])];
    elements.speed.textContent = speed;
    if (speedMarks.length) renderEffectStat(elements.speed, speed, speedMarks);
    if (beast || aiming) splitSpeedLines(elements.speed);
    else {
      const movement = appendMovementLine(elements.speed, walk, sources);
      if (movement && movementChanged) {
        movement.classList.add("tabletop-stat--spell-effect");
        elements.speed.setAttribute("aria-describedby", "tabletop-stat-effect-note");
      }
    }
    if (walkingChanged || movementChanged) note(speedLabels, "速度");
    // 援助術提高的最大 HP 顯示在下方的生命值區，說明和其他綠字列在一起。
    if (session.combatState.aidBonus) note(["援助術"], `最大 HP +${session.combatState.aidBonus}`);
    if (session.onboardingKeyStatPreview && !/\d/.test(elements.speed.textContent)) {
      elements.speed.textContent = "30 呎";
    }

    const originalPassive = getDisplayValue("passive-perception");
    // 自動欄位已計入常駐優劣勢，改用跑團當下的淨結果，再沿用變形與暫時技能加值的差額。
    const perception = parseRollModifier(getDisplayValue("skill-察覺"));
    const perceptionMode = magicEffects && getTabletopRollModes(magicEffects).察覺;
    const basePassive = globalScope.isAutomaticKeyStatsEnabled() && perception !== null && originalPassive !== "—"
      ? String(globalScope.getPassivePerceptionBreakdown(perception, perceptionMode || null).total) : originalPassive;
    const passive = getDruidEffectiveValue("passive-perception", basePassive, sources);
    elements.passivePerception.textContent = passive;
    const passiveLabels = labelsFor("passive-perception");
    if (basePassive !== originalPassive) passiveLabels.push(...(perceptionMode?.sources || ["察覺恢復一般檢定"]));
    const passiveChanged = passiveLabels.length && passive !== getDruidEffectiveValue("passive-perception", originalPassive, permanent);
    if (passiveChanged) {
      renderEffectStat(elements.passivePerception, passive, passiveLabels);
      note(passiveLabels, "被動察覺");
    }

    elements.speed.classList.toggle("tabletop-speed--lines", Boolean(elements.speed.querySelector(".tabletop-speed-line")));
    if (!elements.speed.querySelector(".tabletop-speed-line")) elements.speed.classList.remove("tabletop-speed--many");
    renderStatEffectNote(stateNotes);
    renderAbilityModifiers();
    renderSkills(passive, passiveChanged ? passiveLabels : []);
    renderRuleSummaries();
  }

  // 受傷、治療、臨時 HP 等按鈕改變 HP 時，數字從畫面上的舊值數到新值。動畫只是畫面：
  // 原本的元素（程式、測試與報讀讀的）立刻寫入新值，動畫期間視覺隱藏；看得到的是緊接在後、
  // aria-hidden 的數字層。只有經 withHpTween() 包起來的操作會播，其他改動（載入、匯入、
  // 休息、直接填數字）直接顯示並停掉進行中的動畫。
  const HP_TWEEN_FADE_MS = 450;
  const hpTweens = new Map();
  let hpTweenRequests = 0;

  function withHpTween(handler) {
    return function hpTweenHandler(...args) {
      hpTweenRequests += 1;
      try {
        return handler.apply(this, args);
      } finally {
        hpTweenRequests -= 1;
      }
    };
  }

  function canPlayHpTween() {
    return typeof globalScope.requestAnimationFrame === "function"
      && !globalScope.document?.hidden
      && !globalScope.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  }

  // 1 點約 0.3 秒，變化越大越久（開根號），最多 1 秒。
  function getHpTweenDuration(distance) {
    return Math.min(1000, 300 + 130 * Math.sqrt(Math.max(0, distance - 1)));
  }

  function finishHpTween(element) {
    const tween = hpTweens.get(element);
    if (!tween?.active) return;
    if (tween.frame) globalScope.cancelAnimationFrame(tween.frame);
    if (tween.fadeTimer) globalScope.clearTimeout(tween.fadeTimer);
    tween.frame = 0;
    tween.fadeTimer = 0;
    tween.active = false;
    tween.display.hidden = true;
    tween.display.classList.remove("tabletop-hp-tween--down", "tabletop-hp-tween--up");
    element.classList.remove("tabletop-hp-value--tweening");
  }

  function stepHpTween(element, now) {
    const tween = hpTweens.get(element);
    if (!tween?.active) return;
    const progress = Math.min(1, Math.max(0, (now - tween.start) / tween.duration));
    const eased = 1 - Math.pow(1 - progress, 3);
    const shown = progress >= 1
      ? tween.target
      : Math.round(tween.from + (tween.target - tween.from) * eased);
    if (shown !== tween.shown) {
      tween.shown = shown;
      tween.display.textContent = String(shown);
    }
    if (progress < 1) {
      tween.frame = globalScope.requestAnimationFrame((time) => stepHpTween(element, time));
      return;
    }
    // 數到新值後顏色淡回原色，再換回原本的元素。
    tween.frame = 0;
    tween.display.classList.remove("tabletop-hp-tween--down", "tabletop-hp-tween--up");
    tween.fadeTimer = globalScope.setTimeout(() => finishHpTween(element), HP_TWEEN_FADE_MS);
  }

  function startHpTween(element, from, to) {
    let tween = hpTweens.get(element);
    if (!tween) {
      const display = globalScope.document.createElement(element.tagName.toLowerCase());
      display.className = "tabletop-hp-tween";
      display.setAttribute("aria-hidden", "true");
      display.hidden = true;
      element.insertAdjacentElement("afterend", display);
      tween = { display, active: false, frame: 0, fadeTimer: 0, from, target: to, shown: from, start: 0, duration: 0 };
      hpTweens.set(element, tween);
    }
    if (tween.frame) globalScope.cancelAnimationFrame(tween.frame);
    if (tween.fadeTimer) globalScope.clearTimeout(tween.fadeTimer);
    tween.fadeTimer = 0;
    tween.active = true;
    tween.from = from;
    tween.target = to;
    tween.shown = from;
    tween.start = globalScope.performance?.now?.() ?? Date.now();
    tween.duration = getHpTweenDuration(Math.abs(to - from));
    tween.display.textContent = String(from);
    tween.display.classList.toggle("tabletop-hp-tween--down", to < from);
    tween.display.classList.toggle("tabletop-hp-tween--up", to > from);
    tween.display.hidden = false;
    element.classList.add("tabletop-hp-value--tweening");
    tween.frame = globalScope.requestAnimationFrame((time) => stepHpTween(element, time));
  }

  function renderHpNumber(element, value) {
    if (!element) return;
    const tween = hpTweens.get(element);
    const tweening = Boolean(tween?.active);
    const previousText = element.textContent.trim();
    const shown = tweening
      ? tween.shown
      : (/^\d+$/.test(previousText) ? Number(previousText) : null);
    element.textContent = value === null ? "—" : String(value);
    if (tweening && tween.target === value) return;
    if (
      hpTweenRequests > 0
      && Number.isSafeInteger(value)
      && shown !== null
      && shown !== value
      && canPlayHpTween()
    ) {
      startHpTween(element, shown, value);
      return;
    }
    finishHpTween(element);
  }

  function renderSpellResistance() {
    const mode = globalScope.TabletopMode;
    const available = mode?.getSpellResistance?.();
    const previous = elements.spellResistance;
    if (previous && available && previous.current()) return;
    previous?.field.remove();
    elements.spellResistance = null;
    if (!available || !elements.lifeForm) return;
    const field = document.createElement("div");
    field.className = "tabletop-field-help";
    const { input, label } = globalScope.TabletopResolution.createChoiceCard("法術傷害減半", "填減半前的點數，抗性不重複。");
    input.dataset.spellResistance = "";
    field.append(label);
    elements.lifeForm.append(field);
    elements.spellResistance = { field, input, current: mode.captureCombatCheck() };
  }

  // 被攻擊命中時可直接使用反應。一般受傷、豁免失敗與自傷不會自動觸發。
  function renderHitReaction() {
    const action = globalScope.TabletopWizard?.getHitReaction?.();
    const available = action?.primary && !action.primary.disabled;
    if (available && elements.hitReaction) return;
    elements.hitReaction?.remove();
    elements.hitReaction = null;
    if (!available || !elements.lifeForm) return;
    elements.hitReaction = createTabletopActionArea({ secondary: [{ button: action.primary, status: action.status }] });
    elements.lifeForm.append(elements.hitReaction);
  }

  function renderHealth() {
    if (!elements.currentHp) {
      return;
    }

    const currentHp =
      readCurrentHp();

    const maximumHp =
      readMaximumHp();

    renderHpNumber(elements.currentHp, currentHp);

    elements.maximumHp.textContent =
      maximumHp === null
        ? "—"
        : String(maximumHp);
    elements.maximumHp.classList.toggle("tabletop-stat--spell-effect", maximumHp !== null && session.combatState.aidBonus > 0);

    renderHpNumber(elements.temporaryHp, session.combatState.temporaryHp);
    renderSpellResistance();
    renderHitReaction();

    if (elements.undo) {
      elements.undo.disabled =
        !session.undoSnapshot;

      elements.undo.setAttribute(
        "aria-disabled",
        String(!session.undoSnapshot)
      );
    }
  }

  function renderConditions() {
    if (!elements.activeConditions) {
      return;
    }

    const conditionMap =
      new Map(
        getTrackableStatusData().map(
          (item) => [
            item.key,
            item
          ]
        )
      );

    const tags =
      [...getEffectiveConditionKeys()]
        .map(
          (key) =>
            conditionMap.get(key)
        )
        .filter(Boolean)
        .map(
          (condition) => ({
            key: condition.key,
            label: condition.zh
          })
        );

    if (
      session.combatState.exhaustionLevel > 0
    ) {
      const exhaustion =
        getExhaustionEffects(
          session.combatState.exhaustionLevel
        );

      tags.push({
        key: "exhaustion",
        label:
          `力竭${exhaustion.level}、骰-${exhaustion.d20Penalty}、速-${exhaustion.speedPenaltyFeet}`
      });
    }

    elements.activeConditions.closest(".tabletop-conditions")?.classList.toggle("is-empty", !tags.length);
    if (!tags.length) {
      const empty =
        document.createElement("p");

      empty.className =
        "tabletop-condition-empty";

      empty.textContent =
        "未標記";

      elements.activeConditions
        .replaceChildren(empty);

      return;
    }

    const buttons =
      tags.map(
        ({
          key,
          label
        }) => {
          const button =
            document.createElement(
              "button"
            );

          button.type = "button";

          button.className =
            "tabletop-condition-tag";

          button.dataset.conditionKey =
            key;

          button.setAttribute(
            "aria-label",
            `查看${label}說明`
          );

          button.textContent = label;

          return button;
        }
      );

    elements.activeConditions
      .replaceChildren(...buttons);
  }

  // 昏迷時掉落的手持物（combatState.droppedHands）：昏迷中只顯示，醒來後可「撿回」或「不用了」。
  function renderDroppedHands() {
    const container = document.getElementById("tabletop-dropped-hands");
    if (!container) return;
    const labels = getDroppedHandLabels();
    container.hidden = !labels.length;
    if (!labels.length) {
      container.replaceChildren();
      return;
    }
    const unconscious = session.combatState.activeConditions.includes("unconscious");
    const text = document.createElement("p");
    text.className = "tabletop-dropped-hands__text";
    text.textContent = `昏迷時掉落：${labels.join("、")}${unconscious ? "（醒來後可撿回）" : ""}`;
    if (unconscious) {
      container.replaceChildren(text);
      return;
    }
    const actions = document.createElement("div");
    actions.className = "tabletop-dropped-hands__actions";
    const pickUp = document.createElement("button");
    pickUp.type = "button";
    pickUp.dataset.droppedHands = "pick-up";
    pickUp.textContent = "撿回";
    pickUp.setAttribute("aria-label", `撿回${labels.join("、")}`);
    pickUp.addEventListener("click", () => pickUpDroppedHands());
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.dataset.droppedHands = "dismiss";
    dismiss.textContent = "不用了";
    dismiss.setAttribute("aria-label", "不撿回昏迷時掉落的物品");
    dismiss.addEventListener("click", () => dismissDroppedHands());
    actions.append(pickUp, dismiss);
    container.replaceChildren(text, actions);
  }

  // 擲先攻時可選用的恢復能力、加值與擲骰顆數放在同一個視窗。offer 由各職業模組提供。
  // 只有一項恢復能力時用按鈕選，兼職有好幾項時改用勾選，可以一起恢復。
  function initiativeRequest(roll, mark) {
    const readOffers = () => session.onboardingKeyStatPreview ? [] : [globalScope.TabletopBarbarian, globalScope.TabletopMonk,
      globalScope.TabletopBard, globalScope.TabletopDruid, globalScope.TabletopRanger].map(source => source?.getInitiativeOffer?.(roll)).filter(Boolean);
    const count = chooseRollCount("先攻", mark, roll);
    const initial = readOffers();
    if (!count && !initial.length) return roll;
    const manual = initial.find(offer => offer.manual)?.manual;
    const choose = async trigger => {
      const offers = readOffers();
      if (!offers.length) {
        const choice = count ? await count(trigger) : {};
        return choice && { ...roll, ...choice };
      }
      let single = null;
      // 顆數先講，恢復的說明緊鄰下方按鈕。
      const content = document.createElement("div");
      content.className = "tabletop-cast-form";
      if (count) {
        const group = document.createElement("div");
        group.className = "tabletop-attack-benefit";
        const label = document.createElement("label");
        label.className = "tabletop-cast-form__choice";
        single = document.createElement("input");
        single.type = "checkbox";
        single.dataset.stateTransient = "true";
        label.append(single, "這次同時有劣勢，改擲 1 顆");
        const note = document.createElement("p");
        note.textContent = [`先攻有優勢，擲 2 顆取高。優勢來源：${mark.sources.join("、")}。`,
          ...globalScope.TabletopResolution.getD20RollNotes(roll)].join(" ");
        group.append(note, label);
        content.append(group);
      }
      if (offers.length > 1) {
        const note = document.createElement("p");
        note.textContent = "可以一起使用。";
        content.append(note);
      }
      const toggles = offers.map(offer => {
        const lines = offer.message.split("\n").map(line => {
          const node = document.createElement(offers.length > 1 ? "small" : "p");
          node.textContent = line;
          return node;
        });
        if (offers.length === 1) return content.append(...lines);
        const label = document.createElement("label");
        label.className = "tabletop-cast-form__choice";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.dataset.stateTransient = "true";
        const copy = document.createElement("span");
        copy.className = "tabletop-cast-metamagic__copy";
        const name = document.createElement("strong");
        name.textContent = "使用" + offer.name;
        copy.append(name, ...lines);
        label.append(input, copy);
        content.append(label);
        return input;
      });
      const [first] = offers;
      const sight = globalScope.TabletopRanger?.getSightInitiative?.();
      if (sight) content.append(sight.label);
      const choice = await globalScope.AppDialog.showContent({
        title: "擲先攻", trigger, content, cancelLabel: "取消", dismissOnBackdrop: false,
        actions: offers.length > 1 ? [{ label: "擲先攻", value: "roll", intent: "primary" }]
          : [{ label: first.skipLabel, value: "skip" }, { label: first.useLabel, value: "use", intent: "primary" }]
      });
      if (!choice) return null;
      if (offers.some(offer => !offer.isCurrent()) || (sight?.input.checked && !sight.current()) || !globalScope.DiceRoller?.isEnabled?.()) {
        globalScope.AppDialog.notify("角色或資源已變更，請重新擲先攻。", { tone: "warning" });
        return null;
      }
      const used = offers.filter((offer, index) => choice === "use" || toggles[index]?.checked);
      const modifier = used.reduce((total, offer) => total + (offer.modifier || 0), roll.modifier);
      return { ...roll, modifier, modeChosen: Boolean(count), ...(count && !single.checked ? { count: 2, keepHighest: true } : {}),
        ...(sight?.input.checked ? { advantages: [...(roll.advantages || []), sight.name] } : {}),
        ...(used.length ? { beforeRoll: async () => {
          for (const offer of used) if (await offer.apply() === false) return false;
        } } : {}) };
    };
    if (manual) choose.manual = manual;
    return choose;
  }

  function deathSaveRequest(modifiers, withAdvantage) {
    const request = { count: 1, sides: 20, modifier: modifiers.bonus, d20Kind: "self-save", d20Target: "deathSave", disadvantage: modifiers.rollMode?.mode === "disadvantage" };
    if (!withAdvantage) return request;
    return async trigger => {
      const choice = await globalScope.AppDialog.showContent({
        title: modifiers.defyDeath ? "抗拒死亡" : "死亡豁免", trigger, cancelLabel: "取消",
        message: `死亡豁免有優勢。\n${globalScope.TabletopSpells.ROLL_COUNT_HINT}${modifiers.defyDeath ? "\n原骰 18 至 20 可恢復 1 HP。" : ""}`,
        actions: [
          { label: "抵銷，擲 1 顆", value: "single" },
          { label: "擲 2 顆取高", value: "advantage", intent: "primary" }
        ]
      });
      return choice === "advantage" ? { ...request, count: 2, keepHighest: true, modeChosen: true } : choice === "single" ? { ...request, modeChosen: true } : null;
    };
  }

  function renderDeathSaves() {
    if (!elements.deathSaves) {
      return;
    }

    const currentHp =
      readCurrentHp();

    const sacrificed =
      session.combatState.heroicSacrifice;

    const visible =
      currentHp === 0
      || sacrificed;

    elements.deathSaves.hidden =
      !visible;
    renderDyingRescueActions();

    if (!visible) {
      return;
    }

    if (elements.deathEyebrow) {
      elements.deathEyebrow.textContent =
        sacrificed
          ? "生命狀態"
          : "目前 HP 為 0 · 昏迷";
    }

    const modifiers = getDeathSaveModifiers();
    const withAdvantage = modifiers.rollMode?.mode === "advantage";
    if (elements.deathTitle) {
      const title = sacrificed
        ? HEROIC_SACRIFICE_LABEL
        : (
            session.combatState.deathSaveStable
              ? "已穩定，昏迷 1D4 小時。"
              : "死亡豁免"
          );
      const canRoll = !sacrificed && !session.combatState.deathSaveStable;
      // 判定用按下當時的豁免加值與癒合護墜下限（evaluateDeathSaveRoll）。
      const withBonus = canRoll && modifiers.bonus !== 0;
      const button = createQuickRollButton(
        withBonus ? `${title} ${globalScope.formatSignedValue(modifiers.bonus)}` : title,
        "死亡豁免",
        canRoll ? deathSaveRequest(modifiers, withAdvantage) : null,
        "tabletop-inline-roll tabletop-death-roll",
        result => resolveDeathSaveRoll(result, modifiers, button),
        title
      );
      elements.deathTitle.replaceChildren(button);
      // 死亡豁免的優勢、劣勢：標籤接在標題後面。
      attachRollModeTag(button, canRoll ? modifiers.rollMode : null, tag => elements.deathTitle.appendChild(tag));
    }

    if (elements.deathHelp) {
      if (sacrificed) {
        elements.deathHelp.innerHTML = "<em>If he dies, he dies.</em>";
      } else if (session.combatState.deathSaveStable) {
        elements.deathHelp.textContent = "目前為穩定且昏迷；受到傷害會解除穩定並增加 1 次死亡豁免失敗。";
      } else {
        const revival = modifiers.defyDeath ? "原骰 18 至 20" : "20";
        const rollHint = withAdvantage ? "可擲兩顆取高" : "可擲兩顆取低";
        const notes = [
          modifiers.bonus ? `豁免加值 ${globalScope.formatSignedValue(modifiers.bonus)}（${modifiers.bonusSources.join("、")}）` : "",
          modifiers.minimum ? `${modifiers.minimumSources.join("、")}：原骰 ${modifiers.minimum - 1} 以下改為 ${modifiers.minimum}` : "",
          modifiers.rollMode ? `有${ROLL_MODE_WORDS[modifiers.rollMode.mode]}：${modifiers.rollMode.sources.join("、")}（${rollHint}）` : ""
        ].filter(Boolean);
        elements.deathHelp.textContent =
          `目前為昏迷；死亡豁免 10+ 成功，1＝2 次失敗，${revival}＝恢復 1 HP。${notes.length ? `${notes.join("；")}。` : ""}`;
      }
    }

    elements.deathSaves
      .querySelectorAll(
        "[data-death-save-kind]"
      )
      .forEach((button) => {
        const kind =
          button.dataset
            .deathSaveKind;

        const slot =
          Number(
            button.dataset
              .deathSaveSlot
          );

        const count =
          kind === "success"
            ? session.combatState
                .deathSaveSuccesses
            : session.combatState
                .deathSaveFailures;

        const pressed =
          slot <= count;

        const kindLabel =
          kind === "success"
            ? "成功"
            : "失敗";

        button.disabled =
          sacrificed
          || session.combatState
            .deathSaveStable;

        button.setAttribute(
          "aria-disabled",
          String(button.disabled)
        );

        button.setAttribute(
          "aria-pressed",
          String(pressed)
        );

        button.setAttribute(
          "aria-label",
          `死亡豁免${kindLabel}第 ${slot} 格，${pressed ? "已記錄" : "未記錄"}`
        );
      });

    elements.stable.disabled =
      sacrificed;

    elements.stable.setAttribute(
      "aria-disabled",
      String(sacrificed)
    );

    elements.stable.setAttribute(
      "aria-pressed",
      String(
        session.combatState.deathSaveStable
      )
    );

    elements.stable.classList.toggle(
      "is-active",
      session.combatState.deathSaveStable
    );

    elements.deathReset.disabled =
      false;

    elements.deathReset.setAttribute(
      "aria-disabled",
      "false"
    );
  }

  function cacheElements() {
    Object.assign(
      elements,
      {
        modeToggle:
          document.getElementById(
            "tabletop-mode-toggle"
          ),

        returnToSheet:
          document.getElementById(
            "tabletop-return-to-sheet"
          ),

        sheetTabs:
          document.querySelector(
            "#sheet-tabs-row .tabs"
          ),

        tabletopMode:
          document.getElementById(
            "tabletop-mode"
          ),

        inventoryHeadingTools:
          document.getElementById(
            "inventory-heading-tools"
          ),

        inventoryHeadingSheetMount:
          document.getElementById(
            "inventory-heading-sheet-mount"
          ),

        inventoryHeadingTabletopMount:
          document.getElementById(
            "inventory-heading-tabletop-mount"
          ),

        inventoryPanel:
          document.getElementById(
            "inventory-panel"
          ),

        gearNotesField:
          document.getElementById(
            "gear-notes-field"
          ),

        gearNotesSheetMount:
          document.getElementById(
            "gear-notes-sheet-mount"
          ),

        gearNotesTabletopMount:
          document.getElementById(
            "tabletop-gear-notes-mount"
          ),

        inventoryActions:
          document.getElementById(
            "inventory-actions"
          ),

        classExtra:
          document.getElementById(
            "class-extra"
          ),

        classExtraSheetMount:
          document.getElementById(
            "class-extra-sheet-mount"
          ),

        classExtraTabletopMount:
          document.getElementById(
            "tabletop-class-extra-mount"
          ),

        skillExtra:
          document.getElementById(
            "skill-extra"
          ),

        skillExtraSheetMount:
          document.getElementById(
            "skill-extra-sheet-mount"
          ),

        skillExtraTabletopMount:
          document.getElementById(
            "tabletop-skill-extra-mount"
          ),

        spellNotes:
          document.getElementById(
            "spell-notes"
          ),

        spellNotesSheetMount:
          document.getElementById(
            "spell-notes-sheet-mount"
          ),

        spellNotesTabletopMount:
          document.getElementById(
            "tabletop-spell-notes-mount"
          ),

        tabletopTabs:
          Array.from(document.querySelectorAll("[data-tabletop-tab]")),

        tabletopPrimaryTabs:
          document.querySelector(".tabletop-primary-tabs"),

        tabletopPanels:
          Array.from(document.querySelectorAll("[data-tabletop-panel]")),

        characterSummary:
          document.getElementById(
            "tabletop-character-summary"
          ),

        characterName:
          document.getElementById(
            "tabletop-title"
          ),

        sheetCharacterName:
          document.getElementById(
            "character-name-display"
          ),

        ac:
          document.getElementById(
            "tabletop-ac"
          ),

        initiative:
          document.getElementById(
            "tabletop-initiative"
          ),

        speed:
          document.getElementById(
            "tabletop-speed"
          ),

        passivePerception:
          document.getElementById(
            "tabletop-passive-perception"
          ),

        overviewWarnings: document.getElementById("tabletop-overview-warnings"),

        overviewRuleSection:
          document.getElementById(
            "tabletop-overview-rule-summary-section"
          ),

        overviewRuleSummary:
          document.getElementById(
            "tabletop-overview-rule-summary"
          ),

        abilityModifiers:
          document.getElementById(
            "tabletop-ability-modifiers"
          ),

        savingThrows:
          document.getElementById(
            "tabletop-saving-throw-values"
          ),

        savingThrowNote: document.getElementById("tabletop-saving-throw-note"),
        skillsPassive: document.getElementById("tabletop-skills-passive-perception"),
        skillsWarnings: document.getElementById("tabletop-skills-warnings"),
        proficiencies: document.getElementById("tabletop-proficiencies"),
        languages: document.getElementById("tabletop-languages"),
        tools: document.getElementById("tabletop-tools"),

        statEffectNote: document.getElementById("tabletop-stat-effect-note"),

        defenseSection:
          document.getElementById(
            "tabletop-defense-summary-section"
          ),

        defenseSummary:
          document.getElementById(
            "tabletop-defense-summary"
          ),

        spellRuleSection:
          document.getElementById(
            "tabletop-spell-rule-summary-section"
          ),

        spellRuleSummary:
          document.getElementById(
            "tabletop-spell-rule-summary"
          ),

        resourceRuleSection: document.getElementById("tabletop-resource-rule-summary-section"),
        resourceRuleSummary: document.getElementById("tabletop-resource-rule-summary"),

        skillValues:
          document.getElementById(
            "tabletop-skill-values"
          ),

        currentHp:
          document.getElementById(
            "tabletop-current-hp"
          ),

        maximumHp:
          document.getElementById(
            "tabletop-maximum-hp"
          ),

        temporaryHp:
          document.getElementById(
            "tabletop-temporary-hp"
          ),

        currentHpSource:
          document.getElementById(
            "hp"
          ),

        maximumHpSource:
          document.getElementById(
            "hp-display"
          ),

        lifeForm:
          document.getElementById(
            "tabletop-life-form"
          ),

        lifeAmount:
          document.getElementById(
            "tabletop-life-amount"
          ),

        lifeError:
          document.getElementById(
            "tabletop-life-error"
          ),

        temporaryHpForm:
          document.getElementById(
            "tabletop-temporary-hp-form"
          ),

        temporaryHpToggle:
          document.getElementById(
            "tabletop-temporary-hp-toggle"
          ),

        temporaryHpInput:
          document.getElementById(
            "tabletop-temporary-hp-input"
          ),

        temporaryHpError:
          document.getElementById(
            "tabletop-temporary-hp-error"
          ),

        undo:
          document.getElementById(
            "tabletop-undo"
          ),

        liveStatus:
          document.getElementById(
            "tabletop-live-status"
          ),

        activeConditions:
          document.getElementById(
            "tabletop-active-conditions"
          ),

        conditionManage:
          document.getElementById(
            "tabletop-condition-manage"
          ),

        deathSaves:
          document.getElementById(
            "tabletop-death-saves"
          ),

        deathEyebrow:
          document.querySelector(
            "#tabletop-death-saves .tabletop-danger-eyebrow"
          ),

        deathTitle:
          document.getElementById(
            "tabletop-death-title"
          ),

        deathHelp:
          document.querySelector(
            "#tabletop-death-saves .tabletop-field-help"
          ),

        stable:
          document.getElementById(
            "tabletop-death-stable"
          ),

        deathReset:
          document.getElementById(
            "tabletop-death-reset"
          ),

        conditionModal:
          document.getElementById(
            "tabletop-condition-modal"
          ),

        conditionForm:
          document.getElementById(
            "tabletop-condition-form"
          ),

        conditionClose:
          document.getElementById(
            "tabletop-condition-close"
          ),

        conditionCancel:
          document.getElementById(
            "tabletop-condition-cancel"
          ),

        conditionOptions:
          document.getElementById(
            "tabletop-condition-options"
          ),

        exhaustionInput:
          document.getElementById(
            "tabletop-exhaustion-level"
          ),

        conditionDescription:
          document.getElementById(
            "tabletop-condition-description"
          ),

        conditionError:
          document.getElementById(
            "tabletop-condition-error"
          )
      }
    );
    elements.proficiencies?.addEventListener("toggle", renderProficiencies);
  }

  return {
    createDefenseSummaryItem, getHintGroupKey, getTabletopRollModes, getConcentrationRollModeEntry,
    hasCompleteSkillData, renderSheetCharacterName, renderSummary, renderKeyStats, withHpTween,
    renderHealth, renderConditions, renderDroppedHands, renderDeathSaves, cacheElements
  };
};
