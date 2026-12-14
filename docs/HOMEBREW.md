# 自創房規的擴充邊界

本文件說明自創作品如何接入既有角色與規則系統，以及修改時容易忽略的資料關係。作者決定哪些內容需要自動化的產品意圖見 [BEHAVIOR.md](../BEHAVIOR.md)；儲存、版本、匯入及分享相容見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)，共用計算見 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 先找到既有入口

[user-content.js](../user-content.js) 組合各模組，對外維持 `UserContent`。先沿同類作品追到正規化、編輯和掛載入口。欄位與限制以實作為準。

自創作品內部以工廠函式接收所需的相依，對照檔頭參數與檔尾回傳值即可追查跨檔呼叫。角色與目錄會在使用時互相查詢，`getCharacterClasses()`、`getCatalogs()` 等須等組裝完成才能呼叫。換庫或還原會替換 `session` 內的物件，取用當下才讀取 `session.state` 與角色選擇，避免保留舊參照。

| 要修改的部分 | 可沿用的入口 |
| --- | --- |
| 種類、永久 ID 與限制 | [種類及限制](../user-content-kinds.js)、[產生作品 ID](../user-content-ids.js)。 |
| 版本與驗證 | 版本轉換在 `user-content.js` 的 `UserLibraryFormat`。[整庫驗證](../user-content-validate-library.js) 的 `inspectLibrary()` 將資料送入各類 `normalize…()`，其餘驗證見 `user-content-validate-*.js`。 |
| 編輯與儲存 | [總覽](../user-content-overview.js) 的 `openLibraryOverview()` 分派到各類 `user-content-editor-*.js`、[主職](../user-class-editor.js) 或[法術](../tabletop-custom-spells.js)。[作品寫入](../user-content-writes.js) 與匯入共用 `user-content.js` 的 `writeLibrary()`。 |
| 給予、提示與給予法術 | [給予](../user-content-editor-grants.js)、[動作與提示](../user-content-editor-actions.js)、[法術欄位](../user-content-editor-spells.js)。先看同類作品如何傳入適用範圍。 |
| 合併、備份與分享 | [合併規劃與引用重寫](../user-content-merge.js)、[備份與分享相依裁切](../user-content-backup.js)。 |
| 掛載與角色套用 | [目錄](../user-content-character-catalogs.js) 的 `attach()`、[職業能力](../user-content-character-classes.js)、[選項庫](../user-content-character-options.js)、[效果與法術來源](../user-content-character-effects.js)。計算仍由 `character-rules.js` 和 `spell-sources.js` 彙整。 |
| 作者文字 | [骰式與數值填空](../user-content-templates.js) 解析名稱。共用文字與 DOM 顯示函式見 `user-content-character-effects.js`。 |

自創內容經轉換後供既有選單、規則計算、跑團與 PDF 使用。新增一種效果時，先確認是否能由既有規則結構表達；不要在每個畫面各自讀作品並重算。物品仍有兩條既有計算路徑：`grants` 進共用效果來源，物品數值 `effects` 經 `toItemRule()` 交給魔法物品計算。擴充前須確認自己改的是哪條路徑，不能假設所有物品效果都已由同一個來源 API 回傳。

## 作品、角色選擇與實例各有歸屬

房規庫保存作品定義，角色保存選了什麼及使用狀態。修改共用作品可能影響多張角色卡；選用、切換或重新套用一張角色則不應順帶改寫作品。儲存成功後的重掛與通知由 `UserContent` 的寫入流程處理，不直接修改掛載後的規則來代替保存。

物品作品也不等於角色擁有的那一件物品。實例的識別、裝備綁定與用量由 `Inventory` 承接；若能力會消耗資源、產生或改變實例，使用既有交易邊界，見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

規則讀取 API 回傳的是目前能生效的結果，不是完整的存檔。例：找不到自創子職時，`getSelectedSubclassId()` 可回傳空值；缺少自創起始職時，`getCharacterClassEntries()` 會保留 `missing` 位置。這些結果不能拿來覆寫玩家原先保存的 ID，也不能讓缺少起始職時的兼職被誤認為起始職。是否保留或刪除原始選擇，應由明確的使用者操作與相容流程決定。

## 保持來源識別穩定

作品內的能力、選項、給予法術與動作序號，會參與角色選擇、資源用量與動作偏好的 key。`featureSeq`、`spellSeq` 等序列因此不能在重排後重編，也不能因刪除一列就重用舊號；否則新能力可能承接舊能力的選擇或已用次數。具體衍生 ID 與序列檢查由各正規化函式、編輯器及來源組裝程式維護。

同一作品被角色取得多次時，來源還需要區分取得的那一次；同一法術從不同作品取得也可能各有用量。沿用 `spell-sources.js` 與既有選取 ID，不只用作品 ID、法術 ID 或顯示名稱合併資源。

改名也不能一律當成只改顯示文字：部分舊裝備欄保存名稱，生物的文字連結也可能以名稱引用。遇到這些範圍，先查看現有改名與匯入引用重寫流程；一般文字替換不能取代它們。這不要求永久保留所有舊名稱，而是避免改名時無意改變資料關係。

## 相似欄位不一定有相同語意

以下幾種「選擇」容易混淆，擴充時應從各自的既有流程開始：

| 機制 | 維護時要分清的邊界 |
| --- | --- |
| 專長作品的 `choices` | 目前由 `normalizeChoices()` 驗證並保存；不等於已接上角色卡效果。不能因目前未啟用而在其他編輯中丟棄。 |
| `grants` 中需要玩家決定的值 | 經角色選擇解析成生效效果；是否只作提醒或實際計算，由該給予種類的既有規則決定。 |
| 能力的 `optionSet` | 選擇的是能力內的選項；選項能否生效與角色保存了哪些選項是兩個問題。 |

單選的 `optionSet` 可作為同一作品內的 `modeCondition` 來源。能力、法術與動作依來源和選項的永久序號判定是否生效。來源本身不能附條件，避免選擇互相依賴。數值頁、特性視窗與休息視窗共用 `__userContentPicks`，專長則依各格既有的玩家選擇保存。改選時保留其他選項的記錄與已消耗的共用次數。作品庫從第 8 版起支援這些條件，避免舊版忽略條件後同時套用所有效果。

共用編輯器的支援範圍也不等於每種作品都允許全部功能。既有呼叫端會限制可用的給予、資源與選項組合；新增支援時須一併核對驗證與讀取端，不只把 UI 選項打開。

跑團按鈕的等級強化從內容庫第 9 版起支援，避免舊版用初始消耗扣點。作品只保存作者設定的 `actions[].upgrades`。顯示時從原按鈕依序套用已達等級的變更，沿用同一個動作序號、資源與角色偏好。主職、子職與魔能祈喚看所屬職業等級，種族和專長看角色總等級，選項庫跟隨掛載來源。每次使用仍依原按鈕的條件及結算步驟處理。

作者文字經 `describeUserText()`、`substituteUserText()` 與對應的渲染入口處理。角色卡的文字說明、跑團的數值代換及特定作品的名稱範圍有不同用途；沿用對應的 context，不將某類作品的名稱規則擴到所有文字。使用者文字由 DOM API 安全呈現，不能因內建內容使用已建置 HTML，就把房規文字也送進同一個 HTML 插入路徑。

## 限制與讀取相容要分開

目前容量與文字限制以 `user-content-kinds.js` 的 `ADD_LIMITS`、各類 `*_LIMITS`、正規化函式與編輯器為準。工作區總容量另由 `Twd20Data.LIMITS` 管理。作品數量、單欄文字、作品總文字與備份容量限制服務不同目的，不能用其中一項推定其他項目。

新增／編輯限制不一定等於舊檔可讀範圍。背景就分開保留一般文字額度與 `legacy…` 額度；內容庫也容許部分超過新版額度的既有資料逐步縮減。調整限制時，須先辨認要限制的是新輸入、修改後的作品，還是既有資料的讀取；不要把較小的編輯額度直接套到正規化流程，造成舊作品整份失去可讀性。

未知欄位、較新版本、合併撞號及備份相依範圍由 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md) 所列入口承接。相關驗證依 [TESTING.md](TESTING.md) 選取。
