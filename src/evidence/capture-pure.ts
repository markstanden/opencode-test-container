/**
 * Pure capture-metadata checks.
 *
 * Reading trial artifacts stays in `capture.ts`; this module compares saved
 * metadata claims with the decoded trail and the case identity.
 */
import { sha256Bytes } from "../contracts/canonical.ts";
import type { DecodedTrail } from "../adapters/opencode/events.ts";

/** Compare one saved metadata counter with the decoded trail. */
export function counterProblems(
    meta: Record<string, unknown>,
    trail: DecodedTrail,
): string[] {
    const problems: string[] = [];
    const fields: Array<[string, unknown, unknown]> = [
        ["events", meta.events, trail.events],
        ["parseFailures", meta.parseFailures, trail.parseFailures],
        ["textParts", meta.textParts, trail.textParts],
        ["lastPartKind", meta.lastPartKind, trail.lastPartKind],
        ["answerSha256", meta.answerSha256, sha256Bytes(trail.text)],
    ];
    for (const [field, saved, observed] of fields) {
        if (saved !== undefined && saved !== observed) {
            problems.push(
                `saved meta ${field} does not describe the raw capture`,
            );
        }
    }
    return problems;
}

/** Identity checks for one trial's metadata. */
export function identityProblems(
    meta: Record<string, unknown>,
    expected: { campaignId?: string; slotId?: string },
): string[] {
    const problems: string[] = [];
    if (
        expected.campaignId !== undefined &&
        typeof meta.campaignId === "string" &&
        meta.campaignId !== expected.campaignId
    ) {
        problems.push("capture belongs to a different campaign");
    }
    if (
        expected.slotId !== undefined &&
        typeof meta.slotId === "string" &&
        meta.slotId !== expected.slotId
    ) {
        problems.push("capture belongs to a different slot");
    }
    return problems;
}

/** Problems with the validity claim and its recorded problem list. */
export function validityProblems(meta: Record<string, unknown>): string[] {
    if (meta.captureValid !== true) {
        const saved = Array.isArray(meta.captureProblems)
            ? meta.captureProblems.filter(
                  (entry): entry is string => typeof entry === "string",
              )
            : [];
        return saved.length > 0
            ? saved
            : ["metadata declared an invalid capture without a reason"];
    }
    return Array.isArray(meta.captureProblems) &&
        meta.captureProblems.length > 0
        ? ["metadata claims a valid capture but lists problems"]
        : [];
}

/** Flags in metadata that make a capture unusable regardless of content. */
export function flagProblems(meta: Record<string, unknown>): string[] {
    const flags: Array<[boolean, string]> = [
        [meta.exit !== 0, `container exited ${String(meta.exit)}`],
        [meta.timedOut === true, "container timed out"],
        [
            typeof meta.error === "string" && meta.error !== "",
            `container error: ${String(meta.error)}`,
        ],
        [
            meta.overflowed === true,
            "the captured output exceeded its byte limit",
        ],
    ];
    return flags.filter(([present]) => present).map(([, problem]) => problem);
}

/** Validity problems the saved metadata itself declares. */
export function metaProblems(meta: Record<string, unknown>): string[] {
    return [...validityProblems(meta), ...flagProblems(meta)];
}

/** Metadata-only problems, including identity and declaration checks. */
export function metadataProblems(
    meta: Record<string, unknown> | null,
    expected: { campaignId?: string; slotId?: string },
): string[] {
    return meta === null
        ? ["capture metadata is missing or unreadable"]
        : [...identityProblems(meta, expected), ...metaProblems(meta)];
}
