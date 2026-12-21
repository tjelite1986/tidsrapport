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

  it('rejects break periods outside the shift or overlapping', () => {
    const shift = { startTime: '08:00', endTime: '16:00' };
    expect(validateEntryInput({ ...shift, breakPeriods: [{ start: '20:00', end: '21:00' }] }, { requireDate: false })).toMatch(/utanför/);
    expect(validateEntryInput({ ...shift, breakPeriods: [{ start: '12:00', end: '13:00' }, { start: '12:00', end: '13:00' }] }, { requireDate: false })).toMatch(/överlappar/);
    expect(validateEntryInput({ ...shift, breakPeriods: [{ start: '12:00', end: '12:30' }] }, { requireDate: false })).toBeNull();
    // Overnight shift: a break after midnight is inside.
    expect(validateEntryInput({ startTime: '22:00', endTime: '06:00', breakPeriods: [{ start: '01:00', end: '01:30' }] }, { requireDate: false })).toBeNull();
  });

  it('rejects hours with trailing junk, accepts Swedish decimal comma', () => {
    expect(validateEntryInput({ hours: '8abc' }, { requireDate: false })).toMatch(/Timmar/);
    expect(validateEntryInput({ hours: '7,5' }, { requireDate: false })).toBeNull();
  });

  it('rejects break periods with invalid times', () => {
    expect(validateEntryInput({ breakPeriods: [{ start: '99:99', end: '12:00' }] }, { requireDate: false })).toMatch(/rastperiod/);
    expect(validateEntryInput({ breakPeriods: 'x' }, { requireDate: false })).toMatch(/rastperioder/);
    expect(validateEntryInput({ breakPeriods: [{ start: '12:00', end: '12:30' }] }, { requireDate: false })).toBeNull();
  });
});
