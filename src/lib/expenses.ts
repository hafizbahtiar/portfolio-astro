// Expense log (money out) - types and the form -> request payload. Money stays exact ringgit text ("149.50");
// the server converts it to sen.
import { canonicalDecimal, decimalToUnits } from './invoice-money'

export type ExpenseCategory = 'hosting' | 'software' | 'equipment' | 'transport' | 'telecom' | 'professional' | 'other'
export const EXPENSE_CATEGORY_ORDER: ExpenseCategory[] = ['hosting', 'software', 'equipment', 'transport', 'telecom', 'professional', 'other']
/** Same labels as the server's EXPENSE_CATEGORIES (services/expenses.ts in hono-workers). */
export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
    hosting: 'Hosting', software: 'Software & langganan', equipment: 'Peralatan', transport: 'Pengangkutan',
    telecom: 'Internet & telefon', professional: 'Yuran profesional', other: 'Lain-lain',
}
export type Expense = {
    id: number
    expenseDate: string
    vendor: string
    amountSen: number
    category: ExpenseCategory
    notes: string
    hasPhoto: boolean
    version: number
    replayed?: boolean
}
export type ExpenseList = {
    items: Expense[]
    totalSen: number
    byCategory: Partial<Record<ExpenseCategory, number>>
    categories: Record<ExpenseCategory, string>
}
export type ExpenseForm = { expenseDate: string; vendor: string; amount: string; category: string; notes: string }
export type ExpensePayload = { expenseDate: string; vendor: string; amount: string; category: string; notes: string; photoId?: string | null; allowDuplicate?: boolean }

/** The form as typed -> the request. `photoId`: string = link that uploaded photo, null = remove, absent = keep. */
export function expensePayload(form: ExpenseForm, photoId?: string | null): ExpensePayload {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.expenseDate)) throw Error('Tarikh perbelanjaan diperlukan.')
    const vendor = form.vendor.trim()
    if (!vendor) throw Error('Pembekal / kedai diperlukan.')
    const amount = canonicalDecimal(form.amount.trim())
    const sen = amount === null ? NaN : decimalToUnits(amount, 2)
    if (amount === null || !Number.isSafeInteger(sen) || sen < 1 || sen > 1_000_000_000) throw Error('Masukkan amaun yang sah (RM 0.01 hingga RM 10,000,000.00).')
    return { expenseDate: form.expenseDate, vendor, amount, category: form.category, notes: form.notes.trim(), ...(photoId === undefined ? {} : { photoId }) }
}

/** A saved expense back into the form: sen -> "1234.50" with integer maths (no float division). */
export const expenseToForm = (e: Expense): ExpenseForm => ({
    expenseDate: e.expenseDate, vendor: e.vendor, category: e.category, notes: e.notes,
    amount: `${Math.trunc(e.amountSen / 100)}.${String(e.amountSen % 100).padStart(2, '0')}`,
})

/** Save; when the server says the same receipt is already recorded, ask, and only on yes send it again with
 *  allowDuplicate. null = the owner chose not to record it. Every other error passes through. */
export async function saveExpenseConfirmed<T>(save: (p: ExpensePayload) => Promise<T>, payload: ExpensePayload, confirm: (message: string) => Promise<boolean>): Promise<T | null> {
    try {
        return await save(payload)
    } catch (e) {
        const err = e as { data?: { field?: string }; message?: string }
        if (err?.data?.field !== 'duplicateExpense') throw e
        if (!(await confirm(err.message ?? ''))) return null
        return save({ ...payload, allowDuplicate: true })
    }
}

/** The toast after a save: a retried create made no new record; a retried edit was already saved. */
export const expenseSavedToast = (saved: { replayed?: boolean }, edit: boolean) =>
    saved.replayed && !edit ? { type: 'warning' as const, title: 'Perbelanjaan ini sudah direkodkan; tiada rekod baru dibuat' }
        : { type: 'success' as const, title: saved.replayed ? 'Perubahan ini sudah disimpan' : edit ? 'Perbelanjaan dikemas kini' : 'Perbelanjaan disimpan' }
