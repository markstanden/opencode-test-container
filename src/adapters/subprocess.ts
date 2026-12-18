/**
 * Subprocess port and its `node:child_process` adapter.
 *
 * Thin wiring only: one raw child-process launch for the bounded command
 * runner to compose with the timer port.
 */
import {
    spawn as nodeSpawn,
    type ChildProcess,
    type SpawnOptions,
} from "node:child_process";

export type { ChildProcess, SpawnOptions };

/** One raw child-process launch request. */
export interface SpawnInput {
    /** The executable. */
    command: string;
    /** Its argv, verbatim. */
    args: readonly string[];
    /** Node spawn options. */
    options: SpawnOptions;
}

/** The subprocess capability the bounded command runner depends on. */
export interface Subprocess {
    /** Start one child process. */
    spawn(input: SpawnInput): ChildProcess;
}

/**
 * Start one child process.
 *
 * @param input The command, argv and spawn options.
 * @param input.command The executable.
 * @param input.args Its argv.
 * @param input.options Node spawn options.
 * @returns The running child process.
 */
export function spawn({ command, args, options }: SpawnInput): ChildProcess {
    return nodeSpawn(command, [...args], options);
}

/** The `node:child_process`-backed Subprocess adapter. */
export const nodeSubprocess = { spawn } satisfies Subprocess;
