# AI Agent 專案指示

本檔只放長期規範、資料入口與驗證方式；使用者當次指示優先。細節以程式、測試與連結文件為準，本檔與 repository 不符時以實際程式確認現況，並回報衝突。

## 工作方式

* 只處理當次需求，優先穩定性與資料／行為相容；保留適用設計，不順帶做無關重構。架構重構只在使用者指定的範圍內進行，搬移與行為修改分開提交。
* 追蹤受影響的資料流與呼叫端即可，不需通讀全部模組。做到修改、適用驗證與本次造成的失敗都處理完；低風險、可逆的細節自行決定。
* 只有會實質影響玩家行為、規則、持久化資料或相容性，且專案證據不足時才詢問使用者；先完成不依賴該決策的部分。
* 規則以專案內資料為準。未經使用者要求，不查網路 D&D 規則，也不以模型記憶修改、擴充規則；規則來源互相矛盾且會改變計算結果時，列出差異交由使用者決定。

## 架構

* 原生 HTML／CSS／JavaScript 靜態網站，`index.html` 以傳統 `<script>` 依序載入全域模組。未經使用者同意，不新增前端框架、runtime dependency 或測試框架；開發依賴僅 `yaml`、`ajv`、Playwright。
* 載入順序與每個標籤是否 `defer` 屬於契約：部分自 `index.html` 搬出的模組（如 `sheet-spells.js`、`rule-tips.js`）為同步載入，留在原本行內程式的位置：頂層可綁定在它之前已解析的 DOM、建立浮層並註冊事件，時機與順序和原本相同；`defer` 模組的 API 只在事件或呼叫時使用。驗證腳本與離線建置都依賴這個配置。變更全域 API、DOM ID、data attribute、檔名或載入順序時，搜尋並同步所有 JS、CSS、驗證腳本與 `build-offline-nopdf.ps1`。
* 唯一的建置是內容檔：職業、子職、專長、背景、種族、法術、怪物、魔法物品與裝備（含工具）都寫在 `content/` 的 YAML，`npm run build` 驗證後產生下列檔案。寫法見 [content/README.md](content/README.md)。產物不提交、不手改；網站只經讀取 API 使用，不從顯示文字反推規則。
  * `class-content.generated.js`：`classFeatures`（職業頁 HTML）、`classTabletopText`、`classRules`，經 `character-rules.js` 的 `getClassRules()` 等讀取。
  * `feat-content.generated.js`：`featRules`、`featText`，經 `getFeatRules()`、`getFeatText()`、`getAllFeatRules()` 讀取。
  * `background-content.generated.js`：`backgroundRules`、`backgroundText`，經 `getBackgroundRules()`、`getBackgroundText()`、`getBackgroundSource()` 讀取。
  * `race-content.generated.js`：`raceRules`、`raceText`，經 `getRaceRules()`、`getRaceText()`、`getRaceChoiceOption()` 讀取。
  * `spell-content.generated.js`：`spellRules`、`spellText`，經 `spell-list.js` 的 `SpellCatalog` 讀取；只有 `playable`（有網站版）的法術能給角色使用，其餘 SRD 法術只供查閱。另外內容庫的自創法術經 `SpellCatalog.setUserSpells()`（由 `UserContent` 掛上）加進法術目錄：`getSpell` 等認得它們，列清單的 `getAllSpells`／`getSpells`／`getSpellIds` 預設包含（排在同一環最後），只有快速創角帶 `{ includeUser: false }`；SRD 查閱用的 `getReferenceSpell`／`getAllReferenceSpells`／`compatSpellList`、名稱轉 ID 的 `resolveSpellId`、物品施法的 `getItemSpell` 與施法自動化（`getCastMetadata` 等）只有內建法術。
  * `spell-srd.generated.js`：法術詳情「SRD 版」的譯文，網頁版延遲載入、離線版內嵌。法術 YAML 的英文原文不進任何產物。
  * `monster-content.generated.js`：`monsterRules`、`monsterText`、`monsterLabels`，經 `monster.js` 的 `BeastCatalog`（`get()`、`getStatBlock()`、`getRules()`）與 `createBeastCard()`／`renderBeastPopupHtml()` 讀取；野獸資料卡文字與跑團數值都由結構化數值產生。
  * `monster-srd.generated.js`：野獸資料卡「SRD 版」的 HTML，網頁版延遲載入、離線版內嵌。怪物 YAML 的英文原文不進任何產物。
  * `bestiary-index.generated.js`、`bestiary-data.generated.js`：怪物資料庫（`content/srd/bestiary/`，SRD 5.2.1 全部怪物的新格式，只有 SRD 版，和上面的 91 隻並存，德魯伊不讀）。索引檔（`bestiaryIndex` 清單列、`bestiaryLabels`）同步 `defer` 載入；完整資料（`bestiaryData`）延遲載入、離線版內嵌。經 `bestiary.js` 的 `BestiaryCatalog`（`list()`、`findByName()`、`load()`、`get()`、`renderCard()`、`getTabletopView()`）讀取；資料卡在瀏覽器裡由結構畫（之後的自訂生物共用），建置用同一支把每隻都畫一次。內容檔沒有英文原文（只有 `nameEn`）；M3 的翻譯工具在 `tools/bestiary/`（讀外部英文檔，不在 `npm test`）。
  * `magic-item-content.generated.js`：`magicItemRules`、`magicItemLabels`、`magicItemBaseLists`，經 `magic-items.js` 的 `MagicItemCatalog` 讀取；魔法物品一件一檔，放在 `content/srd/magic-items/`，獨立於裝備資料。
  * `magic-item-text.generated.js`：魔法物品說明的 HTML，網頁版延遲載入（`MagicItemCatalog.loadText()`／`getText()`）、離線版內嵌。內容檔只放中文和 `nameEn`。
  * `tool-content.generated.js`、`equipment-text.generated.js`、`equipment-content.generated.js`：裝備與工具（`content/srd/equipment/` 的七個檔），取代原本手寫的 `tool-data.js`、`equipment-data.js` 與 `equipment-notes.js`、`equipment-shop.js` 裡的資料，全域名稱與內容不變，index.html 照原本的位置同步 `defer` 載入（不延遲載入）：`ToolProficiencyCatalog`；`WEAPON_RULE_DESCRIPTIONS` 與裝備頁三段說明原文 `EQUIPMENT_NOTE_SECTIONS`（在 `equipment-notes.js` 之前）；`weapons_simple_melee` 等武器清單、特殊武器 `weapons_special`、武器定義 `EQUIPMENT_WEAPON_DEFINITIONS` 與屬性名稱 `EQUIPMENT_WEAPON_PROPERTIES`（`weapons.yaml` 是結構化欄位，四個清單的中文欄位由建置組回）、`armors`、`shield`、`EQUIPMENT_*` 物品欄資料與商店分類 `EQUIPMENT_SHOP_LAYOUT`。商店品項 `EQUIPMENT_SHOP_ITEMS` 仍由 `equipment-notes.js` 在開頁時從說明原文整理，建置照同樣的算法比對物品欄基準檔。
  * `class-srd.generated.js`：職業頁「SRD 版」的 HTML（職業／子職 YAML 的 `srd` 區塊，十二個職業都有），網頁版延遲載入、離線版內嵌；`class-content.generated.js` 的 `classSrdClasses` 決定哪些職業顯示「網站版｜SRD 版」切換。SRD 段落只供顯示，沒有 `data-feature-id`，規則仍以 `classRules` 為準。
* `content/private/` 是私人內容包（gitignore），目前只有職業類會被建置讀取（私人職業、子職、`class-extensions/`、`rules/multiclass.yaml`），寫進只在本機使用的 `class-content.private.generated.js`。私人法術只訂了格式、建置不讀；私人專長、背景、種族不支援（資料夾存在時建置失敗）。私人內容不得提交或複製到公開檔案，公開建置不得依賴它。
* 持久化 ID 以基準檔把關：職業／子職／選項／動作 key／資源 key／魔能祈喚勾選框的「序號=小節 id」用 `class-id-baseline.json`，專長（含專長選擇欄位、快速創角草稿的專長名稱、跑團動作 key）用 `feat-id-baseline.json`，背景用 `background-id-baseline.json`，種族（含血統選單值、快速創角草稿值、跑團動作與資源 key）用 `race-id-baseline.json`，法術用 `spell-id-baseline.json`（只列有網站版、角色可用的法術；自創法術的 `custom-spell-` 前綴保留給內容庫，內建法術不得使用，由建置檢查），怪物（野獸 key 與「key:動作 id」，寫進德魯伊已知形態、`beastUsed` 與跑團動作 key）用 `monster-id-baseline.json`，怪物資料庫（生物 id 與「id:條目 id」，和 91 隻同一套 SRD slug，之後的異獸夥伴、書籤與跑團 key 會用）用 `bestiary-id-baseline.json`，魔法物品（物品 id 與「物品 id:選項 id:選項值」，寫進物品欄存檔）用 `magic-item-id-baseline.json`，物品欄品項（裝備說明的中文品名，建置照網站的算法從裝備內容檔算出物品欄目錄）用 `equipment-id-baseline.json`。只在確認刻意新增，或已處理舊資料相容的移除／改名後，才更新基準檔（`npm run build -- --update-id-baseline`）；不得用基準檔掩蓋意外遺失。`spellId` 不隨顯示名稱改動。
* UI 模組讀取主要資料與公開 API，不複製平行規則、狀態、亂數或擲骰歷史。表單控制項可作為角色目前選擇的 canonical state；純顯示文字不作為規則資料來源。既有錯誤行為不是規格。
* 「規則以內容檔為準」的唯一例外是分享模式換法術的職業表：只有分享模式用得到，寫在 `share-readonly.js` 的 `SPELL_CHANGE`，不進內容檔；只有分享模式的法術頁、準備視窗與寫入防護讀這張表，一般角色卡的規則不得引用它。
* 職業機制以 `classRules` 為準，`classFeatures` HTML 與能力名稱、標題只供顯示：程式不得從中反推規則，判斷特定能力時用能力 id。職業頁上找能力的位置用 `data-feature-id`；建置工具不以正則解析產生後的 HTML 或網站原始碼。
* 樣式以 `css/` 的樣式檔為準（`index.html` 依序載入，順序即覆蓋順序；各檔分工見 DESIGN.md「樣式檔」），外觀與互動先查 [DESIGN.md](DESIGN.md)，各功能刻意的行為決定與舊資料處理見 [BEHAVIOR.md](BEHAVIOR.md)。新 dialog／toast 用 `app-dialog.js`，不用原生 `alert`／`confirm`／`prompt`。圖片放 `images/`、字型放 `fonts/`；`og-image.jpg` 必須留在根目錄（短網址 Worker 固定引用）。
* 瀏覽器支援到 iOS 15（Safari 15.4 以上）。JS 不用正則 lookbehind、class static block 這類 Safari 16 以後才認得的語法（舊版會整個檔案載入失敗），較新的 API 先偵測再用；CSS 的對應寫法見 DESIGN.md「新樣式寫法」。唯一的例外是開啟 `#s2=` 分享連結需要 `DecompressionStream`（iOS 16.4 以上），舊版顯示不支援的訊息。
* 修改正式部署載入的 CSS／JS 時，只更新該資源在 `index.html` 的 `?v=`；各 `*.generated.js` 的 `?v=` 由上線建置（`npm run build -- --stamp-version`）自動產生，不手改。

## 資料相容（不可破壞）

* **儲存**：LocalStorage 一律經 `window.dndStorage`。變更持久化欄位或意義時，須確認 LocalStorage／autosave、JSON 匯入匯出與分享網址都能還原舊資料。
* **存檔版本**：整份角色資料（autosave、JSON、分享共用）在頂層寫 `__saveVersion`，沒有這個欄位的舊資料是第 0 版。只有舊資料要轉換才讀得對的改動才加號碼：`CHARACTER_STATE_VERSION` 加 1，並在 `index.html` 的 `CHARACTER_STATE_MIGRATIONS` 補上「上一版 → 這一版」的轉換（回傳新物件，不改傳入的資料）；單純新增欄位不用加。比目前還新的版本不載入、不覆寫。各區塊自己的 `version` 與分享的 `__shareStateVersion` 另計。目前是第 5 版：4 → 5 把舊資料放在跑團偏好的自創法術（`__tabletopActionPreferences.customSpells`）轉進 `__userContent.spells` 與角色的法術選擇（準備、法術書、舊資料的額外法術 `__spellManagement.legacyCustomSpellIds`），第 5 版資料還帶 `customSpells` 就整份拒絕；本機那一格的舊自創法術由開頁時的本機搬家處理（`migrateLocalLegacyCustomSpells()`，排在處理待匯入的 JSON 之前，重做也沒關係）。
* **不存檔的控制項**：角色資料是掃描全頁有 `id` 的輸入控制項收集的，新加的控制項預設就會進存檔。永遠不存的暫時輸入（搜尋框、視窗裡打到一半的字、裝置設定開關）標 `data-state-transient="true"`，三條路都不收、讀檔也不套用；要存但不分享的當下狀態列進 `SHARE_OMITTED_IDS`。不另開第三種名單。
* **計數類勾選框**：法術位、種族的次數資源、免費施法次數在畫面上是一格一個勾選框（id 不變，跑團照 id 鏡像），存檔只記每組勾了幾格（`__spellSlotsUsed`、`__raceResourcesUsed`、`__spellManagement.freeUses`，0 省略），讀檔從第一格填回，不保留勾的是第幾格。新增這類資源時比照辦理，不要讓逐格的布林進存檔；第 1 版以前的逐格布林由遷移換算。魔力泉湧生成的臨時法術位也是這樣：跑團狀態 `createdSpellSlots`（`{ 環: { count, used } }`，autosave、JSON 帶，分享不帶），跑團法術頁的虛線格只是畫面（`data-state-transient`），規則在 `tabletop-mode.js` 的 `getFontOfMagicContext()`，見 BEHAVIOR.md「魔力泉湧的轉換視窗」。
* **匯入**：安全預檢與上限集中在 `index.html`，須完整驗證後才套用；拒絕或損壞的資料不得覆寫原存檔。清理範圍以 `APP_STORAGE_KEYS` 為準，不得清掉日誌、主題與擲骰歷史。自訂內容庫（`dnd.userContentLibrary.v1`）刻意不在 `APP_STORAGE_KEYS`：匯入的 `previous` 快照另外備份那一格、失敗時寫回（舊版頁面的暫存沒有這一格時不算格式錯誤，用寫入前讀到的那一份）；清除紀錄預設不刪，勾「同時刪除自訂內容」才刪。入口先算一次 `migrateCharacterState(validateCharacterState(data))`，確認視窗與新頁面都用轉換後的資料，新頁面依序：預檢 → 轉換 → 寫內容庫 → `UserContent.load()` → 還原跑團偏好 → 還原角色（分享頁同一個順序）。匯入的暫存、套用與失敗復原流程照現有實作，修改時一併核對。
* **匯出**：JSON 是完整備份：目前角色（含物品欄 `__inventory`）、兩份法術書、跑團動作偏好（自訂按鈕、隱藏按鈕、戰鬥筆記；自創法術不再放這裡）、頭像與整個自訂內容庫（`__userContent`，空的也寫）。匯入時新版檔案整塊取代內容庫（有作品會被移除或變回檔案版本時先開確認視窗，要先匯出備份或勾「我不需要備份」才能確認，暫存帶 `libraryConfirmed: true`；沒有這個標記的暫存改成併入），沒有 `__userContent` 的舊檔改成併入（看轉換前的檔案；第 4 版以前的自創法術轉換後放進 `__userContent.spells` 併進來）。整份（含縮排）超過 2 MiB 時先拿掉頭像，還是超過就拒絕匯出並說明是哪一類作品太多；內容庫讀不懂時照樣匯出角色但不寫 `__userContent`。動作偏好與頭像不進 autosave；動作偏好隨分享連結帶（全空時省略），頭像不分享，分享模式匯出也不帶頭像。
* **內容庫**：自訂內容的作品（目前是自訂專長、自訂子職、自訂種族、自創法術與自訂魔能祈喚、超魔法）存在裝置上的一格 `dnd.userContentLibrary.v1`，一律經 `dndStorage` 與 `user-content.js`（`UserContent`）讀寫，不進 autosave；角色只記選了哪個，快速創角與套用角色資料都不動它（匯入 JSON 另見上方「匯出」）。作品名稱後的來源標籤「自創」只在下拉選單最後一組 `<optgroup>`、分享頁與「自訂內容」總覽出現，其他地方（含 PDF）只寫名稱；字樣與組名在 `character-rules.js` 的 `CONTENT_SOURCE_LABELS`／`formatUserContentName()`／`getUserContentGroupLabel()`，分組選單用 `sheet-utils.js` 的 `appendUserGroupedOptions()` 等（見 BEHAVIOR.md「自訂內容庫」）。頂層 `{ version: 1, feats, subclasses, races, spells, items, backgrounds, classOptions }` 已全部定下，還沒實作的種類原樣保存；頂層其他由一般物件組成的陣列當成之後新增、這一版不認得的種類，也原樣保存（各自的數量與大小上限，不吃「不認得的欄位」額度，分享不帶）；「不認得的欄位」額度是每筆作品各自一份。`version` 加 1 要在 `LIBRARY_MIGRATIONS` 補上一版到這一版的轉換（回傳新物件，比照 `CHARACTER_STATE_MIGRATIONS`）：JSON 備份與分享連結會帶舊版本，`inspectLibrary()` 先轉換再驗證。`version` 比程式認得的新或驗證不過時「讀不懂就不寫」：不寫入、不重掛，各編輯視窗與「從 JSON 檔加入」停用、匯入擋下，絕不當成空的寫回。寫入一律先重讀那一格、只改要改的、再寫回（`writeLibrary`）；其他分頁改了內容庫時聽 `storage` 事件重掛（一律經 `dndStorage` 重讀驗證，不用 `event.newValue`），分享模式不掛。分享只帶用到的作品，分享頁的內容庫只在頁面記憶體，`ShareReadonly.activate()` 鎖住內容庫的寫入 API。`applyStateObject()` 不讀角色資料裡的 `__userContent`，由匯入與分享的流程先寫內容庫。自創法術（`spells`）沿用 `custom-spell-` 編號、職業清單 `classes` 至少一個，經 `SpellCatalog.setUserSpells()` 和內建法術走同一條選擇路（敘述的數值填空：跑團的詳情填數字，法術目錄的 `desc` 與角色卡換成文字）；角色只記選擇（`__spellManagement`、法術書、卷軸的 `spellId`、能力自選的欄位），作品找不到時選擇照留、顯示「找不到的自創法術（舊資料）」。自訂子職（`subclasses`，`user-sc-` 加 8 碼）由 `attach()` 掛進 `classRules[職業].subclasses`、`classFeatures`（職業頁段落）與 `classTabletopText`（拿下時還原，改了 `markClassContentChanged()`），角色的值就是 `#subclass`；能力 ID 是 `<子職 ID>-f<序號>`。子職的等級表（`table`，最多 3 欄、1～20 級往後沿用）、能力的次數資源（`resource`，掛進 `classRules` 子職能力的 `resource`，key `<能力 ID>-r`，次數在 `userUses`，`getCharacterResourceSpecs()` 照職業資源算；用掉的次數在跑團狀態 `builtInResourceUsage`，autosave 保留、分享不帶）與跑團按鈕（`actions`，key `<能力 ID>-a<n>`，扣這項能力、同子職另一項能力或 `SUBCLASS_CLASS_RESOURCES` 開放的職業資源，點數池一次 1～5 點）格式見 `user-content.js` 的註解；子職的說明與骰式另外認得 `{職業等級}`、所屬職業的特性表欄位（`CLASS_TEXT_FIELDS`）與等級表欄名（`subclassNameContext()`，其他作品不認得）；按鈕扣法術位是另案，讀到就整份拒絕。子職能力「玩家選」的值存在角色欄位 `__userContentPicks`（`{ 能力 ID: { saves|languages|resistances|advantage|mastery: [值…], options: [選項 ID…] } }`，autosave、JSON、分享都帶，`isValidPickState()` 檢查），職業頁上的下拉與勾選框只是鏡像（`data-state-transient`）；之後的自訂種族特質沿用。能力的選項清單（`optionSet`，每項能力最多一份：單選組 2～4 選 1、`changeOn` 是 `rest`／`never`／`longRest`；從清單選 N 項 2～30 項、`count` 是數字或等級表數字欄；選項 ID `<能力 ID>-o<n>`，選項的 `grants` 只收固定值、選了才經 `getActiveEffectSources()` 生效；選項文字不算進 4000 字，整個子職合計 6000 字）：角色勾的存在 `options`（照勾選先後，前 N 個生效，多的與找不到的保留並標示），可以換的單選組由 `UserContent.getRestOptionGroups()`／`setRestOptionChoice()` 接進休息視窗，跑團文字經 `renderUserFeatureTabletopText()`（總覽與按鈕說明接選的選項）與 `getSubclassFeatureLabel()`。子職介紹（`intro`，≤300 字純文字、可以換行，不做數值填空、不算進 4000 字，只在有寫時存）顯示在職業頁這個子職第一項能力上方與總覽卡片的第一行；之後的自訂種族、背景沿用同一種欄位。角色選的自訂子職找不到時保留原值（選單多一個停用的「找不到的自訂子職」），`getSelectedSubclassId()`／`getCharacterClassEntries()` 回傳空字串（沒有子職）。自訂魔能祈喚、超魔法（`classOptions`，`user-co-` 加 8 碼，`kind` 是 `invocation`／`metamagic`、決定職業，內容庫最多 40 個）掛在職業頁內建清單最後（內建勾選框的 ID 與順序不動），角色勾的存在 `__userClassOptions`（`{ invocations?: [作品 ID…], metamagic?: [作品 ID…] }`，照勾選先後，autosave、JSON、分享都帶，`isValidPickState()` 檢查），卡片的勾選框只是鏡像（`data-state-transient`）；和內建一起算數量上限（玩家點的時候擋；讀檔時內建優先，多的自訂保留並標「超過數量・不生效」），先決條件不符與找不到的作品保留並標示、不生效；刪除作品時清掉目前角色的勾選。自訂種族（`races`，`user-race-` 加 8 碼，內容庫最多 12 個）由 `attach()` 掛成 `raceRules[作品 ID]`、`raceText[作品 ID]`（拿下時刪掉），`getRaceRules()` 等讀取 API 不用改；種族選單（`#race`，值就是作品 ID）的固定選項照舊寫在 `index.html`，最後一組「自創種族」由 `index.html` 的 `syncUserRaceOptions()` 在執行時加上，找不到的作品保留原值（停用的「找不到的自訂種族」、規則當成沒有種族）；特質 ID `<作品 ID>-t<n>`、資源 key `<特質 ID>-r`（用量在跑團 `builtInResourceUsage`，換種族時清掉其他自訂種族的）、按鈕 key `<特質 ID>-a<n>`；特質的給予經 `getActiveEffectSources()`（種類 `race`，跟著角色等級），玩家選的值和子職共用 `__userContentPicks`；快速創角的 `raceIds()` 過濾掉。刪除作品時目前角色的種族改回「待選」、體型清掉。祈喚的給予經 `getActiveEffectSources()`（種類 `invocation`）、給予法術經 `spell-sources.js` 的祈喚法術（key 用作品 ID）、跑團按鈕（key `<作品 ID>-a<n>`，不扣資源）接在內建祈喚後面；超魔法在跑團超魔法區的「使用」扣 `cost` 點術法點（照「使用能力」）。
* **物品欄**：`__inventory` 經 `window.Inventory` 讀寫，autosave、JSON 與分享都帶（空物品欄也帶）。載入存檔或匯入時，已裝備但不在物品欄的武器、護甲、盾牌只補上缺的數量（標記 `source: "equipped"`，沒有這個欄位的舊資料從空的開始補）；舊的攜帶物品文字只在玩家按「整理成標籤」後才轉換，轉換時先抵掉這些補上的物品。裝備下拉只列物品欄有的物品，仍對不上的選擇保留並標示，不自動清掉；唯一例外是主手／副手一律有的固定選項「徒手」（武僧是「武藝」）、「臨時武器」（旁邊的「投擲」勾選 `mainHandImprovisedThrown`／`offHandImprovisedThrown` 決定近戰或投擲），它們不是物品、不從物品欄拿，判斷用 `isFixedHandChoice()`／`isUnarmedHandChoice()`／`isImprovisedWeaponName()`（`index.html`）。徒手打擊有兩種以上來源（給予的 `unarmedStrike`、魔法物品、武藝）時選用哪一種，存在角色欄位 `unarmedStrikeSource`（`feat:<ID>`、`item:<id>`、`martial-arts`，空值＝預設骰子最大的；來源不在時保留值、改用預設並標示），攻擊列、摘要、跑團與 PDF 一律經 `getUnarmedStrikeChoice()`。特殊武器、特殊護甲（定義的分類 `special`／「特殊」）只在角色熟練時列在下拉，已裝備後失去熟練時保留並標「（沒有熟練）」、不卸下；物品欄照常顯示。物品可以當武器拿的對照是 `EQUIPMENT_WIELDED_AS`（法杖 → 長棍、鏈條 → 特殊武器「鏈條（武器）」），裝備時拿走那件物品。已裝備的物品是獨立一筆（固定 1 件、在最外層），執行時以 `slot` 標記，由 `Inventory.syncEquipped()` 依裝備欄位維護；`slot` 不進存檔，載入後依下拉規則重新對應，舊資料也是這樣拿出已裝備的物品，總數不變。同名物品可以有多筆，只有拖曳合併（`Inventory.merge()`）才合成一筆，有使用次數的物品合併時總次數不變，自訂物品不合併。`textOnly: true`（「只以文字管理物品」）時物品欄是空的，裝備下拉、商店與快速創角回到攜帶物品文字的做法。魔法物品在物品欄項目多一個 `magic`（`{ id, <選項 id>: 值 }`，基本款就是 `itemId`），顯示名稱由 `MagicItemCatalog` 算，不存名稱與說明；目錄找不到 id 時保留這一筆。`slot` 不進存檔的規定仍成立；只有帶 `magic` 的筆另存 `attuned`（同調）、`worn`（穿戴中，只有可以穿戴的物品、固定 1 件、在最外層）、可變形物品的 `magic.form` 與次數池的剩餘次數 `charges`（沒寫表示滿的；有次數池的物品不合併），普通物品的存檔格式不變；唯一例外是裝備中的彈藥 `ammo: true`（普通或魔法彈藥都可以，整個物品欄最多一筆，可以在容器裡、數量不限）；彈藥也是唯一可以 `quantity: 0` 的物品（用完後保留，由玩家刪除），其他物品至少 1；防禦者轉到 AC 的加值只在記憶體，不存檔。主手 2 的盾牌選擇存在角色欄位 `main2ShieldItem`（只有兩種以上盾牌時才顯示，舊資料沒有這個欄位時行為不變）。主手／副手／護甲欄位的值，魔法款就是自己的顯示名稱（`MagicItemCatalog.getDisplayName()`，例如「長劍+2」「焰舌（長劍）」），載入時依名稱到物品欄拿同名那一件，沒有就比照普通裝備補上；手持類的非武器魔法物品（內容檔 `use: held`／`wornOrHeld`，例如魔杖）也放進主手／副手，值同樣是顯示名稱，`resolveEquipmentName()` 回傳的 `base` 是空字串，不是武器（`getHeldMagicItem()`）；所有魔法武器、護甲、盾牌與手持物品的可能名稱彼此唯一、也不與普通品名相撞，由建置檢查。由名稱查回魔法款用 `MagicItemCatalog.resolveEquipmentName()`（由目錄枚舉，不解析字串、不依賴物品欄）；查定義用 `getWeaponByName()`、`getWeaponOrShieldByName()`、`getArmorByName()`，回傳帶「基本款」的合成定義；判斷近戰／遠程、簡易／軍用／特殊、武僧武器、熟練與精通時看武器定義的欄位（`getWeaponDefinition()`：分類、近戰／遠程、屬性 id、精通；內建來自 `EQUIPMENT_WEAPON_DEFINITIONS`，魔法款與選基材的自訂物品照舊經基本款取得定義，從零定義的自訂武器由 `MagicItemCatalog.getUserWeaponDefinition()` 提供），不看名稱清單；橡棍術、盾牌等仍用基本款（`getEquipmentRuleName()`、`getEquipmentBaseName()`、`isShieldItem()`），不要直接比 `名稱`。固定加值的唯一入口是 `getActiveMagicEffects()`（`character-rules.js`）。
* **分享**：入口為 `copyShareUrl()`，保留 `#s=`／`#s2=` 格式與永久網址的複製 fallback。分享模式不 autosave、不可再分享或匯入；它是唯讀角色卡，鎖定規則在 `share-readonly.js`（預設全鎖加白名單，新增角色欄位預設就會被鎖，要開放才加進白名單）。身分下拉維持 `disabled`，其他項目用 `readOnly`／`inert`，不用 `disabled`。分享頁的 `dndStorage` 依網址只讀寫頁面記憶體，看的人的本機資料不讀不寫，只有主題、亮暗、GA 角色與日誌舊資料例外。分享資料不得被本機記憶覆蓋。
* **短網址**：只在使用者明確選擇後建立，送出當次編碼的區域變數 `hash`。僅限 `https://twd20.com`、`#s2=` 且長度 ≤10000；離線頁不呼叫。建立失敗時明確提示，不自動重試，也不悄悄改成複製長網址。Worker 程式在 `cloudflare/twd20-url/`（見其 [README](cloudflare/twd20-url/README.md)），與網站分開部署，不自行部署；不寫入 secret 值、不猜測資源 ID、不更換 `HMAC_SECRET`。
* **日誌**：`adventure-journal.js` 獨立使用 IndexedDB `twd20-adventure-journal`，對外 JSON 維持版本 1。寫入時核對 revision，失敗保留原資料。日誌不進角色 JSON、分享或 autosave。
* **GA4**：閘門在 `index.html`，事件入口在 `analytics.js`。只在 hostname 精確為 `twd20.com`／`www.twd20.com` 時啟用；網址除 `analytics=owner|user` 外帶任何 query 或 fragment 就不載入、不送事件。不傳送角色、日誌或分享內容。主畫面 App（PWA）照同一個閘門送；設定帶 `display_mode`（`standalone`／`browser`），`pwa.js` 另送 `pwa_install_guide`、`pwa_install_prompt`（`outcome`）、`pwa_installed`（`install_source`）、`pwa_first_launch`（只送一次，記在 `twd20.pwaFirstLaunch.v1`），都帶 `platform`。這些參數要在 GA4 後台註冊成自訂維度才看得到。

## 規則與功能入口

| 範圍 | 檔案 |
| --- | --- |
| 共用計算 | `character-rules.js`（函式直接掛在 `window`，沒有 `CharacterRules` 物件）；兼職預備：自訂內容的新程式取得職業與等級一律經 `getCharacterClassEntries(state?)`（`[{ classId, level, subclassId }]`，現在只有一筆）與 `getCharacterTotalLevel(state?)`，不直接讀 `#class`／`#level`；現有程式不改用 |
| 職業／子職 | `content/srd/`（建置產物見上）；內建魔能祈喚是契術師附錄（`kind: invocations`）的小節，判斷特定祈喚一律用小節 `id`（`hasWarlockInvocation(id)`＝勾著而且生效），先決條件（等級、`requires`）不符的勾選保留並標示、不生效（等級不夠不能勾，先決祈喚沒勾可以先勾；`class-features-ui.js` 的 `isEffectiveInvocationInput()`），效果與提示是小節的 `grants`（經 `getActiveEffectSources()`）與 `hint`／`summary`（`tabletop-mode.js` 的 `getClassHintEntries()`），見 BEHAVIOR.md「內建魔能祈喚」；德魯伊荒野形態清單 `druid-wild-shape-beasts.js`（label／cr／hasFlight 須與怪物內容檔一致）；自訂子職 `user-content.js`（`openSubclassEditor()`，入口只在「自訂內容」總覽；職業頁段落與玩家選 `decorateSubclassFeatures()`，由 `class-features-ui.js` 的 `updateClassFeature()` 呼叫；跑團文字 `renderUserFeatureTabletopText()`，由 `action-panel.js` 讀；選項清單與子職介紹也在這裡（職業頁 `appendSubclassOptions()`、休息視窗 `getRestOptionGroups()`）；子職選單與找不到時的處理在 `class-features-ui.js` 的 `syncSubclassOptions()`／`restoreSubclassSelection()`，其他分頁刪掉時由 `watchStorage()` 標記後重跑；次數資源與按鈕掛進 `classRules`，跑團經 `action-panel.js` 的 `getClassActionRules()` 與 `tabletop-actions.js` 的「使用能力」（點數池扣 `resourceCost` 點，確認視窗的精簡寫法全站共用）），見上方「內容庫」與 BEHAVIOR.md「自訂子職」；自訂魔能祈喚、超魔法也在 `user-content.js`（`openClassOptionEditor()`，入口只在總覽；職業頁卡片 `renderClassOptionCards()`、摘要 `appendClassOptionSummary()`，由 `class-features-ui.js` 的 `renderUserClassOptionCards()` 在內建清單重畫後呼叫；跑團按鈕 `getClassOptionActionEntries()` 由 `action-panel.js` 的 `getSelectedInvocationEntries()` 讀，超魔法的「使用」在 `tabletop-actions.js` 的 `renderMetamagic()`；PDF 名稱 `getActiveClassOptionNames()`），見 BEHAVIOR.md「自訂魔能祈喚、超魔法」 |
| 背景 | `content/srd/backgrounds/`（建置產物見上）；自訂背景 `custom-background.js` |
| 種族 | `content/srd/races/`（建置產物見上）；自訂種族 `user-content.js`（`openRaceEditor()`，入口只在「自訂內容」總覽；overlay 與種族頁、PDF 特質欄在 `toRaceRules()`／`toRaceText()`，特質的玩家選與找不到時的說明 `decorateRaceFeatures()` 由 `index.html` 的 `updateRaceFeature()` 呼叫），選單與找不到的處理在 `index.html` 的 `syncUserRaceOptions()`／`applyUserRaceChange()`，見上方「內容庫」與 BEHAVIOR.md「自訂種族」 |
| 專長 | `content/srd/feats/`（建置產物見上）；自訂專長 `user-content.js`（`UserContent`，新增與編輯只從「自訂內容」總覽進去），作品存在裝置上的自訂內容庫（`dnd.userContentLibrary.v1`，經 `dndStorage`），角色只記選了哪個；`__userContent` 只在 JSON（整個內容庫）與分享（用到的）出現（見上方「內容庫」與 BEHAVIOR.md「自訂專長」「自訂內容庫」）；自訂內容的給予（屬性+1、豁免、技能熟練與專精提醒、工具名額、語言、傷害抗性與免疫、狀態免疫、檢定優勢與劣勢、黑暗視覺、移動、死亡豁免最低值、護甲（含特殊與指定護甲）、武器（分類、指定武器、有屬性的某分類，三種寫法取聯集）與精通、徒手傷害（骰子、類型、屬性））一律經 `getActiveEffectSources()`（`character-rules.js`；現在是專長、自訂子職能力（跟著職業等級）、內建與自訂魔能祈喚（勾著而且生效）與自訂種族特質（跟著角色等級）；物品照舊在 `getActiveMagicEffects()`，要合併的讀取端兩邊都讀；玩家選的已換成那一格選的值，彙總與優勢、劣勢用同檔的 `getActiveEffectSummary()`、`getActiveEffectAdvantages()`、`getActiveEffectDisadvantages()`，附來源的清單、取最大的數字與移動用 `getActiveEffectValues()`、`getActiveEffectNumbers()`、`getActiveEffectMovement()`），「選擇」目前只存資料，之後的自訂種族沿用；編輯視窗的「給予」區塊是共用元件 `createGrantEditor()`，跑團提示 `createHintEditor()`，能寫名稱的欄位旁的 (i) 名稱提示 `attachNameTips()`（`UserContent` 匯出；專長、子職、自創法術、跑團自訂按鈕共用，之後種族、物品沿用）；說明的名稱與舊名稱別名（`{法術攻擊}`→`{法術命中}`、`{DC力量}`→`{力量DC}`）在同檔的 `TEXT_NAMES`／`NAME_ALIASES`。內容檔專長的跑團提示寫在專長的 `hints`（`tabletop-mode.js` 的 `getContentFeatHintEntries()` 讀），不再寫死專長名稱 |
| 工具 | `content/srd/equipment/tools.yaml`（建置產物 `tool-content.generated.js` 的 `ToolProficiencyCatalog`，見上） |
| 怪物（野獸、召喚物） | `content/srd/monsters/`（建置產物見上），`monster.js`（`BeastCatalog`、`createBeastCard`）；怪物資料庫（SRD 全部怪物的新格式）`content/srd/bestiary/`、`bestiary.js`（`BestiaryCatalog`，資料卡產生器），建置與 M3 翻譯工具 `tools/bestiary/`（見其 [README](tools/bestiary/README.md)） |
| 法術 | `content/srd/spells/`（建置產物見上），`spell-list.js`（`SpellCatalog`）建立索引與 API；SRD 譯文檢查 `tools/spell-reference/`；自創法術的作品在內容庫（`user-content.js` 的 `saveSpell`／`removeSpell`），詳情、跑團施法、編輯視窗與刪除確認在 `tabletop-custom-spells.js`（`TabletopCustomSpells`，入口只有「自訂內容」總覽；敘述的數值填空用 `UserContent` 的 `substituteUserText()`／`describeUserText()`，跑團自訂按鈕的說明在 `tabletop-actions.js` 照同樣的做法） |
| 狀態、神祇 | `condition.js`、`deity-info.js` |
| 規則說明提示框（技能／規則詞表、技能／狀態／野獸浮層、數字的計算浮層與計算說明視窗） | `rule-tips.js`（計算內容由 `index.html` 的 `getCalculationTip()` 提供）；野獸資料卡 `monster.js` 的 `createBeastCard`（網站版／SRD 版切換共用 `sheet-spells.js` 的 `createContentVersionView`） |
| 魔法物品 | `content/srd/magic-items/`（建置產物見上），`magic-items.js`（`MagicItemCatalog`；使用者物品層 `setUserItems()` 給第 6 步的自訂物品用：查一件與裝備欄位枚舉認得，列清單的 `getAll()` 預設不列）；魔法商店模式與取得視窗 `magic-item-shop.js`（`MagicItemShop`） |
| 裝備與商店 | 資料在 `content/srd/equipment/`（建置產物見上）；裝備頁、商店品項整理與武器規則浮層 `equipment-notes.js`，商店視窗 `equipment-shop.js`；物品欄資料 `inventory.js`（`Inventory`）、標籤介面 `inventory-ui.js` |
| 自訂內容總覽（選單「系統」區的「自訂內容」，所有自訂內容的唯一入口）與「從 JSON 檔加入」 | `user-content.js`（`openLibraryOverview()`、結果視窗 `showMergeOutcome()`、合併 `mergeLibrary()`）；入口按鈕、選檔與預檢（照 JSON 匯入）在 `index.html`（`addUserLibraryFromJsonFile()`） |
| 角色卡 DOM、初始化、持久化、分享 | `index.html` |
| 分享模式的鎖定、換法術職業表、AC 提示 | `share-readonly.js` |
| 創角 | `quick-build.js`、`custom-background.js` |
| 職業能力 UI 與選項記憶（含背景選擇記憶） | `class-features-ui.js`、`class-option-memory.js` |
| 專長列 | `feat-ui.js` |
| 技能／工具熟練與專精的缺項與多勾提醒 | `proficiency-check.js`（`ProficiencyCheck.getIssues()` 缺項、`getExtraIssues()` 多勾，只做提醒，算法與加新來源的方式見檔頭；呼叫端用 `?.`，拿掉檔案時退回舊的三條提醒，見 BEHAVIOR.md「技能」） |
| 法術頁、衍生法術、法術管理、法術書 | `sheet-spells.js`、`spell-sources.js`、`spell-management.js`、`spellbook.js` |
| 搜尋 | `search.js` |
| 動作 | `action-panel.js` |
| 跑團模式 | `tabletop-mode.js`（`TabletopMode` 共用狀態與公開 API），子模組 `tabletop-*.js` 經 `TabletopMode`、`SpellCatalog`、`character-rules.js`、`DiceRoller` 協作 |
| 擲骰 | `dice-roller.js`（`DiceRoller` 是擲骰與歷史的唯一入口；唯一例外是吞噬袋刻意隱藏的計時骰，在 `inventory-ui.js`，見 BEHAVIOR.md） |
| 導覽 | `onboarding-tour.js` |
| 分頁滑動換頁、觸控點分頁的轉場 | `page-swipe.js`（只管畫面，切換仍走 `showTab()`／`TabletopMode.setPanel()`） |
| PDF | `pdf-launcher.js`、`pdf-export.js`、`pdf-field-map.js`（魔能祈喚、超魔法的名稱一行接上生效的自訂作品，經 `UserContent.getActiveClassOptionNames()`） |
| Legal／About | `legal-about.js`、`legal-modal.js` |

* 跑團非法術能力使用穩定 key；key 或分類變更須相容自訂動作、隱藏偏好與持久化。
* 授權：`LICENSE.txt` 的 MIT 只涵蓋有權授權的原始碼；SRD（CC BY 4.0）、字型、角色紙、圖像與第三方函式庫各依原授權。完整 Attribution 在 README。

## 部署與離線版

* 回歸測試只在本機推送前執行。GitHub Actions（`.github/workflows/site.yml`）在 push 到 `main` 時建置、產生離線角色卡並部署 GitHub Pages，不跑回歸測試。
* **主畫面安裝與離線跑團**：`manifest.webmanifest` 固定從首頁啟動；`pwa.js` 只在正式站首頁啟用安裝選單與 `/sw.js`。部署在 Jekyll 完成後執行 `node tools/pwa-release.js _site`，將核心資源及實際檔案雜湊寫入發布用 worker。新增角色卡必要程式（含延遲載入的規則資料）時同步該清單。`index.html` 不可出現 email 地址：Cloudflare 的電子郵件地址混淆會在每次回應改寫它，首頁雜湊永遠不合、離線資料永遠下載不完；mailto 由 JS 補上（頁尾見 `legal-modal.js`）。新版整套下載成功後一律自動換上，由 `pwa.js` 挑沒在操作的時機整頁重新載入（規則見 BEHAVIOR.md「網站自動更新」）。PDF 匯出程式在核心清單裡；範本與字型（約 19 MB）另列在 `pdfAssetNames`，只有已安裝的 App 在核心下載完後另外下載到固定快取，依雜湊判斷要不要重抓，替換同名檔不必改快取名稱；新增或改名 PDF 範本、字型時同步該清單與 `pdf-export.js`。冒險者聯盟規則頁（`/al/`）一律走網路、不存離線。單檔下載版內嵌 favicon 並移除安裝入口。
* `twd20.html` 是 Actions 產生的衍生產物，不提交、不手改。離線版除了停用 PDF 匯出，功能應與網頁版相同；不含私人內容，分享只產生正式站的永久網址。
* 改動可能影響離線版（載入順序、內嵌的 script／CSS／圖片、新增產物檔、路徑或離線分享）時，自行在本機執行 `npm run build:offline`（先 `npm run build`；腳本內含自身驗證），測完刪除產物。
* **部署時併入的額外檔案**：`site.yml` 有一段會在部署時從另一個 repo 取得少量靜態頁面與直式角色卡（原版版面的非官方中翻）的 PDF 資源，細節看該段流程。放進 `/al/` 的頁面會在 `</body>` 前插入 `al-return.js`（「回到角卡」只在部署產物裡，兩個 repo 的頁面檔都不含）。這些檔案不進本 repo；來源有變動時不會自動部署，變動後要到 GitHub Actions 手動執行「網站上線」。
  * 本機開發與測試需要的 PDF 資源用 `npm run assets:private` 複製（不提交）；`npm test` 開始前會自動補上缺少的檔案，新的 worktree 也一樣；沒有私人 repo 時見「驗證」的例外。
  * 移除頁面但保留來源 repo：刪掉來源 repo 裡的檔案，再手動執行一次。
  * 永久停用：先刪該段流程使用的 secret，手動執行一次並確認頁面消失，最後才刪來源 repo。
  * secret 還在時不要直接刪來源 repo：取檔失敗會讓每次部署都失敗，整個網站無法更新，這些頁面也會停留在上一版。

## 驗證

依本次 diff 與實際呼叫路徑選擇驗證，不按檔名或關鍵字整套執行；開始前用一句話說明要跑什麼。

* Markdown 只核對連結與命令。JS 變更執行 `node --check`。版面變更檢查受影響區域的桌機與窄螢幕。
* 規則、計算、資料或共用機制的變更，執行下表對應腳本；持久化變更須涵蓋 autosave、JSON 與分享還原。
* 新增的回歸案例優先補進最接近的既有腳本；臨時腳本在收尾前刪除。不得削弱或跳過測試條件來讓測試通過。唯一例外：拿不到私人 repo 的直式角色卡檔案（例如 fork）時，用 `npm test -- --no-private-assets`（單跑腳本時設 `DND_NO_PRIVATE_ASSETS=1`），只略過必須讀取這兩個檔案的檢查；檔案都在時這個模式不生效。
* 失敗時先縮小範圍，分清是本次造成、環境問題，還是原本就有的問題；無關問題只回報，不順帶修。

| 腳本（先 `npm run build`；`npm test` 全跑，`npm test -- <腳本>` 只跑指定的） | 主要範圍 |
| --- | --- |
| `validate-tabletop-spellcasting.js`（純 Node） | 法術 ID／metadata、法術位、專注、自動擲骰 |
| `tools/spell-reference/validate.js --srd <spells.md>`（純 Node，不在 `npm test`） | 法術 SRD 譯文與 SRD 職業清單；需要本機的 SRD 5.2.1 英文 `spells.md`，見 [tools/spell-reference/README.md](tools/spell-reference/README.md) |
| `tools/contrast-audit.js`（不在 `npm test`；`--external` 會連到第三方網站） | 四種外觀的文字對比與 token 表；調整主題色時使用，只回報不判定失敗 |
| `tools/visual-snapshot.js check`（不在 `npm test`；用法見檔頭，約 25 分鐘，`--quick` 約 7 分鐘） | CSS 純重構時使用：以 `main`（或 `--base` 指定的 ref）為基準，比對四種外觀、多種寬度下角色卡各頁、跑團、分享模式與主要視窗的 computed style、位置大小與截圖；有差異就失敗並產生 HTML 報告。快照放在系統暫存資料夾 |
| `validate-action-metadata.js` | 動作定義與摘要、跑團操作與偏好、專長來源與資格、武器／AC、自創法術與自訂骰式 |
| `validate-tabletop-druid.js` | 荒野形態、野獸攻擊、德魯伊資源；持續法術對 AC／速度的影響 |
| `validate-spellbook.js` | 法術書、準備與來源、職業／手動記憶、舊資料遷移、法術頁版面 |
| `validate-spell-search.js` | 法術／裝備搜尋、商店、工具、物品欄與裝備下拉（`--equipment-only`；含網站執行時的物品欄目錄與 `equipment-id-baseline.json` 相同）、魔法物品目錄與 `MagicItemCatalog`、魔法商店與魔法物品的物品欄行為 |
| `validate-ability-roll.js` | 屬性產生、購點、擲骰（`--point-buy-only`／`--dice-only`） |
| `validate-onboarding.js` | 導覽、創角匯入、PDF 載入取消（`--touch-only`／`--imports-only`） |
| `validate-tabletop-rest.js` | 短休／長休、資源恢復、休息後選項 |
| `validate-ui.js` | `--data-only` 存檔／分享／匯入安全、分享模式唯讀（也可用 `--share-only` 單跑）、職業選項記憶、子職、物品欄；`--dialogs-only` 對話框、角色能力視窗、缺項提示；`--gestures-only` 分頁滑動換頁與 Toast 滑除；`--appearance-only` 主題外觀；`--pdf-only`／`--pdf-fields-only` PDF；`--journal-only` 日誌；`--offline-cache-only` Service Worker（預先存檔、各種存法、網路卡住與斷線）；不帶參數另含 GA4 隔離模擬 |

* 環境為 Node.js 20 以上，在專案根目錄執行。Playwright 腳本會自行啟動伺服器與 Chromium（`DND_BROWSER_CHANNEL=msedge` 可改用 Edge）。新環境先執行 `npm ci` 與 `npx --no-install playwright install chromium`。新的 worktree 沒有 `content/private/`，建置結果只含公開內容。
* **測試流量**：任何方式載入本站（本機、正式站、`file://`、新分頁、新 context、分享網址），網址都必須帶 `analytics=owner`，並放在 `#` 之前；禁止向真實 GA4 送測試事件。
* **法律聲明視窗**：每次載入或重新整理頁面（`goto`、`reload`、匯入後的重新載入、分享網址）都會再跳出 `#legal-modal`，蓋住整頁並擋住滑鼠點擊。回歸腳本開頭都載入 `tools/regression-legal-notice.js`：用 Playwright 點擊、輕觸、勾選或滑過視窗以外的元素時，視窗還開著就先自動關掉並印一行提示，點視窗裡面的元素則不動（測法律聲明本身的案例照常）；新增的 Playwright 腳本也要加這一行。臨時瀏覽器檢查沒有這層保護，載入後自己先關（`document.getElementById("legal-close-btn")?.click()`）。
* 需要臨時瀏覽器檢查時，先讀 [.agents/skills/playwright-cli/SKILL.md](.agents/skills/playwright-cli/SKILL.md)，只操作必要元素，結束時關閉。自動稽核警告須實際確認（`addEventListener` 綁定常被誤報）；不要為了消除警告而替換原生 `<select>` 或 textarea 的 `resize: vertical`。

## 交付

* 沿用環境提供的 branch／worktree，保留使用者既有修改。未經要求不 merge、force push、改寫歷史或刪除他人 branch。
* 收尾時檢查 diff 與 git status，清除 debug code 與臨時檔。用繁體中文、白話簡短回報修改、驗證結果與未驗證範圍；任務外的問題只列出，不順帶修。
