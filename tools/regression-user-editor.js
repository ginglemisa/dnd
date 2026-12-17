"use strict";

// 編輯細節前，從實際編輯畫面展開進階設定。既有的能力、特質和選項仍由各案例選取。
async function expandUserSettings(scope) {
  await scope.waitFor({ state: "attached" });
  const sections = scope.locator(".user-editor-fold:not([open])").filter({ hasNot: scope.page().locator("#user-work-state-name") }).locator(":scope > summary");
  await sections.evaluateAll(summaries => summaries.forEach(summary => summary.click()));
}

module.exports = { expandUserSettings };
