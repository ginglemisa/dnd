# AI Agent 專案指示

本檔是 twD20 的工程工作入口：保留跨功能、長期適用的約束，並指向當次任務需要的技術文件。使用者當次指示優先。細節以程式、測試與連結文件確認；文件與 repository 不符時，先確認現況並回報衝突，不把既有錯誤當成規格。

**先讀本檔，再依任務查閱相關章節；不要求每次讀完所有技術文件。** 跨領域任務須涵蓋實際受影響的資料流與契約。

## 工作方式

- 只處理當次需求，優先穩定性與資料／行為相容；保留適用設計，不順帶做無關重構。架構重構只在使用者指定的範圍內進行，搬移與行為修改分開提交。
- 追蹤受影響的資料流與呼叫端即可，不需通讀全部模組。做到修改、適用驗證與本次造成的失敗都處理完；低風險、可逆的細節自行決定。
- 只有會實質影響玩家行為、規則、持久化資料或相容性，且專案證據不足時才詢問使用者；先完成不依賴該決策的部分。
- 規則以專案內資料為準。未經使用者要求，不查網路 D&D 規則，也不以模型記憶修改、擴充規則；規則來源互相矛盾且會改變計算結果時，列出差異交由使用者決定。

## 架構

- 原生 HTML／CSS／JavaScript 靜態網站，以傳統 script 載入全域模組。未經使用者同意，不新增前端框架、runtime dependency 或測試框架；現有開發依賴與用途見 [ARCHITECTURE.md](docs/ARCHITECTURE.md)。
- `index.html` 的 script 載入順序與各標籤是否 `defer` 都是契約。變更全域 API、DOM ID、data attribute、檔名或載入順序時，搜尋並同步所有 JS、CSS、驗證腳本與 `build-offline-nopdf.ps1`；不要一律改成 `defer`。
- 結構化規則寫在 `content/` 的 YAML，依 [content/README.md](content/README.md) 維護；建置產物不提交、不手改，網站經既有讀取 API 使用。職業機制以 `classRules` 為準，判斷能力用 id、定位能力用 `data-feature-id`；不從能力名稱、標題或顯示 HTML 反推規則，建置工具不以正則解析產生後的 HTML 或網站原始碼。
- UI 模組讀取主要資料與公開 API，不建立平行規則、狀態、亂數或擲骰歷史。表單控制項可作為角色選擇的 canonical state，純顯示文字不可。擲骰經 `DiceRoller`；既有的分享模式法術表與吞噬袋隱藏計時骰例外，限定用途見 [ARCHITECTURE.md](docs/ARCHITECTURE.md)，不得擴張成第二套共用機制。
- 樣式以 `css/` 為準，`index.html` 的載入順序即覆蓋順序；外觀與互動先查 [DESIGN.md](DESIGN.md)，刻意的產品行為與舊資料處理查 [BEHAVIOR.md](BEHAVIOR.md) 相關章節。新 dialog／toast 用 `app-dialog.js` 的 AppDialog，不用原生 `alert`／`confirm`／`prompt`。圖片放 `images/`、字型放 `fonts/`；`og-image.jpg` 留在根目錄，短網址 Worker 固定引用。
- 支援 iOS 15 的 Safari 15.4 以上。JS 不用正則 lookbehind、class static block 等 Safari 16 以後才認得的語法，較新的 API 先偵測再用；CSS 寫法見 DESIGN.md「新樣式寫法」。唯一既有例外：`#s2=` 分享需 `DecompressionStream`（iOS 16.4 以上），舊版顯示不支援訊息。
- 私人內容不得提交、複製進公開檔案或成為公開建置的依賴。涉及 `content/private/`、部署併入資源、PWA 或離線版，必須先讀 [DEPLOYMENT.md](docs/DEPLOYMENT.md)。
- 修改正式部署載入的 CSS／JS，只更新該資源在 `index.html` 的 `?v=`；`*.generated.js` 的版本由 `npm run build -- --stamp-version` 產生，不手改。可能影響離線版時，依「部署與離線版」執行對應建置驗證。

模組、內容產物、共用計算、兼職、物品欄與各功能的詳細入口見 [ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 資料相容（不可破壞）

**本節安全原則適用所有任務；涉及持久化時，另讀 [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md) 的相關章節。**

- 現行工作區以 `workspace-data.js` 的 IndexedDB 為資料來源；原文的單角色 LocalStorage、保護格、Web Locks、分頁匯入暫存屬舊資料相容入口。不得因文件或程式重構移除仍需要的遷移、保護、還原與回復機制。
- 讀不懂、格式不符或比目前更新的資料不得覆寫。角色較新版本不載入；找不到的作品、選擇與 ID 依既有保留規則處理，不為了畫面乾淨而清掉。
- 匯入須完成驗證與必要轉換後才套用；拒絕、損壞或失敗的匯入不得破壞原存檔。交易、修訂版本檢查、匯入預演與失敗復原都必須保留；清理範圍依既有名單，不擴大刪除其他資料。
- LocalStorage 經 `window.dndStorage`，房規經既有儲存層與 `UserContent`，物品欄經 `Inventory`；不得繞過隔離、驗證與資料 API 直接寫入。新增角色專屬設定登記 `WorkspaceCharacters.SETTINGS`；涉及舊相容路徑時同步檢查該路徑的 guard 與名單。
- 不任意改動持久化 ID、能力／動作／資源 key、法術 ID、裝備識別與引用關係；顯示名稱改動不代表 ID 可改。只有刻意新增，或已處理舊資料相容的移除／改名後，才更新 ID 基準；不得用更新基準掩蓋意外遺失。完整基準檔表與命令見 [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md)。
- 分享頁在還原前隔離本機工作區；不得讀寫觀看者的角色、房規或日誌，不 autosave，不讓本機記憶覆蓋分享資料。裝置偏好例外、唯讀白名單與另存角色的正式流程依 [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md)，不擅自增加例外。
- 角色資料會掃描全頁有 `id` 的輸入控制項。永遠不存檔的暫時輸入標 `data-state-transient="true"`，autosave、JSON、分享皆不收且讀檔不套用；要存但不分享的當下狀態列在 `SHARE_OMITTED_IDS`，不另開第三種名單。UI 鏡像不另立一份角色狀態。
- 修改持久化欄位或意義，須驗證現行工作區、受影響的舊資料相容路徑，以及 autosave、JSON 匯入匯出、分享的還原。是否加版本依遷移契約判斷，不能只因新增欄位就加版，也不能讓舊頁面誤讀並覆寫新資料。

自創房規的作品結構、功能給予、穩定識別與技術契約見 [HOMEBREW.md](docs/HOMEBREW.md)；涉及其儲存、合併、重映射或分享時同時查閱資料相容文件。

## 任務與文件索引

下表的「必讀」以**任務涉及該範圍**為前提。只讀相關小節；跨範圍則合併查閱，不以檔名或關鍵字推定實際影響。

| 當次任務涉及 | 必讀文件與範圍 |
| --- | --- |
| 共用計算、模組協作、載入順序、兼職、物品欄、功能入口 | [ARCHITECTURE.md](docs/ARCHITECTURE.md)；有持久化影響再讀資料相容 |
| 存檔、工作區、遷移、匯入匯出、分享、日誌、持久化 ID | [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md) |
| 自創專長、職業、子職、種族、背景、法術、選項庫、物品、生物 | [HOMEBREW.md](docs/HOMEBREW.md)；持久化另讀資料相容 |
| UI、樣式、互動、四種外觀 | [DESIGN.md](DESIGN.md) 相關章節；既有行為另查 BEHAVIOR |
| 產品既有行為、例外、刻意保留的限制或舊資料處理 | [BEHAVIOR.md](BEHAVIOR.md) 相關章節 |
| YAML 規則資料、schema、內容建置 | [content/README.md](content/README.md)；產物及讀取端查架構文件 |
| 工作區／備份容量與房規新增額度 | [TWD20-IMPLEMENTATION-DECISIONS.md](TWD20-IMPLEMENTATION-DECISIONS.md) 相關章節；再確認程式中的集中定義 |
| 程式驗證、測試選擇、環境、臨時瀏覽器檢查 | [TESTING.md](docs/TESTING.md) 相關章節 |
| 部署、壓縮、PWA、離線單檔、私人資源、GA4、授權 | [DEPLOYMENT.md](docs/DEPLOYMENT.md)；短網址部署另查 [站主教學](cloudflare/twd20-url/README.md) |

## 規則與功能入口

完整功能對照與公開 API 已移至 [ARCHITECTURE.md](docs/ARCHITECTURE.md)。自創內容入口見 [HOMEBREW.md](docs/HOMEBREW.md)，持久化入口見 [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md)。此標題保留作為原文件的章節入口。

## 部署與離線版

詳細流程見 [DEPLOYMENT.md](docs/DEPLOYMENT.md)。`twd20.html` 是 Actions 產物，不提交、不手改；離線版除了停用 PDF 匯出，功能應與網頁版相同，不含私人內容。載入順序、內嵌資源、新產物、路徑或離線分享可能受影響時，先 `npm run build` 再執行 `npm run build:offline`（內含自身驗證），測完刪除產物。

## 驗證

- 依本次 diff 與實際呼叫路徑選擇驗證，不按檔名或關鍵字整套執行；開始前用一句話說明要跑什麼。測試腳本、參數、環境及命令見 [TESTING.md](docs/TESTING.md)。
- Markdown 只核對連結與命令。JS 變更執行 `node --check`；版面變更檢查受影響區域的桌機與窄螢幕。畫面、樣式或版面相關文字變更須加跑 `validate-layout.js`；CSS 純重構依 TESTING 使用視覺快照。
- 規則、計算、資料或共用機制變更，執行 TESTING 對應腳本；持久化驗證須涵蓋 autosave、JSON 與分享還原。
- 新增回歸案例優先補進最接近的既有腳本；臨時腳本收尾前刪除。不得削弱或跳過測試條件來讓測試通過。唯一既有例外：拿不到私人 repo 的直式角色卡檔案時，按 TESTING 的 `npm test -- --no-private-assets`／`DND_NO_PRIVATE_ASSETS=1` 規定，只略過直接依賴該兩份檔案的檢查；檔案都在時例外不生效。
- 失敗時先縮小範圍，分清本次造成、環境問題與原有問題；本次造成的處理完，無關問題只回報，不順帶修。
- **任何方式載入本站的測試流量，都必須帶 `analytics=owner` 且放在 `#` 之前**；涵蓋本機、正式站、`file://`、新分頁、新 context 與分享網址。禁止向真實 GA4 送測試事件。
- 新 Playwright 腳本須載入既有法律聲明處理 helper。臨時瀏覽器檢查先讀 [.agents/skills/playwright-cli/SKILL.md](.agents/skills/playwright-cli/SKILL.md)，只操作必要元素、每次載入先關法律視窗、結束時關閉。自動稽核警告須實際確認，不為消除警告替換原生 `<select>` 或 textarea 的 `resize: vertical`。
- 回歸測試在本機推送前執行；GitHub Actions 的網站部署不跑回歸，不能把部署成功當作回歸通過。

## 交付

- 沿用環境提供的 branch／worktree，保留使用者既有修改。未經要求不 merge、force push、改寫歷史或刪除他人 branch。
- 收尾時檢查 diff 與 git status，清除 debug code 與臨時檔。用繁體中文、白話簡短回報修改、驗證結果與未驗證範圍；任務外的問題只列出，不順帶修。

## 文件維護

- AGENTS.md 只記跨功能、長期適用的工程約束與文件入口；功能專屬的技術契約寫入對應文件，產品行為與設計理由分別由 BEHAVIOR.md、DESIGN.md 維護。
- 同一項規範指定一個主要維護位置。根目錄可保留必要安全摘要與連結，詳細格式、數值、API 或例外不在多份文件各寫一套。
- 可直接由程式、schema 或測試取得、且不需補充原因或相容背景的資訊，不新增重複敘述。可用確定性驗證防止的錯誤，優先補既有驗證機制。
- 維護時更新既有章節，不累加歷史變更紀錄；仍須保留的舊資料規範，明示其適用的版本或相容路徑。文件矛盾要列出並查證，不在純文件搬移時擅自決定產品行為。
- 移動內容時同步更新索引與相對連結，保留或修正仍被引用的章節入口。根指示以約 8–16 KiB 為容量目標，但不得為了達標刪除必要的全域約束。
