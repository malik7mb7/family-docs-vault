import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createAppServer } from "../scripts/serve.mjs";

const server = createAppServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
test.after(() => server.close());

const get = (path, method = "GET", host = `127.0.0.1:${port}`) =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });

test("serves the page with a policy that blocks the network and framing", async () => {
  const r = await get("/");
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"], /^text\/html/);
  assert.match(r.headers["content-security-policy"], /connect-src 'none'/);
  assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(r.headers["x-frame-options"], "DENY");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.equal(r.headers["referrer-policy"], "no-referrer");
});

test("serves the app's own scripts and styles", async () => {
  assert.equal((await get("/app/main.js")).status, 200);
  assert.equal((await get("/app/vault.js")).headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal((await get("/css/styles.css")).status, 200);
});

test("answers only to its own name or 127.0.0.1 on its port (blocks DNS rebinding)", async () => {
  assert.equal((await get("/", "GET", `family-docs-vault.localhost:${port}`)).status, 200);
  for (const host of ["evil.example", `evil.example:${port}`, `localhost:${port}`, `127.0.0.1:${port + 1}`, "family-docs-vault.localhost"]) {
    const r = await get("/", "GET", host);
    assert.equal(r.status, 421, host);
    assert.ok(!r.body.includes("<html"), host);
  }
});

test("serves nothing else", async () => {
  for (const path of ["/package.json", "/tests/helpers.mjs", "/bin/family-docs-vault.mjs", "/app/../package.json", "/app/%2e%2e/package.json", "/.git/config", "/scripts/serve.mjs", "/x.fdvault"]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get("/", "POST")).status, 404);
});
