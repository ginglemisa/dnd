const BASE62 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const TWD20_ORIGIN = "https://twd20.com";
const SHARE_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_SHARE_BYTES = 2 * 1024 * 1024;
const MAX_GZIP_BYTES = 256 * 1024;
const SHARE_RECORD_FORMAT = "twd20-share-v1";

// 僅辨識分享預覽爬蟲；不要用 Line/ 等 App 內建瀏覽器的標記。
const SHARE_PREVIEW_AGENT = /\b(?:facebookexternalhit|Facebot|Twitterbot|LinkedInBot|Slackbot-LinkExpanding|Discordbot|TelegramBot|WhatsApp|SkypeUriPreview)\b/i;

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function missingSharePage() {
  return new Response(`<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>分享連結已失效 | twD20</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: #faf5e9; color: #3d3027; font: 1rem/1.7 system-ui, sans-serif; }
    main { margin: 1rem; padding: clamp(1rem, 5vw, 2.5rem); text-align: center;
      background: #fff9ef; border: 2px solid; box-shadow: 4px 4px; }
    strong { color: #a82f28; font: bold 1.25rem Georgia, serif; }
    h1 { margin: .5rem 0; font-size: 1.5rem; }
    p { margin: 0 0 1.5rem; }
    a { display: inline-block; padding: .625rem 1.25rem; border: 2px solid #3d3027;
      background: #a82f28; color: white; font-weight: bold; text-decoration: none; }
    a:hover { background: #8e2923; }
    a:focus-visible { outline-offset: 4px; }
  </style>
</head>
<body>
  <main>
    <strong>twD20</strong>
    <h1>分享連結已失效</h1>
    <p>連結可能已過期，或網址不完整。<br>請向分享者索取新的角色卡連結。</p>
    <a href="${TWD20_ORIGIN}/">前往 twD20 首頁</a>
  </main>
</body>
</html>`, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function sharePreviewHtml(code, destination) {
  const shortUrl = `${TWD20_ORIGIN}/s/${code}`;

  // 靜態 OG 資料沿用首頁；不將角色內容放入預覽 metadata。
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>twD20 | 5.5版手機角卡</title>
  <meta property="og:title" content="twD20 | 5.5版手機角卡">
  <meta property="og:description" content="免費繁體中文手機角色卡，整合快速創角、規則查閱與法術管理，讓你的第一場冒險更好上手。">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${shortUrl}">
  <meta property="og:image" content="${TWD20_ORIGIN}/og-image.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="twD20.com 免費手機角色卡宣傳圖，標語「別讓厚重的規則書阻礙你的第一場冒險」，介紹快速創角、規則查閱與法術管理；背景為燭光下的皮革書、藥水瓶與紫色魔法球。">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${TWD20_ORIGIN}/og-image.jpg">
  <link rel="canonical" href="${shortUrl}">
  <meta name="referrer" content="no-referrer">
</head>
<body><a href="${escapeHtml(destination)}">開啟分享角色卡</a></body>
</html>`;
}

function isBase62(text) {
  return text.length > 0 && !/[^0-9A-Za-z]/.test(text);
}

function randomBase62(length) {
  let result = "";

  while (result.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);

    for (const byte of bytes) {
      // 248 是 62 的倍數，避免 modulo bias
      if (byte >= 248) continue;

      result += BASE62[byte % 62];

      if (result.length === length) break;
    }
  }

  return result;
}

async function makeCheckChars(id, secret) {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    {
      name: "HMAC",
      hash: "SHA-256",
    },
    false,
    ["sign"]
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(id)
    )
  );

  const number =
    (
      ((signature[0] << 24) >>> 0) |
      (signature[1] << 16) |
      (signature[2] << 8) |
      signature[3]
    ) >>> 0;

  const value = number % 3844;

  return (
    BASE62[Math.floor(value / 62)] +
    BASE62[value % 62]
  );
}

async function makePublicCode(id, secret) {
  const checks = await makeCheckChars(id, secret);

  return (
    id[0] +
    checks[0] +
    id[1] +
    id[2] +
    id[3] +
    checks[1] +
    id[4]
  );
}

async function validateCode(code, secret) {
  if (code.length !== 7) return null;
  if (!isBase62(code)) return null;

  const id =
    code[0] +
    code[2] +
    code[3] +
    code[4] +
    code[6];

  const suppliedCheck = code[1] + code[5];
  const correctCheck = await makeCheckChars(id, secret);

  if (suppliedCheck !== correctCheck) {
    return null;
  }

  return id;
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": TWD20_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function shareApiHeaders() {
  return {
    "Access-Control-Allow-Origin": TWD20_ORIGIN,
    "Cache-Control": "no-store, no-transform",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  };
}

function shareError(status, error, headers = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...shareApiHeaders(), ...headers },
  });
}

async function readBoundedBytes(body, limit) {
  let bytes = new Uint8Array();
  if (!body) return bytes;
  const reader = body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const end = size + value.byteLength;
      if (end > limit) {
        await reader.cancel().catch(() => {});
        throw new RangeError("Body exceeds byte limit");
      }
      if (end > bytes.byteLength) {
        const expanded = new Uint8Array(Math.min(limit, Math.max(end, bytes.byteLength * 2)));
        expanded.set(bytes);
        bytes = expanded;
      }
      bytes.set(value, size);
      size = end;
    }
  } finally {
    reader.releaseLock();
  }
  return size === bytes.byteLength ? bytes : bytes.slice(0, size);
}

// 完整角色規則驗證由網站執行。
function isShareSnapshot(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Number.isSafeInteger(value.__saveVersion) && value.__saveVersion >= 8
    && value.__shareStateVersion === 1
    && !Object.hasOwn(value, "__autosaveProtected")
    && !Object.hasOwn(value, "__tabletopAvatar");
}

function isShareRecord({ value, metadata }) {
  if (metadata?.format !== SHARE_RECORD_FORMAT || metadata.encoding !== "gzip"
      || !Number.isInteger(metadata.bytes) || metadata.bytes < 1 || metadata.bytes > MAX_SHARE_BYTES
      || value.byteLength < 18 || value.byteLength > MAX_GZIP_BYTES) return false;
  const header = new Uint8Array(value, 0, 3);
  return header[0] === 0x1f && header[1] === 0x8b && header[2] === 8;
}

function getLegacyHash(value) {
  if (value.byteLength < 4) return null;
  const decoder = new TextDecoder();
  if (decoder.decode(new Uint8Array(value, 0, 4)) !== "#s2=") return null;
  return decoder.decode(value);
}

async function findAvailableId(env) {
  // 新舊記錄使用同一組 KV key，撞號檢查需認得兩種資料。
  for (let i = 0; i < 10; i++) {
    const candidate = randomBase62(5);
    if (await env.URLS.get(candidate, { type: "arrayBuffer", cacheTtl: 30 }) === null) return candidate;
  }
  return null;
}

function acceptsGzip(request) {
  // Cloudflare 可能覆寫 Accept-Encoding，cf 保留瀏覽器實際送來的值。
  const accepted = request.cf?.clientAcceptEncoding ?? request.headers.get("Accept-Encoding") ?? "";
  const codings = accepted.toLowerCase().split(",").map(value => value.trim().split(";"));
  const match = token => codings.find(([coding]) => coding.trim() === token);
  const coding = match("gzip") ?? match("*");
  return coding && !coding.slice(1).some(parameter => /^\s*q\s*=\s*0(?:\.0*)?\s*$/i.test(parameter));
}

async function readShare(request, env, code) {
  if (code.length !== 7 || !isBase62(code)) return shareError(400, "invalid_share_code");
  try {
    const id = await validateCode(code, env.HMAC_SECRET);
    // 不區分校驗不符、查無短碼與 KV 已自動刪除的過期短碼。
    if (!id) return shareError(404, "share_not_found");
    const record = await env.URLS.getWithMetadata(id, { type: "arrayBuffer", cacheTtl: 30 });
    if (!record.value || getLegacyHash(record.value) !== null) return shareError(404, "share_not_found");
    if (!isShareRecord(record)) return shareError(500, "invalid_stored_share");

    const headers = { ...shareApiHeaders(), Vary: "Accept-Encoding" };
    if (acceptsGzip(request)) {
      headers["Content-Encoding"] = "gzip";
      return new Response(record.value, { headers, encodeBody: "manual" });
    }
    const decompressed = new Blob([record.value]).stream().pipeThrough(new DecompressionStream("gzip"));
    let bytes;
    try {
      bytes = await readBoundedBytes(decompressed, record.metadata.bytes);
    } catch {
      return shareError(500, "invalid_stored_share");
    }
    if (bytes.byteLength !== record.metadata.bytes) return shareError(500, "invalid_stored_share");
    return new Response(bytes, { headers });
  } catch {
    return shareError(503, "share_unavailable");
  }
}

async function createJsonShare(request, env, snapshot, bytes) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return shareError(415, "invalid_content_type", corsHeaders());
  }
  if (!isShareSnapshot(snapshot)) return shareError(400, "invalid_share", corsHeaders());
  if (env.ENABLE_JSON_SHARE_CREATE !== "true") return shareError(503, "short_share_disabled", corsHeaders());

  let gzip;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
    gzip = await readBoundedBytes(stream, MAX_GZIP_BYTES);
  } catch (error) {
    if (error instanceof RangeError) return shareError(413, "compressed_share_too_large", corsHeaders());
    return shareError(503, "share_unavailable", corsHeaders());
  }

  try {
    const id = await findAvailableId(env);
    if (!id) return shareError(503, "share_unavailable", corsHeaders());
    const publicCode = await makePublicCode(id, env.HMAC_SECRET);
    await env.URLS.put(id, gzip.buffer, {
      expirationTtl: SHARE_TTL_SECONDS,
      metadata: { format: SHARE_RECORD_FORMAT, encoding: "gzip", bytes: bytes.byteLength },
    });
    return new Response(JSON.stringify({ shortUrl: TWD20_ORIGIN + "/s/" + publicCode }), {
      status: 201,
      headers: shareApiHeaders(),
    });
  } catch {
    return shareError(503, "share_unavailable", corsHeaders());
  }
}

const shortener = {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS 預檢
    if (
      request.method === "OPTIONS" &&
      url.pathname === "/api/create"
    ) {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(),
      });
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/share/")) {
      return readShare(request, env, url.pathname.slice("/api/share/".length));
    }

    // 建立短網址
    if (
      request.method === "POST" &&
      url.pathname === "/api/create"
    ) {
      try {
        const origin = request.headers.get("Origin");

        if (origin !== TWD20_ORIGIN) {
          return new Response("Forbidden", {
            status: 403,
          });
        }

        const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
        const { success } = await env.CREATE_RATE_LIMITER.limit({
          key: clientIp,
        });

        if (!success) {
          return new Response("Too Many Requests", {
            status: 429,
            headers: {
              ...corsHeaders(),
              "Retry-After": "60",
            },
          });
        }

        if (Number(request.headers.get("Content-Length")) > MAX_SHARE_BYTES) {
          return shareError(413, "share_too_large", corsHeaders());
        }
        let bytes;
        let body;
        try {
          bytes = await readBoundedBytes(request.body, MAX_SHARE_BYTES);
        } catch (error) {
          if (error instanceof RangeError) return shareError(413, "share_too_large", corsHeaders());
          return shareError(400, "invalid_share", corsHeaders());
        }
        try {
          body = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
        } catch {
          return shareError(400, "invalid_share", corsHeaders());
        }
        if (!body || typeof body !== "object" || !Object.hasOwn(body, "hash")) {
          return createJsonShare(request, env, body, bytes);
        }

        const hash = body.hash;

        if (
          typeof hash !== "string" ||
          !hash.startsWith("#s2=") ||
          hash.length < 5 ||
          hash.length > 10000 ||
          /[\r\n]/.test(hash)
        ) {
          return new Response("Invalid data", {
            status: 400,
            headers: corsHeaders(),
          });
        }

        const id = await findAvailableId(env);

        if (!id) {
          return new Response("Could not create ID", {
            status: 500,
            headers: corsHeaders(),
          });
        }

        await env.URLS.put(id, hash, {
          expirationTtl: SHARE_TTL_SECONDS
        });

        const publicCode = await makePublicCode(
          id,
          env.HMAC_SECRET
        );

        const shortUrl =`${TWD20_ORIGIN}/s/${publicCode}`;

        return new Response(
          JSON.stringify({
            shortUrl,
          }),
          {
            status: 201,
            headers: {
              ...corsHeaders(),
              "Content-Type": "application/json",
            },
          }
        );
      } catch {
        return new Response("Bad Request", {
          status: 400,
          headers: corsHeaders(),
        });
      }
    }

    // 以下是短網址讀取
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", {
        status: 405,
      });
    }

    if (url.pathname === "/") {
      return new Response("TWD20 URL Shortener");
    }

    const parts = url.pathname.split("/").filter(Boolean);

    let code = null;

    // 新網址：https://twd20.com/s/XXXXXXX
    if (parts.length === 2 && parts[0] === "s") {
      code = parts[1];
    }

    // 舊網址：https://twd20-url.ginglemisa.workers.dev/XXXXXXX
    else if (parts.length === 1) {
      code = parts[0];
    }

    if (!code) {
      return new Response("Not Found", {
        status: 404,
      });
    }

    const id = await validateCode(
      code,
      env.HMAC_SECRET
    );

    if (!id) return missingSharePage();

    const record = await env.URLS.getWithMetadata(id, "arrayBuffer");

    if (!record.value) return missingSharePage();

    const hash = isShareRecord(record) ? "#share=" + code : getLegacyHash(record.value);
    if (!hash) return new Response("Invalid stored data", { status: 500 });

    const destination = TWD20_ORIGIN + "/" + hash;
    // 同一網址依 UA 回傳不同內容，避免快取讓一般使用者讀到爬蟲頁面。
    const headers = {
      "Cache-Control": "no-store",
      "Vary": "User-Agent",
    };

    if (SHARE_PREVIEW_AGENT.test(request.headers.get("User-Agent") || "")) {
      return new Response(sharePreviewHtml(code, destination), {
        headers: {
          ...headers,
          "Content-Type": "text/html; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return new Response(null, {
      status: 302,
      headers: {
        ...headers,
        "Location": new URL(destination).href,
      },
    });
  },
};

export default {
  async fetch(request, env) {
    const response = await shortener.fetch(request, env);
    response.headers.set("X-Robots-Tag", "noindex, nofollow, nosnippet");
    return response;
  },
};
