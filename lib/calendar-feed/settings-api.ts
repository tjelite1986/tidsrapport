import type Database from 'better-sqlite3';
import { createHash } from 'crypto';
import { linksAllowedFor, type LinkAccess } from './access';
import { DEFAULT_PREFERENCES, type FeedPreferences } from './events';
import { NO_STORE_HEADERS, type FeedResponse } from './handler';
import { reportFeedOriginMissing } from './origin';
import { getFeedForUser, issueLink, revealLink, revokeLink, savePreferences, type FeedRow } from './store';

// Settings API for Calendar Connect 2.2 (phase D), served at /api/calendar-feed. The route file
// only resolves the session and parses the body; every check lives here so it can be tested
// without Next.js.
//
// Security (plan 02 §6, phase D order):
//   - Session-bound: the user id comes from the server session, never from the request.
//     There is no parameter that names another user, so isolation is structural.
//   - CSRF: unsafe methods need Sec-Fetch-Site same-origin, or (older browsers) an Origin whose
//     host equals the Host header, and a JSON content type (a cross-site form cannot send one
//     without a CORS preflight, which this route never answers).
//   - Every response carries NO_STORE_HEADERS (no-store, no-referrer, nosniff, noindex).
//   - The link key is never logged; errors log the error class only.
//   - The link is an absolute URL built only from CALENDAR_FEED_ORIGIN (parsed once in
//     origin.ts) and the key. No request header (Host, X-Forwarded-Host, X-Forwarded-Proto,
//     Forwarded, Origin) is used to build it; transportIsSecure() only decides whether the
//     key may be sent at all. Without a valid origin no link is sent (fails closed).
//
// Concurrency: each state carries a `revision`, a hash of the fields a user can change. Every
// mutation must send the revision it was based on; it is compared inside the same IMMEDIATE
// transaction as the write. A stale revision answers 409 with the current state, so a second
// tab or device cannot silently overwrite or regenerate a link the user never saw.
//
// Link block (before stage 2): enable/regenerate for a user who is not allowed calendar links
// (CALENDAR_LINK_USER_IDS, see access.ts) answers 403 before any database write. Revoke and
// preferences stay open to everyone, so a user taken off the list can always remove a link.

type Db = Database.Database;

export const PAST_DAY_CHOICES = [7, 30, 90] as const;
export const FUTURE_DAY_CHOICES = [30, 90, 180, 365] as const;
export const NAME_MAX = 60;

export type LinkStatus = 'off' | 'active' | 'unreadable';

export interface SettingsState {
  enabled: boolean;
  linkStatus: LinkStatus;
  /** Absolute https URL of the feed (`<CALENDAR_FEED_ORIGIN>/api/externalcalendars/<key>/ics`). */
  linkUrl: string | null;
  /** True when a link exists but was not sent because the request did not arrive over HTTPS. */
  linkWithheld: boolean;
  /** True when a link exists but cannot be shown because the server has no valid feed origin. */
  linkUnconfigured: boolean;
  linkCreatedAt: string | null;
  lastFetchedOn: string | null;
  calendarName: string | null;
  preferences: FeedPreferences;
  revision: string;
  /** False when this user may not create or regenerate a link (revoke still works). */
  linksAvailable: boolean;
}

export interface SettingsRequest {
  method: string;
  headers: { get(name: string): string | null };
  /** null = no session. */
  userId: number | null;
  /** Parsed JSON body; BODY_INVALID when the body was present but not valid JSON. */
  body: unknown;
}

export const BODY_INVALID = Symbol('body-invalid');

export interface SettingsDeps {
  db: Db;
  secret: string | undefined | null;
  nowIso: string;
  /** Who may create calendar links; the route passes linkAccessFromEnv(). */
  linkAccess: LinkAccess;
  logError?: (message: string) => void;
  /** The app's public URL (NEXTAUTH_URL); decides whether the link may be sent, see transportIsSecure. */
  publicUrl?: string | null;
  /** Parsed CALENDAR_FEED_ORIGIN (the route passes FEED_ORIGIN); null = links are not sent. */
  feedOrigin?: string | null;
}

export const NO_ROW_REVISION = 'none';

export function feedLinkPath(key: string): string {
  return `/api/externalcalendars/${key}/ics`;
}

/** The absolute feed URL; built only from the configured origin, never from request data. */
export function feedLinkUrl(origin: string, key: string): string {
  return `${origin}${feedLinkPath(key)}`;
}

export function stateRevision(feed: FeedRow | null): string {
  if (!feed) return NO_ROW_REVISION;
  const material = JSON.stringify([feed.enabled, feed.linkHash, feed.calendarName, feed.preferences]);
  return createHash('sha256').update(material).digest('base64url').slice(0, 22);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostName(hostWithPort: string): string {
  return hostWithPort.toLowerCase().replace(/:\d+$/, '');
}

/**
 * Whether the link (a bearer secret) may be sent in this response. Decided from the configured
 * public URL (NEXTAUTH_URL), not from request headers alone, because Next.js itself fills in a
 * missing X-Forwarded-Proto with "http":
 * - https public URL: only when the ingress says https (Traefik sets and overwrites the header).
 *   A request on the published HTTP port arrives as "http" and gets no key.
 * - http public URL on a loopback host (the local Docker quick start): only when the request is
 *   addressed to a loopback host as well, so a LAN client of the same port gets no key.
 * - anything else (plain HTTP on a LAN address, or no public URL): never.
 * Residual: an active attacker on a plain-HTTP path can forge the header, but such an attacker
 * already reads the password and session cookie; deployments must not publish the HTTP port.
 */
export function transportIsSecure(headers: { get(name: string): string | null }, publicUrl: string | null | undefined): boolean {
  let configured: URL;
  try {
    configured = new URL(publicUrl ?? '');
  } catch {
    return false;
  }
  if (configured.protocol === 'https:') {
    const proto = headers.get('x-forwarded-proto')?.split(',')[0].trim().toLowerCase();
    return proto === 'https';
  }
  if (configured.protocol === 'http:' && LOOPBACK_HOSTS.has(hostName(configured.host))) {
    return LOOPBACK_HOSTS.has(hostName(headers.get('host') ?? ''));
  }
  return false;
}

export function readState(
  db: Db,
  userId: number,
  secret: string | undefined | null,
  revealKey = true,
  linksAvailable = false,
  feedOrigin: string | null = null,
  logError?: (message: string) => void
): SettingsState {
  const feed = getFeedForUser(db, userId);
  const active = !!feed && feed.enabled && !!feed.linkHash;
  const key = active ? revealLink(db, userId, secret) : null;
  const unconfigured = !!key && revealKey && !feedOrigin;
  if (unconfigured) reportFeedOriginMissing(logError);
  return {
    enabled: active,
    linkStatus: !active ? 'off' : key ? 'active' : 'unreadable',
    linkUrl: key && revealKey && feedOrigin ? feedLinkUrl(feedOrigin, key) : null,
    linkWithheld: !!key && !revealKey,
    linkUnconfigured: unconfigured,
    linkCreatedAt: active ? feed!.linkCreatedAt : null,
    lastFetchedOn: feed?.lastFetchedOn ?? null,
    calendarName: feed?.calendarName ?? null,
    preferences: feed ? feed.preferences : { ...DEFAULT_PREFERENCES },
    revision: stateRevision(feed),
    linksAvailable,
  };
}

function json(status: number, payload: unknown): FeedResponse {
  return {
    status,
    headers: { ...NO_STORE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  };
}

function error(status: number, code: string, extra: Record<string, unknown> = {}): FeedResponse {
  return json(status, { error: code, ...extra });
}

const UNSAFE = new Set(['POST', 'PUT', 'DELETE']);
const ALLOWED = new Set(['GET', 'POST', 'PUT', 'DELETE']);

/** Same-origin check. Returns null when the request may proceed. */
export function csrfFailure(method: string, headers: { get(name: string): string | null }): string | null {
  const site = headers.get('sec-fetch-site');
  if (site !== null) {
    // 'none' = typed into the address bar / bookmark; harmless for a read, never for a write.
    if (site === 'same-origin') return null;
    if (site === 'none' && method === 'GET') return null;
    return 'cross_site';
  }
  if (!UNSAFE.has(method)) return null;
  const origin = headers.get('origin');
  const host = headers.get('host');
  if (!origin || !host) return 'missing_origin';
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return 'bad_origin';
  }
  return originHost.toLowerCase() === host.toLowerCase() ? null : 'cross_origin';
}

function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  return value.split(';')[0].trim().toLowerCase() === 'application/json';
}

class InvalidInput extends Error {
  constructor(readonly field: string) {
    super(`invalid ${field}`);
  }
}

function optionalName(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new InvalidInput(field);
  // Control characters (incl. CR/LF) are refused here; the ICS writer escapes the rest.
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new InvalidInput(field);
  const trimmed = value.trim();
  if (trimmed.length > NAME_MAX) throw new InvalidInput(field);
  return trimmed === '' ? null : trimmed;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new InvalidInput(field);
  return value;
}

function choice(value: unknown, field: string, choices: readonly number[]): number {
  if (typeof value !== 'number' || !choices.includes(value)) throw new InvalidInput(field);
  return value;
}

export function parsePreferencesBody(body: Record<string, unknown>): { calendarName: string | null; preferences: FeedPreferences } {
  const p = body.preferences;
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new InvalidInput('preferences');
  const prefs = p as Record<string, unknown>;
  return {
    calendarName: optionalName(body.calendarName, 'calendarName'),
    preferences: {
      pastDays: choice(prefs.pastDays, 'pastDays', PAST_DAY_CHOICES),
      futureDays: choice(prefs.futureDays, 'futureDays', FUTURE_DAY_CHOICES),
      includeRotation: bool(prefs.includeRotation, 'includeRotation'),
      includeVacation: bool(prefs.includeVacation, 'includeVacation'),
      includeCalendarEvents: bool(prefs.includeCalendarEvents, 'includeCalendarEvents'),
      includeBreaks: bool(prefs.includeBreaks, 'includeBreaks'),
      includeNotes: bool(prefs.includeNotes, 'includeNotes'),
      showDepartment: bool(prefs.showDepartment, 'showDepartment'),
      shiftTitle: optionalName(prefs.shiftTitle, 'shiftTitle'),
    },
  };
}

class Conflict extends Error {
  constructor() {
    super('conflict');
  }
}

/**
 * Runs `mutate` after checking the caller's revision, both inside one IMMEDIATE transaction.
 * The store functions open their own transactions; nested ones become savepoints.
 */
function guarded(db: Db, userId: number, expected: string, check: (feed: FeedRow | null) => boolean, mutate: () => void): void {
  const run = db.transaction(() => {
    const feed = getFeedForUser(db, userId);
    if (stateRevision(feed) !== expected || !check(feed)) throw new Conflict();
    mutate();
  });
  run.immediate();
}

function isActive(feed: FeedRow | null): boolean {
  return !!feed && feed.enabled && !!feed.linkHash;
}

/**
 * Every check that needs no body: method, session, CSRF, and (for writes) a JSON content type.
 * The route runs this BEFORE it reads a single body byte; handleSettingsRequest repeats it so
 * the rules hold for any caller. Returns null when the request may proceed.
 */
export function settingsPreflight(
  method: string,
  headers: { get(name: string): string | null },
  userId: number | null
): FeedResponse | null {
  const m = method.toUpperCase();
  if (!ALLOWED.has(m)) {
    const r = error(405, 'method_not_allowed');
    r.headers.Allow = 'GET, POST, PUT, DELETE';
    return r;
  }
  if (userId === null) return error(401, 'session_expired');
  const csrf = csrfFailure(m, headers);
  if (csrf) return error(403, 'forbidden', { reason: csrf });
  if (m !== 'GET' && !isJsonContentType(headers.get('content-type'))) return error(415, 'unsupported_media_type');
  return null;
}

export function payloadTooLarge(): FeedResponse {
  return error(413, 'payload_too_large');
}

export function handleSettingsRequest(req: SettingsRequest, deps: SettingsDeps): FeedResponse {
  const method = req.method.toUpperCase();
  const refused = settingsPreflight(method, req.headers, req.userId);
  if (refused) return refused;

  const { db, secret, nowIso } = deps;
  const userId = req.userId as number;
  const secure = transportIsSecure(req.headers, deps.publicUrl);
  const allowed = linksAllowedFor(deps.linkAccess, userId);
  const current = () => readState(db, userId, secret, secure, allowed, deps.feedOrigin ?? null, deps.logError);

  if (method === 'GET') return json(200, { state: current() });

  if (req.body === BODY_INVALID || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return error(400, 'invalid_request', { field: 'body' });
  }
  const body = req.body as Record<string, unknown>;
  if (typeof body.revision !== 'string') return error(400, 'invalid_request', { field: 'revision' });
  const revision = body.revision;

  try {
    if (method === 'POST') {
      const action = body.action;
      if ((action === 'enable' || action === 'regenerate') && !allowed) {
        return error(403, 'Calendar links are not available yet', { state: current() });
      }
      if (action === 'enable') {
        if (!secret) return error(500, 'server_misconfigured');
        guarded(db, userId, revision, (f) => !isActive(f), () => issueLink(db, userId, secret, nowIso));
      } else if (action === 'regenerate') {
        if (!secret) return error(500, 'server_misconfigured');
        guarded(db, userId, revision, isActive, () => issueLink(db, userId, secret, nowIso));
      } else {
        return error(400, 'invalid_request', { field: 'action' });
      }
    } else if (method === 'DELETE') {
      guarded(db, userId, revision, isActive, () => revokeLink(db, userId, nowIso));
    } else {
      const input = parsePreferencesBody(body);
      guarded(db, userId, revision, () => true, () => savePreferences(db, userId, input, nowIso));
    }
  } catch (e) {
    if (e instanceof Conflict) return error(409, 'conflict', { state: current() });
    if (e instanceof InvalidInput) return error(400, 'invalid_request', { field: e.field });
    // Error class only: a message could in theory carry user input; the key is never in scope here.
    deps.logError?.(`calendar-feed settings: ${method} failed (${e instanceof Error ? e.name : 'unknown'})`);
    return error(500, 'internal_error');
  }
  return json(200, { state: current() });
}
