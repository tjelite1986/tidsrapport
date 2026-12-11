import type Database from 'better-sqlite3';
import { RECURRENCES, occurrencesInRange, type Recurrence } from '../calendar-events/recurrence';
import type { Rotation, ShiftTemplate } from '../schedule/rotation';
import { feedWindow, type FeedCalendarEvent, type FeedEntry, type FeedInput } from './events';
import { addDays } from './stockholm-time';
import type { FeedRow } from './store';

// The only database reads behind a calendar feed (Calendar Connect 2.2, phase C).
//
// Isolation: the single input is the feed row the link resolved to, and every query below
// is bound to that row's user_id. Nothing here reads a request parameter, a session or
// another user's id. Read-only: no statement in this file writes (supplementary
// requirement 8; the only writes of a fetch are calendar_feed_items and last_fetched_on).
//
// Never read: pay, rates, payslips, names, e-mail. Sick and VAB rows are read only so they
// block a rotation projection on their date; events.ts never exports them.

type Db = Database.Database;

// Vacation runs are keyed by their first date and sized by their length, so the read reaches
// a year past each window edge; otherwise a run crossing the edge would change UID or DTEND
// as the window slides.
const VACATION_MARGIN_DAYS = 366;
const MAX_EVENTS = 1000;

function tableExists(db: Db, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function columnNames(db: Db, table: string): Set<string> {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
}

export function collectFeedInput(db: Db, feed: FeedRow, today: string): FeedInput {
  const userId = feed.userId;
  const prefs = feed.preferences;
  const { from, to } = feedWindow(today, prefs);

  const hasSync = tableExists(db, 'schedule_sync_items');
  const entryRows = db
    .prepare(
      `SELECT te.id, te.date, te.start_time AS startTime, te.end_time AS endTime, te.hours,
              te.break_minutes AS breakMinutes, te.break_periods AS breakPeriods,
              te.entry_type AS entryType, te.description,
              ${hasSync ? 'EXISTS (SELECT 1 FROM schedule_sync_items s WHERE s.user_id = te.user_id AND s.entry_id = te.id)' : '0'} AS synced,
              ${hasSync ? '(SELECT s.description FROM schedule_sync_items s WHERE s.user_id = te.user_id AND s.entry_id = te.id ORDER BY s.uid LIMIT 1)' : 'NULL'} AS department
         FROM time_entries te
        WHERE te.user_id = ? AND te.date >= ? AND te.date <= ?
        ORDER BY te.id`
    )
    .all(userId, from, to) as (Omit<FeedEntry, 'synced'> & { synced: number })[];
  const entries: FeedEntry[] = entryRows.map((r) => ({ ...r, synced: r.synced === 1 }));

  const vacationDates = (
    db
      .prepare('SELECT DISTINCT date FROM vacation_days WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date')
      .all(userId, addDays(from, -VACATION_MARGIN_DAYS), addDays(to, VACATION_MARGIN_DAYS)) as { date: string }[]
  ).map((r) => r.date);

  const calendarEvents = prefs.includeCalendarEvents ? readCalendarEvents(db, userId, from, to) : [];
  const rotation = prefs.includeRotation ? readRotation(db, userId) : {};

  return { uidNamespace: feed.uidNamespace, today, preferences: prefs, entries, vacationDates, calendarEvents, rotation };
}

function readCalendarEvents(db: Db, userId: number, from: string, to: string): FeedCalendarEvent[] {
  if (!tableExists(db, 'calendar_events')) return [];
  const recurring = columnNames(db, 'calendar_events').has('recurrence');
  const rows = db
    .prepare(
      recurring
        ? `SELECT id, date, start_time AS startTime, end_time AS endTime, title, note, recurrence,
                  recurrence_until AS recurrenceUntil, excluded_dates AS excludedDates
             FROM calendar_events
            WHERE user_id = ? AND date <= ?
              AND (date >= ? OR (recurrence != 'none' AND (recurrence_until IS NULL OR recurrence_until >= ?)))
            ORDER BY id`
        : `SELECT id, date, start_time AS startTime, end_time AS endTime, title, note
             FROM calendar_events WHERE user_id = ? AND date <= ? AND date >= ? ORDER BY id`
    )
    .all(...(recurring ? [userId, to, from, from] : [userId, to, from])) as {
    id: number;
    date: string;
    startTime: string | null;
    endTime: string | null;
    title: string;
    note: string | null;
    recurrence?: string;
    recurrenceUntil?: string | null;
    excludedDates?: string | null;
  }[];

  const out: FeedCalendarEvent[] = [];
  for (const r of rows) {
    const recurrence = (RECURRENCES as readonly string[]).includes(r.recurrence ?? 'none')
      ? ((r.recurrence ?? 'none') as Recurrence)
      : 'none';
    const dates = occurrencesInRange(
      { date: r.date, recurrence, recurrenceUntil: r.recurrenceUntil ?? null, excludedDates: readExcluded(r.excludedDates) },
      from,
      to
    );
    for (const date of dates) {
      out.push({ id: r.id, date, startTime: r.startTime, endTime: r.endTime, title: r.title, note: r.note });
      if (out.length >= MAX_EVENTS) return out;
    }
  }
  return out;
}

function readExcluded(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === 'string') : [];
  } catch {
    return [];
  }
}

/** Same shape as GET /api/schedule: week_type 0-3 = A-D, missing days are days off. */
function readRotation(db: Db, userId: number): Rotation<ShiftTemplate> {
  const rows = db
    .prepare('SELECT day_of_week, start_time, end_time, break_minutes, week_type FROM weekly_schedule WHERE user_id = ?')
    .all(userId) as { day_of_week: number; start_time: string; end_time: string; break_minutes: number | null; week_type: number | null }[];
  const weeks: ShiftTemplate[][] = [0, 1, 2, 3].map(() =>
    Array.from({ length: 7 }, (_, i) => ({ dayOfWeek: i, startTime: '', endTime: '', breakMinutes: 0 }))
  );
  for (const r of rows) {
    const t = r.week_type != null && r.week_type >= 0 && r.week_type <= 3 ? r.week_type : 0;
    if (r.day_of_week < 0 || r.day_of_week > 6) continue;
    weeks[t][r.day_of_week] = {
      dayOfWeek: r.day_of_week,
      startTime: r.start_time || '',
      endTime: r.end_time || '',
      breakMinutes: r.break_minutes ?? 0,
    };
  }
  const settings = db
    .prepare('SELECT schedule_reference_date AS referenceDate, schedule_week_count AS weekCount FROM user_settings WHERE user_id = ?')
    .get(userId) as { referenceDate: string | null; weekCount: number | null } | undefined;
  return {
    A: weeks[0],
    B: weeks[1],
    C: weeks[2],
    D: weeks[3],
    referenceDate: settings?.referenceDate ?? null,
    weekCount: settings?.weekCount === 4 ? 4 : 2,
  };
}
