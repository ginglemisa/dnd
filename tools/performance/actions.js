"use strict";

const itemCount = 100;

// 給瀏覽器一次繪製機會，避免連續操作被合併在同一幀。
function painted(page) {
  return page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

function enterTabletop(page) {
  return page.evaluate(() => {
    if (document.getElementById("utility-menu").inert) throw new Error("工具選單未開啟");
    document.getElementById("tabletop-mode-toggle").click();
    if (document.documentElement.dataset.viewMode !== "tabletop" ||
        document.getElementById("tabletop-panel-overview").hidden ||
        document.getElementById("tabletop-current-hp").textContent !== "20") {
      throw new Error("跑團總覽未顯示預期的 20 HP");
    }
  });
}

function changeHp(page, operation) {
  return page.evaluate(action => {
    const input = document.getElementById("tabletop-life-amount");
    input.value = "5";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector(`#tabletop-life-form button[value="${action}"]`).click();
    const expected = action === "damage" ? "15" : "20";
    if (document.getElementById("hp").value !== expected ||
        document.getElementById("tabletop-current-hp").textContent !== expected) {
      throw new Error(`${action} 後角色卡與跑團總覽應同步為 ${expected} HP`);
    }
  }, operation);
}

function openInventory(page) {
  return page.evaluate(count => {
    document.getElementById("tabletop-tab-resources").click();
    document.getElementById("tabletop-resource-tab-inventory").click();
    const list = document.querySelector("#tabletop-panel-resources #inventory-tags");
    if (!list?.getClientRects().length || list.querySelectorAll("[data-inventory-item]").length !== count) {
      throw new Error(`跑團資源頁未顯示 ${count} 件物品`);
    }
  }, itemCount);
}

async function runActions({ page, measure }) {
  await page.evaluate(() => {
    window.dndStorage.setItem("dnd.tabletopIntroSeen.v1", "1");
    applyStateObject({
      class: "wizard", level: "5", race: "human", background: "sage",
      str: "10", dex: "14", con: "14", int: "18", wis: "12", cha: "8",
      hp: "20", "auto-calculate-key-stats-toggle": true,
    });
    document.getElementById("spells-tab-button").click();
    document.getElementById("spell-search-fab").click();
  });
  await measure("spellLibrary", () => page.evaluate(() => {
    document.getElementById("spell-browse-button").click();
    const spells = document.getElementById("spell-browse-name");
    if (!spells?.getClientRects().length || spells.options.length <= 1) throw new Error("查閱法術清單未載入");
  }));

  await page.evaluate(async () => {
    document.getElementById("spell-browse-name").closest(".app-dialog").querySelector(".app-dialog__close").click();
    document.getElementById("basic-tab-button").click();
    document.getElementById("utility-menu-toggle").click();
    // 工具選單會背景預載 PDF 引擎，避免這次性的工作落入跑團模式計時。
    await ensurePdfExportReady();
  });
  await measure("tabletop", () => enterTabletop(page));
  await measure("damage", () => changeHp(page, "damage"));
  await measure("heal", () => changeHp(page, "heal"));

  // 每筆都是獨立的自訂物品。Inventory.restore 會同步建立標籤，計時只含進入資源頁並開啟攜帶物品。
  await page.evaluate(count => {
    const items = Array.from({ length: count }, (_, i) => ({
      uid: `perf-${i}`, name: `隨身物品 ${i + 1}`, quantity: 1, weight: 0.5,
    }));
    Inventory.restore({ version: 1, items });
    if (new Set(Inventory.entries().map(item => item.uid)).size !== count) throw new Error("準備物品欄失敗");
  }, itemCount);
  await measure("inventory", () => openInventory(page));
}

// 由 runActions 結尾的資源頁出發，保留同一角色與物品，回到資源頁且 HP 復原。
async function runCycle(page) {
  await page.evaluate(() => document.getElementById("tabletop-tab-overview").click());
  await painted(page);
  await page.evaluate(() => {
    document.getElementById("tabletop-return-to-sheet").click();
    if (document.documentElement.dataset.viewMode !== "sheet") throw new Error("未返回角色卡");
    document.getElementById("utility-menu-toggle").click();
  });
  await painted(page);
  await enterTabletop(page);
  await painted(page);
  await changeHp(page, "damage");
  await painted(page);
  await changeHp(page, "heal");
  await painted(page);
  await page.evaluate(() => {
    document.getElementById("tabletop-tab-actions").click();
    if (document.getElementById("tabletop-panel-actions").hidden) throw new Error("未切到跑團行動頁");
  });
  await painted(page);
  await openInventory(page);
  await painted(page);
}

module.exports = { runActions, runCycle, painted };
