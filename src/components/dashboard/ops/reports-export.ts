"use client"

import type { ReportsOverview } from "@/lib/api/reports"
import type { Booking } from "@/lib/types"
import { formatCurrency } from "@/lib/constants"
import { MANUAL_DISCOUNT_CODE } from "@/lib/booking/discount"
import { resolveLocalizedField } from "@/lib/dashboard/localize"
import { bookingColumns } from "@/lib/export/booking-columns"
import { INT, MONEY, downloadWorkbook, exportFileName, sheet } from "@/lib/export/workbook"

const percent = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0)

/** Full report for a period: summary, daily, activities, sources, hours, discounts and every booking. */
export async function exportReportsWorkbook(
  data: ReportsOverview,
  bookings: Booking[],
  options: { role: "admin" | "supplier"; scopeLabel?: string },
) {
  const title = [
    `تقرير DUCK — ${data.from} إلى ${data.to}`,
    options.scopeLabel ? `النطاق: ${options.scopeLabel}` : options.role === "admin" ? "كل الموردين" : "",
    `تاريخ التصدير: ${new Date().toLocaleString("ar-EG")}`,
  ].filter(Boolean)

  const totalBookings = data.by_day.reduce((s, d) => s + d.bookings, 0)
  const revenue = data.by_day.reduce((s, d) => s + d.revenue, 0)
  const collected = data.by_day.reduce((s, d) => s + (d.collected ?? 0), 0)
  const guests = data.by_day.reduce((s, d) => s + (d.guests ?? 0), 0)
  const cancelled = data.cancellations.find((c) => c._id === "cancelled")?.count ?? 0
  const dt = data.discount_totals

  const summary: { label: string; value: number | string; format?: string }[] = [
    { label: "عدد الحجوزات", value: totalBookings, format: INT },
    { label: "عدد الضيوف", value: guests, format: INT },
    { label: "الإيرادات (مؤكدة وما بعدها)", value: revenue, format: MONEY },
    { label: "المحصّل فعلياً", value: collected, format: MONEY },
    { label: "الملغاة / عدم الحضور", value: cancelled, format: INT },
    { label: "نسبة الإلغاء %", value: percent(cancelled, totalBookings) },
    { label: "ضيوف مصريون", value: data.nationality.local, format: INT },
    { label: "ضيوف أجانب", value: data.nationality.foreign, format: INT },
  ]
  if (dt) {
    summary.push(
      { label: "الإجمالي قبل الخصم", value: dt.gross, format: MONEY },
      { label: "خصومات المورد", value: dt.supplier_funded_discounts, format: MONEY },
      { label: "خصومات DUCK", value: dt.platform_funded_discounts, format: MONEY },
      { label: "مدفوع من العملاء", value: dt.customer_revenue, format: MONEY },
      { label: "أرباح المورد", value: dt.supplier_earnings, format: MONEY },
    )
    if (options.role === "admin") {
      summary.push({ label: "تكلفة خصومات DUCK", value: dt.platform_discount_credited, format: MONEY })
    }
  }

  await downloadWorkbook(exportFileName(`DUCK_Report_${data.from}_to_${data.to}`), [
    sheet({
      name: "ملخص",
      title,
      rows: summary,
      columns: [
        { header: "البند", value: (r) => r.label, width: 32 },
        { header: "القيمة", value: (r) => r.value, format: (r) => r.format, width: 18 },
      ],
    }),
    sheet({
      name: "يومي",
      title,
      rows: data.by_day,
      totalsLabel: "الإجمالي",
      columns: [
        { header: "اليوم", value: (d) => d._id },
        { header: "الحجوزات", value: (d) => d.bookings, format: INT, total: true },
        { header: "الضيوف", value: (d) => d.guests ?? 0, format: INT, total: true },
        { header: "الملغاة", value: (d) => d.cancelled ?? 0, format: INT, total: true },
        { header: "الإيرادات", value: (d) => d.revenue, format: MONEY, total: true },
        { header: "المحصّل", value: (d) => d.collected ?? 0, format: MONEY, total: true },
      ],
    }),
    sheet({
      name: "الأنشطة",
      title,
      rows: data.popular_activities,
      totalsLabel: "الإجمالي",
      columns: [
        { header: "النشاط", value: (r) => resolveLocalizedField(r.name as { ar: string; en: string } | undefined, "—") },
        { header: "الحجوزات", value: (r) => r.bookings, format: INT, total: true },
        { header: "الوحدات", value: (r) => r.units, format: INT, total: true },
        { header: "الإيرادات", value: (r) => r.revenue ?? 0, format: MONEY, total: true },
      ],
    }),
    sheet({
      name: "المصادر والساعات",
      title,
      rows: [
        ...data.sources.map((s) => ({ kind: "مصدر الحجز", key: s._id === "walk_in" ? "حضور مباشر" : "أونلاين", n: s.count })),
        ...data.peak_hours.map((h) => ({ kind: "ساعة الذروة (وحدات)", key: h._id, n: h.units })),
      ],
      columns: [
        { header: "النوع", value: (r) => r.kind },
        { header: "البند", value: (r) => r.key },
        { header: "العدد", value: (r) => r.n, format: INT },
      ],
    }),
    sheet({
      name: "أكواد الخصم",
      title,
      rows: data.discount_codes ?? [],
      totalsLabel: "الإجمالي",
      columns: [
        { header: "الكود", value: (r) => (r.code === MANUAL_DISCOUNT_CODE ? "خصم يدوي" : r.code) },
        { header: "يتحمله", value: (r) => (r.funded_by === "platform" ? "DUCK" : "المورد") },
        { header: "الاستخدام", value: (r) => r.uses, format: INT, total: true },
        { header: "الخصم", value: (r) => r.discount_given, format: MONEY, total: true },
        { header: "الإيراد", value: (r) => r.revenue, format: MONEY, total: true },
      ],
    }),
    sheet({
      name: "الحجوزات",
      title: [...title, `${bookings.length} حجز — ${formatCurrency(bookings.reduce((s, b) => s + b.amount, 0))}`],
      rows: bookings,
      columns: bookingColumns({ withSupplier: options.role === "admin" }),
      totalsLabel: "الإجمالي",
    }),
  ])
}
