import { test } from "node:test";
import assert from "node:assert/strict";
import { isDate, cleanDocument, cleanMember, cleanIndex, TYPES, emptyIndex } from "../app/model.js";

const member = cleanMember({ name: "  Lina Haddad  " });
const index = { ...emptyIndex(), members: [member] };
const fails = (input, field) => assert.throws(() => cleanDocument({ memberId: member.id, type: "passport", ...input }, index), (e) => e.code === "invalidField" && e.params.field === field);

test("dates are real calendar days", () => {
  for (const ok of ["2026-12-11", "2028-02-29", "1990-01-01"]) assert.ok(isDate(ok), ok);
  for (const bad of ["2027-02-29", "2026-13-01", "2026-00-10", "26-12-11", "2026-1-1", "", "2026-12-11T00:00", "1899-12-31"]) assert.ok(!isDate(bad), bad);
});

test("members: trimmed, required, one line", () => {
  assert.equal(member.name, "Lina Haddad");
  assert.match(member.id, /^[A-Za-z0-9_-]{22}$/);
  assert.throws(() => cleanMember({ name: "   " }), (e) => e.params.field === "name");
  assert.throws(() => cleanMember({ name: "a\nb" }), (e) => e.params.field === "name");
  assert.throws(() => cleanMember({ name: "x".repeat(81) }), (e) => e.params.field === "name");
});

test("default reminder days by type", () => {
  const doc = (type) => cleanDocument({ memberId: member.id, type }, index);
  assert.equal(doc("passport").remindDays, 180);
  assert.equal(doc("nationalId").remindDays, 90);
  assert.equal(doc("workPermit").remindDays, 60);
  assert.equal(doc("familyBook").remindDays, 0);
  assert.equal(cleanDocument({ memberId: member.id, type: "passport", remindDays: "14" }, index).remindDays, 14);
  assert.deepEqual(Object.keys(TYPES).length, 12);
});

test("document fields are checked", () => {
  fails({ memberId: "nobody" }, "memberId");
  fails({ type: "spaceship" }, "type");
  fails({ type: "__proto__" }, "type");
  fails({ expires: "2026-02-30" }, "expires");
  fails({ issued: "yesterday" }, "issued");
  fails({ issued: "2027-01-01", expires: "2026-01-01" }, "expires");
  fails({ remindDays: -1 }, "remindDays");
  fails({ remindDays: 731 }, "remindDays");
  fails({ remindDays: 1.5 }, "remindDays");
  fails({ title: "x".repeat(121) }, "title");
  fails({ number: "A\u0000B" }, "number");
  fails({ notes: "bell\u0007" }, "notes");
  fails({ files: [{ id: "bad", name: "a", mime: "", size: 1 }] }, "file");
  const named = cleanDocument({ memberId: member.id, type: "passport", files: [{ id: "F".repeat(22), name: "photo\u202Egpj.exe\u0007", mime: "IMAGE/JPEG\n", size: 1 }] }, index);
  assert.deepEqual([named.files[0].name, named.files[0].mime], ["photogpj.exe", "image/jpeg"]);
  const empty = cleanDocument({ memberId: member.id, type: "passport", files: [{ id: "F".repeat(22), name: "\u202E\u2066", mime: "", size: 1 }] }, index);
  assert.equal(empty.files[0].name, "file");
  const doc = cleanDocument({ memberId: member.id, type: "passport", notes: "line one\r\nline two\tend" }, index);
  assert.equal(doc.notes, "line one\nline two\tend");
});

test("an index after decryption is checked again", () => {
  const doc = cleanDocument({ memberId: member.id, type: "passport" }, index);
  const good = { version: 1, members: [member], documents: [doc] };
  assert.deepEqual(cleanIndex(good), good);
  for (const bad of [
    null,
    { ...good, version: 2 },
    { ...good, members: "x" },
    { ...good, members: [member, member] },
    { ...good, documents: [doc, doc] },
    { ...good, documents: [{ ...doc, memberId: "A".repeat(22) }] },
    { ...good, documents: [{ ...doc, id: member.id }] },
  ]) assert.throws(() => cleanIndex(bad), (e) => e.code === "damaged");
});
