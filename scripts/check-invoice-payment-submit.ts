import { expect } from 'bun:test'
import { createDurableRetry, submitPayment } from '../src/lib/invoice-entity-retry'

// A fake server: payments keyed like the backend (same key = same payment, never a second row).
type P = { id: number; amountSen: number; paymentDate: string; status: string; requestKey: string | null; receiptNo: string | null }
const rows: P[] = []
const server = (lose: boolean) => async (key: string, allowDuplicate: boolean) => {
    if (!rows.some((p) => p.requestKey === key)) {
        if (!allowDuplicate && rows.some((p) => p.status === 'active' && p.amountSen === 5000)) throw Error('twin refused')
        rows.push({ id: rows.length + 1, amountSen: 5000, paymentDate: '2026-12-10', status: 'active', requestKey: key, receiptNo: `RCP-2026-000${rows.length + 1}` })
    }
    if (lose) throw Error('Lost response')
    return { payments: [...rows] }
}
const stored = new Map<string, string>()
const storage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) }
const payment = { amountSen: 5000, paymentDate: '2026-12-10', method: '', reference: '', notes: '' }
const latest = async () => ({ payments: [...rows] })
let confirms = 0
const confirm = async () => (confirms++, true)

// 1. The payment commits but its response is lost: the key stays for a retry.
await expect(submitPayment(createDurableRetry(storage), 7, payment, { latest, confirmTwin: confirm, pay: server(true) })).rejects.toThrow('Lost')
expect(rows.length).toBe(1)
// 2. After a reload the same entry is pressed again: no second row, no "second payment?" question, and the
//    result says it was recorded earlier (not "recorded now"), so the owner is not misled.
let paid = 0
const again = await submitPayment(createDurableRetry(storage), 7, payment, { latest, confirmTwin: confirm, pay: async (k, d) => (paid++, server(false)(k, d)) })
expect(rows.length).toBe(1)
expect(paid).toBe(0)
expect(confirms).toBe(0)
expect(again.already).toBe('RCP-2026-0001')
// 3. A genuine second payment with the same details: a fresh key, asked once, recorded once.
const second = await submitPayment(createDurableRetry(storage), 7, payment, { latest, confirmTwin: confirm, pay: server(false) })
expect(second.already).toBeUndefined()
expect(confirms).toBe(1)
expect(rows.length).toBe(2)
// 4. Declining the question sends nothing.
await expect(submitPayment(createDurableRetry(storage), 7, payment, { latest, confirmTwin: async () => false, pay: server(false) })).rejects.toThrow('dibatalkan')
expect(rows.length).toBe(2)
// The real form must keep the amount when it tells the owner to press again.
const manager = await Bun.file(`${import.meta.dir}/../src/components/admin/invoices/InvoicesManager.tsx`).text()
const alreadyBranch = manager.slice(manager.indexOf('if (result.already !== undefined)'), manager.indexOf("setPayment({ ...payment, amount: '' })\n                                                                await afterConfirmedWrite('Bayaran telah direkodkan'"))
expect(alreadyBranch).toContain('tekan Rekod bayaran sekali lagi')
expect(alreadyBranch).not.toContain("setPayment({ ...payment, amount: '' })")
console.log('payment submit: lost response, reload, genuine second payment: OK')
