// npm test 的回歸階段。跑完選定的腳本再彙報結果，任一失敗即回傳結束碼 1。
// 用法：npm test，或 npm test -- validate-ui.js validate-spellbook.js 只跑指定腳本。
// npm run test:core 只跑核心檢查，後面可加腳本名稱，例如 npm run test:core -- validate-user-classes.js。
// npm run test:one -- validate-ui.js --only verifyTabLock 只跑一支腳本，後面的參數原樣轉給它。
// 沒有私人 repo（例如 fork）時加 --no-private-assets，只略過需要直式角色卡檔案的檢查（見 tools/copy-private-assets.js）。
"use strict";
const { spawnSync } = require("child_process");
const { readFileSync } = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SCRIPTS = [
  "validate-tabletop-spellcasting.js",
  "validate-action-metadata.js",
  "validate-tabletop-druid.js",
  "validate-spellbook.js",
  "tools/pdf-choices.test.js",
  "tools/pdf-landscape-overflow.test.js",
  "tools/pdf-magic-items.test.js",
  "tools/pdf-portrait-overflow.test.js",
  "tools/pdf-spell-sources.test.js",
  "validate-spell-search.js",
  "validate-ability-roll.js",
  "validate-onboarding.js",
  "validate-tabletop-rest.js",
  "validate-custom-class-library.js",
  "tools/formulas.test.js",
  "validate-user-formulas.js",
  "validate-user-classes.js",
  "validate-custom-class-spell-banks.js",
  "validate-custom-class-crafted-inventory.js",
  "validate-custom-class-attunement.js",
  "validate-custom-class-stored-spell.js",
  "validate-custom-class-entities.js",
  "validate-custom-class-versions.js",
  "validate-short-share.js",
  "validate-workspace.js",
  "validate-ui.js",
  "validate-layout.js"
];

// 一批改完時的核心檢查：施法、存檔、匯入、分享、攻擊結算與版面，約 3 分鐘。不能取代推送前的完整回歸。
const CORE_FLAG = "--core";
const CORE = [
  ["validate-tabletop-spellcasting.js"],
  ["validate-ui.js", "--only", [
    "verifySaveFormat", "verifyManualStatsRestore", "verifyMulticlassSaveFormat", "verifyJsonImportTransaction", "verifyCharacterDataSafety",
    "verifyAutosaveTiming", "verifyExitCopy", "verifyPageReturn", "verifyTabLock", "verifyTabSync", "verifyShareReadonlyMode"
  ].join(",")],
  ["validate-action-metadata.js", "--only", [
    "verifyFeatContent", "verifyUserDiceTemplates", "verifyUserGrantShapes", "verifyActionCoverage",
    "verifyUiAndPersistence", "verifySharedActionResolution"
  ].join(",")],
  ["validate-layout.js"]
];

// 只跑一支腳本，並把它的參數轉過去。
const ONE_FLAG = "--one";

const privateAssets = require("./copy-private-assets");
const args = process.argv.slice(2);
const noPrivateAssets = args.includes(privateAssets.SKIP_FLAG);
const core = args.includes(CORE_FLAG);
const one = args.includes(ONE_FLAG);
const given = args.filter(arg => ![privateAssets.SKIP_FLAG, CORE_FLAG, ONE_FLAG].includes(arg));
const selected = one ? given.slice(0, 1) : given;
const forwarded = one ? given.slice(1) : [];
if (one && !selected.length) {
  console.error("請指定一支腳本，例如 npm run test:one -- validate-ui.js --only verifyTabLock");
  process.exit(1);
}
const unknown = selected.filter(name => !SCRIPTS.includes(name));
if (unknown.length) {
  console.error(`不認得的腳本：${unknown.join("、")}`);
  process.exit(1);
}
// 不支援 --only 的腳本會忽略它而跑完整套，先擋下來。
if (forwarded.some(arg => /^--(?:only(?:=|$)|list$)/.test(arg))
  && !readFileSync(path.join(ROOT, selected[0]), "utf8").includes("parseCheckArgs")) {
  console.error(`${selected[0]} 不支援 --only 與 --list。可用的區段開關見 docs/TESTING.md。`);
  process.exit(1);
}
// 指定的腳本完整執行，核心檢查裡的同一支不再另跑。
const runs = [
  ...(core ? CORE.filter(([script]) => !selected.includes(script)) : []),
  ...(selected.length || core ? selected : SCRIPTS).map(script => [script, ...forwarded])
];
try {
  const copied = privateAssets.copyPrivateAssets();
  if (copied.length) console.log(`已從私人 repo 補上：${copied.join("、")}`);
} catch (error) {
  if (!noPrivateAssets) {
    console.error(`直式角色卡的測試需要私人 repo 的檔案。${error.message}\n\n${privateAssets.MISSING_HELP}`);
    process.exit(1);
  }
}
const env = { ...process.env };
delete env[privateAssets.SKIP_ENV];
if (noPrivateAssets) {
  const missing = privateAssets.missingPrivateAssets();
  if (missing.length) {
    env[privateAssets.SKIP_ENV] = "1";
    console.log(`沒有私人 repo 的檔案（${missing.join("、")}），略過需要直式角色卡檔案的檢查；其他測試照常執行。`);
  } else {
    console.log(`直式角色卡的檔案都在，${privateAssets.SKIP_FLAG} 不生效，照常執行全部檢查。`);
  }
}
// npm test 先完整驗證本機 YAML。公開案例一律只讀公開產物，結束後恢復本機預覽。
const { PRIVATE_OUTPUT_NAME, PRIVATE_STUB } = require("./class-content/site-data");
const local = readFileSync(path.join(ROOT, PRIVATE_OUTPUT_NAME), "utf8") !== PRIVATE_STUB;
const results = [];
try {
  if (local) require("./build").build({ quiet: true, publicOnly: true });
  for (const [script, ...scriptArgs] of runs) {
    console.log(`\n▶ node ${[script, ...scriptArgs].join(" ")}`);
    const started = Date.now();
    const { status } = spawnSync(process.execPath, [script, ...scriptArgs], { cwd: ROOT, stdio: "inherit", env });
    results.push({ script: one ? [script, ...scriptArgs].join(" ") : scriptArgs.length ? `${script} 核心檢查` : script, ok: status === 0, seconds: Math.round((Date.now() - started) / 1000) });
  }
} finally {
  if (local) require("./build").build({ quiet: true });
}
console.log("\n結果：");
results.forEach(({ script, ok, seconds }) => console.log(`  ${ok ? "✔" : "✘"} ${script}（${seconds} 秒）`));
if (env[privateAssets.SKIP_ENV]) console.log("\n略過（沒有私人 repo 的檔案）：validate-ui.js 的直式角色卡 PDF 匯出及私人字型檢查、tools/pdf-portrait-overflow.test.js 及 tools/pdf-magic-items.test.js 的直式 PDF 檢查。validate-spellbook.js 的直式角色卡選項改用模擬的檔案存在回應。");
process.exitCode = results.every(result => result.ok) ? 0 : 1;
