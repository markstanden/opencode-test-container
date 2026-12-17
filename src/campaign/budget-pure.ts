import { sha256Bytes } from "../contracts/canonical.ts";
import { joinPath } from "../contracts/paths-pure.ts";
import { isRecord } from "../contracts/validate-pure.ts";
import type { BudgetClaim, BudgetKind, ClaimState } from "./budget.ts";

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

/** A recognised claim state, or null. */
export function claimStateOf(value: unknown): ClaimState | null {
    if (value === "reserved" || value === "spawned" || value === "closed") {
        return value;
    }
    return null;
}

/** A string field, or null. */
export function stringOrNull(value: unknown): string | null {
    return typeof value === "string" ? value : null;
}

/** Parse one claim file, or null when its bytes are unusable. */
export function claimOf(
    kind: BudgetKind,
    index: number,
    path: string,
    text: string,
): BudgetClaim | null {
    let value: unknown;
    try {
        value = JSON.parse(text) as unknown;
    } catch {
        return null;
    }
    if (!isRecord(value)) return null;
    const state = claimStateOf(value.state);
    if (state === null) return null;
    return {
        kind,
        index,
        path,
        state,
        at: stringOrNull(value.at),
        stamp: stringOrNull(value.stamp),
        attemptId: stringOrNull(value.attemptId),
        note: stringOrNull(value.note),
        key: stringOrNull(value.key),
    };
}

/**
 * Serialise one claim record.
 * @param claim The claim.
 * @param at The creation timestamp.
 * @returns The JSON bytes with a trailing newline.
 */
export function claimBytes(claim: BudgetClaim, at: string): string {
    return `${JSON.stringify(
        {
            kind: claim.kind,
            index: claim.index,
            state: claim.state,
            at: claim.at ?? at,
            stamp: claim.stamp,
            attemptId: claim.attemptId,
            note: claim.note,
            key: claim.key,
        },
        null,
        2,
    )}\n`;
}

/** Whether a handle names the same logical, owned claim as a persisted one. */
export function sameClaim(left: BudgetClaim, right: BudgetClaim): boolean {
    return (
        left.kind === right.kind &&
        left.index === right.index &&
        left.at === right.at &&
        left.stamp === right.stamp &&
        left.attemptId === right.attemptId &&
        left.key === right.key
    );
}
