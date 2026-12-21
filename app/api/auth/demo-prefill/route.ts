import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  // Same gate as /api/demo: leftover DEMO_* variables on a real instance
  // must not hand out a password to unauthenticated visitors.
  if (process.env.DEMO_MODE !== 'true') {
    return NextResponse.json({ enabled: false });
  }
  const username = process.env.DEMO_USERNAME;
  const password = process.env.DEMO_PASSWORD;
  if (!username || !password) {
    return NextResponse.json({ enabled: false });
  }
  return NextResponse.json({ enabled: true, username, password });
}
