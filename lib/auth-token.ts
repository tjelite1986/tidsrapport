// Session revocation for JWT sessions. The token alone used to be trusted
// for its full 30-day life: demoting or deleting a user, or resetting their
// password, changed nothing until the token expired. The jwt callback now
// re-checks the user row (local SQLite, one indexed lookup) on every
// session read: the role comes from the database, a deleted user is
// revoked, and a password change revokes because the token carries a
// fingerprint of the password hash it was issued against. The JWT is
// encrypted by NextAuth, so the fingerprint is not visible to the client;
// it is a hash of a bcrypt hash and reveals nothing about the password.
import { createHash } from 'crypto';

export function passwordFingerprint(passwordHash: string): string {
  return createHash('sha256').update(passwordHash).digest('hex').slice(0, 32);
}

export interface TokenUserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  passwordHash: string;
}

/**
 * The token to keep, refreshed from the user row, or null to revoke the
 * session (user deleted, password changed since login, or a token issued
 * before fingerprints existed — those users log in once more).
 */
export function refreshToken<T extends Record<string, unknown>>(
  token: T,
  user: TokenUserRow | null | undefined
): T | null {
  if (!user) return null;
  if (token.pwd !== passwordFingerprint(user.passwordHash)) return null;
  return {
    ...token,
    id: String(user.id),
    role: user.role,
    name: user.name,
    email: user.email,
  };
}
