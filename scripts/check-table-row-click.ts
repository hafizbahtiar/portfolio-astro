// DataTable onRowClick: a click on the row opens it, a click on a link / button / field inside the row does not.
import { expect } from 'bun:test'
import { isRowClick } from '../src/lib/table-row-click'
const el = (hit: boolean) => ({ closest: (sel: string) => (hit && sel.includes('button') ? {} : null) })
expect(isRowClick(el(false) as any)).toBe(true)
expect(isRowClick(el(true) as any)).toBe(false)
expect(isRowClick(null)).toBe(false)
const dt = await Bun.file(`${import.meta.dir}/../src/components/ui/DataTable.tsx`).text()
expect(dt).toContain('onRowClick?: (row: TData) => void')
expect(dt.match(/isRowClick\(/g)?.length).toBe(2) // desktop row + mobile card
console.log('table row click: OK')
