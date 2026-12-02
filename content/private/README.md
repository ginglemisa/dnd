# 私人內容包（content/private）

這個資料夾放**只在你自己電腦上用**的內容，例如 SRD 以外的書裡的子職、自己寫的職業。本機建置時會讀進來，讓你的角色卡多出這些選項；公開網站、離線角色卡與分享連結都不會有它們。

## 什麼會進 GitHub

只有資料夾結構會進 git：這份 `README.md` 和每個子資料夾的 `.gitkeep`。你放進來的其他檔案（`.yaml`、筆記、圖片、`class-id-baseline.json`）一律被 `.gitignore` 擋掉，不會被提交。

放好檔案後，可以用這行確認它真的被忽略（有印出規則就是被忽略）：

```powershell
git check-ignore -v content/private/subclasses/你的檔案.yaml
```

**私人內容不得提交，也不得複製到公開的檔案**（含公開的內容檔、文件與程式註解）；非 SRD 的名稱與原文只能留在這裡。

## 子資料夾

| 資料夾 | 建置會不會讀 | 放什麼 |
| --- | --- | --- |
| `classes/` | 會 | 私人職業，一個職業一個檔，格式同公開職業檔（[content/README.md](../README.md)「職業檔」，schema 是 `content/schema/class.schema.json`）。 |
| `subclasses/` | 會 | 私人子職，可以掛在公開職業或私人職業底下，格式同公開子職檔（[content/README.md](../README.md)「子職」「子職檔」，schema 是 `content/schema/subclass.schema.json`）。不會施法的職業的子職可以寫三分之一施法（見「子職」那節的 `spellcasting`）。 |
| `spells/` | 不會（格式已訂、尚未啟用） | 私人法術，格式見 [content/README.md](../README.md)「私人法術（尚未啟用）」，`source: private`。放了也不會出現在網站上。 |
| `notes/` | 不會 | 開發筆記，例如提到非 SRD 名稱、所以不能寫進公開規劃稿的分析。 |

另外，建置也認得 `class-extensions/`（補充其他內容包的職業，schema 是 `class-extension.schema.json`），但目前能補的只有兼職資料 `multiclass`，公開職業都已經寫了、再補會建置失敗，所以這裡沒有預先建這個資料夾。

私人內容的寫法和公開內容一樣，只有兩個差別：

- 不能寫 `srd` 區塊（SRD 版只給公開內容，寫了建置失敗）。
- 持久化 ID 另外記在 `content/private/class-id-baseline.json`（和公開的 `class-id-baseline.json` 分開，同樣不提交）。第一次放私人職業或子職時，建置會說這個檔不存在，確認內容沒問題後執行 `npm run build -- --update-id-baseline` 建立。之後 ID 不見或改名，建置一樣會擋下來（見 [content/README.md](../README.md)「不可改名的 ID」）。

## 會讓建置失敗的東西

- 放了 `feats/`、`backgrounds/` 或 `races/` 資料夾（就算是空的）：私人專長、背景、種族都還不支援。
- 放了 `rules/multiclass.yaml`：兼職規則只能有一份，公開的 `content/srd/rules/multiclass.yaml` 已經有了。
- 職業或子職的 ID 和公開內容重複，或格式不符合 schema。

## 建置之後去哪裡看

在專案根目錄執行 `npm run build`（或 `npm run dev`）。私人職業、子職會寫進根目錄的 `class-content.private.generated.js`（不提交）；網站在公開資料之後載入它，你的電腦上就看得到私人內容，例如子職選單多出你的子職。

確認有沒有讀到：

- 建置訊息的「職業、子職」數量比沒放私人內容時多。
- `class-content.private.generated.js` 開頭寫「由 npm run build 從私人內容包（content/private）產生」，裡面有你的職業。沒有任何私人職業、子職時，這個檔只有一行註解（「沒有私人內容包…」），這是正常的。

以下情況一律只有公開內容，`class-content.private.generated.js` 是空的：GitHub Actions 的上線建置、`npm run build -- --public-only`（想看公開網站的樣子時用），以及離線角色卡 `twd20.html`。新開的 git worktree 只有這份 README 與空資料夾，私人檔案要自己複製過去。
