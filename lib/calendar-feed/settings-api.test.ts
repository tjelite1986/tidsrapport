import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_ACCESS_ALL, LINK_ACCESS_NONE, parseLinkAccess, type LinkAccess } from './access';
import { DEFAULT_PREFERENCES } from './events';
import { NO_STORE_HEADERS } from './handler';
import {
  BODY_INVALID,
  csrfFailure,
  handleSettingsRequest,
  NO_ROW_REVISION,
  type SettingsRequest,
  type SettingsState,
  transportIsSecure,
} from './settings-api';
import { findFeedByKey, getFeedForUser, issueLink } from './store';
import { addUser, createTestDb, tableDigests, type TestDb } from './test-db';

// Phase D order: authenticated settings API with strict user isolation, CSRF protection and
// no-store; error handling, concurrent changes and an expired session.

const SECRET = 'test-secret-settings-0000000000000000000000';
const HOST = 'tidrapport.example.test';
const FEED_ORIGIN = 'https://cal.example.test';
const SAME_ORIGIN = { host: HOST, origin: `https://${HOST}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-forwarded-proto': 'https' };

let t: TestDb;
let logs: string[];
beforeEach(() => {
  t = createTestDb();
  logs = [];
});
afterEach(() => t.cleanup());

function headers(h: Record<string, string>) {
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower[name.toLowerCase()] ?? null };
}

function call(userId: number | null, method: string, body?: unknown, h: Record<string, string> = SAME_ORIGIN, secret: string | null = SECRET, publicUrl: string | null = `https://${HOST}`, linkAccess: LinkAccess = LINK_ACCESS_ALL, feedOrigin: string | null = FEED_ORIGIN) {
  const req: SettingsRequest = { method, headers: headers(h), userId, body };
  const r = handleSettingsRequest(req, { db: t.db, secret, nowIso: '2026-12-11T09:00:00.000Z', logError: (m) => logs.push(m), publicUrl, linkAccess, feedOrigin });
  return { status: r.status, headers: r.headers, json: r.body ? JSON.parse(r.body) : null };
}

function stateOf(userId: number): SettingsState {
  const r = call(userId, 'GET');
  expect(r.status).toBe(200);
  return r.json.state;
}

function keyOf(s: SettingsState): string {
  const m = /^https:\/\/cal\.example\.test\/api\/externalcalendars\/([A-Za-z0-9_-]{43})\/ics$/.exec(s.linkUrl ?? '');
  expect(m).not.toBeNull();
  return m![1];
}

function enable(userId: number): SettingsState {
  const r = call(userId, 'POST', { action: 'enable', revision: stateOf(userId).revision });
  expect(r.status).toBe(200);
  return r.json.state;
}

const prefsBody = (revision: string, over: Record<string, unknown> = {}) => ({
  revision,
  calendarName: 'Mitt jobb',
  preferences: { ...DEFAULT_PREFERENCES, shiftTitle: 'Kassa', ...over },
});

describe('session and method', () => {
  it('answers 401 session_expired without a session, for every method, and touches nothing', () => {
    for (const m of ['GET', 'POST', 'PUT', 'DELETE']) {
      const r = call(null, m, { action: 'enable', revision: NO_ROW_REVISION });
      expect(r.status).toBe(401);
      expect(r.json).toEqual({ error: 'session_expired' });
    }
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM calendar_feeds').get()).toEqual({ n: 0 });
  });

  it('refuses other methods with 405 and an Allow header', () => {
    const u = addUser(t.db, 'anna');
    const r = call(u.userId, 'PATCH', {});
    expect(r.status).toBe(405);
    expect(r.headers.Allow).toBe('GET, POST, PUT, DELETE');
  });

  it('sends the no-store headers on every response, success and error', () => {
    const u = addUser(t.db, 'anna');
    const responses = [
      call(u.userId, 'GET'),
      call(null, 'GET'),
      call(u.userId, 'PATCH'),
      call(u.userId, 'POST', { action: 'enable', revision: 'stale' }),
      call(u.userId, 'POST', { action: 'nope', revision: NO_ROW_REVISION }),
      call(u.userId, 'POST', {}, { ...SAME_ORIGIN, 'sec-fetch-site': 'cross-site' }),
    ];
    for (const r of responses) {
      for (const [k, v] of Object.entries(NO_STORE_HEADERS)) expect(r.headers[k]).toBe(v);
      expect(r.headers['Content-Type']).toBe('application/json; charset=utf-8');
    }
  });
});

describe('CSRF', () => {
  it('rejects cross-site and same-site fetches for every method', () => {
    const u = addUser(t.db, 'anna');
    for (const site of ['cross-site', 'same-site']) {
      for (const m of ['GET', 'POST', 'PUT', 'DELETE']) {
        const r = call(u.userId, m, { action: 'enable', revision: NO_ROW_REVISION }, { ...SAME_ORIGIN, 'sec-fetch-site': site });
        expect(r.status).toBe(403);
      }
    }
    expect(getFeedForUser(t.db, u.userId)).toBeNull();
  });

  it('allows a typed-in GET (Sec-Fetch-Site none) but never a write', () => {
    expect(csrfFailure('GET', headers({ 'sec-fetch-site': 'none' }))).toBeNull();
    expect(csrfFailure('POST', headers({ 'sec-fetch-site': 'none' }))).toBe('cross_site');
  });

  it('falls back to Origin vs Host when the browser sends no Sec-Fetch-Site', () => {
    const base = { host: HOST, 'content-type': 'application/json' };
    expect(csrfFailure('POST', headers({ ...base, origin: `https://${HOST}` }))).toBeNull();
    expect(csrfFailure('POST', headers({ ...base, origin: 'https://evil.example' }))).toBe('cross_origin');
    expect(csrfFailure('POST', headers({ ...base, origin: `https://${HOST}.evil.example` }))).toBe('cross_origin');
    // The port is part of the origin: another service on the same host name is a different origin.
    expect(csrfFailure('POST', headers({ host: 'tid.example:3000', origin: 'http://tid.example:3000' }))).toBeNull();
    expect(csrfFailure('POST', headers({ host: 'tid.example:3000', origin: 'https://tid.example:4000' }))).toBe('cross_origin');
    expect(csrfFailure('POST', headers({ host: 'tid.example:3000', origin: 'https://tid.example' }))).toBe('cross_origin');
    expect(csrfFailure('POST', headers({ ...base, origin: 'null' }))).toBe('bad_origin');
    expect(csrfFailure('DELETE', headers(base))).toBe('missing_origin');
    expect(csrfFailure('GET', headers(base))).toBeNull();
  });

  it('requires a JSON content type on writes (a cross-site form cannot send one)', () => {
    const u = addUser(t.db, 'anna');
    for (const ct of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
      const r = call(u.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION }, { ...SAME_ORIGIN, 'content-type': ct });
      expect(r.status).toBe(415);
    }
    expect(getFeedForUser(t.db, u.userId)).toBeNull();
  });
});

describe('link lifecycle', () => {
  it('starts off with default preferences and no row', () => {
    const u = addUser(t.db, 'anna');
    const s = stateOf(u.userId);
    expect(s).toMatchObject({ enabled: false, linkStatus: 'off', linkUrl: null, lastFetchedOn: null, revision: NO_ROW_REVISION });
    expect(s.preferences).toEqual(DEFAULT_PREFERENCES);
  });

  it('enables, shows a link that resolves to the same user, regenerates and revokes', () => {
    const u = addUser(t.db, 'anna');
    const on = enable(u.userId);
    expect(on.linkStatus).toBe('active');
    const k1 = keyOf(on);
    expect(findFeedByKey(t.db, k1)?.userId).toBe(u.userId);

    const re = call(u.userId, 'POST', { action: 'regenerate', revision: on.revision });
    expect(re.status).toBe(200);
    const k2 = keyOf(re.json.state);
    expect(k2).not.toBe(k1);
    expect(findFeedByKey(t.db, k1)).toBeNull();
    expect(findFeedByKey(t.db, k2)?.userId).toBe(u.userId);

    const off = call(u.userId, 'DELETE', { revision: re.json.state.revision });
    expect(off.status).toBe(200);
    expect(off.json.state).toMatchObject({ enabled: false, linkStatus: 'off', linkUrl: null });
    expect(findFeedByKey(t.db, k2)).toBeNull();
  });

  it('keeps uid_ns across regenerate and revoke', () => {
    const u = addUser(t.db, 'anna');
    const on = enable(u.userId);
    const ns = getFeedForUser(t.db, u.userId)!.uidNamespace;
    const re = call(u.userId, 'POST', { action: 'regenerate', revision: on.revision });
    call(u.userId, 'DELETE', { revision: re.json.state.revision });
    enable(u.userId);
    expect(getFeedForUser(t.db, u.userId)!.uidNamespace).toBe(ns);
  });

  it('refuses regenerate and revoke when there is no active link', () => {
    const u = addUser(t.db, 'anna');
    expect(call(u.userId, 'POST', { action: 'regenerate', revision: NO_ROW_REVISION }).status).toBe(409);
    expect(call(u.userId, 'DELETE', { revision: NO_ROW_REVISION }).status).toBe(409);
    expect(getFeedForUser(t.db, u.userId)).toBeNull();
  });

  it('answers 500 server_misconfigured without NEXTAUTH_SECRET and writes nothing', () => {
    const u = addUser(t.db, 'anna');
    const r = call(u.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION }, SAME_ORIGIN, null);
    expect(r.status).toBe(500);
    expect(r.json.error).toBe('server_misconfigured');
    expect(getFeedForUser(t.db, u.userId)).toBeNull();
  });
});

describe('the link is only sent over HTTPS (phase E r2)', () => {
  it('withholds the key on plain HTTP, for reads and for issuing, but still reports that a link exists', () => {
    const u = addUser(t.db, 'anna');
    const on = enable(u.userId);
    const http = { ...SAME_ORIGIN, 'x-forwarded-proto': 'http' };
    const read = call(u.userId, 'GET', undefined, http);
    expect(read.status).toBe(200);
    expect(read.json.state).toMatchObject({ linkStatus: 'active', linkUrl: null, linkWithheld: true });
    const re = call(u.userId, 'POST', { action: 'regenerate', revision: on.revision }, http);
    expect(re.status).toBe(200);
    expect(re.json.state).toMatchObject({ linkStatus: 'active', linkUrl: null, linkWithheld: true });
    expect(JSON.stringify(re.json)).not.toMatch(/externalcalendars/);
    // Over HTTPS the link is back.
    expect(call(u.userId, 'GET').json.state).toMatchObject({ linkWithheld: false, linkUrl: expect.stringMatching(/^https:\/\/cal\.example\.test\/api\/externalcalendars\//) });
  });

  it('the local http://localhost quick start shows the link; the same port reached over the LAN does not', () => {
    const u = addUser(t.db, 'anna');
    const local = 'http://localhost:3000';
    // Next.js fills in X-Forwarded-Proto: http on a direct request.
    const viaLoopback = { ...SAME_ORIGIN, host: 'localhost:3000', 'x-forwarded-proto': 'http' };
    const s0 = call(u.userId, 'GET', undefined, viaLoopback, SECRET, local).json.state;
    const on = call(u.userId, 'POST', { action: 'enable', revision: s0.revision }, viaLoopback, SECRET, local);
    expect(on.status).toBe(200);
    expect(on.json.state).toMatchObject({ linkStatus: 'active', linkWithheld: false, linkUrl: expect.stringMatching(/^https:\/\/cal\.example\.test\/api\/externalcalendars\//) });
    const viaLan = { ...SAME_ORIGIN, host: '192.168.0.10:3000', 'x-forwarded-proto': 'http' };
    expect(call(u.userId, 'GET', undefined, viaLan, SECRET, local).json.state).toMatchObject({ linkUrl: null, linkWithheld: true });
  });

  it('transportIsSecure follows the configured public URL', () => {
    const h = (o: Record<string, string>) => headers(o);
    const pub = 'https://tidrapport.example.test';
    expect(transportIsSecure(h({ 'x-forwarded-proto': 'https', host: 'a.example' }), pub)).toBe(true);
    expect(transportIsSecure(h({ 'x-forwarded-proto': 'https, http' }), pub)).toBe(true);
    expect(transportIsSecure(h({ 'x-forwarded-proto': 'http', host: 'localhost:3000' }), pub)).toBe(false);
    expect(transportIsSecure(h({ host: 'localhost:3000' }), pub)).toBe(false);
    const local = 'http://localhost:3000';
    expect(transportIsSecure(h({ host: 'localhost:3000', 'x-forwarded-proto': 'http' }), local)).toBe(true);
    expect(transportIsSecure(h({ host: '127.0.0.1:3000' }), local)).toBe(true);
    expect(transportIsSecure(h({ host: '[::1]:3000' }), local)).toBe(true);
    expect(transportIsSecure(h({ host: '192.168.0.10:3000' }), local)).toBe(false);
    expect(transportIsSecure(h({ host: 'localhost.evil.example' }), local)).toBe(false);
    // Plain HTTP on a LAN address, or no/invalid public URL: never.
    expect(transportIsSecure(h({ host: '192.168.0.10:3000' }), 'http://192.168.0.10:3000')).toBe(false);
    expect(transportIsSecure(h({ 'x-forwarded-proto': 'https' }), undefined)).toBe(false);
    expect(transportIsSecure(h({ 'x-forwarded-proto': 'https' }), 'not a url')).toBe(false);
  });
});

describe('secret rotation', () => {
  it('reports an active but unreadable link, which still works, and regenerate replaces it', () => {
    const u = addUser(t.db, 'anna');
    const oldKey = issueLink(t.db, u.userId, 'the-old-secret-000000000000000000000000000', '2026-12-01T00:00:00Z');
    const s = stateOf(u.userId);
    expect(s).toMatchObject({ enabled: true, linkStatus: 'unreadable', linkUrl: null });
    expect(findFeedByKey(t.db, oldKey)?.userId).toBe(u.userId);

    const re = call(u.userId, 'POST', { action: 'regenerate', revision: s.revision });
    expect(re.status).toBe(200);
    expect(re.json.state.linkStatus).toBe('active');
    expect(findFeedByKey(t.db, oldKey)).toBeNull();
    expect(findFeedByKey(t.db, keyOf(re.json.state))?.userId).toBe(u.userId);
  });
});

describe('user isolation', () => {
  it('never shows or changes another user\'s feed', () => {
    const a = addUser(t.db, 'anna');
    const b = addUser(t.db, 'bo');
    const sa = enable(a.userId);
    const ka = keyOf(sa);

    // B sees only its own (empty) state.
    const sb = stateOf(b.userId);
    expect(sb).toMatchObject({ enabled: false, linkUrl: null, revision: NO_ROW_REVISION });
    expect(JSON.stringify(sb)).not.toContain(ka);

    // B replaying A's revision acts on B's own row (and conflicts), never on A's.
    expect(call(b.userId, 'POST', { action: 'regenerate', revision: sa.revision }).status).toBe(409);
    expect(call(b.userId, 'DELETE', { revision: sa.revision }).status).toBe(409);
    expect(call(b.userId, 'PUT', prefsBody(sa.revision)).status).toBe(409);
    // Extra fields that look like a target are ignored.
    const sneaky = call(b.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION, userId: a.userId, feedId: 1 });
    expect(sneaky.status).toBe(200);
    expect(findFeedByKey(t.db, keyOf(sneaky.json.state))?.userId).toBe(b.userId);

    expect(findFeedByKey(t.db, ka)?.userId).toBe(a.userId);
    expect(stateOf(a.userId).revision).toBe(sa.revision);
  });
});

describe('preferences', () => {
  it('saves D1-D4 preferences before and after enabling, trimming names', () => {
    const u = addUser(t.db, 'anna');
    const r = call(u.userId, 'PUT', prefsBody(NO_ROW_REVISION, { pastDays: 7, futureDays: 365, includeVacation: true, shiftTitle: '  Kassa  ' }));
    expect(r.status).toBe(200);
    expect(r.json.state).toMatchObject({ enabled: false, calendarName: 'Mitt jobb' });
    expect(r.json.state.preferences).toMatchObject({ pastDays: 7, futureDays: 365, includeVacation: true, shiftTitle: 'Kassa' });
    const on = enable(u.userId);
    expect(on.preferences.futureDays).toBe(365);
  });

  it('stores an empty name as null', () => {
    const u = addUser(t.db, 'anna');
    const r = call(u.userId, 'PUT', { ...prefsBody(NO_ROW_REVISION, { shiftTitle: '   ' }), calendarName: '' });
    expect(r.json.state.calendarName).toBeNull();
    expect(r.json.state.preferences.shiftTitle).toBeNull();
  });

  it.each([
    ['pastDays', { pastDays: 14 }],
    ['pastDays', { pastDays: '30' }],
    ['futureDays', { futureDays: 366 }],
    ['futureDays', { futureDays: 7 }],
    ['includeVacation', { includeVacation: 'true' }],
    ['includeNotes', { includeNotes: 1 }],
    ['shiftTitle', { shiftTitle: 'x'.repeat(61) }],
    ['shiftTitle', { shiftTitle: 'a\r\nBEGIN:VEVENT' }],
    ['shiftTitle', { shiftTitle: 42 }],
  ])('rejects an invalid %s with 400 and writes nothing', (field, over) => {
    const u = addUser(t.db, 'anna');
    const r = call(u.userId, 'PUT', prefsBody(NO_ROW_REVISION, over));
    expect(r.status).toBe(400);
    expect(r.json).toEqual({ error: 'invalid_request', field });
    expect(getFeedForUser(t.db, u.userId)).toBeNull();
  });

  it('rejects a missing or malformed body', () => {
    const u = addUser(t.db, 'anna');
    expect(call(u.userId, 'PUT', BODY_INVALID).json).toEqual({ error: 'invalid_request', field: 'body' });
    expect(call(u.userId, 'PUT', undefined).json).toEqual({ error: 'invalid_request', field: 'body' });
    expect(call(u.userId, 'PUT', [1]).json).toEqual({ error: 'invalid_request', field: 'body' });
    expect(call(u.userId, 'PUT', { calendarName: 'x' }).json).toEqual({ error: 'invalid_request', field: 'revision' });
    expect(call(u.userId, 'PUT', { revision: NO_ROW_REVISION }).json).toEqual({ error: 'invalid_request', field: 'preferences' });
    expect(call(u.userId, 'PUT', { revision: NO_ROW_REVISION, preferences: [] }).json).toEqual({ error: 'invalid_request', field: 'preferences' });
    expect(call(u.userId, 'POST', { revision: NO_ROW_REVISION, action: 'reveal' }).json).toEqual({ error: 'invalid_request', field: 'action' });
  });

  it('a name longer than 60 characters is refused for the calendar name too', () => {
    const u = addUser(t.db, 'anna');
    const r = call(u.userId, 'PUT', { ...prefsBody(NO_ROW_REVISION), calendarName: 'y'.repeat(61) });
    expect(r.json).toEqual({ error: 'invalid_request', field: 'calendarName' });
  });
});

describe('concurrent changes', () => {
  it('two tabs: the second regenerate on the same revision conflicts and gets the current state', () => {
    const u = addUser(t.db, 'anna');
    const on = enable(u.userId);
    const tab1 = call(u.userId, 'POST', { action: 'regenerate', revision: on.revision });
    const tab2 = call(u.userId, 'POST', { action: 'regenerate', revision: on.revision });
    expect(tab1.status).toBe(200);
    expect(tab2.status).toBe(409);
    expect(tab2.json.error).toBe('conflict');
    // The conflict hands back what is live now: tab 1's link, not a third one.
    expect(tab2.json.state.linkUrl).toBe(tab1.json.state.linkUrl);
    expect(findFeedByKey(t.db, keyOf(tab1.json.state))?.userId).toBe(u.userId);
  });

  it('a revoke confirmed against an old link does not revoke the new one', () => {
    const u = addUser(t.db, 'anna');
    const on = enable(u.userId);
    const re = call(u.userId, 'POST', { action: 'regenerate', revision: on.revision });
    const staleRevoke = call(u.userId, 'DELETE', { revision: on.revision });
    expect(staleRevoke.status).toBe(409);
    expect(findFeedByKey(t.db, keyOf(re.json.state))?.userId).toBe(u.userId);
  });

  it('double enable (two tabs, both off) issues one link', () => {
    const u = addUser(t.db, 'anna');
    const first = call(u.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION });
    const second = call(u.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION });
    expect(first.status).toBe(200);
    expect(second.status).toBe(409);
    expect(second.json.state.linkUrl).toBe(first.json.state.linkUrl);
  });

  it('a stale preference save does not overwrite a newer one', () => {
    const u = addUser(t.db, 'anna');
    const s = enable(u.userId);
    const tab1 = call(u.userId, 'PUT', prefsBody(s.revision, { includeNotes: true }));
    const tab2 = call(u.userId, 'PUT', prefsBody(s.revision, { includeNotes: false, pastDays: 90 }));
    expect(tab1.status).toBe(200);
    expect(tab2.status).toBe(409);
    expect(stateOf(u.userId).preferences).toMatchObject({ includeNotes: true, pastDays: 30 });
  });

  it('a stale save that differs only in preferences (same name) still conflicts', () => {
    const u = addUser(t.db, 'anna');
    enable(u.userId);
    const named = call(u.userId, 'PUT', prefsBody(stateOf(u.userId).revision));
    expect(named.status).toBe(200);
    const base = named.json.state.revision;
    expect(call(u.userId, 'PUT', prefsBody(base, { includeNotes: true })).status).toBe(200);
    const stale = call(u.userId, 'PUT', prefsBody(base, { pastDays: 90 }));
    expect(stale.status).toBe(409);
    expect(stateOf(u.userId).preferences).toMatchObject({ includeNotes: true, pastDays: 30 });
  });

  it('enable on the current revision while a link is active is refused and keeps the link', () => {
    const u = addUser(t.db, 'anna');
    const on = enable(u.userId);
    const again = call(u.userId, 'POST', { action: 'enable', revision: on.revision });
    expect(again.status).toBe(409);
    expect(again.json.state.linkUrl).toBe(on.linkUrl);
    expect(findFeedByKey(t.db, keyOf(on))?.userId).toBe(u.userId);
  });

  it('a feed fetch (last_fetched_on) between read and save is not a conflict', () => {
    const u = addUser(t.db, 'anna');
    const s = enable(u.userId);
    t.db.prepare('UPDATE calendar_feeds SET last_fetched_on = ? WHERE user_id = ?').run('2026-12-11', u.userId);
    expect(call(u.userId, 'PUT', prefsBody(s.revision)).status).toBe(200);
    expect(stateOf(u.userId).lastFetchedOn).toBe('2026-12-11');
  });

  it('a write fails cleanly with 500 when the database is locked by another connection', () => {
    const u = addUser(t.db, 'anna');
    const s = enable(u.userId);
    const other = new Database(t.file);
    other.pragma('busy_timeout = 0');
    t.db.pragma('busy_timeout = 0');
    other.prepare('BEGIN IMMEDIATE').run();
    try {
      const r = call(u.userId, 'POST', { action: 'regenerate', revision: s.revision });
      expect(r.status).toBe(500);
      expect(r.json).toEqual({ error: 'internal_error' });
      expect(logs).toEqual(['calendar-feed settings: POST failed (SqliteError)']);
    } finally {
      other.prepare('ROLLBACK').run();
      other.close();
    }
    expect(stateOf(u.userId).revision).toBe(s.revision);
  });
});

describe('the key stays out of logs', () => {
  it('no console call and no logError call ever receives the key', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      const u = addUser(t.db, 'anna');
      const on = enable(u.userId);
      const key = keyOf(on);
      call(u.userId, 'POST', { action: 'regenerate', revision: 'stale' });
      call(u.userId, 'PUT', prefsBody(on.revision, { pastDays: 1 }));
      const seen = [...logs, ...spies.flatMap((s) => s.mock.calls.map((c) => JSON.stringify(c)))].join('\n');
      expect(seen).not.toContain(key);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

describe('link block: CALENDAR_LINK_USER_IDS (order 16b)', () => {
  const UNAVAILABLE = { error: 'Calendar links are not available yet' };

  function as(access: LinkAccess) {
    return (userId: number, method: string, body?: unknown) => call(userId, method, body, SAME_ORIGIN, SECRET, `https://${HOST}`, access);
  }

  it('GET reports linksAvailable per user; unset, invalid and other-id policies report false', () => {
    const a = addUser(t.db, 'anna');
    const b = addUser(t.db, 'bo');
    const list = parseLinkAccess(` ${a.userId} `);
    expect(as(list)(a.userId, 'GET').json.state.linksAvailable).toBe(true);
    expect(as(list)(b.userId, 'GET').json.state.linksAvailable).toBe(false);
    for (const policy of [LINK_ACCESS_NONE, parseLinkAccess(''), parseLinkAccess(`${a.userId},x`)]) {
      expect(as(policy)(a.userId, 'GET').json.state.linksAvailable).toBe(false);
    }
    expect(as(LINK_ACCESS_ALL)(b.userId, 'GET').json.state.linksAvailable).toBe(true);
  });

  it('refuses enable with 403 before any write for unset, empty, malformed and other-id policies', () => {
    const a = addUser(t.db, 'anna');
    const b = addUser(t.db, 'bo');
    // Give the user a row (preferences) so "no write" covers an existing row, not just a missing one.
    const saved = as(LINK_ACCESS_NONE)(a.userId, 'PUT', prefsBody(stateOf(a.userId).revision));
    expect(saved.status).toBe(200);
    const policies = [LINK_ACCESS_NONE, parseLinkAccess(''), parseLinkAccess('  '), parseLinkAccess(`${a.userId},,${b.userId}`), parseLinkAccess(`${b.userId}`)];
    for (const policy of policies) {
      const before = tableDigests(t.db);
      const r = as(policy)(a.userId, 'POST', { action: 'enable', revision: saved.json.state.revision });
      expect(r.status).toBe(403);
      expect(r.json).toMatchObject(UNAVAILABLE);
      expect(r.json.state).toMatchObject({ enabled: false, linksAvailable: false });
      expect(r.headers).toMatchObject(NO_STORE_HEADERS);
      expect(tableDigests(t.db)).toEqual(before);
    }
  });

  it('several allowed users each get a link; an unlisted one does not', () => {
    const a = addUser(t.db, 'anna');
    const b = addUser(t.db, 'bo');
    const c = addUser(t.db, 'cid');
    const policy = parseLinkAccess(`${a.userId}, ${c.userId}`);
    const call2 = as(policy);
    for (const u of [a, c]) {
      const r = call2(u.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION });
      expect(r.status).toBe(200);
      expect(r.json.state).toMatchObject({ linkStatus: 'active', linksAvailable: true });
    }
    const before = tableDigests(t.db);
    expect(call2(b.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION }).status).toBe(403);
    expect(tableDigests(t.db)).toEqual(before);
  });

  it('after the permission is removed: regenerate is 403 with no write, revoke still works, preferences still save', () => {
    const a = addUser(t.db, 'anna');
    const on = as(parseLinkAccess(`${a.userId}`))(a.userId, 'POST', { action: 'enable', revision: NO_ROW_REVISION });
    expect(on.status).toBe(200);
    const removed = as(parseLinkAccess('999'));

    const state = removed(a.userId, 'GET').json.state;
    expect(state).toMatchObject({ enabled: true, linksAvailable: false });

    const before = tableDigests(t.db);
    const re = removed(a.userId, 'POST', { action: 'regenerate', revision: state.revision });
    expect(re.status).toBe(403);
    expect(re.json).toMatchObject(UNAVAILABLE);
    expect(tableDigests(t.db)).toEqual(before);

    const prefs = removed(a.userId, 'PUT', prefsBody(state.revision));
    expect(prefs.status).toBe(200);

    const off = removed(a.userId, 'DELETE', { revision: prefs.json.state.revision });
    expect(off.status).toBe(200);
    expect(off.json.state).toMatchObject({ enabled: false, linkStatus: 'off', linksAvailable: false });
    expect(getFeedForUser(t.db, a.userId)?.linkHash).toBeNull();
  });

  it('checks the policy before the revision: a stale revision from an unlisted user is still 403, not 409', () => {
    const a = addUser(t.db, 'anna');
    const r = as(LINK_ACCESS_NONE)(a.userId, 'POST', { action: 'enable', revision: 'stale' });
    expect(r.status).toBe(403);
  });
});
