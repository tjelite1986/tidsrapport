import { describe, expect, it } from 'vitest';
import { validateSettingsInput } from './validate';

describe('validateSettingsInput', () => {
  it('accepts the shape the settings page sends', () => {
    expect(
      validateSettingsInput({
        workplaceType: 'butik',
        contractLevel: '3plus',
        taxRate: 30,
        vacationPayMode: 'separate',
        workingHoursPerMonth: 160,
        salaryMode: 'hourly',
        customHourlyRate: 185.5,
        taxTable: 32,
        defaultStartTime: '08:00',
        departments: JSON.stringify(['Kassa', 'Lager']),
        autoBreakRules: JSON.stringify([{ minHours: 6, breakMinutes: 30 }]),
        vacationDaysPerYear: 25,
      })
    ).toBeNull();
    expect(validateSettingsInput({ customHourlyRate: null, taxTable: null })).toBeNull();
    expect(validateSettingsInput({})).toBeNull();
  });

  it('rejects values that corrupt the pay calculation', () => {
    expect(validateSettingsInput({ workingHoursPerMonth: 0 })).toMatch(/workingHoursPerMonth/);
    expect(validateSettingsInput({ customHourlyRate: -50 })).toMatch(/customHourlyRate/);
    expect(validateSettingsInput({ vacationDaysPerYear: 10000 })).toMatch(/vacationDaysPerYear/);
    expect(validateSettingsInput({ vacationDailyRate: -1 })).toMatch(/vacationDailyRate/);
    expect(validateSettingsInput({ salaryMode: 'whatever' })).toMatch(/salaryMode/);
    expect(validateSettingsInput({ workplaceType: 'kontor' })).toMatch(/workplaceType/);
    expect(validateSettingsInput({ taxTable: 99 })).toMatch(/taxTable/);
    expect(validateSettingsInput({ defaultStartTime: '25:00' })).toMatch(/defaultStartTime/);
  });

  it('rejects malformed JSON fields instead of throwing at the DB bind', () => {
    expect(validateSettingsInput({ departments: { a: 1 } })).toMatch(/avdelningar/);
    expect(validateSettingsInput({ departments: 'not json' })).toMatch(/avdelningar/);
    // A negative auto-break would inflate worked hours on every synced shift.
    expect(validateSettingsInput({ autoBreakRules: [{ minHours: 6, breakMinutes: -480 }] })).toMatch(/rastregler/);
  });
});
