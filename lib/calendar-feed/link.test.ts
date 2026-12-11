import { describe, expect, it } from 'vitest';
import {
  LINK_KEY_LENGTH,
  decryptLinkKey,
  deriveEncryptionKey,
  encryptLinkKey,
  generateLinkKey,
  generateUidNamespace,
  hashLinkKey,
  isWellFormedLinkKey,
} from './link';

// Synthetic secrets only; never a real NEXTAUTH_SECRET.
const SECRET = 'test-secret-for-calendar-feed-unit-tests-0001';
const ROTATED = 'test-secret-for-calendar-feed-unit-tests-0002';
const AAD = 'calendar-feed:17';

describe('link keys', () => {
  it('are 43 base64url characters carrying 256 random bits', () => {
    const key = generateLinkKey();
    expect(key).toHaveLength(LINK_KEY_LENGTH);
    expect(isWellFormedLinkKey(key)).toBe(true);
    expect(Buffer.from(key, 'base64url')).toHaveLength(32);
  });

  it('do not repeat and spread over the whole alphabet', () => {
    const keys = Array.from({ length: 2000 }, generateLinkKey);
    expect(new Set(keys).size).toBe(keys.length);
    const chars = new Set(keys.join(''));
    expect(chars.size).toBe(64); // a non-random or truncated source would not cover all 64
    // Bit balance: a fair source gives ~50 % ones; 2000 x 256 bits -> sigma ~ 0.1 %.
    let ones = 0;
    for (const k of keys) for (const b of Buffer.from(k, 'base64url')) ones += b.toString(2).split('1').length - 1;
    expect(ones / (keys.length * 256)).toBeGreaterThan(0.49);
    expect(ones / (keys.length * 256)).toBeLessThan(0.51);
  });

  it('shape check rejects anything else before a lookup', () => {
    const key = generateLinkKey();
    for (const bad of [key.slice(1), key + 'A', key.slice(0, 42) + '=', key.slice(0, 42) + '/', '', null, undefined, 42, ['x']]) {
      expect(isWellFormedLinkKey(bad)).toBe(false);
    }
  });

  it('hash is SHA-256 hex, deterministic and distinct per key', () => {
    const key = 'A'.repeat(43);
    expect(hashLinkKey('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'); // FIPS 180-2 vector
    expect(hashLinkKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLinkKey(key)).toBe(hashLinkKey(key));
    expect(hashLinkKey(key)).not.toBe(hashLinkKey('B'.repeat(43)));
    expect(hashLinkKey(key)).not.toContain(key);
  });

  it('UID namespaces are 12 hex characters', () => {
    const ns = generateUidNamespace();
    expect(ns).toMatch(/^[0-9a-f]{12}$/);
    expect(generateUidNamespace()).not.toBe(ns);
  });
});

describe('encrypted redisplay (D3)', () => {
  it('round-trips with the same secret and row binding', () => {
    const key = generateLinkKey();
    const enc = encryptLinkKey(key, SECRET, AAD);
    expect(enc).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(enc).not.toContain(key);
    expect(decryptLinkKey(enc, SECRET, AAD)).toBe(key);
  });

  it('uses a fresh IV each time', () => {
    const key = generateLinkKey();
    expect(encryptLinkKey(key, SECRET, AAD)).not.toBe(encryptLinkKey(key, SECRET, AAD));
  });

  it('req 3: after NEXTAUTH_SECRET rotation the stored link cannot be shown, but its hash still matches', () => {
    const key = generateLinkKey();
    const enc = encryptLinkKey(key, SECRET, AAD);
    const storedHash = hashLinkKey(key);
    expect(decryptLinkKey(enc, ROTATED, AAD)).toBeNull();
    expect(hashLinkKey(key)).toBe(storedHash); // lookup is unaffected: the subscription keeps working
    // Regenerating under the new secret gives a displayable link again.
    const fresh = generateLinkKey();
    expect(decryptLinkKey(encryptLinkKey(fresh, ROTATED, AAD), ROTATED, AAD)).toBe(fresh);
  });

  it('a ciphertext moved to another feed row does not decrypt', () => {
    const enc = encryptLinkKey(generateLinkKey(), SECRET, AAD);
    expect(decryptLinkKey(enc, SECRET, 'calendar-feed:18')).toBeNull();
  });

  it('tampering with any part is detected', () => {
    const enc = encryptLinkKey(generateLinkKey(), SECRET, AAD);
    const parts = enc.split('.');
    for (let i = 1; i < 4; i++) {
      const raw = Buffer.from(parts[i], 'base64url');
      raw[0] ^= 1;
      const tampered = [...parts];
      tampered[i] = raw.toString('base64url');
      expect(decryptLinkKey(tampered.join('.'), SECRET, AAD)).toBeNull();
    }
  });

  it('malformed or missing input gives null, never an exception', () => {
    for (const bad of [null, undefined, '', 'v1', 'v2.a.b.c', 'v1.a.b.c', 'v1...', 'not.base64!.x.y']) {
      expect(decryptLinkKey(bad, SECRET, AAD)).toBeNull();
    }
    const enc = encryptLinkKey(generateLinkKey(), SECRET, AAD);
    expect(decryptLinkKey(enc, '', AAD)).toBeNull();
    expect(decryptLinkKey(enc, undefined, AAD)).toBeNull();
  });

  it('refuses to encrypt without a secret or with a malformed key', () => {
    expect(() => encryptLinkKey(generateLinkKey(), '', AAD)).toThrow();
    expect(() => encryptLinkKey('short', SECRET, AAD)).toThrow();
  });

  it('the encryption key is HKDF-derived, 32 bytes, and differs from the secret', () => {
    const k = deriveEncryptionKey(SECRET);
    expect(k).toHaveLength(32);
    expect(k.equals(Buffer.from(SECRET).subarray(0, 32))).toBe(false);
    expect(deriveEncryptionKey(SECRET).equals(k)).toBe(true);
    expect(deriveEncryptionKey(ROTATED).equals(k)).toBe(false);
  });
});
