// 盜賊的跑團結算：靈巧動作的躲藏、快手的巧手檢定，以及偷襲的手動入口。
// 命中時的偷襲與靈巧打擊在 tabletop-resolution.js 的命中視窗，直覺閃避與反射閃避的減傷在 tabletop-mode.js。
// 場景是否能躲、敵人有沒有發現由玩家與 DM 判斷，網站負責擲骰、記下察覺 DC，並在攻擊後結束躲藏。
(function attachTabletopRogue(globalScope) {
  "use strict";

  const HIDE = "rogue-cunning-action";
  const FAST_HANDS = "rogue-fast-hands";
  const SNEAK = "rogue-sneak-attack";
  const HIDE_DC = 15;
  // 察覺 DC 記在躲藏狀態的選擇裡，格式是 dc-<總值>。
  const FIND_DC = "find-dc";

  const mode = () => globalScope.TabletopMode;
  const has = id => mode().hasCurrentClassFeature(id);
  const diceEnabled = () => Boolean(globalScope.DiceRoller?.isEnabled?.());
  const notify = (message, tone = "success") => globalScope.AppDialog.notify(message, { tone });
  const warnChanged = () => notify("角色資料剛才有變動，請再按一次。", "warning");

  // 躲藏中的資料。察覺 DC 缺少時（舊紀錄或手動改過）為 null。
  function getHiding() {
    if (!mode()?.isStateActive(HIDE)) return null;
    const dc = /^dc-(\d{1,2})$/u.exec(mode().getActiveStateRecord(HIDE)?.choices?.[FIND_DC] || "");
    return { dc: dc ? Number(dc[1]) : null, isCurrent: mode().captureStateCheck(HIDE) };
  }

  function getHideDefinition() {
    const feature = globalScope.getClassFeatureRules?.("rogue")?.find(item => item.id === HIDE);
    if (!feature?.state) return null;
    return {
      ...feature.state, id: HIDE, grants: feature.stateGrants.find(item => item.state === HIDE).grants,
      get activeLabel() { return getHidingLabel() || "躲藏中"; },
      get summary() { return [getHidingSummary(), feature.state.summary].filter(Boolean).join("\n"); }
    };
  }

  // 狀態列很窄，數字放前面才不會被截掉。
  const getHidingLabel = () => {
    const dc = getHiding()?.dc;
    return dc ? `DC ${dc} 躲藏中` : "";
  };

  function getHidingSummary() {
    const dc = getHiding()?.dc;
    return dc ? `敵人的感知（察覺）檢定要達到 ${dc}，才找得到你。` : "";
  }

  // 攻擊檢定一擲出，躲藏就結束。用伏擊留住躲藏時不呼叫。回傳要列在結果裡的一項。
  function finishHiding(prefix = "攻擊後結束，") {
    mode().endState(HIDE, "", { silent: true });
    return { title: "躲藏", text: prefix + mode().remainingInvisibility() };
  }

  // 只擲命中、不走結算時，網站不知道有沒有用伏擊。有這項能力的角色由玩家自己結束。
  function finishSingleAttack() {
    const note = mode().endOffensiveInvisibility("攻擊");
    if (note) notify(note, "info");
    if (!getHiding()) return;
    if (has("rogue-supreme-sneak")) notify("攻擊後躲藏就會結束。這次沒用伏擊的話，請按「結束躲藏」。", "info");
    else {
      notify(finishHiding("攻擊後躲藏結束，").text, "info");
    }
  }

  function describeSources({ advantages, disadvantages, notes }) {
    const rule = advantages.length && disadvantages.length ? "兩者抵銷，擲 1 顆。"
      : advantages.length ? "擲 2 顆取高。另有劣勢時，改擲 1 顆。"
        : disadvantages.length ? "擲 2 顆取低。另有優勢時，改擲 1 顆。" : "一般擲 1 顆。場景帶來的優勢或劣勢請和 DM 確認。";
    return [advantages.length && `優勢：${advantages.join("、")}。`, disadvantages.length && `劣勢：${disadvantages.join("、")}。`, ...notes, rule].filter(Boolean);
  }

  const onlyDisadvantage = ({ advantages, disadvantages }) => disadvantages.length > 0 && !advantages.length;

  function describeSkill(skill, { bonus, penalty, advantages, disadvantages }) {
    if (mode().isCharacterIncapacitated()) return "失能時無法使用";
    if (bonus === null) return `請先填寫${skill}加值`;
    const only = (own, other, word) => own.length && !other.length ? word : "";
    return [`${skill} ${globalScope.formatSignedValue(bonus)}${penalty ? `（已扣力竭 ${penalty}）` : ""}`,
      only(advantages, disadvantages, "有優勢") || only(disadvantages, advantages, "有劣勢")].filter(Boolean).join("，");
  }

  // 場景給予的優劣勢由玩家判斷。已知兩者都有時，再加來源也只能擲一顆。
  const rollActions = ({ advantages, disadvantages }) => {
    const high = advantages.length > 0;
    const low = disadvantages.length > 0;
    const actions = [{ value: "single", label: "擲 1 顆", intent: high === low ? "primary" : undefined }];
    if (!low) actions.push({ value: "advantage", label: "擲 2 顆取高", intent: high ? "primary" : undefined });
    if (!high) actions.push({ value: "disadvantage", label: "擲 2 顆取低", intent: low ? "primary" : undefined });
    return actions;
  };

  const rollSkill = (label, skill, check, choice, trigger, isCurrent, notifyResult = true) => globalScope.TabletopResolution.rollD20({
    label: `${label}・${skill}${check.ability === "str" ? "（力量）" : ""}`, sides: 20, modifier: check.bonus, includeModifier: true,
    d20Kind: "check", d20Target: skill, ability: check.ability || "dex", action: skill === "隱匿" ? "hide" : "sleight",
    count: choice === "single" ? 1 : 2, keepHighest: choice === "advantage", keepLowest: choice === "disadvantage",
    modeOffered: true, modeChosen: choice !== "single" || Boolean(check.advantages.length || check.disadvantages.length),
    optionalMinimum: check.optionalMinimum, optionalTotal: check.optionalTotal, notify: notifyResult, beforeRoll: isCurrent
  }, trigger);

  // 確認視窗開著時，角色、等級或加值可能已經變了。
  function captureSkill(id, skill, tools) {
    const sameActor = mode().captureCombatCheck();
    const read = () => mode().getRogueSkillCheck(skill, tools);
    const check = read();
    const before = JSON.stringify(check);
    return { check, isCurrent: () => sameActor() && (!id || has(id)) && !mode().isCharacterIncapacitated() && JSON.stringify(read()) === before };
  }

  async function requestSleight(label, tools, trigger, id = FAST_HANDS, activeCheck = () => true) {
    const skill = "巧手";
    const { check, isCurrent: sameSkill } = captureSkill(id, skill, tools);
    const isCurrent = () => sameSkill() && activeCheck();
    if (!isCurrent() || check.bonus === null || !diceEnabled()) return;
    const choice = await globalScope.AppDialog.showContent({
      title: label, trigger, cancelLabel: "取消",
      message: [tools && "須使用盜賊工具。", `${skill} ${globalScope.formatSignedValue(check.bonus)}，由 DM 決定 DC。`,
        ...describeSources(check)].filter(Boolean).join("\n"),
      actions: rollActions(check)
    });
    if (!choice) return;
    if (!isCurrent() || !diceEnabled()) return warnChanged();
    await rollSkill(label, skill, check, choice, trigger, isCurrent);
  }

  const describePlace = "要在重度遮蔽、四分之三掩蔽或全掩蔽中，而且所有敵人都看不見你。不確定就先問 DM。";

  // 手擲時由玩家輸入總值。從擲骰視窗過來時已經看過條件，不再重複。
  async function readHideTotal(check, trigger, seen) {
    const { bonus, optionalMinimum } = check;
    const keep = onlyDisadvantage(check) ? "擲 2 顆 d20 取低" : check.advantages.length && !check.disadvantages.length ? "擲 2 顆 d20 取高" : "擲 1 顆 d20";
    const total = await globalScope.AppDialog.requestNumber({
      title: "躲藏", trigger, inputLabel: "隱匿檢定總值", hint: "填加值算進去之後的數字。", min: -20, max: 99, cancelLabel: "取消", confirmLabel: "確定",
      message: [...(seen ? [] : [describePlace, `總值達到 ${HIDE_DC} 就成功。`, ...describeSources(check)]),
        `${keep}，${bonus < 0 ? "減" : "加"} ${Math.abs(bonus)}，輸入總值。`,
        optionalMinimum && `${optionalMinimum.label}：骰子不到 ${optionalMinimum.minimum} 就算 ${optionalMinimum.minimum}。`].filter(Boolean).join("\n")
    });
    return Number.isInteger(total) ? { total, line: `隱匿總值 ${total}` } : null;
  }

  async function rollHide(check, trigger, isCurrent) {
    if (!diceEnabled()) return readHideTotal(check, trigger, false);
    const choice = await globalScope.AppDialog.showContent({
      title: "躲藏", trigger, cancelLabel: "取消",
      message: [describePlace, `隱匿${check.ability === "str" ? "（力量）" : ""} ${globalScope.formatSignedValue(check.bonus)}，總值達到 ${HIDE_DC} 就成功。`,
        ...describeSources(check)].join("\n"),
      actions: [...rollActions(check), { value: "manual", label: "輸入總值" }]
    });
    if (!choice) return null;
    if (choice === "manual") return readHideTotal(check, trigger, true);
    if (!diceEnabled()) return null;
    const result = await rollSkill("躲藏", "隱匿", check, choice, trigger, isCurrent, false);
    if (!result) return null;
    const { minimum, label } = check.optionalMinimum || {};
    const die = result.keptValue ?? result.values[0];
    if (!minimum || die >= minimum) return { total: result.total, line: `隱匿 ${result.equation}` };
    const total = minimum + check.bonus;
    return { total, line: `隱匿 ${result.equation}，${label}把 ${die} 算成 ${minimum}，總值 ${total}` };
  }

  // 規則列出的結束條件不含重新躲藏失敗，原本的躲藏照舊。
  function notifyFailedHide(line) {
    const dc = getHiding()?.dc;
    notify(`躲藏失敗。${line}，要達到 ${HIDE_DC}。${getHiding() ? `原本的躲藏還在${dc ? `，察覺 DC ${dc}` : ""}。` : ""}`, "info");
  }

  async function requestHide(trigger, basic) {
    const { check: dexterity, isCurrent } = captureSkill(basic ? null : HIDE, "隱匿");
    if (!isCurrent() || dexterity.bonus === null) return;
    let check = dexterity;
    if (dexterity.primal) {
      const choice = await globalScope.AppDialog.showContent({
        title: "躲藏・原初學識", trigger, cancelLabel: "取消",
        message: "狂暴中，隱匿檢定可以改用力量。請選擇這次使用的屬性。",
        actions: [{ value: "dex", label: describeSkill("敏捷", dexterity) },
          { value: "str", label: describeSkill("力量", dexterity.primal), intent: "primary" }]
      });
      if (!choice) return;
      if (!isCurrent()) return warnChanged();
      if (choice === "str") check = dexterity.primal;
    }
    let result = await rollHide(check, trigger, isCurrent);
    if (!result) return;
    if (!isCurrent()) return warnChanged();
    // 總值也決定敵人的察覺 DC，已經成功時仍可使用不屈之力。
    const floor = check.optionalTotal;
    if (floor && result.total < floor.total && floor.total >= HIDE_DC) {
      const use = await globalScope.AppDialog.requestDecision({
        title: "躲藏・" + floor.label, trigger, cancelLabel: "保留原值", confirmLabel: `改用力量值 ${floor.total}`,
        message: `${result.line}。可以把隱匿檢定總值改為 ${floor.total}。`
      });
      if (!isCurrent()) return warnChanged();
      if (use) {
        globalScope.DiceRoller.recordFixedResult(floor.total, floor.label + "・隱匿檢定");
        result = { total: floor.total, line: `${floor.label}將總值改為 ${floor.total}` };
      }
    }
    if (result.total < HIDE_DC && globalScope.TabletopKnack?.available("隱匿")) {
      const change = await globalScope.TabletopKnack.failed({ label: "隱匿檢定", skill: "隱匿", trigger, isCurrent,
        total: result.total, line: result.line, dc: HIDE_DC, defer: true });
      if (!isCurrent()) return warnChanged();
      if (change) result = { total: change.total, line: change.note, cost: change.cost };
    }
    if (result.total < HIDE_DC) {
      const luck = mode().getStrokeOfLuck() && await mode().requestStrokeOfLuck(trigger, {
        modifier: check.bonus, label: "隱匿檢定", original: `${result.line}，要達到 ${HIDE_DC}`, cancelLabel: "保留失敗", isCurrent
      });
      if (!luck) return notifyFailedHide(result.line);
      result = { total: luck.total, line: `逢凶化吉把骰子改成 20，總值 ${luck.total}` };
      if (luck.total < HIDE_DC) return notifyFailedHide(result.line);
    }
    const { total, line } = result;
    const hiding = getHiding();
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: "躲藏成功", trigger, dismissOnBackdrop: false, cancelLabel: hiding ? "維持原本的" : "不躲了", confirmLabel: hiding ? "改用這次的" : "開始躲藏",
      message: [`${line}。`, hiding?.dc ? `察覺 DC 原本是 ${hiding.dc}，這次是 ${total}。改用的話，請把新的數字告訴 DM。`
        : `把 ${total} 告訴 DM，敵人的察覺檢定要達到 ${total} 才找得到你。`,
      !hiding && "躲藏時你是隱形的。下次攻擊時，網站會問目標看不看得見你。"].filter(Boolean).join("\n")
    });
    if (!confirmed) return;
    const changes = { choices: { [FIND_DC]: `dc-${Math.min(99, total)}` } };
    if (!isCurrent()) return warnChanged();
    if (result.cost) {
      if (!result.cost.current() || !mode().commitStateUse(HIDE, changes, result.cost)) return warnChanged();
    } else {
      const started = getHiding() ? { ok: true } : mode().startState(HIDE, { silent: true });
      if (!started.ok) return notify(started.message, "warning");
      mode().updateActiveStateRecord(HIDE, changes);
    }
    notify(`躲藏中，察覺 DC ${total}。攻擊後會自動結束。`);
  }

  function getHideAction(basic) {
    const run = trigger => requestHide(trigger, basic);
    const check = mode().getRogueSkillCheck("隱匿");
    const status = check.primal ? `隱匿可用敏捷 ${globalScope.formatSignedValue(check.bonus)} 或力量 ${globalScope.formatSignedValue(check.primal.bonus)}`
      : describeSkill("隱匿", check);
    const disabled = mode().isCharacterIncapacitated() || check.bonus === null;
    const hiding = getHiding();
    if (!hiding) return { primary: { label: "躲藏", disabled, run }, status };
    return {
      end: true,
      primary: { label: "結束躲藏", run: trigger => globalScope.TabletopStates.requestEnd(HIDE, trigger) },
      status: ["躲藏中", hiding.dc && `察覺 DC ${hiding.dc}`],
      secondary: [{ button: { label: "重新躲藏", disabled, run }, status }]
    };
  }

  function getFastHandsAction() {
    const create = (label, tools) => {
      const check = mode().getRogueSkillCheck("巧手", tools);
      const text = describeSkill("巧手", check);
      const disabled = mode().isCharacterIncapacitated() || check.bonus === null || !diceEnabled();
      return { button: { label, disabled, run: trigger => requestSleight(label, tools, trigger) },
        status: text + (check.bonus !== null && !diceEnabled() ? "，請手動擲骰" : "") };
    };
    const pickpocket = create("扒竊", false);
    return { primary: pickpocket.button, status: pickpocket.status, secondary: [create("開鎖或解除陷阱", true)] };
  }

  function getSneakAction() {
    const incapacitated = mode().isCharacterIncapacitated();
    return {
      primary: { label: "擲偷襲傷害", disabled: incapacitated, run: trigger => globalScope.TabletopResolution.rollSneakAttack(trigger) },
      status: incapacitated ? "失能時無法攻擊" : "命中視窗勾過就不用按。自己擲骰或忘了勾，才按這裡。"
    };
  }

  function getAction(option) {
    if (option.userContent) return null;
    const extra = globalScope.TabletopTrickster?.getAction(option.featureId) || globalScope.RogueActions?.getAction(option);
    if (extra) return extra;
    if ((option.isBasic && option.key === "hide") || option.featureId === HIDE) return getHideAction(option.isBasic);
    if (option.featureId === FAST_HANDS) return getFastHandsAction();
    return option.featureId === SNEAK ? getSneakAction() : null;
  }

  globalScope.TabletopRogue = Object.freeze({ getHiding, getHideDefinition, finishHiding, finishSingleAttack, getAction, requestSleight });
})(typeof window !== "undefined" ? window : globalThis);
