// Validation for the fields POST/PUT /api/time-entries share. Kept pure and
// separate from the route so the rules are locked by tests; returns an error
// message (Swedish, as the API has always answered) or null when valid.
import { isValidDateString } from '@/lib/dates';
import { parseRateOverride } from '@/lib/calculations/contracts';
import { parseDecimalInput } from '@/lib/numbers';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ENTRY_TYPES = new Set(['work', 'sick', 'vab']);
const OVERTIME_TYPES = new Set(['none', 'mertid', 'enkel', 'kvalificerad']);

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function validateEntryInput(
  body: any,
  { requireDate }: { requireDate: boolean }
): string | null {
  const { date, hours, startTime, endTime, breakMinutes, breakPeriods, entryType, overtimeType } = body ?? {};
  if (requireDate ? !isValidDateString(date) : date !== undefined && !isValidDateString(date)) {
    return 'Ogiltigt datum (YYYY-MM-DD krävs)';
  }
  if (startTime != null && startTime !== '' && !isValidTime(startTime)) return 'Ogiltig starttid (HH:MM)';
  if (endTime != null && endTime !== '' && !isValidTime(endTime)) return 'Ogiltig sluttid (HH:MM)';
  if (hours !== undefined && hours !== null && hours !== '') {
    const parsed = parseDecimalInput(hours);
    // Reject instead of silently keeping the old value on PUT: an edit that
    // looks saved but kept the previous hours is worse than an error.
    if (parsed === null || parsed <= 0 || parsed > 24) {
      return 'Timmar måste vara större än 0 (max 24)';
    }
  }
  if (breakMinutes !== undefined && breakMinutes !== null) {
    // A negative break would inflate the worked hours past the shift length.
    if (typeof breakMinutes !== 'number' || !Number.isFinite(breakMinutes) || breakMinutes < 0 || breakMinutes > 24 * 60) {
      return 'Ogiltig rast (minuter)';
    }
  }
  if (breakPeriods !== undefined && breakPeriods !== null) {
    if (!Array.isArray(breakPeriods)) return 'Ogiltiga rastperioder';
    for (const period of breakPeriods) {
      if (!period || !isValidTime(period.start) || !isValidTime(period.end)) {
        return 'Ogiltig rastperiod (HH:MM krävs)';
      }
    }
    // Periods must lie inside the shift and not overlap: otherwise the break
    // deducted from paid hours differs from the break OB allocation sees,
    // and OB hours no longer add up to paid hours.
    const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const hasShift = isValidTime(startTime) && isValidTime(endTime);
    const shiftStart = hasShift ? toMinutes(startTime) : 0;
    let shiftEnd = hasShift ? toMinutes(endTime) : 1440;
    if (hasShift && shiftEnd <= shiftStart) shiftEnd += 1440;
    const placed: { start: number; end: number }[] = [];
    for (const period of breakPeriods) {
      const start = toMinutes(period.start);
      let end = toMinutes(period.end);
      if (end <= start) end += 1440;
      const inside = [0, 1440]
        .map((offset) => ({ start: start + offset, end: end + offset }))
        .find((p) => p.start >= shiftStart && p.end <= shiftEnd);
      if (hasShift && !inside) return 'Rasten ligger utanför passet';
      placed.push(inside ?? { start, end });
    }
    placed.sort((a, b) => a.start - b.start);
    for (let i = 1; i < placed.length; i++) {
      if (placed[i].start < placed[i - 1].end) return 'Rastperioderna överlappar varandra';
    }
  }
  if (entryType !== undefined && !ENTRY_TYPES.has(entryType)) return 'Ogiltig posttyp';
  if (overtimeType !== undefined && !OVERTIME_TYPES.has(overtimeType)) return 'Ogiltig övertidstyp';
  if (body?.description !== undefined && body.description !== null && typeof body.description !== 'string') {
    return 'Ogiltig beskrivning';
  }
  if (body?.taskSegments !== undefined && body.taskSegments !== null && typeof body.taskSegments !== 'string') {
    return 'Ogiltiga segment';
  }
  try {
    parseRateOverride(body?.hourlyRateOverride);
  } catch {
    return 'Invalid hourly rate for the shift (expected a number above 0, at most 2000)';
  }
  return null;
}
