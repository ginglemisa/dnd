/** 資料查閱的冒險資料。只讀既有目錄，詳情仍由原本的查閱視窗處理。 */
(function attachReferenceCatalogs(globalScope) {
  "use strict";

  const join = parts => parts.filter(Boolean).join("｜");
  const meta = (user, ...parts) => join([user && "自創", ...parts]);

  // 沿用網站版短說明。只整理摘要的換行與項目符號，完整內文仍可搜尋。
  function preview(text) {
    const plain = String(text || "").trim().replace(/^- /, "").replace(/\n+(- )?/g, "　").replace(/[ \t]+/g, " ");
    return plain.length > 180 ? `${plain.slice(0, 179)}…` : plain;
  }

  function spells() {
    return globalScope.RuleReferences.listSpells().map(({ spellId, spell, user, ring, classes, keywords }) => {
      const school = globalScope.SpellCatalog.getSpellHeader(spellId)?.school;
      const references = globalScope.SpellCatalog.getPrivateReferences?.(spellId);
      const description = spell.desc || "";
      const body = description.indexOf("\n\n");
      return {
        id: `spell:${spellId}`, group: "spell", user, ring, classes, name: spell.nameZh, en: spell.nameEn || "",
        meta: meta(user, [ring, school].filter(Boolean).join("・"), classes.join("、")),
        summary: preview(body < 0 ? description : description.slice(body + 2)),
        keywords: [keywords, ...(spell.aliasesZh || []), references?.reference?.body, references?.referenceEn?.body].join("\n"),
        open: trigger => globalScope.Spellbook.openReadOnly(spellId, trigger, { stackOnTrigger: true })
      };
    });
  }

  function equipment() {
    return globalScope.RuleReferences.listEquipment().map(entry => {
      const item = entry.parent || entry;
      const variant = entry.parent && item.variants.find(row => row.name === entry.name);
      const details = item.data ? Object.entries(item.data)
        .filter(([key, value]) => !["名稱", "分類", "價格"].includes(key) && value && value !== "-" && value !== "--")
        .map(([key, value]) => key.startsWith("屬性") ? value : `${key} ${value}`).join("、") : item.description;
      const extra = variant?.meta || variant?.cells?.join("、") || item.data?.價格 || item.meta;
      return {
        id: `equipment:${entry.name}`, group: "equipment", name: entry.name, en: entry.nameEn, category: item.subtype,
        meta: join([item.data?.分類 || item.subtype, entry.parent?.name, extra]),
        summary: preview(details || item.tableCaption || item.variants?.map(row => row.name).join("、")),
        keywords: entry.searchText,
        open: trigger => globalScope.RuleReferences.open("equipment", entry.name, trigger)
      };
    });
  }

  // 只在展開時載入內建物品的 SRD 說明，使用者的文字一律不經 HTML。
  async function magicItemSummary(id) {
    const result = await globalScope.MagicItemCatalog.getText(id);
    if (!result?.html) return "";
    const template = document.createElement("template");
    template.innerHTML = result.html;
    return preview(Array.from(template.content.children, node => node.textContent).join("\n"));
  }

  function magicItems() {
    const catalog = globalScope.MagicItemCatalog;
    const categories = new Map(catalog.getCategories().map(({ id, label }) => [id, label]));
    return catalog.getAll({ includeUser: true }).map(item => {
      const user = catalog.isUserItemId(item.id);
      const text = user ? globalScope.UserContent.describeUserText(globalScope.UserContent.getItemRecord(item.id)?.text) : item.siteText;
      const actions = catalog.getActions(item.id).map(action => action.spell
        ? globalScope.SpellCatalog.getReferenceSpell(action.spell)?.nameZh : action.name);
      const charges = catalog.getPools(item.id).map(pool => `${pool.label} ${pool.max} ${catalog.getRecoverText(pool)}`.trim());
      const summary = preview(text || join([...charges, ...actions]));
      return {
        id: `magicItem:${item.id}`, group: "magicItem", user, category: categories.get(item.category),
        name: catalog.getShownName(item.name, { plain: true }), en: item.nameEn || "",
        meta: meta(user, catalog.getSubtitle(item.id)), summary,
        keywords: [text, ...actions, ...charges].filter(Boolean).join("\n"),
        ...(!user && !text ? { loadSummary: () => magicItemSummary(item.id) } : {}),
        open: trigger => globalScope.RuleReferences.open(user ? "userItem" : "magicItem", item.id, trigger)
      };
    });
  }

  function monsterSummary(creature, categories) {
    const stats = globalScope.BestiaryCatalog.getTabletopView(creature);
    if (!stats) return "";
    const overview = join([Number.isFinite(stats.ac) && `AC ${stats.ac}`,
      Number.isFinite(stats.hpAverage) && `HP ${stats.hpAverage}`, stats.speed && `速度 ${stats.speed}`, categories]);
    return preview([overview, stats.traitList[0]?.text && `${stats.traitList[0].name}。${stats.traitList[0].text}`,
      stats.actions.map(action => action.name).join("、")].filter(Boolean).join("\n"));
  }

  function monsters(rows) {
    const catalog = globalScope.BestiaryCatalog;
    const viewer = globalScope.BestiaryViewer;
    return rows.map(row => {
      const alignment = catalog.labels.ALIGNMENT[row.alignment];
      const categories = join([row.habitatText && `棲地 ${row.habitatText}`,
        row.treasures?.length && `寶藏 ${row.treasures.join("、")}`]);
      return {
        id: `monster:${row.id}`, group: "monster", monsterId: row.id, user: Boolean(row.user),
        name: row.name, en: row.nameEn || "", meta: meta(row.user, row.mm && "MM", viewer.getReferenceMeta(row), alignment),
        keywords: [row.type, row.fly && "飛行", row.swim && "游泳", ...(row.tags || [])].filter(Boolean).join("\n"),
        summary: join([row.fly && "飛行", row.swim && "游泳", categories]),
        async loadSummary() {
          if (!catalog.getForBrowse(row.id)) await catalog.load();
          return monsterSummary(catalog.getForBrowse(row.id), categories);
        },
        open: (trigger, options) => viewer.openFromReference(row.id, trigger, options)
      };
    });
  }

  const playerCategories = { beast: "野獸", familiar: "魔寵", mount: "坐騎", summon: "其他召喚物" };

  // 同一隻生物只建一個索引。法術內附、沒有怪物條目的資料卡才另建查閱條目。
  function addPlayerCreatures(items, rows) {
    const byId = new Map(items.map(item => [item.id, item]));
    for (const row of globalScope.BestiaryCatalog.listPlayerCreatures(rows)) {
      const id = row.referenceOnly || (row.spellOnly ? `spell:${row.id}` : `monster:${row.id}`);
      let item = byId.get(id);
      if (!item && row.summon && !row.spellOnly && !row.referenceOnly) {
        const cast = row.spellSummon ? { summon: row.spellSummon } : null;
        item = {
          id: `summon:${row.id}`, group: "playerCreature", name: row.name, en: row.nameEn || "",
          meta: join(row.sources.map(source => source.label)),
          summary: cast ? cast.summon.forms.map(form => form.name).join("、") : "可選擇施法環階，查看召喚物的數值。",
          render(content) {
            const card = globalScope.BestiaryViewer.createCardElement(row.id, { cast, readOnly: true, showTitle: false });
            content.append(card || "暫時找不到這張資料卡。");
          }
        };
        items.push(item);
      }
      if (!item) continue;
      item.player = row;
      item.keywords = [item.keywords, ...row.categories.map(key => playerCategories[key]),
        row.categories.includes("familiar") && "使魔 Familiar",
        ...row.sources.map(source => source.label)].filter(Boolean).join("\n");
    }
  }

  function deities() {
    return globalScope.DeityInfo.list().map(item => ({
      ...item, group: "deity", open: trigger => globalScope.DeityInfo.open({ trigger, id: item.id })
    }));
  }

  const league = {
    id: "league:adventurers-league", group: "league", name: "冒險者聯盟", en: "D&D Adventurers League", meta: "D&D 官方跑團活動",
    summary: "換了 DM 還能玩同一個角色嗎？看看怎麼找新手團、確認場次等級，以及記錄每次冒險的收穫。",
    keywords: "AL DDAL TRPG 聯盟規則 冒險者聯盟規則 分級 Tier 玩家指南 冒險紀錄 戰役",
    open: trigger => globalScope.AdventurersLeagueRules.open(trigger)
  };

  function openGroup(group, trigger) {
    if (group === "spell") globalScope.openSpellBrowser(trigger);
    else if (group === "monster") globalScope.BestiaryViewer.open({ trigger });
    else if (group === "deity") globalScope.DeityInfo.open({ trigger });
    else if (group === "league") globalScope.AdventurersLeagueRules.open(trigger);
    else return false;
    return true;
  }

  globalScope.ReferenceCatalogs = Object.freeze({
    list(rows = globalScope.BestiaryCatalog.listForBrowse()) {
      return [...spells(), ...equipment(), ...magicItems(), ...monsters(rows), ...deities(), league];
    },
    addPlayerCreatures, playerCategories,
    openGroup
  });
})(window);
