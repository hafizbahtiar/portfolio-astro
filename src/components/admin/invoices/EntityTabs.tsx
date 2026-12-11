// The list page's set-up tabs: Klien, Syarikat (business profiles, logo, the AI switch) and Katalog (groups +
// products with subitems). Each reports unsaved changes to the page.
import { useEffect, useState, type ReactNode } from 'react'
import { Select } from '../../ui/Select'
import { rm } from '../../../lib/money'
import { decimalToUnits, lineAmountSen } from '../../../lib/invoice-money'
import { aiSettingsService, type Feature } from '../../../lib/ai-settings'
import { FeaturesCard } from '../FeatureSwitches'
import { emptyBusiness, emptyClient, emptyProduct, pickBusiness, pickClient } from '../../../lib/invoice-editor'
import { invoicesService as api, type Business, type Client, type Group, type InvoiceList, type Product } from '../../../lib/invoices'
import { Text, field } from './fields'
import { Action } from './ui'

type Props = { data: InvoiceList; busy: boolean; run: (fn: () => Promise<unknown>, msg?: string) => Promise<unknown>; onDirty: (dirty: boolean) => void; mayLeave: () => Promise<boolean> }
const parseRM = (v: string) => decimalToUnits(v, 2)

/** The open form and whether it differs from what was opened. */
function useForm<T>(onDirty: (dirty: boolean) => void) {
    const [value, setValue] = useState<T | null>(null),
        [base, setBase] = useState('')
    const dirty = value !== null && JSON.stringify(value) !== base
    useEffect(() => onDirty(dirty), [dirty])
    useEffect(() => () => onDirty(false), [])
    return {
        value,
        set: setValue,
        open: (v: T | null) => {
            setValue(v)
            setBase(v === null ? '' : JSON.stringify(v))
        },
    }
}

function Card({ title, sub, onEdit }: { title: string; sub: ReactNode; onEdit: () => void }) {
    return (
        <div className="admin-card flex items-start justify-between gap-3">
            <div className="min-w-0">
                <strong className="block truncate">{title}</strong>
                <p className="text-sm text-gray-500 dark:text-gray-400">{sub}</p>
            </div>
            <Action onClick={onEdit}>Ubah</Action>
        </div>
    )
}
function FormButtons({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
    return (
        <div className="flex gap-2 md:col-span-2">
            <button className="admin-btn admin-btn-sm admin-btn-primary" disabled={busy}>Simpan</button>
            <Action onClick={onCancel}>Batal</Action>
        </div>
    )
}

export function ClientsTab({ data, busy, run, onDirty, mayLeave }: Props) {
    const form = useForm<Client>(onDirty)
    const client = form.value
    const labels = { name: 'Nama', registrationNo: 'No. pendaftaran', address: 'Alamat', contactPerson: 'Nama contact', email: 'E-mel', phone: 'Telefon', notes: 'Nota dalaman' } as const
    return (
        <div className="space-y-4">
            <Action onClick={async () => { if (await mayLeave()) form.open({ ...emptyClient }) }}>+ Klien baru</Action>
            {client && (
                <form className="admin-card grid gap-3 md:grid-cols-2" onSubmit={(e) => {
                    e.preventDefault()
                    void run(async () => {
                        await api.saveEntity('clients', pickClient(client), client.id)
                        form.open(null)
                    }, 'Klien disimpan')
                }}>
                    <h3 className="admin-card-title md:col-span-2">{client.id ? `Ubah ${client.name}` : 'Klien baru'}</h3>
                    {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
                        <Text key={k} label={labels[k]} value={client[k]} required={k === 'name'} multiline={k === 'address'} onChange={(v) => form.set({ ...client, [k]: v })} />
                    ))}
                    <label className="text-sm md:col-span-2">
                        <input type="checkbox" checked={client.archived === 1} onChange={(e) => form.set({ ...client, archived: e.target.checked ? 1 : 0 })} /> Arkib (sembunyi daripada pilihan)
                    </label>
                    <FormButtons busy={busy} onCancel={async () => { if (await mayLeave()) form.open(null) }} />
                </form>
            )}
            <div className="grid gap-3 md:grid-cols-2">
                {data.clients.map((c) => (
                    <Card key={c.id} title={c.name} sub={c.archived ? 'Diarkib' : c.email || c.phone || c.registrationNo || '-'}
                        onEdit={async () => { if (await mayLeave()) form.open({ ...c }) }} />
                ))}
            </div>
            {!data.clients.length && <p className="text-sm text-gray-500">Belum ada klien.</p>}
        </div>
    )
}

/** The owner switch that lets the AI chat use invoice tools (backend `invoice_ai_tools`, default off). */
function InvoiceAiSwitch() {
    const [features, setFeatures] = useState<Feature[] | null>(null)
    useEffect(() => {
        aiSettingsService.features().then((all) => setFeatures(all.filter((f) => f.group === 'invoices'))).catch(() => setFeatures([]))
    }, [])
    if (!features?.length) return null
    return <FeaturesCard title="AI chat" features={features} onSaved={(next) => setFeatures((all) => (all ?? []).map((f) => (f.code === next.code ? next : f)))} />
}

export function BusinessTab({ data, busy, run, onDirty, mayLeave }: Props) {
    const form = useForm<Business>(onDirty)
    const business = form.value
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
    const labels = { name: 'Nama', registrationNo: 'No. pendaftaran', address: 'Alamat', email: 'E-mel', phone: 'Telefon', bankName: 'Bank', bankAccountName: 'Nama akaun', bankAccountNo: 'No. akaun' } as const
    return (
        <div className="space-y-4">
            <InvoiceAiSwitch />
            <Action onClick={async () => { if (await mayLeave()) form.open({ ...emptyBusiness }) }}>+ Syarikat baru</Action>
            {business && (
                <form className="admin-card grid gap-3 md:grid-cols-2" onSubmit={(e) => {
                    e.preventDefault()
                    void run(async () => {
                        await api.saveEntity('businesses', pickBusiness(business), business.id)
                        form.open(null)
                    }, 'Syarikat disimpan')
                }}>
                    <h3 className="admin-card-title md:col-span-2">Maklumat syarikat</h3>
                    {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
                        <Text key={k} label={labels[k]} value={business[k]} required={k === 'name'} multiline={k === 'address'} onChange={(v) => form.set({ ...business, [k]: v })} />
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
                                                form.set({ ...business, logoKey })
                                            }, 'Logo dimuat naik')
                                        }} />
                                </label>
                                {business.logoKey && <Action onClick={() => void run(async () => {
                                    await api.removeLogo(business.id!)
                                    form.set({ ...business, logoKey: null })
                                }, 'Logo dibuang')}>Buang logo</Action>}
                                <p className="text-sm">Dokumen yang telah dikeluarkan kekal menggunakan logo asal.</p>
                            </>
                        ) : <p className="text-sm">Simpan profil syarikat dahulu untuk memuat naik logo.</p>}
                    </div>
                    <FormButtons busy={busy} onCancel={async () => { if (await mayLeave()) form.open(null) }} />
                </form>
            )}
            <div className="grid gap-3 md:grid-cols-2">
                {data.businesses.map((b) => (
                    <Card key={b.id} title={b.name} sub={b.registrationNo || '-'} onEdit={async () => { if (await mayLeave()) form.open({ ...b }) }} />
                ))}
            </div>
        </div>
    )
}

export function CatalogTab({ data, busy, run, onDirty, mayLeave }: Props) {
    const form = useForm<Product>(onDirty)
    const product = form.value
    const [groupName, setGroupName] = useState('')
    const setChild = (i: number, patch: Partial<Product['children'][number]>) =>
        product && form.set({ ...product, children: product.children.map((x, j) => (i === j ? { ...x, ...patch } : x)) })
    return (
        <div className="space-y-4">
            <div className="admin-card space-y-3">
                <h3 className="admin-card-title">Kumpulan produk / servis</h3>
                <div className="flex flex-wrap gap-2">
                    {data.groups.map((g: Group) => (
                        <span key={g.id} className="inline-flex items-center gap-1 rounded-full bg-gray-950/5 py-0.5 pr-2 pl-1 text-sm dark:bg-white/10">
                            <button type="button" className="rounded-full px-2 py-0.5 hover:bg-gray-950/5" onClick={() => {
                                const name = window.prompt('Nama kumpulan', g.name)
                                if (name) void run(() => api.saveEntity('groups', { name, archived: g.archived }, g.id), 'Kumpulan disimpan')
                            }}>{g.name}{g.archived ? ' (diarkib)' : ''}</button>
                            <button type="button" className="text-xs text-sky-700 underline dark:text-sky-300"
                                onClick={() => void run(() => api.saveEntity('groups', { name: g.name, archived: g.archived ? 0 : 1 }, g.id), g.archived ? 'Kumpulan dipulihkan' : 'Kumpulan diarkibkan')}>
                                {g.archived ? 'Pulihkan' : 'Arkib'}
                            </button>
                        </span>
                    ))}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <input className="admin-input max-w-xs" value={groupName} placeholder="Nama kumpulan" aria-label="Nama kumpulan" onChange={(e) => setGroupName(e.target.value)} />
                    <Action disabled={!groupName.trim()} onClick={() => run(async () => {
                        await api.saveEntity('groups', { name: groupName, archived: 0 })
                        setGroupName('')
                    }, 'Kumpulan ditambah')}>+ Kumpulan</Action>
                </div>
            </div>
            <Action onClick={async () => { if (await mayLeave()) form.open({ ...emptyProduct, children: [] }) }}>+ Produk / servis</Action>
            {product && (
                <form className="admin-card space-y-4" onSubmit={(e) => {
                    e.preventDefault()
                    const payload = {
                        name: product.name, description: product.description, groupId: product.groupId, unitPriceSen: product.unitPriceSen, archived: product.archived,
                        children: product.children.map((c) => ({ title: c.title, description: c.description, type: c.type, quantityMilli: c.quantityMilli, unitPriceSen: c.unitPriceSen })),
                    }
                    void run(async () => {
                        await api.saveEntity('products', payload, product.id)
                        form.open(null)
                    }, 'Produk disimpan')
                }}>
                    <h3 className="admin-card-title">Produk / servis</h3>
                    <div className="grid gap-3 md:grid-cols-2">
                        <Text label="Nama" required value={product.name} onChange={(v) => form.set({ ...product, name: v })} />
                        <Select label="Kumpulan" value={product.groupId || ''}
                            options={[{ value: '', label: 'Tiada kumpulan' }, ...data.groups.filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name }))]}
                            onChange={(v) => form.set({ ...product, groupId: v ? Number(v) : null })} />
                        <Text label="Penerangan" value={product.description} onChange={(v) => form.set({ ...product, description: v })} />
                        <Text label="Harga (RM)" type="number" currency step="0.01" value={product.unitPriceSen / 100} onChange={(v) => form.set({ ...product, unitPriceSen: parseRM(v) })} />
                    </div>
                    <p className="text-sm text-gray-500">Jika ada subitem, harga kumpulan dikira daripada subitem.</p>
                    {product.children.map((line, i) => (
                        <div key={i} className="grid items-end gap-3 rounded-lg border border-gray-200 p-3 md:grid-cols-[1fr_1fr_8rem_10rem_auto] dark:border-gray-700">
                            <Text label="Nama subitem" value={line.title} onChange={(v) => setChild(i, { title: v })} />
                            <Text label="Penerangan" value={line.description} onChange={(v) => setChild(i, { description: v })} />
                            <Text label="Kuantiti" type="number" step="0.001" value={line.quantityMilli / 1000} onChange={(v) => setChild(i, { quantityMilli: decimalToUnits(v, 3) })} />
                            <Text label="Harga (RM)" type="number" currency step="0.01" value={line.unitPriceSen / 100} onChange={(v) => setChild(i, { unitPriceSen: parseRM(v) })} />
                            <Action onClick={() => form.set({ ...product, children: product.children.filter((_, j) => i !== j) })}>Buang</Action>
                        </div>
                    ))}
                    <div className="flex flex-wrap items-center gap-3">
                        <Action onClick={() => form.set({ ...product, children: [...product.children, { title: '', description: '', type: 'charge', quantityMilli: 1000, unitPriceSen: 0 }] })}>+ Subitem</Action>
                        <label className="text-sm">
                            <input type="checkbox" checked={product.archived === 1} onChange={(e) => form.set({ ...product, archived: e.target.checked ? 1 : 0 })} /> Arkib
                        </label>
                    </div>
                    <FormButtons busy={busy} onCancel={async () => { if (await mayLeave()) form.open(null) }} />
                </form>
            )}
            <div className="grid gap-3 md:grid-cols-2">
                {data.products.map((p) => (
                    <Card key={p.id} title={p.name}
                        sub={<>{data.groups.find((g) => g.id === p.groupId)?.name || 'Tiada kumpulan'} · {p.archived ? 'Diarkib'
                            : rm(p.children.length ? p.children.reduce((n, item) => n + (item.type === 'charge' ? lineAmountSen(item.quantityMilli, item.unitPriceSen) : 0), 0) : p.unitPriceSen)}</>}
                        onEdit={async () => { if (await mayLeave()) form.open({ ...p, children: p.children.map((x) => ({ ...x })) }) }} />
                ))}
            </div>
        </div>
    )
}
