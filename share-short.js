(function (globalScope) {
  "use strict";

  const SITE_ORIGIN = "https://twd20.com";
  const WORKER_ORIGIN = "https://twd20-url.ginglemisa.workers.dev";
  const HASH_PREFIX = "#share=";
  const PUBLIC_PREFIX = SITE_ORIGIN + "/s/";
  const SIZE_LIMIT = 2 * 1024 * 1024;
  const TIMEOUT_MS = 8000;

  function shareError(code, status = 0) {
    return Object.assign(new Error(code), { code, status });
  }

  function isHash(hash) {
    // 格式錯誤的分享網址也必須先隔離本機資料。
    return typeof hash === "string" && hash.startsWith(HASH_PREFIX);
  }

  function isShortCode(value) {
    return value.length === 7 && !/[^A-Za-z0-9]/u.test(value);
  }

  function isSupportedOrigin() {
    return globalScope.location?.origin === SITE_ORIGIN;
  }

  async function readJsonText(response, limit) {
    if (response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json"
        || !response.body) throw shareError("invalid_share_response", response.status);

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parts = [];
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limit) {
          await reader.cancel();
          throw shareError("share_too_large", response.status);
        }
        parts.push(decoder.decode(value, { stream: true }));
      }
      return parts.join("") + decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }

  async function responseError(response) {
    const fallback = {
      400: "invalid_share",
      404: "share_not_found",
      413: "share_too_large",
      429: "rate_limited",
    };
    let code = fallback[response.status] || "share_unavailable";
    try {
      const data = JSON.parse(await readJsonText(response, 4096));
      if (typeof data?.error === "string" && /^[a-z_]+$/u.test(data.error)) code = data.error;
    } catch {
      // Cloudflare 或舊版 Worker 可能回純文字錯誤。
    }
    return shareError(code, response.status);
  }

  async function withDeadline(signal, run) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();

    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      abort();
    }, TIMEOUT_MS);
    try {
      return await run(controller.signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      if (timedOut) throw shareError("request_timeout");
      if (typeof error?.code === "string") throw error;
      throw shareError("share_unavailable");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }

  async function create(snapshot, { signal } = {}) {
    if (!isSupportedOrigin()) throw shareError("short_share_unavailable_origin");
    const body = JSON.stringify(snapshot);
    if (typeof body !== "string") throw shareError("invalid_share");
    if (body.length > SIZE_LIMIT || new TextEncoder().encode(body).byteLength > SIZE_LIMIT) {
      throw shareError("share_too_large");
    }
    return withDeadline(signal, async requestSignal => {
      const response = await fetch(WORKER_ORIGIN + "/api/create", {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body,
        signal: requestSignal,
      });
      if (response.status !== 201) throw await responseError(response);
      const data = JSON.parse(await readJsonText(response, 4096));
      if (typeof data?.shortUrl !== "string" || !data.shortUrl.startsWith(PUBLIC_PREFIX)
          || !isShortCode(data.shortUrl.slice(PUBLIC_PREFIX.length))) {
        throw shareError("invalid_share_response", response.status);
      }
      return data.shortUrl;
    });
  }

  async function read(hash, { signal } = {}) {
    const code = isHash(hash) ? hash.slice(HASH_PREFIX.length) : "";
    if (!isShortCode(code)) throw shareError("invalid_share_code");
    return withDeadline(signal, async requestSignal => {
      const response = await fetch(WORKER_ORIGIN + "/api/share/" + code, {
        credentials: "omit",
        redirect: "error",
        signal: requestSignal,
      });
      if (response.status !== 200) throw await responseError(response);
      // Fetch 已處理 HTTP 壓縮；限制解壓縮後的 UTF-8 大小。
      return readJsonText(response, SIZE_LIMIT);
    });
  }

  globalScope.ShortShare = Object.freeze({ isHash, isSupportedOrigin, create, read });
})(window);
