// The list page's set-up tabs: Klien, Syarikat (business profiles, logo, the AI switch) and Katalog (groups +
// products with subitems). Each is a standard DataTable; a row (or its pencil) opens the form in its place.
import { useEffect, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Pencil, Plus } from 'lucide-react'
import { DataTable } from '../../ui/DataTable'
import { Select } from '../../ui/Select'
import { AdminAction, AdminBadge, CellPrimary, CellSecondary, CellText, RowActions } from '../../ui/admin/primitives'
import { rm } from '../../../lib/money'
import { decimalToUnits, lineAmountSen } from '../../../lib/invoice-money'
import { aiSettingsService, type Feature } from '../../../lib/ai-settings'
import { FeaturesCard } from '../FeatureSwitches'
import { emptyBusiness, emptyClient, emptyProduct, pickBusiness, pickClient } from '../../../lib/invoice-editor'
import { invoicesService as api, type Business, type Client, type Group, type InvoiceList, type Product } from '../../../lib/invoices'
import { Text, field } from './fields'
import { Action } from './ui'

type Props = { data: InvoiceList | null; busy: boolean; run: (fn: () => Promise<unknown>, msg?: string) => Promise<unknown>; onDirty: (dirty: boolean) => void; mayLeave: () => Promise<boolean> }
const parseRM = (v: string) => decimalToUnits(v, 2)
const productPrice = (p: Product) =>
    p.children.length ? p.children.reduce((n, item) => n + (item.type === 'charge' ? lineAmountSen(item.quantityMilli, item.unitPriceSen) : 0), 0) : p.unitPriceSen
const ARCHIVE = [{ value: 'active', label: 'Aktif' }, { value: 'archived', label: 'Diarkib' }, { value: 'all', label: 'Semua' }]
const byArchive = <T extends { archived: number }>(rows: T[], show: string) => rows.filter((r) => show === 'all' || (show === 'archived') === !!r.archived)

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

function NewButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button type="button" className="admin-btn admin-btn-sm admin-btn-primary" onClick={onClick}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {label}
        </button>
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
const statusBadge = (archived: number) => <AdminBadge variant={archived ? 'neutral' : 'success'} dot>{archived ? 'Diarkib' : 'Aktif'}</AdminBadge>
const editColumn = <T extends { name: string }>(open: (row: T) => void): ColumnDef<T> => ({
    id: 'actions', header: '', size: 60, enableSorting: false,
    cell: ({ row }) => <RowActions><AdminAction onClick={() => open(row.original)} label={`Ubah ${row.original.name}`} icon={Pencil} /></RowActions>,
})

export function ClientsTab({ data, busy, run, onDirty, mayLeave }: Props) {
    const form = useForm<Client>(onDirty)
    const client = form.value
    const [show, setShow] = useState('active')
    const labels = { name: 'Nama', registrationNo: 'No. pendaftaran', address: 'Alamat', contactPerson: 'Nama contact', email: 'E-mel', phone: 'Telefon', notes: 'Nota dalaman' } as const
    const edit = async (c: Client) => { if (await mayLeave()) form.open({ ...c }) }
    if (client)
        return (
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
        )
    const contactLine = (c: Client) => [c.email, c.phone].filter(Boolean).join(' · ')
    const columns: ColumnDef<Client>[] = [
        { accessorKey: 'name', header: 'Klien', cell: ({ row }) => <div className="min-w-0"><CellPrimary>{row.original.name}</CellPrimary><CellSecondary>{row.original.registrationNo || '-'}</CellSecondary></div> },
        {
            id: 'contact', header: 'Hubungan', accessorFn: (c) => `${c.contactPerson} ${contactLine(c)}`,
            cell: ({ row }) => <div className="min-w-0"><CellText>{row.original.contactPerson || '-'}</CellText>{contactLine(row.original) && <CellSecondary>{contactLine(row.original)}</CellSecondary>}</div>,
        },
        { id: 'status', header: 'Status', size: 110, accessorFn: (c) => (c.archived ? 'Diarkib' : 'Aktif'), cell: ({ row }) => statusBadge(row.original.archived) },
        editColumn(edit),
    ]
    return (
        <div className="space-y-4">
            <NewButton label="Klien baru" onClick={() => void edit({ ...emptyClient })} />
            <DataTable locale="ms" columns={columns} data={byArchive(data?.clients ?? [], show)} isLoading={!data} onRowClick={(c) => void edit(c)}
                emptyTitle="Belum ada klien" emptyDescription="Klien yang disimpan boleh dipilih dalam sebut harga dan invois."
                filters={<Select ariaLabel="Tapis ikut status" className="w-36" value={show} options={ARCHIVE} onChange={(v) => setShow(String(v))} />} />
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
    const edit = async (b: Business) => { if (await mayLeave()) form.open({ ...b }) }
    if (business)
        return (
            <form className="admin-card grid gap-3 md:grid-cols-2" onSubmit={(e) => {
                e.preventDefault()
                void run(async () => {
                    await api.saveEntity('businesses', pickBusiness(business), business.id)
                    form.open(null)
                }, 'Syarikat disimpan')
            }}>
                <h3 className="admin-card-title md:col-span-2">{business.id ? `Ubah ${business.name}` : 'Syarikat baru'}</h3>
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
        )
    const columns: ColumnDef<Business>[] = [
        { accessorKey: 'name', header: 'Syarikat', cell: ({ row }) => <div className="min-w-0"><CellPrimary>{row.original.name}</CellPrimary><CellSecondary>{row.original.registrationNo || '-'}</CellSecondary></div> },
        {
            id: 'bank', header: 'Bank', accessorFn: (b) => b.bankName,
            cell: ({ row }) => <div className="min-w-0"><CellText>{row.original.bankName || '-'}</CellText>{row.original.bankAccountNo && <CellSecondary mono>{row.original.bankAccountNo}</CellSecondary>}</div>,
        },
        {
            id: 'logo', header: 'Logo', size: 100, accessorFn: (b) => (b.logoKey ? 'Ada' : 'Tiada'),
            cell: ({ row }) => <AdminBadge variant={row.original.logoKey ? 'success' : 'neutral'}>{row.original.logoKey ? 'Ada' : 'Tiada'}</AdminBadge>,
        },
        editColumn(edit),
    ]
    return (
        <div className="space-y-4">
            <InvoiceAiSwitch />
            <NewButton label="Syarikat baru" onClick={() => void edit({ ...emptyBusiness })} />
            <DataTable locale="ms" columns={columns} data={data?.businesses ?? []} isLoading={!data} onRowClick={(b) => void edit(b)}
                emptyTitle="Belum ada profil syarikat" emptyDescription="Nama, alamat dan bank anda yang dicetak pada setiap dokumen." />
        </div>
    )
}

export function CatalogTab({ data, busy, run, onDirty, mayLeave }: Props) {
    const form = useForm<Product>(onDirty)
    const product = form.value
    const [groupName, setGroupName] = useState(''),
        [show, setShow] = useState('active'),
        [group, setGroup] = useState('all')
    const groups = data?.groups ?? []
    const setChild = (i: number, patch: Partial<Product['children'][number]>) =>
        product && form.set({ ...product, children: product.children.map((x, j) => (i === j ? { ...x, ...patch } : x)) })
    const edit = async (p: Product) => { if (await mayLeave()) form.open({ ...p, children: p.children.map((x) => ({ ...x })) }) }
    if (product)
        return (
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
                <h3 className="admin-card-title">{product.id ? `Ubah ${product.name}` : 'Produk / servis baru'}</h3>
                <div className="grid gap-3 md:grid-cols-2">
                    <Text label="Nama" required value={product.name} onChange={(v) => form.set({ ...product, name: v })} />
                    <Select label="Kumpulan" value={product.groupId || ''}
                        options={[{ value: '', label: 'Tiada kumpulan' }, ...groups.filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name }))]}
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
                        <Action danger onClick={() => form.set({ ...product, children: product.children.filter((_, j) => i !== j) })}>Buang</Action>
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
        )
    const groupOf = (p: Product) => groups.find((g) => g.id === p.groupId)?.name || 'Tiada kumpulan'
    const columns: ColumnDef<Product>[] = [
        {
            accessorKey: 'name', header: 'Produk / servis',
            cell: ({ row }) => <div className="min-w-0"><CellPrimary>{row.original.name}</CellPrimary>{row.original.description && <CellSecondary>{row.original.description}</CellSecondary>}</div>,
        },
        { id: 'group', header: 'Kumpulan', accessorFn: groupOf, cell: ({ row }) => <CellText>{groupOf(row.original)}</CellText> },
        { id: 'items', header: 'Subitem', size: 90, accessorFn: (p) => p.children.length, cell: ({ row }) => <CellText>{row.original.children.length || '-'}</CellText> },
        { id: 'price', header: 'Harga', size: 130, accessorFn: productPrice, cell: ({ row }) => <CellText mono>{rm(productPrice(row.original))}</CellText> },
        { id: 'status', header: 'Status', size: 110, accessorFn: (p) => (p.archived ? 'Diarkib' : 'Aktif'), cell: ({ row }) => statusBadge(row.original.archived) },
        editColumn(edit),
    ]
    const products = byArchive(data?.products ?? [], show).filter((p) => group === 'all' || String(p.groupId ?? '') === group)
    return (
        <div className="space-y-4">
            <NewButton label="Produk / servis baru" onClick={() => void edit({ ...emptyProduct, children: [] })} />
            <DataTable locale="ms" columns={columns} data={products} isLoading={!data} onRowClick={(p) => void edit(p)}
                emptyTitle="Katalog kosong" emptyDescription="Produk dan servis yang disimpan boleh ditambah ke dokumen dengan satu klik."
                filters={<>
                    <Select ariaLabel="Tapis ikut kumpulan" className="w-44" value={group}
                        options={[{ value: 'all', label: 'Semua kumpulan' }, { value: '', label: 'Tiada kumpulan' }, ...groups.map((g) => ({ value: String(g.id), label: g.name }))]}
                        onChange={(v) => setGroup(String(v))} />
                    <Select ariaLabel="Tapis ikut status" className="w-36" value={show} options={ARCHIVE} onChange={(v) => setShow(String(v))} />
                </>} />
            <section className="admin-card space-y-3">
                <h3 className="admin-card-title">Kumpulan</h3>
                <div className="flex flex-wrap gap-2">
                    {groups.map((g: Group) => (
                        <span key={g.id} className="inline-flex items-center gap-1 rounded-full bg-gray-950/5 py-0.5 pr-2 pl-1 text-sm dark:bg-white/10">
                            <button type="button" className="rounded-full px-2 py-0.5 hover:bg-gray-950/5" title="Tukar nama" onClick={() => {
                                const name = window.prompt('Nama kumpulan', g.name)
                                if (name) void run(() => api.saveEntity('groups', { name, archived: g.archived }, g.id), 'Kumpulan disimpan')
                            }}>{g.name}{g.archived ? ' (diarkib)' : ''}</button>
                            <button type="button" className="text-xs text-sky-700 underline dark:text-sky-300"
                                onClick={() => void run(() => api.saveEntity('groups', { name: g.name, archived: g.archived ? 0 : 1 }, g.id), g.archived ? 'Kumpulan dipulihkan' : 'Kumpulan diarkibkan')}>
                                {g.archived ? 'Pulihkan' : 'Arkib'}
                            </button>
                        </span>
                    ))}
                    {!groups.length && <span className="text-sm text-gray-500">Belum ada kumpulan.</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <input className="admin-input max-w-xs" value={groupName} placeholder="Nama kumpulan baru" aria-label="Nama kumpulan baru" onChange={(e) => setGroupName(e.target.value)} />
                    <Action disabled={!groupName.trim()} onClick={() => run(async () => {
                        await api.saveEntity('groups', { name: groupName, archived: 0 })
                        setGroupName('')
                    }, 'Kumpulan ditambah')}>+ Kumpulan</Action>
                </div>
            </section>
        </div>
    )
}
