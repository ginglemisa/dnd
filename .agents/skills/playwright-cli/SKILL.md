---
name: playwright-cli
description: 用 Playwright CLI 在瀏覽器重現 twD20 操作、檢查版面或追查互動問題。
allowed-tools: Bash(playwright-cli:*) Bash(npx:*) Bash(npm:*)
---

# twD20 瀏覽器檢查

CLI 適合逐步重現互動。若已有涵蓋情境的回歸腳本，可直接依[驗證範圍](../../../docs/TESTING.md)執行。

**每次測試載入本站都要在 `#` 前帶 `analytics=owner`，包括分享網址、新分頁與新 context。禁止向真實 GA4 送測試事件。** 使用獨立測試資料，依[瀏覽器操作](../../../docs/TESTING.md#瀏覽器操作)處理法律聲明與清理。

## 本機範例

`npm run dev` 會印出含站主參數的網址。以下用預設埠示範窄螢幕檢查。網址用本次伺服器的輸出，`layout` 可換成未使用的工作階段名稱。專案依賴已提供 CLI，參考文件中的 `playwright-cli` 可換成 `npx --no-install playwright cli`。

```sh
npx --no-install playwright cli -s=layout open "http://127.0.0.1:8080/index.html?analytics=owner"
npx --no-install playwright cli -s=layout resize 360 800
npx --no-install playwright cli -s=layout snapshot --depth=4
npx --no-install playwright cli -s=layout screenshot
npx --no-install playwright cli -s=layout close
```

`snapshot` 或 `find` 可取得當前元素代號，`click e5` 中的 `e5` 要換成實際代號。也可用 CSS 選擇器或 `getByRole` 定位。版面可看截圖，元素位置可用 `snapshot --boxes`。需要使用者在頁面上標註時才用 `show --annotate`。其他指令與選項可查 `npx --no-install playwright cli --help`。

## 依問題查閱

- 操作或讀值用[元素屬性](references/element-attributes.md)與[自訂 Playwright 程式](references/running-code.md)。
- 跨分頁、隔離環境或還原測試資料見[工作階段](references/session-management.md)與[儲存狀態](references/storage-state.md)。
- 重現請求失敗見[模擬網路](references/request-mocking.md)，追查前後狀態見[追蹤](references/tracing.md)，示範操作見[錄影](references/video-recording.md)。
- 要留下回歸案例或排查失敗，見[撰寫案例](references/test-generation.md)與[執行及除錯](references/playwright-tests.md)。
