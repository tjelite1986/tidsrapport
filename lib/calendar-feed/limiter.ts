import { BlockList, isIP } from 'net';

// Rate limiting for the public calendar feed (Calendar Connect 2.2, phase C).
//
// Client address. The request path is client -> Cloudflare -> Traefik -> app, and the app is
// reachable only from Traefik (no published port). Traefik's entry points trust
// X-Forwarded-For only from Cloudflare's ranges and the LAN; from any other peer it drops the
// incoming header and writes the peer address itself. In both cases Traefik appends the
// address it was connected from, so the right-most X-Forwarded-For hop is always written by
// Traefik, never by the client.
//
// clientAddress() therefore walks X-Forwarded-For from the right and skips only hops inside
// Cloudflare's published ranges; the first hop outside them is the client. A hop the client
// wrote itself is always further left than a hop Cloudflare or Traefik wrote, so a forged
// X-Forwarded-For cannot move the result. CF-Connecting-IP and X-Real-IP are ignored: Traefik
// passes them through unchanged from any peer, so a client that reaches the origin without
// Cloudflare could set them to anything. LAN hops are not skipped: a LAN client is its own
// bucket and cannot claim to be someone else.
//
// IPv6 addresses are bucketed per /64, the unit a single subscriber typically controls.

// Same list as the trustedIPs in Traefik's static config (Cloudflare's published ranges).
const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
const CLOUDFLARE_V6 = [
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
];

const cloudflareV4 = new BlockList();
for (const cidr of CLOUDFLARE_V4) {
  const [net, bits] = cidr.split('/');
  cloudflareV4.addSubnet(net, Number(bits), 'ipv4');
}
const cloudflareV6 = new BlockList();
for (const cidr of CLOUDFLARE_V6) {
  const [net, bits] = cidr.split('/');
  cloudflareV6.addSubnet(net, Number(bits), 'ipv6');
}

export const UNKNOWN_CLIENT = 'unknown';

function normalizeHop(raw: string): string | null {
  let s = raw.trim();
  if (s.startsWith('[')) s = s.slice(1, s.indexOf(']') > 0 ? s.indexOf(']') : undefined);
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) s = s.slice(0, s.lastIndexOf(':'));
  if (s.toLowerCase().startsWith('::ffff:') && isIP(s.slice(7)) === 4) s = s.slice(7);
  return isIP(s) ? s : null;
}

function isCloudflare(ip: string): boolean {
  return isIP(ip) === 4 ? cloudflareV4.check(ip, 'ipv4') : cloudflareV6.check(ip, 'ipv6');
}

function bucketOf(ip: string): string {
  if (isIP(ip) === 4) return ip;
  // Expand to eight groups and keep the first four (/64).
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** The rate-limit bucket of a request, from X-Forwarded-For as Traefik delivers it. */
export function clientAddress(xForwardedFor: string | null | undefined): string {
  if (!xForwardedFor) return UNKNOWN_CLIENT;
  const hops = xForwardedFor.split(',');
  for (let i = hops.length - 1; i >= 0; i--) {
    const ip = normalizeHop(hops[i]);
    // A malformed hop at or right of the first non-Cloudflare position was not written by a
    // trusted proxy; stop there rather than look further left at client-controlled text.
    if (!ip) return UNKNOWN_CLIENT;
    if (!isCloudflare(ip)) return bucketOf(ip);
  }
  return UNKNOWN_CLIENT;
}

/** Fixed-window counter per key, bounded in memory. */
export class FixedWindowLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private readonly maxKeys = 10_000
  ) {}

  private current(key: string, nowMs: number) {
    const b = this.buckets.get(key);
    if (!b || b.resetAt <= nowMs) return null;
    return b;
  }

  /** Seconds until the key may try again, or 0 when it is not blocked. */
  blockedFor(key: string, nowMs: number): number {
    const b = this.current(key, nowMs);
    return b && b.count >= this.limit ? Math.max(1, Math.ceil((b.resetAt - nowMs) / 1000)) : 0;
  }

  /** Counts one hit. Returns false when this hit is over the limit. */
  hit(key: string, nowMs: number): boolean {
    let b = this.current(key, nowMs);
    if (!b) {
      this.evict(nowMs);
      b = { count: 0, resetAt: nowMs + this.windowMs };
      this.buckets.delete(key);
      this.buckets.set(key, b);
    }
    b.count++;
    return b.count <= this.limit;
  }

  private evict(nowMs: number) {
    if (this.buckets.size < this.maxKeys) return;
    for (const [k, b] of this.buckets) if (b.resetAt <= nowMs) this.buckets.delete(k);
    // Still full: drop the oldest windows (Map keeps insertion order).
    while (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }

  get size(): number {
    return this.buckets.size;
  }
}

export interface FeedLimiters {
  /** Failed lookups (unknown, revoked, malformed keys) per client address. */
  invalid: FixedWindowLimiter;
  /** Successful fetches per feed. */
  perFeed: FixedWindowLimiter;
}

export const INVALID_PER_MINUTE = 20;
export const FETCHES_PER_HOUR = 60;

export function createFeedLimiters(): FeedLimiters {
  return {
    invalid: new FixedWindowLimiter(INVALID_PER_MINUTE, 60_000),
    perFeed: new FixedWindowLimiter(FETCHES_PER_HOUR, 3_600_000),
  };
}
