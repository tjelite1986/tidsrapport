import type Database from 'better-sqlite3';
import { eventContentHash, MAX_PAST_DAYS, nextItemState, type FeedEvent, type ItemState } from './events';
import type { IcsEvent } from './ics';
import { addDays } from './stockholm-time';

// Per-event SEQUENCE / LAST-MODIFIED state of a feed (Calendar Connect 2.2, phase C). The DB
// wrapper around nextItemState() in events.ts.
//
// Rules:
// - Unchanged content: the stored state is reused exactly, so DTSTAMP, LAST-MODIFIED,
//   SEQUENCE and the ETag stay the same and nothing is written except last_seen_on, at most
//   once a day per item.
// - Changed content under the same UID: SEQUENCE + 1, LAST-MODIFIED = now.
// - An item that leaves the feed is kept and flagged absent (present = 0); its SEQUENCE is
//   never reset. When the UID comes back (a deleted split-day shift re-added, a toggled
//   preference, a moved shift moved back) it continues from the stored SEQUENCE + 1 with a new
//   LAST-MODIFIED, even if the content equals what it had before it left: a client that
//   deleted the event must not see an older or equal SEQUENCE for what is now a new arrival.
//   (Phase C order, supplementary requirement 1.)
// - Pruning only removes items that are absent, unseen for PRUNE_UNSEEN_DAYS, and dated before
//   the widest window the settings allow, so a pruned UID cannot come back through a window
//   change and restart at SEQUENCE 0.
//
// Everything runs in one IMMEDIATE transaction, so two concurrent fetches of the same feed
// serialize and the second sees the first one's state.

type Db = Database.Database;

export const PRUNE_UNSEEN_DAYS = 60;

interface StoredItem {
  uid: string;
  content_hash: string;
  sequence: number;
  modified_at: string;
  present: number;
  last_seen_on: string;
}

/** Calendar date of an event start, for pruning. UTC date for timed events: one day either way is irrelevant. */
function eventDate(e: FeedEvent): string {
  const v = e.start.value;
  return e.start.kind === 'date' ? v : `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
}

export function applyItemStates(db: Db, feedId: number, events: FeedEvent[], nowStamp: string, today: string): IcsEvent[] {
  const run = db.transaction((): IcsEvent[] => {
    const stored = new Map<string, StoredItem>();
    for (const row of db
      .prepare('SELECT uid, content_hash, sequence, modified_at, present, last_seen_on FROM calendar_feed_items WHERE feed_id = ?')
      .all(feedId) as StoredItem[]) {
      stored.set(row.uid, row);
    }

    const upsert = db.prepare(
      `INSERT INTO calendar_feed_items (feed_id, uid, content_hash, sequence, modified_at, event_date, present, last_seen_on)
       VALUES (@feedId, @uid, @hash, @sequence, @modifiedAt, @eventDate, 1, @today)
       ON CONFLICT (feed_id, uid) DO UPDATE SET content_hash = excluded.content_hash, sequence = excluded.sequence,
         modified_at = excluded.modified_at, event_date = excluded.event_date, present = 1, last_seen_on = excluded.last_seen_on`
    );
    const touch = db.prepare('UPDATE calendar_feed_items SET last_seen_on = ?, event_date = ? WHERE feed_id = ? AND uid = ?');

    const out: IcsEvent[] = [];
    const seenUids = new Set<string>();
    for (const e of events) {
      if (seenUids.has(e.uid)) continue; // events.ts never repeats a UID; guard anyway
      seenUids.add(e.uid);
      const hash = eventContentHash(e);
      const row = stored.get(e.uid);
      const prev: ItemState | null = row ? { hash: row.content_hash, sequence: row.sequence, lastModified: row.modified_at } : null;
      let state: ItemState;
      if (row && row.present === 0) {
        state = {
          hash,
          sequence: row.sequence + 1,
          lastModified: nowStamp > row.modified_at ? nowStamp : row.modified_at,
        };
      } else {
        state = nextItemState(prev, hash, nowStamp);
      }
      const date = eventDate(e);
      if (!row || row.present === 0 || state !== prev) {
        upsert.run({ feedId, uid: e.uid, hash: state.hash, sequence: state.sequence, modifiedAt: state.lastModified, eventDate: date, today });
      } else if (row.last_seen_on !== today) {
        touch.run(today, date, feedId, e.uid);
      }
      out.push({ ...e, state });
    }

    const markAbsent = db.prepare('UPDATE calendar_feed_items SET present = 0 WHERE feed_id = ? AND uid = ?');
    for (const row of stored.values()) {
      if (row.present === 1 && !seenUids.has(row.uid)) markAbsent.run(feedId, row.uid);
    }

    db.prepare(
      `DELETE FROM calendar_feed_items
        WHERE feed_id = ? AND present = 0 AND last_seen_on < ? AND event_date < ?`
    ).run(feedId, addDays(today, -PRUNE_UNSEEN_DAYS), addDays(today, -(MAX_PAST_DAYS + 1)));

    return out;
  });
  return run.immediate();
}
