// /admin/invoices/view?id=: one document. Toolbar, next step, the action that fits its status, then tabs
// Ringkasan (mini preview + totals) | Bayaran | Berkaitan | Sejarah.
import { useEffect, useState, type ReactNode } from 'react'
import { Select } from '../../ui/Select'
import { confirmDialog } from '../../../lib/admin-ui'
import { todayMY } from '../../../lib/date-my'
import { rm } from '../../../lib/money'
import { canonicalDecimal, decimalToUnits } from '../../../lib/invoice-money'
import { afterConfirmedWrite, financialRetry, madeEarlierNotice, submitPayment } from '../../../lib/invoice-entity-retry'
import { confirmPossibleDraft } from '../../../lib/invoice-draft-retry'
import { STATUS_LABEL, balanceSen, canEdit, docLabel, editUrl, statusText, toInput, viewUrl } from '../../../lib/invoice-editor'
import { invoicesService as api, type Invoice } from '../../../lib/invoices'
import { FLOW_STEPS, FlowGuide, NextStepCard, askText, flowStage, kindLabel } from './FlowCards'
import { Text } from './fields'
import { Action, ErrorNote, FlashNote, MiniPreview, More, Primary, Tabs, goWithFlash, useAi, useRun } from './ui'

const requireDecimal = (v: string) => {
    const value = canonicalDecimal(v.trim())
    if (value === null) throw Error('Masukkan amaun yang sah.')
    return value
}
const confirmDraft = (id: number) => confirmDialog({ title: 'Draf mungkin sudah ada', message: `Draf #${id} sudah ada. Semak senarai draf jika ini cubaan semula. Buat draf tambahan juga?`, confirmText: 'Buat draf tambahan', cancelText: 'Batal' })
type Made = (Invoice & { replayed?: boolean }) | null | undefined
/** Open a document made by an action (deposit, balance, copy, credit note) on its own page. */
const openMade = (x: Made, made: string) => {
    if (!x) throw Error('Gagal')
    const earlier = madeEarlierNotice(x)
    goWithFlash(viewUrl(x.id), earlier ?? made, earlier ? 'warn' : 'ok')
}

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex justify-between gap-4 py-1.5 text-sm">
            <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
            <dd className="text-right font-medium">{children}</dd>
        </div>
    )
}

export function InvoiceView({ id }: { id: number }) {
    const [doc, setDoc] = useState<Invoice | null>(null),
        [html, setHtml] = useState(''),
        [previewNote, setPreviewNote] = useState(''),
        [tab, setTab] = useState<'summary' | 'payments' | 'related' | 'history'>('summary'),
        [issueDate, setIssueDate] = useState(todayMY()),
        [manualNo, setManualNo] = useState(''),
        [validUntil, setValidUntil] = useState(''),
        [decisionNote, setDecisionNote] = useState(''),
        [deposit, setDeposit] = useState<{ mode: 'percent' | 'amount'; value: string }>({ mode: 'percent', value: '50' }),
        [crediting, setCrediting] = useState<{ amount: string; reason: string } | null>(null),
        [voiding, setVoiding] = useState<{ kind: 'invoice'; reason: string } | { kind: 'payment'; paymentId: number; reason: string } | null>(null),
        [payment, setPayment] = useState({ amount: '', date: todayMY(), method: '', reference: '', notes: '' })
    const load = async () => {
        const x = await api.one(id)
        if (!x) throw Error('Dokumen tidak ditemui')
        setDoc(x)
        setIssueDate(x.issueDate || todayMY())
        setValidUntil(x.validUntil || '')
        api.preview(toInput(x), x.id).then((r) => { if (r) { setHtml(r.html); setPreviewNote('') } }).catch((e) => setPreviewNote(e instanceof Error ? e.message : 'Pratonton gagal'))
    }
    const { busy, error, setError, run } = useRun(load)
    const ai = useAi()
    useEffect(() => {
        load().catch((e) => setError(e.message))
    }, [id])
    const invoiceFrom = (body: Parameters<typeof api.invoiceFrom>[1] | 'copy' | { amount: string; reason: string }, from = id) =>
        confirmPossibleDraft((acknowledgedDraftId) => financialRetry(`invoice-action:${from}`, body, (requestKey) =>
            body === 'copy' ? api.duplicate(from, requestKey, acknowledgedDraftId)
                : 'reason' in body ? api.creditNote(from, body.amount, body.reason, requestKey, acknowledgedDraftId)
                    : api.invoiceFrom(from, { ...body, requestKey, acknowledgedDraftId })), confirmDraft)
    if (!doc) return <div className="space-y-3"><a href="/admin/invoices" className="admin-btn admin-btn-sm admin-btn-secondary">← Senarai</a><p role="status">{error || 'Memuatkan…'}</p></div>
    const balance = balanceSen(doc)
    const isInvoice = doc.kind === 'invoice'
    const related = [
        ...doc.family.filter((f) => f.id !== doc.id).map((f) => ({ id: f.id, label: `${kindLabel(f)} ${f.invoiceNo || `Draf #${f.id}`}`, status: STATUS_LABEL[f.status as Invoice['status']] ?? f.status })),
        ...(doc.creditedInvoice ? [{ id: doc.creditedInvoice.id, label: `Invois ${docLabel(doc.creditedInvoice)}`, status: 'dikurangkan oleh nota ini' }] : []),
        ...(doc.creditNotes ?? []).map((c) => ({ id: c.id, label: `Nota kredit ${c.invoiceNo || `Draf #${c.id}`} ${rm(c.totalSen)}`, status: STATUS_LABEL[c.status as Invoice['status']] ?? c.status })),
    ]
    const tabs = [
        { id: 'summary' as const, label: 'Ringkasan' },
        ...(isInvoice ? [{ id: 'payments' as const, label: 'Bayaran', count: doc.payments.filter((p) => p.status === 'active').length }] : []),
        { id: 'related' as const, label: 'Berkaitan', count: related.length },
        { id: 'history' as const, label: 'Sejarah' },
    ]
    const live = doc.family.filter((f) => f.kind === 'invoice' && f.status !== 'void')
    const step = actionStep()
    return (
        <div className="space-y-5">
            <FlashNote />
            {/* Header + toolbar */}
            <div className="flex flex-wrap items-center gap-2">
                <a href="/admin/invoices" className="admin-btn admin-btn-sm admin-btn-secondary">← Senarai</a>
                <h2 className="text-lg font-semibold">{docLabel(doc)}</h2>
                <span className="admin-pill bg-gray-950/5 text-gray-700 dark:bg-white/10 dark:text-gray-200">{kindLabel(doc)}</span>
                <span className="admin-pill bg-sky-500/10 text-sky-700 dark:text-sky-300">{statusText(doc, todayMY())}</span>
                <span className="text-xs text-gray-500">Versi {doc.version}</span>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <Action disabled={busy} onClick={() => run(() => api.pdf(doc.id, undefined, doc.invoiceNo), 'PDF dimuat turun')}>PDF</Action>
                    {canEdit(doc) && <a href={editUrl(doc.id)} className="admin-btn admin-btn-sm admin-btn-secondary">Ubah</a>}
                    <Action onClick={() => ai.ask(askText(doc))}>Tanya AI</Action>
                    {ai.button}
                    {(doc.status === 'draft' || doc.status === 'issued' || (doc.billing === 'full' && doc.kind !== 'credit_note')) && (
                        <More>
                            {doc.billing === 'full' && doc.kind !== 'credit_note' && (
                                <Action disabled={busy} onClick={() => run(async () => openMade(await invoiceFrom('copy'), 'Salinan draf dibuat'), 'Salinan draf dibuat')}>Salin sebagai draf baru</Action>
                            )}
                            {doc.status === 'draft' && (
                                <Action danger disabled={busy} onClick={async () => {
                                    const ok = await confirmDialog({ title: 'Padam draf?', message: 'Draf yang dipadam tidak boleh dipulihkan.', confirmText: 'Padam', cancelText: 'Batal', variant: 'danger' })
                                    if (ok) await run(async () => {
                                        await api.remove(doc.id)
                                        goWithFlash('/admin/invoices', 'Draf dipadam')
                                    }, 'Draf dipadam')
                                }}>Padam draf</Action>
                            )}
                            {doc.status === 'issued' && (
                                <Action danger onClick={async () => {
                                    const yes = await confirmDialog({
                                        title: doc.kind === 'credit_note' ? 'Batalkan nota kredit?' : 'Batalkan invois?',
                                        message: doc.kind === 'credit_note' ? 'Baki invois asal akan kembali.' : 'Invois dengan bayaran aktif atau nota kredit tidak boleh dibatalkan.',
                                        confirmText: 'Teruskan', cancelText: 'Batal', variant: 'danger',
                                    })
                                    if (yes) setVoiding({ kind: 'invoice', reason: '' })
                                }}>Batalkan (void)</Action>
                            )}
                        </More>
                    )}
                </div>
            </div>
            <ErrorNote error={error} />
            {ai.wrap(
                <>
                    <NextStepCard step={doc.nextStep} />
                    {(doc.kind === 'quotation' || doc.quotationId) && (
                        <details>
                            <summary className="cursor-pointer text-sm text-gray-500 dark:text-gray-400">Aliran kerja: {flowStage(doc) >= FLOW_STEPS.length ? 'selesai' : `langkah ${flowStage(doc) + 1} daripada ${FLOW_STEPS.length}`}</summary>
                            <div className="mt-3"><FlowGuide stage={flowStage(doc)} /></div>
                        </details>
                    )}
                    {step && <section className="admin-card space-y-3" aria-label="Langkah seterusnya">{step}</section>}
                    {voiding && (
                        <div role="group" aria-label="Sebab pembatalan" className="admin-card space-y-3 border-red-200 dark:border-red-900">
                            <Text label={voiding.kind === 'invoice' ? `Sebab batalkan ${doc.kind === 'credit_note' ? 'nota kredit' : 'invois'} (wajib)` : 'Sebab batalkan bayaran (wajib)'}
                                required value={voiding.reason} onChange={(v) => setVoiding({ ...voiding, reason: v })} />
                            <div className="flex flex-wrap gap-2">
                                <Action danger disabled={busy || !voiding.reason.trim()} onClick={() => run(async () => {
                                    if (voiding.kind === 'invoice') await api.voidInvoice(doc.id, voiding.reason.trim())
                                    else await api.voidPayment(doc.id, voiding.paymentId, voiding.reason.trim())
                                    setVoiding(null)
                                }, voiding.kind === 'invoice' ? 'Dokumen dibatalkan' : 'Bayaran dibatalkan')}>
                                    {voiding.kind === 'invoice' ? 'Batalkan dokumen' : 'Batalkan bayaran'}
                                </Action>
                                <Action onClick={() => setVoiding(null)}>Tutup</Action>
                            </div>
                        </div>
                    )}
                    <Tabs label="Butiran dokumen" tabs={tabs} value={tab} onChange={setTab} />
                    {tab === 'summary' && (
                        <div className="grid gap-5 md:grid-cols-[auto_minmax(0,1fr)]">
                            <MiniPreview html={html} width={260} note={previewNote && `Pratonton gagal: ${previewNote}`} />
                            <div className="admin-card">
                                <dl className="divide-y divide-gray-950/5 dark:divide-white/10">
                                    <Row label="Klien">{doc.client?.name || '-'}</Row>
                                    {doc.title && <Row label="Tajuk">{doc.title}</Row>}
                                    <Row label="Syarikat">{doc.business?.name || '-'}</Row>
                                    <Row label="Tarikh">{doc.issueDate || '-'}</Row>
                                    {doc.kind === 'quotation' ? <Row label="Sah sehingga">{doc.validUntil || '-'}</Row> : <Row label="Tarikh akhir">{doc.dueDate || '-'}</Row>}
                                    {doc.billing === 'balance' && doc.depositCreditSen > 0 && <Row label="Tolak deposit">- {rm(doc.depositCreditSen)}</Row>}
                                    <Row label={doc.kind === 'credit_note' ? 'Jumlah kredit' : 'Jumlah'}>{rm(doc.totalSen)}</Row>
                                    {isInvoice && doc.creditedSen > 0 && <Row label="Nota kredit">- {rm(doc.creditedSen)}</Row>}
                                    {isInvoice && <Row label="Dibayar">- {rm(doc.paidSen)}</Row>}
                                    {balance !== null && <Row label="Baki">{rm(balance)}</Row>}
                                </dl>
                                <p className="mt-3 text-xs text-gray-500">Tekan pratonton untuk lihat saiz penuh.</p>
                            </div>
                        </div>
                    )}
                    {tab === 'payments' && isInvoice && (
                        <div className="space-y-4">
                            {doc.status === 'issued' && balance !== null && balance > 0 && (
                                <div className="admin-card space-y-3">
                                    <h3 className="admin-card-title">Rekod bayaran (baki {rm(balance)})</h3>
                                    <div className="grid items-end gap-3 md:grid-cols-3">
                                        <Text label="Bayaran (RM)" type="number" currency step="0.01" value={payment.amount} onChange={(v) => setPayment({ ...payment, amount: v })} />
                                        <Text label="Tarikh" type="date" value={payment.date} onChange={(v) => setPayment({ ...payment, date: v })} />
                                        <Text label="Kaedah" value={payment.method} onChange={(v) => setPayment({ ...payment, method: v })} />
                                        <Text label="Rujukan" value={payment.reference} onChange={(v) => setPayment({ ...payment, reference: v })} />
                                        <Text label="Nota" value={payment.notes} onChange={(v) => setPayment({ ...payment, notes: v })} />
                                        <div>
                                            <Primary disabled={busy} onClick={() => run(async () => {
                                                const paymentData = {
                                                    amountSen: decimalToUnits(requireDecimal(payment.amount), 2),
                                                    paymentDate: payment.date,
                                                    method: payment.method,
                                                    reference: payment.reference,
                                                    notes: payment.notes,
                                                }
                                                const result = await submitPayment(financialRetry, doc.id, paymentData, {
                                                    latest: () => api.one(doc.id),
                                                    confirmTwin: () => confirmDialog({
                                                        title: 'Bayaran mungkin sudah direkodkan',
                                                        message: 'Bayaran dengan jumlah dan tarikh yang sama sudah ada. Teruskan hanya jika ini bayaran kedua yang berasingan.',
                                                        confirmText: 'Ya, bayaran kedua',
                                                        cancelText: 'Batal',
                                                    }),
                                                    pay: (requestKey, allowDuplicate) => api.pay(doc.id, { ...paymentData, requestKey, allowDuplicate }),
                                                })
                                                if (result.already !== undefined) {
                                                    await afterConfirmedWrite('Bayaran ini sudah direkodkan sebelum ini', load)
                                                    throw Error(`Bayaran ini sudah direkodkan sebelum ini${result.already ? ` (${result.already})` : ''}; tiada bayaran baru dibuat. Untuk bayaran kedua yang sama, tekan Rekod bayaran sekali lagi.`)
                                                }
                                                setPayment({ ...payment, amount: '' })
                                            }, 'Bayaran direkodkan')}>Rekod bayaran</Primary>
                                        </div>
                                    </div>
                                </div>
                            )}
                            <div className="admin-card">
                                {!doc.payments.length && <p className="text-sm text-gray-500">Belum ada bayaran.</p>}
                                <ul className="divide-y divide-gray-950/5 dark:divide-white/10">
                                    {doc.payments.map((p) => (
                                        <li key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                                            <span className={`min-w-0 flex-1 ${p.status !== 'active' ? 'text-gray-400 line-through' : ''}`}>
                                                {p.receiptNo ? `${p.receiptNo} · ` : ''}{p.paymentDate} · <strong>{rm(p.amountSen)}</strong> · {p.method || '-'}{p.status !== 'active' ? ' · dibatalkan' : ''}
                                            </span>
                                            {p.receiptNo && <Action disabled={busy} onClick={() => run(() => api.receipt(doc.id, p.id, p.receiptNo!), 'Resit dimuat turun')}>Resit</Action>}
                                            {p.status === 'active' && <Action danger onClick={() => setVoiding({ kind: 'payment', paymentId: p.id, reason: '' })}>Batalkan</Action>}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                    )}
                    {tab === 'related' && (
                        <div className="admin-card">
                            {!related.length && <p className="text-sm text-gray-500">Tiada dokumen berkaitan.</p>}
                            <ul className="divide-y divide-gray-950/5 dark:divide-white/10">
                                {related.map((r) => (
                                    <li key={`${r.id}-${r.label}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                                        <a href={viewUrl(r.id)} className="font-medium text-sky-700 hover:underline dark:text-sky-300">{r.label}</a>
                                        <span className="text-gray-500">{r.status}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {tab === 'history' && (
                        <div className="admin-card">
                            {!doc.history.length && <p className="text-sm text-gray-500">Belum ada versi tersimpan (sejarah bermula selepas dokumen dihantar atau dikeluarkan).</p>}
                            <ul className="divide-y divide-gray-950/5 dark:divide-white/10">
                                {doc.history.map((h) => (
                                    <li key={h.version} className="flex items-center gap-3 py-2 text-sm">
                                        <span className="min-w-0 flex-1">Versi {h.version} · {h.createdAt}{h.reason && ` · ${h.reason}`}</span>
                                        <Action disabled={busy} onClick={() => run(() => api.pdf(doc.id, h.version, doc.invoiceNo), 'PDF dimuat turun')}>PDF</Action>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </>,
            )}
        </div>
    )

    /** The one step that fits this document's status, with its inputs (or null). */
    function actionStep(): ReactNode {
        const d = doc!
        if (d.status === 'draft' && d.kind === 'quotation')
            return (
                <>
                    <h3 className="admin-card-title">Hantar sebut harga</h3>
                    <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
                        <Text label="Tarikh sebut harga" type="date" value={issueDate} onChange={setIssueDate} />
                        <Text label="Sah sehingga (kosong = 30 hari)" type="date" value={validUntil} onChange={setValidUntil} />
                        <Primary disabled={busy} onClick={async () => {
                            const ok = await confirmDialog({
                                title: 'Hantar sebut harga?',
                                message: `Sebut harga ${rm(d.totalSen)} bertarikh ${issueDate} akan menerima nombor QUO seterusnya, sah ${validUntil ? `sehingga ${validUntil}` : 'selama 30 hari'}. Selepas itu, perubahan perlu sebab dan disimpan dalam sejarah. Hantar PDF kepada klien selepas ini.`,
                                confirmText: 'Hantar', cancelText: 'Batal',
                            })
                            if (ok) await run(() => api.send(d.id, issueDate, validUntil || undefined), 'Sebut harga dihantar')
                        }}>Hantar</Primary>
                    </div>
                </>
            )
        if (d.status === 'draft')
            return (
                <>
                    <h3 className="admin-card-title">{d.kind === 'credit_note' ? 'Keluarkan nota kredit' : 'Keluarkan invois'}</h3>
                    <div className={`grid items-end gap-3 ${d.kind === 'invoice' ? 'sm:grid-cols-[1fr_1fr_auto]' : 'sm:grid-cols-[1fr_auto]'}`}>
                        <Text label={d.kind === 'credit_note' ? 'Tarikh nota kredit' : 'Tarikh invois'} type="date" value={issueDate} onChange={setIssueDate} />
                        {d.kind === 'invoice' && <Text label="No. lama (pilihan)" value={manualNo} onChange={setManualNo} />}
                        <Primary disabled={busy} onClick={async () => {
                            const credit = d.kind === 'credit_note'
                            const ok = await confirmDialog({
                                title: credit ? 'Keluarkan nota kredit?' : 'Keluarkan invois?',
                                message: credit
                                    ? `Nota kredit ${rm(d.totalSen)} bertarikh ${issueDate} akan menerima nombor CN seterusnya dan mengurangkan baki ${d.creditedInvoice?.invoiceNo ?? 'invois'}. Selepas dikeluarkan ia tidak boleh diubah; silap = batalkan dan buat baru.`
                                    : `Invois ${rm(d.totalSen)} bertarikh ${issueDate} akan menerima ${manualNo.trim() ? `nombor ${manualNo.trim()}` : 'nombor INV seterusnya'}. Selepas dikeluarkan, nombor dan tarikh tidak boleh diubah; jumlah hanya boleh dikurangkan dengan nota kredit, pembetulan lain perlu sebab dan disimpan dalam sejarah.`,
                                confirmText: 'Keluarkan', cancelText: 'Batal',
                            })
                            if (ok) await run(() => api.issue(d.id, issueDate, d.kind === 'invoice' ? manualNo : ''), credit ? 'Nota kredit dikeluarkan' : 'Invois dikeluarkan')
                        }}>Keluarkan</Primary>
                    </div>
                </>
            )
        if (d.status === 'sent')
            return (
                <>
                    <h3 className="admin-card-title">Jawapan klien</h3>
                    <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]">
                        <Text label="Nota keputusan (pilihan, cth. no. PO)" value={decisionNote} onChange={setDecisionNote} />
                        {(['accepted', 'rejected'] as const).map((decision) => (
                            <Action key={decision} danger={decision === 'rejected'} disabled={busy} onClick={async () => {
                                const ok = await confirmDialog({
                                    title: decision === 'accepted' ? 'Klien terima?' : 'Klien tolak?',
                                    message: decision === 'accepted' ? 'Sebut harga akan dikunci. Seterusnya: buat invois deposit (atau invois penuh).' : 'Sebut harga akan dikunci. Untuk harga lain, buat sebut harga baru.',
                                    confirmText: decision === 'accepted' ? 'Diterima' : 'Ditolak', cancelText: 'Batal',
                                    variant: decision === 'accepted' ? undefined : 'danger',
                                })
                                if (ok) await run(() => api.decide(d.id, decision, decisionNote.trim() || undefined), decision === 'accepted' ? 'Sebut harga diterima' : 'Sebut harga ditolak')
                            }}>{decision === 'accepted' ? 'Klien terima' : 'Klien tolak'}</Action>
                        ))}
                    </div>
                </>
            )
        const nextPart = () => run(async () => openMade(await invoiceFrom({ billing: 'installment' }, d.quotationId ?? d.id), 'Draf invois ansuran dibuat'), 'Draf invois ansuran dibuat')
        if (d.kind === 'quotation' && d.status === 'accepted' && d.installments) {
            const parts = live.filter((f) => f.installmentNo)
            const made = parts.length, of = d.installments.length
            const waiting = parts.some((f) => f.status === 'draft')
            return (
                <>
                    <h3 className="admin-card-title">Pelan ansuran</h3>
                    <ol className="space-y-1 text-sm">
                        {d.installments.map((p, i) => {
                            const inv = parts.find((f) => f.installmentNo === i + 1)
                            return (
                                <li key={i} className="flex flex-wrap justify-between gap-2">
                                    <span>Ansuran {i + 1}/{of} · {p.dueDate}</span>
                                    <span>{rm(p.amountSen)} · {inv ? <a className="underline" href={viewUrl(inv.id)}>{inv.invoiceNo || `Draf #${inv.id}`}</a> : 'belum dibuat'}</span>
                                </li>
                            )
                        })}
                    </ol>
                    {made < of && (waiting
                        ? <p className="text-sm text-gray-500">Keluarkan draf ansuran {made}/{of} dahulu.</p>
                        : <Primary disabled={busy} onClick={nextPart}>Buat invois ansuran {made + 1}/{of}</Primary>)}
                </>
            )
        }
        if (d.kind === 'quotation' && d.status === 'accepted') {
            if (live.some((f) => f.billing !== 'deposit')) return null
            const issuedDeposit = live.some((f) => f.billing === 'deposit' && f.status === 'issued')
            const draftDeposit = live.some((f) => f.billing === 'deposit' && f.status === 'draft')
            return (
                <>
                    <h3 className="admin-card-title">Buat invois daripada sebut harga</h3>
                    <div className="grid items-end gap-3 sm:grid-cols-[10rem_1fr_auto]">
                        <Select label="Deposit dalam" value={deposit.mode} options={[{ value: 'percent', label: 'Peratus (%)' }, { value: 'amount', label: 'Jumlah (RM)' }]}
                            onChange={(v) => setDeposit({ mode: v as 'percent' | 'amount', value: '' })} />
                        <Text label={deposit.mode === 'percent' ? 'Deposit (%)' : 'Deposit (RM)'} type="number" currency={deposit.mode === 'amount'} step="0.01"
                            value={deposit.value} onChange={(v) => setDeposit({ ...deposit, value: v })} />
                        <Primary disabled={busy} onClick={() => run(async () => openMade(await invoiceFrom({
                            billing: 'deposit',
                            ...(deposit.mode === 'percent' ? { percent: requireDecimal(deposit.value) } : { amount: requireDecimal(deposit.value) }),
                        }), 'Draf invois deposit dibuat'), 'Draf invois deposit dibuat')}>Buat invois deposit</Primary>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {issuedDeposit && !draftDeposit && <Action disabled={busy} onClick={() => run(async () => openMade(await invoiceFrom({ billing: 'balance' }), 'Draf invois baki dibuat'), 'Draf invois baki dibuat')}>Buat invois baki</Action>}
                        {!live.length && <Action disabled={busy} onClick={() => run(async () => openMade(await invoiceFrom({ billing: 'full' }), 'Draf invois penuh dibuat'), 'Draf invois penuh dibuat')}>Atau: invois penuh (tanpa deposit)</Action>}
                    </div>
                </>
            )
        }
        const partReady = !!d.installmentNo && d.installmentNo < (d.installmentOf ?? 0) && d.status === 'issued' && d.paidSen >= d.totalSen
            && !d.family.some((f) => (f.installmentNo ?? 0) > d.installmentNo! && f.status !== 'void')
        const balanceReady = !d.installmentNo && d.billing === 'deposit' && d.status === 'issued' && d.paidSen >= d.totalSen && d.quotationId
            && !d.family.some((f) => f.kind === 'invoice' && f.billing !== 'deposit' && f.status !== 'void')
        const creditable = d.kind === 'invoice' && d.status === 'issued' && d.billing !== 'deposit' && (balanceSen(d) ?? 0) > 0
        if (!balanceReady && !creditable && !partReady) return null
        return (
            <>
                <div className="flex flex-wrap items-center gap-2">
                    {partReady && <Primary disabled={busy} onClick={nextPart}>Buat invois ansuran {d.installmentNo! + 1}/{d.installmentOf}</Primary>}
                    {balanceReady && <Primary disabled={busy} onClick={() => run(async () => openMade(await invoiceFrom({ billing: 'balance' }, d.quotationId!), 'Draf invois baki dibuat'), 'Draf invois baki dibuat')}>Buat invois baki</Primary>}
                    {creditable && <Action onClick={() => setCrediting(crediting ? null : { amount: '', reason: '' })}>{crediting ? 'Tutup nota kredit' : 'Buat nota kredit'}</Action>}
                    {creditable && !crediting && <span className="text-xs text-gray-500">Untuk mengurangkan jumlah invois yang sudah dikeluarkan.</span>}
                </div>
                {crediting && creditable && (
                    <div role="group" aria-label="Nota kredit baru" className="space-y-3">
                        <p className="text-sm">Nota kredit mengurangkan baki {d.invoiceNo} (kini {rm(balanceSen(d)!)}). Invois asal kekal seperti dihantar. Bayaran yang sudah diterima dipulangkan di luar sistem.</p>
                        <div className="grid items-end gap-3 sm:grid-cols-[10rem_1fr_auto]">
                            <Text label="Jumlah kredit (RM)" required type="number" currency step="0.01" value={crediting.amount} onChange={(v) => setCrediting({ ...crediting, amount: v })} />
                            <Text label="Sebab (wajib, cth. diskaun tambahan)" required value={crediting.reason} onChange={(v) => setCrediting({ ...crediting, reason: v })} />
                            <Primary disabled={busy || !crediting.amount.trim() || !crediting.reason.trim()} onClick={() => run(async () => {
                                const made = await invoiceFrom({ amount: requireDecimal(crediting.amount), reason: crediting.reason.trim() })
                                openMade(made, 'Draf nota kredit dibuat')
                            }, 'Draf nota kredit dibuat')}>Buat draf</Primary>
                        </div>
                    </div>
                )}
            </>
        )
    }
}
