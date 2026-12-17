"use strict";

const assert = require("node:assert/strict");
const { createHmac, randomBytes } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { Readable } = require("node:stream");
const vm = require("node:vm");
const { gzipSync, gunzipSync } = require("node:zlib");

const SITE = "https://twd20.com";
const WORKER = "https://twd20-url.ginglemisa.workers.dev";
const SECRET = "local-short-share-test-key";
const TTL = 30 * 24 * 60 * 60;
const PREVIOUS_TTL = 90 * 24 * 60 * 60;
const MAX_BYTES = 2 * 1024 * 1024;
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const classId = "user-cl-store001";
const featureId = classId + "-f1";
const uid = "ic00a1b2c3d4e5f678901234";
const multilingual = '霧刻師「潮汐」\n"quotes" \\ path / 日本語の夜明け / 한국어 / العربية / हिन्दी / 🧙🏽‍♀️🐉\n';
const snapshot = {
  __saveVersion: 10, __shareStateVersion: 1, class: classId, level: "4", int: "18",
  __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 2 }] },
  __userClassSpellbooks: { [featureId]: ["burning-hands"] },
  __inventory: {
    version: 1,
    equipped: { mainHand: uid },
    items: [{
      uid, itemId: "長劍", quantity: 1,
      crafted: { classId, featureId, optionId: featureId + "-o1", expiry: "nextLongRest" },
      storedSpell: {
        featureId, spellId: "burning-hands", source: { key: "prepared:" + classId, classId },
        level: 1, maxUses: 2, stats: { modifier: 4, attackBonus: 7, saveDc: 15 },
      },
    }],
  },
  __userContent: {
    version: 3,
    classes: [{
      id: classId, name: "霧刻師", shortName: { medium: "霧刻", narrow: "霧", pdf: "霧" },
      hitDie: 8, primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"],
      skills: { choose: 2, from: ["察覺", "求生", "運動"] }, proficiencies: {}, multiclass: {}, subclassLevels: [],
      spellcasting: { progression: "full", ability: "int", list: "wizard", cantrips: [{ level: 1, value: 2 }], prepared: [{ level: 1, value: 5 }] },
      featureSeq: 1, features: [{ n: 1, level: 1, name: "裝入霧紋", text: multilingual,
        spellStorage: { target: "weaponOrFocus", maxLevel: 2, castingTime: "action", uses: 2 },
        spellbook: { name: "霧紋手記", list: "wizard" } }],
    }],
  },
  __tabletopActionPreferences: { version: 1, notes: "", hiddenKeys: [], favorites: ["official:basic:attack", "custom:mend"], order: { action: ["custom:mend", "official:basic:attack"] }, customActions: [{
    id: "mend", mode: "action", label: "修復術", description: "治療一道傷口。",
    resolution: [{ effect: { kind: "healing", formula: "1d8", target: "choice" } }]
  }] },
  "gear-extra": multilingual.repeat(200) + Array.from({ length: 8000 }, (_, i) => String.fromCharCode(0x4e00 + i)).join(""),
};
const json = JSON.stringify(snapshot);

function publicCode(id) {
  const signature = createHmac("sha256", SECRET).update(id).digest();
  const position = signature.readUInt32BE(0) % (62 * 62);
  return id[0] + ALPHABET[Math.floor(position / 62)] + id.slice(1, 4) + ALPHABET[position % 62] + id[4];
}

function kvKey(code) {
  return code[0] + code[2] + code[3] + code[4] + code[6];
}

function mockEnv() {
  const records = new Map();
  const rateKeys = [];
  let now = 0;
  let readCount = 0;
  function find(key) {
    readCount++;
    const record = records.get(key);
    return record?.expires > now ? record : null;
  }
  function copy(value) {
    return typeof value === "string" ? Uint8Array.from(Buffer.from(value)).buffer : value.slice(0);
  }
  return {
    HMAC_SECRET: SECRET,
    records,
    rateKeys,
    get reads() { return readCount; },
    advance(seconds) { now += seconds; },
    CREATE_RATE_LIMITER: {
      async limit({ key }) {
        rateKeys.push(key);
        return { success: true };
      },
    },
    URLS: {
      async get(key, { type }) {
        assert.equal(type, "arrayBuffer");
        const record = find(key);
        return record ? copy(record.value) : null;
      },
      async getWithMetadata(key, options) {
        assert.equal(typeof options === "string" ? options : options.type, "arrayBuffer");
        const record = find(key);
        return record ? { value: copy(record.value), metadata: record.metadata } : { value: null, metadata: null };
      },
      async put(key, value, { expirationTtl, metadata = null }) {
        records.set(key, { value, ttl: expirationTtl, expires: now + expirationTtl, metadata });
      },
    },
  };
}

function post(body, overrides = {}, base = WORKER) {
  return new Request(base + "/api/create", {
    method: "POST",
    headers: { Origin: SITE, "Content-Type": "application/json", ...overrides },
    body, duplex: "half",
  });
}

async function expectError(response, status, error) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), SITE);
}

async function expectMissingPage(response) {
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Location"), null);
  const html = await response.text();
  assert.ok(html.includes("<h1>分享連結已失效</h1>"));
  assert.ok(html.includes(`href="${SITE}/"`));
}

async function getCode(response) {
  assert.equal(response.status, 201);
  const { shortUrl } = await response.json();
  assert.match(shortUrl, /^https:\/\/twd20\.com\/s\/[A-Za-z0-9]{7}$/u);
  return shortUrl.slice(-7);
}

async function testWorker(worker) {
  const env = mockEnv();
  const send = async request => {
    const response = await worker.fetch(request, env);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow, nosnippet");
    return response;
  };
  const request = (pathname, headers) => send(new Request(WORKER + pathname, { headers }));
  const read = (code, headers) => request("/api/share/" + code, headers);

  const legacyId = "LegCY";
  const legacyCode = publicCode(legacyId);
  const legacyHash = "#s2=preexisting_abc-123";
  await env.URLS.put(legacyId, legacyHash, { expirationTtl: PREVIOUS_TTL, metadata: { source: "legacy" } });
  for (const pathname of ["/s/" + legacyCode, "/" + legacyCode]) {
    const response = await request(pathname, { "User-Agent": "Line/15" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("Location"), SITE + "/" + legacyHash);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("Vary"), "User-Agent");
  }
  const preview = await request("/s/" + legacyCode, { "User-Agent": "Discordbot" });
  assert.equal(preview.status, 200);
  const oldHtml = await preview.text();
  assert.ok(oldHtml.includes(SITE + "/s/" + legacyCode) && oldHtml.includes(SITE + "/og-image.jpg"));
  assert.match(oldHtml, /href="https:\/\/twd20\.com\/#s2=preexisting_abc-123"/u);
  assert.equal(preview.headers.get("Vary"), "User-Agent");

  const options = await send(new Request(WORKER + "/api/create", { method: "OPTIONS", headers: { Origin: SITE } }));
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("Access-Control-Allow-Origin"), SITE);
  assert.equal(env.rateKeys.length, 0);
  assert.equal((await send(post(json, { Origin: "https://other.example" }))).status, 403);
  assert.equal(env.rateKeys.length, 0);

  await expectError(await send(post(json)), 503, "short_share_disabled");
  assert.equal(env.records.size, 1);
  env.ENABLE_JSON_SHARE_CREATE = "TRUE";
  await expectError(await send(post(json)), 503, "short_share_disabled");
  const legacyCreated = await getCode(await send(post(JSON.stringify({ hash: legacyHash }))));
  assert.equal(env.records.get(kvKey(legacyCreated)).value, legacyHash);
  assert.equal(env.records.get(kvKey(legacyCreated)).ttl, TTL);
  assert.equal((await send(post(JSON.stringify({ hash: "#s2=" + "x".repeat(9997) })))).status, 400);
  assert.equal((await send(post(JSON.stringify({ hash: "#s2=line\nbreak" })))).status, 400);
  await expectError(await read(legacyCode), 404, "share_not_found");

  env.ENABLE_JSON_SHARE_CREATE = "true";
  await expectError(await send(post("[")), 400, "invalid_share");
  for (const version of [7, "10", 10.5, Number.MAX_SAFE_INTEGER + 1, null, undefined]) {
    await expectError(await send(post(JSON.stringify({ ...snapshot, __saveVersion: version }))), 400, "invalid_share");
  }
  const prior = await getCode(await send(post(JSON.stringify({ __saveVersion: 8, __shareStateVersion: 1 }))));
  assert.match(await getCode(await send(post(JSON.stringify({ __saveVersion: 9, __shareStateVersion: 1 })))), /^[0-9A-Za-z]{7}$/u);
  assert.equal((await read(prior)).status, 200, "older pages can still create v8 shares");
  const future = { ...snapshot, __saveVersion: 12, futureField: { example: true } };
  const futureCode = await getCode(await send(post(JSON.stringify(future))));
  assert.deepEqual(await (await read(futureCode)).json(), future, "a newer character snapshot round-trips under the same share format");
  const attachments = { ...snapshot, __shareAttachments: {
    avatar: "data:image/jpeg;base64,/9j/",
    journal: { kind: "twd20-adventure-journal", version: 1, entries: [{ id: "share-page", notes: "團錄" }] }
  } };
  const attachmentCode = await getCode(await send(post(JSON.stringify(attachments))));
  assert.deepEqual(await (await read(attachmentCode)).json(), attachments, "v1 short links carry optional attachments for browser validation");
  await expectError(await send(post(JSON.stringify({ ...snapshot, __shareStateVersion: 2 }))), 400, "invalid_share");
  await expectError(await send(post(JSON.stringify({ ...snapshot, __tabletopAvatar: "data:image/png;base64,AA" }))), 400, "invalid_share");
  await expectError(await send(post(json, { "Content-Type": "text/plain" })), 415, "invalid_content_type");
  await expectError(await send(post(Uint8Array.of(0x22, 0xff, 0x22))), 400, "invalid_share");

  const beforeOversize = env.records.size;
  const exactLimit = json + " ".repeat(MAX_BYTES - Buffer.byteLength(json));
  await expectError(await send(post(exactLimit + "潮")), 413, "share_too_large");
  await expectError(await send(post(json, { "Content-Length": String(MAX_BYTES + 1) })), 413, "share_too_large");
  const entropy = randomBytes(310000).toString("base64");
  await expectError(await send(post(JSON.stringify({ ...snapshot, "gear-notes": entropy.slice(0, 220000), "skill-extra": entropy.slice(220000) }))),
    413, "compressed_share_too_large");
  assert.equal(env.records.size, beforeOversize);
  const exactCode = await getCode(await send(post(exactLimit)));
  assert.equal(env.records.get(kvKey(exactCode)).metadata.bytes, MAX_BYTES);

  const write = env.URLS.put;
  env.URLS.put = async () => { throw new Error("KV write failed"); };
  await expectError(await send(post(json)), 503, "share_unavailable");
  env.URLS.put = write;

  const limiter = env.CREATE_RATE_LIMITER.limit;
  env.CREATE_RATE_LIMITER.limit = async () => ({ success: false });
  const limited = await send(post(json));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal(limited.headers.get("Access-Control-Allow-Origin"), SITE);
  env.CREATE_RATE_LIMITER.limit = limiter;
  const code = await getCode(await send(post(json, { "CF-Connecting-IP": "192.0.2.1" })));
  assert.equal(env.rateKeys.at(-1), "192.0.2.1");
  const record = env.records.get(kvKey(code));
  assert.equal(record.ttl, TTL);
  assert.deepEqual(record.metadata, { format: "twd20-share-v1", encoding: "gzip", bytes: Buffer.byteLength(json) });
  assert.ok(record.value instanceof ArrayBuffer);
  const stored = Buffer.from(record.value);
  assert.ok(stored.length < Buffer.byteLength(json));
  assert.equal(gunzipSync(stored).toString("utf8"), json);
  assert.ok(gzipSync(json).toString("base64url").length + 4 > 10000);

  delete env.ENABLE_JSON_SHARE_CREATE;
  for (const pathname of ["/s/" + code, "/" + code]) {
    const result = await request(pathname);
    assert.equal(result.status, 302);
    assert.equal(result.headers.get("Location"), SITE + "/#share=" + code);
    assert.equal(result.headers.get("Vary"), "User-Agent");
  }
  const crawler = await request("/s/" + code, { "User-Agent": "Discordbot" });
  const html = await crawler.text();
  assert.equal(crawler.status, 200);
  assert.ok(html.includes(SITE + "/#share=" + code));
  assert.ok(html.includes('property="og:url" content="' + SITE + '/s/' + code + '"'));
  assert.ok(!html.includes("霧刻師"));
  const gzip = await read(code, { "Accept-Encoding": "br, gzip" });
  assert.equal(gzip.status, 200);
  assert.equal(gzip.headers.get("Content-Encoding"), "gzip");
  assert.equal(gzip.headers.get("Cache-Control"), "no-store, no-transform");
  assert.equal(gzip.headers.get("Vary"), "Accept-Encoding");
  assert.deepEqual(Buffer.from(await gzip.arrayBuffer()), stored);
  const identity = await read(code, { "Accept-Encoding": "*;q=1, gzip;q=0" });
  assert.equal(identity.headers.get("Content-Encoding"), null);
  assert.equal(await identity.text(), json);
  const edgeRequest = new Request(WORKER + "/api/share/" + code, { headers: { "Accept-Encoding": "br, gzip" } });
  Object.defineProperty(edgeRequest, "cf", { value: { clientAcceptEncoding: "identity" } });
  assert.equal((await send(edgeRequest)).headers.get("Content-Encoding"), null);

  const countBefore = env.reads;
  await expectError(await read("bad"), 400, "invalid_share_code");
  await expectError(await read(code.slice(0, 1) + (code[1] === "0" ? "1" : "0") + code.slice(2)), 404, "share_not_found");
  assert.equal(env.reads, countBefore);
  await expectError(await read(publicCode("ghost")), 404, "share_not_found");
  record.metadata.bytes++;
  await expectError(await read(code, { "Accept-Encoding": "identity" }), 500, "invalid_stored_share");
  record.metadata.bytes--;
  const get = env.URLS.getWithMetadata;
  env.URLS.getWithMetadata = async () => { throw new Error("KV read failed"); };
  await expectError(await read(code), 503, "share_unavailable");
  env.URLS.getWithMetadata = get;
  await testHttp(worker, env, code, stored);
  assert.equal((await request("/s/" + legacyCode)).status, 302);
  env.advance(TTL - 1);
  assert.equal((await read(code)).status, 200);
  assert.equal((await request("/s/" + legacyCreated)).status, 302);
  env.advance(1);
  await expectError(await read(code), 404, "share_not_found");
  await expectMissingPage(await request("/s/invalid-test"));
  await expectMissingPage(await request("/s/" + code));
  await expectMissingPage(await request("/s/" + legacyCreated));
  assert.equal((await request("/s/" + legacyCode)).status, 302);
  env.advance(PREVIOUS_TTL - TTL);
  await expectMissingPage(await request("/s/" + legacyCode));
  await expectMissingPage(await request("/" + legacyCode));
}

async function testHttp(worker, env, code, stored) {
  const server = http.createServer(async (req, res) => {
    try {
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const input = new Request(WORKER + req.url, {
        method: req.method, headers: req.headers,
        body: hasBody ? Readable.toWeb(req) : undefined,
        duplex: "half",
      });
      const response = await worker.fetch(input, env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.destroy(error);
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = "http://127.0.0.1:" + server.address().port;
    const path = "/api/share/" + code;
    const wire = await rawGet(url + path, { "Accept-Encoding": "gzip" });
    assert.equal(wire.headers["content-encoding"], "gzip");
    assert.deepEqual(wire.body, stored, "HTTP bytes equal the gzipped KV value");
    const fetchLocal = (target, options) => fetch(target.replace(WORKER, url), {
      ...options, headers: { ...options.headers, Origin: SITE },
    });
    const helper = loadHelper(fetchLocal);
    assert.equal(await helper.read("#share=" + code), json, "HTTP Fetch returns the original UTF-8 JSON");
    await assert.rejects(helper.create(snapshot), { code: "short_share_disabled", status: 503 });
    env.ENABLE_JSON_SHARE_CREATE = "true";
    const created = await helper.create(snapshot);
    assert.equal(await helper.read("#share=" + created.slice(-7)), json);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

function rawGet(url, headers) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ headers: res.headers, status: res.statusCode, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    }).on("error", reject);
  });
}

function loadHelper(fetchImpl, origin = SITE, setTimer = setTimeout) {
  const window = { location: { origin } };
  const code = fs.readFileSync(path.join(__dirname, "share-short.js"), "utf8");
  vm.runInNewContext(code, { window, fetch: fetchImpl, AbortController, setTimeout: setTimer, clearTimeout, TextEncoder, TextDecoder });
  return window.ShortShare;
}

async function testHelperErrors() {
  let called = 0;
  const neverFetch = () => { called++; throw new Error("Unexpected fetch"); };
  const helper = loadHelper(neverFetch);
  assert.equal(helper.isHash("#share="), true);
  assert.equal(helper.isHash("#s2=AbC"), false);
  await assert.rejects(helper.read("#share=Abc1234%0A"), { code: "invalid_share_code" });
  await assert.rejects(helper.read("#share=Abc123\n"), { code: "invalid_share_code" });
  await assert.rejects(helper.create({ "gear-notes": "潮".repeat(MAX_BYTES / 2) }), { code: "share_too_large" });
  await assert.rejects(loadHelper(neverFetch, "null").create(snapshot), { code: "short_share_unavailable_origin" });
  assert.equal(called, 0);
  const rejecting = loadHelper(() => new Response('{"error":"compressed_share_too_large"}', {
    status: 413, headers: { "Content-Type": "application/json; charset=utf-8" },
  }));
  await assert.rejects(rejecting.create(snapshot), { code: "compressed_share_too_large", status: 413 });
  const html = loadHelper(() => new Response("<!DOCTYPE html>"));
  await assert.rejects(html.read("#share=AbC1234"), { code: "invalid_share_response" });
  const bogusUrl = loadHelper(() => Response.json({ shortUrl: SITE + "/s/Abc123\n" }, { status: 201 }));
  await assert.rejects(bogusUrl.create(snapshot), { code: "invalid_share_response" });
  const largeResponse = loadHelper(() => Response.json({ notes: "潮".repeat(MAX_BYTES / 2) }));
  await assert.rejects(largeResponse.read("#share=AbC1234"), { code: "share_too_large" });
  const waitForAbort = (_url, { signal }) => new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const timed = loadHelper(waitForAbort, SITE, callback => setTimeout(callback, 0));
  await assert.rejects(timed.read("#share=AbC1234"), { code: "request_timeout" });
  const controller = new AbortController();
  const cancelled = loadHelper(waitForAbort).create(snapshot, { signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
}

async function testLocalRuntime(url) {
  const local = new URL(url);
  assert.equal(local.protocol, "http:");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(local.hostname));
  assert.equal(local.origin, url, "Pass a loopback origin without a trailing slash");
  const create = await fetch(post(json, {}, url));
  const code = await getCode(create);
  const redirect = await fetch(url + "/s/" + code, { redirect: "manual" });
  assert.equal(redirect.headers.get("Location"), SITE + "/#share=" + code);
  const path = url + "/api/share/" + code;
  const wire = await rawGet(path, { "Accept-Encoding": "gzip", Origin: SITE });
  assert.equal(wire.status, 200);
  assert.equal(wire.headers["access-control-allow-origin"], SITE);
  assert.equal(wire.headers["content-encoding"], "gzip");
  assert.equal(gunzipSync(wire.body).toString("utf8"), json, "workerd sends exactly one layer of gzip");
  const decoded = await fetch(path);
  assert.equal(await decoded.text(), json);
  const plain = await rawGet(path, { "Accept-Encoding": "identity" });
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(plain.body.toString("utf8"), json);
  const nearLimit = json + " ".repeat(MAX_BYTES - Buffer.byteLength(json));
  const largeCode = await getCode(await fetch(post(nearLimit, {}, url)));
  assert.equal((await (await fetch(url + "/api/share/" + largeCode)).text()).length, nearLimit.length);
  await expectError(await fetch(post(nearLimit + "潮", {}, url)), 413, "share_too_large");
  const encoded = randomBytes(310000).toString("base64");
  await expectError(await fetch(post(JSON.stringify({ ...snapshot, notes: encoded }), {}, url)), 413, "compressed_share_too_large");
  const legacy = await getCode(await fetch(post(JSON.stringify({ hash: "#s2=old" }), {}, url)));
  assert.equal((await fetch(url + "/s/" + legacy, { redirect: "manual" })).headers.get("Location"), SITE + "/#s2=old");
  console.log("Local Wrangler runtime: redirect, native gzip, identity, CORS and legacy creation passed.");
}

async function main() {
  const args = process.argv.slice(2);
  assert.ok(!args.length || (args.length === 2 && args[0] === "--worker-url"));
  const file = fs.readFileSync(path.join(__dirname, "cloudflare/twd20-url/worker.js"));
  const worker = await import("data:text/javascript;base64," + file.toString("base64"));
  await testWorker(worker.default);
  await testHelperErrors();
  console.log("Short shares: legacy API, compatible snapshot versions, KV, OG, size limits, HTTP gzip, errors and browser helper passed.");
  if (args.length) await testLocalRuntime(args[1]);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
