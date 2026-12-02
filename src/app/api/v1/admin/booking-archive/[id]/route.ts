import { NextResponse } from 'next/server';
import { dbConnect } from '@/server/db/connect';
import { requireAdmin } from '@/server/auth/guard';
import { errorResponse } from '@/server/lib/json';
import { BookingArchiveError, getArchivedBookingRows } from '@/server/services/booking-archive';

/** The archived bookings of one batch, flat, for the Excel download. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = requireAdmin(request);
  if (session instanceof NextResponse) return session;
  await dbConnect();
  const { id } = await params;
  try {
    return NextResponse.json(await getArchivedBookingRows(id));
  } catch (err) {
    if (err instanceof BookingArchiveError) return errorResponse(err.status, err.message);
    return errorResponse(500, err instanceof Error ? err.message : 'failed to load archive');
  }
}
