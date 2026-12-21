import { describe, expect, it } from 'vitest';
import { parseDecimalInput } from './numbers';

describe('parseDecimalInput', () => {
  it('accepts numbers and plain decimals with dot or Swedish comma', () => {
    expect(parseDecimalInput(7.5)).toBe(7.5);
    expect(parseDecimalInput('7.5')).toBe(7.5);
    expect(parseDecimalInput('7,5')).toBe(7.5);
    expect(parseDecimalInput(' 8 ')).toBe(8);
  });

  it('rejects trailing junk parseFloat would have swallowed', () => {
    expect(parseDecimalInput('8abc')).toBeNull();
    expect(parseDecimalInput('')).toBeNull();
    expect(parseDecimalInput('1e3')).toBeNull();
    expect(parseDecimalInput(NaN)).toBeNull();
    expect(parseDecimalInput(null)).toBeNull();
    expect(parseDecimalInput({})).toBeNull();
  });
});
