import { db } from '@/lib/db';
import { timeEntries, users, userSettings, vacationPayInclusions, vacationDays } from '@/lib/db/schema';
import { eq, and, gte, lte } from 'drizzle-orm';
import {
  calculateMonthPay,
  previousMonth,
  buildPaySettings,
  countPaidVacationDays,
  type PaySettings,
  type TimeEntryForPay,
} from '@/lib/calculations';
import { getVacationDailyRate } from '@/lib/vacation-rate';
import { parseBreakPeriods } from '@/lib/types/break-periods';

/**
 * Monthly pay for one user and one *work* month (YYYY-MM).
 *
 * Extracted verbatim from app/api/salary/route.ts so both /api/salary and
 * /api/payslips can compute the same numbers. `month` may be null, which means
 * "all time entries" — the behaviour /api/salary has always had.
 *
 * Returns null when the user does not exist.
 */
export function computeMonthlySalary(userId: number, month: string | null) {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return null;

  const settings = db.select().from(userSettings).where(eq(userSettings.userId, userId)).get();

  // Get entries for the month
  let conditions = [eq(timeEntries.userId, userId)];
  if (month) {
    conditions.push(gte(timeEntries.date, `${month}-01`));
    conditions.push(lte(timeEntries.date, `${month}-31`));
  }

  const entries = db
    .select()
    .from(timeEntries)
    .where(and(...conditions))
    .all();

  const payEntries: TimeEntryForPay[] = entries.map((e) => ({
    id: e.id,
    date: e.date,
    hours: e.hours,
    startTime: e.startTime,
    endTime: e.endTime,
    breakMinutes: e.breakMinutes,
    breakPeriods: parseBreakPeriods(e.breakPeriods),
    entryType: e.entryType,
    overtimeType: e.overtimeType,
    hourlyRateOverride: e.hourlyRateOverride,
  }));

  // Kolla om semesterersättning ska inkluderas i lönen denna månad
  const inclusion = month
    ? db.select().from(vacationPayInclusions)
        .where(and(eq(vacationPayInclusions.userId, userId), eq(vacationPayInclusions.month, month)))
        .get()
    : null;

  // Sjukdagar i föregående månad, så att en sjukperiod över månadsskiftet
  // inte får en andra karensdag. Samma kontextfönster på alla ytor — se
  // calculateMonthPay.
  let prevSickDates: string[] = [];
  if (month) {
    const prevMonthStr = previousMonth(month);
    const prevEntries = db
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.userId, userId), gte(timeEntries.date, `${prevMonthStr}-01`), lte(timeEntries.date, `${prevMonthStr}-31`)))
      .all();
    prevSickDates = prevEntries.filter((e) => e.entryType === 'sick').map((e) => e.date);
  }

  const vacationPayMode = (settings?.vacationPayMode ?? 'included') as 'included' | 'separate';

  // Beräkna semesterlön för uttagna semesterdagar denna arbetsperiod.
  // Bara vardagar (mån–fre) drar en semesterdag och ger semesterlön — helger
  // inuti en semesterperiod är arbetsfria, precis som på lönebeskedet.
  // Gäller endast i 'separate'-läge (i 'included' finns ingen pot att ta från)
  let vacationDaysPay = 0;
  let vacationDaysCount = 0;
  const vdays = month
    ? db.select().from(vacationDays)
        .where(and(eq(vacationDays.userId, userId), gte(vacationDays.date, `${month}-01`), lte(vacationDays.date, `${month}-31`)))
        .all()
    : [];
  const vacationDates = new Set(vdays.map((v) => v.date));

  if (month && vacationPayMode === 'separate') {
    vacationDaysCount = countPaidVacationDays(vdays.map((v) => v.date));

    if (vacationDaysCount > 0) {
      const workYear = parseInt(month.split('-')[0]);
      vacationDaysPay = vacationDaysCount * getVacationDailyRate(userId, user, settings, workYear);
    }
  }

  const paySettings: PaySettings = buildPaySettings(user, settings, {
    taxYear: month ? parseInt(month.split('-')[0]) : new Date().getFullYear(),
    includeVacationInSalary: inclusion?.includeInSalary ?? false,
    vacationDaysPay,
    vacationDaysCount,
  });

  // calculateMonthPay filtrerar bort tidinlägg på semesterdagar (de ersätts
  // av vacationDaysPay) och startar sjukkedjan från prevSickDates — samma
  // förberedelse som kalender, semesterpott och statistik använder.
  const result = calculateMonthPay({
    entries: payEntries,
    vacationDates,
    prevSickDates,
    settings: paySettings,
  });

  return {
    user: { id: user.id, name: user.name, salaryType: user.salaryType },
    month,
    settings: paySettings,
    ...result,
  };
}
