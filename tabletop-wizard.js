// 法師子職的施法結算、預言骰、結界與幻象。僅在角色具備相應特性時提供操作。
// 命中、豁免與受術目標由玩家確認，網站負責骰式、使用次數與自己的 HP。
(function attachTabletopWizard(globalScope) {
  "use strict";

  const POTENT = "wizard-potent-cantrip";
  const SCULPT = "wizard-sculpt-spells";
  const OVERCHANNEL = "wizard-overchannel";
  const NAME = "雷霆萬鈞";
  const MAX_SLOT = 5;

  const mode = () => globalScope.TabletopMode;
  const catalog = () => globalScope.SpellCatalog;
  const has = id => Boolean(mode()?.hasCurrentClassFeature?.(id));

  function element(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // 規則限定「對生物施放戲法」，不限法師戲法。以自己為射程再進行攻擊的戲法（真擊術、燃火術）沒有明文，留給 DM 判斷。
  function getPotentCantrip(spell) {
    if (spell?.level !== 0 || !has(POTENT)) return "";
    return catalog().getCastTraits(spell.spellId)?.range === "self" && catalog().hasAttackRoll(spell.spellId) ? "ask" : "half";
  }

  // 任何來源的塑能法術都適用。環階是這次實際施放的環階，戲法算 0 環。
  function getSculptNote(spellId, level) {
    if (!has(SCULPT) || catalog().getSchool(spellId) !== "evocation" || catalog().getCastTraits(spellId)?.hasSave === false) return "";
    return `最多 ${level + 1} 個受影響且你看得見的其他生物豁免自動成功，原本減半的傷害改為 0。`;
  }

  const getUses = () => mode().getBuiltInResourceSpent(OVERCHANNEL) || 0;
  // 第 2 次使用每環 2d12，之後每次每環再加 1d12。以法術位的環階計算，不計超魔法提高的有效環階。
  const getBacklash = (uses, slotLevel) => uses ? `${(uses + 1) * slotLevel}d12` : "";

  // 施法時間超過一個回合的法術不會在施法當回合造成傷害，召喚物的攻擊也不是法術本身的傷害。
  function dealsDamageThisTurn(spellId) {
    const times = catalog().getCastTraits(spellId)?.castingTimes;
    if (times && !times.some(time => typeof time === "string")) return false;
    const metadata = catalog().getCastMetadata(spellId);
    return metadata ? metadata.outcomes.some(outcome => outcome.kind === "damage" && (outcome.autoOnCast || outcome.castTurn))
      : catalog().hasDamageOutcome(spellId);
  }

  const canOverchannel = ({ entry, methodId, slotLevel }) => has(OVERCHANNEL) && entry.spellClass === "wizard"
    && ["slot", "pact-slot"].includes(methodId) && slotLevel >= 1 && slotLevel <= MAX_SLOT && dealsDamageThisTurn(entry.spellId);

  function describeOverchannel(uses, slotLevel) {
    return "這個法術在施法的這個回合造成最大傷害。" + (uses
      ? `長休前已用 ${uses} 次，施法後立即受到 ${getBacklash(uses, slotLevel)} 黯蝕傷害，無視抗性與免疫。`
      : "長休後首次使用，沒有副作用。");
  }

  // 施法視窗的選項。不符條件時隱藏並取消勾選。
  function createControl(onChange) {
    const root = element("fieldset", "tabletop-cast-form__methods tabletop-cast-overchannel");
    const label = element("label", "tabletop-cast-form__choice tabletop-cast-metamagic__choice");
    const input = document.createElement("input");
    const copy = element("span", "tabletop-cast-metamagic__copy");
    const note = element("small");
    let current = null;
    input.type = "checkbox";
    input.dataset.stateTransient = "true";
    input.dataset.castOverchannel = "";
    input.addEventListener("change", onChange);
    copy.append(element("span", "", "造成最大傷害"), note);
    label.append(input, copy);
    root.append(element("legend", "", NAME), label);
    root.hidden = true;

    function update(context) {
      current = canOverchannel(context) ? { uses: getUses(), slotLevel: context.slotLevel } : null;
      root.hidden = !current;
      if (!current) input.checked = false;
      else note.textContent = describeOverchannel(current.uses, current.slotLevel);
    }

    function read() {
      return current && input.checked ? Object.freeze({ ...current, backlash: getBacklash(current.uses, current.slotLevel) }) : null;
    }

    return { element: root, update, read };
  }

  // 按下施法時重讀。視窗開著時若改過次數，反噬骰數會不同。
  function getSpendError(selection) {
    return selection && (!has(OVERCHANNEL) || getUses() !== selection.uses) ? `${NAME}的使用次數已變更，請重新確認。` : "";
  }

  // 呼叫端已扣完法術位，次數在同一次確認中累計。
  function applyToCast(castResult, selection) {
    if (!selection || !castResult?.ok) return castResult;
    mode().setBuiltInResourceSpent(OVERCHANNEL, selection.uses + 1, selection.uses + 2);
    return Object.freeze({ ...castResult, overchannel: selection });
  }

  // 施法後立即結算自己受到的傷害，再處理法術結果。中途關閉結果視窗也不會漏扣。
  async function settleBacklash(castResult, trigger) {
    const selection = castResult?.overchannel;
    if (!selection) return "";
    if (!selection.backlash) return `${NAME}：長休後首次使用，沒有副作用。`;
    const { backlash } = selection;
    const count = Number.parseInt(backlash, 10);
    let result = globalScope.DiceRoller?.rollExpression?.(backlash, { label: `${NAME}｜反噬黯蝕傷害`, notify: false });
    if (!Number.isSafeInteger(result?.total)) {
      const total = await globalScope.AppDialog.requestNumber({
        title: `${NAME}的反噬`, trigger, message: `請手動擲 ${backlash}。這份黯蝕傷害無視抗性與免疫。`,
        inputLabel: "受到的傷害", min: count, max: count * 12, cancelLabel: "自行處理", confirmLabel: "承受傷害"
      });
      result = Number.isSafeInteger(total) ? { total } : null;
    }
    if (!result) return `${NAME}：請自行承受 ${backlash} 黯蝕傷害，無視抗性與免疫。`;
    let applied = null;
    try {
      applied = await mode().applyLifeOperation("damage", result.total, {
        trigger, damageNote: "反噬無視抗性與免疫。取消後仍須自行結算反噬。"
      });
    } catch (error) {
      console.error("Overchannel damage failed after cast commit.", error);
    }
    if (!applied?.ok) return `${NAME}已施法，反噬尚未扣除。請自行結算 ${result.total} 點黯蝕傷害（${backlash}），無視抗性與免疫。`;
    const damage = applied.damage ?? result.total;
    const reduction = damage === result.total ? "" : `反噬 ${result.total} 點，套用屏障後`;
    return `${NAME}：${reduction}受到 ${damage} 點黯蝕傷害（${backlash}），無視抗性與免疫。`
      + (damage ? mode().logic.appendConcentrationSaveReminder("", damage) : "");
  }

  globalScope.TabletopWizard = Object.freeze({
    ...(typeof createLocalWizardFeatures === "function"
      ? createLocalWizardFeatures({ globalScope, mode, catalog, has, element }) : { getWard: () => null }),
    getPotentCantrip, getSculptNote, createControl, getSpendError, applyToCast, settleBacklash
  });
})(typeof window !== "undefined" ? window : globalThis);
