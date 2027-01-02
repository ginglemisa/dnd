(function attachReferenceReader() {
  "use strict";

  const chapters = {
    play: "遊戲玩法", creation: "角色創建", class: "職業與子職", origins: "角色起源",
    feats: "專長說明", gear: "裝備規則", casting: "施法規則", spell: "法術", glossary: "規則詞彙表",
    toolbox: "遊戲工具箱", magic: "魔法物品規則", magicItem: "魔法物品", monsters: "怪物通則", monster: "怪物"
  };
  const labels = { ...chapters, race: "種族", background: "背景", feat: "專長", equipment: "裝備與工具",
    action: "動作", condition: "狀態與危害", skill: "技能", travel: "旅行與環境", trap: "陷阱與毒藥",
    affliction: "詛咒與疾病", encounter: "戰鬥遭遇", mental: "恐懼與壓力", deity: "神祇簡介", league: "冒險者聯盟",
    playerCreature: "野獸與召喚物", monster: "怪物資料" };
  // 論壇開放後改為 true，兩種目錄都會在 DM 工具箱末尾顯示入口。
  const SHOW_TRPG_FORUM = false;
  const dmDirectory = ["DM 工具箱", "travel", "trap", "affliction", "mental", "encounter", "monster", "magic"];
  const monsterRules = "monsters:parts-of-a-stat-block";
  const rulesDirectory = ["遊戲規則", "creation", "play", "action", "skill", "gear", "casting", "condition", "glossary"];
  const directories = [
    ["角色選項", "class", "race", "background", "feat"],
    ["冒險資料", "spell", "equipment", "magicItem", "playerCreature", "deity", "league"],
    rulesDirectory,
    dmDirectory
  ];
  const menuNames = { class: "職業", equipment: "裝備", glossary: "規則速查" };
  const dmGroups = {
    "travel-pace": "travel", "environmental-effects": "travel", poison: "trap", traps: "trap",
    "curses-and-magical-contagions": "affliction", "fear-and-mental-stress": "mental",
    "combat-encounters": "encounter", troubleshooting: "encounter", "creating-a-background": "background"
  };
  const tags = { Action: "動作", Condition: "狀態", Hazard: "危害", Attitude: "態度", "Area of Effect": "效果範圍" };
  const icons = {
    class: "M5 4l7-2 7 2 1 8-3 8-5 2-5-2-3-8zM5 8l7 2 7-2M4 11l6 2v5M20 11l-6 2v5M12 3v4",
    race: "M6 10V8a6 6 0 0 1 12 0v6c0 3-3 6-6 8-3-2-6-5-6-8ZM6 10 1.5 7Q2 13 6 15m12 0q4-2 4.5-8L18 10M6 10q4-1 6-5 2 4 6 5M9 13h1m4 0h1",
    background: "M6 3h13a2 2 0 0 1 0 4h-2M6 3a2 2 0 0 0-2 2v12M6 3a2 2 0 0 1 2 2v12h-6v2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V5a2 2 0 0 1 2-2M10 8h4m-4 4h4m-4 4h3",
    feat: "M8 14l-3 7 4-1 2 2 1-6m4-2 3 7-4-1-2 2-1-6M12 2l3 1 3 2 1 4-2 4-5 3-5-3-2-4 1-4 3-2zM12 5l2 4-2 3-2-3z",
    spell: "M2 6q6-1 10 3 4-4 10-3v13q-5-1-10 2-5-3-10-2zM12 9v12m-7-11 4 1m-4 3 4 1m6-4 4-1m-4 5 4-1M12 2v3M7 3l1 1m9-1-1 1",
    equipment: "M9 5V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1M10 12 4 10V8q0-3 3-3h10q3 0 3 3v2l-6 2M10 10h4v5h-4zM5 10.5V19q0 2 2 2h10q2 0 2-2v-8.5M5 14H2v5h3m14-5h3v5h-3",
    gear: "M8 2l-5 2q3 4 0 8l3 5v4l6 1 6-1v-4l3-5q-3-4 0-8l-5-2a4 4 0 0 1-8 0ZM6 17h12M4 10l8 3 8-3M12 13v4",
    magicItem: "m4 21-1-1 12-13 2 2zM14 8l3 3M9 5h4m-2-2v4m7-4 1 2 2 1-2 1-1 2-1-2-2-1 2-1zm1 10v5m-2.5-2.5h5M5 9v3M3.5 10.5h3",
    monster: "M2 21l4-8 5-4-3-1 4-2-3-3 8 3 2 4 3 3-1 3-5-1-3 1 4 3-5-1-2 4M15 10l1 1M7 13l-4-2 5-1M3 16l-2-1m12-8 5-5-1 4M17 15l1 2",
    action: "M13 2 4 14h7l-1 8 10-13h-8zM3 5h4m-5 4h3m12 9h4m-6 3h4",
    condition: "M3 12a9 9 0 0 0 18 0 9 9 0 0 0-18 0M2 12h5l2-5 4 10 3-7 1 2h5",
    skill: "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20M16 7l-6 3-2 7 6-3zM10 10l4 4M12 3v1m9 8h-1M4 12H3m9 8v1",
    glossary: "M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0 0 4h14M4 5v15M8 3v15m5-15v9l2-2 2 2V3M19 19v2",
    play: "M12 2 22 8v9l-10 5L2 17V8zM2 8l10 4 10-4M12 12v10M7 10l5-8 5 8-5 12z",
    user: "M12 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM4 21v-2c0-3 3-5 8-5s8 2 8 5v2Z",
    search: "M10 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14ZM15 15l6 6",
    clear: "M6 6l12 12M18 6 6 18",
    star: "M12 2l3.1 6.5 7.1 1-5.2 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.2-5 7.1-1Z",
    left: "m15 5-7 7 7 7", right: "m9 5 7 7-7 7", down: "m5 9 7 7 7-7", clock: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v6l3 2",
    deity: "M12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9M12 1.5v3m0 15v3M1.5 12h3m15 0h3M4.6 4.6l2.1 2.1m10.6 10.6 2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1",
    league: "M6 22V3h13l-3.5 4.5L19 12H6",
    playerCreature: "M9 13q3-5 6 0l3 4q2 5-3 4l-3-1-3 1q-5 1-3-4zM2 10a1.8 2.5 0 1 0 3.6 0 1.8 2.5 0 1 0-3.6 0M6.8 5.8a1.9 2.8 0 1 0 3.8 0 1.9 2.8 0 1 0-3.8 0M13.4 5.8a1.9 2.8 0 1 0 3.8 0 1.9 2.8 0 1 0-3.8 0M18.4 10a1.8 2.5 0 1 0 3.6 0 1.8 2.5 0 1 0-3.6 0",
    forum: "M4 4h16q2 0 2 2v10q0 2-2 2H9l-6 4v-4q-1 0-1-2V6q0-2 2-2zM7 9h10M7 13h6",
    external: "M13 4h7v7M20 4 9 15M9 5H4v15h15v-5",
    travel: "m2 20 7-15 5 10 3-6 5 11zM6 12l3 2 3-2",
    trap: "M4 4l4 5 4-6 4 6 4-5v12l-4-4-4 6-4-6-4 4zM4 20h16",
    affliction: "M8 3h8m-6 0v6L4 18q-1 3 2 3h12q3 0 2-3l-6-9V3M7 14h10",
    mental: "M2 12q10-16 20 0-10 16-20 0zM12 8a4 4 0 0 1 0 8 4 4 0 1 1 0-8",
    encounter: "M2 2l4 1 12 12-3 3L3 6zM13.5 19.5l6-6M16.5 16.5l4.5 4.5m-1 1 2-2M12 9 18 3l4-1-1 4-6 6M6 15l3-3M9 18l3-3M4.5 13.5l6 6M7.5 16.5 3 21m-1-1 2 2"
  };
  const iconFor = { casting: "spell", magic: "magicItem", monsters: "monster", creation: "user" };
  const marksKey = "dnd.referenceBookmarks.v1";
  const recent = [];
  let loading;
  let current;

  function loadBook() {
    if (window.ReferenceBook) return Promise.resolve(window.ReferenceBook);
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = ReferenceData.bookFile;
        script.onload = script.onerror = () => {
          script.remove();
          loading = null;
          if (Array.isArray(window.ReferenceBook)) resolve(window.ReferenceBook);
          else reject(new Error("無法載入 SRD 章節"));
        };
        document.head.append(script);
      });
    }
    return loading;
  }

  function element(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function icon(key, size = 20) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "reader-icon");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", icons[iconFor[key] || key] || icons.glossary);
    svg.append(path);
    return svg;
  }

  function button(cls, text, handler) {
    const node = element("button", cls, text);
    node.type = "button";
    node.addEventListener("click", () => handler(node));
    return node;
  }

  function dialog(title, content, trigger) {
    return AppDialog.showContent({ title, content, trigger, variant: "reference", allowNested: true, stackOnTrigger: true, confirmLabel: "關閉" });
  }

  const notify = message => AppDialog.notify(message, { tone: "warning" });
  const normalize = value => String(value || "").toLowerCase().replace(/[\s・’'－-]/g, "").replace(/秘/g, "祕");

  function readMarks() {
    try {
      const raw = dndStorage.getItem(marksKey, { strict: true });
      if (raw === null) return [];
      const data = JSON.parse(raw);
      if (data?.version === 1 && Array.isArray(data.ids) && data.ids.every(id => typeof id === "string" && id)
          && new Set(data.ids).size === data.ids.length) {
        // 兩篇通則合併後，任一舊書籤都能開啟同一篇。只在使用者編輯時才寫回。
        return [...new Set(data.ids.map(id => id === "monsters:stat-block-overview" ? monsterRules : id))];
      }
    } catch (_error) { /* 保留無法讀取的偏好。 */ }
    return null;
  }

  function savedIds() {
    return new Set([...(readMarks() || []), ...BestiaryViewer.readBookmarks().ids.map(id => `monster:${id}`)]);
  }

  function syncMarks() {
    if (!current) return;
    current.marks = savedIds();
    document.querySelectorAll("[data-reader-star]").forEach(node => {
      node.setAttribute("aria-pressed", String(current.marks.has(node.dataset.readerStar)));
    });
  }

  function toggle(item) {
    if (item.monsterId) return BestiaryViewer.toggleBookmark(item.monsterId);
    const ids = readMarks();
    if (!ids) return notify("書籤資料讀不懂，先不寫入。");
    const next = ids.includes(item.id) ? ids.filter(id => id !== item.id) : [item.id, ...ids];
    if (!dndStorage.setItem(marksKey, JSON.stringify({ version: 1, ids: next }))) return notify("書籤沒有存起來，請再試一次。");
    syncMarks();
  }

  function star(item) {
    const node = button("bestiary-viewer__star reader-star", "", () => toggle(item));
    node.dataset.readerStar = item.id;
    node.setAttribute("aria-label", `${item.name}書籤`);
    node.setAttribute("aria-pressed", String(current.marks.has(item.id)));
    node.append(icon("star", 21));
    return node;
  }
  function select(label, options) {
    const node = element("select", "reader-select");
    node.setAttribute("aria-label", label);
    node.add(new Option(label, ""));
    for (const [key, name] of options) node.add(new Option(name, key));
    return node;
  }

  function remember(id) {
    if (!current?.byId?.has(id)) return;
    const index = recent.indexOf(id);
    if (index !== -1) recent.splice(index, 1);
    recent.unshift(id);
    recent.length = Math.min(6, recent.length);
    if (!current.history.contains(document.activeElement)) showRecent();
  }

  function inspect(item, trigger, group) {
    remember(item.id);
    if (item.book || item.group === "playerCreature") article(item, trigger);
    else if (item.monsterId) item.open(trigger, { links: creatureLinks(item), readOnly: group === "playerCreature" });
    else item.open(trigger);
  }

  function creatureLinks(item) {
    if (!item.player) return null;
    const ids = new Set();
    for (const source of item.player.sources) {
      if (source.referenceId) ids.add(source.referenceId);
      if (source.spellId) ids.add(`spell:${source.spellId}`);
    }
    const links = element("div", "reader-links reader-creature-links");
    for (const id of ids) {
      const target = current.byId.get(id);
      if (target && target !== item) links.append(button("reader-more", target.name, node => inspect(target, node)));
    }
    if (!links.childElementCount) return null;
    links.prepend(element("span", "reader-meta", "相關規則"));
    return links;
  }

  // 從怪物清單直接開啟這一篇，不另外建立查閱索引或讀取書籤。
  async function openMonsterRules(trigger) {
    const item = current?.byId?.get(monsterRules);
    if (item) return inspect(item, trigger);
    if (trigger.getAttribute("aria-busy") === "true") return;
    trigger.setAttribute("aria-busy", "true");
    let book;
    try {
      book = (await loadBook()).find(row => row.key === monsterRules);
    } catch (_error) {
      // 下次點選會重新載入。
    } finally {
      trigger.removeAttribute("aria-busy");
    }
    if (!trigger.isConnected) return;
    if (!book) return notify("無法載入怪物通則，請稍後再試。");
    article({ name: book.name, en: book.nameEn, book }, trigger);
  }

  function article(entry, trigger) {
    const item = current?.byId?.get(entry.id) || entry;
    const content = element("div", "reader-article");
    const heading = element("div", "reader-line");
    const meta = item.meta === item.name || item.group === "playerCreature" ? "" : item.meta;
    heading.append(element("span", "reader-meta", [item.en, meta].filter(Boolean).join(" · ")));
    if (current && item.id) heading.append(star(item));
    content.append(heading);
    if (item.book) {
      const book = item.book;
      const jump = select("跳至小節", []);
      function updateJump() {
        const panel = view.querySelector(".spell-version__site:not([hidden]), .spell-version__srd:not([hidden])");
        const headings = Array.from(panel.querySelectorAll("h3, h4"));
        jump.length = 1;
        jump.hidden = !headings.length;
        headings.forEach((node, index) => jump.add(new Option(node.textContent, index)));
        jump.onchange = () => {
          if (!jump.value) return;
          const target = headings[Number(jump.value)];
          target.tabIndex = -1;
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: "start" });
          jump.value = "";
        };
      }
      function fill(panel, html) {
        panel.innerHTML = html;
        if (book.source) for (const link of panel.querySelectorAll('a[href^="#"]')) {
          if (!current.byId.has(link.getAttribute("href").slice(1))) link.replaceWith(link.textContent);
        }
      }
      const view = createContentVersionView({
        spell: true,
        siteLabel: book.source,
        renderSite(panel) {
          fill(panel, book.site);
          if (item.quickGroup) insertQuickRules(panel, item.quickGroup);
          if (book.key === "play:exploration" && current.byId.get("play:play-conditions")?.quickGroup) {
            insertHazards(panel);
          }
        },
        renderOriginal: book.source ? panel => fill(panel, book.en) : null,
        loadSrd: book.source ? null : async () => ({ html: book.srd, en: { html: book.en } }),
        onChange: updateJump
      });
      view.querySelector(".spell-version__tabs").after(jump);
      if (book.source) view.addEventListener("click", event => {
        const link = event.target.closest('a[href^="#"]');
        if (!link) return;
        event.preventDefault();
        const target = current.byId.get(link.getAttribute("href").slice(1));
        if (target) inspect(target, link);
      });
      content.append(view);
      updateJump();
      const links = (book.related || []).map(key => current?.byId?.get(key)).filter(Boolean);
      if (links.length) content.append(linkList("另見", links));
    } else {
      const links = creatureLinks(item);
      if (links) content.append(links);
      item.render(content);
    }
    dialog(item.name, content, trigger);
    if (entry.section != null) {
      const jump = content.querySelector(".reader-select");
      jump.value = String(entry.section);
      jump.onchange();
    }
  }

  function bookItems(book) {
    const template = document.createElement("template");
    return book.map(row => {
      const group = row.tag === "Action" ? "action" : ["Condition", "Hazard"].includes(row.tag) ? "condition"
        : row.group || (row.chapter === "toolbox" ? dmGroups[row.key.split(":")[1]] || row.chapter : row.chapter);
      // 只在進入查閱後建立索引，避免為三種文字重複下載純文字副本。
      template.innerHTML = [row.site, row.srd, row.en].join(" ");
      return {
        id: row.key, name: row.name, en: row.nameEn, book: row, group,
        meta: [row.title || chapters[row.chapter], tags[row.tag]].filter(Boolean).join("｜"),
        category: tags[row.tag], keywords: template.content.textContent, summary: row.summary
      };
    });
  }

  function appendQuickRules(items) {
    const english = new Map(items.filter(item => item.book?.chapter === "glossary").map(item => [item.en, item]));
    const skills = items.find(item => item.id === "play:proficiency")?.book.skills;
    for (const [name, ability] of Object.entries(CoreRules.skills)) {
      const tips = ReferenceData.tips;
      const summary = tips.entries[tips.aliases[name] || name];
      const source = skills?.[name];
      const item = {
        id: `skill:${name}`, name, en: source?.nameEn, group: "skill", meta: CoreRules.abilities[ability], summary,
        keywords: [source?.en, source?.srd].join(" "),
        render(content) {
          if (source) {
            content.append(createContentVersionView({
              spell: true, renderSite: panel => panel.append(element("p", "", summary)),
              loadSrd: async () => ({ html: source.srd, en: { html: source.en } })
            }));
          } else content.append(element("p", "", summary));
          const links = ["play:proficiency", "glossary:ability-check"].map(id => current.byId.get(id)).filter(Boolean);
          if (links.length) content.append(linkList("另見", links));
        },
        open: trigger => article(item, trigger)
      };
      items.push(item);
    }
    const { options, movement } = ReferenceData.actions;
    const byKey = new Map(items.map(item => [item.id, item]));
    for (const rule of [...Object.values(options).flat(), movement]) {
      const id = rule.key === "opportunity-attack" ? "opportunity-attacks" : rule.key;
      const match = byKey.get("glossary:" + id) || english.get(rule.englishLabel);
      if (match) {
        match.action = true;
        match.keywords += ` ${rule.label}`;
        continue;
      }
      const item = {
        id: `action:${rule.key}`, group: "action", name: rule.label, en: rule.englishLabel,
        meta: "動作速查", summary: rule.description,
        render(content) {
          content.append(element("p", "", rule.description));
          for (const [name, value] of Object.entries(rule.formulas || {})) content.append(element("p", "", `${name}　${value}`));
          for (const text of rule.reminders || []) content.append(element("p", "", text));
        },
        open: trigger => article(item, trigger)
      };
      items.push(item);
    }
    for (const rule of [...ReferenceData.conditions, ...ReferenceData.hazards]) {
      const match = english.get(rule.en);
      if (match) match.keywords += ` ${rule.zh}`;
      else {
        const item = {
          id: `condition:${rule.key}`, name: rule.zh, en: rule.en, group: "condition",
          meta: labels.condition, summary: rule.effects.join(" "),
          render(content) {
            for (const text of rule.effects) content.append(element("p", "", text));
          },
          open: trigger => article(item, trigger)
        };
        items.push(item);
      }
    }
  }

  // 補入既有章節時保留原順序、速查標記與技能例子。獨立成冊的資料依私人目錄排序。
  function mergeBook(book, extra) {
    if (!extra.length) return book;
    const pending = new Map(extra.map(row => [row.key, row]));
    const inserts = new Map();
    for (const row of extra) {
      if (!row.before) continue;
      if (!inserts.has(row.before)) inserts.set(row.before, []);
      inserts.get(row.before).push(row);
    }
    const rows = [];
    for (const original of book) {
      for (const row of inserts.get(original.key) || []) {
        rows.push(row);
        pending.delete(row.key);
      }
      const replacement = pending.get(original.key);
      if (!replacement) rows.push(original);
      else if (replacement.chapter === original.chapter) {
        rows.push({ ...replacement, tag: original.tag, skills: original.skills });
        pending.delete(original.key);
      }
    }
    rows.push(...pending.values());
    // 從原規則也能進入補充範例，避免重寫未變更的 SRD 本文。
    const originals = new Set(book.map(row => row.key));
    const byKey = new Map(rows.map(row => [row.key, row]));
    for (const row of extra) {
      if (!row.chapter || originals.has(row.key)) continue;
      for (const key of row.related || []) {
        const target = byKey.get(key);
        if (!target || target.related?.includes(row.key)) continue;
        byKey.set(key, { ...target, related: [...(target.related || []), row.key] });
      }
    }
    return [...byKey.values()];
  }

  function catalog(book) {
    const extra = window.privateReferenceBook || [];
    const player = [...new Set(extra.filter(row => row.directory === "player").map(row => row.group))];
    const dm = [...new Set(extra.filter(row => !row.directory || row.directory === "dm").map(row => row.group))];
    current.privateGroups = [...player, ...dm];
    current.labels = { ...labels };
    for (const row of extra) current.labels[row.group] = row.title;
    const items = bookItems(mergeBook(book, extra));
    current.directories = directories;
    current.chapters = Object.keys(chapters).filter(key => key !== "monsters");
    if (extra.length) {
      const available = new Set(items.map(item => item.group));
      const [title, ...groups] = dmDirectory;
      // 只有對應段落存在才收起速查入口，部分章節包仍可單獨使用。
      const embedded = new Set();
      if (player.includes("play")) {
        const template = document.createElement("template");
        const quickGroups = { "play:actions": "action", "play:proficiency": "skill", "play:play-conditions": "condition" };
        for (const item of items) {
          const group = quickGroups[item.id];
          if (!group) continue;
          template.innerHTML = item.book.site;
          if (!findQuickBlock(template.content, group)) continue;
          item.quickGroup = group;
          embedded.add(group);
        }
      }
      current.directories = directories.filter(row => row !== dmDirectory).map(row => {
        const remaining = row.filter(group => !player.includes(group) && !embedded.has(group));
        return row === rulesDirectory ? [...remaining, ...player] : remaining;
      });
      // 怪物清單來自生物目錄，不能用書籍是否有對應章節來決定是否顯示。
      current.directories.push([title, ...dm, ...groups.filter(group => group === "monster" || available.has(group))]);
      current.chapters = current.chapters.filter(group =>
        !player.includes(group) && (!["toolbox", "magic"].includes(group) || items.some(item => item.book.chapter === group)));
      current.chapters.push(...current.privateGroups);
    }
    appendQuickRules(items);
    const creatures = BestiaryCatalog.listForBrowse();
    items.push(...ReferenceCharacters.list(), ...ReferenceCatalogs.list(creatures));
    ReferenceCatalogs.addPlayerCreatures(items, creatures);
    for (const row of items) {
      row.titles = [row.name, row.en, ...(row.book?.aliases || [])].map(normalize);
      row.filter = normalize(`${current.labels[row.group]} ${row.meta || ""} ${row.book?.source || ""}`);
      row.body = normalize(`${row.keywords || ""}\n${row.summary || ""}`);
    }
    return items;
  }

  function search(rows, query) {
    const key = normalize(query);
    if (!key) return rows;
    const spell = RuleReferences.matchSpellFilter(query);
    if (spell) return rows.filter(item => item.classes?.includes(spell.className) && (!spell.ring || spell.ring === item.ring));
    const ranked = [[], [], [], [], []];
    for (const row of rows) {
      if (row.titles.includes(key)) ranked[0].push(row);
      else if (row.titles.some(title => title.startsWith(key))) ranked[1].push(row);
      else if (row.titles.some(title => title.includes(key))) ranked[2].push(row);
      else {
        const section = row.book?.sections?.findIndex(names => names.some(title => normalize(title).includes(key)));
        if (section >= 0) {
          const [name, en] = row.book.sections[section];
          ranked[3].push({ ...row, section, name, en, meta: `${row.meta}｜${row.name}` });
        } else if (row.filter.includes(key)) ranked[3].push(row);
        else if (row.body.includes(key)) ranked[4].push(row);
      }
    }
    return ranked.flat();
  }

  function nameplate(item, query, meta = false) {
    const box = element("span", "reader-name");
    function highlighted(text) {
      const index = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
      if (index < 0) return [text];
      return [text.slice(0, index), element("mark", "", text.slice(index, index + query.length)), text.slice(index + query.length)];
    }
    box.append(...highlighted(item.name));
    if (item.en && (!item.book?.source || item.en !== item.name)) {
      const en = element("small");
      en.lang = "en";
      en.append(...highlighted(item.en));
      box.append(en);
    }
    if (meta && item.meta) box.append(element("small", "", item.meta));
    return box;
  }

  function rowFor(item, query, { preview = false, first = false, group = "" } = {}) {
    const wrapper = element("div", "reader-result");
    const head = element("div", "reader-line");
    const label = button("reader-title", "", node => preview ? expand(detail.hidden) : inspect(item, node, group));
    const repeated = current.privateGroups.includes(group) && item.meta === current.labels[group];
    label.append(nameplate(item, query, !preview && !repeated), icon(preview ? "down" : "right", 17));
    head.append(label, star(current.byId.get(item.id)));
    wrapper.append(head);
    if (!preview) return wrapper;

    const detail = element("div", "reader-preview");
    let loaded = false;
    const summary = element("p");
    const more = button("reader-more", "查看詳情", node => inspect(item, node));
    more.append(icon("right", 15));
    if (item.meta) detail.append(element("div", "reader-meta", item.meta));
    detail.append(summary, more);
    wrapper.append(detail);
    expand(first);
    function expand(show) {
      label.setAttribute("aria-expanded", String(show));
      detail.hidden = !show;
      if (!show || loaded) return;
      loaded = true;
      let text = item.summary || "";
      if (item.section != null) {
        const template = document.createElement("template");
        template.innerHTML = item.book.site;
        const heading = template.content.querySelectorAll("h3, h4")[item.section];
        const next = heading.nextElementSibling;
        if (next && !next.matches("h3, h4")) text = next.textContent;
      }
      summary.textContent = text.length > 180 ? text.slice(0, 179) + "…" : text;
      if (item.loadSummary) {
        if (!text) summary.textContent = "載入中…";
        item.loadSummary().then(value => { summary.textContent = value || text; }).catch(() => {
          loaded = false;
          summary.textContent = text || "暫時無法載入摘要。";
        });
      }
    }
    return wrapper;
  }

  function paged(rows, count, render) {
    const list = element("div", "reader-list");
    let offset = 0;
    const more = button("reader-more reader-next", "", () => append(true));
    function append(focus) {
      const batch = rows.slice(offset, offset + count).map((row, index) => render(row, index + offset));
      offset += batch.length;
      more.remove();
      list.append(...batch);
      if (offset < rows.length) {
        more.textContent = `顯示更多（還有 ${rows.length - offset} 筆）`;
        list.append(more);
      }
      if (focus) batch[0].querySelector("button").focus();
    }
    append(false);
    return list;
  }

  function groupTitle(title, count) {
    const heading = element("h2", "reader-group", title);
    if (count) heading.append(element("span", "", `${count} 筆`));
    return heading;
  }

  function searchBox(placeholder, change) {
    const form = element("form", "reader-search");
    form.setAttribute("role", "search");
    const input = element("input");
    input.type = "search";
    input.placeholder = placeholder;
    input.setAttribute("aria-label", placeholder);
    input.autocomplete = "off";
    const clear = button("reader-clear", "", () => {
      input.value = "";
      input.focus();
      update();
    });
    function update() {
      clear.hidden = !input.value;
      change(input.value.trim());
    }
    clear.hidden = true;
    clear.append(icon("clear", 18));
    clear.setAttribute("aria-label", "清除搜尋");
    input.addEventListener("input", update);
    form.addEventListener("submit", event => { event.preventDefault(); input.blur(); });
    form.append(icon("search", 22), input, clear);
    return form;
  }

  function groupRows(group) {
    return current.items.filter(item => (item.group === group && !item.searchOnly)
      || item.book?.chapter === group || (group === "action" && item.action));
  }

  function browse(group, trigger) {
    if (ReferenceCatalogs.openGroup(group, trigger)) return;
    if (group === "playerCreature") return dialog(labels.playerCreature, playerCreatures(), trigger);
    const marks = group === "marks";
    const rows = marks ? Array.from(current.marks, id => current.byId.get(id)).filter(Boolean) : groupRows(group);
    if (!marks && rows.length === 1 && rows[0].book?.directory === "player") return inspect(rows[0], trigger);
    dialog(marks ? "我的書籤" : current.labels[group], browserList(group, rows), trigger);
  }

  function playerCreatures() {
    const rows = current.items.filter(item => item.player);
    const content = element("div", "reader-browser reader-creatures");
    const tabs = element("div", "reader-creature-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "生物用途");
    const controls = element("div", "reader-controls");
    const result = element("div");
    const hint = element("div", "reader-creature-hint");
    const count = element("span", "reader-meta");
    count.setAttribute("role", "status");
    const categories = ReferenceCatalogs.playerCategories;
    const types = { "": "全部", ...categories };
    const hints = {
      beast: "可用形態依能力或法術而定。",
      familiar: "一般魔寵不能攻擊，特例見鏈之魔契。",
      mount: "法術坐騎的數值請看相關法術。",
      summon: "使用限制請看相關法術或能力。"
    };
    let type = "";
    let text = "";
    let subset;
    const cr = select("全部 CR", []);
    cr.addEventListener("change", update);
    for (const [key, label] of Object.entries(types)) {
      const tab = button("reader-tool", label, () => showCategory(key));
      tab.dataset.creatureCategory = key;
      tabs.append(tab);
    }
    controls.append(searchBox("搜尋名稱", value => { text = value; update(); }), cr);
    content.append(tabs, controls, hint, result);
    function showCategory(key) {
      type = key;
      for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab.dataset.creatureCategory === type));
      // 一般清單從低 CR 開始。坐騎與召喚物優先列出法術專用的資料卡。
      const xp = BestiaryCatalog.labels.XP_BY_CR;
      const order = item => xp[item.player.cr] ?? (type === "mount" || type === "summon" ? -1 : Infinity);
      subset = rows.filter(item => !type || item.player.categories.includes(type))
        .sort((a, b) => order(a) - order(b));
      cr.length = 1;
      for (const rating of new Set(subset.map(item => item.player.cr))) {
        if (xp[rating] != null) cr.add(new Option("CR " + rating, rating));
      }
      cr.hidden = cr.length < 3;
      hint.replaceChildren(count, hints[type] || "");
      update();
    }
    function update() {
      const matches = search(subset.filter(item => !cr.value || String(item.player.cr) === cr.value), text);
      count.textContent = `${matches.length} 筆`;
      result.replaceChildren(matches.length ? paged(matches, 30, item => {
        const { player } = item;
        const uses = player.sources.filter(source => (!type || source.category === type)
          && (source.spellId || source.category === "summon")).map(source => source.label);
        const info = item.monsterId ? BestiaryViewer.getReferenceMeta(player)
          : player.spellOnly ? "詳見法術說明" : player.referenceOnly ? "詳見職業特性" : "";
        const meta = [...new Set([player.user && "自創", player.mm && "MM", info, ...uses]
          .filter(label => label && label !== item.name))].join("｜");
        return rowFor({ ...item, meta }, text, { group: "playerCreature" });
      }) : element("p", "reader-empty", "沒有符合的資料。"));
    }
    showCategory("");
    return content;
  }

  function browserList(group, rows, pageSize = 30) {
    const content = element("div", "reader-browser");
    const result = element("div");
    const categories = [...new Set(rows.map(row => row.category).filter(Boolean))];
    const filter = select(group === "skill" ? "全部屬性" : "全部類別", categories.map(key => [key, key]));
    const controls = element("div", "reader-controls");
    let text = "";
    if (rows.length > 12) controls.append(searchBox("搜尋名稱、關鍵字", query => { text = query; update(); }));
    if (categories.length > 1) {
      filter.addEventListener("change", update);
      controls.append(filter);
    }
    if (controls.children.length) content.append(controls);
    function update() {
      const matches = search(rows.filter(row => !filter.value || filter.value === row.category), text);
      result.replaceChildren(matches.length ? paged(matches, pageSize, item => rowFor(item, text, { group }))
        : element("p", "reader-empty", !rows.length && group === "marks" ? "點選條目旁的星號，就能把它加入書籤。" : "沒有符合的資料。"));
    }
    content.append(result);
    update();
    return content;
  }

  // 只替換網站版的對應表格或狀態列表，保留其他表格、小節順序與原文。
  function findQuickBlock(panel, group) {
    if (group === "condition") return panel.querySelector('li > a[href^="#glossary:"]')?.closest("ul");
    const column = Array.from(panel.querySelectorAll("thead th:first-child"))
      .find(cell => cell.textContent === labels[group]);
    return column?.closest(".class-feature-table-wrap");
  }

  function insertQuickRules(panel, group) {
    const block = findQuickBlock(panel, group);
    if (!block) return;
    let rows = groupRows(group);
    if (group === "skill") rows = rows.map(row => ({ ...row, category: row.meta }));
    else {
      const main = group === "action" ? "Action" : "Condition";
      rows.sort((a, b) => Number(b.book?.tag === main) - Number(a.book?.tag === main));
    }
    const list = browserList(group, rows, 6);
    if (group === "condition") {
      block.replaceWith(list);
      return;
    }
    const showTable = group === "skill" ? "查看技能範例表" : "查看動作摘要表";
    const toggle = button("reader-more", showTable, () => {
      block.hidden = !block.hidden;
      list.hidden = !block.hidden;
      toggle.textContent = block.hidden ? showTable : "返回" + labels[group] + "速查";
    });
    const caption = block.previousElementSibling;
    if (caption?.matches("p") && caption.textContent === labels[group]) caption.remove();
    block.hidden = true;
    block.before(toggle, list);
  }

  // 探索裡只列危害。逐項對上詞彙才換成速查，保留原本的別名和排列。
  function insertHazards(panel) {
    const hazards = groupRows("condition").filter(row => row.book?.tag === "Hazard");
    for (const list of panel.querySelectorAll("ul")) {
      if (!hazards.length || list.children.length !== hazards.length) continue;
      const rows = Array.from(list.children, node => {
        const name = node.textContent;
        const item = hazards.find(row => row.name === name || name.startsWith(row.name + "（"));
        return item && { ...item, name };
      });
      if (rows.every(Boolean)) list.replaceWith(browserList("condition", rows));
    }
  }

  function linkList(label, items) {
    const links = element("div", "reader-links");
    const heading = groupTitle(label);
    if (label === "最近查閱") heading.prepend(icon("clock", 17));
    links.append(heading);
    for (const item of items) links.append(button("reader-more", item.name, node => inspect(item, node)));
    return links;
  }

  function showRecent() {
    const items = recent.map(id => current.byId.get(id)).filter(Boolean);
    current.history.replaceChildren(...(items.length ? [linkList("最近查閱", items)] : []));
  }

  function directory() {
    const root = element("div", "reader-directory");
    for (const [label, ...groups] of current.directories) {
      const grid = element("div", "reader-index");
      for (const group of groups) {
        const entry = button("reader-entry", "", node => browse(group, node));
        entry.dataset.readerGroup = group;
        const privateGroup = current.privateGroups.includes(group);
        if (privateGroup) entry.classList.add("reader-entry--book");
        entry.append(icon(group, 23), element("span", "", privateGroup ? current.labels[group] : menuNames[group] || labels[group]), icon("right", 15));
        grid.append(entry);
      }
      if (SHOW_TRPG_FORUM && label === dmDirectory[0]) {
        const link = element("a", "reader-entry");
        link.href = "https://twtrpg.com/";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", "跑團基地論壇（另開新視窗）");
        link.append(icon("forum", 23), element("span", "", "跑團基地論壇"), icon("external", 15));
        grid.append(link);
      }
      root.append(groupTitle(label), grid);
    }
    return root;
  }

  function results(query) {
    const { items, output, index } = current;
    if (!query) {
      output.replaceChildren(index);
      return;
    }
    const found = search(items, query);
    const count = element("div", "reader-count", `找到 ${found.length} 筆資料`);
    count.setAttribute("role", "status");
    const back = button("reader-more", "分類目錄", node => browseDirectory(node));
    back.append(icon("right", 15));
    count.append(back);
    output.replaceChildren(count);
    if (!found.length) {
      output.append(element("p", "reader-empty", "試試較短的關鍵字，或從分類目錄查找。"));
      return;
    }
    const groups = new Map();
    for (const item of found) {
      if (!groups.has(item.group)) groups.set(item.group, []);
      groups.get(item.group).push(item);
    }
    for (const [group, rows] of groups) {
      output.append(groupTitle(current.labels[group], rows.length),
        paged(rows, 5, item => rowFor(item, query, { preview: true, first: item === found[0] })));
    }
  }

  function browseDirectory(trigger) {
    const content = directory();
    dialog("分類目錄", content, trigger);
  }

  function render() {
    const { root } = current;
    const tools = element("div", "reader-tools");
    const marks = button("reader-tool", "書籤", node => browse("marks", node));
    marks.prepend(icon("star", 18));
    const list = button("reader-tool", "章節", node => {
      const contents = element("div", "reader-contents");
      for (const group of current.chapters) {
        const text = current.labels[group];
        const row = button("reader-entry", text, entry => browse(group, entry));
        row.append(icon("right", 15));
        contents.append(row);
      }
      dialog(current.privateGroups.length ? "查閱章節" : "SRD 5.2.1 章節", contents, node);
    });
    list.prepend(icon("glossary", 18));
    tools.append(list, marks);
    const box = searchBox("搜尋中英文名稱、關鍵字", results);
    current.index = directory();
    current.index.append(current.history);
    showRecent();
    current.output.append(current.index);
    const header = root.closest(".app-dialog")?.querySelector(".app-dialog__header");
    if (header) {
      // 視窗已有標題，章節與書籤放在同一列。不聚焦搜尋欄，以免手機一開就跳出鍵盤。
      header.insertBefore(tools, header.querySelector(".app-dialog__close"));
      root.replaceChildren(box, current.output);
      return;
    }
    const heading = element("div", "workspace-home__top");
    const title = element("h1", "", "資料查閱");
    title.tabIndex = -1;
    heading.append(title, tools);
    root.replaceChildren(heading, box, current.output);
    title.focus({ preventScroll: true });
  }

  async function load(root) {
    const status = element("div", "reader-empty", "載入資料中…");
    status.setAttribute("role", "status");
    root.replaceChildren(status);
    current = { root, history: element("div"), output: element("div"), marks: savedIds() };
    let book;
    try {
      book = await loadBook();
    } catch (_error) {
      if (current?.root !== root) return;
      const retry = button("reader-more", "重新載入", () => load(root));
      status.replaceChildren("無法載入查閱資料，請檢查網路連線。", retry);
      return;
    }
    if (current?.root !== root) return;
    const items = catalog(book);
    current.byId = new Map(items.map(item => [item.id, item]));
    // 已併入其他目錄的私人索引只保留舊書籤與站內連結。
    current.items = items.filter(item => item.book?.directory !== "bookmarks");
    render();
  }

  // 角色卡與跑團中以視窗開啟，關閉後回到原本的位置。選角頁則由 attach() 換成整頁。
  function openDialog(trigger) {
    if (current || !window.AppDialog) return;
    const root = element("section", "reference-reader");
    document.body.classList.add("reader-dialog-open");
    void AppDialog.showContent({
      title: "資料查閱", content: root, trigger, variant: "reference-reader", allowNested: true, showActions: false, onClose: detach
    });
    root.closest(".app-dialog").querySelector(".app-dialog__close").focus({ preventScroll: true });
    void load(root);
  }

  function detach() {
    if (current) {
      current.root.remove();
      current = null;
    }
    document.body.classList.remove("reference-open", "reader-dialog-open");
  }

  function attach(home, masthead) {
    if (!window.isWorkspaceHomeRequest || window.demoTour || window.SHARE_MODE) return;
    const toggle = button("reader-toggle", "", () => {
      if (current) {
        detach();
        syncLabel();
        toggle.focus();
      } else open();
    });
    const brand = masthead.querySelector(".workspace-home__brand");
    function syncLabel() {
      if (current) toggle.replaceChildren(icon("left"), "我的角色");
      else toggle.replaceChildren("資料查閱", icon("right"));
      brand.setAttribute("aria-label", current ? "資料查閱" : "選角頁面");
    }
    function open() {
      const root = element("section", "reference-reader");
      document.body.classList.add("reference-open");
      home.append(root);
      void load(root);
      syncLabel();
    }
    masthead.append(toggle);
    if (current) home.append(current.root);
    syncLabel();
  }

  window.addEventListener("storage", event => {
    if (current && (!event.key || event.key === marksKey)) syncMarks();
  });
  window.addEventListener("bestiary:bookmarkschange", syncMarks);
  function markSpell(id, panel) {
    const item = current?.byId?.get(`spell:${id}`);
    if (!item) return;
    remember(item.id);
    const row = element("div", "reader-line");
    row.append(nameplate(item), star(item));
    panel.prepend(row);
  }

  document.getElementById("reference-reader-btn")?.addEventListener("click", () => openDialog(document.getElementById("utility-menu-toggle")));

  window.ReferenceReader = Object.freeze({ attach, detach, loadBook, openDialog, openArticle: article, openMonsterRules, remember, markSpell });
})();
