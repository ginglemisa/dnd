// 遊俠與獵人的跑團結算：獵人印記的施放與轉移、命中時的斬殺者、破陣者與卓越狩獵目標，以及卓越狩獵防禦的減傷。
// 目前是誰的回合、本回合用過沒有、目標是哪一個都由玩家確認，網站負責骰式、次數與自己的 HP。
(function attachTabletopRanger(globalScope) {
  "use strict";

  const MARK = "hunters-mark";
  const FAVORED_ENEMY = "ranger-favored-enemy";
  const PREY = "ranger-hunters-prey";
  const HORDE = PREY + "-horde-breaker";
  const SUPERIOR_PREY = "ranger-superior-hunters-prey";
  const TIRELESS = "ranger-tireless";
  const DEFENSE = "ranger-superior-hunters-defense";
  const USED_ON_HIT = "攻擊結算時勾過，就不用再按。";
  const TICK_FIRST = "攻擊結算時可直接勾，漏勾才按這裡";

  const mode = () => globalScope.TabletopMode;
  const spells = () => globalScope.TabletopSpells;
  const resolution = () => globalScope.TabletopResolution;
  const warn = message => globalScope.AppDialog.notify(message, { tone: "warning" });
  const warnChanged = () => warn("角色資料剛才有變動，請再按一次。");
  const getLevel = () => globalScope.getCharacterClassLevel?.("ranger") || 0;

  function getFeature(id) {
    const entry = globalScope.getCharacterClassEntries?.(null, { blank: 0 }).find(item => item.classId === "ranger");
    return entry && globalScope.getClassFeatureRules("ranger", entry.subclassId).find(feature => feature.id === id && feature.level <= entry.level);
  }

  // 選項的名稱取自內容檔。等級或子職不符時，存檔保留的勾選不算數。
  function getChosenPrey() {
    return getFeature(PREY)?.options.find(option => globalScope.isCharacterClassOptionChecked?.(option.id));
  }

  // 上一次攻擊用過哪些每回合限 1 次的能力。網站不知道回合，只提醒不鎖住，也不寫進存檔。
  let lastStrike = { isCurrent: () => false, used: new Set() };

  // sameTurn：和上一擊確定在同一回合，例如破陣者接著打的那一擊，先前用過的繼續算。
  function recordStrike(benefits, sameTurn = false) {
    const used = benefits.filter(benefit => benefit?.oncePerTurn).map(benefit => benefit.name);
    const kept = sameTurn && lastStrike.isCurrent() ? [...lastStrike.used] : [];
    lastStrike = { isCurrent: mode().captureCombatCheck(), used: new Set([...kept, ...used]) };
  }

  const getUsedNote = name => lastStrike.isCurrent() && lastStrike.used.has(name) ? "上一擊用過，同一回合不能再用。" : "";
  const joinLines = (...lines) => lines.filter(Boolean).join("\n");

  // 勾了獵人印記才會出現。傷害落在另一個生物身上，不隨這一擊的重擊加倍。
  function getSuperiorPrey(mark) {
    const name = mark.superior && getFeature(SUPERIOR_PREY)?.name;
    if (!name) return null;
    const { formula } = mark.rule;
    const benefit = { name, oncePerTurn: true, isCurrent: mark.isCurrent };
    return {
      ...benefit, rule: {}, effectOnly: true, parent: mark,
      createControl({ critical, parent }) {
        const element = document.createElement("div");
        element.className = "tabletop-attack-benefit";
        const card = resolution().createChoiceCard(`${name}：另一個生物受 ${formula} ${mark.damageTypeLabel}傷害`, "");
        const sync = () => {
          element.hidden = !parent.checked;
          if (element.hidden) card.input.checked = false;
          card.note.textContent = joinLines("每回合 1 次。選標記目標 30 呎內、看得見的生物。", critical.checked && "重擊時這項不加倍。", getUsedNote(name));
        };
        parent.addEventListener("change", sync);
        critical.addEventListener("change", sync);
        sync();
        element.append(card.label);
        return { element, readRows: () => card.input.checked && parent.checked ? [{
          label: `${name}（另一個生物）｜${mark.damageTypeLabel}`, kind: "damage", target: "display", expression: formula, benefit
        }] : [] };
      }
    };
  }

  // 攻擊時就能用，不看有沒有命中。勾選後等這一擊結算完，再用同一把武器打另一個生物。
  function getHordeBreaker(attack, { ability = "current" } = {}) {
    const option = getChosenPrey();
    if (option?.id !== HORDE || !attack || attack.transientWeapon) return null;
    const { hand, label, mode: attackMode, loading, thrown, throwable } = attack;
    const sameActor = mode().captureCombatCheck();
    const isCurrent = () => sameActor() && getChosenPrey()?.id === HORDE;
    return {
      name: option.name, rule: {}, effectOnly: true, oncePerTurn: true, isCurrent,
      createControl() {
        const element = document.createElement("div");
        element.className = "tabletop-attack-benefit";
        const card = resolution().createChoiceCard(`${option.name}：接著再打 1 次`, joinLines(
          "你的回合限 1 次，沒打中也能用。", "選原目標 5 呎內、打得到、這回合還沒打過的生物。",
          loading && `${label}要裝填，這個動作不能再射。能忽略裝填才勾。`,
          thrown ? "武器已經丟出去，能馬上拿回來才勾。" : throwable && "如果是丟出去的，能馬上拿回來才勾。", getUsedNote(option.name)));
        element.append(card.label);
        return { element, readRows: () => [], startsNext: () => card.input.checked };
      },
      onSkip: () => globalScope.AppDialog.notify(`${option.name}還沒打，可從「${getFeature(PREY).name}」卡使用。`),
      // marked：剛才打的是標記目標，這一擊換了對象，不再列獵人印記與精準追獵。
      start: ({ marked, trigger }) => isCurrent() && attackAgain({ hand, mode: attackMode, ability }, { marked, trigger })
    };
  }

  function attackAgain({ hand, mode: attackMode, ability }, { marked = false, trigger, name, key = HORDE }) {
    if (mode().isCharacterIncapacitated()) return warn("失能時無法攻擊。");
    const check = { attack: "weapon", hand, mode: attackMode, ability };
    const attack = globalScope.TabletopActions.getResolutionAttack({ kind: "weapon", hand, mode: attackMode, ability });
    if (!attack) return warn("這把武器目前無法攻擊，請確認裝備。");
    return resolution().run(globalScope.TabletopActions.createAttackSteps(attack, check), {
      title: `${name || getChosenPrey().name}・${attack.label}（另一個生物）`, trigger, key, hideAttackMode: attack.modes.length > 1, chained: { marked }
    });
  }

  // 沒從命中視窗勾選時的手動入口。
  async function requestHorde(trigger) {
    const { name } = getChosenPrey();
    const sameActor = mode().captureCombatCheck();
    const choices = getWeaponChoices();
    if (!choices.length) return;
    const picked = await globalScope.AppDialog.showContent({
      title: name, trigger, cancelLabel: "取消", dismissOnBackdrop: false,
      message: joinLines("你的回合限 1 次。用剛才那把武器，攻擊原目標 5 呎內、打得到、這回合還沒打過的生物。", USED_ON_HIT, getUsedNote(name)),
      actions: choices.map((choice, index) => ({ value: String(index), label: `用${choice.name}攻擊`, intent: choices.length === 1 ? "primary" : undefined }))
    });
    if (!picked) return;
    if (!sameActor() || getChosenPrey()?.id !== HORDE) return warnChanged();
    const { attack, ability } = choices[picked];
    recordStrike([{ name, oncePerTurn: true }], true);
    return attackAgain({ hand: attack.hand, mode: attack.mode, ability: ability || "current" }, { trigger });
  }

  // 狂暴中的靈巧武器會列出力量與敏捷兩項，名稱要能分辨。
  function getWeaponChoices() {
    return globalScope.TabletopActions.getAttackChoices().filter(choice => choice.attack.weaponKind !== "unarmed")
      .map(choice => ({ ...choice, name: choice.label.replace(" ", "") + (choice.ability ? `（${globalScope.CharacterAbilityLabels[choice.ability]}）` : "") }));
  }

  async function requestSlayer(trigger) {
    const benefit = resolution().getColossusSlayer();
    if (!benefit) return;
    const { name, rule } = benefit;
    const choice = await globalScope.AppDialog.showContent({
      title: name, trigger, cancelLabel: "取消",
      message: joinLines("用武器命中生命值未滿的生物時使用，每回合 1 次。", USED_ON_HIT, getUsedNote(name)),
      actions: [{ value: "critical", label: "重擊" }, { value: "hit", label: "命中", intent: "primary" }]
    });
    if (!choice) return;
    if (!benefit.isCurrent()) return warnChanged();
    recordStrike([benefit], true);
    const critical = choice === "critical";
    resolution().present([{ label: `${name}${critical ? "・重擊" : ""}｜和武器同類型`, kind: "damage", target: "display",
      expression: critical ? resolution().criticalExpression(rule.formula) : rule.formula }], { title: name + "傷害", trigger });
  }

  function getPreyAction() {
    const option = getChosenPrey();
    if (!option) return null;
    // 手擲時斬殺者只剩骰式，說明已經寫了。攻擊結算仍可勾選。
    if (option.id !== HORDE && !globalScope.DiceRoller?.isEnabled?.()) return { status: ["攻擊結算時可直接勾", "每回合 1 次"] };
    if (option.id !== HORDE) return {
      primary: { label: "擲額外傷害", ariaLabel: `${option.name}，擲額外傷害`, run: requestSlayer }, status: [TICK_FIRST, "每回合 1 次"]
    };
    const incapacitated = mode().isCharacterIncapacitated();
    const armed = getWeaponChoices().length > 0;
    return {
      primary: { label: "再攻擊 1 次", ariaLabel: `${option.name}，再攻擊 1 次`, disabled: incapacitated || !armed, run: requestHorde },
      status: incapacitated ? "失能時無法使用動作" : armed ? [TICK_FIRST, "你的回合限 1 次"] : "目前沒有可用的武器"
    };
  }

  // 施放、轉移與重新施放放在同一張卡，視窗都沿用法術頁的。
  function getMarkAction() {
    const incapacitated = mode().isCharacterIncapacitated();
    const entry = spells().getPreparedSpellEntry(MARK);
    const blocker = entry && mode().getCastingBlocker(entry);
    const methods = entry && !blocker.blocked ? mode().getSpellCastOptions(entry).methods : [];
    const free = entry?.freeUseControls || [];
    const left = free.filter(({ canonical }) => canonical && !canonical.checked).length;
    const cast = label => ({ label, disabled: incapacitated || !methods.length, run: trigger => spells().castPreparedSpell(MARK, trigger) });
    const status = incapacitated ? "失能時無法使用動作" : !entry ? "已選法術裡沒有獵人印記" : blocker.blocked ? blocker.reason
      : !methods.length ? spells().NO_CAST_METHOD : left ? `免費次數剩 ${left}／${free.length}` : "免費次數用完了，改用法術位";
    if (mode().getConcentrationSpellId() !== MARK) return { primary: cast("施放獵人印記"), status };
    return {
      primary: { label: "轉移印記", disabled: incapacitated, run: trigger => spells().transferTargetMark(trigger) },
      status: incapacitated ? status : "原目標 HP 降到 0 後才能用，不花次數",
      secondary: [{ button: cast("重新施放"), status: methods.length ? "再花 1 次免費次數或法術位，重新計時" : status }]
    };
  }

  // 臨時 HP 不相加，擲之前先讓玩家知道目前有幾點。
  function getTempHpText(option) {
    if (option.featureId !== TIRELESS || option.userContent) return "";
    const value = globalScope.evaluateClassValue("ranger", "tirelessTempHp", globalScope.ActionPanel.getClassValueContext("ranger"));
    if (!value?.dice?.length || !Number.isInteger(value.constant)) return "";
    const formula = value.dice.map(({ count, sides }) => `${count}d${sides}`).join("+") + (value.constant ? globalScope.formatSignedValue(value.constant) : "");
    const { temporaryHp } = mode().getLifeStatus();
    return `用魔法動作獲得 ${formula} 點臨時 HP。\n${temporaryHp ? `目前有 ${temporaryHp} 點臨時 HP，兩者不相加，擲完再選要留哪一個。\n` : ""}`;
  }

  const typeName = type => globalScope.getDamageTypeLabel(type);
  // 舊存檔啟動這個狀態時還沒有記類型。
  const getDefenseName = () => typeName(mode().getActiveStateRecord(DEFENSE)?.choices?.[DEFENSE]) || "同類型";
  const OTHER_DAMAGE = "還有別種傷害，就加進上面的數字。有易傷等效果也在這裡改。";

  // 選類型與填傷害放在同一個視窗，兩項都填了才能繼續。
  function requestTypedDamage(title, trigger) {
    const form = document.createElement("div");
    form.className = "tabletop-cast-form";
    const typeField = document.createElement("label");
    typeField.className = "tabletop-resolution-target";
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    const placeholder = new Option("請選擇傷害類型", "", true, true);
    placeholder.disabled = true;
    select.add(placeholder);
    for (const type of globalScope.getDamageTypes()) select.add(new Option(typeName(type), type));
    typeField.append("傷害類型", select);
    const known = document.createElement("p");
    known.className = "tabletop-cast-warning";
    known.setAttribute("aria-live", "polite");
    known.hidden = true;
    const amountField = document.createElement("label");
    amountField.className = "app-dialog__number-field";
    const input = document.createElement("input");
    Object.assign(input, { type: "number", inputMode: "numeric", min: "1", max: "99999", step: "1", className: "app-dialog__number-input" });
    input.dataset.stateTransient = "true";
    amountField.append("減半前的傷害", input);
    form.append(typeField, known, amountField);
    const read = () => ({ type: select.value, amount: Number(input.value) });
    const complete = ({ type, amount }) => Boolean(type) && Number.isSafeInteger(amount) && amount >= 1 && amount <= 99999;
    return globalScope.AppDialog.showContent({
      title, trigger, cancelLabel: "取消", confirmLabel: "計算傷害", confirmDisabled: true, dismissOnBackdrop: false,
      message: "用反應讓這次傷害減半，這個回合再受到同類型傷害也減半。\n傷害不只一種時，先選 1 種並填它的點數，其他的下一步再加。",
      renderContent(body, controls) {
        const update = () => {
          known.hidden = !select.value || !mode().hasResistance(select.value);
          known.textContent = known.hidden ? "" : `你已經有${typeName(select.value)}抗性，再用也不會更少。請改選別種，或按「取消」。`;
          controls.setConfirmDisabled(!complete(read()));
        };
        select.addEventListener("change", update);
        input.addEventListener("input", update);
        body.append(form);
      },
      resolveConfirm: () => complete(read()) ? read() : false
    });
  }

  // 反應、傷害與這回合的抗性一起成立，取消就都不算，復原時也一起退回。
  async function requestDefense(trigger) {
    const title = getFeature(DEFENSE)?.name;
    const valid = mode().captureDefense(DEFENSE);
    if (!title || !valid() || mode().isStateActive(DEFENSE)) return;
    const chosen = await requestTypedDamage(title, trigger);
    if (!chosen) return;
    if (!valid()) return warnChanged();
    const { type, amount } = chosen;
    const result = await mode().applyReducedDamage({
      title, trigger, valid, value: Math.floor(amount / 2), hint: OTHER_DAMAGE,
      message: `${amount} 點${typeName(type)}傷害減半為 ${Math.floor(amount / 2)} 點。`,
      begin: () => mode().startState(DEFENSE, { choices: { [DEFENSE]: type }, silent: true })
    });
    if (result?.ok) globalScope.AppDialog.notify(`${title}：這個回合再受到${typeName(type)}傷害也會減半。`, { tone: "success" });
  }

  async function requestRepeatedDamage(trigger) {
    const title = getFeature(DEFENSE)?.name;
    const active = mode().captureStateCheck(DEFENSE);
    const life = () => JSON.stringify(mode().getLifeStatus());
    const before = life();
    const valid = () => active() && life() === before;
    const name = getDefenseName();
    const amount = await globalScope.AppDialog.requestNumber({
      title, trigger, inputLabel: `減半前的${name}傷害`, min: 1, max: 99999, cancelLabel: "取消", confirmLabel: "計算傷害",
      message: `這個回合再受到${name}傷害時使用，不用再花反應。`, hint: "減半後無條件捨去。"
    });
    if (!Number.isSafeInteger(amount)) return;
    if (!valid()) return warnChanged();
    const half = Math.floor(amount / 2);
    return mode().applyReducedDamage({ title, trigger, valid, value: half, hint: OTHER_DAMAGE, message: `${amount} 點${name}傷害減半為 ${half} 點。` });
  }

  function getDefenseAction() {
    const incapacitated = mode().isCharacterIncapacitated();
    return mode().isStateActive(DEFENSE) ? {
      primary: getStateAction(DEFENSE),
      status: `這回合再受到${getDefenseName()}傷害時按，不用再花反應`,
      secondary: [{ button: { label: "結束卓越狩獵防禦", run: trigger => globalScope.TabletopStates.requestEnd(DEFENSE, trigger) }, status: "目前行動的生物回合結束時按" }]
    } : {
      primary: { label: "結算減半", ariaLabel: "使用卓越狩獵防禦，結算減半", disabled: incapacitated, run: requestDefense },
      status: incapacitated ? "失能時無法使用反應" : "受傷時用反應。先別扣 HP，這裡會一起扣"
    };
  }

  function getAction(option) {
    if (option.userContent) return null;
    const action = local.getLocalAction?.(option);
    if (action) return action;
    if (option.featureId === FAVORED_ENEMY) return getMarkAction();
    if (option.featureId === PREY) return getPreyAction();
    return option.featureId === DEFENSE ? getDefenseAction() : null;
  }

  // 總覽的提醒和動作頁是同一個操作。
  const getHintAction = featureId => featureId === DEFENSE ? getDefenseAction() : local.getLocalHint?.(featureId);

  function getStateAction(id) {
    const action = local.getTwistStateAction?.(id) || local.getStrikeStateAction?.(id)
      || local.getAmbushStateAction?.(id) || local.getSightStateAction?.(id);
    if (action) return action;
    return id === DEFENSE && mode().isStateActive(DEFENSE) ? { label: `結算${getDefenseName()}傷害`, run: requestRepeatedDamage } : null;
  }

  // 藉機攻擊與報復自己問擲幾顆，這裡只提醒優勢從哪裡來。
  function getAdvantageNote() {
    const name = getLevel() && mode().getConcentrationSpellId() === MARK && getFeature("ranger-precise-hunter")?.name;
    return [name ? `${name}：攻擊有獵人印記的目標時有優勢。` : "", local.getSightAttack?.()?.detail].filter(Boolean).join("\n");
  }

  // 受傷不會中斷專注時，專注卡不必再放豁免按鈕。
  function getFocusNote() {
    const name = mode().ignoresConcentrationDamage() && getFeature("ranger-relentless-hunter")?.name;
    return name ? `${name}：受傷不會中斷這項專注。` : "";
  }

  const local = typeof createLocalRangerFeatures === "function"
    ? createLocalRangerFeatures({ globalScope, mode, spells, resolution, warn, warnChanged, getLevel, getFeature, attackAgain, getWeaponChoices }) : {};
  globalScope.TabletopRanger = Object.freeze({ ...local, recordStrike, getUsedNote, getSuperiorPrey, getHordeBreaker, getTempHpText,
    getAction, getHintAction, getStateAction, getAdvantageNote, getFocusNote, USED_ON_HIT });
})(typeof window !== "undefined" ? window : globalThis);
