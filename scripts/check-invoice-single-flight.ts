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
// Closing a client / business / product form asks first when it has unsaved changes.
const tabs = await Bun.file(`${import.meta.dir}/../src/components/admin/invoices/EntityTabs.tsx`).text()
const cancels = tabs.split('\n').filter((l) => l.includes('onCancel='))
expect(cancels.length).toBe(3)
for (const line of cancels) expect(line).toContain('await mayLeave()')
console.log('invoice action double taps: OK')
