// Shared admin form fields for the invoice pages. `Text` with `currency` is the money input (typing, paste, drop,
// IME and caret rules are covered by scripts/check-invoice-money.ts and were exercised in a real browser).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatCurrencyInput, currencyCaret, normalizeCurrencyEdit, insertCurrencyText } from '../../../lib/invoice-money'
import { showToast } from '../../../lib/admin-ui'

export const field = 'admin-input w-full'
export function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="block space-y-1">
            <span className="admin-label">{label}</span>
            {children}
        </label>
    )
}
export function Text({
    label,
    value,
    onChange,
    type = 'text',
    required = false,
    step,
    currency = false,
    multiline = false,
}: {
    label: string
    value: string | number
    onChange: (v: string) => void
    type?: string
    required?: boolean
    step?: string
    currency?: boolean
    /** A textarea: line breaks kept (addresses). */
    multiline?: boolean
}) {
    const [raw, setRaw] = useState(String(value))
    const [focused, setFocused] = useState(false)
    const ref = useRef<HTMLInputElement>(null)
    useEffect(() => {
        if (document.activeElement !== ref.current) setRaw(String(value))
    }, [value])
    const insertTransferred = (input: HTMLInputElement, text: string) => {
        const result = insertCurrencyText(input.value, input.selectionStart ?? 0, input.selectionEnd ?? 0, text)
        if (!result) {
            showToast({ type: 'warning', title: 'Format amaun tidak sah', message: 'Gunakan format seperti 1,234.50.' })
            return
        }
        setRaw(result.value)
        onChange(result.value)
        const caret = currencyCaret(formatCurrencyInput(result.value), result.caret)
        requestAnimationFrame(() => { if (document.activeElement === input) input.setSelectionRange(caret, caret) })
    }
    if (type === 'number')
        return (
            <Field label={label}>
                <input
                    ref={ref}
                    className={field}
                    type="text"
                    inputMode="decimal"
                    value={currency ? formatCurrencyInput(raw, !focused) : raw}
                    required={required}
                    onFocus={() => setFocused(true)}
                    onBlur={() => { setFocused(false); setRaw(String(value)) }}
                    onPaste={(e) => {
                        if (currency) { e.preventDefault(); insertTransferred(e.currentTarget, e.clipboardData.getData('text')) }
                    }}
                    onDrop={(e) => {
                        if (currency) {
                            e.preventDefault()
                            showToast({ type: 'warning', title: 'Gunakan tampal untuk masukkan amaun' })
                        }
                    }}
                    onKeyDown={(e) => {
                        if (!currency || e.currentTarget.selectionStart !== e.currentTarget.selectionEnd) return
                        const input = e.currentTarget, position = input.selectionStart ?? 0
                        if (e.key === 'Backspace' && input.value[position - 1] === ',') input.setSelectionRange(Math.max(0, position - 2), position)
                        if (e.key === 'Delete' && input.value[position] === ',') input.setSelectionRange(position, position + 2)
                    }}
                    onChange={(e) => {
                        const input = e.currentTarget
                        const native = e.nativeEvent as InputEvent
                        const v = currency ? normalizeCurrencyEdit(input.value, native.inputType ?? '', native.data ?? null) : input.value
                        const pattern = step === '0.001' ? /^\d*(?:\.\d{0,3})?$/ : /^\d*(?:\.\d{0,2})?$/
                        if (v !== null && pattern.test(v)) {
                            const caret = currency ? currencyCaret(formatCurrencyInput(v), input.value.slice(0, input.selectionStart ?? 0).replace(/,/g, '').length) : 0
                            setRaw(v)
                            onChange(v)
                            if (currency) requestAnimationFrame(() => {
                                if (document.activeElement === input) input.setSelectionRange(caret, caret)
                            })
                        }
                    }}
                />
            </Field>
        )
    if (multiline)
        return (
            <Field label={label}>
                <textarea className={field} rows={3} value={value} required={required} onChange={(e) => onChange(e.target.value)} />
            </Field>
        )
    return (
        <Field label={label}>
            <input
                className={field}
                type={type}
                value={value}
                required={required}
                onChange={(e) => onChange(e.target.value)}
            />
        </Field>
    )
}
