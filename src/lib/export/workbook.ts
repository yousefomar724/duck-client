"use client"

/**
 * One way to export reports everywhere (admin, supplier, finance): real Excel
 * workbooks with numbers kept as numbers, dates as dates, right-to-left sheets
 * for Arabic, sized columns and an optional totals row.
 *
 * `xlsx` (~400 KB) is loaded only when someone clicks Export, so it is not in
 * any page's initial bundle.
 */

export type Cell = string | number | boolean | Date | null | undefined

export interface Column<Row> {
  header: string
  value: (row: Row) => Cell
  /** Excel number format, e.g. "#,##0.00" or "yyyy-mm-dd hh:mm"; per row when a function. */
  format?: string | ((row: Row) => string | undefined)
  /** Sum this column into the totals row. */
  total?: boolean
  width?: number
}

export interface SheetSpec<Row = unknown> {
  name: string
  rows: Row[]
  columns: Column<Row>[]
  /** Lines written above the table (title, period, filters). */
  title?: string[]
  /** Adds a totals row under the table; the label goes in the first column. */
  totalsLabel?: string
  rtl?: boolean
}

export const MONEY = "#,##0.00"
export const INT = "#,##0"
export const DATE = "yyyy-mm-dd"
export const DATETIME = "yyyy-mm-dd hh:mm"

/** Excel sheet names: ≤31 chars, none of : \ / ? * [ ] */
function sheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || "Sheet"
  let candidate = base
  let n = 2
  while (used.has(candidate)) candidate = `${base.slice(0, 28)} ${n++}`
  used.add(candidate)
  return candidate
}

/** Safe file name, with today's date appended unless the name already has one. */
export function exportFileName(base: string, ext = "xlsx"): string {
  const clean = base.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "_")
  const stamp = new Date().toISOString().slice(0, 10)
  return /\d{4}-\d{2}-\d{2}/.test(clean) ? `${clean}.${ext}` : `${clean}_${stamp}.${ext}`
}

/** "2026-12-02T12:00:00Z" → Date; numbers and other strings pass through. */
export function asDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

function displayWidth(value: Cell, format?: string): number {
  if (value == null) return 0
  if (value instanceof Date) return format === DATE ? 10 : 16
  if (typeof value === "number") return Math.min(18, value.toLocaleString("en").length + 3)
  return Math.min(60, String(value).length)
}

/** Typed builder: infers each sheet's row type from its rows. */
export function sheet<Row>(spec: SheetSpec<Row>): SheetSpec {
  return spec as unknown as SheetSpec
}

export async function downloadWorkbook(fileName: string, sheets: SheetSpec[]) {
  const XLSX = await import("xlsx")
  const wb = XLSX.utils.book_new()
  const used = new Set<string>()

  for (const spec of sheets as SheetSpec[]) {
    const titleRows = (spec.title ?? []).map((line) => [line])
    const gap = titleRows.length ? [[]] : []
    const header = spec.columns.map((c) => c.header)
    const body = spec.rows.map((row) => spec.columns.map((c) => c.value(row) ?? null))
    const totals = spec.totalsLabel
      ? [
          spec.columns.map((c, i) => {
            if (i === 0) return spec.totalsLabel!
            if (!c.total) return null
            return body.reduce((sum, r) => sum + (typeof r[i] === "number" ? (r[i] as number) : 0), 0)
          }),
        ]
      : []

    const aoa = [...titleRows, ...gap, header, ...body, ...totals]
    const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true })
    const headerRow = titleRows.length + gap.length

    // Number/date formats per column.
    spec.columns.forEach((c, ci) => {
      if (!c.format) return
      for (let r = headerRow + 1; r < aoa.length; r++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c: ci })]
        if (!cell || (cell.t !== "n" && cell.t !== "d")) continue
        const dataRow = spec.rows[r - headerRow - 1]
        const fmt = typeof c.format === "function" ? (dataRow !== undefined ? c.format(dataRow) : undefined) : c.format
        if (fmt) cell.z = fmt
      }
    })

    ws["!cols"] = spec.columns.map((c, ci) => ({
      wch:
        c.width ??
        Math.max(
          8,
          String(c.header).length + 2,
          ...body.slice(0, 500).map((r) => displayWidth(r[ci] as Cell, typeof c.format === "string" ? c.format : undefined) + 2),
        ),
    }))
    if (spec.rows.length > 0) {
      ws["!autofilter"] = {
        ref: XLSX.utils.encode_range({
          s: { r: headerRow, c: 0 },
          e: { r: headerRow + spec.rows.length, c: spec.columns.length - 1 },
        }),
      }
    }
    if (spec.rtl !== false) {
      ;(ws as Record<string, unknown>)["!views"] = [{ RTL: true }]
    }
    XLSX.utils.book_append_sheet(wb, ws, sheetName(spec.name, used))
  }

  if (sheets.some((s) => s.rtl !== false)) {
    wb.Workbook = { ...(wb.Workbook ?? {}), Views: [{ RTL: true }] }
  }
  XLSX.writeFile(wb, fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`, { compression: true })
}

/** Plain CSV (UTF-8 with BOM so Excel reads Arabic), same column specs. */
export function downloadCsv<Row>(fileName: string, rows: Row[], columns: Column<Row>[]) {
  const esc = (v: Cell) => {
    if (v == null) return ""
    const s = v instanceof Date ? v.toISOString() : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [columns.map((c) => esc(c.header)).join(","), ...rows.map((r) => columns.map((c) => esc(c.value(r))).join(","))]
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName.endsWith(".csv") ? fileName : `${fileName}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
