// Small pure helpers for the interface, kept apart from the DOM so they can be tested.

import { daysPhrase, translate } from "./i18n.js";
import { LIMITS } from "./model.js";

/** The status line of a document, for example "Expires in 12 days". */
export function statusText(lang, { state, days }, expires) {
  const t = (key, params) => translate(lang, key, params);
  if (state === "none") return t("noExpiry");
  if (state === "ok") return t("validUntil", { date: expires });
  if (days === 0) return t("expiresToday");
  if (days === 1) return t("expiresTomorrow");
  if (days === -1) return t("expiredYesterday");
  return days < 0 ? t("expiredAgo", { days: daysPhrase(lang, -days) }) : t("expiresIn", { days: daysPhrase(lang, days) });
}

/** The heading of a document: its title, or its type when it has no title. */
export const docHeading = (lang, doc) => doc.title || translate(lang, `type_${doc.type}`);

// Only these are shown inside the page. Anything else is offered as a download only.
const SHOWN = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
export const canShow = (mime) => SHOWN.has(mime);
/** The type given to a decrypted file. Unknown types become a plain download. */
export const blobType = (mime) => (canShow(mime) || mime === "application/pdf" ? mime : "application/octet-stream");

/** A safe name for a downloaded file. Arabic letters are kept. */
export function safeName(name, fallback = "file") {
  const base = String(name)
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "_")
    .replace(/^[.\s]+/, "")
    .trim()
    .slice(0, 120);
  return base || fallback;
}

/** True when the vault has been idle for `limit` ms, or the clock went backwards. */
export const idleExpired = (lastActivity, now, limit) => now - lastActivity >= limit || now < lastActivity;

export function formatSize(bytes, lang = "en") {
  const units = lang === "ar" ? ["بايت", "ك.ب", "م.ب"] : ["B", "KB", "MB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit ? value.toFixed(1) : value} ${units[unit]}`;
}

/** The first chosen file over the size limit, or null. Checked before any file is added. */
export function firstTooLarge(files, max = LIMITS.fileBytes) {
  return [...files].find((f) => f.size > max) ?? null;
}
