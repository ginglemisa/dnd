// 圖鑑與搜尋使用建置好的品項。表格的品名在圖鑑是按鈕，在詳情顯示中英文名稱。
globalThis.EquipmentNotes = (() => {
  "use strict";

  const escapeCatalogText = (value) => String(value ?? "--")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  const itemLink = (name) => {
    const text = escapeCatalogText(name);
    return `<button type="button" class="equipment-item-link" data-item-name="${text}" aria-haspopup="dialog" aria-label="查看${text}的詳情">${text}</button>`;
  };

  function renderTable({ headers, variants }, renderName = itemLink) {
    if (!headers) return "";
    const cell = (tag, html) => `<${tag} style="border:1px solid #aaa; padding:3px;">${html}</${tag}>`;
    const heading = headers.map(label => cell("th", escapeCatalogText(label))).join("");
    const rows = variants.map(({ name, cells }) => {
      const values = cells.map(value => cell("td", escapeCatalogText(value))).join("");
      return `<tr>${cell("td", renderName(name))}${values}</tr>`;
    }).join("");
    return `<table style="border-collapse:collapse; width:100%; font-size:0.98em;"><thead><tr>${heading}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  function inlineVariants({ headers, variants }, renderName = String, renderMeta = String) {
    if (headers || !variants) return "";
    return "\n變體：" + variants.map(({ name, meta }) => `${renderName(name)}（${renderMeta(meta)}）`).join("，");
  }

  function renderSection(key) {
    const { intro, items } = globalThis.EQUIPMENT_NOTE_SECTIONS[key];
    const blocks = items.map(item => {
      const heading = `${itemLink(item.name)}（${escapeCatalogText(item.meta)}）`;
      const variants = item.headers
        ? `${item.tableCaption ? "\n\n" + escapeCatalogText(item.tableCaption) : ""}\n${renderTable(item)}`
        : inlineVariants(item, itemLink, escapeCatalogText);
      return `${heading}\n${escapeCatalogText(item.description)}${variants}`;
    });
    if (intro) blocks.unshift(escapeCatalogText(intro));
    return blocks.join("\n\n");
  }

  return Object.freeze({ itemLink, renderTable, inlineVariants, renderSection, escapeCatalogText });
})();

// 圖鑑只供查閱，沒有角色欄位。保留收合標題供滑動預覽，進裝備頁才建表。
function renderEquipmentReference(container) {
  container.innerHTML = `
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
      <div class="small-text equipment-note-body" style="white-space:pre-line;">${EquipmentNotes.renderSection("工匠工具")}</div>
    </details>

    <details>
      <summary class="equipment-note-summary">其他工具</summary>
      <div class="small-text equipment-note-body" style="white-space:pre-line;">${EquipmentNotes.renderSection("其他工具")}</div>
    </details>

    <details>
      <summary class="equipment-note-summary">冒險用品</summary>
      <div class="small-text equipment-note-body" style="white-space:pre-line;">${EquipmentNotes.renderSection("冒險用品")}</div>
    </details>
`;

  const { escapeCatalogText, itemLink } = EquipmentNotes;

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
      { html: itemLink(weapon.名稱) },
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
      { html: itemLink(armor.名稱) },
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

  container.addEventListener("click", event => {
    const button = event.target.closest?.(".equipment-item-link");
    if (button && !globalThis.openEquipmentDetailByName?.(button.dataset.itemName, button)) {
      globalThis.AppDialog?.showMessage({ title: "物品詳情", message: "暫時無法讀取此物品的說明，請重新載入頁面後再試。", trigger: button });
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const container = document.getElementById("equipment-notes-section");
  if (!container) return;
  container.innerHTML = `<details>
    <summary class="equipment-note-summary">裝備圖鑑</summary>
    <div class="equipment-note-body equipment-reference-body"></div>
  </details>`;
  function onEquipmentTab() {
    if (!container.closest(".tab-content.active")) return;
    renderEquipmentReference(container.querySelector(".equipment-reference-body"));
    window.removeEventListener("tabchange", onEquipmentTab);
  }
  window.addEventListener("tabchange", onEquipmentTab);
  onEquipmentTab();

  // 其他分頁、快速創角也會開啟武器規則。
  const { escapeCatalogText } = EquipmentNotes;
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
