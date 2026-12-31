# twD20 內建規則與內容編輯

內建規則的來源是 [srd](srd/) 的 YAML。欄位用途、格式與限制看檔頭的 [schema](schema/)，寫法參考機制相近的公開內容。本文只記 schema 和程式碼看不出來的事。玩家作品走 `UserContent`，見[房規 JSON](../docs/HOMEBREW.md)。

不從名稱、標題或 HTML 反推規則。

## 檔案位置

| 要改的內容 | 一起核對 |
| --- | --- |
| [職業](srd/classes/)與[子職](srd/subclasses/) | 特性表、能力正文、子職。新職業另有預設子職、購點、快速創角及裝備。 |
| [種族](srd/races/)、[背景](srd/backgrounds/)與[專長](srd/feats/) | 新增血統或玩家選擇時，舊存檔如何處理。 |
| [共用規則](srd/rules/)與[快速創角](srd/quick-build.yaml) | 推薦值只供初始選擇，不改可選範圍，且要能從正常創角流程選出。 |
| [查閱章節](srd/reader/) | 僅供閱讀，不參與計算。 |
| [法術](srd/spells/)與[怪物](srd/bestiary/) | 查閱、角色取得、跑團施放與變形的條件各不相同。 |
| [裝備](srd/equipment/)與[魔法物品](srd/magic-items/) | 物品欄、基本款、起始裝備和怪物攜帶品都用中文品名引用。 |

## 網站版與 SRD 版

- **網站版**供創角與跑團。規則結果須與原文相同，省略風味敘事與可直接推得的例子。
- **SRD 版**逐句直譯 [SRD 5.2.1](https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf)，保留原文順序，`en` 為英文。兩版不互相覆蓋。
- 用語查[術語表](../docs/RULE-GLOSSARY.md)，沿用既有譯名。
- 查閱章節的三版小節依序對應。`章節 ID:條目 ID` 也是書籤識別碼。
- 職業英文取自 `dnd-5e-srd-markdown` 的 `classes.md`，法術表的漏列已依 SRD 補齊，改動後[校核原文](../docs/TESTING.md#外部原文校核)。

寫網站版時：

- 先寫觸發再寫效果。粗體留給短標籤、數值或時機。
- 分清「可以、必須、最多、至少」、命中與造成傷害、本回合與下個回合、一次與每回合一次。
- 純數值提升用無名補充段落，寫明生效等級與變動值。
- `text` 供完整閱讀，`tabletop` 須能獨立使用，`summary` 只寫一句。
- 只有一個子職時，說明以 `基本規則僅提供「子職名」。` 結尾，載入其他子職後會自動隱藏。
- 查閱連結寫 `[[運動]]`，避開標題。黑暗視覺感官一律寫 `[[黑暗視覺]]`，否則會連到同名法術。
- `{名稱|說明}` 在跑團時代入數值，`{名稱|}` 只在跑團顯示。跑團不顯示表格。

## 自動套用、選擇與提示

角色資料能確定的效果才自動計算。取決於目標、場景或 DM 的條件，用提示並保留玩家操作。見[產品行為](../BEHAVIOR.md)。

- 無條件的 D20 優勢才用 `advantage`。需要玩家判斷的專長或種族條件，在既有提示的 `roll` 指定適用的檢定，跑團會在擲前顯示提示。魔法物品與法術的條件依各自的 schema 宣告。
- 核對取得等級、是否始終準備、能否升環或儀式施放、消耗來源與恢復時機。兼職時分清職業等級與角色總等級。
- 降級或切換選項時保留玩家的選擇，只計算目前生效的項目。
- 新增結算時核對次數、取消與失敗，不可只扣資源。

## 法術

- 只有 SRD 版的法術僅供查閱，不能加入準備清單、法術書或快速創角。
- 法術與效果名稱見[法術譯文約定](../docs/RULE-GLOSSARY.md#法術譯文約定)。

## 怪物資料庫

只翻譯結構無法表達的效果句，不重抄數值。共用句見 [_shared.yaml](srd/bestiary/_shared.yaml)。

- 保留代入記號。`{dice:1d12 acid}` 已含「傷害」，不再補寫。`{self}` 可省去重複主詞。
- 數字與單位緊排，次數寫「每天N次」，豁免成功減傷寫「傷害減半」。
- 召喚物用 `{cast:…}` 代入施法數值，參考[異界坐騎](srd/bestiary/otherworldly_steed.yaml)。`{cast:outcome-1}` 依[法術](srd/spells/summon-dragon.yaml)的延後傷害順序取值，調整順序時一起核對。
- 待翻資料留在 repo 外，用 [todo.js](../tools/bestiary/todo.js) 預填譯名，互相引用的生物一起[寫回](../tools/bestiary/writeback.js)。

## 魔法物品

說明保留 SRD 直譯。自動計算用 `effects`，需要判斷的用 `hints`，無法表達的留在說明，不依物品名稱寫特例。

- 分清持有、裝備與同調，避免重複計算。
- 分清「從物品施放」與「獲得法術效果」。藥水與油只給效果時用 `spellLinks`。

## 持久化識別

以下文字或順序會寫進存檔，改動前先處理[舊資料相容](../docs/DATA-COMPATIBILITY.md)，不直接重寫基準：

- 技能名稱、裝備中文品名、創角職業類型 ID。
- 狀態與危害的 key、動作的分頁與 key。
- 生物與條目 ID。
- `attackNote` 與 `attackNoteByLevel` 的原文。
- `spellSourceKey`、`sourceKey`，以及用來組成法術來源的子職名與選項名。子職改名時可在子職根層用 `spellSourceKey` 保留原名，個別特性的來源鍵仍優先。
- 內建魔能祈喚改名時，在附錄小節以 `formerName` 保留原名，供法術來源、免費次數與房規先決條件使用。

暫時找不到或不符資格的引用要保留，不清空。

## 私人內容包

`content/private/` 只供本機使用，不得提交或複製到公開檔案。公開建置不讀取。新 worktree 不自帶。

| 目的 | 檔案 |
| --- | --- |
| 新增職業、子職 | `classes/`、`subclasses/`，省略 `srd` |
| 新增法術、種族 | `spells/`、`races/` |
| 新增或整筆替換背景、專長 | `backgrounds/`、`feats/`，替換時沿用公開 ID 並加 `replaces: true` |
| 補職業介紹、側欄、法術表 | [`class-descriptions.yaml`](schema/class-descriptions.schema.json) |
| 換種族介紹 | [`race-descriptions.yaml`](schema/race-descriptions.schema.json) |
| 新增 MM 怪物 | [`bestiary/*.yaml`](schema/bestiary.schema.json)，一隻一檔 |
| 補 SRD 或 MM 怪物介紹 | [`bestiary-descriptions/*.yaml`](schema/bestiary-descriptions.schema.json)，可讓多隻怪物共用段落 |
| 新增 DMG 魔法物品 | [`magic-items/*.yaml`](schema/magic-item.schema.json)，一件一檔 |
| 補 SRD 物品的 DMG 別名或說明 | [`magic-item-descriptions/*.yaml`](schema/magic-item.schema.json#/definitions/supplement)，沿用 SRD ID |
| 只換法術或專長名稱 | [`spell-names.yaml`](schema/spell-names.schema.json)、[`feat-names.yaml`](schema/feat-names.schema.json) |
| 補現有法術說明 | [`spell-descriptions.yaml`](schema/spell-descriptions.schema.json)，沿用法術 ID 與規則 |
| 在資料查閱加入雙語章節 | [`reader/*.yaml`](schema/private-reader.schema.json)，每章一檔，依檔名排序 |

私人查閱章節以 `site` 放譯文、`en` 放原文，兩者的小節層級與順序須一致。`source` 是譯文頁籤上的版本名稱。替換既有 DM 工具或魔法物品規則時，在條目填入 `replaces`（例如 `toolbox:traps`），沿用原書籤與「另見」連結。移除私人包後重新建置即可回到公開查閱內容。

新增條目的章節與條目 ID 也用於書籤，請保持穩定。章節 `example` 裡的 `bridge` 可用 `[木橋](#private-example:bridge)` 連到該條目。替換條目則沿用原鍵，例如 `[陷阱](#toolbox:traps)`。

私人查閱僅收錄文字、表格和站內條目連結。建置時會拒收圖片與外部連結。

索引已併入其他目錄時，先核對每個連結都能從新入口開啟，再將原章設為 `directory: bookmarks`。這樣能移除重複的目錄與搜尋結果，原有書籤和站內連結仍有效。

章節預設放在 DM 工具箱。設 `directory: player` 會放入「遊戲規則」，另填 `chapter` 可併入既有章節。章節依檔名排序，目錄及條目名稱不加章號或附錄編號。在該章以 `before` 指定新條目的插入位置，以 `replaces` 沿用原條目鍵及位置。替換時須先把差異段落併入完整雙語本文。可用 `related` 加入「另見」，或在正文直接連到既有專長、怪物與法術。未安裝相應資料時僅顯示連結文字。

替換條目不會自動帶入公開版後來的修正。本機建置會依 `content/private/reader-baseline.json` 核對公開內容，列出差異但不中止，也不會改寫私人正文或基準。

- **資訊**　只有粗斜體、空白行、重複空格或網站版粗體標籤的句號、冒號與全形空格等[已知排版差異](../tools/reference-baseline.js)，無須逐條核對。
- **提醒**　核對名稱或網站版內容。新增替換或舊版指紋無法判斷差異時，核對全文。
- **重要提醒**　SRD 譯文或英文原文有內容變動，優先核對。若同時變更多個版本，會一起列出。

確認所有待核對項目後，執行 `npm run build -- --update-reader-baseline` 更新全部替換條目的指紋。舊版的單一指紋仍可讀取，更新後才會分欄比對。

新增到既有章節的補充條目會在所列的關聯規則下自動加入回程連結。`aliases` 可列出適合查找此條目的別稱。法術的 `site` 只替換唯一匹配的短文片段。`references` 可提供完整雙語說明，或列出逐段的中英文開頭與替換文字。兩種語言必須對到同一段，找不到、重複或對不上都會中止建置。

- 法術、種族、背景與專長標 `source: private`。種族與背景的檔名須與 ID 相同。
- 新增 ID 記在 `content/private/*-id-baseline.json`。只換介紹或名稱不影響 ID，移除覆蓋檔即可還原。
- `reference` 是譯文，`referenceEn` 是原文，都用純文字，段落間空一行。
- 法術改譯時，舊中文名留在 `formerNames`。
- 側欄只放職業需要特別說明的文字，不放子職總介。
- 私人種族不支援血統選單與資源勾選框。

### 私人魔法物品與補充

新增物品與 SRD 共用[物品格式](#魔法物品)，標 `source: dmg`，ID 以 `dmg-` 開頭，含前綴最多 64 個字元。兩種檔案都以物品 ID 命名。用 `--update-id-baseline` 可建立選用的 `content/private/magic-item-id-baseline.json`，追蹤物品、款式、次數池與能力的 ID。

SRD 已收錄的物品只補別名（`name`、`nameEn`）或說明（`text`）。商店可用別名搜尋，補文接在原說明後面。新增物品與補充隨本機私人包載入，分享與缺包行為見[資料相容契約](../docs/DATA-COMPATIBILITY.md)。

選用的 [私人寶藏表](schema/treasure-tables.schema.json) 放在 `content/private/treasure-tables.yaml`。以主題名稱對應怪物介紹的寶藏分類，`description` 說明該主題，`tables` 按稀有度分表。每列用 `max` 記錄百分骰區間上限，從 1 接續到 100，`item` 引用既有物品 ID，`detail` 可註明指定款式。查表只開啟唯讀詳情，不會把物品加進角色背包。

### 私人怪物與介紹

MM 怪物與 SRD 共用[資料卡格式](schema/bestiary.schema.json)和[翻譯約定](#怪物資料庫)。已有 SRD 資料卡的怪物沿用原 ID，只補介紹。新增怪物用 `source: mm`，檔名與 ID 相同。ID 加上 `mm_` 前綴，含前綴最多 100 個字元，供裝置書籤、角色和房規引用。可用 `--update-id-baseline` 建立選用的 `content/private/bestiary-id-baseline.json`，之後建置會檢查 ID 是否變動。

- 用 `{creature:…}` 連到 SRD 或其他 MM 怪物，法術可引用公開或私人包的 ID。共用句沿用 SRD 的 `_shared.yaml`。
- 私人新增的類型標籤、語言寫在 `content/private/bestiary/_shared.yaml` 的 `labels.tags`、`labels.languages`，格式見 [privateShared](schema/bestiary.schema.json#/definitions/privateShared)。只填新增的代號與中文名稱。

每段的 `targets` 列出適用的怪物 ID，`intro` 使用純文字，段落間空一行。同一隻怪物的各段按檔名、檔內順序串接。建議把共用段落和個別補充放在同一檔，例如先寫紅龍的共用介紹，再補充遠古紅龍的習性。

怪物查閱從合併後的介紹讀取行首 `棲地　` 和 `寶藏　`（標題後一個全形空格）。同欄多值用頓號分隔，括號裡的地名歸入括號前的分類。若附錄另有棲地，在私人 `bestiary/_shared.yaml` 的 `browse.habitats` 按棲地列出適用 ID 即可，兩份資料會合併去重。`browse.notes` 可提供分類說明。有棲地、未列寶藏的條目歸入「未標示」，與明列「無」分開。分類只進查閱清單，不進選擇器、跑團數值或分享。

```yaml
- targets: [red_dragon_wyrmling, young_red_dragon, adult_red_dragon, ancient_red_dragon]
  intro: |-
    共用介紹。
- targets: [ancient_red_dragon]
  intro: |-
    遠古紅龍的個別補充。
```

翻譯時先由一位子智慧體對照原文直譯，再交另一位依台灣繁中語感潤譯，核對專案譯名、數字和適用範圍。譯文只放私人包。

裝有 MM 怪物包時，從跑團的「資料查閱」開啟怪物，可用 SRD 與 MM 怪物自己的數值擲骰，介紹預設收合。一般查閱仍直接顯示介紹。變形、異獸之友和自訂職業的夥伴與砲台依各自規則挑選，這些卡片不附介紹。房規的「從怪物資料複製」及分享頁不讀 MM。存檔與分享範圍見[資料相容契約](../docs/DATA-COMPATIBILITY.md)。

## 檢查與預覽

在專案根目錄執行。測試網址須在 `#` 前帶 `analytics=owner`。

| 目的 | 命令 |
| --- | --- |
| 檢查並建置，含本機私人包 | `npm run build` |
| 只建置公開內容 | `npm run build:public` |
| 本機預覽 | `npm run dev` |
| ID 變動符合預期且相容性已處理 | `npm run build -- --update-id-baseline` |
| 已核對建置列出的私人查閱條目 | `npm run build -- --update-reader-baseline` |

更新基準後審查差異，並用新角色與舊存檔核對。產物不提交。
