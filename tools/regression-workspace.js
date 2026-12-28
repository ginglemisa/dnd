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

// 首頁儲存站主偏好後會移除查詢參數。重載時保留角色、分享片段與原本的 reload 行為。
async function reloadAsOwner(page) {
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set("analytics", "owner");
    history.replaceState(history.state, "", url);
  });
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

// 提示訊息停留 5–10 秒，可能壓住底下的按鈕。照玩家的做法往旁邊滑掉，不必等它消失。
// 不套用到所有點擊，免得訊息真的擋住操作時測試也沒發現。passive 的訊息不擋點擊，略過。
async function swipeToastsAway(page) {
  const toasts = page.locator("#app-toast > .app-toast:not([data-passive]):not([data-dismissing])");
  for (let left = await toasts.count(); left > 0; left--) {
    const toast = await toasts.last().elementHandle({ timeout: 1000 }).catch(() => null);
    if (!toast) return;
    try {
      // 切換分頁時訊息會跟著戰況列移動。hover 會等它停穩並確認沒被別的東西蓋住。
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

module.exports = { expandAction, targetPicker, gotoWorkspaceSheet, disableClassPrompts, reloadAsOwner, swipeToastsAway, missedNotice, clickTabletopUndo, closeDiceRoller, removeUsedWork };
