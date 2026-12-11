import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { readLimitedBody } from '@/lib/calendar-feed/body';
import { linkAccessFromEnv } from '@/lib/calendar-feed/access';
import { BODY_INVALID, handleSettingsRequest, payloadTooLarge, settingsPreflight } from '@/lib/calendar-feed/settings-api';
import { FEED_ORIGIN } from '@/lib/calendar-feed/origin';
import { feedDb } from '@/lib/calendar-feed/server';
import type { FeedResponse } from '@/lib/calendar-feed/handler';

// Settings API for the calendar subscription (Calendar Connect 2.2, phase D). Behind the login
// in middleware.ts and the session check below; every rule lives in
// lib/calendar-feed/settings-api.ts. This file must never log a request body or response.
//
// Order matters: method, session, CSRF and content type are checked before a single body
// byte is read, and the body is then read with an 8 KiB byte limit enforced while streaming.

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_BODY_BYTES = 8 * 1024;

function toResponse(r: FeedResponse): Response {
  return new Response(r.body, { status: r.status, headers: r.headers });
}

async function handle(req: Request): Promise<Response> {
  const session = await getServerSession(authOptions);
  const parsedId = session?.user?.id ? parseInt(session.user.id, 10) : NaN;
  const userId = Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;

  const refused = settingsPreflight(req.method, req.headers, userId);
  if (refused) {
    await req.body?.cancel().catch(() => undefined);
    return toResponse(refused);
  }

  let body: unknown;
  if (req.method.toUpperCase() !== 'GET') {
    const read = await readLimitedBody(req.body, req.headers.get('content-length'), MAX_BODY_BYTES);
    if (read.kind === 'too_large') return toResponse(payloadTooLarge());
    if (read.kind === 'text') {
      try {
        body = JSON.parse(read.text);
      } catch {
        body = BODY_INVALID;
      }
    }
  }

  return toResponse(
    handleSettingsRequest(
      { method: req.method, headers: req.headers, userId, body },
      {
        db: feedDb,
        secret: process.env.NEXTAUTH_SECRET,
        publicUrl: process.env.NEXTAUTH_URL,
        feedOrigin: FEED_ORIGIN,
        linkAccess: linkAccessFromEnv(),
        nowIso: new Date().toISOString(),
        logError: (m) => console.error(m),
      }
    )
  );
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
export const PATCH = handle;
