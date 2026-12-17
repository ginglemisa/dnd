"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pageAssets, lazyScripts, pdfAssetNames } = require("./pwa-release");
const { PRIVATE_OUTPUT_NAME, PRIVATE_STUB } = require("./class-content/site-data");

// 不在首頁或 PWA 延遲載入清單內的公開檔案。分享用 QR Code 及 AL 返回腳本只走網路。
const extras = [
  "CNAME", "LICENSE.txt", "llms.txt", "robots.txt", "sitemap.xml", "og-image.jpg",
  "index.html", "manifest.webmanifest", "twd20.html", "ddals1.html", "info-pages.css",
  "qrcode-generator.js", "al-return.js",
  "images/apple-touch-icon.png", "images/icon-192.png", "images/icon-512.png",
  "images/icon-maskable.png", "images/icon-master.svg", "images/paper-warm-texture.webp",
  "images/dice.webp", "images/dice-warm-animated.webp",
  "images/logo-classic-dark.webp", "images/logo-classic-light.webp",
  "images/logo-warm-dark-transparent.webp", "images/logo-warm-light-transparent.webp",
  "images/sheet_dl_qr.webp", "images/sheet_dl_qr_dark.webp",
  "images/sheet_dl_qr_warm.webp", "images/sheet_dl_qr_warm_dark.webp"
];
const optional = new Set(["5e_char_sheet_of.pdf", "fonts/AdobeFanHeitiStd-Bold.otf"]);

function publicFiles(root) {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const files = new Set([...extras, ...lazyScripts, ...pdfAssetNames]);
  for (const name of pageAssets(html, true)) {
    if (!/^(?!validate-)[\w.-]+\.js$|^css\/[\w-]+\.css$/u.test(name)) {
      throw new Error("首頁資源不符合發布範圍：" + name);
    }
    files.add(name);
  }
  return files;
}

function prepare(root, output) {
  if (fs.readFileSync(path.join(root, PRIVATE_OUTPUT_NAME), "utf8") !== PRIVATE_STUB) {
    throw new Error("偵測到本機內容包，請先執行公開建置");
  }
  const files = publicFiles(root);
  fs.mkdirSync(output); // 拒絕沿用可能留有其他檔案的目錄。
  for (const name of files) {
    if (optional.has(name)) continue; // 由部署步驟另行提供，絕不讀取開發者本機副本。
    const source = path.join(root, name);
    if (!fs.lstatSync(source).isFile()) throw new Error("非一般檔案：" + name);
    const target = path.join(output, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}

function verify(root, output) {
  const expected = publicFiles(root);
  expected.add("sw.js");
  // 壓縮器保留原始單檔，另產生新版首頁引用的合併檔。
  for (const name of pageAssets(fs.readFileSync(path.join(output, "index.html"), "utf8"))) {
    if (/^(user-content|tabletop)-[\w-]+\.bundle\.js$/u.test(name)) expected.add(name);
  }
  const directories = new Set([...expected].map(name => path.posix.dirname(name)));
  function check(prefix) {
    for (const entry of fs.readdirSync(path.join(output, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory() && directories.has(name)) check(name + "/");
      else if (!entry.isFile() || !expected.delete(name)) throw new Error("非發布檔案：" + name);
    }
  }
  check("");
  for (const name of optional) expected.delete(name);
  if (expected.size) throw new Error("缺少發布檔案：" + [...expected].join("、"));
  if (fs.readFileSync(path.join(output, PRIVATE_OUTPUT_NAME), "utf8").trim()) {
    throw new Error("壓縮後的私人資料檔應為空白");
  }
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const [action, dest] = process.argv.slice(2);
  if (!dest || !["prepare", "verify"].includes(action)) throw new Error("用法：node tools/publish-site.js prepare|verify _site");
  (action === "prepare" ? prepare : verify)(root, path.resolve(dest));
}
module.exports = { publicFiles, prepare, verify };
