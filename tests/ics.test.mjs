import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIcs, foldLine, escapeText, trigger, firstName } from "../app/ics.js";
import { sampleVault } from "./helpers.mjs";

const { session } = await sampleVault();
const now = new Date("2026-12-11T08:30:00Z");

test("one event per document with an expiry date, with an alarm", () => {
  const { text, count } = buildIcs(session.index, { now });
  assert.equal(count, 2);
  assert.ok(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(text.endsWith("END:VCALENDAR\r\n"));
  assert.ok(!/[^\r]\n/.test(text), "every line ends with CRLF");
  assert.match(text, /DTSTART;VALUE=DATE:20270301\r\nDTEND;VALUE=DATE:20270302\r\n/);
  assert.match(text, /SUMMARY:Passport expires: Sara\r\n/);
  assert.match(text, /TRIGGER;RELATED=START:-P179DT15H\r\n/);
  assert.match(text, /DTSTAMP:20261211T083000Z\r\n/);
  assert.equal((text.match(/BEGIN:VALARM/g) ?? []).length, 2);
});

test("the unencrypted calendar file leaks no numbers, notes, family names or files", () => {
  const { text } = buildIcs(session.index, { lang: "ar", now });
  for (const secret of ["X0000000", "Example only", "Haddad", "حداد", "passport.jpg", "بطاقة.pdf"]) assert.ok(!text.includes(secret), secret);
  assert.match(text, /SUMMARY:ينتهي جواز السفر: Sara/);
  assert.ok(text.includes("عمر"));
  assert.ok(!/[\u2068\u2069]/.test(text));
});

test("alarm at 09:00 on the reminder day", () => {
  assert.equal(trigger(0), "PT9H");
  assert.equal(trigger(1), "-P0DT15H");
  assert.equal(trigger(30), "-P29DT15H");
});

test("text escaping (RFC 5545)", () => {
  assert.equal(escapeText("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
  assert.equal(firstName("  Sara   Haddad "), "Sara");
});

test("folding at 75 octets never splits a UTF-8 character", () => {
  const line = `SUMMARY:${"ج".repeat(100)}`;
  const folded = foldLine(line);
  const parts = folded.split("\r\n");
  for (const [i, part] of parts.entries()) assert.ok(Buffer.byteLength(part) <= 75, `line ${i}`);
  assert.equal(parts.map((p, i) => (i ? p.slice(1) : p)).join(""), line);
  assert.equal(foldLine("short"), "short");
});
