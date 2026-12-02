import { describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { GET as listArchive, POST as runArchive } from '@/app/api/v1/admin/booking-archive/route';
import { GET as archiveRows } from '@/app/api/v1/admin/booking-archive/[id]/route';
import { POST as restoreArchive } from '@/app/api/v1/admin/booking-archive/[id]/restore/route';
import {
  authHeader,
  createAdminUser,
  createBooking,
  createSupplierUser,
  createTrip,
} from '../utils/factories';
import { jsonRequest, parseJson } from '../utils/http';
import { Booking } from '@/server/models/booking';
import { Wallet } from '@/server/models/wallet';
import { ARCHIVED_BOOKINGS_COLLECTION } from '@/server/models/booking-archive';
import { addSiteDays, startOfSiteDay, toSiteYmd } from '@/lib/time';

const URL_BASE = 'http://localhost/api/v1/admin/booking-archive';

async function setup() {
  const { user: admin } = await createAdminUser();
  const { supplier } = await createSupplierUser();
  const trip = await createTrip(supplier._id);
  const today = toSiteYmd(new Date());
  const old1 = await createBooking({
    supplier_id: supplier._id,
    trip_id: trip._id,
    status: 'COMPLETED',
    amount: 400,
    amount_paid: 400,
    booking_date: startOfSiteDay(addSiteDays(today, -20)),
  });
  const old2 = await createBooking({
    supplier_id: supplier._id,
    trip_id: trip._id,
    status: 'CANCELLED',
    amount: 300,
    amount_paid: 0,
    booking_date: startOfSiteDay(addSiteDays(today, -3)),
  });
  const upcoming = await createBooking({
    supplier_id: supplier._id,
    trip_id: trip._id,
    status: 'CONFIRMED',
    amount: 250,
    amount_paid: 100,
    booking_date: startOfSiteDay(addSiteDays(today, 2)),
  });
  await Wallet.updateOne({ supplier_id: supplier._id }, { $set: { amount: 500 } });
  return { admin, supplier, today, old1, old2, upcoming };
}

describe('booking archive (start clean)', () => {
  it('previews, archives only past bookings, resets wallets, and restores', async () => {
    const { admin, supplier, today, old1, old2, upcoming } = await setup();
    const headers = authHeader(admin.id, admin.role);

    const preview = await listArchive(jsonRequest(`${URL_BASE}?cutoff=${today}`, { headers }));
    expect(preview.status).toBe(200);
    const pv = await parseJson<{ preview: { booking_count: number; kept_count: number; wallets: { before: number; after: number }[] } }>(preview);
    expect(pv.preview.booking_count).toBe(2);
    expect(pv.preview.kept_count).toBe(1);
    expect(pv.preview.wallets).toEqual([expect.objectContaining({ before: 500, after: 100 })]);

    // Needs the explicit confirmation word.
    const refused = await runArchive(jsonRequest(URL_BASE, { method: 'POST', body: { cutoff: today }, headers }));
    expect(refused.status).toBe(400);

    const res = await runArchive(
      jsonRequest(URL_BASE, { method: 'POST', body: { cutoff: today, confirm: 'ARCHIVE' }, headers }),
    );
    expect(res.status).toBe(201);
    const batch = await parseJson<{ id: string; booking_count: number; totals: { amount: number; paid: number } }>(res);
    expect(batch.booking_count).toBe(2);
    expect(batch.totals).toMatchObject({ amount: 700, paid: 400 });

    expect(await Booking.findById(old1.id)).toBeNull();
    expect(await Booking.findById(old2.id)).toBeNull();
    expect(await Booking.findById(upcoming.id)).not.toBeNull();
    const archived = mongoose.connection.collection(ARCHIVED_BOOKINGS_COLLECTION);
    expect(await archived.countDocuments({ '_archive.batch_id': new mongoose.Types.ObjectId(batch.id) })).toBe(2);
    expect((await Wallet.findOne({ supplier_id: supplier._id }))?.amount).toBe(100);

    const rowsRes = await archiveRows(jsonRequest(`${URL_BASE}/${batch.id}`, { headers }), {
      params: Promise.resolve({ id: batch.id }),
    });
    const rows = await parseJson<{ rows: { id: string; amount: number; trip: string }[] }>(rowsRes);
    expect(rows.rows.map((r) => r.id).sort()).toEqual([old1.id, old2.id].sort());
    expect(rows.rows[0].trip).not.toBe('');

    // Money moved after the archive is kept on restore.
    await Wallet.updateOne({ supplier_id: supplier._id }, { $inc: { amount: 50 } });
    const restored = await restoreArchive(
      jsonRequest(`${URL_BASE}/${batch.id}/restore`, { method: 'POST', body: { confirm: 'RESTORE' }, headers }),
      { params: Promise.resolve({ id: batch.id }) },
    );
    expect(restored.status).toBe(200);
    expect(await Booking.findById(old1.id)).not.toBeNull();
    expect((await Wallet.findOne({ supplier_id: supplier._id }))?.amount).toBe(550);

    const again = await restoreArchive(
      jsonRequest(`${URL_BASE}/${batch.id}/restore`, { method: 'POST', body: { confirm: 'RESTORE' }, headers }),
      { params: Promise.resolve({ id: batch.id }) },
    );
    expect(again.status).toBe(409);

    // Archiving the same bookings again works (the restored copy is replaced).
    const second = await runArchive(
      jsonRequest(URL_BASE, { method: 'POST', body: { cutoff: today, confirm: 'ARCHIVE' }, headers }),
    );
    expect(second.status).toBe(201);
    expect(await Booking.findById(old1.id)).toBeNull();
  });

  it('refuses a future cutoff and non-admins', async () => {
    const { admin, supplier, today } = await setup();
    const future = addSiteDays(today, 1);
    const res = await runArchive(
      jsonRequest(URL_BASE, {
        method: 'POST',
        body: { cutoff: future, confirm: 'ARCHIVE' },
        headers: authHeader(admin.id, admin.role),
      }),
    );
    expect(res.status).toBe(400);

    const asSupplier = await runArchive(
      jsonRequest(URL_BASE, {
        method: 'POST',
        body: { cutoff: today, confirm: 'ARCHIVE' },
        headers: authHeader(String(supplier.user_id ?? supplier._id), 1),
      }),
    );
    expect([401, 403]).toContain(asSupplier.status);
  });
});
