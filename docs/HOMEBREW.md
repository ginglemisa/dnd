# 自創房規資料庫

自創作品由工作區共用，角色各自保存選擇與跑團紀錄。請在「自創房規資料庫」編輯作品。一般說明供閱讀，資源和結算需另外設定。共用公式的設計與驗收見[數值公式](FORMULAS.md)。

## 可直接匯入的範例

這項起源專長示範同一條規則的兩種處理方式。角色選用後，`grants` 讓角色卡自動加計先攻，街景速寫由玩家自行處理。

```json
{
  "version": 12,
  "feats": [
    {
      "id": "user-feat-ink7map2",
      "name": "巷弄畫師",
      "type": "origin",
      "grants": { "initiativeBonus": { "value": 2 } },
      "effects": [
        { "name": "街景速寫", "text": "你的先攻加值提高 2。你能憑記憶畫出今天走過的街道。" }
      ]
    }
  ]
}
```

[WorkspaceBackup.parse](../workspace-backup.js) 可直接讀取房規庫。頂層放整數 `version` 和至少一個作品類別的陣列，未用的類別可省略。新檔版本以 [user-content.js](../user-content.js) 中 `UserLibraryFormat` 的 `VERSION` 為準。若參考網站匯出的 `twd20-backup`，請取內層 `library`，外層版本只適用於備份格式。

在「自創房規資料庫」選「從檔案加入房規」，核對預覽後選「合併並匯入」。匯入後再由角色選用。若無法合併，請先取消，避免用一份小檔取代整庫。

## 依作品類別查欄位

[user-content-kinds.js](../user-content-kinds.js) 定義 ID 格式、允許值與上限。各類作品可接受的欄位由下表函式及其呼叫的檢查決定。[測試資料](../tools/workspace-library-fixture.js)有十類作品的結構範例，版號與數量是測試情境。

| 作品陣列 | 驗證模組 | 函式 |
| --- | --- | --- |
| `feats` 專長 | [user-content-validate-library.js](../user-content-validate-library.js) | `normalizeFeat` |
| `races` 種族 | [user-content-validate-library.js](../user-content-validate-library.js) | `normalizeRace` |
| `backgrounds` 背景 | [user-content-validate-library.js](../user-content-validate-library.js) | `normalizeBackground` |
| `spells` 法術 | [user-content-validate-library.js](../user-content-validate-library.js) | `normalizeSpell` |
| `classOptions` 魔能祈喚、超魔法 | [user-content-validate-library.js](../user-content-validate-library.js) | `normalizeClassOption` |
| `optionLibraries` 自創選項庫 | [user-content-validate-library.js](../user-content-validate-library.js) | `normalizeOptionLibrary` |
| `classes` 職業 | [user-content-validate-classes.js](../user-content-validate-classes.js) | `normalizeClass` |
| `subclasses` 子職 | [user-content-validate-classes.js](../user-content-validate-classes.js) | `normalizeSubclass` |
| `items` 物品 | [user-content-validate-items.js](../user-content-validate-items.js) | `normalizeItem` |
| `creatures` 生物 | [user-content-validate-creatures.js](../user-content-validate-creatures.js) | `normalizeCreature` |

- 作品用 `id`、`name`，法術用 `spellId`、`nameZh`。新作品請另取唯一 ID。若同時製作背景和起源專長，請讓背景的 `feat.id` 指向同檔 `feats` 裡的作品。引用玩家已有的作品時，先取得原 ID，別憑名稱新造一份。
- 修改既有作品時保留 ID 和各項序號。以專長為例，同一組動作的 `n` 不重複，`actionSeq` 記錄已發出的最大序號，刪除後不回收。[合併](../user-content-merge.js)遇到同 ID 不同內容可能另建副本。

## 2014 格式的背景、種族與職業

網站內建內容、一般創角與快速創角維持 2024 規則。作者可以用下列寫法做出舊版格式的作品，與 2024 的職業、種族混用。這些寫法也適合其他世界觀。

### 用編輯器製作

從選單的「房規」開啟「自創房規資料庫」，新增或編輯作品。

| 作品 | 操作 |
| --- | --- |
| 背景 | 取消勾選「提供屬性加值」或「提供起源專長」，就不會要求玩家處理。已填的內容留在視窗裡，再勾選會回來 |
| 背景的工具 | 「工具」選「不提供工具」、「自填名稱」、類別選一或內建工具。要第二項再填「工具 2」 |
| 背景的語言 | 從「＋ 給予語言」選「語言」，設定方式和種族特質相同 |
| 職業的施法 | 「準備法術數的寫法」選「公式」，再選「開始施法的職業等級」。用逐級數字時，第一個有填的等級就是開始等級 |
| 職業的武器 | 在「指定武器（選填）」加入武器。起始熟練與兼職熟練分開設定 |

### 玩家怎麼使用

- 技能頁的「基本語言」用 − 和 ＋ 調整通用語以外的格數，預設 2 格，可設 0～10。收起的選擇會保留，加回格子就會出現。選用房規不會自動增減格數。
- 背景給的固定語言自動生效。需要自選時，到角色能力視窗的「背景」頁挑選。
- 技能頁「＋ 新增工具」的最後一項是「自填…」，可輸入飛行載具等名稱。這只記錄熟練，沒有「查看」和檢定按鈕。
- 自己新增的工具和自創背景給的相同時，兩列都保留並提醒，換掉背景後仍是你的熟練。

### 背景

| 想做的事 | JSON | 省略時 |
| --- | --- | --- |
| 屬性加值 | `"abilities": ["str", "dex", "con"]`，三種不同屬性 | 不提供。購點和擲骰畫面會收起加值區 |
| 起源專長 | `"feat": { "id": "警覺" }` | 不提供，也不提醒。有寫但找不到的專長才會提醒 |
| 一項工具 | `"tool": { "fixed": "盜賊工具" }`，或 `chooseFrom`、`name` | 不提供，也不提醒 |
| 兩項工具 | `"tool": [{ "chooseFrom": "gaming" }, { "name": "陸上載具" }]` | |
| 語言 | `"grants": { "languages": { "fixed": ["elvish"], "choose": 1, "from": ["dwarvish", "giant"] }, "languageNames": ["燈語"] }` | 不給語言 |

- 工具的 `fixed` 填內建工具，`chooseFrom` 填 `artisan`、`instrument` 或 `gaming`，由玩家選一種。`name` 是 1～12 字的自填名稱，只記錄熟練，沒有詳情、裝備或檢定按鈕。名稱和內建工具相同時請改用 `fixed`。
- 背景的 `grants` 只收 `languages` 和 `languageNames`。寫法和種族特質相同，固定語言自動生效，`choose` 由玩家選。
- 背景特性、個性與理念寫進 `intro`。兩項技能與裝備 (A) 仍是必填，裝備 (B) 固定 50 金幣。

### 種族

種族特質原本就能給語言、指名武器、抗性、天生法術、工具名額與每級 HP。舊版的屬性加值請寫成一項特質說明，由玩家自行加到屬性欄。

### 職業

| 想做的事 | JSON |
| --- | --- |
| 準備法術數跟著屬性走 | `"prepared": [{ "level": 1, "value": { "formula": "max(1, {職業等級}+{感知})" } }]`，只寫一列 |
| 從 2 級開始施法 | `prepared` 第一列的 `level` 填 2，逐級數字和公式都適用 |
| 指名武器熟練 | `"proficiencies": { "weapons": { "categories": ["simple"], "items": ["長劍", "刺劍"] } }`，兼職另寫在 `multiclass.proficiencies` |

- 公式只能用等級、成長表、熟練與屬性調整值，不能用法術命中、法術 DC 或本次消耗。結果向下取整，想保底 1 個請自己寫 `max(1, …)`。
- 開始施法以前沒有法術位、戲法和準備法術。從 2 級以後才開始的半施法，兼職計算施法者等級時向下取整。1 級就施法的維持進位。
- 已知法術制照準備數填寫逐級數字。契約式施法、多套起始裝備與擲骰決定起始金目前做不到，請寫成說明由玩家處理。

### 範例

下例可直接匯入，包含一個種族、背景和職業。匯入後建一張角色，選「苔燈精靈」「守燈人」「巡燈騎士」，魅力填 16，照表核對。

```json
{
  "version": 12,
  "races": [{
    "id": "user-race-moss0001", "name": "苔燈精靈", "creatureType": "人型生物",
    "sizes": ["中型"], "speed": 30, "darkvision": 60, "traitSeq": 3,
    "traits": [
      { "n": 1, "level": 1, "name": "屬性值提升", "text": "你的敏捷值提高 2，智力值提高 1。請自行加到屬性欄。" },
      { "n": 2, "level": 1, "name": "語言", "text": "你會說精靈語，另外自選一種語言。",
        "grants": { "languages": { "fixed": ["elvish"], "choose": 1 } } },
      { "n": 3, "level": 1, "name": "守夜兵刃", "text": "你熟練使用長劍和長弓。",
        "grants": { "weapons": { "items": ["長劍", "長弓"] } } }
    ]
  }],
  "backgrounds": [{
    "id": "user-bg-lamp0001", "name": "守燈人",
    "intro": "你替渡口守過燈。渡口的人認得你，願意讓你免費過河或借住一晚。",
    "skills": ["察覺", "歷史"],
    "tool": [{ "chooseFrom": "gaming" }, { "name": "水上載具" }],
    "grants": { "languages": { "choose": 1, "from": ["dwarvish", "giant"] }, "languageNames": ["燈語"] },
    "equipmentA": "提燈、油 3 瓶、旅行者服裝"
  }],
  "classes": [{
    "id": "user-cl-lamp0001", "name": "巡燈騎士",
    "shortName": { "medium": "巡燈", "narrow": "燈", "pdf": "巡燈" },
    "hitDie": 10, "primaryAbility": { "all": ["力量", "魅力"] }, "saves": ["感知", "魅力"],
    "skills": { "choose": 2, "from": ["運動", "洞悉", "威嚇", "宗教"] },
    "proficiencies": { "weapons": { "categories": ["simple"], "items": ["長劍", "戰錘"] }, "armor": ["light", "medium", "shield"] },
    "multiclass": { "proficiencies": { "weapons": { "items": ["長劍"] }, "armor": ["light", "shield"] } },
    "subclassLevels": [3],
    "spellcasting": { "progression": "half", "ability": "cha", "list": "paladin", "cantrips": [],
      "prepared": [{ "level": 2, "value": { "formula": "max(1, floor({職業等級}/2)+{魅力})" } }] },
    "featureSeq": 1,
    "features": [{ "n": 1, "level": 1, "name": "提燈巡行", "text": "你手持光源時，不會因黑暗而迷路。" }]
  }]
}
```

| 位置 | 應看到 |
| --- | --- |
| 技能頁的語言 | 守燈人給予燈語，苔燈精靈給予精靈語。按「基本語言」的 − 減到 0 格後，不再提醒基本語言 |
| 角色能力視窗 | 背景頁可從矮人語、巨人語選 1 種，種族頁可另選 1 種。沒選時有缺項提醒 |
| 技能頁的工具 | 「背景提供 #1」從賭具選一種，「背景提供 #2」固定是水上載具，沒有「查看」 |
| 法術頁 | 1 級還不能施法。2 級有 2 個一環法術位，可準備 4 個法術。5 級可準備 5 個 |
| 武器熟練 | 匕首、長劍、戰錘和長弓熟練，巨斧不熟練 |
| 購點與擲骰 | 沒有背景加值區，改提示自行加上種族加值 |

## 用其他資源恢復能力次數

在職業或子職的能力設定使用次數，從「用其他資源恢復 1 次」選擇同作品的另一項資源。子職也能選所屬主職開放的資源。來源必須在同級或更早取得。自創主職需先勾選「允許子職和選項庫使用這個資源」。

| 來源 | `resource.restoreUse` 範例 | 每次恢復 1 次的代價 |
| --- | --- | --- |
| 主職點數池 | `{"from":"class","key":"sorcerer-sorcery-points","cost":7}` | 7 點術法點 |
| 主職次數 | `{"from":"class","key":"sorcerer-innate-sorcery"}` | 1 次天生術法 |
| 同作品另一項能力 | `{"from":"feature","n":1,"cost":5}` | 第 1 號能力的 5 點 |

點數來源必填固定整數 `cost`（1～99）。次數來源一換一，省略 `cost`。兌換不接受自選消耗量，也不能補充點數池或用自己換自己。

跑團時，次數未滿才會出現「恢復 1 次」。確認後只補回次數，原本的狀態和剩餘時間維持不變。之後要使用能力時，再依原本的動作或啟動設定操作。

## 從規則追到實際效果

自創職業或讓職業成為施法者的自創子職，`spellcasting.ability` 可填 `str`、`dex`、`con`、`int`、`wis`、`cha`。這項設定提示玩家在法術頁該選哪個屬性，計算採用玩家的選擇。若內建職業本身就能施法，加上自創子職後仍只選智力、感知或魅力。個別能力給予的法術可另設 `spellAbility`。

驗證器決定能否匯入，編輯器決定重存後留下什麼，角色端決定實際效果。以種族特質給予法術為例，`normalizeRace` 透過 [normalizeGrantedSpells](../user-content-validate-grants.js) 檢查資料。[法術編輯器](../user-content-editor-spells.js)儲存特質時，`spellAbility`、`spells` 與 `spellSeq` 位於同一層。[getActiveGrantedSpells](../user-content-character-effects.js) 決定角色取得的法術。只要文字說明時可省略未用欄位，別填空的 `grants`。

- 專長先決條件查 [normalizePrerequisite](../user-content-validate-common.js) 與[專長編輯器](../user-content-editor-feat.js)。`prerequisite` 使用結構化條件，無法表達的限制寫進規則文字。
- 種族動作查 `normalizeRaceActions`、`normalizeRaceResource` 與[種族編輯器](../user-content-editor-origins.js)。同一特質有 `actions` 就要核對 `actionSeq`。使用 `"from":"self"` 前，確認該特質有可扣的資源。分清[骰式](../user-content-templates.js)和[結算步驟](../tabletop-resolution.js)。
- 未知欄位可能被保存卻不生效。查不到實際套用程式的效果，保留完整說明並標示需手動處理。

## 超魔法

自創超魔法和內建選項一起列在施法視窗，共用選用數量與術法點。網站不判斷它能不能用在某個法術，請在 `text` 寫清楚條件，讓玩家自行確認。說明在 90 字以內且沒有分段時直接顯示，較長的收在「完整說明」。

只有說明也能使用。填了 `dice` 或 `resolution` 時，費用在施法時付清，擲骰或結算接在施法結果之後。它們不會改動法術本身的傷害、射程或目標數。

## 法術召喚物

把新法術放在 `spells`，新生物放在同一份房規庫的 `creatures`。在法術 `description` 寫 `{生物名稱}`，大括號內填生物的 `name`。請避開已有生物和數值填空的名稱。匯入因同名而另存召喚物時，同檔法術會跟著更新能唯一辨認的連結。其他作品與事後手動改名的連結仍需自行核對。多種形態數值不同時，可各建一隻，讓玩家點選要看的資料卡。

- `{法術環階}` 取本次施法的有效環階。使用法術位時取實際使用的環階，其他施法方式依該來源的有效環階，戲法為 0。`{法術命中}` 和 `{法術DC}` 取這次施法的攻擊加值和豁免難度。`{熟練}`、`{等級}`、`{感知}` 等指施法者的數值。
- 法術敘述與生物能力說明可以填入名稱，例如「照亮周圍 {法術環階} 呎」。說明只代入數值，算式要寫在下表的欄位。生物介紹 `intro` 保留原文。一般跑團按鈕和其他作品沒有本次施法環階。
- 無 CR 且共用施法者熟練加值時填 `"cr": "none"`，共用先攻另填 `"initiative": "shared"`。需要加計熟練的欄位仍要寫出公式，例如敏捷調整值為 +2 的召喚物，熟練的敏捷豁免填 `"saves": { "dex": "2+{熟練}" }`。
- 無 CR、共用先攻或在數值與骰式欄位使用變數的生物，不列為變形、異獸夥伴或自創職業的砲台與夥伴模板。只有說明文字使用數值填空時，仍按原有條件判斷資格。

| 欄位 | 寫法 |
| --- | --- |
| `ac`、`hp.value`、`passivePerception`、`saves` 各加值、`skills[].bonus` | 固定整數或含名稱的公式字串。HP 二選一，填 `value`（固定值 1～9999 或公式）或 `dice`（取平均） |
| 條目的 `attack.bonus`、`onHit[].escapeDc`、`save.dc`、`multiattack[].count` | 固定整數或含名稱的公式字串。多重攻擊的 `ref` 指向同一生物 `actions` 中攻擊條目的 `id` |
| `hp.dice`、`hit[].dice`、`save.failure[].dice` | 既有固定骰式或含名稱的骰式。以骰子開頭，用加減串接，例如 `{法術環階}d6+2`。乘除與括號只用於數值公式 |
| `hit[].fixed`、`save.failure[].fixed` | 不擲骰的傷害，填 0～999 的整數或公式，例如 `"2*{法術環階}"`。每段傷害必填 `type`，`fixed` 和 `dice` 只能選一個 |

既有生物填空沿用 [parseCreatureFormula 和 parseCreatureDice](../user-content-templates.js)。原數值公式最多 80 字，使用整數、名稱、`+ - * /` 和括號（最多 8 層），常數最大 9999，除數限正整數常數。先乘除後加減，最後向下取整。含名稱的骰式最多 40 字、6 項、4 個名稱。要用 `min`、`max`、`floor`、`ceil` 或 `〔名稱〕` 時，請參照[共用公式](FORMULAS.md)。

下例可直接匯入。3 環的礁潮衛有 25 點 HP，每升一環增加 10 點。

```json
{
  "version": 12,
  "spells": [{
    "spellId": "custom-spell-reef-warden", "nameZh": "喚潮衛", "level": 3,
    "school": "咒法", "castingTime": "action", "ritual": false,
    "rangeType": "60", "rangeFeet": 60, "verbal": true, "somatic": true, "material": false,
    "duration": "minute", "concentration": true, "classes": ["wizard"],
    "description": "在射程內一處空地召喚{礁潮衛}。它在你的回合後行動，法術結束時消失。"
  }],
  "creatures": [{
    "id": "user-creature-reef0001", "name": "礁潮衛",
    "size": "medium", "type": "elemental", "alignment": "unaligned",
    "cr": "none", "initiative": "shared", "ac": "11+{法術環階}",
    "hp": { "value": "25+10*({法術環階}-3)" }, "speed": { "walk": 30, "swim": 40 },
    "abilities": { "str": 16, "dex": 14, "con": 14, "int": 6, "wis": 12, "cha": 8 },
    "saves": { "dex": "2+{熟練}" }, "passivePerception": 11,
    "entrySeq": 3,
    "actions": [
      { "id": "e1", "name": "多重攻擊", "multiattack": [{ "ref": "e2", "count": "{法術環階}/2" }] },
      { "id": "e2", "name": "浪擊", "attack": { "kind": "melee", "bonus": "{法術命中}", "reach": 5 },
        "hit": [{ "dice": "1d8+3+{法術環階}", "type": "bludgeoning" }] },
      { "id": "e3", "name": "冰湧", "save": { "ability": "dex", "dc": "{法術DC}",
        "targetText": "15呎錐形區域內的每個生物", "failure": [{ "dice": "{法術環階}d6", "type": "cold" }] } }
    ]
  }]
}
```

用 5 環法術位施放並點「礁潮衛」，應看到 AC 16、HP 45、多重攻擊兩次，浪擊每次命中造成 `1d8+8` 傷害，冰湧豁免失敗受 `5d6` 傷害。從怪物資料庫開卡可以試算環階。請試算原環階與升環結果，缺值或超出欄位範圍時會保留公式。玩家自行追蹤召喚物的回合與剩餘 HP。

## 依選項與狀態顯示跑團提示

能力生效後，才逐筆判斷提示。`modeCondition` 寫在提示內只影響這一筆，寫在能力上則連給予、按鈕和法術都受限制。兩處引用同一份單選清單時，至少要有一個共同選項，否則這筆提示永遠不會顯示。

| 提示放置位置 | 可用的單選來源 | 可用的跑團狀態 |
| --- | --- | --- |
| `classes[].features[]` | 同一主職 | 同一主職的狀態 |
| `subclasses[].features[]` 有名稱的能力 | 同一子職 | 同一子職的狀態、對應職業的內建狀態 |
| `races[].traits[]` | 同一種族 | 該特質本身、內建狀態 |
| `feats[].effects[]` | 該專長的 `optionSet`，用 `feature: 1` | 該專長本身、內建狀態 |
| `classOptions[]` 的魔能祈喚、`optionLibraries[].options[]`、`items[]` | 無，省略 `modeCondition` | 內建狀態 |

- 同一項目可寫 `hints` 陣列（1～8 筆）。單筆沿用 `hint` 物件，兩種欄位不可並存。不顯示時兩者都省略。角色取得該能力且符合條件的各筆都會顯示，同一分組內依清單順序排列。
- 每筆必填 `panels`，從 `overview`（總覽）、`skills`（技能）、`weapons`（武器）、`spells`（法術）選一頁以上，不重複。總覽和技能預設分到能力提醒，防禦提示加 `"group": "defense"`。
- 每筆的 `text` 可寫 1～120 字，支援原項目的數值填空。省略時沿用外層 `summary`，再沒有就用完整說明。職業、子職和種族沿用文字時會附上已選內容，自填 `text` 時省略。只有摘要不會產生提示。
- `modeCondition.feature` 是來源能力或特質的永久序號 `n`。來源須同級或更早取得，使用無條件、未綁定護甲的 `optionSet.mode: "single"`。提示可引用本身的單選。`options` 填一個以上不重複的選項 `n`，選中任一項即可。未選或選項失效時不顯示。
- `while` 要求指定狀態開啟，`unless` 要求該狀態未開啟，同一筆至多寫一種。選項和狀態限制須同時成立。自創狀態須有 `state` 定義，職業與子職填 `作品ID-f序號`，特質填 `種族ID-t序號`，專長填專長 ID。內建 ID 查 [BUILTIN_TOGGLE_STATES](../user-content-validate-grants.js)。

下例可直接匯入。潮向的兩個選項序號是 4 和 6。漲潮時只在總覽顯示防禦提示，退潮時只在武器頁提醒。7 級開啟滿潮後，兩頁改顯示任選提示，結束後恢復原選擇。若要在滿潮期間分頁詳列兩種效果，將最後一筆拆成兩筆，各寫相同的 `while` 及各自的頁面與文字。

```json
{
  "version": 12,
  "subclasses": [{
    "id": "user-sc-tide0001", "class": "fighter", "name": "潮衛", "shortName": "潮衛",
    "featureSeq": 3,
    "features": [
      {
        "n": 1, "level": 3, "name": "潮向", "text": "升級時可更換潮向。",
        "optionSet": {
          "mode": "single", "changeOn": "levelUp", "itemSeq": 6,
          "items": [
            { "n": 4, "name": "漲潮", "text": "潮聲可用於防守。" },
            { "n": 6, "name": "退潮", "text": "潮聲可用於進攻。" }
          ]
        }
      },
      {
        "n": 2, "level": 3, "name": "潮聲", "text": "每回合一次，漲潮時可減少 1 點受到的傷害，退潮時可讓武器命中多造成 1 點傷害。",
        "hints": [
          { "panels": ["overview"], "group": "defense", "text": "漲潮｜每回合一次，受到的傷害減少 1 點。",
            "modeCondition": { "feature": 1, "options": [4] }, "unless": "user-sc-tide0001-f3" },
          { "panels": ["weapons"], "text": "退潮｜每回合一次，武器命中時可多造成 1 點傷害。",
            "modeCondition": { "feature": 1, "options": [6] }, "unless": "user-sc-tide0001-f3" },
          { "panels": ["overview", "weapons"], "text": "滿潮｜每回合可任選減傷 1 點或武器命中傷害加 1 點。",
            "while": "user-sc-tide0001-f3" }
        ]
      },
      { "n": 3, "level": 7, "name": "滿潮", "text": "啟用期間可任選潮聲效果。", "state": { "label": "滿潮" } }
    ]
  }]
}
```

提示不會扣資源、修改傷害或替玩家切換選項。核對 [normalizeTabletopHint](../user-content-validate-common.js)、[validModeLinks](../user-content-validate-classes.js) 和 [matchingHints](../user-content-character-effects.js)。測試未選、各選項、狀態開啟及結束，逐頁確認沒有重複或遺漏。
