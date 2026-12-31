// 大型回歸腳本共用：逐段執行檢查，失敗先記下並繼續跑，最後一起回報。
//   node validate-ui.js --list                              列出所有檢查名稱，不開瀏覽器
//   node validate-ui.js --only verifySaveFormat,verifyTabLock  只跑指定的檢查
// 每段檢查自己開頁面，不依賴前一段留下的狀態，所以可以單獨執行。
"use strict";

// 連續這麼多段失敗，多半是整站打不開。每段都要等到逾時，不再往下跑。
const MAX_CONSECUTIVE_FAILURES = 5;
// 最久的一段約 1 分鐘。頁面跳出沒人按的視窗時，page.evaluate 會一直等下去，所以要有上限。
const CHECK_TIMEOUT_MS = 5 * 60 * 1000;

async function runWithLimit(check, browser, url, limit) {
  let timer;
  const running = (async () => check(browser, url))();
  running.catch(() => {}); // 逾時後頁面會關閉，這段檢查還會再丟一次錯。
  const expired = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`超過 ${limit / 1000} 秒還沒結束，可能在等沒人按的視窗`)), limit);
  });
  try { await Promise.race([running, expired]); }
  finally { clearTimeout(timer); }
}

function parseCheckArgs(argv) {
  const rest = [];
  let only = null;
  let list = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--list") list = true;
    else if (arg === "--only" || arg.startsWith("--only=")) {
      const values = arg === "--only" ? [] : [arg.slice("--only=".length)];
      // PowerShell 會把 a,b 拆成兩個參數，所以一路收到下一個選項為止。
      while (index + 1 < argv.length && !argv[index + 1].startsWith("-")) values.push(argv[++index]);
      const names = values.join(",").split(",").map(name => name.trim()).filter(Boolean);
      if (!names.length) throw new Error("--only 後面要接檢查名稱，多個用逗號分隔。用 --list 查名稱。");
      only = [...(only || []), ...names];
    } else rest.push(arg);
  }
  return { only, list, rest };
}

function selectChecks(checks, only) {
  const names = checks.map(check => check.name);
  const repeated = names.filter((name, index) => !name || names.indexOf(name) !== index);
  if (repeated.length) throw new Error(`檢查名稱重複或空白：${repeated.join("、") || "（空白）"}`);
  if (!only) return checks;
  const unknown = only.filter(name => !names.includes(name));
  if (unknown.length) throw new Error(`沒有這些檢查：${unknown.join("、")}。用 --list 查名稱。`);
  return checks.filter(check => only.includes(check.name));
}

// errors 是腳本收集頁面錯誤的陣列。錯誤算在發生當時的那一段。
async function runChecks(checks, { browser, url, errors = [], script, timeout = CHECK_TIMEOUT_MS }) {
  const failed = [];
  let reported = errors.length;
  let consecutive = 0;
  let finished = 0;
  const takeErrors = () => {
    const fresh = errors.slice(reported);
    reported = errors.length;
    return fresh;
  };
  for (const check of checks) {
    const started = Date.now();
    let failure = null;
    try {
      await runWithLimit(check, browser, url, timeout);
    } catch (error) {
      failure = error ?? new Error("檢查中斷，沒有錯誤訊息");
    }
    const pageErrors = takeErrors();
    if (!failure && pageErrors.length) failure = new Error("頁面發生錯誤");
    finished++;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (!failure) {
      consecutive = 0;
      console.log(`✔ ${check.name}（${seconds} 秒）`);
      continue;
    }
    failed.push(check.name);
    consecutive++;
    console.error(`✘ ${check.name}（${seconds} 秒）`);
    console.error(failure);
    if (pageErrors.length) console.error(`頁面錯誤：\n${pageErrors.join("\n")}`);
    // 失敗的檢查可能沒關頁面，留著會拖慢或干擾後面。
    await Promise.all(browser.contexts().map(context => context.close().catch(() => {})));
    if (consecutive >= MAX_CONSECUTIVE_FAILURES || !browser.isConnected()) break;
  }
  const lateErrors = takeErrors();
  if (lateErrors.length) {
    failed.push("（收尾時的頁面錯誤）");
    console.error(`頁面錯誤：\n${lateErrors.join("\n")}`);
  }
  if (!failed.length) {
    console.log(`\n${finished} 段檢查全部通過。`);
    return true;
  }
  const skipped = checks.length - finished;
  console.error(`\n${finished} 段檢查，${failed.length} 項失敗：${failed.join("、")}`);
  if (skipped) console.error(`連續失敗或瀏覽器已關閉，剩下 ${skipped} 段沒有執行。`);
  const rerun = failed.filter(name => checks.some(check => check.name === name));
  if (rerun.length) console.error(`只重跑失敗的檢查：npm run test:one -- ${script} --only ${rerun.join(",")}`);
  return false;
}

module.exports = { parseCheckArgs, selectChecks, runChecks, MAX_CONSECUTIVE_FAILURES };
