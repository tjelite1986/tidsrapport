// The public origin of the calendar feed (CALENDAR_FEED_ORIGIN), e.g. https://cal.mecloud.win.
//
// The feed is served from its own DNS-only host so the CDN in front of the app never sees a
// link key. The settings API builds the subscription URL from this origin only, never from
// request headers (Host, X-Forwarded-Host, X-Forwarded-Proto, Forwarded, Origin), and the feed
// handler answers 404 to any request whose Host is not this origin's host.
//
// Fails closed: a missing or invalid value disables the link (no fallback to a relative path or
// to the browser's origin). The value is parsed once, at module load.

/**
 * The normalized origin (scheme + host, no trailing slash), or null when `raw` is not exactly
 * `https://<host>` or `https://<host>/` on a host other than NEXTAUTH_URL's.
 */
export function parseFeedOrigin(raw: string | null | undefined, nextAuthUrl: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw === '') return null;
  if (/\s/.test(raw)) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  // Scheme: https only.
  if (url.protocol !== 'https:') return null;

  // The raw text after "https://", split into authority and the rest (path, query, fragment).
  const afterScheme = raw.slice(raw.indexOf('//') + 2);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  const rest = authorityEnd === -1 ? '' : afterScheme.slice(authorityEnd);

  // No user info.
  if (url.username !== '' || url.password !== '' || authority.includes('@')) return null;

  // No explicit port, not even the default one (URL drops ":443", so check the raw text too).
  if (url.port !== '' || authority.includes(':')) return null;

  // Path: nothing, or a single "/".
  if (url.pathname !== '/' || !(rest === '' || rest === '/' || /^\/?[?#]/.test(rest))) return null;

  // No query and no fragment, not even an empty "?" or "#".
  if (url.search !== '' || url.hash !== '' || rest.includes('?') || rest.includes('#')) return null;

  // Must be a different host than the app itself.
  let appHost: string;
  try {
    appHost = new URL(nextAuthUrl ?? '').hostname.toLowerCase();
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() === appHost) return null;

  return url.origin;
}

/** Lowercased host name of a Host header value, port stripped. */
export function requestHostName(hostHeader: string | null | undefined): string {
  return (hostHeader ?? '').trim().toLowerCase().replace(/:\d+$/, '');
}

/** The host name of a parsed feed origin, or null when the feature is not configured. */
export function feedHostOf(origin: string | null): string | null {
  return origin ? new URL(origin).hostname.toLowerCase() : null;
}

/** Parsed once per process. */
export const FEED_ORIGIN: string | null = parseFeedOrigin(process.env.CALENDAR_FEED_ORIGIN, process.env.NEXTAUTH_URL);
export const FEED_HOST: string | null = feedHostOf(FEED_ORIGIN);

let reported = false;

/** Logs once per process that the feed link is disabled. Never echoes the configured value. */
export function reportFeedOriginMissing(log: (message: string) => void = console.error): void {
  if (reported) return;
  reported = true;
  log('calendar feed: CALENDAR_FEED_ORIGIN is missing or invalid; feed links are disabled');
}
