import { expect } from 'bun:test'
import { singleFlight } from '../src/lib/invoice-single-flight'

let calls = 0
let release!: () => void
const pending = new Promise<void>((resolve) => { release = resolve })
const run = singleFlight(async () => { calls++; await pending })
const first = run()
const second = run()
expect(calls).toBe(1)
release()
await Promise.all([first, second])
await run()
expect(calls).toBe(2)
const manager = await Bun.file(`${import.meta.dir}/../src/components/admin/invoices/InvoicesManager.tsx`).text()
for (const form of ['Client', 'Business', 'Product'])
    expect(manager).not.toContain(`onClick={() => set${form}(null)}`)
console.log('invoice action double taps: OK')
