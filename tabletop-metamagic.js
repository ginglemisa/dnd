// 超魔法與施法流程的銜接。選項取自術士內容檔附錄的 metamagic 與玩家的自創超魔法，術法點沿用跑團資源。
// 施法視窗選用的選項跟法術位一起扣，強效與追蹤法術看到擲骰結果後才扣。
(function attachTabletopMetamagic(globalScope) {
  "use strict";

  const POINTS = Object.freeze({ resourceKey: "sorcerer-sorcery-points", classEffect: true });
  const INNATE_SORCERY = "sorcerer-innate-sorcery";
  const TRANSMUTABLE = Object.freeze(["acid", "cold", "fire", "lightning", "poison", "thunder"]);
  // 看到擲骰結果才決定，也不占用施法時的選用名額。
  const AFTER_ROLL = new Set(["empowered", "seeking"]);
  const DAY_MINUTES = 24 * 60;
  const UNIT_MINUTES = Object.freeze({ rounds: 0.1, minutes: 1, hours: 60, days: DAY_MINUTES });
  const RANGE_UNITS = Object.freeze({ feet: "呎", miles: "英里" });
  // 規則沒有明講能不能搭配的來源，仍開放選用，由 DM 裁定。
  const SOURCE_NOTICES = Object.freeze({
    scroll: "卷軸施法可能會影響超魔法的運作，請詢問 DM 是否適用。",
    item: "魔法物品施法要看文字裁定，敘述如果是產生魔法效果而非自身施放法術，有可能不能搭配超魔法，請詢問 DM。"
  });
  const SHORT_TEXT = 90;
  const PAID_MATERIAL = /\bGP\b|\bSP\b|\bCP\b|消耗/u;

  function element(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const damageLabel = type => globalScope.SpellCatalog.damageTypeLabels[type] || type;
  const sorcererLevel = () => globalScope.getCharacterClassLevel?.("sorcerer", null, { blank: 0 }) || 0;
  const hasFeature = id => Boolean(globalScope.hasClassFeature?.("sorcerer", id, sorcererLevel()));
  const isInnateSorceryActive = () => Boolean(globalScope.TabletopMode?.isStateActive?.(INNATE_SORCERY));

  function getKnownOptions() {
    if (typeof metamagicOptions === "undefined" || sorcererLevel() < 2) return [];
    const names = new Set(Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]:checked"),
      input => input.dataset.metamagicName));
    return metamagicOptions.filter(option => option.metamagic && names.has(option.name)).concat(getUserOptions());
  }

  // 自創超魔法和內建選項共用名額與術法點。能不能用在這個法術由玩家依說明判斷，骰式或結算在施法後執行。
  function getUserOptions() {
    return (globalScope.UserContent?.getActiveMetamagicOptions?.() || []).map(option => {
      const text = globalScope.UserContent.getClassOptionTabletopText(option.id).trim();
      const short = text.length <= SHORT_TEXT && !text.includes("\n");
      return { metamagic: option.id, name: option.name, cost: option.cost, user: true, fullText: short ? "" : text,
        note: short ? text.replace(/([^。！？…])$/u, "$1。") : "效果與限制見完整說明。", rolls: Boolean(option.dice || option.resolution?.length) };
    });
  }

  const getSource = castResult => castResult.storedSpell ? "item" : castResult.method;

  function createSourceNotice(source) {
    if (!Object.hasOwn(SOURCE_NOTICES, source)) return null;
    const notice = element("p", "tabletop-cast-metamagic__warning", SOURCE_NOTICES[source]);
    notice.setAttribute("role", "note");
    return notice;
  }

  function getPoints() {
    const pool = globalScope.TabletopActions?.getActionResourceState?.(POINTS);
    return pool ? { remaining: pool.remaining, maximum: pool.maximum } : { remaining: 0, maximum: 0 };
  }

  // 術法化身只在天生術法生效時放寬成兩個。
  const getLimit = () => isInnateSorceryActive() && hasFeature("sorcerer-sorcery-incarnate") ? 2 : 1;
  // 每回合一次由玩家確認，網站不推測回合。
  const canUseFree = () => isInnateSorceryActive() && hasFeature("sorcerer-arcane-apotheosis");

  function getCharismaCount() {
    const score = globalScope.getEffectiveAbilityValue?.("cha", globalScope.TabletopMode?.getMagicEffects?.() || undefined);
    return Math.max(1, globalScope.calculateAbilityModifier?.(score || 10) || 0);
  }

  function spendPoints(cost) {
    if (!cost) return true;
    const { remaining, maximum } = getPoints();
    return remaining >= cost && globalScope.TabletopMode.setBuiltInResourceSpent(POINTS.resourceKey, maximum - remaining + cost, maximum);
  }

  function formatMinutes(minutes) {
    if (minutes < 1) return `${Math.round(minutes * 10)} 輪`;
    return minutes % 60 ? `${minutes} 分鐘` : `${minutes / 60} 小時`;
  }

  // 法術目前的持續時間（分鐘）。回傳 undefined 表示自創法術的自填文字，須由玩家判斷。
  function getMinutes({ traits, concentrationHours, effectiveLevel, durationMinutes }) {
    if (durationMinutes) return durationMinutes;
    if (concentrationHours) {
      const tier = Math.max(...Object.keys(concentrationHours).map(Number).filter(level => level <= effectiveLevel));
      if (concentrationHours[tier]) return concentrationHours[tier] * 60;
    }
    const { duration } = traits;
    if (duration === undefined || duration === "special") return undefined;
    if (typeof duration === "string") return 0;
    const unit = Object.keys(UNIT_MINUTES).find(key => duration[key]);
    return duration[unit] * UNIT_MINUTES[unit];
  }

  const allow = note => ({ ok: true, note });
  const reject = reason => ({ ok: false, reason });

  // 回傳這次施法能不能用某個選項。資料能確定的才擋下，其餘說明條件，讓玩家判斷。
  const RULES = Object.freeze({
    careful({ traits }) {
      return traits.hasSave === false ? reject("不要求豁免")
        : allow(`指定最多 ${getCharismaCount()} 個其他生物，對抗這個法術的豁免自動成功。成功原本仍受一半傷害時，改為不受傷害。`);
    },
    distant({ traits }) {
      const { range } = traits;
      if (range === undefined) return allow("射程加倍。射程為觸及時改為 30 呎。");
      if (range === "touch") return allow("射程由觸及改為 30 呎。");
      const unit = typeof range === "object" && Object.keys(RANGE_UNITS).find(key => range[key]);
      if (!unit || (unit === "feet" && range.feet < 5)) return reject("射程不是觸及或 5 呎以上");
      return allow(`射程由 ${range[unit]} ${RANGE_UNITS[unit]}增至 ${range[unit] * 2} ${RANGE_UNITS[unit]}。`);
    },
    extended(context) {
      const minutes = getMinutes(context);
      const focus = context.concentration ? "維持專注的豁免有優勢。" : "";
      if (minutes === undefined) return allow("持續時間至少 1 分鐘時加倍，最長 24 小時。" + focus);
      if (minutes < 1) return reject("持續時間不到 1 分鐘");
      const doubled = Math.min(DAY_MINUTES, minutes * 2);
      if (doubled > minutes) return allow(`持續時間由 ${formatMinutes(minutes)}增至 ${formatMinutes(doubled)}。${focus}`);
      return focus ? allow("持續時間已達 24 小時。" + focus) : reject("持續時間已達 24 小時");
    },
    heightened({ traits, castEffects }) {
      if (castEffects?.includes("saveDisadvantage")) return reject("所有目標的豁免已有劣勢");
      return traits.hasSave === false ? reject("不要求豁免") : allow("選擇其中 1 個目標，它對抗這個法術的豁免都有劣勢。");
    },
    quickened({ traits, methodId = "", castEffects }) {
      if (castEffects?.includes("quickCast")) return reject("已改為附贈動作");
      if (methodId === "ritual") return reject("儀式施法另加 10 分鐘");
      if (methodId.startsWith("state-") || methodId === "feature-cleric-divine-intervention") return reject("這種方式另有指定動作");
      if (traits.castingTimes && !traits.castingTimes.includes("action")) return reject("施法時間不是動作");
      return allow("改用附贈動作施放。這個回合若已施放過 1 環以上的法術就不能使用，使用後也不能再施放。");
    },
    subtle({ traits, noComponents, noMaterial, material = "" }) {
      const parts = noComponents ? [] : traits.components.filter(part => part !== "M" || !noMaterial);
      const paid = parts.includes("M") && PAID_MATERIAL.test(material);
      const waived = parts.filter(part => part !== "M" || !paid).map(part => ({ V: "言語", S: "姿勢", M: "材料" })[part]);
      if (!waived.length) return reject("沒有可免除的成分");
      return allow(`無須${waived.join("、")}成分。${paid ? `仍需備妥材料：${material}。` : ""}`);
    },
    transmuted({ damageTypes }) {
      if (!damageTypes) return allow("法術若造成強酸、冷凍、火焰、閃電、毒素或雷鳴傷害，可改成其中另一種。");
      return damageTypes.some(type => TRANSMUTABLE.includes(type)) ? allow("改變一種元素傷害的類型。") : reject("沒有可轉化的傷害類型");
    },
    twinned({ traits, effectiveLevel }) {
      if (traits.upcastTargets === false) return reject("升環不會增加目標");
      return allow(traits.upcastTargets ? `有效環階由 ${effectiveLevel} 環提高為 ${effectiveLevel + 1} 環，依升環效果增加目標。`
        : "法術能藉升環增加目標時，有效環階提高 1 環。");
    }
  });

  const evaluate = (option, context) => option.user ? allow(option.note) : RULES[option.metamagic]?.(context) || reject("無法用於施法");

  /**
   * 施法視窗的超魔法欄。context 由呼叫端依目前的施法方式提供，每次改選後以 update 重算。
   * 沒有可用選項時欄位隱藏，不影響原本的施法流程。source 是 scroll 或 item 時，在選項上方提醒詢問 DM。
   */
  function createControl(onChange, { source = "" } = {}) {
    const root = element("fieldset", "tabletop-cast-form__methods tabletop-cast-metamagic");
    const selected = new Set();
    let options = [];
    let free = false;
    let from = "";
    let to = "";
    // 每次改選都會重畫，沿用同一個節點才能保留展開狀態。
    const fullTexts = new Map();

    function addFullText({ metamagic, name, fullText }) {
      if (!fullTexts.has(metamagic)) {
        const details = element("details", "tabletop-cast-metamagic__more");
        details.append(element("summary", "", `${name}完整說明`), element("p", "", fullText));
        fullTexts.set(metamagic, details);
      }
      root.append(fullTexts.get(metamagic));
    }

    const picks = () => options.filter(({ option }) => selected.has(option.metamagic));
    function costOf(items, waived = free) {
      const costs = items.map(({ option }) => option.cost);
      // 免除一個選項時，省下最多點數的那個。
      return costs.reduce((sum, cost) => sum + cost, 0) - (waived && costs.length ? Math.max(...costs) : 0);
    }

    // 呼叫端改選後會重畫，有的連同整個視窗內容。焦點放回同一個選項，鍵盤才能接著操作。
    function changed(key) {
      onChange();
      Array.from(root.querySelectorAll("input, select")).find(input =>
        (input.dataset.castMetamagic || input.getAttribute("aria-label")) === key)?.focus({ preventScroll: true });
    }

    function addChoice(key, name, detail, { checked, disabled, change }) {
      const label = element("label", "tabletop-cast-form__choice tabletop-cast-metamagic__choice");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.stateTransient = "true";
      input.dataset.castMetamagic = key;
      input.checked = checked;
      input.disabled = disabled;
      input.addEventListener("change", () => { change(input.checked); changed(key); });
      const copy = element("span", "tabletop-cast-metamagic__copy");
      copy.append(element("span", "", name), element("small", "", detail));
      label.append(input, copy);
      root.append(label);
    }

    function addTypeSelect(label, types, value, change) {
      const field = element("label", "tabletop-cast-form__field");
      const select = document.createElement("select");
      select.dataset.stateTransient = "true";
      select.setAttribute("aria-label", label);
      types.forEach(type => select.add(new Option(damageLabel(type), type)));
      select.value = value;
      select.addEventListener("change", () => { change(select.value); changed(label); });
      field.append(element("span", "", label), select);
      root.append(field);
    }

    function update(context) {
      const known = getKnownOptions();
      const checks = known.filter(option => !AFTER_ROLL.has(option.metamagic)).map(option => ({ option, ...evaluate(option, context) }));
      options = checks.filter(check => check.ok);
      for (const key of [...selected]) if (!options.some(({ option }) => option.metamagic === key)) selected.delete(key);
      const sources = (context.damageTypes || []).filter(type => TRANSMUTABLE.includes(type));
      if (!sources.includes(from)) from = sources[0] || "";
      if (!TRANSMUTABLE.includes(to) || to === from) to = TRANSMUTABLE.find(type => type !== from);
      if (!canUseFree()) free = false;

      const { remaining } = getPoints();
      const available = Math.max(0, remaining - (context.reservedPoints || 0));
      const limit = getLimit();
      while (selected.size > limit) selected.delete([...selected].pop());
      root.replaceChildren();
      root.hidden = !options.length;
      if (root.hidden) return;
      const balance = context.reservedPoints ? `扣除施法費用後可用 ${available} 點` : `術法點剩 ${remaining}`;
      root.append(element("legend", "", `超魔法（${balance}，${limit === 2 ? "最多選 2 個" : "限選 1 個"}）`));
      const notice = createSourceNotice(source);
      if (notice) root.append(notice);
      if (canUseFree()) addChoice("free", "奧術昇華", "這次選的超魔法中，1 個不消耗術法點。自己的回合限 1 次。", {
        checked: free, disabled: false, change: value => { free = value; }
      });
      for (const item of options) {
        const { metamagic, name, cost } = item.option;
        const checked = selected.has(metamagic);
        const short = costOf(checked ? picks() : [...picks(), item]) > available;
        addChoice(metamagic, `${name}（${cost} 點）`, short ? "術法點不足。" : item.note, {
          checked, disabled: !checked && (short || selected.size >= limit),
          change: value => { if (value) selected.add(metamagic); else selected.delete(metamagic); }
        });
        if (item.option.fullText) addFullText(item.option);
        if (metamagic !== "transmuted" || !checked || !from) continue;
        if (sources.length > 1) addTypeSelect("要改變的傷害類型", sources, from, value => { from = value; });
        addTypeSelect("轉化後的傷害類型", TRANSMUTABLE.filter(type => type !== from), to, value => { to = value; });
      }
      const excluded = checks.filter(check => !check.ok);
      if (excluded.length) root.append(element("small", "tabletop-cast-metamagic__note",
        "這次不適用：" + excluded.map(({ option, reason }) => `${option.name}（${reason}）`).join("、") + "。"));
    }

    function read() {
      const items = picks();
      if (!items.length) return null;
      const highest = free ? items.reduce((best, item) => item.option.cost > best.option.cost ? item : best) : null;
      return Object.freeze({
        keys: Object.freeze(items.map(({ option }) => option.metamagic)),
        names: Object.freeze(items.map(({ option }) => option.name)),
        notes: Object.freeze(items.map(({ option, note }) => Object.freeze({ name: option.name,
          note: option.metamagic === "transmuted" && from ? `${damageLabel(from)}傷害改為${damageLabel(to)}傷害。` : note }))),
        cost: costOf(items), freeName: highest?.option.name || "",
        levelBonus: selected.has("twinned") ? 1 : 0,
        userRolls: Object.freeze(items.filter(({ option }) => option.rolls).map(({ option }) => Object.freeze({ id: option.metamagic, name: option.name }))),
        ...(selected.has("transmuted") && from ? { transmute: Object.freeze({ from, to }) } : {})
      });
    }

    return { element: root, update, read };
  }

  // 按下施法時重讀。extraCost 是同一次施法另外要扣的術法點。
  function getSpendError(selection, extraCost = 0) {
    if (!selection) return "";
    if (selection.keys.length > getLimit() || (selection.freeName && !canUseFree())) return "天生術法的狀態已變更，請重新選擇超魔法。";
    if (selection.cost + extraCost > getPoints().remaining) return "術法點不足，請重新選擇超魔法。";
    for (const { id, name } of selection.userRolls) {
      const error = globalScope.TabletopActions.getMetamagicRollError(id);
      if (error) return name + "：" + error;
    }
    return "";
  }

  // 呼叫端已扣完施法資源。術法點和法術位在同一次確認中扣用。
  function applyToCast(castResult, selection) {
    if (!selection) return castResult;
    if (!spendPoints(selection.cost)) {
      globalScope.AppDialog?.notify(`施法已完成，但無法扣除 ${selection.cost} 點術法點，請到資源頁手動調整。`, { tone: "warning" });
    }
    // 接在施法本身的消耗後面，不耗資源的戲法只列術法點。
    const base = castResult.resourceLabel === "不消耗資源" ? "" : castResult.resourceLabel || "";
    const points = selection.cost && `${selection.cost} 點術法點`;
    const paid = [points && (/(?:^|，)消耗 [^，]*$/u.test(base) ? `${base}、${points}` : [base, `消耗 ${points}`].filter(Boolean).join("，")) || base,
      selection.freeName && `奧術昇華免除${selection.freeName}的消耗`].filter(Boolean);
    return Object.freeze({
      ...castResult,
      effectiveLevel: castResult.effectiveLevel + selection.levelBonus,
      resourceLabel: paid.join("，"),
      metamagic: selection,
      ...(selection.transmute ? { transmute: selection.transmute } : {}),
      ...(selection.keys.includes("extended") ? { extended: true } : {})
    });
  }

  const describe = selection => selection ? selection.notes.map(({ name, note }) => `${name}：${note}`).join("") : "";

  // ── 擲骰之後：強效法術、追蹤法術，以及「擲出指定點數可再擲一顆」的法術 ──

  const signed = value => `${value < 0 ? "−" : "+"} ${Math.abs(value)}`;

  // 一筆傷害擲骰的原骰與加值。後續重擲與追加骰都改這份資料，再重算總值。
  function readDamageRow(entry) {
    const { row, result } = entry;
    if (!result?.terms?.length || row.kind !== "damage" || row.target === "self") return null;
    const dice = result.terms.flatMap(term => term.type === "dice" && term.sign > 0
      ? term.values.map(value => ({ value, sides: term.sides })) : []);
    if (!dice.length) return null;
    const flat = result.terms.reduce((sum, term) => sum + (term.type === "modifier" ? term.value
      : term.sign < 0 ? -term.values.reduce((total, value) => total + value, 0) : 0), 0);
    return { entry, row, dice, flat, added: 0 };
  }

  function damageTotal({ row, dice, flat }) {
    const raw = Math.max(row.min ?? 0, dice.reduce((sum, die) => sum + die.value, flat));
    return row.halveOnMiss ? Math.floor(raw / 2) : raw;
  }

  function describeTotals(rows) {
    return rows.map((item, index) => {
      const { row, dice, flat } = item;
      const total = damageTotal(item);
      const equation = dice.map(die => die.value).join(" + ") + (flat ? ` ${signed(flat)}` : "");
      let half = "";
      if (row.onSuccess === "half") {
        const both = total + (row.sharePreviousSave && index ? damageTotal(rows[index - 1]) : 0);
        half = `${both === total ? "" : `，兩項合計 ${both}`}，豁免成功減半為 ${Math.floor(both / 2)}`;
      } else if (row.onMiss === "half") half = `，未命中減半為 ${Math.floor(total / 2)}`;
      return `${row.label}：${equation} = ${total}${row.halveOnMiss ? "（未命中減半）" : ""}${half}`;
    });
  }

  // 有優劣勢時只重擲較低的一顆。與保留的較高骰依原優劣勢取高或取低。
  function readAttack({ row, result }) {
    if (row.check !== "attack" || !result?.values?.length) return null;
    // 重擲只換 d20，祝福術等加骰留在加值裡。
    const kept = result.keptValue ?? null;
    const modifier = result.total - (kept ?? result.values[0]);
    const low = result.keepLowest === true;
    return { row, kept: low ? Math.max(...result.values) : kept, low, modifier, total: result.total };
  }

  const findOption = key => getKnownOptions().find(option => option.metamagic === key);

  function rerollAttack(attack, spellName) {
    const result = globalScope.DiceRoller.roll({ count: 1, sides: 20, label: `${spellName}｜追蹤法術重擲`, notify: false });
    if (!result) return null;
    const die = attack.kept === null ? result.total : (attack.low ? Math.min : Math.max)(attack.kept, result.total);
    const total = die + attack.modifier;
    return { total, die, values: [die], modifier: attack.modifier,
      equation: `重擲 ${result.total}${attack.kept === null ? "" : `，與保留的 ${attack.kept} ${attack.low ? "取低" : "取高"}`}，${die} ${signed(attack.modifier)} = ${total}` };
  }

  // 同一次施法只能各用一次。支付前重讀術法點與天生術法，避免視窗開著時狀態已改變。
  function createPayment(option, castResult) {
    return {
      canPay: free => free ? canUseFree() && !castResult.metamagic?.freeName : getPoints().remaining >= option.cost,
      pay: free => Boolean(findOption(option.metamagic)) && (free ? canUseFree() : spendPoints(option.cost))
    };
  }

  function addPaymentButtons(panel, option, castResult, run) {
    const payment = createPayment(option, castResult);
    const actions = element("div", "tabletop-spell-followup__actions");
    const buttons = [];
    const add = (label, free) => {
      const button = element("button", "tabletop-compact-button", label);
      button.type = "button";
      button.addEventListener("click", () => {
        if (!payment.canPay(free) || !run.ready()) return;
        if (!payment.pay(free)) {
          globalScope.AppDialog.notify("術法點或能力已變更，這次沒有使用。", { tone: "warning" });
          return;
        }
        run.use();
        // 操作按鈕用完就收起，焦點移到標題，鍵盤仍能繼續操作或關閉視窗。
        panel.querySelector("summary").focus({ preventScroll: true });
      });
      buttons.push({ button, free });
      actions.append(button);
    };
    add(`花 ${option.cost} 點重擲`, false);
    if (payment.canPay(true)) add("奧術昇華，免消耗", true);
    panel.append(actions);
    return () => {
      actions.hidden = run.used();
      buttons.forEach(({ button, free }) => { button.disabled = !run.ready() || !payment.canPay(free); });
    };
  }

  // 已把自創超魔法的結算按鈕放進施法結果的選擇。沒有結果視窗的法術改在施法後直接結算。
  const offeredRolls = new WeakSet();

  function addUserRolls(root, selection) {
    offeredRolls.add(selection);
    for (const { id, name } of selection.userRolls) {
      const row = element("div", "tabletop-spell-followup__user");
      const button = element("button", "tabletop-compact-button", `結算${name}`);
      const status = element("span");
      status.setAttribute("role", "status");
      button.type = "button";
      button.addEventListener("click", async () => {
        // 用過仍保留焦點，鍵盤可繼續操作或關閉視窗。
        if (button.getAttribute("aria-disabled") === "true") return;
        button.setAttribute("aria-disabled", "true");
        const { ok, text } = await globalScope.TabletopActions.resolvePaidMetamagic(id, button, { inline: true });
        if (ok) status.textContent = text || "已結算。";
        else button.removeAttribute("aria-disabled");
      });
      row.append(button, status);
      root.append(row);
    }
  }

  async function resolveUserRolls(castResult, trigger) {
    const selection = castResult?.metamagic;
    if (!selection?.userRolls.length || offeredRolls.has(selection)) return;
    offeredRolls.add(selection);
    for (const { id } of selection.userRolls) await globalScope.TabletopActions.resolvePaidMetamagic(id, trigger);
  }

  /**
   * 法術擲骰結果下方的後續操作，沒有適用項目時回傳 null。
   * entries 是 [{ row, result }]。staged 表示攻擊已逐次判定，追蹤法術另在未命中時詢問。
   */
  function createRollFollowup(entries, { spellName, castResult, bonusDieLimit = 0, staged = false, onTotal, onDamageTotals } = {}) {
    const userRolls = castResult.metamagic?.userRolls.length;
    // 擲骰停用時沒有原骰可改，只保留自創選項的結算。
    if (!globalScope.DiceRoller?.isEnabled?.()) {
      if (!userRolls) return null;
      entries = [];
    }
    const rows = entries.map(readDamageRow).filter(Boolean);
    const attacks = staged ? [] : entries.map(readAttack).filter(Boolean);
    const empowered = rows.length && findOption("empowered");
    const seeking = attacks.length && findOption("seeking");
    const bonusRows = rows.filter(({ row }) => row.bonusDieOn);
    const root = element("section", "tabletop-spell-followup");
    const totals = element("ul", "tabletop-spell-followup__totals");
    totals.setAttribute("aria-live", "polite");
    totals.tabIndex = -1;
    totals.hidden = true;
    const refreshers = [];
    const refresh = () => refreshers.forEach(run => run());
    const showTotals = () => {
      totals.hidden = false;
      totals.replaceChildren(...describeTotals(rows).map(line => element("li", "", line)));
      if (rows.length === 1) onTotal?.(damageTotal(rows[0]));
      // 同一法術可有多筆相同的傷害列，依各次擲骰更新後續選項。
      onDamageTotals?.(new Map(rows.map(item => [item.entry, damageTotal(item)])));
      refresh();
    };

    if (bonusRows.length && bonusDieLimit > 0) {
      const button = element("button", "tabletop-compact-button");
      button.type = "button";
      const pending = item => Math.min(bonusDieLimit - item.added,
        item.dice.filter(die => die.value === item.row.bonusDieOn).length - item.added);
      const total = () => bonusRows.reduce((sum, item) => sum + Math.max(0, pending(item)), 0);
      button.addEventListener("click", () => {
        for (const item of bonusRows) {
          const count = pending(item);
          if (count < 1) continue;
          const { sides } = item.dice[0];
          const result = globalScope.DiceRoller.rollExpression(`${count}d${sides}`, { label: `${spellName}｜追加傷害骰`, notify: false });
          if (!result) return;
          item.dice.push(...result.values.map(value => ({ value, sides })));
          item.added += count;
        }
        showTotals();
        if (button.hidden) totals.focus({ preventScroll: true });
      });
      refreshers.push(() => {
        const count = total();
        button.hidden = !count;
        button.textContent = `擲出 ${bonusRows[0].row.bonusDieOn}，追加 ${count}d${bonusRows[0].dice[0].sides}`;
      });
      root.append(button);
    }

    if (userRolls) addUserRolls(root, castResult.metamagic);
    const notice = (empowered || seeking) && createSourceNotice(getSource(castResult));
    if (notice) root.append(notice);

    if (empowered) {
      const limit = getCharismaCount();
      const panel = element("details", "tabletop-spell-followup__panel");
      const picked = new Set();
      let used = false;
      const summary = element("summary", "", empowered.name);
      const list = element("div", "tabletop-spell-followup__rows");
      const note = element("p", "", `選擇最多 ${limit} 顆傷害骰重擲，必須採用新結果。`);
      panel.append(summary, note, list);
      const run = {
        used: () => used,
        ready: () => !used && picked.size > 0 && globalScope.DiceRoller.isEnabled(),
        use() {
          const bySides = new Map();
          for (const die of picked) bySides.set(die.sides, [...(bySides.get(die.sides) || []), die]);
          for (const [sides, dice] of bySides) {
            const result = globalScope.DiceRoller.rollExpression(`${dice.length}d${sides}`, { label: `${spellName}｜強效法術重擲`, notify: false });
            result.values.forEach((value, index) => { dice[index].value = value; });
          }
          used = true;
          picked.clear();
          summary.textContent = `${empowered.name}（已使用）`;
          note.textContent = "已採用重擲結果，新總值列在下方。";
          list.hidden = true;
          showTotals();
        }
      };
      const updateButtons = addPaymentButtons(panel, empowered, castResult, run);
      refreshers.push(() => {
        const focused = list.contains(document.activeElement) ? Number(document.activeElement.dataset.die) : -1;
        let index = 0;
        list.replaceChildren(...rows.map(({ row, dice }) => {
          const group = element("div", "tabletop-spell-followup__dice");
          group.setAttribute("role", "group");
          group.setAttribute("aria-label", row.label);
          if (rows.length > 1) group.append(element("span", "tabletop-spell-followup__label", row.label));
          for (const die of dice) {
            const button = element("button", "tabletop-spell-followup__die", String(die.value));
            const checked = picked.has(die);
            button.type = "button";
            button.dataset.die = String(index++);
            button.setAttribute("aria-pressed", String(checked));
            button.setAttribute("aria-label", `d${die.sides} 擲出 ${die.value}`);
            button.disabled = !checked && picked.size >= limit;
            button.addEventListener("click", () => {
              if (checked) picked.delete(die); else picked.add(die);
              refresh();
            });
            group.append(button);
          }
          return group;
        }));
        list.querySelector(`[data-die="${focused}"]`)?.focus({ preventScroll: true });
        updateButtons();
      });
      root.append(panel);
    }

    if (seeking) {
      const panel = element("details", "tabletop-spell-followup__panel");
      const summary = element("summary", "", seeking.name);
      const note = element("p", "", "確認這次攻擊未命中後重擲 d20，必須採用新結果。"
        + (attacks.some(attack => attack.kept !== null) ? "有優勢時只重擲較低的那顆，再與保留的取高。" : ""));
      note.setAttribute("aria-live", "polite");
      panel.append(summary, note);
      let current = attacks[0];
      let used = false;
      let select = null;
      if (attacks.length > 1) {
        const field = element("label", "tabletop-cast-form__field");
        select = document.createElement("select");
        select.dataset.stateTransient = "true";
        attacks.forEach(({ row, total }, index) => select.add(new Option(`${row.label}（${total}）`, String(index))));
        select.addEventListener("change", () => { current = attacks[Number(select.value)]; });
        field.append(element("span", "", "未命中的攻擊"), select);
        panel.append(field);
      }
      const updateButtons = addPaymentButtons(panel, seeking, castResult, {
        used: () => used,
        ready: () => !used && globalScope.DiceRoller.isEnabled(),
        use() {
          const result = rerollAttack(current, spellName);
          used = true;
          if (select) select.disabled = true;
          summary.textContent = `${seeking.name}（已使用）`;
          note.textContent = `${result.equation}。命中時採用原本擲出的傷害。`;
          refresh();
        }
      });
      refreshers.push(updateButtons);
      root.append(panel);
    }

    if (!root.childElementCount) return null;
    root.append(totals);
    refresh();
    return root;
  }

  // 逐擊判定時，選定未命中後立刻詢問。回傳新的攻擊結果，不使用時回傳 null。
  function createMissHandler(spellName, castResult) {
    let used = false;
    return async ({ result, trigger }) => {
      const option = !used && findOption("seeking");
      const attack = option && globalScope.DiceRoller?.isEnabled?.() && readAttack({ row: { check: "attack" }, result });
      if (!attack) return null;
      const payment = createPayment(option, castResult);
      const choice = (payment.canPay(false) || payment.canPay(true)) && await globalScope.AppDialog.showContent({
        title: option.name, trigger, cancelLabel: "保留未命中",
        message: `${SOURCE_NOTICES[getSource(castResult)] || ""}攻擊總值 ${result.total}。重擲 d20，必須採用新結果。${attack.kept === null ? "" : attack.low ? "有劣勢時只重擲較低的那顆，再與保留的取低。" : "有優勢時只重擲較低的那顆，再與保留的取高。"}`,
        actions: [
          ...(payment.canPay(true) ? [{ value: "free", label: "奧術昇華，免消耗" }] : []),
          ...(payment.canPay(false) ? [{ value: "paid", label: `花 ${option.cost} 點重擲`, intent: "primary" }] : [])
        ]
      });
      if (!["free", "paid"].includes(choice)) return null;
      if (!payment.canPay(choice === "free") || !payment.pay(choice === "free")) {
        globalScope.AppDialog.notify("術法點或能力已變更，這次沒有重擲。", { tone: "warning" });
        return null;
      }
      used = true;
      return rerollAttack(attack, spellName);
    };
  }

  // 沒有任何選項可用時，戲法照舊直接施放，不多開一層視窗。
  const hasUsableOption = context => {
    const { remaining } = getPoints();
    return getKnownOptions().some(option => !AFTER_ROLL.has(option.metamagic)
      && (canUseFree() || option.cost <= remaining) && evaluate(option, context).ok);
  };

  globalScope.TabletopMetamagic = Object.freeze({
    isInnateSorceryActive, canUseFree, hasUsableOption, createControl, getSpendError, applyToCast, describe,
    createRollFollowup, createMissHandler, resolveUserRolls, formatMinutes, pointsKey: POINTS.resourceKey
  });
})(typeof window !== "undefined" ? window : globalThis);
