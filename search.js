/**
 * 法術與裝備搜尋 UI（傳統 defer script，無額外 runtime dependency）。
 *
 * 其他專案整合契約：
 * - 沿用 index.html 的 spell-search-*、equipment-search-* 表單／結果 DOM，
 *   以及 css/sheet-equipment.css、css/sheet-spells.css 對應的搜尋與 equipment-detail-* 樣式。
 * - 法術來源：SpellCatalog.getAllSpells/getClassIds/getDisplayName；
 *   結果點擊交給 window.autoPrepareSpellFromFeature(spellId, trigger)，
 *   由宿主負責詳情、準備法術與角色資料保存。
 * - 裝備來源：equipment-content.generated.js 的 globalThis 陣列，及 equipment-notes.js
 *   產生的 #equipment-notes-section（summary、小文字區、品名連結結構需相容）。
 *   索引於首次搜尋建立；務必等資料與說明 DOM 就緒再開放操作。
 * - 詳情的「加入購物清單」讀取 equipment-notes.js 的 EQUIPMENT_SHOP_ITEMS，
 *   交給 equipment-shop.js 的 window.EquipmentShop；商店內改用
 *   openEquipmentDetailDialog() 以 AppDialog 疊在商店視窗上；物品欄的物品視窗以
 *   renderEquipmentDetailInto() 把同一份內容畫進自己的視窗。
 * - 此檔放在 equipment-content.generated.js 之後，以帶版本的 <script defer src> 載入。
 *   HTML 與 CSS 不由此檔產生；搜尋開關／切頁由 scroll-to-top.js 負責。
 * - 保留 window.searchAllSpells、clearSpellSearchResults、applyEquipmentFilter，
 *   供浮動工具列與 onboarding-tour.js 還原狀態使用。
 * - 搜尋輸入為暫存狀態；宿主的分享與 autosave 仍須排除這兩個輸入欄位。
 */
(function (globalScope) {
  "use strict";

  function escapeRegExp(text) {
    return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // 法術搜尋
  const SPELL_SEARCH_CLASS_LABELS = {
    // 跨專案支援；實際法術歸屬由 SpellCatalog.getClassIds() 的 artificer 決定。
    artificer: "奇械師",
    bard: "吟遊詩人",
    cleric: "牧師",
    druid: "德魯伊",
    paladin: "聖騎士",
    ranger: "遊俠",
    sorcerer: "術士",
    warlock: "契術師",
    wizard: "法師"
  };
  const SPELL_SEARCH_CLASS_SHORT_LABELS = {
    artificer: "奇",
    bard: "吟",
    cleric: "牧",
    druid: "德",
    paladin: "聖",
    ranger: "遊",
    sorcerer: "術",
    warlock: "契",
    wizard: "法"
  };
  const SPELL_SEARCH_LEVEL_LABELS = {
    cantrips: "戲法",
    "1": "一環",
    "2": "二環",
    "3": "三環",
    "4": "四環",
    "5": "五環",
    "6": "六環",
    "7": "七環",
    "8": "八環",
    "9": "九環"
  };
  const SPELL_SEARCH_LEVEL_ORDER = ["cantrips", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
  const SPELL_SEARCH_CLASS_ALIASES = {
    ...Object.fromEntries(Object.entries(SPELL_SEARCH_CLASS_LABELS).map(([classId, label]) => [label, classId])),
    "詩人": "bard",
    "吟遊": "bard",
    "小D": "druid",
    "小德": "druid",
    "聖騎": "paladin",
    "契術": "warlock",
    "邪術": "warlock",
    "邪術師": "warlock",
    "魔導": "warlock",
    "魔導師": "warlock",
    "魔導士": "warlock",
    "奇械": "artificer"
  };
  let spellSearchIndex = null;
  let spellSearchRevision = -1;

  // 自創法術（內容庫的使用者法術，16.2a：搜尋與查閱都列）：查閱用的形狀，classIds 是職業清單。只有網站版，沒有 SRD 版。
  function getUserReferenceSpells() {
    // 其他專案整合的目錄可能沒有 getAllSpells（只有查閱 API）：那時沒有自創法術。
    return (SpellCatalog.getAllSpells?.() || []).filter(spell => spell.source === "user").map(spell => ({
      spellId: spell.spellId, nameZh: spell.nameZh, nameEn: spell.nameEn, level: spell.level, playable: true,
      classIds: SpellCatalog.getClassIds(spell.spellId), source: "user"
    }));
  }
  const isUserReference = spell => spell?.source === "user";

  function initializeSpellSearchIndex() {
    const revision = SpellCatalog.getUserSpellRevision?.() ?? 0;
    if (spellSearchIndex && revision === spellSearchRevision) return;
    spellSearchRevision = revision;
    // 搜尋全部 SRD 法術：角色可用的法術也搜尋網站版說明；只供查閱的法術（沒有網站版；目前沒有）只搜尋名稱。自創法術接在最後。
    spellSearchIndex = [...SpellCatalog.getAllReferenceSpells(), ...getUserReferenceSpells()].map(reference => {
      const spell = SpellCatalog.getSpell(reference.spellId);
      return {
        spellId: reference.spellId,
        spell: spell || reference,
        user: isUserReference(reference),
        levelKey: reference.level === 0 ? "cantrips" : String(reference.level),
        classKeys: [...reference.classIds],
        searchText: `${reference.nameZh}\n${reference.nameEn}\n${reference.nameZh} ${reference.nameEn}\n${spell?.desc || ""}`.toLowerCase()
      };
    });
  }

  function parseSpellClassSearch(keyword) {
    const query = keyword.replace(/\s+/g, "");
    for (const [alias, classId] of Object.entries(SPELL_SEARCH_CLASS_ALIASES)) {
      if (!query.startsWith(alias)) continue;
      const suffix = query.slice(alias.length);
      if (suffix === "法術") return { classId, levelKey: null };
      const levelText = suffix.replace(/法術$/, "");
      const levelKey = SPELL_SEARCH_LEVEL_ORDER.find(key =>
        levelText === SPELL_SEARCH_LEVEL_LABELS[key] || (key !== "cantrips" && levelText === `${key}環`)
      );
      if (levelKey) return { classId, levelKey };
    }
    return null;
  }

  function clearSpellSearchResults() {
    const results = document.getElementById("spell-search-results");
    const summary = document.getElementById("spell-search-summary");
    const list = document.getElementById("spell-search-result-list");
    if (summary) summary.textContent = "";
    if (list) list.replaceChildren();
    results?.classList.add("is-hidden");
  }

  function searchAllSpells() {
    const searchInput = document.getElementById("spell-search");
    const results = document.getElementById("spell-search-results");
    const summary = document.getElementById("spell-search-summary");
    const list = document.getElementById("spell-search-result-list");
    const keyword = (searchInput?.value || "").trim();
    if (!keyword || !results || !summary || !list) {
      clearSpellSearchResults();
      return;
    }
    initializeSpellSearchIndex();
    const classSearch = parseSpellClassSearch(keyword);
    const matches = (spellSearchIndex || []).filter(match => classSearch
      ? match.classKeys.includes(classSearch.classId) && (!classSearch.levelKey || match.levelKey === classSearch.levelKey)
      : match.searchText.includes(keyword.toLowerCase()));
    // 自創法術排在同一環最後。
    if (classSearch) matches.sort((a, b) => a.spell.level - b.spell.level || Number(a.user) - Number(b.user)
      || (a.user && b.user ? 0 : a.spell.nameEn.localeCompare(b.spell.nameEn, "en")));
    const groupedMatches = new Map();
    matches.forEach(match => {
      const groupKey = `${match.levelKey}\u0000${match.spellId}`;
      const group = groupedMatches.get(groupKey);
      if (group) group.classKeys.push(...match.classKeys);
      else groupedMatches.set(groupKey, { spellId: match.spellId, spell: match.spell, user: match.user, levelKey: match.levelKey, classKeys: [...match.classKeys] });
    });
    const fragment = document.createDocumentFragment();
    groupedMatches.forEach(({ spellId, user, levelKey, classKeys }) => {
      const row = document.createElement("div");
      row.className = "spell-search-result-item";
      row.setAttribute("role", "listitem");
      const labels = [...new Set(classKeys)].map(classId => SPELL_SEARCH_CLASS_SHORT_LABELS[classId] || SPELL_SEARCH_CLASS_LABELS[classId] || classId).join("");
      row.append(`(${labels})${SPELL_SEARCH_LEVEL_LABELS[levelKey] || levelKey}-`);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "spell-search-result-name";
      const reference = SpellCatalog.getReferenceSpell(spellId);
      // 名稱一律當文字顯示（自創法術的名稱是玩家寫的；getDisplayName 只在分享頁加「(自創)」）。
      button.textContent = SpellCatalog.getDisplayName(spellId) || (reference ? `${reference.nameZh} ${reference.nameEn}` : "");
      button.setAttribute("aria-label", `查看${button.textContent}的法術詳情`);
      // 只供查閱的法術只開詳情（SRD 版），不詢問是否準備；自創法術和角色可用的內建法術一樣問要不要準備。
      button.addEventListener("click", () => user || reference?.playable
        ? globalScope.autoPrepareSpellFromFeature(spellId, button)
        : globalScope.quickBuild?.openSpellDetail?.(reference, button));
      row.appendChild(button);
      fragment.appendChild(row);
    });
    list.replaceChildren(fragment);
    summary.textContent = groupedMatches.size ? `找到 ${groupedMatches.size} 筆結果`
      : classSearch ? `找不到符合「${keyword}」的法術` : `找不到包含「${keyword}」的法術`;
    results.classList.remove("is-hidden");
  }

  document.getElementById("spell-search-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    searchAllSpells();
  });

  function openSpellBrowser(trigger) {
    const body = document.createElement("div");
    body.className = "spell-browser";
    const fields = document.createElement("div");
    fields.className = "spell-browser-fields";
    const createSelect = (field, labelText) => {
      const label = document.createElement("label");
      label.textContent = labelText;
      const select = document.createElement("select");
      select.id = `spell-browse-${field}`;
      select.dataset.stateTransient = "true";
      label.appendChild(select);
      fields.appendChild(label);
      return select;
    };
    const option = (value, label) => {
      const node = document.createElement("option");
      node.value = value;
      node.textContent = label;
      return node;
    };
    const classSelect = createSelect("class", "職業");
    const ringSelect = createSelect("ring", "環位");
    const nameSelect = createSelect("name", "法術名稱");
    // 全部 SRD 法術（戲法至九環）；只供查閱的法術只有 SRD 版詳情。自創法術接在最後（只有網站版）。
    const allSpells = [...SpellCatalog.getAllReferenceSpells(), ...getUserReferenceSpells()];
    const classes = new Set(allSpells.flatMap(spell => spell.classIds));
    classSelect.append(option("", "全部職業"), ...Object.entries(SPELL_SEARCH_CLASS_LABELS)
      .filter(([id]) => classes.has(id)).map(([id, label]) => option(id, label)));
    // 環位選單只列所選職業有法術的環位（例如聖騎士沒有戲法）。
    const refreshRingOptions = () => {
      const previous = ringSelect.value;
      const levels = [...new Set(allSpells.filter(spell => !classSelect.value || spell.classIds.includes(classSelect.value))
        .map(spell => spell.level))].sort((a, b) => a - b);
      ringSelect.replaceChildren(option("", "所有環位"), ...levels
        .map(level => option(String(level), SPELL_SEARCH_LEVEL_LABELS[level === 0 ? "cantrips" : String(level)])));
      ringSelect.value = [...ringSelect.options].some(item => item.value === previous) ? previous : "";
    };
    refreshRingOptions();
    const detail = document.createElement("div");
    detail.className = "spell-browser-detail output small-text";
    detail.setAttribute("aria-live", "polite");
    const showDetail = () => {
      const reference = SpellCatalog.getReferenceSpell(nameSelect.value);
      const spell = SpellCatalog.getSpell(nameSelect.value);
      const renderSite = spell ? site => { globalScope.appendSpellDescription(site, spell.spellId, spell.desc || "—"); } : null;
      if (reference && typeof globalScope.createSpellVersionView === "function") {
        detail.replaceChildren(globalScope.createSpellVersionView(reference.spellId, renderSite));
      } else if (spell) {
        detail.replaceChildren();
        renderSite(detail);
      }
      else detail.textContent = "請選擇法術，查看完整描述。";
    };
    const refreshOptions = () => {
      const previous = nameSelect.value;
      const spells = allSpells.filter(spell => (!classSelect.value || spell.classIds.includes(classSelect.value))
        && (!ringSelect.value || spell.level === Number(ringSelect.value)))
        .sort((a, b) => a.level - b.level || Number(isUserReference(a)) - Number(isUserReference(b)) || a.nameZh.localeCompare(b.nameZh, "zh-Hant"));
      // 自創法術收進最後一組「自創法術」（規劃 21.24）。
      nameSelect.replaceChildren(option("", spells.length ? "請選擇法術" : "此職業沒有該環位法術"));
      window.appendUserGroupedOptions(nameSelect, spells.map(spell => isUserReference(spell)
        ? { value: spell.spellId, label: SpellCatalog.getDisplayName(spell.spellId), user: true }
        : { value: spell.spellId, label: `${spell.nameZh} ${spell.nameEn}` }), "spell");
      nameSelect.disabled = spells.length === 0;
      nameSelect.value = spells.some(spell => spell.spellId === previous) ? previous : "";
      showDetail();
    };
    classSelect.addEventListener("change", () => {
      refreshRingOptions();
      refreshOptions();
    });
    ringSelect.addEventListener("change", refreshOptions);
    nameSelect.addEventListener("change", showDetail);
    body.append(fields, detail);
    refreshOptions();
    return globalScope.AppDialog.showContent({ title: "查閱法術", content: body, variant: "spell-browser",
      confirmLabel: "關閉", trigger, allowNested: true });
  }

  document.getElementById("spell-browse-button")?.addEventListener("click", event => openSpellBrowser(event.currentTarget));

  // 裝備搜尋與結果詳情
  function splitEquipmentSearchText(text) {
    return String(text || "")
      .split(/\n\s*\n+/)
      .map(chunk => chunk.trim())
      .filter(Boolean);
  }

  function buildTextSegment(text) {
    const normalized = String(text || "").trim();
    return normalized ? { type: "text", text: normalized, matchText: normalized.toLowerCase() } : null;
  }

  function buildTableSegment(preamble, tableNode) {
    const preambleText = String(preamble || "").trim();
    const tableText = (tableNode?.innerText || tableNode?.textContent || "").trim();
    const matchText = [preambleText, tableText].filter(Boolean).join("\n").toLowerCase();
    if (!matchText) return null;
    return {
      type: "table-bundle",
      text: preambleText,
      tableHtml: tableNode?.outerHTML || "",
      matchText
    };
  }

  function createHighlightedFragment(text, keyword) {
    const fragment = document.createDocumentFragment();
    const source = String(text || "");
    const needle = String(keyword || "").trim();
    if (!needle) {
      fragment.appendChild(document.createTextNode(source));
      return fragment;
    }

    const pattern = new RegExp(`(${escapeRegExp(needle)})`, "gi");
    let lastIndex = 0;

    source.replace(pattern, (match, _group, offset) => {
      if (offset > lastIndex) {
        fragment.appendChild(document.createTextNode(source.slice(lastIndex, offset)));
      }
      const mark = document.createElement("mark");
      mark.className = "equipment-search-highlight";
      mark.textContent = match;
      fragment.appendChild(mark);
      lastIndex = offset + match.length;
      return match;
    });

    if (lastIndex < source.length) {
      fragment.appendChild(document.createTextNode(source.slice(lastIndex)));
    }

    return fragment;
  }

  function createEquipmentSearchBlock(segment, keyword = "") {
    const block = document.createElement("div");
    block.className = "equipment-search-block";
    block.style.whiteSpace = "pre-line";

    if (segment?.type === "table-bundle") {
      if (segment.text) {
        const textBlock = document.createElement("div");
        textBlock.style.whiteSpace = "pre-line";
        textBlock.appendChild(createHighlightedFragment(segment.text, keyword));
        block.appendChild(textBlock);
      }

      if (segment.tableHtml) {
        const tableWrap = document.createElement("div");
        tableWrap.className = "equipment-search-table-wrap";
        tableWrap.innerHTML = segment.tableHtml;
        const table = tableWrap.querySelector("table");
        if (table && keyword) {
          Array.from(table.querySelectorAll("th, td")).forEach((cell) => {
            const cellText = cell.textContent || "";
            cell.textContent = "";
            cell.appendChild(createHighlightedFragment(cellText, keyword));
          });
        }
        block.appendChild(tableWrap);
      }
      return block;
    }

    block.appendChild(createHighlightedFragment(segment?.text || "", keyword));
    return block;
  }

  function getEquipmentTableSegments(body) {
    const segments = [];
    let textBuffer = "";

    const pushTextSegments = () => {
      splitEquipmentSearchText(textBuffer).forEach((segment) => {
        const textSegment = buildTextSegment(segment);
        if (textSegment) segments.push(textSegment);
      });
      textBuffer = "";
    };

    Array.from(body?.childNodes || []).forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        textBuffer += node.textContent || "";
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const tagName = node.tagName.toUpperCase();
      if (tagName === "BR") {
        textBuffer += "\n";
        return;
      }

      if (tagName === "TABLE") {
        const preambleSegments = splitEquipmentSearchText(textBuffer);
        const standaloneSegments = preambleSegments.slice(0, -1);
        standaloneSegments.forEach((segment) => {
          const textSegment = buildTextSegment(segment);
          if (textSegment) segments.push(textSegment);
        });
        const preamble = preambleSegments[preambleSegments.length - 1] || textBuffer.trim();
        const tableSegment = buildTableSegment(preamble, node);
        if (tableSegment) segments.push(tableSegment);
        textBuffer = "";
        return;
      }

      // 購買連結會把「強酸（25 金幣）」等品名中的名稱包成 <a>。
      // 此處若在行內元素後補換行，名稱與價格會被拆成兩行，進而無法建立搜尋索引。
      textBuffer += node.textContent || "";
    });

    pushTextSegments();
    return segments.filter(Boolean);
  }

  const equipmentSegmentBuilders = [
    {
      key: "table-bundle",
      match: (_detail, body) => Boolean(body?.querySelector("table")),
      build: (_detail, body) => getEquipmentTableSegments(body)
    },
    {
      key: "blank-line",
      match: () => true,
      build: (_detail, _body, sourceText) => splitEquipmentSearchText(sourceText)
        .map((segment) => buildTextSegment(segment))
        .filter(Boolean)
    }
  ];

  function getEquipmentSegments(detail, body, sourceText) {
    const builder = equipmentSegmentBuilders.find((candidate) => candidate.match(detail, body));
    return builder ? builder.build(detail, body, sourceText) : [];
  }

  const EQUIPMENT_SEARCH_CATALOGS = [
    { source: "weapons_simple_melee", category: "武器", subtype: "簡易近戰武器", kind: "weapon" },
    { source: "weapons_simple_ranged", category: "武器", subtype: "簡易遠程武器", kind: "weapon" },
    { source: "weapons_martial_melee", category: "武器", subtype: "軍用近戰武器", kind: "weapon" },
    { source: "weapons_martial_ranged", category: "武器", subtype: "軍用遠程武器", kind: "weapon" },
    { source: "armors", category: "護甲", subtype: "護甲", kind: "armor" },
    { source: "shield", category: "盾牌", subtype: "盾牌", kind: "armor" }
  ];
  let equipmentSearchIndex = null;
  let equipmentDetailTrigger = null;

  function getEquipmentEnglishName(name) {
    return globalThis.EQUIPMENT_ENGLISH_NAMES?.[String(name || "").trim()] || "";
  }

  // 多種品項：表格列與樂器／賭具變體，沿用整組說明。
  function getEquipmentVariantNames(entry) {
    const names = entry.kind === "tool"
      ? globalScope.ToolProficiencyCatalog?.groups.find(group => group.label === entry.name)?.options || []
      : [];
    const tableNames = [];
    if (entry.tableHtml) {
      const template = document.createElement("template");
      template.innerHTML = entry.tableHtml;
      template.content.querySelectorAll("tbody tr").forEach(row => tableNames.push(row.cells[0]?.textContent?.trim() || ""));
    }
    return [...names, ...tableNames].filter(Boolean);
  }

  function withEquipmentEnglishSearchText(entry) {
    const englishNames = [entry.name, ...getEquipmentVariantNames(entry)].map(getEquipmentEnglishName).filter(Boolean);
    if (englishNames.length) entry.searchText += `\n${englishNames.join("\n").toLowerCase()}`;
    return entry;
  }

  // 個別品項列在所屬項目之後，點擊時開啟所屬詳情並預選該品項。
  function withEquipmentVariantEntries(entry) {
    return [entry, ...getEquipmentVariantNames(entry).map(name => ({
      name,
      category: entry.name,
      subtype: entry.subtype,
      kind: entry.kind,
      parent: entry,
      searchText: `${name}\n${getEquipmentEnglishName(name)}`.toLowerCase()
    }))];
  }

  function equipmentTextEntry(segment, category, kind) {
    const text = String(segment?.text || "").trim();
    const firstLine = text.split("\n", 1)[0].trim();
    const pricedName = firstLine.match(/^(.+?)（[^）]+）$/u)?.[1]?.trim();
    const name = pricedName || (kind === "property" || kind === "mastery" ? firstLine : "");
    if (!name) return null;
    return {
      name,
      category,
      subtype: category,
      kind,
      text,
      tableHtml: segment?.tableHtml || "",
      searchText: `${name}\n${text}`.toLowerCase()
    };
  }

  function getEquipmentNoteEntries(summaryLabel, category, kind) {
    const detail = Array.from(document.querySelectorAll("#equipment-notes-section details")).find(candidate =>
      candidate.querySelector(":scope > summary")?.textContent?.trim() === summaryLabel
    );
    const body = detail?.querySelector(":scope > .small-text");
    if (!detail || !body) return [];
    // 已收合的 details 在部分瀏覽器中不會回傳 innerText；一律以 textContent
    // 建立索引，避免冒險用品等收合清單遺漏搜尋結果。
    const sourceText = (body.textContent || "").trim();
    return getEquipmentSegments(detail, body, sourceText).reduce((entries, segment) => {
      const entry = equipmentTextEntry(segment, category, kind);
      if (entry) {
        entries.push(entry);
      } else if (segment?.tableHtml && entries.length) {
        entries[entries.length - 1].tableHtml = segment.tableHtml;
        entries[entries.length - 1].searchText += `\n${segment.matchText || ""}`;
      }
      return entries;
    }, []);
  }

  function initializeEquipmentSearchIndex() {
    if (equipmentSearchIndex) return;
    equipmentSearchIndex = [];

    EQUIPMENT_SEARCH_CATALOGS.forEach(({ source, category, subtype, kind }) => {
      const items = Array.isArray(globalThis[source]) ? globalThis[source] : [];
      items.forEach((data) => {
        const name = String(data?.名稱 || "").trim();
        if (!name) return;
        equipmentSearchIndex.push({
          name, category, subtype, kind, data,
          searchText: Object.values(data).filter(Boolean).join("\n").toLowerCase()
        });
      });
    });

    equipmentSearchIndex.push(
      ...getEquipmentNoteEntries("工匠工具", "工具", "tool"),
      ...getEquipmentNoteEntries("其他工具", "工具", "tool"),
      ...getEquipmentNoteEntries("冒險用品", "冒險用品", "adventuring-gear")
    );
    equipmentSearchIndex = equipmentSearchIndex.map(withEquipmentEnglishSearchText).flatMap(withEquipmentVariantEntries);
  }

  function ensureEquipmentDetailModal() {
    let modal = document.getElementById("equipment-detail-modal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "equipment-detail-modal";
    modal.inert = true;
    modal.setAttribute("aria-hidden", "true");
    modal.innerHTML = `
      <section class="equipment-detail-modal__card" role="dialog" aria-modal="true" aria-labelledby="equipment-detail-title equipment-detail-title-en">
        <header class="equipment-detail-modal__header">
          <div><span id="equipment-detail-category" class="equipment-detail-modal__category"></span><div class="equipment-detail-modal__title"><h2 id="equipment-detail-title"></h2><span id="equipment-detail-title-en" class="equipment-detail-english" lang="en"></span></div></div>
          <button type="button" class="equipment-detail-modal__close" aria-label="關閉裝備詳情">×</button>
        </header>
        <div id="equipment-detail-content" class="equipment-detail-modal__content" tabindex="0"></div>
        <footer class="equipment-detail-modal__actions"></footer>
      </section>`;
    document.body.appendChild(modal);
    modal.addEventListener("click", (event) => {
      const trigger = event.target.closest?.("[data-equipment-rule-kind][data-equipment-rule]");
      if (!trigger) return;
      const kind = trigger.dataset.equipmentRuleKind;
      const name = trigger.dataset.equipmentRule;
      const description = globalThis.WEAPON_RULE_DESCRIPTIONS?.[kind]?.[name];
      if (!description) return;
      const category = kind === "mastery" ? "精通" : kind === "armor" ? "防具規則" : "武器屬性";
      window.AppDialog.showMessage({ title: `${category}：${name}`, message: description, trigger });
    });
    modal.querySelector(".equipment-detail-modal__close")?.addEventListener("click", closeEquipmentDetail);
    modal.addEventListener("click", event => { if (event.target === modal) closeEquipmentDetail(); });
    modal.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeEquipmentDetail();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...modal.querySelectorAll("button:not(:disabled), select:not(:disabled), [tabindex='0']")].filter(element => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    return modal;
  }

  function renderEquipmentRuleLink(value, kind, specifiedName) {
    const label = String(value);
    const name = specifiedName || label.trim().replace(/\s*[（(].*$/u, "");
    if (!globalThis.WEAPON_RULE_DESCRIPTIONS?.[kind]?.[name]) return escapeHtml(label);
    return `<button type="button" class="weapon-rule-link" data-equipment-rule-kind="${kind}" data-equipment-rule="${escapeHtml(name)}" aria-haspopup="dialog">${escapeHtml(label)}</button>`;
  }

  function renderEquipmentProperty(value) {
    const label = String(value);
    const bracket = label.search(/[（(]/u);
    if (bracket < 0) return renderEquipmentRuleLink(label, "property");
    const suffix = label.slice(bracket).split(/(射程)/u).map(part =>
      part === "射程" ? renderEquipmentRuleLink(part, "property") : escapeHtml(part)
    ).join("");
    return renderEquipmentRuleLink(label.slice(0, bracket), "property") + suffix;
  }

  function renderEquipmentField(key, value) {
    if (key === "精通") {
      const english = globalThis.WEAPON_MASTERY_ENGLISH_NAMES?.[String(value).trim()];
      return renderEquipmentRuleLink(value, "mastery")
        + (english ? ` <span class="equipment-detail-english" lang="en">${escapeHtml(english)}</span>` : "");
    }
    if (key === "力量需求" && value !== "-") return renderEquipmentRuleLink(value, "armor", "力量需求");
    if (key === "隱匿懲罰" && value === "劣勢") return renderEquipmentRuleLink(value, "armor", "隱匿劣勢");
    return escapeHtml(String(value));
  }

  function renderEquipmentDataDetail(entry) {
    const excludedKeys = new Set(["名稱", "分類"]);
    const fields = Object.entries(entry.data || {}).filter(([key, value]) =>
      !excludedKeys.has(key) && value && value !== "--" && !key.startsWith("屬性")
    );
    const properties = Object.entries(entry.data || {})
      .filter(([key, value]) => key.startsWith("屬性") && value && value !== "--")
      .map(([, value]) => value);
    const classification = entry.data?.分類 || entry.subtype;
    return `
      <div class="equipment-detail-tags"><span>${escapeHtml(classification)}</span>${properties.map(value => `<span>${renderEquipmentProperty(value)}</span>`).join("")}</div>
      <dl class="equipment-detail-stats">${fields.map(([key, value]) => `<div><dt>${escapeHtml(key)}</dt><dd>${renderEquipmentField(key, value)}</dd></div>`).join("")}</dl>`;
  }

  function renderEquipmentTextDetail(entry) {
    const lines = String(entry.text || "").split("\n");
    const firstLine = lines.shift()?.trim() || "";
    const meta = firstLine.slice(entry.name.length).trim();
    const description = lines.join("\n").trim();
    return `${meta ? `<div class="equipment-detail-tags"><span>${escapeHtml(meta.replace(/^（|）$/gu, ""))}</span></div>` : ""}
      ${description ? `<div class="equipment-detail-description">${escapeHtml(description)}</div>` : ""}
      ${entry.tableHtml ? `<div class="equipment-detail-table">${entry.tableHtml}</div>` : ""}`;
  }

  // 商店品項由 equipment-notes.js 依說明原文整理；此處只挑出屬於該詳情的品項。
  function getEquipmentShopItems(entry) {
    return (globalThis.EQUIPMENT_SHOP_ITEMS || []).filter(item => item.name === entry.name || item.group === entry.name);
  }

  function formatShopItemLabel(item) {
    return `${item.variant ? `${item.name}（${item.variant}）` : item.name}，${item.amount} ${item.currency}`;
  }

  function renderEquipmentShopActions(entry, modal, selectedName = "") {
    const actions = modal.querySelector(".equipment-detail-modal__actions");
    actions.replaceChildren();
    const items = getEquipmentShopItems(entry);
    actions.hidden = !items.length || !globalScope.EquipmentShop;
    if (actions.hidden) return;

    const openShop = (options) => {
      const trigger = equipmentDetailTrigger;
      closeEquipmentDetail();
      globalScope.EquipmentShop.open({ ...options, trigger });
    };
    const button = document.createElement("button");
    button.type = "button";
    // 法術卷軸須在商店選擇環階與法術，其他品項直接加入購物清單。
    if (items.some(item => Number.isInteger(item.spellLevel))) {
      button.textContent = "前往商店選擇法術";
      button.addEventListener("click", () => openShop({ focusName: entry.name }));
      actions.appendChild(button);
      return;
    }
    let select;
    if (items.length > 1) {
      select = document.createElement("select");
      select.setAttribute("aria-label", "選擇購買品項");
      items.forEach((item, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = formatShopItemLabel(item);
        select.appendChild(option);
      });
      const selectedIndex = items.findIndex(item => item.name === selectedName);
      if (selectedIndex >= 0) select.value = String(selectedIndex);
      actions.appendChild(select);
    }
    button.textContent = "加入購物清單";
    button.addEventListener("click", () => openShop({ addKey: items[select ? Number(select.value) : 0].key }));
    actions.appendChild(button);
  }

  // 詳情表格是說明原文的複本：品名連結改回純文字，並補上英文名稱。
  // 一般商店也賣的魔法物品（治療藥水、法術卷軸）標題行之後顯示魔法物品的說明。
  function renderEquipmentDetailContent(content, entry) {
    const magicItem = globalScope.MagicItemShop && globalScope.MagicItemCatalog?.getByEquipmentName(entry.name);
    if (magicItem) {
      content.innerHTML = renderEquipmentTextDetail({ ...entry, text: String(entry.text || "").split("\n")[0] });
      globalScope.MagicItemShop.renderDetail(content, magicItem.id, { hideSitePrice: true });
      return;
    }
    content.innerHTML = entry.data ? renderEquipmentDataDetail(entry) : renderEquipmentTextDetail(entry);
    content.querySelectorAll(".equipment-detail-table .equipment-item-link").forEach(link => link.replaceWith(link.textContent));
    content.querySelectorAll(".equipment-detail-table tbody tr").forEach(row => {
      const english = getEquipmentEnglishName(row.cells[0]?.textContent);
      if (!english) return;
      const label = document.createElement("span");
      label.className = "equipment-detail-english";
      label.lang = "en";
      label.textContent = english;
      row.cells[0].append(" ", label);
    });
  }

  function openEquipmentDetail(resultEntry, trigger) {
    const entry = resultEntry.parent || resultEntry;
    const modal = ensureEquipmentDetailModal();
    equipmentDetailTrigger = trigger || document.activeElement;
    modal.querySelector("#equipment-detail-category").textContent = entry.subtype || entry.category;
    modal.querySelector("#equipment-detail-title").textContent = entry.name;
    const englishTitle = modal.querySelector("#equipment-detail-title-en");
    englishTitle.textContent = getEquipmentEnglishName(entry.name);
    englishTitle.hidden = !englishTitle.textContent;
    const content = modal.querySelector("#equipment-detail-content");
    renderEquipmentDetailContent(content, entry);
    renderEquipmentShopActions(entry, modal, resultEntry.parent ? resultEntry.name : "");
    content.scrollTop = 0;
    modal.inert = false;
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    document.documentElement.classList.add("equipment-detail-open");
    modal.querySelector(".equipment-detail-modal__close")?.focus();
  }

  function findEquipmentEntryByName(value) {
    const name = String(value || "").trim();
    if (!name) return null;
    initializeEquipmentSearchIndex();
    // 樂器、賭具的個別選項沿用搜尋中的整組說明，不另複製規則文本。
    const toolGroup = globalScope.ToolProficiencyCatalog?.groups.find(group => group.options.includes(name));
    return equipmentSearchIndex.find(candidate => candidate.name === name)
      || equipmentSearchIndex.find(candidate => candidate.kind === "tool" && candidate.name === toolGroup?.label)
      || null;
  }

  function openEquipmentDetailByName(value, trigger) {
    const entry = findEquipmentEntryByName(value);
    if (!entry) return false;
    openEquipmentDetail(entry, trigger);
    return true;
  }

  // AppDialog 內的詳情內容（分類／英文名一行與說明本文），規則連結點了以 AppDialog 開啟。
  function buildEquipmentDetailDialogParts(entry) {
    const meta = document.createElement("p");
    meta.className = "equipment-detail-dialog__meta";
    meta.textContent = entry.subtype || entry.category;
    const english = getEquipmentEnglishName(entry.name);
    if (english) {
      const label = document.createElement("span");
      label.className = "equipment-detail-english";
      label.lang = "en";
      label.textContent = english;
      meta.append("｜", label);
    }
    const content = document.createElement("div");
    content.className = "equipment-detail-dialog__content";
    renderEquipmentDetailContent(content, entry);
    content.addEventListener("click", (event) => {
      const ruleTrigger = event.target.closest?.("[data-equipment-rule-kind][data-equipment-rule]");
      if (!ruleTrigger) return;
      const kind = ruleTrigger.dataset.equipmentRuleKind;
      const name = ruleTrigger.dataset.equipmentRule;
      const description = globalThis.WEAPON_RULE_DESCRIPTIONS?.[kind]?.[name];
      if (!description) return;
      const category = kind === "mastery" ? "精通" : kind === "armor" ? "防具規則" : "武器屬性";
      window.AppDialog.showMessage({ title: `${category}：${name}`, message: description, trigger: ruleTrigger });
    });
    return [meta, content];
  }

  // 物品欄的物品視窗把同一份詳情畫在自己的視窗裡；找不到物品時回傳 false。
  function renderEquipmentDetailInto(container, value) {
    const resultEntry = findEquipmentEntryByName(value);
    if (!resultEntry) return false;
    container.append(...buildEquipmentDetailDialogParts(resultEntry.parent || resultEntry));
    return true;
  }

  // 商店視窗內的詳情：以可疊加的 AppDialog 呈現同一份內容，關閉後回到商店。
  function openEquipmentDetailDialog(value, trigger, { stackOnTrigger = false } = {}) {
    const resultEntry = findEquipmentEntryByName(value);
    if (!resultEntry) return false;
    const entry = resultEntry.parent || resultEntry;
    window.AppDialog.showMessage({
      title: entry.name,
      variant: "equipment-detail",
      allowNested: true,
      stackOnTrigger,
      trigger,
      confirmLabel: "關閉",
      renderContent(body) {
        body.append(...buildEquipmentDetailDialogParts(entry));
      }
    });
    return true;
  }

  function closeEquipmentDetail() {
    const modal = document.getElementById("equipment-detail-modal");
    if (!modal?.classList.contains("open")) return;
    if (modal.contains(document.activeElement)) equipmentDetailTrigger?.focus?.();
    modal.inert = true;
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
    document.documentElement.classList.remove("equipment-detail-open");
    equipmentDetailTrigger = null;
  }

  function clearEquipmentSearchResults() {
    document.getElementById("equipment-search-results")?.classList.add("is-hidden");
    document.getElementById("equipment-search-summary")?.replaceChildren();
    document.getElementById("equipment-search-result-list")?.replaceChildren();
  }

  function applyEquipmentFilter() {
    const searchEl = document.getElementById("equipment-search");
    const countEl = document.getElementById("equipment-search-count");
    const clearBtn = document.getElementById("equipment-search-clear");
    const results = document.getElementById("equipment-search-results");
    const summary = document.getElementById("equipment-search-summary");
    const list = document.getElementById("equipment-search-result-list");
    if (!searchEl || !results || !summary || !list) return;

    const keyword = searchEl.value.trim();
    if (clearBtn) {
      clearBtn.classList.toggle("is-hidden", !searchEl.value);
    }
    if (!keyword) {
      if (countEl) countEl.textContent = "";
      clearEquipmentSearchResults();
      return;
    }

    initializeEquipmentSearchIndex();
    const normalizedKeyword = keyword.toLowerCase();
    const matches = (equipmentSearchIndex || []).filter(entry => entry.searchText.includes(normalizedKeyword));
    const fragment = document.createDocumentFragment();
    matches.forEach((entry) => {
      const row = document.createElement("div");
      row.className = "equipment-search-result-item";
      row.setAttribute("role", "listitem");
      const category = document.createElement("span");
      category.className = "equipment-search-result-category";
      category.textContent = entry.category;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "equipment-search-result-name";
      button.textContent = entry.name;
      button.setAttribute("aria-label", `查看${entry.name}的${entry.category}詳情`);
      button.addEventListener("click", () => openEquipmentDetail(entry, button));
      row.append(category, button);
      fragment.appendChild(row);
    });
    list.replaceChildren(fragment);
    summary.textContent = matches.length ? `找到 ${matches.length} 筆結果` : `找不到包含「${keyword}」的裝備資料`;
    if (countEl) countEl.textContent = `結果 ${matches.length}`;
    results.classList.remove("is-hidden");
  }

  document.getElementById("equipment-search")?.addEventListener("input", () => {
    document.getElementById("equipment-search-clear")?.classList.toggle(
      "is-hidden",
      !document.getElementById("equipment-search")?.value
    );
  });

  document.getElementById("equipment-search-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    applyEquipmentFilter();
  });

  document.getElementById("equipment-search-clear")?.addEventListener("click", () => {
    const searchEl = document.getElementById("equipment-search");
    if (!searchEl) return;
    searchEl.value = "";
    applyEquipmentFilter();
    searchEl.focus();
  });

  // 說明裡明示類別的引用由目錄解析；一般文字交給原本的排版或擲骰處理。
  function appendRuleReferenceText(target, value, appendPlain = (node, part) => node.append(part)) {
    const text = String(value ?? "");
    let cursor = 0;
    for (const { kind, name, token, index } of ruleReferenceTokens(text)) {
      if (index > cursor) appendPlain(target, text.slice(cursor, index));
      const entry = findRuleReferenceByName(kind, name);
      if (entry) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "rule-reference-link";
        link.textContent = entry.name;
        link.dataset.ruleReference = kind;
        link.dataset.referenceKey = entry.key;
        link.setAttribute("aria-haspopup", "dialog");
        link.setAttribute("aria-label", `查看${entry.name}的${referenceLabels[kind]}詳情`);
        target.appendChild(link);
      } else {
        target.append(token);
      }
      cursor = index + token.length;
    }
    if (cursor < text.length) appendPlain(target, text.slice(cursor));
  }

  // 自創職業、種族與專長說明會經過 HTML 序列化再掛到頁面上。
  document.addEventListener("click", event => {
    const link = event.target.closest?.("button[data-rule-reference]");
    if (link) openRuleReference(link.dataset.ruleReference, link.dataset.referenceKey, link);
  });

  // 公開相容入口；索引與其餘輔助函式保留於模組內。
  // 怪物資料卡的裝備連結（bestiary-viewer.js）：對得到裝備說明才做成連結。
  const hasEquipmentDetail = value => Boolean(findEquipmentEntryByName(value));
  Object.assign(globalScope, { searchAllSpells, clearSpellSearchResults, openSpellBrowser, applyEquipmentFilter, openEquipmentDetailByName, openEquipmentDetailDialog, renderEquipmentDetailInto, hasEquipmentDetail });

  // 作品說明與跑團按鈕共用的資料。內建的名稱索引在首次使用時建立。
  const referenceLabels = Object.freeze({ spell: "法術", equipment: "裝備", magicItem: "魔法物品", userSpell: "自創法術", userItem: "自創物品" });
  const referenceKinds = new Map(Object.entries(referenceLabels).map(([kind, label]) => [label, kind]));
  const referenceLists = new Map();
  const referencesByName = new Map();
  const isUserRuleReference = kind => kind === "userSpell" || kind === "userItem";

  function* ruleReferenceTokens(text) {
    for (const match of text.matchAll(/\{( ?)([^{}：\n]+)：([^{}\n]+)\}/gu)) {
      const [, space, label, rawName] = match;
      const kind = referenceKinds.get(label);
      if (!kind) continue;
      // 舊的 {生物名稱} 可含全形冒號。遇到這種同名時挑選器會在類別前留一格。
      if (!space && globalScope.BestiaryCatalog?.findByName(match[0].slice(1, -1))) continue;
      const name = isUserRuleReference(kind)
        ? rawName.replace(/%(25|2a|7b|7d)/giu, (_match, code) => String.fromCharCode(parseInt(code, 16)))
        : rawName;
      yield { kind, name, token: match[0], index: match.index };
    }
  }

  function formatRuleReference(kind, name) {
    // 自創名稱可含大括號與星號，插入時避開資料連結與粗體語法。
    const value = isUserRuleReference(kind) ? name.replace(/[%*{}]/gu, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`) : name;
    const token = `${referenceLabels[kind]}：${value}`;
    return globalScope.BestiaryCatalog?.findByName(token) ? ` ${token}` : token;
  }

  function listRuleReferences(kind) {
    if (kind === "userSpell") {
      const byName = new Map();
      for (const spell of getUserReferenceSpells()) {
        if (!byName.has(spell.nameZh)) byName.set(spell.nameZh, { key: spell.spellId, name: spell.nameZh, nameEn: spell.nameEn });
      }
      return [...byName.values()];
    }
    if (kind === "userItem") {
      const catalog = globalScope.MagicItemCatalog;
      return catalog.getAll({ includeUser: true }).filter(item => catalog.isUserItemId(item.id)).map(item =>
        ({ key: item.id, name: catalog.getShownName(item.name, { plain: true }), nameEn: item.nameEn }));
    }
    if (referenceLists.has(kind)) return referenceLists.get(kind);
    let rows;
    if (kind === "spell") {
      rows = globalScope.SpellCatalog.getAllReferenceSpells().map(spell =>
        ({ key: spell.spellId, name: spell.nameZh, nameEn: spell.nameEn }));
    } else if (kind === "magicItem") {
      rows = globalScope.MagicItemCatalog.getAll().map(item =>
        ({ key: item.id, name: item.name, nameEn: item.nameEn }));
    } else if (kind === "equipment") {
      // 工具、用品與變體的說明在 DOMContentLoaded 建好，此前不快取不完整的清單。
      if (!document.querySelector("#equipment-notes-section details")) return [];
      initializeEquipmentSearchIndex();
      const magicNames = new Set(globalScope.MagicItemCatalog.getAll().map(item => item.equipmentName).filter(Boolean));
      rows = equipmentSearchIndex.filter(entry => !magicNames.has((entry.parent || entry).name)).map(entry =>
        ({ key: entry.name, name: entry.name, nameEn: getEquipmentEnglishName(entry.name) }));
    } else return [];
    const index = new Map();
    for (const row of rows) {
      if (!index.has(row.name)) index.set(row.name, Object.freeze(row));
    }
    const list = Object.freeze([...index.values()]);
    referencesByName.set(kind, index);
    referenceLists.set(kind, list);
    return list;
  }

  function findRuleReferenceByName(kind, name) {
    const rows = listRuleReferences(kind);
    if (isUserRuleReference(kind)) return rows.find(row => row.name === name) || null;
    return referencesByName.get(kind)?.get(name) || null;
  }

  function openRuleReference(kind, key, trigger) {
    const record = listRuleReferences(kind).find(row => row.key === key);
    if (!record) return false;
    if (kind === "equipment") return openEquipmentDetailDialog(key, trigger, { stackOnTrigger: true });
    if (kind === "spell" || kind === "userSpell") {
      globalScope.Spellbook.openReadOnly(key, trigger, { stackOnTrigger: true });
    } else {
      globalScope.AppDialog.showMessage({
        title: record.name, variant: "equipment-detail", confirmLabel: "關閉", allowNested: true, stackOnTrigger: true, trigger,
        renderContent(body) {
          if (kind !== "userItem" && record.nameEn) {
            const english = document.createElement("p");
            english.className = "equipment-detail-english";
            english.lang = "en";
            english.textContent = record.nameEn;
            body.appendChild(english);
          }
          globalScope.MagicItemShop.renderDetail(body, key, { readOnly: true });
        }
      });
    }
    return true;
  }

  globalScope.RuleReferences = Object.freeze({ labels: referenceLabels, list: listRuleReferences,
    findByName: findRuleReferenceByName, open: openRuleReference, appendText: appendRuleReferenceText,
    formatToken: formatRuleReference, userTokens: text => [...ruleReferenceTokens(text)].filter(({ kind }) => isUserRuleReference(kind)) });

  // 保留法術索引的載入時預建；裝備說明在 DOMContentLoaded 產生，仍延後到搜尋時建立。
  if (document.readyState === "complete") {
    initializeSpellSearchIndex();
  } else {
    document.addEventListener("DOMContentLoaded", initializeSpellSearchIndex, { once: true });
  }
})(window);
