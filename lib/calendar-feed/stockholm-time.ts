// Europe/Stockholm wall-clock time <-> UTC instants for the ICS feed (Calendar Connect 2.2).
// Pure and independent of the process time zone: offsets come from Intl.DateTimeFormat,
// so no tz database dependency is added.
//
// DST rules applied to local times that do not map to exactly one instant:
// - spring gap (02:00–02:59 on the last Sunday of March does not exist): the time is
//   shifted forward by the length of the gap, so 02:30 becomes 03:30 CEST;
// - autumn overlap (02:00–02:59 on the last Sunday of October happens twice): the first,
//   summer-time instance is used.

export const FEED_TIME_ZONE = 'Europe/Stockholm';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: FEED_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

function localParts(utcMs: number): LocalParts {
  const out: Record<string, number> = {};
  for (const p of formatter.formatToParts(new Date(utcMs))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour, minute: out.minute, second: out.second };
}

/** Stockholm's UTC offset in minutes at a UTC instant (60 in winter, 120 in summer). */
export function stockholmOffsetMinutes(utcMs: number): number {
  const p = localParts(utcMs);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

export function isValidDate(date: string): boolean {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export function isValidTime(time: string): boolean {
  return TIME_RE.test(time);
}

/** The UTC instant (ms) of a Stockholm local date + 'HH:MM', with the DST rules above. */
export function stockholmToUtcMs(date: string, time: string): number {
  if (!isValidDate(date)) throw new RangeError(`Invalid date: ${date}`);
  if (!isValidTime(time)) throw new RangeError(`Invalid time: ${time}`);
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi);

  // The offset in force a few hours either side covers both sides of any DST switch.
  const before = stockholmOffsetMinutes(naive - 3 * 3600_000);
  const after = stockholmOffsetMinutes(naive + 3 * 3600_000);
  const valid = [...new Set([before, after])]
    .map((offset) => naive - offset * 60_000)
    .filter((utc) => stockholmOffsetMinutes(utc) === (naive - utc) / 60_000);

  if (valid.length > 0) return Math.min(...valid); // overlap: earliest = summer-time instance
  // Gap: interpret with the offset before the switch, which lands past the gap.
  return naive - before * 60_000;
}

/** 'YYYYMMDDTHHMMSSZ' for a UTC instant. */
export function formatUtcStamp(utcMs: number): string {
  return new Date(utcMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** 'YYYYMMDD' from 'YYYY-MM-DD'. */
export function compactDate(date: string): string {
  return date.replace(/-/g, '');
}

/** Calendar arithmetic on 'YYYY-MM-DD' (no time zone involved). The date is built and read
 *  back in UTC, so toISOString() is safe here, unlike on a local Date. */
export function addDays(date: string, days: number): string {
  if (!isValidDate(date)) throw new RangeError(`Invalid date: ${date}`);
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Today's date in Stockholm at a UTC instant. */
export function stockholmToday(nowMs: number): string {
  const p = localParts(nowMs);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
