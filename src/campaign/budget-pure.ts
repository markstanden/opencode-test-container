import { sha256Bytes } from "../contracts/canonical.ts";
import { joinPath } from "../contracts/paths-pure.ts";
import type { BudgetClaim, BudgetKind } from "./budget.ts";

/** The claim filename for one index. */
export function claimFileName(kind: BudgetKind, index: number): string {
    return `${kind}-${String(index).padStart(4, "0")}.claim`;
}

/** The key lock filename for one logical attempt. */
export function keyLockName(kind: BudgetKind, key: string): string {
    return `${kind}-key-${sha256Bytes(key).slice(0, 16)}.lock`;
}

/** The directory holding one kind's claims. */
export function claimDir(root: string, kind: BudgetKind): string {
    return joinPath(root, kind);
}

/**
 * Classify a claim that has not closed, for a restart decision. A reservation
 * that never spawned is `unresolved`; a spawned call with no terminal record
 * is `unknown-outcome`. Both refuse re-entry and preserve the original claim.
 * @param claim The claim.
 * @returns The restart classification, or null when the claim is closed.
 */
export function restartDisposition(
    claim: BudgetClaim,
): "unresolved" | "unknown-outcome" | null {
    if (claim.state === "closed") return null;
    return claim.state === "reserved" ? "unresolved" : "unknown-outcome";
}
