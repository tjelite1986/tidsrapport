import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { deleteMessagesForUser } from '@/lib/messages/store';
import { deleteEventsForUser } from '@/lib/calendar-events/store';
import { deleteSyncItemsForUser } from '@/lib/schedule-sync/store';
import { deleteNotificationsForUser } from '@/lib/notifications/store';
import { deletePayslipRowsForUser, removePayslipFilesForUser } from '@/lib/payslips/store';
import { deleteVacationDailyRatesForUser } from '@/lib/vacation-rate';
import { deleteCalendarFeedForUser } from '@/lib/calendar-feed/store';
import { feedDb } from '@/lib/calendar-feed/server';
import { db, sqlite } from '@/lib/db';
import { users, salarySettings } from '@/lib/db/schema';
import { eq, sql } from 'drizzle-orm';
import { normalizeEmail } from '@/lib/email';
import { hashSync } from 'bcryptjs';
import { createDefaultProject } from '@/lib/projects/default';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Ej behörig' }, { status: 403 });
  }

  const allUsers = db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      salaryType: users.salaryType,
      hourlyRate: users.hourlyRate,
      monthlySalary: users.monthlySalary,
      overtimeRate: users.overtimeRate,
      createdAt: users.createdAt,
    })
    .from(users)
    .all();

  return NextResponse.json(allUsers);
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Ej behörig' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const { name, password, role, salaryType, hourlyRate, monthlySalary, overtimeRate } = body ?? {};
  const email = normalizeEmail(body?.email);

  if (typeof name !== 'string' || !name.trim() || !email || typeof password !== 'string' || !password) {
    return NextResponse.json({ error: 'Namn, e-post och lösenord krävs' }, { status: 400 });
  }
  if (role && !['admin', 'user'].includes(role)) {
    return NextResponse.json({ error: 'Ogiltig roll' }, { status: 400 });
  }
  if (salaryType && !['hourly', 'monthly'].includes(salaryType)) {
    return NextResponse.json({ error: 'Ogiltig lönetyp' }, { status: 400 });
  }
  const existing = db.select({ id: users.id }).from(users)
    .where(sql`lower(${users.email}) = ${email}`).get();
  if (existing) {
    return NextResponse.json({ error: 'E-postadressen används redan' }, { status: 400 });
  }

  const passwordHash = hashSync(password, 10);

  try {
    const user = db
      .insert(users)
      .values({
        name: name.trim(),
        email,
        passwordHash,
        role: role || 'user',
        salaryType: salaryType || 'hourly',
        hourlyRate: hourlyRate || null,
        monthlySalary: monthlySalary || null,
        overtimeRate: overtimeRate || null,
      })
      .returning()
      .get();

    db.insert(salarySettings).values({ userId: user.id, workingHoursPerMonth: 160 }).run();
    createDefaultProject(user.id);

    return NextResponse.json({ id: user.id, name: user.name, email: user.email });
  } catch (e: any) {
    if (e.message?.includes('UNIQUE')) {
      return NextResponse.json({ error: 'E-postadressen används redan' }, { status: 400 });
    }
    throw e;
  }
}

export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Ej behörig' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const { id, name, role, salaryType, hourlyRate, monthlySalary, overtimeRate, password } = body ?? {};
  const email = body?.email === undefined ? undefined : normalizeEmail(body.email);
  if (body?.email !== undefined && !email) {
    return NextResponse.json({ error: 'Ogiltig e-postadress' }, { status: 400 });
  }

  if (!id) return NextResponse.json({ error: 'ID krävs' }, { status: 400 });
  if (role && !['admin', 'user'].includes(role)) {
    return NextResponse.json({ error: 'Ogiltig roll' }, { status: 400 });
  }
  if (salaryType && !['hourly', 'monthly'].includes(salaryType)) {
    return NextResponse.json({ error: 'Ogiltig lönetyp' }, { status: 400 });
  }

  // An admin must not take over another admin's account: password, email
  // and role changes on a different admin are refused (DELETE already
  // protects admins the same way). Editing your own account is fine.
  const target = db.select({ role: users.role, email: users.email }).from(users).where(eq(users.id, id)).get();
  const changesCredentials =
    !!password ||
    (email !== undefined && email !== normalizeEmail(target?.email)) ||
    (role !== undefined && role !== target?.role);
  if (target?.role === 'admin' && id !== parseInt(session.user.id) && changesCredentials) {
    return NextResponse.json(
      { error: 'Ett annat administratörskontos lösenord, e-post eller roll kan inte ändras' },
      { status: 403 }
    );
  }

  if (email) {
    const clash = db.select({ id: users.id }).from(users)
      .where(sql`lower(${users.email}) = ${email}`).get();
    if (clash && clash.id !== id) {
      return NextResponse.json({ error: 'E-postadressen används redan' }, { status: 409 });
    }
  }

  const updateData: any = {};
  if (name) updateData.name = name;
  if (email) updateData.email = email;
  if (role) updateData.role = role;
  if (salaryType) updateData.salaryType = salaryType;
  if (hourlyRate !== undefined) updateData.hourlyRate = hourlyRate;
  if (monthlySalary !== undefined) updateData.monthlySalary = monthlySalary;
  if (overtimeRate !== undefined) updateData.overtimeRate = overtimeRate;
  if (password) updateData.passwordHash = hashSync(password, 10);

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ error: 'Inga fält att uppdatera' }, { status: 400 });
  }

  try {
    const result = db.update(users).set(updateData).where(eq(users.id, id)).returning().get();
    if (!result) return NextResponse.json({ error: 'Användaren hittades inte' }, { status: 404 });
    const { passwordHash: _passwordHash, ...safeUser } = result;
    return NextResponse.json(safeUser);
  } catch (e: any) {
    if (e.message?.includes('UNIQUE')) {
      return NextResponse.json({ error: 'E-postadressen används redan' }, { status: 409 });
    }
    throw e;
  }
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Ej behörig' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const id = parseInt(searchParams.get('id') || '');
  if (!id) return NextResponse.json({ error: 'ID krävs' }, { status: 400 });

  if (id === parseInt(session.user.id)) {
    return NextResponse.json({ error: 'Du kan inte ta bort ditt eget konto' }, { status: 400 });
  }

  // Förhindra att admins tar bort andra admins
  const targetUser = db.select().from(users).where(eq(users.id, id)).get();
  if (targetUser?.role === 'admin') {
    return NextResponse.json({ error: 'Administratörskonton kan inte tas bort' }, { status: 403 });
  }

  // Kaskadradera all användardata atomiskt — tabeller med FK mot users måste
  // tömmas före users-raden, annars stoppar foreign_keys=ON raderingen halvvägs
  const cascadeDelete = sqlite.transaction((userId: number) => {
    sqlite.prepare('DELETE FROM vacation_pay_inclusions WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM vacation_pay_withdrawals WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM vacation_days WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM weekly_schedule WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM work_templates WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM time_entries WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM projects WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM salary_settings WHERE user_id = ?').run(userId);
    sqlite.prepare('DELETE FROM user_settings WHERE user_id = ?').run(userId);
    deleteMessagesForUser(userId);
    deleteEventsForUser(userId);
    deleteSyncItemsForUser(userId);
    deleteNotificationsForUser(userId);
    deletePayslipRowsForUser(userId);
    deleteVacationDailyRatesForUser(userId);
    deleteCalendarFeedForUser(feedDb, userId);
    sqlite.prepare('DELETE FROM users WHERE id = ?').run(userId);
  });
  cascadeDelete(id);
  // Files only after the commit: a rolled-back delete must not lose the user's payslips.
  removePayslipFilesForUser(id);

  return NextResponse.json({ ok: true });
}
