// Validation for PUT /api/schedule. The route rebuilds the whole schedule
// (delete + insert in a transaction), so a malformed body must be rejected
// before that: scheduleA: "x" used to iterate the string's characters, skip
// every one, and wipe the stored schedule while answering 200.
import { isValidDateString } from '@/lib/dates';
import { isValidTime } from '@/lib/time-entries/validate-input';

export interface ScheduleDayInput {
  dayOfWeek: number;
  startTime?: string;
  endTime?: string;
  breakMinutes?: number;
}

export interface ScheduleInput {
  schedules: ScheduleDayInput[][];
  referenceDate: string | null;
  weekCount: 2 | 4;
}

export function validateScheduleInput(body: any): ScheduleInput | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Ogiltigt schema';

  const rawWeeks = [body.scheduleA, body.scheduleB, body.scheduleC, body.scheduleD];
  const schedules: ScheduleDayInput[][] = [];
  for (const week of rawWeeks) {
    if (week === undefined || week === null) {
      schedules.push([]);
      continue;
    }
    if (!Array.isArray(week) || week.length > 7) return 'Ogiltigt schema (max 7 dagar per vecka)';
    const seenDays = new Set<number>();
    for (const day of week) {
      if (!day || typeof day !== 'object') return 'Ogiltig dag i schemat';
      if (!day.startTime && !day.endTime) continue;
      if (!Number.isInteger(day.dayOfWeek) || day.dayOfWeek < 0 || day.dayOfWeek > 6) {
        return 'Ogiltig veckodag i schemat';
      }
      if (seenDays.has(day.dayOfWeek)) return 'Samma veckodag två gånger i schemat';
      seenDays.add(day.dayOfWeek);
      if (!isValidTime(day.startTime) || !isValidTime(day.endTime)) {
        return 'Ogiltig tid i schemat (HH:MM)';
      }
      if (
        day.breakMinutes !== undefined &&
        day.breakMinutes !== null &&
        (typeof day.breakMinutes !== 'number' ||
          !Number.isFinite(day.breakMinutes) ||
          day.breakMinutes < 0 ||
          day.breakMinutes > 24 * 60)
      ) {
        return 'Ogiltig rast i schemat (minuter)';
      }
    }
    schedules.push(week);
  }

  const referenceDate = body.referenceDate ?? null;
  if (referenceDate !== null && !isValidDateString(referenceDate)) {
    return 'Ogiltigt referensdatum (YYYY-MM-DD)';
  }

  return { schedules, referenceDate, weekCount: body.weekCount === 4 ? 4 : 2 };
}
