import { canonicalJson, sha256Of } from "../contracts/canonical.ts";
import type { AssessmentSummary, StoredAssessment } from "./assess.ts";
import type { LedgerEvent, LedgerRead } from "./ledger.ts";

/** The semantic identity of an assessment: everything but its creation time. */
export function assessmentIdentity(assessment: StoredAssessment): string {
    const semantic: Record<string, unknown> = { ...assessment };
    delete semantic.assessedAt;
    return canonicalJson(semantic);
}

/**
 * Why one terminal assessment may not be published, or null when it may.
 * @param ledger The readable ledger.
 * @param slotId The slot the publication names.
 * @returns The refusal kind and problems, or null.
 */
export function publicationRefusal(
    ledger: LedgerRead,
    slotId: string,
): { kind: "closed" | "malformed"; problems: string[] } | null {
    if (ledger.state === "closed") {
        return {
            kind: "closed",
            problems: [`campaign is closed; slot ${slotId} was not assessed`],
        };
    }
    if (ledger.state === "malformed") {
        return {
            kind: "malformed",
            problems: [
                `attempt ledger is malformed: ${ledger.problems.join("; ")}`,
            ],
        };
    }
    return null;
}

/** An empty aggregate. */
export function emptySummary(): AssessmentSummary {
    return { assessed: 0, pass: 0, fail: 0, unknown: 0, invalid: 0, unrun: 0 };
}

/** Tally one assessment into a fresh aggregate. */
export function tally(
    summary: AssessmentSummary,
    assessment: StoredAssessment,
): AssessmentSummary {
    return {
        assessed: summary.assessed + 1,
        pass: summary.pass + (assessment.outcome === "pass" ? 1 : 0),
        fail: summary.fail + (assessment.outcome === "fail" ? 1 : 0),
        unknown: summary.unknown + (assessment.outcome === "unknown" ? 1 : 0),
        invalid: summary.invalid + (assessment.validity === "invalid" ? 1 : 0),
        unrun: summary.unrun + (assessment.validity === "unrun" ? 1 : 0),
    };
}

/** The number of ledger assessment events bound to one slot. */
export function bindingsFor(ledger: LedgerRead, slotId: string): number {
    return ledger.events.filter(
        (event) => event.event === "assessment" && event.slotId === slotId,
    ).length;
}

/** A short synchronous wait for a concurrent binder to publish. */
export function sleepSync(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The ledger event a slot's assessment should be bound to, or null. */
export function boundEvent(
    ledger: LedgerRead,
    slotId: string,
    assessment: StoredAssessment,
): LedgerEvent | null {
    return (
        ledger.events.find(
            (event) =>
                event.event === "assessment" &&
                event.slotId === slotId &&
                event.assessmentSha256 === sha256Of(assessment) &&
                event.outcome === assessment.outcome &&
                event.validity === assessment.validity &&
                event.attemptId === assessment.attemptId,
        ) ?? null
    );
}

/** The duplicate-binding refusal for one slot. */
export function duplicateBinding(slotId: string): string[] {
    return [
        `slot ${slotId} has more than one assessment ledger binding; refusing to add another`,
    ];
}
