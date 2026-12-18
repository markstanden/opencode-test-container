/**
 * Pure process-session calculations.
 *
 * Spawning, stream wiring, timers and cancellation stay in `command.ts`; this
 * module owns the immutable shape helpers and session-state transitions the
 * command runner composes around them.
 */
import type { CommandOptions, CommandResult } from "./command.ts";

/** The stdio triple for one child: stdin only when text is supplied. */
export function stdioFor(
    options: CommandOptions,
): ["ignore" | "pipe", "pipe", "pipe"] {
    return [
        options.stdinText === undefined ? (options.stdin ?? "ignore") : "pipe",
        "pipe",
        "pipe",
    ];
}

/** One captured stream, with an exact byte bound. */
export interface Capture {
    /** Complete chunks accepted so far. */
    chunks: Buffer[];
    /** Bytes accepted so far. */
    bytes: number;
    /** Whether the cap was exceeded. */
    overflowed: boolean;
}

/** Decode complete bytes as UTF-8, never splitting a code point. */
export function decode(capture: Capture): string {
    return new TextDecoder("utf-8").decode(Buffer.concat(capture.chunks));
}

/** The mutable session state one child process owns. */
export interface CommandSession {
    /** Settle the pending run promise once. */
    readonly resolve: (result: CommandResult) => void;
    /** The caller's cancellation signal, when supplied. */
    readonly signal: AbortSignal | undefined;
    /** Whether the session has already settled. */
    settled: boolean;
    /** Whether the bounded timeout fired. */
    timedOut: boolean;
    /** Whether either captured stream exceeded its byte bound. */
    overflowed: boolean;
    /** Captured standard output. */
    readonly out: Capture;
    /** Captured standard error. */
    readonly err: Capture;
    /** Cancels the timeout timer, when armed. */
    cancelTimer: (() => void) | null;
    /** Cancels the SIGKILL grace timer, when armed. */
    cancelKillTimer: (() => void) | null;
    /** The detachable cancellation listener, when attached. */
    onAbort: (() => void) | null;
}

/** A fresh session for one child process. */
export function newSession(
    signal: AbortSignal | undefined,
    resolve: (result: CommandResult) => void,
): CommandSession {
    return {
        resolve,
        signal,
        settled: false,
        timedOut: false,
        overflowed: false,
        out: { chunks: [], bytes: 0, overflowed: false },
        err: { chunks: [], bytes: 0, overflowed: false },
        cancelTimer: null,
        cancelKillTimer: null,
        onAbort: null,
    };
}

/** Clear both timers the session owns. */
export function clearTimers(session: CommandSession): void {
    if (session.cancelTimer !== null) session.cancelTimer();
    if (session.cancelKillTimer !== null) session.cancelKillTimer();
}

/** Detach the cancellation listener, when one was attached. */
export function detachAbort(session: CommandSession): void {
    if (session.onAbort !== null) {
        session.signal?.removeEventListener("abort", session.onAbort);
    }
}
