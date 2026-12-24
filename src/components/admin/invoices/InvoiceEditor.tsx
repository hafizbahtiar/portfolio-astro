// /admin/invoices/new?kind= and /admin/invoices/edit?id=: tabs Butiran | Item | Diskaun & nota, a live mini preview
// beside (a Pratonton tab on a phone), Batal / Simpan. Saving opens the document page.
import { useEffect, useState } from 'react'
import { Select } from '../../ui/Select'
import { rm } from '../../../lib/money'
import { decimalToUnits, lineAmountSen } from '../../../lib/invoice-money'
import { afterConfirmedWrite } from '../../../lib/invoice-entity-retry'
import { confirmPossibleDraft } from '../../../lib/invoice-draft-retry'
import { confirmDialog } from '../../../lib/admin-ui'
import { MAX_INSTALLMENTS, addChild, blankLine, canEdit, discountAmounts, docLabel, inPrintOrder, isDirty, moveLine, newDraft, pickBusiness, pickClient, splitInstallments, toInput, viewUrl } from '../../../lib/invoice-editor'
import { MAX_DISCOUNTS, invoicesService as api, type Discount, type Invoice, type InvoiceInput, type InvoiceList, type Line, type Product } from '../../../lib/invoices'
import { kindLabel } from './FlowCards'
import { Text } from './fields'
import { Action, ErrorNote, MiniPreview, Primary, Tabs, goWithFlash, useAi, useRun, useUnsavedGuard } from './ui'

const parseRM = (v: string) => decimalToUnits(v, 2)
const confirmDraft = (id: number) => confirmDialog({ title: 'Draf mungkin sudah ada', message: `Draf #${id} sudah ada. Semak senarai draf jika ini cubaan semula. Buat draf tambahan juga?`, confirmText: 'Buat draf tambahan', cancelText: 'Batal' })
type Tab = 'details' | 'items' | 'terms' | 'preview'

/** Wide screen = preview beside the form; narrow = a Pratonton tab. */
function useWide() {
    const query = '(min-width: 1024px)'
    const [wide, setWide] = useState(() => matchMedia(query).matches)
    useEffect(() => {
        const m = matchMedia(query), on = () => setWide(m.matches)
        m.addEventListener('change', on)
        return () => m.removeEventListener('change', on)
    }, [])
    return wide
}

export function InvoiceEditor({ id, kind }: { id?: number; kind?: 'quotation' | 'invoice' }) {
    const [data, setData] = useState<InvoiceList | null>(null),
        [current, setCurrent] = useState<Invoice | null>(null),
        [editing, setEditing] = useState<InvoiceInput | null>(null),
        [tab, setTab] = useState<Tab>('details'),
        [html, setHtml] = useState(''),
        [previewNote, setPreviewNote] = useState('')
    const { busy, error, setError, run } = useRun(async () => { })
    const wide = useWide()
    const ai = useAi()
    useEffect(() => {
        Promise.all([api.list(), id ? api.one(id) : Promise.resolve(null)])
            .then(([list, doc]) => {
                if (!list) throw Error('Sesi tamat. Sila log masuk semula.')
                if (id && !doc) throw Error('Dokumen tidak ditemui')
                setData(list)
                setCurrent(doc)
                setEditing(doc ? toInput(doc) : newDraft(kind ?? 'invoice'))
            })
            .catch((e) => setError(e.message))
    }, [id, kind])
    const dirty = !!editing && isDirty(editing, current)
    const guard = useUnsavedGuard(dirty)
    // Live preview: ~1 s after typing stops; a draft the server refuses keeps the last preview with a note.
    useEffect(() => {
        if (!editing) return
        let live = true
        const t = setTimeout(() => {
            api.preview(editing, current?.id)
                .then((r) => { if (live && r) { setHtml(r.html); setPreviewNote('') } })
                .catch((e) => live && setPreviewNote(e instanceof Error ? e.message : 'Pratonton gagal'))
        }, 1000)
        return () => { live = false; clearTimeout(t) }
    }, [editing])
    useEffect(() => { if (wide && tab === 'preview') setTab('details') }, [wide])
    if (!data || !editing) return <div className="space-y-3"><a href="/admin/invoices" className="admin-btn admin-btn-sm admin-btn-secondary">← Senarai</a><p role="status">{error || 'Memuatkan…'}</p></div>
    if (current && !canEdit(current))
        return (
            <div className="admin-card space-y-3">
                <p className="text-sm">{docLabel(current)} tidak boleh diubah lagi ({kindLabel(current)}, status {current.status}).</p>
                <a href={viewUrl(current.id)} className="admin-btn admin-btn-sm admin-btn-secondary">Buka dokumen</a>
            </div>
        )
    const e = editing
    const set = (patch: Partial<InvoiceInput>) => setEditing({ ...e, ...patch })
    const updateLine = (lineId: string, patch: Partial<Line>) => set({ lines: e.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)) })
    const addProduct = (p: Product) => {
        const top = crypto.randomUUID()
        const line: Line = {
            id: top, parentId: null, type: p.children.length ? 'group' : 'charge', title: p.name, description: p.description,
            quantityMilli: p.children.length ? null : 1000, unitPriceSen: p.children.length ? null : p.unitPriceSen
        }
        const children = p.children.map((x) => ({
            id: crypto.randomUUID(), parentId: top, type: x.type, title: x.title, description: x.description,
            quantityMilli: x.type === 'charge' ? x.quantityMilli : null, unitPriceSen: x.type === 'charge' ? x.unitPriceSen : null
        }) as Line)
        set({ lines: [...inPrintOrder(e.lines), line, ...children] })
    }
    const subtotal = e.lines.reduce((n, l) => n + (l.type === 'charge' ? lineAmountSen(l.quantityMilli || 0, l.unitPriceSen || 0) : 0), 0)
    const amounts = discountAmounts(subtotal, e.discounts)
    const discount = amounts.reduce((n, x) => n + x, 0)
    const setDiscount = (i: number, patch: Partial<Discount>) => set({ discounts: e.discounts.map((d, j) => (j === i ? { ...d, ...patch } : d)) })
    const depositCredit = current?.billing === 'balance' ? current.depositCreditSen : 0
    const total = subtotal - discount - depositCredit
    const planSum = (e.installments ?? []).reduce((n, p) => n + p.amountSen, 0)
    const needsReason = current?.status === 'issued' || current?.status === 'sent'
    const charges = e.lines.filter((l) => l.type === 'charge').length
    const save = () => run(async () => {
        if (needsReason && !e.reason.trim()) {
            setTab('terms')
            throw Error('Nyatakan sebab perubahan untuk dokumen yang telah dihantar kepada klien (tab Diskaun & nota).')
        }
        const x = current ? await api.saveInvoice(e, current.id) : await confirmPossibleDraft((ack) => api.saveInvoice(e, undefined, ack), confirmDraft)
        if (!x) throw Error('Gagal menyimpan')
        await afterConfirmedWrite(current ? 'Perubahan sudah disimpan' : 'Draf sudah disimpan', async () => { })
        guard.release()
        goWithFlash(viewUrl(x.id), x.recovered
            ? 'Permintaan draf terdahulu telah diselesaikan; tiada draf tambahan dibuat. Untuk draf baharu, buat semula dari senarai.'
            : current ? 'Perubahan disimpan' : 'Draf disimpan', x.recovered ? 'warn' : 'ok')
    }, 'Disimpan')
    const title = current ? `Ubah ${docLabel(current)}` : e.kind === 'quotation' ? 'Sebut harga baru' : 'Invois baru'
    const tabs = [
        { id: 'details' as const, label: 'Butiran' },
        { id: 'items' as const, label: 'Item', count: charges },
        { id: 'terms' as const, label: 'Diskaun & nota' },
        ...(wide ? [] : [{ id: 'preview' as const, label: 'Pratonton' }]),
    ]
    const preview = <MiniPreview html={html} width={wide ? 340 : 300} note={previewNote && `Pratonton belum dikemas kini: ${previewNote}`} />
    return (
        <div className="space-y-5">
            {guard.element}
            <div className="flex flex-wrap items-center gap-2">
                <a href={current ? viewUrl(current.id) : '/admin/invoices'} className="admin-btn admin-btn-sm admin-btn-secondary">← {current ? 'Dokumen' : 'Senarai'}</a>
                <h2 className="text-lg font-semibold">{title}</h2>
                {current && <span className="text-xs text-gray-500">{kindLabel(current)} · Versi {current.version}</span>}
                {dirty && <span className="admin-pill bg-amber-500/10 text-amber-700 dark:text-amber-400">Belum disimpan</span>}
                <span className="ml-auto">{ai.button}</span>
            </div>
            <ErrorNote error={error} />
            {ai.wrap(
                <div className={wide ? 'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-5' : ''}>
                    <div className="min-w-0 space-y-4">
                        <Tabs label="Bahagian borang" tabs={tabs} value={tab} onChange={setTab} />
                        {tab === 'details' && (
                            <div className="grid gap-4 md:grid-cols-2">
                                <div className="admin-card space-y-1 md:col-span-2">
                                    <Text label="Tajuk" value={e.title} onChange={(v) => set({ title: v })} />
                                    <p className="text-xs text-gray-500">Pilihan, contoh "Pembangunan website syarikat". Dicetak di bawah butiran klien sebagai perkara dokumen.</p>
                                </div>
                                <div className="admin-card space-y-3">
                                    <h3 className="admin-card-title">Daripada (syarikat anda)</h3>
                                    <Select label="Pilih syarikat" value={e.businessId || ''} options={data.businesses.map((x) => ({ value: x.id!, label: x.name }))}
                                        onChange={(v) => { const b = data.businesses.find((x) => x.id === Number(v)); if (b) set({ businessId: b.id!, business: pickBusiness(b) }) }} />
                                    <Text label="Nama syarikat" value={e.business.name} required onChange={(v) => set({ business: { ...e.business, name: v } })} />
                                    <Text label="No. pendaftaran" value={e.business.registrationNo} onChange={(v) => set({ business: { ...e.business, registrationNo: v } })} />
                                    <Text label="Alamat" multiline value={e.business.address} onChange={(v) => set({ business: { ...e.business, address: v } })} />
                                    {!data.businesses.length && <p className="text-xs text-gray-500">Simpan profil di <a className="underline" href="/admin/invoices?tab=business">Syarikat</a> supaya tidak perlu taip setiap kali.</p>}
                                </div>
                                <div className="admin-card space-y-3">
                                    <h3 className="admin-card-title">Kepada (klien)</h3>
                                    <Select label="Pilih klien" value={e.clientId || ''} options={data.clients.filter((x) => !x.archived).map((x) => ({ value: x.id!, label: x.name }))}
                                        onChange={(v) => { const c = data.clients.find((x) => x.id === Number(v)); if (c) set({ clientId: c.id!, client: pickClient(c) }) }} />
                                    <Text label="Nama klien" value={e.client.name} required onChange={(v) => set({ client: { ...e.client, name: v } })} />
                                    <Text label="No. pendaftaran" value={e.client.registrationNo} onChange={(v) => set({ client: { ...e.client, registrationNo: v } })} />
                                    <Text label="Alamat" multiline value={e.client.address} onChange={(v) => set({ client: { ...e.client, address: v } })} />
                                </div>
                                <div className="admin-card space-y-3 md:col-span-2">
                                    <h3 className="admin-card-title">Tarikh</h3>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        {e.kind === 'quotation'
                                            ? current?.status === 'sent'
                                                ? <Text label="Sah sehingga" type="date" value={e.validUntil || ''} onChange={(v) => set({ validUntil: v || null })} />
                                                : <p className="text-sm text-gray-500">Tarikh dan tempoh sah ditetapkan semasa anda tekan Hantar.</p>
                                            : <Text label="Tarikh akhir bayaran" type="date" value={e.dueDate || ''} onChange={(v) => set({ dueDate: v || null })} />}
                                        {e.kind !== 'quotation' && !current?.issueDate && <p className="text-sm text-gray-500">Tarikh invois ditetapkan semasa anda tekan Keluarkan.</p>}
                                    </div>
                                </div>
                            </div>
                        )}
                        {tab === 'items' && (
                            <section className="admin-card space-y-3">
                                <Select label="Tambah daripada katalog" value=""
                                    options={data.products.filter((p) => !p.archived && (!p.groupId || !data.groups.find((g) => g.id === p.groupId)?.archived))
                                        .map((p) => ({ value: p.id!, label: p.name, hint: data.groups.find((g) => g.id === p.groupId)?.name }))}
                                    onChange={(v) => { const p = data.products.find((x) => x.id === Number(v)); if (p) addProduct(p) }} />
                                {!e.lines.length && <p className="text-sm text-gray-500">Belum ada item. Pilih daripada katalog atau tekan + Item.</p>}
                                {inPrintOrder(e.lines).map((l, _i, ordered) => {
                                    const siblings = ordered.filter((x) => x.parentId === l.parentId)
                                    const at = siblings.findIndex((x) => x.id === l.id)
                                    const label = l.parentId ? 'Subitem' : l.type === 'group' ? 'Kumpulan' : l.type === 'note' ? 'Nota' : 'Item'
                                    return (
                                        <div key={l.id} className={`space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700 ${l.parentId ? 'ml-4 border-l-2 border-l-sky-500' : ''}`}>
                                            <div className="flex items-center gap-1">
                                                <span className="text-xs font-semibold tracking-wide text-gray-500 uppercase">{label}</span>
                                                {l.type === 'charge' && <span className="ml-2 text-xs text-gray-500">{rm(lineAmountSen(l.quantityMilli || 0, l.unitPriceSen || 0))}</span>}
                                                <span className="ml-auto flex gap-1">
                                                    {([-1, 1] as const).map((step) => (
                                                        <Action key={step} label={step < 0 ? `Naikkan ${l.title || 'item'}` : `Turunkan ${l.title || 'item'}`} disabled={step < 0 ? at <= 0 : at >= siblings.length - 1}
                                                            onClick={() => set({ lines: moveLine(e.lines, l.id, step) })}>{step < 0 ? '↑' : '↓'}</Action>
                                                    ))}
                                                    <Action danger onClick={() => set({ lines: e.lines.filter((x) => x.id !== l.id && x.parentId !== l.id) })}>Buang</Action>
                                                </span>
                                            </div>
                                            <div className={`grid gap-3 ${l.type === 'charge' ? 'md:grid-cols-[2fr_2fr_6rem_8rem]' : 'md:grid-cols-2'}`}>
                                                <Text label="Nama" value={l.title} onChange={(v) => updateLine(l.id, { title: v })} />
                                                <Text label="Penerangan" value={l.description} onChange={(v) => updateLine(l.id, { description: v })} />
                                                {l.type === 'charge' && (
                                                    <>
                                                        <Text label="Kuantiti" type="number" step="0.001" value={(l.quantityMilli ?? 1000) / 1000} onChange={(v) => updateLine(l.id, { quantityMilli: decimalToUnits(v, 3) })} />
                                                        <Text label="Harga seunit (RM)" type="number" currency step="0.01" value={(l.unitPriceSen ?? 0) / 100} onChange={(v) => updateLine(l.id, { unitPriceSen: parseRM(v) })} />
                                                    </>
                                                )}
                                            </div>
                                            {l.type === 'group' && (
                                                <div className="flex flex-wrap gap-2">
                                                    <Action onClick={() => set({ lines: addChild(e.lines, blankLine('charge', l.id)) })}>+ Subitem</Action>
                                                    <Action onClick={() => set({ lines: addChild(e.lines, blankLine('note', l.id)) })}>+ Nota</Action>
                                                </div>
                                            )}
                                        </div>
                                    )
                                })}
                                <div className="flex flex-wrap gap-2">
                                    <Action onClick={() => set({ lines: [...e.lines, blankLine()] })}>+ Item</Action>
                                    <Action onClick={() => set({ lines: [...e.lines, blankLine('group')] })}>+ Kumpulan</Action>
                                    <Action onClick={() => set({ lines: [...e.lines, blankLine('note')] })}>+ Nota</Action>
                                </div>
                            </section>
                        )}
                        {tab === 'terms' && (
                            <div className="grid gap-4 md:grid-cols-2">
                                <div className="admin-card space-y-3">
                                    <h3 className="admin-card-title">Diskaun</h3>
                                    {!e.discounts.length && <p className="text-sm text-gray-500">Tiada diskaun.</p>}
                                    {e.discounts.map((d, i) => (
                                        <div key={i} className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                                            <div className="flex items-center">
                                                <span className="text-xs font-semibold tracking-wide text-gray-500 uppercase">Diskaun {i + 1}</span>
                                                <span className="ml-2 text-xs text-gray-500">- {rm(amounts[i])}</span>
                                                <span className="ml-auto"><Action danger label={`Buang diskaun ${i + 1}`} onClick={() => set({ discounts: e.discounts.filter((_, j) => j !== i) })}>Buang</Action></span>
                                            </div>
                                            <Text label="Label diskaun" value={d.label} onChange={(v) => setDiscount(i, { label: v })} />
                                            <div className="grid items-end gap-3 sm:grid-cols-2">
                                                <Select label="Jenis" value={d.type} options={[{ value: 'fixed', label: 'Jumlah (RM)' }, { value: 'percent', label: 'Peratus (%) daripada subtotal' }]}
                                                    onChange={(v) => setDiscount(i, { type: v as Discount['type'], value: 0 })} />
                                                <Text label={d.type === 'fixed' ? 'Nilai (RM)' : 'Nilai (%)'} type="number" currency={d.type === 'fixed'} step="0.01"
                                                    value={d.value / 100} onChange={(v) => setDiscount(i, { value: parseRM(v) })} />
                                            </div>
                                        </div>
                                    ))}
                                    {e.discounts.length < MAX_DISCOUNTS && (
                                        <Action onClick={() => set({ discounts: [...e.discounts, { label: '', type: 'fixed', value: 0 }] })}>+ Diskaun</Action>
                                    )}
                                    <p className="text-xs text-gray-500">Label pilihan, contoh "Diskaun khas"; kosong = "Diskaun". Setiap peratus dikira daripada subtotal. Maksimum {MAX_DISCOUNTS}.</p>
                                    <dl className="space-y-1 text-sm">
                                        <div className="flex justify-between"><dt>Subtotal</dt><dd>{rm(subtotal)}</dd></div>
                                        {e.discounts.map((d, i) => (
                                            <div key={i} className="flex justify-between"><dt>{d.label || 'Diskaun'}{d.type === 'percent' ? ` (${d.value / 100}%)` : ''}</dt><dd>- {rm(amounts[i])}</dd></div>
                                        ))}
                                        {depositCredit > 0 && <div className="flex justify-between"><dt>Tolak deposit</dt><dd>- {rm(depositCredit)}</dd></div>}
                                        <div className="flex justify-between border-t border-gray-950/5 pt-1 font-semibold dark:border-white/10"><dt>Jumlah</dt><dd>{rm(subtotal - discount - depositCredit)}</dd></div>
                                    </dl>
                                </div>
                                {e.kind === 'quotation' && (
                                    <div className="admin-card space-y-3 md:col-span-2">
                                        <h3 className="admin-card-title">Pelan ansuran</h3>
                                        {current?.status === 'sent' ? (
                                            <p className="text-sm text-gray-500">{e.installments ? 'Pelan dikunci selepas sebut harga dihantar.' : 'Tiada pelan ansuran.'}</p>
                                        ) : !e.installments ? (
                                            <>
                                                <p className="text-sm text-gray-500">Tiada. Klien bayar sekali, atau deposit + baki.</p>
                                                <Action onClick={() => set({ installments: splitInstallments(total, 3, new Date().toISOString().slice(0, 10)) })}>+ Pelan ansuran</Action>
                                            </>
                                        ) : (
                                            <>
                                                <div className="flex flex-wrap items-end gap-3">
                                                    <Select label="Bilangan ansuran" value={String(e.installments.length)}
                                                        options={Array.from({ length: MAX_INSTALLMENTS - 1 }, (_, i) => ({ value: String(i + 2), label: `${i + 2} kali` }))}
                                                        onChange={(v) => set({ installments: splitInstallments(total, Number(v), e.installments![0]!.dueDate) })} />
                                                    <Action onClick={() => set({ installments: splitInstallments(total, e.installments!.length, e.installments![0]!.dueDate) })}>Bahagi sama rata</Action>
                                                    <Action danger onClick={() => set({ installments: null })}>Buang pelan</Action>
                                                </div>
                                                {e.installments.map((p, i) => (
                                                    <div key={i} className="grid items-end gap-3 sm:grid-cols-[8rem_1fr_1fr]">
                                                        <span className="pb-2 text-sm font-medium">Ansuran {i + 1}/{e.installments!.length}</span>
                                                        <Text label="Jumlah (RM)" type="number" currency step="0.01" value={p.amountSen / 100}
                                                            onChange={(v) => set({ installments: e.installments!.map((x, j) => (j === i ? { ...x, amountSen: parseRM(v) } : x)) })} />
                                                        <Text label="Tarikh akhir" type="date" value={p.dueDate}
                                                            onChange={(v) => set({ installments: e.installments!.map((x, j) => (j === i ? { ...x, dueDate: v } : x)) })} />
                                                    </div>
                                                ))}
                                                {planSum !== total && <p role="alert" className="text-sm text-red-600">Jumlah ansuran {rm(planSum)} mesti sama dengan jumlah {rm(total)} - tekan Bahagi sama rata atau ubah satu ansuran.</p>}
                                                <p className="text-xs text-gray-500">Dicetak pada sebut harga sebagai jadual bayaran. Selepas klien terima, setiap ansuran jadi satu invois "Ansuran n/{e.installments.length}"; ansuran akhir ditolak semua ansuran sebelumnya.</p>
                                            </>
                                        )}
                                    </div>
                                )}
                                <div className="admin-card space-y-3">
                                    <h3 className="admin-card-title">Nota</h3>
                                    <Text label="Nota pada dokumen" value={e.notes} onChange={(v) => set({ notes: v })} />
                                    <Text label="Arahan bayaran" value={e.paymentInstructions} onChange={(v) => set({ paymentInstructions: v })} />
                                    {needsReason && <Text label="Sebab perubahan (wajib)" required value={e.reason} onChange={(v) => set({ reason: v })} />}
                                </div>
                            </div>
                        )}
                        {tab === 'preview' && !wide && preview}
                    </div>
                    {wide && <div className="sticky top-4">{preview}</div>}
                </div>,
            )}
            <div className="sticky bottom-0 z-30 -mx-1 rounded-xl border border-gray-950/5 bg-white/90 px-4 py-3 shadow-sm backdrop-blur dark:border-white/10 dark:bg-gray-950/90">
                <div className="flex items-center justify-end gap-2">
                    <span className="mr-auto text-sm">Jumlah <strong>{rm(subtotal - discount - depositCredit)}</strong></span>
                    <a href={current ? viewUrl(current.id) : '/admin/invoices'} className="admin-btn admin-btn-sm admin-btn-secondary">Batal</a>
                    <Primary disabled={busy || (!!current && !dirty)} onClick={save}>{busy ? 'Menyimpan…' : 'Simpan'}</Primary>
                </div>
            </div>
        </div>
    )
}
