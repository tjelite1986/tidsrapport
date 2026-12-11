import { getWeekType } from '../calculations/time-utils';

// Single source of truth for "which rotation shift applies on this date".
// Extracted (Calendar Connect 2.2, phase A) from four identical-in-intent copies in
// /tid, CalendarMonthView, CalendarWeekView and the settings month preview, so the
// ICS feed can project exactly what the UI shows.

export type WeekType = 'A' | 'B' | 'C' | 'D';

export interface ShiftTemplate {
  dayOfWeek: number; // 0 = Monday, 6 = Sunday
  startTime: string; // 'HH:MM', '' = day off
  endTime: string;
  breakMinutes: number;
}

export interface Rotation<T extends ShiftTemplate = ShiftTemplate> {
  A?: T[] | null;
  B?: T[] | null;
  C?: T[] | null;
  D?: T[] | null;
  referenceDate?: string | null; // 'YYYY-MM-DD', Monday-aligned week A; no rotation without it
  weekCount?: 2 | 4 | null;
}

// Weekday of a 'YYYY-MM-DD' date, Monday = 0. Noon avoids DST edges; the result
// does not depend on the process time zone because only the calendar date is used.
export function dayOfWeekMon0(date: string): number {
  const jsDay = new Date(date + 'T12:00:00').getDay();
  return jsDay === 0 ? 6 : jsDay - 1;
}

// The working shift for a weekday within one week's template, or null on a day off.
// The schedule API always returns exactly one entry per weekday (index = dayOfWeek),
// so "first entry for the day with a start time" equals "the day's entry if it has one".
export function shiftOnDay<T extends ShiftTemplate>(week: T[] | null | undefined, dayOfWeek: number): T | null {
  return week?.find((s) => s.dayOfWeek === dayOfWeek && s.startTime) ?? null;
}

// The rotation week (A–D) for a date, or null when no reference date is set.
export function weekTypeFor(date: string, rotation: Rotation): WeekType | null {
  if (!rotation.referenceDate) return null;
  return getWeekType(date, rotation.referenceDate, rotation.weekCount ?? 2);
}

// The scheduled shift on a date, or null when there is no rotation, the date is
// before the reference date, or the day is off.
export function scheduledShiftFor<T extends ShiftTemplate>(date: string, rotation: Rotation<T>): T | null {
  if (!rotation.A || !rotation.referenceDate || date < rotation.referenceDate) return null;
  const wt = getWeekType(date, rotation.referenceDate, rotation.weekCount ?? 2);
  return shiftOnDay(rotation[wt], dayOfWeekMon0(date));
}
