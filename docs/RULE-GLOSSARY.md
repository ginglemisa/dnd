# twD20 規則翻譯術語表

採台灣繁體，優先沿用[同類內容](../content/README.md#檔案位置)的站內譯名。依正文、跑團速查或介面的用途調整句子，數字、觸發時機、適用對象及擲骰種類須與原文一致。新詞仍需定案時，在翻譯稿附英文、暫譯和原句。

常用對照見[技能](../tools/bestiary/srd-convert.js)、[動作](../content/srd/rules/actions.yaml)、[狀態](../content/srd/rules/conditions.yaml)、[傷害與專長分類](../character-rules.js)、[魔法學派](../tools/spell-content/site-data.js)、[生物類型](../content/srd/bestiary/_shared.yaml)及[武器](../content/srd/equipment/weapons.yaml)。下列保留正文、介面與不同語境間的取捨。

## 檢定與角色

| 原文 | 正文用語與例外 |
| --- | --- |
| Ability Score / Ability Modifier | 屬性值／屬性調整值，例如力量值、力量調整值。 |
| D20 Test | D20 檢定，含屬性檢定、攻擊檢定與豁免。 |
| Ability Check / Saving Throw | 「感知（察覺）檢定」「進行敏捷豁免」。難度可寫「DC 15」。 |
| Attack Roll / Damage Roll | 攻擊檢定／傷害擲骰。跑團結算與擲骰紀錄擲 d20 時一律寫「命中檢定」，例如「近戰武器命中檢定」「徒手命中檢定」，不寫「近戰武器攻擊」（使用者決定）。規則說明仍用「攻擊檢定」。 |
| Proficiency / Proficiency Bonus / Expertise | 熟練／熟練加值／專精。清單可用「熟練項」。 |
| Survival / Medicine / Persuasion | 沿用角色卡的求生／醫藥／遊說。舊提示另見生存／醫學／說服。 |
| Passive Perception | 被動察覺。 |
| Heroic Inspiration / Bardic Inspiration | 英雄激勵／吟遊詩人激勵。 |
| Character Level / Class Level | 兼職時分清角色總等級與個別職業等級。 |
| Species / Race | 均用種族。Species Trait 為種族特質。 |
| General Feat / Ability Score Improvement | 通用專長／屬性值提升。 |
| DM / GM | 規則正文均用 DM。 |

## 回合與動作

- Turn 用「回合」，round 用「輪」。分清「每回合一次」「每輪一次」「在你的每個回合中一次」。the first time on a turn 寫「在一個回合中第一次」。
- Attack action 是「攻擊動作」，一次 attack 為「一次攻擊」。Multiattack 為「多重攻擊」，Extra Attack 為「額外攻擊」。
- Bonus Action、Reaction、Unarmed Strike 正文用「附贈動作」「反應動作」「徒手打擊」，跑團可簡稱「附贈」「反應」「徒手」。
- Search 正文用「搜尋動作」，既有按鈕用「搜索」。Utilize 用「使用動作」，《加速術》分別沿用 SRD 版的「使用物體動作」與網站版的「使用物件動作」。
- Movement 表示過程時用「移動」，可花費或剩餘的距離用「移動力」。Speed 為「速度」。Reach 為「觸及」，武器的 Normal Range／Long Range 為「常規射程／最大射程」。
- Cover 用「掩蔽」，依程度寫半掩蔽、四分之三掩蔽、全掩蔽。光線、霧等造成的 Obscured 用輕度／重度遮蔽。Emanation 為「發散區域」。

## 生命值、狀態與物品

- Armor Class 可先寫「護甲等級（AC）」。Temporary Hit Points 為「臨時生命值」，跑團速查可簡稱「臨時生命」。Hit Dice 用「生命骰」。
- Stable／Stabilize 分別用「傷勢穩定／穩定傷勢」。Bloodied 用「受創」。has the X condition 用「處於 X 狀態」，gains the X condition 用「陷入 X 狀態」。
- Resistance／Immunity／Vulnerability 用「抗性／免疫／易傷」。指明對傷害、狀態或效果免疫。Poison damage 是毒素傷害，Poisoned 是中毒狀態。
- Stat Block 譯「數據塊」，介面稱「資料卡」。Creature／Object 譯「生物／物體」，跑團提示也用「物件」。unattended 譯「未被穿戴或攜帶」。
- Armor Training 用「護甲訓練」。Weapon Property、Weapon Mastery、Mastery Property 分別用「武器屬性」「武器精通」「精通屬性」。Charge 用「充能」，例如「消耗 1 次充能」。

## 施法與法術

- Spell Level／Slot Level 分清法術環階與法術位環階。Cast using a higher-level spell slot 用「使用更高環階的法術位施放」，網站摘要可用「升環施法」。
- Spell Save DC 用「法術豁免 DC」，欄位也用「豁免難度」。Spell Attack Modifier 用「法術攻擊調整值」，介面亦見「命中加值」「法術攻擊加值」。
- Verbal／Somatic／Material 用「詠唱／姿勢／材料」。怪物與部分職業沿用「言語」。成分欄用 V、S、M。
- cast as a Ritual 用「以儀式施放」。for the duration／until the spell ends 分別用「在持續時間內／法術結束前」。

## 法術譯文約定

- [法術](../content/srd/spells/)的 `srd` 逐句直譯。法術名沿用 `name`，效果、子選項與小標沿用 `site`，如植物滋長的「瘋長」「滋養」。內文提及其他法術直接用中文名。
- 既有譯名優先。Conjure 系列依顯現的形態或效果命名，如「群獸奔騰」「元素顯化」「天界聖光」。Summon Dragon 譯為「龍族喚靈術」，召喚物名為「龍族靈體」。
- 一般正文寫「30 呎」「3 環法術」「2d6 火焰傷害」。SRD 法術譯文緊排，寫「30呎」「3環法術」「2d6火焰傷害」。距離與重量用吋、呎、英里、磅。
- 貨幣保留原文縮寫與大小寫，如 `25 GP`。骰式用半形符號，保留運算順序，如 `2d6 + 3`。
- 沿用台灣繁體字形及全形標點。保留 GFM 表格與底線斜體小標，如 `_使用更高環階法術位。_`、`_戲法升級。_`。用語與數字的[檢查方式](TESTING.md#外部原文校核)另見驗證說明。
