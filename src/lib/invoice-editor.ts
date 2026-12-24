// Pure helpers shared by the invoice pages (list, document, editor): blank records, line order, the editor's input
// from a saved document and its unsaved check, list labels, search and the list tab in the URL.
import type { Business, Client, Discount, DocKind, Installment, Invoice, InvoiceInput, Line, Product } from './invoices'
import { percentOfSen } from './invoice-money'

export const emptyBusiness: Business = { name: '', registrationNo: '', address: '', email: '', phone: '', bankName: '', bankAccountName: '', bankAccountNo: '' }
export const emptyClient: Client = { name: '', registrationNo: '', address: '', contactPerson: '', email: '', phone: '', notes: '', archived: 0 }
export const emptyProduct: Product = { name: '', description: '', groupId: null, unitPriceSen: 0, archived: 0, children: [] }

export const blankLine = (type: Line['type'] = 'charge', parentId: string | null = null): Line => ({
    id: crypto.randomUUID(),
    parentId,
    type,
    title: '',
    description: '',
    quantityMilli: type === 'charge' ? 1000 : null,
    unitPriceSen: type === 'charge' ? 0 : null,
})
/** Lines in printed order: each top-level line followed by its own subitems (what the PDF shows). */
export const inPrintOrder = (lines: Line[]): Line[] =>
    lines.filter((l) => !l.parentId).flatMap((top) => [top, ...lines.filter((l) => l.parentId === top.id)])
/** A new subitem goes at the end of its own group, so the editor shows it where the PDF prints it. */
export const addChild = (lines: Line[], child: Line): Line[] => {
    const ordered = inPrintOrder(lines)
    let at = ordered.findIndex((l) => l.id === child.parentId) + 1
    while (at < ordered.length && ordered[at].parentId === child.parentId) at++
    return [...ordered.slice(0, at), child, ...ordered.slice(at)]
}
/** Move a line one place up or down among its siblings; a group moves with its subitems. */
export const moveLine = (lines: Line[], id: string, step: -1 | 1): Line[] => {
    const line = lines.find((l) => l.id === id)
    if (!line) return lines
    const swap = (list: Line[]) => {
        const i = list.findIndex((l) => l.id === id),
            j = i + step
        if (i < 0 || j < 0 || j >= list.length) return list
        const next = [...list]
            ;[next[i], next[j]] = [next[j], next[i]]
        return next
    }
    const children = (parentId: string) => lines.filter((l) => l.parentId === parentId)
    const tops = lines.filter((l) => !l.parentId)
    return (line.parentId ? tops : swap(tops)).flatMap((top) => [top, ...(line.parentId === top.id ? swap(children(top.id)) : children(top.id))])
}
export const pickBusiness = (b: Business): Business => ({
    name: b.name, registrationNo: b.registrationNo, address: b.address, email: b.email, phone: b.phone,
    bankName: b.bankName, bankAccountName: b.bankAccountName, bankAccountNo: b.bankAccountNo,
})
export const pickClient = (c: Client): Client => ({
    name: c.name, registrationNo: c.registrationNo, address: c.address, contactPerson: c.contactPerson, email: c.email,
    phone: c.phone, notes: c.notes, archived: c.archived,
})
const pickLine = (l: Line): Line => ({
    id: l.id, parentId: l.parentId, type: l.type, title: l.title, description: l.description, quantityMilli: l.quantityMilli, unitPriceSen: l.unitPriceSen,
})
const pickDiscount = (d: Discount): Discount => ({ label: d.label, type: d.type, value: d.value })
/** Each discount's amount in sen: a percent is always of the subtotal (never compounded), half-up per row - as the server. */
export const discountAmounts = (subtotalSen: number, discounts: Discount[]) =>
    discounts.map((d) => (d.type === 'percent' ? percentOfSen(subtotalSen, d.value) : d.value))
const content = (v: InvoiceInput) =>
    JSON.stringify([v.kind, v.validUntil, v.businessId, v.clientId, v.business, v.client, v.issueDate, v.dueDate, v.title ?? '', v.notes,
    v.paymentInstructions, v.discounts.map(pickDiscount), v.installments ?? null, v.lines.map(pickLine)])

export const newDraft = (kind: DocKind = 'invoice'): InvoiceInput => ({
    kind, validUntil: null, businessId: null, clientId: null, business: emptyBusiness, client: emptyClient, issueDate: null,
    dueDate: null, title: '', notes: '', paymentInstructions: '', discounts: [], installments: null, lines: [], reason: '',
    version: 1, requestKey: crypto.randomUUID(),
})
/** A saved document as the editor's input (also what the preview of a saved document renders). */
export const toInput = (x: Invoice): InvoiceInput => ({
    kind: x.kind, validUntil: x.validUntil, businessId: x.businessId, clientId: x.clientId, business: pickBusiness(x.business),
    client: pickClient(x.client), issueDate: x.issueDate, dueDate: x.dueDate, title: x.title ?? '', notes: x.notes, paymentInstructions: x.paymentInstructions,
    discounts: (x.discounts ?? []).map(pickDiscount), installments: x.installments?.map((p) => ({ amountSen: p.amountSen, dueDate: p.dueDate })) ?? null,
    lines: inPrintOrder(x.lines.map(pickLine)), reason: '', version: x.version,
})
export const MAX_INSTALLMENTS = 12
/** `n` parts of `totalSen` as equal as sen allow (the first parts take the extra sen), due monthly from `firstDue`. */
export function splitInstallments(totalSen: number, n: number, firstDue: string): Installment[] {
    const base = Math.floor(totalSen / n), extra = totalSen - base * n
    return Array.from({ length: n }, (_, i) => {
        // Same day each month, or the month's last day (31 Jan -> 28 Feb), never rolling into the next month.
        const [y, m, day] = firstDue.split('-').map(Number) as [number, number, number]
        const last = new Date(Date.UTC(y, m - 1 + i + 1, 0)).getUTCDate()
        const d = new Date(Date.UTC(y, m - 1 + i, Math.min(day, last)))
        return { amountSen: base + (i < extra ? 1 : 0), dueDate: d.toISOString().slice(0, 10) }
    })
}
/** Unsaved: the form differs from the saved document (or from a blank draft of its kind). */
export const isDirty = (editing: InvoiceInput, saved: Invoice | null) => content(editing) !== content(saved ? toInput(saved) : newDraft(editing.kind))

export const STATUS_LABEL: Record<Invoice['status'], string> = {
    draft: 'Draf', sent: 'Dihantar', accepted: 'Diterima', rejected: 'Ditolak', issued: 'Dikeluarkan', void: 'Dibatalkan',
}
type Doc = Pick<Invoice, 'id' | 'kind' | 'status' | 'invoiceNo' | 'totalSen' | 'paidSen' | 'creditedSen' | 'dueDate'>
export const docLabel = (x: Pick<Invoice, 'id' | 'invoiceNo'>) => x.invoiceNo || `Draf #${x.id}`
/** What an invoice still owes (total - credit notes - payments); null for quotations and credit notes. */
export const balanceSen = (x: Doc) => (x.kind === 'invoice' ? x.totalSen - x.creditedSen - x.paidSen : null)
/** Status for the list: an issued invoice adds its payment state. */
export function statusText(x: Doc, today: string) {
    const label = STATUS_LABEL[x.status] ?? x.status
    if (x.kind !== 'invoice' || x.status !== 'issued') return label
    const due = balanceSen(x)!
    const pay = due <= 0 ? 'Dibayar' : x.dueDate && x.dueDate < today ? 'Lewat' : x.paidSen > 0 ? 'Separa dibayar' : 'Belum dibayar'
    return `${label} · ${pay}`
}
/** The editor can open it: not void, not a decided quotation, a credit note only while a draft. */
export const canEdit = (x: Pick<Invoice, 'kind' | 'status'>) =>
    x.status !== 'void' && x.status !== 'accepted' && x.status !== 'rejected' && (x.kind !== 'credit_note' || x.status === 'draft')
export const LIST_TABS = [
    { id: 'documents', label: 'Dokumen' },
    { id: 'change_requests', label: 'CR' },
    { id: 'summary', label: 'Ringkasan' },
    { id: 'expenses', label: 'Perbelanjaan' },
    { id: 'clients', label: 'Klien' },
    { id: 'catalog', label: 'Katalog' },
    { id: 'business', label: 'Syarikat' },
] as const
export type ListTab = (typeof LIST_TABS)[number]['id']
export const listTab = (search: string): ListTab => {
    const t = new URLSearchParams(search).get('tab')
    return LIST_TABS.some((x) => x.id === t) ? (t as ListTab) : 'documents'
}
/** Page links. */
export const viewUrl = (id: number) => `/admin/invoices/view?id=${id}`
export const editUrl = (id: number) => `/admin/invoices/edit?id=${id}`
export const crUrl = (id?: number) => `/admin/invoices/cr${id ? `?id=${id}` : ''}`
export const newUrl = (kind: 'quotation' | 'invoice') => `/admin/invoices/new?kind=${kind}`

/** The preview is the PDF template's HTML; its A4 margins live in @page (print only), so add them for the screen. */
export const previewDoc = (html: string) => {
    if (!html) return ''
    const style = '<style>@media screen{body{padding:17mm 18mm!important;background:#fff}}</style>'
    return html.includes('</head>') ? html.replace('</head>', `${style}</head>`) : style + html
}

/** AdminBadge colour for a document's status (an issued invoice by its payment state). */
export function statusVariant(x: Doc, today: string): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
    if (x.status === 'void' || x.status === 'rejected') return 'danger'
    if (x.status === 'accepted') return 'success'
    if (x.status !== 'issued' || x.kind !== 'invoice') return x.status === 'draft' ? 'neutral' : 'info'
    const due = balanceSen(x)!
    return due <= 0 ? 'success' : x.dueDate && x.dueDate < today ? 'danger' : x.paidSen > 0 ? 'warning' : 'info'
}
