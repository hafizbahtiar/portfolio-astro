// Expense log client: payload from the form (amount as exact text), list / save / delete requests, retry key.
import { expect } from 'bun:test'

const stored = new Map<string, string>()
    ; (globalThis as any).window = { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } }
const requests: { url: string; method: string; body: any }[] = []
let lose = false
    ; (globalThis as any).fetch = async (url: string, init: RequestInit) => {
        requests.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : null })
        if (lose) throw TypeError('Failed to fetch after commit')
        return new Response(JSON.stringify({ success: true, data: { id: 5, items: [], totalSen: 0, byCategory: {}, categories: {} } }), { status: 200 })
    }
const { expensePayload } = await import('../src/lib/expenses.ts')
const { invoicesService: api } = await import('../src/lib/invoices.ts')

// The form keeps the amount as typed digits; the payload sends exact ringgit text, never a float.
const form = { expenseDate: '2026-12-02', vendor: '  Unifi ', amount: '149.5', category: 'telecom', notes: '' }
expect(expensePayload(form)).toEqual({ expenseDate: '2026-12-02', vendor: 'Unifi', amount: '149.50', category: 'telecom', notes: '' })
expect(expensePayload({ ...form, amount: '.5' }).amount).toBe('0.50')
expect(expensePayload({ ...form, amount: '.50' }).amount).toBe('0.50')
expect(expensePayload({ ...form, amount: '1.' }).amount).toBe('1.00')
expect(() => expensePayload({ ...form, amount: '' })).toThrow('amaun')
expect(() => expensePayload({ ...form, amount: '1,2' })).toThrow('amaun')
expect(() => expensePayload({ ...form, amount: '0' })).toThrow('amaun')
expect(() => expensePayload({ ...form, amount: '10000000.01' })).toThrow('amaun')
expect(expensePayload({ ...form, amount: '10000000.00' }).amount).toBe('10000000.00')
expect(() => expensePayload({ ...form, vendor: '   ' })).toThrow('Pembekal')
expect(() => expensePayload({ ...form, expenseDate: '' })).toThrow('Tarikh')
expect(expensePayload(form, 'abc')).toMatchObject({ photoId: 'abc' })
expect(expensePayload(form, null)).toMatchObject({ photoId: null })
console.log('expense payload: OK')

// List query, create with a retry key kept across a lost response, edit without a key, delete.
await api.expenses(2026, 12, 'software')
expect(requests.at(-1)!.url).toMatch(/owner\/invoices\/expenses\?year=2026&month=12&category=software$/)
await api.expenses(2026)
expect(requests.at(-1)!.url).toMatch(/owner\/invoices\/expenses\?year=2026$/)
const payload = expensePayload(form)
lose = true
await expect(api.saveExpense(payload)).rejects.toThrow()
lose = false
await api.saveExpense(payload)
const [lost, retried] = requests.slice(-2)
expect(retried.method).toBe('POST')
expect(retried.body.requestKey).toBe(lost.body.requestKey)
expect(retried.body.amount).toBe('149.50')
await api.saveExpense(payload, 5, 3)
expect(requests.at(-1)).toMatchObject({ method: 'PUT', body: { amount: '149.50', version: 3 } })
expect(requests.at(-1)!.url).toMatch(/owner\/invoices\/expenses\/5$/)
expect(requests.at(-1)!.body.requestKey).toBeUndefined()
await api.deleteExpense(5, 3)
expect(requests.at(-1)).toMatchObject({ method: 'DELETE' })
expect(requests.at(-1)!.url).toMatch(/\/expenses\/5\?version=3$/)
console.log('expense requests and retry key: OK')

// A "same receipt?" refusal: confirm -> sent again with allowDuplicate; cancel -> nothing saved, null.
const { saveExpenseConfirmed, expenseToForm, EXPENSE_CATEGORY_LABEL } = await import('../src/lib/expenses.ts')
const { ApiError } = await import('../src/lib/api-client.ts')
const twinError = new ApiError('Perbelanjaan #4 dengan tarikh, amaun dan pembekal yang sama sudah direkodkan.', 400, { success: false, error: 'x', field: 'duplicateExpense' } as any)
const sent: any[] = []
const save = async (p: any) => { sent.push(p); if (!p.allowDuplicate) throw twinError; return { id: 9 } as any }
const asked: string[] = []
expect(await saveExpenseConfirmed(save, payload, async (m) => (asked.push(m), true))).toEqual({ id: 9 })
expect(asked[0]).toContain('#4')
expect(sent.map((p) => p.allowDuplicate)).toEqual([undefined, true])
sent.length = 0
expect(await saveExpenseConfirmed(save, payload, async () => false)).toBeNull()
expect(sent).toHaveLength(1)
// Other errors pass through untouched.
await expect(saveExpenseConfirmed(async () => { throw Error('Sesi tamat') }, payload, async () => true)).rejects.toThrow('Sesi tamat')
console.log('twin confirmation: OK')

// A duplicate confirmation must reuse the original key, so a lost confirmed response is replayed safely.
const duplicatePayload = { ...payload, vendor: 'Retry duplicate' }
lose = true
await expect(api.saveExpense(duplicatePayload)).rejects.toThrow()
const originalKey = requests.at(-1)!.body.requestKey
await expect(api.saveExpense({ ...duplicatePayload, allowDuplicate: true })).rejects.toThrow()
expect(requests.at(-1)!.body.requestKey).toBe(originalKey)
lose = false
await api.saveExpense(duplicatePayload)
expect(requests.at(-1)!.body.requestKey).toBe(originalKey)
const panelSource = await Bun.file(new URL('../src/components/admin/invoices/ExpensesPanel.tsx', import.meta.url)).text()
expect(panelSource).toContain('expenseSavedToast(saved, !!editing.id)')
console.log('confirmed duplicate retry reuses its key and reports replay: OK')

// Edit form from sen with integer maths; one label list for the panel.
expect(expenseToForm({ id: 1, version: 1, expenseDate: '2026-01-02', vendor: 'A', amountSen: 123456789, category: 'other', notes: '', hasPhoto: false }).amount).toBe('1234567.89')
expect(expenseToForm({ id: 1, version: 1, expenseDate: '2026-01-02', vendor: 'A', amountSen: 5, category: 'other', notes: '', hasPhoto: false }).amount).toBe('0.05')
expect(EXPENSE_CATEGORY_LABEL.software).toBe('Software & langganan')
console.log('edit form amount + labels: OK')

// The toast after a save says what really happened: a retried edit was already saved (not "no new record").
const { expenseSavedToast } = await import('../src/lib/expenses.ts')
expect(expenseSavedToast({ replayed: true }, false)).toEqual({ type: 'warning', title: 'Perbelanjaan ini sudah direkodkan; tiada rekod baru dibuat' })
expect(expenseSavedToast({ replayed: true }, true)).toEqual({ type: 'success', title: 'Perubahan ini sudah disimpan' })
expect(expenseSavedToast({}, true)).toEqual({ type: 'success', title: 'Perbelanjaan dikemas kini' })
expect(expenseSavedToast({}, false)).toEqual({ type: 'success', title: 'Perbelanjaan disimpan' })
console.log('save toast wording: OK')
