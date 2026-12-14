"use strict";
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { bundleScripts } = require("./minify-site");
const { buildWorker } = require("./pwa-release");

function publish(t, head, files) {
  const root = fs.mkdtempSync(path.join(__dirname, ".bundle-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ["css", "images"]) fs.mkdirSync(path.join(root, dir));
  fs.writeFileSync(path.join(root, "index.html"), `<head>${head}</head>`);
  for (const [name, code] of Object.entries(files)) fs.writeFileSync(path.join(root, name), code);
  bundleScripts(root);
  return { root, html: fs.readFileSync(path.join(root, "index.html"), "utf8") };
}

test("傳統腳本保留全域與順序，內容變更會更新網址及 PWA 雜湊", t => {
  const head = '<script src="user-content-z.js?v=1" defer></script>\n<script defer src="user-content-a.js"></script>';
  const release = value => {
    const { root, html } = publish(t, head, {
      "user-content-z.js": '"use strict";const entries=[] // ASI',
      "user-content-a.js": `"use strict";entries.push(${value})`
    });
    const context = vm.createContext({});
    const code = fs.readFileSync(path.join(root, "user-content-z.bundle.js"), "utf8");
    vm.runInContext(code, context);
    assert.equal(vm.runInContext("entries[0]", context), value);
    const hash = createHash("sha256").update(code);
    const version = hash.copy().digest("hex").slice(0, 16);
    assert.equal(html, `<head><script src="user-content-z.bundle.js?v=${version}" defer></script></head>`);
    assert.ok(fs.existsSync(path.join(root, "user-content-a.js")));
    const worker = buildWorker(root, file => fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0));
    assert.ok(worker.includes(`"/user-content-z.bundle.js":"sha256-${hash.digest("base64")}"`));
    assert.ok(!worker.includes('"/user-content-z.js"') && !worker.includes('"/user-content-a.js"'));
    return { html, worker };
  };
  const before = release(1);
  assert.deepEqual(release(1), before);
  const after = release(2);
  assert.notEqual(after.html, before.html);
  assert.notEqual(after.worker, before.worker);
});

test("不跨過其他標籤或混用 script 執行模式", t => {
  const a = '<script defer src="tabletop-a.js"></script>';
  const b = '<script defer src="tabletop-b.js"></script>';
  const scripts = { "tabletop-a.js": "a()", "tabletop-b.js": "b()" };
  for (const middle of ['<script src="tabletop-c.js"></script>', '<script defer async src="tabletop-c.js"></script>',
    '<script type="module" defer src="tabletop-c.js"></script>', '<script>other()</script>', '<meta charset="UTF-8">']) {
    const head = a + middle + b;
    assert.equal(publish(t, head, scripts).html, `<head>${head}</head>`);
  }
  assert.equal(publish(t, a + b, { ...scripts, "tabletop-b.js": '/*! license */ "use strict";b()' }).html, `<head>${a}${b}</head>`);
  assert.throws(() => publish(t, a + b, { "tabletop-a.js": "const x=0", "tabletop-b.js": "const x=1" }), SyntaxError);
});
