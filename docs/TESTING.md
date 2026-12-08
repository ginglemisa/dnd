# 驗證與測試

本文件維護驗證腳本、適用範圍、執行環境與測試操作方式。全域強制規範見 [AGENTS.md](../AGENTS.md)；持久化語意見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)，發布檢查見 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 選擇驗證範圍

依本次 diff 與實際呼叫路徑選擇驗證，不按檔名或關鍵字整套執行；開始前用一句話說明要跑什麼。

| 本次變更 | 必要驗證 |
| --- | --- |
| Markdown | 核對連結與命令。 |
| JavaScript | 對修改的 JS 執行 `node --check`。 |
| 版面 | 檢查受影響區域的桌機與窄螢幕；畫面、樣式或版面相關的文字變動加跑 `validate-layout.js`。 |
| 規則、計算、資料或共用機制 | 依下表執行對應腳本。 |
| 持久化 | 涵蓋 autosave、JSON 與分享還原。 |
| 可能影響離線版 | 依 [部署與離線版](DEPLOYMENT.md#單檔離線版) 執行離線建置與其驗證。 |

新增的回歸案例優先補進最接近的既有腳本；臨時腳本在收尾前刪除。不得削弱或跳過測試條件來讓測試通過。拿不到私人角色卡資源時，僅可使用下方明定的例外。

失敗時先縮小範圍，分清是本次造成、環境問題，還是原本就有的問題；無關問題只回報，不順帶修。

回歸測試只在本機推送前執行；GitHub Actions 部署流程不跑回歸測試。部署壓縮後的 `check-site.js` 是另一道發布檢查，詳見 [DEPLOYMENT.md](DEPLOYMENT.md#部署流程與壓縮)。

## 環境與基本命令

環境為 Node.js 20 以上，命令在專案根目錄執行。Playwright 腳本會自行啟動伺服器與 Chromium；設定 `DND_BROWSER_CHANNEL=msedge` 可改用 Edge。

新環境先執行：

```sh
npm ci
npx --no-install playwright install chromium
```

執行驗證腳本前先建置內容：

```sh
npm run build
```

執行全部或指定回歸腳本：

```sh
npm test
npm test -- <腳本>
```

`<腳本>` 是要替換的腳本名稱。以下標註「不在 `npm test`」的工具須依各自用法另行執行。

新的 worktree 的 `content/private/` 只有 README 與空資料夾，建置結果只含公開內容。

## 回歸腳本索引

| 腳本 | 主要範圍與參數 |
| --- | --- |
| `validate-tabletop-spellcasting.js`（純 Node） | 法術 ID／metadata、法術位、專注、自動擲骰。 |
| `validate-action-metadata.js` | 動作定義與摘要、跑團操作與偏好、專長來源與資格、武器／AC、自創法術與自訂骰式。 |
| `validate-tabletop-druid.js` | 荒野形態、野獸攻擊、德魯伊資源；持續法術對 AC／速度的影響。 |
| `validate-spellbook.js` | 法術書、準備與來源、職業／手動記憶、舊資料遷移、法術頁版面。 |
| `validate-spell-search.js` | 法術／裝備搜尋、商店、工具、物品欄與裝備下拉（`--equipment-only`；含網站執行時的物品欄目錄與 `equipment-id-baseline.json` 相同）、魔法物品目錄與 `MagicItemCatalog`、魔法商店與魔法物品的物品欄行為。 |
| `validate-ability-roll.js` | 屬性產生、購點、擲骰（`--point-buy-only`／`--dice-only`）。 |
| `validate-onboarding.js` | 導覽、創角匯入、PDF 載入取消（`--touch-only`／`--imports-only`）。 |
| `validate-tabletop-rest.js` | 短休／長休、資源恢復、休息後選項。 |
| `validate-ui.js` | 存檔、分享、匯入、跨分頁、兼職與各類 UI；參數見下一節。不帶參數另含 GA4 隔離模擬。 |
| `validate-layout.js` | 版面檢查，只量數字、不截圖；詳細範圍見下方。 |

### validate-ui.js 分項

| 參數 | 範圍 |
| --- | --- |
| `--data-only` | 存檔／分享／匯入安全、跨分頁角色與房規衝突、不可讀房規保護及舊庫搬遷、分享模式唯讀、兼職、職業選項記憶、子職、物品欄。 |
| `--tab-lock-only` | 單跑跨分頁角色與房規衝突、不可讀房規保護及舊庫搬遷。 |
| `--share-only` | 單跑分享模式唯讀。 |
| `--multiclass-only` | 單跑兼職的六段：存檔、數值頁、熟練與 HP、職業選項、生命骰、職業視窗。 |
| `--dialogs-only` | 對話框、角色能力視窗、缺項提示。 |
| `--gestures-only` | 分頁滑動換頁與 Toast 滑除。 |
| `--appearance-only` | 主題外觀。 |
| `--pdf-only`／`--pdf-fields-only` | PDF。 |
| `--journal-only` | 日誌。 |
| `--offline-cache-only` | Service Worker：預先存檔、各種存法、網路卡住與斷線。 |

工作區房規數量及文字額度變更另可用下列命令驗證；容量決策見 [工作區容量決策](../TWD20-IMPLEMENTATION-DECISIONS.md#最終容量與新增額度)：

```sh
node validate-ui.js --library-limits-only
```

### validate-layout.js 版面檢查

極端角色（8 職業兼職、長名稱）與一般角色，檢查 375／1280 寬度的各頁、主要視窗、跑團、選單、資料庫、分享頁，涵蓋：

- 橫向捲動、超出畫面或框。
- 文字截斷、該單行的被擠成多行、white-space 空行。
- 查看版與角色版不一致。
- 四種外觀明顯看不見的文字。

`--report` 只列不判定。改畫面、樣式或版面相關的文字時加跑。白名單與已知問題寫在腳本檔頭。

## 不在 npm test 的專項工具

| 工具 | 使用情境與限制 |
| --- | --- |
| `tools/spell-reference/validate.js --srd <spells.md>`（純 Node） | 法術 SRD 譯文與 SRD 職業清單；需要本機的 SRD 5.2.1 英文 `spells.md`，見 [tools/spell-reference/README.md](../tools/spell-reference/README.md)。 |
| `tools/contrast-audit.js` | 四種外觀的文字對比與 token 表；調整主題色時使用，只回報不判定失敗。`--external` 會連到第三方網站。 |
| `tools/visual-snapshot.js check` | CSS 純重構時使用，以 `main`（或 `--base` 指定的 ref）為基準，比對四種外觀、多種寬度下角色卡各頁、跑團、分享模式與主要視窗的 computed style、位置大小與截圖。有差異就失敗並產生 HTML 報告；快照放在系統暫存資料夾。用法見檔頭，約 25 分鐘，`--quick` 約 7 分鐘。 |

怪物資料的 M3 翻譯工具在 `tools/bestiary/`，讀外部英文檔，不在 `npm test`；用法見 [tools/bestiary/README.md](../tools/bestiary/README.md)。

## 私人 PDF 資源與唯一略過例外

本機開發與測試需要的 PDF 資源用 `npm run assets:private` 複製，不提交。`npm test` 開始前會自動補上缺少的檔案，新的 worktree 也一樣。來源與部署程序見 [私人資源與額外部署檔案](DEPLOYMENT.md#私人資源與額外部署檔案)。

拿不到私人 repo 的直式角色卡檔案（例如 fork）時，使用：

```sh
npm test -- --no-private-assets
```

單跑腳本時設 `DND_NO_PRIVATE_ASSETS=1`。這個例外只略過必須讀取這兩個檔案的檢查；檔案都在時這個模式不生效。不得用來略過其他失敗。

## 測試流量與瀏覽器操作

### analytics=owner

任何方式載入本站（本機、正式站、`file://`、新分頁、新 context、分享網址），網址都必須帶 `analytics=owner`，並放在 `#` 之前。禁止向真實 GA4 送測試事件。正式流量閘門與事件契約見 [GA4](DEPLOYMENT.md#ga4)。

### 法律聲明視窗

每次載入或重新整理頁面（`goto`、`reload`、匯入後的重新載入、分享網址）都會再跳出 `#legal-modal`，蓋住整頁並擋住滑鼠點擊。

回歸腳本開頭都載入 `tools/regression-legal-notice.js`。用 Playwright 點擊、輕觸、勾選或滑過視窗以外的元素時，視窗還開著就先自動關掉並印一行提示；點視窗裡面的元素則不動，測法律聲明本身的案例照常。新增的 Playwright 腳本也要加這一行。

臨時瀏覽器檢查沒有這層保護，載入後自己先關：

```js
document.getElementById("legal-close-btn")?.click()
```

### 臨時瀏覽器檢查

需要臨時瀏覽器檢查時，先讀 [.agents/skills/playwright-cli/SKILL.md](../.agents/skills/playwright-cli/SKILL.md)，只操作必要元素，結束時關閉。

自動稽核警告須實際確認，`addEventListener` 綁定常被誤報。不要為了消除警告而替換原生 `<select>` 或 textarea 的 `resize: vertical`。
