# 架構與程式入口

本檔說明跨模組邊界與不容易從檔名判斷的入口。欄位形狀、函式參數、完整來源清單與各功能流程，直接查所屬程式、schema 和驗證；這裡不另維護一份 API 手冊。全域工作約束見 [AGENTS.md](../AGENTS.md)，產品取捨見 [BEHAVIOR.md](../BEHAVIOR.md)。

## 執行環境與載入契約

網站由 `index.html` 載入原生 CSS 與傳統 JavaScript；模組透過全域 API 協作，沒有統一的模組載入器。`character-fields.js` 以 JSDoc 宣告輸入與輸出，TypeScript 只做開發時的型別檢查，網頁與離線版直接執行同一份 JavaScript。實際依賴和建置命令以 `package.json` 為準。

`index.html` 的 script 順序與 `defer` 設定共同決定初始化時機。部分程式會在載入當下操作已解析的 DOM；例如 `sheet-spells.js`、`rule-tips.js` 同步執行，不能提前依賴後面的 script 或尚未執行的 `defer` 模組。移動程式時先分清「載入即執行」與「事件發生後才呼叫」，不要只因檔案拆出就改變時機。離線建置也依賴這套順序。

CSS 的覆蓋順序由 `index.html` 決定，外觀結構與共用互動見 [DESIGN.md](../DESIGN.md)。圖片放 `images/`、字型放 `fonts/`；根目錄的 `og-image.jpg` 另有短網址 Worker 引用。調整載入、路徑或資源版本時，同時檢查 [DEPLOYMENT.md](DEPLOYMENT.md) 的網頁與離線流程。

首頁最早的儲存隔離與流量判斷留在頁首。一般工作區先隱藏空白角色卡，角色還原後由 `WorkspaceUI.hideHome()` 顯示。`isWorkspaceHomeRequest` 只用於判斷可省略的表單初始化。選角頁仍須啟動工作區、處理舊資料、房規、匯入與日誌。開啟角色會重新導頁，分享、導覽與帶有片段識別碼的網址保留完整初始化。

角色卡表單之後的同步腳本共用全域作用域，`DOMContentLoaded` 的基本欄位初始化在 `sheet-features.js`，同一事件冒泡到 `window` 後的工作區／分享分流、資料還原和自動存檔綁定在 `sheet-init.js`。跨欄位更新須維持 `withCharacterUpdateBatch()` 與 `flushCharacterUpdates()` 的邊界。還原時先依序套用職業與等級，再一起重建相關選項，讓後續欄位有對應的控制項可寫入。

自創作品的 `user-content-*.js` 以傳統 `defer` 腳本宣告工廠，最後由 `user-content.js` 組裝一次。新增模組時將標籤放在組裝入口之前。[建置與測試共用的 VM](../tools/user-content-scripts.js) 依首頁清單載入這批腳本，組裝時必須能在沒有 DOM 與產生檔的環境中完成。

## 規則資料與顯示資料分開

規則來源在 `content/`，由 `tools/build.js` 驗證、產生網站所需資料。編輯來源與 schema，不手改產物。各種內容的寫法、建置入口和既有範例見 [content/README.md](../content/README.md)；不必從產生後的 HTML 或網站原始碼解析回規則。

`CoreRules` 提供共用屬性、技能、購點、貨幣和創角建議。職業機制仍經 `getClassRules()` 取得。`ReferenceData` 提供查閱資料和演出文字，狀態連動與說明由 `condition.js` 對外提供。這兩份資料在角色卡同步腳本之前載入，建置時直接讀取同一批 YAML。

職業機制由 `classRules` 與 `character-rules.js` 的讀取函式承接；能力用穩定 ID 識別，畫面定位使用 `data-feature-id`。`classFeaturesHTML`、規則說明與 SRD 對照文字是展示用途，不能以名稱、標題或渲染結果決定能力是否生效。

其他規則內容沿用各自的 catalog：法術查 `SpellCatalog`，魔法物品查 `MagicItemCatalog`，怪物查 `BestiaryCatalog`。這些入口處理內容來源與載入方式；消費端不自行拼接產生檔或建立另一份清單。法術的「可供角色使用」與「僅供查閱」是不同集合，不把查閱用內容直接納入準備、選擇或施法規則。

自創作品的定義、作者明確設定的規則與角色選擇，依 [HOMEBREW.md](HOMEBREW.md) 分工；敘述文字不自行轉成機制。

主職、背景、種族與血統選項由 `sheet-features.js` 的 `populateCharacterCatalogs` 在 `DOMContentLoaded` 時填入，須早於還原角色。HTML 保留欄位 ID 和存檔標記。新增項目、排序與創角短評請查 [內容維護流程](../content/README.md)。

## 角色狀態與有效規則視圖

角色卡目前仍有以表單控制項保存選擇的路徑，另有結構化狀態與各模組自己的資料。新增功能應先找既有來源，不能假設所有 DOM 都只是顯示，也不能把顯示文字當資料。UI 鏡像讀取同一來源，不另存一份需要同步的角色狀態。

規則計算使用 `character-rules.js` 的共用函式；它們直接掛在 `window`，沒有 `CharacterRules` 物件。職業讀取必須分清以下三種問題：

| 要回答的問題 | 入口與邊界 |
| --- | --- |
| 角色有哪些職業、子職與各自等級？ | `getCharacterClassEntries()`；涵蓋起始職業與兼職，不能只讀 `#class`、`#level`、`#subclass` |
| 規則看的是角色總等級，還是某職業等級？ | 分別使用 `getCharacterTotalLevel()` 與 `getCharacterClassLevel()`，或 entries 中該職業的等級 |
| 規則是否只授予起始職業？ | `getCharacterStartingClassEntry()`；不能把清單中第一個可計算的職業重新當成起始職業 |

這些函式提供的是**目前可套用的規則視圖**。例如缺少自創起始職業時保留 `missing` 位置，避免其他職業取得起始職業待遇；缺少作品、尚未選定或不適用的項目，也可能不參與計算。這不等於可以把原始角色資料刪掉或用篩選後的結果覆寫存檔。UI 編輯與序列化仍需讀取各自的原始選擇；保存、遷移與缺失引用的契約見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

修改規則時沿用同一計算結果供角色卡、跑團與計算說明使用，避免畫面各算一份。個別函式對空白欄位、無職業與缺失內容的處理，查函式與其既有呼叫端，不在這裡複寫邊界值表。

## 效果來源的兩個入口

`character-rules.js` 目前有兩條需要辨識的來源：

- `getActiveMagicEffects()`：魔法物品的數值效果、裝備條件與來源。
- `getActiveEffectSources()`：職業、子職、專長、種族、選項與自創物品等的結構化 `grants`，再由對應的摘要或計算函式合併。

這兩者的範圍不同，不能拿其中一個當全部加成。新增或修改計算時，先找該數值既有的共用計算與合併點，確認兩條來源是否適用；不要在 UI 重算，也不要另建第三套效果引擎。來源形狀與生效條件直接查函式，擴充給予種類的邊界見 [HOMEBREW.md](HOMEBREW.md)。

## 依責任找程式

下表提供容易跨檔或誤找的入口；其餘功能可從呼叫端與同類既有實作追蹤。

| 責任 | 主要入口與分工 |
| --- | --- |
| 角色卡表單與計算 | `sheet-character.js` 處理基本欄位與種族，`sheet-abilities.js` 處理配點，`sheet-proficiencies.js` 在還原前建立技能欄位，並處理語言、工具與專精，`sheet-checks.js` 處理檢定與算式說明。 |
| 裝備與攻擊列 | `sheet-equipment.js` 處理選擇，`sheet-weapon-rules.js` 處理武器特性，`sheet-loadout.js` 顯示摘要，`sheet-attacks.js` 計算與填寫攻擊列，`sheet-money.js` 處理交易。 |
| 角色資料收集與還原 | `character-state.js` 彙整表單與各模組狀態，`character-restore.js` 依相依順序套用。儲存與分享分工見資料相容文件。 |
| 工作區持久化、角色切換與備份 | `workspace-data.js` 管理 IndexedDB；`workspace-characters.js` 管理角色與其設定；`workspace-backup.js` 管理備份／匯入邊界。UI 不直接繞過這些入口寫資料。 |
| 職業選項與兼職介面 | `class-features-ui.js`、`class-option-memory.js`、`multiclass-ui.js`；介面與選項記憶不取代 `character-rules.js` 的職業規則視圖。 |
| 物品欄與裝備 | `inventory.js` 的 `Inventory` 擁有物品欄資料，`inventory-ui.js` 負責操作介面；內建及自創物品定義由既有 catalog／UserContent 解析。 |
| 法術選擇與畫面 | `spell-management.js` 的 `SpellManagement` 管理角色選擇，`spellbook.js` 管理法術書，`sheet-spells.js` 處理角色卡法術頁；法術定義由 `SpellCatalog` 提供。 |
| 跑團操作、資源與結算 | [跑團模組](#跑團模組) 由 `tabletop-mode.js` 組裝。共用數值回到 `character-rules.js`，擲骰回到 `DiceRoller`。 |
| 自創作品與角色套用 | `user-content.js` 的 `UserContent` 是共同入口，編輯器負責輸入；定義、角色選擇與規則輸出的邊界見 [HOMEBREW.md](HOMEBREW.md)。 |
| 怪物資料與互動展示 | `bestiary.js` 的 `BestiaryCatalog` 負責資料與資料卡；`bestiary-viewer.js` 的 `BestiaryViewer` 負責查詢、挑選與嵌入展示，避免各功能另外組一套資料卡。 |

物品名稱尤其不能直接當成新的規則判斷方式。既有裝備格式仍有以名稱承接識別的路徑，改顯示名稱可能牽動存檔、合併或裝備引用；同名也不保證是同一件物品。先沿用 `Inventory` 與 catalog 的識別／解析，再依資料相容契約處理改名，不以字串猜測武器種類或能力。

分享模式還有一個限定入口：`share-readonly.js` 的 `SPELL_CHANGE` 表只服務分享頁的法術更換權限，刻意沒有擴充為一般職業規則。不把它拿來供其他計算使用，也不因整理來源就擅自改變該權限；分享隔離與當頁操作見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

## 跑團模組

[tabletop-mode.js](../tabletop-mode.js) 持有戰鬥狀態與復原快照，負責角色還原、生命值、形態、模式切換及事件協調。外部沿用 `TabletopMode` 與 `TabletopMode.logic`。檔尾組裝各模組時明列需要的讀取、操作及通知函式。`applyState` 會替換整份物件，子模組每次從 `session.combatState` 讀取，避免把舊角色的狀態留在閉包裡。

| 要修改的功能 | 入口 |
| --- | --- |
| 施法方式與扣用 | `tabletop-spells.js` 處理施法視窗與擲骰。`tabletop-casting.js` 組合候選方法，提交時再次核對原資源 ID。 |
| 資源與休息 | `tabletop-resources.js` 處理面板。`tabletop-resource-pools.js` 處理法術位、點數與次數。`tabletop-mode.js` 的 `getRestContext` 彙整多個來源供施法與休息共用。`tabletop-rest.js` 驗證選擇、消耗生命骰並提交休息交易。 |
| 狀態與效果 | `tabletop-effects.js` 管理持續法術、專注及狀態生命週期。`tabletop-states.js` 與 `tabletop-condition-dialog.js` 分別處理狀態操作及狀態／危害視窗。 |
| 畫面與角色圖片 | `tabletop-display.js` 快取節點並繪製摘要、技能、生命值與狀態。`tabletop-avatar.js` 保留獨立的 `TabletopAvatar` 及分享頁隔離。 |

內部工廠以傳統 `defer` script 在跑團入口之前載入。調整順序時同步核對 `index.html`、[離線建置](../build-offline-nopdf.ps1) 的 `stateScripts` 和[施法驗證](../validate-tabletop-spellcasting.js) 的 `tabletopScripts`。
