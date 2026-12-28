// 回歸腳本共用：網站代擲 D20 前都會開「劣勢／D20檢定／優勢」視窗。
// 沒有任何已知來源的一般詢問，由這裡代按「D20檢定」，讓只關心擲骰結果的案例照常運作。
// 遠程與突襲的固定提醒也算一般詢問。有來源、情境條件、資源選項或優劣相抵的視窗一律不碰，由案例自己確認。
//
// 由 regression-legal-notice.js 載入。測試一般詢問本身時，先呼叫 keepD20Prompt(page)。
"use strict";
const playwright = require("playwright");

function autoRoll() {
  const PLAIN = ["同時有優勢與劣勢時，擲 1 顆。", "依這隻生物與目標的狀況決定。優勢與劣勢相抵時，擲 1 顆。"];
  const REMINDERS = ["遭到突襲時，先攻有劣勢。", "5 呎內有能看見你且未失能的敵人時，遠程攻擊有劣勢。", "超過常規射程時有劣勢。"];
  const answer = records => {
    if (window.keepD20Prompt) return;
    for (const node of records.flatMap(record => [...record.addedNodes])) {
      if (node.nodeType !== 1 || !node.matches('.app-dialog[data-variant="d20-roll"]')) continue;
      const buttons = [...node.querySelectorAll(".app-dialog__actions button")];
      const lines = node.querySelector(".app-dialog__body").textContent.trim().split("\n").filter(line => !REMINDERS.includes(line));
      if (buttons.length !== 3 || lines.length !== 1 || !PLAIN.includes(lines[0])) continue;
      buttons.find(button => button.textContent === "D20檢定").click();
    }
  };
  document.addEventListener("DOMContentLoaded", () => new MutationObserver(answer).observe(document.body, { childList: true }));
}

const keepD20Prompt = (page, keep = true) => page.evaluate(value => { window.keepD20Prompt = value; }, keep);

for (const engine of [playwright.chromium, playwright.webkit, playwright.firefox]) {
  const launch = engine.launch.bind(engine);
  engine.launch = async (...args) => {
    const browser = await launch(...args);
    for (const method of ["newContext", "newPage"]) {
      const create = browser[method].bind(browser);
      browser[method] = async (...options) => {
        const target = await create(...options);
        await target.addInitScript(autoRoll);
        return target;
      };
    }
    return browser;
  };
}

module.exports = { keepD20Prompt };
