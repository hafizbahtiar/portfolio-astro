// "Perbelanjaan" tab: the expense log (money out) with receipt photos. Photos from Telegram arrive through the AI
// chat's Apply card; here the owner adds by hand (photo optional), edits, deletes and opens a receipt.
import { useEffect, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '../../ui/DataTable'
import { Select } from '../../ui/Select'
import { rm } from '../../../lib/money'
import { todayMY } from '../../../lib/date-my'
import { confirmDialog, showToast } from '../../../lib/admin-ui'
import { invoicesService as api } from '../../../lib/invoices'
import { EXPENSE_CATEGORY_LABEL, EXPENSE_CATEGORY_ORDER, expensePayload, expenseToForm, saveExpenseConfirmed, type Expense, type ExpenseForm, type ExpenseList, expenseSavedToast } from '../../../lib/expenses'
import { Field, Text, field } from './fields'
import { MONTHS } from './FlowCards'

const LABELS = EXPENSE_CATEGORY_LABEL
const blank = (): ExpenseForm => ({ expenseDate: todayMY(), vendor: '', amount: '', category: 'other', notes: '' })
type Editing = { id?: number; version?: number; form: ExpenseForm; base: string; hasPhoto: boolean; file: File | null; uploaded: { file: File; id: string } | null; removePhoto: boolean }

async function openPhoto(id: number) {
    const blob = await api.expensePhoto(id)
    if (!blob) return showToast({ type: 'error', title: 'Gambar resit tidak dapat dibuka' })
    const url = URL.createObjectURL(blob)
    window.open(url, '_blank', 'noopener')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function ExpensesPanel({ onDirty, onChanged }: { onDirty: (dirty: boolean) => void; onChanged: () => void }) {
    const [year, setYear] = useState(() => Number(todayMY().slice(0, 4)))
    const [month, setMonth] = useState(0)
    const [category, setCategory] = useState('')
    const [list, setList] = useState<ExpenseList | null | 'error'>(null)
    const [editing, setEditing] = useState<Editing | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const dirty = !!editing && (JSON.stringify(editing.form) !== editing.base || !!editing.file || editing.removePhoto)
    useEffect(() => {
        onDirty(dirty)
    }, [dirty])
    useEffect(() => () => {
        onDirty(false)
    }, [])
    const load = () => {
        setList(null)
        return api.expenses(year, month || undefined, category || undefined).then((x) => setList(x ?? 'error'), () => setList('error'))
    }
    useEffect(() => { load() }, [year, month, category])

    const leave = async () =>
        !dirty || confirmDialog({ title: 'Perubahan belum disimpan', message: 'Tinggalkan tanpa menyimpan?', confirmText: 'Tinggalkan', cancelText: 'Teruskan edit', variant: 'danger' })
    const start = (e?: Expense) => {
        const form = e ? expenseToForm(e) : blank()
        setError('')
        setEditing({ id: e?.id, version: e?.version, form, base: JSON.stringify(form), hasPhoto: !!e?.hasPhoto, file: null, uploaded: null, removePhoto: false })
    }
    const set = (patch: Partial<ExpenseForm>) => setEditing((x) => (x ? { ...x, form: { ...x.form, ...patch } } : x))
    const save = async () => {
        if (!editing || busy) return
        setBusy(true)
        setError('')
        try {
            const payload = expensePayload(editing.form)
            // Upload once per chosen file: a retry after a failed save reuses the pending photo.
            let photoId: string | null | undefined = editing.removePhoto ? null : undefined
            if (editing.file) {
                const id = editing.uploaded?.file === editing.file ? editing.uploaded.id : await api.uploadExpensePhoto(editing.file)
                setEditing((x) => (x ? { ...x, uploaded: { file: editing.file!, id } } : x))
                photoId = id
            }
            const saved = await saveExpenseConfirmed((p) => api.saveExpense(p, editing.id, editing.version).then((x) => { if (!x) throw Error('Sesi tamat. Sila log masuk dan cuba lagi.'); return x }), { ...payload, ...(photoId === undefined ? {} : { photoId }) }, (message) =>
                confirmDialog({ title: 'Resit yang sama?', message: `${message} Rekod sekali lagi hanya jika ini resit lain.`, confirmText: 'Rekod sekali lagi', cancelText: 'Batal' }))
            if (saved === null) return // the owner chose not to record the same receipt again
            setEditing(null)
            showToast(expenseSavedToast(saved, !!editing.id))
            await load()
            onChanged()
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Perbelanjaan tidak dapat disimpan')
        } finally {
            setBusy(false)
        }
    }
    const remove = async (e: Expense) => {
        const ok = await confirmDialog({
            title: 'Padam perbelanjaan?',
            message: `${e.vendor}, ${rm(e.amountSen)} pada ${e.expenseDate}${e.hasPhoto ? ' - gambar resitnya juga dipadam' : ''}. Tindakan ini tidak boleh diundur.`,
            confirmText: 'Padam', cancelText: 'Batal', variant: 'danger',
        })
        if (!ok) return
        try {
            await api.deleteExpense(e.id, e.version)
            showToast({ type: 'success', title: 'Perbelanjaan dipadam' })
            await load()
            onChanged()
        } catch (err) {
            showToast({ type: 'error', title: err instanceof Error ? err.message : 'Tidak dapat dipadam' })
        }
    }

    const columns: ColumnDef<Expense>[] = [
        { accessorKey: 'expenseDate', header: 'Tarikh' },
        { accessorKey: 'vendor', header: 'Pembekal' },
        { accessorKey: 'category', header: 'Kategori', cell: ({ row }) => LABELS[row.original.category] ?? row.original.category },
        { accessorKey: 'amountSen', header: 'Amaun', cell: ({ row }) => <span className="tabular-nums">{rm(row.original.amountSen)}</span> },
        {
            id: 'photo', header: 'Resit',
            cell: ({ row }) => row.original.hasPhoto
                ? <button type="button" className="text-sky-700 underline dark:text-sky-400" onClick={() => openPhoto(row.original.id)}>Lihat</button>
                : <span className="text-gray-400">-</span>,
        },
        {
            id: 'actions', header: '',
            cell: ({ row }) => (
                <div className="flex justify-end gap-2">
                    <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" onClick={async () => (await leave()) && start(row.original)}>Ubah</button>
                    <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" onClick={() => remove(row.original)}>Padam</button>
                </div>
            ),
        },
    ]

    if (editing)
        return (
            <section className="admin-card space-y-4" aria-label="Borang perbelanjaan">
                <h3 className="admin-card-title">{editing.id ? 'Ubah perbelanjaan' : 'Perbelanjaan baru'}</h3>
                {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                    <Text label="Tarikh" type="date" value={editing.form.expenseDate} onChange={(v) => set({ expenseDate: v })} required />
                    <Text label="Pembekal / kedai" value={editing.form.vendor} onChange={(v) => set({ vendor: v })} required />
                    <Text label="Amaun (RM)" type="number" currency value={editing.form.amount} onChange={(v) => set({ amount: v })} required />
                    <Select
                        label="Kategori"
                        value={editing.form.category}
                        options={EXPENSE_CATEGORY_ORDER.map((c) => ({ value: c, label: LABELS[c] }))}
                        onChange={(v) => set({ category: String(v) })}
                    />
                </div>
                <Field label="Nota (pilihan)">
                    <textarea className={field} rows={2} maxLength={1000} value={editing.form.notes} onChange={(e) => set({ notes: e.target.value })} />
                </Field>
                <Field label="Gambar resit (JPEG, PNG atau WebP, maksimum 5 MB)">
                    <div className="space-y-2">
                        {editing.hasPhoto && !editing.removePhoto && !editing.file && (
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span>Gambar resit ada.</span>
                                <button type="button" className="text-sky-700 underline dark:text-sky-400" onClick={() => openPhoto(editing.id!)}>Lihat</button>
                                <button type="button" className="text-red-700 underline dark:text-red-400" onClick={() => setEditing({ ...editing, removePhoto: true })}>Buang gambar</button>
                            </div>
                        )}
                        {editing.removePhoto && (
                            <p className="text-sm text-amber-700 dark:text-amber-400">
                                Gambar akan dibuang semasa simpan.{' '}
                                <button type="button" className="underline" onClick={() => setEditing({ ...editing, removePhoto: false })}>Batal</button>
                            </p>
                        )}
                        <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="block text-sm"
                            onChange={(e) => {
                                const file = e.currentTarget.files?.[0] ?? null
                                if (file && file.size > 5 * 1024 * 1024) {
                                    showToast({ type: 'warning', title: 'Gambar melebihi 5 MB' })
                                    e.currentTarget.value = ''
                                    return
                                }
                                setEditing({ ...editing, file, removePhoto: false })
                            }}
                        />
                    </div>
                </Field>
                <div className="flex flex-wrap gap-2">
                    <button type="button" className="admin-btn admin-btn-sm admin-btn-primary" disabled={busy} onClick={save}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
                    <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" disabled={busy} onClick={async () => (await leave()) && setEditing(null)}>Batal</button>
                </div>
            </section>
        )

    const data = list && list !== 'error' ? list : null
    return (
        <section className="space-y-4" aria-label="Perbelanjaan">
            <div className="flex flex-wrap items-end gap-2">
                <button type="button" className="admin-btn admin-btn-sm admin-btn-primary" onClick={() => start()}>+ Perbelanjaan baru</button>
                <div className="ml-auto flex flex-wrap items-end gap-2">
                    <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" aria-label="Tahun sebelum" onClick={() => setYear(year - 1)}>←</button>
                    <span className="px-1 text-sm font-medium tabular-nums">{year}</span>
                    <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" aria-label="Tahun berikut" onClick={() => setYear(year + 1)}>→</button>
                    <div className="w-32">
                        <Select label="Bulan" value={month} options={[{ value: 0, label: 'Semua' }, ...MONTHS.map((m, i) => ({ value: i + 1, label: m }))]} onChange={(v) => setMonth(Number(v))} />
                    </div>
                    <div className="w-48">
                        <Select label="Kategori" value={category} options={[{ value: '', label: 'Semua' }, ...EXPENSE_CATEGORY_ORDER.map((c) => ({ value: c, label: LABELS[c] }))]} onChange={(v) => setCategory(String(v))} />
                    </div>
                </div>
            </div>
            {list === null && <p className="text-sm text-gray-500 dark:text-gray-400">Memuatkan…</p>}
            {list === 'error' && (
                <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                    Perbelanjaan tidak dapat dimuatkan. <button type="button" className="underline" onClick={load}>Cuba lagi</button>
                </p>
            )}
            {data && (
                <>
                    <div className="admin-card space-y-2">
                        <p className="text-sm">
                            Jumlah belanja{month ? ` ${MONTHS[month - 1]}` : ''} {year}: <strong className="tabular-nums">{rm(data.totalSen)}</strong>
                        </p>
                        {Object.keys(data.byCategory).length > 0 && (
                            <div className="flex flex-wrap gap-2 text-xs">
                                {EXPENSE_CATEGORY_ORDER.filter((c) => data.byCategory[c]).map((c) => (
                                    <span key={c} className="rounded-full bg-gray-100 px-2 py-1 dark:bg-gray-800">{LABELS[c]}: {rm(data.byCategory[c]!)}</span>
                                ))}
                            </div>
                        )}
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            Hantar gambar resit kepada bot Telegram pemilik - AI akan cadangkan kad Apply dengan gambar dilampirkan.
                        </p>
                    </div>
                    <DataTable locale="ms" columns={columns} data={data.items} emptyTitle="Belum ada perbelanjaan" />
                </>
            )}
        </section>
    )
}
