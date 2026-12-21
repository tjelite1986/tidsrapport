import { describe, expect, it } from 'vitest';
import { validateScheduleInput } from './validate';

const day = { dayOfWeek: 0, startTime: '08:00', endTime: '16:00', breakMinutes: 30 };

describe('validateScheduleInput', () => {
  it('accepts a normal schedule and defaults weekCount to 2', () => {
    const result = validateScheduleInput({ scheduleA: [day], referenceDate: '2026-12-21' });
    expect(result).toMatchObject({ referenceDate: '2026-12-21', weekCount: 2 });
  });

  it('rejects a non-array week instead of wiping the stored schedule', () => {
    expect(validateScheduleInput({ scheduleA: 'x' })).toMatch(/schema/);
    expect(validateScheduleInput(null)).toMatch(/schema/);
    expect(validateScheduleInput({ scheduleA: Array(8).fill(day) })).toMatch(/7 dagar/);
  });

  it('rejects duplicate weekdays, bad times, negative breaks and bad reference dates', () => {
    expect(validateScheduleInput({ scheduleA: [day, day] })).toMatch(/två gånger/);
    expect(validateScheduleInput({ scheduleA: [{ ...day, startTime: '99:99' }] })).toMatch(/tid/);
    expect(validateScheduleInput({ scheduleA: [{ ...day, breakMinutes: -30 }] })).toMatch(/rast/);
    expect(validateScheduleInput({ scheduleA: [day], referenceDate: '2026-02-30' })).toMatch(/referensdatum/);
  });

  it('allows empty days (no times) as the form sends them', () => {
    const result = validateScheduleInput({
      scheduleA: [{ dayOfWeek: 5, startTime: '', endTime: '', breakMinutes: 0 }],
    });
    expect(typeof result).toBe('object');
  });
});
