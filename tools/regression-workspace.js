"use strict";

// Existing sheet regressions enter through the same role selection as a player.
async function gotoWorkspaceSheet(page, url, options) {
  const response = await page.goto(url, options);
  const address = new URL(page.url());
  if (address.hash ||
    !["/", "/index.html", "/current/index.html", "/twd20.html"].includes(address.pathname)) return response;
  if (!await page.evaluate(() => Boolean(window.WorkspaceCharacters))) return response;
  const home = page.locator("#workspace-home");
  const expectedId = address.searchParams.get("character");
  if (!expectedId) {
    const add = home.getByRole("button", { name: "新增角色", exact: true });
    await add.waitFor();
    const first = home.locator(".workspace-character").first();
    await prepareOwnerNavigation(page);
    if (await first.count()) await first.click();
    else {
      await add.click();
      await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
    }
  }
  await page.waitForFunction(id => {
    const active = window.WorkspaceCharacters?.getActive();
    return active && (!id || active.id === id) && document.getElementById("alignment")?.dataset.autosaveBound === "true";
  }, expectedId);
  return response;
}

// 只在角色已載入後設定，避免把測試偏好誤當成舊裝置的搬遷資料。
function disableClassPrompts(target) {
  return target.addInitScript(() => {
    document.addEventListener("workspace:character-ready", () => dndStorage.setItem(CLASS_FEATURE_PROMPT_DISABLED_KEY, "true"));
  });
}

// 首頁儲存站主偏好後會移除查詢參數。導頁或重載前補回，保留角色與分享片段。
async function prepareOwnerNavigation(page) {
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set("analytics", "owner");
    history.replaceState(history.state, "", url);
  });
}

async function reloadAsOwner(page) {
  await prepareOwnerNavigation(page);
  return page.reload();
}

// 施法或治療的對象，是一組並排的單選按鈕。
function targetPicker(scope, question) {
  const group = scope.getByRole("group", { name: question, exact: true });
  return {
    group,
    choose: value => group.locator(`input[value="${value}"]`).check(),
    labels: () => group.locator("label").allTextContents(),
    value: () => group.evaluate(node => node.querySelector("input:checked")?.value || ""),
    isFocused: () => group.evaluate(node => node.contains(document.activeElement))
  };
}

// 骰面選單。骰面是三角形，按鈕方框的中心可能落在隔壁那一面，所以點圖示與字。
async function openMenu(page) {
  const toggle = page.locator("#utility-menu-toggle");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
}

async function closeMenu(page) {
  if (await page.locator("#utility-menu-toggle").getAttribute("aria-expanded") === "true") await page.locator("#utility-menu-close").click();
}

// 選單裡的任何入口。selector 可以是骰面、刪除角色，或「匯出與分享」裡的項目。
async function clickMenuEntry(page, selector) {
  await openMenu(page);
  if (await page.locator(`#menu-export ${selector}`).count()) {
    await page.locator("#menu-export-btn .d20-face__label").click();
    await page.locator(selector).click();
    return;
  }
  const entry = page.locator(`#utility-menu ${selector}`);
  const label = entry.locator(".d20-face__label");
  await (await label.count() ? label : entry).click();
}

async function openSettings(page) {
  await clickMenuEntry(page, "#menu-settings-btn");
  const dialog = page.locator('.app-dialog[data-variant="menu-settings"]');
  await dialog.waitFor();
  return dialog;
}

// name 是 dice-position、scroll-position 或 ui-theme。
async function chooseSetting(page, name, value) {
  await page.locator(`#menu-settings label:has(input[name="${name}"][value="${value}"])`).click();
}

// 角色卡與跑團中的資料查閱。給 group 就直接打開那一類，已經開著的視窗不重開。
async function openReference(page, group = "") {
  const reader = page.locator('.app-dialog[data-variant="reference-reader"]');
  if (!await reader.count()) await clickMenuEntry(page, "#reference-reader-btn");
  await reader.locator(".reader-index").first().waitFor();
  if (group) await reader.locator(`[data-reader-group="${group}"]`).click();
  return reader;
}

// 疊在上面的視窗先各自關掉，再關查閱視窗回到頁面。
async function closeReference(page) {
  const reader = page.locator('.app-dialog[data-variant="reference-reader"]');
  await reader.locator(".app-dialog__close").click();
  await reader.waitFor({ state: "detached" });
}

// 提示訊息停留 5–10 秒，可能壓住底下的按鈕。照玩家的做法往旁邊滑掉，不必等它消失。
// 不套用到所有點擊，免得訊息真的擋住操作時測試也沒發現。passive 的訊息不擋點擊，略過。
async function swipeToastsAway(page) {
  const toasts = page.locator("#app-toast > .app-toast:not([data-passive]):not([data-dismissing])");
  for (let left = await toasts.count(); left > 0; left--) {
    const toast = await toasts.last().elementHandle({ timeout: 1000 }).catch(() => null);
    if (!toast) return;
    try {
      // 視窗開關或按鈕換排會移動訊息。hover 會等它停穩並確認沒被別的東西蓋住。
      await toast.hover({ timeout: 2000 });
      const box = await toast.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.down();
      await page.mouse.move(x + box.width * 0.4, y, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction(node => !node.isConnected, toast, { timeout: 2000 });
    } catch (error) {
      // 滑到一半剛好自己消失不算失敗，還留在畫面上才是滑不掉。
      await page.mouse.up();
      if (await toast.evaluate(node => node.isConnected)) throw error;
    }
  }
}

// 攻擊未命中而且沒有後續時，只有短提示，不開結果視窗。讀完就收起，免得壓住後面的操作。
async function missedNotice(page) {
  const toast = page.locator("#app-toast .app-toast__message", { hasText: "未命中。" }).last();
  await toast.waitFor();
  await page.locator(".app-dialog").waitFor({ state: "detached" });
  const notice = await toast.innerText();
  await page.evaluate(() => AppDialog.dismissToasts());
  return notice;
}

async function clickTabletopUndo(page) {
  await swipeToastsAway(page);
  await page.locator("#tabletop-undo").click();
}

async function closeDiceRoller(page) {
  await swipeToastsAway(page);
  await page.locator("#dice-roller-close").click();
}

// 角色正在用的房規作品，移除前會列出受影響的角色請玩家確認。沒按確認，移除就一直不會完成。
// 網站依已存檔的角色判斷，所以先存檔，確認視窗才不會因自動存檔的快慢時有時無。
async function removeUsedWork(page, remove, value) {
  if (!await page.evaluate(() => saveAllFields())) throw new Error("移除作品前無法存檔");
  const [removed] = await Promise.all([
    page.evaluate(remove, value),
    page.getByRole("button", { name: "移除作品", exact: true }).click()
  ]);
  if (!removed.ok) throw new Error(`無法移除作品：${JSON.stringify(removed)}`);
}

// 跑團行動按鈕再按一次會收回說明，已展開時不再按。
async function expandAction(option) {
  if (await option.getAttribute("aria-expanded") !== "true") await option.click();
}

module.exports = { openMenu, closeMenu, clickMenuEntry, openSettings, chooseSetting, openReference, closeReference,
  expandAction, targetPicker, gotoWorkspaceSheet, disableClassPrompts, prepareOwnerNavigation, reloadAsOwner, swipeToastsAway, missedNotice, clickTabletopUndo, closeDiceRoller, removeUsedWork };
