// Shared calendar-date helpers. Dates in this app are local 'YYYY-MM-DD'
// strings; never derive one with toISOString(), which shifts to UTC and can
// land on the neighbouring day around midnight.

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * True only for a real calendar date in 'YYYY-MM-DD' form. A regex alone
 * accepts '2026-02-30', and `new Date('2026-02-30T12:00:00')` silently rolls
 * over to 2 March instead of being invalid, so the components must
 * round-trip.
 */
export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/** 'YYYY-MM-DD' from a Date's local components. */
export function toLocalDateString(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Shift a 'YYYY-MM-DD' date by whole days. The arithmetic is done on the
 * components in UTC, so DST transitions cannot move the result.
 */
export function addDaysToDateString(date: string, days: number): string {
  const match = DATE_RE.exec(date);
  if (!match) throw new RangeError(`Invalid date: ${date}`);
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

const MONTH_RE = /^(\d{4})-(\d{2})$/;

/** True only for a real 'YYYY-MM' month (01-12) in a plausible year range. */
export function isValidMonthString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = MONTH_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return year >= 2000 && year <= 2100 && month >= 1 && month <= 12;
}
