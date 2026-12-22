const FIRST_MONTH = 2026 * 12 + 7;

export function monthIndex(date: Date): number {
  return date.getFullYear() * 12 + date.getMonth();
}

export function firstAvailableMonth(today: Date): number {
  return Math.min(FIRST_MONTH, monthIndex(today));
}

export function monthDates(month: number, today: Date): string[] {
  const year = Math.floor(month / 12);
  const monthOfYear = month % 12;
  const lastDay = month === monthIndex(today)
    ? today.getDate()
    : new Date(year, monthOfYear + 1, 0).getDate();

  return Array.from({ length: lastDay }, (_, index) => {
    const day = lastDay - index;
    return `${year}-${String(monthOfYear + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  });
}

export function monthLabel(month: number): string {
  return new Date(Math.floor(month / 12), month % 12, 1)
    .toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function formatDateLabel(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day)
    .toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
    .toUpperCase();
}

export function rangeDates(from: string, to: string, today: Date, earliestTransaction = ""): string[] {
  const firstMonth = [from, to, earliestTransaction].filter(Boolean).reduce((first, date) => {
    const [year, month] = date.split("-").map(Number);
    return Math.min(first, year * 12 + month - 1);
  }, firstAvailableMonth(today));
  const currentMonth = monthIndex(today);
  const dates: string[] = [];
  for (let month = currentMonth; month >= firstMonth; month -= 1) {
    dates.push(...monthDates(month, today).filter((date) =>
      (!from || date >= from) && (!to || date <= to),
    ));
  }
  return dates;
}
