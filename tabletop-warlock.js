// 契術師的跑團結算：契約武器命中時的魔能斬擊與啜飲生機、巧取魔源、黑暗之賜，以及指定戲法的祈喚提示。
// 命中、每回合一次與目標體型由玩家確認，網站負責骰式、契約法術位、生命骰與臨時 HP。
(function attachTabletopWarlock(globalScope) {
  "use strict";

  const SMITE = "warlock-eldritch-smite";
  const LIFEDRINKER = "warlock-lifedrinker";
  const SPEAR = "warlock-eldritch-spear";
  const REPELLING = "warlock-repelling-blast";
  const ONCE = "每回合 1 次";

  const mode = () => globalScope.TabletopMode;
  const warlockLevel = () => globalScope.getCharacterClassLevel?.("warlock", null, { blank: 0 }) || 0;
  const has = id => Boolean(globalScope.hasWarlockInvocation?.(id));
  const invocationName = id => globalScope.getEffectiveBuiltinInvocations?.().find(item => item.id === id)?.name || "";
  const damageLabel = type => globalScope.getDamageTypeLabel?.(type) || type;
  const warn = message => globalScope.AppDialog.notify(message, { tone: "warning" });

  // 契約魔法的法術位都是同一環。兼職時只算契約魔法卡，不動其他職業的法術位。
  function getPactSlots() {
    const { slotsArePact } = globalScope.getCharacterSpellSlots?.(null, { blank: 0 }) || {};
    const group = mode()?.getCanonicalPactSlotGroup?.()
      || (slotsArePact ? mode()?.getCanonicalSpellSlotGroups?.().find(item => item.controls.length) : null);
    if (!group) return null;
    const controls = group.controls.filter(control => !control.disabled);
    return { level: group.level, total: controls.length,
      available: controls.filter(control => !control.checked).map(control => control.id),
      spent: controls.filter(control => control.checked).map(control => control.id) };
  }

  const pactSlotChoices = () => mode().getActionSpellSlotChoices(1).filter(slot => slot.bank === "pact");

  // 手填攻擊不知道是不是契約武器，由玩家確認。
  const isPactAttack = attack => Boolean(attack) && has("warlock-pact-of-the-blade")
    && (attack.manual || Boolean(globalScope.isPactWeaponHand?.(attack.hand)));

  function getSmite() {
    const slots = has(SMITE) && getPactSlots();
    if (!slots || !slots.available.length) return null;
    const sameActor = mode().captureCombatCheck();
    const [choice] = pactSlotChoices();
    if (!choice) return null;
    const formula = `${slots.level + 1}d8`;
    return {
      name: invocationName(SMITE), condition: `${ONCE}，消耗 1 個 ${slots.level} 環契約法術位`,
      rule: { formula, fixedType: "force" }, damageTypeLabel: damageLabel("force"),
      detail: "目標為巨型或更小時，可使它倒地", slots,
      isCurrent: () => sameActor() && has(SMITE) && getPactSlots()?.level === slots.level,
      spend: () => mode().spendActionSpellSlot(1, choice),
      describeLeft: describePactLeft
    };
  }

  function describePactLeft() {
    const slots = getPactSlots();
    return slots ? `契約法術位剩 ${slots.available.length}／${slots.total} 個。` : "";
  }

  function getLifedrinker() {
    if (!has(LIFEDRINKER)) return null;
    const sameActor = mode().captureCombatCheck();
    return {
      name: invocationName(LIFEDRINKER), optional: ONCE, rule: { formula: "1d6", types: ["necrotic", "psychic", "radiant"] },
      isCurrent: () => sameActor() && has(LIFEDRINKER),
      createExtra: createHitDieControl
    };
  }

  function getPactWeaponBenefits(attack) {
    return isPactAttack(attack) ? [getSmite(), getLifedrinker()].filter(Boolean) : [];
  }

  // 啜飲生機的回血跟著額外傷害一起選，沒追加傷害就不能花生命骰。
  function createHitDieControl() {
    const context = mode().getHitDiceContext();
    const entries = context.entries.filter(entry => entry.remaining > 0);
    if (!entries.length || context.hp === null || !(context.maximumHp > 0) || context.hp >= context.maximumHp) return null;
    const label = document.createElement("label");
    label.className = "tabletop-resolution-target";
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    select.dataset.lifedrinkerDie = "";
    select.add(new Option("不消耗", ""));
    for (const entry of entries) {
      select.add(new Option(`${context.multiple ? entry.name + " " : ""}${entry.expression}（剩 ${entry.remaining} 顆）`, entry.classId));
    }
    label.append("消耗 1 顆生命骰恢復 HP", select);
    return { element: label, setEnabled(enabled) {
      select.disabled = !enabled;
      if (!enabled) select.value = "";
    }, read: () => select.value ? trigger => spendHitDie(select.value, trigger) : null };
  }

  async function spendHitDie(classId, trigger) {
    const entry = mode().getHitDiceContext().entries.find(item => item.classId === classId);
    let manualHealing = null;
    if (!globalScope.DiceRoller?.isEnabled?.()) {
      manualHealing = await globalScope.AppDialog.requestNumber({
        title: "啜飲生機", trigger, message: `請手動擲 ${entry?.expression || "1 顆生命骰"}，至少恢復 1 點。`,
        inputLabel: "恢復的 HP", min: 1, max: 999, cancelLabel: "不消耗", confirmLabel: "恢復 HP"
      });
      if (!Number.isInteger(manualHealing)) return "";
    }
    const before = mode().getLifeStatus().currentHp;
    const result = mode().spendHitDice({ classId, manualHealing });
    if (!result.ok) return `生命骰未消耗：${result.reason}`;
    // 生命骰紀錄末尾的目前 HP 改用前後對照。
    return `啜飲生機：${result.records.map(record => record.split("；HP ")[0]).join("；")}；${globalScope.TabletopResolution.describeOwnHp(before, true)}`;
  }

  // 沒走攻擊結算時的單獨擲骰。先確認命中，再扣契約法術位。
  async function rollOnHit(id, trigger) {
    const benefit = id === SMITE ? getSmite() : getLifedrinker();
    if (!benefit || mode().isCharacterIncapacitated()) return;
    const content = document.createElement("div");
    const { formula, types, fixedType } = benefit.rule;
    let type = null;
    if (types) {
      const label = document.createElement("label");
      label.className = "tabletop-resolution-target";
      type = document.createElement("select");
      type.dataset.stateTransient = "true";
      types.forEach(value => type.add(new Option(damageLabel(value), value)));
      label.append("傷害類型", type);
      content.append(label);
    }
    const extra = benefit.createExtra?.();
    if (extra) content.append(extra.element);
    const { criticalExpression } = globalScope.TabletopResolution;
    const byHand = !globalScope.DiceRoller?.isEnabled?.();
    const choice = await globalScope.AppDialog.showContent({
      title: benefit.name, trigger, content, cancelLabel: "取消",
      message: `${ONCE}，契約武器命中時使用。${benefit.slots ? `消耗 1 個 ${benefit.slots.level} 環契約法術位（${benefit.slots.available.length} → ${benefit.slots.available.length - 1}），` : ""}追加 ${formula} ${type ? "" : damageLabel(fixedType)}傷害。攻擊結算已追加時，請勿重複${byHand ? "使用" : "擲骰"}。`,
      actions: [{ value: "critical", label: "重擊" + (byHand ? " " + criticalExpression(formula) : "") },
        { value: "hit", label: "命中" + (byHand ? " " + formula : ""), intent: "primary" }]
    });
    if (!choice) return;
    if (!benefit.isCurrent() || (benefit.spend && !benefit.spend())) return warn("角色或資源已變更，這次沒有消耗資源。");
    const heal = await extra?.read()?.(trigger);
    const critical = choice === "critical";
    // 骰式已在按鈕上選過，手擲不必再開一個視窗。
    if (byHand) {
      const damage = `${benefit.name}：擲 ${critical ? criticalExpression(formula) : formula} ${damageLabel(type?.value || fixedType)}傷害。`;
      return globalScope.AppDialog.notify([damage, benefit.detail && benefit.detail + "。", benefit.describeLeft?.(), heal].filter(Boolean).join(""), { tone: "success" });
    }
    if (heal) globalScope.AppDialog.notify(heal);
    globalScope.TabletopResolution.present([{
      label: `${benefit.name}${critical ? "・重擊" : ""}｜${damageLabel(type?.value || fixedType)}`, kind: "damage", target: "display",
      expression: critical ? globalScope.TabletopResolution.criticalExpression(formula) : formula, detail: benefit.detail || ""
    }], { title: benefit.name + "傷害", trigger });
  }

  const ON_HIT_IDS = Object.freeze([SMITE, LIFEDRINKER]);

  function getOnHitAction(option) {
    const id = ON_HIT_IDS.find(item => item === option?.featureId);
    if (!id || !has(id)) return null;
    const slots = id === SMITE ? getPactSlots() : null;
    const blocked = mode().isCharacterIncapacitated() ? "失能時無法使用" : slots && !slots.available.length ? "沒有可用的契約法術位" : "";
    return {
      primary: { label: globalScope.DiceRoller?.isEnabled?.() ? "擲額外傷害" : "使用" + invocationName(id), disabled: Boolean(blocked), run: trigger => rollOnHit(id, trigger) },
      status: blocked || (slots ? `消耗 1 個 ${slots.level} 環契約法術位 · 剩餘 ${slots.available.length}/${slots.total}` : ONCE)
    };
  }

  // 巧取魔源：能恢復幾格由內容檔的數值公式決定，已用掉的比較少時只補已用掉的。
  function getSlotRecovery(limit) {
    const slots = getPactSlots();
    const count = slots ? Math.min(limit, slots.spent.length) : 0;
    return { slots, count, unavailable: !slots ? "目前沒有契約魔法法術位" : count ? "" : "契約法術位已全滿，無須恢復" };
  }

  // 次數和法術位一起成立。法術位已變動時不扣次數。
  function recoverSlots(limit, spendUse) {
    const { slots, count } = getSlotRecovery(limit);
    if (!count) return 0;
    const controls = slots.spent.slice(0, count).map(id => document.getElementById(id));
    if (controls.some(control => !(control instanceof HTMLInputElement) || !control.checked || control.disabled) || !spendUse()) return 0;
    controls.forEach(control => { control.checked = false; });
    ["input", "change"].forEach(type => controls[0].dispatchEvent(new Event(type, { bubbles: true })));
    return count;
  }

  // 黑暗之賜沒有次數，也不需要動作。已有臨時 HP 時由玩家選擇要保留哪一份。
  function getBlessingAction() {
    const amount = () => {
      const context = globalScope.ActionPanel.getClassValueContext("warlock");
      return context.abilityScores.cha ? globalScope.evaluateClassValue("warlock", "darkOnesBlessingTempHp", context) : 0;
    };
    const value = amount();
    if (!Number.isInteger(value) || value < 1) return null;
    return {
      primary: { label: `獲得 ${value} 點臨時 HP`, run(trigger) {
        if (!trigger.isConnected || amount() !== value || !mode().hasCurrentClassFeature("warlock-dark-ones-blessing")) {
          return warn("角色狀態已變更，請重新確認。");
        }
        return globalScope.TabletopResolution.run([{ label: "黑暗之賜", effect: { kind: "temporary-hp", target: "self", fixed: value } }],
          { title: "黑暗之賜", sourceLabel: "黑暗之賜", trigger, directEffect: true });
      } },
      status: `目前臨時 HP ${mode().getLifeStatus().temporaryHp}`
    };
  }

  // 指定戲法的祈喚只影響契術師來源的那個戲法。
  function getCantripNotes(entry) {
    if (!entry || entry.itemSpell || entry.spellClass !== "warlock" || entry.spell?.level !== 0) return [];
    const targets = id => globalScope.getInvocationCantripSelections?.(id) || [];
    const notes = [];
    if (targets(SPEAR).includes(entry.spellId)) {
      const feet = globalScope.SpellCatalog.getCastTraits(entry.spellId)?.range?.feet;
      if (feet) notes.push({ name: invocationName(SPEAR), detail: `射程 ${feet} 呎延長為 ${feet + warlockLevel() * 30} 呎。` });
    }
    if (targets(REPELLING).includes(entry.spellId)) {
      notes.push({ name: invocationName(REPELLING), onHit: true, detail: "每次命中大型或更小的生物時，可將它往遠離你的方向直線推開最多 10 呎。" });
    }
    return notes;
  }

  globalScope.TabletopWarlock = Object.freeze({
    patron: typeof createLocalPatronFeatures === "function" ? createLocalPatronFeatures({ warlockLevel }) : null,
    getPactSlots, getPactWeaponBenefits, getOnHitAction, getSlotRecovery, recoverSlots, getBlessingAction, getCantripNotes
  });
})(typeof window !== "undefined" ? window : globalThis);
