# 自訂內容規劃稿第二輪審查（2026-11-25）

審查對象：`content/USER-CUSTOM-SUBCLASS-FEAT-PLAN.md`（工作區未提交的版本，相對 c6fee69 改了 315 行、刪了 136 行）。
做法：全文讀過；上一輪報告 `content/USER-CUSTOM-PLAN-REVIEW-2026-11-25.md` 逐條對照；第 20–22 節提到的檔名、函式、欄位、行號、建置檢查都到程式裡查過。只讀不改，沒有開瀏覽器，沒有實測。

> 行號是 c6fee69 的行號（程式這次沒動，只有規劃稿改了）。「§」是規劃稿的節號。第 21 節的使用者決定不再挑戰；照著做會壞資料或做不到的地方，會明白寫出來。

> **處理狀態（2026-11-25）**：第 1–4 節已全部改進規劃稿對應章節；第 5 節六個問題由使用者以卡片決定，記在規劃稿 21.2。只改了規劃稿，程式沒動。
> 和本報告建議不同的地方：
> - **5.1**：使用者選 (b)，第 19 節第 1–5 步都做完才上線（第 6、7 步不必等）。4.1 第 2 點（內容庫第一版留好所有種類的位置、讀不懂就不寫）照做。
> - **5.5**：使用者選 (b)，徒手打擊有兩種以上傷害類型時讓玩家選；設計寫在規劃稿 20.6。
> 新的待給 mockup 項目列在規劃稿 21.1。

## 最嚴重的五個

1. **內容庫沒有「版本」和「讀不懂就不准寫」的規則**（§15.2）：規劃要求每次寫入都「先重讀、只改這一筆、再寫回」，但沒說重讀出來的資料**驗證不過**時怎麼辦。還沒換上新版的舊分頁（PWA 換版前）讀到新版寫的內容庫，現在的驗證會整份判定不合格（例如 `subclasses` 只接受空陣列、不認得的欄位合計只能 4000 字）。舊分頁如果把它當成空的再寫回，新版寫進去的子職、法術就全部被蓋掉。
2. **「找不到的自訂子職保留原值、規則當成沒有子職」只改了一半**（§15.5、第 21 節 4.6）：規劃只說要改 `restoreSubclassSelection()`。可是 `syncSubclassOptions()` 每次換職業、換等級、換子職都會重建選單，遇到不認得的值就改成預設子職（`class-features-ui.js:53`）；規則端的 `getSelectedSubclassId()` 遇到不認得的值也一律退回預設子職（`character-rules.js:182`）。照規劃做，角色的值第一次換等級就被蓋掉，而且規則實際上會套用預設子職（例如勇士）的能力，不是「沒有子職」。
3. **自訂物品「改名後依物品 ID 補對裝備欄位」做不到**（§22.3 第 3 點）：主手、副手、護甲欄位只存顯示名稱，舊名稱裡沒有物品 ID，載入時無從知道它原本指哪一件。物品欄有兩件以上自訂物品時只能用猜的。而且改名後下一次 `Inventory.syncEquipped()` 會先把那件物品卸下（名稱比對不上），再也拿不回來。要改成「記住舊名稱」或「不能改名」，見 5.2。
4. **第 20 節的效果詞彙會撞名**（§20.2）：規劃說「欄位名稱照魔法物品 schema，同一個概念只有一種寫法」。但同一個鍵在兩邊意思不同：魔法物品的 `saves` 是豁免**加值**、`skills` 是技能**加值**、`proficiencies` 是武器品名；自訂內容的 `saves`、`skills` 是**熟練**，`proficiencies` 是第一版的名額舊寫法。B 層一旦加上「豁免＋N」，就和現有的豁免熟練同名。魔法物品的 `unarmored` 條件也不是「沒穿護甲」，而是「沒穿護甲**而且**沒拿盾牌」。
5. **第 19 節的順序有缺口**：(1)「從 JSON 檔加入」和內容庫總覽（§15.8）沒有排進任何一步，可是它是「JSON 匯入整塊取代」之外**唯一**能保留別人作品的路，第 4 步的本機搬家也要用它的 `mergeLibrary`。(2) 自訂物品 A 類寫「只需要效果來源」，其實穿戴、同調、使用方式都讀 `MagicItemCatalog` 的物品規則，要先有 §22.3 第 4 點的「使用者物品層」；例子「斗篷 AC +1」又屬於還沒核准的 B 層。

---

## 1. 上一輪修正沒改對或改一半

### 1.1 找不到的自訂子職：只改 `restoreSubclassSelection()` 不夠（§15.5、§3.7、§5G、第 21 節 4.6）

- **證據**
  - `class-features-ui.js:42-55` 的 `syncSubclassOptions()`：選項依 `classRules` 重建（`:50`），`:53` 遇到不在清單裡的值就改成 `defaultSubclass`。`applySubclassChange()`（`:58`）和換職業、換等級都會呼叫它。
  - `character-rules.js:177-183` 的 `getSelectedSubclassId()`：`#subclass` 的值不在子職清單時回傳 `rules.defaultSubclass`。`getClassFeatureRules()`（`:192-206`）、`hasClassFeature()`（`:209`）、同調上限（`:222`）都經過它。
- **問題**：停用的「找不到的自訂子職」選項在下一次 `syncSubclassOptions()` 就被重建拿掉、值改成預設，autosave 接著寫入，使用者的決定沒做到。規則面則是悄悄套用預設子職的能力（資源、按鈕、PDF 特性欄），和「規則當成沒有子職」相反。
- **建議**：§15.5 的子職列改成三處都要改：
  1. `syncSubclassOptions()`：值是 `user-sc-` 開頭、內容庫找不到時，保留那個停用選項與值，不改預設。
  2. `getSelectedSubclassId()`：同樣情況回傳空字串（沒有子職），`getClassFeatureRules()` 的 `subclass?.features || []` 已能處理空值。
  3. 實作前搜尋 `getSelectedSubclass(`、`getSelectedSubclassId(` 的呼叫端（含 PDF、`spell-sources.js`），確認拿到 null 或空字串不會壞。這一步要排進 §19 的第 3 步（子職）。

### 1.2 「列清單的函式預設不含自創法術」漏了 `getAllReferenceSpells()`（§16.2、Q27）

- **證據**：§16.2 寫搜尋讀的是 `getAllSpells`（引用 `search.js:7`），但 `search.js:7` 只是檔頭註解。搜尋實際用 `SpellCatalog.getAllReferenceSpells()`（`search.js:96`、`:211`）。同一個函式還有兩個地方在用：魔法商店的法術卷軸清單（`magic-item-shop.js:252`）、物品欄依名稱找回卷軸法術（`inventory.js:853`）。
- **問題**：照 §16.2 的清單實作，`getAllReferenceSpells()` 沒有被列為「預設不含」。實作的人如果讓它看得到自創法術，自創法術就會出現在搜尋（違反 Q27），還能在魔法商店買成卷軸。
- **建議**：§16.2 的「列清單的函式」改成完整清單：`getSpells`、`getAllSpells`、`getSpellIds`、`getAllReferenceSpells`、`getReferenceSpell`、`compatSpellList`（`spell-list.js:442-475` 的對外 API）。逐一寫「含／不含」。`search.js:7` 的引用改成 `:96`、`:211`。

### 1.3 拿掉「每個角色 10000 字總量」，但程式與風險表沒跟著列（§7、§15.9、第 21 節 4.9）

- **證據**：§7 風險表「分享網址過長」的對策仍寫「文字總量上限」。程式 `user-content.js:24` 是 `totalText: 10000`，`:802` 匯入超過就拒絕，`:1574-1577` 編輯視窗寫「這張角色的自訂說明合計已達 10000 字」。
- **問題**：§15.9 只寫「`LIMITS` 改成內容庫上限」，沒寫要拿掉 `totalText`。不拿掉的話，內容庫有 30 個專長時，第 11 個左右就會被這條擋下，畫面還寫著「這張角色」。
- **建議**：§15.9 `user-content.js` 那一列加上「拿掉 `totalText`、`normalize` 的總量檢查與編輯視窗的這句話」；§7 那一列刪掉「文字總量上限」。

### 1.4 §2.3「不做」表仍寫子職不做 `grants`／`choose`／`picks`（§2.3、§4.2、§5B、§6 階段 2，對照 §14.6、第 20 節）

- **證據**：§2.3 第五列把「`options`／`choose`／`select`／`picks`／`grants`」列為不做。可是 §14.6 補充（使用者定案）寫「子職能力的『玩家選』下拉放在職業頁該能力說明下方；子職能力的給予跟著能力等級生效」，第 20 節也把子職當成效果來源。§4.2「缺項提醒」列寫「第一版自訂子職沒有選項，所以不產生缺項」，但給予的「技能頁勾 N 項」會進 `proficiency-check.js` 的缺項計算。§5B 子職編輯視窗沒有「給予」那一塊（§12.6 種族視窗有）；§6 階段 2 的內容與驗證也沒有給予。
- **問題**：上一輪處理 4.7 時只在 §2.3「自動計算」那列加了例外，這一列沒改。實作子職的 session 照 §2.3、§6 做，會漏掉使用者已定案的給予。
- **建議**：§2.3 這一列改成「`grants` 與玩家選照 §14.6、第 20 節做；`options`／`select`／內建形狀的 `picks` 仍不做」；§4.2 缺項提醒、§5B mockup、§6 階段 2 的內容與驗證補上給予。

---

## 2. 錯誤：與程式不符、會壞資料

### 2.1 效果詞彙撞名（§20.2）

- **證據**
  - 魔法物品 `effects`（`content/schema/magic-item.schema.json` 的 `definitions.effects`）：`saves` 是豁免加值（數字）、`skills` 是 `{ 技能: 加值 }`、`proficiencies` 是武器品名清單、`unarmedStrike` 是 `{ dice, type（必填）, attack, damage }`。
  - 自訂內容的給予（`user-content.js:349-361`、`:405-455`）：`saves`、`skills` 是熟練，`unarmedStrike` 是 `{ dice, freeHandsDice }`；`FEAT_KEYS` 裡的 `proficiencies` 是第一版的名額舊寫法（`:30-31`）。
  - 魔法物品 `hint.advantage` 只收技能 ID 或「先攻」，自訂內容的優勢還收「力量豁免」等（`:345-346`）。
- **問題**：照「同一個概念只有一種寫法、照魔法物品 schema」去寫，B 層的「豁免＋N、檢定＋N」只能用 `saves`、`skills`，就和現有的豁免熟練、技能熟練同名。`getActiveEffectSources()` 的讀取端分不出 `saves: ["str"]` 和 `saves: 1`。
- **建議**：§20.2 改成一張明確的對照表，逐鍵寫「自訂內容的鍵 → 意思 → 對應的魔法物品鍵（或沒有）」。B 層的數值加值用新名字（例如 `saveBonus`、`skillBonus`），熟練維持現在的 `saves`、`skills`。`__userContent` 還沒上線，現在改名不用轉換；推送之後再改就要轉換。徒手骰補 `type` 時，照現有規則以「不認得的欄位」加在 `unarmedStrike` 裡，舊程式會保留。

### 2.2 條件「沒穿護甲」對不到魔法物品的 `unarmored`（§20.4、§22.4）

- **證據**：schema 的 `condition: "unarmored"` 定義是「未穿戴護甲**且**未使用盾牌」；`character-rules.js:1086` 也是 `context.wearingArmor || context.usingShield` 就不生效。schema 的條件只有 `unarmored`、`held` 兩個，`worn` 是物品的 `use`，不是條件。
- **問題**：§20.4 把「沒穿護甲」和「沒拿盾牌」列成兩個條件，又說「對應魔法物品的 `condition: "unarmored"`」。照寫，「可以拿盾牌的無甲防禦」（野蠻人型）會被寫成拿盾牌就失效。§22.4「另加物品既有的 `held`、`worn`」的 `worn` 也不是現有的條件。
- **建議**：§20.4 定成三個值：`noArmor`（沒穿護甲，可以拿盾牌）、`noShield`、`unarmored`（兩者都沒有，和魔法物品同義）；§22.4 改成「物品依 `use`（穿戴、手持）生效，條件另用 `held`、`unarmored`」。另外，魔法物品的 `unarmoredAc` 是「一個數字＋敏捷」（schema），寫不出「10＋敏捷＋感知」這種公式，B 層若要做「無甲 AC 公式」要另訂寫法。

### 2.3 改名後依 ID 補對裝備欄位做不到（§22.3 第 3 點）

- **證據**
  - 裝備欄位只存顯示名稱：載入時 `restoreInventoryState()`（`index.html:6730-6743`）把 `mainHand`、`offHand`、`armor` 交給 `Inventory.ensureEquipped()`。
  - `ensureEquipped()`（`inventory.js:1019-1047`）只認 `resolveEquipmentName()` 查得到的名稱；舊名稱查不到，就當成普通名稱，因為基本款不在目錄而不處理。
  - `matchesEquipment()`（`:1050-1057`）比的是「物品現在的顯示名稱 === 欄位的值」；`syncEquipped()`（`:1092-1129`）比不上就先把那件卸下（`delete entry.slot`），並清掉防禦者轉移的加值（`bonusTransfers.delete`）。
- **問題**：舊名稱裡沒有物品 ID。「物品欄有同 ID 的自訂物品就換成新名稱」只能猜：物品欄有兩件以上沒對上的自訂物品時，不知道哪一件。改名當下若先重建索引、後同步欄位，`syncEquipped()` 會先把正在拿的物品卸下。載入時自動改寫欄位的值，也碰到 AGENTS.md「仍對不上的選擇保留並標示，不自動清掉」的精神。
- **建議**：見 5.2。如果選「記住舊名稱」，作品存 `formerNames`（比照法術的 `formerNames`）：`resolveEquipmentName()` 對舊名稱也回傳這件物品，`matchesEquipment()` 對自訂物品改比 `magic.id`。改名時，更新裝備欄位、重建索引、`syncEquipped()` 三步要在同一批（`withCharacterUpdateBatch`）裡依序做。

### 2.4 A 類物品不是「只需要效果來源」（§22.1、§19 第 7 步）

- **證據**：穿戴與同調都讀目錄規則：`setWorn` 與 `repairMagicState()` 用 `MagicItemCatalog.isWearable(rule.id)`（`inventory.js:312`）；同調用 `magicRule(entry)?.attunement`（`:314`、`:1133-1135`）；`getActiveMagicEffects()` 依 `catalog.getUse()` 判斷生效（`character-rules.js:1034-1037`）。這些都要 `MagicItemCatalog.get(id)` 查得到自訂物品，也就是 §22.3 第 4 點的「使用者物品層」。
- **問題**：照 §19 把 A 類排在「第 2 步之後任何時候」，做的時候會發現要先做 B 類那套使用者物品層。例子「斗篷 AC +1」是固定加值，屬於第 21 節 4.7 還沒核准的 B 層。
- **建議**：§19 第 7 步改成：「使用者物品層」（`MagicItemCatalog` 認得自訂物品）是 A、B 兩類共同的前置；A 類先只開不改數字的效果（抗性、黑暗視覺、移動、優勢、語言）；AC、豁免這類加值見 5.3。

### 2.5 使用者物品層要處理的不只 `resolveEquipmentName()` 的索引（§22.3 第 4 點）

- **證據**（`magic-items.js`）
  - `getAll()`（`:29-31`）同時供魔法商店（`magic-item-shop.js:44`、`:49`、`:76`）、`getCategories()`、`getByEquipmentName()`、`getEquipmentVariants()`（`:107-117`）與 `resolveAmmunitionName()` 使用。「商店預設不列」若做在 `getAll()`，`resolveEquipmentName()` 就查不到自訂物品。這和 §16.2 的 `SpellCatalog` 是同一個問題。
  - 快取不只一個：`views`（`:8`、`:15-18`）、`equipmentIndex`（`:119-121`）、`ammunitionIndex`（`:125`），以及商店自己的 `sortedItems ??=`（`magic-item-shop.js:44`）。
  - 說明：`getText()` 讀建置產生的 HTML，`renderDetail()` 直接 `text.innerHTML = result?.html`（`magic-item-shop.js:173-174`）。
  - `rule(id)` 讀全域的 `magicItemRules`（`:12-14`），而建置用 Node 載入 `magic-items.js` 做名稱檢查（`tools/magic-item-content/load.js:264`）。
- **問題**：只重建 `equipmentIndex` 的話，改名或刪除後 `views` 還留著舊物件，商店清單也是舊的。自訂物品的說明若走 `getText()`，使用者文字會經 `innerHTML` 進畫面，透過分享連結變成 XSS（違反 §3.5）。使用者物品層若在頂層碰 `window`、`dndStorage`，會讓建置的 Node 載入失敗。
- **建議**：§22.3 第 4 點補上：
  1. 「列清單」與「查一件」分開，比照 §16.2 的 `includeUser`。
  2. 內容庫一變，所有快取一起清（含商店的 `sortedItems`）。
  3. 自訂物品的說明不走 `getText()`，由 DOM 組出元素交給 `renderDetail()`。
  4. 使用者物品層只在函式被呼叫時讀資料，頂層不碰瀏覽器 API。

### 2.6 小錯

- **§22.4 建置檢查**：寫「`magic-item-id-baseline.json` 不收 `user-` 開頭的 ID（建置檢查）」，像是已經有。實際上 `checkReservedUserPrefix()` 只查職業、專長、背景、種族（`tools/build.js:103`），沒有魔法物品，也沒有法術。要寫成「把魔法物品加進 `checkReservedUserPrefix`」；§15.2 的 `custom-spell-` 法術檢查也是新增的。§3.2 的「這是唯一要動到 `tools/` 的地方」已不成立。
- **行號與函式名**：§15.7 的 `index.html:7333` 應為 `:7334`。§11.7 的 `renderUserText`、`useUserAction`、`getDiceTemplateValues` 在程式裡叫 `renderUserActionDescription`、`rollUserDice`、`getUserTextValues`（`user-content.js:1279-1366`）。表格要照程式改，否則接手的人搜不到。

---

## 3. 矛盾或過時

| 位置 | 現在寫的 | 實際／應改成 |
| --- | --- | --- |
| §19 開頭 | 「以下全部做完、使用者確認後才推送」，包含第 6 步（背景、B 層）與第 7 步（自訂物品，還沒核准） | 第 21 節 4.5 的決定是「內容庫做完才推送」（上一輪 3.16、4.5 的範圍）。延伸到 6、7 步不是使用者說的，見 5.1 |
| §19 | 第 1–7 步都沒有 §15.8（內容庫總覽、「從 JSON 檔加入」） | 要排進第 1 步：它是第 21 節 4.2「整塊取代」之外唯一能保留別人作品的路（§15.3「分享頁匯出 JSON」也這樣寫）；第 4 步的本機搬家也用 `mergeLibrary` |
| §2.1 表、§2.2、§6 階段 4 | 專長的次數資源「第 4 階段」「延後」 | 已實作：`FEAT_KEYS` 有 `resource`（`user-content.js:31`），`getCharacterResourceSpecs` 讀 `getFeatRules(id).resource`（`character-rules.js:748-751`）。§6 階段 4 的「固定優勢與抗性」也已由給予涵蓋 |
| §4.2 PDF 列 | 「專長 PDF 只印一行『名稱(類別)』」 | 程式與 §14.5 都是「名稱（自訂）」（`user-content.js:1028-1029`） |
| §4.2 專長選單與資格列 | `isFeatChoiceEligible` 讀 `abilities`／`heavyArmor`／`spellcasting` | 先決條件已是條件清單（`user-content.js:187-260`） |
| §5D mockup | 「[管理自訂專長] [專長自行管理 ◯]」兩個都在 | c6fee69 起管理入口只在專長自行管理時出現（BEHAVIOR.md:147）。mockup 照實改，或寫明 §15.8 總覽之後入口怎麼放 |
| §12.3、§12.7 階段 6 | 種族第二版才做「額外語言」「技能熟練選擇」 | A 層的語言給予（§20.5，使用者要先做）與 §14.6 的「技能熟練：技能頁勾 N 項」已能在第一版的特質給予做到。階段 6 只剩起源專長選擇 |
| §20.5 D 層 vs §12.3、§12.7 | D 層「某級學會法術…另案」；種族第一版卻含種族法術 | 寫清楚：「給予法術」在第 5 步和種族法術一起做，不是另案 |
| §6「階段」vs §19「步驟」 | 兩套編號（§6 的階段 4 是選做，§19 的第 4 步是自創法術） | §2.1 表的「第 2 階段」等引用容易看錯。建議 §6 標成舊編號，或改用 §19 的步驟號 |
| §15.3 | 分享頁：apply → 還原跑團偏好 → 還原角色；JSON 匯入：apply → 還原角色 → 還原跑團偏好 | 兩條路順序不同。若刻意如此要寫理由，否則統一 |
| §15.9 文件列 | AGENTS.md 只改專長列的存法與「不是完整備份」 | 還有兩句要改：AGENTS.md:59「給予一律經 `UserContent.getActiveGrantEntries()`」與「物品欄」段「固定加值的唯一入口是 `getActiveMagicEffects()`」，第 20 節加了 `getActiveEffectSources()` 之後都不成立；「所有魔法物品的可能名稱…由建置檢查」也要加上自訂物品的執行時檢查 |
| §16.5 轉換表 | `showOnSheet: true`（`hidden` 不論）→ 額外法術（舊資料） | 原本 `hidden: true` 的法術在跑團是藏起來的，轉換後會在跑團出現（§16.2 拿掉跑團隱藏）。這是看得到的變化，要和下一列一樣寫出來 |

---

## 4. 設計風險與遺漏

### 4.1 內容庫的版本與「讀不懂就不寫」（§15.2）——最嚴重

- **證據**：現在的 `normalize()` 要求 `subclasses` 是空陣列（`user-content.js:790`），不認得的欄位合計上限 4000 字（`:17-27`、`:784`）。§15.2 只定了 `version: 1` 和「先重讀、只改這一筆、再寫回」。
- **問題**：新版寫進子職、法術或物品後，同一台裝置上還沒換版的舊分頁（PWA 自動換版前、離線版）讀到它會驗證失敗。規劃沒寫失敗時怎麼辦。如果實作成「讀不到就當空的」，舊分頁下一次儲存就把新版的作品整個蓋掉。另外，內容庫格式也會一直長大，卻沒有 `__saveVersion` 那種「比目前新就不載入、不覆寫」的規則。
- **建議**：§15.2 加三條：
  1. 內容庫那一格驗證失敗，或 `version` 比程式新時，**不寫入、不重掛**，提示「自訂內容是較新版本的網站存的，請重新整理」，編輯視窗停用。
  2. 第 1 步就把內容庫頂層的種類全部定下來（`feats`、`subclasses`、`races`、`spells`、`items`，背景若要做也先保留）。還沒實作的種類「原樣保存、不算進 4000 字」，之後一步一步上線時，舊程式才不會拒絕整份。
  3. 回歸案例：用較新的內容庫字串開頁、改一個專長，確認那一格沒被改。

### 4.2 `getActiveMagicEffects()` 改成「讀清單再彙總」的風險被低估（§20.2）

- **證據**：`getActiveMagicEffects()` 有 48 個呼叫點；它依物品所在的手（`hands.mainHand`／`offHand`）、護甲或盾牌位置分 AC（`character-rules.js:1143-1150`）、彈藥對武器（`:1089-1094`）、防禦者轉移加值（`:1080-1084`）、荒野形態的格子（`:1033`）來算。這些都依附在物品欄的每一筆上，一份通用的 `effects` 清單裝不下。
- **建議**：第 2 步不要動 `getActiveMagicEffects()` 的內部。`getActiveEffectSources()` 先只出非物品的來源（專長，之後子職、種族）；需要合併的讀取端（抗性、黑暗視覺、移動、死亡豁免、優勢、徒手骰）同時讀兩邊。物品要不要也拆成來源，等第 7 步再評估。這樣第 2 步的回歸範圍小很多，也不會改到魔法物品既有的數字。

### 4.3 分享頁不能被別的分頁改內容庫影響（§15.2、§15.3）

- **證據**：分享頁的 `dndStorage` 對新 key 只讀寫頁面記憶體（`index.html:20-34`），但瀏覽器的 `storage` 事件仍會在別的分頁改 LocalStorage 時送到分享頁。
- **建議**：§15.2 寫明：`storage` 事件的處理在分享模式不掛；任何模式重掛時都經 `dndStorage` 重讀，不直接用 `event.newValue`。否則看的人自己的作品會混進分享頁。

### 4.4 舊版頁面發起的 JSON 匯入，會在新版頁面完成（§15.3）

- **證據**：匯入是「舊頁面暫存到 sessionStorage → 重新整理 → 新頁面套用」（`index.html:7340-7346`、`:7439-7476`）。重新整理的那一刻正好可能換上新版程式。
- **問題**：舊版頁面沒有確認視窗。新版頁面照 §15.3 整塊取代內容庫，就會在使用者沒看過「會被移除」清單的情況下刪掉作品。暫存的 `previous` 快照也沒有內容庫那一格：照 §15.3「快照格式檢查要另外處理這一格」寫成必填的話，會反過來讓這次匯入整個失敗。
- **建議**：暫存資料加一個標記（例如 `libraryConfirmed: true`，只有新版的確認視窗會寫）。新版頁面遇到沒有標記的暫存時，內容庫改成「併入」而不是「取代」；`previous` 沒有內容庫那一格時照「不動原內容庫」處理，不判定格式錯誤。

### 4.5 確認視窗要用「轉換後」的資料比對（§15.3 第 2 步、§16.5）

第 4 版的 JSON 把自創法術放在 `__tabletopActionPreferences.customSpells`，不在 `__userContent`。確認視窗如果拿原始檔案比對，會把本機所有自創法術都列成「會被移除」，即使檔案裡其實有。§15.3 第 2 步要寫明：先 `migrateCharacterState(validateCharacterState(data))`，再拿結果比對。

### 4.6 自訂物品名稱唯一要在驗證時擋（§22.3 第 1 點、§15.4）

- **證據**：自訂專長的同名「只在編輯視窗擋，存檔與匯入照常接受」（`user-content.js:796`）。`resolveEquipmentName()` 用 `Map`，同名時後面的蓋掉前面的（`magic-items.js:121`）。AGENTS.md 要求魔法物品的裝備名稱彼此唯一。
- **問題**：手改過的 JSON，或兩個裝置各自建立同名物品後整塊匯入，裝備欄位就會配到錯的那一件。
- **建議**：自訂物品的 `normalize` 要擋「顯示名稱重複」（整份拒絕）；「從 JSON 檔加入」照 §15.4 加編號。B 類的基本款先排除彈藥（`getEquipmentVariants()` 本來就不收彈藥基本款，`magic-items.js:109`），免得自訂彈藥走另一條沒處理過的名稱路。

### 4.7 子職、種族的「玩家選」下拉：等級不到時不在畫面上（§14.6 補充）

職業頁只畫到目前等級的能力，角色資料是掃描畫面上的控制項收集的（`index.html:6497-6506`）。等級調低時，高等級子職能力的下拉不在畫面上，選的值就不會進存檔。自訂專長的「多出來的選擇保留」（§14.7）在這裡做不到。另外 `isValidPickState()` 只認專長的控制項格式（`user-content.js:1211`）。
**建議**：子職、種族的玩家選比照自訂專長的自行管理列，存在一個結構化欄位（不靠畫面上的控制項）；匯入檢查同步擴充到這個欄位。

### 4.8 新視窗的「不存檔」清單漏了自訂物品（§5B）

§5B 已列出專長、子職、種族、法術、總覽、匯入確認、清除紀錄。第 22 節新增的「自訂物品編輯視窗」和物品欄的「從內容庫選」也要標 `data-state-transient="true"`。

### 4.9 本機搬家什麼時候改角色資料（§16.5）

§16.5 說搬家要「寫進目前角色的法術選擇」，排在處理待匯入 JSON 之前。可是那時角色還沒還原（`restoreAllFields()` 在 `index.html:8146`），規劃沒寫是直接改 autosave 的字串，還是等還原後經 `SpellManagement` 加。兩種做法的失敗處理不同。**建議**：寫成直接改 autosave 字串：解析、加項目、驗證、寫回，失敗就整步跳過，下次重做。這樣搬家完成時，畫面上的角色本來就包含新選擇，不必再存一次。

### 4.10 JSON 匯出「超過就拒絕」等於做不出備份（§15.3、§15.7）

方向正確：不做出匯不回來的檔案。但對「安全第一」的使用者，「備份按不下去」也是風險。**建議**：§15.7 的數量上限要用滿載實測定下，並加一條回歸案例「內容庫全滿＋最大角色資料仍能匯出、匯入」，讓拒絕在正常使用下永遠不會發生；拒絕訊息只當最後防線。

### 4.11 其他小風險

- **sessionStorage 容量**（§15.3）：匯入暫存要同時放新檔案（最多 2 MiB）、`previous`（含頭像最多 1 MiB）和舊內容庫，實作時實測。
- **離線單檔版的內容庫和網站分開**：`twd20.html` 在 `file://` 開，LocalStorage 和網站不同，寫好的作品不會互通。BEHAVIOR.md 要寫，總覽視窗的說明也提一句。
- **開發中的本機資料**：本機 main 的 autosave 裡現在就有 `__userContent`。內容庫版本不讀它，使用者自己測試寫的專長會消失。可以花很小的成本加一條保險：內容庫是空的、而 autosave 有 `__userContent` 時，併入一次。
- **快取**：§4.1 要求開工前搜尋以 `classRules` 為鍵的快取，第 22 節也要對魔法物品做同樣的搜尋（見 2.5）。

---

## 5. 需要使用者決定的問題

| # | 問題（白話） | 選項 | 建議 |
| --- | --- | --- | --- |
| 5.1 | 網站要等哪些做完才上線？規劃第 19 節寫「全部做完才上線」，把還沒核准的「背景」「固定加值」「自訂物品」也算進去了 | (a) 內容庫做完、現有內容全部確認後就上線，之後每一步各自確認後再上線 (b) 等第 1–5 步（內容庫、給予底層、子職、自創法術、種族）都做完 (c) 照現在寫的，連第 6、7 步也等 | **(a)**：你之前決定的是「內容庫做完才上線」，這樣最符合；每次上線的變動小，比較好確認。條件是 4.1 第 2 點：內容庫第一版就把所有種類的位置留好，之後一步一步上線，舊版才不會拒絕新資料 |
| 5.2 | 自訂物品（例如「霜嚙」）改名後，其他角色身上「已經拿在手上」的那件怎麼辦 | (a) 網站記住舊名字，舊角色載入時還認得，自動對上新名字 (b) 物品不能改名，要改就刪掉重做 (c) 照提案用猜的（物品欄有好幾件自訂物品時可能猜錯） | **(a)**：玩家改名不會讓角色突然「沒拿武器」，也不用猜 |
| 5.3 | 自訂的斗篷、戒指這類物品，「AC +1」「豁免 +1」這種會改角色卡數字的效果要不要先做 | (a) 先不做，等「固定加值」的 mockup 你看過再一起決定（和專長、子職同一個規則） (b) 物品直接照現有魔法物品的算法做，不等 | **(a)**：和你對固定加值的決定（先看 mockup）一致，範圍也比較小。不改數字的效果（抗性、黑暗視覺、移動、優勢、語言）可以先做 |
| 5.4 | 現有的魔法物品（矮人腰帶、眾目長袍）給的黑暗視覺，現在只寫成文字。做「黑暗視覺取最大」時要不要順便算進去 | (a) 一起算，跑團的黑暗視覺會顯示正確距離 (b) 維持只顯示文字 | **(a)**：同一個概念只算一種，玩家不用自己比；會寫進 BEHAVIOR.md |
| 5.5 | 徒手打擊的骰子有好幾個來源時（專長給的爪子、武僧武藝、魔法物品），傷害類型用哪一個的？現在骰子取最大，但類型只看魔法物品（`index.html:5525`），兩個可能來自不同來源 | (a) 跟著「骰子最大」的那個來源；一樣大時依固定順序：魔法物品、給予、武藝 (b) 有兩種以上類型時，讓玩家在攻擊列旁選 | **(a)**：自動、不用多一個選單；一樣大的情況少見 |
| 5.6 | （第 22 節原本就待決）自訂的魔法武器能不能改傷害骰 | (a) 只能改傷害類型，骰子照基本款 (b) 也可以改骰子 | **(a)**：改骰子等於做出新武器（第 22 節 C 類不做）；熟練、精通、雙持判斷都看基本款，骰子不同會讓說明和計算對不起來 |

---

## 確認正確、可以照做的部分

- 上一輪第 1 節的七項錯誤，除了 1.1、1.2 這兩條補充以外，都已正確改進規劃稿：
  - `legacyCustomSpellIds` 與自動管理丟掉帶來源項目的原因（`spell-management.js:124`、`:380`、`:412`）
  - 轉換提到入口（`index.html:6749`、`:7466-7468`、`:8119`）
  - `SpellCatalog` 凍結（`spell-list.js:442`）與 `customSpell` 分支清單（`spellbook.js`、`tabletop-spells.js`、`sheet-spells.js`、`pdf-field-map.js` 各行都核對過）
  - 快速創角種族過濾（`quick-build.js:850`、`:1922`）
  - JSON 匯出大小
  - 匯入 `previous` 快照（`index.html:7341`、`:7446`、`:7480`）
- 上一輪第 2 節的表格（狀態、§0、§1、§3.x、§4.x、§12.x、§15.6、§16.x）都已改，只剩本報告第 3 節列的幾處。
- 第 21 節九個決定都已寫進它標的章節；§15.3（整塊取代＋確認視窗）、§15.4（只改加入的那一筆）、§16.5、§20.3（名額每次都算）和程式現況一致（`user-content.js:1151`、`:1165`）。
- 第 20 節引用的現況都屬實：
  - 自訂給予只接專長（`getActiveGrantEntries()`，`user-content.js:1111`）
  - 優勢來源寫死「（專長）」（`:1182`）
  - 抗性各列各的（`tabletop-mode.js:2481-2510`）
  - 黑暗視覺只看種族與魔鬼視界（`:2448-2468`）
  - 魔法物品的 `movement`、`deathSaveMinimum`、`unarmoredAc` 取最大（`character-rules.js:1112-1133`）
- 第 22 節引用的事實屬實：
  - `getDisplayName`（`magic-items.js:71`）
  - `resolveEquipmentName` 與只建一次的索引（`:119-122`）
  - `isCustomEntry`（`inventory.js:414`）與 `magic` 欄位
  - `getEquipmentBaseName`／`getWeaponByName`／`getArmorByName`／`isShieldItem` 都經 `resolveEquipmentName()`（`index.html:4010-4228`）：使用者物品層做在 `resolveEquipmentName()` 裡，熟練、精通、盾牌等判斷確實不用改
  - 名稱唯一檢查在 `tools/magic-item-content/load.js:260-272`
  - 同調上限走 `getAttunementLimit()`（`character-rules.js:216-229`、`inventory.js:1157-1160`），自訂物品只要目錄查得到 `attunement` 就會算進去
- 建置用 `ensureEquipped()` 遇到對不上的名稱不會亂補物品（`inventory.js:1025-1030` 只補基本款認得的名稱）。所以找不到作品時「物品欄保留、欄位保留並標示」（§22.3 第 5 點）照現行程式就成立。
- iOS 15：規劃用到的 `crypto.randomUUID()`（附退路）、`<template>`、`storage` 事件都在 Safari 15.4 以內，沒有 lookbehind 等新語法要求。
- 驗證旗標都存在：`validate-ui.js` 的 `--data-only`／`--share-only`／`--dialogs-only`／`--pdf-only`，`validate-onboarding.js --imports-only`，`validate-spell-search.js --equipment-only`，`validate-tabletop-rest.js` 的 `shortCases`，`validate-action-metadata.js` 的 `verifyCoverage`。
