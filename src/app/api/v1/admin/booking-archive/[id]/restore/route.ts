import { NextResponse } from 'next/server';
import { dbConnect } from '@/server/db/connect';
import { requireAdmin } from '@/server/auth/guard';
import { errorResponse } from '@/server/lib/json';
import { BookingArchiveError, restoreArchiveBatch } from '@/server/services/booking-archive';

/** Puts a batch's bookings back live and gives back the wallet amounts it reset. Body: { confirm: 'RESTORE' }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = requireAdmin(request);
  if (session instanceof NextResponse) return session;
  await dbConnect();
  const body = (await request.json().catch(() => ({}))) as { confirm?: string };
  if (body.confirm !== 'RESTORE') return errorResponse(400, 'Confirmation required');
  const { id } = await params;
  try {
    return NextResponse.json(await restoreArchiveBatch(id, session.user_id));
  } catch (err) {
    if (err instanceof BookingArchiveError) return errorResponse(err.status, err.message);
    return errorResponse(500, err instanceof Error ? err.message : 'restore failed');
  }
}
