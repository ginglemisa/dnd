"use strict";

const assert = require("node:assert/strict");
const { makeWorkspaceLibrary } = require("./workspace-library-fixture");

// 沿用 validate-custom-class-library.js 的網站 VM 與已掛載的非空內容庫。
// inside 把 JSON 轉入該環境，own 取回可用 strict 斷言比對的資料。
function verifyUserValidation({ api, inside, own, readStored }) {
  const stored = readStored();
  assert.ok(stored);
  const mounted = own(api.getLibrary());
  assert.ok(api.KINDS.some(kind => mounted[kind].length > 0), "拒絕匯入前須有已掛載的作品");
  assert.deepEqual(own(api.inspectLibrarySnapshot(stored)), { status: "ok", library: mounted });
  const unchanged = label => {
    assert.equal(readStored(), stored, label + " 不應改寫存檔");
    assert.deepEqual(own(api.getLibrary()), mounted, label + " 不應更動已掛載作品");
  };

  // 共用容量樣本各取一筆。預期值以原始作品為準，讓某類作品或欄位消失時能定位。
  const sample = makeWorkspaceLibrary();
  const kinds = Object.keys(sample).filter(key => Array.isArray(sample[key]));
  assert.deepEqual(new Set(api.KINDS), new Set(kinds), "樣本與公開作品種類必須一致");
  const works = { version: sample.version };
  for (const kind of kinds) works[kind] = [sample[kind][0]];
  const [feat] = works.feats;
  feat.choices = [{ id: "g0001", label: "棲地", kind: "list", count: 1, items: ["海岸", "森林"] }];
  feat.effects[0].future = { tags: ["尚未支援"] };
  // 舊背景仍可讀取到原有額度，不受新編輯器較小的輸入上限影響。
  works.backgrounds[0].intro = "文".repeat(2000);
  works.backgrounds[0].equipmentA = "物".repeat(500);
  const legacy = { ...works, feats: [{ ...feat, name: " " + feat.name + " ",
    proficiencies: { skills: 1, tools: 1 }, grants: { skills: { choose: 2 } } }] };
  const expected = { ...works, version: api.VERSION,
    feats: [{ ...feat, grants: { skills: { choose: 2 }, tools: 1 } }] };
  const input = inside(legacy);
  const inspected = api.inspectLibrary(input);
  assert.equal(inspected.status, "ok");
  assert.deepEqual(own(inspected.library), expected, "舊熟練轉為給予，同欄位採用較新設定並保留其他作品");
  assert.deepEqual(own(api.normalizeLibrary(inspected.library)), expected, "正規化後再次讀取不改變作品");
  assert.deepEqual(own(api.inspectLibrarySnapshot(JSON.stringify(legacy)).library), expected, "舊字串快照與物件讀取結果一致");
  const plan = api.planMerge(null, input);
  assert.equal(plan.ok, true);
  assert.deepEqual(own(plan.library), expected);
  inspected.library.feats[0].effects[0].future.tags.push("測試修改");
  plan.library.backgrounds[0].feat.id = "user-feat-edited01";
  assert.deepEqual(own(input), legacy, "正規化與預演都產生獨立複本");
  unchanged("預演");

  function reject(value, label, reason = "invalid") {
    const candidate = inside(value);
    const result = api.inspectLibrary(candidate);
    assert.equal(result.status, reason, label);
    assert.equal(result.library, null, label);
    assert.equal(api.normalizeLibrary(candidate), null, label);
    for (const result of [api.checkMerge(candidate), api.mergeLibrary(candidate)]) {
      assert.equal(result.ok, false, label);
      assert.equal(result.reason, reason, label);
    }
    assert.equal(api.replaceLibrary(candidate).ok, false, label);
    assert.deepEqual(own(candidate), value, label + " 不應修改來源");
    unchanged(label);
  }

  for (const kind of kinds) {
    const [work] = works[kind];
    const name = kind === "spells" ? "nameZh" : "name";
    const renamed = { ...work, [name]: "另一件" };
    assert.equal(api.inspectLibrary(inside({ ...works, [kind]: [renamed] })).status, "ok", kind + " 改名後仍是有效作品");
    reject({ ...works, [kind]: [work, renamed] }, kind + " 異名同 ID 仍拒絕整庫");
  }
  const [background] = works.backgrounds;
  for (const key of ["intro", "equipmentA"]) {
    reject({ ...works, backgrounds: [{ ...background, [key]: background[key] + "字" }] }, "舊背景 " + key + " 超過可讀範圍");
  }
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const effect = { ...feat.effects[0], future: { [key]: "危險鍵" } };
    reject({ ...works, feats: [{ ...feat, effects: [effect] }] }, "未知欄位含 " + key);
  }
  reject({ ...works, version: api.VERSION + 1 }, "較新版本", "newer");

  // 尚未有內容庫與「讀不懂」是兩種情況，後者無論在預演哪一端都不能視為空庫。
  const empty = { version: api.VERSION, ...Object.fromEntries(kinds.map(kind => [kind, []])) };
  assert.deepEqual(own(api.inspectLibrarySnapshot(null)), { status: "ok", library: empty });
  for (const raw of ["", "{", "null", "[]", JSON.stringify({ version: "1" })]) {
    assert.deepEqual(own(api.inspectLibrarySnapshot(raw)), { status: "invalid", library: null });
    for (const pair of [[raw, input], [input, raw]]) {
      assert.equal(api.planMerge(...pair).reason, "invalid");
      assert.equal(api.compareLibraries(...pair), null);
    }
  }
  unchanged("快照檢查");
}

module.exports = { verifyUserValidation };
