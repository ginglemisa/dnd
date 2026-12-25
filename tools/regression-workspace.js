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

module.exports = { targetPicker, gotoWorkspaceSheet, disableClassPrompts, reloadAsOwner };
