"use strict";

/** 被遺忘國度神祇簡介。資料查閱的目錄、搜尋與書籤都從這裡取得，內容保留來源聲明。 */
(function attachDeityInfo(globalScope) {
  const { alignments, domains, groups } = ReferenceData.deities;
  const domainNames = codes => codes.map(code => domains[code] || code).join("、");

  // 名稱寫成「Auril（歐瑞爾）」，查閱清單要分開中英文。
  function splitName(name) {
    const match = /^(.+?)（(.+)）$/u.exec(name);
    return match ? { name: match[2], en: match[1] } : { name, en: "" };
  }

  function list() {
    return groups.flatMap(group => group.items.map(item => {
      const { name, en } = splitName(item.name);
      return {
        id: `deity:${en || name}`, name, en, category: group.title.replace(/^[^\p{L}]+/u, ""),
        meta: `${alignments[item.alignment] || item.alignment}｜${domainNames(item.domains)}`,
        summary: `${item.title}。${item.impression}`,
        keywords: [item.role, item.symbol, ...item.domains].join("\n")
      };
    }));
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function renderDeity(item) {
    const { name, en } = splitName(item.name);
    const article = element("article", "deity-item");
    article.dataset.deityId = `deity:${en || name}`;
    article.tabIndex = -1;
    article.append(
      element("div", "deity-item-main", `${item.name}｜${alignments[item.alignment] || item.alignment}`),
      element("div", "deity-item-sub", `稱號：${item.title}`),
      element("div", "deity-item-sub", `職能：${item.role}`),
      element("div", "deity-item-sub", `領域：${domainNames(item.domains)}`),
      element("div", "deity-item-sub", `象徵：${item.symbol}`),
      element("div", "deity-item-sub deity-impression", `印象：${item.impression}`)
    );
    return article;
  }

  /** id 指定要捲到哪一位神祇，不給時從頭閱讀。 */
  function open({ trigger, id = "" } = {}) {
    const disclaimer = element("p", "dialog-header-note", "本站為 SRD 創角工具，與官方無任何關係。以下神名與設定皆歸原權利人所有；由愛好者整理撰寫，僅供遊戲中參考，並遵守 ");
    const policy = element("a", "", "WotC FCP 條款");
    policy.href = "https://company.wizards.com/en/legal/fancontentpolicy";
    policy.target = "_blank";
    policy.rel = "noopener noreferrer";
    disclaimer.append(policy, "。");
    const content = element("div", "deity-info-content");
    for (const group of groups) {
      const section = element("section", "deity-group");
      const grid = element("div", "deity-grid");
      grid.append(...group.items.map(renderDeity));
      section.append(element("h3", "", group.title), grid);
      content.append(section);
    }
    const closed = globalScope.AppDialog.showContent({
      title: "被遺忘國度神祇簡介", headerNote: disclaimer, content, variant: "deities",
      trigger, allowNested: true, stackOnTrigger: true, showActions: false
    });
    const target = id && content.querySelector(`[data-deity-id="${CSS.escape(id)}"]`);
    if (target) {
      target.classList.add("is-target");
      target.scrollIntoView({ block: "center" });
      target.focus({ preventScroll: true });
    } else {
      content.closest(".app-dialog")?.querySelector(".app-dialog__close")?.focus({ preventScroll: true });
    }
    return closed;
  }

  globalScope.DeityInfo = Object.freeze({ list, open });
})(window);
