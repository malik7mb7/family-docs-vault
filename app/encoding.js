// Base64 for the backup file and base64url for ids. Strict: anything that is not
// exactly what we write is refused, so a damaged file fails early and clearly.

const CHUNK = 0x8000;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

/** Returns null for anything that is not canonical base64. */
export function fromBase64(text) {
  if (typeof text !== "string" || !BASE64.test(text)) return null;
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // Reject non-canonical padding bits (two strings must not decode to the same bytes).
  return toBase64(bytes) === text ? bytes : null;
}

export const toBase64Url = (bytes) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A random id: 16 bytes, 22 characters of base64url. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const newId = () => toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(16)));
