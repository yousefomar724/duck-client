'use client';

import { apiClient } from './client';

export interface ArchiveWallet {
  supplier_id: string;
  supplier_name?: string;
  before: number;
  after: number;
}

export interface ArchiveTotals {
  amount: number;
  paid: number;
  refund_owed: number;
  by_status: Record<string, number>;
}

export interface ArchiveBatch {
  id: string;
  cutoff: string;
  archived_at: string;
  note: string;
  booking_count: number;
  first_booking_date: string | null;
  last_booking_date: string | null;
  totals: ArchiveTotals;
  wallets: ArchiveWallet[];
  finance_go_live: { before: string | null; after: string | null } | null;
  restored_at: string | null;
}

export interface ArchivePreview {
  cutoff: string;
  booking_count: number;
  kept_count: number;
  first_booking_date: string | null;
  last_booking_date: string | null;
  totals: ArchiveTotals;
  wallets: ArchiveWallet[];
}

export interface ArchivedBookingRow {
  id: string;
  booking_date: string | null;
  created_at: string | null;
  status: string;
  trip: string;
  supplier: string;
  full_name: string;
  phone_number: string;
  quantity: number;
  local_guests: number;
  foreigner_guests: number;
  amount: number;
  amount_paid: number;
  refund_owed: number;
  discount_code: string;
  discount_amount: number;
  currency: string;
  payment_method: string;
  source: string;
  cancel_reason: string;
  deleted: boolean;
}

export function getArchiveOverview(cutoff: string) {
  return apiClient<{ batches: ArchiveBatch[]; preview: ArchivePreview }>(
    `/admin/booking-archive?cutoff=${encodeURIComponent(cutoff)}`,
    { omitLang: true },
  );
}

export function runArchive(cutoff: string, note: string) {
  return apiClient<ArchiveBatch>('/admin/booking-archive', {
    method: 'POST',
    omitLang: true,
    body: JSON.stringify({ cutoff, note, confirm: 'ARCHIVE' }),
  });
}

export function getArchiveRows(id: string) {
  return apiClient<{ batch: ArchiveBatch; rows: ArchivedBookingRow[] }>(`/admin/booking-archive/${id}`, {
    omitLang: true,
  });
}

export function restoreArchive(id: string) {
  return apiClient<ArchiveBatch>(`/admin/booking-archive/${id}/restore`, {
    method: 'POST',
    omitLang: true,
    body: JSON.stringify({ confirm: 'RESTORE' }),
  });
}
