/**
 * Process port and its `process` adapter.
 *
 * Thin wiring only: the running process identity, working directory, argument
 * vector, user/group ids, signal registration and exit code.
 */

/** The process capability OTC's lifecycle and CLI entry point depend on. */
export interface ProcessHost {
    /** The running process id. */
    pid(): number;
    /** The running working directory. */
    cwd(): string;
    /** The process argument vector. */
    argv(): readonly string[];
    /** The running user id, falling back to 1000 when unavailable. */
    uid(): number;
    /** The running group id, falling back to 1000 when unavailable. */
    gid(): number;
    /** Register a one-shot signal listener. */
    onSignal(signal: NodeJS.Signals, listener: () => void): void;
    /** Remove a registered signal listener. */
    offSignal(signal: NodeJS.Signals, listener: () => void): void;
    /** Set the process exit code. */
    setExitCode(code: number): void;
}

/**
 * Read the running process id.
 *
 * @returns The current process id.
 */
export function pid(): number {
    return process.pid;
}

/**
 * Read the running working directory.
 *
 * @returns The current working directory.
 */
export function cwd(): string {
    return process.cwd();
}

/**
 * Read the process argument vector.
 *
 * @returns A copy of the process arguments.
 */
export function argv(): readonly string[] {
    return [...process.argv];
}

/**
 * Read the running user id, falling back to 1000 when unavailable.
 *
 * @returns The current user id.
 */
export function uid(): number {
    return process.getuid?.() ?? 1000;
}

/**
 * Read the running group id, falling back to 1000 when unavailable.
 *
 * @returns The current group id.
 */
export function gid(): number {
    return process.getgid?.() ?? 1000;
}

/**
 * Register a one-shot signal listener.
 *
 * @param signal The signal name.
 * @param listener The cancellation listener.
 */
export function onSignal(signal: NodeJS.Signals, listener: () => void): void {
    process.once(signal, listener);
}

/**
 * Remove a registered signal listener.
 *
 * @param signal The signal name.
 * @param listener The cancellation listener.
 */
export function offSignal(signal: NodeJS.Signals, listener: () => void): void {
    process.removeListener(signal, listener);
}

/**
 * Set the process exit code.
 *
 * @param code The exit code to record.
 */
export function setExitCode(code: number): void {
    process.exitCode = code;
}

/** The `process`-backed ProcessHost adapter. */
export const nodeProcess = {
    pid,
    cwd,
    argv,
    uid,
    gid,
    onSignal,
    offSignal,
    setExitCode,
} satisfies ProcessHost;
