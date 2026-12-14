# 資料相容、備份與分享

本文件保留跨儲存層與格式的維護邊界，以及容易在改動時誤判的相容性理由。保護玩家成果、失敗處理與分享的產品意圖見 [BEHAVIOR.md](../BEHAVIOR.md)；自創內容的擴充入口見 [HOMEBREW.md](HOMEBREW.md)，驗證入口見 [TESTING.md](TESTING.md)。欄位、版本號與容量數值直接查負責它們的程式。

## 從哪裡開始

| 要修改的範圍 | 主要入口 |
| --- | --- |
| 工作區儲存、角色切換與舊資料搬遷 | `workspace-data.js`、`workspace-characters.js`、`workspace-app.js` |
| 備份範圍、匯入預演與提交 | `workspace-backup.js` |
| 角色 state 與表單 | `character-fields.js` 的表單讀寫介面、`character-state.js` 的 `collectStateObject()` 與 `character-restore.js` 的 `applyStateObject()` |
| 格式驗證與版本遷移 | `character-validation.js` 的 `validateCharacterState()` 與 `character-migrations.js` 的 `CHARACTER_STATE_MIGRATIONS` |
| 房規庫驗證、寫入與相依作品 | [整庫驗證](../user-content-validate-library.js) 的 `inspectLibrary()`、[共用交易](../user-content.js) 的 `writeLibrary()`、[備份](../user-content-backup.js) 的 `getBackupDependencies()` |
| 物品實例與跨資源操作 | `inventory.js` 與 `character-autosave.js` 的 `runCraftedInventoryTransaction()` |
| 日誌與分享 | `adventure-journal.js`、`sheet-init.js` 的分享初始化、`share-state.js` 的 `collectShareState()`、`share-dialog.js`、`share-short.js` |

## 工作區與舊格式的邊界

現行工作區以 `workspace-data.js` 的 IndexedDB 為資料來源：角色記錄包含 state 與角色設定，房規由工作區共用，日誌另有角色歸屬。啟動與載入順序由 `workspace-app.js` 協調；房規須先掛載，角色才能解析所選作品。`applyStateObject()` 只還原角色，不負責把夾帶的內容庫寫入工作區。

`dndStorage` 仍承接既有同步設定 API。`WorkspaceCharacters.SETTINGS` 中的鍵會轉到目前角色的設定範圍，不能因呼叫看起來像 LocalStorage，就把它當成全裝置偏好或另開一份儲存來源。

舊 LocalStorage 角色格、保護標記、Web Locks 與匯入暫存仍有相容用途，見 `character-storage.js`、`character-autosave.js`、`character-tab-lock.js` 與 `character-import.js`。新功能沿用工作區模型。較新或無法讀取的舊資料，以及只有保護標記卻缺少內容的情況，須沿既有保護與復原流程處理，不能視為空白資料初始化。

## 寫入成功與一致性

工作區寫入以 `Twd20Data.transaction()` 的提交完成為準。角色修改經 `WorkspaceCharacters`，房規修改經 `UserContent` 的作品／內容庫寫入方法，集中由內部的 `writeLibrary()` 處理；這些入口處理重讀、修訂版本及提交後更新。匯入的預演不是鎖定資料，`WorkspaceBackup` 提交前仍須確認預演時的修訂版本。新增入口應沿用這些邊界，避免畫面顯示成功時，資料還未提交或已被另一分頁修改。

消耗資源並產生／改變物品的操作，已有 `runCraftedInventoryTransaction()` 協調角色 state、物品欄與角色設定，在操作或存檔失敗時回復。`Inventory` 的記憶體操作成功不等於外層角色存檔成功；接入新操作時先確認現有交易是否涵蓋其修改範圍。

快速創角開啟時才讀取目前角色的草稿。讀取舊儲存或草稿後可能接著搬遷、覆寫或刪除時，用 `dndStorage.getItem(key, { strict: true })` 區分讀取例外與空值。草稿無法解析或版本不支援時，保留原文到玩家明確確認重置。覆寫角色沿用 `runCharacterTransaction()`，套用期間照常更新衍生欄位，暫停分段存檔，角色、物品與設定一起保存。操作或提交失敗須還原快照，還原失敗時停止自動存檔。

日誌不在角色表單 state 裡。刪除角色與刪除所屬日誌須在同一交易中確認修訂版本；匯入或切換角色也不能把仍開著的日誌畫面寫到另一個擁有者。舊版共用日誌若無法判定歸屬，保留為待分配資料，不猜測它屬於哪張角色。

## 備份、角色 state 與分享不是同一份資料

| 資料用途 | 範圍與入口 |
| --- | --- |
| 角色 state | `collectStateObject()` 收集角色資料；不包含完整共用房規庫，也不等於包含角色設定與日誌的完整角色記錄。 |
| 單張角色備份 | `WorkspaceBackup` 帶角色記錄與必要作品的完整定義，可包含該角日誌。相依作品由 `getBackupDependencies()` 從角色、角色設定與作品間的引用取得。 |
| 房規／全部備份 | 房規備份帶完整內容庫；全部備份另帶工作區角色與日誌，包括尚未分配的日誌。 |
| 分享快照 | `collectShareState()` 與 `UserContent.getShareState()` 保留分享所需的狀態與作品；頭像、日誌依分享選項加入。它不是完整備份的資料來源。 |

舊單角色 JSON 仍是現行 `WorkspaceBackup.parse()` 接受的匯入格式。`character-json.js` 也保留 `collectJsonExportText()` 與舊匯入暫存流程；其中「單角色 JSON 夾帶整個內容庫」的語意，不能套用到現行單張角色備份。修改相容處理時，先辨認檔案格式與呼叫入口，不以檔名含「JSON」判斷合併或取代範圍。

缺少某部分資料不一定表示要求清除。現行單張角色匯入若沒有日誌，取代角色時保留原有日誌；整個工作區取代則有不同範圍。這類差異由 `workspace-backup.js` 的解析、預演與日誌寫入計畫承接，不能用通用的「缺欄位補空值」跨越格式邊界。

## 表單收集邊界

`CharacterFields` 統一處理角色表單的收集、逐欄還原、創角重設、自動存檔綁定與分享省略的勾選框。靜態與動態控制項都要加上 `data-character-field` 才參與，穩定 ID 是存檔鍵。職業切換可能讓同一控制項變成兼職鏡像，`data-state-transient="true"` 優先排除。法術位等計數欄位仍由所屬模組轉換，不能直接把每一格寫入角色資料。

這個標記只決定表單 state 的邊界，不代表該功能永遠不保存。角色設定由 `WorkspaceCharacters.SETTINGS` 及所屬模組承接，可能包含在角色備份內。需要存檔但不隨分享帶出的角色狀態，則使用 `collectShareState()` 的既有排除機制，不另維護一套互相重疊的欄位名單。

## 版本、未知資料與穩定識別

角色、內容庫、備份封套與分享各有自己的格式版本與驗證入口。是否增加版本，須考慮舊讀取端會不會誤解或覆寫新資料；不只看有沒有資料轉換。現行版本與轉換序列直接查 `CHARACTER_STATE_MIGRATIONS`、`LIBRARY_MIGRATIONS` 及 `WorkspaceBackup.parse()`。

內容庫對「可讀版本中的未知欄位／種類」與「整份較新或不合格資料」採不同處理。前者由 `inspectLibrary()` 在安全及容量邊界內保留、不啟用；後者不能先降成空庫再寫回。完整房規備份須保留這些可保存的資料，而分享相依裁切只處理程式能辨識的內容。這不表示所有未知輸入都應被接受，也不表示每種備份都帶完整內容庫。

持久化識別可能藏在來源 key、選項序號、動作偏好，甚至舊裝備的顯示名稱裡。改名、重排或重建 ID 前，先查實際引用與既有遷移；作品定義相同也不代表物品欄中是同一件實例。內建內容的 ID 基準由 `tools/build.js` 檢查；只有確認是刻意變動並處理相容影響後，才更新基準，不能用更新基準掩蓋意外遺失。房規內部來源識別見 [HOMEBREW.md](HOMEBREW.md)。

房規合併已有 `UserContent.planMerge()` 與 `WorkspaceBackup` 的引用重寫流程。撞號後的對照要作用於本次匯入的角色及相依作品，不能為了讓匯入成功而重寫原有角色的引用，也不能只改作品 ID 卻漏掉舊名稱形式的裝備引用。

## 分享隔離的技術邊界

分享網址須在工作區還原前辨認。`index.html` 的早期 `dndStorage` 隔離、工作區啟動分流與 `UserContent` 寫入鎖共同承接這個邊界；只隱藏編輯按鈕不足以隔離儲存。新增可在分享頁使用的功能時，沿既有頁面狀態路徑處理，不繞過它讀寫觀看者的角色、房規或日誌。

明確要求另存時，使用 `workspace-app.js` 的分享另存入口，交由 `WorkspaceBackup` 完成匯入與確認流程；不要將一般當頁操作接到本機儲存。

主題與書籤等裝置設定已有明確例外範圍，查早期儲存介面的允許清單；不要把例外擴成角色資料的寫入通道。分享連結格式、附件驗證及短網址服務的細節以 `share-short.js` 與 [短網址服務教學](../cloudflare/twd20-url/README.md) 為入口，部署方式見 [DEPLOYMENT.md](DEPLOYMENT.md)。
