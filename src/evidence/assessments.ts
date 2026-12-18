/**
 * Checked assessment records.
 *
 * A parsed JSON object is not an assessment. Every consumer that trusts
 * results (status, closure, reporting, judge selection) goes through this
 * reader, which checks the record shape, the scheduled slot identity, the
 * supported schema/evaluator version, the exact source-evidence hashes and the
 * one authoritative ledger binding.
 *
 * Limit: these are local consistency hashes. They detect an edited record or a
 * missing/duplicate ledger binding; they cannot defeat an operator who can
 * coherently rewrite every trusted record on this machine.
 */
import { existsSync, readFileSync, readdirSync } from "../adapters/fs.ts";
import { join } from "node:path";
import { isRecord } from "../contracts/validate.ts";
import { assessmentPath } from "../evidence/paths.ts";
import type { Slot } from "../contracts/types.ts";
import type { LedgerEvent, LedgerRead } from "../campaign/ledger.ts";
import type { PreparedManifest } from "../campaign/prepare.ts";
import type { StoredAssessment } from "../campaign/assess.ts";
import { trialDirectory } from "../campaign/run.ts";
import {
    sourceIdentityProblems,
    type SourceIdentity,
} from "./source-identity.ts";
import { compareCodeUnits } from "../contracts/ordering.ts";
import {
    booleanField,
    boundFields,
    ledgerBindingProblems,
    legacySchemaProblems,
    payloadVocabulary,
    scheduledProblems,
    schemaFieldProblems,
    stringField,
    type EvidenceField,
} from "./assessments-pure.ts";

/** The checked state of one slot's persisted assessment. */
export type AssessmentRecordState =
    "valid" | "missing" | "corrupt" | "unsupported" | "conflicting";

/** One slot's checked assessment. */
export interface CheckedAssessment {
    /** The scheduled slot id. */
    slotId: string;
    /** The checked state. */
    state: AssessmentRecordState;
    /** The record, when it parsed and shaped correctly. */
    record: StoredAssessment | null;
    /** Whether the record was produced by an older supported evaluator. */
    historical: boolean;
    /** What a historical record cannot prove, when applicable. */
    limitations: string[];
    /** Every consistency problem found. */
    problems: string[];
}

/** The checked assessment set for one campaign. */
export interface CheckedAssessments {
    /** One entry per scheduled slot, in schedule order. */
    records: CheckedAssessment[];
    /** Every non-missing problem, prefixed with its slot. */
    problems: string[];
}

export { assessmentPath as assessmentRecordPath } from "../evidence/paths.ts";

/** The evidence identity fields and their expected primitive shape. */
const EVIDENCE_FIELDS: readonly EvidenceField[] = [
    stringField("captureSha256"),
    stringField("metaSha256"),
    stringField("toolsSha256"),
    stringField("answerSha256"),
    stringField("primarySha256"),
    stringField("journalSha256"),
    stringField("journalKeySha256"),
    stringField("workspaceSha256"),
    booleanField("workspacePresent"),
    booleanField("workspaceSafe"),
];

/** Check one evidence identity object. */
function evidenceProblems(value: unknown): string[] {
    if (!isRecord(value)) return ["evidence binding is not an object"];
    const problems: string[] = [];
    for (const field of EVIDENCE_FIELDS) {
        const problem = field.problem(value[field.field]);
        if (problem !== null) problems.push(problem);
    }
    const known = new Set(EVIDENCE_FIELDS.map((entry) => entry.field));
    for (const key of Object.keys(value)) {
        if (!known.has(key as keyof SourceIdentity)) {
            problems.push(`unexpected evidence field ${key}`);
        }
    }
    return problems;
}

/** Shape checks for a source-bound record: fields, version and evidence. */
function boundSchemaProblems(value: Record<string, unknown>): string[] {
    return [
        ...schemaFieldProblems(value, boundFields(value)),
        ...versionAndEvidenceProblems(value),
    ];
}

/** Evaluator-version and evidence-binding checks for a bound record. */
function versionAndEvidenceProblems(value: Record<string, unknown>): string[] {
    const problems: string[] = [];
    if (typeof value.evaluatorVersion !== "number") {
        problems.push("assessment has no evaluator version");
    } else if (value.evaluatorVersion !== 1 && value.evaluatorVersion !== 2) {
        problems.push(
            `unsupported evaluator version ${String(value.evaluatorVersion)}`,
        );
    }
    problems.push(...evidenceProblems(value.evidence));
    return problems;
}

/** Shape checks for the result payload itself. */
function payloadProblems(value: Record<string, unknown>): string[] {
    const problems = payloadVocabulary(value);
    if (typeof value.assessedAt !== "string" || value.assessedAt === "") {
        problems.push("assessment has no assessedAt");
    }
    if (typeof value.answered !== "boolean") {
        problems.push("assessment has no answered flag");
    }
    if (!isRecord(value.counts)) {
        problems.push("assessment counts are not an object");
    }
    return problems;
}

/**
 * Structural and identity checks for one parsed assessment.
 * @param value The parsed JSON value.
 * @param slot The scheduled slot it claims.
 * @param manifest The prepared manifest.
 * @returns Problems; empty means the shape and identity are acceptable.
 */
/** The shape verdict, including whether the record uses the legacy format. */
export interface AssessmentShape {
    /** Every shape/identity problem found. */
    problems: string[];
    /** Whether this is an older record without a source-evidence binding. */
    historical: boolean;
}

/**
 * Structural and identity checks for one parsed assessment.
 * @param value The parsed JSON value.
 * @param slot The scheduled slot it claims.
 * @param manifest The prepared manifest.
 * @returns The shape problems and historical flag.
 */
export function assessmentShape(
    value: unknown,
    slot: Slot,
    manifest: PreparedManifest,
): AssessmentShape {
    if (!isRecord(value)) {
        return { problems: ["assessment is not an object"], historical: false };
    }
    const hasVersion = "evaluatorVersion" in value;
    const hasEvidence = "evidence" in value;
    if (hasVersion !== hasEvidence) {
        return {
            problems: ["assessment mixes the legacy and source-bound formats"],
            historical: false,
        };
    }
    const legacy = !hasVersion && !hasEvidence;
    const shapeProblems = legacy
        ? legacySchemaProblems(value)
        : boundSchemaProblems(value);
    return {
        problems: [
            ...shapeProblems,
            ...payloadProblems(value),
            ...scheduledProblems(value, slot, manifest),
        ],
        historical:
            legacy ||
            (typeof value.evaluatorVersion === "number" &&
                value.evaluatorVersion === 1),
    };
}

/**
 * Structural and identity problems for one parsed assessment.
 * @param value The parsed JSON value.
 * @param slot The scheduled slot it claims.
 * @param manifest The prepared manifest.
 * @returns Problems; empty means the shape and identity are acceptable.
 */
export function assessmentProblems(
    value: unknown,
    slot: Slot,
    manifest: PreparedManifest,
): string[] {
    return assessmentShape(value, slot, manifest).problems;
}

/** Check one slot's persisted assessment. */
function checkSlot(options: {
    root: string;
    manifest: PreparedManifest;
    slot: Slot;
    events: readonly LedgerEvent[];
}): CheckedAssessment {
    const { root, manifest, slot, events } = options;
    const path = assessmentPath(root, slot.slotId);
    if (!existsSync(path)) {
        return {
            slotId: slot.slotId,
            state: "missing",
            record: null,
            historical: false,
            limitations: [],
            problems: [],
        };
    }
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(path, "utf8"));
    } catch {
        return {
            slotId: slot.slotId,
            state: "corrupt",
            record: null,
            historical: false,
            limitations: [],
            problems: [`assessment for ${slot.slotId} is not readable JSON`],
        };
    }
    const shape = assessmentShape(value, slot, manifest);
    if (shape.problems.length > 0) {
        const unsupported = shape.problems.some(
            (problem) =>
                problem.startsWith("unsupported assessment schemaVersion") ||
                problem.startsWith("unsupported evaluator version"),
        );
        return {
            slotId: slot.slotId,
            state: unsupported ? "unsupported" : "corrupt",
            record: null,
            historical: false,
            limitations: [],
            problems: shape.problems,
        };
    }
    const record = value as unknown as StoredAssessment;
    const bound = record.evidence !== undefined;
    const problems = [
        ...(bound
            ? sourceIdentityProblems(
                  trialDirectory(root, slot.slotId),
                  record.evidence,
              )
            : []),
        ...ledgerBindingProblems(events, manifest, slot, record),
    ];
    return {
        slotId: slot.slotId,
        state: problems.length === 0 ? "valid" : "conflicting",
        record,
        historical: shape.historical,
        limitations: shape.historical
            ? [
                  "historical assessment: no source-evidence binding, so later evidence changes are not detectable",
              ]
            : [],
        problems,
    };
}

/** Files in the assessment directory that do not belong to a scheduled slot. */
function unexpectedFiles(root: string, slots: readonly Slot[]): string[] {
    const directory = join(root, "evidence", "assessments");
    if (!existsSync(directory)) return [];
    const expected = new Set(slots.map((slot) => `${slot.slotId}.json`));
    return readdirSync(directory)
        .filter((name) => !expected.has(name))
        .sort(compareCodeUnits)
        .map(
            (name) =>
                `unexpected assessment record evidence/assessments/${name}`,
        );
}

/**
 * Read every scheduled slot's assessment through the checked boundary.
 * @param options The campaign root, manifest and parsed ledger.
 * @param options.root The campaign root.
 * @param options.manifest The prepared manifest.
 * @param options.ledger The parsed ledger.
 * @returns One checked record per slot, plus aggregate problems.
 */
export function checkedAssessments(options: {
    root: string;
    manifest: PreparedManifest;
    ledger: LedgerRead;
}): CheckedAssessments {
    const { root, manifest, ledger } = options;
    const slots = manifest.campaign.schedule.slots;
    const records = slots.map((slot) =>
        checkSlot({ root, manifest, slot, events: ledger.events }),
    );
    const problems = [
        ...records.flatMap((record) =>
            record.problems.map((problem) => `${record.slotId}: ${problem}`),
        ),
        ...unexpectedFiles(root, slots),
    ];
    return { records, problems };
}
