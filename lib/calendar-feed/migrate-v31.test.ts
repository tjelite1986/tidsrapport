import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { CALENDAR_FEED_TABLES_SQL, ensureCalendarFeedTables } from './schema';
import { issueLink } from './store';
import { addEntry, addUser, createTestDb, schemaSql, tableDigests, type TestDb } from './test-db';

// Migration v31 (phase C order, requirement 6): idempotent, and every existing table keeps its
// rows and its schema. Runs the real self-contained script, as it would run in the container.

const ROOT = path.join(__dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts/migrate-v31.ts');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const FEED_TABLES = ['calendar_feeds', 'calendar_feed_items', 'sqlite_autoindex_calendar_feeds_1', 'sqlite_autoindex_calendar_feeds_2', 'sqlite_autoindex_calendar_feed_items_1'];

// A failing run becomes a plain test failure. The child's stack frames are left out of the
// message: vitest parses frames found in an error and crashed reading the source map of a tsx
// frame, so the run ended as "Test Run Error" with no failed test (sabotage C37, run 2).
function runMigration(file: string): string {
  const r = spawnSync(TSX, [SCRIPT, file], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) {
    const lines = String(r.stderr).split('\n').filter((l) => l.trim() && !/^\s*at /.test(l));
    throw new Error(`migrate-v31 exited ${r.status ?? r.signal}: ${lines.slice(0, 5).join(' | ').replace(/\(?\/[^\s)]+:\d+(:\d+)?\)?/g, '<path>')}`);
  }
  return r.stdout;
}

function populate(t: TestDb) {
  const a = addUser(t.db, 'anna');
  const b = addUser(t.db, 'bo');
  addEntry(t.db, a, '2026-12-14', '08:00', '16:00', { rate: 210, description: 'Kassa' });
  addEntry(t.db, b, '2026-12-15', null, null, { type: 'sick' });
  t.db.prepare("INSERT INTO vacation_days (user_id, date) VALUES (?, '2026-12-22')").run(a.userId);
  t.db.prepare("INSERT INTO weekly_schedule (user_id, day_of_week, start_time, end_time, week_type) VALUES (?, 2, '07:00', '15:00', 1)").run(b.userId);
  t.db.prepare("INSERT INTO calendar_events (user_id, date, title, created_at, recurrence) VALUES (?, '2026-12-01', 'Möte', '2026-12-01', 'weekly')").run(a.userId);
  t.db.prepare("INSERT INTO schedule_sync_items (user_id, uid, date, start_time, end_time, entry_id) VALUES (?, 'u1', '2026-12-14', '08:00', '16:00', 1)").run(a.userId);
  t.db.prepare("INSERT INTO payslips (user_id, pay_month, gross_pay, net_pay) VALUES (?, '2026-11', 31000, 24000)").run(a.userId);
  return { a, b };
}

let t: TestDb | null = null;
afterEach(() => {
  t?.cleanup();
  t = null;
});

describe('migration v31', { timeout: 60_000 }, () => {
  it('the script inlines exactly the SQL the app applies', () => {
    const src = fs.readFileSync(SCRIPT, 'utf8');
    const inlined = src.match(/const TABLES_SQL = `([\s\S]*?)`;/)![1];
    expect(inlined).toBe(CALENDAR_FEED_TABLES_SQL);
    // Self-contained: imports only better-sqlite3 and path.
    const imports = [...src.matchAll(/^import .* from '([^']+)';/gm)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['better-sqlite3', 'path']);
  });

  it('creates the two tables and leaves every existing row and schema untouched; a second run changes nothing', () => {
    t = createTestDb({ withFeedTables: false });
    populate(t);
    const rowsBefore = tableDigests(t.db);
    const schemaBefore = schemaSql(t.db);
    t.db.pragma('wal_checkpoint(TRUNCATE)');

    const out1 = runMigration(t.file);
    expect(out1).toContain('+ calendar_feeds');
    expect(out1).toContain('+ calendar_feed_items');
    expect(tableDigests(t.db, FEED_TABLES)).toEqual(rowsBefore);
    expect(schemaSql(t.db, FEED_TABLES)).toEqual(schemaBefore);
    const cols = (t.db.pragma('table_info(calendar_feeds)') as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['uid_ns', 'link_hash', 'link_enc', 'enabled']));

    const schemaAfter1 = schemaSql(t.db);
    const out2 = runMigration(t.file);
    expect(out2).toContain('= calendar_feeds');
    expect(out2).toContain('= calendar_feed_items');
    expect(schemaSql(t.db)).toEqual(schemaAfter1);
    expect(tableDigests(t.db, FEED_TABLES)).toEqual(rowsBefore);
  });

  it('runs after the app created the tables on import, and keeps existing feed rows', () => {
    t = createTestDb({ withFeedTables: false });
    const { a } = populate(t);
    ensureCalendarFeedTables(t.db);
    ensureCalendarFeedTables(t.db);
    issueLink(t.db, a.userId, 'test-secret-mig-0000000000000000000000000', '2026-12-11T00:00:00Z');
    const all = tableDigests(t.db);
    t.db.pragma('wal_checkpoint(TRUNCATE)');
    runMigration(t.file);
    expect(tableDigests(t.db)).toEqual(all);
  });

  it('exits cleanly on a database without the base tables', () => {
    t = createTestDb({ withFeedTables: false });
    t.db.exec('DROP TABLE payslips; DROP TABLE schedule_sync_items; DROP TABLE calendar_events; DROP TABLE vacation_days; DROP TABLE weekly_schedule; DROP TABLE user_settings; DROP TABLE time_entries; DROP TABLE projects; DROP TABLE users;');
    expect(runMigration(t.file)).toContain('users table does not exist yet');
    expect(Object.keys(schemaSql(t.db))).toEqual(['sqlite_sequence']);
  });
});
