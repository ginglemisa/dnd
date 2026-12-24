# twD20 內建規則與內容編輯

內建規則以 [srd](srd/) 的 YAML 為來源。欄位依檔頭的 [schema](schema/) 與[建置檢查](../tools/build.js)判斷，可參照機制相近的公開內容。玩家作品另走 `UserContent`，格式見[房規 JSON](../docs/HOMEBREW.md)。

建置直接讀結構化資料，執行時透過所屬模組與 catalog API 取得規則。不要從名稱、標題或顯示用 HTML 反推規則，也不要用正則解析產生後的 HTML 或網站原始碼。

## 檔案位置

| 要改的內容 | 需要一起判斷的範圍 |
| --- | --- |
| [職業](srd/classes/)與[子職](srd/subclasses/) | 對照主職特性表、能力正文和子職。新職業還牽涉預設子職、購點、快速創角及裝備。 |
| [種族](srd/races/)、[背景](srd/backgrounds/)與[專長](srd/feats/) | 短評跟著來源。新增血統、自選戲法或其他玩家選擇時，確認舊存檔如何處理。 |
| [共用規則](srd/rules/)與[快速創角](srd/quick-build.yaml) | 區分所有角色適用的規則、推薦配置與草稿預填值。 |
| [查閱章節](srd/reader/)與[資料格式](schema/reference-book.schema.json) | 補足各目錄以外的 SRD 正文、規則詞彙表和遊戲工具箱。僅供閱讀，不參與角色計算。 |
| [法術](srd/spells/)與[怪物](srd/bestiary/) | 查閱、角色取得、跑團施放或變形各有條件。 |
| [裝備](srd/equipment/)與[魔法物品](srd/magic-items/) | 查實際物品欄品名、基本款、起始裝備和怪物攜帶品的引用。 |

## 網站版與 SRD 版

網站版服務創角與現場跑團，保留玩家做決定及結算所需的資訊。SRD 版供逐句對照，保留原文的限制、例外與順序。兩版可以有刻意差異，不用其中一版直接覆蓋另一版。

翻譯規則用語時查 [twD20 規則翻譯術語表](../docs/RULE-GLOSSARY.md)。

查閱章節以 [SRD 5.2.1](https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf) 為準，英文底稿來自 `dnd-5e-srd-markdown`，跨頁表格依 PDF 校正。先依原文完整直譯，再對照校訂為 `srd`，最後整理 `site` 網站版。`en` 保留英文。三版小節須依序對應，便於從中英文搜尋跳入同一節。原有的職業、法術、物品與生物條目繼續使用各自的查閱視窗。

[建置程式](../tools/reference-book.js) 只處理粗體、斜體、分段、小節標題、清單、引文和表格。連到其他條目的「另見」由 `related` 指定。`章節 ID:條目 ID` 同時是書籤識別碼，更名時須保留既有引用。

公開職業與子職的 `srd` 區塊同時保存 SRD 5.2.1 繁中直譯與英文原文。職業介紹與法術列表寫在 `overviewEn`，子職標題和介紹寫在 `titleEn`、`introEn`。能力與附錄的 `nameEn`、`textEn` 跟譯文共用等級和順序。兩種文字共用延遲載入檔，只供查閱。

英文取自 `dnd-5e-srd-markdown` 的 `classes.md`。法術表依庫內 [SRD 法術](srd/spells/) 與譯文補齊吟遊詩人、術士、法師的 Phantasmal Force，術士的 Mind Spike，以及 True Strike 的材料標記 M。聖騎士「違背誓言」側欄依譯文放在神聖感知後。可在專案根目錄執行 `node tools/class-content/verify.js --srd ../dnd-5e-srd-markdown/classes.md` 校核原文，路徑依本機位置調整。建置與執行網站都不需此外部檔案。

網站版的子職介紹保留副標題與完整風味文字。職業與子職的各級特性要讓玩家在跑團時快速判斷何時能用、要花什麼、如何結算。沿用既有譯名，省略風味敘事與可直接推得的例子。

- **唯一子職的提示。** 只有一個子職時，選擇子職的說明以 `基本規則僅提供「子職名」。` 結尾。網站依這句標記，載入其他子職後會自動隱藏，寫成其他句型時建置會報錯。
- **規則完整。** 主職、子職正文與逐級特性表互相補充，後續提升也可能寫在低等級特性裡。保留「可以」「必須」「最多」「等於」「至少」的差別。
- **容易掃讀。** 通常先寫觸發再寫效果。多個效果共用條件時可合寫條件，依玩家使用順序分段或列出選項、消耗與恢復。粗體留給重要的短標籤、數值或時機。
- **升級差異清楚。** 純數值提升沿用無名補充段落，寫明生效等級與變動值。分清準備法術數、法術位環階、法術位數量與免費施放次數。
- **結算一致。** 玩家依新文字處理動作、對象、判定、持續時間、提前結束及恢復，成功與失敗的結果都應與原文相同。留意命中與造成傷害、本回合與下個回合、一次與每回合一次的差異。

### 同一個能力的不同讀法

- `text` 供職業頁完整閱讀。跑團需要不同說明時，`tabletop` 寫成能獨立使用的完整版本。`summary` 只留總覽要辨識的一句話。
- `####` 用於排版。小節若有自己的按鈕，改用子能力。子職追加的效果仍放在所屬子職，以免混淆取得來源。
- 子職要補充主職動作說明時，在子職能力的 `appendTo` 填主職按鈕的 key。切換子職或降級後，按鈕只附上角色目前取得的能力。
- 需要查閱時明寫 `[[運動]]`、`[[失能]]` 等連結，避開標題。網站版每次提到黑暗視覺這項感官時都寫成 `[[黑暗視覺]]`，直接寫 `黑暗視覺` 會自動連到同名法術卡。不在正文嵌入 HTML 或樣式。
- `{名稱|說明}` 讓職業頁解釋算法，跑團時代入當前值。`{名稱|}` 只在跑團顯示。跑團不顯示規則表格，需要表內數值時從同一份表格產生，避免抄兩份。

## 自動套用、選擇與提示

先判斷誰知道條件是否成立。角色資料可以確定的效果才交給計算。依目標、場景或 DM 判斷的條件，保留提示及玩家操作。其他取捨見[產品行為](../BEHAVIOR.md)。

- 取得能力後永久無條件的 D20 優勢可寫 `advantage`。「除非失能」或「對抗中毒的豁免」仍有條件，用 `hint`。
- 職業能力、選項與魔能祈喚用單筆 `hint` 或多筆 `hints`，符合的項目都會顯示。選項專用提示放在選項內。只有不同頁面或時機要換句話說時才填 `text`，否則沿用摘要或原說明。只涉及特定法術時，用 `spellCard` 對應能力給予、祈喚或自選的法術來源。
- 依[提示條件](schema/feature.schema.json)使用實際跑團狀態。例如[遊俠](srd/classes/ranger.yaml)按專注法術分頁提醒，[奉獻之誓](srd/subclasses/paladin-devotion.yaml)用 `canStart` 判斷能否啟動，啟動後用 `while`，即使花掉最後一次也能看到效果。
- 共用資源的效果可像[神聖感知](srd/classes/paladin.yaml)在 `parts[].state` 記錄持續時間與結束條件。狀態用該效果的 ID，啟動動作仍扣原特性的資源。恢復次數若限定某一環，請在 `state.start.restoreWithSlot` 指定環階並設 `exactSlot: true`。
- [遊俠](srd/classes/ranger.yaml)和[盜賊](srd/classes/rogue.yaml)的武器精通在 `picks` 同時指定 `changeOn: longRest` 和 `changeAll: true`，允許在長休視窗更換整組武器。一次只能換一種的職業不套用這項設定。
- 特性直接授予的指定豁免熟練用 `grants.saves`，例如滑溜心智。靈巧打擊及其新增選項用 `cunningStrike`，`cost` 是重擊加倍前扣除的偷襲骰顆數。跑團結算按職業等級及子職收集選項，特殊條件和目標效果由玩家確認。
- [術士](srd/classes/sorcerer.yaml)的超魔法在附錄小節用 `metamagic` 指定施法效果，跑團施法視窗據此判斷適用的法術並一起扣術法點。能藉升環多指定目標的[法術](srd/spells/fly.yaml)標 `upcastTargets: true`，供孿生法術判斷。只增加射線、飛彈或範圍的法術不標。
- [契術師](srd/classes/warlock.yaml)需要指定戲法的祈喚用 `cantripTarget`，`attack` 限攻擊檢定的戲法，`minRange` 填射程下限。同一祈喚重複選取時要指定不同戲法。魔鬼視界用 `darknessSight`，與黑暗視覺分開列，不互相取最大或相加。
- 傷害骰擲出特定點數可再擲一顆的法術用 `bonusDieOn`，如[術法衝擊](srd/spells/sorcerous-burst.yaml)，追加總數以施法屬性調整值為限。
- 施法後才擲、但施法當回合就可能造成的傷害標 `castTurn: true`，如[熾焰法球](srd/spells/flaming-sphere.yaml)，讓[雷霆萬鈞](srd/subclasses/wizard-evoker.yaml)列出最大值。只會在之後回合或他人回合造成的傷害不標。
- 使用次數沒有上限、只需累計的能力用 `resource.kind: counter`，如雷霆萬鈞與頑強狂暴。
- 休息時才要提醒的職業能力，提示的 `panels` 填 `shortRest` 或 `longRest`，會列在休息視窗，如[法師](srd/classes/wizard.yaml)的記憶法術。
- `attackNote` 是武器欄的提示。命中就要加擲的傷害另填 `onHitDamage`，由攻擊結算依 `attackNoteWeapons` 判斷適用武器與重擊骰數。
- 同一能力給予多張各有免費次數的法術卡時，用 `freeUse` 逐卡判斷，如[法師](srd/classes/wizard.yaml)的成名法術。若固定給予的單一法術還能消耗法術位施放，用 `requiresCasting: grantedSpell` 核對可用的施法方式，如[聖騎士](srd/classes/paladin.yaml)的至聖斬。
- 分清固定獲得與玩家選取。切換選項時分別核對已保存的選擇、目前生效的來源、共用資源的消耗及休息後可否改選。
- 分清加入職業法表、始終準備、玩家自選、免費施放與可否儀式施放。核對取得的職業等級、實際施放環階、能否升環、消耗來源與恢復時機。兼職時特別確認採職業等級或角色總等級。
- 跑團按鈕已合併到其他說明時，舊 key 可能仍承接玩家偏好。新增結算要核對動作、次數、取消、失敗與實際結果，不單靠按鈕文案表達消耗。

### 快速創角

推薦值只幫玩家做初始選擇，不改一般角色的可選範圍。新職業的配點與裝備要能從正常創角流程選出。起始裝備有分支時逐一檢查實際數量及裝備位置。

## 法術

- `site` 是角色可用的網站版。僅供查閱的 SRD 法術不可直接加入準備清單、法術書或快速創角。調整持續效果時對照玩家讀到的說明與實際解除條件。
- 有網站版時，頂層 `classes` 用網站法表。SRD 法表不同才另寫 `srd.classes`。純查閱法術直接用 `classes` 記 SRD 法表。
- `srd` 依 SRD 5.2.1 英文逐句翻譯。`en` 保留英文原文供校對與查閱。「SRD」與「原文」共用同一份延遲載入檔。私人名稱覆蓋不改變查閱來源。
- 私人法術以 `reference` 和 `referenceEn` 提供「PHB」與「原文」分頁，材料和施法觸發條件各用該語言的文字。
- 沿用既有法術及效果名稱。植物滋長的施法時間所附效果名稱寫在說明內。詳見[法術譯文約定](../docs/RULE-GLOSSARY.md#法術譯文約定)。

## 怪物資料庫

資料卡由結構產生。只翻譯結構無法表達的效果句，不重抄數值。共用句與共用詞見 [_shared.yaml](srd/bestiary/_shared.yaml)。

- 翻譯保留法術、狀態、條目與傷害等代入記號。`{self}` 可省去重複主詞。`{dice:1d12 acid}` 已含平均值、骰式、類型與「傷害」，不要再補「傷害」。條件傷害要保留骰子記號，讓跑團能使用。
- 數字與單位緊排，次數寫「每天N次」，豁免成功減傷寫「傷害減半」。條目沿用既有譯名和永久 ID，勿依新排列重編。
- 內建召喚物依所屬法術校對，不納入一般怪物清單或變形候選。[異界坐騎](srd/bestiary/otherworldly_steed.yaml)用 `{cast:attack}` 和 `{cast:dc}` 代入該次施法數值。施法時從 `type` 選擇生物類型，`{cast:type-damage}` 依 `summon.typeDamage` 顯示傷害類型，`onlyType` 限定可用能力。直接查閱資料卡時仍列出全部類型。[龍族靈體](srd/bestiary/draconic_spirit.yaml)用 `{cast:outcome-1}` 引用[法術](srd/spells/summon-dragon.yaml)第 1 筆延後結算的傷害，調整順序時須一起核對。召喚時不擲傷害骰。[自創召喚物](../docs/HOMEBREW.md#法術召喚物)使用房規格式，會列在怪物資料庫。
- 怪物英文草稿與待翻資料留在 repo 外。批次翻譯可用 [todo.js](../tools/bestiary/todo.js) 預填已定譯名。互相引用的生物一起[寫回](../tools/bestiary/writeback.js)，方便[核對原文](../docs/TESTING.md#外部原文校核)與跨條目引用。

## 魔法物品

說明保留 SRD 繁中直譯。自動計算用 `effects`，需要玩家判斷的提醒用 `hints`。[現有詞彙](schema/magic-item.schema.json)與[計算](../magic-items.js)無法表達的效果保留在說明中。多件物品共用或特別重要的效果值得擴充成通用機制，避免依物品名稱寫特例。

- 分清持有、裝備與同調。核對形態、選項、變形時的裝備處置及共用充能，避免重複計算。自創物品還可能經 `grants` 給予效果。
- 分清「從物品施放」與「獲得法術效果」。藥水與油若只給予效果，用 `spellLinks` 連到說明，不產生施法操作。
- 驚奇魔杖的隨機表、萬法帽、神祕牌組、祈神蠟燭和法力再生珍珠保留說明，不當作固定可施放的法術。

## 裝備與工具

裝備品名參與存檔識別。魔法物品的基本款、起始裝備和怪物攜帶品都要能對到實際目錄。區分可購買的品項與同一物品作其他用途時的手持形式，避免為了顯示另一種用法而重複新增商品。

## 持久化識別

改顯示文字前先查是否參與存檔、跑團偏好、草稿或分享。以下特別容易誤判。

- 技能名稱參與角色欄位 ID。狀態與危害的 key、通用動作的分頁與 key、創角職業類型 ID 也會保存。
- `attackNote` 與 `attackNoteByLevel` 的文字本身寫進攻擊備註，取消選項靠原字串移除。
- 子職法術來源可能包含子職名與下拉選項名。舊識別與新名稱不同時沿用 `spellSourceKey`，例如邪魔宗主保留「邪魔」。主職的 `sourceKey` 只用於沿用舊鍵。
- 裝備中文品名就是物品欄品項 ID。生物 ID 與條目 ID 會用於形態、用量和跑團動作。暫缺或不符資格時保留原引用，不因目前不能使用而清空。

修改或移除識別時先處理[舊資料相容](../docs/DATA-COMPATIBILITY.md)，不要直接重寫基準。

## 私人內容包

`content/private/` 只供本機使用，Git 僅保留子目錄的 `.gitkeep`。私人原文、名稱、筆記與基準不得提交或複製到公開檔案。新 worktree 不自帶這些資料。

私人職業與子職沿用公開格式，省略 `srd`。法術放在 `private/spells/`，標記 `source: private`。職業與法術的 ID 基準和公開基準分開保存。

只補上或替換 SRD 職業與子職的介紹時，在 `content/private/class-descriptions.yaml` 以職業 ID 為鍵，格式見[職業介紹覆蓋 schema](schema/class-descriptions.schema.json)。`reference` 是譯文，`referenceEn` 是原文，各用 `header` 填副標、`body` 填純文字正文，段落之間空一行。網站版用譯文取代自寫的副標與引言，職業頁與選角頁的資料查閱清單一併更換，角色表格維持精簡。查閱版只替換有提供的語言，保留核心特質、各級規則與附錄。

主職的 `sidebar` 可補一則側欄，放該職業需要特別說明的文字。子職會陸續增加，不在這裡列出子職總介。`afterLevel` 指定有 SRD 主職特性的等級，`reference` 和 `referenceEn` 沿用介紹格式。側欄只在有提供該語言的查閱版顯示，附在該級最後一項主職特性之後，隨等級和子職篩選顯示或隱藏。

主職的 `spellListAdditions` 可在查閱版的 SRD 法術列表後附上 PHB 補充表。依原書順序列出該職業的私人法術 `id`，只有書中「特殊」欄標 M 的法術才加 `specificMaterial: true`。名稱、環階、學派、專注與儀式取自法術目錄。此表只供查閱，不影響施法資格或準備名額。

主職的 `appendixNotes` 補充魔能祈喚等附錄小節的 PHB 差異，以小節 ID 為鍵，內容沿用介紹格式。`reference` 會併入本機網站版的小節與跑團說明，查閱版另以側欄附在該小節後。公開建置不讀取。

`subclasses` 以該職業的 SRD 子職 ID 為鍵。副標和介紹相同時，值填 `srd` 即可在網站版顯示現有 SRD 介紹。內容不同時，按上述格式填寫有差異的語言，缺少的語言沿用 SRD。網站版會把介紹插在第一段子職特性前。若第一段無標題的精簡導言已完全包含在完整介紹中，才在該段標記 `subclassIntro: true`，讓網站版只取代這一段，保留其餘規則段落。私人包未列出的 SRD 子職也會在網站版補上介紹，標題註明 SRD。該職業的簡介沒有 PHB 文字可換，維持網站版。介紹可單獨套用，不新增子職或改動 ID 基準。移除設定後重新建置即可還原，公開建置不讀取此檔。

本機背景放在 `content/private/backgrounds/`，每筆使用符合[背景格式](schema/background.schema.json)的 YAML，檔名與 ID 相同，標記 `source: private`。整筆替換時沿用公開 ID 並加上 `replaces: true`。規則與描述都取自該筆，英文標題可用 `nameEn` 指定。背景專長填起源專長的 ID。角色卡與快速創角分別依 `menuOrder`、`quickBuildOrder` 排列，順位須與保留的公開背景錯開。私人 ID 基準存於 `content/private/background-id-baseline.json`。

本機新增種族時，在 `content/private/races/` 放入符合[種族格式](schema/race.schema.json)的 YAML，標記 `source: private`，檔名與 ID 相同，不能覆蓋公開種族。私人 ID 基準存於 `content/private/race-id-baseline.json`。私人種族使用既有體型選單與跑團次數資源，不支援需要在首頁預留欄位的血統選單或資源勾選框。

只替換種族介紹時，在 `content/private/race-descriptions.yaml` 以既有種族 ID 為鍵，填寫 `description` 或 `options`，格式見[種族介紹覆蓋 schema](schema/race-descriptions.schema.json)。`options` 以血統選項的 `value` 為鍵，內文免寫標題。兩者都用純文字，段落之間空一行。公開或私人種族都能套用，未填的介紹沿用原文。移除覆蓋後重新建置即可還原。快速創角短評與規則仍讀種族檔，無須更新 ID 基準。公開建置不讀取此檔。

沒有血統選單的種族可直接由特質的 `spells` 給予法術。種族的 `castAbility` 只指定該來源的施法屬性。每次使用時才選的效果寫在動作說明中，避免把一次性的選擇存成永久血統。

只想替換既有 SRD 法術的中英文名稱時，在 `content/private/spell-names.yaml` 以法術 ID 為鍵，每筆填寫 `name` 與 `nameEn`，格式見[名稱覆蓋 schema](schema/spell-names.schema.json)。本機建置沿用原 ID、規則和查閱文字，公開名稱仍可搜尋與讀取。私人譯名更動時，將先前的中文名稱保留在同一筆的 `formerNames` 清單，供舊存檔使用。移除對應項目後重新建置即可還原。新增名稱不計入私人法術數量，也不需要更新 ID 基準。公開建置不讀取此檔。

本機新增或完整替換專長時，每筆在 `content/private/feats/` 放一份 [專長 YAML](schema/feat.schema.json)，使用 `source: private`，填好 `name`、`nameEn`、網站版效果、`reference.body` 譯文與 `referenceEn.body` 原文。整筆替換要沿用公開 ID 與類別，標記 `replaces: true`，保留仍適用的動作和資源 key。新增 ID 用小寫英文、數字和連字號。另以 `content/private/feat-id-baseline.json` 檢查私人 ID。私人專長只寫進私人包，公開版仍讀原本的公開條目。

本機只要替換既有專長的名稱，在 `content/private/feat-names.yaml` 以原專長 ID 為鍵，填寫 `name`，有英文名時可加 `nameEn`，見[專長名稱 schema](schema/feat-names.schema.json)。專長的原中文名就是 ID，角色、分享和快速創角草稿仍用原值，不需更新基準。名稱覆蓋保留原來源、效果與先決條件，不會新增專長。移除該筆後重新建置即可還原，沒有覆蓋項目時可刪檔或填 `{}`。公開建置略過此檔。

同一項職業特性給予多個資源時，用 `resources` 陣列取代單筆 `resource`，每筆都需指定 `label`。各自保有獨立的使用紀錄與休息恢復規則。

職業與子職給予的法術可用 `ritualOnly: true` 限制該來源只能以儀式施放，並用 `castAbility` 指定施法屬性。

法術的 `freeUses` 可搭配 `restoreWith`，指定消耗哪項職業資源 1 次，以恢復 1 次免費施法。恢復時不施法。`noComponents: true` 搭配 `freeUses` 只免除使用該來源免費次數施法的成分。

若該來源只能消耗職業資源施法，填入 `resource` 和每次消耗的 `cost`（預設 1）。這種施法固定使用原環階，不能改用法術位、免費次數或儀式。`noComponents: true` 和 `castNote` 只套用於此來源，其他來源的同名法術仍照各自的規則施放。

子職能力的 `separateSpellSource: true` 讓兼職取得的同名法術保留各自的施法屬性。消耗資源且免專注的施法在個別法術上填 `noConcentration: true`、`durationMinutes` 和 `endsOn`。持續時間由玩家計時，`recast` 指以任何來源再次施放同一法術，`incapacitated` 和 `shortRest` 分別在失能和短休時解除。

能力若讓某個法術不論從哪個來源施放都免材料，填 `materialFree: true`。施放時可選免專注的能力填 `concentrationFree.durationMinutes`，選用後不占原本的專注，另以狀態卡計時，如[與龍同行](srd/subclasses/sorcerer-draconic.yaml)。

荒野形態能施放的特定子職法術在固定法表上指定 `wildShapeSpells: true` 與 `separateSpellSource: true`。自動管理依來源判斷，手動清單則比對目前取得的法術 ID。`wildShapeMaxCr.divisor` 依職業等級提高 CR 上限，不解除飛行限制。獸形攻擊卡從狀態給予的 `wildShapeDamageType` 和 `wildShapeExtraDamage` 取得改變傷害類型及額外傷害的選項。

每次啟動狀態時重新選擇的效果使用 `stateChoice`。同一狀態的各組選擇分別以能力 ID 與選項 ID 存入角色，結束狀態時一併清除。若能在自己的回合開始時改選，在 `stateChoice` 加上 `changeOn: turnStart`，可用 `changeFromLevel` 限制起始等級。跑團時可直接在總覽改選。動作或提示可在 `while` 之外用 `whileChoice` 限定生效的選項。

- 需要重新消耗資源並取代舊狀態時，使用 `state.restart: true`。啟動選項的 `resourceCost` 是該次總消耗。`excludeSelf` 排除該狀態給自己的效果，仍保留啟動紀錄。
- 選項的 `grantsFromLevel` 限制給予效果的起始等級。`checkDieMinimum` 會在符合條件的低骰結果旁列出可選用的總值，保留原始骰點。
- 休息後改選並保留的選項沿用 `options` 與 `changeOn`。用 `restRoll` 指定骰面數 `die` 與奇偶結果 `odd`、`even` 時，玩家也能選擇在長休結算時由 `DiceRoller` 擲骰。

`state.while` 指定必須持續生效的狀態，主狀態結束時連帶解除。若只需一起啟動，之後各自計時，使用 `state.start.withState`。

無消耗且可重新指定對象的獨立狀態可用 `state.reapply: true`，確認新選擇後才取代舊狀態。選項的 `grants.advantage` 只在該選項生效時給自己檢定優勢。`stateBenefit.healingOnEnd: level` 在手動結束時讓玩家選擇依職業等級治療自己或其他生物，自動結束時只提醒玩家結算。

`state.concentration: true` 表示狀態本身需要專注。`state.castSpell` 指定同一能力給予的非專注法術，啟動時及生效期間都能用附贈動作以原環階施放，無須法術位。一般施法仍使用法術原本的施法時間和費用。`state.start.restoreWithSlot` 指定恢復 1 次啟動次數所需的最低法術位環階，兌換時不會啟動能力。

只消耗資源、不啟動狀態的動作可直接在動作上指定 `restoreWithSlot`，使用相同的恢復操作。只能花契約魔法法術位時加上 `restoreSlotBank: pact`，如[打入地獄](srd/subclasses/warlock-fiend.yaml)。

消耗次數來恢復契約魔法法術位的動作用 `restorePactSlots` 指定數量上限的數值名稱，如[祕法回流](srd/classes/warlock.yaml)。實際恢復數以已消耗的為限，全滿時不能使用。

若要消耗另一項職業資源 1 次來恢復 1 次能力，在動作或 `state.start` 上填 `restoreWith`。`state.start` 的來源若是點數池，另以 `restoreCost` 填寫點數，如[龍族之翼](srd/subclasses/sorcerer-draconic.yaml)。恢復和使用分開確認。只消耗資源解除已勾選狀態的能力用 `endConditions` 列出可解除的狀態 ID，一次解除所有符合的狀態。

內建動作的 `effect.kind: reduction` 顯示減傷量，由玩家決定實際承受的傷害。`ability` 可列出多個屬性，讓玩家每次選一項。需要保底時用 `minimum: 1`。給予臨時 HP 時，`addClassLevel: half` 取該職業等級的一半並無條件捨去。

有資源的直接擲骰動作可用 `freeRoll` 指定 `fromLevel`、`label` 和替代骰式 `dice`。玩家自行核對每回合一次的時機，資源用盡仍可選擇免消耗擲骰。不需要動作、只為既有檢定加骰的能力可標記 `checkBonusOnly: true`，失能但仍有意識時能加骰。若同時標記 `spendOnSuccess: true`，玩家確認加骰後成功才消耗資源，仍失敗則保留次數。

提示只與花費法術位施放某些學派的法術有關時，在 `spells` 提示加上 `castSlotSchools`。它只出現在選擇一般或契約法術位的施法確認視窗。

內建能力的複選清單用 `choose` 指定項數，或用 `choose.byLevel` 從取得能力的等級起指定各階段上限。每個選項可各自提供動作與提示。降級後仍保留勾選，依清單順序取目前可生效的項目，超額項目會標示在清單上。技能頁的工具熟練名額用 `picks` 的 `kind: tool`，`from` 指定[工具組 ID](srd/equipment/tools.yaml)。

升級後換用新提示時，用 `hint.maxLevel` 指定舊提示適用的最後一級，`hint.minLevel` 指定新提示的起始等級。資源恢復規則隨職業等級改變時，在 `resource.recoverByLevel` 以起始等級為鍵，填寫該階段完整的恢復規則。

職業動作的 `effect` 可用 `progression` 取得骰式。若該欄位提供一枚骰，可用 `count` 指定顆數。傷害用 `ability` 加上屬性調整值，用 `addClassLevel: true` 加上所屬職業等級。`damageTypes` 讓玩家每次擲骰前選一種傷害類型，`save` 顯示目標豁免的 DC 與成功時的傷害。`save.dcAbility: spellcasting` 使用所屬職業的法術豁免 DC。

`effect.formula.byLevel` 依職業等級切換骰式。`countAbility` 取屬性調整值作為骰數，至少一顆。`spellAttack: ranged` 一起擲遠程法術攻擊，`save.onSuccess: none` 表示豁免成功無傷。`kind: penalty` 顯示由外部目標扣除的骰值。

外部目標的加值與臨時 HP 分別用 `bonus` 和 `temporary-hp` 顯示。臨時 HP 可用 `target: choice` 讓玩家選擇自己或他人，只有選自己才會更新角色。依屬性調整值倍數給予固定臨時 HP 時用 `fixedFromAbility`，見[牧師](srd/classes/cleric.yaml)的強力施法。臨時 HP 依擲骰結果加倍時用 `multiplier: 2`，擲兩枚骰再加總才用 `count: 2`。

`optionalFromLevel` 指定從哪一級開始能附帶臨時 HP 或豁免傷害。傷害須指定 `damageType` 和 `save`。略過附加效果仍須扣除原動作消耗的資源。

職業的 `grants.unarmoredAc` 沿用專長的無甲條件。`grants.unarmedStrike` 依職業等級讀取 `progression`，命中和傷害採不同屬性時分別用 `ability`、`damageAbility` 指定。限未穿甲且未持盾時，徒手效果用 `condition: unarmored`，相關提示用 `hint.unarmored: true`。

## 檢查與預覽

在專案根目錄執行 `npm run build`。預覽公開內容用 `npm run build -- --public-only`，本機預覽用 `npm run dev`。測試網址須帶 `analytics=owner`，放在 `#` 前。

`--public-only` 與 `--stamp-version` 都只載入公開規則。要一起驗證本機內容包，請使用一般建置。

只有確認 ID 或來源鍵變動符合預期且相容性已處理，才執行 `npm run build -- --update-id-baseline`。審查基準差異後重新建置，依影響用新角色與舊存檔核對。只提交公開來源和必要的公開基準，不提交產物。
