/**
 * The bounded child-command runner.
 *
 * Spawning comes from the Subprocess port and timeout scheduling from the
 * Timer port; this module owns the session wiring, byte caps, cancellation
 * and result shape that compose them.
 */
import { nodeSubprocess, type ChildProcess } from "./subprocess.ts";
import { nodeTimer } from "./timer.ts";
import {
    clearTimers,
    decode,
    detachAbort,
    newSession,
    stdioFor,
    type Capture,
    type CommandSession,
} from "./process-pure.ts";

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

/** Feed exact stdin text, tolerating a child that exits before reading. */
function feedStdin(child: ChildProcess, text: string | undefined): void {
    if (text === undefined) return;
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(text);
}

/**
 * Wire one cancellation signal to bounded SIGTERM-then-SIGKILL.
 * @param child The running child.
 * @param signal The caller's cancellation signal.
 * @returns The handler to detach.
 */
function cancellationHook(
    child: ChildProcess,
    signal: AbortSignal | undefined,
): { handler: (() => void) | null } {
    if (signal === undefined) return { handler: null };
    const handler = (): void => {
        child.kill("SIGTERM");
        nodeTimer.after(2_000, () => {
            child.kill("SIGKILL");
        });
    };
    if (signal.aborted) handler();
    else signal.addEventListener("abort", handler, { once: true });
    return { handler };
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
    chunk: Buffer,
    maxBuffer: number,
    child: ChildProcess,
): void {
    if (capture.overflowed) return;
    if (capture.bytes + chunk.byteLength > maxBuffer) {
        capture.overflowed = true;
        session.overflowed = true;
        child.kill("SIGKILL");
        return;
    }
    capture.chunks.push(chunk);
    capture.bytes += chunk.byteLength;
}

/** Arm the timeout and the bounded SIGTERM-to-SIGKILL grace. */
function armTimeout(
    session: CommandSession,
    child: ChildProcess,
    timeoutMs: number,
): void {
    session.cancelTimer = nodeTimer.after(timeoutMs, () => {
        session.timedOut = true;
        child.kill("SIGTERM");
        session.cancelKillTimer = nodeTimer.after(2_000, () => {
            if (!session.settled) child.kill("SIGKILL");
        });
    });
}

/** Wire streams, cancellation, timeout and terminal events to the session. */
function wireChild(
    session: CommandSession,
    child: ChildProcess,
    options: CommandOptions,
    maxBuffer: number,
): void {
    feedStdin(child, options.stdinText);
    child.stdout?.on("data", (chunk: Buffer) =>
        appendCapture(session, session.out, chunk, maxBuffer, child),
    );
    child.stderr?.on("data", (chunk: Buffer) =>
        appendCapture(session, session.err, chunk, maxBuffer, child),
    );
    child.on("error", (error) => finish(session, { error: error.message }));
    const cancellation = cancellationHook(child, options.signal);
    session.onAbort = cancellation.handler;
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
    let child: ChildProcess;
    try {
        child = nodeSubprocess.spawn({
            command,
            args,
            options: {
                cwd: options.cwd,
                env: options.env,
                stdio: stdioFor(options),
            },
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
