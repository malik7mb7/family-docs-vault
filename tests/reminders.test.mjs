import { test } from "node:test";
import assert from "node:assert/strict";
import { daysBetween, addDays, statusOf, upcoming, summary, todayIso } from "../app/reminders.js";

test("days between calendar dates, across month, year, leap day and DST changes", () => {
  assert.equal(daysBetween("2026-12-11", "2026-12-11"), 0);
  assert.equal(daysBetween("2026-12-11", "2027-01-01"), 21);
  assert.equal(daysBetween("2028-02-28", "2028-03-01"), 2);
  assert.equal(daysBetween("2027-03-27", "2027-03-28"), 1); // a common DST change weekend
  assert.equal(daysBetween("2027-10-30", "2027-10-31"), 1);
  assert.equal(daysBetween("2027-01-01", "2026-12-31"), -1);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
});

test("today is the device's calendar day", () => {
  assert.equal(todayIso(new Date(2026, 11, 11, 23, 59)), "2026-12-11");
  assert.equal(todayIso(new Date(2027, 0, 1, 0, 0)), "2027-01-01");
});

test("status boundaries", () => {
  const doc = { expires: "2027-01-10", remindDays: 30 };
  assert.deepEqual(statusOf(doc, "2027-01-11"), { state: "expired", days: -1 });
  assert.deepEqual(statusOf(doc, "2027-01-10"), { state: "soon", days: 0 });
  assert.deepEqual(statusOf(doc, "2026-12-11"), { state: "soon", days: 30 });
  assert.deepEqual(statusOf(doc, "2026-12-10"), { state: "ok", days: 31 });
  assert.deepEqual(statusOf({ expires: "", remindDays: 0 }, "2026-12-11"), { state: "none", days: null });
  assert.deepEqual(statusOf({ expires: "2026-12-11", remindDays: 0 }, "2026-12-11"), { state: "soon", days: 0 });
});

test("coming up: expired first, then the nearest, with the person's name", () => {
  const index = {
    members: [{ id: "a", name: "Sara" }, { id: "b", name: "Omar" }],
    documents: [
      { id: "1", memberId: "a", expires: "2027-05-01", remindDays: 180 },
      { id: "2", memberId: "b", expires: "2026-11-01", remindDays: 30 },
      { id: "3", memberId: "a", expires: "2030-01-01", remindDays: 30 },
      { id: "4", memberId: "b", expires: "", remindDays: 0 },
      { id: "5", memberId: "a", expires: "2026-12-20", remindDays: 30 },
    ],
  };
  const list = upcoming(index, "2026-12-11");
  assert.deepEqual(list.map((x) => [x.doc.id, x.state, x.days, x.person]), [
    ["2", "expired", -40, "Omar"],
    ["5", "soon", 9, "Sara"],
    ["1", "soon", 141, "Sara"],
  ]);
  assert.deepEqual(summary(index, "2026-12-11"), { expired: 1, soon: 2, ok: 1, none: 1 });
});
