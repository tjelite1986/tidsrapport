import { describe, expect, it } from 'vitest';
import type { Rotation, ShiftTemplate } from '../schedule/rotation';
import {
  DEFAULT_PREFERENCES,
  buildFeedEvents,
  eventContentHash,
  feedWindow,
  nextItemState,
  type FeedEntry,
  type FeedEvent,
  type FeedInput,
  type FeedPreferences,
} from './events';

const NS = 'a1b2c3d4e5f6';
const TODAY = '2026-12-11'; // Friday

function week(shifts: Partial<Record<number, [string, string, number?]>>): ShiftTemplate[] {
  return Array.from({ length: 7 }, (_, d) => {
    const s = shifts[d];
    return { dayOfWeek: d, startTime: s?.[0] ?? '', endTime: s?.[1] ?? '', breakMinutes: s?.[2] ?? 0 };
  });
}

// Two-week rotation from Monday 2026-11-30: week A Mon–Fri 08–17, week B Mon+Tue nights 22–06.
const ROTATION: Rotation = {
  A: week({ 0: ['08:00', '17:00', 60], 1: ['08:00', '17:00', 60], 2: ['08:00', '17:00', 60], 3: ['08:00', '17:00', 60], 4: ['08:00', '17:00', 60] }),
  B: week({ 0: ['22:00', '06:00', 30], 1: ['22:00', '06:00', 30] }),
  referenceDate: '2026-11-30',
  weekCount: 2,
};

let nextId = 100;
function entry(over: Partial<FeedEntry>): FeedEntry {
  return {
    id: nextId++,
    date: TODAY,
    startTime: '09:00',
    endTime: '17:00',
    hours: 7.5,
    breakMinutes: 30,
    breakPeriods: null,
    entryType: 'work',
    description: null,
    synced: false,
    ...over,
  };
}

function build(over: Partial<Omit<FeedInput, 'preferences'>> & { prefs?: Partial<FeedPreferences> } = {}): FeedEvent[] {
  const { prefs, ...rest } = over;
  return buildFeedEvents({
    uidNamespace: NS,
    today: TODAY,
    preferences: { ...DEFAULT_PREFERENCES, includeRotation: false, ...prefs },
    entries: [],
    vacationDates: [],
    calendarEvents: [],
    rotation: { A: null },
    ...rest,
  });
}

const dayUid = (date: string) => `day-${NS}-${date.replace(/-/g, '')}@tidrapport.mecloud.win`;
const byUid = (events: FeedEvent[], uid: string) => events.find((e) => e.uid === uid);
const durationHours = (e: FeedEvent) => {
  const ms = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(9, 11), +s.slice(11, 13));
  return (ms(e.end!.value) - ms(e.start.value)) / 3600_000;
};

describe('work entries', () => {
  it('timed shift in UTC with the date-slot UID', () => {
    const [e] = build({ entries: [entry({ date: '2026-12-14', startTime: '08:00', endTime: '17:00' })] });
    expect(e.uid).toBe(dayUid('2026-12-14'));
    expect(e.start).toEqual({ kind: 'utc', value: '20261214T070000Z' });
    expect(e.end).toEqual({ kind: 'utc', value: '20261214T160000Z' });
    expect(e.summary).toBe('Arbetspass');
    expect(e.description).toBeNull();
  });

  it('midnight rules match calculateWorkHours', () => {
    const night = build({ entries: [entry({ date: '2026-12-14', startTime: '22:00', endTime: '06:00' })] })[0];
    expect(night.end).toEqual({ kind: 'utc', value: '20261215T050000Z' });
    const toMidnight = build({ entries: [entry({ date: '2026-12-14', startTime: '16:00', endTime: '00:00' })] })[0];
    expect(toMidnight.end).toEqual({ kind: 'utc', value: '20261214T230000Z' }); // 00:00 next date
    const full = build({ entries: [entry({ date: '2026-12-14', startTime: '08:00', endTime: '08:00' })] })[0];
    expect(durationHours(full)).toBe(24);
  });

  it('DST: night shift through the October switch is 9 h, through the March switch 7 h', () => {
    const oct = build({ today: '2026-10-20', entries: [entry({ date: '2026-10-24', startTime: '22:00', endTime: '06:00' })] })[0];
    expect(oct.start.value).toBe('20261024T200000Z');
    expect(oct.end!.value).toBe('20261025T050000Z');
    expect(durationHours(oct)).toBe(9);
    const mar = build({ today: '2026-03-25', entries: [entry({ date: '2026-03-28', startTime: '22:00', endTime: '06:00' })] })[0];
    expect(durationHours(mar)).toBe(7);
    const after = build({ today: '2026-03-25', entries: [entry({ date: '2026-03-30', startTime: '08:00', endTime: '17:00' })] })[0];
    expect(after.start.value).toBe('20260330T060000Z');
  });

  it('DST gap: a start inside the spring-forward gap never yields DTEND at or before DTSTART', () => {
    // 2026-03-29 02:00-03:00 does not exist in Stockholm. 02:30 lands past the gap (01:30Z),
    // while the wall-clock end 03:00 is 01:00Z: that span has no positive length.
    const [gap] = build({ today: '2026-03-25', entries: [entry({ date: '2026-03-29', startTime: '02:30', endTime: '03:00' })] });
    expect(gap.start).toEqual({ kind: 'utc', value: '20260329T013000Z' });
    expect(gap.end).toBeNull();
    // A span that still ends after the gap start keeps its end.
    const [kept] = build({ today: '2026-03-25', entries: [entry({ date: '2026-03-29', startTime: '02:30', endTime: '04:00' })] });
    expect(kept.end).toEqual({ kind: 'utc', value: '20260329T020000Z' });
    // Sweep every half hour pair on both switch days: no event may end at or before it starts.
    const times = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
    for (const date of ['2026-03-29', '2026-10-25']) {
      for (const startTime of times) {
        for (const endTime of times) {
          const [e] = build({ today: date, entries: [entry({ date, startTime, endTime })] });
          if (e.end) expect(e.end.value > e.start.value, `${date} ${startTime}-${endTime}`).toBe(true);
        }
      }
    }
  });

  it('hours-only entry becomes an all-day event with the hours in the title', () => {
    const [e] = build({ entries: [entry({ startTime: null, endTime: null, hours: 7.5 })] });
    expect(e.start).toEqual({ kind: 'date', value: TODAY });
    expect(e.end).toEqual({ kind: 'date', value: '2026-12-12' });
    expect(e.summary).toBe('Arbetspass (7,5h)');
  });

  it('identical duplicates collapse to one event (lowest id), a split day stays two events', () => {
    const a = entry({ id: 5, startTime: '08:00', endTime: '12:00' });
    const dup = entry({ id: 9, startTime: '08:00', endTime: '12:00' });
    const b = entry({ id: 7, startTime: '13:00', endTime: '17:00' });
    const events = build({ entries: [dup, b, a] });
    expect(events.map((e) => e.uid)).toEqual([dayUid(TODAY), `te-${NS}-7@tidrapport.mecloud.win`]);
    expect(events[0].start.value).toBe('20261211T070000Z');
  });

  it('never exports sick or VAB entries', () => {
    const events = build({
      entries: [entry({ entryType: 'sick', description: 'Feber' }), entry({ date: '2026-12-12', entryType: 'vab' })],
      prefs: { includeNotes: true, includeBreaks: true },
    });
    expect(events).toEqual([]);
  });

  it('entries outside the window are left out; the window is capped at 90 back / 365 ahead', () => {
    expect(feedWindow(TODAY, { pastDays: 500, futureDays: 9999 })).toEqual({ from: '2026-09-12', to: '2027-12-11' });
    const events = build({
      prefs: { pastDays: 7, futureDays: 30 },
      entries: [entry({ date: '2026-12-03' }), entry({ date: '2026-12-04' }), entry({ date: '2027-01-10' }), entry({ date: '2027-01-11' })],
    });
    expect(events.map((e) => e.uid)).toEqual([dayUid('2026-12-04'), dayUid('2027-01-10')]);
  });
});

describe('rotation projection', () => {
  const withRotation = (over: Parameters<typeof build>[0] = {}) =>
    build({ rotation: ROTATION, ...over, prefs: { includeRotation: true, pastDays: 30, futureDays: 14, ...over.prefs } });

  it('projects from today only, never into the past', () => {
    const events = withRotation();
    const dates = events.map((e) => /^day-[0-9a-f]+-(\d{8})@/.exec(e.uid)![1]);
    // Fri 11 Dec (week B -> nothing), week A 14–18 Dec, week B nights 21–22 Dec.
    expect(dates).toEqual(['20261214', '20261215', '20261216', '20261217', '20261218', '20261221', '20261222']);
    expect(byUid(events, dayUid('2026-12-21'))!.end!.value).toBe('20261222T050000Z');
  });

  it('no projections without a reference date, before it, or with rotation off', () => {
    expect(withRotation({ rotation: { ...ROTATION, referenceDate: null } })).toEqual([]);
    expect(withRotation({ rotation: { ...ROTATION, referenceDate: '2027-02-01' } })).toEqual([]);
    expect(build({ rotation: ROTATION, prefs: { includeRotation: false } })).toEqual([]);
  });

  it('any entry type or a vacation day suppresses the projection on that date', () => {
    const events = withRotation({
      entries: [entry({ date: '2026-12-14', entryType: 'sick' }), entry({ date: '2026-12-15', entryType: 'vab' })],
      vacationDates: ['2026-12-16'],
    });
    const uids = events.map((e) => e.uid);
    expect(uids).not.toContain(dayUid('2026-12-14'));
    expect(uids).not.toContain(dayUid('2026-12-15'));
    expect(uids).not.toContain(dayUid('2026-12-16'));
    expect(uids).toContain(dayUid('2026-12-17'));
  });

  it('req 1: logging the projected shift keeps the UID and leaves exactly one event for the date', () => {
    const before = withRotation();
    const projected = byUid(before, dayUid('2026-12-14'))!;
    const after = withRotation({ entries: [entry({ id: 4242, date: '2026-12-14', startTime: '08:00', endTime: '17:00' })] });
    const forDate = after.filter((e) => e.start.value.startsWith('20261214'));
    expect(forDate).toHaveLength(1);
    expect(forDate[0].uid).toBe(projected.uid);
    // Same times: the content hash is unchanged, so SEQUENCE will not even move.
    expect(eventContentHash(forDate[0])).toBe(eventContentHash(projected));
  });

  it('req 1: an imported shift with other times also keeps the UID (an update, not a new event)', () => {
    const after = withRotation({ entries: [entry({ date: '2026-12-14', startTime: '10:00', endTime: '19:00', synced: true, description: 'Kassa' })] });
    const e = byUid(after, dayUid('2026-12-14'))!;
    expect(e.start.value).toBe('20261214T090000Z');
    expect(after.filter((x) => x.start.value.startsWith('20261214'))).toHaveLength(1);
  });

  it('breaks on projections only when opted in', () => {
    expect(byUid(withRotation(), dayUid('2026-12-14'))!.description).toBeNull();
    expect(byUid(withRotation({ prefs: { includeBreaks: true } }), dayUid('2026-12-14'))!.description).toBe('Rast 60 min');
  });
});

describe('opt-in content and sensitive data', () => {
  it('department only for synced entries and only with showDepartment', () => {
    const synced = entry({ synced: true, description: 'Kundservice, Kassa', department: 'Kundservice, Kassa' });
    expect(build({ entries: [synced] })[0].summary).toBe('Arbetspass');
    expect(build({ entries: [synced], prefs: { showDepartment: true } })[0].summary).toBe('Arbetspass – Kundservice, Kassa');
    const manual = entry({ description: 'Privat anteckning' });
    expect(build({ entries: [manual], prefs: { showDepartment: true } })[0].summary).toBe('Arbetspass');
  });

  it('notes of manual entries only with includeNotes; never the synced department as a note', () => {
    const manual = entry({ description: 'Ta med nycklar' });
    expect(build({ entries: [manual], prefs: { includeBreaks: true, showDepartment: true, includeVacation: true, includeCalendarEvents: true } })[0].description).toBe('Rast 30 min');
    expect(build({ entries: [manual], prefs: { includeNotes: true } })[0].description).toBe('Ta med nycklar');
    const synced = entry({ synced: true, description: 'Kassa', department: 'Kassa' });
    expect(build({ entries: [synced], prefs: { includeNotes: true } })[0].description).toBeNull();
  });

  it('a note written on an imported shift never reaches the title, and is a note only with includeNotes', () => {
    const edited = entry({ synced: true, description: 'Privat: tandläkare 16', department: 'Kassa' });
    const shown = build({ entries: [edited], prefs: { showDepartment: true } })[0];
    expect(shown.summary).toBe('Arbetspass – Kassa');
    expect(shown.description).toBeNull();
    expect(build({ entries: [edited], prefs: { showDepartment: true, includeNotes: true } })[0].description).toBe('Privat: tandläkare 16');
    // No import record text: no department at all, whatever the entry says.
    const orphan = entry({ synced: true, description: 'Privat', department: null });
    expect(build({ entries: [orphan], prefs: { showDepartment: true } })[0].summary).toBe('Arbetspass');
  });

  it('breaks from break_periods first, then break_minutes; bad JSON falls back', () => {
    const periods = entry({ breakPeriods: JSON.stringify([{ start: '12:00', end: '12:30' }, { start: '15:00', end: '15:15' }]) });
    expect(build({ entries: [periods], prefs: { includeBreaks: true } })[0].description).toBe('Rast 12:00–12:30\nRast 15:00–15:15');
    const bad = entry({ breakPeriods: '{not json', breakMinutes: 45 });
    expect(build({ entries: [bad], prefs: { includeBreaks: true } })[0].description).toBe('Rast 45 min');
  });

  it('custom title is cleaned and capped; control characters and newlines cannot inject properties', () => {
    const [e] = build({ entries: [entry({})], prefs: { shiftTitle: 'Jobb\r\nEND:VEVENT\u0007' } });
    expect(e.summary).toBe('Jobb END:VEVENT');
    const [long] = build({ entries: [entry({})], prefs: { shiftTitle: 'x'.repeat(500) } });
    expect([...long.summary]).toHaveLength(200);
  });
});

describe('vacation and calendar events', () => {
  it('consecutive vacation days merge into one all-day event keyed by the first date', () => {
    const events = build({ prefs: { includeVacation: true }, vacationDates: ['2026-12-23', '2026-12-21', '2026-12-22', '2026-12-28'] });
    expect(events.map((e) => [e.uid, e.start.value, e.end!.value, e.summary])).toEqual([
      [`vac-${NS}-20261221@tidrapport.mecloud.win`, '2026-12-21', '2026-12-24', 'Semester'],
      [`vac-${NS}-20261228@tidrapport.mecloud.win`, '2026-12-28', '2026-12-29', 'Semester'],
    ]);
  });

  it('a vacation run keeps its UID while the window slides past its first day', () => {
    const dates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];
    const day1 = build({ today: '2026-12-10', prefs: { includeVacation: true, pastDays: 30 }, vacationDates: dates });
    const day2 = build({ today: '2026-12-11', prefs: { includeVacation: true, pastDays: 30 }, vacationDates: dates });
    expect(day1.map((e) => e.uid)).toEqual(day2.map((e) => e.uid));
    expect(day2[0].start.value).toBe('2026-11-09');
  });

  it('vacation is not exported unless opted in', () => {
    expect(build({ vacationDates: ['2026-12-21'] })).toEqual([]);
  });

  it('calendar events: timed, overnight, start-only and all-day; note only with includeNotes', () => {
    const calendarEvents = [
      { id: 1, date: '2026-12-15', startTime: '18:00', endTime: '19:30', title: 'Tandläkare', note: 'Ring om sen' },
      { id: 2, date: '2026-12-16', startTime: '23:00', endTime: '01:00', title: 'Fest', note: null },
      { id: 3, date: '2026-12-17', startTime: '07:15', endTime: null, title: 'Tåg', note: null },
      { id: 4, date: '2026-12-18', startTime: null, endTime: null, title: '', note: null },
    ];
    expect(build({ calendarEvents })).toEqual([]);
    const events = build({ calendarEvents, prefs: { includeCalendarEvents: true } });
    expect(events.map((e) => [e.uid.split('@')[0], e.start.value, e.end?.value ?? null, e.summary, e.description])).toEqual([
      [`ev-${NS}-1-20261215`, '20261215T170000Z', '20261215T183000Z', 'Tandläkare', null],
      [`ev-${NS}-2-20261216`, '20261216T220000Z', '20261217T000000Z', 'Fest', null],
      [`ev-${NS}-3-20261217`, '20261217T061500Z', null, 'Tåg', null],
      [`ev-${NS}-4-20261218`, '2026-12-18', '2026-12-19', 'Händelse', null],
    ]);
    expect(build({ calendarEvents, prefs: { includeCalendarEvents: true, includeNotes: true } })[0].description).toBe('Ring om sen');
  });
});

describe('determinism and item state', () => {
  it('output does not depend on input order', () => {
    const entries = [entry({ date: '2026-12-14' }), entry({ date: '2026-12-12', startTime: '06:00', endTime: '10:00' }), entry({ date: '2026-12-12', startTime: '11:00', endTime: '15:00' })];
    const a = build({ entries, rotation: ROTATION, prefs: { includeRotation: true, includeVacation: true }, vacationDates: ['2026-12-20', '2026-12-19'] });
    const b = build({ entries: [...entries].reverse(), rotation: ROTATION, prefs: { includeRotation: true, includeVacation: true }, vacationDates: ['2026-12-19', '2026-12-20'] });
    expect(b).toEqual(a);
  });

  it('UIDs are unique within a feed', () => {
    const entries = [entry({ date: '2026-12-14' }), entry({ date: '2026-12-14', startTime: '18:00', endTime: '20:00' }), entry({ date: '2026-12-15', startTime: null, endTime: null })];
    const events = build({ entries, rotation: ROTATION, prefs: { includeRotation: true, includeVacation: true, futureDays: 90 }, vacationDates: ['2026-12-24', '2026-12-25'] });
    expect(new Set(events.map((e) => e.uid)).size).toBe(events.length);
  });

  it('the namespace must be a safe token', () => {
    expect(() => build({ uidNamespace: 'bad-ns' })).toThrow(RangeError);
    expect(() => build({ uidNamespace: '' })).toThrow(RangeError);
  });

  it('content hash ignores the UID and changes with any visible field', () => {
    const [e] = build({ entries: [entry({})] });
    expect(eventContentHash({ ...e, uid: 'other' })).toBe(eventContentHash(e));
    expect(eventContentHash({ ...e, summary: 'x' })).not.toBe(eventContentHash(e));
    expect(eventContentHash({ ...e, end: { kind: 'utc', value: '20261211T170000Z' } })).not.toBe(eventContentHash(e));
    expect(eventContentHash({ ...e, description: 'Rast 30 min' })).not.toBe(eventContentHash(e));
  });

  it('req 4: unchanged content keeps SEQUENCE and LAST-MODIFIED; a change advances both', () => {
    const first = nextItemState(null, 'h1', '20261211T090000Z');
    expect(first).toEqual({ hash: 'h1', sequence: 0, lastModified: '20261211T090000Z' });
    const same = nextItemState(first, 'h1', '20261212T120000Z');
    expect(same).toBe(first);
    const changed = nextItemState(same, 'h2', '20261212T120000Z');
    expect(changed).toEqual({ hash: 'h2', sequence: 1, lastModified: '20261212T120000Z' });
    // A clock that went backwards never moves LAST-MODIFIED back.
    expect(nextItemState(changed, 'h3', '20261201T000000Z')).toEqual({ hash: 'h3', sequence: 2, lastModified: '20261212T120000Z' });
  });
});
