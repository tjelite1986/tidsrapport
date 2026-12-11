import type Database from 'better-sqlite3';
import { linksAllowedFor, type LinkAccess } from './access';
import { collectFeedInput } from './collect';
import { buildFeedEvents } from './events';
import { buildIcs, etagMatches, icsEtag } from './ics';
import { clientAddress, type FeedLimiters } from './limiter';
import { isWellFormedLinkKey } from './link';
import { requestHostName } from './origin';
import { applyItemStates } from './sequence';
import { formatUtcStamp, stockholmToday } from './stockholm-time';
import { findFeedByKey, markFetched } from './store';

// The public ICS endpoint's logic, framework-free so it is tested against a temporary database
// (Calendar Connect 2.2, phase C). app/api/externalcalendars/[key]/ics/route.ts only adapts it.
//
// Order of checks, and why:
//   1. Method: GET and HEAD only; everything else is 405 before any lookup.
//   1b. Host: the feed is served only on its own host (CALENDAR_FEED_ORIGIN, see origin.ts). A
//      request whose Host header (lowercased, port stripped) is not that host, or any request
//      while the feed origin is not configured, gets the unknown-key 404 before any lookup. It
//      does not count against the client: it says nothing about a guessed key.
//   2. Client blocked by the invalid-key limiter -> 429 before any lookup, so a blocked client
//      cannot keep testing keys.
//   2b. Key shape: anything but exactly 43 characters of [A-Za-z0-9_-] is the unknown-key 404
//      before any lookup (and counts against the client, like any miss).
//   3. Lookup by hash. Malformed, unknown, revoked and disabled keys share one 404 response
//      (same status, headers and body); a miss counts against the client. A valid key of a user
//      who is not allowed calendar links (CALENDAR_LINK_USER_IDS, see access.ts) is treated as
//      unknown, so it shares that 404 and can never reach the 304 path.
//   4. Per-feed fetch limit -> 429.
//   5. Build, then the conditional check. A revoked link fails at step 3, so it can never
//      reach the 304 path or the body (phase C order, requirement 4).
// The key never appears in a log line: errors log the feed id and the error class only.

type Db = Database.Database;

/** Headers on every response of the feed, and on the settings API (phase D). */
export const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

export const NOT_FOUND_BODY = 'Not found\n';

export interface FeedRequest {
  method: string;
  key: string;
  headers: { get(name: string): string | null };
}

export interface FeedResponse {
  status: number;
  headers: Record<string, string>;
  body: string | null;
}

export interface FeedDeps {
  db: Db;
  limiters: FeedLimiters;
  /** Who may use calendar links; the route passes linkAccessFromEnv(). */
  linkAccess: LinkAccess;
  /** Host name of CALENDAR_FEED_ORIGIN (the route passes FEED_HOST); null = feed disabled. */
  feedHost: string | null;
  nowMs: number;
  logError?: (message: string) => void;
}

function plain(status: number, body: string, extra: Record<string, string> = {}): FeedResponse {
  return { status, headers: { ...NO_STORE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...extra }, body };
}

export function notFound(): FeedResponse {
  return plain(404, NOT_FOUND_BODY);
}

export function handleFeedRequest(req: FeedRequest, deps: FeedDeps): FeedResponse {
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return plain(405, 'Method not allowed\n', { Allow: 'GET, HEAD' });
  }

  if (!deps.feedHost || requestHostName(req.headers.get('host')) !== deps.feedHost) return notFound();

  const client = clientAddress(req.headers.get('x-forwarded-for'));
  const wait = deps.limiters.invalid.blockedFor(client, deps.nowMs);
  if (wait > 0) return plain(429, 'Too many requests\n', { 'Retry-After': String(wait) });

  if (!isWellFormedLinkKey(req.key)) {
    deps.limiters.invalid.hit(client, deps.nowMs);
    return notFound();
  }

  // Key check, generation and item-state writes share one IMMEDIATE transaction, the same write
  // lock that revoke and regenerate take: a fetch either sees the key before a key change
  // commits or not at all, never a 200 built from a key that was already revoked.
  type Outcome = { kind: 'unknown' } | { kind: 'limited'; feedId: number } | { kind: 'ok'; body: string };
  let outcome: Outcome;
  let feedId: number | null = null;
  try {
    outcome = deps.db.transaction((): Outcome => {
      const feed = findFeedByKey(deps.db, req.key);
      if (!feed || !linksAllowedFor(deps.linkAccess, feed.userId)) return { kind: 'unknown' };
      feedId = feed.id;
      if (!deps.limiters.perFeed.hit(String(feed.id), deps.nowMs)) return { kind: 'limited', feedId: feed.id };
      const today = stockholmToday(deps.nowMs);
      const events = buildFeedEvents(collectFeedInput(deps.db, feed, today));
      const stamped = applyItemStates(deps.db, feed.id, events, formatUtcStamp(deps.nowMs), today);
      const ics = buildIcs({ name: feed.calendarName, events: stamped });
      markFetched(deps.db, feed.id, today);
      return { kind: 'ok', body: ics };
    }).immediate();
  } catch (err) {
    const kind = err instanceof Error ? err.name : typeof err;
    (deps.logError ?? console.error)(`calendar feed ${feedId ?? '?'}: generation failed (${kind})`);
    return plain(500, 'Internal error\n');
  }

  if (outcome.kind === 'unknown') {
    deps.limiters.invalid.hit(client, deps.nowMs);
    return notFound();
  }
  if (outcome.kind === 'limited') {
    return plain(429, 'Too many requests\n', {
      'Retry-After': String(deps.limiters.perFeed.blockedFor(String(outcome.feedId), deps.nowMs)),
    });
  }
  const body = outcome.body;

  const etag = icsEtag(body);
  if (etagMatches(req.headers.get('if-none-match'), etag)) {
    return { status: 304, headers: { ...NO_STORE_HEADERS, ETag: etag }, body: null };
  }
  return {
    status: 200,
    headers: {
      ...NO_STORE_HEADERS,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="tidsrapport.ics"',
      ETag: etag,
    },
    body: method === 'HEAD' ? null : body,
  };
}
