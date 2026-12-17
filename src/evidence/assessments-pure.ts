/**
 * Pure assessment-shape checks.
 *
 * Reading and hashing stored assessments stays in `assessments.ts`; these
 * helpers validate the documented shape, fields and ledger binding.
 */
import { sha256Of } from "../contracts/canonical.ts";
import type { Slot } from "../contracts/types.ts";
import type { LedgerEvent } from "../campaign/ledger.ts";
import type { PreparedManifest } from "../campaign/prepare.ts";
import type { StoredAssessment } from "../campaign/assess.ts";
import type { SourceIdentity } from "./source-identity.ts";

/** The validities an assessment may carry. */
const VALIDITIES = new Set(["valid", "invalid", "unknown", "unrun"]);

/** The outcomes an assessment may carry. */
const OUTCOMES = new Set(["pass", "fail", "unknown"]);

/** The common top-level fields every assessment may carry. */
export const COMMON_FIELDS = new Set([
    "schemaVersion",
    "evaluatorVersion",
    "evidence",
    "kind",
    "campaignId",
    "slotId",
    "caseId",
    "armId",
    "repetitionId",
    "attemptId",
    "validity",
    "outcome",
    "reasons",
    "usage",
    "answered",
    "assessedAt",
]);

/** Fields only the skill assessment carries. */
export const SKILL_FIELDS = new Set([
    "targetSkillId",
    "expected",
    "observed",
    "counts",
    "bodyRoutes",
    "contaminated",
]);

/** Fields only the docs assessment carries. */
export const DOCS_FIELDS = new Set([
    "expected",
    "counts",
    "journal",
    "target",
    "primary",
]);

/** Whether every key in a record is a known field for its kind. */
export function unknownFields(
    value: Record<string, unknown>,
    allowed: ReadonlySet<string>,
): string[] {
    return Object.keys(value)
        .filter((key) => !allowed.has(key))
        .map((key) => `unexpected field ${key}`);
}

/** A checker for one evidence field's primitive shape. */
export interface EvidenceField {
    /** The evidence identity field being checked. */
    field: keyof SourceIdentity;
    /** Returns the problem for one observed value, or null when valid. */
    problem: (entry: unknown) => string | null;
}

/** A nullable-string evidence field. */
export function stringField(field: keyof SourceIdentity): EvidenceField {
    return {
        field,
        problem: (entry) =>
            entry === null || typeof entry === "string"
                ? null
                : `evidence.${field} must be a string or null`,
    };
}

/** A boolean evidence field. */
export function booleanField(field: keyof SourceIdentity): EvidenceField {
    return {
        field,
        problem: (entry) =>
            typeof entry === "boolean"
                ? null
                : `evidence.${field} must be a boolean`,
    };
}

/** Fields allowed for this record kind in the source-bound format. */
export function boundFields(value: Record<string, unknown>): Set<string> {
    const allowed = new Set(COMMON_FIELDS);
    for (const field of value.kind === "skill-activation"
        ? SKILL_FIELDS
        : DOCS_FIELDS) {
        allowed.add(field);
    }
    return allowed;
}

/** Fields allowed for this record kind in the legacy format. */
export function legacyFields(
    value: Record<string, unknown>,
): ReadonlySet<string> {
    const allowed = boundFields(value);
    allowed.delete("evaluatorVersion");
    allowed.delete("evidence");
    return allowed;
}

/** Schema version, kind and unknown-field checks against one field set. */
export function schemaFieldProblems(
    value: Record<string, unknown>,
    allowed: ReadonlySet<string>,
): string[] {
    if (value.schemaVersion !== 1) {
        return [
            `unsupported assessment schemaVersion ${String(value.schemaVersion)}`,
        ];
    }
    const problems: string[] = [];
    if (value.kind !== "skill-activation" && value.kind !== "docs-recording") {
        problems.push("assessment kind is not recognised");
    }
    problems.push(...unknownFields(value, allowed));
    return problems;
}

/** Shape checks for a legacy record, which carries no version or evidence. */
export function legacySchemaProblems(value: Record<string, unknown>): string[] {
    return schemaFieldProblems(value, legacyFields(value));
}

/** Check the vocabulary and reason list. */
export function payloadVocabulary(value: Record<string, unknown>): string[] {
    const problems: string[] = [];
    if (typeof value.validity !== "string" || !VALIDITIES.has(value.validity)) {
        problems.push("assessment validity is not recognised");
    }
    if (typeof value.outcome !== "string" || !OUTCOMES.has(value.outcome)) {
        problems.push("assessment outcome is not recognised");
    }
    if (
        !Array.isArray(value.reasons) ||
        value.reasons.some((reason) => typeof reason !== "string")
    ) {
        problems.push("assessment reasons are not a string array");
    }
    return problems;
}

/** Identity and kind checks against the scheduled slot. */
export function scheduledProblems(
    value: Record<string, unknown>,
    slot: Slot,
    manifest: PreparedManifest,
): string[] {
    const problems: string[] = [];
    const expectedKind = manifest.campaign.assessment.kind;
    if (value.kind !== expectedKind) {
        problems.push(
            `assessment kind ${String(value.kind)} does not match the suite (${expectedKind})`,
        );
    }
    const identity: Array<[string, unknown, unknown]> = [
        ["campaignId", value.campaignId, manifest.campaignId],
        ["slotId", value.slotId, slot.slotId],
        ["caseId", value.caseId, slot.caseId],
        ["armId", value.armId, slot.armId],
        ["repetitionId", value.repetitionId, slot.repetitionId],
        ["attemptId", value.attemptId, `deterministic-${slot.slotId}`],
    ];
    for (const [field, saved, expected] of identity) {
        if (saved !== expected) {
            problems.push(
                `assessment ${field} does not match the scheduled slot`,
            );
        }
    }
    return problems;
}

/** Find the ledger's one binding for a slot's deterministic assessment. */
export function ledgerBindingProblems(
    events: readonly LedgerEvent[],
    manifest: PreparedManifest,
    slot: Slot,
    record: StoredAssessment,
): string[] {
    const bound = events.filter(
        (event) =>
            event.event === "assessment" &&
            event.slotId === slot.slotId &&
            event.campaignId === manifest.campaignId,
    );
    if (bound.length === 0) {
        return [`assessment for ${slot.slotId} has no ledger binding`];
    }
    if (bound.length > 1) {
        const hashes = new Set(bound.map((event) => event.assessmentSha256));
        return [
            hashes.size > 1
                ? `assessment for ${slot.slotId} has conflicting ledger bindings`
                : `assessment for ${slot.slotId} is bound more than once`,
        ];
    }
    const event = bound[0] as LedgerEvent;
    const problems: string[] = [];
    const expectedHash = sha256Of(record);
    if (event.assessmentSha256 !== expectedHash) {
        problems.push(
            `assessment for ${slot.slotId} does not match its ledger hash`,
        );
    }
    if (event.outcome !== record.outcome) {
        problems.push(
            `assessment for ${slot.slotId} outcome differs from its ledger event`,
        );
    }
    if (event.validity !== record.validity) {
        problems.push(
            `assessment for ${slot.slotId} validity differs from its ledger event`,
        );
    }
    if (event.attemptId !== record.attemptId) {
        problems.push(
            `assessment for ${slot.slotId} attempt differs from its ledger event`,
        );
    }
    return problems;
}
