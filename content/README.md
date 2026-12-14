# 內容檔

網站的職業、子職、專長、背景、種族、法術、怪物、魔法物品與裝備（含工具）資料寫在 `content/` 的 YAML 內容檔，每個職業、子職、專長、背景、種族、法術、怪物、魔法物品各一個檔，裝備與工具依資料種類分成七個檔。`npm run build` 檢查格式與跨檔關係後，產生網站讀取的資料檔。本文件大部分在說明職業與子職的寫法；專長、背景、種族、法術、怪物、魔法物品與裝備見下方「專長」「背景」「種族」「法術」「怪物」「魔法物品」「裝備與工具」。

職業與子職的說明文字和機制（特性表、選項、跑團按鈕、資源）寫在同一份檔案。

> 十二個職業（野蠻人、遊俠、戰士、盜賊、聖騎士、吟遊詩人、武僧、牧師、法師、術士、契術師與德魯伊）的職業頁、跑團文字與機制資料都由這裡產生：`npm run build` 輸出根目錄的 `class-content.generated.js`，網站直接載入這個檔案。機制資料（`classRules`）是內容檔去掉說明文字後的結構，網站以此計算生命骰、豁免、法術位、準備法術與戲法數量、資源次數等。

## 新增公開內容時先看這裡

從下表找到主要來源，複製機制最相近的公開檔作範例。先執行 `npm run build -- --public-only` 檢查，確認新增的永久 ID 與來源鍵符合預期，再執行 `npm run build -- --public-only --update-id-baseline` 並審查差異。若舊鍵消失，先查相容性與遷移，切勿直接重寫基準。最後重建並用新角色及舊存檔核對選項和效果。生成的 JS 不手改。

`--public-only` 只限制產物。建置仍會驗證本機內容包，`--update-id-baseline` 也可能更新私人基準。先確認本機沒有無關的私人變更，公開提交只納入公開檔案。

| 要改什麼 | 從哪裡下手 | 何時還需要其他檔案 |
| --- | --- | --- |
| 職業 | 職業檔的特性表、能力、說明與裝備 | 新主職須有預設子職、`rules/core.yaml` 的購點預設、`quick-build.yaml` 的卡片、配點和裝備。另查施法、熟練及職業專屬流程。 |
| 子職 | 同主職下新增子職檔，沿用主職的能力等級 | 更換預設子職才改主職的 `defaultSubclass`。新選擇機制或新的跑團行為需另接程式。 |
| 種族與血統 | 種族檔含短評、規則與選項 | 既有血統選單直接加選項。全新存檔欄位要補表單及相容性檢查。 |
| 背景與專長 | 各自的檔案含選單順序、來源及需要的創角短評 | 背景需引用已存在的起源專長。只有需要特定推薦配點才改 `quick-build.yaml`。 |
| 法術 | 同檔維護 `srd` 查閱版及 `site` 可用版 | 需要固定給予才在能力加引用。新增可用法術也要核對測試的總數及分環預期。 |
| 裝備與魔法物品 | 裝備依類別加在對應檔，補英文名。魔法物品一件一檔 | 物品欄品名就是 ID。基本款與怪物攜帶品須能在實際物品欄找到，只有譯名無法通過。 |
| 怪物 | 每隻一檔，沿用共用詞條與動作 | 新共用詞條才改 `_shared.yaml`。有引用時核對法術及裝備 ID。 |
| 規則與介紹文字 | 規則數值查 `rules/core.yaml`，動作與提示查 `rules/actions.yaml`、`rules/tips.yaml`，能力介紹就近寫在內容檔 | 職業推薦與跨內容引導見「快速創角」。新計算或操作需擴充規則或功能層。 |

## 檔案位置

| 內容 | 位置 |
| --- | --- |
| 屬性、技能、購點與貨幣 | `content/srd/rules/core.yaml` |
| 快速創角推薦與文案 | `content/srd/quick-build.yaml`，種族、血統與專長短評見各內容檔 |
| 狀態與危害、規則提示 | `content/srd/rules/conditions.yaml`、`content/srd/rules/tips.yaml` |
| 通用動作、跑團摘要與角色卡速查 | [rules/actions.yaml](srd/rules/actions.yaml) |
| 神祇與職業演出文字 | `content/srd/deities.yaml`、`content/srd/class-ritual.yaml` |
| 公開職業 | `content/srd/classes/<職業 ID>.yaml` |
| 公開子職 | `content/srd/subclasses/<職業 ID>-<子職 ID>.yaml` |
| 公開專長與選單順序 | `content/srd/feats/<英文檔名>.yaml` |
| 公開背景 | `content/srd/backgrounds/<背景 ID>.yaml` |
| 公開種族 | `content/srd/races/<種族 ID>.yaml` |
| 公開法術 | `content/srd/spells/<法術 ID>.yaml` |
| 兼職共用規則與兼職施法者表 | `content/srd/rules/multiclass.yaml`（各職業兼職時取得的熟練寫在職業檔的 `multiclass`） |
| 怪物資料庫（SRD 5.2.1 全部怪物，新格式） | `content/srd/bestiary/<id>.yaml`、`content/srd/bestiary/_shared.yaml` |
| 公開魔法物品（一件一檔） | `content/srd/magic-items/<id>.yaml` |
| 裝備與工具（七個固定檔名） | `content/srd/equipment/weapons.yaml` 等，見「裝備與工具」 |
| 私人內容包（不進公開 repo；使用方法見 [content/private/README.md](private/README.md)） | `content/private/classes/`、`content/private/subclasses/` |
| 私人法術（格式已訂、尚未啟用） | `content/private/spells/<法術 ID>.yaml` |
| 私人內容包補充既有職業（目前只有 `multiclass`；公開職業都已經寫了，不能再補） | `content/private/class-extensions/<職業 ID>.yaml` |
| 格式定義（JSON Schema） | `content/schema/` |

技能依 `rules/core.yaml` 的 `skills` 分組並計算，組內順序沿用 YAML。技能名稱是角色欄位 ID 的一部分。`rules/conditions.yaml` 的狀態與危害 `key` 會寫進跑團存檔，通用動作的分頁與 `key` 用於跑團偏好，快速創角的職業類型 ID 會寫進草稿。這些識別由 [rule-id-baseline.json](../rule-id-baseline.json) 保護，改名或移除前須先處理[舊資料相容](../docs/DATA-COMPATIBILITY.md#版本未知資料與穩定識別)。

`rules/actions.yaml` 的 `modes` 依分頁收錄通用動作 `options` 與跑團專用按鈕 `tabletop`。角色卡速查預設沿用通用動作的說明與英文名稱，有差異才在該動作的 `sheet` 寫完整版本。`other` 是角色卡的其他規則，可用 `tip` 引用 `rules/tips.yaml` 詞條，建置時會把提示文字放在補充說明前。徒手數值與輕型武器說明仍由 `action-panel.js` 接用攻擊列與裝備資料。

`content/private/` 在 git 裡只有資料夾結構（`README.md` 與各子資料夾的 `.gitkeep`），放進去的內容檔一律被 git 忽略，只存在你的電腦；公開網站不會出現私人內容。兼職規則只能有一份：`content/srd/rules/multiclass.yaml` 已經有了，私人內容包再放 `rules/multiclass.yaml` 時建置失敗。

本機執行 `npm run build`（或 `npm run dev`）時，私人內容包的子職與 `class-extensions/` 會寫進根目錄的 `class-content.private.generated.js`（同樣被 git 忽略），網站在公開資料之後載入它，你的電腦上就看得到私人子職（例如子職選單出現兩個以上的選項）。私人內容包裡沒有職業與子職、上線建置或執行 `npm run build -- --public-only` 時，這個檔案是空的，網站只有公開內容；離線角色卡一律只含公開內容。私人內容包的持久化 ID 另列在 `content/private/class-id-baseline.json`。

私人內容包目前只支援職業相關資料。`content/private/backgrounds/`、`content/private/races/`、`content/private/feats/` 存在時建置會失敗。私人法術（`content/private/spells/`）的格式已訂好，但尚未啟用：建置不讀取這個資料夾（見下方「法術」）。

VS Code 安裝 Red Hat 的「YAML」擴充套件後，會依檔案第一行的 `$schema` 自動補完欄位、標出錯誤，滑鼠停在欄位上可看說明。

## 子職

一個職業可以有多個子職檔，職業檔的 `defaultSubclass` 是預設子職，`subclassLevel` 是選擇子職的等級。

- 角色卡依職業的 `subclassLevel` 顯示子職選單（只有一個子職時照常顯示，但鎖住不能選，直接使用預設子職）；選擇的子職存進角色資料的 `subclass` 欄位（子職 `id`）。舊存檔、JSON、分享網址沒有這個欄位時使用 `defaultSubclass`；無法辨識的子職改為預設子職並提示。
- 職業頁、跑團動作與資源、跑團提示、選項與缺項提醒、衍生法術、PDF 的子職名稱與職業特性欄，都只使用目前選擇的子職。
- 網站資料包含職業的全部子職：子職能力的段落帶 `data-subclass`（子職 ID），特性表的「子職特性」在只有部分子職於該等級有能力時也依子職顯示。子職選單依預設子職在前、其餘依檔名排列。
- 有 `id` 的能力，段落帶 `data-feature-id`（能力 ID），網站以此在職業頁找到能力的位置（專長選單、缺項提示與跳轉；例如大地結社地貌對應 `druid-circle-of-the-land-spells`）。能力 `id` 改名時須一併搜尋網站程式。
- 同一職業各子職的能力 `id`、選項 `id`、動作 `key`、`resource.key` 不可重複（建置會檢查）。
- 子職可以讓不會施法的職業（`spellcasting.progression: none`）施法：寫 `spellcasting: { progression: third }`（三分之一施法，從職業的 `subclassLevel` 起；SRD 子職都不用，給私人內容包）。會施法的職業的子職寫了建置會失敗。法術位不用寫表：單職業時職業等級除以 3 無條件進位，查兼職施法者表（`content/srd/rules/multiclass.yaml`），就重現這類子職的法術位表；`character-rules.js` 的 `getSpellSlotCounts({ classId, level, subclassId })`、`getClassEntrySpellcasting()`、`getClassEntryCasterLevel()` 照這個算。戲法數、準備法術數與法術清單寫在同一塊（成為施法者，兼職 B2；形狀同自創子職）：`list`（準備法術與戲法用的清單，要是會施法的職業 ID）、`ability`（`int`／`wis`／`cha`，只供顯示；角色卡照玩家在法術頁選的）、`prepared`（`{ 等級: 數量 }`，從 `subclassLevel` 起，1～25）、`cantrips`（選填，`{ 等級: 數量 }`，0～6；清單沒有戲法（聖騎士、遊俠）時不能寫），只寫有變的等級、數量不能變少，建置會檢查。

## 文字寫法

翻譯規則用語時查 [twD20 規則翻譯術語表](../docs/RULE-GLOSSARY.md)。

`text` 一律用 `|` 開頭，下一行起縮排書寫。

- 段落之間空一行；清單用 `- `；粗體用 `**粗體**`。
- 同一段內要換行，在行尾加 `\`（清單項目的下一行再縮排兩格）。創角資訊的單行欄位（例如 `weapons`）也可用同樣寫法換行。
- `#### 標題` 開始一個小節，直到下一個 `####` 或文字結束。只是排版分段時用它；小節有自己的跑團按鈕時改用子能力（見下方「子能力」），預設收合的小節改用 `collapsible`（見下方「可收合小節」）。
- `[[運動]]`、`[[抗性]]`、`[[失能]]`、`[[小魔鬼]]`：提示框，名稱須存在於技能／規則提示表、狀態表或怪物內容檔的中文名（見下方「怪物」）。
- `{rageDamageText|數值見特性表}`：職業頁顯示 `|` 後的文字，跑團模式換成目前數值（網站依目前等級與屬性值計算）。名稱須是 `progression` 欄位、`values` 或內建的 `level`、`proficiencyBonus`；特性表欄位套用欄位的 `format`，要另加跑團字樣（例如「3 次」「目前 +2」）時在 `values` 另取名稱並寫 `format`（見下方「職業層級的欄位」）。整個數值標記要粗體時寫 `**{名稱|文字}**`；只有部分頁面文字粗體時寫在 `|` 後，例如 `{searUndeadDice|**等同感知調整值數量的 d8**（至少 1d8）}`。
- `[文字]{標記名}`：網站功能標記，把方括號內的文字標給網站程式使用，職業頁與跑團說明的顯示不變。**只供網站功能使用，一般文字不要用。** 標記名須是建置工具（`tools/content/markdown.js` 的 `MARKS`）列出的名稱，否則建置失敗；方括號內可有粗體，不可再有 `[`、`]`（也就不能放提示框）。目前沒有可用的標記（清單為空）。
- `{spellSaveDc|}`：`|` 後留空＝只在跑團出現。職業頁不顯示，跑團模式顯示目前數值（`values` 有 `format` 時套用格式，例如「（DC 13）」）。
- 規則表格用標準 GFM 表格，見下方「表格」。
- 分隔線：單獨一行 `---`，前後各空一行，輸出 `<hr class="class-rule-divider">`（樣式在 `css/base.css`）。
- 不可寫 HTML（出現 `<` 就報錯），也不可寫行內樣式。

## 同一個能力的三種文字

| 欄位 | 用在哪裡 | 什麼時候寫 |
| --- | --- | --- |
| `text` | 職業頁全文 | 一定要寫 |
| `tabletop` | 跑團動作按鈕的說明 | 只在和 `text` 不同時，寫一份完整版本 |
| `summary` | 跑團總覽的一句話 | 只在和 `text` 不同時 |

特性表「職業特性」欄預設列出當級能力的 `name`；要顯示不同文字（例如「動作如潮（一次使用）」）時寫 `tableName`。職業檔的無名補充段落預設不列進這一欄；SRD 特性表在該等級列了這項變動時（例如戰士 17 級「動作如潮（兩次使用）、不屈（三次使用）」），在補充段落寫 `tableName`，依職業頁順序和當級能力一起列出（沒有跳轉連結）。當級有子職能力（有 `name` 的；子職的無名補充段落不算）時自動加上「子職特性」：只有子職能力時只顯示「子職特性」；另有職業能力、但不是選擇子職的等級（例如武僧 6 級「真力駐拳，子職特性」），接在職業能力之後。

給予專長選擇的能力寫 `feat`：`level`（屬性值提升，存檔欄位為「職業-level-等級」；19 級「傳奇恩惠」也寫 `feat: level`，選單照列一般專長，角色 19 級起另列 `type: epic` 的傳奇恩惠）或 `style`（戰鬥風格專長）；網站依此決定哪些等級有專長選單，並把選單放進該能力段落。勾選後才給予戰鬥風格專長的選項（聖騎士、遊俠）改在選項寫 `featChoice: true`。

屬性值提升等有專長選單的能力，要接在選單之後的文字（例如 4 級的「施法補充」，額外戲法選單接在它後面）寫在 `afterFeatChoice`，寫法同 `text`；有 `tabletop`／`summary` 時須一併包含這段。額外戲法選單的標籤（例如「施法補充」，顯示為「施法補充：額外吟遊詩人戲法」）寫在同一能力的 `cantripChoiceLabel`，須與 `afterFeatChoice` 裡的粗體標籤一致；選單的等級取自該能力的 `level`。當級沒有可以掛的能力時（例如 10 級的「施法補充」），`cantripChoiceLabel` 寫在無名補充段落上，粗體標籤寫在它的 `text`，選單接在這段之後。該等級的特性表 `cantrips` 須比前一級多（建置會檢查），同一等級只能有一個。網站從 `classRules.cantripChoices` 讀取各等級的選單。

## 跑團提示

被動能力要在跑團模式顯示提示時寫 `hint`（達到能力等級才出現），標題為能力名稱，文字為 `summary`（沒有時為職業頁段落），同一頁籤依職業頁順序：

```yaml
hint: {panels: [skills], hideWhenIncapacitated: true}
summary: 你的敏捷豁免有優勢。
```

- `panels`：`overview`（總覽）、`skills`（技能頁的豁免與檢定）、`spells`（法術頁）、`weapons`（行動頁的武器提示）、`weaponSwitch`（更換武器視窗的契約說明）、`spellCard`（`spellChoices` 選定的法術卡，按來源鍵配對），可寫多個。
- `hideWhenIncapacitated: true`：失能時隱藏（只影響總覽與技能頁籤）。
- `group: defense`：總覽與技能頁的分組放「防禦」（豁免優勢、閃避、減傷、免疫這類，例如險境感知、不屈、反射閃避）；沒寫算「能力提醒」。只用於 `panels` 含 `overview` 或 `skills` 的提示（建置檢查）。
- 選項也可寫 `hint`：勾選該選項時才顯示，標題為選項名稱（例如防守戰術的衝出重圍、多重防禦）。
- 選項可用 `summary` 縮短提示。能力的 `attackSummary` 只在行動與法術頁取代 `summary`。能力與選項的 `hint.append` 依序列出要接在同一列的能力 ID，只接上目前已取得的能力摘要。`hint.after` 讓提示緊接在同檔較早的指定能力提示後。
- `hint.resources` 的條件須全部符合才顯示。每項以 `key` 指定資源，`minimum` 是剩餘量下限，`recoverTo` 在剩餘量低於恢復目標時顯示（數字取上限以內，`max` 表示補滿）。`hint.hideWhileActive: true` 在該能力已啟動時隱藏提示。`restHint` 放在休息時可改選的控制項旁，沿用該選項的休息時機。

達到能力等級後永久、無條件有優勢的 D20 擲骰寫 `advantage`，角色卡在對應文字旁標圓框 A（和護甲等來源的劣勢抵銷）：

```yaml
advantage: [運動, 先攻]
```

- 可寫技能 ID（`character-rules.js` 的 `CharacterSkillAbilities`）、`先攻`，或 `力量豁免`、`敏捷豁免`、`體質豁免`、`智力豁免`、`感知豁免`、`魅力豁免`；建置會檢查。
- 有條件的優勢（「除非陷入失能」「對抗中毒的豁免」）不寫，照舊用 `hint`。

## 子能力

小節有自己的跑團按鈕時（例如牧師引導神力的「神聖火花」、「驅散不死生物」），寫在能力的 `parts`；只是排版分段（例如狂暴的「狂暴期間」）照舊用 `####`。子能力接在能力的 `text` 之後，輸出成帶自己 ID 的小節。

| 欄位 | 必填 | 說明 |
| --- | --- | --- |
| `id` | 是 | 子能力 ID，與能力 ID 共用、全職業不可重複；舊版已有的照抄。 |
| `name` | 是 | 小節標題名稱，例如「神聖火花」。 |
| `activation` | 否 | 標題括弧內的使用方式，例如「魔法動作」，顯示為「神聖火花（魔法動作）」。 |
| `text` | 是 | 職業頁全文，寫法同能力的 `text`，但不可用 `####`。 |
| `tabletop`／`summary` | 否 | 同能力，只在和 `text` 不同時寫。 |
| `actions` | 否 | 跑團按鈕；按鈕文字預設為「等級 N：子能力名稱」，N 是外層能力等級（子職檔加「（簡稱子職）」）。 |

- 子能力的等級同外層能力；不可再有 `parts`、`resource`、`options`、`choose`。資源寫在外層能力，按鈕以 `resource` 引用。
- 按鈕寫了 `resource` 時，跑團版標題自動加上「，消耗 1 次［資源名稱］」（資源名稱是定義該資源的能力名稱，例如「神聖火花（魔法動作，消耗 1 次引導神力）」），不必寫 `tabletop`。
- 子職追加的同類效果（例如「維持生命」）照舊是子職檔的獨立能力，按鈕寫同一個 `resource` 即可共用次數。

## 選項與跑團按鈕

- `options` 是可勾選的選項，網站依此決定勾選框所屬職業與可用等級（能力等級）、缺項提醒與互斥：`choose: 1` 的選項互斥（勾選一項時取消其他項）；達到能力等級仍未勾選時提醒「職業名＋能力名稱尚未選擇。」，提醒名稱和能力名稱不同時寫 `choiceName`（例如戰鬥風格的「戰鬥風格類型」，下拉選擇卡片的「元素親和傷害類型」）。勾選後給予專長選擇的選項（例如「選 1 個戰鬥風格專長」）寫 `featChoice: true`，玩家自行管理專長時不提醒。
- `options` 的勾選框寫 `changeOn: rest`（短休或長休後可改選）時，休息對話框的選項說明取自選項的跑團段落（建置自動產生，不必寫 `actions`）；同時自動標記為同一選擇組；不能改選、但仍屬同一選擇組的（例如神佑打擊）寫 `choiceGroup: true`。
- 選項自己的跑團按鈕寫在選項底下（`options[].actions`，例如神佑打擊的「神聖打擊」）：勾選該選項且達到能力等級才出現，說明為選項文字，按鈕文字預設為「等級 N：選項名稱」。同一能力的能力層 `actions` 與選項層 `actions` 只能擇一。
- `options[].attackNote`：勾選後加進武器攻擊備註的文字（例如 `+1d8光/黯傷害`）。這段字串會存進角色資料、取消勾選時靠相同字串移除，列在 ID 基準檔，不可改字。高等級改用另一段字時寫 `attackNoteByLevel: { 14: +2d8光/黯傷害 }`（神聖打擊、原初打擊）：達到等級後換成這段，其他等級的字串一律移除，同樣列在基準檔、不可改字。
- 依已選魔能祈喚出現的按鈕寫 `invocation`（須已選此祈喚）與 `requiresInvocation`（另須已選的先決祈喚），值是魔能祈喚小節的 `id`（例如 `warlock-thirsting-blade`、`warlock-pact-of-the-blade`；建置檢查存在）。祈喚勾著而且生效（先決條件符合）才出現。
- `actions[].label` 省略時為「等級 N：名稱（子職）」；按鈕名稱隨等級改變時寫 `label: { byLevel: { 5: 等級 5：焚燒不死生物 } }`，從該等級起改用此文字，更低等級使用省略時的文字。
- 跑團動作按鈕全部來自內容檔（能力、子能力、選項與附錄小節的 `actions`），同一分頁內依職業頁順序排列；出現條件只看等級、勾選的選項與魔能祈喚。
- 按鈕的跑團說明只顯示勾選中的選項段落時（例如狩獵目標）寫 `selectedOptionOnly: true`；未勾選時提示「請在職業能力中選擇能力名稱。」。
- `append: [能力 ID]`：達到該能力等級後，把那個能力的跑團段落接在這個按鈕的說明後面（例如偷襲接靈巧打擊、妙手的神出鬼沒）。職業能力的按鈕可以接子職能力，網站只在選了那個子職時接上；子職能力的按鈕不可接其他子職的能力（建置會檢查）。
- `tabletopHidden: true`：跑團模式不顯示此按鈕（例如本能飛撲已併入狂暴說明，只保留 key 給舊偏好）；`tabletopAlso: action`：跑團模式另外在該分頁顯示同一個按鈕（例如吟遊詩人激勵也列在動作分頁）。
- 魔能祈喚本身的按鈕（例如刃之魔契、鏈主賦能）寫在契術師附錄的小節，加上 `source: invocation`：按鈕來源顯示「魔能祈喚」，說明為整段祈喚文字，須已選擇該祈喚。
- 武器攻擊備註：選項的 `attackNote` 在勾選且達到能力等級時自動加進主手／副手攻擊備註。不需勾選、達到等級就生效的能力（聖騎士 11 級聖光打擊）把 `attackNote` 寫在能力本身；只對近戰武器有效時加 `attackNoteWeapons: melee`（遠程武器不加，手動填寫的攻擊名稱對不到遠程武器時當作近戰）。同樣列在基準檔、不可改字。
- 由 `tabletop-druid.js` 操作的按鈕寫 `druidOperation`：`shape`（荒野形態變形）、`companion`（荒野夥伴）、`aid`（大地之援）。
- 卡片選項（`optionStyle: cards`，且沒有選項層 `actions`）的 `text` 可空一行分成多段：第一段接在勾選框之後，其餘段落接在卡片標題列下方（例如原初使命的巫祝）。

## 可收合小節

預設收合、點標題才展開的小節（例如施法的「擴充與替換法術書」）寫在能力的 `collapsible`，每項有 `name`（粗體標題）與 `text`（寫法同能力的 `text`，但不可用 `####`）。接在能力的 `text` 之後、子能力之前。跑團說明與總覽照舊讀取整段（含可收合小節），所以有 `collapsible` 的能力不可寫 `tabletop`／`summary`。

## 表格

能力的 `text`（與 `tabletop`）可用標準 GFM 表格，前後各空一行：

```markdown
| 法術位環階 | 術法點消耗 | 最低術士等級 |
| --- | --- | --- |
| 1 | 2 | 2 |
```

- 第一列是表頭，第二列只能寫 `---`（不支援對齊冒號），儲存格不可空白，也不可含 `|`（因此不能放數值標記）。
- 每個表格的外框依出現順序寫在能力的 `tables`：`label` 是表格的無障礙名稱（必填），`style` 是進程表樣式（例如 `spell-slot`，對應 `css/base.css` 的 `rule-table-shell--spell-slot`、`rule-progress-table--spell-slot`）。`text` 的表格數量須等於 `tables` 的項數；`tabletop` 也相同，或完全不寫表格（表格在只限職業頁的小節時，例如荒野形態的野獸形態進程表）。
- 外框的其他欄位（皆可省略）：

  | 欄位 | 說明 |
  | --- | --- |
  | `kind` | 有 `style` 時的表格種類：`progress`（預設，進程表）；`reference` 時表格只加樣式名稱的 class（例如大地結社的 `druid-terrain-spells`）。 |
  | `rowHeaders` | `true`：表身每列第一格是列標題（`<th scope="row">`，例如地貌、德魯伊等級）。 |
  | `rowHeaderSuffix` | 接在每個列標題後、只在窄螢幕顯示的文字，例如 `級`（儲存格只寫 `2`）。須有 `rowHeaders`。 |
  | `cellLabels` | 表身資料欄（不含列標題）依序的欄位名稱，窄螢幕版面顯示在每格上方，例如 `[已知形態, 最大 CR, 飛行]`。 |
  | `cellLines` | 資料格依這個分隔字拆成一行一項，分隔字不顯示，例如大地結社地貌表的 `、`（每格一行一個法術）。 |
- 跑團說明與總覽不顯示表格。需要把表格內容變成跑團文字時，用 `values` 的 `fromTable` 從表格組出文字，再在表格後面單獨寫一段 `{名稱|}`（整段只在跑團顯示）。預設顯示所有列。引用 `slotCreation` 指定的表格時，只顯示目前職業等級已解鎖的環階。例如術士魔力泉湧的 `{slotCreationCosts|}`，`join` 是換行，2 級時只顯示「1 環：2 點（2 級起）」，3 級再增加第 2 環。
- 網站要照表格計算時（目前只有術士魔力泉湧的生成法術位），在能力寫 `slotCreation: {table: 1}`：建置從這個能力文字的第幾個表格讀出「法術位環階、術法點消耗、最低術士等級」三欄（都是整數，環階 1～9 由小到大），放進 `classRules` 能力的 `slotCreation`（`[{ slotLevel, cost, minLevel }]`），跑團的轉換視窗照這張表扣點與判斷等級。表格仍只寫一次。

## 下拉選擇卡片

能力要讓玩家從下拉選單選一個值（例如元素親和的傷害類型）時寫 `select`，接在內文與選項之後：

| 欄位 | 必填 | 說明 |
| --- | --- | --- |
| `id` | 是 | 下拉選單 ID，會寫進存檔與分享網址，不可改名。 |
| `placeholder` | 是 | 未選擇時的提示文字（空值選項）。 |
| `choices` | 是 | 可選的值，每項 `{ value: acid, name: 強酸 }`；`value` 會寫進存檔，不可改名。 |
| `text` | 否 | 卡片說明，寫法同 `text`，但不可用 `####`。 |
| `restChange` | 否 | 休息時可改選：`shortRest`、`longRest` 或 `either`（例如邪魔淬體）。跑團休息視窗會列出這個選單，標題用能力的 `choiceName`（沒有時用能力名稱）。 |

跑團說明與總覽照舊讀取整段（含卡片說明），所以有 `select` 的能力不可寫 `tabletop`／`summary`。

## 選擇與固定獲得

能力要玩家做的選擇（選幾個、從哪裡選）寫 `picks`；取得能力或勾選選項就固定獲得的項目寫 `grants`。網站依此決定欄位數、可選項目與缺項提醒，快速創角也讀同一份資料，不另寫規則。

```yaml
- id: rogue-thieves-cant
  level: 1
  name: 盜賊黑話
  grants:
    languages: [{ id: thieves-cant, field: language-extra-1 }]
  picks:
    - { kind: language, count: 1, from: any, exclude: [thieves-cant], fields: [language-extra-2] }
```

| `picks[]` 欄位 | 說明 |
| --- | --- |
| `kind` | `weaponMastery`（武器精通）、`expertise`（技能專精）、`skill`（技能熟練）、`language`（語言）、`spellbookSpell`（免費加入法術書的法術）。 |
| `count` | 要選幾個：數字，或特性表欄位名稱（例如 `weaponMastery`，數量隨等級增加）。 |
| `from` | 可選範圍：`proficient`（已熟練的武器或技能；武器精通、專精用）、`class`（職業初始技能清單）、`any`（全部；語言為一般與稀有語言），或列出技能名稱（專精時再限縮於已熟練的技能，例如法師的學者）。 |
| `weapons` | 武器精通：限定武器類型，`melee` 只能選近戰武器（例如野蠻人）。 |
| `exclude` | 語言：不能選的語言（語言選單的 value）。 |
| `fields` | 語言：沿用既有存檔欄位 ID（例如 `language-extra-2`），數量須等於 `count`。 |
| `changeOn` | 可改選的時機（`longRest`、`levelUp`），說明用。 |
| `school`、`maxLevel` | `spellbookSpell`：限定的法術學派與環階上限。 |

- 武器精通：職業頁的能力段落輸出選單，存檔欄位自動產生「能力 ID-pick-序號」（例如 `fighter-weapon-mastery-pick-1`），欄位數是 `count` 在 `maxLevel` 以內的最大值；網站只顯示目前等級的數量，其餘欄位保留值但隱藏。選項是職業熟練（`proficiencies.weapons`）且有精通屬性的武器，值為武器名稱；選了精通武器後，攻擊列的精通標籤只顯示在所選武器上（一個都沒選時全部顯示）。
- 專精沿用技能列的專精勾選框（職業有 `expertise` 選擇時才顯示勾選框）；語言使用 `fields` 的欄位，這兩種沒有新的存檔欄位。
- 缺項提醒：武器精通與職業額外語言，達到能力等級仍未選滿時提醒。`skill`（先祖學識、額外熟練項）與 `expertise` 由 `proficiency-check.js` 和其他來源的技能一起配對後提醒；它不適用時專精退回只比勾選框總數。`spellbookSpell`（塑能學者）無法分辨法術的來源，只有資料、網站不提醒。
- `grants`（能力層）目前只支援 `languages`：`[{ id: 語言, field: 顯示此語言的欄位 ID }]`。
- 選項的 `grants`：`weapons`（`[martial]` 等武器類別）、`armor`（`light`／`medium`／`heavy`／`shield`）、`cantrips`（`{ count, list: 職業 ID, label }`，額外戲法的數量與法表；`label` 是法術來源、缺項提醒與 PDF 顯示的名稱，未寫時用選項名稱。數量 1 是選項下方的戲法選單，欄位 `選項 ID-cantrip`，例如魔術使；2 以上在角色能力視窗與法術頁選，欄位 `class-選項 ID-cantrip-序號`，例如受祝福的勇者）、`checkBonus`（`{ skills, ability, min }`，這些技能檢定加上屬性調整值，至少 `min`）。勾選且達到能力等級才生效。
- 欄位 ID（`fields`、語言的 `field`、自動產生的武器精通欄位、職業工具欄位）會寫進存檔與分享網址，列在 `class-id-baseline.json` 的 `fields`，不可改名。

## 插入點

網站程式要在能力段落內插入自己的控制項（例如吟遊詩人逸聞子職「魔法發現」的法術選單）時寫 `mount`，在內文、選項與下拉選擇卡片之後輸出一個空容器 `<div id="ID" class="ID" aria-label="說明">`：

```yaml
mount: { id: bard-magical-discoveries, label: 魔法發現法術選擇 }
```

`id` 是網站程式尋找容器用的 DOM ID（同一職業內不可與選項、下拉選單 ID 重複），改名時須一併搜尋網站程式；`label` 是給螢幕報讀的說明。容器只用於職業頁與跑團說明的排版，不進 `classRules`。

## 附錄

不屬於任何等級的參考小節（例如術士的「超魔法選項」、契術師的「魔能祈喚選項」）寫在職業檔的 `appendix`，接在所有能力之後。每項有 `name`（標題）與 `text`（可用 `####` 小節，不可有表格）；小節要讓網站讀取或有自己的跑團按鈕時，改寫成 `parts`（保留順序），`text` 只寫小節之前的說明（可省略）。

網站做成選擇卡片的附錄寫 `kind`：`metamagic`（術士超魔法）、`invocations`（契術師魔能祈喚）。卡片內容、可選等級與給予的法術都讀取各小節，職業能力頁籤不顯示這段。**卡片勾選框依小節順序編號並寫進存檔**：只能在最後新增小節，不可刪除或調換順序；小節名稱也會寫進存檔與跑團偏好，不可改字。玩家自己寫的魔能祈喚、超魔法不寫進內容檔，走「自創房規資料庫」總覽，接在這些卡片最後（工程入口見 [HOMEBREW.md](../docs/HOMEBREW.md)）。

| 欄位 | 必填 | 說明 |
| --- | --- | --- |
| `id` | 魔能祈喚必填；其他有 `actions` 時 | 小節 ID，與能力 ID 共用、全職業不可重複；舊版已有的照抄。魔能祈喚一律要寫（`warlock-<SRD 英文名>`），網站判斷特定祈喚用它；「序號=id」記在 `class-id-baseline.json` 的 `invocations`，不可改。 |
| `name` | 是 | 小節名稱，例如「刃之魔契」。 |
| `prerequisite` | 否 | 先決條件，標題顯示為「名稱（先決條件：…）」。 |
| `detail` | 否 | 沒有先決條件時接在名稱後的標題文字，例如超魔法的「－消耗：1 術法點」。 |
| `level` | 否 | 可選擇此小節的最低職業等級（魔能祈喚的「契術師等級 5+」寫 `level: 5`）；省略為 1。 |
| `cost` | 超魔法必填 | 超魔法消耗的術法點（1～5），跑團超魔法區的「使用」按鈕照這個數扣點；只用於 `kind: metamagic`，`detail` 須寫成「－消耗：N 術法點」（建置檢查一致）。 |
| `repeatable` | 否 | `true`：可重複選擇（例如苦痛魔爆）。 |
| `spell` | 否 | 選擇後給予的法術：`{ id: mage-armor, use: at-will }`；`use` 為 `at-will`（隨意施放）或 `once`（每次長休 1 次）。 |
| `text` | 是 | 內文，寫法同 `text`，不可有表格；`####` 只輸出標題、不另包小節（例如書之魔契的「戲法與儀式（持有書時）」）。 |
| `actions` | 否 | 跑團按鈕，說明為此小節。附錄沒有等級，按鈕須寫 `level`；按鈕文字預設為小節名稱。 |
| `requires` | 否 | 魔能祈喚的先決祈喚：同一份附錄另一個小節的 `id`（例如魔能斬擊寫 `warlock-pact-of-the-blade`）。沒勾或不生效時不能勾；已勾的保留、標「先決條件不符・不生效」。`prerequisite` 文字要寫出「「那個祈喚的名稱」」（建置檢查）。 |
| `grants` | 否 | 魔能祈喚勾著而且生效時的效果，鍵與形狀照自訂內容的給予，目前開 `darkvision`（呎）、`advantage`（目標清單，含「專注」）、`movement`（同專長的 `movement`）。網站當成效果來源「名稱（魔能祈喚）」，和其他來源一起算（黑暗視覺取最大等）。 |
| `hint`、`summary` | 否 | 魔能祈喚的跑團提示：`hint` 同職業能力（`panels`、`group`、`hideWhenIncapacitated`），標題為祈喚名稱，文字為 `summary`（一句話；小節本文太長，有 `hint` 時寫）。`summary` 只給提示用，要和 `hint` 一起寫。 |

超魔法的小節照舊版換行排列（跑團的瞬發法術說明依此分段），其他附錄的小節之間與小節內不換行。

## SRD 版

職業頁可另放 SRD 5.2.1 的繁中直譯，做法比照法術與怪物的 `srd` 區塊：寫在職業檔與子職檔各自的 `srd`，職業頁標題列右側出現「網站版｜SRD 版」切換（唯讀，頁尾註明譯自 SRD 5.2.1）。沒有 `srd` 的職業不顯示切換。目前有野蠻人（狂戰士道途）、吟遊詩人（逸聞學院）、牧師（生命領域）、德魯伊（大地結社）、戰士（勇士）、武僧（散打鬥士）、聖騎士（奉獻之誓）、遊俠（獵人）、盜賊（妙手）、術士（龍族術法）、契術師（邪魔宗主）與法師（塑能師），十二個職業都有。

```yaml
# 職業檔
srd:
  overview: |
    **野蠻人核心特質**

    | --- | --- |
    | 關鍵屬性 | 力量 |
    ……

    ### 成為野蠻人……

    #### 作為 1 級角色

    - 獲得「野蠻人核心特質」表中的所有特質。
    ……
  features:
    - level: 1
      name: 狂暴
      text: |
        你能讓一股名為「狂暴」的原初力量灌注全身，……

# 子職檔
srd:
  title: 野蠻人子職：狂戰士道途
  intro: |
    _化狂暴為暴烈怒火_

    走上狂戰士道途的野蠻人，……
  features:
    - level: 3
      name: 狂怒
      text: |
        ……
```

| 欄位 | 說明 |
| --- | --- |
| `srd.overview` | 「職業」頁籤的 SRD 版：核心特質表、成為某職業、職業特性前言與特性表。可用 `### `、`#### ` 小標。和網站版的創角資訊、特性表一樣不依等級篩選。 |
| `srd.features` | 「特性」頁籤的 SRD 版，每項 `level`（1–20，可超過 `maxLevel`）、`name`（顯示為「N 級：名稱」）、`text`，依等級排列。 |
| 子職 `srd.title`、`srd.intro` | 子職標題與說明（不可有小標或表格），接在職業能力之後。 |
| 子職 `srd.features` | 子職能力，等級不低於職業的 `subclassLevel`。所屬職業須有 `srd`。 |
| `srd.appendix` | 附錄頁籤（術士「超魔」、契術師「魔祈」）的 SRD 版，每項 `name`、`text`。`name` 須與本職業某個寫了 `kind` 的 `appendix` 的 `name` 相同（例如「超魔法選項」），顯示在該頁籤 SRD 版的最上方；`text` 可用 `#### ` 小標（各選項名），不可用 `### ` 小標與側欄，不依等級篩選。職業有 `srd` 時，每個寫了 `kind` 的 `appendix` 都要有對應的一項，沒有這類附錄的職業不寫。 |

- 寫法是 SRD 直譯用的 Markdown 子集，同法術的 `srd.body`：段落（空行分隔）、「- 」清單、`_斜體_`、`**粗體**`、GFM 表格；第一列直接寫 `| --- | --- |` 分隔列的表格沒有表頭（核心特質表）。分隔列之前可以有兩列以上的表頭（施法職業特性表的「各環階法術位」）：表頭格可留空，空格在上一列只佔一欄的表頭格正下方時併入上方（跨列），否則併入同列左邊的表頭格（跨欄）；內容列的儲存格不可空白。施法職業的法術列表（說明與各環法術表）接在 `srd.overview` 尾端；原文寫在職業能力之後的其他小節（術士的「超魔法選項」、契術師的「魔能祈喚選項」）寫在 `srd.appendix`。原文框起來的補充（側欄，例如聖騎士的「違背誓言」）寫成每行以 `> ` 開頭的區塊，段落之間用只有 `>` 的行分隔，第一段可寫 `> ### 標題` 當側欄標題，內文只能是段落與清單；顯示成有外框的區塊，放在所屬能力內文的最後。不可寫 HTML 或數值標記 `{…|…}`；能力的 `text` 除了側欄標題不可有小標。
- 提示框：段落與清單可寫 `[[名稱]]`，只限規則說明（`rules/tips.yaml` 的 `entries` 的鍵），點了顯示該詞條的說明；狀態與野獸提示框不支援，標題、表格不可寫，也不可包在斜體或粗體內。目前用在各職業 19 級「傳奇恩惠」的建議選擇（例如 `建議選擇[[戰鬥造詣恩惠]]。`），七個傳奇恩惠專長的 SRD 譯文寫在同一個詞表，名稱須與這裡寫的相同。SRD 版是直譯，只連到同樣譯自 SRD 的詞條，不連網站自己寫的規則說明。
- 英文對照：能力標題（`srd.features` 的 `name`）、子職標題（`srd.title`）、選項標題（`#### ` 小標）、行首的小標（`_小標。_`、`**小標。**`）、能力內的表名與側欄標題，都在中文後面空一個半形空格接 SRD 的英文原名，給讀者對照，例如 `name: "狂暴 Rage"`、`_淬毒 Poison（消耗：1d6）。_`、`#### 謹慎法術 Careful Spell`。等級表、內文、結構性標題（成為某職業、法術列表）與 `srd.appendix` 的 `name`（要和網站附錄名稱相同）不加。
- 只供顯示：網站程式不從譯文讀取規則，譯文段落不帶 `data-feature-id`（職業頁找能力位置仍看網站版）。機制、選項與跑團文字一律寫在網站版欄位。
- 職業頁依等級篩選的規則與網站版相同（同一個函式）：有選等級時只列到該等級、未選等級時列出全部；子職段落只顯示目前選擇的子職。
- 只限公開內容包（私人內容包寫 `srd` 時建置失敗）。`npm run build` 產生根目錄的 `class-srd.generated.js`（職業 ID → HTML），網站第一次切到「SRD 版」時才載入，離線版內嵌；`class-content.generated.js` 的 `classSrdClasses` 列出有 SRD 版的職業。

## 特殊機制

一般欄位表達不了的特殊排版寫 `behavior: <名稱>`，對應 `tools/class-content/behaviors/<名稱>.js`，並在 `text` 中把要特殊排版的小節標題寫成 `#### 標題 {#名稱}`（名稱同 `behavior`，只能有一個）。這個小節不照一般小節輸出，改由 behavior 依小節內的段落與清單產生；標記缺少、名稱不符或小節內容不符時建置失敗。網站程式只需要插入點或標記時，改用 `mount`（見「插入點」）或網站功能標記 `[文字]{標記名}`（見「文字寫法」）。

- `wild-shape-known-forms`：荒野形態的 `#### 已知形態 {#wild-shape-known-forms}` 小節（依序為說明段落、推薦段落、規則清單）輸出成已知形態區塊（推薦框等排版），並在區塊末端接上「查看其他動物」的野獸清單；緊接其後須有一個小節（變形規則），會加上分隔樣式。野獸清單不寫進內容檔，由怪物資料庫算出：類型為野獸、不是集群、CR 1 以下（`character-rules.js` 的 `isDruidWildShapeCandidate()`，跑團模式的 `getDruidBeastForms()` 用同一個判斷與排序：CR 低到高，同一 CR 沒有飛行的在前）；清單之後接只供查閱的野獸（第二層收合：其他野獸，集群不列）。

## 職業層級的欄位

- `shortName`：`{ medium: 野蠻, narrow: 蠻, pdf: 蠻 }`，兼職時特性視窗的職業頁籤依寬度選用（全名 → 兩字 → 一字）；`pdf` 是 PDF 角色紙職業欄的一字簡稱（兩個以上職業時「蠻5/武3」，可以和 `narrow` 不同，沒寫時用 `narrow`）；網站經 `character-rules.js` 的 `getClassShortName()` 讀取。
- `primaryAbility`：`{ all: [敏捷, 感知] }` 顯示為「敏捷與感知」；`{ any: [力量, 敏捷] }` 顯示為「力量或敏捷」。也是兼職先決條件看的屬性（`getClassPrimaryAbilities()`，最低值是兼職規則的 `minimumScore`）。
- `spellcasting.progression`：`full`（全施法者）、`half`（半施法者）、`pact`（契約魔法）、`none`（子職可以再給三分之一施法，見「子職」）。
- `spellcasting.ability`（選填）：這個職業通常用的施法屬性（`智力`／`感知`／`魅力`），只用來提示（兼職時法術頁兼職職業那一列沒選施法屬性時的灰字「通常用感知」），網站不自動帶入；不會施法的職業不能寫（建置檢查），私人職業沒寫就沒有提示。
- `progression.<欄位>.format`：特性表顯示格式，`{}` 代入數值，例如 `+{}`（+2）、`{}d6`（1d6）、`1d{}`（1d8，數值是骰面）。
- `progression.<欄位>.hidden: true`：不在職業頁特性表顯示這一欄，網站計算照常讀取。用在 SRD 特性表沒有這一欄、改以能力名稱標示次數的資源（例如戰士的 `actionSurgeUses`、`indomitableUses`，SRD 表寫「不屈（兩次使用）」）。仍須包含 1 級（還沒有時寫 `null`）。
- 網站依欄位名稱讀取的特性表欄位：`cantrips`（戲法數量）、`preparedSpells`（準備法術數量）、`spellSlots1`～`spellSlots9`（各環法術位，網站讀到九環；開放某一環時要有該環的網站版法術，建置會檢查）；契約魔法（`pact`）為 `spellSlots`（法術位數量）與 `spellSlotLevel`（法術位環階）；契術師的 `invocations`（魔能祈喚數量）。改名會讓網站讀不到。
- `hitDie`、`saves`、`spellcasting.progression` 也供網站計算生命值、豁免熟練與是否具施法能力；`skills` 供快速創角的技能選擇。
- `weapons`、`armor`、`tools` 是創角頁的顯示文字；機制資料寫在 `proficiencies`，改其中一邊時另一邊要一併修改：
  - `weapons`：`{ categories: [simple, martial], martialWithProperty: [靈巧, 輕型] }`，`martialWithProperty` 是另外熟練的軍用武器屬性（武器資料的屬性名稱）。
  - `armor`：`[light, medium, heavy, shield]`，沒有時寫 `[]`。
  - `tools`：`{ fixed: 盜賊工具, field: 欄位 ID }`，或 `{ chooseFrom: [instrument], count: 3, field: 欄位 ID 前綴 }`（工具組 ID 見 `content/srd/equipment/tools.yaml`，欄位為前綴加序號）。
  - 網站依此判斷武器與護甲熟練、武器精通可選的武器與職業工具欄位；守護者、哨衛等選項的額外熟練寫在選項的 `grants`。契術師刃之魔契的軍用武器與武僧的武藝仍由網站程式處理。
- `multiclass`：之後才加入這個職業（兼職）時取得的項目，照 SRD 各職業的「作為兼職角色」；生命骰一律取得、1 級能力照特性表，不必寫。`weapons`、`armor`、`tools` 是顯示文字，`skills` 是從職業技能清單（`skills.from`）選幾項，機制資料寫在 `proficiencies`（形狀同職業的 `proficiencies`，工具不寫 `field`），文字與機制資料要成對，建置會檢查；只有生命骰的職業寫 `multiclass: {}`。網站經 `getClassMulticlassProficiencies()` 讀取。
- `equipment`：起始裝備，A、B 二擇一。職業頁的（A）列由建置依 `items` 組成（以「、」連接，最後接「N 金幣」），套組名稱自動加上內容物提示框（內容物取自 `content/srd/equipment/inventory.yaml` 的 `packs`）；職業頁點（A）（B）與快速創角都依此把物品加進物品欄。
  - `A`：`{ items: [...], gold: 15 }`；有兩種以上組合時寫 `options: [{ id, label, items, gold }]`（例如戰士的力量型、敏捷型；`id` 會寫進快速創角草稿，不可改名，列在 `class-id-baseline.json` 的 `equipmentOptions`）。
  - `items` 的每一項：裝備說明的品名，數量寫成「名稱 ×n」（例如「箭矢 ×20」）；裝備說明沒有的物品寫 `{ name: 法術書, weight: 3 }`（每件磅數）；擇一的物品寫 `{ choose: 樂器擇一, tools: [instrument] }`（從工具組選，工具組 ID 見 `content/srd/equipment/tools.yaml`）或 `{ choose: 聖徽, from: [聖物匣, 徽章, 護身符] }`（從列出的品名選），`choose` 是顯示文字。
  - `B`：`{ gold: 75 }`。
  - 品名須對得到物品欄的目錄（裝備說明的品名或 `inventory.js` 的別名），`validate-spell-search.js` 會在網頁中逐項檢查。
- `values`：公式只能用數字、`d`、四則運算、`max()`／`min()`／`floor()`（無條件捨去，例如 `floor({level} / 2)`）／`ceil()`（無條件進位）與 `{數值}`，例如 `"{rageDamage}d6"`、`"max(1, {chaModifier})"`。公式中另可引用屬性調整值 `{strModifier}`、`{dexModifier}`、`{conModifier}`、`{intModifier}`、`{wisModifier}`、`{chaModifier}`（沒有屬性值時視為 0；文字中不可直接引用）。
  跑團顯示要加字樣時寫 `{ formula: "8 + {proficiencyBonus} + {wisModifier}", format: "（DC {}）" }`，`{}` 代入計算結果；`format` 的前後空白也會保留（夾在中文之間時用來和數值區隔，例如 `" {} 點"`）。同一個數值要在不同地方顯示不同字樣時另取名稱，例如 `rageUsesText: { formula: "{rageUses}", format: "{} 次" }`；只引用一個特性表欄位且該等級為「-」時保留頁面文字。骰子公式顯示為「1d8 + 3」（有常數項時一律顯示正負號，0 顯示「+ 0」）。
  屬性值或等級未填時，屬性調整值視為 0、等級視為 1；要改顯示其他文字時寫 `blank: "…"`，寫 `blank: keep` 則保留頁面文字。flow 寫法（`{ … }`）中含 `{}` 的字串須加引號。
  `{ formula, format }` 可加 `minLevel`，從指定職業等級起才在跑團文字中代入，未達時保留標記原文。例如武僧的 `{patientDefenseTempHp|}` 從 10 級起才補上臨時生命值的骰式。這個門檻只影響文字顯示，其他公式或資源引用該數值時仍照常計算。
  跑團顯示的是依等級變化的文字（不是數字）時寫 `{ byLevel: { 5: 短休或長休後全部恢復 } }`：從該等級起換成此文字，更低等級保留頁面文字；這種值只能用在文字，不可用於公式或次數。
  由表格組成的文字寫 `{ fromTable: { feature: 能力 ID, row: "{1} 環：{2} 點（{3} 級起）", join: "\n" } }`：`{1}`、`{2}`… 代入表格每一列的第 1、2… 欄，`table` 可指定該能力文字中的第幾個表格（預設第 1 個）；同樣只能用在文字。

## 不可改名的 ID

選項的 `id`、起始裝備組合的 `id`、下拉選單的 `select.id` 與選項值、動作的 `key`／`legacyKeys`、`resource.key`、子職 `id` 會寫進存檔、分享網址或跑團偏好；選項的 `attackNote` 會寫進角色的攻擊備註；子職法術的來源識別碼（見「能力給予的法術」）會寫進角色的法術清單。改顯示文字沒關係，這些 ID 不可改。

這些 ID 都列在根目錄的 `class-id-baseline.json`（私人內容包另有 `content/private/class-id-baseline.json`）；專長、背景、種族、法術、怪物資料庫、魔法物品與物品欄品項（裝備品名）各有 `feat-id-baseline.json`、`background-id-baseline.json`、`race-id-baseline.json`、`spell-id-baseline.json`、`bestiary-id-baseline.json`、`magic-item-id-baseline.json`、`equipment-id-baseline.json`（見各節）。ID 不見、改名或新增而基準檔沒更新時，建置會失敗。確定是刻意新增時執行：

```bash
npm run build -- --update-id-baseline
```

## PDF 角色紙

PDF 匯出讀取內容檔：職業與子職名稱、生命骰、`weapons`、`armor`（勾選輕甲／中甲／重甲），以及職業特性欄的「等級 N：能力名稱」（子職能力加「（簡稱）」，不列「選擇子職」的能力）。

- 同等級要寫在同一行的能力各加 `pdfMerge: true`，依職業頁順序以「、」連接，例如「等級 1：狂暴、無甲防禦」。
- 有 `options`（不含 `changeOn` 與 `featChoice` 的選項）或 `select` 的能力，勾選或選擇的項目接在標題後，例如「等級 1：神聖使命／守護者」。

## 額外攻擊

執行攻擊動作時可以攻擊好幾次的能力寫 `extraAttack: {attacks: 次數}`（額外攻擊 2、戰士兩次額外攻擊 3、三次額外攻擊 4）；只限契約武器的魔能祈喚另加 `pactWeapon: true`（饑渴魔刃、饕餮魔刃）。兼職時不同來源不疊加：動作頁只留次數最多的按鈕，只限契約武器的那顆只在次數比較多時另外留（action-panel.js）。

## 能力的資源

`resource` 定義能力的使用次數，跑團模式的資源區依此顯示與恢復（達到能力等級才出現）。`label` 是資源區顯示的名稱（例如聚氣凝神的「專注點」），省略時用能力名稱；恢復說明（例如「短休回 1 次，長休全回。」）由 `recover` 自動產生。`uses` 是次數（固定數字，或特性表欄位／`values` 名稱），`recover` 是短休（`short`）、長休（`long`）恢復的次數，`all` 為全部；恢復方式隨等級改變時，另寫 `recoverByLevel: { 5: { short: all, long: all } }`，從該等級起整個取代 `recover`。點數池（例如聖療，每次可消耗任意點數）另寫 `kind: points`，此時 `uses` 是點數池總量。

長休預設全部恢復；`recover.long` 寫數字時長休只恢復該次數（高等神聖干預的等待每次長休減 1，見 `TabletopMode.getDivineInterventionLockout`）。自動產生的恢復說明不適用時寫 `note`，`{名稱}` 換成目前數值（特性表欄位或 `values`）。完成短休時可選擇恢復其他資源的能力（奧術回想、術法復甦、自然恢復）寫 `restChoice`，跑團模式的休息視窗依此提供選項：

```yaml
resource:
  key: wizard-arcane-recovery
  uses: 1
  recover: {long: all}
  restChoice: {when: shortRest, restores: spellSlots, budget: arcaneRecoveryBudget, maxSlotLevel: 5}
  note: 完成短休時，恢復環階總和最多 {arcaneRecoveryBudget} 的已消耗法術位（法師等級一半，進位；單一法術位最高 5 環）。每次長休前只能使用 1 次；完成長休後恢復。
```

- `restores: spellSlots`：恢復法術位，環階總和不超過 `budget`（`values` 的公式，例如 `arcaneRecoveryBudget: ceil({level} / 2)`），`maxSlotLevel` 是單一法術位的最高環階。
- `restores: points`：恢復 `target` 資源的點數，最多 `budget` 點（例如術法復甦的 `target: sorcerer-sorcery-points`）。

## 其他法表與能力施法

- `extraSpellLists: [cleric, druid, wizard]`：取得此能力後，本職業一環以上的準備法術也可從這些職業法表挑選，仍算本職業的法術（吟遊詩人「魔法奧祕」）。戲法不受影響。網站經 `getClassSpellListIds()` 讀取。
- `freeCast: { resource, maxLevel, lists, excludeCastingTimes }`：不消耗法術位的施法方式（牧師「神聖干預」）。跑團施法視窗對環階不超過 `maxLevel`、在 `lists` 法表上（省略為本職業）、施法時間不只是 `excludeCastingTimes` 的法術多一種施法方式，扣 `resource`（本職業某能力的 `resource.key`，建置會檢查）的次數。網站經 `getClassFreeCastFeatures()` 讀取。

## 武器精通的替換

- `masteryOptions: [推離, 削弱, 緩速]`：取得此能力後，用能使用精通屬性的武器攻擊時可以改用的精通屬性（戰士「戰術大師」）。跑團行動頁的武器備註在武器本身的精通後面，列出其中武器沒有的幾種。網站經 `getClassMasteryOptions()` 讀取。

## 跑團開關狀態

職業或子職能力用自己的 `id` 登記為狀態，`state.label` 是總覽的名稱。開始所需的資源、消耗點數和穿戴條件寫在 `state.start`，同一能力的動作可用 `state: start` 開關。狀態的效果摘要與純顯示時限分別寫在 `state.summary` 和 `state.duration`。提前結束的條件寫在 `endsOn`，也可依能力擁有者的職業等級寫 `endsOnByLevel`。

能力、職業勾選選項或專長的條件給予寫成 `stateGrants: [{ state: 狀態 ID, grants: { … } }]`。`hint.while` 與專長 `hints[].while` 用相同的狀態 ID。建置檢查引用與各種給予的形狀。固定數值、抗性、優勢等暫時給予可用，熟練、語言、最大 HP 等常駐給予寫在原有的 `grants`。荒野形態專用給予用 `druid-wild-shape`。武器、徒手、技能與法術的狀態加值由跑團畫面套用。

## 抗性與休息

- `resistances: [poison]`：達到能力等級就有的傷害抗性；寫在選項上時勾選該選項才有。
- `resistancesByChoice: { control: druid-land, choices: [{ value: arid, resistances: [fire] }, …] }`：依下拉選單目前的值給予抗性（例如自然守護看地貌選單，邪魔淬體看自己的 `select`）。
- 以上都列在跑團總覽的「抗性」（`getClassResistances()`），不要再另寫內容相同的 `hint`。
- `exhaustionRecovery: { shortRest: 1 }`：完成短休時減少的力竭等級（例如不知疲倦），跑團短休自動套用。長休減 1 是通則，不用寫。

## 能力給予的法術

`spells` 列出能力給予的法術（例如始終準備），`id` 是法術 ID，須指向本次建置有 `site` 區塊的法術。基準檔只保護永久 ID。`freeUses` 是免費施放次數，可寫數字或特性表欄位名稱。`level` 是取得該法術的職業等級（省略時同能力等級，例如子職法術的 5 級、7 級）。

主職能力的 `spells` 隨職業等級自動加入。來源鍵預設為 `class-<能力 ID>-<法術 ID>`，建置會檢查重複並納入永久 ID 基準。只有主職沿用既有存檔鍵時才指定 `sourceKey`。有 `freeUses` 的次數在長休恢復。儀式法術若不能透過該能力以儀式施放，寫 `ritualAllowed: false`。可自選法術與其他特殊機制仍需核對施法流程。

能力讓玩家自己選法術、之後始終準備並可免費施放時（例如法師 18 級「爐火純青」、20 級「成名法術」）寫 `spellChoices`：

```yaml
spellChoices: {from: spellbook, use: at-will, castingTime: action, rings: [1, 2]}   # 爐火純青
spellChoices: {from: spellbook, use: once, recover: short, rings: [3, 3]}         # 成名法術
```

| 欄位 | 說明 |
| --- | --- |
| `rings` | 每一格的法術環階，格數就是可選幾個法術。存檔鍵依序為「class-<能力 ID>-<序號>」（例如 `class-wizard-spell-mastery-1`），列在 `class-id-baseline.json` 的 `fields`。 |
| `from` | `spellbook`（法師法術書裡的法術，只用於法師）或 `class`（本職業法表）。 |
| `use` | `at-will`：以原環階隨意施放，升環時消耗更高環的法術位。`once`：每次休息可免費以原環階施放 1 次，其他時候消耗法術位。 |
| `recover` | `use: once` 的免費次數何時恢復：`long`（長休，預設）、`short`（短休或長休）。 |
| `castingTime` | 選填，只能選施法時間包含它的法術（`action`、`bonus-action`、`reaction`）。 |

- 選單在角色能力視窗的該能力段落（`class-features-ui.js`），選擇存在 SpellManagement 的職業特性戲法（`__spellManagement.classFeatureCantrips`，autosave、JSON、分享都帶），職業切換時跟著職業選項記憶。網站經 `getClassSpellChoices()` 讀取。
- 選好、且仍符合條件的法術由 `spell-sources.js` 加進法術清單（職業來源，不佔準備數量）；不符合條件（例如從法術書移除）的選擇保留並在選單標示「（不符合條件）」，但不給予法術，缺項提醒照常提醒。
- 手動管理法術時不提供選單與法術（同其他來源法術）。

子職能力的 `spells` 由網站自動加入角色的法術清單（目前子職、達到法術的等級才加入），環階取自法術資料；寫了 `freeUses` 時可免費施放，長休恢復。較高等級的能力讓已給予的法術可以免費施放時（例如龍族術法 18 級「與龍同行」的龍族召喚術），在該能力再列一次這個法術並寫 `freeUses`：網站只讓原本那一筆多出免費次數，不另加一筆，來源識別碼不變。依下拉選單給予不同法術時（例如大地結社依地貌）改寫 `spellsByChoice`：

```yaml
spellsByChoice:
  control: druid-land          # index.html 的下拉選單 ID，選項值須存在於該選單
  choices:
    - value: arid
      name: 旱地               # 法術來源顯示為「大地結社・旱地」
      spells:
        - id: fire-bolt
        - id: fireball
          level: 5
```

子職法術的來源識別碼「subclass-職業-名稱-…」會寫進角色的法術清單，名稱是子職名稱（依下拉選單時接「・選項名稱」），列在 ID 基準檔：子職名稱或選項名稱改字前須處理舊資料相容。舊版識別碼和子職名稱不同時寫 `spellSourceKey`（例如邪魔宗主沿用舊版的 `spellSourceKey: 邪魔`）。

## 專長

異獸之友的夥伴篩選條件與等級上限在 `beast-friend.yaml` 的 `companion`，挑選介面與怪物建置工具共用同一份條件。

每個專長一個檔：`content/srd/feats/<英文檔名>.yaml`（例如 `grappler.yaml`），格式定義是 `content/schema/feat.schema.json`。選填 `menuOrder` 指定選單順位（正整數，同一選單不得重複），未填者依檔名排在最後。角色卡的專長選單與說明、自訂背景與快速創角的起源專長、跑團動作、PDF 專長欄都由這裡產生。

玩家在角色卡上自己寫的專長與子職（選單「自創房規資料庫」總覽，`user-content.js`）是另一條路：存在裝置上的自訂內容庫，不是內容檔，也不進基準檔，ID 一律以 `user-` 開頭，所以內容檔的 ID、能力 ID、資源與動作 key 都不可以用 `user-` 開頭（建置檢查）。工程入口見 [HOMEBREW.md](../docs/HOMEBREW.md)。

```yaml
# yaml-language-server: $schema=../../schema/feat.schema.json
id: 擒抱者
source: srd
type: general
prerequisite: { abilities: [str, dex] }
effects:
  - name: 屬性提升
    text: 力量或敏捷擇一 +1（最高 20）。
  - name: 重拳擒抱
    text: 每回合 1 次，徒手打擊命中時可同時造成傷害並[[擒抱]]目標。
  - name: 攻擊優勢
    text: 對被你[[擒抱]]的目標攻擊具有[[優勢]]。
actions:
  - { mode: action, label: 重拳擒抱, key: dynamic-action-feat-curated-1cls37s, level: 4 }
pdf: [擒抱者(通用), 拳打抱/打抱優]
```

| 欄位 | 說明 |
| --- | --- |
| `id` | 專長 ID（中文名），也是畫面上的專長名稱。檔名與 ID 無關：只用小寫英文、數字與連字號，SRD 專長用 SRD 5.2.1 的英文名（例如 `magic-initiate`），擴充專長依中文字義另取。會寫進存檔、JSON、分享網址與快速創角草稿，不可改字（列在 `feat-id-baseline.json`）；網站程式判斷特定專長時也用 ID（例如 `hasSelectedFeat("警覺")`）。 |
| `source` | 內容來源（`srd`／`extended`，同背景）。`extended` 的選單文字與說明副標加上來源標籤，說明最後加上來源說明；字樣由 `character-rules.js` 的 `getContentSourceLabel`、`getContentSourceNotice` 決定；選單文字「醫療兵(起源・擴充)」由 `formatContentSourceName` 產生（半形括號，類別與來源以「・」連接）。 |
| `quickBuildIntro` | 起源專長與戰鬥風格必填的創角短評，其他類別不填。 |
| `type` | 類別：`origin` 起源專長、`general` 通用專長、`style` 戰鬥風格專長、`epic` 傳奇恩惠。決定哪些專長選擇列出它（背景與種族的起源專長、屬性值提升的等級專長（通用與傳奇恩惠）、戰鬥風格，以及自行管理專長的分類選單），選單文字「擒抱者(通用)」與說明副標由此產生；類別字樣由 `character-rules.js` 的 `getFeatTypeLabel` 決定，新增類別時須一併加上字樣，否則建置失敗。 |
| `prerequisite` | 通用專長與傳奇恩惠的先決條件，擇一：`abilities`（其中一項屬性值達 13）、`heavyArmor: true`（具重甲訓練）、`spellcasting: true`（具施法能力）。不符合時專長列顯示警示；副標的條件文字（例如「4 級以上；力量或敏捷 13+」）由此產生，前面的等級門檻是類別決定的（通用 4 級、傳奇恩惠 19 級，`character-rules.js` 的 `getFeatTypeMinLevel`）。角色等級未達 19 級時，傳奇恩惠不列在專長選單上（自動與自行管理都是，自行管理連分類也不列），已選的值保留並照常列出。 |
| `repeatable` | `true` 時可多次選擇。 |
| `grantsSpellcasting` | `true`：此專長提供施法來源（例如魔法學徒）。自創背景（自訂內容庫）選了這個起源專長時，角色視為有施法來源（顯示施法屬性欄、可選須具施法能力的專長）。 |
| `skillChoice` | 此專長給的技能熟練選擇，只供技能／工具缺項提醒計算（玩家仍在技能頁自己勾，沒有新的存檔欄位）：`count`（項數）、`from`（`any` 或技能 ID 清單）；`orTool: true` 表示每一項也可以改選工具（熟習）；`expertiseIfProficient: true` 表示所選技能若已熟練就改為專精（尋物好手，只能用在 `count: 1`、`from` 是清單時）。說明文字仍寫在 `effects`，兩邊要一致。 |
| `effects` | 效果，依說明順序，顯示為粗體「名稱：內容」。`text` 是一行文字，可用 `[[提示]]`（技能、規則或狀態名稱，例如 `[[優勢]]`、`[[擒抱]]`）；`list` 是接在後面的「·」清單；`after` 是空一行的補充段落（有 `list` 時接在清單之後），多段寫成清單、每段之間空一行。 |
| `actions` | 跑團按鈕：`mode`（`action`／`bonus`／`reaction`／`movement`）、`label`、`key`（進跑團隱藏偏好，不可改字，列在基準檔）、`level`（達到才出現，省略為 1）。說明預設是與 `label` 同名的效果內容，`effects` 可改列多個效果（每段寫「名稱：內容」，段落之間空一行）；需要另寫時用 `tabletop`（純文字，可換行）。`proficiencyValue: true` 時，已選等級就把說明中的「熟練加值」換成數值。`useResource: true` 時，說明區的「使用能力」扣此專長的次數資源 1 次（專長要有 `resource`，建置檢查）。`dice`（選填）是說明區「擲骰」按鈕的骰式，寫法同角色卡自訂專長按鈕的骰式（`1d4`、`1d8+{力量}`、`{熟練}d6`），建置用 `user-content-templates.js` 的 `parseDiceTemplate` 檢查。 |
| `grants` | 選了此專長（而且可用）就實際生效的給予，形狀同角色卡自訂專長的 `grants`，讀取端一律經 `character-rules.js` 的 `getActiveEffectSources()`：`weapons: { categories, items, withProperty }`（武器熟練，三種寫法取聯集：`categories` 是 `simple`／`martial`／`improvised`（臨時武器，命中加熟練加值）／`special`；`items` 是 `weapons.yaml` 的武器名稱，建置檢查，例如鐵索使的 `[鏈條（武器）]`；`withProperty` 是 `[{ categories: [simple, martial], properties: [finesse, light…] }]`，屬性符合任一即可；特殊武器只有 `categories` 含 `special` 或 `items` 指名才熟練）、`unarmedStrike: { dice, freeHandsDice, type, ability }`（徒手打擊：骰子 1d4～1d12，`freeHandsDice` 是雙手都空時的骰，`type` 是 `bludgeoning`／`piercing`／`slashing`（省略為鈍擊），`ability` 是 `str`／`dex`／`strOrDex`（省略為力量），至少寫一項；每個來源是一種徒手攻擊，和武藝、魔法物品有兩種以上時玩家在裝備頁選，預設骰子最大的）、`tools: N`（工具熟練名額，技能頁提醒「還要填工具 N 項」，不限定種類，例如苦中作樂）、`movement: { swim, climb, fly, hover, minimum }`（呎數或 `speed`＝等於步行速度；跑團速度格第二行與速度的計算說明列出，各來源同一種取最大，例如跑酷高手的 `climb: speed`）、`meleeThrown: [一般, 遠]`（只給內容檔專長，自訂內容的給予沒有：持用的近戰武器沒有投擲時攻擊列多「投擲 (射程 20/60)」，命中傷害不變，徒手、武藝、臨時武器不套用，例如活俠忘形）；第 7 步的固定加值（形狀同自訂內容的給予，角色卡、跑團、荒野形態與 PDF 一起算，計算說明列出「名稱／專長」）：`acBonus: { value, condition? }`（AC 加值；`value` 是 1～10、`proficiency` 或 `{ ability, minimum: 1 }`；`condition` 是 `armor`／`noArmor`／`noShield`／`unarmored`，省略是一律，例如防禦的 `{ value: 1, condition: armor }`）、`unarmoredAc: { ability 或 base, condition }`（無甲 AC，和職業無甲防禦擇優）、`mediumArmorDexMax: 3`、`speedBonus: { value, condition? }`（呎，5～60；`condition` 是 `notHeavyArmor`／`unarmored`，例如迅捷步法的 `{ value: 10 }`）、`hitPoints: { perLevel }` 或 `{ fixed }`（例如強韌體魄的 `{ perLevel: 2 }`）；7b：`saveBonus: { value, saves? }`（沒寫 `saves` 是全部豁免）、`checkBonus: { value, skills? }`（沒寫 `skills` 是所有屬性檢定，也加先攻）、`initiativeBonus: { value }`（例如警覺的 `{ value: proficiency }`）、`attackBonus: { attack?, damage?, weapons? }`（命中、傷害至少一個，`weapons` 是 `melee`（近戰含徒手）或 `ranged`（遠程武器，看武器定義），省略是所有武器；例如箭術的 `{ attack: 2, weapons: ranged }`）、`spellBonus: { attack?, dc? }`（只有固定數字）。其他給予（豁免、抗性等）的鍵還沒開放（規劃 21.10）。說明文字仍寫在 `effects`，兩邊要一致。 |
| `resource` | 次數資源（一個專長最多一個），形狀同角色卡自訂專長：`key`（`feat-` 開頭，跑團記住用了幾次，不可改字，列在基準檔）、`label`（資源名稱，省略時是專長名稱）、`uses`（`{ kind: fixed, count }`、`{ kind: proficiency }` 熟練加值、`{ kind: ability, ability }` 屬性調整值至少 1）、`recover.short`（短休 `0` 不恢復、`1` 恢復 1 次、`all` 全部；長休一律全部恢復）。選了而且可用時出現在跑團資源區，休息恢復照職業資源（`character-rules.js` 的 `getCharacterResourceSpecs`）。 |
| `spells`、`spellAbility` | 給予法術（形狀同角色卡自訂專長，選了而且可用時列在法術頁、不占準備名額）：`spells` 一列一個指定的法術 `{ spell, use, level? }`（`use` 是 `prepared` 始終準備、`longRest` 每長休免費 1 次、`proficiency` 每長休免費熟練加值次、`shortRest` 每短休或長休免費 1 次、`shortRestProficiency` 每短休或長休免費熟練加值次、`atWill` 隨意施放；法術要有網站版，建置檢查），來源識別碼是「專長 ID-s<序號>」，序號照清單從 1 起算，不可調換順序；`spellAbility` 是施法屬性：`{ kind: sheet }`（角色卡的，省略時同此）、`{ kind: fixed, ability }`、`{ kind: choose, from: [wis, cha] }`（玩家在專長列選）。例如異獸之友的動物交談。 |
| `truesight` | 真實視覺呎數。技能頁感官取所有來源的最大值。 |
| `hints` | 跑團提示（選了而且可用時出現）：`label`（粗體標題）、`text`（`{熟練}` 換成目前的熟練加值，`{熟練十倍}` 為其十倍）、`panels`（`overview` 總覽、`skills` 技能、`weapons` 行動、`spells` 法術、`shortRest` 短休、`longRest` 長休、`longRestComplete` 長休完成後）、`castSlotLevels`（在法術頁之外，也於消耗指定環階法術位的施法確認視窗顯示）、`group`（總覽與技能頁的分組：`defense` 防禦、省略是能力提醒；法術頁不分組，防禦類排在專注提示前面、其他排在後面）、`hideWhenIncapacitated: true`（失能時隱藏）、`when: heavyArmor`（只在穿重甲時出現）。例如警覺、醫療兵、重甲減傷的「裝甲吸收」。角色卡上自訂專長的跑團提示是同一種東西，寫在每項效果裡。 |
| `pdf` | PDF 專長欄的各行，第一行是空間不夠時只列的標題。省略時只有一行「名稱(類別)」。魔法學徒選了法表後，PDF 改列「法師表2戲1環」這樣的一行，這裡的行是還沒選法表時的提示。 |

- 建置檢查檔名與選單順位、只有通用專長與傳奇恩惠可寫 `prerequisite`、`skillChoice` 的技能 ID、效果名稱不重複、動作的效果存在、動作 key 的分頁與 `mode` 相同且不重複、`[[提示]]` 是已知名稱；背景的起源專長須是 `type: origin`。
- `feat-id-baseline.json` 列出專長 ID、專長選擇的存檔欄位（`feat-choice-<來源>`、`derived-feat-<來源>`）、快速創角草稿的專長名稱（含背景的「魔法學徒（牧師）」）、跑團動作 key 與次數資源 key。
- `npm run build` 產生根目錄的 `feat-content.generated.js`：`featRules` 是結構化規則（類別、來源、可否重複、先決條件、跑團動作），`featText` 是組好的顯示文字（選單文字、說明 HTML、純文字說明、PDF 行、跑團說明）。網站經 `character-rules.js` 的 `getFeatRules`、`getFeatText`、`getAllFeatRules` 讀取，不從顯示文字反推規則。
- 依專長計算的數值（強韌體魄的 HP、迅捷步法的速度等）仍寫在網站程式，以專長 ID 判斷；跑團提示寫在 `hints`。

## 背景

每個背景一個檔：`content/srd/backgrounds/<背景 ID>.yaml`，格式定義是 `content/schema/background.schema.json`。

```yaml
# yaml-language-server: $schema=../../schema/background.schema.json
id: acolyte
name: 侍僧
source: srd
abilities: [int, wis, cha]
feat: { id: 魔法學徒, spellList: cleric }
skills: [洞悉, 宗教]
tool: 書法工具
equipment:
  A:
    items: [書法工具, 書籍（禱文）, { choose: 聖徽, from: [聖物匣, 徽章, 護身符] }, 羊皮紙 ×10, 祭袍]
    gold: 8
  B: { gold: 50 }
description: |
  你曾在神殿、修院或其他宗教場所度日，……
```

| 欄位 | 說明 |
| --- | --- |
| `id` | 背景 ID，須等於檔名。會寫進存檔、JSON、分享網址與購點紀錄，不可改名（列在 `background-id-baseline.json`）。 |
| `name` | 背景名稱，最多四字。 |
| `source` | 內容來源（必填）：`srd` 出自 SRD 5.2.1；`extended` 是本站另外撰寫的內容，選單名稱、背景頁與快速創角卡片會加上來源標籤，背景頁另顯示說明。標籤字樣由 `character-rules.js` 的 `getContentSourceLabel` 決定，名稱加標籤的寫法（例如「耕者(擴充)」）由 `formatContentSourceName` 產生。之後可再增加其他值。 |
| `abilities` | 可調整的三項屬性 ID（`str`、`dex`、`con`、`int`、`wis`、`cha`），購點與快速創角依此限制背景加值。畫面顯示為「智力、感知、魅力」。 |
| `feat` | 起源專長，寫專長 ID（`content/srd/feats` 的起源專長，ID 是中文名）。魔法學徒寫成 `{ id: 魔法學徒, spellList: 職業 ID }`，`spellList` 是法術列表（`cleric`、`druid`、`wizard`），畫面顯示為「魔法學徒（牧師）」。起源專長有 `grantsSpellcasting`（例如魔法學徒）時，背景也讓角色具有施法能力。 |
| `skills` | 兩項技能 ID（`character-rules.js` 的 `CharacterSkillAbilities`，目前是中文名），畫面自動加上提示框。 |
| `tool` | 工具熟練：工具 ID（`content/srd/equipment/tools.yaml` 的工具名稱），或 `{ chooseFrom: 工具組 ID }` 從該組擇一（例如士兵的 `gaming`，畫面顯示「擇一賭具：……」，依工具目錄順序）。 |
| `equipment.A` | 預設裝備：`items` 是各項物品的純文字（例如「羊皮紙 ×10」），`gold` 是金幣數（顯示在最後，例如「8 金幣」）。擇一的工具寫 `{ toolChoice: true }`（只能用在 `tool` 為 `chooseFrom` 的背景），顯示為「賭具擇一」，快速創角換成玩家選的工具。擇一的物品寫 `{ choose: 聖徽, from: [聖物匣, 徽章, 護身符] }`，顯示為 `choose` 的文字，點按（A）時在視窗選；快速創角直接給 `choose` 這個通稱品項。 |
| `equipment.B` | 只有 `gold`（目前都是 50 金幣）。 |
| `description` | 背景描述，一段文字。可用 `**粗體**` 與 `[[提示]]`，不可有 HTML、數值標記或換行。 |

- 角色卡選單自動使用背景 `name` 和來源標籤。`menuOrder` 排角色卡選單，`quickBuildOrder` 排創角卡片。兩者都是選填正整數，各自檢查重複，省略時依檔名排在最後。
- 建置檢查技能、工具與工具組、專長（須是起源專長）、法術列表的職業是否存在。
- `npm run build` 產生根目錄的 `background-content.generated.js`：`backgroundRules` 是結構化規則（含 `source`），`backgroundText` 是組好的顯示文字。網站經 `character-rules.js` 的 `getBackgroundRules`、`getBackgroundText`、`getBackgroundSource` 讀取，不從顯示文字反推規則。
- 自訂背景不是內容檔：作品在自訂內容庫（`user-content.js`，ID `user-bg-…`），掛成同樣的規則結構（`backgroundRules[作品 ID]`，來源 `user`），來源標籤是「自創」（只在選單分組、分享頁與總覽出現；內容檔的 `extended` 才是「擴充」）。內建背景 ID 不能用 `user-` 開頭（建置檢查）。

## 快速創角

[quick-build.yaml](srd/quick-build.yaml) 維護快速創角專用的推薦與短評，格式見 [quick-build.schema.json](schema/quick-build.schema.json)。背景卡片順序見各背景檔。陣營沿用角色卡選單的順序與名稱，短評只寫說明。

- 職業類型的標題與引導句寫在 `classTypeCopy`。有 `classTypes` 的職業須為每個類型提供完整的 `職業ID:類型ID` 推薦配點（`abilityPresets`），其他職業直接用職業 ID。未另指定配點的背景會沿用同一配置的預設分數，依該背景可選的屬性安排加值。
- `levelOneDefaults` 只列要預填的職業與選項。法術填職業法表的法術 ID，法師的準備法術須在推薦法術書內，起始法術書的名額取自 [wizard.yaml](srd/classes/wizard.yaml) 的 `progression.initialSpellbook`。精通填符合職業熟練與選擇限制的武器名稱，祈喚沿用草稿值（職業附錄 ID 去掉 `warlock-`）。這些清單不決定可選名額，也不取代玩家已填的選擇。
- 起源專長與戰鬥風格短評必須寫在各專長檔的 `quickBuildIntro`。武器精通短評以精通名稱為鍵，不必重寫名稱前綴。主手說明只涵蓋 `loadouts` 中同一組裝備可選多種主手的武器。建置會核對以上清單是否與選項一致。
- `loadouts` 要對應職業起始裝備 A 的每個選項。建置會用物品欄解析選擇及數量，核對護甲、主手及每個主手至多一個副手。雙手武器不能搭配副手，同名雙持須有兩件。

## 種族

每個種族一個檔：`content/srd/races/<種族 ID>.yaml`，格式定義是 `content/schema/race.schema.json`。種族頁、角色卡計算、跑團動作與提示、PDF 種族特質欄、快速創角的種族資料都由這裡產生。

```yaml
# yaml-language-server: $schema=../../schema/race.schema.json
id: dwarf
name: 矮人
quickBuildIntro: 中型。毒素傷害減半，黑暗中可視物（120 呎），可感知石地上的震動。
source: srd
creatureType: 人型生物
sizes:
  - { size: 中型, height: 約 4-5 呎高 }
speed: 30
darkvision: 120
description: |
  矮人身形矮壯、蓄長鬚，……
traits:
  - { id: darkvision, name: 黑暗視覺 }
  - id: dwarven-resilience
    name: 矮人體魄
    text: 對抗[[中毒]]狀態的豁免具有優勢，受到的毒素傷害減半。
    resistances: [poison]
    hint: { panels: [skills], summary: 對中毒狀態的豁免有優勢。 }
  - id: stonecunning
    name: 石中精妙
    text: 使用**附贈**獲得 60 呎**震顫感知**，……使用次數＝熟練加值，長休後恢復。
    resource: { key: dwarf-stonecunning, uses: proficiencyBonus }
    actions:
      - { id: stonecunning, mode: bonus, label: 石中精妙, key: dynamic-bonus-race-m9n3bt, resource: dwarf-stonecunning }
pdf:
  lines: [黑暗視覺120呎, 毒素抗性, ……, "限用{proficiency}次"]
```

### 種族欄位

| 欄位 | 說明 |
| --- | --- |
| `id` | 種族 ID，須等於檔名。會寫進存檔、JSON 與分享網址，不可改名（列在 `race-id-baseline.json`）。 |
| `name`、`source` | 種族名稱（最多四字）與內容來源（`srd`／`extended`，同背景）。 |
| `quickBuildIntro` | 必填。快速創角的種族卡片短評。 |
| `creatureType`、`sizes`、`speed` | 種族頁開頭的三行。`sizes` 有兩項時（人類、提夫林）角色卡顯示體型選單，預設第一項；只有一項時體型固定。 |
| `speed` | 速度（呎）。角色卡的基礎速度欄預設 30；種族或所選血統的速度不是 30 時（歌利亞、木精靈 35）以內容檔為準。 |
| `darkvision` | 黑暗視覺（呎），跑團技能頁顯示。`id: darkvision` 且沒寫 `text` 的特質，文字自動產生「你擁有 N 呎黑暗視覺。」。 |
| `languageOptions` | 額外開放選擇的語言（語言代號，例如提夫林的 `infernal`）；須是 `sheet-utils.js` 語言清單的標準語言，或標了 `raceOption` 的稀有語言（語言 1、2 下拉裡平時隱藏停用）。 |
| `description` | 種族介紹，純文字，段落之間空一行。 |
| `choice` | 血統等下拉選擇（每個種族最多一個，見下方「血統選擇」）。 |
| `traits` | 特質，依種族頁順序（見下方「特質」）。 |
| `pdf` | PDF 種族特質欄（見下方「PDF」）。 |

### 特質

| 欄位 | 說明 |
| --- | --- |
| `id`、`name` | 特質 ID（種族內不可重複）與名稱（種族頁小節標題）。 |
| `text` | 種族頁內文：單行段落與「- 」清單，可用 `**粗體**` 與 `[[提示]]`。跑團動作的說明預設也用這段文字（純文字，清單項目以「  - 」開頭）。 |
| `level` | 達到此等級才有效（資源、動作、飛行），例如龍翔天際、巨化形體的 5。 |
| `choice: true`、`afterChoice` | 在此特質的文字之後顯示血統選擇（表格或各選項小節）；`afterChoice` 是接在表格後的文字。 |
| `resource` | 跑團資源。`key` 進存檔（列在基準檔）；`uses` 是數字或 `proficiencyBonus`；`recover: { short: all }` 表示短休也全部恢復。`kind: checkboxes` 是角色卡上的勾選框（`container` 為外框 ID，`checkbox` 為勾選框 ID 前綴，`requiresChoice` 表示選了血統才出現）；`kind: inspiration` 是長休獲得英雄激勵。 |
| `actions` | 跑團按鈕：`key` 進跑團隱藏偏好（列在基準檔，不可改字）、`mode`、`label`、`resource`（資源 `key` 或勾選框的 `container`）、`level`、`className`、`tabletopOnly`、`proficiencyValue`。說明和特質文字不同時寫 `tabletop`；`tabletopSuffix` 空一行接在說明後；需依角色數值計算的說明寫 `behavior`（由 `action-panel.js` 的同名函式產生）。 |
| `hint` | 跑團提示：`panels`（`overview`／`skills`／`weapons`／`spells`）與 `summary`，標題為特質名稱。種族選項也能寫 `hint`，只顯示所選項目的提示。`hint.resource` 指定動作使用的資源 key 或勾選容器 ID，次數用完就隱藏。豁免優勢、減傷這類寫 `group: defense`（放「防禦」組，例如矮人體魄），沒寫算「能力提醒」。 |
| `advantage` | 達到特質等級後永久、無條件有優勢的擲骰（例如侏儒狡黠的 `[智力豁免, 感知豁免, 魅力豁免]`），寫法同職業能力的 `advantage`；只對特定狀態或來源的優勢不寫。 |
| `spells` | 種族特質給予的法術（例如提夫林的奇術）：`spell` 是法術 ID，`level` 是取得等級，`freeUses` 是免費施展次數；戲法或環階由法術目錄決定。 |
| `resistances` | 固定的傷害抗性（傷害類型 ID，例如 `poison`），名稱由 `character-rules.js` 的 `getDamageTypeLabel` 決定。 |
| `skillChoice` | 用技能 ID 清單或 `any` 選一項技能熟練。現有創角流程只支援一個 1 級技能選擇。 |
| `feat` | 目前限人類 1 級起源專長選擇。填 `key: human-origin` 與 `label`，專長欄位 `feat-choice-human-origin` 會進存檔。 |
| `hpPerLevel`、`carryMultiplier`、`longRest`、`flight` | 每級 HP 上限加值、負重倍數、長休視窗開頭的文字（例如「傳思 4 小時」）、達到等級後跑團移動頁顯示飛行。 |

### 血統選擇

`choice` 的 `id` 是 `index.html` 的選單 ID，也是存檔欄位名；`label` 是選擇的名稱（選單、未選提醒、PDF 匯出標題）；`draftField` 是快速創角草稿存放此選擇的欄位名（`quickBuildLabel` 是快速創角上的名稱）。`display.type` 決定種族頁的呈現：`ancestry-table`（名稱＋傷害的格子表，寫 `columns`）、`lineage-table`（依等級列出法術的表）、`sections`（每個選項一個小節，選項寫 `text`）。

每個選項：

| 欄位 | 說明 |
| --- | --- |
| `value` | 選單值，進存檔，不可改字（列在基準檔）。 |
| `name`、`subtitle` | 種族頁上的名稱（表格欄名、小節標題）；有 `subtitle` 時標題為「名稱（subtitle）」。 |
| `label`、`pdfLabel`、`draftValue` | 角色卡選單文字（預設 `name`）、PDF 欄的名稱（預設 `label`）、快速創角草稿的值（預設小節標題；進草稿與綠背確認，不可改字，列在基準檔）。 |
| `short`、`description` | 種族介紹中的血統說明，顯示為「簡稱：說明」。 |
| `damage`、`resistance`、`speed`、`darkvision` | 吐息與表格的傷害文字、傷害抗性（傷害類型 ID）、速度、黑暗視覺（取代種族的值）。`lineage-table` 的 1 級格會自動列出速度、黑暗視覺與抗性。 |
| `spells`、`cantripChoice` | 血統法術（表格依等級列出法術名稱）、1 級自選戲法（例如高等精靈：`field` 為選單 ID、`spellList`、`default`、表格小字 `detail`）。 |
| `actions`、`pdf` | 選了此項才出現的跑團按鈕（只用於 `sections`）；PDF 依等級插入的行。 |

- 種族與血統選項自動取自內容檔。新增血統或自選戲法的存檔欄位時，在 `index.html` 對應 `data-race-option-for` 列放有 `data-character-field` 的 `select`。血統選單留空，戲法選單只留空白項，欄位 ID 不可重複。選了血統後，種族頁只顯示該選項（建置在相關格子與小節加上 `data-race-choice-option`）。
- 私人內容包目前不支援種族：`content/private/races/` 存在時建置會失敗。

### PDF

`pdf.lines` 是 PDF 種族特質欄的各行。字串可用 `{proficiency}`（熟練加值，未填等級為 P）、`{choice}`（所選血統的 `pdfLabel`，未選時為 `choiceFallback`）、`{conModifier}`、`{breathSaveDc}`、`{breathDice}`。`{ choice: 等級, fallback: [...] }` 插入所選血統選項 `pdf` 中該等級的行（未選時用 `fallback`）；`{ minLevel: 等級, lines: [...] }` 只在等級達到或未填等級時出現。

### 建置與讀取

- 建置檢查技能、法術、自選戲法、語言、資源與動作的對應，以及 `race-id-baseline.json`（種族 ID、血統選單與選項值、草稿欄位與值、跑團動作 key、資源 key、勾選框前綴、種族法術來源識別碼）。
- `npm run build` 產生根目錄的 `race-content.generated.js`：`raceRules` 是結構化規則，`raceText` 是組好的顯示文字（種族頁 HTML、跑團純文字、動作說明、提示、PDF 行）。網站經 `character-rules.js` 的 `getRaceRules`、`getRaceText`、`getAllRaceRules`、`getRaceChoiceOption` 讀取，不從顯示文字反推規則。
- 種族卡片說明寫在種族的 `quickBuildIntro`。`draftField` 為 `lineage` 或 `legacy` 時，每個選項的 `quickBuildIntro` 填血統短評，依選項值查找。完成摘要的速度、體型、黑暗視覺、血統抗性與法術沿用種族規則及法術目錄。目前種族法術須經血統選單建立來源。龍裔與提夫林的血統須有 `resistance`，提夫林另須有 `short`。

## 法術

法師護甲、樹膚術、大步奔行、橡棍術的持續效果在 `site.persistentEffect`，經 `SpellCatalog.getPersistentEffect()` 讀取。調整機制時也要核對玩家閱讀的說明。生效、解除與角色狀態由程式處理。

每個法術一個檔：`content/srd/spells/<法術 ID>.yaml`，格式定義是 `content/schema/spell.schema.json`。收錄 SRD 5.2.1 全部 339 個法術。上半部是規則欄位（只寫一次）；下半部是文字區塊：

- `site`：網站版，玩家實際使用的版本（分行條列的說明、跑團擲骰）。**有 `site` 的法術才是角色可用的法術**：職業法表、準備法術、法術書、快速創角、跑團與 PDF 都只看得到它們。規則和 SRD 不同時（例如職業法表）以網站版為準。
- `srd`：SRD 繁中直譯，法術詳情的「SRD 版」（唯讀、沒有擲骰按鈕，頁尾註明譯自 SRD 5.2.1）。
- `en`：SRD 英文原文，只供校對，建置不會送到網站。

只有 `srd`、`en`、沒有 `site` 的法術只供查閱，任何情況下都不能準備或加入角色。目前 339 個法術都有 `site`（六至九環在 2026-11-24 補上），沒有只供查閱的法術；這條路徑保留給之後的內容，回歸測試用假資料測（`tools/regression-reference-only-spells.js`）。

```yaml
# yaml-language-server: $schema=../../schema/spell.schema.json
id: fire-bolt
name: 火焰箭
nameEn: Fire Bolt
source: srd
level: 0
school: evocation
classes: [ sorcerer, wizard ]
castingTime: [ action ]
range: { feet: 120 }
components: [ V, S ]
duration: instantaneous
site:
  outcomes:
    - { kind: damage, attack: spell, formula: 1d10, cantripAt5: 2d10, cantripAt11: 3d10, cantripAt17: 4d10, damageType: fire, autoOnCast: true, context: 命中時傷害 }
  body: |-
    - 向射程內一個生物或物體擲出火焰，對目標進行一次遠程法術攻擊
    - 命中時，目標受到1d10火焰傷害
    - ……
srd:
  body: |-
    你朝射程內的一個生物或物體擲出一團火焰。……

    _戲法升級。_ 當你達到5級（2d10）、11級（3d10）與17級（4d10）時，傷害增加1d10。
en:
  body: |-
    You hurl a mote of fire at a creature or an object within range. …
```

### 規則欄位

| 欄位 | 說明 |
| --- | --- |
| `id` | 法術 ID（spellId），須等於檔名。會寫進存檔、JSON 與分享網址，不可改名；有 `site` 的法術列在 `spell-id-baseline.json`。 |
| `name`、`nameEn` | 中文名、英文名（畫面顯示「火焰箭 Fire Bolt」）。舊存檔以名稱記錄法術時用它們轉成 ID，改字前須處理相容；全部法術的名稱不可重複。網站已有的法術沿用網站名稱。 |
| `formerNames` | 有網站版的法術改過中文名時，列出舊名（例如真擊術 `[ 克敵機先 ]`）。舊存檔記的「舊名」「舊名 英文名」仍轉成同一個 ID；不顯示在畫面上，也不可與任何法術的名稱重複。 |
| `source` | 內容來源：`srd`（須有 `srd` 區塊）、`extended`（本站撰寫）、`private`（私人內容包）。 |
| `level`、`school` | 環階（0 為戲法）；學派：`abjuration` 防護、`conjuration` 咒法、`divination` 預言、`enchantment` 惑控、`evocation` 塑能、`illusion` 幻術、`necromancy` 死靈、`transmutation` 變化。 |
| `classes` | 哪些職業的法表有此法術。法表內依環階、再依 ID 排序，不另寫順序。有 `site` 的法術以網站法表為準；SRD 的職業清單不同時，另寫在 `srd.classes`（聖騎士、遊俠開放到 20 級後，四、五環法術已照 SRD 列入網站法表，目前沒有法術用到）。 |
| `castingTime` | 施法時間，可有多個：`action`、`bonus-action`、`reaction`、`{ minutes: N }`、`{ hours: N }`。例如植物滋長 `[ action, { hours: 8 } ]` 顯示「動作或8小時」。跑團的動作／附贈／反應分頁與法術按鈕上的小標依此決定。 |
| `ritual` | `true`：可儀式施法（顯示「或儀式」）。 |
| `range` | `self` 自身、`touch` 觸及、`sight` 視線內、`unlimited` 無限、`special` 特殊、`{ feet: N }`、`{ miles: N }`。 |
| `components` | `[ V, S, M ]`（依此順序）。有 `M` 時各文字區塊都要寫 `material`。 |
| `duration` | `instantaneous` 立即、`until-dispelled` 直到被解除、`until-dispelled-or-triggered` 直到被解除或觸發、`special` 特殊，或 `{ rounds: N }`（輪；分鐘、小時、天為 `minutes`、`hours`、`days`）；`upTo: true` 顯示「最長」。 |
| `concentration` | `true`：需要專注（顯示「專注，最長…」，跑團追蹤專注）。 |
| `save` | 目標要對抗**你的法術豁免 DC** 的豁免屬性：`wis`，兩種以上寫陣列 `[con, dex]`（照力敏體智感魅的順序，建置檢查）。只標對抗施法者 DC 的豁免；給豁免加值或優勢（祝福術、加速術）、施法者自己做的豁免（異界探知的 DC 15）、對抗你 DC 的屬性檢定（幻術的調查檢定）不標。給予法術判斷要不要讓玩家選施法屬性時讀這個（`SpellCatalog.getSaveAbilities()`）；新增法術時直接手寫。 |
| `usesSpellcasting` | `true`：沒有 `save`、法術攻擊（outcomes 的 `attack: spell`）與 `abilityModifier`，但仍用到你的施法數字：目標對抗你的法術豁免 DC 做屬性檢定（次級幻象的調查檢定）、召喚物或效果用你的法術攻擊或 DC（召喚龍、尋獲坐騎），或用你的施法屬性調整值（英雄氣概、橡棍術、解除魔法）。已有那三種的法術不寫（建置檢查）。和 `save` 一樣給給予法術判斷要不要問施法屬性；新增法術時直接手寫。 |
| `upcast` | `true`：以更高環位施放有額外效果（跑團施法視窗可選更高環位）。網站版說明的最後一條寫「升環施法：…」，建置會核對有沒有這一條。 |

### 文字區塊

| 欄位 | 說明 |
| --- | --- |
| `material` | 材料內容，顯示為「材料: …」。網站版與 SRD 版各寫各的。 |
| `trigger` | 反應或附贈動作的觸發條件，顯示在施法時間後面（「反應動作，當你…」）。反應動作必填。 |
| `body` | 說明。`site.body` 是「- 」開頭的分行條列（前置兩個空白為巢狀）；`srd.body` 是段落（空行分隔）、`_斜體小標_`、`**粗體**`、「- 」清單、`#### 小標` 與表格。開頭的學派、施法時間等標頭由規則欄位自動產生，不寫在 `body`。 |
| `srd.classes` | SRD 的職業清單，只在有 `site`、且與 `classes` 不同時才寫。只用於查閱與搜尋的職業分類（兩者的聯集），不影響職業法表與準備法術。建置檢查職業 ID，`tools/spell-reference/validate.js --srd` 與 SRD 比對。 |
| `site.tabletop` | 跑團版說明（跑團動作分頁與跑團法術詳情）；省略時用 `site.body`。目前沒有法術使用。 |
| `site.wildCompanion` | 德魯伊荒野夥伴施放時的跑團說明（特例，只有 `find-familiar`）：`castingTime`、`components`（不含材料）、`duration`、`body`，學派與射程同法術。只有跑團的荒野夥伴動作與法術頁的荒野夥伴法術詳情使用；SRD 版、法術書、搜尋與其他職業仍是一般版本。 |
| `srd.outcomes` | 只有 SRD 版（沒有 `site`）的法術從魔法物品施放時的擲骰資料，格式同 `site.outcomes`；只補施法當下就有骰子的法術（例如寒冰錐、醫療術），沒有骰子的不寫。不會讓法術變成角色可用的法術（沒有 `playable`，也不進 `spell-id-baseline.json`），畫面仍顯示 SRD 版。 |
| `site.outcomes` | 跑團施法結果（擲骰按鈕）：`kind`（`damage`／`healing`／`temporary-hp`／`attack`）、`formula` 或 `fixed`、戲法升級的 `cantripAt5`／`cantripAt11`／`cantripAt17`（角色 5、11、17 級起改用的骰式）與 `repeatAt5`／`repeatAt11`／`repeatAt17`（次數，例如魔能爆的能量束；後一級須有前一級）、`upcastDice`、`damageType`（或可選的 `damageTypes`）、`autoOnCast`（施法時自動擲骰）、`context` 等，欄位說明見格式定義。 |

- 建置檢查：格式、檔名、名稱不重複、成分與材料、觸發條件、`upcast` 與網站版說明、`outcomes` 的骰式與升環欄位，以及 `spell-id-baseline.json`（只列有 `site` 的法術；新增可用法術或移除 `site` 都須確認後更新基準檔）。
- `npm run build` 產生根目錄的 `spell-content.generated.js`：`spellRules`（全部法術的規則；`playable` 為角色可用；只有 SRD 版的法術有 `srd.outcomes` 時也帶 `outcomes`，經 `SpellCatalog.getItemSpell()`／`resolveCastOutcomes()` 只供物品施法）、`spellText`（網站版的 `desc` 標頭＋說明、`header` 標頭各項、`tabletop`、`wildCompanion`）。網站經 `spell-list.js` 的 `SpellCatalog` 讀取，不從說明文字反推規則。`spell-srd.generated.js` 是 SRD 版的 HTML，網站第一次切到「SRD 版」時才載入，離線版內嵌。英文原文不寫進任何產生檔。
- SRD 譯文的用語與檢查見 [tools/spell-reference/README.md](../tools/spell-reference/README.md)。

### 私人法術（尚未啟用）

私人法術放 `content/private/spells/<法術 ID>.yaml`，格式相同，`source: private`，只需要 `site` 區塊；非 SRD 的直譯與英文原文放 `reference`、`referenceEn`（只在你的電腦上）。**目前建置不讀取這個資料夾**，私人法術不會出現在網站上；啟用時另需私人 ID 基準檔與產生檔。下面是示意（虛構的法術）：

```yaml
# yaml-language-server: $schema=../../schema/spell.schema.json
id: example-spark
name: 示範火花
nameEn: Example Spark
source: private
level: 1
school: evocation
classes: [ sorcerer, wizard ]
castingTime: [ action ]
range: { feet: 60 }
components: [ V, S ]
duration: instantaneous
site:
  body: |-
    - （網站版的分行說明）
reference:
  body: |-
    （中文直譯）
referenceEn:
  body: |-
    (English original)
```

## 怪物資料庫

SRD 5.2.1 的全部怪物（330 隻，M3 分批翻譯寫入；另有法術召喚物異界坐騎，見下方）用新格式重做：`content/srd/bestiary/<id>.yaml` 一隻一檔，格式定義是 `content/schema/bestiary.schema.json`。舊格式的 `content/srd/monsters/`（91 隻）已在 5d（2026-11-30）退役刪掉；德魯伊荒野形態、職業頁的野獸浮層（`[[名稱]]` 查這裡的中文名）與法術頁的野獸按鈕都讀這裡。德魯伊荒野形態：

- 可選清單：類型為野獸、不是集群、CR 1 以下（`character-rules.js` 的 `isDruidWildShapeCandidate()`／`getDruidBeastForms()`），跑團與職業頁「查看其他動物」同一個判斷；其他野獸（集群除外）在職業頁第二層收合「其他野獸（只供查閱）」依 CR 列出並註明無法變形，跑團模式不顯示。
- 跑團數值由 `BestiaryCatalog.getTabletopView()` 從結構算出（命中、傷害、條件傷害、充能與每日次數、速度、感官、技能、豁免）；寫在句子裡的骰子記號（`{dice:骰式 類型}`，例如衝鋒的額外或替代傷害、吞下的持續傷害）在攻擊條目的 `text`／`hitText` 裡當成條件傷害、其他條目的 `text` 裡當成傷害按鈕，所以這類骰子一定要用記號寫。
- 存檔只記生物 ID 與「生物 ID:條目 ID」（已知形態、目前形態、`beastUsed`、跑團動作 key `druid-beast-<id>-<條目 id>`），和舊的 91 隻同一套，ID 由 `bestiary-id-baseline.json` 把關。存檔裡查不到資料的 ID（不在怪物資料庫、找不到的自創生物）與不在清單的 ID（例如私人內容才能選的形態）都照原值保留，只是不顯示、不能變形、不計入已知數量；目前形態不在清單時視為原形但不清掉，autosave、JSON 與分享都照原樣帶著。
- 法術召喚物（目前只有召喚坐騎的異界坐騎 `otherworldly_steed`，SRD 法術內附的數據塊，不在怪物章；它不是生物，是法術的一部分，只是借用這套格式表達）：頂層寫 `summon: { spell: <召喚它的法術 ID> }`。不列在怪物資料的清單與搜尋（`list()` 預設不含，`{ includeSummons: true }` 才列），`{生物名稱}` 與建置的 `[[名稱]]` 也不認；`get()`、`getRow()`、`renderCard()` 認得，法術頁的野獸按鈕用它；沒有跑團數值（`getTabletopView()` 回傳 null）。只有 summon 可以：不寫 `cr`、`initiative`（資料卡寫「CR 無（XP 0；PB 等於你的熟練加值）」、不寫先攻）；`type` 寫成陣列（施法者選擇，「天界生物、精類或邪魔（由你選擇）」；只限某個類型的條目用既有的 `requires` 寫「僅限邪魔」）；`ac` 寫 `{ base, perSpellLevel }`、`hp` 寫 `{ base, perSpellLevel, hitDie }`（照 SRD 寫成「10 + 每法術環階1」「5 + 每法術環階10（坐騎的生命骰 [d10] 數量等於法術環階）」）；`speedNotes` 寫速度後的括號（「飛行60呎（需4環以上法術）」）。譯文照該法術的 SRD 譯文，M3 的 `verify.js` 不核對它。

只有 SRD 版，而且**資料卡的句子由程式產生**：數字、攻擊、豁免、傷害、次數、施法、法術、狀態都是欄位，`bestiary.js` 在瀏覽器裡由結構畫資料卡（之後的自訂生物共用同一支產生器）；內容檔只寫結構表達不了的中文效果句。英文原文不放進內容檔（只有 `nameEn`），對英文的核對用 `tools/bestiary/verify.js`（見 [tools/bestiary/README.md](../tools/bestiary/README.md)）。

```yaml
# yaml-language-server: $schema=../../schema/bestiary.schema.json
id: giant_spider
name: 巨蜘蛛
nameEn: Giant Spider
self: 蜘蛛                     # 句子裡的簡稱（the spider），{self} 與產生的句子用它當主詞
source: srd
size: large                    # 二選一寫 [ medium, small ]；集群另寫 swarm: tiny
type: beast
alignment: unaligned
cr: "1"                        # XP 與熟練加值由 CR 算；巢穴中的 XP 寫 xpLair
ac: 14
initiative: 3
hp: { average: 26, dice: 4d10+4 }
speed: { walk: 30, climb: 30 }
abilities: { str: 14, dex: 16, con: 12, int: 2, wis: 11, cha: 4 }
skills: { 察覺: 4, 隱匿: 7 }      # saves 只寫和調整值不同的
senses: { darkvision: 60 }
passivePerception: 14
languages: { none: true }

traits:
  - id: spider-climb
    name: 蛛行
    std: spider-climb          # 共用句（_shared.yaml）

actions:
  - id: attack-0
    name: 咬擊
    attack: { kind: melee, bonus: 5, reach: 5 }
    hit: [ { dice: 1d8+3, type: piercing }, { dice: 2d6, type: poison } ]
  - id: web
    name: 蛛網
    uses: { recharge: 5 }
    save:
      ability: dex
      dc: 13
      target: { count: 1, see: true, within: 60 }
      onFail: [ { condition: restrained, until: 蛛網被摧毀（AC 10；HP 5；對火焰傷害易傷；對毒素與心靈傷害免疫） } ]
```

### 頂層欄位

- 類型行：`size`、`swarm`、`type`、`tags`（類型標籤與職業標籤，中文在 `_shared.yaml` 的 `labels.tags`）、`alignment`。
- 數值：`ac`、`initiative`、`hp`、`speed`（`hover`；由 GM 選的 `oneOf`；只有某形態才有的 `forms`）、`abilities`、`saves`、`skills`（網站技能名）。
- 防禦：`damageResistances`、`damageVulnerabilities`、`damageImmunities`（傷害類型 ID）、`conditionImmunities`（`rules/conditions.yaml` 的狀態 key）；結構表達不了的寫 `defenseNotes`。
- `gear`：網站裝備品名，有數量寫 `{ name: 標槍, count: 4 }`。`senses`、`senseNotes`、`passivePerception`。
- `languages`：`speaks`、`understands`（聽得懂但不會說）、`plusAny`（另外 N 種）、`all`、`telepathy`、`none`、`note`；代號用網站語言代號（`sheet-utils.js`），網站沒有的（通用語、原初語方言、閃現犬語…）寫在 `_shared.yaml` 的 `labels.languages`。
- `forms`：有形態的才寫（`{ bear: 熊, hybrid: 混種 }`），條目與速度用 `forms: [bear]` 標「只限某形態」。
- `traits`、`actions`、`bonusActions`、`reactions`、`legendary`（`{ uses, lair, actions }`，開頭說明由程式產生）。
- `lair`：**預留給自訂生物**（巢穴描述 `text`、巢穴動作 `actions`、區域效應 `effects`，都是中文段落）。SRD 5.2.1 沒有這些內容，`source: srd` 的檔案寫了就建置失敗。

玩家在網站上寫的自訂生物（5c）不在內容檔：存在裝置上的自訂內容庫，用同一個格式（網站端的正規化見 `user-content-validate-creatures.js` 的 `normalizeCreature()`），經同一支 `bestiary.js` 畫資料卡。

### 條目

共通：`id`、`name`、`uses`（`{ recharge: 5 }`、`{ perDay: 3, each: true, lair: 4 }`、`{ rest: short }`）、`forms`、`requires`（「需要魔法繩」，和次數一起寫在名稱後的括號）、`oncePerTurn`、`lead`（機制句前面的中文）、`text`（接在產生的句子後面）。

| 機制欄位 | 產生的句子 |
| --- | --- |
| `attack`＋`hit`（`hitAlt`、`hitText`、`onHit`、`miss`、`hitOrMiss`） | 「_近戰攻擊檢定：_ +5，觸及5呎。_命中：_ 7（1d8 + 3）穿刺傷害外加7（2d6）毒素傷害。」 |
| `save`（`area`、`target` 或 `targetText`；`failure`、`onFail`、`failureText`；`success: half`、`successText`；`either`） | 「_敏捷豁免：_ DC 21，60呎錐形區域內的每個生物。_失敗：_ 59（17d6）火焰傷害。_成功：_ 傷害減半。」 |
| `multiattack` | 「龍進行三次撕裂攻擊。」（名稱是「擊」結尾時不加「攻擊」） |
| `spellcasting`、`cast` | 施法清單；「法師施放迷蹤步，使用與「施法」相同的施法屬性。」 |
| `std`＋`params` | 共用句 |
| `trigger`、`response`（回應是豁免時寫 `save`） | 「_觸發：_ ……_回應：_ ……」 |

條目 ID：有攻擊檢定的依序 `attack-0`、`attack-1`…（特性、動作、附贈、反應、傳奇動作的順序），多重攻擊 `multi`，其他用英文名 kebab；和現有 91 隻同 id 的沿用舊檔的條目 ID。

### 中文句的代入記號

`{self}`（簡稱）、`{spell:fireball}`／`{spell:command@2}`（法術名可點開，「（2環版本）」）、`{dice:1d12 acid}`（「6（1d12）強酸傷害」）、`{cond:grappled}`（狀態名）、`{creature:goblin_minion}`（另一隻的名稱）、`{entry:attack-0}`（這隻某條目的名稱）；另可用 `_斜體_`、`**粗體**`。其他 `{…}` 只有共用句的參數（`_shared.yaml` 的 `params`：`entry`、`attack`、`text`）。

### 建置與讀取

- 檢查：格式、檔名、HP 平均值、類型標籤與語言、技能、狀態、法術 ID、裝備品名、條目 ID 規則、共用句與參數、中文名不重複、和現有 91 隻同 id 的必須同名且條目 ID 都在、中文名不和自訂內容的數值名稱（`{熟練}`、`{力量DC}`…）相撞、中文欄位沒有 TODO 或沒翻的英文，最後用 `bestiary.js` 把每隻都畫一次（不認得的名稱、沒代入的記號都算錯）；`bestiary-id-baseline.json`（`creatures` 為 id，`entries` 為「id:條目 id」）。
- 產生 `bestiary-index.generated.js`（`bestiaryIndex` 清單列與延遲載入檔名、`bestiaryLabels` 名稱、`bestiaryBeasts` 野獸（`type: beast`）的完整資料與共用句，同步載入：德魯伊荒野形態的規則要立刻拿到數值）與 `bestiary-data.generated.js`（`bestiaryData`，野獸以外的完整資料與共用句，第一次需要時才載入，離線版內嵌）。網站經 `bestiary.js` 的 `BestiaryCatalog`（`list`、`findByName`、`load`、`get`、`renderCard`、`getTabletopView`）讀取。
- 用詞同上面的「怪物」：傷害類型與狀態用網站名稱、數字與單位之間不留空格、次數寫「每天N次」、豁免成功「傷害減半」。

## 魔法物品

玩家在角色卡上自己做的物品（「自創房規資料庫」總覽的自訂物品，6a）不是內容檔：存在裝置上的自訂內容庫，掛進同一個魔法物品目錄（`MagicItemCatalog.setUserItems()`，名稱一律以「(自訂)」結尾，所以內建的品名與魔法物品名稱都不可以有「(自訂)」，建置檢查）。

SRD 5.2.1「魔法物品 A–Z」共 258 件，一件一個檔案：`content/srd/magic-items/<id>.yaml`（檔名等於 `id`，開頭是 `$schema` 註解），建置時依 SRD 的英文名順序排列，格式定義是 `content/schema/magic-item.schema.json`。魔法物品獨立於裝備內容檔（`content/srd/equipment/`）與 `equipment-notes.js`、`equipment-shop.js`；基本款只引用裝備的中文品名。說明文字逐字取自繁中譯文，只放中文和 `nameEn`，英文內文不進內容檔與產物。

```yaml
# yaml-language-server: $schema=../../schema/magic-item.schema.json
id: dagger-of-venom
name: 淬毒匕首
nameEn: "Dagger of Venom"
source: srd
category: weapon
rarity: rare
attunement: false
base: { fixed: 匕首 }
effects: { attack: 1, damage: 1 }
text: |-
  使用這件魔法武器進行的攻擊檢定與傷害擲骰獲得+1加值。
```

| 欄位 | 說明 |
| --- | --- |
| `id` | 穩定 key，由 `nameEn` 轉成 kebab-case（括弧內別名不算，「X, +1, +2, or +3」為 `x-plus`）。會寫進物品欄存檔，不可改名（列在 `magic-item-id-baseline.json`）。 |
| `name`、`nameEn`、`source` | 中文譯名（以譯名表定稿為準）、SRD 英文名、內容來源（目前只有 `srd`）。全部物品的 `name`、`nameEn` 不可重複。 |
| `category`、`group` | 類別：`weapon` 武器、`armor` 護甲、`potion` 藥水、`ring` 戒指、`scroll` 卷軸、`rod` 權杖、`staff` 法杖、`wand` 魔杖、`wondrous` 奇物。奇物必寫小標 `group`：`wearable` 穿戴、`container` 容器、`consumable` 消耗品、`tool` 工具與載具、`book` 書籍、`curio` 奇珍。 |
| `rarity`、`rarityText` | `common`、`uncommon`、`rare`、`very-rare`、`legendary`、`artifact`。隨選項變動時寫 `varies`，並在剛好一組選項的每個 choice 寫 `rarity`；副標不是「稀有度不定」時另寫 `rarityText`（例如「非常見（+1）、稀有（+2）或極稀有（+3）」）。 |
| `attunement` | `false`、`true`，或限定條件文字（以「由」開頭，例如「由法師」，顯示為「需由法師同調」）。 |
| `use` | 使用方式，沒有 `base` 的物品才寫，依說明文字判斷：`worn`（寫「穿戴…時」，艾恩石的「視為你所穿戴」也算）、`held`（寫「手持…時」）、`wornOrHeld`（寫「穿戴或手持」）、`carried`（寫「帶在身上」「在你身上」）。效果只在符合時生效：穿戴要在物品詳情按「裝備」、手持要放在主手或副手、帶在身上持有就算，需要同調的仍要同調。有 `effects`（含選項的 `effects`）或 `hints`（`when: owned` 的除外）的物品必寫；說明只講啟動方式、看不出有沒有持續效果的物品（例如火球項鍊、支配權杖）可以不寫。有 `base` 的武器、護甲、盾牌、法杖用裝備欄位，不寫這欄。 |
| `base` | 基本款，擇一：`{ fixed: 長劍 }`（固定一種）、`{ from: [長弓, 短弓] }`（列出品名）、`{ any: [melee-weapon], label: 任意近戰武器 }`（裝備分類：`simple-weapon`、`martial-weapon`、`melee-weapon`、`light-armor`、`medium-armor`、`heavy-armor`、`ammunition`；可加 `except` 排除品名）。品名須對得上裝備內容檔（`content/srd/equipment/` 的武器、護甲與盾牌）。武器與護甲必寫，法杖、權杖可寫（可當作長棍或硬頭錘揮舞時），其他類別不寫。 |
| `options` | 取得時要選的項目：`[{ id, label, choices: [{ value, label, ... }] }]`。`id` 與 `value` 會寫進物品欄存檔的 `magic` 物件，不可改名（列在基準檔），`id` 不可用 `id`、`base`、`form`、`pool`、`action`。`id: bonus` 是 +N 加值，`id: damageType` 的值須是法術的傷害類型 ID。`choices` 可寫 `rarity`、`effects`（選了才有的自動計算，不可寫 `condition`）、`hints`（選了才有的提示，例如抗性戒指每種傷害類型的抗性）、`heal`（治療藥水骰式，例如 `4d4 + 4`）、`score`（巨人之力藥水的力量值，只是資料、不計算；穿戴類物品寫 `effects.abilities`）、`saveDc`／`attackBonus`（法術卷軸）、`omitInName: true`（顯示名稱不加這個選項）。 |
| `effects` | 只放角色卡會自動計算的恆定效果，用下方「效果與提示的詞」描述。對特定目標才有的加值、擲 20 才有的效果、命中後選用或要豁免的效果、只對遠程的 AC 等條件式效果不寫，改寫 `hints`（武器說明）或留在說明文字。 |
| `hints` | 提示：只顯示、不計算的效果，例如常駐抗性、優勢、詛咒、看目標的額外傷害。見下方「效果與提示的詞」。 |
| `spellLinks` | 藥水與油「獲得某法術的效果」的法術 ID 清單，只連到法術說明，不是施法（見下方「從物品施放的法術」）。 |
| `pools`、`actions` | 次數池（充能、每日一次、冷卻、珠子等）與能力（跑團的動作、附贈、反應按鈕）。見下方「次數池與能力」。 |
| `displayName` | 選定後的顯示名稱樣板，`{base}` 為基本款、`{選項 id}` 為該選項的 `label`，例如 `"{base}{bonus}"`。省略時為「名稱（可選的基本款、選項）」，例如「治療藥水（高等）」「焰舌（長劍）」；固定基本款不列入。 |
| `consumable` | `true`：用掉就減 1（藥水、卷軸、彈藥、每顆一件的珠子等）。一個容器裡有好幾撮、好幾盎司的物品（乾燥粉、至尊膠、萬溶劑）改寫不恢復的 `pools`。 |
| `container` | 容器（只有奇物 `group: container` 才寫）：物品欄可以把其他物品放進去，不限容量；一件一筆，不合併、不拆分。`{}` 是普通容器；`extradimensional: true` 是異次元空間（說明寫異次元空間的袋子、箭袋）：裡面的物品（含更深層）不算重量，容器本身照算，把一個異次元容器放進另一個時提示兩件都會被摧毀，但不自動刪除。 |
| `forms` | 可切換的形態（王者權杖）：`[{ id, label, base?, noEffects?, effects?, hints? }]`，物品視窗有「目前形態」下拉，存在這一筆的 `magic.form`（第一個是原本形態，不寫進存檔），`id` 列在基準檔。`base` 是這個形態當作哪一件武器；省略時沿用物品的基本款。`noEffects: true` 表示沒有物品的 `effects`；形態自己的 `effects`（例如火焰之刃的額外火焰傷害）與 `hints` 只在這個形態時加上。裝備欄位的值不隨形態改變。只用於固定基本款的物品。 |
| `bonusTransfer` | `true`：武器的攻擊與傷害加值可以部分或全部轉移到 AC（防禦者），物品視窗與跑團武器卡有步進器，不存檔；要有 `effects.attack`。 |
| `manualEffect` | `true`：這件物品會改變角色卡的數值或武器資料（命中、傷害、AC、豁免、屬性、速度、技能、熟練、生命值），或有之後才做的能力（例如從物品施法），但目前還有部分沒有自動計算。商店視窗與物品欄視窗的說明下方會多一行提示（有自動計算的 `effects` 時是「部分效果會自動計算，其餘請依說明處理」）。效果全部已自動計算、已寫成 `hints`（抗性、優勢、詛咒、武器說明等）或 `actions`（跑團按鈕）時不寫。 |
| `equipmentName` | 一般商店也賣的同一件物品（治療藥水、法術卷軸）的裝備品名，須是裝備內容檔（`content/srd/equipment/`）的品名。裝備詳情、商店名稱連結與物品欄視窗改顯示這件的說明。 |
| `sitePrice`、`siteText` | 只有寫了 `equipmentName` 的物品才寫：詳情多「網站版｜SRD 版」頁籤，網站版是這段價格與說明（純文字、保留換行），SRD 版是 `text`。兩個欄位要一起寫。這段只描述一般款：選到其他選項（`omitInName` 以外，例如高等以上的治療藥水）或 2 環以上的法術卷軸時沒有頁籤，只顯示 `text`。 |
| `weight` | 每件磅數，只有譯文明寫時才填。 |
| `text` | 說明本文，不含類別與稀有度的副標（副標由上面的欄位組成）。段落之間空一行，支援 `_斜體_`、`**粗體**`、「- 」清單、`####` 小標與 GFM 表格；不可有 HTML。註腳的星號寫成 `*`。 |

### 效果與提示的詞

每件物品的規則只用下面這組固定的詞描述，網站程式只寫每種詞怎麼算（`character-rules.js` 的 `getActiveMagicEffects()`），不寫任何物品的特例。套不進這些詞的效果只留在說明文字；要新增詞時，先確認有兩件以上的物品會用到，或效果很重要。

**生效條件**：需要同調的物品要已同調。有 `base` 的物品依裝備位置：武器、法杖、權杖拿在主手或副手，護甲穿著、盾牌持用；沒有 `base` 的物品依 `use`。`effects` 的 `condition` 與 `hints` 的 `when` 另有說明。

**`effects`（自動計算）**，可寫在物品、選項的 `choices` 與 `forms`：

| 詞 | 寫法與算法 |
| --- | --- |
| `attack`、`damage` | 武器攻擊與傷害的固定加值，只加在拿著這件武器的那一手。值是正整數或 `bonus`（取自 `bonus` 選項）。彈藥（`base.any: [ammunition]`）要在物品詳情按「裝備」，加在拿著用這種彈藥的武器（武器屬性「彈藥 (…；箭矢)」）的那一手。 |
| `ac`、`saves`、`spellAttack`、`spellSaveDc` | AC、豁免、法術攻擊、法術豁免 DC 的固定加值。 |
| `condition` | `ac`／`saves`／`spellAttack`／`spellSaveDc` 的生效條件：`unarmored`（未穿戴護甲且未使用盾牌）、`held`（這件武器裝備在主手或副手；只用於有 `base` 的物品，沒有 `base` 的物品改寫 `use`）。只能寫在物品本身。 |
| `extraDamage` | 每次命中都有的額外傷害骰：`[{ dice: 1d6, type: cold }]`，`type` 是傷害類型 ID，或 `weapon`（與這件武器目前的傷害類型相同，例如惡毒武器）。攻擊列寫成 `1d8+3揮砍+1d6冷凍`，同類型時併進武器骰：`1d8+2d6+3揮砍`；跑團擲傷害時一起擲。只用於武器類（有 `base` 且不是護甲、盾牌）。 |
| `damageType` | 這件武器的傷害類型改成這一種（能量弓的力場、陽炎劍的光耀）。只用於武器類。 |
| `finesse` | `true`：武器多了靈巧屬性（力量、敏捷取高）。只用於固定基本款的武器類。 |
| `thrown` | `[一般射程, 遠射程]`：武器多了投擲屬性，例如 `[20, 60]` 顯示為「投擲 (射程 20/60)」。只用於固定基本款的武器類，基本款要有空的屬性欄位。 |
| `proficiencyAs` | `[長劍, 短劍]`：熟練其中任一件武器時也熟練這件（陽炎劍）。只用於武器類。 |
| `weapons` | `{ names: [長弓, 短弓], attack?, damage? }`：拿這些武器（依基本款）攻擊時的命中、傷害加值，例如射手護腕。 |
| `unarmedStrike` | `{ dice: 1d8, type: slashing, attack?, damage? }`：徒手打擊的傷害骰與類型，以及命中、傷害加值（惡魔護甲）。和其他徒手骰（專長給的、武僧的武藝骰）取最大。主手或副手選「徒手」（武僧是「武藝」）時那一手的攻擊列自動計算。 |
| `abilities` | 屬性的有效值，鍵是 `str`、`dex`、`con`、`int`、`wis`、`cha`，每個屬性擇一寫法：`{ set: 19 }`（屬性變成這個值，原本較高時用原本的）、`{ bonus: 2, max: 20 }`（增加，最高到上限，不會降低）、`{ setBonus: 4, max: 30, from: [物品 id…] }`（`from` 物品同時生效時，它們的 `set` 再增加，例如雷神之錘加在巨人之力腰帶上；建置檢查 `from` 的物品要有同一個屬性的 `set`）。每種寫法都可加 `when: owned`：持有（需同調的已同調）就算，不看穿戴或手持（雷鳴巨棒、雷神之錘的說明只寫同調）。算法：原值 → 加值依序加上（各自夾上限）→ 與設定值比 → 取最高。屬性欄只存原值，有效值不存檔（`character-rules.js` 的 `getEffectiveAbilityScore()` 回傳數值與決定它的物品名稱）。可用於任何類別；沒寫 `when` 時生效條件同其他效果（有基本款的武器要拿在手上）。手冊、藥水這類永久或暫時改屬性的物品不寫，只留說明。 |
| `skills` | `{ 巧手: 5 }`：技能檢定的固定加值（竊賊手套），鍵是技能 ID（建置檢查）。自動計算開啟時寫進技能欄；有條件的加值（攀爬時、破門時）寫 `hints`。 |
| `checks` | 所有屬性檢定的固定加值（幸運石）：加在每個技能檢定、先攻（使用者決定）與跑團的屬性檢定按鈕。豁免另寫 `saves`。 |
| `proficiencyBonus` | 熟練加值增加的點數（艾恩石精進）：技能、豁免、先攻（警覺）、攻擊、法術數值、熟練加值次數的資源與 PDF 都跟著變。 |
| `hitPoints` | `{ perLevel: 1, when?: owned }`：每個角色等級增加的生命值上限（狂戰斧，`when: owned` 同調就算）。只在自動計算開啟時寫進生命值上限。 |
| `proficiencies` | `[長弓, 短弓]`：擁有這些武器的熟練（射手護腕，依基本款）。只影響攻擊列與裝備摘要的「未熟練」，不改職業的武器熟練，所以武器精通的選項不變。 |
| `trained` | `true`：未受過這件護甲所屬類別的訓練時也視為受過訓練（精靈鏈甲）。只用於護甲類，穿著時才算。 |
| `deathSaveMinimum` | 死亡豁免的原骰低於這個數字時改成這個數字（癒合護墜 `10`，原骰 1 也改，變成成功）；擲出 20 仍恢復 1 HP。死亡豁免另加目前生效的 `saves`，總值 10 以上成功，擲出 1、20 看原骰。 |
| `unarmoredAc` | 沒穿護甲時的基礎 AC＝這個值＋敏捷調整值（大法師法袍 15；可以用盾牌），和無甲防禦等算法取最高。 |
| `noStrengthRequirement`、`noStealthDisadvantage` | `true`：這件護甲沒有力量需求、不讓隱匿有劣勢（祕銀護甲）。只用於護甲類；裝備摘要不顯示這兩項，速度不因力量需求降低。 |
| `movement` | `{ swim?, climb?, fly?, hover?, minimum?, ignoreArmorStrength? }`：`swim`／`climb`／`fly` 是呎數或 `speed`（等於目前步行速度），寫在跑團速度那一格（「30 呎，游泳 60、攀爬 30」，多個來源取最大，等於速度的跟著目前速度與大步奔行）；`hover: true` 要和 `fly` 一起寫；`minimum` 是步行速度至少的呎數、`ignoreArmorStrength: true` 是不因護甲力量需求降速（跑跳之靴），這兩項角色卡與 PDF 的速度欄也算。角色卡速度欄只算步行。 |

荒野形態的跑團畫面跟著變身時每一格的選擇（`getActiveMagicEffects({ wildShape: { armor, main, off, other } })`，物品在哪一格由 `character-rules.js` 的 `getWildShapeEquipmentGroup()` 決定）：選穿著的那一格照平常規則生效，融入、掉落的不算（含 `when: owned`）；力敏體以野獸數值為原值套用屬性效果。角色卡的數字不變。

**`hints`（提示）**，可寫在物品、選項的 `choices` 與 `forms`，是清單，每筆：

| 詞 | 寫法與顯示 |
| --- | --- |
| `panel` | 顯示位置：`overview` 跑團總覽（預設）、`skills` 跑團技能頁籤（有條件的技能加值與優勢、豁免優勢）、`weapons` 跑團行動頁、`spells` 跑團法術頁、`weapon` 武器說明（裝備摘要的那一手、跑團武器卡的備註框；看目標、擲 20、命中後選用或豁免的效果；只用於武器類）。 |
| `when` | `owned`：持有就顯示（需同調的要已同調），不看裝備位置與穿戴，例如狂戰斧的詛咒。省略時依上面的生效條件。武器說明不寫。 |
| `group` | 跑團總覽與技能頁的分組：`defense` 放「防禦」（抗性、免疫、豁免優勢這類，例如抗性戒指、法術抗性披肩），沒寫算「能力提醒」。結構化詞和其他內容混在一起的提示（例如矮人腰帶的語言＋黑暗視覺＋抗性）不寫。武器說明不寫（建置檢查）。 |
| `resistances`、`immunities` | 傷害類型 ID 的清單，顯示為「火焰傷害抗性」「免疫毒素傷害」。 |
| `darkvision` | 呎數，顯示為「黑暗視覺 60 呎」。 |
| `languages` | 語言名稱的清單，顯示為「懂矮人語」；不改角色卡的語言欄。 |
| `advantage` | 無條件有優勢的檢定：技能 ID 或「先攻」，顯示為「隱匿檢定有優勢」「先攻擲骰有優勢」，角色卡技能格、跑團技能按鈕與先攻格另加「優勢」標籤（`getMagicItemAdvantages()`）。形態限制須附在既有技能優勢標籤時，使用 `panel: skills` 並以 `text` 寫明限制。其他有條件的優勢只寫 `text`。 |
| `requiresPool` | 次數池 ID。只有這件物品的指定次數池尚有剩餘時才顯示本筆提示。 |
| `range` | `text` 中的 `{範圍}` 會依 `classId` 指定的職業等級填入 `base`，達到 `level` 時改用 `upgraded`。 |
| `text` | 自由文字，以句號結尾，接在上面幾個詞產生的句子後面。 |

`resistances`、`immunities`、`darkvision`、`languages` 只放在跑團總覽。`advantage` 可放在總覽或上述附限制的技能提示。提示的標題是物品名稱，同一件物品在同一處的提示接成一段。每筆至少要有 `text` 或其中一個詞。

### 次數池與能力

```yaml
pools:
  - { id: charges, label: 充能, max: 7, recover: dawn, amount: 1d6 + 1 }
actions:
  - { id: terror, name: 釋放恐懼, type: magic, pool: charges, text: 你 30 呎內…重複豁免。 }
```

**`pools`（次數池）**：物品詳情每個池一列「充能：剩 5/7」，可 −／＋ 或直接改數字。剩餘次數存在物品欄那一筆的 `charges`（`{ 池 id: 剩幾次 }`，沒寫表示滿的，取得時都是滿的），autosave、JSON 與分享都帶；有次數池的物品不合併，一筆多件時只追蹤目前這件，拆出的那件是滿的。

| 欄位 | 說明 |
| --- | --- |
| `id` | 池 ID，寫進存檔的 `charges`，不可改名（基準檔「物品 id:pool:池 id」）。 |
| `label` | 池的名稱：「充能」，或每日一次的能力名稱（「汲取生命」）、冷卻的能力名稱、「珠子」「粉末（撮）」等。一件物品多個各自每日一次的能力各一個池。 |
| `max` | 最大值。隨機初始次數（例如 1d8 + 1）寫骰式的最大值（9）。 |
| `recover` | `dawn` 黎明、`dusk` 黃昏、`cooldown` 冷卻：物品詳情有恢復按鈕（「黎明恢復 1d6 + 1」「冷卻結束（7 天）」），由玩家自己按。`shortRest`（短休或長休）、`longRest`（長休）：跑團的休息完成時自動恢復，物品詳情只寫「長休時自動恢復」。省略表示不恢復（珠子、粉末、盎司、無恢復的充能）。 |
| `amount` | 恢復量：整數或骰式（`1d6 + 1`，可以用 d3；按恢復時經 `DiceRoller` 擲，進擲骰歷史，加上去不超過 `max`）。省略表示全部恢復。 |
| `cooldown` | 冷卻多久（例如「7 天」「1d12 小時」），只用於 `recover: cooldown`，寫在恢復按鈕上。 |

**`actions`（能力）**：跑團模式的按鈕，生效條件同 `hints`（`when: owned` 時持有就算），荒野形態只留變身時選「穿著」那幾格物品的按鈕。按鈕文字、說明都是這裡的資料；扣次數的按鈕在物品名稱後面顯示「1/3」，不夠時變灰（仍可點開看說明），不隱藏。

| 欄位 | 說明 |
| --- | --- |
| `id` | 能力 ID，跑團隱藏偏好的 key 是 `official:<頁>:magic-item-<物品 id>-<能力 id>`，不可改名（基準檔「物品 id:action:能力 id」）。 |
| `name`、`text` | 按鈕文字與說明（純文字，以句號結尾；只寫跑團當下要看的重點，詳細規則留在說明本文）。 |
| `type` | `action` 動作、`magic` 魔法動作、`attack` 攻擊動作（這三種在動作頁）、`bonus` 附贈動作、`reaction` 反應。 |
| `pool`、`cost` | 使用時扣哪個池，與每次花費（預設 1；`[1, 3]` 表示按下後選這次花幾次）。沒有 `pool` 的按鈕只有說明。 |
| `when` | `owned`：持有就能用（碗缽、號角等沒有 `use` 的物品）。沒有 `base` 也沒有 `use` 的物品要寫。 |
| `option` | `{ 選項 id: 值 }`：只有選了這個選項時才有（命令元素戒指依元素位面的法術表）。 |
| `alsoPool` | 另外再扣 1 次的池，要和 `pool` 一起寫（吉兆之刃的祈願：扣祈願充能，也扣「每日一次」的池）。 |

**從物品施放的法術**：能力寫 `spell`（法術 ID，含只有 SRD 版的法術）時，就是從物品施放的法術，不寫 `name`、`type`、`text`（名稱與施放時間讀法術），不出現在動作／附贈／反應頁，而是放在跑團法術頁的「物品」分組。不耗法術位、不要求法術在職業法表，資格就是上面的生效條件；施法時扣 `pool`（沒寫 `pool` 表示隨意施放，例如花費 0 的法術、浮空之靴）。只有 SRD 版的法術畫面顯示 SRD 版，擲骰資料見「法術」的 `srd.outcomes`。

```yaml
actions:
  - { id: fireball, spell: fireball, pool: charges, cost: [ 1, 3 ], level: 3, saveDc: 15 }   # 1 次是 3 環，每多 1 次 +1 環
  - { id: cure-wounds, spell: cure-wounds, pool: charges, cost: [ 1, 4 ], stats: yours }
  - { id: suggestion, spell: suggestion, pool: suggestion, saveDc: 17, concentration: false, when: owned, note: 透過探知術感應器…也結束。 }
```

| 欄位 | 說明 |
| --- | --- |
| `level` | 施放的環階（固定版本，例如星辰法袍的 5 環魔法飛彈）；省略是法術本身的環階。`cost` 是範圍時，付最少花費是這個環階，每多付 1 次 +1 環；`maxLevel` 是升環上限（火球項鍊）。 |
| `saveDc`、`attackBonus` | 物品固定的法術豁免 DC 與攻擊加值（魔杖 DC 15、爆裂頭飾 +5）。 |
| `stats` | `yours`：用角色卡的法術豁免 DC 與法術攻擊（含物品加值）；角色沒有施法屬性時不能施放，畫面寫原因。三者都不寫表示說明沒寫（或法術不需要），畫面不顯示 DC。治療等加的施法屬性調整值一律用角色卡的數值。 |
| `castingTime` | 覆寫施放時間：`action`、`bonus-action`、`reaction`（念珠項鍊是附贈動作）。 |
| `concentration` | `false`：這次施放不需專注（水晶球的暗示術）；其餘照法術本身，由跑團的專注追蹤處理。 |
| `note` | 目標限制或備註，寫在法術旁（「只能以你自己為目標。」「只影響野獸。」），以句號結尾。材料成分只顯示在法術說明，不檢查。 |

- 建置檢查：法術存在、`level` 不低於法術本身、戲法不升環、多付花費不超過 9 環（或寫 `maxLevel`）、`stats` 與固定數字擇一、`concentration: false` 只用於專注法術、`castingTime` 不與法術本身相同、`option` 是這件物品的選項、`alsoPool` 是另一個池；`spell` 與 `name`／`type`／`text` 不可同時寫。
- 只放說明、不做法術的：驚奇魔杖的隨機表、萬法帽、神祕牌組、祈神蠟燭、法力再生珍珠。藥水與油的「獲得法術效果」不算施法，改寫 `spellLinks: [ haste ]`：物品視窗多一列「法術效果：…」連到法術說明（建置檢查法術 ID）。

```yaml
effects: { extraDamage: [ { dice: 1d6, type: cold } ] }
hints:
  - resistances: [ fire ]
  - panel: weapon
    text: 冰點以下的溫度中發光；拔出時可熄滅周圍 30 呎內非魔法的火焰（1 小時一次）。
```

- 建置檢查：格式、`id` 與 `nameEn` 對應、中英文名不重複、奇物的 `group`、`base` 的品名與分類、選項與稀有度的對應、`bonus` 與傷害類型、`effects`（武器類、護甲類專用的詞、武器品名、技能 ID、`movement.hover` 要有 `fly`、屬性欄位、`abilities.*.from` 的物品）、`hints`（位置、技能 ID、句號）、`use`（有 `base` 不寫、有 `effects` 或 `hints` 必寫）、`displayName` 的代入標記、魔法武器、護甲與手持物品的可能名稱彼此唯一且不與普通品名相撞、說明沒有英文內文，以及 `magic-item-id-baseline.json`（`items` 為物品 id，`options` 為「物品 id:選項 id:選項值」）。
- `npm run build` 產生根目錄的 `magic-item-content.generated.js`（規則與名稱，網頁一開始就載入）與 `magic-item-text.generated.js`（說明本文的 HTML，第一次需要時才載入，離線版內嵌）。Markdown 在建置時轉成 HTML，執行時不解析。
- 網站經 `magic-items.js` 的 `MagicItemCatalog` 讀取，不從顯示文字反推規則：`getAll()`、`get(id)`、`getByEquipmentName(name)`、`getCategories()`、`getBaseChoices(id)`、`getDisplayName(id, selection)`、`getEquipmentVariants()`、`resolveEquipmentName(name)`（裝備欄位的魔法款名稱查回 `{ name, id, selection, base }`；手持類物品的 `base` 是空字串）、`getEffects(id, selection)`（物品、形態、選項的 `effects` 合併）、`getHints(id, selection)`（物品、形態、選項的 `hints`）、`getForm(id, selection)`、`getRarity(id, selection)`、`getRarityLabel(rarity)`、`getSubtitle(id)`、`getHeal(id, selection)`、`loadText()`、`getText(id)`（回傳 `{ html }` 的 Promise）。`selection` 是 `{ base: 基本款品名, <選項 id>: 選項值 }`。

## 裝備與工具

武器、護甲、盾牌、冒險用品、工具與商店的資料寫在 `content/srd/equipment/` 的七個檔案（檔名固定，多出或缺少檔案時建置失敗），開頭是 `$schema` 註解，格式定義在 `content/schema/equipment.schema.json`（每個檔案對應其中一個 `definitions`）。建置時從結構化欄位產生商品清單 `EQUIPMENT_SHOP_ITEMS`、圖鑑與搜尋資料。商店與物品欄共用清單，說明文字、表頭與網頁排版都不參與計價或負重計算。

| 檔案 | 內容 | 網站的全域（產物） |
| --- | --- | --- |
| `weapons.yaml` | `weapons`：每把武器一筆（見下方「武器」） | `weapons_simple_melee`、`weapons_simple_ranged`、`weapons_martial_melee`、`weapons_martial_ranged`、`weapons_special`、`EQUIPMENT_WEAPON_DEFINITIONS`、`EQUIPMENT_WEAPON_PROPERTIES` |
| `armor.yaml` | `armor`（輕甲、中甲、重甲；分類也可以是「特殊」，內建沒有）、`shield`：`名稱`、`AC`、`力量需求`、`隱匿懲罰`、`重量`、`價格`、`分類` | `armors`、`shield` |
| `names.yaml` | `english`：中文品名 → SRD 英文名（詳情標題與搜尋用）；`masteryEnglish`：精通的英文名 | `EQUIPMENT_ENGLISH_NAMES`、`WEAPON_MASTERY_ENGLISH_NAMES` |
| `inventory.yaml` | `packs`（套組內容物 `[品名, 數量]`，第一項是容器）、`containers`（可放物品的容器）、`wieldedAs`（可當武器拿的物品 → 武器名稱：法杖 → 長棍，鏈條 → 特殊武器「鏈條（武器）」）、`itemActions`（物品視窗的檢定、使用次數、治療、投擲、塗抹、卷軸） | `EQUIPMENT_PACK_CONTENTS`、`EQUIPMENT_CONTAINER_ITEMS`、`EQUIPMENT_WIELDED_AS`、`EQUIPMENT_ITEM_ACTIONS` |
| `tools.yaml` | 工具組 `groups`（`id`、`label`、`options`）；職業、背景的工具熟練寫這裡的工具名稱或工具組 `id` | `ToolProficiencyCatalog` |
| `notes.yaml` | `weaponRules`（武器屬性、精通、防具規則的說明）；`sections`（裝備頁「工匠工具」「其他工具」「冒險用品」三個區塊的品項與說明） | `WEAPON_RULE_DESCRIPTIONS`、`EQUIPMENT_NOTE_SECTIONS` |
| `shop.yaml` | 商店分類頁籤、冒險用品的分組排列、「全部」裡的位置、武器類別、防具分類、用品區塊與群組對應的商店分類 | `EQUIPMENT_SHOP_LAYOUT` |

- **武器**：`name`、`category`（`simple` 簡易、`martial` 軍用、`special` 特殊）、`kind`（`melee` 近戰、`ranged` 遠程）、`damage: { dice, type }`（`type` 是 `bludgeoning`／`piercing`／`slashing`；吹箭筒的固定傷害寫 `dice: "1"`）、`properties`（依顯示順序：`light` 輕型、`finesse` 靈巧、`heavy` 重型、`twoHanded` 雙手、`reach` 觸及、`loading` 裝填，帶數值的寫成 `{ thrown: [20, 60] }` 投擲、`{ versatile: 1d10 }` 兩用、`{ ammunition: { range: [80, 320], ammo: 箭矢 } }` 彈藥、`{ twoHanded: unlessMounted }` 雙手（除非騎乘））、`mastery`、`weight`、`price`。建置把簡易、軍用武器依 `category`＋`kind` 分成網站原本的四個清單（中文欄位，屬性文字 `屬性1`～`屬性4` 由 `properties` 組回；搜尋、PDF、裝備摘要照舊讀），另產生 `EQUIPMENT_WEAPON_DEFINITIONS`（每把武器的分類、近戰／遠程、傷害、屬性 id 與射程、兩用骰、彈藥、精通），規則判斷讀這份（`sheet-weapon-rules.js` 的 `getWeaponDefinition()`），不從名稱清單或屬性文字判斷。
- **特殊武器**（`category: special`，例如「鏈條（武器）」）：只供手持、不是商品，不寫 `weight`、`price`（可以沒有 `mastery`），不進四個清單，另放在 `weapons_special`；名稱不能和物品欄目錄的品名相同，而且要有物品經 `inventory.yaml` 的 `wieldedAs` 指到它（建置檢查）。角色只有明確給予熟練時才熟練、才出現在主手、副手下拉。特殊護甲（`armor.yaml` 的分類「特殊」）同理，只有給予訓練時才出現在護甲下拉。
- **價格與重量**用 `price: { amount: 2, currency: gp }` 和 `weight: 5`。幣別為 `gp`、`sp` 或 `cp`，換算採用 [共用規則](srd/rules/core.yaml)。重量是每份商品的磅數，半磅寫 `0.5`，無重量寫 `0`，不可省略。護甲與盾牌沿用中文欄位 `價格`、`重量`，值的格式相同。
- **工具與冒險用品**按 `notes.yaml` 的 `sections` 分區，各區可寫 `intro`，`items` 依圖鑑順序排列。一般品項寫 `name`、`price`、`weight` 和純文字 `description`。重量附註另寫 `weightNote`（如水袋的「裝滿」），工具屬性從 `inventory.yaml` 的 `itemActions` 讀取。
  - 群組改在 `variants` 的每一筆寫品名、價格與重量。要用表格呈現就指定 `tableHeader` 作為首欄標題。彈藥另寫每份發數 `bundle` 和容器品名 `storage`。
  - 同品名按法術環階計價時，以 `spellPrices` 取代 `price`，每筆提供 `spellLevel`（戲法為 0）與 `price`。
- **物品欄品項的 ID 是品名**：存檔的物品（`itemId`）、攜帶物品文字整理成標籤，都用這些中文品名。建置照網站的算法（`tools/equipment-content/shop-items.js` 整理商店品項，再由 `inventory.js` 算出目錄）比對 `equipment-id-baseline.json`；品名不見、改名或新增都會讓建置失敗，確認是刻意的（改名、移除要先處理舊資料相容）才執行 `npm run build -- --update-id-baseline`。`validate-spell-search.js --equipment-only` 另外確認網站執行時整理出的目錄和基準檔一樣。
- 建置另外檢查：武器與護甲品名不重複、盾牌只放在 `shield`、每把武器的精通在 `weaponRules.mastery` 有說明、簡易與軍用武器有 `weight`、`price`、`mastery`、工具與工具組 `id` 不重複、`shop.yaml` 用到的分類 id 都在 `categories`，以及套組內容物、容器、`wieldedAs`、`itemActions`、`curated`、`allViewHomes` 的品名都是物品欄目錄的品名、`wieldedAs` 指到的是武器。
- `npm run build` 產生根目錄的三個檔案，index.html 照原本的位置以 `defer` 載入：`tool-content.generated.js`（工具目錄，最先載入）、`equipment-text.generated.js`（說明，在 `equipment-notes.js` 之前）、`equipment-content.generated.js`（其餘資料，在 `search.js`、`equipment-shop.js` 之前）。圖鑑與搜尋詳情共用 `equipment-notes.js` 的顯示函式，商店視窗在 `equipment-shop.js`，物品欄在 `inventory.js`、`inventory-ui.js`。

## 檢查與預覽

| 指令 | 用途 |
| --- | --- |
| `npm run dev` | 開本機預覽，存檔後自動重新建置，重新整理瀏覽器即可看到；畫面網址會顯示在終端機 |
| `npm run build` | 檢查全部內容檔並產生 `tool-content.generated.js`、`equipment-text.generated.js`、`equipment-content.generated.js`、`magic-item-content.generated.js`、`magic-item-text.generated.js`、`bestiary-index.generated.js`、`bestiary-data.generated.js`、`spell-content.generated.js`、`spell-srd.generated.js`、`class-content.generated.js`、`class-srd.generated.js`、`class-content.private.generated.js`、`feat-content.generated.js`、`background-content.generated.js` 與 `race-content.generated.js`，有錯就列出檔案與位置 |
| `npm run build -- --public-only` | 同上，但私人資料檔為空檔（只看公開內容） |
| `npm run build -- --update-id-baseline` | 確定是刻意新增 ID 時更新各基準檔（見「不可改名的 ID」） |
| `node tools/spell-reference/validate.js` | 檢查法術的 SRD 譯文（見 [tools/spell-reference/README.md](../tools/spell-reference/README.md)） |

改完內容檔只要提交內容檔本身。`tool-content.generated.js`、`equipment-text.generated.js`、`equipment-content.generated.js`、`magic-item-content.generated.js`、`magic-item-text.generated.js`、`bestiary-index.generated.js`、`bestiary-data.generated.js`、`spell-content.generated.js`、`spell-srd.generated.js`、`class-content.generated.js`、`class-srd.generated.js`、`feat-content.generated.js`、`background-content.generated.js`、`race-content.generated.js` 是產生的檔案，不放進 repo、不可手改：本機用 `npm run dev` 或 `npm run build` 產生，上線時由 GitHub Actions 產生。這些檔案只含公開內容包；私人內容只寫進 `class-content.private.generated.js`（同樣不提交），上線建置與離線角色卡的這個檔一律是空檔。
