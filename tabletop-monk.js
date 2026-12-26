// 武僧的跑團結算：擲先攻時的調息歸元與凝神入化、聚氣凝神的三招、命中時的震懾打擊、散打技巧與震顫掌、
// 卸力化勁與輕身緩落的減傷，以及清心靜體。
// 目前是誰的回合、本回合用過沒有都由玩家確認，網站負責骰式、專注點與自己的 HP。
(function attachTabletopMonk(globalScope) {
  "use strict";

  const FOCUS = "monk-focus-points";
  const METABOLISM = "monk-uncanny-metabolism";
  const PERFECT = "monk-perfect-focus";
  const DEFLECT = "monk-deflect-attacks";
  const SLOW_FALL = "monk-slow-fall";
  const RESTORATION = "monk-self-restoration";
  const STUNNING = "monk-stunning-strike";
  const TECHNIQUE = "monk-open-hand-technique";
  const PALM = "monk-quivering-palm";
  const PALM_COST = 4;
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
      if (!result.ok) {
        warn(result.message);
        return false;
      }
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

  // 還沒打完的疾風連擊只留在記憶體，方便玩家中途停下來移動或看別的頁面。休息補回專注點後就作廢。
  let flurry = null;
  const getFlurry = () => flurry?.left && flurry.isCurrent() && readPool()?.remaining <= flurry.remaining ? flurry : null;
  const refreshCard = () => globalScope.TabletopActions.setMode(globalScope.TabletopActions.getMode());

  async function requestFlurry(trigger) {
    const free = isFreeFlurry();
    const count = has("monk-heightened-focus") ? 3 : 2;
    const use = await confirmFocus("疾風連擊", trigger, `用附贈動作進行 ${count} 次徒手打擊。`, free);
    if (!use) return;
    const previous = flurry;
    flurry = { left: count, count, isCurrent: mode().captureCombatCheck(), remaining: use.pool.remaining - (free ? 0 : 1) };
    if (!free && !spendFocus()) {
      flurry = previous;
      return;
    }
    await continueFlurry(trigger);
  }

  function describeStrike() {
    const attack = globalScope.TabletopActions.getResolutionAttack({ kind: "unarmed" });
    if (!attack) return "";
    const damage = attack.damage.map(part => `${part.expression ?? part.fixed} ${globalScope.getDamageTypeLabel?.(part.damageType) || ""}`.trim()).join("＋");
    return `命中 ${globalScope.formatSignedValue(attack.attackBonus)}${damage && `，傷害 ${damage}`}。\n`;
  }

  // 每一擊都可改用擒抱或推撞。攻擊骰擲出後才算用掉這一擊，取消擲骰會回到同一擊。
  async function continueFlurry(trigger) {
    const current = getFlurry();
    while (current && getFlurry() === current) {
      const index = current.count - current.left + 1;
      const choice = await globalScope.AppDialog.showContent({
        title: `疾風連擊　第 ${index}／${current.count} 擊`, trigger, cancelLabel: "先停下來", dismissOnBackdrop: false,
        message: `${describeStrike()}每一擊都可以換目標，兩擊之間也能移動。`,
        actions: [{ value: "grapple", label: "擒抱" }, { value: "shove", label: "推撞" }, { value: "unarmed", label: "攻擊", intent: "primary" }]
      });
      if (!choice || getFlurry() !== current) break;
      if (mode().isCharacterIncapacitated()) {
        warn("失能時無法繼續疾風連擊。");
        break;
      }
      let closed;
      const result = await globalScope.TabletopActions.runUnarmedStrike(choice, {
        title: `疾風連擊・第 ${index} 擊`, trigger, key: "monk-flurry", flurry: true, onFinish: promise => { closed = promise; }
      });
      if (!result?.ok) break;
      await closed;
      if (choice !== "unarmed" || result.results.length) current.left--;
    }
    if (!current) return;
    refreshCard();
    if (current.left) {
      if (getFlurry() === current) globalScope.AppDialog.notify(`疾風連擊還剩 ${current.left} 擊，可從「聚氣凝神」繼續。`);
    } else if (getFleetStepNote()) notify(getFleetStepNote());
  }

  async function requestPatientDefense(trigger) {
    const heightened = has("monk-heightened-focus");
    const formula = heightened && getDie().replace("1d", "2d");
    const use = await confirmFocus("以退為進", trigger, "用附贈動作同時撤離和閃避。\n撤離：這回合移動不引發藉機攻擊。\n閃避：到你的下個回合開始前，攻擊你的人有劣勢，你的敏捷豁免有優勢。"
      + (heightened ? `\n凝神入微：擲 ${formula} 獲得臨時 HP。` : ""));
    if (!use) return;
    flurry = null;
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
    if (use) flurry = null;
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
        ...(getFlurry() ? [{ button: { label: `繼續剩下 ${flurry.left} 擊`, disabled: incapacitated, run: continueFlurry }, status: "疾風連擊，不再消耗" }] : []),
        { button: { label: "以退為進", disabled: incapacitated || empty, run: requestPatientDefense }, status: cost },
        { button: { label: "御風而行", disabled: incapacitated || empty, run: requestStepOfTheWind }, status: cost }
      ]
    };
  }

  function choiceCard(name, detail) {
    const label = document.createElement("label");
    label.className = "tabletop-cast-form__choice";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.stateTransient = "true";
    const copy = document.createElement("span");
    copy.className = "tabletop-cast-metamagic__copy";
    const title = document.createElement("strong");
    title.textContent = name;
    const note = document.createElement("small");
    note.textContent = detail;
    copy.append(title, note);
    label.append(input, copy);
    return { label, input };
  }

  const describeTechnique = ({ name, save, effect }, dc) => save
    ? `目標進行${globalScope.CharacterAbilityLabels[save]}豁免（DC ${dc}），${effect}` : `目標${effect}`;

  const readSaveDc = () => globalScope.evaluateClassValue("monk", "saveDc", globalScope.ActionPanel.getClassValueContext("monk"));
  const STUN_NOTES = Object.freeze(["豁免失敗：震懾到你的下個回合開始。力量和敏捷豁免自動失敗，攻擊它有優勢。",
    "豁免成功：速度減半到你的下個回合開始，下一次攻擊它有優勢。"]);

  // 豁免成功或失敗，下一次攻擊同一個目標都有優勢。震懾的目標之後每次都有，由玩家勾選保留。
  function rememberStun(name) {
    globalScope.TabletopResolution.rememberFollowUp(name, "", {
      text: `${name}：再攻擊同一個目標時有優勢，到你的下個回合開始前。`,
      keep: "目標已震懾，或這次打別的目標，留到下次再問"
    });
    return `專注點剩 ${readPool().remaining} 點。下次攻擊時會提醒你。`;
  }

  // 命中視窗可以直接勾選。手擲攻擊的玩家從動作頁使用。
  async function requestStun(trigger) {
    const { name } = getFeature(STUNNING);
    const pool = readPool();
    const isCurrent = captureFocus();
    const dc = readSaveDc();
    if (!pool?.remaining || !isCurrent()) return;
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: `使用${name}`, trigger, cancelLabel: "取消", confirmLabel: "使用能力", dismissOnBackdrop: false,
      message: `徒手或武僧武器命中後使用，每回合 1 次。${costText(pool)}。`
    });
    if (!confirmed) return;
    if (!isCurrent() || !spendFocus()) return warn("能力已變更或不再可用，這次沒有消耗專注點。");
    await globalScope.TabletopResolution.showSummary([`目標進行體質豁免（DC ${dc}）`, ...STUN_NOTES, rememberStun(name)], { title: name, trigger });
  }

  function getStunAction() {
    const pool = readPool();
    const incapacitated = mode().isCharacterIncapacitated();
    return {
      primary: { label: "使用能力", ariaLabel: "使用震懾打擊", disabled: incapacitated || !pool?.remaining, run: requestStun },
      status: [incapacitated ? "失能時無法使用動作" : pool?.remaining ? "命中後消耗 1 點，命中視窗也能勾選" : "專注點已用完", pool && `剩 ${pool.remaining}／${pool.maximum} 點`]
    };
  }

  // 命中視窗的一項：震懾打擊、散打技巧與震顫掌。共用專注點，兩項都勾時總點數不能超過剩餘。
  // 震懾打擊不限自己的回合，也不要求沒穿護甲，只看是不是徒手或武僧武器。
  function getStrikeBenefit(attack, { unarmed, flurry: fromFlurry }) {
    if (!getLevel()) return null;
    const { remaining = 0 } = readPool() || {};
    const stunning = (unarmed || attack?.monkWeapon) && remaining && getFeature(STUNNING);
    const technique = fromFlurry && getFeature(TECHNIQUE);
    const palm = unarmed && remaining >= PALM_COST && getFeature(PALM);
    if (!stunning && !technique && !palm) return null;
    const dc = readSaveDc();
    const level = getLevel();
    const sameActor = mode().captureCombatCheck();
    const isCurrent = () => sameActor() && getLevel() === level;
    return {
      name: "武僧", rule: {}, effectOnly: true, isCurrent,
      createControl() {
        const element = document.createElement("div");
        element.className = "tabletop-attack-benefit";
        const stun = !stunning ? null : choiceCard(`${stunning.name}：花 1 點專注點`, `每回合 1 次，剩 ${remaining} 點。目標體質豁免 DC ${dc}，失敗就震懾。`);
        const quiver = !palm ? null : choiceCard(`${palm.name}：花 ${PALM_COST} 點專注點`, mode().isStateActive(PALM)
          ? "每次只能影響 1 個生物。改用在這個目標，原本的震動會無害結束。" : `施加震動，持續 ${level} 天，之後可引發傷害。`);
        let select = null;
        if (stun) element.append(stun.label);
        if (technique) {
          const label = document.createElement("label");
          label.className = "tabletop-resolution-target";
          select = document.createElement("select");
          select.dataset.stateTransient = "true";
          select.add(new Option("選擇效果（可不選）", ""));
          for (const { name } of technique.flurryTechnique) select.add(new Option(name, name));
          const preview = document.createElement("p");
          preview.setAttribute("aria-live", "polite");
          preview.hidden = true;
          select.addEventListener("change", () => {
            const chosen = technique.flurryTechnique[select.selectedIndex - 1];
            preview.textContent = chosen ? describeTechnique(chosen, dc) : "";
            preview.hidden = !chosen;
          });
          label.append(technique.name, select);
          element.append(label, preview);
        }
        if (quiver) element.append(quiver.label);
        if (stun && quiver && remaining < PALM_COST + 1) {
          const sync = () => {
            stun.input.disabled = quiver.input.checked;
            quiver.input.disabled = stun.input.checked;
          };
          stun.input.addEventListener("change", sync);
          quiver.input.addEventListener("change", sync);
        }
        const row = (feature, detail, extra = {}, spend) => ({ label: feature.name, kind: "manual", target: "display", detail,
          benefit: { name: feature.name, isCurrent, ...(spend && { spend }) }, ...extra });
        return { element, readRows: () => [
          stun?.input.checked && row(stunning, `目標進行體質豁免（DC ${dc}）`, {
            notes: STUN_NOTES, afterHit: () => rememberStun(stunning.name)
          }, spendFocus),
          select?.value && row(technique, "", { label: `${technique.name}・${select.value}`,
            detail: describeTechnique(technique.flurryTechnique[select.selectedIndex - 1], dc) }),
          quiver?.input.checked && row(palm, `已施加震動，持續 ${level} 天`, {
            afterHit: () => `專注點剩 ${readPool().remaining} 點。之後從「動作」或總覽的${palm.name}引發傷害。`
          }, startPalm)
        ].filter(Boolean) };
      }
    };
  }

  function startPalm() {
    const pool = readPool();
    if (!pool || pool.remaining < PALM_COST) return false;
    if (mode().isStateActive(PALM)) mode().endState(PALM);
    return mode().startState(PALM).ok;
  }

  // 徒手命中時多半已在命中視窗施加。手擲攻擊的玩家可從動作頁補記。
  async function requestPalmStart(trigger) {
    const { name } = getFeature(PALM);
    const pool = readPool();
    const isCurrent = captureFocus();
    if (!pool || pool.remaining < PALM_COST || !isCurrent()) return;
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: `使用${name}`, trigger, cancelLabel: "取消", confirmLabel: "施加震動", dismissOnBackdrop: false,
      message: `徒手打擊命中生物時使用。消耗 ${PALM_COST} 點專注點（${pool.remaining} → ${pool.remaining - PALM_COST}），震動持續 ${getLevel()} 天。`
    });
    if (!confirmed) return;
    // 啟動狀態時已經會提示剩餘點數。
    if (!isCurrent() || !startPalm()) warn("能力已變更或不再可用，這次沒有消耗專注點。");
  }

  async function requestPalmDamage(trigger) {
    const option = globalScope.ActionPanel.getTabletopOptions("action").find(item => item.featureId === PALM);
    const active = mode().captureStateCheck(PALM);
    const { name } = getFeature(PALM) || {};
    if (!option?.resolution || !mode().isStateActive(PALM) || mode().isCharacterIncapacitated()) return;
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: name, trigger, cancelLabel: "取消", confirmLabel: "引發傷害", dismissOnBackdrop: false,
      message: "用 1 個動作，或在攻擊動作中放棄 1 次攻擊。你和目標要在同一個位面。引發後震動就會結束。"
    });
    if (!confirmed) return;
    const result = await globalScope.TabletopResolution.run(option.resolution, {
      title: name, trigger, sourceLabel: name, directEffect: true, rollDamage: true,
      commit: () => active() && !mode().isCharacterIncapacitated() && mode().endState(PALM).ok
    });
    if (result?.reason === "commit") warn("角色狀態已變更，這次沒有引發傷害。");
  }

  function getPalmAction() {
    const active = mode().isStateActive(PALM);
    const incapacitated = mode().isCharacterIncapacitated();
    const pool = readPool();
    const short = !pool || pool.remaining < PALM_COST;
    return active ? {
      primary: { label: "引發傷害", disabled: incapacitated, run: requestPalmDamage },
      status: incapacitated ? "失能時無法使用動作" : "用 1 個動作，或放棄 1 次攻擊",
      secondary: [{ button: { label: "無害結束", run: () => mode().endState(PALM) }, status: "無須動作" }]
    } : {
      primary: { label: "施加震動", disabled: short || incapacitated, run: requestPalmStart },
      status: [incapacitated ? "失能時無法使用動作" : `徒手命中時，消耗 ${PALM_COST} 點`, pool && `剩 ${pool.remaining}／${pool.maximum} 點`]
    };
  }

  // 震顫掌的狀態卡也能直接引發傷害。
  function getStateAction(id) {
    return id === PALM && mode().isStateActive(PALM)
      ? { label: "引發傷害", disabled: mode().isCharacterIncapacitated(), run: requestPalmDamage } : null;
  }

  // 附贈的徒手打擊要符合武藝的條件。符合時由動作頁的共用結算處理。
  function getMartialArtsAction() {
    const active = globalScope.isMonkMartialArtsActive(globalScope.getMonkMartialArtsWeapon().名稱, true);
    const incapacitated = mode().isCharacterIncapacitated();
    return active && !incapacitated ? null : {
      primary: { label: "攻擊結算", disabled: true },
      status: incapacitated ? "失能時無法使用動作" : "穿護甲、持盾或拿著武僧武器以外的武器時不能用"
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
    if (option.featureId === STUNNING) return getStunAction();
    if (option.featureId === PALM) return getPalmAction();
    if (option.featureId === "monk-martial-arts" && option.sourceMode === "bonus") return getMartialArtsAction();
    return option.featureId === DEFLECT || option.featureId === SLOW_FALL ? getDefenseAction(option.featureId) : null;
  }

  // 總覽的提醒和動作頁是同一個操作。
  function getHintAction(featureId) {
    if (featureId === DEFLECT || featureId === SLOW_FALL) return getDefenseAction(featureId);
    return featureId === RESTORATION ? getRestorationAction() : null;
  }

  globalScope.TabletopMonk = Object.freeze({ getInitiativeOffer, restorePerfectFocus, getFleetStepNote, getStrikeBenefit, getAction, getStateAction, getHintAction });
})(typeof window !== "undefined" ? window : globalThis);
