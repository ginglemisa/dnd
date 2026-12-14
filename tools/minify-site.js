// 部署時壓縮發布目錄（GitHub Actions 的 Jekyll 建置之後、tools/pwa-release.js 之前）：node tools/minify-site.js _site
// 就地去掉本站自己的 HTML、JS、CSS 的空白、換行與註解；repo 原始碼維持可讀，壓縮後的檔案不提交。
// 只壓根目錄的 *.html、*.js（含 *.generated.js）、*.css 與 css/*.css；不壓：
// - 已經壓過的第三方檔（*.min.js）、sw.js（pwa-release.js 之後會用 repo 的範本重寫）、
// - 離線單檔 twd20.html（這次不壓）、從私人 repo 併入的 /al/*.html 與 ddex01xx.html（不是這個 repo 的程式）、
// - 子資料夾與根目錄的 validate-*.js（tools/、content/、cloudflare/、回歸測試跟著 git archive 進發布目錄，網站不載入）。
// iOS 15（Safari 15.4）：terser ecma 2020、safari10；傳統 <script> 共用全域，頂層名稱一律不縮（toplevel: false），
// 函式與類別名稱保留、不做 unsafe 壓縮。HTML 只收合空白（保留一個空白，pre／textarea 不動）、拿掉註解，屬性一律不動。
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { Script } = require("node:vm");
const zlib = require("node:zlib");
const { parseDocument, DomUtils } = require("htmlparser2");
const ts = require("typescript");
const { minify: minifyJs } = require("terser");
const CleanCSS = require("clean-css");
const { minify: minifyHtml } = require("html-minifier-terser");

const TERSER_OPTIONS = Object.freeze({
  ecma: 2020,
  module: false,
  toplevel: false,
  safari10: true,
  keep_classnames: true,
  keep_fnames: true,
  compress: { passes: 1, typeofs: false, unsafe: false, keep_fargs: true, keep_infinity: true },
  mangle: { toplevel: false, safari10: true },
  // 授權註解（/*! … */、@license）保留。
  format: { comments: "some", ascii_only: false }
});

// clean-css 第 1 級：只做單一規則內的安全改寫（空白、註解、數值寫法），不合併或搬動規則，覆蓋順序不變。
// replaceTimeUnits 關掉：它把減少動態效果用的 0.01ms 改成 0s（.01ms 甚至變成 NaNs），動畫的結束狀態會不同。
const CLEAN_CSS_OPTIONS = Object.freeze({ level: { 1: { replaceTimeUnits: false } }, compatibility: "*", inline: false, rebase: false });
const cleanCss = new CleanCSS(CLEAN_CSS_OPTIONS);

function minifyCss(source, file) {
  const output = cleanCss.minify(source);
  if (output.errors.length) throw new Error(`${file}: ${output.errors.join("; ")}`);
  if (output.warnings.length) console.log(`::warning file=${file}::${output.warnings.join("; ")}`);
  return output.styles;
}

const HTML_OPTIONS = Object.freeze({
  collapseWhitespace: true,
  conservativeCollapse: true,
  removeComments: true,
  // 屬性（值、引號、預設值、data-*）都不動：CSS 選擇器與程式會比對它們（例如 input[type="text"]）。
  removeAttributeQuotes: false,
  removeRedundantAttributes: false,
  removeEmptyAttributes: false,
  collapseBooleanAttributes: false,
  removeOptionalTags: false,
  decodeEntities: false,
  keepClosingSlash: true,
  // 交給 html-minifier-terser 內建的 clean-css 包裝：style 屬性與 media 條件要先包成規則才能壓（失敗時照原文）。
  minifyCSS: { ...CLEAN_CSS_OPTIONS },
  minifyJS: { ...TERSER_OPTIONS }
});

const SKIP = new Set(["sw.js", "twd20.html"]);

function listFiles(root) {
  const files = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    // validate-*.js 是回歸測試（Node 執行），跟著 git archive 進發布目錄，網站不載入。
    if (SKIP.has(name) || name.endsWith(".min.js") || /^ddex\d+\.html$/u.test(name) || /^validate-.*\.js$/u.test(name)) continue;
    if ([".html", ".js", ".css"].includes(path.extname(name))) files.push(name);
  }
  const cssDir = path.join(root, "css");
  if (fs.existsSync(cssDir)) {
    for (const name of fs.readdirSync(cssDir)) if (name.endsWith(".css")) files.push(`css/${name}`);
  }
  return files.sort();
}

async function minifyFile(root, file) {
  const full = path.join(root, file);
  const source = fs.readFileSync(full, "utf8");
  let output;
  if (file.endsWith(".js")) {
    const result = await minifyJs({ [file]: source }, TERSER_OPTIONS);
    output = result.code;
  } else if (file.endsWith(".css")) output = minifyCss(source, file);
  else output = await minifyHtml(source, HTML_OPTIONS);
  // 只有註解的檔案（例如上線建置的 class-content.private.generated.js）壓完本來就是空的。
  const hasCode = file.endsWith(".js") ? source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, "").trim() !== "" : source.trim() !== "";
  if (typeof output !== "string" || (hasCode && !output.trim())) throw new Error(`${file}: 壓縮結果是空的`);
  fs.writeFileSync(full, output);
  return { file, before: Buffer.byteLength(source), after: Buffer.byteLength(output),
    gzipBefore: zlib.gzipSync(source).length, gzipAfter: zlib.gzipSync(output).length };
}

function formatBytes(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`;
}

// 只合併首頁 head 中連續、沒有其他屬性的同組 defer 腳本。逐檔壓縮後才串接，
// 保留跨檔全域名稱與舊首頁仍可能請求的單檔。組裝入口 user-content.js 繼續獨立載入。
function bundleScripts(root) {
  if (path.resolve(root) === path.resolve(__dirname, "..")) throw new Error("請指定發布目錄，不要改寫 repo 原始碼");
  const index = path.join(root, "index.html");
  const html = fs.readFileSync(index, "utf8");
  const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true });
  const [head] = DomUtils.getElementsByTagName("head", doc, true, 1);
  const groups = [];
  for (const tag of head.children) {
    if (tag.name !== "script" || tag.children.length || !Object.hasOwn(tag.attribs, "defer")
        || Object.keys(tag.attribs).length !== 2 || !tag.attribs.src) continue;
    const file = tag.attribs.src.split("?")[0];
    const family = /^(user-content|tabletop)-[a-z0-9-]+\.js$/u.exec(file)?.[1];
    if (!family) continue;
    const code = fs.readFileSync(path.join(root, file), "utf8");
    // 串接後只有第一份的指令序言會生效，不能混用嚴格與非嚴格模式。
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest);
    let strict = false;
    for (const statement of source.statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
      if (["'use strict'", '"use strict"'].includes(statement.expression.getText(source))) strict = true;
    }
    const last = groups.at(-1);
    if (!last || last.family !== family || last.strict !== strict || html.slice(last.end, tag.startIndex).trim()) {
      groups.push({ family, strict, first: file, start: tag.startIndex, scripts: [] });
    }
    const group = groups.at(-1);
    group.scripts.push(code);
    group.end = tag.endIndex + 1;
  }

  let output = "", offset = 0;
  for (const { first, start, end, scripts } of groups) {
    if (scripts.length < 2) continue;
    const name = path.basename(first, ".js") + ".bundle.js";
    const code = scripts.join("\n;\n");
    new Script(code, { filename: name }); // 檢查合併後的傳統腳本語法，不執行。
    const version = createHash("sha256").update(code).digest("hex").slice(0, 16);
    fs.writeFileSync(path.join(root, name), code, { flag: "wx" });
    output += html.slice(offset, start) + `<script src="${name}?v=${version}" defer></script>`;
    offset = end;
    console.log(`${name}：合併 ${scripts.length} 支腳本，gzip ${formatBytes(zlib.gzipSync(code).length)}`);
  }
  if (offset) fs.writeFileSync(index, output + html.slice(offset));
}

async function main() {
  const root = path.resolve(process.argv[2] || "");
  if (!process.argv[2]) throw new Error("請指定發布目錄，例如 node tools/minify-site.js _site");
  if (root === path.resolve(__dirname, "..")) throw new Error("請指定發布目錄，不要壓縮 repo 原始碼");
  const results = [];
  for (const file of listFiles(root)) results.push(await minifyFile(root, file));
  bundleScripts(root);
  const totals = {};
  for (const result of results) {
    const type = path.extname(result.file).slice(1);
    for (const key of [type, "all"]) {
      totals[key] ??= { files: 0, before: 0, after: 0, gzipBefore: 0, gzipAfter: 0 };
      totals[key].files += 1;
      for (const field of ["before", "after", "gzipBefore", "gzipAfter"]) totals[key][field] += result[field];
    }
  }
  for (const [type, total] of Object.entries(totals)) {
    console.log(`${type.padEnd(4)} ${String(total.files).padStart(3)} 個：${formatBytes(total.before)} → ${formatBytes(total.after)}`
      + `（gzip ${formatBytes(total.gzipBefore)} → ${formatBytes(total.gzipAfter)}）`);
  }
  if (process.argv.includes("--verbose")) {
    for (const result of results) console.log(`  ${result.file}: ${formatBytes(result.before)} → ${formatBytes(result.after)}`);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
module.exports = { listFiles, TERSER_OPTIONS, HTML_OPTIONS, bundleScripts };
