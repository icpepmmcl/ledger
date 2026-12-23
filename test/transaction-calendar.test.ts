import assert from "node:assert/strict";
import test from "node:test";
import { firstAvailableMonth, monthDates, monthIndex, monthLabel, rangeDates } from "../src/transaction-calendar.ts";

test("current month stops at today and runs newest first", () => {
  const today = new Date(2026, 11, 22);
  const dates = monthDates(monthIndex(today), today);
  assert.equal(dates.length, 22);
  assert.equal(dates[0], "2026-12-22");
  assert.equal(dates.at(-1), "2026-12-01");
});

test("past months include every day, including leap day", () => {
  const today = new Date(2028, 2, 1);
  const dates = monthDates(monthIndex(new Date(2028, 1, 1)), today);
  assert.equal(dates.length, 29);
  assert.equal(dates[0], "2028-02-29");
  assert.equal(dates.at(-1), "2028-02-01");
});

test("month navigation bounds start at August 2026 and use the current month", () => {
  const today = new Date(2026, 11, 22);
  assert.equal(firstAvailableMonth(today), monthIndex(new Date(2026, 7, 1)));
  assert.equal(monthLabel(monthIndex(today)), "December 2026");
  assert.equal(monthLabel(monthIndex(new Date(2027, 0, 1)) - 1), "December 2026");
  assert.equal(firstAvailableMonth(new Date(2026, 6, 1)), monthIndex(new Date(2026, 6, 1)));
});

test("date ranges span months and override the pagination bounds", () => {
  const today = new Date(2026, 11, 22);
  assert.deepEqual(rangeDates("2026-11-29", "2026-12-02", today), [
    "2026-12-02", "2026-12-01", "2026-11-30", "2026-11-29",
  ]);
  assert.equal(rangeDates("", "2026-08-02", today).at(-1), "2026-08-01");
  assert.equal(rangeDates("2026-12-20", "", today)[0], "2026-12-22");
  assert.deepEqual(rangeDates("2026-12-22", "2026-12-01", today), []);
  assert.deepEqual(rangeDates("2026-07-30", "2026-08-02", today), [
    "2026-08-02", "2026-08-01", "2026-07-31", "2026-07-30",
  ]);
  assert.equal(rangeDates("", "2026-07-30", today, "2026-06-15").at(-1), "2026-06-01");
});
