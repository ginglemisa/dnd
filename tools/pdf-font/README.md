# 角色卡 PDF 字型

## 橫式美觀易讀版

赤赤AkaA 橫式角色卡「美觀易讀版」PDF 使用 `fonts/twD20SerifTC-Bold.otf`。它是 Adobe 思源宋體繁中 Bold 的子集：

- 只留 Big5 全部字元（常用與次常用字），加上 ASCII、Latin-1、一般標點、中日文符號與假名、全形字元，以及網站內容與程式用到的字（例如 Big5 沒有的「獁」「−」）。另收錄自由輸入常用的「鈎」。
- 拿掉日、韓、簡體、香港等語言的地區異體字形。PDF 產生器不指定語言，本來就不會用到它們，所以排出來的字形與位置和原字型相同。
- 思源宋體採 [SIL Open Font License 1.1](https://openfontlicense.org/)，並保留了「Source」這個名稱，修改後的字型不得沿用，所以改名為 twD20 Serif TC。著作權與授權說明仍保留在字型的名稱表裡。

不在字型裡的字（簡體字、韓文、Big5 以外的罕用字）在 PDF 上會顯示成空白方框。網站內容用到的字由 `node validate-ui.js --pdf-only` 檢查；內容檔加了字型沒有的字，測試會失敗，這時重新產生字型。

### 重新產生宋體子集

需要 Python 3 與 [fontTools](https://github.com/fonttools/fonttools)（`pip install fonttools`，只有產生字型時用，網站與測試不需要）。

1. 從 [adobe-fonts/source-han-serif](https://github.com/adobe-fonts/source-han-serif) 的 release 取得 `OTF/TraditionalChinese/SourceHanSerifTC-Bold.otf`（目前用的是 2.003 版）。
2. 執行：

```bash
python -B tools/pdf-font/subset-serif.py <SourceHanSerifTC-Bold.otf 路徑>
```

結果寫到 `fonts/twD20SerifTC-Bold.otf`，產生子集時會一併執行下方的補字步驟。

## 補齊分數和單色符號

`pdf_glyphs.py` 用各字型現有的數字組合缺少的 ¼、½、¾，並為 ☑、⚔、🛡 補上單色輪廓。程式把新字形接在原有 CID 之後，保留既有字碼與字型別名，讓角色卡可編輯欄位的內容能對應到正確的字形。輸出副本移除已失效的字型數位簽章，請保留來源檔。

更新橫式可編輯版的 Noto 或直式的私人字型時，分別用下列方式產生副本。輸出資料夾須已存在。

```bash
python -B tools/pdf-font/pdf_glyphs.py <原始字型.otf> <輸出資料夾/同名字型.otf>
```

把副本放在測試環境的 `fonts/`，再執行 `npm run build` 和 `node validate-ui.js --pdf-only`。直式的 `AdobeFanHeitiStd-Bold.otf` 只放在[私人資源](../../docs/DEPLOYMENT.md#私人內容與發布資源)，不可加入公開版本庫。`npm run assets:private` 會從私人來源重新複製檔案，更新私人來源前先保留補字後的副本。
