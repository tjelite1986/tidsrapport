import { describe, it, expect } from 'vitest';
import { calculateMonthPay, allocateEntryPay, splitMonthTax, calendarMonthSummary, previousMonth, sickDatesInMonth } from './month-pay';
import { calculateMonthlyPay, type PaySettings, type TimeEntryForPay } from './pay';
import { buildSickContext } from './sick-chain';

// Equivalence: every surface prices a month through calculateMonthPay, so
// these tests pin that the shared preparation (vacation-day filtering,
// previous-month sick context) and the calendar's per-entry allocation
// reproduce the /lon monthly amounts exactly.

let nextId = 1;
const e = (date: string, over: Partial<TimeEntryForPay> = {}): TimeEntryForPay => ({
  id: nextId++,
  date,
  hours: 8,
  startTime: null,
  endTime: null,
  breakMinutes: 0,
  entryType: 'work',
  overtimeType: 'none',
  ...over,
});

const hourly: PaySettings = {
  workplaceType: 'butik',
  contractLevel: '3plus',
  taxRate: 30,
  vacationPayRate: 12,
  vacationPayMode: 'included',
  salaryMode: 'hourly',
  hourlyRate: 175.64,
};

describe('calculateMonthPay preparation', () => {
  it('filters entries on vacation days before pricing, sick entries included', () => {
    const entries = [
      e('2026-07-01'),
      e('2026-07-02'), // vacation day with a leftover shift
      e('2026-07-03', { entryType: 'sick' }), // sick on a vacation day
      e('2026-07-06', { entryType: 'sick' }),
      e('2026-07-07', { entryType: 'sick' }),
    ];
    const settings: PaySettings = { ...hourly, workplaceType: 'none', hourlyRate: 100 };
    const r = calculateMonthPay({
      entries,
      vacationDates: ['2026-07-02', '2026-07-03'],
      settings,
    });
    // Only 07-01 work and 07-06/07 sick are priced. The sick entry on the
    // vacation day does not advance the chain, so 07-06 is the karensdag.
    expect(r.days.map((d) => d.date)).toEqual(['2026-07-01', '2026-07-06', '2026-07-07']);
    expect(r.basePay).toBe(800);
    expect(r.karensHours).toBe(8);
    expect(r.sickPay).toBe(640);
    // Identical to calling the reference engine the way /lon does.
    const reference = calculateMonthlyPay(
      entries.filter((x) => x.date !== '2026-07-02' && x.date !== '2026-07-03'),
      settings
    );
    expect(r.grossPay).toBe(reference.grossPay);
    expect(r.tax).toBe(reference.tax);
    expect(r.netPay).toBe(reference.netPay);
  });

  it('replays previous-month sick dates so a boundary-crossing period has one karens', () => {
    const settings: PaySettings = { ...hourly, workplaceType: 'none', hourlyRate: 100 };
    const january = [
      e('2027-01-01', { entryType: 'sick' }),
      e('2027-01-04', { entryType: 'sick' }),
      e('2027-01-05'),
    ];
    const r = calculateMonthPay({
      entries: january,
      prevSickDates: ['2026-12-30', '2026-12-31'],
      settings,
    });
    const reference = calculateMonthlyPay(
      january,
      settings,
      buildSickContext(['2026-12-30', '2026-12-31'])
    );
    expect(r.karensHours).toBe(0);
    expect(r.sickPay).toBe(reference.sickPay);
    expect(r.grossPay).toBe(reference.grossPay);
    expect(r.netPay).toBe(reference.netPay);
  });

  it('previousMonth and sickDatesInMonth pick the right context window', () => {
    expect(previousMonth('2027-01')).toBe('2026-12');
    expect(previousMonth('2026-06')).toBe('2026-05');
    const entries = [
      { date: '2026-12-31', entryType: 'sick' },
      { date: '2026-12-30', entryType: 'work' },
      { date: '2027-01-01', entryType: 'sick' },
    ];
    expect(sickDatesInMonth(entries, previousMonth('2027-01'))).toEqual(['2026-12-31']);
  });
});

describe('allocateEntryPay equivalence with the monthly result', () => {
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

  it('hourly + OB + overtime: entry gross/vacation/tax/net sum to the month', () => {
    const entries = [
      e('2026-06-03', {
        startTime: '12:00',
        endTime: '21:00',
        hours: 8.5,
        breakMinutes: 30,
        breakPeriods: [{ start: '16:00', end: '16:30' }],
      }),
      e('2026-06-04', { overtimeType: 'enkel' }),
      e('2026-06-05', { entryType: 'sick' }),
      e('2026-06-08', { entryType: 'sick' }),
      e('2026-06-09', { entryType: 'vab' }),
    ];
    const r = calculateMonthPay({ entries, settings: hourly });
    const alloc = [...allocateEntryPay(r, hourly).values()];
    expect(alloc).toHaveLength(entries.length);
    expect(sum(alloc.map((a) => a.grossPay))).toBeCloseTo(r.grossBeforeVacation, 9);
    expect(sum(alloc.map((a) => a.basePay))).toBeCloseTo(r.basePay, 9);
    expect(sum(alloc.map((a) => a.obAmount))).toBeCloseTo(r.totalOB, 9);
    expect(sum(alloc.map((a) => a.overtimePay))).toBeCloseTo(r.totalOvertimePay, 9);
    expect(sum(alloc.map((a) => a.sickPay))).toBeCloseTo(r.sickPay, 9);
    expect(sum(alloc.map((a) => a.vacationPay))).toBeCloseTo(r.vacationPay, 9);
    expect(sum(alloc.map((a) => a.tax))).toBeCloseTo(r.tax, 9);
    expect(sum(alloc.map((a) => a.netPay))).toBeCloseTo(r.netPay, 9);
  });

  it('fixed_plus: fixed salary is shared over work entries and sums to the month', () => {
    const settings: PaySettings = {
      workplaceType: 'none',
      contractLevel: '3plus',
      taxRate: 30,
      vacationPayRate: 12,
      vacationPayMode: 'separate',
      salaryMode: 'fixed_plus',
      fixedMonthlySalary: 32000,
      workingHoursPerMonth: 160,
    };
    const entries = [
      e('2026-06-01'),
      e('2026-06-02', { hours: 4 }),
      e('2026-06-03', { overtimeType: 'enkel' }),
      e('2026-06-04', { entryType: 'sick' }),
      e('2026-06-05', { entryType: 'sick' }),
    ];
    const r = calculateMonthPay({ entries, settings });
    const byId = allocateEntryPay(r, settings);
    const alloc = entries.map((x) => byId.get(x.id!)!);
    // Work hours 8+4+8=20: shares 12800 / 6400 / 12800, sick entries get none.
    expect(alloc[0].basePay).toBeCloseTo(12800, 9);
    expect(alloc[1].basePay).toBeCloseTo(6400, 9);
    expect(alloc[2].basePay).toBeCloseTo(12800, 9);
    expect(alloc[3].basePay).toBe(0);
    expect(sum(alloc.map((a) => a.basePay))).toBeCloseTo(r.basePay, 9);
    expect(sum(alloc.map((a) => a.grossPay))).toBeCloseTo(r.grossBeforeVacation, 9);
    expect(sum(alloc.map((a) => a.vacationPay))).toBeCloseTo(r.vacationPay, 9);
    expect(sum(alloc.map((a) => a.tax))).toBeCloseTo(r.tax, 9);
    expect(sum(alloc.map((a) => a.netPay))).toBeCloseTo(r.netPay, 9);
    // Overtime/sick still price at the derived rate (32000/160 = 200).
    expect(alloc[2].overtimePay).toBe(560);
    expect(alloc[4].sickPay).toBe(1280);
    expect(alloc[0].hourlyRate).toBe(200);
  });

  it('table tax: monthly table tax is allocated, not recomputed per entry', () => {
    const settings: PaySettings = {
      ...hourly,
      workplaceType: 'none',
      hourlyRate: 200,
      taxMode: 'table',
      taxTable: 32,
      taxYear: 2026,
    };
    const entries = Array.from({ length: 20 }, (_, i) =>
      e(`2026-06-${String(i + 1).padStart(2, '0')}`)
    );
    const r = calculateMonthPay({ entries, settings });
    expect(r.tax).toBe(7165); // characterised /lon amount
    const alloc = [...allocateEntryPay(r, settings).values()];
    expect(sum(alloc.map((a) => a.tax))).toBeCloseTo(7165, 9);
    expect(sum(alloc.map((a) => a.netPay))).toBeCloseTo(r.netPay, 9);
    // Equal entries share equally: 7165/20 each, not 30% of the shift.
    for (const a of alloc) expect(a.tax).toBeCloseTo(7165 / 20, 9);
  });

  it('M1: vacation-days tax stays with the vacation pay, not on the shifts', () => {
    const settings: PaySettings = {
      ...hourly,
      workplaceType: 'none',
      hourlyRate: 100,
      vacationPayMode: 'separate',
      vacationDaysPay: 5 * 1333.81,
      vacationDaysCount: 5,
    };
    const entries = [e('2026-07-01'), e('2026-07-02')];
    const r = calculateMonthPay({ entries, settings });
    // Month (unchanged /lon amounts): gross 1600 + 6669.05, tax 30%.
    expect(r.grossPay).toBeCloseTo(8269.05, 9);
    expect(r.tax).toBeCloseTo(2480.715, 9);
    expect(r.netPay).toBeCloseTo(5788.335, 9);
    const alloc = [...allocateEntryPay(r, settings).values()];
    expect(sum(alloc.map((a) => a.grossPay))).toBeCloseTo(r.grossBeforeVacation, 9);
    // Each 800 kr shift carries only its own 30% tax: 240, net 560.
    // Before R1 each shift carried half the whole month tax (1240.36)
    // and showed net -440.36.
    for (const a of alloc) {
      expect(a.tax).toBeCloseTo(240, 9);
      expect(a.netPay).toBeCloseTo(560, 9);
    }
    const split = splitMonthTax(r);
    expect(split.entryTax).toBeCloseTo(480, 9);
    expect(split.vacationDaysTax).toBeCloseTo(2000.715, 9);
    expect(split.vacationDaysNet).toBeCloseTo(4668.335, 9);
    expect(split.entryTax + split.vacationDaysTax).toBeCloseTo(r.tax, 9);
    expect(sum(alloc.map((a) => a.tax))).toBeCloseTo(split.entryTax, 9);
    expect(sum(alloc.map((a) => a.netPay)) + split.vacationDaysNet).toBeCloseTo(r.netPay, 9);
  });

  it('M1: one shift in a vacation month does not go negative from vacation tax', () => {
    const settings: PaySettings = {
      ...hourly,
      workplaceType: 'none',
      hourlyRate: 100,
      vacationPayMode: 'separate',
      vacationDaysPay: 20000,
      vacationDaysCount: 15,
    };
    const entries = [e('2026-07-01')];
    const r = calculateMonthPay({ entries, settings });
    expect(r.grossPay).toBe(20800);
    expect(r.tax).toBe(6240);
    expect(r.netPay).toBe(14560);
    const [a] = [...allocateEntryPay(r, settings).values()];
    // Before R1: tax 6240 on the single 800 kr shift, net -5440.
    expect(a.tax).toBeCloseTo(240, 9);
    expect(a.netPay).toBeCloseTo(560, 9);
    const split = splitMonthTax(r);
    expect(split.vacationDaysTax).toBeCloseTo(6000, 9);
    expect(a.netPay + split.vacationDaysNet).toBeCloseTo(r.netPay, 9);
  });

  it('M1: table tax in a vacation month keeps the month effective rate per shift', () => {
    const settings: PaySettings = {
      ...hourly,
      workplaceType: 'none',
      hourlyRate: 200,
      taxMode: 'table',
      taxTable: 32,
      taxYear: 2026,
      vacationDaysPay: 10000,
      vacationDaysCount: 8,
    };
    const entries = ['2026-07-01','2026-07-02','2026-07-03','2026-07-06','2026-07-07'].map((d) => e(d));
    const r = calculateMonthPay({ entries, settings });
    const alloc = [...allocateEntryPay(r, settings).values()];
    const split = splitMonthTax(r);
    expect(split.entryTax + split.vacationDaysTax).toBeCloseTo(r.tax, 9);
    expect(sum(alloc.map((a) => a.tax))).toBeCloseTo(split.entryTax, 9);
    expect(sum(alloc.map((a) => a.netPay)) + split.vacationDaysNet).toBeCloseTo(r.netPay, 9);
    for (const a of alloc) {
      const taxable = a.grossPay + a.vacationPayPaid;
      expect(a.tax / taxable).toBeCloseTo(r.tax / r.grossPay, 9);
      expect(a.netPay).toBeGreaterThan(0);
    }
  });

  it('M1: fixed_plus vacation month splits tax the same way', () => {
    const settings: PaySettings = {
      workplaceType: 'none',
      contractLevel: '3plus',
      taxRate: 30,
      vacationPayRate: 12,
      vacationPayMode: 'separate',
      salaryMode: 'fixed_plus',
      fixedMonthlySalary: 32000,
      workingHoursPerMonth: 160,
      vacationDaysPay: 10000,
      vacationDaysCount: 8,
    };
    const entries = [e('2026-07-01'), e('2026-07-02')];
    const r = calculateMonthPay({ entries, settings });
    expect(r.grossPay).toBe(42000);
    expect(r.tax).toBe(12600);
    const alloc = [...allocateEntryPay(r, settings).values()];
    const split = splitMonthTax(r);
    expect(split.entryTax).toBeCloseTo(9600, 9);
    expect(split.vacationDaysTax).toBeCloseTo(3000, 9);
    expect(sum(alloc.map((a) => a.tax))).toBeCloseTo(9600, 9);
    expect(sum(alloc.map((a) => a.netPay)) + split.vacationDaysNet).toBeCloseTo(r.netPay, 9);
  });

  it('C1: month summary shows paid vacation compensation inside gross, once', () => {
    const settings: PaySettings = {
      ...hourly,
      workplaceType: 'none',
      hourlyRate: 100,
      vacationPayMode: 'included',
      vacationDaysPay: 2000,
      vacationDaysCount: 2,
    };
    const entries = [e('2026-07-01'), e('2026-07-02')];
    const r = calculateMonthPay({ entries, settings });
    const summary = calendarMonthSummary(r);
    // 1600 work + 192 semesterersättning (12%, included) + 2000 semesterlön.
    expect(summary.grossBeforeVacation).toBeCloseTo(1600, 9);
    expect(summary.vacationPayPaid).toBeCloseTo(192, 9);
    expect(summary.vacationDaysPay).toBeCloseTo(2000, 9);
    expect(summary.grossPay).toBeCloseTo(3792, 9);
    expect(
      summary.grossBeforeVacation + summary.vacationPayPaid + summary.vacationDaysPay
    ).toBeCloseTo(summary.grossPay, 9);
    expect(summary.tax).toBeCloseTo(r.tax, 9);
    expect(summary.netPay).toBeCloseTo(r.netPay, 9);
    expect(summary.entryTax + summary.vacationDaysTax).toBeCloseTo(summary.tax, 9);
  });

  it('M1: OB and a sick period over the month boundary still reconcile exactly', () => {
    const settings: PaySettings = {
      ...hourly,
      vacationPayMode: 'separate',
      vacationDaysPay: 4000,
      vacationDaysCount: 3,
    };
    const entries = [
      e('2026-07-01', {
        startTime: '12:00', endTime: '21:00', hours: 8.5,
        breakMinutes: 30, breakPeriods: [{ start: '16:00', end: '16:30' }],
      }),
      e('2026-07-02', { entryType: 'sick' }),
      e('2026-07-03', { entryType: 'sick' }),
    ];
    const r = calculateMonthPay({ entries, prevSickDates: ['2026-06-30'], settings });
    expect(r.karensHours).toBe(0);
    expect(r.totalOB).toBeGreaterThan(0);
    const alloc = [...allocateEntryPay(r, settings).values()];
    const split = splitMonthTax(r);
    expect(sum(alloc.map((a) => a.grossPay))).toBeCloseTo(r.grossBeforeVacation, 9);
    expect(sum(alloc.map((a) => a.tax))).toBeCloseTo(split.entryTax, 9);
    expect(sum(alloc.map((a) => a.netPay)) + split.vacationDaysNet).toBeCloseTo(r.netPay, 9);
    // Rounded to öre for display, the parts still sum to the month total.
    const ore = (n: number) => Math.round(n * 100);
    expect(ore(sum(alloc.map((a) => a.netPay))) + ore(split.vacationDaysNet))
      .toBeGreaterThanOrEqual(ore(r.netPay) - 1);
    expect(ore(sum(alloc.map((a) => a.netPay))) + ore(split.vacationDaysNet))
      .toBeLessThanOrEqual(ore(r.netPay) + 1);
  });

  it('M1: a month with vacation pay but no entries puts all tax on the vacation pay', () => {
    const settings: PaySettings = {
      ...hourly,
      workplaceType: 'none',
      hourlyRate: 100,
      vacationPayMode: 'separate',
      vacationDaysPay: 10000,
      vacationDaysCount: 8,
    };
    const r = calculateMonthPay({ entries: [], settings });
    expect(r.grossPay).toBe(10000);
    expect(r.tax).toBe(3000);
    expect(allocateEntryPay(r, settings).size).toBe(0);
    const split = splitMonthTax(r);
    expect(split.entryTax).toBeCloseTo(0, 9);
    expect(split.vacationDaysTax).toBeCloseTo(3000, 9);
    expect(split.vacationDaysNet).toBeCloseTo(r.netPay, 9);
  });

  it('C2 known limitation: fixed_plus without work entries loads the salary on the single entry', () => {
    const settings: PaySettings = {
      workplaceType: 'none',
      contractLevel: '3plus',
      taxRate: 30,
      vacationPayRate: 12,
      vacationPayMode: 'separate',
      salaryMode: 'fixed_plus',
      fixedMonthlySalary: 32000,
      workingHoursPerMonth: 160,
    };
    const entries = [e('2026-07-01', { entryType: 'sick' })];
    const r = calculateMonthPay({ entries, settings });
    const [a] = [...allocateEntryPay(r, settings).values()];
    // Documented limitation, not a formula: month totals are the /lon
    // amounts, but the lone entry carries the whole fixed salary.
    expect(a.basePay).toBeCloseTo(32000, 9);
    expect(r.grossPay).toBeCloseTo(32000, 9);
  });

  it('separate mode with inclusion: paid vacation share is in entry net', () => {
    const settings: PaySettings = {
      ...hourly,
      workplaceType: 'none',
      hourlyRate: 100,
      vacationPayMode: 'separate',
      includeVacationInSalary: true,
    };
    const entries = [e('2026-07-01'), e('2026-07-02', { hours: 4 })];
    const r = calculateMonthPay({ entries, settings });
    const alloc = [...allocateEntryPay(r, settings).values()];
    expect(sum(alloc.map((a) => a.vacationPayPaid))).toBeCloseTo(r.vacationPayPaid, 9);
    expect(sum(alloc.map((a) => a.netPay))).toBeCloseTo(r.netPay, 9);
  });
});
