import assert from "node:assert/strict";
import test from "node:test";
import { firstAvailableMonth, formatDateLabel, ledgerToday, millisecondsUntilLedgerTomorrow, monthDates, monthIndex, monthLabel, rangeDates, transactionDateBounds } from "../src/transaction-calendar.ts";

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

test("month navigation starts at the earliest recorded month or the current month", () => {
  const today = new Date(2026, 11, 22);
  assert.equal(firstAvailableMonth(today, ["2026-09-10", "2025-03-01"]), monthIndex(new Date(2025, 2, 1)));
  assert.equal(firstAvailableMonth(today, []), monthIndex(today));
  assert.equal(firstAvailableMonth(today, ["2027-01-01"]), monthIndex(today));
  assert.equal(monthLabel(monthIndex(today)), "December 2026");
  assert.equal(monthLabel(monthIndex(new Date(2027, 0, 1)) - 1), "December 2026");
});

test("date ranges return only distinct transaction dates within the bounds", () => {
  const today = new Date(2026, 11, 22);
  const dates = ["2026-11-29", "2026-12-02", "2026-12-02", "2026-12-23", "1900-01-01"];
  assert.deepEqual(rangeDates("2026-11-29", "2026-12-02", today, dates), ["2026-12-02", "2026-11-29"]);
  assert.deepEqual(rangeDates("0001-01-01", "", today, dates), ["2026-12-02", "2026-11-29", "1900-01-01"]);
  assert.deepEqual(rangeDates("2026-12-22", "2026-12-01", today, dates), []);
  assert.deepEqual(rangeDates("", "", today, []), []);
});

test("date filter bounds use the earliest and latest recorded dates", () => {
  assert.equal(transactionDateBounds([]), null);
  assert.deepEqual(transactionDateBounds(["2026-03-10"]), { min: "2026-03-10", max: "2026-03-10" });
  assert.deepEqual(transactionDateBounds(["2026-11-29", "2024-01-02", "2026-12-02", "2024-01-02"]),
    { min: "2024-01-02", max: "2026-12-02" });
});

test("ledger day follows Manila midnight regardless of the browser timezone", () => {
  const before = new Date("2026-12-23T15:59:59.000Z");
  const after = new Date("2026-12-23T16:00:00.000Z");
  assert.equal(monthDates(monthIndex(ledgerToday(before)), ledgerToday(before))[0], "2026-12-23");
  assert.equal(monthDates(monthIndex(ledgerToday(after)), ledgerToday(after))[0], "2026-12-24");
  assert.equal(millisecondsUntilLedgerTomorrow(before), 1000);
  assert.equal(millisecondsUntilLedgerTomorrow(after), 86_400_000);
});

test("historical years below 100 are formatted as their actual years", () => {
  const dates = monthDates(1 * 12 + 1, new Date(2026, 11, 22));
  assert.equal(dates[0], "0001-02-28");
  assert.match(formatDateLabel("0001-02-28"), /FEBRUARY 28, 1$/);
});
