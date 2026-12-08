# 架構、模組與功能入口

涉及共用計算、載入順序、兼職、裝備或模組協作時，讀本文件的相關章節。全域約束見 [AGENTS.md](../AGENTS.md)；存檔格式與遷移見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)，自創作品的完整契約見 [HOMEBREW.md](HOMEBREW.md)。

## 章節索引

- [執行環境與載入契約](#執行環境與載入契約)
- [規則內容與建置產物](#規則內容與建置產物)
- [共用計算與職業讀取](#共用計算與職業讀取)
- [兼職](#兼職)
- [物品欄與裝備](#物品欄與裝備)
- [固定加值與效果計算](#固定加值與效果計算)
- [職業能力、怪物與夥伴](#職業能力怪物與夥伴)
- [功能與模組對照](#功能與模組對照)
- [待核對的原文範圍](#待核對的原文範圍)

## 執行環境與載入契約

原生 HTML／CSS／JavaScript 靜態網站，`index.html` 以傳統 `<script>` 依序載入全域模組。未經使用者同意，不新增前端框架、runtime dependency 或測試框架；開發依賴僅 `yaml`、`ajv`、Playwright，以及只在部署時壓縮用的 `terser`、`clean-css`、`html-minifier-terser`（2026-12-02 使用者同意）。

載入順序與每個標籤是否 `defer` 屬於契約：部分自 `index.html` 搬出的模組（如 `sheet-spells.js`、`rule-tips.js`）為同步載入，留在原本行內程式的位置：頂層可綁定在它之前已解析的 DOM、建立浮層並註冊事件，時機與順序和原本相同；`defer` 模組的 API 只在事件或呼叫時使用。驗證腳本與離線建置都依賴這個配置。變更全域 API、DOM ID、data attribute、檔名或載入順序時，搜尋並同步所有 JS、CSS、驗證腳本與 `build-offline-nopdf.ps1`。

UI 模組讀取主要資料與公開 API，不複製平行規則、狀態、亂數或擲骰歷史。表單控制項可作為角色目前選擇的 canonical state；純顯示文字不作為規則資料來源。既有錯誤行為不是規格。

職業機制以 `classRules` 為準，`classFeatures` HTML 與能力名稱、標題只供顯示：程式不得從中反推規則，判斷特定能力時用能力 id。職業頁上找能力的位置用 `data-feature-id`；建置工具不以正則解析產生後的 HTML 或網站原始碼。

CSS 載入順序、AppDialog、Safari 支援、私人內容隔離及資源版本的跨功能要求保留在 [AGENTS.md「架構」](../AGENTS.md#架構)。私人內容包的建置範圍與部署資源分工見 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 規則內容與建置產物

### YAML 與建置邊界

規則內容寫在 `content/` 的 YAML，包括職業、子職、專長、背景、種族、法術、怪物、魔法物品與裝備（含工具）。`npm run build` 驗證這些內容後產生下列檔案。寫法見 [content/README.md](../content/README.md)。產物不提交、不手改；網站只經讀取 API 使用，不從顯示文字反推規則。

本節說明規則內容建置。發布時的壓縮、PWA 資源處理與單檔離線版建置，依 [DEPLOYMENT.md](DEPLOYMENT.md) 的既有流程執行。

### 職業與兼職

`class-content.generated.js`：`classFeatures`（職業頁 HTML）、`classTabletopText`、`classRules`，經 `character-rules.js` 的 `getClassRules()` 等讀取；兼職規則 `classMulticlassRules`（`content/srd/rules/multiclass.yaml`：兼職施法者表、關鍵屬性最低值）經 `getMulticlassRules()`／`getMulticlassSpellSlots()` 讀取，職業的兼職熟練、縮寫與關鍵屬性在 `classRules`（`getClassMulticlassProficiencies()`、`getClassShortName()`、`getClassPrimaryAbilities()`）。

`class-srd.generated.js`：職業頁「SRD 版」的 HTML（職業／子職 YAML 的 `srd` 區塊，十二個職業都有），網頁版延遲載入、離線版內嵌；`class-content.generated.js` 的 `classSrdClasses` 決定哪些職業顯示「網站版｜SRD 版」切換。

SRD 段落只供顯示，沒有 `data-feature-id`，規則仍以 `classRules` 為準。

### 專長、背景與種族

`feat-content.generated.js`：`featRules`、`featText`，經 `getFeatRules()`、`getFeatText()`、`getAllFeatRules()` 讀取。

`background-content.generated.js`：`backgroundRules`、`backgroundText`，經 `getBackgroundRules()`、`getBackgroundText()`、`getBackgroundSource()` 讀取。

`race-content.generated.js`：`raceRules`、`raceText`，經 `getRaceRules()`、`getRaceText()`、`getRaceChoiceOption()` 讀取。

### 法術

`spell-content.generated.js`：`spellRules`、`spellText`，經 `spell-list.js` 的 `SpellCatalog` 讀取；只有 `playable`（有網站版）的法術能給角色使用，其餘 SRD 法術只供查閱。

另外內容庫的自創法術經 `SpellCatalog.setUserSpells()`（由 `UserContent` 掛上）加進法術目錄：`getSpell` 等認得它們，列清單的 `getAllSpells`／`getSpells`／`getSpellIds` 預設包含（排在同一環最後），只有快速創角帶 `{ includeUser: false }`；SRD 查閱用的 `getReferenceSpell`／`getAllReferenceSpells`／`compatSpellList`、名稱轉 ID 的 `resolveSpellId`、物品施法的 `getItemSpell` 與施法自動化（`getCastMetadata` 等）只有內建法術。

`spell-srd.generated.js`：法術詳情「SRD 版」的譯文，網頁版延遲載入、離線版內嵌。

法術 YAML 的英文原文不進任何產物。

### 怪物資料庫

`bestiary-index.generated.js`、`bestiary-data.generated.js`：怪物資料庫（`content/srd/bestiary/`，SRD 5.2.1 全部怪物的新格式，只有 SRD 版，德魯伊荒野形態、職業頁的野獸浮層與法術頁的野獸按鈕都讀這裡；舊格式的 `content/srd/monsters/`、`monster.js` 與 `monster-*.generated.js` 已移除，召喚坐騎的異界坐騎也放在這裡，以 `summon` 標成法術召喚物、不列在清單與搜尋）。

索引檔（`bestiaryIndex` 清單列、`bestiaryLabels`，以及野獸 `type: beast` 的完整資料與共用句 `bestiaryBeasts`：荒野形態的規則同步讀）同步 `defer` 載入；其他怪物的完整資料（`bestiaryData`）延遲載入、離線版內嵌。

經 `bestiary.js` 的 `BestiaryCatalog`（`list()`、`findByName()`、`load()`、`get()`、`renderCard()`、`getTabletopView()`）讀取；選單「怪物資料」查詢視窗與書籤在 `bestiary-viewer.js`（`BestiaryViewer`）；資料卡在瀏覽器裡由結構畫，自訂生物共用這條資料卡呈現路徑，建置用同一支把每隻都畫一次。

內容檔沒有英文原文（只有 `nameEn`）；M3 的翻譯工具在 `tools/bestiary/`（讀外部英文檔，不在 `npm test`）。

### 魔法物品

`magic-item-content.generated.js`：`magicItemRules`、`magicItemLabels`、`magicItemBaseLists`，經 `magic-items.js` 的 `MagicItemCatalog` 讀取；魔法物品一件一檔，放在 `content/srd/magic-items/`，獨立於裝備資料。

`magic-item-text.generated.js`：魔法物品說明的 HTML，網頁版延遲載入（`MagicItemCatalog.loadText()`／`getText()`）、離線版內嵌。

內容檔只放中文和 `nameEn`。

### 裝備與工具

`tool-content.generated.js`、`equipment-text.generated.js`、`equipment-content.generated.js`：裝備與工具（`content/srd/equipment/` 的七個檔），取代原本手寫的 `tool-data.js`、`equipment-data.js` 與 `equipment-notes.js`、`equipment-shop.js` 裡的資料，全域名稱與內容不變，index.html 照原本的位置同步 `defer` 載入（不延遲載入）：`ToolProficiencyCatalog`；`WEAPON_RULE_DESCRIPTIONS` 與裝備頁三段說明原文 `EQUIPMENT_NOTE_SECTIONS`（在 `equipment-notes.js` 之前）；`weapons_simple_melee` 等武器清單、特殊武器 `weapons_special`、武器定義 `EQUIPMENT_WEAPON_DEFINITIONS` 與屬性名稱 `EQUIPMENT_WEAPON_PROPERTIES`（`weapons.yaml` 是結構化欄位，四個清單的中文欄位由建置組回）、`armors`、`shield`、`EQUIPMENT_*` 物品欄資料與商店分類 `EQUIPMENT_SHOP_LAYOUT`。

商店品項 `EQUIPMENT_SHOP_ITEMS` 仍由 `equipment-notes.js` 在開頁時從說明原文整理，建置照同樣的算法比對物品欄基準檔。

持久化 ID 的基準檔、允許更新的條件與 `npm run build -- --update-id-baseline` 見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。產物名稱、讀取 API 與載入方式變動時，也必須檢查驗證腳本、離線建置及 PWA 核心清單。

## 共用計算與職業讀取

`character-rules.js` 的函式直接掛在 `window`，沒有 `CharacterRules` 物件。規則計算取得職業與等級一律經 `getCharacterClassEntries(state?)`、`getCharacterTotalLevel(state?)` 與以下用途對應的 API，不直接由 `#class`／`#level`／`#subclass` 推算兼職規則。

`getCharacterClassEntries(state?)` 回傳職業項目陣列，項目的主要欄位是 `{ classId, level, subclassId }`。有可辨識的起始職業時，起始職業在第一筆；開啟兼職時，後面接著可用的其他職業。

- 未選起始職業，或起始職業既沒有可用規則、也不是可辨識的自創職業 ID 時，回傳 `[]`。
- 起始職業是可辨識的自創職業 ID，但作品缺失時，仍保留一筆 `{ classId, level, subclassId: "", missing: true }`，再接上可用的其他職業；不能把所有「找不到職業」情況一律當成空陣列。
- 其他職業由 `getOtherClassEntries()` 讀取，只帶已掛載的職業；待選、未知與重複職業略過。這是規則讀取清單的篩選，角色存檔中的原值依 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md) 保留。
- 找不到自訂子職時，空字串是對應項目的 `subclassId`；`getCharacterClassEntries()` 本身仍回傳陣列。`getSelectedSubclassId()` 在該缺失情況下回傳空字串，角色保存的子職選擇 ID 不因規則讀取而清除。

| 計算用途 | 等級與職業來源 |
| --- | --- |
| 熟練加值、種族、專長、戲法傷害成長 | 總等級，經 `getCharacterTotalLevel(state?)`。 |
| 職業能力、子職能力、戲法數、準備數、法術位、職業資源 | 該職業的職業等級，經 `getCharacterClassLevel(職業 ID)`；沒有該職業時為 0，`hasCharacterClass()` 用於判斷是否具有該職業。 |
| 1 級 HP、生命骰種類、豁免與職業全套熟練、初始裝備、準備法術的職業 | 起始職業，經 `getCharacterStartingClassEntry()`。 |

舊程式「等級空白算 0」「沒選職業照讀等級欄」的讀法用 options（`{ blank }`、`{ withoutClass: true }`）保留，`isCharacterLevelSet()` 判斷等級欄有沒有填。

職業區塊與職業頁的表單操作（子職、等級選單、職業選項記憶、頁面內容、表單是否填完、變動偵測），以及讀取存檔物件的 `state.class`／`state.level`，仍可直接處理控制項或資料中的選擇原值；用於規則計算時，改由上述職業 API 取得對應來源。

法術位與施法方式看「職業＋子職」：`getSpellSlotCounts()`、`classCanAccessSpellLevel()` 也吃一筆 `{ classId, level, subclassId }`（舊的職業 ID＋等級寫法不看子職），`getClassEntrySpellcasting()`、`getClassEntryCasterLevel()`；子職的三分之一施法（`third`）照兼職施法者表重現。

修改這些路徑時，依當次資料流核對實際呼叫端是否符合上述契約。

### 分享模式的限定例外

「規則以內容檔為準」的唯一例外是分享模式換法術的職業表：只有分享模式用得到，寫在 `share-readonly.js` 的 `SPELL_CHANGE`，不進內容檔；只有分享模式的法術頁、準備視窗與寫入防護讀這張表，一般角色卡的規則不得引用它。

## 兼職

`__multiclass`、`__hitDiceUsed` 的完整格式、預檢、未知職業保留、版本保護與控制項的儲存歸屬見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。本節維護功能計算與 UI 協作。

### 職業選項容器

兼職職業的職業選項：每個兼職職業在特性視窗有一個常駐的「特性」容器（`class-features-ui.js` 的 `renderMulticlassFeatureContainers()`，`#classFeatures-<職業>`），控制項照原 ID、標 `data-state-transient` 與 `data-multiclass-option`，值只存在那一筆的 `options`（擁有者是兼職的魔能祈喚、超魔法也是）；讀勾選的規則要分職業時用 `character-rules.js` 的 `isCharacterClassOptionChecked(optionId)`（起始職業讀頁面、兼職讀 `options`）；換掉或移除兼職時職業選項記進職業選項記憶、再加入時還原；分享照那個職業的等級篩（`index.html` 的 `isClassFieldRelevant()`）。

### 開關、職業視窗與總等級

畫面在 `multiclass-ui.js`（`MulticlassUI`，defer）：漢堡選單「設定」區的「開放兼職」開關（`#multiclass-toggle`，`data-state-transient`，狀態就是 `__multiclass.enabled`；開關不確認，還有兼職時不能關）、角色能力視窗「兼職：〇〇」打開的兼職視窗（`openAddDialog()`）、數值頁職業卡片的兼職區塊與最上面一框（角色名稱到種族三列）的收合（裝置偏好 `dnd.basicOverviewCollapsed.v1`，在 `APP_STORAGE_KEYS`）；角色能力視窗的「正在看的職業」與標題下一行在 `class-features-ui.js`（`renderClassView()`，見 BEHAVIOR.md「換職業與角色能力視窗的「正在看的職業」」）；兼職的職業、等級、子職、地貌下拉（`multiclass-class-<n>` 等）只是 `__multiclass` 的鏡像（`data-state-transient`、分享頁用 `disabled` 鎖，`data-share-identity`），寫入經 `setCharacterMulticlassState()` 後照改等級的同一串重算；兼職德魯伊的地貌存在那一筆的 `options.values["druid-land"]`。

預檢會拒絕的重複職業與超過 20 級由下拉停用選項先擋（起始職業下拉只改選項的 `label`，`option.text` 照舊是職業名稱）；畫面的總等級（`#character-total-level`）與 20 級上限連待選、找不到的職業一起算（同預檢），規則的總等級照舊經 `getCharacterTotalLevel()`。

屬性 13 的提醒經 `MulticlassUI.getPrerequisiteIssues()` 進提醒清單、不進匯出前檢查。

見 BEHAVIOR.md「兼職的畫面」。

### 生命骰

生命骰讀取一律經 `getCharacterHitDice()`（每個職業一筆；沒開兼職時是起始職業讀 `#lifedicen`），寫入經 `index.html` 的 `setCharacterHitDiceRemaining()`；數值頁的生命骰按鈕 `#hit-dice-button` 與視窗在 `MulticlassUI.openHitDiceDialog()`，跑團一職業一列、短休選骰子在 `tabletop-resources.js`，`TabletopMode.spendHitDice({ classId })`。

見 BEHAVIOR.md「兼職的生命骰」。

### 熟練、專長格與最大 HP

熟練、專長格、HP：護甲、武器、工具熟練一律經 `getCharacterProficiencySources()`（起始職業全套、其他職業只有內容檔 `multiclass` 那一份）；兼職工具列（`multiclass-tool-<職業>-<n>`，`data-state-transient`）是那一筆 `options.values["multiclass-tool-<n>"]` 的鏡像；兼職職業的專長格控制項 `feat-choice-<職業>-…` 收在數值頁專長卡片隱藏的 `#multiclass-feat-choices`（頂層 ID 照存），玩家在專長列選；兼職職業的選項勾選讀 `isCharacterClassOptionChecked(選項 ID)`；最大 HP 經 `getCharacterMaxHpBreakdown({ classes })`。

見 BEHAVIOR.md「兼職的熟練、專長格與 HP」。

### 法術位與施法屬性

法術：法術位經 `getCharacterSpellSlots()`（合併、契約另算，`{ slots, pact, slotsArePact }`），兼職職業的施法屬性存在那一筆的 `options.values["mc-spellcasting-ability"]`（`get／setCharacterSpellcastingAbility()`；鍵刻意不是頁面控制項 ID），準備的法術照 `spellClass` 算那個職業的名額與清單，職業選項控制項的值（例如兼職德魯伊的地貌）經 `getCharacterClassControlValue()`；見 BEHAVIOR.md「兼職的法術」。

### 職業資源、AC、速度、額外攻擊與 PDF

職業資源（`getCharacterResourceSpecs()`）、AC（`getArmorClassFormula()`／`getArmorClassBreakdown()`）與速度吃 `classEntries`，每個職業看自己的職業等級（AC 多種職業算法擇最高、速度加值都加、同名資源標籤加「（職業名）」）；規則程式讀其他職業的職業選項值一律經 `getCharacterClassOptionValue(職業, 控制項 ID, state?)`，讀檔與分享看讀檔資料的職業用 `index.html` 的 `stateHasClass()`；額外攻擊的次數寫在內容檔 `extraAttack`（不疊加，`action-panel.js`）；PDF 兩個以上職業時每個職業一段（`pdf-field-map.js` 的 `getPdfClassStates()`）。

見 BEHAVIOR.md「兼職：跑團資源、AC、額外攻擊、PDF」。

## 物品欄與裝備

物品欄資料由 `inventory.js`（`Inventory`）管理，標籤介面在 `inventory-ui.js`。`__inventory`、裝備補齊、舊文字轉換、裝備實例、同調／次數／彈藥與遺失作品的存檔契約見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)；自創物品的作品格式見 [HOMEBREW.md](HOMEBREW.md)。

### 裝備下拉、固定選項與徒手來源

裝備下拉只列物品欄有的物品，仍對不上的選擇保留並標示，不自動清掉；唯一例外是主手／副手一律有的固定選項「徒手」（武僧是「武藝」）、「臨時武器」（旁邊的「投擲」勾選 `mainHandImprovisedThrown`／`offHandImprovisedThrown` 決定近戰或投擲），它們不是物品、不從物品欄拿，判斷用 `isFixedHandChoice()`／`isUnarmedHandChoice()`／`isImprovisedWeaponName()`（`index.html`）。

徒手打擊有兩種以上來源（給予的 `unarmedStrike`、魔法物品、武藝）時選用哪一種，存在角色欄位 `unarmedStrikeSource`（`feat:<ID>`、`item:<id>`、`martial-arts`，空值＝預設骰子最大的；來源不在時保留值、改用預設並標示），攻擊列、摘要、跑團與 PDF 一律經 `getUnarmedStrikeChoice()`。

特殊武器、特殊護甲（定義的分類 `special`／「特殊」）只在角色熟練時列在下拉，已裝備後失去熟練時保留並標「（沒有熟練）」、不卸下；物品欄照常顯示。

物品可以當武器拿的對照是 `EQUIPMENT_WIELDED_AS`（法杖 → 長棍、鏈條 → 特殊武器「鏈條（武器）」），裝備時拿走那件物品。

### 實例、合併與純文字模式

`Inventory.syncEquipped()` 以執行時的 `slot` 對應裝備，`Inventory.merge()` 處理玩家拖曳合併；載入後總數不變、使用次數不丟失。帶次數池、自創物品、儲法實例各有禁止合併的規則，不可把「同名」當成可合併的充分條件。完整資料契約見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

`textOnly: true`（「只以文字管理物品」）時物品欄是空的，裝備下拉、商店與快速創角回到攜帶物品文字的做法。

### 魔法裝備名稱與手持物品

主手／副手／護甲欄位的值，魔法款就是自己的顯示名稱（`MagicItemCatalog.getDisplayName()`，例如「長劍+2」「焰舌（長劍）」），載入時依名稱到物品欄拿同名那一件，沒有就比照普通裝備補上；手持類的非武器魔法物品（內容檔 `use: held`／`wornOrHeld`，例如魔杖）也放進主手／副手，值同樣是顯示名稱，`resolveEquipmentName()` 回傳的 `base` 是空字串，不是武器（`getHeldMagicItem()`）；所有魔法武器、護甲、盾牌與手持物品的可能名稱彼此唯一、也不與普通品名相撞，由建置檢查。

### 自創裝備、遺失作品與顯示名稱

內容庫的自訂物品在物品欄是 `magic: { id: "user-item-…" }`（魔法武器・護甲另有基本款 `itemId`；新武器、新護甲的 `itemId` 是自己的目錄名稱，新盾牌是「盾牌」），作品找不到時這一筆保留、名稱寫「找不到的自創物品」、效果不算，裝備欄位的值保留並標「（找不到）」（`index.html` 的 `formatEquipmentName()`）；自訂物品的名稱（裝備欄位的值）一律以「(自訂)」結尾，內建品名與魔法物品的所有可能名稱不得有「(自訂)」（建置檢查），自訂之間的重複由內容庫的 `normalizeItem` 擋；畫面上的名稱經 `MagicItemCatalog.getShownName()`（物品欄、攻擊列、裝備摘要；分享頁是「名稱(自創)」）。

### 裝備定義與基本款

由名稱查回魔法款用 `MagicItemCatalog.resolveEquipmentName()`（由目錄枚舉，不解析字串、不依賴物品欄）；查定義用 `getWeaponByName()`、`getWeaponOrShieldByName()`、`getArmorByName()`，回傳帶「基本款」的合成定義；判斷近戰／遠程、簡易／軍用／特殊、武僧武器、熟練與精通時看武器定義的欄位（`getWeaponDefinition()`：分類、近戰／遠程、屬性 id、精通；內建來自 `EQUIPMENT_WEAPON_DEFINITIONS`，魔法款與選基材的自訂物品照舊經基本款取得定義，從零定義的自訂武器由 `MagicItemCatalog.getUserWeaponDefinition()` 提供，從零定義的自訂護甲由 `getUserArmors()` 進 `getArmorByName()`），不看名稱清單；橡棍術、盾牌等仍用基本款（`getEquipmentRuleName()`、`getEquipmentBaseName()`、`isShieldItem()`），不要直接比 `名稱`。

## 固定加值與效果計算

魔法物品（含自訂物品的數值加值 `effects`；`speed`、`initiative`、`acCondition` 只有自訂物品用）固定加值的唯一入口是 `getActiveMagicEffects()`（`character-rules.js`）；專長、子職、種族、魔能祈喚的固定加值（AC 加值、無甲 AC、中甲敏捷上限、速度加值、最大 HP；豁免、檢定、先攻、攻擊、法術加值）經 `getActiveEffectSources()`，由同檔的 `getActiveEffectBonusList()`、`getActiveEffectUnarmoredAc()`、`getActiveEffectMediumArmorDexMax()`、`getActiveEffectHitPoints()`、`getActiveEffectTargetedBonuses()`、`getActiveEffectAttackBonuses()`、`getActiveEffectSpellBonuses()` 換成數字（條件 `isEffectConditionMet()`，同一個來源只算一次；浮層名稱 `formatEffectBonusLabel()`），交給 AC、最大 HP、速度、豁免、技能、先攻、攻擊列與法術的算式（`index.html` 的 `getEffectArmorClassOptions()`、`getEffectSpeedBonuses()`、`getEffectCheckRows()`、`getEffectAttackBonuses()`、`getSpellCastingBreakdown()`；荒野形態與 PDF 速度欄讀同一份），計算說明列出來源；兩邊要合併的讀取端兩邊都讀。

給予種類、玩家選擇、來源彙總與編輯器契約見 [HOMEBREW.md](HOMEBREW.md)。本節保留兩條既有計算入口與合併責任，不另建立第三條效果計算路徑。

## 職業能力、怪物與夥伴

### 內建魔能祈喚與荒野形態

`content/srd/`（[建置產物](#規則內容與建置產物)）；內建魔能祈喚是契術師附錄（`kind: invocations`）的小節，判斷特定祈喚一律用小節 `id`（`hasWarlockInvocation(id)`＝勾著而且生效），先決條件（等級、`requires`）不符的勾選保留並標示、不生效（等級不夠不能勾，先決祈喚沒勾可以先勾；`class-features-ui.js` 的 `isEffectiveInvocationInput()`），效果與提示是小節的 `grants`（經 `getActiveEffectSources()`）與 `hint`／`summary`（`tabletop-mode.js` 的 `getClassHintEntries()`），見 BEHAVIOR.md「內建魔能祈喚」。

德魯伊荒野形態的清單由怪物資料庫算出（`character-rules.js` 的 `isDruidWildShapeCandidate()`：野獸、不是集群、CR 不超過上限，含類型是野獸的自創生物（排在同 CR 最後）；`getDruidBeastForms()`，職業頁「查看其他動物」由建置用同一個判斷產生、CR 1 以下、不含自創），CR 上限是德魯伊本身的上限與給予「荒野形態 CR 上限」（`wildShapeMaxCr`，只有德魯伊的自訂子職能力，內容檔的職業／子職能力也可以寫，私人擴充用）取高的（`getDruidWildShapeMaxCr()`），`isDruidBeastAllowed()` 讀同一個數字；野獸數值經 `BestiaryCatalog.getTabletopView()`（說明分段 `textParts`：句子裡的骰子在跑團畫成可按的骰子）、資料卡經 `BestiaryViewer.createCardElement()`（怪物資料只有 SRD 版）；畫面在 `tabletop-druid.js`，找不到的自創野獸（已知形態保留不算數量、目前形態當原形）見 BEHAVIOR.md「跑團模式」的荒野形態。

自訂子職、魔能祈喚與超魔法的編輯、掛載、選擇、次數與跑團入口見 [HOMEBREW.md](HOMEBREW.md)。

### 怪物目錄、查詢、書籤與挑選

怪物資料庫（SRD 全部怪物的新格式）`content/srd/bestiary/`、`bestiary.js`（`BestiaryCatalog`，資料卡產生器；野獸的完整資料同步就有）；召喚坐騎的異界坐騎也在這裡（`summon` 法術召喚物：數值隨法術環階、不列在清單與搜尋，`getRow()`／`renderCard()` 認得，法術頁 `sheet-spells.js` 的 `openBeastReference()` 用），建置與 M3 翻譯工具 `tools/bestiary/`（見其 [README](../tools/bestiary/README.md)）；選單「怪物資料」查詢視窗、書籤與挑選模式 `bestiary-viewer.js`（`BestiaryViewer`：`open()`、`openPicker()`（`chooseLabel`／`cardChooseLabel` 換按鈕字：插入生物名稱、從怪物資料複製）、`openCard()`、`createCardElement()`（嵌在原地的資料卡：德魯伊、職業頁浮層 `rule-tips.js`、法術頁的野獸按鈕）、`decorateCard()`、`linkCreatureNames()`；資料卡的裝備連結讀 `search.js` 的 `hasEquipmentDetail()`）。

自創生物的編輯入口與內容契約見 [HOMEBREW.md](HOMEBREW.md)，書籤的裝置儲存、未知 ID 與分享例外見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

### 異獸之友

原創擴充「異獸之友」的夥伴區塊、挑選視窗與缺項提醒在 `feat-ui.js`（`syncBeastCompanionBlocks()`、`openBeastCompanionPicker()`；跑團「指揮夥伴」的資料卡 `createBeastCompanionTabletopCard()` 由 `tabletop-actions.js` 接上，PDF 第三行在 `pdf-field-map.js`）：夥伴存在角色欄位 `beastCompanion`（`index.html` 的隱藏欄位，autosave／JSON／分享，分享只在有這個專長時帶），值是通用的生物 ID（怪物資料庫的 SRD slug 或自訂生物的作品 ID `user-creature-…`，自訂生物照同樣的條件挑），資料找不到、超過 CR 上限或不符合條件時保留原值並標示、提醒，不自動清掉；挑選條件與 CR 上限寫在程式（以專長 ID 判斷），挑選視窗是怪物資料查詢視窗的挑選模式（`BestiaryViewer.openPicker()`，條件由 `feat-ui.js` 傳入），資料卡讀 `BestiaryCatalog.renderCard()`、連結經 `BestiaryViewer.decorateCard()`

## 功能與模組對照

以下是定位入口。資料格式查資料相容文件，自創作品細節查房規文件，行為理由查 [BEHAVIOR.md](../BEHAVIOR.md)。

| 範圍 | 入口 |
| --- | --- |
| 共用計算／兼職規則 | `character-rules.js`；見本文件「共用計算與職業讀取」「兼職」 |
| 內容檔與讀取產物 | `content/srd/`；見本文件「規則內容與建置產物」 |
| 背景 | `content/srd/backgrounds/`；自創背景與選單同步見 [HOMEBREW.md](HOMEBREW.md) |
| 種族 | `content/srd/races/`；自創種族、overlay、特質與選單同步見 [HOMEBREW.md](HOMEBREW.md) |
| 專長 | `content/srd/feats/`、`feat-ui.js`；共用給予與自創專長見 [HOMEBREW.md](HOMEBREW.md) |
| 工具 | `content/srd/equipment/tools.yaml`；`tool-content.generated.js` 的 `ToolProficiencyCatalog` |
| 法術 | `content/srd/spells/`、`spell-list.js`（`SpellCatalog`）建立索引與 API；SRD 譯文檢查 `tools/spell-reference/`；給予法術、自創法術與說明填空見 [HOMEBREW.md](HOMEBREW.md) |
| 魔法物品 | `content/srd/magic-items/`、`magic-items.js`（`MagicItemCatalog`）；魔法商店模式與取得視窗 `magic-item-shop.js`（`MagicItemShop`）；自創物品層、詳情與編輯器見 [HOMEBREW.md](HOMEBREW.md) |
| 裝備與商店 | `content/srd/equipment/`；裝備頁、商店品項整理與武器規則浮層 `equipment-notes.js`，商店視窗 `equipment-shop.js`；物品欄 `inventory.js`、`inventory-ui.js` |
| 自創房規資料庫總覽與「從 JSON 檔加入」 | `user-content.js` 的 `openLibraryOverview()`、`showMergeOutcome()`、`mergeLibrary()`；`index.html` 的 `addUserLibraryFromJsonFile()`；見 [HOMEBREW.md](HOMEBREW.md) 與 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md) |
| 狀態、神祇 | `condition.js`、`deity-info.js` |
| 規則說明提示框（技能／規則詞表、技能／狀態／野獸浮層、數字的計算浮層與計算說明視窗） | `rule-tips.js`（計算內容由 `index.html` 的 `getCalculationTip()` 提供）；野獸浮層的資料卡 `bestiary-viewer.js` 的 `createCardElement()`（只有怪物資料庫的 SRD 版） |
| 角色卡 DOM、初始化、持久化、分享 | `index.html` |
| 分享模式的鎖定、換法術職業表、AC 提示 | `share-readonly.js` |
| 創角 | `quick-build.js` |
| 職業能力 UI 與選項記憶（含背景選擇記憶） | `class-features-ui.js`、`class-option-memory.js` |
| 兼職的開關（選單）、兼職視窗、數值頁的兼職區塊與收合、生命骰視窗 | `multiclass-ui.js`（`MulticlassUI`）；角色能力視窗的正在看的職業、標題下一行、「特性」頁籤的職業頁籤列與兼職職業的容器在 `class-features-ui.js`，選職業動畫 `class-ritual.js`（`ClassRitual`） |
| 專長列 | `feat-ui.js` |
| 技能／工具熟練與專精的缺項與多勾提醒 | `proficiency-check.js`（`ProficiencyCheck.getIssues()` 缺項、`getExtraIssues()` 多勾，只做提醒，算法與加新來源的方式見檔頭；呼叫端用 `?.`，拿掉檔案時退回舊的三條提醒，見 BEHAVIOR.md「技能」） |
| 法術頁、衍生法術、法術管理、法術書 | `sheet-spells.js`、`spell-sources.js`、`spell-management.js`、`spellbook.js` |
| 搜尋 | `search.js` |
| 動作 | `action-panel.js` |
| 跑團模式 | `tabletop-mode.js`（`TabletopMode` 共用狀態與公開 API），子模組 `tabletop-*.js` 經 `TabletopMode`、`SpellCatalog`、`character-rules.js`、`DiceRoller` 協作 |
| 開關狀態 | `TabletopMode.getStateDefinitions()`、`getActiveStateIds()`、`isStateActive()`、`startState()`、`endState()`、`getCastingBlocker()`；跑團加值經 `getEffectSources()`。`tabletop-states.js`（`TabletopStates`）畫總覽卡、狀態列與行動控制項；`creature-dialog.js`（`CreatureDialog`、`TabletopPolymorph`）接怪物資料、HP、骰式與次數。 |
| 擲骰 | `dice-roller.js`（`DiceRoller` 是擲骰與歷史的唯一入口；唯一例外是吞噬袋刻意隱藏的計時骰，在 `inventory-ui.js`，見 BEHAVIOR.md） |
| 導覽 | `onboarding-tour.js` |
| 分頁滑動換頁、觸控點分頁的轉場 | `page-swipe.js`（只管畫面，切換仍走 `showTab()`／`TabletopMode.setPanel()`） |
| PDF | `pdf-launcher.js`、`pdf-export.js`、`pdf-field-map.js`（魔能祈喚、超魔法的名稱一行接上生效的自訂作品，經 `UserContent.getActiveClassOptionNames()`） |
| Legal／About | `legal-about.js`、`legal-modal.js` |

### 穩定動作 key

跑團非法術能力使用穩定 key；key 或分類變更須相容自訂動作、隱藏偏好與持久化。

授權範圍與 README Attribution 見 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 待核對的原文範圍

本節保留既有章節入口。建置範圍與職業 API 回傳型別已分別記在[規則內容與建置產物](#規則內容與建置產物)及[共用計算與職業讀取](#共用計算與職業讀取)；自創效果與選擇欄位的契約見 [HOMEBREW.md](HOMEBREW.md)。開發階段的進度紀錄不再作為現行功能規範。
