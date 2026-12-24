import { ApiClient } from './api-client'
import { API_BASE_URL } from './config'
import { entityRetry, financialRetry } from './invoice-entity-retry'
import { draftIdentity, draftLinesForKey } from './invoice-draft-retry'
import type { Expense, ExpenseList, ExpensePayload } from './expenses'
import type { PaymentRow } from './invoice-csv'

export type Business = {
    id?: number
    logoKey?: string | null
    name: string
    registrationNo: string
    address: string
    email: string
    phone: string
    bankName: string
    bankAccountName: string
    bankAccountNo: string
}
export type Client = {
    id?: number
    name: string
    registrationNo: string
    address: string
    contactPerson: string
    email: string
    phone: string
    notes: string
    archived: number
}
export type Line = {
    id: string
    parentId: string | null
    type: 'group' | 'charge' | 'note'
    title: string
    description: string
    quantityMilli: number | null
    unitPriceSen: number | null
    sortOrder?: number
    invoiceId?: number
}
export type CatalogLine = {
    id?: number
    title: string
    description: string
    type: 'charge' | 'note'
    quantityMilli: number
    unitPriceSen: number
    sortOrder?: number
    productId?: number
}
export type Group = { id: number; name: string; archived: number }
export type Product = {
    id?: number
    groupId: number | null
    name: string
    description: string
    unitPriceSen: number
    archived: number
    children: CatalogLine[]
}
export type Payment = {
    id: number
    requestKey: string | null
    amountSen: number
    balanceAfterSen: number | null
    paymentDate: string
    method: string
    reference: string
    notes: string
    status: string
    voidReason: string | null
    receiptNo: string | null
}
/** The "what now" card the API computes for each document (hono-workers services/invoice-flow.ts). */
export type NextStep = {
    tone: 'info' | 'action' | 'warn' | 'done'
    title: string
    message: string
    action?: 'send' | 'decide' | 'deposit' | 'issue' | 'balance' | 'remind' | 'receipt' | 'installment'
}
export type DocKind = 'quotation' | 'invoice' | 'credit_note'
export type Billing = 'full' | 'deposit' | 'balance'
export type FamilyMember = { id: number; kind: DocKind; billing: Billing; status: string; invoiceNo: string | null; installmentNo?: number | null; installmentOf?: number | null }
/** One part of a quotation's instalment plan. */
export type Installment = { amountSen: number; dueDate: string }
export type Invoice = {
    id: number
    recovered?: boolean
    templateVersion: number
    kind: DocKind
    billing: Billing
    quotationId: number | null
    invoiceNo: string | null
    status: 'draft' | 'sent' | 'accepted' | 'rejected' | 'issued' | 'void'
    validUntil: string | null
    decisionNote: string | null
    depositCreditSen: number
    credits: string | null
    /** A quotation's instalment plan (parts add up to its total). */
    installments: Installment[] | null
    /** An instalment invoice: part n of N. */
    installmentNo: number | null
    installmentOf: number | null
    nextStep: NextStep
    family: FamilyMember[]
    issueDate: string | null
    dueDate: string | null
    businessId: number | null
    clientId: number | null
    business: Business
    client: Client
    /** Optional subject line printed under the client. */
    title: string
    notes: string
    paymentInstructions: string
    /** Up to 5 rows, each with the amount the server worked out (every percent of the subtotal). */
    discounts: (Discount & { amountSen: number })[]
    subtotalSen: number
    discountSen: number
    totalSen: number
    paidSen: number
    /** Issued credit notes against this invoice. */
    creditedSen: number
    creditedInvoiceId: number | null
    /** A credit note's invoice. */
    creditedInvoice: { id: number; invoiceNo: string | null } | null
    /** An invoice's credit notes (getInvoice only). */
    creditNotes?: { id: number; invoiceNo: string | null; status: string; totalSen: number }[]
    version: number
    lines: Line[]
    payments: Payment[]
    history: { version: number; reason: string; createdAt: string }[]
}
export type InvoiceInput = Pick<
    Invoice,
    | 'kind'
    | 'validUntil'
    | 'businessId'
    | 'clientId'
    | 'business'
    | 'client'
    | 'issueDate'
    | 'dueDate'
    | 'title'
    | 'notes'
    | 'paymentInstructions'
    | 'lines'
    | 'version'
> & { discounts: Discount[]; installments: Installment[] | null; reason: string; requestKey?: string }
/** One discount row: label (empty prints "Diskaun"), fixed sen or percent basis points. */
export type Discount = { label: string; type: 'fixed' | 'percent'; value: number }
export const MAX_DISCOUNTS = 5
export type InvoiceList = {
    businesses: Business[]
    clients: Client[]
    groups: Group[]
    products: Product[]
    invoices: Invoice[]
}
export type MonthSummary = { month: string; quotedSen: number; quotations: number; invoicedSen: number; invoices: number; creditedSen: number; receivedSen: number; expensesSen: number; profitSen: number }
export type BillingSummary = {
    year: number
    months: MonthSummary[]
    total: { quotedSen: number; invoicedSen: number; creditedSen: number; receivedSen: number; expensesSen: number; profitSen: number }
    outstanding: { balanceSen: number; invoices: number; overdueSen: number }
}

/** Change requests (dokumen CR): hono-workers services/change-requests.ts. */
export type CrPriority = 'high' | 'medium' | 'low'
export type CrDecision = 'pending' | 'approved' | 'rejected' | 'deferred'
export type ChangeRequestItemInput = {
    title: string
    priority: CrPriority
    currentState: string
    proposed: string
    justification: string
    acceptance: string
    risks: string
    duration: string
    priceSen: number
    offerSen: number | null
}
export type ChangeRequestItem = ChangeRequestItemInput & { id: number; decision: CrDecision; decisionNote: string }
export type ChangeRequestInput = {
    businessId: number
    clientId: number
    title: string
    reference: string
    purpose: string
    terms: string
    items: ChangeRequestItemInput[]
    version?: number
}
export type ChangeRequest = Omit<ChangeRequestInput, 'items'> & {
    id: number
    crNo: string | null
    status: 'draft' | 'sent'
    issueDate: string | null
    version: number
    business: Record<string, string>
    client: Record<string, string>
    items: ChangeRequestItem[]
    quotation: { id: number; invoiceNo: string | null; status: string } | null
    priceSen: number
    offerSen: number
}
export type ChangeRequestRow = {
    id: number
    crNo: string | null
    status: 'draft' | 'sent'
    title: string
    client: string
    issueDate: string | null
    items: number
    approved: number
    priceSen: number
    offerSen: number
    quotationNo: string | null
}

class InvoicesService extends ApiClient {
    constructor() {
        super(API_BASE_URL)
    }
    list() {
        return this.get<InvoiceList>('owner/invoices')
    }
    summary(year: number) {
        return this.get<BillingSummary>(`owner/invoices/summary?year=${year}`)
    }
    /** Every payment of a year (void too) for the CSV export. */
    paymentsForYear(year: number) {
        return this.get<PaymentRow[]>(`owner/invoices/payments?year=${year}`)
    }
    one(id: number) {
        return this.get<Invoice>(`owner/invoices/records/${id}`)
    }
    /** `id` of a saved invoice: the server adds its number, template, status and payments, as on its PDF. */
    preview(invoice: InvoiceInput, id?: number) {
        return this.post<{ html: string }>('owner/invoices/preview', { invoice, id })
    }
    saveInvoice(data: InvoiceInput, id?: number, acknowledgedDraftId = 0) {
        return id
            ? this.put<Invoice>(`owner/invoices/records/${id}`, data)
            : financialRetry('records', draftIdentity(data), async (requestKey) => {
                const lines = await draftLinesForKey(data.lines, requestKey)
                const invoice = await this.post<Invoice & { replayed?: boolean }>('owner/invoices/records', { ...data, lines, requestKey, acknowledgedDraftId })
                // Only the server knows whether it made the draft now or returned the one saved under this key earlier.
                if (!invoice) return null
                const { replayed, ...doc } = invoice
                return { ...doc, recovered: replayed === true }
            })
    }
    issue(id: number, issueDate: string, invoiceNo?: string) {
        return this.post<Invoice>(`owner/invoices/records/${id}/issue`, {
            issueDate,
            ...(invoiceNo ? { invoiceNo } : {}),
        })
    }
    /** Quotation: number it QUO-… and fix its validity (default 30 days). */
    send(id: number, issueDate: string, validUntil?: string) {
        return this.post<Invoice>(`owner/invoices/records/${id}/send`, { issueDate, ...(validUntil ? { validUntil } : {}) })
    }
    decide(id: number, decision: 'accepted' | 'rejected', note?: string) {
        return this.post<Invoice>(`owner/invoices/records/${id}/decision`, { decision, ...(note ? { note } : {}) })
    }
    /** "Salin": a new draft of the same kind; the key makes a retry return the same draft. */
    duplicate(id: number, requestKey: string, acknowledgedDraftId = 0) {
        return this.post<Invoice>(`owner/invoices/records/${id}/duplicate`, { requestKey, acknowledgedDraftId })
    }
    /** Draft credit note (nota kredit) reducing an issued invoice's unpaid balance; amount is RM text. */
    creditNote(id: number, amount: string, reason: string, requestKey: string, acknowledgedDraftId = 0) {
        return this.post<Invoice>(`owner/invoices/records/${id}/credit-notes`, { amount, reason, requestKey, acknowledgedDraftId })
    }
    /** Draft invoice from an accepted quotation; deposit takes the typed percent or RM text. */
    invoiceFrom(
        id: number,
        body: ({ billing: 'deposit'; percent?: string; amount?: string } | { billing: 'balance' | 'full' | 'installment' }) & { requestKey?: string; acknowledgedDraftId?: number },
    ) {
        return this.post<Invoice>(`owner/invoices/records/${id}/invoices`, body)
    }
    pay(
        id: number,
        data: {
            amountSen: number
            paymentDate: string
            method: string
            reference: string
            notes: string
            requestKey: string
            allowDuplicate?: boolean
        },
    ) {
        return this.post<Invoice>(`owner/invoices/records/${id}/payments`, data)
    }
    voidPayment(id: number, paymentId: number, reason: string) {
        return this.post<Invoice>(`owner/invoices/records/${id}/payments/${paymentId}/void`, { reason })
    }
    voidInvoice(id: number, reason: string) {
        return this.post<Invoice>(`owner/invoices/records/${id}/void`, { reason })
    }
    remove(id: number) {
        return this.delete(`owner/invoices/records/${id}`)
    }
    saveEntity(path: string, data: Record<string, unknown>, id?: number) {
        return id ? this.put(`owner/invoices/${path}/${id}`, data)
            : entityRetry(path, data, (requestKey) => this.post(`owner/invoices/${path}`, { ...data, requestKey }))
    }
    private async logoRequest(id: number, options: RequestInit = {}) {
        const url = `${this.baseUrl}/owner/invoices/businesses/${id}/logo`
        const send = () => fetch(url, { ...options, credentials: 'include', cache: 'no-store' })
        let response = await send()
        if (response.status === 401 && (await this.refreshAccessToken())) response = await send()
        return response
    }
    async logo(id: number) {
        const response = await this.logoRequest(id)
        return response.ok ? response.blob() : null
    }
    async uploadLogo(id: number, file: File) {
        const body = new FormData()
        body.set('file', file)
        const response = await this.logoRequest(id, { method: 'POST', body })
        if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || 'Logo tidak dapat dimuat naik')
        return ((await response.json()) as { data: { logoKey: string } }).data.logoKey
    }
    async removeLogo(id: number) {
        const response = await this.logoRequest(id, { method: 'DELETE' })
        if (!response.ok) throw Error('Logo tidak dapat dibuang')
    }
    expenses(year: number, month?: number, category?: string) {
        const q = new URLSearchParams({ year: String(year), ...(month ? { month: String(month) } : {}), ...(category ? { category } : {}) })
        return this.get<ExpenseList>(`owner/invoices/expenses?${q}`)
    }
    /** New expense: the retry key survives a lost response (same form = same key); an edit needs none. */
    saveExpense(data: ExpensePayload, id?: number, version?: number) {
        const { allowDuplicate: _allowDuplicate, ...identity } = data
        return id ? this.put<Expense>(`owner/invoices/expenses/${id}`, { ...data, version })
            : entityRetry('expenses', identity, (requestKey) => this.post<Expense>('owner/invoices/expenses', { ...data, requestKey }))
    }
    deleteExpense(id: number, version: number) {
        return this.delete<null>(`owner/invoices/expenses/${id}?version=${version}`)
    }
    private async ownerFetch(path: string, options: RequestInit = {}) {
        const send = () => fetch(`${this.baseUrl}/owner/invoices/${path}`, { ...options, credentials: 'include', cache: 'no-store' })
        let response = await send()
        if (response.status === 401 && (await this.refreshAccessToken())) response = await send()
        return response
    }
    /** A receipt photo: stored pending on the server until an expense save links it (48 h otherwise). */
    async uploadExpensePhoto(file: File) {
        const body = new FormData()
        body.set('file', file)
        const response = await this.ownerFetch('expenses/photos', { method: 'POST', body })
        if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || 'Gambar tidak dapat dimuat naik')
        return ((await response.json()) as { data: { photoId: string } }).data.photoId
    }
    async expensePhoto(id: number) {
        const response = await this.ownerFetch(`expenses/${id}/photo`)
        return response.ok ? response.blob() : null
    }
    private async download(path: string, name: string) {
        const url = `${this.baseUrl}/owner/invoices/${path}`
        let response = await fetch(url, { credentials: 'include', cache: 'no-store' })
        if (response.status === 401 && (await this.refreshAccessToken()))
            response = await fetch(url, { credentials: 'include', cache: 'no-store' })
        if (!response.ok) throw new Error('PDF tidak dapat dijana. Sila cuba lagi.')
        const urlObject = URL.createObjectURL(await response.blob())
        const a = document.createElement('a')
        a.href = urlObject
        a.download = name
        a.click()
        setTimeout(() => URL.revokeObjectURL(urlObject), 10000)
    }
    pdf(id: number, version?: number, invoiceNo?: string | null) {
        return this.download(
            `records/${id}/pdf${version ? `?version=${version}` : ''}`,
            `${invoiceNo || `draft-${id}`}${version ? `-v${version}` : ''}.pdf`,
        )
    }
    changeRequests() {
        return this.get<ChangeRequestRow[]>('owner/invoices/change-requests')
    }
    changeRequest(id: number) {
        return this.get<ChangeRequest>(`owner/invoices/change-requests/${id}`)
    }
    // shortcut: a new CR has no retry key; a lost response then a second Simpan makes a second draft (delete it). Add a key like saveInvoice if that happens.
    saveChangeRequest(data: ChangeRequestInput, id?: number) {
        return id ? this.put<ChangeRequest>(`owner/invoices/change-requests/${id}`, data) : this.post<ChangeRequest>('owner/invoices/change-requests', data)
    }
    deleteChangeRequest(id: number) {
        return this.delete(`owner/invoices/change-requests/${id}`)
    }
    sendChangeRequest(id: number, issueDate: string) {
        return this.post<ChangeRequest>(`owner/invoices/change-requests/${id}/send`, { issueDate })
    }
    decideChangeRequest(id: number, decisions: { itemId: number; decision: CrDecision; note: string }[]) {
        return this.post<ChangeRequest>(`owner/invoices/change-requests/${id}/decisions`, { decisions })
    }
    quotationFromChangeRequest(id: number) {
        return this.post<Invoice>(`owner/invoices/change-requests/${id}/quotation`, {})
    }
    changeRequestPdf(id: number, crNo: string | null) {
        return this.download(`change-requests/${id}/pdf`, `${crNo || `cr-draft-${id}`}.pdf`)
    }
    receipt(id: number, paymentId: number, receiptNo: string) {
        return this.download(`records/${id}/payments/${paymentId}/receipt`, `${receiptNo}.pdf`)
    }
}
export const invoicesService = new InvoicesService()
