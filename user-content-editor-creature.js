"use strict";

// 自創生物資料卡編輯、範本與預覽。
const createUserEditorCreature = ({
  globalScope,
  session,
  store: {
    stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage, setStatus, load,
    getFreshEditorLibrary
  },
  kinds: { ADD_LIMITS, DELETE_RESTORE_TEXT, ABILITIES, CREATURE_LIMITS, CREATURE_ENTRY_ID_PATTERN },
  common: { nameBase, TEXT_CONTROL_CHARS_GLOBAL, cleanText, copyState, extrasOf, isInt },
  templates: { toHalfWidth },
  creatureValidation: {
    CREATURE_SECTIONS, CREATURE_ENTRY_KINDS, CREATURE_KEYS, CREATURE_ENTRY_KEYS, CREATURE_COMMON_EXCLUDED,
    CREATURE_SPEEDS, CREATURE_SENSES, CREATURE_DICE_PATTERN, CREATURE_DEFENSES, creatureLabels, bestiaryNames,
    creatureDiceAverage, creatureNumberError, creatureDiceError, isCreatureFeet, normalizeCreatureUses, normalizeCreature, creatureTextTotal,
    creatureNameProblem, usesFormula
  },
  ids: { createCreatureId },
  effects: { element },
  catalogs: { creatureById, toCreatureCard, creatureNameReferences },
  writes: { refreshCreatureViews, commitCreature },
  grantEditor: { createWorkStateEditor },
  fields: {
    writeFailureMessage, counters, counter, fieldMessages, setFieldMessage, textInput, numberInput, labeled,
    closeNameTips, attachNameTips, selectInput, choice
  }
}) => {
  const companionInput = () => typeof document === "undefined" ? null : document.getElementById("beastCompanion");
  const creatureInUse = id => companionInput()?.value === id;
  // 德魯伊的已知形態與目前形態（5e）：{ known, current }。
  const creatureDruidUse = id => {
    const druid = globalScope.TabletopMode?.getDruidContext?.()?.druid;
    return { known: Boolean(druid?.knownForms.includes(id)), current: druid?.formKey === id };
  };
  const creatureUsageText = id => [creatureInUse(id) ? "異獸夥伴" : "", creatureDruidUse(id).known || creatureDruidUse(id).current ? "已知形態" : ""].filter(Boolean).join("、");

  function creatureWriteFailureMessage(result) {
    if (session.libraryStatus !== "ok") return `無法儲存：${statusMessage(session.libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創生物已達上限（${ADD_LIMITS.creatures} 隻），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 刪除確認：這個角色的使用處（異獸夥伴會清掉）、寫到它的說明（之後照原文顯示）、書籤。
  async function confirmCreatureDelete(creature, trigger) {
    const decision = await globalScope.AppDialog.showContent({
      title: `刪除自創生物「${creature.name}」？`, variant: "user-creature-delete", trigger, allowNested: true,
      renderContent(body) {
        const wrap = element("div", "user-creature-delete");
        wrap.dataset.creatureLinks = "off";
        const companion = creatureInUse(creature.id);
        if (companion) wrap.appendChild(element("p", "", `目前角色的異獸夥伴是「${creature.name}」。刪除後會解除這個夥伴，之後可以再選一隻。`));
        const druidUse = creatureDruidUse(creature.id);
        if (druidUse.known || druidUse.current) {
          wrap.appendChild(element("p", "", `目前角色的荒野形態已知形態有「${creature.name}」。刪除後，已知形態會移除這隻生物${druidUse.current ? "；角色目前正變成它，也會一併解除（已用的次數不會退回）" : ""}。`));
        }
        if (!companion && !druidUse.known && !druidUse.current) wrap.appendChild(element("p", "", "刪除後，角色卡就無法再選用這個作品。"));
        const references = creatureNameReferences(creature.name, { exceptId: creature.id });
        if (references.length) {
          wrap.appendChild(element("p", "", `以下說明寫了 {${creature.name}}，刪除後會照原文顯示：`));
          const list = element("ul", "user-library-list");
          references.forEach(text => list.appendChild(element("li", "", text)));
          wrap.appendChild(list);
        }
        wrap.appendChild(element("p", "", "怪物資料裡這隻生物的書籤會保留，但不會顯示。"));
        wrap.appendChild(element("p", "user-content-note", DELETE_RESTORE_TEXT));
        body.appendChild(wrap);
      },
      cancelLabel: "取消", confirmLabel: "刪除", intent: "danger"
    });
    return decision === true;
  }

  // ── 自訂生物的編輯視窗：桌機左邊欄位、右邊即時預覽（固定、自己捲動，點開條目時捲到那一段）；手機上方「編輯｜預覽」切換 ──
  const CREATURE_USES = Object.freeze([["", "不限"], ["recharge-5", "充能 5–6"], ["recharge-6", "充能 6"], ["day-1", "每天 1 次"], ["day-2", "每天 2 次"],
    ["day-3", "每天 3 次"], ["rest-short", "短休或長休後"], ["rest-long", "長休後"]]);
  const CREATURE_DEFAULT_KIND = Object.freeze({ traits: "text", actions: "attack", bonusActions: "text", reactions: "trigger", legendary: "text" });
  const usesValue = uses => !uses ? "" : uses.recharge ? `recharge-${uses.recharge}` : uses.perDay ? `day-${uses.perDay}` : uses.rest ? `rest-${uses.rest}` : "";
  const usesFromValue = value => {
    const [kind, amount] = String(value || "").split("-");
    return kind === "recharge" ? { recharge: Number(amount) } : kind === "day" ? { perDay: Number(amount) } : kind === "rest" ? { rest: amount } : null;
  };
  const creatureEntryKind = entry => entry.attack !== undefined ? "attack" : entry.save !== undefined ? "save" : entry.multiattack !== undefined ? "multi"
    : entry.std !== undefined ? "common" : entry.trigger !== undefined || entry.response !== undefined ? "trigger" : "text";
  const allCreatureEntries = creature => [...["traits", "actions", "bonusActions", "reactions"].flatMap(section => creature[section] || []), ...(creature.legendary?.actions || [])];
  const abilityMod = score => Math.floor((score - 10) / 2);
  const crNumber = cr => String(cr).includes("/") ? String(cr).split("/").reduce((a, b) => Number(a) / Number(b)) : Number(cr);
  const signedText = value => `${value < 0 ? "−" : "+"}${Math.abs(value)}`;
  const creatureCollator = (() => { try { return new Intl.Collator("zh-Hant-TW-u-co-stroke"); } catch (_error) { return new Intl.Collator("zh-Hant"); } })();

  // 常見能力的選項：怪物資料的共用句（集群、吸血鬼弱點除外），名稱取怪物資料裡用到它的條目最常見的名稱；資料還沒載入時是空的。
  let commonAbilityCache = null;
  function commonAbilityOptions() {
    const data = globalScope.bestiaryData;
    if (!data?.shared?.sentences) return [];
    if (commonAbilityCache) return commonAbilityCache;
    const names = new Map();
    // 野獸跟著索引同步載入（bestiaryBeasts），其他怪物在延遲載入的 bestiaryData。
    [...Object.values(globalScope.bestiaryBeasts?.creatures || {}), ...Object.values(data.creatures || {})].forEach(creature => allCreatureEntries(creature).forEach(entry => {
      if (!entry.std) return;
      const counts = names.get(entry.std) || new Map();
      counts.set(entry.name, (counts.get(entry.name) || 0) + 1);
      names.set(entry.std, counts);
    }));
    commonAbilityCache = Object.entries(data.shared.sentences).filter(([id]) => !CREATURE_COMMON_EXCLUDED.includes(id))
      .map(([id, sentence]) => ({ id, name: [...(names.get(id) || new Map()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || id, attack: sentence.params?.attack === "attack" }))
      .sort((a, b) => creatureCollator.compare(a.name, b.name));
    return commonAbilityCache;
  }
  const commonAbility = id => commonAbilityOptions().find(option => option.id === id) || null;

  function defaultCreatureDraft() {
    return { name: "", size: "medium", type: "beast", alignment: "unaligned", cr: "1/4", ac: 12, initiative: 0, hp: { dice: "2d8" }, speed: { walk: 30 },
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, passivePerception: 10, actions: [] };
  }

  // 從怪物資料複製（21.29 第 12 項）：開放範圍內的欄位照搬；範圍外的條目換成「文字」（用畫好的句子），範圍外的頭部欄位捨棄；notes 列出改了什麼。
  function creatureDraftFromSrd(srd) {
    const catalog = globalScope.BestiaryCatalog;
    const notes = [];
    const note = text => { if (!notes.includes(text)) notes.push(text); };
    const plainText = html => {
      const box = document.createElement("div");
      box.innerHTML = html || "";
      box.querySelector("p > strong")?.remove();
      return box.textContent.replace(/\s+/gu, " ").trim();
    };
    const sizes = [].concat(srd.size);
    if (sizes.length > 1) note(`體型只留第一種（${creatureLabels().SIZE?.[sizes[0]] || sizes[0]}）`);
    if (srd.swarm) note("集群");
    if (srd.tags?.length) note("類型標籤");
    if (srd.forms) note("形態");
    if (srd.gear?.length) note("裝備");
    if (srd.xpLair) note("巢穴中的 XP");
    if (srd.defenseNotes || srd.senseNotes) note("防禦與感官的備註");
    const draft = { name: `${srd.name}（複製）`, size: sizes[0], type: srd.type, alignment: srd.alignment, cr: String(srd.cr), ac: Math.min(30, Math.max(1, srd.ac)),
      initiative: Math.min(20, Math.max(-10, srd.initiative)), hp: { dice: srd.hp?.dice }, abilities: { ...srd.abilities }, passivePerception: Math.min(40, srd.passivePerception) };
    if (srd.self && srd.self !== srd.name && srd.self.length <= CREATURE_LIMITS.self) draft.self = srd.self;
    if (srd.intro) {
      const intro = cleanText(srd.intro, CREATURE_LIMITS.intro);
      if (intro) draft.intro = intro;
      else note("怪物介紹");
    }
    if (!CREATURE_DICE_PATTERN.test(String(draft.hp.dice))) draft.hp.dice = "1d8";
    draft.speed = { walk: srd.speed?.walk ?? 0 };
    CREATURE_SPEEDS.filter(mode => mode !== "walk" && srd.speed?.[mode] !== undefined).forEach(mode => { draft.speed[mode] = srd.speed[mode]; });
    if (srd.speed?.hover && draft.speed.fly) draft.speed.hover = true;
    if (srd.speed?.forms || srd.speed?.oneOf) note("由形態或 GM 決定的速度");
    if (srd.saves) draft.saves = { ...srd.saves };
    const skills = Object.entries(srd.skills || {}).filter(([skill]) => Object.hasOwn(globalScope.CharacterSkillAbilities || {}, skill)).map(([skill, bonus]) => ({ skill, bonus }));
    if (skills.length > CREATURE_LIMITS.skills) note(`技能只留前 ${CREATURE_LIMITS.skills} 項`);
    if (skills.length) draft.skills = skills.slice(0, CREATURE_LIMITS.skills);
    Object.keys(CREATURE_DEFENSES).forEach(key => { if (srd[key]?.length) draft[key] = [...srd[key]]; });
    if (srd.senses) draft.senses = Object.fromEntries(CREATURE_SENSES.filter(sense => srd.senses[sense] !== undefined).map(sense => [sense, srd.senses[sense]]));
    const languages = srd.languages || {};
    if (languages.all || languages.plusAny || languages.note) note("語言的「所有語言」「另外 N 種」與備註");
    const known = bestiaryNames().language;
    const pickLanguages = list => (list || []).filter(code => Object.hasOwn(known, code)).slice(0, CREATURE_LIMITS.languages);
    const speaks = pickLanguages(languages.speaks);
    const understands = pickLanguages(languages.understands);
    if (speaks.length || understands.length || languages.telepathy) {
      draft.languages = { ...(speaks.length ? { speaks } : {}), ...(understands.length ? { understands } : {}), ...(languages.telepathy ? { telepathy: languages.telepathy } : {}) };
    }
    // 條目：換成新的編號 e1、e2…；能照結構搬的照搬，其他換成文字。
    let seq = 0;
    const ids = new Map();
    const sections = ["traits", "actions", "bonusActions", "reactions"];
    [...sections.flatMap(section => srd[section] || []), ...(srd.legendary?.actions || [])].forEach(entry => ids.set(entry.id, `e${++seq}`));
    const tokenFree = text => text === undefined || !/[{}_*]/u.test(String(text));
    // 使用次數：「每天各 N 次」「在巢穴中為…」只留每天 N 次；充能 4–6 這類開放範圍外的不帶。
    const convertUses = uses => {
      if (!uses) return null;
      if (normalizeCreatureUses(uses)) return normalizeCreatureUses(uses);
      if (uses.perDay && !uses.each && normalizeCreatureUses({ perDay: uses.perDay })) return { perDay: uses.perDay };
      return null;
    };
    const supportedUses = uses => !uses || convertUses(uses) !== null;
    const isAttackLike = entry => entry.attack && supportedUses(entry.uses) && !entry.hitAlt && !entry.hitText && !entry.miss && !entry.hitOrMiss && !entry.lead
      && !entry.save && !entry.forms && !entry.requires && !entry.attack.advantage && (entry.hit || entry.onHit)
      && (entry.hit || []).every(item => item.dice !== undefined) && (entry.hit || []).length <= CREATURE_LIMITS.damageParts && (entry.onHit || []).length <= 1
      && tokenFree(entry.text) && (!entry.text || String(entry.text).length <= CREATURE_LIMITS.note) && (entry.onHit || []).every(effect => tokenFree(effect.until) && String(effect.until || "").length <= CREATURE_LIMITS.until);
    const attackIds = new Set([...sections.flatMap(section => srd[section] || []), ...(srd.legendary?.actions || [])].filter(isAttackLike).map(entry => entry.id));
    const actionAttackIds = new Set((srd.actions || []).filter(isAttackLike).map(entry => entry.id));
    const convert = (entry, section) => {
      const base = { id: ids.get(entry.id), name: String(entry.name).slice(0, CREATURE_LIMITS.entryName) };
      if (section !== "legendary" && entry.uses) {
        const uses = convertUses(entry.uses);
        if (uses) base.uses = uses;
        if (!uses || entry.uses.lair || entry.uses.each) note(uses ? `「${entry.name}」在巢穴中或「各」的次數` : `「${entry.name}」的使用次數`);
      }
      const kinds = CREATURE_SECTIONS[section].kinds;
      if (kinds.includes("attack") && attackIds.has(entry.id)) {
        return { ...base, attack: { ...entry.attack }, ...(entry.hit ? { hit: entry.hit.map(item => ({ dice: item.dice, type: item.type })) } : {}),
          ...(entry.onHit ? { onHit: entry.onHit.map(effect => ({ ...effect })) } : {}), ...(entry.text ? { text: entry.text } : {}) };
      }
      if (kinds.includes("multi") && entry.multiattack && !entry.lead && !entry.text && entry.multiattack.length <= CREATURE_LIMITS.multiParts
        && entry.multiattack.every(item => !item.any && actionAttackIds.has(item.ref) && item.count <= CREATURE_LIMITS.multiCount)) {
        return { ...base, multiattack: entry.multiattack.map(item => ({ ref: ids.get(item.ref), count: item.count })) };
      }
      if (kinds.includes("common") && entry.std && !CREATURE_COMMON_EXCLUDED.includes(entry.std) && !entry.forms && !entry.requires && !entry.lead && !entry.text
        && (!entry.params || (Object.keys(entry.params).length === 1 && attackIds.has(entry.params.attack)))) {
        return { ...base, std: entry.std, ...(entry.params ? { params: { attack: ids.get(entry.params.attack) } } : {}) };
      }
      let text = plainText(catalog?.renderEntry?.(srd, entry.id));
      if (entry.spellcasting || entry.cast) note("施法（改成文字，法術名不連結）");
      if (text.length > CREATURE_LIMITS.text) {
        text = text.slice(0, CREATURE_LIMITS.text);
        note(`「${entry.name}」的說明超過 ${CREATURE_LIMITS.text} 字，後面截掉了`);
      }
      if (section === "reactions" && !kinds.includes("text")) return null;
      note(`「${entry.name}」改成文字`);
      return { ...base, text: text || entry.name };
    };
    sections.forEach(section => {
      const list = (srd[section] || []).map(entry => convert(entry, section)).filter(Boolean).slice(0, CREATURE_SECTIONS[section].max);
      if ((srd[section] || []).length > CREATURE_SECTIONS[section].max) note(`${CREATURE_SECTIONS[section].label}只留前 ${CREATURE_SECTIONS[section].max} 項`);
      if (list.length) draft[section] = list;
    });
    if (srd.legendary) {
      const actions = srd.legendary.actions.map(entry => convert(entry, "legendary")).filter(Boolean).slice(0, CREATURE_SECTIONS.legendary.max);
      if (actions.length) draft.legendary = { uses: Math.min(CREATURE_LIMITS.legendaryUses, srd.legendary.uses), ...(srd.legendary.lair ? { lair: Math.min(CREATURE_LIMITS.legendaryLair, srd.legendary.lair) } : {}), actions };
    }
    draft.entrySeq = seq;
    return { draft, notes };
  }

  // 「選擇…」的小視窗：勾選清單，回傳選的鍵（取消時 null）。
  async function pickCreatureKeys({ title, entries, selected, max, trigger }) {
    let boxes = [];
    const headerNote = max ? element("p", "dialog-header-note") : null;
    headerNote?.setAttribute("aria-live", "polite");
    const chosen = await globalScope.AppDialog.showContent({
      title, headerNote, variant: "user-creature-pick", trigger, allowNested: true,
      renderContent(body) {
        const grid = element("div", "user-creature-pick");
        boxes = entries.map(([key, text], index) => {
          const id = `uc-pick-${index}`;
          const label = element("label", "user-creature-pick__item");
          const input = document.createElement("input");
          input.type = "checkbox";
          input.id = id;
          input.value = key;
          input.checked = selected.includes(key);
          input.dataset.stateTransient = "true";
          label.append(input, document.createTextNode(text));
          grid.appendChild(label);
          return input;
        });
        const sync = () => {
          if (!max) return;
          const count = boxes.filter(box => box.checked).length;
          headerNote.textContent = `已選 ${count}／${max}`;
          boxes.forEach(box => { box.disabled = !box.checked && count >= max; });
        };
        grid.addEventListener("change", sync);
        sync();
        body.appendChild(grid);
      },
      cancelLabel: "取消", confirmLabel: "確定",
      resolveConfirm: () => boxes.filter(box => box.checked).map(box => box.value)
    });
    return Array.isArray(chosen) ? chosen : null;
  }

  // 編輯（creatureId 省略為新增）；template：從怪物資料複製來的欄位（copyNotes 是改了什麼）。回傳 "saved"、"deleted" 或 false（取消）。
  async function openCreatureEditor(creatureId = null, trigger = null, { template = null, copyNotes = null, copiedFrom = "" } = {}) {
    if (globalScope.SHARE_MODE === true || session.writesLocked || session.libraryStatus !== "ok" || !globalScope.BestiaryCatalog || typeof document === "undefined") return false;
    const existing = creatureId ? creatureById(creatureId) : null;
    if (creatureId && !existing) return false;
    if (!existing && (session.state.creatures || []).length >= ADD_LIMITS.creatures) return false;
    const catalog = globalScope.BestiaryCatalog;
    // 常見能力的句子與名稱在延遲載入的怪物資料裡；載入失敗時照樣能編輯（常見能力的選單是空的）。
    let dataReady = true;
    try { await catalog.load(); } catch (_error) { dataReady = false; }
    const draft = template ? copyState(template) : existing ? globalScope.UserContent.decodeFormulaWork(existing) : defaultCreatureDraft();
    const base = existing ? copyState(existing) : null;
    let entrySeq = Math.max(draft.entrySeq || 0, ...allCreatureEntries(draft).map(entry => Number(CREATURE_ENTRY_ID_PATTERN.exec(entry.id)?.[1] || 0)));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    let previewTimer = 0;
    const fields = {};
    const sections = {};

    const wrap = element("div", "user-creature-editor");
    wrap.dataset.tab = "edit";
    const tabs = element("div", "user-creature-editor__tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "編輯或預覽");
    const tabButtons = [["edit", "編輯"], ["preview", "預覽"]].map(([value, text]) => {
      const button = element("button", "", text);
      button.type = "button";
      button.dataset.tab = value;
      button.setAttribute("aria-pressed", String(value === "edit"));
      button.addEventListener("click", () => {
        wrap.dataset.tab = value;
        tabButtons.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
        if (value === "preview") renderPreview();
      });
      tabs.appendChild(button);
      return button;
    });
    const content = element("div", "user-content-form user-subclass-form user-creature-form");
    const formulas = globalScope.UserFormulaEditor.create(content, { draft, kind: "creature" });
    const preview = element("aside", "user-creature-preview");
    preview.setAttribute("aria-label", "資料卡預覽");
    const previewHead = element("div", "user-creature-preview__head");
    const previewTitle = element("p", "user-creature-preview__title");
    previewHead.append(previewTitle, element("small", "", "預覽・儲存後才會出現在怪物資料"));
    const previewCard = element("div", "spell-version__srd-body bestiary-card user-creature-preview__card");
    preview.append(previewHead, previewCard);
    wrap.append(tabs, content, preview);

    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "填好欄位就能預覽資料卡。在法術或其他作品的說明寫 {生物名稱}，就能從說明開啟這張卡。"));
    if (copyNotes) {
      const copied = element("div", "user-library-banner user-library-banner--info user-creature-copied");
      copied.dataset.creatureLinks = "off";
      copied.append(element("strong", "", `ⓘ 已從「${copiedFrom}」複製`),
        element("span", "", copyNotes.length ? `這些地方改成文字或沒有帶過來：${copyNotes.join("、")}。` : "全部欄位都帶過來了。"),
        element("span", "", "儲存前，請先把名稱改成你想要的名稱。"));
      content.appendChild(copied);
    }
    const copyRow = element("div", "user-content-tools user-creature-copy");
    const copyButton = element("button", "user-content-add", "從怪物資料複製…");
    copyButton.type = "button";
    copyButton.disabled = !dataReady;
    copyRow.append(copyButton, element("span", "user-content-note", "選一隻怪物當範本，欄位會自動填好，再依需要修改。"));
    content.appendChild(copyRow);

    // 文字欄位（算進合計）：data-creature-text。
    const creatureTextInput = (id, value, limit, options = {}) => {
      const input = textInput(id, value, limit, options);
      input.dataset.creatureText = "true";
      if (options.multiline) input.rows = 2;
      return input;
    };
    const field = (labelText, input, limit, { note = "", tips = false } = {}) => {
      const out = limit ? counter(input, () => limit) : null;
      const wrapField = labeled(labelText, input, out?.output || null);
      if (note) wrapField.appendChild(element("p", "user-content-note", note));
      if (tips) attachNameTips(wrapField, input, { kind: "creature" });
      return wrapField;
    };
    const grid = (className, ...children) => {
      const node = element("div", `user-creature-grid ${className}`);
      node.append(...children);
      return node;
    };
    const box = (legend, ...children) => {
      const node = element("fieldset", "user-content-box user-creature-box");
      node.appendChild(element("legend", "", legend));
      node.append(...children);
      return node;
    };
    const subhead = text => element("p", "user-creature-subhead", text);
    const optionList = table => Object.entries(table || {});
    const smallButton = (className, text, label = "") => {
      const button = element("button", className, text);
      button.type = "button";
      if (label) button.setAttribute("aria-label", label);
      return button;
    };
    const intValue = (input, fallback) => {
      const value = Number(input.value);
      return input.value.trim() !== "" && Number.isInteger(value) ? value : fallback;
    };

    // 展開範例時切換手機鍵盤與欄寬。已使用公式的生物即使收合範例也保留寬欄位。
    const formulaHelp = element("details", "user-creature-formulas");
    formulaHelp.dataset.creatureLinks = "off";
    formulaHelp.open = draft.cr === "none";
    const examples = element("div", "user-creature-formulas__examples user-content-note");
    for (const text of ["AC　11+{法術環階}", "HP　30+10*({法術環階}-3)", "傷害　1d8+3+{法術環階}", "多重攻擊　{法術環階}/2（5 環攻擊 2 次）"]) {
      examples.appendChild(element("span", "", text));
    }
    formulaHelp.append(element("summary", "", "設定召喚物的數值公式"),
      element("p", "user-content-note", "把公式直接填入欄位。{法術環階} 代入本次施法的環階，{法術命中}、{法術DC} 和 {熟練} 取自施法者。"),
      element("p", "user-content-note", "數值可用 + − * / 和括號，結果向下取整。也可以插入〔共用公式〕，HP 和傷害可直接引用一整條骰式。"), examples);
    let formulaMode = false;
    const formulaInput = (id, value, example = "") => {
      const input = textInput(id, String(value), null, { truncate: false });
      input.classList.add("user-creature-number");
      globalScope.UserFormulaEditor.attach(input, { compact: true, preview: false });
      input.placeholder = example;
      input.inputMode = formulaMode ? "text" : "numeric";
      return input;
    };
    function syncFormulaInputs(card) {
      const enabled = formulaHelp.open || card?.summon === true || Boolean(card?.formulas?.length);
      if (enabled === formulaMode) return;
      formulaMode = enabled;
      content.classList.toggle("user-creature-form--formulas", enabled);
      content.querySelectorAll(".user-creature-number").forEach(input => {
        input.inputMode = enabled ? "text" : "numeric";
      });
    }
    formulaHelp.addEventListener("toggle", schedulePreview);
    const numberOrFormula = input => {
      if (/[{｛]/u.test(input.value) || usesFormula(input.value)) return input.value;
      const value = toHalfWidth(input.value.trim());
      return /^[+-]?[0-9]+$/u.test(value) ? Number(value) : value;
    };
    function readNumber(input, field, flag) {
      const value = numberOrFormula(input);
      const error = creatureNumberError(value, field, usesFormula(value) ? formulas.data() : null);
      if (error) flag(error, input);
      return error ? "—" : value;
    }
    const diceText = input => /[{｛]/u.test(input.value) ? input.value : toHalfWidth(input.value).replace(/\s+/gu, "").replace(/D/gu, "d");
    const readAmount = (input, kind) => {
      const isHp = kind === "value";
      if (usesFormula(input.value)) {
        const work = formulas.data();
        // 〔星爆傷害〕本身不含 d6，依公式的結果型別選擇欄位，預覽時也不擲骰。
        const result = UserFormulas.evaluate(input.value, { work, checkOnly: true });
        if (!result.ok) return { amount: {}, error: result.error };
        return result.kind === "dice"
          ? { amount: { dice: input.value }, error: creatureDiceError(input.value, isHp ? 1 : 0, work) }
          : { amount: { [kind]: input.value }, error: creatureNumberError(input.value, isHp ? "hp" : "damage", work) };
      }
      const dice = diceText(input);
      if (/[dD]\s*[0-9]/u.test(toHalfWidth(dice))) return { amount: { dice }, error: creatureDiceError(dice, isHp ? 1 : 0) };
      const value = numberOrFormula(input);
      return { amount: { [kind]: value }, error: creatureNumberError(value, isHp ? "hp" : "damage") };
    };

    // 基本
    const nameAllowance = Array.from(draft.name || "").length - Array.from(nameBase(draft.name || "")).length;
    fields.name = textInput("uc-name", draft.name || "", CREATURE_LIMITS.name + nameAllowance);
    const nameField = field("名稱", fields.name, CREATURE_LIMITS.name + nameAllowance);
    const renameWarning = element("p", "user-creature-warn");
    renameWarning.dataset.creatureLinks = "off";
    renameWarning.hidden = true;
    nameField.appendChild(renameWarning);
    fields.self = textInput("uc-self", draft.self || "", CREATURE_LIMITS.self);
    fields.nameEn = textInput("uc-name-en", draft.nameEn || "", CREATURE_LIMITS.nameEn);
    fields.intro = textInput("uc-intro", draft.intro || "", CREATURE_LIMITS.intro, { multiline: true, truncate: false });
    const labels = creatureLabels();
    fields.size = selectInput("uc-size", optionList(labels.SIZE), draft.size);
    fields.type = selectInput("uc-type", optionList(labels.TYPE), draft.type);
    fields.alignment = selectInput("uc-alignment", optionList(labels.ALIGNMENT), draft.alignment);
    const crChoices = Object.keys(labels.XP_BY_CR || {}).sort((a, b) => crNumber(a) - crNumber(b)).map(cr => [cr, cr]);
    fields.cr = selectInput("uc-cr", [["none", "無 CR"], ...crChoices], String(draft.cr));
    const noCr = () => fields.cr.value === "none";
    content.appendChild(box("基本",
      grid("user-creature-grid--names", nameField,
        field("簡稱", fields.self, CREATURE_LIMITS.self, { note: "資料卡句子裡的稱呼，例如「狼咬住目標」；不填就用名稱" }),
        field("英文名稱（選填）", fields.nameEn, CREATURE_LIMITS.nameEn)),
      field("怪物介紹（選填）", fields.intro, CREATURE_LIMITS.intro),
      grid("user-creature-grid--4", labeled("體型", fields.size), labeled("類型", fields.type), labeled("陣營", fields.alignment), labeled("CR", fields.cr))));

    content.append(formulas.box);
    // 數值與速度
    fields.ac = formulaInput("uc-ac", draft.ac, "11+{法術環階}");
    const shared = choice("checkbox", { id: "uc-shared-initiative", checked: draft.initiative === "shared", text: "與施法者共用先攻" });
    fields.initiative = numberInput("uc-initiative", shared.input.checked ? abilityMod(draft.abilities.dex) : draft.initiative, -10, 20);
    let initiativeEdited = !shared.input.checked && Boolean(existing || template) && draft.initiative !== abilityMod(draft.abilities.dex);
    fields.initiative.addEventListener("input", () => { initiativeEdited = true; });
    fields.hp = textInput("uc-hp", draft.hp?.dice ?? draft.hp?.value ?? "", null, { truncate: false });
    globalScope.UserFormulaEditor.attach(fields.hp, { compact: true, preview: false, kind: "either", label: "生命值" });
    fields.hp.placeholder = "30 或 4d8+4";
    const hpNote = element("p", "user-content-note");
    const hpField = labeled("HP", fields.hp);
    hpField.appendChild(hpNote);
    const xpOut = element("output", "user-creature-out");
    xpOut.id = "uc-xp";
    const xpField = element("div", "user-content-field");
    const xpHead = element("div", "user-content-field__head");
    xpHead.appendChild(element("span", "user-creature-label", "經驗值／熟練加值"));
    const xpNote = element("p", "user-content-note", "依挑戰等級（CR）自動計算");
    xpField.append(xpHead, xpOut, xpNote);
    const initiativeField = labeled("先攻", fields.initiative);
    initiativeField.appendChild(element("p", "user-content-note", "預設是敏捷調整值"));
    let sharedEdited = Boolean(existing || template) && noCr() !== shared.input.checked;
    shared.input.addEventListener("change", () => { sharedEdited = true; syncAuto(); });
    fields.cr.addEventListener("change", () => {
      if (!sharedEdited) shared.input.checked = noCr();
      if (noCr()) formulaHelp.open = true;
      syncAuto();
    });
    fields.speed = {};
    const speedFields = CREATURE_SPEEDS.map(mode => {
      fields.speed[mode] = numberInput(`uc-speed-${mode}`, draft.speed?.[mode] ?? "", mode === "walk" ? 0 : 5, 300);
      fields.speed[mode].step = "5";
      const wrapField = labeled(creatureLabels().SPEED?.[mode] || mode, fields.speed[mode]);
      if (mode === "fly") {
        fields.hover = choice("checkbox", { id: "uc-speed-hover", checked: draft.speed?.hover === true, text: "可懸浮" });
        fields.hover.row.classList.add("user-creature-hover");
        wrapField.appendChild(fields.hover.row);
      }
      return wrapField;
    });
    const syncHover = () => {
      const flying = fields.speed.fly.value.trim() !== "" && Number(fields.speed.fly.value) > 0;
      fields.hover.input.disabled = !flying;
      fields.hover.row.classList.toggle("is-disabled", !flying);
    };
    fields.speed.fly.addEventListener("input", syncHover);
    content.appendChild(box("數值與速度", formulaHelp, grid("user-creature-grid--4 user-creature-grid--stats", labeled("AC", fields.ac), initiativeField, hpField, xpField), shared.row,
      subhead("速度（呎）"), grid("user-creature-grid--speed", ...speedFields)));

    // 屬性與技能
    fields.abilities = {};
    fields.saves = {};
    const abilityBoxes = ABILITIES.map(([id, label]) => {
      const cell = element("div", "user-creature-ability");
      const input = numberInput(`uc-ability-${id}`, draft.abilities?.[id] ?? 10, 1, 30);
      input.setAttribute("aria-label", label);
      const modOut = element("small", "user-creature-ability__mod");
      const save = choice("checkbox", { id: `uc-save-${id}`, checked: draft.saves?.[id] !== undefined, text: "豁免熟練" });
      const saveValue = formulaInput(`uc-save-value-${id}`, draft.saves?.[id] ?? "");
      saveValue.setAttribute("aria-label", `${label}豁免`);
      saveValue.classList.add("user-creature-ability__save");
      const head = element("label", "user-creature-ability__label", label);
      head.htmlFor = input.id;
      cell.append(head, input, modOut, save.row, saveValue, fieldMessages.get(saveValue));
      fields.abilities[id] = input;
      fields.saves[id] = { check: save.input, value: saveValue, mod: modOut };
      return cell;
    });
    const skillRows = [];
    const skillList = element("div", "user-creature-rows");
    const addSkill = smallButton("user-content-add", "＋技能");
    const skillNote = element("span", "user-content-note", `最多 ${CREATURE_LIMITS.skills} 項；選技能時先填「調整值＋熟練加值」，可以改`);
    const skillOptions = () => Object.keys(globalScope.CharacterSkillAbilities || {}).map(skill => [skill, skill]);
    const proficientBonus = score => {
      const mod = abilityMod(intValue(score, 10));
      return noCr() ? (mod ? `${mod}+{熟練}` : "{熟練}") : mod + catalog.proficiencyBonus(fields.cr.value);
    };
    const skillDefault = skill => proficientBonus(fields.abilities[globalScope.CharacterSkillAbilities?.[skill]] || fields.abilities.wis);
    function addSkillRow(item = null) {
      const index = nextIndex();
      const used = new Set(skillRows.map(row => row.skill.value));
      const firstFree = skillOptions().map(([skill]) => skill).find(skill => !used.has(skill)) || "察覺";
      const row = element("div", "user-creature-row");
      const skill = selectInput(`uc-skill-${index}`, skillOptions(), item?.skill || firstFree);
      skill.setAttribute("aria-label", "技能");
      const bonus = formulaInput(`uc-skill-bonus-${index}`, item?.bonus ?? skillDefault(skill.value));
      bonus.setAttribute("aria-label", "加值");
      const remove = smallButton("user-content-item__remove", "刪除", "刪除這項技能");
      row.append(skill, bonus, remove, fieldMessages.get(bonus));
      const entry = { row, skill, bonus };
      skill.addEventListener("change", () => { bonus.value = String(skillDefault(skill.value)); schedulePreview(); syncPassive(); });
      remove.addEventListener("click", () => {
        skillRows.splice(skillRows.indexOf(entry), 1);
        row.remove();
        syncSkillTools();
        syncPassive();
        schedulePreview();
        addSkill.focus();
      });
      skillRows.push(entry);
      skillList.appendChild(row);
      syncSkillTools();
      return entry;
    }
    const syncSkillTools = () => { addSkill.disabled = skillRows.length >= CREATURE_LIMITS.skills; };
    addSkill.addEventListener("click", () => { addSkillRow().skill.focus(); syncPassive(); schedulePreview(); });
    const skillTools = element("div", "user-content-tools");
    skillTools.append(addSkill, skillNote);
    content.appendChild(box("屬性與技能", grid("user-creature-grid--abilities", ...abilityBoxes), subhead("技能"), skillList, skillTools));

    // 防禦、感官與語言
    const chipLines = {};
    function chipLine(key, labelText, table, values, max) {
      let selected = [...(values || [])];
      const line = element("div", "user-content-line user-creature-chipline");
      const body = element("div", "user-content-line__body user-creature-chips");
      const labelNode = element("span", "user-content-line__label", labelText);
      line.append(labelNode, body);
      const render = () => {
        body.replaceChildren();
        selected.forEach(value => {
          const chip = element("span", "user-creature-chip", table[value] || value);
          const remove = smallButton("user-creature-chip__remove", "×", `移除${table[value] || value}`);
          remove.addEventListener("click", () => { selected = selected.filter(item => item !== value); render(); schedulePreview(); });
          chip.appendChild(remove);
          body.appendChild(chip);
        });
        const pick = smallButton("user-content-add user-creature-chips__pick", "選擇…", `選擇${labelText}`);
        pick.addEventListener("click", async () => {
          const chosen = await pickCreatureKeys({ title: `選擇${labelText}`, entries: Object.entries(table), selected, max, trigger: pick });
          if (chosen) {
            selected = Object.keys(table).filter(item => chosen.includes(item));
            render();
            schedulePreview();
          }
        });
        body.appendChild(pick);
      };
      render();
      chipLines[key] = { line, get: () => [...selected] };
      return line;
    }
    const damageTable = bestiaryNames().damage;
    const conditionTable = bestiaryNames().condition;
    const languageTable = bestiaryNames().language;
    const senseRows = [];
    const senseList = element("div", "user-creature-rows");
    const addSense = smallButton("user-content-add", "＋感官");
    function addSenseRow(sense = null, feet = 60) {
      const index = nextIndex();
      const used = new Set(senseRows.map(row => row.sense.value));
      const row = element("div", "user-creature-row");
      const select = selectInput(`uc-sense-${index}`, CREATURE_SENSES.map(key => [key, creatureLabels().SENSE?.[key] || key]),
        sense || CREATURE_SENSES.find(key => !used.has(key)) || "darkvision");
      select.setAttribute("aria-label", "感官");
      const distance = numberInput(`uc-sense-feet-${index}`, feet, 5, 300);
      distance.step = "5";
      distance.setAttribute("aria-label", "距離（呎）");
      const remove = smallButton("user-content-item__remove", "刪除", "刪除這種感官");
      row.append(select, distance, element("span", "user-content-choice-text", "呎"), remove);
      const entry = { row, sense: select, feet: distance };
      remove.addEventListener("click", () => {
        senseRows.splice(senseRows.indexOf(entry), 1);
        row.remove();
        addSense.disabled = senseRows.length >= CREATURE_LIMITS.senses;
        schedulePreview();
        addSense.focus();
      });
      senseRows.push(entry);
      senseList.appendChild(row);
      addSense.disabled = senseRows.length >= CREATURE_LIMITS.senses;
      return entry;
    }
    addSense.addEventListener("click", () => { addSenseRow().sense.focus(); schedulePreview(); });
    const senseTools = element("div", "user-content-tools");
    senseTools.append(addSense, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.senses} 種`));
    (draft.skills || []).forEach(item => addSkillRow(item));
    fields.passive = formulaInput("uc-passive", draft.passivePerception ?? 10);
    const passiveDefault = () => {
      const perception = skillRows.find(row => row.skill.value === "察覺");
      const bonus = perception ? numberOrFormula(perception.bonus) : abilityMod(intValue(fields.abilities.wis, 10));
      if (typeof bonus === "string" && !creatureNumberError(bonus, "bonus", formulas.data())) return `10+(${bonus})`;
      return Math.min(40, Math.max(0, 10 + (typeof bonus === "number" ? bonus : 0)));
    };
    let passiveEdited = Boolean(existing || template) && draft.passivePerception !== passiveDefault();
    fields.passive.addEventListener("input", () => { passiveEdited = true; });
    const syncPassive = () => { if (!passiveEdited) fields.passive.value = String(passiveDefault()); };
    const passiveField = labeled("被動察覺", fields.passive);
    passiveField.appendChild(element("p", "user-content-note", "預設 10＋察覺（沒有察覺時用感知調整值）"));
    fields.telepathy = numberInput("uc-telepathy", draft.languages?.telepathy ?? "", 5, 1000);
    fields.telepathy.step = "5";
    content.appendChild(box("防禦、感官與語言",
      subhead("防禦"),
      ...Object.entries(CREATURE_DEFENSES).map(([key, label]) => chipLine(key, label, key === "conditionImmunities" ? conditionTable : damageTable, draft[key], 0)),
      subhead("感官（呎）"), senseList, senseTools,
      grid("user-creature-grid--2", passiveField, element("div")),
      subhead("語言"),
      chipLine("speaks", "會說", languageTable, draft.languages?.speaks, CREATURE_LIMITS.languages),
      chipLine("understands", "聽得懂但不會說", languageTable, draft.languages?.understands, CREATURE_LIMITS.languages),
      grid("user-creature-grid--2", labeled("心靈感應（呎）", fields.telepathy), element("div")),
      element("p", "user-content-note", "語言都沒填時，資料卡寫「語言 無」。")));

    // ── 條目 ──
    const attackRowsOf = ({ actionsOnly = false } = {}) => Object.entries(sections).flatMap(([key, section]) => actionsOnly && key !== "actions" ? [] : section.rows)
      .filter(row => row.kind === "attack").map(row => ({ id: row.id, name: row.name.value.trim() || "（還沒取名的攻擊）" }));
    const syncReferences = () => Object.values(sections).forEach(section => section.rows.forEach(row => row.refreshReferences()));

    function damageEditor(prefix, list, canOmit = () => false) {
      const holder = element("div", "user-creature-damage");
      const rowsBox = element("div", "user-creature-rows");
      const add = smallButton("user-content-add", "＋再加一段傷害");
      const tools = element("div", "user-content-tools");
      tools.append(add, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.damageParts} 段`));
      holder.append(rowsBox, tools);
      const rows = [];
      const sync = () => {
        add.hidden = rows.length >= CREATURE_LIMITS.damageParts;
        add.textContent = rows.length ? "＋再加一段傷害" : "＋新增傷害";
        tools.hidden = add.hidden;
        rows.forEach(row => { row.remove.hidden = rows.length <= 1 && !canOmit(); });
      };
      function addRow(item = null) {
        const index = nextIndex();
        const row = element("div", "user-creature-row user-creature-damage__row");
        const dice = textInput(`${prefix}-dice-${index}`, String(item?.dice ?? item?.fixed ?? "1d6"), null, { truncate: false });
        globalScope.UserFormulaEditor.attach(dice, { compact: true, preview: false, kind: "either", label: "傷害" });
        dice.placeholder = "1d8+3+{法術環階}";
        dice.setAttribute("aria-label", "傷害骰式或數值");
        const type = selectInput(`${prefix}-type-${index}`, Object.entries(damageTable), item?.type || Object.keys(damageTable)[0]);
        type.setAttribute("aria-label", "傷害類型");
        const average = element("span", "user-creature-damage__avg");
        const remove = smallButton("user-content-item__remove", "刪除", "刪除這段傷害");
        row.append(dice, type, average, remove, fieldMessages.get(dice));
        const entry = { row, dice, type, remove, average };
        const syncAverage = () => {
          const { amount, error } = readAmount(dice, "fixed");
          const value = creatureDiceAverage(amount.dice);
          average.textContent = error ? "填數值或骰式" : Number.isFinite(value) ? `平均 ${value}`
            : typeof amount.fixed === "number" ? "固定傷害" : "依施法時的數值計算";
        };
        dice.addEventListener("input", syncAverage);
        syncAverage();
        remove.addEventListener("click", () => {
          rows.splice(rows.indexOf(entry), 1);
          row.remove();
          sync();
          schedulePreview();
          add.focus();
        });
        rows.push(entry);
        rowsBox.appendChild(row);
        sync();
        return entry;
      }
      add.addEventListener("click", () => { addRow().dice.focus(); schedulePreview(); });
      (list || (canOmit() ? [] : [null])).forEach(item => addRow(item));
      sync();
      return {
        box: holder, sync,
        read(flag) {
          return rows.map(row => {
            const { amount, error } = readAmount(row.dice, "fixed");
            if (error) flag(error, row.dice);
            return { ...(error ? { dice: "1d6" } : amount), type: row.type.value };
          });
        }
      };
    }

    function conditionOptions(withNone = true) {
      return [...(withNone ? [["", "無"]] : []), ...Object.entries(conditionTable)];
    }
    const sizeLimitOptions = () => [["", "不限"], ...optionList(creatureLabels().SIZE).map(([key, label]) => [key, `${label}或更小`])];

    // 各種類的欄位；read(flag) 回傳條目的那一部分（不含 id、name、uses）。
    const kindEditors = {
      attack(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const attack = value?.attack || { kind: "melee", bonus: 4, reach: 5 };
        const kind = selectInput(`uc-atk-kind-${index}`, optionList(creatureLabels().ATTACK), attack.kind);
        const bonus = formulaInput(`uc-atk-bonus-${index}`, attack.bonus, "{法術命中}");
        const reach = numberInput(`uc-atk-reach-${index}`, attack.reach ?? 5, 5, 100);
        reach.step = "5";
        const near = numberInput(`uc-atk-range-near-${index}`, attack.range?.[0] ?? 30, 5, 1000);
        const far = numberInput(`uc-atk-range-far-${index}`, attack.range ? attack.range[1] ?? "" : 120, 5, 1000);
        near.setAttribute("aria-label", "射程（近，呎）");
        far.setAttribute("aria-label", "射程（遠，呎；選填）");
        const reachField = labeled("觸及（呎）", reach);
        const rangeField = element("div", "user-content-field");
        const rangeHead = element("div", "user-content-field__head");
        rangeHead.appendChild(element("span", "user-creature-label", "射程（呎）"));
        const rangeBody = element("div", "user-creature-row user-creature-range");
        rangeBody.append(near, element("span", "user-content-choice-text", "／"), far);
        rangeField.append(rangeHead, rangeBody);
        const syncKind = () => {
          reachField.hidden = kind.value === "ranged";
          rangeField.hidden = kind.value === "melee";
        };
        kind.addEventListener("change", syncKind);
        syncKind();
        const onHit = value?.onHit?.[0] || {};
        const condition = selectInput(`uc-atk-cond-${index}`, conditionOptions(), onHit.condition || "");
        // 攻擊可以只附加狀態，例如以施法者 DC 掙脫。重存時不替這類攻擊補上傷害。
        const damage = damageEditor(`uc-atk-${index}`, value?.hit, () => Boolean(condition.value));
        const maxSize = selectInput(`uc-atk-size-${index}`, sizeLimitOptions(), onHit.maxSize || "");
        const escape = formulaInput(`uc-atk-escape-${index}`, onHit.escapeDc ?? "", "{法術DC}");
        const until = creatureTextInput(`uc-atk-until-${index}`, onHit.until || "", CREATURE_LIMITS.until);
        const escapeField = labeled("掙脫 DC（選填）", escape);
        const untilField = field("持續到（選填）", until, CREATURE_LIMITS.until, { tips: true });
        const conditionExtra = grid("user-creature-grid--2", escapeField, untilField);
        const syncCondition = () => {
          damage.sync();
          maxSize.disabled = !condition.value;
          conditionExtra.hidden = !condition.value;
          escapeField.hidden = condition.value !== "grappled";
        };
        condition.addEventListener("change", syncCondition);
        syncCondition();
        const text = creatureTextInput(`uc-atk-text-${index}`, value?.text || "", CREATURE_LIMITS.note, { multiline: true });
        panel.append(grid("user-creature-grid--attack", labeled("攻擊種類", kind), labeled("命中加值", bonus), reachField, rangeField),
          element("span", "user-creature-label", "傷害"), damage.box,
          grid("user-creature-grid--2", labeled("命中後附加的狀態", condition), labeled("體型上限", maxSize)), conditionExtra,
          field("補充說明（選填）", text, CREATURE_LIMITS.note, { tips: true }));
        return {
          panel,
          read(flag) {
            const attackValue = { kind: kind.value, bonus: readNumber(bonus, "bonus", flag) };
            if (kind.value !== "ranged") {
              attackValue.reach = intValue(reach, NaN);
              if (!isCreatureFeet(attackValue.reach, 5, 100)) flag("觸及請填 5～100 呎（5 的倍數）。", reach);
            }
            if (kind.value !== "melee") {
              // 遠的不填就是一個射程（「射程60呎」）。
              attackValue.range = far.value.trim() === "" ? [intValue(near, NaN)] : [intValue(near, NaN), intValue(far, NaN)];
              if (!attackValue.range.every(feet => isCreatureFeet(feet, 5, 1000)) || (attackValue.range.length === 2 && attackValue.range[0] >= attackValue.range[1])) {
                flag("射程請填 5～1000 呎（5 的倍數）；有遠射程時要比近的大，沒有就留空。", near);
              }
            }
            const result = { attack: attackValue };
            const hit = damage.read(flag);
            if (hit.length) result.hit = hit;
            else if (!condition.value) flag("請新增傷害或選擇命中後的狀態。", condition);
            if (condition.value) {
              const effect = { condition: condition.value, ...(maxSize.value ? { maxSize: maxSize.value } : {}) };
              if (condition.value === "grappled" && escape.value.trim()) {
                effect.escapeDc = readNumber(escape, "dc", flag);
              }
              const untilText = until.value.trim();
              if (untilText) effect.until = untilText;
              result.onHit = [effect];
            }
            const note = text.value.replace(/\r\n?/gu, "\n").trim();
            if (note) result.text = note;
            return result;
          }
        };
      },
      save(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const save = value?.save || { ability: "dex", dc: 12, targetText: "" };
        const ability = selectInput(`uc-save-ability-${index}`, ABILITIES, save.ability);
        const dc = formulaInput(`uc-save-dc-${index}`, save.dc, "{法術DC}");
        const target = creatureTextInput(`uc-save-target-${index}`, save.targetText || "", CREATURE_LIMITS.target);
        const failureKind = selectInput(`uc-save-fail-${index}`, [["", "無"], ["damage", "受到傷害"], ["condition", "陷入狀態"]],
          save.failure ? "damage" : save.onFail ? "condition" : "");
        const damage = damageEditor(`uc-save-${index}`, save.failure);
        const condition = selectInput(`uc-save-cond-${index}`, conditionOptions(false), save.onFail?.[0]?.condition || Object.keys(conditionTable)[0]);
        const until = creatureTextInput(`uc-save-until-${index}`, save.onFail?.[0]?.until || "", CREATURE_LIMITS.until);
        const conditionBox = grid("user-creature-grid--2", labeled("狀態", condition), field("持續到（選填）", until, CREATURE_LIMITS.until, { tips: true }));
        const success = selectInput(`uc-save-success-${index}`, [["", "沒有效果"], ["half", "傷害減半"]], save.success || "");
        const successField = labeled("豁免成功時", success);
        const syncFailure = () => {
          damage.box.hidden = failureKind.value !== "damage";
          conditionBox.hidden = failureKind.value !== "condition";
          successField.hidden = failureKind.value !== "damage";
        };
        failureKind.addEventListener("change", syncFailure);
        syncFailure();
        const text = creatureTextInput(`uc-save-text-${index}`, value?.text || "", CREATURE_LIMITS.note, { multiline: true });
        panel.append(grid("user-creature-grid--2", labeled("豁免屬性", ability), labeled("豁免 DC", dc)),
          field("目標", target, CREATURE_LIMITS.target, { tips: true, note: "例如「20呎內的每個生物」「一個看得見的生物」" }),
          labeled("豁免失敗時", failureKind), damage.box, conditionBox, successField,
          field("補充說明（選填）", text, CREATURE_LIMITS.note, { tips: true }));
        return {
          panel,
          read(flag) {
            const result = { save: { ability: ability.value, dc: readNumber(dc, "dc", flag), targetText: target.value.trim() } };
            if (!result.save.targetText) flag("請寫目標（例如「20呎內的每個生物」）。", target, !target.value.length);
            if (failureKind.value === "damage") {
              result.save.failure = damage.read(flag);
              if (success.value === "half") result.save.success = "half";
            } else if (failureKind.value === "condition") {
              result.save.onFail = [{ condition: condition.value, ...(until.value.trim() ? { until: until.value.trim() } : {}) }];
            }
            const note = text.value.replace(/\r\n?/gu, "\n").trim();
            if (note) result.text = note;
            return result;
          }
        };
      },
      multi(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const parts = [];
        const list = element("div", "user-creature-rows");
        const add = smallButton("user-content-add", "＋再加一種攻擊");
        const tools = element("div", "user-content-tools");
        tools.append(add, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.multiParts} 種；只能選這隻「動作」裡的攻擊條目`));
        const empty = element("p", "user-content-note", "「動作」裡還沒有攻擊條目：先加一個「攻擊」條目，再回來選。");
        panel.append(element("span", "user-creature-label", "進行哪些攻擊"), empty, list, tools);
        function addPart(item = null) {
          const partIndex = nextIndex();
          const partRow = element("div", "user-creature-row");
          const ref = selectInput(`uc-multi-ref-${partIndex}`, [], "");
          ref.setAttribute("aria-label", "攻擊");
          ref.dataset.wanted = item?.ref || "";
          const choices = Array.from({ length: CREATURE_LIMITS.multiCount }, (_, i) => [String(i + 1), `${i + 1} 次`]);
          const useFormula = typeof item?.count === "string";
          const count = selectInput(`uc-multi-count-${partIndex}`, [...choices, ["formula", "設定公式"]], useFormula ? "formula" : String(item?.count || 2));
          count.setAttribute("aria-label", "次數");
          const formula = textInput(`uc-multi-formula-${partIndex}`, useFormula ? item.count : "", null, { truncate: false });
          globalScope.UserFormulaEditor.attach(formula, { compact: true, preview: false, label: "攻擊次數" });
          formula.setAttribute("aria-label", "攻擊次數公式");
          formula.placeholder = "{法術環階}/2";
          formula.hidden = !useFormula;
          count.addEventListener("change", () => {
            formula.hidden = count.value !== "formula";
            if (formula.hidden) clearFieldError(formula);
            else formula.focus();
          });
          const remove = smallButton("user-content-item__remove", "刪除", "刪除這種攻擊");
          partRow.append(ref, count, formula, remove, fieldMessages.get(formula));
          const part = { row: partRow, ref, count, formula, remove };
          remove.addEventListener("click", () => { parts.splice(parts.indexOf(part), 1); partRow.remove(); sync(); schedulePreview(); add.focus(); });
          ref.addEventListener("change", () => { ref.dataset.wanted = ref.value; });
          parts.push(part);
          list.appendChild(partRow);
          refresh();
          return part;
        }
        function refresh() {
          const attacks = attackRowsOf({ actionsOnly: true });
          parts.forEach(part => {
            const wanted = part.ref.dataset.wanted || part.ref.value;
            part.ref.replaceChildren(...attacks.map(item => new Option(item.name, item.id)));
            if (wanted && !attacks.some(item => item.id === wanted)) part.ref.appendChild(new Option("（找不到的攻擊）", wanted));
            part.ref.value = wanted || attacks[0]?.id || "";
          });
          empty.hidden = attacks.length > 0;
          sync();
        }
        const sync = () => {
          add.disabled = parts.length >= CREATURE_LIMITS.multiParts;
          parts.forEach(part => { part.remove.hidden = parts.length <= 1; });
        };
        add.addEventListener("click", () => { addPart().ref.focus(); schedulePreview(); });
        (value?.multiattack?.length ? value.multiattack : [null]).forEach(item => addPart(item));
        return {
          panel, refresh,
          read(flag) {
            const attacks = new Set(attackRowsOf({ actionsOnly: true }).map(item => item.id));
            const multiattack = parts.map(part => ({
              ref: part.ref.value,
              count: part.count.value === "formula" ? readNumber(part.formula, "count", flag) : Number(part.count.value)
            }));
            multiattack.forEach((item, partIndex) => { if (!attacks.has(item.ref)) flag("請選「動作」裡的攻擊條目。", parts[partIndex].ref); });
            if (new Set(multiattack.map(item => item.ref)).size !== multiattack.length) flag("同一種攻擊只能列一次，如需攻擊多次請修改次數。", parts[parts.length - 1].ref);
            return { multiattack };
          }
        };
      },
      common(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const options = commonAbilityOptions();
        const select = selectInput(`uc-common-${index}`, options.map(option => [option.id, option.name]), value?.std || options[0]?.id || "");
        if (value?.std && !options.some(option => option.id === value.std)) select.appendChild(new Option(value.std, value.std));
        select.value = value?.std || options[0]?.id || "";
        const attack = selectInput(`uc-common-attack-${index}`, [], "");
        attack.dataset.wanted = value?.params?.attack || "";
        const attackField = labeled("選擇攻擊方式", attack);
        const emptyAttack = element("p", "user-content-note", "這項能力要指一個攻擊條目：先加一個「攻擊」條目。");
        attackField.appendChild(emptyAttack);
        panel.append(labeled("能力", select), attackField,
          element("p", "user-content-note", options.length ? "句子照怪物資料的寫法，主詞換成簡稱。撲擊、甩尾、祕法潛行還要選用哪一個攻擊。" : "怪物資料還沒載入，暫時不能選常見能力。"));
        const needsAttack = () => commonAbility(select.value)?.attack === true;
        function refresh() {
          const attacks = attackRowsOf();
          const wanted = attack.dataset.wanted || attack.value;
          attack.replaceChildren(...attacks.map(item => new Option(item.name, item.id)));
          if (wanted && !attacks.some(item => item.id === wanted)) attack.appendChild(new Option("（找不到的攻擊）", wanted));
          attack.value = wanted || attacks[0]?.id || "";
          attackField.hidden = !needsAttack();
          emptyAttack.hidden = attacks.length > 0;
        }
        select.addEventListener("change", () => { refresh(); row.syncTitle(); });
        attack.addEventListener("change", () => { attack.dataset.wanted = attack.value; });
        return {
          panel, refresh,
          read(flag) {
            if (!select.value) flag("請選一項能力。", select);
            const result = { std: select.value };
            if (needsAttack()) {
              if (!attackRowsOf().some(item => item.id === attack.value)) flag("請選這隻的攻擊條目。", attack);
              result.params = { attack: attack.value };
            }
            return result;
          },
          defaultName: () => commonAbility(select.value)?.name || ""
        };
      },
      text(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const text = creatureTextInput(`uc-text-${index}`, value?.text || "", CREATURE_LIMITS.text, { multiline: true });
        text.rows = 3;
        panel.appendChild(field("說明", text, CREATURE_LIMITS.text, { tips: true }));
        return {
          panel,
          read(flag) {
            const body = text.value.replace(/\r\n?/gu, "\n").trim();
            if (!body) flag("說明不能只有空白。", text, !text.value.length);
            return { text: body };
          }
        };
      },
      trigger(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const trigger = creatureTextInput(`uc-trigger-${index}`, value?.trigger || "", CREATURE_LIMITS.trigger);
        const response = creatureTextInput(`uc-response-${index}`, value?.response || "", CREATURE_LIMITS.response, { multiline: true });
        panel.append(field("觸發", trigger, CREATURE_LIMITS.trigger, { tips: true }), field("回應", response, CREATURE_LIMITS.response, { tips: true }));
        return {
          panel,
          read(flag) {
            const result = { trigger: trigger.value.trim(), response: response.value.replace(/\r\n?/gu, "\n").trim() };
            if (!result.trigger) flag("觸發不能只有空白。", trigger, !trigger.value.length);
            if (!result.response) flag("回應不能只有空白。", response, !response.value.length);
            return result;
          }
        };
      }
    };

    function createEntrySection(key, list) {
      const definition = CREATURE_SECTIONS[key];
      const node = element("section", "user-content-section user-creature-section");
      node.dataset.creatureSection = key;
      const head = element("div", "user-content-section__head");
      const count = element("span", "user-content-counter");
      head.append(element(key === "legendary" ? "h4" : "h3", "user-content-section__title", definition.label), count);
      const listNode = element("div", "user-content-list");
      const add = smallButton("user-content-add", `＋${definition.label}`);
      const tools = element("div", "user-content-tools");
      tools.append(add, element("span", "user-content-note", `最多 ${definition.max} 項`));
      node.append(head, listNode, tools);
      const section = { key, node, list: listNode, rows: [], add, count };
      sections[key] = section;
      section.sync = () => {
        add.disabled = section.rows.length >= definition.max;
        count.textContent = section.rows.length ? `${section.rows.length}／${definition.max}` : "";
        section.rows.forEach((row, rowIndex) => {
          row.up.disabled = rowIndex === 0;
          row.down.disabled = rowIndex === section.rows.length - 1;
        });
      };
      add.addEventListener("click", () => {
        const row = createEntryRow(section, null, true);
        row.name.focus();
        syncReferences();
        schedulePreview();
      });
      (list || []).forEach(entry => createEntryRow(section, entry, false));
      section.sync();
      return section;
    }

    function createEntryRow(section, value, open) {
      const index = nextIndex();
      const id = value?.id || `e${++entrySeq}`;
      const kinds = CREATURE_SECTIONS[section.key].kinds;
      const startKind = value ? creatureEntryKind(value) : CREATURE_DEFAULT_KIND[section.key];
      const details = element("details", "user-subclass-feature user-creature-entry");
      details.open = open;
      details.dataset.entryId = id;
      const summary = element("summary");
      const sum = element("div", "user-creature-entry__sum");
      const title = element("span", "user-subclass-feature__title");
      const tools = element("span", "user-subclass-feature__tools");
      const up = smallButton("user-content-icon-button", "↑", "上移這一項");
      const down = smallButton("user-content-icon-button", "↓", "下移這一項");
      const remove = smallButton("user-content-item__remove", "刪除", "刪除這一項");
      tools.append(up, down, remove);
      const line = element("p", "user-creature-entry__line");
      sum.append(title, tools, line);
      summary.appendChild(sum);
      const body = element("div", "user-subclass-feature__body");
      const name = textInput(`uc-entry-name-${index}`, value?.name || "", CREATURE_LIMITS.entryName);
      const uses = section.key === "legendary" ? null : selectInput(`uc-entry-uses-${index}`, CREATURE_USES, usesValue(value?.uses));
      const headGrid = grid("user-creature-grid--2", field("名稱", name, CREATURE_LIMITS.entryName), ...(uses ? [labeled("使用次數", uses)] : []));
      const kindSwitch = element("div", "user-creature-kinds");
      kindSwitch.setAttribute("role", "group");
      kindSwitch.setAttribute("aria-label", "種類");
      const row = { id, details, title, line, up, down, remove, name, uses, kind: startKind, editors: {}, extras: extrasOf(value, CREATURE_ENTRY_KEYS) };
      const kindButtons = kinds.map(kind => {
        const button = smallButton("", CREATURE_ENTRY_KINDS[kind]);
        button.dataset.kind = kind;
        button.addEventListener("click", () => setKind(kind));
        kindSwitch.appendChild(button);
        return button;
      });
      body.append(headGrid, ...(kinds.length > 1 ? [kindSwitch] : []));
      kinds.forEach(kind => {
        const editor = kindEditors[kind](row, kind === startKind ? value : null, index);
        row.editors[kind] = editor;
        body.appendChild(editor.panel);
      });
      function setKind(kind) {
        row.kind = kind;
        kindButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.kind === kind)));
        Object.entries(row.editors).forEach(([key, editor]) => { editor.panel.hidden = key !== kind; });
        row.syncTitle();
        syncReferences();
        schedulePreview();
      }
      row.refreshReferences = () => Object.values(row.editors).forEach(editor => editor.refresh?.());
      row.syncTitle = () => {
        const text = name.value.trim() || row.editors[row.kind]?.defaultName?.() || "";
        title.replaceChildren(text ? document.createTextNode(text) : element("small", "", "（還沒取名）"));
        const usesLabel = uses?.value ? CREATURE_USES.find(([key]) => key === uses.value)?.[1] : "";
        title.appendChild(element("small", "", ` ${CREATURE_ENTRY_KINDS[row.kind]}${usesLabel ? `・${usesLabel}` : ""}`));
      };
      row.read = (flag, strict) => {
        const entryName = name.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim() || row.editors[row.kind]?.defaultName?.() || "";
        if (!entryName) {
          if (strict) flag("名稱不能只有空白。", name, !name.value.length);
        }
        const entry = { id, name: entryName || "（還沒取名）", ...row.extras };
        const usesData = usesFromValue(uses?.value);
        if (usesData) entry.uses = usesData;
        Object.assign(entry, row.editors[row.kind].read(strict ? flag : () => {}));
        return entry;
      };
      name.addEventListener("input", () => { row.syncTitle(); syncReferences(); });
      uses?.addEventListener("change", row.syncTitle);
      const move = offset => event => {
        event.preventDefault();
        const position = section.rows.indexOf(row);
        const target = position + offset;
        if (position < 0 || target < 0 || target >= section.rows.length) return;
        section.rows.splice(position, 1);
        section.rows.splice(target, 0, row);
        section.list.insertBefore(details, offset < 0 ? section.rows[target + 1].details : section.rows[target - 1].details.nextSibling);
        section.sync();
        schedulePreview();
        (offset < 0 ? up : down).focus();
      };
      up.addEventListener("click", move(-1));
      down.addEventListener("click", move(1));
      remove.addEventListener("click", event => {
        event.preventDefault();
        section.rows = section.rows.filter(item => item !== row);
        details.remove();
        section.sync();
        syncReferences();
        schedulePreview();
        (section.rows[0]?.details.querySelector("summary") || section.add).focus();
      });
      // 點開條目：預覽捲到那一段並框一下。
      details.addEventListener("toggle", () => { if (details.open) focusPreviewEntry(id); });
      details.append(summary, body);
      section.list.appendChild(details);
      section.rows.push(row);
      setKind(startKind);
      section.sync();
      return row;
    }

    ["traits", "actions", "bonusActions", "reactions"].forEach(key => content.appendChild(createEntrySection(key, draft[key]).node));

    // 傳奇動作、巢穴（選填）
    const legend = element("details", "user-content-box user-creature-legend");
    legend.open = Boolean(draft.legendary || draft.lair);
    legend.appendChild(element("summary", "", "傳奇動作、巢穴（選填）"));
    fields.legendUses = selectInput("uc-legend-uses", Array.from({ length: CREATURE_LIMITS.legendaryUses }, (_, i) => [String(i + 1), String(i + 1)]), String(draft.legendary?.uses || 3));
    fields.legendLair = selectInput("uc-legend-lair", [["", "一樣"], ...Array.from({ length: CREATURE_LIMITS.legendaryLair }, (_, i) => [String(i + 1), String(i + 1)])], String(draft.legendary?.lair || ""));
    const legendSection = createEntrySection("legendary", draft.legendary?.actions);
    fields.lairText = creatureTextInput("uc-lair-text", draft.lair?.text || "", CREATURE_LIMITS.lairText, { multiline: true });
    const lairLists = {};
    function lairList(key, labelText, items) {
      const holder = element("div", "user-creature-lair");
      const listNode = element("div", "user-creature-rows");
      const add = smallButton("user-content-add", `＋${labelText}`);
      const tools = element("div", "user-content-tools");
      tools.append(add, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.lairItems} 項`));
      holder.append(element("span", "user-creature-label", labelText), listNode, tools);
      const rows = [];
      const sync = () => { add.disabled = rows.length >= CREATURE_LIMITS.lairItems; };
      function addItem(item = null) {
        const index = nextIndex();
        const itemBox = element("div", "user-creature-lair__item");
        const name = textInput(`uc-lair-${key}-name-${index}`, item?.name || "", CREATURE_LIMITS.entryName);
        const text = creatureTextInput(`uc-lair-${key}-text-${index}`, item?.text || "", CREATURE_LIMITS.lairItemText, { multiline: true });
        const remove = smallButton("user-content-item__remove", "刪除", `刪除這項${labelText}`);
        itemBox.append(field("名稱", name, CREATURE_LIMITS.entryName), field("說明", text, CREATURE_LIMITS.lairItemText, { tips: true }), remove);
        const entry = { itemBox, name, text };
        remove.addEventListener("click", () => { rows.splice(rows.indexOf(entry), 1); itemBox.remove(); sync(); schedulePreview(); add.focus(); });
        rows.push(entry);
        listNode.appendChild(itemBox);
        sync();
        return entry;
      }
      add.addEventListener("click", () => { addItem().name.focus(); schedulePreview(); });
      (items || []).forEach(item => addItem(item));
      lairLists[key] = {
        read(flag, strict) {
          return rows.map(row => {
            const itemName = row.name.value.trim();
            const itemText = row.text.value.replace(/\r\n?/gu, "\n").trim();
            if (strict && !itemName) flag("名稱不能只有空白。", row.name, !row.name.value.length);
            if (strict && !itemText) flag("說明不能只有空白。", row.text, !row.text.value.length);
            return { name: itemName || "（還沒取名）", text: itemText };
          });
        }
      };
      return holder;
    }
    legend.append(subhead("傳奇動作"),
      grid("user-creature-grid--2", labeled("每輪次數", fields.legendUses), labeled("在巢穴中的次數", fields.legendLair)),
      element("p", "user-content-note", "開頭那段說明（在另一個生物的回合結束後……）由網站產生；沒有傳奇動作條目時這兩個次數不用填。"),
      legendSection.node,
      subhead("巢穴"),
      field("巢穴描述", fields.lairText, CREATURE_LIMITS.lairText, { tips: true }),
      lairList("actions", "巢穴動作", draft.lair?.actions?.list),
      lairList("effects", "區域效應", draft.lair?.effects?.list));
    content.appendChild(legend);

    const totals = element("p", "user-content-counter user-content-totals user-creature-totals");
    content.appendChild(totals);
    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個生物");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmCreatureDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const workState = createWorkStateEditor(existing?.workState);
    content.insertBefore(workState.box, deleteButton || null);
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    // 初值
    Object.entries(draft.senses || {}).forEach(([sense, feet]) => addSenseRow(sense, feet));
    syncHover();
    syncReferences();

    // ── 自動算的數字、合計、改名提醒 ──
    function syncAuto() {
      const dex = intValue(fields.abilities.dex, 10);
      if (!initiativeEdited) fields.initiative.value = String(Math.min(20, Math.max(-10, abilityMod(dex))));
      initiativeField.hidden = shared.input.checked;
      const { amount: hp, error } = readAmount(fields.hp, "value");
      const average = creatureDiceAverage(hp.dice);
      hpNote.textContent = error ? "請填數字、公式或骰式" : Number.isFinite(average) ? `平均 ${average}（自動算）` :
        typeof hp.value === "number" ? "固定生命值" : "依施法時的數值計算";
      const xp = creatureLabels().XP_BY_CR?.[fields.cr.value];
      xpOut.textContent = noCr() ? "0 XP／同施法者" : `${String(xp).replace(/\B(?=(\d{3})+(?!\d))/gu, ",")}／+${catalog.proficiencyBonus(fields.cr.value)}`;
      xpNote.hidden = noCr();
      ABILITIES.forEach(([id]) => {
        const score = intValue(fields.abilities[id], 10);
        const save = fields.saves[id];
        save.mod.textContent = `調整值 ${signedText(abilityMod(score))}`;
        save.value.hidden = !save.check.checked;
      });
      syncPassive();
      const used = Array.from(content.querySelectorAll("[data-creature-text]"), input => input.value.trim().length).reduce((a, b) => a + b, 0);
      totals.textContent = `文字合計 ${used}／${CREATURE_LIMITS.total}`;
      totals.classList.toggle("user-content-counter--full", used > CREATURE_LIMITS.total);
      const newName = fields.name.value.trim();
      const references = base && newName !== base.name ? creatureNameReferences(base.name, { exceptId: base.id }) : [];
      renameWarning.hidden = !references.length;
      renameWarning.textContent = references.length ? `⚠ 改名後，${references.join("、")}說明裡的 {${base.name}} 會失效，變成普通文字。` : "";
    }
    ABILITIES.forEach(([id]) => {
      fields.saves[id].check.addEventListener("change", () => {
        const save = fields.saves[id];
        if (save.check.checked && save.value.value.trim() === "") save.value.value = String(proficientBonus(fields.abilities[id]));
        if (!save.check.checked) clearFieldError(save.value);
        syncAuto();
      });
    });

    // ── 讀表單：strict 時檢查並標錯誤，回傳內容庫形狀的生物（或 false）；不 strict 時盡量畫得出來（預覽用） ──
    function readCreature(strict, flag = () => {}) {
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      const creature = { id: existing?.id || "user-creature-preview0", name: name || "（還沒取名）", ...extrasOf(existing, CREATURE_KEYS) };
      if (strict) {
        if (!name) flag("名稱不能只有空白。", fields.name, !fields.name.value.length);
        else {
          const problem = creatureNameProblem(name, existing?.id || "");
          if (problem) flag(problem, fields.name);
        }
      }
      const self = stripControls(fields.self.value).trim();
      if (self) {
        if (strict && /[{}]/u.test(self)) flag("簡稱不能有大括號。", fields.self);
        creature.self = self;
      }
      const nameEn = stripControls(fields.nameEn.value).trim();
      if (nameEn) creature.nameEn = nameEn;
      const intro = stripControls(fields.intro.value).trim();
      if (strict && fields.intro.value.length > CREATURE_LIMITS.intro) flag(`怪物介紹不可超過 ${CREATURE_LIMITS.intro} 字。`, fields.intro);
      if (intro) creature.intro = intro;
      Object.assign(creature, { size: fields.size.value, type: fields.type.value, alignment: fields.alignment.value, cr: fields.cr.value });
      creature.ac = readNumber(fields.ac, "ac", flag);
      creature.initiative = shared.input.checked ? "shared" : intValue(fields.initiative, strict ? NaN : 0);
      if (strict && !shared.input.checked && !isInt(creature.initiative, -10, 20)) flag("先攻請填 −10～+20。", fields.initiative);
      const { amount: hp, error } = readAmount(fields.hp, "value");
      if (error) flag(error, fields.hp);
      creature.hp = error ? { dice: "1d8" } : hp;
      creature.speed = {};
      CREATURE_SPEEDS.forEach(mode => {
        const input = fields.speed[mode];
        if (input.value.trim() === "" && mode !== "walk") return;
        const feet = input.value.trim() === "" ? 0 : intValue(input, NaN);
        if (strict && !isCreatureFeet(feet, mode === "walk" ? 0 : 5)) flag(`${creatureLabels().SPEED?.[mode] || mode}速度請填 ${mode === "walk" ? 0 : 5}～300 呎（5 的倍數）。`, input);
        if (Number.isFinite(feet) && (mode === "walk" || feet > 0)) creature.speed[mode] = feet;
      });
      if (creature.speed.fly && fields.hover.input.checked) creature.speed.hover = true;
      creature.abilities = Object.fromEntries(ABILITIES.map(([id, label]) => {
        const score = intValue(fields.abilities[id], strict ? NaN : 10);
        if (strict && !isInt(score, 1, 30)) flag(`${label}請填 1～30。`, fields.abilities[id]);
        return [id, score];
      }));
      const saves = {};
      ABILITIES.forEach(([id]) => {
        const save = fields.saves[id];
        if (!save.check.checked) return;
        saves[id] = readNumber(save.value, "bonus", flag);
      });
      if (Object.keys(saves).length) creature.saves = saves;
      if (skillRows.length) {
        creature.skills = skillRows.map(row => ({ skill: row.skill.value, bonus: readNumber(row.bonus, "bonus", flag) }));
        if (strict && new Set(creature.skills.map(item => item.skill)).size !== creature.skills.length) flag("同一個技能只能列一次。", skillRows[skillRows.length - 1].skill);
      }
      Object.keys(CREATURE_DEFENSES).forEach(key => { const list = chipLines[key].get(); if (list.length) creature[key] = list; });
      if (senseRows.length) {
        creature.senses = {};
        senseRows.forEach(row => {
          const feet = intValue(row.feet, strict ? NaN : 60);
          if (strict && !isCreatureFeet(feet)) flag("感官距離請填 5～300 呎（5 的倍數）。", row.feet);
          if (strict && creature.senses[row.sense.value] !== undefined) flag("同一種感官只能列一次。", row.sense);
          creature.senses[row.sense.value] = feet;
        });
      }
      creature.passivePerception = readNumber(fields.passive, "passive", flag);
      const speaks = chipLines.speaks.get();
      const understands = chipLines.understands.get();
      const telepathy = fields.telepathy.value.trim() === "" ? null : intValue(fields.telepathy, NaN);
      if (strict && telepathy !== null && !isCreatureFeet(telepathy, 5, 1000)) flag("心靈感應請填 5～1000 呎（5 的倍數）。", fields.telepathy);
      if (speaks.length || understands.length || telepathy) {
        creature.languages = { ...(speaks.length ? { speaks } : {}), ...(understands.length ? { understands } : {}), ...(Number.isFinite(telepathy) && telepathy ? { telepathy } : {}) };
      }
      ["traits", "actions", "bonusActions", "reactions"].forEach(key => {
        if (sections[key].rows.length) creature[key] = sections[key].rows.map(row => row.read(flag, strict));
      });
      if (legendSection.rows.length) {
        creature.legendary = { uses: Number(fields.legendUses.value), ...(fields.legendLair.value ? { lair: Number(fields.legendLair.value) } : {}),
          actions: legendSection.rows.map(row => row.read(flag, strict)) };
      }
      const lairText = fields.lairText.value.replace(/\r\n?/gu, "\n").trim();
      const lairActions = lairLists.actions.read(flag, strict);
      const lairEffects = lairLists.effects.read(flag, strict);
      if (lairText || lairActions.length || lairEffects.length) {
        creature.lair = { ...(lairText ? { text: lairText } : {}), ...(lairActions.length ? { actions: { list: lairActions } } : {}), ...(lairEffects.length ? { effects: { list: lairEffects } } : {}) };
      }
      if (entrySeq > 0) creature.entrySeq = entrySeq;
      if (strict) {
        const used = creatureTextTotal(creature);
        const first = content.querySelector("[data-creature-text]");
        if (used > CREATURE_LIMITS.total && first) flag(`文字合計已達 ${CREATURE_LIMITS.total} 字（目前 ${used} 字），請縮短說明。`, first);
      }
      return formulas.save(creature);
    }

    // ── 預覽 ──
    const previewVisible = () => getComputedStyle(preview).display !== "none";
    function renderPreview() {
      globalScope.clearTimeout(previewTimer);
      previewTimer = 0;
      syncAuto();
      let card = null;
      try { card = toCreatureCard(readCreature(false)); } catch (_error) { card = null; }
      syncFormulaInputs(card);
      previewTitle.textContent = fields.name.value.trim() || "（還沒取名）";
      const trial = card?.formulas?.length ? formulas.context().values : null;
      const html = card ? catalog.renderCard(card, trial) : null;
      // 資料卡由 bestiary.js 從結構產生（玩家的文字已跳脫）。
      if (html) previewCard.innerHTML = html;
      else previewCard.textContent = "資料卡無法預覽，請先修正有標示的欄位。";
      Object.values(sections).forEach(section => section.rows.forEach(row => {
        const entryHtml = card ? catalog.renderEntry(card, row.id, trial) : null;
        const holder = document.createElement("div");
        holder.innerHTML = entryHtml || "";
        holder.querySelector("p > strong")?.remove();
        row.line.textContent = holder.textContent.trim();
      }));
    }
    function schedulePreview() {
      if (previewTimer) return;
      previewTimer = globalScope.setTimeout(renderPreview, 120);
    }
    function focusPreviewEntry(entryId) {
      if (previewTimer) renderPreview();
      if (!previewVisible()) return;
      const paragraph = previewCard.querySelector(`[data-bestiary-entry="${CSS.escape(entryId)}"]`);
      if (!paragraph) return;
      preview.scrollTop += paragraph.getBoundingClientRect().top - preview.getBoundingClientRect().top - 40;
      previewCard.querySelectorAll(".user-creature-preview__focus").forEach(item => item.classList.remove("user-creature-preview__focus"));
      paragraph.classList.add("user-creature-preview__focus");
    }
    ["input", "change"].forEach(type => content.addEventListener(type, schedulePreview));

    // 從怪物資料複製：挑一隻（只列怪物資料），轉成欄位後換一個新的編輯視窗（編號照舊）。
    copyButton.addEventListener("click", async () => {
      if (snapshot() !== initialSnapshot || existing) {
        const decision = await globalScope.AppDialog.requestDecision({
          title: "要取代目前的內容嗎？", message: "複製會用那隻怪物的欄位換掉這裡現在的內容。", trigger: copyButton,
          actions: [{ label: "取消", value: false }, { label: "確認取代", intent: "danger", value: true }]
        });
        if (decision !== true) return;
      }
      const chosen = await globalScope.BestiaryViewer?.openPicker?.({ title: "從怪物資料複製", trigger: copyButton, eligible: row => !row.user,
        chooseLabel: "複製", cardChooseLabel: "複製這隻" });
      if (typeof chosen !== "string" || !chosen) return;
      try { await catalog.load(); } catch (_error) { return; }
      const srd = catalog.get(chosen);
      if (!srd) return;
      const { draft: copied, notes } = creatureDraftFromSrd(srd);
      dialogControls?.close({ copy: copied, notes, from: srd.name });
    });

    const snapshot = () => JSON.stringify([Object.values(sections).map(section => section.rows.map(row => [row.id, row.kind])),
      Object.fromEntries(Object.entries(chipLines).map(([key, line]) => [key, line.get()])),
      Array.from(content.querySelectorAll(":is(input, select, textarea):not([data-formula-trial])"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = template ? "" : snapshot();

    // 錯誤：照其他編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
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
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      content.querySelectorAll(".user-subclass-feature[data-invalid]").forEach(item => item.removeAttribute("data-invalid"));
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      if (event.target?.getAttribute?.("aria-invalid") === "true") clearFieldError(event.target);
    }));
    function showErrors(errors) {
      clearErrors();
      const actions = wrap.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      if (wrap.dataset.tab !== "edit") tabButtons[0].click();
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        input.closest(".user-creature-legend")?.setAttribute("open", "");
        const details = input.closest(".user-subclass-feature");
        if (details) {
          details.open = true;
          details.dataset.invalid = "true";
        }
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else if (fieldMessages.has(input)) {
          setFieldMessage(input, message, "error");
        } else {
          input.title = message;
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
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
      const creature = readCreature(true, flag);
      if (errors.length) return showErrors(errors);
      if (!existing) creature.id = createCreatureId();
      return normalizeCreature(creature) || fail("生物資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (creatures = session.state.creatures || []) => {
      if (!base) return null;
      const stored = creatures.find(item => item.id === base.id);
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
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個生物剛在其他分頁刪除了" : "這個生物剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存生物」時會再詢問你要放棄這裡的修改，還是${deleted ? "重新儲存" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
      copyButton.disabled = unreadable || !dataReady;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個生物已在其他分頁刪除，要怎麼處理？" : "這個生物已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄這次修改：關掉這個視窗，不留下這個生物。\n重新儲存：用這裡的內容重新儲存。\n\n按 ✕ 回到編輯。`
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
    renderPreview();
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創生物" : "新增自創生物",
        variant: "user-creature-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(wrap);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存生物",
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
            return fail(creatureWriteFailureMessage({ reason }));
          };
          if (session.libraryStatus !== "ok") return refuse(session.libraryStatus);
          const creature = readDraft();
          if (!creature || !workState.apply(creature, () => tabButtons[0].click())) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.creatures);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshCreatureViews();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitCreature(creature, { expectedRevision });
          if (!written.ok) return session.libraryStatus !== "ok" ? refuse(session.libraryStatus) : fail(creatureWriteFailureMessage(written));
          if (!existing) globalScope.AppDialog.notify(`已儲存「${creature.name}」。可在「怪物資料」搜尋這隻生物。`, { tone: "success" });
          return true;
        }
      });
    } finally {
      globalScope.clearTimeout(previewTimer);
      closeNameTips();
      if (session.activeEditor === editorHandle) session.activeEditor = null;
    }
    if (outcome?.copy) return openCreatureEditor(creatureId, trigger, { template: { ...outcome.copy, ...(existing ? { id: existing.id } : {}) }, copyNotes: outcome.notes, copiedFrom: outcome.from });
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時清掉目前角色的異獸夥伴（21.29 第 20 項）；說明裡的 {名稱} 不改（之後照原文顯示），書籤留著不顯示。
      const usedAsCompanion = creatureInUse(existing.id);
      const druidUse = creatureDruidUse(existing.id);
      const removed = await commitCreature(existing, { remove: true });
      if (removed.ok) {
        // 德魯伊的已知形態（5e）：比照異獸夥伴拿掉；正變成它時一起解除，不退次數。
        if (druidUse.known || druidUse.current) {
          const tabletop = globalScope.TabletopMode;
          tabletop?.commitDruidOperation?.("forget", { key: existing.id }, tabletop.getDruidContext().token);
        }
        if (usedAsCompanion) {
          companionInput().value = "";
          globalScope.syncBeastCompanionBlocks?.();
          globalScope.updateClassFeatureChoiceReminder?.();
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創生物「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(creatureWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  return Object.freeze({ creatureUsageText, creatureDraftFromSrd, openCreatureEditor });
};
