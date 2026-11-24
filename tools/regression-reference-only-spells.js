// 回歸腳本共用：把指定的法術改成「只供查閱」（只有 SRD 版、角色不能用）的假資料。
// 六到九環補上網站版後，內容檔裡沒有真實的只供查閱法術；這條程式路徑（SpellCatalog.getReferenceSpell、搜尋與查閱只開 SRD 版、
// 物品施法的 playable: false）保留給之後的私人或其他內容，用這份假資料測。
// 改法等同建置對沒有 site 區塊的法術產生的形狀：spellRules 拿掉 playable、spellText 沒有這一筆；outcomes 與 SRD 版不變。
//
// 用法：
// - 純 Node：在 spell-content.generated.js 與 spell-list.js 之間插入 referenceOnlySpellPatch(ids)。
// - Playwright：await routeReferenceOnlySpells(pageOrContext, ids)，之後載入的頁面都套用（只改這個 page／context）。
"use strict";

function referenceOnlySpellPatch(spellIds) {
  return `\n;for (const spellId of ${JSON.stringify(spellIds)}) {
  if (!spellRules[spellId]?.playable) throw new Error(\`假資料要從角色可用的法術改：\${spellId}\`);
  delete spellRules[spellId].playable;
  delete spellText[spellId];
}\n`;
}

async function routeReferenceOnlySpells(target, spellIds) {
  await target.route(/\/spell-content\.generated\.js(?:\?|$)/u, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}${referenceOnlySpellPatch(spellIds)}` });
  });
}

module.exports = { referenceOnlySpellPatch, routeReferenceOnlySpells };
