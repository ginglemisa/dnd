"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");

const root = path.resolve(__dirname, "../..");
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".otf": "font/otf", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml",
  ".webp": "image/webp", ".jpg": "image/jpeg"
};

// 僅在迴圈位址提供本站的公開資源。保留同一輪的瀏覽器快取，跨輪由新 context 隔離。
async function serve() {
  const server = http.createServer((req, res) => {
    let url, file;
    try {
      url = new URL(req.url, "http://localhost");
      file = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    } catch { return res.writeHead(400).end(); }
    const type = mime[path.extname(file)];
    if (!type || !/^(?:index\.html|manifest\.webmanifest|[\w.-]+\.js|(?:css|images|fonts)\/[\w.-]+)$/.test(file)
        || file.toLowerCase() === "fonts/adobefanheitistd-bold.otf") return res.writeHead(404).end();
    const html = file === "index.html";
    if (html && url.searchParams.get("analytics") !== "owner") return res.writeHead(403).end();
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", html ? "no-store" : "public, max-age=3600");
    if (html) res.setHeader("Content-Security-Policy", "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'");
    if (file.toLowerCase() === "class-content.private.generated.js") return res.end("");
    fs.readFile(path.join(root, file), (error, bytes) => {
      if (error) return res.writeHead(404).end();
      res.end(bytes);
    });
  });
  server.keepAliveTimeout = 0;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`,
    close() { server.close(); server.closeAllConnections(); }
  };
}

module.exports = { serve };
