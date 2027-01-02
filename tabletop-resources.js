(function attachTabletopResources(globalScope) {
  "use strict";

  const CUSTOM_RESOURCE_MAX = 999;
  const elements = {};
  let initialized = false;
  let scheduledRender = 0;
  let restDialogOpen = false;

  function createElement(tagName, className = "", text = "") {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function createResourceMeter(current, maximum) {
    const safeMaximum = Math.max(1, Number(maximum) || 1);
    const safeCurrent = Math.min(safeMaximum, Math.max(0, Number(current) || 0));
    const meter = createElement("div", "tabletop-resource-meter");
    const fill = createElement("span", "tabletop-resource-meter__fill");
    meter.style.setProperty("--tabletop-resource-fill", `${(safeCurrent / safeMaximum) * 100}%`);
    meter.classList.toggle("is-empty", safeCurrent === 0);
    meter.classList.toggle("is-full", safeCurrent === safeMaximum);
    meter.setAttribute("aria-hidden", "true");
    meter.appendChild(fill);
    return meter;
  }

  function formatResourceAmount(current, maximum) {
    return `${current}／${maximum}`;
  }

  async function requestResourceValue({ label, current, maximum, trigger }) {
    if (typeof globalScope.AppDialog?.requestNumber !== "function") return false;
    return globalScope.AppDialog.requestNumber({
      title: `設定${label}`,
      message: "直接輸入目前剩餘的數值。",
      inputLabel: "目前值",
      value: current,
      min: 0,
      max: maximum,
      step: 1,
      integer: true,
      hint: `可輸入 0～${maximum}；最大值維持 ${maximum}。`,
      invalidMessage: `請輸入 0～${maximum} 的整數。`,
      cancelLabel: "取消",
      confirmLabel: "套用數值",
      trigger
    });
  }

  function dispatchCanonicalUpdate(control) {
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setCanonicalCheckbox(canonical, checked) {
    if (!(canonical instanceof HTMLInputElement) || canonical.disabled) return;
    canonical.checked = Boolean(checked);
    dispatchCanonicalUpdate(canonical);
  }

  function createResourceRow(label, note = "") {
    const row = createElement("section", "tabletop-resource-row");
    const copy = createElement("div", "tabletop-resource-row__copy");
    copy.appendChild(createElement("h4", "", label));
    if (note) copy.appendChild(createElement("p", "", note));
    const controls = createElement("div", "tabletop-resource-row__controls");
    row.append(copy, controls);
    return { row, controls };
  }

  function createCheckboxMirrors(label, note, canonicalInputs) {
    const row = createElement(
      "div",
      "proficiency-use-checks tabletop-resource-inline-checks"
    );
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", note ? `${label}；${note}` : label);
    row.appendChild(createElement(
      "span",
      "proficiency-use-checks__label",
      label
    ));

    canonicalInputs.forEach((canonical, index) => {
      const mirror = document.createElement("input");
      mirror.type = "checkbox";
      mirror.checked = canonical.checked;
      mirror.setAttribute(
        "aria-label",
        canonicalInputs.length === 1
          ? label
          : `${label} ${index + 1}/${canonicalInputs.length}`
      );
      mirror.addEventListener("change", () => setCanonicalCheckbox(canonical, mirror.checked));
      row.appendChild(mirror);
    });
    return row;
  }

  function createCanonicalUseRow(label, note, canonicalInputs) {
    const { row, controls } = createResourceRow(label, note);
    controls.classList.add("tabletop-resource-checks");
    canonicalInputs.forEach((canonical, index) => {
      const slot = createElement("label", "tabletop-resource-check");
      const mirror = document.createElement("input");
      mirror.type = "checkbox";
      mirror.checked = canonical.checked;
      mirror.setAttribute("aria-label", `${label} ${index + 1}/${canonicalInputs.length}，勾選表示已消耗`);
      mirror.addEventListener("change", () => {
        if (!globalScope.TabletopMode?.getDruidForm?.()) setCanonicalCheckbox(canonical, mirror.checked);
      });
      slot.appendChild(mirror);
      controls.appendChild(slot);
    });
    return row;
  }

  // 資源頁可能還留著變形前的控制項，包含開啟中的點數輸入視窗。
  function canEditStoredResource(key) {
    return !globalScope.TabletopMode?.getDruidForm?.() || getAutomaticResourceSpecs().some(spec => spec.key === key);
  }

  function createStoredUseRow({ key, label, note, maximum, counter, restoreWith, restoreCost }) {
    if (!key || maximum < 1) return null;
    const readSpent = () => Math.min(
      maximum,
      Math.max(0, globalScope.TabletopMode?.getBuiltInResourceSpent(key) || 0)
    );
    const spent = readSpent();
    const { row, controls } = createResourceRow(label, note);
    controls.classList.add("tabletop-resource-checks");

    // 320px 寬的資源列可放七格。更多時合併較早的紀錄，保留歸零、減一與加一操作。
    const folded = counter && spent >= 7 ? spent - 1 : 0;
    for (let index = folded || 1; index <= maximum; index += 1) {
      const slot = createElement("label", "tabletop-resource-check");
      const mirror = document.createElement("input");
      mirror.type = "checkbox";
      mirror.checked = index <= spent;
      mirror.setAttribute("aria-label", `${label} ${counter ? index : index + "/" + maximum}，勾選表示已消耗`);
      mirror.addEventListener("change", () => {
        if (!canEditStoredResource(key)) return;
        const current = readSpent();
        const next = mirror.checked ? Math.max(current, index) : Math.min(current, index === folded ? 0 : index - 1);
        globalScope.TabletopMode?.setBuiltInResourceSpent(key, next, maximum);
        announce(`${label}目前已消耗 ${counter ? next : next + "/" + maximum} 次。`);
      });
      slot.appendChild(mirror);
      controls.appendChild(slot);
      if (index === folded) controls.append(`×${folded}`);
    }
    if (restoreWith && spent > 0) {
      const actions = globalScope.TabletopActions;
      const read = () => actions.getActionResourceState({ resourceKey: key });
      const recovery = actions.resourceRecoveryAction(read(), restoreWith, read, key, restoreCost);
      if (recovery) {
        const button = createElement("button", "tabletop-compact-button", "花 " + restoreCost + " 點恢復 1 次");
        button.type = "button";
        button.disabled = recovery.button.disabled;
        button.setAttribute("aria-label", recovery.button.ariaLabel);
        button.addEventListener("click", () => recovery.button.run(button));
        row.firstElementChild.append(button, createElement("p", "", recovery.status));
      }
    }
    return row;
  }

  function createPointPoolRow({ key, label, note, maximum }) {
    if (!key || maximum < 1) return null;
    const spent = Math.min(
      maximum,
      Math.max(0, globalScope.TabletopMode?.getBuiltInResourceSpent(key) || 0)
    );
    const remaining = maximum - spent;
    const { row, controls } = createResourceRow(label, note);
    row.classList.add("tabletop-resource-row--counter");
    controls.classList.add("tabletop-resource-stepper");
    const stepper = createElement("div", "tabletop-number-stepper");

    const readRemaining = () => {
      const currentSpent = globalScope.TabletopMode?.getBuiltInResourceSpent(key) || 0;
      const safeSpent = Math.min(maximum, Math.max(0, currentSpent));
      return maximum - safeSpent;
    };

    const setRemaining = rawValue => {
      if (!canEditStoredResource(key)) return;
      const parsed = Number.parseInt(String(rawValue), 10);
      const next = Math.min(maximum, Math.max(0, Number.isSafeInteger(parsed) ? parsed : readRemaining()));
      globalScope.TabletopMode?.setBuiltInResourceSpent(key, maximum - next, maximum);
      announce(`${label}剩餘 ${next}/${maximum} 點。`);
    };

    const decrease = createElement("button", "tabletop-number-stepper__adjust", "−");
    decrease.type = "button";
    decrease.disabled = remaining <= 0;
    decrease.setAttribute("aria-label", `${label}減少 1 點`);
    decrease.addEventListener("click", () => setRemaining(readRemaining() - 1));

    const current = createElement(
      "button",
      "tabletop-number-stepper__value",
      formatResourceAmount(remaining, maximum)
    );
    current.type = "button";
    current.setAttribute("aria-haspopup", "dialog");
    current.setAttribute("aria-label", `${label}剩餘 ${remaining}/${maximum}；點擊直接設定`);
    current.addEventListener("click", async () => {
      const next = await requestResourceValue({
        label,
        current: readRemaining(),
        maximum,
        trigger: current
      });
      if (next === false) return;
      setRemaining(next);
    });

    const increase = createElement("button", "tabletop-number-stepper__adjust", "+");
    increase.type = "button";
    increase.disabled = remaining >= maximum;
    increase.setAttribute("aria-label", `${label}增加 1 點`);
    increase.addEventListener("click", () => setRemaining(readRemaining() + 1));

    const refill = createElement("button", "tabletop-compact-button", "回滿");
    refill.type = "button";
    refill.disabled = remaining >= maximum;
    refill.setAttribute("aria-label", `將${label}回滿`);
    refill.addEventListener("click", () => setRemaining(maximum));
    stepper.append(decrease, current, increase);
    controls.append(stepper, refill);
    row.appendChild(createResourceMeter(remaining, maximum));
    return row;
  }

  function createSpellSlotMirrors(label, canonicalInputs, created = null) {
    const column = createElement(
      "div",
      "spell-slot-column tabletop-spell-slot-column"
    );
    column.setAttribute("role", "group");
    column.setAttribute("aria-label", `${label}法術位，勾選表示已消耗`);
    // 直排時勾選框一列排幾個，由樣式依數量決定（css/tabletop.css）。
    column.dataset.slotBoxes = String(canonicalInputs.length + (created?.count || 0));
    column.appendChild(createElement("span", "spell-slot-label", label));

    canonicalInputs.forEach((canonical, index) => {
      const mirror = document.createElement("input");
      mirror.type = "checkbox";
      mirror.checked = canonical.checked;
      mirror.setAttribute(
        "aria-label",
        `${label}法術位 ${index + 1}/${canonicalInputs.length}，勾選表示已消耗`
      );
      mirror.addEventListener("change", () => {
        setCanonicalCheckbox(canonical, mirror.checked);
      });
      column.appendChild(mirror);
    });

    // 魔力泉源生成的臨時法術位（虛線框，接在原本的格子後面；勾了幾格存在跑團狀態，長休後消散）。
    if (created) {
      const boxes = Array.from({ length: created.count }, (_, index) => {
        const box = document.createElement("input");
        box.type = "checkbox";
        box.className = "tabletop-created-slot";
        box.checked = index < created.used;
        box.dataset.stateTransient = "true";
        box.setAttribute("aria-label", `${label}臨時法術位 ${index + 1}/${created.count}（魔力泉源生成，長休後消散），勾選表示已消耗`);
        box.addEventListener("change", () => {
          globalScope.TabletopMode?.setCreatedSpellSlotUsed?.(created.level, boxes.filter(item => item.checked).length);
        });
        column.appendChild(box);
        return box;
      });
    }

    return column;
  }

  // 種族特質（種族內容檔）中，資源 kind 為 inspiration（長休獲得英雄激勵）或寫了 longRest 的特質。
  function getRaceTrait(race, test) {
    return (globalScope.getRaceRules?.(race)?.traits || []).find(test) || null;
  }
  const grantsInspiration = race => Boolean(getRaceTrait(race, trait => trait.resource?.kind === "inspiration"));

  function createHeroicInspirationRow() {
    const canonical = document.getElementById("heroic-inspiration");
    if (!(canonical instanceof HTMLInputElement)) return null;
    const inspirationTrait = getRaceTrait(document.getElementById("race")?.value || "", trait => trait.resource?.kind === "inspiration");
    const recoveryNote = inspirationTrait
      ? `${inspirationTrait.name}：完成長休後，獲得 1 顆英雄激勵。`
      : "";
    const row = createCheckboxMirrors(
      "英雄激勵",
      recoveryNote || "與角色卡數值頁同步。",
      [canonical]
    );
    // 「英雄激勵」文字和後面的圓框 i 是同一顆按鈕，點文字也能開規則說明。
    const help = createElement("button", "tabletop-resource-help skill-tip");
    help.type = "button";
    help.dataset.skill = "英雄激勵";
    help.setAttribute("aria-label", "英雄激勵規則說明");
    help.setAttribute("aria-controls", "skillPopup");
    const icon = createElement("span", "info-icon", "i");
    icon.setAttribute("aria-hidden", "true");
    row.querySelector(".proficiency-use-checks__label")?.replaceWith(help);
    help.append(createElement("span", "proficiency-use-checks__label", "英雄激勵"), icon);
    const wrapper = createElement("div", "tabletop-resource-row tabletop-rest-row");
    const copy = createElement("div", "tabletop-resource-row__copy");
    const heading = createElement("div", "tabletop-rest-heading");
    const actions = createElement("div", "tabletop-rest-actions");
    for (const [kind, label] of [["shortRest", "短休"], ["longRest", "長休"]]) {
      const button = createElement("button", "tabletop-compact-button", label);
      button.type = "button";
      button.dataset.rest = kind;
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", () => openRest(kind, button));
      actions.appendChild(button);
    }
    heading.append(row, actions);
    copy.appendChild(heading);
    if (recoveryNote) copy.appendChild(createElement("p", "", recoveryNote));
    wrapper.appendChild(copy);
    return wrapper;
  }

  // 單格上限低於總和時才會影響選擇，其他時候不寫。
  function describeSlotRecovery(budget, maximumSlotLevel) {
    return `勾選要恢復的法術位，環數加起來最多 ${budget}。` + (maximumSlotLevel < budget ? `每個法術位最高 ${maximumSlotLevel} 環。` : "");
  }

  function restCheck(target, text) {
    const label = createElement("label", "tabletop-rest-check");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.stateTransient = "true";
    label.append(input, document.createTextNode(text));
    target.appendChild(label);
    return input;
  }

  // 休息後改選的一個選項：勾選框＋名稱，說明在名稱下面（同一個 label，整塊都能點）。無障礙名稱只有選項名稱，說明接在 aria-describedby。
  let restOptionSequence = 0;
  function restOption(target, name, detail) {
    const label = createElement("label", `tabletop-rest-check tabletop-rest-option${detail ? " tabletop-rest-option--detail" : ""}`);
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.stateTransient = "true";
    const id = `tabletop-rest-option-${++restOptionSequence}`;
    const text = createElement("span", "tabletop-rest-option__text");
    const nameNode = createElement("span", "tabletop-rest-option__name", name);
    nameNode.id = `${id}-name`;
    input.setAttribute("aria-labelledby", nameNode.id);
    text.appendChild(nameNode);
    if (detail) {
      const detailNode = createElement("span", "tabletop-rest-option-detail", detail);
      detailNode.id = `${id}-detail`;
      input.setAttribute("aria-describedby", detailNode.id);
      text.appendChild(detailNode);
    }
    label.append(input, text);
    target.appendChild(label);
    return input;
  }

  function restNumber(target, labelText, minimum) {
    const label = createElement("label", "app-dialog__number-field", labelText);
    const input = document.createElement("input");
    input.type = "number";
    input.min = String(minimum);
    input.max = "999";
    input.step = "1";
    input.inputMode = "numeric";
    input.dataset.stateTransient = "true";
    label.appendChild(input);
    target.appendChild(label);
    return input;
  }

  function healingHpBlocker(dice) {
    if (dice.hp === null || !(dice.maximumHp > 0)) return "請先設定目前 HP 與最大 HP。";
    return dice.hp >= dice.maximumHp ? "生命值已全滿。" : "";
  }

  // 說明區和開啟視窗都讀當下可用的物品與骰池。確認時仍需核對原本選中的物品。
  function getFeatHealingContext({ kind, item, poolKey }) {
    const { TabletopMode: mode, Inventory: inventory } = globalScope;
    if (kind === "kit") {
      const manualKit = inventory.isTextOnly();
      const supply = !manualKit && inventory.entries().find(entry => entry.itemId === item && !entry.magic && inventory.getUses(entry)?.left);
      const uses = supply && inventory.getUses(supply);
      const reason = !manualKit && !supply ? `物品欄中沒有可用的${item}。` : "";
      const cost = manualKit ? `自行扣除${item} 1 次` : uses ? `消耗${item} 1 次 · 這件剩 ${uses.left}／${uses.max}` : "";
      const status = cost ? `${cost} · 目標自行扣除 1 顆生命骰` : "";
      return { manualKit, supply, uses, reason, status };
    }
    const dice = mode.getHitDiceContext();
    const hpBlocker = healingHpBlocker(dice);
    if (kind === "pool") {
      const pool = globalScope.TabletopActions.getActionResourceState({ resourceKey: poolKey });
      const reason = hpBlocker || (pool?.remaining ? "" : "骰池已用盡。");
      const status = pool ? `${pool.label} · 剩 ${pool.remaining}／${pool.maximum} 顆 · 選擇用量` : "";
      return { dice, pool, reason, status };
    }
    const available = dice.entries.filter(entry => entry.remaining > 0);
    const reason = hpBlocker || (available.length ? "" : "生命骰已用盡。");
    return { dice, available, reason, status: `消耗 1 顆生命骰 · 剩 ${dice.remaining} 顆` };
  }

  function getFeatHealingStatus({ featHealing }) {
    const { reason, status } = getFeatHealingContext(featHealing);
    return { status: [status, reason].filter(Boolean).join(" · "), disabled: Boolean(reason) };
  }

  // 專長共用擲骰和實體骰輸入。自身生命骰沿用原本的職業扣用流程，目標的生命骰由對方管理。
  async function requestFeatHealing({ label, featHealing }, trigger) {
    const { kind, featId, item, poolKey } = featHealing;
    const { TabletopMode: mode, Inventory: inventory, AppDialog: dialog, DiceRoller: roller } = globalScope;
    const error = createElement("p", "app-dialog__number-error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    const warn = message => {
      if (error.isConnected) {
        error.textContent = message;
        error.hidden = false;
      } else dialog.notify(message, { tone: "warning" });
      return false;
    };
    const target = kind === "kit";
    const { reason, manualKit, supply, uses, dice, available, pool } = getFeatHealingContext(featHealing);
    if (reason) return warn(reason);
    const content = createElement("div", "tabletop-rest-dialog");
    const note = text => content.append(createElement("p", "", text));
    const field = createElement("label", "app-dialog__number-field");
    const choice = createElement("select");
    choice.dataset.stateTransient = "true";
    if (!target) note(`目前 HP ${dice.hp}/${dice.maximumHp}，確認後自動扣骰並恢復 HP。`);
    if (target) {
      note(manualKit ? `請自行扣除${item} 1 次。` : `${item}剩 ${uses.left} 次，確認後扣 1 次。`);
      note("請先確認對方願意消耗 1 顆生命骰。由對方記錄生命骰和 HP。");
      field.append("目標的生命骰");
      for (const die of [4, 6, 8, 10, 12, 20]) choice.add(new Option("D" + die, String(die)));
    } else if (kind === "pool") {
      const remaining = pool.remaining;
      field.append(`使用顆數（剩 ${remaining} 顆）`);
      for (let count = 1; count <= remaining; count++) choice.add(new Option(count + "d" + featHealing.die, String(count)));
    } else {
      field.append("消耗 1 顆生命骰，僅計骰面點數");
      for (const entry of available) choice.add(new Option(`${entry.name} D${entry.die}（剩 ${entry.remaining} 顆）`, entry.classId));
    }
    field.append(choice);
    content.append(field);
    const manual = roller.isEnabled() ? null : restNumber(content, target ? "實體骰點數（擲出 1 可重擲一次，不含熟練加值）" : "實體骰點數合計", 1);
    content.append(error);
    content.addEventListener("input", () => { error.hidden = true; });
    const result = await dialog.showContent({
      title: label, content, trigger, cancelLabel: "取消", confirmLabel: manual ? "套用" : "確認擲骰",
      async resolveConfirm() {
        if (!globalScope.hasSelectedFeat(featId)) return warn("專長已變更，請重新開啟。");
        const current = getFeatHealingContext(featHealing);
        const hpBlocker = !target && healingHpBlocker(current.dice);
        if (hpBlocker) return warn(hpBlocker);
        const entry = current.dice?.entries.find(row => row.classId === choice.value);
        const count = kind === "pool" ? Number(choice.value) : 1;
        const die = target ? Number(choice.value) : featHealing.die || entry?.die;
        const amount = manual ? Number(manual.value) : null;
        if (manual && (!Number.isSafeInteger(amount) || amount < count || amount > count * die)) return warn(`請輸入 ${count}～${count * die} 的整數。`);
        if (kind === "hitDie") {
          const spent = mode.spendHitDice({ classId: choice.value, dieOnly: true, manualHealing: amount });
          return spent.ok || warn(spent.reason);
        }
        const resource = current.pool;
        if (target) {
          if (manualKit !== current.manualKit || (!manualKit && current.supply?.uid !== supply.uid)) return warn("物品已變更，請重新開啟。");
        } else if (!resource || count > resource.remaining) return warn("骰池剩餘數量不足。");
        const total = amount ?? roller.rollExpression(`${count}d${die}`, { label, notify: false })?.total;
        if (!Number.isSafeInteger(total)) return warn("無法擲骰，請再試一次。");
        if (target) {
          if (!manualKit && !inventory.consume(supply.uid, { charge: true })) return warn(`無法扣除${item}次數。`);
          return { total, die, bonus: globalScope.getProficiencyBonus(mode.getMagicEffects()) };
        }
        const spent = resource.maximum - resource.remaining;
        if (!mode.setBuiltInResourceSpent(poolKey, spent + count, resource.maximum, { silent: true })) return warn("無法扣除骰池。");
        const healed = await mode.applyLifeOperation("heal", total);
        if (healed.ok) return true;
        mode.setBuiltInResourceSpent(poolKey, spent, resource.maximum);
        return warn(healed.message);
      }
    });
    if (!target || !result) return;
    let { total } = result;
    if (!manual && total === 1 && await dialog.requestDecision({ title: "擲出 1，要重擲嗎？",
      message: "重擲後須採用新結果，不會再扣物品次數。", confirmLabel: "重擲", cancelLabel: "保留 1", trigger })) {
      total = roller.rollExpression("1d" + result.die, { label, notify: false })?.total ?? total;
    }
    await dialog.showContent({ title: label, message: `目標恢復 ${total + result.bonus} HP（骰面 ${total}＋熟練 ${result.bonus}）。請對方扣除 1 顆 D${result.die}。`,
      trigger, confirmLabel: "完成" });
  }

  function appendEntityRestSection(content, entries, title, note) {
    if (!entries.length) return;
    const section = createElement("section", "tabletop-rest-choice");
    const list = createElement("ul", "tabletop-rest-summary");
    for (const entry of entries) list.append(createElement("li", "", entry.label));
    section.append(createElement("h3", "", title), list, createElement("p", "", note));
    content.append(section);
  }

  // source 是直接給予短休益處的法術名稱，不用另外休息 1 小時。
  async function openRest(kind, trigger, { source = "" } = {}) {
    if (restDialogOpen) return false;
    const isLong = kind === "longRest";
    const context = globalScope.TabletopMode.getRestContext({ includeCraftedExpiration: isLong, kind });
    if (!context.ready) {
      globalScope.AppDialog.notify("請先選擇職業與等級。", { tone: "warning" });
      return false;
    }
    if (isLong) globalScope.AppDialog.dismissToasts?.({ variant: "alchemy-prepared" });
    restDialogOpen = true;
    const name = isLong ? "長休" : "短休";
    let itemCharges = [];
    let hitDieEffects;
    let expiredCrafted = [];
    let armorModeUpdates = [];
    let alchemyResults = [];
    let optionRolls = [];
    let expiredEntities = [];
    let recoveredEntityCommands = [];
    let ended = "";
    try {
      const content = createElement("div", "tabletop-rest-dialog");
      content.appendChild(createElement("p", "", isLong
        ? `${getRaceTrait(context.race, trait => trait.longRest)?.longRest || "至少休息 8 小時"}。下次長休要隔 16 小時。`
        : source ? `${source}直接給你短休的好處，不用再休息 1 小時。完成後可用生命骰恢復 HP。` : "休息 1 小時。完成後可用生命骰恢復 HP。"));
      const summary = createElement("ul", "tabletop-rest-summary");
      if (isLong) {
        const { exhaustionLevel, temporaryHp, druid } = globalScope.TabletopMode.collectState();
        const slots = context.slots.some(group => group.controls.length) ? "、法術位" : "";
        summary.appendChild(createElement("li", "", `HP、生命骰${slots}全部回滿，長休恢復的能力也可以再用。`));
        if (exhaustionLevel) summary.appendChild(createElement("li", "", `力竭從 ${exhaustionLevel} 級降為 ${exhaustionLevel - 1} 級。`));
        if (temporaryHp) summary.appendChild(createElement("li", "", `臨時 HP ${temporaryHp} 點會消失。`));
        const transformed = globalScope.TabletopMode.getActiveTransformation();
        const endedShapes = [druid?.formKey && "荒野形態", druid?.companion && "荒野夥伴",
          transformed && (globalScope.TabletopMode.getTransformationContext(transformed.featureId)?.profile.name || "變身")].filter(Boolean);
        if (endedShapes.length) summary.appendChild(createElement("li", "", `${endedShapes.join("、")}結束。`));
        const createdSlots = globalScope.TabletopMode?.getCreatedSpellSlots?.() || [];
        if (createdSlots.length) {
          const ringNames = ["", "一環", "二環", "三環", "四環", "五環"];
          summary.appendChild(createElement("li", "", `魔力泉源生成的臨時法術位消散（${createdSlots.map(entry => `${ringNames[entry.level]} ${entry.count} 個`).join("、")}）。`));
        }
        const divineLockout = globalScope.TabletopMode?.getDivineInterventionLockout?.() || 0;
        if (divineLockout > 1) summary.appendChild(createElement("li", "", `神聖干預：高等神聖干預還要等 ${divineLockout} 次長休，這次長休不恢復（之後剩 ${divineLockout - 1} 次）。`));
        else if (divineLockout === 1) summary.appendChild(createElement("li", "", "神聖干預：高等神聖干預的等待在這次長休結束，神聖干預恢復。"));
      } else {
        const recovered = context.specs.filter(spec => spec.recovery?.shortRest && !spec.formulaRecovery?.shortRest);
        for (const spec of recovered) summary.appendChild(createElement("li", "",
          `${spec.label}：${spec.recovery.shortRest === "all" ? "全回" : `恢復 ${spec.recovery.shortRest} ${spec.kind === "points" ? "點" : "次"}`}。`));
        if (!recovered.length && !context.specs.some(spec => spec.formulaRecovery?.shortRest)) summary.appendChild(createElement("li", "", "沒有短休會恢復的能力。"));
        if (context.shortRestExhaustion) summary.appendChild(createElement("li", "", `力竭減 ${context.shortRestExhaustion}。`));
      }
      const ending = globalScope.TabletopMode.getStatesEndingAtRest(kind);
      const listEnding = (states, prefix = "") => states.length && summary.appendChild(createElement("li", "",
        prefix + states.map(state => state.label).join("、") + (source ? "仍在生效。若施法期間已到期，請自行結束。" : "結束。")));
      if (source) listEnding(ending);
      else {
        listEnding(ending.filter(state => state.concentration), "專注中的");
        listEnding(ending.filter(state => !state.concentration));
      }
      const lasting = isLong ? [] : globalScope.TabletopMode.getSelfSpellEffects().filter(effect => effect.active).map(effect => effect.name);
      if (lasting.length) summary.appendChild(createElement("li", "", `${lasting.join("、")}仍有效，最長 8 小時。`));
      for (const state of source ? [] : ending) {
        const healing = state.benefits?.find(item => item.healingOnEnd);
        if (healing) summary.appendChild(createElement("li", "",
          globalScope.ActionPanel.getClassOverviewDescription(state.owner.classId, healing.id) + "請先結算治療。"));
      }
      if (isLong && grantsInspiration(context.race)) summary.appendChild(createElement("li", "", "獲得英雄激勵。"));
      const restHints = globalScope.TabletopMode.getRestHints(kind);
      const companionHint = restHints.find(item => item.featId === "最佳旅伴");
      for (const spec of context.specs.filter(entry => entry.formulaRecovery?.[kind])) {
        const amount = spec.recovery[kind];
        const before = Math.max(0, spec.maximum - globalScope.TabletopMode.getBuiltInResourceSpent(spec.key));
        const after = Math.min(spec.maximum, before + (amount || 0));
        summary.appendChild(createElement("li", "", spec.label + "：" + (amount === null ? "公式無法計算，本次不恢復。"
          : "恢復 " + (after - before) + (spec.kind === "points" ? " 點" : " 次") + "（" + before + " → " + after + "）。")));
      }
      // 魔法物品寫明短休或長休恢復的次數池（Inventory.recoverRestCharges 在完成時恢復）。
      const restPools = isLong ? ["shortRest", "longRest"] : ["shortRest"];
      const inventory = globalScope.Inventory;
      const expiration = context.craftedExpiration;
      const recovering = expiration ? context.craftedRestRecoveries.map(entry => entry.label)
        : (inventory?.entries() || []).filter(entry => inventory.getCharges(entry)
          .some(pool => restPools.includes(pool.recover) && pool.left < pool.max)).map(entry => inventory.getLabel(entry));
      const itemLabels = [...new Set(recovering)];
      if (itemLabels.length) summary.appendChild(createElement("li", "", `魔法物品：${itemLabels.join("、")}的次數恢復。`));
      content.appendChild(summary);
      // 上面是完成休息就會發生的事，這裡是玩家自己要做的選擇。
      const todo = restHints.filter(hint => hint !== companionHint);
      if (todo.length) {
        const section = createElement("section", "tabletop-rest-choice");
        const list = createElement("ul", "tabletop-rest-summary");
        list.append(...todo.map(hint => createElement("li", "", `${hint.label}：${hint.detail}`)));
        section.append(createElement("h3", "", `${name}後可以做`), list);
        content.append(section);
      }
      if (expiration) {
        const section = createElement("section", "tabletop-rest-choice");
        const list = createElement("ul", "tabletop-rest-summary");
        for (const item of context.craftedRemovalPreview) {
          const detail = createElement("li", "", item.label);
          if (item.contents.length) detail.append(createElement("p", "", `${item.contents.join("，")}。`));
          list.append(detail);
        }
        section.append(createElement("h3", "", "長休後消失的成品"), list,
          createElement("p", "", "完成長休後移除以上成品，並解除其裝備與同調。"));
        content.append(section);
      }
      if (isLong) {
        const expiring = context.expiringEntities || [];
        appendEntityRestSection(content, expiring.filter(entry => entry.kind !== "companion"),
          "長休後撤除的砲台", "完成長休後撤除以上砲台。");
        appendEntityRestSection(content, expiring.filter(entry => entry.kind === "companion"),
          "長休後撤除的夥伴", "完成長休後撤除以上夥伴。");
        appendEntityRestSection(content, context.recoveringEntityCommands || [],
          "長休後恢復指揮次數的夥伴", "完成長休後，以上夥伴的指揮次數會回滿。");
      }
      const alchemyFields = context.alchemyGroups.map(group => {
        const section = createElement("section", "tabletop-rest-choice");
        const input = restCheck(section, `調製藥劑（${group.feature.featureName}）`);
        if (group.message) {
          input.disabled = true;
          section.append(createElement("p", "", group.message));
        } else {
          section.append(createElement("p", "", "完成長休後，從已學會且模板可用的方案隨機調製 1 瓶，並記錄擲骰結果。"));
          const list = createElement("ul", "tabletop-rest-summary");
          for (const option of group.options) list.append(createElement("li", "",
            option.name === option.templateName ? option.name : `${option.name}・${option.templateName}`));
          section.append(list);
          if (group.excludesMissing) section.append(createElement("p", "", "找不到模板的方案不會參與本次調製。"));
          if (group.feature.expiry === "nextLongRest") section.append(createElement("p", "", "本次調製的藥劑會在下次長休時消失。"));
        }
        content.append(section);
        return { input, featureId: group.feature.featureId };
      });
      const masteries = [];
      const syncMasteries = () => {
        const chosen = new Set(masteries.map(({ select }) => select.value).filter(Boolean));
        for (const { select, group } of masteries) {
          for (const option of select.options) option.disabled = chosen.has(option.value) && option.value !== select.value;
          // 只能替換 1 種時，換好一格就鎖住同組其他已選的格子，選回原武器即可改換另一種。
          select.disabled = Boolean(group.replaceOne && group.value) && masteries.some(other => other.select !== select
            && other.group.replaceOne === group.replaceOne && other.group.value && other.select.value !== other.group.value);
        }
      };
      const optionFields = context.optionGroups.filter(group => [kind, "either"].includes(group.when)).map(group => {
        const section = createElement("fieldset", "tabletop-rest-choice");
        section.appendChild(createElement("legend", "", group.label));
        if (group.hint) section.appendChild(createElement("p", "", group.hint));
        content.appendChild(section);
        if (group.type === "select") {
          const select = document.createElement("select");
          select.dataset.stateTransient = "true";
          select.setAttribute("aria-label", group.label);
          for (const choice of group.choices) {
            const option = createElement("option", "", choice.label);
            option.value = choice.value;
            select.appendChild(option);
          }
          select.value = group.value;
          if (group.mastery) {
            masteries.push({ select, group });
            select.addEventListener("change", syncMasteries);
          }
          section.appendChild(select);
          return { key: group.key, read: () => select.value };
        }
        const auto = group.restRoll && globalScope.DiceRoller?.isEnabled?.()
          ? restOption(section, `完成長休時擲 1d${group.restRoll.die}`, "依擲骰結果選擇。") : null;
        // 選項：名稱與說明整塊是一個點擊範圍（說明對齊名稱、小一號灰字）。內建選項的說明以選項名稱開頭（跑團段落），先拿掉。
        const boxes = group.choices.map(choice => {
          const detail = choice.detail.startsWith(choice.label)
            ? choice.detail.slice(choice.label.length).replace(/^\s*[：:]\s*/, "") : choice.detail.trim();
          const input = restOption(section, choice.label, detail);
          input.checked = !group.restRoll && choice.checked;
          return { id: choice.id, input };
        });
        const inputs = boxes.map(box => box.input);
        if (auto) inputs.push(auto);
        for (const input of inputs) input.addEventListener("change", () => {
          if (input.checked) inputs.filter(peer => peer !== input).forEach(peer => { peer.checked = false; });
        });
        return { key: group.key, read: () => auto?.checked ? "roll" : boxes.filter(box => box.input.checked).map(box => box.id) };
      });
      syncMasteries();
      const armorFields = context.armorModes.flatMap(group => {
        const { feature, oldMode, previousLabel, armor, current, canChoose } = group;
        const section = createElement("fieldset", "tabletop-rest-choice");
        section.append(createElement("legend", "", `護甲模式（${feature.featureName}）`));
        if (previousLabel && oldMode) section.append(createElement("p", "", `目前綁定 ${previousLabel}・${oldMode.name}`));
        if (armor) section.append(createElement("p", "", `目前穿戴的護甲 ${armor.label}`));
        if (group.message) section.append(createElement("p", "", group.message));
        content.append(section);
        if (!canChoose) return [];

        const label = createElement("label", "tabletop-cast-form__field");
        const choice = document.createElement("select");
        choice.dataset.stateTransient = "true";
        choice.setAttribute("aria-label", `護甲模式（${feature.featureName}）`);
        choice.add(new Option("保留目前設定", ""));
        feature.modes.forEach(item => choice.add(new Option(item.name, item.id)));
        label.append(createElement("span", "", "護甲模式"), choice);
        const preview = createElement("div");
        preview.setAttribute("role", "status");
        choice.addEventListener("change", () => {
          preview.replaceChildren();
          const selected = feature.modes.find(item => item.id === choice.value);
          if (!selected || (current.uid === armor.uid && current.optionId === selected.id)) return;
          const change = current.uid === armor.uid && oldMode ? `${oldMode.name}的效果會結束，套用${selected.name}。`
            : previousLabel && previousLabel !== armor.label ? `${previousLabel}的模式效果會結束，${armor.label}將套用${selected.name}。`
              : `${armor.label}將套用${selected.name}。`;
          preview.append(createElement("p", "", change));
          if (selected.detail) preview.append(createElement("p", "", selected.detail));
          if (selected.effects?.length) preview.append(createElement("p", "", selected.effects.join("、")));
          preview.append(createElement("p", "", "完成休息後才會變更。"));
        });
        section.append(label, preview);
        return [{ key: feature.featureId, choice }];
      });
      const recoveryFields = [];
      for (const spec of context.specs.filter(item => item.restChoice?.when === kind)) {
        const section = createElement("fieldset", "tabletop-rest-choice");
        section.appendChild(createElement("legend", "", spec.label));
        content.appendChild(section);
        if (globalScope.TabletopMode.getBuiltInResourceSpent(spec.key) >= spec.maximum) {
          section.appendChild(createElement("p", "", "已使用，長休後恢復。"));
          continue;
        }
        const choice = spec.restChoice;
        if (choice.effect === "spellSlots") {
          section.appendChild(createElement("p", "", describeSlotRecovery(choice.budget, choice.maximumSlotLevel)
            + (spec.maximum === 1 && spec.recovery?.longRest ? "每次長休限用 1 次。" : "")));
          const boxes = context.slots.flatMap(group => group.pact || group.level > choice.maximumSlotLevel ? []
            : group.controls.filter(control => control.checked).map(control => ({
              id: control.id, input: restCheck(section, `${group.level} 環，第 ${control.id.split("-").pop()} 格`)
            })));
          if (!boxes.length) section.appendChild(createElement("p", "", "沒有可恢復的法術位。"));
          recoveryFields.push({ key: spec.key, read: () => { const ids = boxes.filter(box => box.input.checked).map(box => box.id); return ids.length ? ids : false; } });
        } else if (choice.effect === "points") {
          const spent = globalScope.TabletopMode.getBuiltInResourceSpent(choice.targetKey);
          const input = restCheck(section, `恢復 ${Math.min(spent, choice.budget)} 點術法點`);
          input.disabled = spent === 0;
          recoveryFields.push({ key: spec.key, read: () => input.checked });
        }
      }
      const rangerRest = globalScope.TabletopRanger?.createRestChoice?.(content, kind);
      let companion = null;
      const companionSpec = context.specs.find(spec => spec.key === "travel-companion");
      const companionChoice = companionSpec?.restChoice;
      if (companionChoice) {
        const section = createElement("fieldset", "tabletop-rest-choice");
        section.appendChild(createElement("legend", "", companionSpec.label));
        const use = restCheck(section, `套用${companionSpec.label}`);
        const label = createElement("label", "app-dialog__number-field", "此專長提升的屬性");
        const ability = document.createElement("select");
        ability.dataset.stateTransient = "true";
        for (const [value, text] of [["", "請選擇"], ...companionChoice.abilities.map(key => [key, { wis: "感知", cha: "魅力" }[key]])]) {
          const option = createElement("option", "", text); option.value = value; ability.appendChild(option);
        }
        label.appendChild(ability);
        section.appendChild(label);
        const amount = restNumber(section, "臨時 HP（等級＋屬性調整值，可修改）", 0);
        amount.value = "0";
        ability.disabled = amount.disabled = true;
        const reminder = createElement("p", "");
        section.appendChild(reminder);
        const updateReminder = () => {
          const value = use.checked && ability.value && amount.value && amount.validity.valid ? ` ${amount.value} 點` : "等量";
          reminder.textContent = companionHint ? `${companionHint.label}：${companionHint.detail.replace("{臨時HP}", value)}` : "";
        };
        updateReminder();
        use.addEventListener("change", () => {
          ability.disabled = amount.disabled = !use.checked;
          updateReminder();
        });
        ability.addEventListener("change", () => {
          amount.value = String(Math.max(0, companionChoice.level + globalScope.calculateAbilityModifier((globalScope.getEffectiveAbilityValue?.(ability.value) ?? document.getElementById(ability.value)?.value) || 10)));
          updateReminder();
        });
        amount.addEventListener("input", updateReminder);
        section.appendChild(createElement("p", "", isLong ? "長休先清空臨時 HP，再套用此數值。"
          : `目前臨時 HP：${globalScope.TabletopMode.collectState().temporaryHp}。套用會替換，不相加。`));
        content.appendChild(section);
        companion = { use, ability, amount };
      }
      const error = createElement("p", "app-dialog__number-error");
      error.id = "tabletop-rest-error";
      error.setAttribute("role", "status");
      content.appendChild(error);
      for (const input of content.querySelectorAll("input, select")) {
        input.setAttribute("aria-describedby", error.id);
        input.addEventListener("input", () => { input.removeAttribute("aria-invalid"); error.textContent = ""; });
      }
      const completed = await globalScope.AppDialog.showContent({
        title: source ? `${source}：短休` : `完成${name}`, content, cancelLabel: "取消", confirmLabel: `完成${name}`,
        trigger, dismissOnBackdrop: false,
        async resolveConfirm() {
          if (companion?.use.checked && (!companion.ability.value || !companion.amount.value.trim()
            || !Number.isSafeInteger(Number(companion.amount.value)) || Number(companion.amount.value) < 0 || Number(companion.amount.value) > 999)) {
            const field = !companion.ability.value ? companion.ability : companion.amount;
            error.textContent = "請選擇屬性並填寫臨時 HP（0～999）。";
            field.setAttribute("aria-invalid", "true"); field.focus();
            return false;
          }
          if (rangerRest && !rangerRest.validate()) return false;
          const selection = { ranger: rangerRest?.(), keepStates: Boolean(source), options: Object.fromEntries(optionFields.map(field => [field.key, field.read()])),
            armorModes: Object.fromEntries(armorFields.filter(field => field.choice.value).map(field => [field.key, field.choice.value])),
            alchemy: alchemyFields.filter(({ input }) => input.checked).map(({ featureId }) => featureId),
            recovery: Object.fromEntries(recoveryFields.map(field => [field.key, field.read()])),
            companion: companion?.use.checked ? { ability: companion.ability.value, amount: Number(companion.amount.value) } : null };
          // 生命骰視窗在完成短休後開啟。保留休息時的給予，即使來源狀態會在休息完成時結束。
          if (!isLong) hitDieEffects = globalScope.getHitDieHealingEffects(globalScope.TabletopMode.getEffectSources());
          const result = await globalScope.TabletopMode.commitRest(kind, selection, context.token);
          if (!result.ok) { error.textContent = result.reason; return false; }
          itemCharges = result.itemCharges || [];
          expiredCrafted = result.expiredCrafted || [];
          armorModeUpdates = result.armorModeUpdates || [];
          alchemyResults = result.alchemyResults || [];
          optionRolls = result.optionRolls || [];
          expiredEntities = result.expiredEntities || [];
          recoveredEntityCommands = result.recoveredEntityCommands || [];
          ended = result.ended;
          return true;
        }
      });
      if (!completed) return false;
      globalScope.twAnalytics?.track?.(isLong ? "long_rest_used" : "short_rest_used");
      const recovery = await globalScope.TabletopWarlock?.patron?.afterRecovery(trigger, true);
      if (!isLong) await openRestHitDice(trigger, hitDieEffects);
      const itemNames = [...new Set(itemCharges.map(item => item.label))];
      const companions = expiredEntities.filter(entry => entry.kind === "companion").length;
      const turrets = expiredEntities.length - companions;
      // 休息前後的變化合成一則，先前會自動消失的訊息不再疊著。
      globalScope.AppDialog.dismissToasts?.({ keepPersistent: true });
      await globalScope.TabletopResolution.report(isLong ? "長休完成" : "短休完成", [
        isLong && grantsInspiration(context.race) ? "完成長休，獲得英雄激勵。" : `${name}完成。`,
        ended, recovery,
        ...optionRolls.map(({ roll, label }) => `${roll.label}擲出 ${roll.total}，獲得${label}。`),
        ...(isLong ? globalScope.TabletopMode.getRestHints("longRestComplete").map(hint => `${hint.label}：${hint.detail}`) : []),
        itemNames.length && `${itemNames.join("、")}的次數已恢復。`,
        expiredCrafted.length && `已移除 ${expiredCrafted.length} 件到期成品。`,
        turrets && `已撤除 ${turrets} 座到期砲台。`,
        companions && `已撤除 ${companions} 隻到期夥伴。`,
        recoveredEntityCommands.length && `${recoveredEntityCommands.map(entry => entry.label).join("、")}的指揮次數已恢復。`,
        ...armorModeUpdates.map(update => `${update.label}已套用${update.mode}。`),
        ...alchemyResults.map(({ roll, label }) => `已調製${label}，放入物品欄。${roll.expression} 擲出 ${roll.total}。`)
      ], { trigger });
      return true;
    } finally {
      restDialogOpen = false;
      if (!document.querySelector(".app-dialog")) document.querySelector(`[data-rest="${kind}"]`)?.focus();
    }
  }

  async function openRestHitDice(trigger, healingEffects) {
    const content = createElement("div", "tabletop-rest-dialog");
    const status = createElement("dl", "tabletop-rest-hit-dice-status");
    status.setAttribute("role", "status");
    // 兩個以上職業（C4）：選這次要用哪一種（預設剩餘中骰子最大的，用完就換到下一個還有的，B7）。
    const initial = globalScope.TabletopMode.getHitDiceContext(healingEffects);
    let picker = null;
    let selected = "";
    const radios = [];
    if (initial.multiple) {
      picker = createElement("div", "tabletop-rest-hit-dice-picker");
      const headingId = `tabletop-rest-hit-dice-heading-${Date.now()}`;
      const heading = createElement("p", "tabletop-rest-hit-dice-picker__heading", "這次要用哪一種生命骰？");
      heading.id = headingId;
      const group = createElement("div", "tabletop-rest-hit-dice-picker__options");
      group.setAttribute("role", "radiogroup");
      group.setAttribute("aria-labelledby", headingId);
      initial.entries.forEach(entry => {
        const label = createElement("label", "tabletop-rest-hit-dice-picker__option");
        const input = document.createElement("input");
        input.type = "radio";
        input.name = headingId;
        input.value = entry.classId;
        input.dataset.stateTransient = "true";
        input.addEventListener("change", () => { if (input.checked) selected = entry.classId; });
        const text = createElement("span");
        label.append(input, text);
        group.appendChild(label);
        radios.push({ input, text });
      });
      picker.append(heading, group);
    }
    const results = createElement("div", "tabletop-rest-dialog");
    results.id = "tabletop-rest-hit-dice-result";
    results.setAttribute("aria-live", "polite");
    results.hidden = true;
    content.append(status);
    if (picker) content.appendChild(picker);
    const manual = createElement("details", "tabletop-rest-dialog");
    const manualField = createElement("label", "", "這顆生命骰共恢復多少 HP？請把所有加值一起算進去。");
    const amount = createElement("input");
    amount.type = "number";
    amount.min = "1";
    amount.max = "999";
    amount.step = "1";
    amount.inputMode = "numeric";
    const apply = createElement("button", "tabletop-compact-button", "套用並消耗一顆");
    apply.type = "button";
    manualField.append(amount);
    manual.append(createElement("summary", "", "手動輸入回血"), manualField, apply);
    content.append(manual, results);
    const records = [];
    let spent = 0;
    const spentByClass = new Map();
    const describeRemaining = dice => {
      if (!dice.multiple) return `${dice.remaining} 顆（D${dice.die}）`;
      const bySize = new Map();
      [...dice.entries].sort((a, b) => b.die - a.die).forEach(entry => bySize.set(entry.die, (bySize.get(entry.die) || 0) + entry.remaining));
      return `${dice.remaining} 顆（${[...bySize].map(([die, count]) => `D${die} ${count} 顆`).join("、")}）`;
    };
    const update = () => {
      const dice = globalScope.TabletopMode.getHitDiceContext(healingEffects);
      status.replaceChildren();
      for (const [label, value] of [["最大 HP", dice.maximumHp], ["目前 HP", dice.hp ?? "未設定"], ["剩餘生命骰", describeRemaining(dice)]]) {
        const item = createElement("div");
        item.append(createElement("dt", "", label), createElement("dd", "", String(value)));
        status.appendChild(item);
      }
      if (picker) {
        const available = entry => Boolean(entry) && entry.remaining > 0;
        if (!available(dice.entries.find(entry => entry.classId === selected))) {
          selected = [...dice.entries].sort((a, b) => b.die - a.die).find(available)?.classId || "";
        }
        radios.forEach(({ input, text }) => {
          const entry = dice.entries.find(item => item.classId === input.value);
          input.disabled = !available(entry);
          input.checked = input.value === selected;
          text.textContent = available(entry)
            ? `${entry.name} D${entry.die}・剩 ${entry.remaining}／${entry.level}`
            : `${entry?.name || ""} D${entry?.die || ""}・已用盡`;
        });
      }
      const disabled = dice.hp === null || !(dice.maximumHp > 0) || !dice.entries.length || dice.remaining < 1 || dice.hp >= dice.maximumHp;
      apply.disabled = actions[0].disabled = actions[1].disabled = disabled;
      results.hidden = records.length === 0;
      results.replaceChildren(...records.map(record => createElement("p", "", record)));
      if (records.length) {
        const detail = dice.multiple && spentByClass.size
          ? `（${dice.entries.filter(entry => spentByClass.has(entry.classId)).map(entry => `${entry.name} ${spentByClass.get(entry.classId)} 顆`).join("、")}）`
          : "";
        results.appendChild(createElement("p", "", `已消耗 ${spent} 顆生命骰${detail}，剩餘 ${dice.remaining} 顆。`));
      }
      return disabled;
    };
    const roll = (useAll, manualHealing = null) => {
      const dice = globalScope.TabletopMode.getHitDiceContext(healingEffects);
      const result = globalScope.TabletopMode.spendHitDice({
        count: useAll ? dice.remaining : 1, classId: useAll || !dice.multiple ? "" : selected, manualHealing, healingEffects, forceRoll: true, preserveConditions: true
      });
      if (!result.ok) {
        globalScope.AppDialog.notify(result.reason, { tone: "warning" });
      } else {
        records.push(...result.records);
        spent += result.spent;
        (result.spentByClass || []).forEach(item => spentByClass.set(item.classId, (spentByClass.get(item.classId) || 0) + item.count));
      }
      const disabled = update();
      globalScope.requestAnimationFrame(() => {
        const body = content.closest(".app-dialog__body");
        if (body) body.scrollTop = body.scrollHeight;
        if (disabled) content.closest(".app-dialog__surface")?.querySelector('[data-dialog-action-index="2"]')?.focus();
      });
      return false;
    };
    apply.addEventListener("click", () => roll(false, Number(amount.value)));
    const actions = [
      { label: initial.maximize ? "用 1 顆，取最大值" : "擲骰", intent: "primary", resolve: () => roll(false) },
      { label: "連續使用生命骰", resolve: () => roll(true),
        note: `連續使用時，從最大的生命骰開始，HP 回滿或生命骰用完就停止。${initial.multiple ? "不受上方選擇影響。" : ""}` },
      { label: "結束", value: "finish" }
    ];
    if (update()) {
      actions[0].intent = "secondary";
      actions[2].intent = "primary";
    }
    await globalScope.AppDialog.showContent({
      title: "短休：生命骰", variant: "rest-hit-dice", content, trigger, dismissOnBackdrop: false, initialFocus: "primary", actions
    });
  }

  // 跑團資源頁的生命骰列（C4）：每個職業一列（沒開兼職或只有一個職業時一列，和以前一樣）。
  function createHitDiceRows() {
    const context = globalScope.TabletopMode.getHitDiceContext();
    return context.entries.map((entry, index) => createHitDiceRow(entry, context, index === 0));
  }

  function createHitDiceRow(entry, context, first) {
    const { multiple, maximize } = context;
    const current = entry.remaining;
    const maximum = entry.level;
    const hitDieSize = entry.die;
    const { row, controls } = createResourceRow("", first ? "短休時可消耗生命骰恢復 HP，長休後數量回滿。" : "");
    row.classList.add("tabletop-resource-row--counter");
    row.dataset.resourceKey = multiple ? `hit-dice-${entry.classId}` : "hit-dice";
    // 兩個以上職業時每一列寫是哪個職業的（只有一個職業時文字和以前一樣）。
    const owner = multiple ? entry.name : "";
    const heading = row.querySelector(".tabletop-resource-row__copy h4");
    const reason = healingHpBlocker(context) || (current <= 0 ? "生命骰已用盡。"
      : !maximize && !globalScope.DiceRoller?.isEnabled?.() ? "請先開啟擲骰功能。" : "");
    const rollHitDie = createElement("button", "", "用 1 顆回血");
    rollHitDie.type = "button";
    rollHitDie.disabled = Boolean(reason);
    const dieLabel = `${owner ? owner + "的" : ""}生命骰 D${hitDieSize}`;
    rollHitDie.setAttribute("aria-label", `用 1 顆回血，消耗${dieLabel}${maximize ? "，取最大值" : ""}`);
    rollHitDie.addEventListener("click", () => {
      const context = globalScope.TabletopMode.getHitDiceContext();
      if (context.hp !== null && context.maximumHp > 0 && context.hp >= context.maximumHp) {
        globalScope.AppDialog.notify("HP 已滿，不消耗生命骰。", { tone: "info" });
        return;
      }
      const result = globalScope.TabletopMode.spendHitDice({ count: 1, classId: entry.classId });
      globalScope.AppDialog.notify(
        result.ok ? `${result.records.join("\n")}；已消耗 1 顆${owner ? `${owner}的生命骰（D${hitDieSize}）` : "生命骰"}。` : result.reason,
        { tone: result.ok ? "success" : "warning" }
      );
    });
    const heal = createElement("button", "", "連續回血");
    heal.type = "button";
    heal.disabled = Boolean(reason);
    heal.setAttribute("aria-label", `連續回血，確認後逐顆消耗${dieLabel}`);
    heal.setAttribute("aria-haspopup", "dialog");
    heading?.replaceChildren(
      createElement("span", "", owner ? `生命骰（${owner}）` : "生命骰"),
      document.createTextNode(` D${hitDieSize}`)
    );
    controls.classList.add("tabletop-resource-stepper");
    const stepper = createElement("div", "tabletop-number-stepper");

    const decrease = createElement("button", "tabletop-number-stepper__adjust", "−");
    decrease.type = "button";
    decrease.disabled = current <= 0;
    decrease.setAttribute("aria-label", owner ? `${owner}的生命骰減少 1` : "生命骰減少 1");
    const output = createElement(
      "output",
      "tabletop-number-stepper__value",
      formatResourceAmount(current, maximum)
    );
    output.setAttribute("aria-label", owner ? `${owner}的生命骰剩 ${current} 顆，共 ${maximum} 顆` : `生命骰 ${current}/${maximum}`);
    const increase = createElement("button", "tabletop-number-stepper__adjust", "+");
    increase.type = "button";
    increase.disabled = current >= maximum;
    increase.setAttribute("aria-label", owner ? `${owner}的生命骰增加 1` : "生命骰增加 1");

    const setValue = value => {
      const control = globalScope.setCharacterHitDiceRemaining?.(entry.classId, Math.min(maximum, Math.max(0, value)));
      if (control) dispatchCanonicalUpdate(control);
    };
    heal.addEventListener("click", async () => {
      const { currentHp: startingHp, maximumHp } = globalScope.TabletopMode.getLifeStatus();
      if (startingHp === null || !(maximumHp > 0)) {
        globalScope.AppDialog?.notify?.("請先設定有效的目前 HP 與最大 HP。", { tone: "warning" });
        return;
      }
      if (startingHp >= maximumHp) {
        globalScope.AppDialog?.notify?.("生命值已全滿，不需要消耗生命骰。", { tone: "info" });
        return;
      }
      if (current < 1) {
        globalScope.AppDialog?.notify?.(owner ? `${owner}的生命骰已用盡。` : "生命骰已用盡。", { tone: "warning" });
        return;
      }
      const confirmed = await globalScope.AppDialog?.requestDecision?.({
        title: owner ? `用${owner}的生命骰恢復 HP？` : "使用生命骰恢復",
        message: `會逐顆使用${dieLabel}，${maximize ? "每顆取最大值，" : ""}HP 回滿或${owner ? owner + "的" : ""}生命骰用完就停止。`,
        cancelLabel: "取消",
        confirmLabel: "開始恢復",
        initialFocus: "primary",
        dismissOnBackdrop: false,
        trigger: heal
      });
      if (!confirmed) return;

      const result = globalScope.TabletopMode.spendHitDice({ count: current, classId: entry.classId });
      if (!result.ok) {
        globalScope.AppDialog?.notify?.(result.reason, { tone: "warning" });
        return;
      }
      let ending = "生命骰用盡，祝好運！";
      if (result.hp >= maximumHp) ending = "生命值已完全恢復！";
      else if (owner && result.remaining > 0) {
        ending = `${owner}的生命骰用完了，HP 還沒全滿。其他職業還有 ${result.remaining} 顆生命骰，可以按那一列的「連續回血」繼續恢復。`;
      }
      const content = createElement("p", "", [...result.records, "", ending].join("\n"));
      await globalScope.AppDialog?.showContent?.({
        title: "生命骰恢復結果",
        content,
        confirmLabel: "完成",
        trigger: heal
      });
      announce(`已消耗 ${result.spent} 顆生命骰，目前 HP ${result.hp}/${maximumHp}。`);
    });
    decrease.addEventListener("click", () => setValue(current - 1));
    increase.addEventListener("click", () => setValue(current + 1));
    stepper.append(decrease, output, increase);
    controls.append(stepper);
    const area = globalScope.createTabletopActionArea({
      primary: rollHitDie,
      status: reason || (maximize ? "每顆取最大值" : `恢復 ${entry.expression} HP`),
      secondary: [{ button: heal, status: owner ? `只用${owner}的生命骰` : "HP 回滿或生命骰用完即停" }]
    });
    row.append(createResourceMeter(current, maximum), area);
    return row;
  }

  // 種族的勾選框資源（種族內容檔 kind: checkboxes，例如吐息元素）：id 為包住角色卡勾選框的 container。
  function getRaceUseGroups() {
    if (globalScope.TabletopMode?.getDruidForm?.()) return [];
    const race = document.getElementById("race")?.value || "";
    // 種族特質看總等級（沒選職業時照等級欄，空白時 0）。
    const level = globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 }) || 0;
    const rules = globalScope.getRaceRules?.(race);
    const choiceValue = rules?.choice ? document.getElementById(rules.choice.id)?.value || "" : "";
    const configs = (rules?.traits || []).filter(trait => trait.resource?.kind === "checkboxes").map(({ level: traitLevel, resource }) => ({
      visible: level >= traitLevel && (!resource.requiresChoice || Boolean(choiceValue)),
      id: resource.container,
      label: resource.label,
      note: `使用次數等同${resource.uses === "proficiencyBonus" ? "熟練加值" : ` ${resource.uses} 次`}；長休後全回復。`
    }));

    return configs.flatMap(config => {
      if (!config.visible) return [];
      const canonicalInputs = Array.from(document.querySelectorAll(`#${config.id} input[type="checkbox"]`))
        .filter(input => !input.disabled && !input.hidden);
      return canonicalInputs.length ? [{ ...config, canonicalInputs }] : [];
    });
  }

  function getAutomaticResourceSpecs() {
    if (typeof globalScope.getCharacterResourceSpecs !== "function") return [];
    const inWildShape = Boolean(globalScope.TabletopMode?.getDruidForm?.());
    // 同 tabletop-mode.js 的 getRestContext：職業資源逐一看各職業的職業等級（classEntries，兼職 C7），level 是總等級
    // （種族、熟練加值；沒選職業時照等級欄，空白時是空字串）。
    const classEntries = globalScope.getCharacterClassEntries?.() || [];
    const effects = globalScope.TabletopMode?.getMagicEffects?.() || undefined;
    return globalScope.getCharacterResourceSpecs({
      className: classEntries[0]?.classId || "",
      classEntries,
      // 僅隱藏荒野形態中不可用的種族資源。休息恢復仍按 getRestContext 的原種族計算。
      race: inWildShape ? "" : document.getElementById("race")?.value || "",
      level: globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: "" }) ?? "",
      wisdomScore: (globalScope.getEffectiveAbilityValue?.("wis", effects) ?? document.getElementById("wis")?.value) || "10",
      charismaScore: (globalScope.getEffectiveAbilityValue?.("cha") ?? document.getElementById("cha")?.value) || "10",
      // 荒野形態時熟練加值依變身時的選擇（TabletopMode.getMagicEffects）。
      proficiencyBonus: globalScope.getProficiencyBonus?.(effects)
    }).filter(spec => spec.target.type === "builtIn"
      && !(inWildShape && globalScope.UserContent?.isRaceLibrarySource?.(spec.key))).map(spec => ({
      ...spec,
      note: spec.kind === "points"
        ? `顯示目前剩餘點數。${spec.recoveryNote}`
        : `${spec.recoveryNote}`
    }));
  }

  function renderSpellSlots(target) {
    if (!(target instanceof HTMLElement)) return 0;
    const management = document.getElementById("spell-slot-management-wrap");
    if (!management || management.classList.contains("is-hidden")) {
      target.replaceChildren();
      return 0;
    }

    // 環階 1–9：角色卡法術頁沒有那一列或該環沒有法術位時自動略過。
    const groups = ["一", "二", "三", "四", "五", "六", "七", "八", "九"].flatMap((name, index) => {
      const ring = index + 1;
      const row = document.getElementById(`spellslot${ring}-row`);
      if (!row || row.style.display === "none") return [];
      const canonicalInputs = Array.from(row.querySelectorAll('input[type="checkbox"][id]'))
        .filter(input => !input.disabled && !input.hidden && input.style.display !== "none");
      return canonicalInputs.length ? [{
        ring,
        label: `${name}環`,
        note: "勾選表示已消耗。",
        canonicalInputs
      }] : [];
    });
    // 魔力泉源生成的臨時法術位：只在那一環有法術位列時顯示（沒有時留到長休清掉）。
    const created = new Map((globalScope.TabletopMode?.getCreatedSpellSlots?.() || []).map(entry => [entry.level, entry]));
    // 兼職（C6）：法術頁的「契約魔法」卡（契約法術位和其他職業的法術位都有時）另一列。
    const pactRow = document.getElementById("pactslot-row");
    const pactCard = pactRow?.closest(".spell-picked-box");
    const pactInputs = pactRow && pactCard && !pactCard.hidden && !pactRow.classList.contains("is-hidden")
      ? Array.from(pactRow.querySelectorAll('input[type="checkbox"][id]')).filter(input => !input.disabled && input.style.display !== "none") : [];
    const pactLevel = globalScope.getCharacterSpellSlots?.(null, { blank: 0 })?.pact?.level || 0;
    if (pactInputs.length && pactLevel) groups.push({ ring: `pact`, label: `契約・${["一", "二", "三", "四", "五", "六", "七", "八", "九"][pactLevel - 1]}環`, note: "勾選表示已消耗；短休或長休後恢復。", canonicalInputs: pactInputs });
    // 欄數由樣式依環數決定（css/tabletop.css 的 data-slot-count）。
    target.dataset.slotCount = String(groups.length);
    target.replaceChildren(...groups.map(group => createSpellSlotMirrors(
      group.label,
      group.canonicalInputs,
      created.get(group.ring) || null
    )));
    let note = target.parentElement?.querySelector(".tabletop-created-slot-note");
    const hasCreated = groups.some(group => created.has(group.ring));
    if (hasCreated && !note && target.parentElement) {
      note = createElement("p", "tabletop-created-slot-note");
      note.append(createElement("span", "tabletop-created-slot-note__sample"), "虛線格是魔力泉源生成的臨時法術位，勾選表示已消耗，長休後消散。");
      note.firstChild.setAttribute("aria-hidden", "true");
      target.after(note);
    }
    if (note) note.hidden = !hasCreated;
    return groups.length;
  }

  // 兼職（C7）：角色資源依職業分組時的職業小標（純文字）。
  function createClassResourceHeading(classId, level) {
    const heading = createElement("h4", "tabletop-resource-class-heading",
      `${globalScope.getClassRules?.(classId)?.name || classId}${Number.isInteger(level) ? ` ${level}` : ""}`);
    if (Number.isInteger(level)) heading.appendChild(createElement("span", "sr-only", " 級"));
    return heading;
  }

  function renderBuiltInResources() {
    if (!elements.restResources || !elements.characterResources) return;
    const focused = document.activeElement;
    const focusedRest = focused?.dataset?.rest;
    const hitDiceKey = focused?.closest("#tabletop-rest-resources [data-resource-key]")?.dataset.resourceKey;
    const restRows = [];
    const inspiration = createHeroicInspirationRow();
    const hitDice = createHitDiceRows();
    if (inspiration) restRows.push(inspiration);
    if (hitDice.length) restRows.push(...hitDice);
    else {
      const note = createElement("div", "tabletop-inline-empty", "請先選擇職業與等級，之後即可追蹤生命骰。");
      restRows.push(note);
    }

    const rows = [];
    const raceGroups = getRaceUseGroups();
    raceGroups.forEach(group => rows.push(createCanonicalUseRow(
      group.label,
      group.note,
      group.canonicalInputs
    )));

    const automaticRows = getAutomaticResourceSpecs().flatMap(spec => {
      // 德魯伊的自然恢復與野性復甦由 tabletop-druid.js 畫成一列（按鈕與已使用勾選在一起）。
      const resource = globalScope.TabletopDruid?.createResourceRow?.(spec.key)
        || (spec.kind === "points"
        ? createPointPoolRow(spec)
        : createStoredUseRow(spec));
      return resource ? [{ classId: spec.classId || "", resource }] : [];
    });
    // 兼職（C7）：兩個以上職業各有資源時，職業資源照職業順序分段、每段前一行職業小標（「野蠻人 5」，讀屏念「野蠻人 5 級」）；
    // 不屬於職業的（專長、選項庫）這時排在職業各段前面，免得看起來像最後一個職業的。只有一個職業有資源時照舊。
    const resourceClasses = [...new Set(automaticRows.map(row => row.classId).filter(Boolean))];
    if (resourceClasses.length > 1) {
      const classLevels = new Map((globalScope.getCharacterClassEntries?.() || []).map(entry => [entry.classId, entry.level]));
      automaticRows.filter(row => !row.classId).forEach(row => rows.push(row.resource));
      resourceClasses.forEach(classId => {
        rows.push(createClassResourceHeading(classId, classLevels.get(classId)));
        automaticRows.filter(row => row.classId === classId).forEach(row => rows.push(row.resource));
      });
    } else {
      automaticRows.forEach(row => rows.push(row.resource));
    }

    elements.restResources.replaceChildren(...restRows);
    elements.characterResources.replaceChildren(...rows);
    if (focusedRest) elements.restResources.querySelector(`[data-rest="${focusedRest}"]`)?.focus({ preventScroll: true });
    if (hitDiceKey) {
      const row = restRows.find(item => item.dataset.resourceKey === hitDiceKey);
      const next = Array.from(row?.querySelectorAll("button") || []).find(button =>
        button.getAttribute("aria-label") === focused.getAttribute("aria-label"));
      if (next?.disabled) {
        row.tabIndex = -1;
        row.focus({ preventScroll: true });
      } else next?.focus({ preventScroll: true });
    }
  }

  function announce(message) {
    if (!elements.status) return;
    elements.status.textContent = "";
    requestAnimationFrame(() => { elements.status.textContent = message; });
  }

  function closeCustomResourceForm({ restoreFocus = true } = {}) {
    elements.customForm.hidden = true;
    elements.customAdd.setAttribute("aria-expanded", "false");
    elements.customAdd.textContent = "新增資源";
    elements.customError.textContent = "";
    [elements.customLabel, elements.customCurrent, elements.customMax].forEach(input => {
      input.removeAttribute("aria-invalid");
    });
    elements.customForm.reset();
    elements.customId.value = "";
    if (restoreFocus) elements.customAdd.focus();
  }

  function openCustomResourceForm(resource = null) {
    elements.customForm.hidden = false;
    elements.customAdd.setAttribute("aria-expanded", "true");
    elements.customAdd.textContent = resource ? "取消編輯" : "收起表單";
    elements.customId.value = resource?.id || "";
    elements.customLabel.value = resource?.label || "";
    elements.customCurrent.value = String(resource?.current ?? 0);
    elements.customMax.value = String(resource?.max ?? 1);
    elements.customRecovery.value = resource?.recoveryNote || "";
    elements.customError.textContent = "";
    elements.customLabel.focus();
  }

  function validateCustomResourceForm() {
    const label = elements.customLabel.value.trim();
    const current = Number(elements.customCurrent.value);
    const maximum = Number(elements.customMax.value);
    [elements.customLabel, elements.customCurrent, elements.customMax].forEach(input => input.removeAttribute("aria-invalid"));

    if (!label) {
      elements.customLabel.setAttribute("aria-invalid", "true");
      elements.customError.textContent = "請輸入資源名稱。";
      elements.customLabel.focus();
      return null;
    }
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > CUSTOM_RESOURCE_MAX) {
      elements.customMax.setAttribute("aria-invalid", "true");
      elements.customError.textContent = `最大值必須是 1～${CUSTOM_RESOURCE_MAX} 的整數。`;
      elements.customMax.focus();
      return null;
    }
    if (!Number.isSafeInteger(current) || current < 0 || current > maximum) {
      elements.customCurrent.setAttribute("aria-invalid", "true");
      elements.customError.textContent = `目前值必須是 0～${maximum} 的整數。`;
      elements.customCurrent.focus();
      return null;
    }
    return {
      label,
      current,
      max: maximum,
      recoveryNote: elements.customRecovery.value.trim()
    };
  }

  function handleCustomResourceSubmit(event) {
    event.preventDefault();
    const values = validateCustomResourceForm();
    if (!values) return;
    const resourceId = elements.customId.value;
    const succeeded = resourceId
      ? globalScope.TabletopMode?.updateCustomResource(resourceId, values)
      : globalScope.TabletopMode?.addCustomResource(values);
    if (!succeeded) {
      elements.customError.textContent = resourceId
        ? "無法更新這筆資源，請重新整理後再試。"
        : "自訂資源已達 50 筆上限，請先刪除不再使用的項目。";
      return;
    }
    closeCustomResourceForm({ restoreFocus: false });
    elements.customAdd.focus();
  }

  function createCustomResourceItem(resource) {
    const item = createElement("article", "tabletop-custom-resource");
    item.dataset.customResourceId = resource.id;
    const heading = createElement("div", "tabletop-custom-resource__heading");
    const copy = createElement("div");
    copy.appendChild(createElement("h4", "", resource.label));
    if (resource.recoveryNote) copy.appendChild(createElement("p", "", resource.recoveryNote));
    heading.append(copy);

    const stepper = createElement("div", "tabletop-custom-resource__stepper");
    const counter = createElement("div", "tabletop-number-stepper");
    const decrease = createElement("button", "tabletop-number-stepper__adjust", "−");
    decrease.type = "button";
    decrease.disabled = resource.current <= 0;
    decrease.setAttribute("aria-label", `${resource.label}減少 1`);
    decrease.addEventListener("click", () => {
      globalScope.TabletopMode?.setCustomResourceCurrent(resource.id, resource.current - 1);
      announce(`${resource.label}已減少為 ${Math.max(0, resource.current - 1)}。`);
    });
    const current = createElement(
      "button",
      "tabletop-number-stepper__value",
      formatResourceAmount(resource.current, resource.max)
    );
    current.type = "button";
    current.setAttribute("aria-haspopup", "dialog");
    current.setAttribute(
      "aria-label",
      `${resource.label}剩餘 ${resource.current}/${resource.max}；點擊直接設定`
    );
    current.addEventListener("click", async () => {
      const latest = globalScope.TabletopMode?.getCustomResources?.()
        .find(item => item.id === resource.id);
      if (!latest) return;
      const next = await requestResourceValue({
        label: latest.label,
        current: latest.current,
        maximum: latest.max,
        trigger: current
      });
      if (next === false) return;
      globalScope.TabletopMode?.setCustomResourceCurrent(resource.id, next);
      announce(`${latest.label}已設定為 ${next}。`);
    });

    const increase = createElement("button", "tabletop-number-stepper__adjust", "+");
    increase.type = "button";
    increase.disabled = resource.current >= resource.max;
    increase.setAttribute("aria-label", `${resource.label}增加 1`);
    increase.addEventListener("click", () => {
      globalScope.TabletopMode?.setCustomResourceCurrent(resource.id, resource.current + 1);
      announce(`${resource.label}已增加為 ${Math.min(resource.max, resource.current + 1)}。`);
    });
    const refill = createElement("button", "tabletop-compact-button", "回滿");
    refill.type = "button";
    refill.disabled = resource.current >= resource.max;
    refill.setAttribute("aria-label", `只將${resource.label}回滿`);
    refill.addEventListener("click", () => {
      globalScope.TabletopMode?.setCustomResourceCurrent(resource.id, resource.max);
      announce(`${resource.label}已回滿。`);
    });
    counter.append(decrease, current, increase);
    stepper.append(counter, refill);
    const meter = createResourceMeter(resource.current, resource.max);

    const actions = createElement("div", "tabletop-custom-resource__actions");
    const edit = createElement("button", "tabletop-compact-button", "編輯");
    edit.type = "button";
    edit.addEventListener("click", () => openCustomResourceForm(resource));
    const remove = createElement("button", "tabletop-compact-button tabletop-danger-button", "刪除");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      const confirmed = await globalScope.AppDialog?.requestDecision({
        title: `刪除「${resource.label}」`,
        message: "這會從角色資料移除這筆手動資源，且無法復原。其他角色欄位不受影響。",
        cancelLabel: "取消",
        confirmLabel: "刪除資源",
        intent: "danger",
        dismissOnBackdrop: false,
        trigger: remove
      });
      if (!confirmed) return;
      globalScope.TabletopMode?.removeCustomResource(resource.id);
      announce(`已刪除${resource.label}。`);
      globalScope.requestAnimationFrame(() => {
        elements.customAdd?.focus({ preventScroll: true });
      });
    });
    actions.append(edit, remove);
    item.append(heading, stepper, meter, actions);
    return item;
  }

  function renderCustomResources() {
    if (!elements.customList) return;
    const resources = globalScope.TabletopMode?.getCustomResources?.() || [];
    if (!resources.length) {
      const empty = createElement("div", "tabletop-empty-state");
      empty.append(
        createElement("strong", "", "還沒有自訂資源"),
        createElement("p", "", "新增可手動追蹤的次數或點數。")
      );
      elements.customList.replaceChildren(empty);
      return;
    }
    elements.customList.replaceChildren(...resources.map(createCustomResourceItem));
  }

  function render() {
    if (!initialized || globalScope.TabletopMode.getMode() !== "tabletop"
      || globalScope.TabletopMode.getPanel() !== "resources") return;
    renderBuiltInResources();
    renderCustomResources();
  }

  function scheduleRender(event) {
    if ((event?.type === "input" || event?.type === "change")
      && !globalScope.TabletopMode.isCharacterFieldEvent(event)) return;
    if (globalScope.TabletopMode?.getMode?.() !== "tabletop"
      || globalScope.TabletopMode.getPanel() !== "resources" || scheduledRender) return;
    scheduledRender = requestAnimationFrame(() => {
      scheduledRender = 0;
      render();
    });
  }

  function bindResourceTabs() {
    const tabs = Array.from(document.querySelectorAll("[data-tabletop-resource-tab]"));
    function selectTab(next) {
      if (next.getAttribute("aria-selected") === "true") return;
      // 只切換現有面板，保留自訂資源草稿、共用物品欄和本次使用的分類。
      tabs.forEach(tab => {
        const selected = tab === next;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        tab.classList.toggle("is-active", selected);
        document.getElementById(tab.getAttribute("aria-controls")).hidden = !selected;
      });

      // 只捲回被固定列蓋住的部分。離開主分頁再回來時，捲動位置仍由 TabletopMode 還原。
      const bar = next.parentElement;
      const offset = bar.getBoundingClientRect().top - bar.parentElement.getBoundingClientRect().top;
      if (offset > 0) globalScope.scrollBy(0, -offset);
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectTab(tab));
      tab.addEventListener("keydown", event => {
        let target;
        switch (event.key) {
          case "ArrowLeft":
          case "ArrowUp": target = (index + tabs.length - 1) % tabs.length; break;
          case "ArrowRight":
          case "ArrowDown": target = (index + 1) % tabs.length; break;
          case "Home": target = 0; break;
          case "End": target = tabs.length - 1; break;
          default: return;
        }
        event.preventDefault();
        selectTab(tabs[target]);
        tabs[target].focus({ preventScroll: true });
      });
    });
  }

  function init() {
    Object.assign(elements, {
      restResources: document.getElementById("tabletop-rest-resources"),
      characterResources: document.getElementById("tabletop-character-resources"),
      customList: document.getElementById("tabletop-custom-resources"),
      customAdd: document.getElementById("tabletop-custom-resource-add"),
      customForm: document.getElementById("tabletop-custom-resource-form"),
      customId: document.getElementById("tabletop-custom-resource-id"),
      customLabel: document.getElementById("tabletop-custom-resource-label"),
      customCurrent: document.getElementById("tabletop-custom-resource-current"),
      customMax: document.getElementById("tabletop-custom-resource-max"),
      customRecovery: document.getElementById("tabletop-custom-resource-recovery"),
      customError: document.getElementById("tabletop-custom-resource-error"),
      customCancel: document.getElementById("tabletop-custom-resource-cancel"),
      status: document.getElementById("tabletop-resource-status")
    });
    if (!elements.restResources || !elements.characterResources || !elements.customForm || !globalScope.TabletopMode) return;
    initialized = true;

    bindResourceTabs();

    elements.customAdd.addEventListener("click", () => {
      if (elements.customForm.hidden) openCustomResourceForm();
      else closeCustomResourceForm();
    });
    elements.customCancel.addEventListener("click", () => closeCustomResourceForm());
    elements.customForm.addEventListener("submit", handleCustomResourceSubmit);
    document.addEventListener("change", scheduleRender);
    globalScope.addEventListener("tabletopstatechange", scheduleRender);
    globalScope.addEventListener("dicerollmodechange", scheduleRender);
    globalScope.addEventListener("spellmanagementchange", scheduleRender);
    globalScope.addEventListener("modechange", scheduleRender);
    globalScope.addEventListener("tabletop-panelchange", event => {
      if (event.detail?.panel === "resources") scheduleRender();
    });

    [document.getElementById("tab-basic"), document.getElementById("tab-spells")]
      .filter(Boolean)
      .forEach(root => {
        if (!globalScope.MutationObserver) return;
        new MutationObserver(scheduleRender).observe(root, {
          childList: true,
          subtree: true,
          attributes: true
        });
      });
    render();
  }

  globalScope.TabletopResources = Object.freeze({
    getFeatHealingStatus,
    requestFeatHealing,
    renderSpellSlots,
    setCanonicalCheckbox,
    describeSlotRecovery,
    openShortRest: (source, trigger) => openRest("shortRest", trigger, { source }),
    refresh: scheduleRender
  });

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", init);
  }
})(typeof window !== "undefined" ? window : globalThis);
