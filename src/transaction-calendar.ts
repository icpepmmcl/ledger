const ledgerDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

export const EARLIEST_LEDGER_DATE = "2026-08-01";

function calendarDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setHours(12, 0, 0, 0);
  date.setFullYear(year, month, day);
  return date;
}

export function ledgerToday(now: Date = new Date()): Date {
  const parts = ledgerDateFormatter.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((entry) => entry.type === type);
    if (!part) throw new Error(`Could not determine the ledger ${type}.`);
    return Number(part.value);
  };
  return calendarDate(value("year"), value("month") - 1, value("day"));
}

export function parseLedgerDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  return calendarDate(year, month - 1, day);
}

export function millisecondsUntilLedgerTomorrow(now: Date): number {
  // Asia/Manila currently observes UTC+08:00 year-round.
  const manilaOffset = 8 * 60 * 60 * 1000;
  const day = 24 * 60 * 60 * 1000;
  return day - ((now.getTime() + manilaOffset) % day);
}

export function monthIndex(date: Date): number {
  return date.getFullYear() * 12 + date.getMonth();
}

export function firstAvailableMonth(today: Date, dates: readonly string[]): number {
  return dates.reduce((first, date) => {
    const [year, month] = date.split("-").map(Number);
    return Math.min(first, year * 12 + month - 1);
  }, monthIndex(today));
}

export function transactionDateBounds(dates: readonly string[]): { min: string; max: string } | null {
  if (dates.length === 0) return null;
  return dates.reduce((bounds, date) => ({
    min: date < bounds.min ? date : bounds.min,
    max: date > bounds.max ? date : bounds.max,
  }), { min: dates[0], max: dates[0] });
}

export function monthDates(month: number, today: Date): string[] {
  const year = Math.floor(month / 12);
  const monthOfYear = month % 12;
  const lastDay = month === monthIndex(today)
    ? today.getDate()
    : calendarDate(year, monthOfYear + 1, 0).getDate();

  return Array.from({ length: lastDay }, (_, index) => {
    const day = lastDay - index;
    return `${String(year).padStart(4, "0")}-${String(monthOfYear + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  });
}

export function monthLabel(month: number): string {
  return calendarDate(Math.floor(month / 12), month % 12, 1)
    .toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function longDate(dateStr: string): string {
  return parseLedgerDate(dateStr)
    .toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

export function formatDateLabel(dateStr: string): string {
  return longDate(dateStr).toUpperCase();
}

export function rangeDates(from: string, to: string, today: Date, transactionDates: readonly string[]): string[] {
  const todayKey = monthDates(monthIndex(today), today)[0];
  return [...new Set(transactionDates)].filter((date) =>
    date <= todayKey && (!from || date >= from) && (!to || date <= to),
  ).sort().reverse();
}
