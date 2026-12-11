// Changing any byte of a stored vault must make it fail loudly, never open with wrong data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openVault, readFile, verifyVault, createVault } from "../app/vault.js";
import { serializeVault, parseVault } from "../app/backup.js";
import { toBase64 } from "../app/encoding.js";
import { sampleVault, flip, PASS } from "./helpers.mjs";

const { file, scan, card } = await sampleVault();
const json = () => JSON.parse(serializeVault(file));
const reparse = (object) => parseVault(JSON.stringify(object));
const b64flip = (text, at = 0) => toBase64(flip(Buffer.from(text, "base64"), at));
const code = (c) => (error) => error.code === c;

test("the untouched copy opens (control)", async () => {
  const session = await openVault(reparse(json()), PASS);
  await verifyVault(session);
});

for (const [label, change, expected] of [
  ["a bit of the wrapped key", (o) => (o.key.data = b64flip(o.key.data, 5)), "wrongPassphrase"],
  ["the tag of the wrapped key", (o) => (o.key.data = b64flip(o.key.data, 47)), "wrongPassphrase"],
  ["the IV of the wrapped key", (o) => (o.key.iv = b64flip(o.key.iv)), "wrongPassphrase"],
  ["the salt", (o) => (o.kdf.salt = b64flip(o.kdf.salt)), "wrongPassphrase"],
  ["the iteration count", (o) => (o.kdf.iterations += 1), "wrongPassphrase"],
  ["the vault id", (o) => (o.vaultId = `${o.vaultId.slice(0, 21)}${o.vaultId[21] === "A" ? "B" : "A"}`), "wrongPassphrase"],
  ["the key id", (o) => (o.keyId = `${o.keyId.slice(0, 21)}${o.keyId[21] === "A" ? "B" : "A"}`), "wrongPassphrase"],
  ["the revision (newer)", (o) => (o.revision += 1), "damaged"],
  ["the revision (older)", (o) => (o.revision -= 1), "damaged"],
  ["a bit of the index", (o) => (o.index.data = b64flip(o.index.data, 3)), "damaged"],
  ["the tag of the index", (o) => (o.index.data = b64flip(o.index.data, Buffer.from(o.index.data, "base64").length - 1)), "damaged"],
  ["the IV of the index", (o) => (o.index.iv = b64flip(o.index.iv, 11)), "damaged"],
]) {
  test(`changing ${label} is detected`, async () => {
    const o = json();
    change(o);
    await assert.rejects(openVault(reparse(o), PASS), code(expected));
  });
}

test("a truncated index is detected", async () => {
  const o = json();
  o.index.data = toBase64(Buffer.from(o.index.data, "base64").subarray(0, 40));
  await assert.rejects(openVault(reparse(o), PASS), code("damaged"));
});

test("changing a bit of an attached file is detected when it is read", async () => {
  const o = json();
  o.blobs[scan.id].data = b64flip(o.blobs[scan.id].data, 2);
  const session = await openVault(reparse(o), PASS);
  await assert.rejects(readFile(session, scan.id), code("damaged"));
  await assert.rejects(verifyVault(session), code("damaged"));
  assert.equal((await readFile(session, card.id)).length, 1000, "other files still open");
});

test("changing the IV of an attached file is detected", async () => {
  const o = json();
  o.blobs[card.id].iv = b64flip(o.blobs[card.id].iv);
  const session = await openVault(reparse(o), PASS);
  await assert.rejects(readFile(session, card.id), code("damaged"));
});

test("swapping two attached files is detected", async () => {
  const o = json();
  [o.blobs[scan.id], o.blobs[card.id]] = [o.blobs[card.id], o.blobs[scan.id]];
  const session = await openVault(reparse(o), PASS);
  await assert.rejects(readFile(session, scan.id), code("damaged"));
  await assert.rejects(readFile(session, card.id), code("damaged"));
});

test("a missing attached file is detected", async () => {
  const o = json();
  delete o.blobs[scan.id];
  const session = await openVault(reparse(o), PASS);
  await assert.rejects(verifyVault(session), code("missingFile"));
});

test("a part moved from another vault does not open, even with the same passphrase", async () => {
  const other = await sampleVault();
  const o = json();
  o.index = JSON.parse(serializeVault(other.file)).index;
  await assert.rejects(openVault(reparse(o), PASS), code("damaged"));
  const p = json();
  p.key = JSON.parse(serializeVault(other.file)).key;
  await assert.rejects(openVault(reparse(p), PASS), code("wrongPassphrase"));
});

test("an older index of the same vault cannot be moved into the file-key slot", async () => {
  // The index and the files use different contexts, so a part cannot be replayed in the other role.
  const o = json();
  o.blobs[scan.id] = o.index;
  const session = await openVault(reparse(o), PASS);
  await assert.rejects(readFile(session, scan.id), code("damaged"));
});

test("stored parts that the index does not list are dropped on opening", async () => {
  const o = json();
  o.blobs["Z".repeat(22)] = o.blobs[scan.id];
  const session = await openVault(reparse(o), PASS);
  assert.deepEqual(session.dropped, ["Z".repeat(22)]);
  assert.ok(!session.file.blobs.has("Z".repeat(22)));
  assert.deepEqual(await verifyVault(session), { documents: 3, files: 2, bytes: 1021 });
});

test("a fresh vault with no data also detects tampering", async () => {
  const { file: empty } = await createVault(PASS);
  const o = JSON.parse(serializeVault(empty));
  o.index.data = b64flip(o.index.data);
  await assert.rejects(openVault(parseVault(JSON.stringify(o)), PASS), code("damaged"));
});
