import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { timeEntries, projects, users, userSettings, vacationPayInclusions, vacationDays } from '@/lib/db/schema';
import { eq, and, gte, lte, sql } from 'drizzle-orm';
import { calculateMonthPay, previousMonth, sickDatesInMonth, buildPaySettings, isPaidVacationDay, type TimeEntryForPay, type PaySettings } from '@/lib/calculations';
import { getVacationDailyRate } from '@/lib/vacation-rate';
import { parseBreakPeriods } from '@/lib/types/break-periods';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const yearParam = searchParams.get('year') || String(new Date().getFullYear());
  const allTime = yearParam === 'all';
  if (!allTime && !/^\d{4}$/.test(yearParam)) {
    return NextResponse.json({ error: 'Ogiltigt år' }, { status: 400 });
  }
  const year = allTime ? String(new Date().getFullYear()) : yearParam;
  const userId = parseInt(session.user.id);

  // Hours per month
  const monthlyHours = db
    .select({
      month: sql<string>`substr(${timeEntries.date}, 1, 7)`,
      totalHours: sql<number>`SUM(${timeEntries.hours})`,
      count: sql<number>`COUNT(*)`,
    })
    .from(timeEntries)
    .where(
      allTime
        ? eq(timeEntries.userId, userId)
        : and(
            eq(timeEntries.userId, userId),
            gte(timeEntries.date, `${year}-01-01`),
            lte(timeEntries.date, `${year}-12-31`)
          )
    )
    .groupBy(sql`substr(${timeEntries.date}, 1, 7)`)
    .all();

  // Hours per project
  const projectHours = db
    .select({
      projectName: projects.name,
      totalHours: sql<number>`SUM(${timeEntries.hours})`,
    })
    .from(timeEntries)
    .leftJoin(projects, eq(timeEntries.projectId, projects.id))
    .where(
      allTime
        ? eq(timeEntries.userId, userId)
        : and(
            eq(timeEntries.userId, userId),
            gte(timeEntries.date, `${year}-01-01`),
            lte(timeEntries.date, `${year}-12-31`)
          )
    )
    .groupBy(projects.name)
    .all();

  // Hours per weekday
  const allEntries = db
    .select({
      date: timeEntries.date,
      hours: timeEntries.hours,
      startTime: timeEntries.startTime,
      endTime: timeEntries.endTime,
      breakMinutes: timeEntries.breakMinutes,
      breakPeriods: timeEntries.breakPeriods,
      entryType: timeEntries.entryType,
      overtimeType: timeEntries.overtimeType,
      hourlyRateOverride: timeEntries.hourlyRateOverride,
      taskSegments: timeEntries.taskSegments,
    })
    .from(timeEntries)
    .where(
      allTime
        ? eq(timeEntries.userId, userId)
        : and(
            eq(timeEntries.userId, userId),
            gte(timeEntries.date, `${year}-01-01`),
            lte(timeEntries.date, `${year}-12-31`)
          )
    )
    .all();

  const weekdayHours: number[] = [0, 0, 0, 0, 0, 0, 0]; // Mon-Sun totalt
  const weekdayCount: number[] = [0, 0, 0, 0, 0, 0, 0]; // antal pass per veckodag
  for (const entry of allEntries) {
    const d = new Date(entry.date + 'T12:00:00');
    const jsDay = d.getDay();
    const idx = jsDay === 0 ? 6 : jsDay - 1;
    weekdayHours[idx] += entry.hours;
    weekdayCount[idx]++;
  }
  const weekdayAvg: number[] = weekdayHours.map((h, i) =>
    weekdayCount[i] > 0 ? h / weekdayCount[i] : 0
  );

  // Entry type distribution
  const entryTypes = db
    .select({
      entryType: timeEntries.entryType,
      totalHours: sql<number>`SUM(${timeEntries.hours})`,
      count: sql<number>`COUNT(*)`,
    })
    .from(timeEntries)
    .where(
      allTime
        ? eq(timeEntries.userId, userId)
        : and(
            eq(timeEntries.userId, userId),
            gte(timeEntries.date, `${year}-01-01`),
            lte(timeEntries.date, `${year}-12-31`)
          )
    )
    .groupBy(timeEntries.entryType)
    .all();

  // Calculate monthly income breakdown (basePay, OB, net) per month
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  const settings = db.select().from(userSettings).where(eq(userSettings.userId, userId)).get();

  const basePaySettings: PaySettings = buildPaySettings(user, settings);

  // Semesterdagar ersätter ordinarie tid — filtrera bort poster på semesterdagar
  // (samma regel som salary-routen) så att inkomstgrafen matchar lönebeskeden
  const allVacationDays = db
    .select({ date: vacationDays.date })
    .from(vacationDays)
    .where(eq(vacationDays.userId, userId))
    .all();
  const vacationDates = new Set(allVacationDays.map((v) => v.date));

  // …och ersätts av semesterlön, annars dippar inkomstgrafen för varje
  // semestermånad. Bara vardagar drar en dag, precis som i /lon.
  const paidVacationDaysByMonth = new Map<string, number>();
  for (const v of allVacationDays) {
    if (!isPaidVacationDay(v.date)) continue;
    const m = v.date.slice(0, 7);
    paidVacationDaysByMonth.set(m, (paidVacationDaysByMonth.get(m) ?? 0) + 1);
  }
  const dailyRateByYear = new Map<number, number>();

  // Hämta inkluderingsinställningar för hela året
  const allInclusions = db
    .select()
    .from(vacationPayInclusions)
    .where(eq(vacationPayInclusions.userId, userId))
    .all();
  const inclusionsByMonth = new Map(allInclusions.map((i) => [i.month, i.includeInSalary]));

  // Group entries by month and calculate pay. A month with paid vacation
  // days but no entries still has pay in /lon (vacation-days pay), so it
  // gets a row here too instead of silently dropping out of the totals.
  const entriesByMonth = new Map<string, typeof allEntries>();
  for (const entry of allEntries) {
    const month = entry.date.slice(0, 7);
    if (!entriesByMonth.has(month)) entriesByMonth.set(month, []);
    entriesByMonth.get(month)!.push(entry);
  }
  if (basePaySettings.vacationPayMode === 'separate') {
    for (const month of paidVacationDaysByMonth.keys()) {
      if (!allTime && !month.startsWith(`${year}-`)) continue;
      if (!entriesByMonth.has(month)) entriesByMonth.set(month, []);
    }
  }

  // Sick dates in December before the stats year, so January's karens
  // context matches /lon even though those entries are outside the year.
  const prevDecemberSick = allTime
    ? []
    : db
        .select({ date: timeEntries.date, entryType: timeEntries.entryType })
        .from(timeEntries)
        .where(
          and(
            eq(timeEntries.userId, userId),
            eq(timeEntries.entryType, 'sick'),
            gte(timeEntries.date, `${parseInt(year) - 1}-12-01`),
            lte(timeEntries.date, `${parseInt(year) - 1}-12-31`)
          )
        )
        .all();
  const sickContextEntries = [...allEntries, ...prevDecemberSick];

  const monthlyIncome: { month: string; basePay: number; obPay: number; overtimePay: number; grossPay: number; netPay: number }[] = [];
  const obDistributionMap = new Map<number, { hours: number; amount: number }>();

  for (const [month, monthEntries] of [...entriesByMonth.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const payEntries: TimeEntryForPay[] = monthEntries.map((e) => ({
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

    const taxYear = parseInt(month.split('-')[0]);

    const vacationDaysCount =
      basePaySettings.vacationPayMode === 'separate' ? (paidVacationDaysByMonth.get(month) ?? 0) : 0;
    let vacationDaysPay = 0;
    if (vacationDaysCount > 0) {
      if (!dailyRateByYear.has(taxYear)) {
        dailyRateByYear.set(taxYear, getVacationDailyRate(userId, user, settings, taxYear));
      }
      vacationDaysPay = vacationDaysCount * dailyRateByYear.get(taxYear)!;
    }

    const paySettings: PaySettings = {
      ...basePaySettings,
      taxYear,
      includeVacationInSalary: inclusionsByMonth.get(month) ?? false,
      vacationDaysPay,
      vacationDaysCount,
    };
    // Same month preparation as /lon: vacation-day filtering and the
    // previous month's sick dates (no second karens at month boundaries).
    const result = calculateMonthPay({
      entries: payEntries,
      vacationDates,
      prevSickDates: sickDatesInMonth(sickContextEntries, previousMonth(month)),
      settings: paySettings,
    });
    monthlyIncome.push({
      month,
      basePay: result.basePay,
      obPay: result.totalOB,
      overtimePay: result.totalOvertimePay,
      grossPay: result.grossPay,
      netPay: result.netPay,
    });

    // Aggregate OB distribution
    for (const ob of result.obBreakdown) {
      const existing = obDistributionMap.get(ob.percent) || { hours: 0, amount: 0 };
      existing.hours += ob.hours;
      existing.amount += ob.amount;
      obDistributionMap.set(ob.percent, existing);
    }
  }

  const obDistribution = Array.from(obDistributionMap.entries())
    .map(([percent, data]) => ({ percent, hours: data.hours, amount: data.amount }))
    .sort((a, b) => a.percent - b.percent);

  // Department hours from task_segments
  const deptTotalMap = new Map<string, number>();
  const deptMonthMap = new Map<string, Map<string, number>>();

  for (const entry of allEntries) {
    if (!entry.taskSegments) continue;
    try {
      const segments = JSON.parse(entry.taskSegments) as { department: string; startTime: string; endTime: string }[];
      const month = entry.date.slice(0, 7);
      for (const seg of segments) {
        if (!seg.department || !seg.startTime || !seg.endTime) continue;
        const [sh, sm] = seg.startTime.split(':').map(Number);
        const [eh, em] = seg.endTime.split(':').map(Number);
        const hours = Math.max(0, (eh * 60 + em) - (sh * 60 + sm)) / 60;
        deptTotalMap.set(seg.department, (deptTotalMap.get(seg.department) || 0) + hours);
        if (!deptMonthMap.has(month)) deptMonthMap.set(month, new Map());
        const mMap = deptMonthMap.get(month)!;
        mMap.set(seg.department, (mMap.get(seg.department) || 0) + hours);
      }
    } catch {}
  }

  const departmentHours = Array.from(deptTotalMap.entries())
    .map(([department, totalHours]) => ({ department, totalHours }))
    .sort((a, b) => b.totalHours - a.totalHours);

  const departmentMonthly = Array.from(deptMonthMap.entries()).map(([month, mMap]) => ({
    month,
    data: Array.from(mMap.entries()).map(([department, hours]) => ({ department, hours })),
  }));

  // Tillgängliga år med data
  const allYearsRaw = db
    .select({ year: sql<string>`substr(${timeEntries.date}, 1, 4)` })
    .from(timeEntries)
    .where(eq(timeEntries.userId, userId))
    .groupBy(sql`substr(${timeEntries.date}, 1, 4)`)
    .all();
  const allYears = allYearsRaw.map((r) => r.year).sort((a, b) => b.localeCompare(a));

  return NextResponse.json({
    year,
    allTime,
    allYears,
    monthlyHours,
    projectHours,
    weekdayHours,
    weekdayAvg,
    weekdayCount,
    entryTypes,
    monthlyIncome,
    obDistribution,
    departmentHours,
    departmentMonthly,
  });
}
