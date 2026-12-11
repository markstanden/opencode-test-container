import { spawn } from "node:child_process";

/** The bounded result of one child process. */
export interface CommandResult {
    /** The status value. */
    status: number | null;
    /** The signal value. */
    signal: NodeJS.Signals | null;
    /** The stdout value. */
    stdout: string;
    /** The stderr value. */
    stderr: string;
    /** The timed out value. */
    timedOut: boolean;
    /** The error value. */
    error: string | null;
    /**
     * Whether either captured stream exceeded its byte limit. An overflow is
     * deliberate truncation and never usable evidence.
     */
    overflowed?: boolean;
}

/** Limits for one process call. */
export interface CommandOptions {
    /** The cwd value. */
    cwd?: string;
    /** The env value. */
    env?: NodeJS.ProcessEnv;
    /** The timeout ms value. */
    timeoutMs?: number;
    /**
     * The byte limit applied to stdout and to stderr independently; defaults
     * to 64 MiB per stream. Exceeding it is reported, never silently absorbed.
     */
    maxBuffer?: number;
    /** The stdin value. */
    stdin?: "ignore" | "pipe";
    /**
     * Exact bytes written to the child's stdin before it runs. The stream is
     * closed immediately, so a reader such as `opencode run` sees a complete
     * prompt without any argument-vector size limit.
     */
    stdinText?: string;
    /** Cancels the child with the same bounded grace as a timeout. */
    signal?: AbortSignal;
}

/** The stdio triple for one child: stdin only when text is supplied. */
function stdioFor(
    options: CommandOptions,
): ["ignore" | "pipe", "pipe", "pipe"] {
    return [
        options.stdinText === undefined ? (options.stdin ?? "ignore") : "pipe",
        "pipe",
        "pipe",
    ];
}

/** Feed exact stdin text, tolerating a child that exits before reading. */
function feedStdin(
    child: ReturnType<typeof spawn>,
    text: string | undefined,
): void {
    if (text === undefined) return;
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(text);
}

/**
 * Wire one cancellation signal to bounded SIGTERM-then-SIGKILL.
 * @param child The running child.
 * @param signal The caller's cancellation signal.
 * @param settled Whether the call has already settled.
 * @returns The handler to detach, and any kill timer it set synchronously.
 */
function cancellationHook(
    child: ReturnType<typeof spawn>,
    signal: AbortSignal | undefined,
    settled: () => boolean,
): { handler: (() => void) | null; killTimer?: NodeJS.Timeout } {
    if (signal === undefined) return { handler: null };
    const handler = (): void => {
        if (settled()) return;
        child.kill("SIGTERM");
        setTimeout(() => {
            if (!settled()) child.kill("SIGKILL");
        }, 2_000);
    };
    if (signal.aborted) handler();
    else signal.addEventListener("abort", handler, { once: true });
    return { handler };
}

/** One captured stream, with an exact byte bound. */
interface Capture {
    /** Complete chunks accepted so far. */
    chunks: Buffer[];
    /** Bytes accepted so far. */
    bytes: number;
    /** Whether the cap was exceeded. */
    overflowed: boolean;
}

/** Decode complete bytes as UTF-8, never splitting a code point. */
function decode(capture: Capture): string {
    return new TextDecoder("utf-8").decode(Buffer.concat(capture.chunks));
}

/**
 * Run one child process without a shell, bounded in time and bytes. This is
 * the only place OTC spawns a process; adapters inject it so ordinary tests
 * never need Podman or OpenCode.
 *
 * The byte limit is per stream. A chunk that would cross it marks the capture
 * as overflowed and kills the child, so memory stays bounded and an
 * over-limit stream can never be mistaken for complete output.
 * @param command The executable.
 * @param args Its argv, verbatim.
 * @param options Working directory, environment, timeout and capture caps.
 * @returns The bounded result; a spawn failure is data, not an exception.
 */
interface CommandSession {
    readonly resolve: (result: CommandResult) => void;
    readonly signal: AbortSignal | undefined;
    settled: boolean;
    timedOut: boolean;
    overflowed: boolean;
    readonly out: Capture;
    readonly err: Capture;
    timer: NodeJS.Timeout | null;
    killTimer: NodeJS.Timeout | null;
    onAbort: (() => void) | null;
}

/** A fresh session for one child process. */
function newSession(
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
        timer: null,
        killTimer: null,
        onAbort: null,
    };
}

/** Clear both timers the session owns. */
function clearTimers(session: CommandSession): void {
    if (session.timer !== null) clearTimeout(session.timer);
    if (session.killTimer !== null) clearTimeout(session.killTimer);
}

/** Detach the cancellation listener, when one was attached. */
function detachAbort(session: CommandSession): void {
    if (session.onAbort !== null) {
        session.signal?.removeEventListener("abort", session.onAbort);
    }
}

/** Settle the session once, with the accumulated capture state. */
function finish(session: CommandSession, result: Partial<CommandResult>): void {
    if (session.settled) return;
    session.settled = true;
    clearTimers(session);
    detachAbort(session);
    session.resolve({
        status: result.status ?? null,
        signal: result.signal ?? null,
        stdout: result.stdout ?? decode(session.out),
        stderr: result.stderr ?? decode(session.err),
        timedOut: session.timedOut,
        error: result.error ?? null,
        overflowed:
            session.overflowed ||
            session.out.overflowed ||
            session.err.overflowed,
    });
}

/** Append one chunk, enforcing the per-stream byte cap. */
function appendCapture(
    session: CommandSession,
    capture: Capture,
    chunk: Buffer | string,
    maxBuffer: number,
    child: ReturnType<typeof spawn>,
): void {
    if (capture.overflowed) return;
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (capture.bytes + bytes.byteLength > maxBuffer) {
        capture.overflowed = true;
        session.overflowed = true;
        child.kill("SIGKILL");
        return;
    }
    capture.chunks.push(bytes);
    capture.bytes += bytes.byteLength;
}

/** Arm the timeout and the bounded SIGTERM-to-SIGKILL grace. */
function armTimeout(
    session: CommandSession,
    child: ReturnType<typeof spawn>,
    timeoutMs: number,
): void {
    session.timer = setTimeout(() => {
        session.timedOut = true;
        child.kill("SIGTERM");
        session.killTimer = setTimeout(() => {
            if (!session.settled) child.kill("SIGKILL");
        }, 2_000);
    }, timeoutMs);
}

/** Wire streams, cancellation, timeout and terminal events to the session. */
function wireChild(
    session: CommandSession,
    child: ReturnType<typeof spawn>,
    options: CommandOptions,
    maxBuffer: number,
): void {
    feedStdin(child, options.stdinText);
    child.stdout?.on("data", (chunk: Buffer | string) =>
        appendCapture(session, session.out, chunk, maxBuffer, child),
    );
    child.stderr?.on("data", (chunk: Buffer | string) =>
        appendCapture(session, session.err, chunk, maxBuffer, child),
    );
    child.on("error", (error) => finish(session, { error: error.message }));
    const cancellation = cancellationHook(
        child,
        options.signal,
        () => session.settled,
    );
    session.onAbort = cancellation.handler;
    if (cancellation.killTimer !== undefined) {
        session.killTimer = cancellation.killTimer;
    }
    armTimeout(session, child, options.timeoutMs ?? 120_000);
    child.on("close", (status, signal) => finish(session, { status, signal }));
}

/** Spawn one child and hand it to the session wiring. */
function startSession(
    command: string,
    args: readonly string[],
    options: CommandOptions,
    resolve: (result: CommandResult) => void,
): void {
    const session = newSession(options.signal, resolve);
    const maxBuffer = options.maxBuffer ?? 64 * 1024 * 1024;
    let child: ReturnType<typeof spawn>;
    try {
        child = spawn(command, [...args], {
            cwd: options.cwd,
            env: options.env,
            stdio: stdioFor(options),
        });
    } catch (error) {
        finish(session, {
            error: error instanceof Error ? error.message : String(error),
        });
        return;
    }
    wireChild(session, child, options, maxBuffer);
}

/**
 * Run one child process without a shell, bounded in time and bytes. This is
 * the only place OTC spawns a process; adapters inject it so ordinary tests
 * never need Podman or OpenCode.
 *
 * The byte limit is per stream. A chunk that would cross it marks the capture
 * as overflowed and kills the child, so memory stays bounded and an
 * over-limit stream can never be mistaken for complete output.
 * @param command The executable.
 * @param args Its argv, verbatim.
 * @param options Working directory, environment, timeout and capture caps.
 * @returns The bounded result; a spawn failure is data, not an exception.
 */
export function runCommand(
    command: string,
    args: readonly string[],
    options: CommandOptions = {},
): Promise<CommandResult> {
    // Cancellation before launch must not create a child at all. Checking
    // after `spawn` would still pay for process creation and exec.
    if (options.signal?.aborted === true) {
        return Promise.resolve({
            status: null,
            signal: null,
            stdout: "",
            stderr: "",
            timedOut: false,
            error: "not started: signal already aborted",
        });
    }
    return new Promise((resolve) =>
        startSession(command, args, options, resolve),
    );
}
