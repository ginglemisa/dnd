# 開關型狀態（狂暴、荒野形態、變形術……）企劃

2026-12-02 寫給「接手實作的 AI agent」。讀這份文件＋repo 就能開工，不需要先前的對話。
規範一律以 [AGENTS.md](../AGENTS.md) 為準（資料相容、存檔版本、驗證、交付）；外觀與互動以 [DESIGN.md](../DESIGN.md)、刻意的行為決定以 [BEHAVIOR.md](../BEHAVIOR.md) 為準。這份企劃和它們衝突時，先回報。

文件裡「網站」指這個 repo 的角色卡網站；「跑團」指跑團模式（`tabletop-*.js`）；「角色卡」指一般角色卡畫面。

> 公開檔案的規矩：非 SRD（內容檔 `source: extended` 或使用者提到的其他書）子職、能力，不在公開檔案、程式註解或提交訊息寫原書名稱；這份企劃只用「加強荒野形態的德魯伊子職」這種描述。

---

## 0. 一頁看懂

### 0.1 目標

做一套**通用的「開關型狀態」**：角色在跑團時可以「開始」某個狀態、之後「結束」它；狀態開著時，網站暫時改變角色的數值、防禦、攻擊傷害、能不能施法、跑團按鈕與暫時性資源（臨時 HP、野獸的充能動作），關掉就恢復。三個代表案例：

| 案例 | 現在 | 做完後 |
| --- | --- | --- |
| 德魯伊荒野形態 | 已完整實作（`tabletop-druid.js`＋`tabletop-mode.js`） | **內部不重寫**；登記成殼的第一個狀態「荒野形態中」，讓其他效果可以寫「荒野形態中才有」 |
| 野蠻人狂暴 | 只有附贈分頁的「使用能力」按鈕（扣 1 次狂暴）與說明文字 | 跑團有「進入狂暴／結束狂暴」；狂暴中自動顯示抗性、力量檢定與豁免優勢、狂暴傷害加到用力量的武器攻擊、不能施法、進入時結束專注；失能（15 級起改為昏迷）、穿上重甲、長休時自動結束 |
| 變形術（Polymorph） | 只有法術說明 | 施放在自己身上時（或被別人變形時）跑團出現「變形術中」狀態卡：野獸資料卡、臨時 HP、不能施法；臨時 HP 用完或專注結束時自動結束 |

另外把同一個殼開放給：其他 SRD 的開關型能力（天生術法、祝聖武器、卓越護體、龍族之翼、聖潔光輪），內容檔的「某狀態中才生效」寫法（條件詞），以及自創房規資料庫的作品（自創子職能力可以是一個狀態、各種作品可以寫「狂暴中／荒野形態中才有」的給予）。

### 0.2 成功的樣子（玩家看到什麼、能做什麼）

- 5 級野蠻人進跑團：總覽有一列「狂暴　剩 3／3　［進入狂暴］」。按下 → 確認視窗「消耗 1 次狂暴（3 → 2）。」→ 狂暴卡展開成「狂暴中」，列出抗性、優勢、傷害 +2、不能施法；技能頁「力量」相關的檢定與豁免出現「優勢」標籤；總覽「抗性」那一行多了鈍擊、穿刺、揮砍，來源寫「狂暴（職業）」；行動頁主手巨斧的傷害從「1d12+3」變成「1d12+5」；法術頁頂端一條「狂暴中」狀態列並寫「狂暴中不能施法，也不能維持專注。」
- 被打到 0 HP → 昏迷 → 狂暴自動結束，toast「你陷入失能，狂暴結束。」；按「復原上一筆」連狂暴一起回來。
- 野蠻人／德魯伊兼職：可以先變形再狂暴，兩張卡都在；狂暴的效果照樣算（變形中的武器攻擊照舊是野獸攻擊，見 4.6）。
- 法師 7 級施放變形術、目標選「自己」→ 選一隻 CR 不超過 7 的野獸（沒選就取消這次施法，法術位不扣）→ 獲得野獸 HP 等量的臨時 HP，總覽出現一張精簡的「變形術」卡（棕熊、臨時 HP 剩多少、AC、速度、被動察覺）；按「查看資料卡」開生物視窗：完整資料卡、攻擊與傷害骰直接擲、受傷／治療／臨時 HP、每日次數打勾、充能能力擲骰決定充能。專注結束或臨時 HP 歸 0 時自動結束、剩下的臨時 HP 清掉。
- 自創子職的作者可以把一項能力設成「可以開關的狀態」（例如「化身」），再寫「化身中：AC +2、火焰抗性」；德魯伊自創子職可以寫「荒野形態中：AC 至少 13＋感知、變形時臨時 HP 是德魯伊等級的 3 倍」。
- 角色卡（非跑團）與 PDF 的數字**完全不變**（狀態只在跑團算，見決定 A1）。

### 0.3 範圍

做：共用的殼（狀態登記、存放、開始／結束、自動結束、休息、失能、顯示）、條件詞（內容檔與自創作品）、狂暴、荒野形態接上殼、其他 SRD 開關能力、自創作品的狀態與條件給予、變形術（目標是自己的角色）。

### 0.4 不做（這一案）

- **不重寫荒野形態**：換屬性、換攻擊、物品分格、已知形態、`druid-beast-<id>-<條目 id>` 動作 key、`bestiary-id-baseline.json` 一律不動；只在外面加登記與幾個小接點（第 4.6 節）。
- 不計時：網站不追蹤回合、分鐘、小時；持續時間只寫文字，玩家手動結束（同荒野形態、樹膚術）。
- 不做「延長狂暴」的回合追蹤、不自動擲頑強狂暴以外的任何豁免。
- 不把傷害抗性套進「受到傷害」輸入（受傷時不自動減半；抗性照舊只顯示）。
- 不搬動現有的法術持續效果（法師護甲、樹膚術、大步奔行、橡棍術，`tabletop-mode.js` 的 `PERSISTENT_SPELL_EFFECTS`）。它們已經是一種開關，運作正常；之後要不要併進殼另案（B12）。
- 不做真實變形術（True Polymorph）、變身術（Shapechange）、動物變形（Animal Shapes）、加速術、變巨術／縮小術的自動化；殼要能容納，但這一案只做變形術（自己）。
- 不讓狀態影響角色卡、PDF、分享連結的內容（分享頁的看的人可以在頁面記憶體裡開關，見 4.10）。
- 不新增前端框架、不新增 runtime 依賴、不新增測試框架。

---

## 1. 背景與原則（開工前一定要懂的事）

1. **教學網站**：角色卡的選擇不自動替玩家填（快速創角除外）。這一案改的是跑團的「戰鬥狀態」（跟 HP、狀態、專注同一類），照規則自動結束狀態、自動結束專注是可以的，但**一律在確認視窗或 toast 寫出來**，不悄悄改。
2. **規則以專案內容檔為準**：`content/srd/classes/*.yaml`、`content/srd/subclasses/*.yaml`、`content/srd/spells/*.yaml` 的文字就是規則來源。不查網路、不憑記憶改規則。發現內容檔互相矛盾時，列出來交給使用者（第 8 節）。
3. **持久化相容**：新欄位要能被舊頁面（PWA 還沒更新的分頁）安全忽略；舊資料讀進新頁面行為不變。這一案設計成**不需要**加 `CHARACTER_STATE_VERSION`、不需要加內容庫 `version`（理由見 3.1、5.4）。
4. **兼職剛上線**：職業與等級一律經 `getCharacterClassEntries()`／`getCharacterClassLevel()`；狂暴傷害看野蠻人的職業等級、荒野形態看德魯伊的職業等級；「不能施法」擋住角色所有職業的法術（含契約法術位、物品施法、卷軸）。
5. **跑團非法術能力用穩定 key**：現有動作 key（狂暴 `dynamic-bonus-barbarian-3te1cj` 等）不改；這一案不新增動作 key（開始／結束是同一個動作的說明區控制項，同荒野形態的做法）。

---

## 2. 現況盤點

### 2.1 跑團的戰鬥狀態與存檔

| 項目 | 位置 | 說明 |
| --- | --- | --- |
| 戰鬥狀態物件 | `tabletop-mode.js` 的 `DEFAULT_COMBAT_STATE`、`combatState`、`normalizeCombatState()`、`collectState()`、`applyState()` | 欄位：`temporaryHp`、死亡豁免、`heroicSacrifice`、`activeConditions`、`exhaustionLevel`、`concentrationSpellId`、`mageArmorActive`／`barkskinActive`／`longstriderActive`／`shillelaghActive`、`droppedHands`、`endedConcentrations`、`builtInResourceUsage`、`createdSpellSlots`、`customResources`、`druid` |
| 存到哪 | `index.html` 的 `collectStateObject()` 最後 `Object.assign(data, TabletopMode.collectState())` | 戰鬥狀態攤平成角色資料的頂層鍵，跟角色一起進 autosave（`AUTO_SAVE_KEY`，已在 `AUTOSAVE_LOCK_KEYS`）與 JSON |
| 分享 | `index.html` 的 `SHARE_TABLETOP_STATE_KEYS`（`collectShareState()` 刪掉這些鍵） | 「即時戰鬥狀態」不分享：狀態、專注、法術持續效果、資源用量、臨時法術位都不帶；`droppedHands` 例外（帶）；`druid` 只帶 `knownForms` |
| 匯入預檢 | `index.html` 的 `validateCharacterState()`；專用檢查 `isValidDroppedHands()`、`isValidCreatedSpellSlots()` | 形狀不對整份拒絕 |
| 選擇性省略 | `collectState()` 的 `createdSpellSlots`、`droppedHands` | 沒有內容時不寫，舊格式不變——新欄位照這個做 |
| 狀態（中毒、昏迷…） | `activeConditions`（`normalizeActiveConditions()`、`updateActiveConditions()`、`addActiveCondition()`、`removeActiveCondition()`） | 失能時自動結束專注 `interruptIncapacitatedConcentration()`；昏迷時手上的東西掉落 |
| 專注 | `concentrationSpellId`（`setConcentrationSpellId()`、`stopConcentration()`）；長休清掉 | 換專注時記 `endedConcentrations` 提醒 |
| 法術持續效果 | `PERSISTENT_SPELL_EFFECTS`、`getPersistentSpellEffects()`、`setPersistentSpellEffect()`、`renderStatEffectNote()` | 法師護甲、樹膚術、大步奔行、橡棍術：布林開關，只在跑團改數字（綠字＋下面一行說明），角色卡維持原數值 |
| 同步與自動結束 | `synchronizeCharacterState()` | 角色卡欄位變動後：失能結束專注、失能或等級不符結束荒野形態、穿上護甲結束法師護甲、手上沒棍結束橡棍術 |
| 復原上一筆 | `createLifeSnapshot()`、復原時寫回 | 快照含 `druidFormKey`、HP、臨時 HP、死亡豁免、`activeConditions` |
| 休息 | `commitRest()` | 長休：清專注、清臨時法術位、力竭 −1、**結束荒野形態與荒野夥伴**、HP 回滿；短休不結束荒野形態 |
| 失能判斷 | `getDruidContext()` 裡的 `incapacitated`（`heroicSacrifice` 或 `activeConditions` 有失能、麻痺、石化、震懾、昏迷）；`isIncapacitated()` 只看 `incapacitated` | 兩處寫法不同，新程式請統一用一支（C6） |

### 2.2 效果管線（給予 → 數字）

| 項目 | 位置 | 說明 |
| --- | --- | --- |
| 效果來源入口 | `character-rules.js` 的 `getActiveEffectSources()` | 合併：內建魔能祈喚（`class-features-ui.js` 的 `getActiveBuiltinInvocationEffectSources()`）、專長（內容檔＋自創，`UserContent.getActiveFeatEffectSources()`）、自創子職、自創祈喚／超魔法、選項庫、自創種族、自創物品。每筆 `{ source: { kind, id, label, builtin?, classId? }, effects, picks, masteries }` |
| 種類名稱 | `EFFECT_SOURCE_KIND_LABELS`（`feat`、`subclass`、`race`、`item`、`class`、`invocation`、`option`） | `class` 已預留但**目前沒有提供者**：內建職業／子職能力的 `grants` 只有熟練類（武器、護甲、語言、戲法、檢定加值），走熟練的路，不進這條管線 |
| 讀取 helper | `getActiveEffectSummary()`、`getActiveEffectAdvantages()`、`getActiveEffectDisadvantages()`、`getActiveEffectValues()`、`getActiveEffectNumbers()`、`getActiveEffectMovement()`、`getActiveEffectBonusList()`、`getActiveEffectHitPoints()`、`getActiveEffectUnarmoredAc()`、`getActiveEffectTargetedBonuses()`、`getActiveEffectAttackBonuses()`、`getActiveEffectSpellBonuses()`、`getActiveEffectMediumArmorDexMax()` | **每一支都已經接受 `sources` 參數**（預設 `getActiveEffectSources()`）——這是這一案的關鍵接點 |
| 條件 | `isEffectConditionMet(condition, { armor, heavyArmor, shield })`、`EFFECT_CONDITION_LABELS` | 只有穿戴條件（`armor`、`noArmor`、`noShield`、`unarmored`、`notHeavyArmor`），由各算式自己判斷 |
| 加值數字 | `resolveEffectBonusValue()` | 整數、`"proficiency"`、`{ ability, minimum? }` 三種；**沒有「職業特性表欄位」**（狂暴傷害要加，見 3.4） |
| 攻擊加值 | `index.html` 的 `getEffectAttackBonuses(magicEffects, ranged)`；`isEffectAttackBonusApplicable()` | 只分近戰／遠程，**不知道這次攻擊用哪個屬性**（狂暴傷害要「用力量」，見 3.4） |
| AC／速度 | `index.html` 的 `getEffectArmorClassOptions()`、`getEffectSpeedBonuses()`、`getEffectBonusContext()` | 角色卡算式；荒野形態傳野獸屬性重算 |
| 優勢／劣勢 | `index.html` 的 `getTabletopRollModes(magic, { wildShape })`；`character-rules.js` 的 `getContentAdvantages()`（內容檔能力的 `advantage`）、`combineRollModes()`、`expandRollModeTarget()` | 目標寫法：技能、「先攻」「力量豁免」「力量檢定」（展開成力量技能）「死亡豁免」「專注」 |
| 抗性／免疫 | `tabletop-mode.js` 的 `getDamageDefenseEntries(kind)`、`getConditionImmunityEntry()`；職業能力抗性 `character-rules.js` 的 `getClassResistanceSources()`（內容檔 `resistances`、選項、`resistancesByChoice`） | 跑團總覽「抗性」一行合併所有來源 |
| 跑團提示 | `tabletop-mode.js` 的 `getClassHintEntries(panel)`（內容檔 `hint: { panels, group, hideWhenIncapacitated }`）、`getContentFeatHintEntries()`、`UserContent.getUserFeatHintEntries()` | `hideWhenIncapacitated` 是「看狀態決定顯不顯示」的前例——條件詞的 `hint.while` 照它做 |
| 魔法物品 | `character-rules.js` 的 `getActiveMagicEffects(context)`；跑團 `tabletop-mode.js` 的 `getMagicEffects()`（荒野形態依每一格的穿戴） | 不在這一案範圍，只要別弄壞 |

### 2.3 荒野形態（已實作，第 5d、5e 步）

| 項目 | 位置 |
| --- | --- |
| 狀態 | `combatState.druid`（`normalizeDruidState()`）：`knownForms`、`formKey`、`equipment`（四格 wear／drop／merge）、`acOverride`、`companion`、`beastUsed` |
| 規則與上下文 | `getDruidContext()`（德魯伊職業等級、次數、失能）、`getDruidForm()`（失能或不合規則時回 `null`，但 `formKey` 保留）、`getDruidWildShapeRules()`、`getDruidWildShapeMaxCr()`、`isDruidBeastAllowed()`、`getDruidBeastForms()` |
| 操作 | `commitDruidOperation(operation, selection, token)`：`known`、`shape`（扣次數、臨時 HP＝德魯伊等級）、`end`、`companion`、`aid`、`resurge-*`、`evergreen`、`magician`、`recover`、`beast-use`／`beast-recharge`、`forget` |
| 數值換算 | `getDruidEffectiveValue(id, fallback)`（屬性、豁免、技能、先攻、被動察覺、速度、AC；效果來源的 AC／速度加值照變身時穿戴）、`getDruidSpeedText()`、`getDruidWornState()`、`getWildShapeEquipmentWear()` |
| 不能施法 | `isWildShapeCastingBlocked()`（18 級獸形施法例外）；呼叫端：`tabletop-mode.js`（`getSpellCastOptions()`、`commitSpellCastResource()`、荒野夥伴）、`tabletop-spells.js`（施法、物品施法、卷軸、法術詳情）、`tabletop-custom-spells.js` |
| 畫面 | `tabletop-druid.js`：`renderOverview()`（總覽狀態卡 `#tabletop-druid-overview`，`.druid-card`）、`renderStrip()`（技能／行動／法術頁 `.druid-strip`）、變形與已知形態視窗、野獸攻擊卡、資源列 |
| 共用外觀 | DESIGN.md「跑團的暫時狀態（荒野形態）」：一件事一個名字、一種樣子；總覽一張狀態卡、其他頁一條狀態列；「剩 2／3」＋小方框；暫時改變的數字綠字＋下面一行「綠字＝…」——**明文寫著「之後的開關型效果（狂暴等）沿用這個殼」** |
| 測試 | `validate-tabletop-druid.js`：`Druid: … metadata, mechanics and state assertions`（變形扣次數與臨時 HP、保留專注、角色卡數值不變、野獸數值、變形中不能施法、失能結束形態 "indirect incapacitation ends shape"、JSON 還原、分享只帶已知形態…）、`Wild shape 5e: custom beasts, missing forms, sharing, deletion, CR grant…`、`Fixed bonuses in wild shape…`、`Druid status card, strips, known forms, shape cards…autosave and responsive layout`、`Persistent spells: casting, targets, cancellation, stacking…` |

### 2.4 狂暴（目前）

- 內容檔 `content/srd/classes/barbarian.yaml`：`barbarian-rage`（資源 `barbarian-rage`，次數 `rageUses`，短休恢復 1、長休全部；附贈動作 key `dynamic-bonus-barbarian-3te1cj`，說明接上 `barbarian-instinctive-pounce`、`barbarian-relentless-rage`、`barbarian-persistent-rage`）；特性表欄 `rageDamage`（1 級 +2、9 級 +3、16 級 +4）；`values.rageDamageText`、`frenzyDice`。
- 跑團：附贈分頁的「狂暴」說明＋「使用能力」（`tabletop-actions.js` 的 `requestActionResourceUse()`：確認「消耗 1 次狂暴（3 → 2）。」→ `consumeActionResource()`）。**沒有任何狀態**：抗性、優勢、傷害、施法限制都只是說明文字。
- 相關能力：先祖學識（`barbarian-primal-knowledge`，狂暴中可用力量做五種技能，`hint` 在技能頁、常駐）、頑強狂暴（`barbarian-relentless-rage`，資源記 DC）、持久狂暴（`barbarian-persistent-rage`，擲先攻恢復次數的按鈕在 `tabletop-actions.js`；15 級起只有昏迷或穿重甲結束）、本能飛撲；狂戰士道途（`content/srd/subclasses/barbarian-berserker.yaml`）的狂怒（`barbarian-frenzy`）、無我狂暴（`barbarian-mindless-rage`，`hint` 在總覽、常駐）。
- 自創子職：按鈕可以扣 `barbarian-rage`（`user-content.js` 的 `SUBCLASS_CLASS_RESOURCES`）；說明可以寫 `{狂暴傷害}`（`CLASS_TEXT_FIELDS`）。
- 測試：`validate-action-metadata.js` 的動作清單（`["bonus",1,"等級 1：狂暴","dynamic-bonus-barbarian-3te1cj"]`）、野蠻人 11–20 級說明接續與資源（`Barbarian ${level}: Rage resource`）、狂怒骰；`validate-tabletop-rest.js` 的狂暴恢復（`["barbarian", 1, "barbarian-rage", 2, 1]` 等）。

### 2.5 變形術與其他法術（目前）

- `content/srd/spells/polymorph.yaml`：四環、專注、感知豁免；網站版要點：形態是 CR 不超過目標的野獸（目標沒有 CR 時看等級）、數值換成野獸（保留陣營、個性、生物類型、HP、生命骰）、獲得野獸 HP 等量的臨時 HP、法術結束時剩下的臨時 HP 消失、臨時 HP 用完時對它提前結束、不能說話或施法、裝備融入且沒有效果。跑團只有法術說明與施法（扣法術位、設專注）。
- 怪物資料：`bestiary.js` 的 `BestiaryCatalog`（`getTabletopView()`、`getRow()`、`renderCard()`）；野獸（`type: beast`）的完整資料同步就有；挑選視窗 `BestiaryViewer.openPicker()`；資料卡 `BestiaryViewer.createCardElement()`。
- 其他候選（內容檔已有說明，沒有狀態）：`haste`（加速術）、`enlarge-reduce`（變巨術／縮小術）、`shapechange`、`true-polymorph`、`animal-shapes`。

### 2.6 其他 SRD 開關型能力（目前都只有按鈕或說明）

| 能力 | 內容檔 | 狀態中的效果 | 結束 |
| --- | --- | --- | --- |
| 天生術法 `sorcerer-innate-sorcery`（術士 1） | `classes/sorcerer.yaml`，資源 2 次、長休 | 術士法術 DC +1；術士法術攻擊有優勢 | 1 分鐘（不計時） |
| 祝聖武器 `paladin-sacred-weapon`（奉獻之誓 3） | `subclasses/paladin-devotion.yaml`，扣引導神力 | 該武器攻擊＋魅力調整值（至少 +1）；可改光耀傷害；發光 | 10 分鐘、隨時結束、不再攜帶武器 |
| 卓越護體 `monk-superior-defense`（武僧 18） | `classes/monk.yaml`，3 點專注點（目前按鈕沒有扣資源） | 力場以外所有傷害抗性 | 1 分鐘、失能 |
| 龍族之翼 `sorcerer-dragon-wings`（龍族術法 14） | `subclasses/sorcerer-draconic.yaml`，1 次、長休 | 飛行 60 呎 | 1 小時、隨時結束 |
| 聖潔光輪 `paladin-holy-nimbus`（奉獻之誓 20） | 同上，1 次、長休 | 邪魔或不死生物迫使的豁免有優勢；靈氣光耀傷害 | 10 分鐘、隨時結束 |

### 2.7 自創房規資料庫（和這一案有關的部分）

- 給予格式 `user-content.js` 的 `normalizeGrants()`（`GRANT_KEYS`、`GRANT_ITEMS`、B 層 `BONUS_GRANT_KEYS`／`normalizeBonusGrant()`）；**不認得的鍵原樣保存**（`takeExtras()`，每筆作品各自一份額度）。
- 自創子職能力：`SUBCLASS_FEATURE_KEYS`（`grants`、`hint`、`resource`、`actions`（`use: { from: self|feature|class, … }`）、`optionSet`、`spells`…）；效果來源 `getActiveSubclassEffectSources()`。
- 自創專長、種族特質、選項庫選項、自創祈喚的給予各有效果來源函式（`getActiveFeatEffectSources()`、`getActiveRaceEffectSources()`…）。
- 編輯視窗的給予區是共用元件 `createGrantEditor()`。
- 規劃稿 `content/USER-CUSTOM-SUBCLASS-FEAT-PLAN.md` 第 8 節與 21.7、21.31 第 14 項把「變身或狂暴中才生效」「子職改形態的 AC、臨時 HP、形態中施法」明確留給這一案。

### 2.8 相關驗證腳本（現有）

| 腳本 | 和這一案相關的段落 |
| --- | --- |
| `validate-action-metadata.js` | `Condition links, concentration, hazard rolls, themed hints and JSON/share/autosave`（狀態、專注、分享不帶）；動作清單與 key；`Fixed bonuses: …`、`Fixed bonuses 7b: …`（效果管線數字）；`Multiclass C7: …`；野蠻人說明與資源 |
| `validate-tabletop-druid.js` | 見 2.3；`Persistent spells: …` |
| `validate-tabletop-rest.js` | `Rest mechanics`（各職業資源恢復，含狂暴）、`Rest choices, …` |
| `validate-tabletop-spellcasting.js`（純 Node） | 法術 metadata、專注、自動擲骰 |
| `validate-ui.js` | `--data-only`（存檔／分享／匯入安全，`verifyCharacterDataSafety`）、`--share-only`、`--multiclass-only` |
| `validate-layout.js` | 375／1280 各頁與視窗、極端角色（8 職業兼職） |

---

## 3. 設計：狀態模型

### 3.1 狀態是什麼、存在哪

**狀態定義**（不存檔，由規則資料算出）：

```
{
  id,            // 狀態 ID，見 3.2
  label,         // 「狂暴」（卡片小標、條件詞「狂暴中」）
  activeLabel,   // 「狂暴中」（預設 label + "中"）
  owner,         // { kind: "class"|"subclass"|"feat"|"user-subclass"|"spell"|…, classId?, featureId? }
  start: { resource?, cost?, requires?: ["notHeavyArmor"], temporaryHp? },
  endsOn: ["incapacitated"|"unconscious"|"heavyArmor"|"armor"|"shortRest"],   // 長休一律結束
  blocksCasting: boolean, endsConcentration: boolean,
  duration,      // 只顯示的完整句子（含狀態名稱、不含句號）：「狂暴最長持續 10 分鐘，每回合要攻擊、迫使敵人豁免，或用附贈動作延長」
  summary,       // 卡片上的效果摘要（數值已填好）
  derived: boolean // true：狀態開不開由別的資料決定（荒野形態），殼不存它
}
```

**開著的狀態**（存檔）：`combatState.activeStates`

```
activeStates: [
  { id: "barbarian-rage" },
  { id: "spell-polymorph", form: "brown_bear", by: "self", used: { "bite": 1 } }
]
```

- 和 `createdSpellSlots`、`droppedHands` 一樣：**空的時候不寫**，舊資料與一般存檔格式不變。
- autosave、JSON 帶；**分享不帶**（加進 `SHARE_TABLETOP_STATE_KEYS`，同 `activeConditions`、`concentrationSpellId`）。
- 匯入預檢：`index.html` 新增 `isValidActiveStates()`：陣列、最多 20 筆、每筆是物件、`id` 是 1～100 字的字串（`/^[a-z0-9][a-z0-9:_-]{0,99}$/i`）、同一個 `id` 不重複；只收已知欄位（`id`、`form`（≤100 字字串）、`by`（`self`／`other`）、`used`（物件：鍵是生物條目 ID，`/^[a-z0-9][a-z0-9_-]{0,59}$/i`，最多 30 個；值是 1～20 的整數＝已用幾次；0 次不寫、空物件不寫））。不合格整份拒絕（同 `createdSpellSlots`）。
- `used` 刻意不照荒野形態 `druid.beastUsed`（`["<生物 ID>:<條目 ID>", …]`，一筆＝用掉 1 次）的陣列：怪物資料有「每天 N 次」（`getTabletopView()` 的 `recovery: "daily"`＋`uses: N`），要記次數；生物固定是那一筆的 `form`，鍵不用再帶生物 ID。換形態（換 `form`）時清空。
- 舊頁面讀到 `activeStates`：`normalizeCombatState()` 不認得、直接丟掉；`validateCharacterState()` 的一般檢查照收。→ **不加存檔版本**（AGENTS「單純新增欄位不用加」）。
- 讀檔時（`applyState()`）照原樣收下，不立刻檢查來源在不在（內容庫、職業資料可能還沒掛好）；開頁初始化完成後的 `synchronizeCharacterState()` 才結束來源已不在的狀態（C4）。
- **荒野形態不進 `activeStates`**：它的真實資料是 `combatState.druid.formKey`；殼裡登記成 `derived` 狀態 `druid-wild-shape`，「開著」＝`getDruidForm()` 不是 `null`（第 4.6 節）。
- 「復原上一筆」：`createLifeSnapshot()` 加上 `activeStates` 的複本，復原時寫回（受傷降到 0 會自動結束狂暴，復原要一起回來）。

### 3.2 狀態 ID

- 內容檔能力的狀態：**直接用能力 ID**（`barbarian-rage`、`sorcerer-innate-sorcery`、`paladin-sacred-weapon`、`monk-superior-defense`、`sorcerer-dragon-wings`、`paladin-holy-nimbus`）。能力 ID 已由 `class-id-baseline.json` 把關，不另開基準檔（C3）。
- 荒野形態：`druid-wild-shape`（能力 ID）。
- 法術：`spell-<spellId>`（`spell-polymorph`）。`spellId` 由 `spell-id-baseline.json` 把關。
- 自創子職能力的狀態：能力 ID `<子職 ID>-f<n>`（`user-sc-abcd1234-f3`）；自創專長、種族特質若之後開放，同樣用各自的作品／特質 ID。

### 3.3 殼的 API（`TabletopMode`）

新增（名稱可以調整，但請一次定下、寫進 AGENTS 的入口表）：

| 函式 | 說明 |
| --- | --- |
| `getStateDefinitions()` | 角色現在「有」的狀態定義（照職業等級、子職、專長、內容庫、法術），含 derived 的荒野形態 |
| `getActiveStateIds()` | 現在開著而且生效的狀態 ID（`activeStates` 中來源還在的，加上變形中的 `druid-wild-shape`） |
| `isStateActive(id)` | 同上，單一個 |
| `startState(id, options)` | 檢查（有這個狀態、沒開著、資源夠、`requires` 成立、沒失能）→ 扣資源 → 套用開始時的副作用（結束專注、解除免疫的狀態、臨時 HP）→ 寫入 → 存檔 → 重畫。**一次驗證、一次寫入**（照 `commitDruidOperation()` 的原子性與 token 做法）。回傳 `{ ok, message }` |
| `endState(id, reason)` | 拿掉、清理（變形術清臨時 HP）、toast（reason 決定文字，見第 6 節） |
| `getCastingBlocker()` | `{ blocked, reason }`：荒野形態（沿用 `isWildShapeCastingBlocked()` 的判斷）、任何 `blocksCasting` 的狀態；reason 是要顯示的句子 |
| `getEffectSources()` | `getActiveEffectSources({ states: getActiveStateIds() })` 的快捷方式，跑團算數字一律用它 |

- `isWildShapeCastingBlocked()` **保留、行為不變**（測試與舊呼叫端在用）；施法的呼叫端改看 `getCastingBlocker()`，訊息照 reason 寫。
- 新的畫面程式放新檔 `tabletop-states.js`（`TabletopStates`，`defer`，排在 `tabletop-mode.js` 之後、`tabletop-druid.js` 之前）。新增檔案時同步：`index.html` 的 `<script>` 與 `?v=`、`tools/pwa-release.js` 的核心清單、`tools/check-site.js` 的必要全域物件、`build-offline-nopdf.ps1`（確認內嵌）、`tools/run-validations.js` 不用動。

### 3.4 條件詞：「某狀態中才生效」

#### 3.4.1 內容檔（職業、子職、專長 YAML）

在**能力層**加兩個欄位（不放進 `grants` 裡，理由見 3.4.3）：

```yaml
- id: barbarian-rage
  ...
  state:
    label: 狂暴
    start: { resource: barbarian-rage, requires: [notHeavyArmor] }
    endsOn: [incapacitated, heavyArmor, shortRest]
    endsOnByLevel:                     # 選填：某級起改寫（持久狂暴）
      - { level: 15, endsOn: [unconscious, heavyArmor, shortRest] }
    blocksCasting: true
    endsConcentration: true
    duration: 狂暴最長持續 10 分鐘，每回合要攻擊、迫使敵人豁免，或用附贈動作延長
    durationByLevel:                   # 選填：某級起改寫（持久狂暴）
      - { level: 15, duration: 狂暴最長持續 10 分鐘，不需要延長 }
    summary: |                          # 數值填空同 tabletop 文字（{rageDamageText}）
      ...
  stateGrants:
    - state: barbarian-rage
      grants:
        resistances: [bludgeoning, piercing, slashing]
        advantage: [力量檢定, 力量豁免]
        attackBonus: { damage: { progression: rageDamage }, ability: str }
  actions:
    - mode: bonus
      key: dynamic-bonus-barbarian-3te1cj      # 不變
      resource: barbarian-rage
      state: start                             # 新：這個按鈕開始這項能力的狀態
```

```yaml
# 狂戰士道途
- id: barbarian-mindless-rage
  stateGrants:
    - state: barbarian-rage
      grants: { conditionImmunities: [charmed, frightened] }
  hint: {panels: [overview], while: barbarian-rage}

# 先祖學識：提示只在狂暴中出現
- id: barbarian-primal-knowledge
  hint: {panels: [skills], while: barbarian-rage}
```

- `content/schema/feature.schema.json`：`feature` 加 `state`、`stateGrants`；`hint` 加 `while`；`action` 加 `state: start`；`option` 也可以有 `stateGrants`（職業選項）。專長 schema（`feat.schema.json`）加 `stateGrants`、`hints[].while`。
- 建置檢查（`tools/` 的內容建置）：`stateGrants[].state` 必須是**存在的狀態 ID**（任何職業、子職的 `state`，或 `druid-wild-shape`、`spell-*`）；`state` 只能出現在有 `id` 的能力；`action.state: start` 只能在有 `state` 的能力上；`stateGrants` 只收 3.4.4 的鍵。
- 產物：`classRules` 的能力帶 `state`、`stateGrants`；`classFeatures` HTML 不變（說明文字照舊）。

#### 3.4.2 自創作品

- 自創子職能力、自創專長、自創種族特質、選項庫的選項、自創魔能祈喚：作品層加 `stateGrants: [{ state, grants }]`（每項最多 2 組；`grants` 用同一個 `normalizeGrants()`，再用 3.4.4 的清單過濾）。
- 自創子職能力（第 7 步）另可以有 `state`：`{ label（1～6 字）, start?: { use: <同按鈕的 use> }, endsOn?: [...], blocksCasting?: true, temporaryHp?: { kind: "classLevel"|"level"|"fixed", multiplier?: 1～5, value?: 1～50 } }`；一個子職最多 3 個狀態、每項能力最多 1 個。
- 能引用的狀態：內建狀態（只列角色可能有的：狂暴中、荒野形態中、天生術法中…，選單照作品所屬職業排序，見第 6 節的編輯視窗）、**同一個作品**自己的狀態。不能引用別的作品的狀態（簡單、刪除不連動）。
- 跑團按鈕（自創子職 `actions[]`）可以加 `while: <狀態 ID>`：只在狀態中出現（例如「化身中才有的攻擊」）。
- 跑團提示 `hint` 可以加 `while`。

#### 3.4.3 為什麼不寫在 `grants` 裡

`normalizeGrants()` 對不認得的鍵是「原樣保存、照樣套用認得的部分」。如果寫成 `grants: { resistances: [...], while: "barbarian-rage" }`，**舊頁面（PWA 還沒更新的分頁、別台裝置）會無條件套用抗性**。把條件給予放在獨立的 `stateGrants`：舊頁面整塊當成不認得的欄位原樣保存、完全不套用——安全。所以**不加內容庫 `version`**。`state`、`hint.while`、`actions[].while` 在舊頁面被忽略的後果只是「沒有狀態卡」「提示常駐」「按鈕常駐」，可以接受。

#### 3.4.4 狀態給予可以用的鍵

可以：`resistances`、`immunities`、`conditionImmunities`、`advantage`、`disadvantage`、`darkvision`、`movement`、`acBonus`、`unarmoredAc`、`saveBonus`、`checkBonus`、`initiativeBonus`、`speedBonus`、`attackBonus`、`spellBonus`，以及荒野形態專用（只有 `state: druid-wild-shape` 能用，第 4.6 節）：`wildShapeAc`、`wildShapeTempHp`、`wildShapeCasting`。

不可以（熟練、語言、屬性、最大 HP、徒手攻擊、CR 上限這類「角色卡上的永久資料」）：`abilityIncrease`、`saves`、`skills`、`expertise`、`tools`、`languages`、`languageNames`、`armor`、`armorItems`、`weapons`、`improvisedWeapons`、`weaponMastery`、`unarmedStrike`、`hitPoints`、`mediumArmorDexMax`、`deathSaveMinimum`、`wildShapeMaxCr`。內容檔由建置擋、自創作品由 `normalize*()` 擋（整份拒絕）。

玩家選（`{ choose }`）在狀態給予裡**不開放**（只收固定值），避免多一套 `__userContentPicks` 鍵。

#### 3.4.5 新的加值寫法

- `attackBonus.ability: "str"|"dex"`：只加在用那個屬性的攻擊。`index.html` 的武器與徒手算式本來就知道這一次用力量還是敏捷（`calculateUnarmedAttack()` 的 `useDex`，武器的靈巧取高）——`getEffectAttackBonuses(magicEffects, ranged, { ability, sources })` 多收這兩個參數，`isEffectAttackBonusApplicable(item, ranged, ability)` 多判一條。投擲用力量的武器算。
- 加值數字 `{ progression: <特性表欄位 ID> }`：照**這個來源所屬職業**的職業等級讀 `classRules[職業].progression[欄位]`（狂暴傷害 `rageDamage`）。`resolveEffectBonusValue()` 的 `context` 多一個 `classProgression(classId, column)`；效果來源要帶 `source.classId`（內建職業／子職的提供者一定帶）。顯示文字「狂暴傷害」（`describeEffectBonusValue()` 讀特性表的 `label`）。自創作品不開放（自創子職已有 `{狂暴傷害}` 的說明填空；要加數字時用固定值）。
- `spellBonus.classId`：只加在那個職業的法術（天生術法「術士法術 DC +1」）。兼職法師／術士時只影響術士的法術。只有內容檔用；自創作品不開放（C7）。

### 3.5 效果怎麼接進管線

1. 每個提供效果來源的函式，在產出 `stateGrants` 的那一筆時加 `state: "<狀態 ID>"`（在 `source` 外層，例如 `{ source, effects, state: "barbarian-rage" }`）。
2. 新增內建職業的提供者 `getActiveClassStateEffectSources()`（`character-rules.js`）：對 `getCharacterClassEntries()` 的每個職業，讀 `getClassFeatureRules(classId, subclassId)` 中等級已到的能力（含勾選的選項）的 `stateGrants`，產出 `{ source: { kind: feature.subclass ? "subclass" : "class", id: feature.id, label: feature.name, classId, builtin: true }, effects: grants, picks: {}, masteries: [], state }`。內容檔專長的 `stateGrants` 由專長提供者照同一個形狀產出。
3. `getActiveEffectSources(options = {})`：合併所有提供者後，**過濾掉 `entry.state` 不在 `options.states` 裡的**。不傳 `states`（角色卡、PDF、分享、所有既有呼叫端）＝只有永久效果，行為和現在完全一樣。
4. 跑團算數字時傳 `TabletopMode.getEffectSources()`：

| 跑團的數字或顯示 | 接法 |
| --- | --- |
| 優勢／劣勢標籤 | `index.html` 的 `getTabletopRollModes(magic, { wildShape, sources })` 把 `sources` 傳給 `getActiveEffectAdvantages()`／`getActiveEffectDisadvantages()`；`tabletop-mode.js` 的呼叫端傳 `getEffectSources()` |
| 抗性、免疫、狀態免疫 | `tabletop-mode.js` 的 `getDamageDefenseEntries()`、`getConditionImmunityEntry()` 傳 `getEffectSources()` |
| 武器與徒手攻擊（命中、傷害） | `tabletop-actions.js` 的 `getWeaponData()` 呼叫 `calculateHandAttacks()` 時多帶 `effectSources`；`calculateHandAttacks()`／`calculateUnarmedAttack()` 往下傳給 `getEffectAttackBonuses()`（同時帶這次的屬性） |
| 法術 DC、法術命中 | 跑團施法數字（`tabletop-spells.js` 的 `getEntryCastNumbers()`、`index.html` 的 `getSpellCastingBreakdown()`）多收 `sources`（含 `spellBonus.classId` 的過濾） |
| 其他移動方式（龍族之翼的飛行） | `tabletop-mode.js` 的 `getMovementSources()` 用 `getActiveEffectMovement(getEffectSources())` |
| AC、豁免、技能、先攻、速度加值 | 跑團現在**讀角色卡欄位**（`getReadOnlySourceValue()`），不能只換來源。用**差值法**（第 5 步）：`差值 = 算式(跑團來源) − 算式(永久來源)`，加在角色卡的值上（自動計算關掉時也加，玩家手填的值當基準）；改到的數字照 DESIGN 綠字＋說明行。內建 SRD 狀態都不改這幾個數字，所以這一塊排在自創作品之前做就好 |
| 跑團提示 | `getClassHintEntries()`、`getContentFeatHintEntries()`、`UserContent` 的提示：`hint.while` 不在 `getActiveStateIds()` 裡就不列 |
| 不能施法 | 所有施法入口改看 `getCastingBlocker()`（見 2.3 的呼叫端清單，另含物品施法、卷軸、自創法術） |

角色卡、PDF 一律不傳 `states`：**數字不變**（A1）。

### 3.6 開始、結束與自動結束

**開始（`startState`）**
- 前置：角色有這個狀態（定義在 `getStateDefinitions()`）、還沒開著、沒有失能（`incapacitated` 類，同荒野形態）、資源夠、`requires` 成立（`notHeavyArmor`：沒穿重甲；用 `isWearingHeavyArmor()`）。不成立時按鈕停用並寫原因（第 6 節）。
- 扣資源：和「使用能力」同一條（`getActionResourceState()`／`consumeActionResource()` 的邏輯；點數池照 `cost`）。
- 副作用（確認視窗先寫出來）：
  - `endsConcentration`：正在專注時結束專注（`stopConcentration()`），訊息帶法術名稱。
  - 新生效的 `conditionImmunities`：角色身上已有這些狀態就解除（無我狂暴解除魅惑、恐慌）。
  - `temporaryHp`：照定義給臨時 HP（臨時 HP 不疊加：取大的，同荒野形態的做法要先確認，見 B9）。
- 一次驗證、一次寫入，失敗時什麼都不改（照 `commitDruidOperation()`）。

**結束（`endState`）**：手動（卡片、狀態列、行動頁說明的「結束狂暴」）。

**自動結束**（都在 `synchronizeCharacterState()` 或對應流程裡，每次都 toast 一句，見第 6 節）

| 觸發 | 結束哪些 |
| --- | --- |
| 陷入失能（含麻痺、石化、震懾、昏迷帶入的失能、英勇犧牲） | `endsOn` 有 `incapacitated` 的 |
| 陷入昏迷 | `endsOn` 有 `unconscious` 的（持久狂暴 15 級起） |
| 穿上重甲／任何護甲 | `heavyArmor`／`armor` |
| 短休 | `shortRest`（長休視窗、短休視窗的摘要多一行「狂暴結束。」） |
| 長休 | 所有存在 `activeStates` 的狀態 |
| 來源不在（降級、換子職、刪作品、兼職移除職業） | 那個狀態（「角色沒有狂暴這項能力了，狂暴結束。」；C4） |
| 變形術：專注換掉或結束、臨時 HP 歸 0 | `spell-polymorph`（4.7） |

失能的判斷統一用一支（現在 `getDruidContext().incapacitated` 與 `isIncapacitated()` 不同，C6）。

### 3.7 跑團按鈕與暫時性資源

- 內容檔 `action.state: start` 的按鈕（狂暴、天生術法、祝聖武器、卓越護體、龍族之翼、聖潔光輪）：行動頁說明下方原本的「使用能力」換成狀態控制：沒開時「進入狂暴」（同確認視窗）、開著時一行「狂暴中・［結束狂暴］」。動作 key、隱藏偏好不變。
- 自創子職按鈕 `while`：狀態外不出現（行動頁、管理按鈕視窗照舊列出，標「狂暴中才出現」）。
- 暫時性資源：
  - 臨時 HP：狀態開始時給（荒野形態既有、變形術、自創狀態的 `temporaryHp`）；變形術結束時清掉剩下的。
  - 生物的次數類能力（充能、每天 N 次、長休恢復）：荒野形態沿用 `druid.beastUsed`；變形術用自己那一筆的 `used`（3.1），在生物視窗勾選與擲骰充能（4.9）。
  - 這一案**不做**「狀態中才有的次數池」（之後真的需要再加 `state.pool`）。

### 3.8 兼職

- 狀態定義照 `getCharacterClassEntries()` 的每個職業與它的職業等級、子職算（`hasCurrentClassFeature()` 已經這樣）；同一個狀態 ID 不會重複（能力 ID 唯一）。
- 狂暴傷害看野蠻人的職業等級（`{ progression }` 照 `source.classId`）；持久狂暴看野蠻人等級。
- 「不能施法」擋住所有職業的施法、契約法術位、物品施法、卷軸；兼職野蠻人／法師狂暴中法術頁整頁都不能施放。
- 天生術法的 DC +1 只給術士的法術（`spellBonus.classId`）。
- 荒野形態看德魯伊的職業等級（現況）；野蠻人／德魯伊可以同時狂暴與變形。

### 3.9 和現有功能的互動

- **法術持續效果**（法師護甲等）：不動。施法被擋時它們也不能施放（本來就走施法流程）。
- **自訂跑團按鈕、自訂資源**：不動。
- **死亡豁免與「撿回」**：不動；狀態的自動結束排在既有流程之後。
- **休息視窗**：結束的狀態寫進摘要（第 6 節）。
- **擲骰**：不自動擲優勢（同現況，優勢只顯示）。

### 3.10 分享頁

- 分享連結不帶 `activeStates`（看的人一開始是沒有任何狀態）。
- 分享頁可以按「進入狂暴」等（同魔力泉湧轉換、物品次數：只在頁面記憶體），`dndStorage` 在分享頁本來就只寫記憶體；扣的資源也只在記憶體（B6）。
- 狀態按鈕都是 `<button>`，不是角色欄位，`share-readonly.js` 的鎖定不受影響；做完要跑 `validate-ui.js --share-only` 確認。

---

## 4. 各狀態的規格

### 4.1 狂暴（`barbarian-rage`）

| 項目 | 規格（內容檔為準） |
| --- | --- |
| 開始 | 附贈動作；扣 1 次 `barbarian-rage`；**沒穿重甲**（`requires: [notHeavyArmor]`）；失能時不能 |
| 效果 | 鈍擊、穿刺、揮砍抗性；力量檢定（展開到力量技能）與力量豁免優勢；用力量的武器或徒手攻擊傷害＋狂暴傷害（野蠻人等級的特性表 `rageDamage`）；不能施法、不能維持專注（開始時結束專注） |
| 結束 | 手動；失能（1～14 級）／昏迷（15 級起，持久狂暴）；穿上重甲；短休；長休 |
| 不做 | 每回合延長、10 分鐘計時 |
| 相關 | 無我狂暴：狂暴中魅惑、恐慌免疫，開始時解除；先祖學識：提示只在狂暴中出現；狂怒、本能飛撲：照舊說明；頑強狂暴：A5 |

### 4.2 天生術法（`sorcerer-innate-sorcery`）

開始扣 1 次（2 次、長休）；效果：術士法術 DC +1（`spellBonus: { dc: 1, classId: sorcerer }`）；「術士法術攻擊有優勢」——網站沒有「法術攻擊」的優勢目標，只寫在卡片摘要（不新增目標）；結束：手動、短休、長休。

### 4.3 祝聖武器（`paladin-sacred-weapon`）

開始扣 1 次引導神力；效果：武器攻擊＋魅力調整值（至少 +1）——內容檔寫「手上一把近戰武器」，網站不追蹤是哪一把：用 `attackBonus: { attack: { ability: cha, minimum: 1 }, weapons: melee }`（近戰武器含徒手；徒手不算武器，見第 8 節矛盾 R2）；光耀傷害的改選只寫在摘要。結束：手動、短休、長休。

### 4.4 卓越護體（`monk-superior-defense`）

開始扣 3 點專注點（內容檔目前按鈕沒有寫 `resource`：要加 `resource: monk-focus-points` 與 `cost: 3`，`cost` 是內容檔 action 的新欄位，C8）；效果：力場以外全部傷害抗性（列出全部傷害類型 ID，力場除外）；結束：手動、失能、短休、長休。

### 4.5 龍族之翼（`sorcerer-dragon-wings`）、聖潔光輪（`paladin-holy-nimbus`）

- 龍族之翼：扣 1 次；`movement: { fly: 60 }`；結束：手動、短休、長休（1 小時）。
- 聖潔光輪：扣 1 次；「邪魔或不死生物迫使的豁免有優勢」是有條件的優勢，網站不做條件優勢，寫在卡片摘要；光耀傷害寫在摘要（`holyNimbusDamage` 已有填空）。結束：手動、短休、長休。

### 4.6 荒野形態接上殼（`druid-wild-shape`，derived）

**不改**：`combatState.druid`、`commitDruidOperation()`、`getDruidEffectiveValue()` 的算法、`tabletop-druid.js` 的總覽卡與狀態列、變形視窗、已知形態、動作 key、基準檔。

**要做的接點**
1. 狀態定義：`getStateDefinitions()` 裡登記 `{ id: "druid-wild-shape", label: "荒野形態", activeLabel: "荒野形態中", derived: true, blocksCasting: !beastSpells }`；`getActiveStateIds()` 在 `getDruidForm()` 有值時包含它。開始／結束仍走 `commitDruidOperation("shape"|"end")`；殼的 `startState("druid-wild-shape")` 不提供（畫面也不另放按鈕）。
2. `getCastingBlocker()` 用既有判斷（`isWildShapeCastingBlocked()`），reason「荒野形態中不能施法；正在維持的專注照常維持。」（沿用現有文字）。
3. 狀態給予（自創德魯伊子職用）：
   - `wildShapeAc: { base: 10～20, ability }`：變形時 AC＝野獸 AC 與「base＋屬性調整值」取高。接在 `getDruidEffectiveValue("ac-display")` 沒穿護甲那一支的 `Math.max(...)` 裡（只加一個候選，不改其他算法）。
   - `wildShapeTempHp: { multiplier: 2～5 }`：`commitDruidOperation("shape")` 的 `temporaryHp = level` 改成 `level × 最大倍數`。
   - `wildShapeCasting: true`：形態中可以施法（同 18 級獸形施法）。`isWildShapeCastingBlocked()` 的 `!rules.beastSpells` 改成「沒有獸形施法也沒有這項給予」。
   - 一般的狀態給予（抗性、優勢、攻擊加值…）在變形中照 3.5 生效；**野獸的攻擊卡不吃角色的攻擊加值**（現況），所以狂暴傷害、祝聖武器不加到野獸攻擊上，卡片寫一行說明（B8）。
4. 現有的 `getDruidEffectiveValue()` 讀效果來源 AC、速度加值的地方，改傳 `getEffectSources()`（這樣「荒野形態中 AC +1」這類給予在形態中算得到）。
5. 測試：`validate-tabletop-druid.js` 既有斷言全部不改、照樣通過；新增案例見第 7 步。

### 4.7 變形術（`spell-polymorph`，施放在自己身上）

**範圍（第一版，A3、A4）**
- 入口一：跑團施放變形術時，施法視窗多一組「目標」（照 `PERSISTENT_SPELL_EFFECTS` 的「自己／其他生物」那一組做法）；選「自己」→ 施法視窗確認後**先開野獸挑選視窗、再扣法術位與設專注**（`tabletop-spells.js` 的 `requestCastConfiguration()` 之後、`completeCast()` 之前）。挑選視窗沒選就關掉＝這次施法取消：法術位不扣、不設專注、不擲骰，焦點回到施法按鈕（文案見 6.4）。選了野獸才 `completeCast()`，成功後開始狀態；`completeCast()` 失敗（資源剛好被用掉）時不開始狀態。
- 入口二（A3）：「管理目前狀態／危害」視窗下面的「被別人的變形術變成野獸了嗎？［選擇野獸］」（6.1）——別人對你施放時用，選野獸後開始，不連到你的專注、不扣你的資源。
- 挑選：`BestiaryViewer.openPicker()` 的挑選模式，條件「類型是野獸、CR 不超過角色等級（`getCharacterTotalLevel()`）」；自訂生物（類型野獸）也可以（照荒野形態 5e 的做法）；集群見 B10。
- 開始：`activeStates` 加 `{ id: "spell-polymorph", form, by: "self"|"other" }`（`used` 用到才寫）；臨時 HP 設為野獸的 HP（`BestiaryCatalog.getTabletopView(form)` 的 HP；臨時 HP 不疊加，取大的或直接設定，B9）。
- 效果（第一版，A4 與使用者 12-02 的補充）：不能施法（`blocksCasting`）；**不換**角色的 AC、屬性、豁免、技能。總覽的變形術卡是**精簡卡**（6.1）：野獸名稱與體型／CR、臨時 HP 剩多少（變形術的 HP 就是這份臨時 HP）、AC、速度、被動察覺，以及「查看資料卡」「解除變形」兩顆按鈕；**卡上不展開完整資料卡與攻擊**。完整內容、擲骰、HP 與次數管理都在**生物視窗**（4.9）。被動察覺讀怪物資料的 `passivePerception`（`getTabletopView()` 目前沒有輸出這個欄位，要補上；只加欄位、不改其他輸出）。
- 結束：手動「解除變形」；`by: self` 時專注不再是 `polymorph`（`setConcentrationSpellId()` 換掉或清掉時）；`by: other` 時施法者停止專注也會結束（內容檔 `polymorph.yaml` 是 `concentration: true`），但網站不知道別人的專注，生物視窗最上面的提醒寫明要玩家自己按「解除變形」（6.7）；臨時 HP 變成 0（受傷流程 `applyDamageState()` 之後檢查）；失能**不**結束（法術沒寫）；長休。結束時剩下的臨時 HP 清為 0（內容檔：「法術結束時剩餘的臨時生命值消失」）。
- 和荒野形態互斥：荒野形態中不能開始變形術（自己），變形術中不能變形（擋下並說明）。
- 第二版（A4 的另一個選項，另案）：完整換數值（六屬性、AC、速度、豁免、技能用野獸的，熟練不保留），要把「變身中的數值層」從荒野形態的算法抽成共用，風險高，不在這一案。

### 4.8 自創作品

- **第 6 步：狀態給予**——自創子職能力、專長、種族特質、選項庫選項、自創魔能祈喚的編輯視窗，「給予」下面多一塊「狀態中才有的效果」（見第 6 節）。
- **第 7 步：自創狀態**——自創子職能力可以勾「這項能力是可以開關的狀態」。跑團照內建狀態出現卡片／狀態列；開始扣的資源照按鈕的 `use`（這項能力的次數、同子職另一項能力、開放的職業資源）；結束照勾的時機；`blocksCasting`、`temporaryHp` 照設定。
- 分享：作品照現有規則帶（狀態定義跟著作品走）；`activeStates` 不帶。
- 刪除作品：目前角色開著的那個狀態結束（同刪除自創野獸時解除形態）。
- 匯入整份拒絕的條件：`state.label` 長度、`endsOn` 不認得的值、`stateGrants` 超過 2 組、引用的狀態不在允許清單、給予用了 3.4.4 不允許的鍵。

### 4.9 通用生物視窗（使用者 12-02 補充）

使用者的要求（12-02）：生物的資料卡可大可小（龍有一堆能力，野獸只有幾個動作）；為了不讓版面被佔滿，跑團畫面上的「卡」只寫基本資訊（HP、速度、被動察覺…），其他功能放進視窗；視窗裡可以擲骰、管理 HP、管理資源（擲骰決定充能、勾選能力的使用次數）。

**定位**：一個通用的「生物視窗」，給「跑團中正在用的某一隻生物」用。這一案**只接變形術**；之後荒野形態、異獸夥伴、召喚物可以共用（B13 已定案：另案評估；荒野形態現有的狀態卡、攻擊卡、`beastUsed` 這一案都不改）。

**檔案與 API**（名稱可以調整，定下後寫進 AGENTS 入口表）
- 新檔 `creature-dialog.js`（`CreatureDialog`，`defer`，排在 `bestiary-viewer.js` 與 `tabletop-mode.js` 之後、`tabletop-states.js` 之前）；照 3.3 新增檔案的清單同步 `index.html`、`tools/pwa-release.js`、`tools/check-site.js`、`build-offline-nopdf.ps1`。
- `CreatureDialog.open({ creatureId, notes?, hp?, usage?, actions?, trigger })`：
  - `creatureId`：怪物資料或自訂生物的 ID（`BestiaryCatalog.getTabletopView()`、`BestiaryViewer.createCardElement()` 都認得）。
  - `hp`（選填）：HP 怎麼接。變形術傳 `{ binding: "character" }`＝角色自己的目前 HP 與臨時 HP（變形術的 HP 是臨時 HP，用完就結束，由 4.7 的結束條件處理）。不傳時不顯示 HP 區（純查看）。
  - `usage`（選填）：次數怎麼存，`{ get() → { 條目 ID: 已用次數 }, set(條目 ID, 次數) → boolean }`。變形術接 `activeStates` 那一筆的 `used`；之後荒野形態可以寫一個轉接 `beastUsed` 的 `usage`。不傳時不顯示勾選格與充能按鈕。
  - `notes`：視窗最上面的提醒（變形術的限制與結束條件，6.7）。
  - `actions`：視窗底部的按鈕（變形術「解除變形」）。
- 視窗用 `app-dialog.js`（新 variant `creature-sheet`，寫進 DESIGN「AppDialog」的 variant 清單）；背景隔離、Escape、焦點還原、內容獨立捲動照共用行為。手機是底部抽屜、桌機置中；寬度上限不超過怪物資料查詢視窗的資料卡，**內容不能把視窗撐寬**（長名稱、長骰式、長說明一律換行；`validate-layout.js` 量）。

**內容（由上到下，文案見 6.7）**
1. 標頭：生物名稱、體型類型與 CR。
2. 提醒（`notes`）。
3. HP 區（有 `hp` 時）：目前 HP、臨時 HP（變形術寫成「現在／變形時拿到的數字」，和精簡卡同一種寫法；`hp` 多傳 `temporaryMaximum`，沒傳時只寫現在的數字），一個數字輸入框＋「受傷」「治療」「設為臨時 HP」。**和總覽的 HP 操作同一條路**：把 `tabletop-mode.js` 的 `handleLifeOperation()`、`handleTemporaryHpSubmit()` 裡「驗證後改狀態」那一段抽成公開函式（例如 `TabletopMode.applyLifeOperation("damage"|"heal", amount)` 回傳 `{ ok, message }`、`TabletopMode.setTemporaryHp(amount)`），總覽的表單與生物視窗都呼叫它；**抽出（原樣搬移）與生物視窗使用分開提交**。總覽的行為、訊息、「復原上一筆」、專注豁免提醒、降到 0 的處理全部不變；錯誤訊息在視窗裡顯示在輸入框下面（同總覽的寫法）。
4. 能力區：照資料卡的分段（特性、動作、附贈動作、反應、傳奇動作），每個條目一塊：
   - 名稱一行，後面小字寫次數（「每天 2 次」「充能 5–6」「長休後恢復」，照 `bestiary.js` 現有的 `usesPart()` 用詞）。
   - 攻擊條目：「命中 +5」按了擲 `1d20+5`；傷害「1d8+4 穿刺」按了擲骰（同荒野形態攻擊卡，經 `DiceRoller`）；句子裡的骰子照 `textParts` 可按。擲骰功能關掉時骰式照寫、按鈕停用（同現有規則）。
   - 有次數的條目（有 `usage` 時）：每天 N 次＝N 個「已用」勾選格；充能＝1 個「已用」勾選格＋「擲骰充能」按鈕（「已用」勾著時才能按：擲 1d6，達到門檻時**網站自動取消「已用」的勾**、存檔，提示可以再用；沒達到時「已用」照勾著，也提示。擲骰功能關掉時按鈕改成「標記為已充能」，按了一樣自動取消「已用」的勾）；長休恢復＝1 個「已用」勾選格。勾選立刻存（`usage.set()`）。長休時變形術已經結束，`used` 跟著那一筆消失，不另外做休息恢復。
   - 傳奇動作：只顯示文字，不追蹤回合與次數。
   - 能力的說明文字。
5. 完整資料卡：`BestiaryViewer.createCardElement()` 整張放在最後，用原生 `<details>` 收合：短資料卡預設展開，長資料卡預設收合（「長」＝能力條目超過 8 個，數字寫成程式常數）。資料卡是唯讀原文，不動它；能力區已經列出的內容在資料卡裡照樣出現。
6. 底部：`actions`（「解除變形」）＋「關閉」。

**和荒野形態的畫法共用**：攻擊條目、句子裡的骰子、充能勾選，`tabletop-druid.js` 已經有（`createBeastAttackCard()`、`appendTextParts()`、`createRecoveryControls()`）。要共用時，**先把這幾支原樣搬到 `creature-dialog.js`、`tabletop-druid.js` 改呼叫它們（DOM、class、行為完全不變，`validate-tabletop-druid.js` 全過），單獨提交**；再另一個提交加上生物視窗要的參數（例如次數改成讀傳入的 `usage`、每天 N 次）。荒野形態的 `beastUsed` 格式不變。

**分享頁**：可以開視窗、擲骰、改 HP、勾次數，都只在頁面記憶體（同其他跑團操作）。

**不做**：生物自己的另一份 HP（召喚物、夥伴，之後用 `hp: { binding: "own" }` 另案）、傳奇動作與巢穴動作的回合追蹤、生物的施法（資料卡照文字顯示）。

---

## 5. 存檔、相容與版本

### 5.1 角色資料

| 欄位 | autosave | JSON | 分享 | 匯入預檢 | 存檔版本 |
| --- | --- | --- | --- | --- | --- |
| `activeStates`（新，空的不寫） | 帶 | 帶 | **不帶**（`SHARE_TABLETOP_STATE_KEYS`） | `isValidActiveStates()`，不合格整份拒絕 | **不加**（新增欄位） |
| `druid`（不變） | 帶 | 帶 | 只帶 `knownForms` | 不變 | — |

- 舊頁面讀新資料：`activeStates` 被丟掉（狀態都沒了，數值本來就沒被狀態改到角色卡上），安全。
- 新頁面讀舊資料：沒有 `activeStates` ＝沒有狀態。
- 多分頁：`activeStates` 在角色資料那一格裡，已在 `AUTOSAVE_LOCK_KEYS` 保護範圍，不用加新格。

### 5.2 內容檔

- 能力新欄位 `state`、`stateGrants`、`hint.while`、`action.state`、`action.cost`；schema 與建置檢查一起改。
- 不新增持久化 ID（狀態 ID 就是能力 ID），基準檔不用 `--update-id-baseline`；如果建置把 `state` 的 ID 另外列進基準檔，要先問（不要擅自更新基準檔）。

### 5.3 自創內容庫

- 作品新欄位 `stateGrants`、`state`（自創子職能力）、`actions[].while`、`hint.while`：舊頁面原樣保存、不套用（3.4.3）。
- **不加內容庫 `version`**。
- 字數：`state.label` ≤6；不另外計入 4000 字。

### 5.4 為什麼兩個版本號都不用加

AGENTS：「只有舊資料要轉換才讀得對的改動才加號碼」。這一案沒有舊資料要轉換；舊頁面讀新資料的後果都是「少了狀態功能」而不是「算錯或覆寫」。唯一例外是 3.4.3 談的「條件寫在 `grants` 裡」，已經用獨立欄位避開。

---

## 6. 畫面文案與排版（文字版）

原則照 DESIGN.md「跑團的暫時狀態（荒野形態）」：一件事一個名字、一種樣子；總覽一張狀態卡、其他頁一條狀態列；次數「剩 2／3」＋小方框（打勾＝用掉）；按鈕字和總覽卡相同。文案寫完整、自然的句子（不寫電報體）。新狀態**不加 emoji**（B1；荒野形態的 🐾 照舊）。

### 6.1 總覽

位置：`#tabletop-druid-overview` 之後、屬性列之前，新增 `#tabletop-state-overview`（`<section aria-label="開關狀態">`），每個狀態一張。順序：荒野形態（既有卡）→ 職業狀態（照職業順序、能力等級）→ 自創狀態 → 法術狀態（變形術）。

**沒開的狀態：一行精簡列**（A2 建議）

```
┌─────────────────────────────────────────────┐
│ 狂暴                         剩 3／3 ☐☐☐       │
│ 沒穿重甲時，可以用附贈動作進入狂暴。      [進入狂暴] │
└─────────────────────────────────────────────┘
```
- 停用時（按鈕停用、說明換成原因，`--warning` 字）：
  - 「穿著重甲時不能進入狂暴，脫下重甲後就可以使用。」
  - 「狂暴次數用完了。短休可以恢復 1 次，長休全部恢復。」（後一句照內容檔的資源恢復方式產生：「短休可以恢復 N 次」「短休全部恢復」「長休全部恢復」，只有長休時只寫「長休後全部恢復。」）
  - 「失能時不能進入狂暴。」

**開著的狀態：完整卡**

```
┌─────────────────────────────────────────────┐
│ 狂暴（小標）                   剩 2／3 ☑☐☐       │
│ 狂暴中（標題）                                   │
│ ・鈍擊、穿刺、揮砍傷害有抗性。                      │
│ ・力量檢定與力量豁免有優勢。                       │
│ ・用力量攻擊時，傷害 +2（已算進武器傷害）。           │
│ ・不能施法，也不能維持專注。                       │
│ 網站不會幫你計時。狂暴最長持續 10 分鐘，每回合要攻擊、   │
│ 迫使敵人豁免，或用附贈動作延長。陷入失能或穿上重甲時，   │
│ 狂暴也會結束。（灰字小字）                         │
│ [結束狂暴]（主按鈕）                              │
└─────────────────────────────────────────────┘
```
- 摘要條列來自內容檔 `state.summary`（填好數字）。
- 最後一行灰字是**固定範本**，每個狀態（內建、自創）都照它產生，不在內容檔另寫：
  `網站不會幫你計時。{duration}。{endsOn 用「或」接}時，{狀態名稱}也會結束。`
  - `{duration}` 是內容檔 `state.duration`（或 `durationByLevel` 那一級的值）：一個含狀態名稱的完整句子、不含句號。沒寫 `duration` 時（自創狀態）省略這一句。
  - `{endsOn}`：`incapacitated`「陷入失能」、`unconscious`「陷入昏迷」、`heavyArmor`「穿上重甲」、`armor`「穿上護甲」，兩個用「或」接，三個以上「A、B或C」；短休、長休不寫（休息視窗會寫）。沒有這幾種時省略最後一句。
  - 1～14 級：「網站不會幫你計時。狂暴最長持續 10 分鐘，每回合要攻擊、迫使敵人豁免，或用附贈動作延長。陷入失能或穿上重甲時，狂暴也會結束。」
  - 15 級起：「網站不會幫你計時。狂暴最長持續 10 分鐘，不需要延長。陷入昏迷或穿上重甲時，狂暴也會結束。」

其他內建狀態的標題與摘要（內容檔 `state.summary` 的建議文字，實作時放進 YAML）：

| 狀態 | 小標／標題 | 摘要 | 灰字（照範本產生；`duration` 寫括號外那一句） | 按鈕 |
| --- | --- | --- | --- | --- |
| 天生術法 | 天生術法／天生術法中 | 「術士法術的豁免 DC +1（已算進法術頁）。」「術士法術的攻擊檢定有優勢（請自己擲兩次）。」 | 「網站不會幫你計時。天生術法持續 1 分鐘。」 | 啟動天生術法／結束天生術法 |
| 祝聖武器 | 祝聖武器／祝聖武器生效中 | 「近戰武器攻擊 +N（魅力調整值，至少 +1；已算進武器命中）。」「命中時可以改成光耀傷害。」「武器發出 20 呎明亮光照。」 | 「網站不會幫你計時。祝聖武器持續 10 分鐘，你也可以隨時結束；不再攜帶那把武器時，效果也會結束。」（「不再攜帶」網站不追蹤，寫在 `duration` 裡） | 啟動祝聖武器／結束祝聖武器 |
| 卓越護體 | 卓越護體／卓越護體中 | 「力場以外的所有傷害都有抗性。」 | 「網站不會幫你計時。卓越護體持續 1 分鐘。陷入失能時，卓越護體也會結束。」 | 啟動卓越護體／結束卓越護體 |
| 龍族之翼 | 龍族之翼／龍翼展開中 | 「飛行速度 60 呎。」 | 「網站不會幫你計時。龍翼最多展開 1 小時，你可以隨時收起。」 | 展開龍翼／收起龍翼 |
| 聖潔光輪 | 聖潔光輪／聖潔光輪中 | 「邪魔或不死生物迫使你進行的豁免有優勢（請自己擲兩次）。」「敵人在靈氣內開始回合時受到 N 點光耀傷害。」 | 「網站不會幫你計時。聖潔光輪持續 10 分鐘，你可以隨時結束。」 | 啟動聖潔光輪／結束聖潔光輪 |

自創狀態沒有 `duration`（持續多久寫在能力說明裡），灰字只有「網站不會幫你計時。」加上勾的自動結束時機，例如「網站不會幫你計時。陷入失能時，化身也會結束。」

**變形術卡（精簡卡，使用者 12-02 補充）**

```
┌─────────────────────────────────────────────┐
│ 變形術（小標）                                   │
│ 棕熊　大型野獸・CR 1（標題）                       │
│ 臨時 HP 34／34　AC 11　速度 40 呎、攀爬 30 呎        │
│ 被動察覺 13                                      │
│ [查看資料卡]　[解除變形]（主按鈕）                    │
└─────────────────────────────────────────────┘
```
- 數字那兩行是一個 `<dl>`（`dt` 小字灰色、`dd` 數字），放不下時換行，不縮字。速度照怪物資料的寫法（`speed`），兩種以上用「、」接。
- 「臨時 HP 34／34」：前面是現在的臨時 HP，後面是變形時拿到的數字（野獸的 HP）；臨時 HP 被別的來源換掉時照實際的數字寫。
- 「查看資料卡」開生物視窗（4.9、6.7）。限制與結束條件不寫在卡上，寫在視窗最上面（6.7）。
- 讀屏：卡片 `<section aria-label="變形術：棕熊">`；「查看資料卡」`aria-label="查看棕熊的資料卡"`；「解除變形」`aria-label="解除變形術"`。

- 變形術卡只在變形中出現（沒有精簡列）。別人施放的入口在「管理目前狀態／危害」視窗（`#tabletop-condition-modal`）勾選清單下面另一塊，不是勾選項目（那個視窗寫明「不會自動修改角色數值」，變形術會改 HP）：

```
被別人的變形術變成野獸了嗎？        [選擇野獸]
```
  按下關掉狀態視窗、開野獸挑選視窗；荒野形態中或已經在變形術中時按鈕停用，下面一行「荒野形態中不能再套用變形術。要套用的話，請先解除荒野形態。」「你已經在變形術中。要換一隻野獸，請先解除變形。」

### 6.2 技能、行動、法術頁的狀態列

```
狂暴中                      剩 2／3 ☑☐☐   [結束狂暴]
龍族之翼・龍翼展開中          剩 0／1 ☑     [收起龍翼]
```
- 名稱：標題剛好是「{小標}中」時只寫標題（「狂暴中」「天生術法中」）；標題不一樣時寫「小標・標題」（「變形術・棕熊」「龍族之翼・龍翼展開中」「祝聖武器・祝聖武器生效中」）。荒野形態的狀態列照舊（「荒野形態・巨海馬」），DESIGN.md「跑團的暫時狀態」要補上這條規則。
- 法術頁下面多一行（`blocksCasting`）：「狂暴中不能施法，也不能維持專注。」（天生術法這類不擋施法的不寫）
- 變形術：「變形術・棕熊　［解除變形］」；法術頁「變形術中不能施法。」
- 只列開著的狀態；荒野形態的狀態列照舊（兩種都開時各一條，荒野形態在上）。
- 結束按鈕 `aria-label`：「結束狂暴」「解除變形術」。

### 6.3 行動頁

- 狂暴說明下方（原本的「使用能力」位置）：沒開時「進入狂暴」＋「剩 3／3」；開著時「狂暴中・［結束狂暴］」。
- 武器卡的傷害多了狂暴傷害時，計算來源列「狂暴（職業・狂暴中）+2」（`formatEffectBonusLabel()`，B3）。
- 變形中（荒野形態）＋狂暴：野獸攻擊卡下面一行灰字「狂暴傷害不會自動加到野獸的攻擊，請自己加上。」（B8）

### 6.4 確認視窗與 toast

- 開始（`AppDialog.requestDecision`）：標題用問句「進入狂暴？」（其他狀態同句型：「啟動天生術法？」「啟動祝聖武器？」「啟動卓越護體？」「展開龍翼？」「啟動聖潔光輪？」；自創狀態「啟動化身？」），確認按鈕是按鈕字本身（「進入狂暴」「展開龍翼」）。內文：
  - 「消耗 1 次狂暴（3 → 2）。」
  - 有專注時多一段：「你正在專注於「祝福術」。進入狂暴會結束專注。」
  - 有魅惑或恐慌、而且會免疫時：「無我狂暴：你身上的恐慌會解除。」
  - 按鈕：「取消」「進入狂暴」
- 成功 toast：「已進入狂暴；狂暴剩餘 2/3。」（照現有「已使用X；Y剩餘 a/b。」）；有結束專注時接「祝福術的專注結束。」
- 手動結束 toast：「狂暴結束。」
- 自動結束 toast（`tone: "warning"`）：「你陷入失能，狂暴結束。」「你陷入昏迷，狂暴結束。」「你穿上了重甲，狂暴結束。」「角色沒有狂暴這項能力了，狂暴結束。」「變形術的臨時 HP 用完了，變形術結束。」「專注結束，變形術也結束。」
- 休息視窗摘要：短休「狂暴結束。」長休「狂暴結束。」（多個時「狂暴、天生術法結束。」）
- 施法被擋：toast「狂暴中不能施法。」；法術詳情不顯示「施法」按鈕，原位置一行「狂暴中不能施法。」（照荒野形態現在的寫法）。
- 變形術施法視窗的目標：「變形對象」fieldset，選項「自己（在跑團模式顯示變形卡）」「其他生物」；選「自己」時挑選視窗標題「選擇變形的野獸」，第一行「只能選挑戰等級不超過你等級（7）的野獸。」（別人施放的入口同一句）。
- 選「自己」卻沒選野獸就關掉挑選視窗：這次施法整個取消（挑選在扣法術位、設專注**之前**，見 4.7），toast「你沒有選野獸，所以這次施法已經取消，法術位沒有用掉，也沒有開始專注。」；別人施放的入口沒選就關掉時不提示（什麼都沒改）。

### 6.5 讀屏文字

- 每張卡 `<section aria-label="狂暴：狂暴中">`／`aria-label="狂暴：沒有狂暴"`。
- 次數：沿用 `.druid-uses` 的讀屏（「狂暴剩 2 次，共 3 次」——照現有 `usagePips()` 的寫法）。
- 綠字（差值法改到的數字）：那一格 `aria-describedby="tabletop-stat-effect-note"`。狀態的說明在 `#tabletop-stat-effect-note` 裡**另起一行**（`<span>` 一行一句），不接進荒野形態與法術持續效果那一行的「綠字＝…；…」：「綠色的數字已經算進「化身中」的效果（AC +2）。」兩個狀態都改數字時一個狀態一句。荒野形態、樹膚術那一行的寫法這一案不動（DESIGN 的既有句型，另案再統一）。
- 狀態列的按鈕都有完整 `aria-label`（「結束狂暴」）。

### 6.6 自創作品的編輯視窗（第 6、7 步）

「給予」區塊下面：

```
狀態中才有的效果（選填）
這些效果只在跑團模式、而且狀態開著時才算；角色卡和 PDF 不會算進去。
[＋ 加上狀態中才有的效果]
  ┌ 狀態：[狂暴中 ▾]　　　　　　　　　　　　　[刪除] ┐
  │（共用給予編輯器，只列可以用的項目）              │
  └──────────────────────────────────────┘
```
- 狀態下拉：「這個作品的狀態」一組（自創子職）、「內建狀態」一組（狂暴中、荒野形態中、天生術法中、祝聖武器生效中、卓越護體中、龍翼展開中、聖潔光輪中；子職只列所屬職業的，專長、種族列全部）。
- 錯誤：「請選擇狀態。」「這一項不能放在狀態中才有的效果裡，請刪掉這一行。」「狀態中才有的效果最多 2 組，請刪掉多的那一組。」

自創子職能力（第 7 步）：

```
☐ 這項能力是可以開關的狀態
  狀態名稱 [化身　]（最多 6 字）　→ 跑團顯示「化身中」
  開始時扣：[不扣／這項能力的次數／…]（同跑團按鈕的「使用時扣」）
  遇到這些情況時自動結束：☐ 陷入失能　☐ 陷入昏迷　☐ 短休後
  長休後一定會結束。網站不會幫你計時，持續多久請寫在能力說明裡。
  ☐ 狀態中不能施法（進入時也會結束專注）
  開始時獲得臨時 HP：[不獲得／等於職業等級／職業等級 × N／固定 N]
```
- 跑團按鈕的列多一個「只在狀態中出現：[不限 ▾]」。

### 6.7 生物視窗（使用者 12-02 補充；4.9）

標題是生物名稱，標題下一行體型類型與 CR（同資料卡標題）。手機 375 寬是底部抽屜，以下用文字畫。

**短資料卡（變形術的棕熊）**

```
┌───────────────────────────────────┐
│ 棕熊                            ×  │
│ 大型野獸・CR 1                       │
├───────────────────────────────────┤
│ 你暫時變成棕熊，不能說話，也不能施法。      │
│ 身上的裝備融入新形態，不會發揮效果。        │
│ 臨時 HP 用完，或你停止專注時，變形術就會結束。│
│                                     │
│ HP                                  │
│ 目前 HP 41／52　臨時 HP 34／34          │
│ [  數字  ] [受傷] [治療] [設為臨時 HP]    │
│                                     │
│ 動作                                 │
│ ┌ 多重攻擊 ─────────────────────┐    │
│ │ 棕熊進行兩次攻擊：一次啃咬、一次爪擊。 │    │
│ └─────────────────────────────┘    │
│ ┌ 啃咬 ───────────────────────┐    │
│ │ [命中 +5]  [1d8+4 穿刺]          │    │
│ │ 近戰 5 呎                        │    │
│ └─────────────────────────────┘    │
│ ┌ 爪擊 ───────────────────────┐    │
│ │ [命中 +5]  [2d4+4 揮砍]          │    │
│ │ 命中時目標若是大型以下，陷入倒地。    │    │
│ └─────────────────────────────┘    │
│                                     │
│ ▾ 完整資料卡（短資料卡預設展開）          │
│   （BestiaryViewer 的資料卡原文）        │
├───────────────────────────────────┤
│ [解除變形]                 [關閉]       │
└───────────────────────────────────┘
```
（棕熊的條目與數字只是示意，實際照怪物資料。）

**長資料卡（之後的召喚物等；以成年紅龍為例，這一案不會開到龍，只用來定版面）**

```
┌───────────────────────────────────┐
│ 成年紅龍                         ×  │
│ 巨型龍類・CR 17                      │
├───────────────────────────────────┤
│ （沒有 HP 區：純查看時不傳 hp）           │
│                                     │
│ 動作                                 │
│ ┌ 多重攻擊 ─────────────────────┐    │
│ │ …（說明文字，換行）                  │    │
│ └─────────────────────────────┘    │
│ ┌ 撕咬 ───────────────────────┐    │
│ │ [命中 +14] [2d10+8 穿刺]         │    │
│ │ [2d8 火焰]                       │    │
│ └─────────────────────────────┘    │
│ ┌ 火焰吐息　充能 5–6 ────────────┐    │
│ │ ☐ 已用　[擲骰充能]               │    │
│ │ 敏捷豁免 DC 21… [17d6 火焰]       │    │
│ └─────────────────────────────┘    │
│ ┌ 恐怖光環　每天 3 次 ────────────┐    │
│ │ ☑ ☐ ☐ 已用                       │    │
│ └─────────────────────────────┘    │
│ 傳奇動作                              │
│ 每輪可以用 3 次。網站不會幫你記次數，      │
│ 請自己記。                             │
│ ┌ 尾擊 ───────────────────────┐    │
│ │ …                                │    │
│ └─────────────────────────────┘    │
│                                     │
│ ▸ 完整資料卡（長資料卡預設收合）          │
├───────────────────────────────────┤
│                           [關閉]       │
└───────────────────────────────────┘
```
（紅龍的條目、次數與數字只是示意，實際照怪物資料。）

- 兩顆以上的傷害按鈕放不下時換行，按鈕不縮字；骰式按鈕的文字不斷開（`white-space: nowrap`），整個按鈕換到下一行。
- 1280 寬：置中，寬度同怪物資料查詢視窗的資料卡；版面同上，HP 區的輸入框與三顆按鈕排一行。

**畫面文字**
- 提醒（`notes`，變形術）：「你暫時變成{生物名稱}，不能說話，也不能施法。身上的裝備融入新形態，不會發揮效果。」＋結束條件（自己施放：「臨時 HP 用完，或你停止專注時，變形術就會結束。」別人施放：「臨時 HP 用完，或施法者停止專注時，變形術就會結束。施法者停止專注時，網站不會知道，請自己按「解除變形」。」）。
- 區塊標題：「HP」「特性」「動作」「附贈動作」「反應」「傳奇動作」「完整資料卡」。
- HP 區：「目前 HP {n}／{max}」「臨時 HP {n}／{變形時拿到的數字}」（和精簡卡一樣）；輸入框標籤（讀屏）「HP 數字」；按鈕「受傷」「治療」「設為臨時 HP」；錯誤照總覽（「請輸入大於 0 的整數。」等）；成功的提示照總覽的訊息。
- 攻擊：按鈕「命中 +5」（讀屏「擲啃咬的命中，+5」）、傷害按鈕寫骰式與類型「1d8+4 穿刺」（讀屏「擲啃咬的傷害，1d8+4 穿刺」）；距離一行「近戰 5 呎」「遠程 80／320 呎」。
- 次數小字：「每天 3 次」「充能 5–6」「充能 6」「長休後恢復」。
- 勾選格：可見文字「已用」，讀屏「恐怖光環第 1 次已用」「火焰吐息已用」（勾選框本身會念「已勾選／未勾選」，不另外寫）。
- 擲骰充能：按鈕「擲骰充能」（讀屏「擲骰決定火焰吐息是否充能，擲出 5 或 6 就充能」；只有 6 時「…，擲出 6 就充能」；畫面上的小字照舊「充能 5–6」）；結果提示「擲出 5，火焰吐息充能了，可以再用。」（「已用」的勾同時自動取消）「擲出 3，火焰吐息還沒充能。」；擲骰功能關掉時按鈕改成「標記為已充能」（讀屏同字），按了提示「火焰吐息已經可以再用。」
- 傳奇動作說明：「每輪可以用 {N} 次。網站不會幫你記次數，請自己記。」
- 收合：「完整資料卡」（`<summary>`）。
- 底部按鈕：「解除變形」（`aria-label="解除變形術"`）、「關閉」。
- 資料找不到（作品被刪等）：視窗內一句「找不到這隻生物的資料，可能已經從自創房規資料庫刪除。你還是可以按「解除變形」結束變形術。」，底部只有「解除變形」與「關閉」。

---

## 7. 分步驟實作計畫

每一步可以單獨合併；每步最後跑一次該步的完整驗證（AGENTS「驗證」：開始前一句話說明要跑什麼；中途只 `node --check`＋`npm run build`）。新回歸案例放進表中最接近的既有腳本；版面有變的步驟加跑 `validate-layout.js`（375／1280）。改了正式部署載入的 JS／CSS 要更新該資源在 `index.html` 的 `?v=`。

### 第 1 步：殼＋狂暴開關（不含效果自動化）

- `tabletop-mode.js`：`activeStates`（預設、`normalizeCombatState()`、`collectState()` 空的不寫、`applyState()`、`createLifeSnapshot()`／復原）；狀態定義（先只有內容檔 `state`，荒野形態在第 3 步）；`startState()`／`endState()`／`getActiveStateIds()`／`isStateActive()`／`getCastingBlocker()`；`synchronizeCharacterState()` 的自動結束；`commitRest()` 的短休／長休結束與摘要。
- `index.html`：`isValidActiveStates()` 進 `validateCharacterState()`；`SHARE_TABLETOP_STATE_KEYS` 加 `activeStates`。
- 內容檔：`feature.schema.json` 加 `state`、`action.state`；建置檢查；`barbarian.yaml` 的狂暴寫 `state`（`blocksCasting`、`endsConcentration`、`endsOn`、`endsOnByLevel`、`summary`）。
- 施法入口改看 `getCastingBlocker()`（狂暴中擋施法；荒野形態行為不變）。
- `tabletop-states.js`：總覽卡／精簡列、狀態列、行動頁的狀態控制、確認視窗；CSS 照 `.druid-card`／`.druid-strip` 的樣子（優先共用既有 class，必要時加通用名稱，寫進 DESIGN.md「跑團的暫時狀態」）。
- 文件：BEHAVIOR.md「跑團模式」加「開關狀態」一條；AGENTS.md「資料相容」的戰鬥狀態列表與入口表加 `activeStates`、`tabletop-states.js`。
- 驗證：`validate-action-metadata.js`（新段落「Toggle states: rage start/end, heavy armor, incapacitation, persistent rage, concentration, casting block, rest, undo, JSON/share/autosave」）；`validate-tabletop-rest.js`（休息結束狀態與摘要）；`validate-ui.js --data-only`（`isValidActiveStates` 拒絕不合格、分享不帶）；`validate-ui.js --share-only`（分享頁可以開關、不寫本機）；`validate-tabletop-druid.js`（施法擋改寫後荒野形態照舊）；`validate-layout.js`。
- 風險與回退：施法入口多、漏一個就能在狂暴中施法——用 `rg "isWildShapeCastingBlocked"` 找齊並在測試逐一點名；回退＝整步還原，舊存檔不受影響（`activeStates` 是新欄位）。

### 第 2 步：條件詞（內容檔）＋狂暴效果

- `character-rules.js`：`getActiveEffectSources({ states })` 過濾；`getActiveClassStateEffectSources()`；`resolveEffectBonusValue()` 的 `{ progression }`；`attackBonus.ability`；`spellBonus.classId`（給第 4 步用，可以一起做）。
- `index.html`：`getTabletopRollModes()`、`calculateHandAttacks()`／`calculateUnarmedAttack()`／`getEffectAttackBonuses()` 收 `sources` 與 `ability`。
- `tabletop-mode.js`、`tabletop-actions.js`：3.5 表格的優勢、抗性、狀態免疫、攻擊、提示 `while`。
- 內容檔：schema 加 `stateGrants`、`hint.while`；狂暴、無我狂暴、先祖學識。開始時解除免疫的狀態。
- 驗證：`validate-action-metadata.js`（狂暴中：抗性一行、力量技能與豁免的優勢標籤、巨斧傷害 +2／9 級 +3、敏捷靈巧武器不加、徒手加、角色卡攻擊列不變、PDF 不變；無我狂暴解除恐慌；兼職野蠻人 3／法師 5：狂暴傷害 +2、法術頁不能施法）；`Fixed bonuses 7b` 段既有斷言不變；`validate-tabletop-druid.js`（變形中狂暴：抗性有、野獸攻擊不加）。
- 風險：`getActiveEffectSources()` 是熱路徑、被很多地方呼叫——預設路徑（不傳 `states`）不能變慢或變結果；用既有的 `Fixed bonuses` 段與 `npm test` 全跑確認。

### 第 3 步：荒野形態接上殼

- 4.6 的 1、2、4 項（登記、施法擋、`getDruidEffectiveValue()` 讀 `getEffectSources()`）；`wildShapeAc`、`wildShapeTempHp`、`wildShapeCasting` 三個給予（內容檔與 `normalizeGrants()` 都認得，編輯視窗在第 6 步才開放）。
- 驗證：`validate-tabletop-druid.js` 既有全部通過＋新增「狀態給予：形態中 AC 下限、臨時 HP 倍數、形態中施法、荒野形態中才有的抗性」。

### 第 4 步：其他 SRD 開關能力

- 內容檔：天生術法、祝聖武器、卓越護體（加 `resource`、`cost`）、龍族之翼、聖潔光輪的 `state`、`stateGrants`、`action.state`；`action.cost` 的 schema 與 `action-panel.js` 讀取。
- `getMovementSources()` 用 `getEffectSources()`（龍翼飛行）。
- 驗證：`validate-action-metadata.js`（每個狀態：開始扣資源、效果、結束；兼職術士／法師的 DC 只加在術士法術）；`validate-tabletop-spellcasting.js`（DC 數字）；`validate-tabletop-rest.js`。
- 頑強狂暴（A5 定案後）也放這一步。

### 第 5 步：跑團數字的狀態差值

- `tabletop-mode.js`：AC、豁免、技能、先攻、速度加值用差值法（3.5）；綠字與說明行（`renderEffectStat()`、`renderStatEffectNote()` 加狀態的部分）。和荒野形態同時時：形態中的數字仍由 `getDruidEffectiveValue()` 算（它已經讀 `getEffectSources()`），差值只加在原形時。
- 驗證：`validate-action-metadata.js`（用測試注入的內容檔或自創作品給「狀態中 AC +2、速度 +10、豁免 +1」；自動計算開／關各一次）；`validate-tabletop-druid.js`（形態中不重複加）；`validate-layout.js`。

### 第 6 步：自創作品的狀態給予

- `user-content.js`：五種作品的 `stateGrants` 格式、檢查（3.4.4）、效果來源帶 `state`；編輯視窗（6.6）；分享照帶；跑團按鈕與提示的 `while`。
- 驗證：`validate-ui.js`（編輯視窗：新增、刪除、錯誤、儲存後重開；JSON 匯入整份拒絕的案例；舊版作品沒有欄位時不變）；`validate-action-metadata.js`（「狂暴中」給予在跑團生效、角色卡不變）；`validate-layout.js`（編輯視窗窄螢幕）。

### 第 7 步：自創狀態

- `user-content.js`：自創子職能力的 `state`；狀態定義提供給殼；刪除作品時結束狀態。
- 驗證：同第 6 步＋`validate-tabletop-rest.js`（短休結束）＋`validate-ui.js --share-only`（分享頁有作品時可以開關）。

### 第 8 步：變形術（自己）

- 4.7 的第一版＋4.9 的生物視窗（使用者 12-02 補充）。工作量比原本大，建議拆成幾個提交、可以分兩次合併：
  1. 原樣搬移：`tabletop-druid.js` 的攻擊卡、句子骰子、充能勾選搬到 `creature-dialog.js`（`validate-tabletop-druid.js` 全過、畫面不變）。
  2. 原樣搬移：`handleLifeOperation()`／`handleTemporaryHpSubmit()` 的核心抽成 `TabletopMode` 的公開函式（總覽 HP 的既有測試全過）。
  3. 生物視窗（`CreatureDialog`）：HP 區、能力區（擲骰、每天 N 次、擲骰充能）、完整資料卡；`getTabletopView()` 補 `passivePerception`。
  4. 變形術：施法視窗目標、挑選視窗（先選野獸再扣法術位）、精簡卡、別人施放的入口、專注連動、臨時 HP 連動、和荒野形態互斥、`used` 的存放與預檢。
- 驗證：`validate-action-metadata.js`（或 `validate-tabletop-druid.js` 的野獸段落旁邊，看共用程式放在哪）：施放→選野獸→臨時 HP；沒選野獸就關掉時施法取消、法術位與專注都沒動；換專注結束；臨時 HP 歸 0 結束；被變形（別人施放）不連專注；JSON／autosave 還原；分享不帶；`validate-tabletop-spellcasting.js`；`validate-layout.js`。
- 生物視窗另外驗證：視窗裡受傷、治療、設臨時 HP 和總覽的結果一樣（同一個 `combatState`，「復原上一筆」照樣能用）；臨時 HP 在視窗裡被打到 0 時變形術結束、視窗跟著關；每天 N 次的勾選與擲骰充能存進 `used`，JSON／autosave 還原、分享不帶；`isValidActiveStates()` 拒絕 `used` 的鍵或次數不合格的資料（`validate-ui.js --data-only`）；擲骰充能成功時「已用」自動取消、失敗時照勾；擲骰功能關掉時骰子按鈕停用、「標記為已充能」可用；分享頁可以操作、不寫本機（`--share-only`）。
- `validate-layout.js`：375 與 1280 各開一次「短資料卡（棕熊）」與「長資料卡（測試用的長生物，例如成年紅龍，用測試掛鉤直接 `CreatureDialog.open()`，不需要真的能變成龍）」，量視窗不撐寬、沒有橫向捲動、按鈕文字不截斷；精簡卡在 375 不超出框。

**每一步收尾**：`git status` 與 diff 檢查、刪臨時檔、更新 BEHAVIOR.md／DESIGN.md／AGENTS.md 對應段落（寫現行規則，不寫經過）。合併由主管決定。

---

## 8. 規則來源的對照（內容檔之間）

讀過的內容檔之間沒有會改變計算結果的直接矛盾，下面是實作時要注意的兩處：

- **R1 狂暴結束條件**：`barbarian-rage` 網站版「穿上重甲、陷入失能，或狂暴超過 10 分鐘」；持久狂暴（15 級）「陷入昏迷或穿上重甲時會提前結束，單獨的失能不會結束狂暴」；SRD 版兩段一致。→ 用 `endsOnByLevel` 照等級切換，沒有矛盾。
- **R2 祝聖武器的範圍**：網站版「手上一把近戰武器」、SRD 版同意思；網站的攻擊加值只能寫「近戰武器（含徒手）」，徒手打擊不是武器——會多加在徒手上。要嗎：(1) `attackBonus.weapons` 新增 `meleeWeapon`（近戰武器、不含徒手）（建議，C9）；(2) 接受徒手也加、卡片寫明。
- 荒野形態長休結束、短休不結束是網站既有決定（內容檔寫「最多德魯伊等級一半的小時數」），這一案沿用。

---

## 9. 待決定清單

每題第一個選項是建議。

> **已定案（2026-12-02）**：A1～A8 由使用者決定，**全部採第一個選項（建議）**；B1～B13、C1～C10 由主管決定，**全部採第一個選項**（B13 是 12-02 使用者補充 A4 後新增的題目）。實作時照第一個選項做，不需要再問。第 6 節的畫面文字另經 UI 文案顧問審閱，修改會直接改進第 6 節（以第 6 節現行文字為準）。

### A 組：玩家行為（必要，請使用者決定）

- **A1 狀態的效果算在哪裡**
  1. **只在跑團**：角色卡、PDF、分享內容的數字不變（建議：和荒野形態、樹膚術、法師護甲一致；PDF 是永久紀錄，不該印出狂暴中的數字）。
  2. 角色卡也算（跑團開了狂暴，回到角色卡也看到抗性、傷害 +2）。
- **A2 總覽怎麼顯示「沒開」的狀態**
  1. **一行精簡列**（名稱、剩幾次、按鈕；開了才展開成完整卡）（建議：術士 14 級有天生術法、龍翼兩個狀態，全部完整卡太長）。
  2. 沒開的不顯示，只能從行動頁的按鈕開。
  3. 和荒野形態一樣，一律完整卡。
- **A3 變形術：誰變的都可以開，還是只做自己施放**
  1. **兩種都做**：自己施放（連專注）＋「被變形」入口（別人施放、不連專注）（建議：被隊友變成熊是常見情況）。
  2. 只做自己施放。
- **A4 變形術第一版做到多深**
  1. **狀態卡＋資料卡＋野獸攻擊＋臨時 HP＋不能施法**，總覽的 AC、屬性、技能不換（建議：不動荒野形態的數值層，風險小；玩家看資料卡）。
     **使用者 12-02 補充（定案的一部分）**：總覽的卡只放基本資訊（HP、AC、速度、被動察覺），完整資料卡、擲骰、HP 管理、次數管理（擲骰充能、勾選使用次數）放進一個通用的生物視窗，之後荒野形態、夥伴、召喚物可以共用。規格見 4.7、4.9，文案見 6.1、6.7。
  2. 完整換數值（AC、六屬性、豁免、技能都換成野獸的）——要把荒野形態的數值層抽成共用，工作量與風險大很多。
- **A5 頑強狂暴（11 級）**：狂暴中受傷降到 0 HP
  1. **跳一個視窗**「頑強狂暴：進行 DC 10 體質豁免。」按鈕「成功（HP 改為 N）」「失敗」（可擲骰；N 與 DC 都照內容檔 `barbarian-relentless-rage` 的寫法由野蠻人職業等級與用量算出，不要寫死數字，例如 11 級時 N 是 22），成功時不昏迷、狂暴照舊、DC 用量 +1；失敗才進入昏迷並結束狂暴（建議：規則就是不倒下，自動結束狂暴會讓成功的玩家還要重開狂暴）。
  2. 只在 toast 提醒，狂暴照樣因昏迷結束，成功時玩家自己改 HP、重新進入狂暴。
- **A6 進入狂暴時正在專注**
  1. **確認視窗寫出來，按下後自動結束專注**（建議：規則明確，和失能時自動結束專注同一種做法）。
  2. 只提醒，不結束。
- **A7 穿著重甲時「進入狂暴」**
  1. **按鈕停用並寫原因**（建議）；狂暴中換上重甲時自動結束並 toast。
  2. 照樣可以按，只提醒。
- **A8 狂暴傷害自動加到武器傷害**
  1. **自動加在用力量的武器與徒手攻擊**，計算來源寫出來（建議：這就是「提醒」的進階版，不改玩家的選擇）。
  2. 只在卡片寫「傷害 +2，請自己加」。

### B 組：細節

- **B1 圖示**：1. 新狀態不加 emoji（建議：跨平台字型不一致；荒野形態的 🐾 照舊）。2. 每個狀態在內容檔寫一個 `icon`。
- **B2 卡片順序**：1. 荒野形態 → 職業（職業順序、能力等級）→ 自創 → 法術（建議）。2. 照開始的先後。
- **B3 來源標籤**：1. 「狂暴（職業）」「無我狂暴（子職）」，浮層加「・狂暴中」（建議）。2. 不加。
- **B4 短休是否結束**：1. 狂暴、天生術法、祝聖武器、卓越護體、龍族之翼、聖潔光輪都結束（建議：持續時間都不超過 1 小時）；荒野形態照舊不結束。2. 都不結束。
- **B5 無我狂暴開始時解除魅惑、恐慌**：1. 自動解除，確認視窗先寫（建議）。2. 只提醒。
- **B6 分享頁**：1. 看的人可以開關（只在頁面記憶體）（建議：和魔力泉湧、物品次數一致）。2. 鎖住。
- **B7 狂怒按鈕**：1. 照舊常駐、說明不變（建議）。2. 只在狂暴中出現。
- **B8 狂暴＋荒野形態的野獸攻擊**：1. 不自動加，攻擊卡寫一行提醒（建議：野獸攻擊不吃角色的攻擊加值是既有行為，不動荒野形態的攻擊算法）。2. 加到野獸的力量攻擊（要判斷野獸攻擊用哪個屬性，資料沒有）。
- **B9 臨時 HP**：1. 開始時「比現在的大才換上」（建議：規則是不疊加、選一個；荒野形態現在是直接設定或保留，照舊）。2. 直接設定。
- **B10 變形術能不能選集群**：1. 不能（建議：和荒野形態一致，集群的資料卡在跑團也沒有攻擊卡）。2. 可以（內容檔寫「任何野獸」）。
- **B11 自創狀態上限**：1. 每個子職 3 個、每項能力 1 個；狀態給予每項 2 組（建議）。2. 其他數字。
- **B12 法術持續效果（法師護甲等）要不要之後搬進殼**：1. 這一案不動，之後另案評估（建議）。2. 第 5 步一起搬。
- **B13 之後荒野形態要不要改用同一個生物視窗**（12-02 新增；主管 12-02 定案採第一個選項）：1. 另案評估（建議：荒野形態的狀態卡、攻擊卡與 `beastUsed` 運作正常、測試完整，這一案只做到「畫法共用」的原樣搬移；等變形術的視窗用過一陣子再決定要不要把荒野形態的攻擊與次數搬進視窗）。2. 這一案一起改。

### C 組：程式面

- **C1 過濾放哪**：1. `getActiveEffectSources({ states })` 一處過濾（建議：所有 helper 已經吃 `sources`）。2. 每個讀取端自己過濾。
- **C2 存放形狀**：1. `activeStates: [{ id, …資料 }]`，空的不寫（建議：可以帶變形術的野獸與充能紀錄）。2. `{ 狀態 ID: true }` 物件。
- **C3 狀態 ID**：1. 用能力 ID／`spell-<spellId>`（建議：既有基準檔已把關）。2. 另開 ID 表與基準檔。
- **C4 來源不在時**：1. 讀檔時照收，初始化完成後的同步才結束並 toast（建議：避免內容庫還沒掛好就誤結束）。2. 保留不生效。
- **C5 條件給予的欄位**：1. 能力層 `stateGrants`（建議，3.4.3）。2. `grants` 裡加 `while`。
- **C6 失能判斷**：1. 新增一支 `isCharacterIncapacitated()`（含英勇犧牲與各種帶入失能的狀態），荒野形態的 `getDruidContext()` 改呼叫它但結果不變（建議）。2. 照舊兩處。
- **C7 `{ progression }`、`attackBonus.ability`、`spellBonus.classId`**：1. 只開放內容檔與狀態給予；自創作品的一般給予不開放（建議：舊頁面讀到會無條件套用）。2. 全部開放。
- **C8 內容檔 action 的 `cost`**：1. 新增 `cost`（點數池一次扣幾點），`action-panel.js` 帶成 `resourceCost`（建議：自創子職已有同一條路）。2. 卓越護體寫死在程式。
- **C9 近戰武器不含徒手**：1. `attackBonus.weapons` 加 `meleeWeapon`（建議）。2. 不加，接受徒手也加。
- **C10 畫面程式放哪**：1. 新檔 `tabletop-states.js`（建議：`tabletop-mode.js` 已 7000 行）。2. 寫進 `tabletop-mode.js`。

---

## 10. 開工檢查清單（給實作的 agent）

1. 讀 AGENTS.md 整份、BEHAVIOR.md「跑團模式」、DESIGN.md「跑團的暫時狀態（荒野形態）」。
2. 第 9 節的 A、B、C 組都已定案（全部採第一個選項，見第 9 節開頭）；照定案做，遇到文件沒寫到、又會改變玩家行為的事，先回報再做。
2a. 瀏覽器支援到 iOS 15（Safari 15.4）：不用正則 lookbehind、class static block 這類新語法，較新的 API 先偵測再用（AGENTS「架構」）。新檔要進 `tools/pwa-release.js` 核心清單與 `tools/check-site.js` 的必要全域物件（部署時壓縮後會開頁檢查）。
2b. 改到畫面時加跑 `validate-layout.js`；新畫面若被判成問題但確實是刻意的設計，加進它檔頭的白名單並寫理由，不要放寬檢查。
3. `npm ci`、`npx --no-install playwright install chromium`、`npm run build`。
4. `rg "isWildShapeCastingBlocked|getActiveEffectSources\(|getTabletopRollModes\(|getEffectAttackBonuses\(|calculateHandAttacks\("` 找齊所有接點再動手。
5. 測試網址一律帶 `analytics=owner`（放在 `#` 之前）；臨時瀏覽器檢查先關法律聲明視窗。
6. 每步只跑該步的驗證；完整回歸每步最多一次、放最後；失敗先縮小範圍。
