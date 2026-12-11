// Checks on the interface files that do not need a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { MESSAGES, translate, daysPhrase, FIELD_LABELS } from "../app/i18n.js";
import { TYPES } from "../app/model.js";
import { statusText, canShow, blobType, safeName, formatSize, docHeading, idleExpired, firstTooLarge } from "../app/view.js";
import { LIMITS } from "../app/model.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const html = read("index.html");
const appFiles = readdirSync(new URL("../app/", import.meta.url)).filter((f) => f.endsWith(".js"));

test("both languages have exactly the same keys", () => {
  assert.deepEqual(Object.keys(MESSAGES.ar).sort(), Object.keys(MESSAGES.en).sort());
  for (const lang of ["en", "ar"]) for (const [key, text] of Object.entries(MESSAGES[lang])) assert.ok(text.trim(), `${lang}.${key}`);
});

test("placeholders match between languages", () => {
  const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const key of Object.keys(MESSAGES.en)) assert.deepEqual(names(MESSAGES.ar[key]), names(MESSAGES.en[key]), key);
});

test("every key used by the page and the code exists", () => {
  const used = new Set([...html.matchAll(/data-i18n="(\w+)"/g)].map((m) => m[1]));
  const main = read("app/main.js");
  for (const m of main.matchAll(/\bt\("(\w+)"/g)) used.add(m[1]);
  for (const m of main.matchAll(/message\("\w+", "(\w+)"/g)) used.add(m[1]);
  for (const m of main.matchAll(/new VaultError\("(\w+)"/g)) used.add(`err${m[1][0].toUpperCase()}${m[1].slice(1)}`);
  for (const file of appFiles) for (const m of read(`app/${file}`).matchAll(/new VaultError\("(\w+)"/g)) used.add(`err${m[1][0].toUpperCase()}${m[1].slice(1)}`);
  for (const type of Object.keys(TYPES)) used.add(`type_${type}`);
  for (const key of Object.values(FIELD_LABELS)) used.add(key);
  for (const key of used) assert.ok(key in MESSAGES.en, key);
});

test("names inside sentences are isolated so they cannot reorder Arabic text", () => {
  assert.equal(translate("ar", "validUntil", { date: "2027-03-01" }), "سارٍ حتى \u20682027-03-01\u2069");
  assert.equal(translate("en", "missing.key"), "missing.key");
});

test("Arabic day counts use the right form of the word", () => {
  assert.deepEqual([1, 2, 3, 10, 11, 99, 100, 101, 103, 111].map((n) => daysPhrase("ar", n)), [
    "يوم واحد", "يومين", "3 أيام", "10 أيام", "11 يوماً", "99 يوماً", "100 يوم", "101 يوم", "103 أيام", "111 يوماً",
  ]);
  assert.equal(daysPhrase("en", 1), "1 day");
  assert.equal(daysPhrase("en", 5), "5 days");
});

test("status lines", () => {
  const plain = (text) => text.replace(/[\u2068\u2069]/g, "");
  assert.equal(plain(statusText("en", { state: "soon", days: 12 }, "x")), "Expires in 12 days");
  assert.equal(plain(statusText("en", { state: "expired", days: -3 }, "x")), "Expired 3 days ago");
  assert.equal(statusText("en", { state: "soon", days: 0 }), "Expires today");
  assert.equal(statusText("en", { state: "soon", days: 1 }), "Expires tomorrow");
  assert.equal(statusText("en", { state: "expired", days: -1 }), "Expired yesterday");
  assert.equal(plain(statusText("ar", { state: "expired", days: -2 })), "انتهى قبل يومين");
  assert.equal(plain(statusText("en", { state: "ok", days: 400 }, "2028-01-01")), "Valid until 2028-01-01");
  assert.equal(statusText("ar", { state: "none", days: null }), "بلا تاريخ انتهاء");
  assert.equal(docHeading("en", { title: "", type: "residency" }), "Residency permit");
});

test("only plain pictures are shown in the page; everything else is a download", () => {
  assert.ok(canShow("image/png"));
  assert.ok(!canShow("image/svg+xml"));
  assert.ok(!canShow("text/html"));
  assert.equal(blobType("text/html"), "application/octet-stream");
  assert.equal(blobType("application/pdf"), "application/pdf");
  assert.equal(safeName("../../evil\u202eexe.pdf"), "_.._evil_exe.pdf");
  assert.equal(safeName("..."), "file");
  assert.equal(safeName("جواز سفر.jpg"), "جواز سفر.jpg");
  assert.equal(formatSize(2048), "2.0 KB");
});

test("idle check compares clock times", () => {
  assert.equal(idleExpired(1000, 1000 + 299_999, 300_000), false);
  assert.equal(idleExpired(1000, 1000 + 300_000, 300_000), true);
  assert.equal(idleExpired(5000, 1000, 300_000), true, "a clock that went backwards locks");
});

test("the page wires every auto-lock trigger and every write checks the stored revision", () => {
  const main = read("app/main.js");
  for (const hook of ['addEventListener("pagehide"', '"pageshow", "focus"', '"visibilitychange", checkIdle', "setInterval(checkIdle", "BroadcastChannel"]) {
    assert.ok(main.includes(hook), hook);
  }
  for (const call of main.matchAll(/storage\.(saveParts|rewriteVault|pruneFiles)\(([^)]*)\)/g)) {
    assert.ok(/expect/.test(call[2]), `${call[1]} without an expected revision`);
  }
  assert.equal([...main.matchAll(/storage\.(saveParts|rewriteVault|pruneFiles)\(/g)].length, 3);
});

test("the page blocks the network and loads only its own files", () => {
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const rule of ["default-src 'none'", "connect-src 'none'", "script-src 'self'", "form-action 'none'", "img-src 'self' blob: data:"]) assert.ok(policy.includes(rule), rule);
  assert.ok(!/https?:\/\/(?!malik7mb7\.com\/en\/)/.test(html), "no external addresses except the author link");
});

test("the app code has no way to send data out", () => {
  for (const file of [...appFiles.map((f) => `app/${f}`), "bin/family-docs-vault.mjs"]) {
    const code = read(file);
    for (const api of ["fetch(", "XMLHttpRequest", "WebSocket", "sendBeacon", "EventSource", "import(", "eval(", "new Function", "innerHTML"]) {
      assert.ok(!code.includes(api), `${file} uses ${api}`);
    }
    // Addresses appear only in interface text (the help for opening the page locally).
    if (file !== "app/i18n.js") assert.ok(!/https?:\/\//.test(code), `${file} has an address`);
    for (const m of code.matchAll(/from "([^"]+)"/g)) assert.ok(/^(\.{1,2}\/|node:)/.test(m[1]), `${file} imports ${m[1]}`);
  }
});

test("no hand-written cryptography: only crypto.subtle and getRandomValues", () => {
  const crypto = read("app/crypto.js");
  assert.ok(crypto.includes("globalThis.crypto?.subtle"));
  for (const file of appFiles) assert.ok(!/Math\.random/.test(read(`app/${file}`)), file);
});

test("all chosen files are checked for size before any is added", () => {
  const max = LIMITS.fileBytes;
  assert.equal(firstTooLarge([{ name: "a", size: 1 }, { name: "b", size: max }]), null);
  assert.equal(firstTooLarge([{ name: "a", size: 1 }, { name: "big", size: max + 1 }, { name: "c", size: 2 }])?.name, "big");
  const main = read("app/main.js");
  const handler = main.slice(main.indexOf('$("#doc-add-files")'), main.indexOf('$("#calendar-run")'));
  // The size check comes before the first file is added, and the list is redrawn even after an error.
  assert.ok(handler.indexOf("firstTooLarge(") < handler.indexOf("addFile("), "size check first");
  assert.match(handler, /finally \{[^}]*renderDraftFiles\(\)/);
  // One limit, from the model.
  assert.doesNotMatch(main, /MAX_FILE_BYTES|20 \* 1024 \* 1024/);
});

test("errors are announced at once, notices politely", () => {
  assert.match(html, /<div id="message" role="status" aria-live="polite"><\/div>/);
  const main = read("app/main.js");
  const fn = main.slice(main.indexOf("function message("), main.indexOf("\n}\n", main.indexOf("function message(")));
  assert.match(fn, /setAttribute\("role", kind === "error" \? "alert" : "status"\)/);
  assert.match(fn, /setAttribute\("aria-live", kind === "error" \? "assertive" : "polite"\)/);
});
