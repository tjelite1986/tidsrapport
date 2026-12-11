import type Database from 'better-sqlite3';
import { DEFAULT_PREFERENCES, type FeedPreferences } from './events';
import {
  decryptLinkKey,
  encryptLinkKey,
  generateLinkKey,
  generateUidNamespace,
  hashLinkKey,
  isWellFormedLinkKey,
} from './link';

// Storage for the personal calendar subscription (Calendar Connect 2.2, phase C).
//
// Every function takes the database handle, so the tests run on a temporary file and the
// app passes the shared connection (lib/calendar-feed/server.ts).
//
// Atomicity (supplementary requirement 3 of the phase C order): issuing, regenerating and
// revoking a link each run in one IMMEDIATE transaction, which takes SQLite's write lock
// before the first read. link_hash and link_enc are always written together in one UPDATE,
// so no reader ever sees the hash of one key next to the ciphertext of another, and two
// concurrent regenerations serialize: the later one wins and only its key is valid.
//
// uid_ns is written once, when the row is created, and never by any later statement in this
// file (supplementary requirement 2): regenerating or revoking the link keeps every event
// UID, so a re-subscribed calendar updates the same events instead of duplicating them.

type Db = Database.Database;

export interface FeedRow {
  id: number;
  userId: number;
  uidNamespace: string;
  enabled: boolean;
  linkHash: string | null;
  linkEnc: string | null;
  linkCreatedAt: string | null;
  calendarName: string | null;
  preferences: FeedPreferences;
  lastFetchedOn: string | null;
}

interface RawFeedRow {
  id: number;
  user_id: number;
  uid_ns: string;
  enabled: number;
  link_hash: string | null;
  link_enc: string | null;
  link_created_at: string | null;
  calendar_name: string | null;
  shift_title: string | null;
  show_department: number;
  include_rotation: number;
  include_vacation: number;
  include_events: number;
  include_breaks: number;
  include_notes: number;
  past_days: number;
  future_days: number;
  last_fetched_on: string | null;
}

const FEED_COLUMNS = `id, user_id, uid_ns, enabled, link_hash, link_enc, link_created_at, calendar_name,
  shift_title, show_department, include_rotation, include_vacation, include_events, include_breaks,
  include_notes, past_days, future_days, last_fetched_on`;

function toFeedRow(r: RawFeedRow): FeedRow {
  return {
    id: r.id,
    userId: r.user_id,
    uidNamespace: r.uid_ns,
    enabled: r.enabled === 1,
    linkHash: r.link_hash,
    linkEnc: r.link_enc,
    linkCreatedAt: r.link_created_at,
    calendarName: r.calendar_name,
    preferences: {
      pastDays: r.past_days,
      futureDays: r.future_days,
      includeRotation: r.include_rotation === 1,
      includeVacation: r.include_vacation === 1,
      includeCalendarEvents: r.include_events === 1,
      includeBreaks: r.include_breaks === 1,
      includeNotes: r.include_notes === 1,
      showDepartment: r.show_department === 1,
      shiftTitle: r.shift_title,
    },
    lastFetchedOn: r.last_fetched_on,
  };
}

/** Additional authenticated data for link_enc: a ciphertext only decrypts on its own row. */
export function linkAad(feedId: number): string {
  return `calendar-feed:${feedId}`;
}

export function getFeedForUser(db: Db, userId: number): FeedRow | null {
  const r = db.prepare(`SELECT ${FEED_COLUMNS} FROM calendar_feeds WHERE user_id = ?`).get(userId) as RawFeedRow | undefined;
  return r ? toFeedRow(r) : null;
}

/**
 * The enabled feed a link key opens, or null. Malformed, unknown, revoked and disabled keys
 * all return null, so the route can answer them identically.
 */
export function findFeedByKey(db: Db, key: unknown): FeedRow | null {
  if (!isWellFormedLinkKey(key)) return null;
  const r = db
    .prepare(`SELECT ${FEED_COLUMNS} FROM calendar_feeds WHERE link_hash = ? AND enabled = 1`)
    .get(hashLinkKey(key)) as RawFeedRow | undefined;
  return r ? toFeedRow(r) : null;
}

function insertFeedRow(db: Db, userId: number, nowIso: string): number {
  const p = DEFAULT_PREFERENCES;
  const info = db
    .prepare(
      `INSERT INTO calendar_feeds (user_id, uid_ns, enabled, include_rotation, past_days, future_days, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?, ?, ?)`
    )
    .run(userId, generateUidNamespace(), p.includeRotation ? 1 : 0, p.pastDays, p.futureDays, nowIso, nowIso);
  return Number(info.lastInsertRowid);
}

/**
 * Turns the feed on with a fresh link and returns the new key. Creates the row on first use
 * (that is the only place uid_ns is set). Any earlier key stops working in the same statement.
 * Used for both "enable" and "regenerate".
 */
export function issueLink(db: Db, userId: number, secret: string | undefined | null, nowIso: string): string {
  if (!secret) throw new Error('NEXTAUTH_SECRET is not set');
  const run = db.transaction(() => {
    const existing = db.prepare('SELECT id FROM calendar_feeds WHERE user_id = ?').get(userId) as { id: number } | undefined;
    const feedId = existing ? existing.id : insertFeedRow(db, userId, nowIso);
    const key = generateLinkKey();
    const enc = encryptLinkKey(key, secret, linkAad(feedId));
    db.prepare(
      `UPDATE calendar_feeds
          SET enabled = 1, link_hash = ?, link_enc = ?, link_created_at = ?, updated_at = ?
        WHERE id = ?`
    ).run(hashLinkKey(key), enc, nowIso, nowIso, feedId);
    return key;
  });
  return run.immediate();
}

/** Disables the feed and destroys the link (hash and ciphertext). Keeps uid_ns and item state. */
export function revokeLink(db: Db, userId: number, nowIso: string): boolean {
  const run = db.transaction(() =>
    db
      .prepare(
        `UPDATE calendar_feeds SET enabled = 0, link_hash = NULL, link_enc = NULL, link_created_at = NULL, updated_at = ?
          WHERE user_id = ?`
      )
      .run(nowIso, userId).changes > 0
  );
  return run.immediate();
}

/**
 * The current key for redisplay, or null when there is none or it cannot be decrypted (for
 * example after NEXTAUTH_SECRET was rotated; the link itself keeps working, see link.ts).
 */
export function revealLink(db: Db, userId: number, secret: string | undefined | null): string | null {
  const feed = getFeedForUser(db, userId);
  if (!feed || !feed.enabled || !feed.linkEnc || !feed.linkHash) return null;
  const key = decryptLinkKey(feed.linkEnc, secret ?? null, linkAad(feed.id));
  // A ciphertext that decrypts to a key whose hash is not the live one is never shown.
  return key && hashLinkKey(key) === feed.linkHash ? key : null;
}

export interface FeedSettingsInput {
  calendarName: string | null;
  preferences: FeedPreferences;
}

/** Saves preferences. Creates a disabled row on first use, so preferences can precede the link. */
export function savePreferences(db: Db, userId: number, input: FeedSettingsInput, nowIso: string): FeedRow {
  const p = input.preferences;
  const run = db.transaction(() => {
    const existing = db.prepare('SELECT id FROM calendar_feeds WHERE user_id = ?').get(userId) as { id: number } | undefined;
    const feedId = existing ? existing.id : insertFeedRow(db, userId, nowIso);
    db.prepare(
      `UPDATE calendar_feeds
          SET calendar_name = ?, shift_title = ?, show_department = ?, include_rotation = ?, include_vacation = ?,
              include_events = ?, include_breaks = ?, include_notes = ?, past_days = ?, future_days = ?, updated_at = ?
        WHERE id = ?`
    ).run(
      input.calendarName,
      p.shiftTitle,
      p.showDepartment ? 1 : 0,
      p.includeRotation ? 1 : 0,
      p.includeVacation ? 1 : 0,
      p.includeCalendarEvents ? 1 : 0,
      p.includeBreaks ? 1 : 0,
      p.includeNotes ? 1 : 0,
      p.pastDays,
      p.futureDays,
      nowIso,
      feedId
    );
  });
  run.immediate();
  return getFeedForUser(db, userId)!;
}

/** Records the local date of a fetch, at most one write per feed and day. */
export function markFetched(db: Db, feedId: number, today: string): void {
  db.prepare(
    'UPDATE calendar_feeds SET last_fetched_on = ? WHERE id = ? AND (last_fetched_on IS NULL OR last_fetched_on <> ?)'
  ).run(today, feedId, today);
}

/** User-deletion cascade: items first (FK), then the feed row. Call inside the caller's transaction. */
export function deleteCalendarFeedForUser(db: Db, userId: number): void {
  db.prepare('DELETE FROM calendar_feed_items WHERE feed_id IN (SELECT id FROM calendar_feeds WHERE user_id = ?)').run(userId);
  db.prepare('DELETE FROM calendar_feeds WHERE user_id = ?').run(userId);
}
