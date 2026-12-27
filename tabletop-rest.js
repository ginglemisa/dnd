// 處理休息選擇、生命骰與短／長休結算。保留同步結果，涉及物品欄交易時才回傳 Promise。
const createTabletopRest = (globalScope, session, {
  dispatchCanonicalCastUpdate, forgetRemovedCraftedHands, getEffectSources, removeStateRecord,
  getStatesEndingAtRest, getBuiltInResourceSpent, getRestContext, getCraftingPreview, getAlchemyContext,
  applyArmorMode, notifyArmorModeChange, readAbilityScore, getShapeForm, readCurrentHp, readMaximumHp,
  setCurrentHp, markStateChanged, getClassEntries, handleHpSourceChange
}) => {
  // 長休改選的精通共用角色卡提供的熟練武器。組內原先選取的武器可以交換，其他來源佔用的仍不可選。
  // 沒寫 changeAll 的職業每次長休只能替換 1 種，補選空欄不算替換。
  function masteryChoices(classId, level, subclassId) {
    const picks = globalScope.getClassPicks?.(classId, level, { kind: "weaponMastery", subclassId }) || [];
    return picks.filter(({ pick }) => pick.changeOn === "longRest").flatMap(({ feature, pick, count }) => {
      const fields = pick.fields.slice(0, count).map(id => document.getElementById(id));
      if (fields.some(field => !(field instanceof HTMLSelectElement) || field.disabled)) return [];
      const selected = new Set(fields.map(field => field.value));
      return fields.map((field, i) => ({
        type: "select", mastery: true, key: field.id, when: pick.changeOn, value: field.value,
        ...(pick.changeAll ? {} : { replaceOne: feature.id, ...(i ? {} : { hint: "這次長休可換 1 種。換好後其他格會鎖住，選回原武器就能改換別格。" }) }),
        label: `${globalScope.getClassRules(classId).name}${feature.name} ${i + 1}`,
        choices: Array.from(field.options).filter(option => !option.hidden && (!option.disabled || selected.has(option.value)))
          .map(option => ({ value: option.value, label: option.textContent }))
      }));
    });
  }

  // 休息後可改選的選項：index.html 帶 data-rest-change 的下拉選單、職業內容檔寫 changeOn 的能力（classRules），
  // 以及自訂子職可以換的單選組（type: userOptions，選擇存在 __userContentPicks，由 UserContent 讀寫）。
  // 職業選項的勾選狀態讀取選項 ID 對應的勾選框；選項說明只供顯示，取自該選項的跑團段落（段落 ID 規則同 action-panel.js）。
  function getRestOptionGroups() {
    const selects = Array.from(document.querySelectorAll("select[data-rest-change]")).flatMap(source => {
      const when = source.dataset.restChange;
      if (!["shortRest", "longRest", "either"].includes(when)) return [];
      if (source.disabled || source.classList.contains("is-hidden")
        || source.closest(".class-feature-option.is-hidden, .race-option-row.is-hidden")) return [];
      return [{ key: source.id, label: source.getAttribute("aria-label"), when, type: "select",
        value: source.value, choices: Array.from(source.options).filter(option => !option.disabled && !option.hidden)
          .map(option => ({ value: option.value, label: option.textContent })) }];
    });
    // 每個職業看自己的職業等級（等級未填時 0 級）。
    const features = getClassEntries({ blank: 0 }).flatMap(({ classId: className, level, subclassId }) => {
      const subclass = globalScope.getSelectedSubclass?.(className);
      selects.push(...masteryChoices(className, level, subclassId));
      return (globalScope.getClassFeatureRules?.(className, subclassId) || []).flatMap(feature => {
        if (feature.level > level) return [];
        if (feature.restHint) {
          const control = feature.select?.id || feature.spellsByChoice?.control;
          const group = control && selects.find(item => item.key === control || document.getElementById(item.key)?.dataset.restControl === control);
          if (group) group.hint = feature.restHint;
        }
        if (!["rest", "longRest"].includes(feature.changeOn)) return [];
        const inputs = feature.options.map(option => document.getElementById(option.id));
        if (inputs.some(input => !(input instanceof HTMLInputElement) || input.disabled)) return [];
        return [{ key: feature.id, when: feature.changeOn === "longRest" ? "longRest" : "either", type: "checkboxes", hint: feature.restHint,
          ...(feature.restRoll ? { restRoll: feature.restRoll, name: feature.name } : {}),
          label: `等級 ${feature.level}：${feature.name}${feature.subclass ? `（${subclass?.shortName || ""}子職）` : ""}`,
          choices: feature.options.map((option, index) => ({ id: option.id, checked: inputs[index].checked, label: option.name,
            detail: globalScope.ActionPanel?.getClassDescription?.(className, `${className}-${option.id.slice(feature.id.length + 1)}`) || "" })) }];
      });
    });
    return [...selects, ...features, ...(globalScope.UserContent?.getRestOptionGroups?.() || []),
      ...(globalScope.getFeatRestModeGroups?.() || [])];
  }

  // 生命骰（C4）：每個職業一筆（沒開兼職時只有起始職業，見 character-rules.js 的 getCharacterHitDice()），
  // 各帶這個職業的骰式；remaining 是合計。die／expression 是第一筆（只有一個職業時就是那一種）。
  function getHitDiceContext(healingEffects) {
    const constitution = getShapeForm()?.abilities.con ?? readAbilityScore("con") ?? 10;
    const { bonuses, maximize } = healingEffects || globalScope.getHitDieHealingEffects?.(getEffectSources()) || { bonuses: [], maximize: false };
    const modifiers = [globalScope.calculateAbilityModifier(constitution), ...bonuses].filter(value => value !== 0);
    const modifier = modifiers.reduce((total, value) => total + value, 0);
    const bonus = modifiers.map(value => value > 0 ? "+" + value : String(value)).join("");
    const entries = (globalScope.getCharacterHitDice?.() || []).map(item => ({ ...item, expression: `1d${item.die}${bonus}` }));
    return { hp: readCurrentHp(), maximumHp: readMaximumHp(), modifier, maximize, entries, multiple: entries.length > 1,
      remaining: entries.reduce((sum, item) => sum + item.remaining, 0),
      die: entries[0]?.die || 0, expression: entries[0]?.expression || "" };
  }

  // classId：只擲這個職業的骰子；沒給時從大的骰子開始擲（同種照職業順序，C4 A3）。
  function spendHitDice({ count = 1, classId = "", manualHealing = null, preserveConditions = false, forceRoll = false, healingEffects, dieOnly = false } = {}) {
    const context = getHitDiceContext(healingEffects);
    const fail = reason => ({ ok: false, reason });
    if (context.hp === null || !(context.maximumHp > 0) || !context.entries.length) return fail("請先設定有效的 HP、職業與等級。");
    if (context.hp >= context.maximumHp) return fail("生命值已全滿。");
    const pool = classId ? context.entries.filter(item => item.classId === classId)
      : [...context.entries].sort((a, b) => b.die - a.die);
    if (!pool.length) return fail("請先設定有效的 HP、職業與等級。");
    if (!pool.some(item => item.remaining > 0)) return fail(classId && context.multiple ? `${pool[0].name}的生命骰已用盡。` : "生命骰已用盡。");
    if (!Number.isSafeInteger(count) || count < 1) return fail("請選擇有效的生命骰數量。");
    if (manualHealing !== null && (!Number.isSafeInteger(manualHealing) || manualHealing < 1 || manualHealing > 999 || count !== 1)) return fail("請輸入本顆恢復的 HP（1～999）。");
    if (manualHealing === null && (dieOnly || !context.maximize) && !forceRoll && !globalScope.DiceRoller?.isEnabled()) return fail("請啟用擲骰，或輸入實體骰的回血結果。");
    let hp = context.hp;
    const records = [];
    const spentByClass = new Map();
    for (let index = 0; index < count && hp < context.maximumHp; index += 1) {
      const entry = pool.find(item => item.remaining > 0);
      if (!entry) break;
      const label = context.multiple ? `生命骰（${entry.name} D${entry.die}）` : `第 ${index + 1} 顆生命骰`;
      let result;
      if (manualHealing !== null) result = { total: manualHealing, equation: `手動 ${manualHealing}` };
      else if (dieOnly) result = globalScope.DiceRoller?.rollExpression(`1d${entry.die}`, { label, notify: false, force: forceRoll });
      else if (context.maximize) result = { total: entry.die + context.modifier,
        equation: `D${entry.die} 取最大值 ${entry.die} ${globalScope.formatSignedValue(context.modifier)}` };
      else result = globalScope.DiceRoller?.rollExpression(entry.expression, { label, notify: false, force: forceRoll });
      if (!Number.isFinite(result?.total)) break;
      const healed = Math.max(1, result.total);
      hp = Math.min(context.maximumHp, hp + healed);
      entry.remaining -= 1;
      spentByClass.set(entry.classId, (spentByClass.get(entry.classId) || 0) + 1);
      records.push(`${context.multiple ? `${entry.name} D${entry.die}：` : ""}${result.equation || result.total}；恢復 ${healed} HP；HP ${hp}/${context.maximumHp}`);
    }
    if (!records.length) return fail("無法擲生命骰，請再試一次。");
    session.undoSnapshot = null;
    setCurrentHp(hp);
    let control = null;
    spentByClass.forEach((spent, id) => {
      const entry = context.entries.find(item => item.classId === id);
      control = globalScope.setCharacterHitDiceRemaining?.(id, entry.remaining) || control;
    });
    if (control) dispatchCanonicalCastUpdate(control);
    if (!preserveConditions) handleHpSourceChange();
    markStateChanged(`已消耗 ${records.length} 顆生命骰，HP ${hp}/${context.maximumHp}。`);
    const spent = context.entries.filter(item => spentByClass.has(item.classId))
      .map(item => ({ classId: item.classId, name: item.name, die: item.die, count: spentByClass.get(item.classId) }));
    return { ok: true, records, spent: records.length, spentByClass: spent, hp,
      remaining: context.entries.reduce((sum, item) => sum + item.remaining, 0) };
  }

  // 牧師 20 級「高等神聖干預」：施放祈願術後要等待的長休次數（資源 cleric-greater-divine-intervention 的已勾格數）。
  // 還沒有這項能力時為 0。
  function getDivineInterventionLockout(context = getRestContext()) {
    const spec = context.specs.find(item => item.key === "cleric-greater-divine-intervention" && item.target?.type === "builtIn");
    return spec ? Math.min(spec.maximum, getBuiltInResourceSpent(spec.key)) : 0;
  }

  // Validate the complete selection before changing any canonical control or shared state.
  function commitRest(kind, selection = {}, expectedToken) {
    const context = getRestContext({ includeCraftedExpiration: kind === "longRest", kind });
    const fail = reason => ({ ok: false, reason });
    if (!["shortRest", "longRest"].includes(kind) || !context.ready) return fail("請先選擇職業與等級。");
    if (expectedToken !== context.token) return fail("角色資料已變更，請重新開啟休息。");
    if (kind === "longRest" && !(context.maximumHp > 0)) return fail("請先設定有效的最大 HP。");
    const rangerRest = globalScope.TabletopRanger?.prepareRest?.(kind, selection);
    if (rangerRest?.error) return fail(rangerRest.error);
    const usage = { ...session.combatState.builtInResourceUsage };
    const updates = new Map();
    const recoveredChecks = new Map();
    const optionUpdates = [];
    const userOptionUpdates = [];
    const brewing = selection.alchemy || [];
    if (!Array.isArray(brewing) || new Set(brewing).size !== brewing.length
      || brewing.some(id => !context.alchemyGroups.some(group => group.feature.featureId === id && !group.message))) {
      return fail("方案或物品已變更。請重新開啟長休。");
    }
    const expiration = context.craftedExpiration;
    if (brewing.length) {
      const inventory = globalScope.Inventory;
      const remainingItems = inventory.entries().length - (expiration?.removed.length || 0);
      if (remainingItems + brewing.length > inventory.LIMITS.items) {
        return fail("物品欄空位不足。請取消勾選部分藥劑，再完成長休。");
      }
    }
    const armorModeUpdates = [];
    for (const [featureId, optionId] of Object.entries(selection.armorModes || {})) {
      const group = context.armorModes.find(item => item.feature.featureId === featureId);
      const mode = group?.feature.modes.find(item => item.id === optionId);
      if (!group?.canChoose || !mode) return fail("護甲或模式已變更。請重新選擇。");
      if (group.current.uid === group.armor.uid && group.current.optionId === optionId) continue;
      armorModeUpdates.push({ featureId, optionId, uid: group.armor.uid, label: group.armor.label, mode: mode.name });
    }
    // 每次都要重新決定的選項未指定時留空，取消休息則沿用先前選擇。
    const options = { ...selection.options };
    const masteries = context.optionGroups.filter(group => group.mastery);
    const chosenWeapons = masteries.map(group => options[group.key] ?? group.value).filter(Boolean);
    if (masteries.some(group => Object.hasOwn(options, group.key) && options[group.key] !== group.value)
      && new Set(chosenWeapons).size !== chosenWeapons.length) return fail("武器精通不能選擇重複的武器。");
    const replaced = masteries.filter(group => group.replaceOne && group.value && (options[group.key] ?? group.value) !== group.value)
      .map(group => group.replaceOne);
    if (new Set(replaced).size !== replaced.length) return fail("武器精通每次長休只能替換 1 種。");
    const rollGroups = [];
    for (const group of context.optionGroups) {
      if (group.restRoll && group.when === kind && !Object.hasOwn(options, group.key)) options[group.key] = [];
    }
    for (const [key, chosen] of Object.entries(options)) {
      const group = context.optionGroups.find(item => item.key === key && [kind, "either"].includes(item.when));
      if (!group) return fail("這項選擇無法在本次休息更換。");
      if (group.type === "userOptions") {
        if (!Array.isArray(chosen) || chosen.length > 1 || chosen.some(id => !group.choices.some(option => option.id === id))) return fail("每項能力只能選擇一個選項。");
        userOptionUpdates.push({ key, ids: [...chosen] });
      } else if (group.type === "select") {
        if (!group.choices.some(option => option.value === chosen)) return fail("請選擇有效的休息後選項。");
        optionUpdates.push({ control: document.getElementById(key), value: chosen });
      } else if (group.restRoll && chosen === "roll") {
        rollGroups.push(group);
        group.choices.forEach(option => optionUpdates.push({ control: document.getElementById(option.id), checked: false }));
      } else {
        if (!Array.isArray(chosen) || chosen.length > 1 || chosen.some(id => !group.choices.some(option => option.id === id))) return fail("每項能力只能選擇一個選項。");
        group.choices.forEach(option => optionUpdates.push({ control: document.getElementById(option.id), checked: chosen.includes(option.id) }));
      }
    }
    const setSpent = (key, amount) => { if (amount > 0) usage[key] = amount; else delete usage[key]; };
    // 等待的長休還有 2 次以上時，這次長休只減少等待次數，不恢復神聖干預；剩 1 次的那次長休才恢復。
    const divineLockout = kind === "longRest" ? getDivineInterventionLockout(context) : 0;
    for (const spec of context.specs) {
      const rule = spec.recovery?.[kind];
      if (!rule) continue;
      if (spec.key === "cleric-divine-intervention" && divineLockout > 1) continue;
      if (spec.target.type === "builtIn") {
        const spent = Math.min(spec.maximum, getBuiltInResourceSpent(spec.key));
        setSpent(spec.key, rule === "all" ? 0 : Math.max(0, spent - rule));
      } else if (spec.target.type === "checkboxes") {
        spec.target.ids.forEach(id => updates.set(id, false));
        recoveredChecks.set(spec.key, spec.target.ids.length);
      } else if (spec.target.type === "checkbox") updates.set(spec.target.id, true);
    }
    for (const [key, chosen] of Object.entries(selection.recovery || {})) {
      if (!chosen) continue;
      const spec = context.specs.find(item => item.key === key);
      const choice = spec?.restChoice;
      if (!choice || choice.when !== kind || getBuiltInResourceSpent(key) >= spec.maximum) return fail("這項恢復能力目前無法使用。");
      if (choice.effect === "spellSlots") {
        if (!Array.isArray(chosen) || !chosen.length || new Set(chosen).size !== chosen.length) return fail("請選擇要恢復的法術位。");
        const spent = context.slots.flatMap(group => group.controls.filter(control => control.checked)
          .map(control => ({ ...control, level: group.level })));
        const picked = chosen.map(id => spent.find(control => control.id === id));
        if (picked.some(control => !control || control.level > choice.maximumSlotLevel)
          || picked.reduce((sum, control) => sum + control.level, 0) > choice.budget) return fail("所選法術位超過恢復額度。");
        // 契約法術位已隨短休恢復，也不能讓兩個恢復能力同時花在同一格。
        if (picked.some(control => updates.has(control.id))) return fail("同一個法術位只能恢復一次。");
        picked.forEach(control => updates.set(control.id, false));
      } else if (choice.effect === "points") {
        const target = context.specs.find(item => item.key === choice.targetKey);
        const spent = Math.min(target.maximum, getBuiltInResourceSpent(target.key));
        if (!spent) return fail("術法點已全滿。");
        setSpent(target.key, Math.max(0, spent - choice.budget));
      } else return fail("無法使用這項恢復能力。");
      setSpent(key, getBuiltInResourceSpent(key) + 1);
    }
    let temporaryHp = kind === "longRest" ? 0 : session.combatState.temporaryHp;
    if (selection.companion) {
      const companion = context.specs.find(spec => spec.key === "travel-companion");
      const { ability, amount } = selection.companion;
      if (!companion?.restChoice?.abilities.includes(ability) || !Number.isSafeInteger(amount) || amount < 0 || amount > 999) return fail(`請設定${companion?.label || "最佳旅伴"}的屬性與臨時 HP（0～999）。`);
      temporaryHp = amount;
    }
    const controls = [...updates].map(([id, checked]) => ({ control: document.getElementById(id), checked }));
    if (controls.some(({ control }) => !(control instanceof HTMLInputElement) || control.type !== "checkbox" || control.disabled)) return fail("資源已變更，請重新開啟休息。");
    if (optionUpdates.some(({ control }) => !control || control.disabled)) return fail("選項已變更，請重新開啟休息。");
    const hitDice = document.getElementById("lifedicen");
    if (kind === "longRest" && !Array.from(hitDice?.options || []).some(option => !option.disabled && Number(option.value) === context.level)) return fail("生命骰資料已變更，請重新開啟休息。");

    const expiredEntities = context.expiringEntities;
    const recoveredEntityCommands = context.recoveringEntityCommands;
    const previousUndo = session.undoSnapshot;
    const aidEnded = kind === "longRest" && session.combatState.aidBonus > 0;
    const applyRest = () => {
      const optionRolls = [];
      for (const { restRoll, name, choices } of rollGroups) {
        const roll = globalScope.DiceRoller.prepareTableRoll(restRoll.die, name);
        if (!roll) return fail("請先開啟擲骰功能，或改為手動選擇。");
        const picked = choices.find(choice => choice.id === (roll.total % 2 ? restRoll.odd : restRoll.even));
        optionUpdates.find(entry => entry.control.id === picked.id).checked = true;
        optionRolls.push({ roll, label: picked.label });
      }
      if (expiration) {
        const applied = globalScope.Inventory.commitCraftedPlan(expiration);
        if (!applied.ok) return fail("成品或裝備狀態已改變。請重新開啟長休。");
        forgetRemovedCraftedHands(expiration.removed);
      }
      const alchemyResults = [];
      for (const featureId of brewing) {
        const group = getAlchemyContext(featureId, { rest: true });
        if (!group || group.message) return fail(group?.message || "方案或物品已變更。請重新開啟長休。");
        const roll = globalScope.DiceRoller.prepareTableRoll(group.options.length, `調製藥劑（${group.feature.featureName}）`);
        if (!roll) return fail("請先開啟擲骰功能，才能隨機調製。");
        const option = group.options[roll.total - 1];
        const preview = getCraftingPreview(featureId, option.optionId, "", { alchemy: true });
        if (!preview.ok) return preview;
        if (!globalScope.Inventory.commitCraftedPlan(preview.plan).ok) return fail("方案或物品已變更。請重新開啟長休。");
        alchemyResults.push({ roll, label: globalScope.Inventory.getLabel(preview.plan.created) });
      }
      if (expiredEntities.length) {
        const ids = new Set(expiredEntities.map(entry => entry.uid));
        session.combatState.userClassEntities = session.combatState.userClassEntities.filter(entry => !ids.has(entry.uid));
      }
      if (recoveredEntityCommands.length) {
        const ids = new Set(recoveredEntityCommands.map(entry => entry.uid));
        for (const entry of session.combatState.userClassEntities) if (ids.has(entry.uid)) delete entry.used;
      }
      for (const update of armorModeUpdates) {
        if (!applyArmorMode(update.featureId, update.uid, update.optionId, kind)) return fail("護甲或模式已變更。請重新選擇。");
      }
      if (armorModeUpdates.length) notifyArmorModeChange();
      session.undoSnapshot = null;
      session.combatState.builtInResourceUsage = usage;
      // 治療禱言只給短休的益處，沒有經過 1 小時，持續中的狀態由玩家自行結束。
      const endedStates = selection.keepStates ? [] : getStatesEndingAtRest(kind);
      endedStates.forEach(definition => definition.endAtRest ? definition.endAtRest() : removeStateRecord(definition.id));
      if (kind === "shortRest" && !selection.keepStates) globalScope.RogueActions?.afterHour(session.combatState.activeStates);
      if (kind === "longRest" && !selection.keepStates) globalScope.TabletopVeil?.afterHour(session.combatState.activeStates, 8);
      const forecast = kind === "longRest" && globalScope.TabletopWizard?.preparePortent?.();
      if (forecast) session.combatState.activeStates.push(forecast.record);
      if (rangerRest?.companion) session.combatState.companion = rangerRest.companion;
      session.combatState.temporaryHp = temporaryHp;
      if (kind === "shortRest" && context.shortRestExhaustion) {
        session.combatState.exhaustionLevel = Math.max(0, session.combatState.exhaustionLevel - context.shortRestExhaustion);
      }
      if (kind === "longRest") {
        session.combatState.concentrationSpellId = "";
        session.combatState.concentrationCast = null;
        // 魔力泉源生成的臨時法術位長休後消散。
        session.combatState.createdSpellSlots = {};
        session.combatState.exhaustionLevel = Math.max(0, session.combatState.exhaustionLevel - 1);
        if (session.combatState.druid) {
          session.combatState.druid.formKey = "";
          delete session.combatState.druid.itemCrForm;
          session.combatState.druid.companion = false;
          session.combatState.druid.beastUsed = [];
        }
        delete session.combatState.transformations.active;
        delete session.combatState.transformations.used;
        // 物品到期或援助術結束後，最大 HP 可能已經改變。
        setCurrentHp(readMaximumHp());
        // 生命骰全部回滿（C4 A1）：兼職時清掉每個職業的用量，#lifedicen 是剩餘合計的鏡像。
        globalScope.resetCharacterHitDiceUsed?.();
        hitDice.value = String(context.level);
      }
      // 卸下提高熟練加值的物品後，超出現有格數的用量仍會存檔。只清本次恢復的來源。
      for (const [key, boxes] of globalScope.getRaceResourceBoxGroups()) {
        const count = recoveredChecks.get(key);
        if (count !== undefined) boxes.slice(count).forEach(box => { box.checked = false; });
      }
      for (const [key, flags] of Object.entries(globalScope.SpellManagement.getFreeUseFlags())) {
        const count = recoveredChecks.get(`free-${key}`);
        if (count === undefined) continue;
        for (let i = count; i < flags.length; i++) {
          if (flags[i]) globalScope.SpellManagement.setFreeUse(key, i, false, { silent: true });
        }
      }
      controls.forEach(({ control, checked }) => { control.checked = checked; });
      controls.forEach(({ control }) => dispatchCanonicalCastUpdate(control));
      if (kind === "longRest") dispatchCanonicalCastUpdate(hitDice);
      optionUpdates.forEach(({ control, value, checked }) => {
        if (value !== undefined) control.value = value;
        else control.checked = checked;
      });
      optionUpdates.forEach(({ control }) => dispatchCanonicalCastUpdate(control));
      userOptionUpdates.forEach(({ key, ids }) => globalScope.UserContent?.setRestOptionChoice?.(key, ids));
      // 先處理到期物品，再恢復存活物品的次數池。黎明、黃昏與冷卻由玩家在物品詳情按。
      const itemCharges = globalScope.Inventory?.recoverRestCharges?.(kind) || [];
      return { ok: true, itemCharges, alchemyResults, optionRolls, forecast, endedStates: endedStates.map(definition => definition.id),
        endedNames: endedStates.map(definition => definition.label) };
    };
    const transactional = Boolean(expiration || armorModeUpdates.length || expiredEntities.length || recoveredEntityCommands.length || brewing.length);
    function finish(result) {
      if (!result?.ok) {
        session.undoSnapshot = previousUndo;
        return result?.reason && !["storage", "busy", "invalid", "readonly"].includes(result.reason)
          ? result : fail(`無法儲存這次${kind === "longRest" ? "長休" : "短休"}。角色與物品欄沒有變更。請重試。`);
      }
      const { itemCharges, endedNames, alchemyResults, optionRolls, forecast } = result;
      if (forecast) forecast.rolls.forEach(roll => globalScope.DiceRoller.recordPreparedTableRoll(roll));
      [...optionRolls, ...alchemyResults].forEach(({ roll }) => globalScope.DiceRoller.recordPreparedTableRoll(roll));
      const itemNames = [...new Set(itemCharges.map(item => item.label))];
      const ended = endedNames.length ? endedNames.join("、") + "結束"
        + (aidEnded ? `，最大 HP 回到 ${readMaximumHp()}` : "") + "。" : "";
      markStateChanged((kind === "longRest" ? "長休完成。" : "短休完成。")
        + (itemNames.length ? itemNames.join("、") + "的次數已恢復。" : "") + ended, { saved: transactional });
      return { ok: true, ended: ended + (forecast?.message || "") + (rangerRest?.message || ""), itemCharges, alchemyResults, endedStates: result.endedStates, armorModeUpdates, expiredEntities, recoveredEntityCommands,
        ...(optionRolls.length ? { optionRolls } : {}),
        ...(expiration ? { expiredCrafted: expiration.removed } : {}) };
    }
    return transactional ? globalScope.runCraftedInventoryTransaction(applyRest).then(finish) : finish(applyRest());
  }

  return {
    getRestOptionGroups, getHitDiceContext, spendHitDice, getDivineInterventionLockout, commitRest
  };
};
