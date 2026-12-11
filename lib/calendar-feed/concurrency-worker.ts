import Database from 'better-sqlite3';
import fs from 'fs';
import { LINK_ACCESS_ALL } from './access';
import { createFeedLimiters } from './limiter';
import { handleFeedRequest } from './handler';
import { decryptLinkKey, hashLinkKey } from './link';
import { issueLink, linkAad, revokeLink } from './store';

// Child process for lib/calendar-feed/concurrency.test.ts (not imported by the app). Each
// worker opens its own connection to the same SQLite file, as separate server processes would.
// Prints one JSON line with what it did and saw.

const [mode, file, userIdArg, iterArg, secret, extra] = process.argv.slice(2);
const userId = Number(userIdArg);
const iterations = Number(iterArg);
const db = new Database(file);
db.pragma('busy_timeout = 15000');
db.pragma('foreign_keys = ON');
const now = () => new Date().toISOString();

const result: Record<string, unknown> = { mode, pid: process.pid };

if (mode === 'regen' || mode === 'mixed') {
  const keys: string[] = [];
  let revokes = 0;
  for (let i = 0; i < iterations; i++) {
    if (mode === 'mixed' && i % 3 === 2) {
      revokeLink(db, userId, now());
      revokes++;
    } else {
      keys.push(issueLink(db, userId, secret, now()));
    }
  }
  result.keys = keys;
  result.revokes = revokes;
} else if (mode === 'check') {
  const expectedNs = extra;
  const violations: string[] = [];
  let checks = 0;
  const hashes = new Set<string>();
  let disabledSeen = 0;
  // Runs until the test creates the stop file (written after every writer has exited), with
  // `iterations` ms as a safety cap. Announces itself first so the writers start only after.
  const stopFile = file + '.stop';
  const stopAt = Date.now() + iterations;
  process.stdout.write('READY\n');
  const stmt = db.prepare('SELECT id, uid_ns, enabled, link_hash, link_enc FROM calendar_feeds WHERE user_id = ?');
  while (Date.now() < stopAt && !(checks % 64 === 0 && fs.existsSync(stopFile))) {
    const r = stmt.get(userId) as { id: number; uid_ns: string; enabled: number; link_hash: string | null; link_enc: string | null };
    checks++;
    if (r.link_hash) hashes.add(r.link_hash);
    else disabledSeen++;
    if (r.uid_ns !== expectedNs) violations.push(`uid_ns changed to ${r.uid_ns}`);
    if (r.enabled === 1) {
      if (!r.link_hash || !r.link_enc) violations.push('enabled without hash/enc');
      else {
        const key = decryptLinkKey(r.link_enc, secret, linkAad(r.id));
        if (!key || hashLinkKey(key) !== r.link_hash) violations.push('hash and ciphertext belong to different keys');
      }
    } else if (r.link_hash !== null || r.link_enc !== null) {
      violations.push('disabled with a hash or ciphertext left');
    }
  }
  result.stoppedBySignal = fs.existsSync(stopFile);
  result.checks = checks;
  result.distinctHashes = hashes.size;
  result.disabledSeen = disabledSeen;
  result.violations = violations.slice(0, 10);
  result.violationCount = violations.length;
} else if (mode === 'fetch') {
  // One fetch to record the starting state, then READY; the test starts the editor only after
  // every fetcher is ready, and fetchers keep going until the stop file (written after the
  // editor exited), with `iterations` ms as a safety cap. A fresh limiter per fetch: the
  // per-feed limit (60/h) is tested in handler.test.ts and would turn this loop into 429s.
  const key = extra;
  const stopFile = file + '.stop';
  const stopAt = Date.now() + iterations;
  const statuses: Record<string, number> = {};
  const seqByUid = new Map<string, number>();
  let regressions = 0;
  let increases = 0;
  let fetches = 0;
  const fetchOnce = () => {
    const r = handleFeedRequest(
      { method: 'GET', key, headers: { get: (name) => (name === 'host' ? 'cal.example.test' : null) } },
      { db, limiters: createFeedLimiters(), linkAccess: LINK_ACCESS_ALL, feedHost: 'cal.example.test', nowMs: Date.now(), logError: () => {} }
    );
    fetches++;
    statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    if (r.status !== 200 || !r.body) return;
    for (const m of r.body.matchAll(/UID:(\S+)\r\nDTSTAMP:\S+\r\nLAST-MODIFIED:\S+\r\nSEQUENCE:(\d+)/g)) {
      const seq = Number(m[2]);
      const prev = seqByUid.get(m[1]);
      if (prev !== undefined && seq < prev) regressions++;
      if (prev !== undefined && seq > prev) increases++;
      seqByUid.set(m[1], seq);
    }
  };
  fetchOnce();
  process.stdout.write('READY\n');
  while (Date.now() < stopAt && !fs.existsSync(stopFile)) {
    fetchOnce();
    // Spread fetches out a little so edits land in between.
    const until = Date.now() + 2;
    while (Date.now() < until) {}
  }
  result.stoppedBySignal = fs.existsSync(stopFile);
  result.fetches = fetches;
  result.statuses = statuses;
  result.regressions = regressions;
  result.increases = increases;
} else if (mode === 'edit') {
  const ids = (db.prepare('SELECT id FROM time_entries WHERE user_id = ?').all(userId) as { id: number }[]).map((r) => r.id);
  const times = ['06:00', '07:00', '08:00', '09:00', '10:00'];
  for (let i = 0; i < iterations; i++) {
    db.prepare('UPDATE time_entries SET start_time = ? WHERE id = ?').run(times[i % times.length], ids[i % ids.length]);
    const until = Date.now() + 3;
    while (Date.now() < until) {}
  }
  result.edits = iterations;
}

db.close();
process.stdout.write(JSON.stringify(result) + '\n');
