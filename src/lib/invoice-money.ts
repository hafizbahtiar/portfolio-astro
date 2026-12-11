/** Convert typed decimal text to scaled integer units without parsing a floating-point value. */
export function decimalToUnits(value: string, places: 2 | 3): number {
    if (value === '' || value === '.') return 0
    const match = /^(\d*)(?:\.(\d*))?$/.exec(value)
    if (!match || (match[2]?.length ?? 0) > places) return NaN
    const integer = Number(match[1] || '0')
    const fraction = Number((match[2] || '').padEnd(places, '0'))
    const result = integer * 10 ** places + fraction
    return Number.isSafeInteger(result) ? result : NaN
}

/** Format decimal text without changing its value or passing it through floating point. */
export function formatCurrencyInput(value: string, padFraction = false): string {
    if (!value || !/^\d*(?:\.\d{0,2})?$/.test(value)) return value
    const [integer, fraction] = value.split('.')
    const grouped = (integer || (padFraction ? '0' : '')).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    return padFraction ? `${grouped}.${(fraction ?? '').padEnd(2, '0')}` : fraction === undefined ? grouped : `${grouped}.${fraction}`
}
/** Map a cursor position in ungrouped text to the same position after inserting commas. */
export function currencyCaret(formatted: string, plainPosition: number): number {
    let position = 0, count = 0
    while (position < formatted.length && count < plainPosition) {
        if (formatted[position] !== ',') count++
        position++
    }
    return position
}
export const validCurrencyPaste = (value: string) => /^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)
export function insertCurrencyText(display: string, start: number, end: number, text: string): { value: string; caret: number } | null {
    if (!validCurrencyPaste(text)) return null
    const before = display.slice(0, start).replace(/,/g, '')
    const inserted = text.replace(/,/g, '')
    const value = before + inserted + display.slice(end).replace(/,/g, '')
    return /^\d*(?:\.\d{0,2})?$/.test(value) ? { value, caret: before.length + inserted.length } : null
}

/** Only ordinary digit edits and deletions may temporarily disrupt the commas inserted by the formatter. */
export function normalizeCurrencyEdit(value: string, inputType: string, inserted: string | null): string | null {
    if (inputType === 'insertText' && inserted === ',') return null
    // Digits (and a point) typed, committed by an IME or composed: the only commas in the value are the formatter's.
    const ordinaryEdit =
        inputType.startsWith('delete') ||
        ((inputType === 'insertText' || inputType === 'insertCompositionText') && inserted !== null && /^[0-9.]+$/.test(inserted))
    if (!ordinaryEdit && value.includes(',') && !validCurrencyPaste(value)) return null
    const plain = value.replace(/,/g, '')
    return /^\d*(?:\.\d{0,2})?$/.test(plain) ? plain : null
}

/** Make partial decimal input match the value shown on blur and the backend's strict parser. */
export function canonicalDecimal(value: string): string | null {
    if (!/^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(value)) return null
    const [integer, fraction = ''] = value.split('.')
    return `${integer || '0'}.${fraction.padEnd(2, '0')}`
}

const halfUp = (value: number, divisor: number) => {
    if (!Number.isSafeInteger(value) || value < 0) return NaN
    const remainder = value % divisor
    return (value - remainder) / divisor + (remainder * 2 >= divisor ? 1 : 0)
}
export const lineAmountSen = (quantityMilli: number, unitPriceSen: number) => halfUp(quantityMilli * unitPriceSen, 1000)
export const percentOfSen = (amountSen: number, basisPoints: number) => halfUp(amountSen * basisPoints, 10000)
