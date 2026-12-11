import { describe, expect, it } from 'vitest';
import { readLimitedBody } from './body';

const streamOf = (text: string) => new Response(text).body;

describe('readLimitedBody', () => {
  it('counts bytes, not characters', async () => {
    // 5000 x 'å' is 5000 characters but 10000 UTF-8 bytes.
    expect(await readLimitedBody(streamOf('å'.repeat(5000)), null, 8192)).toEqual({ kind: 'too_large' });
    expect(await readLimitedBody(streamOf('å'.repeat(4096)), null, 8192)).toEqual({ kind: 'text', text: 'å'.repeat(4096) });
  });

  it('exactly at the limit is accepted, one byte over is not', async () => {
    expect((await readLimitedBody(streamOf('x'.repeat(8192)), null, 8192)).kind).toBe('text');
    expect((await readLimitedBody(streamOf('x'.repeat(8193)), null, 8192)).kind).toBe('too_large');
  });

  it('empty or missing body is empty; a bogus Content-Length is ignored in favour of the count', async () => {
    expect(await readLimitedBody(null, null, 8192)).toEqual({ kind: 'empty' });
    expect(await readLimitedBody(streamOf(''), '0', 8192)).toEqual({ kind: 'empty' });
    expect((await readLimitedBody(streamOf('x'.repeat(9000)), '10', 8192)).kind).toBe('too_large');
    expect((await readLimitedBody(streamOf('{}'), 'abc', 8192)).kind).toBe('text');
  });
});
