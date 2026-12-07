// Calendar days as "YYYY-MM-DD" in local time, and date arithmetic via UTC midnight
// to stay immune to DST transitions.

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The local calendar day `now` falls on, "YYYY-MM-DD". */
export function localDate(now: number = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A "YYYY-MM-DD" date as whole days since 1970-01-01. Null if it is not one. */
export function dayNumber(date: string): number | null {
  if (!DATE_RE.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(ms) ? null : Math.round(ms / DAY_MS);
}

function fromDayNumber(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

/** The date `n` days after `date` (before, when negative). Returns `date` unchanged if unparseable. */
export function addDays(date: string, n: number): string {
  const d = dayNumber(date);
  return d === null ? date : fromDayNumber(d + n);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. Null if either is not a date. */
export function daysBetween(from: string, to: string): number | null {
  const a = dayNumber(from);
  const b = dayNumber(to);
  return a === null || b === null ? null : b - a;
}

/** ISO weekday of a date: Monday 1 … Sunday 7. 0 when unparseable. */
export function isoWeekday(date: string): number {
  const d = dayNumber(date);
  if (d === null) return 0;
  return ((((d + 3) % 7) + 7) % 7) + 1;
}
