export const COMMANDS = [
    "validate",
    "prepare",
    "delivery-check",
    "freeze",
    "run",
    "judge",
    "assess",
    "close",
    "analyse",
    "status",
    "help",
    "version",
] as const;

/** One command name. */
export type Command = (typeof COMMANDS)[number];

/** Parsed command-line options. */
export interface CliOptions {
    /** The command value. */
    command: Command;
    /** The campaign value. */
    campaign: string | null;
    /** The root value. */
    root: string | null;
    /** The out value. */
    out: string | null;
    /** The slots value. */
    slots: string[];
    /** The json value. */
    json: boolean;
    /** The dry run value. */
    dryRun: boolean;
    /** The passthrough value. */
    passthrough: string[];
    /** The help value. */
    help: boolean;
    /** The flags the caller supplied explicitly, so intent can be checked. */
    provided: string[];
}

/** The flags each command accepts. `--help` is accepted everywhere. */
const COMMAND_FLAGS: Record<Command, readonly string[]> = {
    validate: ["--campaign", "--json"],
    prepare: ["--campaign", "--root"],
    "delivery-check": ["--root"],
    freeze: ["--root"],
    run: ["--root", "--slot", "--passthrough", "--dry-run", "--json"],
    judge: ["--root", "--slot", "--dry-run", "--json"],
    assess: ["--root", "--slot", "--json"],
    close: ["--root"],
    analyse: ["--root", "--out"],
    status: ["--root", "--json"],
    help: [],
    version: [],
};

/**
 * Refuse a flag the command does not define, and a selector that names no
 * usable slot. Both are input errors, not operational ones, and are decided
 * before any command handler reads state, claims spend or mutates evidence.
 * @param options The parsed options.
 * @returns Nothing; an unsupported flag or selector throws a usage error.
 */
export function assertCommandIntent(options: CliOptions): void {
    const allowed = COMMAND_FLAGS[options.command];
    for (const flag of options.provided) {
        if (flag === "--help") continue;
        if (!allowed.includes(flag)) {
            throw new UsageError(`${options.command} does not accept ${flag}`);
        }
    }
    if (options.provided.includes("--slot") && options.slots.length === 0) {
        throw new UsageError(
            "--slot needs at least one non-empty slot id (omit it to select the schedule)",
        );
    }
}

/** Environment-backed defaults for the public CLI entry point. */
export interface CliDefaults {
    /** The default campaign document, or null. */
    campaign: string | null;
    /** The default campaign root, or null. */
    root: string | null;
}

/** Take one option's value, refusing a missing or flag-like value. */
function takeOptionValue(name: string, args: string[]): string {
    const next = args.shift();
    if (next === undefined || next.startsWith("--")) {
        throw new UsageError(`${name} needs a value`);
    }
    return next;
}

/**
 * Split one comma-separated slot selector. Every slot is required: an empty
 * or whitespace-only slot, an empty segment, and a duplicate are input errors,
 * never an invitation to fall back to the whole schedule.
 * @param name The flag that supplied the value.
 * @param raw The raw selector value.
 * @returns The selected slot ids in order.
 */
function slotSelector(name: string, raw: string): string[] {
    const parts = raw.split(",").map((entry) => entry.trim());
    if (parts.includes("")) {
        throw new UsageError(
            `${name} needs comma-separated slot ids with no empty entry`,
        );
    }
    const unique = new Set(parts);
    if (unique.size !== parts.length) {
        throw new UsageError(`${name} names the same slot more than once`);
    }
    return parts;
}

/** Apply one value-bearing option; false when the argument is unknown. */
function applyOption(
    options: CliOptions,
    arg: string,
    args: string[],
): boolean {
    switch (arg) {
        case "--campaign":
            options.campaign = takeOptionValue(arg, args);
            return true;
        case "--root":
            options.root = takeOptionValue(arg, args);
            return true;
        case "--out":
            options.out = takeOptionValue(arg, args);
            return true;
        case "--slot":
            options.slots.push(
                ...slotSelector(arg, takeOptionValue(arg, args)),
            );
            return true;
        case "--passthrough":
            options.passthrough.push(takeOptionValue(arg, args));
            return true;
        default:
            return false;
    }
}

/** Resolve the command name, refusing an unknown one. */
function commandOf(first: string): Command {
    if (!(COMMANDS as readonly string[]).includes(first)) {
        throw new UsageError(`unknown command ${first}`);
    }
    return first as Command;
}

/** Apply every remaining argument to the options. */
function parseOptionLoop(options: CliOptions, args: string[]): void {
    while (args.length > 0) {
        const arg = args.shift();
        if (arg === undefined) break;
        if (arg === "--help" || arg === "-h") {
            options.help = true;
            options.provided.push("--help");
        } else if (arg === "--json") {
            options.json = true;
            options.provided.push(arg);
        } else if (arg === "--dry-run") {
            options.dryRun = true;
            options.provided.push(arg);
        } else if (!applyOption(options, arg, args)) {
            throw new UsageError(`unknown option ${arg}`);
        } else {
            options.provided.push(arg);
        }
    }
}

/**
 * The complete option set for one parse, with explicit defaults.
 * @param defaults The campaign and root defaults.
 * @returns A fresh, independent option set.
 */
export function defaultOptions(defaults: CliDefaults): CliOptions {
    return {
        command: "help",
        campaign: defaults.campaign,
        root: defaults.root,
        out: null,
        slots: [],
        json: false,
        dryRun: false,
        passthrough: [],
        help: false,
        provided: [],
    };
}

/**
 * Parse argv into a command and its options using explicit defaults. The
 * calculation never reads the environment; the public entry point supplies
 * the environment-backed defaults.
 * @param argv Arguments after the executable.
 * @param defaults The campaign and root defaults.
 * @returns The parsed options.
 */
export function parseArgsWithDefaults(
    argv: readonly string[],
    defaults: CliDefaults,
): CliOptions {
    const options = defaultOptions(defaults);
    const args = [...argv];
    const first = args.shift();
    if (first === undefined || first === "--help" || first === "-h") {
        return options;
    }
    if (first === "--version" || first === "-v") {
        options.command = "version";
        return options;
    }
    options.command = commandOf(first);
    parseOptionLoop(options, args);
    assertCommandIntent(options);
    return options;
}

/** A command-line usage refusal. */
export class UsageError extends Error {}
