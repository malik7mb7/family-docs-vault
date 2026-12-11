import { test } from "node:test";
import assert from "node:assert/strict";
import { createVault, openVault, saveIndex, addFile, readFile, verifyVault, changePassphrase, MIN_PASSPHRASE } from "../app/vault.js";
import { deriveKek, passphraseBytes, ITERATIONS, MIN_ITERATIONS, MAX_ITERATIONS, seal, open, newDataKey, utf8 } from "../app/crypto.js";
import { serializeVault, parseVault } from "../app/backup.js";
import { cleanDocument, LIMITS } from "../app/model.js";
import { sampleVault, PASS } from "./helpers.mjs";

const code = (c) => (error) => error.code === c;

test("a new vault uses PBKDF2-SHA256 with 600,000 iterations and a 16-byte salt", async () => {
  const { file } = await createVault(PASS);
  assert.equal(ITERATIONS, 600_000);
  assert.deepEqual([file.kdf.name, file.kdf.hash, file.kdf.iterations, file.kdf.salt.length], ["PBKDF2", "SHA-256", 600_000, 16]);
  assert.equal(file.key.iv.length, 12);
  assert.equal(file.key.data.length, 48);
});

test("round trip: what is saved opens again with the passphrase", async () => {
  const { file, scan, card } = await sampleVault();
  const session = await openVault(parseVault(serializeVault(file)), PASS);
  assert.equal(session.index.members.length, 2);
  assert.equal(session.index.documents.length, 3);
  assert.equal(new TextDecoder().decode(await readFile(session, scan.id)), "example passport scan");
  assert.equal((await readFile(session, card.id)).length, 1000);
  assert.deepEqual(await verifyVault(session), { documents: 3, files: 2, bytes: 1021 });
});

test("a wrong passphrase is refused and reveals nothing", async () => {
  const { file } = await sampleVault();
  await assert.rejects(openVault(file, "olive tram window seveN"), code("wrongPassphrase"));
  await assert.rejects(openVault(file, ""), code("wrongPassphrase"));
});

test("passphrases are compared after NFC normalization, and spaces count", async () => {
  const composed = "café olive tram";
  const decomposed = "café olive tram";
  assert.deepEqual(passphraseBytes(composed), passphraseBytes(decomposed));
  const { file } = await createVault(composed);
  await openVault(file, decomposed);
  await assert.rejects(openVault(file, `${composed} `), code("wrongPassphrase"));
});

test("short passphrases are refused, counted in characters", async () => {
  await assert.rejects(createVault("a".repeat(MIN_PASSPHRASE - 1)), code("shortPassphrase"));
  await createVault("سلام".repeat(3)); // 12 Arabic letters, 24 bytes
  await assert.rejects(createVault("سلام".repeat(2) + "abc"), code("shortPassphrase"));
});

test("Arabic passphrases work", async () => {
  const pass = "زيتون ترام نافذة سبعة";
  const { file } = await createVault(pass);
  await openVault(parseVault(serializeVault(file)), pass);
});

test("every encryption uses a fresh IV, so saving the same index twice differs", async () => {
  const { session, file } = await sampleVault();
  const first = file.index;
  await saveIndex(session, session.index);
  assert.notDeepEqual(file.index.iv, first.iv);
  assert.notDeepEqual(file.index.data, first.data);
  const ivs = new Set([file.key.iv, file.index.iv, ...[...file.blobs.values()].map((b) => b.iv)].map((iv) => Buffer.from(iv).toString("hex")));
  assert.equal(ivs.size, 2 + file.blobs.size);
});

test("saving an index drops files it no longer lists, except files kept for an open form", async () => {
  const { session, file, scan, card } = await sampleVault();
  const pending = await addFile(session, utf8("not saved yet"), { name: "x.png", mime: "image/png" });
  const withoutScan = session.index.documents.map((d) => ({ ...d, files: d.files.filter((f) => f.id !== scan.id) }));
  const { removed } = await saveIndex(session, { ...session.index, documents: withoutScan }, { keep: [pending.id] });
  assert.deepEqual(removed, [scan.id]);
  assert.ok(file.blobs.has(pending.id));
  assert.ok(file.blobs.has(card.id));
  const again = await saveIndex(session, session.index);
  assert.deepEqual(again.removed, [pending.id]);
});

test("an index that lists a file that is not stored is refused", async () => {
  const { session, docs } = await sampleVault();
  const ghost = { ...docs[2], files: [{ id: "A".repeat(22), name: "ghost.pdf", mime: "", size: 1 }] };
  await assert.rejects(saveIndex(session, { ...session.index, documents: [docs[0], docs[1], ghost] }), code("missingFile"));
});

test("file and vault size limits", async () => {
  const { session } = await createVault(PASS);
  await assert.rejects(addFile(session, new Uint8Array(LIMITS.fileBytes + 1), { name: "big.pdf" }), code("fileTooLarge"));
  const entry = await addFile(session, new Uint8Array(1), { name: "a.pdf" });
  const member = { id: "B".repeat(22), name: "Lina" };
  const huge = { ...entry, size: LIMITS.fileBytes };
  const docs = Array.from({ length: 13 }, (_, i) => cleanDocument({ memberId: member.id, type: "other", files: [{ ...huge, id: i ? `${"C".repeat(20)}${String(i).padStart(2, "0")}` : entry.id }] }, { members: [member] }));
  for (const d of docs.slice(1)) session.file.blobs.set(d.files[0].id, session.file.blobs.get(entry.id));
  await assert.rejects(saveIndex(session, { version: 1, members: [member], documents: docs }), code("vaultFull"));
});

test("changing the passphrase keeps the data and locks out the old passphrase", async () => {
  const { session, file, scan } = await sampleVault();
  const before = serializeVault(file);
  await assert.rejects(changePassphrase(session, "not the passphrase", "new olive tram window"), code("wrongPassphrase"));
  await assert.rejects(changePassphrase(session, PASS, "short"), code("shortPassphrase"));
  const changed = await changePassphrase(session, PASS, "new olive tram window");
  assert.equal(serializeVault(file), before, "the old file is not changed");
  const copy = parseVault(serializeVault(changed.file));
  await assert.rejects(openVault(copy, PASS), code("wrongPassphrase"));
  const reopened = await openVault(copy, "new olive tram window");
  assert.equal(new TextDecoder().decode(await readFile(reopened, scan.id)), "example passport scan");
  assert.equal(new TextDecoder().decode(await readFile(changed.session, scan.id)), "example passport scan");
  assert.deepEqual(await verifyVault(reopened), { documents: 3, files: 2, bytes: 1021 });
});

test("a passphrase change rotates the data key and re-encrypts every part", async () => {
  const { session, file } = await sampleVault();
  const changed = await changePassphrase(session, PASS, "new olive tram window");
  assert.notEqual(changed.file.keyId, file.keyId);
  assert.equal(changed.file.revision, file.revision + 1);
  for (const [id, blob] of file.blobs) assert.notDeepEqual(changed.file.blobs.get(id).data, blob.data, id);
  assert.notDeepEqual(changed.file.index.data, file.index.data);
});

test("review A: an old header (old passphrase) cannot open data written after a passphrase change", async () => {
  const P1 = "old passphrase leaked";
  const P2 = "brand new passphrase!";
  const { file, session } = await createVault(P1);
  const backup1 = JSON.parse(serializeVault(file)); // an attacker keeps this and knows P1
  const changed = await changePassphrase(session, P1, P2);
  await saveIndex(changed.session, { ...changed.session.index, members: [{ id: "M".repeat(22), name: "Added after rotation" }] });
  const backup2 = JSON.parse(serializeVault(changed.file));
  for (const header of [{ kdf: backup1.kdf, key: backup1.key }, { kdf: backup1.kdf, key: backup1.key, keyId: backup1.keyId }]) {
    const spliced = { ...backup2, ...header };
    await assert.rejects(openVault(parseVault(JSON.stringify(spliced)), P1));
  }
  // The old backup itself still opens with P1, with only its old contents.
  const old = await openVault(parseVault(JSON.stringify(backup1)), P1);
  assert.equal(old.index.members.length, 0);
});

test("every save is a new revision, bound to the index", async () => {
  const { session, file } = await sampleVault();
  const r = file.revision;
  await saveIndex(session, session.index);
  assert.equal(file.revision, r + 1);
});

test("the session key cannot be exported", async () => {
  const { session } = await createVault(PASS);
  assert.equal(session.dek.extractable, false);
  await assert.rejects(globalThis.crypto.subtle.exportKey("raw", session.dek));
});

test("the passphrase key can only wrap keys, and iteration counts are bounded", async () => {
  const salt = new Uint8Array(16);
  const kek = await deriveKek(PASS, salt, MIN_ITERATIONS);
  assert.deepEqual([...kek.usages].sort(), ["unwrapKey", "wrapKey"]);
  assert.equal(kek.extractable, false);
  await assert.rejects(deriveKek(PASS, salt, MIN_ITERATIONS - 1), RangeError);
  await assert.rejects(deriveKek(PASS, salt, MAX_ITERATIONS + 1), RangeError);
  assert.equal(MAX_ITERATIONS, 2_000_000);
  await assert.rejects(deriveKek(PASS, salt, 600000.5), RangeError);
});

test("seal and open: the context (additional data) must match", async () => {
  const key = await newDataKey();
  const sealed = await seal(key, utf8("hello"), utf8("a"));
  assert.equal(new TextDecoder().decode(await open(key, sealed, utf8("a"))), "hello");
  await assert.rejects(open(key, sealed, utf8("b")));
});
