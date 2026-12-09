// 驗證 CSS 檢查器本身，全部 fixture 寫入系統暫存目錄，不改正式樣式。
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { validateCss } = require("./tools/validate-css");

const CLI = path.join(__dirname, "tools", "validate-css.js");
let cases = 0;

function fixture(files, check) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "twd20-css-check-"));
  try {
    for (const [name, content] of Object.entries({ "index.html": '<link rel="stylesheet" href="css/main.css?v=1">', ...files })) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    check(root);
    cases += 1;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function expectCodes(css, codes) {
  fixture({ "css/main.css": css }, root => assert.deepEqual(validateCss(root).issues.map(issue => issue.code), codes));
}

expectCodes(`
/* @media (width < 2px) {} user-select: none; */
@media screen and (min-width: 300px) {
  .example { -webkit-user-select: none; user-select: none; }
}
@supports (container-type: inline-size) {
  @container panel (width > 3rem) {
    .example { -webkit-backdrop-filter: blur(2px); backdrop-filter: blur( 2px ); }
  }
}
.example::after { content: "@media (width > 1px) { user-select: none; }"; }
.example { --css-text: @media (width > 1px); --other: user-select; }
`, []);

for (const condition of ["(width < 540px)", "(540px > width)", "(320px <= width <= 720px)", "(height = 100px)", "(orientation: portrait) and ((width > 3px) or (height < 4px))"]) {
  expectCodes(`@media ${condition} { .example { display: block; } }`, ["CSS-MEDIA-RANGE"]);
}
expectCodes("@supports (display: grid) { @media (width >= 1px) {} }", ["CSS-MEDIA-RANGE"]);
expectCodes(".example { user-select: none; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".example { user-select: none; -webkit-user-select: none; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".example { -webkit-user-select: text; user-select: none; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".example { -webkit-user-select: none !important; user-select: none; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".a { -webkit-user-select: none; } .b { user-select: none; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".a { -webkit-user-select: none; -webkit-user-select: text; user-select: none; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".a { -webkit-user-select: text !important; -webkit-user-select: none; user-select: none; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".a { -webkit-user-select: none; user-select: none; -webkit-user-select: text; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".a { -webkit-user-select: none; user-select: none; -webkit-user-select: none !important; }", ["CSS-WEBKIT-PREFIX"]);
expectCodes(".a { -webkit-user-select: none; user-select: none; -webkit-user-select: text; user-select: text; }", []);
expectCodes(".a { -webkit-user-select: none !important; user-select: none !important; -webkit-user-select: text; user-select: text; }", []);
expectCodes(".a { -webkit-user-select: none !important; USER-SELECT: none !important; }", []);
expectCodes(".a { -webkit-user-select: none; user\\2d select: none; }", []);
expectCodes(".a { color red; }", ["CSS-PARSE"]);

fixture({
  "index.html": `<!-- <link rel="stylesheet" href="missing.css"> -->
    <script>const text = '<link rel="stylesheet" href="missing.css">';</script>
    <template><link rel="stylesheet" href="missing.css"></template>
    <link href="css/main.css?x=1&amp;y=2#hash" rel="alternate STYLESHEET">
    <link rel="stylesheet" href="https://example.invalid/external.css">
    <link rel="stylesheet" href="//example.invalid/external.css">
    <style>.a { -webkit-user-select: none; user-select: none; }</style>
    <div style="-webkit-backdrop-filter: blur(1px); backdrop-filter: blur(1px)"></div>`,
  "css/main.css": '@import "../shared/a.css?v=2"; @import url("https://example.invalid/a.css");',
  "shared/a.css": '@import url("../css/main.css"); .a { color: red; }'
}, root => {
  const result = validateCss(root);
  assert.deepEqual(result.issues, []);
  assert.equal(result.files, 2, "cyclic imports are visited once");
  assert.equal(result.inlineStyles, 2);
  assert.equal(result.externalReferences, 3);
});

fixture({ "css/main.css": '@import "missing.css";' }, root => {
  assert.equal(validateCss(root).issues[0].code, "CSS-LOAD");
});
fixture({ "css/main.css": '@import "other.css" screen and (width > 10px);', "css/other.css": "" }, root => {
  assert.deepEqual(validateCss(root).issues.map(issue => issue.code), ["CSS-MEDIA-RANGE"]);
});
fixture({ "index.html": '<link rel="stylesheet" href="css/missing.css">', "css/main.css": "" }, root => {
  assert.equal(validateCss(root).issues[0].code, "CSS-LOAD");
});
fixture({ "index.html": '<base href="/assets/"><link rel="stylesheet" href="main.css">', "assets/main.css": "" }, root => {
  assert.deepEqual(validateCss(root).issues, []);
});
fixture({
  "index.html": '<link rel="stylesheet" href="assets/special%20%23name.css">',
  "assets/special #name.css": '@import "./nested.css";',
  "assets/nested.css": ""
}, root => {
  assert.deepEqual(validateCss(root).issues, [], "URL escapes do not alter the base path of imported stylesheets");
});
fixture({ "index.html": '<style>\n@media (width > 3px) {}\n</style><div style="user-select: none"></div>' }, root => {
  const issues = validateCss(root).issues;
  assert.deepEqual(issues.map(issue => issue.code), ["CSS-MEDIA-RANGE", "CSS-WEBKIT-PREFIX"]);
  assert.equal(issues[0].line, 2, "inline style reports the HTML line");
});
fixture({ "index.html": '<link rel="stylesheet" href="css/main.css" media="(width > 3px)">', "css/main.css": "" }, root => {
  assert.deepEqual(validateCss(root).issues.map(issue => issue.code), ["CSS-MEDIA-RANGE"]);
});
fixture({ "index.html": '<link rel="stylesheet" href="/..%2foutside.css">' }, root => {
  assert.equal(validateCss(root).issues[0].code, "CSS-LOAD", "encoded separators must not escape the checkout");
});
fixture({ "css/main.css": "" }, root => {
  const good = spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
  assert.equal(good.status, 0, good.stderr);
  fs.writeFileSync(path.join(root, "css/main.css"), "@media (width > 1px) {}\n.a { user-select: none; }");
  const bad = spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
  assert.equal(bad.status, 1, "the CLI must fail, not merely print findings");
  assert.match(bad.stderr, /\[CSS-MEDIA-RANGE\] css\/main.css:1:/);
  assert.match(bad.stderr, /\[CSS-WEBKIT-PREFIX\] css\/main.css:2:/);
  assert.match(bad.stderr, /Safari 15\.4/);
  for (const [css, code] of [[".a { color red; }", "CSS-PARSE"], ['@import "missing.css";', "CSS-LOAD"]]) {
    fs.writeFileSync(path.join(root, "css/main.css"), css);
    const failure = spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
    assert.equal(failure.status, 1, `${code} must fail the CLI`);
    assert.ok(failure.stderr.includes(`[${code}]`), failure.stderr);
  }
  assert.equal(spawnSync(process.execPath, [CLI, "--root"], { encoding: "utf8" }).status, 1);
});

console.log(`CSS 檢查器驗證通過：${cases} 組合法／違規／載入／CLI 案例。`);
