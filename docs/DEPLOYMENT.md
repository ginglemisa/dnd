# 部署、PWA、離線版與私人資源

本機開發依[變更範圍驗證](TESTING.md)，可在發布副本檢查壓縮與快取。推送至 `main` 或手動執行「網站上線」會[部署 GitHub Pages](../.github/workflows/site.yml)。短網址 [Worker](../cloudflare/twd20-url/README.md) 獨立部署，分享格式改版先讓讀取端相容。

## 發布副本與快取

Pages 直接發布靜態檔案。[發布清單](../tools/publish-site.js)從首頁取得腳本與樣式，與 PWA 共用延遲載入及 PDF 清單。新增圖片、其他頁面或只走網路的資源時，需同步更新清單。工程文件、測試、工具、原始資料與未列出的檔案均不發布。這項限制只適用網站，公開 repo 的檔案與歷史仍可查閱。

**PWA 雜湊必須依最終發布檔案計算。** 本機請先在乾淨副本執行公開建置和單檔建置。以下指令建立全新的 `_site` 並在壓縮後檢查，勿將輸出指向原始碼目錄。

```sh
npm run build:public
npm run build:offline
node tools/publish-site.js prepare _site
node tools/minify-site.js _site
node tools/check-site.js _site
node tools/pwa-release.js _site
node tools/publish-site.js verify _site
```

傳統 script 共用頂層名稱，避免模組式改名及依賴原始碼文字。需要 `document.currentScript`、逐檔間微任務或特定宣告時機的腳本，須放在[合併範圍](../tools/minify-site.js)外。保留未合併的壓縮單檔，讓使用舊首頁的瀏覽器仍能載入。

## 資源版本與 PWA

- 正式載入的 CSS／JS 有功能或樣式改動時，只更新該資源在 `index.html` 的 `?v=`。產生檔版本交給發布建置 `npm run build -- --stamp-version`。
- 新增延遲載入項目時查 [lazyScripts](../tools/pwa-release.js)、[發布開頁檢查](../tools/check-site.js)與單檔離線版。大型 PDF 資源獨立換版，改名時同步核對 `pdfAssetNames` 和 `pdf-export.js`。
- 首頁勿直接寫 email。Cloudflare 的郵件混淆會改寫回應，使首頁雜湊不符。保留 `legal-modal.js` 補上 mailto 的做法。
- `/al/` 走網路，不加入離線快取。根目錄 `og-image.jpg` 供短網址預覽使用。

## 單檔離線版

下載的 `twd20.html` 和主畫面 App 的 Service Worker 快取分開。下載版排除私人內容、停用 PDF 匯出與安裝入口，分享使用正式站完整資料網址。除這些差異外應與網頁版功能一致。

修改載入、內嵌、產物或離線分享時，從根目錄依序執行 `npm run build` 與 `npm run build:offline`。後者需要 `pwsh`，[腳本](../build-offline-nopdf.ps1)內含驗證。測完清除本次產物，不手改或提交。

## 私人內容與發布資源

[私人規則包](../content/README.md#私人內容包)只供本機使用，公開部署與離線單檔均排除。直式角色卡 PDF 與字型由另一個 repo 提供，部署時加入正式站供瀏覽器下載，不隨公開原始碼提供。本機取得方式與缺檔例外見[測試說明](TESTING.md#私人-pdf-資源與唯一略過例外)。

AL 指南與 DDEX 冒險譯文暫停公開，保留私人來源及產物排除檢查。來源更新不會觸發本站部署。需要實際發布或下架時，調整發布清單後手動執行「網站上線」並確認正式站。

若停用整批來源，先移除 `PRIVATE_PAGES_DEPLOY_KEY`，重新部署並驗收後才考慮刪除來源 repo。金鑰仍啟用卻取不到來源時，部署會失敗，先前版本仍在線上。

## GA4 與授權

保留正式網域、網址內容及站主流量隔離，不傳角色、日誌或分享內容。遵守[測試流量規範](TESTING.md#瀏覽器操作)。要在 GA4 報表使用新參數，另於後台註冊自訂維度。

網址帶查詢參數或片段時不載入統計。唯一例外是角色頁的 `?character=`，而且 ID 須為網站隨機產生的格式，送出的 `page_location` 不含 ID。新增頁面參數時要一併決定是否放行，否則該頁會沒有任何統計。GA4 加強型評估若開啟「根據瀏覽器記錄事件的網頁變更」，仍可能讀到完整網址。

自創房規只送事件名稱，不附筆數或作品內容。前三項在選角頁判斷，同一人每次回到選角頁都會再送，報表以使用者數為準。

| 事件 | 條件 |
| --- | --- |
| `homebrew_library_5` | 房規庫超過 4 筆，含匯入和舊版自動轉入的作品 |
| `homebrew_in_use` | 有角色正在使用房規庫裡的作品 |
| `homebrew_class_in_use` | 其中包含自創職業或子職 |
| `homebrew_json_import`、`homebrew_json_export` | 單獨匯入或匯出房規。角色備份另計為 `character_json_import`、`character_json_export`，全部備份不計 |

原始碼、SRD、字型、角色紙、圖像與第三方函式庫的授權及署名見 [README](../README.md#授權素材與法律聲明)。
