# 部署、PWA、離線版與私人資源

本文件保留發布時容易漏掉的操作與邊界。流程以 [site.yml](../.github/workflows/site.yml) 為準；本機選測見 [TESTING.md](TESTING.md)，資料保存與分享相容見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

## 部署流程與壓縮

push 到 `main` 或手動執行「網站上線」會部署 GitHub Pages。流程會建置內容並檢查格式、跨檔引用與 ID 基準，執行與本機共用的 [設計工程檢查](TESTING.md#設計工程檢查)，產生單檔離線版，再檢查壓縮後網站與產生 PWA 發布雜湊；它不執行 `npm test` 的整套回歸，部署成功不能代替本機回歸結果。

**PWA 雜湊必須依最終發布檔案計算。** Jekyll 與壓縮都會改變檔案內容，因此順序不可改成先算雜湊再處理檔案。已準備好發布目錄時，可在本機依序確認：

```sh
node tools/minify-site.js _site
node tools/check-site.js _site
node tools/pwa-release.js _site
```

`_site` 應是依 workflow 準備的發布內容，不是原始碼目錄。壓縮只作用於發布副本，產物不提交；壓縮範圍與排除項目直接查 [minify-site.js](../tools/minify-site.js)。傳統 script 共用頂層名稱，不能任意套用模組式改名；程式也不能依賴原始碼的排版、註解或函式原文。

單檔壓縮完成後，`minify-site.js` 依發布首頁 `head` 的順序合併相鄰的 `user-content-*.js` 或 `tabletop-*.js`，兩組分開處理。只有單純的 `src` 與 `defer` 標籤參與，遇到其他標籤或不同嚴格模式就分段。`user-content.js` 仍在工廠之後獨立執行。新增模組只需在原始首頁安排載入位置。依賴 `document.currentScript`、逐檔執行間的微任務或頂層宣告時機的腳本，應放在合併範圍外。修改合併工具時可跑 `node --test tools/minify-site.test.js`。

合併檔的 `?v=` 取自合併後內容的 SHA-256 前 16 碼。發布目錄保留壓縮單檔供仍使用舊首頁的瀏覽器請求，PWA 只預快取新首頁實際引用的版本。單檔離線版在此步驟前由原始首頁另行產生。

[check-site.js](../tools/check-site.js) 驗證發布檔案能載入並操作主要入口，失敗就不部署。新增必要的全域物件或延遲載入資料時，檢查它是否也需納入這道發布檢查。

## 資源版本與 PWA

修改正式載入的 CSS／JS，只更新該資源在 `index.html` 的 `?v=`；產生檔的版本由發布建置統一處理，不手改：

```sh
npm run build -- --stamp-version
```

[pwa-release.js](../tools/pwa-release.js) 從發布版首頁讀取本機 script 清單。新增必要的延遲載入程式或資料時，另核對 `lazyScripts`。PDF 範本與字型另用 `pdfAssetNames`，避免每次版本更新都重下載大型資源；新增或改名時同步核對 `pdf-export.js`。實際安裝、下載與換版流程查 `pwa.js`、`sw.js`。

有兩個容易從一般重構漏掉的限制：

- `index.html` 不直接放 email 地址。Cloudflare 的電子郵件混淆會改寫回應，使首頁雜湊無法吻合；mailto 由 `legal-modal.js` 補上。
- `/al/` 的冒險者聯盟規則頁走網路，不加入離線快取。`og-image.jpg` 留在根目錄，短網址 Worker 固定引用它。

## 單檔離線版

`twd20.html` 是 [build-offline-nopdf.ps1](../build-offline-nopdf.ps1) 產生的下載版，與主畫面 App 的 Service Worker 快取分開。它不含私人內容，停用 PDF 匯出與安裝入口，分享使用正式站的完整資料網址；除這些明列差異外，功能應與網頁版一致。產物不提交、不手改。

修改載入順序、內嵌資源、新產物或離線分享時，在專案根目錄執行：

```sh
npm run build
npm run build:offline
```

離線建置需可執行 `pwsh`，腳本內含自身驗證；測完刪除產物。新增延遲載入入口時，也要核對離線成品如何取得該資料，不能只確認線上檔案存在。

## 私人內容包

`content/private/` 是只供本機使用的規則內容包。私人內容不得提交、複製到公開檔案或成為公開建置的依賴；支援種類、格式與私人 ID 基準依 [content/private/README.md](../content/private/README.md)，不另維護一份清單。

新 worktree 不會自帶私人規則檔。要確認公開版本，可執行 `npm run build -- --public-only`；公開部署與單檔離線版同樣排除這些內容。

## 私人資源與額外部署檔案

這是另一個入口：`site.yml` 依固定清單，從私人 repo 取得要發布的靜態頁面與直式角色卡資源；它們不進本 repo。AL 指南與 DDEX 冒險譯文暫停公開，部署不複製這些檔案，並檢查發布產物不含原路徑；私人來源保留。角色卡 PDF 與字型照常發布。

來源 repo 更新不會觸發本站部署，更新或下架後須手動執行「網站上線」。暫停發布頁面時，修改發布清單並重新部署，不必刪除私人來源。要停用整批來源，先移除這段流程使用的 `PRIVATE_PAGES_DEPLOY_KEY`，部署並確認下架後，再刪來源 repo；金鑰仍啟用卻取不到來源時，部署會失敗，正式站仍保留上一版。

本機 PDF 資源用 `npm run assets:private` 複製，不提交；來源位置與沒有私人 repo 時的測試方式見 [私人 PDF 資源與唯一略過例外](TESTING.md#私人-pdf-資源與唯一略過例外)。

## 短網址 Worker

Worker 獨立部署與啟用，操作見 [站主教學](../cloudflare/twd20-url/README.md)。分享資料的保存範圍與相容邊界見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

## GA4

流量閘門在 `index.html`，事件入口在 `analytics.js`。保留正式網域、網址內容與站主流量的隔離，不傳送角色、日誌或分享內容。任何測試載入都須帶 `analytics=owner`，放在 `#` 之前，詳見 [測試流量](TESTING.md#analyticsowner)。

事件與參數直接查送出事件的程式；新增要在報表使用的參數時，仍需在 GA4 後台註冊自訂維度。

## 授權與 Attribution

`LICENSE.txt` 的 MIT 只涵蓋有權授權的原始碼；SRD、字型、角色紙、圖像與第三方函式庫各依原授權。完整 Attribution 見 [README.md](../README.md)。
