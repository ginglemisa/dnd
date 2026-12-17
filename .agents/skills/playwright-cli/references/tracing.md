# 追查瀏覽器互動

要找出哪一步發生偏差，可用追蹤檔比對操作前後的 DOM、畫面、主控台訊息與網路請求。單看版面可直接截圖，示範操作則可用[錄影](video-recording.md)。

## 擷取問題發生的區段

在同一個瀏覽器工作階段開始和停止追蹤。若問題發生在載入期間，可先開空白分頁再導向測試網址。以下使用 `npm run dev` 的預設埠，已有工作階段時可從 `tracing-start` 開始。

```sh
npx --no-install playwright cli -s=layout open
npx --no-install playwright cli -s=layout tracing-start
npx --no-install playwright cli -s=layout goto "http://127.0.0.1:8080/index.html?analytics=owner"
npx --no-install playwright cli -s=layout find "新增角色"
npx --no-install playwright cli -s=layout tracing-stop
npx --no-install playwright cli -s=layout close
```

## 判讀與清理

CLI 會列出 `.playwright-cli/traces/` 下的檔案。`.trace` 記錄操作與畫面狀態，`.network` 記錄請求和回應，`resources/` 存放重播用的資源。追蹤會增加執行成本，動態內容也可能無法完全重播。正式量測見[效能比較](../../../../docs/TESTING.md#效能比較)。

追蹤檔可能包含請求內容、角色資料和畫面。使用測試資料，避免提交或公開這些檔案。清理範圍限於本次產生且不需保留的檔案。
