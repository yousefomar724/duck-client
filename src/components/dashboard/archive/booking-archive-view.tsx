"use client"

import { useCallback, useEffect, useState } from "react"
import { Archive, Download, Loader2, RotateCcw } from "lucide-react"
import PageHeader from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { ErrorDisplay } from "@/components/shared/error-display"
import { DashboardSkeleton } from "@/components/shared/loading-skeletons"
import { useToast } from "@/lib/stores/toast-store"
import { formatCurrency } from "@/lib/constants"
import { toSiteYmd } from "@/lib/time"
import { bookingStatusMeta } from "@/lib/bookings/status"
import {
  getArchiveOverview,
  getArchiveRows,
  restoreArchive,
  runArchive,
  type ArchiveBatch,
  type ArchivePreview,
} from "@/lib/api/booking-archive"
import { downloadArchiveWorkbook } from "./archive-export"

function statusLabel(status: string) {
  return bookingStatusMeta[status as keyof typeof bookingStatusMeta]?.label ?? status
}

function ymd(value: string | null) {
  return value ? toSiteYmd(new Date(value)) : "—"
}

function StatusChips({ byStatus }: { byStatus: Record<string, number> }) {
  const entries = Object.entries(byStatus).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {entries.map(([status, n]) => (
        <span key={status} className="rounded-full bg-muted px-2 py-0.5 text-xs">
          {statusLabel(status)}: {n}
        </span>
      ))}
    </div>
  )
}

export function BookingArchiveView() {
  const today = toSiteYmd(new Date())
  const { addToast } = useToast()
  const [cutoff, setCutoff] = useState(today)
  const [note, setNote] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [batches, setBatches] = useState<ArchiveBatch[]>([])
  const [preview, setPreview] = useState<ArchivePreview | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [running, setRunning] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<ArchiveBatch | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async (date: string) => {
    const { data, error: err } = await getArchiveOverview(date)
    if (err || !data) {
      setError(err ?? "فشل التحميل")
    } else {
      setError(null)
      setBatches(data.batches)
      setPreview(data.preview)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    const id = window.setTimeout(() => void load(cutoff), 0)
    return () => window.clearTimeout(id)
  }, [cutoff, load])

  async function download(batch: ArchiveBatch) {
    setBusyId(batch.id)
    const { data, error: err } = await getArchiveRows(batch.id)
    if (err || !data) addToast(err ?? "تعذر تحميل الأرشيف", "error")
    else await downloadArchiveWorkbook(data.batch, data.rows)
    setBusyId(null)
  }

  async function archiveNow() {
    setRunning(true)
    const { data, error: err } = await runArchive(cutoff, note)
    setRunning(false)
    setConfirmOpen(false)
    if (err || !data) {
      addToast(err ?? "فشلت الأرشفة", "error")
      return
    }
    addToast(`تمت أرشفة ${data.booking_count} حجز. جاري تنزيل نسخة Excel…`, "success", 6000)
    setNote("")
    await load(cutoff)
    await download(data)
  }

  async function restoreNow() {
    if (!restoreTarget) return
    setBusyId(restoreTarget.id)
    const { data, error: err } = await restoreArchive(restoreTarget.id)
    setBusyId(null)
    setRestoreTarget(null)
    if (err || !data) {
      addToast(err ?? "فشلت الاستعادة", "error")
      return
    }
    addToast(`تمت استعادة ${data.booking_count} حجز`, "success")
    await load(cutoff)
  }

  if (loading) return <DashboardSkeleton />
  if (error && !preview) return <ErrorDisplay error={error} />

  return (
    <div className="space-y-6">
      <PageHeader
        title="أرشيف الحجوزات"
        description="ابدأ من جديد: انقل الحجوزات القديمة من لوحات التحكم والتقارير والمالية إلى أرشيف يمكن تنزيله أو استعادته في أي وقت. لا يُحذف أي شيء."
      />

      <section className="rounded-xl border bg-white p-4 sm:p-6 space-y-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <Archive className="size-4" /> البدء من تاريخ جديد
        </h2>
        <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
          <div className="space-y-1.5">
            <Label htmlFor="archive-cutoff">ابدأ من تاريخ</Label>
            <Input
              id="archive-cutoff"
              type="date"
              value={cutoff}
              max={today}
              onChange={(e) => e.target.value && setCutoff(e.target.value)}
              dir="ltr"
            />
            <p className="text-xs text-text-muted">تُؤرشف الحجوزات التي تاريخ رحلتها قبل هذا اليوم.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="archive-note">ملاحظة (اختياري)</Label>
            <Input
              id="archive-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثال: بداية التشغيل الفعلي"
            />
          </div>
        </div>

        {preview ? (
          <div className="rounded-lg bg-muted/50 p-4 text-sm space-y-3">
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              <Stat label="سيتم أرشفتها" value={String(preview.booking_count)} />
              <Stat label="تبقى في اللوحات" value={String(preview.kept_count)} />
              <Stat label="إجمالي قيمة المؤرشف" value={formatCurrency(preview.totals.amount)} />
              <Stat label="المدفوع في المؤرشف" value={formatCurrency(preview.totals.paid)} />
            </div>
            {preview.booking_count > 0 ? (
              <p className="text-text-muted">
                من {ymd(preview.first_booking_date)} إلى {ymd(preview.last_booking_date)}
              </p>
            ) : null}
            <StatusChips byStatus={preview.totals.by_status} />
            {preview.wallets.length > 0 ? (
              <div className="space-y-1">
                <p className="font-medium">المحافظ (يُحفظ الرصيد القديم في الأرشيف):</p>
                <ul className="space-y-1">
                  {preview.wallets.map((w) => (
                    <li key={w.supplier_id} className="flex flex-wrap justify-between gap-2">
                      <span>{w.supplier_name || w.supplier_id}</span>
                      <span dir="ltr" className="tabular-nums">
                        {formatCurrency(w.before)} → {formatCurrency(w.after)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {(preview.totals.by_status.REFUND_PENDING ?? 0) > 0 || (preview.totals.by_status.PENDING ?? 0) > 0 ? (
              <p className="rounded-md bg-amber-50 p-2 text-amber-900">
                تنبيه: يوجد حجوزات معلّقة أو استرداد مستحق ضمن المؤرشف. ستظهر في ملف Excel، لكنها لن تظهر بعد ذلك في
                قوائم المتابعة.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex justify-end">
          <Button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={!preview || preview.booking_count === 0 || running}
          >
            <Archive className="size-4" />
            أرشفة {preview?.booking_count ?? 0} حجز والبدء من {cutoff}
          </Button>
        </div>
      </section>

      <section className="rounded-xl border bg-white">
        <h2 className="border-b p-4 font-semibold">الأرشيفات السابقة</h2>
        {batches.length === 0 ? (
          <p className="p-4 text-sm text-text-muted">لا توجد أرشيفات بعد.</p>
        ) : (
          <ul className="divide-y">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1 text-sm">
                  <p className="font-medium">
                    قبل {b.cutoff} · {b.booking_count} حجز · {formatCurrency(b.totals.amount)}
                    {b.restored_at ? (
                      <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                        مُستعاد
                      </span>
                    ) : null}
                  </p>
                  <p className="text-text-muted">
                    أُرشف في {new Date(b.archived_at).toLocaleString("ar-EG")}
                    {b.note ? ` · ${b.note}` : ""}
                  </p>
                  {b.wallets.length > 0 ? (
                    <p className="text-text-muted">
                      المحافظ:{" "}
                      {b.wallets
                        .map((w) => `${w.supplier_name || "مورد"} ${formatCurrency(w.before)} → ${formatCurrency(w.after)}`)
                        .join(" · ")}
                    </p>
                  ) : null}
                  {b.finance_go_live?.after ? (
                    <p className="text-text-muted">المالية تبدأ من {b.finance_go_live.after}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void download(b)}
                    disabled={busyId === b.id}
                  >
                    {busyId === b.id ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                    تنزيل Excel
                  </Button>
                  {!b.restored_at ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setRestoreTarget(b)}
                      disabled={busyId === b.id}
                    >
                      <RotateCcw className="size-4" />
                      استعادة
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !running && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>أرشفة {preview?.booking_count ?? 0} حجز؟</AlertDialogTitle>
            <AlertDialogDescription>
              ستختفي الحجوزات التي قبل {cutoff} من لوحات الإدارة والموردين والتقارير، وتُصفّر المحافظ إلى ما تحمله
              الحجوزات المتبقية، وتبدأ المالية من {cutoff}. سيتم تنزيل نسخة Excel فوراً، ويمكنك الاستعادة لاحقاً.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={running}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void archiveNow()
              }}
              disabled={running}
            >
              {running ? <Loader2 className="size-4 animate-spin" /> : null}
              نعم، أرشف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={restoreTarget !== null} onOpenChange={(open) => !open && setRestoreTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>استعادة {restoreTarget?.booking_count ?? 0} حجز؟</AlertDialogTitle>
            <AlertDialogDescription>
              تعود الحجوزات إلى اللوحات والتقارير، وتُضاف مبالغ المحافظ التي صُفّرت مرة أخرى.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void restoreNow()
              }}
            >
              استعادة
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-text-muted">{label}</p>
      <p className="text-base font-semibold tabular-nums">{value}</p>
    </div>
  )
}
