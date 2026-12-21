import { describe, it, expect } from 'vitest';
import { calculateMonthlyPay, type PaySettings, type TimeEntryForPay } from './pay';
import { buildSickContext } from './sick-chain';

// Characterisation of the /lon monthly calculation (the reference semantics
// for the pay-calculation unification refactor). Every number below was
// recorded from calculateMonthlyPay at 962a1db, before the refactor. These
// tests must pass unchanged afterwards: aligning the calendar, vacation pot
// and stats TO these amounts is the approved change, changing an amount
// here is a formula change that needs a Boss decision.

const e = (date: string, over: Partial<TimeEntryForPay> = {}): TimeEntryForPay => ({
  date,
  hours: 8,
  startTime: null,
  endTime: null,
  breakMinutes: 0,
  entryType: 'work',
  overtimeType: 'none',
  ...over,
});

const hourlyButik: PaySettings = {
  workplaceType: 'butik',
  contractLevel: '3plus',
  taxRate: 30,
  vacationPayRate: 12,
  vacationPayMode: 'included',
  salaryMode: 'hourly',
  hourlyRate: 175.64,
};

describe('characterisation: hourly mode, OB and breaks', () => {
  it('weekday evening OB with an explicit break period, plus a plain day shift', () => {
    const r = calculateMonthlyPay(
      [
        e('2026-06-03', {
          startTime: '12:00',
          endTime: '21:00',
          hours: 8.5,
          breakMinutes: 30,
          breakPeriods: [{ start: '16:00', end: '16:30' }],
        }),
        e('2026-06-04', { startTime: '08:00', endTime: '16:00', breakMinutes: 30 }),
      ],
      hourlyButik
    );
    expect(r.basePay).toBeCloseTo(2898.06, 2);
    expect(r.totalOB).toBeCloseTo(276.63, 2);
    expect(r.obBreakdown).toEqual([
      { percent: 50, hours: 1.75, amount: expect.closeTo(153.69, 2) },
      { percent: 70, hours: 1, amount: expect.closeTo(122.95, 2) },
    ]);
    expect(r.grossBeforeVacation).toBeCloseTo(3174.69, 2);
    expect(r.vacationPay).toBeCloseTo(380.96, 2);
    expect(r.grossPay).toBeCloseTo(3555.66, 2);
    expect(r.tax).toBeCloseTo(1066.7, 2);
    expect(r.netPay).toBeCloseTo(2488.96, 2);
  });

  it('break minutes without periods come off the longest segment first', () => {
    // 12:00-21:00 with a 30 min break of unknown placement: the fallback
    // allocation takes the break from the longest segment (the plain-time
    // stretch before 18:15), so the OB amount is unchanged. Pinned as-is;
    // see the refactor report's discovered-errors section.
    const withBreak = calculateMonthlyPay(
      [e('2026-06-03', { startTime: '12:00', endTime: '21:00', hours: 8.5, breakMinutes: 30 })],
      hourlyButik
    );
    expect(withBreak.totalOB).toBeCloseTo(276.63, 2);
    // An explicit break period inside OB time does reduce OB.
    const periodInOb = calculateMonthlyPay(
      [
        e('2026-06-03', {
          startTime: '12:00',
          endTime: '21:00',
          hours: 8.5,
          breakMinutes: 30,
          breakPeriods: [{ start: '19:00', end: '19:30' }],
        }),
      ],
      hourlyButik
    );
    expect(periodInOb.totalOB).toBeCloseTo(232.72, 2);
  });
});

describe('characterisation: overtime', () => {
  it('lager stacks OB and kvalificerad overtime', () => {
    const r = calculateMonthlyPay(
      [e('2026-06-03', { startTime: '17:00', endTime: '21:00', hours: 4, overtimeType: 'kvalificerad' })],
      { ...hourlyButik, workplaceType: 'lager', hourlyRate: 100 }
    );
    expect(r.basePay).toBe(400);
    expect(r.totalOB).toBe(120);
    expect(r.overtidKvalificerad).toBe(280);
    expect(r.grossPay).toBe(896);
    expect(r.tax).toBeCloseTo(268.8, 5);
    expect(r.netPay).toBeCloseTo(627.2, 5);
  });
});

describe('characterisation: salary modes', () => {
  it('contract mode pays the contract-table rate when no flat rate/history exists', () => {
    const r = calculateMonthlyPay([e('2026-06-01')], {
      workplaceType: 'none',
      contractLevel: '3plus',
      taxRate: 30,
      vacationPayRate: 12,
      vacationPayMode: 'included',
      salaryMode: 'contract',
    });
    expect(r.hourlyRate).toBeCloseTo(170.73, 5);
    expect(r.basePay).toBeCloseTo(170.73 * 8, 5);
  });

  it('fixed_plus pays the fixed salary as base, derived rate for overtime/sick', () => {
    const r = calculateMonthlyPay(
      [
        e('2026-06-01'),
        e('2026-06-02'),
        e('2026-06-03', { overtimeType: 'enkel' }),
        e('2026-06-04', { entryType: 'sick' }),
        e('2026-06-05', { entryType: 'sick' }),
      ],
      {
        workplaceType: 'none',
        contractLevel: '3plus',
        taxRate: 30,
        vacationPayRate: 12,
        vacationPayMode: 'separate',
        salaryMode: 'fixed_plus',
        fixedMonthlySalary: 32000,
        workingHoursPerMonth: 160,
      }
    );
    expect(r.hourlyRate).toBe(200);
    expect(r.basePay).toBe(32000);
    expect(r.overtidEnkel).toBe(560);
    expect(r.sickPay).toBe(1280);
    expect(r.karensHours).toBe(8);
    expect(r.grossBeforeVacation).toBe(33840);
    expect(r.vacationPay).toBeCloseTo(4060.8, 5);
    expect(r.vacationPayPaid).toBe(0);
    expect(r.grossPay).toBe(33840);
    expect(r.tax).toBe(10152);
    expect(r.netPay).toBe(23688);
    // Per-entry day details carry no base pay in fixed_plus; the fixed
    // salary is a month-level amount.
    expect(r.days.every((d) => d.basePay === 0)).toBe(true);
  });
});

describe('characterisation: tax methods', () => {
  const twentyDays = Array.from({ length: 20 }, (_, i) =>
    e(`2026-06-${String(i + 1).padStart(2, '0')}`)
  );
  const settings: PaySettings = { ...hourlyButik, workplaceType: 'none', hourlyRate: 200 };

  it('table tax (tabell 32, 2026) on the monthly gross', () => {
    const r = calculateMonthlyPay(twentyDays, { ...settings, taxMode: 'table', taxTable: 32, taxYear: 2026 });
    expect(r.grossPay).toBe(35840);
    expect(r.tax).toBe(7165);
    expect(r.netPay).toBe(28675);
  });

  it('percentage tax on the same gross differs from table tax', () => {
    const r = calculateMonthlyPay(twentyDays, settings);
    expect(r.grossPay).toBe(35840);
    expect(r.tax).toBe(10752);
    expect(r.netPay).toBe(25088);
  });
});

describe('characterisation: OB over holidays and year boundary', () => {
  it('overnight shift over New Year prices both halves at 100% (butik)', () => {
    const r = calculateMonthlyPay(
      [e('2025-12-31', { startTime: '20:00', endTime: '04:00' })],
      { ...hourlyButik, hourlyRate: 100 }
    );
    expect(r.basePay).toBe(800);
    expect(r.totalOB).toBe(800);
    expect(r.grossPay).toBe(1792);
    expect(r.netPay).toBeCloseTo(1254.4, 5);
  });

  it('Christmas Eve half-day: 100% OB after 12:00 (butik)', () => {
    const r = calculateMonthlyPay(
      [e('2026-12-24', { startTime: '09:00', endTime: '15:00', hours: 6 })],
      { ...hourlyButik, hourlyRate: 100 }
    );
    expect(r.basePay).toBe(600);
    expect(r.totalOB).toBe(300);
    expect(r.grossPay).toBe(1008);
  });
});

describe('characterisation: pay periods and sick chain', () => {
  const settings: PaySettings = { ...hourlyButik, workplaceType: 'none', hourlyRate: 100 };
  const january = [
    e('2027-01-01', { entryType: 'sick' }),
    e('2027-01-04', { entryType: 'sick' }),
    e('2027-01-05'),
  ];

  it('sick period crossing the month boundary: previous-month context removes the second karens', () => {
    // This is how lib/salary/monthly.ts calls the engine for /lon January:
    // context replayed from December's sick dates.
    const r = calculateMonthlyPay(january, settings, buildSickContext(['2026-12-30', '2026-12-31']));
    expect(r.karensHours).toBe(0);
    expect(r.sickPay).toBe(1280);
    expect(r.grossPay).toBeCloseTo(2329.6, 5);
    expect(r.netPay).toBeCloseTo(1630.72, 2);
  });

  it('the same January without context charges a karensdag (the pot/stats divergence)', () => {
    const r = calculateMonthlyPay(january, settings);
    expect(r.karensHours).toBe(8);
    expect(r.sickPay).toBe(640);
    expect(r.grossPay).toBeCloseTo(1612.8, 5);
  });
});

describe('characterisation: vacation modes', () => {
  const settings: PaySettings = {
    ...hourlyButik,
    workplaceType: 'none',
    hourlyRate: 100,
    vacationPayMode: 'separate',
  };
  const twoDays = [e('2026-07-01'), e('2026-07-02')];

  it('separate mode: accrual to the pot, vacation-days pay added to gross', () => {
    const r = calculateMonthlyPay(twoDays, {
      ...settings,
      vacationDaysPay: 5 * 1333.81,
      vacationDaysCount: 5,
    });
    expect(r.grossBeforeVacation).toBe(1600);
    expect(r.vacationPay).toBe(192);
    expect(r.vacationPayPaid).toBe(0);
    expect(r.vacationDaysPay).toBeCloseTo(6669.05, 2);
    expect(r.grossPay).toBeCloseTo(8269.05, 2);
    expect(r.tax).toBeCloseTo(2480.71, 2);
    expect(r.netPay).toBeCloseTo(5788.33, 2);
  });

  it('separate mode with per-month inclusion pays the accrual out', () => {
    const r = calculateMonthlyPay(twoDays, { ...settings, includeVacationInSalary: true });
    expect(r.vacationPayPaid).toBe(192);
    expect(r.grossPay).toBe(1792);
    expect(r.netPay).toBeCloseTo(1254.4, 5);
  });
});

describe('characterisation: rounding', () => {
  it('odd rates and hours keep full precision; rounding happens at display', () => {
    const r = calculateMonthlyPay(
      [e('2026-06-01', { hours: 7.33 }), e('2026-06-02', { hours: 3.17, overtimeType: 'mertid' })],
      { ...hourlyButik, workplaceType: 'none', hourlyRate: 173.37 }
    );
    expect(r.basePay).toBeCloseTo(1820.39, 2);
    expect(r.overtidMertid).toBeCloseTo(192.35, 2);
    expect(r.grossBeforeVacation).toBeCloseTo(2012.74, 2);
    expect(r.vacationPay).toBeCloseTo(241.53, 2);
    expect(r.grossPay).toBeCloseTo(2254.27, 2);
    expect(r.tax).toBeCloseTo(676.28, 2);
    expect(r.netPay).toBeCloseTo(1577.99, 2);
    // No öre rounding inside the engine: the raw values carry fractions.
    expect(r.grossPay % 1).not.toBe(0);
  });
});
