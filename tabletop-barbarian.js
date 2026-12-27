// 野蠻人的跑團結算：魯莽攻擊的狂怒與殘暴打擊、狂暴中的原初學識、擲先攻時的持久狂暴，以及報復與藉機攻擊。
// 目前是誰的回合、是否命中、本回合用過沒有都由玩家確認，網站負責骰式、擲骰顆數與狂暴次數。
(function attachTabletopBarbarian(globalScope) {
  "use strict";

  const RAGE = "barbarian-rage";
  const RECKLESS = "barbarian-reckless-attack";
  const FRENZY = "barbarian-frenzy";
  const BRUTAL = "barbarian-brutal-strike";
  const PERSISTENT = "barbarian-persistent-rage";
  const PRIMAL_SKILLS = Object.freeze(["體操", "威嚇", "察覺", "隱匿", "求生"]);

  const mode = () => globalScope.TabletopMode;
  const has = id => mode().hasCurrentClassFeature(id);
  const raging = () => mode().isStateActive(RAGE);
  const signed = value => globalScope.formatSignedValue(value);
  const warn = message => globalScope.AppDialog.notify(message, { tone: "warning" });
  const classEntry = () => globalScope.getCharacterClassEntries?.(null, { blank: 0 }).find(entry => entry.classId === "barbarian");
  const classFeatures = () => {
    const entry = classEntry();
    return entry ? globalScope.getClassFeatureRules("barbarian", entry.subclassId).filter(feature => feature.level <= entry.level) : [];
  };
  const classValue = name => globalScope.getClassValueText("barbarian", name, { level: classEntry()?.level }) || "";

  function element(tag, text = "", className = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function describeAttack({ attack, ability }) {
    const damage = attack.damage.map(part => {
      const type = globalScope.getDamageTypeLabel?.(part.damageType) || "";
      return `${part.expression ?? part.fixed}${type && " " + type}`;
    }).join("＋");
    return [ability && `用${globalScope.CharacterAbilityLabels[ability]}`, `命中 ${signed(attack.attackBonus)}`, damage && `傷害 ${damage}`]
      .filter(Boolean).join("，");
  }

  // 選單只放名稱，數值另列一行，窄螢幕才不會截斷。靈巧武器的力量與敏捷各列一項。
  function createAttackField(choices) {
    const wrap = element("div", "", "tabletop-attack-benefit");
    const numbers = element("p");
    let select = null;
    if (choices.length === 1) wrap.append(element("strong", choices[0].label));
    else {
      const label = element("label", "攻擊方式", "tabletop-resolution-target");
      select = document.createElement("select");
      select.dataset.stateTransient = "true";
      choices.forEach((choice, index) => {
        const shared = choices.some(other => other !== choice && other.label === choice.label);
        select.add(new Option(choice.label + (shared ? "・" + globalScope.CharacterAbilityLabels[choice.ability] : ""), String(index)));
      });
      label.append(select);
      wrap.append(label);
      numbers.setAttribute("aria-live", "polite");
    }
    const mastery = element("div");
    let replacement = null;
    const current = () => choices[select ? select.selectedIndex : 0];
    const update = () => {
      numbers.textContent = describeAttack(current());
      replacement = globalScope.TabletopActions.createMasteryReplacement(current().attack.masteries);
      mastery.replaceChildren(...(replacement ? [replacement.element] : []));
      mastery.hidden = !replacement;
    };
    select?.addEventListener("change", update);
    update();
    wrap.append(numbers, mastery);
    return { element: wrap, read: () => ({ ...current(), mastery: replacement?.read() || "" }) };
  }

  // 這些視窗自己問擲幾顆，上一擊留下的優勢一併列在裡面，不另外詢問。
  function appendFollowUps(content) {
    const field = globalScope.TabletopResolution.createFollowUpField();
    if (field) content.append(...field.text.split("\n").map(line => element("p", line)), field.element);
    return field;
  }

  // 名稱粗體、說明另起一行，整張卡都是點擊範圍。
  function createChoiceCopy(name, detail) {
    const copy = element("span", "", "tabletop-cast-metamagic__copy");
    copy.append(element("strong", name), element("small", detail));
    return copy;
  }

  function createRollField(rolls) {
    const group = element("fieldset", "", "tabletop-cast-form__methods");
    group.append(element("legend", "擲骰方式"));
    const inputs = rolls.map(({ name, detail }, index) => {
      const label = element("label", "", "tabletop-cast-form__choice");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "barbarian-attack-roll";
      input.dataset.stateTransient = "true";
      input.checked = index === 0;
      label.append(input, createChoiceCopy(name, detail));
      group.append(label);
      return input;
    });
    return { element: group, read: () => rolls[inputs.findIndex(input => input.checked)],
      setDisadvantage(low) {
        inputs.forEach((input, index) => { input.disabled = low && index !== 1; });
        if (low) inputs[1].checked = true;
      }
    };
  }

  // 網站不記錄回合，是不是本回合第一次命中由玩家判斷，所以預設不勾。
  function getFrenzy() {
    const formula = raging() && has(FRENZY) && classValue("frenzyDice");
    if (!formula) return null;
    const { name } = classFeatures().find(feature => feature.id === FRENZY);
    return {
      name, rule: { sameType: true, formula }, isCurrent: mode().captureStateCheck(RAGE),
      createControl({ critical, typeSelect, expression, typeLabel }) {
        const wrap = element("div", "", "tabletop-attack-benefit");
        const label = element("label", "", "tabletop-cast-form__choice");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.dataset.stateTransient = "true";
        const copy = createChoiceCopy("", "每回合只加 1 次。這回合已經命中過，就不要勾。");
        const update = () => { copy.firstElementChild.textContent = `本回合第一次命中：加${name} ${expression()} ${typeLabel()}傷害`; };
        critical.addEventListener("change", update);
        typeSelect?.addEventListener("change", update);
        update();
        label.append(input, copy);
        wrap.append(label);
        return { element: wrap, get checked() { return input.checked; } };
      }
    };
  }

  // 放棄優勢在擲骰前決定，效果依規則到命中後才選。
  function getBrutalStrike() {
    const features = classFeatures().filter(feature => feature.brutalStrike || feature.id === "barbarian-improved-brutal-strike-17");
    const base = features.find(feature => feature.id === BRUTAL);
    if (!base) return null;
    const effects = features.flatMap(feature => feature.brutalStrike || []);
    const limit = features.some(feature => !feature.brutalStrike) ? 2 : 1;
    const sameActor = mode().captureCombatCheck();
    return {
      name: base.name, rule: { sameType: true, formula: classValue("brutalStrikeDice") || "1d10" },
      isCurrent: () => sameActor() && has(BRUTAL),
      createControl({ critical, typeSelect, expression, typeLabel }) {
        const wrap = element("div", "", "tabletop-attack-benefit");
        const damage = element("p");
        damage.setAttribute("aria-live", "polite");
        const selects = Array.from({ length: limit }, (_, index) => {
          const label = element("label", `${base.name}效果${limit > 1 ? " " + (index + 1) : ""}`, "tabletop-resolution-target");
          const select = document.createElement("select");
          select.dataset.stateTransient = "true";
          select.add(new Option("選擇效果（可不選）", ""));
          for (const effect of effects) select.add(new Option(effect.name, effect.name));
          select.addEventListener("change", update);
          label.append(select);
          const preview = element("p");
          preview.setAttribute("aria-live", "polite");
          wrap.append(label, preview);
          return { select, preview, chosen: () => effects[select.selectedIndex - 1] };
        });
        function update() {
          damage.textContent = `${base.name}：額外 ${expression()} ${typeLabel()}傷害`;
          // 同一次不能選兩個相同的效果。
          const used = selects.map(item => item.select.value).filter(Boolean);
          for (const { select, preview, chosen } of selects) {
            for (const option of select.options) option.disabled = used.includes(option.value) && option.value !== select.value;
            preview.textContent = chosen()?.effect || "";
            preview.hidden = !preview.textContent;
          }
        }
        critical.addEventListener("change", update);
        typeSelect?.addEventListener("change", update);
        update();
        wrap.prepend(damage);
        return { element: wrap, checked: true, read: () => ({
          notes: selects.map(item => item.chosen()).filter(Boolean)
            .map(({ name, effect }) => ({ text: `${name}：${effect}`, strong: [0, name.length] }))
        }) };
      }
    };
  }

  function attackSources({ attack, resolve }, ability = attack.ability) {
    const context = {
      d20Kind: "attack", d20Target: attack.hand && "attack:" + attack.hand, ability,
      attack: resolve && !attack.transientWeapon ? "beast" : attack.weaponKind === "unarmed" ? "unarmed" : "weapon", ranged: attack.mode === "ranged",
      weapon: attack.transientWeapon || (attack.hand && globalScope.getHandWeaponName(attack.hand))
    };
    const sources = globalScope.getTabletopRollSources(context);
    return { ...sources, notes: globalScope.TabletopResolution.getD20RollNotes(context, sources) };
  }

  // 魯莽攻擊只影響力量攻擊，視窗裡的數值一律用力量計算。
  async function requestReckless(trigger) {
    const sameActor = mode().captureCombatCheck();
    const choices = globalScope.TabletopActions.getAttackChoices({ strength: true });
    if (!choices.length) return warn("目前沒有可用力量進行的攻擊。請確認力量值與手上的武器。");
    const title = classFeatures().find(feature => feature.id === RECKLESS)?.name;
    const brutal = getBrutalStrike();
    const attackField = createAttackField(choices);
    const rollField = createRollField([
      { name: "擲 2 顆取高", detail: `一般選這個，${title}給你優勢。`, roll: "advantage" },
      { name: "擲 1 顆", detail: "這次攻擊有劣勢時選，優勢和劣勢抵銷。", roll: "single" },
      ...(brutal ? [{ name: `${brutal.name}，擲 1 顆`, roll: "single", brutal,
        detail: `放棄優勢，命中時多 ${brutal.rule.formula} 傷害，再選效果。每回合 1 次，有劣勢時不能用。` }] : [])
    ]);
    const content = element("div", "", "tabletop-cast-form");
    content.append(attackField.element, rollField.element);
    const round = globalScope.TabletopAssassinRoll?.createRound();
    if (round) content.append(round.element);
    const reminder = element("p");
    reminder.setAttribute("aria-live", "polite");
    content.append(reminder);
    const update = () => {
      const { disadvantages, notes } = attackSources(attackField.read(), "str");
      const low = disadvantages.length > 0;
      rollField.setDisadvantage(low);
      reminder.textContent = [low && ("劣勢：" + disadvantages.join("、") + "。與魯莽攻擊抵銷，擲 1 顆。"), ...notes].filter(Boolean).join(" ");
      reminder.hidden = !reminder.textContent;
    };
    attackField.element.addEventListener("change", update);
    update();
    const followUps = appendFollowUps(content);
    if (choices.some(choice => choice.attack.manual)) content.append(element("p", "攻擊數值為手動填寫，請確認是用力量計算。"));
    const chosen = await globalScope.AppDialog.showContent({
      title, trigger, content, cancelLabel: "取消", confirmLabel: "擲命中", dismissOnBackdrop: false,
      message: "本回合第一次攻擊檢定時宣告，之後的力量攻擊也從這裡擲。\n代價：到你的下個回合開始前，攻擊你的人也有優勢。",
      resolveConfirm: () => ({ attack: attackField.read(), roll: rollField.read() })
    });
    if (!chosen) return;
    if (!sameActor() || (round && !round.current()) || !has(RECKLESS) || mode().isCharacterIncapacitated()) return warn("角色狀態已變更，請重新選擇攻擊。");
    return globalScope.TabletopResolution.run(chosen.attack.steps, {
      title: `${title}・${chosen.attack.label}`, trigger, key: RECKLESS, hideAttackMode: chosen.attack.hideMode, attackRoll: chosen.roll.roll,
      mastery: chosen.attack.mastery, followUps, firstRound: round?.firstRound,
      attackFeature: { title, benefits: [chosen.roll.brutal, getFrenzy()].filter(Boolean) }, canApply: sameActor,
      summary: `本回合還能攻擊，就再按一次「${title}」。\n到你的下個回合開始前，攻擊你的人也有優勢。`
    });
  }

  // 報復與藉機攻擊都是用反應進行一次近戰攻擊。優勢可能來自各種能力，只問這次擲幾顆。
  // 變形時的藉機攻擊也列出野獸的近戰攻擊，由那邊的結算處理充能與命中效果。
  async function requestMelee(title, trigger, { opportunity = false } = {}) {
    const sameActor = mode().captureCombatCheck();
    const choices = [...(opportunity && globalScope.TabletopDruid?.getOpportunityAttacks() || []), ...globalScope.TabletopActions.getAttackChoices({ melee: true }),
      ...(opportunity && globalScope.Soulknife?.opportunities() || [])];
    if (!choices.length) return warn("目前沒有可用的近戰攻擊。請確認屬性值與手上的武器。");
    const field = createAttackField(choices);
    const content = element("div", "", "tabletop-cast-form");
    content.append(field.element);
    const round = globalScope.TabletopAssassinRoll?.createRound();
    if (round) content.append(round.element);
    const followUps = appendFollowUps(content);
    const reminder = element("p");
    reminder.setAttribute("aria-live", "polite");
    content.append(reminder);
    const actions = [{ value: "single", label: "擲 1 顆" }, { value: "disadvantage", label: "擲 2 顆取低" },
      { value: "advantage", label: "擲 2 顆取高" }];
    let singleRoll;
    const update = controls => {
      const { advantages, disadvantages, notes } = attackSources(field.read());
      if (mode().getSteadyAim?.()?.ready) advantages.push("穩定瞄準");
      if (round?.advantage) advantages.push(round.name);
      const high = advantages.length > 0, low = disadvantages.length > 0;
      // 無已知優劣的一般單骰，仍可消耗資源取得優勢。相抵與魯莽攻擊放棄優勢都固定擲一顆。
      singleRoll = high || low ? "single" : "normal";
      reminder.textContent = [high && "優勢：" + advantages.join("、") + "。", low && "劣勢：" + disadvantages.join("、") + "。",
        (high || low) && "優勢和劣勢同時適用時，擲 1 顆。", ...notes].filter(Boolean).join(" ");
      reminder.hidden = !reminder.textContent;
      const primary = low ? high ? 0 : 1 : high || followUps ? 2 : 0;
      actions.forEach((action, index) => {
        action.disabled = (index === 1 && high) || (index === 2 && low);
        action.intent = index === primary ? "primary" : "secondary";
        controls?.setActionDisabled(index, action.disabled);
      });
      controls?.setPrimaryAction(primary);
    };
    update();
    const roll = await globalScope.AppDialog.showContent({
      title, trigger, actions, cancelLabel: "取消", dismissOnBackdrop: false,
      message: ["用反應進行 1 次近戰攻擊。這次攻擊有優勢時擲 2 顆取高。", globalScope.TabletopRanger?.getAdvantageNote()].filter(Boolean).join("\n"),
      renderContent(body, controls) {
        body.append(content);
        field.element.addEventListener("change", () => update(controls));
        round?.element.addEventListener("change", () => update(controls));
      }
    });
    if (!roll) return;
    if (!sameActor() || (round && !round.current()) || mode().isCharacterIncapacitated()) return warn("角色狀態已變更，請重新選擇攻擊。");
    const { steps, label, hideMode, resolve, mastery } = field.read();
    const options = { title: `${title}・${label}`, trigger, key: "melee:" + title,
      hideAttackMode: hideMode, attackRoll: roll === "single" ? singleRoll : roll, firstRound: round?.firstRound,
      offTurn: true, mastery, followUps, canApply: sameActor };
    return resolve ? resolve(options) : globalScope.TabletopResolution.run(steps, options);
  }

  function getAttackAction(option) {
    const reckless = option.featureId === RECKLESS;
    const opportunity = option.key === "opportunity-attack" && !option.customActionId;
    if (!reckless && !opportunity && option.featureId !== "barbarian-retaliation") return null;
    const title = option.label.replace(/^等級\s*\d+\s*[：:]\s*|（[^）]*）$/gu, "");
    const disabled = mode().isCharacterIncapacitated();
    return {
      primary: { label: reckless ? "使用能力" : "攻擊結算", ariaLabel: `${title}，${reckless ? "使用能力" : "攻擊結算"}`, disabled,
        run: trigger => reckless ? requestReckless(trigger) : requestMelee(title, trigger, { opportunity }) },
      status: disabled ? "失能時無法使用" : reckless ? "自己的回合，第一次攻擊檢定時宣告" : "使用反應"
    };
  }

  // 狂暴中這五項技能可改用力量。一起換掉限定原屬性檢定的加值，熟練與技能加值照舊。
  function getPrimalModifier(skill, modifier, readModifier) {
    if (!PRIMAL_SKILLS.includes(skill) || !raging() || !has("barbarian-primal-knowledge")) return null;
    const ability = globalScope.CharacterSkillAbilities[skill];
    const original = readModifier(ability);
    const strength = readModifier("str");
    if (![modifier, original, strength].every(Number.isInteger)) return null;
    const bonus = id => globalScope.isAutomaticKeyStatsEnabled?.()
      ? globalScope.getClassAbilityCheckBonus?.(id, mode()?.getMagicEffects?.())?.total || 0 : 0;
    return modifier - original - bonus(ability) + strength + bonus("str");
  }

  function getPrimalCheck({ skill, label, modifier, readModifier }) {
    const total = getPrimalModifier(skill, modifier, readModifier);
    if (total === null) return null;
    const ability = globalScope.CharacterSkillAbilities[skill];
    return async (trigger, manual = false) => {
      const stillRaging = mode().captureStateCheck(RAGE);
      const read = id => globalScope.getTabletopRollSources({ d20Kind: "check", d20Target: skill, ability: id });
      const original = read(ability);
      const strength = read("str");
      const { advantages, disadvantages } = strength;
      const actions = [];
      function add(key, title, sources) {
        const high = sources.advantages.length > 0;
        const low = sources.disadvantages.length > 0;
        actions.push({ value: key, label: title + "，擲 1 顆", intent: key === "strength" && high === low ? "primary" : undefined });
        if (high !== low) actions.push({ value: key + (high ? "-high" : "-low"), label: title + (high ? "，擲 2 顆取高" : "，擲 2 顆取低"),
          intent: key === "strength" ? "primary" : undefined });
      }
      add("original", globalScope.CharacterAbilityLabels[ability] + " " + signed(modifier), original);
      add("strength", "力量 " + signed(total), strength);
      const choice = await globalScope.AppDialog.showContent({
        title: label, trigger, cancelLabel: "取消",
        message: ["狂暴中可改用力量進行這項檢定。",
          advantages.length && disadvantages.length ? "力量的優勢和這次的劣勢抵銷，擲 1 顆。劣勢來源：" + disadvantages.join("、") + "。"
            : advantages.length ? globalScope.TabletopSpells.ROLL_COUNT_HINT : "",
          ...new Set([...original.notes, ...strength.notes])].filter(Boolean).join("\n"),
        actions
      });
      if (!choice || !stillRaging() || (!manual && !globalScope.DiceRoller?.isEnabled?.())) return null;
      const useStrength = choice.startsWith("strength");
      const sources = useStrength ? strength : original;
      return { modeChosen: Boolean(sources.advantages.length || sources.disadvantages.length || choice.includes("-")),
        keepHighest: choice.endsWith("-high"), keepLowest: choice.endsWith("-low"), disadvantage: false,
        ...(useStrength ? { modifier: total, ability: "str", checkTarget: "str", rollLabel: label + "（力量）" } : {}) };
    };
  }

  // 擲先攻的共用視窗讀這份說明。只在還能恢復時提供，武僧等同類能力日後可沿用同一種格式。
  function getInitiativeOffer() {
    const option = { resourceKey: PERSISTENT, classEffect: true };
    const read = () => globalScope.TabletopActions?.getActionResourceState(option);
    const pool = read();
    const rage = pool?.restoresRage;
    if (!rage || pool.unavailable || pool.remaining < 1) return null;
    const sameActor = mode().captureCombatCheck();
    const snapshot = JSON.stringify(pool);
    return {
      name: "持久狂暴", useLabel: "恢復並擲先攻", skipLabel: "不恢復，直接擲",
      message: `狂暴剩 ${rage.remaining}／${rage.maximum} 次。可用「持久狂暴」全部恢復，用過後要長休才能再用。`,
      isCurrent: () => sameActor() && JSON.stringify(read()) === snapshot,
      apply() {
        if (!globalScope.TabletopActions.consumeActionResource(option, { deferUpdate: true })) return false;
        mode().setBuiltInResourceSpent(RAGE, 0, rage.maximum);
        globalScope.AppDialog.notify(`狂暴已恢復至 ${rage.maximum}／${rage.maximum} 次。長休後可再用持久狂暴。`, { tone: "success" });
        return true;
      }
    };
  }

  function getRageStartNote() {
    if (!has("barbarian-instinctive-pounce")) return "";
    const distance = mode().getHalfSpeedText();
    return distance ? `本能飛撲：現在可移動${distance}。` : "";
  }

  globalScope.TabletopBarbarian = Object.freeze({ getAttackAction, getPrimalModifier, getPrimalCheck, getInitiativeOffer, getRageStartNote });
})(typeof window !== "undefined" ? window : globalThis);
