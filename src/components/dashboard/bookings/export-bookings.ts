"use client"

import type { Booking } from "@/lib/types"
import { bookingStatusMeta } from "@/lib/bookings/status"
import { amountPaid, outstandingBalance } from "@/lib/bookings/payment"
import { bookingColumns } from "@/lib/export/booking-columns"
import { INT, MONEY, downloadCsv, downloadWorkbook, exportFileName, sheet } from "@/lib/export/workbook"
import { toSiteYmd } from "@/lib/time"

/** Bookings page export: exactly the rows on screen (filters and search applied). */
export async function exportBookings(
  bookings: Booking[],
  options: { format: "xlsx" | "csv"; role: "admin" | "supplier"; filterLabel?: string },
) {
  const columns = bookingColumns({ withSupplier: options.role === "admin" })
  const name = exportFileName(`DUCK_Bookings_${toSiteYmd(new Date())}`, options.format)
  if (options.format === "csv") {
    downloadCsv(name, bookings, columns)
    return
  }

  const title = [
    `حجوزات DUCK — ${bookings.length} حجز`,
    options.filterLabel ? `الفلاتر: ${options.filterLabel}` : "بدون فلاتر",
    `تاريخ التصدير: ${new Date().toLocaleString("ar-EG")}`,
  ]
  const byStatus = new Map<string, { count: number; amount: number; paid: number; due: number }>()
  for (const b of bookings) {
    const row = byStatus.get(b.status) ?? { count: 0, amount: 0, paid: 0, due: 0 }
    row.count += 1
    row.amount += b.amount
    row.paid += amountPaid(b)
    row.due += outstandingBalance(b)
    byStatus.set(b.status, row)
  }

  await downloadWorkbook(name, [
    sheet({ name: "الحجوزات", title, rows: bookings, columns, totalsLabel: "الإجمالي" }),
    sheet({
      name: "حسب الحالة",
      title,
      rows: [...byStatus.entries()].map(([status, v]) => ({ status, ...v })),
      totalsLabel: "الإجمالي",
      columns: [
        { header: "الحالة", value: (r) => bookingStatusMeta[r.status as Booking["status"]]?.label ?? r.status },
        { header: "عدد الحجوزات", value: (r) => r.count, format: INT, total: true },
        { header: "الإجمالي", value: (r) => r.amount, format: MONEY, total: true },
        { header: "المدفوع", value: (r) => r.paid, format: MONEY, total: true },
        { header: "المتبقي", value: (r) => r.due, format: MONEY, total: true },
      ],
    }),
  ])
}
