/**
 * Timer port and its global-timer adapter.
 *
 * Thin wiring only: one delayed callback whose cancellation is owned by the
 * caller as a returned closure.
 */

/** The timer capability the bounded command runner depends on. */
export interface Timer {
    /** Schedule one callback after `ms` milliseconds. */
    after(ms: number, callback: () => void): () => void;
}

/**
 * Schedule one callback after a delay.
 *
 * @param ms Delay in milliseconds.
 * @param callback Work to run when the delay elapses.
 * @returns A cancellation closure that clears the timer.
 */
export function after(ms: number, callback: () => void): () => void {
    const handle = setTimeout(callback, ms);
    return () => {
        clearTimeout(handle);
    };
}

/**
 * Wait synchronously for a bounded delay.
 *
 * @param ms Delay in milliseconds.
 */
export function sleepSync(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The global-timer-backed Timer adapter. */
export const nodeTimer = { after } satisfies Timer;
