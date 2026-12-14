"use strict";

// 房規資料庫總覽、搜尋、作品編輯入口及匯入結果。
const createUserContentOverview = ({
  globalScope,
  session,
  store: {
    INSTALL_GUIDE_SEEN_KEY, stableJson, STATUS_TEXT, statusMessage, readStoredLibrary, dismissStatusToast,
    writeLibrary
  },
  kinds: {
    KINDS, ADD_LIMITS, ABILITY_LABELS, SPELL_LEVEL_LABELS, SUBCLASS_LIMITS, isUserClassId, CLASS_OPTION_ADD_LIMITS,
    CLASS_OPTION_KINDS, OPTION_LIBRARY_LIMITS, libraryKinds, kindLabel, itemId, itemName, isUserCreatureId,
    EDITABLE_KINDS, KIND_LIMITS, KIND_ADD_LABELS, KIND_EMPTY_TEXT, KIND_LIMIT_NOUNS, KIND_NEW_CHOICES,
    OVERVIEW_KINDS, KIND_COUNT_UNITS, CLASS_OPTION_ADD_BUTTONS
  },
  common: { classLabel, cleanToggleStateLabel, extrasOf },
  grants: { STATE_GRANT_KEYS },
  templates: { characterClassLevel },
  itemValidation: { itemBaseKind },
  writes: { refreshSheet },
  getOptions,
  getEffects,
  getFeatEditor,
  getCatalogs,
  getFields,
  getGrantEditor,
  getOptionEditor,
  getClassOptionEditor,
  getCreatureEditor,
  getOriginsEditor,
  getCharacterClasses,
  getSubclassEditor,
  getItemEditor
}) => {
  let overviewOpen = false;

  /** 官方選項（唯讀）：魔能祈喚或超魔法的內建小節，每列一個可展開的名稱（右邊灰字是先決條件或消耗）。 */
  function openOfficialOptionsViewer(kind, trigger = null) {
    const definition = CLASS_OPTION_KINDS[kind];
    if (!definition) return Promise.resolve(false);
    const parts = getOptions().builtinClassOptionParts(kind);
    let content;
    let rulePopups;
    const closed = globalScope.AppDialog.showContent({
      title: `${definition.label}（官方）`, variant: "user-official-options", trigger, allowNested: true, initialFocus: "content",
      renderContent(body) {
        content = body;
        const lead = getEffects().element("p", "user-content-note", `共 ${parts.length} 個。官方選項僅供查看，無法修改。如需調整，請新增一個自創選項。`);
        const list = getEffects().element("div", "option-library-official");
        parts.forEach(part => {
          const item = getEffects().element("details", "option-library-official__item");
          const summary = getEffects().element("summary");
          summary.appendChild(getEffects().element("strong", "", part.name));
          const meta = kind === "metamagic" ? (part.cost ? `消耗 ${part.cost} 點術法點` : "") : part.prerequisite || "不需要先決條件";
          if (meta) summary.appendChild(getEffects().element("span", "option-library-official__meta", meta));
          const text = getEffects().element("div", "option-library-official__text");
          // 沿用職業內容建置產生的小節 HTML，只有官方選項走這個入口。
          text.innerHTML = part.html || "";
          text.querySelectorAll("span.beast-tip, span.skill-tip").forEach(tip => {
            const control = getEffects().element("button", `${tip.className} feature-rule-tip`, tip.textContent);
            control.type = "button";
            Object.assign(control.dataset, tip.dataset);
            control.setAttribute("aria-controls", tip.dataset.beast ? "beastPopup" : "skillPopup");
            tip.replaceWith(control);
          });
          item.append(summary, text);
          list.appendChild(item);
        });
        body.append(lead, list);
      },
      onEscape(event) {
        if (!rulePopups?.dismiss()) return true;
        event.stopPropagation();
        return false;
      },
      onClose() { rulePopups?.restore(); },
      confirmLabel: "關閉"
    });
    rulePopups = globalScope.mountRulePopups(content.closest(".app-dialog__surface"));
    return closed;
  }

  // 總覽「選項庫」組：官方庫兩個小框（自創選項的列、＋新增、查看官方選項），接著玩家建的庫。
  function renderLibraryOverviewGroup(inner, { unreadable, close }) {
    Object.entries(CLASS_OPTION_KINDS).forEach(([kind, definition]) => {
      const box = getEffects().element("div", "option-library-official-box");
      box.dataset.officialLibrary = kind;
      const head = getEffects().element("div", "option-library-official-box__head");
      const view = getEffects().element("button", "option-library-link", "查看官方選項 ›");
      view.type = "button";
      view.addEventListener("click", () => close({ viewOfficial: kind }));
      const items = getOptions().classOptionsOfKind(kind);
      const limit = CLASS_OPTION_ADD_LIMITS[kind];
      head.append(getEffects().element("strong", "option-library-official-box__name", definition.label), getEffects().element("span", "option-library-badge", `官方・${classLabel(definition.classId)}`), view);
      box.append(head, getEffects().element("p", "option-library-official-box__meta", `官方 ${getOptions().builtinClassOptionParts(kind).length} 個・自創 ${items.length} 個（上限 ${limit}）`));
      if (items.length) {
        const list = getEffects().element("ul", "user-library-items");
        items.forEach(item => list.appendChild(overviewItem("classOptions", item, { unreadable, close })));
        box.appendChild(list);
      } else {
        box.appendChild(getEffects().element("p", "user-library-empty", unreadable ? "這部分的資料無法讀取，暫時不列出。" : `目前沒有自創的${definition.label}。`));
      }
      const add = getEffects().element("button", "option-library-add", `＋新增${definition.label}`);
      add.type = "button";
      add.appendChild(getEffects().element("small", "", ` ${items.length}／${limit}`));
      add.disabled = unreadable || items.length >= limit;
      add.addEventListener("click", () => close({ newClassOption: kind }));
      box.appendChild(add);
      if (!unreadable && items.length >= limit) {
        box.appendChild(getEffects().element("p", "user-content-note", items.length > limit
          ? `自創${definition.label}已超過上限（${limit} 個）。現有的作品可以照常使用，但需刪除到少於 ${limit} 個才能新增。`
          : `自創${definition.label}已達上限（${limit} 個）。如需新增，請先刪除不需要的作品。`));
      }
      inner.appendChild(box);
    });
    const libraries = session.state.optionLibraries || [];
    const own = getEffects().element("div", "option-library-own");
    own.append(getEffects().element("strong", "option-library-own__title", "自創選項庫"), getEffects().element("span", "user-content-note", "自行建立的選項清單，可以指定掛在哪裡、能選幾個。"));
    inner.appendChild(own);
    if (libraries.length) {
      const list = getEffects().element("ul", "user-library-items");
      libraries.forEach(library => list.appendChild(overviewItem("optionLibraries", library, { unreadable, close })));
      inner.appendChild(list);
    } else {
      inner.appendChild(getEffects().element("p", "user-library-empty", unreadable ? "這部分的資料無法讀取，暫時不列出。" : "目前沒有自創的選項庫。"));
    }
    const limit = ADD_LIMITS.optionLibraries;
    const add = getEffects().element("button", "option-library-add", "＋新增選項庫");
    add.type = "button";
    add.appendChild(getEffects().element("small", "", ` ${libraries.length}／${limit}`));
    add.disabled = unreadable || libraries.length >= limit;
    add.addEventListener("click", () => close("newOptionLibrary"));
    inner.appendChild(add);
    if (!unreadable && libraries.length >= limit) {
      inner.appendChild(getEffects().element("p", "user-content-note", libraries.length > limit
        ? `自創選項庫已超過上限（${limit} 組）。現有的作品可以照常使用，但需刪除到少於 ${limit} 組才能新增。`
        : `自創選項庫已達上限（${limit} 組）。如需新增，請先刪除不需要的作品。`));
    }
  }

  // ── 「自創房規資料庫」總覽（選單「角色資料」區）：所有自訂內容的唯一入口 ──

  // 到上限的說明；超過新上限（以前的版本存的）時說明現有的照常使用（21.36）。
  const kindLimitNote = (kind, count) => {
    const unit = KIND_COUNT_UNITS[kind] || "個";
    const limit = KIND_LIMITS[kind];
    if (count > limit) return `${KIND_LIMIT_NOUNS[kind]}已超過上限（${limit} ${unit}）。現有的作品可以照常使用，但需刪除到少於 ${limit} ${unit}才能新增。`;
    if (count === limit) return `${KIND_LIMIT_NOUNS[kind]}已達上限（${limit} ${unit}）。如需新增，請先刪除不需要的作品。`;
    return `最多 ${limit} ${unit}。`;
  };

  const overviewKinds = library => [...OVERVIEW_KINDS, ...libraryKinds(library).filter(kind => !EDITABLE_KINDS.includes(kind))];

  // 底部按鈕列的「從 JSON 檔加入」（AppDialog 的 actions 第 0 個）。
  const MERGE_ACTION_INDEX = 0;
  // index.html 的隱藏檔案欄位（選了檔案後由 index.html 讀檔、預檢，再呼叫 showMergeOutcome）。
  const MERGE_FILE_INPUT_ID = "user-library-merge-file";
  const featInUse = featId => getFeatEditor().selectionLocations(featId).length > 0 || getCatalogs().featUsedBySelectedBackground(featId);

  function pickMergeFile() {
    if (session.libraryStatus !== "ok" || session.writesLocked || typeof document === "undefined") return;
    const input = document.getElementById(MERGE_FILE_INPUT_ID);
    if (!input) return;
    // 同一個檔案再選一次也要觸發 change。
    input.value = "";
    input.click();
  }

  // 一筆作品：專長是「名稱｜類別｜這個角色：使用中｜編輯」；自創法術是「名稱／環階・職業清單｜這個角色：…｜編輯」；其他種類只有名稱。
  async function editWorkState(kind, id, trigger) {
    const find = library => library[kind]?.find(work => itemId(kind, work) === id);
    const work = find(session.state);
    if (!work || !KINDS.includes(kind)) return;
    const original = work.workState;
    const body = getEffects().element("div", "user-content-list");
    const label = getFields().textInput("user-work-state-name", original?.label || "", 6, { truncate: false });
    const keep = getFields().choice("checkbox", { id: "user-work-state-keep", checked: original?.keepOnLongRest === true, text: "長休後保留狀態" });
    let sequence = 0;
    const editor = getGrantEditor().createGrantEditor({ prefix: "user-work-state", nextIndex: () => ++sequence, grants0: original?.grants || {},
      fixedOnly: true, strictFixedChoices: true, stateGrants: true, legend: "啟用後套用的效果", allowGrant: key => STATE_GRANT_KEYS.has(key) });
    const error = getEffects().element("p", "user-content-field-message");
    error.setAttribute("role", "alert");
    const remove = original && getFields().choice("checkbox", { id: "user-work-state-remove", text: "移除這件作品的房規狀態" });
    const guide = getEffects().element("p", "user-content-note", "儲存後，到跑團模式的「總覽」選「＋ 啟用房規狀態」。角色即使沒有這件作品，也能手動啟用。");
    body.append(guide, getFields().labeled("狀態名稱（1～6 字）", label), keep.row, editor.box, ...(remove ? [remove.row] : []), error);
    await globalScope.AppDialog.showContent({ title: `〈${itemName(kind, work)}〉的房規狀態`, content: body, trigger,
      confirmLabel: "儲存", cancelLabel: "取消", initialFocus: "content", dismissOnBackdrop: false,
      onEscape: () => !getFields().closeNameTips(),
      async resolveConfirm() {
        error.textContent = "";
        const name = cleanToggleStateLabel(label.value);
        const removing = Boolean(remove?.input.checked);
        if (!removing && !name) {
          error.textContent = "請填寫 1～6 字的狀態名稱。";
          label.focus();
          return false;
        }
        let firstField;
        const grants = removing ? null : editor.read((message, field) => {
          if (!error.textContent) { error.textContent = message; firstField = field; }
        }, original?.grants);
        if (error.textContent) { firstField?.focus(); return false; }
        const result = await writeLibrary(current => {
          const latest = find(current);
          if (!latest || stableJson(latest.workState || null) !== stableJson(original || null)) return { fail: { reason: "stale" } };
          const updated = { ...latest };
          if (removing) delete updated.workState;
          else updated.workState = { ...extrasOf(original, ["label", "keepOnLongRest", "grants"]), label: name, ...(keep.input.checked ? { keepOnLongRest: true } : {}),
            ...(Object.keys(grants).length ? { grants } : {}) };
          return { next: { ...current, [kind]: current[kind].map(entry => entry === latest ? updated : entry) } };
        });
        if (!result.ok) {
          error.textContent = result.reason === "stale" ? "作品的房規狀態已變更，請關閉後重新開啟。" : "無法儲存房規狀態，請重新確認設定。";
          return false;
        }
        refreshSheet();
        return true;
      }
    });
    getFields().closeNameTips();
  }

  function overviewItem(kind, item, options) {
    const row = overviewItemDetails(kind, item, options);
    const edit = row.querySelector(".user-library-item__edit");
    if (!edit) return row;
    const actions = getEffects().element("span", "user-library-item__actions");
    const stateButton = getEffects().element("button", "user-library-item__state", item.workState ? "編輯房規狀態" : "新增房規狀態");
    stateButton.type = "button";
    stateButton.disabled = options.unreadable;
    stateButton.setAttribute("aria-label", `${itemName(kind, item)}：${stateButton.textContent}`);
    stateButton.addEventListener("click", () => options.close({ workState: { kind, id: itemId(kind, item) } }));
    edit.replaceWith(actions);
    actions.append(edit, stateButton);
    return row;
  }

  function overviewItemDetails(kind, item, { unreadable, close }) {
    const editable = EDITABLE_KINDS.includes(kind);
    const row = getEffects().element("li", editable ? `user-library-item${kind === "spells" ? " user-library-item--spell" : ""}` : "user-library-item user-library-item--raw");
    const title = getEffects().element("div", "user-library-item__title");
    const name = getEffects().element("span", "user-library-item__name", itemName(kind, item));
    if (editable) getEffects().appendEnglishName(name, item.nameEn);
    title.appendChild(name);
    row.appendChild(title);
    if (!editable) return row;
    if (kind === "classes") {
      row.dataset.userClassId = item.id;
      title.appendChild(getEffects().element("span", "user-library-item__type", `D${item.hitDie}・${item.features.length} 項能力`));
      row.appendChild(getEffects().element("span", "user-library-item__usage", characterClassLevel(item.id) ? "這個角色：使用中" : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editClass: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "spells") {
      row.dataset.spellId = item.spellId;
      title.appendChild(getEffects().element("span", "user-library-item__type", `${SPELL_LEVEL_LABELS[item.level] || `${item.level} 環`}・${getCatalogs().spellClassText(item.classes)}`));
      // 只是狀態文字（tabletop-custom-spells.js 依目前角色算），不是勾選；沒用到時不寫。
      const usage = globalScope.TabletopCustomSpells?.getUsageLabels?.(item.spellId) || [];
      const legacyOnly = usage.length === 1 && usage[0] === "額外法術（舊資料）";
      row.appendChild(getEffects().element("span", `user-library-item__usage${legacyOnly ? " user-library-item__usage--legacy" : ""}`,
        usage.length ? `這個角色：${usage.join("、")}` : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.nameZh}`);
      edit.addEventListener("click", () => close({ editSpell: item.spellId }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "optionLibraries") {
      // 選項庫：「名稱｜掛在：契術師・12 個選項｜這個角色：使用中｜編輯」；掛的位置找不到時第二欄紅字。
      row.classList.add("option-library-row");
      row.dataset.optionLibraryId = item.id;
      const info = getOptions().libraryAttachInfo(item);
      const type = getEffects().element("span", "user-library-item__type option-library-row__where");
      const count = `${item.options.length} 個選項${item.options.length >= OPTION_LIBRARY_LIMITS.options ? `（上限 ${OPTION_LIBRARY_LIMITS.options}）` : ""}`;
      if (info.status === "missing") {
        type.append(getEffects().element("span", "option-library-row__warn", "掛的位置找不到"), getEffects().element("span", "option-library-row__sub", getOptions().libraryMissingTargetText(item)));
      } else if (info.status === "unsupported") {
        type.append(document.createTextNode("掛在："), getEffects().element("span", "option-library-row__sub", "目前版本不支援的位置"));
      } else {
        type.textContent = `掛在：${info.label}・${count}`;
      }
      title.appendChild(type);
      row.appendChild(getEffects().element("span", "user-library-item__usage", getOptions().libraryAppliesTo(item) && getOptionEditor().libraryPickCount(item) ? "這個角色：使用中" : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editOptionLibrary: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "classOptions") {
      row.dataset.classOptionId = item.id;
      title.appendChild(getEffects().element("span", "user-library-item__type", "自創選項"));
      row.appendChild(getEffects().element("span", "user-library-item__usage", getClassOptionEditor().classOptionInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editClassOption: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "creatures") {
      // 自訂生物（5c）：「名稱／CR 1/2・中型野獸｜這個角色：異獸夥伴｜編輯」；和怪物資料同名（網站之後改了譯名）時第二行提醒。
      row.classList.add("user-library-item--spell");
      row.dataset.creatureId = item.id;
      title.appendChild(getEffects().element("span", "user-library-item__type", getCatalogs().creatureMetaText(item)));
      row.appendChild(getEffects().element("span", "user-library-item__usage", getCreatureEditor().creatureUsageText(item.id) ? `這個角色：${getCreatureEditor().creatureUsageText(item.id)}` : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editCreature: item.id }));
      row.appendChild(edit);
      const shadow = globalScope.BestiaryCatalog?.findByName?.(item.name);
      if (shadow && shadow !== item.id && !isUserCreatureId(shadow)) {
        const warn = getEffects().element("span", "user-library-item__intro user-creature-shadowed", `和怪物資料同名，說明裡的 {${item.name}} 會指到怪物資料，請改名。`);
        row.appendChild(warn);
      }
      return row;
    }
    if (kind === "items") {
      // 自訂物品（6a）：「名稱／奇物・非常見・需同調｜目前角色：物品欄 1 件・裝備於主手｜編輯」。
      row.classList.add("user-library-item--spell");
      row.dataset.itemId = item.id;
      title.appendChild(getEffects().element("span", "user-library-item__type", getCatalogs().itemMetaText(item)));
      const usage = getCatalogs().itemUsageText(item.id);
      row.appendChild(getEffects().element("span", "user-library-item__usage", usage ? `目前角色：${usage}` : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editItem: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "backgrounds") {
      // 自訂背景（第 8 步）：「名稱｜敏・感・魅｜這個角色：使用中｜編輯」，第二行是介紹的第一行。
      row.dataset.backgroundId = item.id;
      title.appendChild(getEffects().element("span", "user-library-item__type", item.abilities.map(id => Array.from(ABILITY_LABELS[id] || "")[0] || "").join("・")));
      row.appendChild(getEffects().element("span", "user-library-item__usage", getCatalogs().backgroundInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editBackground: item.id }));
      row.appendChild(edit);
      const introLine = typeof item.intro === "string" ? item.intro.split("\n").map(line => line.trim()).find(Boolean) : "";
      if (introLine) {
        const intro = getEffects().element("span", "user-library-item__intro", introLine);
        intro.title = introLine;
        row.appendChild(intro);
      }
      return row;
    }
    if (kind === "races") {
      // 自訂種族（5a）：「名稱｜速度 30｜這個角色：使用中｜編輯」，第二行是介紹的第一行。
      row.dataset.raceId = item.id;
      title.appendChild(getEffects().element("span", "user-library-item__type", `速度 ${item.speed}`));
      row.appendChild(getEffects().element("span", "user-library-item__usage", getOriginsEditor().raceInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editRace: item.id }));
      row.appendChild(edit);
      const introLine = typeof item.intro === "string" ? item.intro.split("\n").map(line => line.trim()).find(Boolean) : "";
      if (introLine) {
        const intro = getEffects().element("span", "user-library-item__intro", introLine);
        intro.title = introLine;
        row.appendChild(intro);
      }
      return row;
    }
    if (kind === "subclasses") {
      row.dataset.subclassId = item.id;
      // 三行：名稱、職業（會施法的接「・會施法（法師的法術清單）」，B2、B12）、「這個角色：使用中」；「編輯」在右邊垂直置中。
      row.classList.add("user-library-item--subclass");
      const casting = item.spellcasting?.list ? `・會施法（${classLabel(item.spellcasting.list)}的法術清單）` : "";
      const parent = isUserClassId(item.class) && !getCharacterClasses().classById(item.class) ? "找不到的自創職業" : classLabel(item.class);
      title.appendChild(getEffects().element("span", "user-library-item__type", `${parent}${casting}`));
      row.appendChild(getEffects().element("span", "user-library-item__usage", getSubclassEditor().subclassInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = getEffects().element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editSubclass: item.id }));
      row.appendChild(edit);
      // 子職介紹（4c）：只露第一行，太長用省略號（CSS）。
      const introLine = typeof item.intro === "string" ? item.intro.split("\n").map(line => line.trim()).find(Boolean) : "";
      if (introLine) {
        const intro = getEffects().element("span", "user-library-item__intro", introLine);
        intro.title = introLine;
        row.appendChild(intro);
      }
      return row;
    }
    row.dataset.featId = item.id;
    title.appendChild(getEffects().element("span", "user-library-item__type", getFeatEditor().featTypeShort(item.type)));
    // 只是狀態文字，不是勾選；沒用到時不寫。
    row.appendChild(getEffects().element("span", "user-library-item__usage", featInUse(item.id) ? "這個角色：使用中" : ""));
    const edit = getEffects().element("button", "user-library-item__edit", "編輯");
    edit.type = "button";
    edit.disabled = unreadable;
    edit.setAttribute("aria-label", `編輯${item.name}`);
    edit.addEventListener("click", () => close({ edit: item.id }));
    row.appendChild(edit);
    return row;
  }

  // 總覽回傳編輯／新增的選項、LEAVE_OVERVIEW（玩家關閉）或 false（被其他視窗取代）。
  // 其他分頁改了內容庫、或從 JSON 檔加入之後重畫；內容庫讀不懂時最上面一個黃框，「編輯」「＋新增」「從 JSON 檔加入」停用。
  // reopened：從編輯視窗回來時重新打開。這時連點「儲存」的第二下（click 的 detail ≥ 2）可能落在總覽的按鈕上
  // （總覽變高後「關閉」剛好在「儲存」的位置），打開後 OVERVIEW_SETTLE_MS 內這種點擊不理會；單獨的一下照常。
  const OVERVIEW_SETTLE_MS = 600;
  const LEAVE_OVERVIEW = Symbol("leave overview");
  async function showOverview(trigger, view, reopened) {
    const openedAt = typeof performance === "undefined" ? 0 : performance.now();
    const swallowRepeatClick = event => {
      if (!reopened || event.detail < 2 || performance.now() - openedAt >= OVERVIEW_SETTLE_MS) return;
      if (!event.target?.closest?.('.app-dialog[data-variant="user-library-overview"] button, .app-dialog[data-variant="user-library-overview"] summary')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    if (reopened && typeof document !== "undefined") {
      document.addEventListener("click", swallowRepeatClick, true);
      globalScope.setTimeout(() => document.removeEventListener("click", swallowRepeatClick, true), OVERVIEW_SETTLE_MS);
    }
    let playerRequestedClose = false;
    const choice = await globalScope.AppDialog.showContent({
      title: "自創房規資料庫（這台裝置）", variant: "user-library-overview", trigger, initialFocus: "content",
      // 「從 JSON 檔加入」的結果疊在總覽上面；連點「儲存專長」時多出來的那一下不因點背景而關閉總覽。
      allowNested: true, dismissOnBackdrop: false,
      // 只有叉與 Esc 走 confirmClose。AppDialog 直接取代視窗時也回傳 false，但不會呼叫這裡。
      confirmClose: () => { playerRequestedClose = true; return true; },
      onClose: () => { session.activeOverview = null; },
      actions: [
        { label: "從 JSON 檔加入", disabled: session.libraryStatus !== "ok", resolve: () => { pickMergeFile(); return false; } },
        { label: "關閉", value: LEAVE_OVERVIEW }
      ],
      renderContent(body, dialog) {
        const banner = getEffects().element("div", "user-library-banner");
        banner.setAttribute("role", "status");
        const backupReminder = getEffects().element("p", "user-library-kind__note", "你的房規存在目前使用的瀏覽器裡。清除瀏覽資料前，記得先備份。");
        const capacity = getEffects().element("p", "user-content-note");
        const mib = bytes => (bytes / (1024 * 1024)).toLocaleString("zh-TW", { maximumFractionDigits: 2 });
        const notes = getEffects().element("dl", "user-library-notes");
        for (const [title, text] of [
          ["備份全部房規", session.workspaceOptions ? "到選角頁面按「匯出 JSON」，再選「自創房規資料庫」。"
            : "到選單「角色資料」按「匯出 JSON」，備份角色和全部房規。"],
          ["換裝置或改用離線版", "在新裝置或離線版打開「自創房規資料庫」，按「從 JSON 檔加入」，選擇備份檔。朋友傳來的房規檔也可以從這裡加入。"],
          ["分享角色卡", "角色連結只附上這個角色用到的房規。"]
        ]) {
          notes.append(getEffects().element("dt", "", title), getEffects().element("dd", "", text));
        }
        const storageInfo = getEffects().element("details", "user-library-storage");
        const storageBody = getEffects().element("div", "user-library-kind__body");
        storageBody.append(backupReminder, notes, capacity);
        storageInfo.append(getEffects().element("summary", "", "備份與分享房規"), storageBody);

        const filters = getEffects().element("div", "user-library-filters");
        const category = getFields().selectInput("user-library-category", [], "");
        let displayedLibrary;
        const search = getEffects().element("input");
        search.type = "text";
        search.setAttribute("role", "searchbox");
        search.enterKeyHint = "search";
        search.id = "user-library-search";
        search.dataset.stateTransient = "true";
        search.placeholder = "搜尋中英文名稱";
        search.value = view.query;
        filters.append(getFields().labeled("作品類型", category), getFields().labeled("搜尋作品", search));
        const groups = getEffects().element("div", "user-library-kinds");
        const savedNotice = getEffects().element("div", "user-library-banner user-library-banner--info");
        savedNotice.setAttribute("role", "status");
        function renderSavedNotice() {
          savedNotice.replaceChildren();
          const saved = view.saved;
          const work = saved && session.state[saved.kind].find(record => record.id === saved.id);
          savedNotice.hidden = !work || session.libraryStatus !== "ok";
          if (savedNotice.hidden) return;
          savedNotice.appendChild(getEffects().element("strong", "", `已儲存「${work.name}」`));
          const hasCharacter = Boolean(globalScope.WorkspaceCharacters?.getActive());
          const isItem = saved.kind === "items";
          const isFeat = saved.kind === "feats";
          if (!hasCharacter) {
            const instructions = isItem ? "到「裝備 → 自訂物品 → 從資料庫選」加入物品。"
              : isFeat ? "到數值頁的專長欄選用。" : "到數值頁的職業選單選用。";
            savedNotice.appendChild(getEffects().element("span", "", "開啟角色卡後，" + instructions));
            return;
          }
          const toInventory = isItem && !getCatalogs().itemUsage(work.id).count;
          const nextLabel = { items: toInventory ? "加入目前角色的物品欄…" : "前往角色裝備", feats: "前往角色專長", classes: "前往角色職業" };
          const next = getEffects().element("button", "user-content-add", nextLabel[saved.kind]);
          next.type = "button";
          next.addEventListener("click", () => dialog.close({ destination: isItem ? "equipment" : "basic", workId: work.id, kind: saved.kind, toInventory }));
          savedNotice.appendChild(next);
        }

        category.addEventListener("change", () => { view.kind = category.value; render(); });
        search.addEventListener("input", () => { view.query = search.value; render(); });
        function render() {
          const unreadable = session.libraryStatus !== "ok";
          const focusedRow = document.activeElement?.closest?.("[data-feat-id], [data-subclass-id], [data-race-id], [data-background-id], [data-spell-id], [data-item-id], [data-class-option-id], [data-creature-id], [data-option-library-id]");
          const focusedSelector = focusedRow?.dataset.featId ? `[data-feat-id="${CSS.escape(focusedRow.dataset.featId)}"]`
            : focusedRow?.dataset.subclassId ? `[data-subclass-id="${CSS.escape(focusedRow.dataset.subclassId)}"]`
            : focusedRow?.dataset.raceId ? `[data-race-id="${CSS.escape(focusedRow.dataset.raceId)}"]`
            : focusedRow?.dataset.backgroundId ? `[data-background-id="${CSS.escape(focusedRow.dataset.backgroundId)}"]`
              : focusedRow?.dataset.spellId ? `[data-spell-id="${CSS.escape(focusedRow.dataset.spellId)}"]`
                : focusedRow?.dataset.itemId ? `[data-item-id="${CSS.escape(focusedRow.dataset.itemId)}"]`
                : focusedRow?.dataset.classOptionId ? `[data-class-option-id="${CSS.escape(focusedRow.dataset.classOptionId)}"]`
                  : focusedRow?.dataset.creatureId ? `[data-creature-id="${CSS.escape(focusedRow.dataset.creatureId)}"]`
                    : focusedRow?.dataset.optionLibraryId ? `[data-option-library-id="${CSS.escape(focusedRow.dataset.optionLibraryId)}"]`
                      : focusedRow?.dataset.userClassId ? `[data-user-class-id="${CSS.escape(focusedRow.dataset.userClassId)}"]` : "";
          groups.querySelectorAll(":scope > .user-library-kind:not([data-search-results])").forEach(group => {
            if (group.open) view.collapsed.delete(group.dataset.kind);
            else view.collapsed.add(group.dataset.kind);
          });
          banner.hidden = !unreadable;
          backupReminder.hidden = unreadable;
          capacity.hidden = unreadable || !session.workspaceOptions;
          if (displayedLibrary !== session.state) {
            const kinds = overviewKinds(session.state);
            category.replaceChildren(new Option("全部類型", ""), ...kinds.map(kind =>
              new Option(kind === "items" ? "物品（武器、護甲、奇物）" : kind === "classOptions" ? "選項庫" : kindLabel(kind), kind)));
            if (!kinds.includes(view.kind)) view.kind = "";
            category.value = view.kind;
            if (session.workspaceOptions) {
              const data = globalScope.Twd20Data;
              capacity.textContent = `已用空間　${mib(data.bytes(session.state))}／${mib(data.LIMITS.libraryBytes)} MiB`;
            }
            displayedLibrary = session.state;
          }
          banner.replaceChildren();
          if (unreadable) {
            // 黃框已經說明：開頁時跳的提示還在的話收掉，不蓋住視窗底部的按鈕。
            dismissStatusToast();
            banner.append(getEffects().element("strong", "", `⚠ ${STATUS_TEXT[session.libraryStatus].title}`),
              getEffects().element("span", "", session.libraryStatus === "newer"
                ? "這個頁面無法讀取較新版本網站存的資料，請重新整理頁面。重新整理之前，無法新增、修改、刪除作品，也無法從 JSON 檔加入。"
                : session.workspaceOptions ? "請重新整理頁面後再試。" : "請重新整理頁面。若重新整理後仍出現這則訊息，可以在「清除紀錄」時勾選「同時刪除自創房規資料庫」。重新整理之前，無法新增、修改、刪除作品，也無法從 JSON 檔加入。"));
          }
          renderSavedNotice();
          groups.replaceChildren();
          const query = view.query.trim().toLocaleLowerCase();
          overviewKinds(session.state).forEach(kind => {
            if (view.kind && view.kind !== kind) return;
            const items = session.state[kind] || [];
            const editable = EDITABLE_KINDS.includes(kind);
            if (!editable && !items.length) return;
            const group = getEffects().element("details", "user-library-kind");
            group.dataset.kind = kind;
            group.open = query ? true : !view.collapsed.has(kind);
            const summary = getEffects().element("summary");
            const libraryGroup = kind === "classOptions";
            summary.append(getEffects().element("span", "user-library-kind__label", libraryGroup ? "選項庫" : kindLabel(kind)),
              getEffects().element("span", "user-library-kind__count", libraryGroup ? `自創庫 ${(session.state.optionLibraries || []).length} 組（上限 ${ADD_LIMITS.optionLibraries}）`
                : editable ? `${items.length} ${KIND_COUNT_UNITS[kind] || "個"}（上限 ${KIND_LIMITS[kind]}）` : `${items.length} 個`));
            const inner = getEffects().element("div", "user-library-kind__body");
            if (query) {
              const kinds = libraryGroup ? ["classOptions", "optionLibraries"] : [kind];
              const list = getEffects().element("ul", "user-library-items");
              for (const source of kinds) {
                for (const item of session.state[source] || []) {
                  if (itemName(source, item).toLocaleLowerCase().includes(query) || (editable && item.nameEn?.toLocaleLowerCase().includes(query))) {
                    list.appendChild(overviewItem(source, item, { unreadable, close: result => dialog.close(result) }));
                  }
                }
              }
              if (!list.childElementCount) return;
              summary.lastChild.textContent = `找到 ${list.childElementCount} 筆`;
              group.dataset.searchResults = "true";
              inner.appendChild(list);
              group.append(summary, inner);
              groups.appendChild(group);
              return;
            }
            if (libraryGroup) {
              renderLibraryOverviewGroup(inner, { unreadable, close: result => dialog.close(result) });
              group.append(summary, inner);
              groups.appendChild(group);
              return;
            }
            if (!editable) inner.appendChild(getEffects().element("p", "user-library-kind__note", `這一版的網站還不能使用或編輯${kindLabel(kind)}，會原樣保留；換上新版網站就能用。`));
            if (!items.length) {
              // 讀不懂時記憶體裡可能是空的（剛開頁），但裝置上其實有作品：不說「還沒有」。
              inner.appendChild(getEffects().element("p", "user-library-empty", unreadable ? "這部分的資料無法讀取，暫時不列出。" : KIND_EMPTY_TEXT[kind] || `還沒有自創${kindLabel(kind)}。`));
            } else {
              const list = getEffects().element("ul", "user-library-items");
              // dialog.close 在第一次畫的時候還是 AppDialog 的暫時函式：按下時才去拿。
              items.forEach(item => list.appendChild(overviewItem(kind, item, { unreadable, close: result => dialog.close(result) })));
              inner.appendChild(list);
            }
            if (editable && kind === "classOptions") {
              const tools = getEffects().element("div", "user-library-kind__tools");
              const full = items.length >= KIND_LIMITS[kind];
              CLASS_OPTION_ADD_BUTTONS.forEach(([optionKind, text]) => {
                const add = getEffects().element("button", "user-content-add", text);
                add.type = "button";
                add.disabled = unreadable || full;
                add.addEventListener("click", () => dialog.close({ newClassOption: optionKind }));
                tools.appendChild(add);
              });
              if (!unreadable && full) tools.appendChild(getEffects().element("span", "user-content-note", kindLimitNote(kind, items.length)));
              inner.appendChild(tools);
            } else if (editable) {
              const tools = getEffects().element("div", "user-library-kind__tools");
              const add = getEffects().element("button", "user-content-add", KIND_ADD_LABELS[kind]);
              add.type = "button";
              // 子職達到同一職業上限時，該職業不能再新增。
              const classesFull = kind === "subclasses" && !getSubclassEditor().userSubclassClassIds().some(id => getSubclassEditor().subclassCountForClass(id) < SUBCLASS_LIMITS.perClass);
              add.disabled = unreadable || items.length >= KIND_LIMITS[kind] || classesFull;
              add.addEventListener("click", () => dialog.close(KIND_NEW_CHOICES[kind]));
              tools.appendChild(add);
              if (!unreadable && add.disabled) tools.appendChild(getEffects().element("span", "user-content-note", classesFull && items.length < KIND_LIMITS[kind]
                ? `每個職業的自創子職都已達上限（各 ${SUBCLASS_LIMITS.perClass} 個）。如需新增，請先刪除不需要的作品。` : kindLimitNote(kind, items.length)));
              if (kind === "creatures") tools.appendChild(getEffects().element("span", "user-content-note", `說明裡寫 {${items[0]?.name || "狼"}} 會變成可點開資料卡的名稱。`));
              if (kind === "items") tools.appendChild(getEffects().element("span", "user-content-note", "在物品欄點「自訂物品」，選「從資料庫選」加入角色。"));
              inner.appendChild(tools);
            }
            group.append(summary, inner);
            groups.appendChild(group);
          });
          if (query && !groups.childElementCount) groups.appendChild(getEffects().element("p", "user-content-note", "找不到符合的作品。請更換名稱或作品類型。"));
          const focusTarget = focusedSelector ? groups.querySelector(`${focusedSelector} .user-library-item__edit:not(:disabled)`) : null;
          focusTarget?.focus();
          // 第一次畫時按鈕列還沒建好，由 actions 的 disabled 決定。
          dialog.setActionDisabled?.(MERGE_ACTION_INDEX, unreadable);
        }
        render();
        session.activeOverview = { refresh: render };
        body.append(banner, savedNotice, filters, groups, storageInfo);
      }
    });
    return choice === false && playerRequestedClose ? LEAVE_OVERVIEW : choice;
  }

  async function maybeShowLibraryInstallGuide(trigger) {
    if (globalScope.SHARE_MODE === true || globalScope.location?.protocol === "file:" || session.writesLocked || session.libraryStatus !== "ok") return;
    const guide = globalScope.LibraryInstallGuide;
    if (!guide?.getPlatform()) return;
    const storage = globalScope.dndStorage;
    const show = () => {
      if (session.installGuideShownInPage || storage?.getItem(INSTALL_GUIDE_SEEN_KEY) === "true" || document.querySelector(".app-dialog")) return;
      const platform = guide.getPlatform();
      // 鎖到手時再確認，避免蓋掉玩家剛打開的視窗，或在其他分頁把資料庫換成讀不懂的版本後顯示。
      if (!platform || readStoredLibrary().status !== "ok" || !guide.open(platform, { trigger })) return;
      session.installGuideShownInPage = true;
      try {
        if (storage?.setItem(INSTALL_GUIDE_SEEN_KEY, "true") === true) session.installGuideShownInPage = false;
      } catch (_error) { /* 無法寫入時用頁面記憶。 */ }
    };
    // 同源分頁共用一次。只鎖檢查、顯示與記錄，不等玩家關閉提醒。
    const locks = globalScope.navigator?.locks;
    if (typeof locks?.request === "function") {
      try { await locks.request(INSTALL_GUIDE_SEEN_KEY, show); return; }
      catch (_error) { /* 不能取得鎖時仍讀共享的記錄。 */ }
    }
    show();
  }

  /** 選單「角色資料」區的「自創房規資料庫」：總覽 → 編輯 → 回到總覽，直到玩家關閉總覽。分享模式沒有這個入口。 */
  async function openLibraryOverview(trigger = document.getElementById("utility-menu-toggle")) {
    if (overviewOpen || globalScope.SHARE_MODE === true) return;
    overviewOpen = true;
    const view = { kind: "", query: "", collapsed: new Set(), saved: null };
    try {
      for (let reopened = false; ; reopened = true) {
        const choice = await showOverview(trigger, view, reopened);
        view.saved = null;
        if (choice?.destination) {
          globalScope.showTab(choice.destination, document.querySelector(`.tab-button[aria-controls="tab-${choice.destination}"]`));
          if (choice.toInventory) {
            const result = await globalScope.InventoryUI.openCustomDialog(document.getElementById("inventory-add"), choice.workId);
            if (result !== "added") break;
          }
          let target = choice.kind === "feats" ? "feat-management-section" : "class";
          if (choice.destination === "equipment") {
            const item = getCatalogs().itemById(choice.workId);
            const kind = item?.kind === "base" ? itemBaseKind(item.base) : item?.kind;
            if (kind === "weapon" || item?.use === "held") target = "mainHand";
            else if (kind === "shield" || item?.armor?.category === "shield") target = "offHand";
            else if (kind === "armor") target = "armor";
            else target = "inventory-add";
          }
          const field = document.getElementById(target);
          if (field && choice.kind === "feats") field.tabIndex = -1;
          field?.focus();
          break;
        }
        if (choice === "new" || choice?.edit) {
          await getFeatEditor().openFeatEditor(choice.edit || null, trigger, id => { view.saved = { kind: "feats", id }; });
        }
        else if (choice?.workState) await editWorkState(choice.workState.kind, choice.workState.id, trigger);
        else if (choice === "newClass" || choice?.editClass) await globalScope.UserClassEditor?.open({
          classId: choice.editClass || "", trigger, onSaved: id => { view.saved = { kind: "classes", id }; }
        });
        else if (choice === "newSubclass") await getSubclassEditor().openSubclassEditor(null, trigger);
        else if (choice?.editSubclass) await getSubclassEditor().openSubclassEditor(choice.editSubclass, trigger);
        else if (choice === "newRace") await getOriginsEditor().openRaceEditor(null, trigger);
        else if (choice?.editRace) await getOriginsEditor().openRaceEditor(choice.editRace, trigger);
        else if (choice === "newBackground") await getOriginsEditor().openBackgroundEditor(null, trigger);
        else if (choice?.editBackground) await getOriginsEditor().openBackgroundEditor(choice.editBackground, trigger);
        else if (choice === "newSpell") await globalScope.TabletopCustomSpells?.openEditor(null, trigger);
        else if (choice?.editSpell) await globalScope.TabletopCustomSpells?.openEditor(choice.editSpell, trigger);
        else if (choice?.newClassOption) await getClassOptionEditor().openClassOptionEditor(null, choice.newClassOption, trigger);
        else if (choice?.editClassOption) await getClassOptionEditor().openClassOptionEditor(choice.editClassOption, "invocation", trigger);
        else if (choice === "newOptionLibrary") await getOptionEditor().openOptionLibraryEditor(null, trigger);
        else if (choice?.editOptionLibrary) await getOptionEditor().openOptionLibraryEditor(choice.editOptionLibrary, trigger);
        else if (choice?.viewOfficial) await openOfficialOptionsViewer(choice.viewOfficial, trigger);
        else if (choice === "newCreature") await getCreatureEditor().openCreatureEditor(null, trigger);
        else if (choice === "newItem" || choice?.editItem) {
          const result = await getItemEditor().openItemEditor(choice.editItem || null, trigger);
          if (result?.saved) view.saved = { kind: "items", id: result.saved };
        }
        else if (choice?.editCreature) await getCreatureEditor().openCreatureEditor(choice.editCreature, trigger);
        else {
          if (choice === LEAVE_OVERVIEW) await maybeShowLibraryInstallGuide(trigger);
          break;
        }
      }
    } finally {
      overviewOpen = false;
    }
  }

  // 「從 JSON 檔加入」失敗的說明（都沒有加入任何東西）。
  function mergeFailureMessage(outcome) {
    const nothing = "這次沒有加入任何東西。";
    switch (outcome?.reason) {
      case "noLibrary":
        return { title: "這個檔案沒有作品",
          message: `這個檔案裡沒有可以加入的作品（舊版網站匯出的檔案，或資料庫無法讀取時匯出的檔案都會這樣）。${nothing}\n\n「從 JSON 檔加入」只加入作品、不換角色；要換成檔案裡的角色，請用選單「角色資料」的「匯入JSON」。` };
      case "newerFile":
        return { title: "無法從這個檔案加入", message: `這個檔案是較新版本的網站存的，這個頁面無法讀取；請重新整理頁面，或改用最新的網站／離線檔。${nothing}` };
      case "limit": {
        // 官方庫的自創選項照種類說（「自訂魔能祈喚」）；選項庫是「自訂選項庫」。
        // 句子寫「自創${label}」：種類名稱本身已經是「自創選項」時不重複。
        const label = (outcome.optionKind ? CLASS_OPTION_KINDS[outcome.optionKind]?.label || kindLabel(outcome.kind) : kindLabel(outcome.kind)).replace(/^自創/u, "");
        const total = outcome.limit + outcome.over;
        return { title: `無法加入：自創${label}會超過上限`,
          message: `這台裝置已經有 ${outcome.current} 個自創${label}，檔案裡有 ${total - outcome.current} 個新的；全部加入會有 ${total} 個，超過上限 ${outcome.limit} 個。\n\n請先刪除 ${outcome.over} 個不需要的自創${label}，再加入一次。${nothing}` };
      }
      case "storage":
        return { title: "無法加入", message: `瀏覽器的儲存空間可能已滿。${nothing}請先刪除不需要的資料後再試。` };
      case "bytes":
        return { title: "自創房規資料庫容量不足", message: `${getFields().writeFailureMessage(outcome)}${nothing}` };
      case "unsupported":
        return { title: "無法加入", message: `這個檔案裡有這一版網站還無法處理的${kindLabel(outcome.kind)}。${nothing}請改用最新版的網站再加入。` };
      case "newer":
      case "invalid":
        if (session.libraryStatus !== "ok") return { title: "無法加入", message: `${statusMessage(session.libraryStatus)}${nothing}` };
        break;
      default:
        break;
    }
    if (outcome?.reason === "invalidFile") {
      return { title: "無法從這個檔案加入", message: `這不是角色卡匯出的 JSON 檔，或檔案已損壞、超過 2 MiB、裡面的作品格式不正確。${nothing}` };
    }
    return { title: "無法加入", message: `原本的資料庫沒有改變，請重試。${nothing}` };
  }

  // 加入的結果：加入了哪些（另存成新名稱的標出來）、略過幾個一模一樣的；角色沒有改變。
  function showMergeResult(report) {
    const renamed = new Map(report.renamed.filter(entry => entry.from !== entry.to).map(entry => [entry.id, entry]));
    const added = report.added.length;
    return globalScope.AppDialog.showContent({
      title: added ? `已加入 ${added} 個作品` : "沒有新的作品",
      variant: "user-library-merge",
      renderContent(body) {
        if (added) {
          const section = getEffects().element("section", "user-library-result");
          section.appendChild(getEffects().element("h3", "user-library-result__title", "加入了這些作品："));
          const list = getEffects().element("ul", "user-library-list");
          report.added.forEach(entry => {
            const item = getEffects().element("li");
            const rename = renamed.get(entry.id);
            if (rename) {
              // 「夜行者 → 另存成 夜行者(2)」：一般的行內文字（複製或朗讀時中間有空格）。
              item.append(document.createTextNode(`${rename.from} `), getEffects().element("span", "user-library-renamed__arrow", "→ 另存成"),
                document.createTextNode(" "), getEffects().element("strong", "", rename.to));
            } else {
              item.appendChild(document.createTextNode(entry.name));
            }
            item.appendChild(getEffects().element("small", "", `（${entry.kind === "classOptions" ? CLASS_OPTION_KINDS[getOptions().classOptionById(entry.id)?.kind]?.label || kindLabel(entry.kind) : kindLabel(entry.kind)}）`));
            list.appendChild(item);
          });
          section.appendChild(list);
          if (renamed.size) section.appendChild(getEffects().element("p", "user-library-group__note", "「另存成」：這台裝置已經有同名、內容不一樣的作品，兩個都留著，檔案裡的那個名稱後面加上編號。"));
          const renamedCreatures = report.renamed.filter(entry => entry.kind === "creatures" && entry.from !== entry.to);
          if (renamedCreatures.length) {
            const creatureNote = getEffects().element("p", "user-library-group__note", `生物改了名稱：檔案裡的作品說明寫的 ${renamedCreatures.map(entry => `{${entry.from}}`).join("、")} 會指到這台裝置原本的那一隻（或怪物資料），要指到加入的這隻，請把說明改成新名稱。`);
            creatureNote.dataset.creatureLinks = "off";
            section.appendChild(creatureNote);
          }
          body.appendChild(section);
        }
        if (report.skipped || !added) {
          body.appendChild(getEffects().element("p", "user-library-result__skipped", added ? `另外 ${report.skipped} 個和這台裝置上的一模一樣，略過。`
            : report.skipped ? `檔案裡的 ${report.skipped} 個作品和這台裝置上的一模一樣，沒有加入任何東西。` : "這個檔案的資料庫是空的，沒有可以加入的作品。"));
        }
        if (added) {
          const addedClasses = report.added.some(entry => entry.kind === "classes");
          const addedOther = report.added.some(entry => entry.kind !== "classes");
          const nextSteps = ["目前的角色沒有改變。"];
          if (addedClasses) nextSteps.push("要使用加入的職業，請在數值頁的職業選單選擇。");
          if (addedOther) nextSteps.push("如需使用加入的作品，請在角色卡上選擇專長、準備法術等原本的位置選取。");
          body.appendChild(getEffects().element("p", "user-library-group__note", nextSteps.join("")));
        }
      },
      confirmLabel: "知道了"
    });
  }

  /**
   * 「從 JSON 檔加入」的結果（index.html 讀檔、照匯入預檢之後呼叫）：outcome 是 mergeLibrary() 的回傳，
   * 或 { reason: "invalidFile" | "newerFile" | "noLibrary" }。成功時重列選單、總覽重畫；角色資料與 autosave 不動。
   */
  function showMergeOutcome(outcome) {
    if (outcome?.ok) {
      refreshSheet();
      session.activeOverview?.refresh();
      return showMergeResult(outcome);
    }
    const { title, message } = mergeFailureMessage(outcome);
    return globalScope.AppDialog.showMessage({ title, message, confirmLabel: "知道了" });
  }

  return Object.freeze({ openOfficialOptionsViewer, openLibraryOverview, showMergeOutcome });
};
