# twD20｜5.5 版手機角卡

twD20 是 Reggie Tsai 製作的手機角卡網站，協助新手快速建立 1～20 級角色、查閱規則摘要。

可用於 TRPG 體驗場、推廣活動、收費團；預設現場有主持人協助說明規則。

[正式網站](https://twd20.com) · [Legal & About](https://twd20.com/#legal-about-modal) · [GitHub](https://github.com/ginglemisa/dnd)

## 主要功能

- **創角與角色卡**：27 購點、屬性擲骰、快速創角與導覽，自動整理數值、技能、裝備、動作及法術。
- **兼職**：在工具選單打開「開放兼職」後，可以加入其他職業；等級、生命骰、熟練、專長、法術位與職業資源照各職業分開計算。
- **規則查閱**：職業與法術可切換「網站版」與「SRD 版」（SRD 5.2.1 直譯），並可查閱 SRD 全部法術、魔法物品與怪物資料。
- **自創房規資料庫**：自創專長、子職、種族、背景、法術、物品、生物、魔能祈喚、超魔法與選項庫，存在這台裝置，角色卡可以直接選用。
- **跑團模式**：管理生命值、狀態、死亡豁免、專注、法術位與職業資源，操作武器攻擊、施法及擲骰。
- **保存與輸出**：本機自動儲存、JSON 匯入／匯出、分享網址、QR Code 與 PDF 角色卡。
- **冒險日誌**：記錄團錄與獎勵，支援書頁閱讀、全文搜尋及整本匯入／匯出。
- **外觀與離線使用**：暖紙／經典主題、亮色／暗色。正式站可從工具選單加入主畫面；從主畫面打開、看到「可以離線使用」後，沒網路也能開角卡。另提供不含 PDF 匯出的單檔離線版。

## 資料保存與分享

角色與冒險日誌保存在目前瀏覽器。清除網站資料、更換瀏覽器、App 或裝置可能遺失紀錄，請定期匯出 JSON 備份。

**角色與日誌須分別匯出**；角色 JSON 包含頭像與整個自創房規資料庫，不包含日誌。

匯入角色 JSON 會取代目前角色，並重設相關本機紀錄與偏好；檔案裡的自創房規資料庫會取代這台裝置上的，有作品會被移除時會先確認。日誌及外觀設定會保留。

同一個瀏覽器同時開好幾個角色卡分頁時，只有一個分頁會自動存檔，其他分頁會顯示提示，避免互相覆蓋。

匯入日誌則會經確認後取代整本日誌，請先備份。

「分享角卡」可選擇資料直接包含在網址中的**永久網址**，或保存 **90 天**的 **TWD20 短網址**。

分享模式是唯讀角色卡：可以操作 HP、法術位、物品裝備與跑團模式，但不能更改角色能力，也不會覆蓋你裝置上的角色卡與設定。重新整理或離開後變更就會消失，要保留請匯出 JSON 或 PDF。跑團自訂按鈕、隱藏按鈕、戰鬥筆記，以及角色用到的自創房規資料庫作品會隨連結分享；角色圖片不會。

日誌不隨角色分享，清除角色紀錄也不會刪除日誌；自創房規資料庫預設也會保留，要一起刪除時需另外勾選。

本站使用 Google Analytics 觀察整體使用情況，供更新參考，不用於商業行為；分享網址停用追蹤。

## 授權、素材與法律聲明

本專案有權授權的原始程式碼採 [MIT License](LICENSE.txt)，使用與散布時須保留其著作權及授權聲明；第三方內容仍依各自原始條件處理。

規則內容改編自 [SRD 5.2.1](https://www.dndbeyond.com/srd)，採 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode)，經翻譯、縮寫、改寫整理；法術詳情的「SRD 版」與魔法物品的說明則是逐句直譯。

使用素材：

- [Noto Sans TC](https://fonts.google.com/noto/specimen/Noto+Sans+TC)、[Source Han Serif](https://github.com/adobe-fonts/source-han-serif)（美觀易讀版 PDF 用的是它的 Big5 子集，依 OFL 改名為 twD20 Serif TC，產生方式見 [tools/pdf-font](tools/pdf-font/README.md)）
- [SRD 中文角色紙](https://tinyurl.com/srd5etw)，排版：[赤赤@AkaA](https://x.com/AkaAAkaAka)；[無表格 PDF／原 PNG](https://drive.google.com/drive/folders/1brrzdbRcxMvxHcYYjyzs2N_8aPaQewW6?usp=sharing)
- [pdf-lib](https://github.com/Hopding/pdf-lib)、[fontkit](https://github.com/Hopding/fontkit)
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)（Kazuhiko Arase，MIT；`qrcode-generator.js` 保留原檔）；QR Code 是 DENSO WAVE 的註冊商標
- [claude-animated-text](https://github.com/POUND0423/claude-animated-text)（MIT，Copyright (c) 2026 pound (POUND0423)）：「選擇職業」視窗的文字動畫改寫自其中的效果，`class-ritual.js` 檔頭保留完整的著作權與授權聲明
- 職業圖示：[game-icons.net](https://game-icons.net/)，採 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)；已移除背景並改為隨主題變色的單色圖示
  - Lorc：Battle axe（野蠻人）、Music spell（吟遊詩人）、Holy symbol（牧師）、Sprout disc（德魯伊）、Sword wound（戰士）、Punch blast（武僧）、Winged sword（聖騎士）、Target arrows（遊俠）、Cloak and Dagger（盜賊）、Fireball（術士）、Transfuse（契術師）
  - Delapouite：Spell book（法師）

大部分程式碼與文字由生成式 AI 協助產生；MIT 授權僅限作者依法有權授予的範圍，不涵蓋第三方權利或另有授權的內容。

twD20 是獨立第三方相容工具，並非 Wizards of the Coast LLC 製作、贊助、認可或授權的官方產品；所提及名稱與商標屬各自權利人。

本工具依現況（AS IS）提供，不保證規則、翻譯、計算或功能完全正確；重製、改編、散布或商用時，請確認適用法律、平台規範及第三方授權。

### SRD Attribution

This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

## 聯絡

Email：[tsai.reggie428@gmail.com](mailto:tsai.reggie428@gmail.com) · 巴哈姆特站內信：`reggietsai`

歡迎回報問題、提出修改建議、fork 或分享本站。

fork 後執行測試：直式角色卡（原版版面的非官方中翻）的範本與字型不公開，請用 `npm test -- --no-private-assets`，只略過需要這兩個檔案的檢查，其他測試照常執行。