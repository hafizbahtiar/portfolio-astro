// Invoice pages (list / document / editor): the pure helpers they share. Line order, the editor's input from a saved
// document and its unsaved check, list labels, search and the tab in the URL.
import { expect } from 'bun:test'
const m = await import('../src/lib/invoice-editor.ts')

// Lines: a subitem goes at the end of its own group; ↑ ↓ move within the level, a group carries its subitems.
const line = (id: string, parentId: string | null = null, type: 'charge' | 'group' = 'charge') =>
    ({ id, parentId, type, title: id, description: '', quantityMilli: 1000, unitPriceSen: 100 })
const lines = [line('A', null, 'group'), line('a1', 'A'), line('B')]
expect(m.addChild(lines, line('a2', 'A')).map((l) => l.id)).toEqual(['A', 'a1', 'a2', 'B'])
expect(m.moveLine(lines, 'B', -1).map((l) => l.id)).toEqual(['B', 'A', 'a1'])
expect(m.moveLine(m.addChild(lines, line('a2', 'A')), 'a2', -1).map((l) => l.id)).toEqual(['A', 'a2', 'a1', 'B'])

// A saved document -> the editor's input; unchanged = not dirty, any edit = dirty.
const doc = {
    id: 7, kind: 'invoice', billing: 'full', status: 'issued', invoiceNo: 'INV-2026-0001', version: 2, validUntil: null,
    businessId: 1, clientId: 2, business: { name: 'B', registrationNo: '', address: '', email: '', phone: '', bankName: '', bankAccountName: '', bankAccountNo: '', id: 1, logoKey: null },
    client: { name: 'Klien A', registrationNo: '', address: '', contactPerson: '', email: '', phone: '', notes: '', archived: 0, id: 2 },
    issueDate: '2026-03-01', dueDate: '2026-03-15', notes: '', paymentInstructions: '', discounts: [],
    lines: [line('B'), line('a1', 'A'), line('A', null, 'group')], totalSen: 10000, paidSen: 2500, creditedSen: 1000,
} as any
const input = m.toInput(doc)
expect(input.lines.map((l: any) => l.id)).toEqual(['B', 'A', 'a1'])
expect(input.version).toBe(2)
expect(input.reason).toBe('')
expect(m.isDirty(input, doc)).toBe(false)
expect(m.isDirty({ ...input, notes: 'x' }, doc)).toBe(true)
expect(m.isDirty(m.newDraft('quotation'), null)).toBe(false)

// List labels: number or draft id, status with the payment state of an issued invoice, balance after credit + paid.
expect(m.docLabel(doc)).toBe('INV-2026-0001')
expect(m.docLabel({ ...doc, invoiceNo: null })).toBe('Draf #7')
expect(m.balanceSen(doc)).toBe(6500)
expect(m.balanceSen({ ...doc, kind: 'quotation' })).toBeNull()
expect(m.statusText(doc, '2026-03-10')).toBe('Dikeluarkan · Separa dibayar')
expect(m.statusText(doc, '2026-03-20')).toBe('Dikeluarkan · Lewat')
expect(m.statusText({ ...doc, paidSen: 9000 }, '2026-03-20')).toBe('Dikeluarkan · Dibayar')
expect(m.statusText({ ...doc, paidSen: 0 }, '2026-03-10')).toBe('Dikeluarkan · Belum dibayar')
expect(m.statusText({ ...doc, kind: 'quotation', status: 'sent' }, '2026-03-10')).toBe('Dihantar')

// Editable: not void / decided quotations / an issued credit note.
expect(m.canEdit(doc)).toBe(true)
expect(m.canEdit({ ...doc, status: 'void' })).toBe(false)
expect(m.canEdit({ ...doc, kind: 'quotation', status: 'accepted' })).toBe(false)
expect(m.canEdit({ ...doc, kind: 'credit_note', status: 'issued' })).toBe(false)
expect(m.canEdit({ ...doc, kind: 'credit_note', status: 'draft' })).toBe(true)

// The list's tab lives in ?tab= (so a link can open "Syarikat"); unknown = documents.
expect(m.listTab('?tab=business')).toBe('business')
expect(m.listTab('?tab=nope')).toBe('documents')
expect(m.listTab('')).toBe('documents')
console.log('invoice editor helpers: OK')

// Addresses are multi-line (the PDF keeps the lines); a one-line <input> would merge them on any edit.
const src = (f: string) => Bun.file(`${import.meta.dir}/../src/components/admin/invoices/${f}`).text()
const fields = await src('fields.tsx')
expect(fields).toContain('<textarea')
const editor = await src('InvoiceEditor.tsx')
expect(editor.split('\n').filter((l) => l.includes('label="Alamat"')).every((l) => l.includes('multiline'))).toBe(true)
expect(editor.split('\n').filter((l) => l.includes('label="Alamat"')).length).toBe(2)
const tabs = await src('EntityTabs.tsx')
expect(tabs.match(/multiline=\{k === 'address'\}/g)?.length).toBe(2)
console.log('invoice address fields keep line breaks: OK')

// The preview HTML is the PDF template: its A4 margins are in @page (print only), so the screen copy adds them.
const page = m.previewDoc('<!doctype html><html><head><style>@page{size:A4;margin:17mm 18mm}</style></head><body>x</body></html>')
expect(page).toContain('@media screen{body{padding:17mm 18mm')
expect(page.indexOf('@media screen')).toBeLessThan(page.indexOf('</head>'))
expect(m.previewDoc('<p>no head</p>')).toContain('@media screen')
expect(m.previewDoc('')).toBe('')
console.log('preview keeps the A4 margins: OK')

// Status badge colour for the documents table (the shared AdminBadge variants).
expect(m.statusVariant(doc, '2026-03-10')).toBe('warning') // issued, part paid
expect(m.statusVariant(doc, '2026-03-20')).toBe('danger') // overdue
expect(m.statusVariant({ ...doc, paidSen: 9000 }, '2026-03-20')).toBe('success') // paid after credit
expect(m.statusVariant({ ...doc, paidSen: 0 }, '2026-03-10')).toBe('info')
expect(m.statusVariant({ ...doc, status: 'draft' }, '2026-03-10')).toBe('neutral')
expect(m.statusVariant({ ...doc, status: 'void' }, '2026-03-10')).toBe('danger')
expect(m.statusVariant({ ...doc, kind: 'quotation', status: 'sent' }, '2026-03-10')).toBe('info')
expect(m.statusVariant({ ...doc, kind: 'quotation', status: 'accepted' }, '2026-03-10')).toBe('success')
expect(m.statusVariant({ ...doc, kind: 'quotation', status: 'rejected' }, '2026-03-10')).toBe('danger')
console.log('status badge colours: OK')

// The list page keeps the "Perlu tindakan" alerts (open + Tanya AI) above the documents table.
const listSrc = await Bun.file(`${import.meta.dir}/../src/components/admin/invoices/InvoicesList.tsx`).text()
expect(listSrc).toContain('<ActionPanel')
expect(listSrc).toContain('locale="ms"')
const tableSrc = await Bun.file(`${import.meta.dir}/../src/components/ui/DataTable.tsx`).text()
for (const label of ['Memuatkan…', 'Cari…', 'Halaman sebelumnya', 'Halaman seterusnya']) expect(tableSrc).toContain(label)
expect(tableSrc).toContain('Tiada padanan')
// Every table on the invoice pages speaks Malay, not only the documents list.
for (const file of ['EntityTabs.tsx', 'ExpensesPanel.tsx']) {
    const src = await Bun.file(`${import.meta.dir}/../src/components/admin/invoices/${file}`).text()
    expect(src.match(/<DataTable /g)?.length, file).toBe(src.match(/<DataTable [^>]*locale="ms"/g)?.length)
}
console.log('list keeps Perlu tindakan: OK')

// Title and discounts: carried from a saved document (a saved row's amountSen is not part of the input), counted as
// unsaved changes, blank on a new draft; each percent is of the subtotal, half-up per row; the editor has the fields.
const titled = { ...doc, title: 'Laman web', discounts: [{ label: 'Diskaun khas', type: 'percent', value: 1000, amountSen: 1000 }, { label: '', type: 'fixed', value: 500, amountSen: 500 }] }
const titledInput = m.toInput(titled)
expect(titledInput.title).toBe('Laman web')
expect(titledInput.discounts).toEqual([{ label: 'Diskaun khas', type: 'percent', value: 1000 }, { label: '', type: 'fixed', value: 500 }])
expect(m.isDirty(titledInput, titled)).toBe(false)
expect(m.isDirty({ ...titledInput, title: 'Lain' }, titled)).toBe(true)
expect(m.isDirty({ ...titledInput, discounts: titledInput.discounts.slice(1) }, titled)).toBe(true)
expect(m.isDirty({ ...titledInput, discounts: [{ ...titledInput.discounts[0], label: 'Lain' }, titledInput.discounts[1]] }, titled)).toBe(true)
expect([m.newDraft().title, m.newDraft().discounts]).toEqual(['', []])
expect(m.discountAmounts(333, [{ label: '', type: 'percent', value: 1500 }, { label: '', type: 'percent', value: 1500 }, { label: '', type: 'fixed', value: 7 }])).toEqual([50, 50, 7])
expect(m.discountAmounts(10000, [{ label: '', type: 'percent', value: 1000 }, { label: '', type: 'percent', value: 1000 }])).toEqual([1000, 1000]) // never compounded
const editorSrc = await Bun.file(`${import.meta.dir}/../src/components/admin/invoices/InvoiceEditor.tsx`).text()
expect(editorSrc).toContain('label="Tajuk"')
expect(editorSrc).toContain('label="Label diskaun"')
expect(editorSrc).toContain('+ Diskaun')
console.log('title + discount rows in the editor: OK')
