"use strict";

// 自創子職編輯與預覽，並提供主職編輯器共用的欄位。
const createUserEditorSubclass = ({
  globalScope,
  session,
  store: {
    stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage, setStatus, load,
    getFreshEditorLibrary
  },
  kinds: {
    LIMITS, ADD_LIMITS, DELETE_RESTORE_TEXT, MAX_LEVEL, ABILITY_LABELS, SUBCLASS_LIMITS, isUserClassId,
    subclassFeatureId
  },
  common: {
    nameBase, cleanItemName, TEXT_CONTROL_CHARS_GLOBAL, classLabel, cleanToggleStateLabel, cleanShortName,
    copyState, extrasOf
  },
  grants: { GRANT_ITEMS, CUSTOM_WORK_STATE_MAX },
  templates: { characterClassLevel, subclassNameContext },
  classValidation: {
    SUBCLASS_KEYS, SUBCLASS_CASTING_LIMITS, SUBCLASS_CASTING_ABILITIES, SUBCLASS_FEATURE_KEYS,
    classSubclassResources, classCastsSpells, castingClassIds, spellListHasCantrips, normalizeSubclass,
    subclassFeatureLevels
  },
  ids: { createSubclassId },
  effects: { element },
  characterClasses: { classById, subclassById, classStores },
  writes: { commitSubclass, refreshSubclassSheet },
  fields: {
    writeFailureMessage, counters, counter, createFieldErrorSummary, fieldMessages, attachFieldMessage, setFieldMessage, textInput,
    englishNameField, labeled, closeNameTips, attachNameTips, selectInput, choice, compactLine
  },
  grantEditor: { grantExpanders, createGrantEditor, createWorkStateEditor },
  spellEditor: { createSpellGrantEditor },
  actionEditor: {
    builtinStateChoices, createFeatureStateEditor, createFeatureResourceEditor, createFeatureActionsEditor,
    createStateGrantEditor, createHintEditor
  },
  featureEditor: { createFeatureOptionEditor, createFeatureTableEditor, createModeConditionEditor }
}) => {
  // ── 自訂子職的編輯視窗（「自創房規資料庫」總覽的子職組進來；入口只在總覽，21.6） ──

  const userSubclassClassIds = () => Object.keys(classStores().rules || {}).filter(id => subclassFeatureLevels(id).length);
  const subclassCountForClass = (classId, exceptId = "") => (session.state.subclasses || []).filter(subclass => subclass.class === classId && subclass.id !== exceptId).length;
  const subclassTextLength = subclass => subclass.features.reduce((total, feature) => total + feature.text.length, 0);

  const subclassInUse = subclassId => document.getElementById("subclass")?.value === subclassId;

  async function confirmSubclassDelete(subclass, trigger) {
    const restore = DELETE_RESTORE_TEXT;
    // 刪除後子職選單改回這個職業的預設子職（class-features-ui.js 的 syncSubclassOptions()）。
    const classRules = globalScope.getClassRules?.(subclass.class);
    const fallbackName = classRules?.subclasses?.find(item => item.id === classRules.defaultSubclass && item.id !== subclass.id)?.name;
    const message = subclassInUse(subclass.id)
      ? `目前角色正在使用「${subclass.name}」。刪除後，角色的子職會改回${fallbackName ? `「${fallbackName}」` : "未選擇"}，角色卡也無法再選用這個作品。${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創子職「${subclass.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function subclassWriteFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") return result.perClass ? `無法儲存：這個職業的自創子職已達上限（${SUBCLASS_LIMITS.perClass} 個），可能是在其他分頁新增的。`
      : `無法儲存：自創子職已達上限（${ADD_LIMITS.subclasses} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 編輯（subclassId 省略為新增，classId 是新增時預設的職業）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openSubclassEditor(subclassId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok") return false;
    const existing = subclassId ? subclassById(subclassId) : null;
    if (subclassId && !existing) return false;
    if (existing && isUserClassId(existing.class) && !classById(existing.class)) {
      const remove = await globalScope.AppDialog.requestDecision({
        title: existing.name, trigger,
        message: "找不到這個子職所屬的自創職業。從檔案加入房規原職業後，就可以繼續編輯這個子職。",
        actions: [{ label: "關閉", value: false }, { label: "刪除子職", value: true }]
      });
      if (remove !== true || !await confirmSubclassDelete(existing, trigger)) return false;
      const result = await commitSubclass(existing, { remove: true });
      if (result.ok) return "deleted";
      if (result.reason !== "cancel") globalScope.AppDialog?.notify(subclassWriteFailureMessage(result), { tone: "warning" });
      return false;
    }
    const classIds = userSubclassClassIds();
    if (!existing && ((session.state.subclasses || []).length >= ADD_LIMITS.subclasses || !classIds.some(id => subclassCountForClass(id) < SUBCLASS_LIMITS.perClass))) return false;
    const currentClass = document.getElementById("class")?.value || "";
    const defaultClass = existing?.class || (classIds.includes(currentClass) && subclassCountForClass(currentClass) < SUBCLASS_LIMITS.perClass ? currentClass
      : classIds.find(id => subclassCountForClass(id) < SUBCLASS_LIMITS.perClass));
    const draft = existing ? globalScope.UserContent.decodeFormulaWork(existing) : { class: defaultClass, name: "", shortName: "", features: [] };
    const base = existing ? copyState(existing) : null;
    const draftId = existing?.id || createSubclassId();
    let featureSeq = Math.max(draft.featureSeq || 0, ...draft.features.map(feature => feature.n));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let featureRows = [];
    let result = false;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    const fields = {};

    const content = element("div", "user-content-form user-subclass-form");
    const notice = element("div", "user-library-banner");
    notice.id = "user-sc-library-notice";
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "說明文字僅供閱讀，網站不會自動計算。需要角色卡自動套用的效果，請在「自動套用的效果」或「獲得的法術」中設定。"));

    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-sc-name", draft.name, SUBCLASS_LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => SUBCLASS_LIMITS.name + nameAllowance);
    fields.shortName = textInput("user-sc-short-name", draft.shortName, SUBCLASS_LIMITS.shortName);
    const shortCounter = counter(fields.shortName, () => SUBCLASS_LIMITS.shortName);
    const nameRow = element("div", "user-content-name-row");
    nameRow.append(labeled("子職名稱", fields.name, nameCounter.output), labeled("簡稱", fields.shortName, shortCounter.output));
    const shortNote = element("p", "user-content-note", "");
    const syncShortNote = () => {
      const short = fields.shortName.value.trim() || "簡稱";
      shortNote.textContent = `簡稱顯示在能力標題後面：「等級 3：能力名稱（${short}子職）」。`;
    };
    fields.shortName.addEventListener("input", syncShortNote);
    syncShortNote();
    // 子職介紹（4c，規劃 21.19）：選填、純文字、可以換行；不做數值填空、沒有 (i)，不算進 4000 字。
    fields.intro = textInput("user-sc-intro", draft.intro || "", SUBCLASS_LIMITS.intro, { multiline: true });
    const introCounter = counter(fields.intro, () => SUBCLASS_LIMITS.intro);
    const introField = labeled("子職介紹（選填）", fields.intro, introCounter.output);
    introField.appendChild(element("p", "user-content-note", "顯示在職業頁這個子職最前面，總覽只顯示第一行。可以換行，不算進 4000 字；{感知} 這類名稱不會換成數字。"));
    fields.class = selectInput("user-sc-class", classIds.map(id => {
      const full = !existing && subclassCountForClass(id) >= SUBCLASS_LIMITS.perClass;
      return [id, `${classLabel(id)}${full ? `（已滿 ${SUBCLASS_LIMITS.perClass} 個）` : ""}`];
    }), draft.class);
    Array.from(fields.class.options).forEach(option => { option.disabled = !existing && subclassCountForClass(option.value) >= SUBCLASS_LIMITS.perClass; });
    fields.class.disabled = Boolean(existing);
    const classNote = element("p", "user-content-note");
    classNote.id = "user-sc-class-note";
    fields.class.setAttribute("aria-describedby", classNote.id);
    const syncClassNote = () => {
      classNote.textContent = `${existing ? "建立後無法變更職業。" : "儲存後無法變更。"}能力等級只能選${classLabel(fields.class.value)}的子職能力等級：${subclassFeatureLevels(fields.class.value).join("、")}。`;
    };
    content.append(nameRow, shortNote, englishNameField(fields, draft), introField, labeled("所屬職業", fields.class), classNote);

    // ── 施法能力（兼職 B2，成為施法者；規劃稿 MULTICLASS-PLAN 決定 22、B1 定案）：只有本身不會施法的職業。
    // 勾了才展開：法術清單、施法屬性、戲法與準備法術的每級數字（只填有變的等級，灰字沿用），右邊是唯讀的法術位預覽。
    // 職業頁不自動產生施法說明（A2②）：提示框請建立者自己寫，按鈕插一次可以改的範本（Q2）。
    const casting0 = draft.spellcasting || null;
    const castingBox = element("fieldset", "user-content-box user-content-compact user-subclass-casting");
    castingBox.appendChild(element("legend", "", "施法能力（選填）"));
    const castingOn = choice("checkbox", { id: "user-sc-casting-on", checked: Boolean(casting0), text: "這個子職會施法" });
    const castingIntro = element("p", "user-content-note");
    const castingOffNote = element("p", "user-content-note", "取消勾選並儲存後，這個區塊的設定會一併移除。");
    const castingWarning = element("p", "user-subclass-options__warning user-subclass-casting__warning");
    castingWarning.setAttribute("role", "status");
    const castingBody = element("div", "user-subclass-casting__body");
    castingBody.id = "user-sc-casting-body";
    castingOn.input.setAttribute("aria-controls", castingBody.id);
    // A2 的提示框：粗體標題＋一段灰字＋插入範本的按鈕。
    const castingTip = element("div", "user-subclass-casting__tip");
    const castingTipText = element("p", "user-subclass-casting__tip-text");
    const castingTemplateButton = element("button", "user-content-add user-subclass-casting__template");
    castingTemplateButton.type = "button";
    // 停用時說原因（3 級已經有「施法」能力）。
    const castingTemplateNote = element("p", "user-subclass-casting__tip-text user-subclass-casting__template-note");
    castingTemplateNote.id = "user-sc-casting-template-note";
    castingTip.append(element("p", "user-subclass-casting__tip-title", "職業頁不會自動加上施法說明"), castingTipText, castingTemplateButton, castingTemplateNote);
    const castingListSelect = selectInput("user-sc-casting-list", [["", "請選擇"], ...castingClassIds().map(id => [id, classLabel(id)])], casting0?.list || "");
    castingListSelect.setAttribute("aria-label", "法術清單");
    castingListSelect.classList.add("user-subclass-casting__list");
    attachFieldMessage(castingListSelect);
    const castingListLine = compactLine("法術清單", castingListSelect, fieldMessages.get(castingListSelect),
      element("p", "user-content-note", "角色從這個職業的法術清單準備法術。你在資料庫建立的自創法術，只要職業清單勾了這個職業，也會一起列出。"));
    const castingAbilityChoices = SUBCLASS_CASTING_ABILITIES.map(ability => choice("radio", { name: "user-sc-casting-ability", id: `user-sc-casting-ability-${ability}`,
      value: ability, checked: casting0?.ability === ability, text: ABILITY_LABELS[ability] }));
    const castingAbilityTicks = element("div", "user-content-ticks");
    castingAbilityTicks.setAttribute("role", "radiogroup");
    castingAbilityTicks.setAttribute("aria-label", "施法屬性");
    castingAbilityTicks.append(...castingAbilityChoices.map(item => item.row));
    const castingAbilityMessage = element("p", "user-content-field-message");
    castingAbilityMessage.id = "user-sc-casting-ability-message";
    castingAbilityMessage.hidden = true;
    fieldMessages.set(castingAbilityChoices[0].input, castingAbilityMessage);
    castingAbilityChoices[0].input.setAttribute("aria-describedby", castingAbilityMessage.id);
    const castingAbilityLine = compactLine("施法屬性", castingAbilityTicks, castingAbilityMessage,
      element("p", "user-content-note", "這個屬性會寫在準備法術視窗，提醒玩家該選哪一項。角色的豁免難度與命中加值，仍以玩家在法術頁選的施法屬性計算。"));
    const castingNoCantrips = element("p", "user-content-note user-subclass-casting__no-cantrips");
    const castingTableWrap = element("div", "option-library-table-wrap user-subclass-casting__table-wrap");
    const castingTable = element("table", "option-library-table user-subclass-casting__table");
    castingTableWrap.appendChild(castingTable);
    const castingMessages = element("div", "user-subclass-casting__messages");
    castingMessages.setAttribute("aria-live", "polite");
    castingBody.append(castingTip, castingListLine.line, castingAbilityLine.line,
      element("p", "user-subclass-casting__subtitle", "戲法與準備法術"),
      element("p", "user-content-note", "和職業特性表一樣，只要在數量改變的等級填寫，之後的等級會沿用（以灰字顯示）。3 級必須填寫準備法術的數量。右側的法術位由網站自動計算，撰寫能力說明時可以對照。"),
      castingNoCantrips, castingTableWrap, castingMessages,
      element("p", "user-content-note", `戲法可填 0～${SUBCLASS_CASTING_LIMITS.cantrips} 個、準備法術可填 1～${SUBCLASS_CASTING_LIMITS.prepared} 個，每一級都不能少於前面的等級。`));
    castingBox.append(castingOn.row, castingIntro, castingOffNote, castingWarning, castingBody);
    content.appendChild(castingBox);
    const CASTING_SLOT_RINGS = ["一環", "二環", "三環", "四環"];
    let castingRows = [];
    const castingCell = (id, label, value) => {
      const input = document.createElement("input");
      input.type = "text";
      input.id = id;
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.maxLength = 2;
      input.dataset.stateTransient = "true";
      input.dataset.castingCell = "true";
      input.className = "user-subclass-casting__cell";
      input.setAttribute("aria-label", label);
      input.value = value === undefined || value === null ? "" : String(value);
      return input;
    };
    const castingSubclassLevel = () => globalScope.getClassRules?.(fields.class.value)?.subclassLevel || 3;
    // 表格：從子職取得的等級列到 20 級；換職業（新增時）重畫，已填的數字照等級帶過去。
    function renderCastingTable() {
      const typed = new Map(castingRows.map(row => [row.level, { cantrips: row.cantrips.value, prepared: row.prepared.value }]));
      const valueAt = (rows, level) => rows?.find(row => row.level === level)?.value;
      castingRows = [];
      const headCell = (text, { className = "", rowSpan = 0, colSpan = 0, scope = "col" } = {}) => {
        const cell = element("th", className, text);
        if (rowSpan) cell.rowSpan = rowSpan;
        if (colSpan) cell.colSpan = colSpan;
        cell.scope = scope;
        return cell;
      };
      const head = document.createElement("thead");
      const top = document.createElement("tr");
      top.append(headCell("等級", { rowSpan: 2, className: "option-library-table__sticky" }), headCell("戲法", { rowSpan: 2 }), headCell("準備法術", { rowSpan: 2 }),
        headCell("法術位", { colSpan: CASTING_SLOT_RINGS.length, scope: "colgroup" }));
      const rings = document.createElement("tr");
      CASTING_SLOT_RINGS.forEach(text => rings.appendChild(headCell(text)));
      head.append(top, rings);
      const body = document.createElement("tbody");
      for (let level = castingSubclassLevel(); level <= MAX_LEVEL; level += 1) {
        const earlier = typed.get(level);
        const row = { level,
          cantrips: castingCell(`user-sc-casting-cantrips-${level}`, `${level} 級的戲法數量`, earlier ? earlier.cantrips : valueAt(casting0?.cantrips, level)),
          prepared: castingCell(`user-sc-casting-prepared-${level}`, `${level} 級的準備法術數量`, earlier ? earlier.prepared : valueAt(casting0?.prepared, level)) };
        const tr = document.createElement("tr");
        const levelCell = element("th", "option-library-table__sticky", String(level));
        levelCell.scope = "row";
        tr.appendChild(levelCell);
        [row.cantrips, row.prepared].forEach(input => {
          const cell = document.createElement("td");
          cell.appendChild(input);
          tr.appendChild(cell);
        });
        const slots = globalScope.getThirdCasterSpellSlots?.(level) || [];
        CASTING_SLOT_RINGS.forEach((_, ring) => tr.appendChild(element("td", "user-subclass-casting__slot", slots[ring] ? String(slots[ring]) : "—")));
        body.appendChild(tr);
        castingRows.push(row);
      }
      castingTable.replaceChildren(head, body);
      syncCastingCarry();
    }
    const castingListHasCantrips = () => !castingListSelect.value || spellListHasCantrips(castingListSelect.value);
    // 空格的灰字：沿用的值（前面都沒填時戲法「0」、準備法術「—」）；清單沒有戲法時戲法欄停用、不顯示灰字。
    function syncCastingCarry() {
      const cantripsOn = castingListHasCantrips();
      let cantrips = "0";
      let prepared = "—";
      castingRows.forEach(row => {
        const cantripValue = row.cantrips.value.trim();
        const preparedValue = row.prepared.value.trim();
        if (/^\d+$/u.test(cantripValue)) cantrips = String(Number(cantripValue));
        if (/^\d+$/u.test(preparedValue)) prepared = String(Number(preparedValue));
        row.cantrips.disabled = !cantripsOn;
        row.cantrips.placeholder = cantripsOn && !cantripValue ? cantrips : "";
        row.prepared.placeholder = preparedValue ? "" : prepared;
      });
    }
    const castingAbilityValue = () => castingAbilityChoices.find(item => item.input.checked)?.input.value || "";
    // 3 級已有名稱是「施法」的能力時，插入範本的按鈕停用。
    const hasCastingFeature = () => featureRows.some(row => !row.supplement.checked && row.name.value.trim() === "施法" && Number(row.level.value) === castingSubclassLevel());
    function syncCastingTemplate() {
      const disabled = hasCastingFeature();
      castingTemplateButton.disabled = disabled;
      castingTemplateNote.textContent = disabled ? `${castingSubclassLevel()} 級已經有「施法」能力。數字改了的話，請直接編輯那項能力的說明。` : "";
      castingTemplateNote.hidden = !disabled;
      if (disabled) castingTemplateButton.setAttribute("aria-describedby", castingTemplateNote.id);
      else castingTemplateButton.removeAttribute("aria-describedby");
    }
    function syncCasting() {
      const available = Boolean(globalScope.getClassRules?.(fields.class.value)) && !classCastsSpells(fields.class.value);
      castingBox.hidden = !available;
      const on = castingOn.input.checked;
      castingBody.hidden = !on;
      castingOn.input.setAttribute("aria-expanded", String(on));
      const startLevel = castingSubclassLevel();
      castingIntro.textContent = `${classLabel(fields.class.value)}本身不會施法。勾選後，選擇這個子職的角色從 ${startLevel} 級起可以施法，從指定職業的法術清單準備法術；法術位由網站依等級自動計算，數量約為全施法職業的三分之一。`;
      castingOffNote.hidden = on || !casting0;
      // 目前角色正在用這個子職、而且取消勾選時才提醒（M1）。
      const warn = !on && Boolean(casting0) && Boolean(existing) && subclassInUse(existing.id);
      castingWarning.textContent = warn ? "⚠ 目前的角色正在使用這個子職。取消勾選並儲存後，角色將無法施法；已準備的法術會保留，重新勾選並儲存即可恢復。" : "";
      castingWarning.hidden = !warn;
      castingTipText.textContent = `請在 ${startLevel} 級新增一項能力（例如「施法」），向玩家說明法術清單、施法屬性，以及戲法與準備法術的數量。角色卡的計算以這個區塊的設定為準，能力說明僅供閱讀。`;
      castingTemplateButton.textContent = `＋在 ${startLevel} 級新增「施法」能力`;
      syncCastingTemplate();
      const listName = castingListSelect.value ? classLabel(castingListSelect.value) : "";
      castingNoCantrips.textContent = listName && !castingListHasCantrips() ? `${listName}的法術清單沒有戲法，因此戲法欄不會儲存。` : "";
      castingNoCantrips.hidden = !castingNoCantrips.textContent;
      syncCastingCarry();
    }
    // 每級數字（寬鬆讀，範本用）：[{ level, value }]，只收整數。
    const castingTyped = key => castingRows.map(row => ({ level: row.level, raw: row[key].value.trim() }))
      .filter(cell => /^\d+$/u.test(cell.raw)).map(cell => ({ level: cell.level, value: Number(cell.raw) }));
    // 範本（Q2）：照目前填的內容寫一段，插入後由建立者自己改；網站不會再動它。
    function castingTemplateText() {
      const list = castingListSelect.value ? `${classLabel(castingListSelect.value)}的法術清單` : "（法術清單）";
      const ability = ABILITY_LABELS[castingAbilityValue()] || "（施法屬性）";
      const listed = rows => rows.map(row => `${row.level} 級 ${row.value} 個`).join("、");
      const cantrips = castingListHasCantrips() ? castingTyped("cantrips") : [];
      const prepared = castingTyped("prepared");
      return [`你學會施展法術。你從${list}準備法術，你的施法屬性是${ability}。`, "",
        ...(cantrips.length ? [`- **戲法：**${listed(cantrips)}。`] : []),
        ...(prepared.length ? [`- **準備法術：**${listed(prepared)}。`] : []),
        `- **法術位：**數量依你的${classLabel(fields.class.value)}等級計算，顯示在法術頁。完成長休後，你恢復所有用掉的法術位。`].join("\n");
    }
    castingTemplateButton.addEventListener("click", () => {
      if (hasCastingFeature()) return;
      const row = addFeatureRow({ n: ++featureSeq, level: castingSubclassLevel(), name: "施法", text: castingTemplateText() }, true);
      row?.text.dispatchEvent(new Event("input", { bubbles: true }));
      row?.details.scrollIntoView?.({ block: "nearest" });
      syncCasting();
    });
    castingOn.input.addEventListener("change", () => {
      // 取消勾選：這一塊收起、不會儲存，裡面的錯誤一起清掉，底部摘要重算（再勾回來時等按儲存才重新檢查）。
      if (!castingOn.input.checked) {
        castingBox.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
        castingMessages.replaceChildren();
        errorSummary.refresh();
      }
      syncCasting();
    });
    castingListSelect.addEventListener("change", syncCasting);
    castingTable.addEventListener("input", syncCastingCarry);
    // 能力的名稱、等級、補充段落改了或刪掉一項時，範本按鈕重新判斷（刪除在 click 裡處理完才看）。
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      if (event.target?.closest?.(".user-subclass-feature")) syncCastingTemplate();
    }));
    content.addEventListener("click", event => {
      if (event.target?.closest?.(".user-subclass-feature .user-content-item__remove")) setTimeout(syncCastingTemplate);
    });

    // 存檔前讀施法區塊（readDraft 呼叫）：沒勾或職業會施法時 null；錯誤照 flag（表格的錯誤列在表格正下方，M4）。
    function readCasting(flag) {
      if (castingBox.hidden || !castingOn.input.checked) return null;
      const list = castingListSelect.value;
      if (!list) flag("請選擇要使用哪個職業的法術清單。", castingListSelect);
      const ability = castingAbilityValue();
      if (!ability) flag("請選擇施法屬性。", castingAbilityChoices[0].input);
      const cantripsOn = castingListHasCantrips();
      const first = castingRows[0];
      if (first && !first.prepared.value.trim()) flag(`請填寫 ${first.level} 級的準備法術數量（至少 1 個）。`, first.prepared);
      const readColumn = (key, min, max, word) => {
        const result = [];
        castingRows.forEach(row => {
          const input = row[key];
          const raw = input.value.trim();
          if (!raw || input.disabled) return;
          const value = /^\d+$/u.test(raw) ? Number(raw) : NaN;
          if (!Number.isInteger(value) || value < min || value > max) {
            flag(`${row.level} 級的${word}數量請填 ${min}～${max} 的整數。`, input);
            return;
          }
          const previous = result[result.length - 1];
          if (previous && value < previous.value) {
            flag(`${row.level} 級的${word}數量少於前面等級的 ${previous.value} 個，請填 ${previous.value} 以上的數字。`, input);
            return;
          }
          result.push({ level: row.level, value });
        });
        return result;
      };
      const cantrips = cantripsOn ? readColumn("cantrips", 0, SUBCLASS_CASTING_LIMITS.cantrips, "戲法") : [];
      const prepared = readColumn("prepared", 1, SUBCLASS_CASTING_LIMITS.prepared, "準備法術");
      // 原本的設定裡不認得的欄位照留（之後的版本加的）。
      return { ...extrasOf(casting0, ["progression", "list", "ability", "cantrips", "prepared"]), progression: "third", list, ability, cantrips, prepared };
    }

    // ── 等級表（4b，規劃 21.16、21.18）：最多 3 欄；1～20 級只填數值改變的那一級，之後沿用（空格的灰字是沿用的值）。
    // 欄名可以寫進說明與骰式（{鏽紋骰}），數字欄可以當次數資源；種類由填的值判斷，欄名旁寫「（骰子）」「（數字）」。
    const featureTable = createFeatureTableEditor({ prefix: "user-sc", draft, nextIndex,
      onChange: () => featureRows.forEach(row => row.onTableChange?.()) });
    content.append(featureTable.box);
    const editorTable = featureTable.current;
    // 編輯中的子職名稱（(i)、骰式預覽與檢查用）。
    const editorContext = () => subclassNameContext(fields.class.value, editorTable());
    const formulas = globalScope.UserFormulaEditor.create(content, { draft, kind: "subclass", table: editorTable,
      source: () => ({ class: fields.class.value }), getContext: level => subclassNameContext(fields.class.value, editorTable(), level) });
    content.append(formulas.box);

    // 能力清單：每項一個 <details>（新加的展開、其他收合），標題即時顯示「等級 N：名稱」；↑↓ 排序、不拖曳。
    const featureSection = element("section", "user-content-section");
    const sectionHead = element("div", "user-content-section__head");
    const totals = element("span", "user-content-counter user-content-totals");
    sectionHead.append(element("h3", "user-content-section__title", "能力"), totals);
    const featureList = element("div", "user-content-list");
    const addFeature = element("button", "user-content-add", "＋新增能力");
    addFeature.type = "button";
    const featureLimitNote = element("span", "user-content-note", `最多 ${SUBCLASS_LIMITS.features} 項能力`);
    const featureTools = element("div", "user-content-tools");
    featureTools.append(addFeature, featureLimitNote);
    featureSection.append(sectionHead, element("p", "user-content-note", "空一行可以分段；行首加「- 」會變成清單；用兩個星號包住的字（**粗體**）會變粗體；{感知} 這類名稱在跑團時會換成數值，可用的名稱請點說明旁的 i 查看。"),
      featureList, featureTools);
    content.appendChild(featureSection);

    const textUsed = () => featureRows.reduce((total, row) => total + row.text.value.length, 0);
    function syncLimits() {
      const used = textUsed();
      const remaining = SUBCLASS_LIMITS.subclassText - used;
      featureRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(SUBCLASS_LIMITS.featureText, remaining + row.text.value.length));
        row.textCounter.update();
        row.up.disabled = index === 0;
        row.down.disabled = index === featureRows.length - 1;
        row.remove.disabled = featureRows.length <= 1;
        row.syncTitle();
      });
      totals.textContent = `合計 ${used}／${SUBCLASS_LIMITS.subclassText}`;
      totals.classList.toggle("user-content-counter--full", remaining <= 0);
      addFeature.disabled = featureRows.length >= SUBCLASS_LIMITS.features || remaining <= 0;
      featureLimitNote.textContent = remaining <= 0 ? `說明合計已達 ${SUBCLASS_LIMITS.subclassText} 字` : `最多 ${SUBCLASS_LIMITS.features} 項能力`;
      featureLimitNote.hidden = !addFeature.disabled;
    }

    // 「使用時消耗」的選項（全部能力的按鈕一起重列：能力的資源開關、名稱、點數池改了都要換）。值：""（不扣）、self、f:<能力 n>、c:<職業資源 key>。
    function useTargets(row) {
      const targets = [];
      if (row.resourceEditor?.enabled.checked && !row.supplement.checked) {
        const label = row.resourceEditor.label() || row.name.value.trim() || "這項能力";
        const points = row.resourceEditor.isPool();
        targets.push({ value: "self", label, text: `這項能力的${points ? "點數" : "次數"}（${label}）`, points });
      }
      featureRows.forEach(other => {
        if (other === row || other.supplement.checked || !other.resourceEditor?.enabled.checked) return;
        const otherName = other.resourceEditor.label() || other.name.value.trim() || `等級 ${other.level.value} 的能力`;
        const points = other.resourceEditor.isPool();
        targets.push({ value: `f:${other.n}`, label: otherName, text: `「${otherName}」的${points ? "點數" : "次數"}`, points, level: Number(other.level.value) });
      });
      classSubclassResources(fields.class.value).forEach(target => targets.push({ value: `c:${target.key}`, label: target.label, text: `職業資源：${target.label}`, points: target.points, level: target.level }));
      return targets;
    }
    function syncUseOptions() {
      featureRows.forEach(row => {
        row.stateEditor?.syncUse();
        row.resourceEditor?.syncRestore();
        (row.actionRows || []).forEach(action => action.syncUse());
      });
    }
    const subclassStateChoices = () => [
      ["這個作品的狀態", featureRows.flatMap(row => {
        if (row.supplement.checked || !row.stateEditor?.enabled.checked) return [];
        const label = cleanToggleStateLabel(row.stateEditor.label.value) || "未命名狀態";
        return [[subclassFeatureId({ id: draftId }, row), label + "中"]];
      })],
      ["內建狀態", builtinStateChoices(fields.class.value, true)]
    ];
    function syncToggleOptions() {
      const count = featureRows.filter(row => !row.supplement.checked && row.stateEditor?.enabled.checked).length;
      featureRows.forEach(row => {
        row.stateEditor?.setLimit(count >= CUSTOM_WORK_STATE_MAX);
        row.hintEditor.syncStates();
        row.stateGrantEditor.sync();
        row.actionRows.forEach(action => action.statePicker.sync());
      });
    }

    const actionTotal = () => featureRows.reduce((total, row) => total + (row.supplement.checked ? 0 : (row.actionRows || []).length), 0);
    function syncActionLimits() {
      const full = actionTotal() >= SUBCLASS_LIMITS.actionsPerSubclass;
      featureRows.forEach(row => row.actionsEditor?.syncLimits(full));
    }

    // ── 能力的選項清單：單選組或從清單選 N 項（固定數量或等級表數字欄）。
    // 能力說明與整個子職的選項說明分開計算。
    const optionTextUsed = () => featureRows.reduce((total, row) => total + (row.supplement.checked ? 0 : row.optionEditor?.textLength() || 0), 0);
    const syncOptionCounts = () => featureRows.forEach(row => row.optionEditor?.syncCounts());
    const getModeSources = () => featureRows.filter(row => !row.supplement.checked && !row.condition.selected()).map(row => ({
      n: row.n, level: Number(row.level.value), name: row.name.value.trim(), items: row.optionEditor.modeItems()
    }));
    function syncModes() {
      const referenced = new Set(featureRows.flatMap(row => row.supplement.checked ? [] : [
        row.condition.selected(), ...row.spellEditor.modeReferences(), ...row.actionsEditor.modeReferences(), ...row.hintEditor.modeReferences()
      ]));
      featureRows.forEach(row => {
        row.condition.sync();
        if (row.supplement.checked) row.condition.box.hidden = true;
        row.optionEditor.syncSheet(referenced.has(row.n));
        row.spellEditor.syncModes();
        row.actionsEditor.syncModes();
        row.hintEditor.syncModes();
      });
    }

    const levelOptions = () => subclassFeatureLevels(fields.class.value).map(level => [String(level), String(level)]);
    function addFeatureRow(feature = null, open = false) {
      const index = nextIndex();
      const value = feature || { n: ++featureSeq, level: subclassFeatureLevels(fields.class.value)[0], name: "", text: "" };
      const details = element("details", "user-subclass-feature");
      details.open = open;
      const summary = element("summary");
      const title = element("span", "user-subclass-feature__title");
      const tools = element("span", "user-subclass-feature__tools");
      const iconButton = (text, label) => {
        const button = element("button", "user-content-icon-button", text);
        button.type = "button";
        button.setAttribute("aria-label", label);
        return button;
      };
      const up = iconButton("↑", "上移這項能力");
      const down = iconButton("↓", "下移這項能力");
      const remove = element("button", "user-content-item__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這項能力");
      tools.append(up, down, remove);
      summary.append(title, tools);
      const body = element("div", "user-subclass-feature__body");
      const level = selectInput(`user-sc-feature-level-${index}`, levelOptions(), String(value.level));
      const name = textInput(`user-sc-feature-name-${index}`, value.name || "", LIMITS.name);
      const nameCounterOut = counter(name, () => LIMITS.name);
      const levelRow = element("div", "user-subclass-level-row");
      levelRow.append(labeled("等級", level), labeled("能力名稱", name, nameCounterOut.output));
      const supplement = choice("checkbox", { id: `user-sc-feature-supplement-${index}`, checked: Boolean(feature) && !value.name,
        text: "補充說明（接在同等級的能力後方，不含名稱、跑團提醒或自動效果）" });
      const text = textInput(`user-sc-feature-text-${index}`, value.text || "", SUBCLASS_LIMITS.featureText, { multiline: true });
      const textField = labeled("能力說明", text, null);
      const row = { n: value.n, details, title, up, down, remove, level, name, supplement: supplement.input, text, textCounter: null,
        extras: extrasOf(value, SUBCLASS_FEATURE_KEYS) };
      row.transformation = globalScope.Transformation.editor(value.transformation);
      row.textCounter = counter(text, () => text.maxLength);
      textField.querySelector(".user-content-field__head").appendChild(row.textCounter.output);
      const grantKeysOf = () => row.grantEditor?.keys() || [];
      attachNameTips(textField, text, { kind: "text", grantKeys: grantKeysOf, context: editorContext });
      row.grantEditor = createGrantEditor({ prefix: `user-sc-f${index}`, nextIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
        grantLineText: "在職業頁顯示效果摘要",
        baseNote: "達到這項能力的等級才生效。", pickNote: "角色在職業頁這項能力下方選。",
        allowGrant: key => !GRANT_ITEMS[key].druidSubclassOnly || fields.class.value === "druid", subclassGrants: true });
      row.stateGrantEditor = createStateGrantEditor({ prefix: "user-sc-f" + index, nextIndex, value: value.stateGrants, stateChoices: subclassStateChoices });
      row.condition = createModeConditionEditor({ id: "user-sc-condition-" + index, value: value.modeCondition,
        getModeSources: () => getModeSources().filter(entry => entry.n !== row.n), getLevel: () => Number(level.value), onModeChange: syncModes });
      const modeOptions = { createModeConditionEditor, getModeSources, getFeatureMode: row.condition.selected, parentCondition: row.condition, onModeChange: syncModes };
      row.hintEditor = createHintEditor({ prefix: "user-sc-feature-hint", nextIndex, value, tipsGrantKeys: grantKeysOf, tipsContext: editorContext,
        stateChoices: subclassStateChoices, modeOptions, getLevel: () => Number(level.value) });
      // 子職法術（5b）：預設「角色卡的施法屬性（職業）」「始終準備」。
      row.spellEditor = createSpellGrantEditor({ prefix: `user-sc-f${index}`, kind: "subclass", value, nextIndex, minLevel: () => Number(level.value) || 1,
        getLocalResources: () => useTargets(row), modeOptions,
        spellLineText: "在職業頁顯示「子職法術」那一行",
        noteText: "「始終準備」不占準備名額，用這個職業的法術位施放。角色到了每一列的取得等級才出現；設成「玩家選」的法術和施法屬性，由角色在職業頁這項能力下方挑選。" });
      row.optionEditor = createFeatureOptionEditor({ prefix: "user-sc", index, nextIndex, value, level,
        editorTable, editorContext, optionTextUsed, syncOptionCounts, onModeChange: syncModes });
      row.resourceEditor = createFeatureResourceEditor({ resource: value.resource, fieldId: (field, suffix = index) => "user-sc-resource-" + field + "-" + suffix,
        nextIndex, getLevel: () => Number(level.value), getClassLevel: () => characterClassLevel(fields.class.value), editorTable, getTargets: () => useTargets(row), onUseChange: syncUseOptions });
      row.stateEditor = createFeatureStateEditor({ prefix: "user-sc-state-" + index, definition: value.state, ownerLabel: "子職",
        getTargets: () => useTargets(row), getLevel: () => Number(row.level.value), onStateChange: syncToggleOptions });
      row.actionsEditor = createFeatureActionsEditor({ row, value, fieldId: (field, suffix) => "user-sc-action-" + field + "-" + suffix,
        nextIndex, getTargets: () => useTargets(row), stateChoices: subclassStateChoices, editorContext, onActionsChange: syncActionLimits, modeOptions });
      row.onTableChange = () => {
        row.optionEditor.onTableChange();
        row.resourceEditor.onTableChange();
        row.actionRows.forEach(action => action.updateDicePreview());
      };
      row.syncTitle = () => {
        const supplementOn = row.supplement.checked;
        const nameText = name.value.trim();
        title.replaceChildren(document.createTextNode(`等級 ${level.value}：`));
        if (supplementOn) title.appendChild(element("small", "", "（補充段落）"));
        else if (nameText) title.appendChild(document.createTextNode(nameText));
        else title.appendChild(element("small", "", "（還沒取名）"));
      };
      const syncSupplement = () => {
        const on = row.supplement.checked;
        name.disabled = on;
        row.hintEditor.setDisabled(on);
        row.grantEditor.box.hidden = on;
        row.stateGrantEditor.box.hidden = on;
        row.stateEditor.box.hidden = on;
        row.spellEditor.box.hidden = on;
        // 補充段落沒有選項清單、次數資源與跑團按鈕。
        row.optionEditor.setDisabled(on);
        syncOptionCounts();
        row.resourceEditor.box.hidden = on;
        row.actionsEditor.box.hidden = on;
        row.syncTitle();
        syncUseOptions();
        syncToggleOptions();
        syncActionLimits();
        syncModes();
      };
      row.supplement.addEventListener("change", syncSupplement);
      [level, name].forEach(control => control.addEventListener("input", row.syncTitle));
      level.addEventListener("change", row.syncTitle);
      level.addEventListener("change", syncModes);
      name.addEventListener("input", syncModes);
      level.addEventListener("change", () => row.resourceEditor.onLevelChange());
      name.addEventListener("input", syncUseOptions);
      text.addEventListener("input", syncLimits);
      up.addEventListener("click", event => {
        event.preventDefault();
        const position = featureRows.indexOf(row);
        if (position <= 0) return;
        featureRows.splice(position, 1);
        featureRows.splice(position - 1, 0, row);
        featureList.insertBefore(details, featureRows[position].details);
        syncLimits();
        syncModes();
        up.focus();
      });
      down.addEventListener("click", event => {
        event.preventDefault();
        const position = featureRows.indexOf(row);
        if (position < 0 || position >= featureRows.length - 1) return;
        featureRows.splice(position, 1);
        featureRows.splice(position + 1, 0, row);
        featureList.insertBefore(details, featureRows[position].details.nextSibling);
        syncLimits();
        syncModes();
        down.focus();
      });
      remove.addEventListener("click", event => {
        event.preventDefault();
        featureRows = featureRows.filter(item => item !== row);
        details.remove();
        syncLimits();
        syncOptionCounts();
        syncUseOptions();
        syncToggleOptions();
        syncActionLimits();
        syncModes();
        (featureRows[0]?.details.querySelector("summary") || addFeature).focus();
      });
      body.append(levelRow, supplement.row, row.condition.box, textField, row.optionEditor.box, row.hintEditor.box, row.grantEditor.box, row.spellEditor.box,
        row.resourceEditor.box, row.stateEditor.box, row.stateGrantEditor.box, row.actionsEditor.box, row.transformation.box);
      details.append(summary, body);
      featureList.appendChild(details);
      featureRows.push(row);
      row.resourceEditor.sync();
      syncSupplement();
      syncLimits();
      if (open) name.focus();
      return row;
    }
    addFeature.addEventListener("click", () => addFeatureRow(null, true));
    // 新增時換職業：各能力的等級選單換成新職業的子職能力等級（原本的等級不在裡面時改成第一個）。
    let previousClass = fields.class.value;
    fields.class.addEventListener("change", () => {
      if (fields.class.value !== previousClass && !formulas.canChangeParent()) fields.class.value = previousClass;
      previousClass = fields.class.value;
      renderCastingTable();
      syncCasting();
      featureRows.forEach(row => row.grantEditor?.syncAllowed?.());
      featureRows.forEach(row => {
        const previous = row.level.value;
        const options = levelOptions();
        row.level.replaceChildren(...options.map(([optionValue, text]) => new Option(text, optionValue)));
        row.level.value = options.some(([optionValue]) => optionValue === previous) ? previous : options[0]?.[0] || "";
      });
      syncClassNote();
      syncLimits();
      featureRows.forEach(row => row.onTableChange?.());
      syncUseOptions();
      syncToggleOptions();
      syncModes();
    });
    syncClassNote();

    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個子職");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmSubclassDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const workState = createWorkStateEditor(existing?.workState);
    content.insertBefore(workState.box, deleteButton || null);
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.id = "user-sc-error";
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    if (draft.features.length) draft.features.forEach(feature => addFeatureRow(feature, false));
    else addFeatureRow(null, false);
    if (!existing) featureRows[0].details.open = true;
    renderCastingTable();
    syncCasting();

    const snapshot = () => JSON.stringify([featureRows.map(row => [row.n, row.optionEditor.snapshot()]),
      Array.from(content.querySelectorAll(":is(input, select, textarea):not([data-formula-trial])"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照自訂專長的編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
    const describedBy = new WeakMap();
    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
      if (describedBy.has(input)) {
        const original = describedBy.get(input);
        if (original) input.setAttribute("aria-describedby", original);
        else input.removeAttribute("aria-describedby");
        describedBy.delete(input);
      }
    }
    function clearErrors() {
      castingMessages.replaceChildren();
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      content.querySelectorAll(".user-subclass-feature[data-invalid]").forEach(item => item.removeAttribute("data-invalid"));
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    const errorSummary = createFieldErrorSummary(content, summaryLine);
    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const details = input.closest(".user-subclass-feature");
        if (details) {
          details.open = true;
          details.dataset.invalid = "true";
        }
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        // 施法區塊的每級數字：格子只標紅框，訊息（開頭帶等級）列在表格正下方（M4）。
        if (input.dataset.castingCell) {
          const line = element("p", "user-content-field-message", message);
          line.dataset.kind = "error";
          castingMessages.appendChild(line);
          return;
        }
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else errorSummary.show(fieldErrors);
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      if (!formulas.validate()) return false;
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const requireText = (input, value, blankMessage) => {
        if (value) return true;
        flag(blankMessage, input, !input.value.length);
        return false;
      };
      const classId = fields.class.value;
      const name = stripControls(fields.name.value).trim();
      if (requireText(fields.name, name, "名稱不能只有空白。")) {
        const rules = globalScope.getClassRules?.(classId);
        if (!cleanItemName(name)) flag(`名稱請填 1～${SUBCLASS_LIMITS.name} 字。`, fields.name);
        else if ((rules?.subclasses || []).some(item => item.id !== existing?.id && item.name === name)) {
          const user = (rules?.subclasses || []).some(item => item.id !== existing?.id && item.name === name && item.source === "user");
          flag(user ? "資料庫裡這個職業已有同名的自創子職，請換一個名稱。" : "這個職業已有同名的內建子職，請換一個名稱。", fields.name);
        }
      }
      const shortName = stripControls(fields.shortName.value).trim();
      if (requireText(fields.shortName, shortName, "簡稱不能只有空白。") && !cleanShortName(shortName)) flag(`簡稱請填 1～${SUBCLASS_LIMITS.shortName} 字。`, fields.shortName);
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      if (intro.length > SUBCLASS_LIMITS.intro) flag(`介紹最多 ${SUBCLASS_LIMITS.intro} 字。`, fields.intro);
      if (!existing && subclassCountForClass(classId) >= SUBCLASS_LIMITS.perClass) flag(`這個職業的自創子職已達上限（${SUBCLASS_LIMITS.perClass} 個），請改選其他職業，或先刪除這個職業的其他自創子職。`, fields.class);
      const table = featureTable.read(flag);
      const nameContext = subclassNameContext(classId, table);
      const used = textUsed();
      const full = used >= SUBCLASS_LIMITS.subclassText;
      const features = featureRows.map(row => {
        const supplementOn = row.supplement.checked;
        const featureName = supplementOn ? "" : stripControls(row.name.value).trim();
        if (!supplementOn) requireText(row.name, featureName, "名稱不能只有空白。");
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!text && full) flag(`說明合計已達 ${SUBCLASS_LIMITS.subclassText} 字，請縮短其他能力的說明，或刪掉這一項。`, row.text);
        else requireText(row.text, text, "說明不能只有空白。");
        const feature = { n: row.n, level: Number(row.level.value), name: featureName, text, ...row.extras };
        if (!supplementOn) {
          Object.assign(feature, row.condition.read(flag));
          Object.assign(feature, row.hintEditor.read(flag, stripControls));
          const grants = row.grantEditor.read(flag, base?.features.find(item => item.n === row.n)?.grants);
          if (Object.keys(grants).length) feature.grants = grants;
          const stateGrants = row.stateGrantEditor.read(flag);
          if (stateGrants.length) feature.stateGrants = stateGrants;
          const definition = row.stateEditor.read(flag);
          if (definition) feature.state = definition;
          if (!row.grantEditor.showGrantLine.checked) feature.hideGrantLine = true;
          Object.assign(feature, row.spellEditor.read(flag));
          const resource = row.resourceEditor.read(flag);
          if (resource) feature.resource = resource;
          const transformation = row.transformation.read(flag, resource, row.name);
          if (transformation) feature.transformation = transformation;
          const actions = row.actionsEditor.read(flag, nameContext);
          if (actions.length) feature.actions = actions;
          if (row.actionsEditor.nextSeq() > 0) feature.actionSeq = row.actionsEditor.nextSeq();
          const optionSet = row.optionEditor.read(flag, table);
          if (optionSet) feature.optionSet = optionSet;
        }
        // 改為補充段落後再改回能力，也不能重用角色曾經選過的序號。
        if (!feature.optionSet && row.optionEditor.issuedSequence()) feature.optionSetSeq = row.optionEditor.issuedSequence();
        return feature;
      });
      const optionUsed = optionTextUsed();
      if (optionUsed > SUBCLASS_LIMITS.optionTextTotal) {
        const firstText = featureRows.map(row => row.details.querySelector(".user-subclass-option-item textarea")).find(Boolean);
        if (firstText) flag(`選項的說明合計最多 ${SUBCLASS_LIMITS.optionTextTotal} 字（目前 ${optionUsed} 字），請縮短。`, firstText);
      }
      if (actionTotal() > SUBCLASS_LIMITS.actionsPerSubclass) flag(`一個子職最多 ${SUBCLASS_LIMITS.actionsPerSubclass} 個跑團快捷按鈕。`, featureRows.find(row => row.actionRows.length)?.actionRows[0].label);
      if (used > SUBCLASS_LIMITS.subclassText && featureRows[0]) flag(`說明合計已達 ${SUBCLASS_LIMITS.subclassText} 字（目前 ${used} 字），請縮短說明。`, featureRows[0].text);
      const spellcasting = readCasting(flag);
      if (errors.length) return showErrors(errors);
      const subclass = normalizeSubclass(formulas.save({ ...extrasOf(existing, SUBCLASS_KEYS), id: draftId, class: classId, name, nameEn: fields.nameEn.value, shortName,
        ...(intro ? { intro } : {}), featureSeq, features, ...(table.length ? { table } : {}), ...featureTable.sequence(),
        ...(spellcasting ? { spellcasting } : {}) }));
      return subclass || fail("子職資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (subclasses = session.state.subclasses || []) => {
      if (!base) return null;
      const stored = subclasses.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = session.libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[session.libraryStatus].title}`), element("span", "", unreadableEditorMessage(session.libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個子職剛在其他分頁刪除了" : "這個子職剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存子職」時會再詢問你要放棄這裡的修改，還是${deleted ? "重新儲存" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個子職已在其他分頁刪除，要怎麼處理？" : "這個子職已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄這次修改：關掉這個視窗，不留下這個子職。\n重新儲存：用這裡的內容重新儲存。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄這次修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋其他分頁的修改：保留這裡的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄這次修改", value: "discard" }, deleted ? { label: "重新儲存", intent: "primary", value: "keep" } : { label: "覆蓋其他分頁的修改", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    session.activeEditor = editorHandle;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? `編輯自創子職（${classLabel(existing.class)}）` : "新增自創子職",
        variant: "user-subclass-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存子職",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(subclassWriteFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const subclass = readDraft();
          if (!subclass || !workState.apply(subclass)) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.subclasses);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshSubclassSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitSubclass(subclass, { expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(subclassWriteFailureMessage(written));
          if (!existing) globalScope.AppDialog.notify(`已儲存「${subclass.name}」。角色達到所屬職業的子職等級後，就能選用。`, { tone: "success" });
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時清掉目前角色的選擇（改回預設子職）；這項能力選的值留在存檔裡（作品加回來就恢復）。
      const select = document.getElementById("subclass");
      const removed = await commitSubclass(existing, { remove: true });
      if (removed.ok) {
        if (select?.value === existing.id) {
          delete select.dataset.missingSubclass;
          select.value = globalScope.getClassRules?.(existing.class)?.defaultSubclass || "";
          globalScope.applySubclassChange?.();
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創子職「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(subclassWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  return Object.freeze({ userSubclassClassIds, subclassCountForClass, subclassInUse, openSubclassEditor });
};
