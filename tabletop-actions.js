(function attachTabletopActions(globalScope) {
  "use strict";

  const MODE_PREFERENCE_KEY = "dnd.tabletopActionMode.v1";
  const BASIC_EXPANDED_KEY = "dnd.tabletopBasicExpanded.v1";
  const MODES = Object.freeze(["action", "bonus", "movement", "reaction"]);
  const MODE_LABELS = Object.freeze({
    action: "動作",
    bonus: "附贈",
    reaction: "反應",
    movement: "移動",
    favorites: "常用"
  });
  const CUSTOM_ACTION_LABEL_MAX = 40;
  const CUSTOM_ACTION_DESCRIPTION_MAX = 600;
  const CLASS_ENTITY_TOAST = "class-entity-operation";
  const OPTION_BUTTON_LABELS = Object.freeze({
    "半身人靈巧": "半身靈巧",
    "吟遊詩人激勵": "詩人激勵",
    "驅散不死生物": "驅散不死",
    "焚燒不死生物": "焚燒不死",
    "拆除發條裝置": "拆除裝置",
    "解除荒野形態": "解除形態"
  });
  const selectedOptionKeys = new Map(MODES.map(mode => [mode, ""]));
  const elements = {};
  let currentMode = "action";
  let renderOnboardingPreview = null;
  let tabToReveal = null;
  let basicExpanded = false;
  let finishDisclosureMotion = null;
  let scheduledRender = 0;
  let initialized = false;
  let actionPreferencesKey = "";
  const runningActions = new Set();

  // 兼職預備（A3）：角色的職業與等級經 character-rules.js。getClassEntry(職業 ID)：那個職業那一筆（沒有時 null）；
  // options 同 getCharacterClassEntries（blank：等級未填時的職業等級）。
  const getClassEntries = options => globalScope.getCharacterClassEntries?.(null, options) || [];
  const getClassEntry = (classId, options) => getClassEntries(options).find(entry => entry.classId === classId) || null;

  function createElement(tagName, className = "", text = "") {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  // 舊常用清單可能只收了強化按鈕，也可能兩顆都有。顯示時沿用第一個位置，讀取時不改存檔。
  const mergedFavorites = new Map([
    ["official:action:dynamic-action-cleric-curated-greater-divine-intervention", "official:action:dynamic-action-cleric-curated-divine-intervention"],
    ["official:bonus:dynamic-bonus-class-1lfxnv8", "official:bonus:dynamic-bonus-class-1lqwnvp"]
  ]);

  function getActionPreferences() {
    const preferences = globalScope.TabletopMode?.getTabletopActionPreferences?.() || {
      customActions: [],
      hiddenKeys: []
    };
    if (!preferences.favorites?.some(key => mergedFavorites.has(key))) return preferences;
    const favorites = [...new Set(preferences.favorites.map(key => mergedFavorites.get(key) || key))];
    return { ...preferences, favorites };
  }

  function getOfficialHiddenKey(mode, optionKey) {
    return `official:${mode}:${String(optionKey || "")}`;
  }

  function getCustomHiddenKey(actionId) {
    return `custom:${actionId}`;
  }

  function getModeOptionSet(mode, { forManagement = false } = {}) {
    const preferences = getActionPreferences();
    if (mode === "favorites") {
      const keys = preferences.favorites || [];
      const sources = new Map(preferences.customActions.map(action => [getCustomHiddenKey(action.id), action.mode]));
      const getSource = key => sources.get(key) || key.split(":")[1];
      const available = new Map();
      for (const source of new Set(keys.map(getSource))) {
        for (const option of getSourceModeOptions(source, preferences, { forFavorites: true })) available.set(option.preferenceKey, option);
      }
      const inactiveKeys = forManagement ? keys.filter(key => !available.has(key)) : [];
      const actionId = key => key.split(":").slice(2).join(":") || key;
      const labels = inactiveKeys.length ? globalScope.ActionPanel.getInactiveActionLabels(inactiveKeys.map(actionId)) : null;
      const all = keys.map(key => available.get(key) || {
        preferenceKey: key, label: labels?.get(actionId(key)) || actionId(key), sourceMode: getSource(key), unavailable: true
      });
      return { all, visible: all.filter(option => !option.unavailable && isVisibleOption(option)) };
    }
    const options = mode === "action"
      ? [...getSourceModeOptions("basic", preferences), ...getSourceModeOptions("action", preferences)]
      : getSourceModeOptions(mode, preferences);
    const order = preferences.order || {};
    const outer = new Set(order.action);
    for (const option of options) {
      option.inBasicGroup = option.isBasic && !outer.has(option.preferenceKey);
    }
    function sortedGroup(group, entries) {
      if (!order[group]) return entries;
      const ranks = new Map(order[group].map((key, index) => [key, index]));
      const rank = option => ranks.get(option.preferenceKey) ?? ranks.size;
      return entries.sort((a, b) => rank(a) - rank(b));
    }
    const all = mode === "action"
      ? [...sortedGroup("basic", options.filter(option => option.inBasicGroup)),
         ...sortedGroup("action", options.filter(option => !option.inBasicGroup))]
      : sortedGroup(mode, options);
    return { all, visible: all.filter(isVisibleOption) };
  }

  function isVisibleOption(option) {
    return !option.hidden && (!option.while || globalScope.TabletopMode?.isStateActive(option.while))
      && (!option.whileChoice || globalScope.TabletopMode.getActiveStateChoices().some(item =>
        item.state === option.while && item.enabled && item.choice.id === option.whileChoice))
      && !(option.hideWhenIncapacitated && globalScope.TabletopMode?.isCharacterIncapacitated());
  }

  function sourceTabLabel(option) {
    if (option.detailSpellId) return globalScope.SpellCatalog.getSpell(option.detailSpellId).nameZh + "說明";
    return MODE_LABELS[option.sourceMode === "basic" ? "action" : option.sourceMode];
  }

  function getSourceModeOptions(mode, preferences, { forFavorites = false } = {}) {
    const api = globalScope.ActionPanel;
    const hiddenKeys = new Set(preferences.hiddenKeys || []);
    const officialOptions = api
      ? (api.getTabletopOptions || api.getOptions)(mode, { forFavorites }).map(option => ({
          ...option,
          ...(forFavorites && option.featureId === "ranger-hunters-lore" ? { detailSpellId: "hunters-mark" } : {}),
          isBasic: mode === "basic",
          preferenceKey: getOfficialHiddenKey(mode, option.key),
          customActionId: ""
        }))
      : [];
    const customOptions = (preferences.customActions || [])
      .filter(action => action.mode === mode)
      .map(action => ({
        key: `custom:${action.id}`,
        label: action.label,
        description: action.description,
        resolution: action.resolution,
        source: "自訂",
        buttonTag: "自訂",
        preferenceKey: getCustomHiddenKey(action.id),
        customActionId: action.id
      }));
    // 法術不放進動作按鈕，只在跑團法術頁施放；ActionPanel 不產生法術選項，這裡不必再過濾。
    const crafting = mode === "action" && globalScope.SHARE_MODE !== true
      ? (globalScope.UserContent?.getCraftingFeatures?.() || []).flatMap(feature => {
        if (feature.alchemy?.bank === "none") return [];
        const key = `${feature.featureId}-${feature.alchemy ? "brew" : "craft"}`;
        const label = `${feature.alchemy ? "指定調製" : "製作成品"}（${feature.featureName}）`;
        return [{ key, label, source: "職業", preferenceKey: getOfficialHiddenKey(mode, key),
          ...(feature.alchemy ? { alchemyFeatureId: feature.featureId } : { craftingFeatureId: feature.featureId }) }];
      }) : [];
    const chargeConversion = mode === "action" && globalScope.SHARE_MODE !== true
      ? (globalScope.UserContent?.getChargeConversionFeatures?.() || []).map(feature => {
        const key = `${feature.featureId}-charge`;
        return { key, label: `補充成品充能（${feature.featureName}）`, source: "職業",
          preferenceKey: getOfficialHiddenKey(mode, key), chargeConversionFeatureId: feature.featureId };
      }) : [];
    const spellStorage = mode === "action" && globalScope.SHARE_MODE !== true
      ? (globalScope.UserContent?.getSpellStorageFeatures?.() || []).map(feature => {
        const key = `${feature.featureId}-store-spell`;
        return { key, label: `將法術存入物品（${feature.featureName}）`, source: "職業",
          preferenceKey: getOfficialHiddenKey(mode, key), spellStorageFeatureId: feature.featureId };
      }) : [];
    const armorModes = mode === "action" && globalScope.SHARE_MODE !== true
      ? (globalScope.UserContent?.getArmorModeFeatures?.() || []).map(feature => {
        const key = `${feature.featureId}-armor-mode`;
        return { key, label: `設定護甲模式（${feature.featureName}）`, source: "職業",
          preferenceKey: getOfficialHiddenKey(mode, key), armorModeFeatureId: feature.featureId };
      }) : [];
    const entityOptions = getClassEntityActionOptions(mode);
    const all = [...officialOptions, ...crafting, ...chargeConversion, ...spellStorage, ...armorModes, ...entityOptions,
      ...(globalScope.TabletopDruid?.getActionOptions?.(mode) || []), ...getMagicItemActionOptions(mode), ...customOptions];
    return all.map(option => {
      const legacyHiddenKeys = (option.legacyKeys || []).map(key => getOfficialHiddenKey(mode, key));
      return { ...option, sourceMode: mode, legacyHiddenKeys, hidden: hiddenKeys.has(option.preferenceKey)
        || legacyHiddenKeys.some(key => hiddenKeys.has(key)) };
    });
  }

  const CLASS_ENTITY_WORDS = Object.freeze({
    turret: { noun: "砲台", unit: "座", summon: "部署", deployed: "已部署" },
    companion: { noun: "夥伴", unit: "隻", summon: "召喚", deployed: "已召喚" }
  });
  const classEntityWords = kind => CLASS_ENTITY_WORDS[kind] || CLASS_ENTITY_WORDS.turret;

  function getClassEntityActionOptions(mode) {
    const options = [];
    const add = (key, buttonLabel, operation, kind, feature) => options.push({
      key, label: feature ? `${buttonLabel}（${feature.featureName}）` : buttonLabel, source: "職業",
      preferenceKey: getOfficialHiddenKey(mode, key), classEntityOperation: operation,
      classEntityFeatureId: feature?.featureId, classEntityKind: kind, classEntityButtonLabel: buttonLabel
    });
    if (globalScope.SHARE_MODE !== true) {
      for (const feature of globalScope.UserContent?.getClassEntityFeatures?.() || []) {
        const { summon, noun } = classEntityWords(feature.kind);
        if (mode === "action") add(`${feature.featureId}-deploy`, `${summon}${noun}`, "deploy", feature.kind, feature);
        if (mode === feature.commandMode) add(`${feature.featureId}-command`, `指揮${noun}`, "command", feature.kind, feature);
      }
    }
    if (mode === "action") {
      const entries = globalScope.TabletopMode?.getUserClassEntities?.() || [];
      if (entries.some(entry => entry.kind !== "companion")) add("class-entity-roster", "查看砲台", "roster", "turret");
      if (entries.some(entry => entry.kind === "companion")) add("class-entity-companion-roster", "查看夥伴", "roster", "companion");
    }
    return options;
  }

  // 魔法物品的能力（YAML 的 actions，經 getActiveMagicEffects().actions；荒野形態由 TabletopMode.getMagicEffects() 只留穿戴中的護甲與盾牌）。
  // 動作、魔法動作、攻擊動作在動作頁，附贈、反應各在自己的頁。key 是 magic-item-<物品 id>-<能力 id>，隱藏偏好照常使用 official:<頁>:<key>。
  const MAGIC_ACTION_PAGES = Object.freeze({ action: "action", magic: "action", attack: "action", bonus: "bonus", reaction: "reaction" });
  const MAGIC_ACTION_TYPE_LABELS = Object.freeze({ action: "動作", magic: "魔法動作", attack: "攻擊動作", bonus: "附贈動作", reaction: "反應" });

  function magicItemShownName(item) {
    const catalog = globalScope.MagicItemCatalog;
    const name = catalog?.get(item.itemId)?.name;
    return name ? (catalog.getShownName?.(name) ?? name) : item.label;
  }

  function getMagicItemActionOptions(mode) {
    const effects = globalScope.TabletopMode?.getMagicEffects?.() || globalScope.getActiveMagicEffects?.();
    const rogue = mode === "bonus" && getClassEntry("rogue", { blank: 0 });
    const fastHands = rogue && globalScope.hasClassFeature?.("rogue", "rogue-fast-hands", rogue.level, rogue.subclassId);
    return (effects?.actions || []).filter(item => MAGIC_ACTION_PAGES[item.action.type] === mode
      || (fastHands && item.action.type === "magic")).map((item) => {
      const key = `magic-item-${item.itemId}-${item.action.id}`;
      const quick = mode === "bonus" && item.action.type === "magic";
      return {
        key,
        label: item.action.name,
        description: `${quick ? "快手（附贈動作）" : MAGIC_ACTION_TYPE_LABELS[item.action.type]}：${item.action.text}`,
        hideWhenIncapacitated: quick,
        source: "魔法物品",
        // 自訂物品（6c）的目錄名稱是「名稱(自訂)」：畫面上照 getShownName() 只寫名稱（分享頁「名稱(自創)」）。
        buttonTag: magicItemShownName(item),
        magicItemAction: item,
        preferenceKey: getOfficialHiddenKey(mode, key),
        customActionId: ""
      };
    });
  }

  // 花費：[最少, 最多]；沒寫是 1。
  function getMagicActionCost(action) {
    return Array.isArray(action.cost) ? action.cost : [action.cost || 1, action.cost || 1];
  }

  // 目前的剩餘次數（按鈕繪製後可能已在物品詳情或別處改過）。
  function getMagicActionPool(item) {
    const entry = globalScope.Inventory?.getEntry(item.uid);
    return entry ? globalScope.Inventory.getCharges(entry).find(pool => pool.id === item.action.pool) || null : null;
  }

  // 妙手的「物盡其用」只免除充能。內建物品用 charges 表示充能；房規的同名池也可能是珠子等其他費用，由玩家指定。
  function createMagicChargeControl(item, pool) {
    const custom = globalScope.MagicItemCatalog?.isUserItemId?.(item?.itemId);
    if (!pool || (!custom && pool.id !== "charges")) return null;
    const eligible = () => {
      const rogue = getClassEntry("rogue", { blank: 0 });
      return rogue && globalScope.hasClassFeature?.("rogue", "rogue-use-magic-device", rogue.level, rogue.subclassId);
    };
    if (!eligible()) return null;
    const sameActor = globalScope.TabletopMode.captureCombatCheck();
    const element = createElement("label", "tabletop-cast-form__field");
    const choice = document.createElement("select");
    choice.dataset.stateTransient = "true";
    if (custom) choice.add(new Option("一般次數，照常消耗", "other"));
    if (globalScope.DiceRoller?.isEnabled?.()) choice.add(new Option("確認時擲 1d6", "roll"));
    choice.add(new Option("自行擲出 1～5，照常消耗", "spend"));
    choice.add(new Option("自行擲出 6，不消耗充能", "keep"));
    element.append(createElement("span", "", "物盡其用（1d6 擲出 6 免耗充能）"), choice);
    // 物品、費用及施法選項都檢查完才擲一次，不因多付充能升環而多擲。
    function resolve() {
      if (!sameActor() || !eligible()) return { error: "角色或物盡其用資格已變更，請重新開啟視窗。" };
      if (choice.value === "other") return null;
      if (choice.value === "roll") {
        const roll = globalScope.DiceRoller?.rollExpression?.("1d6", { label: item.label + "物盡其用", notify: false });
        if (!roll) return { error: "無法擲骰，請自行擲 1d6 並選擇結果。" };
        return { keep: roll.total === 6, text: `物盡其用擲出 ${roll.total}` };
      }
      return { keep: choice.value === "keep", text: choice.value === "keep" ? "物盡其用自行擲出 6" : "物盡其用自行擲出 1～5" };
    }
    return { element, resolve, get waived() { return choice.value === "keep"; } };
  }

  // 使用魔法物品的能力：固定花費先確認，可變花費選這次花幾次；扣該物品的次數池。
  async function useMagicItemAction(option, trigger) {
    const item = option.magicItemAction;
    const pool = getMagicActionPool(item);
    const [minimum, maximum] = getMagicActionCost(item.action);
    if (!pool || pool.left < minimum) return;
    const itemName = option.buttonTag;
    const charge = createMagicChargeControl(item, pool);
    let cost = minimum;
    if (maximum > minimum) {
      let select = null;
      const confirmed = await globalScope.AppDialog.showContent({
        title: `${itemName}：${item.action.name}`,
        message: `這次要消耗幾次${pool.label}？（剩餘 ${pool.left}/${pool.max}）`,
        cancelLabel: "取消",
        confirmLabel: "使用能力",
        dismissOnBackdrop: false,
        trigger,
        renderContent(body) {
          const label = createElement("label", "", `消耗${pool.label} `);
          select = document.createElement("select");
          select.dataset.stateTransient = "true";
          for (let value = minimum; value <= Math.min(maximum, pool.left); value += 1) {
            const choice = createElement("option", "", `${value} 次`);
            choice.value = String(value);
            select.appendChild(choice);
          }
          label.appendChild(select);
          body.appendChild(label);
          if (charge) body.append(charge.element);
        }
      });
      if (!confirmed || !select) return;
      cost = Number(select.value);
    } else {
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: `使用${item.action.name}`,
        message: `使用${itemName}需要 ${cost} 次${pool.label}（目前剩餘 ${pool.left}/${pool.max}）。`,
        content: charge?.element,
        cancelLabel: "取消",
        confirmLabel: "使用能力",
        dismissOnBackdrop: false,
        trigger
      });
      if (!confirmed) return;
    }
    const current = getMagicActionPool(item);
    const active = getMagicItemActionOptions(option.sourceMode).some(candidate =>
      candidate.key === option.key && isVisibleOption(candidate) && candidate.magicItemAction.uid === item.uid
      && JSON.stringify(candidate.magicItemAction.action) === JSON.stringify(item.action));
    if (!active || !current || current.left < cost) {
      globalScope.AppDialog?.notify("物品已變更或次數不足，未消耗任何次數。", { tone: "error" });
      renderActionPanel(currentMode);
      return;
    }
    const result = charge?.resolve();
    if (result?.error) return globalScope.AppDialog.notify(result.error, { tone: "warning" });
    const spend = () => result?.keep ? current.left : globalScope.Inventory.setCharges(item.uid, pool.id, current.left - cost);
    const cloak = globalScope.MagicItemCatalog.get(item.itemId)?.invisibility === "cloak";
    const used = cloak && await globalScope.TabletopMode.useInvisibleItem(item.uid, item.itemId, spend);
    if (cloak && !used.ok) return;
    const left = cloak ? used.paid : spend();
    const detail = result ? `${result.text}${result.keep ? "，不消耗充能" : ""}。` : "";
    globalScope.AppDialog?.notify(`已使用${item.action.name}。${detail}${itemName}的${pool.label}剩餘 ${left}/${pool.max}。`, { tone: "success" });
    renderActionPanel(currentMode);
  }

  function appendMagicItemActionControl(description, option) {
    const item = option.magicItemAction;
    const mode = globalScope.TabletopMode;
    const kind = globalScope.MagicItemCatalog.get(item.itemId)?.invisibility;
    const stateId = "item:" + item.itemId + ":" + item.uid;
    const active = kind && mode.isStateActive(stateId);
    if (kind === "ring") {
      const ending = item.action.id === "appear";
      const disabled = ending !== active || mode.isCharacterIncapacitated();
      const current = mode.captureCombatCheck();
      description.append(createTabletopActionArea({
        end: ending, status: mode.isCharacterIncapacitated() ? "失能時無法使用" : active ? "戒指隱形中" : ending ? "尚未啟用戒指" : "取下戒指或重新現身時結束",
        primary: { label: ending ? "結束戒指效果" : "使用戒指", disabled, run: async () => {
          if (!current() || mode.isCharacterIncapacitated()) return;
          if (ending) return mode.endState(stateId);
          const result = await mode.useInvisibleItem(item.uid, item.itemId, () => true);
          if (result.ok) globalScope.AppDialog.notify(result.message);
        } }
      }));
      return;
    }
    if (!item.action.pool) return;
    const pool = getMagicActionPool(item);
    if (!pool) return;
    const [minimum, maximum] = getMagicActionCost(item.action);
    const costText = maximum > minimum ? `${minimum}～${maximum}` : String(minimum);
    const disabled = pool.left < minimum;
    description.append(createTabletopActionArea({
      status: [active && "再次使用會重新計時", `消耗 ${costText} 次${pool.label} · 剩餘 ${pool.left}/${pool.max}`, disabled && "次數不足"],
      primary: {
        label: maximum > minimum ? "選擇消耗次數" : "使用能力",
        ariaLabel: disabled ? `${option.label}；${pool.label}不足`
          : `使用${option.label}；消耗 ${costText} 次${pool.label}，剩餘 ${pool.left}/${pool.max}`,
        disabled, run: trigger => useMagicItemAction(option, trigger)
      }
    }));
  }

  function getHiddenCountForMode(mode, preferences = getActionPreferences()) {
    const modes = mode === "action" ? ["basic", "action"] : [mode];
    const customIds = new Set(
      (preferences.customActions || []).filter(action => modes.includes(action.mode)).map(action => action.id)
    );
    return (preferences.hiddenKeys || []).filter(key => (
      modes.some(sourceMode => key.startsWith(`official:${sourceMode}:`))
      || (key.startsWith("custom:") && customIds.has(key.slice("custom:".length)))
    )).length;
  }

  function readField(id) {
    const field = document.getElementById(id);
    return field && "value" in field ? String(field.value || "").trim() : "";
  }

  function hasSelectedFeat(featName) {
    if (typeof globalScope.hasSelectedFeat === "function") return globalScope.hasSelectedFeat(featName);
    return Array.from(document.querySelectorAll("#feats-area select"))
      .some(select => select.value === featName);
  }

  function getEquippedWeapon(hand) {
    const selectId = hand === "main" ? "mainHand" : "offHand";
    const weaponName = document.getElementById(selectId)?.value || "";
    return globalScope.getWeaponByName?.(weaponName) || null;
  }

  function weaponHasProperty(weapon, keyword) {
    return [weapon?.屬性1, weapon?.屬性2, weapon?.屬性3, weapon?.屬性4]
      .some(property => String(property || "").includes(keyword));
  }

  function projectHandAttacks(overrides = {}) {
    return globalScope.calculateHandAttacks?.({
      tabletop: true,
      shillelaghHand: globalScope.TabletopMode?.getActiveShillelaghHand?.() ?? null,
      concentrationCast: globalScope.TabletopMode?.getConcentrationCast?.(),
      magicEffects: globalScope.TabletopMode?.getMagicEffects?.() || undefined,
      effectSources: globalScope.TabletopMode?.getEffectSources?.(),
      ...(globalScope.getTabletopAttackAbilityModifiers?.() || {}),
      ...overrides
    }) || [];
  }

  // 精通標籤由 sheet-loadout.js 的 updateWeaponMasteryBadges 決定，魔法武器可能有多項。
  function getHandMasteries(hand) {
    const badge = document.getElementById(`atk-${hand}-mastery`);
    const name = badge && !badge.hidden ? String(badge.textContent || "").trim() : "";
    return !name ? [] : badge.dataset.masteries ? JSON.parse(badge.dataset.masteries) : [name];
  }

  function getWeaponData(hand) {
    const prefix = hand === "main" ? "atk-main" : "atk-off";
    const mastery = document.getElementById(`${prefix}-mastery`);
    const isAlternateMain = hand === "off" && document.getElementById("offHandAsMain")?.checked === true;
    const beast = globalScope.TabletopMode?.getShapeForm?.();
    // 自動計算時依跑團狀態重算：野獸形態的力量與敏捷（含依變身選擇生效的屬性物品），橡棍術持續效果（不看角色卡的「☐橡棍術」），
    // 以及魔法物品效果（荒野形態時跟著每一格的選擇：那一手選持用時魔法武器的加值、額外傷害骰、傷害類型照算）。
    // 野獸的屬性由 sheet-attacks.js 的 getTabletopAttackAbilityModifiers 取得（「徒手」說明共用）。
    const projected = globalScope.isWeaponAttackAutomationEnabled?.()
      ? projectHandAttacks().find(item => item.key === hand)
      : null;
    // 防禦者的加值分配：荒野形態時不顯示步進器（武器加值依變身選擇照算）。
    const held = beast ? null : globalScope.Inventory?.entries().find(entry => entry.slot === (hand === "main" ? "mainHand" : "offHand"));
    const masteryName = mastery && !mastery.hidden ? String(mastery.textContent || "").trim() : "";
    const masteries = getHandMasteries(hand);
    return {
      hand,
      held,
      attackDetails: projected?.details,
      // 能力給的替換精通（內容檔 masteryOptions，例如戰術大師）：這把武器能用精通時才有，和武器本身重複的不列。
      masteries,
      masteryOptions: globalScope.getWeaponMasteryReplacements(masteries),
      // 還沒選精通的舊角色仍可從標籤查規則，但不能當成已經能用。
      masteryChosen: globalScope.isWeaponMasteryChosen(hand),
      ammo: getHandAmmo(hand),
      label: hand === "main" ? "主手" : (isAlternateMain ? "主手2" : "副手"),
      name: projected?.name || readField(`${prefix}-name`),
      hit: projected?.hit ?? (beast ? "" : readField(`${prefix}-hit`)),
      damage: projected?.damage ?? (beast ? "" : readField(`${prefix}-dmg`)),
      // 魔法武器的武器說明（內容檔 hints 的 panel: weapon），只在自動計算時有。
      magicNotes: projected?.details?.magicNotes || [],
      // 兩種以上的徒手攻擊時選的是哪一種（sheet-attacks.js 的 getUnarmedStrikeChoice()；攻擊列名稱照舊）。
      unarmedSource: projected?.details?.unarmedSource?.label || "",
      note: readField(`${prefix}-note`),
      mastery: masteryName,
      masteryRule: mastery && !mastery.hidden ? String(mastery.dataset.weaponRule || "").trim() : ""
    };
  }

  // 只追蹤已裝備且與這把武器相符的彈藥。數量歸零仍追蹤，直到玩家卸下或換裝。
  function getHandAmmo(hand) {
    const inventory = globalScope.Inventory;
    if (!inventory || inventory.isTextOnly()) return null;
    const name = document.getElementById(hand === "main" ? "mainHand" : "offHand")?.value || "";
    const type = globalScope.getWeaponDefinition?.(name)?.ammunition?.ammo;
    if (!type) return null;
    const ammo = inventory.getEquippedAmmo();
    if (!ammo || inventory.getAmmunitionType(ammo.itemId) !== type) return null;
    if (globalScope.TabletopMode?.getShapeForm?.()) return { type, merged: true, available: 0 };
    return { type, label: inventory.getLabel(ammo).replace(ammo.itemId, type), quantity: ammo.quantity, available: inventory.getAvailableAmmoCount() };
  }

  function getAttackAmmo(check) {
    return check?.kind === "attack" && check.attack === "weapon" && check.mode !== "melee"
      ? getHandAmmo(check.hand || "main") : null;
  }

  const AMMO_REFILL_HINT = "請補充彈藥，或卸下彈藥以停止追蹤。";

  function ammoBlocker(ammo, count) {
    if (ammo.merged) return `這次攻擊需要${ammo.type}，但彈藥已融入荒野形態。`;
    return `這次攻擊需要${ammo.type} ${count} 枚。${AMMO_REFILL_HINT}`;
  }

  function getAttackAmmoBlocker(steps) {
    const needed = new Map();
    for (const step of steps || []) {
      if (step.when) continue;
      const ammo = getAttackAmmo(step.check);
      if (!ammo) continue;
      const group = needed.get(ammo.type);
      if (group) group.count++;
      else needed.set(ammo.type, { ammo, count: 1 });
    }
    for (const { ammo, count } of needed.values()) {
      if (ammo.available < count) return ammoBlocker(ammo, count);
    }
    return "";
  }

  function spendAttackAmmo(check) {
    const ammo = getAttackAmmo(check);
    if (!ammo) return true;
    if (!ammo.available) {
      globalScope.AppDialog?.notify?.(ammoBlocker(ammo, 1), { tone: "warning" });
      return false;
    }
    const used = globalScope.Inventory.useAmmo();
    if (!used || used.empty) return false;
    // 快速擲骰會同步顯示骰點，接著才顯示換裝或補充彈藥的提示。
    const notify = text => queueMicrotask(() => globalScope.AppDialog?.notify?.(text, { tone: "info" }));
    if (used.next) notify(`${used.label}用完了${used.removed ? "，" : "，空的那堆放到身上；"}改用另一筆${used.next.label}（剩 ${used.next.quantity}）。`);
    else if (used.removed) notify(`${used.label}用完了，已停止追蹤彈藥。`);
    else if (used.quantity === 0) notify(`${used.label}用完了（×0，仍是裝備中）。${AMMO_REFILL_HINT}`);
    return true;
  }

  function hasWeaponData(weapon) {
    if (globalScope.isWeaponAttackAutomationEnabled?.() === false) {
      return ["name", "hit", "dmg", "note"].some(suffix => (
        readField(`atk-${weapon.hand}-${suffix}`)
      ));
    }
    return Boolean(weapon.name);
  }

  function canShowSecondaryWeapon() {
    if (globalScope.isWeaponAttackAutomationEnabled?.() === false) return true;
    const offHandName = document.getElementById("offHand")?.value || "";
    if (!offHandName || globalScope.isShieldItem?.(offHandName) || globalScope.getHeldMagicItem?.(offHandName)) return false;

    const mainWeapon = getEquippedWeapon("main");
    const isAlternateMain = document.getElementById("offHandAsMain")?.checked === true;
    return isAlternateMain || !weaponHasProperty(mainWeapon, "雙手");
  }

  function parseModifier(value) {
    const normalized = String(value ?? "").trim().replace(/−/g, "-");
    if (!/^[+-]?\d+$/.test(normalized)) return null;
    const modifier = Number(normalized);
    return Number.isSafeInteger(modifier) ? modifier : null;
  }

  // 魔法武器的額外傷害接在類型後面（1d8+3揮砍+1d6冷凍）：先拿掉兩段之間的類型文字再取骰式。
  function getDamageRollExpression(value) {
    const normalized = String(value || "").trim().replace(/−/g, "-").replace(/(\d)\s*[^\d\s+-]+(?=\s*[+-]\s*\d)/gu, "$1");
    return normalized.match(/^\d+\s*d\s*\d+(?:\s*[+-]\s*(?:\d+\s*d\s*\d+|\d+))*/iu)?.[0] || "";
  }

  function readAttackAbilityModifier(ability) {
    const form = globalScope.getTabletopAttackAbilityModifiers?.();
    if (Number.isInteger(form?.[`${ability}Modifier`])) return form[`${ability}Modifier`];
    const effects = globalScope.TabletopMode?.getMagicEffects?.() || undefined;
    const score = parseModifier(globalScope.getEffectiveAbilityValue?.(ability, effects) ?? readField(ability));
    return score === null ? null : Math.floor((score - 10) / 2);
  }

  function damageTypeId(label) {
    return (globalScope.getDamageTypes?.() || []).find(id => globalScope.getDamageTypeLabel?.(id) === label) || "";
  }

  function damageAmount(base, modifier = 0) {
    const fixed = parseModifier(base);
    return fixed === null
      ? { expression: `${base}${modifier === 0 ? "" : modifier > 0 ? `+${modifier}` : modifier}` }
      : { fixed: Math.max(0, fixed + modifier) };
  }

  function getResolutionAttack({ kind = "weapon", mode, ability = "current", hand } = {}, options = {}) {
    const availableHands = projectHandAttacks();
    const isUnarmed = row => globalScope.isUnarmedHandChoice?.(globalScope.getEquipmentRuleName?.(row?.details?.weapon));
    const chosen = hand || (kind === "unarmed" ? availableHands.find(isUnarmed)?.key : null) || "main";
    const current = availableHands.find(item => item.key === chosen);
    const overrideModifier = ability === "spellcasting" ? options.spellcastingModifier
      : ability === "current" ? null : readAttackAbilityModifier(ability);
    const id = ability === "spellcasting" ? options.spellcastingAbility : ability;
    const manual = globalScope.isWeaponAttackAutomationEnabled?.() === false;
    if (!manual && ability !== "current" && !Number.isInteger(overrideModifier)) return null;
    const abilityOverride = !manual && ability !== "current" ? { id, modifier: overrideModifier } : null;
    const freeStrike = kind === "unarmed" && !isUnarmed(current);
    if (options.trueStrike && (isUnarmed(current) || !current?.details?.proficient)) return null;
    if (kind === "weapon" && isUnarmed(current)) return null;
    if (kind === "unarmed" && mode === "ranged") return null;
    if (chosen === "off" && !freeStrike && !canShowSecondaryWeapon()) return null;
    const resolved = freeStrike
      ? globalScope.getUnarmedStrikeSummary?.({ tabletop: true, abilityOverride, includeDetails: true })
      : abilityOverride
        ? projectHandAttacks({
          attackAbility: { hand: chosen, ...abilityOverride },
          forceDamageAbility: options.trueStrike === true
        }).find(item => item.key === chosen)
        : current;
    const details = resolved?.details;
    const weaponKind = kind === "unarmed" || isUnarmed(resolved) ? "unarmed"
      : globalScope.getWeaponDefinition?.(details?.weapon)?.kind || (details?.weapon ? "melee" : "");
    const modes = weaponKind === "ranged" || details?.thrownRange ? ["ranged"]
      : weaponKind === "melee" && weaponHasProperty(details?.weapon, "投擲") ? ["melee", "ranged"]
        : weaponKind ? ["melee"] : ["melee", "ranged"];
    const attackMode = mode || modes[0];
    if (!modes.includes(attackMode)) return null;
    // 純手填攻擊的兩格本身就是來源。改用其他攻擊屬性時沒有可替換的基底數字。
    const fields = manual && !freeStrike ? getWeaponData(chosen) : null;
    const attackBonus = parseModifier(fields?.hit ?? resolved?.hit);
    const label = fields?.name || resolved?.name || (chosen === "off" ? "副手" : "主手");
    if (attackBonus === null || (!fields && !details)) return null;
    const radiantType = globalScope.getDamageTypeLabel?.("radiant");
    let damage;
    if (fields) {
      const expression = getDamageRollExpression(fields.damage);
      const fixed = parseModifier(fields.damage.match(/^\s*[+-]?\d+(?!\d|\s*d)(?=\s*(?:\p{L}|$))/iu)?.[0]);
      damage = expression ? [{ expression }] : fixed !== null ? [{ fixed }] : [];
      if (options.radiant) damage.forEach(part => { part.damageType = "radiant"; });
    } else {
      const base = attackMode === "ranged" && details.thrownDie ? details.thrownDie : details.baseDamage;
      const modifier = (details.damageModifier || 0) + details.magicDamageBonus
        + (attackMode === "ranged" ? details.thrownBonus || 0 : 0);
      damage = [
        ...(base ? [{ ...damageAmount(base, modifier), damageType: damageTypeId(options.radiant ? radiantType : details.damageType) }] : []),
        ...details.extraDamage.map(extra => ({ expression: extra.dice, damageType: damageTypeId(extra.typeLabel), label: extra.label,
          ...(extra.maximize && { maximize: true }),
          ...((details.unarmedEffects || details.sacredWeapon) && extra.sameType && { sameType: true }) }))
      ];
    }
    // 只對自動產生的攻擊加骰。投擲近戰武器仍是用近戰武器攻擊，擒抱與推撞則沒有攻擊檢定。神恩只看是不是武器，遠程也算。
    const onHit = fields ? [] : [
      ...(weaponKind === "unarmed" || globalScope.getWeaponDefinition?.(details?.weapon)?.kind === "melee" ? globalScope.getMeleeHitDamage() : []),
      ...(weaponKind !== "unarmed" && globalScope.TabletopPaladin?.getWeaponDamage() || [])
    ];
    for (const { label, formula, damageType, maximize } of onHit) damage.push({ label, expression: formula, damageType, ...(maximize && { maximize: true }) });
    // 只有真的選了這把武器的精通才算。手填攻擊不知道用哪一項屬性，劃傷與失衡留給玩家計算。
    const masteries = kind === "weapon" && globalScope.isWeaponMasteryChosen?.(chosen) ? getHandMasteries(chosen) : [];
    const usedWeapon = kind === "weapon" ? details?.weapon || getEquippedWeapon(chosen) : null;
    return {
      ...(masteries.length && { masteries, ...(!fields && { abilityModifier: details.abilityModifier }) }),
      attackBonus, damage, ability: details?.ability || "", proficient: details?.proficient ?? null,
      ...(!fields && weaponHasProperty(details?.weapon, "靈巧") && { finesse: true }),
      ...(!fields && details?.strengthOrDexterity && { strengthOrDexterity: true }),
      ...(usedWeapon && globalScope.isMonkWeapon?.(usedWeapon) && { monkWeapon: true }),
      ...(usedWeapon && weaponHasProperty(usedWeapon, "裝填") && { loading: true }),
      ...(usedWeapon && weaponHasProperty(usedWeapon, "投擲") && { [attackMode === "ranged" ? "thrown" : "throwable"]: true }),
      ...(onHit.length && { onHit }),
      ...(!fields && details?.sacredWeapon && { sacredWeapon: details.sacredWeapon }),
      ...(details?.unarmedEffects && { unarmedEffects: details.unarmedEffects, freeStrike,
        sourceKey: details.unarmedSource?.key || "",
        originalType: manual ? "" : damageTypeId(details.originalDamageType) }),
      // 真擊術只把這次攻擊的傷害改成光耀，偷襲仍跟著武器原本的類型（本站裁定）。
      ...(options.radiant && { weaponDamageType: fields ? "" : damageTypeId(details.damageType) }),
      hand: chosen, label, mode: attackMode, modes, weaponKind, manual
    };
  }

  // 近戰與投擲的命中、傷害或彈藥消耗不同時，才需要玩家分開選擇。
  function getAttackModes(base, request, ammo = null) {
    const thrown = base.modes.length > 1 ? getResolutionAttack({ ...request, mode: "ranged" }) : null;
    const split = thrown && (base.attackBonus !== thrown.attackBonus
      || JSON.stringify(base.damage) !== JSON.stringify(thrown.damage) || Boolean(ammo)
      || globalScope.TabletopMode?.getActiveStateChoices?.().some(item => item.enabled && item.choice.meleeHit));
    return split ? base.modes : [base.mode];
  }

  function createAttackSteps(attack, check) {
    return [{
      check: { kind: "attack", ...check },
      effect: attack.damage.length ? { kind: "damage" } : { kind: "manual", text: "請依這次攻擊的數值處理傷害。" }
    }];
  }

  // 狂暴傷害只加在力量攻擊。靈巧武器或武藝自動選用較高的敏捷時會漏掉這項加值，由玩家決定。
  function getStrengthAlternative(request, attack) {
    if (!(attack.finesse || attack.strengthOrDexterity) || attack.ability !== "dex" || !globalScope.TabletopMode?.isStateActive?.("barbarian-rage")) return null;
    return getResolutionAttack({ ...request, ability: "str" });
  }

  // 由能力發起的攻擊：strength 只列能用力量的攻擊，melee 只列近戰。變形時只算仍持用的武器，徒手打擊一律可用。
  function getAttackChoices({ strength = false, melee = false } = {}) {
    const equipment = globalScope.TabletopMode?.getShapeForm?.() ? globalScope.TabletopMode.getShapeEquipment() : null;
    const isUnarmed = hand => Boolean(globalScope.isUnarmedHandChoice?.(globalScope.getHandWeaponName?.(hand)));
    const hands = ["main", "off"].filter(hand => !equipment || equipment[hand] === "wear");
    const held = hands.map(hand => ({ kind: isUnarmed(hand) ? "unarmed" : "weapon", hand, name: getWeaponData(hand).label }));
    if (!held.some(source => source.kind === "unarmed")) held.push({ kind: "unarmed" });
    return held.flatMap(({ kind, hand, name }) => {
      const request = { kind, ...(hand && { hand }) };
      const base = getResolutionAttack(request);
      if (!base) return [];
      // 弓弩與投擲的臨時武器只能用敏捷。飛鏢有靈巧，可以用力量。
      const finesse = base.finesse || (base.manual && weaponHasProperty(getEquippedWeapon(hand), "靈巧"));
      if (strength && !finesse && !base.modes.includes("melee")) return [];
      if (melee && !base.modes.includes("melee")) return [];
      const modes = melee ? ["melee"] : getAttackModes(base, request, kind === "weapon" && getHandAmmo(hand));
      return modes.flatMap(attackMode => {
        const target = { ...request, mode: attackMode };
        const current = getResolutionAttack(target);
        const alternative = !strength && current && getStrengthAlternative(target, current);
        const entries = strength ? [["str", getResolutionAttack({ ...target, ability: "str" })]]
          : alternative ? [["str", alternative], ["dex", current]] : [["", current]];
        return entries.filter(([, attack]) => attack).map(([ability, attack]) => ({
          attack, ability: attack.manual ? "" : ability, hideMode: base.modes.length > 1 && modes.length === 1,
          label: [name, attack.label].filter(Boolean).join(" ") + (modes.length > 1 ? attackMode === "ranged" ? "・投擲" : "・近戰" : ""),
          steps: createAttackSteps(attack, { attack: kind, ...(hand && { hand }), mode: attackMode, ability: ability === "str" ? "str" : "current" })
        }));
      });
    });
  }

  function chooseAttackAbility(current, strength, trigger) {
    const summary = attack => `命中 ${attack.attackBonus < 0 ? "" : "+"}${attack.attackBonus}，傷害 ${attack.damage.map(part => part.expression ?? part.fixed).join("＋")}`;
    return globalScope.AppDialog.showContent({
      title: `${current.label}用哪一項屬性？`, trigger, cancelLabel: "取消",
      message: `敏捷：${summary(current)}\n力量：${summary(strength)}（已含狂暴傷害）`,
      actions: [{ value: "current", label: "用敏捷" }, { value: "str", label: "用力量", intent: "primary" }]
    });
  }

  function appendDefinition(list, term, value, rollType = "", label = "", beforeRoll = null, hand = "", details) {
    const item = createElement("div", "tabletop-weapon-field");
    const description = createElement("dd");
    const displayValue = value || "—";
    // 沒有骰子的固定傷害（徒手的「4鈍擊」）：和其他格子一樣的外框，但不是按鈕、不能擲。
    if (rollType === "damage" && value && !getDamageRollExpression(value) && globalScope.DiceRoller?.isEnabled?.()) {
      description.appendChild(createElement("span", "tabletop-inline-roll tabletop-inline-roll--static", displayValue));
    } else if (rollType && !globalScope.DiceRoller?.isEnabled?.()) {
      // 擲骰關閉時只留數值，不放按不動的按鈕。
      description.appendChild(createElement("span", "tabletop-roll-value", displayValue));
    } else if (rollType) {
      const button = createElement("button", "tabletop-inline-roll", displayValue);
      button.type = "button";
      const modifier = rollType === "hit" ? parseModifier(value) : null;
      const damageExpression = getDamageRollExpression(value);
      const canRoll = rollType === "hit"
        ? modifier !== null
        : Boolean(globalScope.DiceRoller?.canRollExpression?.(damageExpression));
      button.disabled = !canRoll;
      button.setAttribute("aria-label", button.disabled ? `${label}${term}；無法擲骰` : `擲${label}${term}`);
      const context = rollType === "hit" && { d20Kind: "attack", d20Target: hand && "attack:" + hand,
        attack: details?.unarmedEffects ? "unarmed" : "weapon", ability: details?.ability,
        weapon: details?.weapon, ranged: Boolean(details?.thrownRange || globalScope.isRangedWeapon?.(details?.weapon)) };
      const getChoice = () => context && globalScope.TabletopSpells?.getAttackAdvantage?.(context);
      if (getChoice()) button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", async () => {
        if (rollType === "hit") {
          // 上一擊留下的優勢不會觸發重繪，按下時再讀。
          const choose = getChoice();
          const roll = choose ? await choose(button) : {};
          if (!roll || !button.isConnected || !globalScope.DiceRoller?.isEnabled?.()) return;
          const result = await globalScope.TabletopResolution.rollD20({
            count: 1,
            sides: 20,
            modifier,
            includeModifier: true,
            label: `${label}${term}`, ...context,
            bonusDie: globalScope.TabletopMode?.getBlessing?.(),
            ...roll, beforeRoll
          }, button);
          if (result) {
            roll.aim?.use();
            roll.followUps?.use();
            globalScope.TabletopRogue?.finishSingleAttack();
          }
          return;
        }
        if (beforeRoll?.(button, damageExpression) === false) return;
        globalScope.DiceRoller?.rollExpression?.(damageExpression, { label: `${label}${term}` });
      });
      description.appendChild(button);
    } else {
      description.textContent = displayValue;
    }
    const rollButton = description.querySelector("button:enabled");
    item.append(createElement("dt", "", rollButton ? "單擲" + term : term), description);
    list.appendChild(item);
    return rollButton;
  }

  // 更換武器視窗：主手／副手下拉複製裝備頁的 #mainHand／#offHand（選項依物品欄、雙手佔用等規則由 index.html 產生），
  // 選擇後寫回原下拉並觸發 change，裝備頁的確認與重算照常執行；之後再從原下拉重新複製選項。
  // 標題列的「契約」「橡棍」「投擲」是裝備頁同名勾選的鏡像：顯示、停用、勾選狀態都照抄裝備頁那一個（由 index.html 的
  // syncWeaponDamageTypeControls 決定），勾了寫回它並觸發 change，互斥與重算由裝備頁處理。
  // 傷害類型下拉照 getHandDamageTypeChoiceKind 判斷，橡棍術那一手用跑團的持續效果（同跑團武器卡），寫進同一個隱藏欄位。
  const WEAPON_SWITCH_TOGGLES = Object.freeze([
    Object.freeze({ key: "pact", text: "契約", wrapper: "data-pact-weapon-hand", suffix: "PactWeapon" }),
    Object.freeze({ key: "shillelagh", text: "橡棍", wrapper: "data-shillelagh-hand", suffix: "Shillelagh" }),
    Object.freeze({ key: "throw", text: "投擲", wrapper: "data-improvised-thrown-hand", suffix: "ImprovisedThrown" })
  ]);

  function openWeaponSwitchDialog(trigger) {
    if (!globalScope.AppDialog) return;
    const hands = [
      { id: "mainHand", key: "main", label: () => "主手" },
      { id: "offHand", key: "off", label: () => document.getElementById("offHandLabel")?.textContent.trim() || "副手" }
    ];
    const content = createElement("div", "tabletop-cast-form tabletop-weapon-switch");
    const pactHint = globalScope.TabletopMode.getClassHintEntries("weaponSwitch")[0];
    const pactNote = pactHint && createElement("p", "tabletop-panel-intro", `${pactHint.label}：${pactHint.detail}`);
    if (pactNote) pactNote.id = "tabletop-weapon-switch-pact-note";
    const fields = hands.map(hand => {
      const field = createElement("div", "tabletop-cast-form__field tabletop-weapon-switch__hand");
      const head = createElement("div", "tabletop-weapon-switch__head");
      const caption = createElement("span", "tabletop-weapon-switch__caption");
      const select = createElement("select", "tabletop-weapon-switch__select");
      select.dataset.stateTransient = "true";
      select.addEventListener("change", () => {
        const source = document.getElementById(hand.id);
        if (!source || source.disabled) return;
        source.value = select.value;
        source.dispatchEvent(new Event("change", { bubbles: true }));
        sync();
      });
      head.appendChild(caption);
      const toggles = WEAPON_SWITCH_TOGGLES.map(config => {
        const sourceId = `${hand.id}${config.suffix}`;
        const row = createElement("label", `tabletop-weapon-switch__toggle tabletop-weapon-switch__${config.key}`);
        const input = createElement("input");
        input.type = "checkbox";
        input.dataset.stateTransient = "true";
        if (pactNote && config.key === "pact") input.setAttribute("aria-describedby", pactNote.id);
        row.append(input, document.createTextNode(config.text));
        input.addEventListener("change", () => {
          const source = document.getElementById(sourceId);
          if (!source || source.disabled) return;
          source.checked = input.checked;
          source.dispatchEvent(new Event("change", { bubbles: true }));
          sync();
        });
        head.appendChild(row);
        return { config, sourceId, row, input };
      });
      const damageSlot = createElement("span", "tabletop-weapon-switch__damage");
      head.appendChild(damageSlot);
      field.append(head, select);
      // 徒手打擊的來源（index.html 的 createUnarmedStrikeSourceSelect，寫回 #unarmedStrikeSource）：這一手是徒手而且有兩種以上時出現。
      const unarmedSelect = globalScope.createUnarmedStrikeSourceSelect?.() || null;
      let unarmed = null;
      if (unarmedSelect) {
        const row = createElement("label", "unarmed-source-picker tabletop-weapon-switch__unarmed");
        row.append(createElement("span", "", "來源"), unarmedSelect);
        row.hidden = true;
        unarmedSelect.addEventListener("change", () => sync());
        field.appendChild(row);
        unarmed = { row, select: unarmedSelect };
      }
      content.appendChild(field);
      return { hand, caption, select, toggles, damageSlot, unarmed };
    });
    if (pactNote) content.appendChild(pactNote);
    const note = createElement("p", "tabletop-panel-intro");
    content.appendChild(note);
    function syncDamageType(field) {
      const { hand, damageSlot } = field;
      const shillelaghHand = globalScope.TabletopMode?.getActiveShillelaghHand?.() ?? null;
      const kind = globalScope.getHandDamageTypeChoiceKind?.(hand.key, { shillelaghHand }) || "";
      damageSlot.hidden = !kind;
      if (field.damageKind === kind) return;
      field.damageKind = kind;
      const select = kind ? globalScope.createWeaponDamageTypeSelect?.(kind) : null;
      if (!select) {
        damageSlot.replaceChildren();
        damageSlot.hidden = true;
        return;
      }
      select.setAttribute("aria-label", `${hand.label()}傷害類型`);
      damageSlot.replaceChildren(createElement("span", "", "傷害"), select);
    }
    function sync() {
      const unarmedParams = globalScope.getUnarmedStrikePickerParams?.({ tabletop: true }) || null;
      fields.forEach(field => {
        const { hand, caption, select, toggles } = field;
        if (field.unarmed) {
          const choice = unarmedParams?.hand === hand.key ? globalScope.syncUnarmedStrikeSourceSelect?.(field.unarmed.select, unarmedParams) : null;
          field.unarmed.row.hidden = !choice?.showPicker;
        }
        const source = document.getElementById(hand.id);
        caption.textContent = hand.label();
        toggles.forEach(({ config, sourceId, row, input }) => {
          const sourceInput = document.getElementById(sourceId);
          const sourceRow = document.querySelector(`[${config.wrapper}="${hand.key}"]`);
          row.hidden = !sourceInput || !sourceRow || sourceRow.hidden;
          input.checked = sourceInput?.checked === true;
          input.disabled = !sourceInput || sourceInput.disabled;
          input.setAttribute("aria-label", sourceInput?.getAttribute("aria-label") || `${hand.label()}${config.text}`);
        });
        syncDamageType(field);
        const options = Array.from(source?.options || []);
        // 內容沒變時不重建，避免打斷正在操作的下拉。
        const signature = JSON.stringify([source?.disabled, source?.selectedIndex, options.map(option => [option.value, option.textContent, option.disabled])]);
        if (field.signature === signature) return;
        field.signature = signature;
        select.replaceChildren(...options.map(option => {
          const copy = createElement("option", "", option.textContent);
          copy.value = option.value;
          copy.disabled = option.disabled;
          return copy;
        }));
        select.selectedIndex = source ? source.selectedIndex : -1;
        select.disabled = !source || source.disabled;
      });
      if (pactNote) pactNote.hidden = !fields.some(field => field.toggles.some(({ config, row }) => config.key === "pact" && !row.hidden));
      note.textContent = globalScope.isWeaponAttackAutomationEnabled?.() === false
        ? "武器攻擊自動化已關閉，更換裝備不會更新攻擊欄位。"
        : "更換後立即套用，與裝備頁的主手、副手相同。若選單不符需求，可關閉武器攻擊自動化自行填寫。";
    }
    sync();
    // 疊在上面的確認視窗（例如雙手武器卸下盾牌）關閉後焦點回到下拉，這時重新複製結果。
    content.addEventListener("focusin", sync);
    globalScope.AppDialog.showContent({
      title: "更換武器",
      content,
      trigger,
      allowNested: true,
      initialFocus: "content",
      actions: [{ label: "完成", intent: "primary", value: "done" }],
      // 武器卡片會重繪，焦點改回新的第一張卡片名稱。
      onClose: () => globalScope.setTimeout(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        elements.weaponSummary?.querySelector("[data-weapon-switch]")?.focus();
      }, 0)
    });
  }

  function appendWeaponNameField(list, weapon) {
    const item = createElement("div", "tabletop-weapon-field");
    const description = createElement("dd");
    const button = createElement("button", "tabletop-inline-roll", weapon.name || "未裝備");
    button.type = "button";
    button.dataset.weaponSwitch = weapon.hand;
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-label", `${weapon.label}${weapon.name ? ` ${weapon.name}` : "未裝備"}，更換武器`);
    button.addEventListener("click", () => openWeaponSwitchDialog(button));
    description.appendChild(button);
    item.append(createElement("dt", "", "換武器"), description);
    list.appendChild(item);
  }

  // 戰術大師只替換這一次攻擊的精通。武器卡與用反應進行的攻擊共用。
  function createMasteryReplacement(masteries = []) {
    const options = globalScope.getWeaponMasteryReplacements?.(masteries) || [];
    if (!options.length) return null;
    const element = createElement("label", "tabletop-resolution-target", "這次攻擊的武器精通");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    select.add(new Option(masteries.join("、") + "（原本的）", ""));
    for (const name of options) select.add(new Option("改用" + name, name));
    element.append(select);
    return { element, read: () => select.value, reset: () => { select.value = ""; } };
  }

  function appendWeaponResolutionControls(footer, weapon, ammoCost) {
    const equipped = getEquippedWeapon(weapon.hand);
    const kind = globalScope.isUnarmedHandChoice?.(globalScope.getEquipmentRuleName?.(equipped)) ? "unarmed" : "weapon";
    const base = getResolutionAttack({ kind, hand: weapon.hand });
    if (!base) return;
    const modes = getAttackModes(base, { kind, hand: weapon.hand }, weapon.ammo);
    const split = modes.length > 1;
    const replacement = weapon.masteryChosen ? createMasteryReplacement(weapon.masteries) : null;
    if (replacement) footer.append(replacement.element);
    const controls = createElement("div", "tabletop-weapon-controls");
    for (const mode of modes) {
      const text = split ? (mode === "ranged" ? "投擲" : "近戰") : "攻擊";
      const attackLabel = split ? text + "攻擊" : text;
      const button = createElement("button", "tabletop-compact-button tabletop-action-resource-use", text + "結算");
      button.type = "button";
      button.dataset.weaponResolution = weapon.hand;
      button.setAttribute("aria-label", `${weapon.label}${weapon.name || ""}${text}結算`);
      if (ammoCost && mode !== "melee") {
        ammoCost.textContent += (ammoCost.textContent ? "或" : "") + button.textContent;
        button.setAttribute("aria-describedby", ammoCost.id);
      }
      button.addEventListener("click", async () => {
        const mastery = replacement?.read();
        replacement?.reset();
        const request = { kind, hand: weapon.hand, mode };
        const current = getResolutionAttack(request);
        const strength = current && getStrengthAlternative(request, current);
        let ability = "current";
        if (strength) {
          const sameActor = globalScope.TabletopMode.captureCombatCheck();
          ability = await chooseAttackAbility(current, strength, button);
          if (!ability || !sameActor()) return;
        }
        void requestActionResolutionUse({
          key: `weapon:${weapon.hand}`,
          label: `${weapon.label}${weapon.name || ""}・${attackLabel}`,
          mastery,
          hideAttackMode: base.modes.length > 1 && !split,
          resolution: createAttackSteps(base, { attack: kind, hand: weapon.hand, mode, ability })
        }, button);
      });
      controls.append(button);
    }
    footer.append(controls);
  }

  function createWeaponSummary(weapon) {
    const section = createElement("section", "weapon-attack-card tabletop-weapon-attack-card");
    section.setAttribute("aria-label", `${weapon.label}武器攻擊`);

    const list = createElement("dl", "weapon-attack-fields tabletop-weapon-fields");
    appendWeaponNameField(list, weapon);
    const label = `${weapon.label}${weapon.name ? ` ${weapon.name}` : ""}`;
    const hitRoll = appendDefinition(list, "命中", weapon.hit, "hit", label,
      () => spendAttackAmmo({ kind: "attack", attack: "weapon", hand: weapon.hand }), weapon.hand, weapon.attackDetails);
    const manualUnarmed = !weapon.attackDetails && globalScope.isUnarmedHandChoice?.(globalScope.getHandWeaponName?.(weapon.hand));
    const strike = manualUnarmed ? globalScope.getUnarmedStrikeEffects?.() : weapon.attackDetails?.unarmedEffects;
    appendDefinition(list, "傷害", weapon.damage, "damage", label, strike?.types.length ? (button, expression) => {
      void globalScope.TabletopResolution.rollUnarmedDamage(weapon.hand, expression, label, button);
      return false;
    } : null);
    section.appendChild(list);

    const footer = createElement("div", "tabletop-weapon-footer");
    const details = createElement("div", "tabletop-weapon-details");
    if (weapon.note) details.append(createElement("span", "tabletop-weapon-note-text", globalScope.formatAttackNote(weapon.note, "card")));
    if (weapon.attackDetails?.sacredWeapon) details.append(createElement("span", "tabletop-weapon-note-text",
      weapon.attackDetails.sacredWeapon + "・已計入命中，可在結算時改為光耀傷害"));
    if (weapon.mastery && weapon.masteryRule) {
      const masteryLabel = weapon.masteryChosen ? "精通：" : "未選精通：";
      (weapon.masteries || [weapon.masteryRule]).forEach(name => {
        const masteryButton = createElement("button", "tabletop-source-tag tabletop-weapon-mastery", masteryLabel + name);
        masteryButton.type = "button";
        masteryButton.dataset.weaponRuleKind = "mastery";
        masteryButton.dataset.weaponRule = name;
        masteryButton.setAttribute("aria-label", `${masteryLabel}${name}，點擊查看說明`);
        details.append(masteryButton);
      });
      if (weapon.masteryOptions?.length && weapon.masteryChosen) {
        const options = createElement("span", "tabletop-weapon-mastery-options");
        options.appendChild(createElement("span", "tabletop-weapon-mastery-options-label", "可換成"));
        weapon.masteryOptions.forEach(name => {
          const button = createElement("button", "tabletop-source-tag tabletop-weapon-mastery", name);
          button.type = "button";
          button.dataset.weaponRuleKind = "mastery";
          button.dataset.weaponRule = name;
          button.setAttribute("aria-label", `可換成精通：${name}，點擊查看說明`);
          options.appendChild(button);
        });
        details.append(options);
      }
    }
    if (weapon.unarmedSource) details.append(createElement("span", "tabletop-weapon-unarmed-source", `徒手攻擊：${weapon.unarmedSource}`));
    if (strike) details.append(createElement("span", "tabletop-weapon-note-text", strike.summary));
    let ammoCost;
    if (weapon.ammo) {
      const { label, quantity, type } = weapon.ammo;
      details.append(createElement("span", "tabletop-weapon-ammo", label ? `${label} 剩 ${quantity}` : `需要${type}`));
      ammoCost = createElement("span", "tabletop-weapon-cost", hitRoll ? "單擲命中" : "");
      ammoCost.id = "tabletop-weapon-cost-" + weapon.hand;
      hitRoll?.setAttribute("aria-describedby", ammoCost.id);
    }
    if (details.childElementCount) footer.append(details);
    appendWeaponResolutionControls(footer, weapon, ammoCost);
    if (ammoCost?.textContent) {
      ammoCost.append("扣 1 枚");
      details.append(ammoCost);
    }
    if (weapon.magicNotes.length) footer.append(createElement("span", "tabletop-weapon-magic-note", weapon.magicNotes.join("")));
    if (footer.childElementCount) section.append(footer);
    const turnNote = globalScope.buildTurnWeaponNote?.(weapon.hand, weapon.masteries, weapon.attackDetails,
      { tabletop: true, replacements: weapon.masteryOptions });
    if (turnNote) section.append(turnNote);
    const transfer = weapon.held ? globalScope.InventoryUI?.buildBonusTransferControl?.(weapon.held) : null;
    if (transfer) section.appendChild(transfer);
    return section;
  }

  // 額外攻擊的次數。契約武器的次數較多時另外寫出，其他武器仍照一般次數。
  function createAttackCountNote() {
    const { regular, pact } = globalScope.TabletopMode.getAttackCounts();
    const count = Math.max(regular, pact);
    if (count < 2) return null;
    const hands = getUsableHands();
    const loading = hands.map(getEquippedWeapon).filter(weapon => weapon && weaponHasProperty(weapon, "裝填"))
      .map(weapon => globalScope.formatEquipmentName(weapon.名稱));
    const instructions = globalScope.DiceRoller?.isEnabled?.() ? "每次按一次結算。"
      : hands.some(hand => getHandAmmo(hand)?.label) ? "只報數值就不用按結算。要扣彈藥或加額外效果時再按。"
      : "只報數值就不用按結算。要加額外效果時再按。";
    const note = createElement("p", "tabletop-weapon-attack-count");
    note.append(createElement("strong", "", regular < 2 ? `攻擊動作可攻擊 ${pact} 次，只限契約武器。`
      : `攻擊動作可攻擊 ${regular} 次。` + (pact > regular ? `都用契約武器時可攻擊 ${pact} 次。` : "")), instructions,
      loading.length ? `${[...new Set(loading)].join("、")}要裝填，每個動作只能射 1 次，有能力忽略裝填時除外。` : "");
    return note;
  }

  function renderWeapons() {
    if (!elements.weaponSummary) return;
    renderWeaponCards();
    const temporaryAttack = globalScope.Soulknife?.weaponArea();
    if (temporaryAttack) elements.weaponSummary.append(temporaryAttack);
    const replacement = globalScope.TabletopRanger?.getAttackReplacement?.();
    if (replacement) elements.weaponSummary.prepend(replacement);
    const note = createAttackCountNote();
    if (note) elements.weaponSummary.prepend(note);
  }

  function renderWeaponCards() {
    if (globalScope.TabletopDruid?.renderBeastWeapons?.(elements.weaponSummary, getWeaponData, createWeaponSummary)) return;
    const weapons = [getWeaponData("main")];
    if (canShowSecondaryWeapon()) weapons.push(getWeaponData("off"));
    if (!weapons.some(hasWeaponData)) {
      const empty = createElement("div", "tabletop-empty-state");
      empty.textContent = "尚未裝備武器";
      const choose = createElement("button", "tabletop-compact-button", "選擇武器");
      choose.type = "button";
      choose.dataset.weaponSwitch = "none";
      choose.setAttribute("aria-haspopup", "dialog");
      choose.addEventListener("click", () => openWeaponSwitchDialog(choose));
      elements.weaponSummary.replaceChildren(empty, choose);
      return;
    }
    // 步進器按完會重繪，焦點留在同一顆按鈕。
    const focusedLabel = document.activeElement?.closest?.("[data-bonus-transfer]") ? document.activeElement.getAttribute("aria-label") : null;
    elements.weaponSummary.replaceChildren(...weapons.filter(hasWeaponData).map(createWeaponSummary));
    if (focusedLabel) [...elements.weaponSummary.querySelectorAll("[data-bonus-transfer] [aria-label]")].find(item => item.getAttribute("aria-label") === focusedLabel)?.focus();
  }

  // 由跑團攻擊列判斷目前的傷害類型與已計入的效果，包含魔法武器、額外傷害與變更傷害類型。
  function currentWeaponHints(hints, hands) {
    if (!hints.some(hint => hint.weaponCondition)) return hints;
    const automated = globalScope.isWeaponAttackAutomationEnabled();
    const details = automated ? projectHandAttacks().filter(row => hands.includes(row.key) && row.details).map(row => row.details) : [];
    let lightExtraShown = false;
    return hints.flatMap(hint => {
      const condition = hint.weaponCondition;
      if (!condition) return [hint];
      // 手填數字可能與裝備欄不同，不能據此斷定武器條件或自動加入數值。
      if (!automated) return [condition === "damageBonus" ? { ...hint, detail: hint.detail + "請自行計入傷害。" } : hint];
      if (condition === "damageBonus") {
        const applied = details.flatMap(item => item.featDamage || []).filter(feat => feat.id === hint.featId);
        if (!applied.length) {
          const rule = globalScope.getFeatRules(hint.featId)?.weaponDamage;
          if (rule?.when === "lightExtra" && !rule.weapons && !globalScope.isOffHandAlternateMain()
            && details.some(row => weaponHasProperty(row.weapon, "輕型"))) {
            return [{ ...hint, detail: hint.detail + "目前未搭配兩把輕型武器。" }];
          }
          return [];
        }
        if (applied[0].ability) {
          if (lightExtraShown) return [];
          lightExtraShown = true;
        }
        const note = applied.every(feat => feat.thrownOnly) ? "已計入投擲攻擊，近戰傷害不含此加值。"
          : applied[0].ability ? "副手傷害已計入一次調整值。" : "已計入傷害。";
        return [{ ...hint, detail: hint.detail + note }];
      }
      const matches = details.some(({ weapon, damageType, extraDamage }) => {
        if (condition === "listedWeapon") return globalScope.getFeatRules(hint.featId)?.weaponDamage?.weapons?.includes(globalScope.getEquipmentRuleName(weapon));
        if (condition === "heavy") return weaponHasProperty(weapon, "重型");
        if (condition === "ranged") return globalScope.isRangedWeapon(weapon);
        if (condition === "rangedAttack") return globalScope.isRangedWeapon(weapon) || weaponHasProperty(weapon, "投擲");
        const label = globalScope.getDamageTypeLabel(condition);
        return damageType === label || extraDamage.some(damage => damage.typeLabel === label);
      });
      return matches ? [hint] : [];
    });
  }

  // 變形時只算仍穿戴著的那一手。
  function getUsableHands() {
    const form = globalScope.TabletopMode?.getShapeForm?.();
    const equipment = globalScope.TabletopMode?.getDruidContext?.().druid.equipment;
    return ["main", "off"].filter(hand => !form || equipment?.[hand] === "wear");
  }

  function getWeaponRuleEntries() {
    const form = globalScope.TabletopMode?.getShapeForm?.();
    const hands = getUsableHands();
    const hints = currentWeaponHints(globalScope.TabletopMode.getWeaponHintEntries(), hands);
    // 這兩個專長有裝備或變形條件。完整內容包提供提示時沿用顯示條件，只列該版本的說明。
    const conditional = new Set(["兇蠻打手", "巨武器戰鬥"]);
    const entries = hints.filter(entry => !conditional.has(entry.featId));
    function addFeatHint(id, detail) {
      const authored = hints.filter(entry => entry.featId === id);
      if (authored.length) entries.push(...authored);
      else entries.push({ label: id, detail });
    }
    // 荒野形態中暫時不顯示兇蠻打手（使用者決定，只影響顯示，不論是否持用武器）。
    if (hasSelectedFeat("兇蠻打手") && !form) {
      addFeatHint("兇蠻打手", "每回合 1 次，武器命中時傷害骰擲 2 次，取其一。");
    }
    if (hasSelectedFeat("巨武器戰鬥") && hands.some(hand => {
      const weapon = getEquippedWeapon(hand);
      return weapon && !globalScope.isRangedWeapon(weapon)
        && (weaponHasProperty(weapon, "雙手") || globalScope.getHandVersatileDie(weapon, hand));
    })) {
      addFeatHint("巨武器戰鬥", "雙手持用具有「雙手」或「兩用」屬性的近戰武器攻擊時，傷害骰擲出的 1 或 2 都可視為 3。");
    }
    return entries;
  }

  function renderWeaponRules() {
    const entries = getWeaponRuleEntries().concat(globalScope.TabletopMode.getConditionRuleEntries("actions"));
    renderTabletopRuleHints(elements.weaponRuleSection, elements.weaponRuleSummary, entries,
      "攻擊提示", globalScope.TabletopMode.createRuleSummaryItem);
  }

  function toggleFavorite(key, removeOnly) {
    const keys = getActionPreferences().favorites || [];
    const next = removeOnly || keys.includes(key) ? keys.filter(item => item !== key) : [...keys, key];
    if (globalScope.TabletopMode.setTabletopFavorites(next)) return next;
    globalScope.AppDialog?.notify("無法儲存常用清單。", { tone: "error" });
    return null;
  }

  // 只負責選擇入口。視窗內容、提交和取消仍由各自的操作管理。
  function getFeatureDialogAction(option) {
    const { alchemyFeatureId, chargeConversionFeatureId, spellStorageFeatureId, armorModeFeatureId } = option;
    if (alchemyFeatureId) return { label: "指定調製", run: trigger => openAlchemyDialog(alchemyFeatureId, trigger) };
    if (chargeConversionFeatureId) return { label: "補充成品充能", run: trigger => openChargeConversionDialog(chargeConversionFeatureId, trigger) };
    if (spellStorageFeatureId) return { label: "將法術存入物品", run: trigger => openSpellStorageDialog(spellStorageFeatureId, trigger) };
    if (armorModeFeatureId) return { label: "設定護甲模式", run: trigger => openArmorModeDialog(armorModeFeatureId, trigger) };
    const { classEntityOperation: operation, classEntityFeatureId: id, classEntityKind: kind, classEntityButtonLabel: label } = option;
    if (!operation) return null;
    if (operation === "roster") return { label, run: trigger => openClassEntityRoster(kind, trigger) };
    return { label, run: trigger => operation === "deploy" ? openClassEntityDeployment(id, trigger) : openClassEntityCommand(id, trigger) };
  }

  function appendRogueControls(description, id) {
    const mode = globalScope.TabletopMode;
    if (id === "rogue-uncanny-dodge") {
      description.append(createTabletopActionArea(mode.getHalfDamageAction(
        globalScope.getClassFeatureRules("rogue", getClassEntry("rogue")?.subclassId).find(feature => feature.id === id))));
      return;
    }
    if (id === "rogue-second-story-work") {
      const { abilityScores } = globalScope.ActionPanel.getClassValueContext("rogue");
      const distances = ["str", "dex"].flatMap(ability => {
        const value = Number(abilityScores[ability]);
        if (!Number.isInteger(value) || value < 1) return [];
        const high = Math.max(0, 3 + Math.floor((value - 10) / 2));
        return [`${globalScope.CharacterAbilityLabels[ability]}跳遠 ${value}／${Math.floor(value / 2)} 呎，跳高 ${high}／${Math.floor(high / 2)} 呎`];
      });
      if (distances.length) {
        description.append(createElement("p", "", "助跑至少 10 呎／立定。每跳 1 呎花費 1 呎移動力。"));
        distances.forEach(line => description.append(createElement("p", "", line)));
      }
    }
  }

  function createActionDescription(option, mode) {
    const description = createElement("div", "tabletop-action-description");
    description.setAttribute("role", "status");
    description.setAttribute("aria-live", "polite");

    const heading = createElement("div", "tabletop-action-description__heading");
    const title = createElement("div", "tabletop-action-heading-text");
    title.appendChild(createElement("strong", "", option.label));
    const source = option.source || (option.isBasic && option.buttonTag);
    if (option.isBasic && option.buttonTag) description.classList.add("tabletop-action-description--rule");
    if (source) title.appendChild(createElement("span", "tabletop-source-tag", source));
    const key = option.preferenceKey;
    const included = getActionPreferences().favorites?.includes(key);
    const favorite = createElement("button", "tabletop-compact-button tabletop-action-favorite");
    favorite.type = "button";
    favorite.title = included ? "從常用移除" : "加入常用";
    favorite.setAttribute("aria-pressed", String(Boolean(included)));
    favorite.setAttribute("aria-label", favorite.title + "「" + option.label + "」");
    const star = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    star.setAttribute("viewBox", "0 0 24 24");
    star.setAttribute("aria-hidden", "true");
    const outline = document.createElementNS(star.namespaceURI, "path");
    outline.setAttribute("d", "M12 2.5 15 8.7 21.9 9.7 16.9 14.5 18.1 21.4 12 18.1 5.9 21.4 7.1 14.5 2.1 9.7 9 8.7Z");
    star.append(outline);
    favorite.append(star);
    favorite.addEventListener("click", () => {
      if (!toggleFavorite(key, mode === "favorites")) return;
      // 常用頁刪除後這一列會消失，最後一筆則回到動作頁。
      if (mode === "favorites") {
        elements.tabs.find(tab => tab.getAttribute("aria-selected") === "true")?.focus();
      }
    });
    heading.append(title, favorite);
    const copy = createElement("div", "tabletop-action-description__copy");
    description.append(heading, copy);
    if (option.key === "drink-potion") {
      const description = String(option.description || "");
      const match = description.match(/\d+\s*d\s*(?:100|20|12|10|8|6|4)(?:\s*[+-]\s*\d+)?/i);
      if (match && Number.isInteger(match.index)) {
        copy.appendChild(document.createTextNode(description.slice(0, match.index)));
        const rollButton = createElement("button", "tabletop-dice-expression", match[0]);
        rollButton.type = "button";
        rollButton.disabled = !globalScope.DiceRoller?.isEnabled?.();
        rollButton.setAttribute(
          "aria-label",
          rollButton.disabled ? `${match[0]}；請先開啟擲骰系統` : `擲喝藥水恢復量 ${match[0]}`
        );
        rollButton.addEventListener("click", () => {
          globalScope.DiceRoller?.rollExpression?.(match[0], { label: "喝藥水恢復生命值" });
        });
        copy.append(
          rollButton,
          document.createTextNode(description.slice(match.index + match[0].length))
        );
      } else {
        copy.textContent = description;
      }
    } else if (option.customActionId) {
      // 自訂按鈕：說明的 {感知} 等名稱先填上目前的數字（數值填空，user-content.js），再把骰式變成可點的按鈕。
      const content = globalScope.UserContent;
      const text = content ? content.substituteUserText(option.description, content.getUserTextValues()) : option.description;
      globalScope.TabletopMode.appendCustomDiceText(copy, text, option.label);
    } else if (option.userContent && globalScope.UserContent) {
      // 角色卡上的自訂專長：數值填空（目前數值）、說明的骰式可點、有骰式時加「擲骰」按鈕（user-content.js）。
      globalScope.UserContent.renderUserActionDescription(copy, option, description);
    } else if (option.druidOperation === "shape" && globalScope.TabletopDruid) {
      globalScope.TabletopDruid.renderShapeDescription(copy, option.description);
    } else if (option.beastActionId && globalScope.TabletopDruid?.renderBeastDescription) {
      // 野獸動作：說明句子裡的骰子可以按（5e）。
      globalScope.TabletopDruid.renderBeastDescription(copy, option);
    } else if (globalScope.RuleReferences) {
      globalScope.RuleReferences.appendText(copy, option.description);
    } else {
      copy.textContent = option.description;
    }
    if (option.formulas) {
      const formulas = createElement("dl", "tabletop-action-formulas");
      for (const [label, formula] of Object.entries(option.formulas)) {
        formulas.append(createElement("dt", "", label), createElement("dd", "", formula));
      }
      copy.appendChild(formulas);
    }
    if (option.reminders) {
      const reminders = createElement("ul", "tabletop-action-reminders");
      for (const text of option.reminders) reminders.appendChild(createElement("li", "", text));
      copy.appendChild(reminders);
    }
    if (["rogue-uncanny-dodge", "rogue-second-story-work"].includes(option.featureId)) {
      appendRogueControls(description, option.featureId);
    }
    if (option.featHealing) {
      const { status, disabled } = globalScope.TabletopResources.getFeatHealingStatus(option);
      description.append(createTabletopActionArea({
        // 醫療包是使用物件動作，妙手的快手可以改用附贈動作。
        status: [option.featHealing.kind === "kit" && globalScope.TabletopMode.hasCurrentClassFeature("rogue-fast-hands") && "快手：可用附贈動作", status],
        primary: {
          label: option.featHealing.kind === "kit" ? "使用醫療包" : "恢復 HP",
          disabled, run: trigger => globalScope.TabletopResources.requestFeatHealing(option, trigger)
        }
      }));
      return description;
    }
    if (option.craftingFeatureId) {
      appendCraftingAction(description, option.craftingFeatureId);
      return description;
    }
    const featureAction = getFeatureDialogAction(option);
    if (featureAction) {
      description.append(createTabletopActionArea({ primary: featureAction }));
      return description;
    }
    // 自訂內容的說明寫的 {生物名稱}（5c）：可點開資料卡。
    globalScope.BestiaryViewer?.linkCreatureNames?.(copy, null, { tabletop: true });
    // 異獸之友的「指揮夥伴」（5b）：說明下面接夥伴名稱與資料卡（只查看，不追蹤 HP；feat-ui.js）。
    if (option.key === "dynamic-bonus-feat-beast-friend" && typeof globalScope.createBeastCompanionTabletopCard === "function") {
      description.appendChild(globalScope.createBeastCompanionTabletopCard());
    }
    // 刃之魔契、武藝（氣貫拳腳）：傷害類型下拉與角色卡的選擇是同一個欄位。
    const damageTypeChoice = globalScope.getFeatureWeaponDamageTypeChoice?.(option.featureId);
    if (damageTypeChoice) {
      description.appendChild(globalScope.createWeaponDamageTypePicker(damageTypeChoice, "weapon-damage-type-picker tabletop-weapon-damage-type"));
    }
    if (option.druidOperation || option.beastActionId || option.transformationId) {
      globalScope.TabletopDruid?.appendActionControl?.(description, option);
      return description;
    }
    if (option.magicItemAction) {
      appendMagicItemActionControl(description, option);
      return description;
    }
    if (option.escapeCost) {
      const mode = globalScope.TabletopMode;
      const keys = ["grappled", "restrained"];
      const available = () => keys.filter(key => mode.getRemovableConditions([key]).length);
      const cost = option.escapeCost + " 呎移動力";
      const run = async trigger => {
        const current = mode.captureStateCheck(option.while);
        const key = await globalScope.AppDialog.showContent({
          title: option.label, trigger, message: "花費 " + cost + "。束縛須為非魔法造成。",
          actions: available().map(value => ({ label: "解除" + mode.getConditionNames([value])[0], value })),
          cancelLabel: "取消"
        });
        if (key && current() && available().includes(key) && mode.endOwnConditions([key]).length) {
          globalScope.AppDialog.notify("已解除" + mode.getConditionNames([key])[0] + "。請扣除 " + cost + "。");
        }
      };
      description.append(createTabletopActionArea({
        primary: { label: "掙脫", disabled: !available().length, run },
        status: available().length ? "花費 " + cost : "目前沒有擒抱或束縛可解除"
      }));
      return description;
    }
    const rogueAction = globalScope.TabletopRogue?.getAction(option);
    if (rogueAction) {
      description.append(createTabletopActionArea(rogueAction));
      return description;
    }
    if (option.stateId && globalScope.TabletopStates?.appendActionControl(description, option.stateId)) return description;
    if (option.while && option.featureId) globalScope.TabletopStates?.appendBenefitControl(description, option.while, option.featureId);
    if (option.featureId) appendFontOfMagicControl(description, option);
    const attackAction = globalScope.TabletopSurge?.getAction(option) || globalScope.TabletopWarlock?.patron?.getAction(option)
      || globalScope.TabletopWarlock?.getOnHitAction(option) || globalScope.TabletopBarbarian?.getAttackAction(option)
      || globalScope.TabletopBard?.getReactionAction(option) || globalScope.TabletopMonk?.getAction(option)
      || globalScope.TabletopPaladin?.getAction(option) || globalScope.TabletopRanger?.getAction(option)
      || globalScope.TabletopWizard?.getAction?.(option);
    if (attackAction) {
      description.append(createTabletopActionArea(attackAction));
      return description;
    }
    if (option.spellSlotMinLevel) {
      appendActionSpellSlotControl(description, option);
      return description;
    }
    const resource = getActionResourceState(option);
    // 角色未取得所需資源時保留說明，不開放結算。
    if (!resource && (option.userFeature || option.classEffect) && option.resourceKey) {
      description.append(createTabletopActionArea({
        primary: { label: option.presentation?.useLabel || "使用能力", disabled: true },
        status: `還沒有${option.resourceLabel || "這項資源"}`
      }));
      return description;
    }
    if (option.resourceMaxCost && resource) {
      appendSpendPicker(description, option, resource);
      return description;
    }
    const materialized = actionFormulaSteps(option);
    if (!materialized.ok) {
      description.append(createTabletopActionArea({ primary: { label: "結算", disabled: true }, status: materialized.error }));
      return description;
    }
    const resolution = getActionResolution(option);
    if (!resource && (resolution?.length || option.classEffect) && !option.resourceKey) {
      const display = option.presentation;
      const fixedTempHp = resolution?.[0]?.effect?.kind === "temporary-hp" && Number.isInteger(resolution[0].effect.fixed);
      const button = createElement("button", "", display?.useLabel || (fixedTempHp ? "給予臨時 HP"
        : isMonkBonusStrike(option) ? "附贈攻擊結算" : option.featureId === "monk-martial-arts" ? "攻擊結算" : "結算"));
      button.type = "button";
      button.dataset.actionResolution = option.key;
      const blocked = option.classEffect && (isResourceActionBlockedByIncapacitation(option) ? "失能時無法使用動作" : option.resolutionUnavailable);
      if (option.classEffect) button.disabled = Boolean(blocked) || !resolution?.length;
      button.addEventListener("click", () => void requestActionResolutionUse(option, button));
      const status = [display?.costNote, isMonkBonusStrike(option) && "使用附贈動作，徒手打 1 次", blocked].filter(Boolean).join(" · ");
      if (status) button.setAttribute("aria-label", `${button.textContent}，${status}`);
      description.append(createTabletopActionArea({ primary: button, status }));
    }
    if (resource) {
      const rage = resource.restoresRage;
      const status = createElement(
        "span", "",
        rage ? resource.unavailable || `狂暴剩 ${rage.remaining}/${rage.maximum} 次 · 持久狂暴可用 ${resource.remaining} 次`
          : option.presentation?.shared ? `消耗 ${formatResourceCost(resource)} · ${formatSharedBalance(resource)}`
          : `消耗 ${formatResourceCost(resource)} · 剩餘 ${resource.remaining}/${resource.maximum}`
      );
      if (resource.extra) {
        const extra = resource.extra;
        status.append(document.createElement("br"), ` 另耗 ${formatResourceCost(extra)} · 剩餘 ${extra.remaining}/${extra.maximum}`);
      }
      if (option.healingDie) status.textContent = `剩餘 ${resource.remaining}/${resource.maximum} 顆 d${option.healingDie}`;
      if (option.layOnHands) status.textContent = `附贈動作 · 聖療剩餘 ${resource.remaining}/${resource.maximum} 點`;
      const isInspiration = isGivingInspiration(option);
      const intervention = option.featureId === "cleric-divine-intervention";
      const useLabel = option.healingDie ? "選骰治療" : rage ? "恢復狂暴次數" : option.pactSlotLimit ? "恢復契約法術位" : intervention ? "選擇牧師法術"
        : option.areaRestoration ? "分配治療" : option.cancelRollMode ? "抵銷優劣勢" : option.layOnHands ? "使用聖療" : option.preserveLife ? "分配治療" : option.divineSpark ? "使用神聖火花"
        : option.featureId === "cleric-turn-undead" ? "驅散不死生物"
        : option.presentation?.useLabel || (isInspiration ? "給予激勵" : option.featureId === "fighter-second-wind" ? "使用回氣"
          : option.featureId === "fighter-action-surge" ? "使用動作如潮" : option.featureId === "fighter-tactical-mind" ? "使用戰術思維" : "使用能力");
      const useButton = createElement("button", "", useLabel);
      const unavailable = resource.unavailable || option.resolutionUnavailable
        || (option.endConditions && !globalScope.TabletopMode.getRemovableConditions(option.endConditions).length && "目前沒有可解除的狀態");
      const incapacitated = isResourceActionBlockedByIncapacitation(option);
      useButton.disabled = resource.remaining < resource.cost || Boolean(unavailable || incapacitated);
      const secondary = getRecoveryActions(option, resource, isInspiration);
      const usesInspiration = resource.key === "bard-inspiration" && !resource.extra;
      const spendText = `${option.spendOnSuccess ? "成功才消耗" : "消耗"} ${formatResourceCost(resource)}`;
      if (usesInspiration) {
        status.textContent = resource.remaining >= resource.cost ? `${spendText} · 剩 ${resource.remaining}／${resource.maximum} 次`
          : "激勵已用完" + (secondary.some(item => item.converts) ? " · 可先用法術位換" : "");
      } else if (option.spendOnSuccess) status.textContent = `${spendText} · 剩餘 ${resource.remaining}/${resource.maximum}`;
      if (resource.remaining < resource.cost && !rage && !usesInspiration) status.append(resource.remaining ? " · 餘量不足" : " · 已耗盡");
      if (incapacitated) status.append(option.checkBonusOnly ? " · 目前無法加骰" : " · 失能時無法使用動作");
      if (unavailable && !rage) status.append(` · ${unavailable}`);
      useButton.setAttribute(
        "aria-label",
        rage ? `${useLabel}，${status.textContent}` : resource.remaining < resource.cost
          ? `${option.label}；${resource.label}${resource.remaining < 1 ? "已耗盡" : "不夠"}`
          : `使用${option.label}；將消耗 ${formatResourceCost(resource)}，剩餘 ${resource.remaining}/${resource.maximum}`
      );
      if (option.healingDie) useButton.setAttribute("aria-label", option.label + "，選骰治療，" + status.textContent);
      if (option.classEffect || option.requiresCapacity) useButton.setAttribute("aria-label", (option.presentation?.useLabel || "使用" + option.label) + "，" + status.textContent);
      if (intervention || option.pactSlotLimit || option.divineSpark || option.preserveLife || option.layOnHands || option.featureId === "cleric-turn-undead") {
        useButton.setAttribute("aria-label", useLabel + "，" + status.textContent);
      }
      if (intervention) {
        const secondary = option.wish ? [{
          status: "共用神聖干預，須等 2d4 次長休",
          button: { label: "施放祈願術", disabled: useButton.disabled, run: trigger => requestActionResourceUse(option, trigger) }
        }] : [];
        useButton.addEventListener("click", () => globalScope.TabletopSpells.chooseFeatureSpell(option.featureId, useButton));
        description.append(createTabletopActionArea({ primary: useButton, status, secondary }));
        return description;
      }
      useButton.addEventListener("click", () => option.healingDie
        ? requestPoolAction(option, useButton) : requestActionResourceUse(option, useButton));
      if (isInspiration) useButton.setAttribute("aria-label", "給予激勵（吟遊詩人激勵）");
      description.append(createTabletopActionArea({
        primary: useButton, status, secondary
      }));
    }
    return description;
  }

  const isGivingInspiration = option => option.resourceKey === "bard-inspiration" && option.key === "dynamic-bonus-class-r7asqs";

  // 自創按鈕的當次點數只存在這個選擇器，以及由它開啟的確認與結算。
  function spendLimit(action) {
    const cap = action.resourceMaxCost;
    if (Number.isInteger(cap)) return { value: cap };
    const result = globalScope.UserContent.evaluateFormula(cap.formula, action.formulaOwner);
    if (result.ok && result.kind === "number" && result.value >= 1 && result.value <= 99) return result;
    return { value: 0, error: result.error || "單次消耗上限須為 1～99 點。" };
  }

  // 手擲仍可消耗。新公式缺少必要數值時，不能沿用舊版附帶擲骰的扣費行為。
  function actionDiceError(option, preview) {
    if (!option.dice || preview?.ok || !globalScope.UserContent?.isFormulaDice?.(option.dice, Boolean(option.resourceMaxCost))) return "";
    const owner = option.formulaOwner || option.userFeature || option.userClassOption || option.userLibraryOption || option.key;
    const result = globalScope.UserContent.evaluateFormula(option.dice, owner, option.formulaValues);
    return result.ok && result.kind === "dice" ? "" : result.error || "骰式無法計算，未消耗資源。";
  }

  function appendSpendPicker(description, option, pool) {
    const opened = currentMode;
    const limit = spendLimit(option);
    const field = createElement("label", "tabletop-resolution-target", "本次消耗");
    const select = createElement("select");
    select.dataset.stateTransient = "true";
    for (let n = 1; n <= Math.min(pool.remaining, limit.value); n++) select.add(new Option(n + " 點", String(n)));
    select.disabled = !select.length;
    field.append(select);
    const status = createElement("span");
    status.setAttribute("aria-live", "polite");
    const button = createElement("button", "", "使用能力");
    const selected = (action, count) => ({ ...action, resourceCost: count, formulaValues: { 本次消耗: count } });
    function show() {
      const count = Number(select.value);
      const action = selected(option, count);
      const result = actionFormulaSteps(action);
      const dice = count && action.dice && !action.resolution?.length ? globalScope.UserContent.describeActionDice(action) : null;
      const reason = limit.error || pool.unavailable || (!pool.points && "請指定點數池") || (!count && "已耗盡")
        || (isResourceActionBlockedByIncapacitation(action) && "失能時無法使用動作") || action.resolutionUnavailable
        || result.error || (!action.resolution?.length && actionDiceError(action, dice));
      button.disabled = Boolean(reason);
      const detail = reason || dice?.text || (result.steps?.length && globalScope.TabletopResolution.describeSteps(result.steps).join("、"));
      status.textContent = [pool.label + "剩餘 " + pool.remaining + "/" + pool.maximum, detail].filter(Boolean).join(" · ");
      button.setAttribute("aria-label", "使用" + option.label + "，消耗 " + count + " 點，" + status.textContent);
    }
    select.addEventListener("change", show);
    button.addEventListener("click", () => {
      const count = Number(select.value);
      const read = () => {
        const action = getModeOptionSet(opened).visible.find(item => item.preferenceKey === option.preferenceKey);
        if (!action?.resourceMaxCost || action.resourceKey !== pool.key || spendLimit(action).value !== limit.value) return null;
        if (!Number.isInteger(count) || count < 1 || count > limit.value) return null;
        return selected(action, count);
      };
      void requestActionResourceUse(selected(option, count), button, read);
    });
    show();
    description.append(field, createTabletopActionArea({ primary: button, status }));
  }

  function getRecoveryActions(option, resource, isInspiration) {
    const secondary = [];
    if (option.freeRoll) {
      const { label, dice } = option.freeRoll;
      secondary.push({
        button: {
          label: label + " " + dice,
          disabled: Boolean(option.resolutionUnavailable || isResourceActionBlockedByIncapacitation(option)),
          run: trigger => requestActionResolutionUse(option, trigger, null, true)
        },
        status: "每回合一次 · 不消耗" + resource.label
      });
    }
    if (option.restoreWithSlot && resource.kind === "stored" && resource.remaining < resource.maximum) {
      secondary.push(globalScope.TabletopStates.slotRecoveryAction(option.restoreWithSlot, resource, () => {
        const current = globalScope.ActionPanel.getTabletopOptions(option.sourceMode).find(item => item.key === option.key);
        return current?.restoreWithSlot === option.restoreWithSlot && getActionResourceState(current);
      }, option.restoreSlotBank ? { bank: option.restoreSlotBank } : undefined));
    }
    // 消耗激勵的其他能力用完時也能當場轉換，無須切回激勵的說明。
    const bard = (isInspiration || (resource.key === "bard-inspiration" && resource.remaining < resource.cost)) && getClassEntry("bard", { blank: 0 });
    if (bard && globalScope.hasClassFeature("bard", "bard-font-of-inspiration", bard.level)) {
      const full = resource.remaining >= resource.maximum;
      const recovery = globalScope.TabletopStates.slotRecoveryAction(1, resource, () => {
        const level = getClassEntry("bard", { blank: 0 })?.level;
        return level && globalScope.hasClassFeature("bard", "bard-font-of-inspiration", level) && getActionResourceState(option);
      }, { title: "用法術位換激勵", message: "激勵之源：消耗 1 個法術位，恢復 1 次激勵。不用花動作。", confirmLabel: "換 1 次激勵" });
      secondary.push({
        converts: !full && !recovery.button.disabled,
        button: {
          label: "用法術位換激勵", ariaLabel: "用法術位換激勵（激勵之源）",
          disabled: full || recovery.button.disabled, run: recovery.button.run
        },
        status: full ? "激勵已滿" : recovery.button.disabled ? "沒有可用法術位" : "1 個法術位換 1 次"
      });
    }
    if (isInspiration && bard && globalScope.hasClassFeature?.("bard", "bard-superior-inspiration", bard.level)) {
      const target = Math.min(2, resource.maximum);
      const label = `補至 ${target} 次`;
      const disabled = resource.remaining >= target;
      secondary.push({
        button: { label, ariaLabel: label + "（卓越激勵）", disabled, run: () => restoreSuperiorInspiration(option) },
        status: disabled ? `已有 ${target} 次以上` : "擲先攻時使用"
      });
    }
    const source = option.restoreWith || resource.restoreWith;
    if (source && resource.remaining < resource.maximum) {
      const opened = currentMode;
      const cost = option.restoreWith ? option.restoreCost : resource.restoreCost;
      const recovery = resourceRecoveryAction(resource, source, () => {
        const current = getModeOptionSet(opened).visible.find(item => item.preferenceKey === option.preferenceKey);
        if (!current || current.restoreWith !== option.restoreWith || current.restoreCost !== option.restoreCost) return null;
        return getActionResourceState(current);
      }, option.key, cost);
      if (recovery) secondary.push(recovery);
    }
    return secondary;
  }

  // ── 魔力泉源（術士）的轉換視窗（規劃 21.22）：說明下方「術法點 剩餘 4/7［轉換］」，視窗分兩區——
  // 法術位 → 術法點（無需動作）、術法點 → 法術位（附贈動作）；按下去就扣、就加，訊息只留在視窗最下面一行。
  // 規則與狀態都在 TabletopMode（getFontOfMagicContext、convertSpellSlotToPoints、createSpellSlotFromPoints）。
  const FONT_OF_MAGIC_RING_NAMES = Object.freeze(["", "一環", "二環", "三環", "四環", "五環", "六環", "七環", "八環", "九環"]);
  let fontOfMagicOpen = false;

  function appendFontOfMagicControl(description, option) {
    const context = globalScope.TabletopMode?.getFontOfMagicContext?.();
    if (!context?.available || context.featureId !== option.featureId) return;
    const control = createTabletopActionArea({
      status: `${context.label} 剩餘 ${context.remaining}/${context.maximum}`,
      primary: {
        label: "轉換", ariaLabel: `開啟${option.label}的轉換視窗；${context.label}剩餘 ${context.remaining}/${context.maximum}`,
        run: trigger => openFontOfMagic(option.label, trigger)
      }
    });
    control.classList.add("tabletop-font-of-magic-control");
    description.appendChild(control);
  }

  function createFontOfMagicRow({ key, ring, text, details, warning = "", reason = "", verb, onClick }) {
    const row = createElement("div", `tabletop-font-of-magic__row${reason ? " is-disabled" : ""}`);
    const main = createElement("div", "tabletop-font-of-magic__main");
    main.appendChild(createElement("span", "", text));
    const detail = createElement("small", reason ? "tabletop-font-of-magic__reason" : "");
    if (reason) detail.textContent = reason;
    else details.forEach(part => detail.appendChild(part.strong ? createElement("strong", "", part.text) : document.createTextNode(part.text)));
    main.appendChild(detail);
    if (warning && !reason) main.appendChild(createElement("small", "tabletop-font-of-magic__warning", warning));
    const button = createElement("button", "tabletop-compact-button tabletop-font-of-magic__button", verb);
    button.type = "button";
    button.disabled = Boolean(reason);
    button.dataset.fontOfMagic = key;
    button.setAttribute("aria-label", `${text}${reason ? `；${reason}` : ""}`);
    button.addEventListener("click", () => onClick(button));
    row.append(createElement("span", "tabletop-font-of-magic__ring", ring), main, button);
    return row;
  }

  // 轉換確認視窗的內文：「三環法術位 −1」／「術法點 5 → 7（滿了，浪費 1 點）」，會浪費時再接警示段落。
  function createFontOfMagicConfirm(ring, context, row) {
    const body = createElement("div", "tabletop-font-of-magic-confirm");
    body.append(createElement("p", "", `${ring}法術位 −1`),
      createElement("p", "", `${context.label} ${context.remaining} → ${row.after}${row.wasted ? `（滿了，浪費 ${row.wasted} 點）` : ""}`));
    if (row.wasted) {
      const warning = createElement("div", "tabletop-font-of-magic-confirm__warning");
      const readings = createElement("ul");
      readings.append(createElement("li", "", "可以轉，多的點數作廢"), createElement("li", "", "不能轉"));
      warning.append(createElement("p", "", `⚠ 規則寫『${context.label}不能超過上限』，這句有兩種讀法：`), readings,
        createElement("p", "", "每一桌的判法都不同，按鈕轉換之前，先詢問你的 DM。"));
      body.appendChild(warning);
    }
    return body;
  }

  function createFontOfMagicSection(title, actionLabel) {
    const section = createElement("section", "tabletop-font-of-magic__section");
    const heading = createElement("h3", "", title);
    heading.appendChild(createElement("span", "tabletop-font-of-magic__action", actionLabel));
    section.appendChild(heading);
    return section;
  }

  async function openFontOfMagic(title, trigger) {
    const mode = globalScope.TabletopMode;
    if (fontOfMagicOpen || !mode?.getFontOfMagicContext?.().available) return;
    fontOfMagicOpen = true;
    const content = createElement("div", "tabletop-font-of-magic");
    const status = createElement("p", "tabletop-font-of-magic__status");
    status.setAttribute("role", "status");
    status.hidden = true;
    let busy = false;
    const show = (text, tone) => {
      status.textContent = text;
      status.classList.toggle("is-error", tone === "error");
      status.hidden = false;
    };
    const run = async (button, action) => {
      if (busy) return;
      busy = true;
      try {
        const result = await action();
        if (result) show(result.ok ? result.message : result.reason, result.ok ? "success" : "error");
      } finally {
        busy = false;
        render(button.dataset.fontOfMagic);
      }
    };
    const render = focusKey => {
      const context = mode.getFontOfMagicContext();
      if (!context.available) {
        content.replaceChildren(createElement("p", "", "目前沒有魔力泉源。"), status);
        return;
      }
      const points = createElement("p", "tabletop-font-of-magic__points");
      points.append(createElement("span", "", context.label), createElement("b", "", `${context.remaining}／${context.maximum}`),
        createElement("small", "", `上限 ${context.maximum} 點（${context.className} ${context.level} 級）`));
      const intro = createElement("ul", "tabletop-font-of-magic__intro");
      intro.append(
        createElement("li", "", `${context.label}最多 ${context.maximum} 點，長休後回滿。`),
        createElement("li", "", "法術位換點數：幾環換幾點，不用動作。"),
        createElement("li", "", `點數換法術位：用附贈動作，照下表扣點，最高 ${context.maxCreateLevel} 環；換來的法術位長休後消失。`));

      const toPoints = createFontOfMagicSection(`法術位 → ${context.label}`, "無需動作");
      context.toPoints.forEach(row => {
        const ring = FONT_OF_MAGIC_RING_NAMES[row.level];
        // 兼職（C7）：契約法術位那一列（「契約魔法」卡）寫「契約法術位」。
        const slotName = row.pact ? "契約法術位" : "法術位";
        const slots = `${slotName}剩 ${row.slotRemaining}/${row.slotTotal}${row.createdRemaining ? `＋臨時 ${row.createdRemaining}・先用臨時的` : ""}`;
        toPoints.appendChild(createFontOfMagicRow({
          key: `points-${row.pact ? "pact-" : ""}${row.level}`, ring, verb: "轉換",
          text: `用 1 個${ring}${slotName} → +${row.level} 點`,
          reason: row.remaining ? "" : `${ring}${slotName}都用完了`,
          details: row.wasted
            ? [{ text: `${slots}・換後 ${row.after}/${context.maximum} 點，` }, { text: `浪費 ${row.wasted} 點`, strong: true }]
            : [{ text: `${slots}・換後 ${row.after}/${context.maximum} 點` }],
          warning: row.wasted ? "⚠ 點數溢出能否轉換，請問DM" : "",
          onClick: button => run(button, async () => {
            // 只有會浪費點數時先確認：前兩行是變化，空一行後整段警示（規則的兩種讀法，請先問 DM）。
            if (row.wasted) {
              const confirmed = await globalScope.AppDialog.showContent({
                title: `${ring}${slotName}換點數`, trigger: button, cancelLabel: "取消", confirmLabel: "轉換",
                content: createFontOfMagicConfirm(`${ring}${row.pact ? "契約" : ""}`, context, row)
              });
              if (!confirmed) return null;
            }
            return mode.convertSpellSlotToPoints(row.level, { pact: Boolean(row.pact) });
          })
        }));
      });
      if (!context.toPoints.length) toPoints.appendChild(createElement("p", "tabletop-font-of-magic__note", "角色目前沒有法術位。"));

      const toSlots = createFontOfMagicSection(`${context.label} → 法術位`, "附贈動作");
      context.toSlots.forEach(row => {
        const ring = FONT_OF_MAGIC_RING_NAMES[row.level];
        const reason = !row.levelMet ? `${context.className} ${row.minLevel} 級起（目前 ${context.level} 級）`
          : !row.affordable ? `${context.label}不夠（要 ${row.cost} 點，剩 ${context.remaining} 點）`
            : !row.hasRow ? `角色沒有${ring}法術位`
              : !row.fillsUsed && row.full ? "臨時法術位已達上限" : "";
        toSlots.appendChild(createFontOfMagicRow({
          key: `slot-${row.level}`, ring, verb: "生成", reason,
          text: `花 ${row.cost} 點 → 1 個${ring}法術位`,
          details: [{ text: `${context.className} ${row.minLevel} 級起・換後剩 ${context.remaining - row.cost}/${context.maximum} 點・${row.fillsUsed ? "補回 1 格已用的" : "多 1 格臨時的"}` }],
          onClick: button => run(button, async () => mode.createSpellSlotFromPoints(row.level))
        }));
      });
      content.replaceChildren(points, intro, toPoints, toSlots, status);
      if (focusKey) {
        const target = content.querySelector(`[data-font-of-magic="${focusKey}"]`);
        if (target && !target.disabled) target.focus({ preventScroll: true });
        else content.closest(".app-dialog__surface")?.querySelector(".app-dialog__button--primary")?.focus({ preventScroll: true });
      }
    };
    render();
    try {
      await globalScope.AppDialog.showContent({ title, content, confirmLabel: "完成", trigger, allowNested: true, variant: "font-of-magic" });
    } finally {
      fontOfMagicOpen = false;
    }
    // 轉換後行動頁重畫過，原本的按鈕已換新：焦點回到新的「轉換」。
    if (!trigger.isConnected) requestAnimationFrame(() => {
      if (!document.querySelector(".app-dialog")) document.querySelector(".tabletop-font-of-magic-control .tabletop-action-resource-use")?.focus({ preventScroll: true });
    });
  }

  function getResourceWisdomScore(effects = globalScope.TabletopMode?.getMagicEffects?.() || undefined) {
    return (globalScope.getEffectiveAbilityValue?.("wis", effects) ?? document.getElementById("wis")?.value) || "10";
  }

  function getCharacterResourceSpecs(inWildShape = Boolean(globalScope.TabletopMode?.getDruidForm?.())) {
    if (typeof globalScope.getCharacterResourceSpecs !== "function") return [];
    // 同 tabletop-mode.js 的 getRestContext：職業資源逐一看各職業的職業等級（classEntries，兼職 C7），level 是總等級
    // （種族、熟練加值；沒選職業時照等級欄，空白時是空字串）。
    const classEntries = globalScope.getCharacterClassEntries?.() || [];
    const effects = globalScope.TabletopMode?.getMagicEffects?.() || undefined;
    return globalScope.getCharacterResourceSpecs({
      className: classEntries[0]?.classId || "",
      classEntries,
      race: inWildShape ? "" : document.getElementById("race")?.value || "",
      level: globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: "" }) ?? "",
      wisdomScore: getResourceWisdomScore(effects),
      charismaScore: (globalScope.getEffectiveAbilityValue?.("cha") ?? document.getElementById("cha")?.value) || "10",
      // 荒野形態時熟練加值依變身時的選擇（TabletopMode.getMagicEffects）。
      proficiencyBonus: globalScope.getProficiencyBonus?.(effects)
    });
  }

  // 「1 次引導神力」「2 點專注點」（點數池一次可以扣好幾點，次數一律 1 次）。
  function formatResourceCost(resource) {
    return `${resource.cost} ${resource.points ? "點" : "次"}${getResourceName(resource)}`;
  }

  // 操作區和視窗的位置有限，激勵用短名稱。
  function getResourceName(resource) {
    return resource.key === "bard-inspiration" ? "激勵" : resource.label;
  }

  function formatSharedBalance(resource) {
    return `共用 ${resource.remaining}／${resource.maximum} ${resource.points ? "點" : "次"}`;
  }

  // 按鈕扣的資源：{ kind, key, label, maximum, remaining, cost（這次扣幾）, points（點數池） }；沒有時 null。
  function getActionResourceState(option) {
    const key = String(option?.resourceKey || "").trim();
    if (!key) return null;

    const inWildShape = Boolean(globalScope.TabletopMode?.getDruidForm?.());
    if (inWildShape && (globalScope.UserContent?.isRaceLibrarySource?.(key)
      || (option.userLibraryOption && globalScope.UserContent?.isRaceLibrarySource?.(option.userLibraryOption)))) return null;
    // 職業結算只用職業資源池，不讀取同名 DOM 的勾選框。
    const canonicalContainer = !option.classEffect && document.getElementById(key);
    if (canonicalContainer) {
      // 角色卡仍保留勾選紀錄，荒野形態中不可透過舊的動作視窗扣用。
      if (inWildShape
        && globalScope.getRaceRules?.(document.getElementById("race")?.value || "")?.traits?.some(trait => trait.resource?.container === key)) return null;
      const inputs = Array.from(canonicalContainer.querySelectorAll('input[type="checkbox"]'))
        .filter(input => !input.disabled && !input.hidden);
      if (!inputs.length) return null;
      return {
        kind: "canonical",
        key,
        label: canonicalContainer.getAttribute("aria-label") || option.label,
        maximum: inputs.length,
        remaining: inputs.filter(input => !input.checked).length,
        cost: 1,
        points: false
      };
    }

    const specs = getCharacterResourceSpecs(inWildShape);
    const spec = specs.find(candidate => candidate.key === key);
    if (!spec || (spec.kind !== "uses" && spec.kind !== "points") || !Number.isInteger(spec.maximum) || spec.maximum < 1) return null;
    const points = spec.kind === "points";
    const extra = option.extraResource && getActionResourceState({
      resourceKey: option.extraResource.key, resourceCost: option.extraResource.cost, classEffect: true
    });
    if (option.extraResource && (extra?.kind !== "stored" || extra.key === key)) return null;
    const spent = Math.min(
      spec.maximum,
      Math.max(0, globalScope.TabletopMode?.getBuiltInResourceSpent?.(key) || 0)
    );
    // 持久狂暴本身的次數與它能恢復的狂暴次數分開顯示。
    const rage = key === "barbarian-persistent-rage" && specs.find(item => item.key === "barbarian-rage");
    const rageSpent = rage && (globalScope.TabletopMode?.getBuiltInResourceSpent?.(rage.key) || 0);
    const waiting = key === "cleric-divine-intervention" && globalScope.TabletopMode.getDivineInterventionLockout();
    const pactSlots = option.pactSlotLimit ? globalScope.TabletopWarlock.getSlotRecovery(option.pactSlotLimit) : null;
    return {
      kind: "stored",
      key,
      label: spec.label,
      maximum: spec.maximum,
      remaining: waiting ? 0 : spec.maximum - spent,
      ...(extra ? { extra } : {}),
      restoresRage: rage ? { remaining: Math.max(0, rage.maximum - rageSpent), maximum: rage.maximum } : null,
      ...(pactSlots ? { pactSlots } : {}),
      unavailable: waiting ? `還需完成 ${waiting} 次長休`
        : pactSlots && spent < spec.maximum ? pactSlots.unavailable
        : extra && (extra.unavailable || extra.remaining < extra.cost) ? extra.unavailable || extra.label + "不足"
        : !rage ? "" : spent >= spec.maximum ? "持久狂暴已用過，長休後可再用。"
        : !rageSpent ? "狂暴次數已滿，無須恢復。" : "",
      // 次數類只允許已核對的職業狀態選項改變消耗，一般按鈕仍扣 1 次。
      cost: Math.min(points && (option.userFeature || option.userClassOption || option.userLibraryOption) ? 99 : points && option.recoveryCost ? 9 : 5,
        Math.max(1, Number.parseInt(points ? option.resourceCost : option.stateChoiceCost, 10) || 1)),
      ...(spec.restoreWith ? { restoreWith: spec.restoreWith, restoreCost: spec.restoreCost } : {}),
      points,
      recovery: spec.recovery
    };
  }

  function consumeActionResource(option, { deferUpdate = false } = {}) {
    const resource = getActionResourceState(option);
    if (!resource || resource.unavailable || resource.remaining < resource.cost) return null;

    let changedControl = null;
    if (resource.kind === "canonical") {
      const input = Array.from(document.querySelectorAll(`#${resource.key} input[type="checkbox"]`))
        .find(candidate => !candidate.disabled && !candidate.hidden && !candidate.checked);
      if (!input || typeof globalScope.TabletopResources?.setCanonicalCheckbox !== "function") return null;
      if (deferUpdate) {
        input.checked = true;
        changedControl = input;
      } else globalScope.TabletopResources.setCanonicalCheckbox(input, true);
    } else {
      // 先暫扣第二項，主資源成功才一起發布，失敗時還原暫扣。
      const { extra } = resource;
      const mode = globalScope.TabletopMode;
      const spend = (pool, silent) => mode?.setBuiltInResourceSpent?.(pool.key,
        pool.maximum - pool.remaining + pool.cost, pool.maximum, { silent });
      if (extra && !spend(extra, true)) return null;
      if (!spend(resource, deferUpdate)) {
        if (extra) mode.setBuiltInResourceSpent(extra.key, extra.maximum - extra.remaining, extra.maximum, { silent: true });
        return null;
      }
    }

    return { ...getActionResourceState(option), changedControl };
  }

  function restoreSuperiorInspiration(option) {
    const current = getActionResourceState(option);
    const target = current ? Math.min(2, current.maximum) : 0;
    if (!current || current.remaining >= target) return false;
    if (current.kind === "canonical") {
      const spent = Array.from(document.querySelectorAll(`#${current.key} input[type="checkbox"]`)).filter(input => input.checked && !input.disabled && !input.hidden);
      spent.slice(0, target - current.remaining).forEach(input => globalScope.TabletopResources.setCanonicalCheckbox(input, false));
    } else {
      globalScope.TabletopMode.setBuiltInResourceSpent(current.key, current.maximum - target, current.maximum);
    }
    globalScope.AppDialog?.notify(`卓越激勵：吟遊詩人激勵恢復到 ${target} 次。`, { tone: "success" });
    renderActionPanel(currentMode);
    return true;
  }

  // 由其他能力發起的徒手打擊、擒抱或推撞，算法和動作頁的同名選項相同。
  function runUnarmedStrike(key, options) {
    return globalScope.TabletopResolution.run(getActionResolution({ key }), { ...options, saveSentence: isSaveStrike({ key }) });
  }

  // 武藝的附贈徒手打擊，和動作頁的主手攻擊分開命名。
  const isMonkBonusStrike = ({ featureId, sourceMode }) => featureId === "monk-martial-arts" && sourceMode === "bonus";
  const isSaveStrike = ({ key }) => key === "grapple" || key === "shove";

  function actionFormulaSteps(option) {
    const steps = option.resolution;
    if (!steps?.some(step => step.check?.dcFormula || step.effect?.amountFormula)) return { ok: true, steps };
    const owner = option.formulaOwner || option.userFeature || option.userClassOption || option.userLibraryOption || option.key;
    return globalScope.UserContent.resolveFormulaSteps(steps, owner, option.formulaValues);
  }

  function getActionResolution(option) {
    if (option.resolution?.length) return actionFormulaSteps(option).steps;
    if (option.key === "unarmed" || (option.featureId === "monk-martial-arts"
      && (isMonkBonusStrike(option) || globalScope.getUnarmedStrikeEffects?.())
      && globalScope.isMonkMartialArtsActive?.(globalScope.getMonkMartialArtsWeapon().名稱, true))) return [{
      check: { kind: "attack", attack: "unarmed", mode: "melee", ability: "current" },
      effect: { kind: "damage" }
    }];
    if (isSaveStrike(option)) {
      const unarmed = globalScope.getMonkMartialArtsWeapon?.();
      const canUseDexterity = unarmed && globalScope.isMonkMartialArtsActive?.(unarmed.名稱, true);
      const strength = readAttackAbilityModifier("str");
      const dexterity = canUseDexterity ? readAttackAbilityModifier("dex") : null;
      const ability = dexterity !== null && (strength === null || dexterity > strength) ? "dex" : "str";
      const strike = globalScope.getUnarmedStrikeEffects?.();
      return [{
        ...(strike?.reachBonus && { detail: `徒手觸及 ${strike.reach} 呎` }),
        check: { kind: "target-save", abilities: ["str", "dex"], dc: { source: "ability", ability } },
        effect: { kind: "manual", text: option.key === "grapple" ? "失敗就陷入擒抱。" : "失敗時，你選擇推開 5 呎或使其倒地。" },
        onSuccess: "none"
      }];
    }
    return undefined;
  }

  // 優先結算步驟，只有未設步驟的動作才會擲單次骰式。
  function getActionRollPreview(option) {
    const result = actionFormulaSteps(option);
    if (!result.ok) return result;
    const steps = result.steps?.length ? result.steps : getActionResolution(option);
    if (steps?.length || !option.dice) return { steps };
    const dice = globalScope.UserContent.describeActionDice(option);
    return { dice, error: actionDiceError(option, dice) };
  }

  function appendActionSpellSlotControl(description, option) {
    const minLevel = option.spellSlotMinLevel;
    const available = globalScope.TabletopMode.getActionSpellSlotChoices(minLevel).length > 0;
    const status = `消耗 1 個 ${minLevel} 環以上法術位`;
    description.append(createTabletopActionArea({
      primary: { label: "使用能力", disabled: !available || Boolean(option.resolutionUnavailable),
        run: trigger => requestActionSpellSlotUse(option, trigger) },
      status: [status, available ? "" : "沒有可用法術位", option.resolutionUnavailable]
    }));
  }

  async function requestActionSpellSlotUse(option, trigger) {
    const key = option.preferenceKey;
    const minLevel = option.spellSlotMinLevel;
    const mode = globalScope.TabletopMode;
    const slots = mode.getActionSpellSlotChoices(minLevel);
    if (!slots.length || runningActions.has(key) || option.resolutionUnavailable) return;
    const openedMode = currentMode;
    const resolution = globalScope.TabletopResolution;
    const { steps, dice, error } = getActionRollPreview(option);
    if (error) return globalScope.AppDialog.notify(error, { tone: "warning" });
    const snapshot = (action, effects, preview) => JSON.stringify([globalScope.WorkspaceCharacters?.getActive()?.id,
      action.key, action.label, action.spellSlotMinLevel, action.dice, effects, preview?.ok, preview?.text]);
    const expected = snapshot(option, steps, dice);
    const title = option.label.replace(/^等級\s*\d+\s*[：:]\s*/u, "");
    const field = createElement("label", "tabletop-cast-form__field");
    const select = document.createElement("select");
    select.setAttribute("aria-label", "使用環位");
    select.append(...slots.map((slot, index) => new Option(`${slot.label}（剩餘 ${slot.remaining}）`, String(index))));
    field.append(createElement("span", "", "使用環位"), select);
    const target = steps?.length ? resolution.createHealingTargetControl(steps) : null;
    runningActions.add(key);
    try {
      const confirmed = await globalScope.AppDialog.showContent({
        title: `使用${title}`,
        message: [`消耗 1 個法術位，最低 ${minLevel} 環。`, dice?.text].filter(Boolean).join(" "),
        cancelLabel: "取消",
        confirmLabel: "使用能力",
        dismissOnBackdrop: false,
        trigger,
        renderContent(body) {
          body.append(field);
          if (target) body.append(target.element);
        },
        resolveConfirm() {
          const slot = select.value && slots[Number(select.value)];
          const healingTarget = target?.read();
          return slot && (!target || healingTarget) ? { slot, healingTarget } : false;
        }
      });
      if (!confirmed) return;
      const { slot, healingTarget } = confirmed;
      const commit = () => {
        const current = getModeOptionSet(openedMode).visible.find(action => action.preferenceKey === key);
        const preview = current && !current.resolutionUnavailable && getActionRollPreview(current);
        if (preview && !preview.error && snapshot(current, preview.steps, preview.dice) === expected
          && mode.spendActionSpellSlot(minLevel, slot)) return true;
        globalScope.AppDialog.notify("能力或法術位已變更。這次沒有消耗法術位，也沒有擲骰。", { tone: "warning" });
        renderActionPanel(currentMode);
        return false;
      };
      const spend = `消耗 1 個 ${slot.label}（${slot.remaining} → ${slot.remaining - 1}）`;
      if (steps?.length) {
        await resolution.run(steps, { title, trigger, summary: spend + "。", sourceLabel: title, healingTarget, commit });
      } else if (commit()) {
        globalScope.AppDialog.notify(`已使用${title}；${spend}。`, { tone: "success" });
        if (dice) globalScope.UserContent.rollUserDice(option.dice, option.label, option);
      }
    } finally {
      runningActions.delete(key);
    }
  }

  function createActionChoiceControl(label, values, describe) {
    const element = createElement("label", "tabletop-cast-form__field");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    select.required = true;
    select.setAttribute("aria-label", label);
    select.add(new Option("請選擇" + label, "", true, true));
    select.options[0].disabled = true;
    for (const value of values) select.add(new Option(describe(value), value));
    element.append(label, select);
    return { element, read: () => select.reportValidity() && values.includes(select.value) && select.value };
  }

  function actionChoice(option, steps) {
    if (option.optionalDamage) {
      const effect = steps[0].effect;
      const extra = effect.formula + " " + globalScope.getDamageTypeLabel(effect.damageType) + "傷害";
      return createActionChoiceControl("附加效果", ["skip", "damage"], value =>
        value === "skip" ? "不造成額外傷害" : "豁免失敗時額外造成 " + extra);
    }
    if (option.damageTypes) return createActionChoiceControl("傷害類型", option.damageTypes, globalScope.getDamageTypeLabel);
    if (option.abilityChoices) {
      const modifiers = new Map(option.abilityChoices.map(({ id, modifier }) => [id, modifier]));
      return createActionChoiceControl("屬性調整值", [...modifiers.keys()], id =>
        globalScope.CharacterAbilityLabels[id] + " " + (modifiers.get(id) >= 0 ? "+" : "") + modifiers.get(id));
    }
    return globalScope.TabletopResolution.createHealingTargetControl?.(steps);
  }

  // 技能頁與常用、動作頁共用同一份加骰定義。隱藏動作捷徑不會取消技能頁的能力。
  function requestCheckBonus(featureId, trigger) {
    const read = () => getModeOptionSet("action").all.find(item => item.featureId === featureId && item.checkBonusOnly);
    const option = read();
    if (trigger.isConnected && option) return requestActionResolutionUse(option, trigger, read);
  }

  function getTacticalShiftNote() {
    const mode = globalScope.TabletopMode;
    const distance = mode.hasCurrentClassFeature("fighter-tactical-shift") && mode.getHalfSpeedText();
    return distance ? `戰術轉移：現在可移動${distance}，不引發藉機攻擊。` : "";
  }

  async function requestActionResolutionUse(option, trigger, readCurrentOption = null, free = false) {
    const materialized = actionFormulaSteps(option);
    if (!materialized.ok) {
      globalScope.AppDialog.notify(materialized.error, { tone: "warning" });
      return;
    }
    let steps = getActionResolution(option);
    const resolution = globalScope.TabletopResolution;
    if (!steps?.length || !resolution || option.resolutionUnavailable || isResourceActionBlockedByIncapacitation(option)) return;
    const key = option.preferenceKey || option.key || option.userClassOption || option.userLibraryOption || trigger;
    if (runningActions.has(key)) return;
    const variant = option.resourceMaxCost ? "resource-action-" + option.key : undefined;
    if (variant) globalScope.AppDialog.dismissToasts({ variant });
    const openedMode = currentMode;
    const getCurrent = readCurrentOption || (option.preferenceKey
      ? () => getModeOptionSet(openedMode).visible.find(action => action.preferenceKey === option.preferenceKey)
      : () => option);
    const resource = getActionResourceState(option);
    if (option.resourceKey && (!resource || resource.unavailable || (!free && resource.remaining < resource.cost))) return;
    if (free) {
      if (!option.freeRoll || !resource) return;
      const [step] = steps;
      steps = [{ ...step, effect: { ...step.effect, formula: option.freeRoll.dice } }];
    }
    const mode = globalScope.TabletopMode;
    const isCurrent = option.classEffect && option.while && mode.captureStateCheck(option.while);
    const snapshot = (action, pool) => {
      const effects = getActionResolution(action);
      const { check, effect } = effects?.[0] || {};
      const magic = action.classEffect && mode.getMagicEffects();
      const score = id => id && globalScope.getEffectiveAbilityValue(id, magic);
      return JSON.stringify([action.key, action.label, effects, pool, globalScope.WorkspaceCharacters?.getActive?.()?.id,
        action.classEffect && [action.description, action.damageTypes, action.abilityChoices, action.freeRoll, action.spendOnSuccess, score(effect?.add?.ability),
          effect?.add?.classId && getClassEntry(effect.add.classId)?.level,
          check?.dc && [score(check.dc.ability), globalScope.getProficiencyBonus(magic)],
          globalScope.DiceRoller?.isEnabled?.()]]);
    };
    const expected = snapshot(option, resource);
    const currentAction = () => {
      const current = getCurrent();
      return current && !current.resolutionUnavailable && !isResourceActionBlockedByIncapacitation(current)
        && (!isCurrent || isCurrent()) && snapshot(current, getActionResourceState(current)) === expected ? current : null;
    };
    const health = option.classEffect && mode.getLifeStatus();
    const selfHealing = steps[0].effect?.kind === "healing" && steps[0].effect.target === "self";
    const secondWind = option.featureId === "fighter-second-wind";
    const title = option.label.replace(/^等級\s*\d+\s*[：:]\s*/u, "") + (isMonkBonusStrike(option) ? "・附贈攻擊" : "");
    const cost = pool => `${formatResourceCost(pool)}（${pool.remaining} → ${pool.remaining - pool.cost}）`;
    const spend = free ? `${option.freeRoll.label}每回合一次，擲 ${option.freeRoll.dice}，不消耗${resource.label}`
      : option.spendOnSuccess ? `擲 ${steps[0].effect.formula} 加到這次檢定。成功才消耗 ${cost(resource)}`
      : resource ? "消耗 " + [resource, resource.extra].filter(Boolean).map(cost).join("、") : "";
    runningActions.add(key);
    try {
      let healingTarget = null;
      if (resource || option.damageTypes) {
        const choice = actionChoice(option, steps);
        const dialog = {
          title: option.featureId === "cleric-turn-undead" ? "驅散不死生物" : `使用${title}`,
          message: (globalScope.TabletopMonk?.getHealingText(option) || globalScope.TabletopRanger?.getTempHpText(option) || "")
            + [spend, option.damageTypes && `擲 ${steps[0].effect.formula} 決定傷害`].filter(Boolean).join("，") + "。"
            + (option.turnUndead ? "\n" + globalScope.TabletopCleric.turnUndeadSave(option.turnUndead) + "失敗會恐慌並失能 1 分鐘。" : "")
            + (selfHealing && health?.maximumHp > 0 && health.currentHp >= health.maximumHp
              ? `\nHP 已滿（${health.currentHp}/${health.maximumHp}），這次不會恢復生命值。` : ""),
          cancelLabel: "取消",
          confirmLabel: option.spendOnSuccess ? `擲 ${steps[0].effect.formula}` : resource ? "使用能力" : "結算",
          dismissOnBackdrop: false,
          trigger
        };
        const confirmed = choice
          ? await globalScope.AppDialog.showContent({
            ...dialog,
            renderContent: body => body.append(choice.element),
            resolveConfirm: () => choice.read() || false
          })
          : await globalScope.AppDialog.requestDecision(dialog);
        if (!confirmed) return;
        if (option.optionalDamage && confirmed === "skip") {
          const current = currentAction();
          if (!current || !consumeActionResource(current)) {
            globalScope.AppDialog.notify("能力或資源已變更。這次沒有消耗資源。", { tone: "warning" });
          } else if (option.turnUndead) {
            await globalScope.TabletopCleric.showTurnUndead(option.turnUndead, "已" + spend + "。", trigger);
          } else globalScope.AppDialog.notify(spend + "，這次不造成額外傷害。");
          return;
        }
        if (option.damageTypes) {
          // 類型只套用這一次；重查資格時仍比較原始動作與可選清單。
          const [step] = steps;
          steps = [{ ...step, effect: { ...step.effect, damageType: confirmed } }];
        } else if (option.abilityChoices) {
          const [step] = steps;
          steps = [{ ...step, effect: { ...step.effect, add: { source: "ability", ability: confirmed } } }];
        } else if (choice && !option.optionalDamage) healingTarget = confirmed;
      }
      const result = await resolution.run(steps, {
        title, trigger, sourceLabel: title, healingTarget, hideAttackMode: option.hideAttackMode, append: option.append, saveSentence: isSaveStrike(option),
        ...(secondWind ? { notes: [getTacticalShiftNote()] }
          : option.featureId === "monk-wholeness-of-body" || isMonkBonusStrike(option) ? { notes: [globalScope.TabletopMonk.getFleetStepNote()] } : {}),
        summary: option.turnUndead ? spend + "。豁免失敗的不死生物另外恐慌並失能 1 分鐘，焚燒傷害不會讓驅散提前結束。" : spend,
        mastery: option.mastery,
        directEffect: option.classEffect && steps[0].check?.kind !== "attack",
        rollDamage: option.classEffect && Boolean(option.damageTypes || steps[0].check?.kind === "target-save" || selfHealing),
        ...(option.spendOnSuccess ? {
          canApply: () => Boolean(currentAction()),
          confirmBonus: total => globalScope.AppDialog.requestDecision({
            title, trigger, dismissOnBackdrop: false,
            message: `擲出 ${total} 點。把剛才的總值加 ${total}，報給 DM。這次成功了嗎？`,
            cancelLabel: "仍失敗，不消耗",
            confirmLabel: `成功，消耗 ${formatResourceCost(resource)}`
          })
        } : {}),
        commit(target) {
          const current = currentAction();
          if (health && (selfHealing || target === "self") && steps[0].effect.kind === "healing" && (health.currentHp === null || !(health.maximumHp > 0))) {
            globalScope.AppDialog.notify("請先填寫目前與最大 HP。這次沒有消耗資源。", { tone: "warning" });
            return false;
          }
          if (!current
            || (health && (selfHealing || target === "self") && JSON.stringify(health) !== JSON.stringify(mode.getLifeStatus()))
            || (!free && resource && !consumeActionResource(current))) {
            globalScope.AppDialog?.notify(option.spendOnSuccess ? "能力或資源已變更。這次沒有消耗資源。" : "能力或資源已變更。這次沒有消耗資源，也沒有擲骰。", { tone: "warning", variant });
            return false;
          }
          if (option.spendOnSuccess) globalScope.AppDialog.notify(`${title}成功，${getResourceName(resource)}剩 ${resource.remaining - resource.cost}／${resource.maximum} 次。`, { tone: "success" });
          return true;
        }
      });
      if (option.classEffect && !result?.ok && !["commit", "canceled", "busy"].includes(result?.reason)) {
        globalScope.AppDialog.notify("無法結算，請確認職業等級、屬性與骰式。", { tone: "warning" });
      }
      return result;
    } finally {
      runningActions.delete(key);
    }
  }

  // 動作和持續狀態共用次數兌換。只恢復次數，不代替玩家啟動或重設狀態。
  function resourceRecoveryAction(pool, sourceKey, readCurrentPool, variantKey, cost) {
    const mode = globalScope.TabletopMode;
    const sourceOption = { resourceKey: sourceKey, resourceCost: cost, classEffect: true, recoveryCost: true,
      ...(pool?.restoreWith ? { userFeature: pool.key } : {}) };
    const source = getActionResourceState(sourceOption);
    if (source?.kind !== "stored" || pool?.kind !== "stored" || source.key === pool.key || pool.remaining >= pool.maximum
      || (pool.restoreWith && (pool.points || pool.restoreWith !== source.key || pool.restoreCost !== cost
        || source.points !== (cost !== undefined) || source.cost !== (cost ?? 1)))) return null;
    const unit = source.points ? "點" : "次";
    const disabled = Boolean(source.unavailable) || source.remaining < source.cost;
    async function restore(trigger) {
      if (disabled) return;
      const label = pool.label;
      const snapshot = (target, from) => JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id, target, from]);
      const before = snapshot(pool, source);
      const warn = () => globalScope.AppDialog.notify("角色或資源已變更，這次沒有消耗資源。", { tone: "warning" });
      // 連續使用與恢復時，只收起同一動作上次的成功訊息，避免遮住窄螢幕的確認按鈕。
      const variant = "resource-action-" + variantKey;
      globalScope.AppDialog.dismissToasts({ variant });
      if (!await globalScope.AppDialog.requestDecision({
        title: "恢復" + label + "？", trigger, cancelLabel: "取消", confirmLabel: "恢復 1 次",
        message: `消耗 ${source.cost} ${unit}${source.label}（${source.remaining} → ${source.remaining - source.cost}）。${source.points && !pool.restoreWith ? "無須動作，" : ""}只恢復使用次數，不發動${label}。`
      })) return;
      // 房規的兩筆資源一起存檔。第二筆扣寫失敗時先還原暫扣，寫入工作區失敗則由角色交易復原。
      const apply = () => {
        if (before !== snapshot(readCurrentPool(), getActionResourceState(sourceOption))
          || !consumeActionResource(sourceOption, { deferUpdate: true })) return { ok: false, reason: "changed" };
        if (!mode.setBuiltInResourceSpent(pool.key, pool.maximum - pool.remaining - 1, pool.maximum)) {
          mode.setBuiltInResourceSpent(source.key, source.maximum - source.remaining, source.maximum, { silent: true });
          return { ok: false, reason: "changed" };
        }
        return { ok: true };
      };
      const result = pool.restoreWith ? await globalScope.runCharacterTransaction(apply, { allowShare: true }) : apply();
      if (result?.reason === "changed") return warn();
      if (!result?.ok) return globalScope.AppDialog.notify("無法儲存這次兌換，未消耗資源。請重試。", { tone: "warning" });
      globalScope.AppDialog.notify(label + "已恢復 1 次。", { variant });
    }
    return {
      button: {
        label: "恢復 1 次", ariaLabel: `恢復 1 次，花 ${source.cost} ${unit}${source.label}恢復${pool.label}（${source.label}剩 ${source.remaining} ${unit}）`,
        disabled, run: restore
      },
      status: `消耗 ${source.cost} ${unit}${source.label} · 剩餘 ${source.remaining}/${source.maximum}`
    };
  }

  async function requestPoolAction(option, trigger) {
    const mode = globalScope.TabletopMode;
    const opened = currentMode;
    const read = () => {
      const current = getModeOptionSet(opened).visible.find(item => item.preferenceKey === option.preferenceKey);
      const pool = current && getActionResourceState(current);
      if (pool?.kind !== "stored" || !current.healingDie || !pool.remaining || mode.isCharacterIncapacitated()) return null;
      return { id: globalScope.WorkspaceCharacters?.getActive?.()?.id, key: current.key, pool,
        healing: globalScope.TabletopWarlock?.patron?.getHealing(current), die: current.healingDie, health: mode.getLifeStatus() };
    };
    const before = read();
    if (!before) return;
    const { pool, die, health, healing } = before;
    const label = pool.label;
    const warn = message => globalScope.AppDialog.notify(message, { tone: "warning" });
    const stale = () => JSON.stringify(before) !== JSON.stringify(read());
    const changed = "角色或資源已變更，這次沒有消耗資源。";
    const noHp = health.currentHp === null || !(health.maximumHp > 0);
    if (!healing && noHp) return warn("請先填寫目前與最大 HP。");
    const auto = globalScope.DiceRoller?.isEnabled?.();
    const missing = health.maximumHp - health.currentHp;
    const hint = noHp ? "請先填寫目前與最大 HP 才能治療自己。" : `目前 HP ${health.currentHp}／${health.maximumHp}` + (missing > 0
      ? `，最多可恢復 ${missing} 點。依骰值總和治療自己。`
      : "。你的 HP 已滿。現在擲骰仍會消耗骰子，但不會恢復 HP。");
    const field = createElement("label", "tabletop-cast-form__field");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    const limit = Math.min(pool.remaining, healing?.limit ?? pool.remaining);
    for (let n = 1; n <= limit; n++) select.add(new Option(`${n}d${die}（${healing ? "用後" : ""}剩 ${pool.remaining - n} 顆）`, String(n)));
    field.append("消耗骰數", select);
    const content = createElement("div", "tabletop-cast-form");
    const target = healing && globalScope.TabletopResolution.createTargetPicker("這次治療誰？",
      [["self", "自己", noHp], ["other", "其他生物"]]);
    const detail = createElement("p", "tabletop-cast-form__hint");
    if (target) {
      detail.setAttribute("aria-live", "polite");
      detail.textContent = noHp ? hint : "請選擇治療對象。";
      target.element.addEventListener("change", () => {
        detail.textContent = target.value === "other" ? "選擇 " + healing.other + "，由對方記錄恢復的 HP。" : hint;
      });
      content.append(target.element, detail);
    }
    content.append(field);
    const count = await globalScope.AppDialog.showContent({
      title: label, trigger, content, cancelLabel: "取消", confirmLabel: auto ? "擲骰並治療" : "輸入骰值",
      message: target ? "" : hint,
      resolveConfirm: () => {
        if (target && !target.value) {
          target.focus();
          return false;
        }
        return Number(select.value);
      }
    });
    if (!Number.isInteger(count) || count < 1 || count > limit) return;
    const other = target?.value === "other";
    const expression = count + "d" + die;
    const total = auto ? null : await globalScope.AppDialog.requestNumber({
      title: label, trigger, message: (other ? "" : hint) + "請手動擲 " + expression + "。", inputLabel: "骰值總和",
      min: count, max: count * die, confirmLabel: "治療", cancelLabel: "取消"
    });
    if (!auto && !Number.isInteger(total)) return;
    if (stale()) return warn(changed);
    const roll = auto && globalScope.DiceRoller.rollExpression(expression, { label, notify: false });
    const amount = auto ? roll?.total : total;
    if (!Number.isInteger(amount) || amount < count || amount > count * die) return warn("無法取得骰值，未消耗骰子。");
    if (stale()) return warn(changed);
    if (other) {
      if (!mode.setBuiltInResourceSpent(pool.key, pool.maximum - pool.remaining + count, pool.maximum)) return warn(changed);
      return globalScope.AppDialog.notify(`${label}｜目標恢復 ${roll?.equation || amount} HP。剩 ${pool.remaining - count} 顆。`);
    }
    const result = await mode.applyLifeOperation("heal", amount, { poolCost: { key: pool.key, count } });
    if (!result.ok) return warn(result.message);
    globalScope.AppDialog.notify(`${label} ${roll?.equation || amount}。${globalScope.TabletopResolution.describeOwnHp(health.currentHp, true)}。剩 ${pool.remaining - count} 顆。`);
  }

  function isMonkBonusResourceAction(option) {
    return !option.userContent && option.sourceMode === "bonus" && option.resourceKey === "monk-focus-points";
  }

  function isResourceActionBlockedByIncapacitation(option) {
    if (option.classEffect && option.checkBonusOnly) return !globalScope.TabletopMode.canUseCheckBonus();
    return (option.requiresCapacity || option.classEffect || option.healingDie || option.restoreWith || isMonkBonusResourceAction(option))
      && globalScope.TabletopMode.isCharacterIncapacitated();
  }

  // 神聖火花先指向另一個生物，再依同一筆骰值選擇效果。擲完就已使用，後續只協助桌上結算。
  async function requestDivineSpark(spark, { trigger, message, canUse, spend }) {
    const { expression, dc, minimum, maximum, supreme } = spark;
    const beacon = !supreme && globalScope.TabletopCleric.isBeaconActive() ? globalScope.TabletopCleric.getBeaconName() : "";
    const dialog = globalScope.AppDialog;
    const dice = globalScope.DiceRoller;
    const auto = dice.isEnabled();
    const title = "神聖火花";
    const heal = amount => `目標恢復 ${amount} 點 HP。`;
    const choice = await dialog.showContent({
      title, trigger, cancelLabel: "取消", dismissOnBackdrop: false,
      message: `${message}\n先選 30 呎內你看得見的另一個生物，再擲 ${expression}，選擇治療或傷害。`
        + (beacon ? `\n目標有${beacon}的效果時，可免擲，直接治療 ${maximum} 點。` : ""),
      actions: [
        ...(supreme || beacon ? [{ label: beacon ? `治療 ${maximum} 點（免擲）` : `至高治療 ${maximum} 點（免擲）`, value: "heal" }] : []),
        { label: auto ? "擲骰後選擇" : "輸入骰值", value: "roll", intent: "primary" }
      ]
    });
    if (!choice) return;
    if (choice === "heal") {
      if (!spend()) return;
      const source = beacon || "至高治療";
      dice.recordFixedResult(maximum, "神聖火花｜" + source);
      return dialog.notify(source + "：" + heal(maximum), { tone: "success" });
    }
    if (!canUse()) return;
    const roll = auto ? dice.rollExpression(expression, { label: title, min: 0, notify: false }) : null;
    const amount = auto ? roll?.total : await dialog.requestNumber({
      title, trigger, message: `請手動擲 ${expression}，總值低於 0 時填 0。`, inputLabel: "手動擲骰總值",
      min: minimum, max: maximum, confirmLabel: "使用神聖火花"
    });
    if (!Number.isSafeInteger(amount)) {
      if (auto) dialog.notify("無法取得骰值，這次沒有消耗資源。", { tone: "warning" });
      return;
    }
    if (!spend()) return;
    const healing = supreme ? maximum : amount;
    const save = `體質豁免 DC ${dc}，失敗 ${amount} 點，成功 ${Math.floor(amount / 2)} 點。`;
    const result = await dialog.showContent({
      title, trigger, dismissOnBackdrop: false,
      message: `${roll?.equation || "手動擲骰總值 " + amount}。已消耗引導神力，選擇一種效果。若造成傷害，目標進行${save}`,
      actions: [
        { label: `${supreme ? "至高治療" : "治療"} ${healing} 點`, value: "heal" },
        ...(beacon ? [{ label: `治療 ${maximum} 點（${beacon}）`, value: "beacon" }] : []),
        { label: "光耀傷害", value: "光耀" }, { label: "黯蝕傷害", value: "黯蝕" }
      ]
    });
    if (result) dialog.notify(result === "heal" ? heal(healing) : result === "beacon" ? heal(maximum) : `${result}傷害：${save}`);
  }

  // 其他生物的 HP 由各玩家處理。分配給自己的部分和費用共用 HP 操作的復原紀錄。
  async function requestPreserveLife(total, { trigger, message, canUse, spend }, health, pool) {
    const { currentHp, maximumHp } = health;
    const known = currentHp !== null && maximumHp > 0;
    const half = Math.floor(maximumHp / 2);
    const limit = known ? Math.max(0, Math.min(total, half - currentHp)) : 0;
    const field = createElement("label", "tabletop-cast-form__field");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    for (let n = 0; n <= limit; n++) select.add(new Option(n ? `${n} 點（HP ${currentHp} → ${currentHp + n}）` : "不治療自己", String(n)));
    const other = createElement("p");
    other.setAttribute("aria-live", "polite");
    const update = () => { other.textContent = `可另分配給其他受創生物 ${total - Number(select.value)} 點。每人最多恢復到最大 HP 的一半（無條件捨去）。`; };
    select.addEventListener("change", update);
    update();
    field.append("分配給自己", select);
    const amount = await globalScope.AppDialog.showContent({
      title: "維持生命", trigger, cancelLabel: "取消", confirmLabel: "確認分配", dismissOnBackdrop: false,
      message: `${message}可在 30 呎內分配 ${total} 點治療。` + (known
        ? `你的 HP 為 ${currentHp}／${maximumHp}，最多可為自己恢復 ${limit} 點。` : "未設定目前或最大 HP，只能治療他人。"),
      renderContent(body) {
        if (limit > 0) body.appendChild(field);
        body.appendChild(other);
      },
      resolveConfirm: () => Number(select.value)
    });
    if (!Number.isInteger(amount) || amount < 0 || amount > limit) return;
    if (amount > 0) {
      if (!canUse()) return;
      const result = await globalScope.TabletopMode.applyLifeOperation("heal", amount, { poolCost: { key: pool.key, count: pool.cost } });
      if (!result.ok) return globalScope.AppDialog.notify(result.message, { tone: "warning" });
    } else if (!spend()) return;
    // 要照著請隊友更新 HP，用視窗留到玩家看完。
    void globalScope.TabletopResolution.showSummary([amount && `${globalScope.TabletopResolution.describeOwnHp(currentHp)}。`,
      total > amount && `其他受創生物共可分配 ${total - amount} 點，每人最多恢復到最大 HP 的一半。`], { title: "維持生命", trigger });
  }

  // 只列出已記在自己身上的法術。共用專注時可單獨解除自己的效果，不替隊友決定。
  function personalSpells(maximum) {
    const mode = globalScope.TabletopMode;
    const eligible = id => globalScope.SpellCatalog.getSpell(id)?.level <= maximum;
    const list = [...mode.getSelfSpellEffects(), ...mode.getPersistentSpellEffects()]
      .filter(item => item.active && eligible(item.spellId))
      .map(item => ({ name: item.name, end: item.end || (() => mode.setPersistentSpellEffect(item.spellId, false)) }));
    const cast = mode.getConcentrationCast();
    if (cast?.onSelf && cast.effectiveLevel <= maximum) {
      list.push({ name: globalScope.SpellCatalog.getDisplayName(cast.spellId), cast });
    }
    for (const state of mode.getStateDefinitions()) {
      if (state.grantedSpell && eligible(state.grantedSpell) && mode.getActiveStateRecord(state.id)?.choices?.["effect-target"] === "self") {
        list.push({ name: state.label, end: () => mode.endState(state.id) });
      }
    }
    return list;
  }

  async function requestAreaRestoration({ total, maxSpellLevel, note }, { trigger, message, canUse, spend }, pool) {
    const mode = globalScope.TabletopMode;
    const { currentHp, maximumHp } = mode.getLifeStatus();
    const ownLimit = currentHp === null || !maximumHp ? 0 : Math.max(0, Math.min(maximumHp - currentHp, total));
    const content = createElement("div", "tabletop-cast-form");
    const left = createElement("p", "tabletop-cast-form__hint");
    left.setAttribute("aria-live", "polite");
    const fields = [];
    const add = createElement("button", "tabletop-compact-button", "新增治療對象");
    add.type = "button";
    const spells = personalSpells(maxSpellLevel);
    const stop = createElement("input");
    const dispel = createElement("input");
    const cast = spells.find(entry => entry.cast)?.cast;
    const amount = field => field.input.valueAsNumber || 0;
    const sum = () => fields.reduce((value, field) => value + amount(field), 0);
    const valid = () => fields.every(field => field.input.validity.valid) && sum() <= total;
    function addField(max, self = false) {
      const label = createElement("label", "tabletop-cast-form__field");
      const input = createElement("input");
      input.type = "number";
      input.min = "0";
      input.max = String(max);
      input.inputMode = "numeric";
      input.dataset.stateTransient = "true";
      input.placeholder = "0";
      const name = self ? "自己" : "目標 " + (fields.length + (ownLimit ? 0 : 1));
      label.append(self ? name + "（最多 " + max + " 點）" : name, input);
      fields.push({ input, self, name });
      content.insertBefore(label, add);
      return input;
    }
    const ok = await globalScope.AppDialog.requestDecision({
      title: pool.label, trigger, message: message + "可分配最多 " + total + " 點治療，留空就不治療。", confirmLabel: "使用" + pool.label,
      cancelLabel: "取消", dismissOnBackdrop: false,
      renderContent(body, controls) {
        content.append(add, left);
        if (ownLimit) addField(ownLimit, true);
        addField(total);
        add.addEventListener("click", () => addField(total).focus());
        const checkbox = (input, text) => {
          const label = createElement("label", "tabletop-state-choices");
          input.type = "checkbox";
          input.dataset.stateTransient = "true";
          label.append(input, text);
          content.append(label);
          return label;
        };
        if (spells.length) {
          checkbox(dispel, "解除自己身上的法術（" + maxSpellLevel + " 環以下，含本環）");
          content.append(createElement("p", "tabletop-cast-form__hint",
            spells.map(item => item.name).join("、") + "。請先確認施放環階，升環超過上限時改用手動解除。"));
          if (cast) {
            const row = checkbox(stop, "一併停止專注（沒有其他目標時）");
            row.hidden = true;
            dispel.addEventListener("change", () => { row.hidden = !dispel.checked; });
          }
        }
        content.append(createElement("p", "", note));
        const update = () => {
          left.textContent = !valid() ? "請檢查整數、個人上限與治療總額。" : "還可分配 " + (total - sum()) + " 點。";
          controls.setConfirmDisabled?.(!valid());
        };
        content.addEventListener("input", update);
        update();
        body.append(content);
      }
    });
    if (!ok || !valid()) return;
    if (dispel.checked && (JSON.stringify(spells) !== JSON.stringify(personalSpells(maxSpellLevel)) || cast && cast !== mode.getConcentrationCast())) {
      return globalScope.AppDialog.notify("法術已變更，請重新確認。", { tone: "warning" });
    }
    const own = fields.find(field => field.self);
    if (own && amount(own)) {
      if (!canUse()) return;
      const result = await mode.applyLifeOperation("heal", amount(own), { poolCost: { key: pool.key, count: pool.cost } });
      if (!result.ok) return globalScope.AppDialog.notify(result.message, { tone: "warning" });
    } else if (!spend()) return;
    const lines = fields.filter(field => amount(field)).map(field => field.name + "恢復 " + amount(field) + " 點 HP。");
    if (dispel.checked) {
      for (const spell of spells) {
        if (spell.cast) {
          if (stop.checked) mode.stopConcentration();
          else mode.endConcentrationOnSelf(spell.cast, "已解除自己身上的法術。");
        } else spell.end();
      }
      lines.push("已解除" + spells.map(item => item.name).join("、") + "。");
    }
    lines.push(note, "其他選定目標身上的 " + maxSpellLevel + " 環以下法術一併結束。");
    await globalScope.TabletopResolution.showSummary(lines, { title: pool.label, trigger });
  }

  async function requestLayOnHands({ conditions, conditionCost }, { trigger, canUse }, pool) {
    const mode = globalScope.TabletopMode;
    const dialog = globalScope.AppDialog;
    const { currentHp, maximumHp } = mode.getLifeStatus();
    const known = currentHp !== null && maximumHp > 0;
    const target = globalScope.TabletopResolution.createHealingTargetControl([{ effect: { kind: "healing", target: "choice" } }]);
    const content = createElement("div", "tabletop-cast-form");
    const field = createElement("label", "tabletop-cast-form__field");
    const input = createElement("input");
    input.type = "number";
    input.inputMode = "numeric";
    input.min = "0";
    input.placeholder = "0";
    input.dataset.stateTransient = "true";
    field.append("治療點數", input);
    const choices = createElement("fieldset", "tabletop-cast-form__methods");
    const summary = createElement("div", "tabletop-cast-form__single");
    summary.setAttribute("aria-live", "polite");
    const error = createElement("div", "tabletop-cast-form__error");
    error.setAttribute("role", "alert");
    content.append(target.element, field, choices, summary, error);
    const self = () => target.read() === "self";
    const read = () => {
      const keys = Array.from(choices.querySelectorAll("input:checked"), box => box.value);
      const amount = Number(input.value);
      return { keys, amount, cost: amount + keys.length * conditionCost };
    };
    const update = () => {
      const { keys, amount, cost } = read();
      const available = pool.remaining - keys.length * conditionCost;
      const missing = self() ? (known ? Math.max(0, maximumHp - currentHp) : 0) : pool.remaining;
      input.max = String(Math.max(0, Math.min(missing, available)));
      const valid = Number.isSafeInteger(amount) && amount >= 0 && !input.validity.badInput;
      const hp = !self() ? "" : known ? `目前 HP ${currentHp}／${maximumHp}。` : "未設定目前或最大 HP，無法治療自己。";
      error.textContent = !valid ? "治療點數請填 0 或正整數。"
        : cost > pool.remaining ? `聖療剩餘 ${pool.remaining} 點，不足以消耗 ${cost} 點。`
        : amount > missing ? `最多可為自己恢復 ${missing} 點 HP。` : "";
      if (self() && !missing && choices.hidden) error.textContent = "沒有可移除的已勾選狀態。";
      summary.hidden = !target.read() || (Boolean(error.textContent) && !hp);
      summary.textContent = hp + (error.textContent ? "" : `消耗 ${cost} 點，剩餘 ${pool.remaining - cost} 點。`);
    };
    const showTarget = () => {
      input.value = "";
      choices.replaceChildren();
      const keys = conditions.filter(key => !self() || mode.getRemovableConditions([key]).length);
      field.hidden = !target.read();
      choices.hidden = !target.read() || !keys.length;
      const list = createElement("div", "tabletop-condition-options");
      choices.append(createElement("legend", "", `移除狀態（每種 ${conditionCost} 點）`), list);
      for (const key of keys) {
        const label = createElement("label", "tabletop-cast-form__choice");
        const box = createElement("input");
        box.type = "checkbox";
        box.value = key;
        box.dataset.stateTransient = "true";
        label.append(box, globalScope.getDndCondition(key).zh);
        list.append(label);
      }
      update();
    };
    target.element.addEventListener("change", showTarget);
    input.addEventListener("input", update);
    choices.addEventListener("change", update);
    showTarget();
    const result = await dialog.showContent({
      title: "聖療", trigger, content, initialFocus: "content", cancelLabel: "取消", confirmLabel: "使用聖療", dismissOnBackdrop: false,
      message: `用附贈動作觸碰 1 個生物，可以治療、移除狀態，或兩者一起。聖療剩 ${pool.remaining}／${pool.maximum} 點。\n這回合施放過斬技，就不能再用聖療。`,
      resolveConfirm() {
        update();
        const selection = read();
        if (!target.read()) error.textContent = "請先選擇治療對象。";
        else if (!error.textContent && !selection.cost) error.textContent = "請填入治療點數或勾選要移除的狀態。";
        if (!error.textContent) return { ...selection, own: self() };
        (target.read() ? input : target).focus();
        return false;
      }
    });
    if (!result || !canUse()) return;
    const { own, amount, keys, cost } = result;
    if (own) {
      const applied = await mode.applyLifeOperation("heal", amount, { poolCost: { key: pool.key, count: cost, endConditions: keys } });
      if (!applied.ok) return dialog.notify(applied.message, { tone: "warning" });
    } else if (!mode.setBuiltInResourceSpent(pool.key, pool.maximum - pool.remaining + cost, pool.maximum)) {
      return dialog.notify("未能消耗聖療，請重新確認。", { tone: "warning" });
    }
    const removed = keys.map(key => globalScope.getDndCondition(key).zh).join("、");
    const details = own ? [amount && globalScope.TabletopResolution.describeOwnHp(currentHp), removed && `已移除${removed}`]
      : ["請目標" + [amount && `恢復 ${amount} 點 HP`, removed && "移除" + removed].filter(Boolean).join("、")];
    dialog.notify(`${details.filter(Boolean).join("。")}。聖療剩餘 ${pool.remaining - cost} 點。`, { tone: "success" });
  }

  // 儀式完成才恢復，次數與法術位一起扣補。確認期間法術位有變動就不扣。
  async function requestPactSlotRecovery(option, resource, spend, trigger, readAction) {
    const { slots, count } = resource.pactSlots;
    const snapshot = pool => pool && JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id, pool.remaining, pool.pactSlots]);
    const before = snapshot(resource);
    const available = slots.available.length;
    const title = option.label.replace(/^等級\s*\d+\s*[：:]\s*/u, "");
    if (!await globalScope.AppDialog.requestDecision({
      title: `使用${title}`, trigger, cancelLabel: "取消", confirmLabel: "完成儀式",
      message: `${spend}。進行 1 分鐘的儀式，結束時恢復 ${count} 個 ${slots.level} 環契約法術位（${available} → ${available + count}）。`
    })) return;
    const current = readAction();
    const pool = current && getActionResourceState(current);
    if (snapshot(pool) !== before || isResourceActionBlockedByIncapacitation(current)
      || !globalScope.TabletopWarlock.recoverSlots(current.pactSlotLimit, () => Boolean(consumeActionResource(current, { deferUpdate: true })))) {
      return globalScope.AppDialog.notify("角色或資源已變更，這次沒有消耗資源。", { tone: "warning" });
    }
    await globalScope.TabletopWarlock.patron?.afterRecovery(trigger);
    globalScope.AppDialog.notify(`已恢復 ${count} 個 ${slots.level} 環契約法術位。`, { tone: "success" });
  }

  async function requestActionResourceUse(option, trigger, readCurrentOption = null) {
    if (option.resolutionUnavailable || isResourceActionBlockedByIncapacitation(option)) return;
    if (option.classEffect || option.resolution?.length || getActionResolution(option)?.length) return requestActionResolutionUse(option, trigger, readCurrentOption);
    const resource = getActionResourceState(option);
    if (!resource || resource.unavailable || resource.remaining < resource.cost || typeof globalScope.AppDialog?.requestDecision !== "function") return;
    // 自訂內容的按鈕有骰式時，確認文字先寫出會擲什麼；扣成功之後才擲。
    // 精簡寫法（規劃 21.18，全站的「使用能力」一致）：「消耗 2 點專注點（6 → 4），擲 1d8+6。」；擲不了時「…；沒有法術命中加值，不會擲骰。」
    const describeDice = action => action.userContent && action.dice ? globalScope.UserContent?.describeActionDice?.(action) || null : null;
    const userDice = describeDice(option);
    const diceError = actionDiceError(option, userDice);
    if (diceError) {
      globalScope.AppDialog.notify(diceError, { tone: "warning" });
      return;
    }
    const openedMode = currentMode;
    // 只有對應同一特性、狀態與資源的歸零反應才顯示其他目標的 HP。
    const targetHp = (action, pool) => {
      if (action.sourceMode !== "reaction" || action.userContent || !action.while || action.while !== action.featureId) return null;
      const state = globalScope.TabletopMode.getStateDefinitions().find(item => item.id === action.while);
      const rule = state?.zeroHpReaction;
      if (rule?.hitPoints !== "level" || rule.label !== action.label || rule.resource !== pool.key) return null;
      return getClassEntry(state.owner.classId, { blank: 0 })?.level;
    };
    const removable = action => action.endConditions && globalScope.TabletopMode.getRemovableConditions(action.endConditions);
    const conditions = removable(option);
    if (conditions && !conditions.length) return;
    const actionToken = (action, pool, dice) => JSON.stringify([globalScope.WorkspaceCharacters?.getActive?.()?.id,
      removable(action), action.divineSpark, action.divineSpark && globalScope.DiceRoller.isEnabled(),
      action.wish, action.wish && globalScope.DiceRoller.isEnabled(),
      action.preserveLife, action.areaRestoration, (action.areaRestoration || action.preserveLife || action.layOnHands) && globalScope.TabletopMode.getLifeStatus(),
      action.layOnHands, action.layOnHands && globalScope.TabletopMode.getRemovableConditions(action.layOnHands.conditions),
      action.turnUndead, action.key, action.label, action.while, action.dice, action.description, pool.maximum,
      pool.key, pool.label, pool.points, pool.remaining, pool.cost, dice?.ok, dice?.text, targetHp(action, pool)]);
    // 選項庫與超魔法的小卡有自己的資格預檢，沒有正常動作清單的 preferenceKey。
    const recheckOption = option.preferenceKey && (option.source === "種族" || option.userContent || option.wish
      || isMonkBonusResourceAction(option)
      || option.requiresCapacity || option.while || option.restoreWith || option.endConditions || openedMode === "favorites");
    const expected = recheckOption || readCurrentOption ? actionToken(option, resource, userDice) : null;
    const readAction = readCurrentOption || (() => getModeOptionSet(openedMode).visible.find(action => action.preferenceKey === option.preferenceKey));
    const title = option.label.replace(/^等級\s*\d+\s*[：:]\s*/u, "");
    const cost = `${formatResourceCost(resource)}（${resource.remaining} → ${resource.remaining - resource.cost}）`;
    const spend = `消耗 ${cost}`;
    if (option.pactSlotLimit) return requestPactSlotRecovery(option, resource, spend, trigger, readAction);
    if (option.divineSpark || option.preserveLife || option.layOnHands || option.areaRestoration) {
      const key = option.preferenceKey;
      if (!expected || runningActions.has(key)) return;
      const check = consume => {
        const current = readAction();
        const pool = current && getActionResourceState(current);
        if (pool && !isResourceActionBlockedByIncapacitation(current) && actionToken(current, pool, null) === expected
          && (!consume || consumeActionResource(current))) return true;
        globalScope.AppDialog.notify("角色或資源已變更，這次沒有消耗資源。", { tone: "warning" });
        return false;
      };
      const pending = { trigger, message: spend + "。", canUse: () => check(false), spend: () => check(true) };
      runningActions.add(key);
      try {
        if (option.divineSpark) await requestDivineSpark(option.divineSpark, pending);
        else if (option.areaRestoration) await requestAreaRestoration(option.areaRestoration, pending, resource);
        else if (option.layOnHands) await requestLayOnHands(option.layOnHands, pending, resource);
        else await requestPreserveLife(option.preserveLife, pending, globalScope.TabletopMode.getLifeStatus(), resource);
      } finally {
        runningActions.delete(key);
      }
      return;
    }
    const recovery = resource.restoresRage;
    const hp = targetHp(option, resource);
    // 激勵骰交給對方保管，用法在確認視窗列出，玩家可以直接唸給隊友聽。
    const inspirationDie = isGivingInspiration(option) && globalScope.TabletopBard?.getInspirationSides();
    const variant = option.restoreWith || option.resourceMaxCost ? "resource-action-" + option.key : undefined;
    if (variant) globalScope.AppDialog.dismissToasts({ variant });
    const manualWish = option.wish && !globalScope.DiceRoller.isEnabled();
    // 效果由玩家照法術說明處理，消耗前先讓玩家讀完。
    if (option.wish && !await globalScope.AppDialog.showContent({
      title: "施放祈願術", trigger, cancelLabel: "取消", confirmLabel: "施放祈願術", dismissOnBackdrop: false,
      message: `${spend}。施放後擲 2d4，決定要完成幾次長休才能再用神聖干預。`,
      content: globalScope.TabletopSpells.createSpellDescriptionView(globalScope.SpellCatalog.getSpell("wish"))
    })) return;
    const confirmed = manualWish ? await globalScope.AppDialog.requestNumber({
      title: "施放祈願術", trigger, min: 2, max: 8, inputLabel: "2d4 總值",
      message: "請手動擲 2d4，填入總值。",
      cancelLabel: "取消", confirmLabel: "確定施放"
    }) : option.wish ? true : await globalScope.AppDialog.requestDecision({
      title: recovery ? "使用持久狂暴？" : inspirationDie ? "給予激勵" : option.turnUndead ? title : `使用${title}`,
      message: recovery ? `狂暴次數會從 ${recovery.remaining} 次恢復到 ${recovery.maximum} 次。長休後才能再用持久狂暴。`
        : option.featureId === "fighter-action-surge" ? `${spend}。在你的回合多執行 1 個動作，不能是魔法動作。${resource.maximum > 1 ? "每回合最多 1 次。" : ""}`
        : option.cancelRollMode ? spend + "，使用反應。請對方只擲 1 顆 d20。"
        : conditions ? `${spend}，解除${conditions.join("、")}。`
        : option.turnUndead ? `${spend}。\n${globalScope.TabletopCleric.turnUndeadSave(option.turnUndead)}失敗會恐慌並失能 1 分鐘。`
        : inspirationDie ? `消耗 1 次激勵（${resource.remaining} → ${resource.remaining - 1}），給另一個生物 1 顆 d${inspirationDie}。\n告訴對方：1 小時內，檢定、攻擊或豁免失敗時，可以擲這顆骰加上去，擲過就用掉。`
        : hp ? `對其他生物使用${option.label}，消耗反應動作與 ${cost}。請對方將 HP 改為 ${hp}。`
        : `${spend}${userDice ? `${userDice.ok ? "，" : "；"}${userDice.text}` : ""}。`,
      cancelLabel: "取消",
      confirmLabel: recovery ? "恢復狂暴次數" : inspirationDie ? "給予激勵" : hp ? "使用" + option.label : "使用能力",
      dismissOnBackdrop: false,
      trigger
    });
    if (!confirmed) return;

    let canSpend = true;
    if (expected) {
      const currentOption = readAction();
      const currentResource = currentOption && getActionResourceState(currentOption);
      canSpend = Boolean(currentResource && currentResource.remaining >= currentResource.cost);
      if (!currentOption || currentOption.resolutionUnavailable || isResourceActionBlockedByIncapacitation(currentOption)
        || (canSpend && actionToken(currentOption, currentResource, describeDice(currentOption)) !== expected)) {
        globalScope.AppDialog?.notify("能力已變更或不再可用。這次沒有消耗資源，也沒有擲骰。", { tone: "warning", variant });
        renderActionPanel(currentMode);
        return;
      }
      option = currentOption;
    }

    if (conditions) {
      const ended = canSpend && globalScope.TabletopMode.spendToEndConditions(option.endConditions, resource);
      globalScope.AppDialog.notify(ended ? `已解除${conditions.join("、")}，${resource.label}剩餘 ${resource.remaining - 1}/${resource.maximum}。`
        : "狀態或資源已變更，未消耗任何次數。", { tone: ended ? "success" : "warning" });
      return;
    }

    // 先取得長休次數，再一起發布神聖干預的消耗和等待紀錄。
    if (option.wish) {
      const lockout = canSpend && getCharacterResourceSpecs().find(spec => spec.key === "cleric-greater-divine-intervention");
      const total = lockout && (manualWish ? confirmed
        : globalScope.DiceRoller.rollExpression("2d4", { label: "高等神聖干預：等待的長休次數", notify: false })?.total);
      if (!Number.isInteger(total) || total < 2 || total > lockout.maximum || !consumeActionResource(option, { deferUpdate: true })) {
        globalScope.AppDialog.notify("未能確認資源或長休次數，未消耗神聖干預。", { tone: "warning" });
        return;
      }
      globalScope.TabletopMode.setBuiltInResourceSpent(lockout.key, total, lockout.maximum);
      globalScope.AppDialog.notify(`已施放祈願術，須完成 ${total} 次長休才能再次使用神聖干預。`, { tone: "success" });
      return;
    }
    // 扣用與回補一起發布。專注點已滿時回補不會觸發更新，改由扣用本身發布。
    const restoreKey = option.resourceKey === "barbarian-persistent-rage" ? "barbarian-rage" : "";
    const pool = restoreKey && getCharacterResourceSpecs().find(spec => spec.key === restoreKey);
    const deferUpdate = Boolean(pool && globalScope.TabletopMode.getBuiltInResourceSpent(pool.key));
    const remainingResource = canSpend && (!restoreKey || pool) ? consumeActionResource(option, { deferUpdate }) : null;
    if (!remainingResource) {
      const reason = recovery && getActionResourceState(option)?.unavailable;
      globalScope.AppDialog?.notify(reason ? reason + "這次沒有消耗次數。" : "資源已變更或已耗盡，未消耗任何次數。", { tone: "error" });
      renderActionPanel(currentMode);
      return;
    }
    if (deferUpdate) globalScope.TabletopMode.setBuiltInResourceSpent(pool.key, 0, pool.maximum);
    if (option.turnUndead) {
      renderActionPanel(currentMode);
      await globalScope.TabletopCleric.showTurnUndead(option.turnUndead, `已${spend}。`, trigger);
      return;
    }
    const attacks = globalScope.TabletopMode.getAttackCounts().regular;
    globalScope.AppDialog?.notify(
      recovery ? `狂暴已恢復至 ${pool.maximum}/${pool.maximum} 次。長休後可再用持久狂暴。`
        : option.cancelRollMode ? `這次只擲 1 顆 d20。${remainingResource.label}剩 ${remainingResource.remaining} 次。`
        : inspirationDie ? `對方獲得 1 顆 d${inspirationDie} 激勵骰。你的激勵剩 ${remainingResource.remaining}／${remainingResource.maximum} 次。`
        : option.featureId === "fighter-action-surge" ? `動作如潮剩餘 ${remainingResource.remaining}/${remainingResource.maximum}。現在可多執行 1 個動作，例如攻擊動作${attacks > 1 ? `（可攻擊 ${attacks} 次）` : ""}，但不能是魔法動作。`
        : `已使用${title}；${remainingResource.label}剩餘 ${remainingResource.remaining}/${remainingResource.maximum}。`,
      { tone: "success", variant }
    );
    if (userDice) globalScope.UserContent.rollUserDice(option.dice, option.label, option);
    renderActionPanel(currentMode);
  }

  function appendCraftingAction(description, featureId) {
    const feature = (globalScope.UserContent?.getCraftingFeatures?.() || []).find(item => item.featureId === featureId);
    if (!feature) return;
    if (!feature.options.length) {
      description.append(createElement("p", "", "還沒有可製作的方案。請在職業能力中選擇方案。"));
      return;
    }
    description.append(createTabletopActionArea({
      primary: { label: "製作成品", run: trigger => openCraftingDialog(featureId, trigger) }
    }));
  }

  async function openCraftingDialog(featureId, trigger) {
    if (globalScope.SHARE_MODE === true) return;
    const feature = (globalScope.UserContent?.getCraftingFeatures?.() || []).find(item => item.featureId === featureId);
    if (!feature?.options.length) return;
    const toastVariant = "crafted-item-created";
    globalScope.AppDialog.dismissToasts?.({ variant: toastVariant });
    const mode = globalScope.TabletopMode;
    const inventory = globalScope.Inventory;
    const entries = inventory.entries();
    const owned = entries.filter(entry => entry.crafted?.featureId === featureId);
    const atLimit = owned.length === feature.limit;
    const content = createElement("div", "tabletop-rest-dialog");
    content.append(createElement("p", "", `${feature.className}・${feature.featureName}`),
      createElement("p", "", `目前成品 ${owned.length}／上限 ${feature.limit} 件`));
    const scheme = document.createElement("select");
    scheme.dataset.stateTransient = "true";
    scheme.setAttribute("aria-label", "方案");
    feature.options.forEach(option => {
      scheme.add(new Option(`${option.name}・${option.templateName}${option.available ? "" : "（找不到模板）"}`, option.optionId));
    });
    scheme.value = (feature.options.find(option => option.available) || feature.options[0]).optionId;
    const schemeLabel = createElement("label", "", "方案 ");
    schemeLabel.append(scheme);
    content.append(schemeLabel, createElement("p", "", feature.expiry === "nextLongRest" ? "下次長休時消失。" : "長休不移除。"));
    const replace = document.createElement("select");
    replace.dataset.stateTransient = "true";
    replace.setAttribute("aria-label", "要替換的成品");
    if (atLimit) {
      replace.add(new Option("請選擇", ""));
      owned.forEach((entry, index) => replace.add(new Option(`第 ${index + 1} 件　${mode.describeCraftedItem(entry, entries)}`, entry.uid)));
      const replaceLabel = createElement("label", "", "要替換的成品 ");
      replaceLabel.append(replace);
      content.append(createElement("p", "", `已達上限（${feature.limit} 件）。請選擇要替換的成品。`), replaceLabel);
    }
    const preview = createElement("div", "");
    preview.setAttribute("role", "status");
    const error = createElement("p", "tabletop-field-error");
    error.setAttribute("role", "alert");
    content.append(preview, error);
    let expected;
    function renderPreview() {
      expected = mode.getCraftingPreview(featureId, scheme.value, replace.value);
      error.textContent = "";
      preview.replaceChildren();
      if (!expected.ok) {
        if (!(atLimit && !replace.value)) preview.append(createElement("p", "", expected.reason));
        return;
      }
      for (const item of mode.describeCraftedRemoval(expected.plan)) {
        preview.append(createElement("p", "", `移除 ${item.label}。`));
        item.contents.forEach(text => preview.append(createElement("p", "", `${text}。`)));
      }
      preview.append(createElement("p", "", `加入 ${inventory.getLabel(expected.plan.created)} ×1。`));
    }
    scheme.addEventListener("change", renderPreview);
    replace.addEventListener("change", renderPreview);
    renderPreview();
    const result = await globalScope.AppDialog.showContent({
      title: "製作成品", content, trigger, cancelLabel: "取消", confirmLabel: atLimit ? "替換並製作" : "製作",
      initialFocus: "cancel", dismissOnBackdrop: false,
      async resolveConfirm() {
        const committed = expected.ok ? await mode.commitCraftingItem(featureId, scheme.value, replace.value, expected.token) : expected;
        if (!committed.ok) {
          error.textContent = committed.reason;
          return false;
        }
        return committed;
      }
    });
    if (result?.ok) globalScope.AppDialog.notify(`已製作${inventory.getLabel(result.item)}，放入物品欄。`, { tone: "success", variant: toastVariant });
  }

  function appendInventoryOperationChoice(content, name) {
    const label = createElement("label", "tabletop-cast-form__field");
    const select = document.createElement("select");
    select.dataset.stateTransient = "true";
    select.setAttribute("aria-label", name);
    label.append(createElement("span", "", name), select);
    content.append(label);
    return select;
  }

  function setInventoryOperationChoices(select, options) {
    select.replaceChildren(new Option("請選擇", ""), ...options);
    select.disabled = !options.length;
  }

  async function openAlchemyDialog(featureId, trigger, notice = "") {
    const mode = globalScope.TabletopMode;
    const context = mode.getAlchemyContext(featureId);
    const variant = "alchemy-prepared";
    globalScope.AppDialog.dismissToasts?.({ variant });
    if (!context) {
      if (notice) globalScope.AppDialog.notify(notice, { tone: "warning", passive: true, variant });
      return;
    }
    const content = createElement("div", "tabletop-cast-form");
    const recipe = appendInventoryOperationChoice(content, "方案");
    const slot = appendInventoryOperationChoice(content, "法術位");
    setInventoryOperationChoices(recipe, context.options.map(option => new Option(`${option.name}・${option.templateName}`, option.optionId)));
    setInventoryOperationChoices(slot, context.slots.map(option => new Option(`${option.label}（剩 ${option.remaining} 格）`, option.id)));
    if (context.excludesMissing) content.append(createElement("p", "tabletop-field-help", "找不到模板的方案不會參與本次調製。"));
    const summary = createElement("div");
    summary.setAttribute("role", "status");
    const error = createElement("p", "tabletop-field-error", notice);
    error.setAttribute("role", "alert");
    content.append(summary, error);
    let preview;
    let dialog;
    function render() {
      preview = mode.getAlchemyPreview(context, recipe.value, slot.value);
      dialog.setConfirmDisabled(!preview.ok);
      summary.replaceChildren();
      if (!preview.ok) { summary.textContent = preview.reason; return; }
      summary.append(createElement("p", "", `消耗${preview.slot.label}法術位 1 格，將${preview.label} ×1 放入物品欄。`));
      if (context.feature.expiry === "nextLongRest") summary.append(createElement("p", "", "這瓶會在下次長休時消失。"));
    }
    [recipe, slot].forEach(input => input.addEventListener("change", () => { error.textContent = ""; render(); }));
    const pending = globalScope.AppDialog.showContent({ title: "指定調製", trigger, initialFocus: "cancel", dismissOnBackdrop: false,
      cancelLabel: "取消", confirmLabel: "調製", confirmDisabled: true,
      renderContent(body, controls) { dialog = controls; body.append(content); },
      async resolveConfirm() {
        if (!preview?.ok) return false;
        const result = await mode.commitAlchemy(featureId, recipe.value, slot.value, preview.token);
        if (result.ok || result.stale) return result;
        error.textContent = result.reason;
        return false;
      }
    });
    render();
    const result = await pending;
    if (result?.stale) await openAlchemyDialog(featureId, trigger, result.reason);
    else if (result?.ok) globalScope.AppDialog.notify(`已消耗${result.slot.label}法術位 1 格，調製${result.label}並放入物品欄。`,
      { tone: "success", passive: true, variant });
  }

  async function openChargeConversionDialog(featureId, trigger) {
    const mode = globalScope.TabletopMode;
    let context = mode.getChargeConversionContext(featureId);
    if (!context) return;
    const variant = "crafted-item-charge";
    globalScope.AppDialog.dismissToasts?.({ variant });

    const content = createElement("div", "tabletop-cast-form");
    const item = appendInventoryOperationChoice(content, "成品");
    const pool = appendInventoryOperationChoice(content, "充能池");
    const slot = appendInventoryOperationChoice(content, "法術位");
    const status = createElement("p");
    status.setAttribute("role", "status");
    const error = createElement("p", "tabletop-field-error");
    error.setAttribute("role", "alert");
    content.append(status, error);
    let dialog;
    let expected;

    function updatePools() {
      const target = context?.targets.find(choice => choice.entry.uid === item.value);
      setInventoryOperationChoices(pool, (target?.pools || []).map(option => new Option(`${option.label}（${option.left}／${option.max}）`, option.id)));
    }
    function updatePreview() {
      expected = mode.getChargeConversionPreview(context, item.value, pool.value, slot.value);
      dialog.setActionDisabled(1, !expected.ok);
      if (expected.ok) {
        status.textContent = `消耗${expected.slot.label}法術位 1 格。${describeChargeIncrease(expected)}（上限 ${expected.pool.max}）。`;
      } else {
        status.textContent = context && (!context.targets.length || !context.slots.length || item.value) ? expected.reason : "";
      }
    }
    function resetChoices() {
      setInventoryOperationChoices(item, (context?.targets || []).map(option => new Option(option.label, option.entry.uid)));
      setInventoryOperationChoices(slot, (context?.slots || []).map(option => new Option(`${option.label}（剩 ${option.remaining} 格）`, option.id)));
      updatePools();
      updatePreview();
    }
    function changeSelection(event) {
      if (event.currentTarget === item) updatePools();
      error.textContent = "";
      updatePreview();
    }
    [item, pool, slot].forEach(select => select.addEventListener("change", changeSelection));

    const pending = globalScope.AppDialog.showContent({
      title: "補充成品充能", trigger, initialFocus: "cancel", dismissOnBackdrop: false,
      renderContent(body, controls) { dialog = controls; body.append(content); },
      actions: [{ label: "取消", value: false }, {
        label: "補充充能", intent: "primary", disabled: true,
        async resolve() {
          if (!expected?.ok) return false;
          const committed = await mode.commitChargeConversion(featureId, item.value, pool.value, slot.value, expected.token);
          if (committed.ok) return committed;
          if (committed.stale) {
            context = mode.getChargeConversionContext(featureId);
            resetChoices();
            queueMicrotask(() => item.focus());
          }
          error.textContent = committed.reason;
          return false;
        }
      }]
    });
    resetChoices();
    const result = await pending;
    if (result?.ok) globalScope.AppDialog.notify(`已消耗${result.slot.label}法術位 1 格，${describeChargeIncrease(result)}。`, { tone: "success", variant });

    function describeChargeIncrease({ target, pool: usedPool, after }) {
      const noun = usedPool.label.endsWith("充能") ? usedPool.label : `${usedPool.label}充能`;
      return `${target.shortLabel}的${noun}由 ${usedPool.left} 增至 ${after}`;
    }
  }

  async function openSpellStorageDialog(featureId, trigger) {
    const mode = globalScope.TabletopMode;
    let context = mode.getSpellStorageContext(featureId);
    if (!context) return;
    const variant = "item-spell-stored";
    globalScope.AppDialog.dismissToasts?.({ variant });
    const content = createElement("div", "tabletop-cast-form");
    const spell = appendInventoryOperationChoice(content, "法術");
    const item = appendInventoryOperationChoice(content, "物品");
    const hint = createElement("p", "tabletop-field-help", "普通物品須為單件；堆疊物品請先到物品欄拆成一件。");
    item.parentElement.append(hint);
    const summary = createElement("div");
    summary.setAttribute("role", "status");
    const error = createElement("p", "tabletop-field-error");
    error.setAttribute("role", "alert");
    content.append(summary, error);
    let dialog;
    let expected;

    function updatePreview() {
      expected = mode.getSpellStoragePreview(context, spell.value, item.value);
      dialog.setActionDisabled(1, !expected.ok);
      dialog.setActionLabel(1, expected.previous ? "覆寫並存入" : "存入法術");
      summary.replaceChildren();
      if (!expected.ok) {
        if (context) summary.textContent = expected.reason;
        return;
      }
      const { spell: choice, target, previous, previousName, record } = expected;
      const { saveDc, attackBonus } = record.stats;
      const details = [`可施放 ${record.maxUses} 次`];
      if (Number.isInteger(attackBonus)) details.unshift(`法術攻擊加值 ${attackBonus >= 0 ? "+" : ""}${attackBonus}`);
      if (Number.isInteger(saveDc)) details.unshift(`豁免 DC ${saveDc}`);
      summary.append(createElement("p", "", `將${choice.sourceLabel}的${choice.name}（${record.level} 環）存入${target.shortLabel}。`),
        createElement("p", "", `${details.join("、")}。存入不消耗法術位。`));
      if (previous) {
        const warning = createElement("strong", "", `覆寫後，${previousName}及剩餘 ${previous.maxUses - (previous.used || 0)} 次施放會消失。`);
        summary.append(warning);
      }
    }
    function resetChoices() {
      hint.hidden = context?.feature.target !== "weaponOrFocus";
      setInventoryOperationChoices(spell, (context?.spells || []).map(choice => new Option(choice.label, choice.key)));
      setInventoryOperationChoices(item, (context?.targets || []).map(target => new Option(target.label, target.entry.uid)));
      updatePreview();
    }
    [spell, item].forEach(select => select.addEventListener("change", () => { error.textContent = ""; updatePreview(); }));

    const pending = globalScope.AppDialog.showContent({
      title: "將法術存入物品", trigger, initialFocus: "cancel", dismissOnBackdrop: false,
      renderContent(body, controls) { dialog = controls; body.append(content); },
      actions: [{ label: "取消", value: false }, {
        label: "存入法術", intent: "primary", disabled: true,
        async resolve() {
          if (!expected?.ok) return false;
          const committed = await mode.commitSpellStorage(featureId, spell.value, item.value, expected.token);
          if (committed.ok) return committed;
          if (committed.stale) {
            context = mode.getSpellStorageContext(featureId);
            resetChoices();
            queueMicrotask(() => spell.focus());
          }
          error.textContent = committed.reason;
          return false;
        }
      }]
    });
    resetChoices();
    const result = await pending;
    if (result?.ok) globalScope.AppDialog.notify(`已將${result.spell.name}存入${result.target.shortLabel}，可施放 ${result.record.maxUses} 次。`,
      { tone: "success", variant, passive: true });
  }

  async function openArmorModeDialog(featureId, trigger) {
    const mode = globalScope.TabletopMode;
    let context = mode.getArmorModeContext(featureId);
    if (!context) return;
    const content = createElement("div", "tabletop-cast-form");
    const current = createElement("div");
    content.append(current);
    const option = appendInventoryOperationChoice(content, "護甲模式");
    const summary = createElement("div");
    summary.setAttribute("role", "status");
    const error = createElement("p", "tabletop-field-error");
    error.setAttribute("role", "alert");
    content.append(summary, error);
    let dialog;

    function renderSummary() {
      const selected = context?.canChoose && context.feature.modes.find(item => item.id === option.value);
      dialog.setActionDisabled(1, !selected);
      summary.replaceChildren();
      if (!selected) {
        if (context?.canChoose) summary.textContent = "請選擇護甲模式。";
        return;
      }
      if (selected.detail) summary.append(createElement("p", "", selected.detail));
      if (selected.effects?.length) summary.append(createElement("p", "", selected.effects.join("、")));
      summary.append(createElement("p", "", `確認後將${selected.name}綁定至${context.armor.label}。脫下時效果暫停，重新穿上同一件後恢復。`));
    }
    function renderContext() {
      current.replaceChildren();
      if (context?.armor) current.append(createElement("p", "", `目前穿戴的護甲 ${context.armor.label}`));
      if (context?.previousLabel && context.oldMode) {
        current.append(createElement("p", "", `${context.previousLabel}・${context.oldMode.name}`));
        if (context.modeActive && context.oldMode.effects?.length) current.append(createElement("p", "", context.oldMode.effects.join("、")));
      }
      if (context?.message) current.append(createElement("p", "", context.message));
      option.parentElement.hidden = !context?.canChoose;
      setInventoryOperationChoices(option, context?.canChoose ? context.feature.modes.map(item => new Option(item.name, item.id)) : []);
      renderSummary();
    }
    option.addEventListener("change", () => { error.textContent = ""; renderSummary(); });
    const pending = globalScope.AppDialog.showContent({
      title: "設定護甲模式", trigger, initialFocus: "cancel", dismissOnBackdrop: false,
      renderContent(body, controls) { dialog = controls; body.append(content); },
      actions: [{ label: context.canChoose ? "取消" : "關閉", value: false }, {
        label: "設定模式", intent: "primary", disabled: true,
        async resolve() {
          if (!context?.canChoose) return false;
          const result = await mode.commitArmorMode(featureId, option.value, JSON.stringify(context));
          if (result.ok) return result;
          context = mode.getArmorModeContext(featureId);
          if (!context?.canChoose) dialog.setActionLabel(0, "關閉");
          renderContext();
          error.textContent = result.reason;
          return false;
        }
      }]
    });
    renderContext();
    const result = await pending;
    if (result?.ok) globalScope.AppDialog.notify(`已將${result.mode}設定於${result.armor}。`, { tone: "success", passive: true });
  }

  async function loadClassEntityTemplates() {
    globalScope.AppDialog.dismissToasts?.({ variant: CLASS_ENTITY_TOAST });
    try { await globalScope.BestiaryCatalog?.load?.(); }
    catch (_error) { /* 已載入或自創的生物仍可查看。 */ }
  }

  function classEntityModifier(bonus) {
    return bonus < 0 ? `− ${Math.abs(bonus)}` : `＋ ${bonus}`;
  }

  function classEntityGrowthText(detail) {
    if (!detail) return "";
    const changes = [
      detail.hpBonus ? `最大 HP ${detail.baseHp} ${classEntityModifier(detail.hpBonus)}` : "",
      detail.armorBonus ? `護甲等級 ${detail.baseArmor} ${classEntityModifier(detail.armorBonus)}` : ""
    ].filter(Boolean);
    return changes.length ? `${changes.join("，")}（${detail.className}的成長加值）。` : "";
  }

  function classEntityUsesText(entity) {
    return Number.isInteger(entity.commandLimit)
      ? `指揮次數：剩 ${entity.remainingUses}／上限 ${entity.commandLimit}`
      : "指揮次數：不限";
  }

  async function openClassEntityDeployment(featureId, trigger, notice = "") {
    await loadClassEntityTemplates();
    const mode = globalScope.TabletopMode;
    const context = mode.getClassEntityContext(featureId, "deploy");
    if (!context) {
      if (notice) globalScope.AppDialog.notify(notice, { tone: "warning", passive: true, variant: CLASS_ENTITY_TOAST });
      return;
    }
    const content = createElement("div", "tabletop-cast-form");
    const { feature, name, template, units, resource, message } = context;
    const { summon, noun, unit, deployed } = classEntityWords(feature.kind);
    const title = `${summon}${noun}`;
    const maximum = context.maximum ?? template?.hpAverage;
    content.append(createElement("p", "", `${feature.className}・${feature.featureName}`),
      createElement("p", "", `目前 ${units.length}／上限 ${feature.limit} ${unit}`));
    if (name && template) {
      const armor = feature.kind === "companion" ? `，護甲等級 ${context.armorClass ?? "—"}` : "";
      content.append(createElement("p", "", `${summon} 1 ${unit}${name}，HP ${maximum}／${maximum}${armor}。${resource.text}`));
      const growth = classEntityGrowthText(context.growthDetail);
      if (growth) content.append(createElement("p", "tabletop-field-help", growth));
    }
    if (message && message !== resource.text) content.append(createElement("p", "", message));
    const error = createElement("p", "tabletop-field-error", notice);
    error.setAttribute("role", "alert");
    content.append(error);
    const result = await globalScope.AppDialog.showContent({ title, content, trigger,
      initialFocus: "cancel", dismissOnBackdrop: false, cancelLabel: "取消", confirmLabel: title, confirmDisabled: Boolean(message),
      async resolveConfirm() {
        const committed = await mode.commitClassEntityDeployment(featureId, JSON.stringify(context), feature.kind);
        if (committed.ok || committed.stale) return committed;
        error.textContent = committed.reason;
        return false;
      }
    });
    if (result?.stale) await openClassEntityDeployment(featureId, trigger, result.reason);
    else if (result?.ok) globalScope.AppDialog.notify(`${deployed}${result.title}。`, { tone: "success", passive: true, variant: CLASS_ENTITY_TOAST });
  }

  async function openClassEntityRoster(kind, trigger) {
    await loadClassEntityTemplates();
    const mode = globalScope.TabletopMode;
    const readonly = globalScope.SHARE_MODE === true;
    const companion = kind === "companion";
    const { noun, unit, deployed } = classEntityWords(kind);
    const content = createElement("div", "tabletop-cast-form");
    function render() {
      content.replaceChildren();
      const entries = mode.getUserClassEntities().filter(entity => (entity.kind === "companion") === companion);
      if (!entries.length) content.append(createElement("p", "", `目前沒有${deployed}的${noun}。`));
      if (entries.length && companion && !readonly) {
        content.append(createElement("p", "tabletop-field-help", "最大 HP 與護甲等級依角色目前數值計算。資料卡顯示原始模板。"));
      }
      for (const entity of entries) {
        const section = createElement("section", "tabletop-rest-choice");
        section.dataset.classEntityUid = entity.uid;
        const title = createElement("h3", "", entity.label);
        const hp = readonly ? `最大 HP ${entity.maximum ?? "—"}` : `HP ${entity.hp ?? "—"}／${entity.maximum ?? "—"}`;
        const armor = companion ? `・護甲等級 ${entity.armorClass ?? "—"}` : "";
        section.append(title, createElement("p", "", hp + armor));
        if (companion && !readonly) {
          section.append(createElement("p", "", classEntityUsesText(entity)));
          const growth = classEntityGrowthText(entity.growthDetail);
          if (growth) section.append(createElement("p", "tabletop-field-help", growth));
        }
        const row = createElement("div", "tabletop-form-actions");
        const button = (label, action) => {
          const control = createElement("button", "tabletop-compact-button", label);
          control.type = "button";
          control.addEventListener("click", () => action(control));
          row.append(control);
          return control;
        };
        if (entity.template) button("查看資料卡", control => void globalScope.BestiaryViewer?.openCard?.(entity.templateId, { trigger: control, tabletop: true }));
        if (!readonly) {
          if (entity.maximum !== null) button("調整生命值", async control => {
            const value = await globalScope.AppDialog.requestNumber({ title: `調整${entity.label}的生命值`,
              message: `目前 HP ${entity.hp}／${entity.maximum}`, inputLabel: "生命值", value: entity.hp,
              min: 0, max: entity.maximum, integer: true, trigger: control });
            if (value === false) return;
            const result = await mode.commitClassEntityManagement(entity.uid, JSON.stringify(entity), "hp", value, kind);
            if (!result.ok) globalScope.AppDialog.notify(result.reason, { tone: "error", passive: true, variant: CLASS_ENTITY_TOAST });
            render();
          });
          button("撤除", async control => {
            const confirmed = await globalScope.AppDialog.requestDecision({ title: `撤除${entity.label}？`,
              message: `撤除後，這${unit}${noun}及其目前生命值會移除。`, trigger: control,
              actions: [{ label: "取消", value: false }, { label: `撤除${noun}`, intent: "danger", value: true }] });
            if (!confirmed) return;
            const result = await mode.commitClassEntityManagement(entity.uid, JSON.stringify(entity), "remove", undefined, kind);
            globalScope.AppDialog.notify(result.ok ? `已撤除${result.title}。` : result.reason,
              { tone: result.ok ? "success" : "error", passive: true, variant: CLASS_ENTITY_TOAST });
            render();
          });
        }
        section.append(row);
        content.append(section);
      }
      if (entries.length && !readonly) content.append(createElement("p", "tabletop-field-help", `${noun}的位置與受到的傷害請自行處理。`));
    }
    render();
    await globalScope.AppDialog.showContent({ title: noun, content, trigger, allowNested: true, confirmLabel: "關閉" });
  }

  async function openClassEntityCommand(featureId, trigger, notice = "") {
    await loadClassEntityTemplates();
    const mode = globalScope.TabletopMode;
    const context = mode.getClassEntityContext(featureId, "command");
    if (!context) {
      if (notice) globalScope.AppDialog.notify(notice, { tone: "warning", passive: true, variant: CLASS_ENTITY_TOAST });
      return;
    }
    const content = createElement("div", "tabletop-cast-form");
    const { feature, targets, template, message } = context;
    const companion = feature.kind === "companion";
    const { noun, unit } = classEntityWords(feature.kind);
    const title = `指揮${noun}`;
    if (message) {
      await globalScope.AppDialog.showContent({ title, message: [notice, message].filter(Boolean).join("\n"), trigger, confirmLabel: "關閉" });
      return;
    }
    if (!template.actions.length) {
      await globalScope.AppDialog.showContent({ title, message: "此生物模板沒有可指揮的動作。", trigger, confirmLabel: "關閉" });
      return;
    }
    const selection = createElement("fieldset", "tabletop-cast-form__methods");
    selection.append(createElement("legend", "", `要指揮的${noun}`));
    const checks = targets.map(entity => {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.stateTransient = "true";
      checkbox.value = entity.uid;
      if (companion && Number.isInteger(entity.commandLimit) && entity.remainingUses === 0) checkbox.disabled = true;
      const label = createElement("label", "tabletop-cast-form__choice");
      const uses = companion ? `・${checkbox.disabled ? "指揮次數已用完" : classEntityUsesText(entity)}` : "";
      label.append(checkbox, createElement("span", "", `${entity.label}・HP ${entity.hp}／${entity.maximum}${uses}`));
      selection.append(label);
      return checkbox;
    });
    content.append(selection);
    const action = appendInventoryOperationChoice(content, "動作");
    setInventoryOperationChoices(action, template.actions.map(item => new Option(item.name, item.id)));
    const hitModes = globalScope.DiceRoller?.isEnabled?.() ? targets.map(entity => {
      const picker = globalScope.TabletopResolution.createTargetPicker(`${entity.label}命中擲法`,
        [["low", "劣勢"], ["single", "D20檢定"], ["high", "優勢"]], "single");
      content.append(picker.element);
      return { uid: entity.uid, picker };
    }) : [];
    content.append(createElement("p", "tabletop-field-help", companion
      ? "共同的職業資源只扣一次。有指揮次數上限的夥伴各扣 1 次。"
      : "無論選幾座，本次只消耗一次資源。"));
    const summary = createElement("div");
    summary.setAttribute("role", "status");
    const error = createElement("p", "tabletop-field-error", notice);
    error.setAttribute("role", "alert");
    content.append(summary, error);
    const chosen = () => checks.filter(check => !check.disabled && check.checked).map(check => check.value);
    let preview;
    let dialog;
    function render() {
      const uids = chosen();
      preview = mode.getClassEntityCommand(context, uids, action.value,
        Object.fromEntries(hitModes.map(({ uid, picker }) => [uid, picker.value])));
      const askHits = hitModes.length && preview.ok && preview.rolls.some(roll => roll.check === "attack");
      for (const { uid, picker } of hitModes) picker.element.hidden = !askHits || !uids.includes(uid);
      dialog.setConfirmDisabled(!preview.ok);
      summary.replaceChildren();
      if (!preview.ok) { summary.textContent = preview.reason; return; }
      const names = companion ? preview.targets.map(entity => entity.label).join("、") : `第 ${preview.targets.map(entity => entity.index).join("、")} 座`;
      summary.append(createElement("p", "", `指揮${names}執行${preview.action.name}。${preview.resource.text}`));
      if (askHits) {
        for (const target of preview.targets) {
          const rolls = preview.rolls.filter(roll => roll.targetUid === target.uid).map(roll => {
            if (!roll.advantage && !roll.disadvantage) return roll.expression;
            return roll.expression.replace(/^1d20/, roll.advantage ? "2d20 取高" : "2d20 取低");
          });
          summary.append(createElement("p", "", `${target.label}擲 ${rolls.join("、")}。`));
        }
      } else {
        summary.append(createElement("p", "", preview.expressions.length ? `每${unit}各擲 ${preview.expressions.join("、")}。` : "請查看資料卡，自行判定動作效果。"));
      }
      if (preview.attackBreakdown) {
        const { base, bonus, total } = preview.attackBreakdown;
        summary.append(createElement("p", "", `命中加值 ${total}（模板 ${base} ${classEntityModifier(bonus)}）。`));
      }
      if (preview.consumesPersonalUses) {
        const spending = preview.targets.filter(entity => Number.isInteger(entity.commandLimit))
          .map(entity => `${entity.label}（剩 ${entity.remainingUses}→${entity.remainingUses - 1}）`);
        if (spending.length) summary.append(createElement("p", "", `指揮次數各扣 1 次。${spending.join("、")}。`));
      }
      if (preview.action.uses || preview.action.recovery) {
        summary.append(createElement("p", "tabletop-field-help", companion
          ? "各隻夥伴的模板動作次數或充能請自行記錄。"
          : "各座砲台的動作次數或充能請自行記錄。指揮只消耗此處列出的職業資源。"));
      }
    }
    [...checks, action, ...hitModes.map(item => item.picker.element)].forEach(control => control.addEventListener("change", () => { error.textContent = ""; render(); }));
    const pending = globalScope.AppDialog.showContent({ title, trigger, initialFocus: "cancel", dismissOnBackdrop: false,
      cancelLabel: "取消", confirmLabel: title, confirmDisabled: true,
      renderContent(body, controls) { dialog = controls; body.append(content); },
      async resolveConfirm() {
        if (!preview?.ok) return false;
        const result = await mode.commitClassEntityCommand(featureId, chosen(), action.value, preview.token);
        if (result.ok || result.stale) return result;
        error.textContent = result.reason;
        return false;
      }
    });
    render();
    const result = await pending;
    if (result?.stale) {
      await openClassEntityCommand(featureId, trigger, result.reason);
      return;
    }
    if (!result?.ok) return;
    if (result.rolls.length && globalScope.DiceRoller?.isEnabled()) {
      const rolled = globalScope.DiceRoller.rollExpressionsInModal(result.rolls, { title: result.action.name, trigger });
      if (rolled?.ok) return;
    }
    globalScope.AppDialog.notify(`已指揮 ${result.targets.length} ${unit}${noun}執行${result.action.name}。請查看資料卡，自行判定動作效果。`,
      { tone: "success", passive: true, variant: CLASS_ENTITY_TOAST });
  }

  async function openCustomActionEditor(action = null, trigger = elements.manage) {
    if (typeof globalScope.AppDialog?.showContent !== "function") return false;
    const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nameId = `tabletop-custom-action-name-${token}`;
    const modeId = `tabletop-custom-action-mode-${token}`;
    const descriptionId = `tabletop-custom-action-description-${token}`;
    const errorId = `tabletop-custom-action-error-${token}`;
    let nameInput = null;
    let modeSelect = null;
    let descriptionInput = null;
    let error = null;
    let resolutionEditor = null;

    const result = await globalScope.AppDialog.showContent({
      title: action ? "編輯自訂按鈕" : "新增自訂按鈕",
      message: "說明中的骰式（2d6、1d8+{感知}）可以點來擲，數值填空的名稱見說明旁的 i。",
      variant: "action-editor",
      cancelLabel: "取消",
      confirmLabel: action ? "儲存變更" : "新增按鈕",
      initialFocus: "content",
      dismissOnBackdrop: false,
      trigger,
      // Esc 先收起 (i) 名稱提示，不關視窗。
      onEscape: () => !globalScope.UserContent?.closeNameTips?.(),
      renderContent(body) {
        const form = createElement("form", "tabletop-action-editor");
        form.noValidate = true;

        const source = createElement("div", "tabletop-action-editor__source");
        source.append(
          createElement("span", "", "來源"),
          createElement("span", "tabletop-source-tag", "自訂")
        );

        const nameField = createElement("label", "tabletop-action-editor__field");
        nameField.htmlFor = nameId;
        nameField.appendChild(createElement("span", "", "名稱"));
        nameInput = document.createElement("input");
        nameInput.id = nameId;
        nameInput.type = "text";
        nameInput.maxLength = CUSTOM_ACTION_LABEL_MAX;
        nameInput.value = action?.label || "";
        nameInput.autocomplete = "off";
        nameInput.dataset.stateTransient = "true";
        nameInput.setAttribute("aria-describedby", errorId);
        nameField.appendChild(nameInput);

        const modeField = createElement("label", "tabletop-action-editor__field");
        modeField.htmlFor = modeId;
        modeField.appendChild(createElement("span", "", "分類"));
        modeSelect = document.createElement("select");
        modeSelect.id = modeId;
        modeSelect.dataset.stateTransient = "true";
        MODES.forEach(mode => {
          const option = document.createElement("option");
          option.value = mode;
          option.textContent = MODE_LABELS[mode];
          modeSelect.appendChild(option);
        });
        modeSelect.value = action?.mode === "basic" ? "action" : MODES.includes(action?.mode) ? action.mode : currentMode;
        modeSelect.setAttribute("aria-describedby", errorId);
        modeField.appendChild(modeSelect);

        // 說明：標籤和輸入框分開，標籤旁放 (i) 名稱提示（user-content.js 的共用元件，提示不在 <label> 裡）。
        const descriptionField = createElement("div", "tabletop-action-editor__field user-content-field");
        const descriptionHead = createElement("div", "user-content-field__head");
        const descriptionLabel = createElement("label", "", "說明");
        descriptionLabel.htmlFor = descriptionId;
        descriptionHead.appendChild(descriptionLabel);
        descriptionField.appendChild(descriptionHead);
        descriptionInput = document.createElement("textarea");
        descriptionInput.id = descriptionId;
        descriptionInput.maxLength = CUSTOM_ACTION_DESCRIPTION_MAX;
        descriptionInput.rows = 5;
        descriptionInput.value = action?.description || "";
        descriptionInput.dataset.stateTransient = "true";
        descriptionInput.setAttribute("aria-describedby", errorId);
        descriptionField.appendChild(descriptionInput);
        globalScope.UserContent?.attachNameTips?.(descriptionField, descriptionInput, { kind: "text", label: "說明" });
        resolutionEditor = globalScope.TabletopResolutionEditor?.create(action?.resolution, { formulas: false }) || null;

        error = createElement("p", "tabletop-action-editor__error");
        error.id = errorId;
        error.setAttribute("aria-live", "polite");

        [nameInput, modeSelect, descriptionInput].forEach(field => {
          field.addEventListener("input", () => {
            field.removeAttribute("aria-invalid");
            error.textContent = "";
          });
        });
        form.addEventListener("submit", event => {
          event.preventDefault();
          body.closest(".app-dialog__surface")
            ?.querySelector(".app-dialog__button--primary")
            ?.click();
        });
        form.append(source, nameField, modeField, descriptionField);
        if (resolutionEditor) form.append(resolutionEditor.element);
        form.append(error);
        body.appendChild(form);
      },
      resolveConfirm() {
        const label = nameInput?.value.trim() || "";
        const mode = modeSelect?.value || "";
        const description = descriptionInput?.value.trim() || "";
        [nameInput, modeSelect, descriptionInput].forEach(field => field?.removeAttribute("aria-invalid"));

        if (!label) {
          nameInput?.setAttribute("aria-invalid", "true");
          error.textContent = "請輸入按鈕名稱。";
          nameInput?.focus();
          return false;
        }
        if (label.length > CUSTOM_ACTION_LABEL_MAX) {
          nameInput?.setAttribute("aria-invalid", "true");
          error.textContent = `名稱最多 ${CUSTOM_ACTION_LABEL_MAX} 個字元。`;
          nameInput?.focus();
          return false;
        }
        if (!MODES.includes(mode)) {
          modeSelect?.setAttribute("aria-invalid", "true");
          error.textContent = "請選擇有效的分類。";
          modeSelect?.focus();
          return false;
        }
        if (!description) {
          descriptionInput?.setAttribute("aria-invalid", "true");
          error.textContent = "請輸入按鈕說明。";
          descriptionInput?.focus();
          return false;
        }
        if (description.length > CUSTOM_ACTION_DESCRIPTION_MAX) {
          descriptionInput?.setAttribute("aria-invalid", "true");
          error.textContent = `說明最多 ${CUSTOM_ACTION_DESCRIPTION_MAX} 個字元。`;
          descriptionInput?.focus();
          return false;
        }

        const values = { label, mode, description };
        if (resolutionEditor) {
          try {
            values.resolution = resolutionEditor.read();
          } catch (invalid) {
            error.textContent = invalid.message;
            return false;
          }
        }
        const saved = action
          ? globalScope.TabletopMode?.updateCustomTabletopAction?.(action.id, values)
          : globalScope.TabletopMode?.addCustomTabletopAction?.(values);
        if (!saved?.ok) {
          error.textContent = saved?.reason === "limit"
            ? "自訂按鈕已達 50 筆上限，請先刪除不再使用的項目。"
            : saved?.reason === "storage"
              ? "無法寫入本機儲存，請確認瀏覽器允許儲存後再試。"
              : "無法儲存這顆按鈕，請檢查欄位後再試。";
          return false;
        }
        return saved.action;
      }
    });
    globalScope.UserContent?.closeNameTips?.();

    if (!result || typeof result !== "object") return false;
    render();
    globalScope.AppDialog.notify(
      action ? `已更新「${result.label}」。` : `已新增「${result.label}」至${MODE_LABELS[result.mode]}。`,
      { tone: "success" }
    );
    return true;
  }

  function renderActionOrder(container, focusKey, focusCommand) {
    const mode = currentMode;
    const all = getModeOptionSet(mode, { forManagement: true }).all;
    const groups = mode === "action" ? ["basic", "action"] : [mode];
    const preferences = getActionPreferences();
    const favorites = mode === "favorites";
    const order = favorites ? { favorites: preferences.favorites } : preferences.order || {};
    const toolbar = createElement("div", "tabletop-action-manager__toolbar-actions");
    const makeButton = (label, click) => {
      const button = createElement("button", "tabletop-compact-button", label);
      button.type = "button";
      button.addEventListener("click", click);
      return button;
    };
    function save(next, key, command) {
      const saved = favorites ? globalScope.TabletopMode.setTabletopFavorites(next.favorites)
        : globalScope.TabletopMode.setTabletopActionOrder(next);
      if (!saved) {
        globalScope.AppDialog?.notify("無法儲存這次的排列。", { tone: "error" });
        return;
      }
      render();
      renderActionOrder(container, key, command);
    }
    const back = makeButton("結束排序", () => {
      renderActionManagerContent(container);
      container.querySelector(".tabletop-action-manager__sort")?.focus();
    });
    const reset = makeButton("恢復本頁預設順序", () => {
      const next = { ...order };
      groups.forEach(group => delete next[group]);
      save(next);
    });
    reset.disabled = !groups.some(group => order[group]?.length);
    toolbar.appendChild(back);
    if (!favorites) toolbar.appendChild(reset);
    container.replaceChildren(toolbar);
    const entries = new Map(groups.map(group => [group, all.filter(
      option => (option.inBasicGroup ? "basic" : mode) === group
    )]));
    // 不在眼前的能力仍佔原來的位置；新出現的能力接在已排過的後面。
    function completeOrder(group) {
      return [...new Set([...(order[group] || []), ...entries.get(group).map(option => option.preferenceKey)])];
    }
    let focusTarget = back;
    for (const [group, options] of entries) {
      const title = group === "basic" ? "基本動作（收合區）" : MODE_LABELS[group];
      const heading = createElement("h3", "tabletop-action-manager__heading", title);
      const list = createElement("div", "tabletop-action-manager__list");
      list.setAttribute("role", "list");
      list.setAttribute("aria-label", title);
      const keys = [...new Set(options.map(option => option.preferenceKey))];
      for (const option of options) {
        const key = option.preferenceKey;
        const label = globalScope.ActionPanel.getButtonLabel(option);
        const row = createElement("div", "tabletop-action-manager__row");
        row.setAttribute("role", "listitem");
        if (key === focusKey) {
          row.tabIndex = -1;
          focusTarget = row;
        }
        const copy = createElement("div", "tabletop-action-manager__copy");
        copy.append(createElement("strong", "", label),
          createElement("span", "tabletop-source-tag", favorites ? sourceTabLabel(option) : option.buttonTag || option.source || "內建"));
        if (option.hidden) copy.appendChild(createElement("span", "tabletop-source-tag", "已隱藏"));
        if (option.unavailable) copy.appendChild(createElement("span", "tabletop-source-tag", "目前無法使用"));
        const controls = createElement("div", "tabletop-action-manager__row-actions");
        function control(text, command, disabled, onClick) {
          const button = makeButton(text, onClick);
          button.setAttribute("aria-label", `${label}：${text}`);
          button.disabled = disabled;
          controls.appendChild(button);
          if (key === focusKey && command === focusCommand && !disabled) focusTarget = button;
        }
        const index = keys.indexOf(key);
        for (const step of [-1, 1]) {
          const neighbor = keys[index + step];
          control(step < 0 ? "往前" : "往後", step, !neighbor, () => {
            const next = completeOrder(group);
            const a = next.indexOf(key);
            const b = next.indexOf(neighbor);
            [next[a], next[b]] = [next[b], next[a]];
            save({ ...order, [group]: next }, key, step);
          });
        }
        if (!favorites && option.isBasic) {
          const target = group === "basic" ? "action" : "basic";
          control(group === "basic" ? "移到外面" : "放回基本動作", "transfer", false, () => {
            save({ ...order, [group]: completeOrder(group).filter(item => item !== key),
              [target]: [...completeOrder(target), key] }, key, "transfer");
          });
        }
        row.append(copy, controls);
        list.appendChild(row);
      }
      container.append(heading, list);
    }
    focusTarget.focus();
  }

  function renderActionManagerContent(container, mode = currentMode) {
    const api = globalScope.ActionPanel;
    if (!api) return;
    const preferences = getActionPreferences();
    const optionSet = getModeOptionSet(mode, { forManagement: true });
    const managingFavorites = mode === "favorites";
    const header = createElement("div", "tabletop-action-manager__toolbar");
    const summary = createElement(
      "p",
      "tabletop-action-manager__summary",
      managingFavorites ? `常用按鈕共 ${optionSet.all.length} 顆。`
        : `${MODE_LABELS[mode]}共有 ${optionSet.all.length} 顆目前可用按鈕。取消勾選即可隱藏。`
    );
    const toolbarActions = createElement("div", "tabletop-action-manager__toolbar-actions");
    const restore = createElement("button", "tabletop-compact-button", "全部顯示");
    restore.type = "button";
    restore.disabled = getHiddenCountForMode(currentMode, preferences) === 0;
    const add = createElement("button", "tabletop-compact-button tabletop-action-manager__add", "新增按鈕");
    add.type = "button";
    const sort = createElement("button", "tabletop-compact-button tabletop-action-manager__sort", "調整順序");
    sort.type = "button";
    sort.disabled = managingFavorites ? optionSet.all.length < 2 : !optionSet.all.length && !preferences.order?.[mode]?.length;
    sort.addEventListener("click", () => renderActionOrder(container));
    if (managingFavorites) toolbarActions.appendChild(sort);
    else toolbarActions.append(restore, sort, add);
    header.append(summary, toolbarActions);

    const list = createElement("div", "tabletop-action-manager__list");
    list.setAttribute("role", "list");
    if (!optionSet.all.length) {
      list.appendChild(createElement("p", "tabletop-inline-empty", managingFavorites
        ? "常用清單已清空。可從其他頁籤的「管理」加入按鈕。" : "目前分類沒有按鈕；仍可新增自訂按鈕。"));
    } else {
      optionSet.all.forEach(option => {
        const row = createElement("div", "tabletop-action-manager__row");
        row.setAttribute("role", "listitem");
        const visibility = createElement("label", "tabletop-action-manager__visibility");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = !option.hidden;
        checkbox.setAttribute("aria-label", `顯示${option.label}`);
        const copy = createElement("span", "tabletop-action-manager__copy");
        copy.append(
          createElement("strong", "", api.getButtonLabel(option)),
          createElement("span", "tabletop-source-tag", option.customActionId ? "自訂" : (option.buttonTag || option.source || "內建"))
        );
        if (option.while) {
          const name = globalScope.TabletopMode?.getStateDefinitions?.().find(item => item.id === option.while)?.activeLabel
            || globalScope.UserContent?.getToggleStateLabel?.(option.while) || option.while;
          copy.appendChild(createElement("span", "tabletop-source-tag", name + "才出現"));
        }
        if (managingFavorites) {
          copy.appendChild(createElement("span", "tabletop-source-tag", sourceTabLabel(option)));
          if (option.hidden && !option.detailSpellId) copy.appendChild(createElement("span", "tabletop-source-tag", "已隱藏"));
          if (option.unavailable) copy.appendChild(createElement("span", "tabletop-source-tag", "目前無法使用"));
        }
        // 已從原分頁移除的捷徑仍能從常用清單取消隱藏。
        if (managingFavorites && !option.detailSpellId) row.appendChild(copy);
        else {
          visibility.append(checkbox, copy);
          row.appendChild(visibility);
        }

        const actions = createElement("div", "tabletop-action-manager__row-actions");
        const favoriteKey = option.preferenceKey;
        const favorite = createElement("button", "tabletop-compact-button");
        favorite.type = "button";
        const updateFavoriteButton = included => {
          favorite.textContent = managingFavorites ? "從常用移除" : included ? "已加入常用" : "加入常用";
          favorite.setAttribute("aria-label", `${option.label}：${managingFavorites ? "從常用移除" : "加入常用"}`);
          if (!managingFavorites) favorite.setAttribute("aria-pressed", String(included));
        };
        updateFavoriteButton(preferences.favorites?.includes(favoriteKey) || false);
        favorite.addEventListener("click", () => {
          const next = toggleFavorite(favoriteKey, managingFavorites);
          if (!next) return;
          if (managingFavorites) {
            const index = optionSet.all.indexOf(option);
            renderActionManagerContent(container, mode);
            const remaining = container.querySelectorAll(".tabletop-action-manager__row-actions button");
            (remaining[Math.min(index, remaining.length - 1)] || container.closest(".app-dialog")?.querySelector(".app-dialog__button--primary"))?.focus();
          } else updateFavoriteButton(next.includes(favoriteKey));
        });
        actions.appendChild(favorite);

        if (option.customActionId && !managingFavorites) {
          const edit = createElement("button", "tabletop-compact-button", "編輯");
          edit.type = "button";
          const remove = createElement("button", "tabletop-compact-button tabletop-danger-button", "刪除");
          remove.type = "button";
          edit.addEventListener("click", async () => {
            const latest = getActionPreferences().customActions
              .find(action => action.id === option.customActionId);
            if (latest) await openCustomActionEditor(latest, edit);
            openActionManager(elements.manage);
          });
          remove.addEventListener("click", async () => {
            const confirmed = await globalScope.AppDialog?.requestDecision({
              title: `刪除「${option.label}」`,
              message: globalScope.SHARE_MODE === true
                ? "這會移除目前分享頁上的按鈕。重新開啟原連結可還原。"
                : "這會刪除目前角色的自訂按鈕。",
              cancelLabel: "取消",
              confirmLabel: "刪除按鈕",
              intent: "danger",
              dismissOnBackdrop: false,
              trigger: remove
            });
            if (confirmed) {
              const removed = globalScope.TabletopMode?.removeCustomTabletopAction?.(option.customActionId);
              if (!removed?.ok) {
                globalScope.AppDialog?.notify(
                  removed?.reason === "storage"
                    ? "無法寫入本機儲存，按鈕沒有刪除。"
                    : "找不到這顆自訂按鈕。",
                  { tone: "error" }
                );
              } else {
                render();
                globalScope.AppDialog?.notify(`已刪除「${removed.action.label}」。`, { tone: "success" });
              }
            }
            openActionManager(elements.manage);
          });
          actions.append(edit, remove);
        }
        row.appendChild(actions);

        checkbox.addEventListener("change", () => {
          const result = globalScope.TabletopMode?.setTabletopActionHidden?.(
            option.preferenceKey,
            !checkbox.checked,
            option.legacyHiddenKeys
          );
          if (!result?.ok) {
            checkbox.checked = !checkbox.checked;
            globalScope.AppDialog?.notify(
              result?.reason === "storage"
                ? "無法寫入本機儲存，顯示設定沒有變更。"
                : "無法變更這顆按鈕的顯示設定。",
              { tone: "error" }
            );
            return;
          }
          restore.disabled = getHiddenCountForMode(currentMode) === 0;
          render();
        });
        list.appendChild(row);
      });
    }

    restore.addEventListener("click", () => {
      const result = globalScope.TabletopMode?.restoreTabletopActionCategory?.(currentMode);
      if (!result?.ok) {
        globalScope.AppDialog?.notify("無法寫入本機儲存，按鈕沒有恢復。", { tone: "error" });
        return;
      }
      render();
      renderActionManagerContent(container);
      container.querySelector(".tabletop-action-manager__add")?.focus();
      if (result.restored) {
        globalScope.AppDialog?.notify(`已恢復${MODE_LABELS[currentMode]}分類的按鈕。`, { tone: "success" });
      }
    });
    add.addEventListener("click", async () => {
      await openCustomActionEditor(null, add);
      openActionManager(elements.manage);
    });
    container.replaceChildren(header, list);
  }

  async function openActionManager(trigger = elements.manage) {
    if (typeof globalScope.AppDialog?.showContent !== "function") return;
    const content = createElement("div", "tabletop-action-manager");
    renderActionManagerContent(content);
    const shared = globalScope.SHARE_MODE === true;
    await globalScope.AppDialog.showContent({
      title: `管理${MODE_LABELS[currentMode]}按鈕`,
      headerNote: createElement("p", "dialog-header-note", shared ? "調整只留在這個分享頁。" : "設定只套用到目前角色。"),
      message: shared ? "要保留設定，請選「匯出 JSON」。" : "角色備份和分享連結都會包含設定。",
      content,
      variant: "action-manager",
      confirmLabel: "完成",
      initialFocus: "content",
      trigger
    });
  }

  function captureDisclosureLayout(panel) {
    const list = panel?.querySelector(".tabletop-action-options");
    if (!list) return null;
    return {
      height: list.getBoundingClientRect().height,
      buttons: new Map(Array.from(list.querySelectorAll(".tabletop-action-option:not(.tabletop-action-ghost)"), button => [
        button.dataset.actionOptionKey || "disclosure",
        { rect: button.getBoundingClientRect(), clone: button.cloneNode(true), basic: button.dataset.basicAction === "true" }
      ]))
    };
  }

  function animateDisclosure(list, before) {
    if (!before || globalScope.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      || typeof list.animate !== "function" || !list.getBoundingClientRect().width) return;
    const animations = [];
    const ghosts = [];
    const duration = 390;
    const timing = { duration, easing: "cubic-bezier(.22,.8,.3,1)" };
    const anchor = list.querySelector(".tabletop-basic-toggle").getBoundingClientRect();
    const oldAnchor = before.buttons.get("disclosure")?.rect || anchor;
    const listRect = list.getBoundingClientRect();
    let basicIndex = 0;
    list.querySelectorAll(".tabletop-action-option").forEach(button => {
      const key = button.dataset.actionOptionKey || "disclosure";
      const rect = button.getBoundingClientRect();
      const previous = before.buttons.get(key);
      const from = previous?.rect || oldAnchor;
      const transform = `translate(${from.left - rect.left}px, ${from.top - rect.top}px)`;
      if (!previous && button.dataset.basicAction === "true") {
        animations.push(button.animate([
          { transform: `${transform} scale(.75) rotateX(18deg)`, opacity: 0 },
          { transform: "translate(0, -2px) scale(1.02)", opacity: 1, offset: .82 },
          { transform: "none", opacity: 1 }
        ], { ...timing, duration: 250, delay: basicIndex++ * 9, fill: "backwards" }));
      } else {
        animations.push(button.animate([{ transform }, { transform: "none" }], timing));
      }
    });
    if (!basicExpanded) {
      const departing = [...before.buttons.values()].filter(item => item.basic);
      departing.forEach(({ rect, clone }, index) => {
        // Departing cards are visual copies only; live remaining buttons stay usable.
        clone.removeAttribute("id");
        clone.removeAttribute("data-action-option-key");
        clone.removeAttribute("data-basic-action");
        clone.classList.add("tabletop-action-ghost");
        clone.inert = true;
        clone.setAttribute("aria-hidden", "true");
        Object.assign(clone.style, {
          left: `${rect.left - listRect.left}px`, top: `${rect.top - listRect.top}px`,
          width: `${rect.width}px`, height: `${rect.height}px`
        });
        list.appendChild(clone);
        ghosts.push(clone);
        animations.push(clone.animate([
          { transform: "none", opacity: 1 },
          { transform: `translate(${anchor.left - rect.left}px, ${anchor.top - rect.top}px) scale(.75)`, opacity: 0 }
        ], { ...timing, duration: 250, delay: (departing.length - index - 1) * 9, fill: "both" }));
      });
    }
    animations.push(list.animate([{ height: `${before.height}px` }, { height: `${listRect.height}px` }], timing));
    const cleanup = () => {
      animations.forEach(animation => animation.cancel());
      ghosts.forEach(ghost => ghost.remove());
      if (finishDisclosureMotion === cleanup) finishDisclosureMotion = null;
    };
    finishDisclosureMotion = cleanup;
    Promise.allSettled(animations.map(animation => animation.finished)).then(cleanup);
  }

  // 花費或刷新後只回到同一張卡的同一操作，避免連按 Enter 誤觸剛出現的解除鍵。
  function rememberActionFocus(container) {
    const button = document.activeElement;
    if (!container.contains(button) || !button.matches(".tabletop-action-resource-control button")) return null;
    const card = button.closest(".tabletop-metamagic-option");
    const key = card ? card.dataset.libraryPick || card.dataset.metamagicId
      : container.querySelector(".tabletop-action-option.is-selected")?.dataset.actionOptionKey;
    if (!key) return null;
    return () => {
      const selected = container.querySelector(".tabletop-action-option.is-selected");
      const target = card ? Array.from(container.querySelectorAll(".tabletop-metamagic-option"))
        .find(item => (item.dataset.libraryPick || item.dataset.metamagicId) === key)
        : selected?.dataset.actionOptionKey === key && container.querySelector(".tabletop-action-description");
      if (!target) return;
      const match = Array.from(target.querySelectorAll(".tabletop-action-resource-control button:enabled"))
        .find(item => item.textContent === button.textContent);
      (match || selected)?.focus({ preventScroll: true });
    };
  }

  function renderActionPanel(mode, { animate = false, focusToggle = false } = {}) {
    if (renderOnboardingPreview) return;
    const panel = elements.panels?.find(candidate => candidate.dataset.tabletopActionPanel === mode);
    const api = globalScope.ActionPanel;
    if (!panel || !api) return;
    // 分享連結可能先選好常用，等行動頁真的展開才量得到頁籤列的寬度。
    if (tabToReveal && tabToReveal.parentElement.clientWidth) {
      const bar = tabToReveal.parentElement;
      if (bar.scrollWidth > bar.clientWidth) {
        const bounds = bar.getBoundingClientRect();
        const rect = tabToReveal.getBoundingClientRect();
        bar.scrollLeft += Math.min(0, rect.left - bounds.left) + Math.max(0, rect.right - bounds.right);
      }
      tabToReveal = null;
    }
    const before = animate ? captureDisclosureLayout(panel) : null;
    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused?.dataset.actionOptionKey;
    const restoreAction = rememberActionFocus(panel);
    // 選了傷害類型會重繪說明；焦點留在重建後的同一種下拉。
    const focusChoice = focused?.dataset.weaponDamageTypeChoice;
    const restoreToggle = focusToggle || focused?.classList.contains("tabletop-basic-toggle");
    finishDisclosureMotion?.();
    const meta = mode === "action" ? {
      summary: "展開基本動作，點選能力查看使用時機與次數。"
    } : mode === "favorites" ? {
      summary: "按鈕下方顯示原本的行動分類。"
    } : api.getModeMeta(mode);
    const options = getModeOptionSet(mode).visible;
    if (!meta) return;
    const displayedOptions = options.filter(option => !option.inBasicGroup || basicExpanded);
    let selectedKey = selectedOptionKeys.get(mode) || "";
    const selectionKey = option => mode === "favorites" ? option.preferenceKey : option.key;
    const selected = displayedOptions.find(option => selectionKey(option) === selectedKey) || null;
    if (!selected) {
      selectedKey = "";
      selectedOptionKeys.set(mode, "");
    }

    const context = createElement("div", "tabletop-action-context");
    const contextCopy = createElement("div");
    contextCopy.append(createElement("span", "", meta.summary));
    context.append(contextCopy);
    const layout = createElement("div", "tabletop-action-layout");
    const optionList = createElement("div", "tabletop-action-options");
    optionList.setAttribute("aria-label", "可用選項");
    optionList.dataset.actionMode = mode;

    const optionDisplay = option => mode === "favorites" ? null : option.presentation;
    function createOptionButton(option) {
      const button = createElement("button", "tabletop-action-option");
      button.type = "button";
      const key = selectionKey(option);
      button.dataset.actionOptionKey = key;
      if (option.inBasicGroup) button.dataset.basicAction = "true";
      button.setAttribute("aria-expanded", String(key === selectedKey));
      if (key === selectedKey) button.classList.add("is-selected");
      let buttonLabel = api.getButtonLabel(option);
      if (option.source === "職業" || option.source === "種族") buttonLabel = OPTION_BUTTON_LABELS[buttonLabel] || buttonLabel;
      const display = optionDisplay(option);
      if (display) button.setAttribute("aria-label", `${display.group}，${display.label}，${display.note}`);
      button.appendChild(createElement("span", "", display ? display.label : option.source === "職業"
        ? buttonLabel.replace(/（[^（）]+子職）$/u, "") : buttonLabel));
      const buttonTag = mode === "favorites" ? sourceTabLabel(option) : display?.note || option.buttonTag || option.source;
      const tag = buttonTag ? createElement("span", "tabletop-source-tag", buttonTag) : null;
      if (mode === "favorites" && option.magicItemAction && tag) tag.append(` · ${option.buttonTag}`);
      if (tag) button.appendChild(tag);
      // 舊常用按鈕只連到原法術說明。按 ID 開啟不會提供第二個施法入口。
      if (option.detailSpellId) {
        button.removeAttribute("aria-expanded");
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-label", `${buttonLabel}，查看${buttonTag}`);
        button.addEventListener("click", () => void globalScope.TabletopSpells.showSpellDetail(option.detailSpellId, button));
        return button;
      }
      // 魔法物品的能力有次數池時，物品名稱後面接剩餘次數；不夠用時按鈕變灰（仍可點開看說明），不隱藏。
      const pool = option.magicItemAction?.action.pool ? getMagicActionPool(option.magicItemAction) : null;
      if (pool) {
        (tag || button).appendChild(createElement("span", "tabletop-action-option__count", `${pool.left}/${pool.max}`));
        if (pool.left < getMagicActionCost(option.magicItemAction.action)[0]) button.classList.add("is-depleted");
      }
      // 再按同一顆收回說明。執行能力後不自動收起，玩家常要接著看餘量或按次操作。
      button.addEventListener("click", () => {
        selectedOptionKeys.set(mode, selectedOptionKeys.get(mode) === key ? "" : key);
        renderActionPanel(mode);
        const description = panel.querySelector(".tabletop-action-description");
        const active = panel.querySelector(".tabletop-action-option.is-selected");
        if (active && description && (active.getBoundingClientRect().top < 0 ||
          description.getBoundingClientRect().top > globalScope.innerHeight - 120)) {
          active.scrollIntoView({ block: "center" });
        }
      });
      return button;
    }

    if (mode === "action") {
      const toggle = createElement("button", "tabletop-action-option tabletop-basic-toggle");
      toggle.type = "button";
      toggle.id = "tabletop-basic-toggle";
      toggle.setAttribute("aria-expanded", String(basicExpanded));
      toggle.setAttribute("aria-controls", "tabletop-basic-options");
      toggle.setAttribute("aria-label", basicExpanded ? "收合基本動作" : "展開基本動作");
      const icon = createElement("span", "tabletop-basic-toggle__icon", basicExpanded ? "-" : "+");
      icon.setAttribute("aria-hidden", "true");
      toggle.append(createElement("span", "", basicExpanded ? "收合" : "基本動作"), document.createTextNode(" "), icon);
      toggle.addEventListener("click", () => {
        basicExpanded = !basicExpanded;
        if (globalScope.dndStorage?.setItem(BASIC_EXPANDED_KEY, String(basicExpanded)) === false) {
          globalScope.AppDialog?.notify("無法儲存收合偏好，本次仍可使用。", { tone: "warning" });
        }
        renderActionPanel(mode, { animate: true, focusToggle: true });
      });
      const basics = createElement("div", "tabletop-basic-options");
      basics.id = "tabletop-basic-options";
      basics.setAttribute("role", "group");
      basics.setAttribute("aria-label", "基本動作");
      basics.hidden = !basicExpanded;
      if (basicExpanded) {
        const basicOptions = options.filter(option => option.inBasicGroup);
        basics.append(...basicOptions.map(createOptionButton));
        if (!basicOptions.length) basics.appendChild(createElement("p", "tabletop-action-options__empty", "這裡沒有顯示中的基本動作，可從「管理」調整。"));
      }
      optionList.append(toggle, basics);
    }
    // 依玩家的可見順序，只合併相鄰、同組且共用同一資源的標題。分組後的一般按鈕另起格線，
    // 讓 dense 只補同一段內的空格，避免把已移到組後的按鈕排回組前。
    let grid = optionList;
    let group = null;
    let previous = null;
    let columns = 0;
    for (const option of options) {
      if (option.inBasicGroup) continue;
      const display = optionDisplay(option);
      if (!display) {
        if (group) {
          group = null;
          grid = createElement("div", "tabletop-action-section");
          optionList.appendChild(grid);
        }
        grid.appendChild(createOptionButton(option));
        continue;
      }
      if (!group) {
        grid = createElement("div", "tabletop-action-section tabletop-action-groups");
        columns = 0;
        optionList.appendChild(grid);
      }
      if (!group || previous.presentation.group !== display.group || previous.resourceKey !== option.resourceKey
        || previous.presentation.shared !== display.shared) {
        group = createElement("div", "tabletop-action-group");
        const resource = display.shared && getActionResourceState(option);
        const title = resource ? `${display.group} · ${formatSharedBalance(resource)}` : display.group;
        group.appendChild(createElement("div", "tabletop-action-group__title", title));
        grid.appendChild(group);
      }
      group.appendChild(createOptionButton(option));
      group.firstElementChild.style.gridColumn = `span ${group.childElementCount - 1}`;
      columns++;
      if (columns > 1) grid.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      previous = option;
    }
    if (!options.length && mode !== "action") {
      optionList.appendChild(createElement("p", "tabletop-action-options__empty", mode === "favorites"
        ? "目前沒有可顯示的常用按鈕。" : "目前分類的按鈕都已隱藏，可從「管理」恢復。"));
    }
    // 說明緊接在選項之後，讓鍵盤可直接操作。CSS 把同列其餘選項補齊。
    if (selected) optionList.querySelector(".is-selected").after(createActionDescription(selected, mode));
    layout.append(optionList);
    panel.replaceChildren(context, layout);
    if (restoreToggle) panel.querySelector(".tabletop-basic-toggle")?.focus({ preventScroll: true });
    else if (focused?.classList.contains("tabletop-action-favorite")) panel.querySelector(".tabletop-action-favorite")?.focus({ preventScroll: true });
    else if (focused?.classList.contains("tabletop-state-benefit-use")) panel.querySelector(".tabletop-state-benefit-use")?.focus({ preventScroll: true });
    else if (restoreAction) restoreAction();
    else if (focusKey) Array.from(optionList.querySelectorAll("[data-action-option-key]"))
      .find(button => button.dataset.actionOptionKey === focusKey)?.focus({ preventScroll: true });
    else if (focusChoice) panel.querySelector(`select[data-weapon-damage-type-choice="${focusChoice}"]`)?.focus({ preventScroll: true });
    if (animate) animateDisclosure(optionList, before);
  }

  // 跑團「超魔法」區：角色卡勾的超魔法（內建複製職業頁卡片的說明；自訂的照自訂內容數值填空，4d），
  // 有消耗點數的（內建內容檔的 cost、自訂的 cost）多一個「使用」按鈕，照「使用能力」的確認視窗扣術法點（4b 的點數池），有骰式再擲。
  function renderMetamagic() {
    const section = document.getElementById("tabletop-metamagic-section");
    const output = document.getElementById("tabletop-metamagic-options");
    if (!section || !output) return;

    const isSorcerer = Boolean(getClassEntry("sorcerer"));
    section.hidden = !isSorcerer;

    if (!isSorcerer) {
      output.replaceChildren();
      return;
    }

    const builtin = Array.from(document.querySelectorAll("#metamagicOptions input[data-metamagic-name]:checked")).flatMap(input => {
      const name = input.dataset.metamagicName || "";
      const card = input.closest(".feature-choice-card--metamagic");
      const body = card?.querySelector(".feature-choice-card__body");
      if (!name || !body) return [];
      const option = typeof metamagicOptions === "undefined" ? null : metamagicOptions.find(entry => entry.name === name);
      return [{ name, inputId: input.id, body: body.cloneNode(true), cost: option?.cost || 0 }];
    });
    const custom = (globalScope.UserContent?.getActiveMetamagicOptions?.() || []).map(option => {
      const body = createElement("div", "feature-choice-card__body tabletop-metamagic-option__text");
      globalScope.UserContent.renderClassOptionTabletopText(body, option.id);
      return { name: option.name, body, cost: option.cost, dice: option.dice, resolution: option.resolution,
        userClassOption: option.id, custom: true };
    });
    const items = [...builtin, ...custom];

    if (!items.length) {
      output.textContent = "尚未選擇超魔法";
      return;
    }

    const restoreAction = rememberActionFocus(output);
    output.replaceChildren(...items.map(item => {
      const article = createElement("article", `tabletop-metamagic-option${item.custom ? " tabletop-metamagic-option--custom" : ""}`);
      article.dataset.metamagicId = item.userClassOption || item.inputId;
      if (item.custom) {
        // 名稱和「自創」小標同一行（放不下時換行；小標只在分享頁顯示）。
        const title = createElement("div", "tabletop-metamagic-option__title");
        title.append(createElement("strong", "", item.name), createElement("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
        article.appendChild(title);
      } else {
        article.appendChild(createElement("strong", "", item.name));
      }
      article.appendChild(item.body);
      if (item.cost || item.resolution?.length) article.appendChild(createMetamagicUseControl(item));
      return article;
    }));
    restoreAction?.();
  }

  // 回合由玩家確認。奧術昇華只在天生術法生效時可用，仍可選擇照常付費。
  const canUseFreeMetamagic = () => globalScope.TabletopMetamagic.canUseFree();

  async function useFreeMetamagic(option, trigger, readCurrent) {
    const readFree = () => {
      const current = readCurrent ? readCurrent() : option;
      if (!current || !canUseFreeMetamagic()) return null;
      return { ...current, resourceKey: "", resourceCost: 0 };
    };
    const free = readFree();
    if (!free) return;
    const dice = !free.resolution?.length && free.dice ? globalScope.UserContent.describeActionDice(free) : null;
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: `免消耗使用「${free.label}」`,
      message: `自己的回合限 1 次。請確認本回合還沒用過奧術昇華。${dice ? dice.text + "。" : ""}`,
      cancelLabel: "取消", confirmLabel: "免消耗使用", trigger
    });
    if (!confirmed) return;
    if (JSON.stringify(free) !== JSON.stringify(readFree())) {
      globalScope.AppDialog.notify("能力已變更，請重新選擇超魔法。", { tone: "warning" });
      return;
    }
    if (free.resolution?.length) return requestActionResolutionUse(free, trigger, readFree);
    if (dice?.ok) globalScope.UserContent.rollUserDice(free.dice, free.label, free);
    else globalScope.AppDialog.notify(`已使用${free.label}，沒有消耗術法點。`);
  }

  function readMetamagicUseOption(id) {
    const current = globalScope.UserContent?.getActiveMetamagicOptions?.().find(entry => entry.id === id);
    return current ? getMetamagicUseOption({ ...current, userClassOption: id }) : null;
  }

  // 施法時先用結算按鈕的作品與角色數值試算，所有選項都通過才能扣款。
  function getMetamagicRollError(id) {
    const option = readMetamagicUseOption(id);
    if (!option) return "找不到這個自創超魔法，請重新選擇。";
    return getActionRollPreview(option).error || "";
  }

  /**
   * 施法視窗已付清費用的自創超魔法，只執行它的骰式或結算。擲骰視窗開著時，結算接在目前的結果下方。
   * 回傳 { ok, text }，text 是擲骰算式。inline 表示由呼叫端顯示算式，不另發通知。
   */
  async function resolvePaidMetamagic(id, trigger, { inline = false } = {}) {
    const read = () => {
      const current = readMetamagicUseOption(id);
      return current ? { ...current, resourceKey: "", resourceCost: 0, append: true } : null;
    };
    const option = read();
    if (!option) {
      globalScope.AppDialog.notify("找不到這個自創超魔法，請依它的說明自行處理。", { tone: "warning" });
      return { ok: false, text: "" };
    }
    if (option.resolution?.length) return { ok: Boolean((await requestActionResolutionUse(option, trigger, read))?.ok), text: "" };
    const result = option.dice && globalScope.UserContent.rollUserDice(option.dice, option.label, option, { notify: !inline });
    return { ok: Boolean(result), text: result ? result.equation : "" };
  }

  // 「使用」按鈕：扣 cost 點術法點（沒有術法點或不夠時停用並寫原因）。
  function getMetamagicUseOption(item) {
    return {
      label: item.name, ...(item.cost ? { resourceKey: "sorcerer-sorcery-points", resourceCost: item.cost } : {}),
      resolution: item.resolution,
      ...(item.userClassOption ? { userContent: Boolean(item.dice), dice: item.dice || "", userClassOption: item.userClassOption } : {})
    };
  }

  function createMetamagicUseControl(item) {
    const option = getMetamagicUseOption(item);
    const readCurrent = item.custom ? () => readMetamagicUseOption(item.userClassOption) : null;
    if (!item.cost) return createTabletopActionArea({
      primary: { label: "結算", run: trigger => requestActionResolutionUse(option, trigger, readCurrent) }
    });
    const secondary = canUseFreeMetamagic() ? [{
      status: "自己的回合限 1 次",
      button: {
        label: "免消耗使用", ariaLabel: `免消耗使用${item.name}，自己的回合限 1 次`,
        run: trigger => useFreeMetamagic(option, trigger, readCurrent)
      }
    }] : [];
    return createPaidOptionArea(option, readCurrent, renderMetamagic, `消耗 ${item.cost} 點術法點 · 還沒有術法點`, secondary);
  }

  function createPaidOptionArea(option, readCurrent, refresh, unavailable, secondary = []) {
    const resource = getActionResourceState(option);
    if (!resource) return createTabletopActionArea({ status: unavailable, primary: { label: "使用能力", disabled: true } });
    const disabled = resource.remaining < resource.cost;
    const cost = formatResourceCost(resource);
    // 同一個選項也能免消耗時，按鈕本身就要能分辨兩種支付方式。
    const label = secondary.length ? `花 ${resource.cost} 點使用` : "使用能力";
    return createTabletopActionArea({
      status: [`消耗 ${cost} · 剩餘 ${resource.remaining}/${resource.maximum}`, disabled && "資源不足"],
      secondary,
      primary: {
        label, ariaLabel: `使用${option.label}（${label}）`, disabled,
        run: async trigger => {
          await requestActionResourceUse(option, trigger, readCurrent);
          refresh();
        }
      }
    });
  }

  // ── 選項庫（21.37，user-content.js 的 getOptionLibraryTabletopBlocks）：照超魔法區，每個庫一塊——上面是資源剩幾次，
  // 下面是勾的選項（生效的，重複選的每一次一張卡，名稱後接備註）；有消耗或骰式的卡多「使用」：扣資源照「使用能力」的確認視窗，只擲骰時確認「擲 1d6。」。
  // 行動頁放全部的庫，法術頁只放勾了「也放在法術頁」的。按鈕在卡片上、不記跑團偏好。
  function renderOptionLibraries() {
    const output = document.getElementById("tabletop-option-libraries");
    if (!output) return;
    const panel = globalScope.TabletopMode?.getPanel?.() === "spells" ? "spells" : "actions";
    const blocks = globalScope.UserContent?.getOptionLibraryTabletopBlocks?.(panel) || [];
    const restoreAction = rememberActionFocus(output);
    output.hidden = !blocks.length;
    output.replaceChildren(...blocks.map(block => {
      const section = createElement("section", "tabletop-section tabletop-option-library");
      section.dataset.optionLibraryBlock = block.id;
      const heading = createElement("div", "tabletop-section-heading");
      heading.appendChild(createElement("h3", "", block.name));
      section.appendChild(heading);
      if (block.resource) {
        // 資源列：一格一個勾選框（打勾＝用掉，和跑團資源頁同一份狀態 builtInResourceUsage、點法同內建資源）＋右邊「剩 N／M」；點數池超過 20 點只寫文字。
        const state = getActionResourceState({ resourceKey: block.resource.key, label: block.resource.label });
        const row = createElement("div", "tabletop-option-library__resource");
        row.appendChild(createElement("strong", "", block.resource.label));
        if (state && state.maximum <= 20) {
          const boxes = createElement("span", "tabletop-option-library__boxes");
          const spent = state.maximum - state.remaining;
          for (let index = 1; index <= state.maximum; index += 1) {
            const box = document.createElement("input");
            box.type = "checkbox";
            box.checked = index <= spent;
            box.dataset.stateTransient = "true";
            box.setAttribute("aria-label", `${block.resource.label} ${index}/${state.maximum}，勾選表示已消耗`);
            box.addEventListener("change", () => {
              if (globalScope.TabletopMode?.getDruidForm?.() && globalScope.UserContent?.isRaceLibrarySource?.(block.resource.key)) return;
              const current = Math.min(state.maximum, Math.max(0, globalScope.TabletopMode?.getBuiltInResourceSpent?.(block.resource.key) || 0));
              const next = box.checked ? Math.max(current, index) : Math.min(current, index - 1);
              globalScope.TabletopMode?.setBuiltInResourceSpent(block.resource.key, next, state.maximum);
              renderOptionLibraries();
            });
            boxes.appendChild(box);
          }
          row.appendChild(boxes);
        }
        row.appendChild(createElement("span", "tabletop-option-library__remaining", state ? `剩 ${state.remaining}／${state.maximum}` : "目前沒有次數"));
        section.appendChild(row);
      }
      const list = createElement("div", "tabletop-metamagic-options tabletop-option-library__cards");
      if (!block.cards.length) list.appendChild(createElement("p", "tabletop-section-note", "尚未勾選選項"));
      block.cards.forEach(card => {
        const article = createElement("article", "tabletop-metamagic-option tabletop-option-library__card");
        article.dataset.libraryPick = card.pickId;
        const title = createElement("div", "tabletop-metamagic-option__title");
        title.appendChild(createElement("strong", "", card.name));
        if (card.note) title.appendChild(createElement("span", "tabletop-option-library__note", `・${card.note}`));
        title.appendChild(createElement("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
        const body = createElement("div", "feature-choice-card__body tabletop-metamagic-option__text");
        if (globalScope.TabletopMode?.appendCustomDiceText) globalScope.TabletopMode.appendCustomDiceText(body, card.text, card.name);
        else body.textContent = card.text;
        article.append(title, body);
        if (card.cost || card.diceTemplate || card.missingTarget || card.resolution?.length) article.appendChild(createOptionLibraryUseControl(card));
        globalScope.BestiaryViewer?.linkCreatureNames?.(article, null, { tabletop: true });
        list.appendChild(article);
      });
      section.appendChild(list);
      return section;
    }));
    restoreAction?.();
  }

  function getLibraryUseOption(card) {
    return { label: card.name, ...(card.cost ? { resourceKey: card.resourceKey, resourceCost: card.cost } : {}),
      userContent: Boolean(card.diceTemplate), dice: card.diceTemplate, userLibraryOption: card.optionId,
      key: card.pickId, resolution: card.resolution };
  }

  function createOptionLibraryUseControl(card) {
    const option = getLibraryUseOption(card);
    const panel = globalScope.TabletopMode?.getPanel?.() === "spells" ? "spells" : "actions";
    const readCurrent = () => {
      const blocks = globalScope.UserContent?.getOptionLibraryTabletopBlocks?.(panel) || [];
      const current = blocks.flatMap(block => block.cards).find(entry => entry.pickId === card.pickId && entry.optionId === card.optionId);
      return current && !current.missingTarget ? getLibraryUseOption(current) : null;
    };
    if (card.missingTarget) return createTabletopActionArea({
      status: "找不到要扣的資源", primary: { label: "使用能力", disabled: true }
    });
    if (card.cost) return createPaidOptionArea(option, readCurrent, renderOptionLibraries,
      `消耗 ${card.cost} ${card.points ? "點" : "次"}${card.resourceLabel} · 目前沒有次數`);
    if (card.resolution?.length) return createTabletopActionArea({
      primary: { label: "結算", run: trigger => requestActionResolutionUse(option, trigger, readCurrent) }
    });
    // 只擲骰：確認「擲 1d6。」後擲。
    const userDice = globalScope.UserContent?.describeActionDice?.(option) || null;
    const roll = async button => {
      const confirmed = await globalScope.AppDialog?.requestDecision?.({
        title: `使用「${card.name}」`, message: `${userDice?.text || `擲 ${card.dice || card.diceTemplate}`}。`,
        cancelLabel: "取消", confirmLabel: "使用", dismissOnBackdrop: false, trigger: button
      });
      if (!confirmed || !userDice?.ok) return;
      if (!readCurrent()) {
        globalScope.AppDialog.notify("能力已變更或不再可用。這次沒有擲骰。", { tone: "warning" });
        return;
      }
      globalScope.UserContent.rollUserDice(option.dice, option.label, option);
    };
    return createTabletopActionArea({
      status: userDice?.text || card.dice, primary: { label: "擲骰", disabled: !userDice?.ok, run: roll }
    });
  }

  function renderNotice() {
    if (!elements.notice) return;
    const hasClass = Boolean(document.getElementById("class")?.value);
    const hasLevel = Boolean(document.getElementById("level")?.value);
    elements.notice.hidden = hasClass && hasLevel;
    elements.notice.textContent = "請先在角色卡的數值頁選擇職業與等級；基本動作仍可查閱，角色能力會在完成選擇後加入。";
  }

  function isVisible() {
    return globalScope.TabletopMode?.getMode?.() === "tabletop"
      && ["actions", "spells"].includes(globalScope.TabletopMode.getPanel());
  }

function render() {
  if (!initialized || !isVisible()) return;
  renderMetamagic();
  renderOptionLibraries();
  if (globalScope.TabletopMode.getPanel() !== "actions") return;
  renderNotice();
  renderWeapons();
  renderWeaponRules();
  renderActionPanel(currentMode);
}

  function scheduleRender(event) {
    if ((event?.type === "input" || event?.type === "change")
      && !globalScope.TabletopMode.isCharacterFieldEvent(event)) return;
    if (!isVisible() || scheduledRender) return;
    scheduledRender = requestAnimationFrame(() => {
      scheduledRender = 0;
      render();
    });
  }

  function handleActionPreferencesChange(event) {
    const preferences = event.detail || getActionPreferences();
    const key = JSON.stringify([preferences.customActions, preferences.hiddenKeys, preferences.order, preferences.favorites]);
    if (key === actionPreferencesKey) return;
    actionPreferencesKey = key;
    if (renderOnboardingPreview) return;
    elements.favoriteTab.hidden = !preferences.favorites?.length;
    if (currentMode === "favorites" && elements.favoriteTab.hidden) setMode("action", { persist: false });
    scheduleRender();
  }

  // 導覽沿用真正的頁籤與鍵盤操作，保留原頁籤、選項及儲存偏好。
  function setOnboardingPreview(renderPreview) {
    renderOnboardingPreview = renderPreview;
    elements.manage.parentElement.hidden = Boolean(renderPreview);
    if (renderPreview) elements.favoriteTab.hidden = true;
    setMode(renderPreview ? "action" : currentMode, { persist: false });
  }

  function setMode(mode, { persist = true, focusTab = false } = {}) {
  if (renderOnboardingPreview) {
    if (!MODES.includes(mode)) return;
    showActionTab(mode, focusTab);
    renderOnboardingPreview(mode, elements.panels.find(panel => panel.dataset.tabletopActionPanel === mode));
    return;
  }
  const api = globalScope.ActionPanel;

  const hasFavorites = Boolean(getActionPreferences().favorites?.length);
  if (elements.favoriteTab) elements.favoriteTab.hidden = !hasFavorites;
  let nextMode = MODES.includes(mode) || (mode === "favorites" && hasFavorites) ? mode : "action";

  if (api && getModeOptionSet(nextMode).all.length === 0) {
    const fallbackTab = elements.tabs?.find(tab => {
      const tabMode = tab.dataset.tabletopActionTab;
      return !tab.hidden && getModeOptionSet(tabMode).all.length > 0;
    });

    if (fallbackTab) {
      nextMode = fallbackTab.dataset.tabletopActionTab;
    }
  }

  currentMode = nextMode;
  showActionTab(currentMode, focusTab);

  if (persist) {
    globalScope.dndStorage?.setItem(MODE_PREFERENCE_KEY, currentMode);
  }

  if (isVisible() && globalScope.TabletopMode.getPanel() === "actions") renderActionPanel(currentMode);
}

function showActionTab(mode, focusTab) {
  elements.tabs?.forEach(tab => {
    const selected = tab.dataset.tabletopActionTab === mode;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.classList.toggle("is-active", selected);

    if (selected && focusTab) {
      tab.focus({ preventScroll: true });
    }
    if (selected && !renderOnboardingPreview) tabToReveal = tab;
  });

  elements.panels?.forEach(panel => {
    panel.hidden = panel.dataset.tabletopActionPanel !== mode;
  });
}

  function handleTabKeydown(event) {
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const tabs = elements.tabs.filter(tab => !tab.hidden);
    const index = tabs.indexOf(event.currentTarget);
    let nextIndex = index;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + tabs.length) % tabs.length;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;
    const nextTab = tabs[nextIndex];
    if (nextTab) setMode(nextTab.dataset.tabletopActionTab, { focusTab: true });
  }

  function init() {
    Object.assign(elements, {
      notice: document.getElementById("tabletop-actions-notice"),
      weaponSummary: document.getElementById("tabletop-weapon-summary"),
      weaponRuleSection: document.getElementById("tabletop-weapon-rule-summary-section"),
      weaponRuleSummary: document.getElementById("tabletop-weapon-rule-summary"),
      manage: document.getElementById("tabletop-action-manage"),
      favoriteTab: document.getElementById("tabletop-action-tab-favorites"),
      notes: document.getElementById("tabletop-action-notes"),
      tabs: Array.from(document.querySelectorAll("[data-tabletop-action-tab]")),
      panels: Array.from(document.querySelectorAll("[data-tabletop-action-panel]"))
    });
    if (!elements.weaponSummary || !elements.panels.length || !globalScope.ActionPanel) return;
    initialized = true;
    const preferences = getActionPreferences();
    actionPreferencesKey = JSON.stringify([preferences.customActions, preferences.hiddenKeys, preferences.order, preferences.favorites]);

    elements.tabs.forEach(tab => {
      tab.addEventListener("click", () => setMode(tab.dataset.tabletopActionTab));
      tab.addEventListener("keydown", handleTabKeydown);
    });
    elements.manage?.addEventListener("click", () => openActionManager(elements.manage));
    if (elements.notes) {
      elements.notes.value = getActionPreferences().notes || "";
      elements.notes.addEventListener("input", () => {
        globalScope.TabletopMode?.setTabletopActionNotes?.(elements.notes.value);
      });
    }
    document.addEventListener("input", scheduleRender);
    document.addEventListener("change", scheduleRender);
    document.addEventListener("inventory:change", scheduleRender);
    globalScope.addEventListener("actionpanelchange", scheduleRender);
    globalScope.addEventListener("tabletopstatechange", scheduleRender);
    globalScope.addEventListener("tabletopactionpreferenceschange", handleActionPreferencesChange);
    globalScope.addEventListener("dicerollmodechange", scheduleRender);
    globalScope.addEventListener("modechange", scheduleRender);
    globalScope.addEventListener("tabletop-panelchange", event => {
      if (event.detail?.panel === "actions" || event.detail?.panel === "spells") scheduleRender();
    });

    const sourcePanel = document.getElementById("tab-actions");
    if (sourcePanel && globalScope.MutationObserver) {
      new MutationObserver(scheduleRender).observe(sourcePanel, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true
      });
    }

    basicExpanded = globalScope.dndStorage?.getItem(BASIC_EXPANDED_KEY) === "true";
    setMode(globalScope.SHARE_MODE && preferences.favorites?.length ? "favorites" : globalScope.dndStorage?.getItem(MODE_PREFERENCE_KEY), {
      persist: false
    });
    if (!globalScope.SHARE_MODE) {
      document.addEventListener("workspace:character-ready", () => {
        setMode(globalScope.dndStorage?.getItem(MODE_PREFERENCE_KEY), { persist: false });
      }, { once: true });
    }
    render();
  }

  globalScope.TabletopActions = Object.freeze({
    createMagicChargeControl,
    getMode: () => currentMode, setMode, setOnboardingPreview, getActionResourceState, consumeActionResource, getResolutionAttack, getAttackChoices, createAttackSteps, createMasteryReplacement,
    readAttackAbilityModifier, damageAmount,
    runUnarmedStrike, getAttackAmmoBlocker, spendAttackAmmo, resourceRecoveryAction, requestCheckBonus, getMetamagicRollError, resolvePaidMetamagic, restoreSuperiorInspiration
  });

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", init);
  }
})(typeof window !== "undefined" ? window : globalThis);
