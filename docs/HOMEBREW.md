# 用 AI 製作 twD20 房規 JSON

把這份指南和規則原文交給能查閱程式的 AI。新作品無須上傳角色或整庫備份。請 AI 交付一個 UTF-8 `.json` 檔，檔內只放一個 JSON 物件。把說明、來源與仍需手動處理的效果留在對話裡。

優先查閱與玩家版本相同的檔案。以下連結直接開啟 GitHub `main` 的原始檔。只讀本次作品需要的檔案，若無法開啟，請列出缺少的檔名並請玩家上傳。

## 可直接匯入的範例

這項起源專長示範同一條規則的兩種處理方式。角色選用後，`grants` 讓角色卡自動加計先攻，街景速寫由玩家自行處理。

```json
{
  "version": 9,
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

## 譯名不同時怎麼查

先查[規則翻譯術語表](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/RULE-GLOSSARY.md)，再用[公開資料的「檔案位置」](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/README.md)核對目標欄位。內建 YAML 供查名稱及 ID，房規結構仍依上表的 JS。若有多個可能或查無對應，請玩家提供英文名、原文或自創作品 ID，勿自行換成相似能力。

| 玩家提供的名稱 | 如何核對 | 房規寫法 |
| --- | --- | --- |
| 說服（Persuasion） | 查[英文技能對照](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/bestiary/srd-convert.js) 的 `SKILLS`，再核對 [core.yaml](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/rules/core.yaml) 的 `skills` 鍵名 | 專長用 `"grants":{"skills":["遊說"]}`，角色卡會[提醒玩家勾選](https://raw.githubusercontent.com/ginglemisa/dnd/main/proficiency-check.js) |
| 任意門（Dimension Door） | 比對法術 YAML 的 `nameEn`、`name` 或 `formerNames`。查[次元門](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/spells/dimension-door.yaml)可見「任意門」列在 `formerNames`，確認有 `site` 再取 `id` | 專長的 `spells[].spell` 用 `dimension-door` |
| Thieves' Tools | 查[裝備英譯](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/equipment/names.yaml)與[工具清單](https://raw.githubusercontent.com/ginglemisa/dnd/main/content/srd/equipment/tools.yaml) | 背景指定工具用 `"tool":{"fixed":"盜賊工具"}`，專長的 `grants.tools` 只填名額 |

## 交付前驗證

用 `JSON.parse` 讀回檔案。能執行專案時，先依[測試指南的「執行方式」](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/TESTING.md)建置，參照 [validate-custom-class-library.js](https://raw.githubusercontent.com/ginglemisa/dnd/main/validate-custom-class-library.js) 開頭建立 Node VM，再依[驗證範例](https://raw.githubusercontent.com/ginglemisa/dnd/main/tools/regression-user-validation.js)用 `inside` 將房規庫傳給 `UserContent`。

1. `api.inspectLibrary(inside(library))` 應回傳 `status: "ok"`。核對回傳的 `library` 是否包含預期作品和欄位。若失敗且有 `path`，從該處查起。
2. `api.planMerge(null, inside(library))` 是空庫合併預演，應有 `ok: true`，並核對 `added`。玩家現有作品造成的重名或容量限制仍以匯入預覽為準。

合併預演無法保證角色效果。另查引用是否存在，再用測試角色核對選用前後的數值、資源扣除及恢復。上述範例應在其他條件不變時讓先攻增加 2。測試開站時依[測試指南的「瀏覽器操作」](https://raw.githubusercontent.com/ginglemisa/dnd/main/docs/TESTING.md)在網址的 `#` 前帶入 `analytics=owner`。交付時分開說明做過的檢查與未驗證項目。
