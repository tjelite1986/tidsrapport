// Bounded request-body reader for the settings API (Calendar Connect 2.2, phase E fix).
// The route calls this only after the method, session, CSRF and content-type checks have
// passed, and it never holds more than `maxBytes` (+ one chunk) in memory: a declared
// Content-Length over the limit is refused before reading, and the stream is cancelled the
// moment the running byte count passes the limit.

export type BodyRead =
  | { kind: 'empty' }
  | { kind: 'too_large' }
  | { kind: 'text'; text: string };

export async function readLimitedBody(
  stream: ReadableStream<Uint8Array> | null,
  contentLength: string | null,
  maxBytes: number
): Promise<BodyRead> {
  if (contentLength !== null && contentLength.trim() !== '') {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await stream?.cancel().catch(() => undefined);
      return { kind: 'too_large' };
    }
  }
  if (!stream) return { kind: 'empty' };

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { kind: 'too_large' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return { kind: 'empty' };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return { kind: 'text', text: new TextDecoder('utf-8').decode(bytes) };
}
