import { afterEach, describe, expect, it } from 'vitest';
import { getWeekType } from '../calculations/time-utils';
import { dayOfWeekMon0, scheduledShiftFor, shiftOnDay, weekTypeFor, type ShiftTemplate } from './rotation';

// Parity tests for the phase A extraction. Each legacy* function is a verbatim copy
// of the lookup as it stood at 51ac2ed, before it moved to lib/schedule/rotation.ts.

type Sched = ShiftTemplate[];
type Weeks = { A: Sched; B: Sched; C: Sched; D: Sched };

// app/tid/page.tsx, getScheduleForDate
function legacyTidLookup(dateStr: string, s: Weeks, referenceDate: string | null, weekCount: 2 | 4) {
  if (s.A.length === 0 || !referenceDate || dateStr < referenceDate) return null;
  const d = new Date(dateStr + 'T12:00:00');
  const jsDay = d.getDay();
  const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;
  const allSchedules = { A: s.A, B: s.B, C: s.C, D: s.D };
  const wt = getWeekType(dateStr, referenceDate, weekCount);
  const entry = allSchedules[wt].find((x) => x.dayOfWeek === dayOfWeek && x.startTime);
  return entry ? { startTime: entry.startTime, endTime: entry.endTime, breakMinutes: entry.breakMinutes } : null;
}

// app/tid/page.tsx, auto-fill effect (schedule part only)
function legacyTidAutofill(date: string, s: Weeks, referenceDate: string | null, weekCount: 2 | 4) {
  let fill: ShiftTemplate | null = null;
  if (s.A.length > 0 && !(referenceDate && date < referenceDate)) {
    const d = new Date(date + 'T12:00:00');
    const jsDay = d.getDay();
    const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;
    const allSchedules = { A: s.A, B: s.B, C: s.C, D: s.D };
    const wt = referenceDate ? getWeekType(date, referenceDate, weekCount) : 'A';
    const schedEntry = allSchedules[wt].find((x) => x.dayOfWeek === dayOfWeek);
    if (schedEntry && schedEntry.startTime) fill = schedEntry;
  }
  return fill;
}

// components/calendar/CalendarMonthView.tsx and CalendarWeekView.tsx, getScheduledEntry (identical)
function legacyViewLookup(
  dateStr: string,
  dayIndex: number,
  s: Partial<Weeks>,
  referenceDate: string | null | undefined,
  weekCount: 2 | 4 | undefined,
) {
  if (!s.A || !referenceDate || dateStr < referenceDate) return null;
  const allSchedules: Record<string, Sched> = { A: s.A, B: s.B ?? [], C: s.C ?? [], D: s.D ?? [] };
  const wt = getWeekType(dateStr, referenceDate, weekCount ?? 2);
  const sch = allSchedules[wt] ?? [];
  return sch.find((x) => x.dayOfWeek === dayIndex && x.startTime) ?? null;
}

// app/installningar/page.tsx, ScheduleMonthPreview (entry part)
function legacyPreview(dateStr: string, s: Weeks, referenceDate: string, weekCount: 2 | 4) {
  const beforeStart = dateStr < referenceDate;
  const wt = getWeekType(dateStr, referenceDate, weekCount);
  const jsDay = new Date(dateStr + 'T12:00:00').getDay();
  const dow = jsDay === 0 ? 6 : jsDay - 1;
  const entry = (!beforeStart && s[wt].find((x) => x.dayOfWeek === dow)) || null;
  return entry && entry.startTime ? entry : null;
}

// --- fixtures -------------------------------------------------------------------

// Same shape as GET /api/schedule: seven entries per week, index = dayOfWeek, '' = off.
function week(days: (string | null)[]): Sched {
  return days.map((d, i) => {
    if (!d) return { dayOfWeek: i, startTime: '', endTime: '', breakMinutes: 0 };
    const [start, end, brk] = d.split('-');
    return { dayOfWeek: i, startTime: start, endTime: end, breakMinutes: Number(brk ?? 0) };
  });
}
const EMPTY = week([null, null, null, null, null, null, null]);
const FULL: Weeks = {
  A: week(['07:00-16:00-60', '07:00-16:00-60', null, '12:00-21:00-30', null, '09:00-18:00-45', null]),
  B: week([null, '10:00-19:00-60', '10:00-19:00-60', null, '06:00-14:00-30', null, '10:00-16:00']),
  C: week(['08:00-12:00', null, null, null, null, null, null]),
  D: week([null, null, null, null, null, null, '22:00-06:00-30']),
};
const ONLY_A: Weeks = { A: FULL.A, B: EMPTY, C: EMPTY, D: EMPTY };
const UNLOADED: Weeks = { A: [], B: [], C: [], D: [] }; // /tid state before the fetch resolves

function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(from + 'T12:00:00');
  const end = new Date(to + 'T12:00:00');
  while (d <= end) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}
// Two years around both 2026 DST switches and a year boundary.
const DATES = datesBetween('2025-12-01', '2027-12-31');
const REFS: (string | null)[] = [null, '2026-03-02', '2026-03-05', '2025-12-29', '2026-10-26'];
const COUNTS: (2 | 4)[] = [2, 4];
const SCHEDULES: [string, Weeks][] = [['full', FULL], ['onlyA', ONLY_A], ['unloaded', UNLOADED]];

function rot(s: Partial<Weeks>, referenceDate: string | null | undefined, weekCount: 2 | 4 | undefined) {
  return { ...s, referenceDate, weekCount };
}

// --- parity ---------------------------------------------------------------------

describe('scheduledShiftFor parity with the four legacy lookups', () => {
  for (const [name, s] of SCHEDULES) {
    for (const ref of REFS) {
      for (const wc of COUNTS) {
        it(`${name}, ref ${ref ?? 'none'}, ${wc} weeks`, () => {
          for (const date of DATES) {
            const dow = dayOfWeekMon0(date);

            // Calendar month/week views: grid column equals the weekday (Monday-first grid).
            expect(scheduledShiftFor(date, rot(s, ref, wc))).toEqual(legacyViewLookup(date, dow, s, ref, wc));

            // /tid getScheduleForDate
            const tid = s.A.length === 0 ? null : scheduledShiftFor(date, rot(s, ref, wc));
            const tidShape = tid ? { startTime: tid.startTime, endTime: tid.endTime, breakMinutes: tid.breakMinutes } : null;
            expect(tidShape).toEqual(legacyTidLookup(date, s, ref, wc));

            // /tid auto-fill
            let fill: ShiftTemplate | null = null;
            if (s.A.length > 0 && !(ref && date < ref)) {
              const e = ref ? scheduledShiftFor(date, rot(s, ref, wc)) : shiftOnDay(s.A, dayOfWeekMon0(date));
              if (e) fill = e;
            }
            expect(fill).toEqual(legacyTidAutofill(date, s, ref, wc));

            // Settings preview (only rendered with a reference date)
            if (ref) expect(scheduledShiftFor(date, rot(s, ref, wc))).toEqual(legacyPreview(date, s, ref, wc));
          }
        });
      }
    }
  }

  it('views: weekCount undefined means 2 and missing B/C/D weeks mean no shift', () => {
    for (const date of DATES) {
      const partial = { A: FULL.A };
      expect(scheduledShiftFor(date, rot(partial, '2026-03-02', undefined))).toEqual(
        legacyViewLookup(date, dayOfWeekMon0(date), partial, '2026-03-02', undefined),
      );
    }
  });

  it('returns the same object the template holds (views render it directly)', () => {
    const e = scheduledShiftFor('2026-03-02', rot(FULL, '2026-03-02', 2));
    expect(e).toBe(FULL.A[0]);
  });
});

// --- behaviour --------------------------------------------------------------------

describe('scheduledShiftFor', () => {
  const r = rot(FULL, '2026-03-02', 4); // Monday, week A

  it('walks A, B, C, D and wraps', () => {
    expect(scheduledShiftFor('2026-03-02', r)?.startTime).toBe('07:00'); // A Mon
    expect(scheduledShiftFor('2026-03-10', r)?.startTime).toBe('10:00'); // B Tue
    expect(scheduledShiftFor('2026-03-16', r)?.startTime).toBe('08:00'); // C Mon
    expect(scheduledShiftFor('2026-03-29', r)?.startTime).toBe('22:00'); // D Sun
    expect(scheduledShiftFor('2026-03-30', r)?.startTime).toBe('07:00'); // A Mon again
  });

  it('is null before the reference date, on a day off, and without a reference date', () => {
    expect(scheduledShiftFor('2026-03-01', r)).toBeNull();
    expect(scheduledShiftFor('2026-03-04', r)).toBeNull(); // A Wed off
    expect(scheduledShiftFor('2026-03-02', rot(FULL, null, 4))).toBeNull();
    expect(scheduledShiftFor('2026-03-02', rot(FULL, '', 4))).toBeNull();
  });

  it('a mid-week reference date counts its own week as A', () => {
    expect(weekTypeFor('2026-03-02', rot(FULL, '2026-03-05', 2))).toBe('A');
    expect(scheduledShiftFor('2026-03-04', rot(FULL, '2026-03-05', 2))).toBeNull(); // before ref
    expect(scheduledShiftFor('2026-03-05', rot(FULL, '2026-03-05', 2))?.startTime).toBe('12:00');
  });

  it('weekTypeFor is null without a reference date', () => {
    expect(weekTypeFor('2026-03-02', rot(FULL, null, 2))).toBeNull();
  });
});

describe('dayOfWeekMon0', () => {
  const original = process.env.TZ;
  afterEach(() => {
    process.env.TZ = original;
  });

  it('is Monday = 0 … Sunday = 6', () => {
    expect(datesBetween('2026-03-02', '2026-03-08').map(dayOfWeekMon0)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('does not depend on the process time zone (the feed runs server-side)', () => {
    const expected = DATES.map(dayOfWeekMon0);
    for (const tz of ['UTC', 'Europe/Stockholm', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      process.env.TZ = tz;
      expect(DATES.map(dayOfWeekMon0)).toEqual(expected);
    }
  });
});
