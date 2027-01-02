# 驗證與測試

## 選擇驗證範圍

從變更可能影響的結果選測，依[回歸腳本](../tools/run-validations.js)的實際斷言判斷涵蓋範圍。共用邏輯要涵蓋受影響的使用路徑。

回歸案例優先補在既有腳本。失敗時查明是實作、測試、環境或既有問題，修正後重跑相關案例。不削弱斷言或跳過失敗。只有[缺少私人 PDF 資源](#私人-pdf-資源與唯一略過例外)時可略過依賴該資源的檢查。發布流程不跑整套回歸，發布檢查與本機結果分開回報。

| 變更 | 應核對 |
| --- | --- |
| 純文件 | 核對內容、連結、章節引用與命令即可。 |
| JavaScript 或規則 | 修改的 JS 執行 `node --check`。依實際行為核對規則、計算及受影響的畫面。 |
| 持久化、匯入、分享 | [資料範圍](DATA-COMPATIBILITY.md)、自動存檔、JSON、分享還原、仍支援的舊資料及寫入失敗。 |
| 畫面、樣式、版面文字 | 桌機與窄螢幕操作，執行 `node validate-layout.js`。純 CSS 重構另比快照。 |
| 載入、產物或離線功能 | `node --test tools/minify-site.test.js`，再依[部署說明](DEPLOYMENT.md)驗證離線版和壓縮後發布副本。 |

## 執行方式

從專案根目錄執行，Node 版本依 [site.yml](../.github/workflows/site.yml)。需要執行專案腳本的新環境用 `npm ci` 安裝依賴。瀏覽器按案例安裝，例如 `npx --no-install playwright install chromium`。

`npm test` 依 [package.json](../package.json) 先建置、檢查型別與設計、建立並驗證離線單檔、測試壓縮工具，再執行回歸。離線單檔需要 PowerShell 7（`pwsh`）。離線版會替換網站的部分文字與程式，改到分享、PDF 或安裝入口時，可單跑 `npm run build:offline`。指定腳本只縮小最後一步。

```sh
npm test -- validate-spellbook.js validate-workspace.js
```

依進度選擇範圍，一次只跑一組：

| 時機 | 執行內容 |
| --- | --- |
| 開發中 | 只跑受影響的區段或檢查，見下方 `--only` 與[各區段開關](#容易漏掉的案例)。 |
| 一批改完 | `npm run test:core`，再加受影響的腳本，例如 `npm run test:core -- validate-user-classes.js`。 |
| 推送前 | 完整的適用回歸。核心檢查不能取代。 |

`validate-ui.js` 與 `validate-action-metadata.js` 逐段執行，某段失敗仍會跑完其他段，最後列出失敗項目與重跑指令。單段超過 5 分鐘算失敗，多半是頁面跳出沒人按的視窗。連續失敗 5 段視為整站異常，會提前停止並註明剩下幾段沒跑。`--list` 列出檢查名稱，`--only` 只跑指定的檢查。

```sh
npm run test:one -- validate-ui.js --list
npm run test:one -- validate-ui.js --only verifySaveFormat,verifyTabLock
```

新增檢查時自己開頁面、自己關閉，不依賴前一段留下的狀態，並加入該腳本的 `listChecks()`。逐段執行由[共用工具](../tools/regression-checks.js)負責。提示訊息可能壓住按鈕，用[工作區工具](../tools/regression-workspace.js)的 `clickTabletopUndo`、`closeDiceRoller` 先滑掉再按，不要等它自己消失。

`npm run test:one` 只跑一支腳本，並轉送後面的參數，例如裝好 WebKit 後用 `npm run test:one -- validate-workspace.js --webkit`。它和 `npm test` 一樣改用公開產物，跑完恢復本機預覽。中途強制關閉時，用 `npm run build` 恢復。

## 公開與私人規則回歸

- `npm test` 先驗證本機 YAML，回歸階段使用公開產物，完成後恢復本機預覽。共用功能用虛構資料測試，乾淨的 checkout 不需私人包。`npm run test:one` 也是如此。直接用 `node` 單跑腳本則使用目前的產物，本機有私人包時可能因內容不同而誤報，本文件列出的 `node validate-*.js` 命令都可改用 `npm run test:one -- validate-*.js` 執行。
- `npm run test:isolation` 比較本機與公開建置的共用產物，並確認公開版私人檔為空白範本。這些命令共用產物，請依序執行。
- 私人魔法物品的缺包、補回與分享用 `node validate-ui.js --only verifyPrivateMagicItemPersistence`。商店搜尋、別名、基本款與充能用 `npm test -- validate-spell-search.js`，以公開產物搭配虛構物品測試。
- 怪物資料與異獸之友用 `node validate-ui.js --creatures-only`，資料查閱用 `node validate-workspace.js --reference-only`，包含免創角，以及從角色卡與跑團開啟時角色不變。形態與職業模板分別跑 `node validate-tabletop-druid.js`、`node validate-custom-class-entities.js`。這四組用虛構怪物模擬 MM，包括缺包與補回，不需安裝私人包。
- 棲地、寶藏與唯讀物品查詢可單跑 `node validate-ui.js --only verifyBestiaryLists,verifyBestiaryViewer`。同時修改分類或表格資料格式時，再跑 `npm run test:isolation` 驗證欄位、引用、百分骰區間與公開產物。

## 私人 PDF 資源與唯一略過例外

直式角色卡的範本與字型不隨公開 repo 提供，正式站部署時另行加入。`npm test` 只自動補缺檔。要更新既有資源，用 `npm run assets:private`。來源由 `PRIVATE_PAGES_DIR` 指定或由[複製工具](../tools/copy-private-assets.js)尋找主要 checkout 旁的私人 repo，複製的檔案不提交。

確實無法取得私人資源時可用 `npm test -- --no-private-assets`。單跑腳本時設 `DND_NO_PRIVATE_ASSETS=1`。只略過依賴缺少的私人 PDF 資源的檢查，檔案齊全時不生效。回報實際略過範圍，其他失敗照常處理。

## 瀏覽器操作

**任何測試載入本站都須帶 `analytics=owner`，置於 `#` 前。** 包含本機、正式站、`file://`、新分頁、新 context 與分享網址，例如 `/?analytics=owner#share=…`。禁止向真實 GA4 送測試事件。

[首頁](../index.html)儲存站主偏好後會從網址列移除 `analytics`。再次載入時用原測試網址，或在目前網址補回參數並保留其他查詢條件與片段。

臨時檢查可直接使用既有回歸、Playwright 或[專案 CLI 技能](../.agents/skills/playwright-cli/SKILL.md)。法律聲明擋住操作時可關閉。結束時關閉本次開啟的瀏覽器並清除臨時腳本。稽核警告依實際畫面判斷，保留原生下拉與文字區垂直縮放。

為 Chromium 新增回歸時，在載入 Playwright 後沿用 [法律聲明 helper](../tools/regression-legal-notice.js)。它只掛接 `chromium.launch`，其他引擎須自行確認。測試聲明本身時不得干擾視窗。

網站代擲 D20 前都會先開視窗。上述 helper 會載入[擲骰詢問工具](../tools/regression-d20-prompt.js)，代按沒有已知來源的一般詢問。有來源、資源選項或優劣相抵時由案例自己選，測試一般詢問本身時先呼叫 `keepD20Prompt(page)`。

## 容易漏掉的案例

- 職業特性的版本切換用 `node validate-ui.js --class-reader-only`，涵蓋等級跳轉、兩排頁籤、有獨立頁籤的選項、子職預覽與選用、分享唯讀、附錄和缺少部分譯文的情境。以公開建置搭配虛構私人資料執行。自創子職的選項預覽另跑 `node validate-ui.js --subclass-only`。
- 骰面選單、設定、匯出頁與角落按鈕用 `node validate-ui.js --appearance-only`。骰面是三角形，按鈕方框的中心可能落在隔壁那一面，測試一律用[工作區工具](../tools/regression-workspace.js)的 `clickMenuEntry`、`openSettings`、`chooseSetting` 與 `openReference`，不直接點方框。快速創角入口與導覽另跑 `node validate-onboarding.js --guides-only`。
- 快速創角沿用 [草稿工具](../tools/regression-quick-build.js)，讓正式還原流程計算選項，勿攔截網站取得私有函式。測取消或失敗時只準備草稿。核對提交前未報成功、失敗後角色與物品仍在、舊資料讀取失敗可重試。
- toast 的顯示時間、離開畫面時暫停、滑動關閉與長訊息保留用 `node validate-ui.js --only verifyToasts`。連擲傷害、視窗切換、按鈕換排與手機鍵盤的定位用 `node validate-ui.js --only verifyToastPlacement`。兩組都包含在 `--gestures-only`。導覽中另跑 `node validate-onboarding.js --dice-only`，確認提示讓開發光的骰子與導覽按鈕。
- 自動存檔失敗的常駐提示、重試與匯出備份用 `node validate-ui.js --library-limits-only`，自創房規讀不到的提示與兩者並存用 `--tab-lock-only`。
- 自動存檔的時機用 `node validate-ui.js --only verifyAutosaveTiming`，離開頁面的備份與補回用 `--only verifyExitCopy`。多分頁自動更新用 `--only verifyTabSync`，存檔衝突用 `--only verifyTabLock`。按上一頁叫回舊畫面用 `--only verifyPageReturn`，它只模擬事件。要實測叫回，用完整版 Chromium（`channel: "chromium"`）並移除 `--disable-back-forward-cache`，伺服器不可回 `no-store`。其他檢查要等存檔時，等 `autosaveDirty` 變回 false 或直接呼叫 `flushPendingAutosave()`，不寫死秒數。移除角色正在用的房規作品會先請玩家確認，用[工作區工具](../tools/regression-workspace.js)的 `removeUsedWork`，否則測試會一直等下去。
- 跑團施法的來源與選擇可在 VM 核對。涉及還原、視窗或擲骰歷史時用[瀏覽器案例](../tools/regression-casting-browser.js)，確認選擇後資源改變不會改扣另一格。
- 房規格式與拒絕匯入用[既有作品的 VM](../tools/regression-user-validation.js)，同查回傳值、掛載與儲存結果。跨角色使用走[實際工作區](../tools/regression-user-application.js)。作品暫缺時分別驗證生效結果與原引用，補回後再驗效果。
- 跑團操作區用 `node validate-action-metadata.js --operation-area-only` 核對再按同一顆收回說明，以及 320、520、521、720px 的主次操作位置、升級、耗盡、狀態切換、常用星形、房規擲骰和超魔法。另以 320px 掃描目前內容包各職業與子職在 20 級可展開的動作、附贈、移動及反應，確認星形位置和按鈕歸屬。可加 `--webkit` 重跑。變形及生命骰另跑 `node validate-tabletop-druid.js` 與 `node validate-tabletop-rest.js`。
- 跑團動作與武器結算用 `node validate-action-metadata.js --resolution-only` 核對擒抱、推撞、徒手、武器攻擊與裝備切換，包含手機和桌機的按鈕尺寸與排列。同一項也核對每次攻擊先確認命中與重擊再擲傷害、各項武器精通與戰術大師的替換、兇蠻打手的兩次傷害、未命中沒有後續時只用短提示、真擊術、攻擊動作的攻擊次數（含兼職與契約武器），以及鑽研攻擊與侵擾在下一次攻擊前的詢問、保留、用掉和換角色後失效，只跑這些用 `--only verifyWeaponAttacks`。
- 隱形用 `node validate-action-metadata.js --only verifyRogueHiding,verifyInvisibility` 核對基本躲藏、詠唱、先攻、攻擊、多重來源、物品及專注，可加 `--webkit`。
- 盜賊與妙手用 `node validate-action-metadata.js --rogue-only` 核對偷襲扣骰、重擊、靈巧打擊排在所有傷害之後、動作卡單擲偷襲、檢定、豁免、移動和附贈動作。同一項也核對躲藏的擲骰、察覺 DC、存讀、攻擊後結束與伏擊，已知的優勢與劣勢，真擊術的偷襲類型，以及兼職聖騎士的斬技與兼職遊俠的破陣者怎麼和偷襲、躲藏一起結算，可加 `--webkit`。物品充能、快手啟動與卷軸檢定用 `node validate-spell-search.js --magic-device-only`，長休改選兩種精通武器用 `node validate-tabletop-rest.js`。
- 野蠻人與狂戰士用 `node validate-action-metadata.js --barbarian-only` 核對魯莽攻擊、狂怒與殘暴打擊的命中結算，報復與藉機攻擊的顆數，標「優勢」的擲骰詢問，原初學識、不屈之力、擲先攻時的持久狂暴，以及野蠻人、戰士與聖騎士的長休改選精通，可加 `--webkit`。
- 吟遊詩人與逸聞學院用 `node validate-action-metadata.js --bard-only` 核對擲先攻時的卓越激勵、無雙絕技在武器與法術攻擊未命中後的加骰、反迷惑的豁免重擲、給予激勵的訊息、激勵用完時的法術位轉換，以及創世之言與律令醫療的治療對象，可加 `--webkit`。
- 武僧與散手武者用 `node validate-action-metadata.js --monk-only` 核對擲先攻時的調息歸元與凝神入化（含兼職一起勾選）、聚氣凝神卡片內的三招、疾風連擊逐擊結算與中途繼續、震懾打擊、散打技巧、震顫掌的跨休息保留、卸力化勁與輕身緩落的減傷、運功療傷、清心靜體、反射閃避、千錘百鍊含死亡豁免，以及狂暴中武藝改用力量，可加 `--webkit`。
- 術士與龍族術法用 `node validate-action-metadata.js --sorcerer-only` 核對超魔法的適用條件與扣點、天生術法的優勢、強效與追蹤法術的重擲、元素親和、術法衝擊追加骰、龍翼恢復及免專注的龍族喚靈術，可加 `--webkit`。同一項也核對自創超魔法的名額與結算，以及卷軸、魔法物品和儲存法術的提醒與扣點時機。
- 契術師與邪魔宗主用 `node validate-action-metadata.js --warlock-only` 核對巧取魔源恢復的法術位、魔能斬擊與啜飲生機的命中結算和扣用、打入地獄、黑暗強運、黑暗之賜的臨時 HP、祈喚指定的戲法、脆弱詛咒逐束追加傷害及魔鬼視界，可加 `--webkit`。
- 法師與塑能師用 `node validate-action-metadata.js --wizard-only` 核對強力戲法的未命中與豁免減半、法術塑形的保護人數、雷霆萬鈞的適用條件、最大傷害、反噬扣血與次數、奧術回想，以及休息視窗的記憶法術與爐火純青提醒，可加 `--webkit`。
- 牧師用 `node validate-action-metadata.js --cleric-only` 核對引導神力、神佑打擊與神聖干預的選擇、擲骰和資源消耗。同一項也核對虔誠護盾、祝福術、援助術與防死結界對自己施放後的 AC、擲骰、HP 與歸零處理，以及復原、休息、專注中斷、存讀和分享。各職業共用的施法與休息說明也在這裡，包含沒有施法方式時停用按鈕、換專注的警告與結果、受傷時的專注豁免、治療自己後的 HP 和休息訊息，可加 `--webkit`。生命領域的法術治療另跑 `node validate-tabletop-spellcasting.js`。
- 德魯伊與大地結社用 `node validate-action-metadata.js --druid-only` 核對擲先攻時的常青荒野形態、獸形施法的材料限制、強化元素狂怒的射程、原初打擊的命中結算與重擊、休息提醒，以及自然聖域和自然恢復的說明，可加 `--webkit`。同一項也核對野獸攻擊卡的攻擊結算，包含多段傷害、受創時改用的傷害、說明裡的骰子、充能標記、祝福術、手動輸入、改傷害類型與房規變身，以及變形視窗的選擇和變形後的藉機攻擊。荒野形態、已知形態與大地之援另跑 `node validate-tabletop-druid.js`。
- 聖騎士與奉獻之誓用 `node validate-action-metadata.js --paladin-only` 核對聖療、靈氣、引導神力、祝聖武器的裝備與存檔、聖光打擊和聖潔光輪。同一項也核對命中視窗的斬技與重擊加倍、熾焰斬的後續傷害、神恩、閃耀斬的優勢詢問、英雄氣概的臨時 HP、聖威懾敵的結果，以及提早結束的確認。加 `--webkit` 複驗互動。至聖斬、護佑斬技與召來坐騎另跑 `node validate-tabletop-spellcasting.js`。
- 遊俠與獵人用 `node validate-action-metadata.js --ranger-only` 核對不知疲倦、自然帷幕、破陣者的第二擊（含彈藥、裝填、手擲與真擊術）、卓越狩獵目標與斬殺者的命中勾選和重複提醒、卓越狩獵防禦的減傷與復原、附贈頁的獵人印記卡，以及藉機攻擊的精準追獵提醒，可加 `--webkit`。獵人印記與斬殺者的命中結算、追蹤檢定和藤縛閃的後續傷害見 `node validate-tabletop-spellcasting.js`。兼職語言、越野與盲視見 `node validate-ui.js --class-picks-only`，休息改選與力竭見 `node validate-tabletop-rest.js`。
- 戰士用 `node validate-action-metadata.js --fighter-only` 驗證回氣、戰術思維、動作如潮和不屈。戰術大師與勇士重擊走同腳本的 `--resolution-only`。回合開始、死亡豁免與兼職重擲用 `node validate-tabletop-rest.js --champion-only`。三者都可加 `--webkit`。
- 內建職業提示用 `node validate-action-metadata.js --class-actions-only` 核對選項、資源、狀態、分頁與法術來源。此案例也比對公開版的專長動作名稱，本機有私人包時改用 `npm run test:one` 執行。
- 自創背景省略屬性加值、專長與工具，以及給語言、合併撞號和兩張角色共用，用 `node validate-ui.js --only verifyUserBackgroundLanguages,verifyUserBackgroundWithoutAbilities,verifyUserBackgroundOptionalEditor`。基本語言格數、背景第 2 項工具與自填工具用 `--only verifyBaseLanguageSlots,verifyBackgroundToolSlots`。自創職業的公式準備數、晚開始施法與指名武器用 `node validate-user-classes.js --class-2014-only`。改到格式或版本轉換時，另跑 `node validate-custom-class-library.js`。
- 房規提示用 `node validate-ui.js --hints-only` 核對各類作品的選項與狀態，另跑 `node validate-user-classes.js` 檢查新增、刪除、重存多筆提示，以及狀態切換前後的分頁結果。
- 內建召喚物用 `node validate-spellbook.js` 核對資料卡試算，用 `node validate-tabletop-spellcasting.js` 核對升環、施法數值、取消與施放後的擲骰紀錄。從物品儲法施放時，另跑 `node validate-custom-class-stored-spell.js` 確認沿用儲法當時的數值。

## 設計工程檢查

單跑 `npm run check:design` 前先建置。必要配色按 WCAG 4.5:1 判定，APCA 依[設計目標](../DESIGN.md#配色語意與可讀性)人工判讀。完整閱讀區用 `node tools/contrast-audit.js`。靜態檢查不能涵蓋動態樣式、全部狀態或舊 Safari 實機操作。

`node validate-layout.js --report` 只列問題，不能當作通過。純 CSS 重構執行 `node tools/visual-snapshot.js check`，預設對照 `main`，可用 `--base` 指定基準。四種外觀與各寬度應零差異，刻意改版則逐一核對差異。

## 外部原文校核

比對 SRD 5.2.1 英文 Markdown 時，將下例的 `../srd` 換成存放 `classes.md`、`spells.md`、`monsters-A-Z.md` 和 `animals.md` 的外部目錄。

```sh
node tools/class-content/verify.js --srd ../srd/classes.md
node tools/spell-reference/validate.js --srd ../srd/spells.md
node tools/bestiary/verify.js --srd ../srd
```

法術可省略 `--srd` 只查庫內譯文。疑點需人工判讀，`--strict` 也將未確認疑點算作失敗。確認無須調整時把「疑點 」後的完整文字與理由記入 [reviewed-suspects.json](../tools/spell-reference/reviewed-suspects.json)。

## 效能比較

同機、同電源模式、同瀏覽器版本及同一套量測情境下執行 `npm run perf`，對照[專案基準](performance-baseline.json)。環境不同時，先在修改前用 `npm run perf -- --record`，把 `.performance/latest.json` 另存到工作樹外，再用 `npm run perf -- --baseline ../before.json` 比較。完整量測會覆寫 latest。

以中位數觀察趨勢。退步或 p95 明顯惡化先重測，再查原始樣本與 `memoryTraces`。結果含自動化與等待繪製時間，無法代表實機或正式站延遲。堆積增量不能單獨證明洩漏。更新基準前先確認來源版本、環境和樣本。
