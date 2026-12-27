// 牧師與復原、增益法術的跑團結算：驅散不死生物的結果、戲法造成傷害後的臨時 HP、解除狀態，以及對自己生效的增益。
// 這些法術不限牧師，其他職業、卷軸與物品施放也走這裡。目標、距離與豁免由玩家確認。
(function attachTabletopCleric(globalScope) {
  "use strict";

  const IMPROVED = "cleric-improved-blessed-strikes";
  const POTENT = "cleric-blessed-strikes-potent-spellcasting";
  const mode = () => globalScope.TabletopMode;

  function element(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function createButton(label, run) {
    const button = element("button", "tabletop-compact-button", label);
    button.type = "button";
    button.addEventListener("click", run);
    return button;
  }

  const createTargetPicker = (...args) => globalScope.TabletopResolution.createTargetPicker(...args);

  const listNames = names => names.length < 2 ? names.join("") : `${names.slice(0, -1).join("、")}或${names[names.length - 1]}`;

  // ── 驅散不死生物：DC 在使用前後都列出來，玩家可以直接唸給 DM 聽。
  const turnUndeadSave = ({ dc }) => `請 DM 為你選的每個不死生物擲感知豁免（${dc === null ? "對抗你的牧師法術豁免 DC" : "DC " + dc}）。`;

  function showTurnUndead(rule, status, trigger) {
    const content = element("div", "tabletop-result-summary");
    const list = element("ul");
    list.append(...[turnUndeadSave(rule), "失敗：恐慌並失能 1 分鐘，在自己的回合會盡可能遠離你。",
      "提前結束：它受到傷害，或你失能、死亡。"].map(line => element("li", "", line)));
    content.append(list, element("p", "", status));
    return globalScope.AppDialog.showContent({ title: "驅散不死生物", content, trigger, confirmLabel: "完成" });
  }

  // ── 強化神佑打擊（強力施法）：戲法造成傷害後，在結果下方直接給臨時 HP。
  function getVitality(spell, spellClass) {
    const level = globalScope.getCharacterClassLevel?.("cleric");
    if (!level || spell?.level !== 0 || spellClass !== "cleric" || !globalScope.SpellCatalog.hasDamageOutcome(spell.spellId)
      || !globalScope.hasClassFeature("cleric", IMPROVED, level) || !globalScope.isCharacterClassOptionChecked(POTENT)) return null;
    const amount = globalScope.evaluateClassValue("cleric", "potentSpellcastingTempHp", globalScope.ActionPanel.getClassValueContext("cleric"));
    const feature = globalScope.getClassFeatureRules("cleric").find(item => item.id === IMPROVED);
    return amount > 0 ? { amount, name: feature.name } : null;
  }

  function createVitalityFollowup(spell, spellClass) {
    const vitality = getVitality(spell, spellClass);
    if (!vitality) return null;
    const { amount, name } = vitality;
    const sameActor = mode().captureCombatCheck();
    const root = element("section", "tabletop-spell-followup");
    const text = element("p", "", `有生物受到傷害時，你可以給 1 個生物 ${amount} 點臨時 HP（${name}）。要給誰？`);
    text.setAttribute("role", "status");
    text.tabIndex = -1;
    const actions = element("div", "tabletop-spell-followup__actions");
    root.append(text, actions);
    const update = (message, buttons = []) => {
      text.textContent = message;
      actions.replaceChildren(...buttons);
      actions.hidden = !buttons.length;
      text.focus({ preventScroll: true });
    };
    const grant = previous => {
      if (!sameActor() || mode().getLifeStatus().temporaryHp !== previous
        || !mode().grantTemporaryHitPoints(amount, { sourceLabel: name, replace: true }).ok) {
        return update(`角色狀態已變更，請自行記錄 ${amount} 點臨時 HP。`);
      }
      update(`你獲得 ${amount} 點臨時 HP。`);
    };
    actions.append(createButton("給自己", () => {
      const previous = mode().getLifeStatus().temporaryHp;
      if (!previous) return grant(previous);
      update(`你已有 ${previous} 點臨時 HP，新舊不能相加。要用哪一份？`, [
        createButton(`保留 ${previous} 點`, () => update(`保留原有 ${previous} 點臨時 HP。`)),
        createButton(`換成 ${amount} 點`, () => grant(previous))
      ]);
    }), createButton("給他人（60 呎內）", () => update(`請對方記錄 ${amount} 點臨時 HP。若對方已有臨時 HP，兩份不能相加，選一份保留。`)));
    return root;
  }

  // ── 解除狀態。
  // 次級、高等復原術：選自己時只列目前標記的狀態，其他效果由玩家自行處理。
  function createRestorationControl(rule, onChange) {
    if (!rule?.choose) return null;
    const names = mode().getConditionNames;
    const root = element("div", "tabletop-cast-form");
    const target = createTargetPicker("這次對誰施放？", [["self", "自己"], ["other", "他人"]]);
    const choices = element("div");
    root.append(target.element, choices);

    const { exhaustionLevel } = mode().collectState();
    const own = [
      ...rule.conditions.filter(key => mode().getRemovableConditions([key]).length).map(key => ({ key, label: names([key])[0], result: `解除${names([key])[0]}` })),
      ...(rule.exhaustion && exhaustionLevel ? [{ exhaustion: 1, label: `力竭 ${exhaustionLevel} 級 → ${exhaustionLevel - 1} 級`,
        result: `力竭 ${exhaustionLevel} 級 → ${exhaustionLevel - 1} 級` }] : []),
      ...(rule.other || []).map(label => ({ label, result: `請自行移除${label}` }))
    ];
    const everything = listNames([...names(rule.conditions), ...(rule.exhaustion ? ["1 級力竭"] : []), ...(rule.other || [])]);
    let picked = own.length === 1 ? own[0] : null;
    const render = () => {
      choices.replaceChildren();
      if (target.value === "other") choices.append(element("p", "tabletop-cast-form__hint", `和對方確認要移除哪 1 項：${everything}。`));
      if (target.value !== "self") return;
      if (!own.length) {
        choices.append(element("p", "tabletop-cast-form__hint", `你目前沒有標記${listNames(names(rule.conditions))}。仍可施放，效果請自行處理。`));
        return;
      }
      const group = element("fieldset", "tabletop-cast-form__methods");
      group.append(element("legend", "", "要移除哪一項？"));
      own.forEach(item => {
        const label = element("label", "tabletop-cast-form__choice");
        const input = document.createElement("input");
        input.type = "radio";
        input.name = "tabletop-cast-restoration";
        input.dataset.stateTransient = "true";
        input.checked = item === picked;
        input.addEventListener("change", () => { picked = item; onChange(); });
        label.append(input, item.label);
        group.append(label);
      });
      choices.append(group);
    };
    target.element.addEventListener("change", () => { render(); onChange(); });

    return {
      element: root,
      getError: () => !target.value ? "請先選這次施放的對象。"
        : target.value === "self" && own.length && !picked ? "請先選要移除的項目。" : "",
      focus: () => (target.value ? choices.querySelector("input") : target)?.focus(),
      read: () => Object.freeze({ target: target.value, ...(target.value === "self" && picked ? { picked } : {}), everything })
    };
  }

  function settleRestoration(restoration) {
    if (!restoration) return [];
    const { target, picked, everything } = restoration;
    if (target === "other") return [`請對方在自己的角色卡移除 1 項：${everything}。`];
    if (!picked) return ["自己：沒有標記中的狀態可解除，效果請自行處理。"];
    if (picked.key || picked.exhaustion) mode().endOwnConditions(picked.key ? [picked.key] : [], { exhaustion: picked.exhaustion });
    return [`自己：${picked.result}。`];
  }

  // 醫療術這類隨治療解除狀態的法術。自己有標記時直接解除，他人請對方處理。
  function createConditionNote(note) {
    if (!note) return null;
    const list = element("ul", "tabletop-spell-followup__totals");
    list.append(element("li", "", note));
    return list;
  }

  function settleHealingConditions(rule, target, undo) {
    if (!rule || rule.choose || !["self", "display"].includes(target)) return "";
    if (target === "display") return `請對方一併解除${mode().getConditionNames(rule.conditions).join("、")}。`;
    const ended = mode().endOwnConditions(rule.conditions, { undo });
    return ended.length ? `你的${ended.join("、")}已解除。` : "";
  }

  // ── 群體醫療術：總量由玩家分配，自己拿到的部分直接更新 HP。
  // readOther 是先治療他人時，神佑醫者已經為自己恢復的點數。
  function createDividedHealingControl(total, readBonus, readOther, onChange) {
    const root = element("div", "tabletop-cast-form");
    const target = createTargetPicker("這次治療誰？", [["self", "自己"], ["display", "他人"], ["both", "自己和他人"]]);
    const own = element("label", "tabletop-cast-form__field");
    const input = document.createElement("input");
    input.type = "number";
    input.inputMode = "numeric";
    input.min = "1";
    own.append(element("span", "", "分給自己幾點？"), input);
    const hint = element("p", "tabletop-cast-form__hint");
    hint.setAttribute("aria-live", "polite");
    root.append(target.element, own, hint);
    input.dataset.stateTransient = "true";
    const { currentHp, maximumHp } = mode().getLifeStatus();
    const missing = currentHp === null || !(maximumHp > 0) ? 0 : Math.max(0, maximumHp - currentHp);
    const maximum = Math.max(1, Math.min(total, missing));
    input.max = String(maximum);
    const self = () => target.value === "self" || target.value === "both";
    const valid = () => !input.validity.badInput && Number.isInteger(input.valueAsNumber) && input.valueAsNumber >= 1 && input.valueAsNumber <= maximum;
    const extra = () => target.value === "both" ? readOther() : 0;
    const suggest = () => Math.max(1, Math.min(maximum, missing - extra() - readBonus()));
    let suggested = "";
    const update = () => {
      own.hidden = !self();
      const rest = self() ? (valid() ? total - input.valueAsNumber : null) : total;
      hint.textContent = !target.value || rest === null ? ""
        : (self() ? `你還差 ${missing} 點補滿。`
          + (extra() ? `神佑醫者會恢復 ${extra()} 點，生命門徒另加 ${readBonus()} 點，所以填 ${suggest()} 就夠。`
            : readBonus() ? `生命門徒另加 ${readBonus()} 點，所以填 ${suggest()} 就夠。` : "") : "")
          + (target.value === "self" ? "" : `其他生物共可分 ${rest} 點。`);
    };
    target.element.addEventListener("change", () => {
      // 換對象時更新建議值，玩家自己填過的不動。
      if (self() && (!input.value || input.value === suggested)) input.value = suggested = String(suggest());
      update();
      onChange();
    });
    input.addEventListener("input", () => { update(); onChange(); });
    update();
    return {
      element: root, read: () => target.value || null, readOwn: () => self() ? input.valueAsNumber : 0,
      getError: () => self() && !valid() ? `分給自己的點數請填 1～${maximum}。` : "",
      focus: () => (self() && !valid() ? input : target).focus()
    };
  }

  function settleDividedHealing({ ownHealing, healsOther }, { total, bonus, undo, conditions }) {
    const lines = [];
    if (ownHealing) {
      const { ok } = mode().restoreHitPoints(ownHealing + bonus, { sourceLabel: "群體醫療術", undo });
      const ended = mode().endOwnConditions(conditions, { undo: mode().getUndoToken() });
      if (!ok) lines.push(`你的 HP 沒有自動更新，請手動恢復 ${ownHealing + bonus} 點。`);
      if (ended.length) lines.push(`你的${ended.join("、")}已解除。`);
    }
    if (healsOther) {
      const rest = Number.isInteger(total) ? `${total - ownHealing} 點` : `${total} 點${ownHealing ? `，扣掉自己的 ${ownHealing} 點` : ""}`;
      lines.push(`其他生物：共可分配 ${rest}。${bonus ? `每個受治療的生物另加 ${bonus} 點。` : ""}請對方解除${mode().getConditionNames(conditions).join("、")}。`);
    }
    return lines;
  }

  // ── 虔誠護盾、祝福術、英雄氣概、援助術、防死結界：自己是目標時直接生效，他人請對方在自己的角色卡記錄。
  const isOnSelf = target => target === "self" || target === "both";

  function getBlessingRule(spellId) {
    const rule = globalScope.SpellCatalog.getPersistentEffect?.(spellId);
    return rule && (rule.invisibility || rule.acBonus || rule.attackSaveDie || rule.turnTemporaryHp || rule.raisesMaximumHp || rule.zeroHpReplacement) ? rule : null;
  }

  const getHpIncrease = (rule, level) => globalScope.SpellCatalog.resolveCastOutcomes(rule.spellId, { effectiveLevel: level })[0].fixed;

  function describeBlessing(rule, level) {
    if (rule.invisibility) return rule.invisibility === "forDuration" ? "隱形，攻擊或施法後仍有效" : "隱形，攻擊、造成傷害或施法後現身";
    return rule.acBonus ? `AC +${rule.acBonus}`
      : rule.attackSaveDie ? `攻擊檢定和豁免加 ${rule.attackSaveDie}`
      : rule.turnTemporaryHp ? "免疫恐慌，目標的每個回合開始時獲得臨時 HP"
        : rule.raisesMaximumHp ? `目前 HP 和最大 HP 各 +${getHpIncrease(rule, level)}`
          : `HP 第一次降到 0 時改為 ${rule.zeroHpReplacement}，然後結束`;
  }

  function createBlessingControl(spellId, onChange, selfOnly = false) {
    const rule = getBlessingRule(spellId);
    if (!rule) return null;
    if (rule.invisibility && (selfOnly || rule.invisibility === "keepDouble")) {
      return { element: element("p", "tabletop-cast-form__hint", "對自己施放。"), read: () => "self",
        getError: () => "", update() {}, describe: () => describeBlessing(rule) };
    }
    const root = element("div", "tabletop-cast-form");
    const { baseLevel, upcastTargets } = globalScope.SpellCatalog.getCastMetadata(spellId);
    const countTargets = level => (rule.targets || 1) + (upcastTargets ? level - baseLevel : 0);
    const several = Boolean(rule.targets || upcastTargets);
    const target = createTargetPicker("這次對誰施放？",
      [["self", "自己"], ["other", "他人"], ...(several ? [["both", "自己和他人"]] : [])]);
    const hint = element("p", "tabletop-cast-form__hint");
    hint.setAttribute("aria-live", "polite");
    root.append(target.element, hint);
    // 同名法術不相加，施放前先讓玩家知道這次有沒有用。
    const describeActive = level => {
      const { aidBonus = 0, deathWardActive } = mode().collectState();
      if (rule.zeroHpReplacement) return deathWardActive ? `你已有${rule.name}，再施放也只會擋下 1 次。` : "";
      if (!rule.raisesMaximumHp || !aidBonus) return "";
      const missing = getHpIncrease(rule, level) - aidBonus;
      return `你已有${rule.name} +${aidBonus}，效果不疊加。` + (missing > 0 ? `這次只補上 ${missing} 點。` : "這次你的 HP 不會增加。");
    };
    let castLevel = baseLevel;
    let reported = "";
    const getCountError = () => target.value === "both" && countTargets(castLevel) < 2
      ? `${castLevel} 環只能選 1 個目標。要選自己和他人，請改用 ${castLevel + 1} 環以上。` : "";
    const update = (level = castLevel) => {
      castLevel = level;
      const count = countTargets(level);
      hint.textContent = getCountError() || (several && count > 1 && target.value !== "self" ? `最多 ${count} 個目標${target.value === "other" ? "" : "，你也算 1 個"}。` : "")
        + (isOnSelf(target.value) ? describeActive(level) : "");
      hint.hidden = !hint.textContent || hint.textContent === reported;
    };
    target.element.addEventListener("change", () => { reported = ""; update(); onChange(); });
    update();
    return {
      element: root, read: () => target.value,
      // 已有同名效果時，摘要寫這次實際的變化，不和上方提示矛盾。
      describe(level) {
        const { aidBonus = 0 } = mode().collectState();
        if (!rule.raisesMaximumHp || !aidBonus || !isOnSelf(target.value)) return describeBlessing(rule, level);
        const missing = getHpIncrease(rule, level) - aidBonus;
        return (missing > 0 ? `你的目前 HP 和最大 HP 再各 +${missing}` : `你的 HP 不變（已有${rule.name} +${aidBonus}）`)
          + (target.value === "both" ? `，其他目標各 +${getHpIncrease(rule, level)}` : "");
      }, focus: () => target.focus(), update,
      getError() {
        if (!target.value) return "請先選這次施放的對象。";
        if (getCountError()) {
          // 錯誤會用紅字列出，改選之前不再顯示同一句提示。
          reported = getCountError();
          return reported;
        }
        const { currentHp, maximumHp } = mode().getLifeStatus();
        return rule.raisesMaximumHp && isOnSelf(target.value) && (currentHp === null || !(maximumHp > 0))
          ? "請先填寫目前與最大 HP，才能對自己施放。未消耗資源。" : "";
      }
    };
  }

  // 角色卡還沒有 AC，或 AC 由玩家指定、規則固定時，加值不會反映在畫面上。
  function isAcBonusCounted() {
    const sources = mode().getEffectSources();
    const read = list => mode().getDruidEffectiveValue("ac-display", undefined, list);
    return Boolean(document.getElementById("ac-display")?.value.trim() || mode().getShapeForm())
      && read(sources) !== read(sources.filter(({ source }) => source.kind !== "spell"));
  }

  // 專注與施法資源已處理完。自己的部分直接套用，結果逐行列出。
  function settleBlessing(spellId, { spellTarget, effectiveLevel, extended, grantedStateId }, modifier) {
    const rule = spellTarget && getBlessingRule(spellId);
    if (!rule) return [];
    const lines = [];
    const concentrating = mode().getConcentrationSpellId() === spellId;
    const duration = extended ? rule.duration.replace(/\d+/u, count => String(count * 2)) : rule.duration;
    if (isOnSelf(spellTarget)) {
      if (grantedStateId) mode().markStateOnSelf(grantedStateId);
      if (rule.raisesMaximumHp) {
        const { before, after, previous } = mode().applyAid(getHpIncrease(rule, effectiveLevel));
        lines.push(after.maximumHp > before.maximumHp
          ? `你的 HP：${before.currentHp}／${before.maximumHp} → ${after.currentHp}／${after.maximumHp}（已更新）`
          : `自己：已有${rule.name} +${previous}，效果不疊加，HP 不變。`);
      } else if (rule.zeroHpReplacement) {
        mode().setDeathWardActive(true);
        lines.push(`自己：HP 第一次降到 0 時，會自動改為 ${rule.zeroHpReplacement}。`);
      } else if (!mode().isSpellOnSelf(spellId)) lines.push(`自己：${describeBlessing(rule)}。這次施放不需專注，請自行記錄。`);
      else if (rule.invisibility) lines.push("你已隱形。" + (rule.invisibility === "forDuration" ? "攻擊或施法後仍有效。" : "攻擊、造成傷害或施法後現身。"));
      else if (rule.attackSaveDie) lines.push(`自己：攻擊檢定和豁免${mode().getBlessing().reminder}`);
      else if (rule.turnTemporaryHp) lines.push("自己：免疫恐慌。" + (mode().getTurnTemporaryHp()
        ? `你的每個回合開始時，按專注卡的「回合開始：獲得 ${mode().getTurnTemporaryHp().amount} 點臨時 HP」。` : "施法屬性調整值不是正數，沒有臨時 HP。"));
      else lines.push(`自己：AC +${rule.acBonus}，${isAcBonusCounted() ? "已自動計入。" : "目前的 AC 無法自動加上，請自行記錄。"}`);
    }
    if (spellTarget !== "self") {
      lines.push((spellTarget === "both" ? "其他目標：" : "對方：") + (rule.raisesMaximumHp
        ? `請把目前 HP 和最大 HP 各加 ${getHpIncrease(rule, effectiveLevel)}。`
        : rule.zeroHpReplacement ? `HP 第一次降到 0 時，請改為 ${rule.zeroHpReplacement}。`
          : rule.invisibility ? "請對方標記隱形。" : rule.acBonus ? `請把 AC 加 ${rule.acBonus}。`
            : rule.turnTemporaryHp ? `免疫恐慌，對方的每個回合開始時獲得 ${Math.max(0, modifier || 0)} 點臨時 HP，請對方自己記。`
              : `每次攻擊檢定和豁免，請多擲 ${rule.attackSaveDie} 加上去。`));
    }
    lines.push(concentrating ? `你停止專注時結束，最長 ${duration}。`
      : grantedStateId ? `效果到期時，請在狀態卡按「結束${rule.name}」。`
        : rule.zeroHpReplacement ? `擋下 1 次就結束，最長 ${duration}。` : `持續 ${duration}。`);
    return lines;
  }

  // ── 希望信標：只在自己專注期間詢問，因為網站不知道別人施放的信標。
  const BEACON = "beacon-of-hope";
  const isBeaconActive = () => mode().getConcentrationSpellId() === BEACON;
  const getBeaconName = () => globalScope.SpellCatalog.getSpell(BEACON).nameZh;

  function createBeaconControl(applicable) {
    if (!applicable || !isBeaconActive()) return null;
    const label = element("label", "tabletop-cast-form__choice");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = true;
    input.dataset.stateTransient = "true";
    label.append(input, `目標有${getBeaconName()}的效果（治療骰直接取最大值）`);
    return { element: label, read: () => input.checked && isBeaconActive() };
  }

  // 取消短休時留一條回頭路，不會因為誤按而失去這次施法的益處。
  async function settleShortRest(spell, ask = false) {
    const sameActor = mode().captureCombatCheck();
    const trigger = document.querySelector(`#tabletop-selected-spells [data-spell-id="${spell.spellId}"]`);
    while (sameActor() && (ask || !await globalScope.TabletopResources.openShortRest(spell.nameZh, trigger))) {
      ask = false;
      if (!await globalScope.AppDialog.requestDecision({
        title: "還沒結算短休", trigger, dismissOnBackdrop: false, cancelLabel: "不結算", confirmLabel: "結算短休",
        message: `${spell.nameZh}給你的短休還沒結算。關閉後就要自己記錄。`
      })) return;
    }
  }

  // ── 治療禱言：先說明短休的益處，玩家按下按鈕才開啟短休。
  function createShortRestFollowup(spell, { healingTarget, healsOther }) {
    if (!globalScope.SpellCatalog.getCastMetadata(spell.spellId)?.grantsShortRest) return null;
    const own = healingTarget === "self";
    const root = element("section", "tabletop-spell-followup");
    const list = element("ul", "tabletop-spell-followup__totals");
    const who = own ? healsOther ? "你和其他受治療的生物" : "你" : "受治療的生物";
    list.append(...[`${who}立刻獲得短休的好處，不用休息 1 小時。`,
      ...(own ? ["按「結算我的短休」，恢復短休能力，之後可用生命骰回血。"] : []),
      ...(healsOther ? ["請其他受治療的玩家各自結算短休。"] : []),
      `完成長休前，同一個生物不能再受${spell.nameZh}影響。`].map(line => element("li", "", line)));
    root.append(list);
    if (own) {
      let started = false;
      const next = createButton("結算我的短休", () => {
        started = true;
        globalScope.DiceRoller.close();
        void settleShortRest(spell);
      });
      // 直接關閉擲骰結果時也提醒，避免漏掉短休。
      globalScope.addEventListener("dicerollermodalchange", function onChange({ detail }) {
        if (detail.open) return;
        globalScope.removeEventListener("dicerollermodalchange", onChange);
        if (!started && next.isConnected) void settleShortRest(spell, true);
      });
      next.classList.add("tabletop-spell-followup__next");
      root.append(next);
    }
    return root;
  }

  globalScope.TabletopCleric = Object.freeze({
    createConditionNote, createDividedHealingControl, settleDividedHealing, isBeaconActive, getBeaconName, createBeaconControl, createShortRestFollowup,
    isOnSelf, createBlessingControl, settleBlessing,
    turnUndeadSave, showTurnUndead, createVitalityFollowup, createRestorationControl, settleRestoration, settleHealingConditions
  });
})(typeof window !== "undefined" ? window : globalThis);
