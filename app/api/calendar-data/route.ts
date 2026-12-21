import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { timeEntries, projects, userSettings, users, vacationDays } from '@/lib/db/schema';
import { eq, and, gte, lte } from 'drizzle-orm';
import { allocateEntryPay, isPaidVacationDay } from '@/lib/calculations';
import { computeMonthlySalary } from '@/lib/salary/monthly';
import { getVacationDailyRate } from '@/lib/vacation-rate';
import { parseBreakPeriods } from '@/lib/types/break-periods';
import { isValidDateString } from '@/lib/dates';

export const dynamic = 'force-dynamic';

// The calendar prices whole work months through the same computation as
// /lon (computeMonthlySalary -> calculateMonthPay) and allocates the month
// amounts back to single entries (allocateEntryPay), so a shift, a day and
// the month total in the calendar always agree with the salary page —
// fixed_plus, table tax, vacation inclusion and karens included. A range
// is therefore capped at a year of month computations.
const MAX_RANGE_DAYS = 366;

function monthsInRange(startDate: string, endDate: string): string[] {
  const months: string[] = [];
  let [y, m] = startDate.slice(0, 7).split('-').map(Number);
  const endMonth = endDate.slice(0, 7);
  for (;;) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    months.push(month);
    if (month >= endMonth) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const startDate = searchParams.get('startDate');
  const endDate = searchParams.get('endDate');
  const userId = parseInt(session.user.id);

  if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
    return NextResponse.json({ error: 'startDate och endDate krävs (YYYY-MM-DD)' }, { status: 400 });
  }
  const rangeDays =
    Math.round(
      (new Date(endDate + 'T12:00:00').getTime() - new Date(startDate + 'T12:00:00').getTime()) /
        (1000 * 60 * 60 * 24)
    ) + 1;
  if (rangeDays > MAX_RANGE_DAYS) {
    return NextResponse.json({ error: 'Perioden är för lång (max 366 dagar)' }, { status: 400 });
  }

  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return NextResponse.json({ error: 'Användare hittades inte' }, { status: 404 });
  const settings = db.select().from(userSettings).where(eq(userSettings.userId, userId)).get();
  const vacationPayMode = (settings?.vacationPayMode as 'included' | 'separate') ?? 'included';

  const entries = db
    .select({
      id: timeEntries.id,
      userId: timeEntries.userId,
      projectId: timeEntries.projectId,
      projectName: projects.name,
      date: timeEntries.date,
      hours: timeEntries.hours,
      startTime: timeEntries.startTime,
      endTime: timeEntries.endTime,
      breakMinutes: timeEntries.breakMinutes,
      breakPeriods: timeEntries.breakPeriods,
      entryType: timeEntries.entryType,
      overtimeType: timeEntries.overtimeType,
      hourlyRateOverride: timeEntries.hourlyRateOverride,
      description: timeEntries.description,
      taskSegments: timeEntries.taskSegments,
    })
    .from(timeEntries)
    .leftJoin(projects, eq(timeEntries.projectId, projects.id))
    .where(
      and(
        eq(timeEntries.userId, userId),
        gte(timeEntries.date, startDate),
        lte(timeEntries.date, endDate)
      )
    )
    .all();

  // Price every work month the range touches exactly as /lon does, even
  // when the range is a single day: the per-entry amounts are allocations
  // of that month, so they are the same in the week view, the month view
  // and the entry dialog.
  const payByEntryId = new Map<number, ReturnType<typeof allocateEntryPay> extends Map<number, infer V> ? V : never>();
  const months = [];
  if (rangeDays > 0) {
    for (const month of monthsInRange(startDate, endDate)) {
      const salary = computeMonthlySalary(userId, month);
      if (!salary) continue;
      for (const [entryId, pay] of allocateEntryPay(salary, salary.settings)) {
        payByEntryId.set(entryId, pay);
      }
      months.push({
        month,
        basePay: salary.basePay,
        totalOB: salary.totalOB,
        totalOvertimePay: salary.totalOvertimePay,
        sickPay: salary.sickPay,
        grossBeforeVacation: salary.grossBeforeVacation,
        vacationPay: salary.vacationPay,
        vacationPayPaid: salary.vacationPayPaid,
        vacationDaysPay: salary.vacationDaysPay,
        vacationDaysCount: salary.vacationDaysCount,
        grossPay: salary.grossPay,
        tax: salary.tax,
        netPay: salary.netPay,
        karensHours: salary.karensHours,
        sickDays: salary.sickDays,
        workHours: salary.workHours,
        totalHours: salary.totalHours,
      });
    }
  }

  // Semesterdagar för perioden. Dagersättningen hör till det år dagen tas
  // ut — en period över nyår prissätter december- och januaridagar med
  // respektive års sats, precis som /lon gör per månad.
  const vdays = db
    .select()
    .from(vacationDays)
    .where(and(eq(vacationDays.userId, userId), gte(vacationDays.date, startDate), lte(vacationDays.date, endDate)))
    .all();

  const dailyRateByYear = new Map<number, number>();
  const vacDaysWithPay = vdays.map((v) => {
    const paid = isPaidVacationDay(v.date);
    let dailyPay = 0;
    if (paid && vacationPayMode === 'separate') {
      const year = parseInt(v.date.slice(0, 4));
      if (!dailyRateByYear.has(year)) {
        dailyRateByYear.set(year, getVacationDailyRate(userId, user, settings, year));
      }
      dailyPay = dailyRateByYear.get(year)!;
    }
    return { date: v.date, dailyPay, paid, note: v.note ?? null };
  });

  // Filtrera bort tidinlägg på semesterdagar — semester ersätter ordinarie
  // tid, samma regel som i månadsberäkningen ovan.
  const vacationDates = new Set(vacDaysWithPay.map((v) => v.date));
  const enrichedEntries = entries
    .filter((e) => !vacationDates.has(e.date))
    .map((e) => ({
      ...e,
      breakPeriods: parseBreakPeriods(e.breakPeriods),
      pay: payByEntryId.get(e.id) ?? null,
    }));

  return NextResponse.json({ entries: enrichedEntries, vacationDays: vacDaysWithPay, months });
}
