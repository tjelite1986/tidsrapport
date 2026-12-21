import { describe, expect, it } from 'vitest';
import { addDaysToDateString, isValidDateString, isValidMonthString, toLocalDateString } from './dates';

describe('isValidDateString', () => {
  it('accepts real calendar dates, including leap day', () => {
    expect(isValidDateString('2026-12-21')).toBe(true);
    expect(isValidDateString('2028-02-29')).toBe(true);
  });

  it('rejects dates that do not exist instead of rolling over', () => {
    // new Date('2026-02-30T12:00:00') is 2 March, not an invalid date.
    expect(isValidDateString('2026-02-30')).toBe(false);
    expect(isValidDateString('2026-02-29')).toBe(false); // 2026 is not a leap year
    expect(isValidDateString('2026-04-31')).toBe(false);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('2026-00-10')).toBe(false);
    expect(isValidDateString('2026-01-00')).toBe(false);
  });

  it('rejects other shapes and non-strings', () => {
    expect(isValidDateString('2026-1-1')).toBe(false);
    expect(isValidDateString('21/12/2026')).toBe(false);
    expect(isValidDateString('2026-12-21T10:00:00')).toBe(false);
    expect(isValidDateString('')).toBe(false);
    expect(isValidDateString(null)).toBe(false);
    expect(isValidDateString(undefined)).toBe(false);
    expect(isValidDateString(20261221)).toBe(false);
  });
});

describe('toLocalDateString', () => {
  it('uses local components, not UTC', () => {
    // Constructed from local components, so this is 21 Dec in every timezone;
    // toISOString() would give the UTC date, which differs near midnight.
    expect(toLocalDateString(new Date(2026, 11, 21, 0, 30))).toBe('2026-12-21');
    expect(toLocalDateString(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

describe('addDaysToDateString', () => {
  it('crosses month and year boundaries', () => {
    expect(addDaysToDateString('2026-12-21', -30)).toBe('2026-11-21');
    expect(addDaysToDateString('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDaysToDateString('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysToDateString('2026-03-29', 1)).toBe('2026-03-30'); // DST start in Sweden
    expect(addDaysToDateString('2026-10-25', 1)).toBe('2026-10-26'); // DST end in Sweden
  });

  it('throws on a malformed date', () => {
    expect(() => addDaysToDateString('21/12/2026', 1)).toThrow(RangeError);
  });
});

describe('isValidMonthString', () => {
  it('accepts real months and rejects month 00/13 and other shapes', () => {
    expect(isValidMonthString('2026-12')).toBe(true);
    expect(isValidMonthString('2026-01')).toBe(true);
    // '2026-99' used to make the payslip document compute ~99 months.
    expect(isValidMonthString('2026-99')).toBe(false);
    expect(isValidMonthString('2026-00')).toBe(false);
    expect(isValidMonthString('2026-13')).toBe(false);
    expect(isValidMonthString('2026-12-01')).toBe(false);
    expect(isValidMonthString(null)).toBe(false);
  });
});
