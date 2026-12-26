// 武僧的跑團結算：擲先攻時的調息歸元與凝神入化、聚氣凝神的三招、卸力化勁與輕身緩落的減傷，以及清心靜體。
// 目前是誰的回合、本回合用過沒有都由玩家確認，網站負責骰式、專注點與自己的 HP。
(function attachTabletopMonk(globalScope) {
  "use strict";

  const FOCUS = "monk-focus-points";
  const METABOLISM = "monk-uncanny-metabolism";
  const PERFECT = "monk-perfect-focus";
  const DEFLECT = "monk-deflect-attacks";
  const SLOW_FALL = "monk-slow-fall";
  const RESTORATION = "monk-self-restoration";
  const PERFECT_TARGET = 4;
  const PHYSICAL = Object.freeze(["bludgeoning", "piercing", "slashing"]);

  const mode = () => globalScope.TabletopMode;
  const has = id => mode().hasCurrentClassFeature(id);
  const diceEnabled = () => Boolean(globalScope.DiceRoller?.isEnabled?.());
  const warn = message => globalScope.AppDialog.notify(message, { tone: "warning" });
  const notify = message => globalScope.AppDialog.notify(message, { tone: "success" });
  const getLevel = () => globalScope.getCharacterClassLevel?.("monk") || 0;
  const getDie = () => `1d${globalScope.getClassProgressionValue("monk", "martialArtsDie", getLevel())}`;
  const poolOption = key => ({ resourceKey: key, classEffect: true });
  const readPool = (key = FOCUS) => globalScope.TabletopActions?.getActionResourceState(poolOption(key));
  const spendFocus = () => Boolean(globalScope.TabletopActions.consumeActionResource(poolOption(FOCUS)));
  const costText = pool => `消耗 1 點專注點（${pool.remaining} → ${pool.remaining - 1}）`;

  function getFeature(id) {
    const entry = globalScope.getCharacterClassEntries?.(null, { blank: 0 }).find(item => item.classId === "monk");
    return entry && globalScope.getClassFeatureRules("monk", entry.subclassId).find(feature => feature.id === id && feature.level <= entry.level);
  }

  // 內容檔的公式算出骰子與加值，組成可以直接擲的骰式。屬性或等級沒填時回傳空字串。
  function readFormula(name) {
    const value = globalScope.evaluateClassValue("monk", name, globalScope.ActionPanel.getClassValueContext("monk"));
    if (!value?.dice?.length || !Number.isInteger(value.constant)) return "";
    return value.dice.map(({ count, sides }) => `${count}d${sides}`).join("+") + (value.constant ? globalScope.formatSignedValue(value.constant) : "");
  }

  // 停用擲骰時由玩家輸入已含加值的總值。
  async function rollFormula(expression, title, trigger) {
    const result = diceEnabled() ? globalScope.DiceRoller.rollExpression(expression, { label: title, notify: false }) : null;
    if (Number.isInteger(result?.total)) return result;
    const total = await globalScope.AppDialog.requestNumber({
      title, trigger, allowNested: true, message: `請手動擲 ${expression}。`, inputLabel: `${expression} 的總值`,
      min: 0, max: 999, cancelLabel: "取消", confirmLabel: "確定"
    });
    return Number.isInteger(total) ? { total, equation: String(total) } : null;
  }

  function isHurt() {
    const { currentHp, maximumHp } = mode().getLifeStatus();
    return currentHp !== null && maximumHp > 0 && currentHp < maximumHp;
  }

  // 專注點與 HP 任一項還能恢復才需要用。
  function captureMetabolism() {
    const read = () => JSON.stringify([readPool(METABOLISM), readPool(), mode().getLifeStatus(), readFormula("uncannyMetabolismHealing")]);
    const sameActor = mode().captureCombatCheck();
    const before = read();
    return () => sameActor() && read() === before && Boolean(readPool(METABOLISM)?.remaining);
  }

  // 次數、專注點與 HP 一起成立，復原時也一起退回。HP 還沒填時只恢復專注點，治療量留給玩家。
  async function commitMetabolism(amount) {
    const { name } = getFeature(METABOLISM);
    const { currentHp, maximumHp } = mode().getLifeStatus();
    const focus = readPool();
    let hpText = `請自行恢復 ${amount} HP`;
    if (currentHp !== null && maximumHp > 0) {
      const result = await mode().applyLifeOperation("heal", amount, { poolCost: { key: METABOLISM, count: 1, refill: { key: FOCUS, maximum: focus.maximum } } });
      if (!result.ok) return warn(result.message), false;
      hpText = globalScope.TabletopResolution.describeOwnHp(currentHp, true);
    } else {
      const deferUpdate = focus.remaining < focus.maximum;
      if (!globalScope.TabletopActions.consumeActionResource(poolOption(METABOLISM), { deferUpdate })) return false;
      mode().setBuiltInResourceSpent(FOCUS, 0, focus.maximum);
    }
    notify(`${name}：專注點恢復到 ${focus.maximum}／${focus.maximum} 點。${hpText}。`);
    return true;
  }

  // 擲先攻的共用視窗讀這份說明。
  function getInitiativeOffer() {
    const feature = getFeature(METABOLISM);
    const focus = readPool();
    const healing = feature && readFormula("uncannyMetabolismHealing");
    if (!healing || !focus || !readPool(METABOLISM)?.remaining || (focus.remaining >= focus.maximum && !isHurt())) return null;
    const { currentHp, maximumHp } = mode().getLifeStatus();
    const perfect = getFeature(PERFECT);
    return {
      name: feature.name, useLabel: "恢復並擲先攻", skipLabel: "不使用，直接擲",
      message: `專注點剩 ${focus.remaining}／${focus.maximum} 點${isHurt() ? `，HP ${currentHp}／${maximumHp}` : ""}。可用「${feature.name}」全部恢復專注點，並恢復 ${healing} HP，用過後要長休才能再用。`
        + (perfect && focus.remaining < PERFECT_TARGET ? `不使用時，「${perfect.name}」會把專注點恢復到 ${PERFECT_TARGET} 點。` : ""),
      isCurrent: captureMetabolism(),
      async apply() {
        const result = globalScope.DiceRoller.rollExpression(healing, { label: feature.name, notify: false });
        return Number.isInteger(result?.total) && commitMetabolism(result.total);
      }
    };
  }

  // 沒用調息歸元而且專注點不到 4 點時自動恢復。用過調息歸元的話專注點已滿，不會走到這裡。
  function restorePerfectFocus() {
    const feature = getFeature(PERFECT);
    const focus = feature && readPool();
    if (!focus || focus.remaining >= PERFECT_TARGET) return false;
    mode().setBuiltInResourceSpent(FOCUS, focus.maximum - PERFECT_TARGET, focus.maximum);
    notify(`${feature.name}：專注點恢復到 ${PERFECT_TARGET}／${focus.maximum} 點。`);
    return true;
  }

  async function requestMetabolism(trigger) {
    const { name } = getFeature(METABOLISM);
    const focus = readPool();
    const healing = readFormula("uncannyMetabolismHealing");
    const { currentHp, maximumHp } = mode().getLifeStatus();
    const isCurrent = captureMetabolism();
    if (!healing || !isCurrent()) return;
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: `使用${name}`, trigger, cancelLabel: "取消", confirmLabel: "使用能力", dismissOnBackdrop: false,
      message: `擲先攻時使用。專注點 ${focus.remaining} → ${focus.maximum}，擲 ${healing} 恢復 HP${maximumHp > 0 && currentHp !== null ? `（目前 ${currentHp}／${maximumHp}）` : ""}。長休後才能再用。`
    });
    if (!confirmed) return;
    if (!isCurrent()) return warn("角色或資源已變更，這次沒有消耗資源。");
    const result = await rollFormula(healing, name, trigger);
    if (!result) return;
    if (!isCurrent()) return warn("角色或資源已變更，這次沒有消耗資源。");
    await commitMetabolism(result.total);
  }

  function getMetabolismAction() {
    const pool = readPool(METABOLISM);
    const perfect = getFeature(PERFECT);
    const focus = readPool();
    const enough = !focus || focus.remaining >= PERFECT_TARGET;
    return {
      primary: { label: "使用能力", ariaLabel: "使用調息歸元", disabled: !pool?.remaining || !readFormula("uncannyMetabolismHealing"), run: requestMetabolism },
      status: pool?.remaining ? "擲先攻時使用 · 剩 1／1 次" : "已用過，長休後恢復",
      secondary: perfect ? [{
        button: { label: `補到 ${PERFECT_TARGET} 點`, ariaLabel: `專注點補到 ${PERFECT_TARGET} 點（${perfect.name}）`, disabled: enough, run: restorePerfectFocus },
        status: enough ? `專注點已有 ${PERFECT_TARGET} 點` : `${perfect.name}：擲先攻時`
      }] : []
    };
  }

  // 流雲步適用於御風而行以外的所有附贈動作，這裡提醒武僧自己的那幾項。
  function getFleetStepNote() {
    const feature = !mode().isCharacterIncapacitated() && getFeature("monk-fleet-step");
    return feature ? `${feature.name}：現在可以再用御風而行。` : "";
  }

  function captureFocus() {
    const sameActor = mode().captureCombatCheck();
    const before = JSON.stringify([readPool(), getLevel(), isFreeFlurry()]);
    return () => sameActor() && !mode().isCharacterIncapacitated() && JSON.stringify([readPool(), getLevel(), isFreeFlurry()]) === before;
  }

  const isFreeFlurry = () => mode().getEffectSources().some(({ state, effects }) => state && effects.freeFlurryOfBlows);

  // 三招共用的確認視窗。確認後專注點或角色已經變了，就不扣點。
  async function confirmFocus(name, trigger, detail, free = false) {
    const isCurrent = captureFocus();
    const pool = readPool();
    if (!pool || (!free && !pool.remaining) || !isCurrent()) return null;
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: `使用${name}`, trigger, cancelLabel: "取消", confirmLabel: "使用能力", dismissOnBackdrop: false,
      message: `${free ? "無須消耗專注點" : costText(pool)}。${detail}`
    });
    if (!confirmed) return null;
    if (isCurrent()) return { pool, isCurrent, remaining: `專注點剩 ${pool.remaining - (free ? 0 : 1)}／${pool.maximum} 點。` };
    warn("能力已變更或不再可用，這次沒有消耗專注點。");
    return null;
  }

  async function requestFlurry(trigger) {
    const free = isFreeFlurry();
    const count = has("monk-heightened-focus") ? 3 : 2;
    const use = await confirmFocus("疾風連擊", trigger, `用附贈動作進行 ${count} 次徒手打擊。`, free);
    if (!use || (!free && !spendFocus())) return;
    notify([`疾風連擊：進行 ${count} 次徒手打擊。${use.remaining}`, getFleetStepNote()].filter(Boolean).join(""));
  }

  async function requestPatientDefense(trigger) {
    const heightened = has("monk-heightened-focus");
    const formula = heightened && getDie().replace("1d", "2d");
    const use = await confirmFocus("以退為進", trigger, "用附贈動作同時撤離和閃避。\n撤離：這回合移動不引發藉機攻擊。\n閃避：到你的下個回合開始前，攻擊你的人有劣勢，你的敏捷豁免有優勢。"
      + (heightened ? `\n凝神入微：擲 ${formula} 獲得臨時 HP。` : ""));
    if (!use) return;
    if (!heightened) {
      if (spendFocus()) notify(`以退為進：已撤離並閃避。${use.remaining}`);
      return;
    }
    const result = await globalScope.TabletopResolution.run([{ label: "以退為進", effect: { kind: "temporary-hp", formula, target: "self" } }], {
      title: "以退為進", trigger, sourceLabel: "以退為進", directEffect: true, summary: `已撤離並閃避。${use.remaining}`,
      notes: [getFleetStepNote()].filter(Boolean), commit: () => use.isCurrent() && spendFocus()
    });
    if (result?.reason === "commit") warn("能力已變更或不再可用，這次沒有消耗專注點。");
  }

  async function requestStepOfTheWind(trigger) {
    const heightened = has("monk-heightened-focus");
    const speed = mode().getWalkSpeed();
    const use = await confirmFocus("御風而行", trigger, "用附贈動作同時撤離和疾走，這回合的跳躍距離加倍。"
      + `\n撤離：這回合移動不引發藉機攻擊。\n疾走：這回合可多移動${speed === null ? "等同速度的距離" : ` ${speed} 呎`}。`
      + (heightened ? "\n凝神入微：可帶著 5 呎內 1 名大型或更小的自願生物一起移動，它的移動不引發藉機攻擊。" : ""));
    if (use && spendFocus()) notify(`御風而行：已撤離並疾走，跳躍距離加倍。${use.remaining}`);
  }

  // 三招放在同一張卡裡，不另外增加跑團按鈕。
  function getFocusAction() {
    const pool = readPool();
    const incapacitated = mode().isCharacterIncapacitated();
    const free = isFreeFlurry();
    const empty = !pool?.remaining;
    const cost = incapacitated ? "失能時無法使用動作" : empty ? "專注點已用完" : "消耗 1 點";
    return {
      primary: { label: "疾風連擊", disabled: incapacitated || (empty && !free), run: requestFlurry },
      status: [incapacitated ? cost : free ? "無須消耗專注點" : cost, pool && `剩 ${pool.remaining}／${pool.maximum} 點`],
      secondary: [
        { button: { label: "以退為進", disabled: incapacitated || empty, run: requestPatientDefense }, status: cost },
        { button: { label: "御風而行", disabled: incapacitated || empty, run: requestStepOfTheWind }, status: cost }
      ]
    };
  }

  // 減到 0 才能反擊。目標的豁免由玩家和 DM 判定，網站列出 DC 並擲傷害。
  async function requestCounter(title, trigger, valid, message) {
    const pool = readPool();
    const formula = readFormula("deflectAttacksDamage");
    if (!pool?.remaining || !formula) return notify(`${message}不受傷害。`);
    const field = document.createElement("label");
    field.className = "tabletop-resolution-target";
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    // 卸化萬象之後任何類型的攻擊都能卸掉，反擊沿用那次攻擊的類型。
    const types = has("monk-deflect-energy") ? [...PHYSICAL, ...globalScope.getDamageTypes().filter(id => !PHYSICAL.includes(id))] : PHYSICAL;
    for (const type of types) select.add(new Option(globalScope.getDamageTypeLabel(type), type));
    field.append("這次攻擊的傷害類型", select);
    const chosen = await globalScope.AppDialog.showContent({
      title, trigger, content: field, cancelLabel: "不反擊", confirmLabel: "消耗 1 點，反擊", dismissOnBackdrop: false,
      message: `${message}不受傷害。\n可${costText(pool)}反擊 1 個生物：\n擋下近戰攻擊：選 5 呎內你看得見的生物。\n擋下遠程攻擊：選 60 呎內你看得見、不在全掩蔽後方的生物。`,
      resolveConfirm: () => select.value
    });
    if (!chosen) return;
    const before = JSON.stringify(pool);
    const result = await globalScope.TabletopResolution.run([{
      label: "反擊", check: { kind: "target-save", abilities: ["dex"], dc: { source: "ability", ability: "wis" } }, onSuccess: "none",
      effect: { kind: "damage", formula: getDie().replace("1d", "2d"), add: { source: "ability", ability: "dex" }, damageType: chosen }
    }], {
      title: `${title}・反擊`, trigger, directEffect: true, rollDamage: true, summary: `${costText(pool)}。`,
      commit: () => valid() && JSON.stringify(readPool()) === before && spendFocus()
    });
    if (result?.reason === "commit") warn("角色或資源已變更，這次沒有消耗專注點。");
  }

  async function requestDeflect(trigger) {
    const title = getFeature(DEFLECT)?.name;
    const valid = mode().captureDefense(DEFLECT);
    const formula = readFormula("deflectAttacksReduction");
    if (!valid() || !formula) return;
    const amount = await globalScope.AppDialog.requestNumber({
      trigger, title, inputLabel: "減傷前的傷害", min: 1, max: 99999, cancelLabel: "取消", confirmLabel: "擲減傷",
      message: `${has("monk-deflect-energy") ? "攻擊命中你時" : "攻擊命中你，而且傷害包含鈍擊、穿刺或揮砍時"}，用反應動作減少 ${formula} 點。`,
      hint: "填這次攻擊的全部傷害。先減傷，下一步再算抗性。"
    });
    if (!Number.isSafeInteger(amount) || !valid()) return;
    const roll = await rollFormula(formula, title, trigger);
    if (!roll) return;
    if (!valid()) return warn("角色狀態已變更，請重新結算傷害。");
    const left = Math.max(0, amount - roll.total);
    const message = `減傷 ${roll.equation}，${amount} 點減為 ${left} 點。`;
    if (!left) return requestCounter(title, trigger, valid, message);
    return mode().applyReducedDamage({ title, trigger, message, value: left, valid });
  }

  async function requestSlowFall(trigger) {
    const title = getFeature(SLOW_FALL)?.name;
    const valid = mode().captureDefense(SLOW_FALL);
    const reduction = globalScope.evaluateClassValue("monk", "slowFallReduction", globalScope.ActionPanel.getClassValueContext("monk"));
    if (!valid() || !Number.isInteger(reduction)) return;
    const amount = await globalScope.AppDialog.requestNumber({
      trigger, title, inputLabel: "墜落傷害", min: 1, max: 99999, cancelLabel: "取消", confirmLabel: "計算傷害",
      message: `用反應動作減少 ${reduction} 點墜落傷害。`, hint: "每墜落 10 呎受到 1d6 點鈍擊傷害，最多 20d6。先減傷，下一步再算抗性。"
    });
    if (!Number.isSafeInteger(amount)) return;
    if (!valid()) return warn("角色狀態已變更，請重新結算傷害。");
    const left = Math.max(0, amount - reduction);
    if (!left) return notify(`${title}減少 ${reduction} 點，不受傷害，落地也不會倒地。`);
    return mode().applyReducedDamage({ title, trigger, message: `${amount} 點減少 ${reduction} 點，剩 ${left} 點。`, value: left, valid });
  }

  function getDefenseAction(id) {
    const deflect = id === DEFLECT;
    const incapacitated = mode().isCharacterIncapacitated();
    const missing = deflect && !readFormula("deflectAttacksReduction");
    const pool = deflect && readPool();
    return {
      primary: { label: deflect ? "結算減傷" : "減少墜落傷害", disabled: incapacitated || missing, run: deflect ? requestDeflect : requestSlowFall },
      status: incapacitated ? "失能時無法使用反應" : missing ? "請先填寫敏捷" : ["使用反應", pool && `反擊時專注點剩 ${pool.remaining}／${pool.maximum} 點`]
    };
  }

  // 一次只能解除一種。來自持續效果的狀態不是手動標記，沒有可解除的項目時不列按鈕。
  function getRestorationAction() {
    const names = mode().getRemovableConditions(["charmed", "frightened", "poisoned"]);
    const keys = ["charmed", "frightened", "poisoned"].filter(key => mode().getRemovableConditions([key]).length);
    if (!keys.length) return null;
    const { name } = getFeature(RESTORATION);
    const sameActor = mode().captureCombatCheck();
    const end = key => {
      const ended = sameActor() ? mode().endOwnConditions([key]) : [];
      if (ended.length) notify(`${name}：已解除${ended.join("、")}。`);
      else warn("狀態已變更，請重新確認。");
    };
    return {
      primary: { label: keys.length > 1 ? "解除 1 種狀態" : `解除${names[0]}`, async run(trigger) {
        const key = keys.length === 1 ? keys[0] : await globalScope.AppDialog.showContent({
          title: name, trigger, cancelLabel: "取消", message: "回合結束時可解除其中 1 種狀態。",
          actions: keys.map((value, index) => ({ value, label: `解除${names[index]}` }))
        });
        if (key) end(key);
      } },
      status: "自己的回合結束時"
    };
  }

  function getAction(option) {
    if (option.userContent) return null;
    if (option.featureId === "monk-focus") return getFocusAction();
    if (option.featureId === METABOLISM) return getMetabolismAction();
    return option.featureId === DEFLECT || option.featureId === SLOW_FALL ? getDefenseAction(option.featureId) : null;
  }

  // 總覽的提醒和動作頁是同一個操作。
  function getHintAction(featureId) {
    if (featureId === DEFLECT || featureId === SLOW_FALL) return getDefenseAction(featureId);
    return featureId === RESTORATION ? getRestorationAction() : null;
  }

  globalScope.TabletopMonk = Object.freeze({ getInitiativeOffer, restorePerfectFocus, getFleetStepNote, getAction, getHintAction });
})(typeof window !== "undefined" ? window : globalThis);
