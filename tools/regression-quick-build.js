"use strict";

const assert = require("node:assert/strict");

// 用正式草稿格式指定起點。開啟精靈時由產品負責還原、整理選擇及計算衍生資料。
async function seedQuickBuild(page, choices, step = "level-one-review") {
  await page.evaluate(({ choices, step }) => {
    const draft = quickBuild.createDraft();
    Object.assign(draft.choices, choices);
    draft.ui.currentStepId = step;
    draft.ui.view = step === "level-one-review" ? "review" : "edit";
    if (!dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft))) throw new Error("無法寫入測試草稿");
  }, { choices, step });
}

async function importQuickBuild(page, choices, { replace = true } = {}) {
  await seedQuickBuild(page, choices);
  const content = await page.evaluate(() => {
    quickBuild.open();
    return quickBuild.getDraft().selections.levelOne?.content;
  });
  await page.locator("[data-import-mobile-card]").click();
  if (replace) await page.getByRole("button", { name: "刪除並匯入", exact: true }).click();
  const dialog = page.locator('.app-dialog[data-variant="quick-build-complete"]');
  await dialog.waitFor();
  // 有任何匯入警告時都不能進入導覽。警告案例在 validate-onboarding 另驗證此契約。
  const startTour = dialog.getByRole("button", { name: "初次遊玩", exact: true });
  assert.ok(await startTour.isEnabled(), `${choices.class} 匯入未完成\n${await dialog.innerText()}`);
  await dialog.locator(".app-dialog__close").click();
  return content;
}

module.exports = { seedQuickBuild, importQuickBuild };
