import React, { useMemo, useState } from 'react';
import { useErp } from '../../context/ErpContext';
import { FileSpreadsheet } from 'lucide-react';
import { ExportButton, financeTitle } from '../ExportButton';
import { MONEY, downloadWorkbook, exportFileName, sheet } from '@/lib/export/workbook';
import { toSiteYmd } from '@/lib/time';

/**
 * AR / AP aging and the tax summary, computed from the real documents:
 * open sales invoices (balance > 0) by customer and days past due, open
 * purchase invoices by supplier, and output tax on invoices in the period.
 */

interface AgingRow {
  name: string;
  total: number;
  current: number;
  days30: number;
  days60: number;
  days90Plus: number;
  count: number;
}

const OPEN_SALES = new Set(['approved', 'issued', 'partially_paid']);
const OPEN_PURCHASES = new Set(['approved', 'posted']);
const TAXABLE_SALES = new Set(['approved', 'issued', 'partially_paid', 'paid']);

function daysBetween(fromYmd: string, toYmd: string) {
  const a = Date.UTC(+fromYmd.slice(0, 4), +fromYmd.slice(5, 7) - 1, +fromYmd.slice(8, 10));
  const b = Date.UTC(+toYmd.slice(0, 4), +toYmd.slice(5, 7) - 1, +toYmd.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

function buildAging(docs: { party: string; due: string; balance: number }[], asOf: string): AgingRow[] {
  const by = new Map<string, AgingRow>();
  for (const d of docs) {
    if (!(d.balance > 0.005)) continue;
    const row = by.get(d.party) ?? { name: d.party, total: 0, current: 0, days30: 0, days60: 0, days90Plus: 0, count: 0 };
    const overdue = d.due ? daysBetween(d.due.slice(0, 10), asOf) : 0;
    if (overdue <= 30) row.current += d.balance;
    else if (overdue <= 60) row.days30 += d.balance;
    else if (overdue <= 90) row.days60 += d.balance;
    else row.days90Plus += d.balance;
    row.total += d.balance;
    row.count += 1;
    by.set(d.party, row);
  }
  return [...by.values()].sort((a, b) => b.total - a.total);
}

function sumRows(rows: AgingRow[]): AgingRow {
  return rows.reduce(
    (t, r) => ({
      ...t,
      total: t.total + r.total,
      current: t.current + r.current,
      days30: t.days30 + r.days30,
      days60: t.days60 + r.days60,
      days90Plus: t.days90Plus + r.days90Plus,
      count: t.count + r.count,
    }),
    { name: '', total: 0, current: 0, days30: 0, days60: 0, days90Plus: 0, count: 0 },
  );
}

export const ReportsView: React.FC = () => {
  const { invoices, purchaseInvoices, formatMoney, lang } = useErp();
  const ar = lang === 'ar';
  const today = toSiteYmd(new Date());

  const [activeReport, setActiveReport] = useState<'ar_aging' | 'ap_aging' | 'tax'>('ar_aging');
  const [taxFrom, setTaxFrom] = useState(`${today.slice(0, 7)}-01`);
  const [taxTo, setTaxTo] = useState(today);

  const arAging = useMemo(
    () =>
      buildAging(
        invoices
          .filter((i) => OPEN_SALES.has(i.status))
          .map((i) => ({ party: i.customerName || '—', due: i.dueDate || i.date, balance: i.balance })),
        today,
      ),
    [invoices, today],
  );
  const apAging = useMemo(
    () =>
      buildAging(
        purchaseInvoices
          .filter((p) => OPEN_PURCHASES.has(p.status))
          .map((p) => ({ party: p.supplierName || '—', due: p.dueDate || p.date, balance: p.balance })),
        today,
      ),
    [purchaseInvoices, today],
  );
  const tax = useMemo(() => {
    const inPeriod = invoices.filter(
      (i) => TAXABLE_SALES.has(i.status) && i.date.slice(0, 10) >= taxFrom && i.date.slice(0, 10) <= taxTo,
    );
    const output = inPeriod.reduce((s, i) => s + (i.taxAmount || 0), 0);
    const sales = inPeriod.reduce((s, i) => s + (i.total || 0), 0);
    // Purchase invoices carry no tax lines in this ERP: input tax is 0 until they do.
    const input = 0;
    return { output, input, net: output - input, sales, count: inPeriod.length };
  }, [invoices, taxFrom, taxTo]);

  const arTotal = sumRows(arAging);
  const apTotal = sumRows(apAging);

  const handleExport = async () => {
    const agingColumns = (party: string) => [
      { header: party, value: (r: AgingRow) => r.name },
      { header: ar ? 'عدد المستندات' : 'Documents', value: (r: AgingRow) => r.count, total: true },
      { header: ar ? 'إجمالي الرصيد' : 'Total', value: (r: AgingRow) => r.total, format: MONEY, total: true },
      { header: ar ? 'جاري (0-30)' : 'Current (0-30)', value: (r: AgingRow) => r.current, format: MONEY, total: true },
      { header: ar ? '31-60 يوم' : '31-60', value: (r: AgingRow) => r.days30, format: MONEY, total: true },
      { header: ar ? '61-90 يوم' : '61-90', value: (r: AgingRow) => r.days60, format: MONEY, total: true },
      { header: ar ? '+90 يوم' : '90+', value: (r: AgingRow) => r.days90Plus, format: MONEY, total: true },
    ];
    await downloadWorkbook(exportFileName(`DUCK_Accounting_Reports_${today}`), [
      sheet({
        name: ar ? 'أعمار ديون العملاء' : 'AR Aging',
        rtl: ar,
        title: financeTitle(lang, ar ? `أعمار ديون العملاء حتى ${today}` : `AR Aging as of ${today}`),
        rows: arAging,
        totalsLabel: ar ? 'الإجمالي' : 'TOTAL',
        columns: agingColumns(ar ? 'العميل' : 'Customer'),
      }),
      sheet({
        name: ar ? 'أعمار مستحقات الموردين' : 'AP Aging',
        rtl: ar,
        title: financeTitle(lang, ar ? `أعمار مستحقات الموردين حتى ${today}` : `AP Aging as of ${today}`),
        rows: apAging,
        totalsLabel: ar ? 'الإجمالي' : 'TOTAL',
        columns: agingColumns(ar ? 'المورد' : 'Supplier'),
      }),
      sheet({
        name: ar ? 'الضريبة' : 'Tax',
        rtl: ar,
        title: financeTitle(lang, ar ? 'ملخص الضريبة' : 'Tax Summary', { from: taxFrom, to: taxTo }),
        rows: [
          { k: ar ? 'عدد الفواتير' : 'Invoices', v: tax.count, f: undefined },
          { k: ar ? 'إجمالي المبيعات' : 'Sales total', v: tax.sales, f: MONEY },
          { k: ar ? 'ضريبة المخرجات' : 'Output tax', v: tax.output, f: MONEY },
          { k: ar ? 'ضريبة المدخلات' : 'Input tax', v: tax.input, f: MONEY },
          { k: ar ? 'صافي الضريبة المستحقة' : 'Net tax payable', v: tax.net, f: MONEY },
        ],
        columns: [
          { header: ar ? 'البند' : 'Item', value: (r) => r.k, width: 28 },
          { header: ar ? 'القيمة' : 'Value', value: (r) => r.v, format: (r) => r.f },
        ],
      }),
    ]);
  };

  const agingTable = (rows: AgingRow[], total: AgingRow, partyLabel: string, totalColor: string) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-start text-xs">
        <thead className="bg-[#0c142b] text-slate-400 uppercase font-semibold border-b border-slate-800">
          <tr>
            <th className="py-2.5 px-4 text-start">{partyLabel}</th>
            <th className="py-2.5 px-3 text-end">{ar ? 'إجمالي الرصيد' : 'Total Due'}</th>
            <th className="py-2.5 px-3 text-end text-emerald-400">{ar ? 'جاري (0-30 يوم)' : 'Current (0-30d)'}</th>
            <th className="py-2.5 px-3 text-end text-amber-400">{ar ? '31-60 يوم' : '31-60 Days'}</th>
            <th className="py-2.5 px-3 text-end text-orange-400">{ar ? '61-90 يوم' : '61-90 Days'}</th>
            <th className="py-2.5 px-3 text-end text-red-400">{ar ? '+90 يوم' : '90+ Days'}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800 text-slate-200">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                {ar ? 'لا توجد أرصدة مفتوحة' : 'No open balances'}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.name} className="hover:bg-slate-900/40">
                <td className="py-2.5 px-4 font-bold text-white">{row.name}</td>
                <td className={`py-2.5 px-3 text-end font-mono font-bold ${totalColor}`}>{formatMoney(row.total)}</td>
                <td className="py-2.5 px-3 text-end font-mono text-emerald-400">{formatMoney(row.current)}</td>
                <td className="py-2.5 px-3 text-end font-mono text-amber-400">{formatMoney(row.days30)}</td>
                <td className="py-2.5 px-3 text-end font-mono text-orange-400">{formatMoney(row.days60)}</td>
                <td className="py-2.5 px-3 text-end font-mono text-red-400">{formatMoney(row.days90Plus)}</td>
              </tr>
            ))
          )}
        </tbody>
        {rows.length > 0 ? (
          <tfoot className="border-t border-slate-700 font-bold text-white">
            <tr>
              <td className="py-2.5 px-4">{ar ? 'الإجمالي' : 'Total'}</td>
              <td className="py-2.5 px-3 text-end font-mono">{formatMoney(total.total)}</td>
              <td className="py-2.5 px-3 text-end font-mono">{formatMoney(total.current)}</td>
              <td className="py-2.5 px-3 text-end font-mono">{formatMoney(total.days30)}</td>
              <td className="py-2.5 px-3 text-end font-mono">{formatMoney(total.days60)}</td>
              <td className="py-2.5 px-3 text-end font-mono">{formatMoney(total.days90Plus)}</td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white tracking-wide flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#147d9f]" />
            <span>{ar ? 'التقارير المحاسبية التحليلية' : 'Accounting & Aging Reports'}</span>
          </h1>
          <p className="text-xs text-slate-400">
            {ar
              ? 'أعمار الديون والذمم المدينة، مستحقات الموردين، وملخص الضريبة — محسوبة من الفواتير الفعلية'
              : 'Receivables aging, payables aging and tax summary, computed from the actual invoices.'}
          </p>
        </div>
        <ExportButton onExport={handleExport} />
      </div>

      {/* Report Switcher Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-2 text-xs overflow-x-auto">
        {[
          { id: 'ar_aging', labelEn: 'Accounts Receivable Aging', labelAr: 'أعمار ديون العملاء (AR Aging)' },
          { id: 'ap_aging', labelEn: 'Accounts Payable Aging', labelAr: 'أعمار مستحقات الموردين (AP Aging)' },
          { id: 'tax', labelEn: 'VAT / Tax Summary', labelAr: 'ملخص الضريبة' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveReport(tab.id as typeof activeReport)}
            className={`px-3.5 py-1.5 font-semibold rounded transition-colors whitespace-nowrap ${
              activeReport === tab.id
                ? 'bg-[#147d9f] text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            {ar ? tab.labelAr : tab.labelEn}
          </button>
        ))}
      </div>

      {activeReport === 'ar_aging' && (
        <div className="bg-[#0a0f21] border border-slate-800/80 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between">
            <span className="font-bold text-xs text-white uppercase tracking-wider">
              {ar ? `جدول أعمار الذمم المدينة للعملاء حتى ${today}` : `Customer Receivables Aging as of ${today}`}
            </span>
          </div>
          {agingTable(arAging, arTotal, ar ? 'العميل' : 'Customer', 'text-amber-300')}
        </div>
      )}

      {activeReport === 'ap_aging' && (
        <div className="bg-[#0a0f21] border border-slate-800/80 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between">
            <span className="font-bold text-xs text-white uppercase tracking-wider">
              {ar ? `جدول أعمار الذمم الدائنة للموردين حتى ${today}` : `Accounts Payable Aging as of ${today}`}
            </span>
          </div>
          {agingTable(apAging, apTotal, ar ? 'المورد' : 'Supplier', 'text-red-400')}
        </div>
      )}

      {activeReport === 'tax' && (
        <div className="bg-[#0a0f21] border border-slate-800/80 rounded-lg p-4 sm:p-6 space-y-4 max-w-2xl text-xs">
          <h2 className="font-bold text-sm text-white">{ar ? 'ملخص الضريبة' : 'Tax Summary'}</h2>
          <div className="flex flex-wrap gap-3">
            <label className="space-y-1">
              <span className="block text-slate-400">{ar ? 'من تاريخ' : 'From'}</span>
              <input
                type="date"
                value={taxFrom}
                max={taxTo}
                onChange={(e) => e.target.value && setTaxFrom(e.target.value)}
                className="bg-slate-900 border border-slate-800 rounded p-2 text-slate-200"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-slate-400">{ar ? 'إلى تاريخ' : 'To'}</span>
              <input
                type="date"
                value={taxTo}
                min={taxFrom}
                onChange={(e) => e.target.value && setTaxTo(e.target.value)}
                className="bg-slate-900 border border-slate-800 rounded p-2 text-slate-200"
              />
            </label>
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap justify-between gap-2 p-3 bg-slate-900/60 rounded border border-slate-800">
              <span className="text-slate-400">
                {ar ? `إجمالي المبيعات (${tax.count} فاتورة):` : `Sales total (${tax.count} invoices):`}
              </span>
              <span className="font-mono font-bold text-slate-200">{formatMoney(tax.sales)}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 p-3 bg-slate-900/60 rounded border border-slate-800">
              <span className="text-slate-400">{ar ? 'ضريبة المخرجات على الفواتير:' : 'Output tax on sales invoices:'}</span>
              <span className="font-mono font-bold text-emerald-400">{formatMoney(tax.output)}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 p-3 bg-slate-900/60 rounded border border-slate-800">
              <span className="text-slate-400">{ar ? 'ضريبة المدخلات على المشتريات:' : 'Input tax on purchases:'}</span>
              <span className="font-mono font-bold text-slate-300">-{formatMoney(tax.input)}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 p-4 bg-slate-900 rounded border border-slate-700 font-bold text-sm text-white">
              <span>{ar ? 'صافي الضريبة المستحقة:' : 'Net tax payable:'}</span>
              <span className="font-mono text-[#fdfb45]">{formatMoney(tax.net)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
