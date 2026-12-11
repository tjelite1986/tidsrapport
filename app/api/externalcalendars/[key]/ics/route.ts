import { linkAccessFromEnv } from '@/lib/calendar-feed/access';
import { handleFeedRequest, type FeedResponse } from '@/lib/calendar-feed/handler';
import { FEED_HOST } from '@/lib/calendar-feed/origin';
import { feedDb, feedLimiters } from '@/lib/calendar-feed/server';

// Public ICS subscription feed (Calendar Connect 2.2, phase C). No session: the link key in
// the path is the credential, so middleware.ts excludes exactly /api/externalcalendars/.
// All logic and every security check lives in lib/calendar-feed/handler.ts. This file must
// never log the request URL or the key. It answers only on the CALENDAR_FEED_ORIGIN host.

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Ctx = { params: { key: string } };

function toResponse(r: FeedResponse): Response {
  return new Response(r.body, { status: r.status, headers: r.headers });
}

function handle(req: Request, { params }: Ctx): Response {
  return toResponse(
    handleFeedRequest({ method: req.method, key: params.key, headers: req.headers }, { db: feedDb, limiters: feedLimiters, linkAccess: linkAccessFromEnv(), feedHost: FEED_HOST, nowMs: Date.now() })
  );
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
