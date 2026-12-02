"use client"

import type { Booking } from "@/lib/types"
import { bookingStatusMeta, localizedTripName, supplierDisplayName } from "@/lib/bookings/status"
import { amountPaid, discountAmount, outstandingBalance, refundOwed, subtotalOf } from "@/lib/bookings/payment"
import { DATETIME, INT, MONEY, asDate, type Column } from "./workbook"

const sourceLabel = (s?: string) => (s === "walk_in" ? "حضور مباشر" : "أونلاين")

function adults(b: Booking) {
  return b.adults ?? Math.max(0, (b.quantity ?? 0) - (b.kids_1_6 ?? 0) - (b.kids_7_12 ?? 0))
}

/** One column set for every bookings export (bookings page, reports, all roles). */
export function bookingColumns(options: { withSupplier?: boolean } = {}): Column<Booking>[] {
  const cols: Column<Booking>[] = [
    { header: "رقم الحجز", value: (b) => b.ID, width: 26 },
    { header: "تاريخ الرحلة", value: (b) => asDate(b.booking_date), format: DATETIME },
    { header: "تاريخ الحجز", value: (b) => asDate(b.created_at ?? b.CreatedAt), format: DATETIME },
    { header: "الحالة", value: (b) => bookingStatusMeta[b.status]?.label ?? b.status },
    { header: "الرحلة", value: (b) => localizedTripName(b.trip) },
  ]
  if (options.withSupplier) {
    cols.push({ header: "المورد", value: (b) => (b.supplier ? supplierDisplayName(b.supplier) : "") })
  }
  cols.push(
    { header: "العميل", value: (b) => b.full_name },
    { header: "الهاتف", value: (b) => b.phone_number },
    { header: "المصدر", value: (b) => sourceLabel(b.source) },
    { header: "العدد", value: (b) => b.quantity ?? 0, format: INT, total: true },
    { header: "بالغون", value: (b) => adults(b), format: INT, total: true },
    { header: "أطفال 1–6", value: (b) => b.kids_1_6 ?? 0, format: INT, total: true },
    { header: "أطفال 7–12", value: (b) => b.kids_7_12 ?? 0, format: INT, total: true },
    { header: "مصري", value: (b) => b.local_guests ?? 0, format: INT, total: true },
    { header: "أجنبي", value: (b) => b.foreigner_guests ?? 0, format: INT, total: true },
    { header: "السعر قبل الخصم", value: (b) => subtotalOf(b), format: MONEY, total: true },
    { header: "كود الخصم", value: (b) => b.discount?.code ?? "" },
    { header: "الخصم", value: (b) => discountAmount(b), format: MONEY, total: true },
    { header: "الإجمالي", value: (b) => b.amount, format: MONEY, total: true },
    { header: "المدفوع", value: (b) => amountPaid(b), format: MONEY, total: true },
    { header: "المتبقي", value: (b) => outstandingBalance(b), format: MONEY, total: true },
    { header: "استرداد مستحق", value: (b) => refundOwed(b), format: MONEY, total: true },
    { header: "العملة", value: (b) => b.currency },
    { header: "طريقة الدفع", value: (b) => b.payment_method ?? "" },
    { header: "سبب الإلغاء", value: (b) => b.cancel_reason ?? "" },
  )
  return cols
}
