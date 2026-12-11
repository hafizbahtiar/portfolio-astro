// CSV export for the accountant / Borang B: invoices, payments and expenses of one year. Built in the browser from data
// the admin already loads (payments: GET /owner/invoices/payments?year=). Amounts are exact sen as "1234.50".
import type { Invoice } from './invoices'
import { EXPENSE_CATEGORY_LABEL, type Expense } from './expenses'

export type PaymentRow = {
    id: number
    invoiceId: number
    invoiceNo: string | null
    clientName: string
    paymentDate: string
    receiptNo: string | null
    amountSen: number
    method: string
    reference: string
    status: string
}

/** Integer sen -> "1234.50": no RM, no thousands separator, so a spreadsheet can sum the column. */
export const senText = (sen: number) => {
    const abs = Math.abs(sen)
    return `${sen < 0 ? '-' : ''}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Quote cells; prefix formula-like text with a tab inside quotes for Excel. CSV imports vary by spreadsheet. */
export function csvCell(value: string | number | null | undefined) {
    let s = value === null || value === undefined ? '' : String(value)
    if (typeof value === 'string' && (/^[\t\r\n]/.test(s) || /^\s*[=+\-@＝＋－＠]/u.test(s)))
        return `"\t${s.replace(/"/g, '""')}"`
    // Quote any separator an importer may split on (comma, semicolon in other locales, tab), so none starts a new cell.
    return /[",;\t\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** UTF-8 BOM (Excel then reads Malay text right) + CRLF rows. */
export const toCsv = (header: string[], rows: (string | number | null)[][]) =>
    '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'

const STATUS: Record<string, string> = { draft: 'Draf', sent: 'Dihantar', accepted: 'Diterima', rejected: 'Ditolak', issued: 'Dikeluarkan', void: 'Batal' }
const kindText = (d: Pick<Invoice, 'kind' | 'billing'>) =>
    d.kind === 'quotation' ? 'Sebut harga' : d.kind === 'credit_note' ? 'Nota kredit' : d.billing === 'deposit' ? 'Invois deposit' : d.billing === 'balance' ? 'Invois baki' : 'Invois'

/** Every numbered document dated in `year` (drafts are not documents yet), by date then number. */
export function invoicesCsv(docs: Invoice[], year: number) {
    const rows = docs
        .filter((d) => d.status !== 'draft' && d.invoiceNo && d.issueDate?.startsWith(`${year}-`))
        .sort((a, b) => a.issueDate!.localeCompare(b.issueDate!) || a.invoiceNo!.localeCompare(b.invoiceNo!))
        .map((d) => {
            const money = d.kind === 'invoice'
            const balance = d.status === 'void' ? 0 : d.totalSen - d.creditedSen - d.paidSen
            return [
                d.invoiceNo, kindText(d), d.issueDate, d.kind === 'invoice' ? d.dueDate : '', d.client?.name ?? '', senText(d.totalSen),
                money ? senText(d.creditedSen) : '', money ? senText(d.paidSen) : '', money ? senText(balance) : '', STATUS[d.status] ?? d.status,
            ]
        })
    return toCsv(['No.', 'Jenis', 'Tarikh', 'Tarikh akhir', 'Klien', 'Jumlah (RM)', 'Kredit (RM)', 'Dibayar (RM)', 'Baki (RM)', 'Status'], rows)
}

export const paymentsCsv = (rows: PaymentRow[]) =>
    toCsv(
        ['Tarikh', 'No. resit', 'Invois', 'Klien', 'Amaun (RM)', 'Kaedah', 'Rujukan', 'Status'],
        rows.map((p) => [p.paymentDate, p.receiptNo, p.invoiceNo, p.clientName, senText(p.amountSen), p.method, p.reference, p.status === 'void' ? 'Batal' : 'Aktif']),
    )

export const expensesCsv = (items: Expense[]) =>
    toCsv(
        ['Tarikh', 'Pembekal', 'Kategori', 'Amaun (RM)', 'Nota', 'Resit'],
        items.map((e) => [e.expenseDate, e.vendor, EXPENSE_CATEGORY_LABEL[e.category] ?? e.category, senText(e.amountSen), e.notes, e.hasPhoto ? 'Ya' : 'Tidak']),
    )

export function downloadCsv(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
