"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { build } = require("./build");
const { loadSpells } = require("./spell-content/load");
const { renderSpellSources } = require("./spell-content/site-data");
const { loadContent } = require("./class-content/load");
const { renderSiteData, PRIVATE_OUTPUT_NAME, PRIVATE_STUB } = require("./class-content/site-data");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const snapshot = () => Object.fromEntries(fs.readdirSync(root)
  .filter(name => name.endsWith(".generated.js") && name !== PRIVATE_OUTPUT_NAME)
  .map(name => [name, hash(read(name))]));

build({ quiet: true });
const local = snapshot();
const localPrivate = hash(read(PRIVATE_OUTPUT_NAME));
try {
  build({ quiet: true, publicOnly: true });
  assert.deepEqual(snapshot(), local, "切換公開建置只應改變私人檔案");
  assert.equal(hash(read(PRIVATE_OUTPUT_NAME)), hash(PRIVATE_STUB), "公開版須清空私人檔案");
  // 兩次建置若都誤用了私人資料，仍須比對僅讀公開來源的結果。
  const spells = loadSpells();
  const { classes, multiclassRules } = loadContent({ packs: ["srd"], spells });
  const expected = { spell: renderSpellSources(spells), class: renderSiteData(classes, multiclassRules) };
  for (const [key, { source, srdSource }] of Object.entries(expected)) {
    assert.equal(local[key + "-content.generated.js"], hash(source), key + " 產物須只含公開內容");
    assert.equal(local[key + "-srd.generated.js"], hash(srdSource), key + " 查閱檔須只含公開內容");
  }
} finally {
  build({ quiet: true });
}
assert.equal(hash(read(PRIVATE_OUTPUT_NAME)), localPrivate, "本機資料須完整還原");
console.log("公開法術、職業、查閱內容與私人檔隔離檢查通過。");
