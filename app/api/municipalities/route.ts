import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getMunicipalityList } from '@/lib/tax-tables/tax-lookup';

export const dynamic = 'force-dynamic';

export async function GET() {
  // The list itself is public data, but every API route checks the session
  // (project convention) instead of relying on the middleware matcher alone.
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 });
  return NextResponse.json(getMunicipalityList());
}
