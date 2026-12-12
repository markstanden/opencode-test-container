import { existsSync } from "node:fs";
import { runCommand, type CommandResult } from "../process.ts";
import { type ContainerPlan, type Mount } from "./plan.ts";
import {
    containerArgv,
    mountSyntaxProblems,
    nestedMountProblems,
} from "./container-pure.ts";

export {
    CONTAINER_CONFIG_HOME,
    CONTAINER_JOURNAL,
    CONTAINER_SUBJECTS,
    CONTAINER_WORKSPACE,
    normaliseMounts,
} from "./plan.ts";
export type { ContainerPlan, Mount };
export { containerArgv, ownedContainerName } from "./container-pure.ts";

/**
 * Validate a mount plan before it reaches Podman: absolute targets, existing
 * sources, unique targets, and no read-write mount over a read-only one.
 * @param mounts The proposed mounts.
 * @returns Problems; empty means the plan is accepted.
 */
export function mountProblems(mounts: readonly Mount[]): string[] {
    const problems: string[] = [];
    const targets = new Map<string, boolean>();
    for (const mount of mounts) {
        problems.push(...mountSyntaxProblems(mount));
        if (!existsSync(mount.source)) {
            problems.push(`mount source ${mount.source} does not exist`);
        }
        if (targets.has(mount.target)) {
            problems.push(`duplicate mount target ${mount.target}`);
        }
        targets.set(mount.target, mount.readOnly);
    }
    problems.push(...nestedMountProblems(targets));
    return problems;
}

/**
 * Run one trial container.
 * @param plan The validated plan.
 * @param run Process adapter, injected for tests.
 * @returns The bounded process result.
 */
export async function runContainer(
    plan: ContainerPlan,
    run: typeof runCommand = runCommand,
): Promise<CommandResult> {
    if (plan.signal?.aborted === true) {
        // No container exists yet; skip Podman entirely, including cleanup.
        return {
            status: null,
            signal: null,
            stdout: "",
            stderr: "",
            timedOut: false,
            error: "not started: signal already aborted",
        };
    }
    const problems = mountProblems(plan.mounts);
    if (problems.length > 0) {
        return {
            status: null,
            signal: null,
            stdout: "",
            stderr: problems.join("; "),
            timedOut: false,
            error: "invalid mount plan",
        };
    }
    const result = await run("podman", containerArgv(plan), {
        timeoutMs: plan.timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
        ...(plan.stdin === undefined ? {} : { stdinText: plan.stdin }),
        ...(plan.signal === undefined ? {} : { signal: plan.signal }),
    });
    // Killing the Podman client is not proof the container stopped. A timeout,
    // error or signal triggers a bounded stop/remove of this owned name only;
    // an unrelated container is never enumerated or touched.
    const owned = ownedContainerToClean(plan, result);
    if (owned !== null) await cleanupContainer(owned, run);
    return result;
}

/**
 * The owned container name to clean after one finished dispatch, if any.
 * @param plan The executed plan.
 * @param result The bounded process result.
 * @returns The owned name only when a timeout, error, signal or non-zero exit
 *   may have left that container behind.
 */
function ownedContainerToClean(
    plan: ContainerPlan,
    result: CommandResult,
): string | null {
    const failed =
        result.timedOut ||
        result.error !== null ||
        result.signal !== null ||
        result.status !== 0;
    return plan.name !== undefined && failed ? plan.name : null;
}

/**
 * Stop and remove one owned container by its exact name, never throwing.
 * @param name The owned container name.
 * @param run The process adapter.
 * @returns Nothing; cleanup failure is deliberately not allowed to mask the
 * primary diagnostic.
 */
export async function cleanupContainer(
    name: string,
    run: typeof runCommand = runCommand,
): Promise<void> {
    try {
        await run("podman", ["stop", "-t", "2", name], { timeoutMs: 10_000 });
    } catch {
        // The container may already be gone.
    }
    try {
        await run("podman", ["rm", "-f", name], { timeoutMs: 10_000 });
    } catch {
        // The container may already be gone.
    }
}

/** The container-side workspace path. */
