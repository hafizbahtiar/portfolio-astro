import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '../../ui/DataTable'
import { Select } from '../../ui/Select'
import { todayMY } from '../../../lib/date-my'
import { rm } from '../../../lib/money'
import { decimalToUnits, lineAmountSen, percentOfSen, canonicalDecimal } from '../../../lib/invoice-money'
import { Field, Text, field } from './fields'
import { ExpensesPanel } from './ExpensesPanel'
import { downloadCsv, expensesCsv, invoicesCsv, paymentsCsv } from '../../../lib/invoice-csv'
import { financialRetry, afterConfirmedWrite, submitPayment, madeEarlierNotice } from '../../../lib/invoice-entity-retry'
import { confirmPossibleDraft } from '../../../lib/invoice-draft-retry'
import { singleFlight } from '../../../lib/invoice-single-flight'
import { confirmDialog, showToast } from '../../../lib/admin-ui'
import { setupFormGuard } from '../../../lib/form-guard'
import { aiSettingsService, type Feature } from '../../../lib/ai-settings'
import { FeaturesCard } from '../FeatureSwitches'
import { ActionPanel, FlowGuide, NextStepCard, NextStepChip, StatusGuide, SummaryCard, askText, flowStage, kindLabel } from './FlowCards'
import { AiChat } from '../ai-chat/AiChat'
import {
    invoicesService as api,
    type Business,
    type Client,
    type DocKind,
    type Group,
    type Invoice,
    type InvoiceInput,
    type InvoiceList,
    type Line,
    type Product,
    type BillingSummary,
} from '../../../lib/invoices'

const emptyBusiness: Business = {
    name: '',
    registrationNo: '',
    address: '',
    email: '',
    phone: '',
    bankName: '',
    bankAccountName: '',
    bankAccountNo: '',
}
const emptyClient: Client = {
    name: '',
    registrationNo: '',
    address: '',
    contactPerson: '',
    email: '',
    phone: '',
    notes: '',
    archived: 0,
}
const emptyProduct: Product = { name: '', description: '', groupId: null, unitPriceSen: 0, archived: 0, children: [] }
const blankLine = (type: Line['type'] = 'charge', parentId: string | null = null): Line => ({
    id: crypto.randomUUID(),
    parentId,
    type,
    title: '',
    description: '',
    quantityMilli: type === 'charge' ? 1000 : null,
    unitPriceSen: type === 'charge' ? 0 : null,
})
/** Lines in printed order: each top-level line followed by its own subitems (what the PDF shows). */
const inPrintOrder = (lines: Line[]): Line[] =>
    lines.filter((l) => !l.parentId).flatMap((top) => [top, ...lines.filter((l) => l.parentId === top.id)])
/** A new subitem goes at the end of its own group, so the editor shows it where the PDF prints it. */
const addChild = (lines: Line[], child: Line): Line[] => {
    const ordered = inPrintOrder(lines)
    let at = ordered.findIndex((l) => l.id === child.parentId) + 1
    while (at < ordered.length && ordered[at].parentId === child.parentId) at++
    return [...ordered.slice(0, at), child, ...ordered.slice(at)]
}
/** Move a line one place up or down among its siblings; a group moves with its subitems. */
const moveLine = (lines: Line[], id: string, step: -1 | 1): Line[] => {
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
    return (line.parentId ? tops : swap(tops)).flatMap((top) => [
        top,
        ...(line.parentId === top.id ? swap(children(top.id)) : children(top.id)),
    ])
}
const pickBusiness = (b: Business): Business => ({
    name: b.name,
    registrationNo: b.registrationNo,
    address: b.address,
    email: b.email,
    phone: b.phone,
    bankName: b.bankName,
    bankAccountName: b.bankAccountName,
    bankAccountNo: b.bankAccountNo,
})
const pickClient = (c: Client): Client => ({
    name: c.name,
    registrationNo: c.registrationNo,
    address: c.address,
    contactPerson: c.contactPerson,
    email: c.email,
    phone: c.phone,
    notes: c.notes,
    archived: c.archived,
})
const pickLine = (l: Line): Line => ({
    id: l.id,
    parentId: l.parentId,
    type: l.type,
    title: l.title,
    description: l.description,
    quantityMilli: l.quantityMilli,
    unitPriceSen: l.unitPriceSen,
})
const invoiceContent = (value: InvoiceInput) =>
    JSON.stringify([
        value.kind,
        value.validUntil,
        value.businessId,
        value.clientId,
        value.business,
        value.client,
        value.issueDate,
        value.dueDate,
        value.notes,
        value.paymentInstructions,
        value.discountType,
        value.discountValue,
        value.lines.map(pickLine),
    ])
const newDraft = (kind: DocKind = 'invoice'): InvoiceInput => ({
    kind,
    validUntil: null,
    businessId: null,
    clientId: null,
    business: emptyBusiness,
    client: emptyClient,
    issueDate: null,
    dueDate: null,
    notes: '',
    paymentInstructions: '',
    discountType: 'fixed',
    discountValue: 0,
    lines: [],
    reason: '',
    version: 1,
    requestKey: crypto.randomUUID(),
})
function Action({ children, onClick }: { children: ReactNode; onClick: () => void }) {
    return (
        <button type="button" className="admin-btn admin-btn-secondary" onClick={onClick}>
            {children}
        </button>
    )
}
const parseRM = (v: string) => decimalToUnits(v, 2)
const requireDecimal = (v: string) => {
    const value = canonicalDecimal(v.trim())
    if (value === null) throw Error('Masukkan amaun yang sah.')
    return value
}
const STATUS_LABEL: Record<Invoice['status'], string> = {
    draft: 'Draf',
    sent: 'Dihantar',
    accepted: 'Diterima',
    rejected: 'Ditolak',
    issued: 'Dikeluarkan',
    void: 'Dibatalkan',
}

/** The owner switch that lets the AI chat use invoice tools (backend `invoice_ai_tools`, default off). */
function InvoiceAiSwitch() {
    const [features, setFeatures] = useState<Feature[] | null>(null)
    useEffect(() => {
        aiSettingsService
            .features()
            .then((all) => setFeatures(all.filter((f) => f.group === 'invoices')))
            .catch(() => setFeatures([]))
    }, [])
    if (!features?.length) return null
    return (
        <FeaturesCard
            title="AI chat"
            features={features}
            onSaved={(next) => setFeatures((all) => (all ?? []).map((f) => (f.code === next.code ? next : f)))}
        />
    )
}

export function InvoicesManager() {
    const [data, setData] = useState<InvoiceList | null>(null),
        [tab, setTab] = useState<'invoices' | 'clients' | 'catalog' | 'business' | 'expenses'>('invoices'),
        [expenseDirty, setExpenseDirty] = useState(false),
        [error, setError] = useState('')
    const [editing, setEditing] = useState<InvoiceInput | null>(null),
        [current, setCurrent] = useState<Invoice | null>(null),
        [client, setClient] = useState<Client | null>(null),
        [business, setBusiness] = useState<Business | null>(null),
        [product, setProduct] = useState<Product | null>(null),
        [groupName, setGroupName] = useState('')
    const [preview, setPreview] = useState('')
    const [logoUrl, setLogoUrl] = useState('')
    useEffect(() => {
        let active = true, objectUrl = ''
        setLogoUrl('')
        if (business?.id && business.logoKey) api.logo(business.id).then((blob) => {
            if (blob && active) {
                objectUrl = URL.createObjectURL(blob)
                setLogoUrl(objectUrl)
            }
        }).catch(() => { })
        return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
    }, [business?.id, business?.logoKey])
    const confirmDraft = (id: number) => confirmDialog({ title: 'Draf mungkin sudah ada', message: `Draf #${id} sudah ada. Semak senarai draf jika ini cubaan semula. Buat draf tambahan juga?`, confirmText: 'Buat draf tambahan', cancelText: 'Batal' })
    const invoiceFrom = (id: number, body: Parameters<typeof api.invoiceFrom>[1] | 'copy' | { amount: string; reason: string }) =>
        confirmPossibleDraft((acknowledgedDraftId) => financialRetry(`invoice-action:${id}`, body, (requestKey) =>
            body === 'copy' ? api.duplicate(id, requestKey, acknowledgedDraftId)
                : 'reason' in body ? api.creditNote(id, body.amount, body.reason, requestKey, acknowledgedDraftId)
                    : api.invoiceFrom(id, { ...body, requestKey, acknowledgedDraftId })), confirmDraft)
    const guardForm = useRef<HTMLFormElement>(null)
    const guard = useRef<ReturnType<typeof setupFormGuard> | null>(null)
    const [busy, setBusy] = useState(false),
        [payment, setPayment] = useState({ amount: '', date: todayMY(), method: '', reference: '', notes: '' }),
        [issueDate, setIssueDate] = useState(todayMY()),
        [manualNo, setManualNo] = useState(''),
        [listKind, setListKind] = useState<'all' | DocKind>('all'),
        [aiOpen, setAiOpen] = useState(() => localStorage.getItem('invoice-ai-open') === '1'),
        [prefill, setPrefill] = useState<{ text: string; nonce: number } | undefined>(undefined),
        [summaryYear, setSummaryYear] = useState(() => new Date().getFullYear()),
        [summary, setSummary] = useState<BillingSummary | null | 'error'>(null),
        [validUntil, setValidUntil] = useState(''),
        [decisionNote, setDecisionNote] = useState(''),
        [deposit, setDeposit] = useState<{ mode: 'percent' | 'amount'; value: string }>({ mode: 'percent', value: '50' }),
        [crediting, setCrediting] = useState<{ amount: string; reason: string } | null>(null),
        [voiding, setVoiding] = useState<
            { kind: 'invoice'; reason: string } | { kind: 'payment'; paymentId: number; reason: string } | null
        >(null)
    useEffect(() => {
        setPreview('')
    }, [editing])
    const reload = async () => {
        const result = await api.list()
        if (result) setData(result)
    }
    useEffect(() => {
        reload().catch((e) => setError(e.message))
    }, [])
    // The summary follows the list: a payment or an issue reloads the list, so it reloads this too.
    useEffect(() => {
        let live = true
        setSummary(null)
        api.summary(summaryYear)
            .then((x) => live && setSummary(x ?? 'error'))
            .catch(() => live && setSummary('error'))
        return () => {
            live = false
        }
    }, [summaryYear, data])
    const runOnce = useRef(singleFlight(async (fn: () => Promise<unknown>, msg: string) => {
        setBusy(true)
        setError('')
        try {
            await fn()
            await afterConfirmedWrite(msg, reload)
            showToast({ type: 'success', title: msg })
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Operasi gagal')
        } finally {
            setBusy(false)
        }
    })).current
    const run = (fn: () => Promise<unknown>, msg = 'Disimpan') => runOnce(fn, msg)
    const loadInvoice = async (id: number) => {
        const x = await api.one(id)
        if (!x) throw Error('Invoice tidak ditemui')
        setVoiding(null)
        setCurrent(x)
        setIssueDate(x.issueDate || todayMY())
        setValidUntil(x.validUntil || '')
        setDecisionNote('')
        setEditing({
            kind: x.kind,
            validUntil: x.validUntil,
            businessId: x.businessId,
            clientId: x.clientId,
            business: pickBusiness(x.business),
            client: pickClient(x.client),
            issueDate: x.issueDate,
            dueDate: x.dueDate,
            notes: x.notes,
            paymentInstructions: x.paymentInstructions,
            discountType: x.discountType,
            discountValue: x.discountValue,
            lines: inPrintOrder(x.lines.map(pickLine)),
            reason: '',
            version: x.version,
        })
    }
    const open = (id: number) => run(() => loadInvoice(id), 'Invoice dibuka')
    const showAi = (next: boolean) => {
        setAiOpen(next)
        localStorage.setItem('invoice-ai-open', next ? '1' : '0')
    }
    /** "Tanya AI": open the assistant with a question about this document (no client details in it). */
    const ask = (doc: Invoice) => {
        showAi(true)
        setPrefill({ text: askText(doc), nonce: Date.now() })
    }
    const save = () =>
        run(async () => {
            if (!editing) return
            // The API refuses an issued edit without a reason; say so before the request.
            if ((current?.status === 'issued' || current?.status === 'sent') && !editing.reason.trim())
                throw Error('Nyatakan sebab perubahan untuk dokumen yang telah dihantar kepada klien.')
            const x = current ? await api.saveInvoice(editing, current.id) : await confirmPossibleDraft(
                (ack) => api.saveInvoice(editing, undefined, ack),
                confirmDraft,
            )
            if (!x) throw Error('Gagal menyimpan')
            await afterConfirmedWrite(current ? 'Perubahan sudah disimpan' : 'Draf sudah disimpan', () => loadInvoice(x.id))
            if (x.recovered) throw Error('Permintaan draf terdahulu telah diselesaikan; tiada draf tambahan dibuat. Untuk draf baharu, buat semula dari senarai.')
        }, editing?.kind === 'quotation' ? 'Sebut harga disimpan' : 'Invoice disimpan')
    /** Open a document made by an action (e.g. the deposit invoice from a quotation). */
    const openMade = async (x: (Invoice & { replayed?: boolean }) | null | undefined) => {
        if (!x) throw Error('Gagal')
        await afterConfirmedWrite('Draf sudah dibuat', () => loadInvoice(x.id))
        const earlier = madeEarlierNotice(x)
        if (earlier) throw Error(earlier)
    }
    const updateLine = (id: string, patch: Partial<Line>) =>
        setEditing((e) => (e ? { ...e, lines: e.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) } : e))
    const columns: ColumnDef<Invoice>[] = useMemo(
        () => [
            {
                id: 'number',
                header: 'No.',
                accessorFn: (r) => r.invoiceNo || `Draft #${r.id}`,
                cell: ({ row }) => (
                    <button
                        className="font-semibold text-sky-700 dark:text-sky-300"
                        onClick={() => open(row.original.id)}
                    >
                        {row.original.invoiceNo || `Draft #${row.original.id}`}
                    </button>
                ),
            },
            { id: 'kind', header: 'Jenis', accessorFn: (r) => kindLabel(r) },
            { id: 'client', header: 'Client', accessorFn: (r) => r.client?.name || '-' },
            { id: 'status', header: 'Status', accessorFn: (r) => STATUS_LABEL[r.status] ?? r.status },
            {
                id: 'next',
                header: 'Langkah seterusnya',
                accessorFn: (r) => r.nextStep?.title ?? '',
                cell: ({ row }) => (row.original.nextStep ? <NextStepChip step={row.original.nextStep} /> : '-'),
            },
            {
                id: 'paymentStatus',
                header: 'Bayaran',
                accessorFn: (r) =>
                    r.status !== 'issued' || r.kind !== 'invoice'
                        ? '-'
                        : r.totalSen <= r.paidSen + r.creditedSen
                            ? 'Paid'
                            : r.dueDate && r.dueDate < todayMY()
                                ? 'Overdue'
                                : r.paidSen > 0
                                    ? 'Partial'
                                    : 'Unpaid',
            },
            {
                id: 'total',
                header: 'Jumlah',
                accessorFn: (r) => r.totalSen,
                cell: ({ row }) => rm(row.original.totalSen),
            },
            {
                id: 'balance',
                header: 'Baki',
                accessorFn: (r) => (r.kind === 'invoice' ? r.totalSen - r.creditedSen - r.paidSen : 0),
                cell: ({ row }) =>
                    row.original.kind === 'invoice' ? rm(row.original.totalSen - row.original.creditedSen - row.original.paidSen) : '-',
            },
        ],
        [],
    )
    const addProduct = (p: Product) => {
        if (!editing) return
        const id = crypto.randomUUID()
        const line: Line = {
            id,
            parentId: null,
            type: p.children.length ? 'group' : 'charge',
            title: p.name,
            description: p.description,
            quantityMilli: p.children.length ? null : 1000,
            unitPriceSen: p.children.length ? null : p.unitPriceSen,
        }
        const children = p.children.map(
            (x) =>
                ({
                    id: crypto.randomUUID(),
                    parentId: id,
                    type: x.type,
                    title: x.title,
                    description: x.description,
                    quantityMilli: x.type === 'charge' ? x.quantityMilli : null,
                    unitPriceSen: x.type === 'charge' ? x.unitPriceSen : null,
                }) as Line,
        )
        setEditing({ ...editing, lines: [...inPrintOrder(editing.lines), line, ...children] })
    }
    const subtotal =
        editing?.lines.reduce(
            (n, l) =>
                n + (l.type === 'charge' ? lineAmountSen(l.quantityMilli || 0, l.unitPriceSen || 0) : 0),
            0,
        ) || 0
    const discount =
        editing?.discountType === 'percent'
            ? percentOfSen(subtotal, editing.discountValue)
            : editing?.discountValue || 0
    const dirty =
        !!editing &&
        invoiceContent(editing) !==
        invoiceContent(
            current
                ? {
                    kind: current.kind,
                    validUntil: current.validUntil,
                    businessId: current.businessId,
                    clientId: current.clientId,
                    business: pickBusiness(current.business),
                    client: pickClient(current.client),
                    issueDate: current.issueDate,
                    dueDate: current.dueDate,
                    notes: current.notes,
                    paymentInstructions: current.paymentInstructions,
                    discountType: current.discountType,
                    discountValue: current.discountValue,
                    lines: inPrintOrder(current.lines.map(pickLine)),
                    version: current.version,
                    reason: '',
                }
                : newDraft(editing.kind),
        )
    // Client / business / product forms: unsaved when they differ from what was opened (keyed by record id).
    const bases = useRef<Record<string, { id?: number; json: string }>>({})
    const formDirty = (key: string, value: { id?: number } | null) => {
        if (!value) {
            delete bases.current[key]
            return false
        }
        const base = bases.current[key]
        if (!base || base.id !== value.id) {
            bases.current[key] = { id: value.id, json: JSON.stringify(value) }
            return false
        }
        return base.json !== JSON.stringify(value)
    }
    const entityDirty = [formDirty('client', client), formDirty('business', business ? { id: business.id, ...pickBusiness(business) } : null), formDirty('product', product)].some(Boolean)
    const unsaved = dirty || entityDirty || expenseDirty
    const loaded = !!data
    useEffect(() => {
        if (!loaded || !guardForm.current) return
        const active = setupFormGuard(guardForm.current)
        guard.current = active
        return () => {
            active.cleanup()
            guard.current = null
        }
    }, [loaded])
    useEffect(() => {
        if (!guard.current || !guardForm.current) return
        if (unsaved) guardForm.current.dispatchEvent(new Event('input', { bubbles: true }))
        else guard.current.updateInitialState()
    }, [unsaved, loaded])
    const mayLeave = () =>
        !unsaved
            ? Promise.resolve(true)
            : confirmDialog({
                title: 'Perubahan belum disimpan',
                message: 'Tinggalkan tanpa menyimpan perubahan?',
                confirmText: 'Tinggalkan',
                cancelText: 'Teruskan edit',
                variant: 'danger',
            })
    if (!data) return <p role="status">{error || 'Memuatkan invoice…'}</p>
    return (
        <div className="space-y-5">
            <form ref={guardForm} hidden>
                <input type="hidden" name="invoice-state" value={unsaved ? 'dirty' : 'clean'} readOnly />
            </form>
            {error && (
                <p
                    role="alert"
                    className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200"
                >
                    {error}
                </p>
            )}
            <div className="flex flex-wrap gap-2">
                {(['invoices', 'clients', 'catalog', 'business', 'expenses'] as const).map((t) => (
                    <button
                        key={t}
                        type="button"
                        className={`admin-btn ${tab === t ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
                        onClick={async () => {
                            if (t === tab) return
                            if (!(await mayLeave())) return
                            setTab(t)
                            setEditing(null)
                            setCurrent(null)
                            setPreview('')
                            setClient(null)
                            setBusiness(null)
                            setProduct(null)
                            setVoiding(null)
                        }}
                    >
                        {
                            (
                                {
                                    invoices: 'Invoice',
                                    clients: 'Client',
                                    catalog: 'Katalog',
                                    business: 'Syarikat',
                                    expenses: 'Perbelanjaan',
                                } as const
                            )[t]
                        }
                    </button>
                ))}
                {tab === 'invoices' && (
                    <button
                        type="button"
                        className={`admin-btn ml-auto ${aiOpen ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
                        aria-pressed={aiOpen}
                        onClick={() => showAi(!aiOpen)}
                    >
                        {aiOpen ? 'Tutup pembantu AI' : 'Pembantu AI'}
                    </button>
                )}
            </div>
            {tab === 'invoices' && (
                <div className={aiOpen ? 'gap-5 space-y-5 lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:space-y-0' : ''}>
                    <div className="min-w-0 space-y-5">
                        {tab === 'invoices' && !editing && (
                            <>
                                <ActionPanel docs={data.invoices} onOpen={(id) => void open(id)} onAsk={ask} />
                                <FlowGuide />
                                <SummaryCard
                                    summary={summary}
                                    year={summaryYear}
                                    onYear={setSummaryYear}
                                    onExport={async (what) => {
                                        const y = summaryYear
                                        if (what === 'invoices') return downloadCsv(`invois-${y}.csv`, invoicesCsv(data.invoices, y))
                                        if (what === 'payments') {
                                            const rows = await api.paymentsForYear(y)
                                            if (!rows) throw Error('Sesi tamat. Sila log masuk dan cuba lagi.')
                                            return downloadCsv(`bayaran-${y}.csv`, paymentsCsv(rows))
                                        }
                                        const list = await api.expenses(y)
                                        if (!list) throw Error('Sesi tamat. Sila log masuk dan cuba lagi.')
                                        downloadCsv(`perbelanjaan-${y}.csv`, expensesCsv(list.items))
                                    }}
                                />
                                <StatusGuide />
                                <div className="flex flex-wrap items-end gap-2">
                                    {(['quotation', 'invoice'] as const).map((kind) => (
                                        <Action
                                            key={kind}
                                            onClick={() => {
                                                setCurrent(null)
                                                setEditing(newDraft(kind))
                                                setIssueDate(todayMY())
                                                setManualNo('')
                                            }}
                                        >
                                            {kind === 'quotation' ? '+ Sebut harga baru' : '+ Invoice baru'}
                                        </Action>
                                    ))}
                                    <div className="ml-auto w-48">
                                        <Select
                                            label="Tunjuk"
                                            value={listKind}
                                            options={[
                                                { value: 'all', label: 'Semua' },
                                                { value: 'quotation', label: 'Sebut harga' },
                                                { value: 'invoice', label: 'Invois' },
                                                { value: 'credit_note', label: 'Nota kredit' },
                                            ]}
                                            onChange={(v) => setListKind(v as 'all' | DocKind)}
                                        />
                                    </div>
                                </div>
                                <DataTable
                                    columns={columns}
                                    data={listKind === 'all' ? data.invoices : data.invoices.filter((x) => x.kind === listKind)}
                                    emptyTitle="Belum ada dokumen"
                                />
                            </>
                        )}
                        {tab === 'invoices' && editing && (
                            <div className="space-y-5">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Action
                                        onClick={async () => {
                                            if (!(await mayLeave())) return
                                            setEditing(null)
                                            setCurrent(null)
                                        }}
                                    >
                                        ← Senarai
                                    </Action>
                                    <h2 className="admin-card-title">
                                        {current?.invoiceNo ||
                                            (editing.kind === 'quotation' ? 'Draf sebut harga' : editing.kind === 'credit_note' ? 'Draf nota kredit' : 'Draft invoice')}
                                    </h2>
                                    {current && (
                                        <span className="text-sm">
                                            {kindLabel(current)} · {STATUS_LABEL[current.status] ?? current.status} · Versi{' '}
                                            {current.version}
                                        </span>
                                    )}
                                </div>
                                {current && (
                                    <>
                                        <div className="flex flex-wrap items-start gap-2">
                                            <div className="min-w-0 flex-1">
                                                <NextStepCard step={current.nextStep} />
                                            </div>
                                            <Action onClick={() => ask(current)}>Tanya AI</Action>
                                            {current.billing === 'full' && current.kind !== 'credit_note' && (
                                                <Action
                                                    onClick={() =>
                                                        run(async () => openMade(await invoiceFrom(current.id, 'copy')), 'Salinan draf dibuat')
                                                    }
                                                >
                                                    Salin
                                                </Action>
                                            )}
                                        </div>
                                        {(current.kind === 'quotation' || current.quotationId) && (
                                            <FlowGuide stage={flowStage(current)} />
                                        )}
                                        {(current.creditedInvoice || !!current.creditNotes?.length) && (
                                            <nav aria-label="Nota kredit berkaitan" className="flex flex-wrap items-center gap-2 text-sm">
                                                <span className="admin-label">{current.creditedInvoice ? 'Mengurangkan invois:' : 'Nota kredit:'}</span>
                                                {(current.creditedInvoice
                                                    ? [{ id: current.creditedInvoice.id, label: current.creditedInvoice.invoiceNo || `Draf #${current.creditedInvoice.id}` }]
                                                    : current.creditNotes!.map((c) => ({
                                                        id: c.id,
                                                        label: `${c.invoiceNo || `Draf #${c.id}`} ${rm(c.totalSen)} (${STATUS_LABEL[c.status as Invoice['status']] ?? c.status})`,
                                                    }))
                                                ).map((x) => (
                                                    <button
                                                        key={x.id}
                                                        type="button"
                                                        className="text-sky-700 underline dark:text-sky-300"
                                                        onClick={async () => {
                                                            if (await mayLeave()) await open(x.id)
                                                        }}
                                                    >
                                                        {x.label}
                                                    </button>
                                                ))}
                                            </nav>
                                        )}
                                        {current.family.length > 1 && (
                                            <nav aria-label="Dokumen berkaitan" className="flex flex-wrap items-center gap-2 text-sm">
                                                <span className="admin-label">Dokumen berkaitan:</span>
                                                {current.family.map((f) =>
                                                    f.id === current.id ? (
                                                        <strong key={f.id}>
                                                            {kindLabel(f)} {f.invoiceNo || `Draf #${f.id}`}
                                                        </strong>
                                                    ) : (
                                                        <button
                                                            key={f.id}
                                                            type="button"
                                                            className="text-sky-700 underline dark:text-sky-300"
                                                            onClick={async () => {
                                                                if (await mayLeave()) await open(f.id)
                                                            }}
                                                        >
                                                            {kindLabel(f)} {f.invoiceNo || `Draf #${f.id}`} ({STATUS_LABEL[f.status as Invoice['status']] ?? f.status})
                                                        </button>
                                                    ),
                                                )}
                                            </nav>
                                        )}
                                    </>
                                )}
                                <fieldset
                                    disabled={
                                        current?.status === 'void' ||
                                        current?.status === 'accepted' ||
                                        current?.status === 'rejected' ||
                                        (current?.kind === 'credit_note' && current.status !== 'draft')
                                    }
                                    className="space-y-5"
                                >
                                    <div className="grid gap-4 md:grid-cols-2">
                                        <div className="admin-card space-y-3">
                                            <h3 className="admin-card-title">Syarikat</h3>
                                            <Select
                                                label="Pilih syarikat"
                                                value={editing.businessId || ''}
                                                options={data.businesses.map((x) => ({ value: x.id!, label: x.name }))}
                                                onChange={(v) => {
                                                    const b = data.businesses.find((x) => x.id === Number(v))
                                                    if (b) setEditing({ ...editing, businessId: b.id!, business: pickBusiness(b) })
                                                }}
                                            />
                                            <Text
                                                label="Nama syarikat"
                                                value={editing.business.name}
                                                required
                                                onChange={(v) =>
                                                    setEditing({ ...editing, business: { ...editing.business, name: v } })
                                                }
                                            />
                                            <Text
                                                label="No. pendaftaran"
                                                value={editing.business.registrationNo}
                                                onChange={(v) =>
                                                    setEditing({ ...editing, business: { ...editing.business, registrationNo: v } })
                                                }
                                            />
                                            <Text
                                                label="Alamat"
                                                value={editing.business.address}
                                                onChange={(v) =>
                                                    setEditing({ ...editing, business: { ...editing.business, address: v } })
                                                }
                                            />
                                        </div>
                                        <div className="admin-card space-y-3">
                                            <h3 className="admin-card-title">Client</h3>
                                            <Select
                                                label="Pilih client"
                                                value={editing.clientId || ''}
                                                options={data.clients
                                                    .filter((x) => !x.archived)
                                                    .map((x) => ({ value: x.id!, label: x.name }))}
                                                onChange={(v) => {
                                                    const c = data.clients.find((x) => x.id === Number(v))
                                                    if (c) setEditing({ ...editing, clientId: c.id!, client: pickClient(c) })
                                                }}
                                            />
                                            <Text
                                                label="Nama client"
                                                value={editing.client.name}
                                                required
                                                onChange={(v) => setEditing({ ...editing, client: { ...editing.client, name: v } })}
                                            />
                                            <Text
                                                label="No. pendaftaran"
                                                value={editing.client.registrationNo}
                                                onChange={(v) =>
                                                    setEditing({ ...editing, client: { ...editing.client, registrationNo: v } })
                                                }
                                            />
                                            <Text
                                                label="Alamat"
                                                value={editing.client.address}
                                                onChange={(v) =>
                                                    setEditing({ ...editing, client: { ...editing.client, address: v } })
                                                }
                                            />
                                        </div>
                                    </div>
                                    <section className="admin-card space-y-4">
                                        <h3 className="admin-card-title">Item dan subitem</h3>
                                        <Select
                                            label="Tambah daripada katalog"
                                            value=""
                                            options={data.products
                                                .filter(
                                                    (p) =>
                                                        !p.archived &&
                                                        (!p.groupId || !data.groups.find((g) => g.id === p.groupId)?.archived),
                                                )
                                                .map((p) => ({
                                                    value: p.id!,
                                                    label: p.name,
                                                    hint: data.groups.find((g) => g.id === p.groupId)?.name,
                                                }))}
                                            onChange={(v) => {
                                                const p = data.products.find((x) => x.id === Number(v))
                                                if (p) addProduct(p)
                                            }}
                                        />
                                        {inPrintOrder(editing.lines).map((l, _index, ordered) => (
                                            <div
                                                key={l.id}
                                                className={`space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700 ${l.parentId ? 'ml-4 border-l-sky-500' : ''}`}
                                            >
                                                <div className="flex items-center justify-between">
                                                    <strong className="text-sm">
                                                        {l.parentId
                                                            ? 'Subitem'
                                                            : l.type === 'group'
                                                                ? 'Kumpulan'
                                                                : l.type === 'note'
                                                                    ? 'Nota'
                                                                    : 'Item'}
                                                    </strong>
                                                    <div className="flex gap-1">
                                                        {([-1, 1] as const).map((step) => {
                                                            // Siblings only: a subitem stays in its group, a top-level line skips past subitems.
                                                            const siblings = ordered.filter((x) => x.parentId === l.parentId)
                                                            const at = siblings.findIndex((x) => x.id === l.id)
                                                            return (
                                                                <button
                                                                    key={step}
                                                                    type="button"
                                                                    className="admin-btn admin-btn-secondary"
                                                                    aria-label={step < 0 ? `Naikkan ${l.title || 'item'}` : `Turunkan ${l.title || 'item'}`}
                                                                    disabled={step < 0 ? at <= 0 : at >= siblings.length - 1}
                                                                    onClick={() =>
                                                                        setEditing({ ...editing, lines: moveLine(editing.lines, l.id, step) })
                                                                    }
                                                                >
                                                                    {step < 0 ? '↑' : '↓'}
                                                                </button>
                                                            )
                                                        })}
                                                        <Action
                                                            onClick={() =>
                                                                setEditing({
                                                                    ...editing,
                                                                    lines: editing.lines.filter(
                                                                        (x) => x.id !== l.id && x.parentId !== l.id,
                                                                    ),
                                                                })
                                                            }
                                                        >
                                                            Buang
                                                        </Action>
                                                    </div>
                                                </div>
                                                <div className="grid gap-3 md:grid-cols-2">
                                                    <Text
                                                        label="Nama"
                                                        value={l.title}
                                                        onChange={(v) => updateLine(l.id, { title: v })}
                                                    />
                                                    <Text
                                                        label="Penerangan"
                                                        value={l.description}
                                                        onChange={(v) => updateLine(l.id, { description: v })}
                                                    />
                                                    {l.type === 'charge' && (
                                                        <>
                                                            <Text
                                                                label="Kuantiti"
                                                                type="number"
                                                                step="0.001"
                                                                value={(l.quantityMilli ?? 1000) / 1000}
                                                                onChange={(v) =>
                                                                    updateLine(l.id, {
                                                                        quantityMilli: decimalToUnits(v, 3),
                                                                    })
                                                                }
                                                            />
                                                            <Text
                                                                label="Harga seunit (RM)"
                                                                type="number"
                                                                currency
                                                                step="0.01"
                                                                value={(l.unitPriceSen ?? 0) / 100}
                                                                onChange={(v) => updateLine(l.id, { unitPriceSen: parseRM(v) })}
                                                            />
                                                        </>
                                                    )}
                                                </div>
                                                {l.type === 'group' && (
                                                    <div className="flex flex-wrap gap-2">
                                                        <Action
                                                            onClick={() =>
                                                                setEditing({
                                                                    ...editing,
                                                                    lines: addChild(editing.lines, blankLine('charge', l.id)),
                                                                })
                                                            }
                                                        >
                                                            + Subitem
                                                        </Action>
                                                        <Action
                                                            onClick={() =>
                                                                setEditing({
                                                                    ...editing,
                                                                    lines: addChild(editing.lines, blankLine('note', l.id)),
                                                                })
                                                            }
                                                        >
                                                            + Nota
                                                        </Action>
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                        <div className="flex flex-wrap gap-2">
                                            <Action
                                                onClick={() => setEditing({ ...editing, lines: [...editing.lines, blankLine()] })}
                                            >
                                                + Item
                                            </Action>
                                            <Action
                                                onClick={() =>
                                                    setEditing({ ...editing, lines: [...editing.lines, blankLine('group')] })
                                                }
                                            >
                                                + Kumpulan
                                            </Action>
                                            <Action
                                                onClick={() =>
                                                    setEditing({ ...editing, lines: [...editing.lines, blankLine('note')] })
                                                }
                                            >
                                                + Nota
                                            </Action>
                                        </div>
                                    </section>
                                    <div className="grid gap-4 md:grid-cols-2">
                                        <div className="admin-card space-y-3">
                                            {editing.kind === 'quotation' ? (
                                                current?.status === 'sent' && (
                                                    <Text
                                                        label="Sah sehingga"
                                                        type="date"
                                                        value={editing.validUntil || ''}
                                                        onChange={(v) => setEditing({ ...editing, validUntil: v || null })}
                                                    />
                                                )
                                            ) : (
                                                <Text
                                                    label="Tarikh akhir"
                                                    type="date"
                                                    value={editing.dueDate || ''}
                                                    onChange={(v) => setEditing({ ...editing, dueDate: v || null })}
                                                />
                                            )}
                                            <Text
                                                label="Nota pada invoice"
                                                value={editing.notes}
                                                onChange={(v) => setEditing({ ...editing, notes: v })}
                                            />
                                            <Text
                                                label="Arahan bayaran"
                                                value={editing.paymentInstructions}
                                                onChange={(v) => setEditing({ ...editing, paymentInstructions: v })}
                                            />
                                            {(current?.status === 'issued' || current?.status === 'sent') && (
                                                <Text
                                                    label="Sebab perubahan (wajib)"
                                                    required
                                                    value={editing.reason}
                                                    onChange={(v) => setEditing({ ...editing, reason: v })}
                                                />
                                            )}
                                        </div>
                                        <div className="admin-card space-y-3">
                                            <Select
                                                label="Jenis diskaun"
                                                value={editing.discountType}
                                                options={[
                                                    { value: 'fixed', label: 'Jumlah (RM)' },
                                                    { value: 'percent', label: 'Peratus (%)' },
                                                ]}
                                                onChange={(v) =>
                                                    setEditing({
                                                        ...editing,
                                                        discountType: v as 'fixed' | 'percent',
                                                        discountValue: 0,
                                                    })
                                                }
                                            />
                                            <Text
                                                label={editing.discountType === 'fixed' ? 'Diskaun (RM)' : 'Diskaun (%)'}
                                                type="number"
                                                currency={editing.discountType === 'fixed'}
                                                step="0.01"
                                                value={editing.discountValue / 100}
                                                onChange={(v) => setEditing({ ...editing, discountValue: parseRM(v) })}
                                            />
                                            <p>
                                                Subtotal: <strong>{rm(subtotal)}</strong>
                                            </p>
                                            <p>
                                                Diskaun: <strong>{rm(discount)}</strong>
                                            </p>
                                            {current?.billing === 'balance' && current.depositCreditSen > 0 && (
                                                <p>
                                                    Tolak deposit: <strong>{rm(current.depositCreditSen)}</strong>
                                                </p>
                                            )}
                                            <p>
                                                Jumlah:{' '}
                                                <strong>
                                                    {rm(subtotal - discount - (current?.billing === 'balance' ? current.depositCreditSen : 0))}
                                                </strong>
                                            </p>
                                        </div>
                                    </div>
                                </fieldset>
                                <div className="flex flex-wrap gap-2">
                                    <Action
                                        onClick={() =>
                                            run(async () => {
                                                const result = await api.preview(editing, current?.id)
                                                if (result) setPreview(result.html)
                                            }, 'Preview sedia')
                                        }
                                    >
                                        Preview
                                    </Action>
                                    {current?.status !== 'void' && current?.status !== 'accepted' && current?.status !== 'rejected' && (
                                        <button
                                            type="button"
                                            className="admin-btn admin-btn-primary"
                                            disabled={busy}
                                            onClick={save}
                                        >
                                            {editing.kind === 'quotation' ? 'Simpan sebut harga' : 'Simpan invoice'}
                                        </button>
                                    )}
                                </div>
                                {preview && (
                                    <section className="admin-card space-y-3">
                                        <div className="flex items-center justify-between">
                                            <h3 className="admin-card-title">Preview</h3>
                                            <Action onClick={() => setPreview('')}>Tutup</Action>
                                        </div>
                                        <iframe
                                            title="Preview dokumen"
                                            sandbox=""
                                            srcDoc={preview}
                                            className="h-180 w-full rounded-lg border border-gray-200 bg-white"
                                        />
                                    </section>
                                )}
                                {current && (
                                    <section className="admin-card space-y-4">
                                        <h3 className="admin-card-title">Tindakan dan bayaran</h3>
                                        {dirty && (
                                            <p role="status" className="text-sm">
                                                Simpan perubahan sebelum issue, download atau rekod bayaran.
                                            </p>
                                        )}
                                        <fieldset disabled={dirty || busy} className="space-y-4">
                                            <div className="flex flex-wrap gap-2">
                                                <Action onClick={() => run(() => api.pdf(current.id, undefined, current.invoiceNo), 'PDF dimuat turun')}>
                                                    Download PDF
                                                </Action>
                                                {current.status === 'draft' && (
                                                    <>
                                                        <Action
                                                            onClick={async () => {
                                                                const ok = await confirmDialog({
                                                                    title: 'Padam draft?',
                                                                    message: 'Draft yang dipadam tidak boleh dipulihkan.',
                                                                    confirmText: 'Padam',
                                                                    cancelText: 'Batal',
                                                                    variant: 'danger',
                                                                })
                                                                if (ok)
                                                                    await run(async () => {
                                                                        await api.remove(current.id)
                                                                        setEditing(null)
                                                                        setCurrent(null)
                                                                    }, 'Draft dipadam')
                                                            }}
                                                        >
                                                            Padam draft
                                                        </Action>
                                                    </>
                                                )}
                                                {current.status === 'draft' && current.kind !== 'quotation' && (
                                                    <>
                                                        <Text
                                                            label={current.kind === 'credit_note' ? 'Tarikh nota kredit' : 'Tarikh invoice'}
                                                            type="date"
                                                            value={issueDate}
                                                            onChange={setIssueDate}
                                                        />
                                                        {current.kind === 'invoice' && (
                                                            <Text label="No. lama (pilihan)" value={manualNo} onChange={setManualNo} />
                                                        )}
                                                        <Action
                                                            onClick={async () => {
                                                                const credit = current.kind === 'credit_note'
                                                                const ok = await confirmDialog({
                                                                    title: credit ? 'Keluarkan nota kredit?' : 'Keluarkan invoice?',
                                                                    message: credit
                                                                        ? `Nota kredit ${rm(current.totalSen)} bertarikh ${issueDate} akan menerima nombor CN seterusnya dan mengurangkan baki ${current.creditedInvoice?.invoiceNo ?? 'invois'}. Selepas dikeluarkan ia tidak boleh diubah; silap = batalkan dan buat baru.`
                                                                        : `Invoice ${rm(current.totalSen)} bertarikh ${issueDate} akan menerima ${manualNo.trim() ? `nombor ${manualNo.trim()}` : 'nombor INV seterusnya'}. Selepas dikeluarkan, nombor dan tarikh tidak boleh diubah; jumlah hanya boleh dikurangkan dengan nota kredit, pembetulan lain perlu sebab dan disimpan dalam history.`,
                                                                    confirmText: 'Keluarkan',
                                                                    cancelText: 'Batal',
                                                                })
                                                                if (ok)
                                                                    await run(async () => {
                                                                        await api.issue(current.id, issueDate, current.kind === 'invoice' ? manualNo : '')
                                                                        await loadInvoice(current.id)
                                                                    }, credit ? 'Nota kredit dikeluarkan' : 'Invoice dikeluarkan')
                                                            }}
                                                        >
                                                            {current.kind === 'credit_note' ? 'Keluarkan nota kredit' : 'Issue invoice'}
                                                        </Action>
                                                    </>
                                                )}
                                                {current.status === 'draft' && current.kind === 'quotation' && (
                                                    <>
                                                        <Text label="Tarikh sebut harga" type="date" value={issueDate} onChange={setIssueDate} />
                                                        <Text
                                                            label="Sah sehingga (kosong = 30 hari)"
                                                            type="date"
                                                            value={validUntil}
                                                            onChange={setValidUntil}
                                                        />
                                                        <Action
                                                            onClick={async () => {
                                                                const ok = await confirmDialog({
                                                                    title: 'Hantar sebut harga?',
                                                                    message: `Sebut harga ${rm(current.totalSen)} bertarikh ${issueDate} akan menerima nombor QUO seterusnya, sah ${validUntil ? `sehingga ${validUntil}` : 'selama 30 hari'}. Selepas itu, perubahan perlu sebab dan disimpan dalam history. Hantar PDF kepada klien selepas ini.`,
                                                                    confirmText: 'Hantar',
                                                                    cancelText: 'Batal',
                                                                })
                                                                if (ok)
                                                                    await run(async () => {
                                                                        await api.send(current.id, issueDate, validUntil || undefined)
                                                                        await loadInvoice(current.id)
                                                                    }, 'Sebut harga dihantar')
                                                            }}
                                                        >
                                                            Hantar sebut harga
                                                        </Action>
                                                    </>
                                                )}
                                                {current.status === 'sent' && (
                                                    <>
                                                        <Text label="Nota keputusan (pilihan, cth. no. PO)" value={decisionNote} onChange={setDecisionNote} />
                                                        {(['accepted', 'rejected'] as const).map((decision) => (
                                                            <Action
                                                                key={decision}
                                                                onClick={async () => {
                                                                    const ok = await confirmDialog({
                                                                        title: decision === 'accepted' ? 'Klien terima?' : 'Klien tolak?',
                                                                        message:
                                                                            decision === 'accepted'
                                                                                ? 'Sebut harga akan dikunci. Seterusnya: buat invois deposit (atau invois penuh).'
                                                                                : 'Sebut harga akan dikunci. Untuk harga lain, buat sebut harga baru.',
                                                                        confirmText: decision === 'accepted' ? 'Diterima' : 'Ditolak',
                                                                        cancelText: 'Batal',
                                                                        variant: decision === 'accepted' ? undefined : 'danger',
                                                                    })
                                                                    if (ok)
                                                                        await run(async () => {
                                                                            await api.decide(current.id, decision, decisionNote.trim() || undefined)
                                                                            await loadInvoice(current.id)
                                                                        }, decision === 'accepted' ? 'Sebut harga diterima' : 'Sebut harga ditolak')
                                                                }}
                                                            >
                                                                {decision === 'accepted' ? 'Klien terima' : 'Klien tolak'}
                                                            </Action>
                                                        ))}
                                                    </>
                                                )}
                                                {current.kind === 'quotation' && current.status === 'accepted' && (() => {
                                                    const live = current.family.filter((f) => f.kind === 'invoice' && f.status !== 'void')
                                                    const closed = live.some((f) => f.billing !== 'deposit')
                                                    const issuedDeposit = live.some((f) => f.billing === 'deposit' && f.status === 'issued')
                                                    const draftDeposit = live.some((f) => f.billing === 'deposit' && f.status === 'draft')
                                                    if (closed) return null
                                                    return (
                                                        <>
                                                            <Select
                                                                label="Deposit dalam"
                                                                value={deposit.mode}
                                                                options={[
                                                                    { value: 'percent', label: 'Peratus (%)' },
                                                                    { value: 'amount', label: 'Jumlah (RM)' },
                                                                ]}
                                                                onChange={(v) => setDeposit({ mode: v as 'percent' | 'amount', value: '' })}
                                                            />
                                                            <Text
                                                                label={deposit.mode === 'percent' ? 'Deposit (%)' : 'Deposit (RM)'}
                                                                type="number"
                                                                currency={deposit.mode === 'amount'}
                                                                step="0.01"
                                                                value={deposit.value}
                                                                onChange={(v) => setDeposit({ ...deposit, value: v })}
                                                            />
                                                            <Action
                                                                onClick={() =>
                                                                    run(
                                                                        async () =>
                                                                            openMade(
                                                                                await invoiceFrom(current.id, {
                                                                                    billing: 'deposit',
                                                                                    ...(deposit.mode === 'percent' ? { percent: requireDecimal(deposit.value) } : { amount: requireDecimal(deposit.value) }),
                                                                                }),
                                                                            ),
                                                                        'Draf invois deposit dibuat',
                                                                    )
                                                                }
                                                            >
                                                                Buat invois deposit
                                                            </Action>
                                                            {issuedDeposit && !draftDeposit && (
                                                                <Action
                                                                    onClick={() =>
                                                                        run(async () => openMade(await invoiceFrom(current.id, { billing: 'balance' })), 'Draf invois baki dibuat')
                                                                    }
                                                                >
                                                                    Buat invois baki
                                                                </Action>
                                                            )}
                                                            {!live.length && (
                                                                <Action
                                                                    onClick={() =>
                                                                        run(async () => openMade(await invoiceFrom(current.id, { billing: 'full' })), 'Draf invois penuh dibuat')
                                                                    }
                                                                >
                                                                    Buat invois penuh (tanpa deposit)
                                                                </Action>
                                                            )}
                                                        </>
                                                    )
                                                })()}
                                                {current.billing === 'deposit' &&
                                                    current.status === 'issued' &&
                                                    current.paidSen >= current.totalSen &&
                                                    current.quotationId &&
                                                    !current.family.some((f) => f.kind === 'invoice' && f.billing !== 'deposit' && f.status !== 'void') && (
                                                        <Action
                                                            onClick={() =>
                                                                run(
                                                                    async () => openMade(await invoiceFrom(current.quotationId!, { billing: 'balance' })),
                                                                    'Draf invois baki dibuat',
                                                                )
                                                            }
                                                        >
                                                            Buat invois baki
                                                        </Action>
                                                    )}
                                                {current.kind === 'invoice' &&
                                                    current.status === 'issued' &&
                                                    current.billing !== 'deposit' &&
                                                    current.totalSen - current.creditedSen - current.paidSen > 0 && (
                                                        <Action onClick={() => setCrediting(crediting ? null : { amount: '', reason: '' })}>
                                                            Buat nota kredit
                                                        </Action>
                                                    )}
                                                {current.status === 'issued' && (
                                                    <Action
                                                        onClick={async () => {
                                                            const yes = await confirmDialog({
                                                                title: current.kind === 'credit_note' ? 'Batalkan nota kredit?' : 'Batalkan invoice?',
                                                                message:
                                                                    current.kind === 'credit_note'
                                                                        ? 'Baki invois asal akan kembali.'
                                                                        : 'Invoice dengan bayaran aktif atau nota kredit tidak boleh dibatalkan.',
                                                                confirmText: 'Teruskan',
                                                                cancelText: 'Batal',
                                                                variant: 'danger',
                                                            })
                                                            if (yes) setVoiding({ kind: 'invoice', reason: '' })
                                                        }}
                                                    >
                                                        Void
                                                    </Action>
                                                )}
                                            </div>
                                            {crediting && current.kind === 'invoice' && (
                                                <div role="group" aria-label="Nota kredit baru" className="admin-card space-y-3">
                                                    <p className="text-sm">
                                                        Nota kredit mengurangkan baki {current.invoiceNo} (kini{' '}
                                                        {rm(current.totalSen - current.creditedSen - current.paidSen)}). Invois asal kekal seperti dihantar. Bayaran
                                                        yang sudah diterima dipulangkan di luar sistem.
                                                    </p>
                                                    <div className="grid gap-3 md:grid-cols-2">
                                                        <Text
                                                            label="Jumlah kredit (RM)"
                                                            required
                                                            type="number"
                                                            currency
                                                            step="0.01"
                                                            value={crediting.amount}
                                                            onChange={(v) => setCrediting({ ...crediting, amount: v })}
                                                        />
                                                        <Text
                                                            label="Sebab (wajib, cth. diskaun tambahan)"
                                                            required
                                                            value={crediting.reason}
                                                            onChange={(v) => setCrediting({ ...crediting, reason: v })}
                                                        />
                                                    </div>
                                                    <div className="flex flex-wrap gap-2">
                                                        <button
                                                            type="button"
                                                            className="admin-btn admin-btn-primary"
                                                            disabled={busy || !crediting.amount.trim() || !crediting.reason.trim()}
                                                            onClick={() =>
                                                                run(async () => {
                                                                    const made = await invoiceFrom(current.id, {
                                                                        amount: requireDecimal(crediting.amount),
                                                                        reason: crediting.reason.trim(),
                                                                    })
                                                                    setCrediting(null)
                                                                    await openMade(made)
                                                                }, 'Draf nota kredit dibuat')
                                                            }
                                                        >
                                                            Buat draf nota kredit
                                                        </button>
                                                        <Action onClick={() => setCrediting(null)}>Tutup</Action>
                                                    </div>
                                                </div>
                                            )}
                                            {voiding && (
                                                <div role="group" aria-label="Sebab pembatalan" className="admin-card space-y-3 border-red-200 dark:border-red-900">
                                                    <Text
                                                        label={voiding.kind === 'invoice' ? `Sebab batalkan ${current.kind === 'credit_note' ? 'nota kredit' : 'invoice'} (wajib)` : 'Sebab batalkan bayaran (wajib)'}
                                                        required
                                                        value={voiding.reason}
                                                        onChange={(v) => setVoiding({ ...voiding, reason: v })}
                                                    />
                                                    <div className="flex flex-wrap gap-2">
                                                        <button
                                                            type="button"
                                                            className="admin-btn admin-btn-danger"
                                                            disabled={busy || !voiding.reason.trim()}
                                                            onClick={() =>
                                                                run(async () => {
                                                                    if (voiding.kind === 'invoice') await api.voidInvoice(current.id, voiding.reason.trim())
                                                                    else await api.voidPayment(current.id, voiding.paymentId, voiding.reason.trim())
                                                                    setVoiding(null)
                                                                    await loadInvoice(current.id)
                                                                }, voiding.kind === 'invoice' ? 'Invoice dibatalkan' : 'Bayaran dibatalkan')
                                                            }
                                                        >
                                                            {voiding.kind === 'invoice' ? 'Batalkan invoice' : 'Batalkan bayaran'}
                                                        </button>
                                                        <Action onClick={() => setVoiding(null)}>Tutup</Action>
                                                    </div>
                                                </div>
                                            )}
                                            {current.kind === 'invoice' && (
                                                <p>
                                                    Jumlah dibayar: {rm(current.paidSen)}
                                                    {current.creditedSen > 0 && <> · Nota kredit: - {rm(current.creditedSen)}</>} · Baki:{' '}
                                                    {rm(current.totalSen - current.creditedSen - current.paidSen)}
                                                </p>
                                            )}
                                            {current.status === 'issued' && current.kind === 'invoice' && (
                                                <div className="grid gap-3 md:grid-cols-3">
                                                    <Text
                                                        label="Bayaran (RM)"
                                                        type="number"
                                                        currency
                                                        step="0.01"
                                                        value={payment.amount}
                                                        onChange={(v) => setPayment({ ...payment, amount: v })}
                                                    />
                                                    <Text
                                                        label="Tarikh"
                                                        type="date"
                                                        value={payment.date}
                                                        onChange={(v) => setPayment({ ...payment, date: v })}
                                                    />
                                                    <Text
                                                        label="Kaedah"
                                                        value={payment.method}
                                                        onChange={(v) => setPayment({ ...payment, method: v })}
                                                    />
                                                    <Text
                                                        label="Rujukan"
                                                        value={payment.reference}
                                                        onChange={(v) => setPayment({ ...payment, reference: v })}
                                                    />
                                                    <Text
                                                        label="Nota"
                                                        value={payment.notes}
                                                        onChange={(v) => setPayment({ ...payment, notes: v })}
                                                    />
                                                    <Action
                                                        onClick={() =>
                                                            run(async () => {
                                                                const paymentData = {
                                                                    amountSen: parseRM(requireDecimal(payment.amount)),
                                                                    paymentDate: payment.date,
                                                                    method: payment.method,
                                                                    reference: payment.reference,
                                                                    notes: payment.notes,
                                                                }
                                                                const result = await submitPayment(financialRetry, current.id, paymentData, {
                                                                    latest: () => api.one(current.id),
                                                                    confirmTwin: () =>
                                                                        confirmDialog({
                                                                            title: 'Bayaran mungkin sudah direkodkan',
                                                                            message: 'Bayaran dengan jumlah dan tarikh yang sama sudah ada. Teruskan hanya jika ini bayaran kedua yang berasingan.',
                                                                            confirmText: 'Ya, bayaran kedua',
                                                                            cancelText: 'Batal',
                                                                        }),
                                                                    pay: (requestKey, allowDuplicate) => api.pay(current.id, { ...paymentData, requestKey, allowDuplicate }),
                                                                })
                                                                if (result.already !== undefined) {
                                                                    await afterConfirmedWrite('Bayaran ini sudah direkodkan sebelum ini', () => loadInvoice(current.id))
                                                                    throw Error(
                                                                        `Bayaran ini sudah direkodkan sebelum ini${result.already ? ` (${result.already})` : ''}; tiada bayaran baru dibuat. Untuk bayaran kedua yang sama, tekan Rekod bayaran sekali lagi.`,
                                                                    )
                                                                }
                                                                setPayment({ ...payment, amount: '' })
                                                                await afterConfirmedWrite('Bayaran telah direkodkan', () => loadInvoice(current.id))
                                                            }, 'Bayaran direkodkan')
                                                        }
                                                    >
                                                        Rekod bayaran
                                                    </Action>
                                                </div>
                                            )}
                                            {current.payments.map((p) => (
                                                <div
                                                    key={p.id}
                                                    className="flex flex-wrap items-center gap-3 border-t border-gray-200 py-2 text-sm dark:border-gray-700"
                                                >
                                                    <span>
                                                        {p.receiptNo ? `${p.receiptNo} · ` : ''}
                                                        {p.paymentDate} · {rm(p.amountSen)} · {p.method || '-'} · {p.status}
                                                    </span>
                                                    {p.receiptNo && (
                                                        <Action onClick={() => run(() => api.receipt(current.id, p.id, p.receiptNo!), 'Resit dimuat turun')}>
                                                            Resit
                                                        </Action>
                                                    )}
                                                    {p.status === 'active' && (
                                                        <Action
                                                            onClick={() => setVoiding({ kind: 'payment', paymentId: p.id, reason: '' })}
                                                        >
                                                            Batalkan
                                                        </Action>
                                                    )}
                                                </div>
                                            ))}
                                            {current.history.length > 0 && (
                                                <div>
                                                    <h4 className="font-semibold">History</h4>
                                                    {current.history.map((h) => (
                                                        <div key={h.version} className="flex items-center gap-3 py-1 text-sm">
                                                            <span>
                                                                Versi {h.version} · {h.createdAt} {h.reason && `· ${h.reason}`}
                                                            </span>
                                                            <Action
                                                                onClick={() =>
                                                                    run(() => api.pdf(current.id, h.version, current.invoiceNo), 'PDF dimuat turun')
                                                                }
                                                            >
                                                                PDF
                                                            </Action>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </fieldset>
                                    </section>
                                )}
                            </div>
                        )}
                    </div>
                    {aiOpen && (
                        <aside aria-label="Pembantu AI invois" className="min-w-0 lg:sticky lg:top-4 lg:self-start">
                            <AiChat slug="invoices" embedded prefill={prefill} />
                        </aside>
                    )}
                </div>
            )}
            {tab === 'clients' && (
                <div className="space-y-4">
                    <Action onClick={async () => { if (await mayLeave()) setClient({ ...emptyClient }) }}>+ Client baru</Action>
                    <div className="grid gap-3 md:grid-cols-2">
                        {data.clients.map((c) => (
                            <div key={c.id} className="admin-card">
                                <strong>{c.name}</strong>
                                <p className="text-sm">{c.archived ? 'Archived' : c.email || c.phone || '-'}</p>
                                <Action onClick={async () => { if (await mayLeave()) setClient({ ...c }) }}>Edit</Action>
                            </div>
                        ))}
                    </div>
                    {client && (
                        <form
                            className="admin-card grid gap-3 md:grid-cols-2"
                            onSubmit={(e) => {
                                e.preventDefault()
                                void run(async () => {
                                    await api.saveEntity('clients', pickClient(client), client.id)
                                    setClient(null)
                                }, 'Client disimpan')
                            }}
                        >
                            <h3 className="admin-card-title md:col-span-2">{client.id ? 'Edit' : 'Client baru'}</h3>
                            {(
                                [
                                    'name',
                                    'registrationNo',
                                    'address',
                                    'contactPerson',
                                    'email',
                                    'phone',
                                    'notes',
                                ] as const
                            ).map((k) => (
                                <Text
                                    key={k}
                                    label={
                                        {
                                            name: 'Nama',
                                            registrationNo: 'No. pendaftaran',
                                            address: 'Alamat',
                                            contactPerson: 'Nama contact',
                                            email: 'E-mel',
                                            phone: 'Telefon',
                                            notes: 'Nota dalaman',
                                        }[k]
                                    }
                                    value={client[k]}
                                    required={k === 'name'}
                                    onChange={(v) => setClient({ ...client, [k]: v })}
                                />
                            ))}
                            <label>
                                <input
                                    type="checkbox"
                                    checked={client.archived === 1}
                                    onChange={(e) => setClient({ ...client, archived: e.target.checked ? 1 : 0 })}
                                />{' '}
                                Archive
                            </label>
                            <div className="flex gap-2">
                                <button className="admin-btn admin-btn-primary" disabled={busy}>
                                    Simpan
                                </button>
                                <Action onClick={async () => { if (await mayLeave()) setClient(null) }}>Batal</Action>
                            </div>
                        </form>
                    )}
                </div>
            )}
            {tab === 'business' && (
                <div className="space-y-4">
                    <InvoiceAiSwitch />
                    <Action onClick={async () => { if (await mayLeave()) setBusiness({ ...emptyBusiness }) }}>+ Syarikat baru</Action>
                    <div className="grid gap-3 md:grid-cols-2">
                        {data.businesses.map((b) => (
                            <div key={b.id} className="admin-card">
                                <strong>{b.name}</strong>
                                <p className="text-sm">{b.registrationNo || '-'}</p>
                                <Action onClick={async () => { if (await mayLeave()) setBusiness({ ...b }) }}>Edit</Action>
                            </div>
                        ))}
                    </div>
                    {business && (
                        <form
                            className="admin-card grid gap-3 md:grid-cols-2"
                            onSubmit={(e) => {
                                e.preventDefault()
                                void run(async () => {
                                    await api.saveEntity('businesses', pickBusiness(business), business.id)
                                    setBusiness(null)
                                }, 'Syarikat disimpan')
                            }}
                        >
                            <h3 className="admin-card-title md:col-span-2">Maklumat syarikat</h3>
                            {(
                                [
                                    'name',
                                    'registrationNo',
                                    'address',
                                    'email',
                                    'phone',
                                    'bankName',
                                    'bankAccountName',
                                    'bankAccountNo',
                                ] as const
                            ).map((k) => (
                                <Text
                                    key={k}
                                    label={
                                        {
                                            name: 'Nama',
                                            registrationNo: 'No. pendaftaran',
                                            address: 'Alamat',
                                            email: 'E-mel',
                                            phone: 'Telefon',
                                            bankName: 'Bank',
                                            bankAccountName: 'Nama akaun',
                                            bankAccountNo: 'No. akaun',
                                        }[k]
                                    }
                                    value={business[k]}
                                    required={k === 'name'}
                                    onChange={(v) => setBusiness({ ...business, [k]: v })}
                                />
                            ))}
                            <div className="space-y-2 md:col-span-2">
                                <span className="admin-label">Logo syarikat (pilihan)</span>
                                {business.id ? (
                                    <>
                                        {logoUrl && <img src={logoUrl} alt="Logo syarikat" className="max-h-16 max-w-40 rounded object-contain" />}
                                        <label className="block text-sm">
                                            <span>Muat naik logo (PNG, JPEG atau WebP; maksimum 1 MB)</span>
                                            <input className={`${field} mt-1`} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
                                                onChange={(event) => {
                                                    const file = event.currentTarget.files?.[0]
                                                    event.currentTarget.value = ''
                                                    if (!file || !business.id) return
                                                    void run(async () => {
                                                        const logoKey = await api.uploadLogo(business.id!, file)
                                                        setBusiness((previous) => previous && previous.id === business.id ? { ...previous, logoKey } : previous)
                                                    }, 'Logo dimuat naik')
                                                }} />
                                        </label>
                                        {business.logoKey && <Action onClick={() => void run(async () => {
                                            await api.removeLogo(business.id!)
                                            setBusiness((previous) => previous && previous.id === business.id ? { ...previous, logoKey: null } : previous)
                                        }, 'Logo dibuang')}>Buang logo</Action>}
                                        <p className="text-sm">Invoice yang telah dikeluarkan kekal menggunakan logo asal.</p>
                                    </>
                                ) : <p className="text-sm">Simpan profil syarikat dahulu untuk memuat naik logo.</p>}
                            </div>
                            <div className="flex gap-2">
                                <button className="admin-btn admin-btn-primary" disabled={busy}>
                                    Simpan
                                </button>
                                <Action onClick={async () => { if (await mayLeave()) setBusiness(null) }}>Batal</Action>
                            </div>
                        </form>
                    )}
                </div>
            )}
            {tab === 'expenses' && <ExpensesPanel onDirty={setExpenseDirty} onChanged={() => reload().catch((e) => setError(e.message))} />}
            {tab === 'catalog' && (
                <div className="space-y-4">
                    <div className="admin-card space-y-3">
                        <h3 className="admin-card-title">Kumpulan produk / servis</h3>
                        <div className="flex flex-wrap gap-2">
                            {data.groups.map((g: Group) => (
                                <span key={g.id} className="inline-flex items-center gap-1">
                                    <button
                                        type="button"
                                        className="admin-btn admin-btn-secondary"
                                        onClick={() => {
                                            const name = window.prompt('Nama kumpulan', g.name)
                                            if (name)
                                                void run(
                                                    () =>
                                                        api.saveEntity('groups', { name, archived: g.archived }, g.id),
                                                    'Kumpulan disimpan',
                                                )
                                        }}
                                    >
                                        {g.name}
                                        {g.archived ? ' (archived)' : ''}
                                    </button>
                                    <button
                                        type="button"
                                        className="text-sm text-sky-700 underline dark:text-sky-300"
                                        onClick={() =>
                                            void run(
                                                () =>
                                                    api.saveEntity(
                                                        'groups',
                                                        { name: g.name, archived: g.archived ? 0 : 1 },
                                                        g.id,
                                                    ),
                                                g.archived ? 'Kumpulan dipulihkan' : 'Kumpulan diarkibkan',
                                            )
                                        }
                                    >
                                        {g.archived ? 'Pulihkan' : 'Archive'}
                                    </button>
                                </span>
                            ))}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <input
                                className="admin-input"
                                value={groupName}
                                placeholder="Nama kumpulan"
                                aria-label="Nama kumpulan"
                                onChange={(e) => setGroupName(e.target.value)}
                            />
                            <Action
                                onClick={() =>
                                    run(async () => {
                                        await api.saveEntity('groups', { name: groupName, archived: 0 })
                                        setGroupName('')
                                    }, 'Kumpulan ditambah')
                                }
                            >
                                + Kumpulan
                            </Action>
                        </div>
                    </div>
                    <Action onClick={async () => { if (await mayLeave()) setProduct({ ...emptyProduct, children: [] }) }}>+ Produk / servis</Action>
                    <div className="grid gap-3 md:grid-cols-2">
                        {data.products.map((p) => (
                            <div key={p.id} className="admin-card">
                                <strong>{p.name}</strong>
                                <p className="text-sm">
                                    {data.groups.find((g) => g.id === p.groupId)?.name || 'Tiada kumpulan'} ·{' '}
                                    {p.archived
                                        ? 'Archived'
                                        : rm(
                                            p.children.length
                                                ? p.children.reduce(
                                                    (n, item) =>
                                                        n +
                                                        (item.type === 'charge'
                                                            ? lineAmountSen(item.quantityMilli, item.unitPriceSen)
                                                            : 0),
                                                    0,
                                                )
                                                : p.unitPriceSen,
                                        )}
                                </p>
                                <Action
                                    onClick={async () => { if (await mayLeave()) setProduct({ ...p, children: p.children.map((x) => ({ ...x })) }) }}
                                >
                                    Edit
                                </Action>
                            </div>
                        ))}
                    </div>
                    {product && (
                        <form
                            className="admin-card space-y-4"
                            onSubmit={(e) => {
                                e.preventDefault()
                                const payload = {
                                    name: product.name,
                                    description: product.description,
                                    groupId: product.groupId,
                                    unitPriceSen: product.unitPriceSen,
                                    archived: product.archived,
                                    children: product.children.map((c) => ({
                                        title: c.title,
                                        description: c.description,
                                        type: c.type,
                                        quantityMilli: c.quantityMilli,
                                        unitPriceSen: c.unitPriceSen,
                                    })),
                                }
                                void run(async () => {
                                    await api.saveEntity('products', payload, product.id)
                                    setProduct(null)
                                }, 'Produk disimpan')
                            }}
                        >
                            <h3 className="admin-card-title">Produk / servis</h3>
                            <div className="grid gap-3 md:grid-cols-2">
                                <Text
                                    label="Nama"
                                    required
                                    value={product.name}
                                    onChange={(v) => setProduct({ ...product, name: v })}
                                />
                                <Select
                                    label="Kumpulan"
                                    value={product.groupId || ''}
                                    options={[
                                        { value: '', label: 'Tiada kumpulan' },
                                        ...data.groups
                                            .filter((g) => !g.archived)
                                            .map((g) => ({ value: g.id, label: g.name })),
                                    ]}
                                    onChange={(v) => setProduct({ ...product, groupId: v ? Number(v) : null })}
                                />
                                <Text
                                    label="Penerangan"
                                    value={product.description}
                                    onChange={(v) => setProduct({ ...product, description: v })}
                                />
                                <Text
                                    label="Harga (RM)"
                                    type="number"
                                    currency
                                    step="0.01"
                                    value={product.unitPriceSen / 100}
                                    onChange={(v) => setProduct({ ...product, unitPriceSen: parseRM(v) })}
                                />
                            </div>
                            <p className="text-sm">Jika ada subitem, harga kumpulan dikira daripada subitem.</p>
                            {product.children.map((line, i) => (
                                <div
                                    key={i}
                                    className="grid gap-3 rounded-lg border border-gray-200 p-3 md:grid-cols-2 dark:border-gray-700"
                                >
                                    <Text
                                        label="Nama subitem"
                                        value={line.title}
                                        onChange={(v) =>
                                            setProduct({
                                                ...product,
                                                children: product.children.map((x, j) =>
                                                    i === j ? { ...x, title: v } : x,
                                                ),
                                            })
                                        }
                                    />
                                    <Text
                                        label="Penerangan"
                                        value={line.description}
                                        onChange={(v) =>
                                            setProduct({
                                                ...product,
                                                children: product.children.map((x, j) =>
                                                    i === j ? { ...x, description: v } : x,
                                                ),
                                            })
                                        }
                                    />
                                    <Text
                                        label="Kuantiti"
                                        type="number"
                                        step="0.001"
                                        value={line.quantityMilli / 1000}
                                        onChange={(v) =>
                                            setProduct({
                                                ...product,
                                                children: product.children.map((x, j) =>
                                                    i === j ? { ...x, quantityMilli: decimalToUnits(v, 3) } : x,
                                                ),
                                            })
                                        }
                                    />
                                    <Text
                                        label="Harga (RM)"
                                        type="number"
                                        currency
                                        step="0.01"
                                        value={line.unitPriceSen / 100}
                                        onChange={(v) =>
                                            setProduct({
                                                ...product,
                                                children: product.children.map((x, j) =>
                                                    i === j ? { ...x, unitPriceSen: parseRM(v) } : x,
                                                ),
                                            })
                                        }
                                    />
                                    <Action
                                        onClick={() =>
                                            setProduct({
                                                ...product,
                                                children: product.children.filter((_, j) => i !== j),
                                            })
                                        }
                                    >
                                        Buang subitem
                                    </Action>
                                </div>
                            ))}
                            <div className="flex flex-wrap gap-2">
                                <Action
                                    onClick={() =>
                                        setProduct({
                                            ...product,
                                            children: [
                                                ...product.children,
                                                {
                                                    title: '',
                                                    description: '',
                                                    type: 'charge',
                                                    quantityMilli: 1000,
                                                    unitPriceSen: 0,
                                                },
                                            ],
                                        })
                                    }
                                >
                                    + Subitem
                                </Action>
                                <label>
                                    <input
                                        type="checkbox"
                                        checked={product.archived === 1}
                                        onChange={(e) => setProduct({ ...product, archived: e.target.checked ? 1 : 0 })}
                                    />{' '}
                                    Archive
                                </label>
                            </div>
                            <div className="flex gap-2">
                                <button className="admin-btn admin-btn-primary" disabled={busy}>
                                    Simpan
                                </button>
                                <Action onClick={async () => { if (await mayLeave()) setProduct(null) }}>Batal</Action>
                            </div>
                        </form>
                    )}
                </div>
            )}
        </div>
    )
}
