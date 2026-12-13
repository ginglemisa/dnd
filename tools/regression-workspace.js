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

module.exports = { gotoWorkspaceSheet, disableClassPrompts };
