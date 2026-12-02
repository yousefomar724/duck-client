import mongoose, { Schema, Types } from 'mongoose';

/**
 * One "start clean" run: every booking whose trip date was before `cutoff`
 * was moved out of `bookings` into `archived_bookings` (unchanged, same _id,
 * plus `_archive.batch_id`). Supplier wallets were reset to what the bookings
 * that stayed live still hold; the old balances are kept here so a restore
 * can give them back.
 */
export interface BookingArchiveWallet {
  wallet_id: Types.ObjectId;
  supplier_id: Types.ObjectId;
  before: number;
  after: number;
}

export interface BookingArchiveBatchDoc extends mongoose.Document {
  cutoff: string;
  cutoff_at: Date;
  archived_at: Date;
  archived_by: Types.ObjectId;
  note: string;
  booking_count: number;
  first_booking_date: Date | null;
  last_booking_date: Date | null;
  totals: {
    amount: number;
    paid: number;
    refund_owed: number;
    by_status: Record<string, number>;
  };
  wallets: BookingArchiveWallet[];
  finance_go_live: { before: string | null; after: string | null };
  restored_at: Date | null;
  restored_by: Types.ObjectId | null;
}

const WalletSnapshotSchema = new Schema<BookingArchiveWallet>(
  {
    wallet_id: { type: Schema.Types.ObjectId, required: true },
    supplier_id: { type: Schema.Types.ObjectId, required: true },
    before: { type: Number, required: true },
    after: { type: Number, required: true },
  },
  { _id: false },
);

const BookingArchiveBatchSchema = new Schema<BookingArchiveBatchDoc>(
  {
    cutoff: { type: String, required: true },
    cutoff_at: { type: Date, required: true },
    archived_at: { type: Date, required: true, default: Date.now },
    archived_by: { type: Schema.Types.ObjectId, required: true },
    note: { type: String, default: '' },
    booking_count: { type: Number, required: true, default: 0 },
    first_booking_date: { type: Date, default: null },
    last_booking_date: { type: Date, default: null },
    totals: {
      amount: { type: Number, default: 0 },
      paid: { type: Number, default: 0 },
      refund_owed: { type: Number, default: 0 },
      by_status: { type: Schema.Types.Mixed, default: {} },
    },
    wallets: { type: [WalletSnapshotSchema], default: [] },
    finance_go_live: {
      before: { type: String, default: null },
      after: { type: String, default: null },
    },
    restored_at: { type: Date, default: null },
    restored_by: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: false },
);

export const BookingArchiveBatch: mongoose.Model<BookingArchiveBatchDoc> =
  (mongoose.models.BookingArchiveBatch as mongoose.Model<BookingArchiveBatchDoc>) ||
  mongoose.model<BookingArchiveBatchDoc>(
    'BookingArchiveBatch',
    BookingArchiveBatchSchema,
    'booking_archive_batches',
  );

export const ARCHIVED_BOOKINGS_COLLECTION = 'archived_bookings';
