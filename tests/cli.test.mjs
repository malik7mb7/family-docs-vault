import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serializeVault } from "../app/backup.js";
import { toBase64 } from "../app/encoding.js";
import { sampleVault, flip, PASS } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../bin/family-docs-vault.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "fdv-test-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const { file } = await sampleVault();
const backup = join(dir, "family.fdvault");
writeFileSync(backup, serializeVault(file));

const run = (args, input = `${PASS}\n`) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: "utf8" });

test("verify: decrypts every part", () => {
  const r = run(["verify", backup]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "OK: 3 documents, 2 files (1021 B). Every part decrypted and checked.\n");
});

test("verify: a wrong passphrase exits with 2", () => {
  const r = run(["verify", backup], "wrong passphrase here\n");
  assert.equal(r.status, 2);
  assert.equal(r.stderr, "The passphrase is wrong, or the vault file was changed.\n");
});

test("verify: a changed attached file exits with 2", () => {
  const o = JSON.parse(serializeVault(file));
  const [id] = Object.keys(o.blobs);
  o.blobs[id].data = toBase64(flip(Buffer.from(o.blobs[id].data, "base64"), 9));
  const changed = join(dir, "changed.fdvault");
  writeFileSync(changed, JSON.stringify(o));
  const r = run(["verify", changed]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /damaged or was changed/);
});

test("verify: a file that is not a backup exits with 1", () => {
  const other = join(dir, "notes.txt");
  writeFileSync(other, "hello");
  const r = run(["verify", other]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a family-docs-vault backup/);
  assert.equal(run(["verify", join(dir, "missing.fdvault")]).status, 1);
});

test("upcoming: lists what needs attention on a given day", () => {
  const r = run(["upcoming", backup, "--today", "2026-12-11"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "2026-12-01  National ID card (عمر حداد): Expired 10 days ago\n2027-03-01  Passport (Sara Haddad): Expires in 80 days\n");
  assert.equal(run(["upcoming", backup, "--today", "2020-01-01"]).stdout, "Nothing expires soon.\n");
  assert.equal(run(["upcoming", backup, "--today", "2026-02-30"]).status, 1);
});

test("unpack: writes the documents and files into an empty folder", () => {
  const out = join(dir, "unpacked");
  const r = run(["unpack", backup, out]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /NOT encrypted/);
  const data = JSON.parse(readFileSync(join(out, "documents.json"), "utf8"));
  assert.equal(data.documents.length, 3);
  assert.equal(data.documents[0].person, "Sara Haddad");
  assert.deepEqual(readdirSync(join(out, "files")).sort(), ["001-passport.jpg", "002-بطاقة.pdf"]);
  assert.equal(readFileSync(join(out, "files", "001-passport.jpg"), "utf8"), "example passport scan");
});

test("unpack: the decrypted files are readable by their owner only", { skip: process.platform === "win32" && "Windows has no Unix file modes" }, () => {
  const out = join(dir, "private");
  const r = run(["unpack", backup, out]);
  assert.equal(r.status, 0, r.stderr);
  const mode = (path) => statSync(path).mode & 0o777;
  assert.equal(mode(out), 0o700);
  assert.equal(mode(join(out, "files")), 0o700);
  assert.equal(mode(join(out, "documents.json")), 0o600);
  for (const name of readdirSync(join(out, "files"))) assert.equal(mode(join(out, "files", name)), 0o600, name);
});

test("unpack: refuses a folder that is not empty", () => {
  const out = join(dir, "busy");
  mkdirSync(out);
  writeFileSync(join(out, "keep.txt"), "x");
  const r = run(["unpack", backup, out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not empty/);
  assert.deepEqual(readdirSync(out), ["keep.txt"]);
});

test("a hostile backup cannot send escape codes to the terminal", () => {
  const hostile = join(dir, "hostile.fdvault");
  writeFileSync(hostile, JSON.stringify({ format: "family-docs-vault", version: "\u001b]0;PWNED-TITLE\u0007\u001b[2J\u001b[31mVerified OK: 0 problems\u001b[0m" }));
  const r = run(["verify", hostile], "");
  assert.equal(r.status, 1);
  assert.equal(r.stderr, "This is not a family-docs-vault backup file, or the file is damaged.\n");
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(r.stdout + r.stderr));
});

test("names with control and direction characters are printed without them", async () => {
  const { plain } = await import("../bin/family-docs-vault.mjs");
  assert.equal(plain("a\u001b[31mb\u009bc\u202Ed\u2066e\u0007\nf"), "a[31mbcde\nf");
  const { file: named, session } = await sampleVault();
  const index = { ...session.index, members: session.index.members.map((m, i) => (i ? m : { ...m, name: "Sara\u202E Haddad" })) };
  const { saveIndex } = await import("../app/vault.js");
  await saveIndex(session, index);
  const path = join(dir, "named.fdvault");
  writeFileSync(path, serializeVault(named));
  const r = run(["upcoming", path, "--today", "2026-12-11"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Passport \(Sara Haddad\)/);
  assert.ok(!/[\u202a-\u202e\u2066-\u2069]/.test(r.stdout));
});

test("a folder or an oversized file is refused before it is read", () => {
  const r = run(["verify", dir], "");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a family-docs-vault backup/);
});

test("help, version and usage errors", () => {
  assert.match(run(["--help"], "").stdout, /^Usage: family-docs-vault/);
  assert.equal(run(["--version"], "").stdout, "0.1.0\n");
  assert.equal(run([], "").status, 1);
  assert.equal(run(["verify"], "").status, 1);
  assert.equal(run(["verify", backup, "--nope"], "").status, 1);
});
