# twd20-url Cloudflare Worker

角色短網址一律是 `https://twd20.com/s/<短碼>`，短碼固定七碼，使用 `0-9`、`A-Z`、`a-z`。第 2、6 碼是 HMAC 校驗字元，其餘五碼依序組成 KV key。新舊格式共用 `TWD20_URLS`，每筆從建立起保存 30 天。部署前已建立的短網址保留原到期日。

## 建立短網址

對 [Worker 的建立端點](https://twd20-url.ginglemisa.workers.dev/api/create) 發送 `POST`，使用 `Content-Type: application/json`。只接受正式站的 Origin `https://twd20.com`。

- 新版網頁直接送出 `collectShareState()` 的快照物件，分享格式須為 `__shareStateVersion: 1`，角色存檔版本 `__saveVersion` 須為 8 以上的安全整數。Worker 上限為 UTF-8 JSON **2 MiB** 和 gzip **256 KiB**。壓縮後的二進位 `ArrayBuffer` 寫入 KV，metadata 記錄格式、壓縮方式和原始位元組數。角色規則和欄位的完整驗證由網站執行。 [Workers 壓縮 API](https://developers.cloudflare.com/workers/runtime-apis/web-standards/#compression-streams) · [KV 二進位寫入](https://developers.cloudflare.com/kv/api/write-key-value-pairs/)
- 舊網頁可繼續送 `{"hash":"#s2=..."}`。字串長度為 5～10,000 字元，不可包含換行。舊字串照原格式寫入。
- 選擇附上頭像或日誌時，一併存入 v1 快照的 `__shareAttachments`，共用相同的 JSON 與 gzip 容量。網站讀取時分開驗證角色與附件。
- 成功回傳 `201` 與 `{"shortUrl":"https://twd20.com/s/Id1MqVp"}`。
- 建立 API 依來源 IP 限制每 60 秒 20 次。Origin 檢查通過後、解析及存取 KV 前執行限流。IP 取自 `CF-Connecting-IP`，缺值使用 `unknown`。`429` 附 `Retry-After: 60`。預檢、短址轉址與讀取 JSON 不計入這項限流。Cloudflare 的計數依邊緣位置分開執行。 [Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

部署此版 Worker 後，只升級角色存檔版本時可以沿用既有部署。分享格式版本變更時，請先更新 Worker，再發布使用新分享格式的網站。

## 開啟短網址

`GET /s/<短碼>` 與舊的 `GET /<短碼>` 均先驗證短碼，再讀取 KV。一般瀏覽器收到 `302`。新版導向 `https://twd20.com/#share=<短碼>`，舊版照原路徑導向 `https://twd20.com/#s2=原始資料`。

正式站依新版短碼向 [workers.dev 讀取端](https://twd20-url.ginglemisa.workers.dev) 的 `GET /api/share/<短碼>` 取得 JSON。成功回傳 `200 application/json; charset=utf-8`，附正式站的 CORS 標頭。客戶端接受 gzip 時回傳儲存的 gzip 資料，搭配 `Content-Encoding: gzip` 和 Workers 的 `encodeBody: "manual"`；其他客戶端收到 Worker 解壓後的 JSON。回應帶 `Cache-Control: no-store, no-transform` 和 `Vary: Accept-Encoding`。 [Workers 回應編碼](https://developers.cloudflare.com/workers/runtime-apis/response/#the-encodebody-option) · [Cloudflare 的 Accept-Encoding 行為](https://developers.cloudflare.com/fundamentals/reference/http-headers/#accept-encoding)

已辨識的預覽爬蟲收到 `200` HTML。OG 與 canonical 使用正式短網址，圖片沿用 `https://twd20.com/og-image.jpg`。預覽內容只提供網站固定文案與前往分享角色卡的連結。轉址和預覽均帶 `Cache-Control: no-store` 與 `Vary: User-Agent`。

現有爬蟲辨識涵蓋 `facebookexternalhit`、`Facebot`、`Twitterbot`、`LinkedInBot`、`Slackbot-LinkExpanding`、`Discordbot`、`TelegramBot`、`WhatsApp` 和 `SkypeUriPreview`。LINE 的 App 瀏覽器 `Line/` 照一般瀏覽器轉址。收到網址的人可查看分享快照，短碼的 HMAC 校驗用於驗證代碼格式。

### 錯誤回應

新版應用程式錯誤使用 `{"error":"代碼"}`。

| HTTP | 代碼或格式 | 意義 |
| --- | --- | --- |
| 400 | `invalid_share` | JSON 或快照版本不合規格 |
| 400 | `invalid_share_code` | 短碼不是七個英數字 |
| 403 | `Forbidden` | 建立請求的 Origin 不符 |
| 404 | `share_not_found` | 短碼校驗失敗、沒有資料、連結已過期，或該短碼使用舊格式 |
| 413 | `share_too_large` | UTF-8 JSON 超過 2 MiB |
| 413 | `compressed_share_too_large` | gzip 超過 256 KiB |
| 415 | `invalid_content_type` | 新快照要求 `application/json` |
| 429 | `Too Many Requests` | 建立頻率超出限制，附 `Retry-After` |
| 500 | `invalid_stored_share` | KV 中的新版記錄格式不正確 |
| 503 | `short_share_disabled` | 新版建立暫停 |
| 503 | `share_unavailable` | 服務暫時無法讀取或寫入 |

## 網頁整合

[share-short.js](../../share-short.js) 提供 `window.ShortShare`。分享流程沿用網站的角色快照及唯讀還原。

- `isHash(hash)` 辨識 `#share=`，包含格式錯誤的分享網址。HTML 起始的儲存隔離也須辨識此前綴。
- `isSupportedOrigin()` 檢查目前是否為正式站。`create(snapshot, { signal })` 只在玩家選擇建立短網址後呼叫，成功回傳短網址。
- `read(hash, { signal })` 回傳 UTF-8 JSON 字串，會限制 HTTP 解壓後的資料長度。網頁以 `parseCharacterStateJson()` 驗證，再進入現有分享還原流程。
- 錯誤提供 `error.code` 和 HTTP `error.status`，網路逾時用 `request_timeout`。建立失敗時顯示原因，由玩家重試或選完整資料網址。完整資料網址和離線單檔沿用既有分享流程。

## Cloudflare 部署與開關

1. 在 Cloudflare Dashboard 的 **Workers & Pages** 選擇既有 `twd20-url`。檢查綁定 `URLS` 指向 `TWD20_URLS`，限流 `CREATE_RATE_LIMITER` 沿用編號 `1001`、每 60 秒 20 次，`HMAC_SECRET` 沿用既有 Secret。確認原本的正式站短址路由與 `workers.dev` 入口都已啟用。瀏覽器直接向 `workers.dev` 讀取，因此正式站網域只使用既有短址路由。 [Routes and domains](https://developers.cloudflare.com/workers/configuration/routing/) · [workers.dev 路由](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
2. 依既有部署方式更新 Worker。使用 Dashboard 時於既有 Worker 的程式碼編輯器部署 [worker.js](worker.js)。使用 Wrangler 或 Workers Builds 時先核對 [wrangler.jsonc](wrangler.jsonc) 與正式 Worker 的 routes、綁定及變數。透過 Dashboard 管理一般變數時，可在 Wrangler 部署使用 `--keep-vars` 保留它們。實際 Secret 只存放於 Cloudflare 的 Secret。 [Wrangler 部署設定](https://developers.cloudflare.com/workers/wrangler/configuration/) · [Wrangler deploy](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)
3. 第一階段讓 `ENABLE_JSON_SHARE_CREATE` 保持未設定或 `false`。部署新版讀取端和能讀 `#share=` 的網頁，驗證 PWA 更新、舊短址與預覽。新格式可先在獨立測試環境以測試角色驗證。Workers Free 的每個 HTTP 請求 CPU 上限為 10 ms，開放前應在同方案測試大角色並確認 Worker 的 CPU 指標。KV 跨區傳播短時間內可能讀不到剛建立的短碼，應以不同位置測試新連結。 [Workers CPU 上限](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) · [KV 一致性](https://developers.cloudflare.com/kv/concepts/how-kv-works/#consistency)
4. 開放時進入 **Settings → Variables and Secrets → Add**，新增 **Text** 變數 `ENABLE_JSON_SHARE_CREATE`，值設 `true` 並按 **Deploy**。暫停時改為 `false` 後部署，已建立的新舊短網址以及舊版建立 API 仍可使用。 [Cloudflare Dashboard 的環境變數](https://developers.cloudflare.com/workers/configuration/environment-variables/#add-environment-variables-via-the-dashboard)

### 本機與上線驗收

- 在 repository 根目錄執行 `node validate-short-share.js`，檢查兩種建立格式、舊 KV、預覽、二進位 gzip、HTTP 解碼、容量、限流、機器可讀錯誤及前端 helper。
- 如有本機 Wrangler，使用獨立暫存設定的本機 KV 與測試 HMAC，開啟新版建立，使用 `wrangler dev --local` 啟動後執行 `node validate-short-share.js --worker-url http://127.0.0.1:8787`。測試只接受 loopback 位址。
- 在獲授權的部署環境以測試角色建立新版網址。一般瀏覽器應收到導往 `#share=` 的短轉址，LINE／Discord 預覽應顯示固定 OG。再用 `curl --compressed -i -H "Origin: https://twd20.com" -H "Accept-Encoding: gzip" "<Worker 位址>/api/share/<短碼>"` 確認正式站的 CORS 標頭與可解析的 JSON；使用 `Accept-Encoding: identity` 重測可取得明文 JSON。
- 運作時可在 Workers KV Metrics 觀察寫入失敗與容量。免費方案目前每個帳號 1 GB 與每天 1,000 筆寫入。按每天 100 筆、每筆約 29 KB、30 天估算約 87 MB，另計鍵、metadata 和舊資料。 [Workers KV 價格與配額](https://developers.cloudflare.com/kv/platform/pricing/) · [KV Metrics](https://developers.cloudflare.com/kv/observability/metrics-analytics/)

### 停止建立與回退

1. 上線前在 **Deployments** 記下目前運作中的版本，以及第一個能讀取新舊兩種記錄的新版 Worker 版本。用一條尚未到期的舊短網址記錄正常轉址，之後可用同一條驗收。
2. 若建立新短網址出問題，先把 `ENABLE_JSON_SHARE_CREATE` 改為 `false` 並部署。這個操作保留新舊連結的讀取。驗收可用 `curl -sS -D - -o NUL "<短網址>"` 在 Windows 檢查回應標頭。舊碼走原有 `#s2=`，新碼走 `#share=`，再各用瀏覽器打開一次。macOS 或 Linux 可用 `/dev/null` 代替 `NUL`。
3. 若要回退程式版本，從既有 Worker 的 **Deployments** 為已驗收的版本執行 **Rollback**。也可在此目錄使用 `wrangler rollback <版本 ID>`。只要已發出新版短網址，請選仍能讀二進位 gzip 的版本，並保留能開 `#share=` 的網站版本。回到只有舊格式的程式會讓已發出的新版連結暫時無法讀取。 [Workers 回退文件](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
4. 回退後重驗舊碼、新碼、預覽及停用後的建立錯誤。KV 資料與原綁定會保留，無須刪除 namespace 或重設 HMAC。資料讀取恢復後，再依實際 Worker 版本和用量決定是否開回新版建立。
