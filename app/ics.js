// A calendar file (iCalendar, RFC 5545) with one all-day event per expiry date and an
// alarm on the reminder date. Some calendar apps drop alarms when they import a file, so
// the reminder date also gets an all-day event of its own ("Renew ..."). The file is NOT encrypted, so it holds as little as
// possible: the document type, the person's first name and the date.

import { translate } from "./i18n.js";
import { addDays } from "./reminders.js";
import { isDate } from "./model.js";

const encoder = new TextEncoder();

/** RFC 5545 3.3.11: escape backslash, semicolon, comma and new lines. */
export const escapeText = (text) => String(text).replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");

/** RFC 5545 3.1: lines longer than 75 octets are folded, never inside a UTF-8 character. */
export function foldLine(line) {
  const out = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = out.length ? 74 : 75; // continuation lines start with one space
    if (size + bytes > limit) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  out.push(current);
  return out.join("\r\n ");
}

const compact = (iso) => iso.replaceAll("-", "");
const stamp = (now) => now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** First word of a name, so that the unencrypted file says as little as possible. */
export const firstName = (name) => String(name).trim().split(/\s+/)[0] ?? "";

/**
 * At 09:00 on the reminder day. The event starts at 00:00 on the expiry day, so
 * "n days before at 09:00" is n-1 days and 15 hours before the start.
 */
export const trigger = (days) => (days > 0 ? `-P${days - 1}DT15H` : "PT9H");

export function buildIcs(index, { lang = "en", now = new Date() } = {}) {
  const people = new Map(index.members.map((m) => [m.id, m.name]));
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//malik7mb7//family-docs-vault//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  let count = 0;
  for (const doc of index.documents) {
    if (!doc.expires || !isDate(doc.expires)) continue;
    const params = { type: translate(lang, `type_${doc.type}`), name: firstName(people.get(doc.memberId) ?? ""), date: doc.expires };
    // The isolation marks of translate() are fine on screen but noise in a calendar.
    const text = (key) => translate(lang, key, params).replace(/[\u2068\u2069]/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${doc.id}@family-docs-vault`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${compact(doc.expires)}`,
      `DTEND;VALUE=DATE:${compact(addDays(doc.expires, 1))}`,
      `SUMMARY:${escapeText(text("calendarEvent"))}`,
      "TRANSP:TRANSPARENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `TRIGGER;RELATED=START:${trigger(doc.remindDays)}`,
      `DESCRIPTION:${escapeText(text("calendarAlarm"))}`,
      "END:VALARM",
      "END:VEVENT",
    );
    if (doc.remindDays > 0) {
      const day = addDays(doc.expires, -doc.remindDays);
      lines.push(
        "BEGIN:VEVENT",
        `UID:${doc.id}-reminder@family-docs-vault`,
        `DTSTAMP:${stamp(now)}`,
        `DTSTART;VALUE=DATE:${compact(day)}`,
        `DTEND;VALUE=DATE:${compact(addDays(day, 1))}`,
        `SUMMARY:${escapeText(text("calendarReminder"))}`,
        "TRANSP:TRANSPARENT",
        "END:VEVENT",
      );
    }
    count++;
  }
  lines.push("END:VCALENDAR");
  return { text: `${lines.map(foldLine).join("\r\n")}\r\n`, count };
}
