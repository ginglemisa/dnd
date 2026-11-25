# twD20 職業特性編輯規範與 11–20 級對照

適用於十二個公開 SRD 職業與本站各收錄的一個公開子職。右欄是網站版文案，供日後併入 YAML。角色卡目前支援 1–10 級。左欄與本機 SRD 5.2.1 英文 PDF 核對，並標示來源頁碼。段落與清單用表格內換行呈現，提示框詞條以純文字顯示。

## 編輯規範

1. **先定規則，再調句序。** 逐項核對 SRD 正文、子職正文和職業特性表。標出觸發時點、誰能做什麼、動作類型、適用目標、判定、數值、持續時間、結束條件、消耗、次數及恢復。保留「可以」「必須」「最多」「等於」「至少」各自的約束。會改變遊戲結果的來源歧異須留待確認。
2. **一個效果用一段。** 把觸發放在效果前面。像戰士「戰術轉移」，先寫「以附贈使用回氣時」，再寫可移動的距離上限與藉機攻擊例外。刪除風味敘事與可從規則直接推出的舉例。
3. **多個效果按玩家查閱的順序拆開。** 先用一句交代共同觸發，再把可選項、獨立效果或恢復寫成條列。妙手「快手」先交代用附贈擇一，再列巧手和使用物品。「使用次數」這類短標籤沿用本站的粗體寫法，數值或時機有助掃讀時再加粗。
4. **純數值變動用補充。** 跟著各職業特性表逐級比對，並回查低等級特性中埋入的高等級提升。沿用野蠻人「**狂暴補充：**9 級起，狂暴傷害提升為 +3。」的寫法。補充只寫變動的欄位，分清準備法術數、法術位環階、法術位數量與可免費使用次數。原本特性帶來的條件繼續適用。
5. **沿用專案譯名與格式。** 保留職業、子職、特性及法術名。網站以 `level` 和 `name` 組成特性標題，子職名稱由所屬資料帶入。用「動作」「附贈動作」「反應」等既有說法，距離用「呎」，完整措辭如「體質豁免」與「短休或長休」依效果書寫。能力文案對應 YAML 的 `text: |`，用空行分段、`- ` 寫清單、`**粗體**` 標重點。無名補充沿用既有段落格式。對應的機制欄位、能力 ID 和跑團專用文字各自維護。
6. **逐項驗收。** 英文原句、網站文案和表列變動逐一對齊。特別核對命中、造成傷害、當前回合、下一個回合、一次、每回合一次，以及狀態和免疫的適用對象。把每個成功、失敗、提前結束和恢復分支走一遍，確認玩家可按右欄得到相同結果。

寫法以專案現有內容為例。[文字格式與資料欄位](README.md#文字寫法) · [戰士](srd/classes/fighter.yaml) · [妙手](srd/subclasses/rogue-thief.yaml) · [野蠻人](srd/classes/barbarian.yaml) · [網站版渲染](../tools/class-content/render.js) · [SRD 版渲染](../tools/class-content/srd-text.js) · [職業頁切換與篩選](../class-features-ui.js)

## 職業對照

等級依各職業計算。以 10 級為起點逐級比對，當級有新增能力或數值變動時才列出。「特性表補充」節錄 SRD 等級表中有變動的欄位，也可附上與數值變化相關的原條文。「原特性」標示較早等級的條文或相關節錄。

[野蠻人](#野蠻人) · [吟遊詩人](#吟遊詩人) · [牧師](#牧師) · [德魯伊](#德魯伊)

[戰士](#戰士) · [武僧](#武僧) · [聖騎士](#聖騎士) · [遊俠](#遊俠)

[盜賊](#盜賊) · [術士](#術士) · [契術師](#契術師) · [法師](#法師)

### 野蠻人

子職 **狂戰士道途**。職業特性表見 SRD 第 28 頁。[職業資料](srd/classes/barbarian.yaml) · [子職資料](srd/subclasses/barbarian-berserker.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 頑強狂暴 | **Relentless Rage（p. 30）**<br><br>Your Rage can keep you fighting despite grievous wounds. If you drop to 0 Hit Points while your Rage is active and don't die outright, you can make a DC 10 Constitution saving throw. If you succeed, your Hit Points instead change to a number equal to twice your Barbarian level.<br><br>Each time you use this feature after the first, the DC increases by 5. When you finish a Short or Long Rest, the DC resets to 10. | 狂暴期間，若你的生命值降至 **0** 且未當場死亡，可以進行一次**體質豁免**。成功時，你的生命值改為**野蠻人等級的兩倍**。<br><br>• **DC 變化：**初始 DC 為 10，每次使用後提高 5。短休或長休後，DC 重設為 10。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 29）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Barbarian levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 12 | 特性表補充 | **Barbarian Features（p. 28）**<br>Rages 5 | **狂暴補充：**12 級起，狂暴可用 5 次。 |
| 13 | 強化殘暴打擊 | **Improved Brutal Strike（p. 30）**<br><br>You have honed new ways to attack furiously. The following effects are now among your Brutal Strike options.<br><br>_Staggering Blow._ The target has Disadvantage on the next saving throw it makes, and it can't make Opportunity Attacks until the start of your next turn.<br><br>_Sundering Blow._ Before the start of your next turn, the next attack roll made by another creature against the target gains a +5 bonus to the roll. An attack roll can gain only one Sundering Blow bonus. | 殘暴打擊新增下列效果：<br><br>• **踉蹌一擊：**目標的下一次豁免具有劣勢。在你的下個回合開始前，目標也無法進行藉機攻擊。<br>• **破甲一擊：**在你的下個回合開始前，除你以外的生物對目標進行的下一次攻擊檢定獲得 **+5** 加值。同一次攻擊檢定最多獲得 1 次破甲一擊的加值。 |
| 13 | 特性表補充 | **Barbarian Features（p. 28）**<br>Proficiency Bonus +5 | **熟練加值補充：**13 級起，熟練加值提升為 +5。 |
| 14 | 懾人氣勢（子職） | **Intimidating Presence（p. 30）**<br><br>As a Bonus Action, you can strike terror into others with your menacing presence and primal power. When you do so, each creature of your choice in a 30-foot Emanation originating from you must make a Wisdom saving throw (DC 8 plus your Strength modifier and Proficiency Bonus). On a failed save, a creature has the Frightened condition for 1 minute. At the end of each of the Frightened creature's turns, the creature repeats the save, ending the effect on itself on a success.<br><br>Once you use this feature, you can't use it again until you finish a Long Rest unless you expend a use of your Rage (no action required) to restore your use of it. | 你可用**附贈**，使以你為起點的 **30 呎發散區域**內由你選擇的生物各自進行感知豁免（**DC 8 + 力量調整值 + 熟練加值**）。失敗的生物陷入恐慌 1 分鐘。<br><br>• **重複豁免：**陷入恐慌的生物在自己每回合結束時重複這次豁免，成功即結束自身的效果。<br>• **使用次數：**1 次，長休後恢復。也可消耗 1 次狂暴使用次數恢復，**不需動作**。 |
| 15 | 持久狂暴 | **Persistent Rage（p. 30）**<br><br>When you roll Initiative, you can regain all expended uses of Rage. After you regain uses of Rage in this way, you can't do so again until you finish a Long Rest.<br><br>In addition, your Rage is so fierce that it now lasts for 10 minutes without you needing to do anything to extend it from round to round. Your Rage ends early if you have the Unconscious condition (not just the Incapacitated condition) or don Heavy armor. | • **擲先攻：**可恢復所有已消耗的狂暴次數。完成長休後，才能再次以此方式恢復。<br>• **持續時間：**狂暴可持續 **10 分鐘**，不需每輪延長。陷入昏迷或穿上重甲時會提前結束，單獨的失能不會結束狂暴。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 29）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Barbarian levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 16 | 特性表補充 | **Barbarian Features（p. 28）**<br>Rage Damage +4 | **狂暴補充：**16 級起，狂暴傷害加值提升為 +4。 |
| 16 | 狂怒補充（子職） | **原特性 Level 3: Frenzy（p. 30）**<br><br>If you use Reckless Attack while your Rage is active, you deal extra damage to the first target you hit on your turn with a Strength-based attack. To determine the extra damage, roll a number of d6s equal to your Rage Damage bonus, and add them together. The damage has the same type as the weapon or Unarmed Strike used for the attack. | **狂怒補充：**16 級起，狂怒額外傷害提升為 4d6，骰數仍等於狂暴傷害加值。 |
| 17 | 強化殘暴打擊 | **Improved Brutal Strike（p. 30）**<br><br>The extra damage of your Brutal Strike increases to 2d10. In addition, you can use two different Brutal Strike effects whenever you use your Brutal Strike feature. | 殘暴打擊的額外傷害提升為 **2d10**。每次使用殘暴打擊時，可選擇 **2 種不同效果**。 |
| 17 | 特性表補充 | **Barbarian Features（p. 28）**<br>Proficiency Bonus +6 · Rages 6 | **狂暴補充：**17 級起，狂暴可用 6 次。<br><br>**熟練加值補充：**17 級起，熟練加值提升為 +6。 |
| 18 | 不屈之力 | **Indomitable Might（p. 30）**<br><br>If your total for a Strength check or Strength saving throw is less than your Strength score, you can use that score in place of the total. | **力量檢定或力量豁免**的總值低於你的力量值時，可用**力量值**取代該總值。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 30）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Irresistible Offense is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇勢不可擋恩惠。 |
| 20 | 原初勇者 | **Primal Champion（p. 30）**<br><br>You embody primal power. Your Strength and Constitution scores increase by 4, to a maximum of 25. | **力量值與體質值各提高 4**，最高為 25。 |

### 吟遊詩人

子職 **逸聞學院**。職業特性表見 SRD 第 31 頁。[職業資料](srd/classes/bard.yaml) · [子職資料](srd/subclasses/bard-lore.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 特性表補充 | **Bard Features（p. 31）**<br>Prepared Spells 16 · Spell Slots (6) 1 | **施法補充：**11 級起，準備法術數量增至 16 個，獲得 1 個 6 環法術位。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 32）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Bard levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 特性表補充 | **Bard Features（p. 31）**<br>Proficiency Bonus +5 · Prepared Spells 17 · Spell Slots (7) 1 | **施法補充：**13 級起，準備法術數量增至 17 個，獲得 1 個 7 環法術位。<br><br>**熟練加值補充：**13 級起，熟練加值提升為 +5。 |
| 14 | 無雙絕技（子職） | **Peerless Skill（p. 35）**<br><br>When you make an ability check or attack roll and fail, you can expend one use of Bardic Inspiration; roll the Bardic Inspiration die, and add the number rolled to the d20, potentially turning a failure into a success. On a failure, the Bardic Inspiration isn't expended. | 你的**能力檢定或攻擊檢定失敗**時，可消耗 1 次吟遊詩人激勵，擲激勵骰並將點數加到該次 d20 的結果上。若結果仍失敗，**不消耗**這次吟遊詩人激勵。 |
| 15 | 特性表補充 | **Bard Features（p. 31）**<br>Bardic Die D12 · Prepared Spells 18 · Spell Slots (8) 1 | **吟遊詩人激勵補充：**15 級起，激勵骰提升為 d12。<br><br>**施法補充：**15 級起，準備法術數量增至 18 個，獲得 1 個 8 環法術位。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 32）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Bard levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 17 | 特性表補充 | **Bard Features（p. 31）**<br>Proficiency Bonus +6 · Prepared Spells 19 · Spell Slots (9) 1 | **施法補充：**17 級起，準備法術數量增至 19 個，獲得 1 個 9 環法術位。<br><br>**熟練加值補充：**17 級起，熟練加值提升為 +6。 |
| 18 | 卓越激勵 | **Superior Inspiration（p. 33）**<br><br>When you roll Initiative, you regain expended uses of Bardic Inspiration until you have two if you have fewer than that. | **擲先攻時**，若吟遊詩人激勵剩餘不到 2 次，恢復已消耗的次數，直到剩餘 **2 次**。 |
| 18 | 特性表補充 | **Bard Features（p. 31）**<br>Prepared Spells 20 · Spell Slots (5) 3 | **施法補充：**18 級起，準備法術數量增至 20 個，5 環法術位提升為 3 個。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 33）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Spell Recall is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇法術回憶恩惠。 |
| 19 | 特性表補充 | **Bard Features（p. 31）**<br>Prepared Spells 21 · Spell Slots (6) 2 | **施法補充：**19 級起，準備法術數量增至 21 個，6 環法術位提升為 2 個。 |
| 20 | 創世之言 | **Words of Creation（p. 33）**<br><br>You have mastered two of the Words of Creation: the words of life and death. You therefore always have the _Power Word Heal_ and _Power Word Kill_ spells prepared. When you cast either spell, you can target a second creature with it if that creature is within 10 feet of the first target. | 你**始終準備**律令醫療與律令死亡。施放其中任一法術時，可再指定 1 個距離第一個目標 **10 呎內**的生物為目標。 |
| 20 | 特性表補充 | **Bard Features（p. 31）**<br>Prepared Spells 22 · Spell Slots (7) 2 | **施法補充：**20 級起，準備法術數量增至 22 個，7 環法術位提升為 2 個。 |

### 牧師

子職 **生命領域**。職業特性表見 SRD 第 36 頁。[職業資料](srd/classes/cleric.yaml) · [子職資料](srd/subclasses/cleric-life.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 特性表補充 | **Cleric Features（p. 36）**<br>Prepared Spells 16 · Spell Slots (6) 1 | **施法補充：**11 級起，可準備 16 個牧師法術，並獲得 1 個 6 環法術位。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 37）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Cleric levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 特性表補充 | **Cleric Features（p. 36）**<br>Proficiency Bonus +5 · Prepared Spells 17 · Spell Slots (7) 1<br><br>**原特性 Divine Spark（p. 37）**<br>You roll an additional d8 when you reach Cleric levels 7 (2d8), 13 (3d8), and 18 (4d8). | **熟練加值：**13 級起，提升為 +5。<br><br>**施法補充：**13 級起，可準備 17 個牧師法術，並獲得 1 個 7 環法術位。<br><br>**神聖火花補充：**13 級起，改擲 3d8，再加上感知調整值。 |
| 14 | 強化神佑打擊 | **Improved Blessed Strikes（p. 38）**<br><br>The option you chose for Blessed Strikes grows more powerful.<br><br>_Divine Strike._ The extra damage of your Divine Strike increases to 2d8.<br><br>_Potent Spellcasting._ When you cast a Cleric cantrip and deal damage to a creature with it, you can give vitality to yourself or another creature within 60 feet of yourself, granting a number of Temporary Hit Points equal to twice your Wisdom modifier. | 你在「神佑打擊」中選擇的選項獲得對應強化。<br><br>• **神聖打擊：**額外傷害提升為 **2d8**。<br>• **強力施法：**施放牧師戲法並對生物造成傷害時，可讓自己或距你 60 呎內的另一個生物獲得等同**感知調整值兩倍**的臨時生命值。 |
| 15 | 特性表補充 | **Cleric Features（p. 36）**<br>Prepared Spells 18 · Spell Slots (8) 1 | **施法補充：**15 級起，可準備 18 個牧師法術，並獲得 1 個 8 環法術位。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 37）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Cleric levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 17 | 至高治療（子職） | **Supreme Healing（p. 40）**<br><br>When you would normally roll one or more dice to restore Hit Points to a creature with a spell or Channel Divinity, don't roll those dice for the healing; instead use the highest number possible for each die. For example, instead of restoring 2d6 Hit Points to a creature with a spell, you restore 12. | 用法術或引導神力為生物恢復生命值時，若原本需要擲骰，改為**每顆治療骰取最大點數**。 |
| 17 | 特性表補充 | **Cleric Features（p. 36）**<br>Proficiency Bonus +6 · Prepared Spells 19 · Spell Slots (9) 1 | **熟練加值：**17 級起，提升為 +6。<br><br>**施法補充：**17 級起，可準備 19 個牧師法術，並獲得 1 個 9 環法術位。 |
| 18 | 特性表補充 | **Cleric Features（p. 36）**<br>Channel Divinity 4 · Prepared Spells 20 · Spell Slots (5) 3<br><br>**原特性 Divine Spark（p. 37）**<br>You roll an additional d8 when you reach Cleric levels 7 (2d8), 13 (3d8), and 18 (4d8). | **引導神力補充：**18 級起，可使用 4 次。<br><br>**神聖火花補充：**18 級起，改擲 4d8，再加上感知調整值。<br><br>**施法補充：**18 級起，可準備 20 個牧師法術，5 環法術位增至 3 個。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 38）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Fate is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇命運恩惠。 |
| 19 | 特性表補充 | **Cleric Features（p. 36）**<br>Prepared Spells 21 · Spell Slots (6) 2 | **施法補充：**19 級起，可準備 21 個牧師法術，6 環法術位增至 2 個。 |
| 20 | 高等神聖干預 | **Greater Divine Intervention（p. 38）**<br><br>You can call on even more powerful divine intervention. When you use your Divine Intervention feature, you can choose _Wish_ when you select a spell. If you do so, you can't use Divine Intervention again until you finish 2d4 Long Rests. | 使用神聖干預選擇法術時，可改選「祈願術」。若選擇此法術，須完成 **2d4 次長休**才能再次使用神聖干預。 |
| 20 | 特性表補充 | **Cleric Features（p. 36）**<br>Prepared Spells 22 · Spell Slots (7) 2 | **施法補充：**20 級起，可準備 22 個牧師法術，7 環法術位增至 2 個。 |

### 德魯伊

子職 **大地結社**。職業特性表見 SRD 第 41 頁。[職業資料](srd/classes/druid.yaml) · [子職資料](srd/subclasses/druid-land.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 特性表補充 | **Druid Features（p. 41）**<br>Prepared Spells 16 · Spell Slots (6) 1 | **施法補充：**11 級起，可準備 16 個德魯伊法術，並獲得 1 個 6 環法術位。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 43）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Druid levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 特性表補充 | **Druid Features（p. 41）**<br>Proficiency Bonus +5 · Prepared Spells 17 · Spell Slots (7) 1 | **熟練加值：**13 級起，提升為 +5。<br><br>**施法補充：**13 級起，可準備 17 個德魯伊法術，並獲得 1 個 7 環法術位。 |
| 14 | 自然聖域（子職） | **Nature's Sanctuary（p. 46）**<br><br>As a Magic action, you can expend a use of your Wild Shape and cause spectral trees and vines to appear in a 15-foot Cube on the ground within 120 feet of yourself. They last there for 1 minute or until you have the Incapacitated condition or die. You and your allies have Half Cover while in that area, and your allies gain the current Resistance of your Nature's Ward while there.<br><br>As a Bonus Action, you can move the Cube up to 60 feet to ground within 120 feet of yourself. | 以**魔法動作**消耗 1 次荒野形態，在你 120 呎內的地面上召出幻影樹木與藤蔓，範圍為邊長 15 呎的立方體。<br><br>• **區域效果：**你和盟友在區域內有半掩蔽。盟友在區域內也獲得你「自然守護」目前提供的傷害抗性。<br>• **持續時間：**1 分鐘。你陷入失能或死亡時提前結束。<br>• **移動區域：**以**附贈**將立方體移動至多 60 呎，移至你 120 呎內的地面上。 |
| 14 | 特性表補充 | **原特性 Land's Aid（p. 46）**<br>The damage and healing increase by 1d6 when you reach Druid levels 10 (3d6) and 14 (4d6). | **大地之援補充（大地結社）：**14 級起，傷害與治療各提升為 4d6。 |
| 15 | 強化元素狂怒 | **Improved Elemental Fury（p. 43）**<br><br>The option you chose for Elemental Fury grows more powerful, as detailed below.<br><br>_Potent Spellcasting._ When you cast a Druid cantrip with a range of 10 feet or greater, the spell's range increases by 300 feet.<br><br>_Primal Strike._ The extra damage of your Primal Strike increases to 2d8. | 你在「元素狂怒」中選擇的選項獲得對應強化。<br><br>• **強力施法：**施放射程至少 10 呎的德魯伊戲法時，該戲法的射程增加 **300 呎**。<br>• **原初打擊：**額外傷害提升為 **2d8**。 |
| 15 | 特性表補充 | **Druid Features（p. 41）**<br>Prepared Spells 18 · Spell Slots (8) 1 | **施法補充：**15 級起，可準備 18 個德魯伊法術，並獲得 1 個 8 環法術位。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 43）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Druid levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 17 | 特性表補充 | **Druid Features（p. 41）**<br>Proficiency Bonus +6 · Wild Shape 4 · Prepared Spells 19 · Spell Slots (9) 1 | **熟練加值：**17 級起，提升為 +6。<br><br>**荒野形態補充：**17 級起，可使用 4 次。<br><br>**施法補充：**17 級起，可準備 19 個德魯伊法術，並獲得 1 個 9 環法術位。 |
| 18 | 獸形施法 | **Beast Spells（p. 43）**<br><br>While using Wild Shape, you can cast spells in Beast form, except for any spell that has a Material component with a cost specified or that consumes its Material component. | 你可在荒野形態的野獸形態下施法。若法術的材料成分標有價格，或施法會消耗材料成分，則無法以此方式施放。 |
| 18 | 特性表補充 | **Druid Features（p. 41）**<br>Prepared Spells 20 · Spell Slots (5) 3 | **施法補充：**18 級起，可準備 20 個德魯伊法術，5 環法術位增至 3 個。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 43）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Dimensional Travel is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇次元旅行恩惠。 |
| 19 | 特性表補充 | **Druid Features（p. 41）**<br>Prepared Spells 21 · Spell Slots (6) 2 | **施法補充：**19 級起，可準備 21 個德魯伊法術，6 環法術位增至 2 個。 |
| 20 | 大德魯伊 | **Archdruid（p. 43）**<br><br>The vitality of nature constantly blooms within you, granting you the following benefits.<br><br>_Evergreen Wild Shape._ Whenever you roll Initiative and have no uses of Wild Shape left, you regain one expended use of it.<br><br>_Nature Magician._ You can convert uses of Wild Shape into a spell slot (no action required). Choose a number of your unexpended uses of Wild Shape and convert them into a single spell slot, with each use contributing 2 spell levels. For example, if you convert two uses of Wild Shape, you produce a level 4 spell slot. Once you use this benefit, you can't do so again until you finish a Long Rest.<br><br>_Longevity._ The primal magic that you wield causes you to age more slowly. For every ten years that pass, your body ages only one year. | • **常青荒野形態：**擲先攻時，若荒野形態次數已用完，恢復 1 次。<br>• **自然術者：**可消耗任選數量的荒野形態剩餘次數，合併轉換成 **1 個法術位**，環階等於消耗次數的兩倍。**不需動作**，使用後須完成長休才能再次轉換。<br>• **長壽：**每經過 10 年，你的身體只老化 1 年。 |
| 20 | 特性表補充 | **Druid Features（p. 41）**<br>Prepared Spells 22 · Spell Slots (7) 2 | **施法補充：**20 級起，可準備 22 個德魯伊法術，7 環法術位增至 2 個。 |

### 戰士

子職 **勇士**。職業特性表見 SRD 第 47 頁。[職業資料](srd/classes/fighter.yaml) · [子職資料](srd/subclasses/fighter-champion.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 兩次額外攻擊 | **Two Extra Attacks（p. 48）**<br><br>You can attack three times instead of once whenever you take the Attack action on your turn. | 你在自己的回合執行**攻擊動作**時，可以攻擊 **3 次**。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 48）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Fighter levels 6, 8, 12, 14, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 不屈 | **原特性 Level 9: Indomitable（p. 48）**<br><br>You can use this feature twice before a Long Rest starting at level 13 and three times before a Long Rest starting at level 17. | **不屈補充：**13 級起，不屈可用 2 次，長休後全部恢復。 |
| 13 | 鑽研攻擊 | **Studied Attacks（p. 48）**<br><br>You study your opponents and learn from each attack you make. If you make an attack roll against a creature and miss, you have Advantage on your next attack roll against that creature before the end of your next turn. | 對生物進行攻擊檢定卻未命中時，直到**你的下個回合結束**，你對同一生物進行的下一次攻擊檢定具有優勢。 |
| 13 | 特性表補充 | **Fighter Features（p. 47）**<br>Proficiency Bonus +5 | **熟練加值：**13 級起，提升為 +5。 |
| 14 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 48）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Fighter levels 6, 8, 12, 14, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 15 | 卓越重擊（子職） | **Superior Critical（p. 49）**<br><br>Your attack rolls with weapons and Unarmed Strikes can now score a Critical Hit on a roll of 18–20 on the d20. | 你用武器或徒手打擊進行攻擊檢定時，d20 擲出 **18 至 20** 即可造成重擊。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 48）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Fighter levels 6, 8, 12, 14, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 16 | 特性表補充 | **Fighter Features（p. 47）**<br>Weapon Mastery 6 | **武器精通補充：**16 級起，可精通 6 種武器。 |
| 17 | 動作如潮 | **原特性 Level 2: Action Surge（p. 48）**<br><br>Once you use this feature, you can't do so again until you finish a Short or Long Rest. Starting at level 17, you can use it twice before a rest but only once on a turn. | **動作如潮補充：**17 級起，動作如潮可用 2 次，**每回合最多 1 次**。短休或長休後全部恢復。 |
| 17 | 不屈 | **原特性 Level 9: Indomitable（p. 48）**<br><br>You can use this feature twice before a Long Rest starting at level 13 and three times before a Long Rest starting at level 17. | **不屈補充：**17 級起，不屈可用 3 次，長休後全部恢復。 |
| 17 | 特性表補充 | **Fighter Features（p. 47）**<br>Proficiency Bonus +6 | **熟練加值：**17 級起，提升為 +6。 |
| 18 | 屹立不倒（子職） | **Survivor（p. 49）**<br><br>You attain the pinnacle of resilience in battle, giving you these benefits.<br><br>_Defy Death._ You have Advantage on Death Saving Throws. Moreover, when you roll 18–20 on a Death Saving Throw, you gain the benefit of rolling a 20 on it.<br><br>_Heroic Rally._ At the start of each of your turns, you regain Hit Points equal to 5 plus your Constitution modifier if you are Bloodied and have at least 1 Hit Point. | • **抗拒死亡：**你的死亡豁免具有優勢。死亡豁免擲出 **18 至 20** 時，獲得擲出 20 的效果。<br>• **英勇重振：**你的每個回合開始時，若你處於受創且至少有 1 點生命值，恢復 **5 + 體質調整值**點生命值。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 48）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Combat Prowess is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇戰鬥造詣恩惠。 |
| 20 | 三次額外攻擊 | **Three Extra Attacks（p. 48）**<br><br>You can attack four times instead of once whenever you take the Attack action on your turn. | 你在自己的回合執行**攻擊動作**時，可以攻擊 **4 次**。 |

### 武僧

子職 **散打鬥士**。職業特性表見 SRD 第 50 頁。[職業資料](srd/classes/monk.yaml) · [子職資料](srd/subclasses/monk-open-hand.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 流雲步（子職） | **Fleet Step（p. 52）**<br><br>When you take a Bonus Action other than Step of the Wind, you can also use Step of the Wind immediately after that Bonus Action. | 執行疾步如風以外的**附贈**後，可立即再使用疾步如風。 |
| 11 | 特性表補充 | **Monk Features（p. 50）**<br>Martial Arts 1d10 · Focus Points 11 | **武藝補充：**11 級起，武藝骰提升為 1d10。<br><br>**聚氣凝神補充：**專注點上限提升為 11 點。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 51）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Monk levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 12 | 特性表補充 | **Monk Features（p. 50）**<br>Focus Points 12 | **聚氣凝神補充：**12 級起，專注點上限為 12 點。 |
| 13 | 撥擋萬象 | **Deflect Energy（p. 52）**<br><br>You can now use your Deflect Attacks feature against attacks that deal any damage type, not just Bludgeoning, Piercing, or Slashing. | 攻擊檢定命中你時，無論攻擊造成哪一類型的傷害，都可使用撥擋化勁。 |
| 13 | 特性表補充 | **Monk Features（p. 50）**<br>Proficiency Bonus +5 · Focus Points 13 | **熟練加值：**13 級起，提升為 +5。<br><br>**聚氣凝神補充：**專注點上限提升為 13 點。 |
| 14 | 千錘百鍊 | **Disciplined Survivor（p. 52）**<br><br>Your physical and mental discipline grant you proficiency in all saving throws.<br><br>Additionally, whenever you make a saving throw and fail, you can expend 1 Focus Point to reroll it, and you must use the new roll. | 你獲得**所有豁免**的熟練。豁免失敗時，可消耗 **1 點專注點**重擲該次豁免，且必須採用新結果。 |
| 14 | 特性表補充 | **Monk Features（p. 50）**<br>Focus Points 14 · Unarmored Movement +25 ft. | **聚氣凝神補充：**14 級起，專注點上限為 14 點。<br><br>**無甲移動補充：**速度加值提升為 25 呎。 |
| 15 | 凝神入化 | **Perfect Focus（p. 52）**<br><br>When you roll Initiative and don't use Uncanny Metabolism, you regain expended Focus Points until you have 4 if you have 3 or fewer. | **擲先攻**時，若這次未使用吐故納新且專注點剩 **3 點或更少**，恢復已消耗的專注點至 **4 點**。 |
| 15 | 特性表補充 | **Monk Features（p. 50）**<br>Focus Points 15 | **聚氣凝神補充：**15 級起，專注點上限為 15 點。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 51）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Monk levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 16 | 特性表補充 | **Monk Features（p. 50）**<br>Focus Points 16 | **聚氣凝神補充：**16 級起，專注點上限為 16 點。 |
| 17 | 震顫掌（子職） | **Quivering Palm（p. 52）**<br><br>You gain the ability to set up lethal vibrations in someone's body. When you hit a creature with an Unarmed Strike, you can expend 4 Focus Points to start these imperceptible vibrations, which last for a number of days equal to your Monk level. The vibrations are harmless unless you take an action to end them. Alternatively, when you take the Attack action on your turn, you can forgo one of the attacks to end the vibrations. To end them, you and the target must be on the same plane of existence. When you end them, the target must make a Constitution saving throw, taking 10d12 Force damage on a failed save or half as much damage on a successful one.<br><br>You can have only one creature under the effect of this feature at a time. You can end the vibrations harmlessly (no action required). | 用**徒手打擊**命中生物時，可消耗 **4 點專注點**在目標體內引發無法察覺的震動。震動本身無害，持續天數等於你的武僧等級，同一時間最多影響 1 個生物。<br><br>• **結束條件：**若你要主動結束震動，你和目標必須位於同一位面。<br>• **引發傷害：**用 1 個動作結束震動，或在自己的回合執行攻擊動作時放棄其中 1 次攻擊來結束。目標須進行體質豁免，失敗時受到 **10d12 力場傷害**，成功時傷害減半。<br>• **無害結束：**也可無害地結束震動，無須動作。 |
| 17 | 特性表補充 | **Monk Features（p. 50）**<br>Proficiency Bonus +6 · Martial Arts 1d12 · Focus Points 17 | **熟練加值：**17 級起，提升為 +6。<br><br>**武藝補充：**武藝骰提升為 1d12。<br><br>**聚氣凝神補充：**專注點上限提升為 17 點。 |
| 18 | 卓越護體 | **Superior Defense（p. 52）**<br><br>At the start of your turn, you can expend 3 Focus Points to bolster yourself against harm for 1 minute or until you have the Incapacitated condition. During that time, you have Resistance to all damage except Force damage. | **你的回合開始時**，可消耗 **3 點專注點**，獲得除力場傷害外所有傷害的抗性，持續 **1 分鐘**，若陷入失能則提前結束。 |
| 18 | 特性表補充 | **Monk Features（p. 50）**<br>Focus Points 18 · Unarmored Movement +30 ft. | **聚氣凝神補充：**18 級起，專注點上限為 18 點。<br><br>**無甲移動補充：**速度加值提升為 30 呎。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 52）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Irresistible Offense is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇勢不可擋恩惠。 |
| 19 | 特性表補充 | **Monk Features（p. 50）**<br>Focus Points 19 | **聚氣凝神補充：**19 級起，專注點上限為 19 點。 |
| 20 | 身心合一 | **Body and Mind（p. 52）**<br><br>You have developed your body and mind to new heights. Your Dexterity and Wisdom scores increase by 4, to a maximum of 25. | 你的敏捷與感知屬性值各提高 **4**，最高為 **25**。 |
| 20 | 特性表補充 | **Monk Features（p. 50）**<br>Focus Points 20 | **聚氣凝神補充：**20 級起，專注點上限為 20 點。 |

### 聖騎士

子職 **奉獻之誓**。職業特性表見 SRD 第 53 頁。[職業資料](srd/classes/paladin.yaml) · [子職資料](srd/subclasses/paladin-devotion.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 聖光打擊 | **Radiant Strikes（p. 55）**<br><br>Your strikes now carry supernatural power. When you hit a target with an attack roll using a Melee weapon or an Unarmed Strike, the target takes an extra 1d8 Radiant damage. | 用近戰武器或徒手打擊進行攻擊檢定並命中時，目標額外受到 **1d8 光耀傷害**。 |
| 11 | 聖療補充 | **原特性 Level 1: Lay On Hands（p. 53）**<br><br>Your blessed touch can heal wounds. You have a pool of healing power that replenishes when you finish a Long Rest. With that pool, you can restore a total number of Hit Points equal to five times your Paladin level. | **聖療補充：**治療能量池總量仍為「聖騎士等級 × 5」，11 級為 55 點，之後每級增加 5 點，20 級為 100 點。 |
| 11 | 特性表補充 | **Paladin Features（p. 53）**<br>Channel Divinity 3 · Prepared Spells 10 · Spell Slots (3) 3 | **引導神力補充：**11 級起，可使用 3 次。<br><br>**施法補充：**11 級起，可準備 10 個聖騎士法術，3 環法術位增至 3 個。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 55）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Paladin levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 奉獻之誓法術補充（子職） | **原特性 Level 3: Oath of Devotion Spells（p. 56）**<br><br>The magic of your oath ensures you always have certain spells ready; when you reach a Paladin level specified in the Oath of Devotion Spells table, you thereafter always have the listed spells prepared.<br><br>13 · Freedom of Movement, Guardian of Faith | **奉獻之誓法術補充：**13 級起，始終準備「行動自如」與「虔誠守衛」。 |
| 13 | 特性表補充 | **Paladin Features（p. 53）**<br>Proficiency Bonus +5 · Prepared Spells 11 · Spell Slots (4) 1 | **熟練加值：**13 級起，提升為 +5。<br><br>**施法補充：**13 級起，可準備 11 個聖騎士法術，並獲得 1 個 4 環法術位。 |
| 14 | 復原聖療 | **Restoring Touch（p. 55）**<br><br>When you use Lay On Hands on a creature, you can also remove one or more of the following conditions from the creature: Blinded, Charmed, Deafened, Frightened, Paralyzed, or Stunned. You must expend 5 Hit Points from the healing pool of Lay On Hands for each of these conditions you remove; those points don't also restore Hit Points to the creature. | 對生物使用**聖療**時，也可從它身上移除一種或多種下列狀態：失明、魅惑、耳聾、恐慌、麻痺或震懾。每移除一種，必須從治療能量池消耗 **5 點**，用於移除狀態的點數不會同時恢復生命值。 |
| 15 | 護佑斬技（子職） | **Smite of Protection（p. 57）**<br><br>Your magical smite now radiates protective energy. Whenever you cast _Divine Smite_, you and your allies have Half Cover while in your Aura of Protection. The aura has this benefit until the start of your next turn. | 施放「至聖斬」時，你和盟友在你的**守護靈氣**內具有**半掩蔽**，此好處持續到你的下回合開始。 |
| 15 | 特性表補充 | **Paladin Features（p. 53）**<br>Prepared Spells 12 · Spell Slots (4) 2 | **施法補充：**15 級起，可準備 12 個聖騎士法術，4 環法術位增至 2 個。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 55）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Paladin levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 17 | 奉獻之誓法術補充（子職） | **原特性 Level 3: Oath of Devotion Spells（p. 56）**<br><br>The magic of your oath ensures you always have certain spells ready; when you reach a Paladin level specified in the Oath of Devotion Spells table, you thereafter always have the listed spells prepared.<br><br>17 · Commune, Flame Strike | **奉獻之誓法術補充：**17 級起，始終準備「通神術」與「焰擊術」。 |
| 17 | 特性表補充 | **Paladin Features（p. 53）**<br>Proficiency Bonus +6 · Prepared Spells 14 · Spell Slots (4) 3 · Spell Slots (5) 1 | **熟練加值：**17 級起，提升為 +6。<br><br>**施法補充：**17 級起，可準備 14 個聖騎士法術，4 環法術位增至 3 個，並獲得 1 個 5 環法術位。 |
| 18 | 靈氣擴張 | **Aura Expansion（p. 55）**<br><br>Your Aura of Protection is now a 30-foot Emanation. | 你的守護靈氣擴大為以你為起點的 **30 呎發散區域**。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 55）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Truesight is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇真實視覺恩惠。 |
| 19 | 特性表補充 | **Paladin Features（p. 53）**<br>Prepared Spells 15 · Spell Slots (5) 2 | **施法補充：**19 級起，可準備 15 個聖騎士法術，5 環法術位增至 2 個。 |
| 20 | 聖潔光輪（子職） | **Holy Nimbus（p. 57）**<br><br>As a Bonus Action, you can imbue your Aura of Protection with holy power, granting the benefits below for 10 minutes or until you end them (no action required). Once you use this feature, you can't use it again until you finish a Long Rest. You can also restore your use of it by expending a level 5 spell slot (no action required).<br><br>_Holy Ward._ You have Advantage on any saving throw you are forced to make by a Fiend or an Undead.<br><br>_Radiant Damage._ Whenever an enemy starts its turn in the aura, that creature takes Radiant damage equal to your Charisma modifier plus your Proficiency Bonus.<br><br>_Sunlight._ The aura is filled with Bright Light that is sunlight. | 你可用**附贈動作**強化守護靈氣，獲得下列效果，持續 **10 分鐘**。你可提前結束，無需動作。<br><br>• **聖潔守護：**邪魔或不死生物迫使你進行的豁免具有優勢。<br>• **光耀傷害：**敵人在靈氣內開始其回合時，受到等同「魅力調整值 + 熟練加值」的光耀傷害。<br>• **陽光：**靈氣內充滿明亮光照，這道光是陽光。<br>• **使用次數：**可使用 1 次，長休後恢復。也可消耗 1 個 **5 環法術位**恢復這次使用，無需動作。 |

### 遊俠

子職 **獵人**。職業特性表見 SRD 第 58 頁。[職業資料](srd/classes/ranger.yaml) · [子職資料](srd/subclasses/ranger-hunter.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 卓越狩獵目標（子職） | **Superior Hunter's Prey（p. 61）**<br><br>Once per turn when you deal damage to a creature marked by your _Hunter's Mark_, you can also deal that spell's extra damage to a different creature that you can see within 30 feet of the first creature. | **每回合 1 次**，你對被自己「獵人印記」標記的生物造成傷害時，可再對另一個你看得見、且在該生物 30 呎內的生物造成該法術的額外傷害。 |
| 11 | 特性表補充 | **Ranger Features（p. 58）**<br>Prepared Spells 10 · Spell Slots (3) 3 | **施法補充：**11 級起，可準備 10 個遊俠法術，3 環法術位增至 3 個。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 59）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Ranger levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 頑強追獵 | **Relentless Hunter（p. 59）**<br><br>Taking damage can't break your Concentration on _Hunter's Mark_. | 受到傷害不會中斷你對「獵人印記」的專注。 |
| 13 | 特性表補充 | **Ranger Features（p. 58）**<br>Proficiency Bonus +5 · Favored Enemy 5 · Prepared Spells 11 · Spell Slots (4) 1 | **熟練加值：**13 級起，提升為 +5。<br><br>**宿敵補充：**13 級起，可不消耗法術位施放「獵人印記」5 次。<br><br>**施法補充：**13 級起，可準備 11 個遊俠法術，並獲得 1 個 4 環法術位。 |
| 14 | 自然帷幕 | **Nature's Veil（p. 59）**<br><br>You invoke spirits of nature to magically hide yourself. As a Bonus Action, you can give yourself the Invisible condition until the end of your next turn. You can use this feature a number of times equal to your Wisdom modifier (minimum of once), and you regain all expended uses when you finish a Long Rest. | 你可用**附贈動作**進入隱形狀態，持續到你的下回合結束。<br><br>• **使用次數：**等同你的感知調整值（至少 1 次），**長休後全部恢復**。 |
| 15 | 卓越狩獵防禦（子職） | **Superior Hunter's Defense（p. 61）**<br><br>When you take damage, you can take a Reaction to give yourself Resistance to that damage and any other damage of the same type until the end of the current turn. | 受到傷害時，可用**反應**使自己對這次傷害及其他同類型的傷害具有抗性，持續到**當前回合結束**。 |
| 15 | 特性表補充 | **Ranger Features（p. 58）**<br>Prepared Spells 12 · Spell Slots (4) 2 | **施法補充：**15 級起，可準備 12 個遊俠法術，4 環法術位增至 2 個。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 59）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Ranger levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 17 | 精準追獵 | **Precise Hunter（p. 59）**<br><br>You have Advantage on attack rolls against the creature currently marked by your _Hunter's Mark_. | 你對目前被自己「獵人印記」標記的生物進行攻擊檢定時，具有優勢。 |
| 17 | 特性表補充 | **Ranger Features（p. 58）**<br>Proficiency Bonus +6 · Favored Enemy 6 · Prepared Spells 14 · Spell Slots (4) 3 · Spell Slots (5) 1 | **熟練加值：**17 級起，提升為 +6。<br><br>**宿敵補充：**17 級起，可不消耗法術位施放「獵人印記」6 次。<br><br>**施法補充：**17 級起，可準備 14 個遊俠法術，4 環法術位增至 3 個，並獲得 1 個 5 環法術位。 |
| 18 | 野性知覺 | **Feral Senses（p. 59）**<br><br>Your connection to the forces of nature grants you Blindsight with a range of 30 feet. | 你獲得範圍 **30 呎**的盲視。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 59）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Dimensional Travel is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇次元旅行恩惠。 |
| 19 | 特性表補充 | **Ranger Features（p. 58）**<br>Prepared Spells 15 · Spell Slots (5) 2 | **施法補充：**19 級起，可準備 15 個遊俠法術，5 環法術位增至 2 個。 |
| 20 | 宿敵剋星 | **Foe Slayer（p. 59）**<br><br>The damage die of your _Hunter's Mark_ is a d10 rather than a d6. | 你的「獵人印記」傷害骰由 **1d6 提升為 1d10**。 |

### 盜賊

子職 **妙手**。職業特性表見 SRD 第 62 頁。[職業資料](srd/classes/rogue.yaml) · [子職資料](srd/subclasses/rogue-thief.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 強化靈巧打擊 | **Improved Cunning Strike（p. 63）**<br><br>You can use up to two Cunning Strike effects when you deal Sneak Attack damage, paying the die cost for each effect.<br><br>**原特性 Level 5: Cunning Strike（p. 63）**<br>You remove the die before rolling, and the effect occurs immediately after the attack's damage is dealt. | 造成偷襲傷害時，最多可套用 **2 個**靈巧打擊效果。擲傷害骰前扣除每個效果所需的偷襲傷害骰，效果在這次攻擊造成傷害後立即發生。 |
| 11 | 特性表補充 | **Rogue Features（p. 62）**<br>Sneak Attack 6d6 | **偷襲補充：**11 級起，偷襲傷害提升為 6d6。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 63）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Rogue levels 8, 10, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 物盡其用（子職） | **Use Magic Device（p. 64）**<br><br>You've learned how to maximize use of magic items, granting you the following benefits.<br><br>_Attunement._ You can attune to up to four magic items at once.<br><br>_Charges._ Whenever you use a magic item property that expends charges, roll 1d6. On a roll of 6, you use the property without expending the charges.<br><br>_Scrolls._ You can use any _Spell Scroll_, using Intelligence as your spellcasting ability for the spell. If the spell is a cantrip or a level 1 spell, you can cast it reliably. If the scroll contains a higher-level spell, you must first succeed on an Intelligence (Arcana) check (DC 10 plus the spell's level). On a successful check, you cast the spell from the scroll. On a failed check, the scroll disintegrates. | • **同調：**可同時與最多 4 件魔法物品同調。<br>• **充能：**每當使用魔法物品中會消耗充能的特性時，擲 1d6。擲出 6 時，照常使用該特性，無須消耗充能。<br>• **卷軸：**可使用任何法術卷軸，並以智力作為卷軸上法術的施法屬性。戲法和 1 環法術可直接施放。2 環或更高的法術須先做智力（奧祕）檢定，DC＝10＋法術環階。成功則從卷軸施放該法術，失敗則卷軸瓦解。 |
| 13 | 特性表補充 | **Rogue Features（p. 62）**<br>Proficiency Bonus +5 · Sneak Attack 7d6 | **偷襲補充：**13 級起，偷襲傷害提升為 7d6。<br><br>**熟練加值：**13 級起提升為 +5。 |
| 14 | 詭詐打擊 | **Devious Strikes（p. 63）**<br><br>You've practiced new ways to use your Sneak Attack deviously. The following effects are now among your Cunning Strike options.<br><br>_Daze (Cost: 2d6)._ The target must succeed on a Constitution saving throw, or on its next turn, it can do only one of the following: move or take an action or a Bonus Action.<br><br>_Knock Out (Cost: 6d6)._ The target must succeed on a Constitution saving throw, or it has the Unconscious condition for 1 minute or until it takes any damage. The Unconscious target repeats the save at the end of each of its turns, ending the effect on itself on a success.<br><br>_Obscure (Cost: 3d6)._ The target must succeed on a Dexterity saving throw, or it has the Blinded condition until the end of its next turn.<br><br>**原特性 Level 5: Cunning Strike（p. 63）**<br>If a Cunning Strike effect requires a saving throw, the DC equals 8 plus your Dexterity modifier and Proficiency Bonus. | 你的靈巧打擊新增下列選項，豁免 DC 為 **8＋熟練加值＋敏捷調整值**。<br><br>• **恍神（消耗 2d6）：**目標進行體質豁免。失敗時，它在自己的下個回合只能移動、執行 1 個動作或執行 1 個附贈動作，三者擇一。<br>• **悶棍（消耗 6d6）：**目標進行體質豁免。失敗時陷入昏迷，持續 1 分鐘。它在自己的每個回合結束時重做豁免，成功即結束。受到任何傷害也會立即結束此效果。<br>• **障目（消耗 3d6）：**目標進行敏捷豁免。失敗時陷入失明，直到它的下個回合結束。 |
| 15 | 滑溜心智 | **Slippery Mind（p. 63）**<br><br>Your cunning mind is exceptionally difficult to control. You gain proficiency in Wisdom and Charisma saving throws. | 獲得**感知豁免**與**魅力豁免**的熟練。 |
| 15 | 特性表補充 | **Rogue Features（p. 62）**<br>Sneak Attack 8d6 | **偷襲補充：**15 級起，偷襲傷害提升為 8d6。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 63）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Rogue levels 8, 10, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 17 | 眼明手快（子職） | **Thief's Reflexes（p. 64）**<br><br>You are adept at laying ambushes and quickly escaping danger. You can take two turns during the first round of any combat. You take your first turn at your normal Initiative and your second turn at your Initiative minus 10. | 每場戰鬥的**第一輪**，你可進行 2 個回合。第一個回合在原本的先攻順位，第二個回合在你的先攻減 10 的順位。 |
| 17 | 特性表補充 | **Rogue Features（p. 62）**<br>Proficiency Bonus +6 · Sneak Attack 9d6 | **偷襲補充：**17 級起，偷襲傷害提升為 9d6。<br><br>**熟練加值：**17 級起提升為 +6。 |
| 18 | 飄忽不定 | **Elusive（p. 63）**<br><br>You're so evasive that attackers rarely gain the upper hand against you. No attack roll can have Advantage against you unless you have the Incapacitated condition. | 除非你陷入失能，否則任何對你的攻擊檢定都無法具有優勢。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 63）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of the Night Spirit is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇暗夜精魂恩惠。 |
| 19 | 特性表補充 | **Rogue Features（p. 62）**<br>Sneak Attack 10d6 | **偷襲補充：**19 級起，偷襲傷害提升為 10d6。 |
| 20 | 逢凶化吉 | **Stroke of Luck（p. 63）**<br><br>You have a marvelous knack for succeeding when you need to. If you fail a D20 Test, you can turn the roll into a 20.<br><br>Once you use this feature, you can't use it again until you finish a Short or Long Rest. | **D20 檢定失敗**時，可把這次 d20 擲骰結果改成 20。<br><br>• **使用次數：**1 次，短休或長休後恢復。 |

### 術士

子職 **龍族術法**。職業特性表見 SRD 第 65 頁。[職業資料](srd/classes/sorcerer.yaml) · [子職資料](srd/subclasses/sorcerer-draconic.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 11 · Prepared Spells 16 · Spell Slots (6) 1 | **魔力泉湧補充：**11 級起，術法點上限提升為 11 點。<br><br>**施法補充：**準備法術增至 16 個，獲得 1 個 6 環法術位。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 66）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Sorcerer levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 12 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 12 | **魔力泉湧補充：**12 級起，術法點上限提升為 12 點。 |
| 13 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Proficiency Bonus +5 · Sorcery Points 13 · Prepared Spells 17 · Spell Slots (7) 1 | **魔力泉湧補充：**13 級起，術法點上限提升為 13 點。<br><br>**施法補充：**準備法術增至 17 個，獲得 1 個 7 環法術位。<br><br>**熟練加值：**13 級起提升為 +5。 |
| 14 | 龍族之翼（子職） | **Dragon Wings（p. 70）**<br><br>As a Bonus Action, you can cause draconic wings to appear on your back. The wings last for 1 hour or until you dismiss them (no action required). For the duration, you have a Fly Speed of 60 feet.<br><br>Once you use this feature, you can't use it again until you finish a Long Rest unless you spend 3 Sorcery Points (no action required) to restore your use of it. | 以**附贈**展開龍翼，獲得 **60 呎飛行速度**，持續 1 小時。你可提早解除龍翼，無須動作。<br><br>• **使用次數：**1 次，長休後恢復。也可消耗 3 點術法點恢復這次使用，無須動作。 |
| 14 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 14 | **魔力泉湧補充：**14 級起，術法點上限提升為 14 點。 |
| 15 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 15 · Prepared Spells 18 · Spell Slots (8) 1 | **魔力泉湧補充：**15 級起，術法點上限提升為 15 點。<br><br>**施法補充：**準備法術增至 18 個，獲得 1 個 8 環法術位。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 66）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Sorcerer levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 16 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 16 | **魔力泉湧補充：**16 級起，術法點上限提升為 16 點。 |
| 17 | 超魔法 | **原特性 Level 2: Metamagic（p. 66）**<br><br>Whenever you gain a Sorcerer level, you can replace one of your Metamagic options with one you don't know. You gain two more options at Sorcerer level 10 and two more at Sorcerer level 17. | 再選擇 2 個超魔法選項（共 6 個）。完整內容請見「超魔」頁籤的「超魔法選項」。 |
| 17 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Proficiency Bonus +6 · Sorcery Points 17 · Prepared Spells 19 · Spell Slots (9) 1 | **魔力泉湧補充：**17 級起，術法點上限提升為 17 點。<br><br>**施法補充：**準備法術增至 19 個，獲得 1 個 9 環法術位。<br><br>**熟練加值：**17 級起提升為 +6。 |
| 18 | 與龍同行（子職） | **Dragon Companion（p. 70）**<br><br>You can cast _Summon Dragon_ without a Material component. You can also cast it once without a spell slot, and you regain the ability to cast it in this way when you finish a Long Rest.<br><br>Whenever you start casting the spell, you can modify it so that it doesn't require Concentration. If you do so, the spell's duration becomes 1 minute for that casting. | 施放「龍族召喚術」時，無須材料成分。<br><br>• **免費施放：**可不消耗法術位施放 1 次，長休後恢復此用法。<br>• **免專注：**每當開始施放此法術時，可讓這次施放無須專注，持續時間改為 1 分鐘。 |
| 18 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 18 · Prepared Spells 20 · Spell Slots (5) 3 | **魔力泉湧補充：**18 級起，術法點上限提升為 18 點。<br><br>**施法補充：**準備法術增至 20 個，5 環法術位增至 3 個。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 66）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Dimensional Travel is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇次元旅行恩惠。 |
| 19 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 19 · Prepared Spells 21 · Spell Slots (6) 2 | **魔力泉湧補充：**19 級起，術法點上限提升為 19 點。<br><br>**施法補充：**準備法術增至 21 個，6 環法術位增至 2 個。 |
| 20 | 奧術昇華 | **Arcane Apotheosis（p. 66）**<br><br>While your Innate Sorcery feature is active, you can use one Metamagic option on each of your turns without spending Sorcery Points on it. | **天生術法生效期間**，在你自己的每個回合，可使用 1 個超魔法選項而無須為該選項消耗術法點。 |
| 20 | 特性表補充 | **Sorcerer Features（p. 65）**<br>Sorcery Points 20 · Prepared Spells 22 · Spell Slots (7) 2 | **魔力泉湧補充：**20 級起，術法點上限提升為 20 點。<br><br>**施法補充：**準備法術增至 22 個，7 環法術位增至 2 個。 |

### 契術師

子職 **邪魔宗主**。職業特性表見 SRD 第 71 頁。[職業資料](srd/classes/warlock.yaml) · [子職資料](srd/subclasses/warlock-fiend.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 幽玄祕傳 | **Mystic Arcanum（p. 72）**<br><br>Your patron grants you a magical secret called an arcanum. Choose one level 6 Warlock spell as this arcanum.<br><br>You can cast your arcanum spell once without expending a spell slot, and you must finish a Long Rest before you can cast it in this way again.<br><br>As shown in the Warlock Features table, you gain another Warlock spell of your choice that can be cast in this way when you reach Warlock levels 13 (level 7 spell), 15 (level 8 spell), and 17 (level 9 spell). You regain all uses of your Mystic Arcanum when you finish a Long Rest.<br><br>Whenever you gain a Warlock level, you can replace one of your arcanum spells with another Warlock spell of the same level. | 選擇 1 個 **6 環契術師法術**作為祕傳。<br><br>• **施放與恢復：**每個祕傳法術各可不消耗法術位施放 1 次，長休後恢復所有已消耗的祕傳次數。<br>• **升級替換：**每當你提升一個契術師等級，可將 1 個祕傳法術換成另一個同環階的契術師法術。 |
| 11 | 祕法回流補充 | **原特性 Level 2: Magical Cunning（p. 72）**<br><br>You can perform an esoteric rite for 1 minute. At the end of it, you regain expended Pact Magic spell slots but no more than a number equal to half your maximum (round up). Once you use this feature, you can't do so again until you finish a Long Rest. | **祕法回流補充：**11 級起，祕法回流最多恢復 2 個已消耗的契約魔法法術位。17 級增為 4 個法術位時，恢復上限仍為 2 個。20 級改用魔能大成的恢復量。 |
| 11 | 特性表補充 | **Warlock Features（p. 71）**<br>Prepared Spells 11 · Spell Slots 3 | **契約魔法補充：**11 級起，準備法術增至 11 個，5 環法術位增至 3 個。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 72）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Warlock levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 12 | 饕餮魔刃（魔能祈喚） | **Devouring Blade（p. 72）**<br><br>_Prerequisite: Level 12+ Warlock, Thirsting Blade Invocation_<br><br>The Extra Attack of your Thirsting Blade invocation confers two extra attacks rather than one. | **先決條件：**契術師 12 級以上，且已擁有「饑渴魔刃」祈喚。<br><br>「饑渴魔刃」給予的額外攻擊從 1 次增為 2 次。 |
| 12 | 特性表補充 | **Warlock Features（p. 71）**<br>Eldritch Invocations 8 | **魔能祈喚補充：**12 級起，可選 8 個魔能祈喚。 |
| 13 | 幽玄祕傳 | **原特性 Level 11: Mystic Arcanum（p. 72）**<br><br>As shown in the Warlock Features table, you gain another Warlock spell of your choice that can be cast in this way when you reach Warlock levels 13 (level 7 spell), 15 (level 8 spell), and 17 (level 9 spell). You regain all uses of your Mystic Arcanum when you finish a Long Rest. | 再選 1 個 **7 環契術師法術**作為祕傳，施放、恢復與替換沿用 11 級的「幽玄祕傳」。 |
| 13 | 特性表補充 | **Warlock Features（p. 71）**<br>Proficiency Bonus +5 · Prepared Spells 12 | **熟練加值補充：**13 級起，熟練加值提升為 +5。<br><br>**契約魔法補充：**13 級起，準備法術增至 12 個。 |
| 14 | 打入地獄（子職） | **Hurl Through Hell（p. 76）**<br><br>Once per turn when you hit a creature with an attack roll, you can try to instantly transport the target through the Lower Planes. The target must succeed on a Charisma saving throw against your spell save DC, or the target disappears and hurtles through a nightmare landscape. The target takes 8d10 Psychic damage if it isn't a Fiend, and it has the Incapacitated condition until the end of your next turn, when it returns to the space it previously occupied or the nearest unoccupied space.<br><br>Once you use this feature, you can't use it again until you finish a Long Rest unless you expend a Pact Magic spell slot (no action required) to restore your use of it. | **每回合一次**，以攻擊檢定命中生物時，可使它進行魅力豁免（DC 等於你的法術豁免 DC）。<br><br>• **豁免失敗：**目標消失並立即被傳送穿越下層位面，陷入失能直到你下回合結束。目標若非邪魔，另受 **8d10 心靈傷害**。在你下回合結束時，目標回到原本的空間或最近的未被佔據空間。<br>• **使用次數：**使用後須完成長休才能再次使用，也可消耗 1 個契約魔法法術位恢復使用次數（無須動作）。 |
| 15 | 幽玄祕傳 | **原特性 Level 11: Mystic Arcanum（p. 72）**<br><br>As shown in the Warlock Features table, you gain another Warlock spell of your choice that can be cast in this way when you reach Warlock levels 13 (level 7 spell), 15 (level 8 spell), and 17 (level 9 spell). You regain all uses of your Mystic Arcanum when you finish a Long Rest. | 再選 1 個 **8 環契術師法術**作為祕傳，施放、恢復與替換沿用 11 級的「幽玄祕傳」。 |
| 15 | 洞幽燭微（魔能祈喚） | **Witch Sight（p. 74）**<br><br>_Prerequisite: Level 15+ Warlock_<br><br>You have Truesight with a range of 30 feet. | **先決條件：**契術師 15 級以上。<br><br>你獲得 **30 呎真實視覺**。 |
| 15 | 特性表補充 | **Warlock Features（p. 71）**<br>Eldritch Invocations 9 · Prepared Spells 13 | **魔能祈喚補充：**15 級起，可選 9 個魔能祈喚。<br><br>**契約魔法補充：**15 級起，準備法術增至 13 個。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 72）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Warlock levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 17 | 幽玄祕傳 | **原特性 Level 11: Mystic Arcanum（p. 72）**<br><br>As shown in the Warlock Features table, you gain another Warlock spell of your choice that can be cast in this way when you reach Warlock levels 13 (level 7 spell), 15 (level 8 spell), and 17 (level 9 spell). You regain all uses of your Mystic Arcanum when you finish a Long Rest. | 再選 1 個 **9 環契術師法術**作為祕傳，施放、恢復與替換沿用 11 級的「幽玄祕傳」。 |
| 17 | 特性表補充 | **Warlock Features（p. 71）**<br>Proficiency Bonus +6 · Prepared Spells 14 · Spell Slots 4 | **熟練加值補充：**17 級起，熟練加值提升為 +6。<br><br>**契約魔法補充：**17 級起，準備法術增至 14 個，5 環法術位增至 4 個。 |
| 18 | 特性表補充 | **Warlock Features（p. 71）**<br>Eldritch Invocations 10 | **魔能祈喚補充：**18 級起，可選 10 個魔能祈喚。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 72）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Fate is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇命運恩惠。 |
| 19 | 特性表補充 | **Warlock Features（p. 71）**<br>Prepared Spells 15 | **契約魔法補充：**19 級起，準備法術增至 15 個。 |
| 20 | 魔能大成 | **Eldritch Master（p. 72）**<br><br>When you use your Magical Cunning feature, you regain all your expended Pact Magic spell slots. | 使用「祕法回流」時，恢復**所有已消耗的契約魔法法術位**。 |

### 法師

子職 **塑能師**。職業特性表見 SRD 第 77 頁。[職業資料](srd/classes/wizard.yaml) · [子職資料](srd/subclasses/wizard-evoker.yaml)

| 等級 | 特性 | SRD 5.2.1 英文原文 | 網站版 |
| ---: | --- | --- | --- |
| 11 | 法術書補充 | **原特性 Level 1: Spellcasting（p. 78）**<br><br>Whenever you gain a Wizard level after 1, add two Wizard spells of your choice to your spellbook. Each of these spells must be of a level for which you have spell slots, as shown in the Wizard Features table. The spells are the culmination of arcane research you do regularly. | **法術書補充：**法師 1 級後，每提升 1 個法師等級，選擇 2 個你有對應環階法術位的法師法術加入法術書。 |
| 11 | 奧術回想補充 | **原特性 Level 1: Arcane Recovery（p. 78）**<br><br>You can regain some of your magical energy by studying your spellbook. When you finish a Short Rest, you can choose expended spell slots to recover. The spell slots can have a combined level equal to no more than half your Wizard level (round up), and none of the slots can be level 6 or higher. For example, if you're a level 4 Wizard, you can recover up to two levels' worth of spell slots, regaining either one level 2 spell slot or two level 1 spell slots.<br><br>Once you use this feature, you can't do so again until you finish a Long Rest. | **奧術回想補充：**11–12 級的法術位恢復總環階上限為 6，13–14 級為 7，15–16 級為 8，17–18 級為 9，19–20 級為 10。可恢復的法術位仍限 **1–5 環**。 |
| 11 | 塑能學者補充（子職） | **原特性 Level 3: Evocation Savant（p. 82）**<br><br>In addition, whenever you gain access to a new level of spell slots in this class, you can add one Wizard spell from the Evocation school to your spellbook for free. The chosen spell must be of a level for which you have spell slots. | **塑能學者補充：**法師在 11、13、15、17 級分別首次獲得 6、7、8、9 環法術位時，各可免費將 1 個塑能學派法師法術加入法術書，須是你有法術位的環階。 |
| 11 | 特性表補充 | **Wizard Features（p. 77）**<br>Prepared Spells 16 · Spell Slots (6) 1 | **施法補充：**11 級起，準備法術增至 16 個，獲得 1 個 6 環法術位。 |
| 12 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 79）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Wizard levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 13 | 特性表補充 | **Wizard Features（p. 77）**<br>Proficiency Bonus +5 · Prepared Spells 17 · Spell Slots (7) 1 | **熟練加值補充：**13 級起，熟練加值提升為 +5。<br><br>**施法補充：**13 級起，準備法術增至 17 個，獲得 1 個 7 環法術位。 |
| 14 | 雷霆萬鈞（子職） | **Overchannel（p. 82）**<br><br>You can increase the power of your spells. When you cast a Wizard spell with a spell slot of levels 1–5 that deals damage, you can deal maximum damage with that spell on the turn you cast it.<br><br>The first time you do so, you suffer no adverse effect. If you use this feature again before you finish a Long Rest, you take 2d12 Necrotic damage for each level of the spell slot immediately after you cast it. This damage ignores Resistance and Immunity.<br><br>Each time you use this feature again before finishing a Long Rest, the Necrotic damage per spell level increases by 1d12. | 用 **1–5 環法術位**施放會造成傷害的**法師法術**時，可讓該法術在**施法當回合**造成最大傷害。<br><br>• **首次使用：**沒有副作用，長休後重新計算使用次數。<br>• **長休前再次使用：**第 2 次使用時，施法後立即受到黯蝕傷害，所用法術位每環 **2d12**。完成長休前每再使用 1 次，每環傷害增加 **1d12**。這項黯蝕傷害無視抗性與免疫。 |
| 14 | 特性表補充 | **Wizard Features（p. 77）**<br>Prepared Spells 18 | **施法補充：**14 級起，準備法術增至 18 個。 |
| 15 | 特性表補充 | **Wizard Features（p. 77）**<br>Prepared Spells 19 · Spell Slots (8) 1 | **施法補充：**15 級起，準備法術增至 19 個，獲得 1 個 8 環法術位。 |
| 16 | 屬性值提升 | **原特性 Level 4: Ability Score Improvement（p. 79）**<br><br>You gain the Ability Score Improvement feat (see "Feats") or another feat of your choice for which you qualify. You gain this feature again at Wizard levels 8, 12, and 16. | 選擇 1 個符合條件的專長，也可以選擇「屬性值提升」。 |
| 16 | 特性表補充 | **Wizard Features（p. 77）**<br>Prepared Spells 21 | **施法補充：**16 級起，準備法術增至 21 個。 |
| 17 | 特性表補充 | **Wizard Features（p. 77）**<br>Proficiency Bonus +6 · Prepared Spells 22 · Spell Slots (9) 1 | **熟練加值補充：**17 級起，熟練加值提升為 +6。<br><br>**施法補充：**17 級起，準備法術增至 22 個，獲得 1 個 9 環法術位。 |
| 18 | 爐火純青 | **Spell Mastery（p. 79）**<br><br>You have achieved such mastery over certain spells that you can cast them at will. Choose a level 1 and a level 2 spell in your spellbook that have a casting time of an action. You always have those spells prepared, and you can cast them at their lowest level without expending a spell slot. To cast either spell at a higher level, you must expend a spell slot.<br><br>Whenever you finish a Long Rest, you can study your spellbook and replace one of those spells with an eligible spell of the same level from the book. | 從法術書選擇 1 個 1 環和 1 個 2 環法術，施法時間都須為 **1 個動作**。你**始終準備**這 2 個法術。<br><br>• **施放：**可以原環階隨意施放，無須消耗法術位。要升環施放，須消耗法術位。<br>• **替換：**每次長休後，可研讀法術書，將其中 1 個換成書中另一個同環階、施法時間為 1 個動作的法術。 |
| 18 | 特性表補充 | **Wizard Features（p. 77）**<br>Prepared Spells 23 · Spell Slots (5) 3 | **施法補充：**18 級起，準備法術增至 23 個，5 環法術位增至 3 個。 |
| 19 | 傳奇恩惠 | **Epic Boon（p. 79）**<br><br>You gain an Epic Boon feat (see "Feats") or another feat of your choice for which you qualify. Boon of Spell Recall is recommended. | 選擇 1 個傳奇恩惠專長，或另選 1 個你符合條件的專長。建議選擇法術回憶恩惠。 |
| 19 | 特性表補充 | **Wizard Features（p. 77）**<br>Prepared Spells 24 · Spell Slots (6) 2 | **施法補充：**19 級起，準備法術增至 24 個，6 環法術位增至 2 個。 |
| 20 | 成名法術 | **Signature Spells（p. 79）**<br><br>Choose two level 3 spells in your spellbook as your signature spells. You always have these spells prepared, and you can cast each of them once at level 3 without expending a spell slot. When you do so, you can't cast them in this way again until you finish a Short or Long Rest. To cast either spell at a higher level, you must expend a spell slot. | 從法術書選擇 2 個 3 環法術作為成名法術。你**始終準備**這 2 個法術。<br><br>• **施放：**每個成名法術各可不消耗法術位以 3 環施放 1 次。要升環施放，須消耗法術位。<br>• **恢復：**短休或長休後，恢復已消耗的免費施放次數。 |
| 20 | 特性表補充 | **Wizard Features（p. 77）**<br>Prepared Spells 25 · Spell Slots (7) 2 | **施法補充：**20 級起，準備法術增至 25 個，7 環法術位增至 2 個。 |

## 原文核對備註

- 狂戰士道途 3 級「狂怒」的既有網站文案寫「可造成」額外傷害，SRD 第 30 頁在觸發條件成立時直接給予傷害。16 級補充只更新骰數。[狂戰士道途資料](srd/subclasses/barbarian-berserker.yaml)
- 大地結社 6 級「自然恢復」的既有網站文案寫「環階總和等於」等級之半進位，SRD 第 46 頁與專案譯文都允許總和低於這個上限。這個差異屬於既有 6 級條文。[大地結社職業資料](srd/subclasses/druid-land.yaml)
- 盜賊 5 級「靈巧打擊」的既有網站文案省略骰數與傷害的結算順序。11 級「強化靈巧打擊」在本稿依 SRD 第 63 頁一併重申該順序。[盜賊職業資料](srd/classes/rogue.yaml)

## 來源與授權

英文原文取自 Wizards of the Coast LLC 的《System Reference Document 5.2.1》。右欄是依 twD20 既有譯名整理的繁中改寫。SRD 採用 CC BY 4.0。[官方 SRD](https://www.dndbeyond.com/srd) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [專案授權說明](../README.md#srd-attribution)
