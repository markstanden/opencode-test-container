#!/usr/bin/env node
/**
 * The `otc` command line: thin handlers over the lifecycle modules. Every
 * command validates at its boundary, prints actionable problems, and exits
 * 0 (ok), 1 (operational failure) or 2 (usage/validation refusal).
 */
import { realpathSync } from "../adapters/fs.ts";
import { fileURLToPath } from "node:url";
import { prepareCampaign, prepareSummary } from "../campaign/prepare.ts";
import { deliveryCheck, freezeCampaign } from "../campaign/freeze.ts";
import { runCampaign } from "../campaign/run.ts";
import { judgeCampaign } from "../campaign/judge.ts";
import { assessCampaign } from "../campaign/assess.ts";
import { closeCampaign } from "../campaign/close.ts";
import { statusOf } from "../campaign/status.ts";
import { analyseCampaign } from "../reporting/report.ts";
import { loadCampaignBundle } from "../evidence/bundle.ts";
import { packageVersion } from "../evidence/tool-identity.ts";
import * as consoleHost from "../adapters/console.ts";
import * as envHost from "../adapters/env.ts";
import * as processHost from "../adapters/process-host.ts";
import {
    parseArgsWithDefaults,
    requireCampaign,
    requireRoot,
    UsageError,
    type CliOptions,
    type Command,
} from "./otc-pure.ts";

export {
    COMMANDS,
    type CliDefaults,
    type CliOptions,
    type Command,
    UsageError,
    assertCommandIntent,
    defaultOptions,
    parseArgsWithDefaults,
} from "./otc-pure.ts";

/** Usage text, kept identical to the documented command list. */
export const USAGE = `otc — an isolated test sandbox for OpenCode plugins, skills and agent instructions

Usage: otc <command> [options]

Commands:
  validate        Validate a campaign and its suite; no writes
  prepare         Validate, then stage an immutable campaign root
  delivery-check  Recheck staged payloads and the freeze receipt
  freeze          Resolve the image ID and freeze all input identities
  run             Execute scheduled slots through Podman and OpenCode
  judge           Blindly judge completed docs trials from checked evidence
  assess          Deterministically assess captured evidence
  close           Append closure to the ledger (idempotent)
  analyse         Render final analysis after closure
  status          Read-only state and next actions
  help            This text
  version         Print the package version

Options:
  --campaign <file>   Campaign JSON (default: $OTC_CAMPAIGN; validate, prepare)
  --root <dir>        Campaign root (default: $OTC_ROOT)
  --out <dir>         Fresh report directory (analyse)
  --slot <id>         Select a slot; repeat or comma-separate (run, judge, assess)
  --passthrough <name> Pass one named environment variable into the trial (run)
  --dry-run           Plan without dispatching or claiming (run, judge)
  --json              Machine-readable output (validate, run, judge, assess, status)
  --help              This text

A flag a command does not define is refused as a usage error before it reads
state, claims spend or writes evidence. Omitting --slot selects the schedule;
an explicit empty, blank or malformed selector is refused.

Examples:
  otc validate --campaign examples/skills/campaign.json
  otc prepare --campaign campaign.json --root /tmp/otc-run
  otc freeze --root /tmp/otc-run
  otc run --root /tmp/otc-run --dry-run
  otc run --root /tmp/otc-run
  otc judge --root /tmp/otc-run
  otc assess --root /tmp/otc-run
  otc close --root /tmp/otc-run
  otc analyse --root /tmp/otc-run --out /tmp/otc-report
  otc status --root /tmp/otc-run --json
`;

/**
 * Parse argv with the environment defaults of the supported public entry point.
 * @param argv Arguments after the executable.
 * @returns The parsed options.
 */
export function parseArgs(argv: readonly string[]): CliOptions {
    return parseArgsWithDefaults(argv, {
        campaign: envHost.read("OTC_CAMPAIGN") ?? null,
        root: envHost.read("OTC_ROOT") ?? null,
    });
}

/** Print a failure block and return the exit code. */
function fail(problems: string[], code = 2): number {
    for (const problem of problems) consoleHost.error(`otc: ${problem}`);
    return code;
}

/** Print a parser refusal and return the usage exit code. */
function usageFailure(error: unknown): number | null {
    if (!(error instanceof UsageError)) return null;
    consoleHost.error(`otc: ${error.message}`);
    consoleHost.error(USAGE);
    return 2;
}

/** Map a handler exception to a documented exit code and concise message. */
export function handlerFailure(error: unknown): number {
    const message = error instanceof Error ? error.message : String(error);
    // UsageError and an unknown slot selector are invalid input, not an
    // operational failure; both are rejected before any dispatch, so no
    // evidence has been written.
    const usage =
        error instanceof UsageError || message.startsWith("unknown slotId");
    consoleHost.error(`otc: ${message}`);
    return usage ? 2 : 1;
}

/** Dispatch one parsed lifecycle command through its handler. */
async function dispatch(options: CliOptions): Promise<number> {
    const handler = HANDLERS[options.command as DispatchableCommand];
    try {
        return await handler(options);
    } catch (error) {
        return handlerFailure(error);
    }
}

/**
 * Run one command and return its exit code.
 * @param argv Arguments after the executable.
 * @returns The process exit code.
 */
export async function main(argv: readonly string[]): Promise<number> {
    let options: CliOptions;
    try {
        options = parseArgs(argv);
    } catch (error) {
        const usage = usageFailure(error);
        if (usage !== null) return usage;
        throw error;
    }
    if (options.help || options.command === "help") {
        consoleHost.log(USAGE);
        return 0;
    }
    if (options.command === "version") {
        consoleHost.log(packageVersion());
        return 0;
    }
    if (options.command === "analyse" && options.out === null) {
        return fail(["analyse needs --out <fresh-directory>"]);
    }
    return dispatch(options);
}

/** Validate a campaign bundle and print its summary. */
function validate(options: CliOptions): number {
    const loaded = loadCampaignBundle(requireCampaign(options));
    if (!loaded.ok) return fail(loaded.problems);
    const bundle = loaded.value;
    const summary = {
        campaignId: bundle.campaign.campaignId,
        suiteId: bundle.suite.suiteId,
        assessment: bundle.suite.assessment,
        cases: bundle.suite.cases.length,
        arms: bundle.campaign.subjects.length,
        slots: bundle.campaign.schedule.slots.length,
    };
    consoleHost.log(
        options.json
            ? JSON.stringify({ ok: true, ...summary }, null, 2)
            : `valid: ${summary.campaignId} / ${summary.suiteId}; ${summary.cases} case(s), ${summary.arms} arm(s), ${summary.slots} slot(s)`,
    );
    return 0;
}

/** Stage a fresh campaign root. */
function prepare(options: CliOptions): number {
    const prepared = prepareCampaign(
        requireCampaign(options),
        requireRoot(options),
    );
    if (!prepared.ok) return fail(prepared.problems);
    consoleHost.log(prepareSummary(prepared.manifest));
    return 0;
}

/** Recheck staged payloads and the freeze receipt. */
function checkDelivery(options: CliOptions): number {
    const root = requireRoot(options);
    const problems = deliveryCheck(root);
    if (problems.length > 0) return fail(problems, 1);
    consoleHost.log(`delivery intact: ${root}`);
    return 0;
}

/** Resolve and freeze the runtime identity. */
async function freeze(options: CliOptions): Promise<number> {
    const frozen = await freezeCampaign(requireRoot(options));
    if (!frozen.ok) return fail(frozen.problems, 1);
    consoleHost.log(
        frozen.alreadyFrozen
            ? `already frozen: ${frozen.record.imageId}`
            : `frozen: ${frozen.record.imageId} (${frozen.record.opencodeVersion})`,
    );
    return 0;
}

/** Execute the selected slots. */
async function run(options: CliOptions): Promise<number> {
    // Ctrl-C cancels the owned container with the same bounded cleanup as a
    // timeout; it never leaves the dispatch unowned.
    const controller = new AbortController();
    const cancel = (): void => controller.abort();
    processHost.onSignal("SIGINT", cancel);
    processHost.onSignal("SIGTERM", cancel);
    let summary;
    try {
        summary = await runCampaign(requireRoot(options), {
            ...(options.slots.length === 0 ? {} : { slotIds: options.slots }),
            dryRun: options.dryRun,
            passthrough: options.passthrough,
            signal: controller.signal,
        });
    } finally {
        processHost.offSignal("SIGINT", cancel);
        processHost.offSignal("SIGTERM", cancel);
    }
    if (options.json) {
        consoleHost.log(JSON.stringify(summary, null, 2));
    } else {
        printRunSummary(summary, options);
    }
    return summary.ok ? 0 : 1;
}

/** Print one run summary in the human-readable form. */
export function printRunSummary(
    summary: Awaited<ReturnType<typeof runCampaign>>,
    options: CliOptions,
): void {
    for (const slotId of summary.ran) {
        consoleHost.log(`${options.dryRun ? "planned" : "ran"} ${slotId}`);
    }
    for (const entry of summary.preview ?? []) {
        consoleHost.log(
            `${entry.admissible ? "admissible" : "refused"} ${entry.slotId}: ${entry.reason}`,
        );
    }
    for (const problem of summary.problems) {
        consoleHost.error(`otc: ${problem}`);
    }
}

/** Print a judge summary for humans. */
function printJudgeSummary(
    summary: Awaited<ReturnType<typeof judgeCampaign>>,
    options: CliOptions,
): void {
    for (const slotId of summary.judged) {
        consoleHost.log(
            `${options.dryRun ? "would judge" : "judged"} ${slotId}`,
        );
    }
    for (const slotId of summary.skipped) {
        consoleHost.log(`already judged ${slotId}`);
    }
    for (const problem of summary.problems) {
        consoleHost.error(`otc: ${problem}`);
    }
}

/** Blindly judge selected docs slots from checked evidence. */
async function judge(options: CliOptions): Promise<number> {
    const summary = await judgeCampaign(requireRoot(options), {
        ...(options.slots.length === 0 ? {} : { slotIds: options.slots }),
        dryRun: options.dryRun,
    });
    if (options.json) consoleHost.log(JSON.stringify(summary, null, 2));
    else printJudgeSummary(summary, options);
    return summary.ok ? 0 : 1;
}

/** Deterministically assess captured evidence. */
function assess(options: CliOptions): number {
    const summary = assessCampaign(requireRoot(options), {
        ...(options.slots.length === 0 ? {} : { slotIds: options.slots }),
    });
    if (options.json) {
        consoleHost.log(JSON.stringify(summary, null, 2));
    } else {
        consoleHost.log(
            `assessed ${summary.summary.assessed}: pass ${summary.summary.pass}, fail ${summary.summary.fail}, unknown ${summary.summary.unknown}, invalid ${summary.summary.invalid}, unrun ${summary.summary.unrun}`,
        );
        for (const skipped of summary.skipped) {
            consoleHost.log(skipped);
        }
        if (summary.stoppedAt !== null) {
            consoleHost.log(`stopped after ${summary.stoppedAt} by policy`);
        }
        for (const problem of summary.problems) {
            consoleHost.error(`otc: ${problem}`);
        }
    }
    return summary.ok ? 0 : 1;
}

/** Close the campaign ledger. */
function close(options: CliOptions): number {
    const closed = closeCampaign(requireRoot(options));
    if (!closed.ok) return fail(closed.problems, 1);
    consoleHost.log(
        closed.alreadyClosed
            ? `already closed at ${closed.closedAt}`
            : `closed at ${closed.closedAt}`,
    );
    return 0;
}

/** Render final analysis after closure. */
function analyse(options: CliOptions): number {
    const analysed = analyseCampaign(requireRoot(options), options.out ?? "");
    if (!analysed.ok) return fail(analysed.problems, 1);
    consoleHost.log(analysed.markdown);
    return 0;
}

/** Print checked, read-only status. */
function status(options: CliOptions): number {
    const status = statusOf(requireRoot(options));
    if (options.json) {
        consoleHost.log(JSON.stringify(status, null, 2));
        return status.state === "blocked" ? 1 : 0;
    }
    consoleHost.log(
        [
            `campaign ${status.campaignId ?? "unknown"} (${status.state})`,
            `slots ${status.counts.slots}; started ${status.counts.started}; assessed ${status.counts.assessed}`,
            ...(status.problems.length === 0
                ? []
                : [`problems: ${status.problems.join("; ")}`]),
            ...status.nextActions.map(
                (action) => `next: ${action.command} — ${action.reason}`,
            ),
        ].join("\n"),
    );
    return status.state === "blocked" ? 1 : 0;
}

/** The lifecycle commands that dispatch through a handler. */
type DispatchableCommand = Exclude<Command, "help" | "version">;

/** The command dispatch table. */
const HANDLERS: Record<
    DispatchableCommand,
    (options: CliOptions) => number | Promise<number>
> = {
    validate,
    prepare,
    "delivery-check": checkDelivery,
    freeze,
    run,
    judge,
    assess,
    close,
    analyse,
    status,
};

const processArguments = processHost.argv();
const invokedDirectly =
    processArguments[1] !== undefined &&
    (() => {
        try {
            return (
                realpathSync(processArguments[1]) ===
                realpathSync(fileURLToPath(import.meta.url))
            );
        } catch {
            return false;
        }
    })();
if (invokedDirectly) {
    try {
        processHost.setExitCode(await main(processArguments.slice(2)));
    } catch (error: unknown) {
        consoleHost.error(
            error instanceof Error
                ? (error.stack ?? String(error))
                : String(error),
        );
        processHost.setExitCode(1);
    }
}
