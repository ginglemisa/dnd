// 回歸腳本共用（兼職 C3，D5、C3①）：玩家親自在數值頁的職業下拉換職業，會先跳確認視窗、按確認才換。
// 用鍵盤走玩家路徑（受信任的 change）的腳本，按完鍵呼叫 confirmClassChoice(page) 替玩家按確認。
// Playwright 的 selectOption 派的是程式事件，不會跳視窗，用 selectOption 的地方不用改。
"use strict";

const CONFIRM_TITLE = /^(選擇.+作為(起始)?職業|把(起始)?職業改(成.+|回待選))？$/u;

async function confirmClassChoice(page) {
  const dialog = page.locator(".app-dialog", { has: page.locator("h2", { hasText: CONFIRM_TITLE }) });
  await dialog.waitFor({ timeout: 5000 });
  await dialog.locator(".app-dialog__button--primary").click();
  await dialog.waitFor({ state: "detached" });
}

module.exports = { confirmClassChoice };
