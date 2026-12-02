import type { BookingItem, CustomerReceipt, ExpenseVoucher, Invoice, JournalEntry } from '../types/erp';
import { DATE, INT, MONEY, asDate, downloadWorkbook, exportFileName, sheet } from '@/lib/export/workbook';
import { financeTitle } from './ExportButton';

/**
 * Excel exports for the finance list screens. Each exports exactly the rows
 * the screen is showing (after its search and filters).
 */

const t = (lang: string, ar: string, en: string) => (lang === 'ar' ? ar : en);
const filterLine = (lang: string, filter?: string) =>
  filter ? [t(lang, `التصفية: ${filter}`, `Filter: ${filter}`)] : [];

export async function exportInvoices(rows: Invoice[], lang: string, filter?: string) {
  const report = t(lang, 'فواتير المبيعات', 'Sales Invoices');
  const title = [...financeTitle(lang, report), ...filterLine(lang, filter)];
  await downloadWorkbook(exportFileName('DUCK_Invoices'), [
    sheet({
      name: report,
      title,
      rows,
      rtl: lang === 'ar',
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم الفاتورة', 'Invoice #'), value: (r) => r.invoiceNumber },
        { header: t(lang, 'التاريخ', 'Date'), value: (r) => asDate(r.date), format: DATE },
        { header: t(lang, 'الاستحقاق', 'Due'), value: (r) => asDate(r.dueDate), format: DATE },
        { header: t(lang, 'العميل', 'Customer'), value: (r) => r.customerName },
        { header: t(lang, 'الهاتف', 'Phone'), value: (r) => r.customerPhone ?? '' },
        { header: t(lang, 'مرجع الحجز', 'Booking ref'), value: (r) => r.bookingRef ?? '' },
        { header: t(lang, 'النشاط', 'Activity'), value: (r) => r.activity },
        { header: t(lang, 'الموقع', 'Location'), value: (r) => r.location },
        { header: t(lang, 'الكابتن', 'Captain'), value: (r) => r.captain },
        { header: t(lang, 'القناة', 'Channel'), value: (r) => r.channel },
        { header: t(lang, 'طريقة الدفع', 'Payment method'), value: (r) => r.paymentMethod },
        { header: t(lang, 'قبل الخصم', 'Subtotal'), value: (r) => r.subtotal, format: MONEY, total: true },
        { header: t(lang, 'الخصم', 'Discount'), value: (r) => r.discountTotal, format: MONEY, total: true },
        { header: t(lang, 'الضريبة', 'Tax'), value: (r) => r.taxAmount, format: MONEY, total: true },
        { header: t(lang, 'الإجمالي', 'Total'), value: (r) => r.total, format: MONEY, total: true },
        { header: t(lang, 'المدفوع', 'Paid'), value: (r) => r.paidAmount, format: MONEY, total: true },
        { header: t(lang, 'المتبقي', 'Balance'), value: (r) => r.balance, format: MONEY, total: true },
        { header: t(lang, 'الحالة', 'Status'), value: (r) => r.status },
      ],
    }),
    sheet({
      name: t(lang, 'بنود الفواتير', 'Invoice lines'),
      title,
      rtl: lang === 'ar',
      rows: rows.flatMap((inv) => inv.lines.map((line) => ({ inv, line }))),
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم الفاتورة', 'Invoice #'), value: (r) => r.inv.invoiceNumber },
        { header: t(lang, 'التاريخ', 'Date'), value: (r) => asDate(r.inv.date), format: DATE },
        { header: t(lang, 'العميل', 'Customer'), value: (r) => r.inv.customerName },
        { header: t(lang, 'نوع الرحلة', 'Tour type'), value: (r) => r.line.tourType },
        { header: t(lang, 'الخدمة', 'Service'), value: (r) => r.line.service },
        { header: t(lang, 'الكابتن', 'Captain'), value: (r) => r.line.captain },
        { header: t(lang, 'الأفراد', 'Pax'), value: (r) => r.line.pax, format: INT, total: true },
        { header: t(lang, 'سعر الوحدة', 'Unit price'), value: (r) => r.line.unitPrice, format: MONEY },
        { header: t(lang, 'الإجمالي', 'Gross'), value: (r) => r.line.grossAmount, format: MONEY, total: true },
        { header: t(lang, 'الخصم', 'Discount'), value: (r) => r.line.discount, format: MONEY, total: true },
        { header: t(lang, 'الصافي', 'Net'), value: (r) => r.line.netAmount, format: MONEY, total: true },
        { header: t(lang, 'حساب الإيراد', 'Revenue account'), value: (r) => r.line.revenueAccountCode },
      ],
    }),
  ]);
}

export async function exportReceipts(rows: CustomerReceipt[], lang: string, filter?: string) {
  const report = t(lang, 'سندات القبض', 'Customer Receipts');
  await downloadWorkbook(exportFileName('DUCK_Receipts'), [
    sheet({
      name: report,
      title: [...financeTitle(lang, report), ...filterLine(lang, filter)],
      rows,
      rtl: lang === 'ar',
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم السند', 'Receipt #'), value: (r) => r.receiptNumber },
        { header: t(lang, 'التاريخ', 'Date'), value: (r) => asDate(r.date), format: DATE },
        { header: t(lang, 'العميل', 'Customer'), value: (r) => r.customerName },
        { header: t(lang, 'الفاتورة', 'Invoice'), value: (r) => r.invoiceNumber ?? '' },
        { header: t(lang, 'مرجع الحجز', 'Booking ref'), value: (r) => r.bookingRef ?? '' },
        { header: t(lang, 'طريقة الدفع', 'Payment method'), value: (r) => r.paymentMethod },
        { header: t(lang, 'حساب الاستلام', 'Receiving account'), value: (r) => r.receivingAccountCode },
        { header: t(lang, 'المرجع', 'Reference'), value: (r) => r.reference ?? '' },
        { header: t(lang, 'المبلغ', 'Amount'), value: (r) => r.amount, format: MONEY, total: true },
        { header: t(lang, 'العملة', 'Currency'), value: (r) => r.currency },
        { header: t(lang, 'الحالة', 'Status'), value: (r) => r.status },
        { header: t(lang, 'ملاحظات', 'Notes'), value: (r) => r.notes ?? '' },
      ],
    }),
  ]);
}

export async function exportExpenses(rows: ExpenseVoucher[], lang: string, filter?: string) {
  const report = t(lang, 'سندات الصرف', 'Expense Vouchers');
  const title = [...financeTitle(lang, report), ...filterLine(lang, filter)];
  await downloadWorkbook(exportFileName('DUCK_Expenses'), [
    sheet({
      name: report,
      title,
      rows,
      rtl: lang === 'ar',
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم السند', 'Voucher #'), value: (r) => r.voucherNumber },
        { header: t(lang, 'التاريخ', 'Date'), value: (r) => asDate(r.date), format: DATE },
        { header: t(lang, 'المستفيد', 'Beneficiary'), value: (r) => r.beneficiary },
        { header: t(lang, 'طريقة الدفع', 'Payment method'), value: (r) => r.paymentMethod },
        { header: t(lang, 'من حساب', 'Paid from'), value: (r) => r.paidFromAccountCode },
        { header: t(lang, 'مركز التكلفة', 'Cost center'), value: (r) => r.costCenter ?? '' },
        { header: t(lang, 'النشاط', 'Activity'), value: (r) => r.relatedActivity ?? '' },
        { header: t(lang, 'الموقع', 'Location'), value: (r) => r.relatedLocation ?? '' },
        { header: t(lang, 'المبلغ', 'Amount'), value: (r) => r.totalAmount, format: MONEY, total: true },
        { header: t(lang, 'الحالة', 'Status'), value: (r) => r.status },
        { header: t(lang, 'ملاحظات', 'Notes'), value: (r) => r.notes ?? '' },
      ],
    }),
    sheet({
      name: t(lang, 'بنود الصرف', 'Expense lines'),
      title,
      rtl: lang === 'ar',
      rows: rows.flatMap((exp) => exp.lines.map((line) => ({ exp, line }))),
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم السند', 'Voucher #'), value: (r) => r.exp.voucherNumber },
        { header: t(lang, 'التاريخ', 'Date'), value: (r) => asDate(r.exp.date), format: DATE },
        { header: t(lang, 'الوصف', 'Description'), value: (r) => r.line.description },
        { header: t(lang, 'حساب المصروف', 'Expense account'), value: (r) => r.line.expenseAccountCode },
        { header: t(lang, 'مركز التكلفة', 'Cost center'), value: (r) => r.line.costCenter },
        { header: t(lang, 'المبلغ', 'Amount'), value: (r) => r.line.amount, format: MONEY, total: true },
      ],
    }),
  ]);
}

export async function exportJournalEntries(rows: JournalEntry[], lang: string, filter?: string) {
  const report = t(lang, 'قيود اليومية', 'Journal Entries');
  const title = [...financeTitle(lang, report), ...filterLine(lang, filter)];
  await downloadWorkbook(exportFileName('DUCK_Journal_Entries'), [
    sheet({
      name: report,
      title,
      rows,
      rtl: lang === 'ar',
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم القيد', 'Journal #'), value: (r) => r.journalNumber },
        { header: t(lang, 'التاريخ', 'Date'), value: (r) => asDate(r.date), format: DATE },
        { header: t(lang, 'المصدر', 'Source'), value: (r) => r.sourceDocument },
        { header: t(lang, 'رقم المستند', 'Document #'), value: (r) => r.sourceDocumentNumber },
        { header: t(lang, 'البيان', 'Description'), value: (r) => r.description },
        { header: t(lang, 'مدين', 'Debit'), value: (r) => r.totalDebit, format: MONEY, total: true },
        { header: t(lang, 'دائن', 'Credit'), value: (r) => r.totalCredit, format: MONEY, total: true },
        { header: t(lang, 'الحالة', 'Status'), value: (r) => r.status },
      ],
    }),
    sheet({
      name: t(lang, 'سطور القيود', 'Journal lines'),
      title,
      rtl: lang === 'ar',
      rows: rows.flatMap((je) => je.lines.map((line) => ({ je, line }))),
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم القيد', 'Journal #'), value: (r) => r.je.journalNumber },
        { header: t(lang, 'التاريخ', 'Date'), value: (r) => asDate(r.je.date), format: DATE },
        { header: t(lang, 'الحساب', 'Account'), value: (r) => r.line.accountCode },
        {
          header: t(lang, 'اسم الحساب', 'Account name'),
          value: (r) => (lang === 'ar' ? r.line.accountNameAr : r.line.accountNameEn),
        },
        { header: t(lang, 'البيان', 'Description'), value: (r) => r.line.description ?? r.je.description },
        { header: t(lang, 'مدين', 'Debit'), value: (r) => r.line.debit, format: MONEY, total: true },
        { header: t(lang, 'دائن', 'Credit'), value: (r) => r.line.credit, format: MONEY, total: true },
        { header: t(lang, 'مركز التكلفة', 'Cost center'), value: (r) => r.line.costCenter ?? r.je.costCenter ?? '' },
      ],
    }),
  ]);
}

export async function exportFinanceBookings(rows: BookingItem[], lang: string, filter?: string) {
  const report = t(lang, 'الحجوزات', 'Bookings');
  await downloadWorkbook(exportFileName('DUCK_Finance_Bookings'), [
    sheet({
      name: report,
      title: [...financeTitle(lang, report), ...filterLine(lang, filter)],
      rows,
      rtl: lang === 'ar',
      totalsLabel: t(lang, 'الإجمالي', 'Total'),
      columns: [
        { header: t(lang, 'رقم الحجز', 'Booking #'), value: (r) => r.bookingNumber },
        { header: t(lang, 'تاريخ الرحلة', 'Trip date'), value: (r) => asDate(r.bookingDate), format: DATE },
        { header: t(lang, 'الوقت', 'Time'), value: (r) => r.bookingTime },
        { header: t(lang, 'الرحلة', 'Trip'), value: (r) => r.tripName },
        { header: t(lang, 'الوجهة', 'Destination'), value: (r) => r.destination },
        { header: t(lang, 'العميل', 'Customer'), value: (r) => r.customerName },
        { header: t(lang, 'الهاتف', 'Phone'), value: (r) => r.customerPhone },
        { header: t(lang, 'مصريون', 'Egyptian pax'), value: (r) => r.egyptianPax, format: INT, total: true },
        { header: t(lang, 'أجانب', 'Foreign pax'), value: (r) => r.foreignerPax, format: INT, total: true },
        { header: t(lang, 'قبل الخصم', 'Subtotal'), value: (r) => r.subtotal, format: MONEY, total: true },
        { header: t(lang, 'الخصم', 'Discount'), value: (r) => r.discountAmount, format: MONEY, total: true },
        { header: t(lang, 'الإجمالي', 'Total'), value: (r) => r.totalAmount, format: MONEY, total: true },
        { header: t(lang, 'المدفوع', 'Paid'), value: (r) => r.depositPaid, format: MONEY, total: true },
        { header: t(lang, 'المتبقي', 'Balance'), value: (r) => r.balanceDue, format: MONEY, total: true },
        { header: t(lang, 'الحالة', 'Status'), value: (r) => r.status },
        { header: t(lang, 'الفاتورة', 'Invoice'), value: (r) => r.invoiceNumber ?? '' },
        { header: t(lang, 'مرجع الموقع', 'Website ref'), value: (r) => r.websiteRef ?? '' },
      ],
    }),
  ]);
}
