/**
 * 怪物資料查詢視窗（「資料查閱」的「怪物」，規劃 21.26、21.28）與書籤。
 * - 查閱清單讀 BestiaryCatalog.listForBrowse()（同步索引，含本機私人包的 MM），挑選預設讀 list()，玩家選用時可指定 tabletop；SRD 資料卡第一次打開時才 load() 完整資料。
 * - 搜尋（中文名、英文名、查閱分類）、排序（CR 低→高／CR 高→低／名稱；只看書籤時多「加入順序」）、篩選（類型、體型、CR 範圍，私人查閱可另篩棲地與寶藏）；
 *   控制項都標 data-state-transient，條件只記在這個模組（同一次開頁內記住，重新整理回到預設），不寫本機、不進存檔。
 * - 書籤存在裝置的一格 dnd.bestiaryBookmarks.v1（{ version: 1, ids: [新的在前] }，最多 500 筆），一律經 dndStorage；
 *   不進角色存檔、JSON、分享，也不在 APP_STORAGE_KEYS（清除紀錄不刪）；分享頁照常讀寫本機那一格（index.html 的裝置偏好例外）。
 *   讀不懂（格式不符、版本比程式新）時不寫入：☆ 停用並提示，絕不覆寫。資料找不到的 id（之後的自創生物）保留、不顯示。
 *   其他分頁改了書籤時聽 storage 事件、經 dndStorage 重讀。
 * - 挑選模式（openPicker，異獸之友用）：同一個視窗只列符合條件的生物，列尾是「選擇」，資料卡底部多「選擇這隻」。
 * - 嵌在原地的資料卡（createCardElement）：德魯伊荒野形態（已知形態的展開、「野獸資料」視窗）、職業頁的野獸浮層與法術頁的野獸按鈕共用；
 *   野獸跟著索引同步就有，法術內附的召喚卡由法術提供，其他怪物資料延遲載入後再畫。
 * - 資料卡裡的連結（decorateCard）：法術開法術詳情、狀態開狀態說明浮層、生物開那隻的資料卡；裝備對得到網站裝備才開裝備說明，對不到的換成純文字。
 * - 自訂生物（5c，BestiaryCatalog 的使用者層）：清單排在同一個 CR 組最後、名稱後「自創」標籤；有多種來源時可篩選 SRD、MM、自創；
 *   資料卡標題下寫「自創生物」，分享頁的 ☆ 停用（看的人的裝置上沒有這隻）。
 * - {生物名稱}（21.28 第 9 項）：資料卡底部的提示＋複製（分享頁不顯示）；linkCreatureNames(root) 把自訂內容說明裡認得的 {名稱} 換成可點開資料卡的名稱。
 * 名稱、說明等文字一律 textContent；資料卡 HTML 由 BestiaryCatalog.renderCard() 從結構產生（文字已跳脫）。
 */
(function attachBestiaryViewer(globalScope) {
  "use strict";

  const BOOKMARK_KEY = "dnd.bestiaryBookmarks.v1";
  const BOOKMARK_VERSION = 1;
  const BOOKMARK_LIMIT = 500;
  const FILTER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 4h18l-7 8.5V19l-4 2v-8.5L3 4Z"/></svg>';
  const SORTS = Object.freeze([["cr-asc", "CR 低→高"], ["cr-desc", "CR 高→低"], ["name", "名稱"]]);
  const ADDED_SORT = Object.freeze(["added", "加入順序"]);

  const catalog = () => globalScope.BestiaryCatalog;
  const storage = () => globalScope.dndStorage;
  const labels = () => catalog()?.labels || { SIZE: {}, TYPE: {}, XP_BY_CR: {} };
  const crValue = cr => String(cr).includes("/") ? String(cr).split("/").reduce((a, b) => Number(a) / Number(b)) : Number(cr);
  const crLabel = cr => cr === "none" ? "無 CR" : `CR ${cr}`;
  const thousands = value => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sizesOf = row => [].concat(row.size || []);
  const typesOf = row => [].concat(row.type || []);
  const sizeTypeText = row => `${sizesOf(row).map(size => labels().SIZE[size] || size).join("或")}${typesOf(row).map(type => labels().TYPE[type] || type).join("或")}`;
  // 名稱排序：中文筆畫；環境不支援筆畫排序時退回一般的中文排序。
  const nameCollator = (() => {
    try { return new Intl.Collator("zh-Hant-TW-u-co-stroke"); } catch (_error) { return new Intl.Collator("zh-Hant"); }
  })();

  function el(tagName, className = "", text = "") {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function button(className, text = "") {
    const element = el("button", className, text);
    element.type = "button";
    return element;
  }

  // ── 書籤 ──
  // 讀：{ ok, ids }；沒有這一格是空的書籤（ok）；格式不符、版本比程式新、超過上限都算讀不懂（ok: false）。
  function readBookmarks() {
    let raw = null;
    try { raw = storage()?.getItem(BOOKMARK_KEY, { strict: true }) ?? null; } catch (_error) { return { ok: false, ids: [] }; }
    if (raw === null) return { ok: true, ids: [] };
    try {
      const value = JSON.parse(raw);
      const ids = value?.ids;
      if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== BOOKMARK_VERSION || !Array.isArray(ids)
        || ids.length > BOOKMARK_LIMIT || !ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 100)
        || new Set(ids).size !== ids.length) return { ok: false, ids: [] };
      return { ok: true, ids: [...ids] };
    } catch (_error) {
      return { ok: false, ids: [] };
    }
  }

  // 寫：先重讀那一格、只改要改的、再寫回；讀不懂時不寫（回傳 false）。
  function writeBookmarks(change) {
    const current = readBookmarks();
    if (!current.ok) return false;
    const ids = change(current.ids);
    if (!ids) return false;
    return storage()?.setItem(BOOKMARK_KEY, JSON.stringify({ version: BOOKMARK_VERSION, ids })) !== false;
  }

  // 加入（放最前面）或移除；滿了時提示、不加。回傳加入後的狀態（true＝在書籤裡），沒寫成時 null。
  function toggleBookmark(id) {
    const current = readBookmarks();
    if (!current.ok) {
      notify("書籤資料讀不懂，先不寫入。", "warning");
      return null;
    }
    const has = current.ids.includes(id);
    if (!has && current.ids.length >= BOOKMARK_LIMIT) {
      notify(`書籤最多 ${BOOKMARK_LIMIT} 筆，請先移除一些。`, "warning");
      return null;
    }
    const written = writeBookmarks(ids => has ? ids.filter(item => item !== id) : [id, ...ids]);
    if (!written) {
      notify("書籤沒有存起來，請確認瀏覽器允許儲存資料。", "warning");
      return null;
    }
    bookmarksChanged();
    return !has;
  }

  function bookmarksChanged() {
    refreshAll();
    globalScope.dispatchEvent?.(new Event("bestiary:bookmarkschange"));
  }

  function notify(message, tone) {
    globalScope.AppDialog?.notify?.(message, { tone });
  }

  // ── 篩選條件（同一次開頁內記住；查詢與挑選各一份） ──
  const freshFilters = () => ({ query: "", sort: "cr-asc", source: "", types: new Set(), sizes: new Set(),
    habitats: new Set(), treasures: new Set(), crMin: "", crMax: "", bookmarksOnly: false, panelOpen: false });
  const SOURCES = Object.freeze([["", "全部"], ["srd", "SRD"], ["mm", "MM"], ["user", "自創"]]);
  const sourceOf = row => row.user ? "user" : row.mm ? "mm" : "srd";
  const isShareMode = () => globalScope.SHARE_MODE === true;
  const inReference = () => document.body.classList.contains("reference-open");
  const inPlay = () => !isShareMode() && !inReference() && globalScope.TabletopMode?.getMode?.() === "tabletop";
  const filters = { browse: freshFilters(), pick: freshFilters() };

  const crOptions = () => Object.keys(labels().XP_BY_CR || {}).sort((a, b) => crValue(a) - crValue(b));

  function matchesFilters(row, state, { includeQuery = true } = {}) {
    if (includeQuery && state.query) {
      const keyword = state.query.toLowerCase();
      if (![`${row.name} ${row.nameEn || ""}`, row.habitatText, ...(row.treasures || [])]
        .some(text => text?.toLowerCase().includes(keyword))) return false;
    }
    if (state.source && sourceOf(row) !== state.source) return false;
    if (state.types.size && !typesOf(row).some(type => state.types.has(type))) return false;
    if (state.sizes.size && !sizesOf(row).some(size => state.sizes.has(size))) return false;
    if (state.habitats.size && !row.habitats?.some(tag => state.habitats.has(tag))) return false;
    if (state.treasures.size && !row.treasures?.some(tag => state.treasures.has(tag))) return false;
    if (row.cr === "none" && (state.crMin || state.crMax)) return false;
    if (state.crMin && crValue(row.cr) < crValue(state.crMin)) return false;
    if (state.crMax && crValue(row.cr) > crValue(state.crMax)) return false;
    return true;
  }

  const activeFilterCount = state => [state.source, state.types.size, state.sizes.size, state.habitats.size,
    state.treasures.size, state.crMin || state.crMax].filter(Boolean).length;

  // 「篩選中：野獸、大型、CR 1～3」。
  function filterSummary(state) {
    const parts = [
      ...SOURCES.filter(([key]) => key && key === state.source).map(([, label]) => label),
      ...Object.entries(labels().TYPE).filter(([key]) => state.types.has(key)).map(([, label]) => label),
      ...Object.entries(labels().SIZE).filter(([key]) => state.sizes.has(key)).map(([, label]) => label)
    ];
    if (state.habitats.size) parts.push("棲地 " + [...state.habitats].join("／"));
    if (state.treasures.size) parts.push("寶藏 " + [...state.treasures].join("／"));
    if (state.crMin && state.crMax) parts.push(state.crMin === state.crMax ? `CR ${state.crMin}` : `CR ${state.crMin}～${state.crMax}`);
    else if (state.crMin) parts.push(`CR ${state.crMin} 以上`);
    else if (state.crMax) parts.push(`CR ${state.crMax} 以下`);
    return parts.join("、");
  }

  function clearFilters(state) {
    state.source = "";
    state.types.clear();
    state.sizes.clear();
    state.habitats.clear();
    state.treasures.clear();
    state.crMin = "";
    state.crMax = "";
  }

  // ── 開著的視窗（refreshAll 用：書籤改了、其他分頁改了） ──
  const openViews = new Set();
  function refreshAll() {
    openViews.forEach(view => view.refresh());
  }

  // ── 資料卡 ──
  // 狀態說明浮層（rule-tips.js 的 #skillPopup）在視窗開著時是 inert 的背景：搬進這個視窗，視窗關掉後搬回 body。
  function showConditionTip(trigger, key) {
    const condition = globalScope.getDndCondition?.(key);
    const popup = document.getElementById("skillPopup");
    if (!condition || !popup || typeof globalScope.showSkillPopup !== "function") return;
    const dialog = trigger.closest(".app-dialog");
    if (dialog && popup.parentElement !== dialog) {
      dialog.appendChild(popup);
      popup.inert = false;
      const observer = new MutationObserver(() => {
        if (dialog.isConnected) return;
        observer.disconnect();
        popup.style.display = "none";
        if (popup.parentElement === dialog || !popup.isConnected) document.body.appendChild(popup);
      });
      observer.observe(document.body, { childList: true });
    }
    trigger.dataset.condition = key;
    trigger.dataset.skill = condition.zh;
    globalScope.showSkillPopup(condition.zh, trigger);
  }

  /**
   * 資料卡裡的連結接上動作（查詢視窗的資料卡、異獸夥伴區塊與跑團「指揮夥伴」共用）；container 裝著 renderCard() 的 HTML。
   * 裝備對不到網站裝備的換成純文字。
   */
  function decorateCard(container, browse = false, readOnlySpells = false, tabletop = false) {
    if (!container || container.dataset.bestiaryLinks === "true") return container;
    container.dataset.bestiaryLinks = "true";
    container.querySelectorAll("[data-bestiary-gear]").forEach(link => {
      if (!globalScope.hasEquipmentDetail?.(link.dataset.bestiaryGear)) link.replaceWith(document.createTextNode(link.textContent));
    });
    container.addEventListener("click", event => {
      const link = event.target.closest?.(".bestiary-link");
      if (!link || !container.contains(link)) return;
      event.preventDefault();
      if (link.dataset.bestiarySpell && (readOnlySpells || inReference())) void globalScope.Spellbook.openReadOnly(link.dataset.bestiarySpell, link, { stackOnTrigger: true });
      else if (link.dataset.bestiarySpell) void globalScope.TabletopSpells?.showSpellDetail?.(link.dataset.bestiarySpell, link);
      else if (link.dataset.bestiaryCondition) showConditionTip(link, link.dataset.bestiaryCondition);
      else if (link.dataset.bestiaryCreature) void openCard(link.dataset.bestiaryCreature, { trigger: link, browse, tabletop });
      else if (link.dataset.bestiaryGear) globalScope.openEquipmentDetailDialog?.(link.dataset.bestiaryGear, link);
    });
    return container;
  }

  function createStarButton(id, name, className) {
    const star = button(className);
    // 分享頁的自訂生物只在頁面記憶體：看的人的裝置上沒有這隻，加了書籤也看不到，所以停用。
    const sharedOnly = isShareMode() && catalog()?.isUser?.(id);
    const paint = () => {
      const { ok, ids } = readBookmarks();
      const on = ids.includes(id);
      star.textContent = on ? "★" : "☆";
      star.setAttribute("aria-pressed", String(on));
      star.setAttribute("aria-label", sharedOnly ? `分享的自創生物不能加書籤：${name}` : `${on ? "移除書籤" : "加入書籤"}：${name}`);
      star.title = sharedOnly ? "分享的自創生物不能加書籤" : on ? "移除書籤" : "加入書籤";
      star.disabled = !ok || sharedOnly;
    };
    star.addEventListener("click", () => {
      toggleBookmark(id);
      paint();
    });
    paint();
    return { element: star, paint };
  }

  /**
   * 疊在清單上的資料卡（可以從任何地方開）。pick：挑選模式，底部多「選擇這隻」，選了回傳 "pick"。
   * 沒有這隻時不開，回傳 false。
   */
  // 「{名稱}」複製到剪貼簿（資料卡底部的提示）。
  async function copyNameToken(name) {
    const text = `{${name}}`;
    let copied = false;
    try {
      await globalScope.navigator?.clipboard?.writeText?.(text);
      copied = Boolean(globalScope.navigator?.clipboard?.writeText);
    } catch (_error) { copied = false; }
    if (!copied) {
      const area = el("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try { copied = document.execCommand("copy"); } catch (_error) { copied = false; }
      area.remove();
    }
    notify(copied ? `已複製 ${text}` : `複製失敗，請自己輸入 ${text}`, copied ? "success" : "warning");
  }

  // 資料卡底部的 {名稱} 提示（分享頁不顯示；名稱指到別隻時不顯示，例如和怪物資料同名的自訂生物）。
  function nameTokenHint(row) {
    if (inReference() || isShareMode() || catalog()?.findByName?.(row.name) !== row.id) return null;
    const hint = el("p", "bestiary-card__token");
    hint.dataset.creatureLinks = "off";
    hint.append("作品的說明寫 ", el("code", "", `{${row.name}}`), " 會變成可點開這張資料卡的名稱");
    const copy = button("bestiary-card__copy", "複製");
    copy.setAttribute("aria-label", `複製 {${row.name}}`);
    copy.addEventListener("click", () => void copyNameToken(row.name));
    hint.appendChild(copy);
    return hint;
  }

  // 法術內附的召喚物只在這張卡合併所選形態，無須加入怪物清單或變形候選。
  function spellSummonCreature(id, summon, form) {
    const creature = { ...summon, ...form, id, name: summon.name, summon: { spell: id } };
    creature.ac = { base: creature.ac, perSpellLevel: 1 };
    creature.hp = { base: creature.hp, perSpellLevel: summon.hpPerLevel, above: globalScope.SpellCatalog.getSpell(id).level };
    for (const key of ["traits", "actions", "bonusActions", "reactions"]) {
      if (summon[key]) creature[key] = summon[key].filter(entry => !entry.only || entry.only.includes(form.id));
    }
    return creature;
  }

  // 每張卡各自持有這次查閱的數值，不寫回角色、作品或共用的跑團快取。
  function paintCard(body, id, cast = null, { browse = false, tabletop = false, monsterRolls = false, readOnly = false } = {}) {
    const summon = cast?.summon;
    let form = summon?.forms.find(item => item.id === cast.summonForm) || summon?.forms[0];
    let creature = summon ? spellSummonCreature(id, summon, form)
      : browse ? catalog().getForBrowse(id) : tabletop ? catalog().getForTabletop(id) : catalog().get(id);
    if (!creature) return false;
    const mm = creature.source === "mm";
    const revision = monsterRolls && catalog().getTabletopRevision();
    const isCurrent = () => !monsterRolls || (inPlay() && revision === catalog().getTabletopRevision());
    const names = creature.castNames || (creature.summon ? ["法術命中", "法術DC", "熟練"] : []);
    const values = { ...cast?.values };
    const controls = el("div", "bestiary-cast");
    const stats = el("div", "bestiary-cast__stats");
    const dynamic = names.length || creature.summon;
    const content = dynamic ? stats : body;
    const paint = () => {
      if (form) values.damageType = form.damageType;
      content.innerHTML = catalog().renderCard(summon || mm ? creature : id, dynamic ? values : null, { monsterRolls });
      content.querySelectorAll("[data-bestiary-roll]").forEach(roll => {
        // 擲骰關閉時命中、傷害與生命值只留文字。檢定與豁免仍列為停用的按鈕。
        if (readOnly || inReference() || (!globalScope.DiceRoller?.isEnabled?.() && roll.dataset.bestiaryCheck === undefined)) {
          roll.replaceWith(document.createTextNode(roll.textContent));
          return;
        }
        const expression = roll.dataset.bestiaryRoll;
        const dice = globalScope.DiceRoller;
        roll.disabled = !dice?.isEnabled?.() || !dice.canRollExpression(expression);
        if (roll.disabled) roll.title = "請先開啟擲骰系統";
        // 擲骰紀錄會留在裝置。MM 只記檢定或傷害種類，不帶生物名、條目或私人說明。
        const action = !mm && roll.closest("[data-bestiary-entry]")?.querySelector("strong")?.textContent;
        const label = monsterRolls ? [mm ? "怪物" : creature.name, action, roll.dataset.bestiaryLabel].filter(Boolean).join("・")
          : `${creature.name}・${action || "生命值"} ${expression}`;
        const bonus = Number(roll.dataset.bestiaryHit ?? roll.dataset.bestiaryCheck);
        roll.addEventListener("click", () => {
          if (!isCurrent()) return;
          // 怪物的 D20（含能力、豁免、技能與先攻）共用生物命中視窗，不讀取角色個人效果。
          if (Number.isInteger(bonus)) void globalScope.TabletopResolution.rollCreatureAttack(bonus, label, roll, { isCurrent });
          else dice.rollExpression(expression, { label });
        });
      });
      decorateCard(content, browse, readOnly || mm || monsterRolls, tabletop);
    };
    if (dynamic) {
      const level = values.法術環階;
      if (summon && (!cast.locked || !cast.summonForm)) {
        const label = el("label", "", "形態");
        const select = el("select");
        select.dataset.stateTransient = "true";
        select.setAttribute("aria-label", "形態");
        for (const item of summon.forms) select.add(new Option(item.name, item.id));
        select.value = form.id;
        select.addEventListener("change", () => {
          form = summon.forms[select.selectedIndex];
          creature = spellSummonCreature(id, summon, form);
          paint();
        });
        label.append(select);
        controls.append(label);
      }
      if (cast?.locked) {
        const suffix = form && cast.summonForm ? "・" + form.name : "";
        controls.append(el("strong", "", `${cast.committed ? "本次施法" : "施法預覽"}・${level ? level + " 環" : "戲法"}${suffix}`));
      } else if (names.includes("法術環階") || (!creature.user && creature.summon)) {
        const label = el("label", "", "施法環階");
        const select = el("select");
        select.dataset.stateTransient = "true";
        select.setAttribute("aria-label", "施法環階");
        select.add(new Option("顯示公式", ""));
        const minimum = cast?.minimum ?? (creature.summon?.spell ? globalScope.SpellCatalog?.getSpell?.(creature.summon.spell)?.level : null);
        for (let i = minimum ?? 0; i <= 9; i++) select.add(new Option(i ? `${i} 環` : "戲法", String(i)));
        select.value = level == null ? "" : String(level);
        select.addEventListener("change", () => {
          values.法術環階 = select.value ? Number(select.value) : null;
          paint();
        });
        label.append(select);
        controls.append(label);
      }
      const inputs = names.filter(name => name !== "法術環階" && (!cast?.locked || !Number.isInteger(values[name])));
      if (inputs.length) {
        const details = el("details");
        details.append(el("summary", "", cast?.locked ? "補填施法者數值" : "手填施法者數值"));
        const fields = inputs.map(name => {
          const label = el("label", "", name);
          const input = el("input");
          input.type = "number";
          input.step = "1";
          input.dataset.stateTransient = "true";
          input.value = values[name] ?? "";
          input.placeholder = "未填";
          input.addEventListener("input", () => {
            values[name] = Number.isSafeInteger(input.valueAsNumber) && Math.abs(input.valueAsNumber) <= 999 ? input.valueAsNumber : null;
            paint();
          });
          label.append(input);
          details.append(label);
          return [name, input];
        });
        if (!cast?.locked && !readOnly && !inReference()) {
          const apply = button("tabletop-compact-button", "套用目前角色");
          apply.addEventListener("click", () => {
            const current = globalScope.UserContent.getUserTextValues();
            for (const [name, input] of fields) {
              values[name] = current[name];
              input.value = values[name] ?? "";
            }
            paint();
          });
          controls.append(apply);
        }
        controls.append(details);
      }
      if (!cast?.locked && controls.childElementCount) controls.append(el("small", "", "只預覽這張卡，不消耗法術位。"));
      body.replaceChildren(...(controls.childElementCount ? [controls] : []), stats);
    }
    paint();
    return true;
  }

  function openCard(id, { trigger = null, pick = false, pickLabel = "選擇這隻", cast = null, browse = inReference(),
    tabletop = false, links = null, readOnly = false } = {}) {
    browse = browse && !pick;
    const browseRows = browse && catalog()?.listForBrowse();
    const row = browse ? browseRows?.find(item => item.id === id) : tabletop ? catalog()?.getRowForTabletop(id) : catalog()?.getRow(id);
    if (!row || (row.summon && !row.user) || !globalScope.AppDialog) return Promise.resolve(false);
    // 只有從跑團選單開啟的怪物清單同時具備 browse 與 tabletop。裝有 MM 包時才開啟內建卡擲骰。
    const monsterRolls = browse && tabletop && inPlay() && !row.user && browseRows.some(item => item.mm);
    globalScope.ReferenceReader?.remember(`monster:${id}`);
    // 私人介紹只放在查閱視窗，不寫入跑團與房規複製會讀取的怪物物件。
    const intro = browse && !row.user && !isShareMode()
      && [row.habitatNote, globalScope.privateBestiaryDescriptions?.[id]].filter(Boolean).join("\n\n");
    let star = null;
    const view = { refresh: () => star?.paint() };
    const dialog = globalScope.AppDialog.showMessage({
      title: row.name,
      variant: "bestiary-card",
      allowNested: true,
      stackOnTrigger: Boolean(cast),
      trigger,
      showActions: pick,
      actions: pick ? [{ label: pickLabel, intent: "primary", value: "pick" }] : undefined,
      initialFocus: pick ? "primary" : undefined,
      renderContent(body) {
        const card = el("div", "spell-version__srd-body bestiary-card");
        const source = el("p", "bestiary-card__source", row.user
          ? (isShareMode() ? "自創生物・分享的角色帶來的作品" : "自創生物・存在這台裝置的資料庫（到選單的「房規」編輯）")
          : row.mm ? "MM（私人內容包）"
          : (intro ? "介紹由私人內容包提供，數值" : "") + "譯自 SRD 5.2.1（CC BY 4.0）");
        const hint = readOnly ? null : nameTokenHint(row);
        if (links) body.append(links);
        body.append(card, ...(hint ? [hint] : []), source);
        const load = () => {
          card.replaceChildren(el("p", "bestiary-card__status", "載入資料卡中…"));
          source.hidden = true;
          if (hint) hint.hidden = true;
          // 自訂生物的資料在內容庫裡；常見能力的句子在延遲載入的怪物資料裡，載入失敗時照樣畫（常見能力那一句缺）。
          const ready = row.mm ? Promise.resolve() : row.user ? catalog().load().catch(() => null) : catalog().load();
          ready.then(() => {
            if (!paintCard(card, id, cast, { browse, tabletop, monsterRolls, readOnly })) {
              card.replaceChildren(el("p", "bestiary-card__status", "找不到這隻生物的資料。"));
              return;
            }
            if (intro) {
              const description = el("p", "bestiary-card__intro", intro);
              description.dataset.creatureLinks = "off";
              const lookup = treasureButton(row.treasures, true);
              const content = lookup ? [lookup, description] : [description];
              if (monsterRolls) {
                const details = el("details", "bestiary-card__description");
                details.append(el("summary", "", "怪物介紹"), ...content);
                card.prepend(details);
              } else card.prepend(...content);
            }
            source.hidden = false;
            if (hint) hint.hidden = false;
          }, () => {
            const retry = button("bestiary-card__retry", "重試");
            retry.addEventListener("click", load);
            card.replaceChildren(el("p", "bestiary-card__status", "資料卡載入失敗，請確認網路連線。"), retry);
          });
        };
        load();
      },
      onClose() {
        openViews.delete(view);
      }
    });
    const root = [...document.querySelectorAll('.app-dialog[data-variant="bestiary-card"]')].pop();
    const header = root?.querySelector(".app-dialog__header");
    if (header) {
      const title = header.querySelector("h2");
      const heading = el("div", "bestiary-card__heading");
      title.replaceWith(heading);
      const nameEn = row.user ? (row.nameEn ? `${row.nameEn}・自創` : "自創生物") : [row.nameEn, row.mm && "MM"].filter(Boolean).join("・");
      heading.append(title, el("p", "bestiary-card__name-en", nameEn));
      const close = header.querySelector(".app-dialog__close");
      const group = el("div", "equipment-shop__header-actions bestiary-viewer__header-actions");
      star = createStarButton(id, row.name, "bestiary-viewer__star bestiary-card__star");
      close.replaceWith(group);
      group.append(star.element, close);
      if (!pick) close.focus({ preventScroll: true });
    }
    openViews.add(view);
    return dialog;
  }

  // ── 嵌在原地的資料卡 ──
  /**
   * 回傳 .beast-card 元素：標題（中文名＋英文名）、資料卡內文（renderCard，含體型類型）與連結（decorateCard）。
   * 清單不列的法術召喚物（「召來坐騎」的異界坐騎，法術頁的按鈕）也可以。
   * 野獸與自創生物直接畫好；其他怪物資料先寫「載入資料卡…」，延遲載入完成後再畫，失敗時可重試。
   * onChange() 在內文換掉之後呼叫（浮層重新定位用）。清單裡沒有這隻時 null。
   */
  function createCardElement(id, { onChange = null, cast = null, tabletop = false, readOnly = false, showTitle = true } = {}) {
    // 不在清單的法術召喚物（「召來坐騎」的異界坐騎）也畫得出來。
    const row = cast?.summon || (tabletop ? catalog()?.getRowForTabletop(id) : catalog()?.getRow(id));
    if (!row) return null;
    const card = el("div", "beast-card");
    card.dataset.beast = id;
    const title = el("div", "title", row.name);
    const nameEn = row.user ? (row.nameEn ? `${row.nameEn}・自創` : "自創生物") : row.nameEn || "";
    if (nameEn) title.append(" ", el("span", "muted", nameEn));
    const body = el("div", "spell-version__srd-body bestiary-card");
    if (showTitle) card.append(title);
    card.append(body);
    const paint = () => paintCard(body, id, cast, { tabletop, readOnly });
    const load = () => {
      body.replaceChildren(el("p", "bestiary-card__status", "載入資料卡…"));
      catalog().load().then(() => {
        if (!paint()) body.replaceChildren(el("p", "bestiary-card__status", "找不到這隻生物的資料。"));
        onChange?.();
      }, () => {
        const retry = button("bestiary-card__retry", "重試");
        retry.addEventListener("click", load);
        body.replaceChildren(el("p", "bestiary-card__status", "資料卡載入失敗，請確認網路連線。"), retry);
        onChange?.();
      });
    };
    if (!paint()) load();
    return card;
  }

  // ── 清單視窗 ──
  function treasureButton(tags, onCard = false) {
    const tables = globalScope.MagicItemCatalog?.getTreasureTables?.();
    if (!tables || !globalScope.MagicItemShop?.openTreasureTables) return null;
    const theme = tags?.find(tag => Object.hasOwn(tables, tag));
    if (onCard && !theme && !tags?.includes("不限種類")) return null;
    const link = button("rule-reference-link bestiary-viewer__treasure", "查詢寶藏");
    link.setAttribute("aria-haspopup", "dialog");
    link.addEventListener("click", () => globalScope.MagicItemShop.openTreasureTables(link, theme));
    return link;
  }

  function availableTags(rows, field, selected) {
    const tags = new Set(rows.flatMap(row => row[field] || []));
    // 同頁重開時私人包可能已移除，過期的篩選不能讓公開清單變空。
    for (const tag of selected) if (!tags.has(tag)) selected.delete(tag);
    return [...tags].sort(nameCollator.compare).map(tag => [tag, tag]);
  }

  /**
   * mode：browse（查詢）或 pick（挑選）。pick 的選項：
   *   title、banner（Node，放在搜尋列下面）、tabletop（玩家選用時可列本機 MM）、eligible(row) 只列符合的、currentId（目前選的，列上寫「目前夥伴」）、
   *   currentLabel（「目前夥伴」）、extra：[{ row, title, note }] 列在最後一組、不能選（例如超過上限的目前夥伴）、crCap（CR 上限，篩選的 CR 範圍只能選到這裡）、
   *   chooseLabel（列尾按鈕，預設「選擇」；插入生物名稱是「插入」、從怪物資料複製是「複製」）、cardChooseLabel（資料卡底部，預設「選擇這隻」）。
   * 回傳的 Promise：pick 模式選了是生物 id，其他是 false。
   */
  function openList(mode, options = {}) {
    if (!catalog() || !globalScope.AppDialog) return Promise.resolve(false);
    const picking = mode === "pick";
    const state = picking ? filters.pick : filters.browse;
    if (picking) state.bookmarksOnly = false;
    const view = {};
    let controls = null;

    const toolbar = el("div", "bestiary-viewer__toolbar");
    const search = el("input", "equipment-shop__search bestiary-viewer__search");
    search.type = "search";
    search.placeholder = "搜尋中文或英文名稱";
    search.dataset.stateTransient = "true";
    search.setAttribute("aria-label", "搜尋生物名稱");
    search.value = state.query;
    const sort = el("select", "bestiary-viewer__select bestiary-viewer__sort");
    sort.dataset.stateTransient = "true";
    sort.setAttribute("aria-label", "排序");
    toolbar.append(search, sort);

    const panel = el("div", "bestiary-viewer__panel");
    panel.id = `bestiary-viewer-filters-${mode}`;
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "篩選");
    const banner = picking && options.banner ? el("div", "bestiary-viewer__banner") : null;
    if (banner) banner.appendChild(options.banner);
    // 一般查詢（含分享頁）在搜尋列下面多一行灰字小提醒；挑選模式與嵌在原地的資料卡沒有（2026-12-01 使用者決定）。
    const hint = picking ? null : el("p", "bestiary-viewer__hint");
    if (hint) {
      const icon = el("span", "bestiary-viewer__hint-icon", "🤫");
      icon.setAttribute("aria-hidden", "true");
      hint.append(icon, "好孩子玩家不會在跑團中偷看怪物的 HP 喲！");
    }
    const filterBar = el("p", "bestiary-viewer__filterbar");
    filterBar.setAttribute("aria-live", "polite");
    const list = el("div", "equipment-shop__list bestiary-viewer__list");
    list.setAttribute("aria-label", picking ? "可以選的生物" : "生物清單");
    list.tabIndex = -1;

    // 同列多選為聯集，不同列取交集。重畫時保留操作中的按鈕焦點。
    function chipRow(label, entries, set) {
      const row = el("div", "bestiary-viewer__panel-row");
      const chips = el("div", "bestiary-viewer__chips");
      chips.setAttribute("role", "group");
      chips.setAttribute("aria-label", label);
      const allChip = button("bestiary-viewer__chip", "全部");
      allChip.setAttribute("aria-pressed", String(!set.size));
      allChip.addEventListener("click", () => { set.clear(); renderAll(); });
      chips.appendChild(allChip);
      entries.forEach(([key, text]) => {
        const chip = button("bestiary-viewer__chip", text);
        chip.dataset.filterValue = key;
        chip.setAttribute("aria-pressed", String(set.has(key)));
        chip.addEventListener("click", () => {
          if (set.has(key)) set.delete(key);
          else set.add(key);
          renderAll();
        });
        chips.appendChild(chip);
      });
      row.append(el("span", "bestiary-viewer__panel-label", label), chips);
      return row;
    }

    // 來源（單選）：只列目前可查閱或挑選的來源。
    function sourceRow(sources) {
      const row = el("div", "bestiary-viewer__panel-row");
      const chips = el("div", "bestiary-viewer__chips");
      chips.setAttribute("role", "group");
      chips.setAttribute("aria-label", "來源");
      sources.forEach(([key, text]) => {
        const chip = button("bestiary-viewer__chip", text);
        chip.dataset.filterSource = key || "all";
        chip.setAttribute("aria-pressed", String(state.source === key));
        chip.addEventListener("click", () => { state.source = key; renderAll(); });
        chips.appendChild(chip);
      });
      row.append(el("span", "bestiary-viewer__panel-label", "來源"), chips);
      return row;
    }

    function crSelect(label, value, choices, onChange) {
      const select = el("select", "bestiary-viewer__select");
      select.dataset.stateTransient = "true";
      select.setAttribute("aria-label", label);
      select.append(new Option("不限", ""), ...choices.map(cr => new Option(cr, cr)));
      select.value = choices.includes(value) ? value : "";
      select.addEventListener("change", () => onChange(select.value));
      return select;
    }

    function renderPanel(rows, sources, habitats, treasures) {
      panel.hidden = !state.panelOpen;
      if (!state.panelOpen) {
        panel.replaceChildren();
        return;
      }
      const present = new Set(rows.flatMap(typesOf));
      const types = Object.entries(labels().TYPE).filter(([key]) => present.has(key));
      const presentSizes = new Set(rows.flatMap(sizesOf));
      const sizes = Object.entries(labels().SIZE).filter(([key]) => presentSizes.has(key));
      const cap = picking && options.crCap ? crValue(options.crCap) : Infinity;
      const choices = crOptions().filter(cr => crValue(cr) <= cap);
      const crRow = el("div", "bestiary-viewer__panel-row");
      const range = el("div", "bestiary-viewer__cr");
      range.append(
        crSelect("CR 下限", state.crMin, choices, value => {
          state.crMin = value;
          if (value && state.crMax && crValue(state.crMax) < crValue(value)) state.crMax = value;
          renderAll();
        }),
        el("span", "", "～"),
        crSelect("CR 上限", state.crMax, choices, value => {
          state.crMax = value;
          if (value && state.crMin && crValue(state.crMin) > crValue(value)) state.crMin = value;
          renderAll();
        })
      );
      crRow.append(el("span", "bestiary-viewer__panel-label", "CR"), range);
      const showSource = sources.length > 2;
      const fields = showSource ? [sourceRow(sources)] : [];
      panel.classList.toggle("has-categories", Boolean(habitats.length || treasures.length));
      if (habitats.length) fields.push(chipRow("棲地", habitats, state.habitats));
      if (treasures.length) fields.push(chipRow("寶藏", treasures, state.treasures));
      if (!picking) {
        const notes = catalog().getBrowseNotes();
        const lookup = treasureButton([...state.treasures]);
        if (lookup) fields.push(lookup);
        if (notes.length) {
          const help = el("details", "bestiary-viewer__help");
          help.open = panel.querySelector("details")?.open || false;
          help.append(el("summary", "", "棲地與寶藏說明"), ...notes.map(text => el("p", "", text)));
          fields.push(help);
        }
      }
      const scroll = panel.scrollTop;
      const focused = [...panel.querySelectorAll("button")].indexOf(document.activeElement);
      panel.replaceChildren(...fields, chipRow("類型", types, state.types), chipRow("體型", sizes, state.sizes), crRow,
        el("p", "bestiary-viewer__panel-note", (showSource ? "來源限選一項。其他" : "") + "分類同一列可多選，選「全部」取消該列篩選。"));
      if (focused >= 0) panel.querySelectorAll("button")[focused]?.focus({ preventScroll: true });
      panel.scrollTop = scroll;
    }

    function renderSort() {
      const entries = state.bookmarksOnly ? [ADDED_SORT, ...SORTS] : SORTS;
      if (!entries.some(([value]) => value === state.sort)) state.sort = state.bookmarksOnly ? "added" : "cr-asc";
      sort.replaceChildren(...entries.map(([value, text]) => new Option(text, value)));
      sort.value = state.sort;
    }

    function renderFilterBar() {
      const summary = filterSummary(state);
      filterBar.hidden = !summary;
      if (!summary) return;
      const text = el("span", "bestiary-viewer__filter-text");
      text.append("篩選中：", el("strong", "", summary));
      const clear = button("bestiary-viewer__link", "清除篩選");
      clear.addEventListener("click", () => {
        clearFilters(state);
        renderAll();
        search.focus();
      });
      filterBar.replaceChildren(text, clear);
    }

    function rowElement(row, { locked = false, note = "" } = {}) {
      const item = el("li", "bestiary-viewer__item");
      item.dataset.creatureId = row.id;
      const isCurrent = picking && row.id === options.currentId;
      item.classList.toggle("is-current", isCurrent);
      const trigger = button("magic-shop__row bestiary-viewer__row");
      trigger.setAttribute("aria-haspopup", "dialog");
      const names = el("span", "bestiary-viewer__names");
      const nameLine = el("span", "magic-shop__name bestiary-viewer__name", row.name);
      if (row.user || row.mm) nameLine.appendChild(el("span", "bestiary-viewer__tag", row.user ? "自創" : "MM"));
      names.append(nameLine, el("small", "bestiary-viewer__name-en", row.nameEn || ""));
      const meta = el("span", "bestiary-viewer__meta");
      meta.append(el("b", "", crLabel(row.cr)), el("span", "", sizeTypeText(row)));
      if (note) meta.appendChild(el("span", "bestiary-viewer__note", note));
      trigger.append(names, meta);
      if (row.habitats?.length || row.treasures?.length) {
        trigger.classList.add("has-categories");
        trigger.appendChild(el("small", "bestiary-viewer__categories", [
          row.habitatText && "棲地 " + row.habitatText, row.treasures.length && "寶藏 " + row.treasures.join("、")
        ].filter(Boolean).join("｜")));
      }
      trigger.addEventListener("click", async () => {
        const result = await openCard(row.id, { trigger, browse: !picking, tabletop: picking ? options.tabletop === true : inPlay(),
          pick: picking && !locked && !isCurrent, pickLabel: options.cardChooseLabel || "選擇這隻" });
        if (result === "pick") controls?.close(row.id);
      });
      item.appendChild(trigger);
      if (picking) {
        const chooseLabel = options.chooseLabel || "選擇";
        const choose = button("bestiary-viewer__choose", isCurrent ? (options.currentLabel || "目前選的") : chooseLabel);
        choose.disabled = locked || isCurrent;
        choose.setAttribute("aria-label", isCurrent ? `${row.name}（${options.currentLabel || "目前選的"}）` : `${chooseLabel}${row.name}`);
        choose.addEventListener("click", () => controls?.close(row.id));
        item.appendChild(choose);
      } else {
        item.appendChild(createStarButton(row.id, row.name, "bestiary-viewer__star").element);
      }
      return item;
    }

    function groupHeading(cr, count) {
      const heading = el("h3", "bestiary-viewer__group");
      const xp = labels().XP_BY_CR?.[cr];
      heading.append(el("span", "", crLabel(cr)), el("small", "", `${xp !== undefined ? `XP ${thousands(xp)}・` : ""}${count} 隻`));
      return heading;
    }

    function emptyMessage(title, text) {
      const box = el("div", "bestiary-viewer__empty");
      box.append(el("strong", "", title));
      text.forEach(line => box.appendChild(el("p", "", line)));
      return box;
    }

    // 清單：bookmarksOnly 時只列找得到的書籤；CR 排序依 CR 分組，名稱與加入順序不分組。
    function renderList(candidates, bookmarks) {
      const rows = candidates.filter(row => matchesFilters(row, state));
      const fragment = document.createDocumentFragment();
      if (!bookmarks.ok && !picking) fragment.appendChild(el("p", "bestiary-viewer__warning", "書籤資料讀不懂，先不寫入（已有的書籤資料保留不動）。"));
      if (!rows.length) {
        if (state.bookmarksOnly && !candidates.length) {
          fragment.appendChild(emptyMessage("還沒有書籤", ["在清單或資料卡按 ☆ 加入書籤，常用的生物就能在這裡快速找到。", "書籤只存在這台裝置，不會跟著角色匯出或分享。"]));
        } else if (state.query) {
          fragment.appendChild(emptyMessage(`找不到「${state.query}」`, [activeFilterCount(state) ? "可以改用英文名搜尋，或清除篩選。" : "可以改用英文名搜尋。"]));
        } else {
          fragment.appendChild(emptyMessage(state.bookmarksOnly ? "書籤裡沒有符合篩選的生物" : "沒有符合篩選的生物", ["可以清除篩選再找一次。"]));
        }
      } else if (state.sort === "cr-asc" || state.sort === "cr-desc") {
        const groups = new Map();
        rows.forEach(row => groups.set(row.cr, [...(groups.get(row.cr) || []), row]));
        const direction = state.sort === "cr-desc" ? -1 : 1;
        [...groups.entries()].sort((a, b) => a[0] === "none" ? 1 : b[0] === "none" ? -1 : direction * (crValue(a[0]) - crValue(b[0]))).forEach(([cr, members]) => {
          const ul = el("ul", "bestiary-viewer__items");
          members.forEach(row => ul.appendChild(rowElement(row)));
          fragment.append(groupHeading(cr, members.length), ul);
        });
      } else {
        const ul = el("ul", "bestiary-viewer__items");
        const ordered = state.sort === "name" ? [...rows].sort((a, b) => nameCollator.compare(a.name, b.name)) : rows;
        ordered.forEach(row => ul.appendChild(rowElement(row)));
        fragment.appendChild(ul);
      }
      const extra = picking ? (options.extra || []).filter(entry => matchesFilters(entry.row, state, { includeQuery: true })) : [];
      extra.forEach(entry => {
        const heading = el("h3", "bestiary-viewer__group");
        heading.appendChild(el("span", "", entry.title));
        const ul = el("ul", "bestiary-viewer__items");
        ul.appendChild(rowElement(entry.row, { locked: true, note: entry.note || "" }));
        fragment.append(heading, ul);
      });
      list.replaceChildren(fragment);
      return rows.length;
    }

    function renderHeader(rows, shown, marked) {
      if (!view.subtitle) return;
      const total = rows.length;
      const userCount = rows.filter(row => row.user).length;
      view.subtitle.textContent = picking ? `符合條件 ${total} 隻${shown !== total ? `・顯示 ${shown} 隻` : ""}`
        : state.bookmarksOnly ? `書籤 ${marked} 隻${shown !== marked ? `・顯示 ${shown} 隻` : ""}`
          : `共 ${total} 隻${userCount ? `（自創 ${userCount}）` : ""}${shown !== total ? `・顯示 ${shown} 隻` : ""}`;
      const count = activeFilterCount(state);
      view.filterButton.classList.toggle("is-filtered", count > 0);
      view.filterButton.setAttribute("aria-expanded", String(state.panelOpen));
      view.filterButton.setAttribute("aria-label", count ? `篩選（${count} 項）` : "篩選");
      view.filterBadge.textContent = count ? String(count) : "";
      view.filterBadge.hidden = !count;
      if (view.bookmarkButton) {
        view.bookmarkButton.textContent = state.bookmarksOnly ? "★" : "☆";
        view.bookmarkButton.setAttribute("aria-pressed", String(state.bookmarksOnly));
        view.bookmarkBadge.textContent = marked ? String(marked) : "";
        view.bookmarkBadge.hidden = !marked;
        view.bookmarkButton.appendChild(view.bookmarkBadge);
      }
    }

    function renderAll({ keepScroll = false } = {}) {
      const scroll = list.scrollTop;
      const rows = picking ? (options.tabletop === true ? catalog().listForTabletop() : catalog().list()).filter(row => options.eligible?.(row))
        : catalog().listForBrowse();
      const sources = SOURCES.filter(([key]) => !key || key === "srd" || rows.some(row => sourceOf(row) === key));
      if (sources.length <= 2 || !sources.some(([key]) => key === state.source)) state.source = "";
      // 書籤只顯示目前清單找得到的生物。私人包暫缺或在分享頁時保留原 ID。
      const bookmarks = readBookmarks();
      const byId = new Map(rows.map(row => [row.id, row]));
      const marked = bookmarks.ids.map(id => byId.get(id)).filter(Boolean);
      renderSort();
      const habitats = picking ? [] : availableTags(rows, "habitats", state.habitats);
      const treasures = picking ? [] : availableTags(rows, "treasures", state.treasures);
      search.placeholder = habitats.length || treasures.length ? "搜尋名稱、棲地或寶藏" : "搜尋中文或英文名稱";
      renderPanel(rows, sources, habitats, treasures);
      renderFilterBar();
      const shown = renderList(state.bookmarksOnly ? marked : rows, bookmarks);
      renderHeader(rows, shown, marked.length);
      list.scrollTop = keepScroll ? scroll : 0;
    }
    view.refresh = () => renderAll({ keepScroll: true });

    let composing = false;
    search.addEventListener("compositionstart", () => { composing = true; });
    search.addEventListener("compositionend", () => {
      composing = false;
      state.query = search.value.trim();
      renderAll();
    });
    search.addEventListener("input", () => {
      if (composing) return;
      state.query = search.value.trim();
      renderAll();
    });
    sort.addEventListener("change", () => {
      state.sort = sort.value;
      renderAll();
    });

    const title = picking ? options.title || "挑選生物" : "怪物資料";
    const dialog = globalScope.AppDialog.showMessage({
      title,
      variant: "bestiary-viewer",
      allowNested: true,
      trigger: options.trigger || null,
      showActions: false,
      renderContent(body, dialogControls) {
        controls = dialogControls;
        const wrap = el("div", "equipment-shop bestiary-viewer");
        wrap.dataset.mode = mode;
        wrap.append(toolbar, ...(hint ? [hint] : []), ...(banner ? [banner] : []), panel, filterBar, list);
        body.appendChild(wrap);
      },
      onClose() {
        openViews.delete(view);
      }
    });
    const root = [...document.querySelectorAll('.app-dialog[data-variant="bestiary-viewer"]')].pop();
    const header = root?.querySelector(".app-dialog__header");
    if (header) {
      const heading = el("div", "equipment-shop__heading");
      const titleElement = header.querySelector("h2");
      titleElement.replaceWith(heading);
      view.subtitle = el("p", "equipment-shop__balance bestiary-viewer__subtitle");
      heading.append(titleElement, view.subtitle);
      if (!picking) {
        const rules = button("bestiary-viewer__rules", "通則");
        rules.prepend(el("span", "bestiary-viewer__rules-prefix", "怪物"));
        rules.setAttribute("aria-label", "怪物通則");
        rules.setAttribute("aria-haspopup", "dialog");
        rules.addEventListener("click", () => globalScope.ReferenceReader.openMonsterRules(rules));
        heading.after(rules);
        header.classList.add("bestiary-viewer__browse-header");
      }
      const group = el("div", "equipment-shop__header-actions bestiary-viewer__header-actions");
      const filterButton = button("equipment-shop__icon-button bestiary-viewer__header-button bestiary-viewer__filter-toggle");
      filterButton.innerHTML = FILTER_ICON;
      filterButton.title = "篩選";
      filterButton.setAttribute("aria-controls", panel.id);
      const filterBadge = el("span", "equipment-shop__badge");
      filterBadge.setAttribute("aria-hidden", "true");
      filterButton.appendChild(filterBadge);
      filterButton.addEventListener("click", () => {
        state.panelOpen = !state.panelOpen;
        renderAll({ keepScroll: true });
      });
      Object.assign(view, { filterButton, filterBadge });
      group.appendChild(filterButton);
      if (!picking) {
        const bookmarkButton = button("equipment-shop__icon-button bestiary-viewer__header-button bestiary-viewer__bookmark-toggle");
        bookmarkButton.title = "只看書籤";
        bookmarkButton.setAttribute("aria-label", "只看書籤");
        const bookmarkBadge = el("span", "equipment-shop__badge");
        bookmarkBadge.setAttribute("aria-hidden", "true");
        bookmarkButton.addEventListener("click", () => {
          state.bookmarksOnly = !state.bookmarksOnly;
          state.sort = state.bookmarksOnly ? "added" : state.sort === "added" ? "cr-asc" : state.sort;
          renderAll();
        });
        Object.assign(view, { bookmarkButton, bookmarkBadge });
        group.appendChild(bookmarkButton);
      }
      const close = header.querySelector(".app-dialog__close");
      close.replaceWith(group);
      group.appendChild(close);
    }
    renderAll();
    openViews.add(view);
    // 不聚焦搜尋欄，以免手機一開就跳出鍵盤（同商店聚焦類別按鈕）。
    view.filterButton?.focus({ preventScroll: true });
    return dialog;
  }

  // ── {生物名稱}：自訂內容的說明（角色卡、跑團）裡認得的 {名稱} 換成可點開資料卡的名稱 ──
  // 怪物資料的中文名或自訂生物的名稱（同名時怪物資料優先，BestiaryCatalog.findByName）；不認得的照原文。
  // 不動按鈕、連結、表單控制項裡的文字，也不動標了 data-creature-links="off" 的地方（例如編輯視窗的提醒、刪除確認裡的原文）。
  const NAME_PATTERN = /\{([^{}\n]{1,17})\}/gu;
  const SKIP_SELECTOR = "button, a, select, option, textarea, input, script, style, code, .bestiary-link, [contenteditable], [data-creature-links=\"off\"]";
  function linkCreatureNames(root, cast = null, { tabletop = false } = {}) {
    if (!root || !catalog()?.findByName || typeof document === "undefined") return root;
    // 自訂動作與法術的閱讀頁也共用本文產生器。只在實際跑團時擴充名稱查詢。
    tabletop = tabletop && inPlay();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: node => node.nodeValue.includes("{") && !node.parentElement?.closest(SKIP_SELECTOR) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(node => {
      const text = node.nodeValue;
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      for (const match of text.matchAll(NAME_PATTERN)) {
        const id = tabletop ? catalog().findByNameForTabletop(match[1]) : catalog().findByName(match[1]);
        if (!id) continue;
        fragment.appendChild(document.createTextNode(text.slice(cursor, match.index)));
        const link = button("bestiary-link bestiary-name-link", match[1]);
        link.dataset.bestiaryCreature = id;
        link.dataset.creatureNameLink = "true";
        link.setAttribute("aria-haspopup", "dialog");
        link.setAttribute("aria-label", `${match[1]}的資料卡`);
        if (cast || (tabletop && catalog().isMMId(id))) link.addEventListener("click", event => {
          event.preventDefault();
          void openCard(id, { trigger: link, cast, tabletop });
        });
        fragment.appendChild(link);
        cursor = match.index + match[0].length;
      }
      if (!cursor) return;
      fragment.appendChild(document.createTextNode(text.slice(cursor)));
      node.replaceWith(fragment);
    });
    return root;
  }
  // 點了開資料卡（資料卡裡的連結由 decorateCard 自己處理）。
  document.addEventListener("click", event => {
    const link = event.target.closest?.("[data-creature-name-link]");
    if (!link || event.defaultPrevented || link.closest("[data-bestiary-links=\"true\"]")) return;
    event.preventDefault();
    void openCard(link.dataset.bestiaryCreature, { trigger: link }).then(opened => {
      if (opened === false) notify("找不到這隻生物的資料。", "warning");
    });
  });

  // 其他分頁改了書籤：重畫開著的視窗（一律經 dndStorage 重讀，不用 event.newValue）。
  globalScope.addEventListener?.("storage", event => {
    if (event.key === null || event.key === BOOKMARK_KEY) bookmarksChanged();
  });

  globalScope.BestiaryViewer = Object.freeze({
    BOOKMARK_KEY,
    BOOKMARK_LIMIT,
    getReferenceMeta: row => [crLabel(row.cr), sizeTypeText(row)].join("｜"),
    open: (options = {}) => openList("browse", options),
    openPicker: (options = {}) => openList("pick", options),
    openCard,
    // 原本的搜尋與書籤仍可在跑團擲骰。玩家生物清單只供查閱。
    openFromReference: (id, trigger, { links, readOnly = false } = {}) =>
      openCard(id, { trigger, browse: true, tabletop: !readOnly && inPlay(), links, readOnly }),
    createCardElement,
    decorateCard,
    readBookmarks,
    toggleBookmark,
    linkCreatureNames,
    // 自訂生物改了（UserContent）：重畫開著的清單與資料卡的書籤鈕。
    refresh: refreshAll
  });
})(window);
