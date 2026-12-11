import type Database from 'better-sqlite3';
import { addColumnsIfMissing, type ColumnDef } from '../db/add-columns';

// Migration v31 (Calendar Connect 2.2, phase C): the two tables behind the personal ICS
// subscription link. Created on first use by lib/calendar-feed/server.ts as well as by the
// self-contained scripts/migrate-v31.ts. scripts/ cannot import lib/ (the runner image ships
// scripts/ only), so keep the SQL in both places in step; a test compares them.
//
// No existing table is altered. Rollback = DROP TABLE calendar_feed_items, calendar_feeds.

export const CALENDAR_FEED_TABLES_SQL = `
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

/** Columns added after the first v31 draft; empty today, kept so later additions have a home. */
export const CALENDAR_FEED_EXTRA_COLUMNS: ColumnDef[] = [];

export function ensureCalendarFeedTables(db: Pick<Database.Database, 'exec' | 'pragma'>): void {
  db.exec(CALENDAR_FEED_TABLES_SQL);
  addColumnsIfMissing(db, 'calendar_feeds', CALENDAR_FEED_EXTRA_COLUMNS);
}
