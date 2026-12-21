import { withAuth } from 'next-auth/middleware';

export default withAuth({
  pages: {
    signIn: '/login',
  },
});

export const config = {
  // api/demo must be reachable from the login page (demo prefill), and PWA
  // assets (sw.js, manifest, icons) must be public or install/update breaks
  // for logged-out visitors. api/externalcalendars/ is the public ICS subscription feed: the
  // link key in the path is its credential (Calendar Connect 2.2). Every exception is
  // segment-anchored ($ or /) so a look-alike path such as /login-xyz or /api/demo-xyz
  // stays behind the login instead of becoming public by prefix.
  matcher: ['/((?!login$|login/|api/auth$|api/auth/|api/demo$|api/externalcalendars/|_next/static$|_next/static/|_next/image$|_next/image/|favicon\.ico$|favicon-32\.png$|apple-touch-icon\.png$|icon-192\.png$|icon-512\.png$|icon-maskable-512\.png$|sw\.js$|manifest\.webmanifest$|manifest\.json$).*)'],
};
