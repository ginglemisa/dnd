# twD20｜5.5 版手機角卡

twD20 是 Reggie Tsai 製作的手機角卡網站，協助新手快速建立 1～20 級角色、查閱規則摘要。

可用於 TRPG 體驗場、推廣活動、收費團；預設現場有主持人協助說明規則。

[正式網站](https://twd20.com) · [Legal & About](https://twd20.com/#legal-about-modal) · [GitHub](https://github.com/ginglemisa/dnd)

## 使用與備份

角色卡支援快速創角、兼職與自創房規。跑團時可管理資源、擲骰、查閱規則和記錄冒險日誌。從選角頁或選單的「設定」加入主畫面後，開啟 App 並等到「可以離線使用」再離線。另有不含 PDF 匯出的單檔離線版。

**資料保存在目前瀏覽器。** 清除網站資料、更換瀏覽器、App 或裝置前，請先匯出 JSON。角色備份包含該角色的設定、日誌和用到的房規。要保留所有作品，選「自創房規資料庫」。搬移整個工作區則選「全部」。

## 設定跑團提示

內建職業的提醒會隨角色選項和跑團狀態切換。例如遊俠專注於「獵人印記」時，行動頁會提醒額外傷害，技能頁會提醒追蹤目標時的優勢。只適用於特定法術的提醒可在該法術卡上查看。

編輯自創房規時，在「跑團提示」先勾選頁面，再填提示文字。留空會沿用共用摘要，沒有摘要就顯示完整說明。想在不同頁面顯示不同文字，按「新增跑團提示」再設定一筆。

符合條件的提示都會出現。若同時指定角色選項和跑團狀態，兩者都要符合。想在變身時換一套提醒，兩筆都選同一個變身狀態，平時那筆選「未開啟時顯示」，變身那筆選「開啟時顯示」。詳見[支援作品與房規 JSON 範例](docs/HOMEBREW.md#依選項與狀態顯示跑團提示)。

## 設定法術召喚物

施放「召來坐騎」或「龍族喚靈術」時，在確認或結果視窗點選召喚物，就能查看這次施法的數值。等召喚物實際攻擊時，再點卡上的命中加值或傷害骰式。關閉結果視窗後不會儲存這張卡，從法術說明重新開啟時可選環階或補填數值。

先在「自創房規資料庫」新增生物，再到自創法術的敘述裡用大括號寫出生物名稱，例如「召喚{礁潮衛}」。生物的固定數值照常填。要讓 AC 隨施法環階提高，可填 `11+{法術環階}`，用 5 環法術位施放就會得到 AC 16。

跑團施法時點生物名稱，查看這次施法的資料卡。點命中加值或傷害骰式就能擲骰。從怪物資料庫直接開啟時會先看到公式，可選環階、套用目前角色或手動補值。試算不會消耗法術位。詳見[召喚物公式與房規 JSON 範例](docs/HOMEBREW.md#法術召喚物)。

## 分享角卡

「完整資料網址」把資料放在網址裡，沒有到期日，傳送時請保留完整網址。正式站也可建立短網址，分享資料會保存在短網址服務 30 天。

取得連結的人可以查看角色及用到的房規。**外貌描述在 75 字以內、背景故事與性格在 300 字以內時，分享視窗會預先勾選該項。** 若有不想公開的內容，建立連結前請取消勾選。超過字數的項目整段略過，頭像與整本冒險日誌需自行勾選。

接收者可在「種族」和「背景」分頁閱讀附上的角色介紹。要保留角色並自行修改，請選「另存為我的角色」。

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

公開版不含直式角色卡的私人範本與字型。Fork 後執行測試請參考[私人 PDF 資源與唯一略過例外](docs/TESTING.md#私人-pdf-資源與唯一略過例外)。
