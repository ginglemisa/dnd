// 吟遊詩人的跑團結算：擲先攻時的卓越激勵、攻擊未命中後的無雙絕技、反迷惑的豁免重擲，以及創世之言的第二個目標。
// 是否成功、目標與距離由玩家確認，網站負責骰式與激勵次數。
(function attachTabletopBard(globalScope) {
  "use strict";

  const SUPERIOR = "bard-superior-inspiration";
  const PEERLESS = "bard-peerless-skill";
  const COUNTERCHARM = "bard-countercharm";
  const CREATION = "bard-words-of-creation";
  const INSPIRATION = Object.freeze({ resourceKey: "bard-inspiration", classEffect: true });
  const REROLL_LABEL = "重擲自己的豁免";
  const CREATION_NOTES = Object.freeze({
    "power-word-heal": Object.freeze({ choose: "可多選 1 個目標，須在第一個目標 10 呎內，效果相同。" }),
    "power-word-kill": Object.freeze({ choose: "可多選 1 個目標，須在第一個目標 10 呎內。兩個都受傷時，用同一次傷害骰。",
      result: "第二個目標也用這次的傷害骰。" })
  });

  const mode = () => globalScope.TabletopMode;
  const has = id => Boolean(mode()?.hasCurrentClassFeature?.(id));
  const readPool = () => globalScope.TabletopActions?.getActionResourceState(INSPIRATION);
  const warn = message => globalScope.AppDialog.notify(message, { tone: "warning" });

  function getFeature(id) {
    const entry = globalScope.getCharacterClassEntries?.(null, { blank: 0 }).find(item => item.classId === "bard");
    return entry && globalScope.getClassFeatureRules("bard", entry.subclassId).find(feature => feature.id === id && feature.level <= entry.level);
  }

  function getInspirationSides() {
    const level = globalScope.getCharacterClassLevel?.("bard");
    return level ? globalScope.getClassProgressionValue("bard", "inspirationDie", level) : null;
  }

  // 擲先攻的共用視窗讀這份說明，剩餘次數不到 2 次時才提供。
  function getInitiativeOffer() {
    const pool = has(SUPERIOR) && readPool();
    const target = pool ? Math.min(2, pool.maximum) : 0;
    if (!pool || pool.remaining >= target) return null;
    const sameActor = mode().captureCombatCheck();
    const snapshot = JSON.stringify(pool);
    return {
      name: "卓越激勵", useLabel: "恢復並擲先攻", skipLabel: "不恢復，直接擲",
      message: `激勵剩 ${pool.remaining}／${pool.maximum} 次。「卓越激勵」可恢復到 ${target} 次。`,
      isCurrent: () => sameActor() && has(SUPERIOR) && JSON.stringify(readPool()) === snapshot,
      apply: () => globalScope.TabletopActions.restoreSuperiorInspiration(INSPIRATION)
    };
  }

  // 攻擊命中視窗據此決定要不要列出加骰的選項。
  function getPeerlessAttack() {
    if (!has(PEERLESS) || !mode().canUseCheckBonus()) return null;
    const sides = getInspirationSides();
    return sides && readPool()?.remaining ? { name: getFeature(PEERLESS).name, sides } : null;
  }

  // 玩家先確認未命中才加骰。加完仍未命中不消耗，命中才扣 1 次。
  async function requestPeerlessAttack(trigger, { label, result, isCurrent }) {
    const benefit = getPeerlessAttack();
    if (!benefit) return null;
    const { name, sides } = benefit;
    const sameActor = mode().captureCombatCheck();
    const pool = JSON.stringify(readPool());
    const current = () => sameActor() && isCurrent() && getPeerlessAttack()?.sides === sides && JSON.stringify(readPool()) === pool;
    let bonus = globalScope.DiceRoller?.rollExpression?.(`1d${sides}`, { label: `${name}・${label}`, notify: false })?.total;
    if (!Number.isInteger(bonus)) {
      bonus = await globalScope.AppDialog.requestNumber({
        title: name, trigger, allowNested: true, message: `請擲 1 顆 d${sides}，網站會加到${label}總值 ${result.total}。`,
        hint: "只填骰子點數，不用自己加。", inputLabel: "激勵骰點數", min: 1, max: sides, cancelLabel: "保留未命中", confirmLabel: "確定"
      });
      if (!Number.isInteger(bonus)) return null;
    }
    const total = result.total + bonus;
    const { remaining, maximum } = JSON.parse(pool);
    const hit = await globalScope.AppDialog.requestDecision({
      title: name, trigger, dismissOnBackdrop: false,
      message: `${label} ${result.total} + 激勵骰 ${bonus} = ${total}。把 ${total} 報給 DM，命中了嗎？`,
      cancelLabel: "仍未命中，不消耗", confirmLabel: "命中，消耗 1 次激勵"
    });
    if (!hit) return null;
    if (!current() || !globalScope.TabletopActions.consumeActionResource(INSPIRATION)) {
      warn(`角色或資源已變更，未消耗${name}的激勵。`);
      return null;
    }
    return { total, equation: `${result.total} + ${bonus} = ${total}`,
      note: `${name}加 ${bonus} 點，攻擊總值 ${total}，命中。激勵剩 ${remaining - 1}／${maximum} 次。` };
  }

  // 沿用豁免重擲視窗。效果是不是魅惑或恐慌由玩家判斷，不自動插入其他豁免結算。
  function getCountercharm() {
    const feature = has(COUNTERCHARM) && !mode().isCharacterIncapacitated() && getFeature(COUNTERCHARM);
    if (!feature) return null;
    const sameActor = mode().captureCombatCheck();
    return {
      id: COUNTERCHARM, name: feature.name, available: true, advantage: true, rule: { reaction: true },
      useLabel: REROLL_LABEL, summary: "消耗反應動作。只能用在對抗魅惑或恐慌效果的豁免。",
      status: "消耗反應動作。同伴失敗時，請對方擲 2 顆 d20 取高",
      isCurrent: () => sameActor() && Boolean(getCountercharm())
    };
  }

  function getReactionAction(option) {
    if (option.featureId !== COUNTERCHARM || option.userContent) return null;
    const benefit = getCountercharm();
    return {
      primary: { label: REROLL_LABEL, disabled: !benefit, run: trigger => {
        const current = getCountercharm();
        return current && mode().requestSaveReroll(current, { trigger });
      } },
      status: benefit ? benefit.status : "失能時無法使用反應"
    };
  }

  // 規則寫「施放其中任一法術時」，不限定施法來源，卷軸和物品也適用。
  function getCreationNote(spellId) {
    const feature = has(CREATION) && getFeature(CREATION);
    return feature?.spells?.some(spell => spell.id === spellId) ? CREATION_NOTES[spellId] || null : null;
  }

  globalScope.TabletopBard = Object.freeze({
    getInspirationSides, getInitiativeOffer, getPeerlessAttack, requestPeerlessAttack, getCountercharm, getReactionAction, getCreationNote
  });
})(typeof window !== "undefined" ? window : globalThis);
