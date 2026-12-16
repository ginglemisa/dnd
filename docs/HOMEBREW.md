# 用 AI 製作 twD20 房規 JSON

把這份指南和規則原文交給能查閱程式的 AI。新作品無須上傳角色或整庫備份。請 AI 交付一個 UTF-8 `.json` 檔，檔內只放一個 JSON 物件。把說明、來源與仍需手動處理的效果留在對話裡。

優先查閱與玩家版本相同的檔案。以下連結直接開啟 GitHub `main` 的原始檔。只讀本次作品需要的檔案，若無法開啟，請列出缺少的檔名並請玩家上傳。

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

先查 [user-content-kinds.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-kinds.js) 的 ID 格式、允許值與上限，再讀下表的函式及它呼叫的檢查。[測試資料](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/workspace-library-fixture.js)有十類作品的寫法，僅供參考欄位結構，請勿照抄舊版號和測試用的作品數量。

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

以「種族特質讓角色施法」為例，從 `normalizeRace` 找到特質如何呼叫 [normalizeGrantedSpells](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-grants.js)，再看[法術編輯器](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-editor-spells.js)如何存回資料，最後查 [getActiveGrantedSpells](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-character-effects.js) 如何讀取。特質的 `spellAbility` 與 `spells`、`spellSeq` 同層。只要文字說明時，省略未用的欄位，別填空的 `grants`。

- 專長先決條件查 [normalizePrerequisite](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-validate-common.js) 與[專長編輯器](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-editor-feat.js)。`prerequisite` 使用結構化條件，無法表達的限制寫進規則文字。
- 種族動作查 `normalizeRaceActions`、`normalizeRaceResource` 與[種族編輯器](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-editor-origins.js)。同一特質有 `actions` 就要核對 `actionSeq`。使用 `"from":"self"` 前，確認該特質有可扣的資源。分清[骰式](https://raw.githubusercontent.com/ginglemisa/dnd/main/user-content-templates.js)和[結算步驟](https://raw.githubusercontent.com/ginglemisa/dnd/main/tabletop-resolution.js)。
- 未知欄位可能被保存卻不生效。查不到實際套用程式的效果，保留完整說明並標示需手動處理。

## 依選項與狀態顯示跑團提示

先決定哪一項能力已生效，再逐筆判斷提示。把條件寫在提示內，只改變這一筆的顯示。把 `modeCondition` 寫在能力上會限制整項能力，包括給予、按鈕和法術。若開啟某狀態後可以任選效果，請讓能力本身保持可用，為平時及啟用期間分別寫提示。

| 提示放置位置 | 可用的單選來源 | 可用的跑團狀態 |
| --- | --- | --- |
| `classes[].features[]` | 同一主職 | 同一主職的狀態 |
| `subclasses[].features[]` 有名稱的能力 | 同一子職 | 同一子職的狀態、對應職業的內建狀態 |
| `races[].traits[]` | 同一種族 | 該特質本身、內建狀態 |
| `feats[].effects[]` | 該專長的 `optionSet`，用 `feature: 1` | 該專長本身、內建狀態 |
| `classOptions[]` 的魔能祈喚、`optionLibraries[].options[]`、`items[]` | 無，省略 `modeCondition` | 內建狀態 |

- 同一項目可寫 `hints` 陣列（1～8 筆）。單筆沿用 `hint` 物件，兩種欄位不可並存。不顯示時兩者都省略。角色取得該能力且符合條件的各筆都會顯示，同一分組內依清單順序排列。
- 每筆必填 `panels`，從 `overview`（總覽）、`skills`（技能）、`weapons`（武器）、`spells`（法術）選一頁以上，不重複。總覽和技能預設分到能力提醒，防禦提示加 `"group": "defense"`。
- 每筆的 `text` 可寫 1～120 字，支援原項目的數值填空。省略時沿用外層 `summary`，再沒有就用完整說明。只有摘要不會產生提示。標題取自原項目，可把分支名稱放在文字開頭。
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

先查[規則翻譯術語表](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/RULE-GLOSSARY.md)，再用[公開資料的「檔案位置」](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/README.md)核對目標欄位。內建 YAML 供查名稱及 ID，房規結構仍依上表的 JS。若有多個可能或查無對應，請玩家提供英文名、原文或自創作品 ID，勿自行換成相似能力。

| 玩家提供的名稱 | 如何核對 | 房規寫法 |
| --- | --- | --- |
| 說服（Persuasion） | 查[英文技能對照](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/bestiary/srd-convert.js) 的 `SKILLS`，再核對 [core.yaml](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/rules/core.yaml) 的 `skills` 鍵名 | 專長用 `"grants":{"skills":["遊說"]}`，角色卡會[提醒玩家勾選](https://raw.githubusercontent.com/ginglemisa/dnd/main/proficiency-check.js) |
| 任意門（Dimension Door） | 比對法術 YAML 的 `nameEn`、`name` 或 `formerNames`。查[次元門](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/spells/dimension-door.yaml)可見「任意門」列在 `formerNames`，確認有 `site` 再取 `id` | 專長的 `spells[].spell` 用 `dimension-door` |
| Thieves' Tools | 查[裝備英譯](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/equipment/names.yaml)與[工具清單](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/equipment/tools.yaml) | 背景指定工具用 `"tool":{"fixed":"盜賊工具"}`，專長的 `grants.tools` 只填名額 |

## 交付前驗證

用 `JSON.parse` 讀回檔案。能執行專案時，先依[測試指南的「執行方式」](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/TESTING.md)建置，參照 [validate-custom-class-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/validate-custom-class-library.js) 開頭建立 Node VM。若職業有起始裝備，另載入 `equipment-content.generated.js`、`equipment-text.generated.js` 和 `inventory.js` 以查目錄。再依[驗證範例](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/regression-user-validation.js)用 `inside` 將房規庫傳給 `UserContent`。

1. `api.inspectLibrary(inside(library))` 應回傳 `status: "ok"`。核對回傳的 `library` 是否包含預期作品和欄位。若失敗且有 `path`，從該處查起。
2. `api.planMerge(null, inside(library))` 是空庫合併預演，應有 `ok: true`，並核對 `added`。玩家現有作品造成的重名或容量限制仍以匯入預覽為準。

合併預演無法保證角色效果。另查引用是否存在，再用測試角色核對選用前後的數值、資源扣除及恢復。「巷弄畫師」應在其他條件不變時讓先攻增加 2。測試開站時依[測試指南的「瀏覽器操作」](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/TESTING.md)在網址的 `#` 前帶入 `analytics=owner`。交付時分開說明做過的檢查與未驗證項目。
