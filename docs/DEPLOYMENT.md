# 部署、PWA、離線版與私人資源

本文件維護發布流程、快取版本、PWA、單檔離線版及私人資源邊界。全域約束見 [AGENTS.md](../AGENTS.md)，本機回歸測試見 [TESTING.md](TESTING.md)，分享資料格式見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

## 部署流程與壓縮

GitHub Actions（`.github/workflows/site.yml`）在 push 到 `main` 時建置、產生離線角色卡並部署 GitHub Pages。回歸測試只在本機推送前執行，Actions 不跑回歸測試。

Jekyll 建置之後、`tools/pwa-release.js` 之前，就地壓縮發布目錄裡本站的 HTML、JS、CSS，再開頁檢查：

```sh
node tools/minify-site.js _site
node tools/check-site.js _site
```

`check-site.js` 不通過就不部署。

### 壓縮範圍與設定

| 項目 | 契約 |
| --- | --- |
| 壓縮範圍 | 發布目錄根目錄的 `*.html`、`*.js`、`*.css` 與 `css/`。 |
| 排除 | `*.min.js`、`sw.js`、`twd20.html`、私人 repo 併入的 `/al/` 與 `ddex01xx.html`。 |
| 原始碼與產物 | repo 原始碼維持可讀；壓縮結果不提交。 |
| JavaScript | terser 只縮區域變數，傳統 script 共用的頂層全域名稱不縮；設定 `ecma: 2020`、`safari10`，不做 unsafe 壓縮。 |
| HTML | 只收合空白、拿掉註解，屬性一律不動。 |

程式不得依賴原始碼的排版、註解或函式原始碼文字。部署壓縮依賴是 `terser`、`clean-css`、`html-minifier-terser`；依賴變更仍受根目錄的開發規範約束。

### 發布目錄檢查

`check-site.js` 檢查壓縮後網站的 console error、資源 404、主要全域物件、法術頁、跑團模式與延遲載入的資料。新增角色卡必要的全域物件或延遲載入資料時，一併加進 `check-site.js`。

本機要確認壓縮結果時，用模擬的發布目錄（`git archive` 的檔案加上建置產物）跑上述兩支腳本。

## 資源版本與固定路徑

修改正式部署載入的 CSS／JS 時，只更新該資源在 `index.html` 的 `?v=`。各 `*.generated.js` 的 `?v=` 由上線建置自動產生，不手改：

```sh
npm run build -- --stamp-version
```

圖片放 `images/`、字型放 `fonts/`。`og-image.jpg` 必須留在根目錄，因為短網址 Worker 固定引用它。

Script 的載入順序與 `defer` 契約見 [ARCHITECTURE.md](ARCHITECTURE.md)。變更全域 API、DOM ID、data attribute、檔名或載入順序時，搜尋並同步所有 JS、CSS、驗證腳本與 `build-offline-nopdf.ps1`。

## 主畫面安裝與離線跑團

`manifest.webmanifest` 固定從首頁啟動。`pwa.js` 只在正式站首頁啟用安裝選單與 `/sw.js`。

部署在 Jekyll 完成、發布目錄壓縮後執行：

```sh
node tools/pwa-release.js _site
```

這個步驟將核心資源及實際檔案雜湊寫入發布用 worker。新增角色卡必要程式，包含延遲載入的規則資料時，同步核心資源清單。

### 首頁雜湊與更新

`index.html` 不可出現 email 地址。Cloudflare 的電子郵件地址混淆會在每次回應改寫它，使首頁雜湊永遠不合、離線資料永遠下載不完。mailto 由 JS 補上，頁尾見 `legal-modal.js`。

新版整套下載成功後一律自動換上，由 `pwa.js` 挑沒在操作的時機整頁重新載入；規則見 [BEHAVIOR.md](../BEHAVIOR.md)「網站自動更新」。

### PDF 與額外離線資源

PDF 匯出程式在核心清單裡。範本與字型（約 19 MB）另列在 `pdfAssetNames`，只有已安裝的 App 在核心下載完後另外下載到固定快取，依雜湊判斷要不要重抓；替換同名檔不必改快取名稱。

新增或改名 PDF 範本、字型時，同步 `pdfAssetNames` 與 `pdf-export.js`。

冒險者聯盟規則頁（`/al/`）一律走網路，不存離線。

## 單檔離線版

`twd20.html` 是 Actions 產生的衍生產物，不提交、不手改。離線版除了停用 PDF 匯出，功能應與網頁版相同；不含私人內容，分享只產生正式站的永久網址。單檔下載版內嵌 favicon 並移除安裝入口。

可能影響離線版的改動包括：

- 載入順序。
- 內嵌的 script／CSS／圖片。
- 新增產物檔、路徑。
- 離線分享。

涉及上述範圍時，自行在本機依序執行：

```sh
npm run build
npm run build:offline
```

離線建置腳本內含自身驗證，測完刪除產物。延遲載入資料在離線版的內嵌關係見 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 私人內容包

`content/private/` 是私人內容包。git 只追蹤資料夾結構（`README.md`、各子資料夾的 `.gitkeep`），其他檔案一律被 `.gitignore` 擋掉。使用方法見 [content/private/README.md](../content/private/README.md)。

| 內容 | 建置契約 |
| --- | --- |
| 私人職業、子職與 `class-extensions/` | 目前只有這些職業類內容會被建置讀取，寫進只在本機使用的 `class-content.private.generated.js`。 |
| 兼職規則 | 只有公開的一份；私人包再放 `rules/multiclass.yaml` 時建置失敗。 |
| 私人法術 | 只訂了格式，建置不讀。 |
| 私人專長、背景、種族 | 不支援；資料夾存在時建置失敗。 |

私人內容不得提交或複製到公開檔案，公開建置不得依賴它。新的 worktree 的 `content/private/` 只有 README 與空資料夾，建置結果只含公開內容。

## 私人資源與額外部署檔案

`site.yml` 有一段會在部署時從另一個 repo 取得少量靜態頁面與直式角色卡（原版版面的非官方中翻）的 PDF 資源；細節看該段流程。這些檔案不進本 repo。

放進 `/al/` 的頁面會在 `</body>` 前插入 `al-return.js`。「回到角卡」只在部署產物裡，兩個 repo 的頁面檔都不含。

來源有變動時不會自動部署，變動後要到 GitHub Actions 手動執行「網站上線」。

### 本機資源

本機開發與測試需要的 PDF 資源用 `npm run assets:private` 複製，不提交。`npm test` 開始前會自動補上缺少的檔案，新的 worktree 也一樣；沒有私人 repo 時，只能使用 [TESTING.md 的私人資源例外](TESTING.md#私人-pdf-資源與唯一略過例外)。

### 移除或停用

| 目的 | 操作順序 |
| --- | --- |
| 移除頁面、保留來源 repo | 刪掉來源 repo 裡的檔案，再手動執行一次「網站上線」。 |
| 永久停用這批額外檔案 | 先刪該段流程使用的 secret，手動執行一次並確認頁面消失，最後才刪來源 repo。 |

secret 還在時不要直接刪來源 repo。取檔失敗會讓每次部署都失敗，整個網站無法更新，這些頁面也會停留在上一版。

## 短網址 Worker

Worker 獨立部署與啟用，見 [站主教學](../cloudflare/twd20-url/README.md)。分享 JSON、容量、gzip／KV、舊連結相容及附件格式由 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md) 維護。

## GA4

閘門在 `index.html`，事件入口在 `analytics.js`：

- 只在 hostname 精確為 `twd20.com`／`www.twd20.com` 時啟用。
- 網址除 `analytics=owner|user` 外帶任何 query 或 fragment 就不載入、不送事件。
- 不傳送角色、日誌或分享內容。
- 主畫面 App（PWA）照同一個閘門送；設定帶 `display_mode`（`standalone`／`browser`）。

`pwa.js` 另送以下事件，全部帶 `platform`：

| 事件 | 其他參數與條件 |
| --- | --- |
| `pwa_install_guide` | 安裝指引事件。 |
| `pwa_install_prompt` | `outcome`。 |
| `pwa_installed` | `install_source`。 |
| `pwa_first_launch` | 只送一次，記在 `twd20.pwaFirstLaunch.v1`。 |

這些參數要在 GA4 後台註冊成自訂維度才看得到。測試流量的 `analytics=owner` 強制要求見 [TESTING.md](TESTING.md#analyticsowner)。

## 授權與 Attribution

`LICENSE.txt` 的 MIT 只涵蓋有權授權的原始碼。SRD（CC BY 4.0）、字型、角色紙、圖像與第三方函式庫各依原授權。完整 Attribution 在 [README.md](../README.md)。
