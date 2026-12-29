(function attachTransformation(globalScope) {
  "use strict";

  const DRUID = "druid-wild-shape";
  const DRUID_NAME = "荒野形態";
  const GROUPS = ["armor", "main", "off", "other"];
  const TYPES = ["aberration", "beast", "celestial", "construct", "dragon", "elemental", "fey", "fiend",
    "giant", "humanoid", "monstrosity", "ooze", "plant", "undead"];
  const CRS = ["0", "1/8", "1/4", "1/2", ...Array.from({ length: 30 }, (_, index) => String(index + 1))];
  const MODES = { action: "動作", bonus: "附贈動作", reaction: "反應", free: "無需動作" };
  const catalog = () => globalScope.BestiaryCatalog;
  const api = () => globalScope.TabletopMode;
  const dialog = () => globalScope.AppDialog;
  const isFeatureId = value => typeof value === "string" && /^user-(?:cl|sc)-[a-z0-9]{8}-f[1-9][0-9]{0,2}$/u.test(value);
  const isCreatureId = value => typeof value === "string" && (/^[a-z0-9][a-z0-9_-]{0,98}$/u.test(value) || catalog()?.isMMId(value));
  // MM 的生物 ID 本身就可達 100 字，與動作 ID 合併後仍要能存讀。
  function isMMUsageKey(value) {
    const index = value.indexOf(":");
    return index > 0 && catalog()?.isMMId(value.slice(0, index)) && /^[a-z0-9][a-z0-9_-]{0,98}$/u.test(value.slice(index + 1));
  }
  const plain = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
  const hasOnly = (value, keys) => plain(value) && Object.keys(value).every(key => keys.includes(key));
  const bounded = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const crNumber = value => {
    const [numerator, denominator = 1] = String(value).split("/");
    return Number(numerator) / Number(denominator);
  };

  function validFeatureName(name) {
    return typeof name === "string" && Boolean(name.trim()) && name.trim() !== DRUID_NAME;
  }

  function normalizeFeature(value, hasResource, name) {
    if (!validFeatureName(name) || !hasOnly(value, ["types", "maxCr", "known", "flight", "mode", "hours", "tempHp", "casting", "spend"])
        || !Array.isArray(value.types) || !value.types.length || new Set(value.types).size !== value.types.length
        || value.types.some(type => !TYPES.includes(type)) || !CRS.includes(value.maxCr)
        || !bounded(value.known, 1, 8) || !Object.hasOwn(MODES, value.mode)
        || !bounded(value.hours, 1, 24) || !bounded(value.tempHp, 0, 99)
        || !["flight", "casting", "spend"].every(key => typeof value[key] === "boolean")
        || (value.spend && !hasResource)) return null;
    return { ...value, types: TYPES.filter(type => value.types.includes(type)) };
  }

  function normalizeBoost(value) {
    if (!hasOnly(value, ["target", "maxCr"]) || !CRS.includes(value.maxCr)
        || (value.target !== "all" && value.target !== DRUID && !isFeatureId(value.target))) return null;
    return { target: value.target, maxCr: value.maxCr };
  }

  function normalizeState(value) {
    if (!hasOnly(value, ["known", "active", "used"]) || !plain(value.known) || Object.keys(value.known).length > 120) return null;
    const known = {};
    for (const [key, forms] of Object.entries(value.known)) {
      if (!isFeatureId(key) || !Array.isArray(forms) || forms.length > 8 || new Set(forms).size !== forms.length
          || !forms.every(isCreatureId)) return null;
      if (forms.length) known[key] = [...forms];
    }
    const state = { known };
    if (value.used !== undefined) {
      if (!plain(value.used) || Object.keys(value.used).length > 120) return null;
      const used = {};
      for (const [key, entries] of Object.entries(value.used)) {
        if (!isFeatureId(key) || !Array.isArray(entries) || entries.length > 100 || new Set(entries).size !== entries.length
            || !entries.every(entry => typeof entry === "string" && (/^[a-z0-9][a-z0-9_-]{0,98}:[a-z0-9][a-z0-9_-]{0,98}$/u.test(entry)
              || isMMUsageKey(entry)))) return null;
        if (entries.length) used[key] = [...entries];
      }
      if (Object.keys(used).length) state.used = used;
    }
    const active = value.active;
    if (active === undefined) return state;
    if (!hasOnly(active, ["featureId", "formId", "equipment"])
        || !isFeatureId(active.featureId) || !isCreatureId(active.formId)
        || !hasOnly(active.equipment, GROUPS) || !GROUPS.every(group => ["wear", "merge", "drop"].includes(active.equipment[group]))) return null;
    return { ...state, active: { ...active, equipment: { ...active.equipment } } };
  }

  function candidate(row, profile, maxCr = Infinity) {
    return Boolean(row && !row.swarm && !row.summon
      && (Array.isArray(row.type) ? row.type.some(type => profile.types.includes(type)) : profile.types.includes(row.type))
      && (profile.flight || !row.fly) && crNumber(row.cr) <= maxCr);
  }

  function boosts(target, wear) {
    const seen = new Set();
    return (globalScope.Inventory?.entries?.() || []).flatMap(entry => {
      if (!entry.magic?.id || seen.has(entry.magic.id) || !globalScope.isMagicItemEntryActive?.(entry, { wildShape: wear })) return [];
      const item = globalScope.UserContent?.getTransformationItem?.(entry.magic.id);
      const boost = item?.transformationCr;
      if (!boost || (boost.target !== "all" && boost.target !== target)) return [];
      seen.add(entry.magic.id);
      return [{ value: crNumber(boost.maxCr), label: item.name }];
    });
  }

  function wearOf(equipment) {
    return Object.fromEntries(GROUPS.map(group => [group, equipment[group] === "wear"]));
  }

  const possibleWear = () => Object.fromEntries(GROUPS.map(group => [group, true]));

  function maxCr(profile, wear) {
    return Math.max(crNumber(profile.maxCr), ...boosts(profile.featureId, wear).map(source => source.value));
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function input(type, value) {
    const control = node("input");
    control.type = type;
    control.dataset.stateTransient = "true";
    if (type === "checkbox") control.checked = Boolean(value);
    else control.value = value;
    return control;
  }

  function select(rows, value) {
    const control = node("select");
    control.dataset.stateTransient = "true";
    control.append(...rows.map(([id, label]) => new Option(label, id)));
    control.value = value;
    return control;
  }

  function label(name, control) {
    const field = node("label", name, "druid-field");
    field.append(control);
    return field;
  }

  function checkbox(name, control) {
    const field = node("label", "", "druid-check");
    field.append(control, document.createTextNode(name));
    return field;
  }

  function editor(value = {}) {
    const box = node("fieldset", "", "user-content-revised");
    box.append(node("legend", "變身能力"));
    const enabled = input("checkbox", Boolean(value.types));
    const fields = node("div", "", "druid-advanced__body");
    const types = TYPES.map(type => [type, input("checkbox", value.types?.includes(type))]);
    const typeGroup = node("fieldset");
    typeGroup.append(node("legend", "可選生物類型"), ...types.map(([type, control]) =>
      checkbox(catalog()?.labels.TYPE[type] || type, control)));
    const cr = select(CRS.map(item => [item, item]), value.maxCr ?? "2");
    const known = input("number", value.known ?? 4);
    const hours = input("number", value.hours ?? 1);
    const tempHp = input("number", value.tempHp ?? 0);
    const mode = select(Object.entries(MODES), value.mode || "bonus");
    const flight = input("checkbox", value.flight);
    const casting = input("checkbox", value.casting);
    const spend = input("checkbox", value.spend);
    const error = node("p", "", "user-content-field-message");
    error.dataset.kind = "error";
    error.setAttribute("role", "alert");
    error.hidden = true;
    [[known, 1, 8], [hours, 1, 24], [tempHp, 0, 99]].forEach(([control, min, max]) => {
      control.min = min;
      control.max = max;
    });
    fields.append(typeGroup, label("基礎 CR 上限", cr), label("已知形態上限", known), label("啟動時機", mode),
      label("持續時間（小時）", hours), label("獲得臨時 HP", tempHp), checkbox("允許有飛行速度的形態", flight),
      checkbox("變身期間可以施法", casting), checkbox("變身時消耗本能力的 1 次或 1 點資源", spend));
    const sync = () => { fields.hidden = !enabled.checked; };
    enabled.addEventListener("change", sync);
    box.append(checkbox("設定為變身能力（使用能力名稱）", enabled), fields, error);
    sync();
    const describe = () => {
      if (!enabled.checked) return "";
      const count = types.filter(([, control]) => control.checked).length;
      return count ? `${count} 種生物類型，最高 CR ${cr.value}` : "待選擇生物類型";
    };
    return { box, error, describe, read(flag, resource, nameField) {
      error.hidden = true;
      error.textContent = "";
      if (!enabled.checked) return undefined;
      if (!validFeatureName(nameField.value)) {
        flag("請為自創變身填寫名稱，並使用與「荒野形態」不同的名稱。", nameField);
        return null;
      }
      const result = normalizeFeature({ types: types.filter(([, control]) => control.checked).map(([type]) => type),
        maxCr: cr.value, known: known.valueAsNumber, mode: mode.value, hours: hours.valueAsNumber,
        tempHp: tempHp.valueAsNumber, flight: flight.checked, casting: casting.checked, spend: spend.checked }, Boolean(resource), nameField.value);
      if (!result) flag(spend.checked && !resource ? "變身消耗需要先設定本能力的使用次數。" : "請檢查變身的類型、形態上限、時限及臨時 HP。", enabled);
      return result;
    } };
  }

  function itemEditor(value) {
    const box = node("fieldset");
    box.append(node("legend", "提高變身 CR 上限"));
    const choices = [["", "無效果"], ["all", "全部變身能力"], [DRUID, "荒野形態"],
      ...(globalScope.UserContent?.getTransformationTargets?.() || [])];
    if (value && !choices.some(([id]) => id === value.target)) choices.push([value.target, "找不到原本指定的能力"]);
    const target = select(choices, value?.target ?? "");
    const cr = select(CRS.map(item => [item, item]), value?.maxCr ?? "4");
    box.append(label("適用的變身能力", target), label("提高到 CR", cr));
    const sync = () => { cr.disabled = !target.value; };
    target.addEventListener("change", sync);
    sync();
    return { box, read: () => target.value ? normalizeBoost({ target: target.value, maxCr: cr.value }) : undefined };
  }

  function button(text, handler, disabled = false) {
    const result = node("button", text, "tabletop-compact-button");
    result.type = "button";
    result.disabled = disabled;
    result.addEventListener("click", () => handler(result));
    return result;
  }

  function report(result) {
    if (!result.ok) dialog()?.notify(result.message, { tone: "error" });
    return result.ok;
  }

  async function pickForm(context, trigger, knownOnly) {
    const cap = maxCr(context.profile, possibleWear());
    const id = await globalScope.BestiaryViewer.openPicker({
      trigger, tabletop: true, title: knownOnly ? context.profile.name : "選擇已知形態",
      banner: node("span", `CR 上限 ${globalScope.formatCrNumber?.(cap) ?? cap}`),
      eligible: row => candidate(row, context.profile, cap)
        && (knownOnly ? context.known.includes(row.id) : !context.known.includes(row.id))
    });
    return typeof id === "string" ? id : "";
  }

  async function open(featureId, trigger) {
    const context = api().getTransformationContext(featureId);
    if (!context || globalScope.SHARE_MODE === true) return false;
    const id = await pickForm(context, trigger, true);
    if (!id) return false;
    const row = catalog().getRowForTabletop(id);
    if (!row) return report({ ok: false, message: "找不到形態資料，請重新選擇。" });
    if (!catalog().getTabletopViewForPlay(id)) {
      try { await catalog().load(); }
      catch { return report({ ok: false, message: "怪物資料載入失敗，可以重新選擇形態再試一次。" }); }
    }
    const content = node("div", "", "druid-operation");
    const fields = {};
    const groupNames = { armor: "護甲", main: "主手", off: "副手", other: "其他物品" };
    content.append(node("p", `${MODES[context.profile.mode]}・最多 ${context.profile.hours} 小時`));
    for (const group of GROUPS) {
      fields[group] = select([["merge", "融入"], ["wear", "穿戴"], ["drop", "掉落"]], context.active?.equipment[group] || "merge");
      content.append(label(groupNames[group], fields[group]));
    }
    const keepHp = input("checkbox", false);
    if (context.profile.tempHp) content.append(checkbox("保留目前的臨時 HP", keepHp));
    const error = node("p", "", "druid-error");
    error.setAttribute("role", "alert");
    content.append(error);
    return dialog().showContent({ title: `變成${row.name}`, trigger, content, confirmLabel: "變身", cancelLabel: "取消",
      resolveConfirm() {
        const equipment = Object.fromEntries(Object.entries(fields).map(([group, control]) => [group, control.value]));
        const result = api().commitTransformation(featureId, { formId: id, equipment, keepHp: keepHp.checked });
        if (!result.ok) { error.textContent = result.message; return false; }
        return true;
      } });
  }

  async function manage(featureId, trigger) {
    const context = api().getTransformationContext(featureId);
    if (!context || globalScope.SHARE_MODE === true) return;
    const content = node("div", "", "druid-operation");
    const known = [...context.known];
    const headerNote = node("p", "", "dialog-header-note");
    headerNote.setAttribute("aria-live", "polite");
    const list = node("div");
    const draw = () => {
      headerNote.textContent = `已選 ${known.length}／${context.profile.known}`;
      list.replaceChildren(...known.map(id => {
        const row = node("p", catalog().getRowForTabletop(id)?.name || "找不到的生物");
        row.append(button("移除", () => { known.splice(known.indexOf(id), 1); draw(); }, context.active?.formId === id));
        return row;
      }));
      add.disabled = known.length >= context.profile.known;
    };
    const add = button("新增形態", async control => {
      const id = await pickForm({ ...context, known }, control, false);
      if (id && !known.includes(id) && known.length < context.profile.known) { known.push(id); draw(); }
    });
    const error = node("p", "", "druid-error");
    error.setAttribute("role", "alert");
    content.append(list, add, error);
    draw();
    return dialog().showContent({ title: `${context.profile.name}・已知形態`, headerNote, trigger, content, allowNested: true, confirmLabel: "儲存", cancelLabel: "取消",
      resolveConfirm() {
        const result = api().setTransformationKnown(featureId, known, context.known);
        if (!result.ok) { error.textContent = result.message; return false; }
        return true;
      } });
  }

  // 行動頁沿用變身／更換的單一入口；總覽才提供管理與解除，切頁後仍有摘要捷徑。
  function createActionArea(context, { overview = false, view } = {}) {
    const { profile, known, active, resource, incapacitated } = context;
    const status = [resource.text];
    if (incapacitated) status.push(node("span", "失能時無法變身。", "druid-card__warning"));
    else if (!known.length) status.push(node("span", "請先在總覽新增已知形態。", "druid-card__warning"));
    const change = button(active ? "更換形態" : "變身", trigger => open(profile.featureId, trigger),
      !resource.enough || !known.length || incapacitated);
    const secondary = [];
    // 總覽的「解除形態」在狀態卡右上角，下方只留次操作。
    const shifted = overview && Boolean(active);
    if (shifted) secondary.push({ button: change, status });
    if (overview) secondary.push({
      button: button(`已知形態 ${known.length}／${profile.known}`, trigger => manage(profile.featureId, trigger))
    });
    if (view) secondary.push({ button: view });
    return globalScope.createTabletopActionArea(shifted ? { secondary } : { primary: change, status, secondary });
  }

  function render(mount, panel) {
    const active = api().getActiveTransformation();
    const features = globalScope.UserContent?.getTransformationFeatures?.() || [];
    const visible = panel === "overview" ? features : features.filter(profile => profile.featureId === active?.featureId);
    mount.replaceChildren();
    for (const profile of visible) {
      const context = api().getTransformationContext(profile.featureId);
      const shifted = context.active;
      const row = shifted && catalog()?.getRowForTabletop(shifted.formId);
      const loaded = shifted && catalog()?.getTabletopViewForPlay(shifted.formId);
      const missingMM = shifted && !loaded && catalog()?.isMMId(shifted.formId);
      const section = node("section");
      const end = shifted && globalScope.SHARE_MODE !== true
        && button("解除形態", () => report(api().endTransformation(profile.featureId)));
      globalScope.createTabletopEffectCard(section, {
        tone: shifted ? loaded ? "benefit" : "warning" : "", tag: missingMM ? "暫停中" : shifted ? "生效中" : "",
        heading: [node("span", profile.name, "tabletop-eyebrow"), node("h3", shifted ? row?.name || "找不到的生物" : "原形")],
        end, endNote: panel === "overview" ? "立即恢復原形" : ""
      });
      if (shifted && !missingMM) section.append(node("p", `最長 ${profile.hours} 小時・${profile.casting ? "可以施法" : "不能施法（專注照常維持）"}`));
      if (shifted && !loaded) {
        section.append(node("p", row ? "形態資料尚未載入，暫時顯示原形數值。" : "找不到形態資料，暫時顯示原形數值。", "druid-card__warning"));
        if (row) section.append(button("重新載入形態資料", async () => {
          if (!await api().loadActiveTransformation()) dialog()?.notify("怪物資料載入失敗，可以再試一次。", { tone: "error" });
        }));
      }
      if (panel === "overview") {
        const cap = maxCr(profile, possibleWear());
        section.append(node("p", `CR 上限 ${globalScope.formatCrNumber?.(cap) ?? cap}`));
      }
      const resource = context.resource;
      if (resource.cost && resource.key) section.append(node("p", `剩 ${resource.remaining}／${resource.maximum}`));
      const view = row && button("資料卡", trigger => globalScope.BestiaryViewer.openCard(row.id, { trigger, tabletop: true }));
      if (panel === "overview" && globalScope.SHARE_MODE !== true) {
        section.append(createActionArea(context, { overview: true, view }));
      } else {
        if (globalScope.SHARE_MODE === true) section.append(node("p", context.known.map(id => catalog()?.getRowForTabletop(id)?.name || "找不到的生物").join("、")));
        if (view) section.append(view);
      }
      mount.append(section);
    }
    mount.hidden = !mount.childElementCount;
  }

  function appendFeatureControls(section, featureId) {
    const context = api()?.getTransformationContext(featureId);
    if (!context) return;
    const actions = node("div", "", "druid-button-row");
    if (globalScope.SHARE_MODE === true) {
      actions.append(node("p", context.known.map(id => catalog()?.getRowForTabletop(id)?.name || "找不到的生物").join("、")));
    } else {
      actions.append(button("管理已知形態", trigger => manage(featureId, trigger)));
    }
    if (actions.childElementCount) section.append(actions);
  }

  globalScope.Transformation = Object.freeze({
    DRUID, GROUPS, candidate, normalizeFeature, normalizeBoost, normalizeState, isMMUsageKey, crNumber, boosts, wearOf, possibleWear, maxCr,
    editor, itemEditor, open, manage, render, createActionArea, appendFeatureControls, modeLabel: mode => MODES[mode] || ""
  });
})(typeof window !== "undefined" ? window : globalThis);
