"use client"

import { useEffect, useMemo, useState } from "react"
import { Download, Loader2 } from "lucide-react"
import PageHeader from "@/components/shared/page-header"
import { getReportsOverview, type ReportsOverview } from "@/lib/api/reports"
import * as bookingsApi from "@/lib/api/bookings"
import { addSiteDays, toSiteYmd } from "@/lib/time"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { opsStrings } from "./ops-strings"
import { useOpsScope } from "./use-ops-scope"
import { formatCurrency } from "@/lib/constants"
import { discountStrings } from "@/lib/dashboard/discount-strings"
import { resolveLocalizedField } from "@/lib/dashboard/localize"
import { ErrorDisplay } from "@/components/shared/error-display"
import { DashboardSkeleton } from "@/components/shared/loading-skeletons"
import { MANUAL_DISCOUNT_CODE } from "@/lib/booking/discount"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/lib/stores/toast-store"
import type { Booking } from "@/lib/types"

const chartConfig = {
  revenue: { label: "الإيرادات", color: "var(--duck-cyan)" },
  collected: { label: "المحصّل", color: "var(--duck-yellow)" },
} satisfies ChartConfig

type Preset = "7" | "30" | "90" | "month" | "last_month" | "custom"

const PRESETS: { value: Preset; label: string }[] = [
  { value: "7", label: "آخر 7 أيام" },
  { value: "30", label: "آخر 30 يوماً" },
  { value: "90", label: "آخر 90 يوماً" },
  { value: "month", label: "هذا الشهر" },
  { value: "last_month", label: "الشهر الماضي" },
  { value: "custom", label: "فترة مخصصة" },
]

function rangeFor(preset: Preset, today: string): { from: string; to: string } | null {
  const [y, m] = today.split("-").map(Number)
  const pad = (n: number) => String(n).padStart(2, "0")
  switch (preset) {
    case "7":
      return { from: addSiteDays(today, -6), to: today }
    case "30":
      return { from: addSiteDays(today, -29), to: today }
    case "90":
      return { from: addSiteDays(today, -89), to: today }
    case "month":
      return { from: `${y}-${pad(m)}-01`, to: today }
    case "last_month": {
      const firstThis = `${y}-${pad(m)}-01`
      const lastPrev = addSiteDays(firstThis, -1)
      return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev }
    }
    default:
      return null
  }
}

export function ReportsView({ role }: { role: "admin" | "supplier" }) {
  const { supplierId } = useOpsScope(role)
  const { addToast } = useToast()
  const today = toSiteYmd(new Date())
  const [preset, setPreset] = useState<Preset>("30")
  const [custom, setCustom] = useState(() => rangeFor("30", today)!)
  const range = useMemo(() => (preset === "custom" ? custom : rangeFor(preset, today)!), [preset, custom, today])
  const { from, to } = range
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<ReportsOverview | null>(null)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (from > to) return
    let cancelled = false
    const id = window.setTimeout(() => {
      setLoading(true)
      getReportsOverview(from, to, supplierId).then(({ data: next, error: err }) => {
        if (cancelled) return
        setLoading(false)
        if (err || !next) setError(err ?? "فشل التحميل")
        else {
          setError(null)
          setData(next)
        }
      })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(id)
    }
  }, [from, to, supplierId])

  const kpis = useMemo(() => {
    if (!data) return null
    const bookings = data.by_day.reduce((s, d) => s + d.bookings, 0)
    const cancelled = data.cancellations.find((c) => c._id === "cancelled")?.count ?? 0
    return {
      bookings,
      guests: data.by_day.reduce((s, d) => s + (d.guests ?? 0), 0),
      revenue: data.by_day.reduce((s, d) => s + d.revenue, 0),
      collected: data.by_day.reduce((s, d) => s + (d.collected ?? 0), 0),
      cancelRate: bookings > 0 ? Math.round((cancelled / bookings) * 100) : 0,
    }
  }, [data])

  async function handleExport() {
    if (!data) return
    setExporting(true)
    try {
      // Every booking of the period, for the detail sheet.
      let bookings: Booking[] = []
      if (role === "admin") {
        const res = await bookingsApi.getBookings({ from, to, supplier_id: supplierId ?? undefined })
        if (res.error) throw new Error(res.error)
        bookings = res.data ?? []
      } else {
        const res = await bookingsApi.getMyBookings()
        if (res.error) throw new Error(res.error)
        bookings = (res.data ?? []).filter((b) => {
          const day = b.booking_date ? toSiteYmd(new Date(b.booking_date)) : ""
          return day >= from && day <= to
        })
      }
      bookings.sort((a, b) => (a.booking_date ?? "").localeCompare(b.booking_date ?? ""))
      const { exportReportsWorkbook } = await import("./reports-export")
      await exportReportsWorkbook(data, bookings, { role })
    } catch (err) {
      addToast(err instanceof Error ? err.message : "تعذر التصدير", "error")
    } finally {
      setExporting(false)
    }
  }

  const controls = (
    <>
      <Select value={preset} onValueChange={(v) => setPreset(v as Preset)}>
        <SelectTrigger className="w-full sm:w-44" aria-label="الفترة">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PRESETS.map((p) => (
            <SelectItem key={p.value} value={p.value}>
              {p.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="button" onClick={() => void handleExport()} disabled={!data || exporting || loading}>
        {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        تصدير Excel
      </Button>
    </>
  )

  const header = (
    <PageHeader title={opsStrings.reports} description={`${from} — ${to}`}>
      {controls}
    </PageHeader>
  )

  const customInputs =
    preset === "custom" ? (
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-3 text-sm">
        <label className="space-y-1">
          <span className="text-text-muted">من</span>
          <Input
            type="date"
            dir="ltr"
            value={custom.from}
            max={custom.to}
            onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))}
          />
        </label>
        <label className="space-y-1">
          <span className="text-text-muted">إلى</span>
          <Input
            type="date"
            dir="ltr"
            value={custom.to}
            min={custom.from}
            onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))}
          />
        </label>
      </div>
    ) : null

  if (loading && !data) return <DashboardSkeleton />
  if (error && !data) return <ErrorDisplay error={error} />
  if (!data || !kpis) return null

  const topActivities = data.popular_activities.slice(0, 8)

  return (
    <div className={`space-y-6 ${loading ? "opacity-60 transition-opacity" : ""}`}>
      {header}
      {customInputs}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="الحجوزات" value={String(kpis.bookings)} />
        <Kpi label="الضيوف" value={String(kpis.guests)} />
        <Kpi label="الإيرادات" value={formatCurrency(kpis.revenue)} />
        <Kpi label="المحصّل فعلياً" value={formatCurrency(kpis.collected)} />
        <Kpi label="نسبة الإلغاء" value={`${kpis.cancelRate}%`} />
      </div>

      {data.discount_totals ? (
        <section className="rounded-xl border bg-white p-4 text-sm">
          <h2 className="mb-3 font-semibold">
            {role === "admin" ? discountStrings.platformCost : discountStrings.earnings}
          </h2>
          <ul className="space-y-2">
            <li className="flex justify-between"><span>{discountStrings.gross}</span><span>{formatCurrency(data.discount_totals.gross)}</span></li>
            <li className="flex justify-between"><span>{discountStrings.ownDiscounts}</span><span>{formatCurrency(data.discount_totals.supplier_funded_discounts)}</span></li>
            <li className="flex justify-between"><span>{discountStrings.duckDiscounts}</span><span>{formatCurrency(data.discount_totals.platform_funded_discounts)}</span></li>
            <li className="flex justify-between"><span>{discountStrings.paidByCustomers}</span><span>{formatCurrency(data.discount_totals.customer_revenue)}</span></li>
            <li className="flex justify-between font-medium"><span>{discountStrings.earnings}</span><span>{formatCurrency(data.discount_totals.supplier_earnings)}</span></li>
            {role === "admin" ? (
              <li className="flex justify-between"><span>{discountStrings.platformCost}</span><span>{formatCurrency(data.discount_totals.platform_discount_credited)}</span></li>
            ) : null}
          </ul>
          {(data.discount_codes ?? []).length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="text-right text-text-muted">
                    <th className="py-1">{discountStrings.codePerformance}</th>
                    <th>الاستخدام</th>
                    <th>الخصم</th>
                    <th>الإيراد</th>
                  </tr>
                </thead>
                <tbody>
                  {data.discount_codes?.map((row) => (
                    <tr key={row.code}>
                      <td className="py-1 font-mono" dir="ltr">{row.code === MANUAL_DISCOUNT_CODE ? "خصم يدوي" : row.code}</td>
                      <td>{row.uses}</td>
                      <td>{formatCurrency(row.discount_given)}</td>
                      <td>{formatCurrency(row.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      <ChartContainer config={chartConfig} className="h-64 w-full">
        <BarChart data={data.by_day.map((d) => ({ day: d._id, revenue: d.revenue, collected: d.collected ?? 0 }))}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="day" tickLine={false} axisLine={false} />
          <YAxis tickLine={false} axisLine={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Bar dataKey="revenue" fill="var(--color-revenue)" radius={4} />
          <Bar dataKey="collected" fill="var(--color-collected)" radius={4} />
        </BarChart>
      </ChartContainer>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-xl border bg-white p-4">
          <h2 className="mb-3 font-semibold">الأنشطة الأكثر طلباً</h2>
          <ul className="space-y-2 text-sm">
            {topActivities.map((row) => (
              <li key={row.trip_id} className="flex justify-between gap-2">
                <span>{resolveLocalizedField(row.name as { ar: string; en: string } | undefined, "—")}</span>
                <span className="text-text-muted">{row.bookings}</span>
              </li>
            ))}
          </ul>
          {data.popular_activities.length > topActivities.length ? (
            <p className="mt-3 text-xs text-text-muted">
              +{data.popular_activities.length - topActivities.length} أنشطة أخرى في ملف Excel
            </p>
          ) : null}
        </section>
        <section className="rounded-xl border bg-white p-4">
          <h2 className="mb-3 font-semibold">مصادر الحجز</h2>
          <ul className="space-y-2 text-sm">
            {data.sources.map((row) => (
              <li key={row._id} className="flex justify-between">
                <span>{row._id === "walk_in" ? opsStrings.sourceWalkIn : opsStrings.sourceOnline}</span>
                <span>{row.count}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-text-muted">
            مصري {data.nationality.local} · أجنبي {data.nationality.foreign}
          </p>
        </section>
      </div>
    </div>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-white p-3">
      <p className="text-xs text-text-muted">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  )
}
