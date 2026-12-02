"use client"

import type { ArchiveBatch, ArchivedBookingRow } from "@/lib/api/booking-archive"
import { bookingStatusMeta } from "@/lib/bookings/status"
import { DATETIME, INT, MONEY, asDate, downloadWorkbook, exportFileName, sheet } from "@/lib/export/workbook"

function statusLabel(status: string) {
  return bookingStatusMeta[status as keyof typeof bookingStatusMeta]?.label ?? status
}

export async function downloadArchiveWorkbook(batch: ArchiveBatch, rows: ArchivedBookingRow[]) {
  const title = [
    `أرشيف حجوزات DUCK — الحجوزات قبل ${batch.cutoff}`,
    `تاريخ الأرشفة: ${new Date(batch.archived_at).toLocaleString("ar-EG")}${batch.note ? ` — ${batch.note}` : ""}`,
  ]
  const byStatus = Object.entries(batch.totals.by_status).map(([status, count]) => ({ status, count }))

  await downloadWorkbook(exportFileName(`DUCK_Bookings_Archive_before_${batch.cutoff}`), [
    sheet({
      name: "الحجوزات",
      title,
      rows,
      totalsLabel: "الإجمالي",
      columns: [
        { header: "رقم الحجز", value: (r) => r.id, width: 26 },
        { header: "تاريخ الرحلة", value: (r) => asDate(r.booking_date), format: DATETIME },
        { header: "تاريخ الإنشاء", value: (r) => asDate(r.created_at), format: DATETIME },
        { header: "الحالة", value: (r) => statusLabel(r.status) + (r.deleted ? " (محذوف)" : "") },
        { header: "الرحلة", value: (r) => r.trip },
        { header: "المورد", value: (r) => r.supplier },
        { header: "العميل", value: (r) => r.full_name },
        { header: "الهاتف", value: (r) => r.phone_number },
        { header: "العدد", value: (r) => r.quantity, format: INT, total: true },
        { header: "مصري", value: (r) => r.local_guests, format: INT, total: true },
        { header: "أجنبي", value: (r) => r.foreigner_guests, format: INT, total: true },
        { header: "المبلغ", value: (r) => r.amount, format: MONEY, total: true },
        { header: "المدفوع", value: (r) => r.amount_paid, format: MONEY, total: true },
        { header: "استرداد مستحق", value: (r) => r.refund_owed, format: MONEY, total: true },
        { header: "كود الخصم", value: (r) => r.discount_code },
        { header: "قيمة الخصم", value: (r) => r.discount_amount, format: MONEY, total: true },
        { header: "العملة", value: (r) => r.currency },
        { header: "طريقة الدفع", value: (r) => r.payment_method },
        { header: "المصدر", value: (r) => r.source },
        { header: "سبب الإلغاء", value: (r) => r.cancel_reason },
      ],
    }),
    sheet({
      name: "ملخص",
      title,
      rows: byStatus,
      totalsLabel: "الإجمالي",
      columns: [
        { header: "الحالة", value: (r) => statusLabel(r.status) },
        { header: "عدد الحجوزات", value: (r) => r.count, format: INT, total: true },
      ],
    }),
    sheet({
      name: "المحافظ",
      title: [...title, "أرصدة المحافظ قبل الأرشفة وبعدها"],
      rows: batch.wallets,
      columns: [
        { header: "المورد", value: (w) => w.supplier_name || w.supplier_id },
        { header: "الرصيد قبل", value: (w) => w.before, format: MONEY },
        { header: "الرصيد بعد", value: (w) => w.after, format: MONEY },
        { header: "الفرق", value: (w) => w.before - w.after, format: MONEY },
      ],
    }),
  ])
}
