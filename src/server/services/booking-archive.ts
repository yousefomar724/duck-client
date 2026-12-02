import mongoose, { Types } from 'mongoose';
import { isValidYmd, startOfSiteDay, toSiteYmd } from '@/lib/time';
import { Booking } from '../models/booking';
import { Wallet } from '../models/wallet';
import { Trip } from '../models/trip';
import { Supplier } from '../models/supplier';
import {
  ARCHIVED_BOOKINGS_COLLECTION,
  BookingArchiveBatch,
  type BookingArchiveBatchDoc,
} from '../models/booking-archive';
import { advanceGoLive, setGoLive } from '../finance/sync/state';

/**
 * "Start clean": bookings whose trip date is before a cutoff leave the live
 * `bookings` collection (so every dashboard, report, customer list and
 * notification starts from the cutoff) and are kept, unchanged and with the
 * same _id, in `archived_bookings`. Nothing is deleted: a batch can be
 * downloaded at any time and restored.
 */

export class BookingArchiveError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

type RawBooking = Record<string, unknown> & {
  _id: Types.ObjectId;
  supplier_id?: Types.ObjectId | null;
  trip_id?: Types.ObjectId | null;
  status?: string;
  amount?: number;
  amount_paid?: number;
  refund_owed?: number;
  platform_discount_credited?: number;
  booking_date?: Date | null;
};

function archivedCollection() {
  return Booking.db.collection<RawBooking>(ARCHIVED_BOOKINGS_COLLECTION);
}

/** What a booking still holds in its supplier's wallet (same rule as an admin delete). */
function walletExposure(b: RawBooking): number {
  const retained = b.status === 'REFUNDED' ? 0 : Math.max(0, (b.amount_paid ?? 0) - (b.refund_owed ?? 0));
  return retained + (b.platform_discount_credited ?? 0);
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function validateCutoff(cutoff: string): Date {
  if (!isValidYmd(cutoff)) throw new BookingArchiveError('Invalid cutoff date');
  const today = toSiteYmd(new Date());
  if (cutoff > today) {
    throw new BookingArchiveError('The cutoff cannot be in the future: upcoming bookings must stay live');
  }
  return startOfSiteDay(cutoff);
}

function summarize(rows: RawBooking[]) {
  const by_status: Record<string, number> = {};
  let amount = 0;
  let paid = 0;
  let refund_owed = 0;
  let first: Date | null = null;
  let last: Date | null = null;
  for (const b of rows) {
    const status = b.status ?? 'UNKNOWN';
    by_status[status] = (by_status[status] ?? 0) + 1;
    amount += b.amount ?? 0;
    paid += b.amount_paid ?? 0;
    refund_owed += b.refund_owed ?? 0;
    const d = b.booking_date ? new Date(b.booking_date) : null;
    if (d) {
      if (!first || d < first) first = d;
      if (!last || d > last) last = d;
    }
  }
  return {
    booking_count: rows.length,
    first_booking_date: first,
    last_booking_date: last,
    totals: { amount: round2(amount), paid: round2(paid), refund_owed: round2(refund_owed), by_status },
  };
}

/** New wallet balance = what the bookings that stay live still hold. */
async function planWallets(cutoffAt: Date) {
  const wallets = await Wallet.collection.find({}).toArray();
  const live = (await Booking.collection
    .find(
      { booking_date: { $gte: cutoffAt }, deletedAt: null },
      { projection: { supplier_id: 1, status: 1, amount_paid: 1, refund_owed: 1, platform_discount_credited: 1 } },
    )
    .toArray()) as unknown as RawBooking[];
  const held = new Map<string, number>();
  for (const b of live) {
    const key = String(b.supplier_id ?? '');
    held.set(key, (held.get(key) ?? 0) + walletExposure(b));
  }
  return wallets
    .map((w) => ({
      wallet_id: w._id as Types.ObjectId,
      supplier_id: w.supplier_id as Types.ObjectId,
      before: round2(Number(w.amount ?? 0)),
      after: round2(held.get(String(w.supplier_id)) ?? 0),
    }))
    .filter((w) => w.before !== w.after);
}

export async function previewArchive(cutoff: string) {
  const cutoffAt = validateCutoff(cutoff);
  const rows = (await Booking.collection
    .find(
      { booking_date: { $lt: cutoffAt } },
      { projection: { status: 1, amount: 1, amount_paid: 1, refund_owed: 1, booking_date: 1 } },
    )
    .toArray()) as unknown as RawBooking[];
  const kept = await Booking.collection.countDocuments({
    $or: [{ booking_date: { $gte: cutoffAt } }, { booking_date: null }],
  });
  const wallets = await planWallets(cutoffAt);
  const supplierNames = await supplierNameMap(wallets.map((w) => w.supplier_id));
  return {
    cutoff,
    ...summarize(rows),
    kept_count: kept,
    wallets: wallets.map((w) => ({ ...w, supplier_name: supplierNames.get(String(w.supplier_id)) ?? '' })),
  };
}

export async function archiveBookingsBefore(cutoff: string, actorId: string, note = '') {
  const cutoffAt = validateCutoff(cutoff);
  const session = await mongoose.startSession();
  let batch: BookingArchiveBatchDoc | null = null;
  try {
    await session.withTransaction(async () => {
      const rows = (await Booking.collection
        .find({ booking_date: { $lt: cutoffAt } }, { session })
        .toArray()) as unknown as RawBooking[];
      if (rows.length === 0) {
        throw new BookingArchiveError('No bookings before this date to archive', 409);
      }
      const wallets = await planWallets(cutoffAt);
      const archivedAt = new Date();
      const [created] = await BookingArchiveBatch.create(
        [
          {
            cutoff,
            cutoff_at: cutoffAt,
            archived_at: archivedAt,
            archived_by: new Types.ObjectId(actorId),
            note: note.trim(),
            ...summarize(rows),
            wallets,
          },
        ],
        { session },
      );
      batch = created;
      // A booking archived before, restored, and archived again: drop the stale copy.
      await archivedCollection().deleteMany(
        { _id: { $in: rows.map((b) => b._id) }, '_archive.restored_at': { $ne: null } },
        { session },
      );
      // Raw collection writes: no save/delete hooks, so the finance outbox does
      // not read the move as deletions.
      await archivedCollection().insertMany(
        rows.map((b) => ({ ...b, _archive: { batch_id: created._id, archived_at: archivedAt, restored_at: null } })),
        { session },
      );
      await Booking.collection.deleteMany({ _id: { $in: rows.map((b) => b._id) } }, { session });
      for (const w of wallets) {
        await Wallet.collection.updateOne({ _id: w.wallet_id }, { $set: { amount: w.after } }, { session });
      }
    });
  } finally {
    await session.endSession();
  }

  const done = batch as BookingArchiveBatchDoc | null;
  if (!done) throw new BookingArchiveError('Archive failed', 500);
  // The finance ERP starts from the same day (best effort: the archive itself is done).
  try {
    const goLive = await advanceGoLive(cutoff);
    done.finance_go_live = goLive;
    await BookingArchiveBatch.updateOne({ _id: done._id }, { $set: { finance_go_live: goLive } });
  } catch {
    // Left as is; the admin page shows the batch without a go-live change.
  }
  return serializeBatch(done);
}

export async function restoreArchiveBatch(batchId: string, actorId: string) {
  if (!Types.ObjectId.isValid(batchId)) throw new BookingArchiveError('Invalid archive id');
  const batch = await BookingArchiveBatch.findById(batchId);
  if (!batch) throw new BookingArchiveError('Archive not found', 404);
  if (batch.restored_at) throw new BookingArchiveError('This archive was already restored', 409);

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const rows = await archivedCollection()
        .find({ '_archive.batch_id': batch._id, '_archive.restored_at': null }, { session })
        .toArray();
      if (rows.length > 0) {
        await Booking.collection.insertMany(
          rows.map((row) => {
            const copy: Record<string, unknown> = { ...row };
            delete copy._archive;
            return copy as never;
          }),
          { session },
        );
        // Kept (marked restored) so the batch can still be downloaded as it was.
        await archivedCollection().updateMany(
          { '_archive.batch_id': batch._id },
          { $set: { '_archive.restored_at': new Date() } },
          { session },
        );
      }
      // Give back exactly what the archive took, on top of anything since.
      for (const w of batch.wallets) {
        const delta = round2(w.before - w.after);
        if (delta !== 0) {
          await Wallet.collection.updateOne({ _id: w.wallet_id }, { $inc: { amount: delta } }, { session });
        }
      }
      await BookingArchiveBatch.updateOne(
        { _id: batch._id },
        { $set: { restored_at: new Date(), restored_by: new Types.ObjectId(actorId) } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  // Only undo the go-live move if this archive was the one that set it.
  const { before, after } = batch.finance_go_live ?? { before: null, after: null };
  if (after) {
    try {
      const later = await BookingArchiveBatch.exists({
        _id: { $ne: batch._id },
        restored_at: null,
        'finance_go_live.after': { $gte: after },
      });
      if (!later) await setGoLive(before);
    } catch {
      // Best effort.
    }
  }
  const fresh = await BookingArchiveBatch.findById(batch._id);
  return serializeBatch(fresh!);
}

async function supplierNameMap(ids: unknown[]) {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((id) => Types.ObjectId.isValid(id));
  if (unique.length === 0) return new Map<string, string>();
  const rows = await Supplier.collection
    .find({ _id: { $in: unique.map((id) => new Types.ObjectId(id)) } }, { projection: { name: 1 } })
    .toArray();
  return new Map(
    rows.map((s) => {
      const name = s.name as { ar?: string; en?: string } | string | undefined;
      return [String(s._id), typeof name === 'string' ? name : name?.ar || name?.en || ''];
    }),
  );
}

export function serializeBatch(b: BookingArchiveBatchDoc) {
  return {
    id: String(b._id),
    cutoff: b.cutoff,
    archived_at: b.archived_at,
    note: b.note,
    booking_count: b.booking_count,
    first_booking_date: b.first_booking_date,
    last_booking_date: b.last_booking_date,
    totals: b.totals,
    wallets: (b.wallets ?? []).map((w) => ({
      supplier_id: String(w.supplier_id),
      before: w.before,
      after: w.after,
    })),
    finance_go_live: b.finance_go_live,
    restored_at: b.restored_at,
  };
}

export async function listArchiveBatches() {
  const rows = await BookingArchiveBatch.find().sort({ archived_at: -1 });
  const names = await supplierNameMap(rows.flatMap((b) => b.wallets.map((w) => w.supplier_id)));
  return rows.map((b) => {
    const out = serializeBatch(b);
    return {
      ...out,
      wallets: out.wallets.map((w) => ({ ...w, supplier_name: names.get(w.supplier_id) ?? '' })),
    };
  });
}

function localized(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  const v = value as { ar?: string; en?: string };
  return v.ar || v.en || '';
}

/** Flat rows for the Excel download: one per archived booking, money as numbers. */
export async function getArchivedBookingRows(batchId: string) {
  if (!Types.ObjectId.isValid(batchId)) throw new BookingArchiveError('Invalid archive id');
  const batch = await BookingArchiveBatch.findById(batchId);
  if (!batch) throw new BookingArchiveError('Archive not found', 404);

  // Restored batches keep their archived copy, so this is always the batch as archived.
  const source = await archivedCollection().find({ '_archive.batch_id': batch._id }).sort({ booking_date: 1 }).toArray();

  const tripIds = [...new Set(source.map((b) => String(b.trip_id ?? '')).filter((id) => Types.ObjectId.isValid(id)))];
  const trips = await Trip.collection
    .find({ _id: { $in: tripIds.map((id) => new Types.ObjectId(id)) } }, { projection: { name: 1 } })
    .toArray();
  const tripNames = new Map(trips.map((t) => [String(t._id), localized(t.name)]));
  const supplierNames = await supplierNameMap(source.map((b) => b.supplier_id));

  return {
    batch: serializeBatch(batch),
    rows: source.map((b) => {
      const discount = (b.discount ?? null) as { code?: string; amount?: number } | null;
      return {
        id: String(b._id),
        booking_date: b.booking_date ? new Date(b.booking_date).toISOString() : null,
        created_at: b.created_at ? new Date(b.created_at as Date).toISOString() : null,
        status: b.status ?? '',
        trip: tripNames.get(String(b.trip_id)) ?? '',
        supplier: supplierNames.get(String(b.supplier_id)) ?? '',
        full_name: String(b.full_name ?? ''),
        phone_number: String(b.phone_number ?? ''),
        quantity: Number(b.quantity ?? 0),
        local_guests: Number(b.local_guests ?? 0),
        foreigner_guests: Number(b.foreigner_guests ?? 0),
        amount: Number(b.amount ?? 0),
        amount_paid: Number(b.amount_paid ?? 0),
        refund_owed: Number(b.refund_owed ?? 0),
        discount_code: discount?.code ?? '',
        discount_amount: Number(discount?.amount ?? 0),
        currency: String(b.currency ?? 'EGP'),
        payment_method: String(b.payment_method ?? ''),
        source: String(b.source ?? ''),
        cancel_reason: String(b.cancel_reason ?? ''),
        deleted: Boolean(b.deletedAt),
      };
    }),
  };
}

/** Today's date at the site, the default cutoff. */
export function defaultCutoff(): string {
  return toSiteYmd(new Date());
}
