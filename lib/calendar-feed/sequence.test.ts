import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { savePreferences, getFeedForUser, issueLink } from './store';
import { DEFAULT_PREFERENCES, type FeedPreferences } from './events';
import { addEntry, addUser, createTestDb, tableDigests, type TestDb } from './test-db';
import { cetMs, fetchFeed, parseEvents, type ParsedEvent } from './feed-test-utils';
import { PRUNE_UNSEEN_DAYS } from './sequence';

// Phase C order, supplementary requirement 1: moved shifts, deleting the first shift of a split
// day, recurring events, and SEQUENCE never reset when an earlier event comes back.
// Plus requirement 8: a fetch writes nothing but calendar_feed_items / last_fetched_on.

const SECRET = 'test-secret-seq-000000000000000000000000000';
const TODAY = '2026-12-11';

let t: TestDb;
let u: { userId: number; projectId: number };
let key: string;
let ns: string;
let clock: number;

beforeEach(() => {
  t = createTestDb();
  u = addUser(t.db, 'anna');
  key = issueLink(t.db, u.userId, SECRET, '2026-12-01T00:00:00Z');
  ns = getFeedForUser(t.db, u.userId)!.uidNamespace;
  clock = cetMs(TODAY, '09:00');
});
afterEach(() => t.cleanup());

function prefs(p: Partial<FeedPreferences>) {
  savePreferences(t.db, u.userId, { calendarName: null, preferences: { ...DEFAULT_PREFERENCES, ...p } }, '2026-12-01T00:00:00Z');
}

/** One fetch, a minute after the previous one. */
function fetchEvents(): Map<string, ParsedEvent> {
  clock += 60_000;
  const r = fetchFeed(t.db, key, { nowMs: clock });
  expect(r.status).toBe(200);
  return parseEvents(r.body!);
}

const day = (d: string) => `day-${ns}-${d.replace(/-/g, '')}@tidrapport.mecloud.win`;
const te = (id: number) => `te-${ns}-${id}@tidrapport.mecloud.win`;
const ev = (id: number, d: string) => `ev-${ns}-${id}-${d.replace(/-/g, '')}@tidrapport.mecloud.win`;

describe('moved shifts', () => {
  it('a time change keeps the UID and bumps SEQUENCE; a date move and move back never resets SEQUENCE', () => {
    const id = addEntry(t.db, u, '2026-12-14', '08:00', '16:00');
    const f0 = fetchEvents();
    expect(f0.get(day('2026-12-14'))!.sequence).toBe(0);

    t.db.prepare("UPDATE time_entries SET start_time = '10:00' WHERE id = ?").run(id);
    const f1 = fetchEvents();
    const e1 = f1.get(day('2026-12-14'))!;
    expect(e1.sequence).toBe(1);
    expect(e1.dtstart).toBe('20261214T090000Z');
    expect(e1.lastModified > f0.get(day('2026-12-14'))!.lastModified).toBe(true);
    expect(e1.dtstamp).toBe(e1.lastModified);

    // Moved to another date: the old date's event leaves, the new date's event arrives.
    t.db.prepare("UPDATE time_entries SET date = '2026-12-15' WHERE id = ?").run(id);
    const f2 = fetchEvents();
    expect(f2.has(day('2026-12-14'))).toBe(false);
    expect(f2.get(day('2026-12-15'))!.sequence).toBe(0);
    expect(f2.size).toBe(1);

    // Moved back with the exact content it had: SEQUENCE continues (1 -> 2), never back to 0 or 1.
    t.db.prepare("UPDATE time_entries SET date = '2026-12-14' WHERE id = ?").run(id);
    const f3 = fetchEvents();
    const back = f3.get(day('2026-12-14'))!;
    expect(back.sequence).toBe(2);
    expect(back.lastModified > e1.lastModified).toBe(true);
    expect(f3.has(day('2026-12-15'))).toBe(false);

    // And the 15th, if it comes back, continues from its own stored SEQUENCE.
    t.db.prepare("UPDATE time_entries SET date = '2026-12-15' WHERE id = ?").run(id);
    expect(fetchEvents().get(day('2026-12-15'))!.sequence).toBe(1);
  });

  it('an unchanged feed keeps SEQUENCE, LAST-MODIFIED, DTSTAMP and the ETag, and answers 304', () => {
    addEntry(t.db, u, '2026-12-14', '08:00', '16:00');
    clock += 60_000;
    const a = fetchFeed(t.db, key, { nowMs: clock });
    clock += 3_600_000;
    const b = fetchFeed(t.db, key, { nowMs: clock });
    expect(b.body).toBe(a.body);
    expect(b.headers.ETag).toBe(a.headers.ETag);
    clock += 60_000;
    const c = fetchFeed(t.db, key, { nowMs: clock, headers: { 'If-None-Match': a.headers.ETag } });
    expect(c.status).toBe(304);
    expect(c.body).toBeNull();
  });
});

describe('split day', () => {
  it('deleting the first shift: the day UID takes the second shift, no duplicate, SEQUENCE monotonic', () => {
    const e1 = addEntry(t.db, u, '2026-12-14', '08:00', '12:00');
    const e2 = addEntry(t.db, u, '2026-12-14', '13:00', '17:00');
    const f0 = fetchEvents();
    expect(f0.get(day('2026-12-14'))!.dtstart).toBe('20261214T070000Z');
    expect(f0.get(te(e2))!.dtstart).toBe('20261214T120000Z');
    expect(f0.size).toBe(2);

    t.db.prepare('DELETE FROM time_entries WHERE id = ?').run(e1);
    const f1 = fetchEvents();
    expect(f1.size).toBe(1);
    const d1 = f1.get(day('2026-12-14'))!;
    expect(d1.dtstart).toBe('20261214T120000Z');
    expect(d1.dtend).toBe('20261214T160000Z');
    expect(d1.sequence).toBe(1);
    expect(f1.has(te(e2))).toBe(false);

    // A new morning shift has a higher id, so the 13:00 shift stays primary and the new one is te-.
    const e3 = addEntry(t.db, u, '2026-12-14', '08:00', '12:00');
    const f2 = fetchEvents();
    expect(f2.size).toBe(2);
    expect(f2.get(day('2026-12-14'))!.sequence).toBe(1);
    expect(f2.get(te(e3))!.sequence).toBe(0);
  });

  it('a te- event that leaves and comes back with identical content continues its SEQUENCE', () => {
    addEntry(t.db, u, '2026-12-14', '08:00', '12:00');
    const e2 = addEntry(t.db, u, '2026-12-14', '13:00', '17:00');
    expect(fetchEvents().get(te(e2))!.sequence).toBe(0);
    t.db.prepare("UPDATE time_entries SET entry_type = 'sick' WHERE id = ?").run(e2);
    expect(fetchEvents().has(te(e2))).toBe(false);
    t.db.prepare("UPDATE time_entries SET entry_type = 'work' WHERE id = ?").run(e2);
    const back = fetchEvents().get(te(e2))!;
    expect(back.sequence).toBe(1);
    t.db.prepare("UPDATE time_entries SET end_time = '18:00' WHERE id = ?").run(e2);
    expect(fetchEvents().get(te(e2))!.sequence).toBe(2);
  });
});

describe('projection becomes an entry (DB level)', () => {
  it('a logged shift with the projected times keeps UID and SEQUENCE, and no duplicate is left', () => {
    // 2-week rotation, week A Monday 08-16, reference Monday 2026-12-07.
    t.db.prepare("INSERT INTO weekly_schedule (user_id, day_of_week, start_time, end_time, week_type) VALUES (?, 0, '08:00', '16:00', 0)").run(u.userId);
    t.db.prepare("UPDATE user_settings SET schedule_reference_date = '2026-12-07', schedule_week_count = 2 WHERE user_id = ?").run(u.userId);
    const f0 = fetchEvents();
    const proj = f0.get(day('2026-12-21'))!;
    expect(proj.sequence).toBe(0);
    expect(f0.has(day('2026-12-14'))).toBe(false); // week B

    addEntry(t.db, u, '2026-12-21', '08:00', '16:00');
    const f1 = fetchEvents();
    const logged = f1.get(day('2026-12-21'))!;
    expect(logged.sequence).toBe(0);
    expect(logged.lastModified).toBe(proj.lastModified);
    expect([...f1.keys()].filter((k) => k.includes('20261221'))).toHaveLength(1);

    // The real shift ran longer than planned: same UID, SEQUENCE 1.
    t.db.prepare("UPDATE time_entries SET end_time = '17:00' WHERE date = '2026-12-21'").run();
    expect(fetchEvents().get(day('2026-12-21'))!.sequence).toBe(1);
  });
});

describe('recurring events', () => {
  function addSeries(start: string, startTime: string | null, endTime: string | null, recurrence: string, until: string | null = null) {
    return Number(
      t.db
        .prepare(
          `INSERT INTO calendar_events (user_id, date, start_time, end_time, title, note, created_at, recurrence, recurrence_until)
           VALUES (?, ?, ?, ?, 'Möte', NULL, '2026-12-01', ?, ?)`
        )
        .run(u.userId, start, startTime, endTime, recurrence, until).lastInsertRowid
    );
  }

  it('one UID per occurrence; editing the series bumps every occurrence once; excluding one leaves the rest untouched', () => {
    prefs({ includeCalendarEvents: true, futureDays: 30 });
    const id = addSeries('2026-12-07', '10:00', '11:00', 'weekly');
    const f0 = fetchEvents();
    const dates = ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04'];
    for (const d of dates) expect(f0.get(ev(id, d))!.sequence).toBe(0);
    expect(f0.has(ev(id, '2027-01-11'))).toBe(false); // outside the 30-day window

    t.db.prepare("UPDATE calendar_events SET start_time = '09:30' WHERE id = ?").run(id);
    const f1 = fetchEvents();
    for (const d of dates) expect(f1.get(ev(id, d))!.sequence).toBe(1);

    t.db.prepare(`UPDATE calendar_events SET excluded_dates = '["2026-12-21"]' WHERE id = ?`).run(id);
    const f2 = fetchEvents();
    expect(f2.has(ev(id, '2026-12-21'))).toBe(false);
    for (const d of ['2026-12-14', '2026-12-28', '2027-01-04']) {
      expect(f2.get(ev(id, d))!.sequence).toBe(1);
      expect(f2.get(ev(id, d))!.lastModified).toBe(f1.get(ev(id, d))!.lastModified);
    }

    // The occurrence is restored with the same content: SEQUENCE continues, 1 -> 2.
    t.db.prepare(`UPDATE calendar_events SET excluded_dates = '[]' WHERE id = ?`).run(id);
    expect(fetchEvents().get(ev(id, '2026-12-21'))!.sequence).toBe(2);

    // An end date cuts the series; later occurrences leave the feed.
    t.db.prepare("UPDATE calendar_events SET recurrence_until = '2026-12-20' WHERE id = ?").run(id);
    const f4 = fetchEvents();
    expect(f4.has(ev(id, '2026-12-14'))).toBe(true);
    expect(f4.has(ev(id, '2026-12-28'))).toBe(false);
  });

  it('a monthly series on the 31st skips short months; events are off unless opted in', () => {
    const id = addSeries('2026-10-31', null, null, 'monthly');
    expect([...fetchEvents().keys()].some((k) => k.startsWith('ev-'))).toBe(false);
    prefs({ includeCalendarEvents: true, futureDays: 90 });
    const keys = [...fetchEvents().keys()].filter((k) => k.startsWith('ev-'));
    expect(keys).toEqual([ev(id, '2026-12-31'), ev(id, '2027-01-31'), ev(id, '2027-03-31')].filter((k) => keys.includes(k)));
    expect(keys).toContain(ev(id, '2026-12-31'));
    expect(keys.some((k) => k.includes('202702'))).toBe(false);
  });
});

describe('SEQUENCE is monotonic under random edits', () => {
  it('200 random edits: a UID never shows a lower SEQUENCE, and changed content always shows a higher one', () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const ids: number[] = [];
    const last = new Map<string, ParsedEvent>();
    const times = ['06:00', '08:00', '10:00', '13:00', '15:00', '22:00'];
    for (let step = 0; step < 200; step++) {
      const op = rnd(4);
      if (op === 0 || ids.length === 0) {
        ids.push(addEntry(t.db, u, `2026-12-${String(12 + rnd(8)).padStart(2, '0')}`, times[rnd(6)], times[rnd(6)]));
      } else if (op === 1) {
        t.db.prepare('DELETE FROM time_entries WHERE id = ?').run(ids.splice(rnd(ids.length), 1)[0]);
      } else if (op === 2) {
        t.db.prepare('UPDATE time_entries SET start_time = ? WHERE id = ?').run(times[rnd(6)], ids[rnd(ids.length)]);
      } else {
        t.db.prepare('UPDATE time_entries SET date = ? WHERE id = ?').run(`2026-12-${String(12 + rnd(8)).padStart(2, '0')}`, ids[rnd(ids.length)]);
      }
      for (const [uid, e] of fetchEvents()) {
        const prev = last.get(uid);
        if (prev) {
          expect(e.sequence).toBeGreaterThanOrEqual(prev.sequence);
          if (e.dtstart !== prev.dtstart || e.dtend !== prev.dtend || e.summary !== prev.summary) {
            expect(e.sequence).toBeGreaterThan(prev.sequence);
            expect(e.lastModified > prev.lastModified).toBe(true);
          }
        }
        last.set(uid, e);
      }
    }
    // 200 fetches take ~1 s alone but 2.7-5.5 s while the concurrency tests' worker processes
    // run in parallel; the default 5 s timeout failed it once in 8 feed-suite runs.
  }, 30_000);
});

describe('pruning', () => {
  it('keeps absent items while their date could still re-enter a window; prunes them afterwards', () => {
    const id = addEntry(t.db, u, '2026-12-14', '08:00', '16:00');
    fetchEvents();
    t.db.prepare('DELETE FROM time_entries WHERE id = ?').run(id);
    fetchEvents();
    const count = () => (t.db.prepare('SELECT COUNT(*) AS n FROM calendar_feed_items').get() as { n: number }).n;
    expect(count()).toBe(1);
    // PRUNE_UNSEEN_DAYS later the date is still within the 90-day maximum past window: kept.
    clock = cetMs('2027-02-12');
    fetchEvents();
    expect(count()).toBe(1);
    expect(PRUNE_UNSEEN_DAYS).toBe(60);
    // Past both limits: pruned.
    clock = cetMs('2027-03-20');
    fetchEvents();
    expect(count()).toBe(0);
  });
});

describe('a fetch never writes outside the feed tables (req 8)', () => {
  it('protected tables are unchanged and any write to them would abort the fetch', () => {
    const e = addEntry(t.db, u, '2026-12-14', '08:00', '16:00', { description: 'Kassa', rate: 210 });
    addEntry(t.db, u, '2026-12-15', null, null, { type: 'sick', hours: 8 });
    t.db.prepare("INSERT INTO schedule_sync_items (user_id, uid, date, start_time, end_time, description, entry_id) VALUES (?, 'ipool-1', '2026-12-14', '08:00', '16:00', 'Kassa', ?)").run(u.userId, e);
    t.db.prepare("INSERT INTO vacation_days (user_id, date) VALUES (?, '2026-12-22')").run(u.userId);
    t.db.prepare("INSERT INTO weekly_schedule (user_id, day_of_week, start_time, end_time) VALUES (?, 1, '08:00', '16:00')").run(u.userId);
    t.db.prepare("INSERT INTO payslips (user_id, pay_month, gross_pay, net_pay) VALUES (?, '2026-11', 31000, 24000)").run(u.userId);
    prefs({ includeVacation: true, includeCalendarEvents: true, includeBreaks: true, includeNotes: true, showDepartment: true });

    const protectedTables = ['users', 'projects', 'time_entries', 'user_settings', 'weekly_schedule', 'vacation_days', 'calendar_events', 'schedule_sync_items', 'payslips'];
    for (const tbl of protectedTables) {
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        t.db.exec(`CREATE TRIGGER guard_${tbl}_${op} BEFORE ${op} ON ${tbl} BEGIN SELECT RAISE(ABORT, 'feed wrote ${tbl}'); END;`);
      }
    }
    const before = tableDigests(t.db, ['calendar_feeds', 'calendar_feed_items']);
    const errors: string[] = [];
    for (let i = 0; i < 5; i++) {
      clock += 86_400_000; // new day each time: last_fetched_on and last_seen_on writes happen
      const r = fetchFeed(t.db, key, { nowMs: clock, logError: (m) => errors.push(m) });
      expect(r.status).toBe(200);
    }
    expect(errors).toEqual([]);
    expect(tableDigests(t.db, ['calendar_feeds', 'calendar_feed_items'])).toEqual(before);
    // The guard works: a write to a protected table does abort.
    expect(() => t.db.prepare("UPDATE time_entries SET hours = 1").run()).toThrow(/feed wrote time_entries/);
  });
});

describe('department comes from the import record, not the editable entry text (phase E r1)', () => {
  it('a private note on an imported shift stays out of the title', () => {
    const e = addEntry(t.db, u, '2026-12-14', '08:00', '16:00', { description: 'Privat: tandläkare 16' });
    t.db.prepare("INSERT INTO schedule_sync_items (user_id, uid, date, start_time, end_time, description, entry_id) VALUES (?, 'ipool-1', '2026-12-14', '08:00', '16:00', 'Kassa', ?)").run(u.userId, e);
    prefs({ showDepartment: true });
    let got = fetchEvents().get(day('2026-12-14'))!;
    expect(got.summary).toBe('Arbetspass – Kassa');
    expect(got.description).toBeNull();
    prefs({ showDepartment: true, includeNotes: true });
    got = fetchEvents().get(day('2026-12-14'))!;
    expect(got.description).toBe('Privat: tandläkare 16');
  });

  it('an unedited imported shift does not repeat its department as a note', () => {
    const e = addEntry(t.db, u, '2026-12-14', '08:00', '16:00', { description: 'Kassa' });
    t.db.prepare("INSERT INTO schedule_sync_items (user_id, uid, date, start_time, end_time, description, entry_id) VALUES (?, 'ipool-1', '2026-12-14', '08:00', '16:00', 'Kassa', ?)").run(u.userId, e);
    prefs({ showDepartment: true, includeNotes: true });
    const got = fetchEvents().get(day('2026-12-14'))!;
    expect(got.summary).toBe('Arbetspass – Kassa');
    expect(got.description).toBeNull();
  });
});
