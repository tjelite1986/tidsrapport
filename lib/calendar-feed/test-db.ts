import Database from 'better-sqlite3';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureCalendarFeedTables } from './schema';

// Test helper for the calendar feed's DB tests (not imported by the app). Builds the subset of
// the production schema the feed touches, on a temporary file, with synthetic data only.

export const CORE_SCHEMA_SQL = `
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', salary_type TEXT NOT NULL DEFAULT 'hourly',
  hourly_rate REAL, monthly_salary REAL, overtime_rate REAL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  description TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE time_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
  project_id INTEGER NOT NULL REFERENCES projects(id), date TEXT NOT NULL, hours REAL NOT NULL,
  start_time TEXT, end_time TEXT, break_minutes INTEGER DEFAULT 0, break_periods TEXT,
  entry_type TEXT NOT NULL DEFAULT 'work', overtime_type TEXT NOT NULL DEFAULT 'none', description TEXT,
  task_segments TEXT, hourly_rate_override REAL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE user_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  custom_hourly_rate REAL, employee_name TEXT, bank_account TEXT,
  schedule_reference_date TEXT, schedule_week_count INTEGER DEFAULT 2, schedule_ics_url TEXT
);
CREATE TABLE weekly_schedule (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), day_of_week INTEGER NOT NULL,
  start_time TEXT NOT NULL, end_time TEXT NOT NULL, break_minutes INTEGER NOT NULL DEFAULT 0,
  week_type INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE vacation_days (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
  note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE calendar_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
  start_time TEXT, end_time TEXT, title TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL,
  recurrence TEXT NOT NULL DEFAULT 'none', recurrence_until TEXT, excluded_dates TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE schedule_sync_items (
  user_id INTEGER NOT NULL, uid TEXT NOT NULL, date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
  description TEXT, entry_id INTEGER, PRIMARY KEY (user_id, uid)
);
CREATE TABLE payslips (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), pay_month TEXT NOT NULL,
  gross_pay REAL, net_pay REAL
);
`;

export interface TestDb {
  db: Database.Database;
  file: string;
  cleanup(): void;
}

/** A fresh temporary database with the core schema; feed tables too unless `withFeedTables` is false. */
export function createTestDb(opts: { withFeedTables?: boolean } = {}): TestDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calfeed-'));
  const file = path.join(dir, 'test.db');
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 15000');
  db.pragma('foreign_keys = ON');
  db.exec(CORE_SCHEMA_SQL);
  if (opts.withFeedTables !== false) ensureCalendarFeedTables(db);
  return {
    db,
    file,
    cleanup() {
      db.close();
      // Only the directory this helper created.
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function addUser(db: Database.Database, name: string): { userId: number; projectId: number } {
  const userId = Number(
    db.prepare("INSERT INTO users (name, email, password_hash, hourly_rate) VALUES (?, ?, 'x', 187.5)").run(name, `${name}@example.test`, ).lastInsertRowid
  );
  const projectId = Number(db.prepare("INSERT INTO projects (user_id, name) VALUES (?, 'Arbete')").run(userId).lastInsertRowid);
  db.prepare("INSERT INTO user_settings (user_id, custom_hourly_rate, employee_name, bank_account) VALUES (?, 199.25, ?, '1234-5678')").run(
    userId,
    `${name} Payroll-Name`
  );
  return { userId, projectId };
}

export function addEntry(
  db: Database.Database,
  u: { userId: number; projectId: number },
  date: string,
  start: string | null,
  end: string | null,
  extra: { type?: string; description?: string | null; hours?: number; breakMinutes?: number; rate?: number | null } = {}
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO time_entries (user_id, project_id, date, hours, start_time, end_time, break_minutes, entry_type, description, hourly_rate_override)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(u.userId, u.projectId, date, extra.hours ?? 8, start, end, extra.breakMinutes ?? 0, extra.type ?? 'work', extra.description ?? null, extra.rate ?? null)
      .lastInsertRowid
  );
}

/** SHA-256 per table over every row in rowid order; for "nothing else changed" checks. */
export function tableDigests(db: Database.Database, exclude: string[] = []): Record<string, string> {
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]
  ).map((t) => t.name);
  const out: Record<string, string> = {};
  for (const t of tables) {
    if (exclude.includes(t)) continue;
    const rows = db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all();
    out[t] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }
  return out;
}

/** CREATE statements of every table and index, for "schema unchanged" checks. */
export function schemaSql(db: Database.Database, exclude: string[] = []): Record<string, string> {
  const rows = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name")
    .all() as { name: string; sql: string }[];
  return Object.fromEntries(rows.filter((r) => !exclude.includes(r.name) && !exclude.some((e) => r.name.includes(e))).map((r) => [r.name, r.sql]));
}
