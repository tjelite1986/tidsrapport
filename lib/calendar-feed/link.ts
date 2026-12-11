import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'crypto';

// Link keys for the calendar subscription URL (Calendar Connect 2.2, phase B; Boss decision D3).
//
// - The key is 32 bytes from crypto.randomBytes, base64url (43 characters, 256 bits).
// - The DB looks a feed up by SHA-256(key) only; the key itself is never a lookup column.
// - For redisplay the key is also stored encrypted with AES-256-GCM. The encryption key is
//   HKDF-SHA256(NEXTAUTH_SECRET, info 'tidsrapport-calendar-feed-v1'), so a copy of the DB
//   volume alone cannot reveal live links.
// - Additional authenticated data binds a ciphertext to its feed row, so a ciphertext copied
//   to another row does not decrypt.
//
// NEXTAUTH_SECRET rotation (supplementary requirement 3): decryptLinkKey() then returns null.
// The link itself keeps working (lookup is by hash, which does not involve the secret); only
// "show the link again" is lost, and the user regenerates to get a new, displayable link.

export const LINK_KEY_BYTES = 32;
export const LINK_KEY_LENGTH = 43;
const HKDF_INFO = 'tidsrapport-calendar-feed-v1';
const FORMAT_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

export function generateLinkKey(): string {
  return randomBytes(LINK_KEY_BYTES).toString('base64url');
}

/** A random per-feed namespace for event UIDs (hex, so it never contains the UID separator). */
export function generateUidNamespace(): string {
  return randomBytes(6).toString('hex');
}

/** Shape check before any DB lookup; anything else is answered as "not found". */
export function isWellFormedLinkKey(key: unknown): key is string {
  return typeof key === 'string' && KEY_RE.test(key);
}

export function hashLinkKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

export function deriveEncryptionKey(secret: string | undefined | null): Buffer {
  if (!secret) throw new Error('NEXTAUTH_SECRET is not set');
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), HKDF_INFO, 32));
}

export function encryptLinkKey(key: string, secret: string | undefined | null, aad: string): string {
  if (!isWellFormedLinkKey(key)) throw new Error('Malformed link key');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveEncryptionKey(secret), iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [FORMAT_VERSION, iv.toString('base64url'), ct.toString('base64url'), tag.toString('base64url')].join('.');
}

/** The key, or null when the value is malformed, tampered with, bound to another row or the secret changed. */
export function decryptLinkKey(enc: string | null | undefined, secret: string | undefined | null, aad: string): string | null {
  if (!enc) return null;
  const parts = enc.split('.');
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const ct = Buffer.from(parts[2], 'base64url');
    const tag = Buffer.from(parts[3], 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null;
    const decipher = createDecipheriv('aes-256-gcm', deriveEncryptionKey(secret), iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    const key = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    return isWellFormedLinkKey(key) ? key : null;
  } catch {
    return null;
  }
}
