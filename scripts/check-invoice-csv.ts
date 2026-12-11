// CSV export (invoices, payments, expenses for a year): exact amounts, Excel-safe cells, Malay labels.
import { expect } from 'bun:test'
const { csvCell, senText, toCsv, invoicesCsv, paymentsCsv, expensesCsv } = await import('../src/lib/invoice-csv.ts')

// Amounts: integer sen -> "1234.50", no RM, no grouping (spreadsheets sum them).
expect([senText(0), senText(5), senText(123456789), senText(-150)]).toEqual(['0.00', '0.05', '1234567.89', '-1.50'])
// Cells: quoted when needed; a leading = + - @ (or tab / CR) cannot run as a formula.
expect(csvCell('Kedai "Ali", Sdn Bhd')).toBe('"Kedai ""Ali"", Sdn Bhd"')
expect(csvCell('baris\nkedua')).toBe('"baris\nkedua"')
expect(csvCell('=HYPERLINK("x")')).toBe(`"\t=HYPERLINK(""x"")"`)
expect(['+60123', '-x', '@a', '\tx'].map(csvCell)).toEqual(['"\t+60123"', '"\t-x"', '"\t@a"', '"\t\tx"'])
expect(csvCell(12)).toBe('12')
// Formula initiators include LF and full-width characters, and an Excel formula cell needs the documented tab prefix.
expect(csvCell('=1+2')).toBe('"\t=1+2"')
expect(csvCell('＝1+2')).toBe('"\t＝1+2"')
expect(csvCell('\n=1+2')).toBe('"\t\n=1+2"')
expect(csvCell('  =1+2')).toBe('"\t  =1+2"')
// A separator inside a field is always quoted, so it cannot start a new cell (OWASP: `,=1+1`): comma, and the
// semicolon / tab that other locales and importers split on.
expect(csvCell('a;=1+1')).toBe('"a;=1+1"')
expect(csvCell('a\t=1+1')).toBe('"a\t=1+1"')
expect(csvCell('a,=1+1')).toBe('"a,=1+1"')
// File: UTF-8 BOM (Excel shows Malay text right), CRLF rows.
expect(toCsv(['A', 'B'], [['1', 'é']])).toBe('﻿A,B\r\n1,é\r\n')

const doc = (x: any) => ({ kind: 'invoice', billing: 'full', status: 'issued', invoiceNo: 'INV-2026-0001', issueDate: '2026-03-01', dueDate: '2026-03-15', client: { name: 'Klien A' }, totalSen: 100000, creditedSen: 0, paidSen: 0, ...x })
const docs = [
    doc({ invoiceNo: 'INV-2026-0002', issueDate: '2026-05-01', totalSen: 50000, creditedSen: 10000, paidSen: 15050 }),
    doc({}),
    doc({ kind: 'quotation', status: 'accepted', invoiceNo: 'QUO-2026-0001', issueDate: '2026-02-01', dueDate: null }),
    doc({ kind: 'credit_note', invoiceNo: 'CN-2026-0001', issueDate: '2026-06-01', totalSen: 10000 }),
    doc({ billing: 'deposit', status: 'void', invoiceNo: 'INV-2026-0003', issueDate: '2026-04-01' }),
    doc({ status: 'draft', invoiceNo: null, issueDate: '2026-07-01' }), // drafts are not documents yet
    doc({ invoiceNo: 'INV-2025-0009', issueDate: '2025-12-31' }), // other year
]
const inv = invoicesCsv(docs as any, 2026).split('\r\n')
expect(inv[0]).toBe('﻿No.,Jenis,Tarikh,Tarikh akhir,Klien,Jumlah (RM),Kredit (RM),Dibayar (RM),Baki (RM),Status')
expect(inv.slice(1, -1)).toEqual([
    'QUO-2026-0001,Sebut harga,2026-02-01,,Klien A,1000.00,,,,Diterima',
    'INV-2026-0001,Invois,2026-03-01,2026-03-15,Klien A,1000.00,0.00,0.00,1000.00,Dikeluarkan',
    'INV-2026-0003,Invois deposit,2026-04-01,2026-03-15,Klien A,1000.00,0.00,0.00,0.00,Batal',
    'INV-2026-0002,Invois,2026-05-01,2026-03-15,Klien A,500.00,100.00,150.50,249.50,Dikeluarkan',
    'CN-2026-0001,Nota kredit,2026-06-01,,Klien A,100.00,,,,Dikeluarkan',
])

const pay = paymentsCsv([
    { id: 1, invoiceId: 1, invoiceNo: 'INV-2026-0001', clientName: 'Klien A', paymentDate: '2026-03-02', receiptNo: 'RCP-2026-0001', amountSen: 15050, method: 'FPX', reference: '-123', status: 'active' },
    { id: 2, invoiceId: 1, invoiceNo: 'INV-2026-0001', clientName: 'Klien A', paymentDate: '2026-03-03', receiptNo: 'RCP-2026-0002', amountSen: 100, method: '', reference: '', status: 'void' },
]).split('\r\n')
expect(pay.slice(0, 3)).toEqual([
    '﻿Tarikh,No. resit,Invois,Klien,Amaun (RM),Kaedah,Rujukan,Status',
    '2026-03-02,RCP-2026-0001,INV-2026-0001,Klien A,150.50,FPX,"\t-123",Aktif',
    '2026-03-03,RCP-2026-0002,INV-2026-0001,Klien A,1.00,,,Batal',
])

const exp = expensesCsv([{ id: 1, expenseDate: '2026-01-05', vendor: 'Unifi', amountSen: 14900, category: 'telecom', notes: 'Bil, Jan', hasPhoto: true }] as any).split('\r\n')
expect(exp.slice(0, 2)).toEqual(['﻿Tarikh,Pembekal,Kategori,Amaun (RM),Nota,Resit', '2026-01-05,Unifi,Internet & telefon,149.00,"Bil, Jan",Ya'])
console.log('invoice CSV export: OK')
