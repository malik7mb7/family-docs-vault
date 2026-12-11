// Thin wrappers around Web Crypto (crypto.subtle). No primitive is written here:
// key derivation is PBKDF2-HMAC-SHA256 and encryption is AES-256-GCM, both from the platform.
// Works in current browsers and in Node.js 22+, where `globalThis.crypto` is Web Crypto.

const subtle = globalThis.crypto?.subtle;
const encoder = new TextEncoder();

export const IV_BYTES = 12; // 96 bits, as recommended for AES-GCM
export const SALT_BYTES = 16;
export const KEY_BYTES = 32; // AES-256
export const TAG_BYTES = 16; // 128-bit tag, the Web Crypto default
export const ITERATIONS = 600_000; // OWASP figure for PBKDF2-HMAC-SHA256
// Limits for files we read. The upper one keeps a crafted file from freezing the page.
export const MIN_ITERATIONS = 100_000;
export const MAX_ITERATIONS = 2_000_000;

export function hasWebCrypto() {
  return Boolean(subtle && globalThis.crypto.getRandomValues);
}

export function randomBytes(length) {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

/**
 * The same passphrase typed on two keyboards can produce different code points
 * (for example composed and decomposed letters). NFC makes them equal. Spaces are kept.
 */
export function passphraseBytes(passphrase) {
  return encoder.encode(String(passphrase).normalize("NFC"));
}

/** The key-encryption key (KEK) from a passphrase. It can only wrap and unwrap keys. */
export async function deriveKek(passphrase, salt, iterations) {
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new RangeError("iterations out of range");
  }
  const base = await subtle.importKey("raw", passphraseBytes(passphrase), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base,
    { name: "AES-GCM", length: KEY_BYTES * 8 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}

/** A new random data key (DEK). Extractable only so that it can be wrapped once. */
export function newDataKey() {
  return subtle.generateKey({ name: "AES-GCM", length: KEY_BYTES * 8 }, true, ["encrypt", "decrypt"]);
}

export async function wrapDataKey(dek, kek, aad) {
  const iv = randomBytes(IV_BYTES);
  const data = new Uint8Array(await subtle.wrapKey("raw", dek, kek, { name: "AES-GCM", iv, additionalData: aad }));
  return { iv, data };
}

/** Throws if the KEK is wrong or the wrapped key or its context was changed. */
export function unwrapDataKey({ iv, data }, kek, aad, extractable = false) {
  return subtle.unwrapKey(
    "raw",
    data,
    kek,
    { name: "AES-GCM", iv, additionalData: aad },
    { name: "AES-GCM", length: KEY_BYTES * 8 },
    extractable,
    ["encrypt", "decrypt"],
  );
}

/** Encrypts with a fresh random IV every time. */
export async function seal(key, plain, aad) {
  const iv = randomBytes(IV_BYTES);
  const data = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, plain));
  return { iv, data };
}

/** Throws if anything in the ciphertext, the IV or the context was changed. */
export async function open(key, { iv, data }, aad) {
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, key, data));
}

export const utf8 = (text) => encoder.encode(text);
