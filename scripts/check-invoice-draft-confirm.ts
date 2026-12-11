import { expect } from 'bun:test'
import { confirmPossibleDraft } from '../src/lib/invoice-draft-retry'

const conflict = (id: number) => Object.assign(Error(`Draf #${id} mungkin sudah wujud.`), { data: { field: 'duplicateDraft' } })
const seen: number[] = []
const confirmed: number[] = []
const result = await confirmPossibleDraft(async (id) => {
    seen.push(id)
    if (id === 0) throw conflict(4)
    if (id === 4) throw conflict(5)
    return 'created'
}, async (id) => { confirmed.push(id); return true })
expect(result).toBe('created')
expect(seen).toEqual([0, 4, 5])
expect(confirmed).toEqual([4, 5])
await expect(confirmPossibleDraft(async () => { throw conflict(8) }, async () => false)).rejects.toThrow('dibatalkan')
await expect(confirmPossibleDraft(async () => { throw Error('network failed') }, async () => true)).rejects.toThrow('network failed')
console.log('possible duplicate prompts and races: OK')
