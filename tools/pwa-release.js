// Jekyll 完成後才算雜湊，讓瀏覽器能驗證實際收到的每個檔案。
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

// 角色卡、跑團、規則查閱與 PDF 匯出程式。PDF 範本與字型很大、幾乎不變，另列在 pdfAssetNames。
const scriptNames = `
  analytics scroll-to-top dice-roller magic-items
  tool-content.generated equipment-text.generated equipment-notes spell-list condition action-panel character-rules app-dialog subclass-control
  workspace-data workspace-characters workspace-backup workspace-ui workspace-app share-short
  adventure-journal tabletop-resolution tabletop-resolution-editor transformation tabletop-mode creature-dialog tabletop-states tabletop-druid tabletop-resources tabletop-actions
  tabletop-spells tabletop-custom-spells legal-modal legal-about onboarding-tour quick-build
  spellbook spell-management share-readonly class-option-memory proficiency-check multiclass-ui class-ritual page-swipe
  deity-info al-rules sheet-utils feat-ui spell-sources class-features-ui equipment-content.generated
  search equipment-shop inventory inventory-ui magic-item-shop bestiary-viewer pdf-launcher sheet-spells rule-tips
  pwa user-content user-class-editor background-content.generated class-content.generated
  class-content.private.generated class-srd.generated feat-content.generated magic-item-content.generated
  magic-item-text.generated race-content.generated
  bestiary-index.generated bestiary bestiary-data.generated
  spell-content.generated spell-srd.generated
  pdf-lib.custom.min fontkit.custom.min pdf-field-map pdf-export
`.trim().split(/\s+/);

// PDF 匯出的範本與字型（約 19 MB）：不放進每版整套下載，由已安裝的 App 另外下載到固定快取，
// 雜湊變了才重抓。路徑與 pdf-export.js 相同；直式角色卡的兩個檔案只在部署時放上網站，沒有的就不列。
const pdfAssetNames = [
  "5e_char_sheet.pdf", "5e_char_sheet_of.pdf",
  "fonts/NotoSansTC-Regular-IdentityCID.otf", "fonts/twD20SerifTC-Bold.otf", "fonts/AdobeFanHeitiStd-Bold.otf"
];

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("base64");
}

function buildWorker(root, readAsset = file => fs.readFileSync(file)) {
  const files = ["index.html", "manifest.webmanifest", ...scriptNames.map(name => name + ".js")];
  // Cloudflare 會改寫 HTML 裡的 email（每次內容不同），首頁雜湊就永遠不合、離線資料永遠下載不完。部署不中斷，只在 Actions 標出警告。
  if (/[\w.%+-]+@[\w-]+\.[a-z]{2,}/i.test(readAsset(path.join(root, "index.html")).toString("utf8"))) {
    console.log("::warning file=index.html::index.html 含有 email 地址，Cloudflare 會改寫它，PWA 離線資料將無法下載完成");
  }
  for (const [dir, extensions] of [["css", [".css"]], ["images", [".webp", ".svg", ".png"]]]) {
    for (const name of fs.readdirSync(path.join(root, dir)).sort()) {
      if (extensions.includes(path.extname(name))) files.push(dir + "/" + name);
    }
  }
  const assets = Object.fromEntries(files.map(file => {
    const url = file === "index.html" ? "/" : "/" + file;
    return [url, "sha256-" + hash(readAsset(path.join(root, file)))];
  }));
  const pdfAssets = Object.fromEntries(pdfAssetNames
    .filter(file => fs.existsSync(path.join(root, file)))
    .map(file => ["/" + file, "sha256-" + hash(readAsset(path.join(root, file)))]));
  const version = hash(JSON.stringify(assets)).replace(/[^a-zA-Z0-9]/g, "");
  const template = fs.readFileSync(path.join(__dirname, "../sw.js"), "utf8");
  return "const RELEASE = " + JSON.stringify({ version, assets, pdfAssets }) + ";\n" + template;
}

if (require.main === module) {
  const root = path.resolve(process.argv[2]);
  if (root === path.resolve(__dirname, "..")) throw new Error("請指定發布目錄，避免覆寫 sw.js 原始碼");
  fs.writeFileSync(path.join(root, "sw.js"), buildWorker(root));
}
module.exports = { buildWorker, pdfAssetNames };
