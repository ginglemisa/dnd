// 壓縮與合併完成後才算雜湊，讓瀏覽器能驗證實際收到的每個檔案。
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const { Parser } = require("htmlparser2");

// 首頁引用的本機腳本一律預快取。只有延遲載入的程式與資料需要另列。
const lazyScripts = [
  "legal-about.js", "class-srd.generated.js", "magic-item-text.generated.js",
  "bestiary-data.generated.js", "spell-srd.generated.js", "reference-book.generated.js",
  "pdf-lib.custom.min.js", "fontkit.custom.min.js", "pdf-field-map.js", "pdf-export.js"
];

function pageAssets(html, includeStyles = false) {
  const files = new Set();
  const base = "https://local.invalid/";
  new Parser({
    onopentag(tag, { src, href, rel }) {
      const stylesheet = includeStyles && tag === "link" && rel === "stylesheet";
      const asset = stylesheet ? href : tag === "script" && src;
      if (!asset) return;
      const url = new URL(asset, base);
      if (url.origin + "/" === base) files.add(url.pathname.slice(1));
    }
  }).end(html);
  return files;
}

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
  const html = readAsset(path.join(root, "index.html")).toString("utf8");
  const files = ["index.html", "manifest.webmanifest", ...pageAssets(html), ...lazyScripts];
  // Cloudflare 會改寫 HTML 裡的 email（每次內容不同），首頁雜湊就永遠不合、離線資料永遠下載不完。部署不中斷，只在 Actions 標出警告。
  if (/[\w.%+-]+@[\w-]+\.[a-z]{2,}/i.test(html)) {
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
module.exports = { buildWorker, pdfAssetNames, pageAssets, lazyScripts };
