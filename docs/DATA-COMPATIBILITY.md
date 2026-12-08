# 資料相容、備份與分享

本文件是工作區、角色存檔、匯入匯出、遷移、分享與資料保護的主要維護位置。修改這些範圍前，先讀 [AGENTS.md](../AGENTS.md) 的全域紅線，再查本文件相關小節；自創作品本身的格式與功能契約見 [HOMEBREW.md](HOMEBREW.md)，計算與畫面協作見 [ARCHITECTURE.md](ARCHITECTURE.md)，驗證方式見 [TESTING.md](TESTING.md)。

## 閱讀索引

| 修改範圍 | 章節入口 |
| --- | --- |
| 工作區與新版備份 | [現行工作區與歷史相容入口](#現行工作區與歷史相容入口) |
| 儲存失敗、保護格、版本與遷移 | [不可覆寫保護](#儲存與不可覆寫保護)、[存檔版本](#角色存檔版本與遷移) |
| 持久化 ID、表單與計數 | [ID 基準](#持久化-id-與基準檔)、[控制項與計數類資源](#不存檔的控制項與計數類資源) |
| 兼職資料與鏡像控制項 | [兼職存檔](#兼職的存檔與控制項鏡像) |
| 舊 JSON 與自創內容庫 | [既有單角色匯入匯出](#既有單角色-json-的匯入與匯出)、[內容庫相容](#自創內容庫的儲存與版本相容) |
| 物品、製成品、裝備實例與儲法 | [物品欄與實例](#物品欄裝備實例與儲法) |
| 分享、短網址與附件 | [分享模式與資料](#分享模式與分享資料) |
| 生物選擇、書籤或日誌 | [生物與書籤](#生物-id夥伴與書籤)、[日誌交易](#日誌的角色歸屬與交易) |

## 現行工作區與歷史相容入口

### 工作區資料來源

`workspace-data.js` 的 IndexedDB `twd20-workspace` 是現行資料來源。

| Object store | 保存內容 |
| --- | --- |
| `characters` | 角色快照與各張角色卡的偏好 |
| `works`、`settings` | 共用房規 |
| `journalPages`、`journalMeta` | 日誌 |

`workspace-app.js` 先搬舊資料並掛房規，再還原指定角色。正常工作區寫入須等 IndexedDB 交易完成；角色及日誌頁以修訂版本防止覆寫。

角色專屬的既有同步設定 API 經 `dndStorage` 取得目前角色的設定。新增此類設定時，登記在 `WorkspaceCharacters.SETTINGS`。

下文的單一 LocalStorage 角色格、保護格、內容庫格、Web Locks 與分頁匯入暫存，是既有資料的相容入口。保留相容規則不代表要將工作區改回這些儲存方式。

### 工作區備份與匯入提交

`workspace-backup.js` 整合角色備份、完整房規、單本日誌及全部備份。

- 角色備份附必要房規、裝置上的角色設定與該角日誌。
- 單角及全部使用備份封套 v2，內含角色存檔為 v12。
- 日誌視窗使用相容的版本 1 單本格式。
- 提交前比對預演讀到的修訂版本。
- 單本日誌由玩家選擇加在頁末或取代整本，兩種方式分別檢查容量。
- 其他備份只有合併超額且檔案本身放得下時，才提供取代。
- 舊單角檔缺少日誌時，取代角色須保留它現有的日誌。

數量和容量以 [TWD20-IMPLEMENTATION-DECISIONS.md](../TWD20-IMPLEMENTATION-DECISIONS.md) 的相關決策為入口。分享頁的 `#s=`、`#s2=` 及 `#share=` 都必須在還原前隔離本機工作區。

### 尚須區分的入口

來源文件同時保留上述工作區備份規則，以及下文「既有單角色 JSON」的整庫備份／取代規則。本次只搬移文件，未以程式實作裁定兩種入口的適用範圍。修改備份功能時，須先確認操作走 `workspace-backup.js` 還是既有單角色流程；不可僅因文字並列，就將某一入口的取代規則套用到另一入口。

## 儲存與不可覆寫保護

### 既有 LocalStorage 與多分頁

LocalStorage 一律經 `window.dndStorage`。

同一個瀏覽器同時開好幾個角色卡分頁時，只有一個分頁自動存檔。既有機制使用 Web Locks，入口在 `index.html` 的 autosave 區塊「多分頁」那段。暫停的分頁由 `dndStorage` 的 guard 把角色資料那幾格（`AUTOSAVE_LOCK_KEYS`）的寫入留在頁面記憶體。新增屬於角色的本機格時，一併加進這份名單。行為說明見 [BEHAVIOR.md](../BEHAVIOR.md)「多個分頁同時開著」。

變更持久化欄位或意義時，須確認 LocalStorage／autosave、JSON 匯入匯出與分享網址都能還原舊資料。自動存檔寫不進去（儲存空間滿）或超過安全限制時，`index.html` 的 `noticeAutosaveFailure()` 提示一次；存成功後再失敗才再提示。

### 自創職業與受保護角色格

選用自創職業，或仍保留其能力選擇、用量時，完整 autosave 寫到 `dndchar_autosave_protected_v1`，新版優先讀取。舊格留下標記；已開舊頁即使寫回原格，也讀不到保護中的角色。

只有標記而缺保護存檔時，暫停自動寫入，仍可透過正式匯入或清除復原。有製成品或裝備 UID 綁定時，也寫受保護的角色格子。

## 角色存檔版本與遷移

### 版本原則

整份角色資料（autosave、JSON、分享共用）在頂層寫 `__saveVersion`。沒有這個欄位的舊資料是第 0 版；目前為第 12 版。

- 舊資料需要轉換，或舊版會誤讀而覆寫時，才增加版本號。
- `CHARACTER_STATE_VERSION` 加 1，並在 `index.html` 的 `CHARACTER_STATE_MIGRATIONS` 補上「上一版 → 這一版」的轉換。
- 轉換回傳新物件，不改傳入的資料；單純新增欄位不用加版本。
- 比目前還新的版本不載入、不覆寫。
- 各區塊自己的 `version` 與分享的 `__shareStateVersion` 另計。

### 已記載的遷移與跨版保護

| 版本 | 契約 |
| --- | --- |
| 第 1 版以前的計數勾選框 | 逐格布林由遷移換算為每組已用數量，見「計數類資源」。 |
| 4 → 5 | 把 `__tabletopActionPreferences.customSpells` 的舊自創法術轉進 `__userContent.spells` 與角色的法術選擇，包括準備、法術書、`__spellManagement.legacyCustomSpellIds`。第 5 版資料還帶 `customSpells` 就整份拒絕。 |
| 5 → 6 | `migrateLegacyCustomBackground()` 把 `__customBackground`（中文欄位；`background: "custom"`）轉成 `__userContent.backgrounds` 的一筆；角色選著時，背景值換成作品 ID。編號由轉換後的內容計算，同內容同編號；和內建背景同名時加編號；不合格只丟背景。第 6 版資料還帶 `__customBackground` 就整份拒絕。 |
| 6 → 7 | 不改資料。為兼職新欄位增加版本，使舊頁面看到兼職資料時不載入、不覆寫。 |
| 7 → 8 | 保留原欄位，以新版標記防止舊頁面誤載自創職業。 |
| 8 → 9 | 不改資料，避免舊頁面重寫跑團自訂按鈕時遺失結算步驟。 |
| 9 → 10 | 保留原資料，避免舊版回存時丟失自創職業書內的法術或自訂變身記錄。 |
| 10 → 11 | 保留原資料，避免舊版還原時清除自創專長的開關狀態。 |
| 11 → 12 | 保留原資料，避免舊版還原時清除自創種族的開關狀態。 |

此表只列來源文件已有說明的遷移，不表示可以刪除程式中的其他歷史轉換。

### 開頁時的本機搬遷順序

1. `migrateLocalLegacyCustomSpells()` 處理本機那一格的舊自創法術；排在處理待匯入 JSON 之前，重做也沒關係。
2. `migrateLocalLegacyCustomBackground()` 處理 autosave 的舊背景；排在本機自創法術搬遷之後、待匯入 JSON 之前，重做也沒關係。
3. 舊背景寫不進內容庫時，只掛在記憶體 `UserContent.setTransientBackgrounds()`，停止自動存檔並提示一次。

JSON 併入時若背景作品換了編號，角色跟著換，入口是 `remapRenamedUserBackground()`。

## 持久化 ID 與基準檔

持久化 ID 不隨顯示名稱任意變動。以下基準檔用於防止意外遺失或改名：

| 基準檔 | 保護範圍 |
| --- | --- |
| `class-id-baseline.json` | 職業、子職、選項、動作 key、資源 key，以及魔能祈喚勾選框的「序號 = 小節 id」。 |
| `feat-id-baseline.json` | 專長，含專長選擇欄位、快速創角草稿的專長名稱與跑團動作 key。 |
| `background-id-baseline.json` | 背景。 |
| `race-id-baseline.json` | 種族，含血統選單值、快速創角草稿值、跑團動作與資源 key。 |
| `spell-id-baseline.json` | 有網站版、角色可用的法術。`custom-spell-` 前綴保留給內容庫，內建法術不得使用，由建置檢查；`spellId` 不隨顯示名稱改動。 |
| `bestiary-id-baseline.json` | 生物 id 與「id:條目 id」。沿用 2026-11-30 退役的舊 91 隻的同一套 SRD slug；寫進德魯伊已知形態、目前形態、`beastUsed` 與跑團動作 key `druid-beast-<id>-<條目 id>`，異獸夥伴與書籤也使用。 |
| `magic-item-id-baseline.json` | 物品 id 與「物品 id:選項 id:選項值」，會寫進物品欄存檔。 |
| `equipment-id-baseline.json` | 裝備說明的中文品名；建置照網站的算法，從裝備內容檔算出物品欄目錄。 |

只在確認刻意新增，或已處理舊資料相容的移除／改名後，才執行 `npm run build -- --update-id-baseline` 更新基準檔；不得用更新基準檔掩蓋意外遺失。

跑團非法術能力也使用穩定 key；key 或分類變更須相容自訂動作、隱藏偏好與持久化。

## 不存檔的控制項與計數類資源

### 表單收集邊界

角色資料是掃描全頁有 `id` 的輸入控制項收集的，新加的控制項預設就會進存檔。

- 永遠不存的暫時輸入，例如搜尋框、視窗裡打到一半的字、裝置設定開關，標 `data-state-transient="true"`；autosave、JSON、分享三條路都不收，讀檔也不套用。
- 要存但不分享的當下狀態列進 `SHARE_OMITTED_IDS`。
- 不另開第三種名單。

### 計數類資源

法術位、種族的次數資源、免費施法次數，在畫面上是一格一個勾選框，id 不變，跑團照 id 鏡像。存檔只記每組勾了幾格，讀檔從第一格填回，不保留勾的是第幾格。新增這類資源時比照辦理，不要讓逐格布林進存檔。

| 欄位／狀態 | 保存規則 |
| --- | --- |
| `__spellSlotsUsed`、`__raceResourcesUsed`、`__spellManagement.freeUses` | 每組已用數量；0 省略。第 1 版以前的逐格布林由遷移換算。 |
| `__pactSlotsUsed` | 兼職契約法術位另一張卡 `#pactslot-1`～`4` 的已用數量，整數 1～4、0 省略；autosave、JSON 帶，分享不帶。只有契約法術位時，照舊記在 `__spellSlotsUsed` 那一環。 |
| 跑團狀態 `createdSpellSlots` | 魔力泉湧生成的臨時法術位，形狀 `{ 環: { count, used } }`；autosave、JSON 帶，分享不帶。跑團法術頁的虛線格只是畫面，標 `data-state-transient`。規則在 `tabletop-mode.js` 的 `getFontOfMagicContext()`。 |

魔力泉湧的互動見 [BEHAVIOR.md](../BEHAVIOR.md)「魔力泉湧的轉換視窗」。

### 跑團開關狀態

`activeStates` 只記開著的狀態。一般狀態只存 `id`；變形術另存 `form`、`by`，有用量時再存 `used`。空陣列在收集時省略，autosave 與 JSON 保存，分享省略。

荒野形態仍由 `druid.formKey` 判斷，沒有另一筆開關狀態。匯入由 `isValidActiveStates()` 預檢，來源可用性在角色還原後檢查。此機制沿用現行角色與自創內容庫存檔版本號。

## 兼職的存檔與控制項鏡像

### 資料形狀

起始職業照舊使用 `class`／`level`／`subclass`，分別記錄它的職業、職業等級與子職。沒開兼職時，存檔和以前一樣；總等級不存。

開啟兼職才寫 `__multiclass`：

```text
{
  enabled: true,
  classes: [{ classId, level, subclassId?, options? }]
}
```

這是資料形狀示意，`?` 表示選填欄位。`classes` 只放起始職業以外的職業，照加入順序；`classId` 空字串是職業待選。`options` 是該職業的職業選項：

```text
{
  values: { 控制項 ID: 布林或字串 },
  lists: { 名稱: [字串…] }
}
```

形狀同 `class-option-memory.js` 的紀錄，不含等級。

另寫 `__hitDiceUsed`，形狀 `{ 職業 ID: 0～20 }`，記各職業用掉幾顆生命骰；屬計數類，0 省略，分享不帶，和 `#lifedicen` 相同。開兼職時，`#lifedicen` 是剩餘合計的鏡像，讀檔時由用量重算。

### 預檢與讀寫 API

`character-rules.js` 的 `inspectCharacterMulticlass()` 遇到下列情況整份拒絕：

- 同一個職業兩次，包含與起始職業相同。
- 職業等級不是 1～20 的整數。
- 所有職業等級加起來超過 20，包含待選與起始職業。
- 兼職關著卻有其他職業。
- 子職是別的職業的子職。
- 選項或生命骰形狀不對。

認不得的職業與子職，例如別台裝置的私人或自創內容，照收但規則不算；找不到的自創子職當成沒有子職。屬性 13 的先決條件只提醒、不擋。

執行時資料在 `character-rules.js`：`restoreCharacterMulticlassState()` 讀檔、`collectCharacterMulticlassState()` 收集；畫面經 `setCharacterMulticlassState()` 寫入，還有其他職業時不能關。選項與生命骰經 `get／setCharacterMulticlassOptions()`、`get／setCharacterHitDiceUsed()`，寫入前都先檢查；分享頁只能改生命骰。

### 每個職業的保存位置

起始職業的職業選項照舊是頁面上的控制項。`__userContentPicks`、`__userClassOptions`、`__classFeatureCantrips` 這類以能力或作品 ID 為鍵的結構化欄位，本來就能區分來源，所有職業共用頂層那一份；作品與玩家選欄位的詳細形狀見 [HOMEBREW.md](HOMEBREW.md)。

| 控制項或資料 | 保存契約 |
| --- | --- |
| 兼職「特性」容器內的職業選項 | 控制項照原 ID，標 `data-state-transient` 與 `data-multiclass-option`，值只存在該職業的 `options`；兼職魔能祈喚、超魔法也是。換掉或移除兼職時記進職業選項記憶，再加入時還原。分享依該職業的等級篩選，由 `index.html` 的 `isClassFieldRelevant()` 處理。 |
| `#multiclass-toggle` | 標 `data-state-transient`，狀態就是 `__multiclass.enabled`。 |
| `multiclass-class-<n>` 等職業、等級、子職、地貌下拉 | 只是 `__multiclass` 的鏡像，標 `data-state-transient`；分享頁用 `disabled` 鎖，標 `data-share-identity`。寫入經 `setCharacterMulticlassState()`，再走改等級的同一串重算。 |
| 兼職德魯伊地貌 | 該職業的 `options.values["druid-land"]`。 |
| 兼職工具列 `multiclass-tool-<職業>-<n>` | 標 `data-state-transient`；是該職業 `options.values["multiclass-tool-<n>"]` 的鏡像。 |
| 兼職職業專長格 `feat-choice-<職業>-…` | 放在數值頁專長卡片隱藏的 `#multiclass-feat-choices`，頂層 ID 照存，玩家在專長列選。 |
| 兼職施法屬性 | 該職業的 `options.values["mc-spellcasting-ability"]`，經 `get／setCharacterSpellcastingAbility()`；鍵刻意不是頁面控制項 ID。 |
| 數值頁最上框的收合 | 裝置偏好 `dnd.basicOverviewCollapsed.v1`，在 `APP_STORAGE_KEYS`。 |

計算、畫面、生命骰操作、熟練、HP、法術與 PDF 的整合契約見 [ARCHITECTURE.md](ARCHITECTURE.md) 的兼職章節。

## 既有單角色 JSON 的匯入與匯出

本節保留來源文件的既有入口契約；與工作區備份的分工見本文件「現行工作區與歷史相容入口」。

### 匯入預檢與還原順序

安全預檢與上限集中在 `index.html`。須完整驗證後才套用；拒絕或損壞的資料不得覆寫原存檔。清理範圍以 `APP_STORAGE_KEYS` 為準，不得清掉日誌、主題與擲骰歷史。

自訂內容庫 `dnd.userContentLibrary.v1` 刻意不在 `APP_STORAGE_KEYS`：

- 匯入的 `previous` 快照另外備份那一格，失敗時寫回。
- 舊版頁面的暫存沒有這一格時，不算格式錯誤，使用寫入前讀到的那一份。
- 清除紀錄預設不刪內容庫；勾「同時刪除自創房規資料庫」才刪。

入口先算一次 `migrateCharacterState(validateCharacterState(data))`。確認視窗與新頁面都用轉換後的資料；新頁面依序：

1. 預檢。
2. 轉換。
3. 寫內容庫。
4. `UserContent.load()`。
5. 還原跑團偏好。
6. 還原角色。

分享頁採同一順序。匯入的暫存、套用與失敗復原流程照現有實作，修改時一併核對。

### 容量與暫存失敗

單一文字欄位最多 256 K 字。金錢紀錄 `money-log-data`、`money-history-data`（`LONG_TEXT_STATE_KEYS`）例外，只算進 2 MiB 總量：

- 「復原上一筆」最多 10 份快照，每份最多 100 筆交易，長期使用會超過一般文字欄位限制。
- 2026-12-01 前是 20 份；舊存檔多的照讀，下次記交易時裁掉。
- 分頁暫存放不下（`QuotaExceededError`）時，說明是暫存空間不夠。
- 沒有 `__userContent` 的舊檔，入口先用 `UserContent.checkMerge()` 試併入；超過數量上限就在入口說明，什麼都不動（原規劃 21.36）。

### 完整 JSON 與內容庫取代確認

既有 JSON 是完整備份，包含：目前角色（含 `__inventory`）、兩份法術書、跑團動作偏好（自訂按鈕、隱藏按鈕、戰鬥筆記；自創法術不再放這裡）、頭像，以及整個自訂內容庫 `__userContent`，空內容庫也寫。

匯入時，新版檔案整塊取代內容庫。若作品會被移除或變回檔案版本，先開確認視窗；玩家先匯出備份，或勾「我不需要備份」後才能確認，暫存帶 `libraryConfirmed: true`。沒有這個標記的暫存改成併入。

沒有 `__userContent` 的舊檔改成併入，以轉換前的檔案判斷；第 4 版以前的自創法術轉換後，放進 `__userContent.spells` 併入。

整份 JSON（含縮排）超過 2 MiB 時先拿掉頭像，還是超過就拒絕匯出，並說明是哪一類作品太多。之後再跑一次 `validateCharacterState()`；不通過就不匯出，確保匯出的檔案一定匯得回來。內容庫讀不懂時，照樣匯出角色但不寫 `__userContent`。

動作偏好與頭像不進 autosave。動作偏好隨分享連結帶，全空時省略；頭像可經分享視窗勾選隨附，分享模式角色備份帶隨附的頭像。

## 自創內容庫的儲存與版本相容

### 工作區與舊內容庫格

現行工作區共用房規見本文件開頭。以下保留舊內容庫格的資料與相容契約：作品存在 `dnd.userContentLibrary.v1`，一律經 `dndStorage` 與 `user-content.js`（`UserContent`）讀寫，不進 autosave；角色只記選了哪個，快速創角與套用角色資料都不動內容庫，匯入 JSON 依前節處理。

頂層格式為：

```text
{
  version: 5,
  feats, classes, subclasses, races, spells,
  items, backgrounds, classOptions, creatures, optionLibraries
}
```

每一種都有正式檢查，作品裡的物件鍵使用英文。工作區十類作品的新增與讀檔總額依 `ADD_LIMITS`；同職業子職另受 `SUBCLASS_LIMITS.perClass` 限制，魔能祈喚與超魔法新增各依 `CLASS_OPTION_ADD_LIMITS`。舊檔及本機搬遷可保留超過單項新增上限的官方選項，但兩類合計仍受讀檔上限約束。數量與文字額度見 [工作區容量決策](../TWD20-IMPLEMENTATION-DECISIONS.md#最終容量與新增額度)，相關驗證見 [TESTING.md](TESTING.md)。

各作品後段另保留個別欄位與文字額度敘述；其中與容量決策不一致的文字上限，集中列在 [HOMEBREW.md](HOMEBREW.md) 待核對事項。本次未自行更改這些上限，也不把已核對一致的作品數量列為衝突。

### 未知種類與版本

頂層其他由一般物件組成的陣列，當成這一版不認得、之後新增的種類，原樣保存。各自受數量與大小上限限制，不吃「不認得的欄位」額度，分享不帶。「不認得的欄位」額度是每筆作品各自一份。

內容庫 `version` 加 1 時，在 `LIBRARY_MIGRATIONS` 補上一版到這一版的轉換，回傳新物件，比照 `CHARACTER_STATE_MIGRATIONS`。JSON 備份與分享連結會帶舊版本，`inspectLibrary()` 先轉換再驗證。

| 內容庫版本 | 已記載的保護用途 |
| --- | --- |
| 第 2 版 | 補上 `classes`。 |
| 第 3 版 | 保護房規結算資料。 |
| 第 4 版 | 保護跑團按鈕消耗法術位與專長開關狀態的設定。 |
| 第 5 版 | 保護種族開關狀態的設定。 |

具體行為見 [BEHAVIOR.md](../BEHAVIOR.md)「自訂內容庫」。

### 不可讀資料與多分頁重讀

`version` 比程式認得的新，或驗證不過時，必須「讀不懂就不寫」：不寫入、不重掛，各編輯視窗與「從 JSON 檔加入」停用，匯入擋下，絕不當成空的寫回。

舊格寫入一律先重讀那一格、只改要改的、再寫回（`writeLibrary`）。其他分頁改了內容庫時，聽 `storage` 事件重掛；一律經 `dndStorage` 重讀驗證，不用 `event.newValue`。分享模式不因這個流程重掛本機內容庫。

`applyStateObject()` 不讀角色資料裡的 `__userContent`，由匯入與分享流程先寫內容庫。分享頁的內容庫只在頁面記憶體，`ShareReadonly.activate()` 鎖住內容庫寫入 API。

## 物品欄、裝備實例與儲法

### 物品欄快照與舊裝備補齊

`__inventory` 經 `window.Inventory` 讀寫，autosave、JSON 與分享都帶，空物品欄也帶。

載入存檔或匯入時，已裝備但不在物品欄的武器、護甲、盾牌，只補上缺的數量，標記 `source: "equipped"`。沒有這個欄位的舊資料從空的開始補。舊攜帶物品文字只在玩家按「整理成標籤」後才轉換，轉換時先抵掉這些補上的物品。

已裝備物品獨立一筆，固定 1 件、在最外層。執行時以 `slot` 標記，由 `Inventory.syncEquipped()` 依裝備欄位維護；`slot` 不進存檔，載入後依下拉規則重新對應。舊資料也是這樣拿出已裝備物品，總數不變。

同名物品可以有多筆，只有拖曳合併 `Inventory.merge()` 才合成一筆；有使用次數的物品合併時總次數不變，自訂物品不合併。`textOnly: true`（「只以文字管理物品」）時物品欄是空的，裝備下拉、商店與快速創角回到攜帶物品文字的做法。

### 魔法物品的保存欄位

魔法物品在物品欄項目多一個 `magic`，形狀 `{ id, <選項 id>: 值 }`，基本款是 `itemId`。顯示名稱由 `MagicItemCatalog` 算，不存名稱與說明；目錄找不到 id 時保留這一筆。

普通物品格式不變，`slot` 不進存檔的規定仍成立。只有帶 `magic` 的筆另存以下資料：

| 欄位 | 契約 |
| --- | --- |
| `attuned` | 同調。 |
| `worn` | 穿戴中；只有可以穿戴的物品，固定 1 件、在最外層。 |
| `magic.form` | 可變形物品的形態。 |
| `charges` | 次數池的剩餘次數；沒寫表示滿的。有次數池的物品不合併。 |

唯一例外是裝備中的彈藥 `ammo: true`：普通或魔法彈藥都可以，整個物品欄最多一筆，可以在容器裡，數量不限。彈藥也是唯一可以 `quantity: 0` 的物品，用完後保留，由玩家刪除；其他物品至少 1。防禦者轉到 AC 的加值只在記憶體，不存檔。

內容庫自訂物品的次數也存在該筆 `charges`。作品的最多次數改小時，超過的變滿；拿掉次數時清掉。內容庫一變，就由 `Inventory.repairUserItems()` 整理並寫進存檔；找不到作品時原樣保留。

### 裝備欄位與缺失資料

主手／副手／護甲欄位的魔法款值，是 `MagicItemCatalog.getDisplayName()` 的顯示名稱，例如「長劍+2」「焰舌（長劍）」。載入時依名稱到物品欄拿同名那一件，沒有就比照普通裝備補上。手持類非武器魔法物品也使用顯示名稱。

主手 2 的盾牌選擇存在角色欄位 `main2ShieldItem`，只有兩種以上盾牌時才顯示；舊資料沒有此欄位時，行為不變。

徒手打擊有兩種以上來源時，選擇存在 `unarmedStrikeSource`，值為 `feat:<ID>`、`item:<id>` 或 `martial-arts`。空值表示預設選骰子最大的；來源不在時保留值，改用預設並標示。攻擊列、摘要、跑團與 PDF 一律經 `getUnarmedStrikeChoice()`。

自訂物品在物品欄是 `magic: { id: "user-item-…" }`。魔法武器、護甲另有基本款 `itemId`；新武器、新護甲的 `itemId` 是自己的目錄名稱，新盾牌是「盾牌」。作品找不到時，這一筆保留，名稱寫「找不到的自創物品」，效果不算；裝備欄位的值保留，經 `index.html` 的 `formatEquipmentName()` 標「（找不到）」。

自訂物品改名、刪除與武器精通選擇的同步規則見 [HOMEBREW.md](HOMEBREW.md)；名稱解析、武器定義與裝備效果的唯一 API 見 [ARCHITECTURE.md](ARCHITECTURE.md)。

### 製成品與 UID 綁定

製成品在 `__inventory.items[]` 沿用 `uid` 與目錄模板，數量固定為 1。來源 `crafted` 記下職業、能力、方案 ID 與製作時設定的期限。

`__inventory.equipped` 依 UID 還原有實例綁定的裝備；舊檔仍可用名稱還原。有成品或裝備 UID 綁定時，寫受保護角色格。製作、替換、長休到期須一起驗證角色與物品欄後保存；分享模式不執行這些寫入。

### 物品儲法與匯入 ID 重映射

單件物品的 `storedSpell` 使用穩定物品 UID，記錄：

- 儲法能力 `featureId`、`spellId`。
- 真實 `source.key`／`source.classId`。
- 環階 `level`、次數上限 `maxUses`。
- 已用 `used`，0 省略。
- 有界施法快照 `stats`。

複製物品資料時同步複製內部記錄，禁止有儲法的實例合併或拆分。寫入、覆寫、移除及施放經單份角色交易。分享省略 `used`，並鎖定儲法操作。

從舊檔併入作品後，只重映射新匯入角色對應的法術、施法來源與能力 ID；原裝置角色和作品照舊。

## 分享模式與分享資料

### 唯讀與本機隔離

入口是 `copyShareUrl()`，保留 `#s=`／`#s2=` 格式與永久網址的複製 fallback。分享模式不 autosave，不可再分享或匯入。

唯讀鎖定在 `share-readonly.js`，採預設全鎖加白名單；新增角色欄位預設會被鎖，要開放才加進白名單。身分下拉維持 `disabled`，其他項目用 `readOnly`／`inert`，不用 `disabled`。

分享頁的 `dndStorage` 依網址只讀寫頁面記憶體，看的人的本機資料不讀不寫；只有主題、亮暗、GA 角色與怪物書籤例外。分享資料不得被本機記憶覆蓋。`#s=`、`#s2=` 與 `#share=` 都必須在還原前隔離本機工作區。

分享頁的物品視窗只看不改：沒有刪除、數量、拆分、位置、裝備按鈕與一般物品輸入框；次數、施法、飲用這類跑團動作照舊能按，由 `inventory-ui.js` 的 `openItemDialog()` 看 `SHARE_MODE`。

開啟 `#s2=` 需要 `DecompressionStream`（iOS 16.4 以上），舊版顯示不支援的訊息。這是專案 Safari 15.4 支援範圍的既有例外。

### 附帶哪些自創作品

分享只帶用到的作品；分享頁內容庫只在頁面記憶體，`ShareReadonly.activate()` 鎖住寫入 API。作品的具體選擇與關聯規則見 [HOMEBREW.md](HOMEBREW.md)，包含：

- 選項庫只帶掛在角色身上的庫與勾選的選項。
- 另帶作品「指定」的自創法術。
- 自訂物品帶物品欄 `magic.id` 用到的作品。
- 自訂生物帶異獸夥伴、帶上的作品與跑團自訂按鈕說明寫到的生物，再加帶上的生物寫到的生物；也帶已知荒野形態用到的自訂生物。
- 不認得的頂層作品種類原樣保留在備份，但分享不帶。

### 短網址、容量與附件

正式站只在玩家選「建立短網址」後，經 `share-short.js` 送分享 JSON；原始上限 2 MiB，gzip 上限 256 KiB。Worker 驗證後，以二進位 gzip 寫入原 KV；短網址轉到 `#share=` 再讀取內容。既有 `#s2=` KV 記錄與 API 繼續相容。離線單檔只產生完整資料網址。

兩種網址的頭像與整本日誌預設不附，只在勾選後寫到分享專用的 `__shareAttachments`，大小併入整份分享容量：

- 頭像使用 WebP／JPEG，最長邊 512 px、64 KiB。
- 日誌沿用單本 v1，與角色核心分開驗證。

Worker 獨立部署與啟用，見 [站主教學](../cloudflare/twd20-url/README.md) 與 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 生物 ID、夥伴與書籤

### 異獸夥伴

「異獸之友」夥伴存在角色欄位 `beastCompanion`，是 `index.html` 的隱藏欄位；autosave、JSON 與分享都帶，分享只在有這個專長時帶。

值是通用生物 ID，可以是怪物資料庫的 SRD slug，或自訂生物作品 ID `user-creature-…`。自訂生物照同樣條件挑選。資料找不到、超過 CR 上限或不符合條件時，保留原值並標示、提醒，不自動清掉。

這與玩家主動刪除自訂生物作品時的清理不同；主動刪除時的異獸夥伴、已知形態與目前形態處理見 [HOMEBREW.md](HOMEBREW.md)。

### 裝置書籤

怪物書籤存在 `dnd.bestiaryBookmarks.v1`，形狀 `{ version: 1, ids: [新的在前] }`，最多 500 筆，一律經 `dndStorage` 與 `bestiary-viewer.js`。

不進 autosave、JSON 或分享，刻意不在 `APP_STORAGE_KEYS`，清除紀錄不刪。分享頁的 `dndStorage` 把它列在裝置偏好例外，看的使用者仍可加書籤。

讀不懂（格式不符、版本比程式新）時，不寫入、不覆寫；資料找不到的 id 保留但不顯示，寫入先重讀那一格。

## 日誌的角色歸屬與交易

工作區 v2 以角色 ID 鍵控獨立日誌：`journalMeta` 以擁有者為鍵，`journalPages` 以 `[擁有者, 頁面 ID]` 為主鍵。

原本的單角色與日誌在同一筆新庫交易搬遷，來源保留。單一角色可直接接收；有多個候選或尚無角色時，保留為待分配。

單頁寫入核對角色存在、頁面 revision、整本世代與 UTF-8 容量。整本備份讀取最新已提交資料，單本 JSON 維持版本 1。刪除角色與日誌在同一交易。

純角色匯出與角色 autosave 不含日誌；工作區角色備份附日誌的規則見本文件開頭。分享網址可勾選隨附整本日誌，查看期間保持本機工作區隔離。

## 變更驗證

持久化變更須涵蓋 autosave、JSON 與分享還原，並保留拒絕匯入、未知版本、失敗復原與本機隔離的既有條件。依本次 diff 與實際呼叫路徑選擇 [TESTING.md](TESTING.md) 的相關腳本；不得削弱或跳過測試條件來讓測試通過。
