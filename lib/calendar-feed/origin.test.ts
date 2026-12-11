import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_ACCESS_ALL } from './access';
import { fetchFeed, headersOf, TEST_FEED_HOST } from './feed-test-utils';
import { handleFeedRequest, NO_STORE_HEADERS, NOT_FOUND_BODY } from './handler';
import { createFeedLimiters } from './limiter';
import { feedHostOf, parseFeedOrigin, requestHostName } from './origin';
import { handleSettingsRequest, NO_ROW_REVISION, type SettingsState } from './settings-api';
import { issueLink } from './store';
import { addUser, createTestDb, type TestDb } from './test-db';

// CALENDAR_FEED_ORIGIN: the feed lives on its own DNS-only host. The settings API builds the
// link only from that origin, and the feed handler answers only on that host.

const APP_URL = 'https://tidrapport.example.test';
const SECRET = 'test-secret-origin-00000000000000000000000000';
const NOW = Date.UTC(2026, 11, 11, 9, 0);

describe('parseFeedOrigin', () => {
  it('accepts a bare https origin on another host, with or without a trailing slash', () => {
    expect(parseFeedOrigin('https://cal.example.test', APP_URL)).toBe('https://cal.example.test');
    expect(parseFeedOrigin('https://cal.example.test/', APP_URL)).toBe('https://cal.example.test');
    expect(parseFeedOrigin('https://cal.mecloud.win', 'https://tidrapport.mecloud.win')).toBe('https://cal.mecloud.win');
  });

  it.each([
    ['http scheme', 'http://cal.example.test'],
    ['webcal scheme', 'webcal://cal.example.test'],
    ['explicit port', 'https://cal.example.test:8443'],
    ['explicit default port', 'https://cal.example.test:443'],
    ['a path', 'https://cal.example.test/feed'],
    ['a path with trailing slash', 'https://cal.example.test/feed/'],
    ['a double slash path', 'https://cal.example.test//'],
    ['a dot path', 'https://cal.example.test/.'],
    ['a query', 'https://cal.example.test/?a=1'],
    ['a query without slash', 'https://cal.example.test?a=1'],
    ['an empty query', 'https://cal.example.test/?'],
    ['a fragment', 'https://cal.example.test/#x'],
    ['an empty fragment', 'https://cal.example.test#'],
    ['userinfo', 'https://user@cal.example.test'],
    ['userinfo with password', 'https://user:pw@cal.example.test'],
    ['an empty string', ''],
    ['leading whitespace', ' https://cal.example.test'],
    ['trailing whitespace', 'https://cal.example.test '],
    ['trailing newline', 'https://cal.example.test\n'],
    ['not a URL', 'cal.example.test'],
    ['the app host', 'https://tidrapport.example.test'],
    ['the app host in upper case', 'https://TIDRAPPORT.Example.TEST'],
  ])('rejects %s', (_label, raw) => {
    expect(parseFeedOrigin(raw, APP_URL)).toBeNull();
  });

  it('rejects undefined and null', () => {
    expect(parseFeedOrigin(undefined, APP_URL)).toBeNull();
    expect(parseFeedOrigin(null, APP_URL)).toBeNull();
  });

  it('rejects the app host when NEXTAUTH_URL is upper case', () => {
    expect(parseFeedOrigin('https://tidrapport.example.test', 'https://TIDRAPPORT.EXAMPLE.TEST/')).toBeNull();
  });

  it('fails closed when NEXTAUTH_URL is missing or unparsable', () => {
    expect(parseFeedOrigin('https://cal.example.test', undefined)).toBeNull();
    expect(parseFeedOrigin('https://cal.example.test', 'not a url')).toBeNull();
  });

  it('host helpers', () => {
    expect(feedHostOf('https://cal.example.test')).toBe('cal.example.test');
    expect(feedHostOf(null)).toBeNull();
    expect(requestHostName('CAL.Example.Test:443')).toBe('cal.example.test');
    expect(requestHostName(null)).toBe('');
  });
});

describe('feed handler: host and key shape are checked before any lookup', () => {
  let t: TestDb;
  beforeEach(() => {
    t = createTestDb();
  });
  afterEach(() => t.cleanup());

  function spyDb() {
    return { prepare: vi.spyOn(t.db, 'prepare'), transaction: vi.spyOn(t.db, 'transaction') };
  }

  function expectUnknownKey404(r: ReturnType<typeof fetchFeed>) {
    expect(r.status).toBe(404);
    expect(r.body).toBe(NOT_FOUND_BODY);
    expect(r.headers).toEqual({ ...NO_STORE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  }

  function validKey(): string {
    const u = addUser(t.db, 'anna');
    return issueLink(t.db, u.userId, SECRET, '2026-12-01T00:00:00Z');
  }

  it('a foreign Host gets the unknown-key 404 and the database is not touched', () => {
    const key = validKey();
    const spy = spyDb();
    for (const host of ['tidrapport.example.test', 'evil.example', 'cal.example.test.evil.example', '', 'cal.example.tes']) {
      expectUnknownKey404(fetchFeed(t.db, key, { nowMs: NOW, headers: { Host: host } }));
    }
    expect(spy.prepare).not.toHaveBeenCalled();
    expect(spy.transaction).not.toHaveBeenCalled();
  });

  it('a missing Host header gets the unknown-key 404 without a lookup', () => {
    const key = validKey();
    const spy = spyDb();
    const r = handleFeedRequest(
      { method: 'GET', key, headers: headersOf({}) },
      { db: t.db, limiters: createFeedLimiters(), linkAccess: LINK_ACCESS_ALL, feedHost: TEST_FEED_HOST, nowMs: NOW }
    );
    expectUnknownKey404(r);
    expect(spy.prepare).not.toHaveBeenCalled();
  });

  it('the feed host with a port or in upper case proceeds', () => {
    const key = validKey();
    for (const host of [TEST_FEED_HOST, `${TEST_FEED_HOST}:443`, 'CAL.Example.TEST', `CAL.EXAMPLE.TEST:8443`]) {
      expect(fetchFeed(t.db, key, { nowMs: NOW, headers: { Host: host } }).status).toBe(200);
    }
  });

  it('the feature unconfigured: every request is the unknown-key 404 without a lookup', () => {
    const key = validKey();
    const spy = spyDb();
    expectUnknownKey404(fetchFeed(t.db, key, { nowMs: NOW, feedHost: null }));
    expectUnknownKey404(fetchFeed(t.db, key, { nowMs: NOW, feedHost: null, headers: { Host: '' } }));
    expect(spy.prepare).not.toHaveBeenCalled();
    expect(spy.transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['42 characters', 'A'.repeat(42)],
    ['44 characters', 'A'.repeat(44)],
    ['a dot', `${'A'.repeat(42)}.`],
    ['a plus', `${'A'.repeat(42)}+`],
    ['a slash', `${'A'.repeat(42)}/`],
    ['a percent', `${'A'.repeat(42)}%`],
    ['a non-ASCII letter', `${'A'.repeat(42)}å`],
    ['empty', ''],
  ])('a key with %s gets the unknown-key 404 without a lookup', (_label, key) => {
    const spy = spyDb();
    expectUnknownKey404(fetchFeed(t.db, key, { nowMs: NOW }));
    expect(spy.prepare).not.toHaveBeenCalled();
    expect(spy.transaction).not.toHaveBeenCalled();
  });

  it('a 43-character key of the allowed alphabet does reach the lookup', () => {
    const spy = spyDb();
    expectUnknownKey404(fetchFeed(t.db, `${'A'.repeat(41)}-_`, { nowMs: NOW }));
    expect(spy.transaction).toHaveBeenCalled();
  });
});

describe('settings API: the link is built from CALENDAR_FEED_ORIGIN only', () => {
  let t: TestDb;
  let logs: string[];
  beforeEach(() => {
    t = createTestDb();
    logs = [];
  });
  afterEach(() => t.cleanup());

  const BASE = {
    host: 'tidrapport.example.test',
    origin: APP_URL,
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/json',
    'x-forwarded-proto': 'https',
  };

  function call(userId: number, method: string, h: Record<string, string>, feedOrigin: string | null, body?: unknown) {
    const r = handleSettingsRequest(
      { method, headers: headersOf(h), userId, body },
      { db: t.db, secret: SECRET, nowIso: '2026-12-11T09:00:00.000Z', logError: (m) => logs.push(m), publicUrl: APP_URL, linkAccess: LINK_ACCESS_ALL, feedOrigin }
    );
    return { status: r.status, body: r.body ?? '', state: (r.body ? JSON.parse(r.body).state : null) as SettingsState };
  }

  function enabledUser(feedOrigin: string | null) {
    const u = addUser(t.db, 'anna');
    const r = call(u.userId, 'POST', BASE, feedOrigin, { action: 'enable', revision: NO_ROW_REVISION });
    expect(r.status).toBe(200);
    return u.userId;
  }

  const SPOOFS: Record<string, Record<string, string>> = {
    host: { host: 'evil.example' },
    'x-forwarded-host': { 'x-forwarded-host': 'evil.example' },
    forwarded: { forwarded: 'for=1.2.3.4;host=evil.example;proto=https' },
    origin: { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' },
    all: { host: 'evil.example:444', 'x-forwarded-host': 'evil.example', forwarded: 'host=evil.example', origin: 'https://evil.example' },
  };

  it.each(Object.entries(SPOOFS))('a spoofed %s header does not change the link', (_label, spoof) => {
    const userId = enabledUser('https://cal.example.test');
    const r = call(userId, 'GET', { ...BASE, ...spoof }, 'https://cal.example.test');
    expect(r.state.linkUrl).toMatch(/^https:\/\/cal\.example\.test\/api\/externalcalendars\/[A-Za-z0-9_-]{43}\/ics$/);
    expect(r.body).not.toContain('evil.example');
    expect(r.body).not.toContain('tidrapport.example.test');
  });

  it('a spoofed X-Forwarded-Proto: http withholds the link instead of changing it', () => {
    const userId = enabledUser('https://cal.example.test');
    const r = call(userId, 'GET', { ...BASE, 'x-forwarded-proto': 'http', 'x-forwarded-host': 'evil.example' }, 'https://cal.example.test');
    expect(r.state).toMatchObject({ linkStatus: 'active', linkUrl: null, linkWithheld: true });
    expect(r.body).not.toMatch(/externalcalendars|evil\.example/);
  });

  it('an unconfigured origin sends no link, even with headers that name a host, and logs once without a value', () => {
    const userId = enabledUser(null);
    const r = call(userId, 'GET', { ...BASE, 'x-forwarded-host': 'evil.example', forwarded: 'host=evil.example' }, null);
    expect(r.state).toMatchObject({ linkStatus: 'active', linkUrl: null, linkWithheld: false, linkUnconfigured: true });
    expect(r.body).not.toMatch(/externalcalendars|evil\.example|tidrapport\.example\.test/);
    const joined = logs.join('\n');
    expect(joined).toContain('CALENDAR_FEED_ORIGIN is missing or invalid');
    expect(joined).not.toMatch(/externalcalendars|https?:\/\//);
  });
});
