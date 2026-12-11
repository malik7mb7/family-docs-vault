// The encrypted vault.
//
//   passphrase --PBKDF2-SHA256--> KEK --AES-GCM wrap--> DEK (random, 256-bit)
//   DEK --AES-GCM--> index (people and documents, as JSON)
//   DEK --AES-GCM--> each attached file, separately
//
// Every encrypted part has additional authenticated data that names the format, the
// vault, the data key (keyId) and the part; the index also names its revision. So a
// part cannot be moved to another place, another vault, or mixed with parts made
// under another data key. A new passphrase always comes with a new data key.
// There is no other way in: no reset, no recovery key.

import { VaultError } from "./errors.js";
import { newId, toBase64 } from "./encoding.js";
import { ITERATIONS, SALT_BYTES, deriveKek, newDataKey, open, randomBytes, seal, unwrapDataKey, utf8, wrapDataKey } from "./crypto.js";
import { LIMITS, cleanFile, cleanIndex, emptyIndex, fileIds, totalSize } from "./model.js";

export const FORMAT = "family-docs-vault";
export const VERSION = 1;
export const MIN_PASSPHRASE = 12;
export const MAX_REVISION = Number.MAX_SAFE_INTEGER;

const context = (file, part, id = "") => {
  const base = `${FORMAT}/${VERSION}/${part}/${file.vaultId}/${file.keyId}`;
  if (part === "key") return utf8(`${base}/${file.kdf.name}/${file.kdf.hash}/${file.kdf.iterations}/${toBase64(file.kdf.salt)}`);
  if (part === "index") return utf8(`${base}/${file.revision}`);
  return utf8(`${base}/${id}`);
};

/** Length in characters as a person counts them, after NFC. */
export const passphraseLength = (text) => [...String(text).normalize("NFC")].length;

function checkNew(passphrase) {
  if (passphraseLength(passphrase) < MIN_PASSPHRASE) throw new VaultError("shortPassphrase", { min: MIN_PASSPHRASE });
}

const sealIndex = (file, dek, index) => seal(dek, utf8(JSON.stringify(index)), context(file, "index"));

/** A new KDF salt, a new data key wrapped by the passphrase, for the given draft file. */
async function newKey(draft, passphrase, iterations) {
  draft.keyId = newId();
  draft.kdf = { name: "PBKDF2", hash: "SHA-256", iterations, salt: randomBytes(SALT_BYTES) };
  const kek = await deriveKek(passphrase, draft.kdf.salt, iterations);
  draft.key = await wrapDataKey(await newDataKey(), kek, context(draft, "key"));
  // The session keeps a copy that cannot be exported; the extractable one is dropped here.
  return unwrapDataKey(draft.key, kek, context(draft, "key"));
}

/** A new, empty vault. Returns the file to store and an open session. */
export async function createVault(passphrase, { iterations = ITERATIONS } = {}) {
  checkNew(passphrase);
  const file = { format: FORMAT, version: VERSION, vaultId: newId(), keyId: "", revision: 1, kdf: null, key: null, index: null, blobs: new Map() };
  const dek = await newKey(file, passphrase, iterations);
  const index = emptyIndex();
  file.index = await sealIndex(file, dek, index);
  return { file, session: { file, dek, index, dropped: [] } };
}

async function unlockKey(file, passphrase) {
  let kek;
  try {
    kek = await deriveKek(passphrase, file.kdf.salt, file.kdf.iterations);
  } catch {
    throw new VaultError("damaged");
  }
  try {
    return await unwrapDataKey(file.key, kek, context(file, "key"));
  } catch {
    // AES-GCM cannot tell a wrong passphrase from a changed header: both fail the tag.
    throw new VaultError("wrongPassphrase");
  }
}

/**
 * Opens a vault. Throws wrongPassphrase, or damaged when the key is right but data was changed.
 * Stored files that the index does not list are left out of memory and named in `dropped`;
 * storage may delete them only if nothing changed since this copy was read.
 */
export async function openVault(file, passphrase) {
  const dek = await unlockKey(file, passphrase);
  let index;
  try {
    index = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await open(dek, file.index, context(file, "index"))));
  } catch {
    throw new VaultError("damaged");
  }
  const clean = cleanIndex(index);
  const listed = new Set(fileIds(clean));
  const dropped = [...file.blobs.keys()].filter((id) => !listed.has(id));
  for (const id of dropped) file.blobs.delete(id);
  return { file, dek, index: clean, dropped };
}

/**
 * Encrypts a new index as the next revision and drops files that it no longer lists.
 * Files in `keep` (added to a form that is not saved yet) stay in memory.
 * Returns the dropped ids, so that storage can delete them too.
 */
export async function saveIndex(session, next, { keep = [] } = {}) {
  const index = cleanIndex(JSON.parse(JSON.stringify(next)));
  const file = session.file;
  for (const id of fileIds(index)) if (!file.blobs.has(id)) throw new VaultError("missingFile");
  if (totalSize(index) > LIMITS.totalBytes) throw new VaultError("vaultFull", { max: LIMITS.totalBytes / 1024 / 1024 });
  if (file.revision >= MAX_REVISION) throw new VaultError("damaged");
  const revision = file.revision + 1;
  const sealed = await sealIndex({ ...file, revision }, session.dek, index);
  const listed = new Set([...fileIds(index), ...keep]);
  const removed = [...file.blobs.keys()].filter((id) => !listed.has(id));
  file.revision = revision;
  file.index = sealed;
  for (const id of removed) file.blobs.delete(id);
  session.index = index;
  return { removed };
}

/** Encrypts a file and keeps it until the index that lists it is saved. */
export async function addFile(session, bytes, { name, mime = "" }) {
  if (bytes.length > LIMITS.fileBytes) throw new VaultError("fileTooLarge", { name, max: LIMITS.fileBytes / 1024 / 1024 });
  const id = newId();
  const entry = cleanFile({ id, name, mime, size: bytes.length });
  session.file.blobs.set(id, await seal(session.dek, bytes, context(session.file, "blob", id)));
  return entry;
}

export async function readFile(session, id) {
  const blob = session.file.blobs.get(id);
  if (!blob) throw new VaultError("missingFile");
  try {
    return await open(session.dek, blob, context(session.file, "blob", id));
  } catch {
    throw new VaultError("damaged");
  }
}

/** Decrypts every listed file. Used before a backup replaces the vault on this device. */
export async function verifyVault(session) {
  let bytes = 0;
  for (const doc of session.index.documents) {
    for (const f of doc.files) {
      const plain = await readFile(session, f.id);
      if (plain.length !== f.size) throw new VaultError("damaged");
      bytes += plain.length;
    }
  }
  return { documents: session.index.documents.length, files: fileIds(session.index).length, bytes };
}

/**
 * New passphrase AND new data key: the index and every file are encrypted again.
 * Old copies (backups, another tab) stay readable with the old passphrase, but
 * nothing made from now on can be opened with it, and parts of the two never mix.
 * The current passphrase is asked again, so an unlocked, unattended screen is not enough.
 * Returns a new file and session; the old ones are not changed.
 */
export async function changePassphrase(session, current, next, { iterations = ITERATIONS } = {}) {
  checkNew(next);
  const old = session.file;
  await unlockKey(old, current);
  if (old.revision >= MAX_REVISION) throw new VaultError("damaged");
  const file = { ...old, revision: old.revision + 1, blobs: new Map() };
  const dek = await newKey(file, next, iterations);
  // Files of an open, unsaved form are carried over too.
  for (const id of old.blobs.keys()) {
    file.blobs.set(id, await seal(dek, await readFile(session, id), context(file, "blob", id)));
  }
  file.index = await sealIndex(file, dek, session.index);
  return { file, session: { file, dek, index: session.index, dropped: [] } };
}
