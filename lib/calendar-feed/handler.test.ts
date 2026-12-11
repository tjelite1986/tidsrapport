import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueLink, revokeLink, savePreferences, getFeedForUser } from './store';
import { LINK_ACCESS_NONE, parseLinkAccess } from './access';
import { DEFAULT_PREFERENCES } from './events';
import { NOT_FOUND_BODY, NO_STORE_HEADERS } from './handler';
import { createFeedLimiters, FETCHES_PER_HOUR, INVALID_PER_MINUTE } from './limiter';
import { addEntry, addUser, createTestDb, type TestDb } from './test-db';
import { cetMs, fetchFeed, parseEvents } from './feed-test-utils';

// Phase C order, supplementary requirements 4 and 5: no-store, revoked links never 304 or
// content, user isolation, rate limiting and manipulated proxy headers. Plus the sensitive-data
// and logging rows of plan 03 §3.

const SECRET = 'test-secret-handler-00000000000000000000000';
const NOW = cetMs('2026-12-11', '09:00');
const CF = '162.158.1.2'; // inside Cloudflare's 162.158.0.0/15

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

function setupTwoUsers() {
  const a = addUser(t.db, 'anna');
  const b = addUser(t.db, 'bo');
  // Overlapping dates and times on purpose.
  addEntry(t.db, a, '2026-12-14', '08:00', '16:00');
  addEntry(t.db, b, '2026-12-14', '08:00', '16:00');
  addEntry(t.db, b, '2026-12-16', '22:00', '06:00');
  const ka = issueLink(t.db, a.userId, SECRET, '2026-12-01T00:00:00Z');
  const kb = issueLink(t.db, b.userId, SECRET, '2026-12-01T00:00:00Z');
  return { a, b, ka, kb };
}

describe('user isolation', () => {
  it("each key yields only its own user's events and UID namespace", () => {
    const { a, b, ka, kb } = setupTwoUsers();
    const nsA = getFeedForUser(t.db, a.userId)!.uidNamespace;
    const nsB = getFeedForUser(t.db, b.userId)!.uidNamespace;
    expect(nsA).not.toBe(nsB);
    const ea = parseEvents(fetchFeed(t.db, ka, { nowMs: NOW }).body!);
    const eb = parseEvents(fetchFeed(t.db, kb, { nowMs: NOW }).body!);
    expect([...ea.keys()]).toEqual([`day-${nsA}-20261214@tidrapport.mecloud.win`]);
    expect(eb.size).toBe(2);
    for (const uid of eb.keys()) expect(uid).toContain(`-${nsB}-`);
    // Neither the user id nor the feed id appears in a UID.
    for (const uid of [...ea.keys(), ...eb.keys()]) expect(uid).not.toMatch(new RegExp(`-(${a.userId}|${b.userId})-2026`));
  });

  it("item state is per feed: B's edits never change A's SEQUENCE or body", () => {
    const { b, ka, kb } = setupTwoUsers();
    const a1 = fetchFeed(t.db, ka, { nowMs: NOW }).body;
    fetchFeed(t.db, kb, { nowMs: NOW });
    t.db.prepare("UPDATE time_entries SET start_time = '09:00' WHERE user_id = ?").run(b.userId);
    fetchFeed(t.db, kb, { nowMs: NOW + 60_000 });
    expect(fetchFeed(t.db, ka, { nowMs: NOW + 120_000 }).body).toBe(a1);
  });

  // C09-C11: both users opt in to vacation, calendar events and rotation, and both have data of
  // the type under test, so a test cannot pass because the type is switched off. Each feed must
  // show its own rows (the opt-in is live), none of the other user's, and A's body must be
  // byte-identical before and after B's rows exist.
  function optInEverything(userId: number) {
    savePreferences(
      t.db,
      userId,
      { calendarName: null, preferences: { ...DEFAULT_PREFERENCES, includeRotation: true, includeVacation: true, includeCalendarEvents: true } },
      '2026-12-01T00:00:00Z'
    );
  }
  function twoOptedInUsers() {
    const a = addUser(t.db, 'anna');
    const b = addUser(t.db, 'bo');
    const ka = issueLink(t.db, a.userId, SECRET, '2026-12-01T00:00:00Z');
    const kb = issueLink(t.db, b.userId, SECRET, '2026-12-01T00:00:00Z');
    optInEverything(a.userId);
    optInEverything(b.userId);
    for (const u of [a, b]) {
      const p = getFeedForUser(t.db, u.userId)!.preferences;
      expect(p.includeVacation && p.includeCalendarEvents && p.includeRotation).toBe(true);
    }
    const ns = (u: { userId: number }) => getFeedForUser(t.db, u.userId)!.uidNamespace;
    return { a, b, ka, kb, nsA: ns(a), nsB: ns(b) };
  }
  const addVacation = (userId: number, dates: string[]) => {
    for (const d of dates) t.db.prepare('INSERT INTO vacation_days (user_id, date) VALUES (?, ?)').run(userId, d);
  };
  const addEvent = (userId: number, date: string, title: string, recurrence = 'none', times: [string, string] | null = ['10:00', '11:00']) =>
    Number(
      t.db
        .prepare(
          "INSERT INTO calendar_events (user_id, date, start_time, end_time, title, note, created_at, recurrence) VALUES (?, ?, ?, ?, ?, NULL, '2026-11-01', ?)"
        )
        .run(userId, date, times?.[0] ?? null, times?.[1] ?? null, title, recurrence).lastInsertRowid
    );
  const addShift = (userId: number, dayOfWeek: number, weekType: number, start: string, end: string) =>
    t.db
      .prepare('INSERT INTO weekly_schedule (user_id, day_of_week, start_time, end_time, break_minutes, week_type) VALUES (?, ?, ?, ?, 30, ?)')
      .run(userId, dayOfWeek, start, end, weekType);
  const setReference = (userId: number, date: string) =>
    t.db.prepare('UPDATE user_settings SET schedule_reference_date = ?, schedule_week_count = 2 WHERE user_id = ?').run(date, userId);
  const uidsWith = (events: Map<string, unknown>, prefix: string) => [...events.keys()].filter((u) => u.startsWith(prefix)).sort();

  it("vacation (C09): each feed shows only its own user's vacation runs", () => {
    const { a, b, ka, kb, nsA, nsB } = twoOptedInUsers();
    addVacation(a.userId, ['2026-12-21', '2026-12-22', '2026-12-23']);
    const before = fetchFeed(t.db, ka, { nowMs: NOW }).body!;
    addVacation(b.userId, ['2026-12-28', '2026-12-29', '2026-12-30', '2027-01-04']);

    const ea = parseEvents(fetchFeed(t.db, ka, { nowMs: NOW + 60_000 }).body!);
    const eb = parseEvents(fetchFeed(t.db, kb, { nowMs: NOW + 60_000 }).body!);
    expect(uidsWith(ea, 'vac-')).toEqual([`vac-${nsA}-20261221@tidrapport.mecloud.win`]);
    expect(ea.get(`vac-${nsA}-20261221@tidrapport.mecloud.win`)!.dtend).toBe('20261224');
    expect(uidsWith(eb, 'vac-')).toEqual([`vac-${nsB}-20261228@tidrapport.mecloud.win`, `vac-${nsB}-20270104@tidrapport.mecloud.win`]);
    expect(eb.get(`vac-${nsB}-20261228@tidrapport.mecloud.win`)!.dtend).toBe('20261231');
    expect(fetchFeed(t.db, ka, { nowMs: NOW + 120_000 }).body).toBe(before);
  });

  it("calendar events (C10): each feed shows only its own user's events, single and recurring", () => {
    const { a, b, ka, kb, nsA, nsB } = twoOptedInUsers();
    const a1 = addEvent(a.userId, '2026-12-17', 'Anna tandlakare');
    const a2 = addEvent(a.userId, '2026-11-02', 'Anna kor', 'weekly', ['18:00', '20:00']);
    const before = fetchFeed(t.db, ka, { nowMs: NOW }).body!;
    const b1 = addEvent(b.userId, '2026-12-18', 'Bo hemligt mote', 'none', null);
    const b2 = addEvent(b.userId, '2026-11-01', 'Bo traning', 'weekly');

    const ba = fetchFeed(t.db, ka, { nowMs: NOW + 60_000 }).body!;
    const bb = fetchFeed(t.db, kb, { nowMs: NOW + 60_000 }).body!;
    const ea = parseEvents(ba);
    const eb = parseEvents(bb);
    const idsIn = (events: Map<string, unknown>, ns: string) =>
      [...new Set(uidsWith(events, 'ev-').map((u) => u.slice(`ev-${ns}-`.length).split('-')[0]))].map(Number).sort((x, y) => x - y);
    expect(idsIn(ea, nsA)).toEqual([a1, a2]);
    expect(idsIn(eb, nsB)).toEqual([b1, b2]);
    for (const u of uidsWith(ea, 'ev-')) expect(u.startsWith(`ev-${nsA}-`)).toBe(true);
    for (const u of uidsWith(eb, 'ev-')) expect(u.startsWith(`ev-${nsB}-`)).toBe(true);
    expect(ba).toContain('Anna tandlakare');
    expect(ba).toContain('Anna kor');
    expect(bb).toContain('Bo hemligt mote');
    expect(bb).toContain('Bo traning');
    for (const s of ['Bo hemligt', 'Bo traning']) expect(ba).not.toContain(s);
    for (const s of ['Anna tandlakare', 'Anna kor']) expect(bb).not.toContain(s);
    expect(fetchFeed(t.db, ka, { nowMs: NOW + 120_000 }).body).toBe(ba);
    expect(ba).toBe(before);
  });

  it("rotation (C11): each feed projects only its own user's weekly schedule", () => {
    const { a, b, ka, kb } = twoOptedInUsers();
    // A: Monday and Saturday 07:00-15:00 in both weeks, rotation from 2026-11-30. B: Monday-Friday
    // 13:00-21:30, rotation from 2026-12-14, so B projects nothing before that date even though
    // today (2026-12-11) is a Friday. The whole window is CET (UTC+1): A starts at 060000Z, B at 120000Z.
    setReference(a.userId, '2026-11-30');
    for (const wt of [0, 1]) for (const dow of [0, 5]) addShift(a.userId, dow, wt, '07:00', '15:00');
    const before = fetchFeed(t.db, ka, { nowMs: NOW }).body!;
    setReference(b.userId, '2026-12-14');
    for (const wt of [0, 1]) for (const dow of [0, 1, 2, 3, 4]) addShift(b.userId, dow, wt, '13:00', '21:30');

    const shifts = (key: string) =>
      [...parseEvents(fetchFeed(t.db, key, { nowMs: NOW + 60_000 }).body!).values()]
        .filter((e) => e.uid.startsWith('day-'))
        .map((e) => ({ date: `${e.dtstart.slice(0, 4)}-${e.dtstart.slice(4, 6)}-${e.dtstart.slice(6, 8)}`, start: e.dtstart.slice(8) }));
    const dow = (date: string) => (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const sa = shifts(ka);
    const sb = shifts(kb);
    expect(sa.length).toBeGreaterThan(20);
    expect(sb.length).toBeGreaterThan(50);
    expect(sa.map((s) => s.date)).toContain('2026-12-12');
    expect(sb.map((s) => s.date).sort()[0]).toBe('2026-12-14');
    for (const s of sa) {
      expect([0, 5]).toContain(dow(s.date));
      expect(s.start).toBe('T060000Z');
    }
    for (const s of sb) {
      expect([0, 1, 2, 3, 4]).toContain(dow(s.date));
      expect(s.start).toBe('T120000Z');
    }
    expect(fetchFeed(t.db, ka, { nowMs: NOW + 120_000 }).body).toBe(before);
  });

  it('every collect query is bound to user_id', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(new URL('./collect.ts', import.meta.url), 'utf8');
    const queries = [...src.matchAll(/FROM (time_entries|vacation_days|calendar_events|weekly_schedule|user_settings)\b[\s\S]{0,200}?WHERE ([^\n]*)/g)];
    expect(queries.length).toBeGreaterThanOrEqual(6);
    for (const q of queries) expect(q[2]).toMatch(/user_id = \?/);
  });
});

describe('invalid, revoked and disabled links', () => {
  it('malformed, unknown, revoked and disabled keys get byte-identical 404s', () => {
    const { a, b, ka, kb } = setupTwoUsers();
    const k2 = issueLink(t.db, a.userId, SECRET, '2026-12-02T00:00:00Z'); // ka is now revoked by regeneration
    expect(fetchFeed(t.db, k2, { nowMs: NOW }).status).toBe(200);
    revokeLink(t.db, b.userId, '2026-12-02T00:00:00Z'); // kb disabled
    const cases = ['nope', 'A'.repeat(43), ka, kb, '../../etc/passwd', '%00', 'A'.repeat(42) + '='];
    const answers = cases.map((k) => fetchFeed(t.db, k, { nowMs: NOW, limiters: createFeedLimiters() }));
    for (const r of answers) {
      expect(r.status).toBe(404);
      expect(r.body).toBe(NOT_FOUND_BODY);
      expect(r.headers).toEqual(answers[0].headers);
    }
  });

  it('a revoked link never answers 304 or content, whatever If-None-Match says (req 4)', () => {
    const { a, ka } = setupTwoUsers();
    const ok = fetchFeed(t.db, ka, { nowMs: NOW });
    const etag = ok.headers.ETag;
    expect(fetchFeed(t.db, ka, { nowMs: NOW, headers: { 'If-None-Match': etag } }).status).toBe(304);
    revokeLink(t.db, a.userId, '2026-12-11T08:01:00Z');
    for (const inm of [etag, '*', `W/${etag}`, `"x", ${etag}`]) {
      for (const method of ['GET', 'HEAD']) {
        const r = fetchFeed(t.db, ka, { nowMs: NOW, method, headers: { 'If-None-Match': inm } });
        expect(r.status).toBe(404);
        expect(r.body).toBe(NOT_FOUND_BODY);
        expect(r.headers.ETag).toBeUndefined();
      }
    }
  });

  it('regenerate: old key 404 and new key 200 immediately, same events', () => {
    const { a, ka } = setupTwoUsers();
    const before = fetchFeed(t.db, ka, { nowMs: NOW }).body;
    const k2 = issueLink(t.db, a.userId, SECRET, '2026-12-11T08:01:00Z');
    expect(fetchFeed(t.db, ka, { nowMs: NOW }).status).toBe(404);
    const after = fetchFeed(t.db, k2, { nowMs: NOW });
    expect(after.status).toBe(200);
    expect(after.body).toBe(before); // same UIDs (uid_ns kept), same SEQUENCE
  });
});

describe('methods and headers', () => {
  it('405 for every other method, before any lookup, with Allow', () => {
    const { ka } = setupTwoUsers();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const r = fetchFeed(t.db, ka, { nowMs: NOW, method });
      expect(r.status).toBe(405);
      expect(r.headers.Allow).toBe('GET, HEAD');
      expect(r.body).not.toContain('BEGIN:VCALENDAR');
    }
  });

  it('no-store on 200, 304, 404, 405, 429 (req 4)', () => {
    const { ka } = setupTwoUsers();
    const limiters = createFeedLimiters();
    const ok = fetchFeed(t.db, ka, { nowMs: NOW, limiters });
    const all = [
      ok,
      fetchFeed(t.db, ka, { nowMs: NOW, limiters, headers: { 'If-None-Match': ok.headers.ETag } }),
      fetchFeed(t.db, 'x', { nowMs: NOW }),
      fetchFeed(t.db, ka, { nowMs: NOW, method: 'POST' }),
    ];
    const blocked = createFeedLimiters();
    for (let i = 0; i <= INVALID_PER_MINUTE; i++) fetchFeed(t.db, 'x', { nowMs: NOW, limiters: blocked });
    all.push(fetchFeed(t.db, ka, { nowMs: NOW, limiters: blocked }));
    expect(all.map((r) => r.status)).toEqual([200, 304, 404, 405, 429]);
    for (const r of all) {
      expect(r.headers['Cache-Control']).toMatch(/(^|, )no-store(,|$)/);
      expect(r.headers['Referrer-Policy']).toBe('no-referrer');
      for (const [k, v] of Object.entries(NO_STORE_HEADERS)) expect(r.headers[k]).toBe(v);
    }
    expect(ok.headers['Content-Type']).toBe('text/calendar; charset=utf-8');
  });

  it('HEAD has the GET headers and no body', () => {
    const { ka } = setupTwoUsers();
    const g = fetchFeed(t.db, ka, { nowMs: NOW });
    const h = fetchFeed(t.db, ka, { nowMs: NOW, method: 'HEAD' });
    expect(h.status).toBe(200);
    expect(h.body).toBeNull();
    expect(h.headers).toEqual(g.headers);
  });
});

describe('rate limiting and proxy headers (req 5)', () => {
  it(`blocks a client after ${INVALID_PER_MINUTE} misses a minute, even for a valid key, and lets it back after the window`, () => {
    const { ka } = setupTwoUsers();
    const limiters = createFeedLimiters();
    const h = { 'X-Forwarded-For': `203.0.113.9, ${CF}` };
    for (let i = 0; i < INVALID_PER_MINUTE; i++) expect(fetchFeed(t.db, 'A'.repeat(43), { nowMs: NOW, limiters, headers: h }).status).toBe(404);
    const blocked = fetchFeed(t.db, ka, { nowMs: NOW, limiters, headers: h });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['Retry-After'])).toBeGreaterThan(0);
    expect(blocked.body).not.toContain('BEGIN:VCALENDAR');
    // Another client is unaffected.
    expect(fetchFeed(t.db, ka, { nowMs: NOW, limiters, headers: { 'X-Forwarded-For': `198.51.100.7, ${CF}` } }).status).toBe(200);
    expect(fetchFeed(t.db, ka, { nowMs: NOW + 61_000, limiters, headers: h }).status).toBe(200);
  });

  it('a forged X-Forwarded-For, CF-Connecting-IP or X-Real-IP does not move the client out of its bucket', () => {
    const { ka } = setupTwoUsers();
    const limiters = createFeedLimiters();
    // Through Cloudflare: the client wrote the left part, Cloudflare appended the real address,
    // Traefik appended Cloudflare's.
    for (let i = 0; i < INVALID_PER_MINUTE; i++) {
      const r = fetchFeed(t.db, 'A'.repeat(43), {
        nowMs: NOW,
        limiters,
        headers: {
          'X-Forwarded-For': `10.${i}.0.1, 192.0.2.${i}, 203.0.113.9, ${CF}`,
          'CF-Connecting-IP': `192.0.2.${100 + i}`,
          'X-Real-IP': `192.0.2.${200 + i}`,
        },
      });
      expect(r.status).toBe(404);
    }
    expect(fetchFeed(t.db, ka, { nowMs: NOW, limiters, headers: { 'X-Forwarded-For': `1.1.1.1, 203.0.113.9, ${CF}` } }).status).toBe(429);
  });

  it('a client reaching the origin without Cloudflare is its own bucket: Traefik replaces its X-Forwarded-For', () => {
    const { ka } = setupTwoUsers();
    const limiters = createFeedLimiters();
    // What the app receives from Traefik when the peer 198.51.100.50 is not trusted: only the peer.
    for (let i = 0; i < INVALID_PER_MINUTE; i++) {
      fetchFeed(t.db, 'A'.repeat(43), { nowMs: NOW, limiters, headers: { 'X-Forwarded-For': '198.51.100.50', 'CF-Connecting-IP': `192.0.2.${i}` } });
    }
    expect(fetchFeed(t.db, ka, { nowMs: NOW, limiters, headers: { 'X-Forwarded-For': '198.51.100.50', 'CF-Connecting-IP': '203.0.113.1' } }).status).toBe(429);
  });

  it(`limits successful fetches to ${FETCHES_PER_HOUR} an hour per feed`, () => {
    const { ka, kb } = setupTwoUsers();
    const limiters = createFeedLimiters();
    for (let i = 0; i < FETCHES_PER_HOUR; i++) expect(fetchFeed(t.db, ka, { nowMs: NOW + i, limiters }).status).toBe(200);
    const r = fetchFeed(t.db, ka, { nowMs: NOW + 100, limiters });
    expect(r.status).toBe(429);
    expect(r.body).not.toContain('BEGIN:VCALENDAR');
    expect(fetchFeed(t.db, kb, { nowMs: NOW + 100, limiters }).status).toBe(200);
    expect(fetchFeed(t.db, ka, { nowMs: NOW + 3_600_001, limiters }).status).toBe(200);
  });
});

describe('sensitive data and logging', () => {
  it('sick, VAB, pay, rates, names, e-mail, bank account never appear, even with every opt-in', () => {
    const a = addUser(t.db, 'anna');
    addEntry(t.db, a, '2026-12-14', '08:00', '16:00', { rate: 245.75, description: 'Privat anteckning' });
    addEntry(t.db, a, '2026-12-15', null, null, { type: 'sick', hours: 8, description: 'Feber' });
    addEntry(t.db, a, '2026-12-16', null, null, { type: 'vab', hours: 8, description: 'Barnet sjukt' });
    t.db.prepare("INSERT INTO payslips (user_id, pay_month, gross_pay, net_pay) VALUES (?, '2026-11', 31234, 24567)").run(a.userId);
    const key = issueLink(t.db, a.userId, SECRET, '2026-12-01T00:00:00Z');
    for (const includeNotes of [false, true]) {
      savePreferences(
        t.db,
        a.userId,
        {
          calendarName: null,
          preferences: { ...DEFAULT_PREFERENCES, includeVacation: true, includeCalendarEvents: true, includeBreaks: true, showDepartment: true, includeNotes },
        },
        '2026-12-01T00:00:00Z'
      );
      const body = fetchFeed(t.db, key, { nowMs: NOW, limiters: createFeedLimiters() }).body!;
      // UIDs carry a random 12-hex namespace, which can contain e.g. "245" by chance
      // (seen once: day-3eb24557d796-...). Pin every UID line to its fixed shape,
      // then drop those lines before the substring checks so they cannot flake.
      const uidLines = body.split('\r\n').filter((l) => l.startsWith('UID:'));
      expect(uidLines.length).toBeGreaterThan(0);
      for (const l of uidLines) expect(l).toMatch(/^UID:[a-z]+-[0-9a-f]{12}(-[0-9A-Za-z]+)*@tidrapport\.mecloud\.win$/);
      const checked = body
        .split('\r\n')
        .filter((l) => !l.startsWith('UID:'))
        .join('\r\n');
      for (const s of ['Feber', 'Barnet', 'sick', 'vab', 'VAB', 'Sjuk', '245', '187', '199', '31234', '24567', 'anna', 'Payroll', '1234-5678', 'example.test']) {
        expect(checked).not.toContain(s);
      }
      expect(body.includes('Privat anteckning')).toBe(includeNotes);
      expect(body).not.toContain('20261215');
      expect(body).not.toContain('20261216');
    }
  });

  it('the key never reaches a log line, also when generation fails', () => {
    const { a, ka } = setupTwoUsers();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      fetchFeed(t.db, ka, { nowMs: NOW });
      fetchFeed(t.db, 'A'.repeat(43), { nowMs: NOW });
      // Force a generation failure.
      t.db.prepare("UPDATE calendar_feeds SET uid_ns = 'bad ns!' WHERE user_id = ?").run(a.userId);
      const r = fetchFeed(t.db, ka, { nowMs: NOW });
      expect(r.status).toBe(500);
      expect(r.body).toBe('Internal error\n');
      const logged = spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' ')));
      expect(logged.length).toBe(1);
      expect(logged[0]).toMatch(/^calendar feed \d+: generation failed \(RangeError\)$/);
      for (const line of logged) expect(line).not.toContain(ka);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

describe('link block: CALENDAR_LINK_USER_IDS (order 16b)', () => {
  it('an allowed user\'s key works; an unlisted user\'s valid key gets the unknown-key 404', () => {
    const { ka, kb, a } = setupTwoUsers();
    const policy = parseLinkAccess(` ${a.userId} `);
    expect(fetchFeed(t.db, ka, { nowMs: NOW, linkAccess: policy }).status).toBe(200);
    const blocked = fetchFeed(t.db, kb, { nowMs: NOW, linkAccess: policy });
    const unknown = fetchFeed(t.db, 'A'.repeat(43), { nowMs: NOW, linkAccess: policy });
    expect(blocked).toEqual(unknown);
    expect(blocked.status).toBe(404);
    expect(blocked.body).toBe(NOT_FOUND_BODY);
  });

  it('unset, empty and malformed policies 404 every key', () => {
    const { ka, kb, a, b } = setupTwoUsers();
    for (const policy of [LINK_ACCESS_NONE, parseLinkAccess(''), parseLinkAccess(`${a.userId},${b.userId},bad`)]) {
      for (const k of [ka, kb]) expect(fetchFeed(t.db, k, { nowMs: NOW, linkAccess: policy }).status).toBe(404);
    }
  });

  it('removing a user from the list cuts off the existing link at once, including If-None-Match (no 304)', () => {
    const { ka, a } = setupTwoUsers();
    const limiters = createFeedLimiters();
    const ok = fetchFeed(t.db, ka, { nowMs: NOW, limiters, linkAccess: parseLinkAccess(`${a.userId}`) });
    expect(ok.status).toBe(200);
    const etag = ok.headers.ETag;
    expect(fetchFeed(t.db, ka, { nowMs: NOW, limiters, linkAccess: parseLinkAccess(`${a.userId}`), headers: { 'If-None-Match': etag } }).status).toBe(304);

    const fetchedBefore = getFeedForUser(t.db, a.userId);
    const itemsBefore = t.db.prepare('SELECT * FROM calendar_feed_items ORDER BY rowid').all();
    for (const headers of [{}, { 'If-None-Match': etag }, { 'If-None-Match': '*' }]) {
      for (const method of ['GET', 'HEAD']) {
        // Next day, so a wrongly written fetch stamp would differ from the one already stored.
        const r = fetchFeed(t.db, ka, { nowMs: NOW + 86_400_000, limiters, method, headers, linkAccess: parseLinkAccess('999') });
        expect(r.status).toBe(404);
        expect(r.headers.ETag).toBeUndefined();
        expect(r.body).toBe(NOT_FOUND_BODY);
      }
    }
    // A blocked fetch writes nothing: no fetch stamp, no item-state change.
    expect(getFeedForUser(t.db, a.userId)).toEqual(fetchedBefore);
    expect(t.db.prepare('SELECT * FROM calendar_feed_items ORDER BY rowid').all()).toEqual(itemsBefore);

    // Back on the list, the same key works again (the link itself was never revoked).
    expect(fetchFeed(t.db, ka, { nowMs: NOW + 2 * 86_400_000, limiters, linkAccess: parseLinkAccess(`${a.userId}`) }).status).toBe(200);
  });
});
