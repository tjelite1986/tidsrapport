import { describe, expect, it } from 'vitest';
import { clientAddress, FixedWindowLimiter, UNKNOWN_CLIENT } from './limiter';

// X-Forwarded-For as Traefik hands it to the app: the right-most hop is always Traefik's peer.

describe('clientAddress', () => {
  it('direct peer (Traefik replaced the header): that peer', () => {
    expect(clientAddress('198.51.100.50')).toBe('198.51.100.50');
  });

  it('through Cloudflare: the hop left of the Cloudflare edge', () => {
    expect(clientAddress('203.0.113.9, 162.158.1.2')).toBe('203.0.113.9');
    expect(clientAddress('203.0.113.9,104.16.0.1')).toBe('203.0.113.9');
  });

  it('ignores whatever the client wrote further left', () => {
    expect(clientAddress('1.2.3.4, 10.0.0.1, 203.0.113.9, 162.158.1.2')).toBe('203.0.113.9');
    expect(clientAddress('garbage, <script>, 203.0.113.9, 172.64.0.9')).toBe('203.0.113.9');
  });

  it('a client cannot pose as Cloudflare to shift the result: a non-Cloudflare peer stops the walk', () => {
    // The client sends "X-Forwarded-For: 162.158.1.2" straight to the origin; Traefik drops it and
    // writes the peer. Had it been kept, the peer is still the right-most hop and is not Cloudflare.
    expect(clientAddress('162.158.1.2, 198.51.100.50')).toBe('198.51.100.50');
  });

  it('LAN peers are their own bucket, not skipped', () => {
    expect(clientAddress('203.0.113.9, 192.168.0.20')).toBe('192.168.0.20');
  });

  it('IPv6: Cloudflare v6 edges skipped, clients bucketed per /64', () => {
    expect(clientAddress('2001:db8:1:2:aaaa::1, 2606:4700::6810:1')).toBe('2001:db8:1:2::/64');
    expect(clientAddress('2001:db8:1:2:ffff:ffff:ffff:ffff, 2606:4700::1')).toBe('2001:db8:1:2::/64');
    expect(clientAddress('2001:0db8:0001:0002::9')).toBe('2001:db8:1:2::/64');
    expect(clientAddress('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });

  it('missing, malformed or all-Cloudflare headers share the unknown bucket', () => {
    expect(clientAddress(null)).toBe(UNKNOWN_CLIENT);
    expect(clientAddress('')).toBe(UNKNOWN_CLIENT);
    expect(clientAddress('not-an-ip')).toBe(UNKNOWN_CLIENT);
    expect(clientAddress('162.158.1.2')).toBe(UNKNOWN_CLIENT);
  });
});

describe('FixedWindowLimiter', () => {
  it('allows `limit` hits per window, then blocks until the window ends', () => {
    const l = new FixedWindowLimiter(3, 1000);
    expect([1, 2, 3].map(() => l.hit('a', 0))).toEqual([true, true, true]);
    expect(l.blockedFor('a', 10)).toBe(1);
    expect(l.hit('a', 10)).toBe(false);
    expect(l.blockedFor('b', 10)).toBe(0);
    expect(l.blockedFor('a', 1000)).toBe(0);
    expect(l.hit('a', 1000)).toBe(true);
  });

  it('stays bounded in memory under many distinct keys', () => {
    const l = new FixedWindowLimiter(5, 60_000, 100);
    for (let i = 0; i < 10_000; i++) l.hit(`k${i}`, i);
    expect(l.size).toBeLessThanOrEqual(100);
  });
});
