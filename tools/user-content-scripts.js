"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { Parser } = require("htmlparser2");

const root = path.resolve(__dirname, "..");

// 依網頁的先後順序執行自創作品的傳統 script，讓 VM 和網頁共用載入清單。
const scripts = [];
new Parser({
  onopentag(tag, attributes) {
    if (tag !== "script" || !attributes.src) return;
    const file = attributes.src.split("?")[0];
    if (!/^user-content(?:-[a-z0-9-]+)?\.js$/.test(file)) return;
    if (!Object.hasOwn(attributes, "defer") || Object.hasOwn(attributes, "async") || attributes.type === "module") {
      throw new Error(file + " 必須使用依序執行的 defer 傳統腳本");
    }
    scripts.push(file);
  }
}).end(fs.readFileSync(path.join(root, "index.html"), "utf8"));
if (scripts.at(-1) !== "user-content.js") throw new Error("自創作品腳本應以 user-content.js 組合各模組");

function loadUserContent(context) {
  for (const filename of scripts) {
    vm.runInContext(fs.readFileSync(path.join(root, filename), "utf8"), context, { filename });
  }
  return context.window.UserContent;
}

module.exports = { loadUserContent };
