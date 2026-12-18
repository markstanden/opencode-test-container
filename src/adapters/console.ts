/**
 * Console port and its `console` adapter.
 *
 * Thin wiring only: the CLI's stdout and stderr line writes.
 */

/** The console capability the CLI entry point depends on. */
export interface ConsoleHost {
    /** Write one line to stdout. */
    log(line: string): void;
    /** Write one line to stderr. */
    error(line: string): void;
}

/**
 * Write one line to stdout.
 *
 * @param line Line text without a trailing newline.
 */
export function log(line: string): void {
    console.log(line);
}

/**
 * Write one line to stderr.
 *
 * @param line Line text without a trailing newline.
 */
export function error(line: string): void {
    console.error(line);
}

/** The `console`-backed ConsoleHost adapter. */
export const nodeConsole = { log, error } satisfies ConsoleHost;
