import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { vacationDays, userSettings, users } from '@/lib/db/schema';
import { getVacationDailyRate, getManualVacationDailyRate } from '@/lib/vacation-rate';
import { eq, and } from 'drizzle-orm';
import { isPaidVacationDay, countPaidVacationDays } from '@/lib/calculations';
import { isValidDateString } from '@/lib/dates';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 });

  const userId = parseInt(session.user.id);

  const user = db.select().from(users).where(eq(users.id, userId)).get();
  const settings = db.select().from(userSettings).where(eq(userSettings.userId, userId)).get();
  const daysPerYear = settings?.vacationDaysPerYear ?? 25;

  // Kalenderår-modell: 1 jan – 31 dec
  const today = new Date();
  const currentYear = today.getFullYear();
  const requestedYear = parseInt(req.nextUrl.searchParams.get('year') ?? String(currentYear));
  const year = isNaN(requestedYear) ? currentYear : requestedYear;

  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  const allDays = db
    .select()
    .from(vacationDays)
    .where(eq(vacationDays.userId, userId))
    .all()
    .sort((a, b) => a.date.localeCompare(b.date));

  // Helger inuti en semesterperiod registreras för att hela ledigheten ska synas
  // i kalendern, men de drar ingen semesterdag — därför räknas bara vardagar.
  const daysThisYear = allDays
    .filter((d) => d.date >= yearStart && d.date <= yearEnd)
    .map((d) => ({ ...d, paid: isPaidVacationDay(d.date) }));
  const bookedThisYear = countPaidVacationDays(daysThisYear.map((d) => d.date));
  const remaining = Math.max(0, daysPerYear - bookedThisYear);

  return NextResponse.json({
    days: daysThisYear,
    allDays: allDays.map((d) => ({ ...d, paid: isPaidVacationDay(d.date) })),
    daysPerYear,
    bookedThisYear,
    registeredThisYear: daysThisYear.length,
    remaining,
    dailyRate: getVacationDailyRate(userId, user, settings, year),
    manualDailyRate: getManualVacationDailyRate(userId, year),
    year,
    yearStart,
    yearEnd,
  });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 });

  const userId = parseInt(session.user.id);
  const body = await req.json();

  const date: string = body.date;
  const note: string | null = body.note || null;

  if (!isValidDateString(date)) {
    return NextResponse.json({ error: 'Ogiltigt datum' }, { status: 400 });
  }

  // Kontrollera om datumet redan finns
  const existing = db
    .select()
    .from(vacationDays)
    .where(and(eq(vacationDays.userId, userId), eq(vacationDays.date, date)))
    .get();

  if (existing) {
    return NextResponse.json({ error: 'Semesterdag för detta datum finns redan' }, { status: 409 });
  }

  const result = db
    .insert(vacationDays)
    .values({ userId, date, note })
    .returning()
    .get();

  return NextResponse.json({ ...result, paid: isPaidVacationDay(result.date) });
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 });

  const userId = parseInt(session.user.id);
  const { searchParams } = new URL(req.url);
  const id = parseInt(searchParams.get('id') ?? '');

  if (!id) return NextResponse.json({ error: 'ID saknas' }, { status: 400 });

  // Verifiera att posten tillhör användaren
  const entry = db.select().from(vacationDays).where(eq(vacationDays.id, id)).get();
  if (!entry || entry.userId !== userId) {
    return NextResponse.json({ error: 'Hittades inte' }, { status: 404 });
  }

  db.delete(vacationDays).where(eq(vacationDays.id, id)).run();

  return NextResponse.json({ ok: true });
}
