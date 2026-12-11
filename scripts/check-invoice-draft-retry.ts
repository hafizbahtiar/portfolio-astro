// A rebuilt draft after reload must retry the same logical request and the same line IDs.
import { expect } from 'bun:test'

const stored = new Map<string, string>()
;(globalThis as any).window = { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } }
const requests: any[] = []
let lose = true
;(globalThis as any).fetch = async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    requests.push(body)
    if (lose) throw TypeError('Failed to fetch after commit')
    // Like the server: a key it already saved returns that draft, marked `replayed`.
    const replayed = requests.slice(0, -1).some((r) => r.requestKey === body.requestKey)
    return new Response(JSON.stringify({ success: true, data: { id: 1, ...(replayed ? { replayed: true } : {}) } }), { status: 201 })
}
const { invoicesService: invoicesApi } = await import('../src/lib/invoices.ts')
const makeDraft = () => {
    const group = crypto.randomUUID()
    return { kind: 'quotation', requestKey: crypto.randomUUID(), reason: '', version: 1, lines: [
        { id: group, parentId: null, type: 'group', title: 'Website' },
        { id: crypto.randomUUID(), parentId: group, type: 'charge', title: 'Page', quantityMilli: 1000, unitPriceSen: 10000 },
    ] } as any
}
await expect(invoicesApi.saveInvoice(makeDraft())).rejects.toThrow()
lose = false
const replay = await invoicesApi.saveInvoice(makeDraft())
expect(requests[1].requestKey).toBe(requests[0].requestKey)
expect(requests[1].lines).toEqual(requests[0].lines)
expect(requests[1].lines[1].parentId).toBe(requests[1].lines[0].id)
expect(replay?.recovered).toBe(true)
const fresh = await invoicesApi.saveInvoice(makeDraft())
expect(requests[2].requestKey).not.toBe(requests[0].requestKey)
expect(fresh?.recovered).toBe(false)
console.log('rebuilt draft retries after reload and preserves group links: OK')

// "Recovered" must come from the server (it returned an existing draft), not from "a key was stored": a first try
// that never reached the server, or a draft deleted since, is created now - the page must not say "no draft made".
lose = true
const offline = makeDraft()
;(globalThis as any).fetch = async () => { throw TypeError('Failed to fetch before send') }
await expect(invoicesApi.saveInvoice(offline)).rejects.toThrow()
;(globalThis as any).fetch = async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)))
    return new Response(JSON.stringify({ success: true, data: { id: 9 } }), { status: 201 }) // created now: no `replayed`
}
const createdNow = await invoicesApi.saveInvoice(offline)
expect(createdNow?.recovered).toBe(false)
;(globalThis as any).fetch = async () => new Response(JSON.stringify({ success: true, data: { id: 9, replayed: true } }), { status: 201 })
expect((await invoicesApi.saveInvoice(makeDraft()))?.recovered).toBe(true)
console.log('recovered follows the server answer: OK')

// Credit note / deposit / balance / copy: a replayed answer is reported as made earlier, never as "draf dibuat".
const { madeEarlierNotice } = await import('../src/lib/invoice-entity-retry.ts')
expect(madeEarlierNotice({ replayed: true })).toContain('sebelum ini')
expect(madeEarlierNotice({})).toBeNull()
console.log('replayed action drafts are reported as made earlier: OK')
