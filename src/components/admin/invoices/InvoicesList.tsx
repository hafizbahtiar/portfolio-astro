// /admin/invoices: tabs Dokumen | Ringkasan | Perbelanjaan | Klien | Katalog | Syarikat. A document row opens its own page.
import { useEffect, useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '../../ui/DataTable'
import { todayMY } from '../../../lib/date-my'
import { rm } from '../../../lib/money'
import { downloadCsv, expensesCsv, invoicesCsv, paymentsCsv } from '../../../lib/invoice-csv'
import { LIST_TABS, balanceSen, docLabel, listTab, newUrl, statusText, viewUrl, type ListTab } from '../../../lib/invoice-editor'
import { invoicesService as api, type BillingSummary, type DocKind, type Invoice, type InvoiceList } from '../../../lib/invoices'
import { ExpensesPanel } from './ExpensesPanel'
import { BusinessTab, CatalogTab, ClientsTab } from './EntityTabs'
import { ActionPanel, FlowGuide, NextStepChip, StatusGuide, SummaryCard, askText, kindLabel } from './FlowCards'
import { ErrorNote, Tabs, useAi, useRun, useUnsavedGuard } from './ui'

const KINDS: { id: 'all' | DocKind; label: string }[] = [
    { id: 'all', label: 'Semua' },
    { id: 'quotation', label: 'Sebut harga' },
    { id: 'invoice', label: 'Invois' },
    { id: 'credit_note', label: 'Nota kredit' },
]

export function InvoicesList() {
    const [data, setData] = useState<InvoiceList | null>(null),
        [tab, setTabState] = useState<ListTab>(() => listTab(location.search)),
        [kind, setKind] = useState<'all' | DocKind>('all'),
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
            id: 'number', header: 'No.', accessorFn: (r) => docLabel(r),
            cell: ({ row }) => <a href={viewUrl(row.original.id)} className="font-semibold text-sky-700 hover:underline dark:text-sky-300">{docLabel(row.original)}</a>,
        },
        { id: 'kind', header: 'Jenis', accessorFn: (r) => kindLabel(r) },
        { id: 'client', header: 'Klien', accessorFn: (r) => r.client?.name || '-' },
        { id: 'date', header: 'Tarikh', accessorFn: (r) => r.issueDate || '-' },
        { id: 'status', header: 'Status', accessorFn: (r) => statusText(r, today) },
        {
            id: 'next', header: 'Langkah', accessorFn: (r) => r.nextStep?.title ?? '',
            cell: ({ row }) => (row.original.nextStep ? <NextStepChip step={row.original.nextStep} /> : '-'),
        },
        { id: 'total', header: 'Jumlah', accessorFn: (r) => r.totalSen, cell: ({ row }) => rm(row.original.totalSen) },
        {
            id: 'balance', header: 'Baki', accessorFn: (r) => balanceSen(r) ?? 0,
            cell: ({ row }) => { const b = balanceSen(row.original); return b === null ? '-' : rm(b) },
        },
    ], [today])
    if (!data) return <p role="status">{error || 'Memuatkan…'}</p>
    const docs = kind === 'all' ? data.invoices : data.invoices.filter((x) => x.kind === kind)
    const due = data.invoices.filter((x) => x.nextStep?.tone === 'warn' || x.nextStep?.tone === 'action').length
    return (
        <div className="space-y-5">
            {guard.element}
            <div className="flex flex-wrap items-center gap-2">
                <a href={newUrl('quotation')} className="admin-btn admin-btn-sm admin-btn-primary">+ Sebut harga</a>
                <a href={newUrl('invoice')} className="admin-btn admin-btn-sm admin-btn-secondary">+ Invois</a>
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
                    {tab === 'documents' && (
                        <div className="space-y-4">
                            {due > 0 && (
                                <details className="group">
                                    <summary className="cursor-pointer text-sm font-medium text-amber-700 dark:text-amber-400">Perlu tindakan ({due}) - tekan untuk lihat</summary>
                                    <div className="mt-3">
                                        <ActionPanel docs={data.invoices} onOpen={(id) => { location.href = viewUrl(id) }} onAsk={(doc) => ai.ask(askText(doc))} />
                                    </div>
                                </details>
                            )}
                            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jenis dokumen">
                                {KINDS.map((k) => (
                                    <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)}
                                        className={`rounded-full px-3 py-1 text-xs font-medium ${kind === k.id ? 'bg-gray-950 text-white dark:bg-white dark:text-gray-950' : 'bg-gray-950/5 text-gray-600 hover:bg-gray-950/10 dark:bg-white/10 dark:text-gray-300'}`}>
                                        {k.label}
                                    </button>
                                ))}
                            </div>
                            <DataTable columns={columns} data={docs} emptyTitle="Belum ada dokumen. Mula dengan + Sebut harga." />
                        </div>
                    )}
                    {tab === 'summary' && (
                        <SummaryCard summary={summary} year={summaryYear} onYear={setSummaryYear}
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
                            }} />
                    )}
                    {tab === 'expenses' && <ExpensesPanel onDirty={setDirty} onChanged={() => reload().catch((e) => setError(e.message))} />}
                    {tab === 'clients' && <ClientsTab data={data} busy={busy} run={run} onDirty={setDirty} mayLeave={guard.mayLeave} />}
                    {tab === 'catalog' && <CatalogTab data={data} busy={busy} run={run} onDirty={setDirty} mayLeave={guard.mayLeave} />}
                    {tab === 'business' && <BusinessTab data={data} busy={busy} run={run} onDirty={setDirty} mayLeave={guard.mayLeave} />}
                </>,
            )}
        </div>
    )
}
