// The backup file: the encrypted vault as JSON (`.fdvault`). Nothing in it is readable
// without the passphrase except the format name, the KDF settings, the revision and
// the ids of the encrypted parts. Parsing is strict: a file that is not exactly what we
// write (no missing and no unknown keys) is refused.

import { VaultError } from "./errors.js";
import { ID_PATTERN, fromBase64, toBase64 } from "./encoding.js";
import { IV_BYTES, KEY_BYTES, MAX_ITERATIONS, MIN_ITERATIONS, SALT_BYTES, TAG_BYTES } from "./crypto.js";
import { LIMITS } from "./model.js";
import { FORMAT, VERSION, MAX_REVISION } from "./vault.js";

export const EXTENSION = ".fdvault";
// Base64 makes the files a third larger; the index and JSON add a little more.
export const MAX_BACKUP_CHARS = Math.ceil(((LIMITS.totalBytes + 16 * 1024 * 1024) * 4) / 3);
const MAX_INDEX_BYTES = 16 * 1024 * 1024;

const part = ({ iv, data }) => ({ iv: toBase64(iv), data: toBase64(data) });

export function serializeVault(file) {
  const blobs = {};
  for (const [id, blob] of file.blobs) blobs[id] = part(blob);
  return JSON.stringify({
    format: file.format,
    version: file.version,
    vaultId: file.vaultId,
    keyId: file.keyId,
    revision: file.revision,
    kdf: { ...file.kdf, salt: toBase64(file.kdf.salt) },
    key: part(file.key),
    index: part(file.index),
    blobs,
  });
}

const bad = () => {
  throw new VaultError("notBackup");
};

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const hasKeys = (value, keys) => isRecord(value) && Object.keys(value).sort().join() === [...keys].sort().join();

function bytes(text, length) {
  const value = fromBase64(text);
  if (!value || (length !== undefined && value.length !== length)) bad();
  return value;
}

function readPart(input, { exact, max }) {
  if (!hasKeys(input, ["iv", "data"])) bad();
  const data = bytes(input.data, exact);
  if (data.length < TAG_BYTES || data.length > max) bad();
  return { iv: bytes(input.iv, IV_BYTES), data };
}

const TOP = ["format", "version", "vaultId", "keyId", "revision", "kdf", "key", "index", "blobs"];

/** Text of a backup file to the in-memory vault file. Throws notBackup or unsupportedVersion. */
export function parseVault(text) {
  if (typeof text !== "string" || text.length > MAX_BACKUP_CHARS) bad();
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    bad();
  }
  if (!isRecord(input) || input.format !== FORMAT) bad();
  // The version is not authenticated: only a plain small number is ever shown back.
  if (input.version !== VERSION) {
    if (Number.isInteger(input.version) && input.version > VERSION && input.version < 1000) {
      throw new VaultError("unsupportedVersion", { version: String(input.version) });
    }
    bad();
  }
  if (!hasKeys(input, TOP)) bad();
  if (!ID_PATTERN.test(input.vaultId) || !ID_PATTERN.test(input.keyId)) bad();
  if (!Number.isInteger(input.revision) || input.revision < 1 || input.revision > MAX_REVISION) bad();
  const kdf = input.kdf;
  if (!hasKeys(kdf, ["name", "hash", "iterations", "salt"]) || kdf.name !== "PBKDF2" || kdf.hash !== "SHA-256") bad();
  if (!Number.isInteger(kdf.iterations) || kdf.iterations < MIN_ITERATIONS || kdf.iterations > MAX_ITERATIONS) bad();
  if (!isRecord(input.blobs)) bad();
  const ids = Object.keys(input.blobs);
  if (ids.length > LIMITS.documents * LIMITS.filesPerDocument) bad();
  const blobs = new Map();
  for (const id of ids) {
    if (!ID_PATTERN.test(id)) bad();
    blobs.set(id, readPart(input.blobs[id], { max: LIMITS.fileBytes + TAG_BYTES }));
  }
  return {
    format: FORMAT,
    version: VERSION,
    vaultId: input.vaultId,
    keyId: input.keyId,
    revision: input.revision,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: kdf.iterations, salt: bytes(kdf.salt, SALT_BYTES) },
    key: readPart(input.key, { exact: KEY_BYTES + TAG_BYTES, max: KEY_BYTES + TAG_BYTES }),
    index: readPart(input.index, { max: MAX_INDEX_BYTES }),
    blobs,
  };
}

/** A file name with today's date, for example family-docs-vault-2026-12-11.fdvault */
export const backupName = (today) => `${FORMAT}-${today}${EXTENSION}`;
