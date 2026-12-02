import React, { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { useErp } from '../context/ErpContext';

/**
 * The one Export button every finance report uses. `onExport` builds the
 * workbook (see `@/lib/export/workbook`, which loads `xlsx` only on click).
 */
export const ExportButton: React.FC<{
  onExport: () => Promise<void> | void;
  disabled?: boolean;
  label?: string;
  className?: string;
}> = ({ onExport, disabled, label, className = '' }) => {
  const { lang } = useErp();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled || busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onExport();
        } catch (err) {
          console.error('Export failed', err);
          alert(lang === 'ar' ? 'تعذر التصدير' : 'Export failed');
        } finally {
          setBusy(false);
        }
      }}
      className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0c1226] bg-[#fdfb45] hover:bg-yellow-300 disabled:opacity-50 rounded shadow-sm transition-colors whitespace-nowrap ${className}`}
    >
      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
      <span>{label ?? (lang === 'ar' ? 'تصدير Excel' : 'Export Excel')}</span>
    </button>
  );
};

/** Title lines for finance exports: report name, period, export time. */
export function financeTitle(lang: string, report: string, period?: { from?: string; to?: string }) {
  const ar = lang === 'ar';
  const lines = [`DUCK — ${report}`];
  if (period?.from || period?.to) {
    lines.push(ar ? `الفترة: ${period.from || '…'} إلى ${period.to || '…'}` : `Period: ${period.from || '…'} to ${period.to || '…'}`);
  }
  lines.push(`${ar ? 'تاريخ التصدير' : 'Exported'}: ${new Date().toLocaleString(ar ? 'ar-EG' : 'en-GB')}`);
  return lines;
}
