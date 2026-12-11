// Shared pieces of the invoice pages: compact buttons, underline tabs, the busy / error runner, the unsaved-changes
// guard, the AI side panel and the mini A4 preview.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { confirmDialog, showToast } from '../../../lib/admin-ui'
import { setupFormGuard } from '../../../lib/form-guard'
import { afterConfirmedWrite } from '../../../lib/invoice-entity-retry'
import { singleFlight } from '../../../lib/invoice-single-flight'
import { AiChat } from '../ai-chat/AiChat'
import { previewDoc } from '../../../lib/invoice-editor'

/** A compact secondary button (toolbars, rows beside inputs). */
export function Action({ children, onClick, disabled, danger, label }: { children: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; label?: string }) {
    return (
        <button type="button" aria-label={label} className={`admin-btn admin-btn-sm ${danger ? 'admin-btn-danger' : 'admin-btn-secondary'}`} onClick={onClick} disabled={disabled}>
            {children}
        </button>
    )
}
export function Primary({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
    return (
        <button type="button" className="admin-btn admin-btn-sm admin-btn-primary" onClick={onClick} disabled={disabled}>
            {children}
        </button>
    )
}

/** Underline tabs, like the project editor. */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: readonly { id: T; label: string; count?: number }[]; value: T; onChange: (t: T) => void; label: string }) {
    return (
        <div className="border-b border-gray-950/5 dark:border-white/10" role="tablist" aria-label={label}>
            <div className="-mb-px flex overflow-x-auto">
                {tabs.map((t) => (
                    <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
                        className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${value === t.id ? 'border-sky-500 text-gray-950 dark:text-white' : 'border-transparent text-gray-400 hover:text-gray-600 dark:hover:text-gray-300'}`}>
                        {t.label}
                        {!!t.count && <span className="rounded-full bg-amber-500/10 px-1.5 text-xs/5 text-amber-700 dark:text-amber-400">{t.count}</span>}
                    </button>
                ))}
            </div>
        </div>
    )
}

export function ErrorNote({ error }: { error: string }) {
    if (!error) return null
    return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>
}

/** One write at a time: busy flag, error text, a toast on success, and a reload after the write. */
export function useRun(reload: () => Promise<unknown>) {
    const [busy, setBusy] = useState(false),
        [error, setError] = useState('')
    const reloadRef = useRef(reload)
    reloadRef.current = reload
    const runOnce = useRef(singleFlight(async (fn: () => Promise<unknown>, msg: string) => {
        setBusy(true)
        setError('')
        try {
            await fn()
            await afterConfirmedWrite(msg, () => reloadRef.current())
            showToast({ type: 'success', title: msg })
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Operasi gagal')
        } finally {
            setBusy(false)
        }
    })).current
    return { busy, error, setError, run: (fn: () => Promise<unknown>, msg = 'Disimpan') => runOnce(fn, msg) }
}

/** Warn before leaving with unsaved changes (browser close / back / links), plus an in-page check for tabs. */
export function useUnsavedGuard(unsaved: boolean) {
    const form = useRef<HTMLFormElement>(null)
    const guard = useRef<ReturnType<typeof setupFormGuard> | null>(null)
    useEffect(() => {
        if (!form.current) return
        const active = setupFormGuard(form.current)
        guard.current = active
        return () => {
            active.cleanup()
            guard.current = null
        }
    }, [])
    useEffect(() => {
        if (!guard.current || !form.current) return
        if (unsaved) form.current.dispatchEvent(new Event('input', { bubbles: true }))
        else guard.current.updateInitialState()
    }, [unsaved])
    return {
        element: (
            <form ref={form} hidden>
                <input type="hidden" name="invoice-state" value={unsaved ? 'dirty' : 'clean'} readOnly />
            </form>
        ),
        mayLeave: () =>
            !unsaved
                ? Promise.resolve(true)
                : confirmDialog({ title: 'Perubahan belum disimpan', message: 'Tinggalkan tanpa menyimpan perubahan?', confirmText: 'Tinggalkan', cancelText: 'Teruskan edit', variant: 'danger' }),
        /** After a save: stop guarding, then navigate. */
        release: () => guard.current?.cleanup(),
    }
}

/** The AI assistant beside a page; open state remembered. "Tanya AI" pre-fills a question. */
export function useAi() {
    const [open, setOpen] = useState(() => localStorage.getItem('invoice-ai-open') === '1'),
        [prefill, setPrefill] = useState<{ text: string; nonce: number } | undefined>(undefined)
    const show = (next: boolean) => {
        setOpen(next)
        localStorage.setItem('invoice-ai-open', next ? '1' : '0')
    }
    return {
        open,
        toggle: () => show(!open),
        ask: (text: string) => {
            show(true)
            setPrefill({ text, nonce: Date.now() })
        },
        button: (
            <button type="button" className={`admin-btn admin-btn-sm ${open ? 'admin-btn-primary' : 'admin-btn-secondary'}`} aria-pressed={open} onClick={() => show(!open)}>
                {open ? 'Tutup pembantu AI' : 'Pembantu AI'}
            </button>
        ),
        wrap: (children: ReactNode) => (
            <div className={open ? 'gap-5 space-y-5 lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:space-y-0' : ''}>
                <div className="min-w-0 space-y-5">{children}</div>
                {open && (
                    <aside aria-label="Pembantu AI invois" className="min-w-0 lg:sticky lg:top-4 lg:self-start">
                        <AiChat slug="invoices" embedded prefill={prefill} />
                    </aside>
                )}
            </div>
        ),
    }
}

const A4 = { w: 794, h: 1123 } // CSS px at 96 dpi

/** The document as a small A4 page (sandboxed, no scripts); click to see it full size. */
export function MiniPreview({ html: raw, width = 300, note }: { html: string; width?: number; note?: string }) {
    const [big, setBig] = useState(false)
    const html = previewDoc(raw)
    const scale = width / A4.w
    return (
        <div className="space-y-1">
            <button type="button" onClick={() => html && setBig(true)} disabled={!html} aria-label="Besarkan pratonton"
                className="block overflow-hidden rounded-md bg-white shadow-sm ring-1 ring-gray-950/10 transition hover:ring-sky-500 dark:ring-white/15"
                style={{ width, height: Math.round(A4.h * scale) }}>
                {html ? (
                    <iframe title="Pratonton dokumen" sandbox="" srcDoc={html} tabIndex={-1} className="pointer-events-none origin-top-left border-0 bg-white"
                        style={{ width: A4.w, height: A4.h, transform: `scale(${scale})` }} />
                ) : (
                    <span className="flex h-full items-center justify-center text-xs text-gray-400">Menyediakan pratonton…</span>
                )}
            </button>
            {note && <p className="text-xs text-amber-700 dark:text-amber-400">{note}</p>}
            {big && (
                <div role="dialog" aria-modal="true" aria-label="Pratonton dokumen" className="fixed inset-0 z-50 flex flex-col bg-gray-950/70 p-4" onClick={() => setBig(false)}>
                    <div className="mx-auto flex w-full max-w-4xl justify-end pb-2">
                        <button type="button" className="admin-btn admin-btn-sm bg-white text-gray-950" onClick={() => setBig(false)}>Tutup</button>
                    </div>
                    <iframe title="Pratonton dokumen penuh" sandbox="" srcDoc={html} className="mx-auto w-full max-w-4xl flex-1 rounded-lg bg-white" onClick={(e) => e.stopPropagation()} />
                </div>
            )}
        </div>
    )
}

/** Rare actions behind "Lagi". */
export function More({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDetailsElement>(null)
    useEffect(() => {
        const close = (e: Event) => {
            const d = ref.current
            if (d?.open && (e.type === 'keydown' ? (e as KeyboardEvent).key === 'Escape' : !d.contains(e.target as Node))) d.open = false
        }
        document.addEventListener('pointerdown', close)
        document.addEventListener('keydown', close)
        return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close) }
    }, [])
    return (
        <details ref={ref} className="relative" onClick={(e) => { if ((e.target as HTMLElement).closest('button')) ref.current!.open = false }}>
            <summary className="admin-btn admin-btn-sm admin-btn-secondary cursor-pointer list-none">Lagi ▾</summary>
            <div className="absolute right-0 z-20 mt-1 flex min-w-44 flex-col gap-1 rounded-lg bg-white p-2 shadow-lg ring-1 ring-gray-950/10 dark:bg-gray-900 dark:ring-white/10">
                {children}
            </div>
        </details>
    )
}

/** A message shown once on the next page (a save that opens the document page, a draft made by an action). */
const FLASH = 'invoice-flash'
export function goWithFlash(url: string, text: string, tone: 'ok' | 'warn' = 'ok') {
    try { sessionStorage.setItem(FLASH, JSON.stringify({ text, tone })) } catch { }
    location.href = url
}
export function FlashNote() {
    const [flash] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(() => {
        try {
            const raw = sessionStorage.getItem(FLASH)
            sessionStorage.removeItem(FLASH)
            return raw ? JSON.parse(raw) : null
        } catch { return null }
    })
    if (!flash) return null
    return (
        <p role="status" className={`rounded-lg p-3 text-sm ${flash.tone === 'warn' ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`}>
            {flash.text}
        </p>
    )
}
