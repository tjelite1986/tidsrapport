import {
  calculateMonthlyPay,
  type MonthlyPayResult,
  type PaySettings,
  type TimeEntryForPay,
} from './pay';
import { buildSickContext } from './sick-chain';

/**
 * The one shared month computation.
 *
 * /lon (lib/salary/monthly.ts) is the reference semantics. Every other
 * surface that shows pay for a month — calendar-data, the vacation-pay pot,
 * stats, the derived vacation daily rate — must price a month through
 * calculateMonthPay so the same user and month can never show different
 * gross, tax, net or karens in two places.
 *
 * Surfaces keep their own periodisation (which entries they feed in: the
 * pot only counts entries up to today, stats a calendar year, the calendar
 * an arbitrary range mapped onto whole months). What they must not do is
 * prepare the month differently: entries on vacation days are always
 * filtered out before pricing (vacation replaces ordinary time, and a sick
 * entry on a vacation day does not advance the sick chain), and the sick
 * chain always starts from the previous calendar month's sick dates.
 */
export interface MonthPayInput {
  /** All entries in the month, unfiltered. */
  entries: TimeEntryForPay[];
  /** Dates in the month that are vacation days; entries on them are excluded. */
  vacationDates?: Iterable<string>;
  /**
   * Sick-entry dates in the previous calendar month, unfiltered — exactly
   * what lib/salary/monthly.ts replays for /lon. A sick period that started
   * last month therefore gets no second karensdag this month, on every
   * surface.
   */
  prevSickDates?: string[];
  settings: PaySettings;
}

export function calculateMonthPay(input: MonthPayInput): MonthlyPayResult {
  const vacationDates = new Set(input.vacationDates ?? []);
  const entries = input.entries.filter((e) => !vacationDates.has(e.date));
  const prevSickContext =
    input.prevSickDates && input.prevSickDates.length > 0
      ? buildSickContext(input.prevSickDates)
      : undefined;
  return calculateMonthlyPay(entries, input.settings, prevSickContext);
}

/** The calendar month before `month` (YYYY-MM), as YYYY-MM. */
export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const prev = new Date(y, m - 2, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
}

/** Sick-entry dates in `month` among `entries` (any wider set may be passed). */
export function sickDatesInMonth(
  entries: readonly { date: string; entryType: string }[],
  month: string
): string[] {
  return entries
    .filter((e) => e.entryType === 'sick' && e.date.startsWith(month))
    .map((e) => e.date);
}

/**
 * Per-entry pay derived from a monthly result, for surfaces that present
 * single shifts (the calendar). There is no per-shift tax table or fixed
 * salary in the reference calculation — both are month-level — so the
 * month amounts are allocated to entries in a way that sums back exactly:
 *
 * - fixed_plus: the fixed monthly salary is shared over the month's work
 *   entries in proportion to work hours (over all entries when the month
 *   has no work entries), so entry base pay sums to the fixed salary.
 * - vacationPay / vacationPayPaid: shared in proportion to each entry's
 *   gross-before-vacation contribution, summing to the monthly amounts.
 * - tax: the monthly tax (table or percentage, on the full monthly gross
 *   including vacation-days pay) is first split by splitMonthTax into the
 *   part that belongs to the entries and the part that belongs to the
 *   vacation-days pay, in proportion to their gross amounts. Only the
 *   entry part is shared over the entries, in proportion to each entry's
 *   taxable contribution (gross + paid vacation share), so a shift never
 *   carries tax on semesterlön it did not earn. Vacation-days pay and its
 *   tax stay month-level amounts: entry net plus vacationDaysNet sums to
 *   the monthly net exactly (before display rounding; allocation itself
 *   is unrounded, so the sums reconcile to the öre).
 *
 * Known limitation (C2, documented in R1, no formula change): in
 * fixed_plus a month with no work entries shares the whole fixed salary
 * over whatever entries exist, so a single sick/vab entry can carry the
 * entire monthly salary in its per-entry amounts. The month totals are
 * still the /lon amounts; only the per-entry presentation is misleading.
 *
 * Entries without an id cannot be mapped back and are skipped.
 */
export interface EntryPayAllocation {
  basePay: number;
  obAmount: number;
  obSegments: { hours: number; obPercent: number; obAmount: number }[];
  overtimePay: number;
  sickPay: number;
  /** Base + OB + overtime + sick pay: this entry's share of grossBeforeVacation. */
  grossPay: number;
  vacationPay: number;
  vacationPayPaid: number;
  tax: number;
  netPay: number;
  hourlyRate: number;
  rateOverridden: boolean;
}

/**
 * Split the monthly tax between the entries and the vacation-days pay
 * (semesterlön), in proportion to their gross amounts:
 *
 *   vacationDaysTax = tax * vacationDaysPay / grossPay
 *   entryTax        = tax - vacationDaysTax
 *
 * The month tax itself is unchanged (table or percentage on the full
 * gross, exactly as /lon computes it); this only decides which part of
 * it a calendar shift may carry. Before R1 the whole month tax was
 * spread over the shifts, so in a vacation month a shift could show
 * ~27% tax — or a negative net — from tax on semesterlön.
 */
export interface MonthTaxSplit {
  /** Tax belonging to the entries (grossBeforeVacation + vacationPayPaid). */
  entryTax: number;
  /** Tax belonging to the vacation-days pay. */
  vacationDaysTax: number;
  /** Vacation-days pay after its share of the tax. */
  vacationDaysNet: number;
}

export function splitMonthTax(result: MonthlyPayResult): MonthTaxSplit {
  const vacationDaysTax =
    result.grossPay > 0 ? result.tax * (result.vacationDaysPay / result.grossPay) : 0;
  return {
    entryTax: result.tax - vacationDaysTax,
    vacationDaysTax,
    vacationDaysNet: result.vacationDaysPay - vacationDaysTax,
  };
}

/**
 * The calendar's month summary: the /lon month amounts plus the tax
 * split, so the calendar can show semesterersättning (vacationPayPaid)
 * as a separate "varav" row inside the gross total — counted once,
 * never added on top — and reconcile entry net + vacationDaysNet
 * against netPay.
 */
export function calendarMonthSummary(result: MonthlyPayResult) {
  const split = splitMonthTax(result);
  return {
    basePay: result.basePay,
    totalOB: result.totalOB,
    totalOvertimePay: result.totalOvertimePay,
    sickPay: result.sickPay,
    grossBeforeVacation: result.grossBeforeVacation,
    vacationPay: result.vacationPay,
    vacationPayPaid: result.vacationPayPaid,
    vacationDaysPay: result.vacationDaysPay,
    vacationDaysCount: result.vacationDaysCount,
    grossPay: result.grossPay,
    tax: result.tax,
    entryTax: split.entryTax,
    vacationDaysTax: split.vacationDaysTax,
    vacationDaysNet: split.vacationDaysNet,
    netPay: result.netPay,
    karensHours: result.karensHours,
    sickDays: result.sickDays,
    workHours: result.workHours,
    totalHours: result.totalHours,
  };
}

export function allocateEntryPay(
  result: MonthlyPayResult,
  settings: PaySettings
): Map<number, EntryPayAllocation> {
  const isFixedPlus = (settings.salaryMode ?? 'contract') === 'fixed_plus';

  // Fixed-salary shares. Day details carry basePay 0 in fixed_plus; the
  // salary itself is result.basePay.
  const fixedShare = new Map<object, number>();
  if (isFixedPlus && result.basePay !== 0 && result.days.length > 0) {
    const workDays = result.days.filter((d) => d.entryType === 'work');
    const pool = workDays.length > 0 ? workDays : result.days;
    const poolHours = pool.reduce((sum, d) => sum + d.hours, 0);
    for (const day of pool) {
      fixedShare.set(
        day,
        poolHours > 0 ? result.basePay * (day.hours / poolHours) : result.basePay / pool.length
      );
    }
  }

  const grossOf = (day: MonthlyPayResult['days'][number]) =>
    day.basePay + (fixedShare.get(day) ?? 0) + (day.obResult?.totalOBAmount ?? 0) +
    day.overtimePay + day.sickPay;

  const grossTotal = result.days.reduce((sum, d) => sum + grossOf(d), 0);
  const share = (amount: number, gross: number) =>
    grossTotal > 0 ? amount * (gross / grossTotal) : 0;

  const taxableOf = (day: MonthlyPayResult['days'][number]) =>
    grossOf(day) + share(result.vacationPayPaid, grossOf(day));
  const taxableTotal = result.days.reduce((sum, d) => sum + taxableOf(d), 0);

  const { entryTax } = splitMonthTax(result);

  const allocations = new Map<number, EntryPayAllocation>();
  for (const day of result.days) {
    if (day.entryId == null) continue;
    const grossPay = grossOf(day);
    const vacationPayPaid = share(result.vacationPayPaid, grossPay);
    const taxable = grossPay + vacationPayPaid;
    const tax = taxableTotal > 0 ? entryTax * (taxable / taxableTotal) : 0;
    allocations.set(day.entryId, {
      basePay: day.basePay + (fixedShare.get(day) ?? 0),
      obAmount: day.obResult?.totalOBAmount ?? 0,
      obSegments: (day.obResult?.segments ?? [])
        .filter((s) => s.obAmount > 0)
        .map((s) => ({ hours: s.hours, obPercent: s.obPercent, obAmount: s.obAmount })),
      overtimePay: day.overtimePay,
      sickPay: day.sickPay,
      grossPay,
      vacationPay: share(result.vacationPay, grossPay),
      vacationPayPaid,
      tax,
      netPay: taxable - tax,
      hourlyRate: day.hourlyRate,
      rateOverridden: day.rateOverridden,
    });
  }
  return allocations;
}
