// Calendar arithmetic on ISO dates (YYYY-MM-DD), in UTC so no time zone shifts a day.

function parse(iso: string): { year: number; month: number; day: number } {
  const [year, month, day] = iso.split("-").map(Number);
  return { year, month: month - 1, day };
}

function format(date: Date): string {
  return date.toISOString().slice(0, 10); // format: YYYY-MM-DD prefix
}

// Same day n months later (n may be negative); a day past the target month's end clamps to its last day.
export function addMonths(iso: string, months: number): string {
  const { year, month, day } = parse(iso);
  const lastDay = new Date(Date.UTC(year, month + months + 1, 0)).getUTCDate();
  return format(new Date(Date.UTC(year, month + months, Math.min(day, lastDay))));
}

export function addDays(iso: string, days: number): string {
  const { year, month, day } = parse(iso);
  return format(new Date(Date.UTC(year, month, day + days)));
}

// Last day of the month holding iso.
export function monthEnd(iso: string): string {
  const { year, month } = parse(iso);
  return format(new Date(Date.UTC(year, month + 1, 0)));
}
