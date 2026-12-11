import Database from 'better-sqlite3';
import path from 'path';

// Migration v31 (Calendar Connect 2.2): calendar_feeds + calendar_feed_items for the personal
// ICS subscription link. Creates two new tables and alters nothing else.
//
// The SQL is inlined on purpose: the runner image ships scripts/ but not lib/, so importing
// lib/calendar-feed/schema.ts would make this script unrunnable in the container. Keep the
// two copies in step; lib/calendar-feed/migrate-v31.test.ts fails when they differ.
//
// Idempotent: CREATE TABLE IF NOT EXISTS only, in one transaction. Running it twice, or after
// the app has already created the tables on import, changes nothing.
// Rollback: DROP TABLE calendar_feed_items; DROP TABLE calendar_feeds; (nothing else reads them).

const TABLES_SQL = `
CREATE TABLE IF NOT EXISTS calendar_feeds (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL UNIQUE REFERENCES users(id),
  uid_ns           TEXT NOT NULL,
  enabled          INTEGER NOT NULL DEFAULT 0,
  link_hash        TEXT UNIQUE,
  link_enc         TEXT,
  link_created_at  TEXT,
  calendar_name    TEXT,
  shift_title      TEXT,
  show_department  INTEGER NOT NULL DEFAULT 0,
  include_rotation INTEGER NOT NULL DEFAULT 1,
  include_vacation INTEGER NOT NULL DEFAULT 0,
  include_events   INTEGER NOT NULL DEFAULT 0,
  include_breaks   INTEGER NOT NULL DEFAULT 0,
  include_notes    INTEGER NOT NULL DEFAULT 0,
  past_days        INTEGER NOT NULL DEFAULT 30,
  future_days      INTEGER NOT NULL DEFAULT 90,
  last_fetched_on  TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_feed_items (
  feed_id      INTEGER NOT NULL REFERENCES calendar_feeds(id),
  uid          TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  sequence     INTEGER NOT NULL DEFAULT 0,
  modified_at  TEXT NOT NULL,
  event_date   TEXT NOT NULL,
  present      INTEGER NOT NULL DEFAULT 1,
  last_seen_on TEXT NOT NULL,
  PRIMARY KEY (feed_id, uid)
);
`;

const dbPath = process.argv[2] || path.join(process.cwd(), 'data/tidsrapport.db');
const db = new Database(dbPath);

console.log(`Running migration v31 on: ${dbPath}`);

db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 15000');
db.pragma('foreign_keys = ON');

const users = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").all();
if (users.length === 0) {
  console.log('users table does not exist yet — run the earlier migrations first');
  db.close();
  process.exit(0);
}

const before = new Set(
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name)
);
db.transaction(() => db.exec(TABLES_SQL)).immediate();

for (const table of ['calendar_feeds', 'calendar_feed_items']) {
  const cols = (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
  console.log(`  ${before.has(table) ? '=' : '+'} ${table}: ${cols.join(', ')}`);
}

db.close();
