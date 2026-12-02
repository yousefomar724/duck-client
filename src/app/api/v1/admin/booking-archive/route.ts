import { NextResponse } from 'next/server';
import { dbConnect } from '@/server/db/connect';
import { requireAdmin } from '@/server/auth/guard';
import { errorResponse } from '@/server/lib/json';
import {
  BookingArchiveError,
  archiveBookingsBefore,
  defaultCutoff,
  listArchiveBatches,
  previewArchive,
} from '@/server/services/booking-archive';

function fail(err: unknown) {
  if (err instanceof BookingArchiveError) return errorResponse(err.status, err.message);
  return errorResponse(500, err instanceof Error ? err.message : 'archive failed');
}

/** Archive batches, plus a preview of what archiving before `?cutoff=` (default today) would move. */
export async function GET(request: Request) {
  const session = requireAdmin(request);
  if (session instanceof NextResponse) return session;
  await dbConnect();
  const cutoff = new URL(request.url).searchParams.get('cutoff') || defaultCutoff();
  try {
    const [batches, preview] = await Promise.all([listArchiveBatches(), previewArchive(cutoff)]);
    return NextResponse.json({ batches, preview });
  } catch (err) {
    return fail(err);
  }
}

/** Runs the archive. Body: { cutoff: 'YYYY-MM-DD', confirm: 'ARCHIVE', note? }. */
export async function POST(request: Request) {
  const session = requireAdmin(request);
  if (session instanceof NextResponse) return session;
  await dbConnect();
  const body = (await request.json().catch(() => ({}))) as { cutoff?: string; confirm?: string; note?: string };
  if (body.confirm !== 'ARCHIVE') return errorResponse(400, 'Confirmation required');
  try {
    const batch = await archiveBookingsBefore(body.cutoff || defaultCutoff(), session.user_id, body.note ?? '');
    return NextResponse.json(batch, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
