# 自創房規資料庫技術契約

本文件維護自創作品的結構、掛載方式、效果來源、選擇狀態及專屬 UI 契約。修改相應功能時閱讀需要的章節；不要求每次任務通讀全檔。

現行工作區以 IndexedDB 為資料來源。原文仍保留 `dnd.userContentLibrary.v1` 單格、跨分頁 `storage` 事件與舊版資料搬遷的相容入口；儲存層、版本、不可讀資料保護、匯入合併與分享隔離，以 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md) 為主要維護位置。產品刻意的行為與例外另查 [BEHAVIOR.md](../BEHAVIOR.md)，外觀與互動查 [DESIGN.md](../DESIGN.md)，驗證方式查 [TESTING.md](TESTING.md)。

## 閱讀索引

| 修改範圍 | 本文件入口 |
| --- | --- |
| 總覽、來源標籤、種類與容量 | [入口與共用慣例](#入口與共用慣例) |
| 專長、共用效果與文字填空 | [專長與共用給予](#專長與共用給予) |
| 主職、子職、施法與能力選項 | [主職與子職](#主職與子職) |
| 魔能祈喚、超魔法 | [官方選項庫](#官方選項庫) |
| 掛在角色上的自建選項庫 | [玩家建立的選項庫](#玩家建立的選項庫) |
| 種族或背景 | [自訂種族](#自訂種族)、[自訂背景](#自訂背景) |
| 法術作品與給予法術 | [自創法術](#自創法術)、[給予法術](#給予法術) |
| 生物與文字中的生物連結 | [自訂生物](#自訂生物) |
| 物品定義、加值、次數與施法 | [自訂物品](#自訂物品) |
| 相容邊界、歷史資料與維護依據 | [待核對事項](#待核對事項) |

## 入口與共用慣例

### 總覽與作品種類

選單「角色資料」區的「自創房規資料庫」是自訂內容的總覽入口。總覽在 `user-content.js` 的 `openLibraryOverview()`；「從 JSON 檔加入」的結果視窗為 `showMergeOutcome()`，合併為 `mergeLibrary()`；入口按鈕、選檔與預檢（照 JSON 匯入）在 `index.html` 的 `addUserLibraryFromJsonFile()`。完整匯入流程見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

| 作品種類 | 內容庫欄位 |
| --- | --- |
| 自訂專長 | `feats` |
| 自創主職 | `classes` |
| 自訂子職 | `subclasses` |
| 自訂種族 | `races` |
| 自訂背景 | `backgrounds` |
| 自創法術 | `spells` |
| 自訂物品 | `items` |
| 官方選項庫裡的自創魔能祈喚、超魔法 | `classOptions` |
| 玩家建立的選項庫 | `optionLibraries` |
| 自訂生物 | `creatures` |

作品與角色選擇分開：角色記錄選了哪個作品；作品讀寫走既有 `UserContent` 與儲存 API。總覽入口之外，原文明定的捷徑（例如物品欄自訂物品）依各章節保留。

### 來源標籤

作品名稱後的來源標籤「自創」只在下拉選單最後一組 `<optgroup>`（裝備下拉是最後的「自創武器／自創盾牌／自創物品／自創護甲」標題）、分享頁、「自創房規資料庫」總覽與怪物資料（清單列與資料卡標題下）出現，其他地方（含 PDF）只寫名稱；字樣與組名在 `character-rules.js` 的 `CONTENT_SOURCE_LABELS`／`formatUserContentName()`／`getUserContentGroupLabel()`，分組選單用 `sheet-utils.js` 的 `appendUserGroupedOptions()` 等（見 BEHAVIOR.md「自訂內容庫」）。

### 容量與正式檢查

每一種都有正式檢查，作品裡的物件鍵使用英文；工作區的十類作品數量依 `ADD_LIMITS`，讀檔與新增的各類總額相同。

同職業的子職另以 `SUBCLASS_LIMITS.perClass` 限制；魔能祈喚與超魔法新增各依 `CLASS_OPTION_ADD_LIMITS`。

舊檔及本機搬遷可保留超過單項新增上限的官方選項，但兩類合計仍受讀檔上限約束。

數量及文字額度見 [工作區容量決策](../TWD20-IMPLEMENTATION-DECISIONS.md#最終容量與新增額度)，修改時可用 `node validate-ui.js --library-limits-only` 驗證。

各作品段落的文字額度依 `user-content.js` 的現行常數與正規化檢查記載；作品數量、單欄文字上限、作品文字總額及備份封套大小分別檢查，不得互相替代。新增／編輯限制與舊檔讀取的相容額度也須分開，背景的具體差別見[自訂背景](#自訂背景)。修改容量時同步核對 `ADD_LIMITS`、各類 `*_LIMITS`、相關正規化函式、編輯器、驗證與容量決策文件。

## 專長與共用給予

### 編輯與既有來源

自訂專長由 `user-content.js` 的 `UserContent` 管理，新增與編輯只從「自創房規資料庫」總覽進去。作品與角色選擇的保存、JSON／分享所帶的 `__userContent` 見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。內容檔專長在 `content/srd/feats/`，建置與讀取入口見 [ARCHITECTURE.md](ARCHITECTURE.md)。

自創專長可用專長 ID 定義一個開關狀態。開關狀態的版本與持久化保護見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。

### 給予種類、效果來源與共用元件

自訂內容的給予（屬性+1、豁免、技能熟練與專精提醒、工具名額、語言、傷害抗性與免疫、狀態免疫、檢定優勢與劣勢、黑暗視覺、移動、死亡豁免最低值、荒野形態 CR 上限（只有德魯伊的自訂子職能力，編輯視窗的 `allowGrant`）、護甲（含特殊與指定護甲）、武器（分類、指定武器、有屬性的某分類，三種寫法取聯集）與精通、徒手傷害（骰子、類型、屬性），以及固定加值（AC 加值、無甲 AC、中甲敏捷上限、速度加值、最大 HP，以及豁免、檢定、先攻、攻擊、法術加值；角色卡、跑團、荒野形態與 PDF 一起算，計算說明列出來源；內容檔專長防禦、強韌體魄、迅捷步法、箭術、警覺也寫成給予，另見 [ARCHITECTURE.md](ARCHITECTURE.md) 的物品與效果計算；萬事通照 SRD 只加在沒有熟練、也沒有其他熟練加值的技能檢定，`character-rules.js` 的 `getJackOfAllTradesBonus()`））一律經 `getActiveEffectSources()`（`character-rules.js`；現在是專長、自訂子職能力（跟著職業等級）、內建與自訂魔能祈喚（勾著而且生效）與自訂種族特質（跟著角色等級），以及生效中的自訂物品（不改數字的效果）；內建魔法物品與數字類的加值照舊在 `getActiveMagicEffects()`，要合併的讀取端兩邊都讀；玩家選的已換成那一格選的值，彙總與優勢、劣勢用同檔的 `getActiveEffectSummary()`、`getActiveEffectAdvantages()`、`getActiveEffectDisadvantages()`，附來源的清單、取最大的數字與移動用 `getActiveEffectValues()`、`getActiveEffectNumbers()`、`getActiveEffectMovement()`）。

### 「選擇」欄位與生效中的玩家選擇

自訂專長的 `choices` 是獨立的選填資料，由 `normalizeChoices()` 檢查後保存；目前不顯示在角色卡，也不參與數值填空或效果計算。共用格式的註解提到子職能力與種族特質，不代表這些作品已接上同一個 `choices` 編輯或生效流程。

| 欄位或機制 | 現行用途 |
| --- | --- |
| 專長作品的 `choices` | 僅檢查與保存選擇組資料；不能因角色卡不使用而丟棄。 |
| `grants` 中的「玩家選」 | 依角色實際選值產生效果；專長使用專長列的選擇控制項，子職能力與種族特質使用 `__userContentPicks`，經既有 `getActiveEffectSources()` 路徑計算。 |
| 能力的 `optionSet` | 角色選取的選項 ID 存在 `__userContentPicks` 的 `options`；選項的固定 `grants` 在該選項生效時納入計算。 |

這三種機制的資料、顯示與生效條件須各自維持，不能把 `choices` 的限制套用到所有玩家選擇。

### 編輯元件與文字別名

編輯視窗的「給予」區塊是共用元件 `createGrantEditor()`，跑團提示是 `createHintEditor()`；能寫名稱的欄位旁的 (i) 名稱提示由 `attachNameTips()` 提供（`UserContent` 匯出，專長、子職、自創法術、跑團自訂按鈕、自訂種族與物品等編輯入口共用）。各入口可用的給予種類與文字替換範圍仍依其編輯器設定，不因共用元件而自動擴大。

說明的名稱與舊名稱別名（`{法術攻擊}`→`{法術命中}`、`{DC力量}`→`{力量DC}`）在同檔的 `TEXT_NAMES`／`NAME_ALIASES`。

內容檔專長的跑團提示寫在專長的 `hints`（`tabletop-mode.js` 的 `getContentFeatHintEntries()` 讀），不再寫死專長名稱；內容檔專長也能給法術（`spells`、`spellAbility`，形狀同自訂專長，見本文件「給予法術」）。

「異獸之友」的夥伴挑選、通用生物 ID、缺項保留、跑團資料卡與 PDF 入口見 [ARCHITECTURE.md](ARCHITECTURE.md)；自訂生物的刪除與分享關聯見[自訂生物](#自訂生物)。

## 主職與子職

### 自創主職的已記載契約

自創主職使用內容庫的 `classes`。上傳原文未在此段列出完整主職 schema；其角色版本、受保護 autosave、職業書法術與自訂變身記錄的跨版保護見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)。自創主職與子職按鈕的法術位扣除契約見下節。

### 子職掛載、能力 ID、等級表、資源與跑團按鈕

自訂子職（`subclasses`，`user-sc-` 加 8 碼）由 `attach()` 掛進 `classRules[職業].subclasses`、`classFeatures`（職業頁段落）與 `classTabletopText`（拿下時還原，改了 `markClassContentChanged()`），角色的值就是 `#subclass`；能力 ID 是 `<子職 ID>-f<序號>`。

子職的等級表（`table`，最多 3 欄、1～20 級往後沿用）、能力的次數資源（`resource`，掛進 `classRules` 子職能力的 `resource`，key `<能力 ID>-r`，次數在 `userUses`，`getCharacterResourceSpecs()` 照職業資源算；用掉的次數在跑團狀態 `builtInResourceUsage`，autosave 保留、分享不帶）與跑團按鈕（`actions`，key `<能力 ID>-a<n>`，扣這項能力、同子職另一項能力或 `SUBCLASS_CLASS_RESOURCES` 開放的職業資源，點數池一次 1～5 點）格式見 `user-content.js` 的註解；子職的說明與骰式另外認得 `{職業等級}`、所屬職業的特性表欄位（`CLASS_TEXT_FIELDS`）與等級表欄名（`subclassNameContext()`，其他作品不認得）；自創主職、子職按鈕也可用 `{ from: "spellSlot", minLevel: 1～9 }`，以 `TabletopMode` 的現有法術位扣除流程保存用量。

### 子職成為施法者

成為施法者：本身不會施法的職業（內容檔 `progression: none`：野蠻人、戰士、武僧、盜賊）的子職可以寫 `spellcasting: { progression: "third", list: 會施法的職業 ID, ability: int|wis|cha, cantrips: [{ level, value 0～6 }], prepared: [{ level, value 1～25 }] }`（每級數字只寫有變的等級、等級遞增、數字不變少，準備法術第一列是子職取得的等級，清單沒有戲法時 `cantrips` 是空陣列；格式在 `normalizeSubclassCasting()`，不加內容庫版本：尚未支援此欄位的舊版頁面會將它當成未知欄位原樣保存，但不會據此讓角色施法），`attach()` 掛成 `classRules` 子職的 `spellcasting: "third"` 與 `spellcastingRules`（`{ list, ability, cantrips: { 等級: 數量 }, prepared: {…} }`，內容檔子職同一個形狀）；法術位經共用職業與兼職公式計算（不存），準備數、戲法數、戲法可不可以選、法術清單經 `character-rules.js` 的 `getPreparedSpellLimit()`／`getClassCantripLimit()`／`classCanAccessSpellLevel()`（吃 `{ classId, level, subclassId }`）與 `getClassBaseSpellListId()`／`getClassSpellListIds()`／`getSubclassSpellcastingRules()`；角色沒有新欄位（施法屬性照舊由玩家在法術頁選，作品的屬性只寫在提醒與準備法術視窗），準備的法術照舊記 `spellClass` 是角色的職業；職業頁不自動產生施法說明（建立者在能力裡自己寫，編輯視窗有插入範本的按鈕）；換法術的時機不寫在作品裡（分享頁不能換）。

見 BEHAVIOR.md「成為施法者」。

### 玩家選擇、能力選項與介紹

子職能力「玩家選」的值存在角色欄位 `__userContentPicks`（`{ 能力 ID: { saves|languages|resistances|advantage|mastery: [值…], options: [選項 ID…] } }`，autosave、JSON、分享都帶，`isValidPickState()` 檢查），職業頁上的下拉與勾選框只是鏡像（`data-state-transient`）；自訂種族特質也共用這個角色欄位。

能力的選項清單（`optionSet`，每項能力最多一份：單選組 2～4 選 1、`changeOn` 是 `rest`／`never`／`longRest`；從清單選 N 項 2～30 項、`count` 是數字或等級表數字欄；選項 ID `<能力 ID>-o<n>`，選項的 `grants` 只收固定值、選了才經 `getActiveEffectSources()` 生效；選項說明與能力說明分開計額：每個選項最多 1000 字、同一子職的選項說明合計最多 12000 字，依 `SUBCLASS_LIMITS.optionText`／`optionTextTotal`；能力說明合計最多 10000 字，依 `SUBCLASS_LIMITS.subclassText`）：角色勾的存在 `options`（照勾選先後，前 N 個生效，多的與找不到的保留並標示），可以換的單選組由 `UserContent.getRestOptionGroups()`／`setRestOptionChoice()` 接進休息視窗，跑團文字經 `renderUserFeatureTabletopText()`（總覽與按鈕說明接選的選項）與 `getSubclassFeatureLabel()`。

子職介紹（`intro`，依 `SUBCLASS_LIMITS.intro` 最多 600 字，純文字、可以換行，不做數值填空、不計入能力說明合計 10000 字，只在有寫時存）顯示在職業頁這個子職第一項能力上方與總覽卡片的第一行。自訂種族與背景也有 `intro`，各自採用所屬作品類型的額度，見[自訂種族](#自訂種族)與[自訂背景](#自訂背景)。

角色選的自訂子職找不到時，角色資料與選單保留原選擇 ID，選單增加停用的「找不到的自創子職」。規則讀取時，`getSelectedSubclassId()` 回傳空字串；`getCharacterClassEntries()` 仍回傳職業項目陣列，對應項目的 `subclassId` 為空字串，表示該項目沒有可用的子職規則。這是衍生讀取結果，不能用來清除存檔中的原 ID。職業缺失、空陣列與 `missing: true` 的差別見 [ARCHITECTURE.md「共用計算與職業讀取」](ARCHITECTURE.md#共用計算與職業讀取)。

### 子職編輯與呼叫入口

自訂子職 `user-content.js`（`openSubclassEditor()`，入口只在「自創房規資料庫」總覽；職業頁段落與玩家選 `decorateSubclassFeatures()`，由 `class-features-ui.js` 的 `updateClassFeature()` 呼叫；跑團文字 `renderUserFeatureTabletopText()`，由 `action-panel.js` 讀；選項清單與子職介紹也在這裡（職業頁 `appendSubclassOptions()`、休息視窗 `getRestOptionGroups()`）；子職選單與找不到時的處理在 `class-features-ui.js` 的 `syncSubclassOptions()`／`restoreSubclassSelection()`，其他分頁刪掉時由 `watchStorage()` 標記後重跑；次數資源與按鈕掛進 `classRules`，跑團經 `action-panel.js` 的 `getClassActionRules()` 與 `tabletop-actions.js` 的「使用能力」（點數池扣 `resourceCost` 點，確認視窗的精簡寫法全站共用）），見本文件相應作品章節與 BEHAVIOR.md「自訂子職」。

## 官方選項庫

此章維護魔能祈喚與超魔法中的自創選項；內建魔能祈喚的判定與內容檔入口見 [ARCHITECTURE.md](ARCHITECTURE.md)。

### 作品與角色勾選

官方選項庫（魔能祈喚、超魔法）裡的自創選項（`classOptions`，`user-co-` 加 8 碼，`kind` 是 `invocation`／`metamagic`、決定職業，新增上限魔能祈喚 30、超魔法 10）掛在職業頁內建清單最後（內建勾選框的 ID 與順序不動），角色勾的存在 `__userClassOptions`（`{ invocations?: [作品 ID…], metamagic?: [作品 ID…] }`，照勾選先後，autosave、JSON、分享都帶，`isValidPickState()` 檢查），卡片的勾選框只是鏡像（`data-state-transient`）；和內建一起算數量上限（玩家點的時候擋；讀檔時內建優先，多的自訂保留並標「超過數量・不生效」），先決條件不符與找不到的作品保留並標示、不生效；刪除作品時清掉目前角色的勾選。

### 給予、法術、按鈕與消耗

祈喚的給予經 `getActiveEffectSources()`（種類 `invocation`）、給予法術經 `spell-sources.js` 的祈喚法術（key 用作品 ID）、跑團按鈕（key `<作品 ID>-a<n>`，不扣資源）接在內建祈喚後面；超魔法在跑團超魔法區的「使用」扣 `cost` 點術法點（照「使用能力」）。

### 編輯、畫面、跑團與 PDF 入口

自訂魔能祈喚、超魔法也在 `user-content.js`（`openClassOptionEditor()`，入口只在總覽；職業頁卡片 `renderClassOptionCards()`、摘要 `appendClassOptionSummary()`，由 `class-features-ui.js` 的 `renderUserClassOptionCards()` 在內建清單重畫後呼叫；跑團按鈕 `getClassOptionActionEntries()` 由 `action-panel.js` 的 `getSelectedInvocationEntries()` 讀，超魔法的「使用」在 `tabletop-actions.js` 的 `renderMetamagic()`；PDF 名稱 `getActiveClassOptionNames()`），見 BEHAVIOR.md「自訂魔能祈喚、超魔法」

## 玩家建立的選項庫

選項庫（`optionLibraries`，`user-ol-` 加 8 碼，最多 8 組，每組選項 40 個、選項說明 1000 字、合計 12000 字，每個選項的跑團按鈕 3 個、給予法術 2 列，整個庫的按鈕合計 20 個、給予法術合計 20 列（只擋新增）；格式在 `user-content.js` 的 `normalizeOptionLibrary()`）：`attach` 是掛在哪裡（`class`／`subclass`／`feat`／`race`，`multiclass` 兼職的格式先留；讀到不認得的種類時庫保留、不出現），`picks` 是能選幾個（專長是數字，其他是 `[{ level, value }]`，照那個職業的職業等級或角色等級），另有照子職的等級欄 `table`、次數資源 `resource`（key `<庫 ID>-r`，用量在跑團 `builtInResourceUsage`，分享不帶；`getCharacterResourceSpecs()` 經 `UserContent.getOptionLibraryResourceSpecs()` 接上）、「使用」扣哪個資源 `spend`；選項 ID `<庫 ID>-o<n>`，可以重複選的第 2 次起是選取 ID `<選項 ID>@<k>`。

角色勾的存在 `__userClassOptions.libraries`（`{ 庫 ID: [選取 ID…] }`，照勾選先後），每一次的玩家選（給予法術、備註 `note`）在 `__userContentPicks[選取 ID]`，三條存檔路都帶；角色卡的庫只在角色符合掛的位置時出現（掛職業是角色能力視窗上排頁籤、掛子職是「特性」頁下排分頁、掛種族在種族頁特質後、掛專長在那個專長的方框裡；`class-features-ui.js` 的 `syncOptionLibraryTabs()`、`feat-ui.js` 的 `syncFeatOptionLibraries()`），找不到的選項、這台裝置沒有的庫、掛的位置找不到時勾選照留、不生效；換職業時照職業選項記憶；刪除庫時清掉目前角色的勾選；分享只帶掛在角色身上的庫與勾的選項。

效果來源種類 `option`、給予法術來源種類 `option`、跑團的庫區塊在 `tabletop-actions.js` 的 `renderOptionLibraries()`（跟著超魔法區搬）、PDF 每個庫一行（`UserContent.getActiveOptionLibraryLines()`）。

見 BEHAVIOR.md「選項庫」。

## 自訂種族

自訂種族（`races`，`user-race-` 加 8 碼，內容庫最多 12 個）由 `attach()` 掛成 `raceRules[作品 ID]`、`raceText[作品 ID]`（拿下時刪掉），`getRaceRules()` 等讀取 API 不用改；種族選單（`#race`，值就是作品 ID）的固定選項照舊寫在 `index.html`，最後一組「自創種族」由 `index.html` 的 `syncUserRaceOptions()` 在執行時加上，找不到的作品保留原值（停用的「找不到的自創種族」、規則當成沒有種族）；特質 ID `<作品 ID>-t<n>`、資源 key `<特質 ID>-r`（用量在跑團 `builtInResourceUsage`，換種族時清掉其他自訂種族的）、按鈕 key `<特質 ID>-a<n>`；特質的給予經 `getActiveEffectSources()`（種類 `race`，跟著角色等級），玩家選的值和子職共用 `__userContentPicks`；快速創角的 `raceIds()` 過濾掉。

刪除作品時目前角色的種族改回「待選」、體型清掉。

種族介紹 `intro` 的上限依 `RACE_LIMITS.intro` 為 1000 字，與子職、背景的介紹額度分開。

### 種族編輯與呼叫入口

自訂種族 `user-content.js`（`openRaceEditor()`，入口只在「自創房規資料庫」總覽；overlay 與種族頁、PDF 特質欄在 `toRaceRules()`／`toRaceText()`，特質的玩家選與找不到時的說明 `decorateRaceFeatures()` 由 `index.html` 的 `updateRaceFeature()` 呼叫），選單與找不到的處理在 `index.html` 的 `syncUserRaceOptions()`／`applyUserRaceChange()`，見本文件相應作品章節與 BEHAVIOR.md「自訂種族」

## 自訂背景

自訂背景（`backgrounds`，`user-bg-` 加 8 碼，內容庫最多 12 個）：`{ id, name（≤6 字）, intro?, abilities: [3 個屬性 ID], feat: { id, spellList? }, skills: [2 個], tool: { fixed } | { chooseFrom: artisan|instrument|gaming }, equipmentA }`（格式在 `user-content.js` 的 `normalizeBackground()`；(B) 固定 50 金幣不存），由 `attach()` 掛成 `backgroundRules[作品 ID]`（`source: "user"`）、`backgroundText[作品 ID]`（拿下時刪掉），`getBackgroundRules()` 等讀取 API 不用改，屬性加值、專長列、技能自動勾選、工具列、背景選擇記憶、購點、技能提醒、PDF 都照內建背景；背景頁的內建路是 `innerHTML`，自創背景改走 `UserContent.renderBackgroundFeature()`（DOM）；角色選的（屬性加值怎麼分、專長裡的玩家選、工具類別選哪一種）照內建存在角色資料；背景選單（`#background`）的固定選項照舊寫在 `index.html`，最後一組「自創背景」由 `index.html` 的 `syncUserBackgroundOptions()` 加上，找不到的作品保留原值（停用的「找不到的自創背景」、規則當成沒有背景）；刪除作品時目前角色的背景改回「待選」；自創專長被內容庫任何一個背景當起源專長時不能刪、不能改類別；快速創角不列。

### 背景編輯與呼叫入口

背景名稱上限依 `BACKGROUND_LIMITS.name` 為 6 字。其餘文字額度也依 `BACKGROUND_LIMITS`：編輯器儲存時，介紹 `intro` 最多 1200 字、裝備 `equipmentA` 最多 300 字；讀取舊檔的 `normalizeBackground()` 則保留 `legacyIntro` 2000 字與 `legacyEquipmentA` 500 字的相容額度。不得把編輯器的較小額度直接套到舊資料讀取而拒絕原本可讀的作品。

自訂背景 `user-content.js`（`openBackgroundEditor()`，入口只在「自創房規資料庫」總覽；背景頁 `renderBackgroundFeature()`、提醒 `getBackgroundIssues()`），選單與找不到的處理在 `index.html` 的 `syncUserBackgroundOptions()`／`applyUserBackgroundChange()`，見本文件相應作品章節與 BEHAVIOR.md「自訂背景」

## 自創法術

自創法術（`spells`）沿用 `custom-spell-` 編號、職業清單 `classes` 至少一個，經 `SpellCatalog.setUserSpells()` 和內建法術走同一條選擇路（敘述的數值填空：跑團的詳情填數字，法術目錄的 `desc` 與角色卡換成文字）；角色只記選擇（`__spellManagement`、法術書、卷軸的 `spellId`、能力自選的欄位），作品找不到時選擇照留、顯示「找不到的自創法術」。

### 法術作品、詳情與編輯入口

自創法術的作品在內容庫（`user-content.js` 的 `saveSpell`／`removeSpell`），詳情、跑團施法、編輯視窗與刪除確認在 `tabletop-custom-spells.js`（`TabletopCustomSpells`，入口只有「自創房規資料庫」總覽；敘述的數值填空用 `UserContent` 的 `substituteUserText()`／`describeUserText()`，跑團自訂按鈕的說明在 `tabletop-actions.js` 照同樣的做法）

`SpellCatalog` 對自創法術的列舉、快速創角排除、SRD 查閱與內建法術限定 API 見 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 給予法術

給予法術：自訂專長（整個專長）、自訂子職能力、自訂種族特質與內容檔專長共用 `spells`（一列一個法術 `{ n, level?, spell 或 pick: { ring, classes?, schools?, ritual? }, use: prepared|longRest|proficiency|shortRest|shortRestProficiency|atWill }`（短休的兩種短休或長休都恢復，法術清單帶 `freeUsesRecover: "short"`），`n` 只增不減、最大號記在 `spellSeq`，專長最多 5 列、種族特質 3 列、子職能力 10 列）與 `spellAbility`（`sheet`／`fixed`／`choose`），以及角色卡不顯示「給予法術」那一行的 `hideSpellLine: true`（同 `hideGrantLine`，只在不顯示時寫；自創魔能祈喚的單一法術也有），格式在 `user-content.js` 的 `normalizeGrantedSpells()`（不加內容庫版本：舊版頁面當成不認得的欄位原樣保存）；生效的法術由 `UserContent.getActiveGrantedSpells()` 交給 `spell-sources.js` 的 `getUserGrantedSpellSpecs()`（來源 `granted`，來源識別碼 `<作品／能力／特質 ID>-s<n>`，可重複專長第 2 格起接 `@2`，不占準備名額，有給予法術就算有施法來源）；玩家選的法術與施法屬性：專長存在專長列的下拉（`<專長選單 ID>-user-pick-spell<n>-1`、`-user-pick-spellAbility-1`，和其他玩家選同一套），子職與種族存在 `__userContentPicks[能力或特質 ID]` 的 `spell<n>`、`spellAbility`（各 1 格）；不在清單的值保留並標示「（已不在清單）」、不給、提醒。

施法屬性的下拉、提醒與跑團另算只在給的法術至少有一個用得到數字時才有（`holderNeedsCastingAbility()`，內建法術讀 `SpellCatalog.usesCastingNumbers()`：法術內容檔的 `save`、`usesSpellcasting`、法術攻擊、`abilityModifier`）。

來源的施法屬性和角色卡不同時，跑團詳情與施法視窗多一行，自動擲骰用那一組數字（`tabletop-spells.js` 的 `getEntryCastNumbers()`）。

分享另帶作品「指定」的自創法術。

指定法術一律用「選擇法術」視窗（`Spellbook.openSpellChooser()`，自訂魔能祈喚的給予法術也是），值放在隱藏的 input。

### 給予法術的編輯與來源入口

給予法術的來源在 `spell-sources.js` 的 `getUserGrantedSpellSpecs()`（資料、玩家選的清單 `spellPickCandidates()` 與編輯視窗的「給予法術」區塊 `createSpellGrantEditor()` 在 `user-content.js`），「選擇法術」視窗是 `spellbook.js` 的 `openSpellChooser()`（法術挑選清單的單選模式）。

## 自訂生物

自訂生物（`creatures`，`user-creature-` 加 8 碼，內容庫最多 12 隻）沿用怪物資料庫的新格式（`user-content.js` 的 `normalizeCreature()`；技能存成陣列 `[{ skill, bonus }]`、HP 只存骰式、條目編號 `e<n>`、`entrySeq` 只增不減，名稱最多 12 字（`CREATURE_LIMITS.name`）、整隻文字合計最多 8000 字（`CREATURE_LIMITS.total`），條目種類與欄位上限見 `CREATURE_LIMITS`／`CREATURE_SECTIONS`），由 `attach()` 經 `toCreatureCard()` 轉成資料卡的形狀、`BestiaryCatalog.setUserCreatures()` 掛上（`list()` 接在最後並帶 `user: true`，`{ includeUser: false }` 只列怪物資料；`get()`、`renderCard()`、`getTabletopView()`、`findByName()` 認得）；玩家的文字一律純文字（`bestiary.js` 的 `userText()`，只認 `{生物名稱}`）。

### 名稱連結、改名、刪除與分享

`{生物名稱}`（說明類欄位寫怪物資料或自訂生物的名稱）在角色卡與跑團變成可點開資料卡的名稱（`BestiaryViewer.linkCreatureNames()`，怪物資料同名優先、不認得的照原文、PDF 只印作品名稱不印說明）；改名不自動改其他作品的文字（編輯視窗列出寫到舊名稱的地方）。

分享帶異獸夥伴、帶上的作品與跑團自訂按鈕說明寫到的生物，再加帶上的生物寫到的生物；刪除作品時清掉目前角色的異獸夥伴與德魯伊已知形態（正變成它時一起解除，不退次數），說明裡的 `{名稱}` 之後照原文顯示，書籤保留不顯示。

### 荒野形態與編輯入口

類型是野獸的自訂生物接進德魯伊荒野形態（自訂生物不開集群），分享帶已知形態用到的自訂生物；別台裝置、分享頁沒有那隻時已知形態保留 ID、不算數量，可以在已知形態視窗移除。

自訂生物編輯視窗在 `user-content.js` 的 `openCreatureEditor()`，入口只在「自創房規資料庫」總覽。怪物資料查詢與挑選模式、資料卡共用 API、荒野形態候選與 CR 算法見 [ARCHITECTURE.md](ARCHITECTURE.md)。產品行為另見 BEHAVIOR.md「怪物資料」「自訂生物」。

## 自訂物品

自訂物品（`items`，`user-item-` 加 8 碼，內容庫最多 50 件）有四種：

- `kind: wondrous`（奇物：`use` 穿戴／手持／攜帶、`weight`）。
- `kind: base`（魔法武器・護甲：`base` 是內建武器、護甲或盾牌的品名，不收彈藥；`damageType` 只有武器，骰子與屬性照基本款）。
- 從零定義的 `kind: weapon`（新武器：`weapon` 的寫法同 `weapons.yaml`，分類簡易／軍用／特殊、最多 4 種屬性）。
- `kind: armor`（新護甲：`armor` 的分類輕甲／中甲／重甲／盾牌／特殊、AC、特殊護甲的敏捷算法 `dex`；盾牌固定 +2、照網站的盾牌）。

欄位只收內建裝備出現過的值。

### 共通欄位與數值效果

共通 `name`（依 `LIMITS.name` 最多 16 字，不能有「(自訂)」）、`rarity`（魔法物品的稀有度鍵）、`text`、`attunement`、`grants`（只收不改數字的九種、只有固定值：語言、傷害抗性、傷害免疫、狀態免疫、檢定優勢與劣勢、黑暗視覺、移動、死亡豁免最低值），以及跑團提示。

數值加值 `effects`（形狀照魔法物品 schema 的 effects、只有固定數字，依物品種類只收用得到的鍵：武器 `attack`／`damage`、護甲與盾牌 `ac`、奇物 `ac`（可帶 `acCondition: "unarmored"`）、`unarmoredAc`、`saves`、`checks` 或 `skills`、`initiative`、`speed`、`hitPoints.perLevel`、`spellAttack`、`spellSaveDc`、`abilities`；`toItemRule()` 交給 `getActiveMagicEffects()` 照內建魔法物品算，編輯視窗用 `grantsFromItemEffects()`／`itemEffectsFromGrants()` 和給予編輯器互轉）；格式在 `user-content.js` 的 `normalizeItem()`（顯示名稱重複整份拒絕）。

### 裝備定義、名稱、熟練與效果啟用

新武器、新護甲的基本款就是自己的目錄名稱（物品欄那一筆的 `itemId` 是「名稱(自訂)」，改名時由 `Inventory.repairUserItems()` 換成新的），定義與中文欄位由 `MagicItemCatalog` 的 `getUserWeaponDefinition()`／`getUserWeapons()`／`getUserArmors()` 交給 `index.html` 的武器定義層、`getAllWeapons()`、`getArmorByName()` 與物品欄的裝備種類；特殊武器只有給予的分類「特殊」或指定這一件（作品 ID）才熟練、特殊護甲只有給予「特殊護甲」或指定才受過訓練，都只在熟練時列進下拉、失去熟練時保留並標「（沒有熟練）」；特殊護甲的 AC 照 `dexRule`（`character-rules.js` 的 `getArmorClassFormula()`）；改名時目前角色的武器精通選擇（職業頁、專長方框、`__userContentPicks` 的 `mastery`）一起換。

`attach()` 經 `toItemRule()` 轉成魔法物品規則交給 `MagicItemCatalog.setUserItems()`（目錄名稱「名稱(自訂)」，商店、魔法商店、快速創角與搜尋不列），再呼叫 `index.html` 的 `afterUserItemsChange(renames)`；不改數字的效果是效果來源 `item`（`getActiveItemEffectSources()`，生效照 `character-rules.js` 的 `isMagicItemEntryActive()`：需同調的已同調、穿戴／手持／攜帶，有基本款的要裝備著）。

### 次數、施法與跑團用法

次數與施法：作品可以有 `pool`（`{ label ≤6 字, max 1～50, recover?: dawn|longRest|shortRest, amount?: 整數或骰式（骰式只有 dawn） }`，一件一個）、`spells`（最多 8 列 `{ n, spell（內建法術，自創法術不行）, cost 0～10, maxCost?, level?, saveDc?+attackBonus? }`）、`uses`（最多 4 個 `{ n, name ≤8 字, type: action|magic|bonus|reaction, cost, maxCost?, text ≤500 字 }`）與 `actionSeq`（兩種列共用的編號 `n` 只增不減），文字上限依 `ITEM_POOL_LIMITS.useText`，格式由 `normalizeItem()` 與 `normalizeItemUseRow()` 檢查（形狀不對整份拒絕；不加內容庫版本）；`toItemRule()` 轉成內建同一種 `pools`（池 ID 固定 `charges`）與 `actions`（`s<n>` 施法、`u<n>` 用法，跑團 key 照內建 `magic-item-<作品 ID>-<能力 ID>`），物品詳情、跑團、施法視窗、休息恢復都走內建的路；剩餘次數照內建存在物品欄那一筆的 `charges`。

### 取得、改名與刪除

取得在物品欄「自訂物品 → 從資料庫選」，便條型自訂物品視窗有轉成作品的捷徑（不自動搬遷舊資料）；分享帶物品欄 `magic.id` 用到的作品；改名時同一批換掉目前角色的裝備欄位再對應物品欄；刪除時目前角色物品欄那幾筆變成便條型自訂物品（保留名稱、重量、說明，裝備中的先卸下）。

### 目錄、詳情與編輯入口

`magic-items.js`（`MagicItemCatalog`；使用者物品層 `setUserItems()` 掛內容庫的自訂物品：查一件與裝備欄位枚舉認得，列清單的 `getAll()` 預設不列；名稱 `getShownName()`、基本款清單 `getUserItemBaseGroups()`）；自訂物品的編輯視窗、物品詳情與效果來源在 `user-content.js`（`openItemEditor()`，入口只在「自創房規資料庫」總覽與物品欄的捷徑；`renderUserItemDetail()` 由 `magic-item-shop.js` 的 `renderDetail()` 呼叫），見 BEHAVIOR.md「自訂物品」。

物品欄內 `magic`、`itemId`、裝備值、缺失作品、`charges` 修復、合併限制與持久化相容見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)；裝備解析與數值計算見 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 待核對事項

修改相關功能時，以 `user-content.js` 的常數、正規化函式、編輯器與既有驗證確認限制，並核對[工作區容量決策](../TWD20-IMPLEMENTATION-DECISIONS.md#最終容量與新增額度)。若實作、決策與文件仍有差異，列出具體欄位、路徑與影響，再處理規格差異；不要將不同欄位或相容入口合併成同一項限制。

原文記錄的「全滿＋極端角色實測匯出 2,073,718 B」屬歷史測量，只保留為容量評估背景，不代表現行新增上限、角色核心上限或備份封套限制。單一 `dnd.userContentLibrary.v1` 儲存格、Web Locks、分頁暫存與跨分頁 `storage` 流程的歷史相容界線，見 [DATA-COMPATIBILITY.md](DATA-COMPATIBILITY.md)；現行工作區仍以 IndexedDB 為資料來源。

本文件不重列完整主職 schema、各正規化函式的所有欄位與預設值；這些細節由既有程式、Schema、測試及相應決策文件維護。找不到自訂子職的 API 契約與 `choices` 的用途已寫在相應章節，不再以未決問題指示變更現行行為。
