import { beforeEach, describe, expect, it, vi } from 'vitest';

// Route-level ordering test (phase E fix 2): no body byte may be read before the method,
// session, CSRF and content-type checks pass, and the 8 KiB limit holds while streaming.

const session = { current: { user: { id: '1' } } as unknown };
vi.mock('next-auth', () => ({ getServerSession: async () => session.current }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
const handled = vi.fn();
vi.mock('@/lib/calendar-feed/server', () => ({ feedDb: {} }));
vi.mock('@/lib/calendar-feed/settings-api', async (orig) => {
  const real = await orig<typeof import('@/lib/calendar-feed/settings-api')>();
  return {
    ...real,
    handleSettingsRequest: (req: { body: unknown }) => {
      handled(req.body);
      return { status: 200, headers: {}, body: '{}' };
    },
  };
});

const { POST, GET } = await import('./route');

/** A body stream that counts the bytes pulled from it and whether it was cancelled. */
function probeStream(totalBytes: number, chunk = 1024) {
  const probe = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (probe.pulled >= totalBytes) return controller.close();
      const n = Math.min(chunk, totalBytes - probe.pulled);
      probe.pulled += n;
      controller.enqueue(new Uint8Array(n).fill(0x20));
    },
    cancel() {
      probe.cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { stream, probe };
}

function request(headers: Record<string, string>, stream: ReadableStream<Uint8Array>, method = 'POST') {
  return new Request('http://localhost/api/calendar-feed', { method, headers, body: stream, duplex: 'half' } as RequestInit);
}

const GOOD = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

beforeEach(() => {
  handled.mockClear();
  session.current = { user: { id: '1' } };
});

describe('calendar-feed route: checks before the body', () => {
  it('a cross-site write is refused without reading the body', async () => {
    const { stream, probe } = probeStream(4096);
    const res = await POST(request({ 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, stream));
    expect(res.status).toBe(403);
    expect(probe.pulled).toBe(0);
    expect(handled).not.toHaveBeenCalled();
  });

  it('a write without a JSON content type is refused without reading the body', async () => {
    const { stream, probe } = probeStream(4096);
    const res = await POST(request({ 'sec-fetch-site': 'same-origin', 'content-type': 'text/plain' }, stream));
    expect(res.status).toBe(415);
    expect(probe.pulled).toBe(0);
  });

  it('no session: 401 without reading the body', async () => {
    session.current = null;
    const { stream, probe } = probeStream(4096);
    const res = await POST(request(GOOD, stream));
    expect(res.status).toBe(401);
    expect(probe.pulled).toBe(0);
  });

  it('an oversized body is cut off while streaming, not buffered', async () => {
    const { stream, probe } = probeStream(10 * 1024 * 1024);
    const res = await POST(request(GOOD, stream));
    expect(res.status).toBe(413);
    expect(probe.pulled).toBeLessThanOrEqual(8 * 1024 + 1024);
    expect(probe.cancelled).toBe(true);
    expect(handled).not.toHaveBeenCalled();
  });

  it('a declared Content-Length over 8 KiB is refused before reading', async () => {
    const { stream, probe } = probeStream(9000);
    const res = await POST(request({ ...GOOD, 'content-length': '9000' }, stream));
    expect(res.status).toBe(413);
    expect(probe.pulled).toBe(0);
  });

  it('a body within the limit reaches the handler parsed', async () => {
    const res = await POST(new Request('http://localhost/api/calendar-feed', { method: 'POST', headers: GOOD, body: '{"revision":"none"}' }));
    expect(res.status).toBe(200);
    expect(handled).toHaveBeenCalledWith({ revision: 'none' });
  });

  it('GET never reads a body', async () => {
    const res = await GET(new Request('http://localhost/api/calendar-feed', { headers: { 'sec-fetch-site': 'same-origin' } }));
    expect(res.status).toBe(200);
    expect(handled).toHaveBeenCalledWith(undefined);
  });
});
