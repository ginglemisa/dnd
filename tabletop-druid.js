(function attachTabletopDruid(globalScope) {
  "use strict";

  // 跑團模式的德魯伊荒野形態介面。規則判斷與狀態都在 TabletopMode（getDruidContext、getDruidForm、commitDruidOperation），
  // 野獸數值經怪物資料庫（BestiaryCatalog.getTabletopViewForPlay()）讀取、清單是 character-rules.js 的 getDruidBeastForms()；這裡只負責畫面：總覽的形態狀態卡、其他分頁的細狀態列、變形與已知形態視窗、
  // 行動頁的野獸攻擊卡與資源頁的德魯伊資源列。
  const api = () => globalScope.TabletopMode;
  const context = () => api().getDruidContext();
  const form = () => api().getDruidForm();
  const shapeForm = () => api().getShapeForm();
  const beastForms = () => globalScope.getDruidBeastForms?.() || [];
  const PRIMAL_STRIKE_ID = "druid-elemental-fury-primal-strike";
  const PRIMAL_STRIKE_TYPES = Object.freeze(["cold", "fire", "lightning", "thunder"]);
  const POTENT_ID = "druid-elemental-fury-potent-spellcasting";
  const IMPROVED_FURY_ID = "druid-improved-elemental-fury";
  const hasFury = id => globalScope.isClassOptionControlAvailable(id) && globalScope.isCharacterClassOptionChecked(id);
  const hasPrimalStrike = () => hasFury(PRIMAL_STRIKE_ID);
  // 已知形態與目前形態都顯示同一張跑團資料卡。
  const beastCard = key => globalScope.BestiaryViewer?.createCardElement?.(key, { tabletop: true }) || el("p", "找不到野獸資料。");
  const missingLabel = key => globalScope.BestiaryCatalog.isMMId(key) ? "缺少資料的野獸" : "找不到的自創生物";
  const shapeStatus = missingKey => globalScope.BestiaryCatalog.isMMId(missingKey) ? "暫停中" : "生效中";
  const labels = { shape: "荒野形態", end: "解除荒野形態", companion: "荒野夥伴", "end-companion": "移除荒野夥伴",
    aid: "大地之援", "resurge-shape": "野性復甦：恢復荒野形態", "resurge-slot": "野性復甦：恢復一環法術位",
    recover: "自然恢復", known: "管理已知形態", evergreen: "常青荒野形態", magician: "自然術者" };
  // 職業頁「已知形態」的推薦（老鼠、騎乘馬、蜘蛛、狼）。
  const RECOMMENDED_FORMS = Object.freeze(["rat", "riding_horse", "spider", "wolf"]);
  const MOVEMENT_FILTERS = Object.freeze([["all", "全部"], ["fly", "飛行"], ["swim", "游泳"], ["climb", "攀爬"]]);
  const RECOVERY_LABELS = Object.freeze({ "recharge-5": "充能 5–6", "recharge-6": "充能 6", "long-rest": "長休恢復" });
  const STRIP_MOUNTS = Object.freeze({ skills: "tabletop-druid-skills", actions: "tabletop-druid-actions", spells: "tabletop-druid-spells" });
  let fieldSequence = 0;
  let scheduled = 0;

  function el(tag, text = "", className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function button(label, handler, disabled = false, className = "tabletop-compact-button") {
    const control = el("button", label, className);
    control.type = "button";
    control.disabled = disabled;
    control.addEventListener("click", () => handler(control));
    return control;
  }

  function tag(text, className = "") {
    return el("span", text, `druid-tag${className ? ` ${className}` : ""}`);
  }

  function selectField(target, label, options, value = "") {
    const row = el("label", label, "druid-field");
    const select = el("select");
    select.id = `druid-dialog-${++fieldSequence}`;
    select.dataset.stateTransient = "true";
    row.htmlFor = select.id;
    for (const item of options) {
      const option = el("option", item.label);
      option.value = item.value;
      option.disabled = Boolean(item.disabled);
      select.appendChild(option);
    }
    if (Array.from(select.options).some(option => option.value === value)) select.value = value;
    row.appendChild(select);
    target.appendChild(row);
    return select;
  }

  function checkField(target, label, checked = false) {
    const row = el("label", "", "druid-check");
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.stateTransient = "true";
    row.append(input, document.createTextNode(label));
    target.appendChild(row);
    return input;
  }

  const diceEnabled = () => Boolean(globalScope.DiceRoller?.isEnabled?.());
  const signed = value => globalScope.formatSignedValue(value);

  // 已知形態中在荒野形態清單裡的（清單外的形態保留在存檔，但不顯示、不計入數量）。
  function visibleKnownForms(c = context()) {
    return c.druid.knownForms.filter(key => beastForms().some(item => item.key === key));
  }

  function availableForms(c = context()) {
    const cap = globalScope.getDruidWildShapeMaxCr?.(c.level)?.maxCr;
    return beastForms().filter(item => globalScope.isDruidBeastAllowed(item, c.level, cap));
  }

  function nameOf(key) {
    return api().getDruidFormName?.(key) || beastForms().find(item => item.key === key)?.label || key;
  }

  // 第一個能變成這種野獸的德魯伊等級（規則由 isDruidBeastAllowed 判斷）；沒有則為 0。
  function unlockLevel(item, capAt = () => undefined) {
    for (let level = 2; level <= 20; level += 1) if (globalScope.isDruidBeastAllowed(item, level, capAt(level))) return level;
    return 0;
  }

  function speedText(beast) {
    return Object.entries(beast.speeds).map(([label, feet]) => label === "步行" ? `${feet} 呎` : `${label} ${feet} 呎`).join("、");
  }

  function senseTexts(beast) {
    return (beast.senseList || []).map(sense => `${sense.label} ${sense.feet} 呎`);
  }

  // 形態卡片的主要攻擊一行：「咬擊 +4・1d6+2 穿刺傷害」；沒有攻擊檢定的野獸列第一個動作名稱。
  function mainAttackLine(beast) {
    const attack = beast.actions.find(action => Number.isFinite(action.hit));
    if (!attack) return beast.actions[0]?.name || "";
    return `${attack.name} ${signed(attack.hit)}・${(attack.damage || []).map(globalScope.CreatureDialog.damageText).join(" + ")}`;
  }

  function shapeCastingText(rules, detail = false) {
    if (api().canCastInDruidForm(rules)) {
      if (!rules.beastSpells) return "變形期間仍可施法";
      return detail ? "獸形施法：可以施法，材料成分標有價格或會消耗的法術除外。" : "可施法（材料標價或會消耗的除外）";
    }
    if (rules.shapeSpells) {
      const text = "只能施放「" + rules.shapeSpells.label + "」給予的法術";
      return detail ? text + "，正在維持的專注照常維持。" : text;
    }
    return detail ? "荒野形態中不能施法；正在維持的專注照常維持。" : "不能施法（專注照常維持）";
  }

  // 剩餘次數：「剩 2／3」＋小方框（打勾＝用掉，跟法術位、資源頁一樣；5e 使用者決定）。
  function usagePips(c) {
    const uses = el("span", "", "druid-uses");
    const boxes = el("span", "", "druid-uses__boxes");
    boxes.setAttribute("aria-hidden", "true");
    for (let index = 0; index < c.rules.maximum; index += 1) boxes.append(el("span", "", `druid-uses__box${index < c.rules.maximum - c.remaining ? " is-used" : ""}`));
    uses.append(el("span", `剩 ${c.remaining}／${c.rules.maximum}`, "druid-uses__count"), boxes);
    uses.setAttribute("aria-label", `荒野形態剩 ${c.remaining} 次，共 ${c.rules.maximum} 次`);
    return uses;
  }

  // 對話框標頭固定區的小字（已選數量、剩餘次數），清單捲動時仍看得到。
  function attachHeaderNote(content, note) {
    const title = content.closest(".app-dialog")?.querySelector(".app-dialog__header h2");
    if (!title) return;
    const group = el("div", "", "druid-dialog-title-group");
    title.before(group);
    group.append(title, note);
  }

  function rollButton(target, label, expression, { text = label, historyLabel = label } = {}) {
    const control = button(text, () => globalScope.DiceRoller?.rollExpression(expression, { label: historyLabel }), !diceEnabled());
    control.setAttribute("aria-label", control.disabled ? `${label}；請先開啟擲骰系統` : `擲${label}`);
    target.append(control);
    return control;
  }

  function diceOffNote() {
    return el("p", "擲骰功能未開啟，按鈕無法點擊；可在右上選單開啟「擲骰功能」。", "druid-dice-note");
  }

  // ---- 資源頁 ----

  // 資源頁的德魯伊資源：每項一個標題＋時機，下面每種用法一行（名稱、限制小字、「已用」勾選、按鈕；5e）。
  function resourceSection(key, className, title, when) {
    const row = el("section", "", `tabletop-resource-row druid-resource-row ${className}`);
    row.dataset.resourceKey = key;
    const head = el("div", "", "druid-resource-row__head");
    head.append(el("h4", title), el("span", when, "druid-resource-row__when"));
    row.append(head);
    return row;
  }

  // 一種用法：名稱＋限制小字、（選填）「已用」勾選、（選填）按鈕或一句話。
  function resourceLine(row, { title, limit, used = null, onUsedChange = null, usedLabel = "", action = null }) {
    const line = el("div", "", "druid-resource-line");
    const copy = el("div", "", "druid-resource-line__copy");
    copy.append(el("strong", title), el("span", limit, "druid-resource-line__limit"));
    line.append(copy);
    const checks = el("div", "", "druid-resource-line__check");
    if (used !== null) {
      const checkbox = checkField(checks, "已用", used);
      checkbox.setAttribute("aria-label", usedLabel);
      checkbox.addEventListener("change", () => onUsedChange(checkbox.checked));
    }
    line.append(checks, action || el("span"));
    row.append(line);
    return line;
  }


  // 自然恢復：短休恢復法術位（按鈕開視窗）與結社法術的免費施法，各自一個「已用」。
  function createNaturalRecoveryRow() {
    const key = "druid-natural-recovery-spell-slots";
    const c = context();
    const used = Boolean(api().getBuiltInResourceSpent(key));
    const row = resourceSection(key, "druid-natural-recovery", "自然恢復", "每次長休各 1 次");
    const recover = button("恢復", trigger => openOperation("recover", trigger), used);
    recover.setAttribute("aria-label", "恢復法術位");
    resourceLine(row, { title: "短休後恢復法術位", limit: `環階總和上限 ${Math.ceil(c.level / 2)}、每個最高 5 環`, used, usedLabel: "自然恢復：恢復法術位已使用",
      onUsedChange: checked => api().setBuiltInResourceSpent(key, checked ? 1 : 0, 1), action: recover });
    const canonical = document.getElementById("druid-natural-recovery-used");
    if (canonical) {
      const hint = globalScope.SpellManagement?.isManual() ? "手動勾選已用" : "在法術頁施放";
      resourceLine(row, { title: "結社法術免費施放", limit: "限目前地貌的 1 環以上法術，共用 1 次", used: canonical.checked, usedLabel: "自然恢復：免費施法已使用",
        onUsedChange: checked => globalScope.TabletopResources.setCanonicalCheckbox(canonical, checked), action: el("span", hint, "druid-resource-line__hint") });
    }
    return row;
  }

  // 野性復甦：法術位換回荒野形態（每回合 1 次，不記錄），荒野形態換一環法術位（每次長休 1 次，「已用」）。
  function createWildResurgenceRow() {
    const key = "druid-wild-resurgence-spell-slot";
    const c = context();
    const used = Boolean(api().getBuiltInResourceSpent(key));
    const spentFirstLevel = c.slots.find(group => group.level === 1)?.controls.some(control => control.checked && !control.disabled);
    const row = resourceSection(key, "druid-wild-resurgence", "野性復甦", "無需動作");
    const toShape = button("換荒野形態", trigger => openOperation("resurge-shape", trigger), c.remaining !== 0 || c.incapacitated || !c.hasSpellSlot);
    toShape.setAttribute("aria-label", "法術位 → 荒野形態");
    resourceLine(row, { title: "法術位 → 荒野形態 1 次", limit: c.hasSpellSlot ? "荒野形態用完時・自己的回合限 1 次" : "目前沒有可用法術位", action: toShape });
    const toSlot = button("換法術位", trigger => openOperation("resurge-slot", trigger), !c.remaining || used || !spentFirstLevel || c.incapacitated);
    toSlot.setAttribute("aria-label", "荒野形態 → 1 環法術位");
    resourceLine(row, { title: "荒野形態 1 次 → 一環法術位", limit: spentFirstLevel || used ? "每次長休 1 次" : "每次長休 1 次・目前一環法術位已滿", used, usedLabel: "野性復甦：荒野形態 → 1 環法術位已使用",
      onUsedChange: checked => api().setBuiltInResourceSpent(key, checked ? 1 : 0, 1), action: toSlot });
    return row;
  }

  // 大德魯伊（20 級）：常青荒野形態（擲先攻時荒野形態用完則恢復 1 次）與自然術者（荒野形態轉法術位，每次長休 1 次，「已用」）。
  function createArchdruidRow() {
    const key = "druid-nature-magician";
    const c = context();
    const used = Boolean(api().getBuiltInResourceSpent(key));
    const row = resourceSection(key, "druid-archdruid", "大德魯伊", "20 級");
    const evergreen = button("恢復 1 次", trigger => openOperation("evergreen", trigger), c.remaining !== 0 || c.incapacitated);
    evergreen.setAttribute("aria-label", "擲先攻：常青荒野形態");
    resourceLine(row, { title: "常青荒野形態", limit: "擲先攻時、荒野形態用完時", action: evergreen });
    const canConvert = magicianChoices(c).some(item => !item.disabled);
    const magician = button("換法術位", trigger => openOperation("magician", trigger), c.incapacitated || used || !canConvert);
    magician.setAttribute("aria-label", "荒野形態 → 法術位");
    const limit = !used && c.remaining && !canConvert ? "目前沒有可補回的偶數環法術位" : "每用 1 次換 2 環，例如 2 次換 1 個 4 環法術位";
    resourceLine(row, { title: "自然術者：荒野形態 → 法術位", limit: limit + "・每次長休 1 次", used, usedLabel: "自然術者：已使用",
      onUsedChange: checked => api().setBuiltInResourceSpent(key, checked ? 1 : 0, 1), action: magician });
    return row;
  }

  // 自然術者的選項：消耗 1～4 次荒野形態（2、4、6、8 環），只列角色有、且已消耗過的法術位環階。
  function magicianChoices(c) {
    return [1, 2, 3, 4].map(count => {
      const group = c.slots.find(item => item.level === count * 2);
      const spent = group?.controls.filter(control => control.checked && !control.disabled).length || 0;
      const reason = count > c.remaining ? "荒野形態不足" : !group ? "沒有這一環的法術位" : !spent ? "這一環沒有已消耗的法術位" : "";
      return { value: String(count), label: `消耗 ${count} 次 → ${count * 2} 環法術位${reason ? `（${reason}）` : ""}`, disabled: Boolean(reason) };
    });
  }

  // 資源頁的德魯伊資源列（tabletop-resources.js 依資源 key 呼叫）；其他資源回傳 null，由資源頁的一般列處理。
  function createResourceRow(key) {
    if (key === "druid-natural-recovery-spell-slots") return createNaturalRecoveryRow();
    if (key === "druid-wild-resurgence-spell-slot") return createWildResurgenceRow();
    if (key === "druid-nature-magician") return createArchdruidRow();
    return null;
  }

  // 兼職（C7）：另一張「契約魔法」卡的契約法術位排在最後。
  function spellSlotChoices(c) {
    return [...c.slots, ...(c.pactSlots ? [c.pactSlots] : [])].flatMap(group => {
      const available = group.controls.filter(control => !control.checked && !control.disabled);
      const name = group.pact ? "契約法術位" : "法術位";
      return [{ value: available[0]?.id || `empty-${group.pact ? "pact-" : ""}${group.level}`, label: `${group.level} 環${name}（剩餘 ${available.length}）`, disabled: !available.length }];
    });
  }

  function recoveryChoices(content, c) {
    const controls = [];
    const total = el("p", "", "druid-resource-note");
    const spent = api().getBuiltInResourceSpent("druid-natural-recovery-spell-slots");
    content.append(el("p", `完成短休時可用。${globalScope.TabletopResources.describeSlotRecovery(Math.ceil(c.level / 2), 5)}免費施法另外計算。`));
    if (c.level < 6 || spent) {
      content.append(el("p", c.level < 6 ? "6 級起可使用自然恢復。" : "自然恢復法術位額度已使用；長休恢復。"));
    } else for (const group of c.slots) {
      if (group.level >= 6) continue;
      group.controls.forEach((slot, index) => {
        if (!slot.checked || slot.disabled) return;
        const input = checkField(content, `${group.level} 環，第 ${index + 1} 格`);
        controls.push({ input, id: slot.id, level: group.level });
      });
    }
    const renderTotal = () => { total.textContent = `選擇環階總和：${controls.reduce((sum, item) => sum + (item.input.checked ? item.level : 0), 0)}／${Math.ceil(c.level / 2)}`; };
    controls.forEach(item => item.input.addEventListener("change", renderTotal));
    content.appendChild(total);
    renderTotal();
    return () => controls.filter(item => item.input.checked).map(item => item.id);
  }

  // ---- 視窗 ----

  function validateAndCommit(operation, selection, c, error) {
    const values = selection();
    if (values.acOverride !== undefined && values.acOverride !== null && (!Number.isInteger(values.acOverride) || values.acOverride < 0 || values.acOverride > 99)) {
      error.textContent = "AC 請輸入 0～99 的整數，或留空。"; return false;
    }
    const committed = api().commitDruidOperation(operation, values, c.token);
    if (!committed.ok) { error.textContent = committed.message; return false; }
    return committed;
  }

  function errorLine() {
    const error = el("p", "", "druid-error");
    error.setAttribute("role", "alert");
    return error;
  }

  async function openOperation(operation, trigger) {
    if (!api() || context().level < 2) return false;
    if (operation === "shape") return openShape(trigger);
    if (operation === "known") return openKnown(trigger);
    if (operation === "aid") return openAid(trigger);
    const c = context();
    const content = el("div", "", "druid-operation");
    const error = errorLine();
    let selection = () => ({});
    let confirmLabel = "確認使用";
    if (operation === "companion") {
      const blocker = api().getCastingBlocker(c.companionEntry);
      if (blocker.blocked) {
        globalScope.AppDialog.notify(blocker.reason, { tone: "warning" });
        return false;
      }
      confirmLabel = "召喚荒野夥伴";
      content.append(el("p", "魔法動作：施放「尋獲魔寵」，不需材料成分。魔寵為精類，完成長休後消失。高環位不提供額外效果。"));
      const slots = spellSlotChoices(c);
      const method = selectField(content, "消耗方式", [
        { value: "wild", label: `荒野形態 1 次（剩餘 ${c.remaining}／${c.rules.maximum}）`, disabled: !c.remaining },
        { value: "slot", label: "法術位 1 個", disabled: !slots.some(item => !item.disabled) }
      ], c.remaining ? "wild" : "slot");
      const slot = selectField(content, "法術位環階", slots);
      const update = () => { slot.closest("label").hidden = method.value !== "slot"; };
      method.addEventListener("change", update); update();
      selection = () => ({ method: method.value, slotId: slot.value });
    } else if (operation === "resurge-shape") {
      content.append(el("p", "自己的回合限 1 次，不需動作。荒野形態剩餘 0 次時可用，請確認本回合尚未使用。"));
      const slot = selectField(content, "消耗一個法術位，恢復一次荒野形態", spellSlotChoices(c));
      selection = () => ({ slotId: slot.value });
    } else if (operation === "resurge-slot") {
      content.append(el("p", "無需動作；消耗 1 次荒野形態，恢復 1 個已消耗的一環法術位。每次長休前只能使用 1 次。"));
    } else if (operation === "evergreen") {
      confirmLabel = "恢復 1 次";
      content.append(el("p", "擲先攻時，若荒野形態次數已用完，恢復 1 次。請在擲先攻時使用。"));
    } else if (operation === "magician") {
      confirmLabel = "轉換";
      content.append(el("p", "不需動作；消耗所選次數的荒野形態，恢復 1 個環階等於消耗次數兩倍的已消耗法術位。每次長休前只能使用 1 次。"));
      const choices = magicianChoices(c);
      const count = selectField(content, "消耗的荒野形態次數", choices, choices.find(item => !item.disabled)?.value || "");
      selection = () => ({ count: Number(count.value) });
    } else if (operation === "recover") {
      confirmLabel = "恢復所選法術位";
      const selectedSlots = recoveryChoices(content, c);
      selection = () => ({ slotIds: selectedSlots() });
    } else if (operation === "end") {
      confirmLabel = "解除形態";
      content.append(el("p", "以附贈主動解除；也可用此入口記錄遊戲時間到期。恢復原形數據，不退還使用次數，不清除臨時 HP。掉落的裝備仍需自行拾回。"));
    } else if (operation === "end-companion") {
      content.append(el("p", "記錄荒野夥伴已消失；不退還已消耗的資源。"));
    }
    content.appendChild(error);
    const result = await globalScope.AppDialog.showContent({ title: labels[operation], content, trigger, confirmLabel, cancelLabel: "取消", dismissOnBackdrop: false,
      resolveConfirm: () => validateAndCommit(operation, selection, c, error) });
    if (!result?.ok) return false;
    globalScope.AppDialog.notify(`${labels[operation]}已完成。`, { tone: "success" });
    return true;
  }

  // 變形：沒有可用的已知形態時，視窗內說明並提供「選擇已知形態」；選完回到變形視窗。
  async function openShape(trigger) {
    if (!api() || context().level < 2) return false;
    if (api().isStateActive("spell-polymorph")) {
      globalScope.AppDialog.notify("請先解除變形，再使用荒野形態。", { tone: "warning" });
      return false;
    }
    for (;;) {
      const result = await shapeDialog(trigger);
      if (result !== "known") return Boolean(result?.ok);
      const saved = await openKnown(trigger);
      if (!saved && !availableForms().some(item => context().druid.knownForms.includes(item.key))) return false;
    }
  }

  function createFormCard(item, c, name) {
    const beast = globalScope.BestiaryCatalog.getTabletopViewForPlay(item.key);
    const card = el("label", "", "druid-form-card");
    card.dataset.beast = item.key;
    const input = el("input", "", "druid-form-card__input");
    input.type = "radio";
    input.name = name;
    input.value = item.key;
    input.dataset.stateTransient = "true";
    const head = el("span", "", "druid-form-card__head");
    head.append(el("strong", item.label, "druid-form-card__name"), el("span", `CR ${item.cr}・${beast.size_type}`, "druid-form-card__meta"));
    if (item.user) head.append(userTag());
    if (form()?.key === item.key) head.append(tag("目前形態", "druid-tag--current"));
    const tags = el("span", "", "druid-tags");
    tags.append(tag(`AC ${beast.ac}`), tag(`速度 ${speedText(beast)}`), ...senseTexts(beast).map(text => tag(text)));
    const bottom = el("span", "", "druid-form-card__bottom");
    // 資料卡：疊上一層資料卡，不改變選取（label 裡的按鈕不讓點擊傳到單選鈕）。
    const cardLink = el("button", "資料卡", "druid-text-button druid-form-card__card-link");
    cardLink.type = "button";
    cardLink.setAttribute("aria-label", `${item.label}的資料卡`);
    cardLink.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      void globalScope.BestiaryViewer?.openCard?.(item.key, { trigger: cardLink, tabletop: true });
    });
    bottom.append(el("span", mainAttackLine(beast), "druid-form-card__attack"), cardLink);
    card.append(input, head, tags, bottom);
    return { key: item.key, label: item.label, card, input };
  }

  // 「自創」標籤：只在變形視窗與已知形態視窗的名稱後面（狀態卡、狀態列、攻擊卡只寫名稱；5e 使用者決定）。
  function userTag() {
    return el("span", "自創", "druid-tag druid-tag--user");
  }

  function equipmentSummary(equipment, override) {
    const names = { armor: "護甲", main: "主手", off: "副手", other: "其他裝備" };
    const verbs = { drop: "掉落", wear: "穿戴" };
    const changed = Object.entries(equipment).filter(([, select]) => select.value !== "merge").map(([key, select]) => `${names[key]}${verbs[select.value]}`);
    if (override.value !== "") changed.push(`AC ${override.value}`);
    return changed.length ? changed.join("、") : "目前全部融入";
  }

  // 變形視窗：已知形態卡片（可比較），下方一行變形後效果；裝備與 AC 裁定收在預設收合的「進階」。
  async function shapeDialog(trigger) {
    const c = context();
    const visible = visibleKnownForms(c);
    const known = availableForms(c).filter(item => c.druid.knownForms.includes(item.key));
    const title = "變成哪一種？";
    const headerNote = el("p", `附贈動作・剩 ${c.remaining}／${c.rules.maximum}`, "druid-known-count druid-shape-remaining");
    if (!known.length || visible.length > c.rules.known) {
      const content = el("div", "", "druid-operation druid-shape-empty");
      content.append(el("p", visible.length > c.rules.known
        ? `已知形態有 ${visible.length} 種，超過目前上限 ${c.rules.known} 種。請先調整已知形態，再變形。`
        : "還沒有可用的已知形態。先選好已知的野獸，就能在這裡變形。"));
      const decision = globalScope.AppDialog.showContent({ title, content, trigger,
        actions: [{ label: "取消", value: false }, { label: "選擇已知形態", value: "known", intent: "primary" }] });
      attachHeaderNote(content, headerNote);
      return decision;
    }
    const content = el("div", "", "druid-operation druid-shape");
    const error = errorLine();
    const manage = el("div", "", "druid-shape__known");
    manage.append(el("span", `已知形態 ${visible.length}／${c.rules.known}`));
    const manageButton = el("button", "管理已知形態", "druid-text-button");
    manageButton.type = "button";
    manage.append(manageButton);
    const list = el("div", "", "druid-form-cards");
    list.setAttribute("role", "radiogroup");
    list.setAttribute("aria-label", "已知形態");
    const groupName = `druid-shape-${++fieldSequence}`;
    const cards = known.map(item => createFormCard(item, c, groupName));
    // 變形會消耗次數且解除不退，所以不預選，選好野獸才能按。
    let selected = "";
    list.append(...cards.map(card => card.card));
    const tempHpGain = api().getDruidTemporaryHpGain?.(c.level) ?? c.level;
    const effects = el("p", `變形後：臨時 HP ${tempHpGain}・最長 ${c.rules.hours} 小時・${shapeCastingText(c.rules)}`, "druid-shape__effects");
    const minimums = api().getEffectSources(["druid-wild-shape"]).flatMap(({ effects }) => {
      const rule = effects.wildShapeAc;
      return rule ? [`${rule.base}＋${globalScope.CharacterAbilityLabels[rule.ability]}調整值`] : [];
    });
    if (minimums.length) effects.append(el("br"), `未穿甲時，基礎 AC 取野獸 AC 與${minimums.join("、")}的最高值。`);
    content.append(manage, list, effects);
    const temporaryHp = api().collectState().temporaryHp;
    const keep = temporaryHp > 0 ? checkField(content, `保留目前的 ${temporaryHp} 點臨時 HP（未勾選則改用新的 ${tempHpGain} 點，兩者不相加）`, temporaryHp >= tempHpGain) : null;

    const advanced = el("details", "", "druid-advanced");
    const summary = el("summary");
    const advancedBody = el("div", "", "druid-advanced__body");
    advanced.append(summary, advancedBody);
    advancedBody.append(el("p", "野獸能不能穿戴裝備由 DM 決定。融入或掉落的護甲與武器不生效。"));
    const main2Shield = globalScope.isEffectiveEquippedShield?.() && document.getElementById("offHandAsMain")?.checked;
    const equipment = {};
    for (const [key, label, field] of [["armor", "護甲", "armor"], ["main", "主手", "mainHand"], ["off", "副手", "offHand"], ["other", "其他裝備", ""]]) {
      const fieldValue = field ? document.getElementById(field)?.value || "" : "";
      // 徒手、武藝表示這隻手空著，不是裝備。
      // 投擲的臨時武器寫「臨時武器（投擲）」。
      const handValue = (key === "main" || key === "off") && fieldValue ? globalScope.getHandDisplayName?.(key, fieldValue) ?? fieldValue : fieldValue;
      const equipped = key === "off" && main2Shield ? globalScope.getMain2ShieldLabel?.() || "盾牌" : (globalScope.isEmptyHandChoice?.(fieldValue) ? "" : handValue);
      // 沒裝備的欄位不列出，送出「融入」（沒有東西可穿戴或掉落）。
      if (field && !equipped) { equipment[key] = { value: "merge" }; continue; }
      equipment[key] = selectField(advancedBody, `${label}${equipped ? `：${equipped}` : ""}`, [
        { value: "merge", label: "融入（不生效）" }, { value: "drop", label: "掉落（不生效）" }, { value: "wear", label: "穿戴／持用（DM 同意）" }
      ], c.druid.equipment[key]);
    }
    const overrideLabel = el("label", "DM 指定的 AC（選填，留空就自動計算）", "druid-field");
    const override = el("input");
    override.type = "number"; override.min = "0"; override.max = "99"; override.step = "1";
    override.dataset.stateTransient = "true";
    overrideLabel.appendChild(override); advancedBody.appendChild(overrideLabel);
    const updateSummary = () => { summary.textContent = `進階：裝備與 AC（${equipmentSummary(equipment, override)}）`; };
    advancedBody.addEventListener("change", updateSummary);
    advancedBody.addEventListener("input", updateSummary);
    updateSummary();
    content.append(advanced, error);

    const decision = globalScope.AppDialog.showContent({ title, trigger, cancelLabel: "取消", confirmLabel: "先選一種野獸", dismissOnBackdrop: false, allowNested: true,
      renderContent(body, controls) {
        body.appendChild(content);
        manageButton.addEventListener("click", () => controls.close("known"));
      },
      resolveConfirm: () => Boolean(selected) && validateAndCommit("shape", () => ({ key: selected,
        equipment: Object.fromEntries(Object.entries(equipment).map(([key, input]) => [key, input.value])),
        acOverride: override.value === "" ? null : Number(override.value), keepTemporaryHp: Boolean(keep?.checked) }), c, error)
    });
    attachHeaderNote(content, headerNote);
    const confirm = content.closest(".app-dialog")?.querySelector(".app-dialog__actions .app-dialog__button--primary");
    const select = key => {
      selected = key;
      cards.forEach(card => { card.input.checked = card.key === key; card.card.classList.toggle("is-selected", card.key === key); });
      const label = cards.find(card => card.key === key)?.label || "";
      if (!confirm) return;
      confirm.disabled = false;
      confirm.textContent = `變成${label}`;
    };
    if (confirm) confirm.disabled = true;
    cards.forEach(card => card.input.addEventListener("change", () => { if (card.input.checked) select(card.key); }));
    const result = await decision;
    if (result?.ok) globalScope.AppDialog.notify(`已變成${nameOf(selected)}。`, { tone: "success" });
    return result;
  }

  // 管理已知形態：第一行 CR 上限與來源；依 CR 分組、依移動方式篩選；點名字在原地展開野獸資料卡；等級不夠的形態上鎖並標出解鎖等級；
  // 自創野獸排在同 CR 最後，名稱後標「自創」。找不到的形態不算數量，可以移除。
  async function openKnown(trigger) {
    if (!api() || context().level < 2) return false;
    const c = context();
    const grants = globalScope.getDruidWildShapeCrGrants?.() || [];
    const capAt = level => globalScope.getDruidWildShapeMaxCr?.(level, grants)?.maxCr;
    const cap = globalScope.getDruidWildShapeMaxCr?.(c.level, grants) || { maxCr: c.rules.maxCr, sources: [] };
    const content = el("div", "", "druid-operation druid-known");
    const error = errorLine();
    const head = el("div", "", "druid-known__head");
    const capLine = el("p", "", "druid-known__cap");
    const crText = globalScope.formatCrNumber?.(cap.maxCr) ?? String(cap.maxCr);
    const source = cap.sources.find(item => item.value >= cap.maxCr && item.value > cap.base);
    const sourceText = source ? (source.item ? `${source.label}：CR ${crText}`
      : `${source.label}：${globalScope.describeWildShapeCrGrant?.(source.grant) || ""}`) : `德魯伊 ${c.level} 級`;
    capLine.append(el("strong", `CR 上限 ${crText}`),
      document.createTextNode(`（${sourceText}）・${c.rules.flight ? "可以飛行（8 級起）" : "8 級起才能變成會飛的野獸"}`));
    head.append(capLine, el("p", `可知 ${c.rules.known} 種；升級會增加，長休可以換 1 種。這裡也可以修正選錯的。`, "druid-known__intro"));
    content.append(head);
    const count = el("p", "", "druid-known-count");
    count.setAttribute("role", "status");
    const toolbar = el("div", "", "druid-known-toolbar");
    const filters = el("div", "", "druid-filters");
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", "依移動方式篩選");
    const recommend = el("button", "套用推薦組合", "druid-chip druid-chip--recommend");
    recommend.type = "button";
    toolbar.append(filters, recommend);
    content.append(toolbar);

    const forms = beastForms();
    const groups = new Map();
    for (const item of forms) {
      if (!groups.has(item.cr)) groups.set(item.cr, []);
      groups.get(item.cr).push(item);
    }
    const rows = [];
    const sections = [];
    for (const [cr, items] of groups) {
      const section = el("section", "", "druid-known-group");
      const heading = el("h3", `CR ${cr}`, "druid-known-group__title");
      const list = el("div", "", "druid-known-list");
      for (const item of items) {
        const allowed = globalScope.isDruidBeastAllowed(item, c.level, cap.maxCr);
        const speed = globalScope.BestiaryCatalog.getForTabletop(item.key)?.speed || {};
        const row = el("div", "", `druid-known-form${allowed ? "" : " is-locked"}`);
        row.dataset.beast = item.key;
        const input = checkField(row, "", allowed && c.druid.knownForms.includes(item.key));
        input.setAttribute("aria-label", `已知形態：${item.label}`);
        input.disabled = !allowed;
        const name = button(item.label, () => toggleDetail(), false, "druid-beast-name");
        name.setAttribute("aria-expanded", "false");
        const detail = el("div", "", "druid-known-detail");
        detail.id = `druid-known-detail-${++fieldSequence}`;
        detail.hidden = true;
        name.setAttribute("aria-controls", detail.id);
        const tags = el("span", "", "druid-tags");
        if (item.user) tags.append(userTag());
        for (const [type, label] of MOVEMENT_FILTERS.slice(1)) if (speed[type]) tags.append(tag(label));
        if (!allowed) {
          const lock = tag("", "druid-tag--locked");
          const level = unlockLevel(item, capAt);
          lock.append(el("span", "🔒", "druid-tag__icon"), document.createTextNode(level ? ` ${level} 級解鎖` : " 無法變形"));
          lock.firstChild.setAttribute("aria-hidden", "true");
          tags.append(lock);
        }
        function toggleDetail() {
          const open = detail.hidden;
          if (open && !detail.firstChild) detail.append(beastCard(item.key));
          detail.hidden = !open;
          name.setAttribute("aria-expanded", String(open));
        }
        row.append(name, tags, detail);
        list.appendChild(row);
        rows.push({ key: item.key, input, row, speed, section });
      }
      section.append(heading, list);
      sections.push(section);
      content.appendChild(section);
    }
    // 找不到的形態：移除是立即生效（不等「儲存」），其他勾選照舊等儲存。
    const missing = api().getDruidMissingForms?.() || [];
    if (missing.length) {
      const block = el("section", "", "druid-known-missing");
      block.append(el("h3", `找不到的形態（不算進 ${c.rules.known} 種）`, "druid-known-group__title"));
      for (const item of missing) {
        const row = el("div", "", "druid-known-missing__row");
        const remove = button("移除", control => {
          const result = api().commitDruidOperation("forget", { key: item.key }, context().token);
          if (!result.ok) { error.textContent = result.message; return; }
          row.remove();
          if (!block.querySelector(".druid-known-missing__row")) block.remove();
          control.blur();
        });
        remove.setAttribute("aria-label", `移除${item.label}`);
        row.append(el("span", item.label), remove);
        block.append(row);
      }
      block.append(el("p", "這些形態的資料暫缺或已不符合條件。可以保留到資料補齊，也可以按「移除」。", "druid-known-missing__note"));
      content.appendChild(block);
    }
    content.appendChild(error);

    const update = () => {
      const selected = rows.filter(item => item.input.checked).length;
      count.textContent = `已選 ${selected}／${c.rules.known}`;
      count.classList.toggle("is-over-limit", selected > c.rules.known);
    };
    rows.forEach(item => item.input.addEventListener("change", update));
    let filter = "all";
    const filterButtons = MOVEMENT_FILTERS.map(([value, label]) => {
      const chip = el("button", label, "druid-chip");
      chip.type = "button";
      chip.addEventListener("click", () => applyFilter(value));
      filters.appendChild(chip);
      return { value, chip };
    });
    function applyFilter(value) {
      filter = value;
      filterButtons.forEach(item => item.chip.setAttribute("aria-pressed", String(item.value === value)));
      rows.forEach(item => { item.row.hidden = value !== "all" && !item.speed[value]; });
      sections.forEach(section => { section.hidden = rows.every(item => item.section !== section || item.row.hidden); });
    }
    recommend.addEventListener("click", () => {
      rows.forEach(item => { if (!item.input.disabled) item.input.checked = RECOMMENDED_FORMS.includes(item.key); });
      update();
    });
    applyFilter(filter);
    update();

    const decision = globalScope.AppDialog.showContent({ title: labels.known, content, trigger, confirmLabel: "儲存已知形態", cancelLabel: "取消", dismissOnBackdrop: false,
      resolveConfirm: () => validateAndCommit("known", () => ({ keys: rows.filter(item => item.input.checked).map(item => item.key) }), api().getDruidContext(), error) });
    attachHeaderNote(content, count);
    const result = await decision;
    if (!result?.ok) return false;
    globalScope.AppDialog.notify(`${labels.known}已完成。`, { tone: "success" });
    return true;
  }

  async function showBeastCard(trigger) {
    const beast = form();
    if (!beast) return;
    const content = el("div", "", "druid-beast-card");
    content.append(beastCard(beast.key));
    await globalScope.AppDialog.showContent({ title: `${nameOf(beast.key)}的資料`, content, trigger, actions: [{ label: "關閉", value: "close" }] });
  }

  async function openAid(trigger) {
    const c = context();
    if (c.incapacitated || !c.remaining || !globalScope.hasClassFeature("druid", "druid-lands-aid", c.level)) return false;
    const actor = globalScope.WorkspaceCharacters?.getActive()?.id;
    const health = api().getLifeStatus();
    const saveDc = () => globalScope.ActionPanel.getClassValueContext("druid").getSpellSaveDc();
    const dc = saveDc();
    if (!Number.isInteger(dc)) {
      globalScope.AppDialog.notify("請先設定德魯伊法術豁免 DC。", { tone: "warning" });
      return false;
    }
    const formula = c.rules.aidDice;
    const automatic = diceEnabled();
    const resolution = globalScope.TabletopResolution;
    const steps = [
      { label: labels.aid, check: { kind: "target-save", abilities: ["con"], dc }, onSuccess: "half",
        effect: { kind: "damage", damageType: "necrotic", formula } },
      { label: labels.aid, effect: { kind: "healing", formula, target: "choice" } }
    ];
    const target = resolution.createHealingTargetControl(steps);
    const error = errorLine();
    const spend = `消耗 1 次荒野形態（${c.remaining} → ${c.remaining - 1}）`;
    const healingTarget = await globalScope.AppDialog.showContent({
      title: labels.aid, trigger, cancelLabel: "取消", confirmLabel: automatic ? "確認使用" : "輸入擲骰結果", dismissOnBackdrop: false,
      message: globalScope.ActionPanel.getClassDescription("druid", "druid-lands-aid") + `\n\n荒野形態剩餘次數 ${c.remaining} → ${c.remaining - 1}`,
      renderContent: body => body.append(target.element, error),
      resolveConfirm() {
        const choice = target.read();
        if (!choice) error.textContent = "請選擇治療對象。";
        else if (choice === "self" && (health.currentHp === null || !(health.maximumHp > 0))) error.textContent = "治療自己前，請先設定目前與最大 HP。";
        else return choice;
        return false;
      }
    });
    if (!healingTarget) return false;
    const result = await resolution.run(steps, {
      title: labels.aid, sourceLabel: labels.aid, trigger, healingTarget, directEffect: true, rollDamage: true, summary: spend,
      commit() {
        const life = api().getLifeStatus();
        if (globalScope.WorkspaceCharacters?.getActive()?.id !== actor || automatic !== diceEnabled() || saveDc() !== dc
          || (healingTarget === "self" && (health.currentHp !== life.currentHp || health.maximumHp !== life.maximumHp))) {
          globalScope.AppDialog.notify("角色或擲骰設定已變更，請重新確認。這次沒有消耗荒野形態。", { tone: "warning" });
          return false;
        }
        const committed = api().commitDruidOperation("aid", {}, c.token);
        if (!committed.ok) globalScope.AppDialog.notify(committed.message, { tone: "warning" });
        return committed.ok;
      }
    });
    if (!result.ok && !["canceled", "busy", "commit"].includes(result.reason)) {
      globalScope.AppDialog.notify("無法結算大地之援，請確認德魯伊法術豁免 DC 與骰式。", { tone: "warning" });
    }
    return result.ok;
  }

  // 命中視窗據此列出原初打擊。本回合是否已用過，由玩家在命中時確認。
  function getPrimalStrike() {
    if (!hasPrimalStrike()) return null;
    const sameActor = api().captureCombatCheck();
    const formula = context().rules.primalStrikeDice;
    return {
      name: "原初打擊", rule: { types: PRIMAL_STRIKE_TYPES, formula },
      summary: `原初打擊：命中生物時可多造成 ${formula} 傷害，自己的回合限 1 次。`,
      isCurrent: () => sameActor() && hasPrimalStrike() && context().rules.primalStrikeDice === formula
    };
  }

  // 單獨擲命中時用的額外傷害。重擊時傷害骰加倍。
  async function primalStrike(trigger) {
    const content = el("div", "", "druid-operation");
    const dice = context().rules.primalStrikeDice;
    content.append(el("p", `自己的回合限 1 次。以武器或荒野形態的野獸攻擊命中生物時，可額外造成 ${dice} 傷害。請確認本回合尚未使用。`));
    const type = selectField(content, "傷害類型", PRIMAL_STRIKE_TYPES.map(value => globalScope.getDamageTypeLabel(value)).map(value => ({ value, label: value })));
    const critical = checkField(content, "重擊（傷害骰加倍）");
    await globalScope.AppDialog.showContent({ title: "原初打擊", content, trigger, confirmLabel: "擲額外傷害", cancelLabel: "取消",
      resolveConfirm() {
        if (!hasPrimalStrike() || context().rules.primalStrikeDice !== dice || !diceEnabled()) return false;
        const expression = critical.checked ? globalScope.TabletopResolution.criticalExpression(dice) : dice;
        globalScope.DiceRoller.rollExpression(expression, { label: `原初打擊：${type.value}${critical.checked ? "（重擊）" : ""}` });
        return true;
      }
    });
  }

  // 擲先攻的共用視窗讀這份說明。只在荒野形態用完時提供。
  function getInitiativeOffer() {
    const read = () => {
      const { rules, remaining, incapacitated } = context();
      return rules.archdruid && remaining === 0 && !incapacitated;
    };
    if (!read()) return null;
    const sameActor = api().captureCombatCheck();
    const { maximum } = context().rules;
    return {
      name: labels.evergreen, useLabel: "恢復並擲先攻", skipLabel: "不恢復，直接擲",
      message: `荒野形態剩 0／${maximum} 次。可用「${labels.evergreen}」恢復 1 次。`,
      isCurrent: () => sameActor() && read(),
      apply() {
        const result = api().commitDruidOperation("evergreen", {}, context().token);
        if (result.ok) globalScope.AppDialog.notify(`荒野形態已恢復 1 次，剩 1／${maximum} 次。`, { tone: "success" });
        return result.ok;
      }
    };
  }

  // 獸形施法不能施放的法術，在法術卡上先標出來，點開再看原因。
  function getShapeNote(entry) {
    return form() && context().rules.beastSpells && api().isWildShapeCastingBlocked(entry) ? "變形中不能施放。" : "";
  }

  // 強化元素狂怒（強力施法）：德魯伊戲法的射程加 300 呎，射程不到 10 呎的不變。
  function getCantripNotes(entry) {
    if (!entry || entry.itemSpell || entry.spellClass !== "druid" || entry.spell?.level !== 0
      || !hasFury(POTENT_ID) || !api().hasCurrentClassFeature(IMPROVED_FURY_ID)) return [];
    const feet = globalScope.SpellCatalog.getCastTraits(entry.spellId)?.range?.feet;
    return feet >= 10 ? [{ name: "強化元素狂怒", detail: `射程 ${feet} 呎延長為 ${feet + 300} 呎。` }] : [];
  }

  // ---- 行動頁 ----

  // 「可用選項」只列沒有攻擊檢定的野獸動作（多重攻擊、蛛網、墨雲等）；攻擊只在上方的攻擊卡出現一次。按鈕名稱是動作名稱，來源小字是形態名稱（5e）。
  // 動作 key（druid-beast-<key>-<id>）與偏好 key（official:<mode>:…）不變，隱藏偏好照常生效。
  // 「解除荒野形態」（druid-end-wild-shape）不再列出（5e）：解除在總覽卡、其他分頁的狀態列與「荒野形態」說明末端；舊的隱藏偏好留著不影響。
  function getActionOptions(mode) {
    const beast = shapeForm(), options = [];
    const active = api().getActiveTransformation();
    for (const action of beast?.actions || []) {
      if (action.mode !== mode || Number.isFinite(action.hit)) continue;
      const key = active ? `${active.featureId}-shape-${beast.key}-${action.id}` : `druid-beast-${beast.key}-${action.id}`;
      options.push({ key, label: action.name, description: action.text || "",
        beastActionId: action.id, source: nameOf(beast.key) });
    }
    if (globalScope.SHARE_MODE !== true) {
      for (const profile of globalScope.UserContent?.getTransformationFeatures?.() || []) {
        if (profile.mode !== mode && !(mode === "action" && profile.mode === "free")) continue;
        options.push({ key: `${profile.featureId}-transformation`, label: profile.name, transformationId: profile.featureId,
          description: `${globalScope.Transformation.modeLabel(profile.mode)}・最多 ${profile.hours} 小時` });
      }
    }
    return options.map(option => ({ ...option, preferenceKey: `official:${mode}:${option.key}` }));
  }

  // 變形與大地之援共用荒野形態次數；召喚另可選法術位，次數用完仍能開啟選擇。
  function druidActionArea(c, operation, overview = false) {
    const beast = form();
    const shifted = operation === "shape" && Boolean(beast || api().getDruidMissingFormKey?.());
    const companion = operation === "companion";
    const blocker = companion && api().getCastingBlocker(c.companionEntry);
    const blocked = companion ? blocker.blocked : c.incapacitated || !c.remaining;
    const status = el("span", (shifted ? "更換會" : "") + "消耗 1 次荒野形態 ");
    status.append(usagePips(c));
    const secondary = [];
    if (companion && (c.remaining || c.hasSpellSlot)) status.append(el("br"), c.hasSpellSlot ? "或消耗 1 個法術位" : "目前沒有可用法術位");
    let warning = "";
    if (c.incapacitated) warning = "失能時無法使用此能力。";
    else if (companion) warning = blocker.reason;
    else if (!c.remaining) warning = "荒野形態已用完：短休恢復 1 次，長休全部恢復。";
    if (warning) status.append(el("br"), el("span", warning, "druid-card__warning"));

    // 行動頁變形中只提供更換與解除，恢復入口仍留在總覽和資源頁。
    if (!companion && !c.remaining && (overview || !shifted)) {
      if (c.level >= 5) secondary.push({
        button: button("野性復甦", trigger => openOperation("resurge-shape", trigger), c.incapacitated || !c.hasSpellSlot),
        status: c.hasSpellSlot ? "自己的回合限 1 次，1 個法術位換 1 次荒野形態" : "目前沒有可用法術位"
      });
      if (overview && c.rules.archdruid) secondary.push({
        button: button("常青荒野形態", trigger => openOperation("evergreen", trigger), c.incapacitated),
        status: "擲先攻時恢復 1 次"
      });
    }
    if (shifted) {
      secondary.push({ button: button("更換形態", openShape, blocked), status });
      if (overview && beast) secondary.push({ button: button("資料卡", showBeastCard) });
      if (overview) return globalScope.createTabletopActionArea({ secondary });
      return globalScope.createTabletopActionArea({
        primary: button("解除形態", trigger => openOperation("end", trigger)),
        status: "解除後不退還次數", secondary, end: true
      });
    }
    if (overview) secondary.push({ button: button(`已知形態 ${visibleKnownForms(c).length}／${c.rules.known}`, openKnown) });
    const label = companion ? "召喚夥伴" : operation === "aid" ? "使用大地之援" : "變形";
    const primary = button(label, trigger => openOperation(operation, trigger), blocked);
    if (companion) primary.setAttribute("aria-label", `${label}（${labels.companion}）`);
    return globalScope.createTabletopActionArea({ primary, status, secondary });
  }

  function appendActionControl(target, option) {
    if (option.transformationId) {
      const c = api().getTransformationContext(option.transformationId);
      if (c) target.append(globalScope.Transformation.createActionArea(c));
      return;
    }
    if (option.beastActionId) {
      const beast = shapeForm();
      const action = beast?.actions.find(item => item.id === option.beastActionId);
      if (action) appendBeastAction(target, beast, action);
      return;
    }
    target.append(druidActionArea(context(), option.druidOperation));
    if (option.druidOperation === "companion") appendCompanionSpell(target);
  }

  // 荒野夥伴施放的是尋獲魔寵：按鈕下方附法術說明，不必另外開視窗查。
  function appendCompanionSpell(target) {
    const spell = globalScope.SpellCatalog?.getSpell("find-familiar");
    const view = spell && globalScope.TabletopSpells?.createSpellDescriptionView?.(spell, { wildCompanion: true });
    if (!view) return;
    const section = el("section", "", "druid-companion-spell");
    const title = el("p", "", "druid-companion-spell__title");
    title.append(el("strong", spell.nameZh), el("span", spell.nameEn, "tabletop-spell-detail__english"));
    section.append(title, view);
    target.append(section);
  }

  const isUsed = (beast, action) => {
    const active = api().getActiveTransformation();
    return active ? api().isTransformationActionUsed(action.id) : context().druid.beastUsed.includes(`${beast.key}:${action.id}`);
  };

  function setBeastActionUsed(action, used) {
    return api().getActiveTransformation()
      ? api().setTransformationActionUsed(action.id, used)
      : api().commitDruidOperation(used ? "beast-use" : "beast-recharge", { actionId: action.id }, context().token);
  }

  // 充能／每日能力：「已使用」勾選（勾＝使用、取消＝恢復），充能另有「擲充能」；比照資源頁的勾選做法。
  function createRecoveryControls(beast, action) {
    const used = isUsed(beast, action);
    const wrap = el("div", "", "druid-beast-recovery");
    const limit = RECOVERY_LABELS[action.recovery] || `每天 ${action.uses || 1} 次`;
    wrap.append(tag(limit, "druid-tag--recovery"));
    const checkbox = checkField(wrap, "已使用", used);
    checkbox.setAttribute("aria-label", `${action.name}已使用`);
    checkbox.addEventListener("change", () => {
      const result = setBeastActionUsed(action, checkbox.checked);
      if (!result.ok) {
        checkbox.checked = !checkbox.checked;
        globalScope.AppDialog.notify(result.message, { tone: "error" });
      }
    });
    if (action.recovery.startsWith("recharge")) rollButton(wrap, `${action.name}充能（${action.recovery === "recharge-5" ? "5–6" : "6"} 成功）`, "1d6", {
      text: "擲充能", historyLabel: globalScope.BestiaryCatalog.isMMId(beast.key) ? "形態充能" : undefined
    });
    if (used) wrap.append(el("p", action.recovery.startsWith("recharge") ? "回合開始擲出充能後，取消勾選即可再用。" : "符合恢復條件後取消勾選。", "druid-beast-recovery__hint"));
    return wrap;
  }

  // 野獸動作的說明（行動頁「可用選項」的說明區）：句子裡的骰子直接可以按（5e），沒有骰子時照原文。
  function renderBeastDescription(target, option) {
    const beast = shapeForm();
    const action = beast?.actions.find(item => item.id === option.beastActionId);
    if (!action?.textParts) { target.textContent = option.description; return; }
    globalScope.CreatureDialog.appendTextParts(target, action.textParts, `${nameOf(beast.key)}${action.name}`, action.recovery && isUsed(beast, action), beast.key);
  }

  // 「可用選項」裡的野獸動作（沒有攻擊檢定）：豁免、傷害擲骰與使用限制；說明句子裡的骰子已經在說明裡（inText），不另放按鈕。
  function appendBeastAction(target, beast, action) {
    const used = action.recovery && isUsed(beast, action);
    const controls = el("div", "", "druid-beast-action-controls");
    if (action.recovery) controls.append(createRecoveryControls(beast, action));
    const rolls = el("div", "", "druid-button-row");
    for (const damage of (action.damage || []).filter(item => !item.inText)) {
      if (damage.expression) rollButton(rolls, `${action.name}：${damage.expression} ${damage.type}`, damage.expression, {
        historyLabel: globalScope.BestiaryCatalog.isMMId(beast.key) ? `形態：${damage.type}` : undefined
      }).disabled ||= Boolean(used);
      else rolls.append(el("span", `${damage.type} ${damage.fixed}（固定）`));
    }
    for (const item of (action.conditional || []).filter(entry => !entry.inText)) rollButton(rolls, `${item.name} ${item.expression}（條件成立時）`, item.expression).disabled ||= Boolean(used);
    if (rolls.childElementCount) controls.append(rolls);
    if (!diceEnabled() && (rolls.querySelector("button") || action.textParts || action.recovery?.startsWith("recharge"))) controls.append(diceOffNote());
    if (!action.damage && !action.recovery) controls.append(el("p", "依上方說明操作；不自動判定目標或移動。", "druid-resource-note"));
    target.appendChild(controls);
  }

  // 原初打擊勾選且可用時的攻擊備註：取自內容檔的 attackNote（15 級起 attackNoteByLevel），和武器卡備註同一段字。
  function primalStrikeNote() {
    return hasPrimalStrike() ? globalScope.formatAttackNote(globalScope.getClassOptionAttackNote(PRIMAL_STRIKE_ID), "card") : "";
  }

  // 結果視窗接著列出攻擊說明。句子裡的骰子可以直接按，條件是否成立由玩家判斷。
  // 重擊只加倍這次命中的傷害骰，豁免後或之後每回合才受到的傷害不加倍。
  function createBeastEffectNote(beast, action, { outcome, critical }) {
    if (!action.text || !outcome || (outcome === "miss" && !action.text.includes("未命中"))) return null;
    const note = el("p", outcome === "miss" ? "攻擊說明：" : "命中效果：", "druid-beast-effect-note");
    if (!action.textParts) { note.append(action.text); return note; }
    let doubled = false;
    const parts = action.textParts.map((part, index, list) => {
      if (!critical || !part.dice || action.save || /回合開始時[^。]*$/u.test(list[index - 1]?.text || "")) return part;
      doubled = true;
      return { ...part, dice: globalScope.TabletopResolution.criticalExpression(part.dice) };
    });
    globalScope.CreatureDialog.appendTextParts(note, parts, `${nameOf(beast.key)}${action.name}`, false, beast.key);
    if (doubled) note.append("（重擊，傷害骰已加倍）");
    if (parts.some(part => part.dice)) note.append("符合條件就按骰子擲傷害。");
    return note;
  }

  // 子職能力可改變野獸攻擊的傷害類型，或在條件成立時追加傷害。攻擊卡和藉機攻擊共用。
  function getBeastAttackEffects() {
    const sources = form() ? api().getEffectSources() : [];
    const typeId = sources.find(entry => entry.effects.wildShapeDamageType)?.effects.wildShapeDamageType;
    const damageType = typeId && globalScope.getDamageTypeLabel(typeId) + "傷害";
    const retype = item => ({ ...item, type: damageType, typeId });
    return {
      damageType,
      extraDamage: sources.flatMap(({ source, effects }) => effects.wildShapeExtraDamage ? [{ ...effects.wildShapeExtraDamage, label: source.label }] : []),
      changeType: action => ({ ...action, damage: action.damage?.map(retype),
        conditional: action.conditional?.map(item => item.damage ? { ...item, damage: retype(item.damage) } : item) })
    };
  }

  // 野獸攻擊走武器的攻擊結算，數值取自攻擊卡。原初打擊限荒野形態和自己的回合，房規變身不列。
  function createBeastAttack(beast, action, extraDamage, { offTurn = false } = {}) {
    const featureId = () => api().getActiveTransformation()?.featureId || "";
    const feature = featureId();
    const sameActor = api().captureCombatCheck();
    const isCurrent = () => sameActor() && shapeForm()?.key === beast.key && featureId() === feature;
    const toDamage = item => ({ ...(item.expression ? { expression: item.expression } : { fixed: item.fixed }), damageType: item.typeId });
    const mode = offTurn ? "melee" : { 近戰: "melee", 遠程: "ranged" }[action.attack?.kind];
    const alternatives = (action.conditional || []).filter(item => item.damage);
    const variants = [];
    for (const item of alternatives.filter(entry => entry.replaces)) {
      const same = variants.find(entry => entry.name === item.name);
      if (same) same.damage.push(toDamage(item.damage));
      else variants.push({ name: item.name, damage: [toDamage(item.damage)] });
    }
    const benefits = [feature || offTurn ? null : getPrimalStrike(), ...[
      ...extraDamage.map(item => ({ name: item.label, formula: item.formula, type: item.damageType })),
      ...alternatives.filter(item => !item.replaces).map(item => ({ name: item.name, formula: item.expression, type: item.damage.typeId }))
    ].map(({ name, formula, type }) => ({ name, condition: "條件成立時", rule: { formula, fixedType: type },
      damageTypeLabel: ` ${globalScope.getDamageTypeLabel(type)}傷害`, isCurrent }))].filter(Boolean);
    const attack = { attackBonus: action.hit, damage: (action.damage || []).map(toDamage), mode, variants };
    const notes = [];
    const resolve = ({ title, canApply, ...options }) => globalScope.TabletopResolution.run([{
      label: globalScope.BestiaryCatalog.isMMId(beast.key) ? "形態攻擊" : action.name,
      check: { kind: "attack", attack: "beast", ...(mode && { mode }) },
      effect: attack.damage.length ? { kind: "damage" } : { kind: "manual", text: "沒有傷害數值，請依攻擊說明處理。" }
    }], {
      key: `beast:${action.id}`, ...options, title, notes, canApply: () => isCurrent() && canApply?.() !== false,
      attack: () => attack, attackFeature: { title, benefits },
      spendAttack() {
        if (!action.recovery) return true;
        const result = isUsed(beast, action) ? { ok: false, message: `${action.name}已使用，恢復後才能再用。` } : setBeastActionUsed(action, true);
        if (result.ok) notes.push(`${action.name}已標記為「已使用」。`);
        else globalScope.AppDialog.notify(result.message, { tone: "warning" });
        return result.ok;
      },
      createFollowup: (entries, details) => createBeastEffectNote(beast, action, details)
    });
    return { attack, resolve };
  }

  // 變形後的近戰攻擊也能用來藉機攻擊。已用掉的充能或每日攻擊不列。
  function getOpportunityAttacks() {
    const beast = shapeForm();
    if (!beast) return [];
    const { damageType, extraDamage, changeType } = getBeastAttackEffects();
    return beast.actions.filter(action => Number.isFinite(action.hit) && /近戰/u.test(action.attack?.kind || "")
      && !(action.recovery && isUsed(beast, action))).flatMap(action => {
      const label = nameOf(beast.key) + action.name;
      return [{ label, action }, ...(damageType ? [{ label: `${label}（${damageType}）`, action: changeType(action) }] : [])];
    }).map(({ label, action }) => ({ label, ...createBeastAttack(beast, action, extraDamage, { offTurn: true }) }));
  }

  // 行動頁武器區：野獸的攻擊卡（特性只在總覽的狀態卡寫一次，5e）＋穿戴／持用的武器。
  function renderBeastWeapons(target, getWeaponData, createWeaponSummary) {
    const beast = shapeForm();
    if (!beast) return false;
    const wrap = el("div", "", "druid-beast-attacks");
    wrap.append(el("h3", `${nameOf(beast.key)}的攻擊`, "druid-beast-attacks__title"));
    if (!diceEnabled()) wrap.append(diceOffNote());
    const primalNote = api().getActiveTransformation() ? "" : primalStrikeNote();
    const attacks = beast.actions.filter(item => Number.isFinite(item.hit));
    // 只變更目前攻擊卡的傷害類型與擲骰標籤，不修改怪物資料或沿用到下一次變形。
    const { damageType, extraDamage, changeType } = attacks.length ? getBeastAttackEffects() : { extraDamage: [] };
    const replace = damageType && checkField(wrap, `將野獸攻擊的傷害改為${damageType}`);
    for (const extra of extraDamage) {
      const row = el("div", "", "druid-button-row");
      rollButton(row, `${extra.label} +${extra.formula} ${globalScope.getDamageTypeLabel(extra.damageType)}傷害`, extra.formula);
      wrap.append(row);
    }
    const card = source => {
      const action = replace?.checked ? changeType(source) : source;
      return globalScope.CreatureDialog.createBeastAttackCard(action, {
        creatureId: beast.key, creatureName: nameOf(beast.key),
        used: Boolean(action.recovery && isUsed(beast, action)),
        primalNote,
        recoveryControl: action.recovery ? createRecoveryControls(beast, action) : null,
        onResolve: trigger => void createBeastAttack(beast, action, extraDamage).resolve({ trigger, title: `${nameOf(beast.key)}・${action.name}` })
      });
    };
    const cards = attacks.map(card);
    wrap.append(...cards);
    replace?.addEventListener("change", () => attacks.forEach((action, index) => {
      const updated = card(action);
      cards[index].replaceWith(updated);
      cards[index] = updated;
    }));
    if (!attacks.length) wrap.append(el("p", "這種形態沒有攻擊；能做的事在下面的「可用選項」。", "druid-resource-note"));
    if (api().isStateActive?.("barbarian-rage")) wrap.append(el("p", "野獸攻擊的狂暴傷害由 DM 裁定後另加。", "druid-resource-note"));
    const main2Shield = document.getElementById("offHandAsMain")?.checked === true
      && globalScope.isEffectiveEquippedShield?.();
    const hands = main2Shield ? ["main"] : ["main", "off"];
    const equipment = api().getShapeEquipment();
    const weapons = hands.filter(hand => equipment[hand] === "wear").map(getWeaponData).filter(item => item.name && !globalScope.isShieldItem?.(item.name));
    target.replaceChildren(wrap, ...weapons.map(createWeaponSummary));
    if (weapons.length && !globalScope.isWeaponAttackAutomationEnabled?.()) target.append(el("p", "目前武器為手填模式，請依變形後屬性自行裁定武器加值；野獸攻擊可直接擲骰。"));
    return true;
  }

  // ---- 狀態卡與細狀態列 ----

  // 找不到形態資料時仍算變形中，用警告色提醒數值照原形。
  const shapeTone = missingKey => missingKey ? "warning" : "benefit";

  function endShapeButton() {
    const end = button("解除形態", trigger => openOperation("end", trigger));
    end.setAttribute("aria-label", "解除荒野形態");
    return end;
  }

  // 總覽的荒野形態狀態卡（5e）：小標「荒野形態」、標題（原形／形態名稱＋體型類型・CR）；
  // 變形中右上角是「解除形態」，下面列時限與施法、特性框（名稱＋說明，常駐）、「更換形態」「資料卡」；原形主按鈕「變形」＋「已知形態 n／m」。
  // 找不到目前形態時，數值照原形算，可以解除或更換。
  function renderOverview(mount, c, beast) {
    const missingKey = beast ? "" : api().getDruidMissingFormKey?.() || "";
    const shaped = Boolean(beast || missingKey);
    const title = el("h3");
    if (beast) {
      const row = globalScope.BestiaryCatalog?.getRowForTabletop(beast.key);
      title.append(document.createTextNode(nameOf(beast.key)), el("span", `${beast.size_type}${row?.cr !== undefined ? `・CR ${row.cr}` : ""}`, "druid-card__type"));
    } else title.textContent = missingKey ? missingLabel(missingKey) : "原形";
    const heading = [el("span", "荒野形態", "tabletop-eyebrow"), title];
    globalScope.createTabletopEffectCard(mount, shaped
      ? { tone: shapeTone(missingKey), heading, tag: shapeStatus(missingKey), end: endShapeButton(), endNote: "解除後不退還次數" } : { heading });
    if (beast) {
      mount.append(el("p", `最長 ${c.rules.hours} 小時・${shapeCastingText(c.rules)}`, "druid-card__note"));
      if (beast.traitList?.length) {
        const traits = el("div", "", "druid-card__traits");
        traits.setAttribute("aria-label", `${nameOf(beast.key)}的特性`);
        for (const trait of beast.traitList) {
          const line = el("p");
          line.append(el("strong", `${trait.name}：`), document.createTextNode(trait.text));
          traits.append(line);
        }
        mount.append(traits);
      }
    } else if (missingKey) {
      mount.append(el("p", globalScope.BestiaryCatalog.isMMId(missingKey)
        ? "這台裝置缺少野獸資料，暫時使用原形數值。補回資料後會自動恢復。"
        : "這隻自創生物被刪除了，或不在這台裝置上。數值照原形算；資料回來後會自動恢復。", "druid-card__warning"));
    } else {
      mount.append(el("p", `附贈動作變成已知的野獸：最長 ${c.rules.hours} 小時，獲得 ${api().getDruidTemporaryHpGain?.(c.level) ?? c.level} 點臨時 HP。`, "druid-card__note"));
    }
    mount.append(druidActionArea(c, "shape", true));
    if (c.druid.companion) {
      const companion = el("div", "", "druid-card__companion");
      companion.append(el("span", "荒野夥伴已召喚・精類・長休後消失"), button("移除夥伴", trigger => openOperation("end-companion", trigger)));
      mount.append(companion);
    }
  }

  // 其他分頁的狀態列（5e）：技能、行動、法術頁同一個樣子：荒野形態・形態名稱、剩 2／3、「解除形態」；
  // 法術頁下面多一行施法提示，行動頁另放元素狂怒的原初打擊（原形也顯示）。回傳是否有內容。
  function renderStrip(mount, panel, c, beast) {
    const primal = panel === "actions" && hasPrimalStrike();
    const missingKey = beast ? "" : api().getDruidMissingFormKey?.() || "";
    const shaped = Boolean(beast || missingKey);
    if (!shaped && !primal) return false;
    const strike = primal && button(`原初打擊 +${c.rules.primalStrikeDice}`, primalStrike, !diceEnabled());
    if (shaped) {
      const name = el("strong", `荒野形態・${beast ? nameOf(beast.key) : missingLabel(missingKey)}`);
      globalScope.createTabletopEffectCard(mount, { tone: shapeTone(missingKey), heading: [name, usagePips(c)], tag: shapeStatus(missingKey), end: endShapeButton() });
      if (strike) {
        const actions = el("div", "", "tabletop-effect-card__actions");
        actions.append(strike);
        mount.append(actions);
      }
      if (panel === "spells" && !globalScope.BestiaryCatalog.isMMId(missingKey)) mount.append(el("p", shapeCastingText(c.rules, true)));
    } else globalScope.createTabletopEffectCard(mount, { heading: [el("strong", "元素狂怒")], start: strike });
    return true;
  }

  function render() {
    if (!api() || api().getMode() !== "tabletop") return;
    const panel = api().getPanel();
    const customMount = document.getElementById(`tabletop-transformation-${panel}`);
    if (customMount) globalScope.Transformation?.render(customMount, panel);
    const mount = document.getElementById(panel === "overview" ? "tabletop-druid-overview" : STRIP_MOUNTS[panel] || "");
    if (!mount) return;
    const c = context(), beast = form();
    mount.replaceChildren();
    mount.className = "";
    if (c.level < 2) { mount.hidden = true; return; }
    if (panel === "overview") {
      renderOverview(mount, c, beast);
      mount.hidden = false;
    } else mount.hidden = !renderStrip(mount, panel, c, beast);
  }

  function scheduleRender(event) {
    if ((event?.type === "input" || event?.type === "change")
      && !api()?.isCharacterFieldEvent(event)) return;
    if (api()?.getMode() !== "tabletop" || scheduled) return;
    scheduled = requestAnimationFrame(() => { scheduled = 0; render(); });
  }

  // 行動頁「荒野形態」選項的規則說明（職業內容檔的跑團段落）：條列（ActionPanel.LIST_BULLET 開頭）轉成清單，「變形規則」加粗。
  function renderShapeDescription(target, description) {
    target.classList.add("druid-shape-description");
    const bullet = globalScope.ActionPanel.LIST_BULLET;
    for (const block of String(description).split(/\n\n+/)) {
      if (block.startsWith(bullet)) {
        const list = el("ul");
        block.split("\n").forEach(line => list.appendChild(el("li", line.startsWith(bullet) ? line.slice(bullet.length) : line)));
        target.appendChild(list);
      } else {
        const paragraph = el("p");
        paragraph.appendChild(el(block === "變形規則" ? "strong" : "span", block));
        target.appendChild(paragraph);
      }
    }
  }

  globalScope.TabletopDruid = Object.freeze({ openOperation, getActionOptions, appendActionControl, renderBeastDescription, renderBeastWeapons, renderShapeDescription, createResourceRow, render, primalStrike, getPrimalStrike, getInitiativeOffer, getCantripNotes, getShapeNote, getOpportunityAttacks });
  document.addEventListener("DOMContentLoaded", render);
  document.addEventListener("input", scheduleRender);
  document.addEventListener("change", scheduleRender);
  for (const event of ["tabletopstatechange", "tabletopmodechange", "modechange", "tabletop-panelchange", "dicerollmodechange"]) globalScope.addEventListener(event, scheduleRender);
})(window);
