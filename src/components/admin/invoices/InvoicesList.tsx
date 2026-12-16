// /admin/invoices: tabs Dokumen | CR | Ringkasan | Perbelanjaan | Klien | Katalog | Syarikat. A document row opens its own page.
import { useEffect, useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Eye, Pencil } from 'lucide-react'
import { DataTable } from '../../ui/DataTable'
import { Select } from '../../ui/Select'
import { AdminAction, AdminBadge, CellPrimary, CellSecondary, CellText, RowActions } from '../../ui/admin/primitives'
import { todayMY } from '../../../lib/date-my'
import { rm } from '../../../lib/money'
import { downloadCsv, expensesCsv, invoicesCsv, paymentsCsv } from '../../../lib/invoice-csv'
import { LIST_TABS, STATUS_LABEL, balanceSen, canEdit, docLabel, editUrl, listTab, statusText, statusVariant, viewUrl, type ListTab } from '../../../lib/invoice-editor'
import { invoicesService as api, type BillingSummary, type DocKind, type Invoice, type InvoiceList } from '../../../lib/invoices'
import { ExpensesPanel } from './ExpensesPanel'
import { ChangeRequestsTab } from './ChangeRequests'
import { BusinessTab, CatalogTab, ClientsTab } from './EntityTabs'
import { ActionPanel, FlowGuide, NextStepChip, StatusGuide, SummaryCard, askText, kindLabel } from './FlowCards'
import { ErrorNote, Tabs, useAi, useRun, useUnsavedGuard } from './ui'

const KINDS = [
    { value: 'all', label: 'Semua jenis' },
    { value: 'quotation', label: 'Sebut harga' },
    { value: 'invoice', label: 'Invois' },
    { value: 'credit_note', label: 'Nota kredit' },
]
const STATUSES = [
    { value: 'all', label: 'Semua status' },
    { value: 'action', label: 'Perlu tindakan' },
    ...(['draft', 'sent', 'accepted', 'rejected', 'issued', 'void'] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] })),
]

export function InvoicesList() {
    const [data, setData] = useState<InvoiceList | null>(null),
        [tab, setTabState] = useState<ListTab>(() => listTab(location.search)),
        [kind, setKind] = useState<'all' | DocKind>('all'),
        [status, setStatus] = useState('all'),
        [guide, setGuide] = useState(false),
        [dirty, setDirty] = useState(false),
        [summaryYear, setSummaryYear] = useState(() => Number(todayMY().slice(0, 4))),
        [summary, setSummary] = useState<BillingSummary | null | 'error'>(null)
    const reload = async () => {
        const result = await api.list()
        if (result) setData(result)
    }
    const { busy, error, setError, run } = useRun(reload)
    const guard = useUnsavedGuard(dirty)
    const ai = useAi()
    useEffect(() => {
        reload().catch((e) => setError(e.message))
    }, [])
    useEffect(() => {
        if (tab !== 'summary') return
        let live = true
        setSummary(null)
        api.summary(summaryYear).then((x) => live && setSummary(x ?? 'error')).catch(() => live && setSummary('error'))
        return () => { live = false }
    }, [summaryYear, data, tab])
    const setTab = async (next: ListTab) => {
        if (next === tab || !(await guard.mayLeave())) return
        setDirty(false)
        setTabState(next)
        const url = new URL(location.href)
        if (next === 'documents') url.searchParams.delete('tab')
        else url.searchParams.set('tab', next)
        history.replaceState(history.state, '', url)
    }
    const today = todayMY()
    const columns: ColumnDef<Invoice>[] = useMemo(() => [
        {
            id: 'number', header: 'Dokumen', accessorFn: (r) => `${docLabel(r)} ${kindLabel(r)}`,
            cell: ({ row }) => (
                <div className="min-w-0">
                    <CellPrimary>{docLabel(row.original)}</CellPrimary>
                    <CellSecondary>{kindLabel(row.original)}</CellSecondary>
                </div>
            ),
        },
        { id: 'client', header: 'Klien', accessorFn: (r) => r.client?.name || '-', cell: ({ getValue }) => <CellText>{String(getValue())}</CellText> },
        { id: 'date', header: 'Tarikh', size: 120, accessorFn: (r) => r.issueDate || '', cell: ({ row }) => <span className="whitespace-nowrap"><CellText mono>{row.original.issueDate || '-'}</CellText></span> },
        {
            id: 'status', header: 'Status', size: 190, accessorFn: (r) => statusText(r, today),
            cell: ({ row }) => <AdminBadge variant={statusVariant(row.original, today)} dot>{statusText(row.original, today)}</AdminBadge>,
        },
        {
            id: 'next', header: 'Langkah', accessorFn: (r) => r.nextStep?.title ?? '',
            cell: ({ row }) => (row.original.nextStep ? <NextStepChip step={row.original.nextStep} /> : <CellText>-</CellText>),
        },
        { id: 'total', header: 'Jumlah', size: 120, accessorFn: (r) => r.totalSen, cell: ({ row }) => <CellText mono>{rm(row.original.totalSen)}</CellText> },
        {
            id: 'balance', header: 'Baki', size: 120, accessorFn: (r) => balanceSen(r) ?? -1,
            cell: ({ row }) => { const b = balanceSen(row.original); return <CellText mono>{b === null ? '-' : rm(b)}</CellText> },
        },
        {
            id: 'actions', header: '', size: 90, enableSorting: false,
            cell: ({ row }) => (
                <RowActions>
                    <AdminAction href={viewUrl(row.original.id)} label={`Buka ${docLabel(row.original)}`} icon={Eye} />
                    {canEdit(row.original) && <AdminAction href={editUrl(row.original.id)} label={`Ubah ${docLabel(row.original)}`} icon={Pencil} />}
                </RowActions>
            ),
        },
    ], [today])
    const all = data?.invoices ?? []
    const needsAction = (x: Invoice) => x.nextStep?.tone === 'warn' || x.nextStep?.tone === 'action'
    const docs = all.filter((x) => (kind === 'all' || x.kind === kind) && (status === 'all' || (status === 'action' ? needsAction(x) : x.status === status)))
    const due = all.filter(needsAction).length
    return (
        <div className="space-y-5">
            {guard.element}
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" aria-expanded={guide} onClick={() => setGuide(!guide)}>
                    {guide ? 'Tutup panduan' : 'Panduan'}
                </button>
                <span className="ml-auto">{ai.button}</span>
            </div>
            {guide && (
                <div className="space-y-4">
                    <FlowGuide />
                    <StatusGuide />
                </div>
            )}
            <ErrorNote error={error} />
            {ai.wrap(
                <>
                    <Tabs label="Bahagian invois" tabs={LIST_TABS.map((t) => ({ ...t, count: t.id === 'documents' ? due : 0 }))} value={tab} onChange={(t) => void setTab(t)} />
                    {tab === 'documents' && due > 0 && (
                        <details className="group">
                            <summary className="cursor-pointer text-sm font-medium text-amber-700 dark:text-amber-400">Perlu tindakan ({due}) - buka senarai</summary>
                            <div className="mt-3">
                                <ActionPanel docs={all} onOpen={(id) => { location.href = viewUrl(id) }} onAsk={(x) => ai.ask(askText(x))} />
                            </div>
                        </details>
                    )}
                    {tab === 'documents' && (
                        <DataTable columns={columns} data={docs} locale="ms" isLoading={!data} onRowClick={(r) => { location.href = viewUrl(r.id) }}
                            emptyTitle="Tiada dokumen" emptyDescription="Mula dengan butang Sebut harga di atas."
                            filters={<>
                                <Select ariaLabel="Tapis ikut jenis" className="w-40" value={kind} options={KINDS} onChange={(v) => setKind(v as 'all' | DocKind)} />
                                <Select ariaLabel="Tapis ikut status" className="w-44" value={status} options={STATUSES} onChange={(v) => setStatus(String(v))} />
                            </>} />
                    )}
                    {tab === 'summary' && (
                        <SummaryCard summary={summary} year={summaryYear} onYear={setSummaryYear}
                            onExport={async (what) => {
                                const y = summaryYear
                                if (what === 'invoices') return downloadCsv(`invois-${y}.csv`, invoicesCsv(all, y))
                                if (what === 'payments') {
                                    const rows = await api.paymentsForYear(y)
                                    if (!rows) throw Error('Sesi tamat. Sila log masuk dan cuba lagi.')
                                    return downloadCsv(`bayaran-${y}.csv`, paymentsCsv(rows))
                                }
                                const list = await api.expenses(y)
                                if (!list) throw Error('Sesi tamat. Sila log masuk dan cuba lagi.')
                                downloadCsv(`perbelanjaan-${y}.csv`, expensesCsv(list.items))
                            }} />
                    )}
                    {tab === 'change_requests' && <ChangeRequestsTab />}
                    {tab === 'expenses' && <ExpensesPanel onDirty={setDirty} onChanged={() => reload().catch((e) => setError(e.message))} />}
                    {tab === 'clients' && <ClientsTab data={data} busy={busy} run={run} onDirty={setDirty} mayLeave={guard.mayLeave} />}
                    {tab === 'catalog' && <CatalogTab data={data} busy={busy} run={run} onDirty={setDirty} mayLeave={guard.mayLeave} />}
                    {tab === 'business' && <BusinessTab data={data} busy={busy} run={run} onDirty={setDirty} mayLeave={guard.mayLeave} />}
                </>,
            )}
        </div>
    )
}
