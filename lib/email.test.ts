import { describe, expect, it } from 'vitest';
import { normalizeEmail } from './email';

describe('normalizeEmail', () => {
  it('trims and lowercases so login matches registration', () => {
    expect(normalizeEmail('  Anna@Example.COM ')).toBe('anna@example.com');
    expect(normalizeEmail('anna@example.com')).toBe('anna@example.com');
  });

  it('rejects values that are not usable addresses', () => {
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail('anna')).toBeNull();
    expect(normalizeEmail('anna@example')).toBeNull();
    expect(normalizeEmail('anna @example.com')).toBeNull();
    expect(normalizeEmail('anna@@example.com')).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
    expect(normalizeEmail(42)).toBeNull();
  });
});
