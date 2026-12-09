// CSS 的確定性檢查：Safari 15.4 語法／前綴與本機 stylesheet 路徑。
// node tools/validate-css.js；--root <目錄> 可檢查獨立 fixture 或另一份 checkout。
// 範圍：css/**/*.css、index.html 的 stylesheet／style 與其本機 @import。
// 不抓取外部網址，不判定 fallback 是否等價、token 語意或視覺結果。
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const cssTree = require("css-tree");
const { parseDocument } = require("htmlparser2");

const ROOT = path.resolve(__dirname, "..");
const LOCAL_ORIGIN = "https://css-check.invalid";
const PREFIXED_PROPERTIES = new Set(["user-select", "backdrop-filter"]);

function positionAt(source, offset) {
  const before = source.slice(0, offset);
  const line = before.split("\n").length;
  return { line, column: offset - before.lastIndexOf("\n") };
}

function isInside(root, file) {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function validateCss(root = ROOT) {
  root = path.resolve(root);
  const issues = [];
  const visited = new Set();
  let inlineStyles = 0;
  let externalReferences = 0;
  const relative = file => path.relative(root, file).split(path.sep).join("/") || ".";
  const add = (code, file, location, message) => issues.push({ code, file: relative(file), line: location?.line || 1, column: location?.column || 1, message });
  const fileUrl = file => new URL(relative(file).split("/").map(encodeURIComponent).join("/"), `${LOCAL_ORIGIN}/`);

  function inspectReference(reference, baseUrl, sourceFile, location) {
    let url;
    try {
      if (!reference || !reference.trim()) throw new Error("缺少 stylesheet 路徑");
      url = new URL(reference, baseUrl);
    } catch (error) {
      add("CSS-LOAD", sourceFile, location, `無效的 stylesheet 路徑「${reference || ""}」：${error.message}`);
      return;
    }
    if (url.origin !== LOCAL_ORIGIN) {
      externalReferences += 1;
      return;
    }
    let file;
    try {
      const pathname = decodeURIComponent(url.pathname);
      file = path.resolve(root, `.${pathname}`);
      if (!isInside(root, file) || pathname.includes("\0")) throw new Error("路徑超出專案目錄或含無效字元");
      const realFile = fs.realpathSync(file);
      if (!isInside(fs.realpathSync(root), realFile)) throw new Error("符號連結指向專案外");
      if (!fs.statSync(file).isFile()) throw new Error("路徑不是檔案");
    } catch (error) {
      add("CSS-LOAD", sourceFile, location, `無法載入本機 stylesheet「${reference}」：${error.code === "ENOENT" ? "檔案不存在" : error.message}。請修正載入路徑或補上檔案。`);
      return;
    }
    inspectFile(file);
  }

  function inspectSource(source, file, { context = "stylesheet", offset = 0, documentSource = source, baseUrl = fileUrl(file) } = {}) {
    const locate = node => positionAt(documentSource, offset + (node?.loc?.start?.offset || 0));
    const parseErrors = [];
    let ast;
    try {
      ast = cssTree.parse(source, {
        context,
        positions: true,
        // 自訂屬性可以保存任意 token；其中的文字不是另一份 stylesheet。
        parseCustomProperty: false,
        // parser 也會在嘗試合法的巢狀條件時回報中間錯誤，等最終 AST 再判定。
        onParseError(error) { parseErrors.push(error); }
      });
    } catch (error) {
      add("CSS-PARSE", file, positionAt(documentSource, offset + (error.offset || 0)), `無法解析 CSS：${error.message}`);
      return;
    }

    cssTree.walk(ast, node => {
      if (node.type === "MediaQueryList") {
        const query = source.slice(node.loc.start.offset, node.loc.end.offset);
        let comparison = null;
        // 用 CSS tokenizer 區分運算子與註解、字串／url；也涵蓋 parser 保留為
        // GeneralEnclosed 的等號 range，不依賴某一版 parser 的 FeatureRange 分支。
        cssTree.tokenize(query, (type, start, end) => {
          if (comparison === null && type === cssTree.tokenTypes.Delim && ["<", ">", "="].includes(query.slice(start, end))) comparison = start;
        });
        if (comparison !== null) {
          add("CSS-MEDIA-RANGE", file, positionAt(documentSource, offset + node.loc.start.offset + comparison), `Safari 15.4 不支援 media range「${query.trim()}」。請改用 min-width／max-width、min-height／max-height 等舊式條件；例如小於 540px 寫 max-width: 539.98px。`);
        }
        return cssTree.walk.skip;
      }
      if (node.type === "GeneralEnclosed") return cssTree.walk.skip;
      if (node.type === "Raw") {
        const error = parseErrors.find(item => item.offset >= node.loc.start.offset && item.offset <= node.loc.end.offset);
        if (error) add("CSS-PARSE", file, positionAt(documentSource, offset + error.offset), `無法解析 CSS：${error.message}`);
      }
      if (node.type === "Block" || node.type === "DeclarationList") {
        const preceding = new Map();
        const effective = new Map();
        const reported = new Set();
        node.children.forEach(declaration => {
          if (declaration.type !== "Declaration") return;
          const property = cssTree.ident.decode(declaration.property).toLowerCase();
          if (!PREFIXED_PROPERTIES.has(property) && !property.startsWith("-webkit-")) return;
          const value = cssTree.generate(declaration.value);
          if (PREFIXED_PROPERTIES.has(property)) {
            const prefixed = preceding.get(`-webkit-${property}`);
            if (!prefixed || prefixed.value !== value || prefixed.important !== declaration.important) {
              add("CSS-WEBKIT-PREFIX", file, locate(declaration), `「${property}: ${value}」前面缺少同一區塊、相同值及相同 !important 設定的 -webkit-${property}。請把前綴宣告寫在標準宣告之前，讓 Safari 15.4 使用相同值。`);
              reported.add(property);
            }
          }
          const entry = { value, important: declaration.important, declaration };
          preceding.set(property, entry);
          // 保留同區塊的實際優先值，避免後方的前綴或 !important 造成不一致；
          // 宣告仍可成對排列多組 fallback，不把較晚的普通宣告誤當成覆寫 !important。
          if (!effective.get(property)?.important || declaration.important) effective.set(property, entry);
        });
        for (const property of PREFIXED_PROPERTIES) {
          const standard = effective.get(property);
          const prefixed = effective.get(`-webkit-${property}`);
          if (!reported.has(property) && standard && prefixed && (standard.value !== prefixed.value || standard.important !== prefixed.important)) {
            add("CSS-WEBKIT-PREFIX", file, locate(prefixed.declaration), `同一區塊的 -webkit-${property} 最終值或 !important 設定與 ${property} 不同。請同步兩種宣告，避免後方前綴改變 Safari 15.4 的結果。`);
          }
        }
      }
      if (node.type === "Atrule" && cssTree.ident.decode(node.name).toLowerCase() === "import") {
        const target = node.prelude?.children?.first;
        if (target?.type === "Url" || target?.type === "String") inspectReference(target.value, baseUrl, file, locate(node));
      }
    });
  }

  function inspectFile(file) {
    file = path.resolve(file);
    if (visited.has(file)) return;
    visited.add(file);
    try {
      if (!isInside(fs.realpathSync(root), fs.realpathSync(file))) throw new Error("符號連結指向專案外");
      inspectSource(fs.readFileSync(file, "utf8"), file);
    } catch (error) {
      add("CSS-LOAD", file, null, `無法讀取 stylesheet：${error.message}`);
    }
  }

  function walkCssDirectory(directory) {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walkCssDirectory(file);
      else if (path.extname(entry.name).toLowerCase() === ".css") inspectFile(file);
    }
  }

  const entryFile = path.join(root, "index.html");
  try {
    const source = fs.readFileSync(entryFile, "utf8");
    const document = parseDocument(source, { withStartIndices: true, withEndIndices: true });
    const elements = [];
    function visit(node) {
      if (node.attribs) elements.push(node);
      // template 的內容尚未載入；script 的字串由 HTML parser 保持為文字。
      if (node.name !== "template") for (const child of node.children || []) visit(child);
    }
    visit(document);
    let baseUrl = fileUrl(entryFile);
    const base = elements.find(node => node.name === "base" && "href" in node.attribs);
    if (base) {
      try { baseUrl = new URL(base.attribs.href, baseUrl); }
      catch { add("CSS-LOAD", entryFile, positionAt(source, base.startIndex), "無效的 <base href>，無法判定 stylesheet 載入路徑。"); }
    }
    for (const node of elements) {
      const location = positionAt(source, node.startIndex);
      const attributes = node.attribs;
      const stylesheet = node.name === "link" && (attributes.rel || "").toLowerCase().split(/\s+/).includes("stylesheet");
      const styleTag = node.name === "style" && (!attributes.type || attributes.type.toLowerCase() === "text/css");
      if (stylesheet) inspectReference(attributes.href, baseUrl, entryFile, location);
      if ((stylesheet || styleTag) && attributes.media) {
        inspectSource(attributes.media, entryFile, { context: "mediaQueryList", offset: node.startIndex, documentSource: source, baseUrl });
      }
      if (styleTag) {
        const text = (node.children || []).map(child => child.data || "").join("");
        inlineStyles += 1;
        inspectSource(text, entryFile, { offset: node.children?.[0]?.startIndex || node.startIndex, documentSource: source, baseUrl });
      }
      if (attributes.style) {
        inlineStyles += 1;
        inspectSource(attributes.style, entryFile, { context: "declarationList", offset: node.startIndex, documentSource: source, baseUrl });
      }
    }
  } catch (error) {
    add("CSS-LOAD", entryFile, null, `無法讀取入口：${error.message}`);
  }
  walkCssDirectory(path.join(root, "css"));
  issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || a.code.localeCompare(b.code));
  return { issues, files: visited.size, inlineStyles, externalReferences };
}

function main(argv) {
  let root = ROOT;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1] && !argv[i + 1].startsWith("--")) root = path.resolve(argv[++i]);
    else if (argv[i] === "--help") {
      console.log("node tools/validate-css.js [--root <目錄>]\n檢查 css/、index.html 內嵌樣式與本機 stylesheet/@import。外部網址、JS 動態樣式、fallback 語意與視覺結果不在此檢查範圍。");
      return;
    } else throw new Error(`不認得的參數或缺少參數值：${argv[i]}`);
  }
  const result = validateCss(root);
  for (const issue of result.issues) console.error(`[${issue.code}] ${issue.file}:${issue.line}:${issue.column}\n  ${issue.message}`);
  console.log(`CSS 檢查${result.issues.length ? "失敗" : "通過"}：${result.files} 個樣式檔、${result.inlineStyles} 段內嵌樣式；${result.issues.length} 個問題。`);
  if (result.externalReferences) console.log(`外部 stylesheet：${result.externalReferences} 個引用（未連線檢查）。`);
  if (result.issues.length) process.exitCode = 1;
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { validateCss };
