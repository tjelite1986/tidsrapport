import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { findFeedByKey, getFeedForUser, issueLink } from './store';
import { addEntry, addUser, createTestDb, type TestDb } from './test-db';

// Phase C order, requirement 3: regenerate and revoke are atomic also under concurrent requests.
// better-sqlite3 is synchronous, so concurrency inside one process proves nothing; these tests
// run several OS processes with their own connections against one database file.

const ROOT = path.join(__dirname, '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const WORKER = path.join(__dirname, 'concurrency-worker.ts');
const SECRET = 'test-secret-conc-0000000000000000000000000';

function worker(args: string[], onReady?: () => void): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const p = spawn(TSX, [WORKER, ...args], { cwd: ROOT });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => {
      out += d;
      if (onReady && out.includes('READY\n')) {
        onReady();
        onReady = undefined;
      }
    });
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => (code === 0 ? resolve(JSON.parse(out.trim().split('\n').pop()!)) : reject(new Error(`worker ${args[0]} exit ${code}: ${err}`))));
  });
}

let t: TestDb | null = null;
afterEach(() => {
  t?.cleanup();
  t = null;
});

describe('concurrent regenerate / revoke (separate processes)', () => {
  it('readers never see a half-written link, uid_ns never changes, at most one key is ever valid', async () => {
    t = createTestDb();
    const u = addUser(t.db, 'anna');
    const first = issueLink(t.db, u.userId, SECRET, '2026-12-11T00:00:00Z');
    const ns = getFeedForUser(t.db, u.userId)!.uidNamespace;
    const id = String(u.userId);

    // Readers first; writers start once both readers are reading; readers stop after the
    // last writer exits. So every write happens while both readers are running.
    let ready = 0;
    let releaseWriters!: () => void;
    const readersReady = new Promise<void>((r) => (releaseWriters = r));
    const onReady = () => ++ready === 2 && releaseWriters();
    const checkers = [
      worker(['check', t.file, id, '50000', SECRET, ns], onReady),
      worker(['check', t.file, id, '50000', SECRET, ns], onReady),
    ];
    await readersReady;
    const writers = await Promise.all([
      worker(['regen', t.file, id, '150', SECRET]),
      worker(['regen', t.file, id, '150', SECRET]),
      worker(['mixed', t.file, id, '150', SECRET]),
      worker(['mixed', t.file, id, '150', SECRET]),
    ]);
    fs.writeFileSync(t.file + '.stop', '');
    const results = [...writers, ...(await Promise.all(checkers))];
    const checkResults = results.filter((r) => r.mode === 'check');
    for (const c of checkResults) {
      expect(c.violations).toEqual([]);
      expect(c.stoppedBySignal).toBe(true);
      // Proof of overlap: each reader saw many different live links and some revoked states
      // while the writers ran, so the invariant was checked against real interleavings.
      expect(c.distinctHashes).toBeGreaterThan(20);
      expect(c.disabledSeen).toBeGreaterThan(0);
    }
    if (process.env.CALENDAR_FEED_EVIDENCE) {
      console.info('regen/revoke overlap', JSON.stringify(checkResults.map(({ checks, distinctHashes, disabledSeen }) => ({ checks, distinctHashes, disabledSeen }))));
    }
    const keys: string[] = [first, ...results.flatMap((r) => (r.keys as string[]) ?? [])];
    expect(keys.length).toBe(1 + 150 + 150 + 100 + 100);
    expect(new Set(keys).size).toBe(keys.length);
    const valid = keys.filter((k) => findFeedByKey(t!.db, k) !== null);
    const final = getFeedForUser(t.db, u.userId)!;
    expect(valid.length).toBe(final.enabled ? 1 : 0);
    expect(final.uidNamespace).toBe(ns);
  }, 60_000);

  it('concurrent fetches while shifts are edited: no errors, SEQUENCE never goes backwards', async () => {
    t = createTestDb();
    const u = addUser(t.db, 'anna');
    for (const d of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']) addEntry(t.db, u, d, '08:00', '16:00');
    // A window wide enough to keep the entries in view whatever the real date is during the test.
    t.db.prepare('INSERT INTO calendar_feeds (user_id, uid_ns, created_at, updated_at) VALUES (?, ?, ?, ?)').run(u.userId, 'abc123abc123', 'x', 'x');
    t.db.prepare('UPDATE calendar_feeds SET past_days = 90, future_days = 365').run();
    const key = issueLink(t.db, u.userId, SECRET, '2026-12-11T00:00:00Z');
    const id = String(u.userId);
    // Move the shifts next to "today" so they are inside the window when the workers run.
    const today = new Date();
    const iso = (n: number) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    t.db.prepare('SELECT id FROM time_entries').all().forEach((r: any, i) => t!.db.prepare('UPDATE time_entries SET date = ? WHERE id = ?').run(iso(i + 1), r.id));

    // Fetchers record a starting state and announce READY; the editor starts only then; the
    // fetchers stop after the editor exited. So every edit happens while all three fetch.
    let ready = 0;
    let releaseEditor!: () => void;
    const fetchersReady = new Promise<void>((r) => (releaseEditor = r));
    const onReady = () => ++ready === 3 && releaseEditor();
    const fetchers = [0, 1, 2].map(() => worker(['fetch', t!.file, id, '50000', SECRET, key], onReady));
    await fetchersReady;
    const editor = await worker(['edit', t.file, id, '60', SECRET]);
    fs.writeFileSync(t.file + '.stop', '');
    const results = await Promise.all(fetchers);
    expect(editor.edits).toBe(60);
    for (const f of results) {
      expect(f.stoppedBySignal).toBe(true);
      expect(Object.keys(f.statuses)).toEqual(['200']);
      expect(f.regressions).toBe(0);
    }
    if (process.env.CALENDAR_FEED_EVIDENCE) {
      console.info('fetch/edit overlap', JSON.stringify(results.map(({ fetches, increases, statuses }) => ({ fetches, increases, statuses }))));
    }
    // Proof of overlap: fetchers saw SEQUENCE rise while the editor ran.
    expect(results.reduce((n, f) => n + f.increases, 0)).toBeGreaterThan(0);
    const seqs = t.db.prepare('SELECT uid, sequence FROM calendar_feed_items').all() as { uid: string; sequence: number }[];
    expect(seqs.length).toBe(4);
    expect(seqs.some((s) => s.sequence > 0)).toBe(true);
  }, 60_000);
});
