# twd20-url 短網址服務

短網址由 [Worker](worker.js) 處理，與網站分開部署。路由與綁定見[正式設定](wrangler.jsonc)，建立與讀取請求見[網站端](../../share-short.js)。完整資料網址不依賴此服務。

短網址自建立起有效 30 天，舊記錄沿用原到期日。持有連結即可讀取分享快照，包含分享者選擇附上的頭像及日誌。HMAC 校驗短碼，不能用來限制觀看者。預覽只顯示固定文案及正式站的 `og-image.jpg`。

## 部署前核對

- 在 Cloudflare **Workers & Pages** 選既有 `twd20-url`。保留 `URLS` 指向的 `TWD20_URLS`、`CREATE_RATE_LIMITER` 和原 `HMAC_SECRET`。密鑰只存 Cloudflare Secret，換掉會影響已發出的短碼。
- 保留正式站 `https://twd20.com/s/` 短址路由及 `workers.dev` 入口。瀏覽器直接向後者建立和讀取快照，勿將整個正式站改由 Worker 接管。
- Dashboard 可部署 `worker.js`。使用 Wrangler 或 Workers Builds 前比對線上的路由、綁定與變數。由 Dashboard 管理的一般變數可用 `--keep-vars` 保留。
- 記下目前部署版本與已驗收、能讀兩種格式的版本。各留一條未到期的測試短址，供回退後驗收。

## 分享格式改版

1. 分清角色存檔版本與分享封套版本。只升角色版本時先確認仍符合 Worker 的驗證。改分享格式則先更新 Worker，保留舊格式讀取。
2. `ENABLE_JSON_SHARE_CREATE` 保持未設定或文字 `false`，先部署能讀新舊記錄的 Worker、網站與 PWA。既有 `#s2=` 和新版 `#share=` 都要能開啟，錯誤分享也必須[隔離觀看者資料](../../docs/DATA-COMPATIBILITY.md#分享隔離)。
3. 在獨立環境以測試角色確認大檔、附件、壓縮及 CPU 用量。驗收後，在 **Settings → Variables and Secrets** 把文字變數 `ENABLE_JSON_SHARE_CREATE` 設為 `true` 並部署。

## 驗收

專案根目錄執行 `node validate-short-share.js`。若測本機 Wrangler，使用獨立設定、本機 KV 和測試密鑰，啟用新版建立，以 `wrangler dev --local` 啟動，再從根目錄執行 `node validate-short-share.js --worker-url http://127.0.0.1:8787`。這項檢查只接受 loopback 位址。

獲授權的線上環境用測試角色驗收。**檢查轉址時不跟隨重新導向**，例如 Windows 用 `curl.exe -sS -D - -o NUL "<短網址>"`。在回傳的正式站網址 `#` 前加 `?analytics=owner` 再用瀏覽器開啟，遵守[測試流量規範](../../docs/TESTING.md#瀏覽器操作)。

- 舊碼應導向 `#s2=`，新碼導向 `#share=`。檢查一般瀏覽器轉址及社群預覽，LINE 內建瀏覽器應照常轉址。
- 對 `GET /api/share/<短碼>` 帶正式站 Origin，分別驗證 gzip 與 identity 解碼後可讀取相同 JSON，確認 CORS 與快取標頭。
- KV 跨區傳播可能稍有延遲。以不同位置重試新連結，並查看 Worker CPU 與 KV Metrics 的用量及失敗紀錄。

## 暫停與回退

先把 `ENABLE_JSON_SHARE_CREATE` 改為 `false` 並部署。這只暫停新版建立，舊版建立及兩種記錄的讀取仍可用。不要刪 KV 或重設密鑰。

若須回退，在 **Deployments** 選已驗收版本執行 **Rollback**。只要新版短碼仍有效，就必須保留可讀二進位 gzip 的 Worker 與能開 `#share=` 的網站。回退後重驗新舊短碼、預覽及停建回應，確認讀取恢復再決定是否重開建立。
