import { canonicalJson } from "../contracts/canonical.ts";
import type { StoredAssessment } from "./assess.ts";
import type { LedgerRead } from "./ledger.ts";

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
