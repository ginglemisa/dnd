// 施法後的百分表。表、費用和各狀態都從當前職業特性取得。
(function (globalScope) {
  "use strict";
  const mode = () => globalScope.TabletopMode;
  const dialog = () => globalScope.AppDialog;
  const feature = key => mode()?.getDefenseFeatures?.(key)?.[0];
  const source = () => feature("surgeTable");
  const pool = item => item?.resource && globalScope.TabletopActions.getActionResourceState({ resourceKey: item.resource.key });
  const effect = key => {
    const id = source()?.surgeTable.states[key]?.id;
    return id && mode().getActiveStateRecord(id) ? mode().getStateDefinitions().find(state => state.id === id) : null;
  };
  function activate(...keys) {
    const ok = mode().applyTableStates(source()?.id, keys);
    if (!ok) dialog().notify("狀態已滿或來源已變更。請手動記錄本次效果。", { tone: "warning" });
    return ok;
  }
  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }
  function numberField(label, min, max, initial) {
    const field = node("label", "tabletop-cast-form__field");
    const input = node("input");
    input.type = "number";
    input.inputMode = "numeric";
    input.min = String(min);
    input.max = String(max);
    input.dataset.stateTransient = "true";
    if (initial != null) input.value = String(initial);
    field.append(label, input);
    return { field, input };
  }
  const show = (title, trigger, ...lines) => dialog().showContent({
    title, trigger, message: lines.filter(Boolean).join("\n"), confirmLabel: "完成", dismissOnBackdrop: false
  });

  // 關掉網站擲骰時，玩家輸入實體骰結果。查表不是 D20 檢定。
  async function roll(formula, label, trigger) {
    const current = mode().captureCombatCheck();
    if (globalScope.DiceRoller.isEnabled()) {
      return globalScope.DiceRoller.rollExpression(formula, { notify: false, label })?.total ?? null;
    }
    const [count, sides] = formula.split("d").map(Number);
    const result = await dialog().requestNumber({
      title: label, trigger, inputLabel: formula + " 的總值", min: count, max: count * sides,
      cancelLabel: "自行結算", confirmLabel: "使用骰值"
    });
    return current() && Number.isInteger(result) ? result : null;
  }

  function heal(amount, label) {
    const result = mode().restoreHitPoints(amount, { sourceLabel: label });
    return result.ok ? "自己恢復 " + result.restoredHp + " 點 HP，目前 " + result.currentHp + " 點。"
      : "請手動恢復 " + amount + " 點 HP。";
  }

  // 一次範圍傷害共用同一擲。目標各自的抗性、易傷與減傷由玩家確定。
  async function resolveDamage(row, title, trigger, note) {
    const { targets, formula, type, drain } = row.damage;
    const current = mode().captureCombatCheck();
    const count = await dialog().requestNumber({
      title, trigger, message: [note, row.detail].filter(Boolean).join("\n"), inputLabel: "目標數量",
      min: 0, max: targets, value: 1, cancelLabel: "自行結算", confirmLabel: "確認目標"
    });
    if (!count || !current()) return;
    const damage = await roll(formula, title + "・" + type, trigger);
    if (damage === null || !current()) return;
    const message = count + " 個目標各受 " + damage + " 點" + type + "傷害（" + formula + "）。";
    const hidden = mode().endOffensiveInvisibility("造成傷害");
    if (!drain) return show(title, trigger, message, hidden);
    const fields = Array.from({ length: count }, (_, i) => numberField("目標 " + (i + 1) + " 實際受到", 0, 99999, damage));
    const sum = () => fields.reduce((total, field) => total + field.input.valueAsNumber, 0);
    const ok = await dialog().requestDecision({
      title, trigger, message: message + "依減傷結果調整後，再恢復自己的 HP。" + hidden,
      cancelLabel: "自行治療", confirmLabel: "治療自己", dismissOnBackdrop: false,
      renderContent(body, controls) {
        const total = node("p", "tabletop-cast-form__hint");
        total.setAttribute("aria-live", "polite");
        const update = () => {
          const valid = fields.every(({ input }) => input.validity.valid && Number.isInteger(input.valueAsNumber));
          total.textContent = valid ? "合計 " + sum() + " 點。" : "請填寫各目標受到的傷害。";
          controls.setConfirmDisabled?.(!valid);
        };
        body.append(...fields.map(item => item.field), total);
        body.addEventListener("input", update);
        update();
      }
    });
    if (ok && current()) dialog().notify(sum() ? heal(sum(), title) : "未造成傷害，沒有恢復 HP。");
  }

  function spentSlots() {
    const slots = mode().getSpentSpellSlots(9, { perSource: true });
    const lowest = Math.min(...slots.map(item => item.level));
    return slots.filter(item => item.level === lowest);
  }

  async function restoreSlot(title, trigger) {
    const slots = spentSlots();
    if (!slots.length) return "法術位已滿。";
    const current = mode().captureCombatCheck();
    const key = slots.length === 1 ? "0" : await dialog().showContent({
      title, trigger, message: "最低環階相同，請選擇恢復哪一格。",
      actions: slots.map(({ label }, i) => ({ label, value: String(i) }))
    });
    const slot = slots[key];
    if (!slot || !current() || JSON.stringify(slots) !== JSON.stringify(spentSlots())) return "法術位沒有變更，請自行恢復。";
    if (!mode().recoverSpellSlot(slot)) return "法術位已變更，請自行恢復。";
    return "已恢復 1 格 " + slot.label + "。";
  }

  async function applyRow(row, title, trigger, note, repeat) {
    const current = mode().captureCombatCheck();
    if (row.damage) return resolveDamage(row, title, trigger, note);
    const lines = [note];
    if (row.state && repeat && effect(row.state)?.repeatRoll) return show(title, trigger, note, "重複擲出，忽略這次結果。");
    let item = row;
    if (row.options) {
      const formula = "1d" + row.options.length;
      const value = await roll(formula, title, trigger);
      if (!value || !current()) return;
      item = row.options[value - 1];
      lines.push(formula + " 擲出 " + value + "。");
      if (item.spellId) return globalScope.TabletopSpells.castRandomSpell({
        ...item, label: title, trigger, note: [...lines, item.detail].filter(Boolean).join("\n")
      });
    }
    if (row.state) activate(row.state);
    if (item !== row && item.state) activate(item.state);
    if (item.allStates) activate(...item.allStates);
    if (item.formula) {
      const value = await roll(item.formula, title, trigger);
      if (!value || !current()) return;
      lines.push(item.detail.replace(item.formula, String(value)));
    } else if (item.healing) {
      const value = await roll(item.healing, title, trigger);
      if (!value || !current()) return;
      lines.push(item.healing + " 擲出 " + value + "。", item.other ? item.detail.replace(item.healing, String(value)) : heal(value, title));
    } else if (item.restoreSlot) lines.push(await restoreSlot(title, trigger));
    else if (item.restorePoints) {
      const key = globalScope.TabletopMetamagic.pointsKey;
      const amount = mode().getBuiltInResourceSpent(key);
      mode().setBuiltInResourceSpent(key, 0, mode().getFontOfMagicContext().maximum);
      lines.push(amount ? "已恢復 " + amount + " 點術法點。" : "術法點已滿。");
    } else {
      if (item !== row && row.state) lines.push(row.detail.split("擲 1d")[0]);
      lines.push(item.detail);
    }
    if (current()) await show(title, trigger, ...lines);
  }

  function range(rows, i) {
    const low = i ? rows[i - 1].through + 1 : 1;
    return String(low).padStart(2, "0") + "–" + String(rows[i].through % 100).padStart(2, "0");
  }

  async function rollTable(trigger, { repeat = false, reason = "" } = {}) {
    const rule = source();
    if (!rule) return;
    const { rows } = rule.surgeTable;
    const current = mode().captureCombatCheck();
    const extra = feature("extraTableRoll");
    const count = extra ? await dialog().showContent({
      title: extra.name, trigger, message: [reason, "擲兩次後，只套用你選的結果。"].filter(Boolean).join("\n"),
      actions: [{ label: "擲 1 次", value: "one" }, { label: "擲 2 次", value: "two", intent: "primary" }],
      dismissOnBackdrop: false
    }) : "one";
    if (!current()) return;
    if (!count) {
      if (reason || repeat) dialog().notify("尚未查表，請自行結算。");
      return;
    }
    const twice = count === "two";
    const rolls = [];
    for (let i = 0; i < (twice ? 2 : 1); i++) {
      if (!current() || source()?.id !== rule.id) return;
      const die = await roll("1d100", rule.name, trigger);
      if (!die || !current()) return;
      rolls.push({ die, row: rows.find(row => die <= row.through) });
    }
    let picked = rolls[0];
    if (twice && rolls[0].row !== rolls[1].row) {
      const content = node("div", "tabletop-state-confirm");
      for (const { die, row } of rolls) {
        content.append(node("strong", "", die + "・" + row.label), node("p", "", row.detail));
      }
      const choice = await dialog().showContent({
        title: extra.name, content, trigger, dismissOnBackdrop: false,
        actions: rolls.map(({ die, row }, i) => ({ label: die + "・" + row.label, value: String(i) }))
      });
      if (!current()) return;
      if (!choice) {
        dialog().notify("已擲出 " + rolls.map(r => r.die).join("、") + "，請自行選擇並結算。");
        return;
      }
      picked = rolls[choice];
    }
    const { die, row } = picked;
    const note = [reason, twice && "兩次擲出 " + rolls.map(r => r.die).join("、") + "。"].filter(Boolean).join("\n");
    if (current() && source()?.id === rule.id) await applyRow(row, die + "・" + row.label, trigger, note, repeat);
  }

  async function chooseRow(item, rows, trigger) {
    const field = node("label", "tabletop-cast-form__field");
    const select = node("select");
    select.dataset.stateTransient = "true";
    rows.slice(0, -1).forEach((row, i) => select.add(new Option(range(rows, i) + "　" + row.label, String(i))));
    field.append("選擇效果", select);
    const detail = node("p");
    const update = () => { detail.textContent = rows[select.selectedIndex].detail; };
    select.addEventListener("change", update);
    update();
    const ok = await dialog().requestDecision({
      title: item.name, trigger, cancelLabel: "返回", confirmLabel: "套用效果",
      message: "使用 1 次，長休後恢復。效果需要擲骰時仍會擲骰。",
      renderContent: body => body.append(field, detail)
    });
    return ok ? rows[select.selectedIndex] : null;
  }

  // 用法術位時先恢復已消耗的優勢。這次法術攻擊才用掉的次數留到下次施法。
  async function afterCast(entry, result, trigger) {
    const rule = source();
    if (!rule || !["slot", "pact-slot"].includes(result.method) || !globalScope.TabletopSpells.isSorcererSpell(entry, result)) return;
    const current = mode().captureCombatCheck();
    const { threshold, rows, turnMarker } = rule.surgeTable;
    const tide = feature("grantRollAdvantage");
    const old = pool(tide);
    const auto = old && !old.remaining;
    if (auto) mode().setBuiltInResourceSpent(old.key, 0, old.maximum);
    const reason = auto ? tide.name + "已恢復，本次自動查表。" : "";
    const tame = feature("chooseTableRow");
    const canChoose = pool(tame)?.remaining;
    const checked = effect(turnMarker);
    let check, chosen;
    do {
      const actions = [{ value: "pass", label: auto ? "只擲 1d100" : "略過" }];
      if (canChoose) actions.push({ value: "pick", label: tame.name });
      actions.push({ value: "check", label: checked ? "已換回合，擲 d20" : "擲 1d20", intent: "primary" });
      const choice = await dialog().showContent({
        title: rule.name, trigger, dismissOnBackdrop: false, actions,
        message: [reason, checked ? "本回合已擲過。進入另一回合才可再擲。" : "每回合可擲 1 次 d20，擲出 " + threshold + " 就查表。",
          auto && "仍可另擲 d20。"].filter(Boolean).join("\n")
      });
      if (!current() || source()?.id !== rule.id) return;
      if (!choice) {
        if (auto) dialog().notify(reason + "請自行擲 1d100 查表。");
        return;
      }
      if (choice === "pick") {
        chosen = await chooseRow(tame, rows, trigger);
        if (!current() || source()?.id !== rule.id) return;
        if (!chosen) continue;
      }
      check = choice === "check";
      break;
    } while (true);
    let pending = auto ? 1 : 0;
    let note = reason;
    if (check) {
      const die = await roll("1d20", rule.name, trigger);
      if (!current()) return;
      if (die) {
        activate(turnMarker);
        if (die === threshold) pending++;
        note += "d20 擲出 " + die + "。";
        if (!pending) dialog().notify(note + "未觸發" + rule.name + "。");
      }
      if (pending && canChoose && await dialog().requestDecision({
        title: tame.name, trigger, message: note + "要自選其中 1 次效果嗎？",
        cancelLabel: "照常擲骰", confirmLabel: "選擇效果"
      })) chosen = await chooseRow(tame, rows, trigger);
    }
    if (!current() || source()?.id !== rule.id) return;
    if (chosen && pool(tame)?.remaining && globalScope.TabletopActions.consumeActionResource({ resourceKey: tame.resource.key })) {
      pending = Math.max(0, pending - 1);
      await applyRow(chosen, tame.name + "・" + chosen.label, trigger, note, false);
      note = "";
    }
    for (let i = 0; i < pending && current(); i++) {
      await rollTable(trigger, { reason: (i ? "" : note) + (pending > 1 ? "第 " + (i + 1) + " 次查表。" : "") });
    }
  }

  async function adjustRoll(option, trigger) {
    const current = mode().captureCombatCheck();
    const pool = globalScope.TabletopActions.getActionResourceState(option);
    const title = option.label.replace(/^等級\s*\d+\s*[：:]\s*/u, "");
    const { field, input } = numberField("對方的檢定總值（選填）", -999, 999);
    if (!await dialog().requestDecision({
      title, trigger, message: "對方已擲 d20。使用反應，消耗 " + pool.cost + " 點" + pool.label + "。擲完再選加或減。",
      renderContent(body, controls) {
        body.append(field);
        input.addEventListener("input", () => controls.setConfirmDisabled(!input.validity.valid));
      }, cancelLabel: "取消", confirmLabel: "擲 " + option.adjustRoll
    })) return;
    const available = () => current() && mode().hasCurrentClassFeature(option.featureId) && !mode().isCharacterIncapacitated()
      && globalScope.TabletopActions.getActionResourceState(option)?.remaining === pool.remaining;
    if (!available()) return;
    const delta = await roll(option.adjustRoll, title, trigger);
    if (!delta || !available() || !globalScope.TabletopActions.consumeActionResource(option)) return;
    const value = input.valueAsNumber;
    const total = n => Number.isInteger(value) ? "，總值 " + (value + n) : "";
    const answer = await dialog().showContent({
      title, trigger, message: "擲出 " + delta + "，選擇如何調整對方的檢定。", dismissOnBackdrop: false,
      actions: [{ label: "減 " + delta + total(-delta), value: "減" }, { label: "加 " + delta + total(delta), value: "加" }]
    });
    if (answer) dialog().notify("請對方" + answer + " " + delta + total(answer === "加" ? delta : -delta) + "。");
  }

  function getAction(option) {
    if (option.adjustRoll) {
      const pool = globalScope.TabletopActions.getActionResourceState(option);
      if (!pool) return null;
      return { primary: { label: "調整檢定", disabled: !pool.remaining || mode().isCharacterIncapacitated(), run: trigger => adjustRoll(option, trigger) },
        status: "反應・消耗 " + pool.cost + " 點" + pool.label + "・剩 " + pool.remaining + "/" + pool.maximum };
    }
    if (!option.featureId) return null;
    const rule = source();
    if (!rule) return null;
    const grant = feature("grantRollAdvantage");
    if (grant && option.featureId === grant.id) {
      const resource = pool(grant);
      return { primary: { label: "手擲取優勢", disabled: !resource?.remaining, run: async trigger => {
        const current = mode().captureCombatCheck();
        const ok = await dialog().requestDecision({
          title: grant.name, trigger, message: "只在自己手擲 d20 前使用。站內擲骰會直接詢問。", confirmLabel: "使用 1 次", cancelLabel: "取消"
        });
        if (ok && current() && pool(feature("grantRollAdvantage"))?.remaining && globalScope.TabletopActions.consumeActionResource(option)) {
          dialog().notify("擲 2 顆取高。有劣勢時改擲 1 顆。");
        }
      } }, status: resource?.remaining ? "不耗動作" : "已用過，耗位施放術士法術或長休後恢復" };
    }
    if (option.featureId !== rule.id) return null;
    if (option.while) {
      const state = mode().getStateDefinitions().find(item => item.id === option.while);
      if (!state) return null;
      const record = mode().getActiveStateRecord(state.id);
      const used = record?.used?.teleport;
      return { primary: { label: used ? "新回合傳送" : "傳送", disabled: mode().isCharacterIncapacitated(), run: async trigger => {
        const current = mode().captureStateCheck(state.id);
        if (await dialog().requestDecision({ title: state.label, trigger, message: state.summary,
          confirmLabel: used ? "已換回合，傳送" : "確認傳送", cancelLabel: "取消"
        }) && current() && !mode().isCharacterIncapacitated()) {
          mode().updateActiveStateRecord(state.id, { used: { ...record.used, teleport: 1 } });
          dialog().notify("本回合已傳送，請移動棋子。");
        }
      } }, status: used ? "本回合已使用" : state.duration };
    }
    return { primary: { label: "擲 1d100 查表", run: trigger => rollTable(trigger) }, status: "浪湧觸發後使用，無須動作" };
  }

  function stateAction(state) {
    if (!state.tableKey) return null;
    if (state.repeatRoll) return { label: "回合開始時擲骰", run: trigger => rollTable(trigger, { repeat: true }) };
    if (state.damage) return { label: "擲 " + state.damage.formula + " 傷害", run: async trigger => {
      const amount = await roll(state.damage.formula, state.label, trigger);
      if (amount !== null) await show(state.label, trigger, amount + " 點" + state.damage.type + "傷害。", mode().endOffensiveInvisibility("造成傷害"));
    } };
    if (state.revivalTable && mode().collectState().heroicSacrifice) return { label: "結算復活", run: trigger => revival(state, trigger) };
    return globalScope.TabletopSpells?.getRandomSpellAction?.(state);
  }

  async function revival(state, trigger) {
    const original = mode().captureStateCheck(state.id);
    const current = () => original() && mode().collectState().heroicSacrifice && mode().getLifeStatus().currentHp === 0;
    if (!current()) return;
    let result;
    do {
      const answer = await dialog().showContent({
        title: state.label, trigger, dismissOnBackdrop: false, message: result ? "擲出 1，請重擲。" : state.summary,
        actions: [{ label: "稍後處理", value: "later" }, { label: "由 DM 指定種族", value: "dm" },
          { label: "擲骰決定種族", value: "roll", intent: "primary" }]
      });
      if (!current() || !answer || answer === "later") return;
      if (answer === "dm") { result = null; break; }
      result = await roll("1d" + state.revivalTable.length, state.label, trigger);
      if (!result || !current()) return;
    } while (result === 1);
    const race = result ? "擲出 " + result + "・" + state.revivalTable[result - 1] : "由 DM 指定新種族";
    const hp = await dialog().requestNumber({
      title: state.label, trigger, inputLabel: "復活後的 HP", min: 1, max: mode().getLifeStatus().maximumHp,
      message: race + "。請和 DM 確認 HP，復活後到角色卡修改種族與選項。",
      cancelLabel: "稍後處理", confirmLabel: "確認復活"
    });
    if (!hp || !current()) return;
    const healed = mode().restoreHitPoints(hp, { sourceLabel: state.label });
    if (!healed.revived) return;
    mode().endOwnConditions([], { exhaustion: 1 });
    mode().endState(state.id, "", { silent: true });
    dialog().notify(race + "。HP 已回復至 " + healed.currentHp + "，請更新種族與選項。");
  }

  globalScope.TabletopSurge = Object.freeze({ afterCast, roll, revival, effect, activate, getAction, stateAction });
})(window);
