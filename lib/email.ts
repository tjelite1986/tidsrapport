// Email addresses are account identifiers, so they are stored and looked up
// in one canonical form. Without this, registering as 'Anna@Example.com'
// creates an account that cannot log in as 'anna@example.com', and the same
// address in another case can be registered a second time (the UNIQUE
// constraint on users.email is case-sensitive in SQLite).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trimmed, lowercased address, or null when the value is not a usable email. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}
