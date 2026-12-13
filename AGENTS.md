# AI Agent 專案指示

本檔是 twD20 的工程工作入口，保留跨任務約束與必要導航。使用者當次指示優先。先讀本檔，再依任務查閱相關文件與程式；不要求每次讀完所有文件。

## 開始與判斷

- 只處理當次需求，追蹤實際受影響的資料流與呼叫端。保留適用設計，不順帶做無關重構；架構調整限於使用者指定範圍，搬移與行為修改分開提交。
- 低風險、可逆的細節自行決定。只有會實質影響玩家行為、規則、持久化資料或相容性，且專案證據不足時才詢問；先完成不依賴該決策的部分。
- 文件與程式不符時，辨識過時文件、程式缺陷、適用範圍與產品意圖，不直接把現況當成正確規格。
- D&D 規則以專案內資料為準。未經使用者要求，不查網路規則，也不以模型記憶修改或補完；來源矛盾且影響計算時，列出差異交由使用者決定。

## 全域工程約束

- 本站使用原生 HTML／CSS／JavaScript 與傳統 script。未經使用者同意，不新增前端框架、runtime dependency 或測試框架。`index.html` 的載入順序與各標籤是否 `defer` 都有意義，不一律改成 `defer`。
- 結構化規則維護在 `content/` 的 YAML；建置產物不手改、不提交。網站經既有規則與 catalog API 讀取，不從名稱、標題、顯示 HTML 反推規則；建置工具也不以正則解析產生後的 HTML 或網站原始碼。內容寫法見 [content/README.md](content/README.md)。
- 沿用所屬模組的資料與公開 API，不另建平行規則、角色狀態、亂數或擲骰歷史；擲骰經 `DiceRoller`。表單控制項可能是角色選擇的主要狀態，純顯示文字不是。模組邊界與限定用途的既有分支見 [ARCHITECTURE.md](docs/ARCHITECTURE.md)。
- 改全域 API、DOM ID、data attribute、檔名或載入順序時，搜尋受影響的 JS、CSS、驗證腳本與離線建置。樣式和互動遵循 [DESIGN.md](DESIGN.md)；新 dialog／toast 使用 `AppDialog`，不用原生 `alert`／`confirm`／`prompt`。
- 支援 iOS 15 的 Safari 15.4 以上。JS 不用正則 lookbehind、class static block 等 Safari 16 以後才支援的語法；較新的 API 先偵測再用。既有例外是 `#s2=` 分享需 `DecompressionStream`（iOS 16.4 以上），舊版顯示不支援訊息；不得把此例外擴張至一般功能。
- 私人內容不得提交、複製進公開檔案或成為公開建置的依賴。涉及私人資源、部署、PWA、快取版本或離線版，先讀 [DEPLOYMENT.md](docs/DEPLOYMENT.md)；公開離線版不含私人內容，功能對等要求與既有差異依該文件。

## 資料安全

以下適用所有任務；修改儲存、角色欄位、匯入或分享時，另讀 [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md)。產品意圖與正常消耗、到期、明確刪除的界線見 [BEHAVIOR.md](BEHAVIOR.md)。

- 讀不懂、格式不符或比目前更新的資料，不可當作空白覆寫；較新版角色資料不載入。缺少作品或選項時，依既有相容契約保留其引用，不為了清理畫面而刪除。不得因重構移除仍需要的遷移、保護與復原路徑。
- 工作區資料經 `workspace-data.js` 的 `Twd20Data` 與 `WorkspaceCharacters`，LocalStorage 經 `window.dndStorage`，自創作品經 `UserContent`，物品欄經 `Inventory`。不得繞過其隔離、驗證與儲存介面；新增角色專屬設定須登記 `WorkspaceCharacters.SETTINGS`。
- 匯入先驗證並完成必要轉換，再套用；拒絕或失敗不得破壞原存檔。改寫入流程須維持既有交易、修訂版本檢查、匯入預演與失敗復原的保護，不擴大清理範圍。
- 持久化 ID、能力／動作／資源 key 與引用關係不隨顯示名稱改動。改名或移除須處理舊資料相容；不得用更新 ID 基準掩蓋意外遺失。資料版本是否調整依遷移契約判斷，不機械地隨新增欄位加版。
- 分享頁須在還原前隔離本機工作區，不讀寫觀看者的角色、房規或日誌，不 autosave，也不讓本機記憶覆蓋分享資料。當頁操作、裝置偏好與明確另存的界線依資料相容文件，不擅自增加例外。
- 角色表單欄位須有穩定 `id` 並標記 `data-character-field`，經 `CharacterFields` 讀寫。暫時輸入與 UI 鏡像標 `data-state-transient="true"`，收集與還原都須排除。需要存檔但不分享的欄位沿用既有分享篩選機制。

## 按任務閱讀

只讀相關小節；跨範圍時依實際資料流合併查閱。

| 任務涉及 | 文件入口 |
| --- | --- |
| 產品意圖、取捨、需要玩家或 DM 判斷的邊界 | [BEHAVIOR.md](BEHAVIOR.md) |
| 模組協作、載入順序、規則計算與資料來源 | [ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| 工作區、存檔、遷移、匯入匯出、分享、日誌、持久化識別 | [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md) |
| 自創作品、功能給予、角色選擇與作品引用 | [HOMEBREW.md](docs/HOMEBREW.md)；有持久化影響時同讀資料相容 |
| UI、樣式、互動、四種外觀 | [DESIGN.md](DESIGN.md) |
| YAML、schema、規則內容建置 | [content/README.md](content/README.md) |
| 驗證選擇、測試環境、瀏覽器檢查 | [TESTING.md](docs/TESTING.md) |
| 部署、壓縮、PWA、離線單檔、私人資源、GA4、授權 | [DEPLOYMENT.md](docs/DEPLOYMENT.md)；短網址部署另讀 [站主教學](cloudflare/twd20-url/README.md) |

## 驗證與交付

- 依 diff 與實際呼叫路徑選擇 [TESTING.md](docs/TESTING.md) 的適用檢查，開始前簡述驗證範圍。純文件修改核對內容、連結與命令；不因檔名或關鍵字機械地跑整套測試。
- 回歸案例優先補進最接近的既有腳本；不為每段文件增刪另建測試。不削弱或跳過條件來讓測試通過；私人資產不可取得時，只使用 TESTING 明定的有限例外。
- 失敗時分清本次造成、環境問題與原有問題。本次造成的失敗處理完；無關問題回報，不順帶修。需要的回歸在本機推送前執行，部署成功不能代替回歸結果。
- **任何方式載入本站的測試流量都須帶 `analytics=owner`，且放在 `#` 之前。** 本機、正式站、`file://`、新分頁、新 context 與分享網址皆適用；禁止向真實 GA4 送測試事件。臨時瀏覽器操作與法律視窗處理依 TESTING。
- 沿用環境提供的 branch／worktree，保留使用者既有修改。未經要求不 merge、force push、改寫歷史或刪除他人 branch。
- 交付前檢查 diff 與 git status，清除 debug code 與臨時檔。以台灣繁體中文回報改動、驗證結果、未驗證範圍與任務外問題。

## 維護文件

先問資訊是否仍需要自然語言，再決定放在哪裡。保留意圖、理由、適用範圍與能節省探索的入口；程式、schema 或測試已清楚承接的細節，不另寫一份清單。同一約束只有一個主要維護位置，AGENTS 可保留必要安全摘要。

更新既有內容，不累加 PR 過程或歷史決策摘要；仍有效的舊資料契約須說明適用範圍。改章節或搬移時同步修正引用。需要工程保護才能可靠取代的文字，先查證既有機制，再提出工程改善，不藉文件整理改變產品行為。
