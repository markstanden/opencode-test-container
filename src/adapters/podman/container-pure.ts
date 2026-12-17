import { isAbsolutePath } from "../../contracts/paths-pure.ts";
import type { CommandResult } from "../process.ts";
import { type ContainerPlan, type Mount } from "./plan.ts";

/** Check one mount's path syntax: absolute paths, no comma, no NUL. */
export function mountSyntaxProblems(mount: Mount): string[] {
    const problems: string[] = [];
    if (!isAbsolutePath(mount.source) || !isAbsolutePath(mount.target)) {
        problems.push(
            `mount ${mount.source} -> ${mount.target} must use absolute paths`,
        );
    }
    for (const [field, value] of [
        ["source", mount.source],
        ["target", mount.target],
    ] as const) {
        if (value.includes(",")) {
            problems.push(`mount ${field} ${value} may not contain a comma`);
        }
        if (value.includes("\0")) {
            problems.push(`mount ${field} ${value} may not contain a NUL`);
        }
    }
    return problems;
}

/** Check for a read-write mount nested under a read-only target. */
export function nestedMountProblems(
    targets: ReadonlyMap<string, boolean>,
): string[] {
    const readOnly = [...targets.entries()]
        .filter(([, value]) => value)
        .map(([target]) => target);
    const problems: string[] = [];
    for (const [target, value] of targets) {
        if (value) continue;
        if (readOnly.some((parent) => target.startsWith(`${parent}/`))) {
            problems.push(
                `read-write mount ${target} sits under a read-only mount`,
            );
        }
    }
    return problems;
}

/**
 * The exact Podman argv for one trial. `--userns=keep-id`, a read-only root,
 * no new privileges, dropped capabilities and a bounded /tmp are the sandbox
 * floor; network mode is declared honestly, because host networking is not
 * provider-only isolation.
 * @param plan The validated plan.
 * @returns The complete argv after `podman`.
 */
export function containerArgv(plan: ContainerPlan): string[] {
    const args = [
        "run",
        "--rm",
        ...(plan.stdin === undefined ? [] : ["-i"]),
        ...(plan.name === undefined ? [] : ["--name", plan.name]),
        ...Object.entries(plan.labels ?? {}).flatMap(([key, value]) => [
            "--label",
            `${key}=${value}`,
        ]),
        "--network",
        plan.network,
        "--userns=keep-id",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--tmpfs",
        "/tmp:rw,nosuid,size=768m",
        "--tmpfs",
        "/agent-home:rw,nosuid,size=768m,mode=1777",
    ];
    for (const mount of plan.mounts) {
        args.push(
            "--mount",
            `type=bind,src=${mount.source},dst=${mount.target}${mount.readOnly ? ",ro" : ""}`,
        );
    }
    if (plan.envFile !== null) {
        args.push("--env-file", plan.envFile);
    }
    args.push("--workdir", plan.workdir, plan.imageId, ...plan.argv);
    return args;
}

/**
 * A unique, filesystem-safe container name for one attempt.
 * @param campaignId The campaign id.
 * @param attempt The slot or judge attempt id.
 * @param nonce A random suffix supplied by the caller.
 * @returns The owned name.
 */
export function ownedContainerName(
    campaignId: string,
    attempt: string,
    nonce: string,
): string {
    const clean = `${campaignId}-${attempt}`
        .replace(/[^a-zA-Z0-9_.-]/g, "-")
        .replace(/^-+/, "")
        .slice(0, 180);
    return `otc-${clean}-${nonce}`;
}

/**
 * The owned container name to clean after one finished dispatch, if any.
 * @param plan The executed plan.
 * @param result The bounded process result.
 * @returns The owned name only when a timeout, error, signal or non-zero exit
 *   may have left that container behind.
 */
export function ownedContainerToClean(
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
