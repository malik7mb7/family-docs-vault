// Which documents need attention. Dates are calendar days (YYYY-MM-DD) without a time,
// so daylight saving and time zones cannot move an expiry by a day.

import { isDate } from "./model.js";

const DAY = 86_400_000;
const utc = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Today on this device's calendar, as YYYY-MM-DD. */
export function todayIso(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / DAY);

/** The day `days` after (or before, when negative) a date. */
export function addDays(iso, days) {
  const date = new Date(utc(iso) + days * DAY);
  return date.toISOString().slice(0, 10);
}

/**
 * expired: the expiry date has passed (the document is not valid on that day's end).
 * soon:    within the reminder window, including the expiry day itself.
 * ok:      later than the window.
 * none:    no expiry date.
 */
export function statusOf(doc, today) {
  if (!doc.expires || !isDate(doc.expires)) return { state: "none", days: null };
  const days = daysBetween(today, doc.expires);
  if (days < 0) return { state: "expired", days };
  if (days <= doc.remindDays) return { state: "soon", days };
  return { state: "ok", days };
}

/** Expired and soon-to-expire documents, most urgent first. */
export function upcoming(index, today) {
  const people = new Map(index.members.map((m) => [m.id, m.name]));
  return index.documents
    .map((doc) => ({ doc, person: people.get(doc.memberId) ?? "", ...statusOf(doc, today) }))
    .filter((item) => item.state === "expired" || item.state === "soon")
    .sort((a, b) => a.days - b.days || a.person.localeCompare(b.person) || a.doc.id.localeCompare(b.doc.id));
}

/** Counts for the summary line. */
export function summary(index, today) {
  const counts = { expired: 0, soon: 0, ok: 0, none: 0 };
  for (const doc of index.documents) counts[statusOf(doc, today).state]++;
  return counts;
}
