// What the vault holds once it is open: people, documents and the list of their files.
// Everything typed by the user goes through these checks before it is encrypted.

import { VaultError } from "./errors.js";
import { ID_PATTERN, newId } from "./encoding.js";

/** Document types and how many days before expiry to remind by default (null: no expiry). */
export const TYPES = {
  nationalId: 90,
  passport: 180,
  residency: 60,
  workPermit: 60,
  drivingLicence: 30,
  vehicle: 30,
  insurance: 30,
  school: 30,
  vaccination: 30,
  birthCertificate: null,
  familyBook: null,
  other: 30,
};

export const LIMITS = {
  members: 200,
  documents: 5000,
  filesPerDocument: 20,
  fileBytes: 20 * 1024 * 1024,
  totalBytes: 250 * 1024 * 1024,
  maxRemindDays: 730,
};

const TEXT = { name: 80, title: 120, number: 60, issuer: 80, notes: 2000, fileName: 200, mime: 100 };
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/; // tab and new line are allowed in notes only
const ONE_LINE = /[\u0000-\u001f\u007f\u2028\u2029]/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const fail = (field) => {
  throw new VaultError("invalidField", { field });
};

/** True for a real calendar date written as YYYY-MM-DD. */
export function isDate(text) {
  const m = DATE.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && y <= 2200 && date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function line(value, field, max, required = false) {
  const text = String(value ?? "").trim();
  if ((required && !text) || text.length > max || ONE_LINE.test(text)) fail(field);
  return text;
}

function block(value, field, max) {
  const text = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (text.length > max || CONTROL.test(text)) fail(field);
  return text;
}

function day(value, field) {
  const text = String(value ?? "").trim();
  if (text && !isDate(text)) fail(field);
  return text;
}

export const emptyIndex = () => ({ version: 1, members: [], documents: [] });

export function cleanMember(input) {
  return { id: ID_PATTERN.test(input?.id) ? input.id : newId(), name: line(input?.name, "name", TEXT.name, true) };
}

// Control and direction-changing characters: a file name such as "photo\u202Egpj.exe" would show as "photoexe.jpg".
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** Text from a file name or type, with hidden characters removed and the length capped. */
export const plainText = (value, max) => String(value ?? "").replace(HIDDEN, "").trim().slice(0, max).trim();

export function cleanFile(input) {
  if (!ID_PATTERN.test(input?.id)) fail("file");
  const size = input.size;
  if (!Number.isInteger(size) || size < 0 || size > LIMITS.fileBytes) fail("file");
  return {
    id: input.id,
    name: plainText(input.name, TEXT.fileName) || "file",
    mime: plainText(input.mime, TEXT.mime).toLowerCase(),
    size,
  };
}

/** A document as typed in the form, checked against the people that exist. */
export function cleanDocument(input, index) {
  if (!index.members.some((m) => m.id === input?.memberId)) fail("memberId");
  if (!Object.hasOwn(TYPES, input.type)) fail("type");
  const remind = input.remindDays === "" || input.remindDays == null ? TYPES[input.type] ?? 0 : Number(input.remindDays);
  if (!Number.isInteger(remind) || remind < 0 || remind > LIMITS.maxRemindDays) fail("remindDays");
  const doc = {
    id: ID_PATTERN.test(input.id) ? input.id : newId(),
    memberId: input.memberId,
    type: input.type,
    title: line(input.title, "title", TEXT.title),
    number: line(input.number, "number", TEXT.number),
    issuer: line(input.issuer, "issuer", TEXT.issuer),
    issued: day(input.issued, "issued"),
    expires: day(input.expires, "expires"),
    remindDays: remind,
    notes: block(input.notes, "notes", TEXT.notes),
    files: (Array.isArray(input.files) ? input.files : []).map(cleanFile),
  };
  if (doc.files.length > LIMITS.filesPerDocument) fail("files");
  if (doc.issued && doc.expires && doc.issued > doc.expires) fail("expires");
  return doc;
}

/** Checks a whole index after it is decrypted. Returns a clean copy or throws. */
export function cleanIndex(input) {
  if (!input || typeof input !== "object" || input.version !== 1) throw new VaultError("damaged");
  if (!Array.isArray(input.members) || !Array.isArray(input.documents)) throw new VaultError("damaged");
  if (input.members.length > LIMITS.members || input.documents.length > LIMITS.documents) throw new VaultError("damaged");
  try {
    const index = { version: 1, members: [], documents: [] };
    const seen = new Set();
    for (const m of input.members) {
      if (!ID_PATTERN.test(m?.id) || seen.has(m.id)) fail("id");
      seen.add(m.id);
      index.members.push(cleanMember(m));
    }
    for (const d of input.documents) {
      if (!ID_PATTERN.test(d?.id) || seen.has(d.id)) fail("id");
      seen.add(d.id);
      const doc = cleanDocument(d, index);
      for (const f of doc.files) {
        if (seen.has(f.id)) fail("id");
        seen.add(f.id);
      }
      index.documents.push(doc);
    }
    return index;
  } catch (error) {
    if (error instanceof VaultError) throw new VaultError("damaged");
    throw error;
  }
}

export const fileIds = (index) => index.documents.flatMap((d) => d.files.map((f) => f.id));
export const totalSize = (index) => index.documents.reduce((n, d) => n + d.files.reduce((s, f) => s + f.size, 0), 0);
