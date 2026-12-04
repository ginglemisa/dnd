"use strict";

// Existing sheet regressions enter through the same role selection as a player.
async function gotoWorkspaceSheet(page, url, options) {
  const response = await page.goto(url, options);
  const address = new URL(page.url());
  if (address.hash || address.searchParams.has("character") ||
    !["/", "/index.html", "/current/index.html", "/twd20.html"].includes(address.pathname)) return response;
  if (!await page.evaluate(() => Boolean(window.WorkspaceCharacters))) return response;
  const home = page.locator("#workspace-home");
  await home.getByRole("button", { name: "新增角色", exact: true }).waitFor();
  const first = home.locator(".workspace-character").first();
  if (await first.count()) await first.click();
  else {
    await home.getByRole("button", { name: "新增角色", exact: true }).click();
    await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
  }
  await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() &&
    document.getElementById("alignment")?.dataset.autosaveBound === "true");
  return response;
}

module.exports = { gotoWorkspaceSheet };
