type KeyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Keep the key after an uncertain response, including across page reloads; never store the form itself. */
export function createEntityRetry(storage: KeyStorage | null, requireStorage = false) {
    const memory = new Map<string, string>()
    return async <T>(resource: string, data: unknown, send: (key: string) => Promise<T | null>): Promise<T> => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([resource, data])))
        const slot = `invoice-create:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`
        let key = memory.get(slot)
        try {
            if (requireStorage && !storage) throw Error('Storage unavailable')
            key ??= storage?.getItem(slot) ?? undefined
        } catch {
            if (requireStorage) throw Error('Simpanan browser tidak tersedia. Semak tetapan browser sebelum meneruskan.')
        }
        key ??= crypto.randomUUID()
        memory.set(slot, key)
        try {
            storage?.setItem(slot, key)
            if (requireStorage && storage?.getItem(slot) !== key) throw Error('Storage unavailable')
        } catch {
            if (requireStorage) throw Error('Simpanan browser tidak tersedia. Semak tetapan browser sebelum meneruskan.')
        }
        const result = await send(key)
        if (result === null) throw Error('Sesi tamat. Sila log masuk dan cuba lagi.')
        try {
            if (storage?.getItem(slot) === key) storage.removeItem(slot)
            if (requireStorage && storage?.getItem(slot) === key) throw Error('Storage unavailable')
        } catch {
            if (requireStorage) throw Error('Permintaan telah berjaya, tetapi simpanan browser tidak dapat dikemas kini. Jangan ulangi; semak rekod dahulu.')
        }
        if (memory.get(slot) === key) memory.delete(slot)
        return result
    }
}
export const createDurableRetry = (storage: KeyStorage | null) => createEntityRetry(storage, true)
export async function afterConfirmedWrite(message: string, refresh: () => Promise<unknown>) {
    try { await refresh() } catch { throw Error(`${message}, tetapi paparan tidak dapat dimuat semula. Sila refresh dan semak rekod.`) }
}
export function hasDuplicatePayment(
    payments: PaymentRow[],
    payment: { amountSen: number; paymentDate: string },
    requestKey: string,
) {
    return payments.some((p) => p.status === 'active' && p.amountSen === payment.amountSen && p.paymentDate === payment.paymentDate && p.requestKey !== requestKey)
}

type PaymentRow = { amountSen: number; paymentDate: string; status: string; requestKey: string | null; receiptNo?: string | null }
type Retry = <T>(resource: string, data: unknown, send: (key: string) => Promise<T | null>) => Promise<T>
/**
 * Record a payment through the durable retry key. A key kept from an earlier, uncertain attempt that the server
 * already committed means "that payment exists": answer `already` (its receipt) instead of reporting a new payment,
 * so a later, genuine identical payment is not silently swallowed - pressing again gets a fresh key and the
 * "second payment?" question. A different key with the same amount and date asks before sending.
 */
export async function submitPayment<I extends { payments: PaymentRow[] }>(
    retry: Retry,
    invoiceId: number,
    payment: { amountSen: number; paymentDate: string; method: string; reference: string; notes: string },
    deps: { latest: () => Promise<I | null>; confirmTwin: () => Promise<boolean>; pay: (requestKey: string, allowDuplicate: boolean) => Promise<I | null> },
): Promise<{ invoice: I; already?: string }> {
    return retry(`payment:${invoiceId}`, payment, async (requestKey) => {
        const latest = await deps.latest().catch(() => {
            throw Error('Status bayaran tidak dapat disahkan. Semak rekod sebelum cuba lagi.')
        })
        if (!latest) throw Error('Invoice tidak ditemui. Semak rekod sebelum cuba lagi.')
        const earlier = latest.payments.find((p) => p.requestKey === requestKey)
        if (earlier) return { invoice: latest, already: earlier.receiptNo ?? '' }
        let allowDuplicate = false
        if (hasDuplicatePayment(latest.payments, payment, requestKey)) {
            if (!(await deps.confirmTwin())) throw Error('Permintaan dibatalkan. Semak senarai bayaran dahulu.')
            allowDuplicate = true
        }
        const invoice = await deps.pay(requestKey, allowDuplicate)
        return invoice ? { invoice } : null
    })
}

/** A credit note / deposit / balance / copy answered from its request key was made by an earlier press. */
export const madeEarlierNotice = (doc: { replayed?: boolean }) =>
    doc.replayed === true ? 'Draf ini sudah dibuat sebelum ini (permintaan terdahulu selesai); tiada draf tambahan dibuat.' : null

const browserStorage = () => {
    try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}
export const entityRetry = createEntityRetry(browserStorage())
export const financialRetry = createDurableRetry(browserStorage())
