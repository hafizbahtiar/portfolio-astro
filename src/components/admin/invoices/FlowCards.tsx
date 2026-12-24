// The professional billing flow, shown so the owner always knows the next step:
// sebut harga -> diterima -> invois deposit -> bayar deposit -> kerja -> invois baki -> bayar baki -> resit.
// The card text comes from the API (hono-workers services/invoice-flow.ts); this file only lays it out.
import { useState } from 'react'
import { showToast } from '../../../lib/admin-ui'
import type { BillingSummary, Invoice, NextStep } from '../../../lib/invoices'
import { rm } from '../../../lib/money'

export const FLOW_STEPS = [
    { title: 'Sebut harga', hint: 'Hantar harga, skop dan tempoh sah kepada klien.' },
    { title: 'Diterima', hint: 'Klien setuju (tandatangan, PO atau mesej bertulis).' },
    { title: 'Invois deposit', hint: 'Keluarkan invois deposit (cth. 50%).' },
    { title: 'Bayar deposit', hint: 'Tunggu deposit masuk sebelum mula kerja.' },
    { title: 'Kerja', hint: 'Siapkan projek.' },
    { title: 'Invois baki', hint: 'Semua item, tolak deposit yang telah diinvois.' },
    { title: 'Bayar baki', hint: 'Rekod setiap bayaran; resit dibuat automatik.' },
    { title: 'Resit', hint: 'Hantar resit kepada klien. Selesai.' },
] as const

/** Where a document sits in the flow (index into FLOW_STEPS), from its kind, billing and next step. */
export function flowStage(doc: Pick<Invoice, 'kind' | 'billing' | 'status' | 'nextStep' | 'family'>): number {
    const action = doc.nextStep.action
    if (doc.kind === 'quotation') {
        if (doc.status === 'draft' || doc.status === 'sent' || doc.status === 'rejected') return 0
        if (action === 'deposit') return 1
    }
    if (action === 'balance') return 4
    if (action === 'receipt' || doc.nextStep.tone === 'done') return 7
    // An accepted quotation shows its project's step: past the deposit once a balance / full invoice exists.
    const billing =
        doc.kind === 'quotation'
            ? doc.family.some((x) => x.kind === 'invoice' && x.billing !== 'deposit' && x.status !== 'void')
                ? 'balance'
                : 'deposit'
            : doc.billing
    if (billing === 'deposit') return action === 'issue' ? 2 : 3
    return action === 'issue' ? 5 : 6
}

export function FlowGuide({ stage }: { stage?: number }) {
    return (
        <section className="admin-card space-y-3" aria-label="Aliran sebut harga ke invois">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="admin-card-title">Aliran kerja</h3>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                    Deposit dahulu, baki selepas kerja siap
                </span>
            </div>
            <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {FLOW_STEPS.map((step, i) => {
                    const state = stage === undefined ? 'idle' : i < stage ? 'past' : i === stage ? 'now' : 'next'
                    return (
                        <li
                            key={step.title}
                            aria-current={state === 'now' ? 'step' : undefined}
                            className={`rounded-lg border p-2 text-sm ${state === 'now'
                                ? 'border-sky-500 bg-sky-50 dark:border-sky-400 dark:bg-sky-950'
                                : state === 'past'
                                    ? 'border-emerald-200 text-gray-500 dark:border-emerald-900 dark:text-gray-400'
                                    : 'border-gray-200 dark:border-gray-700'
                                }`}
                        >
                            <span className="font-semibold">
                                {state === 'past' ? '✓ ' : `${i + 1}. `}
                                {step.title}
                            </span>
                            <span className="block text-xs text-gray-500 dark:text-gray-400">{step.hint}</span>
                        </li>
                    )
                })}
            </ol>
        </section>
    )
}

const TONES: Record<NextStep['tone'], string> = {
    action: 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-100',
    warn: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100',
    info: 'border-gray-200 bg-gray-50 text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100',
    done: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100',
}
const ICONS: Record<NextStep['tone'], string> = { action: '→', warn: '!', info: 'i', done: '✓' }

/** The next step for one document; `role="status"` so a screen reader hears it change after an action. */
export function NextStepCard({ step }: { step: NextStep }) {
    return (
        <div role="status" className={`flex gap-3 rounded-lg border p-3 ${TONES[step.tone]}`}>
            <span aria-hidden="true" className="font-bold">
                {ICONS[step.tone]}
            </span>
            <div>
                <p className="font-semibold">{step.title}</p>
                <p className="text-sm">{step.message}</p>
            </div>
        </div>
    )
}

/** Small coloured chip for the list. */
export function NextStepChip({ step }: { step: NextStep }) {
    return (
        <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${TONES[step.tone]}`} title={step.message}>
            {step.title}
        </span>
    )
}

/** Every status, what it means and what to do next - the owner's reference card. */
export const STATUS_GUIDE = [
    { kind: 'Sebut harga', status: 'Draf', meaning: 'Belum dihantar; boleh diubah bebas.', next: 'Lengkapkan item dan harga, kemudian Hantar sebut harga.' },
    { kind: 'Sebut harga', status: 'Dihantar', meaning: 'Klien sedang menimbang; ada nombor QUO dan tarikh sah.', next: 'Hantar PDF kepada klien. Susul selepas 7 hari atau 3 hari sebelum tamat.' },
    { kind: 'Sebut harga', status: 'Tamat tempoh', meaning: 'Tarikh sah telah lepas tanpa jawapan.', next: 'Tanya klien, atau lanjutkan tarikh (edit dengan sebab).' },
    { kind: 'Sebut harga', status: 'Diterima', meaning: 'Klien setuju (tandatangan, PO atau mesej).', next: 'Buat invois deposit (atau invois penuh jika tiada deposit).' },
    { kind: 'Sebut harga', status: 'Ditolak', meaning: 'Klien tidak meneruskan.', next: 'Tiada. Untuk harga lain, buat sebut harga baru.' },
    { kind: 'Invois', status: 'Draf', meaning: 'Belum dikeluarkan; tiada nombor.', next: 'Semak, kemudian Issue invoice dan hantar PDF.' },
    { kind: 'Invois', status: 'Dikeluarkan', meaning: 'Klien memegang invois; menunggu bayaran.', next: 'Tunggu bayaran; rekod setiap bayaran yang masuk.' },
    { kind: 'Invois', status: 'Sebahagian dibayar', meaning: 'Sebahagian telah dibayar.', next: 'Ingatkan baki yang tinggal; rekod bayaran seterusnya.' },
    { kind: 'Invois', status: 'Lewat', meaning: 'Tarikh akhir telah lepas, masih ada baki.', next: 'Hantar peringatan bayaran kepada klien.' },
    { kind: 'Invois', status: 'Lunas', meaning: 'Dibayar penuh.', next: 'Hantar resit. Deposit lunas: mula kerja, kemudian buat invois baki.' },
    { kind: 'Invois', status: 'Dibatalkan', meaning: 'Tidak sah lagi; tanda DIBATALKAN pada PDF.', next: 'Tiada. Buat invois baru jika perlu.' },
    { kind: 'Invois', status: 'Jumlah salah', meaning: 'Jumlah invois yang dikeluarkan tidak boleh diubah.', next: 'Buat nota kredit (diskaun tambahan, item dibatalkan) - baki invois berkurang.' },
    { kind: 'Nota kredit', status: 'Draf', meaning: 'Belum dikeluarkan; boleh diperincikan.', next: 'Semak jumlah dan sebab, kemudian Keluarkan (nombor CN).' },
    { kind: 'Nota kredit', status: 'Dikeluarkan', meaning: 'Mengurangkan baki invois asal.', next: 'Hantar PDF nota kredit kepada klien. Silap: batalkan dan buat baru.' },
] as const

const GUIDE_KEY = 'invoice-guide-closed'
export function StatusGuide() {
    const startOpen = typeof localStorage === 'undefined' || localStorage.getItem(GUIDE_KEY) !== '1'
    return (
        <details
            className="admin-card"
            open={startOpen}
            onToggle={(e) => localStorage.setItem(GUIDE_KEY, (e.currentTarget as HTMLDetailsElement).open ? '0' : '1')}
        >
            <summary className="cursor-pointer font-semibold">Panduan status: maksud dan langkah seterusnya</summary>
            <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                    <thead>
                        <tr className="text-xs text-gray-500 uppercase dark:text-gray-400">
                            <th className="py-1 pr-3">Dokumen</th>
                            <th className="py-1 pr-3">Status</th>
                            <th className="py-1 pr-3">Maksud</th>
                            <th className="py-1">Apa seterusnya</th>
                        </tr>
                    </thead>
                    <tbody>
                        {STATUS_GUIDE.map((row) => (
                            <tr key={row.kind + row.status} className="border-t border-gray-200 align-top dark:border-gray-700">
                                <td className="py-1.5 pr-3 whitespace-nowrap">{row.kind}</td>
                                <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{row.status}</td>
                                <td className="py-1.5 pr-3">{row.meaning}</td>
                                <td className="py-1.5">{row.next}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </details>
    )
}

type AskDoc = Pick<Invoice, 'id' | 'kind' | 'billing' | 'invoiceNo' | 'totalSen' | 'nextStep'>
/** What a document is, in the owner's words. */
export const kindLabel = (x: Pick<Invoice, 'kind' | 'billing'> & { installmentNo?: number | null; installmentOf?: number | null }) =>
    x.kind === 'quotation' ? 'Sebut harga' : x.kind === 'credit_note' ? 'Nota kredit' : x.installmentNo ? `Invois ansuran ${x.installmentNo}/${x.installmentOf}` : x.billing === 'deposit' ? 'Invois deposit' : x.billing === 'balance' ? 'Invois baki' : 'Invois'
/**
 * The question "Tanya AI" puts in the chat box. Only the document number, amount and card text - never the client's
 * name or contact: the AI reads more through its tools, and only while the owner's invoice switch is on.
 */
export function askText(doc: AskDoc): string {
    const what = `${kindLabel(doc)} ${doc.invoiceNo || `draf #${doc.id}`} (${rm(doc.totalSen)})`
    const wantsMessage = doc.nextStep.tone === 'warn' || doc.nextStep.action === 'remind' || doc.nextStep.action === 'decide'
    return `${what}: ${doc.nextStep.title} - ${doc.nextStep.message} Apa langkah terbaik sekarang?${wantsMessage ? ' Draf mesej ringkas kepada klien.' : ''}`
}

/** Documents that need the owner: warnings first, then actions. */
export function ActionPanel({
    docs,
    onOpen,
    onAsk,
}: {
    docs: Invoice[]
    onOpen: (id: number) => void
    onAsk: (doc: Invoice) => void
}) {
    const due = [
        ...docs.filter((x) => x.nextStep?.tone === 'warn'),
        ...docs.filter((x) => x.nextStep?.tone === 'action'),
    ]
    return (
        <section className="admin-card space-y-3" aria-label="Perlu tindakan">
            <h3 className="admin-card-title">Perlu tindakan{due.length ? ` (${due.length})` : ''}</h3>
            {!due.length && <p className="text-sm text-gray-500 dark:text-gray-400">Tiada tindakan diperlukan buat masa ini.</p>}
            <ul className="space-y-2">
                {due.map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center gap-2">
                        <NextStepChip step={x.nextStep} />
                        <span className="min-w-0 flex-1 text-sm">
                            <strong>{x.invoiceNo || `Draf #${x.id}`}</strong> · {kindLabel(x)} · {x.nextStep.message}
                        </span>
                        <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" onClick={() => onOpen(x.id)}>
                            Buka
                        </button>
                        <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" onClick={() => onAsk(x)}>
                            Tanya AI
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    )
}

export const MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis']
/** Quoted / invoiced / received per month for one year, and what is still owed now. */
export function SummaryCard({ summary: state, year, onYear, onExport }: { summary: BillingSummary | null | 'error'; year: number; onYear: (y: number) => void; onExport?: (what: 'invoices' | 'payments' | 'expenses') => Promise<void> }) {
    const [exporting, setExporting] = useState('')
    const exportCsv = async (what: 'invoices' | 'payments' | 'expenses') => {
        if (!onExport || exporting) return
        setExporting(what)
        try {
            await onExport(what)
        } catch (e) {
            showToast({ type: 'error', title: 'Eksport gagal', message: e instanceof Error ? e.message : undefined })
        } finally {
            setExporting('')
        }
    }
    const summary = state === 'error' ? null : state
    const rows = summary?.months.filter((m) => m.quotedSen || m.invoicedSen || m.creditedSen || m.receivedSen || m.expensesSen) ?? []
    // Profit can be below zero (a month of spending, nothing received).
    const signed = (sen: number) => (sen < 0 ? `- ${rm(-sen)}` : rm(sen))
    return (
        <section className="admin-card space-y-3" aria-label="Ringkasan bulanan">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="admin-card-title flex-1">Ringkasan {year}</h3>
                <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" aria-label="Tahun sebelum" onClick={() => onYear(year - 1)}>
                    ←
                </button>
                <button type="button" className="admin-btn admin-btn-sm admin-btn-secondary" aria-label="Tahun berikut" onClick={() => onYear(year + 1)}>
                    →
                </button>
            </div>
            {onExport && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-gray-500 dark:text-gray-400">Eksport CSV {year}:</span>
                    {(['invoices', 'payments', 'expenses'] as const).map((w) => (
                        <button key={w} type="button" className="admin-btn admin-btn-sm admin-btn-secondary" disabled={!!exporting} onClick={() => exportCsv(w)}>
                            {exporting === w ? 'Menyediakan…' : { invoices: 'Invois', payments: 'Bayaran', expenses: 'Perbelanjaan' }[w]}
                        </button>
                    ))}
                </div>
            )}
            {state === null && <p className="text-sm text-gray-500 dark:text-gray-400">Memuatkan…</p>}
            {state === 'error' && <p className="text-sm text-red-700 dark:text-red-400">Ringkasan tidak dapat dimuatkan.</p>}
            {summary && (
                <>
                    <p className="text-sm">
                        Belum dibayar sekarang: <strong>{rm(summary.outstanding.balanceSen)}</strong> ({summary.outstanding.invoices} invois)
                        {summary.outstanding.overdueSen > 0 && (
                            <span className="text-amber-700 dark:text-amber-400"> · lewat {rm(summary.outstanding.overdueSen)}</span>
                        )}
                    </p>
                    {!rows.length ? (
                        <p className="text-sm text-gray-500 dark:text-gray-400">Tiada sebut harga, invois, bayaran atau perbelanjaan pada {year}.</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-right text-sm tabular-nums">
                                <thead>
                                    <tr className="text-xs text-gray-500 uppercase dark:text-gray-400">
                                        <th className="py-1 text-left">Bulan</th>
                                        <th className="py-1">Sebut harga</th>
                                        <th className="py-1">Diinvois</th>
                                        <th className="py-1">Kredit</th>
                                        <th className="py-1">Diterima</th>
                                        <th className="py-1">Belanja</th>
                                        <th className="py-1">Untung</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((m) => (
                                        <tr key={m.month} className="border-t border-gray-200 dark:border-gray-700">
                                            <td className="py-1.5 text-left">{MONTHS[Number(m.month.slice(5)) - 1]}</td>
                                            <td className="py-1.5">{rm(m.quotedSen)}</td>
                                            <td className="py-1.5">{rm(m.invoicedSen)}</td>
                                            <td className="py-1.5">{m.creditedSen ? `- ${rm(m.creditedSen)}` : '-'}</td>
                                            <td className="py-1.5">{rm(m.receivedSen)}</td>
                                            <td className="py-1.5">{m.expensesSen ? `- ${rm(m.expensesSen)}` : '-'}</td>
                                            <td className={`py-1.5 ${m.profitSen < 0 ? 'text-red-700 dark:text-red-400' : ''}`}>{signed(m.profitSen)}</td>
                                        </tr>
                                    ))}
                                    <tr className="border-t-2 border-gray-300 font-semibold dark:border-gray-600">
                                        <td className="py-1.5 text-left">Jumlah</td>
                                        <td className="py-1.5">{rm(summary.total.quotedSen)}</td>
                                        <td className="py-1.5">{rm(summary.total.invoicedSen)}</td>
                                        <td className="py-1.5">{summary.total.creditedSen ? `- ${rm(summary.total.creditedSen)}` : '-'}</td>
                                        <td className="py-1.5">{rm(summary.total.receivedSen)}</td>
                                        <td className="py-1.5">{summary.total.expensesSen ? `- ${rm(summary.total.expensesSen)}` : '-'}</td>
                                        <td className={`py-1.5 ${summary.total.profitSen < 0 ? 'text-red-700 dark:text-red-400' : ''}`}>{signed(summary.total.profitSen)}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
        </section>
    )
}
