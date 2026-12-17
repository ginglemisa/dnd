# 部署、PWA、離線版與私人資源

本機開發依[變更範圍驗證](TESTING.md)，可在發布副本檢查壓縮與快取。推送至 `main` 或手動執行「網站上線」會[部署 GitHub Pages](../.github/workflows/site.yml)。短網址 [Worker](../cloudflare/twd20-url/README.md) 獨立部署，分享格式改版先讓讀取端相容。

## 發布副本與快取

**PWA 雜湊必須依最終發布檔案計算。** Jekyll 與壓縮都會改變內容。只在依 workflow 準備好的發布副本執行下列步驟，勿對原始碼目錄執行。

```sh
node tools/minify-site.js _site
node tools/check-site.js _site
node tools/pwa-release.js _site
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

[私人規則包](../content/README.md#私人內容包)只供本機使用，公開部署與離線單檔均排除。另有私人 repo 供部署取得直式角色卡 PDF 與字型。本機取得方式與缺檔例外見[測試說明](TESTING.md#私人-pdf-資源與唯一略過例外)。

AL 指南與 DDEX 冒險譯文暫停公開，保留私人來源及產物排除檢查。來源更新不會觸發本站部署。需要實際發布或下架時，調整發布清單後手動執行「網站上線」並確認正式站。

若停用整批來源，先移除 `PRIVATE_PAGES_DEPLOY_KEY`，重新部署並驗收後才考慮刪除來源 repo。金鑰仍啟用卻取不到來源時，部署會失敗，先前版本仍在線上。

## GA4 與授權

保留正式網域、網址內容及站主流量隔離，不傳角色、日誌或分享內容。遵守[測試流量規範](TESTING.md#瀏覽器操作)。要在 GA4 報表使用新參數，另於後台註冊自訂維度。

原始碼、SRD、字型、角色紙、圖像與第三方函式庫的授權及署名見 [README](../README.md#授權素材與法律聲明)。
