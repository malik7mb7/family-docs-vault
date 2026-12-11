import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeVault, parseVault, backupName } from "../app/backup.js";
import { fromBase64, toBase64, newId, ID_PATTERN } from "../app/encoding.js";
import { sampleVault } from "./helpers.mjs";

const { file } = await sampleVault();
const good = () => JSON.parse(serializeVault(file));
const refuses = (object, c = "notBackup") =>
  assert.throws(() => parseVault(typeof object === "string" ? object : JSON.stringify(object)), (e) => e.code === c);

test("the backup holds no readable personal data", () => {
  const text = serializeVault(file);
  for (const secret of ["Sara", "Haddad", "حداد", "X0000000", "passport.jpg", "Example only", "2027-03-01"]) {
    assert.ok(!text.includes(secret), secret);
  }
  assert.deepEqual(Object.keys(good()).sort(), ["blobs", "format", "index", "kdf", "key", "keyId", "revision", "vaultId", "version"]);
});

test("serialize and parse are inverse", () => {
  assert.equal(serializeVault(parseVault(serializeVault(file))), serializeVault(file));
});

test("not a backup", () => {
  refuses("");
  refuses("{");
  refuses("[]");
  refuses({ ...good(), format: "something-else" });
  refuses(null);
});

test("a newer format version is named in the error", () => {
  assert.throws(() => parseVault(JSON.stringify({ ...good(), version: 2 })), (e) => e.code === "unsupportedVersion" && e.params.version === "2");
});

test("a version that is not a small number is never echoed (it is not authenticated)", () => {
  for (const version of ["\u001b]0;PWNED\u0007", "2", 2.5, 0, -1, 1000, null]) {
    assert.throws(() => parseVault(JSON.stringify({ ...good(), version })), (e) => e.code === "notBackup", String(version));
  }
});

test("unknown or missing keys are refused at every level", () => {
  const o = good();
  refuses({ ...o, extra: "<anything>" });
  refuses({ ...o, kdf: { ...o.kdf, junk: 1 } });
  refuses({ ...o, key: { ...o.key, junk: 1 } });
  refuses({ ...o, blobs: Object.fromEntries(Object.entries(o.blobs).map(([id, b]) => [id, { ...b, junk: 1 }])) });
  for (const key of ["keyId", "revision", "kdf", "key", "index", "blobs", "vaultId"]) {
    const copy = { ...o };
    delete copy[key];
    refuses(copy);
  }
  refuses({ ...o, revision: 0 });
  refuses({ ...o, revision: 1.5 });
  refuses({ ...o, keyId: "short" });
});

test("KDF settings outside what we write are refused", () => {
  for (const kdf of [
    { ...good().kdf, name: "scrypt" },
    { ...good().kdf, hash: "SHA-1" },
    { ...good().kdf, iterations: 99_999 },
    { ...good().kdf, iterations: 2_000_001 },
    { ...good().kdf, iterations: "600000" },
    { ...good().kdf, salt: toBase64(new Uint8Array(8)) },
  ]) refuses({ ...good(), kdf });
});

test("wrong lengths and broken base64 are refused", () => {
  const o = good();
  refuses({ ...o, key: { ...o.key, iv: toBase64(new Uint8Array(16)) } });
  refuses({ ...o, key: { ...o.key, data: toBase64(new Uint8Array(47)) } });
  refuses({ ...o, index: { ...o.index, data: toBase64(new Uint8Array(15)) } });
  refuses({ ...o, index: { iv: o.index.iv, data: "not base64!" } });
  refuses({ ...o, index: { ...o.index, extra: 1 } });
  refuses({ ...o, vaultId: "short" });
  refuses({ ...o, blobs: { "../../etc": o.index } });
  refuses({ ...o, blobs: [] });
});

test("strict base64: only canonical text decodes", () => {
  assert.deepEqual(fromBase64("AQID"), new Uint8Array([1, 2, 3]));
  assert.deepEqual(fromBase64("AQI="), new Uint8Array([1, 2]));
  assert.equal(fromBase64("AQJ="), null, "non-zero padding bits");
  assert.equal(fromBase64("AQ ID"), null);
  assert.equal(fromBase64("AQ"), null, "missing padding");
  assert.equal(fromBase64(5), null);
  const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
});

test("ids are 22 characters of base64url and random", () => {
  const ids = new Set(Array.from({ length: 200 }, newId));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, ID_PATTERN);
});

test("backup file name", () => {
  assert.equal(backupName("2026-12-11"), "family-docs-vault-2026-12-11.fdvault");
});
