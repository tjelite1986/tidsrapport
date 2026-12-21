import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// The middleware exception for the public feed (phase C order, requirement 5). The matcher must
// stay a literal in middleware.ts (Next reads it statically), so the test reads it from source
// and applies it the way Next does: the whole pathname against ^<matcher>$.

const src = fs.readFileSync(path.join(__dirname, '../../middleware.ts'), 'utf8');
const matcher = src.match(/matcher: \['([^']+)'\]/)![1];
const re = new RegExp(`^${matcher}$`);
const protectedByAuth = (p: string) => re.test(p);

describe('middleware matcher', () => {
  it('exempts exactly the feed route', () => {
    expect(protectedByAuth('/api/externalcalendars/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/ics')).toBe(false);
    expect(protectedByAuth('/api/externalcalendars/x')).toBe(false);
  });

  it('keeps everything else behind the login, including look-alikes and the settings API', () => {
    for (const p of [
      '/api/externalcalendars',
      '/api/externalcalendarsX/abc/ics',
      '/api/externalcalendar/abc/ics',
      '/api/calendar-feed',
      '/api/calendar-events',
      '/api/users',
      '/api/time-entries',
      '/installningar',
      '/x/api/externalcalendars/abc/ics',
      '/login-xyz',
      '/api/demo-xyz',
      '/api/authx/session',
      '/sw.js.bak',
      '/icon-192.png.evil',
    ]) {
      expect(protectedByAuth(p), p).toBe(true);
    }
  });

  it('the earlier public exceptions are unchanged', () => {
    for (const p of ['/login', '/api/auth/session', '/api/demo', '/sw.js', '/manifest.webmanifest', '/icon-192.png']) {
      expect(protectedByAuth(p), p).toBe(false);
    }
  });
});
