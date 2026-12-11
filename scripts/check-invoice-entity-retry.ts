import { expect } from 'bun:test'
import { createEntityRetry, createDurableRetry, afterConfirmedWrite, hasDuplicatePayment } from '../src/lib/invoice-entity-retry'

const stored = new Map<string, string>()
const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value) },
    removeItem: (key: string) => { stored.delete(key) },
}
const value = { name: 'Private client', email: 'private@example.test' }
const keys: string[] = []
const send = async (key: string) => { keys.push(key); throw Error('Lost response') }
await expect(createEntityRetry(storage)('clients', value, send)).rejects.toThrow('Lost response')
expect([...stored.keys()].join()).not.toContain('Private client')
expect([...stored.keys()].join()).not.toContain('private@example.test')
// A fresh instance represents a page reload; it must reuse the original key.
await expect(createEntityRetry(storage)('clients', value, send)).rejects.toThrow('Lost response')
expect(keys[0]).toBe(keys[1])
let changedKey = ''
await expect(createEntityRetry(storage)('clients', { ...value, name: 'Other' }, async (key) => { changedKey = key; throw Error('Lost') })).rejects.toThrow()
expect(changedKey).not.toBe(keys[0])
await createEntityRetry(storage)('clients', value, async (key) => { keys.push(key); return { id: 1 } })
await createEntityRetry(storage)('clients', value, async (key) => { keys.push(key); return { id: 2 } })
expect(keys[2]).toBe(keys[0])
expect(keys[3]).not.toBe(keys[0])
const fallback = createEntityRetry({ getItem: () => { throw Error('disabled') }, setItem: () => { throw Error('disabled') }, removeItem: () => { throw Error('disabled') } })
const fallbackKeys: string[] = []
await expect(fallback('clients', value, async (key) => { fallbackKeys.push(key); throw Error('Lost') })).rejects.toThrow()
await fallback('clients', value, async (key) => { fallbackKeys.push(key); return { id: 1 } })
expect(fallbackKeys[0]).toBe(fallbackKeys[1])
await expect(createEntityRetry(storage)('clients', value, async () => null)).rejects.toThrow('Sesi tamat')
const paymentKeys: string[] = []
const payment = { invoiceId: 8, amountSen: 10000, paymentDate: '2026-12-10' }
await expect(createDurableRetry(storage)('payments/8', payment, async (key) => { paymentKeys.push(key); throw Error('Lost response') })).rejects.toThrow()
await createDurableRetry(storage)('payments/8', payment, async (key) => { paymentKeys.push(key); return { ok: true } })
expect(paymentKeys[0]).toBe(paymentKeys[1])
await createDurableRetry(storage)('payments/8', payment, async (key) => { paymentKeys.push(key); return { ok: true } })
expect(paymentKeys[2]).not.toBe(paymentKeys[0])
const samePayment = { amountSen: 10000, paymentDate: '2026-12-10', status: 'active', requestKey: paymentKeys[0] }
expect(hasDuplicatePayment([samePayment], payment, paymentKeys[0])).toBe(false)
expect(hasDuplicatePayment([samePayment], payment, paymentKeys[2])).toBe(true)
expect(hasDuplicatePayment([{ ...samePayment, status: 'void' }], payment, paymentKeys[2])).toBe(false)
let sent = false
await expect(createDurableRetry(null)('payments/8', payment, async () => { sent = true; return true })).rejects.toThrow()
expect(sent).toBe(false)
await expect(afterConfirmedWrite('Bayaran direkodkan', async () => { throw Error('Network') })).rejects.toThrow('Bayaran direkodkan')
await expect(createDurableRetry({ getItem: () => null, setItem: () => { throw Error('blocked') }, removeItem: () => { } })('payments/8', payment, async () => { sent = true; return true })).rejects.toThrow()
expect(sent).toBe(false)
await expect(createDurableRetry({ getItem: () => null, setItem: () => { }, removeItem: () => { } })('payments/8', payment, async () => { sent = true; return true })).rejects.toThrow()
expect(sent).toBe(false)
const stuck = new Map<string, string>()
const stuckStorage = { getItem: (key: string) => stuck.get(key) ?? null, setItem: (key: string, value: string) => { stuck.set(key, value) }, removeItem: () => { throw Error('blocked') } }
await expect(createDurableRetry(stuckStorage)('payments/8', payment, async () => true)).rejects.toThrow('berjaya')
console.log('invoice entity retry survives lost responses and reloads: OK')
