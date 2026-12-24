# 用 AI 製作 twD20 房規 JSON

玩家提供作品種類與規則原文就能開始，新作品不需要角色或整庫備份。請 AI 交付可匯入的 UTF-8 `.json` 檔，檔內只放一個 JSON 物件，包含本次作品及必要的相依作品。在對話中說明來源、哪些效果自動生效、哪些由玩家處理，以及實際驗證結果。

優先使用與玩家版本相同的專案檔案。以下連結指向 GitHub `main` 原始檔，已有同版檔案可直接查閱。若缺少判斷格式或規則的必要資料，先完成能確定的部分，再向玩家說明缺哪份檔案或哪項裁定。

## 可直接匯入的範例

這項起源專長示範同一條規則的兩種處理方式。角色選用後，`grants` 讓角色卡自動加計先攻，街景速寫由玩家自行處理。

```json
{
  "version": 10,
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

[WorkspaceBackup.parse](https://raw.githubusercontent.com/ginglemisa/dnd/main/workspace-backup.js) 可直接讀取房規庫。頂層放整數 `version` 和至少一個作品類別的陣列，未用的類別可省略。新檔版本以 [user-content.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content.js) 中 `UserLibraryFormat` 的 `VERSION` 為準。若參考網站匯出的 `twd20-backup`，請取內層 `library`，外層版本只適用於備份格式。

在「自創房規資料庫」選「從 JSON 檔加入」，核對預覽後選「合併並匯入」。匯入後再由角色選用。若無法合併，請先取消，避免用一份小檔取代整庫。

## 依作品類別查欄位

[user-content-kinds.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-kinds.js) 定義 ID 格式、允許值與上限。各類作品可接受的欄位由下表函式及其呼叫的檢查決定。[測試資料](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/workspace-library-fixture.js)有十類作品的結構範例，版號與數量是測試情境。

| 作品陣列 | 驗證模組 | 函式 |
| --- | --- | --- |
| `feats` 專長 | [user-content-validate-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-library.js) | `normalizeFeat` |
| `races` 種族 | [user-content-validate-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-library.js) | `normalizeRace` |
| `backgrounds` 背景 | [user-content-validate-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-library.js) | `normalizeBackground` |
| `spells` 法術 | [user-content-validate-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-library.js) | `normalizeSpell` |
| `classOptions` 魔能祈喚、超魔法 | [user-content-validate-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-library.js) | `normalizeClassOption` |
| `optionLibraries` 自創選項庫 | [user-content-validate-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-library.js) | `normalizeOptionLibrary` |
| `classes` 職業 | [user-content-validate-classes.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-classes.js) | `normalizeClass` |
| `subclasses` 子職 | [user-content-validate-classes.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-classes.js) | `normalizeSubclass` |
| `items` 物品 | [user-content-validate-items.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-items.js) | `normalizeItem` |
| `creatures` 生物 | [user-content-validate-creatures.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-creatures.js) | `normalizeCreature` |

- 作品用 `id`、`name`，法術用 `spellId`、`nameZh`。新作品請另取唯一 ID。若同時製作背景和起源專長，請讓背景的 `feat.id` 指向同檔 `feats` 裡的作品。引用玩家已有的作品時，先取得原 ID，別憑名稱新造一份。
- 修改既有作品時保留 ID 和各項序號。以專長為例，同一組動作的 `n` 不重複，`actionSeq` 記錄已發出的最大序號，刪除後不回收。[合併](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-merge.js)遇到同 ID 不同內容可能另建副本。

## 從規則追到實際效果

自創職業或讓職業成為施法者的自創子職，`spellcasting.ability` 可填 `str`、`dex`、`con`、`int`、`wis`、`cha`。這項設定提示玩家在法術頁該選哪個屬性，計算採用玩家的選擇。若內建職業本身就能施法，加上自創子職後仍只選智力、感知或魅力。個別能力給予的法術可另設 `spellAbility`。

驗證器決定能否匯入，編輯器決定重存後留下什麼，角色端決定實際效果。以種族特質給予法術為例，`normalizeRace` 透過 [normalizeGrantedSpells](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-grants.js) 檢查資料。[法術編輯器](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-editor-spells.js)儲存特質時，`spellAbility`、`spells` 與 `spellSeq` 位於同一層。[getActiveGrantedSpells](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-character-effects.js) 決定角色取得的法術。只要文字說明時可省略未用欄位，別填空的 `grants`。

- 專長先決條件查 [normalizePrerequisite](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-common.js) 與[專長編輯器](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-editor-feat.js)。`prerequisite` 使用結構化條件，無法表達的限制寫進規則文字。
- 種族動作查 `normalizeRaceActions`、`normalizeRaceResource` 與[種族編輯器](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-editor-origins.js)。同一特質有 `actions` 就要核對 `actionSeq`。使用 `"from":"self"` 前，確認該特質有可扣的資源。分清[骰式](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-templates.js)和[結算步驟](https://raw.githubusercontent.com/ginglemisa/dnd/main/tabletop-resolution.js)。
- 未知欄位可能被保存卻不生效。查不到實際套用程式的效果，保留完整說明並標示需手動處理。

## 超魔法

自創超魔法和內建選項一起列在施法視窗，共用選用數量與術法點。網站不判斷它能不能用在某個法術，請在 `text` 寫清楚條件，讓玩家自行確認。說明在 90 字以內且沒有分段時直接顯示，較長的收在「完整說明」。

只有說明也能使用。填了 `dice` 或 `resolution` 時，費用在施法時付清，擲骰或結算接在施法結果之後。它們不會改動法術本身的傷害、射程或目標數。

## 法術召喚物

把新法術放在 `spells`，新生物放在同一份第 10 版房規庫的 `creatures`。在法術 `description` 寫 `{生物名稱}`，大括號內填生物的 `name`。請避開已有生物和數值填空的名稱。匯入因同名而另存召喚物時，同檔法術會跟著更新能唯一辨認的連結。其他作品與事後手動改名的連結仍需自行核對。多種形態數值不同時，可各建一隻，讓玩家點選要看的資料卡。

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

[數值公式與骰式](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-templates.js)分別查 `parseCreatureFormula` 與 `parseCreatureDice`。數值公式最多 80 字，使用整數、名稱、`+ - * /` 和括號（最多 8 層），常數最大 9999，除數限正整數常數。先乘除後加減，最後向下取整。含名稱的骰式最多 40 字、6 項、4 個名稱。不要寫函式或腳本。

下例可直接匯入。3 環的礁潮衛有 25 點 HP，每升一環增加 10 點。

```json
{
  "version": 10,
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
- `while` 要求指定狀態開啟，`unless` 要求該狀態未開啟，同一筆至多寫一種。選項和狀態限制須同時成立。自創狀態須有 `state` 定義，職業與子職填 `作品ID-f序號`，特質填 `種族ID-t序號`，專長填專長 ID。內建 ID 查 [BUILTIN_TOGGLE_STATES](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-grants.js)。

下例可直接匯入。潮向的兩個選項序號是 4 和 6。漲潮時只在總覽顯示防禦提示，退潮時只在武器頁提醒。7 級開啟滿潮後，兩頁改顯示任選提示，結束後恢復原選擇。若要在滿潮期間分頁詳列兩種效果，將最後一筆拆成兩筆，各寫相同的 `while` 及各自的頁面與文字。

```json
{
  "version": 10,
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

提示不會扣資源、修改傷害或替玩家切換選項。核對 [normalizeTabletopHint](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-common.js)、[validModeLinks](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-classes.js) 和 [matchingHints](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-character-effects.js)。測試未選、各選項、狀態開啟及結束，逐頁確認沒有重複或遺漏。

## 譯名不同時怎麼查

[規則翻譯術語表](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/RULE-GLOSSARY.md)和[公開資料的「檔案位置」](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/README.md)可協助辨認異譯。內建 YAML 供查名稱及 ID，房規結構仍依上表的 JS。能從英文名、曾用名或 ID 唯一辨認時可直接採用站內名稱。仍有歧義或查無對應時，請玩家提供英文名、原文或自創作品 ID，勿自行換成相似能力。

| 玩家提供的名稱 | 如何核對 | 房規寫法 |
| --- | --- | --- |
| 說服（Persuasion） | 查[英文技能對照](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/bestiary/srd-convert.js) 的 `SKILLS`，再核對 [core.yaml](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/rules/core.yaml) 的 `skills` 鍵名 | 專長用 `"grants":{"skills":["遊說"]}`，角色卡會[提醒玩家勾選](https://raw.githubusercontent.com/ginglemisa/dnd/main/proficiency-check.js) |
| 任意門（Dimension Door） | 比對法術 YAML 的 `nameEn`、`name` 或 `formerNames`。查[次元門](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/spells/dimension-door.yaml)可見「任意門」列在 `formerNames`，確認有 `site` 再取 `id` | 專長的 `spells[].spell` 用 `dimension-door` |
| Thieves' Tools | 查[裝備英譯](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/equipment/names.yaml)與[工具清單](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/equipment/tools.yaml) | 背景指定工具用 `"tool":{"fixed":"盜賊工具"}`，專長的 `grants.tools` 只填名額 |

## 交付前驗證

用 `JSON.parse` 讀回交付檔案。能執行專案時，用同版的 `UserContent` 驗證作品和合併結果。可依[測試指南的「執行方式」](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/TESTING.md)建置，參照 [validate-custom-class-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/validate-custom-class-library.js) 開頭建立 Node VM。若職業有起始裝備，另載入 `equipment-content.generated.js`、`equipment-text.generated.js` 和 `inventory.js` 以查目錄。以下沿用[驗證範例](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/regression-user-validation.js)的 `api` 和 `inside`，後者將房規庫轉入 VM。

1. `api.inspectLibrary(inside(library))` 應回傳 `status: "ok"`。核對回傳的 `library` 是否保留預期作品與欄位。驗證器可能補上預設值，例如法術未填的 `materials` 會成為空字串。若失敗且有 `path`，從該處查起。
2. `api.planMerge(null, inside(library))` 是空庫合併預演，應有 `ok: true`，並核對 `added`。玩家現有作品造成的重名或容量限制仍以匯入預覽為準。

合併預演無法保證角色效果。另查引用是否存在，再用測試角色核對選用前後的數值、資源扣除及恢復。「巷弄畫師」應在其他條件不變時讓先攻增加 2。測試開站時依[測試指南的「瀏覽器操作」](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/TESTING.md)在網址的 `#` 前帶入 `analytics=owner`。交付時分開說明做過的檢查與未驗證項目。
