// 聖騎士的跑團結算：命中時施放的斬技、神恩與熾焰斬的後續、聖威懾敵、聖潔光輪，以及從攻擊提示祝聖武器。
// 命中、目標類型與目前是誰的回合由玩家確認，網站負責骰式、法術位、次數與豁免 DC。
(function attachTabletopPaladin(globalScope) {
  "use strict";

  const CHANNEL = "paladin-channel-divinity";
  const ABJURE = "paladin-abjure-foes";
  const NIMBUS = "paladin-holy-nimbus";
  const SACRED = "paladin-sacred-weapon";
  const FAVOR = "divine-favor";
  const SEARING = "searing-smite";
  const stateIdOf = spellId => "spell-" + spellId;

  const mode = () => globalScope.TabletopMode;
  const spells = () => globalScope.TabletopSpells;
  const catalog = () => globalScope.SpellCatalog;
  const spellName = id => catalog().getSpell(id)?.nameZh || id;
  const damageLabel = type => globalScope.getDamageTypeLabel?.(type) || type;
  const diceEnabled = () => Boolean(globalScope.DiceRoller?.isEnabled?.());
  const warn = message => globalScope.AppDialog.notify(message, { tone: "warning" });
  const notify = message => globalScope.AppDialog.notify(message, { tone: "success" });
  const readPool = () => globalScope.TabletopActions?.getActionResourceState({ resourceKey: CHANNEL, classEffect: true });
  const readContext = () => globalScope.ActionPanel.getClassValueContext("paladin");
  const readValue = name => globalScope.evaluateClassValue("paladin", name, readContext());

  function getFeature(id) {
    const entry = globalScope.getCharacterClassEntries?.(null, { blank: 0 }).find(item => item.classId === "paladin");
    return entry && globalScope.getClassFeatureRules("paladin", entry.subclassId).find(feature => feature.id === id && feature.level <= entry.level);
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // 升環會寫成 2d8+1d8+1d8，合併成 4d8 比較好讀，擲出的結果相同。
  function mergeDice(expression) {
    const terms = String(expression).split("+");
    if (!terms.every(term => /^\d+d\d+$/.test(term))) return expression;
    const counts = new Map();
    for (const term of terms) {
      const [count, sides] = term.split("d").map(Number);
      counts.set(sides, (counts.get(sides) || 0) + count);
    }
    return [...counts].map(([sides, count]) => `${count}d${sides}`).join("+");
  }

  function selectField(label, options) {
    const field = element("label", "tabletop-resolution-target");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    options.forEach(([value, text]) => select.add(new Option(text, value)));
    field.append(label, select);
    return { field, select };
  }

  // 傷害以外的效果，照法術說明列給玩家。第一項是傷害，升環已計入骰式，都不再重複。
  function describeEffects(entry, level, dc) {
    const spell = entry.spell;
    const burn = entry.spellId === SEARING;
    const { duration, hasSave } = catalog().getCastTraits(entry.spellId);
    const lines = burn ? [`目標每個回合開始時受到 ${getBurn(level).text}，接著做體質豁免${dc ? `（DC ${dc}）` : ""}。到時按狀態卡的「擲燃燒傷害」。`]
      : duration === "instantaneous" && !hasSave ? []
        : String(catalog().getTabletopText(spell) || "").split("\n").filter(line => line.startsWith("- "))
          .slice(1).map(line => line.slice(2)).filter(line => !line.startsWith("升環施法"));
    if (!burn && dc && hasSave) lines.push(`法術豁免 DC ${dc}。`);
    lines.push(...spells().getClassSpellNotes(entry.spellId).map(({ name, detail }) => `${name}：${detail}`));
    return lines;
  }

  // 其他能力接在這個法術之後的提醒。施放後法術位可能用完，要在扣用前先讀。
  const readFollowUps = entry => mode().getClassHintEntries("spellCard")
    .filter(hint => hint.sourceKeys?.includes(entry.sourceKey) && !hint.ownSpell).map(hint => `${hint.label}：${hint.detail}`);

  // 命中視窗的斬技。用附贈動作施放，所以只在自己的回合列出。疾風連擊本身已經是附贈動作。
  function getSmiteBenefit(attack, { unarmed, offTurn, flurry }) {
    if (offTurn || flurry || !(unarmed || ["melee", "unarmed"].includes(attack?.weaponKind) || (attack?.manual && !attack.weaponKind))) return null;
    const smites = spells().getHitSpells();
    if (!smites.length) return null;
    return {
      name: "斬技", rule: {}, effectOnly: true, isCurrent: mode().captureCombatCheck(),
      createControl({ critical }) {
        const root = element("div", "tabletop-attack-benefit");
        const names = smites.map(({ entry }) => entry.spell.nameZh);
        const choice = selectField("命中後施放斬技（附贈動作）", [["", "不施放"], ...smites.map(({ entry }, index) => [String(index),
          names.filter(name => name === names[index]).length > 1 ? `${names[index]}（${(entry.sourceLabel || "").replace(/^來源：/u, "")}）` : names[index]])]);
        const preview = element("p");
        preview.setAttribute("aria-live", "polite");
        const warning = spells().createConcentrationWarning();
        let parts = [];
        let payment = null;
        let fiend = null;
        const chosen = () => smites[Number(choice.select.value)] || null;
        const read = () => {
          const smite = choice.select.value ? chosen() : null;
          if (!smite) return null;
          const paid = smite.payments[payment ? payment.selectedIndex : 0];
          const [outcome] = spells().getHitOutcomes(smite.entry, { effectiveLevel: paid.effectiveLevel, fiendOrUndead: Boolean(fiend?.checked), critical: false });
          const base = mergeDice(outcome.expression);
          return { ...smite, paid, base, damageType: outcome.damageType, fiend: Boolean(fiend?.checked),
            expression: critical.checked ? globalScope.TabletopResolution.criticalExpression(base) : base };
        };
        const update = () => {
          const data = read();
          if (!data) return;
          preview.textContent = `追加 ${data.expression} ${damageLabel(data.damageType)}傷害${critical.checked ? "（重擊加倍）" : ""}。`;
          const current = spells().readConcentration();
          warning.update(catalog().isConcentration(data.entry.spell) && current && current.id !== data.entry.spellId ? current.name : "");
        };
        choice.select.addEventListener("change", () => {
          parts.forEach(node => node.remove());
          parts = [];
          payment = fiend = null;
          const smite = choice.select.value ? chosen() : null;
          if (smite) {
            if (smite.payments.length > 1) {
              const field = selectField("用哪個施放", smite.payments.map((item, index) => [String(index), item.label]));
              payment = field.select;
              payment.selectedIndex = smite.selected;
              payment.addEventListener("change", update);
              parts.push(field.field);
            } else parts.push(element("p", "", `消耗：${smite.payments[0].label}`));
            const extra = catalog().getCastMetadata(smite.entry.spellId).outcomes.find(outcome => outcome.onHit?.fiendOrUndeadDice)?.onHit.fiendOrUndeadDice;
            if (extra) {
              const label = element("label", "tabletop-hit-choice");
              fiend = document.createElement("input");
              fiend.type = "checkbox";
              fiend.dataset.stateTransient = "true";
              fiend.addEventListener("change", update);
              label.append(fiend, element("span", "", `目標是邪魔或不死生物（+${extra}）`));
              parts.push(label);
            }
            parts.push(preview, warning.element);
            root.append(...parts);
          }
          update();
        });
        critical.addEventListener("change", update);
        root.append(choice.field);
        return { element: root, readRows() {
          const data = read();
          if (!data) return [];
          const { entry, paid, expression, damageType } = data;
          const name = entry.spell.nameZh;
          const { saveDc } = spells().getResolutionCastNumbers(entry);
          const effects = [...describeEffects(entry, paid.effectiveLevel, saveDc), ...readFollowUps(entry)];
          const notes = [];
          return [{ label: `${name}｜${damageLabel(damageType)}`, kind: "damage", target: "display", expression, damageType,
            detail: data.fiend ? "含邪魔或不死生物的加骰" : "", notes, benefit: { name, isCurrent: mode().captureCombatCheck(), spend() {
              const cast = spells().castHitSpell(entry, paid);
              if (cast) notes.push({ text: cast.summary + "這回合的附贈動作用掉了。", details: [...effects, ...cast.notes] });
              return Boolean(cast);
            } } }];
        } };
      }
    };
  }

  // ── 不需專注、但之後還要結算的法術。施法時記下環階與豁免 DC，結束時機由玩家判斷。
  const getBurn = level => {
    const metadata = catalog().getCastMetadata(SEARING);
    const triggerIndex = metadata.outcomes.findIndex(outcome => !outcome.autoOnCast);
    const [outcome] = catalog().resolveCastOutcomes(SEARING, { effectiveLevel: level, triggerIndex });
    const expression = mergeDice(outcome.expression);
    return { expression, text: `${expression} ${outcome.damageTypeLabel}傷害` };
  };
  function readSpellState(spellId) {
    const choices = mode().getActiveStateRecord(stateIdOf(spellId))?.choices || {};
    const number = (key, prefix) => Number(choices[key]?.slice(prefix.length)) || 0;
    return { level: number("cast-level", "level-") || catalog().getSpell(spellId).level, dc: number("save-dc", "dc-") };
  }
  const favorDamage = () => catalog().getCastMetadata(FAVOR).outcomes[0];
  const defineSpellState = (spellId, describe, extra) => Object.freeze({
    id: stateIdOf(spellId), grantedSpell: spellId, owner: Object.freeze({ kind: "spell" }), hideWhenInactive: true, endsOn: Object.freeze(["shortRest"]),
    endConfirm: "1 分鐘還沒到的話，用掉的施法次數不會退回。",
    get label() { return spellName(spellId); },
    get activeLabel() { return spellName(spellId) + "中"; },
    get duration() { return `${spellName(spellId)}持續 1 分鐘`; },
    get summary() { return describe(); },
    ...extra
  });
  const spellStates = Object.freeze([
    defineSpellState(FAVOR, () => `用武器命中時多 ${favorDamage().formula} ${damageLabel(favorDamage().damageType)}傷害，徒手打擊不算。\n攻擊結算會自動加擲。單擲傷害或手填攻擊時請自己加。`,
      { startNote: "用武器命中時，攻擊結算會自動加擲。" }),
    defineSpellState(SEARING, () => {
      const { level, dc } = readSpellState(SEARING);
      return `目標每個回合開始時受到 ${getBurn(level).text}，接著做體質豁免${dc ? `（DC ${dc}）` : ""}。\n豁免失敗就繼續燃燒，成功就熄滅。`;
    }, { startNote: "目標回合開始時的燃燒傷害，按狀態卡的「擲燃燒傷害」。", replacedNote: "同一個目標不會疊加。如果先前燃燒的是別的目標，請自行記錄。" })
  ]);

  // 神恩只加在武器攻擊，和聖光打擊一樣由攻擊結算自動加擲。
  function getWeaponDamage() {
    if (!mode()?.isStateActive(stateIdOf(FAVOR))) return [];
    const { formula, damageType } = favorDamage();
    return [{ label: spellName(FAVOR), formula, damageType }];
  }

  async function rollBurn(trigger) {
    const id = stateIdOf(SEARING);
    const active = mode().captureStateCheck(id);
    if (!active()) return;
    const { level, dc } = readSpellState(SEARING);
    const title = `${spellName(SEARING)}・燃燒`;
    const { expression } = getBurn(level);
    let equation = diceEnabled() ? globalScope.DiceRoller.rollExpression(expression, { label: title, notify: false })?.equation : "";
    if (!equation) {
      const total = await globalScope.AppDialog.requestNumber({ title, trigger, message: globalScope.TabletopResolution.describeManualRoll(expression),
        inputLabel: `${expression} 的總值`, min: 0, max: 999, cancelLabel: "取消", confirmLabel: "確定" });
      if (!Number.isInteger(total)) return;
      equation = String(total);
    }
    const result = await globalScope.AppDialog.showContent({
      title, trigger, cancelLabel: "關閉", dismissOnBackdrop: false,
      message: `目標受到 ${equation} 點火焰傷害。\n接著請目標做體質豁免${dc ? `（DC ${dc}）` : ""}。`,
      actions: [{ value: "success", label: "成功，熄滅" }, { value: "failure", label: "失敗，繼續燃燒", intent: "primary" }]
    });
    if (result !== "success") return;
    if (active()) mode().endState(id);
    else warn("狀態剛才已變更，請重新確認。");
  }

  // ── 聖威懾敵：用之前先看 DC 與人數，用完列出要唸給 DM 聽的結果。
  function readAbjure() {
    const feature = getFeature(ABJURE);
    const pool = feature && readPool();
    const dc = feature && readContext().getSpellSaveDc();
    const targets = feature && readValue("abjureFoesTargets");
    return { feature, pool, dc: Number.isInteger(dc) ? `DC ${dc}` : "對抗你的聖騎士法術豁免 DC", targets: Number.isInteger(targets) ? targets : 1 };
  }

  async function requestAbjure(trigger) {
    const before = readAbjure();
    const { feature, pool, dc, targets } = before;
    if (!pool?.remaining || mode().isCharacterIncapacitated()) return;
    const sameActor = mode().captureCombatCheck();
    const snapshot = () => JSON.stringify([readPool(), readAbjure().dc, readAbjure().targets]);
    const expected = snapshot();
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: `使用${feature.name}`, trigger, cancelLabel: "取消", confirmLabel: "使用能力", dismissOnBackdrop: false,
      message: `消耗 1 次引導神力（${pool.remaining} → ${pool.remaining - 1}）。\n用魔法動作，選 60 呎內你看得見的生物，最多 ${targets} 個。\n每個目標做感知豁免（${dc}），失敗會恐慌 1 分鐘。`
    });
    if (!confirmed) return;
    if (!sameActor() || mode().isCharacterIncapacitated() || snapshot() !== expected
      || !globalScope.TabletopActions.consumeActionResource({ resourceKey: CHANNEL, classEffect: true })) {
      return warn("角色資料剛才有變動，這次沒有扣引導神力，請再按一次。");
    }
    await globalScope.TabletopResolution.showSummary([
      { title: "目標", text: `最多 ${targets} 個，60 呎內你看得見的生物。` },
      { title: "豁免", text: `請 DM 為每個目標擲感知豁免（${dc}）。` },
      { title: "失敗", text: "恐慌 1 分鐘，受到任何傷害就提前結束。", details: ["恐慌期間，它每個回合只能移動、執行動作或執行附贈動作，三選一。"] }
    ], { title: feature.name, trigger, summary: `引導神力剩 ${pool.remaining - 1}／${pool.maximum} 次。` });
  }

  function getAbjureAction() {
    const { pool } = readAbjure();
    const incapacitated = mode().isCharacterIncapacitated();
    return {
      primary: { label: "使用能力", ariaLabel: "使用聖威懾敵", disabled: incapacitated || !pool?.remaining, run: requestAbjure },
      status: [incapacitated ? "失能時無法使用動作" : pool?.remaining ? "魔法動作，消耗 1 次引導神力" : "引導神力已用完", pool && `剩 ${pool.remaining}／${pool.maximum} 次`]
    };
  }

  const getAction = option => !option.userContent && option.featureId === ABJURE ? getAbjureAction() : null;

  // ── 聖潔光輪：傷害是固定值，不擲骰也不用豁免。失能時靈氣不生效。
  function getNimbusDamage() {
    const amount = readValue("holyNimbusDamage");
    return Number.isInteger(amount) && amount > 0 ? amount : null;
  }

  function dealNimbusDamage() {
    const { name } = getFeature(NIMBUS) || {};
    const amount = getNimbusDamage();
    if (!name || !amount || !mode().isStateActive(NIMBUS) || mode().isCharacterIncapacitated()) return warn("聖潔光輪目前沒有生效。");
    globalScope.DiceRoller?.recordFixedResult?.(amount, `${name}｜光耀`);
    notify(`${name}：在靈氣內開始回合的敵人受到 ${amount} 點光耀傷害，不用豁免。每個敵人各算一次。`);
  }

  // 狀態卡與動作卡共用的操作。
  function getStateAction(id) {
    if (!mode().isStateActive(id)) return null;
    if (id === stateIdOf(SEARING)) return { label: "擲燃燒傷害", status: "目標的回合開始時", run: rollBurn };
    const amount = id === NIMBUS && getNimbusDamage();
    if (!amount) return null;
    const incapacitated = mode().isCharacterIncapacitated();
    return { label: `敵人受到 ${amount} 點光耀傷害`, status: incapacitated ? "失能時靈氣不生效" : "敵人在靈氣內開始回合時", disabled: incapacitated, run: dealNimbusDamage };
  }

  // 聖潔光輪期間按豁免先問來源。已有其他優勢時一定擲 2 顆，不必再問。
  function getSaveChoice(label, mark) {
    if (mark?.mode === "advantage" || !mode().isStateActive(NIMBUS) || mode().isCharacterIncapacitated()) return null;
    const { name } = getFeature(NIMBUS) || {};
    const sameActor = mode().captureCombatCheck();
    return name && spells()?.chooseAdvantage(label, `${name}：邪魔或不死生物造成的豁免有優勢。`, () => sameActor() && mode().isStateActive(NIMBUS),
      { hint: `是牠們造成的：擲 2 顆取高。\n不是，或同時有劣勢：擲 1 顆。${mark?.mode === "disadvantage" ? `\n目前有劣勢：${mark.sources.join("、")}。` : ""}` });
  }

  // 攻擊提示裡直接祝聖武器，不必切回總覽。
  function getHintAction(featureId, hint) {
    if (featureId !== SACRED || hint.canStart !== SACRED) return null;
    const pool = readPool();
    return { primary: { label: "啟動祝聖武器", run: trigger => globalScope.TabletopStates.requestStart(SACRED, trigger) },
      status: pool && `消耗 1 次引導神力 · 剩 ${pool.remaining}／${pool.maximum} 次` };
  }

  globalScope.TabletopPaladin = Object.freeze({ spellStates, getSmiteBenefit, getWeaponDamage, getAction, getStateAction, getSaveChoice, getHintAction });
})(typeof window !== "undefined" ? window : globalThis);
