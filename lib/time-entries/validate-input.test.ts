import { describe, expect, it } from 'vitest';
import { validateEntryInput } from './validate-input';

const valid = { date: '2026-12-21', startTime: '08:00', endTime: '16:00', entryType: 'work' };

describe('validateEntryInput', () => {
  it('accepts a normal shift and a partial update without a date', () => {
    expect(validateEntryInput(valid, { requireDate: true })).toBeNull();
    expect(validateEntryInput({ description: 'x' }, { requireDate: false })).toBeNull();
    expect(validateEntryInput({ hours: 8, entryType: 'sick' }, { requireDate: false })).toBeNull();
  });

  it('rejects a date that does not exist', () => {
    expect(validateEntryInput({ ...valid, date: '2026-02-30' }, { requireDate: true })).toMatch(/datum/);
  });

  it('rejects out-of-range hours instead of letting PUT keep the old value', () => {
    for (const hours of [0, -5, 24.5, 100, 'abc']) {
      expect(validateEntryInput({ hours }, { requireDate: false })).toMatch(/Timmar/);
    }
  });

  it('rejects a negative or oversized break, which would inflate worked hours', () => {
    expect(validateEntryInput({ breakMinutes: -600 }, { requireDate: false })).toMatch(/rast/);
    expect(validateEntryInput({ breakMinutes: 2000 }, { requireDate: false })).toMatch(/rast/);
    expect(validateEntryInput({ breakMinutes: '30' }, { requireDate: false })).toMatch(/rast/);
    expect(validateEntryInput({ breakMinutes: 30 }, { requireDate: false })).toBeNull();
  });

  it('rejects break periods with invalid times', () => {
    expect(validateEntryInput({ breakPeriods: [{ start: '99:99', end: '12:00' }] }, { requireDate: false })).toMatch(/rastperiod/);
    expect(validateEntryInput({ breakPeriods: 'x' }, { requireDate: false })).toMatch(/rastperioder/);
    expect(validateEntryInput({ breakPeriods: [{ start: '12:00', end: '12:30' }] }, { requireDate: false })).toBeNull();
  });
});
