/** A click on the row itself (not on a link, button or field inside it): DataTable `onRowClick` opens the row. */
const INTERACTIVE = 'a,button,input,select,textarea,label,summary,[role="button"]'
export const isRowClick = (target: { closest(selector: string): unknown } | null) => !!target && !target.closest(INTERACTIVE)
