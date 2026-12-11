import { describe, expect, it } from 'vitest';
import {
  addDays,
  formatUtcStamp,
  isValidDate,
  stockholmOffsetMinutes,
  stockholmToUtcMs,
  stockholmToday,
} from './stockholm-time';

const utc = (date: string, time: string) => formatUtcStamp(stockholmToUtcMs(date, time));

describe('stockholmToUtcMs', () => {
  it('winter time is UTC+1, summer time UTC+2', () => {
    expect(utc('2026-01-15', '08:00')).toBe('20260115T070000Z');
    expect(utc('2026-07-15', '08:00')).toBe('20260715T060000Z');
  });

  it('spring switch 2026-03-29: before, through and after the gap', () => {
    expect(utc('2026-03-29', '01:59')).toBe('20260329T005900Z'); // still CET
    expect(utc('2026-03-29', '03:00')).toBe('20260329T010000Z'); // already CEST
    expect(utc('2026-03-29', '02:00')).toBe('20260329T010000Z'); // gap -> 03:00 CEST
    expect(utc('2026-03-29', '02:30')).toBe('20260329T013000Z'); // gap -> 03:30 CEST
    expect(utc('2026-03-29', '02:59')).toBe('20260329T015900Z');
  });

  it('autumn switch 2026-10-25: the repeated hour takes the summer-time instance', () => {
    expect(utc('2026-10-25', '01:59')).toBe('20261024T235900Z'); // CEST
    expect(utc('2026-10-25', '02:00')).toBe('20261025T000000Z'); // first 02:00 = CEST
    expect(utc('2026-10-25', '02:30')).toBe('20261025T003000Z');
    expect(utc('2026-10-25', '03:00')).toBe('20261025T020000Z'); // CET
  });

  it('is independent of the process time zone', () => {
    // The function only uses Date.UTC and Intl with an explicit zone; check a second year too.
    expect(utc('2027-03-28', '02:30')).toBe('20270328T013000Z');
    expect(utc('2027-10-31', '02:30')).toBe('20271031T003000Z');
  });

  it('rejects malformed input', () => {
    expect(() => stockholmToUtcMs('2026-02-30', '08:00')).toThrow(RangeError);
    expect(() => stockholmToUtcMs('2026-02-01', '24:00')).toThrow(RangeError);
    expect(() => stockholmToUtcMs('2026-2-1', '08:00')).toThrow(RangeError);
  });
});

describe('helpers', () => {
  it('offset minutes', () => {
    expect(stockholmOffsetMinutes(Date.UTC(2026, 0, 1))).toBe(60);
    expect(stockholmOffsetMinutes(Date.UTC(2026, 6, 1))).toBe(120);
  });

  it('addDays crosses months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30'); // DST day is still one calendar day
  });

  it('stockholmToday follows the local date, not UTC', () => {
    expect(stockholmToday(Date.UTC(2026, 11, 31, 23, 30))).toBe('2027-01-01'); // 00:30 CET
    expect(stockholmToday(Date.UTC(2026, 5, 30, 21, 59))).toBe('2026-06-30'); // 23:59 CEST
    expect(stockholmToday(Date.UTC(2026, 5, 30, 22, 0))).toBe('2026-07-01');
  });

  it('isValidDate', () => {
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
  });
});
