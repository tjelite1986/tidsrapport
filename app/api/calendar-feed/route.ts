import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { BODY_INVALID, handleSettingsRequest } from '@/lib/calendar-feed/settings-api';
import { feedDb } from '@/lib/calendar-feed/server';

// Settings API for the calendar subscription (Calendar Connect 2.2, phase D). Behind the login
// in middleware.ts and the session check below; every rule lives in
// lib/calendar-feed/settings-api.ts. This file must never log a request body or response.

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_BODY_BYTES = 8 * 1024;

async function readBody(req: Request): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const text = await req.text();
  if (text.length === 0) return undefined;
  if (text.length > MAX_BODY_BYTES) return BODY_INVALID;
  try {
    return JSON.parse(text);
  } catch {
    return BODY_INVALID;
  }
}

async function handle(req: Request): Promise<Response> {
  const session = await getServerSession(authOptions);
  const parsedId = session?.user?.id ? parseInt(session.user.id, 10) : NaN;
  const userId = Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;
  const r = handleSettingsRequest(
    { method: req.method, headers: req.headers, userId, body: userId === null ? undefined : await readBody(req) },
    {
      db: feedDb,
      secret: process.env.NEXTAUTH_SECRET,
      publicUrl: process.env.NEXTAUTH_URL,
      nowIso: new Date().toISOString(),
      logError: (m) => console.error(m),
    }
  );
  return new Response(r.body, { status: r.status, headers: r.headers });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
export const PATCH = handle;
