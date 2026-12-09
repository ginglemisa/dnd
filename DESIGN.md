# twD20 外觀與互動

本文件保留外觀意圖、修改邊界與查找入口。尺寸、斷點、色碼、欄位排列與完整操作流程直接查實作，不在此另存清單。產品取捨見 [BEHAVIOR.md](BEHAVIOR.md)，全域工程約束見 [AGENTS.md](AGENTS.md)；新增內容先判斷是否仍需要自然語言，更新所屬段落，不累加修改紀錄。

## 設計原則

- 外觀整理不改角色資料、規則計算或保存格式；角色卡、跑團與快速創角沿用既有規則與狀態來源，不因主題另做一套 HTML 或創角邏輯。
- 保留原生表單控制項、`<select>` 箭頭、textarea 垂直 resize、鍵盤與焦點操作，以及減少動態效果偏好；不新增字體下載。
- 一般內容擠壓時優先換行、改列或減欄，避免犧牲可讀性。既有屬性格、快選列與多速度顯示有局部縮字或短名策略，修改時查所屬元件，不把它們推廣為全站解法。
- 警告、危險與成功色保留語意；中性資訊不套警告外觀。規則原文不為排版改寫，頁籤、收合與補充段落交由顯示層處理。
- 新增搜尋、草稿或鏡像欄位時，依[表單收集邊界](docs/DATA-COMPATIBILITY.md#表單收集邊界)判斷資料歸屬。排除表單 state 不等於整個功能永不保存，角色設定、裝置偏好與分享各有範圍；控制項搬進視窗也不改變其資料用途。

## 主題與 tokens

經典／暖紙與亮色／暗色是獨立設定，預設暖紙亮色；切換其一不重設另一個。設定還原與切換入口在 [index.html](index.html)，配色、陰影、圓角與字級定義在 [css/tokens.css](css/tokens.css)。

| 外觀 | 要維持的意象 |
| --- | --- |
| 經典亮色 | 藍色系、圓角與柔陰影 |
| 經典暗色 | 深藍底、石板灰層次、黃銅重點；一般邊框不全面描金，Logo 與骰子圖像不重新著色 |
| 暖紙亮色 | 紙本角色表與冒險海報、深棕硬邊、磚紅主要操作 |
| 暖紙暗色 | 深褐紙面、低亮度實色；本文刻意比經典暗色柔和 |

暖紙的硬陰影集中於導覽、主要按鈕與對話框，密集數值、技能與表單保持平整；兩種明暗都不用背景圖片。自動專長、鎖定的語言／工具與快速創角完成摘要使用暖灰米色，避免淡紅底被誤認為警告。

### 配色語意與可讀性

- 容器與文字層次沿用 `--surface*`、`--text*`；文字強調用 `--accent*`，實色操作用 `--action-fill`／`--action-hover`／`--on-accent`。警告、成功、危險用對應語意 tokens。
- 一般角色卡以 `--auto-value` 區別自動計算與玩家填寫的數字，依所屬自動計算開關判斷；跑團數值另依狀態語意呈現。計算說明入口見 `rule-tips.js` 的 `data-calculation` 處理。
- 經典專用色讀 `--classic-*`；快速創角、資源與規則浮層的局部 tokens 映射回共用主題，不另立平行配色。完整名稱與映射直接查 `tokens.css`。
- 主要閱讀區本文目標約 APCA Lc 80 以上、需要閱讀的次要文字 Lc 60 以上，且不低於 WCAG 2 的 4.5:1；暗色需一併看 APCA，不能只依 WCAG 比值判斷。文字不清楚時調文字 token，不動背景；若該 token 也用於按鈕底色，連同按鈕文字與懸停狀態一起核對。實色按鈕懸停仍維持實色。
- 停用下拉仍須清楚可讀：灰底、不降低透明度，四種外觀的文字對比維持 4.5:1 以上。

[設計工程檢查](docs/TESTING.md#設計工程檢查)只對已列入的必要配色作自動判定；APCA 仍是量測與設計目標，不是目前自動檢查的退出碼門檻。通過不代表全站所有閱讀區與互動狀態皆已驗證。

### Logo 與圖片

Logo 與下載海報依主題及明暗選圖，骰子依主題選圖。Logo 保留既有比例與裁切，避免切換時跳高；裁切值見 `css/dialogs.css`。下載海報共用連結熱區，換圖須維持 QR 與文字位置對應。素材路徑見 [ARCHITECTURE.md](docs/ARCHITECTURE.md#執行環境與載入契約)；骰子動畫沿用 `DiceRoller`。

## 樣式檔

載入清單與覆蓋順序以 [index.html](index.html) 為準，不任意調換；下表只提供 `css/` 內的修改入口。元件可能跨檔，例如 AppDialog 的主樣式在 `tabletop.css`，變體與覆寫另見 `dialogs.css` 等檔案，改動前仍須搜尋相關選擇器。

| 檔案 | 查找內容 |
| --- | --- |
| `tokens.css` | 四種外觀與共用 tokens |
| `base.css` | 基本元素、導覽、工具選單、表單、冒險日誌 |
| `sheet-basic.css` | 數值頁、技能頁、角色概要與兼職列 |
| `sheet-equipment.css` | 角色能力視窗、動作、裝備、物品欄、商店與怪物查詢 |
| `sheet-spells.css` | 法術頁、專長與法術管理 |
| `tabletop.css` | 跑團基本樣式、AppDialog、房規編輯器、版本頁籤與資料卡 |
| `tabletop-hud.css`、`tabletop-resources.css` | 跑團戰鬥介面、提示、狀態與資源 |
| `tabletop-resolution-editor.css` | 房規結算步驟編輯器 |
| `dialogs.css` | 既有視窗與浮層、Logo、計算說明及部分全站斷點 |
| `quick-build.css` | 快速創角及相關法術視窗 |
| `workspace.css` | 選角首頁與角色管理 |
| `utility.css`、`dice.css`、`pdf-export.css` | 頁首頁尾與浮動操作、擲骰、PDF 輸出視窗 |
| `late-overrides.css` | 既有覆寫；新規則不繼續堆在這裡 |

資源版本更新見 [DEPLOYMENT.md](docs/DEPLOYMENT.md#資源版本與-pwa)。純 CSS 重構用既有視覺快照比對四種外觀與多種寬度，零差異才算完成；刻意改外觀時，差異須能對應本次需求。選測與命令統一見 [TESTING.md](docs/TESTING.md#版面與專項工具)。

## 新樣式寫法

- 共用版面、間距與尺寸寫一次，放在未限定的選擇器。外觀差異優先用 tokens；必要的主題限定規則只寫不同屬性，放在共用規則之後，沿用 `:where()` 避免增加 specificity。元件的斷點與暗色規則放在基本規則附近。
- 新增或修改的顏色、陰影、圓角沿用現有 tokens。確實不適用時才新增；經典與暖紙的亮色區提供基礎值，暗色區只覆蓋不同值，不抄整套元件規則。
- iOS 可編輯控制項須維持至少 16px，避免聚焦自動放大；需要較小字級時沿用 `font-size: max(var(--ios-control-font-floor), 原字級)`，只在 iOS 墊高。唯讀欄位可依既有呈現處理，定義見 `css/base.css`。
- Safari 15.4 相容性政策與[設計工程檢查](docs/TESTING.md#設計工程檢查)一併遵循；JS 動態產生的樣式也適用，但不在靜態 CSS 掃描範圍。仍需人工判斷的替代呈現：
  - container query 緊接 `@supports not (container-type: inline-size)`，提供等價的視窗寬 media query，註明容器寬換算依據，兩處同步修改。
  - `color-mix()` 與變數同用時，不能假設舊瀏覽器會退回前一條宣告。承載狀態、選取或操作提示的底色與陰影，補 `@supports not (color: color-mix(in srgb, red, blue))` 並使用未混色 token；純裝飾可不補。

## 版面與斷點

尺寸與排列查所屬 CSS，保留以下取捨：

- 主內容沿用 `--app-max-width` 與安全區域，保留既有 sticky／fixed 定位；寬表格在自己的容器橫向捲動，不把整頁撐寬。
- 勾選格與觸控區域不隨欄寬壓扁；長名稱、附屬說明與動態標記不能擠掉操作目標。
- 快速創角與冒險日誌在同一 viewport 下不因步驟或內容改變視窗大小；內容獨立捲動，標頭與底部操作留在視窗內。
- 工具選單依 DOM 順序排列，畫面與焦點順序一致；隱藏項目不留空格。個別按鈕位置直接查 `index.html`。

## 共用元件

### AppDialog

新 dialog／toast 沿用 [app-dialog.js](app-dialog.js) 的 API 與既有變體，保留背景隔離、Escape、焦點還原及內容獨立捲動。需要防止未存修改被關閉時用 `confirmClose`；確認按鈕與程式呼叫 `dialog.close()` 不經過這個取消攔截。

巢狀視窗沿用既有層級與關閉流程，保留背景視窗的草稿及篩選。Toast 與捲動按鈕須在視窗開啟時仍可操作，沿用 `app-dialog.js` 與 [scroll-to-top.js](scroll-to-top.js) 的處理。Toast 滑除與 [page-swipe.js](page-swipe.js) 的分頁手勢各自維護。

### 自創房規編輯器

入口為 [user-content.js](user-content.js)；作品的共用編輯函式與資料邊界見 [HOMEBREW.md](docs/HOMEBREW.md#先找到既有入口)。外觀先找 `tabletop.css` 的 `.user-content-*`、`.user-library-*` 與 `.option-library-*`，物品相關變體另查 `sheet-equipment.css`。

- 沿用共用欄位與編輯器，清楚區別「給玩家閱讀的說明」和「讓網站自動套用的設定」。錯誤寫在欄位附近並提供摘要，保留第一個錯誤欄位的聚焦與可讀提示。
- 名稱與規則提示沿用 `attachNameTips()`／`attachInfoTip()`，在內容中展開，避免浮在捲動視窗或手機欄位上。
- 生物編輯器的預覽供對照成品：桌機並列、手機切換，沿用 `.user-creature-*`。

### 角色能力視窗與兼職

入口為 [class-features-ui.js](class-features-ui.js) 與 [multiclass-ui.js](multiclass-ui.js)，主要樣式是 `.character-features-*`、`.class-view-*` 與 `.multiclass-*`。

「正在查看」與「角色已選用」需能辨識，瀏覽不自行套用選擇。起始職業與兼職沿用同一套欄位、表格和說明樣式；只有一個可選子職時，仍保留開啟說明的入口。快選列的縮字、短名與局部橫向捲動沿用既有量寬策略，完整名稱仍供無障礙標籤與提示使用。

### 說明圖示

- 一般說明圖示沿用 `css/base.css` 的 `.info-icon` 圓框 i，不另畫一套圓圈或換成 emoji。圖示放在可操作元素內並設 `aria-hidden`，由按鈕文字或 `aria-label` 提供用途。
- 數值頁的職業、等級、背景、種族標題沿用 `.field-details-arrow` 的 `›`，不套回圓框 i。
- 魔法物品的 ✦ 表示數值受物品影響；優勢／劣勢的 A／D 沿用圓框元件。保留各自含義與操作，不把標記當成可互換的裝飾。

### 規則連結

沿用 [rule-tips.js](rule-tips.js)、[condition.js](condition.js) 與既有法術、生物連結入口，保留行內文字的字級與換行，支援觸控、鍵盤及關閉後焦點還原；巢狀說明的 Escape 先關閉最上層。

技能、抗性、藉機攻擊與狀態引用使用來源的明確標記，不因一般敘述或能力名稱出現同名文字就自動轉換。狀態依固定 `data-condition` key 讀取同一份說明；標題與小標不插入規則連結，原生選單和既有法術連結保留各自操作。網站版／SRD 版沿用 `.spell-version__tabs` 與來源標示，不為顯示重寫原文。

### 缺項提示與跳轉

缺項警示保留具體說明，以整框可點的原生按鈕引導補選。跳轉沿用 `onboardingTour.jumpToTarget()`，展開目標、捲動並聚焦；跳轉與高亮本身不改角色選擇。PDF 前置檢查只提醒，不阻擋輸出。

手動法術提醒與角色缺項警告的隱藏只影響當頁顯示，不改角色或 PDF 補填檢查。收合用原生 details／summary 或既有箭頭按鈕；是否跨次記憶依所屬模組與[資料保存邊界](docs/DATA-COMPATIBILITY.md)處理。

### 跑團狀態與 HP 動畫

- 同一狀態在總覽與各分頁使用一致名稱與操作文字；次數勾選維持「打勾＝已用」的語意。
- 暫時改變的數值以綠字呈現，並提供來源文字與讀屏關聯，不能只靠顏色說明。數值與來源的實作見 `tabletop-mode.js`、`tabletop-resources.js` 及 `.tabletop-stat-effect-note`。
- HP 動畫只負責視覺回饋，實際數值、存檔與供讀屏使用的文字立即更新；載入等非操作回饋不套動畫，尊重減少動態效果設定。入口是 `tabletop-mode.js` 的 `renderHpNumber()` 與 `tabletop-hud.css` 的 `.tabletop-hp-tween`，時間與曲線直接查實作。
