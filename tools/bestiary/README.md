# 怪物資料庫工具

`content/srd/bestiary/` 是 SRD 5.2.1 怪物的新格式（一隻一檔＋`_shared.yaml`，只有 SRD 版，資料卡由 `bestiary.js` 從結構畫出來）。寫法見 [content/README.md](../../content/README.md) 的「怪物資料庫」。德魯伊荒野形態讀這裡的野獸（5d 起）；舊的 91 隻（`content/srd/monsters/`）已退役，只剩召喚坐騎法術的異界坐騎。

## 建置（`npm run build`）

| 檔案 | 用途 |
| --- | --- |
| `load.js` | 讀內容檔：schema、跨檔檢查（技能、狀態、法術 ID、裝備品名、語言、類型標籤、條目 ID 規則、中文名不重複、不和自訂內容的數值名稱相撞（ID 由 `bestiary-id-baseline.json` 把關）、沒有 TODO 或沒翻的英文），再用網站的 `bestiary.js` 把每隻都畫一次 |
| `catalog.js` | 在 Node 執行 `bestiary.js`（建置與下面的工具共用同一支產生器） |
| `id-baseline.js` | `bestiary-id-baseline.json`（`creatures`、`entries`） |
| `site-data.js` | 產生 `bestiary-index.generated.js`（同步載入，含野獸的完整資料）與 `bestiary-data.generated.js`（延遲載入，野獸以外） |
| `legacy-monsters.json` | 舊 91 隻（`content/srd/monsters/`）退役前凍結的名稱與條目 ID 對照（中文名、英文名、條目 ID 與 SRD 版／英文的條目名），只給 `work.js`（轉換、譯名表預填）用；不再更新 |

## M3 翻譯工具（讀外部英文檔；不在 `npm test`、不進產物）

英文只在 **repo 外的工作資料夾**（例如共用筆記資料夾的 `bestiary-work/`）：含英文或 TODO 的檔案不進 repo、不進建置。工作資料夾的內容：

| 檔案 | 內容 |
| --- | --- |
| `drafts/<id>.json` | 英文轉出的結構：數字、攻擊、豁免、傷害、次數、施法、法術、狀態都已填好，中文欄位是 `TODO:<key>` |
| `glossary.json` | 第 0 批：譯名表（怪物名、條目名、形態、類型標籤、網站沒有的語言、共用句）；已預填 repo、`_shared.yaml` 與舊 91 隻的譯名（`legacy-monsters.json`） |
| `todo/<批次>.json` | 每批的待翻清單：`{ key, kind, en, tokens?, context?, zh }`；`context` 是產生器畫出的整條（這一格顯示【待翻】），`fromGlossary` 表示名稱已由譯名表預填 |
| `batches.json` | 分批清單、已寫進 repo 的生物、解析問題 |
| `rejected/<批次>.json` | 寫回時沒通過的條目（`key` 與原因），退回翻譯 |

| 指令 | 用途 |
| --- | --- |
| `node tools/bestiary/todo.js --srd <SRD 資料夾> --work <工作資料夾>` | ① 自動轉換＋② 挑出待翻清單與譯名表＋④ 分批。重跑時保留已填的 `zh`（英文變了的標 `stale`）；已寫進 repo 的生物不再列入批次 |
| `node tools/bestiary/writeback.js --work <工作資料夾> --batch <批次> [--dry-run]` | ③ 寫回與核對：記號集合與數字和英文相同（`{self}` 只看有沒有）、譯名表照用（例外時在該項寫 `glossaryException` 說明）、沒有 TODO 與沒翻的英文、共用句與類型標籤有譯文、參照的生物已在 repo 或同一批；寫進去後用建置的檢查整批再驗，不過就全部還原 |
| `node tools/bestiary/verify.js --srd <SRD 資料夾> [id …]` | 對英文核對 `content/srd/bestiary`：再轉一次逐欄比對結構（AC、HP、速度、屬性、豁免、技能、攻擊、觸及射程、傷害骰、DC、範圍、次數、法術），中文欄位比對記號與數字 |

`<SRD 資料夾>` 是 SRD 5.2.1 英文 Markdown 的資料夾（`monsters-A-Z.md`、`animals.md`）。

### 翻譯的流程（M3）

1. `todo.js` 產生工作資料夾。
2. 翻譯 session 先填 `glossary.json`（台灣習慣譯名，`basis` 寫依據），再重跑 `todo.js` 把名稱預填到各批。
3. 依批次填 `todo/<批次>.json` 的 `zh`：照「直譯 → 語感重組 → 驗收」；`tokens` 的記號原樣放進中文句（`{self}` 是簡稱，可以省略重複的；`{entry:x}` 顯示條目名，`{dice:…}` 顯示「7（2d6）毒素傷害」，所以中文不用再寫「傷害」）；可用 `_斜體_` 寫「_第一次失敗：_」這類小標。
4. `writeback.js --batch <批次>`，`rejected` 退回重翻，直到全部通過。
5. `npm run build -- --update-id-baseline`（新的 id 是刻意新增）、`verify.js`。

### 分批

第 1 批是異獸之友（5b）的候選：智力 ≤4、不是邪惡、不是集群、CR ≤1（規劃稿 21.26 第 18 項）；其他依類型分組，每批 35 隻以內。同一批裡的生物互相參照（召喚、分裂、變身）時一起寫回。

### 轉換的約定

- ID 照現有規則：生物 id 是英文名轉小寫、底線；有攻擊檢定的條目依序 `attack-0`…，多重攻擊 `multi`，其他用英文名 kebab；和舊 91 隻同 id 的，沿用舊檔的條目 ID（例如章魚的 `ink`；舊檔退役前的名稱與條目 ID 凍結在 `legacy-monsters.json`，`work.js` 讀它）。
- 英文句裡的法術、傷害、狀態、其他怪物（粗體）、主詞、這隻的其他條目名先換成代入記號；翻譯時記號原樣保留。
- 名稱相同、換成記號後英文完全一樣的純文字條目（2 隻以上）做成共用句（`std`），翻一次、全部一致。
- 來源的排版錯誤（`+17 to hit`、`reach 5 ft or`、屬性表格錯位、斜體包住多個法術、`Long-strider`）照 SRD 數值容忍。

SRD 原文為 CC BY 4.0（Wizards of the Coast），授權與 Attribution 見 README。
