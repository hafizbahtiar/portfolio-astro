import type { InvoiceInput, Line } from './invoices'

/** Ask again if another possible duplicate appeared since the last confirmation. */
export async function confirmPossibleDraft<T>(send: (acknowledgedId: number) => Promise<T>, confirm: (id: number) => Promise<boolean>): Promise<T> {
    let acknowledgedId = 0
    while (true) {
        try { return await send(acknowledgedId) } catch (error) {
            const e = error as { message?: string; data?: { field?: string } }
            const id = e.data?.field === 'duplicateDraft' ? Number(e.message?.match(/Draf #(\d+)/)?.[1]) : 0
            if (!Number.isSafeInteger(id) || id < 1) throw error
            if (!(await confirm(id))) throw Error('Permintaan dibatalkan. Semak senarai draf dahulu.')
            acknowledgedId = id
        }
    }
}

/** A rebuilt form has fresh UUIDs; only the item order and parent relationships identify its content. */
export function draftIdentity(draft: InvoiceInput) {
    const { requestKey: _key, reason: _reason, version: _version, lines, ...content } = draft
    const positions = new Map(lines.map((line, index) => [line.id, index]))
    if (positions.size !== lines.length) throw Error('ID item berulang.')
    return {
        ...content, lines: lines.map(({ id: _id, parentId, ...line }) => {
            const parentIndex = parentId === null ? null : positions.get(parentId)
            if (parentIndex === undefined) throw Error('Kumpulan item tidak ditemui.')
            return { ...line, parentIndex }
        })
    }
}

/** Stable UUIDs make the same pending request byte-for-byte identical after a page reload. */
export async function draftLinesForKey(lines: Line[], key: string): Promise<Line[]> {
    const ids = await Promise.all(lines.map(async (_line, index) => {
        const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`invoice-line:${key}:${index}`)))
        bytes[6] = (bytes[6] & 0x0f) | 0x40
        bytes[8] = (bytes[8] & 0x3f) | 0x80
        const hex = [...bytes.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }))
    const byId = new Map(lines.map((line, index) => [line.id, ids[index]]))
    return lines.map((line, index) => ({ ...line, id: ids[index], parentId: line.parentId === null ? null : byId.get(line.parentId)! }))
}
