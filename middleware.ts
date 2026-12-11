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
  // link key in the path is its credential (Calendar Connect 2.2); keep the trailing slash so
  // nothing else that merely starts with the same letters becomes public.
  matcher: ['/((?!login|api/auth|api/demo|api/externalcalendars/|_next/static|_next/image|favicon.ico|favicon-32.png|apple-touch-icon.png|icon-192.png|icon-512.png|icon-maskable-512.png|sw.js|manifest.webmanifest|manifest.json).*)'],
};
