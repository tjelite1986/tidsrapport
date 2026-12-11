import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptLinkKey, encryptLinkKey, hashLinkKey } from './link';
import {
  deleteCalendarFeedForUser,
  findFeedByKey,
  getFeedForUser,
  issueLink,
  linkAad,
  revealLink,
  revokeLink,
  savePreferences,
} from './store';
import { DEFAULT_PREFERENCES } from './events';
import { addEntry, addUser, createTestDb, tableDigests, type TestDb } from './test-db';

// Synthetic secrets: test values only.
const SECRET_A = 'test-secret-a-0000000000000000000000000000';
const SECRET_B = 'test-secret-b-1111111111111111111111111111';
const NOW = '2026-12-11T10:00:00.000Z';

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

describe('issueLink / revokeLink', () => {
  it('creates the row on first use and resolves the key by hash only', () => {
    const u = addUser(t.db, 'anna');
    const key = issueLink(t.db, u.userId, SECRET_A, NOW);
    const feed = getFeedForUser(t.db, u.userId)!;
    expect(feed.enabled).toBe(true);
    expect(feed.linkHash).toBe(hashLinkKey(key));
    // The plain key is stored nowhere in the row.
    expect(JSON.stringify(t.db.prepare('SELECT * FROM calendar_feeds').all())).not.toContain(key);
    expect(findFeedByKey(t.db, key)?.userId).toBe(u.userId);
    expect(feed.preferences).toEqual(DEFAULT_PREFERENCES);
  });

  it('regenerate: old key stops working at once, new key works, uid_ns unchanged (req 2)', () => {
    const u = addUser(t.db, 'anna');
    const k1 = issueLink(t.db, u.userId, SECRET_A, NOW);
    const ns = getFeedForUser(t.db, u.userId)!.uidNamespace;
    const keys = [k1];
    for (let i = 0; i < 5; i++) keys.push(issueLink(t.db, u.userId, SECRET_A, NOW));
    const last = keys[keys.length - 1];
    for (const k of keys.slice(0, -1)) expect(findFeedByKey(t.db, k)).toBeNull();
    expect(findFeedByKey(t.db, last)).not.toBeNull();
    expect(getFeedForUser(t.db, u.userId)!.uidNamespace).toBe(ns);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('revoke clears hash and ciphertext, keeps uid_ns; re-enable keeps uid_ns too', () => {
    const u = addUser(t.db, 'anna');
    const k1 = issueLink(t.db, u.userId, SECRET_A, NOW);
    const ns = getFeedForUser(t.db, u.userId)!.uidNamespace;
    expect(revokeLink(t.db, u.userId, NOW)).toBe(true);
    const off = getFeedForUser(t.db, u.userId)!;
    expect(off.enabled).toBe(false);
    expect(off.linkHash).toBeNull();
    expect(off.linkEnc).toBeNull();
    expect(findFeedByKey(t.db, k1)).toBeNull();
    expect(revealLink(t.db, u.userId, SECRET_A)).toBeNull();
    const k2 = issueLink(t.db, u.userId, SECRET_A, NOW);
    expect(getFeedForUser(t.db, u.userId)!.uidNamespace).toBe(ns);
    expect(findFeedByKey(t.db, k2)).not.toBeNull();
    expect(findFeedByKey(t.db, k1)).toBeNull();
  });

  it('a disabled row with a hash still left in it does not open (enabled is checked)', () => {
    const u = addUser(t.db, 'anna');
    const key = issueLink(t.db, u.userId, SECRET_A, NOW);
    t.db.prepare('UPDATE calendar_feeds SET enabled = 0').run();
    expect(findFeedByKey(t.db, key)).toBeNull();
  });

  it('refuses to issue without NEXTAUTH_SECRET and writes nothing', () => {
    const u = addUser(t.db, 'anna');
    expect(() => issueLink(t.db, u.userId, undefined, NOW)).toThrow();
    expect(getFeedForUser(t.db, u.userId)).toBeNull();
  });

});

// Sabotage C07 (run 1) removed the early guard and survived: encryptLinkKey throws inside the
// IMMEDIATE transaction, so the row rolled back and the observable DB state was the same. These
// tests pin both layers separately: the guard fails before the database is touched, and the
// transaction alone leaves nothing behind when the encryption step fails.
describe('issueLink without NEXTAUTH_SECRET (C07)', () => {
  const MISSING = [undefined, null, ''] as const;

  it('fails before touching the database: no statement, no transaction, no write lock', () => {
    const u = addUser(t.db, 'anna');
    const prepare = t.db.prepare.bind(t.db);
    const transaction = t.db.transaction.bind(t.db);
    let statements = 0;
    let transactions = 0;
    t.db.prepare = ((sql: string) => {
      statements++;
      return prepare(sql);
    }) as typeof t.db.prepare;
    t.db.transaction = ((fn: (...a: unknown[]) => unknown) => {
      transactions++;
      return transaction(fn);
    }) as typeof t.db.transaction;
    try {
      for (const secret of MISSING) expect(() => issueLink(t.db, u.userId, secret, NOW)).toThrow('NEXTAUTH_SECRET is not set');
    } finally {
      t.db.prepare = prepare as typeof t.db.prepare;
      t.db.transaction = transaction as typeof t.db.transaction;
    }
    expect(statements).toBe(0);
    expect(transactions).toBe(0);
  });

  it('new user: no calendar_feeds or item row, every table byte-identical', () => {
    const u = addUser(t.db, 'anna');
    addEntry(t.db, u, '2026-12-14', '08:00', '16:00');
    const before = tableDigests(t.db);
    for (const secret of MISSING) expect(() => issueLink(t.db, u.userId, secret, NOW)).toThrow();
    expect(tableDigests(t.db)).toEqual(before);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM calendar_feeds').get()).toEqual({ n: 0 });
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM calendar_feed_items').get()).toEqual({ n: 0 });
    expect(t.db.inTransaction).toBe(false);
  });

  it('enabled feed: the live link, ciphertext and uid_ns are untouched and the old key still works', () => {
    const u = addUser(t.db, 'anna');
    const key = issueLink(t.db, u.userId, SECRET_A, NOW);
    const before = tableDigests(t.db);
    for (const secret of MISSING) expect(() => issueLink(t.db, u.userId, secret, '2026-12-12T10:00:00.000Z')).toThrow();
    expect(tableDigests(t.db)).toEqual(before);
    expect(findFeedByKey(t.db, key)?.userId).toBe(u.userId);
    expect(revealLink(t.db, u.userId, SECRET_A)).toBe(key);
  });

  it('revoked feed: stays disabled with no hash and no ciphertext', () => {
    const u = addUser(t.db, 'anna');
    const key = issueLink(t.db, u.userId, SECRET_A, NOW);
    revokeLink(t.db, u.userId, NOW);
    const before = tableDigests(t.db);
    for (const secret of MISSING) expect(() => issueLink(t.db, u.userId, secret, NOW)).toThrow();
    expect(tableDigests(t.db)).toEqual(before);
    const row = t.db.prepare('SELECT enabled, link_hash, link_enc FROM calendar_feeds WHERE user_id = ?').get(u.userId);
    expect(row).toEqual({ enabled: 0, link_hash: null, link_enc: null });
    expect(findFeedByKey(t.db, key)).toBeNull();
  });

  it('the transaction alone rolls back a half-done issue (failure after the row insert)', () => {
    const u = addUser(t.db, 'anna');
    const before = tableDigests(t.db);
    // With a valid secret, make the final UPDATE fail: the INSERT of the new row must not survive.
    t.db.exec(
      "CREATE TEMP TRIGGER fail_issue BEFORE UPDATE OF link_hash ON calendar_feeds BEGIN SELECT RAISE(ABORT, 'injected'); END"
    );
    expect(() => issueLink(t.db, u.userId, SECRET_A, NOW)).toThrow('injected');
    t.db.exec('DROP TRIGGER fail_issue');
    expect(tableDigests(t.db)).toEqual(before);
    expect(getFeedForUser(t.db, u.userId)).toBeNull();
    expect(t.db.inTransaction).toBe(false);
  });
});

describe('malformed keys', () => {
  it('malformed keys never reach the database', () => {
    for (const k of ['', 'abc', 'x'.repeat(44), "' OR 1=1 --".padEnd(43, 'a'), null, 42, undefined]) {
      expect(findFeedByKey(t.db, k)).toBeNull();
    }
  });
});

describe('NEXTAUTH_SECRET rotation at database level (req 7)', () => {
  it('after rotation the link still resolves by hash, cannot be shown, and a regenerate under the new secret can', () => {
    const u = addUser(t.db, 'anna');
    const k1 = issueLink(t.db, u.userId, SECRET_A, NOW);
    const before = getFeedForUser(t.db, u.userId)!;
    expect(revealLink(t.db, u.userId, SECRET_A)).toBe(k1);

    // Rotation: the process now runs with SECRET_B; the DB row is untouched.
    expect(revealLink(t.db, u.userId, SECRET_B)).toBeNull();
    expect(findFeedByKey(t.db, k1)?.id).toBe(before.id);
    const stored = getFeedForUser(t.db, u.userId)!;
    expect(stored.linkHash).toBe(before.linkHash);
    expect(stored.linkEnc).toBe(before.linkEnc);

    const k2 = issueLink(t.db, u.userId, SECRET_B, NOW);
    expect(revealLink(t.db, u.userId, SECRET_B)).toBe(k2);
    expect(revealLink(t.db, u.userId, SECRET_A)).toBeNull();
    expect(findFeedByKey(t.db, k1)).toBeNull();
    expect(getFeedForUser(t.db, u.userId)!.uidNamespace).toBe(before.uidNamespace);
  });

  it('a ciphertext copied onto another user row does not decrypt there', () => {
    const a = addUser(t.db, 'anna');
    const b = addUser(t.db, 'bo');
    const ka = issueLink(t.db, a.userId, SECRET_A, NOW);
    issueLink(t.db, b.userId, SECRET_A, NOW);
    const encA = getFeedForUser(t.db, a.userId)!.linkEnc;
    t.db.prepare('UPDATE calendar_feeds SET link_enc = ? WHERE user_id = ?').run(encA, b.userId);
    expect(revealLink(t.db, b.userId, SECRET_A)).toBeNull();
    expect(revealLink(t.db, a.userId, SECRET_A)).toBe(ka);
  });

  it('a ciphertext that decrypts but does not match the live hash is never shown', () => {
    const u = addUser(t.db, 'anna');
    issueLink(t.db, u.userId, SECRET_A, NOW);
    const feed = getFeedForUser(t.db, u.userId)!;
    const other = 'A'.repeat(43);
    t.db.prepare('UPDATE calendar_feeds SET link_enc = ? WHERE id = ?').run(encryptLinkKey(other, SECRET_A, linkAad(feed.id)), feed.id);
    expect(decryptLinkKey(getFeedForUser(t.db, u.userId)!.linkEnc, SECRET_A, linkAad(feed.id))).toBe(other);
    expect(revealLink(t.db, u.userId, SECRET_A)).toBeNull();
  });
});

describe('preferences', () => {
  it('saves preferences without touching the link or uid_ns', () => {
    const u = addUser(t.db, 'anna');
    const key = issueLink(t.db, u.userId, SECRET_A, NOW);
    const before = getFeedForUser(t.db, u.userId)!;
    const saved = savePreferences(
      t.db,
      u.userId,
      { calendarName: 'Jobb', preferences: { ...DEFAULT_PREFERENCES, includeVacation: true, pastDays: 7, shiftTitle: 'Pass' } },
      NOW
    );
    expect(saved.preferences.includeVacation).toBe(true);
    expect(saved.preferences.pastDays).toBe(7);
    expect(saved.calendarName).toBe('Jobb');
    expect(saved.linkHash).toBe(before.linkHash);
    expect(saved.uidNamespace).toBe(before.uidNamespace);
    expect(findFeedByKey(t.db, key)).not.toBeNull();
  });
});

describe('user deletion (req 7)', () => {
  it('the cascade removes items and the feed, the users row can then go, other users keep theirs', () => {
    const a = addUser(t.db, 'anna');
    const b = addUser(t.db, 'bo');
    const ka = issueLink(t.db, a.userId, SECRET_A, NOW);
    const kb = issueLink(t.db, b.userId, SECRET_A, NOW);
    const fa = getFeedForUser(t.db, a.userId)!;
    const fb = getFeedForUser(t.db, b.userId)!;
    const ins = t.db.prepare(
      "INSERT INTO calendar_feed_items (feed_id, uid, content_hash, sequence, modified_at, event_date, last_seen_on) VALUES (?, ?, 'h', 0, '20261211T100000Z', '2026-12-11', '2026-12-11')"
    );
    ins.run(fa.id, 'day-x-20261211');
    ins.run(fb.id, 'day-y-20261211');

    // Without the cascade, foreign_keys = ON blocks the users delete.
    expect(() => t.db.prepare('DELETE FROM users WHERE id = ?').run(a.userId)).toThrow(/FOREIGN KEY/);

    t.db.transaction(() => {
      deleteCalendarFeedForUser(t.db, a.userId);
      t.db.prepare('DELETE FROM user_settings WHERE user_id = ?').run(a.userId);
      t.db.prepare('DELETE FROM projects WHERE user_id = ?').run(a.userId);
      t.db.prepare('DELETE FROM users WHERE id = ?').run(a.userId);
    })();

    expect(t.db.prepare('SELECT COUNT(*) AS n FROM calendar_feeds WHERE user_id = ?').get(a.userId)).toEqual({ n: 0 });
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM calendar_feed_items WHERE feed_id = ?').get(fa.id)).toEqual({ n: 0 });
    expect(findFeedByKey(t.db, ka)).toBeNull();
    expect(findFeedByKey(t.db, kb)?.userId).toBe(b.userId);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM calendar_feed_items WHERE feed_id = ?').get(fb.id)).toEqual({ n: 1 });
  });

  it('the cascade is a no-op for a user without a feed and touches no other table', () => {
    const a = addUser(t.db, 'anna');
    addEntry(t.db, a, '2026-12-11', '08:00', '16:00');
    const before = tableDigests(t.db);
    deleteCalendarFeedForUser(t.db, a.userId);
    expect(tableDigests(t.db)).toEqual(before);
  });

  it('/api/users DELETE calls the cascade inside its transaction, before the users row goes', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../app/api/users/route.ts'), 'utf8');
    const tx = src.slice(src.indexOf('const cascadeDelete'), src.indexOf('cascadeDelete(id)'));
    const call = tx.indexOf('deleteCalendarFeedForUser(');
    expect(call).toBeGreaterThan(0);
    expect(call).toBeLessThan(tx.indexOf("DELETE FROM users WHERE id = ?"));
  });
});
