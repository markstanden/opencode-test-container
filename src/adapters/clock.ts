/**
 * Clock port and its `Date` adapter.
 *
 * Thin wiring only: wall-clock reads for timestamps and elapsed-time bounds.
 */

/** The wall-clock capability OTC's evidence writers depend on. */
export interface Clock {
    /** The current instant. */
    now(): Date;
    /** The current instant as ISO-8601 text. */
    nowIso(): string;
    /** The current instant in Unix milliseconds. */
    nowMs(): number;
}

/**
 * Read the current wall-clock instant.
 *
 * @returns The current instant.
 */
export function now(): Date {
    return new Date();
}

/**
 * Read the current instant as ISO-8601 text.
 *
 * @returns The current instant in ISO-8601 form.
 */
export function nowIso(): string {
    return new Date().toISOString();
}

/**
 * Read the current instant in Unix milliseconds.
 *
 * @returns Milliseconds since the Unix epoch.
 */
export function nowMs(): number {
    return Date.now();
}

/** The `Date`-backed Clock adapter. */
export const nodeClock = { now, nowIso, nowMs } satisfies Clock;
