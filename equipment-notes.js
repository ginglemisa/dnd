// equipment-notes.js：裝備頁（武器與護甲表格、三段說明原文）、商店品項整理與武器規則浮層。
// 資料由 npm run build 從 content/srd/equipment/ 產生：說明原文 EQUIPMENT_NOTE_SECTIONS 與規則說明 WEAPON_RULE_DESCRIPTIONS
// 在 equipment-text.generated.js（本檔之前載入），武器與護甲清單、商店的區塊與群組分類（EQUIPMENT_SHOP_LAYOUT）在
// equipment-content.generated.js；都在 DOMContentLoaded 之後才讀。

document.addEventListener("DOMContentLoaded", () => {
  const container = document.querySelector("#equipment-notes-section");

  if (!container) return;

  container.innerHTML = `

<details>
  <summary class="equipment-note-summary">裝備圖鑑</summary>
  <div class="equipment-note-body equipment-reference-body">
    <h3>武器</h3>
    <details class="equipment-catalog-details">
      <summary class="equipment-note-summary">簡易武器列表</summary>
      <div class="small-text equipment-note-body equipment-catalog-body" data-weapon-catalog="simple"></div>
    </details>

    <details class="equipment-catalog-details">
      <summary class="equipment-note-summary">軍用武器列表</summary>
      <div class="small-text equipment-note-body equipment-catalog-body" data-weapon-catalog="martial"></div>
    </details>

    <h3>防具</h3>
    <details class="equipment-catalog-details">
      <summary class="equipment-note-summary">輕甲列表</summary>
      <div class="small-text equipment-note-body equipment-catalog-body" data-armor-catalog="輕甲"></div>
    </details>
    <details class="equipment-catalog-details">
      <summary class="equipment-note-summary">中甲列表</summary>
      <div class="small-text equipment-note-body equipment-catalog-body" data-armor-catalog="中甲"></div>
    </details>
    <details class="equipment-catalog-details">
      <summary class="equipment-note-summary">重甲列表</summary>
      <div class="small-text equipment-note-body equipment-catalog-body" data-armor-catalog="重甲"></div>
    </details>
    <h3 id="equipment-tools-heading">工具與冒險用品</h3>
    <details>
      <summary class="equipment-note-summary">工匠工具</summary>
      <div class="small-text equipment-note-body" style="white-space:pre-line;">${globalThis.EQUIPMENT_NOTE_SECTIONS["工匠工具"]}</div>
    </details>

    <details>
      <summary class="equipment-note-summary">其他工具</summary>
      <div class="small-text equipment-note-body" style="white-space:pre-line;">${globalThis.EQUIPMENT_NOTE_SECTIONS["其他工具"]}</div>
    </details>

    <details>
      <summary class="equipment-note-summary">冒險用品</summary>
      <div class="small-text equipment-note-body" style="white-space:pre-line;">${globalThis.EQUIPMENT_NOTE_SECTIONS["冒險用品"]}</div>
    </details>
  </div>
</details>


`;

  const escapeCatalogText = (value) => String(value ?? "--")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  const normalizeRuleName = (value) => String(value || "")
    .trim()
    .replace(/\s*[（(].*$/u, "");

  const makeRuleLinkHtml = (label, kind, specifiedRuleName) => {
    const ruleName = specifiedRuleName || normalizeRuleName(label);
    if (!WEAPON_RULE_DESCRIPTIONS[kind]?.[ruleName]) return escapeCatalogText(label);
    return `<button type="button" class="weapon-rule-link weapon-rule-link--${kind}" data-weapon-rule-kind="${kind}" data-weapon-rule="${escapeCatalogText(ruleName)}">${escapeCatalogText(label)}</button>`;
  };

  const joinRuleLinks = (values, kind) => values.length
    ? { html: values.map((value) => makeRuleLinkHtml(value, kind)).join("、") }
    : "--";

  const renderCatalogTable = (headers, rows) => `
    <div class="equipment-catalog-table-wrap">
      <table class="equipment-catalog-table">
        <thead><tr>${headers.map((header) => `<th scope="col">${header}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell?.html ?? escapeCatalogText(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
    </div>`;

  const weaponCatalogs = {
    simple: [
      ...(globalThis.weapons_simple_melee || []).map((item) => [item, "近戰"]),
      ...(globalThis.weapons_simple_ranged || []).map((item) => [item, "遠程"])
    ],
    martial: [
      ...(globalThis.weapons_martial_melee || []).map((item) => [item, "近戰"]),
      ...(globalThis.weapons_martial_ranged || []).map((item) => [item, "遠程"])
    ]
  };
  container.querySelectorAll("[data-weapon-catalog]").forEach((catalog) => {
    const rows = (weaponCatalogs[catalog.dataset.weaponCatalog] || []).map(([weapon, type]) => [
      weapon.名稱,
      type,
      weapon.傷害,
      joinRuleLinks([weapon.屬性1, weapon.屬性2, weapon.屬性3, weapon.屬性4].filter((property) => property && property !== "--"), "property"),
      joinRuleLinks(weapon.masteries || (weapon.精通 && weapon.精通 !== "--" ? [weapon.精通] : []), "mastery"),
      weapon.重量,
      weapon.價格
    ]);
    catalog.innerHTML = renderCatalogTable(["名稱", "類型", "傷害", "屬性", "精通", "重量", "價格"], rows);
  });

  container.querySelectorAll("[data-armor-catalog]").forEach((catalog) => {
    // The shield is intentionally the first choice in every armor catalog.
    const armorItems = [
      ...(globalThis.shield || []),
      ...(globalThis.armors || []).filter((armor) => armor.分類 === catalog.dataset.armorCatalog)
    ];
    const rows = armorItems.map((armor) => [
      armor.名稱,
      armor.名稱 === "盾牌" ? "+2" : armor.AC,
      armor.力量需求 && armor.力量需求 !== "--" && armor.力量需求 !== "-"
        ? { html: makeRuleLinkHtml(armor.力量需求, "armor", "力量需求") }
        : armor.力量需求,
      armor.隱匿懲罰 === "劣勢"
        ? { html: makeRuleLinkHtml(armor.隱匿懲罰, "armor", "隱匿劣勢") }
        : armor.隱匿懲罰,
      armor.重量,
      armor.價格
    ]);
    catalog.innerHTML = renderCatalogTable(["名稱", "AC", "力量需求", "隱匿", "重量", "價格"], rows);
  });

  // 參考清單的品名只開啟物品詳情；同一次解析整理出商店品項，價格與分類皆取自本頁內容。
  // 區塊與群組對應的商店分類（content/srd/equipment/shop.yaml）。
  const SHOP_SECTIONS = globalThis.EQUIPMENT_SHOP_LAYOUT.noteSections;
  const SHOP_GROUP_CATEGORIES = globalThis.EQUIPMENT_SHOP_LAYOUT.groupCategories;
  // 不屬於「多種」群組、但列在指定類別的品項；法器類未分組的品項排在最上方。
  const SHOP_ITEM_CATEGORIES = globalThis.EQUIPMENT_SHOP_LAYOUT.itemCategories;
  const COPPER_RATES = Object.freeze({ 銅幣: 1, 銀幣: 10, 金幣: 100 });
  const shopItems = [];
  const shopItemKeys = new Set();

  // 重量取自說明原文的「重量：」行、變體括號或表格「重量」欄；「無」與「--」為 0 磅，未列出則不設 weight。
  // 磅數後的括號只是附註，例如水袋「5 磅（裝滿）」。
  const parseWeight = (text) => {
    const value = String(text ?? "").trim();
    if (/^(?:無|-+)$/u.test(value)) return 0;
    const match = value.match(/^(\d+(?:\.\d+)?)(?:\/(\d+))?\s*磅(?:（[^）]*）)?$/u);
    return match ? Number(match[1]) / Number(match[2] || 1) : null;
  };

  const addShopItem = (name, amount, currency, sectionInfo, group, variant = "", bundle = 0, weight = null) => {
    if (!sectionInfo) return;
    const key = variant ? `${name}|${variant}` : name;
    if (shopItemKeys.has(key)) return;
    shopItemKeys.add(key);
    const section = name === "盾牌" ? "盾牌" : sectionInfo.section;
    let category = sectionInfo.category;
    if (category === "gear") {
      category = SHOP_ITEM_CATEGORIES[name]
        || SHOP_GROUP_CATEGORIES[group]
        || (name.endsWith("套組") ? "pack" : "")
        || (variant ? "scroll" : "gear");
    }
    const item = { key, name, variant, amount: Number(amount), currency, copper: Number(amount) * COPPER_RATES[currency], category, section, group };
    // 多種價格的標題（如法術卷軸）依環階拆成品項，環階供商店選擇對應法術。
    const spellLevel = variant === "戲法" ? 0 : Number(variant.match(/^(\d+)\s*環$/u)?.[1]);
    if (variant && Number.isInteger(spellLevel)) item.spellLevel = spellLevel;
    // 彈藥表的「數量」是每份價格包含的發數，例如箭矢 20 支。
    if (bundle > 0) item.bundle = bundle;
    if (Number.isFinite(weight)) item.weight = weight;
    shopItems.push(Object.freeze(item));
  };

  const makeItemLink = (name) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "equipment-item-link";
    button.textContent = name;
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-label", `查看${name}的詳情`);
    button.addEventListener("click", () => {
      if (!globalThis.openEquipmentDetailByName?.(name, button)) {
        globalThis.AppDialog?.showMessage({ title: "物品詳情", message: "暫時無法讀取此物品的說明，請重新載入頁面後再試。", trigger: button });
      }
    });
    return button;
  };

  // Each heading is plain text in the reference content. Replace only its
  // item-name portion so all descriptions and prices remain exactly as authored.
  const pricedNamePattern = /(^|[\n：，；])([ \t]*)([^（\n：，；]+?)（(?:(\d+)\s*(金幣|銀幣|銅幣)(?=[，；）])|((?:[^（）\n；]+?\s*\d+\s*(?:金幣|銀幣|銅幣)；)+[^（）\n；]+?\s*\d+\s*(?:金幣|銀幣|銅幣))(?=）)|(多種)(?=）))/gu;
  container.querySelectorAll("details > .small-text.equipment-note-body").forEach((body) => {
    const sectionInfo = SHOP_SECTIONS[body.closest("details")?.querySelector(":scope > summary")?.textContent?.trim()] || null;
    // 「X（多種）」之後的變體行與表格屬於 X，直到下一個獨立品項標題。
    let currentGroup = "";
    let currentGroupWeight = null;

    const linkTextNode = (textNode) => {
      const text = textNode.nodeValue || "";
      let match;
      let lastIndex = 0;
      let changed = false;
      const fragment = document.createDocumentFragment();
      pricedNamePattern.lastIndex = 0;

      while ((match = pricedNamePattern.exec(text))) {
        const name = match[3].trim();
        const lineStart = text.lastIndexOf("\n", match.index + match[1].length - 1) + 1;
        const isVariantLine = text.slice(lineStart).trimStart().startsWith("變體：");
        const isLineStart = match[1] === "\n" || match[1] === "";
        if (match[7] && !isLineStart) continue;
        changed = true;
        // 品項段落到下一個空行為止；變體行的重量寫在價格後，例如「風笛（30 金幣，6磅）」，未寫則沿用群組。
        const after = text.slice(pricedNamePattern.lastIndex);
        const blockWeight = parseWeight(after.split(/\n\s*\n/u)[0].match(/^重量：(.+)$/mu)?.[1]);
        fragment.append(text.slice(lastIndex, match.index), match[1], match[2]);
        fragment.appendChild(makeItemLink(name));
        if (match[7]) {
          currentGroup = name;
          currentGroupWeight = blockWeight;
          fragment.append("（多種");
        } else if (match[6]) {
          currentGroup = "";
          match[6].split("；").forEach((part) => {
            const variant = part.trim().match(/^(.+?)\s*(\d+)\s*(金幣|銀幣|銅幣)$/u);
            if (variant) addShopItem(name, variant[2], variant[3], sectionInfo, "", variant[1].trim(), 0, blockWeight);
          });
          fragment.append(`（${match[6]}`);
        } else {
          if (!isVariantLine) currentGroup = "";
          const weight = isVariantLine
            ? parseWeight(after.match(/^，([^，；）]+)）/u)?.[1]) ?? (currentGroup ? currentGroupWeight : null)
            : blockWeight;
          addShopItem(name, match[4], match[5], sectionInfo, isVariantLine ? currentGroup : "", "", 0, weight);
          fragment.append(`（${match[4]} ${match[5]}`);
        }
        lastIndex = pricedNamePattern.lastIndex;
      }
      if (!changed) return;
      fragment.append(text.slice(lastIndex));
      textNode.replaceWith(fragment);
    };

    const linkTableRow = (row) => {
      const cells = row.querySelectorAll("td");
      const nameCell = cells[0];
      const priceText = cells[cells.length - 1]?.textContent?.trim() || "";
      const priceMatch = priceText.match(/^(\d+)\s*(金幣|銀幣|銅幣)$/u);
      if (!nameCell || !priceMatch || nameCell.querySelector(".equipment-item-link")) return;
      const name = nameCell.textContent.trim();
      nameCell.textContent = "";
      nameCell.appendChild(makeItemLink(name));
      const headers = [...(row.closest("table")?.querySelectorAll("thead th") || [])].map(cell => cell.textContent.trim());
      const quantityColumn = headers.indexOf("數量");
      const weightColumn = headers.indexOf("重量");
      const bundle = quantityColumn > 0 ? Number.parseInt(cells[quantityColumn]?.textContent, 10) : 0;
      const weight = weightColumn > 0 ? parseWeight(cells[weightColumn]?.textContent) : null;
      addShopItem(name, priceMatch[1], priceMatch[2], sectionInfo, currentGroup, "", bundle, weight);
    };

    [...body.childNodes].forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) linkTextNode(node);
      else if (node.nodeType === Node.ELEMENT_NODE) node.querySelectorAll("tbody tr").forEach(linkTableRow);
    });
  });

  globalThis.EQUIPMENT_SHOP_ITEMS = Object.freeze(shopItems);

  const rulePopup = document.createElement("div");
  rulePopup.id = "weaponRulePopup";
  rulePopup.setAttribute("role", "dialog");
  rulePopup.setAttribute("aria-live", "polite");
  rulePopup.innerHTML = `<button type="button" class="close" aria-label="關閉武器規則說明">✕</button><div class="content"></div>`;
  document.body.appendChild(rulePopup);

  const hideRulePopup = () => {
    rulePopup.style.display = "none";
  };

  const showRulePopup = (trigger) => {
    const kind = trigger.dataset.weaponRuleKind;
    const names = trigger.dataset.masteries ? JSON.parse(trigger.dataset.masteries) : [trigger.dataset.weaponRule];
    const rules = names.filter(name => Object.hasOwn(WEAPON_RULE_DESCRIPTIONS[kind] || {}, name));
    if (!rules.length) return;
    const category = kind === "mastery" ? "精通" : kind === "armor" ? "防具規則" : "武器屬性";
    rulePopup.querySelector(".content").innerHTML = rules.map(name => `<div class="title">${escapeCatalogText(name)}</div><div class="weapon-rule-popup-category">${category}</div><div class="monster-detail-line monster-detail-line--first">${escapeCatalogText(WEAPON_RULE_DESCRIPTIONS[kind][name])}</div>`).join("");
    const rect = trigger.getBoundingClientRect();
    rulePopup.style.display = "block";
    let left = Math.min(rect.left, window.innerWidth - rulePopup.offsetWidth - 10);
    let top = Math.min(rect.bottom + 8, window.innerHeight - rulePopup.offsetHeight - 10);
    rulePopup.style.left = `${Math.max(10, left)}px`;
    rulePopup.style.top = `${Math.max(10, top)}px`;
  };

  rulePopup.querySelector(".close").addEventListener("click", hideRulePopup);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideRulePopup();
  });
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest?.("[data-weapon-rule-kind][data-weapon-rule]");
    if (trigger) {
      event.preventDefault();
      event.stopPropagation();
      showRulePopup(trigger);
      return;
    }
    if (!event.target.closest?.("#weaponRulePopup")) hideRulePopup();
  }, true);

});
