// Change requests (dokumen CR): the CR tab of /admin/invoices and the /admin/invoices/cr page. A draft is a form; a
// sent CR takes the client's decision per change, then "Buat sebut harga" turns the approved ones into a quotation.
import { useEffect, useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { DataTable } from '../../ui/DataTable'
import { Select } from '../../ui/Select'
import { AdminBadge, CellPrimary, CellSecondary, CellText } from '../../ui/admin/primitives'
import { confirmDialog } from '../../../lib/admin-ui'
import { todayMY } from '../../../lib/date-my'
import { rm } from '../../../lib/money'
import { decimalToUnits } from '../../../lib/invoice-money'
import { crUrl, viewUrl } from '../../../lib/invoice-editor'
import {
    invoicesService as api,
    type ChangeRequest,
    type ChangeRequestRow,
    type CrDecision,
    type CrPriority,
    type InvoiceList,
} from '../../../lib/invoices'
import { Text } from './fields'
import { Action, ErrorNote, Primary, useRun, useUnsavedGuard } from './ui'

const PRIORITY = [
    { value: 'high', label: 'Tinggi' },
    { value: 'medium', label: 'Sederhana' },
    { value: 'low', label: 'Rendah' },
]
const DECISIONS = [
    { value: 'pending', label: 'Belum diputuskan' },
    { value: 'approved', label: 'Diluluskan' },
    { value: 'rejected', label: 'Ditolak' },
    { value: 'deferred', label: 'Ditangguh' },
]
const crLabel = (x: { crNo: string | null; id: number }) => x.crNo ?? `Draf CR #${x.id}`

export function ChangeRequestsTab() {
    const [rows, setRows] = useState<ChangeRequestRow[] | null>(null),
        [error, setError] = useState('')
    useEffect(() => {
        api.changeRequests().then((x) => setRows(x ?? [])).catch((e) => setError(e.message))
    }, [])
    const columns: ColumnDef<ChangeRequestRow>[] = useMemo(() => [
        {
            id: 'number', header: 'Dokumen', accessorFn: (r) => `${crLabel(r)} ${r.title}`,
            cell: ({ row }) => <div className="min-w-0"><CellPrimary>{crLabel(row.original)}</CellPrimary><CellSecondary>{row.original.title || 'Permintaan perubahan'}</CellSecondary></div>,
        },
        { id: 'client', header: 'Klien', accessorFn: (r) => r.client, cell: ({ getValue }) => <CellText>{String(getValue())}</CellText> },
        { id: 'date', header: 'Tarikh', size: 120, accessorFn: (r) => r.issueDate ?? '', cell: ({ row }) => <CellText mono>{row.original.issueDate || '-'}</CellText> },
        {
            id: 'status', header: 'Status', size: 170, accessorFn: (r) => r.status,
            cell: ({ row }) => {
                const r = row.original
                if (r.status === 'draft') return <AdminBadge variant="neutral" dot>Draf</AdminBadge>
                if (r.quotationNo) return <AdminBadge variant="success" dot>Sebut harga {r.quotationNo}</AdminBadge>
                return <AdminBadge variant="info" dot>Dihantar · {r.approved}/{r.items} lulus</AdminBadge>
            },
        },
        { id: 'total', header: 'Harga khas', size: 130, accessorFn: (r) => r.offerSen, cell: ({ row }) => <CellText mono>{rm(row.original.offerSen)}</CellText> },
    ], [])
    return (
        <div className="space-y-3">
            <ErrorNote error={error} />
            <DataTable columns={columns} data={rows ?? []} locale="ms" isLoading={!rows} onRowClick={(r) => { location.href = crUrl(r.id) }}
                emptyTitle="Tiada dokumen CR" emptyDescription="Mula dengan butang CR di atas."
                filters={<a href={crUrl()} className="admin-btn admin-btn-sm admin-btn-primary"><Plus className="h-4 w-4" />CR baru</a>} />
        </div>
    )
}

type ItemForm = {
    title: string; priority: CrPriority; currentState: string; proposed: string; justification: string
    acceptance: string; risks: string; duration: string; price: string; offer: string
}
type Form = { businessId: number; clientId: number; title: string; reference: string; purpose: string; terms: string; items: ItemForm[] }
const blankItem = (): ItemForm => ({ title: '', priority: 'medium', currentState: '', proposed: '', justification: '', acceptance: '', risks: '', duration: '', price: '', offer: '' })
const senText = (sen: number) => `${Math.floor(sen / 100)}.${String(sen % 100).padStart(2, '0')}`
const toForm = (cr: ChangeRequest): Form => ({
    businessId: cr.businessId, clientId: cr.clientId, title: cr.title, reference: cr.reference, purpose: cr.purpose, terms: cr.terms,
    items: cr.items.map((i) => ({ ...i, price: senText(i.priceSen), offer: i.offerSen === null ? '' : senText(i.offerSen) })),
})
/** Form -> API body; money text converts exactly (never through floats) and a bad amount names its change. */
const toInput = (f: Form, version?: number) => ({
    ...f,
    version,
    items: f.items.map((i, n) => {
        const priceSen = decimalToUnits(i.price, 2), offerSen = i.offer === '' ? null : decimalToUnits(i.offer, 2)
        if (!i.price || Number.isNaN(priceSen) || (offerSen !== null && Number.isNaN(offerSen))) throw Error(`Perubahan ${n + 1}: harga tidak sah`)
        const { price: _p, offer: _o, ...rest } = i
        return { ...rest, priceSen, offerSen }
    }),
})

export function ChangeRequestPage({ id }: { id?: number }) {
    const [data, setData] = useState<InvoiceList | null>(null),
        [cr, setCr] = useState<ChangeRequest | null>(null),
        [form, setForm] = useState<Form | null>(null),
        [decisions, setDecisions] = useState<Record<number, { decision: CrDecision; note: string }>>({}),
        [dirty, setDirty] = useState(false)
    const reload = async () => {
        const [list, one] = await Promise.all([api.list(), id ? api.changeRequest(id) : Promise.resolve(null)])
        if (list) setData(list)
        if (one) {
            setCr(one)
            setForm(toForm(one))
            setDecisions(Object.fromEntries(one.items.map((i) => [i.id, { decision: i.decision, note: i.decisionNote }])))
        } else if (!id && list) setForm((f) => f ?? { businessId: list.businesses[0]?.id ?? 0, clientId: 0, title: '', reference: '', purpose: '', terms: '', items: [blankItem()] })
        setDirty(false)
    }
    const { busy, error, setError, run } = useRun(reload)
    const guard = useUnsavedGuard(dirty)
    useEffect(() => {
        reload().catch((e) => setError(e.message))
    }, [])
    if (!form || !data) return error ? <ErrorNote error={error} /> : <p className="text-sm text-gray-500">Memuatkan…</p>
    const editable = !cr || cr.status === 'draft'
    const set = (patch: Partial<Form>) => { setForm({ ...form, ...patch }); setDirty(true) }
    const setItem = (n: number, patch: Partial<ItemForm>) => set({ items: form.items.map((x, i) => (i === n ? { ...x, ...patch } : x)) })
    const move = (n: number, by: number) => {
        const items = [...form.items]
            ;[items[n], items[n + by]] = [items[n + by]!, items[n]!]
        set({ items })
    }
    const save = () => run(async () => {
        if (!form.businessId || !form.clientId) throw Error('Pilih syarikat dan klien')
        const saved = await api.saveChangeRequest(toInput(form, cr?.version), cr?.id)
        if (!saved) throw Error('Gagal menyimpan')
        if (!cr) { guard.release(); location.href = crUrl(saved.id) }
    }, 'Disimpan')
    const send = async () => {
        if (dirty) return setError('Simpan perubahan dahulu')
        const day = todayMY()
        if (await confirmDialog({ title: 'Hantar dokumen CR?', message: `Ia akan diberi nombor CR-${day.slice(0, 4)}-… bertarikh ${day} dan tidak boleh diubah lagi.`, confirmText: 'Hantar' }))
            await run(() => api.sendChangeRequest(cr!.id, day), 'Dokumen CR dihantar')
    }
    const remove = async () => {
        if (await confirmDialog({ title: 'Padam draf CR?', message: 'Draf ini akan dipadam.', confirmText: 'Padam', variant: 'danger' }))
            await run(async () => { await api.deleteChangeRequest(cr!.id); guard.release(); location.href = '/admin/invoices?tab=change_requests' }, 'Dipadam')
    }
    const decide = () => run(() => api.decideChangeRequest(cr!.id, Object.entries(decisions).map(([itemId, d]) => ({ itemId: Number(itemId), ...d }))), 'Keputusan disimpan')
    const quote = () => run(async () => {
        const q = await api.quotationFromChangeRequest(cr!.id)
        if (q) location.href = viewUrl(q.id)
    }, 'Sebut harga dibuat')
    const approvedSaved = cr?.items.some((i) => i.decision === 'approved')
    const decisionsDirty = cr?.items.some((i) => decisions[i.id]?.decision !== i.decision || decisions[i.id]?.note !== i.decisionNote)
    return (
        <div className="space-y-5">
            {guard.element}
            <div className="flex flex-wrap items-center gap-2">
                <a href="/admin/invoices?tab=change_requests" className="admin-btn admin-btn-sm admin-btn-secondary">← Senarai CR</a>
                <h2 className="text-lg font-semibold">{cr ? crLabel(cr) : 'Dokumen CR baru'}</h2>
                {cr && <AdminBadge variant={cr.status === 'draft' ? 'neutral' : 'info'} dot>{cr.status === 'draft' ? 'Draf' : `Dihantar ${cr.issueDate}`}</AdminBadge>}
                {dirty && <span className="admin-pill bg-amber-500/10 text-amber-700 dark:text-amber-400">Belum disimpan</span>}
                <span className="ml-auto flex flex-wrap gap-2">
                    {cr && <Action disabled={busy} onClick={() => run(() => api.changeRequestPdf(cr.id, cr.crNo), 'PDF dimuat turun')}>PDF</Action>}
                    {cr?.status === 'draft' && <Action disabled={busy} danger onClick={() => void remove()}>Padam</Action>}
                    {cr?.status === 'draft' && <Action disabled={busy} onClick={() => void send()}>Hantar</Action>}
                    {editable && <Primary disabled={busy} onClick={() => void save()}>Simpan</Primary>}
                </span>
            </div>
            <ErrorNote error={error} />
            {editable ? (
                <>
                    <div className="grid gap-4 md:grid-cols-2">
                        <div className="admin-card space-y-3">
                            <Select label="Syarikat" value={form.businessId || ''} options={data.businesses.map((x) => ({ value: x.id!, label: x.name }))} onChange={(v) => set({ businessId: Number(v) })} />
                            <Select label="Klien" value={form.clientId || ''} placeholder="Pilih klien" options={data.clients.filter((x) => !x.archived).map((x) => ({ value: x.id!, label: x.name }))} onChange={(v) => set({ clientId: Number(v) })} />
                            <Text label="Tajuk" value={form.title} onChange={(v) => set({ title: v })} />
                            <Text label="Rujukan (contoh no. sebut harga asal)" value={form.reference} onChange={(v) => set({ reference: v })} />
                        </div>
                        <div className="admin-card space-y-3">
                            <Text label="Tujuan" multiline value={form.purpose} onChange={(v) => set({ purpose: v })} />
                            <Text label="Terma perubahan" multiline value={form.terms} onChange={(v) => set({ terms: v })} />
                        </div>
                    </div>
                    {form.items.map((item, n) => (
                        <div key={n} className="admin-card space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <h3 className="admin-card-title">CR-{String(n + 1).padStart(2, '0')}</h3>
                                <span className="ml-auto flex gap-1">
                                    <Action label="Naik" disabled={n === 0} onClick={() => move(n, -1)}><ArrowUp className="h-4 w-4" /></Action>
                                    <Action label="Turun" disabled={n === form.items.length - 1} onClick={() => move(n, 1)}><ArrowDown className="h-4 w-4" /></Action>
                                    <Action label="Buang perubahan" danger disabled={form.items.length === 1} onClick={() => set({ items: form.items.filter((_, i) => i !== n) })}><Trash2 className="h-4 w-4" /></Action>
                                </span>
                            </div>
                            <div className="grid gap-3 md:grid-cols-4">
                                <div className="md:col-span-2"><Text label="Perkara" required value={item.title} onChange={(v) => setItem(n, { title: v })} /></div>
                                <Select label="Keutamaan" value={item.priority} options={PRIORITY} onChange={(v) => setItem(n, { priority: v as CrPriority })} />
                                <Text label="Tempoh (contoh 2-3 minggu)" value={item.duration} onChange={(v) => setItem(n, { duration: v })} />
                                <Text label="Harga (RM)" type="number" currency required value={item.price} onChange={(v) => setItem(n, { price: v })} />
                                <Text label="Harga khas (RM, pilihan)" type="number" currency value={item.offer} onChange={(v) => setItem(n, { offer: v })} />
                            </div>
                            <div className="grid gap-3 md:grid-cols-2">
                                <Text label="Keadaan semasa" multiline value={item.currentState} onChange={(v) => setItem(n, { currentState: v })} />
                                <Text label="Perubahan dicadangkan" multiline value={item.proposed} onChange={(v) => setItem(n, { proposed: v })} />
                                <Text label="Justifikasi" multiline value={item.justification} onChange={(v) => setItem(n, { justification: v })} />
                                <Text label="Kriteria penerimaan (satu setiap baris)" multiline value={item.acceptance} onChange={(v) => setItem(n, { acceptance: v })} />
                                <Text label="Risiko" multiline value={item.risks} onChange={(v) => setItem(n, { risks: v })} />
                            </div>
                        </div>
                    ))}
                    <Action disabled={form.items.length >= 30} onClick={() => set({ items: [...form.items, blankItem()] })}><Plus className="h-4 w-4" />Tambah perubahan</Action>
                </>
            ) : (
                cr && (
                    <>
                        <div className="admin-card space-y-1 text-sm">
                            <p><strong>{cr.client.name}</strong>{cr.title ? ` · ${cr.title}` : ''}{cr.reference ? ` · Rujukan ${cr.reference}` : ''}</p>
                            <p className="text-gray-500">Harga asal {rm(cr.priceSen)} · harga khas {rm(cr.offerSen)}</p>
                        </div>
                        <div className="admin-card space-y-3">
                            <h3 className="admin-card-title">Keputusan klien</h3>
                            {cr.items.map((i, n) => (
                                <div key={i.id} className="grid items-end gap-3 border-b border-gray-950/5 pb-3 last:border-0 md:grid-cols-[minmax(0,1fr)_12rem_minmax(0,1fr)] dark:border-white/10">
                                    <div className="min-w-0">
                                        <CellPrimary>CR-{String(n + 1).padStart(2, '0')} · {i.title}</CellPrimary>
                                        <CellSecondary>{i.offerSen !== null && i.offerSen !== i.priceSen ? `${rm(i.offerSen)} (asal ${rm(i.priceSen)})` : rm(i.priceSen)}{i.duration ? ` · ${i.duration}` : ''}</CellSecondary>
                                    </div>
                                    {cr.quotation ? (
                                        <CellText>{DECISIONS.find((d) => d.value === i.decision)?.label}</CellText>
                                    ) : (
                                        <Select ariaLabel={`Keputusan ${i.title}`} value={decisions[i.id]?.decision ?? 'pending'} options={DECISIONS}
                                            onChange={(v) => setDecisions({ ...decisions, [i.id]: { note: decisions[i.id]?.note ?? '', decision: v as CrDecision } })} />
                                    )}
                                    {cr.quotation ? <CellText>{i.decisionNote}</CellText> : (
                                        <Text label="Catatan" value={decisions[i.id]?.note ?? ''} onChange={(v) => setDecisions({ ...decisions, [i.id]: { decision: decisions[i.id]?.decision ?? 'pending', note: v } })} />
                                    )}
                                </div>
                            ))}
                            <div className="flex flex-wrap gap-2">
                                {cr.quotation ? (
                                    <a className="admin-btn admin-btn-sm admin-btn-primary" href={viewUrl(cr.quotation.id)}>Buka sebut harga {cr.quotation.invoiceNo ?? `draf #${cr.quotation.id}`}</a>
                                ) : (
                                    <>
                                        <Action disabled={busy || !decisionsDirty} onClick={() => void decide()}>Simpan keputusan</Action>
                                        <Primary disabled={busy || !approvedSaved || !!decisionsDirty} onClick={() => void quote()}>Buat sebut harga</Primary>
                                    </>
                                )}
                            </div>
                            {!cr.quotation && <p className="text-xs text-gray-500">"Buat sebut harga" membuat satu draf sebut harga daripada perubahan yang diluluskan (harga khas sebagai satu baris Diskaun khas). Simpan keputusan dahulu.</p>}
                        </div>
                    </>
                )
            )}
        </div>
    )
}
