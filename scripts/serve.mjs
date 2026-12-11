#!/usr/bin/env node
// A small static server for this folder, for this computer only. Zero dependencies.
//
// The browser keeps the vault per address. The page is served under its own name,
// http://family-docs-vault.localhost:8093/, so other local tools on 127.0.0.1 or
// localhost do not share its storage. Use the same address and port every time:
// another one has its own, empty storage. http://127.0.0.1:<port>/ is also accepted
// for browsers that do not resolve *.localhost names. Any other Host header is refused,
// which blocks DNS rebinding from websites.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };
// Only the app's own files are served.
const ALLOWED = /^\/(index\.html|app\/[a-z0-9-]+\.js|css\/[a-z0-9-]+\.css)$/;
export const HOST_NAME = "family-docs-vault.localhost";
export const DEFAULT_PORT = 8093;

/** True when the Host header names this server: the app's own name or 127.0.0.1, on its port. */
export function allowedHost(host, port) {
  return host === `${HOST_NAME}:${port}` || host === `127.0.0.1:${port}`;
}

/**
 * The policy of index.html, sent again as a header with what a <meta> tag cannot say:
 * no other site may show the page in a frame.
 */
export function securityHeaders(root = ROOT) {
  const html = readFileSync(join(root, "index.html"), "utf8");
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  return {
    "content-security-policy": `${policy}; frame-ancestors 'none'`,
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  };
}

export function createAppServer(root = ROOT) {
  const headers = securityHeaders(root);
  return createServer(async (req, res) => {
    const path = req.url.split("?")[0].replace(/^\/$/, "/index.html");
    const notFound = () => res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    const port = req.socket.localPort;
    if (!allowedHost(req.headers.host, port)) {
      return res.writeHead(421, { "content-type": "text/plain; charset=utf-8" }).end(`Open http://${HOST_NAME}:${port}/\n`);
    }
    if ((req.method !== "GET" && req.method !== "HEAD") || !ALLOWED.test(path)) return notFound();
    try {
      const body = await readFile(join(root, path));
      res.writeHead(200, {
        ...headers,
        "content-type": `${TYPES[extname(path)]}; charset=utf-8`,
        "x-content-type-options": "nosniff",
        "cache-control": "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      notFound();
    }
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  createAppServer()
    .on("error", (error) => {
      console.error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Set the PORT variable to another number.` : error.message);
      process.exitCode = 1;
    })
    .listen(port, "127.0.0.1", () =>
      console.log(`Open http://${HOST_NAME}:${port}/\n(If your browser cannot open that name, use http://127.0.0.1:${port}/ - it keeps a separate vault.)`),
    );
}
