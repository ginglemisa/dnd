# twD20 外觀與互動

本文件記錄設計系統：設計原則、四種外觀與 tokens、圖片、版面與斷點、共用元件與新樣式寫法；實際樣式與數值以 `css/` 的樣式檔為準（分工見[樣式檔](#樣式檔)）。產品意圖、取捨與判斷邊界見 [BEHAVIOR.md](BEHAVIOR.md)。資料格式、持久化、匯入／分享見 [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md)，驗證方式見 [TESTING.md](docs/TESTING.md)，全域工程約束見 [AGENTS.md](AGENTS.md)。

維護方式：寫現行規則，不寫變更經過；新內容併入對應章節，不在文末追加。色碼與尺寸細節留在樣式檔，這裡只寫 token 用途與需要刻意維持的數值。

## 設計原則

- 外觀與互動調整不改變角色資料、規則計算或持久化格式；角色卡、跑團模式與快速創角共用同一份規則與狀態。
- 保留原生表單控制項與 `<select>` 箭頭、對話框焦點／Escape、textarea 垂直 resize 與減少動態效果偏好；不新增字體下載。
- 主題之間的差異優先寫進 tokens，其餘只在主題限定選擇器寫該主題真正不同的屬性（見[新樣式寫法](#新樣式寫法)）；不維護兩套 HTML 或第二份創角邏輯。
- 版面擠壓時改為換行、改列或減欄，不以縮小字級解決。
- 文字強調色與操作填色分開；警示一律使用 `--warning`／`--warning-border`／`--warning-soft`，警告、危險、成功等語意色在各主題保持原意。
- 規則原文不為顯示需求改寫；頁籤歸屬、收合與補充段落由顯示層標記處理。
- 純 UI 狀態（收合、篩選、提醒隱藏）不進角色 JSON、分享或 autosave，儲存邊界見[表單收集邊界](docs/DATA-COMPATIBILITY.md#表單收集邊界)。

## 主題與 tokens

| 設定 | 控制 | DOM | 本機儲存 |
| --- | --- | --- | --- |
| 經典／暖紙 | 工具選單「設定」區的「切換主題」開關（`role="switch"` 勾選框 `#classic-theme-toggle`，開＝經典、關＝暖紙；兼職 C3） | `html[data-ui-theme="classic\|warm"]` | `dnd.uiTheme.v1` |
| 亮色／暗色 | 工具選單的「暗色模式」開關（`role="switch"` 勾選框） | `html[data-theme="light\|dark"]` | `dnd.theme.v1` |

預設為暖紙亮色，既有 `dnd.theme.v1` 明暗偏好會沿用；兩個設定獨立，切換其一不重設另一個。控制項本身就顯示目前狀態（開關的開／關），不另寫狀態文字；切換主題時另跳提示「已切換主題：經典」或「已切換主題：暖紙」（開關看不出是哪個主題）；兩個開關都用空白鍵切換；儲存不可用時仍能切換。`index.html` 在樣式載入前恢復兩個設定。

樣式檔的未限定規則管理四種外觀共用的結構、排版與外觀，`:where(html[data-ui-theme="warm"])` 等限定選擇器只寫該主題不同的屬性。`:where()` 不增加原有 specificity，所以限定規則與對應的共用規則 specificity 相同，要寫在共用規則之後才會覆蓋。

| 外觀 | 意象 | 頁面底 | 主要操作 |
| --- | --- | --- | --- |
| 經典亮色 | 藍色系、圓角、柔陰影 | `#eef3ff` | 藍色漸層 |
| 經典暗色 | 深藍底、石板灰層次、黃銅重點 | `#0C1729` | 黃銅實色 `#C5A46C`、深藍文字 |
| 暖紙亮色 | 紙本角色表與冒險海報、深棕硬邊 | `#FEF9ED` | 磚紅 `#B9362E` |
| 暖紙暗色 | 深褐紙面、低亮度實色 | `#141312` | `#8F302B` |

- **經典暗色**：黃銅只用於角色身分標題、數值、連結、選取提示、主要操作與主導覽；一般邊框維持灰色，不全面描金。Logo 與骰子圖像不重新著色。
- **暖紙**：硬陰影集中於導覽、主要按鈕與對話框，密集數值、技能與表單保持平整；圓角使用 `--radius-sm`／`--radius-md`／`--radius-lg`（3／4／6px）。兩種明暗皆無背景圖片，頁面底由 `html` 的 `--page-background` 繪製。暖紙暗色以 `--border-decoration` 處理技能小格、靜態容器與分隔線，主卡片外框仍用 `--border`／`--border-strong`。
- **暖灰米色**：暖紙的自動專長／戰鬥風格框（`.feat-entry--derived`）、技能頁鎖住的語言與工具列與快速創角完成摘要使用暖灰米色，避免淡紅底被誤認為警告；真正的資格警示與其他成功狀態沿用語意色。
- **文字對比**：主要閱讀區的本文約 Lc 80 以上、要閱讀的次要文字 Lc 60 以上，且不低於 WCAG 2 的 4.5:1；WCAG 2 會高估深色對比，暗色不能只看它。文字不夠清楚時調文字 token、不動背景，暖紙暗色的本文刻意比經典暗色柔和。部分文字 token 也是按鈕底色，調亮時要一併核對按鈕文字；實色按鈕懸停時維持實色，不套用一般按鈕的淺色懸停。量測與必要配色的自動檢查見 [TESTING.md](docs/TESTING.md#設計工程檢查)。
- 停用下拉選單在四種外觀皆使用灰底、不降低透明度，與可編輯表單區別且文字維持 4.5:1 以上；亮色用 `--text-body`，暗色用 `--disabled-bg`／`--text-muted`。

| Token 家族 | 用途 |
| --- | --- |
| `--surface`、`--surface-strong`／`-soft`／`-muted` | 容器、視窗與卡片的層次 |
| `--text`、`--text-body`、`--text-muted` | 文字層次 |
| `--accent`、`--accent-strong` | 強調文字、連結、選取提示 |
| `--auto-value` | 一般角色卡上自動算出來的數字（目前四種外觀都指向 `--accent`）；玩家自己填的數字用 `--text`。開關控制的數字（最大 HP、AC、速度、被動察覺、先攻、豁免、技能、施法調整、豁免難度、命中加值）看自動計算開關，屬性調整值與技能分組的調整值一直用這個色；動作頁武器攻擊的命中、傷害看武器攻擊的 AUTO 開關；跑團模式不套用。標 `data-calculation` 的數字點了開計算浮層或計算說明視窗（`rule-tips.js`），不加底線，只把游標換成手指 |
| `--action-fill`、`--action-hover`、`--on-accent` | 實色操作與其文字；經典暗色把舊 `--accent-gradient` 映射為實色 |
| `--border`、`--border-strong`、`--border-decoration` | 邊框與裝飾分隔線 |
| `--warning*`、`--success*`、`--danger*` | 語意色 |
| `--primary-nav-*` | 角色卡 `.tabs-shell .tab-button` 與跑團 `.tabletop-primary-tabs button` 共用；選中不加底線，鍵盤焦點為外框 |
| `--qb-*` | 快速創角與冒險日誌 |
| `--resource-*` | 跑團資源 |
| `--context-popup-*` | 規則浮層 |
| `--z-*` | 背景、對話框、角色能力視窗與 toast 的層級 |
| `--classic-*` | 只有經典規則讀的配色：`-tint-bg` 淡藍底、`-tint-strong-bg` 淡灰藍底、`-line-soft` 淡框線、`-line-strong` 藍色框線、`-heading-text` 深藍標題字、`-muted-text` 灰藍說明字；經典暗色對應 `--surface-soft`、`--surface-muted`、`--border`、`--border-strong`、`--text`、`--text-muted` |

`--qb-*`、`--resource-*`、`--context-popup-*` 映射回同一套主題 tokens，不另立配色。經典規則要用淡藍底、淡框線這類經典色時讀 `--classic-*`，不再另寫相近的色碼。

### Logo 與骰子

- 瀏覽器分頁與主畫面共用 D20 摺角角色紙圖示。正式站工具選單在「系統」區左側提供「加入主畫面」（右側是「清除紀錄」），以主畫面啟動時改為「離線狀態」。說明與進度使用既有 AppDialog。

- 圖片放在 `images/`、字型放在 `fonts/`（`og-image.jpg` 例外，留在根目錄：短網址 Worker 以固定網址引用）。
- 經典主題使用 `images/logo-classic-light.webp`／`images/logo-classic-dark.webp` 與 `images/dice.webp`；暖紙主題使用 `images/logo-warm-light.webp`／`images/logo-warm-dark.webp` 與 `images/dice-warm-animated.webp`。歡迎視窗顯示目前主題的 logo，依明暗切換；技能頁不放 logo，避免隔開分組清單。
- 角色紙下載視窗的海報四種外觀各一張（960×960）：經典 `images/sheet_dl_qr.webp`／`images/sheet_dl_qr_dark.webp`，暖紙 `images/sheet_dl_qr_warm.webp`／`images/sheet_dl_qr_warm_dark.webp`。開啟視窗時只留下目前外觀那一張，其餘不載入；四張的 QR 與文字位置相同，共用同一組連結熱區。
- 經典 Logo 為 1080×350 原尺寸，整張顯示不裁切。
- 暖紙 Logo 保留完整圖面（等比縮為 1419px 寬），以 CSS 依比例裁切原 1774px 座標 x=350、y=45、寬 1080、高 350 的字樣與底線區域，依明暗切換並固定比例避免高度跳動。
- 骰子素材由 `DiceRoller` 建立動畫時依目前主題選取；屬性擲骰開始前以 canvas 顯示靜態預覽。亂數、計時與歷史紀錄維持共用入口。
- 從選單開關或導覽開啟擲骰時，左下角骰子按鈕發光脈動三次（減少動態效果時為靜態光暈），載入時還原已存設定不發光。

## 樣式檔

實際載入清單與順序以 [index.html](index.html) 為準；下表提供修改入口，不另維護一份載入規格。順序會影響覆蓋結果，不任意調換；新增樣式檔時同步載入入口。資源版本更新方式見 [DEPLOYMENT.md](docs/DEPLOYMENT.md#資源版本與-pwa)。

| 檔案 | 內容 |
| --- | --- |
| `tokens.css` | 四種外觀的 token（含 `--classic-*`）；改顏色先看這裡 |
| `base.css` | 基本元素、導覽與工具選單、分頁滑動換頁、容器、表單控制項、冒險日誌 |
| `sheet-basic.css` | 角色卡數值頁與技能頁 |
| `sheet-equipment.css` | 動作、狀態、裝備、物品欄、商店 |
| `sheet-spells.css` | 法術頁、專長、法術管理 |
| `utility.css` | 分享提示、頁首頁尾、浮動按鈕 |
| `dice.css` | 擲骰 |
| `dialogs.css` | 共用對話框與浮層，最後是少數全站斷點 |
| `pdf-export.css` | PDF 輸出視窗 |
| `tabletop.css`、`tabletop-hud.css`、`tabletop-resources.css` | 跑團模式、跑團戰鬥介面、跑團資源 |
| `tabletop-resolution-editor.css` | 房規結算步驟編輯與治療對象欄位 |
| `late-overrides.css` | 覆蓋較早樣式的既有規則（多為暗色）；新規則不要放這裡 |
| `quick-build.css` | 快速創角、法術詳情與契約之書視窗（元素由 `quick-build.js` 建立） |
| `workspace.css` | 工作區首頁與角色管理 |

- 檔案依原本的載入順序切分，少數元件（例如 `.app-dialog`、物品欄）在幾個檔案都有規則；改之前先搜尋全部樣式檔。
- 元件的斷點與暗色規則放在該元件的基本規則旁邊，不集中到檔尾。
- 整理既有樣式（搬移、合併、改寫法）時，外觀必須不變：用 `node tools/visual-snapshot.js check` 比對四種外觀與多種寬度，零差異才算完成。刻意改外觀時，報告列出的差異就是要給人確認的範圍。

## 新樣式寫法

新增或修改的規則照下列寫法；仍有少數舊規則把經典與暖紙各寫一份（例如屬性彼此相關、合併會改變覆蓋結果的），不要照抄這種重複結構。

- 四種外觀共用的屬性（版面、間距、字級、尺寸等）只寫一份，放在未限定的選擇器，不加主題限定。
- 主題限定選擇器（`:where(html[data-ui-theme="warm"])`、`:where(html:not([data-ui-theme="warm"]))`、`html[data-theme="dark"]` 等）只寫該主題真正不同的屬性，不把共用屬性整塊複製一份。
- 可輸入的控制項（文字／數字／搜尋輸入框、`<select>`、textarea）字級不低於 16px：iOS 聚焦較小的控制項時會自動放大畫面，而且不會縮回，放大期間滑動換頁也停用。版面需要較小的字時寫 `font-size: max(var(--ios-control-font-floor), 原字級)`（定義在 `base.css`），只有 iOS 會墊到 16px，其他平台維持原字級；唯讀欄位不會觸發放大，可以不墊。
- 樣式須支援 iOS 15（Safari 15.4 以上）：`user-select`／`backdrop-filter` 保留前置的 `-webkit-` 宣告，media query 寬高條件用 `min-*`／`max-*`。[validate-css.js](tools/validate-css.js) 檢查靜態 CSS 與 `index.html` 內嵌樣式、載入路徑；JS 動態建立的樣式仍須遵守同一政策，但不在掃描範圍。執行方式見 [設計工程檢查](docs/TESTING.md#設計工程檢查)。涉及替代呈現的寫法仍須判斷：
  - container query 可以用，但緊接著補一段 `@supports not (container-type: inline-size)`，把同樣的規則改用視窗寬的 `@media` 再寫一次（容器寬換算成視窗寬，註解寫出換算依據）。兩段內容相同，改動時一起改。
  - `color-mix()` 和變數寫在同一條宣告時，不支援的瀏覽器會讓整條宣告失效（不是退回前一條宣告）。陰影或底色承載了狀態、選取或可操作提示時，緊接著補 `@supports not (color: color-mix(in srgb, red, blue))`，改用未混色的 token；純裝飾可以不補。
- 顏色用 token（見上方 Token 家族），不寫死色碼。四種外觀的顏色、陰影與圓角差異已由 `tokens.css` 各外觀的 token 區定義，元件規則讀同一個 token 時通常不需要主題限定選擇器。現有 token 都不適用時才新增：經典與暖紙的亮色 token 區（兼作基礎值）各定義一次，暗色 token 區只覆蓋暗色真正不同的值。

```css
/* 共用：只寫一份，顏色、陰影、圓角都讀 token */
.example-card {
  padding: 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-soft);
}

/* 只有暖紙真正不同的屬性才寫在限定選擇器 */
:where(html[data-ui-theme="warm"]) .example-card {
  border-color: var(--border-strong);
}
```

## 版面與斷點

- 主內容寬度上限 720px，保留 safe-area、原有 sticky／fixed 定位與表格獨立橫向捲動。
- 勾選格固定 20×20px，不隨欄寬壓縮；跑團技能每列至少 44px 高；角色卡技能的熟練切換區 2.25rem 寬、至少 2.75rem 高。
- 快速創角主視窗與冒險日誌寬度上限 700px、高度上限 900px，同一 viewport 下不隨步驟或內容改變大小；四邊在安全區域內至少保留 10px，內容區獨立捲動並保留捲軸空間，標頭與底部操作留在視窗內。

| 區域 | 斷點與排列 |
| --- | --- |
| 角色卡概要 | 由上而下：角色名稱｜陣營、職業｜等級、背景｜種族三張卡片，右欄同寬（35%，至少 7.5rem），中間欄線上下對齊；種族的延伸選單（血統、祖源等）放在背景｜種族下方的分隔線下，右緣與種族欄對齊；高等精靈的戲法選單（只顯示中文名，旁邊有「查看」）在左、傳承在右，欄線同上一行。下方兩張卡片：最大 HP／當前 HP／生命骰三欄等寬（開了兼職時生命骰的下拉換成同尺寸的按鈕「剩餘／最大」，按了開生命骰視窗：每個職業一張卡，桌機自動兩欄、手機一欄且大字與 －／＋ 同一行；骰子種類一律用文字標籤「D10」，不用圖片），AC／速度／被動察覺／先攻四欄等寬。角色名稱外觀比照自動計算的數值框，點了開「修改角色名稱」對話框，單行顯示、太長以「…」截斷。<360px：上方三行與高等精靈的兩個選單都上下排列；下方改兩欄，生命骰自成一列，AC／速度、被動察覺／先攻排成 2×2 |
| 工具選單 | 各區兩欄：按鈕兩兩一列（主要功能 2×2；角色資料三列，第一列「切換角色｜自創房規資料庫」；參考與教學第一排「認識角卡｜初次遊玩」、整列的「冒險者聯盟規則」、再 2×2），放不下時換行；開關 ≥360px 左右兩欄（自動計算｜擲骰功能、捲動按鈕｜切換主題、開放兼職｜暗色模式），中間直線從「設定」標題下方到最後一列，<360px 回到單欄；分享頁隱藏「開放兼職」與「自動計算」，≥320px 排成「擲骰功能｜捲動按鈕」、「切換主題｜暗色模式」兩列；按鈕的裝飾圖示 <360px 不顯示；「系統」區同一排左邊「加入主畫面」（安裝入口；已安裝的 App 裡是「離線狀態」）、右邊危險色的「清除紀錄」；沒有「加入主畫面」時（電腦版、本機、離線單檔版）「清除紀錄」橫跨兩欄；分享模式只剩「加入主畫面」時它橫跨兩欄，沒有就收起整區；分享模式的「跑團模式」以主色佔滿一列。「切換角色」單獨一列，下面並列匯出 JSON 與輸出 PDF。「參考與教學」六個按鈕依序兩兩一列。<480px 時選單是左右各留 0.5rem 的全寬面板（跑團模式相同），開啟時頁面蓋上 `--overlay` 遮罩，點遮罩關閉；≥480px 靠右、寬度上限 22rem、不加遮罩。分享模式隱藏的按鈕不佔格，其餘依 DOM 順序補位，畫面與焦點順序一致 |
| 屬性區 | ≥720px 的六欄縮小水平間距 |
| 角色卡豁免（`skill-section` container） | 內寬 ≥30rem 六格一列，以下 3×2（上排力量、敏捷、體質，下排智力、感知、魅力） |
| 角色卡技能（`skill-section` container） | 內寬 ≥36rem 四欄（力量＋敏捷／智力／感知／魅力），以下兩欄（力量＋敏捷＋智力／感知＋魅力），320px 仍兩欄；內寬 ≥22rem 時圖例與標題同列 |
| 語言與工具（`skill-tab` container） | 技能頁寬 ≥40rem 左右並排、等寬等高，以下上下堆疊（語言在上）；工具增加時整列變高，不限高、不捲動。卡片內單欄，每項一行；工具卡內寬 ≤18.5rem、語言卡內寬 ≤15rem 時標籤自成一行 |
| 跑團技能（`tabletop-skills` container） | 內寬 ≥18.75／30rem 為 2／3 欄 |
| 跑團提示分組（總覽 `#tabletop-overview-rule-summary`、技能頁 `#tabletop-defense-summary`，外層 `.tabletop-hint-groups`，樣式在 `css/tabletop-hud.css`） | 職業選項缺項（`.tabletop-hint-alerts`）在最上面；每組 `.tabletop-hint-group`：標題 `h3.tabletop-hint-group__heading` 左邊 2px 色線（同跑團已選法術的組標題），狀態警告用 `--warning` 的色線與字、不能收合（`.tabletop-hint-group__static`）；防禦、能力提醒的標題是整列可點的收合鈕（`.spell-overview-toggle.tabletop-hint-group__toggle`，▸ 箭頭），組名後接圓角小數字（`.tabletop-hint-group__count`，`--surface-muted` 底），收合時再接灰字小字的各行標題摘要（`.tabletop-hint-group__preview`，一行、省略號），展開時摘要不顯示。組內清單沿用 `.tabletop-defense-summary__list`（≥720px 兩欄）。合併行 `.tabletop-hint-row`：整行是透明按鈕（`.tabletop-hint-row__toggle`，字級與外框沿用提示行，移上去 `--accent-strong`），行尾灰色圓框 i，下面的來源 `dl.tabletop-hint-sources` 兩欄（粗體種類｜灰字來源）、左邊一條 `--border` 線、縮排、小字；`title` 是桌機的滑鼠提示 |
| 魔法物品的「優勢」標籤（`.magic-advantage-tag`，樣式在 `css/tabletop-hud.css`） | 只在跑團模式：技能按鈕接在名稱右邊，按鈕寬度放不下時（flex-wrap）換到名稱下方，格子高度與數值位置不變；先攻格放在數值右邊，避免整排關鍵數值卡片長高。外觀同跑團武器卡的精通標籤 |
| 優勢與劣勢的圓框 A／D（`.skill-tip.roll-mode-badge`，樣式在 `css/sheet-basic.css`） | 角色卡文字右側的按鈕，圓框沿用 `.info-icon`、顏色跟著所在文字，開規則說明浮層 `#skillPopup`，aria-label 寫「名稱，優勢：來源」。上下負邊距讓所在列高度不變；置中的豁免名稱與 STR／DEX 縮寫用右邊負邊距抵掉圓框寬度，名稱仍在格子正中間、和沒有圓框的格子對齊（屬性格在 360–719px 改放方框上方，見「六大屬性」）。豁免名稱整塊是透明的熟練勾選框，圓框疊在上面（點圓框不切換熟練）。同一處有 ✦ 時順序是名稱 → A／D → ✦；屬性格例外，✦ 在縮寫左邊、A／D 在右邊。動作頁的「命中」文字包在 `.weapon-attack-label` 裡，圓框接在文字後 |
| 魔法物品的 ✦（`.skill-tip.ability-effect-tip`） | 角色卡屬性格 STR 等縮寫左側（有效值，不影響縮寫置中；360–719px 改放方框上方）、技能頁技能名稱旁（技能加值，`.skill-effect-tip`；優勢改用圓框 A）與「技能」標題旁（所有檢定、熟練加值）。accent 色、24×24 點擊範圍，觸控可點，開既有的規則說明浮層 `#skillPopup`；aria-label 寫出內容。技能頁的 ✦ 用負邊距接在文字後，格子與標題高度不變；沒有物品影響時不出現 |
| 熟練鎖（`.skill-rank-lock`，樣式在 `css/sheet-basic.css`） | 技能頁「屬性豁免」「技能」標題列最右側的 SVG 鎖頭按鈕（`aria-pressed`），有「填入計算值」時接在它右邊。鎖住是一般字色、實心鎖身；解鎖是 `--text-muted`、開口鎖。2rem 點擊範圍用負邊距抵掉，標題高度不變。「填入計算值」（`.skill-calc-button`，只在自動計算關閉時出現）字級同圖例，同樣用負邊距抵掉高度，出現與否標題列位置不變 |
| 六大屬性（`.ability-grid`，樣式在 `css/sheet-basic.css`） | 各寬度同一個設計（縮寫、調整值框、屬性值輸入框），不顯示中文名稱（只當輸入框的提示字）。≥720px 一列六格原尺寸；360–719px 一列六格，字級、高度、內距照每格寬度（`--ability-cell`，由視窗寬換算）等比例縮小、以原尺寸為上限；<360px 三欄兩列。調整值的數字貼近框緣。輸入框字級固定 16px（iOS 不放大畫面），提示字跟著格子縮小。✦ 與圓框 A／D 不佔位、縮寫永遠置中：≥720px 與 <360px 掛在縮寫兩側（✦ 左、圓框右）；360–719px 放在方框上方置中（兩個都有時 ✦ 左、圓框右），有任何一格有標記時整排方框往下讓出一列（`:has()`），沒有時不留空位 |
| 數值頁區塊小標題（`h3.mini-stat-label.section-mini-title`，樣式在 `css/sheet-basic.css`） | 「屬性與調整值」「專長」「職業筆記區」：和角色名稱、陣營、最大HP 的欄位標籤同樣式（小字、灰色），不用一般區塊的大標題，避免數值頁變長。專長標題列（`.feat-section-heading`）右側是「專長自行管理」開關，外型沿用動作頁的 `.weapon-automation-toggle`，文字字級字重同小標題；開＝自行管理 |
| 危害的每日需求表（`.condition-requirements-table`，`condition.js` 同時產生直式與橫式兩張） | 動作頁危害說明在螢幕寬 ≥720px 用橫式三列（Size／體型／每日需求），以下用直式；跑團模式一直是直式 |
| 角色卡各環法術框（`.spell-overview-grid`，flex 換行） | <400px 一欄、400–719px 兩欄；≥720px 依可見卡片數（`data-ring-count`）：1–4 張一列、5–6 張三欄、7–8 張四欄、9 張三欄。最後一列不滿時撐滿整列，同列等高（留白在卡片內）。卡片內的已準備法術清單依卡片實際寬度決定欄數：名稱完整排得下才分欄，寬卡片可橫排多欄 |
| 跑團法術位小格（`.tabletop-spell-slot-grid`，樣式在 `css/tabletop.css`） | 支援 1–9 環。同一環的勾選框固定排成一列；同一列的小格依內容（勾選框數量）分寬、再平分剩下的空間，整列撐滿、同列等高。一列放幾格依有法術位的環數（`data-slot-count`）：<500px 是 1、2、3 環一列，4→2＋2、5→3＋2、6→3＋3、7→3＋4（<375px 是 3＋2＋2）、8→3＋3＋2、9→3＋3＋3；500–719px 是 1–4 環一列，5→3＋2、6→3＋3、7→4＋3、8→4＋4、9→4＋5；≥720px 是 1–5 環一列，6→3＋3、7→4＋3、8→4＋4、9→5＋4。小格內：<720px 環階在上、勾選框在下（只有一環時，以及 500–719px 的兩環橫排）；≥720px 橫排。<360px 收窄小格的間距與內距讓一、二、三環（最多 4＋3＋3 個勾選框）排進同一列，勾選框大小不變 |
| 跑團已選法術按鈕（`.tabletop-spell-list`） | <620px 兩欄、≥620px 三欄；各組按鈕等寬、欄位上下對齊，最後一列不滿時留空，不撐寬 |
| 法術候選清單（準備法術、法術書） | <320px 單欄、320–479px 兩欄、480–719px 三欄、≥720px 四欄 |
| 人類起源專長 | <540px 時起源專長選單、「查看」與體型維持同一行，收窄間距與內距，體型選單縮為 4.5rem；專長選單窄到約體型選單 1.8 倍寬時隱藏「查看」，說明仍見專長區 |
| 法術查閱 | 桌機三欄；窄螢幕法術名稱排到下一列 |
| 大地結社地貌表（`table.druid-terrain-spells`，樣式在 `css/base.css`） | 欄寬依內容：每格一行一個法術（建置拆成 `.rule-table-cell-line`），法術名稱、欄名與地貌都不換行；放不下時在外框內橫向滑動，頁面不橫向捲動。地貌在格內水平垂直置中 |

## 共用元件

### 只有一個可選子職

數值頁的起始職業和兼職沿用原生子職選單。達子職門檻且只有一個可選結果時，用覆蓋整格的說明按鈕接住滑鼠、觸控及鍵盤，右側以 ⓘ 標示。按鈕用既有 AppDialog 並在關閉後還焦點。等級不足、分享頁鎖定和作品缺失保持原行為。

### AppDialog

- 跑團生物視窗 `creature-sheet`（`creature-dialog.js`）：手機用底部抽屜，桌機置中，寬度上限 40rem 同怪物資料卡。標題下放體型、類型與 CR，內文依序放提醒、HP、各組能力、完整資料卡。骰式與 HP 按鈕整顆換行。完整資料卡用 `<details>`，超過 8 個能力條目預設收合。
- 新 dialog／toast 一律使用 `app-dialog.js`，依用途建立變體（如 `class-feature-choices`、`spell-readonly`、`spell-browser`、`spell-primer`、`user-background-editor`、`user-library-overview`、`user-library-merge`、`user-feat-editor`、`user-subclass-editor`、`user-class-option-editor`、`user-option-library-editor`、`user-official-options`、`user-item-editor`、`user-library-import`、`legal-about`、`equipment-shop`、`equipment-shop-cart`、`equipment-detail`、`magic-item-grant`、`calculation`）。背景隔離、Escape、焦點還原與內容獨立捲動沿用共用行為。
- 自訂專長（`user-content.js`）：入口是「自創房規資料庫」總覽（見下一條）的「＋新增自創專長」與每筆的「編輯」；編輯視窗 `user-feat-editor` 在基本欄位下提供兩個區塊捷徑，先寫玩家閱讀的規則段落，再設定角色卡自動套用的給予。兩個區塊的標題直接標明用途，格式寫法預設收合；類別下拉與「可以重複取得」同一行；先決條件、給予、選擇、次數資源是緊湊的 `fieldset`（`.user-content-box`），附屬控制項和選項同一行（「護甲訓練：［下拉］」「固定［數字］次」「等於［下拉］調整值（至少 1）」，屬性勾選框桌機一行六個）；「給予」與「選擇」另加 `.user-content-compact`：下拉與數字框是和文字差不多高的小型原生控制項（`--user-content-compact-height`，觸控裝置 `pointer: coarse` 時略高），每行「左邊固定寬的標籤｜右邊自動換行的勾選與控制項」（`.user-content-line`）；「＋ 選擇要給予的項目」「＋新增選擇」是小型原生下拉（`.user-content-add-select`，加過的項目停用），給予一項一行（`.user-content-grant`：名稱｜一行摘要｜✎ ✕ 方形小按鈕 `.user-content-icon-button`，✎ 展開勾選清單 `.user-content-grant__panel`），行與行之間一條虛線；給予「武器」「護甲」的「指定武器／護甲」是可移除的小方塊（`.user-content-pick-chip`，圓角外框、尾端 ✕）接一個「＋ 加入…」小型下拉（已選的停用，沒有可選的時停用並在下一行用 `--text-muted` 說明，`.user-content-pick-note`），「有屬性的」每組一個虛線框（`.user-content-prop-group`：分類下拉、屬性勾選、✕，自動換行），下面一個「＋ 再加一組」；選擇每組兩行（組號、名稱、種類、「選［N］項」、✕｜從：…），組與組之間一條虛線；效果與跑團按鈕各是一個 `fieldset` 外框，欄位標題右側是字數提示「已輸入／上限」（到上限變 `--danger`）。驗證錯誤寫在出錯欄位正下方（`.user-content-field-message`，同一行的數字框也是），另有一行摘要放在按鈕列上方，第一個錯誤欄位加 `aria-invalid` 並取得焦點；有修改時關閉先問（AppDialog 的 `confirmClose`）；「刪除這個專長」是 `--danger` 外框字的次要按鈕。跑團按鈕的三欄（分頁、名稱、等級）≤520px 改成名稱一列、分頁與等級一列；下面是整行的骰式欄位，接「目前會擲：…」預覽（錯誤時變 `--danger`）；可插入的名稱在標籤旁的 (i)（見下方「(i) 名稱提示」）。跑團說明區的「擲骰：…」沿用 `.tabletop-dice-expression` 的骰式按鈕外觀。樣式在 `tabletop.css`（`.user-content-*`）。角色卡專長方框內部、說明文字下方的選擇列（`.user-feat-controls`，`sheet-spells.css`，上方一條虛線）每一項「豁免：［下拉］…」是一塊（`.user-feat-line`，標籤不換行、下拉接在右邊），放得下就並排、放不下才整塊換到下一行（一項比整行還寬時只有它自己的下拉在塊內換行），下拉同樣是小型原生 select；提醒（`.user-feat-controls__warn`，`--warning`）放在整排下面、橫跨整行；項數變少後多出來的那格用虛線框與刪除線。跑團的「劣勢」標籤和「優勢」標籤同一個形狀（`.magic-advantage-tag.roll-disadvantage-tag`，`--danger` 外框字），都接在技能、豁免、屬性或死亡豁免名稱後面；法術頁提示行尾的來源是 `.tabletop-effect-source`（`--text-muted`、小字；總覽與技能頁改成點開看，見下方「跑團提示分組」）；速度格的游泳、攀爬、飛行是第二行小字（`.tabletop-speed-extra`）。技能頁語言區的給予語言在欄位下方、上面一條虛線（`.language-granted`，`base.css`）。計算說明視窗可以多一段小標題＋沒有合計的表（`.calculation-dialog-subhead`，速度的「其他移動方式」）。
- 給予的「數值加值」（第 7 步，規劃 21.33）：「＋新增給予」下拉用 `<optgroup>` 分「熟練與特性」「數值加值（會改角色卡上的數字）」兩組（一組都不能加時連組名藏起來）；項目名稱放得下 4 個中文字（`.user-content-grant__title` 寬 4.6em），新項目的名稱都不超過（「AC 加值」「無甲 AC」「敏捷上限」「速度加值」「最大 HP」）。加值是一個小型原生下拉（`<optgroup>`「固定數字」+1～+10、「隨角色成長」熟練加值與六種屬性調整值），選了屬性調整值才在後面出「至少 +1」勾選框；條件、算法也是小型下拉；速度、最大 HP 是數字框。豁免、檢定的範圍那一欄叫「適用」，兩個單選鈕（全部／指定），選指定才出下一行（豁免是六個勾選框、技能是「＋ 加入技能」小方塊）；攻擊加值的「適用」是下拉，命中、傷害兩個加值下拉第一項「不加」，錯誤寫在命中下拉下方；法術加值共用法術命中、法術 DC、法術傷害與法術治療量四個獨立下拉，各欄提供「固定數字」和「不加」。攻擊的傷害與法術治療量另有「骰式」選項組。自訂物品的「效果」（7c）用同一套行，這兩欄也可選骰式，其餘加值下拉提供固定數字；物品用不到的欄（攻擊的「適用」、豁免的「適用」、速度與護甲的條件、最大 HP 的每級／固定、無甲 AC 的算法）整行藏起來，改成一行灰字說明（「只加在拿著這件武器的攻擊。」「穿著這件護甲（或拿著這面盾牌）時才算。」）。「屬性值」一行：屬性下拉＋「設為／增加」下拉，下一行是數字框（增加時「+［數字］最高［數字］」）。選單藏起來的項目同時 `disabled`（iOS Safari 不一定認 `hidden`）。給予面板裡的欄名（`.user-content-grant__panel .user-content-line__label`）用 600、`--text-body`，比項目名稱（850）輕；面板外的 `.user-content-line__label` 不變。
- (i) 名稱提示（`user-content.js` 的 `attachNameTips`，樣式 `tabletop.css` 的 `.user-name-tip*`、`.user-name-chip`）：能寫名稱的欄位標籤旁一個 `--accent-strong` 圓框 i（全站 `.info-icon`，按鈕本身無框、點擊範圍約 1.9rem），點開時圓框變實心；提示是標籤下方展開的一塊（`.user-name-tips`，`--accent-strong` 細框、`--surface` 底，最高 22rem 內捲），開頭一行灰字小字，每組粗體小標題＋灰字說明，名稱是小型外框按鈕（`.user-name-chip`，粗體名稱接灰字目前值，自動換行），單一名稱的組是「按鈕｜說明」兩欄（`.user-name-tips__row`），底部虛線上方的灰字是骰式不能用的提醒。推開下面的內容，不浮在上面（捲動中的視窗、手機都穩）。同樣的按鈕也用在規則說明（特殊武器、特殊護甲：同檔的 `attachInfoTip`，按鈕放在勾選框的 `<label>` 外面、說明塊插在那一行下面，第一行粗體 `.user-name-tips__group-title`、一段 `.user-info-tips__text`、三點清單 `.user-info-tips__list`（每點開頭兩到四個字粗體）；開關和名稱提示同一套）。自訂物品新武器・護甲的分類按鈕是等寬格子（`.user-item-category`），窄螢幕換行時不撐滿整排；那一行的 (i) 在欄名「分類」旁。
- 跑團提示區塊（`.user-content-hint`，自訂專長每項效果、子職每項能力共用）：緊湊 `fieldset`，摘要欄（字數提示＋(i)）、「顯示在」一行勾選（`.user-content-line--inline`：標籤與四個勾選框、勾選框彼此同一個小間距，標籤不佔固定寬度，手機 375 排得下一行，放不下才換行）、「分組」一行小型下拉（只在勾總覽或技能時出現），最後一行灰字說明。
- 自訂子職的編輯視窗 `user-subclass-editor`（`user-content.js`）：沿用自訂專長的欄位與 `.user-content-*`；名稱（寬）與簡稱（窄）同一列，下面灰字一行簡稱的寫法；所屬職業是整行下拉（編輯時停用）＋灰字一行可選的等級；能力清單每項一個淡底圓角框的 `details`（`.user-subclass-feature`，標題列粗體「等級 N：名稱」、還沒取名或補充段落用灰字小字，右邊 ↑ ↓ 方形小按鈕與「刪除」小按鈕；展開後虛線下面是內容，有錯時框變 `--danger`）；等級（窄）與能力名稱（寬）同一列（`.user-subclass-level-row`）；≤520px 三顆按鈕移到標題下一行靠右、等級與名稱上下排；區塊標題右邊「合計 N／4000」。等級表（`.user-subclass-table`，在所屬職業下面、能力上面）：每欄一列「欄 N［欄名］（骰子／數字）刪除這欄」（`.user-subclass-table__column`，種類灰字小字，欄與格子的錯誤訊息接在這一列下面），下面是 1～20 級的格子表（`.user-subclass-table__grid`，細框線、表頭淡底、等級灰字，格子是置中的小輸入框，空格的 placeholder 是沿用的值、淡灰字）。能力的次數資源沿用自訂專長的 `.user-content-resource`，多「等於等級表［欄▾］」、「從［N］級起［短休…］移除」的分段列（`.user-subclass-stage-list`）與一行灰字摘要（`.user-subclass-recovery-summary`）、點數池勾選；跑團按鈕沿用 `.user-content-item--action`，多一行「使用時扣［▾］［1～5］點／1 次」（`.user-subclass-action-use`）。給予區的說明是一句一行的灰字（`.user-content-grant-notes`），依加了的項目顯示。勾選與單選的標籤（`.user-content-choice`）最寬是整行，比整行長時在標籤裡折行、勾選框對齊第一行（單行時和原本一樣置中），不撐開視窗（4a 的「這是補充段落…」在手機上會讓內容區橫向捲動，4b 一起修）。職業頁的自訂子職段落和內建同樣式，標題後接 `.content-user-tag`（`--accent-strong` 外框圓角小字「自創」，只在分享頁顯示）；「給予：」一行 `.user-grant-line` 是灰字小字；玩家選的下拉沿用專長方框的 `.user-feat-controls`；找不到的自創子職是 `--warning` 外框字的一段（`.user-subclass-missing`）；SRD 版的一行提示是灰字小字（`.class-srd-user-subclass__note`）。子職介紹（4c）是第一項能力上方的一段斜體灰字小字（`.user-subclass-intro`，每一行一段，比照 SRD 版子職介紹）；總覽卡片多一行介紹的第一行（`.user-library-item__intro`，整列寬、斜體灰字小字、單行省略號），編輯視窗的介紹欄在簡稱說明下面。選項清單（`.user-subclass-options`）：說明下面一行灰字小字（`__lead`，換法粗體），接著照內建選項的勾選清單（`ul.class-rule-list`，「☐ 名稱：說明」），有給予時下面一行灰字粗體小字（`.user-subclass-option__grant`）；超過數量的是 `--warning` 外框小標「超過數量・不生效」（`.user-subclass-option__tag`），找不到的選項整行灰字（`--missing`），整份清單下面一行 `--warning` 粗體小字的提醒（`__warning`）。編輯視窗的選項清單是說明下面的緊湊 `fieldset`（`.user-subclass-optionset`）：「種類」兩個單選鈕同一行（`.user-subclass-optionset__kind`，排法同「顯示在」）、「可以換」或「選幾項」一行（等級表的各級數量是後面的灰字）、一句灰字說明、粗體「選項」接計數「3／4 項・共 N／6000 字」，每個選項一個 `fieldset`（↑ ↓ 刪除靠右、名稱、說明＋(i)、「＋ 給予（選填）」按了才展開給予區），還沒加時是一顆「＋ 加上選項清單…」按鈕。
- 自訂種族的編輯視窗 `user-race-editor`（`user-content.js`，5a）：沿用自訂子職的欄位與 `.user-content-*`；名稱與生物類型同一列（`.user-content-name-row`），介紹欄在下面；「基本數值」是緊湊 `fieldset`（`.user-race-basics`：體型兩個勾選框＋灰字一句、速度與黑暗視覺各一行小型下拉）；特質沿用子職能力的淡底圓角 `details`（`.user-subclass-feature`，標題「名稱（3 級）」），內容是取得等級（窄）與名稱（寬）同一列、說明、跑團提示、給予、次數資源（只有固定／熟練加值與短休兩種）、跑團按鈕（沒有「幾級起出現」）。種族頁的特質段落和內建同樣式（`.class-feature-section`），介紹沿用 `.class-feature-tagline`，「給予：」一行與玩家選的下拉同子職；找不到作品時是 `.user-subclass-missing` 的一段。種族快選的第二列（`.character-features-picker__user-row`，`sheet-equipment.css`）：整列寬、上方細線，一格一個自創種族，平均撐滿整列；有一格放不下全名時加 `.is-short` 全部只顯示第一個字；沒有自創種族時不畫這一列。自創背景同樣放在背景快選的第二列。
- 自訂背景的編輯視窗 `user-background-editor`（`user-content.js`，第 8 步）：沿用自訂種族的欄位與 `.user-content-*`，沒有開頭那一句；名稱一列、介紹在下面；「屬性（選 3 項）」「熟練」「起源專長」是緊湊 `fieldset`（`.user-background-abilities`／`-proficiencies`／`-feat`）：屬性六個勾選框一列、技能兩個小型下拉、工具一個下拉（原生 `<optgroup>`：最上面「讓玩家選一種」，下面照工具分類），魔法學徒的「預設法術列表」一行用 `.user-content-line--inline`（標籤六個字，放不進 4.6em 的標籤欄）；「起始裝備」框是 (A) 欄位與同樣排法的「(B) 50 金幣」欄位標題（`.user-background-gold`）加兩行灰字。背景頁沿用內建的 `.background-guide-*`，玩家的文字段落加 `.user-background-page`／`.user-background-intro`（`overflow-wrap: anywhere`），最後一行去哪裡改是 `.user-background-edit-hint`；找不到作品時是 `.user-subclass-missing` 的一段。
- 背景快選第一列（內建 8 個，`--picker-columns: 8`）：照撐開後的實際寬度分三段（`data-label-fit`）——全名；放不下時這一列的字縮到 0.8rem（`small`）；還是放不下時全部只寫第一個字（`short`）。每格的 `title` 與 `aria-label` 一律全名。角色能力視窗實測：390 以上全名、375 縮小字、360 以下單字。背景不再在選擇列窄於 340px 時分成 3＋4 兩列（種族的 4＋5 照舊）。
- 自訂魔能祈喚、超魔法的編輯視窗 `user-class-option-editor`（`user-content.js`，4d）：沿用自訂子職的欄位與 `.user-content-*`；開頭一句說明與一行灰字種類；先決條件與給予法術是緊湊 `fieldset`（`.user-content-box.user-content-compact`，「契術師等級［▾］」「需要的祈喚［▾］」「法術［▾］」一行一個，施放方式兩個單選鈕同一行）；超魔法的「消耗［▾］點術法點」是小型下拉同一行（`.user-class-option-cost`）；給予、跑團提示、跑團按鈕同子職能力（按鈕只有分頁、名稱、骰式）。職業頁的自訂卡片沿用內建 `.feature-choice-card`（自訂卡的標題列可以換行：名稱最長 12 字，放不下時名稱折行、小標與超魔法的消耗換到下一行，不撐出卡片；內建卡不變），標題後接 `.content-user-tag`（「自創」，只在分享頁顯示）與 `--warning` 外框小標（`.user-subclass-option__tag`：「超過數量・不生效」「先決條件不符・不生效」），給予與法術一行是灰字粗體小字（`.user-grant-line`），超過數量的提醒照 `.user-subclass-options__warning`；清單標題旁的「已選 N／M」是灰字小字（`.feature-choice-count`，空的時不顯示）。跑團超魔法區的「使用」沿用「使用能力」的資源列（`.tabletop-action-resource-control`）。樣式在 `tabletop.css`。
- 「給予法術」區塊（`.user-content-spell-grants`，`user-content.js` 的 `createSpellGrantEditor()`，自訂專長、子職能力、種族特質共用，5b）：緊湊 `fieldset`，放在「給予」下面；施法屬性的三種與法術的「指定／玩家選」是一個一行的單選鈕（`.user-content-ticks--stack`），法表、學派是勾選框群（「任何／不限」和個別項目互斥）；每列一個淡底小框（`.user-content-spell-row`），第一行「取得」右邊是 32px 高的紅框文字「刪除」（手機也不放大）；指定的法術是 `.user-content-spell-picked`（粗體名稱、灰字環階、32px 的「更換」），按鈕開「選擇法術」視窗（`spellbook.js` 的 `openSpellChooser()`，variant `spellbook`，法術挑選清單的單選模式：搜尋＋環階下拉＋清單，沒有「只看已選」）。
- 專長列與職業頁的玩家選小下拉（`.user-feat-controls`）：標籤、下拉、「查看」同一高度（桌機 2rem、觸控 2.25rem）、同一字級、垂直置中；600px 以下每一項一行，標籤 5.2em、只有一個下拉時撐滿，「查看」接在同一行右邊。
- 異獸之友的「異獸夥伴」區塊（`.beast-companion`，`feat-ui.js`，樣式在 `sheet-spells.css`，5b）：專長方框裡玩家選的下拉下面一個淡底小框；標題用強調色小字，夥伴名字是虛線底線的文字按鈕（點了在原地展開資料卡，資料卡放在 `.beast-companion__card` 白底框裡，沿用 `spell-version__srd-body`），「換一隻」「解除」是 32px 高的小按鈕，提示是 `--warning` 邊框的一行。挑選視窗是「怪物資料」視窗的挑選模式（見下一條）。跑團「指揮夥伴」的說明下面用同一個區塊樣式（`.beast-companion--tabletop`）。
- 「怪物資料」查詢視窗 `bestiary-viewer`（`bestiary-viewer.js`，樣式在 `sheet-equipment.css` 魔法商店後面）：沿用商店的框（寬 48.5rem、高 90dvh 以內，≤520px 是 92dvh 的底部抽屜；標題下一行灰字數量 `.equipment-shop__balance`；標題列右邊 44px 圖示鈕：篩選漏斗、只看書籤 ☆／★、關閉，按下或有篩選時實色並帶 `.equipment-shop__badge` 數字），沒有底部按鈕列。搜尋框與排序、CR 下拉同高（2.5rem）。一般查詢（含分享頁）在搜尋列下面多一行 `--text-muted` 最小字級的提醒「🤫 好孩子玩家不會在跑團中偷看怪物的 HP 喲！」（`.bestiary-viewer__hint`，圖示 `aria-hidden`；挑選模式與嵌在原地的資料卡沒有）。篩選面板 `.bestiary-viewer__panel` 是搜尋列下面的淡底框，左邊灰字粗體標籤、右邊小按鈕群（按下是實色，同商店分類）。「篩選中：…　清除篩選」一行小字，條件用強調色粗體。清單依 CR 分組：組標題強調色粗體、右邊灰字小字「XP 50・23 隻」、下面一條細線；一列是魔法商店的整列按鈕（`.magic-shop__row`：名稱粗體、下一行灰字小字英文名；右邊「CR 1/4」粗體＋體型類型，窄螢幕放不下時換行），最右是 2.5rem 見方的無框 ☆（灰色；★ 用強調色；讀不懂書籤時半透明停用）；挑選模式換成小按鈕「選擇」，目前選的那一列淡底。挑選模式的條件說明 `.bestiary-viewer__banner` 是左邊 4px 強調色直線的淡底框。空狀態是粗體一行加說明；書籤讀不懂的提示用 `--warning` 一行框。資料卡 `bestiary-card`（寬 40rem）：標題下一行灰字英文名，標題列 ☆／★ 與關閉，沒有底部按鈕（挑選模式才有主色「選擇這隻」）；內容沿用 `spell-version__srd-body` 的 SRD 版資料卡，最下面細線上方一行灰字小字出處。資料卡裡的 `.bestiary-link`（法術、狀態、裝備、生物，樣式在 `tabletop.css`）是強調色、點狀底線的文字連結（滑過變實線），不是按鈕。
- 自訂生物（5c）在「怪物資料」：清單名稱後的「自創」是灰框灰字膠囊小標（`.bestiary-viewer__tag`）；篩選面板第一列「來源」三顆小按鈕（單選，樣式同類型列）。資料卡底部、出處上面的 `{名稱}` 提示（`.bestiary-card__token`）是虛線圓角框：灰字小字一句、名稱用 `code` 粗體，右邊 1.9rem 高的小按鈕「複製」（分享頁不畫）。篩選、書籤的數字徽章在這個視窗收在按鈕框裡（右上角內縮、1.1rem 高），窄螢幕不凸出去。
- 說明裡的 `{生物名稱}`（`.bestiary-name-link`，`bestiary-viewer.js` 的 `linkCreatureNames()`，樣式在 `tabletop.css`）：沿用原本文字的顏色與字級，粗體＋點狀底線，滑過變強調色、實線；不是按鈕外觀。
- 選項庫（`user-content.js`，21.37，照 UI 顧問的定稿 mockup；樣式在 `tabletop.css` 的 `.option-library-*`）：三級字重（400／600／800）、虛線整行的「＋新增」（`.option-library-add`：左邊粗體字、右邊灰字數量「2／3」，停用時淡框灰字）只用在選項庫，不改全站。總覽的選項庫組：官方庫是淡底細框小框（`.option-library-official-box`：名稱粗體、灰框小標「官方・契術師」`.option-library-badge`、右邊強調色小字「查看官方選項 ›」`.option-library-link`、下一行灰字數量），自創庫的列沿用 `.user-library-item`（第二欄 `.option-library-row__where` 可兩行，掛的位置找不到時紅字粗體一行＋灰字一行）。官方選項的唯讀視窗 `user-official-options`：每列一個細框 `details`，右邊灰字先決條件或消耗。編輯視窗 `user-option-library-editor`（寬 48rem）：沿用 `.user-content-*`；「掛在哪裡」是整列等寬的分段按鈕（`.option-library-segment`，按下是強調色底白字粗體，鎖住時其他格半透明）；等級表 `.option-library-table` 放在自己的捲動框（`.option-library-table-wrap`），第一欄 `position: sticky` 固定，空格的 placeholder 是沿用的值；選項是 `.user-subclass-feature` 的收合框（`.option-library-option`：標題列名稱、小標、灰字一行摘要，↑↓ 在右；出錯時紅框）。角色卡的庫：卡片沿用 `.feature-choice-card`，已勾的是白底（`--surface-strong`）、深框、左側 3px 強調線（`.option-library-card.is-checked`，蓋過全站已勾卡片的強調色淡底），「不生效」這類小標是警示色外框淡底（`.option-library-tag--warn`）、「可重複」是灰框小標；每一次一列是細框淡底（`.option-library-instance`）；介紹保留換行（`white-space: pre-line`）；種族頁、專長方框的區塊上面一條 2px 分隔線（`.option-library-attached`）。超過字數上限的提示框（官方庫自創選項、自創法術的舊作品）是 `.user-library-banner.option-library-over`：警示色左粗邊、粗體標題一行＋說明一行。跑團的庫區塊沿用超魔法區（`.tabletop-metamagic-option`、`.tabletop-action-resource-control`；「使用」手機也和消耗同一行、靠右、至少 6rem，說明不縮排），資源一列是淡底框：粗體名稱、一格一個勾選框、右邊灰字「剩 2／3」。超過數量時「已選 4／3」與清單下那句是 `--warning`（句首 ⚠）。卡片直接排在收合框裡（不多一層框）；重複選的每一次一列一行、列間虛線。編輯視窗名稱與簡稱同一列（簡稱 6rem，手機 6.5rem）、單選鈕 `accent-color` 同勾選框、「刪除這欄」是 `.user-content-delete`；手機的等級表欄寬：等級 5.5rem、數量 4rem、自訂欄 4.5rem、✕ 2.5rem。角色能力視窗頁籤超過 5 個時手機縮小左右留白（`.character-features-tabs--many`）。
- 自訂物品的編輯視窗 `user-item-editor`（`user-content.js`，6a）：沿用自訂魔能祈喚的欄位與 `.user-content-*`；最上面「種類」是「奇物、武器、護甲／盾牌、改造既有裝備」四個按鈕（兩欄，選中為強調色；編輯既有物品時只列種類），下面兩行灰字（說明、「儲存後無法變更種類。」）；稀有度在裝備數值之後；奇物的「使用方式」與魔法武器・護甲的「基本款」是緊湊 `fieldset`（方式三個單選鈕同一行、同調一個勾選框、重量小數字框接「磅（選填）」；基本款下拉分組、下面一行灰字基本款數值、傷害類型下拉）；效果是給予編輯器（標題「效果（選填）」、選單「＋ 新增效果」），跑團提示是共用元件。效果、次數與跑團設定收在同一個可展開區塊，編輯有設定的作品時展開。新武器・護甲（6b）的分類是 `.magic-item-segmented` 小按鈕群（`.user-item-segmented`），武器、護甲、「屬性設定」是緊湊 `fieldset`（攻擊方式兩個單選鈕、傷害兩個小下拉同一行、屬性九個勾選框可換行、屬性的錯誤在那一行下面）；選特殊而沒有熟練時的一行提示是 `--warning` 粗體小字（`.user-item-special-note`）。物品欄「自訂物品」視窗上方的「一般物品｜從資料庫選（N）」也是 `.magic-item-segmented`；「從資料庫選」每件一個淡底細框（`.inventory-library-item__label`：單選鈕、粗體名稱、下面一行灰字小字「奇物・非常見・需同調・0.5 磅」）。便條的捷徑「要讓它有魔法效果？到「自創房規資料庫」做 ›」與物品詳情的「到「自創房規資料庫」編輯 ›」是沒有框的灰字小字按鈕（`.inventory-user-item-shortcut__link`、`.user-item-detail__edit`，› 是強調色粗體，滑過加底線）。樣式在 `sheet-equipment.css`。
- 自訂物品的次數與施法（6c，`user-content.js` 的 `createItemChargeEditor()`，樣式 `tabletop.css` 的 `.user-item-pool*`、`.user-item-charge*`）：「次數」是緊湊 `fieldset`，最上面一個勾選框（不放欄名），勾了才展開欄位；恢復的四個單選鈕下面一行灰字隨選項換字；恢復量是直排單選鈕，停用的「擲骰」整列變淡、旁邊灰字小字說明。「施放法術」「其他用法」的每一列沿用給予法術的淡底細框列（`.user-content-spell-row`，「刪除」在右下）；「可以多花…」與「一次最多花…」縮排在「每次」下面（`.user-item-charge__upcast`），只在需要時出現。一組下拉（擲骰的三個、固定 DC 與攻擊的兩個，`.user-item-charge__group`）整組換行、不從中間斷開，520px 以下一律換到下一行並縮排；長句用 `.user-item-charge__nowrap` 分段換行。
- 分享頁的物品視窗（6c 修正）：「持有」標記行正下方一行灰字「數量 2・位置：身上」（`.inventory-holding__amount`），一般物品的說明是灰字段落（`.inventory-holding__desc`，保留換行）；底部只有一顆一般樣式（`--secondary`）的「關閉」，占滿整排（`sheet-equipment.css`：按鈕列只有一顆時改單欄格線）。
- 自訂生物的編輯視窗 `user-creature-editor`（`user-content.js`，5c，樣式在 `tabletop.css` 的 `.user-creature-*`）：寬 74rem。桌機兩欄（欄位 1fr、預覽 0.92fr）：右邊預覽 `.user-creature-preview` 是淡底圓角框，`position: sticky` 黏在視窗內容的上方、自己捲動，標題列粗體名稱＋灰字「預覽・儲存後才會出現在怪物資料」，下面是 `spell-version__srd-body` 的資料卡（連結不能點）；點開條目時那一段淡強調色底加 2px 強調色外框（`.user-creature-preview__focus`）。≤767px 一欄，上方兩格等寬切換「編輯｜預覽」（`.user-creature-editor__tabs`，按下是淡強調色底、強調色粗體），一次只顯示一邊。欄位沿用 `.user-content-*` 與 `fieldset.user-content-box`（基本、數值與速度、屬性與技能、防禦、感官與語言）：同一行的欄位用 `.user-creature-grid`（名稱 3 欄、體型類型陣營 CR 4 欄、速度 5 欄、屬性 6 欄；手機名稱一欄、其他 2 或 3 欄），框頂端對齊、小字在框下面、數字框靠左（屬性置中）；「經驗值／熟練加值」是虛線框的唯讀數字。防禦與語言是一行「標籤｜小標籤群＋『選擇…』」（小標籤是灰框膠囊，後面一個 ×），「選擇…」開勾選清單小視窗 `user-creature-pick`。條目沿用子職能力的 `details`（`.user-subclass-feature.user-creature-entry`）：標題列是「名稱 灰字種類・次數｜↑↓刪除」，收合時下面一行灰字小字的成品句子（最多兩行，展開時藏起來）；內容是名稱＋使用次數同一行、種類切換（`.user-creature-kinds`，相連的小按鈕群，按下淡強調色底）、該種類的欄位。傷害、技能、感官、多重攻擊是一列一個的 `.user-creature-row`（下拉、數字框、灰字「平均 7」、紅框文字「刪除」）。「傳奇動作、巢穴（選填）」是可收合的框；巢穴動作與區域效應每項一個細框。改名提醒是欄位下面一行紅字粗體小字（`.user-creature-warn`）；從怪物資料複製後上方一個資訊色的 `.user-library-banner--info`。說明欄位的 (i) 只有「生物名稱」一組（一句說明＋「從怪物資料挑…」小按鈕，其他作品的 (i) 也在最後多這一組）。
- 獨占一整列的選單按鈕（`.utility-menu__button--wide`）：「角色資料」最下面的「自創房規資料庫」、「參考與教學」第一排「認識角卡｜初次遊玩」下面的「冒險者聯盟規則」，其他按鈕照兩欄。
- 「自創房規資料庫」總覽 `user-library-overview`（`user-content.js`，入口是選單「角色資料」區最下面的 `#user-library-btn`，樣式在 `tabletop.css` 的 `.user-library-*`）：開頭可選作品類型或搜尋名稱，備份與儲存說明收在清單下方，儲存專長、職業或物品時在分類前顯示作品名稱與角色卡入口；每一類一個 `details` 框 `.user-library-kind`（▸ 沿用全站 `details > summary`，標題粗體種類名稱接灰字數量「3 個（上限 30）」）；專長每筆 `.user-library-item` 是一個淡底圓角框，桌機四欄固定寬「名稱（粗體，太長用省略號）｜類別（灰字）｜這個角色：使用中（粗體小字，沒用到空白）｜編輯（不換行，靠右）」，各列對齊；≤520px 左邊兩行（名稱＋類別；狀態，沒有就不佔行），「編輯」在右邊垂直置中；框底「＋新增自創專長」（`.user-content-add`）。自創法術每筆 `.user-library-item--spell`：桌機三欄「名稱（粗體）／環階・職業清單（灰字小字，可換行）兩行｜這個角色：…（小字，可換行；只有額外法術（舊資料）時灰字 `.user-library-item__usage--legacy`）｜編輯」；≤520px 名稱、環階・職業、狀態三行，「編輯」靠右；框底「＋新增自創法術」。自訂子職每筆同專長的四欄（類別換成所屬職業），框底「＋新增自創子職」接灰字「同一職業最多 6 個。」。自訂生物每筆照自創法術的排法（`.user-library-item--spell`）：「名稱（粗體）／CR 1/2・中型野獸（灰字小字）｜這個角色：異獸夥伴｜編輯」，數量寫「1 隻（上限 8）」，和怪物資料同名時下面一行紅字（`.user-creature-shadowed`）；框底「＋新增自創生物」接灰字一句 `{名稱}` 的用法。自創法術的編輯視窗沿用 `action-editor` 變體，原本「角色卡與準備名額」那一區換成職業清單 `.tabletop-custom-spell-classes`（淡底框、標題「職業清單（至少勾一個）」、8 個勾選框桌機 4 欄／≤480px 2 欄、「全選」「全不選」小按鈕、一行灰字說明；沒勾時框變紅 `aria-invalid`，錯誤寫在視窗底部的錯誤行），最下面「刪除這個法術」（`.user-content-delete`）。還沒實作或不認得的種類 `.user-library-item--raw` 只有名稱，框裡上方一行灰字說明。底部用 AppDialog 的按鈕列：「從 JSON 檔加入」靠左、「關閉」靠右，都是次要外觀（窄螢幕兩個等寬）。點背景不關閉；初始焦點是內容裡第一個可以按的元素。「從 JSON 檔加入」的結果 `user-library-merge` 疊在總覽上面：粗體「加入了這些作品：」接圓點清單（每項後面灰字小字類別，另存成新名稱的寫「原名 → 另存成 **新名**」，下面一行灰字說明），再一行略過幾個，最後灰字「目前的角色沒有改變…」；失敗是一般的訊息視窗（`showMessage`）。內容庫讀不懂時「從 JSON 檔加入」用 AppDialog 的 `dialog.setActionDisabled(index, disabled)` 即時停用。
- 自創子職的「施法能力」（兼職 B2，`user-content.js` 的 `openSubclassEditor()`，樣式 `tabletop.css` 的 `.user-subclass-casting*`）：照 6c「次數」的緊湊 `fieldset`，勾選框一行、下面一行灰字，勾了才展開。提示框 `.user-subclass-casting__tip` 是中性的：淡底（`--surface-soft`）、細框、左側 3px `--border-strong`，粗體（600）標題一行＋灰字（400、`--text-muted`）一段＋一顆「＋新增」按鈕，不用警示黃。法術清單與施法屬性各一行（`compactLine`，下拉最寬 14rem、單選同一行），說明在控制項下一行灰字。每級數字表沿用選項庫的 `.option-library-table` 與捲動框（等級欄固定），兩層表頭（「法術位（自動計算）」跨四欄），數字格 4rem 置中、法術位格是純文字灰字置中、沒有框；停用的戲法格灰底（`--disabled-bg`）不降透明度。表格的錯誤只標格子紅框，訊息統一列在表格正下方（`.user-subclass-casting__messages`，一行一則、開頭帶等級）。取消勾選時的警示是 `--warning`、600、`role="status"`（句首 ⚠），上面那行「設定會一併移除」照灰字；停用的範本按鈕下一行灰字說原因（`aria-describedby`）。手機欄寬：等級 2.5rem、數字格 3.25rem、法術位 2.25rem。資料庫總覽的子職列（`.user-library-item--subclass`）各寬度都是名稱、職業、使用中三行，「編輯」在右側垂直置中。準備法術視窗標題下的子職說明是灰字一行（`.spell-prepared-caster-note`），找不到自創子職時法術頁的說明換成 `.user-subclass-missing` 的樣子。
- 自訂內容庫（`user-content.js`、`index.html`，樣式在 `tabletop.css` 的 `.user-library-*`）：總覽與編輯視窗最上面的提示框 `.user-library-banner`（內容庫讀不懂時黃框 `--warning-soft`／`--warning-border`，標題一行粗體「⚠ …」加一段說明，總覽的「編輯」「＋新增」「從 JSON 檔加入」與編輯視窗的儲存、刪除停用；其他分頁存過或刪了正在編輯的那一筆時改成中性灰框 `.user-library-banner--info`「ⓘ …」）。儲存時發現衝突另開 `requestDecision`：「放棄我的修改」（次要）與「覆蓋」（`--danger`；刪除的情況是「存回去」主色），✕ 回到編輯。匯入確認視窗 `user-library-import`：開頭一段說明，依類別一組一組列出（`.user-library-group`：粗體小標「專長（2）」＋圓點清單），「會換成檔案裡的版本」另成一組、小標下多一行灰字說明、每項後面標類別；最後是黃底的備份框 `.user-library-backup`：一句說明，下面同一行「先匯出目前的備份」（次要按鈕、寬度照內容）與「我不需要備份」勾選框，匯出成功後勾選框換成綠字「✓ 已匯出備份」；按鈕列「取消」（初始焦點）與「確認匯入」（`--danger`，用 AppDialog 的 `confirmDisabled` 一開始停用，內容以 `dialog.setConfirmDisabled()` 打開）。窄螢幕照共用的底部抽屜。清除紀錄視窗的「同時刪除自創房規資料庫」是說明文字下方的虛線框 `.user-library-clear`：勾選框一行加一行灰字小字。
- 捲動按鈕（`#scroll-buttons`）在視窗開著時移到最上層視窗內容區的右下角，見 [scroll-to-top.js](scroll-to-top.js)；背景 inert 鎖定一律排除 `#scroll-buttons`。
- 關閉前要確認的視窗（例如有未儲存修改的編輯視窗）傳 `confirmClose()`：✕、取消、Esc、點背景都先呼叫它，回傳 false 就留在視窗；確認按鈕與 `dialog.close()` 不經過它。
- 確認按鈕要等內容裡的條件達成才能按時（例如匯入確認要先備份或勾選）傳 `confirmDisabled: true`，內容用 `renderContent(body, dialog)` 拿到的 `dialog.setConfirmDisabled(false)` 打開。自訂按鈕（`actions`）的停用狀態寫在 `actions[i].disabled`：按鈕的 `resolve` 跑完後會重讀（生命骰視窗就是直接改它），要立刻套用時用 `dialog.setActionDisabled(index, disabled)`（有按鈕正在處理時只記下，處理完再套用；`renderContent` 第一次執行時按鈕列還沒建好，要靠初始值）。
- 內容本身就是選項的視窗寫法（`renderContent(body, dialog)` 以 `dialog.close(value)` 結束），以 [index.html](index.html) 的 `copyShareUrl()` 為例。
- 開啟動畫只給「畫面上原本沒有視窗」時開的那一個（`data-entering`）：背景遮罩淡入；寬度 >520px 從 85% 放大成視窗（200ms），≤520px 的底部抽屜從畫面底部滑上（280ms）。疊在上面的視窗、關掉前一個接著開的下一步視窗（例如分享第一步接第二步）直接出現，背景遮罩不閃。關閉沒有動畫。開了減少動態效果時不播。初始焦點是文字輸入框時，等動畫結束才放游標，手機鍵盤不和動畫同時升起。導覽的法術預覽視窗開啟後馬上要量位置，所以不播。
- 休息視窗「休息後可以改選」的選項（內建的狩獵目標、自訂子職的單選組共用 `tabletop-resources.js` 的 `restOption()`，樣式在 `tabletop-hud.css`）：勾選框＋粗體名稱，說明緊接在名稱下面（間距約 2px、對齊名稱文字而不是勾選框、小一號的 `--text-muted` 一般字重），名稱與說明整塊是同一個 label（點說明也會勾；無障礙名稱只有選項名稱，說明接 `aria-describedby`）；有說明時不靠 44px 的最小高度撐高，選項之間的距離是 fieldset 的 gap（約 10px）。
- 從視窗內開啟另一個視窗時（例如準備法術視窗開啟「職業特性表」），背景視窗暫用 `--z-character-features`，讓後開的角色能力視窗在上方，並保留技能／野獸及法術詳情浮層；關閉後恢復原層級，背景視窗的草稿與篩選不變。

### 角色能力視窗的選擇列

- 頁籤列下方、延伸到關閉鈕下方的一排（`#character-features-picker`）：「職業」頁籤是十二個職業圖示（窄螢幕 6＋6 兩列；亮的是正在看的職業，角色擁有的右下角一個標記（起始職業五角星、兼職圓點），見下方「兼職」），「背景」「種族」是文字快選（亮的是正在看的，角色目前的那一格右下角同樣一個圓點；看別的時標題下一行右邊是「選擇／更換背景：〇〇」，沿用職業的 `.class-view-row` 與強調色按鈕），「特性」頁籤是等級跳轉列（`.character-features-picker__group--level`，`1–4`、`5–10`、`11–16`、`17–20`、`子職` 五格等寬、只有文字）。共用 `.character-features-picker__option` 的格子外觀：選中的選項（`aria-pressed`）、跳轉列的目前區段（`aria-current="location"`）與開著的「子職」篩選（`aria-pressed`）都是 `--accent-soft` 底加底部 3px `--accent` 線；停用的格子半透明。跳轉列高度和文字快選相同（至少 2.75rem），不高於職業圖示列，手機寬度每格約 70px 寬。

### 網站版｜SRD 版

- 法術詳情、野獸資料卡與職業頁共用同一套文字頁籤（`.spell-version__tabs`，樣式在 `tabletop.css`，外觀參照擲骰視窗的「總和｜紀錄」），SRD 版頁尾以 `.spell-version__attribution` 註明「譯自 SRD 5.2.1（CC BY 4.0）」。
- 職業頁的開關放在「職業」「特性」頁籤標題列（職業圖示＋中文名＋英文名）的最右側、標題下方分隔線之上；窄螢幕放不下時自成一行，仍靠右。沒有 SRD 譯文的職業不顯示，標題列版面不變。附錄頁籤（「超魔」「魔祈」）最上方也有同一種標題列，開關的位置與行為相同；SRD 版的附錄是 `.class-srd-appendix`，小節名用 `.class-srd-heading`、各選項名用 `.class-srd-subheading`。SRD 版沿用網站版職業頁的表格、清單與能力段落樣式；原文框起來的補充（側欄）是 `.class-srd-sidebar`：淡底、細框加左側粗線的區塊，放在所屬能力內文的最後，四種外觀都讀 `--surface-soft`、`--border`、`--border-strong`。

### 兼職

- 開關：工具選單「設定」區的「開放兼職」（一般的 `.utility-menu__setting` 開關，見上方工具選單；C3 起取代「特性」頁籤標題列的文字按鈕）。
- 數值頁職業卡片的兼職區塊（`sheet-basic.css` 的 `.multiclass-*`）：每一組與最下一列都用和「職業｜等級」同一組欄寬（`minmax(0, 1fr) max(7.5rem, 35%)`），欄線對齊；組和組之間的分隔線同子職列（經典淡藍灰、暖紙 `--border`），不另加卡片或底色。下拉字重 800 同起始職業。「兼職 ›」「等級 ›」：認得的職業是和「職業 ›」同樣的標題按鈕（`--accent-strong`），待選、找不到的職業是一般灰色欄位標籤；「移除」是 `--text-muted`、600、沒有框的文字按鈕，在「兼職 ›」那一行左欄右端，懸停（有滑鼠時）與聚焦才加底線，不用 `--danger`（危險樣式只在確認視窗）。最下一列左欄是小標題「兼職」（同欄位標籤）下的「新增職業」：一般的實線框按鈕、置中粗體字，停用照全站按鈕的停用樣子。總等級是自動算出的數字（`--auto-value`、800、置中），點了開計算浮層。說明與停用原因是 `--text-muted` 的 `--fs-sm` 灰字。360px 以下照職業卡片改成一欄。
- 數值頁最上面一框與收合（C3，使用者 12-02 擴充）：角色名稱／陣營、職業／等級、背景／種族三列在同一個外框（`.basic-identity-box`，外觀就是 `.mini-stat-card`），框裡三張卡片拿掉框、底色與內距，列和列之間一條分隔線（經典淡藍灰、暖紙 `--border`），三列欄線照舊對齊。右上角的小箭頭（`.basic-overview-toggle`，14px 的 SVG 折角，按鈕 24×19px 和「陣營」同一行同高，`::before` 把點擊範圍往外擴到約 36×33px；`--text-muted`，懸停 `--text`，沒有框；「陣營」標題右邊留 2rem）；收合時轉 180°。收合後每列的標題是兩個詞中間灰色「／」（`.basic-summary__head`；「職業」「等級」「背景」「種族」是標題按鈕，「角色名稱」「陣營」是一般標籤），下面一行文字（`.basic-summary__text`：0.9rem、800、`--text`，只比標題大一點；每一段 `inline-block`，在「／」後面換行），第一列右邊留 2rem 給箭頭。子職附帶的選項（地貌）收合時留著，上面一行小標題用 `::before` 的 `attr(data-collapsed-label)`（同欄位標籤的灰色小字）；展開時這類選項整行寬（`flex-basis: 100%`），接在子職下面。
- 角色能力視窗標題下的一行（`sheet-equipment.css` 的 `.class-view-row`，`class-features-ui.js` 的 `renderClassViewRows()`）：在標題雙底線上面（有這一行時標題自己的底線拿掉、畫在這一行下面）；左邊「子職：」（`--text-muted` 700）接子職名稱（`--text-body` 800），右邊按鈕 `margin-left: auto` 靠右、放不下時換行仍靠右；文字、下拉、按鈕都是 36px（2.25rem）高。按鈕是一般按鈕（`.class-view-row__button`，`--fs-sm` 800），「選擇職業」「更換職業」「兼職」字用 `--accent-strong`（停用時照全站停用色）；停用原因是下一行靠右的灰色小字（`.class-view-row__note`）。子職下拉（`.class-view-row__select`）保留原生箭頭，寬度由 JS 量選著那一項的文字寬度（加左右內距與箭頭 1.6rem），`max-width: 100%`、過長截字。看別的職業時只有文字的內容（`.class-view-output`）和起始職業的內容同樣式；查看高等級特性的分隔線是兩側虛線（`--border-strong`）中間灰色粗體小字（`.class-view-divider`）。職業圖示右下角的「角色擁有」標記（`.character-features-picker__owned`）同一塊 `--accent`：起始職業是 11px 的五角星（`data-owned-kind="starting"`，`clip-path: polygon(…)` 剪出來），兼職是 8px 的圓點（`data-owned-kind="multiclass"`）。
- 「特性」頁籤的職業頁籤列（兼職 C3-a，`.character-features-picker__group--class-tabs`，`role="tablist"`）：在等級列上面、間距 0.45rem，外觀同等級列的格子（細框、格間細線、淡底，高度至少 2.75rem，`--picker-columns` 是職業數、平均分寬）；每格一行「職業名 等級」（名稱 800、等級 600 `--text-muted`），選中（`aria-selected="true"`）是 `--accent-soft` 底加底部 3px `--accent` 線、等級字 `--accent-strong`。`data-label-fit`（JS 量寬度）整列切換三段名稱：`full`／`medium`／`narrow`，`scroll` 時每格最小 3.5rem、只有這一列橫向捲動。兼職職業的「特性」容器（`.class-features-extra`）與高等級文字（`.class-features-extra-high`）和 `#classFeatures`、`#classFeaturesHigh` 同樣式（「補齊職業選項」視窗借走時也一樣）。
- 兼職表格（`dialogs.css` 的 `.multiclass-add*`；兼職視窗 variant `multiclass-add` 與角色已兼職的職業在「職業」頁網站版顯示的同一份）：兩張表照職業頁的同一套樣式（使用者 12-02）——「兼職的核心創角資訊」是 `.class-core-profile-table`（base.css 的規則加上 `.multiclass-add` 範圍），職業特性表就是職業頁那一張 `.class-feature-table`（`class-features-ui.js` 的 `buildClassLevelTableSection()` 只留到那個職業的職業等級；拿掉熟練加值欄時加 `.class-feature-table--no-proficiency`，職業特性變成第二欄、靠左）；起始職業的角色表格（`.class-character-table`）用同一張表與職業頁「職業」頁籤的區塊標題、分隔線；區塊是 `section`，小標題同職業頁「職業」頁籤的區塊標題（`--fs-lg`），區塊之間一條分隔線。兼職視窗多開頭一句與屬性 13 提醒（`--warning` 框的淡底一段），施法職業的備註是灰色小字。
- 職業特性表（`.class-feature-table`，`base.css`）：手機一行到底、在 `.class-feature-table-wrap` 裡左右滑；視窗 720px 以上時職業特性那一欄（拿掉熟練加值欄的兼職表是第二欄）可以在「、」「，」後面換行（`word-break: keep-all`），格子左右內距收到 0.34rem，整張表放進框裡、不用左右捲（1280 寬實測十二個職業 1～20 級都放得下）；表頭維持一行。角色的表格、兼職表格是從職業頁搬出來的段落，在 `.output` 裡另設 `white-space: normal`，不把原始碼的換行畫成空行。

### Toast

- `--z-toast` 高於網站視窗與導覽層級，位置在畫面下方。一般擲骰結果 toast 顯示 3.6 秒。背景 inert 鎖定一律排除 `#app-toast`，導覽的 capture handler 也放行 toast。
- 提示本體接收點擊／觸控，事件不傳到頁面的委派操作；堆疊空白區可穿透。
- 可向左或向右滑除（桌機以滑鼠拖曳），未達距離則回到原位。觸控另看放手時的速度：夠快的甩動只要短距離就滑除，往回甩則保留；滑鼠拖曳只看距離。按住時暫停倒數，放開、手勢取消或失去 pointer capture 時接續剩餘時間。不提供關閉按鈕。
- Toast 的滑除寫在 `app-dialog.js`，與分頁滑動換頁（[page-swipe.js](page-swipe.js)）是兩套各自獨立的手勢，不互相當範本。

### 跑團 HP 數字動畫

- 跑團「目前 HP」與「臨時 HP」被受傷、治療、復原上一筆，以及法術、動作、物品的回復／臨時 HP 按鈕改變時，數字從畫面上的舊值一格一格數到新值：約 0.3 秒起跳、變化越大越久（開根號），最多 1 秒，ease-out（開頭快、接近目標變慢）。減少的數字帶 `--danger`、增加的帶 `--success`，數完後 0.45 秒淡回原色。動畫中途再按一次，從畫面上目前的數字接著跑到新目標。
- 載入、匯入、分享頁、休息、直接填數字（含臨時 HP 欄）與角色卡改 HP 時直接顯示，並停掉進行中的動畫；開了減少動態效果、或分頁在背景時也直接顯示。
- 動畫只是畫面：狀態與存檔在按下當下就是新值；`#tabletop-current-hp`／`#tabletop-temporary-hp` 的文字立刻是新值，動畫期間視覺隱藏，看得到的是緊接在後的 `aria-hidden` 數字層（`.tabletop-hp-tween`，`tabletop-mode.js` 的 `renderHpNumber()`、樣式在 `tabletop-hud.css`）。

### 跑團的暫時狀態（荒野形態）

- 一件事一個名字、一種樣子（5e，規劃 21.31）：總覽一張狀態卡（小標、標題、右上次數、主按鈕一顆），其他分頁是同一條狀態列（`.druid-strip`：🐾、和總覽卡小標相同的「荒野形態・」、名稱、次數、同一個按鈕字），按鈕字和總覽卡相同；法術頁只在狀態列裡多一行提示，不換成警示樣式。
- `#tabletop-state-overview` 接在荒野形態後面。點開關狀態卡的標題可收合，收合後的標題按鈕集中在卡片上方橫排，空間不足時換行。已啟用的狀態在技能、行動、法術頁顯示同名狀態列。狀態列的標題是「狂暴中」這類原名加「中」時只顯示標題，其餘用「小標・標題」（如「龍族之翼・龍翼展開中」）。變形術總覽卡用可換行的定義清單呈現臨時 HP、AC、速度、被動察覺，從「查看資料卡」開啟生物視窗。
- 次數全站一種表示：「剩 2／3」＋小方框，打勾＝用掉（`.druid-uses`，跟法術位與資源頁的勾選框同一個意思）。
- 暫時改變的數值（荒野形態、樹膚術、大步奔行、法師護甲）：數字用 `--success` 綠字，不在數字後面接括號；來源寫在數值下面一行小字（`.tabletop-stat-effect-note`，開頭粗體「綠字」，句型一律「綠字＝巨海馬的數值（…）」，技能頁也是），那一格用 `aria-describedby` 指到這一行。魔法物品的永久加值照舊在數值旁寫物品名稱。
- 開關狀態改變的總覽或技能數字用綠字，並按每個來源狀態在數值說明區各寫一句，讓讀屏可以在受影響的數值上讀到原因。
- 速度格兩種以上一種一行（`.tabletop-speed-line`，`white-space: nowrap`、置中，字級 `clamp()` 跟著視窗寬，三種以上再小一點），括號說明換到下一行小字。
- 資源列的多種用法：標題＋右邊時機小字，下面每種用法一個淺框（名稱、限制小字、「已用」勾選、按鈕三欄；`.druid-resource-line`），說明不加粗。
- 說明句子裡的骰子用 `.tabletop-dice-expression`（同喝藥水說明），不另放一顆重複的按鈕。

### 收合

收合區塊使用原生 details／summary 或既有箭頭按鈕，沿用主題 tokens 與鍵盤操作；需要跨次記憶時使用對應的偏好 key，否則只保留於當次畫面；資料歸屬與儲存入口見 [DATA-COMPATIBILITY.md](docs/DATA-COMPATIBILITY.md)。

### 缺項提示與跳轉

- 角色卡與跑團總覽的職業缺項提示是整框可點的原生按鈕，保留警示色與具體缺項說明，右側標示「前往」。背景／種族下方的提醒區同樣適用，例如「魔法學徒法術尚未選完」。法術頁「準備法術」下方的缺項警示也是整框按鈕，「前往選擇」是靠右下的緊密小方框（`float`）：排得下就和文字同一行，排不下才換到下一行；警示框保留外框，按鈕本身不加框。
- 跳轉沿用 `onboardingTour.jumpToTarget()`：返回角色卡，開啟對應能力頁籤或表單，展開清單並聚焦未選項目；角色能力視窗內的目標捲至中央，避免高亮外框被裁切。以 `onboarding-jump-target` 短暫發亮 1.8 秒，減少動態效果時改為靜態外框。技能缺項例外（`keepHighlight`）：改用靜態外框 `onboarding-jump-target-held`，並在區塊標題下方加一列提示 `jump-held-hint`（外框圖例、「來源：再選 N 項」、✕ 關閉；沒有標示時這一列不存在）；改了技能的熟練或專精勾選就重新檢查，補滿才清掉，換分頁、再按一次「前往」或按 ✕ 也清掉。多勾的提醒沿用同一套標示，提示列文字改成「技能熟練：多勾 N 項」。有多個高亮目標時捲到畫面上最高的那個（技能在窄螢幕分左右兩欄，DOM 順序不是由上到下）。同一選擇有多個格子時全部可選的格子一起發亮（停用的不亮）；從長清單選幾項（超魔法、魔能祈喚）時改亮清單標題，焦點仍在第一個未選項目。跳轉本身不變更角色選擇。
- PDF 前置檢查列出同類提醒，但只提醒、不阻擋輸出。

### 提醒的隱藏

- **手動管理法術提醒**（`.manual-spell-source-hint`）只出現在角色概要大卡片底部、角色卡法術頁的施法數值下方，以及跑團施法摘要下方。亮色使用鮮紅 `#e00000`，暗色使用 `--warning`。末尾「隱藏提醒」是稍異色的行內底線文字，移除按鈕外框、底色與最小尺寸，保留鍵盤操作；任一處按下即隱藏本分頁全部提醒，重新載入後恢復。
- **角色選項缺項警告**：職業、等級、背景與種族都選好後才列出職業缺項，清單在數值頁最上面一框的下面。「隱藏警告」只在有待補選項時出現，在那一框的上方、靠右（`.basic-identity-tools`，自己一列；沒有警告時這一列不佔位），使用 `--warning` 底線粗體小字。按下後警告與按鈕一起隱藏，焦點回到種族選單；當頁後續更改角色選項也不恢復，重新載入後再顯示。不影響 PDF 補填檢查。
- 兩者的隱藏狀態都只留在記憶體。
- **角色能力視窗的入口**：數值頁的職業、等級、背景、種族標題是按鈕，用 `--accent-strong` 字色加「›」（`.field-details-arrow`），滑鼠移上去加底線；不能點的標題（角色名稱、陣營）維持 `--text-muted`，靠顏色區分，不用圓框 i。第一次自動打開視窗後的提示用導覽的單張提示（`onboardingTour.showTip()`，`data-tour-kind="tip"`）：遮罩一次亮四個標題（導覽最多兩處，所以另有第 3、4 個亮框），卡片只有一句話和「知道了」，放在最後一個標題下方、不蓋住標題，沒有進度、上一步與略過；不換頁、不捲回頂端，收起後焦點回到原位。

### 說明圖示

- 「點開看說明」的入口一律用圓框 i（`.info-icon`，樣式在 `base.css`）：CSS 畫的圓框，顏色讀 `currentColor`、大小用 `em` 跟著所在文字，四種外觀不另外調色。不用 emoji（ℹ️）、問號或其他字元，也不另寫一套圓圈樣式。
- 圖示放在可點元素（按鈕或 `role="button"`）裡面、接在文字後，加 `aria-hidden="true"`；整段文字連圖示都可點，說明用途的文字寫在可點元素的 `aria-label`。句子中間提到圖示本身時加 `.info-icon--inline`。
- 現有位置：數值頁「職業／等級／背景／種族」標籤、法術頁「法術入門」、快速創角的問句說明（`conceptHelp()`）、跑團「英雄激勵」（`.tabletop-resource-help`，文字與圖示同一顆按鈕，可點範圍上下撐到整列高）。
- 魔法物品的 ✦ 是「這個數值被物品影響」的標記，不是說明圖示，維持原樣。
- 優勢與劣勢的圓框 A／D 也用 `.info-icon` 畫圓框（字母換成 A 或 D），不另寫圓圈樣式；它是獨立的按鈕，接在文字後（見上方表格）。

### 徒手攻擊來源

裝備頁主手、副手、護甲三格下方一整行（`.unarmed-source-row`，`grid-column: 1 / -1`，兩手共用；放在主手欄下面會讓三格對不齊）：粗體「徒手攻擊來源」＋原生下拉（`.unarmed-source-picker`，最寬 28rem，標籤不換行），只有兩種以上的徒手攻擊時出現；選的來源不在時下面一行 `--danger` 小字「目前改用：…」（`.unarmed-source-missing`）。裝備摘要的傷害按鈕（`.weapon-damage-type-link`）開的「徒手攻擊」視窗（`.unarmed-source-dialog`）先放同樣的「來源［下拉］」，武僧再接傷害類型下拉；跑團「更換武器」視窗在那一手的下拉下方放同一行（`.tabletop-weapon-switch__unarmed`）。樣式在 `sheet-equipment.css`。

### 規則連結

一般角色卡的法術名稱、能力內法術、武器規則與武器自動計算欄位採實線底線連結，保留原字色與操作；以 `html[data-view-mode]` 區分，跑團模式沿用原樣式。

職業（含表格、超魔與魔祈）、種族與專長說明中的優勢、劣勢、抗性、藉機攻擊及 18 項技能引用（含既有別名）使用行內底線按鈕，保留原字級、字色與換行，支援鍵盤開啟既有可拖曳的技能說明浮窗。技能、抗性與藉機攻擊引用由來源的 `skillTip()` 明確標記，不以同名文字自動判定；專長在內容檔（`content/srd/feats/`）的效果內文以 `[[優勢]]` 等明確標記優勢、劣勢、藉機攻擊與技能，冒號前的小標不連結；一般敘述、動詞及能力名稱（如察覺訊息、自然精魂、自然恢復、運動健將）保持純文字。大標題與粗體小標題不放規則連結；優勢／劣勢的自動連結略過標題元素及以冒號結尾的粗體標籤，內文的粗體重點仍可連結。內容集中於 `rule-tips.js`；只轉換顯示文字，原生選單與既有法術連結保留各自操作。

狀態引用使用固定 `data-condition` key（對應 `condition.js`），以 `.condition-tip` 行內底線按鈕開啟既有說明浮窗；說明直接讀取狀態的中英文名稱與完整 effects，不另存平行規則。職業／種族／專長只在已確認的規則內文以 `[[狀態名稱]]` 明確標記。能力名稱、小標題、法術名稱及一般敘述不自動轉換；別名可保留原文顯示，但仍指定同一狀態 key。支援點擊、觸控、Enter／Space、關閉與 Escape 返回來源焦點；Escape 先關閉狀態說明，保留父視窗。長內容可捲動，標題可拖曳。

