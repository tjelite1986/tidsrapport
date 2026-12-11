/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: {
    serverComponentsExternalPackages: ['better-sqlite3'],
    // instrumentation.ts starts the 30-minute schedule sync
    instrumentationHook: true,
  },
  headers: async () => [
    {
      // Förhindra caching av HTML-sidor så att ny deploy alltid visas direkt
      source: '/((?!_next/static|_next/image|favicon|icon|manifest).*)',
      headers: [
        { key: 'Cache-Control', value: 'no-store, must-revalidate' },
      ],
    },
    {
      // The settings page can show the calendar subscription key (Calendar Connect 2.2):
      // never send its URL as a Referer to anything it links to.
      source: '/installningar',
      headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
    },
  ],
};

module.exports = nextConfig;
