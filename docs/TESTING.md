# 驗證與測試

本文件說明如何選擇與執行既有驗證。全域工作規範見 [AGENTS.md](../AGENTS.md)，發布檢查見 [DEPLOYMENT.md](DEPLOYMENT.md)。功能回歸腳本清單以 [tools/run-validations.js](../tools/run-validations.js) 為準；每支腳本的案例與參數直接查其程式，不在文件維護另一份完整清單。

## 選擇驗證範圍

依本次 diff、實際呼叫端及可能受影響的資料流選測；先用一句話說明要驗證什麼。腳本名稱是探索入口，仍須確認其中的案例是否涵蓋這次風險，不能只因名稱相近就視為已驗證。

| 變更範圍 | 選測方向 |
| --- | --- |
| Markdown | 核對連結、引用入口與命令。 |
| JavaScript | 對修改的檔案執行 `node --check`，再依行為影響選回歸。 |
| 規則、計算或共用機制 | 從 runner 找相關領域腳本，追到實際斷言及呼叫端；共用修改須涵蓋受影響的使用路徑。 |
| 持久化、匯入、分享 | 以工作區與受影響的資料驗證為入口，涵蓋 autosave、JSON、分享還原及仍需支援的舊資料路徑；保存範圍查 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。 |
| 畫面、樣式或版面相關文字 | 檢查受影響區域的桌機與窄螢幕，執行 `validate-layout.js`。CSS 純重構另用下方的外觀快照。 |
| 載入、產物或離線功能 | 先跑 `node --test tools/minify-site.test.js` 檢查合併順序、邊界與快取版本。依 [單檔離線版](DEPLOYMENT.md#單檔離線版) 建置與驗證；發布副本的壓縮與開頁檢查依部署文件。 |

新增回歸案例優先補進最接近的既有腳本；不要為了讓測試通過而削弱條件。失敗時分清本次造成、環境差異與原有問題，修正本次造成的失敗；無關問題回報即可。

## 環境與基本命令

命令在專案根目錄執行，Node 版本可沿用 [site.yml](../.github/workflows/site.yml) 的設定。新環境先安裝依賴與本次測試需要的瀏覽器，例如：

```sh
npm ci
npx --no-install playwright install chromium
```

`npm test` 依序執行內容建置、角色表單型別檢查（`npm run check:types`）、下方的設計工程檢查與功能回歸 runner；不必事先重複 `npm run build`。可跑全部，或指定一支以上的回歸腳本；指定腳本時仍會先執行型別與設計工程檢查：

```sh
npm test
npm test -- validate-spellbook.js validate-workspace.js
```

runner 只接受其清單內的腳本名稱及私人資源略過選項，不會把任意參數轉交子腳本。要用個別腳本的選項，先建置，再直接執行。例如工作區的 WebKit 驗證：

```sh
npm run build
npx --no-install playwright install webkit
node validate-workspace.js --webkit
```

其他分項參數依該腳本的 `process.argv` 分支確認。不要假設每支腳本都有 `--help`，也不要把子腳本選項接在 `npm test --` 後。

## 重構前後的效能比較

在同一台電腦、相同電源模式與瀏覽器版本下執行，先關閉其他高負載工作。量測獨立於 `npm test`，會自行建置內容。一般比較用 `npm run perf`，對照[已記錄的基準](performance-baseline.json)，完整結果寫入忽略版控的 `.performance/latest.json`，不改寫基準。

| 命令 | 用途 |
| --- | --- |
| `npm run perf -- --smoke` | 用一輪操作和兩次記憶體循環檢查環境，單獨寫入 `.performance/smoke.json`。 |
| `npm run perf -- --record` | 完整量測，先不比較。 |
| `npm run perf -- --baseline ../before.json` | 完整量測，改用指定的基準。 |
| `npm run perf -- --input .performance/latest.json` | 直接比較既有報告，可搭配 `--baseline`，不啟動瀏覽器。 |
| `npm run perf -- --strict` | 有中位數退步時以非零狀態結束，也可搭配 `--input` 或 `--baseline`。 |
| `node --test tools/performance/report.test.js` | 檢查統計與比較邏輯。 |

若機器或環境不同，先在重構前的版本用 `--record` 量一次，將 `.performance/latest.json` 複製到工作樹外的 `../before.json`，再於重構後用 `--baseline ../before.json` 比較。每次完整量測都會取代 latest。報告記錄版本、工作樹是否有修改、環境和原始樣本。環境不同會警告，量測程式雜湊或場景設定不同則拒絕比較。更動情境時，應在前後兩版用同一份量測工具重測。更新專案基準前先檢視差異，確認來源版本、環境和樣本，再將完整報告複製至 `docs/performance-baseline.json`。

### 量測範圍與判讀

[量測程式](../tools/performance/run.js) 使用本機公開內容、無頭 Chromium、390 × 844 視窗與減少動態效果，停用 Service Worker。暖機一輪後，依序跑 20 輪，每輪開新的瀏覽器環境，輪內共用快取。以 Node 單調時鐘從觸發操作量到狀態核對完成、再經兩次動畫影格回呼。數值包含自動化通訊和等待繪製的時間，短操作會受影格間隔影響。這些結果用於同條件重測，無法代表實機觸控、正式站網路延遲或瀏覽器程序冷啟動。

- [角色流程](../tools/performance/workspace.js) 從空白工作區載入至選角可用，開啟 3 級牧師，經選角頁切換到 3 級戰士，轉為法師再升到 5 級。切換含兩次導頁，測試角色建立與工具選單預載不計時。
- [跑團操作](../tools/performance/actions.js) 從法術查詢開啟查閱清單，進入跑團模式，生命值由 20 扣至 15 再補回 20，切到已有 100 筆獨立物品的資源頁。物品建立和還原時間不計入。
- 最後三輪各先暖機一次，再反覆切換角色卡、跑團模式、扣血、治療、行動與資源頁。每輪在第 0、10、30、60 次循環完成存檔並要求垃圾回收後，記錄頁面 JavaScript 堆積用量。增量取同一輪終點減起點，再統計三輪中位數。這可觀察保留量的趨勢，無法涵蓋整個瀏覽器的記憶體或單獨證明有無洩漏。

以中位數判讀，變化需同時超過基準絕對值的 15% 與 20 ms（記憶體為 2 MiB）才標示退步或改善。這是初步篩選門檻。p95 用排序後第 ⌈0.95 × 樣本數⌉ 筆，20 筆取第 19 筆，三筆記憶體取最大值。若出現退步或 p95 明顯變差，先在同樣條件重測，再查個別樣本與 `memoryTraces`。

## 設計工程檢查

`npm run check:design` 是本機與發布流程共用的輕量檢查，不需要私人 PDF 資源。單獨執行時先建置內容：

```sh
npm run build
npm run check:design
```

它執行 CSS 與對比工具的自測、[CSS 靜態檢查](../tools/validate-css.js)，以及 [contrast-audit.js](../tools/contrast-audit.js) 的 `--check`。任一失敗即以非零退出碼結束；實際命令以 [package.json](../package.json) 為準。

CSS 檢查承接可確定判斷的相容性語法、前綴與本機載入路徑。對比檢查在四種外觀核對有實際使用依據的必要配色，以 WCAG 4.5:1 判定；APCA Lc 持續量測，依 [設計目標](../DESIGN.md#主題與-tokens) 判讀，不作這項檢查的退出碼門檻。通過代表已列入檢查的項目符合要求，不能取代版面驗證、完整閱讀區稽核或舊版 Safari 的實際操作。

## 版面與專項工具

`validate-layout.js` 量測畫面與文字是否溢出、被裁切或明顯不可讀，不以截圖判定。支援範圍、刻意的設計與已知問題見檔頭；`node validate-layout.js --report` 只列出問題、不判定失敗，不能當成驗證通過。

以下專項檢查依任務另行執行：

- CSS 純重構：`node tools/visual-snapshot.js check` 比對目前工作目錄與 `main`；可用 `--base` 指定基準。報告與快照放暫存目錄，畫面、寬度及其他選項見檔頭。
- 完整主題對比：`node tools/contrast-audit.js` 回報 token 表與實際閱讀區塊，不以整張報表判定失敗；必要配色的 `--check` 已由上方入口執行。候選色與截圖選項見檔頭；`--external` 會連到第三方網站，不屬於本站檢查。
- 法術與怪物的外部原文校核：見 [法術工具](../tools/spell-reference/README.md) 與 [怪物工具](../tools/bestiary/README.md)，需要相應的外部英文檔。

## 私人 PDF 資源與唯一略過例外

直式角色卡的範本與字型不在公開 repo。`npm run assets:private` 從私人 repo 複製最新版；`npm test` 只會自動補缺少的檔案，不覆寫已有檔案。來源由 `PRIVATE_PAGES_DIR` 指定，未設定時依 [copy-private-assets.js](../tools/copy-private-assets.js) 尋找主要 checkout 旁的私人 repo，worktree 也適用。複製來的資源不提交。

確實拿不到私人 repo 的檔案時，可直接使用專案既有例外：

```sh
npm test -- --no-private-assets
```

單跑腳本時設 `DND_NO_PRIVATE_ASSETS=1`。這只略過依賴缺少私人 PDF 資源的相關檢查；檔案都在時不生效，其他測試照常執行，不用來繞過其他失敗。回報驗證結果時保留實際略過的範圍。

## 測試流量與瀏覽器操作

### analytics=owner

任何方式載入本站，包括本機、正式站、`file://`、新分頁、新 context 與分享網址，都必須帶 `analytics=owner`，並放在 `#` 之前。禁止向真實 GA4 送測試事件。例如分享頁測試網址的順序是 `/?analytics=owner#s=…`。

### 快速創角

用 [regression-quick-build.js](../tools/regression-quick-build.js) 的 `seedQuickBuild` 在測試角色中準備草稿，再開啟精靈，讓正式還原流程計算可用選項。要檢查匯入後的角色可用 `importQuickBuild`，它會確認覆寫並關閉完成視窗。測取消、警告或匯入失敗時，只準備草稿，保留視窗給案例自行操作。內容完整性查建置驗證與 `validate-onboarding.js`，不攔截或改寫網站程式來取得私有函式。

用 `node validate-onboarding.js --imports-only` 重跑覆寫匯入，核對交易完成前不得顯示成功，失敗後原角色及物品仍在。完整 `node validate-onboarding.js` 另涵蓋草稿與內容選項。舊儲存介面讀取錯誤須與查無資料分開驗證，尤其要確認搬遷中止後仍可重試。

### 跑團施法

[施法驗證](../validate-tabletop-spellcasting.js) 在獨立 VM 依序執行傳統 script，從公開入口檢查施法選擇、來源及法術資料。需要表單還原、對話框或擲骰歷史的案例放在 [regression-casting-browser.js](../tools/regression-casting-browser.js)，由同一支驗證啟動 Chromium。新增案例應驗證玩家選擇與提交後的結果，並確認資源變動時不會改扣另一格。

### 自創作品

作品格式與拒絕匯入的案例放在 [regression-user-validation.js](../tools/regression-user-validation.js)，由 `node validate-custom-class-library.js` 在已有作品的 VM 中呼叫。用 `UserContent` 檢查傳回值、已掛載作品與儲存內容。版本遷移可用 `node validate-ui.js --library-limits-only` 重跑，只有模擬尚未發布的轉換步驟才直接使用 `UserLibraryFormat`。

涉及角色選擇、效果或跨角色保存時，沿用 [regression-user-application.js](../tools/regression-user-application.js) 的實際工作區流程，以 `node validate-user-classes.js` 執行。作品暫缺時分別核對生效結果與存檔引用，補回作品後再確認效果。兩類測試共用 [工作區作品樣本](../tools/workspace-library-fixture.js)。

### 法律聲明視窗

新增的 Chromium Playwright 回歸腳本在載入 Playwright 後，沿用 [regression-legal-notice.js](../tools/regression-legal-notice.js)，處理法律視窗擋住外部操作的情況；不要干擾測試法律視窗本身的案例。helper 只掛接 `chromium.launch`，其他引擎須確認該測試路徑是否會顯示視窗，以及腳本自身的關閉流程。臨時瀏覽器檢查若出現視窗，先關閉再操作頁面。

### 臨時瀏覽器檢查

先讀 [.agents/skills/playwright-cli/SKILL.md](../.agents/skills/playwright-cli/SKILL.md)，只操作必要元素，結束時關閉。自動稽核警告須實際確認，不為了消除警告而替換原生 `<select>` 或 textarea 的 `resize: vertical`；臨時腳本收尾前刪除。

## 本機回歸與發布檢查

回歸在本機推送前執行。GitHub Actions 與本機共用 `check:design`，另有內容建置、格式與 ID 基準、離線產物及壓縮後開頁等檢查，但不跑 runner 的整套回歸；兩者的通過結果分開回報，不以部署成功代替回歸通過。
