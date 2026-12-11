/** Ignore a repeated click while an action is still running. */
export function singleFlight<A extends unknown[]>(action: (...args: A) => Promise<void>) {
    let running = false
    return async (...args: A) => {
        if (running) return
        running = true
        try { await action(...args) } finally { running = false }
    }
}
