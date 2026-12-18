/**
 * Environment port and its `process.env` / `node:os` adapter.
 *
 * Thin wiring only: named environment reads, an environment snapshot and the
 * host temporary directory.
 */
import { tmpdir as nodeTmpdir } from "node:os";

/** The environment capability OTC's session and CLI wiring depends on. */
export interface Environment {
    /** Read one named environment variable. */
    read(name: string): string | undefined;
    /** Snapshot the current process environment. */
    all(): NodeJS.ProcessEnv;
    /** Resolve the host temporary directory. */
    tmpdir(): string;
}

/**
 * Read one named environment variable.
 *
 * @param name Variable name.
 * @returns The value, or undefined when the name is absent.
 */
export function read(name: string): string | undefined {
    return process.env[name];
}

/**
 * Snapshot the current process environment.
 *
 * @returns A fresh copy of the environment.
 */
export function all(): NodeJS.ProcessEnv {
    return { ...process.env };
}

/**
 * Resolve the host temporary directory.
 *
 * @returns The temporary directory path.
 */
export function tmpdir(): string {
    return nodeTmpdir();
}

/** The `process.env` / `node:os`-backed Environment adapter. */
export const nodeEnv = { read, all, tmpdir } satisfies Environment;
