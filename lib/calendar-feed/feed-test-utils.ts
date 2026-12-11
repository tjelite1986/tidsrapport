import type Database from 'better-sqlite3';
import { LINK_ACCESS_ALL, type LinkAccess } from './access';
import { handleFeedRequest, type FeedResponse } from './handler';
import { createFeedLimiters, type FeedLimiters } from './limiter';

// Test helper (not imported by the app): drives handleFeedRequest and reads the VEVENTs back.

export interface ParsedEvent {
  uid: string;
  sequence: number;
  lastModified: string;
  dtstamp: string;
  dtstart: string;
  dtend: string | null;
  summary: string;
  description: string | null;
}

export function unfold(body: string): string[] {
  return body.replace(/\r\n[ \t]/g, '').split('\r\n').filter(Boolean);
}

export function parseEvents(body: string): Map<string, ParsedEvent> {
  const out = new Map<string, ParsedEvent>();
  let cur: Record<string, string> | null = null;
  for (const line of unfold(body)) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT' && cur) {
      out.set(cur.UID, {
        uid: cur.UID,
        sequence: Number(cur.SEQUENCE),
        lastModified: cur['LAST-MODIFIED'],
        dtstamp: cur.DTSTAMP,
        dtstart: cur.DTSTART,
        dtend: cur.DTEND ?? null,
        summary: cur.SUMMARY,
        description: cur.DESCRIPTION ?? null,
      });
      cur = null;
    } else if (cur) {
      const i = line.indexOf(':');
      const name = line.slice(0, i).split(';')[0];
      cur[name] = line.slice(i + 1);
    }
  }
  return out;
}

export function headersOf(h: Record<string, string>) {
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower[name.toLowerCase()] ?? null };
}

/** The feed host the test helpers configure and send by default. */
export const TEST_FEED_HOST = 'cal.example.test';

export interface FetchOpts {
  method?: string;
  headers?: Record<string, string>;
  nowMs: number;
  limiters?: FeedLimiters;
  /** Defaults to every user, so tests about other rules need no allow-list. */
  linkAccess?: LinkAccess;
  logError?: (m: string) => void;
  /** Configured feed host; defaults to TEST_FEED_HOST, which is also the default Host header. */
  feedHost?: string | null;
}

export function fetchFeed(db: Database.Database, key: string, opts: FetchOpts): FeedResponse {
  return handleFeedRequest(
    { method: opts.method ?? 'GET', key, headers: headersOf({ Host: TEST_FEED_HOST, ...(opts.headers ?? {}) }) },
    {
      db,
      nowMs: opts.nowMs,
      limiters: opts.limiters ?? createFeedLimiters(),
      linkAccess: opts.linkAccess ?? LINK_ACCESS_ALL,
      feedHost: opts.feedHost === undefined ? TEST_FEED_HOST : opts.feedHost,
      logError: opts.logError,
    }
  );
}

/** Milliseconds for a Stockholm wall-clock time in winter (UTC+1). */
export function cetMs(date: string, hhmm = '09:00'): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh - 1, mm);
}
